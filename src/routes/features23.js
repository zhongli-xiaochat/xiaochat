/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮：粘贴日志（站长查库箱）/ 转发（单条·逐条·合并聊天记录）/ 收藏升级支撑。
   表在本模块幂等创建；转发直接落库 + socket 推送，与 sockets 的发送路径保持同一消息结构。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

db.exec(`CREATE TABLE IF NOT EXISTS paste_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  content TEXT DEFAULT '', scene TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paste_logs_user ON paste_logs(user_id, id);`);
const now = () => Date.now();
const userName = uid => { const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid); return u ? u.username : ''; };

/* ---------- 1. 粘贴日志上报 ---------- */
router.post('/paste-log', (req, res) => {
  const text = String((req.body || {}).text || '').slice(0, 2000);
  const scene = String((req.body || {}).where || '').slice(0, 80);
  if (!text) return res.json({ ok: true, skipped: true });
  db.prepare('INSERT INTO paste_logs(user_id, content, scene, created_at) VALUES (?,?,?,?)').run(req.userId, text, scene, now());
  res.json({ ok: true });
});

/* ---------- 2. 转发 ---------- */
function loadSource(kind, id, uid) {
  if (kind === 'group') {
    const m = db.prepare('SELECT * FROM messages_group WHERE id=?').get(id);
    if (!m) return null;
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, uid);
    return member ? m : null;
  }
  const m = db.prepare('SELECT * FROM messages WHERE id=?').get(id);
  if (!m || (m.from_id !== uid && m.to_id !== uid)) return null;
  return m;
}
function checkTarget(kind, id, uid) {
  if (kind === 'group') {
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(id, uid);
    return member ? null : '你不在目标群里';
  }
  const t = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(id);
  if (!t) return '目标用户不存在';
  const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(id, uid);
  if (blocked) return '对方已将你拉黑，转发失败';
  return null;
}
function deliver(kind, targetId, uid, payload) {
  const io = (() => { try { return require('../utils/io').getIo(); } catch { return null; } })();
  if (kind === 'group') {
    const info = db.prepare('INSERT INTO messages_group(group_id, from_id, type, content, file_name, file_size, extra, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(targetId, uid, payload.type, payload.content || '', payload.file_name || '', payload.file_size || 0, payload.extra || '', now());
    const row = db.prepare('SELECT g.*, u.username, u.avatar FROM messages_group g JOIN users u ON u.id=g.from_id WHERE g.id=?').get(Number(info.lastInsertRowid));
    if (io) io.to('group:' + targetId).emit('group:new', row);
    return row;
  }
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, file_name, file_size, extra, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid, targetId, payload.type, payload.content || '', payload.file_name || '', payload.file_size || 0, payload.extra || '', now());
  const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  if (io) { io.to('room:user:' + targetId).emit('private:new', row); io.to('room:user:' + uid).emit('private:new', row); }
  return row;
}
const summaryOf = m => {
  if (m.type === 'text') return String(m.content || '').slice(0, 80);
  if (m.type === 'image') return '[图片]';
  if (m.type === 'live') return '[实况照片]';
  if (m.type === 'video') return '[视频]';
  if (m.type === 'audio') return '[语音]';
  if (m.type === 'file') return '[文件] ' + (m.file_name || '');
  return '[' + m.type + ']';
};
router.post('/forward', (req, res) => {
  const { kind, targetKind, targetId, mode } = req.body || {};
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Boolean).slice(0, 50) : [];
  if (!ids.length) return res.status(400).json({ msg: '没有要转发的消息' });
  if (!['private', 'group'].includes(kind) || !['private', 'group'].includes(targetKind)) return res.status(400).json({ msg: '参数错误' });
  const tErr = checkTarget(targetKind, Number(targetId), req.userId);
  if (tErr) return res.status(403).json({ msg: tErr });
  const msgs = [];
  for (const id of ids) {
    const m = loadSource(kind, id, req.userId);
    if (!m) return res.status(404).json({ msg: '有一条消息不存在或你无权转发' });
    if (m.recalled) return res.status(400).json({ msg: '已撤回的消息不能转发' });
    if (m.type === 'flash') return res.status(400).json({ msg: '闪照不能转发' });
    msgs.push(m);
  }
  if (mode === 'merge') {
    const items = msgs.map(m => ({ from_id: m.from_id, from_name: userName(m.from_id), type: m.type, content: m.type === 'text' ? String(m.content || '').slice(0, 500) : (m.content || ''), file_name: m.file_name || '', extra: m.extra || '', created_at: m.created_at, summary: summaryOf(m) }));
    const names = [...new Set(items.map(i => i.from_name).filter(Boolean))];
    const title = names.length ? names.slice(0, 3).join('、') + ' 的聊天记录' : '聊天记录';
    const row = deliver(targetKind, Number(targetId), req.userId, { type: 'chatlog', content: title, extra: JSON.stringify({ items }) });
    return res.json({ ok: true, sent: 1, id: row.id });
  }
  let lastId = 0;
  for (const m of msgs) {
    const row = deliver(targetKind, Number(targetId), req.userId, { type: m.type, content: m.content, file_name: m.file_name, file_size: m.file_size, extra: m.extra || '' });
    lastId = row.id;
  }
  res.json({ ok: true, sent: msgs.length, id: lastId });
});

module.exports = router;
