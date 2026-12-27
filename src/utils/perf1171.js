/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.1 延迟专项：事件循环延迟监测 / 分片让路 / Server-Timing / 快速 ping
const { monitorEventLoopDelay } = require('perf_hooks');
let hist = null;
try { hist = monitorEventLoopDelay({ resolution: 10 }); hist.enable(); } catch {}
function eventLoopStats() {
  if (!hist) return { available: false };
  const ms = ns => Math.round(ns / 1e5) / 10;
  return { available: true, meanMs: ms(hist.mean), p50Ms: ms(hist.percentile(50)), p95Ms: ms(hist.percentile(95)), p99Ms: ms(hist.percentile(99)), maxMs: ms(hist.max) };
}
/* 分片执行：每片最多 budgetMs 毫秒，片间 setImmediate 让事件循环处理请求/WS */
function runChunked(items, fn, budgetMs = 4) {
  return new Promise((resolve) => {
    const arr = Array.from(items || []); let i = 0;
    (function step() {
      const t0 = Date.now();
      while (i < arr.length && Date.now() - t0 < budgetMs) { try { fn(arr[i], i); } catch {} i++; }
      if (i < arr.length) setImmediate(step); else resolve(i);
    })();
  });
}
/* 定时任务让路包装：到期先 setImmediate，不与请求同拍抢；防重入 */
function yieldingInterval(fn, ms) {
  let running = false;
  const t = setInterval(() => {
    if (running) return; running = true;
    setImmediate(async () => { try { await fn(); } catch {} running = false; });
  }, ms);
  if (t.unref) t.unref();
  return t;
}
/* 全接口 Server-Timing：在响应头真正发出前写入服务端处理耗时 */
function serverTimingMiddleware(req, res, next) {
  if (!req.path.startsWith('/api/') && !req.path.startsWith('/admin/api/')) return next();
  const t0 = process.hrtime.bigint();
  const origWriteHead = res.writeHead.bind(res);
  let done = false;
  res.writeHead = function (...args) {
    if (!done && !res.headersSent) {
      done = true;
      const dur = Math.round(Number(process.hrtime.bigint() - t0) / 1e5) / 10;
      try { res.setHeader('Server-Timing', `app;dur=${dur};desc="server"`); } catch {}
    }
    return origWriteHead(...args);
  };
  next();
}
/* 快速 ping：挂在所有重中间件之前，不查 DB/不鉴权/不走限流链 */
function fastPing(req, res) {
  const t0 = process.hrtime.bigint();
  const dur = Math.max(0.01, Math.round(Number(process.hrtime.bigint() - t0) / 1e5) / 10);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Server-Timing', `app;dur=${dur};desc="fast-ping"`);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ code: 0, msg: '操作成功', data: { t: Date.now(), fast: true } }));
}
module.exports = { eventLoopStats, runChunked, yieldingInterval, serverTimingMiddleware, fastPing };
