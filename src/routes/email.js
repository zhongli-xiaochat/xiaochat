/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 模块8：邮箱绑定 / 邮箱登录注册 / 邮箱找回密码
// 凭证口径：本站登录凭证 = 账号名（必填、不可清空）+ 邮箱（附加凭证）；
// 解绑规则按本站实际落地：账号名永远保留，故解绑邮箱不会造成无凭证，但仍需验登录密码，
// 且若该邮箱是找回密码的唯一通道，解绑弹窗会明确提示（前端文案），后端不拦截账号名登录。
// 邮件未配 SMTP 时走待发队列兜底（如实返回 no_smtp，验证码在后台邮箱管理可见），不假装已发送。
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../db');
const { auth} = require('../middleware/auth');
const mailer = require('../utils/mailer');
const mailTpl = require('../utils/mail-template');
const sec24 = require('../utils/sec24');

const router = express.Router();

db.exec(`CREATE TABLE IF NOT EXISTS email_codes (
id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, code_hash TEXT, purpose TEXT DEFAULT '',
uid INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0, used INTEGER DEFAULT 0
)`);
try { db.prepare('ALTER TABLE email_codes ADD COLUMN ip_note TEXT').run(); } catch {}
db.exec(`CREATE TABLE IF NOT EXISTS email_operation_log (
id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER DEFAULT 0, operate_type TEXT DEFAULT '',
email TEXT DEFAULT '', ip TEXT DEFAULT '', user_agent TEXT DEFAULT '', status TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
/* v1.23.57 验证码 HMAC 哈希（密钥派生自 JWT_SECRET，库泄露不能离线反推6位码）+ 常量时间比对 */
function codeHash(email,purpose,code){const key=crypto.createHash('sha256').update('xc1290-email:'+String(process.env.JWT_SECRET||'')).digest();return crypto.createHmac('sha256',key).update(email+':'+purpose+':'+code).digest('hex');}
function legacyCodeHash(email,purpose,code){return crypto.createHash('sha256').update(email+':'+purpose+':'+code).digest('hex');}
function hashEq(a,b){try{const x=Buffer.from(String(a||''),'utf8'),y=Buffer.from(String(b||''),'utf8');return x.length===y.length&&crypto.timingSafeEqual(x,y);}catch{return false;}}
const ah17 = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => { try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {} if (!res.headersSent) res.status(500).json({ code: 500, msg: '服务器内部错误：' + (e && e.message || e) }); });
// 内置一次性/临时邮箱域名黑名单（后台可在站点设置 mail_disposable_domains 追加，逗号分隔）
const DISPOSABLE_BUILTIN = ['mailinator.com', 'guerrillamail.com', 'guerrillamail.net', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'throwawaymail.com', 'getnada.com', 'maildrop.cc', 'trashmail.com', 'fakeinbox.com', 'sharklasers.com', 'dispostable.com', 'mailnesia.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'tempinbox.com', 'burnermail.io'];
function disposableDomains() {
let extra = [];
try { const r = db.prepare("SELECT value FROM site_settings WHERE key='mail_disposable_domains'").get(); if (r) extra = r.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);} catch {}
return new Set([...DISPOSABLE_BUILTIN,...extra]);
}
function logOp(uid, type, email, req, status) {
try {
db.prepare('INSERT INTO email_operation_log(uid, operate_type, email, ip, user_agent, status, created_at) VALUES (?,?,?,?,?,?,?)')
.run(uid || 0, type, String(email || '').slice(0, 120), (req && req.ip) || '', String((req && req.headers['user-agent']) || '').slice(0, 120), status, Date.now());
} catch {}
}
function maskEmail(e) {
const s = String(e || '');
const at = s.indexOf('@');
if (at <= 0) return s;
const name = s.slice(0, at), dom = s.slice(at);
return (name.length <= 2? name[0] + '***': name.slice(0, 2) + '***') + dom;
}
function mailSetting(k,d){try{const r=db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);return r?r.value:d;}catch{return d;}}
function mailNum(k,d,min,max){const n=parseInt(mailSetting(k,String(d)),10);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):d;}
function emailAuthCfg(){return{
 enabled:mailSetting('email_login_enabled','1')!=='0',
 autoRegister:mailSetting('email_auto_register','1')!=='0',
 ttlMin:mailNum('email_code_ttl_min',10,1,60),
 perEmailSec:mailNum('email_rate_email_sec',60,0,3600),
 perEmailHour:mailNum('email_rate_email_hour',5,1,100),
 perEmailDay:mailNum('email_rate_email_day',10,1,200),
 perIpDay:mailNum('email_rate_ip_day',20,1,500),
 maxAttempts:mailNum('email_code_max_attempts',5,1,20),
};}
// 限流：后台可配（默认同邮箱60秒/时5/天10、同IP天20）
function sendRateOk(email, uid, ip) {
const cfg=emailAuthCfg();const now=Date.now();
const last=db.prepare('SELECT created_at FROM email_codes WHERE email=? ORDER BY id DESC LIMIT 1').get(email);
if(last&&cfg.perEmailSec>0&&now-last.created_at<cfg.perEmailSec*1000)return{ok:false,msg:'验证码发送太频繁，请稍后再试',retry_after:Math.ceil((cfg.perEmailSec*1000-(now-last.created_at))/1000)};
const hour=db.prepare('SELECT COUNT(*) c FROM email_codes WHERE email=? AND created_at>?').get(email,now-3600000);
if(hour.c>=cfg.perEmailHour)return{ok:false,msg:'验证码发送太频繁，请稍后再试'};
const day=db.prepare('SELECT COUNT(*) c FROM email_codes WHERE email=? AND created_at>?').get(email,now-86400000);
if(day.c>=cfg.perEmailDay)return{ok:false,msg:'今日验证码发送次数已达上限，请明天再试'};
if(ip){const iph=db.prepare('SELECT COUNT(*) c FROM email_codes WHERE ip_note=? AND created_at>?').get(ip,now-3600000);if(iph.c>=10)return{ok:false,msg:'当前网络发送太频繁，请稍后再试'};const ipc=db.prepare('SELECT COUNT(*) c FROM email_codes WHERE ip_note=? AND created_at>?').get(ip,now-86400000);
if(ipc.c>=cfg.perIpDay)return{ok:false,msg:'当前网络今日验证码发送次数已达上限，请稍后再试'};}
return{ok:true};
}
async function issueCode(email, purpose, uid, req) {
const code = String(100000 + crypto.randomInt(900000));
email = String(email||'').trim().toLowerCase(); const hash = codeHash(email,purpose,code);
const now = Date.now();
const ttl = emailAuthCfg().ttlMin * 60000;
try { db.prepare('ALTER TABLE email_codes ADD COLUMN ip_note TEXT').run();} catch {}
db.prepare('UPDATE email_codes SET used=1 WHERE email=? AND purpose=? AND used=0').run(email,purpose); /* v1.23.57 发新码作废全部旧码，防旧码复活 */
db.prepare('INSERT INTO email_codes(email, code_hash, purpose, uid, created_at, expires_at, ip_note) VALUES (?,?,?,?,?,?,?)')
.run(email, hash, purpose, uid || 0, now, now + ttl, (req && req.ip) || '');
const label = { bind: '绑定邮箱', change: '更换邮箱', register: '邮箱注册', reset: '重置密码', login: '邮箱登录'}[purpose] || '验证';
let username='用户';try{const u=uid?db.prepare('SELECT username,account FROM users WHERE id=?').get(uid):db.prepare('SELECT username,account FROM users WHERE email=?').get(email);if(u)username=u.username||u.account||'用户';}catch{}
let link=(process.env.SITE_URL||'https://example.com').replace(/\/$/,'');try{db.exec('CREATE TABLE IF NOT EXISTS email_autofill(token_hash TEXT PRIMARY KEY,email TEXT,purpose TEXT,code_enc TEXT,exp INTEGER,used INTEGER)');const raw=crypto.randomBytes(24).toString('base64url');const key=crypto.createHash('sha256').update('xc165:'+String(process.env.JWT_SECRET||'')).digest();const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',key,iv);const enc=Buffer.concat([c.update(code,'utf8'),c.final()]);const packed=iv.toString('base64url')+'.'+c.getAuthTag().toString('base64url')+'.'+enc.toString('base64url');db.prepare('INSERT INTO email_autofill VALUES (?,?,?,?,?,0)').run(crypto.createHash('sha256').update(raw).digest('hex'),email,purpose,packed,now+ttl);link=(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')+'/?autofill='+raw;}catch{}
const built=mailTpl.buildCodeMail({code,minutes:Math.round(ttl/60000),label,username,link});
const r = await mailer.queueMail(email, built.subject, built.text, 'code_' + purpose, built.html);
return { code, mail: r};
}
function consumeCode(email, code, purpose) {
email = String(email||'').trim().toLowerCase();
try { db.prepare('ALTER TABLE email_codes ADD COLUMN attempts INTEGER DEFAULT 0').run(); } catch {}
const hash = codeHash(email,purpose,String(code || '').trim());
const row = db.prepare('SELECT * FROM email_codes WHERE email=? AND purpose=? AND used=0 AND expires_at>? ORDER BY id DESC LIMIT 1')
.get(email, purpose, Date.now());
if (!row) return false;
if ((row.attempts||0) >= emailAuthCfg().maxAttempts) { db.prepare('UPDATE email_codes SET used=1 WHERE email=? AND purpose=? AND used=0').run(email,purpose); return false; }
if (!hashEq(row.code_hash,hash) && !hashEq(row.code_hash,legacyCodeHash(email,purpose,String(code||'').trim()))) { db.prepare('UPDATE email_codes SET attempts=COALESCE(attempts,0)+1 WHERE id=?').run(row.id); return false; }
db.prepare('UPDATE email_codes SET used=1 WHERE email=? AND purpose=? AND used=0').run(email,purpose); /* 成功即作废全部同用途码 */
return true;
}
// 安全通知：已验证邮箱才发；普通通知看用户开关，force=true（支付风险等）不受开关限制
async function notifyUser(uid, subject, body, force = false) {
try {
const u = db.prepare('SELECT email, email_verified, email_notice FROM users WHERE id=?').get(uid);
if (!u ||!u.email ||!u.email_verified) return { sent: false, why: 'no_verified_email'};
if (!force && u.email_notice === 0) return { sent: false, why: 'notice_off'};
const r = await mailer.queueMail(u.email, subject, body, 'notice');
return { sent: r.sent, queued: r.queued};
} catch { return { sent: false, why: 'error'};}
}

router.get('/mail-avatar',(req,res)=>{const v=mailSetting('mail_sender_avatar_data','');const m=String(v).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);if(!m)return res.redirect('/img/icons/icon-192.png');res.setHeader('Content-Type',m[1]);res.setHeader('Cache-Control','public,max-age=86400');res.send(Buffer.from(m[2],'base64'));});
/* ---------------- 发验证码（bind/change 需登录；register/reset 公开） ---------------- */
router.post('/email/send-code', async (req, res) => {
const { email, purpose} = req.body || {};
const em = String(email || '').trim().toLowerCase();
if (!EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确'});
if (!['bind', 'change', 'register', 'reset'].includes(purpose)) return res.status(400).json({ msg: '参数错误'});
if (disposableDomains().has(em.split('@')[1])) { logOp(0, 'send_code', em, req, 'blocked_disposable'); return res.status(400).json({ msg: '该邮箱为一次性临时邮箱，禁止绑定'});}
let uid = 0;
if (purpose === 'bind' || purpose === 'change') {
// 需登录：直接验 JWT（不走 auth 中间件，避免其失败响应与本接口分流冲突）
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middleware/auth');
const tok = (req.headers.authorization || '').replace('Bearer ', '');
let payload = null;
try { payload = tok ? jwt.verify(tok, JWT_SECRET) : null; } catch {}
if (!payload || !payload.uid) return res.status(401).json({ code: 401, msg: '未登录' });
const tvRow = db.prepare('SELECT token_version, status FROM users WHERE id=?').get(payload.uid);
if (!tvRow || (payload.tv || 0) !== (tvRow.token_version || 0)) return res.status(401).json({ code: 401, msg: '登录已失效' });
uid = payload.uid;
const me = db.prepare('SELECT status, email FROM users WHERE id=?').get(uid);
if (me.status === 'banned') { logOp(uid, 'send_code', em, req, 'blocked_banned'); return res.status(403).json({ msg: '账号已被封禁，禁止绑定邮箱'});}
if (purpose === 'bind' && me.email) return res.status(400).json({ msg: '已绑定邮箱，如需更换请用「更换邮箱」'});
const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1 AND id!=?').get(em, uid);
if (owner) return res.status(400).json({ msg: '该邮箱已被其他账号绑定'});
}
if (purpose === 'register') {
const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1').get(em);
if (owner) return res.status(400).json({ msg: '该邮箱已被注册，请直接登录或找回密码'});
}
if (purpose === 'reset') {
const owner = db.prepare('SELECT id, status FROM users WHERE email=? AND email_verified=1').get(em);
if (!owner) { logOp(0, 'send_reset', em, req, 'no_such_email'); return res.status(404).json({ msg: '该邮箱未绑定任何账号（或尚未验证）'});}
if (owner.status === 'banned') return res.status(403).json({ msg: '账号已被封禁，禁止重置密码'});
uid = owner.id;
}
const rate = sendRateOk(em, uid, req.ip);
if (!rate.ok) { logOp(uid, 'send_code', em, req, 'rate_limited'); return res.status(429).json({ msg: rate.msg});}
const r = await issueCode(em, purpose, uid, req);
logOp(uid, 'send_code_' + purpose, em, req, r.mail.sent? 'sent': (r.mail.noSmtp? 'queued_no_smtp': 'queued'));
res.json({
ok: true, sent: r.mail.sent, queued: r.mail.queued, no_smtp:!!r.mail.noSmtp,
msg: r.mail.sent? '验证邮件已发送，请前往邮箱收件箱（也留意垃圾箱）'
: '邮件服务未配置：验证码已进入待发送队列，请联系站长在后台「邮箱管理」查看并转达（或先配置 SMTP）',
});
});

/* ---------------- 绑定 / 换绑 / 解绑 / 状态 ---------------- */
router.get('/email-info', auth, (req, res) => {
const u = db.prepare('SELECT email, email_verified, email_notice FROM users WHERE id=?').get(req.userId);
res.json({
email: u.email? maskEmail(u.email): '',
email_full_bound:!!u.email,
verified:!!u.email_verified,
notice: u.email_notice === undefined || u.email_notice === null? true:!!u.email_notice,
smtp_configured: mailer.configured(),
});
});
router.post('/email/bind', auth, (req, res) => {
const em = String((req.body || {}).email || '').trim().toLowerCase();
const code = String((req.body || {}).code || '');
if (!EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确'});
const me = db.prepare('SELECT email, status FROM users WHERE id=?').get(req.userId);
if (me.status === 'banned') return res.status(403).json({ msg: '账号已被封禁'});
if (me.email) return res.status(400).json({ msg: '已绑定邮箱，请使用更换邮箱'});
const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1 AND id!=?').get(em, req.userId);
if (owner) return res.status(400).json({ msg: '该邮箱已被其他账号绑定'});
if (!consumeCode(em, code, 'bind')) { logOp(req.userId, 'bind', em, req, 'bad_code'); return res.status(400).json({ msg: '验证码不正确或已过期'});}
db.prepare('UPDATE users SET email=?, email_verified=1 WHERE id=?').run(em, req.userId);
logOp(req.userId, 'bind', em, req, 'ok');
notifyUser(req.userId, '邮箱绑定成功', '你的小聊账号已成功绑定此邮箱，可用于登录与找回密码。如非本人操作请尽快登录账号处理。').catch(() => {});
res.json({ ok: true, email: maskEmail(em), verified: true});
});
router.post('/email/change', auth, async (req, res) => {
/* (28) ④ 敏感操作人脸二次核验：用户在人脸设置开启后，换绑邮箱须先过服务端人脸核验（x-face-ticket, purpose=guard） */
{ const gate = require('./face').faceGate(req, 'guard'); if (gate.required && !gate.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '该操作已开启人脸二次核验，请先完成扫脸核验' }); }
const { password, email, code} = req.body || {};
const em = String(email || '').trim().toLowerCase();
const me = db.prepare('SELECT email, password_hash FROM users WHERE id=?').get(req.userId);
if (!me.email) return res.status(400).json({ msg: '尚未绑定邮箱'});
if (!await require('../utils/crypto1279').verifyPassword(String(password || ''), me.password_hash)) { logOp(req.userId, 'change', em, req, 'bad_password'); return res.status(400).json({ msg: '登录密码不正确', code: 'BAD_PW'});}
if (!EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确'});
if (disposableDomains().has(em.split('@')[1])) return res.status(400).json({ msg: '该邮箱为一次性临时邮箱，禁止绑定'});
const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1 AND id!=?').get(em, req.userId);
if (owner) return res.status(400).json({ msg: '该邮箱已被其他账号绑定'});
if (!consumeCode(em, code, 'change')) { logOp(req.userId, 'change', em, req, 'bad_code'); return res.status(400).json({ msg: '验证码不正确或已过期'});}
const old = me.email;
db.prepare('UPDATE users SET email=?, email_verified=1 WHERE id=?').run(em, req.userId);
logOp(req.userId, 'change', em, req, 'ok');
// 新旧邮箱都收到变更通知
mailer.queueMail(old, '绑定邮箱已更换', '你的小聊账号绑定邮箱已更换为 ' + maskEmail(em) + '，此邮箱即刻起不再关联该账号。如非本人操作请尽快联系站长。', 'notice').catch(() => {});
notifyUser(req.userId, '绑定邮箱更换成功', '你的小聊账号绑定邮箱已更换为此邮箱。如非本人操作请尽快登录处理。').catch(() => {});
res.json({ ok: true, email: maskEmail(em), verified: true});
});
router.post('/email/unbind', auth, async (req, res) => {
/* (28) ④ 敏感操作人脸二次核验（同换绑邮箱口径） */
{ const gate = require('./face').faceGate(req, 'guard'); if (gate.required && !gate.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '该操作已开启人脸二次核验，请先完成扫脸核验' }); }
const me = db.prepare('SELECT email, password_hash, account FROM users WHERE id=?').get(req.userId);
if (!me.email) return res.status(400).json({ msg: '尚未绑定邮箱'});
if (!await require('../utils/crypto1279').verifyPassword(String((req.body || {}).password || ''), me.password_hash)) { logOp(req.userId, 'unbind', me.email, req, 'bad_password'); return res.status(400).json({ msg: '登录密码不正确', code: 'BAD_PW'});}
// 本站凭证规则：账号名（account）是不可清空的主凭证，解绑邮箱后仍可凭账号名+密码登录，故允许解绑；
// 但要在响应里明确：解绑后邮箱找回通道关闭。
const old = me.email;
db.prepare('UPDATE users SET email=NULL, email_verified=0 WHERE id=?').run(req.userId);
logOp(req.userId, 'unbind', old, req, 'ok');
mailer.queueMail(old, '绑定邮箱已解绑', '你的小聊账号已解绑此邮箱，之后将无法用邮箱登录或找回密码。如非本人操作请尽快联系站长。', 'notice').catch(() => {});
res.json({ ok: true, note: '已解绑。账号名+密码仍可正常登录；邮箱登录与邮箱找回通道已关闭。'});
});
router.post('/email/notice', auth, (req, res) => {
db.prepare('UPDATE users SET email_notice=? WHERE id=?').run((req.body || {}).on? 1: 0, req.userId);
res.json({ ok: true});
});

/* ---------------- 邮箱找回密码 ---------------- */
router.post('/email/reset', async (req, res) => {
const { email, code, newPassword} = req.body || {};
const em = String(email || '').trim().toLowerCase();
const owner = db.prepare('SELECT id, status FROM users WHERE email=? AND email_verified=1').get(em);
if (!owner) return res.status(404).json({ msg: '该邮箱未绑定账号'});
if (owner.status === 'banned') return res.status(403).json({ msg: '账号已被封禁，禁止重置'});
if (!consumeCode(em, code, 'reset')) { logOp(owner.id, 'reset', em, req, 'bad_code'); return res.status(400).json({ msg: '验证码不正确或已过期（链接/验证码 10 分钟内有效且仅用一次）'});}
const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345'];
const np = String(newPassword || '');
if (np.length < 8 ||!/[A-Za-z]/.test(np) ||!/\d/.test(np) || WEAK.includes(np.toLowerCase())) {
return res.status(400).json({ msg: '新密码至少 8 位、需含字母和数字，且不能用常见弱密码'});
}
const hash = await require('../utils/crypto1279').hashPassword(np);
db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(hash, owner.id);
try { require('../utils/tokens').revokeAllRefresh(owner.id); } catch {}
logOp(owner.id, 'reset', em, req, 'ok');
notifyUser(owner.id, '密码已重置', '你的小聊账号密码刚刚通过邮箱验证完成重置，所有设备上的旧登录已失效。如非本人操作请立刻联系站长。', true).catch(() => {});
res.json({ ok: true, msg: '密码已重置，请用新密码重新登录（旧设备登录已全部失效）'});
});

module.exports = router;
module.exports.consumeCode = consumeCode;
module.exports.issueCode = issueCode;
module.exports.sendRateOk = sendRateOk;
module.exports.notifyUser = notifyUser;
module.exports.maskEmail = maskEmail;
module.exports.EMAIL_RE = EMAIL_RE;
module.exports.disposableDomains = disposableDomains;
module.exports.logOp = logOp;
module.exports.emailAuthCfg = emailAuthCfg;
module.exports.mailSetting = mailSetting;

/* ================= 后台：邮箱管理（模块8） ================= */
const adminRouter = express.Router();
{
  const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
  const mailer = require('../utils/mailer');
const mailTpl = require('../utils/mail-template');
  const setSetting = (k, v) => db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);
  const getSetting = (k, d = '') => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; };
  adminRouter.use(adminAuth);
  adminRouter.use((req, res, next) => {
    if (!hasPerm(req.admin, 'system')) return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' });
    next();
  });
  adminRouter.get('/dashboard', (req, res) => {
    const cfg = mailer.smtpConfig();
    res.json({
      configured: mailer.configured(),
      config: { host: cfg.host, port: cfg.port, user: cfg.user, from: cfg.from, from_name: cfg.fromName, secure: cfg.secure, pass_set: !!getSetting('mail_smtp_pass_enc', '') || !!getSetting('mail_smtp_pass', '') },
      queue: {
        pending: db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE status='pending'").get().c,
        sent: db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE status='sent'").get().c,
        failed: db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE status='failed'").get().c,
      },
      recent_queue: db.prepare('SELECT id, to_email, subject, kind, status, error, created_at, sent_at, body FROM mail_queue ORDER BY id DESC LIMIT 50').all().map(r => {
        // 待发验证码对站长可见（无 SMTP 兜底转达用）；通知类邮件不展示正文
        const code = String(r.kind || '').startsWith('code') ? (String(mailer.decryptSecret(r.body||'') || '').match(/\d{6}/) || [])[0] : undefined;
        delete r.body;
        return { ...r, code: code ? code.slice(0,2)+'****' : undefined, code_masked:true, note:'验证码已遮蔽，配好邮箱服务后自动发送，不再明文显示' }; /* v1.23.41 SMTP队列验证码遮蔽 */
      }),
      disposable_domains: [...disposableDomains()],
      rate: emailAuthCfg(),
      auth: emailAuthCfg(),
      provider: mailer.provider(),
      resend: { from: mailer.resendConfig().from, key_set: !!getSetting('mail_resend_key_enc','') },
      monthly: { cap: mailer.monthlyCap(), used: mailer.monthlyUsed() },
      template: mailTpl.templates(), sender: { name: mailTpl.senderName(), avatar: mailTpl.avatarUrl() },
      login_logs: (()=>{try{return db.prepare('SELECT l.id,l.user_id,l.ip,l.ua,l.created_at,u.account,u.username FROM login_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 50').all();}catch{return[];}})(),
    });
  });
  adminRouter.post('/config', (req, res) => {
    const b = req.body || {};
    if (b.host !== undefined) setSetting('mail_smtp_host', String(b.host).slice(0, 120));
    if (b.port !== undefined) setSetting('mail_smtp_port', String(Math.max(1, Math.min(65535, Number(b.port) || 465))));
    if (b.user !== undefined) setSetting('mail_smtp_user', String(b.user).slice(0, 120));
    if (b.from !== undefined) setSetting('mail_smtp_from', String(b.from).slice(0, 120));
    if (b.from_name !== undefined) setSetting('mail_smtp_from_name', String(b.from_name).slice(0, 60));
    if (b.secure !== undefined) setSetting('mail_smtp_secure', b.secure ? '1' : '0');
    if (b.pass) { setSetting('mail_smtp_pass_enc', mailer.encryptSecret(String(b.pass))); setSetting('mail_smtp_pass', ''); }
    if (b.provider !== undefined && ['smtp','resend'].includes(b.provider)) setSetting('mail_provider', b.provider);
    if (b.resend_key) setSetting('mail_resend_key_enc', mailer.encryptSecret(String(b.resend_key)));
    if (b.resend_from !== undefined) setSetting('mail_resend_from', String(b.resend_from).slice(0,120));
    if (b.monthly_cap !== undefined) setSetting('mail_monthly_cap', String(Math.max(0,Math.min(100000,Number(b.monthly_cap)||0))));
    if (b.template_subject !== undefined) setSetting('mail_template_subject', String(b.template_subject).slice(0,120));
    if (b.template_body !== undefined) { setSetting('mail_template_body', String(b.template_body).slice(0,4000)); setSetting('mail_template_v164','1'); }
    if (b.template_html !== undefined) setSetting('mail_template_html', String(b.template_html).slice(0,30000));
    if (b.sender_name !== undefined) { setSetting('mail_sender_name', String(b.sender_name).slice(0,60)); setSetting('mail_smtp_from_name', String(b.sender_name).slice(0,60)); }
    if (b.sender_avatar !== undefined) { const av=String(b.sender_avatar).trim().slice(0,500); if(!av||/^https:\/\//.test(av)) setSetting('mail_sender_avatar', av); }
    if (b.sender_avatar_data) { const d=String(b.sender_avatar_data); if(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(d)&&d.length<400000){setSetting('mail_sender_avatar_data',d);setSetting('mail_sender_avatar',(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')+'/api/account/mail-avatar?v='+Date.now());} }
    if (b.template_reset) { setSetting('mail_template_subject',''); setSetting('mail_template_body',''); setSetting('mail_template_html',''); setSetting('mail_template_v164',''); }
    const numKeys={email_login_enabled:null,email_auto_register:null,email_code_ttl_min:[1,60],email_rate_email_sec:[0,3600],email_rate_email_hour:[1,100],email_rate_email_day:[1,200],email_rate_ip_day:[1,500],email_code_max_attempts:[1,20]};
    for(const k of Object.keys(numKeys)){if(b[k]===undefined)continue;
      if(numKeys[k]===null)setSetting(k,b[k]?'1':'0');
      else setSetting(k,String(Math.max(numKeys[k][0],Math.min(numKeys[k][1],Number(b[k])||0))));}
    sec24.audit(req.admin.id, 'mail_config', '邮件配置更新 provider=' + mailer.provider());
    res.json({ ok: true, configured: mailer.configured() });
  });
  adminRouter.post('/template-preview',(req,res)=>{const b=req.body||{};const vars={code:'123456',minutes:emailAuthCfg().ttlMin,label:'邮箱登录',site:'小聊 XiaoChat',username:String(b.username||'用户').slice(0,40),sender:String(b.sender_name||mailTpl.senderName()).slice(0,60),avatar:String(b.sender_avatar||mailTpl.avatarUrl()).slice(0,500)};
    res.json({ok:true,subject:mailTpl.render(b.template_subject||mailTpl.templates().subject,vars),text:mailTpl.render(b.template_body||mailTpl.templates().text,vars),html:mailTpl.render(b.template_html||mailTpl.templates().html,vars,true)});});
  adminRouter.post('/retry', ah17(async (req, res) => {
    const r = await mailer.retryPending();
    sec24.audit(req.admin.id, 'mail_retry', JSON.stringify(r));
    res.json({ ok: true, ...r });
  }));
  /* (35·C) 发送测试邮件：真实走当前 SMTP 配置发送，结果如实回报（失败回服务商原始错误摘要） */
  adminRouter.post('/test', ah17(async (req, res) => {
    const cfg = mailer.smtpConfig();
    if (!mailer.configured()) return res.json({ ok: false, sent: false, error: '邮件服务未完整配置（Resend 需 API Key+发件人；SMTP 需主机/账号/授权码），请先填写并保存' });
    let to = String((req.body || {}).to || '').trim();
    if (!to) { const au = db.prepare('SELECT email FROM users WHERE id=?').get(req.admin.id); to = au && au.email ? au.email : ''; }
    if (!to || !EMAIL_RE.test(to)) return res.json({ ok: false, sent: false, error: '没有可用的收件邮箱：请填写收件人，或先给管理员账号绑定邮箱' });
    try {
      const built=mailTpl.buildCodeMail({code:'123456',minutes:emailAuthCfg().ttlMin,label:'邮箱登录（测试）',username:'站长'}); const r = await mailer.sendDirect({ to, subject: '【测试】'+built.subject, body: built.text+'\n\n（这是后台测试邮件，验证码123456不可用于登录）', html: built.html });
      try{db.prepare("INSERT INTO mail_queue(to_email,subject,body,kind,status,created_at,sent_at) VALUES (?,?,?,?, 'sent',?,?)").run(to,'小聊邮件服务测试','','test',Date.now(),Date.now());}catch{}
      sec24.audit(req.admin.id, 'mail_test', 'to=' + to + ' sent=' + (r && r.sent !== false));
      if (r && r.sent === false) return res.json({ ok: false, sent: false, to, error: String(r.error || '发送失败').slice(0, 300) });
      return res.json({ ok: true, sent: true, to });
    } catch (e) {
      return res.json({ ok: false, sent: false, to, error: String((e && e.message) || e).slice(0, 300) });
    }
  }));
  adminRouter.post('/domains', (req, res) => {
    const b = req.body || {};
    let list = [...disposableDomains()];
    const d = String(b.domain || '').toLowerCase().trim();
    if (!d) return res.status(400).json({ msg: '域名不能为空' });
    if (b.remove) list = list.filter(x => x !== d);
    else if (!list.includes(d)) list.push(d);
    setSetting('mail_disposable_domains', list.join(','));
    sec24.audit(req.admin.id, 'mail_domains', (b.remove ? 'remove ' : 'add ') + d);
    res.json({ ok: true, disposable_domains: list });
  });
  adminRouter.post('/force-logout', (req, res) => {
    const uid = Number((req.body||{}).uid||0);
    const u = uid && db.prepare('SELECT id,account FROM users WHERE id=?').get(uid);
    if (!u) return res.status(400).json({ msg: '用户不存在' });
    db.prepare('UPDATE users SET token_version=COALESCE(token_version,0)+1 WHERE id=?').run(uid);
    try { require('../utils/tokens').revokeAllRefresh(uid); } catch {}
    sec24.audit(req.admin.id, 'mail_force_logout', 'uid=' + uid);
    res.json({ ok: true, msg: '已强制下线用户 #' + uid + ' 全部设备' });
  });
  adminRouter.get('/logs', (req, res) => {
    const type = String(req.query.type || '');
    const rows = type
      ? db.prepare('SELECT * FROM email_operation_log WHERE operate_type=? ORDER BY id DESC LIMIT 200').all(type)
      : db.prepare('SELECT * FROM email_operation_log ORDER BY id DESC LIMIT 200').all();
    rows.forEach(r => { r.email_masked = maskEmail(r.email); r.op_type = r.operate_type; r.detail = r.status; delete r.email; });
    res.json(rows);
  });
  adminRouter.get('/export', (req, res) => {
    const type = String(req.query.type || '');
    const rows = type
      ? db.prepare('SELECT * FROM email_operation_log WHERE operate_type=? ORDER BY id DESC LIMIT 1000').all(type)
      : db.prepare('SELECT * FROM email_operation_log ORDER BY id DESC LIMIT 1000').all();
    const csv = 'id,uid,op_type,email_masked,detail,ip,created_at\n' + rows.map(r => [r.id, r.uid, r.operate_type, maskEmail(r.email), JSON.stringify(r.status || ''), r.ip || '', new Date(r.created_at).toISOString()].join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="email-operation-log.csv"');
    res.send('﻿' + csv);
    sec24.audit(req.admin.id, 'mail_log_export', type || 'all');
  });
}
module.exports.adminRouter = adminRouter;
