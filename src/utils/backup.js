/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 数据库一致性备份（VACUUM INTO），脚本和后台共用
// fix238：主备份目录 backup/ 不可写（EACCES/EROFS/被同名文件占位等）时不再直接抛错，
// 自动回退到 data/backups（data 目录服务进程必然可写，否则主库都打不开）；
// listBackups 永不抛错、跳过不可读文件；下载/删除/恢复统一走 resolveBackupFile
// （有效目录优先，兼容回退期间落在另一目录的旧备份，不会变成看得见下不了）。
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..', '..');
// XC_BACKUP_DIR / XC_BACKUP_FALLBACK_DIR 仅供隔离测试与运维改址，生产默认不变
const backupDir = process.env.XC_BACKUP_DIR
  ? path.resolve(process.env.XC_BACKUP_DIR)
  : path.join(root, 'backup');
const fallbackBackupDir = process.env.XC_BACKUP_FALLBACK_DIR
  ? path.resolve(process.env.XC_BACKUP_FALLBACK_DIR)
  : path.join(root, 'data', 'backups');

function stampName() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `chat-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.db`;
}

/* 确保目录存在且真可写：建目录 → 尝试 chmod 放宽 → 写探针文件实测（accessSync 对
   root/ACL 不可靠，探针才是真可写）。任何一步失败都返回 false，绝不抛错。 */
function ensureWritableDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 已存在同名文件/无权限，下面探针会判死 */ }
  try { fs.chmodSync(dir, 0o755); } catch { /* 非属主改不了权限不算失败，探针为准 */ }
  const probe = path.join(dir, '.write-test-' + process.pid + '-' + Math.random().toString(36).slice(2, 8));
  try {
    fs.writeFileSync(probe, 'ok');
    try { fs.unlinkSync(probe); } catch {}
    return true;
  } catch {
    try { fs.unlinkSync(probe); } catch {}
    return false;
  }
}

/* 当前真正能落盘的备份目录：主目录优先，不可写自动回退 data/backups；
   两个都不可写时返回回退目录（listBackups 仍安全返回空，runBackup 给人话报错）。 */
function effectiveBackupDir() {
  if (ensureWritableDir(backupDir)) return backupDir;
  if (ensureWritableDir(fallbackBackupDir)) return fallbackBackupDir;
  return fallbackBackupDir;
}

/* 按文件名定位备份文件：有效目录 → 主目录 → 回退目录，找不到返回 null（不抛错） */
function resolveBackupFile(name) {
  const safe = path.basename(String(name || ''));
  if (!safe) return null;
  const dirs = [...new Set([effectiveBackupDir(), backupDir, fallbackBackupDir])];
  for (const dir of dirs) {
    const file = path.join(dir, safe);
    try { if (fs.statSync(file).isFile()) return file; } catch { /* 不可读/不存在，试下一个目录 */ }
  }
  return null;
}

function backupOnce(dir, keep) {
  let dest = path.join(dir, stampName());
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(dir, stampName().replace(/\.db$/, '-' + i + '.db')); // 5.0.158 同秒备份防撞名
  const db = new DatabaseSync(path.join(root, 'data/chat.db'));
  try {
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } finally {
    try { db.close(); } catch {}
  }
  // 保留份数清理只清本次落盘目录，删不掉的旧文件跳过，不让清理失败拖垮备份本身
  try {
    const files = fs.readdirSync(dir).filter(f => f.startsWith('chat-') && f.endsWith('.db')).sort().reverse();
    for (const f of files.slice(keep)) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
  } catch {}
  return dest;
}

function runBackup(keep = 14) {
  const keepN = Math.max(1, Number(keep) || 14);
  const dir = effectiveBackupDir();
  try {
    return backupOnce(dir, keepN);
  } catch (e) {
    // 有效目录探针通过但 VACUUM 落盘仍撞权限（目录中途被改权限等）：再回退一次
    if (dir !== fallbackBackupDir && ensureWritableDir(fallbackBackupDir)) {
      try { return backupOnce(fallbackBackupDir, keepN); } catch (e2) { e = e2; }
    }
    const code = e && e.code ? '（' + e.code + '）' : '';
    throw new Error('备份失败：备份目录不可写' + code + '，已自动尝试 backup 与 data/backups 两个目录仍无法落盘，'
      + '请在服务器上检查这两个目录的属主与写权限（服务进程用户需可写）后重试。原始错误：' + (e && e.message ? e.message : e));
  }
}

/* 永不抛错：目录建不了/读不了就当没有备份；单个文件 stat 失败跳过；
   主目录与回退目录合并列出（同名以有效目录那份为准），回退期间的备份修好权限后仍可见。 */
function listBackups() {
  const byName = new Map();
  const dirs = [...new Set([effectiveBackupDir(), backupDir, fallbackBackupDir])];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const f of names) {
      if (!f.startsWith('chat-') || !f.endsWith('.db') || byName.has(f)) continue;
      try {
        const st = fs.statSync(path.join(dir, f));
        if (!st.isFile()) continue;
        byName.set(f, { name: f, size: st.size, mtime: st.mtimeMs });
      } catch { /* 不可读文件跳过，不拖垮整个列表 */ }
    }
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

module.exports = { runBackup, listBackups, backupDir, fallbackBackupDir, effectiveBackupDir, resolveBackupFile };

/* 5.0.158 管家备份恢复：完整性校验 → 自动备份当前库 → 暂存待恢复 → 重启时 db.js 应用。
   运行中直接换库文件会损坏 WAL 连接，故真执行 staging + 重启生效，审计另写文件防恢复后丢失。 */
function stageRestore(name) {
  const safe = path.basename(String(name || ''));
  if (!/^chat-\d{8}-\d{6}(-\d+)?\.db$/.test(safe)) return { ok: false, msg: '备份文件名不合法（应为 chat-YYYYMMDD-HHMMSS.db）' };
  const src = resolveBackupFile(safe);
  if (!src) return { ok: false, msg: '备份文件不存在：' + safe };
  let integrity = '';
  try {
    const t = new DatabaseSync(src, { readOnly: true });
    integrity = String(t.prepare('PRAGMA integrity_check').get().integrity_check || '');
    t.close();
  } catch (e) { return { ok: false, msg: '备份文件打不开：' + e.message }; }
  if (integrity !== 'ok') return { ok: false, msg: '备份完整性校验失败（' + integrity.slice(0, 60) + '），已拒绝恢复' };
  let auto;
  try { auto = runBackup(100); } // 恢复前自动备份当前 data（保留100份防误删）
  catch (e) { return { ok: false, msg: e.message }; }
  const pending = path.join(root, 'data/chat.db.restore-pending');
  fs.copyFileSync(src, pending);
  try {
    fs.appendFileSync(path.join(effectiveBackupDir(), 'restore-log.txt'),
      `${new Date().toISOString()} stage restore ${safe} auto-backup=${path.basename(auto)} integrity=ok\n`);
  } catch { /* 恢复日志写不进不阻断恢复本身 */ }
  return { ok: true, file: safe, auto_backup: path.basename(auto), pending: true,
    msg: `已校验备份 ${safe} 完整，当前库已自动备份为 ${path.basename(auto)}，恢复已暂存：重启服务（PM2 restart）后自动应用恢复，重启前网站照常运行。` };
}
module.exports.stageRestore = stageRestore;
