/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (25) 定位功能升级：用户许可制 + 后台按用户定制权限。
   红线（不可动摇）：定位只能在用户本人主动开启「安全定位」并授予浏览器定位权限后，
   在安全时刻（登录成功 / 大额支付确认前）记录；聊天发位置永远是用户主动选点发送。
   后台的「定位权限」只是功能资格开关（决定该用户能不能用定位功能），不是采集开关：
   管理员开通资格 ≠ 开始采集。用户没在自己设置里打开、或没给浏览器权限时，
   服务端收不到、也不会伪造任何位置记录。禁止默认开启、禁止强制弹窗、禁止总锁不许用户关。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const loc = require('../utils/loc');

const now = () => Date.now();

db.exec(`CREATE TABLE IF NOT EXISTS user_location_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid INTEGER NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  address TEXT DEFAULT '', city TEXT DEFAULT '',
  ip TEXT DEFAULT '', ua TEXT DEFAULT '',
  source TEXT NOT NULL DEFAULT 'chat_share',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ulr_uid ON user_location_record(uid, created_at);
CREATE INDEX IF NOT EXISTS idx_ulr_time ON user_location_record(created_at);
CREATE TABLE IF NOT EXISTS loc_audit25 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL DEFAULT 'user',
  actor_id INTEGER NOT NULL DEFAULT 0,
  target_uid INTEGER NOT NULL DEFAULT 0,
  action TEXT NOT NULL, detail TEXT DEFAULT '', ip TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loca25_time ON loc_audit25(created_at);`);
const addCol = (t, c, d) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`).run(); } catch {} };
addCol('users', 'loc_perm', 'INTEGER');            // (25) 定位资格：NULL=跟随全局默认；0=未开通 1=可使用 2=管理员禁用
addCol('users', 'sec_loc_on', 'INTEGER DEFAULT 0'); // (25) 安全定位：用户本人开关，默认关闭（红线：绝不默认开启）

/* ---------- 设置 ---------- */
function getSet(key, def) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r && r.value !== null && r.value !== '' ? String(r.value) : def; } catch { return def; }
}
function setSet(key, val) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(val));
}
function policy25() {
  return {
    global_on: getSet('loc25_global_on', '1') === '1',
    default_perm: [0, 1].includes(Number(getSet('loc25_default_perm', '0'))) ? Number(getSet('loc25_default_perm', '0')) : 0,
    retention_days: Math.min(3650, Math.max(1, Number(getSet('loc25_retention_days', '90')) || 90)),
    risk_link: getSet('loc25_risk_link', '1') === '1',
  };
}

/* ---------- 资格与状态 ---------- */
const PERM_LABEL = { 0: '未开通', 1: '可使用', 2: '已禁用' };
function userRow(uid) { return db.prepare('SELECT id, username, account, status, loc_perm, sec_loc_on FROM users WHERE id=?').get(uid) || null; }
function effectivePerm(u, pol) {
  if (!u) return 0;
  if (u.loc_perm === null || u.loc_perm === undefined) return pol.default_perm;
  return [0, 1, 2].includes(Number(u.loc_perm)) ? Number(u.loc_perm) : 0;
}
/* 定位总状态：can_chat / can_security 都必须「全局开 + 资格=可使用」；
   can_security 还必须叠加用户本人开关 sec_loc_on=1（双开关缺一不可）。 */
function locGate25(uid) {
  const pol = policy25();
  const u = userRow(uid);
  if (!u) return { exists: false, global_on: pol.global_on, perm: 0, perm_label: PERM_LABEL[0], perm_explicit: false, sec_on: false, can_chat: false, can_security: false, status: '' };
  const perm = effectivePerm(u, pol);
  const sec_on = Number(u.sec_loc_on) === 1;
  const active = u.status === 'active';
  const can_chat = pol.global_on && perm === 1 && active;
  const can_security = can_chat && sec_on;
  return { exists: true, global_on: pol.global_on, perm, perm_label: PERM_LABEL[perm], perm_explicit: u.loc_perm !== null && u.loc_perm !== undefined, sec_on, can_chat, can_security, status: u.status };
}

/* ---------- 审计（定位专用，不可删除；管理员操作另写 admin_logs 哈希链） ---------- */
function audit25(actorType, actorId, targetUid, action, detail, ip) {
  try { db.prepare('INSERT INTO loc_audit25(actor_type, actor_id, target_uid, action, detail, ip, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(actorType, Number(actorId) || 0, Number(targetUid) || 0, String(action), String(detail || '').slice(0, 500), String(ip || ''), now()); } catch {}
}

function cityOf(address) {
  let s = String(address || '');
  s = s.replace(/^.*?(省|自治区|特别行政区)/, '');
  const m = s.match(/([一-龥]{2,}?市)/);
  if (m) return m[1];
  const m2 = s.match(/([一-龥]{2,}?(?:州|盟|地区))/);
  return m2 ? m2[1] : '';
}

function insertRecord(uid, lat, lng, address, city, source, req) {
  const info = db.prepare('INSERT INTO user_location_record(uid, lat, lng, address, city, ip, ua, source, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(uid, Number(lat), Number(lng), String(address || '').slice(0, 200), String(city || '').slice(0, 64),
      String((req && req.ip) || ''), String((req && req.headers && req.headers['user-agent']) || '').slice(0, 160), source, now());
  return Number(info.lastInsertRowid);
}
/* 聊天主动分享位置时镜像一条（来源 chat_share）；由 features26 在发送成功后调用 */
function recordChatShare25(uid, lat, lng, address, city) {
  try { return insertRecord(uid, lat, lng, address, city || cityOf(address), 'chat_share', null); } catch { return 0; }
}

/* ---------- 风控联动：城市跳变告警（只告警，不拦截正常使用） ---------- */
function riskEval25(uid, recId, source) {
  try {
    const pol = policy25();
    if (!pol.risk_link) return false;
    if (source !== 'security_login' && source !== 'security_pay') return false;
    const cur = db.prepare('SELECT * FROM user_location_record WHERE id=?').get(recId);
    if (!cur || !cur.city) return false;
    const prev = db.prepare("SELECT * FROM user_location_record WHERE uid=? AND id<? AND source IN ('security_login','security_pay') AND city!='' ORDER BY id DESC LIMIT 1").get(uid, recId);
    if (!prev || !prev.city || prev.city === cur.city) return false;
    const u = userRow(uid);
    const name = u ? u.username : ('用户' + uid);
    const detail = `定位城市跳变：用户 ${name}（ID ${uid}）安全定位由「${prev.city}」变为「${cur.city}」（来源 ${source === 'security_login' ? '登录' : '大额支付'}，地址 ${cur.address || '—'}）`;
    try { require('../utils/sec24').alert('location', detail, { userId: uid, ip: cur.ip || '' }); } catch {}
    audit25('system', 0, uid, 'risk_alert', detail, cur.ip || '');
    try { require('./email').notifyUser(uid, '小聊安全提醒：登录/支付位置异常', `你的账号安全定位城市刚刚由「${prev.city}」变为「${cur.city}」。如非本人操作，请尽快修改密码并检查账号安全。`); } catch {}
    return true;
  } catch { return false; }
}

/* ---------- 保留期清理 ---------- */
function cleanupLoc25() {
  try {
    const days = policy25().retention_days;
    const cutoff = now() - days * 86400000;
    const del = db.prepare('DELETE FROM user_location_record WHERE created_at<?').run(cutoff);
    if (del.changes > 0) audit25('system', 0, 0, 'retention_cleanup', `按保留期 ${days} 天清理过期定位记录 ${del.changes} 条`, '');
    return del.changes;
  } catch { return 0; }
}

/* ================= 用户端 ================= */
const router = express.Router();

router.get('/location/my-state', auth, (req, res) => {
  const g = locGate25(req.userId);
  res.json({ ok: true, ...g, retention_days: policy25().retention_days });
});

/* 用户本人开关安全定位：开 → 必须全局开+资格可使用；关 → 永远允许（红线：不许总锁） */
router.post('/privacy/set-auto-location', auth, (req, res) => {
  const on = !!(req.body && (req.body.on === true || req.body.on === 1 || req.body.on === '1'));
  const g = locGate25(req.userId);
  if (!g.exists) return res.status(404).json({ msg: '账号不存在' });
  if (on) {
    if (!g.global_on) return res.status(403).json({ msg: '定位功能已被管理员全局关闭' });
    if (g.perm === 2) return res.status(403).json({ msg: require('../middleware/admin-auth').permDeniedMsg('location') });
    if (g.perm !== 1) return res.status(403).json({ msg: '未开通定位权限，请联系管理员开通' });
  }
  db.prepare('UPDATE users SET sec_loc_on=? WHERE id=?').run(on ? 1 : 0, req.userId);
  audit25('user', req.userId, req.userId, on ? 'switch_on' : 'switch_off', on ? '用户开启安全定位' : '用户关闭安全定位', req.ip);
  res.json({ ok: true, sec_on: on, state: locGate25(req.userId) });
});

/* 安全时刻上报：双开关（管理员资格=可使用 且 用户开关=开）缺一 403；封禁账号在 auth 层已拦，这里再查一次状态 */
router.post('/location/upload-auto', auth, (req, res) => {
  const source = String((req.body && req.body.source) || '');
  if (source !== 'security_login' && source !== 'security_pay') return res.status(400).json({ msg: '来源不合法' });
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  if (!loc.validLatLng(lat, lng)) return res.status(400).json({ msg: '坐标不合法' });
  const g = locGate25(req.userId);
  if (!g.exists) return res.status(404).json({ msg: '账号不存在' });
  if (g.status !== 'active') return res.status(403).json({ msg: '账号状态异常，已停止定位记录' });
  if (!g.global_on) return res.status(403).json({ msg: '定位功能已被管理员全局关闭' });
  if (g.perm !== 1) return res.status(403).json({ msg: g.perm === 2 ? '定位权限已被管理员禁用' : '未开通定位权限' });
  if (!g.sec_on) return res.status(403).json({ msg: '你尚未开启安全定位' });
  const address = String(req.body.address || '').slice(0, 200);
  const city = String(req.body.city || '').slice(0, 64) || cityOf(address);
  const id = insertRecord(req.userId, lat, lng, address, city, source, req);
  const alerted = riskEval25(req.userId, id, source);
  res.json({ ok: true, id, risk_alert: alerted });
});

/* 本人定位历史（全部来源，标注来源事件） */
const SOURCE_LABEL = { chat_share: '聊天分享位置', security_login: '登录安全定位', security_pay: '大额支付安全定位' };
router.get('/location/history', auth, (req, res) => {
  /* (28) ⑥ 刷脸解锁隐私数据：开启核验的用户查看本人定位历史前须持 privacy ticket */
  { const gate = require('./face').faceGate(req, 'privacy'); if (gate.required && !gate.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '查看定位历史需先完成扫脸核验' }); }
  const rows = db.prepare('SELECT id, lat, lng, address, city, source, created_at FROM user_location_record WHERE uid=? ORDER BY id DESC LIMIT 300').all(req.userId);
  res.json({ ok: true, list: rows.map(r => ({ ...r, source_label: SOURCE_LABEL[r.source] || r.source })) });
});
router.delete('/location/history', auth, (req, res) => {
  const del = db.prepare('DELETE FROM user_location_record WHERE uid=?').run(req.userId);
  audit25('user', req.userId, req.userId, 'clear_history', `用户清空本人定位历史 ${del.changes} 条`, req.ip);
  res.json({ ok: true, deleted: del.changes });
});

/* 地点搜索（复用 f26 同款 Nominatim 降级搜索） */
router.get('/location/search-place', auth, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ ok: true, list: [] });
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=8&accept-language=zh-CN&q=' + encodeURIComponent(q),
      { headers: { 'User-Agent': 'XiaoChat/1.0 (self-hosted)' } });
    const arr = await r.json();
    res.json({ ok: true, list: (arr || []).map(x => ({ name: x.display_name, lat: Number(x.lat), lng: Number(x.lon) })) });
  } catch { res.status(502).json({ msg: '地点搜索服务暂时不可用' }); }
});

/* 聊天发送定位（与 /api/f26/send-location 同口径，另加资格门：未开通/禁用/全局关 → 403） */
function userOf(uid) { return db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(uid); }
function ioInst() { try { return require('../utils/io').getIo(); } catch { return null; } }
function insertPrivateMsg25(fromId, toId, type, content, extra) {
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(fromId, toId, type, content || '', extra ? JSON.stringify(extra) : '', now());
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  const i = ioInst(); if (i) { i.to('room:user:' + toId).emit('private:new', msg); i.to('room:user:' + fromId).emit('private:echo', msg); }
  return msg;
}
function insertGroupMsg25(fromId, groupId, type, content, extra) {
  const info = db.prepare("INSERT INTO messages_group(group_id, from_id, type, content, mentions, extra, created_at) VALUES (?,?,?,?, '[]', ?, ?)")
    .run(groupId, fromId, type, content || '', extra ? JSON.stringify(extra) : '', now());
  const row = db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(info.lastInsertRowid));
  const me = userOf(fromId);
  const msg = { ...row, username: me ? me.username : '', avatar: me ? me.avatar : '' };
  const i = ioInst(); if (i) i.to('group:' + groupId).emit('group:new', msg);
  return msg;
}
router.post('/chat/send-location', auth, (req, res) => {
  const g = locGate25(req.userId);
  if (!g.can_chat) return res.status(403).json({ msg: !g.global_on ? '定位功能已被管理员全局关闭' : (g.perm === 2 ? '你的定位权限已被管理员禁用' : '未开通定位权限，请联系管理员开通') });
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  if (!loc.validLatLng(lat, lng)) return res.status(400).json({ msg: '坐标不合法' });
  const kind = req.body.convKind === 'group' ? 'group' : 'private';
  const convId = Number(req.body.convId);
  const name = String(req.body.name || '我的位置').slice(0, 80);
  const address = String(req.body.address || '').slice(0, 200);
  const extra = { lat, lng, name, address };
  const content = address || name;
  let msg;
  if (kind === 'group') {
    const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(convId, req.userId);
    if (!m) return res.status(403).json({ msg: '不在群内' });
    msg = insertGroupMsg25(req.userId, convId, 'location', content, extra);
  } else {
    const target = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(convId);
    if (!target) return res.status(404).json({ msg: '对方不存在' });
    const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(convId, req.userId);
    if (blocked) return res.status(403).json({ msg: '对方已将你拉黑，发送失败' });
    msg = insertPrivateMsg25(req.userId, convId, 'location', content, extra);
  }
  loc.recordLocation(req.userId, 'send', lat, lng, { name, address, convKind: kind, convId });
  recordChatShare25(req.userId, lat, lng, address, String(req.body.city || ''));
  res.json({ ok: true, msg });
});

/* ================= 后台：定位管控 ================= */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'location')) return res.status(403).json({ code: 403, msg: '无定位管控权限' });
  next();
});

adminRouter.get('/policy', (req, res) => {
  const pol = policy25();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const total = db.prepare('SELECT COUNT(*) c FROM user_location_record').get().c;
  const todayCount = db.prepare('SELECT COUNT(*) c FROM user_location_record WHERE created_at>=?').get(today.getTime()).c;
  const usersCount = db.prepare('SELECT COUNT(DISTINCT uid) c FROM user_location_record').get().c;
  res.json({ ok: true, policy: pol, stats: { total, today: todayCount, users: usersCount } });
});
adminRouter.put('/policy', (req, res) => {
  const b = req.body || {};
  /* (28) ⑨ 关闭定位上报属高危操作：录入过人脸的管理员须持 admin ticket */
  if (b.global_on !== undefined && !b.global_on) { const g = require('./face').adminFaceGate(req); if (g.required && !g.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '关闭定位上报需先完成管理员人脸核验' }); }
  const before = policy25();
  if (b.global_on !== undefined) setSet('loc25_global_on', b.global_on ? '1' : '0');
  if (b.default_perm !== undefined) { const v = Number(b.default_perm); if (![0, 1].includes(v)) return res.status(400).json({ msg: '默认资格只能是 0（未开通）或 1（可使用）' }); setSet('loc25_default_perm', String(v)); }
  if (b.retention_days !== undefined) { const v = Number(b.retention_days); if (!Number.isFinite(v) || v < 1 || v > 3650) return res.status(400).json({ msg: '保留天数不合法（1–3650）' }); setSet('loc25_retention_days', String(Math.floor(v))); }
  if (b.risk_link !== undefined) setSet('loc25_risk_link', b.risk_link ? '1' : '0');
  const after = policy25();
  writeLog(req.admin.id, 'loc25_policy', 'site', 0, { before, after }, req.ip);
  audit25('admin', req.admin.id, 0, 'policy_change', JSON.stringify(after), req.ip);
  const cleaned = cleanupLoc25(); // 保存策略时顺带按保留期清理一次（定时任务也会跑）
  res.json({ ok: true, policy: after, cleaned });
});

function recordRow(r, canPrecise) {
  /* (v1.16.2) 精确坐标仅 security/站长：location 权限管资格/策略/城市级记录，坐标脱敏 */
  return { id: r.id, uid: r.uid, username: r.username || '', account: r.account || '', lat: canPrecise ? r.lat : null, lng: canPrecise ? r.lng : null, precise_hidden: !canPrecise, address: r.address || '', city: r.city || '', ip: r.ip || '', ua: r.ua || '', source: r.source, source_label: SOURCE_LABEL[r.source] || r.source, created_at: r.created_at };
}
const canPrecise25 = req => isOwner(req.admin) || hasPerm(req.admin, 'security');
function recordWhere(q) {
  const where = [], args = [];
  if (q.uid) { where.push('r.uid=?'); args.push(Number(q.uid)); }
  if (q.kw) { where.push('(u.username LIKE ? OR u.account LIKE ?)'); args.push('%' + q.kw + '%', '%' + q.kw + '%'); }
  if (q.city) { where.push('r.city LIKE ?'); args.push('%' + q.city + '%'); }
  if (q.source) { where.push('r.source=?'); args.push(String(q.source)); }
  if (q.from) { const t = Number(q.from); if (Number.isFinite(t)) { where.push('r.created_at>=?'); args.push(t); } }
  if (q.to) { const t = Number(q.to); if (Number.isFinite(t)) { where.push('r.created_at<=?'); args.push(t); } }
  return { sql: where.length ? ' WHERE ' + where.join(' AND ') : '', args };
}
adminRouter.get('/records', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = 20;
  const { sql, args } = recordWhere(req.query);
  const total = db.prepare('SELECT COUNT(*) c FROM user_location_record r JOIN users u ON u.id=r.uid' + sql).get(...args).c;
  const rows = db.prepare('SELECT r.*, u.username, u.account FROM user_location_record r JOIN users u ON u.id=r.uid' + sql + ' ORDER BY r.id DESC LIMIT ? OFFSET ?')
    .all(...args, size, (page - 1) * size);
  const cp = canPrecise25(req);
  writeLog(req.admin.id, 'loc25_records_view', 'location', 0, { count: rows.length, precise: cp }, req.ip);
  res.json({ ok: true, total, page, size, list: rows.map(r => recordRow(r, cp)), precise_hidden: !cp });
});
adminRouter.get('/records/export', (req, res) => {
  /* (v1.16.2) 含精确坐标的导出仅 security/站长 */
  if (!canPrecise25(req)) return res.status(403).json({ code: 403, msg: '权限不足：定位记录导出含精确坐标，仅安全权限（security）管理员或超级站长可导出。请找站长在「角色 & 权限管理」开通 security 后重试。' });
  const { sql, args } = recordWhere(req.query);
  const rows = db.prepare('SELECT r.*, u.username, u.account FROM user_location_record r JOIN users u ON u.id=r.uid' + sql + ' ORDER BY r.id DESC LIMIT 5000').all(...args);
  const escCsv = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
  const lines = ['id,uid,username,account,lat,lng,address,city,ip,source,created_at'];
  for (const r of rows) lines.push([r.id, r.uid, escCsv(r.username), escCsv(r.account), r.lat, r.lng, escCsv(r.address), escCsv(r.city), escCsv(r.ip), r.source, new Date(r.created_at).toISOString()].join(','));
  writeLog(req.admin.id, 'loc25_export', 'location', 0, { count: rows.length, filters: req.query }, req.ip);
  audit25('admin', req.admin.id, 0, 'export', `导出定位记录 ${rows.length} 条`, req.ip);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="loc25-records.csv"');
  res.send('﻿' + lines.join('\n'));
});

/* 按用户搜索 + 定制资格 */
adminRouter.get('/users/search', (req, res) => {
  const kw = String(req.query.q || '').trim();
  const pol = policy25();
  let rows;
  if (!kw) rows = db.prepare('SELECT id, username, account, status, loc_perm, sec_loc_on FROM users ORDER BY id DESC LIMIT 20').all();
  else if (/^\d+$/.test(kw)) rows = db.prepare('SELECT id, username, account, status, loc_perm, sec_loc_on FROM users WHERE id=? OR username LIKE ? OR account LIKE ? LIMIT 20').all(Number(kw), '%' + kw + '%', '%' + kw + '%');
  else rows = db.prepare('SELECT id, username, account, status, loc_perm, sec_loc_on FROM users WHERE username LIKE ? OR account LIKE ? LIMIT 20').all('%' + kw + '%', '%' + kw + '%');
  const list = rows.map(u => {
    const perm = effectivePerm(u, pol);
    const cnt = db.prepare('SELECT COUNT(*) c FROM user_location_record WHERE uid=?').get(u.id).c;
    const last = db.prepare('SELECT created_at, city FROM user_location_record WHERE uid=? ORDER BY id DESC LIMIT 1').get(u.id);
    return { id: u.id, username: u.username, account: u.account, status: u.status, perm, perm_label: PERM_LABEL[perm], perm_explicit: u.loc_perm !== null && u.loc_perm !== undefined, sec_on: Number(u.sec_loc_on) === 1, record_count: cnt, last_at: last ? last.created_at : 0, last_city: last ? (last.city || '') : '' };
  });
  res.json({ ok: true, list });
});
adminRouter.post('/users/:id/perm', (req, res) => {
  const uid = Number(req.params.id);
  const u = userRow(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const v = req.body && req.body.perm;
  if (v !== null && ![0, 1, 2].includes(Number(v))) return res.status(400).json({ msg: '资格值不合法（0 未开通 / 1 可使用 / 2 禁用 / null 跟随默认）' });
  db.prepare('UPDATE users SET loc_perm=? WHERE id=?').run(v === null ? null : Number(v), uid);
  const after = locGate25(uid);
  writeLog(req.admin.id, 'loc25_perm', 'user', uid, { perm: v, label: v === null ? '跟随默认' : PERM_LABEL[Number(v)] }, req.ip);
  audit25('admin', req.admin.id, uid, 'perm_change', `资格设为 ${v === null ? '跟随默认' : PERM_LABEL[Number(v)]}（生效：${after.perm_label}，用户开关 ${after.sec_on ? '开' : '关'}）`, req.ip);
  res.json({ ok: true, state: after });
});
adminRouter.get('/users/:id/records', (req, res) => {
  const uid = Number(req.params.id);
  const u = userRow(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const rows = db.prepare('SELECT r.*, u.username, u.account FROM user_location_record r JOIN users u ON u.id=r.uid WHERE r.uid=? ORDER BY r.id DESC LIMIT 300').all(uid);
  const cp = canPrecise25(req);
  writeLog(req.admin.id, 'loc25_user_records_view', 'user', uid, { count: rows.length, precise: cp }, req.ip);
  res.json({ ok: true, user: { id: u.id, username: u.username, account: u.account, status: u.status }, state: locGate25(uid), list: rows.map(r => recordRow(r, cp)), precise_hidden: !cp });
});
adminRouter.get('/audit', (req, res) => {
  const rows = db.prepare('SELECT * FROM loc_audit25 ORDER BY id DESC LIMIT 200').all();
  res.json({ ok: true, list: rows });
});

module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.locGate25 = locGate25;
module.exports.recordChatShare25 = recordChatShare25;
module.exports.cleanupLoc25 = cleanupLoc25;
module.exports.policy25 = policy25;
