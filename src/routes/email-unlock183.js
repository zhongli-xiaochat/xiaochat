/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.183 邮件一次性链接自助解锁（后台被滑块/失败锁定关在门外时）：
   站长/管理员用绑定且已验证的邮箱收到一次性链接，点开只解除登录锁定，
   不直接登录后台、不发任何登录令牌，解锁后仍须输密码（+已开启的 TOTP）。
   挂载（由 server.js 统一加，本文件不自挂）：app.use('/api/auth/email-unlock', require('./routes/email-unlock183'));
   安全口径：
   - POST /request 统一模糊响应，不泄露账号是否存在/是否管理员/是否绑邮箱；
     仅管理员/站长 + status=active + email_verified 才真发邮件，且异步发送防时序侧信道。
   - token 32 字节随机，只存 sha256，15 分钟、单次、新发作废旧的；明文不进日志/审计。
   - POST /confirm 原子消费 token，清失败计数/force_captcha/IP 验证码标记，
     并发 30 分钟「解锁通行」标记（email_unlock_pass，admin.js 登录时查）：
     通行期内跳过 loginCaptchaGate 与强制滑块，但密码/TOTP 照常校验，
     密码/TOTP 输错累计 5 次通行作废，登录成功即删通行。
   - 前置条件：管理员须事先绑定并验证邮箱，且邮件服务（Resend/SMTP）已配置；
     未绑邮箱/未配置时 request 仍模糊响应、邮件不真发（未配置只进 mail_queue 队列）。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const mailer = require('../utils/mailer');
const { normAccount } = require('../utils/account-norm');
const { isAdminUser } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const router = express.Router();
const TOKEN_TTL_MS = 15 * 60 * 1000;
const PASS_TTL_MS = 30 * 60 * 1000;
const PASS_MAX_FAILS = 5;
const GENERIC_MSG = '如果该账号是管理员且已绑定验证邮箱，解锁链接已发送到绑定邮箱，请查收（也留意垃圾箱）；没收到请等几分钟再试';
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

db.exec(`
CREATE TABLE IF NOT EXISTS email_unlock_tokens(
  token_hash TEXT PRIMARY KEY, user_id INTEGER, account_norm TEXT,
  expires_at INTEGER, used_at INTEGER DEFAULT 0, created_at INTEGER, req_ip TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_email_unlock_tokens_user ON email_unlock_tokens(user_id, used_at);
CREATE TABLE IF NOT EXISTS email_unlock_pass(
  account_norm TEXT PRIMARY KEY, user_id INTEGER, until INTEGER,
  attempts INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS email_unlock_hits(
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, k TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_email_unlock_hits ON email_unlock_hits(kind, k, created_at);
/* 清锁目标表与原模块同构预建（IF NOT EXISTS，不改原模块行为）：
   sec1281_force_captcha 按 account（含 'ip:<ip>' 键）；sec_captcha_flags 只按 ip 存，
   无法按账号清，confirm 时只清点开链接这个 IP 的标记，其余 IP 靠通行标记绕过后台门。 */
CREATE TABLE IF NOT EXISTS sec1281_force_captcha(account TEXT PRIMARY KEY, until INTEGER, reason TEXT, created_by INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sec_captcha_flags(ip TEXT PRIMARY KEY, until INTEGER DEFAULT 0, proof TEXT DEFAULT '', proof_until INTEGER DEFAULT 0);
`);
try { db.exec("ALTER TABLE admin_logs ADD COLUMN prev_hash TEXT DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE admin_logs ADD COLUMN hash TEXT DEFAULT ''"); } catch {}

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) res.status(500).json({ code: 500, msg: '服务器内部错误' });
});

/* 自有限流（不复用 email.sendRateOk：它按 email_codes 验证码表计数，
   会与验证码发码互相挤占额度；这里独立表、键只存哈希不存账号/IP 明文） */
function hitCount(kind, key, windowMs, now) {
  try {
    return db.prepare('SELECT COUNT(*) c FROM email_unlock_hits WHERE kind=? AND k=? AND created_at>?')
      .get(kind, sha256(kind + ':' + key), now - windowMs).c;
  } catch { return 0; }
}
function hitRecord(kind, key, now) {
  try {
    db.prepare('INSERT INTO email_unlock_hits(kind,k,created_at) VALUES(?,?,?)')
      .run(kind, sha256(kind + ':' + key), now);
    db.prepare('DELETE FROM email_unlock_hits WHERE created_at<?').run(now - 86400000);
  } catch {}
}
/* request 限流：同账号 60 秒 1 次 / 1 小时 3 次 / 1 天 5 次；同 IP 1 小时 5 次 / 1 天 10 次。
   超限也回同一模糊响应（不发邮件），防枚举与邮件轰炸。 */
function requestRateOk(accountNorm, ip, now) {
  if (accountNorm) {
    if (hitCount('req_acct', accountNorm, 60 * 1000, now) >= 1) return false;
    if (hitCount('req_acct', accountNorm, 3600000, now) >= 3) return false;
    if (hitCount('req_acct', accountNorm, 86400000, now) >= 5) return false;
  }
  if (ip) {
    if (hitCount('req_ip', ip, 3600000, now) >= 5) return false;
    if (hitCount('req_ip', ip, 86400000, now) >= 10) return false;
  }
  return true;
}

function findAdmin(accountNorm) {
  if (!accountNorm) return null;
  let user = null;
  try {
    user = db.prepare('SELECT * FROM users WHERE account=? COLLATE NOCASE').get(accountNorm);
    if (!user && accountNorm.includes('@')) {
      user = db.prepare('SELECT * FROM users WHERE email=? AND email_verified=1').get(accountNorm);
    }
  } catch {}
  if (!user || user.status !== 'active' || !isAdminUser(user)) return null;
  if (!user.email || !user.email_verified || !EMAIL_RE.test(String(user.email).trim())) return null;
  return user;
}

function buildUnlockMail(user, link, ip) {
  const name = String(user.username || user.account || '管理员');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const subject = '【小聊】后台登录解锁链接（15 分钟内有效）';
  const text = `${name}，你好：\n\n有人请求解除小聊管理后台账号的登录锁定（请求 IP：${ip || '未知'}）。\n点击下面的链接解除锁定（15 分钟内有效，只能用一次）：\n\n${link}\n\n解锁后仍需输入登录密码（如已开启二次验证，还需动态口令），点击链接不会直接登录后台。\n如非本人操作请忽略这封邮件，你的账号不会因此被登录，也不要把链接转发给任何人。\n\n— 小聊 XiaoChat · example.com\n本邮件由系统自动发送，请勿直接回复。`;
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>后台登录解锁</title></head>`
    + `<body style="margin:0;padding:0;background:#0b0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#e8ecf6;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0f1a;padding:34px 12px;"><tr><td align="center">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#141b31;border:1px solid rgba(150,170,255,.22);border-radius:26px;overflow:hidden;">`
    + `<tr><td style="padding:26px 30px 6px;font-size:20px;font-weight:800;">小聊 <span style="color:#9db4ff;">XiaoChat</span><div style="font-size:12.5px;color:#93a0bd;margin-top:3px;font-weight:400;">后台登录解锁</div></td></tr>`
    + `<tr><td style="padding:18px 30px 4px;font-size:14.5px;line-height:1.85;color:#b9c3da;"><p style="margin:0 0 8px;color:#e8ecf6;">${esc(name)}，你好：</p>`
    + `<p style="margin:0;">有人请求解除管理后台账号的登录锁定（请求 IP：${esc(ip || '未知')}）。点击按钮解除锁定，<strong style="color:#fff;">解锁后仍需输入登录密码</strong>（如已开启二次验证，还需动态口令），不会直接登录后台。</p>`
    + `<div style="text-align:center;margin:22px 0 8px;"><a href="${esc(link)}" style="display:inline-block;padding:13px 34px;border-radius:999px;background:linear-gradient(135deg,#4f83ff,#8a5cff);color:#fff;font-size:15px;font-weight:700;text-decoration:none;">解除登录锁定</a></div>`
    + `<p style="margin:0;font-size:12.5px;color:#93a0bd;text-align:center;">链接 15 分钟内有效，只能用一次。打不开按钮时复制到浏览器：<br><span style="word-break:break-all;color:#9db4ff;">${esc(link)}</span></p>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px;background:rgba(255,190,80,.08);border:1px solid rgba(255,200,100,.3);border-radius:16px;"><tr><td style="padding:14px 16px;font-size:13px;line-height:1.75;color:#e8cf9a;">如非本人操作请忽略这封邮件，你的账号不会因此被登录；不要把链接转发给任何人。</td></tr></table></td></tr>`
    + `<tr><td style="padding:20px 30px 26px;"><div style="border-top:1px solid rgba(150,170,255,.16);padding-top:16px;font-size:12.5px;line-height:1.8;color:#8492b3;">— 小聊 XiaoChat · <a href="https://example.com" style="color:#9db4ff;text-decoration:none;">example.com</a><br>本邮件由系统自动发送，请勿直接回复。</div></td></tr>`
    + `</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

router.post('/request', ah(async (req, res) => {
  const now = Date.now();
  const accountNorm = normAccount((req.body || {}).account);
  const ip = String(req.ip || '');
  const rateOk = requestRateOk(accountNorm, ip, now);
  if (accountNorm) hitRecord('req_acct', accountNorm, now);
  if (ip) hitRecord('req_ip', ip, now);
  const user = rateOk ? findAdmin(accountNorm) : null;
  if (user) {
    const raw = crypto.randomBytes(32).toString('base64url');
    const accountKey = normAccount(user.account);
    try {
      /* 新发作废旧的：该账号未用 token 全部标记已用 */
      db.prepare('UPDATE email_unlock_tokens SET used_at=? WHERE user_id=? AND used_at=0').run(now, user.id);
      db.prepare('DELETE FROM email_unlock_tokens WHERE expires_at<?').run(now - 86400000);
      db.prepare('INSERT INTO email_unlock_tokens(token_hash,user_id,account_norm,expires_at,used_at,created_at,req_ip) VALUES(?,?,?,?,0,?,?)')
        .run(sha256(raw), user.id, accountKey, now + TOKEN_TTL_MS, now, ip);
    } catch { return res.json({ code: 0, ok: true, msg: GENERIC_MSG }); }
    const link = (process.env.SITE_URL||'https://example.com').replace(/\/$/,'') + '/admin/?unlock=' + raw;
    const mail = buildUnlockMail(user, link, ip);
    /* 异步发送：响应不等待邮件投递，防时序侧信道泄露账号/管理员/绑邮箱状态。
       kind 用 code_ 前缀：mailer.retryPending 对过期 code_ 邮件不重发并清正文，
       避免邮件服务恢复后把已过期解锁链接迟发出去。未配置邮件时只进队列不真发。 */
    setImmediate(() => {
      mailer.queueMail(String(user.email).trim(), mail.subject, mail.text, 'code_admin_unlock', mail.html).catch(() => {});
    });
    try { writeLog(user.id, 'email_unlock_request', 'user', user.id, { mail_configured: mailer.configured() }, ip); } catch {}
    try { require('./email').logOp(user.id, 'admin_unlock_request', require('./email').maskEmail(user.email), req, mailer.configured() ? 'sent_or_queued' : 'queued_no_mail_config'); } catch {}
  }
  return res.json({ code: 0, ok: true, msg: GENERIC_MSG });
}));

router.post('/confirm', ah(async (req, res) => {
  const now = Date.now();
  const ip = String(req.ip || '');
  /* confirm 限流防爆破：同 IP 10 分钟 10 次（token 256 位随机，限流只是兜底） */
  if (ip && hitCount('confirm_ip', ip, 10 * 60 * 1000, now) >= 10) {
    return res.status(429).json({ code: 429, ok: false, msg: '尝试太频繁，请稍后再试' });
  }
  if (ip) hitRecord('confirm_ip', ip, now);
  const raw = String((req.body || {}).token || '').trim();
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(raw)) {
    return res.status(400).json({ code: 400, ok: false, msg: '解锁链接无效、已过期或已使用，请重新申请' });
  }
  const tokenHash = sha256(raw);
  /* 原子消费：未用且未过期才标记已用，并发/重放只有一个能成功 */
  let consumed = 0;
  try {
    consumed = db.prepare('UPDATE email_unlock_tokens SET used_at=? WHERE token_hash=? AND used_at=0 AND expires_at>?')
      .run(now, tokenHash, now).changes;
  } catch {}
  if (!consumed) {
    return res.status(400).json({ code: 400, ok: false, msg: '解锁链接无效、已过期或已使用，请重新申请' });
  }
  const row = db.prepare('SELECT * FROM email_unlock_tokens WHERE token_hash=?').get(tokenHash);
  const user = row ? db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id) : null;
  /* 申请后角色被撤销/账号停用/解绑邮箱的，不再解锁（token 已消费，不可重放） */
  if (!user || user.status !== 'active' || !isAdminUser(user) || !user.email || !user.email_verified) {
    try { writeLog(user ? user.id : 0, 'email_unlock_confirm_reject', 'user', user ? user.id : 0, { reason: 'no_longer_eligible' }, ip); } catch {}
    return res.status(400).json({ code: 400, ok: false, msg: '解锁链接无效、已过期或已使用，请重新申请' });
  }
  const accountKey = normAccount(user.account);
  const cleared = {};
  try { cleared.admin_fail = require('./admin').clearAdminLoginLock(accountKey); } catch {}
  try { cleared.user_fail = require('./auth').failMap.delete(accountKey); } catch {}
  try {
    cleared.force_captcha = db.prepare('DELETE FROM sec1281_force_captcha WHERE account IN (?,?,?)')
      .run(accountKey, String(user.account || ''), 'ip:' + ip).changes;
  } catch {}
  try { cleared.ip_captcha_flag = ip ? db.prepare('DELETE FROM sec_captcha_flags WHERE ip=?').run(ip).changes : 0; } catch {}
  /* admin_login_events 失败记录保留作审计不删；通行期内 admin.js 不再因 IP 失败计数延迟 */
  const passUntil = now + PASS_TTL_MS;
  db.prepare(`INSERT INTO email_unlock_pass(account_norm,user_id,until,attempts,created_at) VALUES(?,?,?,0,?)
    ON CONFLICT(account_norm) DO UPDATE SET user_id=excluded.user_id, until=excluded.until, attempts=0, created_at=excluded.created_at`)
    .run(accountKey, user.id, passUntil, now);
  try { writeLog(user.id, 'email_unlock_confirm', 'user', user.id, { pass_until: passUntil, cleared }, ip); } catch {}
  try { require('./email').logOp(user.id, 'admin_unlock_confirm', require('./email').maskEmail(user.email), req, 'ok'); } catch {}
  return res.json({
    code: 0, ok: true, unlocked: true, pass_until: passUntil, pass_minutes: PASS_TTL_MS / 60000,
    msg: '登录锁定已解除，30 分钟内登录后台可跳过滑块验证；仍需输入登录密码（如已开启二次验证，还需动态口令）',
  });
}));

module.exports = router;
module.exports.PASS_MAX_FAILS = PASS_MAX_FAILS;
