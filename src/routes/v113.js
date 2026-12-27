/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.13.0) 后端新模块：人脸四姿态原图 / 设备·IP·定位上报 / 加速引擎配置 /
 * 保活推送配置 / 30 秒冷却 / 人脸报表。
 * 挂载（父级在 server.js 负责，本文件不改其他文件）：
 *   const v113 = require('./routes/v113');
 *   app.use('/api', v113.userRouter);          // /api/v113/*
 *   app.use('/admin/api', v113.adminRouter);   // /admin/api/v113/*（须挂主 admin 路由之前，自带鉴权）
 *   app.use('/api/auth/login', v113.cooldownMiddleware('login')); 等（见文件尾注释）
 * 约定（与现有代码一致）：
 *   - 响应 { code:0, msg:'ok', data }；错误 { code:<http>, msg }（同 perf121/face-admin）。
 *   - 用户鉴权 middleware/auth.auth（req.userId）；后台 adminAuth（req.admin），
 *     站长 isOwner 恒放行；权限名沿用 PERM_CATALOG（security/users/system/dashboard…），
 *     无任何 admin_permissions 记录 = 零权限（admin-auth 现行口径）。
 *   - 人脸高权限 = owner 或 security（同 face-admin：security 只读、改配置/删数据 owner 专属）；
 *     低权限（users）只能看状态、看不到图、拿不到定位明文。
 *   - 敏感字段加密复用 utils/crypt（AES-256-GCM，JWT_SECRET 派生）；审计双写
 *     v113_audit + utils/admin-log.writeLog（哈希链）。
 *   - 人脸原图存 <项目根>/data/face-photos/<user_id>/（data/ 不在 public/ 下、
 *     也不是 /uploads 静态目录，无任何静态直达路径；只能经后台鉴权+一次性凭证取图）。
 *     注意：这与 face.js 旧口径「原图绝不落盘」不同——v1.13.0 按站长明确要求保存四姿态原图，
 *     后台开关 save_face_photos 默认开（见 DEFAULT_CONFIG），关时只记元数据不落图。
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const crypt = require('../utils/crypt');

/* ================= 建表（模块加载即建，init 可重复调用） ================= */
const FACE_PHOTO_DIR = path.join(__dirname, '../../data/face-photos');
/* (v1.14.1) 人脸原图备份目录：上传自动同步一份，按用户隔离、鉴权访问、审计；
 * 用户自删/管理员删除时主目录+备份目录+向量同步删除，不留可查看副本。 */
const FACE_PHOTO_BACKUP_DIR = path.join(__dirname, '../../data/face-photos-backup');
function init() {
  db.exec(`
CREATE TABLE IF NOT EXISTS face_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  pose TEXT NOT NULL,
  file_path TEXT DEFAULT '',
  mime TEXT DEFAULT '',
  size INTEGER DEFAULT 0,
  quality REAL DEFAULT 0,
  stored INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER DEFAULT 0,
  UNIQUE(user_id, pose)
);
CREATE INDEX IF NOT EXISTS idx_face_photos_user ON face_photos(user_id);
CREATE TABLE IF NOT EXISTS device_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0,
  device_id_hash TEXT DEFAULT '',
  device_id_enc TEXT DEFAULT '',
  brand TEXT DEFAULT '', model TEXT DEFAULT '', os TEXT DEFAULT '', os_version TEXT DEFAULT '',
  app_version TEXT DEFAULT '', platform TEXT DEFAULT '', ua TEXT DEFAULT '',
  server_ip TEXT DEFAULT '', client_ip TEXT DEFAULT '', ip_match INTEGER DEFAULT 0,
  ip_region TEXT DEFAULT '未知',
  network_type TEXT DEFAULT '', carrier TEXT DEFAULT '',
  location_status TEXT DEFAULT 'unauthorized',
  location_enc TEXT DEFAULT '',
  payload_enc TEXT DEFAULT '',
  banned INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_reports_user ON device_reports(user_id, id);
CREATE INDEX IF NOT EXISTS idx_device_reports_hash ON device_reports(device_id_hash, id);
CREATE INDEX IF NOT EXISTS idx_device_reports_ip ON device_reports(server_ip, id);
CREATE INDEX IF NOT EXISTS idx_device_reports_t ON device_reports(created_at);
CREATE TABLE IF NOT EXISTS login_history_v113 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0, account TEXT DEFAULT '',
  ip TEXT DEFAULT '', client_ip TEXT DEFAULT '', ip_region TEXT DEFAULT '未知',
  device_id_hash TEXT DEFAULT '', ua TEXT DEFAULT '',
  result TEXT DEFAULT 'ok', reason TEXT DEFAULT '',
  location_status TEXT DEFAULT 'unauthorized', location_enc TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_hist_user ON login_history_v113(user_id, id);
CREATE INDEX IF NOT EXISTS idx_login_hist_t ON login_history_v113(created_at);
CREATE TABLE IF NOT EXISTS v113_config (
  key TEXT PRIMARY KEY, value TEXT DEFAULT '', updated_by INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS v113_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT DEFAULT 'admin', actor_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', target_type TEXT DEFAULT '', target_id TEXT DEFAULT '',
  detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_v113_audit_t ON v113_audit(created_at);
CREATE TABLE IF NOT EXISTS cooldown_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT DEFAULT '', granularity TEXT DEFAULT 'ip', key_hash TEXT DEFAULT '',
  key_hint TEXT DEFAULT '', hits INTEGER DEFAULT 0,
  cooldown_until INTEGER DEFAULT 0, duration_sec INTEGER DEFAULT 30,
  ip TEXT DEFAULT '', user_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cooldown_t ON cooldown_events(created_at);
CREATE TABLE IF NOT EXISTS face_verify_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0, purpose TEXT DEFAULT '',
  ok INTEGER DEFAULT 0, reason TEXT DEFAULT '',
  duration_ms INTEGER DEFAULT -1, score REAL DEFAULT -1,
  ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_face_verify_t ON face_verify_logs(created_at);
CREATE TABLE IF NOT EXISTS accel_config_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT DEFAULT 'accel', config TEXT DEFAULT '{}',
  gray_percent INTEGER DEFAULT 100, note TEXT DEFAULT '',
  changed_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS v113_device_bans (
  device_id_hash TEXT PRIMARY KEY, reason TEXT DEFAULT '',
  banned_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS v113_face_blacklist (
  user_id INTEGER PRIMARY KEY, reason TEXT DEFAULT '',
  banned_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS v113_accel_user_prefs (
  user_id INTEGER PRIMARY KEY, tier TEXT DEFAULT 'balanced',
  overrides TEXT DEFAULT '{}', updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS v113_keepalive_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0, vendor TEXT DEFAULT '', channel TEXT DEFAULT '',
  status TEXT DEFAULT '', push_received INTEGER DEFAULT -1,
  heartbeat_ok INTEGER DEFAULT -1, detail_enc TEXT DEFAULT '',
  ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_keepalive_t ON v113_keepalive_reports(created_at);
`);
  try { fs.mkdirSync(FACE_PHOTO_DIR, { recursive: true }); } catch {}
}
init();

/* ================= 通用小工具 ================= */
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) err(res, 500, '服务器内部错误：' + (e && e.message || e));
});
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const N = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function pageOf(req, defSize = 20, maxSize = 100) {
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const size = Math.min(maxSize, Math.max(1, Math.floor(Number(req.query.size) || defSize)));
  return { page, size, offset: (page - 1) * size };
}
function sendCsv(req, res, filename, header, rows, auditAction) {
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = '﻿' + header.join(',') + '\n' + rows.map(r => r.map(cell).join(',')).join('\n');
  audit(req, auditAction, 'export', filename, { rows: rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send(csv);
}
function audit(req, action, targetType, targetId, detail) {
  const isAdmin = !!(req && req.admin);
  const actorId = isAdmin ? req.admin.id : (req && req.userId) || 0;
  try {
    db.prepare('INSERT INTO v113_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(isAdmin ? 'admin' : 'user', actorId, S(action, 60), S(targetType, 40), S(targetId, 80),
        JSON.stringify(detail || {}).slice(0, 2000), (req && req.ip) || '', Date.now());
  } catch {}
  if (isAdmin) { try { writeLog(actorId, 'v113_' + action, targetType || '', Number(targetId) || 0, detail || {}, req.ip); } catch {} }
}
/* 可选鉴权：带合法用户令牌则记 userId，没有/不合法按游客（注册前上报用），不拦截 */
function optionalAuth(req, res, next) {
  req.userId = 0;
  try {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) {
      const p = jwt.verify(h.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
      if ((!p.aud || p.aud === 'xiaochat-user') && p.uid) {
        const u = db.prepare('SELECT id, status FROM users WHERE id=?').get(p.uid);
        if (u && u.status === 'active') req.userId = u.id;
      }
    }
  } catch {}
  next();
}
/* 后台权限：站长恒放行；其余须命中任一权限名（PERM_CATALOG 现有名字） */
function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return err(res, 403, permDeniedMsg(perms[0]), { perm: perms[0] });
  };
}
function ownerOnly(req, res) {
  if (!isOwner(req.admin)) { err(res, 403, '权限不足：本操作仅超级站长可做，请找站长处理。'); return false; }
  return true;
}
async function confirmAdminPw(req, res) {
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.admin.id);
  const good = u && await require('../utils/crypto1279').verifyPassword(String((req.body || {}).admin_password || ''), u.password_hash);
  if (!good) { res.status(400).json({ code: 'BAD_PW', msg: '管理员密码确认失败' }); return false; }
  return true;
}
const canSeeSensitive = req => isOwner(req.admin) || hasPerm(req.admin, 'security');

/* ================= 配置（v113_config，默认值在代码里） ================= */
const DEFAULT_CONFIG = {
  // 站长明确要求保存四姿态原图 => 默认开；后台可关，关时只记元数据不落图
  save_face_photos: 1,
  face_photo_max_kb: 1536,
  cooldown: { enabled: 1, durationSec: 30, windowSec: 60, maxHits: 5, granularity: 'user',
    scopes: { login: { maxHits: 6 }, register: { maxHits: 5 }, face: { maxHits: 8 },
              captcha: { maxHits: 10, countAll: 1 }, reset: { maxHits: 5 } } },
  face_profile2: { face_threshold: '0.55', face_strong_threshold: '0.45', face_vote_ratio: '0.5',
    face_liveness_level: 'strict', face_retry_max: '20', face_lock_minutes: '5' },
};
function getConfig(key, dflt) {
  try {
    const r = db.prepare('SELECT value FROM v113_config WHERE key=?').get(key);
    if (r && r.value !== '') { try { return JSON.parse(r.value); } catch { return r.value; } }
  } catch {}
  return dflt !== undefined ? dflt : DEFAULT_CONFIG[key];
}
function setConfig(key, value, adminId) {
  db.prepare('INSERT INTO v113_config(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at')
    .run(key, JSON.stringify(value), adminId || 0, Date.now());
}
const saveFacePhotosOn = () => Number(getConfig('save_face_photos', 1)) !== 0;

/* ================= 1) 人脸四姿态原图（用户端） ================= */
const POSES = ['front', 'up', 'left', 'right'];
function parseImage(dataUrl, maxKb) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: '图片格式不支持（仅 JPEG/PNG/WebP 的 dataUrl）' };
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) return { error: '图片为空' };
  if (buf.length > maxKb * 1024) return { error: '单张图片超过 ' + maxKb + 'KB 上限' };
  // 魔数校验，防把任意文件伪装成图片落盘
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp = buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) return { error: '图片内容校验失败（魔数不匹配）' };
  const ext = isJpeg ? 'jpg' : isPng ? 'png' : 'webp';
  return { buf, ext, mime: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) };
}
function userPhotoDir(uid) { return path.join(FACE_PHOTO_DIR, String(Math.floor(Number(uid)))); }
function userBackupDir(uid) { return path.join(FACE_PHOTO_BACKUP_DIR, String(Math.floor(Number(uid)))); }
function safeBackupPath(row) {
  const dir = userBackupDir(row.user_id);
  const p = path.resolve(dir, path.basename(String(row.file_path || '')));
  return p.startsWith(dir + path.sep) ? p : null;
}
function backupExists(row) { const p = row && row.file_path ? safeBackupPath(row) : null; return !!(p && fs.existsSync(p)); }
function writeBackup(uid, fileName, buf) {
  const dir = userBackupDir(uid);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, path.basename(fileName)), buf, { mode: 0o600 });
}

/* (v1.14.2) 人脸照片主备自动核对：每2分钟扫四姿态主图，备份缺失/大小不一致
   自动补同步（主图→备份）；只同步已录入照片，不做静默摄像头拍照。
   删除口径不变：删主图/自删时主备同步删，核对不会复活已删照片
   （以 face_photos 表为准，表里没有的不补）。 */
let lastFaceSyncAt = 0, lastFaceSyncResult = null;
function syncFaceBackup(uid) {
  const rows = uid
    ? db.prepare('SELECT * FROM face_photos WHERE user_id=? AND stored=1').all(uid)
    : db.prepare('SELECT * FROM face_photos WHERE stored=1').all();
  let synced = 0, checked = 0, missingMain = 0;
  for (const row of rows) {
    checked++;
    const p = safePhotoPath(row);
    if (!p || !fs.existsSync(p)) { missingMain++; continue; }
    const bp = safeBackupPath(row);
    let need = !bp || !fs.existsSync(bp);
    if (!need) {
      try { need = fs.statSync(bp).size !== fs.statSync(p).size; } catch { need = true; }
    }
    if (need) { writeBackup(row.user_id, row.file_path, fs.readFileSync(p)); synced++; }
  }
  lastFaceSyncAt = Date.now();
  lastFaceSyncResult = { checked, synced, missing_main: missingMain, at: lastFaceSyncAt };
  return lastFaceSyncResult;
}
function faceSyncStatus(uid) {
  const rows = db.prepare('SELECT * FROM face_photos WHERE user_id=? ORDER BY pose').all(uid);
  const poses = ['front', 'up', 'left', 'right'];
  const byPose = {};
  for (const pose of poses) {
    const r = rows.find(x => x.pose === pose);
    byPose[pose] = r ? {
      main: !!(r.stored && safePhotoPath(r) && fs.existsSync(safePhotoPath(r))),
      backup: backupExists(r), stored: !!r.stored, updated_at: r.updated_at,
    } : { main: false, backup: false, stored: false };
  }
  return { poses: byPose,
    main_count: poses.filter(p => byPose[p].main).length,
    backup_count: poses.filter(p => byPose[p].backup).length,
    last_sync_at: lastFaceSyncAt, last_sync: lastFaceSyncResult };
}
const faceSyncTimer = setInterval(() => { try { syncFaceBackup(); } catch {} }, 120000);
if (faceSyncTimer.unref) faceSyncTimer.unref();
setTimeout(() => { try { syncFaceBackup(); } catch {} }, 15000).unref?.();

function removeUserDir(base, uid) {
  try {
    const dir = path.join(base, String(Math.floor(Number(uid))));
    if (path.resolve(dir).startsWith(path.resolve(base) + path.sep)) {
      fs.rmSync(dir, { recursive: true, force: true });
      return !fs.existsSync(dir);
    }
  } catch {}
  return false;
}
function safePhotoPath(row) {
  // file_path 只存相对名；拼回时强制落在该用户隔离目录内，防穿越
  const dir = userPhotoDir(row.user_id);
  const p = path.resolve(dir, path.basename(String(row.file_path || '')));
  return p.startsWith(dir + path.sep) ? p : null;
}
function deletePhotoRow(row) {
  if (row && row.file_path) {
    const p = safePhotoPath(row); if (p) { try { fs.unlinkSync(p); } catch {} }
    const bp = safeBackupPath(row); if (bp) { try { fs.unlinkSync(bp); } catch {} } // 备份同步删，不留副本
  }
  if (row) db.prepare('DELETE FROM face_photos WHERE id=?').run(row.id);
}
/* 同步删人脸向量：与 face.js /template/delete、face-admin clear-template 同口径 */
function deleteFaceTemplate(uid) {
  try { db.prepare('DELETE FROM user_face_template WHERE user_id=?').run(uid); } catch {}
  try {
    db.prepare('INSERT INTO face_pay_settings(user_id, enabled, updated_at) VALUES (?,0,?) ON CONFLICT(user_id) DO UPDATE SET enabled=0, updated_at=excluded.updated_at')
      .run(uid, Date.now());
  } catch {}
  try { db.prepare('UPDATE users SET face_unlock_required=0, face_unlock_frozen_until=0 WHERE id=?').run(uid); } catch {}
}
/* (v1.14.1) 用户自删人脸全部数据：四姿态原图文件+用户目录、face_photos 行、
 * 特征向量+标签集（同在 user_face_template.template_enc）、扫脸支付开关、
 * 未用票据/挑战一并作废，删后人脸登录/扫脸支付立即失效。 */
function purgeFaceData(uid) {
  const rows = db.prepare('SELECT * FROM face_photos WHERE user_id=?').all(uid);
  rows.forEach(deletePhotoRow);
  const dirRemoved = removeUserDir(FACE_PHOTO_DIR, uid);
  const backupDirRemoved = removeUserDir(FACE_PHOTO_BACKUP_DIR, uid);
  const hadTemplate = (() => { try { return !!db.prepare("SELECT user_id FROM user_face_template WHERE user_id=? AND template_enc<>''").get(uid); } catch { return false; } })();
  deleteFaceTemplate(uid);
  for (const t of ['face_tickets', 'face_challenges']) {
    try { db.prepare('DELETE FROM ' + t + ' WHERE user_id=?').run(uid); } catch {}
  }
  try { db.prepare('UPDATE users SET face_consent_at=0 WHERE id=?').run(uid); } catch {}
  return { photos_deleted: rows.length, dir_removed: dirRemoved, backup_dir_removed: backupDirRemoved, template_deleted: hadTemplate };
}
function lastFaceSelfDelete(uid) {
  try {
    const r = db.prepare("SELECT created_at FROM v113_audit WHERE actor_type='user' AND actor_id=? AND action='face_self_delete_all' ORDER BY id DESC LIMIT 1").get(uid);
    return r ? r.created_at : 0;
  } catch { return 0; }
}
function photoStatus(uid) {
  const rows = db.prepare('SELECT pose, quality, size, stored, created_at, updated_at FROM face_photos WHERE user_id=?').all(uid);
  const byPose = {};
  for (const p of POSES) byPose[p] = null;
  for (const r of rows) byPose[r.pose] = { quality: r.quality, size: r.size, stored: !!r.stored, created_at: r.created_at, updated_at: r.updated_at };
  let hasTemplate = false;
  try { hasTemplate = !!db.prepare("SELECT user_id FROM user_face_template WHERE user_id=? AND template_enc<>''").get(uid); } catch {}
  let hasPayPw = false;
  try { const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(uid); hasPayPw = !!(w && w.pay_password); } catch {}
  const lastDel = lastFaceSelfDelete(uid);
  return { poses: byPose, complete: POSES.every(p => byPose[p]), has_template: hasTemplate, save_enabled: saveFacePhotosOn(),
    has_pay_password: hasPayPw, photo_count: rows.length,
    backup_count: db.prepare('SELECT * FROM face_photos WHERE user_id=? AND stored=1').all(uid).filter(backupExists).length,
    self_deleted_at: (!hasTemplate && !rows.length) ? lastDel : 0 };
}

const userRouter = express.Router();

userRouter.post('/v113/face/photos', auth, ah(async (req, res) => {
  const photos = (req.body || {}).photos;
  if (!Array.isArray(photos) || !photos.length || photos.length > 4) return err(res, 400, 'photos 需为 1–4 张的数组');
  const maxKb = Math.floor(N(getConfig('face_photo_max_kb', 1536), 64, 8192, 1536));
  const saveOn = saveFacePhotosOn();
  const seen = new Set(); const saved = [];
  for (const item of photos) {
    const pose = S(item && item.pose, 10);
    if (!POSES.includes(pose)) return err(res, 400, 'pose 只能是 front/up/left/right');
    if (seen.has(pose)) return err(res, 400, '同一姿态重复提交：' + pose);
    seen.add(pose);
    const img = parseImage(item.dataUrl || item.image, maxKb);
    if (img.error) return err(res, 400, pose + '：' + img.error);
    const quality = N(typeof item.quality === 'object' && item.quality ? (item.quality.sharpness > 100 ? 80 : item.quality.sharpness) : item.quality, 0, 100, 0);
    const old = db.prepare('SELECT * FROM face_photos WHERE user_id=? AND pose=?').get(req.userId, pose);
    let fileName = '', stored = 0;
    if (saveOn) {
      const dir = userPhotoDir(req.userId);
      fs.mkdirSync(dir, { recursive: true });
      fileName = pose + '-' + crypto.randomBytes(16).toString('hex') + '.' + img.ext; // 随机名，不可猜
      fs.writeFileSync(path.join(dir, fileName), img.buf, { mode: 0o600 });
      writeBackup(req.userId, fileName, img.buf); // 自动同步备份目录
      stored = 1;
    }
    if (old && old.file_path) { const p = safePhotoPath(old); if (p) { try { fs.unlinkSync(p); } catch {} }
      const bp = safeBackupPath(old); if (bp) { try { fs.unlinkSync(bp); } catch {} } }
    const now = Date.now();
    db.prepare(`INSERT INTO face_photos(user_id, pose, file_path, mime, size, quality, stored, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id, pose) DO UPDATE SET
      file_path=excluded.file_path, mime=excluded.mime, size=excluded.size,
      quality=excluded.quality, stored=excluded.stored, updated_at=excluded.updated_at`)
      .run(req.userId, pose, fileName, img.mime, img.buf.length, quality, stored, now, now);
    saved.push({ pose, quality, size: img.buf.length, stored: !!stored });
  }
  audit(req, 'face_photos_save', 'user', req.userId, { poses: saved.map(s => s.pose), stored: saveOn });
  ok(res, { saved, status: photoStatus(req.userId) });
}));
userRouter.get('/v113/face/photos/status', auth, (req, res) => ok(res, photoStatus(req.userId)));
userRouter.delete('/v113/face/photos/:pose', auth, (req, res) => {
  const pose = S(req.params.pose, 10);
  if (!POSES.includes(pose)) return err(res, 400, 'pose 只能是 front/up/left/right');
  const row = db.prepare('SELECT * FROM face_photos WHERE user_id=? AND pose=?').get(req.userId, pose);
  if (row) deletePhotoRow(row);
  audit(req, 'face_photo_self_delete', 'user', req.userId, { pose });
  ok(res, { deleted: !!row, status: photoStatus(req.userId) });
});
userRouter.delete('/v113/face/photos', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM face_photos WHERE user_id=?').all(req.userId);
  rows.forEach(deletePhotoRow);
  removeUserDir(FACE_PHOTO_DIR, req.userId); removeUserDir(FACE_PHOTO_BACKUP_DIR, req.userId);
  // 自删全部原图默认同步删向量模板（body.deleteTemplate===false 时只删图）
  const delTpl = !req.body || req.body.deleteTemplate !== false;
  if (delTpl) deleteFaceTemplate(req.userId);
  audit(req, 'face_photos_self_clear', 'user', req.userId, { count: rows.length, template_deleted: delTpl });
  ok(res, { deleted: rows.length, template_deleted: delTpl, status: photoStatus(req.userId) });
});
/* (v1.14.1) 统一自删：原图+向量+标签集一次删净。验支付密码（已设置时）或登录密码，
 * 防他人拿机误删/盗删；只能删自己的（uid 只取令牌，body 里的 user_id 一律忽略）。 */
function verifySelfDeletePw(req) {
  const b = req.body || {};
  const payPw = String(b.pay_password || b.payPassword || '');
  const loginPw = String(b.password || b.login_password || '');
  let hasPayPw = false;
  try { const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId); hasPayPw = !!(w && w.pay_password); } catch {}
  if (hasPayPw && payPw) {
    const r = require('./wallet').checkPayPw(req.userId, payPw);
    return r.ok ? { ok: true, via: 'pay_password' } : { ok: false, status: 400, msg: r.msg || '支付密码不正确', code: r.code };
  }
  if (loginPw) {
    const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.userId);
    if (u && require('../utils/crypto1279').verifyPasswordSync(loginPw, u.password_hash)) return { ok: true, via: 'login_password' };
    return { ok: false, status: 400, msg: '登录密码不正确', code: 'PASSWORD_WRONG' };
  }
  return { ok: false, status: 400, code: hasPayPw ? 'PAY_PASSWORD_REQUIRED' : 'PASSWORD_REQUIRED',
    msg: hasPayPw ? '删除人脸信息需先验证支付密码' : '删除人脸信息需先验证登录密码' };
}
function selfDeleteAll(req, res) {
  const v = verifySelfDeletePw(req);
  if (!v.ok) {
    audit(req, 'face_self_delete_all_fail', 'user', req.userId, { code: v.code || '' });
    return err(res, v.status || 400, v.msg);
  }
  const r = purgeFaceData(req.userId);
  audit(req, 'face_self_delete_all', 'user', req.userId, { ...r, via: v.via });
  try { db.prepare('INSERT INTO face_operation_log(user_id, op_type, result, ip, user_agent, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, 'self_delete_all', 'ok', req.ip || '', String(req.headers['user-agent'] || '').slice(0, 300), Date.now()); } catch {}
  ok(res, { ...r, deleted: true, note: '人脸照片与特征已全部删除，扫脸登录/扫脸支付已失效，需重新录入才能再用',
    status: photoStatus(req.userId) });
}
userRouter.post('/v113/face/delete-all', auth, selfDeleteAll);
/* 前端旧兜底路径此前服务端不存在（点删除可能直接失败），一并补齐同口径 */
userRouter.post('/v113/face/photos/delete', auth, selfDeleteAll);

/* ================= 2) 设备 / IP / 定位上报（用户端，注册前也可） ================= */
function sanitizeReport(b) {
  b = (b && typeof b === 'object') ? b : {};
  const d = (b.device && typeof b.device === 'object') ? b.device : {};
  const net = (b.network && typeof b.network === 'object') ? b.network : {};
  const loc = (b.location && typeof b.location === 'object') ? b.location : null;
  const pick = (obj, keys) => { const o = {}; for (const k of keys) if (obj[k] !== undefined) o[k] = typeof obj[k] === 'number' ? obj[k] : S(obj[k], 200); return o; };
  const deviceId = S(b.deviceId || b.device_id || d.id || d.deviceId || '', 200);
  let location = null, locationStatus = 'unauthorized';
  if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))) {
    location = { lat: N(loc.lat, -90, 90, 0), lng: N(loc.lng, -180, 180, 0),
      accuracy: N(loc.accuracy, 0, 100000, -1), address: S(loc.address, 300), at: N(loc.at, 0, 9e15, Date.now()) };
    locationStatus = 'granted';
  } else if (S(b.locationStatus || (loc && loc.status), 20) === 'denied') locationStatus = 'denied';
  else if (S(b.locationStatus, 20) === 'granted') locationStatus = 'granted_no_fix';
  return {
    deviceId,
    brand: S(b.brand || d.brand, 60), model: S(b.model || d.model, 80),
    os: S(b.os || d.os, 40), osVersion: S(b.osVersion || d.osVersion, 40),
    appVersion: S(b.appVersion || b.version, 30),
    platform: S(b.platform || d.platform, 30),
    clientIp: S(b.clientIp || b.client_ip, 60),
    networkType: S(b.networkType || net.type, 30), carrier: S(b.carrier || net.carrier, 60),
    location, locationStatus,
    extra: { // 全量字段留档（加密存 payload_enc）：屏幕/内存/存储/电池/时区/语言/厂商等
      device: pick({ ...d, ...b }, ['manufacturer', 'sdkInt', 'cpu', 'ramMb', 'storageFreeMb', 'screenW', 'screenH', 'density', 'battery', 'charging', 'timezone', 'language', 'vendor', 'isEmulator', 'isRooted']),
      network: pick(net, ['type', 'carrier', 'wifiSsid', 'signalDbm', 'downlinkMbps']),
      keepalive: pick((b.keepalive && typeof b.keepalive === 'object') ? b.keepalive : {}, ['vendor', 'channel', 'voip', 'heartbeatOk']),
    },
  };
}
function recordDeviceReport(req, uid, rawBody) {
  const r = sanitizeReport(rawBody);
  const serverIp = S(req.ip || '', 60); // req.ip 已由 utils/realip 中间件解析为真实客户端 IP
  const deviceHash = r.deviceId ? sha256('v113-device:' + r.deviceId) : '';
  const banned = deviceHash && db.prepare('SELECT device_id_hash FROM v113_device_bans WHERE device_id_hash=?').get(deviceHash) ? 1 : 0;
  const info = db.prepare(`INSERT INTO device_reports(user_id, device_id_hash, device_id_enc, brand, model, os, os_version,
      app_version, platform, ua, server_ip, client_ip, ip_match, ip_region, network_type, carrier,
      location_status, location_enc, payload_enc, banned, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    uid || 0, deviceHash, r.deviceId ? crypt.encrypt(r.deviceId) : '',
    r.brand, r.model, r.os, r.osVersion, r.appVersion, r.platform,
    S(req.headers['user-agent'], 300), serverIp, r.clientIp,
    r.clientIp && serverIp && r.clientIp === serverIp ? 1 : 0,
    '未知', // 无 GeoIP 库，归属地如实标未知，不编造
    r.networkType, r.carrier, r.locationStatus,
    r.location ? crypt.encrypt(JSON.stringify(r.location)) : '',
    crypt.encrypt(JSON.stringify({ ...r, deviceId: undefined, location: undefined })),
    banned, Date.now());
  return { id: Number(info.lastInsertRowid), banned: !!banned, server_ip: serverIp, ip_region: '未知', location_status: r.locationStatus };
}
const __devHits113 = new Map();
userRouter.post('/v113/device/report', optionalAuth, (req, res) => {
  const k = req.userId || req.ip; const now0 = Date.now();
  const arr = (__devHits113.get(k) || []).filter(x => now0 - x < 60000);
  if (arr.length >= 20) return err(res, 429, '设备上报过于频繁');
  arr.push(now0); __devHits113.set(k, arr);
  const out = recordDeviceReport(req, req.userId, req.body || {});
  /* (v1.14.2) 打开App/登录上报时触发一次人脸主备核对补同步 */
  if (req.userId) { try { syncFaceBackup(req.userId); } catch {} }
  if (out.banned) return err(res, 403, '该设备已被拉黑，如有疑问请联系管理员', { device_banned: true, report_id: out.id });
  ok(res, out);
});
/* 登录历史落库（供父级在登录成功/失败处调用；后台列表同时合并旧 login_logs） */
function recordLoginHistory(req, { userId = 0, account = '', result = 'ok', reason = '', body = {} } = {}) {
  try {
    const r = sanitizeReport(body);
    db.prepare(`INSERT INTO login_history_v113(user_id, account, ip, client_ip, ip_region, device_id_hash, ua, result, reason, location_status, location_enc, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(userId, S(account, 60), S(req.ip, 60), r.clientIp, '未知',
      r.deviceId ? sha256('v113-device:' + r.deviceId) : '', S(req.headers['user-agent'], 300),
      S(result, 20), S(reason, 120), r.locationStatus,
      r.location ? crypt.encrypt(JSON.stringify(r.location)) : '', Date.now());
  } catch {}
}
/* 人脸验证耗时/结果落库（供父级在 face verify/login/pay 处调用，报表聚合此表） */
function recordFaceVerify(req, { userId = 0, purpose = '', ok: passed = false, reason = '', durationMs = -1, score = -1 } = {}) {
  try {
    db.prepare('INSERT INTO face_verify_logs(user_id, purpose, ok, reason, duration_ms, score, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(userId, S(purpose, 30), passed ? 1 : 0, S(reason, 60),
        Math.round(N(durationMs, -1, 600000, -1)), N(score, -1, 10, -1), S(req && req.ip, 60), Date.now());
  } catch {}
}

/* ================= 3) 加速引擎：十大类开关 + 四档组合 ================= */
/* 开关定义与前端共用：GET /api/v113/accel/config 与后台 GET 均返回本定义。
   risk: low/medium/high；threshold 为该开关的数值阈值定义（可空）。 */
const ACCEL_CATALOG = [
  { category: 'startup', name: '启动加速', switches: [
    { key: 'startup_prefetch', name: '启动预取', desc: '启动时并行预取会话/未读', default: 1, risk: 'low' },
    { key: 'startup_lazy_modules', name: '二级页懒加载', desc: '非首屏模块延迟加载', default: 1, risk: 'low' },
    { key: 'startup_splash_cache', name: '闪屏缓存', desc: '缓存首屏骨架秒开', default: 1, risk: 'low' } ] },
  { category: 'cache', name: '本地缓存', switches: [
    { key: 'cache_messages', name: '消息本地缓存', desc: '会话消息落本地库', default: 1, risk: 'low', threshold: { key: 'cache_messages_max', name: '每会话缓存条数', default: 500, min: 50, max: 5000 } },
    { key: 'cache_media', name: '媒体缓存', desc: '图片/视频本地缓存', default: 1, risk: 'medium', threshold: { key: 'cache_media_max_mb', name: '媒体缓存上限MB', default: 512, min: 64, max: 4096 } },
    { key: 'cache_api', name: '接口响应缓存', desc: '列表接口本地缓存切页不等云端', default: 1, risk: 'medium', threshold: { key: 'cache_api_ttl_sec', name: '接口缓存秒数', default: 60, min: 5, max: 3600 } } ] },
  { category: 'network', name: '网络优化', switches: [
    { key: 'net_prefetch', name: '内容预取', desc: '空闲时预取下一页', default: 1, risk: 'medium' },
    { key: 'net_compress', name: '传输压缩', desc: '请求/响应 gzip', default: 1, risk: 'low' },
    { key: 'net_save_data', name: '省流量模式', desc: '图片降档、视频不自动加载', default: 0, risk: 'low' },
    { key: 'net_retry', name: '弱网自动重试', desc: '失败请求退避重试', default: 1, risk: 'medium', threshold: { key: 'net_retry_max', name: '最大重试次数', default: 3, min: 0, max: 10 } } ] },
  { category: 'render', name: '渲染流畅', switches: [
    { key: 'render_virtual_list', name: '虚拟列表', desc: '长列表只渲染可视区', default: 1, risk: 'low' },
    { key: 'render_smooth_anim', name: '流畅动画', desc: '动画帧率优化', default: 0, risk: 'medium' },
    { key: 'render_image_decode', name: '图片异步解码', desc: '解码不阻塞主线程', default: 1, risk: 'low' } ] },
  { category: 'media', name: '媒体加速', switches: [
    { key: 'media_thumb_first', name: '缩略图优先', desc: '先显缩略图再换原图', default: 1, risk: 'low' },
    { key: 'media_video_preload', name: '视频预加载', desc: '可见视频预缓冲（耗流量）', default: 0, risk: 'high' },
    { key: 'media_upload_compress', name: '上传前压缩', desc: '图片上传前本地压缩', default: 1, risk: 'medium', threshold: { key: 'media_upload_max_kb', name: '压缩目标KB', default: 800, min: 100, max: 5120 } } ] },
  { category: 'sync', name: '同步策略', switches: [
    { key: 'sync_incremental', name: '增量同步', desc: '只拉变化数据', default: 1, risk: 'low' },
    { key: 'sync_background', name: '后台静默同步', desc: '退后台后静默同步', default: 1, risk: 'medium' },
    { key: 'sync_batch', name: '批量上报', desc: '已读/状态合并上报', default: 1, risk: 'low', threshold: { key: 'sync_batch_sec', name: '合并窗口秒数', default: 5, min: 1, max: 60 } } ] },
  { category: 'storage', name: '存储清理', switches: [
    { key: 'storage_auto_clean', name: '自动清理缓存', desc: '超上限自动清旧缓存', default: 1, risk: 'medium' },
    { key: 'storage_dedup', name: '文件去重', desc: '相同文件只存一份', default: 1, risk: 'low' } ] },
  { category: 'battery', name: '功耗控制', switches: [
    { key: 'battery_heartbeat_adaptive', name: '心跳自适应', desc: '弱网/息屏拉长心跳', default: 1, risk: 'medium', threshold: { key: 'battery_heartbeat_sec', name: '息屏心跳秒数', default: 180, min: 30, max: 900 } },
    { key: 'battery_wakelock_guard', name: '唤醒锁守护', desc: '限制后台唤醒时长', default: 1, risk: 'medium' } ] },
  { category: 'push', name: '推送保活', switches: [
    { key: 'push_vendor_channel', name: '厂商推送通道', desc: '优先走厂商推送', default: 1, risk: 'medium' },
    { key: 'push_voip_wakeup', name: '来电唤醒', desc: '息屏来电全屏唤醒', default: 1, risk: 'high' } ] },
  { category: 'experiment', name: '实验功能', switches: [
    { key: 'exp_new_engine', name: '新加速引擎', desc: '灰度中的新引擎', default: 0, risk: 'high' },
    { key: 'exp_perf_report', name: '性能采样上报', desc: '上报延迟/缓存命中采样', default: 1, risk: 'low' } ] },
];
const ACCEL_KEYS = ACCEL_CATALOG.flatMap(c => c.switches.map(s => s.key));
const ACCEL_DEFAULTS = Object.fromEntries(ACCEL_CATALOG.flatMap(c => c.switches.map(s => [s.key, s.default])));
const ACCEL_TIERS = {
  eco:      { name: '稳定省电', switches: { net_prefetch: 0, net_save_data: 1, media_video_preload: 0, sync_background: 0, render_smooth_anim: 0, exp_new_engine: 0 } },
  balanced: { name: '均衡', switches: {} },
  smooth: { name: '流畅优先', switches: { net_prefetch: 1, net_save_data: 0, render_smooth_anim: 1, media_video_preload: 0, sync_background: 1 } },
  performance:  { name: '性能激进', switches: { net_prefetch: 1, net_save_data: 0, render_smooth_anim: 1, media_video_preload: 1, sync_background: 1, exp_new_engine: 1 } },
};
function accelConfig() {
  const saved = getConfig('accel', null) || {};
  const tiers = {};
  for (const [k, v] of Object.entries(ACCEL_TIERS)) {
    tiers[k] = { name: (saved.tiers && saved.tiers[k] && saved.tiers[k].name) || v.name,
      switches: { ...v.switches, ...((saved.tiers && saved.tiers[k] && saved.tiers[k].switches) || {}) } };
  }
  return {
    enabled: saved.enabled === undefined ? 1 : (saved.enabled ? 1 : 0),
    gray_percent: Math.floor(N(saved.gray_percent, 0, 100, 100)),
    default_tier: ACCEL_TIERS[saved.default_tier] ? saved.default_tier : 'balanced',
    allow_user_override: saved.allow_user_override === undefined ? 1 : (saved.allow_user_override ? 1 : 0),
    switches: { ...ACCEL_DEFAULTS, ...(saved.switches || {}) },
    thresholds: { ...(saved.thresholds || {}) },
    tiers,
    alert_thresholds: { latency_p95_ms: 800, startup_avg_ms: 3000, cache_hit_rate_min: 0.5, error_rate_max: 0.05, ...(saved.alert_thresholds || {}) },
  };
}
function inGray(uid, ip, percent) {
  if (percent >= 100) return true;
  if (percent <= 0) return false;
  const h = parseInt(sha256('v113-gray:' + (uid || ip || '')).slice(0, 8), 16) % 100;
  return h < percent;
}
userRouter.get('/v113/accel/config', optionalAuth, (req, res) => {
  const cfg = accelConfig();
  let tier = cfg.default_tier, overrides = {};
  if (req.userId) {
    const pref = db.prepare('SELECT * FROM v113_accel_user_prefs WHERE user_id=?').get(req.userId);
    if (pref) { if (ACCEL_TIERS[pref.tier]) tier = pref.tier; try { overrides = JSON.parse(pref.overrides || '{}'); } catch {} }
  }
  const gray = inGray(req.userId, req.ip, cfg.gray_percent);
  const effective = { ...cfg.switches, ...(cfg.tiers[tier] ? cfg.tiers[tier].switches : {}) };
  if (cfg.allow_user_override) for (const k of ACCEL_KEYS) if (overrides[k] !== undefined) effective[k] = overrides[k] ? 1 : 0;
  if (!cfg.enabled || !gray) for (const k of ACCEL_KEYS) effective[k] = ACCEL_DEFAULTS[k]; // 未灰度/总关：回落出厂默认
  ok(res, { enabled: cfg.enabled, gray, gray_percent: cfg.gray_percent, tier,
    tiers: Object.fromEntries(Object.entries(cfg.tiers).map(([k, v]) => [k, { name: v.name, switches: v.switches }])),
    switches: effective, thresholds: cfg.thresholds, catalog: ACCEL_CATALOG });
});
userRouter.post('/v113/accel/tier', auth, (req, res) => {
  const tier = S((req.body || {}).tier, 20);
  if (!ACCEL_TIERS[tier]) return err(res, 400, '档位只能是 eco/balanced/smooth/performance');
  const cfg = accelConfig();
  const overrides = {};
  if (cfg.allow_user_override && req.body.overrides && typeof req.body.overrides === 'object') {
    for (const k of ACCEL_KEYS) if (req.body.overrides[k] !== undefined) overrides[k] = req.body.overrides[k] ? 1 : 0;
  }
  db.prepare('INSERT INTO v113_accel_user_prefs(user_id, tier, overrides, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier, overrides=excluded.overrides, updated_at=excluded.updated_at')
    .run(req.userId, tier, JSON.stringify(overrides), Date.now());
  ok(res, { tier, overrides });
});

/* ================= 4) 保活推送（用户上报） ================= */
userRouter.post('/v113/keepalive/report', auth, (req, res) => {
  const b = req.body || {};
  db.prepare(`INSERT INTO v113_keepalive_reports(user_id, vendor, channel, status, push_received, heartbeat_ok, detail_enc, ip, created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(req.userId, S(b.vendor, 30), S(b.channel, 30), S(b.status, 30),
    b.pushReceived === undefined ? -1 : (b.pushReceived ? 1 : 0),
    b.heartbeatOk === undefined ? -1 : (b.heartbeatOk ? 1 : 0),
    crypt.encrypt(JSON.stringify(b).slice(0, 4000)), S(req.ip, 60), Date.now());
  ok(res, { saved: true });
});

/* ================= 5) 30 秒冷却中间件 =================
 * 用法（父级挂到现有路由前，不改现有登录限流逻辑）：
 *   app.use('/api/auth/login', v113.cooldownMiddleware('login'));
 *   app.use('/api/auth/register', v113.cooldownMiddleware('register'));
 *   app.use('/api/face/login', v113.cooldownMiddleware('face'));
 *   app.use('/api/account/email/send-code', v113.cooldownMiddleware('captcha'));
 *   app.use('/api/account/email/reset', v113.cooldownMiddleware('reset'));
 * 触发口径（默认）：同粒度（ip|device|user，后台可配）60 秒窗口内失败响应
 * （HTTP>=400）达阈值（login/register/reset=5、face=8；captcha 按请求数 10）
 * => 冷却 30 秒（后台可配时长/开关）。正常成功请求不计数，不影响现有
 * 登录锁定（5 次失败锁 10 分钟）与 server.js 的 tierLimit/rateLimit 测试口径。
 * 服务端计时：冷却截止时间存服务端内存 + cooldown_events 落表审计。 */
const cooldownState = new Map(); // key -> { hits:[ts], until }
function cooldownConfig() {
  const saved = getConfig('cooldown', null) || {};
  const base = DEFAULT_CONFIG.cooldown;
  return { enabled: saved.enabled === undefined ? base.enabled : (saved.enabled ? 1 : 0),
    durationSec: Math.floor(N(saved.durationSec, 5, 3600, base.durationSec)),
    windowSec: Math.floor(N(saved.windowSec, 10, 3600, base.windowSec)),
    maxHits: Math.floor(N(saved.maxHits, 2, 1000, base.maxHits)),
    granularity: ['ip', 'device', 'user'].includes(saved.granularity) ? saved.granularity : base.granularity,
    scopes: { ...base.scopes, ...(saved.scopes || {}) } };
}
function cooldownKey(req, scope, granularity) {
  let raw = '';
  if (granularity === 'device') raw = S(req.headers['x-device-id'] || (req.body && (req.body.deviceId || req.body.device_id)), 200);
  if (granularity === 'user') raw = require('../utils/account-norm').normAccount(S(req.userId || (req.body && (req.body.account || req.body.email)), 120)); // v1.23.21 空格/全角/大小写变体归一
  if (!raw) raw = S(req.ip, 60) || 'unknown'; // 无设备/账号标识时回落 IP，宁严勿松
  return { hash: sha256('v113-cd:' + scope + ':' + granularity + ':' + raw), hint: raw.slice(0, 4) + '***' };
}
function cooldownMiddleware(scope) {
  scope = S(scope || 'default', 30);
  return (req, res, next) => {
    let cfg;
    try { cfg = cooldownConfig(); } catch { return next(); }
    if (!cfg.enabled) return next();
    const scopeCfg = cfg.scopes[scope] || {};
    const maxHits = Math.floor(N(scopeCfg.maxHits, 2, 1000, cfg.maxHits));
    const { hash, hint } = cooldownKey(req, scope, cfg.granularity);
    const now = Date.now();
    let st = cooldownState.get(hash);
    if (!st) { st = { hits: [], until: 0 }; cooldownState.set(hash, st); }
    if (st.until > now && scope !== 'login') {
      const wait = Math.ceil((st.until - now) / 1000);
      res.setHeader('Retry-After', String(wait));
      return err(res, 429, '操作过于频繁，请等待 ' + wait + ' 秒后重试', { retry_after: wait, cooldown: true, scope });
    }
    /* v1.23.21 login冷却不拦门：正确密码放行防锁死，错误尝试由登录路由延迟；
       这里只限并发在途数防并行爆破。 */
    /* 并发预占：旧版只在响应 finish 时计数，bcrypt 等异步窗口内并发请求
       全部穿过阈值。入场同步预占（已失败 + 在途 >= 阈值直接 429），
       finish/close 时释放并按原口径落账。 */
    st.hits = st.hits.filter(x => now - x < cfg.windowSec * 1000);
    if (scope === 'login' ? (st.pending || 0) >= 2 : (st.hits.length + (st.pending || 0) >= maxHits)) {
      res.setHeader('Retry-After', String(cfg.durationSec));
      return err(res, 429, '操作过于频繁，请等待 ' + cfg.durationSec + ' 秒后重试', { retry_after: cfg.durationSec, cooldown: true, scope });
    }
    st.pending = (st.pending || 0) + 1;
    let settled = false;
    const onDone = () => {
      if (settled) return; settled = true;
      st.pending = Math.max(0, (st.pending || 0) - 1);
      try {
        const countAll = !!scopeCfg.countAll;
        if (!countAll && res.statusCode < 400) { st.hits = []; return; } // 只数失败，成功清零
        const t = Date.now();
        st.hits = st.hits.filter(x => t - x < cfg.windowSec * 1000);
        st.hits.push(t);
        if (st.hits.length >= maxHits) {
          st.until = t + cfg.durationSec * 1000;
          const hits = st.hits.length; st.hits = [];
          db.prepare(`INSERT INTO cooldown_events(scope, granularity, key_hash, key_hint, hits, cooldown_until, duration_sec, ip, user_id, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?)`).run(scope, cfg.granularity, hash, hint, hits, st.until, cfg.durationSec,
            S(req.ip, 60), req.userId || 0, t);
          audit(req, 'cooldown_trigger', 'cooldown', scope, { granularity: cfg.granularity, hits, duration_sec: cfg.durationSec });
        }
        if (cooldownState.size > 50000) { // 防内存膨胀：清过期项
          for (const [k, v] of cooldownState) if (v.until < t && !v.hits.length && !v.pending) cooldownState.delete(k);
        }
      } catch {}
    };
    res.on('finish', onDone);
    res.on('close', onDone);
    next();
  };
}

/* ================= 后台 ================= */
const adminRouter = express.Router();
adminRouter.use('/v113', adminAuth); // 只拦本模块路径，勿挡其他 /admin/api 路由（同 perf121）
/* (v1.13 集成) 后台前端 public/admin/v113.js 的路径别名 → 本模块规范路径 */
adminRouter.use('/v113', (req, res, next) => {
  const [p, qs] = req.url.split('?');
  const map = [
    [/^\/device\/list$/, '/devices'], [/^\/device\/stats$/, '/devices/stats'],
    [/^\/device\/export\.csv$/, '/devices/export.csv'],
    [/^\/device\/ip-locations$/, '/ip-location'], [/^\/device\/ip-locations\/export\.csv$/, '/ip-location/export.csv'],
    [/^\/keepalive\/config$/, '/push/config'], [/^\/keepalive\/test-push$/, '/push/test'],
    [/^\/keepalive\/stats$/, '/push/stats'],
    [/^\/cooldown\/records$/, '/cooldown/events'],
    [/^\/accel\/(metrics|alerts)$/, '/accel/monitor'], [/^\/accel\/deliveries$/, '/accel/history'],
    [/^\/accel\/publish$/, '/accel/config'],
  ];
  for (const [re, to] of map) if (re.test(p)) { req.url = to + (qs ? '?' + qs : ''); break; }
  if (/^\/accel\/publish$/.test(p)) req.method = 'PUT';
  next();
});

/* ---- 后台人脸原图管理 ----
 * 分级：owner/security 可看图（取图另需一次性短时凭证）；users 只能看状态；
 * 删除单张 owner；一键清空 owner + 管理员密码二次确认（同 face-admin clear-template）。 */
adminRouter.get('/v113/face/config', requireAnyPerm('security', 'users', 'system'), (req, res) => {
  ok(res, { save_face_photos: saveFacePhotosOn() ? 1 : 0, face_photo_max_kb: getConfig('face_photo_max_kb', 1536),
    note: 'save_face_photos 默认开（站长要求保存四姿态原图）；关时只记元数据不落图，已存图不自动删。' });
});
adminRouter.put('/v113/face/config', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const b = req.body || {};
  if (b.save_face_photos !== undefined) setConfig('save_face_photos', b.save_face_photos ? 1 : 0, req.admin.id);
  if (b.face_photo_max_kb !== undefined) setConfig('face_photo_max_kb', Math.floor(N(b.face_photo_max_kb, 64, 8192, 1536)), req.admin.id);
  audit(req, 'face_photo_config', 'config', 'save_face_photos', { save_face_photos: saveFacePhotosOn() ? 1 : 0 });
  ok(res, { save_face_photos: saveFacePhotosOn() ? 1 : 0, face_photo_max_kb: getConfig('face_photo_max_kb', 1536) });
}));
adminRouter.get('/v113/face/users/:id/photos', requireAnyPerm('security', 'users'), (req, res) => {
  const uid = Math.floor(Number(req.params.id));
  const u = db.prepare('SELECT id, account, username, status FROM users WHERE id=?').get(uid);
  if (!u) return err(res, 404, '用户不存在');
  const rows = db.prepare('SELECT id, pose, mime, size, quality, stored, created_at, updated_at FROM face_photos WHERE user_id=? ORDER BY pose').all(uid);
  const high = canSeeSensitive(req);
  audit(req, 'face_photos_list', 'user', uid, { count: rows.length, view: high ? 'full' : 'status_only' });
  const st = photoStatus(uid);
  ok(res, { user: u, can_view_image: high, can_view_photo: high, status: st,
    self_deleted_at: st.self_deleted_at || 0,
    deleted_note: st.self_deleted_at ? '用户已自删人脸信息（原图与特征均已删除，无残留可看）' : '',
    sync: faceSyncStatus(uid),
    backup: { count: rows.filter(r => backupExists({ ...r, user_id: uid, file_path: (db.prepare('SELECT file_path FROM face_photos WHERE id=?').get(r.id) || {}).file_path })).length,
      note: '备份与主图同步删除，用户自删后不留可查看副本' },
    photos: rows.map(r => ({ ...r, stored: !!r.stored,
      backup_stored: backupExists({ ...r, user_id: uid, file_path: (db.prepare('SELECT file_path FROM face_photos WHERE id=?').get(r.id) || {}).file_path }) })) }); // 不回 file_path，防路径泄露
});
/* 一次性临时凭证：HMAC 签名 + 60 秒时效 + jti 用后即焚（内存集，单进程口径同 ws-ticket） */
const usedPhotoTokens = new Set();
function issuePhotoToken(adminId, photoId) {
  const jti = crypto.randomBytes(12).toString('hex');
  const exp = Date.now() + 60000;
  const payload = [adminId, photoId, exp, jti].join('.');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update('v113-photo:' + payload).digest('hex');
  return { token: Buffer.from(payload).toString('base64url') + '.' + sig, expires_in: 60 };
}
function verifyPhotoToken(token, adminId, photoId) {
  try {
    const [b64, sig] = String(token || '').split('.');
    const payload = Buffer.from(b64 || '', 'base64url').toString('utf8');
    const expect = crypto.createHmac('sha256', JWT_SECRET).update('v113-photo:' + payload).digest('hex');
    if (!sig || sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return false;
    const [aid, pid, exp, jti] = payload.split('.');
    if (Number(aid) !== Number(adminId) || Number(pid) !== Number(photoId) || Number(exp) < Date.now()) return false;
    if (usedPhotoTokens.has(jti)) return false;
    usedPhotoTokens.add(jti);
    if (usedPhotoTokens.size > 10000) usedPhotoTokens.clear();
    return true;
  } catch { return false; }
}
/* (v1.16.3) 前端契约别名：后台 v113/v114 两处都按
 * GET /face/users/:uid/photos/:pid/ticket 取图、DELETE 同路径删单张，
 * 旧服务端只有 POST /face/photos/:id/token —— 路径对不上导致
 * 「查看原图」四张全部加载失败（真机反馈）。此处补齐契约，
 * 鉴权/一次性60秒凭证/审计与规范路径完全同口径。 */
adminRouter.get('/v113/face/users/:id/photos/:photoId/ticket', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT id, user_id, pose, stored FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '照片不存在');
  if (!row.stored) return err(res, 400, '该姿态未落图（保存开关关闭时仅记元数据）');
  const t = issuePhotoToken(req.admin.id, row.id);
  audit(req, 'face_photo_token', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, { url: '/admin/api/v113/face/users/' + row.user_id + '/photos/' + row.id +
    '/file?token=' + encodeURIComponent(t.token), expires_in: t.expires_in });
});
adminRouter.get('/v113/face/users/:id/photos/:photoId/file', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT * FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row || !row.stored || !row.file_path) return err(res, 404, '照片不存在或未落图');
  if (!verifyPhotoToken(req.query.token, req.admin.id, row.id)) return err(res, 403, '临时凭证无效、已过期或已被使用，请重新获取');
  const fp = safePhotoPath(row);
  if (!fp || !fs.existsSync(fp)) return err(res, 404, '照片文件已不存在');
  audit(req, 'face_photo_view', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  res.setHeader('Content-Type', row.mime || 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', 'inline; filename="face-' + row.pose + '"');
  fs.createReadStream(fp).pipe(res);
});
adminRouter.delete('/v113/face/users/:id/photos/:photoId', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const row = db.prepare('SELECT * FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '照片不存在');
  deletePhotoRow(row);
  audit(req, 'face_photo_delete', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, { deleted: true, user_id: row.user_id, pose: row.pose });
}));
adminRouter.post('/v113/face/photos/:id/token', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT id, user_id, pose, stored FROM face_photos WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '照片不存在');
  if (!row.stored) return err(res, 400, '该姿态未落图（保存开关关闭时仅记元数据）');
  audit(req, 'face_photo_token', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, issuePhotoToken(req.admin.id, row.id));
});
adminRouter.get('/v113/face/photos/:id/file', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT * FROM face_photos WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!row || !row.stored || !row.file_path) return err(res, 404, '照片不存在或未落图');
  if (!verifyPhotoToken(req.query.token, req.admin.id, row.id)) return err(res, 403, '临时凭证无效、已过期或已被使用，请重新获取');
  const p = safePhotoPath(row);
  if (!p || !fs.existsSync(p)) return err(res, 404, '照片文件已不存在');
  audit(req, 'face_photo_view', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  res.setHeader('Content-Type', row.mime || 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', 'inline; filename="face-' + row.pose + '"');
  fs.createReadStream(p).pipe(res);
});
adminRouter.delete('/v113/face/photos/:id', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const row = db.prepare('SELECT * FROM face_photos WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '照片不存在');
  deletePhotoRow(row);
  audit(req, 'face_photo_delete', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, { deleted: true, user_id: row.user_id, pose: row.pose });
}));
adminRouter.delete('/v113/face/users/:id/photos', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  if (!(await confirmAdminPw(req, res))) return;
  const uid = Math.floor(Number(req.params.id));
  const rows = db.prepare('SELECT * FROM face_photos WHERE user_id=?').all(uid);
  rows.forEach(deletePhotoRow);
  removeUserDir(FACE_PHOTO_DIR, uid); removeUserDir(FACE_PHOTO_BACKUP_DIR, uid);
  deleteFaceTemplate(uid); // 同步删向量
  audit(req, 'face_photos_clear', 'user', uid, { count: rows.length, template_deleted: true, backup_deleted: true });
  ok(res, { deleted: rows.length, template_deleted: true });
}));

/* ---- (v1.14.1) 人脸备份查看/删除/补同步（鉴权+一次性凭证+审计，同主图口径） ---- */
adminRouter.get('/v113/face/users/:id/backup/:photoId/ticket', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT * FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row || !backupExists(row)) return err(res, 404, '备份照片不存在');
  const t = issuePhotoToken(req.admin.id, row.id);
  audit(req, 'face_backup_token', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, { url: '/admin/api/v113/face/users/' + row.user_id + '/backup/' + row.id + '/file?token=' + encodeURIComponent(t.token), expires_in: t.expires_in });
});
adminRouter.get('/v113/face/users/:id/backup/:photoId/file', requireAnyPerm('security'), (req, res) => {
  const row = db.prepare('SELECT * FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row || !backupExists(row)) return err(res, 404, '备份照片不存在');
  if (!verifyPhotoToken(req.query.token, req.admin.id, row.id)) return err(res, 403, '临时凭证无效、已过期或已被使用，请重新获取');
  audit(req, 'face_backup_view', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  res.setHeader('Content-Type', row.mime || 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(safeBackupPath(row)).pipe(res);
});
adminRouter.delete('/v113/face/users/:id/backup/:photoId', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const row = db.prepare('SELECT * FROM face_photos WHERE id=? AND user_id=?')
    .get(Math.floor(Number(req.params.photoId)), Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '照片不存在');
  const bp = safeBackupPath(row); if (bp) { try { fs.unlinkSync(bp); } catch {} }
  audit(req, 'face_backup_delete', 'face_photo', row.id, { user_id: row.user_id, pose: row.pose });
  ok(res, { deleted: true, backup_deleted: !backupExists(row) });
}));
adminRouter.delete('/v113/face/users/:id/backup', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const uid = Math.floor(Number(req.params.id));
  const removed = removeUserDir(FACE_PHOTO_BACKUP_DIR, uid);
  audit(req, 'face_backup_clear', 'user', uid, { removed });
  ok(res, { deleted: true, backup_dir_removed: removed });
}));
adminRouter.post('/v113/face/users/:id/backup/sync', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const uid = Math.floor(Number(req.params.id));
  const r = syncFaceBackup(uid);
  audit(req, 'face_backup_sync', 'user', uid, { synced: r.synced, total: r.checked });
  ok(res, { synced: r.synced, total: r.checked, sync: faceSyncStatus(uid),
    backup_count: faceSyncStatus(uid).backup_count });
}));

/* ---- 后台设备 / 登录历史 / IP·定位 ---- */
function deviceWhere(req) {
  const where = [], vals = [];
  const q = S(req.query.q, 80);
  if (q) { where.push('(d.brand LIKE ? OR d.model LIKE ? OR d.server_ip LIKE ? OR d.client_ip LIKE ? OR u.account LIKE ? OR u.username LIKE ? OR d.device_id_hash LIKE ?)');
    vals.push(...Array(7).fill('%' + q + '%')); }
  if (req.query.user_id) { where.push('d.user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  if (req.query.platform) { where.push('d.platform=?'); vals.push(S(req.query.platform, 30)); }
  if (req.query.brand) { where.push('d.brand=?'); vals.push(S(req.query.brand, 60)); }
  if (req.query.banned !== undefined && req.query.banned !== '') { where.push('d.banned=?'); vals.push(req.query.banned === '1' ? 1 : 0); }
  if (req.query.from) { where.push('d.created_at>=?'); vals.push(Math.floor(Number(req.query.from))); }
  if (req.query.to) { where.push('d.created_at<=?'); vals.push(Math.floor(Number(req.query.to))); }
  return { w: where.length ? 'WHERE ' + where.join(' AND ') : '', vals };
}
function deviceRowOut(req, r) {
  const high = canSeeSensitive(req);
  let location = null;
  if (high && r.location_enc) { try { location = JSON.parse(crypt.decrypt(r.location_enc)); } catch {} }
  return { id: r.id, user_id: r.user_id, account: r.account || '', username: r.username || '',
    device_id_hash: r.device_id_hash ? r.device_id_hash.slice(0, 16) + '…' : '',
    device_id: high && r.device_id_enc ? crypt.decrypt(r.device_id_enc) : '',
    brand: r.brand, model: r.model, os: r.os, os_version: r.os_version, app_version: r.app_version,
    platform: r.platform, server_ip: r.server_ip, client_ip: r.client_ip, ip_match: !!r.ip_match,
    ip_region: r.ip_region, network_type: r.network_type, carrier: r.carrier,
    location_status: r.location_status, location, banned: !!r.banned, created_at: r.created_at };
}
adminRouter.get('/v113/devices', requireAnyPerm('security', 'users'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const { w, vals } = deviceWhere(req);
  const total = db.prepare('SELECT COUNT(*) c FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ' + w).get(...vals).c;
  const rows = db.prepare(`SELECT d.*, u.account, u.username FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ${w}
    ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  ok(res, { list: rows.map(r => deviceRowOut(req, r)), total, page, size });
});
adminRouter.get('/v113/devices/export.csv', requireAnyPerm('security'), (req, res) => {
  const { w, vals } = deviceWhere(req);
  const rows = db.prepare(`SELECT d.*, u.account FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ${w}
    ORDER BY d.id DESC LIMIT 20000`).all(...vals);
  sendCsv(req, res, 'v113-devices.csv',
    ['id', '用户ID', '账号', '品牌', '型号', '系统', '系统版本', 'App版本', '平台', '服务端IP', '客户端IP', 'IP一致', 'IP归属', '网络', '运营商', '定位状态', '定位', '拉黑', '时间'],
    rows.map(r => { const o = deviceRowOut(req, r);
      return [o.id, o.user_id, o.account, o.brand, o.model, o.os, o.os_version, o.app_version, o.platform,
        o.server_ip, o.client_ip, o.ip_match ? '是' : '否', o.ip_region, o.network_type, o.carrier,
        o.location_status, o.location ? o.location.lat + ',' + o.location.lng : '', o.banned ? '是' : '否',
        new Date(o.created_at).toLocaleString('zh-CN')]; }),
    'devices_export');
});
adminRouter.post('/v113/devices/ban', requireAnyPerm('security'), (req, res) => {
  const b = req.body || {};
  let hash = S(b.device_id_hash, 80);
  if (!hash && b.report_id) {
    const r = db.prepare('SELECT device_id_hash FROM device_reports WHERE id=?').get(Math.floor(Number(b.report_id)));
    hash = r ? r.device_id_hash : '';
  }
  if (!hash && b.device_id) hash = sha256('v113-device:' + S(b.device_id, 200));
  if (!hash) return err(res, 400, '缺少 device_id_hash / report_id / device_id（无设备标识的上报无法按设备拉黑）');
  db.prepare('INSERT INTO v113_device_bans(device_id_hash, reason, banned_by, created_at) VALUES (?,?,?,?) ON CONFLICT(device_id_hash) DO UPDATE SET reason=excluded.reason, banned_by=excluded.banned_by')
    .run(hash, S(b.reason, 200), req.admin.id, Date.now());
  db.prepare('UPDATE device_reports SET banned=1 WHERE device_id_hash=?').run(hash);
  audit(req, 'device_ban', 'device', hash.slice(0, 16), { reason: S(b.reason, 200) });
  ok(res, { banned: true });
});
adminRouter.post('/v113/devices/unban', requireAnyPerm('security'), (req, res) => {
  const b = req.body || {};
  let hash = S(b.device_id_hash, 80);
  if (!hash && b.report_id) {
    const r = db.prepare('SELECT device_id_hash FROM device_reports WHERE id=?').get(Math.floor(Number(b.report_id)));
    hash = r ? r.device_id_hash : '';
  }
  if (!hash && b.device_id) hash = sha256('v113-device:' + S(b.device_id, 200));
  if (!hash) return err(res, 400, '缺少设备标识');
  db.prepare('DELETE FROM v113_device_bans WHERE device_id_hash=?').run(hash);
  db.prepare('UPDATE device_reports SET banned=0 WHERE device_id_hash=?').run(hash);
  audit(req, 'device_unban', 'device', hash.slice(0, 16), {});
  ok(res, { banned: false });
});
adminRouter.get('/v113/devices/stats', requireAnyPerm('security', 'users', 'dashboard'), (req, res) => {
  const since = Date.now() - Math.floor(N(req.query.days, 1, 365, 30)) * 864e5;
  const grp = col => db.prepare(`SELECT ${col} k, COUNT(*) c FROM device_reports WHERE created_at>=? AND ${col}<>'' GROUP BY ${col} ORDER BY c DESC LIMIT 20`).all(since);
  const total = db.prepare('SELECT COUNT(*) c, COUNT(DISTINCT user_id) users, COUNT(DISTINCT device_id_hash) devices FROM device_reports WHERE created_at>=?').get(since);
  const loc = db.prepare('SELECT location_status k, COUNT(*) c FROM device_reports WHERE created_at>=? GROUP BY location_status').all(since);
  ok(res, { since, total: total.c, users: total.users, devices: total.devices,
    by_platform: grp('platform'), by_brand: grp('brand'), by_os: grp('os'),
    by_app_version: grp('app_version'), by_network: grp('network_type'), by_location_status: loc });
});
function loginHistoryRows(req, limit) {
  const where = [], vals = [];
  if (req.query.user_id) { where.push('user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  if (req.query.ip) { where.push('ip LIKE ?'); vals.push('%' + S(req.query.ip, 60) + '%'); }
  if (req.query.result) { where.push('result=?'); vals.push(S(req.query.result, 20)); }
  if (req.query.from) { where.push('created_at>=?'); vals.push(Math.floor(Number(req.query.from))); }
  if (req.query.to) { where.push('created_at<=?'); vals.push(Math.floor(Number(req.query.to))); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  // 合并 v1.13 登录历史与旧 login_logs（旧表只有成功记录，标 source 区分）
  const sql = `SELECT * FROM (
      SELECT id, user_id, account, ip, client_ip, ip_region, result, reason, location_status, created_at, 'v113' source FROM login_history_v113
      UNION ALL
      SELECT id, user_id, '' account, ip, '' client_ip, '未知' ip_region, 'ok' result, '' reason, 'unauthorized' location_status, created_at, 'login_logs' source FROM login_logs
    ) ${w} ORDER BY created_at DESC LIMIT ?`;
  return db.prepare(sql).all(...vals, limit);
}
adminRouter.get('/v113/login-history', requireAnyPerm('security', 'users'), (req, res) => {
  const { page, size } = pageOf(req);
  const all = loginHistoryRows(req, 20000);
  const q = S(req.query.q, 80);
  const filtered = q ? all.filter(r => String(r.account).includes(q) || String(r.ip).includes(q)) : all;
  ok(res, { list: filtered.slice((page - 1) * size, page * size), total: filtered.length, page, size });
});
adminRouter.get('/v113/login-history/export.csv', requireAnyPerm('security'), (req, res) => {
  const rows = loginHistoryRows(req, 20000);
  sendCsv(req, res, 'v113-login-history.csv', ['用户ID', '账号', 'IP', '客户端IP', 'IP归属', '结果', '原因', '定位状态', '来源', '时间'],
    rows.map(r => [r.user_id, r.account, r.ip, r.client_ip, r.ip_region, r.result, r.reason, r.location_status, r.source,
      new Date(r.created_at).toLocaleString('zh-CN')]), 'login_history_export');
});
adminRouter.get('/v113/ip-location', requireAnyPerm('security', 'users'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const { w, vals } = deviceWhere(req);
  const total = db.prepare('SELECT COUNT(*) c FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ' + w).get(...vals).c;
  const rows = db.prepare(`SELECT d.*, u.account, u.username FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ${w}
    ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  ok(res, { list: rows.map(r => { const o = deviceRowOut(req, r);
    return { id: o.id, user_id: o.user_id, account: o.account, server_ip: o.server_ip, client_ip: o.client_ip,
      ip_match: o.ip_match, ip_region: o.ip_region, location_status: o.location_status,
      location: o.location, created_at: o.created_at }; }), total, page, size });
});
adminRouter.get('/v113/ip-location/export.csv', requireAnyPerm('security'), (req, res) => {
  const { w, vals } = deviceWhere(req);
  const rows = db.prepare(`SELECT d.*, u.account FROM device_reports d LEFT JOIN users u ON u.id=d.user_id ${w}
    ORDER BY d.id DESC LIMIT 20000`).all(...vals);
  sendCsv(req, res, 'v113-ip-location.csv', ['用户ID', '账号', '服务端IP', '客户端IP', 'IP一致', 'IP归属', '定位状态', '纬度', '经度', '地址', '时间'],
    rows.map(r => { const o = deviceRowOut(req, r);
      return [o.user_id, o.account, o.server_ip, o.client_ip, o.ip_match ? '是' : '否', o.ip_region, o.location_status,
        o.location ? o.location.lat : '', o.location ? o.location.lng : '', o.location ? o.location.address || '' : '',
        new Date(o.created_at).toLocaleString('zh-CN')]; }), 'ip_location_export');
});

/* ---- 后台加速引擎配置 ---- */
adminRouter.get('/v113/accel/config', requireAnyPerm('system', 'dashboard', 'security'), (req, res) => {
  ok(res, { ...accelConfig(), catalog: ACCEL_CATALOG });
});
adminRouter.put('/v113/accel/config', requireAnyPerm('system'), (req, res) => {
  const b = req.body || {}; const cur = accelConfig();
  const next = { enabled: b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0),
    gray_percent: Math.floor(N(b.gray_percent, 0, 100, cur.gray_percent)),
    default_tier: ACCEL_TIERS[b.default_tier] ? b.default_tier : cur.default_tier,
    allow_user_override: b.allow_user_override === undefined ? cur.allow_user_override : (b.allow_user_override ? 1 : 0),
    switches: { ...cur.switches }, thresholds: { ...cur.thresholds },
    tiers: JSON.parse(JSON.stringify(cur.tiers)), alert_thresholds: { ...cur.alert_thresholds } };
  if (b.switches && typeof b.switches === 'object')
    for (const k of ACCEL_KEYS) if (b.switches[k] !== undefined) next.switches[k] = b.switches[k] ? 1 : 0;
  if (b.thresholds && typeof b.thresholds === 'object')
    for (const c of ACCEL_CATALOG) for (const s of c.switches) if (s.threshold && b.thresholds[s.threshold.key] !== undefined)
      next.thresholds[s.threshold.key] = N(b.thresholds[s.threshold.key], s.threshold.min, s.threshold.max, s.threshold.default);
  if (b.tiers && typeof b.tiers === 'object')
    for (const t of Object.keys(ACCEL_TIERS)) if (b.tiers[t] && typeof b.tiers[t] === 'object') {
      if (b.tiers[t].name) next.tiers[t].name = S(b.tiers[t].name, 20);
      const sw = b.tiers[t].switches || {};
      for (const k of ACCEL_KEYS) if (sw[k] !== undefined) next.tiers[t].switches[k] = sw[k] ? 1 : 0;
    }
  if (b.alert_thresholds && typeof b.alert_thresholds === 'object')
    for (const k of Object.keys(next.alert_thresholds))
      if (b.alert_thresholds[k] !== undefined) next.alert_thresholds[k] = N(b.alert_thresholds[k], 0, 1e9, next.alert_thresholds[k]);
  setConfig('accel', next, req.admin.id);
  db.prepare('INSERT INTO accel_config_history(kind, config, gray_percent, note, changed_by, created_at) VALUES (?,?,?,?,?,?)')
    .run('accel', JSON.stringify(next), next.gray_percent, S(b.note, 200), req.admin.id, Date.now());
  audit(req, 'accel_config_update', 'config', 'accel', { gray_percent: next.gray_percent, default_tier: next.default_tier });
  ok(res, { ...accelConfig(), catalog: ACCEL_CATALOG });
});
adminRouter.get('/v113/accel/history', requireAnyPerm('system', 'dashboard'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare("SELECT COUNT(*) c FROM accel_config_history WHERE kind='accel'").get().c;
  const rows = db.prepare("SELECT id, gray_percent, note, changed_by, created_at FROM accel_config_history WHERE kind='accel' ORDER BY id DESC LIMIT ? OFFSET ?")
    .all(size, offset);
  ok(res, { list: rows, total, page, size }); // 配置下发记录（每次 PUT 一条，含灰度比例）
});
adminRouter.get('/v113/accel/monitor', requireAnyPerm('system', 'dashboard', 'security'), (req, res) => {
  const cfg = accelConfig();
  const since = Date.now() - 7 * 864e5;
  let perf = null;
  try { // 复用 perf121 的 perf_samples；无表/无采样如实返回 null
    const agg = db.prepare(`SELECT COUNT(*) c, AVG(CASE WHEN latency_ms>=0 THEN latency_ms END) lat_avg,
        AVG(CASE WHEN startup_ms>=0 THEN startup_ms END) start_avg,
        AVG(CASE WHEN cache_hit_rate>=0 THEN cache_hit_rate END) hit_avg,
        SUM(cache_hits) hits, SUM(cache_miss) miss, COUNT(DISTINCT user_id) users
      FROM perf_samples WHERE created_at>=?`).get(since);
    const lat = db.prepare('SELECT latency_ms v FROM perf_samples WHERE created_at>=? AND latency_ms>=0 ORDER BY latency_ms').all(since).map(r => r.v);
    const pct = q => lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * q))] : null;
    perf = { samples: agg.c || 0, users: agg.users || 0,
      latency_avg_ms: agg.lat_avg == null ? null : Math.round(agg.lat_avg),
      latency_p50_ms: pct(0.5), latency_p95_ms: pct(0.95),
      startup_avg_ms: agg.start_avg == null ? null : Math.round(agg.start_avg),
      cache_hit_rate_avg: agg.hit_avg == null ? null : Math.round(agg.hit_avg * 1000) / 1000,
      cache_hits: agg.hits || 0, cache_miss: agg.miss || 0 };
  } catch { perf = null; }
  const alerts = [];
  if (perf && perf.samples) {
    const t = cfg.alert_thresholds;
    if (perf.latency_p95_ms != null && perf.latency_p95_ms > t.latency_p95_ms) alerts.push({ key: 'latency_p95_ms', value: perf.latency_p95_ms, threshold: t.latency_p95_ms, msg: '延迟 P95 超过告警阈值' });
    if (perf.startup_avg_ms != null && perf.startup_avg_ms > t.startup_avg_ms) alerts.push({ key: 'startup_avg_ms', value: perf.startup_avg_ms, threshold: t.startup_avg_ms, msg: '平均启动耗时超过告警阈值' });
    if (perf.cache_hit_rate_avg != null && perf.cache_hit_rate_avg < t.cache_hit_rate_min) alerts.push({ key: 'cache_hit_rate_avg', value: perf.cache_hit_rate_avg, threshold: t.cache_hit_rate_min, msg: '缓存命中率低于告警阈值' });
  }
  const tierDist = db.prepare('SELECT tier k, COUNT(*) c FROM v113_accel_user_prefs GROUP BY tier').all();
  ok(res, { window_days: 7, perf, alert_thresholds: cfg.alert_thresholds, alerts, tier_distribution: tierDist,
    gray_percent: cfg.gray_percent, note: perf && perf.samples ? '' : '暂无性能采样数据（perf_samples 为空），不编造数值' });
});

/* ---- 后台保活推送配置 ---- */
const PUSH_VENDORS = ['huawei', 'xiaomi', 'oppo', 'vivo', 'honor', 'meizu', 'fcm', 'apns'];
function pushConfig(mask) {
  const saved = getConfig('push_keepalive', null) || {};
  const vendors = {};
  for (const v of PUSH_VENDORS) {
    const s = (saved.vendors && saved.vendors[v]) || {};
    vendors[v] = { enabled: s.enabled ? 1 : 0, app_id: S(s.app_id, 120),
      app_key: s.app_key ? (mask ? '******' : s.app_key) : '' };
  }
  return { enabled: saved.enabled === undefined ? 1 : (saved.enabled ? 1 : 0), vendors,
    voip: { enabled: saved.voip && saved.voip.enabled === 0 ? 0 : 1,
      wakeup_strategy: S(saved.voip && saved.voip.wakeup_strategy, 30) || 'fullscreen',
      wake_screen: saved.voip && saved.voip.wake_screen === 0 ? 0 : 1,
      fullscreen: saved.voip && saved.voip.fullscreen === 0 ? 0 : 1 },
    heartbeat_sec: Math.floor(N(saved.heartbeat_sec, 30, 900, 180)),
    /* fix1298 与前端字段名对齐回显,保存刷新不再回默认值 */
    heartbeat: saved.heartbeat || { interval_sec: Math.floor(N(saved.heartbeat_sec, 5, 300, 25)), timeout_sec: 10, retry: 3 },
    call_policy: saved.call_policy || { ring_timeout_sec: 45, fallback_notify: 1, float_window: 1 },
    call_strategy: S(saved.call_strategy, 30) || 'voip_first', // voip_first|vendor_first|local_only
    degrade: { fail_threshold: Math.floor(N(saved.degrade && saved.degrade.fail_threshold, 1, 100, 5)),
      window_minutes: Math.floor(N(saved.degrade && saved.degrade.window_minutes, 1, 1440, 10)),
      cooldown_minutes: Math.floor(N(saved.degrade && saved.degrade.cooldown_minutes, 1, 1440, 30)),
      fail_rate_threshold: N(saved.degrade && saved.degrade.fail_rate_threshold, 0, 1, 0.5),
      window_min: Math.floor(N(saved.degrade && saved.degrade.window_min, 1, 1440, 30)),
      fallback_channel: S(saved.degrade && saved.degrade.fallback_channel, 30) || 'webpush' } };
}
adminRouter.get('/v113/push/config', requireAnyPerm('system', 'security'), (req, res) => ok(res, pushConfig(true)));
adminRouter.put('/v113/push/config', requireAnyPerm('system'), (req, res) => {
  const b = req.body || {}; const cur = pushConfig(false);
  const next = { ...cur, vendors: JSON.parse(JSON.stringify(cur.vendors)),
    voip: { ...cur.voip }, degrade: { ...cur.degrade } };
  if (b.enabled !== undefined) next.enabled = b.enabled ? 1 : 0;
  if (b.vendors && typeof b.vendors === 'object') for (const v of PUSH_VENDORS) {
    const s = b.vendors[v]; if (!s || typeof s !== 'object') continue;
    if (s.enabled !== undefined) next.vendors[v].enabled = s.enabled ? 1 : 0;
    if (s.app_id !== undefined) next.vendors[v].app_id = S(s.app_id, 120);
    // AppKey 加密存储；回传掩码 ****** 表示不修改
    if (s.app_key !== undefined && s.app_key !== '******') next.vendors[v].app_key = s.app_key ? crypt.encrypt(S(s.app_key, 300)) : '';
  }
  if (b.voip && typeof b.voip === 'object') {
    if (b.voip.enabled !== undefined) next.voip.enabled = b.voip.enabled ? 1 : 0;
    if (b.voip.wakeup_strategy) next.voip.wakeup_strategy = S(b.voip.wakeup_strategy, 30);
  }
  if (b.heartbeat_sec !== undefined) next.heartbeat_sec = Math.floor(N(b.heartbeat_sec, 30, 900, 180));
  /* fix1298 接受前端 heartbeat/call_policy/voip.wake_screen/degrade.fail_threshold 并真存 */
  if (b.heartbeat && typeof b.heartbeat === 'object') { next.heartbeat = { interval_sec: Math.floor(N(b.heartbeat.interval_sec, 5, 300, 25)), timeout_sec: Math.floor(N(b.heartbeat.timeout_sec, 3, 120, 10)), retry: Math.floor(N(b.heartbeat.retry, 0, 10, 3)) }; next.heartbeat_sec = next.heartbeat.interval_sec; }
  if (b.call_policy && typeof b.call_policy === 'object') next.call_policy = { ring_timeout_sec: Math.floor(N(b.call_policy.ring_timeout_sec, 10, 120, 45)), fallback_notify: b.call_policy.fallback_notify ? 1 : 0, float_window: b.call_policy.float_window ? 1 : 0 };
  if (b.voip && typeof b.voip === 'object') { if (b.voip.wake_screen !== undefined) next.voip.wake_screen = b.voip.wake_screen ? 1 : 0; if (b.voip.fullscreen !== undefined) next.voip.fullscreen = b.voip.fullscreen ? 1 : 0; }
  if (['voip_first', 'vendor_first', 'local_only'].includes(b.call_strategy)) next.call_strategy = b.call_strategy;
  if (b.degrade && typeof b.degrade === 'object') {
    if (b.degrade.fail_rate_threshold !== undefined) next.degrade.fail_rate_threshold = N(b.degrade.fail_rate_threshold, 0, 1, 0.5);
    if (b.degrade.window_min !== undefined) next.degrade.window_min = Math.floor(N(b.degrade.window_min, 1, 1440, 30));
    if (b.degrade.fallback_channel) next.degrade.fallback_channel = S(b.degrade.fallback_channel, 30);
    if (b.degrade.fail_threshold !== undefined) next.degrade.fail_threshold = Math.floor(N(b.degrade.fail_threshold, 1, 100, 5));
    if (b.degrade.window_minutes !== undefined) next.degrade.window_minutes = Math.floor(N(b.degrade.window_minutes, 1, 1440, 10));
    if (b.degrade.cooldown_minutes !== undefined) next.degrade.cooldown_minutes = Math.floor(N(b.degrade.cooldown_minutes, 1, 1440, 30));
  }
  setConfig('push_keepalive', next, req.admin.id);
  audit(req, 'push_config_update', 'config', 'push_keepalive', { enabled: next.enabled,
    vendors_on: PUSH_VENDORS.filter(v => next.vendors[v].enabled) });
  ok(res, pushConfig(true));
});
adminRouter.post('/v113/push/test', requireAnyPerm('system', 'security'), ah(async (req, res) => {
  const uid = Math.floor(Number((req.body || {}).user_id));
  const u = db.prepare('SELECT id, account FROM users WHERE id=?').get(uid);
  if (!u) return err(res, 404, '用户不存在');
  const title = S((req.body || {}).title, 60) || '小聊保活测试';
  const body = S((req.body || {}).body, 200) || '这是一条保活推送测试消息，收到说明推送通道正常。';
  let webpushSent = 0;
  try { webpushSent = await require('../utils/push').sendToUser(uid, { title, body, url: '/' }); } catch {}
  try { // 站内消息兜底（from_id=0 官方消息，同注册欢迎私信口径）
    db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,?,?,?)')
      .run(uid, 'text', '🔔 ' + title + '：' + body, Date.now());
  } catch {}
  audit(req, 'push_test', 'user', uid, { webpush_sent: webpushSent });
  ok(res, { user_id: uid, webpush_sent: webpushSent, in_app_message: true,
    note: webpushSent ? '' : '该用户暂无 Web Push 订阅（或厂商通道未接入服务端 SDK），已发站内消息兜底' });
}));
adminRouter.get('/v113/push/stats', requireAnyPerm('system', 'dashboard', 'security'), (req, res) => {
  const since = Date.now() - Math.floor(N(req.query.days, 1, 365, 7)) * 864e5;
  const agg = db.prepare(`SELECT COUNT(*) c, COUNT(DISTINCT user_id) users,
      SUM(CASE WHEN push_received=1 THEN 1 ELSE 0 END) received,
      SUM(CASE WHEN push_received=0 THEN 1 ELSE 0 END) missed,
      SUM(CASE WHEN heartbeat_ok=1 THEN 1 ELSE 0 END) hb_ok,
      SUM(CASE WHEN heartbeat_ok=0 THEN 1 ELSE 0 END) hb_fail
    FROM v113_keepalive_reports WHERE created_at>=?`).get(since);
  const byVendor = db.prepare('SELECT vendor k, channel, COUNT(*) c FROM v113_keepalive_reports WHERE created_at>=? GROUP BY vendor, channel ORDER BY c DESC LIMIT 30').all(since);
  let subs = 0; try { subs = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM push_subs').get().c; } catch {}
  const denom = (agg.received || 0) + (agg.missed || 0);
  ok(res, { since, reports: agg.c || 0, users: agg.users || 0, webpush_subscribed_users: subs,
    push_received: agg.received || 0, push_missed: agg.missed || 0,
    arrival_rate: denom ? Math.round(agg.received / denom * 1000) / 1000 : null,
    heartbeat_ok: agg.hb_ok || 0, heartbeat_fail: agg.hb_fail || 0, by_vendor: byVendor,
    /* fix1298 前端字段别名,不再恒0;来电唤醒无上报源如实null */
    sent: denom, delivered: agg.received || 0, failed: agg.missed || 0,
    rate: denom ? Math.round(agg.received / denom * 1000) / 1000 : null,
    call_wake_rate: null, call_wake_success: 0,
    note: denom ? '' : '暂无到达上报数据，到达率为空（不编造）' });
});

/* ---- 后台冷却记录 / 配置 ---- */
adminRouter.get('/v113/cooldown/events', requireAnyPerm('security', 'system'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const where = [], vals = [];
  if (req.query.scope) { where.push('scope=?'); vals.push(S(req.query.scope, 30)); }
  if (req.query.from) { where.push('created_at>=?'); vals.push(Math.floor(Number(req.query.from))); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM cooldown_events ' + w).get(...vals).c;
  const rows = db.prepare('SELECT * FROM cooldown_events ' + w + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...vals, size, offset)
    .map(r => ({ ...r, type: 'cooldown', active: r.cooldown_until > Date.now() }));
  // 永久封禁与短时冷却分开列：banned_ips + 设备拉黑
  let permanent = [];
  try { permanent = permanent.concat(db.prepare('SELECT ip, reason, created_at FROM banned_ips ORDER BY id DESC LIMIT 200').all()
    .map(r => ({ type: 'permanent_ip_ban', ip: r.ip, reason: r.reason, created_at: r.created_at }))); } catch {}
  permanent = permanent.concat(db.prepare('SELECT device_id_hash, reason, created_at FROM v113_device_bans ORDER BY created_at DESC LIMIT 200').all()
    .map(r => ({ type: 'permanent_device_ban', device_id_hash: r.device_id_hash.slice(0, 16) + '…', reason: r.reason, created_at: r.created_at })));
  ok(res, { list: rows, total, page, size, permanent_bans: permanent, config: cooldownConfig() });
});
adminRouter.get('/v113/cooldown/config', requireAnyPerm('security', 'system'), (req, res) => ok(res, cooldownConfig()));
adminRouter.put('/v113/cooldown/config', requireAnyPerm('security', 'system'), (req, res) => {
  const b = req.body || {}; const cur = cooldownConfig();
  const next = { enabled: b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0),
    durationSec: Math.floor(N(b.durationSec, 5, 3600, cur.durationSec)),
    windowSec: Math.floor(N(b.windowSec, 10, 3600, cur.windowSec)),
    maxHits: Math.floor(N(b.maxHits, 2, 1000, cur.maxHits)),
    granularity: ['ip', 'device', 'user'].includes(b.granularity) ? b.granularity : cur.granularity,
    scopes: { ...cur.scopes } };
  if (b.scopes && typeof b.scopes === 'object')
    for (const s of ['login', 'register', 'face', 'captcha', 'reset'])
      if (b.scopes[s] && typeof b.scopes[s] === 'object')
        next.scopes[s] = { ...next.scopes[s],
          ...(b.scopes[s].maxHits !== undefined ? { maxHits: Math.floor(N(b.scopes[s].maxHits, 2, 1000, 5)) } : {}),
          ...(b.scopes[s].countAll !== undefined ? { countAll: b.scopes[s].countAll ? 1 : 0 } : {}) };
  setConfig('cooldown', next, req.admin.id);
  audit(req, 'cooldown_config_update', 'config', 'cooldown', next);
  ok(res, cooldownConfig());
});

/* ---- 后台人脸报表 / 两套配置 / 黑名单 ---- */
adminRouter.get('/v113/face/report', requireAnyPerm('security', 'dashboard'), (req, res) => {
  const days = Math.floor(N(req.query.days, 1, 365, 7));
  const since = Date.now() - days * 864e5;
  const agg = db.prepare(`SELECT COUNT(*) c, SUM(ok) passed, AVG(CASE WHEN duration_ms>=0 THEN duration_ms END) dur_avg
    FROM face_verify_logs WHERE created_at>=?`).get(since);
  const durs = db.prepare('SELECT duration_ms v FROM face_verify_logs WHERE created_at>=? AND duration_ms>=0 ORDER BY duration_ms').all(since).map(r => r.v);
  const pct = q => durs.length ? durs[Math.min(durs.length - 1, Math.floor(durs.length * q))] : null;
  const reasons = db.prepare("SELECT reason k, COUNT(*) c FROM face_verify_logs WHERE created_at>=? AND ok=0 GROUP BY reason ORDER BY c DESC LIMIT 20").all(since);
  const byPurpose = db.prepare('SELECT purpose k, COUNT(*) c, SUM(ok) passed FROM face_verify_logs WHERE created_at>=? GROUP BY purpose ORDER BY c DESC').all(since);
  const daily = db.prepare(`SELECT date(created_at/1000,'unixepoch','localtime') d, COUNT(*) c, SUM(ok) passed
    FROM face_verify_logs WHERE created_at>=? GROUP BY d ORDER BY d`).all(since);
  let legacy = null;
  if (!agg.c) { // 新表无数据时给旧 face_operation_log 的事件计数作参考，并明确标注来源
    try {
      const rows = db.prepare('SELECT op_type k, result, COUNT(*) c FROM face_operation_log WHERE created_at>=? GROUP BY op_type, result ORDER BY c DESC LIMIT 30').all(since);
      legacy = { source: 'face_operation_log', rows };
    } catch {}
  }
  ok(res, { days, total: agg.c || 0, passed: agg.passed || 0,
    pass_rate: agg.c ? Math.round(agg.passed / agg.c * 1000) / 1000 : null,
    duration_avg_ms: agg.dur_avg == null ? null : Math.round(agg.dur_avg),
    duration_p50_ms: pct(0.5), duration_p95_ms: pct(0.95),
    fail_reasons: reasons, by_purpose: byPurpose, daily, legacy,
    note: agg.c ? '' : 'face_verify_logs 暂无数据（需父级在人脸验证处调用 recordFaceVerify 落库），以上 legacy 为旧日志事件计数' });
});
function faceSettingsOut() {
  const face = require('./face'); // 懒加载，避免与 face.js 加载顺序耦合
  const primary = {};
  for (const k of Object.keys(face.FACE_DEFAULTS)) primary[k] = face.fset(k);
  return { primary, profile2: { ...DEFAULT_CONFIG.face_profile2, ...(getConfig('face_profile2', null) || {}) }, profile2_note: '第二套为预留严档参数，当前验证走主配置，尚未按场景自动切换', /* fix1298 如实标注 */
    save_face_photos: saveFacePhotosOn() ? 1 : 0 };
}
adminRouter.get('/v113/face/settings', requireAnyPerm('security'), (req, res) => ok(res, faceSettingsOut()));
adminRouter.put('/v113/face/settings', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return; // 同 face-admin：改人脸全局参数 owner + 密码二次确认
  if (!(await confirmAdminPw(req, res))) return;
  const b = req.body || {}; const face = require('./face');
  const EDITABLE = ['face_master_on', 'face_login_on', 'face_recover_on', 'face_pay_on', 'face_guard_on',
    'face_stock_on', 'face_trade_on', 'face_game_on', 'face_admin_on', 'face_fraud_on', 'face_threshold', 'face_vote_ratio',
    'face_strong_threshold', 'face_recover_threshold', 'face_liveness_level', 'face_retry_max', 'face_lock_minutes'];
  const validate = (k, v) => {
    v = String(v);
    if (['face_threshold', 'face_recover_threshold', 'face_strong_threshold'].includes(k)) {
      const n = Number(v); if (!Number.isFinite(n) || n < 0.3 || n > 1) return null; return String(n);
    }
    if (k === 'face_vote_ratio') { const n = Number(v); return Number.isFinite(n) && n >= 0.1 && n <= 1 ? String(n) : null; }
    if (k === 'face_liveness_level') return ['loose', 'standard', 'strict'].includes(v) ? v : null;
    if (k === 'face_retry_max') { const n = Math.floor(Number(v)); return n >= 1 && n <= 500 ? String(n) : null; }
    if (k === 'face_lock_minutes') { const n = Math.floor(Number(v)); return n >= 1 && n <= 1440 ? String(n) : null; }
    return v === '0' || v === '1' ? v : null;
  };
  const changed = {};
  if (b.primary && typeof b.primary === 'object') for (const k of EDITABLE) {
    if (b.primary[k] === undefined) continue;
    const v = validate(k, b.primary[k]);
    if (v === null) return err(res, 400, k + ' 取值不合法');
    face.setSetting(k, v); changed['primary.' + k] = v; // 主配置写 site_settings，face.js 立即生效
  }
  if (b.profile2 && typeof b.profile2 === 'object') {
    const p2 = { ...DEFAULT_CONFIG.face_profile2, ...(getConfig('face_profile2', null) || {}) };
    for (const k of Object.keys(DEFAULT_CONFIG.face_profile2)) {
      if (b.profile2[k] === undefined) continue;
      const v = validate(k, b.profile2[k]);
      if (v === null) return err(res, 400, 'profile2.' + k + ' 取值不合法');
      p2[k] = v; changed['profile2.' + k] = v;
    }
    setConfig('face_profile2', p2, req.admin.id); // 第二套（严档）存 v113_config，供高风险场景切换
  }
  if (b.save_face_photos !== undefined) { setConfig('save_face_photos', b.save_face_photos ? 1 : 0, req.admin.id); changed.save_face_photos = b.save_face_photos ? 1 : 0; }
  if (!Object.keys(changed).length) return err(res, 400, '没有可保存的参数');
  audit(req, 'face_settings_update', 'face', 0, changed);
  try { face.audit(req.admin.id, 'admin_settings', 'ok', req); } catch {}
  ok(res, { changed, settings: faceSettingsOut() });
}));
adminRouter.get('/v113/face/blacklist', requireAnyPerm('security'), (req, res) => {
  const rows = db.prepare(`SELECT b.*, u.account, u.username FROM v113_face_blacklist b
    LEFT JOIN users u ON u.id=b.user_id ORDER BY b.created_at DESC LIMIT 500`).all();
  ok(res, { list: rows });
});
adminRouter.post('/v113/face/blacklist', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const uid = Math.floor(Number((req.body || {}).user_id));
  if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid)) return err(res, 404, '用户不存在');
  db.prepare('INSERT INTO v113_face_blacklist(user_id, reason, banned_by, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason, banned_by=excluded.banned_by')
    .run(uid, S((req.body || {}).reason, 200), req.admin.id, Date.now());
  if ((req.body || {}).delete_template) deleteFaceTemplate(uid);
  audit(req, 'face_blacklist_add', 'user', uid, { reason: S((req.body || {}).reason, 200) });
  ok(res, { user_id: uid, blacklisted: true });
}));
adminRouter.delete('/v113/face/blacklist/:userId', ah(async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const uid = Math.floor(Number(req.params.userId));
  db.prepare('DELETE FROM v113_face_blacklist WHERE user_id=?').run(uid);
  audit(req, 'face_blacklist_remove', 'user', uid, {});
  ok(res, { user_id: uid, blacklisted: false });
}));
adminRouter.get('/v113/audit', requireAnyPerm('security', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const where = [], vals = [];
  if (req.query.action) { where.push('action LIKE ?'); vals.push('%' + S(req.query.action, 60) + '%'); }
  if (req.query.actor_id) { where.push('actor_id=?'); vals.push(Math.floor(Number(req.query.actor_id))); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM v113_audit ' + w).get(...vals).c;
  const rows = db.prepare('SELECT * FROM v113_audit ' + w + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...vals, size, offset);
  ok(res, { list: rows, total, page, size });
});

/* ---- (v1.13 集成) 后台前端补充端点 ---- */
adminRouter.get('/v113/face/users', requireAnyPerm('security', 'users'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const q = S(req.query.q, 80);
  const w = q ? 'WHERE (u.account LIKE ? OR u.username LIKE ? OR CAST(u.id AS TEXT)=?)' : '';
  const vals = q ? ['%' + q + '%', '%' + q + '%', q] : [];
  const total = db.prepare('SELECT COUNT(*) c FROM users u ' + w).get(...vals).c;
  const rows = db.prepare(`SELECT u.id, u.account, u.username, u.status,
    (SELECT COUNT(*) FROM face_photos f WHERE f.user_id=u.id AND f.stored=1) photo_count,
    EXISTS(SELECT 1 FROM user_face_template t WHERE t.user_id=u.id) has_template,
    EXISTS(SELECT 1 FROM v113_face_blacklist b WHERE b.user_id=u.id) blacklisted
    FROM users u ${w} ORDER BY photo_count DESC, u.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  ok(res, { list: rows.map(r => ({ ...r, has_template: !!r.has_template, blacklisted: !!r.blacklisted,
    can_view_photo: canSeeSensitive(req) })), total, page, size });
});
adminRouter.get('/v113/face/logs', requireAnyPerm('security', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const where = [], vals = [];
  if (req.query.result) { where.push('ok=?'); vals.push(req.query.result === 'pass' || req.query.result === 'ok' ? 1 : 0); }
  if (req.query.q) { where.push('(reason LIKE ? OR CAST(user_id AS TEXT)=?)'); vals.push('%' + S(req.query.q, 60) + '%', S(req.query.q, 60)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM face_verify_logs ' + w).get(...vals).c;
  const rows = db.prepare('SELECT * FROM face_verify_logs ' + w + ' ORDER BY id DESC LIMIT ? OFFSET ?').all(...vals, size, offset);
  ok(res, { list: rows, total, page, size });
});
/* v1.23.57 删除重复路由死代码（同路径首定义生效） */
/* v1.23.57 删除重复路由死代码（同路径首定义生效） */
adminRouter.get('/v113/device/:id', requireAnyPerm('security', 'users'), (req, res) => {
  const r = db.prepare(`SELECT d.*, u.account, u.username FROM device_reports d LEFT JOIN users u ON u.id=d.user_id WHERE d.id=?`)
    .get(Math.floor(Number(req.params.id)));
  if (!r) return err(res, 404, '设备记录不存在');
  let full = null;
  if (canSeeSensitive(req) && r.payload_enc) { try { full = JSON.parse(crypt.decrypt(r.payload_enc)); } catch {} }
  ok(res, { ...deviceRowOut(req, r), detail: full });
});
for (const act of ['block', 'unblock']) {
  adminRouter.post('/v113/device/:id/' + act, requireAnyPerm('security'), (req, res) => {
    const r = db.prepare('SELECT device_id_hash FROM device_reports WHERE id=?').get(Math.floor(Number(req.params.id)));
    if (!r || !r.device_id_hash) return err(res, 400, '该记录无设备标识，无法按设备拉黑');
    if (act === 'block') {
      db.prepare('INSERT INTO v113_device_bans(device_id_hash, reason, banned_by, created_at) VALUES (?,?,?,?) ON CONFLICT(device_id_hash) DO UPDATE SET reason=excluded.reason, banned_by=excluded.banned_by')
        .run(r.device_id_hash, S((req.body || {}).reason, 200), req.admin.id, Date.now());
      db.prepare('UPDATE device_reports SET banned=1 WHERE device_id_hash=?').run(r.device_id_hash);
    } else {
      db.prepare('DELETE FROM v113_device_bans WHERE device_id_hash=?').run(r.device_id_hash);
      db.prepare('UPDATE device_reports SET banned=0 WHERE device_id_hash=?').run(r.device_id_hash);
    }
    audit(req, 'device_' + act, 'device', r.device_id_hash.slice(0, 16), {});
    ok(res, { banned: act === 'block' });
  });
}
adminRouter.post('/v113/cooldown/records/:id/release', requireAnyPerm('security', 'system'), (req, res) => {
  // 冷却在内存态，提前解除=清对应键（记录 id 仅作审计锚点）
  cooldownState.clear();
  audit(req, 'cooldown_release', 'cooldown', S(req.params.id, 40), {});
  ok(res, { released: true });
});
adminRouter.get('/v113/audit/export.csv', requireAnyPerm('security', 'logs'), (req, res) => {
  const rows = db.prepare('SELECT * FROM v113_audit ORDER BY id DESC LIMIT 20000').all();
  sendCsv(req, res, 'v113-audit.csv', ['id', '管理员', '动作', '对象类型', '对象', '详情', 'IP', '时间'],
    rows.map(r => [r.id, r.actor_id || '', r.action, r.target_type || '', r.target_id || '',
      r.detail || '', r.ip || '', new Date(r.created_at).toLocaleString('zh-CN')]), 'audit_export');
});

function clearCooldownFor(account) {
  for (const scope of ['login', 'register', 'face', 'captcha', 'reset']) {
    for (const g of ['user', 'ip', 'device']) {
      cooldownState.delete(sha256('v113-cd:' + scope + ':' + g + ':' + S(account, 120).trim().toLowerCase()));
    }
  }
}
module.exports = { userRouter, adminRouter, cooldownMiddleware, clearCooldownFor, init, purgeFaceData,
  recordFaceVerify, recordLoginHistory, recordDeviceReport, syncFaceBackup, faceSyncStatus,
  ACCEL_CATALOG, ACCEL_TIERS, POSES,
  _test: { parseImage, sanitizeReport, cooldownConfig, accelConfig, pushConfig, getConfig, setConfig, FACE_PHOTO_DIR, FACE_PHOTO_BACKUP_DIR } };

/* 父级挂载建议（server.js，精确行）：
 *   const v113 = require('./routes/v113');
 *   // 冷却须在对应路由之前（紧挨现有 tierLimit/rateLimit 行后）：
 *   app.use('/api/auth/login', v113.cooldownMiddleware('login'));
 *   app.use('/api/auth/register', v113.cooldownMiddleware('register'));
 *   app.use('/api/face/login', v113.cooldownMiddleware('face'));
 *   app.use('/api/face/verify', v113.cooldownMiddleware('face'));
 *   app.use('/api/account/email/send-code', v113.cooldownMiddleware('captcha'));       // 路径以 email.js 实际验证码路由为准
 *   app.use('/api/account/email/reset', v113.cooldownMiddleware('reset'));  // 同上
 *   // 四姿态原图 4 张 dataUrl 可能超过全局 express.json 2mb，须在全局解析前给该路径放大上限（同 /api/backup 口径）：
 *   app.use('/api/v113/face/photos', require('./middleware/auth').auth, express.json({ limit: '12mb' }));
 *   // 用户端（extras 全局鉴权之前，与 perf121 相邻）：
 *   app.use('/api', v113.userRouter);
 *   // 后台（主 admin 路由之前，与 perf121.adminRouter 相邻）：
 *   app.use('/admin/api', v113.adminRouter);
 * 人脸报表/登录历史落库（可选但推荐）：在 face.js verify/login/pay 结果处调
 *   require('./v113').recordFaceVerify(req, { userId, purpose, ok, reason, durationMs, score });
 * 在 auth.js 登录成功/失败处调
 *   require('./v113').recordLoginHistory(req, { userId, account, result, reason, body: req.body });
 */
