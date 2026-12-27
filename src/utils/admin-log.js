/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 管理员操作日志 + 哈希链（防篡改：改任意一条，后面全部对不上）
const crypto = require('crypto');
const db = require('../db');
function writeLog(adminId, action, targetType, targetId, detail, ip) {
  try {
    const prev = db.prepare("SELECT hash FROM admin_logs WHERE hash != '' ORDER BY id DESC LIMIT 1").get();
    const prevHash = prev && prev.hash ? prev.hash : 'GENESIS';
    const detailStr = JSON.stringify(detail || {});
    const ts = Date.now();
    const hash = crypto.createHash('sha256').update([process.env.JWT_SECRET || '', prevHash, adminId, action, targetType || '', targetId || 0, detailStr, ts].join('|')).digest('hex');
    db.prepare(`INSERT INTO admin_logs (admin_id, action, target_type, target_id, detail, ip, created_at, prev_hash, hash)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(adminId, action, targetType || '', targetId || 0, detailStr, ip || '', ts, prevHash, hash);
  } catch (e) { /* 日志失败不影响主流程 */ }
}
function verifyChain() {
  const rows = db.prepare("SELECT * FROM admin_logs WHERE hash != '' ORDER BY id").all();
  let prevHash = 'GENESIS';
  for (const r of rows) {
    const expect = crypto.createHash('sha256').update([process.env.JWT_SECRET || '', prevHash, r.admin_id, r.action, r.target_type, r.target_id, r.detail, r.created_at].join('|')).digest('hex');
    if (r.prev_hash !== prevHash || r.hash !== expect) return { ok: false, bad_id: r.id };
    prevHash = r.hash;
  }
  return { ok: true, checked: rows.length };
}
module.exports = { writeLog, verifyChain };
