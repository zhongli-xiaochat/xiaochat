/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_board_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_board_7f3a;

const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

// 某人主页留言板（置顶优先，带点赞数与我是否点赞）
router.get('/:userId', (req, res) => {
  const list = db.prepare(`
    SELECT c.*, u.username, u.avatar, u.role AS author_role,
      (SELECT COUNT(*) FROM comment_likes l WHERE l.comment_id=c.id) AS like_count,
      EXISTS(SELECT 1 FROM comment_likes l WHERE l.comment_id=c.id AND l.user_id=?) AS liked
    FROM comments c
    LEFT JOIN users u ON u.id = c.from_id
    WHERE c.target_type='board' AND c.target_id=?
    ORDER BY c.pinned DESC, c.created_at DESC LIMIT 100
  `).all(req.userId, req.params.userId);
  res.json(list);
});
router.post('/:cid/like', (req, res) => {
  const c = db.prepare("SELECT id FROM comments WHERE id=? AND target_type='board'").get(req.params.cid);
  if (!c) return res.status(404).json({ msg: '留言不存在' });
  const has = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(c.id, req.userId);
  if (has) db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?').run(c.id, req.userId);
  else db.prepare('INSERT INTO comment_likes(comment_id, user_id) VALUES (?,?)').run(c.id, req.userId);
  const count = db.prepare('SELECT COUNT(*) c FROM comment_likes WHERE comment_id=?').get(c.id).c;
  res.json({ ok: true, liked: !has, count });
});
router.post('/:cid/pin', (req, res) => {
  const c = db.prepare("SELECT * FROM comments WHERE id=? AND target_type='board'").get(req.params.cid);
  if (!c) return res.status(404).json({ msg: '留言不存在' });
  if (c.target_id !== req.userId) return res.status(403).json({ msg: '只有主页主人能置顶留言' });
  db.prepare('UPDATE comments SET pinned=? WHERE id=?').run(c.pinned ? 0 : 1, c.id);
  res.json({ ok: true, pinned: !c.pinned });
});

// 留言（可回复某条：replyTo = 被回复留言的 id）
router.post('/:userId', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'board')) return res.status(403).json({ msg: '你的留言功能已被管理员限制' });
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ msg: '留言内容不能为空' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  const target = db.prepare('SELECT id FROM users WHERE id=?').get(req.params.userId);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(req.params.userId, req.userId);
  if (blocked) return res.status(403).json({ msg: '对方已将你拉黑，无法留言' });
  const info = db.prepare(`INSERT INTO comments (target_type, target_id, from_id, content, reply_to, created_at)
    VALUES ('board',?,?,?,?,?)`)
    .run(req.params.userId, req.userId, content, req.body.replyTo || null, Date.now());
  const c = db.prepare(`SELECT c.*, u.username, u.avatar FROM comments c LEFT JOIN users u ON u.id=c.from_id WHERE c.id=?`)
    .get(Number(info.lastInsertRowid));
  res.json(c);
});

// 删除留言：留言者本人或被留言的主页主人可删
router.delete('/:cid', (req, res) => {
  const c = db.prepare("SELECT * FROM comments WHERE id=? AND target_type='board'").get(req.params.cid);
  if (!c || (c.from_id !== req.userId && c.target_id !== req.userId)) {
    return require('../utils/sec24').denyResource(req, res, 'DELETE /board/:cid', req.params.cid);
  }
  db.prepare('DELETE FROM comments WHERE id=?').run(c.id);
  res.json({ ok: true });
});

module.exports = router;
