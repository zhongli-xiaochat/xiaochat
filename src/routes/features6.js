/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 微信隐藏玩法落地：收藏笔记 / 群待办 / 聊天文件筛选 / 去年今日 / 好友标签备注 / 账单筛选
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const crypt = require('../utils/crypt');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
/* 笔记分享公开读（凭令牌，无需登录） */
router.get('/notes/shared/:token', (req, res) => {
  const n = db.prepare('SELECT title, content, tags, updated_at FROM notes WHERE share_token=?').get(req.params.token);
  if (!n) return res.status(404).json({ msg: '笔记不存在或已取消分享' });
  res.json({ ...n, content: crypt.decrypt(n.content) });
});
router.use(auth);
/* ---------- 收藏笔记 ---------- */
router.get('/notes', (req, res) => {
  const kw = String(req.query.kw || '');
  const rows = kw
    ? db.prepare('SELECT * FROM notes WHERE user_id=? AND (title LIKE ? OR content LIKE ? OR tags LIKE ?) ORDER BY pinned DESC, id DESC LIMIT 100').all(req.userId, '%' + kw + '%', '%' + kw + '%', '%' + kw + '%')
    : db.prepare('SELECT * FROM notes WHERE user_id=? ORDER BY pinned DESC, id DESC LIMIT 100').all(req.userId);
  res.json(rows.map(r => ({ ...r, content: crypt.decrypt(r.content) })));
});
router.post('/notes', (req, res) => {
  const info = db.prepare('INSERT INTO notes(user_id, title, content, tags, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, String(req.body.title || '').slice(0, 80), crypt.encrypt(String(req.body.content || '').slice(0, 20000)), String(req.body.tags || '').slice(0, 100), Date.now(), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.put('/notes/:id', (req, res) => {
  db.prepare('UPDATE notes SET title=?, content=?, tags=?, pinned=?, updated_at=? WHERE id=? AND user_id=?')
    .run(String(req.body.title || '').slice(0, 80), crypt.encrypt(String(req.body.content || '').slice(0, 20000)), String(req.body.tags || '').slice(0, 100), req.body.pinned ? 1 : 0, Date.now(), req.params.id, req.userId);
  res.json({ ok: true });
});
router.delete('/notes/:id', (req, res) => {
  db.prepare('DELETE FROM notes WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});
router.post('/notes/:id/share', (req, res) => {
  const n = db.prepare('SELECT * FROM notes WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!n) return res.status(404).json({ msg: '笔记不存在' });
  const token = n.share_token || crypto.randomBytes(9).toString('hex');
  db.prepare('UPDATE notes SET share_token=? WHERE id=?').run(token, n.id);
  res.json({ ok: true, token });
});
router.post('/notes/from-message', (req, res) => {
  const content = String(req.body.content || '').slice(0, 20000);
  if (!content) return res.status(400).json({ msg: '内容为空' });
  const info = db.prepare('INSERT INTO notes(user_id, title, content, tags, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, String(req.body.title || '聊天收藏').slice(0, 80), crypt.encrypt(content), '聊天收藏', Date.now(), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
/* ---------- 群待办 ---------- */
router.get('/groups/:id/todos', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  res.json(db.prepare('SELECT * FROM group_todos WHERE group_id=? ORDER BY id DESC LIMIT 50').all(req.params.id)
    .map(t => ({ ...t, done_by: safeArr(t.done_by) })));
});
router.post('/groups/:id/todos', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const info = db.prepare('INSERT INTO group_todos(group_id, creator_id, title, created_at) VALUES (?,?,?,?)')
    .run(req.params.id, req.userId, String(req.body.title || '').slice(0, 120), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/groups/:id/todos/:tid/toggle', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const t = db.prepare('SELECT * FROM group_todos WHERE id=? AND group_id=?').get(req.params.tid, req.params.id);
  if (!t) return res.status(404).json({ msg: '待办不存在' });
  let done = safeArr(t.done_by);
  done = done.includes(req.userId) ? done.filter(x => x !== req.userId) : [...done, req.userId];
  db.prepare('UPDATE group_todos SET done_by=? WHERE id=?').run(JSON.stringify(done), t.id);
  res.json({ ok: true, done_by: done });
});
/* ---------- 聊天内容分类筛选（图片/视频/文件/链接） ---------- */
router.get('/chat-files', (req, res) => {
  const type = String(req.query.type || 'image');
  const peer = Number(req.query.peer || 0), group = Number(req.query.group || 0);
  if (group) {
    const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(group, req.userId);
    if (!m) return res.status(403).json({ msg: '不在群内' });
    return res.json(db.prepare('SELECT * FROM messages_group WHERE group_id=? AND type=? ORDER BY id DESC LIMIT 60').all(group, type));
  }
  res.json(db.prepare('SELECT * FROM messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND type=? ORDER BY id DESC LIMIT 60')
    .all(req.userId, peer, peer, req.userId, type));
});
/* ---------- 朋友圈去年今日 ---------- */
router.get('/memory-today', (req, res) => {
  const now = new Date();
  const md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const rows = db.prepare("SELECT * FROM moments WHERE user_id=? AND strftime('%m-%d', created_at/1000, 'unixepoch', 'localtime')=? AND created_at<? ORDER BY id DESC LIMIT 10")
    .all(req.userId, md, now.setHours(0, 0, 0, 0));
  res.json(rows);
});
/* ---------- 好友标签 + 备注信息 ---------- */
router.post('/friend-meta', (req, res) => {
  const fid = Number(req.body.friendId);
  db.prepare('UPDATE friends SET tags=?, remark_note=? WHERE user_id=? AND friend_id=?')
    .run(String(req.body.tags || '').slice(0, 100), String(req.body.note || '').slice(0, 200), req.userId, fid);
  res.json({ ok: true });
});
router.get('/friend-meta/:fid', (req, res) => {
  const f = db.prepare('SELECT tags, remark_note FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, Number(req.params.fid));
  res.json(f || { tags: '', remark_note: '' });
});
/* ---------- 账单分类/按月筛选 ---------- */
router.get('/bills', (req, res) => {
  const type = String(req.query.type || '');
  const month = String(req.query.month || '');
  let sql = 'SELECT * FROM wallet_txns WHERE user_id=?';
  const args = [req.userId];
  if (type) { sql += ' AND type LIKE ?'; args.push(type + '%'); }
  if (/^\d{4}-\d{2}$/.test(month)) {
    const start = new Date(month + '-01T00:00:00').getTime();
    const end = new Date(start); end.setMonth(end.getMonth() + 1);
    sql += ' AND created_at>=? AND created_at<?'; args.push(start, end.getTime());
  }
  sql += ' ORDER BY id DESC LIMIT 200';
  const rows = db.prepare(sql).all(...args);
  const totalIn = rows.filter(r => r.amount_cents > 0).reduce((a, r) => a + r.amount_cents, 0);
  const totalOut = rows.filter(r => r.amount_cents < 0).reduce((a, r) => a - r.amount_cents, 0);
  res.json({ rows, totalIn, totalOut });
});
module.exports = router;
