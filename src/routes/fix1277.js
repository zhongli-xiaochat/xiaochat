/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.46 安全实测报告整改（自研）：429人机验证强制/共享IP不整楼封/后台CSRF与no-store/
// 路径规范化统一404/蜜罐蜜标/审计只追加/三员分立与双人复核/设备指纹多账号与新人防刷。
// 报告脚本仅只读审查，未对公网执行攻击。CDN用户已拒绝不推；后台完整功能不砍。
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner } = require('../middleware/admin-auth');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`
CREATE TABLE IF NOT EXISTS audit1277(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, target TEXT, detail TEXT, ip TEXT, prev_hash TEXT, hash TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS approvals1277(id INTEGER PRIMARY KEY AUTOINCREMENT, maker_id INTEGER, action TEXT, payload TEXT, status TEXT DEFAULT 'pending', checker_id INTEGER DEFAULT 0, created_at INTEGER, decided_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS honey1277(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, path TEXT, ip TEXT, ua TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS device1277(fp_hash TEXT, user_id INTEGER, ip TEXT, first_at INTEGER, last_at INTEGER, PRIMARY KEY(fp_hash,user_id));
CREATE TABLE IF NOT EXISTS sec1277_kv(k TEXT PRIMARY KEY, v TEXT);
`);
try { db.exec(`CREATE TRIGGER IF NOT EXISTS audit1277_no_update BEFORE UPDATE ON audit1277 BEGIN SELECT RAISE(ABORT,'audit append only'); END;
CREATE TRIGGER IF NOT EXISTS audit1277_no_delete BEFORE DELETE ON audit1277 BEGIN SELECT RAISE(ABORT,'audit append only'); END;`); } catch {}
function audit(actor, action, target, detail, ip) {
  try {
    const prev = db.prepare('SELECT hash FROM audit1277 ORDER BY id DESC LIMIT 1').get();
    const now = Date.now(); const body = [actor, action, target, JSON.stringify(detail || {}), ip || '', prev ? prev.hash : '', now].join('|');
    const hash = crypto.createHash('sha256').update(body).digest('hex');
    db.prepare('INSERT INTO audit1277(actor,action,target,detail,ip,prev_hash,hash,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(String(actor || ''), action, String(target || ''), JSON.stringify(detail || {}).slice(0, 2000), ip || '', prev ? prev.hash : '', hash, now);
    return hash;
  } catch { return ''; }
}
function setting(k, d) { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } }
const HONEYPOT = ['/wp-admin', '/wp-login.php', '/phpmyadmin', '/backup.zip', '/.env.bak', '/admin_backup', '/api/admin/users'];
function guard(req, res, next) {
  const raw = String(req.url || '').split('?')[0];
  let dec = raw; try { dec = decodeURIComponent(raw); } catch {}
  const norm = dec.replace(/\/{2,}/g, '/').toLowerCase();
  // 路径规范化：大小写/双斜杠/编码变体不进后台，统一404不暴露存在性
  if ((norm === '/admin' || norm.startsWith('/admin/')) && !(raw === '/admin' || raw.startsWith('/admin/'))) {
    return res.status(404).json({ code: 404, msg: '页面不存在' });
  }
  if (HONEYPOT.some(p => norm === p || norm.startsWith(p + '/'))) {
    try { db.prepare('INSERT INTO honey1277(kind,path,ip,ua,created_at) VALUES(?,?,?,?,?)').run('honeypot', raw.slice(0, 200), req.ip || '', String(req.headers['user-agent'] || '').slice(0, 200), Date.now()); } catch {}
    try { require('../utils/sec24').alert('honeypot', '蜜罐被访问：' + raw + ' IP ' + (req.ip || ''), { ip: req.ip }); } catch {}
    audit('honeypot', 'hit', raw, {}, req.ip);
    return res.status(404).json({ code: 404, msg: '页面不存在' });
  }
  if (raw === '/admin' || raw.startsWith('/admin/')) {
    res.setHeader('Cache-Control', 'no-store'); // 后台响应不缓存
    if (raw.startsWith('/admin/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin || req.headers.referer; // 后台CSRF Origin校验（与前台一致）
      if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ code: 403, msg: '跨站请求已被拦截（CSRF 防护）' }); } catch { return res.status(403).json({ code: 403, msg: '请求来源异常' }); } }
    }
  }
  next();
}
// need_captcha 服务端强制：账号失败>=3后，未带有效验证码证明的登录尝试在验密码前拒绝；
// 按账号+设备维度而非纯IP，共享出口不整楼封；证明10分钟、失败窗15分钟自动解除。
function loginCaptchaGate(req, account, failCount, purpose) {
  if (process.env.XC_CAPTCHA_GATE === 'off') return null;
  /* v1.23.47 Bot评分：高风险(>=70)即使没输错也先人机验证；评分落库供后台风控面板 */
  let risk = { score: 0 };
  try { risk = require('./guard1280').botScore(req, account, failCount || 0); } catch {}
  req._risk1280 = risk;
  let forced1281 = 0; try { forced1281 = require('./sec1281').forceCaptchaUntil(account, req.ip); } catch {}
  if ((failCount || 0) < 3 && risk.score < 70 && !forced1281) return null;
  // v1.23.47 滑块票据（绑定用途一次性）或降级图形验证码proof，任一通过即放行
  const slide = require('./fix1278');
  if (slide.consumeTicket(req, purpose || 'login') || slide.legacyProofOk(req)) return null;
  return { msg: '输错次数较多，请先完成人机验证再登录（拖动滑块拼图即可，5分钟后自动解除）', code: 'NEED_CAPTCHA', need_captcha: true, captcha_purpose: purpose || 'login', rate_scope: 'account', retry_after: 300 };
}
function deviceCheck(req, userId) {
  const fp = String((req.body && (req.body.device_fp || req.body.deviceId)) || req.headers['x-device-id'] || '').trim();
  if (!fp || !userId) return { accounts: 0 };
  const h = crypto.createHash('sha256').update(fp).digest('hex');
  const now = Date.now();
  try {
    db.prepare('INSERT INTO device1277(fp_hash,user_id,ip,first_at,last_at) VALUES(?,?,?,?,?) ON CONFLICT(fp_hash,user_id) DO UPDATE SET last_at=excluded.last_at,ip=excluded.ip').run(h, userId, req.ip || '', now, now);
    const accounts = db.prepare('SELECT COUNT(*) c FROM device1277 WHERE fp_hash=?').get(h).c;
    if (accounts >= 4) { try { require('../utils/sec24').alert('multi_account', '同设备多账号：设备关联' + accounts + '个账号，最新用户' + userId, { ip: req.ip }); } catch {} audit('device', 'multi_account', userId, { accounts }, req.ip); }
    return { accounts, fp_hash: h };
  } catch { return { accounts: 0 }; }
}
function welcomeGrantAllowed(req) { // 新人防刷：同设备已领过新人礼包的后续账号不再发（后台可关 sec1277_welcome_device_once=0）
  if (setting('sec1277_welcome_device_once', '1') === '0') return true;
  const fp = String((req.body && req.body.device_fp) || '').trim(); if (!fp) return true;
  const h = crypto.createHash('sha256').update('welcome:' + fp).digest('hex');
  const seen = db.prepare('SELECT v FROM sec1277_kv WHERE k=?').get(h);
  if (seen) return false;
  db.prepare('INSERT INTO sec1277_kv(k,v) VALUES(?,?)').run(h, String(Date.now()));
  return true;
}
const router = express.Router();
router.post('/sec1277/device-report', auth, (req, res) => { const r = deviceCheck(req, req.userId); res.json({ ok: true, device_accounts: r.accounts }); });
router.post('/sec1277/integrity-report', auth, (req, res) => { // APK反调试/完整性静默上报，不崩溃不阻断
  const flags = Array.isArray(req.body.flags) ? req.body.flags.slice(0, 20).map(String) : [];
  if (flags.length) audit('user:' + req.userId, 'apk_integrity', flags.join(','), { v: req.body.version || '' }, req.ip);
  res.json({ ok: true });
});
const adminRouter = express.Router();
// 三员分立：站长可分配 system/security/audit 角色（存 site_settings 映射），审计员只读审计、
// 安全员管安全策略、系统员日常运营；站长恒放行保完整功能。双人复核：高危动作先建单、另一管理员批准。
adminRouter.get('/sec1277/overview', adminAuth, (req, res) => {
  const totp = !!db.prepare("SELECT value FROM site_settings WHERE key='admin_totp_secret'").get();
  res.json({ code: 0, data: {
    totp_enabled: totp, totp_guide: totp ? '已开启双因子' : '未开启：请到安全设置生成密钥，用验证器App扫码后输入6位口令开启（强烈建议）',
    roles: safeObj(setting('sec1277_roles', '{}')),
    honey_hits: db.prepare('SELECT COUNT(*) c FROM honey1277').get().c,
    audit_count: db.prepare('SELECT COUNT(*) c FROM audit1277').get().c,
    pending_approvals: db.prepare("SELECT COUNT(*) c FROM approvals1277 WHERE status='pending'").get().c,
    redis: process.env.REDIS_URL ? '已配置可选Redis' : '未配置（可选配置位，2核2G不强装，内存限流照常）',
  } });
});
adminRouter.post('/sec1277/roles', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '仅站长可分配三员角色' });
  const roles = {}; for (const [k, v] of Object.entries(req.body.roles || {})) if (['system', 'security', 'audit'].includes(v)) roles[String(k).slice(0, 32)] = v;
  db.prepare("INSERT INTO site_settings(key,value) VALUES('sec1277_roles',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(roles));
  audit('admin:' + req.admin.id, 'roles_set', '', roles, req.ip); res.json({ code: 0, msg: '三员角色已保存', data: roles });
});
adminRouter.get('/sec1277/audit', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT id,actor,action,target,ip,hash,created_at FROM audit1277 ORDER BY id DESC LIMIT 100').all();
  res.json({ code: 0, data: rows });
});
adminRouter.post('/sec1277/approvals', adminAuth, (req, res) => {
  const info = db.prepare('INSERT INTO approvals1277(maker_id,action,payload,created_at) VALUES(?,?,?,?)')
    .run(req.admin.id, String(req.body.action || '').slice(0, 80), JSON.stringify(req.body.payload || {}).slice(0, 2000), Date.now());
  audit('admin:' + req.admin.id, 'approval_create', info.lastInsertRowid, { action: req.body.action }, req.ip);
  res.json({ code: 0, msg: '已提交双人复核，等待另一位管理员批准', data: { id: Number(info.lastInsertRowid) } });
});
adminRouter.post('/sec1277/approvals/:id/decide', adminAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM approvals1277 WHERE id=?').get(req.params.id);
  if (!row || row.status !== 'pending') return res.status(400).json({ code: 400, msg: '复核单不存在或已处理' });
  if (row.maker_id === req.admin.id && !isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '双人复核：提交人不能批准自己的单子' });
  const st = req.body.approve ? 'approved' : 'rejected';
  db.prepare('UPDATE approvals1277 SET status=?,checker_id=?,decided_at=? WHERE id=?').run(st, req.admin.id, Date.now(), row.id);
  audit('admin:' + req.admin.id, 'approval_' + st, row.id, {}, req.ip);
  res.json({ code: 0, msg: st === 'approved' ? '已批准' : '已拒绝' });
});
adminRouter.post('/sec1277/kick-all-admin', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '仅站长可一键踢出全部后台会话' });
  try { db.prepare('UPDATE admin_refresh_tokens SET revoked=1').run(); } catch {}
  audit('admin:' + req.admin.id, 'kick_all_admin', '', {}, req.ip);
  res.json({ code: 0, msg: '全部后台会话已失效，需重新登录' });
});
module.exports = { guard, loginCaptchaGate, deviceCheck, welcomeGrantAllowed, audit, router, adminRouter };
