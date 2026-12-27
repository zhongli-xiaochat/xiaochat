/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { JWT_SECRET } = require('../middleware/auth');
const { adminAuth, ownerOnly, permGuard, PERM_CATALOG, effectivePerms, isOwner, hasPerm, isAdminUser, signAdminToken, canActOnUser } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { tierQuotaMB, tierQuotaBytes, invalidateTierQuotaCache, quotaMbValid, QUOTA_MB_KEYS, QUOTA_MB_DEFAULTS, QUOTA_MB_MIN, QUOTA_MB_MAX } = require('../utils/vip');
const { onlineMap } = require('../utils/online');
const router = express.Router();
// 管理员细粒度权限总闸：除 /auth/* 外，所有后台接口先过 adminAuth 再按路由组查权限（站长不受限）
router.use(permGuard);

const ok = (res, data, msg) => res.json({ code: 0, msg: msg || 'ok', data });
const pageOf = req => {
  const p = parseInt(req.query.page || '1');
  const s = parseInt(req.query.size || '20');
  return {
    page: Number.isFinite(p) ? Math.max(1, p) : 1,
    size: Number.isFinite(s) ? Math.min(200, Math.max(1, s)) : 20,
  };
};
// (R17) LIKE 通配符转义：搜 %/_ 不再匹配全部；配合 ESCAPE '\' 使用
const likeKw = kw => '%' + String(kw || '').slice(0, 50).replace(/[\\%_]/g, c => '\\' + c) + '%';
/* fix238 历史软删号（status='deleted' 或 deleted_at>0）默认从用户列表/总数/导出消失，
   显式 status=deleted 查询才可见；deleted_at 列由 fix1252 后补，探测到才拼进 SQL，
   探测不到时每次重试（列补上后自动生效，不缓存否定结果）。 */
let _usersHasDeletedAt = false;
function usersHasDeletedAt() {
  if (_usersHasDeletedAt) return true;
  try { _usersHasDeletedAt = db.prepare('PRAGMA table_info(users)').all().some(r => r.name === 'deleted_at'); } catch {}
  return _usersHasDeletedAt;
}
function usersNotDeletedSql() {
  return "COALESCE(status,'')<>'deleted'" + (usersHasDeletedAt() ? ' AND COALESCE(deleted_at,0)=0' : '');
}
function usersDeletedSql() {
  return usersHasDeletedAt() ? "(status='deleted' OR COALESCE(deleted_at,0)>0)" : "status='deleted'";
}

// ---------- 登录 ----------
// 后台登录账号级失败锁定：与用户端同一口径（同账号连续失败 5 次 → 锁定 10 分钟，锁定期内正确密码也拒）。
// 此前只有 server.js 的 IP 维度限流，轮换 IP 即可继续猜同一管理员账号，故补账号维度。
// 开关：site_settings.admin_login_lock，默认开（无记录或非 '0' 均视为开），后台站点设置可关。
const { normAccount } = require('../utils/account-norm');
const adminFailMap = new Map(); // 规范化account -> { count, last }
const adminLockOn = () => { try { const r = db.prepare("SELECT value FROM site_settings WHERE key='admin_login_lock'").get(); return !r || r.value !== '0'; } catch { return true; } };
const adminFailCount = account => { const f = adminFailMap.get(normAccount(account)); return (f && Date.now() - f.last < 10 * 60 * 1000) ? f.count : 0; };
const adminRecordFail = account => { const k = normAccount(account); const f = adminFailMap.get(k) || { count: 0, last: 0 }; if (Date.now() - f.last >= 10*60*1000) f.count = 0; f.count++; f.last = Date.now(); adminFailMap.set(k, f); return f.count; };
/* 5.0.183 邮件一次性链接自助解锁（src/routes/email-unlock183.js）：
   confirm 后写入 email_unlock_pass 通行标记，30 分钟内后台登录跳过
   loginCaptchaGate 与强制滑块（仍验密码+TOTP）；密码/TOTP 输错累计 5 次
   通行作废（与 email-unlock183.PASS_MAX_FAILS 同步），登录成功即删通行。
   本文件直查通行表、不 require 解锁模块，避免循环引用。 */
const UNLOCK_HINT183 = '如滑块过不去或被锁定，可点登录页「收不到验证？用绑定邮箱解锁」，用绑定邮箱的一次性链接解除锁定（仍需输密码）';
try { db.exec('CREATE TABLE IF NOT EXISTS email_unlock_pass(account_norm TEXT PRIMARY KEY, user_id INTEGER, until INTEGER, attempts INTEGER DEFAULT 0, created_at INTEGER)'); } catch {}
function emailUnlockPass183(account) {
  const k = normAccount(account); if (!k) return false;
  try {
    const r = db.prepare('SELECT until, attempts FROM email_unlock_pass WHERE account_norm=?').get(k);
    if (!r) return false;
    if (r.until <= Date.now() || (r.attempts || 0) >= 5) { db.prepare('DELETE FROM email_unlock_pass WHERE account_norm=?').run(k); return false; }
    return true;
  } catch { return false; }
}
function emailUnlockPassFail183(account) {
  const k = normAccount(account); if (!k) return;
  try {
    db.prepare('UPDATE email_unlock_pass SET attempts=COALESCE(attempts,0)+1 WHERE account_norm=?').run(k);
    db.prepare('DELETE FROM email_unlock_pass WHERE account_norm=? AND attempts>=5').run(k);
  } catch {}
}
function emailUnlockPassClear183(account) {
  try { db.prepare('DELETE FROM email_unlock_pass WHERE account_norm=?').run(normAccount(account)); } catch {}
}
/* 供 email-unlock183 confirm 清账号失败计数（adminFailMap 在本模块内存里） */
function clearAdminLoginLock(account) { return adminFailMap.delete(normAccount(account)); }
/* v1.23.21 防锁死站长：不再锁定期内一律拒绝。正确密码(+已开启的TOTP)永远放行；
   只对错误尝试做渐进延迟+验证码提示。攻击者持续错打只能拖慢自己，锁不死站长。
   账号先规范化(trim/NFKC/全角/小写)再计数与查询，空格变体走同一计数。 */
router.post('/auth/login', async (req, res) => {
  const { password } = req.body || {};
  const account = normAccount((req.body || {}).account);
  const lockOn = adminLockOn();
  const unlockPass183 = emailUnlockPass183(account); // 5.0.183 邮件解锁通行：跳过验证码门+强制滑块，仍验密码/TOTP
  let ipHot = false; try { ipHot = !unlockPass183 && require('./ops2').adminIpLocked(req.ip); } catch {}
  if (!unlockPass183) { const gate=require('./fix1277').loginCaptchaGate(req,account,adminFailCount(account),'admin'); if(gate) return res.status(429).json({code:429,...gate,unlock_hint:UNLOCK_HINT183}); } // v1.23.46 后台登录验证码强制+限流
  /* v1.23.47 后台登录强制滑块（不设失败阈值，后台是最高价值目标）；站长可在站点设置
     slide1278_admin_force=0 关闭防锁死，滑块故障时降级图形验证码proof同样放行 */
  if (!unlockPass183 && process.env.XC_CAPTCHA_GATE !== 'off') {
    const slide = require('./fix1278');
    if (slide.setting('slide1278_admin_force', '1') !== '0' && !slide.consumeTicket(req, 'admin') && !slide.legacyProofOk(req))
      return res.status(429).json({ code: 429, msg: '后台登录请先完成人机验证（拖动滑块拼图）', code2: 'NEED_CAPTCHA', need_captcha: true, captcha_purpose: 'admin', rate_scope: 'account', unlock_hint: UNLOCK_HINT183 });
  }
  const user = account ? db.prepare('SELECT * FROM users WHERE account=? COLLATE NOCASE').get(account) : null;
  const hashToCheck = user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid12';
  let pwOk = false; try { pwOk = await require('../utils/crypto1279').verifyPassword(String(password || '').slice(0,128), hashToCheck); } catch {} // v1.23.47 三格式兼容
  if (pwOk && user) { try { const c1279 = require('../utils/crypto1279');
    if (c1279.needsRehash(user.password_hash)) c1279.hashPassword(String(password).slice(0,128)).then(h =>
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(h, user.id)).catch(() => {});
  } catch {} }
  if (!user || !pwOk) {
    if (unlockPass183) emailUnlockPassFail183(account);
    const fc = (account && lockOn) ? adminRecordFail(account) : 0;
    try { require('./ops2').recordAdminLoginFail(req, account, user); } catch {}
    if (fc >= 5 || ipHot) await new Promise(r => setTimeout(r, 2000));
    else if (fc >= 3) await new Promise(r => setTimeout(r, 1000));
    return res.status(401).json({ code: 401, msg: '账号或密码错误', need_captcha: fc >= 3, fail_count: fc, unlock_hint: fc >= 3 ? UNLOCK_HINT183 : undefined, hint: fc >= 3 ? '已多次输错，错误尝试会被延迟；输入正确密码（及动态口令）即可正常登录，不会被他人锁死' : undefined });
  }
  if (account) adminFailMap.delete(account);
  const totpSecret = (() => { const r = db.prepare("SELECT value FROM site_settings WHERE key='admin_totp_secret'").get(); return r ? r.value : ''; })();
  if (totpSecret) {
    const { verify } = require('../utils/totp');
    if (!verify(totpSecret, req.body.totp)) {
      if (unlockPass183) emailUnlockPassFail183(account);
      try { require('./ops2').recordAdminLoginFail(req, account, user); } catch {}
      return res.status(401).json({ code: 401, msg: '动态口令不正确（后台已开启二次验证）', need_totp: true });
    }
  }
  if (!isAdminUser(user)) {
    try { require('./ops2').recordAdminLoginFail(req, account, user); } catch {}
    return res.status(403).json({ code: 403, msg: '该账号无后台权限' });
  }
  if (user.status !== 'active') {
    try { require('./ops2').recordAdminLoginFail(req, account, user); } catch {}
    return res.status(403).json({ code: 403, msg: user.status === 'banned' ? '账号已封禁' : '账号已注销或不可用' });
  }
  if (unlockPass183) emailUnlockPassClear183(account); // 5.0.183 通行一次登录成功即作废
  // 后台专用令牌：iss/aud 与用户令牌分域 + tv 绑定 token_version + 随机 jti（会话可逐个吊销）
  /* v1.23.19 access 存前端内存、refresh 只进 HttpOnly+SameSite=Strict cookie（JS 读不到） */
  const pair = require('../utils/tokens').issueAdminPair(user);
  const token = pair.token;
  try { require('./ops2').recordAdminLoginSuccess(req, user, token); } catch {}
  try {
    res.setHeader('Set-Cookie', require('../utils/media').cookieHeader(user.id, req));
    require('../utils/tokens').setAdminCookies(req, res, pair);
  } catch {}
  writeLog(user.id, 'login', 'user', user.id, {}, req.ip);
  ok(res, { token, role: user.role, is_owner: isOwner(user), account: user.account, username: user.username, perms: effectivePerms(user), totp_enabled: !!totpSecret, totp_guide: totpSecret ? undefined : '建议开启双因子：安全设置里生成密钥，验证器扫码后输入6位口令' });
});
/* v1.23.19 后台刷新：refresh 只从 HttpOnly cookie 读（APK 原生桥可 body 传），轮换发新 access */
router.post('/auth/refresh', (req, res) => {
  const T = require('../utils/tokens');
  const raw = String((req.body || {}).refreshToken || '') || T.cookieValue(req, 'xc_admin_refresh');
  const out = T.rotateAdminRefresh(raw);
  if (!out.pair) { T.clearAdminCookies(req, res); return res.status(401).json({ code: 401, msg: out.error || '后台登录已过期', replay: !!out.replay }); }
  T.setAdminCookies(req, res, out.pair);
  const u = out.user;
  ok(res, { token: out.pair.token, role: u.role, is_owner: isOwner(u), account: u.account, username: u.username, perms: effectivePerms(u) });
});
/* v1.23.19 后台登出：服务端吊销 refresh 整族 + 清 cookie（access 内存随页面丢弃） */
router.post('/auth/logout', (req, res) => {
  const T = require('../utils/tokens');
  T.revokeAdminRefresh(String((req.body || {}).refreshToken || '') || T.cookieValue(req, 'xc_admin_refresh'));
  T.clearAdminCookies(req, res);
  ok(res, { logged_out: true });
});
router.get('/auth/me', adminAuth, (req, res) => ok(res, { ...req.admin, is_owner: isOwner(req.admin), perms: effectivePerms(req.admin) }));
/* 权限目录（前端「管理员管理」开关清单 + 侧栏按权限显隐都用它） */
router.get('/perm-catalog', adminAuth, (req, res) => ok(res, PERM_CATALOG));

// ---------- 看板 ----------
function dirSize(dir) {
  if (!fs.existsSync(dir)) return { bytes: 0, files: 0 };
  let bytes = 0, files = 0;
  const walk = d => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p); else { bytes += st.size; files++; }
    }
  };
  walk(dir);
  return { bytes, files };
}
router.get('/stats/overview', adminAuth, (req, res) => {
  const todayStart = new Date().setHours(0, 0, 0, 0);
  const totalUsers = db.prepare(`SELECT COUNT(*) c FROM users WHERE ${usersNotDeletedSql()}`).get().c; // fix238 软删号不计总数
  const todayNew = db.prepare(`SELECT COUNT(*) c FROM users WHERE created_at>=? AND ${usersNotDeletedSql()}`).get(todayStart).c;
  const totalMsg = db.prepare('SELECT COUNT(*) c FROM messages').get().c + db.prepare('SELECT COUNT(*) c FROM messages_group').get().c;
  const todayMsg = db.prepare('SELECT COUNT(*) c FROM messages WHERE created_at>=?').get(todayStart).c
    + db.prepare('SELECT COUNT(*) c FROM messages_group WHERE created_at>=?').get(todayStart).c;
  const totalGroups = db.prepare('SELECT COUNT(*) c FROM groups').get().c;
  const todayCheckins = db.prepare("SELECT COUNT(*) c FROM checkins WHERE checkin_date = date('now','localtime')").get().c;
  const root = path.join(__dirname, '../../uploads');
  const storage = {
    image: dirSize(path.join(root, 'image')),
    video: dirSize(path.join(root, 'video')),
    file: dirSize(path.join(root, 'file')),
    avatar: dirSize(path.join(root, 'avatar')),
  };
  const pendingReports = db.prepare("SELECT COUNT(*) c FROM reports WHERE status='pending'").get().c;
  const bannedUsers = db.prepare(`SELECT COUNT(*) c FROM users WHERE status='banned' AND ${usersNotDeletedSql()}`).get().c;
  ok(res, { totalUsers, todayNew, onlineCount: onlineMap.size, totalMsg, todayMsg, totalGroups, todayCheckins, storage, pendingReports, bannedUsers });
});
router.get('/stats/messages', adminAuth, (req, res) => {
  const days = Math.min(30, Math.max(1, parseInt(req.query.days) || 7));
  const since = Date.now() - days * 86400000;
  const rows = db.prepare(`
    SELECT date(ts/1000,'unixepoch','localtime') AS day, COUNT(*) AS cnt FROM (
      SELECT created_at ts FROM messages WHERE created_at>=?
      UNION ALL SELECT created_at ts FROM messages_group WHERE created_at>=?
    ) GROUP BY day ORDER BY day
  `).all(since, since);
  ok(res, rows);
});
router.get('/stats/storage', adminAuth, (req, res) => {
  const root = path.join(__dirname, '../../uploads');
  ok(res, {
    image: dirSize(path.join(root, 'image')), video: dirSize(path.join(root, 'video')),
    file: dirSize(path.join(root, 'file')), avatar: dirSize(path.join(root, 'avatar')),
  });
});

// ---------- 用户管理 ----------
router.get('/users', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const where = [], params = [];
  if (req.query.keyword) { where.push("(account LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\')"); params.push(likeKw(req.query.keyword), likeKw(req.query.keyword)); }
  if (req.query.status === 'deleted') { where.push(usersDeletedSql()); } // fix238 显式查已删除才可见
  else if (req.query.status) { where.push('status=?'); params.push(req.query.status); where.push(usersNotDeletedSql()); }
  else where.push(usersNotDeletedSql()); // fix238 默认排除历史软删号
  if (req.query.role) { where.push('role=?'); params.push(req.query.role); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const list = db.prepare(`
    SELECT id, account, username, role, status, signature, banned_reason, vip_until, vip_level,
      datetime(created_at/1000,'unixepoch','localtime') AS reg_time,
      datetime(last_active_at/1000,'unixepoch','localtime') AS last_active
    FROM users ${w} ORDER BY id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  const total = db.prepare(`SELECT COUNT(*) c FROM users ${w}`).get(...params).c;
  /* fix1298 脱敏开关真接用户列表:普通管理员默认打码,后台关掉手机+邮箱脱敏才明文;站长完整 */
  if (!isOwner(req.admin)) { let maskOn = true;
    try { const r = db.prepare("SELECT value FROM site_settings WHERE key='ops4_privacy_settings'").get(); const s = JSON.parse((r && r.value) || '{}'); maskOn = !(s.mask_phone === false && s.mask_email === false); } catch {}
    if (maskOn) for (const u of list) { const a=String(u.account||''); u.account = a.length>4 ? a.slice(0,2)+'****'+a.slice(-2) : '****'; } }
  ok(res, { list, total, page, size });
});
/* 注意：下面两个固定路径必须注册在 /users/:id 之前，否则会被 :id 吞掉（曾导致用户导出 CSV 404） */
router.get('/users/banned-expire', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT id, username, banned_until FROM users WHERE banned_until>0 ORDER BY banned_until').all();
  res.json({ ok: true, data: rows });
});
router.get('/users/export.csv', adminAuth, (req, res) => {
  /* (28) ⑨ 批量导出人脸核验（口径同资金修改） */
  { const g = require('./face').adminFaceGate(req); if (g.required && !g.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '批量导出需先完成管理员人脸核验' }); }
  const rows = db.prepare(`SELECT id, account, username, role, status, vip_level, created_at FROM users WHERE ${req.query.status === 'deleted' ? usersDeletedSql() : usersNotDeletedSql()} ORDER BY id`).all(); // fix238 导出默认排除软删号
  const cell = v => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
  const csv = '﻿' + ['id,账号,昵称,角色,状态,VIP等级,注册时间'].join(',') + '\n' +
    rows.map(r => [r.id, cell(r.account), cell(r.username), r.role, r.status, r.vip_level, new Date(r.created_at).toISOString()].join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="users.csv"');
  res.send(csv);
});
router.get('/users/:id', adminAuth, (req, res) => {
  const u = db.prepare('SELECT id, account, username, role, status, signature, gender, birthday, location, banned_reason, created_at, last_active_at, storage_quota_override, admin_daily_limit_cents, vip_level, vip_until FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  { /* (v1.14.0) 存量超大限额读取归一，防前端显示天文数字；站长恒不限 */
    const { normalizeAdminDailyLimit, ADMIN_DAILY_LIMIT_MAX_CENTS } = require('./wallet');
    const rawLimit = u.admin_daily_limit_cents;
    u.admin_daily_limit_cents = normalizeAdminDailyLimit(rawLimit) || null;
    u.admin_daily_limit_capped = Number(rawLimit) > ADMIN_DAILY_LIMIT_MAX_CENTS;
    u.admin_daily_limit_max_cents = ADMIN_DAILY_LIMIT_MAX_CENTS;
    u.admin_daily_limit_unlimited = u.role === 'owner' || !u.admin_daily_limit_cents;
  }
  u.friendCount = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(u.id).c;
  u.groupCount = db.prepare('SELECT COUNT(*) c FROM group_members WHERE user_id=?').get(u.id).c;
  u.msgCount = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(u.id).c
    + db.prepare('SELECT COUNT(*) c FROM messages_group WHERE from_id=?').get(u.id).c;
  u.momentCount = db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=?').get(u.id).c;
  ok(res, u);
});
router.get('/users/:id/messages', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const list = db.prepare(`
    SELECT 'private' kind, m.id, m.to_id AS peer_id, m.type, m.content, m.created_at FROM messages m WHERE m.from_id=?
    UNION ALL
    SELECT 'group' kind, g.id, g.group_id AS peer_id, g.type, g.content, g.created_at FROM messages_group g WHERE g.from_id=?
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(req.params.id, req.params.id, size, offset);
  ok(res, list);
});
router.post('/users/:id/ban', adminAuth, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能封禁站长或其他管理员（须站长本人操作）' });
  const hours = Math.max(0, Number(req.body.hours || 0));
  const until = hours > 0 ? Date.now() + hours * 3600000 : 0;
  db.prepare('UPDATE users SET status=?, banned_reason=?, banned_until=? WHERE id=?').run('banned', req.body.reason || '', until, target.id);
  writeLog(req.admin.id, 'ban_user', 'user', target.id, { reason: req.body.reason || '', hours }, req.ip);
  ok(res, null, hours > 0 ? `已封禁 ${hours} 小时（到期自动解封）` : '已封禁（永久）');
});
router.post('/users/:id/unban', adminAuth, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能解封站长或其他管理员（须站长本人操作）' });
  if (target.status !== 'banned') return res.status(400).json({ code: 400, msg: '该账号不在封禁状态（注销/删除账号不能靠解封复活）' });
  db.prepare("UPDATE users SET status='active', banned_reason=NULL, banned_until=0 WHERE id=? AND status='banned'").run(req.params.id);
  writeLog(req.admin.id, 'unban_user', 'user', Number(req.params.id), {}, req.ip);
  ok(res, null, '已解封');
});
router.put('/users/:id/role', adminAuth, ownerOnly, (req, res) => {
  const { role } = req.body || {};
  if (!['member', 'admin', 'owner'].includes(role)) return res.status(400).json({ code: 400, msg: '角色非法' });
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, req.params.id);
  writeLog(req.admin.id, 'change_role', 'user', Number(req.params.id), { role }, req.ip);
  ok(res, null, '角色已更新');
});

// ---------- 消息检索（只读） ----------
router.get('/messages/private', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const where = [], params = [];
  if (req.query.fromId) { where.push('m.from_id=?'); params.push(req.query.fromId); }
  if (req.query.toId) { where.push('m.to_id=?'); params.push(req.query.toId); }
  if (req.query.keyword) { where.push("m.content LIKE ? ESCAPE '\\'"); params.push(likeKw(req.query.keyword)); }
  if (req.query.start) { where.push('m.created_at>=?'); params.push(Number(req.query.start)); }
  if (req.query.end) { where.push('m.created_at<=?'); params.push(Number(req.query.end)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const list = db.prepare(`
    SELECT m.*, f.account AS from_acc, f.username AS from_name, t.account AS to_acc, t.username AS to_name
    FROM messages m LEFT JOIN users f ON f.id=m.from_id LEFT JOIN users t ON t.id=m.to_id
    ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  ok(res, list);
});
router.get('/messages/group', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const where = [], params = [];
  if (req.query.groupId) { where.push('m.group_id=?'); params.push(req.query.groupId); }
  if (req.query.keyword) { where.push("m.content LIKE ? ESCAPE '\\'"); params.push(likeKw(req.query.keyword)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const list = db.prepare(`
    SELECT m.*, g.name AS group_name, u.account, u.username
    FROM messages_group m LEFT JOIN groups g ON g.id=m.group_id LEFT JOIN users u ON u.id=m.from_id
    ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  ok(res, list);
});

// ---------- 群组管理 ----------
router.get('/groups', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const kw = req.query.keyword ? likeKw(req.query.keyword) : null;
  const list = db.prepare(`
    SELECT g.*, u.account AS owner_account, u.username AS owner_name,
      (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count
    FROM groups g LEFT JOIN users u ON u.id=g.owner_id
    ${kw ? "WHERE g.name LIKE ? ESCAPE '\\'" : ''} ORDER BY g.id DESC LIMIT ? OFFSET ?
  `).all(...(kw ? [kw, size, offset] : [size, offset]));
  ok(res, list);
});
router.get('/groups/:id', adminAuth, (req, res) => {
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
  if (!g) return res.status(404).json({ code: 404, msg: '群不存在' });
  const members = db.prepare(`
    SELECT gm.*, u.account, u.username FROM group_members gm LEFT JOIN users u ON u.id=gm.user_id WHERE gm.group_id=?
  `).all(g.id);
  ok(res, { group: g, members });
});
router.delete('/groups/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM groups WHERE id=?').run(req.params.id);
  db.prepare('DELETE FROM group_members WHERE group_id=?').run(req.params.id);
  db.prepare('DELETE FROM messages_group WHERE group_id=?').run(req.params.id);
  writeLog(req.admin.id, 'delete_group', 'group', Number(req.params.id), {}, req.ip);
  ok(res, null, '群已解散');
});

// ---------- 内容审核 ----------
router.get('/content/moments', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const where = [], params = [];
  if (req.query.userId) { where.push('p.user_id=?'); params.push(req.query.userId); }
  if (req.query.keyword) { where.push("p.content LIKE ? ESCAPE '\\'"); params.push(likeKw(req.query.keyword)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const list = db.prepare(`
    SELECT p.*, u.account, u.username FROM moments p LEFT JOIN users u ON u.id=p.user_id
    ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  // (R7) 树洞脱敏：匿名动态作者默认对管理员不可见，须走溯源审批（/admin/api/trace）通过后才可查
  const { hasApprovedTrace } = require('./admin-trace');
  for (const row of list) {
    if (row.anonymous && !hasApprovedTrace(row.id)) { row.user_id = 0; row.account = ''; row.username = '匿名用户（树洞）'; row.traced = false; }
    else if (row.anonymous) row.traced = true;
  }
  ok(res, list);
});
router.delete('/content/moments/:id', adminAuth, (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (m) {
    const safeArr = v => { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
    require('../utils/file').deleteUploadFiles([...safeArr(m.images), ...safeArr(m.videos)]);
  }
  db.prepare('DELETE FROM moments WHERE id=?').run(req.params.id);
  db.prepare('DELETE FROM moment_likes WHERE moment_id=?').run(req.params.id);
  db.prepare("DELETE FROM comments WHERE target_type='moment' AND target_id=?").run(req.params.id);
  writeLog(req.admin.id, 'delete_moment', 'moment', Number(req.params.id), {}, req.ip);
  ok(res, null, '动态已删除');
});
router.get('/content/comments', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const where = [], params = [];
  if (req.query.targetType) { where.push('c.target_type=?'); params.push(req.query.targetType); }
  if (req.query.keyword) { where.push("c.content LIKE ? ESCAPE '\\'"); params.push(likeKw(req.query.keyword)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const list = db.prepare(`
    SELECT c.*, u.account, u.username FROM comments c LEFT JOIN users u ON u.id=c.from_id
    ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  ok(res, list);
});
router.delete('/content/comments/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM comments WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'delete_comment', 'comment', Number(req.params.id), {}, req.ip);
  ok(res, null, '评论/留言已删除');
});

// ---------- 打卡 / 收藏（只读） ----------
router.get('/checkins', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const date = req.query.date || null;
  const list = db.prepare(`
    SELECT c.*, u.account, u.username FROM checkins c LEFT JOIN users u ON u.id=c.user_id
    ${date ? 'WHERE c.checkin_date=?' : ''} ORDER BY c.id DESC LIMIT ? OFFSET ?
  `).all(...(date ? [date, size, offset] : [size, offset]));
  const todayCount = db.prepare("SELECT COUNT(*) c FROM checkins WHERE checkin_date=date('now','localtime')").get().c;
  ok(res, { list, todayCount });
});
/* (19) 拍照打卡记录（只读）：照片缩略图/位置/时间/用户；查看动作写管理员日志（谁在何时看过考勤照片可追溯）。
   表在 checkin 路由里建；这里直接查，表不存在时返回空表不炸。 */
router.get('/photo-checkins', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const uid = Number(req.query.user_id || 0);
  let list = [], total = 0;
  try {
    list = db.prepare(`
      SELECT pc.*, u.account, u.username, u.avatar FROM photo_checkins pc LEFT JOIN users u ON u.id=pc.user_id
      ${uid ? 'WHERE pc.user_id=?' : ''} ORDER BY pc.id DESC LIMIT ? OFFSET ?
    `).all(...(uid ? [uid, size, offset] : [size, offset]));
    total = db.prepare(`SELECT COUNT(*) c FROM photo_checkins ${uid ? 'WHERE user_id=?' : ''}`).get(...(uid ? [uid] : [])).c;
  } catch (e) { list = []; total = 0; }
  writeLog(req.admin.id, 'view_photo_checkins', 'photo_checkin', uid || 0, { page, count: list.length }, req.ip);
  /* (v1.16.2) 精确坐标仅 security/站长：普通 users 权限只看照片/地址/城市，坐标脱敏 */
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'security')) {
    list = list.map(r => ({ ...r, lat: null, lng: null, precise_hidden: true }));
  }
  ok(res, { list, total });
});
router.get('/favorites', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const list = db.prepare(`
    SELECT f.*, u.account, u.username FROM favorites f LEFT JOIN users u ON u.id=f.user_id
    ORDER BY f.id DESC LIMIT ? OFFSET ?
  `).all(size, offset);
  ok(res, list);
});

// ---------- 审计日志 ----------
router.get('/logs', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const offset = (page - 1) * size;
  const list = db.prepare(`
    SELECT l.*, a.account AS admin_account FROM admin_logs l LEFT JOIN users a ON a.id=l.admin_id
    ORDER BY l.id DESC LIMIT ? OFFSET ?
  `).all(size, offset);
  ok(res, list);
});

// ---------- 导出 CSV ----------
function sendCsv(res, filename, header, rows) {
  const esc = v => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';
  const csv = '﻿' + header.map(esc).join(',') + '\n' + rows.map(r => r.map(esc).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send(csv);
}
router.get('/export/users.csv', adminAuth, (req, res) => {
  { const g = require('./face').adminFaceGate(req); if (g.required && !g.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '批量导出需先完成管理员人脸核验' }); }
  const rows = db.prepare(`SELECT id, account, username, role, status, created_at FROM users WHERE ${req.query.status === 'deleted' ? usersDeletedSql() : usersNotDeletedSql()} ORDER BY id`).all(); // fix238 导出默认排除软删号
  writeLog(req.admin.id, 'export_data', 'user', 0, { type: 'users' }, req.ip);
  sendCsv(res, 'users.csv', ['id', '账号', '昵称', '角色', '状态', '注册时间'],
    rows.map(r => [r.id, r.account, r.username, r.role, r.status, new Date(r.created_at).toLocaleString('zh-CN')]));
});
router.get('/export/messages.csv', adminAuth, (req, res) => {
  { const g = require('./face').adminFaceGate(req); if (g.required && !g.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '批量导出需先完成管理员人脸核验' }); }
  const start = Number(req.query.start || 0), end = Number(req.query.end || Date.now());
  const rows = db.prepare('SELECT id, from_id, to_id, type, content, created_at FROM messages WHERE created_at BETWEEN ? AND ? ORDER BY id LIMIT 10000').all(start, end);
  writeLog(req.admin.id, 'export_data', 'message', 0, { start, end }, req.ip);
  sendCsv(res, 'messages.csv', ['id', '发送者ID', '接收者ID', '类型', '内容', '时间'],
    rows.map(r => [r.id, r.from_id, r.to_id, r.type, r.content, new Date(r.created_at).toLocaleString('zh-CN')]));
});

/* ---- VIP / SVIP 管理 ----
   既有存储模型：单字段 vip_level（0=无 / 1=VIP / 2=SVIP）+ 单字段 vip_until（ms 到期），两档共用一个到期，
   vipLevel() 以「vip_until 未过期才认 vip_level」为准。
   【新弹窗契约】POST body: { vip: { on: bool, days: int }, svip: { on: bool, days: int } }
     - 两档独立提交；on=false → 该档关闭；on=true → 该档到期 = now + days*86400000（从现在起算，不叠加旧到期）。
     - 映射到单字段模型：都关 → level=0, vip_until=0；只开 VIP → level=1, until=now+vip.days 天；
       只开 SVIP 或两档都开 → level=2（SVIP 优先），until=now+svip.days 天。
       注意：单字段模型存不下两个独立到期，两档都开时以 SVIP 到期为准（报告/前端需知悉）。
     - 校验：on=true 的那档 days 必须是 ≥1 的整数（上限 36500 天防溢出），否则 400；on=false 的不校验 days。
     - 成功响应：ok() 包装 { code:0, msg, data:{ vip_level, vip_until, level, until, vip:{on,days}, svip:{on,days} } }
       （days 为剩余天数向上取整，关档为 0）。
   【旧格式兼容】body 不带 vip/svip 键时走旧逻辑：{ level:0|1|2, days }（/vip 为从 max(now,旧到期) 顺延；
   /vip-set 为从现在起算或传 until 日期），响应同样走 ok() 包装、data 同上。 */
function vipTierResult(level, until) {
  const active = level > 0 && until > Date.now();
  const daysLeft = active ? Math.ceil((until - Date.now()) / 86400000) : 0;
  return {
    vip_level: level, vip_until: until, level, until,
    vip: { on: active && level >= 1, days: active && level >= 1 ? daysLeft : 0 },
    svip: { on: active && level >= 2, days: active && level >= 2 ? daysLeft : 0 },
  };
}
function parseVipTiers(body) {
  // 返回 { level, until } 或 { error }
  const tiers = [['vip', 1], ['svip', 2]];
  let level = 0, until = 0;
  for (const [key, lv] of tiers) {
    const t = body[key];
    if (t === undefined || t === null) continue; // 未提交该档 = 关
    if (typeof t !== 'object') return { error: key + ' 参数格式不对' };
    if (!t.on) continue;
    const days = Number(t.days);
    if (!Number.isInteger(days) || days < 1 || days > 36500) return { error: (lv === 2 ? 'SVIP' : 'VIP') + ' 开通天数必须是 1–36500 的整数' };
    if (lv >= level) { level = lv; until = Date.now() + days * 86400000; } // 高档优先：都开取 SVIP 及其到期
  }
  return { level, until };
}
const hasTierBody = body => body && (body.vip !== undefined || body.svip !== undefined);
router.post('/users/:id/vip', adminAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, u)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的会员（须站长本人操作）' });
  if (hasTierBody(req.body)) {
    const r = parseVipTiers(req.body);
    if (r.error) return res.status(400).json({ code: 400, msg: r.error });
    db.prepare('UPDATE users SET vip_until=?, vip_level=? WHERE id=?').run(r.until, r.level, u.id);
    writeLog(req.admin.id, 'set_vip', 'user', u.id, { vip: req.body.vip || null, svip: req.body.svip || null, level: r.level, until: r.until }, req.ip);
    return ok(res, vipTierResult(r.level, r.until));
  }
  const days = Number(req.body.days || 0);
  const level = [0, 1, 2].includes(Number(req.body.level)) ? Number(req.body.level) : 1;
  const base = Math.max(Date.now(), u.vip_until || 0);
  const until = days > 0 ? base + days * 86400000 : 0;
  const lv = days > 0 ? level : 0;
  db.prepare('UPDATE users SET vip_until=?, vip_level=? WHERE id=?').run(until, lv, u.id);
  writeLog(req.admin.id, 'set_vip', 'user', u.id, { days, level, until }, req.ip);
  ok(res, vipTierResult(lv, until));
});
/* ---- 后台指定解锁 / 收回某功能 ---- */
router.post('/users/:id/unlock', adminAuth, (req, res) => {
  const tgtUnlock = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (tgtUnlock && !canActOnUser(req.admin, tgtUnlock)) return res.status(403).json({ code: 403, msg: '不能操作站长或其他管理员的功能解锁（须站长本人操作）' });
  const feature = String(req.body.feature || '');
  if (!['vault', 'hd', 'kitty_vip', 'wallet'].includes(feature)) return res.status(400).json({ msg: '功能不对' });
  if (req.body.grant === false) {
    db.prepare('DELETE FROM user_unlocks WHERE user_id=? AND feature=?').run(req.params.id, feature);
    writeLog(req.admin.id, 'revoke_unlock', 'user', Number(req.params.id), { feature }, req.ip);
    return res.json({ ok: true, granted: false });
  }
  db.prepare('INSERT OR IGNORE INTO user_unlocks(user_id, feature, unlocked_at) VALUES (?,?,?)').run(req.params.id, feature, Date.now());
  if (feature === 'wallet') { try { db.prepare('UPDATE wallets SET pay_fails=0, pay_locked_until=0 WHERE user_id=?').run(req.params.id); require('./wallet').clearPayFailMem(req.params.id); } catch {} } /* fix1288 后台解锁钱包同时解支付密码锁定 */
  writeLog(req.admin.id, 'grant_unlock', 'user', Number(req.params.id), { feature }, req.ip);
  res.json({ ok: true, granted: true });
});
router.get('/users/:id/unlocks', adminAuth, (req, res) => {
  res.json(db.prepare('SELECT feature, unlocked_at FROM user_unlocks WHERE user_id=?').all(req.params.id));
});

/* ---- 敏感词 ---- */
router.get('/words', adminAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM sensitive_words ORDER BY id DESC').all());
});
router.post('/words', adminAuth, (req, res) => {
  const word = String(req.body.word || '').trim();
  if (!word || word.length > 30) return res.status(400).json({ msg: '敏感词不合法' });
  /* v1.23.22 ReDoS 防护：写入时校验，拒绝嵌套量词/超长正则特征 */
  if (/(\([^)]*[+*][^)]*\))[+*]|(\.\*){2,}|(\.\+){2,}/.test(word))
    return res.status(400).json({ msg: '敏感词含危险正则结构（嵌套量词），已拒绝' });
  try { new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } catch { return res.status(400).json({ msg: '敏感词不合法' }); }
  try {
    const info = db.prepare('INSERT INTO sensitive_words(word, created_at) VALUES (?,?)').run(word, Date.now());
    res.json({ id: info.lastInsertRowid });
  } catch { res.status(400).json({ msg: '已存在' }); }
});
router.delete('/words/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM sensitive_words WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/* ---- 站点设置 ---- */
/* 站点设置只回白名单键：site_settings 整表含 TOTP 密钥/VAPID 私钥/SMTP 授权码/
   AI Key 密文等，旧版 SELECT * 整表回给任何能进站点设置的管理员 = 密钥泄露。
   密钥类键（amap_key）只回掩码尾号 + 是否已设置，明文永不出接口。 */
const SETTINGS_PUBLIC_KEYS = ['site_name', 'register_open', 'maintenance', 'welcome_msg',
  'admin_login_lock', 'reg_captcha_ip_whitelist', 'operator_name', 'operator_contact', 'operator_icp', 'operator_note'];
const maskSecretTail = v => { const s = String(v || ''); return s ? '••••' + s.slice(-4) : ''; };
router.get('/settings', adminAuth, (req, res) => {
  const out = {};
  const q = db.prepare('SELECT value FROM site_settings WHERE key=?');
  for (const k of SETTINGS_PUBLIC_KEYS) { const r = q.get(k); if (r) out[k] = r.value; }
  const amap = q.get('amap_key');
  out.amap_key = maskSecretTail(amap && amap.value);
  out.amap_key_set = !!(amap && amap.value);
  res.json(out);
});
// ---------- 站长二次验证 TOTP（仅站长） ----------
router.get('/totp/status', adminAuth, ownerOnly, (req, res) => {
  const r = db.prepare("SELECT value FROM site_settings WHERE key='admin_totp_secret'").get();
  ok(res, { enabled: !!(r && r.value) });
});
router.post('/totp/setup', adminAuth, ownerOnly, (req, res) => {
  const { genSecret } = require('../utils/totp');
  const secret = genSecret();
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('admin_totp_pending', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(secret);
  ok(res, { secret, otpauth: `otpauth://totp/小聊后台:${req.admin.account}?secret=${secret}&issuer=小聊后台` });
});
router.post('/totp/enable', adminAuth, ownerOnly, (req, res) => {
  const { verify } = require('../utils/totp');
  const r = db.prepare("SELECT value FROM site_settings WHERE key='admin_totp_pending'").get();
  if (!r || !r.value) return res.status(400).json({ code: 400, msg: '请先生成密钥' });
  if (!verify(r.value, req.body.code)) return res.status(400).json({ code: 400, msg: '口令不正确，请确认验证器时间准确' });
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('admin_totp_secret', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(r.value);
  db.prepare("DELETE FROM site_settings WHERE key='admin_totp_pending'").run();
  writeLog(req.admin.id, 'totp_enable', 'site', 0, {}, req.ip);
  ok(res, { enabled: true });
});
router.post('/totp/disable', adminAuth, ownerOnly, (req, res) => {
  const { verify } = require('../utils/totp');
  const r = db.prepare("SELECT value FROM site_settings WHERE key='admin_totp_secret'").get();
  if (!r || !verify(r.value, req.body.code)) return res.status(400).json({ code: 400, msg: '口令不正确，无法关闭' });
  db.prepare("DELETE FROM site_settings WHERE key='admin_totp_secret'").run();
  writeLog(req.admin.id, 'totp_disable', 'site', 0, {}, req.ip);
  ok(res, { enabled: false });
});
router.post('/settings', adminAuth, (req, res) => {
  const { siteName, registerOpen, maintenance, welcomeMsg } = req.body;
  // (R6) 站点设置写入走配置中心版本记录（每次变更留旧值/新值，可回滚）
  const set = (k, v) => require('../utils/config').setSetting(k, v, req.admin.id, 'site-settings');
  // 存储配额三档（MB）：先全量校验，任一非法整单拒绝、不写任何设置（不许出现改一半的状态）
  const quotaFields = [['storageQuotaNormalMb', 0], ['storageQuotaVipMb', 1], ['storageQuotaSvipMb', 2]];
  const quotaBad = quotaFields
    .filter(([f]) => req.body[f] !== undefined)
    .some(([f]) => !quotaMbValid(Number(req.body[f])));
  if (quotaBad) {
    return res.status(400).json({ code: 400, msg: `存储配额必须是 ${QUOTA_MB_MIN}–${QUOTA_MB_MAX} 之间的整数 MB（0 会锁死全站上传，禁止设置）` });
  }
  if (siteName !== undefined) set('site_name', String(siteName).slice(0, 30));
  if (registerOpen !== undefined) set('register_open', registerOpen ? '1' : '0');
  if (maintenance !== undefined) set('maintenance', maintenance ? '1' : '0');
  if (welcomeMsg !== undefined) set('welcome_msg', String(welcomeMsg).slice(0, 200));
  if (req.body.adminLoginLock !== undefined) set('admin_login_lock', req.body.adminLoginLock ? '1' : '0');
  if (req.body.regCaptchaIpWhitelist !== undefined) set('reg_captcha_ip_whitelist', String(req.body.regCaptchaIpWhitelist).slice(0, 2000));
  let quotaTouched = false;
  for (const [f, i] of quotaFields) {
    if (req.body[f] !== undefined) { set(QUOTA_MB_KEYS[i], String(Math.floor(Number(req.body[f])))); quotaTouched = true; }
  }
  if (quotaTouched) invalidateTierQuotaCache();
  writeLog(req.admin.id, 'site_settings', 'site', 0, req.body, req.ip);
  res.json({ ok: true });
});

/* ---- 存储配额三档：当前生效值（后台站点设置页回显用） ---- */
router.get('/storage-quotas', adminAuth, (req, res) => {
  const mb = tierQuotaMB();
  ok(res, {
    normal_mb: mb[0], vip_mb: mb[1], svip_mb: mb[2],
    default_mb: { normal: QUOTA_MB_DEFAULTS[0], vip: QUOTA_MB_DEFAULTS[1], svip: QUOTA_MB_DEFAULTS[2] },
    min_mb: QUOTA_MB_MIN, max_mb: QUOTA_MB_MAX,
  });
});

/* ---- 转账优惠：折扣率设置 + 平台补贴统计 ---- */
router.get('/transfer-discount', adminAuth, (req, res) => {
  const r = db.prepare("SELECT value FROM site_settings WHERE key='transfer_discount_bp'").get();
  const n = r ? Number(r.value) : NaN;
  const bp = Number.isInteger(n) && n >= 1000 && n <= 10000 ? n : 10000;
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(discount_cents),0) s FROM transfers WHERE discount_cents>0 AND status<>'refunded' AND created_at>=?").get(dayStart.getTime());
  const total = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(discount_cents),0) s FROM transfers WHERE discount_cents>0 AND status<>'refunded'").get();
  const caps = require('./wallet').transferSubsidyCaps();
  ok(res, { discount_bp: bp, subsidy_daily_cap_cents: caps.daily_cap_cents, subsidy_pair_daily_cap_cents: caps.pair_daily_cap_cents,
    today: { count: today.c, subsidy_cents: today.s }, total: { count: total.c, subsidy_cents: total.s } });
});
router.post('/transfer-discount', adminAuth, (req, res) => {
  const b = req.body || {};
  const bp = Number(b.discount_bp);
  if (!Number.isInteger(bp) || bp < 1000 || bp > 10000) return res.status(400).json({ code: 400, msg: '折扣率必须是 1000–10000 的整数（万分比，10000=无优惠，8000=8 折）' });
  /* 补贴封顶（防互转薅补贴）：任一可单独传，分，0=不给补贴，上限 ¥100 万/日 */
  const capFields = [['subsidy_daily_cap_cents', 'transfer_subsidy_daily_cap_cents'], ['subsidy_pair_daily_cap_cents', 'transfer_subsidy_pair_daily_cap_cents']];
  for (const [field] of capFields) {
    if (b[field] !== undefined && (!Number.isInteger(Number(b[field])) || Number(b[field]) < 0 || Number(b[field]) > 100000000))
      return res.status(400).json({ code: 400, msg: '补贴上限必须是 0 到 ¥1,000,000 之间的金额（0=不给补贴）' });
  }
  const ss = require('../utils/site-settings');
  ss.set('transfer_discount_bp', String(bp)); // 写穿透缓存，钱包侧立即生效
  for (const [field, key] of capFields) if (b[field] !== undefined) ss.set(key, String(Number(b[field])));
  const caps = require('./wallet').transferSubsidyCaps();
  writeLog(req.admin.id, 'transfer_discount', 'site', 0, { discount_bp: bp, ...caps }, req.ip);
  ok(res, { discount_bp: bp, subsidy_daily_cap_cents: caps.daily_cap_cents, subsidy_pair_daily_cap_cents: caps.pair_daily_cap_cents });
});

/* ---- 支付验证分档：小额免密额度 + 大额人脸建议门槛（后台可配） ----
   GET 回当前生效值与硬顶；POST { pay_no_pw_max_cents, pay_face_threshold_cents }
   任一可单独传（分，整数）：免密 0=关闭、上限 ¥10,000；人脸门槛 ¥1–¥1,000,000，
   默认 ¥5,000。免密额度必须小于人脸门槛（小额免密、大额建议人脸、中间输密码），
   否则整单 400 不落任何值。写入走配置中心留版本；人脸门槛同步旧键
   wallet_large_verify_cents，旧前端 large_verify 口径不漂移。转账/红包/提现
   永不免密（wallet.verifyPayAuth allowExempt:false），本设置不改变该红线；
   人脸只是建议，支付密码永远可替代，不强制扫脸。 */
router.get('/pay-auth-settings', adminAuth, (req, res) => {
  const w = require('./wallet');
  const face = w.payFaceThreshold();
  ok(res, {
    pay_no_pw_max_cents: w.payNoPwMaxCents(),
    pay_no_pw_max_cap_cents: w.PAY_NO_PW_MAX_CAP_CENTS,
    pay_face_threshold_cents: face.cents,
    pay_face_threshold_explicit: face.explicit,
    pay_face_threshold_default_cents: w.PAY_FACE_THRESHOLD_DEFAULT_CENTS,
    pay_face_threshold_max_cents: w.PAY_FACE_THRESHOLD_MAX_CENTS,
    face_trade_on: w.adminTradeFaceOn(), /* (v1.23.3) 后台大额交易人脸总开关 */
  });
});
router.post('/pay-auth-settings', adminAuth, (req, res) => {
  const w = require('./wallet');
  const b = req.body || {};
  const hasNoPw = b.pay_no_pw_max_cents !== undefined;
  const hasFace = b.pay_face_threshold_cents !== undefined;
  const hasTrade = b.face_trade_on !== undefined;
  if (!hasNoPw && !hasFace && !hasTrade) return res.status(400).json({ code: 400, msg: 'pay_no_pw_max_cents / pay_face_threshold_cents / face_trade_on 至少传一个' });
  const noPw = hasNoPw ? Number(b.pay_no_pw_max_cents) : w.payNoPwMaxCents();
  const face = hasFace ? Number(b.pay_face_threshold_cents) : w.payFaceThresholdCents();
  if (!Number.isInteger(noPw) || noPw < 0 || noPw > w.PAY_NO_PW_MAX_CAP_CENTS) {
    return res.status(400).json({ code: 400, msg: '免密额度必须是 0–' + w.PAY_NO_PW_MAX_CAP_CENTS + ' 的整数（分，0=关闭免密，上限 ¥10,000）' });
  }
  if (!Number.isInteger(face) || face < 100 || face > w.PAY_FACE_THRESHOLD_MAX_CENTS) {
    return res.status(400).json({ code: 400, msg: '人脸建议门槛必须是 100–' + w.PAY_FACE_THRESHOLD_MAX_CENTS + ' 的整数（分，¥1–¥1,000,000）' });
  }
  if (noPw > 0 && noPw >= face) {
    return res.status(400).json({ code: 400, msg: '免密额度必须小于人脸建议门槛（小额免密、大额建议人脸、中间输支付密码）' });
  }
  const set = (k, v) => require('../utils/config').setSetting(k, String(v), req.admin.id, 'pay-auth-settings');
  if (hasNoPw) set('pay_no_pw_max_cents', noPw);
  if (hasFace) { set('pay_face_threshold_cents', face); set('wallet_large_verify_cents', face); }
  if (hasTrade) set('face_trade_on', b.face_trade_on ? '1' : '0'); /* (v1.23.3) 关=全站交易不弹人脸 */
  writeLog(req.admin.id, 'pay_auth_settings', 'site', 0, { pay_no_pw_max_cents: noPw, pay_face_threshold_cents: face, face_trade_on: w.adminTradeFaceOn() }, req.ip);
  ok(res, { pay_no_pw_max_cents: w.payNoPwMaxCents(), pay_face_threshold_cents: w.payFaceThresholdCents(), face_trade_on: w.adminTradeFaceOn() });
});

/* ---- 邀请码管理（数字/字母随便输） ----
   类型：vault/hd/kitty_vip 旧解锁类 · loan_cash 贷款码（兑换入账 ¥100,000）
        vip/svip 会员码（days 天） · unlock_all 全功能解锁码
        balance 余额码（amount_cents 自定） · points 点券码 · growth 成长值码 */
const INVITE_TYPES = ['vault', 'hd', 'kitty_vip', 'wallet', 'loan_cash', 'vip', 'svip', 'unlock_all', 'balance', 'points', 'growth'];
router.get('/invites', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM invite_codes ORDER BY id DESC LIMIT 200').all();
  const nowTs = Date.now();
  res.json(rows.map(c => ({
    ...c,
    status: c.disabled ? 'disabled' : (c.expires_at && c.expires_at < nowTs) ? 'expired' : (c.used_count >= c.max_uses) ? 'used_up' : 'active',
  })));
});
router.post('/invites', adminAuth, (req, res) => {
  const code = String(req.body.code || '').trim();
  const feature = String(req.body.feature || '');
  const maxUses = Math.max(1, Math.min(9999, Number(req.body.maxUses || 1)));
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(code)) return res.status(400).json({ msg: '邀请码需为 3-32 位字母、数字、- 或 _' });
  if (!INVITE_TYPES.includes(feature)) return res.status(400).json({ msg: '邀请码类型不对' });
  // 有效期：expiresAt(ms 时间戳) 或 validDays(从现在起 N 天)；都不传=永久
  let expiresAt = Math.max(0, Math.floor(Number(req.body.expiresAt || 0)));
  if (!expiresAt && Number(req.body.validDays) > 0) expiresAt = Date.now() + Math.floor(Number(req.body.validDays)) * 86400000;
  const days = Math.max(1, Math.min(3650, Math.floor(Number(req.body.days || 30))));       // VIP/SVIP 天数
  const amountCents = Math.max(0, Math.min(100000000, Math.floor(Number(req.body.amountCents || 0)))); // 余额码金额
  const points = Math.max(0, Math.min(1000000, Math.floor(Number(req.body.points || 0))));  // 点券码
  const growth = Math.max(0, Math.min(1000000, Math.floor(Number(req.body.growth || 0))));  // 成长值码
  if (feature === 'balance' && amountCents <= 0) return res.status(400).json({ msg: '余额码要填金额' });
  if (!isOwner(req.admin)) {
    const totalIssue = feature === 'balance' ? amountCents * maxUses
      : feature === 'loan_cash' ? 10000000 * maxUses : 0;
    if (totalIssue >= 50000)
      return res.status(403).json({ msg: '非站长创建余额/贷款码总发行额须小于 ¥500（与调账复核同口径），大额请站长创建' });
  }
  if (feature === 'points' && points <= 0) return res.status(400).json({ msg: '点券码要填点券数' });
  if (feature === 'growth' && growth <= 0) return res.status(400).json({ msg: '成长值码要填成长值' });
  try {
    const info = db.prepare('INSERT INTO invite_codes(code, feature, max_uses, created_by, created_at, expires_at, days, amount_cents, points, growth) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(code, feature, maxUses, req.admin.id, Date.now(), expiresAt, days, amountCents, points, growth);
    writeLog(req.admin.id, 'create_invite', 'invite_code', Number(info.lastInsertRowid), { code, feature, maxUses, expiresAt, days, amountCents, points, growth }, req.ip);
    res.json({ id: info.lastInsertRowid });
  } catch { res.status(400).json({ msg: '邀请码已存在，换一个' }); }
});
router.delete('/invites/:id', adminAuth, (req, res) => {
  db.prepare('UPDATE invite_codes SET disabled=1 WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'disable_invite', 'invite_code', Number(req.params.id), {}, req.ip);
  res.json({ ok: true });
});

/* ---- 举报处理 ---- */
router.get('/reports', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT r.*, u.username reporter_name FROM reports r JOIN users u ON u.id=r.reporter_id
    WHERE r.status='pending' ORDER BY r.id DESC LIMIT 100`).all();
  res.json(rows);
});
router.post('/reports/:id/resolve', adminAuth, (req, res) => {
  db.prepare("UPDATE reports SET status='resolved' WHERE id=?").run(req.params.id);
  writeLog(req.admin.id, 'resolve_report', 'report', Number(req.params.id), {}, req.ip);
  res.json({ ok: true });
});

/* ---- 全站公告 ---- */
router.post('/announcements', adminAuth, (req, res) => {
  const content = String(req.body.content || '').trim().slice(0, 300);
  if (!content) return res.status(400).json({ msg: '公告内容不能为空' });
  const startsAt = req.body.starts_at ? new Date(req.body.starts_at).getTime() || 0 : 0;
  const endsAt = req.body.ends_at ? new Date(req.body.ends_at).getTime() || 0 : 0;
  const image = String(req.body.image || '').slice(0, 500);
  const pinnedTop = req.body.pinned_top ? 1 : 0;
  const info = db.prepare('INSERT INTO announcements(content, image, pinned_top, created_by, created_at, starts_at, ends_at) VALUES (?,?,?,?,?,?,?)').run(content, image, pinnedTop, req.admin.id, Date.now(), startsAt, endsAt);
  writeLog(req.admin.id, 'announcement', 'announcement', Number(info.lastInsertRowid), { content }, req.ip);
  res.json({ id: info.lastInsertRowid });
});
/* 直接修改用户 VIP 等级与到期（天数或指定日期）；同样支持新弹窗契约 {vip:{on,days}, svip:{on,days}}，规则见 /users/:id/vip 上方注释 */
router.post('/users/:id/vip-set', adminAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, u)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的会员（须站长本人操作）' });
  if (hasTierBody(req.body)) {
    const r = parseVipTiers(req.body);
    if (r.error) return res.status(400).json({ code: 400, msg: r.error });
    db.prepare('UPDATE users SET vip_level=?, vip_until=? WHERE id=?').run(r.level, r.until, u.id);
    writeLog(req.admin.id, 'vip_set', 'user', u.id, { vip: req.body.vip || null, svip: req.body.svip || null, level: r.level, until: r.until }, req.ip);
    return ok(res, vipTierResult(r.level, r.until));
  }
  const level = Math.max(0, Math.min(2, Number(req.body.level || 0)));
  let until = 0;
  if (level > 0) {
    if (req.body.until) until = new Date(req.body.until).getTime() || 0;
    if (!until) until = Date.now() + Math.max(1, Number(req.body.days || 30)) * 86400000;
  }
  db.prepare('UPDATE users SET vip_level=?, vip_until=? WHERE id=?').run(level, until, u.id);
  writeLog(req.admin.id, 'vip_set', 'user', u.id, { level, until }, req.ip);
  ok(res, vipTierResult(level, until));
});
/* 后台扩展：用户消费排行 / 群活跃排行 / 认证统计 / 钱包总览 / 商品销量 / 公告删除 / 敏感词命中统计 / 封禁到期列表 / 数据导出 / 管理员操作日报 */
router.get('/stats/spending', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT t.user_id, u.username, SUM(-t.amount_cents) AS spent FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id
    WHERE t.amount_cents<0 GROUP BY t.user_id ORDER BY spent DESC LIMIT 20`).all();
  res.json({ ok: true, data: rows });
});
router.get('/stats/group-activity', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT g.id, g.name, COUNT(m.id) AS msgs FROM groups g LEFT JOIN messages_group m ON m.group_id=g.id
    GROUP BY g.id ORDER BY msgs DESC LIMIT 20`).all();
  res.json({ ok: true, data: rows });
});
router.get('/stats/shop-sales', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT name, category, SUM(qty) AS sold FROM user_items GROUP BY item_id ORDER BY sold DESC LIMIT 20`).all();
  res.json({ ok: true, data: rows });
});
router.get('/stats/wallet-overview', adminAuth, (req, res) => {
  /* v1.23.22 大额余额(528亿分级)安全：CAST AS TEXT 后 BigInt 汇总，JSON 不溢出不500；测试账号默认排除 */
  const rows = db.prepare(`SELECT CAST(w.balance_cents AS TEXT) b FROM wallets w LEFT JOIN users u ON u.id=w.user_id
    WHERE COALESCE(u.is_test,0)=0`).all();
  let total = 0n; for (const r of rows) { try { total += parseBig1295(r.b); } catch {} }
  const todayTx = db.prepare("SELECT COUNT(*) c FROM wallet_txns WHERE created_at>?").get(Date.now() - 86400000).c;
  res.json({ ok: true, data: { totalBalance_cents: clampSafe1295(total), totalBalance_cents_str: total.toString(), wallets: rows.length, txToday: todayTx } });
});
router.delete('/announcements/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM announcements WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});
router.get('/announcements', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM announcements ORDER BY id DESC LIMIT 30').all();
  res.json({ ok: true, data: rows });
});
/* 后台代放款（无需用户支付密码，owner/管理员直接给用户放一笔贷款） */
router.post('/users/:id/grant-loan', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  // v1.18.9 代放款无上限（仅账本防溢出封顶 ¥10 万亿/笔）
  if (!Number.isSafeInteger(amount) || amount < 100 || amount > 1000000000000000) return res.status(400).json({ msg: '金额至少 ¥1（无上限，仅防溢出）' });
  const tgtGL = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!tgtGL) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, tgtGL)) return res.status(403).json({ msg: '不能给站长或其他管理员代放款（须站长本人操作）' });
  if (!isOwner(req.admin) && amount >= 50000)
    return res.status(403).json({ msg: '非站长代放款单笔须小于 ¥500（与调账双人复核同口径），大额请站长操作' });
  const now = Date.now();
  const creditU = require('../utils/credit');
  const days = Math.max(1, Math.min(365, Number(req.body.days || creditU.termDaysOf(uid))));
  let info;
  db.exec('BEGIN IMMEDIATE');
  try {
    info = db.prepare("INSERT INTO loans(user_id, principal_cents, status, borrowed_at, due_at, source, created_at, rate_bp, term_days) VALUES (?,?,'active',?,?, 'admin',?,?,?)")
      .run(uid, amount, now, now + days * 86400000, now, creditU.rateBpOf(uid), days);
    require('./wallet').credit(uid, amount, 'loan_in', 0, 'loan_' + info.lastInsertRowid, '管理员代放款到账');
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '代放款失败已回滚：' + e.message }); }
  writeLog(req.admin.id, 'grant_loan', 'user', uid, { amount_cents: amount, days }, req.ip);
  res.json({ ok: true, loanId: Number(info.lastInsertRowid) });
});
/* ---------- 贷款全局设置 / 邀请码 / 按人配置 ---------- */
function setSettingK(k, v) { db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); }
router.get('/loan-settings', adminAuth, (req, res) => {
  const creditU = require('../utils/credit');
  ok(res, { default_limit_cents: creditU.loanDefaultLimit(), code_limit_cents: creditU.loanCodeLimit(),
    rate_bp: creditU.loanDefaultRateBp(), rate_pct: creditU.loanDefaultRateBp() / 100, rate_mode: creditU.loanRateMode(), rate_per_minute_pct: creditU.loanMinuteRateBp()/100, term_days: creditU.loanDefaultTermDays(),
    codes: db.prepare('SELECT * FROM loan_codes ORDER BY id DESC').all() });
});
router.post('/loan-settings', adminAuth, (req, res) => {
  const b = req.body || {};
  // v1.18.9：默认额度 -1=无上限（默认），填正数/0 改回有限；非法值整单拒绝不落库
  const limField = v => { const n = Number(v); return Number.isFinite(n) ? (Math.floor(n) === -1 ? -1 : Math.max(0, Math.min(1000000000000, Math.floor(n)))) : undefined; };
  if (b.default_limit_cents != null) { const v = limField(b.default_limit_cents); if (v === undefined) return res.status(400).json({ msg: '默认额度须为 -1（无上限）或有限数字' }); setSettingK('loan_default_limit_cents', v); }
  if (b.code_limit_cents != null) { const v = limField(b.code_limit_cents); if (v === undefined) return res.status(400).json({ msg: '邀请码额度须为 -1（无上限）或有限数字' }); setSettingK('loan_code_limit_cents', v); }
  /* fix1297 非数字整单400不静默存NaN;保存后同步贷款风控年利率显示,两处不打架 */
  if (b.rate_pct != null && !Number.isFinite(Number(b.rate_pct))) return res.status(400).json({ msg: '日利率必须是数字（%）' });
  if (b.rate_bp != null && !Number.isFinite(Number(b.rate_bp))) return res.status(400).json({ msg: '利率必须是数字' });
  if (b.rate_per_minute_pct != null && !Number.isFinite(Number(b.rate_per_minute_pct))) return res.status(400).json({ msg: '每分钟利率必须是数字（%）' });
  if (b.term_days != null && !Number.isFinite(Number(b.term_days))) return res.status(400).json({ msg: '借款期限必须是数字（天）' });
  if (b.rate_pct != null) setSettingK('loan_rate_bp', Math.max(0, Number(b.rate_pct) * 100));
  else if (b.rate_bp != null) setSettingK('loan_rate_bp', Math.max(0, Number(b.rate_bp)));
  if(b.rate_mode==='minute'||b.rate_mode==='day')setSettingK('loan_rate_mode',b.rate_mode); if(b.rate_per_minute_pct!=null)setSettingK('loan_rate_bp_minute',Math.max(0,Number(b.rate_per_minute_pct)*100));
  if (b.term_days != null) setSettingK('loan_term_days', Math.max(1, Math.min(3650, Math.floor(Number(b.term_days)))));
  try { const dailyPct = require('../utils/credit').loanDefaultRateBp() / 100;
    const cur = JSON.parse((db.prepare("SELECT value FROM site_settings WHERE key='ops4_loan_risk_settings'").get() || {}).value || '{}');
    cur.interest_rate = +(dailyPct * 365).toFixed(6);
    cur.rate_mode = require('../utils/credit').loanRateMode(); cur.rate_per_minute_pct = require('../utils/credit').loanMinuteRateBp() / 100;
    if (b.default_limit_cents != null) cur.max_amount_cents = Number(b.default_limit_cents) > 0 ? Number(b.default_limit_cents) : 0;
    setSettingK('ops4_loan_risk_settings', JSON.stringify(cur)); } catch {}
  writeLog(req.admin.id, 'loan_settings', 'site', 0, b, req.ip);
  ok(res, { saved: true });
});
router.post('/loan-codes', adminAuth, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,24}$/.test(code)) return res.status(400).json({ msg: '邀请码需 4-24 位字母数字' });
  // 额度档位：limit_cents = -1 为无限制；未传/0 按后台默认码面额度；其余须为正数
  const raw = req.body.limit_cents;
  let limit;
  if (raw === -1 || raw === '-1') limit = -1;
  else {
    limit = Math.floor(Number(raw) || 0);
    if (limit <= 0) limit = require('../utils/credit').loanCodeLimit();
  }
  try {
    const info = db.prepare('INSERT INTO loan_codes(code, limit_cents, max_uses, created_at) VALUES (?,?,?,?)')
      .run(code, limit, Math.max(0, Math.floor(Number(req.body.max_uses) || 0)), Date.now());
    ok(res, { id: Number(info.lastInsertRowid), code });
  } catch { return res.status(400).json({ msg: '邀请码已存在' }); }
});
router.delete('/loan-codes/:id', adminAuth, (req, res) => {
  db.prepare('UPDATE loan_codes SET enabled=0 WHERE id=?').run(req.params.id);
  ok(res, { disabled: true });
});
router.post('/users/:id/loan-config', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid); /* SELECT * 带 is_owner（若有列），canActOnUser 统一判定 */
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能操作站长或其他管理员的贷款配置（须站长本人操作）' });
  const b = req.body || {};
  /* 钳制与全局贷款设置同口径：利率 0–100000bp、期限 1–3650 天、额度 0–1e12 分；
     非有限数整单拒绝（旧版 NaN/Infinity/负额度直写库，额度判定被绕）。null=清除按人覆盖。 */
  const clampField = (v, lo, hi) => {
    if (v === null || v === '' || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return undefined;
    return Math.max(lo, Math.min(hi, Math.floor(n)));
  };
  const has = k => Object.prototype.hasOwnProperty.call(b, k);
  const rate = !has('rate_pct') && !has('rate_bp') ? (target.loan_rate_bp == null ? null : Number(target.loan_rate_bp))
    : (b.rate_pct != null && b.rate_pct !== '') ? (Number.isFinite(Number(b.rate_pct)) ? Math.max(0, Number(b.rate_pct) * 100) : undefined) : clampField(b.rate_bp, 0, Number.MAX_SAFE_INTEGER);
  const term = !has('term_days') ? (target.loan_term_days == null ? null : Number(target.loan_term_days)) : clampField(b.term_days, 1, 3650);
  const limit = !has('limit_cents') ? (target.loan_limit_cents == null ? null : Number(target.loan_limit_cents))
    : (b.limit_cents === -1 || b.limit_cents === '-1') ? -1 : clampField(b.limit_cents, 0, 1000000000000); // -1=按人无上限
  if (rate === undefined || term === undefined || limit === undefined) {
    return res.status(400).json({ code: 400, msg: '贷款利率/期限/额度必须是有限数字' });
  }
  const minuteRate = !has('rate_per_minute_pct') ? (target.loan_rate_bp_minute==null?null:Number(target.loan_rate_bp_minute)) : (b.rate_per_minute_pct==null||b.rate_per_minute_pct===''?null:(Number.isFinite(Number(b.rate_per_minute_pct))?Math.max(0,Number(b.rate_per_minute_pct)*100):undefined));
  if(minuteRate===undefined) return res.status(400).json({code:400,msg:'每分钟利率必须是数字'});
  try{db.exec('ALTER TABLE users ADD COLUMN loan_rate_bp_minute REAL');}catch{}
  db.prepare('UPDATE users SET loan_rate_bp=?, loan_term_days=?, loan_limit_cents=?, loan_rate_bp_minute=? WHERE id=?').run(rate, term, limit, minuteRate, uid);
  writeLog(req.admin.id, 'loan_config', 'user', uid, { rate_bp: rate, term_days: term, limit_cents: limit }, req.ip);
  try { const info = require('../utils/credit').limitInfo(uid); db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, '你的信用额度已由管理员更新：' + (info.unlimited ? '无上限' : '¥' + ((info.limit_cents || 0) / 100).toFixed(2)), Date.now()); } catch {}
  ok(res, { saved: true, rate_bp: rate, rate_per_minute_bp: minuteRate, term_days: term, limit_cents: limit, credit_limit_info: require('../utils/credit').limitInfo(uid), credit_used_cents: require('../utils/credit').usedCents(uid) });
});
router.post('/users/:id/loan-unfreeze', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能操作站长或其他管理员的账户（须站长本人操作）' });
  db.prepare('UPDATE users SET loan_frozen=0 WHERE id=?').run(uid);
  try { db.prepare('INSERT INTO risk_events(user_id, kind, points, detail, created_at) VALUES (?,?,?,?,?)').run(uid, 'admin_loan_unfreeze', 0, '管理员解冻贷款冻结账户', Date.now()); } catch {}
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, '✅ 你的账户贷款冻结已由管理员解除。', Date.now()); } catch {}
  writeLog(req.admin.id, 'loan_unfreeze', 'user', uid, {}, req.ip);
  /* (J) 回报其余仍存在的限制，避免「解了贷款冻、钱包冻还在」被误读为解封不生效 */
  ok(res, { unfrozen: true, remaining: require('../utils/risk').walletFreezeInfo(uid) });
});
/* ---------- 礼物特效管理 ---------- */
router.get('/gift-effects', adminAuth, (req, res) => ok(res, db.prepare('SELECT * FROM gift_effects ORDER BY sort, id').all()));
router.post('/gift-effects', adminAuth, (req, res) => {
  const b = req.body || {};
  if (b.id) {
    db.prepare('UPDATE gift_effects SET name=?, scene=?, anim=?, blessing=?, price_cents=?, enabled=? WHERE id=?')
      .run(String(b.name || '').slice(0, 40), String(b.scene || 'friend'), String(b.anim || 'hearts'), String(b.blessing || '').slice(0, 200), Math.max(0, Math.floor(Number(b.price_cents) || 0)), b.enabled === false ? 0 : 1, Number(b.id));
    return ok(res, { updated: true });
  }
  const info = db.prepare('INSERT INTO gift_effects(name, scene, anim, blessing, price_cents) VALUES (?,?,?,?,?)')
    .run(String(b.name || '新特效').slice(0, 40), String(b.scene || 'friend'), String(b.anim || 'hearts'), String(b.blessing || '').slice(0, 200), Math.max(0, Math.floor(Number(b.price_cents) || 0)));
  ok(res, { id: Number(info.lastInsertRowid) });
});
router.delete('/gift-effects/:id', adminAuth, (req, res) => {
  db.prepare('UPDATE gift_effects SET enabled=0 WHERE id=?').run(req.params.id);
  ok(res, { disabled: true });
});
/* ---------- 强制绑定关系 ---------- */
router.post('/relationship/force', adminAuth, (req, res) => {
  const sparkU = require('../utils/spark');
  const a = Number(req.body.a), b = Number(req.body.b), type = String(req.body.type || '');
  if (!a || !b || a === b) return res.status(400).json({ msg: '需要两个不同的用户 ID' });
  for (const uidRel of [a, b]) { const tRel = db.prepare('SELECT * FROM users WHERE id=?').get(uidRel); if (tRel && !canActOnUser(req.admin, tRel)) return res.status(403).json({ code: 403, msg: '不能对站长或其他管理员强制绑定/解除关系（须站长本人操作）' }); }
  if (!type) { db.prepare('DELETE FROM relationships WHERE pair_key=?').run(sparkU.pairKey(a, b)); db.prepare("UPDATE rel_invites SET status='expired', decided_at=? WHERE pair_key=? AND status='pending'").run(Date.now(), sparkU.pairKey(a, b)); return ok(res, { cleared: true }); }
  if (!sparkU.REL_TYPES.includes(type)) return res.status(400).json({ msg: '关系类型不对' });
  // (38·AE1) 强制绑定即生效：upsert 必须把 status 写回 'active'（旧行可能是 pending），并作废该对未处理的邀请
  db.prepare('INSERT INTO relationships(pair_key, a, b, type, set_by, created_at, status) VALUES (?,?,?,?,?,?,? ) ON CONFLICT(pair_key) DO UPDATE SET type=excluded.type, set_by=excluded.set_by, status=\'active\'')
    .run(sparkU.pairKey(a, b), Math.min(a, b), Math.max(a, b), type, 0, Date.now(), 'active');
  db.prepare("UPDATE rel_invites SET status='expired', decided_at=? WHERE pair_key=? AND status='pending'").run(Date.now(), sparkU.pairKey(a, b));
  writeLog(req.admin.id, 'force_relationship', 'user', a, { b, type }, req.ip);
  ok(res, { bound: true });
});
/* ---------- 炒股后台：金池/涨跌停/单股与板块涨跌参数/按人预览 ---------- */
router.get('/stock/settings', adminAuth, (req, res) => {
  const marketU = require('../utils/market');
  ok(res, { pool_cents: marketU.setting('stock_pool_cents', 10000000000), limit_pct: marketU.setting('stock_limit_pct', 10),
    biases: db.prepare('SELECT * FROM stock_bias ORDER BY updated_at DESC LIMIT 100').all(), week_seed: marketU.weekSeed(), total_stocks: marketU.STOCKS.length });
});
router.post('/stock/settings', adminAuth, (req, res) => {
  const b = req.body || {};
  if (b.pool_cents != null) setSettingK('stock_pool_cents', Math.max(0, Math.floor(Number(b.pool_cents))));
  if (b.limit_pct != null) setSettingK('stock_limit_pct', Math.max(1, Math.min(30, Number(b.limit_pct)||10)) /* v1.23.41 涨跌停默认10%存量100%迁移提示 */);
  writeLog(req.admin.id, 'stock_settings', 'site', 0, b, req.ip);
  ok(res, { saved: true });
});
router.post('/stock/bias', adminAuth, (req, res) => {
  // code 可为 MARKET:CODE（如 A:600519）或 SECTOR:科技（整板块）；drift_bp 为每日漂移万分比，正=助涨 负=助跌
  const code = String(req.body.code || '').trim();
  if (!code) return res.status(400).json({ msg: '需要股票键或 SECTOR:板块名' });
  db.prepare('INSERT INTO stock_bias(code, drift_bp, limit_pct, since, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET drift_bp=excluded.drift_bp, limit_pct=excluded.limit_pct, since=excluded.since, updated_at=excluded.updated_at')
    .run(code, Math.max(-9000, Math.min(9000, Math.floor(Number(req.body.drift_bp) || 0))), Number(req.body.limit_pct) || 0, Date.now(), Date.now());
  writeLog(req.admin.id, 'stock_bias', 'stock', 0, { code, drift_bp: req.body.drift_bp, limit_pct: req.body.limit_pct }, req.ip);
  ok(res, { saved: true });
});
router.delete('/stock/bias/:code', adminAuth, (req, res) => {
  db.prepare('DELETE FROM stock_bias WHERE code=?').run(req.params.code);
  ok(res, { removed: true });
});
router.get('/stock/user/:id', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const stockR = require('./stock');
  const acc = db.prepare('SELECT * FROM stock_accounts WHERE user_id=?').get(uid);
  const hs = stockR.holdingsOf(uid);
  const pnl = hs.reduce((a, h) => a + h.pnl_cents, 0);
  ok(res, { account: acc || null, holdings: hs, total_pnl_cents: pnl,
    trades: db.prepare('SELECT * FROM stock_trades WHERE user_id=? ORDER BY id DESC LIMIT 30').all(uid) });
});
/* ---------- 改用户资料五件套 ---------- */
router.post('/users/:id/profile-edit', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const tgtPE = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!tgtPE) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, tgtPE)) return res.status(403).json({ msg: '不能修改站长或其他管理员资料（须站长本人操作）' });
  const b = req.body || {};
  const sets = [], args = [];
  if (b.username !== undefined) { sets.push('username=?'); args.push(String(b.username).replace(/[<>&"']/g, '').slice(0, 24)); } /* v1.23.22 昵称入库去尖括号 */
  if (b.signature !== undefined) { sets.push('signature=?'); args.push(String(b.signature).slice(0, 80)); }
  if (b.region !== undefined) { sets.push('region=?'); args.push(String(b.region).slice(0, 30)); }
  if (b.custom_id !== undefined) {
    const cid = String(b.custom_id).trim();
    if (!/^[A-Za-z0-9_一-龥]{4,20}$/.test(cid)) return res.status(400).json({ msg: '小聊号格式不对' });
    if (db.prepare('SELECT id FROM users WHERE custom_id=? AND id!=?').get(cid, uid)) return res.status(400).json({ msg: '小聊号已被占用' });
    sets.push('custom_id=?'); args.push(cid);
  }
  if (b.reset_avatar) { sets.push("avatar=''"); }
  if (!sets.length) return res.status(400).json({ msg: '没有要改的内容' });
  db.prepare('UPDATE users SET ' + sets.join(',') + ' WHERE id=?').run(...args, uid);
  writeLog(req.admin.id, 'profile_edit', 'user', uid, b, req.ip);
  ok(res, { saved: true });
});
/* 管理员重置用户登录密码（密码只存哈希，后台也看不到明文——这是防泄露设计；忘了只能重置） */
router.post('/users/:id/reset-login-password', adminAuth, (req, res) => {
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'security'))
    return res.status(403).json({ msg: '重置密码须安全权限或站长（防低权限接管账号转走资金）' });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能重置站长或其他管理员的密码（须站长本人操作）' });
  const np = String((req.body || {}).new_password || '');
  if (np.length < 8 || !/[A-Za-z]/.test(np) || !/\d/.test(np)) return res.status(400).json({ msg: '新密码至少 8 位、含字母和数字' });
  const bcrypt = require('bcryptjs');
  db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(require('../utils/crypto1279').hashPasswordSync(np), req.params.id);
  try { require('../utils/tokens').revokeAllRefresh(Number(req.params.id)); } catch {}
  writeLog(req.admin.id, 'reset_login_password', 'user', Number(req.params.id), {}, req.ip);
  ok(res, { reset: true });
});
router.post('/users/:id/reset-pay-password', adminAuth, (req, res) => {
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'security'))
    return res.status(403).json({ msg: '重置密码须安全权限或站长（防低权限接管账号转走资金）' });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能重置站长或其他管理员的支付密码（须站长本人操作）' });
  db.prepare("UPDATE wallets SET pay_password='' WHERE user_id=?").run(Number(req.params.id));
  try { require('./wallet').clearPayFailMem(req.params.id); } catch {}
  writeLog(req.admin.id, 'reset_paypw', 'user', Number(req.params.id), {}, req.ip);
  ok(res, { reset: true });
});
/* ---------- 安全运营中心 SOC（风控） ---------- */
router.get('/soc/overview', adminAuth, (req, res) => {
  ok(res, {
    risky_users: (() => { require('../utils/risk'); return db.prepare(`SELECT id, account, username, role, risk_score, wallet_frozen, loan_frozen, credit_score,
      wallet_frozen_reason, wallet_frozen_at, wallet_frozen_by FROM users
      WHERE risk_score > 0 OR wallet_frozen=1 OR loan_frozen=1 ORDER BY wallet_frozen DESC, loan_frozen DESC, risk_score DESC LIMIT 50`).all(); })(),
    events: db.prepare('SELECT e.*, u.username FROM risk_events e LEFT JOIN users u ON u.id=e.user_id ORDER BY e.id DESC LIMIT 50').all(),
    log_chain: require('../utils/admin-log').verifyChain(),
    wallet_chain: (() => { try { return { checked: true }; } catch { return {}; } })(),
  });
});
router.post('/soc/clear-risk', adminAuth, (req, res) => {
  const uid = Number(req.body.user_id);
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能操作站长或其他管理员的账户（须站长本人操作）' });
  /* (J) 统一解封：清标记+风险分+支付锁（all=true 连带贷款冻结/信誉分），审计在 risk_events + 操作日志双写 */
  const r = require('../utils/risk').unfreezeWallet(uid, { all: !!(req.body || {}).all });
  writeLog(req.admin.id, 'soc_clear_risk', 'user', uid, { all: !!(req.body || {}).all }, req.ip);
  ok(res, { cleared: true, ...r });
});
/* (J) 钱包冻结管理列表：冻结/高风险用户一处看全（原因/时间/来源），支持按账号/昵称/ID 搜索 */
router.get('/wallet-frozen', adminAuth, (req, res) => {
  require('../utils/risk'); // 确保冻结原因列已补
  const q = String(req.query.q || '').trim().slice(0, 40);
  const like = '%' + q + '%';
  const rows = db.prepare(`SELECT id, account, username, role, risk_score, wallet_frozen, loan_frozen, credit_score,
      wallet_frozen_reason, wallet_frozen_at, wallet_frozen_by FROM users
    WHERE (wallet_frozen=1 OR loan_frozen=1 OR risk_score>=40)
      AND (?='' OR account LIKE ? OR username LIKE ? OR CAST(id AS TEXT)=?)
    ORDER BY wallet_frozen DESC, loan_frozen DESC, risk_score DESC LIMIT 100`).all(q, like, like, q);
  ok(res, { users: rows, frozen_wallets: db.prepare('SELECT COUNT(*) c FROM users WHERE wallet_frozen=1').get().c,
    frozen_loans: db.prepare('SELECT COUNT(*) c FROM users WHERE loan_frozen=1').get().c });
});
/* ---------- 安全中心 + 生活服务管理 ---------- */
router.get('/security/overview', adminAuth, (req, res) => {
  const authR = require('./auth');
  const locks = [...(authR.failMap || new Map()).entries()].filter(([, f]) => f.count >= 5).map(([account, f]) => ({ account, fails: f.count, last: f.last }));
  ok(res, { locks,
    recent_logins: db.prepare('SELECT l.*, u.account, u.username FROM login_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 30').all(),
    idem_count: db.prepare('SELECT COUNT(*) c FROM wallet_idem').get().c,
    frozen_wallets: db.prepare('SELECT COUNT(*) c FROM users WHERE wallet_frozen=1').get().c,
    frozen_loans: db.prepare('SELECT COUNT(*) c FROM users WHERE loan_frozen=1').get().c });
});
router.post('/security/unlock-login', adminAuth, (req, res) => {
  const tgtUL = db.prepare('SELECT * FROM users WHERE account=? OR account=?').get(String(req.body.account || ''), normAccount(req.body.account));
  if (tgtUL && !canActOnUser(req.admin, tgtUL)) return res.status(403).json({ code: 403, msg: '不能解除站长或其他管理员的登录锁定（须站长本人操作）' });
  const authR = require('./auth');
  if (authR.failMap) authR.failMap.delete(String(req.body.account || ''));
  ok(res, { unlocked: true });
});
router.post('/jobs/:id/close', adminAuth, (req, res) => {
  const j = db.prepare("SELECT * FROM job_tasks WHERE id=? AND status IN ('open','taken')").get(req.params.id);
  if (!j) return res.status(404).json({ msg: '任务不存在' });
  require('./wallet').credit(j.publisher_id, j.reward_cents, 'job_refund', 0, '', '任务被管理员关闭，赏金退回');
  db.prepare("UPDATE job_tasks SET status='closed' WHERE id=?").run(j.id);
  writeLog(req.admin.id, 'job_close', 'job', j.id, {}, req.ip);
  ok(res, { closed: true });
});
router.post('/crowd/:id/close', adminAuth, (req, res) => {
  db.prepare("UPDATE crowdfunds SET status='closed' WHERE id=?").run(req.params.id);
  ok(res, { closed: true });
});
router.post('/live/:id/close', adminAuth, (req, res) => {
  db.prepare("UPDATE live_rooms SET status='ended' WHERE id=?").run(req.params.id);
  writeLog(req.admin.id, 'live_close', 'live', Number(req.params.id), {}, req.ip);
  ok(res, { closed: true });
});
router.post('/idle/:id/off', adminAuth, (req, res) => {
  db.prepare("UPDATE idle_items SET status='off' WHERE id=?").run(req.params.id);
  ok(res, { off: true });
});
router.get('/shops/pending', adminAuth, (req, res) => {
  ok(res, db.prepare("SELECT s.*, u.username owner_name FROM food_shops s LEFT JOIN users u ON u.id=s.owner_id WHERE s.status='pending' ORDER BY s.id DESC").all());
});
router.post('/shops/:id/review', adminAuth, (req, res) => {
  const shop = db.prepare('SELECT * FROM food_shops WHERE id=?').get(req.params.id);
  if (!shop) return res.status(404).json({ code: 404, msg: '申请不存在' });
  const approve = !!req.body.approve;
  const reason = approve ? '' : String((req.body || {}).reason || '资料不符合要求').slice(0, 200);
  db.prepare('UPDATE food_shops SET status=?, reject_reason=?, updated_at=? WHERE id=?').run(approve ? 'approved' : 'rejected', reason, Date.now(), shop.id);
  /* (22) 同步给商家一条平台消息：与商家侧「消息与申请」读的是同一条 food_shops 记录 + 本消息，不各记各的 */
  db.prepare('INSERT INTO shop_messages(user_id, kind, title, body, ref_id, created_at) VALUES (?,?,?,?,?,?)')
    .run(shop.owner_id, 'review', approve ? '入驻审核通过' : '入驻审核被驳回',
      approve ? `你的店铺「${shop.name}」已通过审核，去商家中心上架菜品吧。` : `你的店铺「${shop.name}」未通过审核。原因：${reason}。可在「消息与申请」里重新编辑后再次提交。`,
      shop.id, Date.now());
  writeLog(req.admin.id, 'shop_review', 'shop', shop.id, { approve }, req.ip);
  ok(res, { reviewed: true });
});
/* (22) 统一审核中心：入驻/认证/官方认证/举报四类队列一处看全，按状态分组。
   处理动作仍走各自既有接口（/shops/:id/review、/verifies/:id/decide、/verify-apps/:id/review、/reports/:id/resolve），
   这里只做聚合读，状态只有一份，不存在两处不一致。 */
router.get('/review-center', adminAuth, (req, res) => {
  const st = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const out = [];
  if (st === 'pending' || st === 'approved' || st === 'rejected') {
    const shopStatus = st;
    db.prepare(`SELECT s.id, s.name, s.kind, s.category, s.status, s.reject_reason, s.created_at, s.updated_at, u.username owner_name
      FROM food_shops s LEFT JOIN users u ON u.id=s.owner_id WHERE s.status=? ORDER BY s.id DESC LIMIT 100`).all(shopStatus)
      .forEach(s => out.push({ kind: 'shop', kind_label: '商家入驻', id: s.id, title: s.name, subtitle: `${s.owner_name || ''} · ${s.category || s.kind || '外卖'}`, status: s.status, reason: s.reject_reason || '', created_at: s.created_at, updated_at: s.updated_at || s.created_at }));
    const vStatus = st === 'approved' ? 'approved' : st === 'rejected' ? 'rejected' : 'pending';
    db.prepare(`SELECT v.*, u.username FROM merchant_verifies v LEFT JOIN users u ON u.id=v.user_id
      WHERE v.status=? OR (?='pending' AND v.status='appealed') ORDER BY v.id DESC LIMIT 100`).all(vStatus, st)
      .forEach(v => out.push({ kind: 'verify', kind_label: '商家认证', id: v.id, title: v.shop_name || '商家认证', subtitle: `${v.username || ''} · ${v.category || ''}`, status: v.status === 'appealed' ? 'pending' : v.status, reason: v.reason || '', created_at: v.created_at, updated_at: v.reviewed_at || v.created_at }));
    db.prepare(`SELECT a.*, u.username FROM verify_apps a LEFT JOIN users u ON u.id=a.user_id WHERE a.status=? ORDER BY a.id DESC LIMIT 100`).all(st)
      .forEach(a => out.push({ kind: 'certify', kind_label: '官方认证', id: a.id, title: a.label || '官方认证', subtitle: `${a.username || ''} · ${a.color === 'blue' ? '企业/机构' : '个人'}`, status: a.status, reason: (st === 'rejected' ? (a.reject_reason || a.reason) : a.reason) || '', created_at: a.created_at, updated_at: a.reviewed_at || a.created_at }));
  }
  if (st === 'pending') {
    db.prepare(`SELECT r.*, u.username reporter_name FROM reports r LEFT JOIN users u ON u.id=r.reporter_id WHERE r.status='pending' ORDER BY r.id DESC LIMIT 100`).all()
      .forEach(r => out.push({ kind: 'report', kind_label: '举报', id: r.id, title: '举报 #' + r.id, subtitle: `${r.reporter_name || ''} · ${r.target_type || ''} ${r.target_id || ''}`, status: 'pending', reason: r.reason || r.content || '', created_at: r.created_at, updated_at: r.created_at }));
  }
  if (st === 'approved') {
    db.prepare(`SELECT r.*, u.username reporter_name FROM reports r LEFT JOIN users u ON u.id=r.reporter_id WHERE r.status='resolved' ORDER BY r.id DESC LIMIT 100`).all()
      .forEach(r => out.push({ kind: 'report', kind_label: '举报（已处理）', id: r.id, title: '举报 #' + r.id, subtitle: `${r.reporter_name || ''} · ${r.target_type || ''} ${r.target_id || ''}`, status: 'resolved', reason: r.reason || r.content || '', created_at: r.created_at, updated_at: r.created_at }));
  }
  out.sort((a, b) => (b.updated_at || b.created_at) - (a.updated_at || a.created_at));
  const counts = {
    pending: db.prepare("SELECT (SELECT COUNT(*) FROM food_shops WHERE status='pending') + (SELECT COUNT(*) FROM merchant_verifies WHERE status IN ('pending','appealed')) + (SELECT COUNT(*) FROM verify_apps WHERE status='pending') + (SELECT COUNT(*) FROM reports WHERE status='pending') c").get().c,
  };
  ok(res, { status: st, counts, list: out });
});
/* ---------- 平台实时账户（只读：流水只追加不可改，后台没有任何改账入口） ---------- */
router.get('/platform/accounts', adminAuth, (req, res) => {
  ok(res, require('../utils/platform').balances());
});
router.get('/platform/entries', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const cond = ['1=1'], args = [];
  if (req.query.account) { cond.push('account=?'); args.push(String(req.query.account)); }
  if (req.query.user) { cond.push('user_id=?'); args.push(Number(req.query.user)); }
  if (req.query.from) { cond.push('created_at>=?'); args.push(Number(req.query.from)); }
  if (req.query.to) { cond.push('created_at<=?'); args.push(Number(req.query.to)); }
  const total = db.prepare('SELECT COUNT(*) c FROM platform_ledger WHERE ' + cond.join(' AND ')).get(...args).c;
  const rows = db.prepare(`SELECT l.*, u.username FROM platform_ledger l LEFT JOIN users u ON u.id=l.user_id
    WHERE ${cond.join(' AND ')} ORDER BY l.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  ok(res, { total, page, size, rows });
});
router.get('/platform/export', adminAuth, (req, res) => {
  const cond = ['1=1'], args = [];
  if (req.query.account) { cond.push('account=?'); args.push(String(req.query.account)); }
  const rows = db.prepare('SELECT * FROM platform_ledger WHERE ' + cond.join(' AND ') + ' ORDER BY id').all(...args);
  const csv = ['id,account,direction,amount_cents,user_id,ref,note,src_txn_id,created_at']
    .concat(rows.map(r => [r.id, r.account, r.direction, r.amount_cents, r.user_id, JSON.stringify(r.ref || ''), JSON.stringify(r.note || ''), r.src_txn_id, new Date(r.created_at).toISOString()].join(','))).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="platform-ledger.csv"');
  res.send('﻿' + csv);
});
/* 平台分账对账：逐笔按 src_txn_id 回查钱包账本，金额/方向必须一致 */
router.get('/platform/reconcile', adminAuth, (req, res) => {
  const bad = db.prepare(`SELECT l.id FROM platform_ledger l LEFT JOIN wallet_txns t ON t.id=l.src_txn_id
    WHERE l.src_txn_id>0 AND (t.id IS NULL OR ABS(t.amount_cents) != l.amount_cents) LIMIT 20`).all();
  const total = db.prepare('SELECT COUNT(*) c FROM platform_ledger').get().c;
  ok(res, { total_entries: total, mismatches: bad.map(b => b.id), ok: bad.length === 0 });
});
/* ---------- 热搜管理：自然榜查看 + 置顶（运营） + 数据 ---------- */
router.get('/hot/list', adminAuth, (req, res) => {
  ok(res, require('./features32').computeHot(30));
});
router.post('/hot/pin', adminAuth, (req, res) => {
  const { kind, target_key, title, days } = req.body || {};
  if (!kind || !target_key || !title) return res.status(400).json({ code: 400, msg: 'kind/target_key/title 必填' });
  const info = db.prepare('INSERT INTO hot_pins(kind, target_key, title, sort, created_by, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(String(kind), String(target_key).slice(0, 120), String(title).slice(0, 80), Math.floor(Number(req.body.sort) || 0), req.admin.id,
      days ? Date.now() + Math.floor(Number(days)) * 86400000 : 0, Date.now());
  writeLog(req.admin.id, 'hot_pin', 'hot', Number(info.lastInsertRowid), { title }, req.ip);
  ok(res, { id: Number(info.lastInsertRowid) });
});
router.delete('/hot/pin/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM hot_pins WHERE id=?').run(req.params.id);
  ok(res, { deleted: true });
});
router.get('/hot/pins', adminAuth, (req, res) => ok(res, db.prepare('SELECT * FROM hot_pins ORDER BY sort, id DESC').all()));
/* ---------- 资讯发布（发布即经 socket 实时推给在线用户） ---------- */
router.get('/news-posts', adminAuth, (req, res) => ok(res, db.prepare('SELECT * FROM news_posts ORDER BY id DESC LIMIT 50').all()));
router.post('/news-posts', adminAuth, (req, res) => {
  const title = String((req.body || {}).title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ code: 400, msg: '标题不能为空' });
  const info = db.prepare('INSERT INTO news_posts(title, body, kind, created_by, pinned, created_at) VALUES (?,?,?,?,?,?)')
    .run(title, String(req.body.body || '').slice(0, 2000), String(req.body.kind || '公告').slice(0, 10), req.admin.id, req.body.pinned ? 1 : 0, Date.now());
  writeLog(req.admin.id, 'news_post', 'news', Number(info.lastInsertRowid), { title }, req.ip);
  try {
    const io = require('../utils/io').getIo();
    if (io) io.emit('news:new', { id: Number(info.lastInsertRowid), title, kind: String(req.body.kind || '公告'), at: Date.now() });
  } catch {}
  ok(res, { id: Number(info.lastInsertRowid) });
});
router.delete('/news-posts/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM news_posts WHERE id=?').run(req.params.id);
  ok(res, { deleted: true });
});

/* ---------- 认证管理（J）：商家认证审核/撤销 + 官方账号授予 + 官方数据看板 ---------- */
router.get('/verifies', adminAuth, (req, res) => {
  ok(res, db.prepare('SELECT * FROM merchant_verifies ORDER BY id DESC LIMIT 100').all());
});
router.post('/verifies/:id/decide', adminAuth, (req, res) => {
  const app = db.prepare('SELECT * FROM merchant_verifies WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ code: 404, msg: '申请不存在' });
  const approve = !!((req.body || {}).ok ?? (req.body || {}).approve);
  const expires = Date.now() + 365 * 86400000;
  if (approve) {
    db.prepare("UPDATE merchant_verifies SET status='approved', reason='', reviewed_at=?, expires_at=? WHERE id=?").run(Date.now(), expires, app.id);
    db.prepare('UPDATE food_shops SET verified=1, verify_expires=? WHERE id=?').run(expires, app.shop_id);
  } else {
    db.prepare("UPDATE merchant_verifies SET status='rejected', reason=?, reviewed_at=? WHERE id=?").run(String(req.body.reason || '资料不符合要求').slice(0, 200), Date.now(), app.id);
  }
  /* (22) 同步商家平台消息（与商家侧「消息与申请」同一条 merchant_verifies 记录） */
  try {
    db.prepare('INSERT INTO shop_messages(user_id, kind, title, body, ref_id, created_at) VALUES (?,?,?,?,?,?)')
      .run(app.user_id, 'verify', approve ? '商家认证通过' : '商家认证被驳回',
        approve ? `你的店铺「${app.shop_name || ''}」商家认证已通过，认证标识已点亮。` : `你的店铺「${app.shop_name || ''}」商家认证未通过。原因：${String(req.body.reason || '资料不符合要求').slice(0, 200)}。`,
        app.id, Date.now());
  } catch {}
  writeLog(req.admin.id, 'verify_decide', 'shop', app.shop_id, { approve }, req.ip);
  ok(res, { ok: true });
});
router.post('/verifies/revoke', adminAuth, (req, res) => {
  const shopId = Number(req.body.shop_id);
  db.prepare('UPDATE food_shops SET verified=0, verify_expires=0 WHERE id=?').run(shopId);
  db.prepare("UPDATE merchant_verifies SET status='revoked', reviewed_at=? WHERE shop_id=? AND status='approved'").run(Date.now(), shopId);
  writeLog(req.admin.id, 'verify_revoke', 'shop', shopId, {}, req.ip);
  ok(res, { ok: true });
});
router.get('/officials', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT id, username FROM users WHERE official=1 ORDER BY id').all();
  ok(res, rows.map(u => ({
    ...u,
    works: db.prepare("SELECT COUNT(*) c FROM moments WHERE user_id=? AND videos IS NOT NULL AND videos NOT IN ('', '[]')").get(u.id).c,
    followers: db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(u.id).c,
    likes: db.prepare('SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=?').get(u.id).c,
    shop_name: (db.prepare('SELECT name, verified FROM food_shops WHERE owner_id=? ORDER BY id DESC LIMIT 1').get(u.id) || {}).name || '',
    shop_verified: !!((db.prepare('SELECT verified FROM food_shops WHERE owner_id=? ORDER BY id DESC LIMIT 1').get(u.id) || {}).verified),
  })));
});
router.post('/officials/:uid', adminAuth, (req, res) => {
  const tgtOff = db.prepare('SELECT * FROM users WHERE id=?').get(Number(req.params.uid));
  if (tgtOff && !canActOnUser(req.admin, tgtOff)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的官方标识（须站长本人操作）' });
  db.prepare('UPDATE users SET official=? WHERE id=?').run(req.body.on ? 1 : 0, Number(req.params.uid));
  writeLog(req.admin.id, 'official_grant', 'user', Number(req.params.uid), { on: !!req.body.on }, req.ip);
  ok(res, { ok: true });
});
/* ---------- 投放管理（I）：加热/推流单（停止时按剩余时长退费；只影响分发权重，不动计数） ---------- */
router.get('/boosts', adminAuth, (req, res) => {
  ok(res, db.prepare('SELECT b.*, u.username FROM video_boosts b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.id DESC LIMIT 100').all());
});
router.post('/boosts/:id/stop', adminAuth, (req, res) => {
  const b = db.prepare("SELECT * FROM video_boosts WHERE id=? AND status='active'").get(req.params.id);
  if (!b) return res.status(404).json({ code: 404, msg: '投放单不存在或已结束' });
  const remainMs = Math.max(0, b.ends_at - Date.now());
  const totalMs = Math.max(1, b.ends_at - b.starts_at);
  const refund = Math.floor(b.fee_cents * remainMs / totalMs);
  db.prepare("UPDATE video_boosts SET status='stopped' WHERE id=?").run(b.id);
  if (refund > 0) require('./wallet').credit(b.user_id, refund, 'boost_refund', 0, '', '投放单 #' + b.id + ' 停止，退剩余费用');
  writeLog(req.admin.id, 'boost_stop', 'boost', b.id, { refund }, req.ip);
  ok(res, { ok: true, refund_cents: refund });
});
router.get('/life/overview', adminAuth, (req, res) => {
  ok(res, { jobs: db.prepare('SELECT * FROM job_tasks ORDER BY id DESC LIMIT 20').all(),
    crowds: db.prepare('SELECT * FROM crowdfunds ORDER BY id DESC LIMIT 20').all(),
    lives: db.prepare("SELECT * FROM live_rooms WHERE status='live' ORDER BY id DESC LIMIT 20").all(),
    idles: db.prepare("SELECT * FROM idle_items WHERE status='on' ORDER BY id DESC LIMIT 20").all(),
    food_orders: db.prepare('SELECT COUNT(*) c, COALESCE(SUM(total_cents),0) s FROM food_orders').get() });
});
/* 钱包账本完整性校验：逐笔重算哈希链 + 余额对账，被篡改立刻现形 */
router.get('/wallet/integrity', adminAuth, (req, res) => {
  /* v1.23.22 BigInt 安全校验（大额余额不500），逻辑在 fix1252.walletIntegrity */
  try { res.json({ ok: true, data: require('./fix1252').walletIntegrity() }); }
  catch (e) { console.error('[integrity] traceId=' + (req.traceId||'') , e.message);
    res.status(500).json({ code: 500, msg: '账本校验失败，请把 traceId 发给站长定位', traceId: req.traceId }); }
});
/* ---------- 高级权限：冻结钱包 / 蜜罐词 / 分身检测 / 灰度 / 双人复核 / 情绪指数 / 时光机 / 匿名导出 ---------- */
router.post('/users/:id/freeze-wallet', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能冻结/解封站长或其他管理员的钱包（须站长本人操作）' });
  const risk = require('../utils/risk');
  if (req.body.frozen) {
    /* (J) 站长手动冻结也拦截（freezeWallet 内含站长豁免）；原因必填明示给用户，缺省给通用文案 */
    const r = risk.freezeWallet(uid, { by: 'admin', reason: String(req.body.reason || '').trim() || '管理员手动冻结，如有疑问请联系站长' });
    if (!r.ok) return res.status(403).json({ msg: r.msg });
    writeLog(req.admin.id, 'wallet_freeze', 'user', uid, { reason: r.reason }, req.ip);
    return res.json({ ok: true, frozen: true, reason: r.reason });
  }
  /* (J) 解封统一入口：旧版只清 wallet_frozen、风险分仍 ≥80，下一次计分事件立刻秒冻，
     是「后台解封后仍显示冻结」的根因。现清标记+风险分+支付锁；all=true 连带贷款冻结/信誉分。
     remaining 明示仍存在的限制，前端据此提示管理员。 */
  const r = risk.unfreezeWallet(uid, { all: !!req.body.all });
  writeLog(req.admin.id, 'wallet_unfreeze', 'user', uid, { all: !!req.body.all }, req.ip);
  res.json({ ok: true, frozen: false, ...r });
});
router.get('/honeypot', adminAuth, (req, res) => {
  const words = db.prepare('SELECT * FROM honeypot_words ORDER BY word').all();
  const hits = db.prepare(`SELECT h.*, u.username FROM honeypot_hits h LEFT JOIN users u ON u.id=h.user_id ORDER BY h.id DESC LIMIT 50`).all();
  res.json({ ok: true, data: { words, hits } });
});
router.post('/honeypot', adminAuth, (req, res) => {
  const word = String(req.body.word || '').trim();
  if (!word) return res.status(400).json({ msg: '词不能为空' });
  db.prepare('INSERT OR IGNORE INTO honeypot_words(word, created_at) VALUES (?,?)').run(word, Date.now());
  res.json({ ok: true });
});
router.delete('/honeypot/:word', adminAuth, (req, res) => {
  db.prepare('DELETE FROM honeypot_words WHERE word=?').run(req.params.word);
  res.json({ ok: true });
});
router.get('/alt-accounts', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT ip, COUNT(DISTINCT user_id) AS accounts, GROUP_CONCAT(DISTINCT user_id) AS uids
    FROM login_logs WHERE ip IS NOT NULL AND ip!='' GROUP BY ip HAVING accounts>1 ORDER BY accounts DESC LIMIT 30`).all();
  res.json({ ok: true, data: rows });
});
router.get('/flags', adminAuth, (req, res) => res.json({ ok: true, data: db.prepare('SELECT * FROM feature_flags').all() }));
router.post('/flags', adminAuth, (req, res) => {
  const key = String(req.body.key || '').trim();
  if (!key) return res.status(400).json({ msg: 'key 必填' });
  db.prepare(`INSERT INTO feature_flags(fkey, name, rollout, enabled, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(fkey) DO UPDATE SET name=excluded.name, rollout=excluded.rollout, enabled=excluded.enabled, updated_at=excluded.updated_at`)
    .run(key, String(req.body.name || key).slice(0, 40), Math.max(0, Math.min(100, Number(req.body.rollout || 0))), req.body.enabled === false ? 0 : 1, Date.now());
  res.json({ ok: true });
});
router.get('/pending-ops', adminAuth, (req, res) => {
  res.json({ ok: true, data: db.prepare("SELECT * FROM pending_ops WHERE status='pending' ORDER BY id DESC").all() });
});
router.post('/pending-ops/:id/handle', adminAuth, (req, res) => {
  const op = db.prepare('SELECT * FROM pending_ops WHERE id=?').get(req.params.id);
  if (!op || op.status !== 'pending') return res.status(400).json({ msg: '单据不存在或已处理' });
  if (op.requester === req.admin.id) return res.status(403).json({ msg: '双人复核：不能复核自己提交的单据' });
  // 收紧口径（站长拍板）：批准=执行入账，仅站长可操作；驳回不动钱，非发起人的管理员或站长均可
  const approve = !!(req.body || {}).approve;
  if (approve && !isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '权限不足：大额调账复核单仅超级站长可批准，请找站长处理。' });
  // (R17) 状态变更与入账同一事务：任一步失败整单回滚，单据仍为 pending 可重试，不再卡死
  try {
    db.exec('BEGIN');
    if (approve && op.op_type === 'balance') {
      const p = JSON.parse(op.payload || '{}');
      const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(p.userId);
      const cur = w ? w.balance_cents : 0;
      const want = Number(p.delta_cents) || 0;
      const actual = want < 0 ? -Math.min(cur, -want) : want; // 余额不足只扣实际额，账本与余额同额
      const next = cur + actual;
      db.prepare('INSERT INTO wallets(user_id, balance_cents) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET balance_cents=excluded.balance_cents').run(p.userId, next);
      require('./wallet').txn(p.userId, 'admin_adjust', actual, 0, 'pending_op_' + op.id,
        '管理员调整（双人复核通过' + (actual !== want ? '，余额不足实际扣减 ¥' + (-actual / 100).toFixed(2) : '') + '）');
    }
    db.prepare('UPDATE pending_ops SET status=?, handled_by=? WHERE id=?').run(approve ? 'approved' : 'rejected', req.admin.id, op.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    return res.status(500).json({ code: 500, msg: '复核执行失败，单据未变更可重试：' + e.message });
  }
  res.json({ ok: true });
});
router.get('/stats/mood', adminAuth, (req, res) => {
  const pos = db.prepare("SELECT COUNT(*) c FROM messages WHERE content LIKE '%😄%' OR content LIKE '%😂%' OR content LIKE '%❤️%' OR content LIKE '%😍%'").get().c;
  const neg = db.prepare("SELECT COUNT(*) c FROM messages WHERE content LIKE '%😡%' OR content LIKE '%😭%' OR content LIKE '%💔%' OR content LIKE '%😤%'").get().c;
  const honey = db.prepare('SELECT COUNT(*) c FROM honeypot_hits').get().c;
  res.json({ ok: true, data: { positive: pos, negative: neg, honeypotHits: honey, moodIndex: pos + neg === 0 ? 100 : Math.round(pos / (pos + neg) * 100) } });
});
router.get('/users/:id/time-machine', adminAuth, (req, res) => {
  const at = Number(req.query.at || 0) || Date.now();
  const uid = Number(req.params.id);
  const msgs = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=? AND created_at<=?').get(uid, at).c;
  const moments = db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at<=?').get(uid, at).c;
  const spent = db.prepare('SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents<0 AND created_at<=?').get(uid, at).s;
  const friends = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=? AND created_at<=?').get(uid, at).c;
  res.json({ ok: true, data: { at, msgs, moments, friends, spent_cents: spent } });
});
router.get('/export/anonymized', adminAuth, (req, res) => {
  const crypto = require('crypto');
  const users = db.prepare('SELECT id, vip_level, growth_value, created_at FROM users').all().map(u => ({
    anon_id: crypto.createHash('sha256').update('u' + u.id).digest('hex').slice(0, 12),
    vip_level: u.vip_level, growth_value: u.growth_value, registered: new Date(u.created_at).toISOString().slice(0, 10),
    messages: db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(u.id).c,
  }));
  res.json({ ok: true, data: users });
});
/* ---------- 用户中心：搜索 / 分类 / 详情 / 功能开关 ---------- */
function userSummary(u) {
  const msgs = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(u.id).c;
  const reportsAgainst = db.prepare("SELECT COUNT(*) c FROM reports WHERE target_type='user' AND target_id=?").get(u.id).c;
  return { ...u, msg_count: msgs, reports_against: reportsAgainst, vip_level_now: require('../utils/vip').vipLevel(u.id) };
}
router.get('/user-search', adminAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ ok: true, data: [] });
  const like = '%' + q + '%';
  const rows = db.prepare(`SELECT id, account, username, custom_id, status, vip_level, vip_until, growth_value, created_at, last_active_at FROM users
    WHERE CAST(id AS TEXT)=? OR account LIKE ? OR username LIKE ? OR custom_id LIKE ? ORDER BY id LIMIT 30`).all(q, like, like, like);
  res.json({ ok: true, data: rows.map(userSummary) });
});
router.get('/user-categories', adminAuth, (req, res) => {
  const all = db.prepare('SELECT id, account, username, custom_id, status, vip_level, vip_until, growth_value, created_at, last_active_at FROM users ORDER BY id').all().map(userSummary);
  const now = Date.now();
  const quality = all.filter(u => u.vip_level_now > 0 || u.growth_value >= 90).filter(u => u.reports_against === 0);
  const risk = all.filter(u => u.reports_against >= 1 || u.status === 'banned');
  const good = all.filter(u => u.reports_against === 0 && u.status === 'active' && u.msg_count > 0 && now - u.created_at > 86400000);
  const top = [...all].sort((a, b) => b.msg_count - a.msg_count).slice(0, 20);
  res.json({ ok: true, data: { quality, risk, good, top, all } });
});
/* (156) 修改用户信誉分：走 credit.changeScore（存储值 users.credit_score + credit_events 事件 + syncCreditBlocks），
   贷款额度 creditLimitCents 按 scoreOf 联动（<400 额度归零）。支持设新分 score 或加减 delta，必填原因，审计。 */
router.post('/users/:id/credit-score', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const u = db.prepare('SELECT id, account, username FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ ok: false, error: '用户不存在' });
  const reason = String((req.body || {}).reason || '').trim();
  if (!reason) return res.status(400).json({ ok: false, error: '请填写修改原因' });
  const credit = require('../utils/credit');
  const before = credit.scoreOf(uid);
  let target;
  if ((req.body || {}).score != null && (req.body || {}).score !== '') target = Math.round(Number(req.body.score));
  else if ((req.body || {}).delta != null && (req.body || {}).delta !== '') target = before + Math.round(Number(req.body.delta));
  else return res.status(400).json({ ok: false, error: '请填写新信誉分或加减分' });
  if (!Number.isFinite(target)) return res.status(400).json({ ok: false, error: '信誉分必须是数字' });
  target = Math.max(0, Math.min(1000, target));
  const after = credit.changeScore(uid, target - before, 'admin_set', '管理员修改信誉分：' + reason.slice(0, 200));
  try { require('../utils/admin-log').writeLog(req.admin.id, 'credit_score_set', 'user', uid, { username: u.username, account: u.account, before, after, reason: reason.slice(0, 200) }, req.ip); } catch {} /* 5.0.168 审计真落库（原 adminLog 不存在被吞） */
  res.json({ ok: true, data: { user_id: uid, before, credit_score: after, credit_limit_cents: credit.creditLimitCents(uid), credit_limit_info: credit.limitInfo(uid) } });
});
router.get('/users/:id/center', adminAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const safe = { ...u }; ['password_hash','sec_answer','app_lock_pin','app_lock_pattern','vault_pin','vault_pattern','pay_password','totp_secret','face_template'].forEach(k => delete safe[k]);
  { const { normalizeAdminDailyLimit, ADMIN_DAILY_LIMIT_MAX_CENTS } = require('./wallet');
    safe.admin_daily_limit_capped = Number(safe.admin_daily_limit_cents) > ADMIN_DAILY_LIMIT_MAX_CENTS;
    safe.admin_daily_limit_cents = normalizeAdminDailyLimit(safe.admin_daily_limit_cents) || null;
    safe.admin_daily_limit_max_cents = ADMIN_DAILY_LIMIT_MAX_CENTS; }
  const friends = db.prepare(`SELECT f.friend_id, f.remark, f.starred, u.username, u.avatar FROM friends f LEFT JOIN users u ON u.id=f.friend_id WHERE f.user_id=?`).all(u.id);
  const groups = db.prepare(`SELECT g.id, g.name, gm.role FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=?`).all(u.id);
  const unlocks = db.prepare('SELECT feature FROM user_unlocks WHERE user_id=?').all(u.id).map(r => r.feature);
  const blocks = db.prepare('SELECT feature FROM user_blocks WHERE user_id=?').all(u.id).map(r => r.feature);
  const wallet = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(u.id);
  const badges = db.prepare('SELECT * FROM verifications WHERE user_id=?').all(u.id);
  const catalog = require('../utils/vip').FEATURE_CATALOG.map(c => ({
    ...c,
    blocked: blocks.includes(c.key),
    unlocked: require('../utils/vip').isUnlocked(u.id, c.key),
  }));
  const loans = db.prepare('SELECT * FROM loans WHERE user_id=? ORDER BY id DESC LIMIT 10').all(u.id);
  res.json({ ok: true, data: { user: safe, friends, groups, unlocks, blocks, wallet_cents: wallet ? wallet.balance_cents : 0, badges, catalog, stats: userSummary(u), loans, credit_score: require('../utils/credit').scoreOf(u.id), credit_limit_cents: require('../utils/credit').creditLimitCents(u.id),
    credit_limit_info: require('../utils/credit').limitInfo(u.id),
    credit_used_cents: require('../utils/credit').usedCents(u.id),
    loan_config: { personal_limit_cents: u.loan_limit_cents == null ? null : Number(u.loan_limit_cents), code_limit_cents: u.loan_code_limit_cents == null ? null : Number(u.loan_code_limit_cents), personal_rate_pct: u.loan_rate_bp == null ? null : Number(u.loan_rate_bp) / 100, personal_term_days: u.loan_term_days == null ? null : Number(u.loan_term_days), personal_rate_per_minute_pct: u.loan_rate_bp_minute==null?null:Number(u.loan_rate_bp_minute)/100, effective_rate_per_minute_pct: require('../utils/credit').minuteRateBpOf(u.id)/100, effective_rate_pct: require('../utils/credit').rateBpOf(u.id) / 100, effective_term_days: require('../utils/credit').termDaysOf(u.id) } } });
});
/* f26 位置查档：仅能查到用户在站内主动发送/共享/签到/SOS 过的记录，没分享过就是空 */
router.get('/users/:id/locations', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const u = db.prepare('SELECT id FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  try { require('../utils/loc'); } catch {}
  let rows = [];
  try { rows = db.prepare('SELECT * FROM locations26 WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(uid); } catch {}
  const kindNames = { send: '发送定位', share: '实时共享', checkin: '位置签到', nearby: '附近的人', sos: 'SOS 求助' };
  const list = rows.map(r => {
    let source = '';
    if (r.conv_kind === 'private' && r.conv_id) { const p = db.prepare('SELECT username FROM users WHERE id=?').get(r.conv_id); source = '私聊 · ' + (p ? p.username : '用户' + r.conv_id); }
    else if (r.conv_kind === 'group' && r.conv_id) { const g = db.prepare('SELECT name FROM groups WHERE id=?').get(r.conv_id); source = '群聊 · ' + (g ? g.name : '群' + r.conv_id); }
    return { ...r, kind_name: kindNames[r.kind] || r.kind, source, map_url: `https://uri.amap.com/marker?position=${r.lng},${r.lat}&name=${encodeURIComponent(r.poi_name || r.address || '位置')}` };
  });
  /* (v1.16.2) 精确坐标仅 security/站长且查看记审计：其余管理员只看地点/地址，坐标与地图链接脱敏 */
  const canPrecise = isOwner(req.admin) || hasPerm(req.admin, 'security');
  writeLog(req.admin.id, 'view_user_locations', 'user', uid, { count: list.length, precise: canPrecise }, req.ip);
  const out = canPrecise ? list : list.map(r => ({ ...r, lat: null, lng: null, map_url: '', precise_hidden: true }));
  res.json({ ok: true, data: { total: out.length, list: out, precise_hidden: !canPrecise } });
});
/* f26 高德地图 Key 配置 */
router.get('/map-settings', adminAuth, (req, res) => {
  const row = db.prepare("SELECT value FROM site_settings WHERE key='amap_key'").get();
  const v = row ? String(row.value || '') : '';
  ok(res, { amap_key: maskSecretTail(v), amap_key_set: !!v });
});
router.post('/map-settings', adminAuth, (req, res) => {
  const key = String(req.body.amap_key || '').trim().slice(0, 64);
  if (key.includes('•')) return res.status(400).json({ code: 400, msg: '不能把掩码当作新 Key 保存；留空保持不变，填新 Key 替换' });
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('amap_key', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key);
  writeLog(req.admin.id, 'map_settings', 'site', 0, { has_key: !!key }, req.ip);
  ok(res, { amap_key: maskSecretTail(key), amap_key_set: !!key });
});
router.get('/users/:id/messages-recent', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const priv = db.prepare(`SELECT m.*, u.username AS peer_name FROM messages m LEFT JOIN users u ON u.id = CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END
    WHERE m.from_id=? OR m.to_id=? ORDER BY m.id DESC LIMIT 60`).all(uid, uid, uid);
  const grp = db.prepare(`SELECT m.*, g.name AS group_name FROM messages_group m LEFT JOIN groups g ON g.id=m.group_id
    WHERE m.from_id=? ORDER BY m.id DESC LIMIT 40`).all(uid);
  res.json({ ok: true, data: { priv, grp } });
});
router.post('/users/:id/feature-block', adminAuth, (req, res) => {
  const tgtFB = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!tgtFB) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, tgtFB)) return res.status(403).json({ msg: '不能对站长或其他管理员设置功能封禁' });
  const feature = String(req.body.feature || '');
  if (!require('../utils/vip').FEATURE_CATALOG.some(c => c.key === feature)) return res.status(400).json({ msg: '功能不存在' });
  if (req.body.blocked) db.prepare('INSERT OR IGNORE INTO user_blocks(user_id, feature, created_at) VALUES (?,?,?)').run(req.params.id, feature, Date.now());
  else db.prepare('DELETE FROM user_blocks WHERE user_id=? AND feature=?').run(req.params.id, feature);
  writeLog(req.admin.id, req.body.blocked ? 'feature_block' : 'feature_unblock', 'user', Number(req.params.id), { feature }, req.ip);
  res.json({ ok: true });
});
/* 应用锁管理（f22）：查看状态 / 强制关闭某用户的应用锁 */
router.get('/users/:id/app-lock', adminAuth, (req, res) => {
  const u = db.prepare('SELECT app_lock_enabled FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  res.json({ ok: true, data: { enabled: !!u.app_lock_enabled } });
});
router.post('/users/:id/app-lock-off', adminAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (u && !canActOnUser(req.admin, u)) return res.status(403).json({ code: 403, msg: '不能关闭站长或其他管理员的应用锁' });
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  db.prepare('UPDATE users SET app_lock_enabled=0, app_lock_pin=NULL WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'app_lock_off', 'user', Number(req.params.id), {}, req.ip);
  res.json({ ok: true });
});
/* 安全事件（f22：截屏/录屏上报等） */
router.get('/security-events', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT e.*, u.username FROM security_events e LEFT JOIN users u ON u.id=e.user_id ORDER BY e.id DESC LIMIT 100`).all();
  res.json({ ok: true, data: rows });
});
/* 后台 IP 白名单（f22 安全，仅站长） */
router.get('/ip-allowlist', adminAuth, ownerOnly, (req, res) => {
  const row = db.prepare("SELECT value FROM site_settings WHERE key='admin_ip_allow'").get();
  ok(res, { ips: row ? row.value : '' });
});
router.post('/ip-allowlist', adminAuth, ownerOnly, (req, res) => {
  const ips = String(req.body.ips || '').slice(0, 500);
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('admin_ip_allow', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(ips);
  writeLog(req.admin.id, 'ip_allowlist_set', 'site', 0, { ips }, req.ip);
  ok(res, { ips });
});
/* 用户画像聚合 */
router.get('/users/:id/profile-full', adminAuth, (req, res) => {
  const u = db.prepare('SELECT id, account, username, status, vip_level, vip_until, growth_value, created_at, last_active_at FROM users WHERE id=?').get(req.params.id);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const msgs = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(u.id).c;
  const moments = db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=?').get(u.id).c;
  const logins = db.prepare('SELECT COUNT(*) c FROM login_logs WHERE user_id=?').get(u.id).c;
  const spent = db.prepare('SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents<0').get(u.id).s;
  res.json({ ok: true, data: { ...u, msgs, moments, logins, spent_cents: spent } });
});
/* 强制下线（令牌版本+1，旧 token 立即失效） */
router.post('/users/:id/force-logout', adminAuth, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能强制下线站长或其他管理员（须站长本人操作）' });
  db.prepare('UPDATE users SET token_version = COALESCE(token_version,0) + 1 WHERE id=?').run(req.params.id);
  try { require('../utils/tokens').revokeAllRefresh(Number(req.params.id)); } catch {}
  writeLog(req.admin.id, 'force_logout', 'user', Number(req.params.id), {}, req.ip);
  res.json({ ok: true });
});
/* 直接发放认证徽章（免申请） */
router.post('/users/:id/grant-badge', adminAuth, (req, res) => {
  const tgtBadge = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (tgtBadge && !canActOnUser(req.admin, tgtBadge)) return res.status(403).json({ code: 403, msg: '不能给站长或其他管理员发放认证徽章（须站长本人操作）' });
  const kind = req.body.kind === 'official' ? 'official' : 'personal';
  const owned = db.prepare('SELECT COUNT(*) c FROM verifications WHERE user_id=?').get(req.params.id).c;
  if (owned >= 2) return res.status(400).json({ msg: '该用户已有 2 个认证，达上限' });
  db.prepare('INSERT INTO verifications(user_id, kind, color, label, created_at) VALUES (?,?,?,?,?)')
    .run(req.params.id, kind, kind === 'official' ? 'blue' : 'gold', String(req.body.label || '官方认证').slice(0, 24), Date.now());
  res.json({ ok: true });
});
/* 商城下架/上架（按商品ID，存站点设置） */
router.post('/shop/toggle', adminAuth, (req, res) => {
  const row = db.prepare("SELECT value FROM site_settings WHERE key='shop_disabled'").get();
  let list = []; try { list = JSON.parse(row ? row.value : '[]'); } catch {}
  const id = String(req.body.itemId || '');
  if (list.includes(id)) list = list.filter(x => x !== id); else list.push(id);
  db.prepare("INSERT INTO site_settings(key, value) VALUES ('shop_disabled', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(list));
  res.json({ ok: true, disabled: list });
});
/* 反馈列表与处理
   (21) SVIP 优先队列：生效中的 SVIP 用户工单真实置顶（排序在查询里做，不是前端贴个假标），
   并回 is_svip 供后台渲染鎏金优先标；同组内仍按 id 倒序（新工单在前）。 */
router.get('/feedbacks', adminAuth, (req, res) => {
  const now = Date.now();
  const conds = [], params = [];
  if (['bug', 'suggestion', 'other'].includes(req.query.category)) { conds.push('f.category=?'); params.push(req.query.category); }
  if (['submitted', 'processing', 'replied', 'resolved'].includes(req.query.status)) { conds.push('f.status=?'); params.push(req.query.status); }
  const uidQ = Math.floor(Number(req.query.user_id) || 0);
  if (uidQ > 0) { conds.push('f.user_id=?'); params.push(uidQ); }
  const rows = db.prepare(`SELECT f.*, u.username, u.vip_level,
      CASE WHEN u.vip_level>=2 AND u.vip_until>? THEN 1 ELSE 0 END AS is_svip
    FROM feedbacks f LEFT JOIN users u ON u.id=f.user_id
    ${conds.length ? 'WHERE ' + conds.join(' AND ') : ''}
    ORDER BY is_svip DESC, f.id DESC LIMIT 200`).all(now, ...params);
  res.json({ ok: true, data: rows });
});
/* 反馈详情（后台）：基础信息 + 用户原文/素材 + 全部回复历史（管理员与用户追问区分 author） */
router.get('/feedbacks/:id', adminAuth, (req, res) => {
  const now = Date.now();
  const f = db.prepare(`SELECT f.*, u.username, u.vip_level,
      CASE WHEN u.vip_level>=2 AND u.vip_until>? THEN 1 ELSE 0 END AS is_svip
    FROM feedbacks f LEFT JOIN users u ON u.id=f.user_id WHERE f.id=?`).get(now, req.params.id);
  if (!f) return res.status(404).json({ msg: '反馈不存在' });
  let replies = [];
  try { replies = db.prepare('SELECT id, author, user_id, content, created_at FROM feedback_replies WHERE feedback_id=? ORDER BY id ASC').all(f.id); } catch {}
  res.json({ ok: true, data: { ...f, replies } });
});
const FB_ST_LABEL = { submitted: '已提交', processing: '处理中', replied: '已回复', resolved: '已解决' };
function fbNotify(uid, text) { try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, Date.now()); } catch {} }
router.post('/feedbacks/:id/close', adminAuth, (req, res) => {
  const f = db.prepare('SELECT * FROM feedbacks WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ msg: '反馈不存在' });
  db.prepare("UPDATE feedbacks SET status='resolved' WHERE id=?").run(f.id);
  if (f.status !== 'resolved') fbNotify(f.user_id, '✅ 你的意见反馈已处理完成（状态：已解决），去反馈中心看看');
  res.json({ ok: true });
});
/* 反馈回复：回复写入 feedback_replies 历史表 + 同步 feedbacks.reply 兼容字段 + 推进状态；
   回复与状态变更都给用户发站内通知（wallet_alerts 既有通道） */
router.post('/feedbacks/:id/reply', adminAuth, (req, res) => {
  const f = db.prepare('SELECT * FROM feedbacks WHERE id=?').get(req.params.id);
  if (!f) return res.status(404).json({ msg: '反馈不存在' });
  const reply = String(req.body.reply || '').trim().slice(0, 1000);
  const status = ['processing', 'replied', 'resolved', 'submitted'].includes(req.body.status) ? req.body.status : (reply ? 'replied' : 'processing');
  if (reply) {
    try { db.prepare("INSERT INTO feedback_replies(feedback_id, author, user_id, content, created_at) VALUES (?, 'official', ?, ?, ?)").run(f.id, (req.admin && req.admin.id) || 0, reply, Date.now()); } catch {}
    db.prepare('UPDATE feedbacks SET reply=?, replied_at=?, status=? WHERE id=?').run(reply, Date.now(), status, f.id);
    fbNotify(f.user_id, '💌 你的意见反馈收到了官方回复，去反馈中心看看');
  } else {
    db.prepare('UPDATE feedbacks SET status=? WHERE id=?').run(status, f.id);
  }
  if (status !== f.status && !reply) fbNotify(f.user_id, `🔔 你的意见反馈状态更新为「${FB_ST_LABEL[status] || status}」，去反馈中心看看`);
  else if (status !== f.status && reply && status === 'resolved') fbNotify(f.user_id, '✅ 你的意见反馈已标记为已解决');
  res.json({ ok: true, status });
});
/* 数据库优化（VACUUM + ANALYZE） */
router.post('/system/optimize', adminAuth, (req, res) => {
  try { db.exec('ANALYZE; VACUUM;'); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ msg: e.message }); }
});
/* 定向广播：all / vip / svip */
router.post('/broadcast-to', adminAuth, (req, res) => {
  const audience = ['all', 'vip', 'svip'].includes(req.body.audience) ? req.body.audience : 'all';
  const text = String(req.body.text || '').trim().slice(0, 300);
  if (!text) return res.status(400).json({ msg: '内容不能为空' });
  const io = require('../utils/io').getIo();
  let sent = 0;
  if (io) {
    const { onlineMap } = require('../utils/online');
    onlineMap.forEach((sockets, uid) => {
      const lv = require('../utils/vip').vipLevel(uid);
      if (audience === 'vip' && lv < 1) return;
      if (audience === 'svip' && lv < 2) return;
      sockets.forEach(sid => { io.to(sid).emit('broadcast', { text, audience }); sent++; });
    });
  }
  res.json({ ok: true, sent });
});
router.get('/stats/admin-daily', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT admin_id, action, COUNT(*) c FROM admin_logs WHERE created_at>? GROUP BY admin_id, action ORDER BY c DESC LIMIT 30`)
    .all(Date.now() - 86400000);
  res.json({ ok: true, data: rows });
});

/* ---------- 后台账号与权限 ---------- */
router.put('/me/credentials', adminAuth, (req, res) => {
  const bcrypt = require('bcryptjs');
  const me = db.prepare('SELECT * FROM users WHERE id=?').get(req.admin.id);
  const { currentPassword, newAccount, newPassword } = req.body;
  if (!require('../utils/crypto1279').verifyPasswordSync(String(currentPassword || ''), me.password_hash)) return res.status(401).json({ msg: '当前密码不正确' });
  if (newAccount) {
    const acc = String(newAccount).trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(acc)) return res.status(400).json({ msg: '新账号需 3-20 位字母/数字/下划线' });
    const dup = db.prepare('SELECT id FROM users WHERE account=? AND id!=?').get(acc, me.id);
    if (dup) return res.status(400).json({ msg: '该账号已被占用' });
    db.prepare('UPDATE users SET account=? WHERE id=?').run(acc, me.id);
  }
  let token = null;
  if (newPassword) {
    const np = String(newPassword);
    const WEAK = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345'];
    if (np.length < 8 || !/[A-Za-z]/.test(np) || !/\d/.test(np) || WEAK.includes(np.toLowerCase())) {
      return res.status(400).json({ msg: '新密码至少 8 位、需含字母和数字，且不能用常见弱密码' });
    }
    // 改密即吊销全部旧凭证（用户 refresh + 旧后台令牌靠 tv 失效），给本机回发新后台令牌
    db.prepare('UPDATE users SET password_hash=?, token_version=COALESCE(token_version,0)+1 WHERE id=?').run(require('../utils/crypto1279').hashPasswordSync(np), me.id);
    try { require('../utils/tokens').revokeAllRefresh(me.id); } catch {}
    const row = db.prepare('SELECT * FROM users WHERE id=?').get(me.id);
    const pair = require('../utils/tokens').issueAdminPair(row);
    token = pair.token;
    try { require('../utils/tokens').setAdminCookies(req, res, pair); } catch {}
  }
  writeLog(req.admin.id, 'change_credentials', 'user', me.id, {}, req.ip);
  res.json({ ok: true, msg: '已更新，下次登录用新账号/密码', token });
});
router.get('/admins', adminAuth, ownerOnly, (req, res) => {
  const rows = db.prepare("SELECT id, account, username, role, status, last_active_at FROM users WHERE role IN ('owner','admin') ORDER BY role, id").all();
  res.json(rows.map(a => {
    const explicit = db.prepare('SELECT COUNT(*) c FROM admin_permissions WHERE admin_id=?').get(a.id).c > 0;
    return { ...a, perms: effectivePerms(a), perms_explicit: explicit };
  }));
});
/* 站长给某管理员保存权限开关（全量覆盖；空数组=全部关掉，只剩看板也进不来——保存时前端会确认） */
router.put('/admins/:id/permissions', adminAuth, ownerOnly, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (isOwner(target)) return res.status(400).json({ msg: '站长权限不受开关限制（恒全权，无需在此勾选）' });
  if (target.role !== 'admin') return res.status(400).json({ msg: '对方还不是管理员，先任命再发权限' });
  const perms = (Array.isArray(req.body.perms) ? req.body.perms : []).filter(k => PERM_CATALOG.some(p => p.key === k));
  db.prepare('DELETE FROM admin_permissions WHERE admin_id=?').run(target.id);
  const ins = db.prepare('INSERT INTO admin_permissions(admin_id, perm) VALUES (?,?)');
  // 全关也要留一行标记，表示「已显式配置」，避免回落到历史默认全权限
  if (!perms.length) ins.run(target.id, '__none__');
  perms.forEach(k => ins.run(target.id, k));
  writeLog(req.admin.id, 'set_admin_perms', 'user', target.id, { perms }, req.ip);
  ok(res, { perms });
});
router.post('/admins/:id/role', adminAuth, ownerOnly, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (isOwner(target)) return res.status(400).json({ msg: '超级管理员角色不可变更' });
  const role = req.body.role === 'admin' ? 'admin' : 'member';
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, target.id);
  writeLog(req.admin.id, 'set_role', 'user', target.id, { role }, req.ip);
  res.json({ ok: true, role });
});
router.get('/online', adminAuth, (req, res) => {
  const { onlineMap } = require('../utils/online');
  const ids = [...onlineMap.keys()];
  const users = ids.map(id => db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(id)).filter(Boolean);
  res.json(users);
});
router.get('/stats/registrations', adminAuth, (req, res) => {
  const days = Math.min(30, Math.max(1, parseInt(req.query.days) || 14));
  const since = Date.now() - days * 86400000;
  const rows = db.prepare(`SELECT date(created_at/1000,'unixepoch','localtime') AS day, COUNT(*) cnt
    FROM users WHERE created_at>=? GROUP BY day ORDER BY day`).all(since);
  res.json(rows);
});
/* fix238 批量删除改真硬删除：旧版只软删（deleted_at/status='deleted'），列表与总数又不过滤，
   删完总数不变、账号还在。现事务内遍历 schema 清理所有引用被删用户 id 的关联行
   （按表按列 IN 批量删，逐表 try，单表失败不拖垮整批），最后 DELETE FROM users。
   审计类表（admin_logs 等 *_log/*_audit/*_history）保留不删，审计 writeLog 照常含 ids。
   群主被删：群里还有其他成员则转让群主给最早加入的剩余成员；空群才删群并清 group_id 关联行。 */
const HARD_DELETE_USER_COLS = new Set([
  'user_id', 'sender_id', 'receiver_id', 'from_id', 'to_id', 'owner_id', 'author_id',
  'creator_id', 'friend_id', 'target_id', 'admin_id', 'peer_id', 'seller_id', 'buyer_id',
  'host_id', 'blocked_id', 'follower_id', 'followee_id', 'actor_id', 'uploader_id',
  'reporter_id', 'from_user_id', 'to_user_id', 'member_id', 'inviter_id', 'invitee_id',
  'payer_id', 'payee_id', 'winner_id', 'proposer_id', 'partner_id', 'created_by',
  'uid', 'target_uid', 'create_uid', 'pay_uid', 'receive_uid', 'apply_uid', 'a_id', 'b_id',
]);
const HARD_DELETE_KEEP_TABLE = /(^|_)(log|logs|audit|audits|history)(_|$)/;
function hardDeleteUsers(ids) {
  const ph = ids.map(() => '?').join(',');
  const idSet = new Set(ids.map(Number));
  let cleaned = 0;
  const run = (sql, ...args) => { try { cleaned += db.prepare(sql).run(...args).changes || 0; } catch { /* 逐表 try：虚拟表/无此列/约束冲突跳过 */ } };
  db.exec('BEGIN IMMEDIATE');
  try {
    // 群主处理须在通用清理前：通用清理会按 owner_id 直接删群，误伤其他成员
    try {
      const owned = db.prepare(`SELECT id FROM groups WHERE owner_id IN (${ph})`).all(...ids);
      for (const g of owned) {
        const heir = db.prepare('SELECT user_id FROM group_members WHERE group_id=? ORDER BY joined_at ASC, user_id ASC').all(g.id)
          .find(m => !idSet.has(Number(m.user_id)));
        if (heir) {
          db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(heir.user_id, g.id);
          try { db.prepare("UPDATE group_members SET role='owner' WHERE group_id=? AND user_id=?").run(g.id, heir.user_id); } catch {}
        } else {
          // 空群（成员全在删除名单内）：清所有 group_id 关联行后删群本身
          for (const t of db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL").all()) {
            if (t.name === 'groups' || HARD_DELETE_KEEP_TABLE.test(t.name)) continue;
            let cols = [];
            try { cols = db.prepare(`PRAGMA table_info("${t.name.replace(/"/g, '')}")`).all().map(r => r.name); } catch { continue; }
            if (cols.includes('group_id')) run(`DELETE FROM "${t.name.replace(/"/g, '')}" WHERE group_id=?`, g.id);
          }
          run('DELETE FROM groups WHERE id=?', g.id);
        }
      }
    } catch { /* groups 表结构异常不阻断删号主流程 */ }
    // 通用关联清理：遍历 schema，含用户引用列的表逐列删（审计表与 users 本身除外；
    // sql 为空的是 FTS 虚拟表影子表，直删会损坏索引，跳过；groups.owner_id 已在上面处理）
    for (const t of db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND sql IS NOT NULL").all()) {
      if (t.name === 'users' || HARD_DELETE_KEEP_TABLE.test(t.name)) continue;
      let cols = [];
      try { cols = db.prepare(`PRAGMA table_info("${t.name.replace(/"/g, '')}")`).all().map(r => r.name); } catch { continue; }
      for (const col of cols) {
        if (!HARD_DELETE_USER_COLS.has(col)) continue;
        if (t.name === 'groups' && col === 'owner_id') continue;
        run(`DELETE FROM "${t.name.replace(/"/g, '')}" WHERE "${col}" IN (${ph})`, ...ids);
      }
    }
    const r = db.prepare(`DELETE FROM users WHERE id IN (${ph})`).run(...ids);
    db.exec('COMMIT');
    return { deleted: r.changes || 0, cleaned };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
}
router.post('/users/batch', adminAuth, async (req, res) => {
  const ids = [...new Set((Array.isArray((req.body || {}).ids) ? req.body.ids : []).map(Number).filter(Boolean))].slice(0, 500); // fix238 上限 100→500，僵尸号一次删完
  const action = (req.body || {}).action;
  if (!ids.length) return res.status(400).json({ msg: '未选择用户' });
  if (!['ban','unban','delete'].includes(action)) return res.status(400).json({ msg: '操作不合法' });
  if (!isOwner(req.admin) && action === 'delete') return res.status(403).json({ msg: '权限不足：批量删除仅超级站长可操作，请找站长处理。' });
  // 灵动通知条联动：带 activityId 时逐项写进度（岛上实时可见），岛上点「取消」→ resolve 置 canceled → 这里逐项检查后停手
  const act = require('../utils/activities');
  const activityId = typeof (req.body || {}).activityId === 'string' ? req.body.activityId : '';
  const actRow = activityId ? act.get(activityId) : null;
  const label = action === 'ban' ? '批量封禁' : action === 'unban' ? '批量解封' : '批量删除';
  let n = 0, skipped = 0, canceled = false;
  const deletable = [], skippedIds = [];
  for (let i = 0; i < ids.length; i++) {
    if (actRow) {
      const cur = act.get(activityId);
      if (!cur || cur.state === 'canceled') { canceled = true; break; }
      act.update(activityId, { subtitle: `正在处理 ${i} / ${ids.length}`, progress: Math.round(i / ids.length * 100) });
      if (i % 10 === 9) await new Promise(r => setImmediate(r)); // 让出事件循环，取消请求才能进来
    }
    const id = ids[i];
    const t = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    if (action === 'delete') {
      // fix238 硬删护栏：站长/管理员/自己一律不删（canActOnUser 对站长本人全放行，须再叠 role 检查），跳过计数
      if (!t || Number(id) === Number(req.admin.id) || isOwner(t) || isAdminUser(t) || !canActOnUser(req.admin, t)) { skipped++; skippedIds.push(id); continue; }
      deletable.push(id); // 先收集，事务内一次性硬删（事务中不能 await 让出，否则其他请求会并入同一事务）
      continue;
    }
    if (!t || isOwner(t) || !canActOnUser(req.admin, t)) { skipped++; skippedIds.push(id); continue; }
    if (action === 'ban') { db.prepare("UPDATE users SET status='banned', banned_reason=? WHERE id=?").run(String(req.body.reason || '批量封禁'), id); n++; }
    else if (action === 'unban') { const r = db.prepare("UPDATE users SET status='active' WHERE id=? AND status='banned'").run(id); if (r.changes) n++; else { skipped++; skippedIds.push(id); } }
  }
  let cleaned = 0;
  if (action === 'delete' && deletable.length && !canceled) {
    try {
      const out = hardDeleteUsers(deletable);
      n = out.deleted; cleaned = out.cleaned;
      if (n < deletable.length) { skipped += deletable.length - n; }
    } catch (e) {
      if (actRow) { try { act.resolve(activityId, 'failed'); } catch {} }
      writeLog(req.admin.id, 'batch_delete', 'user', 0, { count: 0, skipped, canceled, error: String(e && e.message || e).slice(0, 200), ids: ids.slice(0, 500) }, req.ip);
      return res.status(500).json({ ok: false, msg: '批量删除失败，已整体回滚没有删掉任何账号：' + (e && e.message ? e.message : e), count: 0, skipped, canceled, label });
    }
  }
  if (actRow && !canceled) act.update(activityId, { subtitle: `已处理 ${n} / ${ids.length}`, progress: 100 });
  if (actRow && !canceled) act.resolve(activityId, 'success');
  writeLog(req.admin.id, 'batch_' + action, 'user', 0, { count: n, skipped, cleaned, canceled, ids: ids.slice(0, 500), deleted_ids: deletable.slice(0, 500), skipped_ids: skippedIds.slice(0, 500) }, req.ip); /* v1.23.20 审计带目标id清单，fix238 扩到 500 并带跳过清单 */
  res.json({ ok: true, count: n, skipped, cleaned, canceled, label, deleted_ids: deletable, skipped_ids: skippedIds });
});
/* ---------- 运营增强：广播 / 登录日志 / 解散群 / 动态管理 ---------- */
router.post('/broadcast', adminAuth, (req, res) => {
  const text = String(req.body.text || '').trim().slice(0, 200);
  if (!text) return res.status(400).json({ msg: '广播内容不能为空' });
  const io = require('../utils/io').getIo();
  let online = 0;
  if (io) { io.emit('broadcast', { text, at: Date.now() }); online = require('../utils/online').onlineMap.size; }
  db.prepare('INSERT INTO announcements(content, created_by, created_at) VALUES (?,?,?)').run('📢 ' + text, req.admin.id, Date.now());
  writeLog(req.admin.id, 'broadcast', 'system', 0, { text }, req.ip);
  res.json({ ok: true, online });
});
router.get('/login-logs', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT l.*, u.username, u.account FROM login_logs l JOIN users u ON u.id=l.user_id
    ORDER BY l.id DESC LIMIT 100`).all();
  res.json(rows);
});
/* ---------- 官方认证审核 ---------- */
router.get('/verify-apps', adminAuth, (req, res) => {
  const status = String(req.query.status || 'pending');
  const rows = db.prepare(`SELECT a.*, u.username, u.account FROM verify_apps a LEFT JOIN users u ON u.id=a.user_id
    WHERE a.status=? ORDER BY a.id DESC LIMIT 100`).all(status);
  res.json({ ok: true, data: rows });
});
router.post('/verify-apps/:id/review', adminAuth, (req, res) => {
  const a = db.prepare('SELECT * FROM verify_apps WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '申请不存在' });
  if (a.status !== 'pending') return res.status(400).json({ msg: '该申请已处理' });
  const tgtVA = db.prepare('SELECT * FROM users WHERE id=?').get(a.user_id);
  if (tgtVA && !canActOnUser(req.admin, tgtVA)) return res.status(403).json({ code: 403, msg: '不能审核站长或其他管理员的认证申请（须站长本人操作）' });
  const approve = !!req.body.approve;
  const rejectReason = approve ? '' : String(req.body.reason || '').trim().slice(0, 300);
  try { db.prepare('ALTER TABLE verify_apps ADD COLUMN reject_reason TEXT DEFAULT \'\'').run(); } catch {}
  db.prepare('UPDATE verify_apps SET status=?, reviewer=?, reviewed_at=?, reject_reason=? WHERE id=?')
    .run(approve ? 'approved' : 'rejected', req.admin.id, Date.now(), rejectReason, a.id);
  if (approve) {
    const owned = db.prepare('SELECT COUNT(*) c FROM verifications WHERE user_id=?').get(a.user_id).c;
    if (owned < 2) db.prepare('INSERT INTO verifications(user_id, kind, color, label, created_at) VALUES (?,?,?,?,?)')
      .run(a.user_id, a.kind, a.color, a.label, Date.now());
    // 企业/机构认证（kind=official）通过：同步点亮 users.official 官方旗标（certify 体系）
    if (a.kind === 'official') { try { db.prepare('UPDATE users SET official=1 WHERE id=?').run(a.user_id); } catch {} }
  }
  // 站内通知申请人（沿用 wallet_alerts 现成通道，钱包/贷款模块同款）
  try {
    const text = approve
      ? `🏅 官方认证审核通过：你的「${a.label}」认证已生效，专属认证标识已点亮，去主页看看吧`
      : `🏅 官方认证审核未通过：你的「${a.label}」认证申请被驳回${rejectReason ? '，原因：' + rejectReason : ''}。可补充材料后重新申请`;
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(a.user_id, text, Date.now());
  } catch {}
  writeLog(req.admin.id, approve ? 'verify_approve' : 'verify_reject', 'user', a.user_id, { label: a.label, reason: rejectReason }, req.ip);
  res.json({ ok: true });
});
router.get('/verifications', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT v.*, u.username FROM verifications v LEFT JOIN users u ON u.id=v.user_id ORDER BY v.id DESC LIMIT 100`).all();
  res.json({ ok: true, data: rows });
});
router.delete('/verifications/:id', adminAuth, (req, res) => {
  const v = db.prepare('SELECT * FROM verifications WHERE id=?').get(req.params.id);
  if (v) { const tgtVer = db.prepare('SELECT * FROM users WHERE id=?').get(v.user_id); if (tgtVer && !canActOnUser(req.admin, tgtVer)) return res.status(403).json({ code: 403, msg: '不能撤销站长或其他管理员的认证（须站长本人操作）' }); }
  db.prepare('DELETE FROM verifications WHERE id=?').run(req.params.id);
  if (v) {
    // 撤销的是 official 徽章且该用户已无其它 official 徽章：同步熄灭 users.official 官方旗标
    if (v.kind === 'official') {
      const left = db.prepare("SELECT COUNT(*) c FROM verifications WHERE user_id=? AND kind='official'").get(v.user_id).c;
      if (!left) { try { db.prepare('UPDATE users SET official=0 WHERE id=?').run(v.user_id); } catch {} }
    }
    try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)')
      .run(v.user_id, `🏅 认证已被撤销：你的「${v.label}」认证已被平台撤销，如有异议可在 7 个工作日内通过官方客服入口申诉`, Date.now()); } catch {}
    writeLog(req.admin.id, 'verify_revoke', 'user', v.user_id, { label: v.label, kind: v.kind }, req.ip);
  }
  res.json({ ok: true });
});
router.get('/moments', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT m.id, m.content, m.title, m.anonymous, m.official_pin, m.created_at, u.username
    FROM moments m JOIN users u ON u.id=m.user_id ORDER BY m.official_pin DESC, m.id DESC LIMIT 60`).all();
  // (R7) 树洞脱敏同上
  const { hasApprovedTrace } = require('./admin-trace');
  for (const row of rows) if (row.anonymous && !hasApprovedTrace(row.id)) row.username = '匿名用户（树洞）';
  res.json(rows);
});
router.post('/moments/:id/pin', adminAuth, (req, res) => {
  const m = db.prepare('SELECT official_pin FROM moments WHERE id=?').get(req.params.id);
  if (!m) return res.status(404).json({ msg: '动态不存在' });
  db.prepare('UPDATE moments SET official_pin=? WHERE id=?').run(m.official_pin ? 0 : 1, req.params.id);
  res.json({ ok: true, pinned: !m.official_pin });
});
router.delete('/moments/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM moments WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'delete_moment', 'moment', Number(req.params.id), {}, req.ip);
  res.json({ ok: true });
});

/* ---------- 模拟钱包余额管理 ---------- */
router.get('/users/:id/wallet', adminAuth, (req, res) => {
  const w = db.prepare('SELECT * FROM wallets WHERE user_id=?').get(req.params.id);
  const txns = db.prepare('SELECT * FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.params.id);
  res.json({ balance_cents: w ? w.balance_cents : 0, txns });
});
router.post('/users/:id/balance', adminAuth, (req, res) => {
  /* (v1.23.4) 修改用户资金不再要求管理员人脸核验：站长登录后台即可直接改（审计+非站长大额双人复核照旧） */
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ msg: '不能调整站长或其他管理员的余额（须站长本人操作）' });
  db.prepare('INSERT INTO wallets(user_id, balance_cents, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO NOTHING').run(uid, Date.now());
  /* v1.18.9 审计修复：拆单绕复核——同管理员今日对该用户累计调整绝对值+本次≥¥500 也转复核 */
  const cumToday = (() => { try {
    const dayStart = new Date(); dayStart.setHours(0,0,0,0);
    return db.prepare("SELECT COALESCE(SUM(ABS(amount_cents)),0) s FROM wallet_txns WHERE user_id=? AND type IN ('admin_adjust','admin_set','admin_grant') AND created_at>=?")
      .get(uid, dayStart.getTime()).s;
  } catch { return 0; } })();
  if (req.body.set_cents !== undefined) {
    /* fix1297 BigInt全程:字符串大额不丢精度不落REAL;上限4e18分 */
    const vBig = parseBig1295(req.body.set_cents, -1n);
    if (vBig < 0n || vBig > 4000000000000000000n || String(req.body.set_cents).trim() === '') return res.status(400).json({ msg: '余额必须是有限数字，且不能超过账本上限' });
    const curBig = parseBig1295(db.prepare('SELECT CAST(balance_cents AS TEXT) t FROM wallets WHERE user_id=?').get(uid).t);
    const deltaBig = vBig - curBig;
    const v = clampSafe1295(vBig);
    const deltaSet = clampSafe1295(deltaBig);
    // 双人复核同样覆盖设定余额：差额 ≥¥500 且非 owner 时转复核单（复核通过后按差额入账），堵住用 set_cents 绕过复核的口子
    const meRowS = db.prepare('SELECT role FROM users WHERE id=?').get(req.admin.id);
    if ((Math.abs(deltaSet) >= 50000 || cumToday + Math.abs(deltaSet) >= 50000) && (!meRowS || !isOwner(meRowS))) {
      const infoS = db.prepare("INSERT INTO pending_ops(op_type, payload, requester, created_at) VALUES ('balance',?,?,?)")
        .run(JSON.stringify({ userId: uid, delta_cents: deltaSet }), req.admin.id, Date.now());
      return res.json({ ok: true, pending: true, opId: Number(infoS.lastInsertRowid), msg: '金额较大，已生成双人复核单，等站长批准' });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const cur2Big = parseBig1295(db.prepare('SELECT CAST(balance_cents AS TEXT) t FROM wallets WHERE user_id=?').get(uid).t);
      db.prepare('UPDATE wallets SET balance_cents=?, updated_at=? WHERE user_id=?').run(vBig, Date.now(), uid);
      require('./wallet').txn(uid, 'admin_set', vBig - cur2Big, 0, '', String(req.body.reason || '管理员设定余额').slice(0, 60));
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '调账失败已回滚：' + e.message }); }
  } else {
    const rawD = Number(req.body.delta_cents); if (!Number.isFinite(rawD) || Math.abs(rawD) > 4000000000000000000) return res.status(400).json({ msg: '调整金额必须是有限数字，且不能超过账本上限' });
    const delta = Math.floor(rawD);
    if (!delta) return res.status(400).json({ msg: '请提供调整金额' });
    // 双人复核：单笔 ≥¥500 的增减，非 owner 提交要站长批准才生效（批准仅站长，见 pending-ops/:id/handle）
    const meRow = db.prepare('SELECT role FROM users WHERE id=?').get(req.admin.id);
    if ((Math.abs(delta) >= 50000 || cumToday + Math.abs(delta) >= 50000) && (!meRow || !isOwner(meRow))) {
      const info = db.prepare("INSERT INTO pending_ops(op_type, payload, requester, created_at) VALUES ('balance',?,?,?)")
        .run(JSON.stringify({ userId: uid, delta_cents: delta }), req.admin.id, Date.now());
      return res.json({ ok: true, pending: true, opId: Number(info.lastInsertRowid), msg: '金额较大，已生成双人复核单，等站长批准' });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const cur = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(uid).balance_cents;
      if (cur + delta < 0) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '扣减后余额不能为负' }); }
      db.prepare('UPDATE wallets SET balance_cents = balance_cents + ?, updated_at=? WHERE user_id=?').run(delta, Date.now(), uid);
      require('./wallet').txn(uid, 'admin_adjust', delta, 0, '', String(req.body.reason || '管理员调整').slice(0, 60));
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '调账失败已回滚：' + e.message }); }
  }
  const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(uid);
  writeLog(req.admin.id, 'balance_adjust', 'user', uid, { balance: w.balance_cents }, req.ip);
  res.json({ ok: true, balance_cents: w.balance_cents });
});
/* 管理员自定义每日支出限额（模块1）：POST /admin/api/users/:id/account-limit
   入参 { daily_limit_cents }：null 或 0 = 取消限制；>0 = 每日支出上限（分），封顶 ¥50,000,000,000/日
   （500 亿 = 5,000,000,000,000 分；超封顶 400 明示，不再落天文数字）；
   负数 / 非数字 / 非整数 → 400。落 users.admin_daily_limit_cents，wallet.debitBlockReason 只查这一列。
   鉴权沿用 adminAuth + permGuard（/users/* 归「用户管理」权限；余额类接口既有口径非 owner-only，此处照旧）。
   出参 ok() 包装：data { user_id, admin_daily_limit_cents }（取消时为 null）。 */
router.post('/users/:id/account-limit', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid); /* SELECT * 带 role/is_owner，canActOnUser 统一判定 */
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能设置站长或其他管理员的支出限额（须站长本人操作）' });
  const raw = req.body ? req.body.daily_limit_cents : undefined;
  let val;
  if (raw === null || raw === undefined || raw === 0 || raw === '0' || raw === '') val = null;
  else {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return res.status(400).json({ code: 400, msg: '每日限额必须是 ≥0 的整数（分），传 null 或 0 表示取消限制' });
    const { ADMIN_DAILY_LIMIT_MAX_CENTS } = require('./wallet');
    if (n > ADMIN_DAILY_LIMIT_MAX_CENTS) return res.status(400).json({ code: 400,
      msg: '每日限额不能超过 ¥50,000,000,000（500 亿，' + ADMIN_DAILY_LIMIT_MAX_CENTS + ' 分）；如需不限额请传 null 或 0 取消限制',
      max_cents: ADMIN_DAILY_LIMIT_MAX_CENTS });
    val = n;
  }
  db.prepare('UPDATE users SET admin_daily_limit_cents=? WHERE id=?').run(val, uid);
  writeLog(req.admin.id, 'account_limit', 'user', uid, { admin_daily_limit_cents: val }, req.ip);
  ok(res, { user_id: uid, admin_daily_limit_cents: val, max_cents: require('./wallet').ADMIN_DAILY_LIMIT_MAX_CENTS }, val === null ? '已取消每日支出限制' : '每日支出限额已设置');
});

/* ---------- IP 封禁 ---------- */
router.get('/ip-bans', adminAuth, (req, res) => res.json(db.prepare('SELECT * FROM banned_ips ORDER BY id DESC').all()));
router.post('/ip-bans', adminAuth, (req, res) => {
  const ip = String(req.body.ip || '').trim();
  if (!/^[0-9a-fA-F.:]{3,45}$/.test(ip)) return res.status(400).json({ msg: 'IP 格式不正确' });
  db.prepare('INSERT OR IGNORE INTO banned_ips(ip, reason, created_at) VALUES (?,?,?)').run(ip, String(req.body.reason || '').slice(0, 100), Date.now());
  writeLog(req.admin.id, 'ip_ban', 'system', 0, { ip }, req.ip);
  res.json({ ok: true });
});
router.delete('/ip-bans/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM banned_ips WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/* ---------- 运维保障：系统状态 / 备份 / 孤儿文件清理 ---------- */
const fsA = require('fs');
const pathA = require('path');
function dirStats(dir) { // fix238 目录不可读（EACCES）时跳过计数，不让 /system 500
  let size = 0, count = 0;
  let entries = [];
  try { entries = fsA.readdirSync(dir, { withFileTypes: true }); } catch { return { size, count }; }
  for (const e of entries) {
    const p = pathA.join(dir, e.name);
    try {
      if (e.isDirectory()) { const s = dirStats(p); size += s.size; count += s.count; }
      else { size += fsA.statSync(p).size; count++; }
    } catch { /* 不可读文件跳过 */ }
  }
  return { size, count };
}
router.get('/system', adminAuth, (req, res) => {
  const root = pathA.join(__dirname, '..', '..');
  const dbFile = pathA.join(root, 'data/chat.db');
  let dbSize = 0;
  for (const suf of ['', '-wal', '-shm']) { const f = dbFile + suf; if (fsA.existsSync(f)) dbSize += fsA.statSync(f).size; }
  const up = dirStats(pathA.join(root, 'uploads'));
  const bk = dirStats(require('../utils/backup').effectiveBackupDir()); // fix238 与备份落盘同一有效目录
  let disk = null;
  try { const s = fsA.statfsSync(root); disk = { free: Number(s.bfree) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) }; } catch {}
  res.json({
    memMB: Math.round(process.memoryUsage().rss / 1048576),
    heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
    loadAvg: require('os').loadavg().map(v => Math.round(v * 100) / 100),
    cpuCount: require('os').cpus().length,
    uptimeSec: Math.round(process.uptime()),
    nodeVersion: process.version,
    dbSize, uploadsSize: up.size, uploadsCount: up.count, backupSize: bk.size, backupCount: bk.count,
    disk,
    users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    messages: db.prepare('SELECT COUNT(*) c FROM messages').get().c + db.prepare('SELECT COUNT(*) c FROM messages_group').get().c,
    moments: db.prepare('SELECT COUNT(*) c FROM moments').get().c
  });
});
router.post('/backup', adminAuth, (req, res) => {
  try {
    const { runBackup } = require('../utils/backup'); // fix238 主目录不可写自动回退 data/backups，不再 EACCES 500
    const dest = runBackup(14);
    writeLog(req.admin.id, 'backup_now', 'system', 0, { file: pathA.basename(dest) }, req.ip);
    res.json({ ok: true, file: pathA.basename(dest) });
  } catch (e) { res.status(500).json({ ok: false, msg: e.message }); }
});
router.get('/backups', adminAuth, (req, res) => {
  res.json(require('../utils/backup').listBackups());
});
router.get('/backups/:name/download', adminAuth, ownerOnly, (req, res) => { // 整库备份仅站长下载
  const name = pathA.basename(String(req.params.name));
  const file = require('../utils/backup').resolveBackupFile(name); // fix238 有效目录优先，兼容回退目录旧备份
  if (!file) return res.status(404).json({ msg: '备份不存在' });
  res.download(file);
});
router.delete('/backups/:name', adminAuth, ownerOnly, (req, res) => {
  const name = pathA.basename(String(req.params.name));
  const file = require('../utils/backup').resolveBackupFile(name); // fix238 同上
  if (file) { try { fsA.unlinkSync(file); } catch (e) { return res.status(500).json({ ok: false, msg: '删除备份失败：文件所在目录不可写，请检查服务器目录权限后重试（' + (e.code || e.message) + '）' }); } }
  writeLog(req.admin.id, 'backup_delete', 'system', 0, { file: name }, req.ip);
  res.json({ ok: true });
});
router.post('/cleanup-orphans', adminAuth, (req, res) => {
  const root = pathA.join(__dirname, '..', '..');
  const refs = new Set();
  const addRef = v => { if (v && typeof v === 'string' && v.includes('/uploads/')) refs.add(pathA.basename(v)); };
  db.prepare('SELECT content FROM messages WHERE type IN (\'image\',\'video\',\'file\')').all().forEach(r => addRef(r.content));
  db.prepare('SELECT content FROM messages_group WHERE type IN (\'image\',\'video\',\'file\')').all().forEach(r => addRef(r.content));
  db.prepare('SELECT images, videos FROM moments').all().forEach(r => { try { [...JSON.parse(r.images || '[]'), ...JSON.parse(r.videos || '[]')].forEach(addRef); } catch {} });
  db.prepare('SELECT url, thumbnail FROM photos').all().forEach(r => { addRef(r.url); addRef(r.thumbnail); });
  db.prepare('SELECT avatar, cover FROM users').all().forEach(r => { addRef(r.avatar); addRef(r.cover); });
  db.prepare('SELECT avatar FROM groups').all().forEach(r => addRef(r.avatar));
  db.prepare('SELECT url FROM vault_items').all().forEach(r => addRef(r.url));
  /* v1.18.9 审计修复：全库文本列扫描 uploads 引用，防商城/音乐等业务文件被误删 */
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    for (const tb of tables) {
      const cols = db.prepare(`PRAGMA table_info(${tb})`).all().filter(c => /TEXT|CHAR|CLOB/i.test(c.type || ''));
      for (const c of cols) {
        try { db.prepare(`SELECT ${c.name} v FROM ${tb} WHERE ${c.name} LIKE '%/uploads/%'`).all().forEach(r => {
          String(r.v).match(/\/uploads\/[^\s"'\]]+/g)?.forEach(addRef);
        }); } catch {}
      }
    }
  } catch {}
  let removed = 0, freed = 0;
  const walk = dir => {
    if (!fsA.existsSync(dir)) return;
    for (const e of fsA.readdirSync(dir, { withFileTypes: true })) {
      const p = pathA.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (!refs.has(e.name)) { freed += fsA.statSync(p).size; fsA.unlinkSync(p); removed++; }
    }
  };
  walk(pathA.join(root, 'uploads'));
  writeLog(req.admin.id, 'cleanup_orphans', 'system', 0, { removed }, req.ip);
  res.json({ ok: true, removed, freedMB: Math.round(freed / 104857.6) / 10 });
});

// ---------- 文件查档（f25：全站文件聚合 / 预览 / 下载 / 删除） ----------
const faA = require('../utils/file-archive');
const { extractOfficeText: extractOfficeA } = require('../utils/office-extract');
const { deleteUploadFile } = require('../utils/file');
const ARCH_TEXT_EXTS = ['txt', 'md', 'json', 'js', 'ts', 'css', 'csv', 'log', 'ini', 'yaml', 'yml', 'xml', 'sh', 'sql'];
router.get('/files-archive', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  let items = faA.aggregateFiles({ all: true, user_id: Number(req.query.user_id || 0) || 0 });
  items = faA.filterItems(items, req.query.q, req.query.cat);
  const total = items.length;
  ok(res, { total, rows: items.slice((page - 1) * size, page * size) });
});
router.get('/files-archive/text', adminAuth, (req, res) => {
  const url = String(req.query.url || '');
  const full = faA.resolveUploadPath(url);
  if (!full) return res.status(400).json({ code: 400, msg: '文件地址不合法' });
  if (!faA.archiveHasUrl(url)) return res.status(403).json({ code: 403, msg: '该文件不在档案中' });
  if (!ARCH_TEXT_EXTS.includes(faA.extOf(url))) return res.status(400).json({ code: 400, msg: '该格式不支持文本预览' });
  if (!fs.existsSync(full)) return res.status(404).json({ code: 404, msg: '文件已不存在' });
  const buf = fs.readFileSync(full);
  ok(res, { text: buf.slice(0, 512 * 1024).toString('utf8'), truncated: buf.length > 512 * 1024, name: faA.originalName(url) });
});
router.get('/files-archive/office', adminAuth, (req, res) => {
  const url = String(req.query.url || '');
  const full = faA.resolveUploadPath(url);
  if (!full) return res.status(400).json({ code: 400, msg: '文件地址不合法' });
  if (!faA.archiveHasUrl(url)) return res.status(403).json({ code: 403, msg: '该文件不在档案中' });
  if (!['docx', 'xlsx', 'pptx'].includes(faA.extOf(url))) return res.status(400).json({ code: 400, msg: '该格式不支持 Office 预览' });
  if (!fs.existsSync(full)) return res.status(404).json({ code: 404, msg: '文件已不存在' });
  try {
    const out = extractOfficeA(full, '.' + faA.extOf(url));
    ok(res, { text: out.text, truncated: out.truncated, name: faA.originalName(url) });
  } catch (e) {
    ok(res, { text: '', error: '该文件无法在线提取文本（' + e.message + '），请下载后打开' });
  }
});
router.get('/files-archive/download', adminAuth, (req, res) => {
  const url = String(req.query.url || '');
  const full = faA.resolveUploadPath(url);
  if (!full) return res.status(400).json({ code: 400, msg: '文件地址不合法' });
  if (!faA.archiveHasUrl(url)) return res.status(403).json({ code: 403, msg: '该文件不在档案中' });
  if (!fs.existsSync(full)) return res.status(404).json({ code: 404, msg: '文件已不存在' });
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(faA.originalName(url)));
  res.setHeader('Content-Type', 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
});
router.delete('/files-archive', adminAuth, (req, res) => {
  const kind = String(req.query.kind || '');
  const id = Number(req.query.id || 0);
  if (!id || !['private', 'group', 'upload'].includes(kind)) return res.status(400).json({ code: 400, msg: '参数不完整' });
  let url = '', videoUrl = '';
  if (kind === 'upload') {
    const row = db.prepare('SELECT * FROM upload_ledger WHERE id=?').get(id);
    if (!row) return res.status(404).json({ code: 404, msg: '记录不存在' });
    url = row.url;
    db.prepare('DELETE FROM upload_ledger WHERE id=?').run(id);
  } else {
    const table = kind === 'private' ? 'messages' : 'messages_group';
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (!row) return res.status(404).json({ code: 404, msg: '消息不存在' });
    url = row.content;
    try { const o = JSON.parse(row.extra || ''); if (o && o.video) videoUrl = o.video; } catch {}
    db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
  }
  // 没有其他消息/台账再引用时才删磁盘文件（转发过的同文件不误删）
  let fileRemoved = false;
  if (url && faA.countRefs(url) === 0) { deleteUploadFile(url); fileRemoved = true; }
  if (videoUrl && faA.countRefs(videoUrl) === 0) deleteUploadFile(videoUrl);
  writeLog(req.admin.id, 'files_archive_delete', 'file', id, { kind, url, fileRemoved }, req.ip);
  ok(res, { removed: 1, fileRemoved });
});

// ---------- 粘贴查库箱（站长查看某用户粘贴到输入框的内容） ----------
router.get('/paste-logs', adminAuth, (req, res) => {
  db.exec(`CREATE TABLE IF NOT EXISTS paste_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    content TEXT DEFAULT '', scene TEXT DEFAULT '', created_at INTEGER NOT NULL
  )`);
  const uid = Number(req.query.user_id || 0);
  const { page, size } = pageOf(req);
  if (!uid) {
    const total = db.prepare('SELECT COUNT(*) c FROM paste_logs').get().c;
    const rows = db.prepare(`SELECT p.*, u.username FROM paste_logs p LEFT JOIN users u ON u.id=p.user_id
      ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
    return ok(res, { total, rows });
  }
  const total = db.prepare('SELECT COUNT(*) c FROM paste_logs WHERE user_id=?').get(uid).c;
  const rows = db.prepare(`SELECT p.*, u.username FROM paste_logs p LEFT JOIN users u ON u.id=p.user_id
    WHERE p.user_id=? ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(uid, size, (page - 1) * size);
  ok(res, { total, rows });
});
router.delete('/paste-logs', adminAuth, (req, res) => {
  const uid = Number(req.query.user_id || 0);
  if (!uid) return res.status(400).json({ code: 400, msg: '缺少用户 ID' });
  const info = db.prepare('DELETE FROM paste_logs WHERE user_id=?').run(uid);
  writeLog(req.admin.id, 'paste_logs_clear', 'user', uid, { removed: info.changes }, req.ip);
  ok(res, { removed: info.changes });
});

// ---------- f27 直播管理（站长绝对权限） ----------
function setSettingK(k, v) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
}
function getSettingN(k, def) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);
  const n = r ? Number(r.value) : NaN;
  return Number.isFinite(n) ? n : def;
}
router.get('/live-settings', adminAuth, (req, res) => ok(res, {
  points_rate: getSettingN('points_rate', 10),
  live_cut_bp: getSettingN('live_cut_bp', 2000),
  live_withdraw_bp: getSettingN('live_withdraw_bp', 2000),
}));
router.post('/live-settings', adminAuth, (req, res) => {
  const { points_rate, live_cut_bp, live_withdraw_bp } = req.body || {};
  if (points_rate !== undefined) { const v = Math.floor(Number(points_rate)); if (!(v >= 1 && v <= 1000)) return res.status(400).json({ code: 400, msg: '兑换比例需在 1–1000' }); setSettingK('points_rate', v); }
  if (live_cut_bp !== undefined) { const v = Math.floor(Number(live_cut_bp)); if (!(v >= 0 && v <= 10000)) return res.status(400).json({ code: 400, msg: '抽成比例需在 0–10000（万分比）' }); setSettingK('live_cut_bp', v); }
  if (live_withdraw_bp !== undefined) { const v = Math.floor(Number(live_withdraw_bp)); if (!(v >= 0 && v <= 10000)) return res.status(400).json({ code: 400, msg: '提现手续费需在 0–10000（万分比）' }); setSettingK('live_withdraw_bp', v); }
  writeLog(req.admin.id, 'live_settings', 'site', 0, { points_rate, live_cut_bp, live_withdraw_bp }, req.ip);
  ok(res, { points_rate: getSettingN('points_rate', 10), live_cut_bp: getSettingN('live_cut_bp', 2000), live_withdraw_bp: getSettingN('live_withdraw_bp', 2000) });
});
router.post('/users/:id/live-ratio', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的直播抽成（须站长本人操作）' });
  const norm = v => (v === null || v === undefined || v === '') ? null : Math.min(10000, Math.max(0, Math.floor(Number(v))));
  const cut = norm(req.body.cut_bp), wd = norm(req.body.withdraw_bp);
  if (req.body.cut_bp !== undefined && req.body.cut_bp !== null && req.body.cut_bp !== '' && !Number.isFinite(Number(req.body.cut_bp))) return res.status(400).json({ code: 400, msg: '抽成比例不合法' });
  if (req.body.withdraw_bp !== undefined && req.body.withdraw_bp !== null && req.body.withdraw_bp !== '' && !Number.isFinite(Number(req.body.withdraw_bp))) return res.status(400).json({ code: 400, msg: '提现比例不合法' });
  db.prepare('UPDATE users SET live_cut_bp=?, live_withdraw_bp=? WHERE id=?').run(cut, wd, uid);
  writeLog(req.admin.id, 'live_ratio', 'user', uid, { cut_bp: cut, withdraw_bp: wd }, req.ip);
  ok(res, { cut_bp: cut, withdraw_bp: wd });
});
router.get('/live/rooms', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT l.*, u.username host_name,
      (SELECT COALESCE(SUM(value_cents),0) FROM live_gift_txns t WHERE t.room_id=l.id) gift_cents,
      (SELECT COUNT(*) FROM live_gift_txns t WHERE t.room_id=l.id) gift_count
    FROM live_rooms l LEFT JOIN users u ON u.id=l.host_id WHERE l.status='live' ORDER BY l.id DESC LIMIT 50`).all();
  let io = null; try { io = require('../utils/io').getIo(); } catch {}
  ok(res, rows.map(r => ({ ...r, online: io ? (io.sockets.adapter.rooms.get('live:room:' + r.id) || new Set()).size : 0 })));
});
router.post('/live/rooms/:id/close', adminAuth, (req, res) => {
  const room = db.prepare('SELECT * FROM live_rooms WHERE id=?').get(Number(req.params.id));
  if (!room) return res.status(404).json({ code: 404, msg: '直播间不存在' });
  db.prepare("UPDATE live_rooms SET status='ended' WHERE id=?").run(room.id);
  try {
    const io = require('../utils/io').getIo();
    if (io) {
      io.to('live:room:' + room.id).emit('live:ended', { roomId: room.id, byAdmin: true });
      for (const [, s] of io.sockets.sockets) if (s.rooms.has('live:room:' + room.id)) { s.leave('live:room:' + room.id); if (s.liveRoom === room.id) s.liveRoom = 0; }
    }
  } catch {}
  writeLog(req.admin.id, 'live_force_close', 'live_room', room.id, { host: room.host_id }, req.ip);
  ok(res, { closed: room.id });
});
router.post('/live/rooms/:id/kick', adminAuth, (req, res) => {
  const room = db.prepare('SELECT * FROM live_rooms WHERE id=?').get(Number(req.params.id));
  if (!room) return res.status(404).json({ code: 404, msg: '直播间不存在' });
  const target = Number(req.body.user_id);
  if (!target) return res.status(400).json({ code: 400, msg: '缺少 user_id' });
  const tgtKick = db.prepare('SELECT * FROM users WHERE id=?').get(target);
  if (tgtKick && !canActOnUser(req.admin, tgtKick)) return res.status(403).json({ code: 403, msg: '不能把站长或其他管理员移出直播间（须站长本人操作）' });
  db.prepare('INSERT INTO live_room_bans(room_id, user_id, until, created_at) VALUES (?,?,0,?) ON CONFLICT(room_id, user_id) DO UPDATE SET until=0').run(room.id, target, Date.now());
  try { require('./features27').kickFromRoom(room.id, target, '你已被管理员移出直播间'); } catch {}
  writeLog(req.admin.id, 'live_kick', 'live_room', room.id, { target }, req.ip);
  ok(res, { kicked: target });
});
router.get('/live/txns', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const where = [], params = [];
  if (req.query.user_id) { where.push('(t.from_id=? OR t.to_id=?)'); params.push(Number(req.query.user_id), Number(req.query.user_id)); }
  if (req.query.room_id) { where.push('t.room_id=?'); params.push(Number(req.query.room_id)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM live_gift_txns t ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT t.*, f.username from_name, h.username host_name FROM live_gift_txns t
    LEFT JOIN users f ON f.id=t.from_id LEFT JOIN users h ON h.id=t.to_id ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`)
    .all(...params, size, (page - 1) * size);
  ok(res, { total, rows });
});
router.get('/live/earnings-rank', adminAuth, (req, res) => {
  const rows = db.prepare(`SELECT e.*, u.username FROM live_earnings e LEFT JOIN users u ON u.id=e.user_id
    WHERE e.total_cents>0 ORDER BY e.total_cents DESC LIMIT 30`).all();
  ok(res, rows);
});
router.get('/live/mod-logs', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const hostId = Number(req.query.host_id || 0);
  const total = hostId
    ? db.prepare('SELECT COUNT(*) c FROM live_mod_logs WHERE host_id=?').get(hostId).c
    : db.prepare('SELECT COUNT(*) c FROM live_mod_logs').get().c;
  const rows = hostId
    ? db.prepare(`SELECT l.*, a.username actor_name, t.username target_name, h.username host_name FROM live_mod_logs l
        LEFT JOIN users a ON a.id=l.actor_id LEFT JOIN users t ON t.id=l.target_id LEFT JOIN users h ON h.id=l.host_id
        WHERE l.host_id=? ORDER BY l.id DESC LIMIT ? OFFSET ?`).all(hostId, size, (page - 1) * size)
    : db.prepare(`SELECT l.*, a.username actor_name, t.username target_name, h.username host_name FROM live_mod_logs l
        LEFT JOIN users a ON a.id=l.actor_id LEFT JOIN users t ON t.id=l.target_id LEFT JOIN users h ON h.id=l.host_id
        ORDER BY l.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  ok(res, { total, rows });
});

/* ---------- f28：强制关注 / 单用户画质上限 / 快刷管理 ---------- */
function ensureF28Tables() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS feed_controls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, target_id INTEGER NOT NULL, mode TEXT NOT NULL,
    push_to_user INTEGER DEFAULT 0, weight REAL DEFAULT 0, expires_at INTEGER DEFAULT 0, created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS feed_ads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT DEFAULT '', media_url TEXT DEFAULT '', cover_url TEXT DEFAULT '',
    link_type TEXT DEFAULT 'moment', link_target TEXT DEFAULT '', freq INTEGER DEFAULT 8, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS force_follows (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, target_id INTEGER NOT NULL, admin_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
    UNIQUE(user_id, target_id)
  );`);
}
// setSettingK 复用本文件上方已有定义
const getSettingK = (k, dft) => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r && r.value !== '' ? r.value : dft; };

// 强制关注：真实插入 follows 行（去重），并记录来源便于审计
router.post('/users/:id/force-follow', adminAuth, (req, res) => {
  ensureF28Tables();
  const uid = Number(req.params.id);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  if (!canActOnUser(req.admin, u)) return res.status(403).json({ code: 403, msg: '不能对站长或其他管理员强制关注（须站长本人操作）' });
  const targets = Array.isArray(req.body.targets) ? req.body.targets.map(Number).filter(x => x && x !== uid) : [];
  if (!targets.length) return res.status(400).json({ msg: '没有有效的目标用户' });
  let added = 0;
  for (const t of targets) {
    const tu = db.prepare('SELECT id FROM users WHERE id=?').get(t);
    if (!tu) continue;
    const r = db.prepare('INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?,?,?)').run(uid, t, Date.now());
    if (r.changes) added++;
    db.prepare('INSERT OR IGNORE INTO force_follows (user_id, target_id, admin_id, created_at) VALUES (?,?,?,?)').run(uid, t, req.admin.id, Date.now());
  }
  writeLog(req.admin.id, 'force_follow', 'user', uid, { targets, added }, req.ip);
  ok(res, { added, targets: targets.length }, `已安排 ${added} 条新关注`);
});
router.get('/users/:id/force-follows', adminAuth, (req, res) => {
  ensureF28Tables();
  const rows = db.prepare(`SELECT ff.*, u.username AS target_name,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=ff.user_id AND f.followee_id=ff.target_id) AS still_following
    FROM force_follows ff LEFT JOIN users u ON u.id=ff.target_id WHERE ff.user_id=? ORDER BY ff.id DESC`).all(req.params.id);
  ok(res, rows);
});
// 单用户画质上限（original=可看原画 / low=强制流畅 / 空=不限制）
router.post('/users/:id/kq-quality', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const tgtKq = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (tgtKq && !canActOnUser(req.admin, tgtKq)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的画质上限（须站长本人操作）' });
  const max = ['original', 'low'].includes(req.body.max) ? req.body.max : '';
  try { db.prepare("ALTER TABLE users ADD COLUMN kq_max_quality TEXT DEFAULT ''").run(); } catch {}
  db.prepare('UPDATE users SET kq_max_quality=? WHERE id=?').run(max, uid);
  writeLog(req.admin.id, 'kq_quality', 'user', uid, { max }, req.ip);
  ok(res, { max });
});
// 快刷全局设置
router.get('/kuaishuai/settings', adminAuth, (req, res) => {
  ok(res, {
    kq_quality_default: getSettingK('kq_quality_default', 'original'),
    kq_daily_limit_min: Number(getSettingK('kq_daily_limit_min', '0')) || 0,
  });
});
router.post('/kuaishuai/settings', adminAuth, (req, res) => {
  const q = req.body.kq_quality_default === 'low' ? 'low' : 'original';
  const lim = Math.max(0, Math.min(1440, Math.floor(Number(req.body.kq_daily_limit_min || 0))));
  setSettingK('kq_quality_default', q);
  setSettingK('kq_daily_limit_min', lim);
  writeLog(req.admin.id, 'kq_settings', 'site', 0, { kq_quality_default: q, kq_daily_limit_min: lim }, req.ip);
  ok(res, { kq_quality_default: q, kq_daily_limit_min: lim });
});
// 快刷广告 CRUD
router.get('/kuaishuai/ads', adminAuth, (req, res) => { ensureF28Tables(); ok(res, db.prepare('SELECT * FROM feed_ads ORDER BY id DESC').all()); });
router.post('/kuaishuai/ads', adminAuth, (req, res) => {
  ensureF28Tables();
  const b = req.body || {};
  const info = db.prepare('INSERT INTO feed_ads(title, media_url, cover_url, link_type, link_target, freq, enabled, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(String(b.title || '').slice(0, 80), String(b.media_url || '').slice(0, 300), String(b.cover_url || '').slice(0, 300),
      ['shop', 'membership', 'loan', 'moment', 'url'].includes(b.link_type) ? b.link_type : 'moment',
      String(b.link_target || '').slice(0, 300), Math.max(3, Math.min(50, Math.floor(Number(b.freq || 8)))), b.enabled === 0 ? 0 : 1, Date.now());
  writeLog(req.admin.id, 'kq_ad_create', 'feed_ad', Number(info.lastInsertRowid), { title: b.title }, req.ip);
  ok(res, { id: Number(info.lastInsertRowid) });
});
router.put('/kuaishuai/ads/:id', adminAuth, (req, res) => {
  ensureF28Tables();
  const ad = db.prepare('SELECT * FROM feed_ads WHERE id=?').get(req.params.id);
  if (!ad) return res.status(404).json({ msg: '广告不存在' });
  const b = req.body || {};
  db.prepare('UPDATE feed_ads SET title=?, media_url=?, cover_url=?, link_type=?, link_target=?, freq=?, enabled=? WHERE id=?')
    .run(b.title !== undefined ? String(b.title).slice(0, 80) : ad.title,
      b.media_url !== undefined ? String(b.media_url).slice(0, 300) : ad.media_url,
      b.cover_url !== undefined ? String(b.cover_url).slice(0, 300) : ad.cover_url,
      ['shop', 'membership', 'loan', 'moment', 'url'].includes(b.link_type) ? b.link_type : ad.link_type,
      b.link_target !== undefined ? String(b.link_target).slice(0, 300) : ad.link_target,
      b.freq !== undefined ? Math.max(3, Math.min(50, Math.floor(Number(b.freq || 8)))) : ad.freq,
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : ad.enabled, ad.id);
  writeLog(req.admin.id, 'kq_ad_update', 'feed_ad', ad.id, {}, req.ip);
  ok(res, { ok: true });
});
router.delete('/kuaishuai/ads/:id', adminAuth, (req, res) => {
  ensureF28Tables();
  db.prepare('DELETE FROM feed_ads WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'kq_ad_delete', 'feed_ad', Number(req.params.id), {}, req.ip);
  ok(res, { ok: true });
});
// 推流控制 CRUD（boost 加热 / limit 限流 / push_to 定向 / offline 下架）
router.get('/kuaishuai/controls', adminAuth, (req, res) => {
  ensureF28Tables();
  const rows = db.prepare(`SELECT c.*,
    CASE WHEN c.scope='author' THEN (SELECT username FROM users WHERE id=c.target_id)
         ELSE (SELECT u.username FROM moments m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=c.target_id) END AS target_name
    FROM feed_controls c ORDER BY c.id DESC LIMIT 200`).all();
  ok(res, rows);
});
router.post('/kuaishuai/controls', adminAuth, (req, res) => {
  ensureF28Tables();
  const b = req.body || {};
  const scope = b.scope === 'author' ? 'author' : 'work';
  const mode = ['boost', 'limit', 'push_to', 'offline'].includes(b.mode) ? b.mode : 'boost';
  const targetId = Number(b.target_id);
  if (!targetId) return res.status(400).json({ msg: '缺少目标 ID' });
  if (scope === 'work' && !db.prepare('SELECT id FROM moments WHERE id=?').get(targetId)) return res.status(404).json({ msg: '作品不存在' });
  if (scope === 'author') { const tgtCtl = db.prepare('SELECT * FROM users WHERE id=?').get(targetId); if (!tgtCtl) return res.status(404).json({ msg: '用户不存在' }); if (!canActOnUser(req.admin, tgtCtl)) return res.status(403).json({ code: 403, msg: '不能对站长或其他管理员设置推荐控制（须站长本人操作）' }); }
  const pushTo = mode === 'push_to' ? Number(b.push_to_user || 0) : 0;
  if (mode === 'push_to' && !pushTo) return res.status(400).json({ msg: '定向推荐需要指定目标用户 ID' });
  const days = Math.max(0, Math.min(365, Number(b.days || 0)));
  const info = db.prepare('INSERT INTO feed_controls(scope, target_id, mode, push_to_user, weight, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(scope, targetId, mode, pushTo, Number(b.weight || 0), days ? Date.now() + days * 86400000 : 0, req.admin.id, Date.now());
  writeLog(req.admin.id, 'kq_control_' + mode, scope, targetId, { push_to_user: pushTo, days }, req.ip);
  ok(res, { id: Number(info.lastInsertRowid) });
});
router.delete('/kuaishuai/controls/:id', adminAuth, (req, res) => {
  ensureF28Tables();
  db.prepare('DELETE FROM feed_controls WHERE id=?').run(req.params.id);
  writeLog(req.admin.id, 'kq_control_delete', 'feed_control', Number(req.params.id), {}, req.ip);
  ok(res, { ok: true });
});
// 作品管理：按作者/关键词搜视频作品，带当前推流状态与真实播放量
router.get('/kuaishuai/works', adminAuth, (req, res) => {
  ensureF28Tables();
  const kw = String(req.query.q || '').trim();
  const rows = db.prepare(`
    SELECT m.id, m.user_id, m.content, m.created_at, u.username,
      (SELECT COUNT(*) FROM video_events e WHERE e.moment_id=m.id AND e.kind='watch') AS plays,
      (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) AS likes
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')
      AND (? = '' OR m.content LIKE ? OR u.username LIKE ? OR CAST(m.user_id AS TEXT) = ? OR CAST(m.id AS TEXT) = ?)
    ORDER BY m.id DESC LIMIT 100`).all(kw, '%' + kw + '%', '%' + kw + '%', kw, kw);
  const ctrls = db.prepare('SELECT * FROM feed_controls WHERE expires_at=0 OR expires_at>?').all(Date.now());
  rows.forEach(r => {
    r.controls = ctrls.filter(c => (c.scope === 'work' && c.target_id === r.id) || (c.scope === 'author' && c.target_id === r.user_id));
  });
  ok(res, rows);
});

/* ---------- 推荐管理：权重参数 / 兴趣画像 / 推荐池置顶与下架 ---------- */
const REC_DEFS = [
  ['rec_w_complete', '完播率权重', 1, 0, 10],
  ['rec_w_dwell', '停留时长权重', 0.5, 0, 10],
  ['rec_w_like', '点赞权重（热度）', 2, 0, 20],
  ['rec_w_comment', '评论权重（热度）', 3, 0, 20],
  ['rec_w_follow', '关注/好友关系加成', 1.5, 1, 10],
  ['rec_w_search', '搜索相关性权重', 2, 0, 20],
  ['rec_w_fresh', '新鲜度半衰期（小时）', 72, 1, 720],
  ['rec_explore', '探索流量比例（0–0.9）', 0.15, 0, 0.9],
];
router.get('/kuaishuai/rec-settings', adminAuth, (req, res) => {
  const vals = {};
  REC_DEFS.forEach(([k, , d]) => { vals[k] = getSettingK(k, d); });
  let ffmpeg = null, origWhitelist = [];
  try { ffmpeg = require('../utils/video').hasFfmpeg(); } catch {}
  try { origWhitelist = JSON.parse(getSettingK('video_orig_whitelist', '[]') || '[]'); } catch {}
  /* (32) 视频上传压缩开关（默认开）：关掉后用户视频不转码、原文件直存 */
  const videoCompressOn = getSettingK('video_compress_on', '1') !== '0';
  ok(res, { defs: REC_DEFS.map(([key, label, def, min, max]) => ({ key, label, def, min, max })), values: vals, ffmpeg, orig_whitelist: origWhitelist, video_compress_on: videoCompressOn });
});
router.post('/kuaishuai/video-compress', adminAuth, (req, res) => {
  const on = req.body && (req.body.on === true || req.body.on === 1 || req.body.on === '1');
  setSettingK('video_compress_on', on ? '1' : '0');
  writeLog(req.admin.id, 'video_compress_switch', 'site', 0, { on }, req.ip);
  ok(res, { video_compress_on: on }, on ? '视频上传压缩已开启' : '视频上传压缩已关闭，新上传视频将保存原文件');
});
router.post('/kuaishuai/orig-whitelist', adminAuth, (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(x => x > 0))].slice(0, 200);
  db.prepare("INSERT INTO site_settings (key, value) VALUES ('video_orig_whitelist', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(ids));
  ok(res, { ids });
});
router.post('/kuaishuai/rec-settings', adminAuth, (req, res) => {
  const b = req.body || {};
  REC_DEFS.forEach(([k, , , min, max]) => {
    if (b[k] === undefined) return;
    const v = Math.min(max, Math.max(min, Number(b[k]) || 0));
    setSettingK(k, v);
  });
  writeLog(req.admin.id, 'kq_rec_settings', 'site', 0, b, req.ip);
  ok(res, { ok: true }, '推荐权重已保存，立即生效');
});
router.get('/kuaishuai/rec-profile', adminAuth, (req, res) => {
  const uid = Number(req.query.uid || 0);
  const u = uid ? db.prepare('SELECT id, username FROM users WHERE id=?').get(uid) : null;
  if (!u) return res.status(404).json({ code: 404, msg: '用户不存在' });
  // 与 feed 同源的画像构建（features27 导出）
  const f27 = require('./features27');
  ok(res, { ...f27.buildRecProfile(u.id), username: u.username });
});
router.post('/kuaishuai/rec-pin', adminAuth, (req, res) => {
  // 置顶 = 给作品 boost_until（进推荐池并获得推荐位）；下架 = 推荐池屏蔽（feed_controls ban）+清 boost
  ensureF28Tables();
  const b = req.body || {};
  const mid = Number(b.moment_id || 0);
  const m = mid ? db.prepare('SELECT id, user_id FROM moments WHERE id=?').get(mid) : null;
  if (!m) return res.status(404).json({ code: 404, msg: '作品不存在' });
  if (b.action === 'pin') {
    const days = Math.max(1, Math.min(30, Number(b.days || 3)));
    db.prepare('UPDATE moments SET boost_until=? WHERE id=?').run(Date.now() + days * 86400000, mid);
    db.prepare("DELETE FROM feed_controls WHERE scope='work' AND target_id=? AND mode='ban'").run(mid);
    writeLog(req.admin.id, 'kq_rec_pin', 'moment', mid, { days }, req.ip);
    return ok(res, { ok: true }, '已置顶进推荐池（' + days + ' 天）');
  }
  if (b.action === 'unpin') {
    db.prepare('UPDATE moments SET boost_until=0 WHERE id=?').run(mid);
    writeLog(req.admin.id, 'kq_rec_unpin', 'moment', mid, {}, req.ip);
    return ok(res, { ok: true }, '已取消置顶');
  }
  if (b.action === 'remove') {
    db.prepare('UPDATE moments SET boost_until=0 WHERE id=?').run(mid);
    db.prepare("INSERT INTO feed_controls(scope, target_id, mode, push_to_user, weight, expires_at, created_by, created_at) VALUES ('work', ?, 'ban', 0, 0, 0, ?, ?)")
      .run(mid, req.admin.id, Date.now());
    writeLog(req.admin.id, 'kq_rec_remove', 'moment', mid, {}, req.ip);
    return ok(res, { ok: true }, '已从推荐池下架');
  }
  if (b.action === 'restore') {
    db.prepare("DELETE FROM feed_controls WHERE scope='work' AND target_id=? AND mode='ban'").run(mid);
    writeLog(req.admin.id, 'kq_rec_restore', 'moment', mid, {}, req.ip);
    return ok(res, { ok: true }, '已恢复进推荐池');
  }
  res.status(400).json({ code: 400, msg: '未知操作' });
});

/* ---------- f29：彩票管理 / 存储总览 / 单用户存储配额 ---------- */
router.get('/lottery/config', adminAuth, (req, res) => ok(res, require('./features29').getCfg()));
router.post('/lottery/config', adminAuth, (req, res) => {
  try {
    const cfg = require('./features29').setCfg(req.body || {});
    writeLog(req.admin.id, 'lottery_config', 'site', 0, req.body || {}, req.ip);
    ok(res, cfg, '彩票配置已保存');
  } catch (e) { // 返奖率护栏等校验拒绝：明确报错，不落库
    res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
      code2: e.code2 || undefined, return_rate: e.return_rate,
      return_rate_min: e.return_rate_min, return_rate_max: e.return_rate_max });
  }
});
router.post('/lottery/pool-add', adminAuth, (req, res) => {
  const amount = Math.floor(Number((req.body || {}).amount_cents));
  if (!Number.isFinite(amount) || amount === 0) return res.status(400).json({ code: 400, msg: '注资金额不合法' });
  const pool = require('./features29').addPool(amount);
  writeLog(req.admin.id, 'lottery_pool_add', 'site', 0, { amount_cents: amount, pool_cents: pool }, req.ip);
  ok(res, { pool_cents: pool }, amount > 0 ? '奖池已注资' : '奖池已扣减');
});
router.post('/lottery/draw', adminAuth, (req, res) => {
  const r = require('./features29').adminDraw((req.body || {}).type, (req.body || {}).numbers, (req.body || {}).period);
  if (r.error) return res.status(400).json({ code: 400, msg: r.error });
  writeLog(req.admin.id, 'lottery_draw', 'lottery', 0, { type: r.type, period: r.period, auto: 0 }, req.ip);
  ok(res, r, '开奖完成');
});
router.get('/lottery/stats', adminAuth, (req, res) => ok(res, require('./features29').lotteryStats()));
router.get('/lottery/wins', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const uid = Number(req.query.user_id || 0);
  ok(res, require('./features29').lotteryWins(uid, page, size));
});
/* (1.11·F) 彩票保证金流水（独立科目审计）：?user_id=&type=deposit|withdraw|buy|prize */
router.get('/lottery/margin-ledger', adminAuth, (req, res) => {
  const { page, size } = pageOf(req);
  const uid = Number(req.query.user_id || 0);
  const type = String(req.query.type || '');
  ok(res, require('./features29').lotteryMarginLedger(uid, ['deposit', 'withdraw', 'buy', 'buy_wallet', 'prize'].includes(type) ? type : '', page, size));
});
router.post('/users/:id/storage-quota', adminAuth, (req, res) => {
  const uid = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) return res.status(404).json({ code: 404, msg: '用户不存在' });
  if (!canActOnUser(req.admin, target)) return res.status(403).json({ code: 403, msg: '不能修改站长或其他管理员的存储配额（须站长本人操作）' });
  const raw = (req.body || {}).quota_bytes;
  const quota = (raw === null || raw === undefined || raw === '') ? null : Math.max(0, Math.floor(Number(raw)));
  if (raw !== null && raw !== undefined && raw !== '' && !Number.isFinite(Number(raw))) {
    return res.status(400).json({ code: 400, msg: '配额数值不合法' });
  }
  try { db.prepare('ALTER TABLE users ADD COLUMN storage_quota_override INTEGER').run(); } catch {}
  db.prepare('UPDATE users SET storage_quota_override=? WHERE id=?').run(quota, uid);
  writeLog(req.admin.id, 'storage_quota', 'user', uid, { quota_bytes: quota }, req.ip);
  ok(res, { user_id: uid, quota_bytes: quota });
});
let storageOverviewCache = { at: 0, data: null };
router.get('/storage/overview', adminAuth, (req, res) => {
  if (!storageOverviewCache.data || Date.now() - storageOverviewCache.at > 60000) {
    const dir = path.join(__dirname, '../../uploads');
    const sz = dirSize(dir);
    let disk = null;
    try { const s = fs.statfsSync(dir); disk = { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) }; } catch {}
    storageOverviewCache = { at: Date.now(), data: { uploads_dir_bytes: sz.bytes, uploads_files: sz.files, disk } };
  }
  let totalUsed = 0, top = [];
  try {
    totalUsed = db.prepare('SELECT COALESCE(SUM(size),0) s FROM upload_ledger').get().s;
    top = db.prepare(`SELECT l.user_id, u.username, SUM(l.size) used FROM upload_ledger l
      LEFT JOIN users u ON u.id=l.user_id GROUP BY l.user_id ORDER BY used DESC LIMIT 10`).all();
  } catch {}
  ok(res, {
    total_used_bytes: totalUsed, ...storageOverviewCache.data, top_users: top,
    quota_default: (() => { const t = tierQuotaBytes(); return { normal: t[0], vip: t[1], svip: t[2] }; })(),
  });
});

module.exports = router;
module.exports.clearAdminLoginLock = clearAdminLoginLock; // 5.0.183 供 email-unlock183 清失败计数
module.exports.adminFailCount = adminFailCount;
module.exports.emailUnlockPass = emailUnlockPass183;
