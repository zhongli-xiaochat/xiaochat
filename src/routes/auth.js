/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { isOnline } = require('../utils/online');
const router = express.Router();
const V = require('../utils/validate'); // (v1.16.0·①) 边界校验

function userLevel(uid) {
  const c = db.prepare(`SELECT
    (SELECT COUNT(*) FROM messages WHERE from_id=?) +
    (SELECT COUNT(*) FROM messages_group WHERE from_id=?) +
    (SELECT COUNT(*) FROM moments WHERE user_id=?) * 5 +
    (SELECT COUNT(*) FROM checkins WHERE user_id=?) * 3 AS pts`).get(uid, uid, uid, uid);
  return Math.min(50, Math.floor((c ? c.pts : 0) / 50) + 1);
}
const publicUser = u => u && ({
  id: u.id, account: u.account, custom_id: u.custom_id || '', username: u.username, avatar: u.avatar,
  signature: u.signature, gender: u.gender, birthday: u.birthday, location: u.location,
  interests: u.interests || '', age: u.age || 0,
  presence: u.presence, presence_text: u.presence_text, role: u.role, created_at: u.created_at,
  vip: !!(u.vip_until && u.vip_until > Date.now() && (u.vip_level || 0) >= 1),
  svip: !!(u.vip_until && u.vip_until > Date.now() && (u.vip_level || 0) >= 2),
  vip_level: (u.vip_until && u.vip_until > Date.now()) ? (u.vip_level || 0) : 0,
  add_friend_mode: u.add_friend_mode || 'any', stranger_msg: u.stranger_msg === undefined ? 1 : u.stranger_msg,
  dm_scope: require('../utils/dm-privacy').normalizeScope(u.dm_scope), who_can_dm: require('../utils/dm-privacy').normalizeScope(u.dm_scope),
  pinned_moment: u.pinned_moment || 0,
  cover: u.cover || '', name_color: u.name_color || '', live_video: u.live_video || '',
  presence_mode: u.presence_mode || 'online', net_status: u.net_status || '', mood: u.mood || '',
  growth_value: u.growth_value || 0,
  growth: (() => { try { const g = require('../utils/growth'); const lv = g.levelFromGrowth(u.growth_value || 0); return { ...lv, icons: g.iconsOf(lv) }; } catch { return null; } })(),
  eq_frame: u.eq_frame || '', eq_title: u.eq_title || '', eq_badge: u.eq_badge || '', eq_car: u.eq_car || '', eq_entrance: u.eq_entrance || '',
  /* 个性装扮商城装备（对方可见：气泡/挂件/名片/字体等），随用户信息接口下发 */
  dressup: (() => { try { return require('./dressup').equippedOf(u.id); } catch { return {}; } })(),
  badges: (() => { try { return require('./verify').myBadges(u.id); } catch { return []; } })(),
  vip_until: u.vip_until || 0,
  level: userLevel(u.id)
});

router.post('/register', async (req, res) => {
  const bannedIpR = db.prepare('SELECT id FROM banned_ips WHERE ip=?').get(req.ip);
  if (bannedIpR) return res.status(403).json({ msg: '该 IP 已被封禁' });
  /* v1.23.20 注册日阈值：IP每天10个/设备每天3个后强制人机验证（按天重置） */
  try {
    const sec24 = require('../utils/sec24');
    const st = process.env.XC_CAPTCHA_GATE === 'off' ? { required: false } : sec24.regCaptchaState(req); /* 测试旋钮同captchaGate，生产始终生效 */
    if (st.required && !require('./fix1278').consumeTicket(req, 'register') && !require('./fix1278').legacyProofOk(req)) {
      sec24.flagCaptcha(req.ip);
      return res.status(429).json({ msg: '这片网络今天注册的人较多，请先完成人机验证后重试', code: 'NEED_CAPTCHA', rate_scope: st.scope, need_captcha: true, captcha_purpose: 'register' });
    }
    req._regCaptchaUsed = st.required;
  } catch {}
  const regOpen = db.prepare("SELECT value FROM site_settings WHERE key='register_open'").get();
  if (regOpen && regOpen.value === '0') return res.status(403).json({ msg: '站点已关闭注册' });
  const { username } = req.body || {};
  // (v1.16.0·①) 密码必须是字符串：对象/数组/数字不进 bcrypt（String({})='[object Object]' 曾可当密码注册）
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  let account = require('../utils/account-norm').normAccount((req.body || {}).account); // v1.23.21 注册同规范化
  // (24) 邮箱注册：邮箱+验证码+密码，账号名可自填，留空自动生成
  const regEmail = String((req.body || {}).email || '').trim().toLowerCase();
  /* (v1.16.0·①) 先把账号/密码/昵称全部校验完，最后才消费邮箱验证码：
     旧顺序是先 consumeCode 再验账号密码，填错账号/弱密码就把验证码烧掉，
     用户只能等重新发码。邮箱占用也在消费前查、落库事务内再复查（防并发双绑）。 */
  if (regEmail) {
    const emailMod = require('./email');
    if (!emailMod.EMAIL_RE.test(regEmail) || regEmail.length > 254) return res.status(400).json({ msg: '邮箱格式不正确' });
    if (emailMod.disposableDomains().has(regEmail.split('@')[1])) return res.status(400).json({ msg: '不支持临时/一次性邮箱，请使用常用邮箱' });
    const used = db.prepare('SELECT id FROM users WHERE email=?').get(regEmail);
    if (used) return res.status(400).json({ msg: '该邮箱已被其他账号绑定' });
    if (!account) {
      const base = 'u' + Date.now().toString(36);
      account = base + Math.floor(Math.random() * 90 + 10);
    }
  }
  if (!account || !password) return res.status(400).json({ msg: '账号和密码必填（昵称可稍后在资料里改）' });
  if (!/^[A-Za-z0-9_]{3,20}$/.test(account)) return res.status(400).json({ msg: '账号需为 3-20 位字母、数字或下划线' });
  // 昵称清洗：去控制符/零宽/换行，全空白/零宽昵称回退账号名（旧版可注册出「看不见的名字」）
  const finalName = V.cleanText(username, 30) || account;
  // 密码策略：至少 8 位、含字母和数字、拒绝常见弱密码（防撞库/防破解）
  const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345', 'iloveyou', '00000000'];
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password) || WEAK.includes(password.toLowerCase())) {
    return res.status(400).json({ msg: '密码至少 8 位、需含字母和数字，且不能用常见弱密码' });
  }
  if (password.length > 64) return res.status(400).json({ msg: '密码最长 64 位' }); // (v1.15.2)
  const exist = db.prepare('SELECT id FROM users WHERE account = ? COLLATE NOCASE').get(account); // (v1.15.2) 防大小写仿冒
  if (exist) return res.status(400).json({ msg: '该账号不可用，请换一个账号名' }); // v1.23.46 防账号枚举话术
  let emailVerifiedReg = false;
  if (regEmail) {
    if (!require('./email').consumeCode(regEmail, (req.body || {}).emailCode, 'register')) return res.status(400).json({ msg: '邮箱验证码不正确或已过期' });
    emailVerifiedReg = true;
  }
  let hash;
  try { hash = await require('../utils/crypto1279').hashPassword(password); } catch { return res.status(500).json({ msg: '注册失败，请重试' }); } // v1.23.47 Argon2id优先/scrypt备选，异步不冻结事件循环
  let uid;
  try {
    // (v1.16.0·①) 建号+绑邮箱同一事务：邮箱占用在事务内复查，两路并发用两枚验证码
    // 注册同一邮箱时只有一路成功（旧版两边都过预检、双双绑上同一邮箱，邮箱登录串号）。
    uid = V.withTxn(db, () => {
      if (emailVerifiedReg && db.prepare('SELECT id FROM users WHERE email=?').get(regEmail)) {
        throw Object.assign(new Error('email_used'), { code: 'EMAIL_USED' });
      }
      const info = db.prepare(
        'INSERT INTO users (account, username, password_hash, created_at, last_active_at, ai_enabled, ai_grant, ai_profile_optin, ai_pay_on) VALUES (?,?,?,?,?,1,1,1,0)' /* 5.0.168 AI默认开，代付默认关 */
      ).run(account, finalName, hash, Date.now(), Date.now());
      const id = Number(info.lastInsertRowid);
      if (emailVerifiedReg) db.prepare('UPDATE users SET email=?, email_verified=1 WHERE id=?').run(regEmail, id);
      return id;
    });
  } catch (e) { // (v1.15.2) 并发同账号注册 UNIQUE 冲突回 400，不悬挂
    if (e && e.code === 'EMAIL_USED') return res.status(400).json({ msg: '该邮箱已被其他账号绑定' });
    if (String(e && e.message).includes('UNIQUE')) return res.status(400).json({ msg: '该账号不可用，请换一个账号名' });
    return res.status(500).json({ msg: '注册失败，请重试' });
  }
  if (emailVerifiedReg) { try { require('./email').logOp(uid, 'register', regEmail, req, 'ok'); } catch {} }
  db.prepare('INSERT INTO friend_groups (user_id, name, created_at) VALUES (?,?,?)').run(uid, '我的好友', Date.now());
  try { const sec24 = require('../utils/sec24'); sec24.regCountBump(req); if (req._regCaptchaUsed) sec24.consumeCaptchaProof(req.ip); } catch {} /* v1.23.20 日计数+验证码证明单次消费 */
  // 新人礼包（2026-12-04 站长改定）：新注册用户钱包初始余额 ¥1000（演示币），
  // 走 wallet.credit 正规账本入账（哈希链/integrity 校验不受影响）；只在注册时发一次，老用户不补发
  try { if (require('./fix1277').welcomeGrantAllowed(req)) require('./wallet').credit(uid, 100000, 'welcome_grant', 0, 'welcome', '新人礼包：钱包初始余额 ¥1000'); } catch {}
  // 新人欢迎私信（后台可在站点设置里改文案，from_id=0 为官方）
  try {
    const w = db.prepare("SELECT value FROM site_settings WHERE key='welcome_msg'").get();
    const text = (w && w.value) || '欢迎来到小聊 🎉 先去设置里完善资料，再加几个好友聊起来吧！';
    db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,?,?,?) /* fix1298 5列6值欢迎私信从未发出 */').run(uid, 'text', text, Date.now());
  } catch {}
  try { const ti=(req.body||{}).treeInviteCode; if(ti) require('./tree1238').claimInvite(uid, ti, (req.body||{}).treeDevice||'', req.ip); } catch {} // v1.23.8 圣诞树邀请注册双向奖励
  try { require('./ops3').recordRegisterSource(uid, req); require('./ops3').recordDevice(uid, req, req.body || {}); } catch {} // (v1.5.0) 注册渠道+设备台账
  try { require('./v114').recordReport(req, uid, req.body || {}, 'register', { account }); } catch {} // (v1.14.0) 注册节点静默上报
  const newUserRow = db.prepare('SELECT id, token_version FROM users WHERE id=?').get(uid);
  const pair = require('../utils/tokens').issuePair(newUserRow);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken); /* v1.23.19 refresh进HttpOnly cookie */
  res.json({ token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken), user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)) });
});

// 登录失败锁定：同账号连续失败 5 次锁定 10 分钟，防密码爆破
const failMap = new Map();
const failKey = a => require('../utils/account-norm').normAccount(a).slice(0, 64); // v1.23.21 trim/NFKC/全角/小写统一，空格变体同计数
const LOGIN_MAX_FAIL = 20, LOGIN_LOCK_MS = 5 * 60 * 1000; /* 5.0.54 安全报告整改：锁定15→5分钟；IP维度前置限流(见loginIpGate)，账号维度只做验证码挑战，防3请求锁死任意账号 */
/* IP前置：同IP 5分钟内登录失败>=10次(跨账号)直接429，不等账号锁定；成功不计数。攻击者换账号打同一IP先被拦，本人换网络不受他人失败影响 */
const loginIpFails=new Map();
function loginIpGate(ip){const now=Date.now();const a=(loginIpFails.get(ip)||[]).filter(t=>now-t<5*60000);loginIpFails.set(ip,a);return a.length>=10?Math.ceil((a[0]+5*60000-now)/1000):0}
function loginIpFail(ip){const now=Date.now();const a=(loginIpFails.get(ip)||[]).filter(t=>now-t<5*60000);a.push(now);loginIpFails.set(ip,a);if(loginIpFails.size>5000){for(const[k,v]of loginIpFails)if(!v.length||now-v[v.length-1]>5*60000)loginIpFails.delete(k)}}
function isLocked(account) {
  const f = failMap.get(failKey(account));
  return f && f.count >= LOGIN_MAX_FAIL && Date.now() - f.last < LOGIN_LOCK_MS;
}
/* 并发预占：bcrypt 异步比较期间旧版不计数，20 路并发错密可全部穿过锁定阈值。
   比较前同步预占额度（已失败数 + 在途数 >= 阈值直接 429），失败落账、
   密码正确清零释放。预占键用规范账号（邮箱登录也归到同一账号，防双通道绕过）。 */
function reserveLoginAttempt(key) {
  const k = failKey(key);
  if (failMap.size > 10000) { const cut = Date.now() - LOGIN_LOCK_MS; for (const [kk, v] of failMap) if (v.last < cut && !v.pending) failMap.delete(kk); }
  let f = failMap.get(k);
  if (!f) { f = { count: 0, last: 0, pending: 0 }; failMap.set(k, f); }
  if (f.count >= LOGIN_MAX_FAIL && Date.now() - f.last >= LOGIN_LOCK_MS) { f.count = 0; f.last = 0; } // 锁定到期重置
  /* v1.23.21 防锁号DoS：达阈值后仍允许少量在途尝试验密码，正确密码放行清零，
     错误尝试在响应处延迟；并发预占上限防并行爆破穿透。 */
  if (f.count >= LOGIN_MAX_FAIL && (f.pending || 0) >= 2) return null;
  if (f.count + (f.pending || 0) >= LOGIN_MAX_FAIL && f.count < LOGIN_MAX_FAIL) return null;
  f.pending = (f.pending || 0) + 1;
  return k;
}
function settleLoginAttempt(k, pwOk) {
  if (!k) return;
  const f = failMap.get(k);
  if (!f) return;
  f.pending = Math.max(0, (f.pending || 0) - 1);
  if (pwOk) { if (!f.pending) failMap.delete(k); else f.count = 0; return; }
  f.count++; f.last = Date.now();
}

router.post('/login', async (req, res) => {
  const bannedIp = db.prepare('SELECT id FROM banned_ips WHERE ip=?').get(req.ip);
  if (bannedIp) return res.status(403).json({ msg: '该 IP 已被封禁' });
  const account = require('../utils/account-norm').normAccount(V.cleanText((req.body || {}).account, 254));
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  // (v1.16.0·①) 超长密码不进 bcrypt（2MB body 曾可让单次比较吃满 CPU）；口径与注册 64 位上限对齐留余量
  if (password.length > 128) return res.status(401).json({ msg: '账号或密码错误' });
  /* v1.23.21 锁定期不再一律拒绝：继续验密码，正确放行、错误延迟，防他人锁死账号 */
  // (24) 登录支持账号名或已验证邮箱（未验证邮箱不可登录）
  let user = db.prepare('SELECT * FROM users WHERE account = ? COLLATE NOCASE').get(account); // (v1.16.0·①) 注册防大小写仿冒、登录大小写不敏感，两边口径一致
  if (!user && account && String(account).includes('@')) {
    user = db.prepare('SELECT * FROM users WHERE email = ? AND email_verified=1').get(String(account).trim().toLowerCase());
  }
  const ipWait1314=loginIpGate(req.ip||''); /* 5.0.55 IP限流不拦正确密码:先验密,错密才429,正确清零,防同网络他人失败连坐 */
  { const fc0=(failMap.get(failKey(user?user.account:account))||{}).count||0; const gate=require('./fix1277').loginCaptchaGate(req,user?user.account:account,fc0); if(gate) return res.status(429).json(gate); } // v1.23.46 need_captcha服务端强制(账号维度)
  // bcrypt 前预占尝试额度：阈值外并发直接 429，不进哈希比较
  const attemptKey = reserveLoginAttempt(user ? user.account : (account || ('ip:' + (req.ip || ''))));
  if (!attemptKey) return res.status(429).json({ msg: '尝试次数过多，请5分钟后再试，或通过找回密码/人脸自助解锁', code:'LOGIN_LOCKED', retry_after:300 });
  // 时序防枚举：账号不存在时也跑一次等时长的假哈希比较，防黑客靠响应时间猜账号是否存在
  const hashToCheck = user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid12';
  // 异步比较：bcrypt 成本 10 约 130ms，同步版会冻结整个事件循环（所有人请求一起卡），异步版分片让行
  let pwOk = false;
  try { pwOk = await require('../utils/crypto1279').verifyPassword(password || '', hashToCheck); } catch { pwOk = false; } // v1.23.47 argon2/scrypt/bcrypt三格式兼容
  settleLoginAttempt(attemptKey, !!user && pwOk);
  if (user && pwOk) loginIpFails.delete(req.ip||'');
  if (ipWait1314 && !(user && pwOk)) return res.status(429).json({ msg:'这个网络登录失败太多次，请'+Math.ceil(ipWait1314/60)+'分钟后再试', code:'LOGIN_IP_LIMITED', rate_scope:'ip', retry_after:ipWait1314 });
  if (!user || !pwOk) { loginIpFail(req.ip||'');
    if (user) { try { require('../utils/risk').addRisk(user.id, 'login_fail', 'IP ' + (req.ip || '')); } catch {} }
    try { require('./v114').recordReport(req, user ? user.id : 0, req.body || {}, 'login', { account, result: 'fail', reason: '账号或密码错误' }); } catch {} // (v1.14.0) 登录失败入风控聚合
    /* (1.12.3) 密码连错只走密码限流（上方 isLocked），不再置「必须扫脸解锁」标记 */
    const fc=(failMap.get(attemptKey)||{}).count||0;
    if(fc>=10) await new Promise(r=>setTimeout(r,2000));
    return res.status(401).json({ msg: '账号或密码错误', need_captcha: fc>=3, fail_count: fc, hint: fc>=3?'已多次输错，下次请完成人机验证；输对密码即可正常登录，不会被他人锁死':undefined });
  }
  failMap.delete(failKey(account)); if (user) failMap.delete(failKey(user.account)); // (v1.15.2)
  try { require('./guard1280').sessionBind(req, user.id, (req._risk1280 || {}).score || 0); } catch {} // v1.23.47 会话绑定设备指纹
  /* v1.23.47 登录成功静默重哈希：bcrypt旧哈希升级为Argon2id/scrypt，不打扰用户 */
  try { const c1279 = require('../utils/crypto1279');
    if (c1279.needsRehash(user.password_hash)) c1279.hashPassword(password).then(h =>
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(h, user.id)).catch(() => {});
  } catch {}
  // 登录保护（f22）：开了登录保护且已有可信设备时，新 IP 必须先在旧设备上加白
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS trusted_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, label TEXT DEFAULT '',
      ip TEXT DEFAULT '', ua TEXT DEFAULT '', created_at INTEGER
    )`);
    if (user.login_protect) {
      const trusted = db.prepare('SELECT id FROM trusted_devices WHERE user_id=? AND ip=?').get(user.id, req.ip || '');
      const anyTrusted = db.prepare('SELECT id FROM trusted_devices WHERE user_id=? LIMIT 1').get(user.id);
      if (anyTrusted && !trusted) {
        return res.status(403).json({ msg: '登录保护已开启：这个网络环境不在可信设备名单里，请先在已登录的设备上把它加为可信设备', need_trust: true });
      }
      if (!anyTrusted) {
        db.prepare('INSERT INTO trusted_devices(user_id, label, ip, ua, created_at) VALUES (?,?,?,?,?)')
          .run(user.id, '首台设备（自动）', req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120), Date.now());
      }
    }
  } catch {}
  if (user.status === 'banned' && user.banned_until && user.banned_until <= Date.now()) { // (v1.15.2) 限时封禁到期登录处自动解封
    db.prepare("UPDATE users SET status='active', banned_until=0 WHERE id=?").run(user.id); user.status = 'active';
  }
  if (user.status === 'banned') return res.status(403).json({ msg: '账号已被封禁' + (user.banned_reason ? '：' + user.banned_reason : '') });
  if (user.status !== 'active') return res.status(403).json({ msg: '账号已注销或不可用' });
  /* (1.12.3) 账号密码登录永远可用：人脸只是可选登录方式，陌生 IP/人脸冻结状态
     绝不拦截密码登录；成功登录顺手解除存量「必须扫脸解锁/冻结」标记。 */
  try {
    if (user.face_unlock_required || (user.face_unlock_frozen_until && user.face_unlock_frozen_until > Date.now())) {
      db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(user.id);
    }
  } catch {}
  // 异地登录提醒：出现从未用过的 IP 时给用户发一条安全提醒
  const seenIp = db.prepare('SELECT id FROM login_logs WHERE user_id=? AND ip=?').get(user.id, req.ip || '');
  db.prepare('INSERT INTO login_logs(user_id, ip, ua, created_at) VALUES (?,?,?,?)')
    .run(user.id, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120), Date.now());
  if (!seenIp) {
    try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(user.id, '🔐 安全提醒：你的账号刚刚从一个新网络环境登录，如非本人操作请立刻改密码并联系管理员', Date.now()); } catch {}
    try { require('./email').notifyUser(user.id, '异地登录提醒', '你的账号刚刚从一个新网络环境（IP ' + (req.ip || '') + '）登录。如非本人操作，请立刻修改密码。'); } catch {}
  }
  try { require('../utils/growth').grantDailyGrowth(user.id); } catch {}
  try { require('./membership').tryAutoRenew(user.id); } catch {}
  /* (34) 注销冷静期挽回：冷静期内任意一次成功登录自动取消注销，数据完整保留 */
  let restoredFromCooling = false;
  if (user.pending_delete_at && user.pending_delete_at > Date.now()) {
    try {
      db.prepare("UPDATE users SET pending_delete_at=0, delete_reason='' WHERE id=?").run(user.id);
      db.prepare('DELETE FROM delete_reminders WHERE user_id=?').run(user.id);
      restoredFromCooling = true;
    } catch {}
  }
  try { db.prepare('UPDATE users SET last_login_at=?,login_count=COALESCE(login_count,0)+1,first_seen_at=COALESCE(first_seen_at,?) WHERE id=?').run(Date.now(),Date.now(),user.id); require('./site-stats').touchActivity(user.id,Date.now()); } catch {} // 5.0.46 登录次数/活跃
  try { require('./ops3').recordDevice(user.id, req, req.body || {}); require('./fix1277').deviceCheck(req,user.id); } catch {} // 设备指纹多账号检测
  try { require('./v114').recordReport(req, user.id, req.body || {}, 'login', { account: user.account }); } catch {} // (v1.14.0) 登录节点静默上报
  const pair = require('../utils/tokens').issuePair(user);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken); /* v1.23.19 refresh进HttpOnly cookie */
  res.json({ token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken), user: publicUser(user), restored_from_cooling: restoredFromCooling });
});

// 登录历史（设备记录）
router.get('/login-logs', auth, (req, res) => {
  res.json(db.prepare('SELECT ip, ua, created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId));
});
// 隐私设置
router.put('/privacy', auth, (req, res) => {
  const b = req.body || {};
  const { addFriendMode, strangerMsg } = b;
  const sets = [], vals = [];
  if (addFriendMode !== undefined) {
    // (R2) 三档：any=需验证申请（默认）/ direct=免验证直接添加 / none=禁止添加
    if (!['any', 'direct', 'none'].includes(addFriendMode)) return res.status(400).json({ msg: '参数不对' });
    sets.push('add_friend_mode=?'); vals.push(addFriendMode);
  }
  /* 谁能给我发私信：all=所有人 / friends=仅好友（默认）/ mutual=仅互相关注。
     dm_scope 为权威字段；stranger_msg 为旧客户端兼容字段，双向同步：
     旧开关开=all、关=friends；新设置 all 时旧开关=1，其余=0。 */
  const dmScope = b.dmScope !== undefined ? b.dmScope : (b.whoCanDm !== undefined ? b.whoCanDm : b.dm_scope);
  if (dmScope !== undefined) {
    if (!['all', 'friends', 'mutual'].includes(dmScope)) return res.status(400).json({ msg: '谁能给我发私信只能选：所有人 / 仅好友 / 仅互相关注' });
    sets.push('dm_scope=?'); vals.push(dmScope);
    sets.push('stranger_msg=?'); vals.push(dmScope === 'all' ? 1 : 0);
  } else if (strangerMsg !== undefined) {
    sets.push('stranger_msg=?'); vals.push(strangerMsg ? 1 : 0);
    sets.push('dm_scope=?'); vals.push(strangerMsg ? 'all' : 'friends');
  }
  if (!sets.length) return res.status(400).json({ msg: '没有要改的内容' });
  vals.push(req.userId);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...vals);
  const cur = db.prepare('SELECT dm_scope, stranger_msg FROM users WHERE id=?').get(req.userId);
  res.json({ ok: true, dm_scope: require('../utils/dm-privacy').normalizeScope(cur && cur.dm_scope), stranger_msg: cur ? cur.stranger_msg : 0 });
});
// 我的数据导出（JSON）
router.get('/export', auth, (req, res) => {
  /* (28) ⑥ 隐私数据人脸门：开启核验的用户导出个人数据前须持 privacy ticket */
  { const gate = require('./face').faceGate(req, 'privacy'); if (gate.required && !gate.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '查看/导出隐私数据需先完成扫脸核验' }); }
  const u = db.prepare('SELECT id, account, custom_id, username, signature, created_at FROM users WHERE id=?').get(req.userId);
  const messages = db.prepare('SELECT from_id, to_id, type, content, created_at, recalled FROM messages WHERE from_id=? OR to_id=? ORDER BY id LIMIT 5000').all(req.userId, req.userId);
  /* (v1.15 体检·安全) 导出与云备份同口径：闪照原图地址/E2EE 密文/已撤回正文永不导出 */
  messages.forEach(m => {
    if (m.type === 'flash' || m.recalled) m.content = '';
    else if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]';
    delete m.recalled;
  });
  const moments = db.prepare('SELECT * FROM moments WHERE user_id=? ORDER BY id').all(req.userId);
  res.setHeader('Content-Disposition', 'attachment; filename="xiaochat-my-data.json"');
  res.json({ user: u, messages, moments, exportedAt: new Date().toISOString() });
});
// 注销账号（软注销：状态置 closed，立即失效）
router.post('/close-account', auth, (req, res) => {
  /* (28) ④ 敏感操作人脸二次核验（注销） */
  { const gate = require('./face').faceGate(req, 'guard'); if (gate.required && !gate.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '该操作已开启人脸二次核验，请先完成扫脸核验' }); }
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  if (String(req.body.password || '').length > 128 || !require('../utils/crypto1279').verifyPasswordSync(String(req.body.password || ''), u.password_hash)) return res.status(401).json({ msg: '密码不正确' });
  db.prepare("UPDATE users SET status='closed', token_version=COALESCE(token_version,0)+1 WHERE id=?").run(req.userId); // (v1.15.2) 注销吊销全部令牌
  res.json({ ok: true });
});

router.get('/me', auth, (req, res) => {
  res.json(publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.userId)));
});

router.put('/me', auth, (req, res) => {
  const { username, signature, gender, birthday, location, avatar, interests, age } = req.body || {};
  // (24) 资料字段 XSS 筛查（昵称/签名/地点是全站渲染面，命中脚本特征直接拦）
  { const sec24 = require('../utils/sec24');
    const joined = [username, signature, location].filter(x => typeof x === 'string').join(' ');
    const hit = sec24.screenXss(joined);
    if (hit) { const act = sec24.handleXssHit(req, 'profile', joined, hit); if (act !== 'alert') return res.status(400).json({ msg: '内容包含危险代码，无法发布' }); }
    if (avatar !== undefined && !require('../utils/avatar-url').isSafeAvatarUrl(avatar)) return res.status(400).json({ msg: '头像链接不合法' });
  }
  const cur = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  /* (v1.16.0·①) 资料字段类型/边界：旧版 null 落库成字符串 'null'、对象/数组绑定 sqlite 抛错 500、
     零宽/换行昵称可绕过、生日可填未来日期/任意字符串。逐字段清洗校验，不合法回 400 不落库。 */
  let nextUsername = cur.username;
  if (username !== undefined) {
    nextUsername = V.cleanText(username, 30);
    if (!nextUsername) return res.status(400).json({ msg: '昵称不能为空' });
  }
  let nextGender = cur.gender;
  if (gender !== undefined) {
    nextGender = V.cleanText(gender, 10);
    if (!['', '男', '女', '保密', 'male', 'female', 'secret'].includes(nextGender)) return res.status(400).json({ msg: '性别选项不合法' });
  }
  let nextBirthday = cur.birthday;
  if (birthday !== undefined) {
    nextBirthday = V.cleanText(birthday, 10);
    if (nextBirthday) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nextBirthday);
      const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
      if (!d || d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])
        || Number(m[1]) < 1900 || d.getTime() > Date.now()) return res.status(400).json({ msg: '生日不合法' });
    }
  }
  db.prepare('UPDATE users SET username=?, signature=?, gender=?, birthday=?, location=?, avatar=?, interests=?, age=? WHERE id=?')
    .run(
      nextUsername,
      signature !== undefined ? V.cleanText(signature, 100) : cur.signature,
      nextGender,
      nextBirthday,
      location !== undefined ? V.cleanText(location, 50) : cur.location,
      avatar !== undefined ? (typeof avatar === 'string' ? avatar.trim().slice(0, 500) : '') : cur.avatar,
      interests !== undefined ? V.cleanText(interests, 200) : (cur.interests || ''),
      age !== undefined ? V.clampInt(age, 0, 120, 0) : (cur.age || 0),
      req.userId
    );
  // (36·G) 资料变更命中敏感词 → 入 AI 复核队列（公域资料；处置由管理员确认）
  try { const nu = db.prepare('SELECT username, signature FROM users WHERE id=?').get(req.userId); require('./ai36').reviewProfileChange(req.userId, nu.username, nu.signature); } catch {}
  res.json({ ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.userId)) });
});

/* 修改登录密码（验证旧密码） */
router.put('/me/password', auth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.userId);
  if (String(currentPassword || '').length > 128 || !require('../utils/crypto1279').verifyPasswordSync(String(currentPassword || ''), u.password_hash)) return res.status(401).json({ msg: '当前密码不正确' });
  const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345'];
  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 64 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword) || WEAK.includes(newPassword.toLowerCase())) {
    return res.status(400).json({ msg: '新密码需 8-64 位、含字母和数字，且不能用常见弱密码' }); // (v1.16.0·①) 与注册同上限，防 bcrypt 72 字节截断口径不一致
  }
  db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(require('../utils/crypto1279').hashPasswordSync(String(newPassword)), req.userId);
  // 改密必须让其他设备的旧令牌失效（与管理员重置/强退同一口径）；给当前设备回发新令牌，免得自己也被踢下线
  const tokens = require('../utils/tokens');
  tokens.revokeAllRefresh(req.userId); // (R1) refresh 令牌族一并作废，防旧 refresh 换新 access
  const row = db.prepare('SELECT id, token_version FROM users WHERE id=?').get(req.userId);
  const pair = tokens.issuePair(row);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken); /* v1.23.19 refresh进HttpOnly cookie */
  const token = pair.token;
  try { require('./email').notifyUser(req.userId, '密码已修改', '你的登录密码刚刚被修改，其他设备上的登录已全部失效。如非本人操作，请立刻用邮箱找回密码并联系管理员。'); } catch {}
  res.json({ ok: true, token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken) });
});

// 端到端加密：上传/更新自己的公钥（私钥只留在用户设备上，服务器永远拿不到）
router.put('/public-key', auth, (req, res) => {
  const pk = typeof req.body.publicKey === 'string' ? req.body.publicKey.trim() : '';
  // (v1.16.0) 公钥两种形态：JWK JSON（前端 WebCrypto 导出）或 base64/PEM 串；JWK 须可解析且 kty 合法，拒绝控制符/脚本残片落库
  let pkOk = !!pk && pk.length <= 2000 && !/[\u0000-\u001f\u007f<>]/.test(pk);
  if (pkOk && pk.startsWith('{')) { try { const j = JSON.parse(pk); pkOk = ['EC','RSA','OKP'].includes(j.kty); } catch { pkOk = false; } }
  else if (pkOk) pkOk = /^[A-Za-z0-9+/=_\-.:\s]+$/.test(pk);
  if (!pkOk) return res.status(400).json({ msg: '公钥不合法' });
  db.prepare('UPDATE users SET public_key=? WHERE id=?').run(pk, req.userId);
  res.json({ ok: true });
});

// 定制小聊号：全站唯一，别人可凭它或数字 ID 加你好友（5.0.166 保留词/冷却/旧号防冒用）
router.get('/custom-id/check', auth, (req, res) => {
  const v = require('../utils/chat-id166').validate(db, req.query.customId, req.userId);
  res.json({ ok: v.ok, available: v.ok, msg: v.ok ? '这个小聊号可以用' : v.msg, cooldown_days: require('../utils/chat-id166').cooldownDays(db) });
});
router.put('/custom-id', auth, (req, res) => {
  const r = require('../utils/chat-id166').change(db, req.userId, req.body.customId);
  if (!r.ok) return res.status(400).json({ msg: r.msg });
  res.json({ ok: true, custom_id: r.cid, cooldown_days: r.cooldown_days });
});

// 在线状态：online / away / busy / invisible / dnd + 自定义文字 + 网络状态 + 心情
router.put('/presence', auth, (req, res) => {
  const { presence, presence_text, net_status, mood } = req.body || {};
  if (presence !== undefined) {
    if (!['online', 'away', 'busy', 'invisible', 'dnd'].includes(presence)) {
      return res.status(400).json({ msg: '状态非法' });
    }
    db.prepare('UPDATE users SET presence=?, presence_mode=?, presence_text=? WHERE id=?')
      .run(presence, presence, V.cleanText(presence_text, 30), req.userId);
  }
  if (net_status !== undefined) {
    if (!['', '5G', '4G', 'WiFi', '有线'].includes(net_status)) return res.status(400).json({ msg: '网络状态非法' });
    db.prepare('UPDATE users SET net_status=? WHERE id=?').run(net_status, req.userId);
  }
  if (mood !== undefined) {
    db.prepare('UPDATE users SET mood=? WHERE id=?').run(V.cleanText(mood, 20), req.userId);
  }
  res.json({ ok: true });
});

/* 旧版改密接口（前端仍有入口）：与 PUT /me/password 同一口径加固——
   同等密码策略 + bump token_version + 吊销全部 refresh + 回发新令牌对，不再双轨弱策略。 */
router.post('/change-password', auth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  if (String(oldPassword || '').length > 128 || !require('../utils/crypto1279').verifyPasswordSync(String(oldPassword || ''), user.password_hash)) {
    return res.status(400).json({ msg: '原密码错误' });
  }
  const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345'];
  const np = typeof newPassword === 'string' ? newPassword : '';
  if (np.length < 8 || np.length > 64 || !/[A-Za-z]/.test(np) || !/\d/.test(np) || WEAK.includes(np.toLowerCase())) {
    return res.status(400).json({ msg: '新密码需 8-64 位、含字母和数字，且不能用常见弱密码' });
  }
  db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(require('../utils/crypto1279').hashPasswordSync(np), req.userId);
  const tokens = require('../utils/tokens');
  tokens.revokeAllRefresh(req.userId);
  const row = db.prepare('SELECT id, token_version FROM users WHERE id=?').get(req.userId);
  const pair = tokens.issuePair(row);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken); /* v1.23.19 refresh进HttpOnly cookie */
  res.json({ ok: true, token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken) });
});

// 查看任意用户资料卡
router.get('/users/:id', auth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  /* (v1.16.4·C) 已注销/已被删用户回墓碑卡而非 404：旧版 404 让前端 openChat 在
     取名阶段抛错，会话打不开、未读清不掉、删好友入口（资料卡）也进不去。 */
  if (!u || u.status === 'deleted') {
    const rel0 = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, Number(req.params.id));
    return res.json({ id: Number(req.params.id), username: '(已注销)', avatar: '', signature: '',
      account: '', custom_id: '', role: '', online: false, deleted: true, peer_deleted: 1,
      isFriend: !!rel0, isFollowing: false, followerCount: 0, followingCount: 0, isBlocked: false });
  }
  // 资料可见范围（f22）：设为「仅好友」时，非好友只能看到最基础的名片
  if (u.profile_scope === 'friends' && Number(req.params.id) !== req.userId) {
    const rel0 = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, u.id);
    if (!rel0) return res.json({ id: u.id, username: u.username, avatar: u.avatar, limited: true, msg: '对方资料仅好友可见' });
  }
  const out = publicUser(u);
  out.public_key = u.public_key || '';
  out.online = u.presence === 'invisible' ? false : isOnline(u.id);
  const rel = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, u.id);
  out.isFriend = !!rel;
  const fol = db.prepare('SELECT id FROM follows WHERE follower_id=? AND followee_id=?').get(req.userId, u.id);
  out.isFollowing = !!fol;
  out.followerCount = db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(u.id).c;
  out.followingCount = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(u.id).c;
  const blk = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(req.userId, u.id);
  out.isBlocked = !!blk;
  if (!rel && Number(req.params.id) !== req.userId) { out.birthday = ''; out.location = ''; delete out.vip_until; } // 非好友不下发生日/所在地/VIP到期
  if (Number(req.params.id) !== req.userId) {
    const viewer = db.prepare('SELECT stealth_visit FROM users WHERE id=?').get(req.userId);
    if (!(viewer && viewer.stealth_visit)) db.prepare('INSERT INTO profile_views(target_id, viewer_id, created_at) VALUES (?,?,?)').run(u.id, req.userId, Date.now());
  }
  res.json(out);
});

// 谁看过我（访客记录）
router.get('/visitors', auth, (req, res) => {
  const rows = db.prepare(`SELECT v.viewer_id, u.username, u.avatar, MAX(v.created_at) last_at, COUNT(*) cnt
    FROM profile_views v JOIN users u ON u.id=v.viewer_id
    WHERE v.target_id=? GROUP BY v.viewer_id ORDER BY last_at DESC LIMIT 20`).all(req.userId);
  res.json(rows);
});

/* (R1) refresh token 轮换：旧令牌单次使用，重放整族作废（见 utils/tokens） */
router.post('/refresh', (req, res) => {
  const T = require('../utils/tokens');
  /* v1.23.19 网页版 refresh 只在 HttpOnly cookie 里（JS 读不到）；APK 原生桥仍可 body 传 */
  const raw = String((req.body || {}).refreshToken || '') || T.cookieValue(req, 'xc_refresh');
  const out = T.rotateRefresh(raw);
  if (!out.pair) { T.clearUserRefreshCookie(req, res); return res.status(401).json({ code: 401, msg: out.error || '刷新失败', replay: !!out.replay }); }
  T.setUserRefreshCookie(req, res, out.pair.refreshToken);
  res.json({ token: out.pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, out.pair.refreshToken) });
});

/* (R1) 退出登录：吊销本设备的 refresh 令牌族 */
router.post('/logout', auth, (req, res) => {
  const T = require('../utils/tokens');
  T.revokeRefresh(String((req.body || {}).refreshToken || '') || T.cookieValue(req, 'xc_refresh')); /* 登出服务端吊销整族 */
  T.clearUserRefreshCookie(req, res);
  res.json({ ok: true });
});

/* (R1) WebSocket 一次性 ticket：60 秒内单次使用，长期 token 不进 WS 握手 */
router.post('/ws-ticket', auth, (req, res) => {
  res.json({ ticket: require('../utils/tokens').createWsTicket(req.userId), expiresIn: 60 });
});

/* (R1) 青少年模式开关（后端强制执行：静默时段禁聊见 sockets，禁支付见 wallet） */
router.put('/teen-mode', auth, (req, res) => {
  const on = (req.body || {}).on ? 1 : 0;
  db.prepare('UPDATE users SET teen_mode=? WHERE id=?').run(on, req.userId);
  res.json({ ok: true, teen_mode: on });
});
router.get('/teen-mode', auth, (req, res) => {
  const u = db.prepare('SELECT teen_mode FROM users WHERE id=?').get(req.userId);
  res.json({ teen_mode: u ? (u.teen_mode || 0) : 0, quiet: require('../utils/teen').isQuietHours() });
});

module.exports = router;
module.exports.failMap = failMap;
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
