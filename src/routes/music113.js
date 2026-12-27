/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.13.0) 独立音乐模块：上传/播放(Range)/歌单/点赞收藏/评论/历史/下载 + 后台管理。
 * 挂载（父级在 server.js 负责，本文件不改其他文件；与 v113.js 同口径，路径前缀在本文件内）：
 *   const music113 = require('./routes/music113');
 *   app.use('/api', music113.userRouter);        // /api/music113/*
 *   app.use('/admin/api', music113.adminRouter); // /admin/api/music113/*（须挂主 admin 路由之前，自带鉴权）
 *   无需为本模块放大 express.json 上限：上传走 multipart（multer，同 upload.js），不走 JSON。
 * 约定（与现有代码一致）：
 *   - 响应 { code:0, msg:'ok', data }；错误 { code:<http>, msg }（同 v113/perf121）。
 *   - 用户鉴权 middleware/auth.auth（req.userId）；后台 adminAuth（req.admin），站长恒放行，
 *     权限名沿用 PERM_CATALOG（content/system/siteset/dashboard/security/logs），
 *     无 admin_permissions 记录 = 零权限（admin-auth 现行口径）。
 *   - 审计双写 music_audit + utils/admin-log.writeLog（哈希链）；风控命中写 music_risk_logs。
 * 存储：<项目根>/data/music/{files,covers,cache,.tmp}/（data/ 不在 public/、不是 /uploads 静态目录，
 *   无静态直达路径；只能经鉴权接口取流/封面/下载）。DB 只存相对路径（files/<随机名>.<ext>）。
 * 转码（如实说明）：运行时探测 ffmpeg（同 utils/video 口径）。
 *   - 有 ffmpeg 且后台 allow_transcode=1：standard/high/hd 按后台码率转 MP3 并缓存到 cache/，
 *     之后 Range 拖进度走缓存文件；lossless 永远回原文件（不做假无损）；
 *     源文件为有损且码率已低于目标档时不升采样，回原文件并标注 actual_quality='original'。
 *   - 无 ffmpeg / 转码失败 / 后台关闭转码：回原文件，响应头 X-Music-Actual-Quality=original，
 *     X-Music-Transcoded=0；接口 /config 与歌曲详情带 transcoder_available 供前端如实展示。
 * 限速：仓库内无 v113b 限速模块（已核查），故默认不限速；后台 stream_rate_kbps>0 时启用
 *   本文件内置令牌桶节流（同 features25 口径），0=不限。
 * 播放鉴权：Bearer 头，或签名 URL（?mu=&mexp=&mt=，HMAC 短期签名，供 <audio>/<img> 直用，
 *   不把用户 JWT 放进 URL）。列表/详情直接返回带签名的 stream_url/cover_url。
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { Transform } = require('stream');
const multer = require('multer');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const V = require('../utils/validate'); // (v1.16.0·①)
const { cloneJson } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

/* ================= 存储目录与建表（模块加载即建，init 可重复调用） ================= */
const MUSIC_DIR = path.join(__dirname, '../../data/music');
const FILES_DIR = path.join(MUSIC_DIR, 'files');
const COVERS_DIR = path.join(MUSIC_DIR, 'covers');
const CACHE_DIR = path.join(MUSIC_DIR, 'cache');
const TMP_DIR = path.join(MUSIC_DIR, '.tmp');
function init() {
  for (const d of [MUSIC_DIR, FILES_DIR, COVERS_DIR, CACHE_DIR, TMP_DIR]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch {}
  }
  db.exec(`
CREATE TABLE IF NOT EXISTS music_songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uploader_id INTEGER NOT NULL,
  title TEXT DEFAULT '', artist TEXT DEFAULT '', album TEXT DEFAULT '',
  cover_path TEXT DEFAULT '', file_path TEXT DEFAULT '',
  format TEXT DEFAULT '', size INTEGER DEFAULT 0, duration REAL DEFAULT 0,
  bitrate INTEGER DEFAULT 0,
  hash TEXT DEFAULT '', lrc TEXT DEFAULT '',
  status TEXT DEFAULT 'ok',
  play_count INTEGER DEFAULT 0, like_count INTEGER DEFAULT 0,
  fav_count INTEGER DEFAULT 0, comment_count INTEGER DEFAULT 0, download_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_music_songs_status ON music_songs(status, id);
CREATE INDEX IF NOT EXISTS idx_music_songs_uploader ON music_songs(uploader_id, id);
CREATE INDEX IF NOT EXISTS idx_music_songs_hash ON music_songs(hash);
CREATE INDEX IF NOT EXISTS idx_music_songs_artist ON music_songs(artist);
CREATE INDEX IF NOT EXISTS idx_music_songs_album ON music_songs(album);
CREATE TABLE IF NOT EXISTS music_playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, name TEXT DEFAULT '', description TEXT DEFAULT '',
  cover_path TEXT DEFAULT '', is_public INTEGER DEFAULT 1, status TEXT DEFAULT 'ok',
  play_count INTEGER DEFAULT 0, like_count INTEGER DEFAULT 0, fav_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_music_playlists_user ON music_playlists(user_id, id);
CREATE INDEX IF NOT EXISTS idx_music_playlists_pub ON music_playlists(is_public, status, id);
CREATE TABLE IF NOT EXISTS music_playlist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  playlist_id INTEGER NOT NULL, song_id INTEGER NOT NULL,
  sort INTEGER DEFAULT 0, added_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(playlist_id, song_id)
);
CREATE INDEX IF NOT EXISTS idx_music_pl_items ON music_playlist_items(playlist_id, sort, id);
CREATE INDEX IF NOT EXISTS idx_music_pl_items_song ON music_playlist_items(song_id);
CREATE TABLE IF NOT EXISTS music_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, target_type TEXT NOT NULL, target_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL, UNIQUE(user_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_music_likes_target ON music_likes(target_type, target_id);
CREATE TABLE IF NOT EXISTS music_favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, target_type TEXT NOT NULL, target_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL, UNIQUE(user_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_music_favs_target ON music_favorites(target_type, target_id);
CREATE TABLE IF NOT EXISTS music_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id INTEGER NOT NULL, user_id INTEGER NOT NULL, content TEXT DEFAULT '',
  like_count INTEGER DEFAULT 0, status TEXT DEFAULT 'ok',
  created_at INTEGER NOT NULL, updated_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_music_comments_song ON music_comments(song_id, status, id);
CREATE TABLE IF NOT EXISTS music_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, song_id INTEGER NOT NULL,
  play_count INTEGER DEFAULT 0, last_played_at INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(user_id, song_id)
);
CREATE INDEX IF NOT EXISTS idx_music_history_user ON music_history(user_id, last_played_at);
CREATE TABLE IF NOT EXISTS music_play_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0, song_id INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_music_play_logs_t ON music_play_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_music_play_logs_song ON music_play_logs(song_id, created_at);
CREATE TABLE IF NOT EXISTS music_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, song_id INTEGER NOT NULL, size INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_music_downloads_user ON music_downloads(user_id, created_at);
CREATE TABLE IF NOT EXISTS music_config (
  key TEXT PRIMARY KEY, value TEXT DEFAULT '', updated_by INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS music_risk_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0, type TEXT DEFAULT '', detail TEXT DEFAULT '',
  hash TEXT DEFAULT '', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_music_risk_t ON music_risk_logs(created_at);
CREATE TABLE IF NOT EXISTS music_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT DEFAULT 'admin', actor_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', target_type TEXT DEFAULT '', target_id TEXT DEFAULT '',
  detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_music_audit_t ON music_audit(created_at);
`);
  // 启动清扫 24 小时前的上传残留临时文件
  try {
    for (const f of fs.readdirSync(TMP_DIR)) {
      const p = path.join(TMP_DIR, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(p);
    }
  } catch {}
}
init();

/* ================= 通用小工具（同 v113 口径） ================= */
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) err(res, 500, '服务器内部错误：' + (e && e.message || e));
});
const S = (v, n = 200) => V.cleanText(v, n); // (v1.16.0·①) 去控制符/零宽/换行，对象/数组/null 不落库成 '[object Object]'/'null'
const N = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const idOf = req => Math.floor(Number(req.params.id)) || 0;
function pageOf(req, defSize = 20, maxSize = 100) {
  const page = V.clampInt(req.query.page, 1, 1000000, 1); // (v1.16.0·①) page=1e999 不再 offset=Infinity
  const size = V.clampInt(req.query.size, 1, maxSize, defSize);
  return { page, size, offset: (page - 1) * size };
}
function audit(req, action, targetType, targetId, detail) {
  const isAdmin = !!(req && req.admin);
  const actorId = isAdmin ? req.admin.id : (req && req.userId) || 0;
  try {
    db.prepare('INSERT INTO music_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(isAdmin ? 'admin' : 'user', actorId, S(action, 60), S(targetType, 40), S(targetId, 80),
        JSON.stringify(detail || {}).slice(0, 2000), (req && req.ip) || '', Date.now());
  } catch {}
  if (isAdmin) { try { writeLog(actorId, 'music_' + action, targetType || '', Number(targetId) || 0, detail || {}, req.ip); } catch {} }
}
function risk(req, type, detail, hash) {
  try {
    db.prepare('INSERT INTO music_risk_logs(user_id, type, detail, hash, ip, created_at) VALUES (?,?,?,?,?,?)')
      .run((req && req.userId) || 0, S(type, 40), S(detail, 500), S(hash, 80), (req && req.ip) || '', Date.now());
  } catch {}
}
function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return err(res, 403, permDeniedMsg(perms[0]), { perm: perms[0] });
  };
}
function txn(fn) {
  // (v1.16.0·①) BEGIN IMMEDIATE + 可重入 SAVEPOINT：嵌套调用旧版 BEGIN 抛错后误回滚外层
  return V.withTxn(db, fn);
}
const likeEsc = s => String(s).replace(/[\\%_]/g, c => '\\' + c);
const dayStart = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const randName = () => Date.now().toString(36) + '-' + crypto.randomBytes(9).toString('hex');
/* DB 相对路径 -> 绝对路径，强制落在 MUSIC_DIR 内防穿越 */
function safeMusicPath(rel) {
  if (!rel) return null;
  const p = path.resolve(MUSIC_DIR, String(rel));
  return p.startsWith(MUSIC_DIR + path.sep) ? p : null;
}
function unlinkQuiet(p) { if (p) { try { fs.unlinkSync(p); } catch {} } }
function sensitiveHit(text, uid, scene) {
  try { return require('../utils/words').hitSensitive(text, { userId: uid || 0, scene }); } catch { return false; }
}

/* ================= 配置（music_config kv，默认值在代码里） ================= */
const QUALITIES = ['standard', 'high', 'hd', 'lossless'];
const DEFAULT_CONFIG = {
  enabled: 1,               // 音乐总开关
  upload_enabled: 1,        // 上传开关
  comment_enabled: 1,       // 评论开关
  download_enabled: 1,      // 下载/离线缓存开关
  review_required: 0,       // 1=新上传进 pending 待后台审核，0=直接 ok
  upload_max_mb: 2048, /* v1.23.41 高清原音频大文件 */        // 单文件上限
  cover_max_mb: 5,
  daily_upload_limit: 20,   // 单人单日上传数，0=不限
  dedupe_mode: 'reject',    // reject=哈希重复拒绝 / review=允许但转 pending / off=不去重
  qualities: { standard: 128, high: 192, hd: 320, lossless: 0 }, // kbps，lossless=原文件
  default_quality: 'high',
  allow_transcode: 1,
  transcode_cache_max_mb: 1024,
  rank_by: 'mixed',         // play / like / fav / mixed
  download_daily_limit: 50, // 单人单日下载数，0=不限
  download_max_mb: 0,       // 单文件下载上限，0=不限
  offline_cache_max_mb: 2048, // 客户端离线缓存上限（下发给前端执行，服务端无法直接管控端内缓存）
  stream_rate_kbps: 0,      // 播放限速，0=不限（无 v113b 时默认不限）
  sign_ttl_sec: 3600,       // 签名播放链接有效期
  max_playlists_per_user: 100,
  max_songs_per_playlist: 1000,
  comment_max_len: 500,
  yesplaymusic_enabled: 1, // (v1.23.6) YesPlayMusic 入口开关
  yesplaymusic_url: '',    // (v1.23.6) YesPlayMusic 服务地址，空=未配置降级本地音乐
};
/* (v1.23.6) YesPlayMusic 地址校验：仅 http/https、无账号密码，空=未配置 */
function normalizeYesPlayMusicUrl(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (s.length > 500) return null;
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    return u.href.replace(/\/+$/, '');
  } catch { return null; }
}
function getConfig() {
  const cfg = cloneJson(DEFAULT_CONFIG);
  try {
    for (const r of db.prepare('SELECT key, value FROM music_config').all()) {
      if (!(r.key in DEFAULT_CONFIG)) continue;
      try { cfg[r.key] = JSON.parse(r.value); } catch { cfg[r.key] = r.value; }
    }
  } catch {}
  cfg.qualities = { ...DEFAULT_CONFIG.qualities, ...(cfg.qualities || {}), lossless: 0 };
  if (!QUALITIES.includes(cfg.default_quality)) cfg.default_quality = 'high';
  if (!['play', 'like', 'fav', 'mixed'].includes(cfg.rank_by)) cfg.rank_by = 'mixed';
  if (!['reject', 'review', 'off'].includes(cfg.dedupe_mode)) cfg.dedupe_mode = 'reject';
  cfg.yesplaymusic_url = normalizeYesPlayMusicUrl(cfg.yesplaymusic_url) || '';
  return cfg;
}
function sanitizeConfigPatch(body) {
  const b = body || {};
  const out = {};
  const boolKeys = ['enabled', 'upload_enabled', 'comment_enabled', 'download_enabled', 'review_required', 'allow_transcode', 'yesplaymusic_enabled'];
  for (const k of boolKeys) if (b[k] != null) out[k] = Number(b[k]) ? 1 : 0;
  const numKeys = {
    upload_max_mb: [1, 8192], cover_max_mb: [1, 20], daily_upload_limit: [0, 10000],
    transcode_cache_max_mb: [0, 102400], download_daily_limit: [0, 100000],
    download_max_mb: [0, 500], offline_cache_max_mb: [0, 102400],
    stream_rate_kbps: [0, 100000], sign_ttl_sec: [60, 86400],
    max_playlists_per_user: [1, 10000], max_songs_per_playlist: [1, 100000],
    comment_max_len: [10, 5000],
  };
  for (const [k, [lo, hi]] of Object.entries(numKeys)) {
    if (b[k] != null) out[k] = Math.floor(N(b[k], lo, hi, DEFAULT_CONFIG[k]));
  }
  if (b.dedupe_mode != null && ['reject', 'review', 'off'].includes(b.dedupe_mode)) out.dedupe_mode = b.dedupe_mode;
  if (b.rank_by != null && ['play', 'like', 'fav', 'mixed'].includes(b.rank_by)) out.rank_by = b.rank_by;
  if (b.default_quality != null && QUALITIES.includes(b.default_quality)) out.default_quality = b.default_quality;
  if (b.yesplaymusic_url != null) { const u = normalizeYesPlayMusicUrl(b.yesplaymusic_url); if (u !== null) out.yesplaymusic_url = u; }
  if (b.qualities && typeof b.qualities === 'object') {
    const q = {};
    for (const k of ['standard', 'high', 'hd']) {
      if (b.qualities[k] != null) q[k] = Math.floor(N(b.qualities[k], 32, 320, DEFAULT_CONFIG.qualities[k]));
    }
    out.qualities = { ...getConfig().qualities, ...q, lossless: 0 };
  }
  return out;
}
function setConfigPatch(patch, adminId) {
  const stmt = db.prepare(`INSERT INTO music_config(key, value, updated_by, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`);
  txn(() => { for (const [k, v] of Object.entries(patch)) stmt.run(k, JSON.stringify(v), adminId || 0, Date.now()); });
}

/* ================= ffmpeg 探测（同 utils/video 口径） ================= */
let ffmpegOk = false;
execFile('ffmpeg', ['-version'], err => { ffmpegOk = !err; });
let ffprobeOk = false;
execFile('ffprobe', ['-version'], err => { ffprobeOk = !err; });
const transcoderAvailable = () => ffmpegOk && !!getConfig().allow_transcode;

/* ================= 签名播放链接（<audio>/<img> 无法带 Bearer 头） ================= */
const signHmac = data => crypto.createHmac('sha256', String(JWT_SECRET)).update('music113:' + data).digest('base64url');
function signedUrl(kind, songId, uid, cfg) {
  const exp = Math.floor(Date.now() / 1000) + Math.floor(N(cfg && cfg.sign_ttl_sec, 60, 86400, 3600));
  const mt = signHmac(kind + ':' + songId + ':' + uid + ':' + exp);
  return '/api/music113/songs/' + songId + '/' + kind + '?mu=' + uid + '&mexp=' + exp + '&mt=' + mt;
}
/* 流/封面/下载鉴权：Bearer 头（走完整 auth，含封禁/冻结口径）或签名 URL 二选一 */
function mediaAuth(kind) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) return auth(req, res, next);
    const uid = Math.floor(Number(req.query.mu)) || 0;
    const exp = Math.floor(Number(req.query.mexp)) || 0;
    const mt = String(req.query.mt || '');
    const songId = idOf(req);
    if (!uid || !exp || exp * 1000 < Date.now() || !mt) return err(res, 401, '未登录或播放链接已过期');
    const expect = signHmac(kind + ':' + songId + ':' + uid + ':' + exp);
    const a = Buffer.from(mt), b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return err(res, 401, '播放链接签名无效');
    const u = db.prepare('SELECT id, status FROM users WHERE id=?').get(uid);
    if (!u || u.status !== 'active') return err(res, 403, '账号不可用');
    req.userId = uid;
    next();
  };
}

/* ================= 行输出与可见性 ================= */
const SONG_SELECT = `SELECT s.*, u.username AS uploader_name, u.avatar AS uploader_avatar
  FROM music_songs s LEFT JOIN users u ON u.id = s.uploader_id`;
const PLAYLIST_SELECT = `SELECT p.*, u.username AS owner_name, u.avatar AS owner_avatar,
  (SELECT COUNT(*) FROM music_playlist_items i WHERE i.playlist_id = p.id) AS song_count
  FROM music_playlists p LEFT JOIN users u ON u.id = p.user_id`;
function flagsFor(uid, targetType, ids) {
  const liked = new Set(), faved = new Set();
  if (!uid || !ids.length) return { liked, faved };
  const ph = ids.map(() => '?').join(',');
  for (const r of db.prepare(`SELECT target_id FROM music_likes WHERE user_id=? AND target_type=? AND target_id IN (${ph})`).all(uid, targetType, ...ids)) liked.add(r.target_id);
  for (const r of db.prepare(`SELECT target_id FROM music_favorites WHERE user_id=? AND target_type=? AND target_id IN (${ph})`).all(uid, targetType, ...ids)) faved.add(r.target_id);
  return { liked, faved };
}
function songOut(row, uid, cfg, flags, withLrc) {
  if (!row) return null;
  const out = {
    id: row.id, uploader_id: row.uploader_id, uploader_name: row.uploader_name || '',
    uploader_avatar: row.uploader_avatar || '',
    title: row.title, artist: row.artist, album: row.album,
    format: row.format, size: row.size, duration: row.duration, bitrate: row.bitrate || 0,
    status: row.status, play_count: row.play_count, like_count: row.like_count,
    fav_count: row.fav_count, comment_count: row.comment_count, download_count: row.download_count,
    has_cover: !!row.cover_path, has_lrc: !!row.lrc,
    liked: flags ? (flags.liked.has(row.id) || flags.faved.has(row.id)) : false, /* v1.23.45 我喜欢=点赞∪收藏，旧数据不丢 */
    faved: flags ? (flags.liked.has(row.id) || flags.faved.has(row.id)) : false,
    cover_url: row.cover_path ? signedUrl('cover', row.id, uid, cfg) : '',
    stream_url: signedUrl('stream', row.id, uid, cfg),
    created_at: row.created_at, updated_at: row.updated_at,
  };
  if (withLrc) out.lrc = row.lrc || '';
  return out;
}
function songsOut(rows, uid, cfg) {
  const flags = flagsFor(uid, 'song', rows.map(r => r.id));
  return rows.map(r => songOut(r, uid, cfg, flags, false));
}
function playlistOut(row, uid, flags) {
  if (!row) return null;
  return {
    id: row.id, user_id: row.user_id, owner_name: row.owner_name || '', owner_avatar: row.owner_avatar || '',
    name: row.name, description: row.description, cover_path: row.cover_path || '',
    is_public: row.is_public, status: row.status, song_count: row.song_count || 0,
    play_count: row.play_count, like_count: row.like_count, fav_count: row.fav_count,
    liked: flags ? flags.liked.has(row.id) : false,
    faved: flags ? flags.faved.has(row.id) : false,
    share_path: '/music/playlists/' + row.id,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}
function playlistsOut(rows, uid) {
  const flags = flagsFor(uid, 'playlist', rows.map(r => r.id));
  return rows.map(r => playlistOut(r, uid, flags));
}
const getSong = id => db.prepare(SONG_SELECT + ' WHERE s.id=?').get(id);
const getPlaylist = id => db.prepare(PLAYLIST_SELECT + ' WHERE p.id=?').get(id);
/* 歌曲可见：ok 人人可见；pending 仅上传者；offline 仅上传者看信息（播放另行拦截） */
const songVisible = (row, uid) => !!row && (row.status === 'ok' || row.uploader_id === uid);
const playlistVisible = (row, uid) => !!row && (row.user_id === uid || (row.is_public && row.status === 'ok'));

/* ================= 格式魔数校验（扩展名必须与真实内容一致） ================= */
const AUDIO_FORMATS = ['mp3','flac','wav','aac','m4a','ogg','opus','ape','aiff','aif','wma','alac']; /* v1.23.41 全格式原声不转码 */
const MIME = { mp3:'audio/mpeg',flac:'audio/flac',wav:'audio/wav',aac:'audio/aac',m4a:'audio/mp4',ogg:'audio/ogg',opus:'audio/opus',ape:'audio/x-ape',aiff:'audio/aiff',aif:'audio/aiff',wma:'audio/x-ms-wma',alac:'audio/mp4' };
function detectAudioFormat(buf) {
  if (!buf || buf.length < 12) return '';
  const ascii = (a, b) => buf.toString('ascii', a, b);
  if (ascii(0,4)==='fLaC')return 'flac'; if(ascii(0,4)==='OggS')return 'ogg'; if(ascii(0,3)==='MAC')return 'ape'; if(ascii(0,4)==='FORM'&&(ascii(8,12)==='AIFF'||ascii(8,12)==='AIFC'))return 'aiff'; if(buf[0]===0x30&&buf[1]===0x26&&buf[2]===0xb2&&buf[3]===0x75)return 'wma';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (['M4A ', 'M4B ', 'M4P ', 'mp42', 'isom', 'iso2', 'dash'].includes(brand)) return 'm4a';
    return '';
  }
  if (ascii(0, 3) === 'ID3') return 'mp3';
  // ADTS AAC：同步字 0xFFF 且 layer 位为 00（须在 MP3 帧同步判定之前）
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac';
  // MP3 帧同步：0xFFE* 且 layer 位非 00
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0) return 'mp3';
  return '';
}
function detectImageExt(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}
function headBytes(filePath, n = 64) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(n);
    const read = fs.readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, read);
  } finally { fs.closeSync(fd); }
}
function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    s.on('data', c => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}
/* ffprobe 探时长/码率/流类型；无 ffprobe 或失败返回 null（只靠魔数放行，不阻断上传） */
function probeAudio(filePath) {
  return new Promise(resolve => {
    if (!ffprobeOk) return resolve(null);
    execFile('ffprobe', ['-v', 'error', '-show_entries',
      'stream=codec_type,codec_name,disposition:stream_disposition=attached_pic:format=duration,bit_rate',
      '-of', 'json', filePath], { timeout: 15000 }, (e, stdout) => {
      if (e) return resolve(null);
      try {
        const j = JSON.parse(stdout);
        const streams = j.streams || [];
        const hasAudio = streams.some(s => s.codec_type === 'audio');
        const hasVideo = streams.some(s => s.codec_type === 'video' &&
          !(s.disposition && s.disposition.attached_pic));
        resolve({
          hasAudio, hasVideo,
          duration: Number(j.format && j.format.duration) || 0,
          bitrate: Math.round((Number(j.format && j.format.bit_rate) || 0) / 1000),
        });
      } catch { resolve(null); }
    });
  });
}

/* ================= 转码缓存与文件服务（Range / 限速） ================= */
const transcodeInflight = new Map();
function pruneTranscodeCache(cfg) {
  const maxBytes = (cfg.transcode_cache_max_mb || 0) * 1024 * 1024;
  if (!maxBytes) return;
  try {
    const files = fs.readdirSync(CACHE_DIR).map(f => {
      const p = path.join(CACHE_DIR, f);
      const st = fs.statSync(p);
      return { p, size: st.size, mtime: st.mtimeMs };
    }).sort((a, b) => a.mtime - b.mtime);
    let total = files.reduce((s, f) => s + f.size, 0);
    for (const f of files) {
      if (total <= maxBytes) break;
      unlinkQuiet(f.p);
      total -= f.size;
    }
  } catch {}
}
function transcodeTo(song, quality, kbps, cfg) {
  const out = path.join(CACHE_DIR, song.id + '-' + quality + '.mp3');
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return Promise.resolve(out);
  const key = song.id + ':' + quality;
  if (transcodeInflight.has(key)) return transcodeInflight.get(key);
  const src = safeMusicPath(song.file_path);
  const job = new Promise(resolve => {
    if (!src || !fs.existsSync(src)) return resolve(null);
    const tmp = out + '.tmp-' + crypto.randomBytes(4).toString('hex');
    execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-vn',
      '-codec:a', 'libmp3lame', '-b:a', kbps + 'k', '-f', 'mp3', tmp],
      { timeout: 120000 }, e => {
        if (e || !fs.existsSync(tmp) || !fs.statSync(tmp).size) { unlinkQuiet(tmp); return resolve(null); }
        try { if (!db.prepare('SELECT id FROM music_songs WHERE id=?').get(song.id)) { unlinkQuiet(tmp); return resolve(null); } } catch {} // (v1.16.0·①) 转码期间删歌不复活缓存孤儿
        try { fs.renameSync(tmp, out); } catch { unlinkQuiet(tmp); return resolve(null); }
        pruneTranscodeCache(cfg);
        resolve(out);
      });
  }).finally(() => transcodeInflight.delete(key));
  transcodeInflight.set(key, job);
  return job;
}
function clearSongCache(songId) {
  try {
    for (const f of fs.readdirSync(CACHE_DIR)) {
      if (f.startsWith(songId + '-')) unlinkQuiet(path.join(CACHE_DIR, f));
    }
  } catch {}
}
/* 解析 Range 头 -> {start,end} | 'invalid' | null(无 Range) */
function parseRange(req, size) {
  const h = req.headers.range;
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h).trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start, end;
  if (m[1] === '') { // 后缀范围 bytes=-N
    const n = Number(m[2]);
    if (!n) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return 'invalid';
  return { start, end };
}
const rangeStartsAtZero = req => {
  const h = req.headers.range;
  if (!h) return true;
  const m = /^bytes=(\d*)-/.exec(String(h).trim());
  return !!m && (m[1] === '' || Number(m[1]) === 0);
};
/* 令牌桶节流（同 features25 口径），stream_rate_kbps>0 时启用 */
function makeThrottle(rateKbps) {
  const bps = Math.max(1, rateKbps) * 1024;
  let windowStart = Date.now();
  let sentInWindow = 0;
  const stream = new Transform({
    transform(chunk, enc, cb) {
      let off = 0;
      const step = () => {
        if (stream.destroyed) return; // (v1.16.0·①生命周期) 客户端断开后不再空转定时器
        const t = Date.now();
        if (t - windowStart >= 1000) { windowStart = t; sentInWindow = 0; }
        const remain = bps - sentInWindow;
        if (remain <= 0) { setTimeout(step, Math.max(10, 1000 - (t - windowStart))); return; }
        const n = Math.min(chunk.length - off, remain);
        stream.push(chunk.subarray(off, off + n));
        sentInWindow += n; off += n;
        if (off < chunk.length) setTimeout(step, 15);
        else cb();
      };
      step();
    },
  });
  return stream;
}
function sendFileRange(req, res, filePath, contentType, extraHeaders, throttleKbps) {
  let st;
  try { st = fs.statSync(filePath); } catch { return err(res, 404, '文件不存在（可能已被删除）'); }
  const size = st.size;
  if (!size) return err(res, 404, '文件为空或已损坏'); // (v1.16.0·①) 空文件旧版负区间挂连接
  const range = parseRange(req, size);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-cache');
  for (const [k, v] of Object.entries(extraHeaders || {})) res.setHeader(k, v);
  if (range === 'invalid') {
    res.setHeader('Content-Range', 'bytes */' + size);
    return res.status(416).json({ code: 416, msg: 'Range 不合法' });
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  res.status(range ? 206 : 200);
  res.setHeader('Content-Length', end - start + 1);
  if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  if (req.method === 'HEAD') return res.end();
  const rs = fs.createReadStream(filePath, { start, end });
  rs.on('error', () => { try { res.destroy(); } catch {} });
  let throttle = null; // (v1.16.0·①生命周期) 断开时读流与节流流一起销毁
  req.on('close', () => { try { rs.destroy(); } catch {} try { if (throttle) throttle.destroy(); } catch {} });
  if (throttleKbps > 0) { throttle = makeThrottle(throttleKbps); rs.pipe(throttle).pipe(res); }
  else rs.pipe(res);
}
/* 按音质档决定实际下发文件；如实标注 actual_quality / transcoded */
async function resolveQualityFile(song, quality, cfg) {
  const origPath = safeMusicPath(song.file_path);
  const orig = { filePath: origPath, contentType: MIME[song.format] || 'application/octet-stream',
    actualQuality: 'original', transcoded: false };
  if (quality === 'lossless') {
    // 无损档永远回原文件；源本身无损才标 lossless，有损源不冒充
    orig.actualQuality = ['flac', 'wav'].includes(song.format) ? 'lossless' : 'original';
    return orig;
  }
  if (!cfg.allow_transcode || !ffmpegOk) return orig;
  const kbps = Math.floor(N(cfg.qualities[quality], 32, 320, 192));
  // 有损源码率已不高于目标档：转码只会更差/假升采样，回原文件
  if (['mp3', 'aac', 'm4a'].includes(song.format) && song.bitrate > 0 && song.bitrate <= kbps) return orig;
  /* v1.23.60 首播不等整首转码：旧版 await ffmpeg 把整首 FLAC 转完才回
     第一个字节，2核机上点播放长时间无声像卡死。缓存已有才下发转码版；
     缓存未命中时后台转码供下次，当前先回可直播的原文件立即出声
     （actual_quality 如实标 original）。设备解不了的格式（ape/wma/aiff/
     alac）原文件播不了，才等转码。 */
  const cachePath = path.join(CACHE_DIR, song.id + '-' + quality + '.mp3');
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0) {
    return { filePath: cachePath, contentType: 'audio/mpeg', actualQuality: quality, transcoded: true };
  }
  const webPlayable1293 = ['mp3', 'flac', 'wav', 'aac', 'm4a', 'ogg', 'opus'].includes(song.format);
  if (webPlayable1293) {
    transcodeTo(song, quality, kbps, cfg).catch(() => {}); /* 后台预转，不堵首播 */
    return orig;
  }
  const cached = await transcodeTo(song, quality, kbps, cfg);
  if (!cached) return orig; // 转码失败如实回原文件
  return { filePath: cached, contentType: 'audio/mpeg', actualQuality: quality, transcoded: true };
}
function recordPlay(uid, songId) {
  const now = Date.now();
  txn(() => {
    db.prepare('UPDATE music_songs SET play_count=play_count+1 WHERE id=?').run(songId);
    db.prepare(`INSERT INTO music_history(user_id, song_id, play_count, last_played_at, created_at)
      VALUES (?,?,1,?,?) ON CONFLICT(user_id, song_id)
      DO UPDATE SET play_count=play_count+1, last_played_at=excluded.last_played_at`).run(uid, songId, now, now);
    db.prepare('INSERT INTO music_play_logs(user_id, song_id, created_at) VALUES (?,?,?)').run(uid, songId, now);
  });
}
function deleteSongCascade(row) {
  txn(() => {
    db.prepare("DELETE FROM music_likes WHERE target_type='song' AND target_id=?").run(row.id);
    db.prepare("DELETE FROM music_favorites WHERE target_type='song' AND target_id=?").run(row.id);
    db.prepare('DELETE FROM music_comments WHERE song_id=?').run(row.id);
    db.prepare('DELETE FROM music_history WHERE song_id=?').run(row.id);
    db.prepare('DELETE FROM music_play_logs WHERE song_id=?').run(row.id);
    db.prepare('DELETE FROM music_downloads WHERE song_id=?').run(row.id);
    db.prepare('DELETE FROM music_playlist_items WHERE song_id=?').run(row.id);
    db.prepare('DELETE FROM music_songs WHERE id=?').run(row.id);
  });
  unlinkQuiet(safeMusicPath(row.file_path));
  unlinkQuiet(safeMusicPath(row.cover_path));
  clearSongCache(row.id);
}

/* ================= 用户端 /api/music113 ================= */
const userRouter = express.Router();
/* 总开关：关闭时除公开配置外全部 503（前端靠 /config 显示关闭态） */
userRouter.use('/music113', (req, res, next) => {
  if (req.method === 'GET' && req.path === '/config') return next(); // use('/music113') 内 req.path 已剥前缀
  if (!getConfig().enabled) return err(res, 503, '音乐模块已关闭', { music_disabled: true });
  next();
});

userRouter.get('/music113/config', auth, (req, res) => {
  const cfg = getConfig();
  ok(res, {
    enabled: !!cfg.enabled, upload_enabled: !!cfg.upload_enabled,
    comment_enabled: !!cfg.comment_enabled, download_enabled: !!cfg.download_enabled,
    review_required: !!cfg.review_required,
    upload_max_mb: cfg.upload_max_mb, cover_max_mb: cfg.cover_max_mb,
    daily_upload_limit: cfg.daily_upload_limit,
    qualities: cfg.qualities, default_quality: cfg.default_quality,
    transcoder_available: transcoderAvailable(),
    download_daily_limit: cfg.download_daily_limit, download_max_mb: cfg.download_max_mb,
    offline_cache_max_mb: cfg.offline_cache_max_mb,
    formats: AUDIO_FORMATS,
    yesplaymusic: { enabled: !!cfg.yesplaymusic_enabled, configured: !!(cfg.yesplaymusic_enabled && cfg.yesplaymusic_url), url: cfg.yesplaymusic_enabled ? cfg.yesplaymusic_url : '' },
  });
});

/* ---------- 上传（multipart：file 必填，cover 可选，title/artist/album/lrc/duration 文本字段） ---------- */
function uploadPrecheck(req, res, next) {
  const cfg = getConfig();
  if (!cfg.upload_enabled) return err(res, 403, '音乐上传已关闭');
  /* v1.23.43 批量上传无大小/数量限制：不设单文件与单日上限（站长要求），
     大文件前端走分片绕反代限额，原文件不转码不压缩。 */
  if (false) {
    const c = db.prepare('SELECT COUNT(*) c FROM music_songs WHERE uploader_id=? AND created_at>=?')
      .get(req.userId, dayStart()).c;
    if (c >= cfg.daily_upload_limit) {
      risk(req, 'daily_limit', 'today=' + c + ' limit=' + cfg.daily_upload_limit);
      return err(res, 429, '今日上传已达上限（' + cfg.daily_upload_limit + ' 首），明天再来');
    }
  }
  next();
}
function makeMusicUpload(cfg) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, TMP_DIR),
    filename: (req, file, cb) => cb(null, randName() + '.tmp'),
  });
  return multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 * 1024 /* fix1288 单文件硬顶2GB防填盘 */, files: 2, fields: 10, fieldSize: 1024 * 1024, parts: 15 }, // (v1.16.0·①) 畸形 multipart 字段设限
  }).fields([{ name: 'file', maxCount: 1 }, { name: 'cover', maxCount: 1 }]);
}
userRouter.post('/music113/songs', auth, uploadPrecheck, ah(async (req, res) => {
  const cfg = getConfig();
  await new Promise((resolve, reject) => {
    makeMusicUpload(cfg)(req, res, e => (e ? reject(e) : resolve()));
  }).catch(e => {
    if (e && e.code === 'LIMIT_FILE_SIZE') {
      risk(req, 'oversize', 'multer limit ' + cfg.upload_max_mb + 'MB');
      err(res, 413, '文件过大（单文件上限 ' + cfg.upload_max_mb + 'MB）');
    } else err(res, 400, '上传解析失败：' + (e && e.message || e));
    throw Object.assign(new Error('handled'), { handled: true });
  }).catch(e => { if (!e.handled) throw e; });
  if (res.headersSent) return;
  const file = req.files && req.files.file && req.files.file[0];
  const cover = req.files && req.files.cover && req.files.cover[0];
  const cleanup = () => { if (file) unlinkQuiet(file.path); if (cover) unlinkQuiet(cover.path); };
  try {
    if (!file) return err(res, 400, '没有收到音频文件（字段名 file）');
    if (!file.size) return err(res, 400, '音频文件为空');
    if (cover && !cover.size) return err(res, 400, '封面图为空');
    /* 无大小限制 */
    const ext = path.extname(file.originalname || '').toLowerCase().replace('.', '');
    if (!AUDIO_FORMATS.includes(ext)) {
      risk(req, 'bad_format', 'ext=' + ext);
      return err(res, 400, '这个音乐格式暂时传不了：'+(ext||'未知')+'。支持 MP3/FLAC/WAV/M4A/AAC/OGG/APE/AIFF 等原文件，不转码不压缩。');
    }
    const detected = detectAudioFormat(headBytes(file.path));
    if (!detected || detected !== ext) {
      risk(req, 'bad_format', 'ext=' + ext + ' detected=' + (detected || 'none'));
      if(!(ext==='opus'&&detected==='ogg')&&!(ext==='aif'&&detected==='aiff')&&!(ext==='alac'&&detected==='m4a')) return err(res,400,'文件内容和后缀对不上，可能是改过后缀或文件损坏，请传原文件。'); if(false) return err(res, 400, '文件内容与扩展名不符，已拒绝');
    }
    let coverExt = '';
    if (cover) {
      /* 封面无大小限制 */
      coverExt = detectImageExt(headBytes(cover.path));
      if (!coverExt) return err(res, 400, '封面图格式不支持（仅 JPEG/PNG/WebP）');
    }
    const hash = await sha256File(file.path);
    let dupOf = null;
    if (cfg.dedupe_mode !== 'off') {
      dupOf = db.prepare("SELECT id, uploader_id, status FROM music_songs WHERE hash=? AND status!='offline' ORDER BY id LIMIT 1").get(hash);
      if (dupOf && cfg.dedupe_mode === 'reject') {
        risk(req, 'hash_dup', 'dup_of=' + dupOf.id + ' same_user=' + (dupOf.uploader_id === req.userId ? 1 : 0), hash);
        return err(res, 409, dupOf.uploader_id === req.userId ? '你已上传过这首歌' : '该文件已存在于曲库', { duplicate_of: dupOf.id });
      }
      if (dupOf) risk(req, 'hash_dup_review', 'dup_of=' + dupOf.id, hash);
    }
    const probe = await probeAudio(file.path);
    if (probe && (!probe.hasAudio || probe.hasVideo)) {
      risk(req, 'bad_format', 'probe hasAudio=' + probe.hasAudio + ' hasVideo=' + probe.hasVideo, hash);
      return err(res, 400, '文件不是纯音频（无音轨或含视频轨），已拒绝');
    }
    const b = req.body || {};
    const fallbackTitle = path.basename(file.originalname || '未命名', path.extname(file.originalname || ''));
    const title = S(b.title, 120) || S(fallbackTitle, 120) || '未命名';
    const artist = S(b.artist, 80), album = S(b.album, 80);
    if (sensitiveHit(title + artist + album, req.userId, 'music_song')) return err(res, 400, '标题/歌手/专辑包含敏感词');
    const lrc = V.sanitizeLrc(typeof b.lrc === 'string' ? b.lrc : ''); // (v1.16.0·①) 畸形时间轴/超长行清洗
    const duration = probe && probe.duration ? probe.duration : N(b.duration, 0, 86400, 0);
    const status = (cfg.review_required || (dupOf && cfg.dedupe_mode === 'review')) ? 'pending' : 'ok';
    const fileRel = 'files/' + randName() + '.' + ext;
    fs.renameSync(file.path, path.join(MUSIC_DIR, fileRel));
    let coverRel = '';
    if (cover) {
      coverRel = 'covers/' + randName() + '.' + coverExt;
      fs.renameSync(cover.path, path.join(MUSIC_DIR, coverRel));
    }
    const now = Date.now();
    let row;
    try {
      /* (v1.16.0·①) 落库事务内复查去重与每日上限：hash/probe 是异步段，并发上传
         同一文件/刷量时旧版两路都过预检双双落库。失败清已 rename 文件不留孤儿。 */
      const sid = txn(() => {
        if (cfg.dedupe_mode === 'reject') {
          const dup2 = db.prepare("SELECT id FROM music_songs WHERE hash=? AND status!='offline' LIMIT 1").get(hash);
          if (dup2) throw Object.assign(new Error('该文件已存在于曲库'), { http: 409, duplicate_of: dup2.id });
        }
        /* v1.23.57 音乐无数量限制：删除每日上限复查（与预检口径一致） */
        const info = db.prepare(`INSERT INTO music_songs
          (uploader_id, title, artist, album, cover_path, file_path, format, size, duration, bitrate, hash, lrc, status, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(req.userId, title, artist, album, coverRel, fileRel, ext, file.size, duration,
            probe ? probe.bitrate : 0, hash, lrc, status, now, now);
        return Number(info.lastInsertRowid);
      });
      row = getSong(sid);
    } catch (e) {
      unlinkQuiet(path.join(MUSIC_DIR, fileRel));
      if (coverRel) unlinkQuiet(path.join(MUSIC_DIR, coverRel));
      if (e && e.http) return err(res, e.http, e.message, e.duplicate_of ? { duplicate_of: e.duplicate_of } : undefined);
      throw e;
    }
    audit(req, 'song_upload', 'song', row.id, { title, format: ext, size: file.size, status });
    ok(res, { song: songOut(row, req.userId, cfg, null, true),
      msg: status === 'pending' ? '已上传，等待管理员审核' : '上传成功' });
  } finally {
    if (!res.headersSent || true) cleanup(); // 已 rename 的临时路径不存在，unlink 静默无副作用
  }
}));


/* v1.23.41 高清原音频大文件分片上传：4MB一片绕反代限额，原文件不转码不压缩 */
const chunkUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1}}).single('chunk');
userRouter.post('/music113/chunk',auth,(req,res)=>{chunkUpload(req,res,e=>{if(e)return err(res,400,'分片上传失败，请重试');try{const id=String(req.body.upload_id||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,64);const idx=Number(req.body.index);if(!id||!Number.isInteger(idx)||idx<0||idx>=512||!req.file)return err(res,400,'分片参数不对');const dir=path.join(TMP_DIR,'chunk-'+req.userId+'-'+id) /* fix1288 分片绑定用户 */;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,String(idx)),req.file.buffer);ok(res,{received:idx});}catch(ex){err(res,500,'分片保存失败，请重试');}});});
userRouter.post('/music113/chunk-complete',auth,ah(async(req,res)=>{const b=req.body||{};const id=String(b.upload_id||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,64);const total=Number(b.total);if(!Number.isInteger(total)||total<1||total>512)return err(res,400,'分片数量不对，请重新上传');const ext=String(b.ext||'').toLowerCase();if(!id||!total||!AUDIO_FORMATS.includes(ext))return err(res,400,'这个音乐格式暂时传不了，支持 MP3/FLAC/WAV/M4A/AAC/OGG/APE/AIFF 原文件');const dir=path.join(TMP_DIR,'chunk-'+req.userId+'-'+id) /* fix1288 分片绑定用户 */;const fileRel='files/'+randName()+'.'+ext;const out=path.join(MUSIC_DIR,fileRel);const ws=fs.createWriteStream(out);for(let i=0;i<total;i++){const p=path.join(dir,String(i));if(!fs.existsSync(p)){ws.destroy();unlinkQuiet(out);return err(res,400,'有分片没传完，请重新上传');} /* fix1288 缺片清半成品 */ws.write(fs.readFileSync(p));}await new Promise(r=>ws.end(r));const detected=detectAudioFormat(headBytes(out));if(!detected||(detected!==ext&&!(ext==='opus'&&detected==='ogg')&&!(ext==='aif'&&detected==='aiff'))){unlinkQuiet(out);return err(res,400,'文件内容和后缀对不上，请传原文件');}const size=fs.statSync(out).size;const hash=await sha256File(out);const now=Date.now();const info=db.prepare(`INSERT INTO music_songs(uploader_id,title,artist,album,cover_path,file_path,format,size,duration,bitrate,hash,lrc,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId,S(b.title,120)||'未命名',S(b.artist,80),S(b.album,80),'',fileRel,ext,size,N(b.duration,0,86400,0),0,hash,V.sanitizeLrc(typeof b.lrc==='string'?b.lrc:''),'ok',now,now);try{fs.rmSync(dir,{recursive:true,force:true});}catch{}ok(res,{song:songOut(getSong(Number(info.lastInsertRowid)),req.userId,getConfig(),null,true),msg:'原声上传成功，未转码未压缩'});}));

/* ---------- 列表 / 搜索 / 推荐 / 排行榜 / 专辑 / 歌手 ---------- */
userRouter.get('/music113/songs', auth, (req, res) => {
  const cfg = getConfig();
  const { page, size, offset } = pageOf(req);
  const where = ["s.status='ok'"];
  const args = [];
  const q = S(req.query.q, 80);
  if (q) {
    where.push("(s.title LIKE ? ESCAPE '\\' OR s.artist LIKE ? ESCAPE '\\' OR s.album LIKE ? ESCAPE '\\')");
    const like = '%' + likeEsc(q) + '%';
    args.push(like, like, like);
  }
  if (req.query.artist) { where.push('s.artist=?'); args.push(S(req.query.artist, 80)); }
  if (req.query.album) { where.push('s.album=?'); args.push(S(req.query.album, 80)); }
  if (AUDIO_FORMATS.includes(req.query.format)) { where.push('s.format=?'); args.push(req.query.format); }
  const sort = { new: 's.id DESC', hot: 's.play_count DESC, s.id DESC',
    like: 's.like_count DESC, s.id DESC', fav: 's.fav_count DESC, s.id DESC' }[req.query.sort] || 's.id DESC';
  const total = db.prepare('SELECT COUNT(*) c FROM music_songs s WHERE ' + where.join(' AND ')).get(...args).c;
  const rows = db.prepare(SONG_SELECT + ' WHERE ' + where.join(' AND ') + ' ORDER BY ' + sort + ' LIMIT ? OFFSET ?')
    .all(...args, size, offset);
  ok(res, { list: songsOut(rows, req.userId, cfg), total, page, size });
});
/* v1.23.43 歌名搜索：歌曲/歌手/专辑/歌单全搜本地上传库，不再接口未就绪 */
userRouter.get('/music113/search', auth, (req, res) => {
  const cfg = getConfig();
  const q = S(req.query.q, 80);
  if (!q) return ok(res, { songs: [], artists: [], albums: [], playlists: [] });
  const like = '%' + likeEsc(q) + '%';
  const rows = db.prepare(SONG_SELECT + ` WHERE s.status='ok'
    AND (s.title LIKE ? ESCAPE '\\' OR s.artist LIKE ? ESCAPE '\\' OR s.album LIKE ? ESCAPE '\\'
         OR u.username LIKE ? ESCAPE '\\')
    ORDER BY (s.title LIKE ? ESCAPE '\\') DESC, s.play_count DESC, s.id DESC LIMIT 100`)
    .all(like, like, like, like, like);
  const artists = db.prepare(`SELECT artist AS name, COUNT(*) song_count, SUM(play_count) play_count
    FROM music_songs WHERE status='ok' AND artist!='' AND artist LIKE ? ESCAPE '\\'
    GROUP BY artist ORDER BY song_count DESC LIMIT 50`).all(like);
  const albums = db.prepare(`SELECT album AS name, COUNT(*) song_count,
      (SELECT artist FROM music_songs s2 WHERE s2.album=s.album AND s2.status='ok' ORDER BY s2.id LIMIT 1) artist,
      (SELECT id FROM music_songs s3 WHERE s3.album=s.album AND s3.status='ok' AND s3.cover_path!='' ORDER BY s3.id LIMIT 1) cover_song_id
    FROM music_songs s WHERE s.status='ok' AND s.album!='' AND s.album LIKE ? ESCAPE '\\'
    GROUP BY s.album ORDER BY song_count DESC LIMIT 50`).all(like)
    .map(a => ({ ...a, cover: a.cover_song_id ? '/api/music113/songs/' + a.cover_song_id + '/cover' : '' }));
  const playlists = db.prepare(`SELECT p.*, u.username AS owner_name FROM music_playlists p
    LEFT JOIN users u ON u.id=p.user_id
    WHERE p.status='ok' AND (p.is_public=1 OR p.user_id=?)
      AND (p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')
    ORDER BY p.play_count DESC, p.id DESC LIMIT 50`).all(req.userId, like, like)
    .map(pl => playlistOut(pl, req.userId, cfg));
  ok(res, { songs: songsOut(rows, req.userId, cfg), artists, albums, playlists, q });
});
userRouter.get('/music113/recommend', auth, (req, res) => {
  const cfg = getConfig();
  const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
  const picked = new Map();
  // 个性化：常听歌手（历史聚合）的其他歌优先
  const topArtists = db.prepare(`SELECT s.artist, SUM(h.play_count) c FROM music_history h
    JOIN music_songs s ON s.id=h.song_id WHERE h.user_id=? AND s.artist!=''
    GROUP BY s.artist ORDER BY c DESC LIMIT 5`).all(req.userId).map(r => r.artist);
  if (topArtists.length) {
    const ph = topArtists.map(() => '?').join(',');
    const rows = db.prepare(SONG_SELECT + ` WHERE s.status='ok' AND s.artist IN (${ph})
      AND s.id NOT IN (SELECT song_id FROM music_history WHERE user_id=?)
      ORDER BY (s.play_count + s.like_count*5 + s.fav_count*3) DESC, s.id DESC LIMIT ?`)
      .all(...topArtists, req.userId, limit);
    for (const r of rows) picked.set(r.id, { row: r, reason: '常听歌手' });
  }
  if (picked.size < limit) {
    const rows = db.prepare(SONG_SELECT + ` WHERE s.status='ok'
      ORDER BY (s.play_count + s.like_count*5 + s.fav_count*3) DESC, s.created_at DESC LIMIT ?`)
      .all(limit * 2);
    for (const r of rows) {
      if (picked.size >= limit) break;
      if (!picked.has(r.id)) picked.set(r.id, { row: r, reason: picked.size ? '热门' : '热门推荐' });
    }
  }
  const items = [...picked.values()].slice(0, limit);
  const flags = flagsFor(req.userId, 'song', items.map(i => i.row.id));
  ok(res, { list: items.map(i => ({ ...songOut(i.row, req.userId, cfg, flags, false), recommend_reason: i.reason })) });
});
userRouter.get('/music113/rank', auth, (req, res) => {
  const cfg = getConfig();
  const by = ['play', 'like', 'fav', 'mixed'].includes(req.query.by) ? req.query.by : cfg.rank_by;
  const period = ['all', '7d', '30d'].includes(req.query.period) ? req.query.period : 'all';
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
  let rows;
  if (period === 'all') {
    const order = { play: 's.play_count', like: 's.like_count', fav: 's.fav_count',
      mixed: '(s.play_count + s.like_count*5 + s.fav_count*3)' }[by];
    rows = db.prepare(SONG_SELECT + " WHERE s.status='ok' ORDER BY " + order + ' DESC, s.id DESC LIMIT ?').all(limit);
    rows.forEach(r => { r.rank_score = by === 'play' ? r.play_count : by === 'like' ? r.like_count
      : by === 'fav' ? r.fav_count : r.play_count + r.like_count * 5 + r.fav_count * 3; });
  } else {
    const since = Date.now() - (period === '7d' ? 7 : 30) * 86400000;
    const cnt = (table, cond) => `(SELECT COUNT(*) FROM ${table} x WHERE x.song_id=s.id AND x.created_at>=${since}${cond || ''})`;
    const plays = cnt('music_play_logs');
    const likes = `(SELECT COUNT(*) FROM music_likes x WHERE x.target_type='song' AND x.target_id=s.id AND x.created_at>=${since})`;
    const favs = `(SELECT COUNT(*) FROM music_favorites x WHERE x.target_type='song' AND x.target_id=s.id AND x.created_at>=${since})`;
    const score = { play: plays, like: likes, fav: favs, mixed: `(${plays} + ${likes}*5 + ${favs}*3)` }[by];
    rows = db.prepare(`SELECT s.*, u.username AS uploader_name, u.avatar AS uploader_avatar,
      ${score} AS rank_score FROM music_songs s LEFT JOIN users u ON u.id=s.uploader_id
      WHERE s.status='ok' ORDER BY rank_score DESC, s.id DESC LIMIT ?`).all(limit);
  }
  const flags = flagsFor(req.userId, 'song', rows.map(r => r.id));
  ok(res, { by, period, list: rows.map((r, i) => ({ ...songOut(r, req.userId, cfg, flags, false),
    rank: i + 1, rank_score: r.rank_score || 0 })) });
});
userRouter.get('/music113/albums', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare("SELECT COUNT(DISTINCT album) c FROM music_songs WHERE status='ok' AND album!=''").get().c;
  const rows = db.prepare(`SELECT album AS name, COUNT(*) song_count, SUM(play_count) play_count,
      (SELECT artist FROM music_songs s2 WHERE s2.album=s.album AND s2.status='ok' ORDER BY s2.id LIMIT 1) artist,
      (SELECT id FROM music_songs s3 WHERE s3.album=s.album AND s3.status='ok' AND s3.cover_path!='' ORDER BY s3.id LIMIT 1) cover_song_id
    FROM music_songs s WHERE status='ok' AND album!='' GROUP BY album
    ORDER BY play_count DESC, song_count DESC LIMIT ? OFFSET ?`).all(size, offset);
  const cfg = getConfig();
  ok(res, { list: rows.map(r => ({ ...r,
    cover_url: r.cover_song_id ? signedUrl('cover', r.cover_song_id, req.userId, cfg) : '' })), total, page, size });
});
userRouter.get('/music113/albums/:name', auth, (req, res) => {
  const cfg = getConfig();
  const name = S(req.params.name, 80);
  const rows = db.prepare(SONG_SELECT + " WHERE s.status='ok' AND s.album=? ORDER BY s.id").all(name);
  if (!rows.length) return err(res, 404, '专辑不存在');
  ok(res, { name, artist: rows[0].artist, song_count: rows.length, list: songsOut(rows, req.userId, cfg) });
});
userRouter.get('/music113/artists', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare("SELECT COUNT(DISTINCT artist) c FROM music_songs WHERE status='ok' AND artist!=''").get().c;
  const rows = db.prepare(`SELECT artist AS name, COUNT(*) song_count, COUNT(DISTINCT album) album_count,
      SUM(play_count) play_count,
      (SELECT id FROM music_songs s3 WHERE s3.artist=s.artist AND s3.status='ok' AND s3.cover_path!='' ORDER BY s3.id LIMIT 1) cover_song_id
    FROM music_songs s WHERE status='ok' AND artist!='' GROUP BY artist
    ORDER BY play_count DESC, song_count DESC LIMIT ? OFFSET ?`).all(size, offset);
  const cfg = getConfig();
  ok(res, { list: rows.map(r => ({ ...r,
    cover_url: r.cover_song_id ? signedUrl('cover', r.cover_song_id, req.userId, cfg) : '' })), total, page, size });
});
userRouter.get('/music113/artists/:name', auth, (req, res) => {
  const cfg = getConfig();
  const name = S(req.params.name, 80);
  const rows = db.prepare(SONG_SELECT + " WHERE s.status='ok' AND s.artist=? ORDER BY s.play_count DESC, s.id DESC").all(name);
  if (!rows.length) return err(res, 404, '歌手不存在');
  const albums = db.prepare(`SELECT album AS name, COUNT(*) song_count FROM music_songs
    WHERE status='ok' AND artist=? AND album!='' GROUP BY album ORDER BY song_count DESC`).all(name);
  ok(res, { name, song_count: rows.length, albums, list: songsOut(rows, req.userId, cfg) });
});

/* ---------- 歌曲详情 / 歌词 / 分享 / 签名 ---------- */
userRouter.get('/music113/songs/:id', auth, (req, res) => {
  const cfg = getConfig();
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  const flags = flagsFor(req.userId, 'song', [row.id]);
  ok(res, { song: songOut(row, req.userId, cfg, flags, true),
    qualities: QUALITIES.map(q => ({ quality: q, kbps: cfg.qualities[q],
      transcoder_available: transcoderAvailable() })),
    download_url: signedUrl('download', row.id, req.userId, cfg) });
});
userRouter.get('/music113/songs/:id/lyric', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  ok(res, { song_id: row.id, title: row.title, artist: row.artist, lrc: row.lrc || '' });
});
userRouter.get('/music113/songs/:id/share', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!row || row.status !== 'ok') return err(res, 404, '歌曲不存在或未上架');
  ok(res, { type: 'music_song', song_id: row.id, title: row.title, artist: row.artist,
    share_path: '/music/songs/' + row.id,
    share_text: '🎵 ' + row.title + (row.artist ? ' - ' + row.artist : '') });
});
userRouter.get('/music113/songs/:id/sign', auth, (req, res) => {
  const cfg = getConfig();
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  ok(res, {
    stream_url: signedUrl('stream', row.id, req.userId, cfg),
    cover_url: row.cover_path ? signedUrl('cover', row.id, req.userId, cfg) : '',
    download_url: signedUrl('download', row.id, req.userId, cfg),
    expires_in: cfg.sign_ttl_sec,
  });
});

/* ---------- 播放流 / 封面 / 下载 ---------- */
userRouter.get('/music113/songs/:id/stream', mediaAuth('stream'), ah(async (req, res) => {
  const cfg = getConfig();
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  if (row.status === 'offline') return err(res, 403, '歌曲已下架');
  if (row.status === 'pending' && row.uploader_id !== req.userId) return err(res, 403, '歌曲审核中');
  const quality = QUALITIES.includes(req.query.quality) ? req.query.quality : cfg.default_quality;
  const target = await resolveQualityFile(row, quality, cfg);
  if (!target.filePath || !fs.existsSync(target.filePath)) return err(res, 404, '音频文件不存在');
  // 只在从头播放时计数（拖进度产生的后续 Range 不重复计数）
  if (req.method !== 'HEAD' && rangeStartsAtZero(req)) {
    try { recordPlay(req.userId, row.id); } catch {}
  }
  sendFileRange(req, res, target.filePath, target.contentType, {
    'X-Music-Requested-Quality': quality,
    'X-Music-Actual-Quality': target.actualQuality,
    'X-Music-Transcoded': target.transcoded ? '1' : '0',
    'Content-Disposition': 'inline',
  }, cfg.stream_rate_kbps || 0);
}));
userRouter.get('/music113/songs/:id/cover', mediaAuth('cover'), (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId) || !row.cover_path) return err(res, 404, '封面不存在');
  const p = safeMusicPath(row.cover_path);
  if (!p || !fs.existsSync(p)) return err(res, 404, '封面不存在');
  const ext = path.extname(p).replace('.', '');
  sendFileRange(req, res, p, ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg',
    { 'Cache-Control': 'private, max-age=86400' }, 0);
});
userRouter.get('/music113/songs/:id/download', mediaAuth('download'), ah(async (req, res) => {
  const cfg = getConfig();
  if (!cfg.download_enabled) return err(res, 403, '音乐下载已关闭');
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  if (row.status !== 'ok' && row.uploader_id !== req.userId) return err(res, 403, '歌曲不可下载');
  if (row.status === 'offline') return err(res, 403, '歌曲已下架');
  const quality = QUALITIES.includes(req.query.quality) ? req.query.quality : 'lossless';
  const target = await resolveQualityFile(row, quality, cfg);
  if (!target.filePath || !fs.existsSync(target.filePath)) return err(res, 404, '音频文件不存在');
  const size = fs.statSync(target.filePath).size;
  if (cfg.download_max_mb > 0 && size > cfg.download_max_mb * 1024 * 1024) {
    return err(res, 413, '文件超过下载上限（' + cfg.download_max_mb + 'MB），可降低音质后重试');
  }
  if (req.method !== 'HEAD' && rangeStartsAtZero(req)) {
    if (cfg.download_daily_limit > 0) {
      const c = db.prepare('SELECT COUNT(*) c FROM music_downloads WHERE user_id=? AND created_at>=?')
        .get(req.userId, dayStart()).c;
      if (c >= cfg.download_daily_limit) {
        risk(req, 'download_limit', 'today=' + c + ' limit=' + cfg.download_daily_limit);
        return err(res, 429, '今日下载已达上限（' + cfg.download_daily_limit + ' 首）');
      }
    }
    txn(() => {
      db.prepare('UPDATE music_songs SET download_count=download_count+1 WHERE id=?').run(row.id);
      db.prepare('INSERT INTO music_downloads(user_id, song_id, size, created_at) VALUES (?,?,?,?)')
        .run(req.userId, row.id, size, Date.now());
    });
  }
  const ext = target.transcoded ? 'mp3' : row.format;
  const fname = (row.title || 'music') + (row.artist ? ' - ' + row.artist : '') + '.' + ext;
  sendFileRange(req, res, target.filePath, target.contentType, {
    'X-Music-Requested-Quality': quality,
    'X-Music-Actual-Quality': target.actualQuality,
    'X-Music-Transcoded': target.transcoded ? '1' : '0',
    'X-Music-Offline-Cache-Max-Mb': String(cfg.offline_cache_max_mb),
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(fname),
  }, 0);
}));
/* 离线缓存播放回报计数（端内缓存播放时调用，补播放量与历史） */
userRouter.post('/music113/songs/:id/play', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId) || row.status === 'offline') return err(res, 404, '歌曲不存在');
  recordPlay(req.userId, row.id);
  ok(res, { played: true, play_count: row.play_count + 1 });
});

/* ---------- 编辑 / 删除自己的歌曲 ---------- */
userRouter.put('/music113/songs/:id', auth, (req, res) => {
  const cfg = getConfig();
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  if (row.uploader_id !== req.userId) return err(res, 403, '只能编辑自己上传的歌曲');
  const b = req.body || {};
  const title = b.title != null ? S(b.title, 120) : row.title;
  const artist = b.artist != null ? S(b.artist, 80) : row.artist;
  const album = b.album != null ? S(b.album, 80) : row.album;
  const lrc = b.lrc != null ? V.sanitizeLrc(typeof b.lrc === 'string' ? b.lrc : '') : row.lrc; // (v1.16.0·①)
  if (!title) return err(res, 400, '歌名不能为空');
  if (sensitiveHit(title + artist + album, req.userId, 'music_song')) return err(res, 400, '包含敏感词');
  db.prepare('UPDATE music_songs SET title=?, artist=?, album=?, lrc=?, updated_at=? WHERE id=?')
    .run(title, artist, album, lrc, Date.now(), row.id);
  audit(req, 'song_edit', 'song', row.id, { title });
  ok(res, { song: songOut(getSong(row.id), req.userId, cfg, null, true) });
});
userRouter.delete('/music113/songs/:id', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  if (row.uploader_id !== req.userId) return err(res, 403, '只能删除自己上传的歌曲');
  deleteSongCascade(row);
  audit(req, 'song_delete', 'song', row.id, { title: row.title });
  ok(res, { deleted: true });
});

/* v1.23.43 封面补传：仅发布者本人 */
userRouter.post('/music113/songs/:id/cover', auth, ah(async (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  if (row.uploader_id !== req.userId) return err(res, 403, '只能给自己上传的歌曲换封面');
  await new Promise((resolve, reject) => makeMusicUpload(getConfig())(req, res, e => e ? reject(e) : resolve()))
    .catch(() => { throw Object.assign(new Error('封面上传解析失败'), { http: 400 }); });
  const cover = req.files && req.files.cover && req.files.cover[0];
  if (!cover || !cover.size) return err(res, 400, '没有收到封面图');
  const ext = detectImageExt(headBytes(cover.path));
  if (!ext) { unlinkQuiet(cover.path); return err(res, 400, '封面图格式不支持（仅 JPEG/PNG/WebP）'); }
  const rel = 'covers/' + randName() + '.' + ext;
  fs.renameSync(cover.path, path.join(MUSIC_DIR, rel));
  db.prepare('UPDATE music_songs SET cover_path=?, updated_at=? WHERE id=?').run(rel, Date.now(), row.id);
  ok(res, { song: songOut(getSong(row.id), req.userId, getConfig(), null, true), msg: '封面已更新' });
}));
/* ---------- 点赞 / 收藏切换（歌曲与歌单共用） ---------- */
function setRelation(table, counterCol, targetTable, targetType, targetId, uid, desired) {
  const ex = db.prepare(`SELECT id FROM ${table} WHERE user_id=? AND target_type=? AND target_id=?`)
    .get(uid, targetType, targetId);
  const active = desired == null ? !ex : !!desired; /* v1.23.45 带目标状态幂等写入，重复请求不反转 */
  if (active && !ex) db.prepare(`INSERT OR IGNORE INTO ${table}(user_id, target_type, target_id, created_at) VALUES (?,?,?,?)`)
    .run(uid, targetType, targetId, Date.now());
  if (!active && ex) db.prepare(`DELETE FROM ${table} WHERE id=?`).run(ex.id);
  db.prepare(`UPDATE ${targetTable} SET ${counterCol}=
    (SELECT COUNT(*) FROM ${table} WHERE target_type=? AND target_id=?) WHERE id=?`)
    .run(targetType, targetId, targetId);
  const count = db.prepare(`SELECT ${counterCol} c FROM ${targetTable} WHERE id=?`).get(targetId).c;
  return { active, count };
}
function toggleRelation(table, counterCol, targetTable, targetType, targetId, uid, desired) {
  return txn(() => setRelation(table, counterCol, targetTable, targetType, targetId, uid, desired));
}
function desiredOf(req, keys) {
  const b = req.body || {};
  for (const k of keys) if (typeof b[k] === 'boolean') return b[k];
  return null;
}
/* v1.23.45 歌曲爱心只有一个状态：music_likes 与 music_favorites 同步写，
   修旧版点爱心只写 likes、我喜欢只读 favorites 导致收藏不显示；云端存跨设备不丢 */
function setSongLiked(row, uid, desired) {
  return txn(() => {
    const cur = !!(db.prepare("SELECT 1 FROM music_likes WHERE user_id=? AND target_type='song' AND target_id=?").get(uid, row.id)
      || db.prepare("SELECT 1 FROM music_favorites WHERE user_id=? AND target_type='song' AND target_id=?").get(uid, row.id));
    const next = desired == null ? !cur : !!desired;
    const a = setRelation('music_likes', 'like_count', 'music_songs', 'song', row.id, uid, next);
    const b = setRelation('music_favorites', 'fav_count', 'music_songs', 'song', row.id, uid, next);
    return { liked: next, faved: next, like_count: a.count, fav_count: b.count };
  });
}
userRouter.post('/music113/songs/:id/like', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  ok(res, setSongLiked(row, req.userId, desiredOf(req, ['like', 'favorite', 'liked', 'faved'])));
});
userRouter.post('/music113/songs/:id/favorite', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  ok(res, setSongLiked(row, req.userId, desiredOf(req, ['favorite', 'like', 'faved', 'liked'])));
});

/* ---------- 评论 CRUD + 点赞 ---------- */
const commentOut = (r, uid, likedSet) => ({
  id: r.id, song_id: r.song_id, user_id: r.user_id,
  username: r.username || '', avatar: r.avatar || '',
  content: r.content, like_count: r.like_count, status: r.status,
  liked: likedSet ? likedSet.has(r.id) : false,
  mine: r.user_id === uid, created_at: r.created_at, updated_at: r.updated_at,
});
userRouter.get('/music113/songs/:id/comments', auth, (req, res) => {
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  const { page, size, offset } = pageOf(req);
  const total = db.prepare("SELECT COUNT(*) c FROM music_comments WHERE song_id=? AND status='ok'").get(row.id).c;
  const rows = db.prepare(`SELECT c.*, u.username, u.avatar FROM music_comments c
    LEFT JOIN users u ON u.id=c.user_id WHERE c.song_id=? AND c.status='ok'
    ORDER BY c.like_count DESC, c.id DESC LIMIT ? OFFSET ?`).all(row.id, size, offset);
  const liked = flagsFor(req.userId, 'comment', rows.map(r => r.id)).liked;
  ok(res, { list: rows.map(r => commentOut(r, req.userId, liked)), total, page, size,
    comment_enabled: !!getConfig().comment_enabled });
});
userRouter.post('/music113/songs/:id/comments', auth, (req, res) => {
  const cfg = getConfig();
  if (!cfg.comment_enabled) return err(res, 403, '音乐评论已关闭');
  const row = getSong(idOf(req));
  if (!songVisible(row, req.userId)) return err(res, 404, '歌曲不存在');
  const content = S((req.body || {}).content, cfg.comment_max_len);
  if (!content) return err(res, 400, '评论不能为空');
  const recent = db.prepare('SELECT COUNT(*) c FROM music_comments WHERE user_id=? AND created_at>=?')
    .get(req.userId, Date.now() - 3600000).c;
  if (recent >= 60) { risk(req, 'comment_spam', 'hourly=' + recent); return err(res, 429, '评论太频繁，请稍后再试'); }
  if (sensitiveHit(content, req.userId, 'music_comment')) return err(res, 400, '评论包含敏感词');
  const now = Date.now();
  const info = txn(() => {
    const i = db.prepare('INSERT INTO music_comments(song_id, user_id, content, created_at, updated_at) VALUES (?,?,?,?,?)')
      .run(row.id, req.userId, content, now, now);
    db.prepare(`UPDATE music_songs SET comment_count=
      (SELECT COUNT(*) FROM music_comments WHERE song_id=? AND status='ok') WHERE id=?`).run(row.id, row.id);
    return i;
  });
  const c = db.prepare(`SELECT c.*, u.username, u.avatar FROM music_comments c
    LEFT JOIN users u ON u.id=c.user_id WHERE c.id=?`).get(Number(info.lastInsertRowid));
  ok(res, { comment: commentOut(c, req.userId, null) });
});
userRouter.put('/music113/comments/:id', auth, (req, res) => {
  const cfg = getConfig();
  const c = db.prepare('SELECT * FROM music_comments WHERE id=?').get(idOf(req));
  if (!c || c.status !== 'ok') return err(res, 404, '评论不存在');
  if (c.user_id !== req.userId) return err(res, 403, '只能编辑自己的评论');
  const content = S((req.body || {}).content, cfg.comment_max_len);
  if (!content) return err(res, 400, '评论不能为空');
  if (sensitiveHit(content, req.userId, 'music_comment')) return err(res, 400, '评论包含敏感词');
  db.prepare('UPDATE music_comments SET content=?, updated_at=? WHERE id=?').run(content, Date.now(), c.id);
  ok(res, { updated: true });
});
userRouter.delete('/music113/comments/:id', auth, (req, res) => {
  const c = db.prepare('SELECT * FROM music_comments WHERE id=?').get(idOf(req));
  if (!c) return err(res, 404, '评论不存在');
  if (c.user_id !== req.userId) return err(res, 403, '只能删除自己的评论');
  txn(() => {
    db.prepare("DELETE FROM music_likes WHERE target_type='comment' AND target_id=?").run(c.id);
    db.prepare('DELETE FROM music_comments WHERE id=?').run(c.id);
    db.prepare(`UPDATE music_songs SET comment_count=
      (SELECT COUNT(*) FROM music_comments WHERE song_id=? AND status='ok') WHERE id=?`).run(c.song_id, c.song_id);
  });
  ok(res, { deleted: true });
});
userRouter.post('/music113/comments/:id/like', auth, (req, res) => {
  const c = db.prepare("SELECT * FROM music_comments WHERE id=? AND status='ok'").get(idOf(req));
  if (!c) return err(res, 404, '评论不存在');
  const r = toggleRelation('music_likes', 'like_count', 'music_comments', 'comment', c.id, req.userId, desiredOf(req, ['like','liked']));
  ok(res, { liked: r.active, like_count: r.count });
});

/* ---------- 歌单 CRUD / 增删歌曲 / 收藏点赞 / 播放 / 分享 ---------- */
userRouter.get('/music113/playlists', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const where = ["p.is_public=1 AND p.status='ok'"];
  const args = [];
  const q = S(req.query.q, 80);
  if (q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')");
    const like = '%' + likeEsc(q) + '%'; args.push(like, like); }
  const sort = req.query.sort === 'new' ? 'p.id DESC' : '(p.play_count + p.like_count*5 + p.fav_count*3) DESC, p.id DESC';
  const total = db.prepare('SELECT COUNT(*) c FROM music_playlists p WHERE ' + where.join(' AND ')).get(...args).c;
  const rows = db.prepare(PLAYLIST_SELECT + ' WHERE ' + where.join(' AND ') + ' ORDER BY ' + sort + ' LIMIT ? OFFSET ?')
    .all(...args, size, offset);
  ok(res, { list: playlistsOut(rows, req.userId), total, page, size });
});
/* (v1.16.0·①) 歌单封面只接受站内路径：旧版任意字符串落库回前端当 img src（javascript:/外链跟踪图） */
const safeCoverPath = v => {
  const s = S(v, 300);
  return /^\/(uploads|api)\/[A-Za-z0-9._\/%-]+$/.test(s) || /^covers\/[A-Za-z0-9._-]+$/.test(s) ? s : '';
};
userRouter.post('/music113/playlists', auth, (req, res) => {
  const cfg = getConfig();
  const b = req.body || {};
  const name = S(b.name, 60);
  if (!name) return err(res, 400, '歌单名不能为空');
  const description = S(b.description, 300);
  if (sensitiveHit(name + description, req.userId, 'music_playlist')) return err(res, 400, '包含敏感词');
  const now = Date.now();
  let pid;
  try {
    // (v1.16.0·①) 上限复查+建单+加歌同一事务：并发创建不超上限、不留半成品
    pid = txn(() => {
      const mine = db.prepare('SELECT COUNT(*) c FROM music_playlists WHERE user_id=?').get(req.userId).c;
      if (mine >= cfg.max_playlists_per_user) throw Object.assign(new Error('歌单数量已达上限（' + cfg.max_playlists_per_user + '）'), { http: 429 });
      const info = db.prepare(`INSERT INTO music_playlists(user_id, name, description, cover_path, is_public, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?)`).run(req.userId, name, description, safeCoverPath(b.cover_path),
        b.is_public == null ? 1 : (Number(b.is_public) ? 1 : 0), now, now);
      const id = Number(info.lastInsertRowid);
      if (Array.isArray(b.song_ids) && b.song_ids.length) addPlaylistSongs(req, id, b.song_ids, cfg);
      return id;
    });
  } catch (e) { if (e && e.http) return err(res, e.http, e.message); throw e; }
  audit(req, 'playlist_create', 'playlist', pid, { name });
  ok(res, { playlist: playlistOut(getPlaylist(pid), req.userId, null) });
});
function addPlaylistSongs(req, playlistId, songIds, cfg) {
  const ids = [...new Set((songIds || []).map(x => V.validId(x)).filter(x => x > 0))].slice(0, 500);
  let added = 0;
  txn(() => {
    // (v1.16.0·①) 数量/sort 事务内读：并发加歌不再超上限、sort 不撞号；歌单已删则不加孤儿行
    if (!db.prepare('SELECT id FROM music_playlists WHERE id=?').get(playlistId)) return;
    const cur = db.prepare('SELECT COUNT(*) c FROM music_playlist_items WHERE playlist_id=?').get(playlistId).c;
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort),0) m FROM music_playlist_items WHERE playlist_id=?').get(playlistId).m;
    let sort = maxSort;
    for (const sid of ids) {
      if (cur + added >= cfg.max_songs_per_playlist) break;
      const song = getSong(sid);
      if (!songVisible(song, req.userId) || song.status === 'offline') continue;
      const r = db.prepare(`INSERT OR IGNORE INTO music_playlist_items(playlist_id, song_id, sort, added_by, created_at)
        VALUES (?,?,?,?,?)`).run(playlistId, sid, ++sort, req.userId, Date.now());
      if (r.changes) added++;
    }
  });
  return added;
}
userRouter.get('/music113/playlists/:id', auth, (req, res) => {
  const cfg = getConfig();
  const row = getPlaylist(idOf(req));
  if (!playlistVisible(row, req.userId)) return err(res, 404, '歌单不存在');
  const isOwnerPl = row.user_id === req.userId;
  const items = db.prepare(SONG_SELECT + ` JOIN music_playlist_items i ON i.song_id=s.id
    WHERE i.playlist_id=? ${isOwnerPl ? '' : "AND s.status='ok'"} ORDER BY i.sort, i.id`).all(row.id);
  const flags = flagsFor(req.userId, 'playlist', [row.id]);
  ok(res, { playlist: playlistOut(row, req.userId, flags), list: songsOut(items, req.userId, cfg) });
});
userRouter.put('/music113/playlists/:id', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  if (row.user_id !== req.userId) return err(res, 403, '只能编辑自己的歌单');
  const b = req.body || {};
  const name = b.name != null ? S(b.name, 60) : row.name;
  const description = b.description != null ? S(b.description, 300) : row.description;
  const isPublic = b.is_public != null ? (Number(b.is_public) ? 1 : 0) : row.is_public;
  const coverPath = b.cover_path != null ? safeCoverPath(b.cover_path) : row.cover_path;
  if (!name) return err(res, 400, '歌单名不能为空');
  if (sensitiveHit(name + description, req.userId, 'music_playlist')) return err(res, 400, '包含敏感词');
  db.prepare('UPDATE music_playlists SET name=?, description=?, is_public=?, cover_path=?, updated_at=? WHERE id=?')
    .run(name, description, isPublic, coverPath, Date.now(), row.id);
  ok(res, { playlist: playlistOut(getPlaylist(row.id), req.userId, null) });
});
userRouter.delete('/music113/playlists/:id', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  if (row.user_id !== req.userId) return err(res, 403, '只能删除自己的歌单');
  txn(() => {
    db.prepare("DELETE FROM music_likes WHERE target_type='playlist' AND target_id=?").run(row.id);
    db.prepare("DELETE FROM music_favorites WHERE target_type='playlist' AND target_id=?").run(row.id);
    db.prepare('DELETE FROM music_playlist_items WHERE playlist_id=?').run(row.id);
    db.prepare('DELETE FROM music_playlists WHERE id=?').run(row.id);
  });
  audit(req, 'playlist_delete', 'playlist', row.id, { name: row.name });
  ok(res, { deleted: true });
});
userRouter.post(['/music113/playlists/:id/items','/music113/playlists/:id/songs'], auth, /* fix1288 前端 songs 路径别名 */ (req, res) => {
  const cfg = getConfig();
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  if (row.user_id !== req.userId) return err(res, 403, '只能往自己的歌单加歌');
  const b = req.body || {};
  const ids = Array.isArray(b.song_ids) ? b.song_ids : [b.song_id];
  const added = addPlaylistSongs(req, row.id, ids, cfg);
  const total = db.prepare('SELECT COUNT(*) c FROM music_playlist_items WHERE playlist_id=?').get(row.id).c;
  ok(res, { added, song_count: total });
});
userRouter.delete(['/music113/playlists/:id/items/:songId','/music113/playlists/:id/songs/:songId'], auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  if (row.user_id !== req.userId) return err(res, 403, '只能编辑自己的歌单');
  const r = db.prepare('DELETE FROM music_playlist_items WHERE playlist_id=? AND song_id=?')
    .run(row.id, Math.floor(Number(req.params.songId)) || 0);
  ok(res, { removed: !!r.changes });
});
userRouter.put('/music113/playlists/:id/items/order', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  if (row.user_id !== req.userId) return err(res, 403, '只能编辑自己的歌单');
  const ids = [...new Set((Array.isArray((req.body || {}).song_ids) ? req.body.song_ids : [])
    .map(x => V.validId(x)).filter(x => x > 0))].slice(0, 2000); // (v1.16.0·①) 排序数组封顶去重，防几十万 id 卡死事件循环
  txn(() => {
    ids.forEach((sid, i) => {
      db.prepare('UPDATE music_playlist_items SET sort=? WHERE playlist_id=? AND song_id=?')
        .run(i + 1, row.id, sid);
    });
  });
  ok(res, { ordered: ids.length });
});
userRouter.post('/music113/playlists/:id/like', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!playlistVisible(row, req.userId)) return err(res, 404, '歌单不存在');
  const r = toggleRelation('music_likes', 'like_count', 'music_playlists', 'playlist', row.id, req.userId, desiredOf(req, ['like','liked']));
  ok(res, { liked: r.active, like_count: r.count });
});
userRouter.post('/music113/playlists/:id/favorite', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!playlistVisible(row, req.userId)) return err(res, 404, '歌单不存在');
  const r = toggleRelation('music_favorites', 'fav_count', 'music_playlists', 'playlist', row.id, req.userId, desiredOf(req, ['favorite','faved']));
  ok(res, { faved: r.active, fav_count: r.count });
});
userRouter.post('/music113/playlists/:id/play', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!playlistVisible(row, req.userId)) return err(res, 404, '歌单不存在');
  db.prepare('UPDATE music_playlists SET play_count=play_count+1 WHERE id=?').run(row.id);
  ok(res, { played: true, play_count: row.play_count + 1 });
});
userRouter.get('/music113/playlists/:id/share', auth, (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!playlistVisible(row, req.userId)) return err(res, 404, '歌单不存在');
  if (!row.is_public && row.user_id !== req.userId) return err(res, 403, '私密歌单不可分享');
  ok(res, { type: 'music_playlist', playlist_id: row.id, name: row.name,
    is_public: row.is_public, song_count: row.song_count || 0,
    share_path: '/music/playlists/' + row.id,
    share_text: '🎧 歌单《' + row.name + '》（' + (row.song_count || 0) + ' 首）' });
});

/* ---------- 我的：喜欢 / 收藏 / 最近播放 / 我的上传 / 我的歌单 / 历史清空 ---------- */
function mySongsHandler(kind) {
  return (req, res) => {
    const cfg = getConfig();
    const { page, size, offset } = pageOf(req);
    let total, rows;
    if (kind === 'likes' || kind === 'favorites') {
      /* v1.23.45 我喜欢读 likes∪favorites 并集去重，旧版只写一边的收藏也回来 */
      const rel = `(SELECT target_id, MAX(id) rid FROM (
          SELECT target_id, id FROM music_likes WHERE user_id=? AND target_type='song'
          UNION ALL SELECT target_id, id FROM music_favorites WHERE user_id=? AND target_type='song')
        GROUP BY target_id)`;
      total = db.prepare(`SELECT COUNT(*) c FROM ${rel} r JOIN music_songs s ON s.id=r.target_id
        WHERE s.status!='offline'`).get(req.userId, req.userId).c;
      rows = db.prepare(SONG_SELECT + ` JOIN ${rel} r ON r.target_id=s.id
        WHERE s.status!='offline' ORDER BY r.rid DESC LIMIT ? OFFSET ?`)
        .all(req.userId, req.userId, size, offset);
    } else if (kind === 'history') {
      total = db.prepare(`SELECT COUNT(*) c FROM music_history h JOIN music_songs s ON s.id=h.song_id
        WHERE h.user_id=? AND s.status!='offline'`).get(req.userId).c;
      rows = db.prepare(SONG_SELECT + ` JOIN music_history h ON h.song_id=s.id
        WHERE h.user_id=? AND s.status!='offline' ORDER BY h.last_played_at DESC LIMIT ? OFFSET ?`)
        .all(req.userId, size, offset);
      const extra = db.prepare('SELECT song_id, play_count, last_played_at FROM music_history WHERE user_id=?')
        .all(req.userId);
      const map = new Map(extra.map(e => [e.song_id, e]));
      const flags = flagsFor(req.userId, 'song', rows.map(r => r.id));
      return ok(res, { list: rows.map(r => ({ ...songOut(r, req.userId, cfg, flags, false),
        my_play_count: (map.get(r.id) || {}).play_count || 0,
        last_played_at: (map.get(r.id) || {}).last_played_at || 0 })), total, page, size });
    } else { // uploads
      const status = ['pending', 'ok', 'offline'].includes(req.query.status) ? req.query.status : '';
      const where = 's.uploader_id=?' + (status ? ' AND s.status=?' : '');
      const args = status ? [req.userId, status] : [req.userId];
      total = db.prepare('SELECT COUNT(*) c FROM music_songs s WHERE ' + where).get(...args).c;
      rows = db.prepare(SONG_SELECT + ' WHERE ' + where + ' ORDER BY s.id DESC LIMIT ? OFFSET ?')
        .all(...args, size, offset);
    }
    ok(res, { list: songsOut(rows, req.userId, cfg), total, page, size });
  };
}
userRouter.get(['/music113/me/likes', '/music113/me/liked'], auth, mySongsHandler('likes'));
userRouter.get('/music113/me/favorites', auth, mySongsHandler('favorites'));
userRouter.get(['/music113/me/history', '/music113/me/recent'], auth, mySongsHandler('history'));
userRouter.get('/music113/me/uploads', auth, mySongsHandler('uploads'));
userRouter.get('/music113/me/playlists', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM music_playlists WHERE user_id=?').get(req.userId).c;
  const rows = db.prepare(PLAYLIST_SELECT + ' WHERE p.user_id=? ORDER BY p.id DESC LIMIT ? OFFSET ?')
    .all(req.userId, size, offset);
  ok(res, { list: playlistsOut(rows, req.userId), total, page, size });
});
userRouter.get('/music113/me/favorite-playlists', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare(`SELECT COUNT(*) c FROM music_favorites r JOIN music_playlists p ON p.id=r.target_id
    WHERE r.user_id=? AND r.target_type='playlist' AND p.status='ok'`).get(req.userId).c;
  const rows = db.prepare(PLAYLIST_SELECT + ` JOIN music_favorites r ON r.target_id=p.id AND r.target_type='playlist'
    WHERE r.user_id=? AND p.status='ok' ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(req.userId, size, offset);
  ok(res, { list: playlistsOut(rows, req.userId), total, page, size });
});
userRouter.delete('/music113/me/history', auth, (req, res) => {
  const r = db.prepare('DELETE FROM music_history WHERE user_id=?').run(req.userId);
  ok(res, { cleared: r.changes });
});
userRouter.delete('/music113/me/history/:songId', auth, (req, res) => {
  const r = db.prepare('DELETE FROM music_history WHERE user_id=? AND song_id=?')
    .run(req.userId, Math.floor(Number(req.params.songId)) || 0);
  ok(res, { removed: !!r.changes });
});

/* ================= 后台 /admin/api/music113 ================= */
const adminRouter = express.Router();
adminRouter.use('/music113', adminAuth); // 只拦本模块路径，勿挡其他 /admin/api 路由（同 v113）
const adminSongOut = row => ({ ...songOut(row, 0, getConfig(), null, true),
  file_path: row.file_path, cover_path: row.cover_path, hash: row.hash });

adminRouter.get('/music113/songs', requireAnyPerm('content', 'dashboard'), (req, res) => {
  const { page, size, offset } = pageOf(req, 30);
  const where = [], args = [];
  if (['pending', 'ok', 'offline'].includes(req.query.status)) { where.push('s.status=?'); args.push(req.query.status); }
  const q = S(req.query.q, 80);
  if (q) { where.push("(s.title LIKE ? ESCAPE '\\' OR s.artist LIKE ? ESCAPE '\\' OR s.album LIKE ? ESCAPE '\\')");
    const like = '%' + likeEsc(q) + '%'; args.push(like, like, like); }
  if (req.query.uploader_id) { where.push('s.uploader_id=?'); args.push(Math.floor(Number(req.query.uploader_id)) || 0); }
  const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM music_songs s' + w).get(...args).c;
  const rows = db.prepare(SONG_SELECT + w + ' ORDER BY s.id DESC LIMIT ? OFFSET ?').all(...args, size, offset);
  const pending = db.prepare("SELECT COUNT(*) c FROM music_songs WHERE status='pending'").get().c;
  ok(res, { list: rows.map(adminSongOut), total, page, size, pending_count: pending });
});
adminRouter.get('/music113/songs/:id', requireAnyPerm('content', 'dashboard'), (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  ok(res, { song: adminSongOut(row) });
});
adminRouter.put('/music113/songs/:id', requireAnyPerm('content'), (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  const b = req.body || {};
  const title = b.title != null ? S(b.title, 120) : row.title;
  const artist = b.artist != null ? S(b.artist, 80) : row.artist;
  const album = b.album != null ? S(b.album, 80) : row.album;
  const lrc = b.lrc != null ? V.sanitizeLrc(typeof b.lrc === 'string' ? b.lrc : '') : row.lrc; // (v1.16.0·①)
  const status = ['pending', 'ok', 'offline'].includes(b.status) ? b.status : row.status;
  if (!title) return err(res, 400, '歌名不能为空');
  db.prepare('UPDATE music_songs SET title=?, artist=?, album=?, lrc=?, status=?, updated_at=? WHERE id=?')
    .run(title, artist, album, lrc, status, Date.now(), row.id);
  audit(req, 'song_edit', 'song', row.id, { title, status });
  ok(res, { song: adminSongOut(getSong(row.id)) });
});
for (const [act, status, label] of [['approve', 'ok', '审核通过'], ['online', 'ok', '上架'], ['offline', 'offline', '下架']]) {
  adminRouter.post('/music113/songs/:id/' + act, requireAnyPerm('content'), (req, res) => {
    const row = getSong(idOf(req));
    if (!row) return err(res, 404, '歌曲不存在');
    db.prepare('UPDATE music_songs SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), row.id);
    audit(req, 'song_' + act, 'song', row.id, { title: row.title, from: row.status, to: status });
    ok(res, { id: row.id, status, msg: label + '成功' });
  });
}
adminRouter.delete('/music113/songs/:id', requireAnyPerm('content'), (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  deleteSongCascade(row);
  audit(req, 'song_delete', 'song', row.id, { title: row.title, uploader_id: row.uploader_id });
  ok(res, { deleted: true });
});
/* 歌词管理 */
adminRouter.get('/music113/songs/:id/lyric', requireAnyPerm('content', 'dashboard'), (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  ok(res, { song_id: row.id, title: row.title, artist: row.artist, lrc: row.lrc || '' });
});
adminRouter.put('/music113/songs/:id/lyric', requireAnyPerm('content'), (req, res) => {
  const row = getSong(idOf(req));
  if (!row) return err(res, 404, '歌曲不存在');
  const lrc = String((req.body || {}).lrc == null ? '' : req.body.lrc).slice(0, 100000);
  db.prepare('UPDATE music_songs SET lrc=?, updated_at=? WHERE id=?').run(lrc, Date.now(), row.id);
  audit(req, 'lyric_edit', 'song', row.id, { lrc_len: lrc.length });
  ok(res, { song_id: row.id, lrc_len: lrc.length });
});
/* 歌单管理 */
adminRouter.get('/music113/playlists', requireAnyPerm('content', 'dashboard'), (req, res) => {
  const { page, size, offset } = pageOf(req, 30);
  const where = [], args = [];
  if (['ok', 'offline'].includes(req.query.status)) { where.push('p.status=?'); args.push(req.query.status); }
  if (req.query.is_public != null && req.query.is_public !== '') {
    where.push('p.is_public=?'); args.push(Number(req.query.is_public) ? 1 : 0);
  }
  const q = S(req.query.q, 80);
  if (q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')");
    const like = '%' + likeEsc(q) + '%'; args.push(like, like); }
  const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM music_playlists p' + w).get(...args).c;
  const rows = db.prepare(PLAYLIST_SELECT + w + ' ORDER BY p.id DESC LIMIT ? OFFSET ?').all(...args, size, offset);
  ok(res, { list: playlistsOut(rows, 0), total, page, size });
});
adminRouter.put('/music113/playlists/:id', requireAnyPerm('content'), (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  const b = req.body || {};
  const name = b.name != null ? S(b.name, 60) : row.name;
  const description = b.description != null ? S(b.description, 300) : row.description;
  const isPublic = b.is_public != null ? (Number(b.is_public) ? 1 : 0) : row.is_public;
  const status = ['ok', 'offline'].includes(b.status) ? b.status : row.status;
  if (!name) return err(res, 400, '歌单名不能为空');
  db.prepare('UPDATE music_playlists SET name=?, description=?, is_public=?, status=?, updated_at=? WHERE id=?')
    .run(name, description, isPublic, status, Date.now(), row.id);
  audit(req, 'playlist_edit', 'playlist', row.id, { name, status });
  ok(res, { playlist: playlistOut(getPlaylist(row.id), 0, null) });
});
for (const [act, status] of [['offline', 'offline'], ['online', 'ok']]) {
  adminRouter.post('/music113/playlists/:id/' + act, requireAnyPerm('content'), (req, res) => {
    const row = getPlaylist(idOf(req));
    if (!row) return err(res, 404, '歌单不存在');
    db.prepare('UPDATE music_playlists SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), row.id);
    audit(req, 'playlist_' + act, 'playlist', row.id, { name: row.name });
    ok(res, { id: row.id, status });
  });
}
adminRouter.delete('/music113/playlists/:id', requireAnyPerm('content'), (req, res) => {
  const row = getPlaylist(idOf(req));
  if (!row) return err(res, 404, '歌单不存在');
  txn(() => {
    db.prepare("DELETE FROM music_likes WHERE target_type='playlist' AND target_id=?").run(row.id);
    db.prepare("DELETE FROM music_favorites WHERE target_type='playlist' AND target_id=?").run(row.id);
    db.prepare('DELETE FROM music_playlist_items WHERE playlist_id=?').run(row.id);
    db.prepare('DELETE FROM music_playlists WHERE id=?').run(row.id);
  });
  audit(req, 'playlist_delete', 'playlist', row.id, { name: row.name, owner_id: row.user_id });
  ok(res, { deleted: true });
});
/* 评论管理 */
adminRouter.get('/music113/comments', requireAnyPerm('content', 'dashboard'), (req, res) => {
  const { page, size, offset } = pageOf(req, 30);
  const where = [], args = [];
  if (['ok', 'hidden'].includes(req.query.status)) { where.push('c.status=?'); args.push(req.query.status); }
  if (req.query.song_id) { where.push('c.song_id=?'); args.push(Math.floor(Number(req.query.song_id)) || 0); }
  const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM music_comments c' + w).get(...args).c;
  const rows = db.prepare(`SELECT c.*, u.username, u.avatar, s.title AS song_title FROM music_comments c
    LEFT JOIN users u ON u.id=c.user_id LEFT JOIN music_songs s ON s.id=c.song_id
    ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...args, size, offset);
  ok(res, { list: rows.map(r => ({ ...commentOut(r, 0, null), song_title: r.song_title || '' })), total, page, size });
});
for (const [act, status] of [['hide', 'hidden'], ['restore', 'ok']]) {
  adminRouter.post('/music113/comments/:id/' + act, requireAnyPerm('content'), (req, res) => {
    const c = db.prepare('SELECT * FROM music_comments WHERE id=?').get(idOf(req));
    if (!c) return err(res, 404, '评论不存在');
    txn(() => {
      db.prepare('UPDATE music_comments SET status=?, updated_at=? WHERE id=?').run(status, Date.now(), c.id);
      db.prepare(`UPDATE music_songs SET comment_count=
        (SELECT COUNT(*) FROM music_comments WHERE song_id=? AND status='ok') WHERE id=?`).run(c.song_id, c.song_id);
    });
    audit(req, 'comment_' + act, 'comment', c.id, { song_id: c.song_id });
    ok(res, { id: c.id, status });
  });
}
adminRouter.delete('/music113/comments/:id', requireAnyPerm('content'), (req, res) => {
  const c = db.prepare('SELECT * FROM music_comments WHERE id=?').get(idOf(req));
  if (!c) return err(res, 404, '评论不存在');
  txn(() => {
    db.prepare("DELETE FROM music_likes WHERE target_type='comment' AND target_id=?").run(c.id);
    db.prepare('DELETE FROM music_comments WHERE id=?').run(c.id);
    db.prepare(`UPDATE music_songs SET comment_count=
      (SELECT COUNT(*) FROM music_comments WHERE song_id=? AND status='ok') WHERE id=?`).run(c.song_id, c.song_id);
  });
  audit(req, 'comment_delete', 'comment', c.id, { song_id: c.song_id, user_id: c.user_id });
  ok(res, { deleted: true });
});
/* 配置 */
adminRouter.get('/music113/config', requireAnyPerm('system', 'siteset', 'content', 'dashboard'), (req, res) => {
  ok(res, { config: getConfig(), transcoder_available: transcoderAvailable(),
    ffmpeg_available: ffmpegOk, ffprobe_available: ffprobeOk, storage_dir: MUSIC_DIR });
});
adminRouter.put('/music113/config', requireAnyPerm('system', 'siteset'), (req, res) => {
  if (req.body && req.body.yesplaymusic_url != null && String(req.body.yesplaymusic_url).trim() && normalizeYesPlayMusicUrl(req.body.yesplaymusic_url) === null)
    return err(res, 400, 'YesPlayMusic 服务地址无效：请填 http:// 或 https:// 开头的完整地址');
  const patch = sanitizeConfigPatch(req.body || {});
  if (!Object.keys(patch).length) return err(res, 400, '没有可更新的配置项');
  setConfigPatch(patch, req.admin.id);
  audit(req, 'config_update', 'config', '', patch);
  ok(res, { config: getConfig() });
});
/* 统计面板 */
adminRouter.get('/music113/stats', requireAnyPerm('dashboard', 'content'), (req, res) => {
  const one = sql => db.prepare(sql).get().c;
  const days = Math.min(90, Math.max(7, Math.floor(Number(req.query.days) || 14)));
  const since = dayStart(Date.now() - (days - 1) * 86400000);
  const bucket = rows => {
    const map = new Map();
    for (let i = 0; i < days; i++) map.set(dayStart(since + i * 86400000), 0);
    for (const r of rows) {
      const k = dayStart(r.created_at);
      if (map.has(k)) map.set(k, map.get(k) + 1);
    }
    return [...map.entries()].map(([t, c]) => ({ date: new Date(t).toLocaleDateString('sv-SE'), count: c }));
  };
  const uploads = db.prepare('SELECT created_at FROM music_songs WHERE created_at>=?').all(since);
  const plays = db.prepare('SELECT created_at FROM music_play_logs WHERE created_at>=?').all(since);
  const downloads = db.prepare('SELECT created_at FROM music_downloads WHERE created_at>=?').all(since);
  let cacheBytes = 0, cacheFiles = 0;
  try {
    for (const f of fs.readdirSync(CACHE_DIR)) { cacheBytes += fs.statSync(path.join(CACHE_DIR, f)).size; cacheFiles++; }
  } catch {}
  ok(res, {
    songs_total: one('SELECT COUNT(*) c FROM music_songs'),
    songs_ok: one("SELECT COUNT(*) c FROM music_songs WHERE status='ok'"),
    songs_pending: one("SELECT COUNT(*) c FROM music_songs WHERE status='pending'"),
    songs_offline: one("SELECT COUNT(*) c FROM music_songs WHERE status='offline'"),
    playlists_total: one('SELECT COUNT(*) c FROM music_playlists'),
    comments_total: one('SELECT COUNT(*) c FROM music_comments'),
    plays_total: one('SELECT COALESCE(SUM(play_count),0) c FROM music_songs'),
    downloads_total: one('SELECT COUNT(*) c FROM music_downloads'),
    likes_total: one("SELECT COUNT(*) c FROM music_likes WHERE target_type='song'"),
    storage_bytes: one('SELECT COALESCE(SUM(size),0) c FROM music_songs'),
    transcode_cache_bytes: cacheBytes, transcode_cache_files: cacheFiles,
    transcoder_available: transcoderAvailable(),
    upload_trend: bucket(uploads), play_trend: bucket(plays), download_trend: bucket(downloads),
    top_songs: db.prepare(SONG_SELECT + " WHERE s.status='ok' ORDER BY s.play_count DESC LIMIT 10").all()
      .map(r => adminSongOut(r)),
    top_artists: db.prepare(`SELECT artist AS name, COUNT(*) song_count, SUM(play_count) play_count
      FROM music_songs WHERE status='ok' AND artist!='' GROUP BY artist ORDER BY play_count DESC LIMIT 10`).all(),
    risk_recent: db.prepare('SELECT type, COUNT(*) c FROM music_risk_logs WHERE created_at>=? GROUP BY type')
      .all(Date.now() - 7 * 86400000),
  });
});
/* 风控日志 / 审计 */
adminRouter.get('/music113/risk-logs', requireAnyPerm('security', 'content', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.type) { where.push('r.type=?'); args.push(S(req.query.type, 40)); }
  if (req.query.user_id) { where.push('r.user_id=?'); args.push(Math.floor(Number(req.query.user_id)) || 0); }
  const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM music_risk_logs r' + w).get(...args).c;
  const rows = db.prepare(`SELECT r.*, u.username FROM music_risk_logs r
    LEFT JOIN users u ON u.id=r.user_id ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...args, size, offset);
  ok(res, { list: rows, total, page, size });
});
adminRouter.get('/music113/audit', requireAnyPerm('security', 'logs', 'content'), (req, res) => {
  const { page, size, offset } = pageOf(req, 30);
  const total = db.prepare('SELECT COUNT(*) c FROM music_audit').get().c;
  const rows = db.prepare('SELECT * FROM music_audit ORDER BY id DESC LIMIT ? OFFSET ?').all(size, offset);
  ok(res, { list: rows, total, page, size });
});

module.exports = { userRouter, adminRouter, init,
  _test: { detectAudioFormat, detectImageExt, parseRange, getConfig, sanitizeConfigPatch, MUSIC_DIR } };

/* 父级挂载建议（server.js，与 v113 相邻）：
 *   const music113 = require('./routes/music113');
 *   app.use('/api', music113.userRouter);        // 须在 extras 全局鉴权之前（自带 auth）
 *   app.use('/admin/api', music113.adminRouter); // 须在主 admin 路由之前（自带 adminAuth+权限校验）
 * 无需放大 express.json（上传为 multipart）；部署时确保 data/music/ 可写且随 data/ 一起备份，
 * 覆盖部署跳过 data/ 时音乐文件与曲库天然保留。
 */
