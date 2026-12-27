/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 本轮 50 功能后端：消息反应/定时动态/群精华/转让群主/公告确认/共同群/资料统计/提醒/反馈/收藏标签
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
/* 消息表情反应（Tapback：同一用户对同一消息只保留一个反应，再点同个取消、点别的替换） */
const TAPBACK = ['❤️', '👍', '👎', '😄', '‼️', '❓'];
function reactionAgg(mid, scope) {
  const rows = db.prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id=? AND scope=?').all(mid, scope);
  const out = [];
  rows.forEach(r => {
    let g = out.find(x => x.emoji === r.emoji);
    if (!g) { g = { emoji: r.emoji, count: 0, c: 0, users: [] }; out.push(g); }
    g.count++; g.c = g.count; g.users.push(r.user_id);
  });
  return out;
}
router.post('/reactions', (req, res) => {
  const mid = Number(req.body.messageId), scope = req.body.scope === 'group' ? 'group' : 'private';
  const emoji = String(req.body.emoji || '❤️').slice(0, 8);
  if (!mid) return res.status(400).json({ msg: '参数错误' });
  // 可见性校验：私聊须是当事人、群聊须是成员，否则不许对看不见的消息贴反应
  let msg = null;
  if (scope === 'group') {
    msg = db.prepare('SELECT * FROM messages_group WHERE id=?').get(mid);
    if (!msg) return res.status(404).json({ msg: '消息不存在' });
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(msg.group_id, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内' });
  } else {
    msg = db.prepare('SELECT * FROM messages WHERE id=?').get(mid);
    if (!msg) return res.status(404).json({ msg: '消息不存在' });
    if (msg.from_id !== req.userId && msg.to_id !== req.userId) return res.status(403).json({ msg: '无权操作这条消息' });
  }
  const mine = db.prepare('SELECT emoji FROM message_reactions WHERE message_id=? AND scope=? AND user_id=?').get(mid, scope, req.userId);
  if (mine && mine.emoji === emoji) db.prepare('DELETE FROM message_reactions WHERE message_id=? AND scope=? AND user_id=?').run(mid, scope, req.userId);
  else if (mine) db.prepare('UPDATE message_reactions SET emoji=? WHERE message_id=? AND scope=? AND user_id=?').run(emoji, mid, scope, req.userId);
  else db.prepare('INSERT INTO message_reactions(message_id, scope, user_id, emoji) VALUES (?,?,?,?)').run(mid, scope, req.userId, emoji);
  const reactions = reactionAgg(mid, scope);
  // 实时同步给会话双方/群成员（贴纸变化不再等刷新）
  try {
    const io = require('../utils/io').getIo();
    if (io) {
      const evt = { kind: scope, id: mid, reactions };
      if (scope === 'group') io.to('group:' + msg.group_id).emit('msg:reaction', { ...evt, groupId: msg.group_id });
      else { io.to('room:user:' + msg.from_id).emit('msg:reaction', evt); io.to('room:user:' + msg.to_id).emit('msg:reaction', evt); }
    }
  } catch {}
  res.json({ ok: true, reactions });
});
router.get('/reactions/:scope/:mid', (req, res) => {
  const rows = db.prepare('SELECT emoji, COUNT(*) c FROM message_reactions WHERE message_id=? AND scope=? GROUP BY emoji').all(req.params.mid, req.params.scope);
  res.json(rows);
});
/* 定时发布动态 */
router.post('/moments/schedule', (req, res) => {
  const at = Number(req.body.publishAt || 0);
  if (!at || at < Date.now()) return res.status(400).json({ msg: '请选择未来的发布时间' });
  const info = db.prepare('INSERT INTO scheduled_moments(user_id, content, title, tags, visibility, publish_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, String(req.body.content || '').slice(0, 2000), String(req.body.title || '').slice(0, 60),
      JSON.stringify(Array.isArray(req.body.tags) ? req.body.tags.slice(0, 6) : []), req.body.visibility || 'public', at);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/moments/scheduled', (req, res) => {
  res.json(db.prepare('SELECT * FROM scheduled_moments WHERE user_id=? AND done=0 ORDER BY publish_at').all(req.userId));
});
router.delete('/moments/scheduled/:id', (req, res) => {
  db.prepare('DELETE FROM scheduled_moments WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});
/* 群精华消息 */
router.post('/groups/:gid/pin-message', (req, res) => {
  const m = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m || (m.role !== 'owner' && m.role !== 'admin')) return res.status(403).json({ msg: '只有群主/管理员能设精华' });
  db.prepare('INSERT INTO group_pins(group_id, message_id, by_id, created_at) VALUES (?,?,?,?)').run(req.params.gid, Number(req.body.messageId), req.userId, Date.now());
  res.json({ ok: true });
});
router.get('/groups/:gid/pins', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const rows = db.prepare(`SELECT p.id, p.message_id, m.content, m.type, m.created_at, u.username FROM group_pins p
    JOIN messages_group m ON m.id=p.message_id LEFT JOIN users u ON u.id=m.from_id WHERE p.group_id=? ORDER BY p.id DESC LIMIT 50`).all(req.params.gid);
  res.json(rows);
});
/* 转让群主 */
router.post('/groups/:gid/transfer', (req, res) => {
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.gid);
  if (!g || g.owner_id !== req.userId) return res.status(403).json({ msg: '只有群主能转让' });
  const to = Number(req.body.to);
  const mem = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(g.id, to);
  if (!mem) return res.status(400).json({ msg: '对方不在群里' });
  db.prepare("UPDATE group_members SET role='member' WHERE group_id=? AND user_id=?").run(g.id, req.userId);
  db.prepare("UPDATE group_members SET role='owner' WHERE group_id=? AND user_id=?").run(g.id, to);
  db.prepare('UPDATE groups SET owner_id=? WHERE id=?').run(to, g.id);
  res.json({ ok: true });
});
/* 群公告已读确认 */
router.post('/groups/:gid/ann-ack', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const g = db.prepare('SELECT announcement FROM groups WHERE id=?').get(req.params.gid);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  const hash = Buffer.from(g.announcement || '').toString('base64').slice(0, 40);
  db.prepare('INSERT OR IGNORE INTO group_ann_acks(group_id, user_id, ann_hash) VALUES (?,?,?)').run(g.id, req.userId, hash);
  const total = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(g.id).c;
  const acked = db.prepare('SELECT COUNT(*) c FROM group_ann_acks WHERE group_id=? AND ann_hash=?').get(g.id, hash).c;
  res.json({ ok: true, acked, total });
});
/* 群相册：群里的图片消息 */
router.get('/groups/:gid/album', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const rows = db.prepare(`SELECT m.id, m.content, m.created_at, u.username FROM messages_group m LEFT JOIN users u ON u.id=m.from_id
    WHERE m.group_id=? AND m.type='image' AND m.recalled=0 ORDER BY m.id DESC LIMIT 60`).all(req.params.gid);
  res.json(rows);
});
/* 共同群聊 + 资料统计 */
router.get('/users/:uid/common-groups', (req, res) => {
  const rows = db.prepare(`SELECT g.id, g.name, g.avatar FROM groups g
    JOIN group_members a ON a.group_id=g.id AND a.user_id=?
    JOIN group_members b ON b.group_id=g.id AND b.user_id=?`).all(req.userId, Number(req.params.uid));
  res.json(rows);
});
router.get('/users/:uid/stats', (req, res) => {
  const uid = Number(req.params.uid);
  const posts = db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=?').get(uid).c;
  const likes = db.prepare('SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=?').get(uid).c;
  const followers = db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(uid).c;
  const following = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(uid).c;
  res.json({ posts, likes, followers, following });
});
/* 个人提醒 */
router.get('/reminders', (req, res) => res.json(db.prepare('SELECT * FROM reminders WHERE user_id=? ORDER BY at').all(req.userId)));
router.post('/reminders', (req, res) => {
  const at = Number(req.body.at || 0);
  if (!String(req.body.title || '').trim() || !at) return res.status(400).json({ msg: '标题和时间必填' });
  const info = db.prepare('INSERT INTO reminders(user_id, title, at, created_at) VALUES (?,?,?,?)').run(req.userId, String(req.body.title).slice(0, 100), at, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/reminders/:id/done', (req, res) => {
  db.prepare('UPDATE reminders SET done=1 WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});
router.delete('/reminders/:id', (req, res) => {
  db.prepare('DELETE FROM reminders WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});
/* 意见反馈中心：分类 + 图/视频附件 + 状态流（submitted/processing/replied/resolved） */
try {
  const cols = db.prepare('PRAGMA table_info(feedbacks)').all().map(c => c.name);
  const addCol = (name, def) => { if (!cols.includes(name)) db.exec(`ALTER TABLE feedbacks ADD COLUMN ${name} ${def}`); };
  addCol('category', "TEXT DEFAULT 'other'");
  addCol('media', "TEXT DEFAULT '[]'");
  addCol('reply', "TEXT DEFAULT ''");
  addCol('replied_at', 'INTEGER DEFAULT 0');
  addCol('title', "TEXT DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS feedback_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT, feedback_id INTEGER NOT NULL,
    author TEXT DEFAULT 'official', user_id INTEGER DEFAULT 0,
    content TEXT DEFAULT '', created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fb_replies ON feedback_replies(feedback_id, id);`);
  // 历史单条 reply 迁移进回复历史（只迁一次：该反馈尚无历史行时）
  try {
    const olds = db.prepare("SELECT id, reply, replied_at FROM feedbacks WHERE reply != ''").all();
    for (const o of olds) {
      const has = db.prepare('SELECT id FROM feedback_replies WHERE feedback_id=?').get(o.id);
      if (!has) db.prepare("INSERT INTO feedback_replies(feedback_id, author, user_id, content, created_at) VALUES (?, 'official', 0, ?, ?)").run(o.id, o.reply, o.replied_at || Date.now());
    }
  } catch {}
  db.prepare("UPDATE feedbacks SET status='submitted' WHERE status='open'").run();
  db.prepare("UPDATE feedbacks SET status='resolved' WHERE status='closed'").run();
} catch {}
const FB_STATUS = { submitted: '已提交', processing: '处理中', replied: '已回复', resolved: '已解决' };
function fbReplies(fid) {
  try { return db.prepare('SELECT id, author, user_id, content, created_at FROM feedback_replies WHERE feedback_id=? ORDER BY id ASC').all(fid); } catch { return []; }
}
function fbRow(f, withReplies) {
  let media = []; try { media = JSON.parse(f.media || '[]'); } catch {}
  const out = { id: f.id, user_id: f.user_id, category: f.category || 'other', title: f.title || '', content: f.content, media, status: FB_STATUS[f.status] ? f.status : 'submitted', status_label: FB_STATUS[f.status] || '已提交', reply: f.reply || '', replied_at: f.replied_at || 0, created_at: f.created_at };
  if (withReplies) out.replies = fbReplies(f.id);
  return out;
}
router.post('/feedback', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'feedback')) return res.status(403).json({ msg: '你的反馈功能已被管理员限制' });
  const content = String(req.body.content || '').trim().slice(0, 1000);
  if (!content) return res.status(400).json({ msg: '反馈内容不能为空' });
  const category = ['bug', 'suggestion', 'other'].includes(req.body.category) ? req.body.category : 'other';
  const media = (Array.isArray(req.body.media) ? req.body.media : []).map(m => ({ type: m && m.type === 'video' ? 'video' : 'image', url: String((m && m.url) || '').slice(0, 300) })).filter(m => m.url).slice(0, 6);
  const title = String(req.body.title || '').trim().slice(0, 60);
  const info = db.prepare("INSERT INTO feedbacks(user_id, content, status, category, media, title, created_at) VALUES (?,?,'submitted',?,?,?,?)").run(req.userId, content, category, JSON.stringify(media), title, Date.now());
  // (v1.4.0) 反馈自动建工单（工单客服与反馈中心双写一致）
  let ticketId = 0;
  try { ticketId = require('./ops2').createTicketFromFeedback(Number(info.lastInsertRowid)); } catch {}
  res.json({ ok: true, id: Number(info.lastInsertRowid), ticketId, priority: require('../utils/vip').vipLevel(req.userId) > 0 });
});
router.get('/feedback/mine', (req, res) => {
  const rows = db.prepare('SELECT * FROM feedbacks WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId);
  res.json({ list: rows.map(f => fbRow(f, false)) });
});
/* 反馈详情（本人）：原文 + 素材 + 官方回复 + 多轮回复历史 */
router.get('/feedback/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM feedbacks WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!f) return res.status(404).json({ msg: '反馈不存在' });
  res.json({ feedback: fbRow(f, true) });
});
/* 用户追问：追加一条 user 回复；已解决的追问后回到处理中，与后台同一条记录 */
router.post('/feedback/:id/followup', (req, res) => {
  const f = db.prepare('SELECT * FROM feedbacks WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!f) return res.status(404).json({ msg: '反馈不存在' });
  const content = String(req.body.content || '').trim().slice(0, 1000);
  if (!content) return res.status(400).json({ msg: '追问内容不能为空' });
  const media = (Array.isArray(req.body.media) ? req.body.media : []).map(m => ({ type: m && m.type === 'video' ? 'video' : 'image', url: String((m && m.url) || '').slice(0, 300) })).filter(m => m.url).slice(0, 6);
  const text = media.length ? content + '\n[附件 ' + media.map(m => m.url).join(' ') + ']' : content;
  db.prepare("INSERT INTO feedback_replies(feedback_id, author, user_id, content, created_at) VALUES (?, 'user', ?, ?, ?)").run(f.id, req.userId, text, Date.now());
  if (f.status === 'resolved' || f.status === 'replied') db.prepare("UPDATE feedbacks SET status='processing' WHERE id=?").run(f.id);
  const fresh = db.prepare('SELECT * FROM feedbacks WHERE id=?').get(f.id);
  res.json({ ok: true, feedback: fbRow(fresh, true) });
});
/* 评论权限设置 */
router.put('/privacy/comment-mode', (req, res) => {
  const mode = ['all', 'friends', 'none'].includes(req.body.mode) ? req.body.mode : 'all';
  db.prepare('UPDATE users SET comment_mode=? WHERE id=?').run(mode, req.userId);
  res.json({ ok: true, mode });
});
module.exports = router;
module.exports.fbRow = fbRow; module.exports.fbReplies = fbReplies; module.exports.FB_STATUS = FB_STATUS;
