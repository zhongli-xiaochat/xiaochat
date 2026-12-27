/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R1) 令牌体系：短效 access JWT（2h）+ 长效 refresh token（30 天，哈希落库、轮换、重放废全族）
   + WebSocket 一次性 ticket（60 秒，内存存储，单进程部署与现有架构一致）。
   向后兼容：旧的 7 天 JWT 仍可通过 middleware 校验（payload 无 typ 区分时按 access 处理），
   新登录/注册/刷新一律走本模块签发令牌对。 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET } = require('../middleware/auth');

const ACCESS_TTL = '2h';
const REFRESH_TTL_MS = 30 * 24 * 3600000;

db.exec(`CREATE TABLE IF NOT EXISTS refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  replaced_by INTEGER DEFAULT 0,
  revoked INTEGER DEFAULT 0,
  used_at INTEGER DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);`);
/* refresh 绑定签发时的 token_version：改密/重置/强退/注销只要 bump token_version，
   旧 refresh 轮换时即被拒并整族作废——中央兜底，不依赖每个入口都记得显式吊销。
   存量行 tv 为 NULL：启动时按用户当前 token_version 回填，之后再 bump 即可使其失效。 */
try { db.exec('ALTER TABLE refresh_tokens ADD COLUMN tv INTEGER'); } catch {}
try { db.prepare('UPDATE refresh_tokens SET tv=(SELECT COALESCE(token_version,0) FROM users WHERE users.id=refresh_tokens.user_id) WHERE tv IS NULL').run(); } catch {}

const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');

function signAccess(user) {
  return jwt.sign(
    { uid: user.id, tv: user.token_version || 0, iss: 'xiaochat', aud: 'xiaochat-user' },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: ACCESS_TTL }
  );
}

function createRefresh(userId, familyId, tv) {
  const raw = crypto.randomBytes(48).toString('base64url');
  const now = Date.now();
  let v = tv;
  if (v === undefined || v === null) { const u = db.prepare('SELECT token_version FROM users WHERE id=?').get(userId); v = u ? (u.token_version || 0) : 0; }
  const info = db.prepare('INSERT INTO refresh_tokens(user_id, family_id, token_hash, expires_at, created_at, tv) VALUES (?,?,?,?,?,?)')
    .run(userId, familyId, hashToken(raw), now + REFRESH_TTL_MS, now, v);
  return { raw, id: Number(info.lastInsertRowid) };
}

/* 登录/注册：新令牌族 */
function issuePair(user) {
  const familyId = crypto.randomBytes(16).toString('hex');
  const r = createRefresh(user.id, familyId, user.token_version || 0);
  return { token: signAccess(user), refreshToken: r.raw, refreshExpiresIn: Math.floor(REFRESH_TTL_MS / 1000) };
}

/* 刷新：轮换。成功返回 {pair, user}；重放已用/已吊销令牌 → 废掉整个令牌族并返回 {replay:true} */
function rotateRefresh(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 512) return { error: '缺少 refresh token' }; // (v1.16.0·①) 超长令牌直接拒，不进哈希/查询
  const row = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash=?').get(hashToken(rawToken));
  if (!row) return { error: 'refresh token 无效' };
  if (row.revoked) {
    db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
    return { replay: true, error: '检测到令牌重放，已注销该设备全部会话，请重新登录' };
  }
  /* 5.0.49 并发刷新宽限：多标签/刷新页面途中/启动校验与探针同时刷新时，
     同一 refresh 会被并发使用两次——旧逻辑把第二次当重放整族作废，
     表现为「刚登录进去就显示登录已过期」。used 后 120 秒内再次使用
     视为并发竞态，在同一令牌族补发新对；超过宽限才按重放整族作废。 */
  if (row.used_at && Date.now() - row.used_at > 120000) {
    db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
    return { replay: true, error: '检测到令牌重放，已注销该设备全部会话，请重新登录' };
  }
  if (row.expires_at < Date.now()) return { error: 'refresh token 已过期，请重新登录' };
  const user = db.prepare('SELECT id, status, token_version FROM users WHERE id=?').get(row.user_id);
  if (!user || user.status !== 'active') return { error: '账号不可用' };
  // token_version 已被改密/重置/强退/注销 bump：该 refresh 签发于 bump 之前，整族作废
  if ((row.tv || 0) !== (user.token_version || 0)) {
    db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
    return { error: '登录已失效（密码已变更或已被强制下线），请重新登录' };
  }
  // 事务内完成「标记已用 + 发新令牌」，防并发刷新双发。
  // (v1.16.0·①) 用可重入事务：若调用方已在外层事务中，旧写法 BEGIN 抛错后
  // ROLLBACK 会误回滚外层事务（脏数据/串号面）；条件 UPDATE 再兜一层防双发。
  try {
    return require('./validate').withTxn(db, () => {
      const nr = createRefresh(user.id, row.family_id, user.token_version || 0);
      if (!row.used_at) {
        const upd = db.prepare('UPDATE refresh_tokens SET used_at=?, replaced_by=? WHERE id=? AND used_at=0 AND revoked=0')
          .run(Date.now(), nr.id, row.id);
        if (!upd.changes) { /* 并发另一请求刚标记已用：宽限内补发，不作废整族 */ }
      }
      return { pair: { token: signAccess(user), refreshToken: nr.raw, refreshExpiresIn: Math.floor(REFRESH_TTL_MS / 1000) }, user };
    });
  } catch (e) {
    if (e && e.code === 'REFRESH_USED') return { error: 'refresh token 已被使用' };
    return { error: '刷新失败，请重新登录' };
  }
}

function revokeRefresh(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 512) return;
  const row = db.prepare('SELECT family_id FROM refresh_tokens WHERE token_hash=?').get(hashToken(rawToken));
  if (row) db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
}
function revokeAllRefresh(userId) {
  try { db.prepare('UPDATE refresh_tokens SET revoked=1 WHERE user_id=?').run(userId); } catch {}
}

/* ---- WebSocket 一次性 ticket（60 秒、单次使用） ---- */
const tickets = new Map(); // ticket -> {uid, exp}
function createWsTicket(uid) {
  // (v1.16.0·①生命周期) ticket 表设上限：被刷 ws-ticket 时先清过期、再淘汰最旧，防内存无限增长
  if (tickets.size > 10000) {
    const now = Date.now();
    for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k);
    while (tickets.size > 10000) tickets.delete(tickets.keys().next().value);
  }
  const t = crypto.randomBytes(32).toString('base64url');
  tickets.set(t, { uid, exp: Date.now() + 60000 });
  return t;
}
function consumeWsTicket(t) {
  if (!t || typeof t !== 'string' || t.length > 256) return 0;
  const rec = tickets.get(t);
  if (!rec) return 0;
  if (rec.exp < Date.now()) { tickets.delete(t); return 0; } /*174 60秒内可重连复用，过期作废*/
  return rec.uid;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k); }, 60000).unref();


/* v1.23.19 令牌存储架构：refresh 只进 HttpOnly cookie（JS 读不到），access 由前端存内存。
   Secure：HTTPS（含反代 X-Forwarded-Proto）或生产环境必加；本地 http 调试不加免得浏览器拒收。
   SameSite=Strict 防 CSRF 借 cookie 刷新。APK 原生桥仍可走 body refreshToken（本地备份口径不变）。 */
function cookieSecure(req) {
  if (process.env.XC_COOKIE_SECURE === '1') return true;
  if (process.env.XC_COOKIE_SECURE === '0') return false;
  const xfp = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  return !!(req && req.secure) || xfp === 'https' || process.env.NODE_ENV === 'production';
}
function refreshCookie(name, raw, pathName, req, maxAgeSec) {
  return `${name}=${encodeURIComponent(raw)}; Path=${pathName}; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}` + (cookieSecure(req) ? '; Secure' : '');
}
function appendCookies(res, list) {
  try {
    const cur = res.getHeader('Set-Cookie');
    const arr = (Array.isArray(cur) ? cur : cur ? [cur] : []).concat(list.filter(Boolean));
    res.setHeader('Set-Cookie', arr);
  } catch {}
}
/* v1.23.57 网页来源响应不回 refreshToken 明文（只种 HttpOnly cookie，XSS 也拿不到长效凭证）；
   仅 APK 原生源 appassets（本地备份口径）才回 body。Origin 浏览器不可伪造。 */
function bodyRefreshToken(req, raw) {
  const origin = String((req && req.headers && req.headers.origin) || '');
  return /^https:\/\/appassets\.androidplatform\.net$/i.test(origin) ? raw : undefined;
}
function setUserRefreshCookie(req, res, raw) {
  if (raw) appendCookies(res, [refreshCookie('xc_refresh', raw, '/api/auth', req, Math.floor(REFRESH_TTL_MS / 1000))]);
}
function clearUserRefreshCookie(req, res) {
  appendCookies(res, [refreshCookie('xc_refresh', '', '/api/auth', req, 0)]);
}
function cookieValue(req, name) {
  try { return require('./media').parseCookies(req)[name] || ''; } catch { return ''; }
}

/* ---- 后台 refresh 令牌族（与用户 refresh 分表分域，轮换+重放废全族） ---- */
db.exec(`CREATE TABLE IF NOT EXISTS admin_refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, replaced_by INTEGER DEFAULT 0, revoked INTEGER DEFAULT 0,
  used_at INTEGER DEFAULT 0, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, tv INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_admin_refresh_family ON admin_refresh_tokens(family_id);`);
const ADMIN_REFRESH_TTL_MS = 7 * 24 * 3600000;
function createAdminRefresh(userId, familyId, tv) {
  const raw = crypto.randomBytes(48).toString('base64url');
  const now = Date.now();
  const info = db.prepare('INSERT INTO admin_refresh_tokens(user_id, family_id, token_hash, expires_at, created_at, tv) VALUES (?,?,?,?,?,?)')
    .run(userId, familyId, hashToken(raw), now + ADMIN_REFRESH_TTL_MS, now, tv || 0);
  return { raw, id: Number(info.lastInsertRowid) };
}
function issueAdminPair(user) {
  const { signAdminToken } = require('../middleware/admin-auth');
  const r = createAdminRefresh(user.id, crypto.randomBytes(16).toString('hex'), user.token_version || 0);
  return { token: signAdminToken(user), refreshToken: r.raw, refreshExpiresIn: Math.floor(ADMIN_REFRESH_TTL_MS / 1000) };
}
function rotateAdminRefresh(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 512) return { error: '缺少 refresh token' };
  const row = db.prepare('SELECT * FROM admin_refresh_tokens WHERE token_hash=?').get(hashToken(rawToken));
  if (!row) return { error: 'refresh token 无效' };
  if (row.revoked || (row.used_at && Date.now() - row.used_at > 120000)) {
    db.prepare('UPDATE admin_refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
    return { replay: true, error: '检测到令牌重放，已注销该设备后台会话，请重新登录' };
  } /* 5.0.49 并发刷新120秒宽限，同用户端 */
  if (row.expires_at < Date.now()) return { error: '后台登录已过期，请重新登录' };
  const { isAdminUser, signAdminToken } = require('../middleware/admin-auth');
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
  if (!user || user.status !== 'active' || !isAdminUser(user)) return { error: '账号不可用或无后台权限' };
  if ((row.tv || 0) !== (user.token_version || 0)) {
    db.prepare('UPDATE admin_refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
    return { error: '后台会话已失效（密码已变更或已被强制下线），请重新登录' };
  }
  try {
    return require('./validate').withTxn(db, () => {
      const nr = createAdminRefresh(user.id, row.family_id, user.token_version || 0);
      if (!row.used_at) db.prepare('UPDATE admin_refresh_tokens SET used_at=?, replaced_by=? WHERE id=? AND used_at=0 AND revoked=0').run(Date.now(), nr.id, row.id);
      return { pair: { token: signAdminToken(user), refreshToken: nr.raw, refreshExpiresIn: Math.floor(ADMIN_REFRESH_TTL_MS / 1000) }, user };
    });
  } catch (e) {
    if (e && e.code === 'REFRESH_USED') return { error: 'refresh token 已被使用' };
    return { error: '刷新失败，请重新登录' };
  }
}
function revokeAdminRefresh(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 512) return;
  const row = db.prepare('SELECT family_id FROM admin_refresh_tokens WHERE token_hash=?').get(hashToken(rawToken));
  if (row) db.prepare('UPDATE admin_refresh_tokens SET revoked=1 WHERE family_id=?').run(row.family_id);
}
function setAdminCookies(req, res, pair) {
  const sec = cookieSecure(req) ? '; Secure' : '';
  appendCookies(res, [
    `xc_admin=${pair.token}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${12 * 3600}` + sec,
    refreshCookie('xc_admin_refresh', pair.refreshToken, '/admin/api/auth', req, Math.floor(ADMIN_REFRESH_TTL_MS / 1000)),
  ]);
}
function clearAdminCookies(req, res) {
  const sec = cookieSecure(req) ? '; Secure' : '';
  appendCookies(res, [
    `xc_admin=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0` + sec,
    refreshCookie('xc_admin_refresh', '', '/admin/api/auth', req, 0),
  ]);
}
function peekWsTicket(t){if(!t||typeof t!=='string'||t.length>256)return 0;const r=tickets.get(t);return r&&r.exp>=Date.now()?r.uid:0;}
module.exports = { peekWsTicket, issuePair, rotateRefresh, revokeRefresh, revokeAllRefresh, createWsTicket, consumeWsTicket, ACCESS_TTL,
  cookieSecure, appendCookies, bodyRefreshToken, setUserRefreshCookie, clearUserRefreshCookie, cookieValue,
  issueAdminPair, rotateAdminRefresh, revokeAdminRefresh, setAdminCookies, clearAdminCookies };
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
