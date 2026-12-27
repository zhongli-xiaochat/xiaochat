/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (28) 人脸子服务客户端：主服务 → face-svc 的唯一通道。
 * - 每次请求带 HMAC-SHA256 签名 + 时间戳 + 一次性 nonce（face-svc 侧校验并拒绝重放）；
 * - 健康探活带 10 秒缓存：子服务不可用/模型未就绪时 available()=false，
 *   上层据此关闭全部人脸入口并回落密码/邮箱验证（降级策略，业务不卡死）；
 * - 本模块不记录任何图像与特征向量（日志/审计都只在调用方记事件元信息）。 */
const crypto = require('crypto');

/* (38·M2) 主服务→face-svc 连接复用：显式给全局 fetch 装 keep-alive dispatcher
 * （undici Agent，连接池常驻），避免每次回环调用重新建连；装不上则退回默认 fetch 行为。 */
try {
  const { Agent, setGlobalDispatcher } = require('undici');
  setGlobalDispatcher(new Agent({ keepAliveTimeout: 30000, keepAliveMaxTimeout: 60000, connections: 4 }));
} catch {}

const BASE = (process.env.FACE_SVC_URL || 'http://127.0.0.1:3101').replace(/\/$/, '');
function svcSecret() {
  if (process.env.FACE_SVC_SECRET) return process.env.FACE_SVC_SECRET;
  const base = process.env.JWT_SECRET || (() => { try { return require('../middleware/auth').JWT_SECRET; } catch { return ''; } })();
  return crypto.createHash('sha256').update('face-svc:' + base).digest('hex');
}
function signedHeaders(rawBody) {
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(12).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const sig = crypto.createHmac('sha256', svcSecret()).update(ts + '.' + nonce + '.' + bodyHash).digest('hex');
  return { 'Content-Type': 'application/json', 'x-face-ts': ts, 'x-face-nonce': nonce, 'x-face-sig': sig };
}
async function call(pathname, body, timeoutMs = 30000) {
  const raw = Buffer.from(JSON.stringify(body || {}));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + pathname, { method: 'POST', headers: signedHeaders(raw), body: raw, signal: ctl.signal });
    const d = await r.json().catch(() => ({}));
    if (r.status === 429) { const e = new Error(d.msg || '人脸服务繁忙，请稍后重试'); e.code = 'FACE_BUSY'; throw e; }
    if (!r.ok || d.ok === false) { const e = new Error(d.msg || '人脸服务异常'); e.code = d.code || ('HTTP_' + r.status); throw e; }
    return d;
  } finally { clearTimeout(timer); }
}

/* 健康状态缓存（10s）：{available, inflight, max_conc, at} */
let healthCache = { at: 0, available: false, inflight: 0, max_conc: 0 };
async function health(force = false) {
  const now = Date.now();
  if (!force && now - healthCache.at < 10000) return healthCache;
  try {
    const d = await call('/internal/health', {}, 3000);
    healthCache = { at: now, available: !!d.ready, inflight: d.inflight || 0, max_conc: d.max_conc || 0, ready: !!d.ready, error: d.error || '' };
  } catch {
    healthCache = { at: now, available: false, inflight: 0, max_conc: 0, ready: false, error: 'unreachable' };
  }
  return healthCache;
}
async function available() { return (await health()).available; }

/* (38·O5) 状态快读：缓存新鲜（<10s）立即返回；缓存过期则现探一次（≤1.5s 竞速，
 * 超时回落旧缓存）。旧实现「有缓存就永远返回旧值」会把 face-svc 停机后的状态
 * 误报为可用（round28 P1 回归），已修正：过期缓存不再当作新鲜状态。 */
async function healthFast() {
  if (healthCache.at && Date.now() - healthCache.at < 10000) return healthCache;
  try { return await Promise.race([health(), new Promise(r => setTimeout(() => r(healthCache.at ? healthCache : { available: false, inflight: 0, max_conc: 0, ready: false, error: 'unreachable', at: 0 }), 1500))]); }
  catch { return { available: false, inflight: 0, max_conc: 0, ready: false, error: 'unreachable', at: 0 }; }
}

/* 业务接口：提取（多帧，可带 modes）、1:1 距离、批量距离、1:N 检索。
 * (38·M) extract 超时按帧数定标：每帧预算 6s + 5s 余量（纯 JS 后端逐帧推理，
 * 旧固定 30s 在录入 8 帧时必超时 → 客户端 Failed to fetch 假象）。 */
async function extract(images, modes) {
  const n = Array.isArray(images) ? images.length : 1;
  return call('/internal/extract', { images, modes }, Math.min(90000, 5000 + n * 6000));
}
async function distance(a, b) { const d = await call('/internal/distance', { a, b }); return d.distance; }
async function minDistance(probe, descs) { const d = await call('/internal/min-distance', { probe, descs }); return d.distance; }
async function distances(a, bs) { const d = await call('/internal/distances', { a, bs }); return d.distances; }
async function match(probe, candidates) { return call('/internal/match', { probe, candidates }); }

module.exports = { call, health, healthFast, available, extract, distance, minDistance, distances, match, BASE };
