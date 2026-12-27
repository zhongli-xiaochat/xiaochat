/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 数据库一致性备份（VACUUM INTO），脚本和后台共用
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..', '..');
const backupDir = path.join(root, 'backup');

function stampName() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `chat-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.db`;
}

function runBackup(keep = 14) {
  fs.mkdirSync(backupDir, { recursive: true });
  let dest = path.join(backupDir, stampName());
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(backupDir, stampName().replace(/\.db$/, '-' + i + '.db')); // 5.0.158 同秒备份防撞名
  const db = new DatabaseSync(path.join(root, 'data/chat.db'));
  db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  db.close();
  const files = fs.readdirSync(backupDir).filter(f => f.startsWith('chat-') && f.endsWith('.db')).sort().reverse();
  for (const f of files.slice(keep)) fs.unlinkSync(path.join(backupDir, f));
  return dest;
}

function listBackups() {
  fs.mkdirSync(backupDir, { recursive: true });
  return fs.readdirSync(backupDir).filter(f => f.startsWith('chat-') && f.endsWith('.db')).sort().reverse()
    .map(f => { const st = fs.statSync(path.join(backupDir, f)); return { name: f, size: st.size, mtime: st.mtimeMs }; });
}

module.exports = { runBackup, listBackups, backupDir };

/* 5.0.158 管家备份恢复：完整性校验 → 自动备份当前库 → 暂存待恢复 → 重启时 db.js 应用。
   运行中直接换库文件会损坏 WAL 连接，故真执行 staging + 重启生效，审计另写文件防恢复后丢失。 */
function stageRestore(name) {
  const safe = path.basename(String(name || ''));
  if (!/^chat-\d{8}-\d{6}(-\d+)?\.db$/.test(safe)) return { ok: false, msg: '备份文件名不合法（应为 chat-YYYYMMDD-HHMMSS.db）' };
  const src = path.join(backupDir, safe);
  if (!fs.existsSync(src)) return { ok: false, msg: '备份文件不存在：' + safe };
  let integrity = '';
  try {
    const t = new DatabaseSync(src, { readOnly: true });
    integrity = String(t.prepare('PRAGMA integrity_check').get().integrity_check || '');
    t.close();
  } catch (e) { return { ok: false, msg: '备份文件打不开：' + e.message }; }
  if (integrity !== 'ok') return { ok: false, msg: '备份完整性校验失败（' + integrity.slice(0, 60) + '），已拒绝恢复' };
  const auto = runBackup(100); // 恢复前自动备份当前 data（保留100份防误删）
  const pending = path.join(root, 'data/chat.db.restore-pending');
  fs.copyFileSync(src, pending);
  fs.appendFileSync(path.join(backupDir, 'restore-log.txt'),
    `${new Date().toISOString()} stage restore ${safe} auto-backup=${path.basename(auto)} integrity=ok\n`);
  return { ok: true, file: safe, auto_backup: path.basename(auto), pending: true,
    msg: `已校验备份 ${safe} 完整，当前库已自动备份为 ${path.basename(auto)}，恢复已暂存：重启服务（PM2 restart）后自动应用恢复，重启前网站照常运行。` };
}
module.exports.stageRestore = stageRestore;
