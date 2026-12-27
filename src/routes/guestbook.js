/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (17) 轮：留言墙整套后端 —— 公共墙 / 个人墙 / 群墙三形态共用一套存储与权限。
   存储：gb_posts（留言，含楼中楼 reply_to、置顶、审核状态）、gb_likes、gb_settings（每面墙一行）。
   权限口径（与前端一致，服务端强制）：
   - 公共墙（public/0）：所有登录用户可看可留；置顶仅站长/管理员（role owner/admin），名额按置顶人会员档：普通 1 / VIP 2 / SVIP 3。
   - 个人墙（user/:uid）：墙主可设 mode=all|friends|closed、review 开关；置顶归墙主，名额按墙主会员档（普通 1 / VIP 2 / SVIP 3）。
   - 群墙（group/:gid）：须群成员；群主/管理员管控 enabled/who(all|admin)/review；置顶归群主/管理员，不限名额（规格口径）。
   审核开启时：普通留言先进 pending，墙主/管理员（群墙）审核通过才展示；墙主/管理员本人留言直接展示。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { vipLevel } = require('../utils/vip');

const router = express.Router();
router.use(auth);

db.exec(`
CREATE TABLE IF NOT EXISTS gb_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wall_type TEXT NOT NULL, wall_id INTEGER NOT NULL,
  from_id INTEGER NOT NULL, content TEXT DEFAULT '',
  images TEXT DEFAULT '[]', reply_to INTEGER,
  pinned INTEGER DEFAULT 0, status TEXT DEFAULT 'ok',
  created_at INTEGER NOT NULL, edited_at INTEGER
);
CREATE TABLE IF NOT EXISTS gb_likes (
  post_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  UNIQUE(post_id, user_id)
);
CREATE TABLE IF NOT EXISTS gb_settings (
  wall_type TEXT NOT NULL, wall_id INTEGER NOT NULL,
  mode TEXT DEFAULT 'all', review INTEGER DEFAULT 0,
  who TEXT DEFAULT 'all', enabled INTEGER DEFAULT 1,
  UNIQUE(wall_type, wall_id)
);
CREATE INDEX IF NOT EXISTS idx_gb_wall ON gb_posts(wall_type, wall_id, status, pinned, id);
CREATE INDEX IF NOT EXISTS idx_gb_reply ON gb_posts(reply_to);
`);

const TYPES = ['public', 'user', 'group'];
function parseWall(req, res) {
  const type = req.params.type, id = Number(req.params.id || 0);
  if (!TYPES.includes(type)) { res.status(400).json({ msg: '墙类型不对' }); return null; }
  if (type === 'public' && id !== 0) { res.status(400).json({ msg: '公共墙编号固定为 0' }); return null; }
  if (type !== 'public' && (!Number.isInteger(id) || id <= 0)) { res.status(400).json({ msg: '墙编号不对' }); return null; }
  return { type, id };
}
function getSettings(type, id) {
  const s = db.prepare('SELECT * FROM gb_settings WHERE wall_type=? AND wall_id=?').get(type, id);
  return s || { wall_type: type, wall_id: id, mode: 'all', review: 0, who: 'all', enabled: 1 };
}
function groupRole(gid, uid) {
  const m = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
  return m ? m.role : null;
}
function isSiteStaff(uid) {
  const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
  return !!u && (u.role === 'owner' || u.role === 'admin');
}
function areFriends(a, b) {
  return !!db.prepare('SELECT 1 FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(a, b, b, a);
}
/* 当前用户对这面墙的能力：view/post/moderate(置顶/删任意/审核)/own(墙主或群主) */
function caps(req, wall) {
  const uid = req.userId;
  const c = { view: false, post: false, moderate: false, owner: false, isMember: false };
  if (wall.type === 'public') {
    c.view = true; c.post = true;
    if (isSiteStaff(uid)) c.moderate = true;
    return c;
  }
  if (wall.type === 'user') {
    c.view = true;
    if (uid === wall.id) { c.owner = true; c.moderate = true; c.post = true; return c; }
    const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(wall.id, uid);
    if (!blocked) c.post = true; // mode/closed 在 post 时再细判（列表要能看设置提示）
    return c;
  }
  // group
  const role = groupRole(wall.id, uid);
  if (!role) return c;
  c.isMember = true; c.view = true; c.post = true;
  if (role === 'owner') { c.owner = true; c.moderate = true; }
  else if (role === 'admin') c.moderate = true;
  return c;
}
function pinQuotaFor(uid) { const lv = vipLevel(uid); return lv >= 2 ? 3 : lv >= 1 ? 2 : 1; }
function postOut(p, uid) {
  let images = [];
  try { images = JSON.parse(p.images || '[]'); } catch {}
  return {
    id: p.id, from_id: p.from_id, username: p.username, avatar: p.avatar,
    svip: vipLevel(p.from_id) >= 2, vip: vipLevel(p.from_id) >= 1,
    content: p.content, images, reply_to: p.reply_to, pinned: !!p.pinned,
    status: p.status, created_at: p.created_at, edited_at: p.edited_at,
    like_count: p.like_count || 0, liked: !!p.liked, mine: p.from_id === uid,
  };
}
const POST_SQL = `SELECT p.*, u.username, u.avatar,
  (SELECT COUNT(*) FROM gb_likes l WHERE l.post_id=p.id) AS like_count,
  EXISTS(SELECT 1 FROM gb_likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked
  FROM gb_posts p LEFT JOIN users u ON u.id=p.from_id`;

/* ---------- 设置 ---------- */
router.get('/:type/:id/settings', (req, res) => {
  const wall = parseWall(req, res); if (!wall) return;
  if (wall.type === 'user' && !db.prepare('SELECT id FROM users WHERE id=?').get(wall.id)) return res.status(404).json({ msg: '用户不存在' });
  if (wall.type === 'group' && !db.prepare('SELECT id FROM groups WHERE id=?').get(wall.id)) return res.status(404).json({ msg: '群不存在' });
  const s = getSettings(wall.type, wall.id);
  const c = caps(req, wall);
  res.json({ settings: { mode: s.mode, review: !!s.review, who: s.who, enabled: !!s.enabled }, caps: c, pin_quota: wall.type === 'group' ? null : pinQuotaFor(wall.type === 'user' ? wall.id : req.userId) });
});
router.put('/:type/:id/settings', (req, res) => {
  const wall = parseWall(req, res); if (!wall) return;
  const c = caps(req, wall);
  const can = wall.type === 'user' ? c.owner : wall.type === 'group' ? c.moderate : false;
  if (!can) return res.status(403).json({ msg: '没有这面墙的设置权限' });
  const b = req.body || {};
  const cur = getSettings(wall.type, wall.id);
  const mode = ['all', 'friends', 'closed'].includes(b.mode) ? b.mode : cur.mode;
  const who = ['all', 'admin'].includes(b.who) ? b.who : cur.who;
  const review = b.review === undefined ? cur.review : (b.review ? 1 : 0);
  const enabled = b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0);
  db.prepare(`INSERT INTO gb_settings (wall_type, wall_id, mode, review, who, enabled) VALUES (?,?,?,?,?,?)
    ON CONFLICT(wall_type, wall_id) DO UPDATE SET mode=excluded.mode, review=excluded.review, who=excluded.who, enabled=excluded.enabled`)
    .run(wall.type, wall.id, mode, review, who, enabled);
  res.json({ ok: true, settings: { mode, review: !!review, who, enabled: !!enabled } });
});

/* ---------- 列表（置顶在前；sort=hot 按点赞） ---------- */
router.get('/:type/:id/posts', (req, res) => {
  const wall = parseWall(req, res); if (!wall) return;
  const c = caps(req, wall);
  if (!c.view) return res.status(403).json({ msg: wall.type === 'group' ? '先加入这个群才能看群留言墙' : '无权查看' });
  const s = getSettings(wall.type, wall.id);
  const sort = req.query.sort === 'hot' ? 'p.pinned DESC, like_count DESC, p.id DESC' : 'p.pinned DESC, p.id DESC';
  const tops = db.prepare(`${POST_SQL} WHERE p.wall_type=? AND p.wall_id=? AND p.status='ok' AND p.reply_to IS NULL ORDER BY ${sort} LIMIT 100`)
    .all(req.userId, wall.type, wall.id);
  const ids = tops.map(p => p.id);
  let replies = [];
  if (ids.length) {
    replies = db.prepare(`${POST_SQL} WHERE p.reply_to IN (${ids.map(() => '?').join(',')}) AND p.status='ok' ORDER BY p.id ASC`)
      .all(req.userId, ...ids);
  }
  const byParent = {};
  replies.forEach(r => { (byParent[r.reply_to] = byParent[r.reply_to] || []).push(postOut(r, req.userId)); });
  res.json({
    settings: { mode: s.mode, review: !!s.review, who: s.who, enabled: !!s.enabled },
    caps: c,
    posts: tops.map(p => ({ ...postOut(p, req.userId), replies: byParent[p.id] || [] })),
  });
});

/* ---------- 待审列表 ---------- */
router.get('/:type/:id/pending', (req, res) => {
  const wall = parseWall(req, res); if (!wall) return;
  const c = caps(req, wall);
  if (!c.moderate) return res.status(403).json({ msg: '没有审核权限' });
  const rows = db.prepare(`${POST_SQL} WHERE p.wall_type=? AND p.wall_id=? AND p.status='pending' ORDER BY p.id ASC LIMIT 100`)
    .all(req.userId, wall.type, wall.id);
  res.json(rows.map(p => postOut(p, req.userId)));
});

/* ---------- 发留言 / 回复 ---------- */
router.post('/:type/:id/posts', (req, res) => {
  const wall = parseWall(req, res); if (!wall) return;
  if (!require('../utils/vip').canUse(req.userId, 'board')) return res.status(403).json({ msg: '你的留言功能已被管理员限制' });
  const c = caps(req, wall);
  if (!c.view) return res.status(403).json({ msg: '无权在这面墙留言' });
  const s = getSettings(wall.type, wall.id);
  if (!s.enabled) return res.status(403).json({ msg: '这面留言墙已关闭' });
  if (wall.type === 'user' && !c.owner) {
    if (s.mode === 'closed') return res.status(403).json({ msg: '对方已关闭留言墙' });
    if (s.mode === 'friends' && !areFriends(req.userId, wall.id)) return res.status(403).json({ msg: '对方设置了仅好友可留言' });
    const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(wall.id, req.userId);
    if (blocked) return res.status(403).json({ msg: '对方已将你拉黑，无法留言' });
  }
  if (wall.type === 'group') {
    if (!c.isMember) return res.status(403).json({ msg: '先加入这个群才能留言' });
    if (s.who === 'admin' && !c.moderate) return res.status(403).json({ msg: '群主设置了仅管理员可留言' });
  }
  const content = String(req.body.content || '').trim().slice(0, 500);
  const images = Array.isArray(req.body.images) ? req.body.images.filter(x => typeof x === 'string' && x.startsWith('/uploads/')).slice(0, 9) : [];
  if (!content && !images.length) return res.status(400).json({ msg: '留言内容不能为空' });
  if (content && require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  { const _hit = require('../utils/sec24').screenXss(content);
    if (_hit) { const _act = require('../utils/sec24').handleXssHit(req, 'guestbook', content, _hit); if (_act !== 'alert') return res.status(400).json({ msg: '内容包含危险代码，无法发布' }); } }
  let replyTo = null;
  if (req.body.replyTo) {
    const parent = db.prepare("SELECT id FROM gb_posts WHERE id=? AND wall_type=? AND wall_id=? AND status='ok' AND reply_to IS NULL").get(Number(req.body.replyTo), wall.type, wall.id);
    if (!parent) return res.status(400).json({ msg: '要回复的留言不存在' });
    replyTo = parent.id;
  }
  const needReview = !!s.review && !c.moderate && wall.type !== 'public';
  const info = db.prepare(`INSERT INTO gb_posts (wall_type, wall_id, from_id, content, images, reply_to, status, created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(wall.type, wall.id, req.userId, content, JSON.stringify(images), replyTo, needReview ? 'pending' : 'ok', Date.now());
  const p = db.prepare(`${POST_SQL} WHERE p.id=?`).get(req.userId, info.lastInsertRowid);
  res.json({ ok: true, pending: needReview, post: postOut(p, req.userId) });
});

/* ---------- 点赞 ---------- */
router.post('/posts/:pid/like', (req, res) => {
  const p = db.prepare("SELECT * FROM gb_posts WHERE id=? AND status='ok'").get(Number(req.params.pid));
  if (!p) return res.status(404).json({ msg: '留言不存在' });
  const has = db.prepare('SELECT 1 FROM gb_likes WHERE post_id=? AND user_id=?').get(p.id, req.userId);
  if (has) db.prepare('DELETE FROM gb_likes WHERE post_id=? AND user_id=?').run(p.id, req.userId);
  else db.prepare('INSERT INTO gb_likes (post_id, user_id) VALUES (?,?)').run(p.id, req.userId);
  const count = db.prepare('SELECT COUNT(*) c FROM gb_likes WHERE post_id=?').get(p.id).c;
  res.json({ ok: true, liked: !has, count });
});

/* ---------- 编辑（仅本人） ---------- */
router.patch('/posts/:pid', (req, res) => {
  const p = db.prepare('SELECT * FROM gb_posts WHERE id=?').get(Number(req.params.pid));
  if (!p) return res.status(404).json({ msg: '留言不存在' });
  if (p.from_id !== req.userId) return res.status(403).json({ msg: '只能编辑自己的留言' });
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ msg: '留言内容不能为空' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  db.prepare('UPDATE gb_posts SET content=?, edited_at=? WHERE id=?').run(content, Date.now(), p.id);
  res.json({ ok: true });
});

/* ---------- 删除（本人 / 墙管理者） ---------- */
router.delete('/posts/:pid', (req, res) => {
  const p = db.prepare('SELECT * FROM gb_posts WHERE id=?').get(Number(req.params.pid));
  if (!p) return require('../utils/sec24').denyResource(req, res, 'DELETE /wall/posts/:pid', req.params.pid);
  const wall = { type: p.wall_type, id: p.wall_id };
  const c = caps(req, wall);
  if (p.from_id !== req.userId && !c.moderate) return require('../utils/sec24').denyResource(req, res, 'DELETE /wall/posts/:pid', req.params.pid);
  db.prepare('DELETE FROM gb_likes WHERE post_id IN (SELECT id FROM gb_posts WHERE id=? OR reply_to=?)').run(p.id, p.id);
  db.prepare('DELETE FROM gb_posts WHERE id=? OR reply_to=?').run(p.id, p.id);
  res.json({ ok: true });
});

/* ---------- 置顶（管理者；个人/公共墙有名额，群墙不限） ---------- */
router.post('/posts/:pid/pin', (req, res) => {
  const p = db.prepare("SELECT * FROM gb_posts WHERE id=? AND status='ok' AND reply_to IS NULL").get(Number(req.params.pid));
  if (!p) return res.status(404).json({ msg: '留言不存在或回复不能置顶' });
  const wall = { type: p.wall_type, id: p.wall_id };
  const c = caps(req, wall);
  if (!c.moderate) return res.status(403).json({ msg: '没有置顶权限' });
  if (!p.pinned && wall.type !== 'group') {
    const quota = pinQuotaFor(wall.type === 'user' ? wall.id : req.userId);
    const n = db.prepare("SELECT COUNT(*) c FROM gb_posts WHERE wall_type=? AND wall_id=? AND pinned=1 AND status='ok'").get(wall.type, wall.id).c;
    if (n >= quota) return res.status(400).json({ msg: `置顶名额已满（当前上限 ${quota} 条，升级 SVIP 可解锁 3 条）` });
  }
  db.prepare('UPDATE gb_posts SET pinned=? WHERE id=?').run(p.pinned ? 0 : 1, p.id);
  res.json({ ok: true, pinned: !p.pinned });
});

/* ---------- 审核（通过=展示 / 驳回=删除） ---------- */
router.post('/posts/:pid/review', (req, res) => {
  const p = db.prepare("SELECT * FROM gb_posts WHERE id=? AND status='pending'").get(Number(req.params.pid));
  if (!p) return res.status(404).json({ msg: '待审留言不存在' });
  const c = caps(req, { type: p.wall_type, id: p.wall_id });
  if (!c.moderate) return res.status(403).json({ msg: '没有审核权限' });
  if (req.body && req.body.ok) db.prepare("UPDATE gb_posts SET status='ok' WHERE id=?").run(p.id);
  else db.prepare('DELETE FROM gb_posts WHERE id=?').run(p.id);
  res.json({ ok: true });
});

/* ---------- 举报（进站内举报表，后台处理） ---------- */
router.post('/posts/:pid/report', (req, res) => {
  const p = db.prepare('SELECT id FROM gb_posts WHERE id=?').get(Number(req.params.pid));
  if (!p) return res.status(404).json({ msg: '留言不存在' });
  db.prepare('INSERT INTO reports (reporter_id, target_type, target_id, reason, status, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, 'guestbook', p.id, String(req.body.reason || '留言墙举报').slice(0, 200), 'pending', Date.now());
  res.json({ ok: true });
});

module.exports = router;
