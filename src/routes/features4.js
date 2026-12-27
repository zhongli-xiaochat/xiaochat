/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 本轮新功能：时光胶囊 / 漂流瓶 / 匿名悄悄话 / 友情报告 / 足迹 / 实验室灰度
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
/* 时光胶囊：发一条到点才解锁的消息（内容在服务端锁定，接收方到点前看不到正文） */
router.post('/capsules/send', (req, res) => {
  const to = Number(req.body.to);
  const unlockAt = Number(req.body.unlockAt || 0);
  const content = String(req.body.content || '').trim().slice(0, 1000);
  if (!to || !content || !Number.isSafeInteger(unlockAt) || unlockAt < Date.now() + 60000 || unlockAt > Date.now() + 10 * 365 * 86400000) return res.status(400).json({ msg: '胶囊解锁时间需在 1 分钟后至 10 年内' }); // (v1.16.0·①) Infinity/万年时间戳不再永久锁死
  const fr = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, to);
  if (!fr && to !== req.userId) return res.status(403).json({ msg: '只能给好友发时光胶囊' });
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, to, 'capsule', content, String(unlockAt), Date.now());
  const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  try {
    const io = require('../utils/io').getIo();
    const masked = { ...row, content: '' };
    io.to('room:user:' + to).emit('private:new', masked);
    io.to('room:user:' + req.userId).emit('private:new', row);
  } catch {}
  res.json({ ok: true, id: row.id });
});
/* 漂流瓶 */
router.post('/bottles/throw', (req, res) => {
  const content = String(req.body.content || '').trim().slice(0, 300);
  if (!content) return res.status(400).json({ msg: '瓶子里得写点什么' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  const live = req.body.live || {};
  const liveImage = String(live.image || '').slice(0, 300), liveVideo = String(live.video || '').slice(0, 300);
  db.prepare('INSERT INTO bottles(user_id, content, live_image, live_video, created_at) VALUES (?,?,?,?,?)').run(req.userId, content, liveImage, liveVideo, Date.now());
  res.json({ ok: true });
});
router.post('/bottles/pick', (req, res) => {
  const b = db.prepare('SELECT * FROM bottles WHERE picked_by=0 AND user_id!=? ORDER BY RANDOM() LIMIT 1').get(req.userId);
  if (!b) return res.json({ ok: true, bottle: null });
  db.prepare('UPDATE bottles SET picked_by=?, picked_at=? WHERE id=?').run(req.userId, Date.now(), b.id);
  res.json({ ok: true, bottle: { id: b.id, content: b.content, live_image: b.live_image || '', live_video: b.live_video || '', created_at: b.created_at } });
});
router.get('/bottles/mine', (req, res) => {
  const thrown = db.prepare('SELECT * FROM bottles WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId);
  const picked = db.prepare('SELECT * FROM bottles WHERE picked_by=? ORDER BY picked_at DESC LIMIT 20').all(req.userId);
  const replies = db.prepare(`SELECT r.*, b.content AS bottle_content FROM bottle_replies r JOIN bottles b ON b.id=r.bottle_id
    WHERE b.user_id=? ORDER BY r.id DESC LIMIT 20`).all(req.userId);
  res.json({ thrown, picked, replies });
});
router.post('/bottles/:id/reply', (req, res) => {
  const b = db.prepare('SELECT * FROM bottles WHERE id=?').get(req.params.id);
  if (!b) return res.status(404).json({ msg: '瓶子不存在' });
  const content = String(req.body.content || '').trim().slice(0, 300);
  if (!content) return res.status(400).json({ msg: '回复不能为空' });
  db.prepare('INSERT INTO bottle_replies(bottle_id, from_id, content, created_at) VALUES (?,?,?,?)').run(b.id, req.userId, content, Date.now());
  res.json({ ok: true });
});
/* 匿名悄悄话 */
router.post('/whispers', (req, res) => {
  const to = Number(req.body.to);
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!to || !content) return res.status(400).json({ msg: '参数不完整' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  const info = db.prepare('INSERT INTO whispers(from_id, to_id, content, created_at) VALUES (?,?,?,?)').run(req.userId, to, content, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/whispers', (req, res) => {
  const inbox = db.prepare('SELECT * FROM whispers WHERE to_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  const sent = db.prepare('SELECT * FROM whispers WHERE from_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  res.json({ inbox, sent });
});
router.post('/whispers/:id/reply', (req, res) => {
  const w = db.prepare('SELECT * FROM whispers WHERE id=?').get(req.params.id);
  if (!w || w.to_id !== req.userId) return res.status(404).json({ msg: '悄悄话不存在' });
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ msg: '回复不能为空' });
  db.prepare('INSERT INTO whispers(from_id, to_id, content, reply_to, created_at) VALUES (?,?,?,?,?)').run(req.userId, w.from_id, content, w.id, Date.now());
  res.json({ ok: true });
});
/* 友情报告卡 */
router.get('/friend-report/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const f = db.prepare('SELECT created_at FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, uid);
  const total = db.prepare('SELECT COUNT(*) c FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)').get(req.userId, uid, uid, req.userId).c;
  const first = db.prepare('SELECT created_at FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id LIMIT 1').get(req.userId, uid, uid, req.userId);
  const common = db.prepare('SELECT COUNT(*) c FROM group_members a JOIN group_members b ON a.group_id=b.group_id WHERE a.user_id=? AND b.user_id=?').get(req.userId, uid).c;
  const days = f ? Math.max(0, Math.floor((Date.now() - f.created_at) / 86400000)) : 0;
  res.json({ days, totalMessages: total, firstChatAt: first ? first.created_at : 0, commonGroups: common });
});
/* 足迹：动态里出现过的地点 */
router.get('/users/:uid/footprints', (req, res) => {
  const rows = db.prepare("SELECT DISTINCT location FROM moments WHERE user_id=? AND location IS NOT NULL AND location!='' LIMIT 30").all(Number(req.params.uid));
  res.json(rows.map(r => r.location));
});
/* 实验室：灰度开关（管理员按比例放量，命中规则 uid%100 < rollout） */
router.get('/flags/me', (req, res) => {
  const flags = db.prepare('SELECT * FROM feature_flags WHERE enabled=1').all();
  res.json(flags.map(f => ({ key: f.fkey, name: f.name, on: (req.userId % 100) < f.rollout })));
});
module.exports = router;
