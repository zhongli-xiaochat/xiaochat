/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_media_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_media_7f3a;

/* (R3) /uploads 访问鉴权：两种凭证任选其一
   1) 媒体 Cookie（xc_media）：登录/任意已鉴权 API 请求时由服务端种下（HttpOnly、Path=/uploads），
      浏览器加载 <img>/<video>/<a> 时自动携带——链接被单独拷走在别的浏览器里打不开。
   2) 签名 URL（?msig=&mexp=）：HMAC-SHA256(JWT_SECRET 派生) 签 path+过期时间，供下载/分享场景按需签发。
   站点设置 uploads_public='1' 可整体放开（例如登录页用了上传目录里的公开背景图时）。 */
const crypto = require('crypto');
const db = require('../db');
const { JWT_SECRET } = require('../middleware/auth');

const hmac = data => crypto.createHmac('sha256', String(JWT_SECRET)).update('media:' + data).digest('base64url');
const safeEq = (a, b) => { try { const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b)); return ba.length === bb.length && crypto.timingSafeEqual(ba, bb); } catch { return false; } };

function makeCookieValue(uid, days = 30) {
  const exp = Date.now() + days * 86400000;
  let tv = 0; try { const u = db.prepare('SELECT token_version FROM users WHERE id=?').get(Number(uid)); tv = (u && u.token_version) || 0; } catch {}
  return `${uid}.${exp}.${tv}.${hmac(uid + '.' + exp + '.' + tv)}`;
}
function cookieHeader(uid, req) {
  const v=makeCookieValue(uid); let secure=false;
  try{secure=require('./tokens').cookieSecure(req);}catch(e){secure=process.env.NODE_ENV==='production';}
  // fix1267: 单份 Path=/ 覆盖 /uploads 与 /api/img，HTTPS/生产加 Secure，不再重复下发两份
  return [`xc_media=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30*86400}`+(secure?'; Secure':'')];
}
function parseCookies(req) {
  const out = {};
  const raw = (req.headers && req.headers.cookie) || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); } }
  }
  return out;
}
function cookieValid(req) {
  const v = parseCookies(req).xc_media;
  if (!v) return 0;
  const [uid, exp, tv, sig] = v.split('.');
  if (!uid || !exp || tv === undefined || !sig || Number(exp) < Date.now()) return 0;
  if (!safeEq(sig, hmac(uid + '.' + exp + '.' + tv))) return 0;
  const u = db.prepare("SELECT id, token_version FROM users WHERE id=? AND status='active'").get(Number(uid));
  return (u && Number(tv) === (u.token_version || 0)) ? Number(uid) : 0;
}
function signPath(p, ttlSec = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  return { exp, sig: hmac(p + '|' + exp) };
}
function signatureValid(req) {
  const { msig, mexp } = req.query || {};
  if (!msig || !mexp || Number(mexp) * 1000 < Date.now()) return false;
  // 挂载在 /uploads 下时 req.path 被剥掉前缀，签名口径统一用 originalUrl 的完整路径
  const fullPath = String(req.originalUrl || req.url || '').split('?')[0];
  return safeEq(msig, hmac(fullPath + '|' + mexp));
}
function uploadsPublic() {
  try { const r = db.prepare("SELECT value FROM site_settings WHERE key='uploads_public'").get(); return r && r.value === '1'; } catch { return false; }
}
/* Express 中间件：挂在 /uploads 静态服务之前 */
function albumPhotoAllowed(uid, req) {
  try {
    const url = decodeURIComponent(String(req.originalUrl || req.url || '').split('?')[0]);
    const r = require('./album-privacy').canViewPhotoUrl(uid, url);
    return r === null ? true : r;
  } catch { return true; }
}
function uploadsGuard(req, res, next) {
  try{const url=decodeURIComponent(String(req.originalUrl||req.url||'').split('?')[0]);const f=db.prepare("SELECT 1 FROM messages WHERE type='flash' AND content=? UNION SELECT 1 FROM messages_group WHERE type='flash' AND content=?").get(url,url);if(f)return res.status(403).json({code:403,msg:'闪照直链已禁止，请在聊天内查看'});}catch{}
  if (signatureValid(req)) return next(); // 主人主动签发的外链（签发端已限本人文件）
  const cuid = cookieValid(req);
  if (cuid) return albumPhotoAllowed(cuid, req) ? next()
    : res.status(403).json({ code: 403, msg: '该相册未对你开放' });
  if (uploadsPublic()) {
    // 公开开关只放开非相册文件；相册照片仍须登录并通过可见性校验
    try {
      const url = decodeURIComponent(String(req.originalUrl || req.url || '').split('?')[0]);
      if (require('./album-privacy').canViewPhotoUrl(0, url) !== null)
        return res.status(401).json({ code: 401, msg: '相册照片需要登录后访问' });
    } catch {}
    return next();
  }
  // 带 Bearer 的程序化下载同样放行（少数走 fetch 的下载路径）
  const ah = req.headers.authorization || '';
  if (ah.startsWith('Bearer ')) {
    try {
      const jwt = require('jsonwebtoken');
      const p = jwt.verify(ah.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
      // (v1.15.2) 专用令牌/封禁/强退旧令牌不得下载媒体
      if (p && p.uid && !p.vault && !p.purpose && (!p.aud || p.aud === 'xiaochat-user')) {
        const u = db.prepare('SELECT status, token_version FROM users WHERE id=?').get(p.uid);
        if (u && u.status === 'active' && (p.tv || 0) === (u.token_version || 0)) return albumPhotoAllowed(p.uid, req) ? next() : res.status(403).json({ code: 403, msg: '该相册未对你开放' });
      }
    } catch {}
  }
  return res.status(401).json({ code: 401, msg: '媒体文件需要登录后访问（链接已过期或未登录）' });
}

module.exports = { cookieHeader, cookieValid, signPath, uploadsGuard, parseCookies };
