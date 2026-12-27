/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 新功能 +10（第二批）：动态访客/群投票催票/账号安全分/群活跃榜/群文件库/补签卡/消息收藏/会话置顶/生日祝福/红包寄语
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
db.exec(`CREATE TABLE IF NOT EXISTS moment_views (
  moment_id INTEGER NOT NULL, viewer_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(moment_id, viewer_id)
);
CREATE TABLE IF NOT EXISTS msg_favs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, msg_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(user_id, kind, msg_id)
);
CREATE TABLE IF NOT EXISTS conv_pins (
  user_id INTEGER NOT NULL, conv_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, conv_key)
);`);
const now = () => Date.now();
const alert = (uid, text) => { try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, now()); } catch {} };
// 1 动态访客：记录浏览 + 查看谁看过我的动态
router.post('/moments/:id/view', (req, res) => {
  const m = db.prepare('SELECT user_id FROM moments WHERE id=?').get(req.params.id);
  if (!m) return res.status(404).json({ msg: '动态不存在' });
  if (m.user_id !== req.userId) db.prepare('INSERT OR REPLACE INTO moment_views(moment_id, viewer_id, created_at) VALUES (?,?,?)').run(req.params.id, req.userId, now());
  const c = db.prepare('SELECT COUNT(*) c FROM moment_views WHERE moment_id=?').get(req.params.id).c;
  res.json({ ok: true, views: c });
});
router.post('/moments/views', (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids) ? [...new Set(req.body.ids.map(Number).filter(x => Number.isInteger(x) && x > 0))].slice(0, 50) : [];
  let recorded = 0;
  const ins = db.prepare('INSERT OR REPLACE INTO moment_views(moment_id, viewer_id, created_at) VALUES (?,?,?)');
  ids.forEach(id => { const m = db.prepare('SELECT user_id FROM moments WHERE id=?').get(id); if (m && m.user_id !== req.userId) { ins.run(id, req.userId, now()); recorded++; } });
  res.json({ ok: true, recorded });
});
router.get('/moments/my-viewers', (req, res) => {
  res.json(db.prepare(`SELECT v.moment_id, v.created_at, u.id, u.username, u.avatar FROM moment_views v
    JOIN moments m ON m.id=v.moment_id JOIN users u ON u.id=v.viewer_id
    WHERE m.user_id=? ORDER BY v.created_at DESC LIMIT 50`).all(req.userId));
});
// 2 群投票催票
router.post('/groups/:gid/polls/:pid/remind', (req, res) => {
  const poll = db.prepare('SELECT * FROM polls WHERE id=? AND group_id=?').get(req.params.pid, req.params.gid);
  if (!poll) return res.status(404).json({ msg: '投票不存在' });
  const voted = new Set(db.prepare('SELECT user_id FROM poll_votes WHERE poll_id=?').all(poll.id).map(v => v.user_id));
  const members = db.prepare('SELECT user_id FROM group_members WHERE group_id=?').all(req.params.gid);
  let n = 0;
  members.forEach(m => { if (!voted.has(m.user_id) && m.user_id !== req.userId) { alert(m.user_id, `🗳 群投票催票：「${poll.question}」还没投，快去群里投一票`); n++; } });
  res.json({ ok: true, reminded: n });
});
// 3 账号安全分
router.get('/security-score', (req, res) => {
  const u = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  const meRow = db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  let score = 40; const tips = [];
  if (u && u.pay_password) score += 20; else tips.push('设置钱包支付密码 +20');
  if (meRow.signature) score += 10; else tips.push('完善个性签名 +10');
  if (meRow.avatar && !String(meRow.avatar).startsWith('emoji:')) score += 10; else tips.push('上传真实头像 +10');
  if ((meRow.credit_score || 500) >= 500) score += 10; else tips.push('保持信誉分 500 以上 +10');
  if ((meRow.risk_score || 0) === 0) score += 10; else tips.push('消除风险行为记录 +10');
  res.json({ score: Math.min(100, score), tips });
});
// 4 群活跃榜
router.get('/groups/:gid/active-rank', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不是群成员' });
  res.json(db.prepare(`SELECT u.id, u.username, u.avatar, COUNT(*) msgs FROM messages_group g
    JOIN users u ON u.id=g.from_id WHERE g.group_id=? GROUP BY g.from_id ORDER BY msgs DESC LIMIT 10`).all(req.params.gid));
});
// 5 群文件库
router.get('/groups/:gid/files', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不是群成员' });
  res.json(db.prepare(`SELECT id, type, content, file_name, created_at, from_id FROM messages_group
    WHERE group_id=? AND type IN ('image','video','file','audio') AND recalled=0 ORDER BY id DESC LIMIT 100`).all(req.params.gid));
});
// 6 补签卡：花 30 成长值补签昨天
router.post('/checkin/makeup', (req, res) => {
  const growth = require('../utils/growth');
  const y = new Date(now() - 86400000);
  // 必须与 checkin.js 的本地日期口径一致：用 toISOString()（UTC）在东八区凌晨会算错昨天、补错天甚至撞唯一约束
  const dayStr = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
  const exist = db.prepare('SELECT id FROM checkins WHERE user_id=? AND checkin_date=?').get(req.userId, dayStr);
  if (exist) return res.status(400).json({ msg: '昨天已经签过到了' });
  const u = db.prepare('SELECT growth_value FROM users WHERE id=?').get(req.userId);
  if (!u || (u.growth_value || 0) < 30) return res.status(400).json({ msg: '成长值不足 30，补签需要 30 成长值' });
  growth.addGrowth(req.userId, -30);
  db.prepare('INSERT INTO checkins(user_id, checkin_date, created_at) VALUES (?,?,?)').run(req.userId, dayStr, now());
  res.json({ ok: true, day: dayStr });
});
// 7 消息收藏
router.post('/msg-fav', (req, res) => {
  const kind = req.body.kind === 'group' ? 'group' : 'private';
  db.prepare('INSERT OR IGNORE INTO msg_favs(user_id, kind, msg_id, created_at) VALUES (?,?,?,?)').run(req.userId, kind, Number(req.body.msgId), now());
  res.json({ ok: true });
});
router.get('/msg-favs', (req, res) => {
  res.json(db.prepare(`SELECT f.id, f.kind, f.msg_id, m.content, m.type, m.created_at FROM msg_favs f
    LEFT JOIN messages m ON f.kind='private' AND m.id=f.msg_id WHERE f.user_id=? ORDER BY f.id DESC LIMIT 100`).all(req.userId));
});
// 8 会话置顶（云同步）
router.post('/conv-pin', (req, res) => {
  const key = String(req.body.key || '').slice(0, 60);
  if (!key) return res.status(400).json({ msg: '缺少会话标识' });
  if (req.body.on === false) db.prepare('DELETE FROM conv_pins WHERE user_id=? AND conv_key=?').run(req.userId, key);
  else db.prepare('INSERT OR IGNORE INTO conv_pins(user_id, conv_key, created_at) VALUES (?,?,?)').run(req.userId, key, now());
  res.json({ ok: true });
});
router.get('/conv-pins', (req, res) => res.json(db.prepare('SELECT conv_key FROM conv_pins WHERE user_id=?').all(req.userId).map(r => r.conv_key)));
// 9 生日祝福一键发送
router.post('/birthday-wish/:uid', (req, res) => {
  const to = Number(req.params.uid);
  const f = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, to);
  if (!f) return res.status(400).json({ msg: '对方不是你的好友' });
  const meRow = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  const content = `🎂 生日快乐！${meRow.username} 祝你新的一岁平安喜乐，万事顺意～`;
  const info = db.prepare(`INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?, 'text', ?, ?)`).run(req.userId, to, content, now());
  try { require('../utils/io').getIo().to('room:user:' + to).emit('private:new', { id: Number(info.lastInsertRowid), from_id: req.userId, to_id: to, type: 'text', content, created_at: now(), from_name: meRow.username }); } catch {}
  res.json({ ok: true });
});
// 10 红包寄语模板
router.get('/redpacket/covers', (req, res) => {
  res.json(['恭喜发财，大吉大利', '生日快乐，岁岁平安', '新婚快乐，百年好合', '学业进步，金榜题名', '工作顺利，步步高升', '身体健康，福寿安康', '好运连连，心想事成', '友谊长存，常来常往']);
});
module.exports = router;
