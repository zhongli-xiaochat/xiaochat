/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.9.0) 全站数据备份：加密全站备份包 + 定时自动备份 + 异地存储（WebDAV/S3）+ 安全恢复。
   与旧备份的关系（不冲突、不重复造轮子）：
   - 旧：utils/backup.js 每日 VACUUM INTO 明文 chat-*.db 到 backup/（server.js 内置定时 +
     一键管理/自动化任务），只有数据库、无加密、无恢复入口。本模块不改它，继续并行。
   - 旧：storage-backup.js 是「用户个人云备份」（端到端密文，后台不可见明文），与全站备份无关。
   - 新：本模块做站长级全站包：数据库一致性快照（VACUUM INTO，绝不直拷正在写的 db）+
     上传文件清单（路径/大小/sha256；本体可选 includeUploads）+ .env 键名清单（不含值；
     site_settings 等配置表本就在 db 内，随快照走）。存 data/site-backups/。
   备份包格式 .xcsb（无 zip 依赖，自写流式容器，Node 内置 crypto/zlib 之外零依赖）：
     [magic "XCSB1\n"][4B BE 头长][头 JSON: id/createdAt/type/includeUploads/salt/iv]
     [AES-256-GCM 密文][16B GCM tag]
     明文归档 = 条目序列 [4B 名长][名][8B BE 大小][数据]：manifest.json、chat.db、
     uploads/<相对路径>…（仅 includeUploads 时）。密钥 = HKDF-SHA256(JWT_SECRET, salt,
     info='xiaochat-site-backup-v1') 派生 32B；每包随机 salt+iv。旁车 <id>.json 存
     整包 sha256/大小/类型/异地状态，列表校验状态 = 重算整包 sha256 与旁车比对。
     注意：JWT_SECRET 换了旧包就解不开（与全站静态加密同一口径），换密钥前先想清楚。
   权限（与现有 RBAC 一致，站长恒放行）：
     - 列表/创建/删除/定时配置/异地配置查看：system 权限（同旧 /backups 口径）；
     - 下载/恢复/异地配置保存与测试：仅站长——全站包含全部用户数据与密码哈希，
       异地配置可把全站包发往任意服务器，这两件事不下放给普通管理员。
   恢复安全：确认词 + 管理员密码 → 整包 sha256 校验 → 解密（GCM 验签）→ manifest
     逐文件哈希校验 → 提取 db integrity_check → 先自动做「恢复前快照」→ 上传文件
     覆盖落位 → wal_checkpoint(TRUNCATE) 后原子 rename 换 db（旧 db 留 rollback 副本，
     失败自动换回）→ 置 restorePending：重启前全站写请求 503（防写入旧 inode 丢失），
     提示重启生效。任一步失败都不动现库（上传文件覆盖为增量覆盖、不删多余文件）。
   定时备份：进程内定时器（单机边界：多实例部署会重复备份，本项目单机版可接受）；
     默认关闭（旧每日明文备份已在跑，避免双份占盘，站长按需开）。
   异地：密钥用 utils/crypt（JWT_SECRET 派生 AES-256-GCM）加密存 site_settings，
     GET 只回 hasSecret+掩码；备份完成自动上传，失败记异常中心+旁车状态，不阻断本地包。
   审计：全部操作 writeLog 进 admin_logs 哈希链；恢复另 append restore-log.jsonl
     （恢复后 admin_logs 随旧库走，文件日志保证重启后仍可查）。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');
const db = require('../db');
const cfg = require('../utils/config');
const crypt = require('../utils/crypt');
const { JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { safeParse } = require('../utils/safeparse1298'); /* fix1299 */

const ROOT = path.join(__dirname, '../..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'chat.db');
const UPLOADS_DIR = path.join(ROOT, 'uploads');
const BACKUP_DIR = path.join(DATA_DIR, 'site-backups');
const RESTORE_FLAG = path.join(DATA_DIR, '.site-restore-pending');
const MAGIC = Buffer.from('XCSB1\n');
const CONFIRM_TEXT = '恢复全站数据';
const ID_RE = /^sb-\d{8}-\d{6}-[a-z0-9]{6}$/;
const MAX_UPLOADS_FILES = 200000;

fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 }); /* (排查 L1) 备份目录 700 */
try { fs.chmodSync(BACKUP_DIR, 0o700); } catch {}
/* 上次恢复已换库、进程重启后 flag 残留 = 恢复已生效，清掉（写拦截只在恢复进程内） */
try { if (fs.existsSync(RESTORE_FLAG)) { fs.unlinkSync(RESTORE_FLAG); console.log('[site-backup] 检测到恢复标记：全站数据恢复已随本次启动生效'); } } catch {}

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) });
const fail = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const now = () => Date.now();
const sha256hex = buf => crypto.createHash('sha256').update(buf).digest('hex');

let busy = null; // 'create' | 'restore'，单机互斥，防并发备份/恢复互相踩
function acquire(kind) { if (busy) return false; busy = kind; return true; }
function release() { busy = null; }

function newId() {
  const d = new Date(); const p = n => String(n).padStart(2, '0');
  return `sb-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(4).toString('hex').slice(0, 6)}`;
}
function pkgPath(id) {
  if (!ID_RE.test(String(id || ''))) return null;
  const f = path.resolve(BACKUP_DIR, id + '.xcsb');
  return f.startsWith(path.resolve(BACKUP_DIR) + path.sep) ? f : null;
}
function metaPath(id) { const f = pkgPath(id); return f ? f.replace(/\.xcsb$/, '.json') : null; }
function readMeta(id) {
  try { return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch { return null; }
}
function writeMeta(meta) {
  const tmp = metaPath(meta.id) + '.tmp-' + crypto.randomBytes(3).toString('hex');
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, metaPath(meta.id));
  try { fs.chmodSync(metaPath(meta.id), 0o600); } catch {}
}
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('data', c => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', reject);
  });
}
function deriveKey(salt) {
  return Buffer.from(crypto.hkdfSync('sha256', JWT_SECRET, salt, 'xiaochat-site-backup-v1', 32));
}

/* ---------------- 上传文件清单 ---------------- */
async function scanUploads() {
  const files = [];
  if (!fs.existsSync(UPLOADS_DIR)) return files;
  const walk = dir => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= MAX_UPLOADS_FILES) return;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue; // 不跟符号链接，防把站外文件打进包
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) files.push(full);
    }
  };
  walk(UPLOADS_DIR);
  const out = [];
  for (const full of files) {
    const st = fs.statSync(full);
    out.push({
      path: path.relative(UPLOADS_DIR, full).split(path.sep).join('/'),
      size: st.size,
      sha256: await hashFile(full),
      full,
    });
  }
  return out;
}
function envKeyNames() {
  try {
    return fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)
      .map(l => l.trim()).filter(l => l && !l.startsWith('#') && l.includes('='))
      .map(l => l.slice(0, l.indexOf('=')).trim()).filter(k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  } catch { return []; }
}

/* ---------------- 创建备份包（流式归档→加密→落盘） ---------------- */
function entryHeader(name, size) {
  const nb = Buffer.from(name, 'utf8');
  const h = Buffer.alloc(4 + nb.length + 8);
  h.writeUInt32BE(nb.length, 0);
  nb.copy(h, 4);
  h.writeBigUInt64BE(BigInt(size), 4 + nb.length);
  return h;
}
async function* archiveChunks(manifestBuf, dbSnapshot, uploads, includeUploads) {
  yield entryHeader('manifest.json', manifestBuf.length);
  yield manifestBuf;
  yield entryHeader('chat.db', fs.statSync(dbSnapshot).size);
  for await (const c of fs.createReadStream(dbSnapshot)) yield c;
  if (includeUploads) {
    for (const u of uploads) {
      yield entryHeader('uploads/' + u.path, u.size);
      for await (const c of fs.createReadStream(u.full)) yield c;
    }
  }
}

async function createBackup({ type, includeUploads, createdBy }) {
  const id = newId();
  const tmpDir = path.join(BACKUP_DIR, '.tmp-' + id);
  fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  try {
    /* 1. 数据库一致性快照（VACUUM INTO，含 site_settings 等全部配置表） */
    const snapshot = path.join(tmpDir, 'chat.db');
    db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    const dbBytes = fs.statSync(snapshot).size;
    const dbSha = await hashFile(snapshot);
    /* 2. 上传清单（含 sha256；本体按 includeUploads 决定是否打包） */
    const uploads = await scanUploads();
    const uploadsBytes = uploads.reduce((s, u) => s + u.size, 0);
    const manifest = {
      format: 'xiaochat-site-backup', version: 1, id, type, includeUploads: !!includeUploads,
      createdAt: now(), createdBy: createdBy || 0,
      note: 'site_settings 等配置表已含在 chat.db 快照内；.env 只记键名不含值，恢复到新机需按 envKeys 重新配置 .env（JWT_SECRET 必须与备份时一致，否则本包无法解密、站内静态加密数据也解不开）。',
      db: { file: 'chat.db', size: dbBytes, sha256: dbSha },
      envKeys: envKeyNames(),
      uploads: uploads.map(u => ({ path: u.path, size: u.size, sha256: u.sha256 })),
      uploadsCount: uploads.length, uploadsBytes,
    };
    const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
    /* 3. 流式加密打包 */
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const header = Buffer.from(JSON.stringify({
      v: 1, id, type, includeUploads: !!includeUploads, createdAt: manifest.createdAt,
      salt: salt.toString('base64'), iv: iv.toString('base64'),
      manifestSha256: sha256hex(manifestBuf),
    }), 'utf8');
    const headLen = Buffer.alloc(4); headLen.writeUInt32BE(header.length, 0);
    const prefix = Buffer.concat([MAGIC, headLen, header]);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(salt), iv);
    const tmpPkg = path.join(tmpDir, id + '.xcsb');
    const hash = crypto.createHash('sha256');
    hash.update(prefix);
    let size = prefix.length;
    const tap = new Transform({
      transform(chunk, enc, cb) { hash.update(chunk); size += chunk.length; cb(null, chunk); },
    });
    const ws = fs.createWriteStream(tmpPkg, { mode: 0o600 });
    ws.write(prefix);
    await pipeline(Readable.from(archiveChunks(manifestBuf, snapshot, uploads, includeUploads)), cipher, tap, ws);
    const tag = cipher.getAuthTag();
    fs.appendFileSync(tmpPkg, tag);
    hash.update(tag); size += tag.length;
    const finalPkg = pkgPath(id);
    fs.renameSync(tmpPkg, finalPkg);
    try { fs.chmodSync(finalPkg, 0o600); } catch {}
    const meta = {
      id, file: id + '.xcsb', size, sha256: hash.digest('hex'), type,
      includeUploads: !!includeUploads, createdAt: manifest.createdAt, createdBy: createdBy || 0,
      dbBytes, uploadsCount: uploads.length, uploadsBytes,
      remote: { status: 'none', at: 0, error: '' },
    };
    writeMeta(meta);
    return meta;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

/* ---------------- 列表 / 校验 ---------------- */
async function listBackups() {
  const out = [];
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    if (!f.endsWith('.xcsb')) continue;
    const id = f.slice(0, -5);
    if (!ID_RE.test(id)) continue;
    const file = pkgPath(id);
    let st; try { st = fs.statSync(file); } catch { continue; }
    const meta = readMeta(id);
    let verify = 'unknown';
    if (meta && meta.sha256) {
      try { verify = (await hashFile(file)) === meta.sha256 ? 'ok' : 'bad'; } catch { verify = 'bad'; }
    }
    out.push({
      id, file: f, size: st.size,
      type: (meta && meta.type) || 'manual',
      includeUploads: !!(meta && meta.includeUploads),
      createdAt: (meta && meta.createdAt) || Math.floor(st.mtimeMs),
      createdBy: (meta && meta.createdBy) || 0,
      sha256: (meta && meta.sha256) || '',
      verify,
      uploadsCount: (meta && meta.uploadsCount) || 0,
      uploadsBytes: (meta && meta.uploadsBytes) || 0,
      remote: (meta && meta.remote) || { status: 'none', at: 0, error: '' },
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
function deleteBackup(id) {
  const f = pkgPath(id); if (!f) return false;
  let removed = false;
  try { fs.unlinkSync(f); removed = true; } catch {}
  try { fs.unlinkSync(metaPath(id)); } catch {}
  return removed;
}

/* ---------------- 配置（site_settings + 配置中心版本，可回滚） ---------------- */
const SCHEDULE_KEY = 'site_backup_schedule';
const REMOTE_KEY = 'site_backup_remote';
const LAST_AUTO_KEY = 'site_backup_last_auto';
function readSchedule() {
  let s = {};
  try { s = JSON.parse(cfg.getSetting(SCHEDULE_KEY) || '{}'); } catch {}
  return {
    enabled: s.enabled === true,
    intervalHours: Math.max(1, Math.min(720, Math.floor(Number(s.intervalHours) || 24))),
    keepCount: Math.max(1, Math.min(100, Math.floor(Number(s.keepCount) || 7))),
    includeUploads: s.includeUploads === true,
    lastAutoAt: Number(cfg.getSetting(LAST_AUTO_KEY)) || 0,
  };
}
function readRemoteRaw() {
  let r = {};
  try { r = JSON.parse(cfg.getSetting(REMOTE_KEY) || '{}'); } catch {}
  return {
    type: ['webdav', 's3', 'off'].includes(r.type) ? r.type : 'off',
    url: String(r.url || ''), bucket: String(r.bucket || ''),
    username: String(r.username || ''), region: String(r.region || 'us-east-1'),
    secretEnc: String(r.secretEnc || ''),
  };
}
function remoteSecret(r) { return r.secretEnc ? crypt.decrypt(r.secretEnc) : ''; }
function remoteView(r) {
  const secret = remoteSecret(r);
  return {
    type: r.type, url: r.url, bucket: r.bucket, username: r.username, region: r.region,
    hasSecret: !!secret,
    secretMask: secret ? '••••••' + secret.slice(-2) : '',
  };
}

/* ---------------- 异地传输（WebDAV / S3 SigV4，真上传） ---------------- */
function httpRequest({ method, url, headers = {}, body = null, bodyFile = null, bodySize = 0, timeoutMs = 30000 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers, timeout: timeoutMs }, res => {
      const chunks = []; let len = 0;
      res.on('data', c => { if (len < 65536) { chunks.push(c); len += c.length; } });
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8').slice(0, 2000) }));
    });
    req.on('timeout', () => req.destroy(new Error('连接超时')));
    req.on('error', reject);
    if (bodyFile) {
      req.setHeader('Content-Length', bodySize);
      fs.createReadStream(bodyFile).on('error', reject).pipe(req);
    } else if (body != null) {
      req.setHeader('Content-Length', Buffer.byteLength(body));
      req.end(body);
    } else req.end();
  });
}
function webdavUrl(r, name) {
  const base = r.url.endsWith('/') ? r.url : r.url + '/';
  return base + encodeURIComponent(name);
}
function basicAuth(r) {
  return 'Basic ' + Buffer.from(r.username + ':' + remoteSecret(r)).toString('base64');
}
/* S3 SigV4（path-style，兼容 AWS S3 与 MinIO/OSS/COS 等 S3 兼容存储） */
function s3Signed(r, method, key, payloadSha256, contentLength) {
  const endpoint = (r.url || 'https://s3.amazonaws.com').replace(/\/+$/, '');
  const url = endpoint + '/' + encodeURIComponent(r.bucket) + '/' + key.split('/').map(encodeURIComponent).join('/');
  const u = new URL(url);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = r.region || 'us-east-1';
  const headers = {
    host: u.host, 'x-amz-content-sha256': payloadSha256, 'x-amz-date': amzDate,
  };
  if (contentLength != null) headers['content-length'] = String(contentLength);
  const signedNames = Object.keys(headers).sort();
  const canonicalHeaders = signedNames.map(k => k + ':' + headers[k] + '\n').join('');
  const canonicalRequest = [method, u.pathname, '', canonicalHeaders, signedNames.join(';'), payloadSha256].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + remoteSecret(r), dateStamp), region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${r.username}/${scope}, SignedHeaders=${signedNames.join(';')}, Signature=${signature}`;
  return { url, headers };
}
async function remoteUploadFile(r, meta) {
  const file = pkgPath(meta.id);
  if (r.type === 'webdav') {
    const res = await httpRequest({
      method: 'PUT', url: webdavUrl(r, meta.file),
      headers: { Authorization: basicAuth(r), 'Content-Type': 'application/octet-stream' },
      bodyFile: file, bodySize: meta.size, timeoutMs: 10 * 60 * 1000,
    });
    if (res.status < 200 || res.status >= 300) throw new Error('WebDAV 上传失败 HTTP ' + res.status);
    return 'WebDAV PUT ' + res.status;
  }
  if (r.type === 's3') {
    const signed = s3Signed(r, 'PUT', 'site-backups/' + meta.file, meta.sha256, meta.size);
    const res = await httpRequest({
      method: 'PUT', url: signed.url, headers: signed.headers,
      bodyFile: file, bodySize: meta.size, timeoutMs: 10 * 60 * 1000,
    });
    if (res.status < 200 || res.status >= 300) throw new Error('S3 上传失败 HTTP ' + res.status + ' ' + res.body.slice(0, 200));
    return 'S3 PUT ' + res.status;
  }
  throw new Error('异地存储未开启');
}
/* 备份完成后自动上传异地：失败只记录（旁车状态+异常中心+审计），绝不阻断/回滚本地包 */
async function maybeRemoteUpload(meta, adminId, ip) {
  const r = readRemoteRaw();
  if (r.type === 'off') return;
  meta.remote = { status: 'uploading', at: now(), error: '' };
  writeMeta(meta);
  try {
    const detail = await remoteUploadFile(r, meta);
    meta.remote = { status: 'ok', at: now(), error: '', detail };
    writeMeta(meta);
    writeLog(adminId || 0, 'site_backup_remote_ok', 'site_backup', 0, { id: meta.id, type: r.type, detail }, ip || '');
  } catch (e) {
    meta.remote = { status: 'failed', at: now(), error: String(e.message || e).slice(0, 300) };
    try { writeMeta(meta); } catch {}
    try { require('../utils/exceptions').recordException('site_backup_remote', e, 'site-backup ' + meta.id); } catch {}
    writeLog(adminId || 0, 'site_backup_remote_failed', 'site_backup', 0, { id: meta.id, type: r.type, error: meta.remote.error }, ip || '');
  }
}
async function remoteTest(r) {
  const steps = [];
  const testName = '.xc-site-backup-test-' + crypto.randomBytes(4).toString('hex') + '.txt';
  const body = 'xiaochat site-backup connectivity test ' + new Date().toISOString();
  if (r.type === 'webdav') {
    const prop = await httpRequest({
      method: 'PROPFIND', url: r.url, timeoutMs: 10000,
      headers: { Authorization: basicAuth(r), Depth: '0', 'Content-Type': 'application/xml' },
      body: '<?xml version="1.0"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>',
    });
    steps.push({ step: 'PROPFIND 目录', status: prop.status, ok: prop.status === 207 || prop.status === 200 });
    if (prop.status === 401 || prop.status === 403) return { ok: false, steps, message: 'WebDAV 认证失败（HTTP ' + prop.status + '），检查账号/密码' };
    const put = await httpRequest({
      method: 'PUT', url: webdavUrl(r, testName), timeoutMs: 15000,
      headers: { Authorization: basicAuth(r), 'Content-Type': 'text/plain' }, body,
    });
    steps.push({ step: 'PUT 测试文件', status: put.status, ok: put.status >= 200 && put.status < 300 });
    if (put.status < 200 || put.status >= 300) return { ok: false, steps, message: 'WebDAV 写入失败（HTTP ' + put.status + '），检查目录权限/地址' };
    const del = await httpRequest({ method: 'DELETE', url: webdavUrl(r, testName), timeoutMs: 10000, headers: { Authorization: basicAuth(r) } }).catch(() => ({ status: 0 }));
    steps.push({ step: 'DELETE 测试文件', status: del.status, ok: del.status >= 200 && del.status < 300 });
    return { ok: true, steps, message: 'WebDAV 连通且可写（测试文件已清理' + (del.status >= 200 && del.status < 300 ? '' : '失败，请手动删除 ' + testName) + '）' };
  }
  if (r.type === 's3') {
    const key = 'site-backups/' + testName;
    const putSigned = s3Signed(r, 'PUT', key, sha256hex(body), Buffer.byteLength(body));
    const put = await httpRequest({ method: 'PUT', url: putSigned.url, headers: putSigned.headers, body, timeoutMs: 15000 });
    steps.push({ step: 'S3 PUT 测试对象（SigV4 签名）', status: put.status, ok: put.status >= 200 && put.status < 300 });
    if (put.status < 200 || put.status >= 300) {
      return { ok: false, steps, message: 'S3 写入失败（HTTP ' + put.status + '）：' + put.body.replace(/<[^>]+>/g, ' ').trim().slice(0, 200) };
    }
    const delSigned = s3Signed(r, 'DELETE', key, sha256hex(''), null);
    const del = await httpRequest({ method: 'DELETE', url: delSigned.url, headers: delSigned.headers, timeoutMs: 10000 }).catch(() => ({ status: 0 }));
    steps.push({ step: 'S3 DELETE 测试对象', status: del.status, ok: del.status >= 200 && del.status < 300 });
    return { ok: true, steps, message: 'S3 连通且可写（path-style + SigV4，测试对象已清理）' };
  }
  return { ok: false, steps, message: '异地存储未开启（type=off），无可测试' };
}

/* ---------------- 解密 + 解包（恢复前全量校验，任一步失败不动现库） ---------------- */
async function decryptAndExtract(id, stagingDir) {
  const file = pkgPath(id);
  const meta = readMeta(id);
  if (!file || !fs.existsSync(file)) throw new Error('备份包不存在');
  if (meta && meta.sha256 && (await hashFile(file)) !== meta.sha256) {
    throw new Error('备份包完整性校验失败（sha256 与记录不一致，文件可能已被篡改或损坏），拒绝恢复');
  }
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  const headBuf = Buffer.alloc(MAGIC.length + 4);
  fs.readSync(fd, headBuf, 0, headBuf.length, 0);
  if (!headBuf.subarray(0, MAGIC.length).equals(MAGIC)) { fs.closeSync(fd); throw new Error('不是小聊全站备份包（文件头不符）'); }
  const headerLen = headBuf.readUInt32BE(MAGIC.length);
  if (headerLen <= 0 || headerLen > 65536) { fs.closeSync(fd); throw new Error('备份包头损坏'); }
  const headerBuf = Buffer.alloc(headerLen);
  fs.readSync(fd, headerBuf, 0, headerLen, MAGIC.length + 4);
  const tag = Buffer.alloc(16);
  fs.readSync(fd, tag, 0, 16, size - 16);
  fs.closeSync(fd);
  let header;
  try { header = JSON.parse(headerBuf.toString('utf8')); } catch { throw new Error('备份包头损坏'); }
  const cipherStart = MAGIC.length + 4 + headerLen;
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(Buffer.from(header.salt, 'base64')), Buffer.from(header.iv, 'base64'));
  decipher.setAuthTag(tag);
  fs.mkdirSync(stagingDir, { recursive: true });
  const plainFile = path.join(stagingDir, 'plain.bin');
  try {
    await pipeline(fs.createReadStream(file, { start: cipherStart, end: size - 17 }), decipher, fs.createWriteStream(plainFile));
  } catch {
    throw new Error('备份包解密失败（密文被篡改，或 JWT_SECRET 与备份时不一致），拒绝恢复');
  }
  /* 解析归档条目：名字白名单 + 防穿越 + 逐文件落 staging 并算哈希 */
  const entries = [];
  const pfd = fs.openSync(plainFile, 'r');
  const psize = fs.fstatSync(pfd).size;
  let pos = 0;
  const readExact = (len, at) => { const b = Buffer.alloc(len); const n = fs.readSync(pfd, b, 0, len, at); if (n !== len) throw new Error('备份包内容截断'); return b; };
  while (pos < psize) {
    const nameLen = readExact(4, pos).readUInt32BE(0); pos += 4;
    if (nameLen <= 0 || nameLen > 1024) throw new Error('备份包条目损坏');
    const name = readExact(nameLen, pos).toString('utf8'); pos += nameLen;
    const entrySize = Number(readExact(8, pos).readBigUInt64BE(0)); pos += 8;
    if (!Number.isSafeInteger(entrySize) || entrySize < 0 || pos + entrySize > psize) throw new Error('备份包条目大小异常');
    const isDb = name === 'chat.db';
    const isManifest = name === 'manifest.json';
    const isUpload = name.startsWith('uploads/') && !name.includes('..') && !name.includes('\\') && !path.isAbsolute(name);
    if (!isDb && !isManifest && !isUpload) throw new Error('备份包含非法条目：' + name.slice(0, 80));
    const dest = path.join(stagingDir, name);
    if (!path.resolve(dest).startsWith(path.resolve(stagingDir) + path.sep)) throw new Error('备份包条目路径非法');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const out = fs.createWriteStream(dest);
    await pipeline(fs.createReadStream(plainFile, { start: pos, end: pos + entrySize - 1 }), out);
    entries.push({ name, size: entrySize, file: dest, sha256: await hashFile(dest) });
    pos += entrySize;
  }
  fs.closeSync(pfd);
  fs.unlinkSync(plainFile);
  const manifestEntry = entries.find(e => e.name === 'manifest.json');
  const dbEntry = entries.find(e => e.name === 'chat.db');
  if (!manifestEntry || !dbEntry) throw new Error('备份包缺少 manifest 或数据库');
  if (header.manifestSha256 && manifestEntry.sha256 !== header.manifestSha256) throw new Error('manifest 校验失败，拒绝恢复');
  const manifest = safeParse(fs.readFileSync(manifestEntry.file, 'utf8'), null); /* fix1299 */
  if (!manifest || typeof manifest !== 'object') throw new Error('manifest 已损坏，拒绝恢复');
  if (!manifest.db || manifest.db.sha256 !== dbEntry.sha256) throw new Error('数据库文件哈希与 manifest 不一致，拒绝恢复');
  const uploadEntries = entries.filter(e => e.name.startsWith('uploads/'));
  if (manifest.includeUploads) {
    const byPath = new Map((manifest.uploads || []).map(u => [u.path, u]));
    if (uploadEntries.length !== byPath.size) throw new Error('上传文件数量与 manifest 不一致，拒绝恢复');
    for (const e of uploadEntries) {
      const m = byPath.get(e.name.slice('uploads/'.length));
      if (!m || m.sha256 !== e.sha256 || m.size !== e.size) throw new Error('上传文件校验失败：' + e.name);
    }
  }
  /* 提取库完整性 + 关键表 */
  const probe = new DatabaseSync(dbEntry.file, { readOnly: true });
  try {
    const ic = probe.prepare('PRAGMA integrity_check').get();
    const val = ic && Object.values(ic)[0];
    if (val !== 'ok') throw new Error('备份数据库 integrity_check 未通过：' + val);
    for (const t of ['users', 'site_settings']) {
      if (!probe.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)) {
        throw new Error('备份数据库缺少关键表 ' + t + '，拒绝恢复');
      }
    }
  } finally { probe.close(); }
  return { manifest, dbEntry, uploadEntries };
}

/* ---------------- 路由 ---------------- */
const router = express.Router();
router.use(adminAuth); // aud=xiaochat-admin 分域：普通用户令牌一律 401
router.use((req, res, next) => {
  if (!hasPerm(req.admin, 'system')) return fail(res, 403, permDeniedMsg('system'), { perm: 'system' });
  next();
});
function ownerGate(req, res, next) {
  if (!isOwner(req.admin)) {
    return fail(res, 403, '权限不足：下载/恢复全站备份与异地存储配置仅超级站长可操作（全站包含全部用户数据）。如需操作，请找站长本人。');
  }
  next();
}
const publicView = b => ({ ...b, typeLabel: b.type === 'auto' ? '自动' : b.type === 'pre-restore' ? '恢复前快照' : '手动' });

router.post('/create', async (req, res) => {
  if (!acquire('create')) return fail(res, 409, '已有备份/恢复任务进行中，请稍后再试');
  try {
    const includeUploads = (req.body || {}).includeUploads === true;
    const meta = await createBackup({ type: 'manual', includeUploads, createdBy: req.admin.id });
    writeLog(req.admin.id, 'site_backup_create', 'site_backup', 0,
      { id: meta.id, size: meta.size, includeUploads, uploadsCount: meta.uploadsCount }, req.ip);
    ok(res, { backup: publicView({ ...meta, verify: 'ok' }) });
    maybeRemoteUpload(meta, req.admin.id, req.ip).catch(() => {});
  } catch (e) {
    try { require('../utils/exceptions').recordException('site_backup_create', e, 'manual'); } catch {}
    fail(res, 500, '全站备份失败：' + (e.message || e));
  } finally { release(); }
});

router.get('/list', async (req, res) => {
  try {
    const backups = (await listBackups()).map(publicView);
    ok(res, {
      backups, list: backups,
      restorePending: !!global.__xcRestorePending,
      schedule: readSchedule(),
      remote: remoteView(readRemoteRaw()),
      confirmText: CONFIRM_TEXT,
    });
  } catch (e) { fail(res, 500, '读取备份列表失败：' + (e.message || e)); }
});

router.get('/:id/download', ownerGate, (req, res) => {
  const file = pkgPath(req.params.id);
  if (!file || !fs.existsSync(file)) return fail(res, 404, '备份包不存在');
  const meta = readMeta(req.params.id);
  writeLog(req.admin.id, 'site_backup_download', 'site_backup', 0,
    { id: req.params.id, size: meta ? meta.size : fs.statSync(file).size }, req.ip);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="' + req.params.id + '.xcsb"');
  res.setHeader('Content-Length', fs.statSync(file).size);
  if (meta && meta.sha256) res.setHeader('X-Backup-Sha256', meta.sha256);
  fs.createReadStream(file).pipe(res);
});

router.delete('/:id', ownerGate, (req, res) => {
  if (!pkgPath(req.params.id)) return fail(res, 404, '备份包不存在');
  if (!deleteBackup(req.params.id)) return fail(res, 404, '备份包不存在');
  writeLog(req.admin.id, 'site_backup_delete', 'site_backup', 0, { id: req.params.id }, req.ip);
  ok(res, { id: req.params.id, deleted: true });
});

router.post('/:id/restore', ownerGate, async (req, res) => {
  const body = req.body || {};
  if (body.confirmText !== CONFIRM_TEXT) {
    return fail(res, 400, '确认词不正确：请输入「' + CONFIRM_TEXT + '」后再恢复', { confirmText: CONFIRM_TEXT });
  }
  const me = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.admin.id);
  let pwOk = false;
  try { pwOk = !!me && !!body.password && await require('../utils/crypto1279').verifyPassword(String(body.password), me.password_hash); } catch {}
  if (!pwOk) {
    writeLog(req.admin.id, 'site_backup_restore_denied', 'site_backup', 0, { id: req.params.id, reason: 'password' }, req.ip);
    return fail(res, 401, '管理员密码不正确，恢复已取消');
  }
  if (!pkgPath(req.params.id) || !fs.existsSync(pkgPath(req.params.id))) return fail(res, 404, '备份包不存在');
  if (!acquire('restore')) return fail(res, 409, '已有备份/恢复任务进行中，请稍后再试');
  const stagingDir = path.join(BACKUP_DIR, '.restore-' + req.params.id + '-' + crypto.randomBytes(3).toString('hex'));
  let preRestore = null;
  let rollbackFile = '';
  try {
    /* 1. 全量校验（整包哈希→GCM 解密→manifest 逐文件哈希→integrity_check），失败不动现库 */
    const { manifest, dbEntry, uploadEntries } = await decryptAndExtract(req.params.id, stagingDir);
    /* 2. 恢复前自动快照（手动类，定时淘汰不会删它） */
    preRestore = await createBackup({ type: 'pre-restore', includeUploads: !!manifest.includeUploads, createdBy: req.admin.id });
    writeLog(req.admin.id, 'site_backup_restore_start', 'site_backup', 0,
      { id: req.params.id, preRestoreId: preRestore.id, includeUploads: !!manifest.includeUploads }, req.ip);
    /* 3. 上传文件覆盖落位（增量覆盖，不删备份里没有的现存文件） */
    let uploadsRestored = 0;
    for (const e of uploadEntries) {
      const rel = e.name.slice('uploads/'.length);
      const dest = path.resolve(UPLOADS_DIR, rel);
      if (!dest.startsWith(path.resolve(UPLOADS_DIR) + path.sep)) throw new Error('上传文件路径非法：' + rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = dest + '.restore-tmp';
      fs.copyFileSync(e.file, tmp);
      fs.renameSync(tmp, dest);
      uploadsRestored++;
    }
    /* 4. 原子换库：checkpoint 后旧库改名留 rollback，新库 rename 落位；失败换回 */
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
    rollbackFile = DB_FILE + '.rollback-' + Date.now();
    fs.renameSync(DB_FILE, rollbackFile);
    try {
      for (const suf of ['-wal', '-shm']) { try { fs.unlinkSync(DB_FILE + suf); } catch {} }
      fs.renameSync(dbEntry.file, DB_FILE);
      const dfd = fs.openSync(DATA_DIR, 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
    } catch (swapErr) {
      try { if (!fs.existsSync(DB_FILE) && fs.existsSync(rollbackFile)) fs.renameSync(rollbackFile, DB_FILE); } catch {}
      throw new Error('换库失败已自动回滚到恢复前数据库：' + swapErr.message);
    }
    /* 5. 重启前拦截写请求（防写入旧 inode 导致重启后丢失），文件日志留痕 */
    global.__xcRestorePending = true;
    try { fs.writeFileSync(RESTORE_FLAG, JSON.stringify({ restoredId: req.params.id, preRestoreId: preRestore.id, at: now() })); } catch {}
    try {
      fs.appendFileSync(path.join(BACKUP_DIR, 'restore-log.jsonl'), JSON.stringify({
        at: now(), adminId: req.admin.id, restoredId: req.params.id,
        preRestoreId: preRestore.id, rollbackFile: path.basename(rollbackFile),
        uploadsRestored, includeUploads: !!manifest.includeUploads, ip: req.ip,
      }) + '\n');
    } catch {}
    ok(res, {
      restored: true, id: req.params.id, preRestoreBackupId: preRestore.id,
      rollbackFile: path.basename(rollbackFile), uploadsRestored,
      includeUploads: !!manifest.includeUploads, restartRequired: true,
      message: '恢复完成：数据库已替换（旧库保留为 ' + path.basename(rollbackFile) + '，恢复前快照 ' + preRestore.id + '）。'
        + (manifest.includeUploads ? '上传文件已覆盖恢复 ' + uploadsRestored + ' 个。' : '本包不含上传文件本体，未动现有上传文件。')
        + '请立即重启服务使恢复生效；重启前全站写操作已被拦截（防数据写入旧库丢失），重启后自动解除。',
    });
  } catch (e) {
    writeLog(req.admin.id, 'site_backup_restore_failed', 'site_backup', 0,
      { id: req.params.id, error: String(e.message || e).slice(0, 300), preRestoreId: preRestore ? preRestore.id : '' }, req.ip);
    fail(res, 400, '恢复未执行：' + (e.message || e) + (preRestore ? '（恢复前快照 ' + preRestore.id + ' 已保留）' : ''));
  } finally {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    release();
  }
});

/* ---------------- 定时自动备份 ---------------- */
router.get('/schedule', (req, res) => ok(res, { schedule: readSchedule(), ...readSchedule() }));
router.post('/schedule', (req, res) => {
  const b = req.body || {};
  const cur = readSchedule();
  const next = {
    enabled: b.enabled !== undefined ? b.enabled === true : cur.enabled,
    intervalHours: b.intervalHours !== undefined ? Math.floor(Number(b.intervalHours)) : cur.intervalHours,
    keepCount: b.keepCount !== undefined ? Math.floor(Number(b.keepCount)) : cur.keepCount,
    includeUploads: b.includeUploads !== undefined ? b.includeUploads === true : cur.includeUploads,
  };
  if (!(next.intervalHours >= 1 && next.intervalHours <= 720)) return fail(res, 400, 'intervalHours 需为 1~720 的整数（小时）');
  if (!(next.keepCount >= 1 && next.keepCount <= 100)) return fail(res, 400, 'keepCount 需为 1~100 的整数');
  cfg.setSetting(SCHEDULE_KEY, JSON.stringify(next), req.admin.id, 'site-backup-schedule');
  writeLog(req.admin.id, 'site_backup_schedule_update', 'site_backup', 0, next, req.ip);
  ok(res, { schedule: readSchedule(), ...readSchedule() });
});
async function runAutoBackupIfDue() {
  if (global.__xcRestorePending) return;
  const s = readSchedule();
  if (!s.enabled) return;
  if (s.lastAutoAt && now() - s.lastAutoAt < s.intervalHours * 3600000) return;
  if (!acquire('create')) return;
  try {
    const meta = await createBackup({ type: 'auto', includeUploads: s.includeUploads, createdBy: 0 });
    cfg.setSetting(LAST_AUTO_KEY, String(now()), 0, 'site-backup-auto');
    writeLog(0, 'site_backup_auto_create', 'site_backup', 0, { id: meta.id, size: meta.size }, '');
    /* 保留份数淘汰：只删最旧的自动备份，手动/恢复前快照永不自动删 */
    const autos = (await listBackups()).filter(b => b.type === 'auto');
    for (const old of autos.slice(s.keepCount)) {
      deleteBackup(old.id);
      writeLog(0, 'site_backup_auto_prune', 'site_backup', 0, { id: old.id, keepCount: s.keepCount }, '');
    }
    maybeRemoteUpload(meta, 0, '').catch(() => {});
  } catch (e) {
    try { require('../utils/exceptions').recordException('site_backup_auto', e, 'schedule'); } catch {}
  } finally { release(); }
}
setInterval(() => { runAutoBackupIfDue().catch(() => {}); }, 60000).unref();

/* ---------------- 异地存储配置 ---------------- */
router.get('/remote', (req, res) => ok(res, { remote: remoteView(readRemoteRaw()), ...remoteView(readRemoteRaw()) }));
router.post('/remote', ownerGate, (req, res) => {
  const b = req.body || {};
  const cur = readRemoteRaw();
  const type = b.type !== undefined ? String(b.type) : cur.type;
  if (!['webdav', 's3', 'off'].includes(type)) return fail(res, 400, 'type 只支持 webdav/s3/off');
  const next = {
    type,
    url: b.url !== undefined ? String(b.url).trim().slice(0, 500) : cur.url,
    bucket: b.bucket !== undefined ? String(b.bucket).trim().slice(0, 128) : cur.bucket,
    username: b.username !== undefined ? String(b.username).trim().slice(0, 256) : cur.username,
    region: b.region !== undefined ? String(b.region).trim().slice(0, 64) || 'us-east-1' : cur.region,
    secretEnc: cur.secretEnc,
  };
  if (b.clearSecret === true) next.secretEnc = '';
  else if (typeof b.secret === 'string' && b.secret) next.secretEnc = crypt.encrypt(b.secret);
  if (type !== 'off') {
    if (next.url && !/^https?:\/\//i.test(next.url)) return fail(res, 400, 'url 需以 http:// 或 https:// 开头');
    if (type === 'webdav' && !next.url) return fail(res, 400, 'WebDAV 需填写服务器地址 url（如 https://dav.example.com/remote.php/dav/files/用户名/小聊备份/）');
    if (type === 's3' && !next.bucket) return fail(res, 400, 'S3 需填写 bucket');
    if (!next.username) return fail(res, 400, type === 's3' ? 'S3 需填写 AccessKeyId（username）' : 'WebDAV 需填写账号');
    if (!next.secretEnc) return fail(res, 400, type === 's3' ? 'S3 需填写 SecretAccessKey（secret）' : 'WebDAV 需填写密码');
  }
  cfg.setSetting(REMOTE_KEY, JSON.stringify(next), req.admin.id, 'site-backup-remote');
  writeLog(req.admin.id, 'site_backup_remote_update', 'site_backup', 0,
    { type: next.type, url: next.url, bucket: next.bucket, username: next.username, hasSecret: !!next.secretEnc }, req.ip);
  ok(res, { remote: remoteView(next), ...remoteView(next) });
});
router.post('/remote/test', ownerGate, async (req, res) => {
  const b = req.body || {};
  const saved = readRemoteRaw();
  /* 允许带未保存参数试连（secret 留空则用已保存的），不落库 */
  const r = {
    type: b.type !== undefined ? String(b.type) : saved.type,
    url: b.url !== undefined ? String(b.url).trim() : saved.url,
    bucket: b.bucket !== undefined ? String(b.bucket).trim() : saved.bucket,
    username: b.username !== undefined ? String(b.username).trim() : saved.username,
    region: b.region !== undefined ? String(b.region).trim() || 'us-east-1' : saved.region,
    secretEnc: (typeof b.secret === 'string' && b.secret) ? crypt.encrypt(b.secret) : saved.secretEnc,
  };
  if (!['webdav', 's3', 'off'].includes(r.type)) return fail(res, 400, 'type 只支持 webdav/s3/off');
  try {
    const result = await remoteTest(r);
    writeLog(req.admin.id, 'site_backup_remote_test', 'site_backup', 0, { type: r.type, ok: result.ok }, req.ip);
    ok(res, result);
  } catch (e) {
    writeLog(req.admin.id, 'site_backup_remote_test', 'site_backup', 0, { type: r.type, ok: false, error: String(e.message || e).slice(0, 200) }, req.ip);
    ok(res, { ok: false, steps: [], message: '连接失败：' + (e.message || e) });
  }
});

module.exports = router;
module.exports.createBackup = createBackup;
module.exports.listBackups = listBackups;
module.exports.runAutoBackupIfDue = runAutoBackupIfDue;
module.exports.CONFIRM_TEXT = CONFIRM_TEXT;
