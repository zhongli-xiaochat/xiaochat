/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.47 滑动验证码（滑块拼图，自研，2核2G零新依赖）：
// 服务端生成/服务端校验，前端判断一律无效；缺口x只存服务端、绝不返回前端
// （背景/滑块均为服务端栅格化PNG，标记里无坐标可解析）；token一次性、失败5次作废；
// ticket绑定用途(login/register/redeem/admin)5分钟、用后即删不可重放；
// 轨迹校验：点数/耗时/速度曲线/纵向抖动，完美匀速直线判定机器拒绝。
const express = require('express');
const crypto = require('crypto');
const zlib = require('zlib');
const db = require('../db');

db.exec(`
CREATE TABLE IF NOT EXISTS slide1278_tokens(token_hash TEXT PRIMARY KEY, x INTEGER, y INTEGER, purpose TEXT, ip TEXT, fails INTEGER DEFAULT 0, expires_at INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS slide1278_tickets(ticket_hash TEXT PRIMARY KEY, purpose TEXT, ip TEXT, expires_at INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS slide1278_log(id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT, purpose TEXT, ok INTEGER, reason TEXT, duration_ms INTEGER, points INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS slide1278_redeem_fails(user_id INTEGER PRIMARY KEY, fails INTEGER DEFAULT 0, updated_at INTEGER);
`);
const W = 320, H = 160, PIECE = 48, TOL = 5;
const PURPOSES = ['login', 'register', 'redeem', 'admin', 'message'];
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
function setting(k, d) { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } }
function log(ip, purpose, ok, reason, dur, pts) {
  try { db.prepare('INSERT INTO slide1278_log(ip,purpose,ok,reason,duration_ms,points,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(ip || '', purpose || '', ok ? 1 : 0, String(reason || '').slice(0, 60), dur | 0, pts | 0, Date.now());
    db.prepare('DELETE FROM slide1278_log WHERE created_at<?').run(Date.now() - 30 * 86400000); } catch {}
}
/* ---------- 纯JS PNG编码（zlib+CRC32，无sharp/canvas依赖） ---------- */
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function pngEncode(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8bit RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) { raw[y * (1 + w * 4)] = 0; rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
/* ---------- 场景绘制：渐变+色块+干扰线+噪点，每次随机 ---------- */
function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s /= 100; l /= 100;
  const f = n => { const k = (n + h * 12) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
function inMask(px, py) { // 拼图块形状：圆角矩形+顶部凸钮（局部坐标，PIECE×PIECE）
  const r = 7;
  const inRect = px >= 1 && px < PIECE - 1 && py >= 9 && py < PIECE - 1 &&
    !((px < 1 + r || px > PIECE - 2 - r) && (py > PIECE - 2 - r) &&
      Math.hypot(px - (px < PIECE / 2 ? 1 + r : PIECE - 2 - r), py - (PIECE - 2 - r)) > r);
  const knob = Math.hypot(px - PIECE / 2, py - 9) <= 8;
  return inRect || knob;
}
function makeImages(x, y) {
  const hue = rnd(0, 359);
  const px = Buffer.alloc(W * H * 4);
  const c1 = hsl(hue, 55, rnd(38, 52)), c2 = hsl(hue + rnd(40, 110), 60, rnd(55, 70));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const t = (i / W + j / H) / 2, o = (j * W + i) * 4;
    px[o] = c1[0] + (c2[0] - c1[0]) * t; px[o + 1] = c1[1] + (c2[1] - c1[1]) * t; px[o + 2] = c1[2] + (c2[2] - c1[2]) * t; px[o + 3] = 255;
  }
  const blend = (i, j, col, a) => { if (i < 0 || j < 0 || i >= W || j >= H) return; const o = (j * W + i) * 4;
    px[o] = px[o] * (1 - a) + col[0] * a; px[o + 1] = px[o + 1] * (1 - a) + col[1] * a; px[o + 2] = px[o + 2] * (1 - a) + col[2] * a; };
  for (let n = 0; n < 16; n++) { // 随机色块/圆
    const col = hsl(hue + rnd(-70, 130), rnd(45, 80), rnd(35, 75)), cx = rnd(0, W), cy = rnd(0, H), r = rnd(14, 58), a = 0.16 + Math.random() * 0.3;
    for (let j = Math.max(0, cy - r); j < Math.min(H, cy + r); j++)
      for (let i = Math.max(0, cx - r); i < Math.min(W, cx + r); i++)
        if (Math.hypot(i - cx, j - cy) < r) blend(i, j, col, a);
  }
  for (let n = 0; n < 5; n++) { // 干扰线
    const x1 = rnd(0, W), y1 = rnd(0, H), x2 = rnd(0, W), y2 = rnd(0, H), col = hsl(hue + 180, 70, rnd(70, 90));
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1);
    for (let s = 0; s <= steps; s++) { const i = Math.round(x1 + (x2 - x1) * s / steps), j = Math.round(y1 + (y2 - y1) * s / steps);
      blend(i, j, col, 0.5); blend(i + 1, j, col, 0.3); }
  }
  for (let n = 0; n < 1100; n++) blend(rnd(0, W - 1), rnd(0, H - 1), Math.random() < 0.5 ? [255, 255, 255] : [0, 0, 0], 0.25); // 噪点
  // 滑块图：原图在缺口处的像素（掩膜内），其余透明，白描边
  const piece = Buffer.alloc(PIECE * PIECE * 4);
  for (let j = 0; j < PIECE; j++) for (let i = 0; i < PIECE; i++) {
    if (!inMask(i, j)) continue;
    const so = ((y + j) * W + (x + i)) * 4, o = (j * PIECE + i) * 4;
    const edge = !inMask(i - 1, j) || !inMask(i + 1, j) || !inMask(i, j - 1) || !inMask(i, j + 1);
    if (edge) { piece[o] = piece[o + 1] = piece[o + 2] = 255; piece[o + 3] = 255; }
    else { piece[o] = px[so]; piece[o + 1] = px[so + 1]; piece[o + 2] = px[so + 2]; piece[o + 3] = 255; }
  }
  // 背景挖缺口：掩膜内压暗+内阴影，白描边
  for (let j = 0; j < PIECE; j++) for (let i = 0; i < PIECE; i++) {
    if (!inMask(i, j)) continue;
    const edge = !inMask(i - 1, j) || !inMask(i + 1, j) || !inMask(i, j - 1) || !inMask(i, j + 1);
    if (edge) blend(x + i, y + j, [255, 255, 255], 0.9);
    else blend(x + i, y + j, [10, 12, 24], 0.62);
  }
  return { background: 'data:image/png;base64,' + pngEncode(W, H, px).toString('base64'),
           slider: 'data:image/png;base64,' + pngEncode(PIECE, PIECE, piece).toString('base64') };
}
/* ---------- 轨迹校验：人机分界线 ---------- */
function checkTrack(track, submitX) {
  if (!Array.isArray(track) || track.length < 5) return { ok: false, reason: 'track_points' };
  const pts = track.slice(0, 400).map(p => ({ x: +p.x, y: +p.y, t: +p.t })).filter(p => isFinite(p.x) && isFinite(p.y) && isFinite(p.t));
  if (pts.length < 5) return { ok: false, reason: 'track_points' };
  const dur = pts[pts.length - 1].t - pts[0].t;
  if (dur < 300) return { ok: false, reason: 'track_fast', dur };
  if (dur > 60000) return { ok: false, reason: 'track_slow', dur };
  if (Math.abs(pts[pts.length - 1].x - submitX) > 10) return { ok: false, reason: 'track_final', dur };
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  if (Math.max(...xs) - Math.min(...xs) < submitX * 0.55) return { ok: false, reason: 'track_range', dur };
  const yMean = ys.reduce((a, b) => a + b, 0) / ys.length;
  const yStd = Math.sqrt(ys.reduce((a, b) => a + (b - yMean) ** 2, 0) / ys.length);
  const yRange = Math.max(...ys) - Math.min(...ys);
  if (yStd < 0.22 && yRange < 1.5) return { ok: false, reason: 'track_straight', dur }; // 纵向零抖动=机器
  const speeds = [];
  for (let i = 1; i < pts.length; i++) { const dt = pts[i].t - pts[i - 1].t; if (dt > 0) speeds.push(Math.abs(pts[i].x - pts[i - 1].x) / dt); }
  if (speeds.length >= 4) {
    const m = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    const cv = m > 0 ? Math.sqrt(speeds.reduce((a, b) => a + (b - m) ** 2, 0) / speeds.length) / m : 0;
    if (cv < 0.07 && yRange < 2.5) return { ok: false, reason: 'track_uniform', dur }; // 完美匀速=机器
  }
  return { ok: true, dur, points: pts.length };
}
/* ---------- ticket：绑定用途、5分钟、一次性 ---------- */
function issueTicket(purpose, ip) {
  const ticket = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO slide1278_tickets(ticket_hash,purpose,ip,expires_at,created_at) VALUES(?,?,?,?,?)')
    .run(sha(ticket), purpose, ip || '', Date.now() + 5 * 60000, Date.now());
  return ticket;
}
function consumeTicket(req, purpose) {
  const t = String((req.body && req.body.captcha_ticket) || req.headers['x-captcha-ticket'] || '');
  if (!t) return false;
  const row = db.prepare('SELECT * FROM slide1278_tickets WHERE ticket_hash=?').get(sha(t));
  if (!row) return false;
  db.prepare('DELETE FROM slide1278_tickets WHERE ticket_hash=?').run(sha(t)); // 用后即删，不可重放
  return row.purpose === purpose && row.expires_at > Date.now();
}
function legacyProofOk(req) { // 降级图形字符验证码的旧proof（无障碍/滑块故障兜底）
  try { const sec24 = require('../utils/sec24');
    const p = String((req.body && req.body.captcha_proof) || req.headers['x-captcha-proof'] || '');
    return sec24.captchaPassed(req.ip) || sec24.captchaProofValid(req.ip, p);
  } catch { return false; }
}
/* ---------- 兑换/邀请失败门禁：连错5次强制滑块 ---------- */
function redeemGate(req) {
  if (process.env.XC_CAPTCHA_GATE === 'off' || !req.userId) return null;
  const r = db.prepare('SELECT fails FROM slide1278_redeem_fails WHERE user_id=?').get(req.userId);
  if (!r || r.fails < 5) return null;
  if (consumeTicket(req, 'redeem') || legacyProofOk(req)) {
    db.prepare('UPDATE slide1278_redeem_fails SET fails=0 WHERE user_id=?').run(req.userId);
    return null;
  }
  return { msg: '兑换尝试失败较多，请先完成人机验证再试', code: 'NEED_CAPTCHA', need_captcha: true, captcha_purpose: 'redeem', rate_scope: 'account' };
}
function redeemNote(req, ok) {
  if (!req.userId) return;
  try {
    if (ok) db.prepare('DELETE FROM slide1278_redeem_fails WHERE user_id=?').run(req.userId);
    else db.prepare('INSERT INTO slide1278_redeem_fails(user_id,fails,updated_at) VALUES(?,1,?) ON CONFLICT(user_id) DO UPDATE SET fails=fails+1,updated_at=excluded.updated_at')
      .run(req.userId, Date.now());
  } catch {}
}
/* ---------- 路由 ---------- */
const genWin = new Map(); // ip -> [ts] 每分钟最多10次
const router = express.Router();
router.get('/captcha/slide/new', (req, res) => {
  const purpose = PURPOSES.includes(req.query.purpose) ? req.query.purpose : 'login';
  const now = Date.now();
  const arr = (genWin.get(req.ip) || []).filter(t => now - t < 60000);
  if (arr.length >= 10) return res.status(429).json({ msg: '验证请求太频繁，请1分钟后再试', code: 'RATE_LIMITED', retry_after: 60 });
  arr.push(now); genWin.set(req.ip, arr);
  if (genWin.size > 5000) genWin.clear();
  const x = rnd(90, W - PIECE - 14), y = rnd(14, H - PIECE - 14);
  const token = crypto.randomBytes(24).toString('hex');
  try {
    db.prepare('INSERT INTO slide1278_tokens(token_hash,x,y,purpose,ip,fails,expires_at,created_at) VALUES(?,?,?,?,?,0,?,?)')
      .run(sha(token), x, y, purpose, req.ip || '', now + 2 * 60000, now);
    db.prepare('DELETE FROM slide1278_tokens WHERE expires_at<?').run(now);
    const img = makeImages(x, y);
    // 只返回背景/滑块/token/y与尺寸，x绝不出现在任何字段
    res.json({ ok: true, token, y, width: W, height: H, piece: PIECE, background: img.background, slider: img.slider, expires_in: 120 });
  } catch (e) { res.status(500).json({ msg: '验证服务暂时不可用，可改用字符验证码', code: 'CAPTCHA_DOWN' }); }
});
router.post('/captcha/slide/verify', (req, res) => {
  const { token, x, track } = req.body || {};
  const row = token ? db.prepare('SELECT * FROM slide1278_tokens WHERE token_hash=?').get(sha(token)) : null;
  if (!row || row.expires_at <= Date.now()) { log(req.ip, row && row.purpose, false, 'token_expired', 0, 0);
    return res.status(400).json({ msg: '验证已过期，请刷新重试', code: 'CAPTCHA_EXPIRED' }); }
  const fail = (reason, msg) => {
    const fails = row.fails + 1;
    if (fails >= 5) db.prepare('DELETE FROM slide1278_tokens WHERE token_hash=?').run(row.token_hash);
    else db.prepare('UPDATE slide1278_tokens SET fails=? WHERE token_hash=?').run(fails, row.token_hash);
    log(req.ip, row.purpose, false, reason, 0, Array.isArray(track) ? track.length : 0);
    return res.status(400).json({ msg, code: 'CAPTCHA_FAIL', refresh: fails >= 5 });
  };
  const sx = Number(x);
  if (!isFinite(sx)) return fail('bad_x', '验证失败，请重试');
  const tr = checkTrack(track, sx);
  if (!tr.ok) return fail(tr.reason, '滑动轨迹异常，请像平时一样慢慢拖动滑块');
  if (Math.abs(sx - row.x) > TOL) return fail('pos', '位置不对，再试一次');
  db.prepare('DELETE FROM slide1278_tokens WHERE token_hash=?').run(row.token_hash); // 一次性
  const ticket = issueTicket(row.purpose, req.ip);
  log(req.ip, row.purpose, true, 'ok', tr.dur, tr.points);
  res.json({ ok: true, captcha_ticket: ticket, purpose: row.purpose, expires_in: 300, msg: '验证通过' });
});
module.exports = { router, consumeTicket, legacyProofOk, redeemGate, redeemNote, checkTrack, setting };
