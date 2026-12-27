/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 扩展功能二：群邀请码 / 群签到 / 发言榜 / 树洞 / 动态浏览量与话题 / 阅后即焚 / 消息编辑 / 关注列表
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
router.use((req,res,next)=>{ if(req.path==='/img') return next(); return auth(req,res,next); });
const now = () => Date.now();

/* ---------- 群邀请码 ---------- */
router.post('/groups/:id/invite-code', (req, res) => {
  const m = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m || (m.role !== 'owner' && m.role !== 'admin')) return res.status(403).json({ msg: '仅群主/管理员可生成邀请码' });
  const code = 'G' + Math.random().toString(36).slice(2, 8).toUpperCase();
  db.prepare('UPDATE groups SET invite_code=? WHERE id=?').run(code, req.params.id);
  res.json({ code });
});
/* (32·M) 群邀请码防枚举：码只有 6 位（G+5 位 base36），此前 join-by-code 无限流，
   可批量试码混入 open 群。与邀请码兑换同口径：每用户 10 次/分钟，超限 429。 */
const joinCodeHits = new Map();
router.post('/groups/join-by-code', (req, res) => {
  const hits = (joinCodeHits.get(req.userId) || []).filter(t => Date.now() - t < 60000);
  if (hits.length >= 10) return res.status(429).json({ msg: '尝试太频繁，请 1 分钟后再试' });
  hits.push(Date.now());
  joinCodeHits.set(req.userId, hits);
  const g = db.prepare('SELECT * FROM groups WHERE invite_code=?').get(String(req.body.code || '').trim());
  if (!g) return res.status(404).json({ msg: '邀请码无效' });
  const exist = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(g.id, req.userId);
  if (exist) return res.json({ ok: true, groupId: g.id, msg: '你已经在群里了' });
  if (g.join_mode === 'open') {
    db.prepare('INSERT INTO group_members(group_id, user_id, role, joined_at) VALUES (?,?,?,?)').run(g.id, req.userId, 'member', now());
    return res.json({ ok: true, groupId: g.id, msg: '已加入「' + g.name + '」' + (g.welcome ? '，群主寄语：' + g.welcome : '') });
  }
  const pending = db.prepare("SELECT id FROM group_requests WHERE group_id=? AND user_id=? AND status='pending'").get(g.id, req.userId);
  if (!pending) db.prepare('INSERT INTO group_requests(group_id, user_id, message, status, created_at) VALUES (?,?,?,?,?)').run(g.id, req.userId, '通过邀请码申请', 'pending', now());
  res.json({ ok: true, groupId: g.id, msg: '已提交入群申请，等待审批' });
});

/* ---------- 群签到 + 发言榜 ---------- */
router.post('/groups/:id/checkin', (req, res) => {
  const m = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不是群成员' });
  const day = new Date().toISOString().slice(0, 10);
  try {
    db.prepare('INSERT INTO group_checkins(group_id, user_id, day, created_at) VALUES (?,?,?,?)').run(req.params.id, req.userId, day, now());
    res.json({ ok: true, first: true });
  } catch { res.json({ ok: true, first: false }); }
});
router.get('/groups/:id/stats', (req, res) => {
  const m = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不是群成员' });
  const day = new Date().toISOString().slice(0, 10);
  const checked = db.prepare('SELECT COUNT(*) c FROM group_checkins WHERE group_id=? AND day=?').get(req.params.id, day).c;
  const talk = db.prepare(`SELECT u.username, u.avatar, COUNT(*) c FROM messages_group mg JOIN users u ON u.id=mg.from_id
    WHERE mg.group_id=? GROUP BY mg.from_id ORDER BY c DESC LIMIT 10`).all(req.params.id);
  res.json({ todayCheckins: checked, talkRank: talk });
});

/* ---------- 匿名树洞 ---------- */
router.get('/treehole', (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const rows = db.prepare(`SELECT id, content, title, tags, images, videos, views, created_at,
    (SELECT COUNT(*) FROM moment_likes WHERE moment_id=moments.id) like_count
    FROM moments WHERE anonymous=1 AND visibility='public' ORDER BY id DESC LIMIT 20 OFFSET ?`).all((page - 1) * 20);
  res.json(rows.map(r => { const images = safeArr(r.images); return { ...r, tags: safeArr(r.tags), images, videos: safeArr(r.videos), cover: images[0] || '', likeCount: r.like_count || 0, commentCount: 0, username: '树洞里的匿名者', avatar: '' }; }));
});

/* ---------- 话题广场 ---------- */
router.get('/moments/tags', (req, res) => {
  const rows = db.prepare("SELECT tags FROM moments WHERE visibility='public' AND tags != '[]' ORDER BY id DESC LIMIT 500").all();
  const map = {};
  rows.forEach(r => { try { JSON.parse(r.tags).forEach(t => { map[t] = (map[t] || 0) + 1; }); } catch {} });
  res.json(Object.entries(map).map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, 30));
});

/* ---------- 动态浏览量 / 主页置顶 ---------- */
router.post('/moments/:id/view', (req, res) => {
  db.prepare('UPDATE moments SET views=views+1 WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});
router.post('/moments/:id/pin-profile', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(404).json({ msg: '动态不存在或不是你的' });
  db.prepare('UPDATE users SET pinned_moment=? WHERE id=?').run(m.id, req.userId);
  res.json({ ok: true });
});

/* ---------- 阅后即焚（接收方看完销毁） / 消息编辑 ---------- */
router.post('/messages/burn', (req, res) => {
  const { kind, id } = req.body;
  const table = kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(Number(id));
  if (!m || !m.burn) return res.status(404).json({ msg: '消息不存在或不是阅后即焚' });
  // 只有接收方能焚毁：私聊须是收信人，群聊须是群成员（之前任何人猜到 id 都能删，是越权漏洞）
  if (kind === 'group') {
    const inGroup = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, req.userId);
    if (!inGroup) return res.status(403).json({ msg: '无权操作' });
  } else if (m.to_id !== req.userId) return res.status(403).json({ msg: '只有接收方能焚毁' });
  db.prepare(`DELETE FROM ${table} WHERE id=?`).run(m.id);
  res.json({ ok: true });
});
router.post('/messages/edit', (req, res) => {
  const { kind, id, content } = req.body;
  const table = kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(Number(id));
  if (!m || m.from_id !== req.userId) return res.status(403).json({ msg: '只能编辑自己的消息' });
  if (m.type !== 'text' || m.recalled) return res.status(400).json({ msg: '只能编辑未撤回的文本消息' });
  if (Date.now() - m.created_at > 15 * 60000) return res.status(400).json({ msg: '超过 15 分钟不能编辑' });
  const text = String(content || '').trim().slice(0, 2000);
  if (!text) return res.status(400).json({ msg: '内容不能为空' });
  db.prepare(`UPDATE ${table} SET content=?, edited=1 WHERE id=?`).run(text, m.id);
  res.json({ ok: true, content: text });
});

/* ---------- 关注 / 粉丝列表 ---------- */
router.get('/follows/list/:uid', (req, res) => {
  const following = db.prepare(`SELECT u.id, u.username, u.avatar, u.signature FROM follows f JOIN users u ON u.id=f.followee_id WHERE f.follower_id=? ORDER BY f.id DESC LIMIT 100`).all(req.params.uid);
  const followers = db.prepare(`SELECT u.id, u.username, u.avatar, u.signature FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.followee_id=? ORDER BY f.id DESC LIMIT 100`).all(req.params.uid);
  res.json({ following, followers });
});

module.exports = router;
