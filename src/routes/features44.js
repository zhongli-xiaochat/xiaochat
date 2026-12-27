/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (44) 后台批量上传：批量视频→快刷（官方号发布）/ 批量歌曲→音乐库。
   鉴权：adminAuth（后台 JWT + role admin/owner），与 admin.js 的 permGuard 口径一致地
   再按路由查细粒度权限：视频归「live」、歌曲归「live」（音乐/快刷同属生活服务域）。
   文件：复用 upload.js 同款 multer 磁盘存储 + 文件头校验 + upload_ledger 台账，
   落盘目录与 /api/upload 完全一致（uploads/video、uploads/file），URL 形式一致。
   官方号取法：users.official=1 的账号（后台「官方号管理」维护，admin.js /officials）；
   有多个时取 id 最小的一个；一个都没有时回退为管理员本人账号（响应里 official_fallback=1 标明）。 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');

const router = express.Router();
router.use(adminAuth);
router.use((req, res, next) => {
  if (!hasPerm(req.admin, 'live')) return res.status(403).json({ code: 403, msg: require('../middleware/admin-auth').permDeniedMsg('live') });
  next();
});

const UPLOAD_ROOT = path.join(__dirname, '../../uploads');
const VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.mkv'];
const AUDIO_EXTS = ['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.flac'];

function makeUpload(subDir, exts, maxMB) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(UPLOAD_ROOT, subDir);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 10) + ext);
    },
  });
  return multer({
    storage,
    limits: { fileSize: maxMB * 1024 * 1024, files: 20 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!exts.includes(ext)) return cb(new Error('不支持的文件格式：' + ext));
      cb(null, true);
    },
  });
}
const upVideos = makeUpload('video', VIDEO_EXTS, 100);
const upAudios = makeUpload('file', AUDIO_EXTS, 50);

function officialAccount(adminId) {
  const row = db.prepare('SELECT id, username FROM users WHERE official=1 ORDER BY id ASC LIMIT 1').get();
  if (row) return { user_id: row.id, username: row.username, fallback: false };
  const me = db.prepare('SELECT id, username FROM users WHERE id=?').get(adminId);
  return { user_id: adminId, username: me ? me.username : '', fallback: true };
}

/* 逐文件后处理：文件头校验（与 upload.js 同口径）+ 台账；不合格删文件并回报该项失败，不连累整批 */
function settleFile(req, subDir, file, ownerId) {
  const { checkMagic } = require('../utils/file');
  const ext = path.extname(file.filename).toLowerCase();
  if (!checkMagic(file.path, ext)) {
    try { fs.unlinkSync(file.path); } catch {}
    return { ok: false, msg: '文件内容与格式不符，已拒绝' };
  }
  const url = '/uploads/' + subDir + '/' + file.filename;
  db.prepare('INSERT INTO upload_ledger (user_id, url, size, created_at) VALUES (?,?,?,?)')
    .run(ownerId, url, file.size, Date.now());
  return { ok: true, url };
}

function runMulter(mw, req, res) {
  return new Promise(resolve => {
    mw(req, res, err => resolve(err || null));
  });
}

/* ---------- ① 批量上传视频到快刷 ----------
   POST /api/f44/batch/videos   multipart/form-data
   files: files[]（字段名 files，可多选，最多 20 个，单个 ≤100MB）
   fields: captions —— JSON 数组字符串，与 files 一一对应：[{content, title?, tags?[]}]，缺省用文件名做文案
   发布：以官方号 user_id 写 moments（channel='kuaishuai', visibility='public'），并入视频转码队列。
   响应：{ official_user_id, official_fallback, total, ok_count, results:[{name, ok, moment_id?, url?, msg?}] } */
router.post('/batch/videos', async (req, res) => {
  const err = await runMulter(upVideos.array('files', 20), req, res);
  if (err) return res.status(400).json({ msg: err.message });
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ msg: '没有收到视频文件（字段名 files）' });
  let captions = [];
  try { captions = JSON.parse(req.body.captions || '[]'); } catch { captions = []; }
  const off = officialAccount(req.admin.id);
  const results = [];
  files.forEach((f, i) => {
    const cap = captions[i] || {};
    const s = settleFile(req, 'video', f, off.user_id);
    if (!s.ok) { results.push({ name: f.originalname, ok: false, msg: s.msg }); return; }
    try { const v = require('../utils/video'); v.enqueue(s.url, off.user_id); } catch {}
    const content = String(cap.content || cap.title || f.originalname.replace(/\.[^.]+$/, '')).slice(0, 2000);
    const title = String(cap.title || '').slice(0, 60);
    const tags = Array.isArray(cap.tags) ? cap.tags.map(t => String(t).trim().slice(0, 16)).filter(Boolean).slice(0, 6) : [];
    const info = db.prepare(`INSERT INTO moments (user_id, content, title, tags, images, videos, visibility, anonymous, created_at, story_until, channel)
      VALUES (?,?,?,?, '[]', ?, 'public', 0, ?, 0, 'kuaishuai')`)
      .run(off.user_id, content, title, JSON.stringify(tags), JSON.stringify([s.url]), Date.now());
    results.push({ name: f.originalname, ok: true, moment_id: Number(info.lastInsertRowid), url: s.url });
  });
  res.json({ official_user_id: off.user_id, official_username: off.username, official_fallback: off.fallback, total: files.length, ok_count: results.filter(r => r.ok).length, results });
});

/* ---------- ② 批量上传歌曲到音乐库 ----------
   POST /api/f44/batch/songs   multipart/form-data
   files: files[]（字段名 files，最多 20 个，单个 ≤50MB，mp3/m4a/aac/ogg/wav/flac）
   fields: metas —— JSON 数组字符串，与 files 一一对应：[{title?, artist?, lrc?}]，缺省标题=文件名、歌手空
   入库：songs 表（features32 音乐库同一张表），user_id=管理员本人（上传者口径与 f32 一致）。
   响应：{ total, ok_count, results:[{name, ok, song_id?, url?, title?, artist?, msg?}] } */
router.post('/batch/songs', async (req, res) => {
  const err = await runMulter(upAudios.array('files', 20), req, res);
  if (err) return res.status(400).json({ msg: err.message });
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ msg: '没有收到音频文件（字段名 files）' });
  let metas = [];
  try { metas = JSON.parse(req.body.metas || '[]'); } catch { metas = []; }
  const results = [];
  files.forEach((f, i) => {
    const meta = metas[i] || {};
    const s = settleFile(req, 'file', f, req.admin.id);
    if (!s.ok) { results.push({ name: f.originalname, ok: false, msg: s.msg }); return; }
    const title = String(meta.title || f.originalname.replace(/\.[^.]+$/, '')).slice(0, 80);
    const artist = String(meta.artist || '').slice(0, 60);
    const info = db.prepare('INSERT INTO songs(user_id, title, artist, url, lrc, created_at) VALUES (?,?,?,?,?,?)')
      .run(req.admin.id, title, artist, s.url, String(meta.lrc || '').slice(0, 20000), Date.now());
    results.push({ name: f.originalname, ok: true, song_id: Number(info.lastInsertRowid), url: s.url, title, artist });
  });
  res.json({ total: files.length, ok_count: results.filter(r => r.ok).length, results });
});

module.exports = router;
