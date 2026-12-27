/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const fs = require('fs');
const path = require('path');
const db = require('../db');

const UPLOAD_ROOT = path.join(__dirname, '../../uploads');

/* (v1.15 体检) /uploads/... URL → 磁盘路径的唯一安全解析：解码后归一，
   必须落在 UPLOAD_ROOT 之内（带分隔符比对，防 ../uploads-evil 兄弟目录前缀绕过；
   畸形 % 编码直接拒绝不抛错）。闪照媒体/实况截取/文件查档共用，禁止各处裸 path.join。 */
function resolveUploadPath(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('/uploads/')) return null;
  let rel;
  try { rel = decodeURIComponent(url.slice('/uploads/'.length).split('?')[0]); } catch { return null; }
  if (!rel || rel.includes('\0')) return null;
  const full = path.join(UPLOAD_ROOT, rel);
  if (full !== UPLOAD_ROOT && !full.startsWith(UPLOAD_ROOT + path.sep)) return null;
  return full;
}

/* (v1.15.2) URL 归一化：编码/双斜杠/./ 段变体统一成台账口径，防引用校验绕过 */
function normalizeUploadUrl(url) {
  const full = resolveUploadPath(url);
  if (!full || full === UPLOAD_ROOT) return null;
  return '/uploads/' + path.relative(UPLOAD_ROOT, full).split(path.sep).join('/');
}
/* (v1.15.2) 引用校验：归一后查台账——台账显示是他人的拒绝；无台账（存量/系统文件）放行引用，
   但删除时 deleteUploadFile 带 uid 只删自己台账内的物理文件，他人/无台账文件删不掉源文件。 */
function ownUploadUrl(url, uid) {
  const norm = normalizeUploadUrl(url);
  if (!norm) return null;
  try {
    const r = db.prepare('SELECT user_id FROM upload_ledger WHERE url=?').get(norm);
    return (!r || r.user_id === uid) ? norm : null;
  } catch { return null; }
}

// 删除一个 /uploads/... 文件，并把配额台账扣回去。
// (v1.15.2) 传 uid 时只删该用户台账内的文件：引用他人/无台账文件后删记录，删不掉源文件。
// 不传 uid 为后台/系统可信删除（管理员处置、闪照销毁）。
function deleteUploadFile(url, uid) {
  const full = resolveUploadPath(url);
  if (!full || full === UPLOAD_ROOT) return;
  const norm = normalizeUploadUrl(url) || url;
  if (uid != null) {
    try {
      const r = db.prepare('SELECT user_id FROM upload_ledger WHERE url=?').get(norm);
      if (!r || r.user_id !== uid) return;
    } catch { return; }
  }
  try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch (e) {}
  try { db.prepare('DELETE FROM upload_ledger WHERE url=?').run(norm); } catch (e) {}
}

function deleteUploadFiles(urls, uid) {
  (urls || []).forEach(u => deleteUploadFile(u, uid));
}

// 文件头魔数校验：防止改扩展名上传伪装文件
function checkMagic(filePath, ext) {
  let buf;
  try {
    const fd = fs.openSync(filePath, 'r');
    buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    buf = buf.subarray(0, n);
    // (v1.16.0·①) 空文件/截断文件：已知格式至少要有完整魔数长度，旧版零填充缓冲
    // 会让 2 字节的 'BM'/'GIF' 残片也过校验。未知扩展名仍放行（黑名单约束），但空文件一律拒。
    if (n === 0) return false;
  } catch (e) { return false; }
  const hex = buf.toString('hex');
  switch (ext) {
    case '.jpg': case '.jpeg': return hex.startsWith('ffd8ff');
    case '.png': return hex.startsWith('89504e47');
    case '.gif': return buf.toString('ascii', 0, 3) === 'GIF';
    case '.webp': return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    case '.apk': return hex.startsWith('504b0304'); // APK 本质是 zip，必须 PK\x03\x04 开头，改名文本文件过不了
    case '.mp4': case '.mov': return buf.toString('ascii', 4, 8) === 'ftyp';
    case '.webm': case '.mkv': return hex.startsWith('1a45dfa3'); // EBML 头（webm/mkv 同族）
    // (R3) 常见文档/音频补魔数：声称是这些格式就必须真的是（防改名伪装绕过 file 类黑名单）
    case '.zip': case '.docx': case '.xlsx': case '.pptx': case '.epub': return hex.startsWith('504b0304');
    case '.pdf': return buf.toString('ascii', 0, 4) === '%PDF';
    case '.rar': return hex.startsWith('526172211a07');
    case '.7z': return hex.startsWith('377abcaf271c');
    case '.mp3': return buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    case '.wav': return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
    case '.ogg': return buf.toString('ascii', 0, 4) === 'OggS';
    case '.flac': return buf.toString('ascii', 0, 4) === 'fLaC';
    case '.bmp': return buf.toString('ascii', 0, 2) === 'BM';
    case '.doc': case '.xls': case '.ppt': return hex.startsWith('d0cf11e0a1b11ae1'); // OLE2
    default: return true; // 其他类型不做魔数校验（仍受扩展名黑名单约束）
  }
}

module.exports = { deleteUploadFile, deleteUploadFiles, checkMagic, UPLOAD_ROOT, resolveUploadPath, normalizeUploadUrl, ownUploadUrl };
