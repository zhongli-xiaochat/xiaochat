/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

// 关注 / 取关（小红书式：单向关注，不要求互为好友）
router.post('/:uid', (req, res) => {
  const target = Number(req.params.uid);
  if (!target || target === req.userId) return res.status(400).json({ msg: '参数错误' });
  const u = db.prepare('SELECT id FROM users WHERE id=?').get(target);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const exist = db.prepare('SELECT id FROM follows WHERE follower_id=? AND followee_id=?').get(req.userId, target);
  if (exist) {
    db.prepare('DELETE FROM follows WHERE id=?').run(exist.id);
    return res.json({ ok: true, following: false });
  }
  // 后台权力（f28）：关注功能被禁 / 对方关闭被关注 → 拒绝新增关注（取关不受影响）
  const { canUse, isBlocked } = require('../utils/vip');
  if (!canUse(req.userId, 'follow')) return res.status(403).json({ msg: '你的关注功能已被管理员限制' });
  if (isBlocked(target, 'follow_recv')) return res.status(403).json({ msg: '对方已关闭关注功能，暂时无法关注' });
  db.prepare('INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?,?,?)')
    .run(req.userId, target, Date.now());
  res.json({ ok: true, following: true });
});

// 我关注的人
router.get('/following', (req, res) => {
  const list = db.prepare(`
    SELECT u.id, u.account, u.custom_id, u.username, u.avatar, u.signature FROM follows f
    LEFT JOIN users u ON u.id = f.followee_id
    WHERE f.follower_id=? ORDER BY f.id DESC
  `).all(req.userId);
  res.json(list);
});

// 关注我的人（粉丝）
router.get('/followers', (req, res) => {
  const list = db.prepare(`
    SELECT u.id, u.account, u.custom_id, u.username, u.avatar, u.signature FROM follows f
    LEFT JOIN users u ON u.id = f.follower_id
    WHERE f.followee_id=? ORDER BY f.id DESC
  `).all(req.userId);
  res.json(list);
});

module.exports = router;
/* 源流有记：此文件出自小聊，改者留名，传者留源。 */
