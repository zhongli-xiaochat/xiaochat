/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.170 小聊云盘：全格式文件/视频/照片/文件夹/软件包，云服务器存储。
   分片断点续传、文件夹批量、预览、分享链接、容量后台可配。
   文件存 data/cloud（非公开静态目录），下载走鉴权或短时签名/分享令牌。
   网速不做人为限速，但实际速度受服务器带宽与用户网络限制，不虚假宣传不限速。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
const adminRouter = express.Router();
const ROOT = path.join(__dirname, '..', '..', 'data', 'cloud');
const TMP = path.join(__dirname, '..', '..', 'data', 'cloud-tmp');
fs.mkdirSync(ROOT, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });

db.exec(`CREATE TABLE IF NOT EXISTS cloud_files(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, parent_id INTEGER DEFAULT 0,
 name TEXT NOT NULL, rel_path TEXT DEFAULT '', is_dir INTEGER DEFAULT 0, size INTEGER DEFAULT 0,
 mime TEXT DEFAULT '', ext TEXT DEFAULT '', share_token TEXT DEFAULT '', share_expires INTEGER DEFAULT 0,
 download_count INTEGER DEFAULT 0, created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_cloud_user_parent ON cloud_files(user_id,parent_id,id);
CREATE TABLE IF NOT EXISTS cloud_uploads(
 id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, parent_id INTEGER DEFAULT 0, name TEXT NOT NULL,
 rel_path TEXT DEFAULT '', total INTEGER DEFAULT 0, chunk_size INTEGER DEFAULT 4194304,
 mime TEXT DEFAULT '', status TEXT DEFAULT 'uploading', created_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0);`);

function setting(k, d) { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } }
function setSetting(k, v) { db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); }
function cfg() {
  return {
    enabled: setting('cloud170_enabled', '1') !== '0',
    quotaMb: Math.max(10, Math.min(1024 * 1024, parseInt(setting('cloud170_quota_mb', '10240'), 10) || 10240)),
    maxFileMb: Math.max(1, Math.min(1024 * 1024, parseInt(setting('cloud170_max_file_mb', '2048'), 10) || 2048)),
    chunkMb: 4,
  };
}
function usedBytes(uid) { const r = db.prepare('SELECT COALESCE(SUM(size),0) s FROM cloud_files WHERE user_id=? AND is_dir=0').get(uid); return Number(r.s || 0); }
function cleanName(s) { return String(s || '').replace(/[\\/\0<>:"|?*]/g, '_').trim().slice(0, 180) || '未命名'; }
function cleanRel(s) {
  return String(s || '').split(/[\\/]+/).map(cleanName).filter(x => x && x !== '.' && x !== '..').slice(0, 12).join('/');
}
function extOf(name) { const m = String(name || '').toLowerCase().match(/\.([a-z0-9]{1,16})$/); return m ? m[1] : ''; }
function ensureFolder(uid, parentId, relDir) {
  let parent = Number(parentId || 0);
  if (parent) { const p = db.prepare('SELECT id FROM cloud_files WHERE id=? AND user_id=? AND is_dir=1').get(parent, uid); if (!p) parent = 0; }
  if (!relDir) return parent;
  for (const part of relDir.split('/').filter(Boolean)) {
    let row = db.prepare('SELECT id FROM cloud_files WHERE user_id=? AND parent_id=? AND name=? AND is_dir=1').get(uid, parent, part);
    if (!row) {
      const now = Date.now();
      const info = db.prepare('INSERT INTO cloud_files(user_id,parent_id,name,is_dir,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(uid, parent, part, 1, now, now);
      row = { id: Number(info.lastInsertRowid) };
    }
    parent = row.id;
  }
  return parent;
}
function fileOut(r) {
  return { id: r.id, parent_id: r.parent_id, name: r.name, is_dir: !!r.is_dir, size: Number(r.size || 0), mime: r.mime || '', ext: r.ext || '', download_count: r.download_count || 0, created_at: r.created_at, updated_at: r.updated_at, shared: !!r.share_token && r.share_expires > Date.now() };
}
function diskPath(row) { return path.join(ROOT, String(row.user_id), String(row.id) + '.bin'); }
function sendFile(req, res, row, inline) {
  const fp = diskPath(row);
  if (!fs.existsSync(fp)) return res.status(404).json({ code: 404, msg: '文件不存在或已被删除' });
  const size = fs.statSync(fp).size;
  const safeMime = inline && /^(image|video|audio)\//.test(row.mime || '') || inline && ['application/pdf', 'text/plain'].includes(row.mime) ? row.mime : 'application/octet-stream';
  res.setHeader('Content-Type', safeMime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(row.name));
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : size - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end >= size) end = size - 1;
      if (start > end) return res.status(416).end();
      res.status(206); res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`); res.setHeader('Content-Length', end - start + 1);
      return fs.createReadStream(fp, { start, end }).pipe(res);
    }
  }
  res.setHeader('Content-Length', size);
  fs.createReadStream(fp).pipe(res);
}
function signDownload(row, uid) {
  const exp = Date.now() + 10 * 60 * 1000;
  const payload = `${row.id}.${uid}.${exp}`;
  const key = crypto.createHash('sha256').update('xc-cloud170:' + String(process.env.JWT_SECRET || '')).digest();
  const sig = crypto.createHmac('sha256', key).update(payload).digest('hex');
  return Buffer.from(payload + '.' + sig).toString('base64url');
}
function verifyDownload(token) {
  try {
    const raw = Buffer.from(String(token || ''), 'base64url').toString('utf8');
    const [id, uid, exp, sig] = raw.split('.');
    if (!id || !uid || Number(exp) < Date.now()) return null;
    const key = crypto.createHash('sha256').update('xc-cloud170:' + String(process.env.JWT_SECRET || '')).digest();
    const expect = crypto.createHmac('sha256', key).update(`${id}.${uid}.${exp}`).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(sig || ''), Buffer.from(expect))) return null;
    return db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=?').get(Number(id), Number(uid));
  } catch { return null; }
}

router.get('/cloud170/status', auth, (req, res) => {
  const c = cfg(); const used = usedBytes(req.userId);
  const count = db.prepare('SELECT COUNT(*) c FROM cloud_files WHERE user_id=? AND is_dir=0').get(req.userId).c;
  res.json({ ok: true, enabled: c.enabled, used, quota: c.quotaMb * 1024 * 1024, quota_mb: c.quotaMb, max_file_mb: c.maxFileMb, chunk_size: c.chunkMb * 1024 * 1024, file_count: count, speed_note: '不做人为限速，实际速度取决于服务器带宽和你的网络' });
});
router.get('/cloud170/list', auth, (req, res) => {
  const parent = Number(req.query.parent || 0);
  const q = String(req.query.q || '').trim().slice(0, 80);
  let rows;
  if (q) rows = db.prepare('SELECT * FROM cloud_files WHERE user_id=? AND name LIKE ? ORDER BY is_dir DESC, updated_at DESC LIMIT 500').all(req.userId, '%' + q + '%');
  else rows = db.prepare('SELECT * FROM cloud_files WHERE user_id=? AND parent_id=? ORDER BY is_dir DESC, name COLLATE NOCASE ASC LIMIT 1000').all(req.userId, parent);
  let crumbs = [];
  if (parent && !q) {
    let cur = db.prepare('SELECT id,parent_id,name FROM cloud_files WHERE id=? AND user_id=?').get(parent, req.userId);
    while (cur) { crumbs.unshift({ id: cur.id, name: cur.name }); cur = cur.parent_id ? db.prepare('SELECT id,parent_id,name FROM cloud_files WHERE id=? AND user_id=?').get(cur.parent_id, req.userId) : null; }
  }
  res.json({ ok: true, parent, crumbs, files: rows.map(fileOut) });
});
router.post('/cloud170/folder', auth, (req, res) => {
  const parent = ensureFolder(req.userId, req.body.parent_id, '');
  const name = cleanName(req.body.name);
  const now = Date.now();
  const info = db.prepare('INSERT INTO cloud_files(user_id,parent_id,name,is_dir,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(req.userId, parent, name, 1, now, now);
  res.json({ ok: true, file: fileOut(db.prepare('SELECT * FROM cloud_files WHERE id=?').get(Number(info.lastInsertRowid))) });
});
router.post('/cloud170/upload/init', auth, (req, res) => {
  const c = cfg(); if (!c.enabled) return res.status(403).json({ code: 403, msg: '云盘已关闭' });
  const name = cleanName(req.body.name); const size = Number(req.body.size || 0);
  if (!Number.isFinite(size) || size < 0) return res.status(400).json({ code: 400, msg: '文件大小不对' });
  if (size > c.maxFileMb * 1024 * 1024) return res.status(413).json({ code: 413, msg: `单文件上限 ${c.maxFileMb}MB，可联系站长在后台调高` });
  if (usedBytes(req.userId) + size > c.quotaMb * 1024 * 1024) return res.status(413).json({ code: 413, msg: '云盘容量不足，请删除旧文件或联系站长调高容量' });
  const rel = cleanRel(req.body.relative_path || '');
  const relDir = rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '';
  const parent = ensureFolder(req.userId, req.body.parent_id, relDir);
  const chunkSize = c.chunkMb * 1024 * 1024;
  /* 断点续传：同用户同名同大小同目录未完成任务复用 */
  let up = db.prepare("SELECT * FROM cloud_uploads WHERE user_id=? AND parent_id=? AND name=? AND total=? AND status='uploading' AND expires_at>? ORDER BY created_at DESC LIMIT 1").get(req.userId, parent, name, size, Date.now());
  if (!up) {
    const id = crypto.randomBytes(16).toString('hex');
    db.prepare('INSERT INTO cloud_uploads(id,user_id,parent_id,name,rel_path,total,chunk_size,mime,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id, req.userId, parent, name, rel, size, chunkSize, String(req.body.mime || '').slice(0, 120), Date.now(), Date.now() + 7 * 86400000);
    up = db.prepare('SELECT * FROM cloud_uploads WHERE id=?').get(id);
  }
  const dir = path.join(TMP, up.id); fs.mkdirSync(dir, { recursive: true });
  const received = fs.readdirSync(dir).filter(x => /^\d+$/.test(x)).map(Number).sort((a, b) => a - b);
  res.json({ ok: true, upload_id: up.id, chunk_size: chunkSize, chunks: Math.max(1, Math.ceil(size / chunkSize)), received, parent_id: parent });
});
router.put('/cloud170/upload/:id/:index', auth, express.raw({ limit: '9mb', type: '*/*' }), (req, res) => {
  const up = db.prepare("SELECT * FROM cloud_uploads WHERE id=? AND user_id=? AND status='uploading'").get(req.params.id, req.userId);
  if (!up) return res.status(404).json({ code: 404, msg: '上传任务不存在或已过期' });
  const idx = Number(req.params.index); const chunks = Math.max(1, Math.ceil(up.total / up.chunk_size));
  if (!Number.isInteger(idx) || idx < 0 || idx >= chunks) return res.status(400).json({ code: 400, msg: '分片序号不对' });
  const expect = idx === chunks - 1 ? up.total - idx * up.chunk_size : up.chunk_size;
  if (!Buffer.isBuffer(req.body) || req.body.length !== expect) return res.status(400).json({ code: 400, msg: '分片大小不对，请重试' });
  const dir = path.join(TMP, up.id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, String(idx)), req.body);
  db.prepare('UPDATE cloud_uploads SET expires_at=? WHERE id=?').run(Date.now() + 7 * 86400000, up.id);
  res.json({ ok: true, received: idx });
});
router.post('/cloud170/upload/:id/complete', auth, async (req, res) => {
  const up = db.prepare("SELECT * FROM cloud_uploads WHERE id=? AND user_id=? AND status='uploading'").get(req.params.id, req.userId);
  if (!up) return res.status(404).json({ code: 404, msg: '上传任务不存在或已完成' });
  const c = cfg();
  if (usedBytes(req.userId) + up.total > c.quotaMb * 1024 * 1024) return res.status(413).json({ code: 413, msg: '云盘容量不足' });
  const chunks = Math.max(1, Math.ceil(up.total / up.chunk_size));
  const dir = path.join(TMP, up.id);
  for (let i = 0; i < chunks; i++) if (!fs.existsSync(path.join(dir, String(i)))) return res.status(400).json({ code: 400, msg: '还有分片没传完，可断点续传', missing: i });
  const now = Date.now();
  const info = db.prepare('INSERT INTO cloud_files(user_id,parent_id,name,rel_path,is_dir,size,mime,ext,created_at,updated_at) VALUES(?,?,?,?,0,?,?,?,?,?)')
    .run(req.userId, up.parent_id, up.name, up.rel_path, up.total, up.mime, extOf(up.name), now, now);
  const fileId = Number(info.lastInsertRowid);
  const destDir = path.join(ROOT, String(req.userId)); fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, fileId + '.bin');
  try {
    const ws = fs.createWriteStream(dest);
    for (let i = 0; i < chunks; i++) {
      if (up.total === 0) break;
      await new Promise((resolve, reject) => { const rs = fs.createReadStream(path.join(dir, String(i))); rs.on('error', reject); rs.on('end', resolve); rs.pipe(ws, { end: false }); });
    }
    await new Promise(r => ws.end(r));
    if (fs.statSync(dest).size !== up.total) throw new Error('size mismatch');
  } catch (e) {
    try { fs.unlinkSync(dest); } catch {}
    db.prepare('DELETE FROM cloud_files WHERE id=?').run(fileId);
    return res.status(500).json({ code: 500, msg: '文件合并失败，可断点续传重试' });
  }
  db.prepare("UPDATE cloud_uploads SET status='done' WHERE id=?").run(up.id);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  res.json({ ok: true, file: fileOut(db.prepare('SELECT * FROM cloud_files WHERE id=?').get(fileId)) });
});
router.post('/cloud170/rename', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=?').get(Number(req.body.id), req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  const name = cleanName(req.body.name);
  db.prepare('UPDATE cloud_files SET name=?, ext=?, updated_at=? WHERE id=?').run(name, row.is_dir ? '' : extOf(name), Date.now(), row.id);
  res.json({ ok: true });
});
router.delete('/cloud170/file/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  const stack = [row]; const all = [];
  while (stack.length) { const cur = stack.pop(); all.push(cur); if (cur.is_dir) stack.push(...db.prepare('SELECT * FROM cloud_files WHERE user_id=? AND parent_id=?').all(req.userId, cur.id)); }
  for (const r of all) { if (!r.is_dir) try { fs.unlinkSync(diskPath(r)); } catch {} db.prepare('DELETE FROM cloud_files WHERE id=?').run(r.id); }
  res.json({ ok: true, deleted: all.length });
});
router.post('/cloud170/download-token/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  res.json({ ok: true, is_dir:!!row.is_dir, url: '/api/cloud170/download-token/' + signDownload(row, req.userId), name: row.name });
});

const CRC_TABLE=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(buf,crc=0){crc^=0xFFFFFFFF;for(const b of buf)crc=CRC_TABLE[(crc^b)&255]^(crc>>>8);return (crc^0xFFFFFFFF)>>>0;}
async function sendFolderZip(req,res,row){
 const files=[];const stack=[{row,prefix:row.name}];
 while(stack.length){const{row:cur,prefix}=stack.pop();
  if(cur.is_dir){for(const c of db.prepare('SELECT * FROM cloud_files WHERE user_id=? AND parent_id=? ORDER BY name').all(row.user_id,cur.id))stack.push({row:c,prefix:prefix+'/'+c.name});}
  else files.push({row:cur,name:prefix});}
 res.setHeader('Content-Type','application/zip');res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(row.name+'.zip'));
 const central=[];let offset=0;
 const write=b=>{offset+=b.length;return new Promise(r=>res.write(b,r));};
 for(const f of files){const fp=diskPath(f.row);if(!fs.existsSync(fp))continue;
  const data=fs.readFileSync(fp);const crc=crc32(data);const nameBuf=Buffer.from(f.name,'utf8');
  const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x800,6);lh.writeUInt16LE(0,8);
  lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(nameBuf.length,26);
  const localOffset=offset;await write(lh);await write(nameBuf);await write(data);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x800,8);
  ch.writeUInt32LE(crc,16);ch.writeUInt32LE(data.length,20);ch.writeUInt32LE(data.length,24);ch.writeUInt16LE(nameBuf.length,28);ch.writeUInt32LE(localOffset,42);
  central.push(Buffer.concat([ch,nameBuf]));}
 const cdStart=offset;for(const c of central)await write(c);
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(central.length,8);end.writeUInt16LE(central.length,10);
 end.writeUInt32LE(offset-cdStart,12);end.writeUInt32LE(cdStart,16);res.end(end);
}
router.get('/cloud170/download-token/:token', (req, res) => {
  const row = verifyDownload(req.params.token);
  if (!row) return res.status(403).json({ code: 403, msg: '下载链接已过期，请回云盘重新点下载' });
  db.prepare('UPDATE cloud_files SET download_count=download_count+1 WHERE id=?').run(row.id);
  if(row.is_dir)return sendFolderZip(req,res,row);
  sendFile(req, res, row, false);
});
router.get('/cloud170/preview/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=? AND is_dir=0').get(Number(req.params.id), req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  sendFile(req, res, row, true);
});
router.post('/cloud170/share/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE id=? AND user_id=? AND is_dir=0').get(Number(req.params.id), req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  const days = Math.max(1, Math.min(365, Number(req.body.days || 7)));
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('UPDATE cloud_files SET share_token=?, share_expires=? WHERE id=?').run(token, Date.now() + days * 86400000, row.id);
  res.json({ ok: true, url: '/api/cloud170/share/' + token, expires_days: days });
});
router.post('/cloud170/unshare/:id', auth, (req, res) => {
  db.prepare("UPDATE cloud_files SET share_token='', share_expires=0 WHERE id=? AND user_id=?").run(Number(req.params.id), req.userId);
  res.json({ ok: true });
});
router.get('/cloud170/share/:token', (req, res) => {
  const row = db.prepare('SELECT * FROM cloud_files WHERE share_token=? AND is_dir=0 AND share_expires>?').get(req.params.token, Date.now());
  if (!row) return res.status(404).json({ code: 404, msg: '分享链接不存在或已过期' });
  db.prepare('UPDATE cloud_files SET download_count=download_count+1 WHERE id=?').run(row.id);
  sendFile(req, res, row, false);
});

/* 后台容量配置 */
try {
  const { adminAuth } = require('../middleware/admin-auth');
  adminRouter.use(adminAuth);
  adminRouter.get('/config', (req, res) => {
    const c = cfg();
    const total = db.prepare('SELECT COALESCE(SUM(size),0) s, COUNT(*) c FROM cloud_files WHERE is_dir=0').get();
    res.json({ ok: true, ...c, total_used: Number(total.s || 0), total_files: total.c });
  });
  adminRouter.post('/config', (req, res) => {
    if (req.body.enabled !== undefined) setSetting('cloud170_enabled', req.body.enabled ? '1' : '0');
    if (req.body.quota_mb !== undefined) setSetting('cloud170_quota_mb', Math.max(10, Math.min(1024 * 1024, Number(req.body.quota_mb) || 10240)));
    if (req.body.max_file_mb !== undefined) setSetting('cloud170_max_file_mb', Math.max(1, Math.min(1024 * 1024, Number(req.body.max_file_mb) || 2048)));
    res.json({ ok: true, ...cfg() });
  });
} catch {}

module.exports = { router, adminRouter };
