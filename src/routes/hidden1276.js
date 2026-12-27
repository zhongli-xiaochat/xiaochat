/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.45 隐藏专区（自研）：隐藏入口 + 后台可设邀请码/密码，输对才解锁站长配置的内容。
// 参考对象为用户上传的「蛋蛋分享库」类应用商店包（com.rjkapp.ddfxk8），静态审查见
// docs/third-party-1276.md：其应用下载/VIP/影视音乐解析/IPTV 等灰产侵权内容不集成，
// 只自研合法的隐藏入口与邀请码校验机制；专区内容由站长在后台自行配置（标题/说明/链接），
// 不预置任何第三方破解、解析、盗版资源链接。邀请码只存加盐哈希，后台不回显明文。
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

db.exec(`CREATE TABLE IF NOT EXISTS hidden1276_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 0,
  ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hidden1276_log_at ON hidden1276_log(created_at);`);

const getS = (k, d) => {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);
  return r ? r.value : d;
};
const setS = (k, v) => db.prepare(
  'INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
).run(k, String(v));

function hashCode(code) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(code), salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyCode(code, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(String(code), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return calc.length === want.length && crypto.timingSafeEqual(calc, want);
}
function cleanLinks(raw) {
  let arr = raw;
  if (typeof raw === 'string') { try { arr = JSON.parse(raw); } catch { arr = []; } }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 20).map((x) => ({
    name: String((x && x.name) || '').trim().slice(0, 60),
    url: String((x && x.url) || '').trim().slice(0, 500),
  })).filter((x) => x.name && /^https?:\/\/[^\s]+$/i.test(x.url));
}
function settings() {
  return {
    enabled: getS('hidden1276_enabled', '1') !== '0',
    has_code: !!getS('hidden1276_code_hash', ''),
    title: getS('hidden1276_title', '隐藏专区'),
    body: getS('hidden1276_body', '这里是站长为受邀用户准备的专区，内容由站长在后台配置。'),
    links: cleanLinks(getS('hidden1276_links', '[]')),
    unlock_days: Math.max(1, Math.min(90, Number(getS('hidden1276_unlock_days', '7')) || 7)),
  };
}

/* ---------- 用户端：输邀请码解锁 ---------- */
const userRouter = express.Router();
const attempts = new Map(); // userId -> {n, until}
userRouter.post('/hidden1276/unlock', auth, (req, res) => {
  const s = settings();
  const log = (ok) => {
    try {
      db.prepare('INSERT INTO hidden1276_log(user_id, ok, ip, created_at) VALUES (?,?,?,?)')
        .run(req.userId, ok ? 1 : 0, String(req.ip || '').slice(0, 64), Date.now());
    } catch {}
  };
  if (!s.enabled) return res.status(403).json({ code: 403, msg: '隐藏专区未开启' });
  if (!s.has_code) return res.status(403).json({ code: 403, msg: '站长还没设置邀请码，暂时进不去' });
  const now = Date.now();
  const rec = attempts.get(req.userId) || { n: 0, until: 0 };
  if (rec.until > now) {
    return res.status(429).json({ code: 429, msg: '输错次数太多，请 ' + Math.ceil((rec.until - now) / 60000) + ' 分钟后再试' });
  }
  const code = String((req.body || {}).code || '').trim();
  if (!code || code.length > 64 || !verifyCode(code, getS('hidden1276_code_hash', ''))) {
    rec.n += 1;
    if (rec.n >= 5) { rec.until = now + 10 * 60 * 1000; rec.n = 0; }
    attempts.set(req.userId, rec);
    log(false);
    return res.status(400).json({ code: 400, msg: '邀请码不对，再检查一下' });
  }
  attempts.delete(req.userId);
  log(true);
  const token = jwt.sign(
    { purpose: 'hidden1276', uid: req.userId },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: s.unlock_days + 'd' }
  );
  return res.json({ code: 0, msg: '已解锁', data: { token, title: s.title, body: s.body, links: s.links, unlock_days: s.unlock_days } });
});
userRouter.get('/hidden1276/content', auth, (req, res) => {
  const s = settings();
  if (!s.enabled) return res.status(403).json({ code: 403, msg: '隐藏专区未开启' });
  const token = String(req.headers['x-hidden-token'] || '');
  try {
    const p = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (p.purpose !== 'hidden1276' || p.uid !== req.userId) throw new Error('bad');
  } catch {
    return res.status(401).json({ code: 401, msg: '还没解锁，先输入邀请码' });
  }
  return res.json({ code: 0, data: { title: s.title, body: s.body, links: s.links } });
});

/* ---------- 后台：设置邀请码与专区内容（站长恒放行） ---------- */
const adminRouter = express.Router();
adminRouter.use('/hidden1276', adminAuth);
adminRouter.use('/hidden1276', (req, res, next) => {
  if (isOwner(req.admin) || hasPerm(req.admin, 'system') || hasPerm(req.admin, 'siteset')) return next();
  return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' });
});
adminRouter.get('/hidden1276/settings', (req, res) => {
  const cnt = (ok) => {
    try { return db.prepare('SELECT COUNT(*) c FROM hidden1276_log WHERE ok=?').get(ok).c; } catch { return 0; }
  };
  res.json({ code: 0, data: { ...settings(), unlock_ok: cnt(1), unlock_fail: cnt(0),
    hint: '用户端隐藏位置：「我」页连点自己的昵称 5 次，弹出邀请码输入；输对后按解锁天数记住。' } });
});
adminRouter.post('/hidden1276/settings', (req, res) => {
  const b = req.body || {};
  if (b.enabled !== undefined) setS('hidden1276_enabled', b.enabled ? '1' : '0');
  if (b.title !== undefined) setS('hidden1276_title', String(b.title).trim().slice(0, 60) || '隐藏专区');
  if (b.body !== undefined) setS('hidden1276_body', String(b.body).slice(0, 4000));
  if (b.links !== undefined) setS('hidden1276_links', JSON.stringify(cleanLinks(b.links)));
  if (b.unlock_days !== undefined) {
    setS('hidden1276_unlock_days', Math.max(1, Math.min(90, Number(b.unlock_days) || 7)));
  }
  if (b.code !== undefined && String(b.code).trim() !== '') {
    const code = String(b.code).trim();
    if (code.length < 4 || code.length > 64) {
      return res.status(400).json({ code: 400, msg: '邀请码要 4–64 个字符' });
    }
    setS('hidden1276_code_hash', hashCode(code));
  }
  if (b.clear_code) setS('hidden1276_code_hash', '');
  try { writeLog(req.admin.id, 'hidden1276_settings', 'site', 0, { enabled: b.enabled, code_changed: !!(b.code || b.clear_code) }, req.ip); } catch {}
  res.json({ code: 0, msg: '已保存', data: settings() });
});

module.exports = { userRouter, adminRouter, _test: { hashCode, verifyCode, cleanLinks } };
