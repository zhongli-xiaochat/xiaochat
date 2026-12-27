/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 模块5：二维码 + 扫码支付全套
// 统一口径：码里只放短 key（XCQR:<key>），状态/过期/作废全在后端 qrcode_record；
// 群邀请码与 (16) features38 群二维码共用同一 token：generate-group 同步写 groups.qr_token/qr_expires，
// 扫码解析两条路径（新 /api/qrcode/info 与旧 join-by-code）指向同一群、同一过期时间，不再两套打架。
// 支付走钱包账本链路（wallet.debit/credit，哈希链），订单 pay_order 全状态机；付款码一次性凭证防重放。
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const wallet = require('./wallet');
const { pwOrFace } = require('./features46');
const sec24 = require('../utils/sec24');
const { hashQrToken } = require('../utils/token-hash1290');
const { idemMiddleware } = require('../utils/idempotency1289');

db.exec(`CREATE TABLE IF NOT EXISTS qrcode_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code_key TEXT UNIQUE, type TEXT, target_id INTEGER DEFAULT 0,
  fixed_amount_cents INTEGER DEFAULT 0, expire_at INTEGER DEFAULT 0, once_only INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active', create_uid INTEGER DEFAULT 0, meta TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS pay_order (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_no TEXT UNIQUE, pay_uid INTEGER DEFAULT 0, receive_uid INTEGER DEFAULT 0,
  amount_cents INTEGER DEFAULT 0, fee_cents INTEGER DEFAULT 0, remark TEXT DEFAULT '', channel TEXT DEFAULT 'wallet',
  status TEXT DEFAULT 'pending', qrcode_key TEXT DEFAULT '', ip TEXT DEFAULT '',
  created_at INTEGER DEFAULT 0, paid_at INTEGER DEFAULT 0, refund_at INTEGER DEFAULT 0, expire_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS pay_refund_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER DEFAULT 0, apply_uid INTEGER DEFAULT 0,
  amount_cents INTEGER DEFAULT 0, reason TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  created_at INTEGER DEFAULT 0, handled_by INTEGER DEFAULT 0, handled_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS scan_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER DEFAULT 0, ip TEXT DEFAULT '', code_key TEXT DEFAULT '',
  result TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS qr_bans (user_id INTEGER PRIMARY KEY, reason TEXT DEFAULT '', created_at INTEGER DEFAULT 0)`);
db.exec(`CREATE TABLE IF NOT EXISTS scan_login_sessions (
  code_key TEXT PRIMARY KEY, status TEXT DEFAULT 'pending', uid INTEGER DEFAULT 0, token TEXT DEFAULT '',
  created_at INTEGER DEFAULT 0, confirmed_at INTEGER DEFAULT 0
)`);

/* v1.23.57 扫码令牌哈希落库 + 扫码登录 poll_secret/过期/领取现签 */
for (const sql of [
  "ALTER TABLE qrcode_record ADD COLUMN code_hash TEXT DEFAULT ''",
  "ALTER TABLE scan_login_sessions ADD COLUMN key_hash TEXT DEFAULT ''",
  "ALTER TABLE scan_login_sessions ADD COLUMN poll_hash TEXT DEFAULT ''",
  "ALTER TABLE scan_login_sessions ADD COLUMN expires_at INTEGER DEFAULT 0",
  "ALTER TABLE scan_login_sessions ADD COLUMN claimed_at INTEGER DEFAULT 0",
]) { try { db.exec(sql); } catch {} }
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_qrcode_hash1290 ON qrcode_record(code_hash) WHERE code_hash<>''"); } catch {}
try { // 存量明文一次性迁移为哈希并清原文；扫码登录存量会话直接作废（本就120秒）
  for (const r of db.prepare("SELECT id,code_key FROM qrcode_record WHERE code_key IS NOT NULL AND code_key<>''").all())
    db.prepare("UPDATE qrcode_record SET code_hash=?,code_key=NULL WHERE id=?").run(hashQrToken(r.code_key), r.id);
  db.prepare("UPDATE qrcode_record SET code_key=NULL WHERE code_key=''").run(); /* fix1297 ''占UNIQUE,第二张码起必500;NULL可多行 */
  db.prepare("UPDATE scan_login_sessions SET token='',status='expired' WHERE status IN ('pending','confirmed')").run();
  db.prepare("UPDATE scan_log SET code_key=substr(code_key,1,8) WHERE length(code_key)>8").run();
} catch {}
const TYPES = ['user_card', 'group_invite', 'scan_login', 'pay_receive', 'pay_paycode', 'custom_link'];
function newKey() { return crypto.randomBytes(16).toString('hex'); } // v1.23.57 128-bit
function qrOn() { return sec24.get('qr_enabled', '1') === '1'; }
function qrPayOn() { return sec24.get('qr_pay_enabled', '1') === '1'; }
function isBanned(uid) { try { return !!db.prepare('SELECT user_id FROM qr_bans WHERE user_id=?').get(uid); } catch { return false; } }
function logScan(uid, ip, key, result) {
  try { db.prepare('INSERT INTO scan_log(uid, ip, code_key, result, created_at) VALUES (?,?,?,?,?)').run(uid || 0, ip || '', key ? hashQrToken(key).slice(0, 16) : '', String(result).slice(0, 60), Date.now()); } catch {}
}
function auditScan(uid, ip, key, result) { logScan(uid, ip, key, result); }
function getRecord(key) {
  if (!key) return null;
  const r = db.prepare('SELECT * FROM qrcode_record WHERE code_hash=?').get(hashQrToken(key));
  if (r) { r.code_key = String(key); return r; }
  const legacy = db.prepare('SELECT * FROM qrcode_record WHERE code_key=?').get(key);
  if (legacy) { try { db.prepare("UPDATE qrcode_record SET code_hash=?,code_key=NULL WHERE id=?").run(hashQrToken(key), legacy.id); } catch {} }
  return legacy;
}
function groupByQrToken(token) {
  if (!token) return null;
  let g = db.prepare('SELECT * FROM groups WHERE qr_token=?').get(hashQrToken(token));
  if (!g) { g = db.prepare('SELECT * FROM groups WHERE qr_token=?').get(token);
    if (g) { try { db.prepare('UPDATE groups SET qr_token=? WHERE id=?').run(hashQrToken(token), g.id); } catch {} } }
  return g;
}
function recordState(r) {
  if (!r) return 'notfound';
  if (r.status !== 'active') return r.status; // revoked
  if (r.expire_at && r.expire_at <= Date.now()) return 'expired';
  return 'active';
}
function makeRecord(type, targetId, uid, { fixed = 0, expireAt = 0, once = 0, meta = '' } = {}) {
  const key = newKey();
  db.prepare('INSERT INTO qrcode_record(code_key, code_hash, type, target_id, fixed_amount_cents, expire_at, once_only, create_uid, meta, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(null, hashQrToken(key), type, targetId || 0, fixed || 0, expireAt || 0, once ? 1 : 0, uid || 0, meta || '', Date.now());
  const rec = getRecord(key); rec.code_key = key; return rec;
}
// 扫码风控：单用户 60s 内扫码次数（scan_log 计数）
function scanRateOk(uid) {
  const max = sec24.num('qr_scan_rate_max', 30);
  const c = db.prepare('SELECT COUNT(*) c FROM scan_log WHERE uid=? AND created_at>?').get(uid, Date.now() - 60000).c;
  return c < max;
}
function pubUser(uid) {
  const u = db.prepare('SELECT id, username, avatar, custom_id FROM users WHERE id=?').get(uid);
  return u || null;
}
function myShop(uid) {
  try { return db.prepare("SELECT id, name FROM food_shops WHERE owner_id=? AND status='approved' ORDER BY id LIMIT 1").get(uid); } catch { return null; }
}

/* ================= 用户端 ================= */
const router = express.Router();

// 扫码登录：PC 端未登录先领码（公开，靠全局限流+验证码网关兜底）
router.post('/qrcode/generate-login', (req, res) => {
  if (!qrOn()) return res.status(403).json({ msg: '二维码功能已关闭' });
  const rec = makeRecord('scan_login', 0, 0, { expireAt: Date.now() + 120000, once: 1 });
  const pollSecret = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO scan_login_sessions(code_key, key_hash, poll_hash, expires_at, created_at) VALUES (?,?,?,?,?)')
    .run(hashQrToken(rec.code_key), hashQrToken(rec.code_key), hashQrToken(pollSecret), Date.now() + 120000, Date.now()); /* code_key主键只存哈希 */
  res.json({ ok: true, key: rec.code_key, poll_secret: pollSecret, payload: 'XCQR:' + rec.code_key, expires_in: 120 });
});
router.get('/qrcode/login-status', (req, res) => {
  const key = String(req.query.key || '');
  const poll = String(req.query.poll_secret || req.headers['x-poll-secret'] || '');
  const s = db.prepare('SELECT * FROM scan_login_sessions WHERE key_hash=?').get(hashQrToken(key));
  if (!s) return res.status(404).json({ msg: '二维码不存在' });
  if (!poll || hashQrToken(poll) !== s.poll_hash) return res.status(403).json({ msg: '缺少领取凭证' });
  if (!s.expires_at || s.expires_at <= Date.now() || s.status === 'expired') {
    db.prepare("UPDATE scan_login_sessions SET status='expired', token='' WHERE key_hash=?").run(s.key_hash);
    return res.json({ status: 'expired' });
  }
  if (s.status === 'confirmed') {
    const upd = db.prepare("UPDATE scan_login_sessions SET status='claimed', claimed_at=?, token='' WHERE key_hash=? AND status='confirmed' AND claimed_at=0 AND expires_at>?")
      .run(Date.now(), s.key_hash, Date.now());
    if (!upd.changes) return res.json({ status: 'expired' });
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(s.uid);
    if (!user || user.status !== 'active') return res.status(403).json({ msg: '账号不可用' });
    const T = require('../utils/tokens'); const pair = T.issuePair(user);
    T.setUserRefreshCookie(req, res, pair.refreshToken);
    return res.json({ status: 'confirmed', token: pair.token, refreshToken: T.bodyRefreshToken(req, pair.refreshToken) });
  }
  const rec = getRecord(key);
  if (!rec || recordState(rec) !== 'active') return res.json({ status: 'expired' });
  res.json({ status: s.status });
});

router.use(['/qrcode', '/pay'], auth);
router.use(['/qrcode', '/pay'], (req, res, next) => {
  if (!qrOn() && !(req.originalUrl || '').includes('/pay/')) /* fix1288 req.path 截断修复 */ return res.status(403).json({ msg: '二维码功能已由管理员关闭' });
  if (isBanned(req.userId)) return res.status(403).json({ msg: '你的扫码/收付款功能已被禁用（风控）' });
  next();
});

/* ---------- 生成 ---------- */
router.post('/qrcode/generate-user', (req, res) => {
  // 刷新即作废旧码
  db.prepare("UPDATE qrcode_record SET status='revoked' WHERE type='user_card' AND create_uid=? AND status='active'").run(req.userId);
  const rec = makeRecord('user_card', req.userId, req.userId);
  res.json({ ok: true, key: rec.code_key, payload: 'XCQR:' + rec.code_key, type: 'user_card', expire_at: 0 });
});
router.post('/qrcode/generate-group', (req, res) => {
  const gid = Number((req.body || {}).groupId);
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(gid);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  const mem = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!mem || (g.owner_id !== req.userId && mem.role !== 'admin')) return sec24.denyResource(req, res, 'POST /qrcode/generate-group', gid);
  const mode = String((req.body || {}).expire || '7d');
  const map = { permanent: 0, '7d': 7 * 86400000, '24h': 86400000, once: 30 * 86400000 };
  if (!(mode in map)) return res.status(400).json({ msg: '有效期参数不对' });
  const expireAt = map[mode] ? Date.now() + map[mode] : 0;
  const rec = makeRecord('group_invite', gid, req.userId, { expireAt, once: mode === 'once' ? 1 : 0 });
  // 与 (16) 群二维码统一：同一 token 同步进 groups.qr_token（旧群设置页/旧解析路径读同一份）
  db.prepare('UPDATE groups SET qr_token = ?, qr_expires = ? WHERE id = ?')
    .run(hashQrToken(rec.code_key), expireAt || Date.now() + 3650 * 86400000, gid);
  res.json({ ok: true, key: rec.code_key, payload: 'XCQR:' + rec.code_key, type: 'group_invite', expire_at: expireAt, once_only: mode === 'once' });
});
router.post('/qrcode/generate-receive', (req, res) => {
  const fixed = Math.max(0, Math.floor(Number((req.body || {}).fixed_amount_cents) || 0));
  const merchant = !!((req.body || {}).merchant);
  let shop = null;
  if (merchant) {
    shop = myShop(req.userId);
    if (!shop) return res.status(403).json({ msg: '你还没有已通过审核的店铺，不能生成商户收款码' });
  }
  const rec = makeRecord('pay_receive', req.userId, req.userId, { fixed, meta: JSON.stringify({ merchant: merchant ? 1 : 0, shop_id: shop ? shop.id : 0, shop_name: shop ? shop.name : '' }) });
  res.json({ ok: true, key: rec.code_key, payload: 'XCQR:' + rec.code_key, type: 'pay_receive', fixed_amount_cents: fixed, merchant });
});
router.post('/qrcode/generate-paycode', (req, res) => {
  if (sec24.get('qr_paycode_enabled', '1') !== '1') return res.status(403).json({ msg: '动态付款码已关闭' });
  const ttl = sec24.num('qr_paycode_ttl_sec', 60);
  const rec = makeRecord('pay_paycode', req.userId, req.userId, { expireAt: Date.now() + ttl * 1000, once: 1 });
  res.json({ ok: true, key: rec.code_key, payload: 'XCQR:' + rec.code_key, type: 'pay_paycode', expires_in: ttl });
});
router.post('/qrcode/generate-link', (req, res) => {
  const url = sec24.safeUrl((req.body || {}).url);
  if (!url) return res.status(400).json({ msg: '链接不合法（仅支持 http/https 或站内路径）' });
  const days = Math.min(365, Math.max(0, Number((req.body || {}).days) || 0));
  const rec = makeRecord('custom_link', 0, req.userId, { expireAt: days ? Date.now() + days * 86400000 : 0, meta: JSON.stringify({ url }) });
  res.json({ ok: true, key: rec.code_key, payload: 'XCQR:' + rec.code_key, type: 'custom_link' });
});
router.post('/qrcode/revoke', (req, res) => {
  const key = String((req.body || {}).key || '');
  const r = getRecord(key);
  if (!r) return res.status(404).json({ msg: '二维码不存在' });
  if (r.create_uid !== req.userId) return sec24.denyResource(req, res, 'POST /qrcode/revoke', key);
  db.prepare("UPDATE qrcode_record SET status='revoked' WHERE id=?").run(r.id);
  res.json({ ok: true });
});
router.get('/qrcode/mine', (req, res) => {
  res.json(db.prepare('SELECT id, type, target_id, fixed_amount_cents, expire_at, once_only, status, created_at FROM qrcode_record WHERE create_uid=? ORDER BY id DESC LIMIT 50').all(req.userId)); /* 原key只下发一次，列表不回原文 */
});

/* ---------- 扫码解析 ---------- */
function resolvePayload(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('XCQR:')) return { kind: 'record', key: s.slice(5) };
  if (s.startsWith('XIAOCHAT-USER:')) return { kind: 'legacy_user', uid: Number(s.slice('XIAOCHAT-USER:'.length)) || 0 };
  if (s.startsWith('XIAOCHAT-GROUP:')) return { kind: 'legacy_group', token: s.slice('XIAOCHAT-GROUP:'.length) };
  if (/^https?:\/\//i.test(s)) return { kind: 'raw_url', url: s };
  return { kind: 'record', key: s };
}
router.get('/qrcode/info', (req, res) => {
  const raw = String(req.query.key || req.query.payload || '');
  if (!scanRateOk(req.userId)) { logScan(req.userId, req.ip, raw, 'rate_limited'); return res.status(429).json({ msg: '扫码过于频繁，请稍后再试' }); }
  const p = resolvePayload(raw);
  if (p.kind === 'raw_url') {
    const safe = sec24.safeUrl(p.url);
    logScan(req.userId, req.ip, raw, safe ? 'raw_url' : 'blocked_url');
    if (!safe) { sec24.alert('qr_risk', `扫码拦截危险链接：${p.url.slice(0, 120)}`, { userId: req.userId, ip: req.ip }); return res.status(400).json({ msg: '该链接存在风险，已拦截' }); }
    return res.json({ ok: true, type: 'custom_link', url: safe, external: /^https?:/i.test(safe) });
  }
  if (p.kind === 'legacy_user') {
    const u = pubUser(p.uid);
    logScan(req.userId, req.ip, raw, u ? 'ok' : 'notfound');
    if (!u) return res.status(404).json({ msg: '用户不存在' });
    return res.json({ ok: true, type: 'user_card', user: u });
  }
  if (p.kind === 'legacy_group') {
    const g0 = groupByQrToken(p.token); const g = g0 ? { id: g0.id, name: g0.name, avatar: g0.avatar, qr_expires: g0.qr_expires } : null;
    logScan(req.userId, req.ip, raw, g ? 'ok' : 'notfound');
    if (!g) return res.status(404).json({ msg: '群二维码无效' });
    if (g.qr_expires && g.qr_expires <= Date.now()) return res.status(400).json({ msg: '二维码已过期' });
    return res.json({ ok: true, type: 'group_invite', group: { id: g.id, name: g.name, avatar: g.avatar }, legacy: true });
  }
  const r = getRecord(p.key);
  if (!r) { logScan(req.userId, req.ip, p.key, 'notfound'); return res.status(404).json({ msg: '二维码无效' }); }
  const st = recordState(r);
  logScan(req.userId, req.ip, p.key, st === 'active' ? 'ok' : st);
  if (st === 'revoked') return res.status(400).json({ msg: '二维码已作废' });
  if (st === 'expired') return res.status(400).json({ msg: '二维码已过期' });
  const meta = (() => { try { return JSON.parse(r.meta || '{}'); } catch { return {}; } })();
  if (r.type === 'user_card') return res.json({ ok: true, type: 'user_card', key: r.code_key, user: pubUser(r.target_id) });
  if (r.type === 'group_invite') {
    const g = db.prepare('SELECT id, name, avatar, join_mode FROM groups WHERE id=?').get(r.target_id);
    if (!g) return res.status(404).json({ msg: '群不存在' });
    return res.json({ ok: true, type: 'group_invite', key: r.code_key, group: { id: g.id, name: g.name, avatar: g.avatar, join_mode: g.join_mode } });
  }
  if (r.type === 'scan_login') return res.json({ ok: true, type: 'scan_login', key: r.code_key });
  if (r.type === 'pay_receive') {
    const u = pubUser(r.target_id);
    return res.json({ ok: true, type: 'pay_receive', key: r.code_key, receiver: u, fixed_amount_cents: r.fixed_amount_cents || 0, merchant: !!meta.merchant, shop_name: meta.shop_name || '' });
  }
  if (r.type === 'pay_paycode') return res.json({ ok: true, type: 'pay_paycode', key: r.code_key, owner: pubUser(r.target_id), note: '付款码仅供商户扫码扣款，请勿向陌生人出示' });
  if (r.type === 'custom_link') {
    const safe = sec24.safeUrl(meta.url);
    if (!safe) { sec24.alert('qr_risk', `自定义链接码命中风险链接：${String(meta.url).slice(0, 120)}`, { userId: req.userId, ip: req.ip }); return res.status(400).json({ msg: '该链接存在风险，已拦截' }); }
    return res.json({ ok: true, type: 'custom_link', key: r.code_key, url: safe, external: /^https?:/i.test(safe) });
  }
  return res.status(400).json({ msg: '未知二维码类型' });
});

/* ---------- 扫码后续动作 ---------- */
router.post('/qrcode/login-confirm', (req, res) => {
  const key = String((req.body || {}).key || '');
  const r = getRecord(key);
  if (!r || r.type !== 'scan_login' || recordState(r) !== 'active') return res.status(400).json({ msg: '登录二维码已失效' });
  const upd = db.prepare("UPDATE scan_login_sessions SET status='confirmed', uid=?, token='', confirmed_at=? WHERE key_hash=? AND status='pending' AND expires_at>?")
    .run(req.userId, Date.now(), hashQrToken(key), Date.now());
  if (!upd.changes) return res.status(400).json({ msg: '登录二维码已失效' });
  db.prepare("UPDATE qrcode_record SET status='revoked' WHERE id=?").run(r.id);
  logScan(req.userId, req.ip, key, 'login_confirmed');
  res.json({ ok: true });
});
router.post('/qrcode/group-join', (req, res) => {
  const key = String((req.body || {}).key || '');
  const message = String((req.body || {}).message || '').slice(0, 100);
  const r = getRecord(key);
  let g = null;
  if (r && r.type === 'group_invite' && recordState(r) === 'active') g = db.prepare('SELECT * FROM groups WHERE id=?').get(r.target_id);
  if (!g && key) { // 兼容旧 payload 直接传 token 的情况
    const g2 = groupByQrToken(key);
    if (g2 && (!g2.qr_expires || g2.qr_expires > Date.now())) g = g2;
  }
  if (!g) return res.status(400).json({ msg: '群二维码无效或已过期' });
  const inGroup = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(g.id, req.userId);
  if (inGroup) return res.status(400).json({ msg: '你已在群内' });
  if (r && r.once_only) db.prepare("UPDATE qrcode_record SET status='revoked' WHERE id=?").run(r.id);
  if (true) { /* v1.23.26 扫码进群一律验证消息+群主同意 */
    const pending = db.prepare("SELECT id FROM group_requests WHERE group_id=? AND user_id=? AND status='pending'").get(g.id, req.userId);
    if (!pending) db.prepare("INSERT INTO group_requests (group_id, user_id, message, status, created_at) VALUES (?,?,?, 'pending', ?)").run(g.id, req.userId, message, Date.now());
    logScan(req.userId, req.ip, key, 'group_join_requested');
    try { const io = require('../utils/io').getIo(); const { onlineMap } = require('../utils/online');
      const admins = db.prepare("SELECT user_id FROM group_members WHERE group_id=? AND role IN ('owner','admin')").all(g.id);
      if (io) for (const a of admins) for (const [u, sid] of onlineMap.entries()) if (Number(u) === Number(a.user_id)) io.to(sid).emit('group:join-request', { groupId: g.id, groupName: g.name, fromId: req.userId, message }); } catch {}
    return res.json({ ok: true, requested: true, msg: '验证消息已发送给群主，等待同意' });
  }
  db.prepare('INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(g.id, req.userId, 'member', Date.now());
  logScan(req.userId, req.ip, key, 'group_joined');
  res.json({ ok: true, joined: true, group_id: g.id });
});

/* ---------- 支付 ---------- */
function orderNo() { return 'XC' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase(); }
function notify(uid, text) {
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, Date.now()); } catch {}
}
function settleOrder(order, opts = {}) {
  // 扣款与入账同一事务(可重入 SAVEPOINT,fix1300);手续费钳制不超过金额，防单边扣款
  const fee = Math.min(order.amount_cents, Math.max(0, order.fee_cents || 0));
  const withTxn = require('../utils/validate').withTxn;
  try {
    withTxn(db, () => {
      const d = wallet.debit(order.pay_uid, order.amount_cents, 'qr_pay', order.receive_uid, order.order_no, '扫码支付' + (order.remark ? '：' + order.remark : ''));
      if (!d) throw Object.assign(new Error(wallet.debitFailMsg(order.pay_uid, order.amount_cents, 'qr_pay')), { qrBiz: true });
      if (order.amount_cents - fee > 0)
        wallet.credit(order.receive_uid, order.amount_cents - fee, 'qr_receive', order.pay_uid, order.order_no, '扫码收款' + (fee ? `（手续费 ¥${(fee / 100).toFixed(2)}）` : ''));
      if (fee > 0) { try { require('../utils/platform').record('qrpay', 1, fee, order.receive_uid, order.order_no, '商户扫码收款手续费'); } catch {} }
      db.prepare("UPDATE pay_order SET status='success', paid_at=? WHERE id=?").run(Date.now(), order.id);
      /* vpay 统一订单与通知同事务落库(旧版提交后补写,崩溃丢单);失败只回滚其自身 SAVEPOINT */
      try { withTxn(db, () => require('../utils/vpay').createOrder({ order_no: order.order_no, user_id: order.pay_uid, peer_id: order.receive_uid,
        kind: 'qr_pay', channel: 'qr_balance', amount_cents: order.amount_cents, fee_cents: fee, status: 'settled',
        ref_type: 'pay_order', ref_id: String(order.id), note: order.remark || '扫码支付（虚拟）' })); } catch {}
      notify(order.receive_uid, `💰 收到扫码付款 ¥${(order.amount_cents / 100).toFixed(2)}（订单 ${order.order_no}）`);
      notify(order.pay_uid, `✅ 扫码支付成功 ¥${(order.amount_cents / 100).toFixed(2)}（订单 ${order.order_no}）`);
      if (opts.req && opts.body) opts.req.idemTxnFinalize(opts.body, 200); /* fix1300 结算+幂等结果同事务 */
    });
  } catch (e) { return { ok: false, msg: e.qrBiz ? e.message : '扫码结算失败已回滚：' + e.message }; }
  return { ok: true };
}
router.post('/qrcode/pay-submit', idemMiddleware('qr:pay-submit'), (req, res) => {
  if (!qrPayOn()) return res.status(403).json({ msg: '扫码支付已关闭' });
  const { key, payPassword } = req.body || {};
  let amount = Math.floor(Number((req.body || {}).amount_cents) || 0);
  const remark = String((req.body || {}).remark || '').slice(0, 100);
  const r = getRecord(String(key || ''));
  if (!r || r.type !== 'pay_receive' || recordState(r) !== 'active') return res.status(400).json({ msg: '收款码无效或已过期' });
  const receiver = r.target_id;
  if (receiver === req.userId) return res.status(400).json({ msg: '不能给自己付款' });
  if (isBanned(receiver)) return res.status(403).json({ msg: '收款方已被禁用收款' });
  if (r.fixed_amount_cents > 0) amount = r.fixed_amount_cents; // 固定金额以后端码内金额为准，不信任前端
  if (amount <= 0) return res.status(400).json({ msg: '请输入正确的付款金额' });
  const singleMax = sec24.num('qr_single_max_cents', 200000); // 默认单笔 ¥2000
  if (amount > singleMax) { sec24.alert('qr_risk', `扫码大额支付被拦：用户 ${req.userId} 试图支付 ¥${amount / 100}`, { userId: req.userId, ip: req.ip }); return res.status(400).json({ msg: '超过扫码支付单笔限额 ¥' + (singleMax / 100).toFixed(0) }); }
  // 风控：大额（≥阈值）强制二次核验——本接口本来就要求 PIN/扫脸，阈值内同样校验，阈值外加日志
  const pw = wallet.verifyPayAuth(req.userId, amount, req, { allowExempt: false }); // 扫码付款永不免密
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  const meta = (() => { try { return JSON.parse(r.meta || '{}'); } catch { return {}; } })();
  const feeBp = meta.merchant ? Math.min(10000, Math.max(0, sec24.num('qr_merchant_fee_bp', 0))) : 0;
  const fee = Math.floor(amount * feeBp / 10000);
  const no = orderNo();
  const outBody = { ok: true, order_no: no, amount_cents: amount, fee_cents: fee, status: 'success' };
  /* fix1300 建单+结算+幂等结果同一外层事务;结算失败单据以 failed 落库(同事务提交) */
  const s = require('../utils/validate').withTxn(db, () => {
    const info = db.prepare('INSERT INTO pay_order(order_no, pay_uid, receive_uid, amount_cents, fee_cents, remark, qrcode_key, ip, created_at, expire_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(no, req.userId, receiver, amount, fee, remark, hashQrToken(r.code_key).slice(0,32), req.ip || '', Date.now(), Date.now() + 15 * 60000);
    const order = db.prepare('SELECT * FROM pay_order WHERE id=?').get(Number(info.lastInsertRowid));
    const settled = settleOrder(order, { req, body: outBody });
    if (!settled.ok) db.prepare("UPDATE pay_order SET status='failed' WHERE id=?").run(order.id);
    return settled;
  });
  if (!s.ok) { logScan(req.userId, req.ip, r.code_key, 'pay_failed'); return res.status(400).json({ msg: s.msg }); }
  logScan(req.userId, req.ip, r.code_key, 'pay_success');
  res.json(outBody);
});
// 商户扫用户付款码扣款（付款码一次性，防截图重放）
router.post('/pay/paycode-charge', (req, res) => {
  if (!qrPayOn()) return res.status(403).json({ msg: '扫码支付已关闭' });
  const shop = myShop(req.userId);
  if (!shop) return res.status(403).json({ msg: '只有认证商户可以扫付款码收款' });
  const { key } = req.body || {};
  const amount = Math.floor(Number((req.body || {}).amount_cents) || 0);
  const r = getRecord(String(key || ''));
  if (!r || r.type !== 'pay_paycode') { logScan(req.userId, req.ip, String(key || ''), 'paycode_invalid'); return res.status(400).json({ msg: '付款码无效' }); }
  if (recordState(r) !== 'active') { logScan(req.userId, req.ip, r.code_key, 'paycode_expired_or_used'); return res.status(400).json({ msg: '付款码已过期或已使用' }); }
  if (amount <= 0) return res.status(400).json({ msg: '金额不正确' });
  const singleMax = sec24.num('qr_single_max_cents', 200000);
  if (amount > singleMax) return res.status(400).json({ msg: '超过付款码单笔限额 ¥' + (singleMax / 100).toFixed(0) });
  if (r.target_id === req.userId) return res.status(400).json({ msg: '不能扫自己的付款码' });
  // 先作废再扣款：并发/重放时第二个请求必然失败
  const upd = db.prepare("UPDATE qrcode_record SET status='revoked' WHERE id=? AND status='active'").run(r.id);
  if (!upd.changes) return res.status(400).json({ msg: '付款码已过期或已使用' });
  const feeBp = sec24.num('qr_merchant_fee_bp', 0);
  const fee = Math.floor(amount * feeBp / 10000);
  const no = orderNo();
  const info = db.prepare('INSERT INTO pay_order(order_no, pay_uid, receive_uid, amount_cents, fee_cents, remark, qrcode_key, ip, created_at, expire_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(no, r.target_id, req.userId, amount, fee, '付款码收款·' + shop.name, hashQrToken(r.code_key).slice(0,32), req.ip || '', Date.now(), Date.now() + 15 * 60000);
  const order = db.prepare('SELECT * FROM pay_order WHERE id=?').get(Number(info.lastInsertRowid));
  const s = settleOrder(order);
  if (!s.ok) { db.prepare("UPDATE pay_order SET status='failed' WHERE id=?").run(order.id); return res.status(400).json({ msg: '付款方' + s.msg }); }
  logScan(req.userId, req.ip, r.code_key, 'paycode_charged');
  res.json({ ok: true, order_no: no, amount_cents: amount, fee_cents: fee, status: 'success' });
});
router.get('/pay/order-list', (req, res) => {
  const type = req.query.type === 'receive' ? 'receive' : 'pay';
  const rows = type === 'receive'
    ? db.prepare('SELECT * FROM pay_order WHERE receive_uid=? ORDER BY id DESC LIMIT 100').all(req.userId)
    : db.prepare('SELECT * FROM pay_order WHERE pay_uid=? ORDER BY id DESC LIMIT 100').all(req.userId);
  rows.forEach(o => {
    const other = type === 'receive' ? pubUser(o.pay_uid) : pubUser(o.receive_uid);
    o.other_name = other ? other.username : '';
  });
  res.json(rows);
});
router.get('/pay/order-detail', (req, res) => {
  const o = db.prepare('SELECT * FROM pay_order WHERE id=?').get(Number(req.query.id) || 0);
  if (!o || (o.pay_uid !== req.userId && o.receive_uid !== req.userId)) return sec24.denyResource(req, res, 'GET /pay/order-detail', Number(req.query.id) || 0);
  res.json(o);
});
router.post('/pay/refund-apply', (req, res) => {
  const o = db.prepare('SELECT * FROM pay_order WHERE id=?').get(Number((req.body || {}).orderId) || 0);
  if (!o || (o.pay_uid !== req.userId && o.receive_uid !== req.userId)) return sec24.denyResource(req, res, 'POST /pay/refund-apply', Number((req.body || {}).orderId) || 0);
  if (o.status !== 'success') return res.status(400).json({ msg: '只有支付成功的订单可以申请退款' });
  const dup = db.prepare("SELECT id FROM pay_refund_record WHERE order_id=? AND status='pending'").get(o.id);
  if (dup) return res.status(400).json({ msg: '已有待审核的退款申请' });
  const info = db.prepare('INSERT INTO pay_refund_record(order_id, apply_uid, amount_cents, reason, created_at) VALUES (?,?,?,?,?)')
    .run(o.id, req.userId, o.amount_cents - (o.fee_cents || 0), String((req.body || {}).reason || '').slice(0, 200), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), msg: '退款申请已提交，等待管理员审核' });
});
// 超时订单自动关闭（模块加载即启动，unref 不挡进程退出）
setInterval(() => {
  try { db.prepare("UPDATE pay_order SET status='closed_timeout' WHERE status='pending' AND expire_at>0 AND expire_at<?").run(Date.now()); } catch {}
}, 60000).unref();

/* ================= 后台 ================= */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'wallet')) return res.status(403).json({ code: 403, msg: require('../middleware/admin-auth').permDeniedMsg('wallet'), perm: 'wallet' });
  next();
});
adminRouter.get('/dashboard', (req, res) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  res.json({
    enabled: qrOn(), pay_enabled: qrPayOn(), paycode_enabled: sec24.get('qr_paycode_enabled', '1') === '1',
    scans_today: db.prepare('SELECT COUNT(*) c FROM scan_log WHERE created_at>=?').get(t0).c,
    orders_today: db.prepare("SELECT COUNT(*) c FROM pay_order WHERE created_at>=? AND status='success'").get(t0).c,
    amount_today: db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM pay_order WHERE created_at>=? AND status='success'").get(t0).s,
    refunds_pending: db.prepare("SELECT COUNT(*) c FROM pay_refund_record WHERE status='pending'").get().c,
    blocked_today: db.prepare("SELECT COUNT(*) c FROM scan_log WHERE created_at>=? AND result NOT IN ('ok','pay_success','paycode_charged','group_joined','group_join_requested','login_confirmed')").get(t0).c,
    config: {
      merchant_fee_bp: sec24.num('qr_merchant_fee_bp', 0),
      single_max_cents: sec24.num('qr_single_max_cents', 200000),
      paycode_ttl_sec: sec24.num('qr_paycode_ttl_sec', 60),
      scan_rate_max: sec24.num('qr_scan_rate_max', 30),
    },
  });
});
adminRouter.post('/config', (req, res) => {
  const b = req.body || {};
  if (typeof b.enabled === 'boolean') sec24.set('qr_enabled', b.enabled ? '1' : '0');
  if (typeof b.pay_enabled === 'boolean') sec24.set('qr_pay_enabled', b.pay_enabled ? '1' : '0');
  if (typeof b.paycode_enabled === 'boolean') sec24.set('qr_paycode_enabled', b.paycode_enabled ? '1' : '0');
  ['qr_merchant_fee_bp', 'qr_single_max_cents', 'qr_paycode_ttl_sec', 'qr_scan_rate_max'].forEach(k => {
    if (b[k.replace('qr_', '')] !== undefined) {
      let v = Math.max(0, Math.floor(Number(b[k.replace('qr_', '')]) || 0));
      if (k === 'qr_merchant_fee_bp') v = Math.min(10000, v); // 费率封顶100%，防入账负数抛错单边扣款
      sec24.set(k, String(v));
    }
  });
  sec24.audit(req.admin.id, 'qr_config', JSON.stringify(b).slice(0, 200));
  res.json({ ok: true });
});
adminRouter.get('/orders', (req, res) => {
  const st = String(req.query.status || '');
  const rows = st
    ? db.prepare('SELECT * FROM pay_order WHERE status=? ORDER BY id DESC LIMIT 200').all(st)
    : db.prepare('SELECT * FROM pay_order ORDER BY id DESC LIMIT 200').all();
  rows.forEach(o => { o.pay_name = (pubUser(o.pay_uid) || {}).username || ''; o.receive_name = (pubUser(o.receive_uid) || {}).username || ''; });
  res.json(rows);
});
adminRouter.get('/scan-logs', (req, res) => res.json(db.prepare('SELECT * FROM scan_log ORDER BY id DESC LIMIT 200').all()));
adminRouter.get('/refunds', (req, res) => {
  const rows = db.prepare("SELECT r.*, o.order_no, o.pay_uid, o.receive_uid FROM pay_refund_record r JOIN pay_order o ON o.id=r.order_id ORDER BY r.id DESC LIMIT 100").all();
  res.json(rows);
});
adminRouter.post('/refunds/:id/handle', (req, res) => {
  const r = db.prepare('SELECT * FROM pay_refund_record WHERE id=?').get(req.params.id);
  if (!r || r.status !== 'pending') return res.status(400).json({ msg: '退款申请不存在或已处理' });
  const approve = !!((req.body || {}).approve);
  const o = db.prepare('SELECT * FROM pay_order WHERE id=?').get(r.order_id);
  if (!approve) {
    db.prepare("UPDATE pay_refund_record SET status='rejected', handled_by=?, handled_at=? WHERE id=?").run(req.admin.id, Date.now(), r.id);
    sec24.audit(req.admin.id, 'qr_refund_reject', '#' + r.id);
    return res.json({ ok: true, status: 'rejected' });
  }
  if (!o || o.status !== 'success') return res.status(400).json({ msg: '订单状态不允许退款' });
  // 原路退回：从收款方扣回（净额），付给付款方；收款方余额不足则拒绝执行并留因
  const d = wallet.debit(o.receive_uid, r.amount_cents, 'qr_refund_out', o.pay_uid, o.order_no, '扫码支付退款（管理员审核通过）');
  if (!d) return res.status(400).json({ msg: '退款失败：' + wallet.debitFailMsg(o.receive_uid, r.amount_cents, 'qr_refund_out') });
  wallet.credit(o.pay_uid, r.amount_cents, 'qr_refund_in', o.receive_uid, o.order_no, '扫码支付退款到账');
  db.prepare("UPDATE pay_order SET status='refunded', refund_at=? WHERE id=?").run(Date.now(), o.id);
  try { require('../utils/vpay').setOrderStatus(o.order_no, 'refunded', { refunded_cents: r.amount_cents }); } catch {}
  db.prepare("UPDATE pay_refund_record SET status='done', handled_by=?, handled_at=? WHERE id=?").run(req.admin.id, Date.now(), r.id);
  notify(o.pay_uid, `↩️ 扫码支付退款 ¥${(r.amount_cents / 100).toFixed(2)} 已到账（订单 ${o.order_no}）`);
  notify(o.receive_uid, `↩️ 一笔扫码收款已退款 ¥${(r.amount_cents / 100).toFixed(2)}（订单 ${o.order_no}）`);
  sec24.audit(req.admin.id, 'qr_refund_approve', '#' + r.id + ' order ' + o.order_no);
  res.json({ ok: true, status: 'done' });
});
adminRouter.get('/bans', (req, res) => res.json(db.prepare('SELECT b.*, u.username FROM qr_bans b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.created_at DESC').all()));
adminRouter.post('/bans', (req, res) => {
  const uid = Number((req.body || {}).user_id) || 0;
  if (!uid) return res.status(400).json({ msg: '参数错误' });
  db.prepare('INSERT INTO qr_bans(user_id, reason, created_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason')
    .run(uid, String((req.body || {}).reason || '').slice(0, 100), Date.now());
  sec24.audit(req.admin.id, 'qr_ban', 'user ' + uid);
  res.json({ ok: true });
});
adminRouter.delete('/bans/:uid', (req, res) => {
  db.prepare('DELETE FROM qr_bans WHERE user_id=?').run(Number(req.params.uid) || 0);
  sec24.audit(req.admin.id, 'qr_unban', 'user ' + req.params.uid);
  res.json({ ok: true });
});

/* ================= (37·R) 签名二维码系统 =================
   在 (24) 既有码体系之上统一升级：好友码/收款码一律后端生成 + HMAC 签名 + 有效期，
   协议 xiaochat://addfriend / xiaochat://payreceive，token=jti 落库可作废可查日志；
   二维码图片由后端用 vendored qrcode-gen（Kazuhiko Arase, MIT）在服务端渲染 SVG 返回，前端不本地拼码。
   旧 XCQR: 码与 XIAOCHAT-USER: 名片码保持可解析（scan-verify 标记 legacy 分流），不另起平行体系。 */
db.exec(`CREATE TABLE IF NOT EXISTS qrcode_tokens37 (
  jti TEXT PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL, amount_cents INTEGER DEFAULT 0,
  expires_at INTEGER DEFAULT 0, status TEXT DEFAULT 'active', created_at INTEGER NOT NULL,
  scanned_at INTEGER DEFAULT 0, scanned_by INTEGER DEFAULT 0, scan_ip TEXT DEFAULT ''
)`);
db.exec(`CREATE TABLE IF NOT EXISTS qrcode_scan_log37 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, jti TEXT DEFAULT '', scanner_id INTEGER DEFAULT 0,
  result TEXT DEFAULT '', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
)`);
try { db.exec("ALTER TABLE users ADD COLUMN qr_add_allowed INTEGER DEFAULT 1"); } catch {}

const qrGen37 = require('../../public/js/qrcode-gen');
const qrSignKey37 = () => crypto.createHash('sha256').update('qr37:' + String(JWT_SECRET || '')).digest();
function qrSign37(obj) {
  const data = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', qrSignKey37()).update(data).digest('base64url');
  return data + '.' + sig;
}
function qrVerify37(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const expect = crypto.createHmac('sha256', qrSignKey37()).update(parts[0]).digest('base64url');
  const a = Buffer.from(expect), b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { return null; }
}
const qrSvgCache37 = new Map();
function qrSvg37(content) {
  if (qrSvgCache37.has(content)) return qrSvgCache37.get(content);
  const qr = qrGen37(0, 'M');
  qr.addData(content);
  qr.make();
  const n = qr.getModuleCount(), cell = 6, margin = 24, size = n * cell + margin * 2;
  let rects = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) rects += `<rect x="${margin + c * cell}" y="${margin + r * cell}" width="${cell}" height="${cell}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#ffffff"/><g fill="#111111">${rects}</g></svg>`;
  if (qrSvgCache37.size > 200) qrSvgCache37.clear();
  qrSvgCache37.set(content, svg);
  return svg;
}
function qrSetting37(key, dflt) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
  return r ? r.value : dflt;
}
function qrSetSetting37(key, value) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
function qrIssue37(uid, type, amountCents) {
  const now = Date.now();
  let exp = 0;
  if (type === 'addfriend') {
    const ttl = qrSetting37('qr37_friend_ttl', 'permanent');
    exp = ttl === '7d' ? now + 7 * 86400000 : ttl === '24h' ? now + 86400000 : 0;
  } else {
    const hours = Math.max(1, Math.min(720, Number(qrSetting37('qr37_receive_ttl_h', '24')) || 24));
    exp = now + hours * 3600000;
  }
  const jti = crypto.randomBytes(12).toString('hex');
  const token = qrSign37({ t: type, uid, amt: amountCents || 0, exp, jti });
  db.prepare('INSERT INTO qrcode_tokens37(jti, user_id, type, amount_cents, expires_at, status, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(jti, uid, type, amountCents || 0, exp, 'active', now);
  const content = (type === 'addfriend' ? 'xiaochat://addfriend?t=' : 'xiaochat://payreceive?t=') + token;
  return { jti, content, expire_at: exp };
}
function qrCurrent37(uid, type, amountCents) {
  const row = db.prepare("SELECT * FROM qrcode_tokens37 WHERE user_id=? AND type=? AND amount_cents=? AND status='active' AND (expires_at=0 OR expires_at>?) ORDER BY created_at DESC")
    .get(uid, type, amountCents || 0, Date.now());
  if (row) {
    const token = qrSign37({ t: type, uid, amt: row.amount_cents, exp: row.expires_at, jti: row.jti });
    return { jti: row.jti, content: (type === 'addfriend' ? 'xiaochat://addfriend?t=' : 'xiaochat://payreceive?t=') + token, expire_at: row.expires_at };
  }
  return qrIssue37(uid, type, amountCents);
}
const qrUserPub37 = u => u ? { id: u.id, username: u.username, avatar: u.avatar || '', custom_id: u.custom_id || '' } : null;

router.get('/qrcode/friend', auth, (req, res) => {
  if (qrSetting37('qr37_add_on', '1') === '0') return res.status(403).json({ msg: '二维码添加功能已由管理员关闭' });
  const me = db.prepare('SELECT qr_add_allowed FROM users WHERE id=?').get(req.userId);
  const issued = qrCurrent37(req.userId, 'addfriend', 0);
  res.json({ ok: true, content: issued.content, svg: qrSvg37(issued.content), expire_at: issued.expire_at, add_allowed: !me || me.qr_add_allowed !== 0 });
});
router.get('/qrcode/receivepay', auth, (req, res) => {
  const amt = Math.max(0, Math.floor(Number(req.query.amount) || 0));
  if (amt > 100000000) return res.status(400).json({ msg: '金额过大' });
  const issued = qrCurrent37(req.userId, 'payreceive', amt);
  res.json({ ok: true, content: issued.content, svg: qrSvg37(issued.content), expire_at: issued.expire_at, amount_cents: amt });
});
const qrRefreshLast37 = new Map();
router.post('/qrcode/refresh', auth, (req, res) => {
  const type = (req.body || {}).type === 'payreceive' ? 'payreceive' : 'addfriend';
  const key = req.userId + ':' + type, now = Date.now();
  if (now - (qrRefreshLast37.get(key) || 0) < 10000) return res.status(429).json({ msg: '刷新太频繁，请稍后再试' });
  qrRefreshLast37.set(key, now);
  db.prepare("UPDATE qrcode_tokens37 SET status='revoked' WHERE user_id=? AND type=? AND status='active'").run(req.userId, type);
  const amt = type === 'payreceive' ? Math.max(0, Math.floor(Number((req.body || {}).amount) || 0)) : 0;
  const issued = qrIssue37(req.userId, type, amt);
  res.json({ ok: true, content: issued.content, svg: qrSvg37(issued.content), expire_at: issued.expire_at, amount_cents: amt });
});
router.put('/qrcode/privacy', auth, (req, res) => {
  const allowed = (req.body || {}).allowed ? 1 : 0;
  db.prepare('UPDATE users SET qr_add_allowed=? WHERE id=?').run(allowed, req.userId);
  res.json({ ok: true, add_allowed: !!allowed });
});
router.post('/qrcode/scan-verify', auth, (req, res) => {
  const raw = String((req.body || {}).content || '').trim().slice(0, 2048);
  const ip = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
  const logScan = (jti, result) => { try { db.prepare('INSERT INTO qrcode_scan_log37(jti, scanner_id, result, ip, created_at) VALUES (?,?,?,?,?)').run(jti || '', req.userId, result, ip, Date.now()); } catch {} };
  const failAlert = () => {
    try {
      const th = Math.max(3, Number(qrSetting37('qr37_scan_alert_threshold', '10')) || 10);
      const n = db.prepare("SELECT COUNT(*) c FROM qrcode_scan_log37 WHERE ip=? AND result LIKE 'invalid%' AND created_at>?").get(ip, Date.now() - 600000).c;
      if (n >= th) sec24.alert('qr_scan_abuse', `IP ${ip} 10 分钟内无效扫码 ${n} 次（阈值 ${th}）`, { ip });
    } catch {}
  };
  if (!raw) return res.status(400).json({ msg: '内容为空' });
  const m = raw.match(/^xiaochat:\/\/(addfriend|payreceive)\?t=([A-Za-z0-9_\-.]+)$/);
  if (m) {
    const payload = qrVerify37(m[2]);
    if (!payload || payload.t !== m[1] || !payload.jti) { logScan('', 'invalid_signature'); failAlert(); return res.json({ ok: true, kind: 'invalid', reason: '签名校验失败：该码已被篡改或不是小聊官方码' }); }
    const row = db.prepare('SELECT * FROM qrcode_tokens37 WHERE jti=?').get(payload.jti);
    if (!row || row.status !== 'active') { logScan(payload.jti, 'invalid_revoked'); return res.json({ ok: true, kind: 'invalid', reason: '该二维码已作废（对方已刷新或被管理员停用）' }); }
    if (row.expires_at && row.expires_at < Date.now()) { logScan(payload.jti, 'invalid_expired'); return res.json({ ok: true, kind: 'invalid', reason: '该二维码已过期' }); }
    if (row.user_id !== payload.uid || row.amount_cents !== (payload.amt || 0)) { logScan(payload.jti, 'invalid_mismatch'); failAlert(); return res.json({ ok: true, kind: 'invalid', reason: '签名校验失败：码内容与服务器记录不一致' }); }
    const target = db.prepare('SELECT id, username, avatar, custom_id, status, qr_add_allowed FROM users WHERE id=?').get(row.user_id);
    if (!target || target.status !== 'active') { logScan(payload.jti, 'invalid_account'); return res.json({ ok: true, kind: 'invalid', reason: '对方账号状态异常，无法继续' }); }
    db.prepare('UPDATE qrcode_tokens37 SET scanned_at=?, scanned_by=?, scan_ip=? WHERE jti=?').run(Date.now(), req.userId, ip, payload.jti);
    if (m[1] === 'addfriend') {
      if (qrSetting37('qr37_add_on', '1') === '0') { logScan(payload.jti, 'friend_global_off'); return res.json({ ok: true, kind: 'invalid', reason: '二维码添加功能已被管理员关闭' }); }
      if (target.qr_add_allowed === 0) { logScan(payload.jti, 'friend_privacy_off'); return res.json({ ok: true, kind: 'friend_blocked', reason: '对方已关闭「允许通过二维码添加」，无法添加' }); }
      const blk = db.prepare('SELECT 1 FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(target.id, req.userId, req.userId, target.id);
      if (blk) { logScan(payload.jti, 'friend_blacklist'); return res.json({ ok: true, kind: 'friend_blocked', reason: '由于黑名单关系，无法添加对方为好友' }); }
      logScan(payload.jti, 'friend_ok');
      return res.json({ ok: true, kind: 'friend', user: qrUserPub37(target), expire_at: row.expires_at });
    }
    if (row.user_id === req.userId) { logScan(payload.jti, 'pay_self'); return res.json({ ok: true, kind: 'invalid', reason: '不能扫描自己的收款码' }); }
    logScan(payload.jti, 'pay_ok');
    return res.json({ ok: true, kind: 'pay', user: qrUserPub37(target), amount_cents: row.amount_cents, expire_at: row.expires_at });
  }
  if (raw.startsWith('XCQR:')) { logScan('', 'legacy_xcqr'); return res.json({ ok: true, kind: 'legacy', payload: raw }); }
  const lm = raw.match(/^XIAOCHAT-USER:(\d+)$/);
  if (lm) { const t = db.prepare('SELECT id, username, avatar, custom_id FROM users WHERE id=?').get(Number(lm[1])); logScan('', 'legacy_user'); return res.json({ ok: true, kind: 'friend', legacy: true, user: qrUserPub37(t) }); }
  if (/^xiaochat:\/\//i.test(raw)) { logScan('', 'invalid_forged'); failAlert(); return res.json({ ok: true, kind: 'invalid', reason: '签名校验失败：该码不是小聊官方码' }); }
  logScan('', 'external');
  return res.json({ ok: true, kind: 'external', content: raw });
});
router.post('/qrcode/ai-analyze', auth, async (req, res) => {
  const content = String((req.body || {}).content || '').slice(0, 2000);
  if (!content) return res.status(400).json({ msg: '内容为空' });
  try {
    const core = require('../utils/ai-core');
    const u = db.prepare('SELECT ai_tier FROM users WHERE id=?').get(req.userId);
    if (u && u.ai_tier === 0) return res.status(403).json({ msg: '你的 AI 功能已被管理员禁用' });
    if (!core.configured()) return res.json({ ok: false, configured: false, msg: 'AI 服务尚未配置，无法智能解析（管理员配置后可用）' });
    const bad = core.checkInput(content);
    if (bad && bad.blocked) return res.status(400).json({ msg: '内容未通过安全过滤' });
    const isUrl = /^https?:\/\//i.test(content);
    const prompt = isUrl
      ? `用户扫码得到一个网址：${content}\n请用中文给出：1) 这个网址的域名与用途摘要；2) 风险提示（是否为官方域名、是否疑似钓鱼/诈骗/诱导下载）。不要编造页面内容，只基于域名与路径判断，不确定就说明。`
      : `用户扫码得到一段文本：${content}\n请用中文简要总结这段文本的要点（3 条以内）。`;
    const t0 = Date.now();
    const out = await core.callUpstream({ messages: [{ role: 'user', content: prompt }], temperature: 0.3 });
    core.logCall(req.userId, 'qr_analyze', out.model, out.usage && out.usage.total_tokens, Date.now() - t0, true, null, { config_name: out.config_name, degraded: out.degraded });
    res.json({ ok: true, text: out.text, model: out.model });
  } catch (e) { res.status(502).json({ msg: 'AI 解析失败：' + (e.message || '上游异常') }); }
});
/* (37·R7) 后台二维码管理：挂 adminRouter（wallet 模块权限 + RBAC 菜单下发） */
adminRouter.get('/qr37/records', (req, res) => {
  const rows = db.prepare(`SELECT t.*, u.username FROM qrcode_tokens37 t LEFT JOIN users u ON u.id=t.user_id ORDER BY t.created_at DESC LIMIT 200`).all();
  const scans = db.prepare(`SELECT l.*, u.username AS scanner_name FROM qrcode_scan_log37 l LEFT JOIN users u ON u.id=l.scanner_id ORDER BY l.id DESC LIMIT 100`).all();
  res.json({ code: 0, msg: '操作成功', data: { records: rows, scans } });
});
adminRouter.post('/qr37/revoke', (req, res) => {
  const jti = String((req.body || {}).jti || '');
  const row = db.prepare('SELECT * FROM qrcode_tokens37 WHERE jti=?').get(jti);
  if (!row) return res.status(404).json({ code: 404, msg: '记录不存在' });
  db.prepare("UPDATE qrcode_tokens37 SET status='revoked' WHERE jti=?").run(jti);
  try { require('../utils/admin-log').writeLog(req.admin.id, 'qr37_revoke', 'qrcode_tokens37', row.user_id, { jti, type: row.type }); } catch {}
  res.json({ code: 0, msg: '已作废' });
});
adminRouter.get('/qr37/config', (req, res) => {
  res.json({ code: 0, msg: '操作成功', data: {
    friend_ttl: qrSetting37('qr37_friend_ttl', 'permanent'),
    receive_ttl_h: Number(qrSetting37('qr37_receive_ttl_h', '24')) || 24,
    add_on: qrSetting37('qr37_add_on', '1') !== '0',
    alert_threshold: Number(qrSetting37('qr37_scan_alert_threshold', '10')) || 10 } });
});
adminRouter.post('/qr37/config', (req, res) => {
  const b = req.body || {};
  if (['permanent', '7d', '24h'].includes(b.friend_ttl)) qrSetSetting37('qr37_friend_ttl', b.friend_ttl);
  if (b.receive_ttl_h != null) qrSetSetting37('qr37_receive_ttl_h', Math.max(1, Math.min(720, Number(b.receive_ttl_h) || 24)));
  if (b.add_on != null) qrSetSetting37('qr37_add_on', b.add_on ? '1' : '0');
  if (b.alert_threshold != null) qrSetSetting37('qr37_scan_alert_threshold', Math.max(3, Math.min(1000, Number(b.alert_threshold) || 10)));
  try { require('../utils/admin-log').writeLog(req.admin.id, 'qr37_config', 'site_settings', 0, b); } catch {}
  res.json({ code: 0, msg: '已保存' });
});

module.exports = router;
module.exports.adminRouter = adminRouter;
