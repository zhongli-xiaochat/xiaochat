/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-update) App 版本更新系统 + 政策条款可编辑
 * - app_versions 表：站长在后台上传 APK、设为最新、写更新说明；用户端检查更新并下载。
 * - 下载接口公开（APK 非敏感资源），支持 Range 断点续传 + 下载计数。
 * - 隐私政策 / 用户协议存配置中心（privacy_policy / terms_of_service），走已有版本/回滚机制；
 *   前台 /api/app/policy 读取，后台为空时前台回退内置静态页，绝不白页。
 * 权限：后台接口需站点设置（siteset）权限，与配置中心同一口径。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const db = require('../db');
const cfg = require('../utils/config');
const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { verifyApk } = require('../utils/apk-verify1289');

db.exec(`CREATE TABLE IF NOT EXISTS app_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app TEXT NOT NULL DEFAULT 'user',
  version_code INTEGER NOT NULL,
  version_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  changelog TEXT NOT NULL DEFAULT '',
  force_update INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 0,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  created_by INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_app_versions_app ON app_versions(app, version_code);`);

for (const [col, def] of [['verified', 'INTEGER DEFAULT 0'], ['cert_sha256', "TEXT DEFAULT ''"], ['package_name', "TEXT DEFAULT ''"]]) {
  try { db.prepare(`ALTER TABLE app_versions ADD COLUMN ${col} ${def}`).run(); } catch {}
}
const APK_DIR = path.join(__dirname, '../../data/app-apks');
fs.mkdirSync(APK_DIR, { recursive: true });

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const fail = (res, status, msg) => res.status(status).json({ code: status, msg });
/* v1.23.56 更新包验真：包名/versionCode/versionName 与填写对账 + v2/v3 签名
   内容摘要与签名复算 + 证书指纹须为本站发布证书。任一不符拒绝入库/激活/下载。 */
function verifyPackage(file, app, versionCode, versionName) {
  return verifyApk(file, {
    expectedPackage: app === 'admin' ? 'com.xiaochat.admin' : 'com.xiaochat.app',
    expectedVersionCode: versionCode || 0,
    expectedVersionName: versionName || '',
  });
}
const _dlVerifyCache = new Map(); // file|mtime|size -> ok，下载不每段重算 300MB
function verifyForDownload(file, row) {
  try {
    const st = fs.statSync(file);
    const key = file + '|' + st.mtimeMs + '|' + st.size + '|' + row.id;
    if (_dlVerifyCache.has(key)) return _dlVerifyCache.get(key);
    const r = verifyPackage(file, row.app, row.version_code, row.version_name);
    _dlVerifyCache.set(key, r.ok);
    if (_dlVerifyCache.size > 64) _dlVerifyCache.clear();
    if (r.ok) { try { db.prepare('UPDATE app_versions SET verified=1,cert_sha256=?,package_name=? WHERE id=?').run(r.certSha256, r.package, row.id); } catch {} }
    return r.ok;
  } catch { return false; }
}

function publicLatest(app) {
  // (v1.16.2) 兜底路径与 release.latestForUser 同口径：停用版不下发（disabled 列由 release 模块补齐，缺列时退回旧查询）
  try { return db.prepare('SELECT * FROM app_versions WHERE app=? AND is_active=1 AND COALESCE(disabled,0)=0 ORDER BY version_code DESC, id DESC LIMIT 1').get(app) || null; }
  catch { return db.prepare('SELECT * FROM app_versions WHERE app=? AND is_active=1 ORDER BY version_code DESC, id DESC LIMIT 1').get(app) || null; }
}
function latestShape(row) {
  if (!row) return null;
  return {
    id: row.id,
    version_name: row.version_name,
    version_code: row.version_code,
    size: row.file_size,
    sha256: row.sha256,
    changelog: row.changelog || '',
    force_update: !!row.force_update,
    published_at: row.created_at,
  };
}

/* ================= 用户端（公开） ================= */
const userRouter = express.Router();

userRouter.get('/check-update', (req, res) => {
  const app = req.query.app === 'admin' ? 'admin' : 'user';
  const cur = Math.max(0, parseInt(req.query.version_code, 10) || 0);
  // (R17) 与 /api/version/latest 同一套灰度/最低兼容判定，旧客户端无感升级
  let latest = null, shape = null;
  try {
    const rel = require('./release');
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../middleware/auth');
    let user = null;
    try {
      const tok = (req.headers.authorization || '').replace('Bearer ', '');
      if (tok) { const p = jwt.verify(tok, JWT_SECRET, { algorithms: ['HS256'] }); user = db.prepare('SELECT id, role, vip_level, vip_until FROM users WHERE id=?').get(p.uid) || null; }
    } catch {}
    latest = rel.latestForUser(app, user);
    shape = rel.versionShape(latest, cur);
  } catch { latest = publicLatest(app); shape = latestShape(latest); }
  const has = !!(latest && latest.version_code > cur && latest.push_enabled !== 0);
  ok(res, { has_update: has, latest: shape, download_url: has ? '/api/app/download/' + latest.id : null });
});

/* (v1.16.2 终检) 下载闸门：此前凭自增 id 即可下载任意版本，停用（紧急下架坏包）
 * 与灰度（ids/group 内测）形同虚设。口径：disabled 一律停下载；灰度版仅命中
 * 用户可下；未发布全量版保留公开下载（后台预览链接/提前分发，APK 非敏感资源）；
 * 带有效后台令牌（siteset）者恒可下，便于下架后取包排查。 */
function downloadAllowed(req, row) {
  try {
    const { verifyAdminToken } = require('../middleware/admin-auth');
    const tok = (req.headers.authorization || '').replace('Bearer ', '');
    if (tok) { const v = verifyAdminToken(tok); if (!v.error && hasPerm(v.user, 'siteset')) return true; }
  } catch {}
  if (row.disabled) return false;
  const mode = row.gray_mode || 'all';
  if (mode === 'all') return true;
  let user = null;
  try {
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../middleware/auth');
    const tok = (req.headers.authorization || '').replace('Bearer ', '');
    if (tok) { const p = jwt.verify(tok, JWT_SECRET, { algorithms: ['HS256'] }); user = db.prepare('SELECT id, role, vip_level, vip_until FROM users WHERE id=?').get(p.uid) || null; }
  } catch {}
  if (!user) return false;
  if (mode === 'ids') return String(row.gray_ids || '').split(/[\s,]+/).map(Number).includes(user.id);
  if (mode === 'group') {
    const vip = (user.vip_level || 0) >= 1 && (user.vip_until || 0) > Date.now();
    const svip = (user.vip_level || 0) >= 2 && (user.vip_until || 0) > Date.now();
    const { isAdminUser } = require('../middleware/admin-auth');
    return { vip, svip, admin: isAdminUser(user), normal: !vip, all: true }[row.gray_group || 'all'] === true;
  }
  return true;
}
userRouter.get('/download/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row || !downloadAllowed(req, row)) return fail(res, 404, '版本不存在');
  const file = path.join(APK_DIR, path.basename(row.file_path));
  if (!fs.existsSync(file)) return fail(res, 404, '安装包文件不存在');
  if (!verifyForDownload(file, row)) return fail(res, 404, '安装包校验未通过，已停止分发');
  const total = fs.statSync(file).size;
  let start = 0, end = total - 1, status = 200;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      if (m[1]) { start = parseInt(m[1], 10); end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1; }
      else if (m[2]) { start = Math.max(0, total - parseInt(m[2], 10)); }
      if (start >= total || end < start) {
        res.setHeader('Content-Range', 'bytes */' + total);
        return fail(res, 416, 'Range 不合法');
      }
      status = 206;
    }
  }
  if (start === 0) {
    try { db.prepare('UPDATE app_versions SET download_count=download_count+1 WHERE id=?').run(row.id); } catch {}
  }
  res.status(status);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="xiaochat-' + row.app + '-v' + row.version_name + '.apk"');
  res.setHeader('Accept-Ranges', 'bytes');
  if (row.sha256) res.setHeader('Digest', 'sha-256=' + Buffer.from(row.sha256, 'hex').toString('base64'));
  res.setHeader('Content-Length', String(end - start + 1));
  if (status === 206) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + total);
  const stream = fs.createReadStream(file, { start, end });
  stream.on('error', () => { try { res.destroy(); } catch {} });
  stream.pipe(res);
});

const POLICY_KEYS = { privacy: 'privacy_policy', terms: 'terms_of_service' };
userRouter.get('/policy', (req, res) => {
  const key = POLICY_KEYS[String(req.query.type || '')];
  if (!key) return fail(res, 400, 'type 须为 privacy 或 terms');
  const content = cfg.getSetting(key) || '';
  let updatedAt = null;
  if (content) {
    const v = db.prepare('SELECT created_at FROM config_versions WHERE key=? ORDER BY id DESC LIMIT 1').get(key);
    updatedAt = v ? v.created_at : null;
  }
  ok(res, { type: String(req.query.type), content, updated_at: updatedAt });
});

/* ================= 后台（siteset 权限） ================= */
const adminRouter = express.Router();
function guard(req, res, next) {
  adminAuth(req, res, () => {
    if (!hasPerm(req.admin, 'siteset')) return fail(res, 403, permDeniedMsg('siteset'));
    next();
  });
}
adminRouter.use(guard);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, APK_DIR),
    filename: (req, file, cb) => cb(null, 'tmp-' + Date.now() + '-' + crypto.randomBytes(6).toString('hex') + '.apk'),
  }),
  limits: { fileSize: 400 * 1024 * 1024 },
});


/* (v1.23.39) 分片上传绕反代 413：大包 APK 已近 300MB，openresty
   client_max_body_size 常见默认远小于此，整包上传到 99% 被拒。
   客户端 4MB 一片顺序直传（每片远低于反代限额），服务端拼文件后
   走与整包上传相同的校验/哈希/入库。断点：init 同名同大小复用
   未完成会话，返回已收片数，客户端从断点续传。 */
const CHUNK_DIR = path.join(APK_DIR, 'chunks');
fs.mkdirSync(CHUNK_DIR, { recursive: true });
const CHUNK_MAX = 400 * 1024 * 1024;
function chunkMeta(id) {
  if (!/^[a-f0-9]{24}$/.test(String(id || ''))) return null;
  const dir = path.join(CHUNK_DIR, id);
  try { return { dir, meta: JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) }; }
  catch { return null; }
}
adminRouter.post('/upload-chunk/init', (req, res) => {
  const b = req.body || {};
  const total = Math.floor(Number(b.total_size) || 0);
  const chunks = Math.floor(Number(b.total_chunks) || 0);
  if (!/\.apk$/i.test(String(b.filename || ''))) return fail(res, 400, '只允许上传 .apk 文件');
  if (!(total > 0) || total > CHUNK_MAX) return fail(res, 400, '安装包大小不合法（上限 400MB）');
  if (!(chunks > 0) || chunks > 1000) return fail(res, 400, '分片数不合法');
  if (!parseInt(b.version_code, 10)) return fail(res, 400, 'version_code 须为正整数');
  if (!String(b.version_name || '').trim()) return fail(res, 400, 'version_name 必填');
  // 会话清扫（24 小时过期）+ 单管理员上限，防长期占盘
  let mySessions = 0;
  for (const id of fs.readdirSync(CHUNK_DIR)) {
    const got0 = chunkMeta(id);
    if (!got0) continue;
    if (Date.now() - (got0.meta.created_at || 0) > 24 * 3600e3) { try { fs.rmSync(got0.dir, { recursive: true, force: true }); } catch {} continue; }
    if (got0.meta.admin_id === req.admin.id) mySessions++;
  }
  // 断点复用：同管理员+同文件名+同大小+同版本未完成会话
  for (const id of fs.readdirSync(CHUNK_DIR)) {
    const got = chunkMeta(id);
    if (got && got.meta.admin_id === req.admin.id && got.meta.filename === b.filename &&
        got.meta.total_size === total && got.meta.version_code === parseInt(b.version_code, 10)) {
      return ok(res, { upload_id: id, received: got.meta.received || 0 });
    }
  }
  if (mySessions >= 3) return fail(res, 429, '未完成的分片上传太多，请先完成或等待过期清理');
  const id = crypto.randomBytes(12).toString('hex');
  const dir = path.join(CHUNK_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { ...b, admin_id: req.admin.id, total_size: total, total_chunks: chunks,
    version_code: parseInt(b.version_code, 10), received: 0, created_at: Date.now() };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, 'part.bin'), '');
  ok(res, { upload_id: id, received: 0 });
});
adminRouter.post('/upload-chunk/:id/:index(\\d+)', /* fix1288 complete 不再被 :index 吞掉假成功 */ express.raw({ limit: '8mb', type: '*/*' }), (req, res) => {
  const got = chunkMeta(req.params.id);
  if (!got || got.meta.admin_id !== req.admin.id) return fail(res, 404, '上传会话不存在，请重新上传');
  const idx = parseInt(req.params.index, 10);
  if (idx !== (got.meta.received || 0)) return ok(res, { received: got.meta.received || 0, expect: got.meta.received || 0 });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 400, '分片为空，请重试');
  { const cur = fs.existsSync(path.join(got.dir, 'part.bin')) ? fs.statSync(path.join(got.dir, 'part.bin')).size : 0;
    if (cur + req.body.length > (got.meta.total_size || 0)) return fail(res, 400, '分片累计超过声明大小，已拒绝'); } /* fix1288 防分片填盘 */
  fs.appendFileSync(path.join(got.dir, 'part.bin'), req.body);
  got.meta.received = idx + 1;
  fs.writeFileSync(path.join(got.dir, 'meta.json'), JSON.stringify(got.meta));
  ok(res, { received: got.meta.received });
});
adminRouter.post('/upload-chunk/:id/complete', async (req, res) => {
  const got = chunkMeta(req.params.id);
  if (!got || got.meta.admin_id !== req.admin.id) return fail(res, 404, '上传会话不存在，请重新上传');
  const part = path.join(got.dir, 'part.bin');
  const size = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (size !== got.meta.total_size) return fail(res, 400, '文件还没传完（已收 ' + size + '/' + got.meta.total_size + ' 字节），请继续上传');
  const b = got.meta;
  let finalPath = '';
  const cleanup = () => { try { fs.rmSync(got.dir, { recursive: true, force: true }); } catch {}
    try { if (finalPath) fs.unlinkSync(finalPath); } catch {} };
  try {
    const fd = fs.openSync(part, 'r'); const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0); fs.closeSync(fd);
    if (head[0] !== 0x50 || head[1] !== 0x4b) { cleanup(); return fail(res, 400, '文件头不是有效的 ZIP/APK'); }
    const app0 = b.app === 'admin' ? 'admin' : 'user';
    const vr = verifyPackage(part, app0, b.version_code, String(b.version_name || '').trim());
    if (!vr.ok) { cleanup(); return fail(res, 400, '安装包校验未通过：' + vr.errors.join('；')); }
    const shaHash = crypto.createHash('sha256'); const md5Hash = crypto.createHash('md5');
    for await (const c of fs.createReadStream(part)) { shaHash.update(c); md5Hash.update(c); }
    const app = b.app === 'admin' ? 'admin' : 'user';
    const finalName = app + '-' + b.version_code + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.apk';
    finalPath = path.join(APK_DIR, finalName);
    fs.renameSync(part, finalPath);
    const grayMode = ['all', 'group', 'ids'].includes(b.gray_mode) ? b.gray_mode : 'all';
    const truthy = v => v === true || v === '1' || v === 'true' || v === 1;
    const info = db.prepare(`INSERT INTO app_versions(app, version_code, version_name, file_path, file_size, sha256, changelog, force_update, is_active, download_count, created_at, created_by,
      title, md5, gray_mode, gray_group, gray_ids, min_compat_code, push_enabled, verified, cert_sha256, package_name)
      VALUES (?,?,?,?,?,?,?,?,0,0,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(app, b.version_code, String(b.version_name).trim(), finalName, size, shaHash.digest('hex'),
        String(b.changelog || '').slice(0, 5000), truthy(b.force_update) ? 1 : 0, Date.now(), req.admin.id,
        String(b.title || '').slice(0, 120), md5Hash.digest('hex'), grayMode, String(b.gray_group || '').slice(0, 20),
        String(b.gray_ids || '').slice(0, 2000), Math.max(0, parseInt(b.min_compat_code, 10) || 0),
        (b.push_enabled === false || b.push_enabled === '0' || b.push_enabled === 'false') ? 0 : 1, vr.certSha256, vr.package);
    writeLog(req.admin.id, 'app_version_upload_chunked', 'app_version', Number(info.lastInsertRowid),
      { app, version_code: b.version_code, size }, req.ip);
    const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(info.lastInsertRowid));
    try { fs.rmSync(got.dir, { recursive: true, force: true }); } catch {}
    ok(res, row);
  } catch (e) { cleanup(); fail(res, 500, '上传处理失败：' + (e.message || '未知错误')); }
});

adminRouter.post('/upload', (req, res) => {
  upload.single('file')(req, res, async (err) => {
    let finalPath = '';
    const cleanup = () => {
      try { if (req.file) fs.unlinkSync(req.file.path); } catch {}
      try { if (finalPath) fs.unlinkSync(finalPath); } catch {}
    };
    if (err) {
      cleanup();
      if (err.code === 'LIMIT_FILE_SIZE') return fail(res, 413, '安装包超过 400MB 上限');
      return fail(res, 400, '上传失败：' + (err.message || '未知错误'));
    }
    try {
      if (!req.file) return fail(res, 400, '请选择 APK 文件');
      const b = req.body || {};
      const app = b.app === 'admin' ? 'admin' : 'user';
      const versionCode = parseInt(b.version_code, 10);
      const versionName = String(b.version_name || '').trim();
      if (!versionCode || versionCode < 1) { cleanup(); return fail(res, 400, 'version_code 须为正整数'); }
      if (!versionName) { cleanup(); return fail(res, 400, 'version_name 必填'); }
      if (!/\.apk$/i.test(req.file.originalname || '')) { cleanup(); return fail(res, 400, '只允许上传 .apk 文件'); }
      const fd = fs.openSync(req.file.path, 'r');
      const head = Buffer.alloc(2);
      fs.readSync(fd, head, 0, 2, 0);
      fs.closeSync(fd);
      if (head[0] !== 0x50 || head[1] !== 0x4b) { cleanup(); return fail(res, 400, '文件头不是有效的 ZIP/APK'); }
      const vr = verifyPackage(req.file.path, app, versionCode, versionName);
      if (!vr.ok) { cleanup(); return fail(res, 400, '安装包校验未通过：' + vr.errors.join('；')); }
      // (性能优化·流式哈希) APK 可达 200MB：流式一遍算 sha256+md5，
      // 旧版整文件 readFileSync 进内存再算两遍。
      const shaHash = crypto.createHash('sha256');
      const md5Hash = crypto.createHash('md5');
      for await (const chunk of fs.createReadStream(req.file.path)) {
        shaHash.update(chunk);
        md5Hash.update(chunk);
      }
      const sha256 = shaHash.digest('hex');
      const md5 = md5Hash.digest('hex');
      const finalName = app + '-' + versionCode + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.apk';
      finalPath = path.join(APK_DIR, finalName);
      fs.renameSync(req.file.path, finalPath);
      const size = fs.statSync(finalPath).size;
      const grayMode = ['all', 'group', 'ids'].includes(b.gray_mode) ? b.gray_mode : 'all';
      const info = db.prepare(`INSERT INTO app_versions(app, version_code, version_name, file_path, file_size, sha256, changelog, force_update, is_active, download_count, created_at, created_by,
        title, md5, gray_mode, gray_group, gray_ids, min_compat_code, push_enabled, verified, cert_sha256, package_name)
        VALUES (?,?,?,?,?,?,?,?,0,0,?,?,?,?,?,?,?,?,?,1,?,?)`)
        .run(app, versionCode, versionName, finalName, size, sha256, String(b.changelog || '').slice(0, 5000),
          b.force_update === '1' || b.force_update === 'true' ? 1 : 0, Date.now(), req.admin.id,
          String(b.title || '').slice(0, 120), md5, grayMode, String(b.gray_group || '').slice(0, 20),
          String(b.gray_ids || '').slice(0, 2000), Math.max(0, parseInt(b.min_compat_code, 10) || 0),
          b.push_enabled === '0' || b.push_enabled === 'false' ? 0 : 1, vr.certSha256, vr.package);
      writeLog(req.admin.id, 'app_version_upload', 'app_version', Number(info.lastInsertRowid),
        { app, version_code: versionCode, version_name: versionName, md5, size, gray_mode: grayMode }, req.ip);
      const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(info.lastInsertRowid));
      ok(res, row);
    } catch (e) {
      cleanup();
      fail(res, 500, '上传处理失败：' + (e.message || '未知错误'));
    }
  });
});

adminRouter.get('/', (req, res) => {
  const rows = db.prepare('SELECT v.*, u.username AS uploader FROM app_versions v LEFT JOIN users u ON u.id=v.created_by ORDER BY v.app, v.version_code DESC, v.id DESC').all();
  ok(res, rows.map(r => ({ ...r, force_update: !!r.force_update, is_active: !!r.is_active })));
});

adminRouter.post('/:id/activate', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row) return fail(res, 404, '版本不存在');
  if (row.disabled) return fail(res, 400, '该版本已停用，请先启用再设为当前版本'); // (v1.16.2) 防停用版被激活后状态自相矛盾
  const actFile = path.join(APK_DIR, path.basename(row.file_path));
  if (!fs.existsSync(actFile)) return fail(res, 404, '安装包文件不存在，不能激活');
  const avr = verifyPackage(actFile, row.app, row.version_code, row.version_name);
  if (!avr.ok) return fail(res, 400, '安装包校验未通过，不能激活：' + avr.errors.join('；'));
  try { db.prepare('UPDATE app_versions SET verified=1,cert_sha256=?,package_name=? WHERE id=?').run(avr.certSha256, avr.package, row.id); } catch {}
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE app_versions SET is_active=0 WHERE app=?').run(row.app);
    db.prepare('UPDATE app_versions SET is_active=1 WHERE id=?').run(row.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return fail(res, 500, '设置失败'); }
  writeLog(req.admin.id, 'app_version_activate', 'app_version', row.id, { app: row.app, version_name: row.version_name }, req.ip);
  ok(res, { id: row.id, app: row.app, is_active: true });
});

adminRouter.delete('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row) return fail(res, 404, '版本不存在');
  db.prepare('DELETE FROM app_versions WHERE id=?').run(row.id);
  writeLog(req.admin.id, 'app_version_delete', 'app_version', row.id, { app: row.app, version_name: row.version_name, md5: row.md5 || '' }, req.ip);
  try { fs.unlinkSync(path.join(APK_DIR, path.basename(row.file_path))); } catch {}
  ok(res, { id: row.id, deleted: true });
});

adminRouter.put('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row) return fail(res, 404, '版本不存在');
  const b = req.body || {};
  const grayMode = ['all', 'group', 'ids'].includes(b.gray_mode) ? b.gray_mode : row.gray_mode;
  db.prepare(`UPDATE app_versions SET title=?, changelog=?, force_update=?, gray_mode=?, gray_group=?, gray_ids=?,
    min_compat_code=?, push_enabled=? WHERE id=?`)
    .run(String(b.title ?? row.title ?? '').slice(0, 120), String(b.changelog ?? row.changelog ?? '').slice(0, 5000),
      b.force_update === undefined ? row.force_update : (b.force_update ? 1 : 0), grayMode,
      String(b.gray_group ?? row.gray_group ?? '').slice(0, 20), String(b.gray_ids ?? row.gray_ids ?? '').slice(0, 2000),
      b.min_compat_code === undefined ? row.min_compat_code : Math.max(0, parseInt(b.min_compat_code, 10) || 0),
      b.push_enabled === undefined ? row.push_enabled : (b.push_enabled ? 1 : 0), row.id);
  writeLog(req.admin.id, 'app_version_edit', 'app_version', row.id, { gray_mode: grayMode }, req.ip);
  ok(res, db.prepare('SELECT * FROM app_versions WHERE id=?').get(row.id));
});
adminRouter.post('/:id/disable', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row) return fail(res, 404, '版本不存在');
  const disable = (req.body || {}).disable !== false;
  db.prepare('UPDATE app_versions SET disabled=?, is_active=CASE WHEN ? THEN 0 ELSE is_active END WHERE id=?')
    .run(disable ? 1 : 0, disable ? 1 : 0, row.id);
  writeLog(req.admin.id, disable ? 'app_version_disable' : 'app_version_enable', 'app_version', row.id, { version_name: row.version_name }, req.ip);
  ok(res, { id: row.id, disabled: disable });
});
adminRouter.get('/:id/preview', (req, res) => {
  const row = db.prepare('SELECT * FROM app_versions WHERE id=?').get(Number(req.params.id));
  if (!row) return fail(res, 404, '版本不存在');
  ok(res, {
    title: row.title || (row.force_update ? '需要更新到新版本' : '发现新版本'),
    version_name: row.version_name, version_code: row.version_code, changelog: row.changelog || '',
    force_update: !!row.force_update, size: row.file_size, md5: row.md5 || '',
    download_url: '/api/app/download/' + row.id,
  });
});
adminRouter.get('/export.csv', (req, res) => {
  const rows = db.prepare('SELECT v.*, u.username AS uploader FROM app_versions v LEFT JOIN users u ON u.id=v.created_by ORDER BY v.app, v.version_code DESC').all();
  const escCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const body = '\uFEFF' + [['应用', '版本号', '版本名', '标题', '大小(字节)', 'MD5', 'SHA256', '状态', '强制更新', '灰度', '最低兼容', '推送', '下载次数', '上传人', '上传时间', '下载链接'],
    ...rows.map(r => [r.app, r.version_code, r.version_name, r.title || '', r.file_size, r.md5 || '', r.sha256,
      r.disabled ? '已停用' : r.is_active ? '当前生效' : '已下架', r.force_update ? '是' : '否',
      r.gray_mode === 'all' ? '全量' : r.gray_mode === 'group' ? '用户组:' + r.gray_group : '指定ID',
      r.min_compat_code || 0, r.push_enabled ? '开' : '关', r.download_count, r.uploader || '',
      new Date(r.created_at).toLocaleString('zh-CN', { hour12: false }), '/api/app/download/' + r.id])]
    .map(r => r.map(escCell).join(',')).join('\r\n');
  writeLog(req.admin.id, 'app_version_export', 'app_version', 0, { rows: rows.length }, req.ip);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="app-versions.csv"');
  res.send(body);
});
adminRouter.get('/policy', (req, res) => {
  const upd = key => { const v = db.prepare('SELECT created_at FROM config_versions WHERE key=? ORDER BY id DESC LIMIT 1').get(key); return v ? v.created_at : null; };
  ok(res, {
    privacy_policy: cfg.getSetting('privacy_policy') || '',
    terms_of_service: cfg.getSetting('terms_of_service') || '',
    privacy_updated_at: upd('privacy_policy'),
    terms_updated_at: upd('terms_of_service'),
  });
});
adminRouter.post('/policy', (req, res) => {
  const b = req.body || {};
  const saved = [];
  // (R17) 双写协议文档表生成版本，保持配置中心与协议管理一致
  const syncAgreement = (type, content) => {
    try {
      const a = db.prepare('SELECT * FROM agreements WHERE type=?').get(type);
      if (!a) return;
      const cur = db.prepare('SELECT COALESCE(MAX(version_no),0) m FROM agreement_versions WHERE agreement_id=?').get(a.id).m;
      const v = db.prepare('INSERT INTO agreement_versions(agreement_id, version_no, content, format, note, created_by, created_at) VALUES (?,?,?,\'text\',\'发版与协议页保存\',?,?)')
        .run(a.id, cur + 1, content, req.admin.id, Date.now());
      db.prepare('UPDATE agreements SET current_version_id=? WHERE id=?').run(Number(v.lastInsertRowid), a.id);
    } catch {}
  };
  if (typeof b.privacy_policy === 'string') { cfg.setSetting('privacy_policy', b.privacy_policy, req.admin.id, 'policy-edit'); syncAgreement('privacy', b.privacy_policy); saved.push('privacy_policy'); }
  if (typeof b.terms_of_service === 'string') { cfg.setSetting('terms_of_service', b.terms_of_service, req.admin.id, 'policy-edit'); syncAgreement('user_agreement', b.terms_of_service); saved.push('terms_of_service'); }
  if (!saved.length) return fail(res, 400, '没有要保存的政策内容');
  writeLog(req.admin.id, 'policy_save', 'agreement', 0, { saved }, req.ip);
  ok(res, { saved });
});

module.exports = { userRouter, adminRouter };
