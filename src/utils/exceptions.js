/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (R17) 系统异常中心：全局异常落库 + 可自动恢复的自动处理
// - recordException(type, err, context)：按指纹去重计数，写入 system_exceptions
// - 自动处理策略：数据库锁忙（记录+标记已自动处理，靠调用方重试/下次请求恢复）、
//   face-svc 不可达（冷却期内尝试拉起子进程）、磁盘空间不足（清旧备份只留最新 3 份）
// - 进程级 uncaughtException/unhandledRejection 由 server.js 挂到这里，记录后不退出
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS system_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL,
  message TEXT DEFAULT '',
  stack TEXT DEFAULT '',
  context TEXT DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  auto_action TEXT DEFAULT '',
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  resolved_at INTEGER DEFAULT 0,
  resolved_by INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sysexc_status ON system_exceptions(status, last_at);`);

const root = path.join(__dirname, '..', '..');
let lastFaceRestartAt = 0;

function setting(key, def) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r ? r.value : def; }
  catch { return def; }
}

/* 尝试拉起 face-svc（仅当本机有 face-svc/server.js 且 5 分钟冷却已过） */
function tryRestartFaceSvc() {
  const now = Date.now();
  if (now - lastFaceRestartAt < 5 * 60 * 1000) return 'face-svc 拉起冷却中（5 分钟内已尝试过），等待其恢复';
  const entry = path.join(root, 'face-svc', 'server.js');
  if (!fs.existsSync(entry)) return '本机无 face-svc/server.js，无法自动拉起（人脸功能降级回落密码/邮箱）';
  try {
    const child = spawn(process.execPath, [entry], { cwd: root, detached: true, stdio: 'ignore', env: process.env });
    child.unref();
    lastFaceRestartAt = now;
    return '已尝试自动拉起 face-svc 子进程（pid ' + child.pid + '）';
  } catch (e) {
    return '自动拉起 face-svc 失败：' + e.message;
  }
}

/* 磁盘空间不足时自动清理旧备份（只留最新 3 份），返回处理说明 */
function autoCleanOldBackups() {
  try {
    const { listBackups, resolveBackupFile } = require('./backup'); // fix238 有效目录定位，删不掉跳过不抛
    const list = listBackups();
    if (list.length <= 3) return '旧备份仅 ' + list.length + ' 份，无可清理，请手动扩容或清理上传文件';
    let freed = 0;
    for (const b of list.slice(3)) { const f = resolveBackupFile(b.name); if (f) { try { fs.unlinkSync(f); freed += b.size; } catch {} } }
    return '已自动清理 ' + (list.length - 3) + ' 份旧备份，释放 ' + (freed / 1048576).toFixed(1) + ' MB（保留最新 3 份）';
  } catch (e) { return '自动清理旧备份失败：' + e.message; }
}

/* 按异常特征决定自动处理动作；返回 {status, auto_action} */
function autoHandle(type, message) {
  const m = String(message || '');
  if (/SQLITE_BUSY|database is locked|database table is locked/i.test(m)) {
    return { status: 'auto_handled', auto_action: '数据库锁忙：已记录，SQLite WAL 下通常为瞬时竞争，后续请求自动恢复；若高频出现请查长事务' };
  }
  if (type === 'face_svc' || /face-svc|SVC_UNREACHABLE|ECONNREFUSED.*3101/i.test(m)) {
    return { status: 'auto_handled', auto_action: tryRestartFaceSvc() };
  }
  if (type === 'disk_low' || /ENOSPC|no space left/i.test(m)) {
    return { status: 'auto_handled', auto_action: autoCleanOldBackups() };
  }
  return { status: 'open', auto_action: '' };
}

function recordException(type, err, context) {
  try {
    const message = String((err && err.message) || err || '').slice(0, 500);
    const stack = String((err && err.stack) || '').split('\n').slice(0, 8).join('\n').slice(0, 2000);
    const ctx = String(context || '').slice(0, 300);
    const fp = crypto.createHash('sha1').update(type + '|' + message.replace(/\d+/g, '#')).digest('hex');
    const now = Date.now();
    const exist = db.prepare('SELECT id, status FROM system_exceptions WHERE fingerprint=?').get(fp);
    if (exist) {
      // 已处理/已自动处理的同类异常再次发生：计数+1 并重新打开（自动处理类保持 auto_handled）
      const ah = autoHandle(type, message);
      const status = ah.status === 'auto_handled' ? 'auto_handled' : 'open';
      db.prepare('UPDATE system_exceptions SET count=count+1, last_at=?, status=?, auto_action=?, context=?, stack=? WHERE id=?')
        .run(now, status, ah.auto_action, ctx, stack, exist.id);
      return exist.id;
    }
    const ah = autoHandle(type, message);
    const info = db.prepare(`INSERT INTO system_exceptions(fingerprint, type, message, stack, context, count, status, auto_action, first_at, last_at)
      VALUES (?,?,?,?,?,1,?,?,?,?)`).run(fp, String(type || 'error').slice(0, 40), message, stack, ctx, ah.status, ah.auto_action, now, now);
    return Number(info.lastInsertRowid);
  } catch (e) {
    console.error('异常落库失败', e.message);
    return 0;
  }
}

function openCount() {
  try { return db.prepare("SELECT COUNT(*) c FROM system_exceptions WHERE status='open'").get().c; } catch { return 0; }
}

/* 巡检：磁盘空间 + face-svc 连通性（TCP 探活），异常自动记录与处理 */
function patrol() {
  try {
    const st = fs.statfsSync(root);
    const freeGB = (st.bavail * st.bsize) / 1073741824;
    const totalGB = (st.blocks * st.bsize) / 1073741824;
    const threshold = Number(setting('disk_alert_gb', '2')) || 2;
    if (freeGB < threshold) {
      recordException('disk_low', new Error(`磁盘剩余空间仅 ${freeGB.toFixed(2)} GB（总量 ${totalGB.toFixed(1)} GB，告警阈值 ${threshold} GB）`), 'exception-patrol');
    }
  } catch {}
  try {
    const net = require('net');
    const port = Number(process.env.FACE_SVC_PORT || 3101);
    const sock = net.connect({ host: '127.0.0.1', port, timeout: 2000 });
    sock.on('connect', () => sock.destroy());
    sock.on('timeout', () => { sock.destroy(); recordException('face_svc', new Error('face-svc 探活超时（127.0.0.1:' + port + '）'), 'exception-patrol'); });
    sock.on('error', e => recordException('face_svc', new Error('face-svc 不可达（127.0.0.1:' + port + '）：' + e.code), 'exception-patrol'));
  } catch {}
}

function startPatrol() {
  setTimeout(patrol, 90000).unref();
  setInterval(patrol, 10 * 60 * 1000).unref();
}

module.exports = { recordException, openCount, patrol, startPatrol, tryRestartFaceSvc, autoCleanOldBackups };
