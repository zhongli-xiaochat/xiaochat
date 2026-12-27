/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* site_settings 进程内缓存（性能优化5）：5 秒 TTL 内存缓存 + 写失效。
 * 背景：sec24 开关、维护模式、支付分档等热路径每请求直查 site_settings，
 * 单机 SQLite 虽快，但高频 prepare+get 仍是无谓串行点。
 * 口径：
 * - get(key)：命中未过期缓存直接回；过期/未命中查库并回填（null 也缓存，防穿透）。
 * - set(key, value)：写库后立即更新缓存（写失效/写穿透），本进程内即时生效。
 * - 其它模块绕过本层直写 site_settings 的，缓存读者最多滞后 TTL(5s)——
 *   与「后台改完热下发」口径兼容（5s 内生效）；安全开关走 sec24.set→本层，零滞后。
 * - invalidate(key?)：外部已知变更时可主动失效（无参清全部）。 */
const db = require('../db');

const TTL_MS = 5000;
const cache = new Map(); // key -> { value, exp }
let _stmt = null;
function stmt() {
  if (!_stmt) _stmt = db.prepare('SELECT value FROM site_settings WHERE key=?');
  return _stmt;
}

function get(key) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.exp > now) return hit.value;
  let value = null;
  try {
    const r = stmt().get(key);
    value = r ? r.value : null;
  } catch { value = null; }
  cache.set(key, { value, exp: now + TTL_MS });
  return value;
}

function set(key, value) {
  const old = get(key);
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, value);
  if (String(old == null ? '' : old) !== String(value == null ? '' : value)) {
    try { require('../routes/fix1252').noteConfigChange(key, old, value, 0, ''); } catch {}
  }
  cache.set(key, { value, exp: Date.now() + TTL_MS });
}

function invalidate(key) {
  if (key === undefined) cache.clear();
  else cache.delete(key);
}

module.exports = { get, set, invalidate, TTL_MS, _cache: cache };
