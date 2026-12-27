/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 本轮功能：群公告/禁言/入群审核/接龙 + 表情漫游 + 私聊文件柜 + 全部已读
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
function isGroupStaff(gid, uid) {
  const m = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
  return m && (m.role === 'owner' || m.role === 'admin');
}
/* 群公告 */
router.post('/groups/:gid/announcement', (req, res) => {
  if (!isGroupStaff(req.params.gid, req.userId)) return res.status(403).json({ msg: '只有群主/管理员能改群公告' });
  db.prepare('UPDATE groups SET announcement=? WHERE id=?').run(String(req.body.text || '').slice(0, 500), req.params.gid);
  res.json({ ok: true });
});
/* 群成员禁言（群主/管理员） */
router.post('/groups/:gid/mute', (req, res) => {
  if (!isGroupStaff(req.params.gid, req.userId)) return res.status(403).json({ msg: '只有群主/管理员能禁言' });
  const uid = Number(req.body.userId); const mins = Math.min(10080, Math.max(1, Number(req.body.minutes || 10)));
  db.prepare('INSERT INTO group_mutes(group_id, user_id, until) VALUES (?,?,?) ON CONFLICT(group_id, user_id) DO UPDATE SET until=excluded.until')
    .run(req.params.gid, uid, Date.now() + mins * 60000);
  res.json({ ok: true, minutes: mins });
});
router.post('/groups/:gid/unmute', (req, res) => {
  if (!isGroupStaff(req.params.gid, req.userId)) return res.status(403).json({ msg: '无权操作' });
  db.prepare('DELETE FROM group_mutes WHERE group_id=? AND user_id=?').run(req.params.gid, Number(req.body.userId));
  res.json({ ok: true });
});
/* 入群审核开关（审批走 groups.js 已有的 group_requests 流程） */
router.post('/groups/:gid/join-approval', (req, res) => {
  if (!isGroupStaff(req.params.gid, req.userId)) return res.status(403).json({ msg: '无权操作' });
  db.prepare('UPDATE groups SET join_mode=? WHERE id=?').run(req.body.on ? 'approve' : 'open', req.params.gid);
  res.json({ ok: true });
});
/* 群接龙（发起/查看/参与都须群成员，旧版非成员可跨群发起、窥看、接龙） */
const isChainMember = (gid, uid) => !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
router.post('/groups/:gid/chains', (req, res) => {
  if (!isChainMember(req.params.gid, req.userId)) return res.status(403).json({ msg: '不在群内' });
  const title = String(req.body.title || '').trim().slice(0, 60);
  if (!title) return res.status(400).json({ msg: '接龙标题不能为空' });
  const info = db.prepare('INSERT INTO chains(group_id, creator_id, title, created_at) VALUES (?,?,?,?)').run(req.params.gid, req.userId, title, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/groups/:gid/chains', (req, res) => {
  if (!isChainMember(req.params.gid, req.userId)) return res.status(403).json({ msg: '不在群内' });
  const rows = db.prepare('SELECT * FROM chains WHERE group_id=? ORDER BY id DESC LIMIT 10').all(req.params.gid);
  res.json(rows.map(c => ({ ...c, items: db.prepare(`SELECT ci.*, u.username FROM chain_items ci LEFT JOIN users u ON u.id=ci.user_id WHERE ci.chain_id=? ORDER BY ci.id`).all(c.id) })));
});
router.post('/chains/:cid/join', (req, res) => {
  const chain = db.prepare('SELECT group_id FROM chains WHERE id=?').get(req.params.cid);
  if (!chain) return res.status(404).json({ msg: '接龙不存在' });
  if (!isChainMember(chain.group_id, req.userId)) return res.status(403).json({ msg: '不在群内' });
  db.prepare('INSERT OR IGNORE INTO chain_items(chain_id, user_id, content, created_at) VALUES (?,?,?,?)')
    .run(req.params.cid, req.userId, String(req.body.content || '').slice(0, 60), Date.now());
  res.json({ ok: true });
});
/* 表情漫游（VIP：自定义表情/最近表情云端同步） */
router.get('/roam/:key', (req, res) => {
  const row = db.prepare('SELECT rvalue FROM roam_data WHERE user_id=? AND rkey=?').get(req.userId, String(req.params.key).slice(0, 40));
  res.json({ value: row ? row.rvalue : '' });
});
router.put('/roam/:key', (req, res) => {
  if (!require('../utils/vip').vipLevel(req.userId)) return res.status(403).json({ msg: '表情漫游是 VIP 功能', locked: 'vip' });
  db.prepare('INSERT INTO roam_data(user_id, rkey, rvalue) VALUES (?,?,?) ON CONFLICT(user_id, rkey) DO UPDATE SET rvalue=excluded.rvalue')
    .run(req.userId, String(req.params.key).slice(0, 40), String(req.body.value || '').slice(0, 20000));
  res.json({ ok: true });
});
/* 私聊文件柜：某会话里的图片/视频/文件 */
router.get('/conversations/:uid/files', (req, res) => {
  const rows = db.prepare(`SELECT id, type, content, created_at FROM messages
    WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND type IN ('image','video','file') AND recalled=0
    ORDER BY id DESC LIMIT 100`).all(req.userId, req.params.uid, req.params.uid, req.userId);
  res.json(rows);
});
/* 全部标已读 */
router.post('/conversations/read-all', (req, res) => {
  /* (v1.16.4·C) 会话未读按 messages.is_read 计，旧版只写 private_reads 位点、
     红点根本清不掉（含已注销会话）；两处一起清。 */
  db.prepare('UPDATE messages SET is_read=1 WHERE to_id=? AND is_read=0').run(req.userId);
  db.prepare(`INSERT INTO private_reads(user_id, peer_id, last_read_id)
    SELECT ?, from_id, MAX(id) FROM messages WHERE to_id=? GROUP BY from_id
    ON CONFLICT(user_id, peer_id) DO UPDATE SET last_read_id=excluded.last_read_id`).run(req.userId, req.userId);
  res.json({ ok: true });
});
module.exports = router;
