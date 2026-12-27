/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.163 邮箱验证码登录 + 邮箱密码（复用现有用户/refresh HttpOnly cookie 会话） */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const mailer = require('../utils/mailer');
const emailMod = require('./email');
const router = express.Router();
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) res.status(500).json({ code: 500, msg: '服务器内部错误' });
});
const norm = e => String(e || '').trim().toLowerCase();
const GENERIC_SEND = '如果信息正确，验证码已发送，请检查收件箱（也留意垃圾箱）';
const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345', 'iloveyou', '00000000'];
function pwOk(p) { return typeof p === 'string' && p.length >= 8 && p.length <= 64 && /[A-Za-z]/.test(p) && /\d/.test(p) && !WEAK.includes(p.toLowerCase()); }
function publicUser(u) {
  return { id: u.id, account: u.account, custom_id: u.custom_id || '', username: u.username, avatar: u.avatar || '',
    signature: u.signature || '', role: u.role, created_at: u.created_at,
    email: u.email ? emailMod.maskEmail(u.email) : '', email_verified: !!u.email_verified,
    vip: !!(u.vip_until && u.vip_until > Date.now() && (u.vip_level || 0) >= 1),
    svip: !!(u.vip_until && u.vip_until > Date.now() && (u.vip_level || 0) >= 2) };
}
function finishLogin(req, res, user, via) {
  if (user.status === 'banned' && user.banned_until && user.banned_until <= Date.now()) {
    db.prepare("UPDATE users SET status='active', banned_until=0 WHERE id=?").run(user.id); user.status = 'active';
  }
  if (user.status === 'banned') return res.status(403).json({ msg: '账号已被封禁' + (user.banned_reason ? '：' + user.banned_reason : '') });
  if (user.status !== 'active') return res.status(403).json({ msg: '账号已注销或不可用' });
  try { db.prepare('INSERT INTO login_logs(user_id, ip, ua, created_at) VALUES (?,?,?,?)')
    .run(user.id, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120), Date.now()); } catch {}
  try { db.prepare('UPDATE users SET last_login_at=?,login_count=COALESCE(login_count,0)+1,first_seen_at=COALESCE(first_seen_at,?) WHERE id=?')
    .run(Date.now(), Date.now(), user.id); require('./site-stats').touchActivity(user.id, Date.now()); } catch {}
  try { require('./ops3').recordDevice(user.id, req, req.body || {}); } catch {}
  const T = require('../utils/tokens');
  const row = db.prepare('SELECT id, token_version FROM users WHERE id=?').get(user.id);
  const pair = T.issuePair(row);
  /* 设备信息记到 refresh 行（设备管理页用） */
  try {
    db.exec('ALTER TABLE refresh_tokens ADD COLUMN ua TEXT'); } catch {}
  try { db.exec('ALTER TABLE refresh_tokens ADD COLUMN ip TEXT'); } catch {}
  try {
    const hash = crypto.createHash('sha256').update(String(pair.refreshToken)).digest('hex');
    db.prepare('UPDATE refresh_tokens SET ua=?, ip=? WHERE token_hash=?')
      .run(String(req.headers['user-agent'] || '').slice(0, 160), req.ip || '', hash);
  } catch {}
  T.setUserRefreshCookie(req, res, pair.refreshToken);
  anomalyNotify(req,user); emailMod.logOp(user.id, 'login_' + via, user.email || '', req, 'ok');
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  return res.json({ ok: true, token: pair.token, refreshToken: T.bodyRefreshToken(req, pair.refreshToken), user: publicUser(fresh) });
}
async function createEmailUser(req, em, password, username, accountIn) {
  /* 5.0.166 验证码注册/自动注册：账号=随机数字小聊号(≤6位)，唯一不重复，后续可改 */
  const account = require('../utils/chat-id166').genNumericId(db);
  const hash = await require('../utils/crypto1279').hashPassword(password);
  const name = require('../utils/validate').cleanText(username, 30) || em.split('@')[0].slice(0, 30) || account;
  let uid;
  try {
    uid = require('../utils/validate').withTxn(db, () => {
      if (db.prepare('SELECT id FROM users WHERE email=?').get(em)) throw Object.assign(new Error('email_used'), { code: 'EMAIL_USED' });
      const info = db.prepare('INSERT INTO users (account, custom_id, username, password_hash, email, email_verified, created_at, last_active_at, ai_enabled, ai_grant, ai_profile_optin, ai_pay_on) VALUES (?,?,?,?,?,1,?,?,1,1,1,0)' /* 5.0.168 AI默认开，代付默认关 */)
        .run(account, account, name, hash, em, Date.now(), Date.now());
      return Number(info.lastInsertRowid);
    });
  } catch (e) {
    if (e && e.code === 'EMAIL_USED') throw Object.assign(new Error('该邮箱已被其他账号绑定'), { status: 400 });
    throw e;
  }
  try { db.prepare('INSERT INTO friend_groups (user_id, name, created_at) VALUES (?,?,?)').run(uid, '我的好友', Date.now()); } catch {}
  try { if (require('./fix1277').welcomeGrantAllowed(req)) require('./wallet').credit(uid, 100000, 'welcome_grant', 0, 'welcome', '新人礼包：钱包初始余额 ¥1000'); } catch {}
  try {
    const w = db.prepare("SELECT value FROM site_settings WHERE key='welcome_msg'").get();
    db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,?,?,?)')
      .run(uid, 'text', (w && w.value) || '欢迎来到小聊 🎉 先去设置里完善资料，再加几个好友聊起来吧！', Date.now());
  } catch {}
  try { require('./ops3').recordRegisterSource(uid, req); require('./ops3').recordDevice(uid, req, req.body || {}); } catch {}
  return db.prepare('SELECT * FROM users WHERE id=?').get(uid);
}

/* 5.0.165 安全：登录异常提醒（新IP）+ 绑定奖励 + 安全评分 */
function anomalyNotify(req,user){try{const prev=db.prepare('SELECT ip FROM login_logs WHERE user_id=? AND ip!=? ORDER BY id DESC LIMIT 1').get(user.id,req.ip||'');const seen=db.prepare('SELECT id FROM login_logs WHERE user_id=? AND ip=?').get(user.id,req.ip||'');if(prev&&!seen&&user.email)emailMod.notifyUser(user.id,'登录异常提醒','你的小聊账号刚刚在新网络登录（IP '+(req.ip||'未知')+'）。如非本人操作请立刻改密并下线其他设备。',true).catch(()=>{});}catch{}}
function bindReward(uid){try{db.exec('CREATE TABLE IF NOT EXISTS email_rewards(user_id INTEGER PRIMARY KEY,amount INTEGER,created_at INTEGER)');if(!db.prepare('SELECT user_id FROM email_rewards WHERE user_id=?').get(uid)){db.prepare('INSERT INTO email_rewards VALUES (?,?,?)').run(uid,500,Date.now());require('./wallet').credit(uid,500,'email_bind_reward',0,'email','绑定邮箱奖励 ¥5');return 500;}}catch{}return 0;}
/* 发码：login/reset 统一提示不泄露是否注册；未配置邮件服务如实提示且不发码 */
async function sendCode(req, res, purposeIn) {
  const cfg = emailMod.emailAuthCfg();
  if (!cfg.enabled) return res.status(403).json({ msg: '邮箱验证码登录已关闭，请用账号密码登录' });
  const em = norm((req.body || {}).email);
  const purpose = ['login', 'register', 'reset', 'bind', 'change'].includes(purposeIn || (req.body || {}).purpose)
    ? (purposeIn || (req.body || {}).purpose) : 'login';
  if (!emailMod.EMAIL_RE.test(em) || em.length > 254) return res.status(400).json({ msg: '邮箱格式不正确' });
  if (!mailer.configured()) {
    emailMod.logOp(0, 'send_code_' + purpose, em, req, 'mail_not_configured');
    return res.status(503).json({ ok: false, sent: false, configured: false, msg: '邮件服务未配置，暂时无法发送验证码，请用账号密码登录或联系站长在后台「邮箱管理」配置 Resend/SMTP' });
  }
  const owner = db.prepare('SELECT id, status FROM users WHERE email=? AND email_verified=1').get(em);
  let shouldSend = true, uid = owner ? owner.id : 0;
  if (emailMod.disposableDomains().has(em.split('@')[1])) shouldSend = false;
  if (purpose === 'login' && !owner && !cfg.autoRegister) shouldSend = false;
  if (purpose === 'register' && owner) shouldSend = false;
  if (purpose === 'reset' && !owner) shouldSend = false;
  if (owner && owner.status !== 'active' && !(owner.status === 'banned' && owner.banned_until && owner.banned_until <= Date.now())) {
    if (purpose === 'login' || purpose === 'reset') shouldSend = false;
  }
  if (purpose === 'bind' || purpose === 'change') {
    /* 需登录的发码走原 /api/account/email/send-code 的校验口径，这里要求带 token */
    return res.status(400).json({ msg: '绑定/换绑发码请在登录后于设置中操作' });
  }
  const rate = emailMod.sendRateOk(em, uid, req.ip);
  if (!rate.ok) { emailMod.logOp(uid, 'send_code_' + purpose, em, req, 'rate_limited'); return res.status(429).json({ msg: rate.msg, retry_after: rate.retry_after }); }
  if (shouldSend) {
    const r = await emailMod.issueCode(em, purpose, uid, req);
    emailMod.logOp(uid, 'send_code_' + purpose, em, req, r.mail.sent ? 'sent' : 'queued');
    if (!r.mail.sent) return res.status(400).json({ ok: false, sent: false, msg: '验证码发送失败，请检查邮箱地址后重试' });
  } else {
    emailMod.logOp(uid, 'send_code_' + purpose, em, req, 'suppressed_uniform');
  }
  return res.json({ ok: true, sent: true, msg: GENERIC_SEND, expires_in: cfg.ttlMin * 60, cooldown: cfg.perEmailSec });
}
router.post('/email/send-code', ah((req, res) => sendCode(req, res)));
router.post('/password/reset-request', ah((req, res) => sendCode(req, res, 'reset')));

async function loginCode(req, res) {
  const cfg = emailMod.emailAuthCfg();
  if (!cfg.enabled) return res.status(403).json({ msg: '邮箱验证码登录已关闭，请用账号密码登录' });
  const em = norm((req.body || {}).email);
  const code = String((req.body || {}).code || '').trim();
  if (!emailMod.EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确' });
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ msg: '请输入 6 位验证码' });
  if (!emailMod.consumeCode(em, code, 'login')) {
    emailMod.logOp(0, 'login_code', em, req, 'bad_code');
    return res.status(400).json({ msg: '验证码不正确、已过期或已使用，请重新获取' });
  }
  let user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(em);
  let isNew = false;
  if (!user) {
    if (!cfg.autoRegister) return res.status(400).json({ msg: '该邮箱尚未注册，请先注册' });
    const regOpen = db.prepare("SELECT value FROM site_settings WHERE key='register_open'").get();
    if (regOpen && regOpen.value === '0') return res.status(403).json({ msg: '站点已关闭注册' });
    const bannedIp = db.prepare('SELECT id FROM banned_ips WHERE ip=?').get(req.ip);
    if (bannedIp) return res.status(403).json({ msg: '该 IP 已被封禁' });
    const randomPw = crypto.randomBytes(18).toString('base64url') + 'A1';
    try { user = await createEmailUser(req, em, randomPw, (req.body || {}).username, ''); isNew = true; }
    catch (e) { return res.status(e.status || 500).json({ msg: e.message || '注册失败，请重试' }); }
    emailMod.logOp(user.id, 'register_email_code', em, req, 'ok');
  }
  const out = finishLogin(req, res, user, 'code');
  return out;
}
router.post('/email/login-code', ah(loginCode));
router.post('/email/verify-code', ah(loginCode));

router.post('/email/register', ah(async (req, res) => {
  const em = norm((req.body || {}).email);
  const code = String((req.body || {}).code || (req.body || {}).emailCode || '').trim();
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  if (!emailMod.EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确' });
  if (emailMod.disposableDomains().has(em.split('@')[1])) return res.status(400).json({ msg: '不支持临时/一次性邮箱，请使用常用邮箱' });
  if (!pwOk(password)) return res.status(400).json({ msg: '密码至少 8 位、需含字母和数字，且不能用常见弱密码' });
  if (db.prepare('SELECT id FROM users WHERE email=?').get(em)) return res.status(400).json({ msg: '该邮箱已被其他账号绑定' });
  /* 先验 register 码，验不过再试 login 码（前端统一发 login 码时也能注册） */
  if (!emailMod.consumeCode(em, code, 'register') && !emailMod.consumeCode(em, code, 'login'))
    return res.status(400).json({ msg: '邮箱验证码不正确或已过期' });
  let user;
  try { user = await createEmailUser(req, em, password, (req.body || {}).username, (req.body || {}).account); }
  catch (e) { return res.status(e.status || 500).json({ msg: e.message || '注册失败，请重试' }); }
  emailMod.logOp(user.id, 'register', em, req, 'ok'); bindReward(user.id);
  return finishLogin(req, res, user, 'register');
}));

router.post('/email/login', ah(async (req, res) => {
  const em = norm((req.body || {}).email || (req.body || {}).account);
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  if (!emailMod.EMAIL_RE.test(em) || password.length > 128) return res.status(401).json({ msg: '邮箱或密码错误' });
  const user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(em);
  const hash = user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid12';
  let ok = false;
  try { ok = await require('../utils/crypto1279').verifyPassword(password || '', hash); } catch {}
  if (!user || !ok) { emailMod.logOp(user ? user.id : 0, 'login_password', em, req, 'fail'); return res.status(401).json({ msg: '邮箱或密码错误' }); }
  return finishLogin(req, res, user, 'password');
}));

router.post('/password/reset', ah(async (req, res) => {
  const em = norm((req.body || {}).email);
  const code = String((req.body || {}).code || '').trim();
  const np = typeof (req.body || {}).newPassword === 'string' ? req.body.newPassword
    : (typeof (req.body || {}).password === 'string' ? req.body.password : '');
  if (!pwOk(np)) return res.status(400).json({ msg: '新密码至少 8 位、需含字母和数字，且不能用常见弱密码' });
  const owner = db.prepare('SELECT id, status FROM users WHERE email=? AND email_verified=1').get(em);
  if (!owner || !emailMod.consumeCode(em, code, 'reset'))
    return res.status(400).json({ msg: '验证码不正确、已过期或已使用，请重新获取' });
  if (owner.status === 'banned') return res.status(403).json({ msg: '账号已被封禁，禁止重置' });
  const hash = await require('../utils/crypto1279').hashPassword(np);
  db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(hash, owner.id);
  try { require('../utils/tokens').revokeAllRefresh(owner.id); } catch {}
  emailMod.logOp(owner.id, 'reset', em, req, 'ok');
  emailMod.notifyUser(owner.id, '密码已重置', '你的小聊账号密码刚刚通过邮箱验证完成重置，所有设备上的旧登录已失效。如非本人操作请立刻联系站长。', true).catch(() => {});
  return res.json({ ok: true, msg: '密码已重置，请用新密码重新登录（旧设备登录已全部失效）' });
}));

/* 换绑：request 发码到新邮箱（登录态），confirm 验登录密码+新邮箱码 */
router.post('/email/change-request', auth, ah(async (req, res) => {
  const em = norm((req.body || {}).email);
  if (!emailMod.EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确' });
  if (emailMod.disposableDomains().has(em.split('@')[1])) return res.status(400).json({ msg: '该邮箱为一次性临时邮箱，禁止绑定' });
  const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1 AND id!=?').get(em, req.userId);
  if (owner) return res.status(400).json({ msg: '该邮箱已被其他账号绑定' });
  if (!mailer.configured()) return res.status(503).json({ ok: false, sent: false, configured: false, msg: '邮件服务未配置，暂时无法发送验证码，请联系站长配置 Resend/SMTP' });
  const rate = emailMod.sendRateOk(em, req.userId, req.ip);
  if (!rate.ok) return res.status(429).json({ msg: rate.msg, retry_after: rate.retry_after });
  const me = db.prepare('SELECT email FROM users WHERE id=?').get(req.userId);
  const purpose = me && me.email ? 'change' : 'bind';
  const r = await emailMod.issueCode(em, purpose, req.userId, req);
  emailMod.logOp(req.userId, 'send_code_' + purpose, em, req, r.mail.sent ? 'sent' : 'queued');
  if (!r.mail.sent) return res.status(400).json({ ok: false, sent: false, msg: '验证码发送失败，请稍后再试' });
  return res.json({ ok: true, sent: true, purpose, msg: '验证码已发送，请检查收件箱（也留意垃圾箱）', cooldown: emailMod.emailAuthCfg().perEmailSec });
}));
router.post('/email/change-confirm', auth, ah(async (req, res) => {
  const { password, email, code, oldCode } = req.body || {};
  const em = norm(email);
  const me = db.prepare('SELECT email, password_hash, status FROM users WHERE id=?').get(req.userId);
  if (me.status === 'banned') return res.status(403).json({ msg: '账号已被封禁' });
  if (!await require('../utils/crypto1279').verifyPassword(String(password || ''), me.password_hash))
    return res.status(400).json({ msg: '登录密码不正确', code: 'BAD_PW' });
  if (!emailMod.EMAIL_RE.test(em)) return res.status(400).json({ msg: '邮箱格式不正确' });
  const owner = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1 AND id!=?').get(em, req.userId);
  if (owner) return res.status(400).json({ msg: '该邮箱已被其他账号绑定' });
  const purpose = me.email ? 'change' : 'bind';
  if (me.email && oldCode && !emailMod.consumeCode(me.email, String(oldCode), 'change_old')) return res.status(400).json({msg:'旧邮箱验证码不正确或已过期'});
  if (!emailMod.consumeCode(em, String(code || ''), purpose))
    return res.status(400).json({ msg: '验证码不正确或已过期' });
  const old = me.email;
  db.prepare('UPDATE users SET email=?, email_verified=1 WHERE id=?').run(em, req.userId);
  emailMod.logOp(req.userId, purpose, em, req, 'ok'); const reward=bindReward(req.userId);
  if (old) mailer.queueMail(old, '绑定邮箱已更换', '你的小聊账号绑定邮箱已更换为 ' + emailMod.maskEmail(em) + '。如非本人操作请尽快联系站长。', 'notice').catch(() => {});
  emailMod.notifyUser(req.userId, '绑定邮箱更换成功', '你的小聊账号绑定邮箱已更换为此邮箱。如非本人操作请尽快登录处理。').catch(() => {});
  return res.json({ ok: true, email: emailMod.maskEmail(em), verified: true, reward });
}));

/* 设备管理：refresh 令牌族列表 + 吊销单台/其他全部 */
router.get('/email/devices', auth, (req, res) => {
  try { db.exec('ALTER TABLE refresh_tokens ADD COLUMN ua TEXT'); } catch {}
  try { db.exec('ALTER TABLE refresh_tokens ADD COLUMN ip TEXT'); } catch {}
  const rows = db.prepare(`SELECT family_id, MAX(created_at) created_at, MAX(expires_at) expires_at,
      MAX(ua) ua, MAX(ip) ip, MAX(revoked) revoked
    FROM refresh_tokens WHERE user_id=? GROUP BY family_id ORDER BY created_at DESC LIMIT 30`).all(req.userId);
  const curRaw = require('../utils/tokens').cookieValue(req, 'xc_refresh');
  let curFamily = '';
  if (curRaw) {
    const h = crypto.createHash('sha256').update(String(curRaw)).digest('hex');
    const r = db.prepare('SELECT family_id FROM refresh_tokens WHERE token_hash=?').get(h);
    if (r) curFamily = r.family_id;
  }
  const logs = db.prepare('SELECT ip, ua, created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId);
  res.json({ ok: true, devices: rows.map(r => ({ ...r, device_name: r.device_name&&r.device_name!=='未知设备'?r.device_name:((r.ua||r.user_agent||'').includes('Android')?'Android 手机':(r.ua||r.user_agent||'').includes('iPhone')?'iPhone':(r.ua||r.user_agent||'').includes('Windows')?'Windows 电脑':(r.ua||r.user_agent||'').includes('Mac')?'Mac 电脑':'网页浏览器'), current: r.family_id === curFamily })), login_logs: logs });
});
router.post('/email/devices/revoke', auth, (req, res) => {
  const fam = String((req.body || {}).family_id || '');
  if ((req.body || {}).others) {
    const curRaw = require('../utils/tokens').cookieValue(req, 'xc_refresh');
    let curFamily = '';
    if (curRaw) {
      const h = crypto.createHash('sha256').update(String(curRaw)).digest('hex');
      const r = db.prepare('SELECT family_id FROM refresh_tokens WHERE token_hash=?').get(h);
      if (r) curFamily = r.family_id;
    }
    db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE user_id=? AND family_id!=?').run(req.userId, curFamily);
    return res.json({ ok: true, msg: '其他设备已全部下线' });
  }
  if (!fam) return res.status(400).json({ msg: '参数错误' });
  const r = db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE user_id=? AND family_id=?').run(req.userId, fam);
  return res.json({ ok: true, revoked: r.changes, msg: '该设备已下线' });
});


/* 5.0.165 滑块人机门：服务端签发目标，拖到附近得短时令牌 */
const HUMAN_SECRET=crypto.randomBytes(32);
router.get('/email/human-challenge',(req,res)=>{const target=55+Math.floor(Math.random()*35);const exp=Date.now()+180000;const sig=crypto.createHmac('sha256',HUMAN_SECRET).update(target+'.'+exp).digest('hex').slice(0,24);res.json({ok:true,target,exp,sig});});
router.post('/email/human-verify',(req,res)=>{const{target,exp,sig,value}=req.body||{};const good=crypto.createHmac('sha256',HUMAN_SECRET).update(target+'.'+exp).digest('hex').slice(0,24);if(sig!==good||Date.now()>exp||Math.abs(Number(value)-Number(target))>6)return res.status(400).json({msg:'滑块验证未通过，请拖到标记位置'});const tExp=Date.now()+300000;const token=Buffer.from(tExp+'.'+crypto.createHmac('sha256',HUMAN_SECRET).update('ok.'+tExp).digest('hex').slice(0,24)).toString('base64url');res.json({ok:true,human_token:token});});
/* 换绑双验证：给旧邮箱发码 */
router.post('/email/change-old-request',auth,ah(async(req,res)=>{const me=db.prepare('SELECT email FROM users WHERE id=?').get(req.userId);if(!me||!me.email)return res.status(400).json({msg:'尚未绑定邮箱'});if(!mailer.configured())return res.status(503).json({msg:'邮件服务未配置'});const rate=emailMod.sendRateOk(me.email,req.userId,req.ip);if(!rate.ok)return res.status(429).json({msg:rate.msg});const r=await emailMod.issueCode(me.email,'change_old',req.userId,req);if(!r.mail.sent)return res.status(400).json({msg:'发送失败'});res.json({ok:true,msg:'旧邮箱验证码已发送'});}));
/* 敏感操作邮箱确认：改密/提现/注销 */
router.post('/email/sensitive-request',auth,ah(async(req,res)=>{const action=['change_password','withdraw','delete_account'].includes((req.body||{}).action)?req.body.action:'change_password';const me=db.prepare('SELECT email FROM users WHERE id=?').get(req.userId);if(!me||!me.email)return res.status(400).json({msg:'请先绑定邮箱'});if(!mailer.configured())return res.status(503).json({msg:'邮件服务未配置'});const r=await emailMod.issueCode(me.email,'sensitive_'+action,req.userId,req);if(!r.mail.sent)return res.status(400).json({msg:'发送失败'});res.json({ok:true,action,msg:'确认验证码已发送到绑定邮箱'});}));
router.post('/email/sensitive-verify',auth,(req,res)=>{const action=['change_password','withdraw','delete_account'].includes((req.body||{}).action)?req.body.action:'change_password';const me=db.prepare('SELECT email FROM users WHERE id=?').get(req.userId);if(!me||!me.email||!emailMod.consumeCode(me.email,String((req.body||{}).code||''),'sensitive_'+action))return res.status(400).json({msg:'验证码不正确或已过期'});emailMod.logOp(req.userId,'sensitive_'+action,me.email,req,'ok');res.json({ok:true,action,verified:true,msg:'邮箱确认通过，可继续操作'});});
/* 安全评分 */
router.get('/email/security-score',auth,(req,res)=>{const u=db.prepare('SELECT email,email_verified,avatar,signature,created_at FROM users WHERE id=?').get(req.userId)||{};let score=20;const items=[];const add=(ok,pts,label)=>{if(ok)score+=pts;items.push({ok:!!ok,pts,label});};add(u.email&&u.email_verified,30,'已绑定并验证邮箱');add(u.avatar,10,'已设置头像');add(u.signature,5,'已设置签名');let dev=0;try{dev=db.prepare('SELECT COUNT(DISTINCT family_id) c FROM refresh_tokens WHERE user_id=? AND revoked=0').get(req.userId).c;}catch{}add(dev<=3,15,'登录设备不超过3台（当前'+dev+'台）');add(Date.now()-(u.created_at||Date.now())>86400000,10,'账号使用超过1天');add(true,10,'验证码限流与锁定已开启');res.json({ok:true,score:Math.min(100,score),items,devices:dev});});
/* 一次性链接登录（可选，15分钟单次） */
router.post('/email/magic-request',ah(async(req,res)=>{const em=norm((req.body||{}).email);if(!emailMod.EMAIL_RE.test(em))return res.status(400).json({msg:'邮箱格式不正确'});if(!mailer.configured())return res.status(503).json({msg:'邮件服务未配置'});const owner=db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1').get(em);if(owner){db.exec('CREATE TABLE IF NOT EXISTS email_magic(token_hash TEXT PRIMARY KEY,user_id INTEGER,exp INTEGER,used INTEGER)');const raw=crypto.randomBytes(32).toString('base64url');db.prepare('INSERT INTO email_magic VALUES (?,?,?,0)').run(crypto.createHash('sha256').update(raw).digest('hex'),owner.id,Date.now()+900000);const link=(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')+'/?magic='+raw;await mailer.queueMail(em,'【小聊】一次性登录链接','点击登录（15分钟内有效，只能用一次）：'+link+'\n如非本人操作请忽略。','notice');}res.json({ok:true,msg:GENERIC_SEND});}));
router.post('/email/magic-login',ah(async(req,res)=>{const raw=String((req.body||{}).token||'');try{db.exec('CREATE TABLE IF NOT EXISTS email_magic(token_hash TEXT PRIMARY KEY,user_id INTEGER,exp INTEGER,used INTEGER)');}catch{}const h=crypto.createHash('sha256').update(raw).digest('hex');const row=db.prepare('SELECT * FROM email_magic WHERE token_hash=? AND used=0 AND exp>?').get(h,Date.now());if(!row)return res.status(400).json({msg:'链接无效、已过期或已使用'});db.prepare('UPDATE email_magic SET used=1 WHERE token_hash=?').run(h);const user=db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);if(!user)return res.status(400).json({msg:'账号不存在'});return finishLogin(req,res,user,'magic');}));


router.post('/email/autofill',(req,res)=>{const raw=String((req.body||{}).token||'');try{db.exec('CREATE TABLE IF NOT EXISTS email_autofill(token_hash TEXT PRIMARY KEY,email TEXT,purpose TEXT,code_enc TEXT,exp INTEGER,used INTEGER)');}catch{}const h=crypto.createHash('sha256').update(raw).digest('hex');const row=db.prepare('SELECT * FROM email_autofill WHERE token_hash=? AND used=0 AND exp>?').get(h,Date.now());if(!row)return res.status(400).json({msg:'自动填码链接无效或已过期'});db.prepare('UPDATE email_autofill SET used=1 WHERE token_hash=?').run(h);try{const[iv,tag,enc]=row.code_enc.split('.');const key=crypto.createHash('sha256').update('xc165:'+String(process.env.JWT_SECRET||'')).digest();const d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));d.setAuthTag(Buffer.from(tag,'base64url'));const code=Buffer.concat([d.update(Buffer.from(enc,'base64url')),d.final()]).toString();res.json({ok:true,email:row.email,purpose:row.purpose,code});}catch{res.status(400).json({msg:'自动填码失败'});}});

/* 公开配置（登录页决定是否显示邮箱入口，不泄露密钥） */
router.get('/email/config', (req, res) => {
  const cfg = emailMod.emailAuthCfg();
  res.json({ ok: true, enabled: cfg.enabled, auto_register: cfg.autoRegister, mail_configured: mailer.configured(),
    provider: mailer.provider(), code_ttl_min: cfg.ttlMin, cooldown: cfg.perEmailSec });
});

module.exports = router;
