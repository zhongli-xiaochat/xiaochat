/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
const { safeArr, safeObj } = require('../utils/safeparse1298');
router.use(auth);

// 收藏：kind = private / group / moment；snapshot 存内容快照，源删了也能看
router.post('/', (req, res) => {
  const { kind, refId } = req.body || {};
  if (!['private', 'group', 'moment'].includes(kind) || !refId) {
    return res.status(400).json({ msg: '参数错误' });
  }
  const nameOf = uid => { const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid); return u ? u.username : ''; };
  let snapshot = null;
  if (kind === 'private') {
    const m = db.prepare('SELECT * FROM messages WHERE id=?').get(refId);
    if (!m || (m.from_id !== req.userId && m.to_id !== req.userId)) return res.status(404).json({ msg: '消息不存在' });
    if (m.type === 'flash' || m.recalled || String(m.content||'').startsWith('E2EE1:') || (m.type==='capsule' && Number(m.extra||0) > Date.now())) return res.status(400).json({ msg: '该消息不能收藏' }); // (v1.15.1)
    const peerId = m.from_id === req.userId ? m.to_id : m.from_id;
    snapshot = { type: m.type, content: m.content, file_name: m.file_name, extra: m.extra || '', from_id: m.from_id, from_name: nameOf(m.from_id), peer_id: peerId, peer_name: nameOf(peerId), created_at: m.created_at };
  } else if (kind === 'group') {
    const m = db.prepare('SELECT * FROM messages_group WHERE id=?').get(refId);
    if (!m) return res.status(404).json({ msg: '消息不存在' });
    if (m.type === 'flash' || m.recalled || String(m.content||'').startsWith('E2EE1:') || m.type==='capsule') return res.status(400).json({ msg: '该消息不能收藏' }); // (v1.15.1)
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内' });
    const g = db.prepare('SELECT name FROM groups WHERE id=?').get(m.group_id);
    snapshot = { type: m.type, content: m.content, file_name: m.file_name, extra: m.extra || '', from_id: m.from_id, from_name: nameOf(m.from_id), group_id: m.group_id, group_name: g ? g.name : '', created_at: m.created_at };
  } else {
    const m = db.prepare('SELECT * FROM moments WHERE id=?').get(refId);
    if (!m || !require('../utils/moment-visibility').canViewMoment(m, req.userId)) return res.status(404).json({ msg: '动态不存在' }); // (v1.15.1)
    snapshot = { type: 'moment', content: m.content, images: safeArr(m.images), live_video: m.live_video || '', user_id: m.user_id, created_at: m.created_at };
  }
  const dup = db.prepare('SELECT id FROM favorites WHERE user_id=? AND kind=? AND ref_id=?').get(req.userId, kind, refId);
  if (dup) return res.status(400).json({ msg: '已经收藏过了' });
  const info = db.prepare('INSERT INTO favorites (user_id, kind, ref_id, snapshot, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, kind, refId, JSON.stringify(snapshot), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

// 正式版：收藏 toggle（幂等切换）——快刷收藏键用它，返回最新状态与全站收藏数（favorites 表目标列为 ref_id）
router.post('/toggle', (req, res) => {
  const kind = ['private', 'group', 'moment'].includes(req.body.kind) ? req.body.kind : 'moment';
  const targetId = Number(req.body.targetId) || 0;
  if (!targetId) return res.status(400).json({ msg: '参数错误' });
  const ex = db.prepare('SELECT id FROM favorites WHERE user_id=? AND kind=? AND ref_id=?').get(req.userId, kind, targetId);
  if (!ex && kind === 'moment') { const mm = db.prepare('SELECT * FROM moments WHERE id=?').get(targetId);
    if (!mm || !require('../utils/moment-visibility').canViewMoment(mm, req.userId)) return res.status(404).json({ msg: '动态不存在' }); } // (v1.15.1)
  let faved;
  if (ex) { db.prepare('DELETE FROM favorites WHERE id=?').run(ex.id); faved = false; }
  else { db.prepare('INSERT INTO favorites (user_id, kind, ref_id, created_at) VALUES (?,?,?,?)').run(req.userId, kind, targetId, Date.now()); faved = true; }
  const favCount = db.prepare('SELECT COUNT(*) c FROM favorites WHERE kind=? AND ref_id=?').get(kind, targetId).c;
  res.json({ ok: true, faved, favCount });
});

router.get('/', (req, res) => {
  const kind = req.query.kind;
  const rows = kind
    ? db.prepare('SELECT * FROM favorites WHERE user_id=? AND kind=? ORDER BY id DESC').all(req.userId, kind)
    : db.prepare('SELECT * FROM favorites WHERE user_id=? ORDER BY id DESC').all(req.userId);
  let out = rows.map(r => ({ ...r, snapshot: safeObj(r.snapshot) }));
  // 分类筛选（按快照里的消息类型）+ 关键词搜索（内容/文件名/发送者）
  const type = String(req.query.type || '');
  if (type && type !== 'all') out = out.filter(f => (f.snapshot.type || '') === type);
  const kw = String(req.query.keyword || '').trim().toLowerCase();
  if (kw) out = out.filter(f => {
    const s = f.snapshot || {};
    return String(s.content || '').toLowerCase().includes(kw) || String(s.file_name || '').toLowerCase().includes(kw) || String(s.from_name || '').toLowerCase().includes(kw);
  });
  res.json(out);
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM favorites WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

module.exports = router;
