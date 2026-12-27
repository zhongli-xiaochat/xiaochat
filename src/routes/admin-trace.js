/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R7) 树洞溯源审批：匿名动态（树洞）作者对管理员默认不可见（后台列表已脱敏）；
   确需溯源（如涉违法/人身安全）时：管理员提交申请+理由 → 站长审批 → 通过后才可查看作者，且查看动作写审计日志。
   未通过审批，任何人（包括站长在列表里）都只能看到「匿名用户」。 */
const express = require('express');
const db = require('../db');
const { adminAuth, hasPerm, ownerOnly, permDeniedMsg, isOwner } = require('../middleware/admin-auth');
const router = express.Router();

db.exec(`CREATE TABLE IF NOT EXISTS trace_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  moment_id INTEGER NOT NULL,
  requester_id INTEGER NOT NULL,
  reason TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  decided_by INTEGER DEFAULT 0,
  decided_at INTEGER DEFAULT 0,
  revealed_at INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trace_moment ON trace_requests(moment_id, status);`);

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
function audit(adminId, action, targetId, detail, ip) {
  try { db.prepare('INSERT INTO admin_logs (admin_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(adminId, action, 'moment_trace', targetId, JSON.stringify(detail || {}), ip || '', Date.now()); } catch {}
}
/* 某动态是否存在已通过的溯源（供列表脱敏判断） */
function hasApprovedTrace(momentId) {
  return !!db.prepare("SELECT id FROM trace_requests WHERE moment_id=? AND status='approved'").get(momentId);
}

/* 申请溯源（content 权限） */
router.post('/request', adminAuth, (req, res) => {
  if (!hasPerm(req.admin, 'content')) return res.status(403).json({ code: 403, msg: permDeniedMsg('content'), perm: 'content' });
  const momentId = Number((req.body || {}).momentId);
  const reason = String((req.body || {}).reason || '').trim().slice(0, 300);
  const m = db.prepare('SELECT id, anonymous FROM moments WHERE id=?').get(momentId);
  if (!m) return res.status(404).json({ code: 404, msg: '动态不存在' });
  if (!m.anonymous) return res.status(400).json({ code: 400, msg: '该动态不是匿名发布，无需溯源' });
  if (!reason) return res.status(400).json({ code: 400, msg: '必须填写溯源理由' });
  const dup = db.prepare("SELECT id FROM trace_requests WHERE moment_id=? AND requester_id=? AND status='pending'").get(momentId, req.admin.id);
  if (dup) return res.status(400).json({ code: 400, msg: '你已有一条待审批的溯源申请' });
  const info = db.prepare('INSERT INTO trace_requests (moment_id, requester_id, reason, created_at) VALUES (?,?,?,?)').run(momentId, req.admin.id, reason, Date.now());
  audit(req.admin.id, 'trace_request', momentId, { reason }, req.ip);
  ok(res, { id: Number(info.lastInsertRowid), status: 'pending' });
});

/* 申请列表：站长看全部，管理员只看自己的 */
router.get('/requests', adminAuth, (req, res) => {
  const rows = isOwner(req.admin)
    ? db.prepare(`SELECT t.*, u.username AS requester_name, m.content AS moment_content FROM trace_requests t LEFT JOIN users u ON u.id=t.requester_id LEFT JOIN moments m ON m.id=t.moment_id ORDER BY t.id DESC LIMIT 100`).all()
    : db.prepare(`SELECT t.*, u.username AS requester_name, m.content AS moment_content FROM trace_requests t LEFT JOIN users u ON u.id=t.requester_id LEFT JOIN moments m ON m.id=t.moment_id WHERE t.requester_id=? ORDER BY t.id DESC LIMIT 100`).all(req.admin.id);
  ok(res, rows);
});

/* 审批（仅站长） */
router.post('/:id/decide', adminAuth, ownerOnly, (req, res) => {
  const t = db.prepare('SELECT * FROM trace_requests WHERE id=?').get(req.params.id);
  if (!t || t.status !== 'pending') return res.status(404).json({ code: 404, msg: '申请不存在或已处理' });
  const approve = !!(req.body || {}).approve;
  db.prepare('UPDATE trace_requests SET status=?, decided_by=?, decided_at=? WHERE id=?').run(approve ? 'approved' : 'rejected', req.admin.id, Date.now(), t.id);
  audit(req.admin.id, approve ? 'trace_approve' : 'trace_reject', t.moment_id, { request_id: t.id }, req.ip);
  ok(res, { status: approve ? 'approved' : 'rejected' });
});

/* 查看作者（申请人本人或站长，且申请已通过；每次查看都留痕） */
router.get('/:id/reveal', adminAuth, (req, res) => {
  const t = db.prepare('SELECT * FROM trace_requests WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ code: 404, msg: '申请不存在' });
  if (t.status !== 'approved') return res.status(403).json({ code: 403, msg: '溯源申请未获批准，不能查看作者' });
  if (!isOwner(req.admin) && t.requester_id !== req.admin.id) return res.status(403).json({ code: 403, msg: '只能查看自己申请的溯源结果' });
  const m = db.prepare('SELECT user_id FROM moments WHERE id=?').get(t.moment_id);
  if (!m) return res.status(404).json({ code: 404, msg: '动态已删除' });
  const author = db.prepare('SELECT id, account, custom_id, username FROM users WHERE id=?').get(m.user_id);
  db.prepare('UPDATE trace_requests SET revealed_at=? WHERE id=?').run(Date.now(), t.id);
  audit(req.admin.id, 'trace_reveal', t.moment_id, { request_id: t.id, author_id: m.user_id }, req.ip);
  ok(res, { author });
});

module.exports = router;
module.exports.hasApprovedTrace = hasApprovedTrace;
