/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 灵动通知条（后台 Dynamic Island）后端核心：活动表读写 + SSE 推送中枢 + 过期清理。
// 设计口径：活动是「真实任务状态」的镜像——只由真实业务（批量处理/备份/新举报/连接状态）写入，禁止造假任务。
const crypto = require('crypto');
const db = require('../db');

const FINISHED = ['success', 'error', 'canceled'];

// ---- SSE 订阅中枢：adminId -> Set<res> ----
const subs = new Map();
function subscribe(adminId, res) {
  if (!subs.has(adminId)) subs.set(adminId, new Set());
  subs.get(adminId).add(res);
}
function unsubscribe(adminId, res) {
  const s = subs.get(adminId);
  if (s) { s.delete(res); if (!s.size) subs.delete(adminId); }
}
function sendTo(res, obj) {
  try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch {}
}
function broadcast(op, act) {
  if (!act) return;
  const evt = { op, activity: act };
  for (const [adminId, set] of subs) {
    if (act.user_id == null || act.user_id === adminId) set.forEach(res => sendTo(res, evt));
  }
}

function row(id) { return db.prepare('SELECT * FROM activities WHERE id=?').get(id); }
function pub(a) {
  if (!a) return null;
  let payload = {};
  try { payload = JSON.parse(a.payload || '{}'); } catch {}
  return { id: a.id, user_id: a.user_id, type: a.type, title: a.title, subtitle: a.subtitle, progress: a.progress, priority: a.priority, state: a.state, payload, created_at: a.created_at, updated_at: a.updated_at, ttl_ms: a.ttl_ms };
}

// 创建活动。同管理员同 type 只允许一个 running：旧的先置 canceled（规格要求）。
function create({ id, user_id = null, type = 'batch', title = '', subtitle = '', progress = -1, priority = 50, ttl_ms = 0, payload = {} }) {
  const now = Date.now();
  const aid = id || crypto.randomUUID();
  db.prepare(`UPDATE activities SET state='canceled', updated_at=? WHERE type=? AND state IN ('pending','running') AND (user_id IS ? OR user_id=?)`)
    .run(now, type, user_id, user_id);
  db.prepare(`INSERT INTO activities (id, user_id, type, title, subtitle, progress, priority, state, payload, created_at, updated_at, ttl_ms)
    VALUES (?,?,?,?,?,?,?,'running',?,?,?,?)`)
    .run(aid, user_id, type, String(title).slice(0, 80), String(subtitle).slice(0, 120), Number(progress), Number(priority) || 50, JSON.stringify(payload || {}), now, now, Number(ttl_ms) || 0);
  const a = pub(row(aid));
  broadcast('add', a);
  return a;
}

function update(id, patch = {}) {
  const cur = row(id);
  if (!cur || FINISHED.includes(cur.state)) return null;
  const f = [];
  const v = [];
  if (patch.title !== undefined) { f.push('title=?'); v.push(String(patch.title).slice(0, 80)); }
  if (patch.subtitle !== undefined) { f.push('subtitle=?'); v.push(String(patch.subtitle).slice(0, 120)); }
  if (patch.progress !== undefined) { f.push('progress=?'); v.push(Number(patch.progress)); }
  if (patch.priority !== undefined) { f.push('priority=?'); v.push(Number(patch.priority) || 50); }
  if (patch.payload !== undefined) { f.push('payload=?'); v.push(JSON.stringify(patch.payload || {})); }
  if (!f.length) return pub(cur);
  f.push('updated_at=?'); v.push(Date.now()); v.push(id);
  db.prepare(`UPDATE activities SET ${f.join(',')} WHERE id=?`).run(...v);
  const a = pub(row(id));
  broadcast('update', a);
  return a;
}

function resolve(id, state = 'success') {
  const st = state === 'cancel' ? 'canceled' : (['success', 'error', 'canceled'].includes(state) ? state : 'success');
  const cur = row(id);
  if (!cur) return null;
  if (FINISHED.includes(cur.state)) return pub(cur);
  db.prepare('UPDATE activities SET state=?, updated_at=? WHERE id=?').run(st, Date.now(), id);
  const a = pub(row(id));
  broadcast('update', a);
  return a;
}

function get(id) { return pub(row(id)); }

function listActive(adminId) {
  return db.prepare(`SELECT * FROM activities WHERE state IN ('pending','running') AND (user_id IS NULL OR user_id=?)
    ORDER BY priority DESC, created_at ASC`).all(adminId).map(pub);
}

// 全局（全部管理员）通知：同 type 已有 active 活动时合并更新（计数累加进 subtitle 由调用方给出），防刷屏。
function notifyGlobal({ type, title, subtitle, priority = 30, ttl_ms = 10 * 60 * 1000, payload = {} }) {
  const ex = db.prepare(`SELECT * FROM activities WHERE user_id IS NULL AND type=? AND state IN ('pending','running') ORDER BY created_at DESC LIMIT 1`).get(type);
  if (ex) return update(ex.id, { title, subtitle, payload });
  return create({ user_id: null, type, title, subtitle, priority, ttl_ms, payload });
}

// 清理：终态超过 1 小时删除；active 且 ttl 到期（updated_at + ttl < now）删除并广播 remove。
function cleanup() {
  const now = Date.now();
  const stale = db.prepare(`SELECT * FROM activities WHERE (state IN ('success','error','canceled') AND updated_at < ?) OR (state IN ('pending','running') AND ttl_ms > 0 AND updated_at + ttl_ms < ?)`).all(now - 3600000, now);
  stale.forEach(a => { db.prepare('DELETE FROM activities WHERE id=?').run(a.id); broadcast('remove', pub(a)); });
  return stale.length;
}
setInterval(() => { try { cleanup(); } catch {} }, 60000).unref();

function enabled() {
  const r = db.prepare("SELECT value FROM site_settings WHERE key='island_enabled'").get();
  return !r || r.value !== '0';
}
function setEnabled(on) {
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('island_enabled', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(on ? '1' : '0');
}

module.exports = { create, update, resolve, get, listActive, notifyGlobal, cleanup, subscribe, unsubscribe, broadcast, enabled, setEnabled, FINISHED };
