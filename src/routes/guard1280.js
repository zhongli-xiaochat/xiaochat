/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.47 防护升级：设备指纹登录风控/Bot评分/会话绑定/分级限流递进惩罚/
// 参数校验(原型污染/深度/超长)/密钥分级轮换/E2EE前向保密(一次性预密钥)/
// 脱敏审计/删除流程(冷静期)/内容审核举报/导出水印/后台风控面板。
// 既有：分级限流tierLimit、CSRF Origin、CORS同源、安全头、APK反调试完整性、
// FLAG_SECURE防截屏、举报reports表——本模块补齐并聚合，不重复造。
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner } = require('../middleware/admin-auth');
const C = require('../utils/crypto1279');

db.exec(`
CREATE TABLE IF NOT EXISTS guard1280_sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, fp_hash TEXT, ip TEXT, ua TEXT, risk INTEGER, created_at INTEGER, last_at INTEGER);
CREATE TABLE IF NOT EXISTS guard1280_risk(id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT, ip TEXT, score INTEGER, reasons TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS guard1280_delete_req(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, status TEXT DEFAULT 'cooling', execute_at INTEGER, created_at INTEGER, decided_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS e2ee1280_prekeys(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, pubkey TEXT, claimed INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS e2ee1280_signed_prekey(user_id INTEGER PRIMARY KEY, pubkey TEXT, signature TEXT, updated_at INTEGER);
`);
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const mask = s => String(s || '').replace(/(\d{3})\d{4}(\d{4})/g, '$1****$2')
  .replace(/([A-Za-z0-9._%+-]{2})[A-Za-z0-9._%+-]*(@)/g, '$1***$2');
function auditMasked(actor, action, detail, ip) {
  try { require('./fix1277').audit(actor, action, '', JSON.parse(mask(JSON.stringify(detail || {}))), ip); } catch {}
}
/* Bot/登录风险评分 0-100：扫描器UA/无UA/失败次数/新设备/滑块失败/IP速度 */
const ipWin = new Map();
function botScore(req, account, failCount) {
  let score = 0; const reasons = [];
  const ua = String(req.headers['user-agent'] || '');
  if (!ua) { score += 25; reasons.push('no_ua'); }
  if (/dirsearch|gobuster|ffuf|nikto|nmap|sqlmap|masscan|zgrab|headless|phantom|selenium|puppeteer/i.test(ua)) { score += 45; reasons.push('scanner_ua'); }
  if (/curl|wget|python-requests|go-http-client/i.test(ua)) { score += 20; reasons.push('script_ua'); }
  score += Math.min(30, (failCount || 0) * 8); if (failCount >= 3) reasons.push('fail_streak');
  const fp = String((req.body && (req.body.device_fp || req.body.deviceId)) || req.headers['x-device-id'] || '');
  if (!fp) { score += 10; reasons.push('no_device_fp'); }
  else if (account) {
    try { const known = db.prepare('SELECT 1 FROM device1277 d JOIN users u ON u.id=d.user_id WHERE u.account=? AND d.fp_hash=?')
      .get(String(account).toLowerCase(), sha(fp));
      if (!known) { score += 12; reasons.push('new_device'); } } catch {}
  }
  const now = Date.now();
  const arr = (ipWin.get(req.ip) || []).filter(t => now - t < 60000); arr.push(now); ipWin.set(req.ip, arr);
  if (arr.length > 30) { score += 20; reasons.push('ip_velocity'); }
  try { const cf = db.prepare("SELECT COUNT(*) c FROM slide1278_log WHERE ip=? AND ok=0 AND created_at>?").get(req.ip, now - 3600000).c;
    if (cf >= 5) { score += 15; reasons.push('captcha_fails'); } } catch {}
  score = Math.min(100, score);
  try { db.prepare('INSERT INTO guard1280_risk(account,ip,score,reasons,created_at) VALUES(?,?,?,?,?)')
    .run(mask(account || ''), req.ip || '', score, reasons.join(','), now);
    db.prepare('DELETE FROM guard1280_risk WHERE created_at<?').run(now - 30 * 86400000); } catch {}
  return { score, reasons, level: score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low' };
}
/* 递进惩罚阶梯（与既有延迟/验证码/锁定口径对齐，后台面板展示） */
function punishment(failCount) {
  const f = failCount || 0;
  if (f >= 12) return { tier: 5, action: 'IP限流429+验证码', delay_ms: 2000 };
  if (f >= 10) return { tier: 4, action: '延迟2秒+验证码', delay_ms: 2000 };
  if (f >= 5) return { tier: 3, action: '延迟1秒+验证码', delay_ms: 1000 };
  if (f >= 3) return { tier: 2, action: '强制滑块人机验证', delay_ms: 0 };
  if (f >= 1) return { tier: 1, action: '记录风控分', delay_ms: 0 };
  return { tier: 0, action: '正常', delay_ms: 0 };
}
/* 参数校验中间件：原型污染键/嵌套深度/超长字符串/数组长度 */
function paramGuard(req, res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method) || !req.body || typeof req.body !== 'object') return next();
  let bad = '';
  const walk = (v, depth) => {
    if (bad || depth > 8) { bad = bad || '参数嵌套过深'; return; }
    if (typeof v === 'string' && v.length > 200000) { bad = '参数过长'; return; }
    if (Array.isArray(v)) { if (v.length > 1000) { bad = '数组过长'; return; } v.forEach(x => walk(x, depth + 1)); return; }
    if (v && typeof v === 'object') for (const k of Object.keys(v)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') { bad = '非法参数名'; return; }
      walk(v[k], depth + 1);
    }
  };
  walk(req.body, 0);
  if (bad) return res.status(400).json({ msg: bad, code: 'BAD_PARAMS' });
  next();
}
function sessionBind(req, userId, risk) {
  const fp = String((req.body && (req.body.device_fp || req.body.deviceId)) || req.headers['x-device-id'] || '');
  try { db.prepare('INSERT INTO guard1280_sessions(user_id,fp_hash,ip,ua,risk,created_at,last_at) VALUES(?,?,?,?,?,?,?)')
    .run(userId, fp ? sha(fp) : '', req.ip || '', String(req.headers['user-agent'] || '').slice(0, 160), risk || 0, Date.now(), Date.now());
    db.prepare('DELETE FROM guard1280_sessions WHERE created_at<?').run(Date.now() - 90 * 86400000); } catch {}
}
const router = express.Router();
router.post('/guard1280/session-bind', auth, (req, res) => {
  const r = botScore(req, '', 0); sessionBind(req, req.userId, r.score);
  res.json({ ok: true, risk_level: r.level, risk_score: r.score });
});
router.get('/guard1280/risk-me', auth, (req, res) => {
  const sessions = db.prepare('SELECT ip,risk,created_at,last_at FROM guard1280_sessions WHERE user_id=? ORDER BY id DESC LIMIT 10').all(req.userId);
  res.json({ ok: true, sessions });
});
/* E2EE 前向保密：签名预密钥 + 一次性预密钥（领取即删，用后作废） */
router.post('/guard1280/e2ee/prekeys', auth, (req, res) => {
  const list = Array.isArray(req.body.one_time) ? req.body.one_time.slice(0, 100) : [];
  let n = 0;
  for (const pk of list) {
    try { const der = Buffer.from(String(pk), 'base64');
      const k = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
      if (k.asymmetricKeyType !== 'x25519') continue;
      db.prepare('INSERT INTO e2ee1280_prekeys(user_id,pubkey,created_at) VALUES(?,?,?)').run(req.userId, der.toString('base64'), Date.now()); n++;
    } catch {}
  }
  if (req.body.signed_prekey && req.body.signature) {
    db.prepare('INSERT INTO e2ee1280_signed_prekey(user_id,pubkey,signature,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET pubkey=excluded.pubkey,signature=excluded.signature,updated_at=excluded.updated_at')
      .run(req.userId, String(req.body.signed_prekey).slice(0, 2000), String(req.body.signature).slice(0, 2000), Date.now());
  }
  res.json({ ok: true, stored: n, msg: '一次性预密钥已登记（前向保密）' });
});
router.get('/guard1280/e2ee/bundle/:userId', auth, (req, res) => {
  const uid = Number(req.params.userId) || 0;
  const identity = C.e2eeGetKey(uid);
  if (!identity) return res.status(404).json({ msg: '对方未开启E2EE' });
  const spk = db.prepare('SELECT pubkey,signature FROM e2ee1280_signed_prekey WHERE user_id=?').get(uid);
  const otpk = db.prepare('SELECT id,pubkey FROM e2ee1280_prekeys WHERE user_id=? AND claimed=0 ORDER BY id LIMIT 1').get(uid);
  if (otpk) db.prepare('UPDATE e2ee1280_prekeys SET claimed=1 WHERE id=?').run(otpk.id); // 领取即作废
  res.json({ ok: true, identity_key: identity.pubkey, fingerprint: identity.fingerprint,
    signed_prekey: spk || null, one_time_prekey: otpk ? otpk.pubkey : null });
});
/* 删除流程：申请→7天冷静期可撤销→到期/站长批准执行匿名化 */
router.post('/guard1280/delete-request', auth, (req, res) => {
  const exist = db.prepare("SELECT id FROM guard1280_delete_req WHERE user_id=? AND status='cooling'").get(req.userId);
  if (exist) return res.json({ ok: true, msg: '已有删除申请在冷静期中，可随时撤销' });
  const executeAt = Date.now() + 7 * 86400000;
  db.prepare('INSERT INTO guard1280_delete_req(user_id,execute_at,created_at) VALUES(?,?,?)').run(req.userId, executeAt, Date.now());
  auditMasked('user:' + req.userId, 'delete_request', { execute_at: executeAt }, req.ip);
  res.json({ ok: true, msg: '删除申请已提交，7天冷静期后执行，期间可撤销', execute_at: executeAt });
});
router.post('/guard1280/delete-request/cancel', auth, (req, res) => {
  const info = db.prepare("UPDATE guard1280_delete_req SET status='cancelled',decided_at=? WHERE user_id=? AND status='cooling'").run(Date.now(), req.userId);
  res.json({ ok: true, msg: info.changes ? '删除申请已撤销' : '没有进行中的删除申请' });
});
/* 内容审核举报（写既有reports表，后台统一处理） */
router.post('/guard1280/report', auth, (req, res) => {
  const type = String(req.body.target_type || '').slice(0, 30), tid = Number(req.body.target_id) || 0;
  const reason = String(req.body.reason || '').slice(0, 300);
  if (!type || !tid || !reason) return res.status(400).json({ msg: '举报信息不完整' });
  try { db.prepare('INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES(?,?,?,?,?)')
    .run(req.userId, type, tid, reason, Date.now()); } catch (e) { return res.status(500).json({ msg: '举报提交失败' }); }
  res.json({ ok: true, msg: '举报已提交，站长会尽快审核处理' });
});
/* 导出水印：零宽字符隐形水印（用户ID+时间+HMAC），泄露可溯源 */
function watermarkEncode(userId) {
  const payload = userId + ':' + Date.now();
  const mac = crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('wm:' + payload).digest('hex').slice(0, 16);
  const bits = Buffer.from(payload + ':' + mac).toString('binary').split('')
    .map(ch => ch.charCodeAt(0).toString(2).padStart(8, '0')).join('');
  return bits.split('').map(b => b === '1' ? '​' : '‌').join(''); // ZWSP/ZWNJ
}
router.post('/guard1280/watermark', auth, (req, res) => {
  res.json({ ok: true, watermark: watermarkEncode(req.userId), note: '导出内容附带隐形水印，泄露可溯源到导出账号' });
});
const adminRouter = express.Router();
adminRouter.get('/guard1280/panel', adminAuth, (req, res) => {
  const cnt = (sql, ...a) => { try { return db.prepare(sql).get(...a).c; } catch { return 0; } };
  res.json({ code: 0, data: {
    risk_high_24h: cnt('SELECT COUNT(*) c FROM guard1280_risk WHERE score>=70 AND created_at>?', Date.now() - 86400000),
    risk_recent: (() => { try { return db.prepare('SELECT account,ip,score,reasons,created_at FROM guard1280_risk ORDER BY id DESC LIMIT 20').all(); } catch { return []; } })(),
    captcha_fail_24h: cnt("SELECT COUNT(*) c FROM slide1278_log WHERE ok=0 AND created_at>?", Date.now() - 86400000),
    captcha_ok_24h: cnt("SELECT COUNT(*) c FROM slide1278_log WHERE ok=1 AND created_at>?", Date.now() - 86400000),
    honey_hits: cnt('SELECT COUNT(*) c FROM honey1277'),
    sessions_24h: cnt('SELECT COUNT(*) c FROM guard1280_sessions WHERE created_at>?', Date.now() - 86400000),
    delete_cooling: cnt("SELECT COUNT(*) c FROM guard1280_delete_req WHERE status='cooling'"),
    reports_pending: cnt("SELECT COUNT(*) c FROM reports WHERE status='pending'"),
    e2ee_users: cnt('SELECT COUNT(*) c FROM e2ee1279_keys'),
    prekeys_left: cnt('SELECT COUNT(*) c FROM e2ee1280_prekeys WHERE claimed=0'),
    password_algo: C.passwordAlgo(), enc_kid: C.currentKid(C.keyRing()),
    key_epoch: Number(C.setting('crypto1279_key_epoch', '0')) || 0,
    punishment_ladder: [0, 1, 3, 5, 10, 12].map(f => ({ fails: f, ...punishment(f) })),
  } });
});
adminRouter.post('/guard1280/rotate-device-keys', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '仅站长可轮换设备密钥' });
  const epoch = (Number(C.setting('crypto1279_key_epoch', '0')) || 0) + 1;
  db.prepare("INSERT INTO site_settings(key,value) VALUES('crypto1279_key_epoch',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(epoch));
  auditMasked('admin:' + req.admin.id, 'rotate_device_keys', { epoch }, req.ip);
  res.json({ code: 0, msg: '设备签名密钥已轮换到第' + epoch + '代，旧钥签名失效', data: { epoch } });
});
adminRouter.post('/guard1280/delete-approve', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '仅站长可执行删除' });
  const row = db.prepare("SELECT * FROM guard1280_delete_req WHERE id=? AND status='cooling'").get(Number(req.body.id) || 0);
  if (!row) return res.status(400).json({ code: 400, msg: '删除申请不存在或已处理' });
  db.prepare("UPDATE users SET status='deleted', username='已注销账号', avatar='', signature='', email=NULL, email_verified=0 WHERE id=?").run(row.user_id);
  db.prepare("UPDATE guard1280_delete_req SET status='done',decided_at=? WHERE id=?").run(Date.now(), row.id);
  auditMasked('admin:' + req.admin.id, 'delete_execute', { user_id: row.user_id }, req.ip);
  res.json({ code: 0, msg: '已执行删除匿名化' });
});
module.exports = { router, adminRouter, paramGuard, botScore, punishment, sessionBind, mask, watermarkEncode };
