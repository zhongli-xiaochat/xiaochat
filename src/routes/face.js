/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (28) 服务端人脸平台：模板加密托管 + 活体 + 1:1/1:N 比对 + 十项业务融合的服务端真值层。
 * 口径（本轮用户明确改定，覆盖 (23)-(26) 的本机模板口径）：
 * - 特征提取/比对全部在同机独立进程 face-svc 内完成（见 face-svc/），主服务只经签名+nonce 的回环调用访问；
 * - 日常扫脸核验/录入采帧的原图只在内存中过一遍 face-svc，不落盘/入日志/进数据库（请求体不记日志）；
 *   例外：四姿态录入经用户明确同意后，四张原图由 v113.js 存服务器隔离目录+备份（可自删、管理员操作记审计）；
 * - 数据库只存 AES-256-GCM 加密后的 128 维特征模板（user_face_template.template_enc），
 *   密钥来自 env FACE_ENC_KEY，未配时由 JWT_SECRET 派生（后台面板会告警提示尽快单独配置）；
 * - 前端显示的任何「成功」都不作数：一切业务授权以本模块服务端比对结果 + 一次性 ticket/proof 为准；
 * - 人脸通过 ≠ 直接扣款：支付走「核验出 ticket → 换 op_proofs proof → 用户确认订单 → 业务接口消费 proof 扣款」；
 * - 降级：face-svc 探活失败 → 全部人脸入口关闭并明确提示，回落密码/邮箱，业务不卡死；
 * - 审计：face_operation_log 只记事件元信息（uid/类型/结果/IP/UA/时间），严禁写入图像与特征值，本表无删除接口。
 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const faceClient = require('../utils/face-client');
const face121 = require('../utils/face121');

const router = express.Router();

/* ---------------- 表与列 ---------------- */
db.exec(`CREATE TABLE IF NOT EXISTS user_face_template (
  user_id INTEGER PRIMARY KEY, template_enc TEXT DEFAULT '', enable_login INTEGER DEFAULT 0,
  enable_pay INTEGER DEFAULT 0, enable_guard INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS face_operation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, op_type TEXT DEFAULT '', result TEXT DEFAULT '',
  ip TEXT DEFAULT '', user_agent TEXT DEFAULT '', created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS face_tickets (
  token TEXT PRIMARY KEY, user_id INTEGER DEFAULT 0, purpose TEXT DEFAULT '', expires_at INTEGER DEFAULT 0,
  used INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS face_challenges (
  id TEXT PRIMARY KEY, user_id INTEGER DEFAULT 0, account TEXT DEFAULT '', purpose TEXT DEFAULT '', action TEXT DEFAULT '',
  nonce TEXT DEFAULT '', expires_at INTEGER DEFAULT 0, used INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
db.exec(`CREATE TABLE IF NOT EXISTS face_attempts (
  user_id INTEGER DEFAULT 0, purpose TEXT DEFAULT '', fails INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, purpose)
)`);
for (const col of ['face_unlock_required INTEGER DEFAULT 0', 'face_unlock_frozen_until INTEGER DEFAULT 0', 'face_consent_at INTEGER DEFAULT 0']) {
  try { db.exec('ALTER TABLE users ADD COLUMN ' + col); } catch {}
}
/* (1.11.4) 模板质量元信息：质量分 0-100 / 建模帧数 / 模板版本（2=多帧平均），后台可见、前端据此提示重录 */
for (const col of ['quality REAL DEFAULT 0', 'frame_count INTEGER DEFAULT 0', 'template_v INTEGER DEFAULT 1']) {
  try { db.exec('ALTER TABLE user_face_template ADD COLUMN ' + col); } catch {}
}

/* ---------------- 配置（site_settings，face_ 前缀） ---------------- */
const FACE_DEFAULTS = {
  face_master_on: '1',        // 人脸平台总开关
  face_login_on: '1',         // ① 扫脸登录
  face_recover_on: '1',       // ② 人脸找回
  face_pay_on: '1',           // ③ 刷脸支付
  face_guard_on: '1',         // ④⑥ 敏感操作/隐私数据人脸核验总开关
  face_stock_on: '1',         // ⑤ 股票风控人脸
  face_trade_on: '1',         // (v1.23.3) 大额交易人脸后台总开关：关=全站转账/买股票/大额支付不弹人脸，只输支付密码
  face_game_on: '1',          // ⑧ 趣味相似度
  face_admin_on: '1',         // ⑨ 管理员高危操作人脸核验
  face_fraud_on: '1',         // ⑩ 风控防盗冻结
  face_threshold: '0.6',      // 1:1 阈值（欧氏距离 ≤ 阈值判本人；(26) 实测口径，1.12.4 不靠放宽阈值换通过率，防异人误识上升）
  face_vote_ratio: '0.5',     // (1.12.4) 多帧投票：质量合格探针帧中过半数达标即放行（站长口径「10 个标签对 5 个就支付」）
  face_strong_threshold: '0.5', // (1.12.4) 任一探针帧强通过线（≤此距离单帧即放行，早停）
  face_recover_threshold: '0.5', // 1:N 严阈值
  face_liveness_level: 'standard', // loose|standard|strict
  face_retry_max: '50',       // (1.12.3) 连续识别失败多少次才封人脸通道（站长口径：50 次）
  face_lock_minutes: '1',     // (1.12.3) 封人脸通道时长（分钟，站长口径：1 分钟；只封人脸，不封密码登录）
  face_small_amt_cents: '5000',   // (29) 曾为刷脸支付小额直付阈值；(30) 起已停用：双重验证关闭、authorize 不再按金额分档，本键仅保留在库中兼容历史数据，不参与任何判定，后台无编辑项
  face_stock_lev: '5',        // 杠杆 ≥ 此倍数触发人脸核验
};
function fset(key) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
  return r ? r.value : FACE_DEFAULTS[key];
}
function fsetNum(key, dflt) { const n = Number(fset(key)); return Number.isFinite(n) ? n : dflt; }
function fOn(key) { return fset(key) !== '0'; }
function setSetting(key, value) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
/* (1.12.3) 人脸风控口径一次性迁移：连续失败 50 次才封人脸通道 1 分钟；
   存量「必须扫脸解锁/旧冻结口径」状态部署即解除，用户不用等。只跑一次，
   之后站长在后台改的阈值不被覆盖。 */
try {
  const mig = db.prepare("SELECT value FROM site_settings WHERE key='face_risk_v1123'").get();
  if (!mig) {
    setSetting('face_retry_max', '50');
    setSetting('face_lock_minutes', '1');
    try { db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE face_unlock_required<>0 OR face_unlock_frozen_until<>0').run(); } catch {}
    try { db.prepare('DELETE FROM face_attempts').run(); } catch {}
    setSetting('face_risk_v1123', '1');
  }
} catch {}

/* ---------------- 模板加密（AES-256-GCM） ---------------- */
function encKey() {
  const raw = process.env.FACE_ENC_KEY || '';
  if (raw) {
    try { const b = Buffer.from(raw, 'base64'); if (b.length === 32) return { key: b, source: 'env' }; } catch {}
    try { const b = Buffer.from(raw, 'hex'); if (b.length === 32) return { key: b, source: 'env' }; } catch {}
    return { key: crypto.createHash('sha256').update('face-enc:' + raw).digest(), source: 'env' };
  }
  return { key: crypto.createHash('sha256').update('face-enc:' + (process.env.JWT_SECRET || JWT_SECRET)).digest(), source: 'derived' };
}
function encryptTemplate(descs) {
  const { key } = encKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(descs), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
function decryptTemplate(enc) {
  try {
    const [v, ivB, tagB, ctB] = String(enc || '').split(':');
    if (v !== 'v1') return null;
    const { key } = encKey();
    const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64'));
    dec.setAuthTag(Buffer.from(tagB, 'base64'));
    const pt = Buffer.concat([dec.update(Buffer.from(ctB, 'base64')), dec.final()]).toString('utf8');
    const arr = JSON.parse(pt);
    if (!Array.isArray(arr) || !arr.length || !arr.every(d => Array.isArray(d) && d.length === 128)) return null;
    return arr;
  } catch { return null; }
}

/* (1.12.4) 标签化模板：每帧特征带标签（质量/姿态/光线/来源/时间）成组存储，
 * 验证时探针逐帧与标签集比对投票——对应站长口径「每个人脸数据做好标签，
 * 10 个对上 5 个就直接支付，不需要一直对」。旧格式（特征数组）自动兼容为 legacy 标签。 */
function encryptLabels(labels) { return encryptTemplate({ v: 3, labels }); }
function decryptLabels(enc) {
  try {
    const [v, ivB, tagB, ctB] = String(enc || '').split(':');
    if (v !== 'v1') return null;
    const { key } = encKey();
    const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64'));
    dec.setAuthTag(Buffer.from(tagB, 'base64'));
    const obj = JSON.parse(Buffer.concat([dec.update(Buffer.from(ctB, 'base64')), dec.final()]).toString('utf8'));
    if (Array.isArray(obj)) { // 旧版：[平均, 最优帧...] 无标签
      if (!obj.length || !obj.every(d => Array.isArray(d) && d.length === 128)) return null;
      return obj.map((desc, i) => ({ desc, q: i === 0 ? 70 : 60, pose: i === 0 ? 'avg' : 'front', light: 'unknown', src: 'legacy', ts: 0 }));
    }
    if (obj && obj.v === 3 && Array.isArray(obj.labels)) {
      const labels = obj.labels.filter(l => l && Array.isArray(l.desc) && l.desc.length === 128);
      return labels.length ? labels : null;
    }
    return null;
  } catch { return null; }
}
function templateLabels(uid) { const r = templateRow(uid); return r && r.template_enc ? decryptLabels(r.template_enc) : null; }
function lightBucket(b) { return b == null || b < 0 ? 'unknown' : b < 45 ? 'dim' : b > 200 ? 'bright' : 'normal'; }
function poseBucket(yaw) { if (yaw == null) return 'front'; const d = yaw - 0.5; return d <= -0.09 ? 'left' : d >= 0.09 ? 'right' : 'front'; }

/* ---------------- 审计（只记事件，严禁图像/特征） ---------------- */
function audit(uid, opType, result, req) {
  try {
    db.prepare('INSERT INTO face_operation_log(user_id, op_type, result, ip, user_agent, created_at) VALUES (?,?,?,?,?,?)')
      .run(uid || 0, String(opType).slice(0, 40), String(result).slice(0, 40), (req && req.ip) || '', String((req && req.headers['user-agent']) || '').slice(0, 120), Date.now());
  } catch {}
}

/* ---------------- 模板存取 ---------------- */
function templateRow(uid) { return db.prepare('SELECT * FROM user_face_template WHERE user_id=?').get(uid); }
function templateDescs(uid) { const labels = templateLabels(uid); return labels ? labels.map(l => l.desc) : null; }
function hasTemplate(uid) { const r = templateRow(uid); return !!(r && r.template_enc); }
function banned(uid) { const u = db.prepare('SELECT status FROM users WHERE id=?').get(uid); return !u || u.status === 'banned'; }

/* ---------------- 重试限制 ---------------- */
function attemptLocked(uid, purpose) {
  const r = db.prepare('SELECT * FROM face_attempts WHERE user_id=? AND purpose=?').get(uid, purpose);
  return !!(r && r.locked_until > Date.now());
}
function attemptLockLeftMin(uid, purpose) {
  const r = db.prepare('SELECT locked_until FROM face_attempts WHERE user_id=? AND purpose=?').get(uid, purpose);
  if (!r || r.locked_until <= Date.now()) return 0;
  return Math.max(1, Math.ceil((r.locked_until - Date.now()) / 60000));
}
/* (1.12.3) 人脸通道风控：连续失败 face_retry_max 次（默认 50）才封 face_lock_minutes 分钟（默认 1）；
   只封人脸通道，不封账号密码登录/支付密码。指纹走独立口径（opts 传入），不受人脸风控影响。 */
function recordAttemptFail(uid, purpose, opts) {
  const max = Math.max(1, (opts && opts.max) || fsetNum('face_retry_max', 50));
  const lockMin = Math.max(1, (opts && opts.lockMin) || fsetNum('face_lock_minutes', 1));
  const now = Date.now();
  const r = db.prepare('SELECT * FROM face_attempts WHERE user_id=? AND purpose=?').get(uid, purpose);
  if (r && r.locked_until > now) return { fails: max, locked: true, max, lock_minutes: Math.max(1, Math.ceil((r.locked_until - now) / 60000)) }; // 锁定期间在途失败不得解锁
  const fails = (r ? r.fails : 0) + 1;
  const lockedUntil = fails >= max ? now + lockMin * 60000 : 0;
  db.prepare('INSERT INTO face_attempts(user_id, purpose, fails, locked_until, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, purpose) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until, updated_at=excluded.updated_at')
    .run(uid, purpose, lockedUntil ? 0 : fails, lockedUntil, now);
  return { fails, locked: lockedUntil > 0, max, lock_minutes: lockedUntil > 0 ? Math.max(1, Math.round((lockedUntil - now) / 60000)) : 0 };
}
function clearAttempts(uid, purpose) {
  db.prepare('DELETE FROM face_attempts WHERE user_id=? AND purpose=?').run(uid, purpose);
}

/* ---------------- 挑战与 ticket ---------------- */
const ACTIONS = ['blink', 'mouth', 'turn']; // (1.11.2) 去掉点头（真机最难判），只留眨眼/张嘴/微转头
function createChallenge({ uid = 0, account = '', purpose }) {
  const id = crypto.randomBytes(16).toString('hex');
  const acts = face121.cfg().liveness_actions; const pool = acts.length ? acts : ACTIONS; const action = pool[Math.floor(Math.random() * pool.length)];
  const nonce = crypto.randomBytes(12).toString('hex');
  db.prepare('INSERT INTO face_challenges(id, user_id, account, purpose, action, nonce, expires_at, used, created_at) VALUES (?,?,?,?,?,?,?,0,?)')
    .run(id, uid, account, purpose, action, nonce, Date.now() + 3 * 60000, Date.now());
  return { challenge_id: id, action, nonce, expires_in: 180 };
}
function takeChallenge(id, purpose) {
  const r = db.prepare('SELECT * FROM face_challenges WHERE id=?').get(String(id || ''));
  if (!r || r.used || r.expires_at <= Date.now() || r.purpose !== purpose) return null;
  db.prepare('UPDATE face_challenges SET used=1 WHERE id=?').run(r.id);
  return r;
}
function issueTicket(uid, purpose) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO face_tickets(token, user_id, purpose, expires_at, used, created_at) VALUES (?,?,?,?,0,?)')
    .run(token, uid, purpose, Date.now() + 3 * 60000, Date.now());
  return token;
}
function consumeTicket(token, uid, purpose) {
  if (!token || typeof token !== 'string') return false;
  const r = db.prepare('SELECT * FROM face_tickets WHERE token=? AND user_id=? AND purpose=? AND used=0 AND expires_at>?').get(token, uid, purpose, Date.now());
  if (!r) return false;
  db.prepare('UPDATE face_tickets SET used=1 WHERE token=?').run(token);
  return true;
}

/* ---------------- (38·N2) 敏感验证窗口：验密一次，5 分钟内同设备同账号免重复输密 ----------------
 * 载体沿用 face_tickets 一次性票据表扩展用途位 purpose='pw_window'：与普通票据的区别是
 * 窗口内可复用（不消费 used），到期即失效；票据绑定设备指纹哈希（device_id + UA），
 * 换设备/换浏览器没有该票据 → 必须重新验密。签发与使用全部服务端判定，前端假状态无效。 */
try { db.exec('ALTER TABLE face_tickets ADD COLUMN device_hash TEXT DEFAULT \'\''); } catch {}
function deviceHashOf(req, deviceId) {
  return crypto.createHash('sha256').update(String(deviceId || '') + '|' + String((req && req.headers['user-agent']) || '')).digest('hex').slice(0, 32);
}
function issueWindow(uid, req, deviceId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO face_tickets(token, user_id, purpose, expires_at, used, created_at, device_hash) VALUES (?,?,?,?,0,?,?)')
    .run(token, uid, 'pw_window', Date.now() + 5 * 60000, Date.now(), deviceHashOf(req, deviceId));
  return token;
}
function windowValid(uid, token, req, deviceId) {
  if (!token || typeof token !== 'string') return false;
  const r = db.prepare("SELECT * FROM face_tickets WHERE token=? AND user_id=? AND purpose='pw_window' AND used=0 AND expires_at>?").get(token, uid, Date.now());
  if (!r) return false;
  if (r.device_hash) return !!deviceId && r.device_hash === deviceHashOf(req, deviceId); // 省略 device_id 不得绕过设备绑定
  return true;
}
function windowStatus(uid, token, req, deviceId) {
  if (!token || typeof token !== 'string') return { valid: false, expires_in: 0 };
  const r = db.prepare("SELECT * FROM face_tickets WHERE token=? AND user_id=? AND purpose='pw_window' AND used=0 AND expires_at>?").get(token, uid, Date.now());
  if (!r) return { valid: false, expires_in: 0 };
  if (r.device_hash && (!deviceId || r.device_hash !== deviceHashOf(req, deviceId))) return { valid: false, expires_in: 0 };
  return { valid: true, expires_in: Math.max(0, Math.round((r.expires_at - Date.now()) / 1000)) };
}
/* 供其他路由做人脸门：用户开了 guard 且有模板且平台开关开 → 必须持对应 purpose 的 ticket（请求头 x-face-ticket） */
function faceGate(req, purpose) {
  if (!fOn('face_master_on') || !fOn('face_guard_on')) return { required: false };
  const row = templateRow(req.userId);
  if (!row || !row.template_enc || !row.enable_guard) return { required: false };
  const ok = consumeTicket(String(req.headers['x-face-ticket'] || ''), req.userId, purpose);
  return { required: true, ok };
}

/* ---------------- 活体判定（服务端，依据 face-svc 回传的关键点度量） ---------------- */
function judgeLiveness(action, results) {
  // (1.11.2) 真机反馈：旧阈值太严、固定时序采帧常错过动作峰值。放宽到自然动作即可过：
  // 眨眼看眼睑开合比、转头看 yaw 变化量、张嘴看口型变化；单帧没检到脸不再整单失败
  // （至少 2 帧合格即可），多张脸仍拒绝。比对阈值 0.6 不动，防照片靠随机动作本身。
  const frames = (results || []).filter(f => f && !f.error);
  if (frames.length < 2) return { ok: false, code: 'FRAMES', msg: '采集帧不足，请重试' };
  if (frames.some(f => f.faces && f.faces.length > 1)) return { ok: false, code: 'MULTI_FACE', msg: '检测到多张人脸，请只露出一张脸' };
  const good = frames.filter(f => f.faces && f.faces.length === 1);
  if (good.length < 2) return { ok: false, code: 'NO_FACE', msg: '未检测到人脸，请正对摄像头、把脸放进框里' };
  const bright = good.map(f => (typeof f.brightness === 'number' ? f.brightness : -1)).filter(v => v >= 0);
  if (bright.length && Math.max(...bright) < 18) return { ok: false, code: 'TOO_DARK', msg: '光线过暗，请到明亮处重试' };
  if (bright.length && Math.min(...bright) > 240) return { ok: false, code: 'TOO_BRIGHT', msg: '光线过强/逆光，请避开强光重试' };
  const m = good.map(f => f.faces[0].metrics);
  const factor = { loose: 0.7, standard: 1, strict: 1.3 }[fset('face_liveness_level')] || 1;
  const rng = k => Math.max(...m.map(x => x[k])) - Math.min(...m.map(x => x[k]));
  /* (1.11.3) 真机一次通过率低：阈值再放宽到自然小动作即可，且任一动作达标都过
     （提示只是引导，与录入一致）；静态照片三项变化量都≈0，仍被拒。比对阈值不动。 */
  const earMax = Math.max(...m.map(x => x.ear)), earMin = Math.min(...m.map(x => x.ear));
  const marMax = Math.max(...m.map(x => x.mar)), marMin = Math.min(...m.map(x => x.mar));
  const acts = {
    blink: earMax >= 0.14 && earMin <= earMax * (1 - 0.18 * factor),
    turn: rng('yaw') >= 0.03 * factor,
    nod: rng('pitch') >= 0.028 * factor,
    mouth: marMax >= 0.18 * factor && (marMax - marMin) >= 0.06 * factor,
  };
  let ok = acts[action] != null ? !!acts[action] : (acts.blink || acts.turn || acts.mouth); // v1.18.9 随机挑战须做指定动作
  /* 5.0.175 活体不误杀: 指定动作做到约65%且确有真实运动(静态照片三项≈0仍拒)软通过;
     或指定动作过半+另一动作达标。身份比对阈值不变, 照片过不了比对+无运动双门。 */
  let soft=false;
  if(!ok){
    const prog={blink:earMax>=0.14?(earMax-earMin)/Math.max(0.01,earMax*0.18*factor):0,
      turn:rng('yaw')/(0.03*factor), nod:rng('pitch')/(0.028*factor),
      mouth:Math.min(marMax/(0.18*factor),(marMax-marMin)/(0.06*factor))};
    const mine=prog[action]||0, otherOk=Object.entries(acts).some(([k,v])=>k!==action&&v);
    if(mine>=0.65||(mine>=0.5&&otherOk)){ok=true;soft=true;}
  }
  if (!ok) return { ok: false, code: 'LIVENESS', msg: '动作没看清，请按提示再做一次（自然做即可，不用用力）',
    guide:['正对摄像头','脸完整放进框里','按提示自然做一次动作','光线均匀别逆光'], fallback:['retry','password','email'] };
  const withDesc = good.filter(f => f.faces[0].descriptor);
  return { ok: true, liveness_soft: soft, probe: (withDesc[0] || good[0]).faces[0].descriptor, frameDescs: withDesc.map(f => f.faces[0].descriptor), probeQualities: withDesc.map(f => qualityOf(f.faces[0].metrics, f.brightness)),
    probeMeta: withDesc.map(f => ({ q: qualityOf(f.faces[0].metrics, f.brightness), pose: poseBucket(f.faces[0].metrics.yaw), light: lightBucket(f.brightness),
      /* 中性度：眼睛睁开、嘴闭合、脸正——越中性的帧与正脸模板越可比，投票/自适应优先用它 */
      neutral: Math.round(100 * Math.min(1, (f.faces[0].metrics.ear || 0) / 0.3) * Math.min(1, Math.max(0, 1 - ((f.faces[0].metrics.mar || 0) - 0.1) / 0.25)) * Math.min(1, Math.max(0, 1 - Math.abs((f.faces[0].metrics.yaw || 0.5) - 0.5) / 0.18))) })) };
}
/* (1.11.2) 距离本地算：128 维欧氏距离是纯算术，不必再往返 face-svc（每次往返都要排队等推理名额） */
function euclidLocal(a, b) { let t = 0; for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; t += d * d; } return Math.sqrt(t); }
/* (1.11.4) 帧质量分 0-100：检测分 + 脸占比（太远细节不足/太近裁切）+ 清晰度（拉普拉斯方差）+ 亮度。
   旧版选帧只看 score*100+faceW，模糊帧/远帧也能入模板——「录入快但没记住样子」的根源之一。 */
function qualityOf(m, brightness) {
  if (!m) return 0;
  const score = Math.min(1, Math.max(0, m.score || 0)) * 35;
  const ratio = m.faceRatio || (m.faceW ? m.faceW / 480 : 0.4);
  const size = ratio < 0.22 ? ratio / 0.22 * 25 : ratio > 0.92 ? 12 : 25;
  const sharp = m.sharp == null ? 12 : Math.min(25, Math.log10(1 + m.sharp) * 11);
  const bright = brightness == null || brightness < 0 ? 8 : brightness < 25 ? 2 : brightness > 235 ? 6 : 15;
  return Math.round(Math.min(100, score + size + sharp + bright));
}
const ENROLL_FRONT_NEED = 3;      // 录入至少 3 帧合格正脸才建模（多帧平均压噪声）
const ENROLL_FRONT_MAX = 5;
const ENROLL_QUALITY_MIN = 55;    // 低于此分的帧不入模板，引导重采而非凑合存
const ENROLL_SHARP_MIN = 20;      // 清晰度硬门（拉普拉斯方差）：明显模糊帧不入模板
/* 多帧建模：离群剔除（与中位距离过大者丢）→ 质量加权平均 → [平均模板, 最优两帧] */
function buildTemplate(cands) {
  const cs = cands.filter(c => c && Array.isArray(c.desc) && c.desc.length === 128);
  if (!cs.length) return null;
  const med = cs.map(c => cs.reduce((t, o) => t + euclidLocal(c.desc, o.desc), 0)).sort((a, b) => a - b)[Math.floor(cs.length / 2)];
  const kept = cs.filter((c, i) => cs.length < 3 || cs.reduce((t, o) => t + euclidLocal(c.desc, o.desc), 0) <= med * 1.6 + 0.2);
  const use = kept.length ? kept : cs;
  const wsum = use.reduce((t, c) => t + Math.max(1, c.q || 50), 0);
  const avg = new Array(128).fill(0);
  for (const c of use) { const w = Math.max(1, c.q || 50) / wsum; for (let i = 0; i < 128; i++) avg[i] += c.desc[i] * w; }
  const top = [...use].sort((a, b) => (b.q || 0) - (a.q || 0)).slice(0, 2).map(c => c.desc);
  const quality = Math.round(use.reduce((t, c) => t + (c.q || 0), 0) / use.length);
  /* (1.12.4) 标签集：平均标签 + 每一帧各自带标签保留（不再只留最优 2 帧丢掉多样性） */
  const now = Date.now();
  const labels = [{ desc: avg, q: quality, pose: 'avg', light: 'normal', src: 'enroll', ts: now },
    ...use.map(c => ({ desc: c.desc, q: c.q || 50, pose: c.pose || 'front', light: c.light || 'unknown', src: c.src || 'enroll', ts: now }))];
  return { descs: [avg, ...top], labels, quality, frames: use.length };
}
/* (1.11.4) 存量模板自适应更新：验证强通过（距离≤0.45）且探针帧质量高时，
   以小权重把新帧融进平均模板（防漂移：权重 0.15、仅强通过、质量门），
   旧低质模板越用越准，不强迫用户重录；同时建议重录一次效果最佳。 */
function adaptTemplate(uid, probe, probeQ, bestDist, meta) {
  /* (1.12.4) 自适应入标签集：旧口径只在距离≤0.45 强通过时小权重融合——通过率低时
   * 永远达不到强通过、模板永远不更新，恶性循环。改为：投票通过且探针质量合格、
   * 距离≤0.55 的中性帧直接作为新标签入集（上限 10，淘汰最旧的自适应标签，
   * 录入原始标签永不淘汰，防漂移）；平均标签小权重融合保留。 */
  try {
    if (!probe || bestDist > 0.55 || (probeQ || 0) < 55) return false;
    const row = templateRow(uid); if (!row || !row.template_enc) return false;
    const labels = decryptLabels(row.template_enc); if (!labels || !labels.length) return false;
    const avgLabel = labels.find(l => l.src === 'enroll' && l.pose === 'avg') || labels[0];
    const w = 0.12;
    avgLabel.desc = avgLabel.desc.map((v, i) => v * (1 - w) + probe[i] * w);
    const dup = labels.some(l => l.src === 'adapt' && euclidLocal(l.desc, probe) < 0.08);
    if (!dup) labels.push({ desc: probe, q: probeQ, pose: (meta && meta.pose) || 'front', light: (meta && meta.light) || 'unknown', src: 'adapt', ts: Date.now() });
    while (labels.length > 10) {
      const idx = labels.findIndex(l => l.src === 'adapt');
      if (idx < 0) break;
      labels.splice(idx, 1);
    }
    const quality = Math.min(100, Math.max(row.quality || 0, Math.round(((row.quality || 40) * 3 + probeQ) / 4)));
    db.prepare('UPDATE user_face_template SET template_enc=?, quality=?, frame_count=COALESCE(frame_count,0)+1, template_v=3 WHERE user_id=?') /* (v1.23.2) 自适应融合不刷 updated_at，录入时间只随录入/重录更新 */
      .run(encryptLabels(labels), quality, uid);
    return true;
  } catch { return false; }
}
/* (1.12.4) 多帧投票判定（纯函数可测）：每帧探针与标签集取最小距离；
 * 放行规则：任一帧强通过（≤strong）或质量合格帧中达标比例 ≥ voteRatio。
 * 异人探针各帧距离普遍 >0.75，投票不会把异人投进来；静态照片先被活体拦。 */
/* (v1.13.1) 身份探针筛选：动作帧只做活体，中性帧才比对（纯函数可测） */
function selectIdentityProbes(allProbes) {
  const neutral = (allProbes || []).filter(p => (p.neutral ?? 50) >= 55);
  if (neutral.length >= 2) return neutral;
  return [...(allProbes || [])].sort((a, b) => (b.neutral || 0) - (a.neutral || 0)).slice(0, Math.min(2, (allProbes || []).length));
}
function matchVote(probes, labels, opts) {
  const baseTh = (opts && opts.threshold) || 0.6;
  const strong = (opts && opts.strong) || 0.5;
  const ratio = (opts && opts.voteRatio) || 0.5;
  let pool0 = (probes || []).filter(p => p && Array.isArray(p.desc));
  /* 5.0.175 质量过滤: q<35 帧不投票(除非全低质,此时标记 guide 不放宽阈值) */
  const goodQ = pool0.filter(p => (p.q || 0) >= 35);
  const lowQuality = !goodQ.length;
  if (goodQ.length) pool0 = goodQ;
  /* 离群帧剔除: 与其他探针中位距离过大(遮挡/换人帧)不拉低投票 */
  if (pool0.length >= 3) {
    const meds = pool0.map(p => { const ds = pool0.filter(o => o !== p).map(o => euclidLocal(p.desc, o.desc)).sort((x, y) => x - y);
      return ds[Math.floor(ds.length / 2)]; });
    const kept = pool0.filter((p, i) => meds[i] <= 0.85);
    if (kept.length >= 2) pool0 = kept;
  }
  /* 阈值自适应(有界): 高质中性帧 +0.02(封顶0.65), 低质 -0.02(下限0.55,引导重采不放水) */
  const avgQ = pool0.length ? pool0.reduce((t, p) => t + (p.q || 0), 0) / pool0.length : 0;
  const avgN = pool0.length ? pool0.reduce((t, p) => t + (p.neutral ?? 50), 0) / pool0.length : 50;
  let th = baseTh + (avgQ >= 75 && avgN >= 70 ? 0.02 : avgQ < 50 ? -0.02 : 0);
  th = Math.max(0.55, Math.min(0.65, th));
  /* 标签投票: 同姿态/同光线标签小幅加权(-0.01), 记录命中标签数 */
  const distOf = p => { let best = Infinity, bi = -1;
    labels.forEach((l, i) => { let d = euclidLocal(p.desc, l.desc);
      if (p.pose && l.pose === p.pose) d -= 0.005;
      if (p.light && l.light === p.light) d -= 0.005;
      if (d < best) { best = d; bi = i; } });
    return { d: best, label: bi }; };
  const scored = pool0.map(p => ({ p, ...distOf(p), w: Math.max(0.2, (p.q || 50) / 100) * (0.6 + 0.4 * ((p.neutral ?? 50) / 100)) }));
  const dists = scored.map(x => x.d);
  /* 多帧融合: 质量×中性加权平均探针再比对, 压单帧噪声 */
  let fusedDist = Infinity;
  if (pool0.length >= 2) {
    const wsum = scored.reduce((t, x) => t + x.w, 0);
    const fused = new Array(128).fill(0);
    for (const x of scored) { const w = x.w / wsum; for (let i = 0; i < 128; i++) fused[i] += x.p.desc[i] * w; }
    fusedDist = distOf({ desc: fused }).d;
  }
  const passedItems = scored.filter(x => x.d <= th);
  const passed = passedItems.length;
  const wTotal = scored.reduce((t, x) => t + x.w, 0);
  const wPassed = passedItems.reduce((t, x) => t + x.w, 0);
  const best = Math.min(dists.length ? Math.min(...dists) : Infinity, fusedDist);
  const sorted = [...dists].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : Infinity;
  const ok = best <= strong || fusedDist <= th || (wTotal > 0 && wPassed / wTotal >= ratio && passed >= 1);
  return { ok, best, median, passed, total: scored.length, dists: dists.map(d => Math.round(d * 1000) / 1000),
    fused: Math.round(fusedDist * 1000) / 1000, threshold_used: Math.round(th * 1000) / 1000,
    weighted_ratio: wTotal ? Math.round(wPassed / wTotal * 1000) / 1000 : 0,
    labels_hit: new Set(passedItems.map(x => x.label)).size, low_quality: lowQuality,
    guide: lowQuality ? ['画面质量偏低: 靠近一点','擦净镜头','到明亮均匀光线处','脸完整放进框里'] : undefined,
    fallback: ok ? undefined : ['retry', 'password', 'email'] };
}

/* 平台可用性：总开关 + 子服务在线 */
async function platformReady(switchKey) {
  if (!fOn('face_master_on')) return { ok: false, code: 'FACE_OFF', msg: '人脸功能已关闭，请改用密码验证' };
  if (switchKey && !fOn(switchKey)) return { ok: false, code: 'FACE_OFF', msg: '该人脸功能已关闭，请改用密码验证' };
  if (!(await faceClient.available())) return { ok: false, code: 'FACE_DOWN', msg: '人脸服务暂时不可用，已自动切换为密码/邮箱验证' };
  return { ok: true };
}
function validFrames(frames) {
  return Array.isArray(frames) && frames.length >= 2 && frames.length <= 6 && frames.every(f => typeof f === 'string' && f.length > 100 && f.length < 8 * 1024 * 1024);
}

/* 通用 1:1 核验管线：挑战 → 提取 → 活体 → 与模板取最小距离（距离由 face-svc 计算） */
async function verifyOneToOne({ uid, purpose, challengeId, frames, req, switchKey }) {
  const ready = await platformReady(switchKey);
  if (!ready.ok) return ready;
  if (banned(uid)) { audit(uid, purpose + '_verify', 'banned', req); return { ok: false, code: 'BANNED', msg: '账号已被封禁，人脸功能停用' }; }
  if (attemptLocked(uid, purpose)) return { ok: false, code: 'RETRY_LOCKED', msg: '人脸识别暂时休息 ' + attemptLockLeftMin(uid, purpose) + ' 分钟，可用密码登录', lock_minutes: attemptLockLeftMin(uid, purpose) };
  const ch = takeChallenge(challengeId, purpose);
  if (!ch || (ch.user_id && ch.user_id !== uid)) return { ok: false, code: 'BAD_CHALLENGE', msg: '核验会话已过期，请重新发起' };
  const labels = templateLabels(uid);
  if (!labels) return { ok: false, code: 'NO_TEMPLATE', msg: '尚未录入人脸，请先在人脸设置中录入' };
  if (!validFrames(frames)) return { ok: false, code: 'BAD_FRAMES', msg: '采集数据不完整，请重试' };
  let ext;
  /* (38·M2) 中间帧只取关键点度量（活体判定原料），首末帧才提特征（漂移+比对）：
     省一次特征网推理；往返从最多 7 次（提取+漂移+逐模板距离）降到 3 次。 */
  const useFrames = frames.slice(0, face121.cfg().frames); // v1.21 后台多帧数量 3-6
  /* (1.12.4) 识别率根因整改：旧版只对首末帧提特征比对——首帧刚提示动作未站稳、
   * 末帧正是眨眼/张嘴/转头的变形帧，却拿去和中性正脸模板比，中段中性帧只测
   * 度量被丢弃，系统性拉大距离。现在每一帧都提特征作带标签探针，多帧投票：
   * 任一帧强通过或过半数达标即放行（站长口径「10 个对 5 个就支付」）。
   * 代价是每帧多一次特征网推理（约 +0.6s/帧串行），换来一次通过不再重试 10 次。 */
  const modes = useFrames.map(() => 'full');
  const tExtract0 = Date.now();
  try { ext = await faceClient.extract(useFrames, modes); }
  catch (e) { return { ok: false, code: e.code || 'SVC', msg: e.message }; }
  const extractMs = Date.now() - tExtract0;
  let live = judgeLiveness(ch.action, ext.results);
  if (!live.ok && !face121.cfg().liveness_on && live.code === 'LIVENESS') {
    /* v1.21 后台关闭活体：只做比对（质量/多脸/光线门仍在 judge 内先行判定） */
    const good = (ext.results || []).filter(f => f && !f.error && f.faces && f.faces.length === 1 && f.faces[0].descriptor);
    if (good.length >= 2) live = { ok: true, frameDescs: good.map(f => f.faces[0].descriptor),
      probeMeta: good.map(f => ({ q: qualityOf(f.faces[0].metrics, f.brightness), pose: poseBucket(f.faces[0].metrics.yaw), light: lightBucket(f.brightness), neutral: 60 })) };
  }
  if (!live.ok) {
    audit(uid, purpose + '_verify', live.code === 'LIVENESS' ? 'liveness_block' : 'fail:' + live.code, req);
    face121.noteFail(uid);
    face121.logVerify(uid, purpose, 'fail', live.code === 'LIVENESS' ? 'liveness' : live.code.toLowerCase(), null, { detail: live.msg });
    face121.maybeHard(uid, live.code, null, {}, req);
    return { ok: false, code: live.code, msg: live.msg, retryable: true, fail_category: live.code === 'LIVENESS' ? 'liveness' : 'quality',
      fallback: ['retry', 'password'] };
  }
  // (1.12.4) 多帧投票比对：探针逐帧对标签集，强通过/过半达标即放行
  let vote, probesOut, bestDistOut;
  try {
    const meta = live.probeMeta || live.frameDescs.map((d, i) => ({ q: (live.probeQualities || [])[i] || 0, pose: 'front', light: 'unknown', neutral: 50 }));
    const allProbes = live.frameDescs.map((desc, i) => ({ desc, ...(meta[i] || {}) }));
    /* (v1.13.1) 动作帧只做活体、不参与身份比对：眨眼/张嘴/转头变形帧与中性模板
       天然距离大，混进投票拉低通过率。中性度≥55 的帧作身份探针；不足 2 帧时
       取中性度最高的 2 帧兜底（不放宽阈值）。 */
    probesOut = selectIdentityProbes(allProbes);
    const th = fsetNum('face_threshold', 0.6);
    vote = matchVote(probesOut, labels, { threshold: th, strong: fsetNum('face_strong_threshold', 0.5), voteRatio: fsetNum('face_vote_ratio', 0.5) });
    bestDistOut = vote.best;
    /* 同人一致性：旧版首末帧距离>0.6 直接判换人——做转头/眨眼动作时同人首末帧
     * 本就可能差这么多，等于惩罚配合做动作。现在只在投票也未通过且帧间极不一致
     * （>0.85）时才判换人；投票通过即证明与模板同人，中途换人过不了模板比对。 */
    let drift = 0;
    for (let i = 1; i < probesOut.length; i++) drift = Math.max(drift, euclidLocal(probesOut[0].desc, probesOut[i].desc));
    if (!vote.ok && drift > 0.85) { recordAttemptFail(uid, purpose); audit(uid, purpose + '_verify', 'fail:DRIFT', req); return { ok: false, code: 'DRIFT', msg: '核验过程中人脸不一致，请重试', vote }; }
    if (!vote.ok) {
      face121.noteFail(uid);
      const meta0 = probesOut[0] || {};
      if (face121.classify(vote.best, th) === 'suspicious') {
        face121.logVerify(uid, purpose, 'suspicious', 'suspicious', vote.best, meta0);
        face121.maybeHard(uid, 'suspicious', vote.best, meta0, req);
        audit(uid, purpose + '_verify', 'suspicious', req);
        return { ok: false, code: 'SUSPICIOUS', need_secondary: true, vote, fail_category: 'suspicious',
          msg: '人脸相似度在可疑区间，请改用密码/验证码二次验证，或调整光线角度后重试', fallback: ['password', 'retry'] };
      }
      face121.logVerify(uid, purpose, 'fail', 'mismatch', vote.best, meta0);
      face121.maybeHard(uid, 'mismatch', vote.best, meta0, req);
      const att = recordAttemptFail(uid, purpose);
      audit(uid, purpose + '_verify', 'fail:MISMATCH', req);
      const row = templateRow(uid);
      const close = vote.best <= th + 0.15;
      /* (v1.13.1) 失败原因分布：按探针标签统计主要问题，给具体提示不只说失败 */
      const failReasons = [];
      if (probesOut.some(p => p.light === 'dim')) failReasons.push('光线偏暗');
      if (probesOut.some(p => p.light === 'bright')) failReasons.push('光线过强/逆光');
      if (probesOut.some(p => p.pose && p.pose !== 'front')) failReasons.push('脸角度偏了');
      if (probesOut.some(p => (p.q || 0) < 55)) failReasons.push('画面质量偏低（距离/模糊）');
      if (probesOut.some(p => (p.neutral ?? 50) < 55)) failReasons.push('表情/动作幅度大');
      return { ok: false, code: 'MISMATCH', vote, fail_reasons: failReasons,
        msg: (close ? '差一点就对上了' : '人脸不匹配')
          + (failReasons.length ? '（主要是' + failReasons.join('、') + '）' : '')
          + '：请面向均匀光源、坐正平视、把脸完整放进框里再试一次'
          + ((row && (row.template_v || 1) < 3) ? '；你的模板是旧版，建议在人脸设置里重新录入一次，识别会明显更准' : '')
          + (att.locked ? '；人脸识别暂时休息 ' + att.lock_minutes + ' 分钟，可用密码登录' : ''),
        suggest_reenroll: !!(row && (row.template_v || 1) < 3), fallback: ['retry','password','email'], guide: vote.guide,
        retries_left: Math.max(0, att.max - att.fails) };
    }
  } catch (e) { return { ok: false, code: e.code || 'SVC', msg: e.message }; }
  clearAttempts(uid, purpose);
  audit(uid, purpose + '_verify', 'ok', req);
  face121.logVerify(uid, purpose, 'ok', '', bestDistOut, probesOut[0] || {});
  const adaptAllowed = face121.noteSuccess(uid);
  /* 自适应更新放在成功后、本地 DB 小写，不阻塞核验结果返回路径的判定本身 */
  try {
    const cand = probesOut.map(p => ({ p, d: Math.min(...labels.map(l => euclidLocal(p.desc, l.desc))) }))
      .filter(x => x.d <= 0.55 && (x.p.q || 0) >= 55)
      .sort((a, b) => ((b.p.neutral || 0) - (a.p.neutral || 0)) || (a.d - b.d))[0];
    if (cand && adaptAllowed && adaptTemplate(uid, cand.p.desc, cand.p.q || 0, cand.d, cand.p)) face121.noteAdapted(uid);
  } catch {}
  return { ok: true, extract_ms: extractMs, distance: Math.round(bestDistOut * 1000) / 1000, vote };
}

/* ---------------- 状态与授权 ---------------- */
router.get('/status', auth, (req, res) => {
  const row = templateRow(req.userId);
  const legacy = db.prepare('SELECT enabled FROM face_pay_settings WHERE user_id=?').get(req.userId);
  const u = db.prepare('SELECT face_unlock_required, face_consent_at FROM users WHERE id=?').get(req.userId);
  faceClient.healthFast().then(h => {
    res.json({
      svc_available: h.available, svc_inflight: h.inflight, svc_max_conc: h.max_conc,
      /* (37·J4) 不可用原因细分：unreachable=进程不可达 / 其余=模型错误原文，前端如实显示不给笼统话术 */
      svc_error: h.error || '',
      master_on: fOn('face_master_on'), login_on: fOn('face_login_on'), recover_on: fOn('face_recover_on'),
      pay_on: fOn('face_pay_on'), guard_on: fOn('face_guard_on'), stock_on: fOn('face_stock_on'), trade_on: fOn('face_trade_on'),
      game_on: fOn('face_game_on'), admin_on: fOn('face_admin_on'), fraud_on: fOn('face_fraud_on'),
      has_template: !!(row && row.template_enc),
      created_at: row ? Math.max(row.created_at || 0, row.updated_at || 0) : 0, /* (v1.23.2) 重新录入时间：存量行 created_at 旧、updated_at 新，取大者 */
      updated_at: row ? (row.updated_at || 0) : 0,
      template_version: row && row.template_enc ? 'v1' : '',
      storage: 'server', // (29) 云端模板自检：模板只存服务端加密字段，本机不保存、无法在本机修改
      storage_note: '人脸特征模板 AES-256-GCM 加密存储于云端，本机不保存。日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。',
      enable_login: !!(row && row.enable_login), enable_pay: !!(row && row.enable_pay), enable_guard: !!(row && row.enable_guard),
      template_quality: row ? (row.quality || 0) : 0, template_frames: row ? (row.frame_count || 0) : 0,
      suggest_reenroll: !!(row && row.template_enc && ((row.template_v || 1) < 3 || (row.quality || 0) < 60)),
      template_labels: row && row.template_enc ? (templateLabels(req.userId) || []).length : 0,
      suggest_reenroll_note: '重新录入一次可生成标签化多帧模板（多帧投票比对），识别更准更快',
      legacy_pay_enabled: !!(legacy && legacy.enabled),
      consent_at: u ? (u.face_consent_at || 0) : 0,
      unlock_required: !!(u && u.face_unlock_required),
      threshold: fsetNum('face_threshold', 0.6),
      small_amt_cents: fsetNum('face_small_amt_cents', 10000),
      enc_key_source: encKey().source,
      /* (v1.23.2) 旧模板解不开=密钥已变更：前端提示删净后重录；删除/重录均不解密旧模板 */
      template_key_mismatch: !!(row && row.template_enc && !decryptLabels(row.template_enc)),
    });
  });
});

router.post('/consent', auth, (req, res) => {
  if (req.body.agree !== true) return res.status(400).json({ msg: '需手动点选同意后才能使用人脸功能' });
  db.prepare('UPDATE users SET face_consent_at=? WHERE id=?').run(Date.now(), req.userId);
  audit(req.userId, 'consent', 'ok', req);
  res.json({ ok: true, consent_at: Date.now() });
});

/* 挑战：登录后用途（pay/guard/stock/admin/privacy/unlock/enroll） */
router.post('/challenge', auth, (req, res) => {
  const purpose = String(req.body.purpose || '');
  if (!['pay', 'guard', 'stock', 'admin', 'privacy', 'unlock', 'enroll'].includes(purpose)) return res.status(400).json({ msg: '用途不正确' });
  res.json(createChallenge({ uid: req.userId, purpose }));
});
/* 挑战：公开用途（login/recover，需带账号） */
router.post('/challenge/public', pubLimit(30), (req, res) => {
  const purpose = String(req.body.purpose || '');
  if (!['login', 'recover', 'unlock'].includes(purpose)) return res.status(400).json({ msg: '用途不正确' });
  const account = String(req.body.account || '').slice(0, 60);
  if (purpose === 'login' && !account) return res.status(400).json({ msg: '请先填写账号' });
  res.json(createChallenge({ uid: 0, account, purpose }));
});

/* ---------------- 录入（三角度 + 活体） ---------------- */
router.post('/enroll', auth, async (req, res) => {
  const ready = await platformReady();
  if (!ready.ok) return res.status(503).json(ready);
  const u = db.prepare('SELECT face_consent_at FROM users WHERE id=?').get(req.userId);
  if (!u || !u.face_consent_at) return res.status(400).json({ code: 'NO_CONSENT', msg: '请先阅读并同意人脸信息授权说明' });
  if (banned(req.userId)) return res.status(403).json({ msg: '账号已被封禁，人脸功能停用' });
  // 录入前验支付密码（与开通扫脸同一口径，防他人拿机偷录）。
  // (38·N2) 同流程只验一次：5 分钟敏感验证窗口票据（/pw-window 签发）可代替本次输密。
  const { checkPayPw } = require('./wallet');
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '请先设置支付密码，再录入人脸' });
  if (!windowValid(req.userId, req.body.window_token, req, req.body.device_id)) {
    const pw = checkPayPw(req.userId, String(req.body.payPassword || req.body.pay_password || ''));
    if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  }
  const ch = takeChallenge(req.body.challenge_id, 'enroll');
  if (!ch || ch.user_id !== req.userId) return res.status(400).json({ msg: '录入会话已过期，请重新发起' });
  const frames = req.body.frames, angles = req.body.angles;
  if (!validFrames(frames) || !validFrames(angles) || angles.length < 3) return res.status(400).json({ msg: '采集数据不完整（需活体帧 + 至少三个角度）' });
  let extLive, extAngles;
  // (29) Face ID 式录入共 5 个角度（正/左/右/上/下）：全部提取并入模板增强（此前只取前 3 个）
  // (38·M) 活体帧与角度帧合并为一次提取（原为两次串行往返）；一致性改一次批量距离。
  try {
    const anglesUse = angles.slice(0, 5);
    const all = await faceClient.extract([...frames, ...anglesUse]);
    extLive = { results: all.results.slice(0, frames.length) };
    extAngles = { results: all.results.slice(frames.length) };
  }
  catch (e) { return res.status(e.code === 'FACE_BUSY' ? 429 : 503).json({ code: e.code, msg: e.message }); }
  const live = judgeLiveness(ch.action, extLive.results);
  if (!live.ok) { audit(req.userId, 'enroll', 'fail:' + live.code, req); return res.status(400).json({ code: live.code, msg: live.msg }); }
  const descs = [];
  for (const r of extAngles.results) {
    if (!r || !r.faces || r.faces.length !== 1) { audit(req.userId, 'enroll', 'fail:ANGLE_FACE', req); return res.status(400).json({ msg: '角度采集需每个角度只有一张清晰人脸，请重试' }); }
    descs.push(r.faces[0].descriptor);
  }
  // 三角度同人一致性（防拿三张不同照片拼模板）——(38·M) 一次批量距离算完
  try {
    const ds = await faceClient.distances(descs[0], [...descs.slice(1), live.probe]);
    for (let i = 0; i < descs.length - 1; i++) {
      if (ds[i] == null || ds[i] > 0.75) { audit(req.userId, 'enroll', 'fail:ANGLE_DRIFT', req); return res.status(400).json({ msg: '各角度的人脸不一致，请由本人重新录入' }); }
    }
    const dl = ds[descs.length - 1];
    if (dl == null || dl > 0.75) { audit(req.userId, 'enroll', 'fail:LIVE_DRIFT', req); return res.status(400).json({ msg: '活体帧与录入角度不一致，请重试' }); }
  } catch (e) { return res.status(503).json({ code: e.code, msg: e.message }); }
  const builtOld = buildTemplate(descs.map(d => ({ desc: d, q: 60 })));
  const now = Date.now();
  const prev = templateRow(req.userId);
  db.prepare(`INSERT INTO user_face_template(user_id, template_enc, enable_login, enable_pay, enable_guard, created_at, updated_at, quality, frame_count, template_v)
    VALUES (?,?,?,?,?,?,?,?,?,3) ON CONFLICT(user_id) DO UPDATE SET template_enc=excluded.template_enc, created_at=excluded.created_at, updated_at=excluded.updated_at, quality=excluded.quality, frame_count=excluded.frame_count, template_v=3`)
    .run(req.userId, encryptLabels(builtOld.labels), prev ? prev.enable_login : 0, prev ? prev.enable_pay : 0, prev ? prev.enable_guard : 0, now, now, builtOld.quality, builtOld.frames);
  audit(req.userId, 'enroll', 'ok', req);
  res.json({ ok: true, has_template: true, note: '模板已加密保存于服务端；原图未保存' });
});

/* ---------------- (38·N2) 敏感验证窗口接口 ---------------- */
router.post('/pw-window', auth, (req, res) => {
  const { checkPayPw } = require('./wallet');
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '请先设置支付密码' });
  const pw = checkPayPw(req.userId, String(req.body.payPassword || req.body.pay_password || ''));
  if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  const token = issueWindow(req.userId, req, req.body.device_id);
  audit(req.userId, 'pw_window', 'issued', req);
  res.json({ ok: true, window_token: token, expires_in: 300 });
});
router.get('/pw-window/status', auth, (req, res) => {
  const tok = String(req.headers['x-pw-window'] || req.query.t || '');
  const dev = String(req.headers['x-device-id'] || req.query.d || '');
  const st = windowStatus(req.userId, tok, req, dev);
  res.json(st);
});

/* ---------------- (38·M1/O) 连续采集录入会话：服务端落盘（加密特征）+ 幂等 + 可恢复 ----------------
 * 与旧 /enroll 的区别：不再要求前端攒齐 5 段一次提交。帧分批上传（边采边提），服务端
 * 按 yaw/pitch 分桶自动挑每角度最佳帧，特征以 AES-256-GCM 加密暂存（原始照片不落盘），
 * TTL 30 分钟；任一步失败进度不清零，重进页面凭 session_id 查状态续录缺失角度。
 * 活体融进连续采集：必须同时采到左转与右转桶（转头动作本身即活体证据），比对阈值不动。 */
db.exec(`CREATE TABLE IF NOT EXISTS face_enroll_sessions (
  id TEXT PRIMARY KEY, user_id INTEGER DEFAULT 0, status TEXT DEFAULT 'collecting',
  angles_enc TEXT DEFAULT '', base_yaw REAL DEFAULT 0, base_pitch REAL DEFAULT 0, has_base INTEGER DEFAULT 0,
  stats TEXT DEFAULT '{}', idem_key TEXT DEFAULT '', result TEXT DEFAULT '',
  created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0
)`);
function encJson(obj) {
  const { key } = encKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
function decJson(enc) {
  try {
    const [v, ivB, tagB, ctB] = String(enc || '').split(':');
    if (v !== 'v1') return null;
    const { key } = encKey();
    const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64'));
    dec.setAuthTag(Buffer.from(tagB, 'base64'));
    return JSON.parse(Buffer.concat([dec.update(Buffer.from(ctB, 'base64')), dec.final()]).toString('utf8'));
  } catch { return null; }
}
function sessionRow(id, uid) {
  const r = db.prepare('SELECT * FROM face_enroll_sessions WHERE id=?').get(String(id || ''));
  return r && r.user_id === uid ? r : null;
}
function sessionAngles(r) { return r && r.angles_enc ? (decJson(r.angles_enc) || {}) : {}; }
const ANGLE_KEYS = ['front', 'left', 'right', 'up', 'down'];
function angleBucket(m, base) {
  /* (38·M1 复核) 角度容差放宽：实测真人轻微转头（及等效剪切 ±0.30）yaw 位移仅约 0.05–0.07，
     原 0.09 门槛会把正常配合判成「角度不够」反复补录。放宽的是录入分桶容差，不是比对阈值（0.6 不动）。 */
  const dy = m.yaw - base.yaw, dp = m.pitch - base.pitch;
  if (dy <= -0.045) return 'left';
  if (dy >= 0.045) return 'right';
  if (dp <= -0.055) return 'up';
  if (dp >= 0.055) return 'down';
  if (Math.abs(dy) <= 0.045 && Math.abs(dp) <= 0.07) return 'front';
  return null;
}
function sessionStats(r) { try { return JSON.parse(r.stats || '{}'); } catch { return {}; } }
function sessionLiveOk(r, angles, stats) {
  // (1.11.2) 新口径：正脸 + 一个活体动作即完成；旧会话已采到左+右转的也算活体已过（迁移兼容）
  return !!(stats.live_ok || (angles.left && angles.right));
}
function frontCands(angles) {
  if (Array.isArray(angles.fronts) && angles.fronts.length) return angles.fronts;
  if (angles.front && angles.front.desc) return [{ desc: angles.front.desc, q: angles.front.q || 50 }]; // 旧会话兼容
  return [];
}
function sessionPublic(r) {
  const angles = sessionAngles(r);
  const stats = sessionStats(r);
  const liveOk = sessionLiveOk(r, angles, stats);
  const fc = frontCands(angles).length;
  const have = [];
  if (fc >= ENROLL_FRONT_NEED) have.push('front');
  if (liveOk) have.push('live');
  const missing = ['front', 'live'].filter(k => !have.includes(k));
  return { session_id: r.id, status: r.status, have, missing, live_ok: liveOk, front_count: fc, front_need: ENROLL_FRONT_NEED, action: stats.action || 'blink', expires_at: r.expires_at };
}

router.post('/enroll/session/start', auth, async (req, res) => {
  const ready = await platformReady();
  if (!ready.ok) return res.status(503).json(ready);
  const u = db.prepare('SELECT face_consent_at FROM users WHERE id=?').get(req.userId);
  if (!u || !u.face_consent_at) return res.status(400).json({ code: 'NO_CONSENT', msg: '请先阅读并同意人脸信息授权说明' });
  if (banned(req.userId)) return res.status(403).json({ msg: '账号已被封禁，人脸功能停用' });
  const { checkPayPw } = require('./wallet');
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '请先设置支付密码，再录入人脸' });
  if (!windowValid(req.userId, req.body.window_token, req, req.body.device_id)) {
    const pw = checkPayPw(req.userId, String(req.body.payPassword || req.body.pay_password || ''));
    if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  }
  db.prepare('DELETE FROM face_enroll_sessions WHERE user_id=? AND expires_at<?').run(req.userId, Date.now());
  const id = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const acts = face121.cfg().liveness_actions; const pool = acts.length ? acts : ACTIONS; const action = pool[Math.floor(Math.random() * pool.length)];
  db.prepare('INSERT INTO face_enroll_sessions(id, user_id, status, stats, created_at, updated_at, expires_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, req.userId, 'collecting', JSON.stringify({ action }), now, now, now + 30 * 60000);
  const ch = createChallenge({ uid: req.userId, purpose: 'enroll' });
  audit(req.userId, 'enroll_session', 'start', req);
  res.json({ ok: true, session_id: id, challenge_id: ch.challenge_id, action, expires_in: 1800 });
});

router.post('/enroll/session/frames', auth, async (req, res) => {
  const ready = await platformReady();
  if (!ready.ok) return res.status(503).json(ready);
  const r = sessionRow(req.body.session_id, req.userId);
  if (!r) return res.status(404).json({ code: 'NO_SESSION', msg: '录入会话不存在或已失效，请重新开始' });
  if (r.expires_at <= Date.now()) return res.status(400).json({ code: 'SESSION_EXPIRED', msg: '录入会话已过期，请重新开始' });
  if (r.status === 'done') return res.json({ ok: true, ...sessionPublic(r), note: '已完成录入' });
  const frames = req.body.frames;
  if (!Array.isArray(frames) || !frames.length || frames.length > 12 || !frames.every(f => typeof f === 'string' && f.length > 100 && f.length < 8 * 1024 * 1024)) {
    return res.status(400).json({ msg: '帧数据不合法' });
  }
  /* (1.11.2) 录入简化：只需「一张合格正脸 + 一个活体动作」。旧版要集齐正/左/右三角度，
   * 真机上采帧被服务端提取阻塞、提示时间轴与实际采集脱节，转了头也采不到，识别率差。
   * 现在：全批只测关键点（metrics，快），动作按全程度量极值判定（眨眼看开合、张嘴看
   * 口型变化、转头看 yaw 变化，任一自然动作达标即过，提示动作只是引导）；只对正脸帧
   * 与动作帧补提特征入模板。原始照片不落盘，特征加密暂存口径不变。 */
  let ext;
  try { ext = await faceClient.extract(frames, frames.map(() => 'metrics')); }
  catch (e) { return res.status(e.code === 'FACE_BUSY' ? 429 : 503).json({ code: e.code, msg: e.message }); }
  const angles = sessionAngles(r);
  const stats = sessionStats(r);
  const t0 = Date.now();
  const range = stats.range || {};
  let frontPick = null, livePick = null, diversePick = null, guide = 'ok';
  const updRange = (k, v) => { range[k + 'Min'] = range[k + 'Min'] == null ? v : Math.min(range[k + 'Min'], v); range[k + 'Max'] = range[k + 'Max'] == null ? v : Math.max(range[k + 'Max'], v); };
  ext.results.forEach((fr, idx) => {
    if (!fr || fr.error) { stats.bad_frame = (stats.bad_frame || 0) + 1; return; }
    if (!fr.faces || fr.faces.length === 0) { stats.no_face = (stats.no_face || 0) + 1; guide = 'noface'; return; }
    if (fr.faces.length > 1) { stats.multi_face = (stats.multi_face || 0) + 1; guide = 'multi'; return; }
    if (typeof fr.brightness === 'number' && fr.brightness >= 0 && fr.brightness < 25) { stats.dark = (stats.dark || 0) + 1; guide = 'dark'; return; }
    const m = fr.faces[0].metrics;
    const q = qualityOf(m, fr.brightness);
    updRange('ear', m.ear); updRange('mar', m.mar); updRange('yaw', m.yaw); updRange('pitch', m.pitch);
    /* (1.11.4) 正脸候选多帧收集：质量达标才入选，每批取最优一帧补提特征，
       集齐 3 帧才算正脸完成（旧版 1 帧就完成，模糊/远帧直接进模板）。 */
    if (Math.abs(m.yaw - 0.5) <= 0.09) {
      if (q < ENROLL_QUALITY_MIN || (m.sharp != null && m.sharp < ENROLL_SHARP_MIN) || (m.faceRatio || 0.4) < 0.22) { guide = (m.sharp != null && m.sharp < ENROLL_SHARP_MIN) ? 'blur' : ((m.faceRatio || 0.4) < 0.22 ? 'far' : 'lowq'); stats.lowq = (stats.lowq || 0) + 1; }
      else if (frontCands(angles).length < ENROLL_FRONT_MAX && (!frontPick || q > frontPick.q)) frontPick = { idx, q };
    }
    /* (1.12.4) 多样性标签：轻微侧脸帧（yaw 偏移 0.09–0.18）质量合格也收进模板集，
       验证时用户不可能每次都正对镜头，模板只有正脸是识别率低的主因之一 */
    const yawOff = Math.abs(m.yaw - 0.5);
    if (yawOff > 0.09 && yawOff <= 0.18 && q >= ENROLL_QUALITY_MIN && (angles.diverse || []).length < 2
        && (!diversePick || q > diversePick.q)) diversePick = { idx, q, pose: poseBucket(m.yaw), light: lightBucket(fr.brightness) };
    if (!livePick || q > livePick.q) livePick = { idx, q };
  });
  stats.range = range;
  if (!stats.live_ok) {
    const blinkOk = range.earMax >= 0.16 && range.earMin != null && range.earMin <= range.earMax * 0.76;
    const mouthOk = range.marMax >= 0.22 && range.marMin != null && (range.marMax - range.marMin) >= 0.09;
    const turnOk = range.yawMax != null && (range.yawMax - range.yawMin) >= 0.045;
    const nodOk = range.pitchMax != null && (range.pitchMax - range.pitchMin) >= 0.04;
    if (blinkOk || mouthOk || turnOk || nodOk) {
      stats.live_ok = true;
      stats.live_action = blinkOk ? 'blink' : mouthOk ? 'mouth' : turnOk ? 'turn' : 'nod';
    }
  }
  const picks = {};
  if (frontPick) picks.front = frontPick;
  if (diversePick && (!frontPick || diversePick.idx !== frontPick.idx)) picks.diverse = diversePick;
  /* 活体帧特征只做同人一致性校验，不再进模板（眨眼/张嘴帧表情变形，污染模板） */
  if (stats.live_ok && livePick && !angles.live && (!frontPick || livePick.idx !== frontPick.idx)) picks.live = livePick;
  const pickKeys = Object.keys(picks);
  if (pickKeys.length) {
    let full;
    try { full = await faceClient.extract(pickKeys.map(k => frames[picks[k].idx])); }
    catch (e) { return res.status(e.code === 'FACE_BUSY' ? 429 : 503).json({ code: e.code, msg: e.message }); }
    pickKeys.forEach((k, i) => {
      const fr = full.results[i];
      const desc = fr && fr.faces && fr.faces.length === 1 ? fr.faces[0].descriptor : null;
      if (!desc) { stats.no_desc = (stats.no_desc || 0) + 1; return; }
      if (k === 'front') {
        const fronts = frontCands(angles);
        if (!fronts.some(c => euclidLocal(c.desc, desc) < 0.05)) fronts.push({ desc, q: picks[k].q, pose: 'front', light: 'normal' }); // 近重复帧不凑数
        angles.fronts = fronts.sort((a, b) => b.q - a.q).slice(0, ENROLL_FRONT_MAX);
        angles.front = angles.fronts[0];
      } else if (k === 'diverse') {
        const dv = Array.isArray(angles.diverse) ? angles.diverse : [];
        if (!dv.some(c => euclidLocal(c.desc, desc) < 0.08)) dv.push({ desc, q: picks[k].q, pose: picks[k].pose, light: picks[k].light, src: 'enroll' });
        angles.diverse = dv.slice(0, 2);
      } else angles[k] = { desc, q: picks[k].q };
    });
  }
  stats.last_batch_ms = Date.now() - t0;
  db.prepare('UPDATE face_enroll_sessions SET angles_enc=?, stats=?, updated_at=? WHERE id=?')
    .run(encJson(angles), JSON.stringify(stats), Date.now(), r.id);
  const r2 = sessionRow(r.id, req.userId);
  res.json({ ok: true, ...sessionPublic(r2), guide, stats: { no_face: stats.no_face || 0, dark: stats.dark || 0, lowq: stats.lowq || 0, live_action: stats.live_action || '' } });
});

router.post('/enroll/session/finalize', auth, async (req, res) => {
  const r = sessionRow(req.body.session_id, req.userId);
  if (!r) return res.status(404).json({ code: 'NO_SESSION', msg: '录入会话不存在或已失效，请重新开始' });
  const idem = String(req.body.idempotency_key || '');
  if (r.status === 'done') {
    // 幂等：同键重提交直接回同一结果，不重复建模
    let stored = null; try { stored = JSON.parse(r.result || 'null'); } catch {}
    if (stored) return res.json({ ...stored, idempotent: true });
    return res.json({ ok: true, has_template: true, idempotent: true });
  }
  if (r.expires_at <= Date.now()) return res.status(400).json({ code: 'SESSION_EXPIRED', msg: '录入会话已过期，请重新开始' });
  const angles = sessionAngles(r);
  const stats = sessionStats(r);
  const fronts = frontCands(angles);
  const missing = [];
  if (fronts.length < ENROLL_FRONT_NEED) missing.push('front');
  if (!sessionLiveOk(r, angles, stats)) missing.push('live');
  if (missing.length) {
    return res.status(400).json({ code: 'ANGLE_MISSING', missing, front_count: fronts.length, front_need: ENROLL_FRONT_NEED, msg: '还差' + missing.map(k => ({ front: `清晰正脸（已采 ${fronts.length}/${ENROLL_FRONT_NEED} 帧，保持正对镜头）`, live: '一个活体动作（眨眼/张嘴/微转头）' }[k])).join('和') + '，接着做即可，不用重头再来' });
  }
  /* 同人一致性：各正脸帧互距 + 活体帧与正脸比对（活体帧不入模板） */
  for (let i = 1; i < fronts.length; i++) {
    if (euclidLocal(fronts[0].desc, fronts[i].desc) > 0.75) { audit(req.userId, 'enroll_session', 'fail:ANGLE_DRIFT', req); return res.status(400).json({ code: 'ANGLE_DRIFT', msg: '录入画面的人脸不一致，请由本人重新录入' }); }
  }
  if (angles.live && angles.live.desc && Math.min(...fronts.map(c => euclidLocal(c.desc, angles.live.desc))) > 0.75) {
    audit(req.userId, 'enroll_session', 'fail:LIVE_DRIFT', req);
    return res.status(400).json({ code: 'ANGLE_DRIFT', msg: '活体动作帧与正脸不一致，请由本人重新录入' });
  }
  const diverse = Array.isArray(angles.diverse) ? angles.diverse : [];
  const built = buildTemplate([...fronts, ...diverse]);
  if (!built) return res.status(400).json({ msg: '模板生成失败，请重新录入' });
  const now = Date.now();
  const prev = templateRow(req.userId);
  db.prepare(`INSERT INTO user_face_template(user_id, template_enc, enable_login, enable_pay, enable_guard, created_at, updated_at, quality, frame_count, template_v)
    VALUES (?,?,?,?,?,?,?,?,?,3) ON CONFLICT(user_id) DO UPDATE SET template_enc=excluded.template_enc, created_at=excluded.created_at, updated_at=excluded.updated_at, quality=excluded.quality, frame_count=excluded.frame_count, template_v=3`)
    .run(req.userId, encryptLabels(built.labels), prev ? prev.enable_login : 0, prev ? prev.enable_pay : 0, prev ? prev.enable_guard : 0, now, now, built.quality, built.frames);
  const result = { ok: true, has_template: true, quality: built.quality, frames: built.frames, labels: built.labels.length, note: '标签化多帧模板已加密保存于服务端；原图未保存' };
  db.prepare('UPDATE face_enroll_sessions SET status=?, idem_key=?, result=?, updated_at=? WHERE id=?')
    .run('done', idem, JSON.stringify(result), now, r.id);
  audit(req.userId, 'enroll_session', 'ok', req);
  res.json(result);
});

router.get('/enroll/session/:id', auth, (req, res) => {
  const r = sessionRow(req.params.id, req.userId);
  if (!r) return res.status(404).json({ code: 'NO_SESSION', msg: '录入会话不存在或已失效' });
  let stats = {}; try { stats = JSON.parse(r.stats || '{}'); } catch {}
  res.json({ ok: true, ...sessionPublic(r), stats, expired: r.expires_at <= Date.now() });
});

/* ---------------- 通用核验（登录态用途）→ 一次性 ticket ---------------- */
router.post('/verify', auth, async (req, res) => {
  const purpose = String(req.body.purpose || '');
  if (!['pay', 'guard', 'stock', 'admin', 'privacy', 'unlock'].includes(purpose)) return res.status(400).json({ msg: '用途不正确' });
  const sw = { pay: 'face_pay_on', stock: 'face_stock_on', admin: 'face_admin_on' }[purpose] || null;
  const r = await verifyOneToOne({ uid: req.userId, purpose, challengeId: req.body.challenge_id, frames: req.body.frames, req, switchKey: sw });
  if (!r.ok) return res.status(r.code === 'FACE_DOWN' || r.code === 'FACE_OFF' ? 503 : r.code === 'RETRY_LOCKED' ? 429 : 400).json(r);
  if (purpose === 'unlock') db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(req.userId);
  const ticket = issueTicket(req.userId, purpose);
  res.json({ ok: true, ticket, expires_in: 180, extract_ms: r.extract_ms || null });
});

/* ---------------- (39) 人脸转账票据：绑定账号+收款人+金额的一次性凭证 ----------------
 * 与通用 face ticket 的区别：ticket 只证明「刚过了一次人脸核验」；本票据把核验结果与
 * 一笔具体转账绑定（to_id + amount_cents 一并落库），钱包转账接口消费时逐项核对——
 * 改金额、换收款人、重放，全部失效。有效期 3 分钟，消费即焚。 */
db.exec(`CREATE TABLE IF NOT EXISTS face_transfer_proofs (
  token TEXT PRIMARY KEY, user_id INTEGER DEFAULT 0, to_id INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0,
  expires_at INTEGER DEFAULT 0, used INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0
)`);
router.post('/transfer-proof', auth, async (req, res) => {
  const toId = Number(req.body.to);
  const amount = Number(req.body.amount_cents);
  if (!toId || toId === req.userId) return res.status(400).json({ msg: '收款人不正确' });
  if (!Number.isInteger(amount) || amount <= 0) return res.status(400).json({ msg: '金额不正确' });
  const row = templateRow(req.userId);
  if (!row || !row.template_enc) return res.status(400).json({ code: 'NO_TEMPLATE', msg: '尚未录入人脸，请先在人脸设置中录入' });
  if (!row.enable_pay) return res.status(403).json({ code: 'FACE_PAY_OFF', msg: '扫脸支付未开启' });
  if (!consumeTicket(String(req.body.face_ticket || ''), req.userId, 'pay')) {
    return res.status(400).json({ code: 'FACE_TICKET_REQUIRED', msg: '缺少服务端人脸核验凭证，请重新扫脸' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO face_transfer_proofs(token, user_id, to_id, amount_cents, expires_at, used, created_at) VALUES (?,?,?,?,?,0,?)')
    .run(token, req.userId, toId, amount, Date.now() + 3 * 60000, Date.now());
  audit(req.userId, 'transfer_proof', 'issued', req);
  res.json({ ok: true, proof: token, expires_in: 180 });
});
function consumeTransferProof(token, uid, toId, amountCents) {
  if (!token || typeof token !== 'string') return false;
  const r = db.prepare('SELECT * FROM face_transfer_proofs WHERE token=? AND user_id=? AND used=0 AND expires_at>?').get(token, uid, Date.now());
  if (!r) return false;
  if (r.to_id !== Number(toId) || r.amount_cents !== Number(amountCents)) return false; // 绑定要素不符：不消费，防试探
  db.prepare('UPDATE face_transfer_proofs SET used=1 WHERE token=?').run(token);
  return true;
}

/* ---------------- ① 扫脸登录 / ⑩ 防盗解锁（公开，凭账号 + 人脸） ---------------- */
/* (39) 人脸登录签发与密码登录同规格的令牌对：短效 access(2h) + refresh(30 天，哈希落库、
   轮换、重放废全族，见 utils/tokens）。旧实现签 7 天裸 JWT：不过期轮换、登出不掉、
   与全局令牌体系脱节，本轮收口。 */
function issueLoginToken(user) {
  return require('../utils/tokens').issuePair(user);
}
/* (39) 公开人脸接口 IP 限流（内存滑窗，单进程架构与 WS ticket 同口径）：
   人脸登录已有「账号级连错锁定」（face_attempts），本限流补 IP 维度，防换账号撞库/刷挑战。 */
const pubHits = new Map();
function pubLimit(maxPerMin) {
  return (req, res, next) => {
    const ip = req.ip || '';
    const nowMs = Date.now();
    const arr = (pubHits.get(ip) || []).filter(t => nowMs - t < 60000);
    arr.push(nowMs);
    pubHits.set(ip, arr);
    if (pubHits.size > 5000) { for (const [k, v] of pubHits) if (!v.length || nowMs - v[v.length - 1] > 60000) pubHits.delete(k); }
    if (arr.length > maxPerMin) return res.status(429).json({ msg: '操作太频繁，请 1 分钟后再试', code: 'RATE_LIMITED' });
    next();
  };
}
function publicUserLite(u) {
  return { id: u.id, account: u.account, username: u.username, avatar: u.avatar, role: u.role, custom_id: u.custom_id || '' };
}
async function faceLoginFlow(req, res, purpose) {
  const account = String(req.body.account || '').trim();
  if (!account) return res.status(400).json({ msg: '请先填写账号' });
  let user = db.prepare('SELECT * FROM users WHERE account=?').get(account);
  if (!user && account.includes('@')) user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(account.toLowerCase());
  // 账号不存在与未录入人脸返回同一文案，防枚举
  if (!user || !hasTemplate(user.id)) { audit(user ? user.id : 0, purpose, 'fail:NO_TEMPLATE', req); return res.status(400).json({ msg: '该账号未开通扫脸登录，请用密码登录' }); }
  if (user.status === 'banned') return res.status(403).json({ msg: '账号已被封禁' });
  if (user.status !== 'active') return res.status(403).json({ msg: '账号已注销或不可用' });
  if (purpose === 'login') {
    const row = templateRow(user.id);
    if (!row.enable_login && !user.face_unlock_required) return res.status(400).json({ msg: '该账号未开启扫脸登录，请用密码登录' });
  }
  if (purpose === 'unlock') {
    /* (1.12.3) 扫脸只是可选登录方式：不再有「旧冻结口径」；存量冻结状态部署迁移已解除 */
    if (!user.face_unlock_required) return res.status(400).json({ msg: '当前账号无需人脸解锁，请直接用密码登录' });
  }
  const r = await verifyOneToOne({ uid: user.id, purpose, challengeId: req.body.challenge_id, frames: req.body.frames, req, switchKey: purpose === 'login' ? 'face_login_on' : 'face_fraud_on' });
  if (!r.ok) {
    /* (1.12.3) 人脸失败只计入人脸通道计数（50 次封 1 分钟，见 recordAttemptFail）；
       质量/活体没看清不计数；绝不冻结账号、不影响密码登录。 */
    return res.status(r.code === 'RETRY_LOCKED' ? 429 : 400).json(r);
  }
  // 陌生设备（新 IP+UA 组合）扫脸登录成功 → 邮件风险告警
  const seen = db.prepare('SELECT id FROM login_logs WHERE user_id=? AND ip=? AND ua=?').get(user.id, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120));
  db.prepare('INSERT INTO login_logs(user_id, ip, ua, created_at) VALUES (?,?,?,?)').run(user.id, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120), Date.now());
  if (!seen) { try { require('./email').notifyUser(user.id, '陌生设备扫脸登录提醒', '你的账号刚刚在一台新设备上通过扫脸登录。如非本人操作，请立刻修改密码。'); } catch {} }
  if (user.face_unlock_required) db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(user.id);
  audit(user.id, purpose, 'login_ok', req);
  try { require('./v114').recordReport(req, user.id, req.body || {}, 'face_login', { account: user.account }); } catch {} // (v1.14.0) 人脸登录节点静默上报
  const pair = issueLoginToken(user);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken);
  res.json({ token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken), refreshExpiresIn: pair.refreshExpiresIn, user: publicUserLite(user) });
}
router.post('/login', pubLimit(20), (req, res) => faceLoginFlow(req, res, 'login'));
router.post('/unlock-login', pubLimit(20), (req, res) => faceLoginFlow(req, res, 'unlock'));

/* ---------------- ② 人脸找回（1:N 严阈值 + 命中后邮箱确认码才可重置） ---------------- */
router.post('/recover', pubLimit(10), async (req, res) => {
  const ready = await platformReady('face_recover_on');
  if (!ready.ok) return res.status(503).json(ready);
  const ch = takeChallenge(req.body.challenge_id, 'recover');
  if (!ch) return res.status(400).json({ msg: '核验会话已过期，请重新发起' });
  if (!validFrames(req.body.frames)) return res.status(400).json({ msg: '采集数据不完整，请重试' });
  let ext;
  try { ext = await faceClient.extract(req.body.frames); } catch (e) { return res.status(e.code === 'FACE_BUSY' ? 429 : 503).json({ code: e.code, msg: e.message }); }
  const live = judgeLiveness(ch.action, ext.results);
  if (!live.ok) { audit(0, 'recover', 'fail:' + live.code, req); return res.status(400).json({ code: live.code, msg: live.msg }); }
  const rows = db.prepare("SELECT user_id, template_enc FROM user_face_template WHERE template_enc<>''").all();
  const candidates = [];
  for (const r of rows) { const labels = decryptLabels(r.template_enc); if (labels && labels.length) candidates.push({ id: r.user_id, descs: labels.map(l => l.desc) }); }
  if (!candidates.length) { audit(0, 'recover', 'fail:EMPTY', req); return res.status(400).json({ msg: '未找到匹配的人脸记录，请改用邮箱找回' }); }
  let m;
  try { m = await faceClient.match(live.probe, candidates); } catch (e) { return res.status(503).json({ code: e.code, msg: e.message }); }
  const th = fsetNum('face_recover_threshold', 0.5);
  const margin = m.best && m.second ? m.second.distance - m.best.distance : 1;
  if (!m.best || m.best.distance > th || margin < 0.05) {
    audit(m.best ? m.best.id : 0, 'recover', 'fail:NO_MATCH', req);
    return res.status(400).json({ msg: '未找到足够可信的匹配记录，请改用邮箱找回' });
  }
  const uid = m.best.id;
  const u = db.prepare('SELECT email, email_verified, status FROM users WHERE id=?').get(uid);
  if (!u || u.status !== 'active') { audit(uid, 'recover', 'fail:INACTIVE', req); return res.status(400).json({ msg: '未找到足够可信的匹配记录，请改用邮箱找回' }); }
  if (!u.email || !u.email_verified) { audit(uid, 'recover', 'fail:NO_EMAIL', req); return res.status(400).json({ msg: '该账号未绑定已验证邮箱，无法完成人脸找回，请联系站长' }); }
  // 命中只发确认码：必须再过邮箱验证码这一关，沿用既有 /api/account/email/reset 完成重置（防误识盗号）
  try {
    const emailMod = require('./email');
    const rate = emailMod.sendRateOk ? emailMod.sendRateOk(u.email, uid, req.ip) : { ok: true };
    if (!rate.ok) return res.status(429).json({ msg: rate.msg });
    await emailMod.issueCode(u.email, 'reset', uid, req);
  } catch { return res.status(500).json({ msg: '确认码发送失败，请改用邮箱找回' }); }
  audit(uid, 'recover', 'code_sent', req);
  res.json({ ok: true, email_masked: require('./email').maskEmail(u.email), note: '人脸匹配成功，还需输入发送到绑定邮箱的确认码才能重置密码' });
});

/* ---------------- 设置开关 / 删除模板 ---------------- */
router.post('/settings', auth, (req, res) => {
  const row = templateRow(req.userId);
  if (!row || !row.template_enc) return res.status(400).json({ msg: '请先录入人脸' });
  const sets = [], vals = [];
  for (const k of ['enable_login', 'enable_pay', 'enable_guard']) {
    if (req.body[k] !== undefined) { sets.push(k + '=?'); vals.push(req.body[k] ? 1 : 0); }
  }
  if (!sets.length) return res.status(400).json({ msg: '没有要修改的设置' });
  db.prepare('UPDATE user_face_template SET ' + sets.join(',') + ' WHERE user_id=?').run(...vals, req.userId); /* (v1.23.2) 开关不刷 updated_at */
  // 刷脸支付开关与旧 face_pay_settings 同步（authorize 与状态展示同一口径）
  const after = templateRow(req.userId);
  db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at')
    .run(req.userId, after.enable_pay ? 1 : 0, Date.now());
  audit(req.userId, 'settings', 'ok', req);
  res.json({ ok: true, enable_login: !!after.enable_login, enable_pay: !!after.enable_pay, enable_guard: !!after.enable_guard });
});

router.post('/template/delete', auth, (req, res) => {
  /* fix1301 补入口前加门：已设支付密码须验密才删（与 v113 照片删除同口径），防登录态被拿去删人脸 */
  try { const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
    if (w && w.pay_password) { const chk = require('./wallet').checkPayPw(req.userId, String((req.body || {}).pay_password || ''));
      if (!chk.ok) return res.status(400).json({ msg: chk.msg || '删除人脸模板需先验证支付密码', code: chk.code || 'PAY_PASSWORD_REQUIRED' }); } } catch {}
  /* (v1.14.1) 旧入口同步删净：四姿态原图+备份+向量+标签集，不留残留 */
  let purged = null;
  try { purged = require('./v113').purgeFaceData(req.userId); } catch {}
  if (!purged) {
    db.prepare('DELETE FROM user_face_template WHERE user_id=?').run(req.userId);
    db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO UPDATE SET enabled=0, updated_at=excluded.updated_at').run(req.userId, Date.now());
    db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(req.userId);
  }
  audit(req.userId, 'template_delete', 'ok', req);
  res.json({ ok: true, purged, note: '全部人脸模板与照片（含备份）已删除，所有人脸功能立即失效' });
});

/* ---------------- ⑧ 趣味相似度（临时比对：不写模板表，只记审计） ---------------- */
router.post('/game/similarity', auth, async (req, res) => {
  const ready = await platformReady('face_game_on');
  if (!ready.ok) return res.status(503).json(ready);
  const a = req.body.frame_a, b = req.body.frame_b;
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 100 || b.length < 100) return res.status(400).json({ msg: '需要两张人脸照片' });
  let ext;
  try { ext = await faceClient.extract([a, b]); } catch (e) { return res.status(e.code === 'FACE_BUSY' ? 429 : 503).json({ code: e.code, msg: e.message }); }
  const [ra, rb] = ext.results;
  if (!ra || !ra.faces || ra.faces.length !== 1) return res.status(400).json({ msg: '第一张照片需恰好一张清晰人脸' });
  if (!rb || !rb.faces || rb.faces.length !== 1) return res.status(400).json({ msg: '第二张照片需恰好一张清晰人脸' });
  let dist;
  try { dist = await faceClient.distance(ra.faces[0].descriptor, rb.faces[0].descriptor); } catch (e) { return res.status(503).json({ code: e.code, msg: e.message }); }
  const score = Math.max(1, Math.min(99, Math.round((1 - dist / 1.1) * 100)));
  audit(req.userId, 'game_similarity', 'ok', req); // 只记事件：照片处理完即销毁，未写入任何模板
  res.json({ ok: true, distance: dist, similarity: score, note: '趣味演示分数，不代表身份关系；照片未保存' });
});

/* ⑨ 管理员高危操作人脸门：平台开关开 + 该管理员已录入人脸 → 必须持 purpose=admin 的一次性 ticket（请求头 x-face-ticket）。
   未录入人脸的管理员不受此门约束（避免把后台锁死），其高危操作仍受既有权限与审计约束。 */
function adminFaceGate(req) {
  /* 5.0.178 后台不需要人脸验证（导出/控盘/定位等后台高危不再扫脸）；人脸管理系统与用户端人脸保留。 */
  return { required: false, ok: true };
}


/* ---------------- (v1.11.3) 指纹（生物识别签名） ----------------
 * 口径：指纹原始数据不离开设备。开通时本机 Keystore 生成 EC 密钥对（私钥绑定
 * 生物识别、换指纹录入自动失效），服务端只存公钥；登录/支付/敏感核验时服务端
 * 发一次性挑战 nonce，本机指纹弹窗授权后私钥签名，服务端验签才发令牌/proof。
 * 前端伪造「指纹通过」无效。支付 proof 与扫脸同 scope('facepay') 一次性防重放。 */
db.exec(`CREATE TABLE IF NOT EXISTS fingerprint_keys (
  user_id INTEGER PRIMARY KEY, public_key TEXT DEFAULT '',
  enable_login INTEGER DEFAULT 1, enable_pay INTEGER DEFAULT 1, enable_guard INTEGER DEFAULT 1,
  created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
)`);
function fpRow(uid) { return db.prepare('SELECT * FROM fingerprint_keys WHERE user_id=?').get(uid); }
function fpVerify(uid, challengeId, purpose, signatureB64) {
  const row = fpRow(uid);
  if (!row || !row.public_key) return { ok: false, code: 'FP_NOT_ENROLLED', msg: '尚未开通指纹，请先在人脸设置里开通' };
  const ch = takeChallenge(challengeId, purpose);
  if (!ch || (ch.user_id && ch.user_id !== uid)) return { ok: false, code: 'BAD_CHALLENGE', msg: '核验会话已过期，请重新发起' };
  if (attemptLocked(uid, purpose)) return { ok: false, code: 'RETRY_LOCKED', msg: '指纹重试次数已用完，请改用密码验证（10 分钟后再试）' };
  let ok = false;
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(row.public_key, 'base64'), format: 'der', type: 'spki' });
    ok = crypto.verify('sha256', Buffer.from(ch.nonce, 'utf8'), pub, Buffer.from(String(signatureB64 || ''), 'base64'));
  } catch { ok = false; }
  if (!ok) {
    const att = recordAttemptFail(uid, purpose, { max: 5, lockMin: 10 });
    audit(uid, purpose + '_verify', 'fail:SIGNATURE', null);
    return { ok: false, code: 'FP_MISMATCH', msg: '指纹核验未通过' + (att.locked ? '；重试次数已用完，请改用密码验证' : '') };
  }
  clearAttempts(uid, purpose);
  audit(uid, purpose + '_verify', 'ok', null);
  return { ok: true, row };
}
router.get('/fingerprint/status', auth, (req, res) => {
  const r = fpRow(req.userId);
  res.json({ enrolled: !!(r && r.public_key), enable_login: !!(r && r.enable_login),
    enable_pay: !!(r && r.enable_pay), enable_guard: !!(r && r.enable_guard) });
});
router.post('/fingerprint/enroll', auth, (req, res) => {
  const pub = String(req.body.public_key || '');
  if (!pub || pub.length > 2000) return res.status(400).json({ msg: '公钥不正确' });
  try { crypto.createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' }); }
  catch { return res.status(400).json({ msg: '公钥格式不正确' }); }
  /* 开通必须验支付密码（与扫脸支付开通同一口径） */
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '请先设置支付密码，再开通指纹' });
  const chk = require('./wallet').checkPayPw(req.userId, String(req.body.pay_password || ''));
  if (!chk.ok) return res.status(400).json({ msg: chk.msg, code: 'PAY_PW' });
  const now = Date.now();
  db.prepare(`INSERT INTO fingerprint_keys(user_id, public_key, enable_login, enable_pay, enable_guard, created_at, updated_at)
    VALUES (?,?,1,1,1,?,?) ON CONFLICT(user_id) DO UPDATE SET public_key=excluded.public_key, updated_at=excluded.updated_at`)
    .run(req.userId, pub, now, now);
  audit(req.userId, 'fingerprint_enroll', 'ok', req);
  res.json({ ok: true, enrolled: true, enable_login: true, enable_pay: true, enable_guard: true });
});
router.post('/fingerprint/settings', auth, (req, res) => {
  const r = fpRow(req.userId);
  if (!r || !r.public_key) return res.status(400).json({ msg: '尚未开通指纹' });
  const sets = [], vals = [];
  for (const k of ['enable_login', 'enable_pay', 'enable_guard']) {
    if (req.body[k] !== undefined) { sets.push(k + '=?'); vals.push(req.body[k] ? 1 : 0); }
  }
  if (!sets.length) return res.status(400).json({ msg: '没有要修改的设置' });
  db.prepare('UPDATE fingerprint_keys SET ' + sets.join(',') + ', updated_at=? WHERE user_id=?').run(...vals, Date.now(), req.userId);
  const after = fpRow(req.userId);
  res.json({ ok: true, enable_login: !!after.enable_login, enable_pay: !!after.enable_pay, enable_guard: !!after.enable_guard });
});
router.post('/fingerprint/delete', auth, (req, res) => {
  db.prepare('DELETE FROM fingerprint_keys WHERE user_id=?').run(req.userId);
  audit(req.userId, 'fingerprint_delete', 'ok', req);
  res.json({ ok: true });
});
router.post('/fingerprint/challenge', auth, (req, res) => {
  const purpose = ['fp_pay', 'fp_guard'].includes(req.body.purpose) ? req.body.purpose : 'fp_pay';
  const r = fpRow(req.userId);
  if (!r || !r.public_key) return res.status(400).json({ msg: '尚未开通指纹' });
  if (purpose === 'fp_pay' && !r.enable_pay) return res.status(400).json({ msg: '指纹支付开关未开启' });
  if (purpose === 'fp_guard' && !r.enable_guard) return res.status(400).json({ msg: '指纹核验开关未开启' });
  const ch = createChallenge({ uid: req.userId, purpose });
  res.json({ challenge_id: ch.challenge_id, nonce: ch.nonce, expires_in: 180 });
});
router.post('/fingerprint/authorize', auth, (req, res) => {
  const v = fpVerify(req.userId, req.body.challenge_id, 'fp_pay', req.body.signature);
  if (!v.ok) return res.status(400).json(v);
  if (!v.row.enable_pay) return res.status(403).json({ msg: '指纹支付未开启' });
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare("INSERT INTO op_proofs(user_id, token, scope, expires_at, used, created_at) VALUES (?,?, 'facepay', ?, 0, ?)")
    .run(req.userId, token, Date.now() + 5 * 60000, Date.now());
  audit(req.userId, 'fp_pay_authorize', 'ok', req);
  res.json({ ok: true, proof: token, expires_in: 300, mode: 'direct' });
});
router.post('/fingerprint/guard-verify', auth, (req, res) => {
  const v = fpVerify(req.userId, req.body.challenge_id, 'fp_guard', req.body.signature);
  if (!v.ok) return res.status(400).json(v);
  const ticket = issueTicket(req.userId, 'guard');
  res.json({ ok: true, ticket, expires_in: 180 });
});
router.post('/fingerprint/login-challenge', pubLimit(20), (req, res) => {
  const account = String(req.body.account || '').trim();
  if (!account) return res.status(400).json({ msg: '请先填写账号' });
  let user = db.prepare('SELECT * FROM users WHERE account=?').get(account);
  if (!user && account.includes('@')) user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(account.toLowerCase());
  const r = user ? fpRow(user.id) : null;
  if (!user || !r || !r.public_key || !r.enable_login) return res.status(400).json({ msg: '该账号未开通指纹登录，请用密码登录' });
  const ch = createChallenge({ uid: user.id, account, purpose: 'fp_login' });
  res.json({ challenge_id: ch.challenge_id, nonce: ch.nonce, expires_in: 180 });
});
router.post('/fingerprint/login', pubLimit(20), (req, res) => {
  const account = String(req.body.account || '').trim();
  if (!account) return res.status(400).json({ msg: '请先填写账号' });
  let user = db.prepare('SELECT * FROM users WHERE account=?').get(account);
  if (!user && account.includes('@')) user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(account.toLowerCase());
  if (!user) return res.status(400).json({ msg: '该账号未开通指纹登录，请用密码登录' });
  if (user.status !== 'active') return res.status(403).json({ msg: '账号已注销或不可用' });
  const v = fpVerify(user.id, req.body.challenge_id, 'fp_login', req.body.signature);
  if (!v.ok) return res.status(400).json(v);
  if (!v.row.enable_login) return res.status(400).json({ msg: '该账号未开启指纹登录，请用密码登录' });
  db.prepare('INSERT INTO login_logs(user_id, ip, ua, created_at) VALUES (?,?,?,?)')
    .run(user.id, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 120), Date.now());
  audit(user.id, 'fp_login', 'login_ok', req);
  const pair = issueLoginToken(user);
  require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken);
  res.json({ token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken), refreshExpiresIn: pair.refreshExpiresIn, user: publicUserLite(user) });
});

module.exports = router;
/* ---------------- (37·J4) 生产向服务自检（后台人脸页） ----------------
   从主应用视角逐项实测：连通性 / 签名一致性 / 模型就绪 / 模板表可读 / 加密密钥状态与抽样解密。
   每项给真实结果与原因码，失败不粉饰。典型线上故障：face-svc 未启动或其依赖未装（SVC_UNREACHABLE）、
   两进程 JWT_SECRET 不一致（SIGN_MISMATCH）、模型目录缺失（MODEL_UNAVAILABLE）、
   FACE_ENC_KEY 变更导致旧模板解不开（KEY_MISMATCH）。 */
router.get('/admin/selfcheck', require('../middleware/admin-auth').adminAuth, require('../middleware/admin-auth').requirePerm('security'), async (req, res) => {
  const checks = [];
  const push = (key, label, ok, detail, code) => checks.push({ key, label, ok: !!ok, detail: String(detail || ''), code: code || (ok ? 'OK' : 'FAIL') });
  let health = null, svcErr = null, t0 = Date.now();
  try { health = await faceClient.call('/internal/health', {}, 3000); } catch (e) { svcErr = e; }
  const ms = Date.now() - t0;
  if (health) {
    push('svc_reachable', 'face-svc 连通性', true, `回环调用成功（${ms}ms，pid ${health.pid || '?'}，并发 ${health.inflight || 0}/${health.max_conc || '?'}）`);
    push('svc_signature', 'HMAC 签名一致性', true, '签名校验通过：主服务与 face-svc 的派生密钥一致');
    push('models_ready', '人脸模型就绪', !!health.ready, health.ready ? '模型已加载，可提取/比对' : '模型未就绪：' + (health.error || '加载中或加载失败'), health.ready ? 'OK' : 'MODEL_UNAVAILABLE');
  } else {
    const code = svcErr && svcErr.code ? svcErr.code : 'SVC_UNREACHABLE';
    const isSig = code === 'BAD_SIG';
    push('svc_reachable', 'face-svc 连通性', isSig, isSig ? '进程可达但签名被拒' : `回环调用失败（${ms}ms）：${svcErr ? svcErr.message : '无响应'}。请在服务器查 PM2 里 face-svc 进程状态与日志（常见：进程未启动/崩溃、face-svc 目录依赖未安装）`, isSig ? 'SIGN_MISMATCH' : 'SVC_UNREACHABLE');
    push('svc_signature', 'HMAC 签名一致性', false, isSig ? '签名被 face-svc 拒绝：两进程 JWT_SECRET（或 FACE_SVC_SECRET）不一致，或 face-svc 未读到项目 .env' : '因服务不可达，未能校验', isSig ? 'SIGN_MISMATCH' : 'SVC_UNREACHABLE');
    push('models_ready', '人脸模型就绪', false, '因服务不可达，未能确认（模型目录 public/face-models 随包发布，正常应齐全）', 'SVC_UNREACHABLE');
  }
  try {
    const c = db.prepare("SELECT COUNT(*) c FROM user_face_template WHERE template_enc<>''").get().c;
    push('template_table', '模板表可读', true, `user_face_template 可读，已录入模板 ${c} 份`);
    const sample = db.prepare("SELECT template_enc FROM user_face_template WHERE template_enc<>'' LIMIT 1").get();
    if (sample) {
      const d = decryptTemplate(sample.template_enc);
      push('enc_key', '加密密钥状态', !!d, `来源：${encKey().source === 'env' ? '环境变量 FACE_ENC_KEY' : '由 JWT_SECRET 派生（未单独设置 FACE_ENC_KEY）'}；抽样模板解密${d ? '成功' : '失败——密钥与存量模板不匹配（是否改过 FACE_ENC_KEY/JWT_SECRET？）'}`, d ? 'OK' : 'KEY_MISMATCH');
    } else {
      push('enc_key', '加密密钥状态', true, `来源：${encKey().source === 'env' ? '环境变量 FACE_ENC_KEY' : '由 JWT_SECRET 派生（未单独设置 FACE_ENC_KEY）'}；暂无模板可抽样`);
    }
  } catch (e) { push('template_table', '模板表可读', false, String(e.message || e), 'DB_ERROR'); }
  res.json({ code: 0, msg: '操作成功', data: { checks, at: Date.now(), all_ok: checks.every(c => c.ok) } });
});

module.exports.consumeTicket = consumeTicket;
module.exports.consumeTransferProof = consumeTransferProof;
module.exports.adminFaceGate = adminFaceGate;
module.exports.issueTicket = issueTicket;
module.exports.faceGate = faceGate;
module.exports.hasTemplate = hasTemplate;
module.exports.templateRow = templateRow;
module.exports.audit = audit;
module.exports.fset = fset;
module.exports.fOn = fOn;
module.exports.fsetNum = fsetNum;
module.exports.setSetting = setSetting;
module.exports.FACE_DEFAULTS = FACE_DEFAULTS;
module.exports.encKeySource = () => encKey().source;
module.exports._risk = { recordAttemptFail, attemptLocked, attemptLockLeftMin, clearAttempts };
module.exports._quality = { qualityOf, buildTemplate, adaptTemplate, euclidLocal, judgeLiveness, matchVote, selectIdentityProbes, encryptLabels, decryptLabels, templateLabels, ENROLL_FRONT_NEED, ENROLL_QUALITY_MIN };
