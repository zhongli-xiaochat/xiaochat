/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { auth } = require('../middleware/auth');
const router = express.Router();
const V = require('../utils/validate'); // (v1.16.0·①)

const UPLOAD_ROOT = path.join(__dirname, '../../uploads');
const LIMITS = { image: 2 * 1024 * 1024, video: 100 * 1024 * 1024, file: 50 * 1024 * 1024, avatar: 2 * 1024 * 1024 };
const EXT_WHITELIST = {
  image: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
  avatar: ['.jpg', '.jpeg', '.png', '.webp', '.gif'],
  video: ['.mp4', '.webm', '.mov', '.mkv'],
  file: null // 文件不限扩展名，但禁止可执行脚本类
};
// 站长明确放行 .apk（安装包分享刚需，靠 checkMagic 验 ZIP 文件头防伪装）；其余可执行格式继续禁止
const FORBIDDEN_EXT = ['.php', '.js', '.sh', '.exe', '.bat', '.cmd', '.com', '.scr', '.html', '.htm', '.jsp', '.asp', '.aspx', '.svg', '.xml', '.jar', '.py', '.rb', '.pl', '.dll', '.so', '.msi', '.xhtml', '.shtml', '.mjs', '.cjs', '.phtml', '.jspx', '.hta', '.swf', '.xht', '.xml', '.xsl', '.xslt', '.wasm', '.ps1', '.vbs', '.wsf', '.reg', '.lnk', '.inf', '.scf', '.gadget', '.msp', '.cpl', '.ins', '.isp', '.jse', '.vbe', '.wsc', '.wsh', '.sct', '.shb', '.application', '.xbap', '.xaml', '.deploy', '.action', '.do', '.pyo', '.pyc', '.cgi', '.cfm', '.ashx', '.asmx', '.axd', '.config', '.cshtml', '.razor', '.ejs', '.hbs', '.njk', '.twig', '.erb', '.ftl', '.vm', '.gohtml', '.tmpl', '.tpl'];

// 统计某用户已上传文件总大小（按文件名时间戳无法区分用户，改用简单台账表）
const db = require('../db');
db.exec(`CREATE TABLE IF NOT EXISTS upload_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, url TEXT, size INTEGER, created_at INTEGER
)`);

/* v1.23.56 上传配额原子预留：落盘前/扫描前先占额，并发合计不超配额；
   成功记账同事务消费预留，失败/过期释放。分片 init 预留、complete 消费、取消释放。 */
db.exec(`CREATE TABLE IF NOT EXISTS upload_reservations1289(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, size INTEGER NOT NULL,
  kind TEXT DEFAULT '', ref TEXT DEFAULT '', expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`);
function reservedBytes(uid, excludeId) {
  const r = db.prepare('SELECT COALESCE(SUM(size),0) s FROM upload_reservations1289 WHERE user_id=? AND expires_at>? AND id<>?')
    .get(uid, Date.now(), excludeId || 0);
  return r ? r.s : 0;
}
function reserveQuota(uid, size, kind, ref, ttlMs) {
  const { quotaOf } = require('../utils/speed');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM upload_reservations1289 WHERE expires_at<=?').run(Date.now());
    const q = quotaOf(uid);
    const reserved = reservedBytes(uid);
    if (q.used + reserved + size > q.quota) {
      db.exec('ROLLBACK');
      return { ok: false, used: q.used, reserved, quota: q.quota };
    }
    const info = db.prepare('INSERT INTO upload_reservations1289(user_id,size,kind,ref,expires_at,created_at) VALUES(?,?,?,?,?,?)')
      .run(uid, size, kind || '', ref || '', Date.now() + (ttlMs || 3600e3), Date.now());
    db.exec('COMMIT');
    return { ok: true, id: Number(info.lastInsertRowid), used: q.used, reserved, quota: q.quota };
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function adjustReservation(id, uid, size) {
  if (!id) return { ok: true };
  const { quotaOf } = require('../utils/speed');
  db.exec('BEGIN IMMEDIATE');
  try {
    const q = quotaOf(uid);
    const reserved = reservedBytes(uid, id);
    if (q.used + reserved + size > q.quota) { db.exec('ROLLBACK'); return { ok: false, used: q.used, reserved, quota: q.quota }; }
    db.prepare('UPDATE upload_reservations1289 SET size=? WHERE id=? AND user_id=?').run(size, id, uid);
    db.exec('COMMIT');
    return { ok: true, used: q.used, reserved, quota: q.quota };
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function releaseReservation(idOrRef, byRef) {
  try {
    if (byRef) db.prepare('DELETE FROM upload_reservations1289 WHERE ref=?').run(String(idOrRef));
    else if (idOrRef) db.prepare('DELETE FROM upload_reservations1289 WHERE id=?').run(idOrRef);
  } catch {}
}
function settleLedger(uid, url, size, reservationId) {
  const { quotaOf } = require('../utils/speed');
  db.exec('BEGIN IMMEDIATE');
  try {
    const q = quotaOf(uid);
    const reserved = reservedBytes(uid, reservationId || 0);
    if (q.used + reserved + size > q.quota) { db.exec('ROLLBACK'); return { ok: false, used: q.used, reserved, quota: q.quota }; }
    db.prepare('INSERT INTO upload_ledger (user_id, url, size, created_at) VALUES (?,?,?,?)').run(uid, url, size, Date.now());
    if (reservationId) db.prepare('DELETE FROM upload_reservations1289 WHERE id=?').run(reservationId);
    db.exec('COMMIT');
    return { ok: true };
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

function userUsedBytes(uid) {
  const row = db.prepare('SELECT COALESCE(SUM(size),0) s FROM upload_ledger WHERE user_id=?').get(uid);
  return row.s || 0;
}

function makeUpload(subDir) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(UPLOAD_ROOT, subDir);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 10) + ext);
    }
  });
  return multer({
    storage,
    // (v1.16.0·①) 字段数/字段大小/文件数一并设限：旧版只限单文件大小，
    // multipart 可塞成千上万个文本字段耗内存/CPU（畸形报文面）
    limits: { fileSize: LIMITS[subDir], files: 1, fields: 20, fieldSize: 64 * 1024, parts: 25 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (FORBIDDEN_EXT.includes(ext)) return cb(new Error('禁止上传该类型文件'));
      const wl = EXT_WHITELIST[subDir];
      if (wl && !wl.includes(ext)) return cb(new Error('不支持的文件格式：' + ext));
      cb(null, true);
    }
  }).single('file');
}

/* (R3) 图片尺寸解析（零依赖读文件头：PNG/JPEG/GIF/WebP），供前端原图/缩略图双轨展示 */
function imageSize(filePath, ext) {
  try {
    const buf = Buffer.alloc(64 * 1024);
    const fd = fs.openSync(filePath, 'r');
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const b = buf.subarray(0, n);
    if (ext === '.png') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (ext === '.gif') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (ext === '.webp') {
      const fmt = b.toString('ascii', 12, 16);
      if (fmt === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (fmt === 'VP8L') { const v = b.readUInt32LE(21); return { width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff) }; }
      if (fmt === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      return null;
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker >= 0xc0 && marker <= 0xc3) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        const len = b.readUInt16BE(i + 2);
        if (!len) break;
        i += 2 + len;
      }
    }
  } catch {}
  return null;
}
/* (R3) 缩略图：ffmpeg 把图片长边压到 480 生成同名 .jpg 到 thumb/ 子目录（同步短超时，失败静默走原图） */
function makeThumb(filePath, subDir, fileName) {
  try {
    const dir = path.join(UPLOAD_ROOT, subDir, 'thumb');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, fileName.replace(/\.[^.]+$/, '') + '.jpg');
    require('child_process').execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', filePath, '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', '-q:v', '5', out], { timeout: 5000 }, () => {});
    return '/uploads/' + subDir + '/thumb/' + path.basename(out);
  } catch {}
  return '';
}

function handle(subDir) {
  return (req, res) => {
    // f29 存储配额：三档走后台设置（默认普通 200MB / VIP 1GB / SVIP 2GB），users.storage_quota_override 单独覆盖优先
    // 已用量 + 本文件大小超额 → 413 {code:'QUOTA', used, quota}
    const { quotaOf } = require('../utils/speed');
    const q = quotaOf(req.userId);
    if (q.used + reservedBytes(req.userId) >= q.quota) {
      return res.status(413).json({ code: 'QUOTA', msg: '存储空间已满，请清理文件或升级会员/联系管理员调整配额', used: q.used, quota: q.quota });
    }
    /* 落盘前原子预留（按 Content-Length 估算、无长度按本类上限）：并发上传
       在写盘前就占额，超额直接 413 不落盘，防瞬时填盘。 */
    const clen = Number(req.headers['content-length']) || 0;
    const estimate = clen > 0 ? Math.max(0, Math.min(clen - 65536, LIMITS[subDir])) : LIMITS[subDir]; // 扣 multipart 开销估算，落盘后按真实大小校准
    const rsv = reserveQuota(req.userId, estimate, subDir, '', 3600e3);
    if (!rsv.ok) {
      return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额（含在途上传预留）', used: rsv.used, reserved: rsv.reserved, quota: rsv.quota });
    }
    let settled = false;
    res.on('finish', () => { if (!settled) releaseReservation(rsv.id); });
    makeUpload(subDir)(req, res, async err => {
      if (err) return res.status(400).json({ msg: err.message });
      if (!req.file) return res.status(400).json({ msg: '没有收到文件' });
      if (!req.file.size) { try { fs.unlinkSync(req.file.path); } catch (e) {} return res.status(400).json({ msg: '文件为空' }); }
      // 预留按真实大小校准（chunked 无长度/估算偏差在此收口），扫描期间持续占额
      const adj = adjustReservation(rsv.id, req.userId, req.file.size);
      if (!adj.ok) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额（含在途上传预留）', used: adj.used, reserved: adj.reserved, quota: adj.quota });
      }
      // 文件头校验：扩展名对不上真实内容的一律删掉拒绝
      const { checkMagic } = require('../utils/file');
      const ext = path.extname(req.file.filename).toLowerCase();
      if (!checkMagic(req.file.path, ext)) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        return res.status(400).json({ msg: '文件内容与格式不符，已拒绝' });
      }
      // (23) 安全管家特征扫描：同步只读前 512KB 做模式匹配（毫秒级，不拖上传）；
      // 命中恶意特征 → 文件移入隔离区（非 Web 目录）+ 告警，拒绝本次上传。策略开关 sec_policy_upload_scan 后台可关（默认开）。
      try {
        const scan = require('../utils/filescan');
        if (scan.policy('upload_scan', '1') === '1') {
          // (性能优化·流式哈希) 流式算全文件 sha256 + 头 512KB 特征，不整读内存
          const r = await scan.scanFile(req.file.path, req.file.originalname);
          if (r.hit) {
            await scan.quarantineFile(req.file.path, { userId: req.userId, fileName: req.file.originalname, hit: r.hit });
            return res.status(400).json({ msg: '文件命中安全特征（' + r.hit + '），已被隔离', code: 'SEC_BLOCKED' });
          }
        }
      } catch (e) { /* 扫描异常不阻断正常上传（fail-open 并记录） */ try { require('../utils/filescan').audit(0, 'scan_error', e.message); } catch {} }
      const url = '/uploads/' + subDir + '/' + req.file.filename;
      // (v1.15.0) 病毒查杀：≤8MB 同步快扫，明确恶意 → 隔离不落 uploads 并拒绝；
      // 可疑放行登记；>8MB 登记 pending 入异步队列回填（恶意回填时隔离）。正常文件不误拦。
      let virusInfo = null;
      try {
        const v = require('../utils/virus-engine').scanUpload({
          filePath: req.file.path, originalName: req.file.originalname, userId: req.userId, url });
        virusInfo = { verdict: v.verdict, score: v.score, file_id: v.fileId, pending: !!v.pending };
        if (v.blocked) {
          return res.status(400).json({ msg: '文件命中病毒特征（' + v.hits.map(h => h.name).join('；') + '），已被隔离拦截',
            code: 'VIRUS_BLOCKED', virus: virusInfo, hits: v.hits });
        }
      } catch (e) { /* 查杀异常不阻断正常上传（fail-open 并审计） */
        try { require('../utils/virus-engine').audit('system', 0, 'upload_scan_error', 'virus_file', '', { error: e.message, file_name: req.file.originalname }); } catch {}
      }
      const settledR = settleLedger(req.userId, url, req.file.size, rsv.id);
      if (!settledR.ok) {
        try { fs.unlinkSync(req.file.path); } catch (e) {}
        return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额', used: settledR.used, quota: settledR.quota });
      }
      settled = true;
      // (R3) 图片双轨元数据：尺寸 + 缩略图（消息渲染优先缩略图、点开看原图）
      let imgMeta = {};
      if (subDir === 'image' || subDir === 'avatar') {
        const sz = imageSize(req.file.path, ext);
        if (sz) imgMeta = { width: sz.width, height: sz.height };
        const thumb = makeThumb(req.file.path, subDir, req.file.filename); try{require('./quality174').enqueueImage(url);}catch{} /*174 WebP异步*/
        if (thumb) imgMeta.thumb_url = thumb;
      }
      // 视频管线：所有视频入异步转码队列（多档 MP4，按发布者等级封顶），上传响应不阻塞
      let transcode = '';
      if (subDir === 'video') {
        try { const v = require('../utils/video'); v.enqueue(url, req.userId, req.body && req.body.preset); transcode = v.hasFfmpeg() === false ? 'skipped_no_ffmpeg' : 'queued'; } catch (e) {}
      }
      res.json({ url, name: V.cleanText(req.file.originalname, 200), size: req.file.size, transcode, virus: virusInfo, ...imgMeta }); // (v1.16.0·①) 原始文件名清洗后回前端，防控制符/超长名进消息 file_name
    });
  };
}

/* ================= (33·B) 视频分片上传（断点续传） =================
   会话目录 uploads/chunks/<id>/：meta.json + part-<idx> 文件。init 带 file 指纹（name+size），
   重试时用同一 uploadId 调 GET 状态拿到 received[]，只补缺失分片 = 真续传，不是整文件重传。 */
const CHUNK_ROOT = path.join(UPLOAD_ROOT, 'chunks');
const CHUNK_SIZE = 2 * 1024 * 1024;
fs.mkdirSync(CHUNK_ROOT, { recursive: true });
// 清扫 24 小时前的残留会话：启动一次 + 每小时周期（防残留填满磁盘）
function sweepChunks() {
  try {
    for (const d of fs.readdirSync(CHUNK_ROOT)) {
      const p = path.join(CHUNK_ROOT, d);
      if (fs.statSync(p).isDirectory() && Date.now() - fs.statSync(p).mtimeMs > 24 * 3600 * 1000) { fs.rmSync(p, { recursive: true, force: true }); releaseReservation(d, true); }
    }
  } catch {}
}
sweepChunks();
try { db.prepare('DELETE FROM upload_reservations1289 WHERE expires_at<=?').run(Date.now()); } catch {}
setInterval(sweepChunks, 3600e3).unref?.();
function chunkDir(id) { return path.join(CHUNK_ROOT, String(id).replace(/[^a-zA-Z0-9]/g, '')); }
function readMeta(id) {
  try { return JSON.parse(fs.readFileSync(path.join(chunkDir(id), 'meta.json'), 'utf8')); } catch { return null; }
}
function receivedOf(id) {
  try { return fs.readdirSync(chunkDir(id)).filter(f => /^part-\d+$/.test(f)).map(f => Number(f.slice(5))).filter(n => Number.isInteger(n) && n >= 0 && n < 100000).sort((a, b) => a - b); } catch { return []; }
}
/* (38·K) 分片大小改为 init 时协商：客户端按网络实测在 1–8MB 间选档，服务端钳制后
 * 写入 meta 并按此校验每片大小与总片数；老客户端不传 chunkSize → 默认 2MB 兼容。
 * 完整性校验不减：complete 仍验总大小 + 魔数 + 安全扫描。multer 上限按最大档放行。 */
const CHUNK_MAX = 8 * 1024 * 1024;
/* (性能优化·流式) 分片直落磁盘临时名（旧版 memoryStorage 每片占 8MB 内存+
 * writeFileSync 同步落盘）；大小校验通过后 rename 成正式 part，失败删临时文件。 */
const chunkDisk = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, chunkDir(req.params.id)),
    filename: (req, file, cb) => cb(null, 'part-' + Number(req.params.idx) + '.tmp-' + Math.random().toString(36).slice(2, 10)),
  }),
  limits: { fileSize: CHUNK_MAX + 1024, files: 1, fields: 10, fieldSize: 16 * 1024, parts: 15 },
});
function metaChunkSize(meta) { const n = Number(meta && meta.chunkSize) || 0; return n >= 512 * 1024 && n <= CHUNK_MAX ? n : CHUNK_SIZE; }

router.post('/chunk/init', auth, (req, res) => {
  const name = V.cleanText(req.body.name, 200);
  const size = V.strictInt(req.body.size) || 0; // (v1.16.0·①) 小数/布尔/数组 size 拒绝，防分片期望大小算错
  const ext = path.extname(name).toLowerCase();
  /* (v1.16.1·聊天) 分片扩到图片/文件：原图档图片常超单文件 2MB 上限，弱网大图需断点续传。
     kind 白名单+各自上限：image 20MB（原图）/ file 50MB / video 100MB（默认，兼容老客户端）。 */
  const kind = ['image', 'file', 'video'].includes(req.body.kind) ? req.body.kind : 'video';
  const kindLimit = kind === 'image' ? 20 * 1024 * 1024 : LIMITS[kind];
  if (FORBIDDEN_EXT.includes(ext)) return res.status(400).json({ msg: '禁止上传该类型文件' });
  const wl = EXT_WHITELIST[kind];
  if (wl && !wl.includes(ext)) return res.status(400).json({ msg: '不支持的文件格式：' + ext });
  if (!size || size > kindLimit) return res.status(400).json({ msg: '文件大小不合法（上限 ' + Math.round(kindLimit / 1048576) + 'MB）' });
  // (v1.16.0·①) 单用户未完成分片会话上限：旧版可无限 init 刷目录/meta（磁盘填充面）
  try {
    let mine = 0;
    for (const d of fs.readdirSync(CHUNK_ROOT)) {
      const m = readMeta(d);
      if (m && m.userId === req.userId && ++mine >= 10) return res.status(429).json({ msg: '未完成的分片上传太多，请先完成或取消已有上传' });
    }
  } catch {}
  const preset = ['eco', 'balanced', 'orig'].includes(req.body.preset) ? req.body.preset : 'balanced';
  const wantChunk = Number(req.body.chunkSize) || 0;
  const chunkSize = wantChunk ? Math.max(1024 * 1024, Math.min(CHUNK_MAX, Math.floor(wantChunk / (512 * 1024)) * 512 * 1024)) : CHUNK_SIZE;
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  /* 原子预留（与普通上传共用预留表，交叉并发也合计不超）；24 小时过期释放 */
  const rsv = reserveQuota(req.userId, size, 'chunk:' + kind, id, 24 * 3600e3);
  if (!rsv.ok) return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额（含未完成上传预留）', used: rsv.used, reserved: rsv.reserved, quota: rsv.quota });
  fs.mkdirSync(chunkDir(id), { recursive: true });
  fs.writeFileSync(path.join(chunkDir(id), 'meta.json'), JSON.stringify({ userId: req.userId, name, size, ext, preset, chunkSize, kind, createdAt: Date.now() }));
  res.json({ uploadId: id, chunkSize, chunks: Math.ceil(size / chunkSize), received: [] });
});

router.get('/chunk/:id', auth, (req, res) => {
  const meta = readMeta(req.params.id);
  if (!meta || meta.userId !== req.userId) return res.status(404).json({ msg: '上传会话不存在' });
  const cs = metaChunkSize(meta);
  res.json({ uploadId: req.params.id, size: meta.size, chunkSize: cs, chunks: Math.ceil(meta.size / cs), received: receivedOf(req.params.id), preset: meta.preset });
});

router.post('/chunk/:id/:idx(\\d+)', auth, (req, res) => {
  const meta = readMeta(req.params.id);
  if (!meta || meta.userId !== req.userId) return res.status(404).json({ msg: '上传会话不存在' });
  const cs = metaChunkSize(meta);
  const idx = Number(req.params.idx);
  const total = Math.ceil(meta.size / cs);
  if (!Number.isInteger(idx) || idx < 0 || idx >= total) return res.status(400).json({ msg: '分片序号不合法' });
  chunkDisk.single('chunk')(req, res, err => {
    if (err) { if (req.file) try { fs.unlinkSync(req.file.path); } catch {} return res.status(400).json({ msg: err.message }); }
    if (!req.file) return res.status(400).json({ msg: '没有收到分片' });
    const expect = idx === total - 1 ? meta.size - cs * (total - 1) : cs;
    if (req.file.size !== expect) {
      try { fs.unlinkSync(req.file.path); } catch {}
      return res.status(400).json({ msg: '分片大小不符' });
    }
    // (v1.16.0·①) 分片先落临时名再 rename：并发重传同片/同时 complete 时不会读到写一半的分片
    const partPath = path.join(chunkDir(req.params.id), 'part-' + idx);
    try { fs.renameSync(req.file.path, partPath); }
    catch { try { fs.unlinkSync(req.file.path); } catch {} return res.status(500).json({ msg: '分片保存失败' }); }
    res.json({ ok: true, received: receivedOf(req.params.id) });
  });
});

router.post('/chunk/:id/complete', auth, async (req, res) => {
  const meta = readMeta(req.params.id);
  if (!meta || meta.userId !== req.userId) return res.status(404).json({ msg: '上传会话不存在' });
  const total = Math.ceil(meta.size / metaChunkSize(meta));
  const got = receivedOf(req.params.id);
  // (v1.16.0·①) 分片集合必须恰为 0..total-1：旧版只比数量，part-0+part-99 也算齐，
  // 组装时读 part-1 抛错 500 且留下半成品文件
  if (got.length !== total || got.some((v, i) => v !== i)) return res.status(400).json({ msg: '分片不齐，还差 ' + Math.max(0, total - got.length) + ' 片', received: got });
  /* (v1.16.0·①) 原子认领会话目录（rename）：并发两次 complete 只有一路能组装，
     旧版两路都组装、都记台账（配额双扣/文件双份）。认领后 dir 指向新路径，后续清理照常。 */
  const srcDir = chunkDir(req.params.id);
  const dir = srcDir + '.assembling-' + Math.random().toString(36).slice(2, 10);
  try { fs.renameSync(srcDir, dir); } catch { return res.status(409).json({ msg: '该上传正在组装或已完成，请勿重复提交' }); }
  const kind = ['image', 'file', 'video'].includes(meta.kind) ? meta.kind : 'video'; // (v1.16.1·聊天)
  const finalName = Date.now() + '-' + Math.random().toString(36).slice(2, 10) + meta.ext;
  const finalPath = path.join(UPLOAD_ROOT, kind, finalName);
  try {
    fs.mkdirSync(path.join(UPLOAD_ROOT, kind), { recursive: true });
    // (性能优化·流式组装) 逐片 createReadStream 管道拼接（带背压），
    // 旧版 readFileSync 整片读内存 + ws.write 无背压，100MB 文件内存尖峰。
    const { pipeline } = require('stream/promises');
    const ws = fs.createWriteStream(finalPath);
    try {
      for (let i = 0; i < total; i++) {
        await pipeline(fs.createReadStream(path.join(dir, 'part-' + i)), ws, { end: false });
      }
      ws.end();
      await new Promise((resolve, reject) => { ws.on('finish', resolve); ws.on('error', reject); });
    } catch (e) {
      ws.destroy();
      throw e;
    }
  } catch (e) {
    try { fs.unlinkSync(finalPath); } catch {} // 组装失败清半成品，不留孤儿文件占磁盘
    try { fs.renameSync(dir, srcDir); } catch {} // 会话放回，用户可重试 complete
    return res.status(500).json({ msg: '组装失败' });
  }
  const st = fs.statSync(finalPath);
  if (st.size !== meta.size) { try { fs.unlinkSync(finalPath); } catch {} fs.rmSync(dir, { recursive: true, force: true }); releaseReservation(req.params.id, true); return res.status(400).json({ msg: '组装后大小不符，请重试' }); }
  const { checkMagic } = require('../utils/file');
  if (!checkMagic(finalPath, meta.ext)) { try { fs.unlinkSync(finalPath); } catch {} fs.rmSync(dir, { recursive: true, force: true }); releaseReservation(req.params.id, true); return res.status(400).json({ msg: '文件内容与格式不符，已拒绝' }); }
  try {
    const scan = require('../utils/filescan');
    if (scan.policy('upload_scan', '1') === '1') {
      const r = await scan.scanFile(finalPath, meta.name); // 流式哈希，不整读组装文件
      if (r.hit) { await scan.quarantineFile(finalPath, { userId: req.userId, fileName: meta.name, hit: r.hit }); fs.rmSync(dir, { recursive: true, force: true }); releaseReservation(req.params.id, true); return res.status(400).json({ msg: '文件命中安全特征（' + r.hit + '），已被隔离', code: 'SEC_BLOCKED' }); }
    }
  } catch {}
  // (R3) 配额原子扣减口径对齐单文件上传：complete 时按组装后真实大小查配额，超额删文件拒收
  { const { quotaOf } = require('../utils/speed'); const q = quotaOf(req.userId);
    const ownRsv = db.prepare('SELECT id FROM upload_reservations1289 WHERE ref=? AND user_id=?').get(req.params.id, req.userId);
    if (q.used + reservedBytes(req.userId, ownRsv ? ownRsv.id : 0) + st.size > q.quota) { try { fs.unlinkSync(finalPath); } catch {} fs.rmSync(dir, { recursive: true, force: true }); releaseReservation(req.params.id, true); return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额', used: q.used, quota: q.quota }); } }
  // (v1.15.0) 病毒查杀（分片组装完成后同口径：小文件同步拦截、大文件 pending 异步回填）
  let virusInfo = null;
  try {
    const v = require('../utils/virus-engine').scanUpload({
      filePath: finalPath, originalName: meta.name, userId: req.userId, url: '/uploads/' + kind + '/' + finalName });
    virusInfo = { verdict: v.verdict, score: v.score, file_id: v.fileId, pending: !!v.pending };
    if (v.blocked) {
      fs.rmSync(dir, { recursive: true, force: true }); releaseReservation(req.params.id, true);
      return res.status(400).json({ msg: '文件命中病毒特征（' + v.hits.map(h => h.name).join('；') + '），已被隔离拦截',
        code: 'VIRUS_BLOCKED', virus: virusInfo, hits: v.hits });
    }
  } catch (e) {
    try { require('../utils/virus-engine').audit('system', 0, 'upload_scan_error', 'virus_file', '', { error: e.message, file_name: meta.name }); } catch {}
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const url = '/uploads/' + kind + '/' + finalName;
  const ownRsv2 = db.prepare('SELECT id FROM upload_reservations1289 WHERE ref=? AND user_id=?').get(req.params.id, req.userId);
  const settledR = settleLedger(req.userId, url, st.size, ownRsv2 ? ownRsv2.id : 0);
  if (!settledR.ok) { try { fs.unlinkSync(finalPath); } catch {} releaseReservation(req.params.id, true); return res.status(413).json({ code: 'QUOTA', msg: '存储空间不足：本文件将超出你的配额', used: settledR.used, quota: settledR.quota }); }
  let transcode = '', imgMeta = {};
  if (kind === 'video') { try { const v = require('../utils/video'); v.enqueue(url, req.userId, meta.preset); transcode = v.hasFfmpeg() === false ? 'skipped_no_ffmpeg' : 'queued'; } catch {} }
  if (kind === 'image') { const sz = imageSize(finalPath, meta.ext); if (sz) imgMeta = { width: sz.width, height: sz.height }; const th = makeThumb(finalPath, 'image', finalName); if (th) imgMeta.thumb_url = th; }
  res.json({ url, name: meta.name, size: st.size, transcode, preset: meta.preset, virus: virusInfo, ...imgMeta });
});

router.delete('/chunk/:id', auth, (req, res) => {
  const meta = readMeta(req.params.id);
  if (!meta || meta.userId !== req.userId) return res.status(404).json({ msg: '上传会话不存在' });
  fs.rmSync(chunkDir(req.params.id), { recursive: true, force: true });
  releaseReservation(req.params.id, true);
  res.json({ ok: true });
});

router.post('/image', auth, handle('image'));
router.post('/video', auth, handle('video'));
router.post('/file', auth, handle('file'));
router.post('/avatar', auth, handle('avatar'));

module.exports = router;
