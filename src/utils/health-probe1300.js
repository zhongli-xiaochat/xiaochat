/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1300 健康探针逐探针 timeout：每个探针单独与 timeout_ms 竞速，
   一个探针慢/挂不再拖死整轮、也不再吃掉其它探针的预算（旧版整轮 Promise.race，
   超时只报整轮 down，看不出哪个组件慢）。
   - 异步探针（face-svc 等网络探活）：超时即按该探针自己的 timeoutStatus 返回，
     detail 明示超时毫秒数，timed_out=true；底层请求自行结束，不阻塞本轮。
   - 同步探针（DB/磁盘等）：JS 单线程无法抢占已在执行的同步代码，跑完后按
     实际耗时判定，超 timeout_ms 同样标 timed_out 并降级（ok->warn），
     latency_ms 如实记录——不假装能中断同步阻塞。
   探针函数返回 {status, detail, ...extra}；抛错由调用方探针自理或在此兜底为 down。 */
async function runProbe(name, label, fn, timeoutMs, opts = {}) {
  const t0 = Date.now();
  const timeout = Math.max(1, Math.floor(Number(timeoutMs) || 3000));
  let timer = null, fnStart = 0, fnEnd = 0;
  try {
    const raced = await Promise.race([
      Promise.resolve().then(async () => {
        fnStart = Date.now();
        try { const r = fn(); return r && typeof r.then === 'function' ? await r : r; }
        finally { fnEnd = Date.now(); }
      }),
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ __timeout1300: true }), timeout);
        if (timer.unref) timer.unref();
      }),
    ]);
    /* 耗时按探针自身执行时长计：同步探针阻塞事件循环不连累其它探针的 latency 判定 */
    const latency = fnEnd ? fnEnd - fnStart : Date.now() - t0;
    if (raced && raced.__timeout1300) {
      return { name, label, status: opts.timeoutStatus || 'warn',
        detail: (opts.timeoutDetail || (label + '探测超时')) + '（超过 ' + timeout + ' 毫秒未返回，已按超时处理，其它组件不受影响）',
        checked_at: Date.now(), checkedAt: Date.now(),
        latency_ms: latency, timeout_ms: timeout, timed_out: true };
    }
    const item = { name, label, status: 'ok', detail: '', ...(raced || {}) };
    item.checked_at = Date.now(); item.checkedAt = item.checked_at;
    if (item.latency_ms == null) item.latency_ms = latency;
    item.timeout_ms = timeout;
    item.timed_out = latency > timeout;
    if (item.timed_out) {
      /* 同步探针跑完才发现超时：结果可用但必须明示慢，ok 降 warn 不掩盖 */
      if (item.status === 'ok') item.status = 'warn';
      item.detail = (item.detail ? item.detail + '；' : '') +
        '本项探测用时 ' + latency + ' 毫秒，超过探针超时 ' + timeout + ' 毫秒';
    }
    return item;
  } catch (e) {
    return { name, label, status: opts.errorStatus || 'down',
      detail: opts.errorDetail || (label + '检测失败，请查看服务器日志'),
      checked_at: Date.now(), checkedAt: Date.now(),
      latency_ms: Date.now() - t0, timeout_ms: timeout, timed_out: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/* 并发跑全部探针（顺序与入参一致）：总耗时约等于最慢探针而非各探针之和，
   每探针各自受 timeoutMs 约束。probes: [{name,label,fn,timeoutStatus,timeoutDetail,errorStatus,errorDetail}] */
async function runProbes(probes, timeoutMs) {
  return Promise.all((probes || []).map(p =>
    runProbe(p.name, p.label, p.fn, timeoutMs, p)));
}
module.exports = { runProbe, runProbes };
