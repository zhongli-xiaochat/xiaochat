/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { capError } = require('../utils/groupcap');
const { welcomeJoin } = require('../utils/groupwelcome');
const router = express.Router();
// 被踢/退群/解散后立即把 socket 移出群房间，防不断线持续收群消息
function leaveGroupSockets(gid, uid) {
  try {
    const io = require('../utils/io').getIo(); if (!io) return;
    if (uid == null) { io.in('group:' + gid).socketsLeave('group:' + gid); return; }
    io.in('group:' + gid).fetchSockets().then(socks => socks.forEach(s => { if (Number(s.uid) === Number(uid)) s.leave('group:' + gid); })).catch(() => {});
  } catch {}
}
router.use(auth);
/* v1.23.26 群邀请（邀请好友同意后入群）+ 扫码验证消息通知群主 */
db.exec(`CREATE TABLE IF NOT EXISTS group_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER, from_id INTEGER, to_id INTEGER,
  message TEXT DEFAULT '', status TEXT DEFAULT 'pending', created_at INTEGER,
  UNIQUE(group_id,to_id,status))`);
function notifyUser(uid,event,payload){try{const io=require('../utils/io').getIo();if(!io)return;const {onlineMap}=require('../utils/online');for(const [u,sid] of onlineMap.entries())if(Number(u)===Number(uid))io.to(sid).emit(event,payload);}catch{}}
function joinRoomSockets(gid,uid){try{const io=require('../utils/io').getIo();if(!io)return;io.fetchSockets().then(ss=>ss.forEach(x=>{if(Number(x.uid)===Number(uid))x.join('group:'+gid);})).catch(()=>{});}catch{}}

function myRole(groupId, uid) {
  const m = db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid);
  return m || null;
}

// 创建群
router.post('/', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'create_group')) return res.status(403).json({ msg: '你的建群功能已被管理员限制' });
  const name = String(req.body.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ msg: '群名必填' });
  if (!require('../utils/avatar-url').isSafeAvatarUrl(req.body.avatar || '')) return res.status(400).json({ msg: '群头像链接不合法' });
  // 建群上限按会员等级：普通 5 / VIP 20 / SVIP 不限
  const { vipLevel } = require('../utils/vip');
  const gcap = [5, 20, Infinity][vipLevel(req.userId)] ?? 5;
  const gcnt = db.prepare('SELECT COUNT(*) c FROM groups WHERE owner_id=?').get(req.userId).c;
  if (gcnt >= gcap) return res.status(400).json({ msg: `建群已达上限（${gcap} 个），开通 ${vipLevel(req.userId) === 0 ? 'VIP 提升到 20' : 'SVIP 不限量'}` });
  const info = db.prepare('INSERT INTO groups (name, avatar, announcement, owner_id, join_mode, created_at) VALUES (?,?,?,?,?,?)')
    .run(name, req.body.avatar || '', '', req.userId, req.body.joinMode === 'open' ? 'open' : 'approve', Date.now());
  const gid = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)')
    .run(gid, req.userId, 'owner', Date.now());
  // 邀请的好友直接入群
  const members = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
  for (const mid of members) {
    const isFriend = db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(req.userId, Number(mid), Number(mid), req.userId);
    if (isFriend) {
      db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)')
        .run(gid, Number(mid), 'member', Date.now());
    }
  }
  const member_count = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(gid).c;
  for (const mid of members) { joinRoomSockets(gid, Number(mid)); notifyUser(Number(mid), 'group:added', { groupId: gid, name }); }
  res.json({ ok: true, member_count, group: { ...db.prepare('SELECT * FROM groups WHERE id=?').get(gid), member_count } });
});

// 搜索群（按群号/群名）
router.get('/search', (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  if (!kw) return res.json([]);
  const list = db.prepare(`
    SELECT g.*, (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count
    FROM groups g WHERE CAST(g.id AS TEXT) = ? OR g.name LIKE ? ESCAPE '\\' LIMIT 30
  `).all(kw, '%' + kw.replace(/[\\%_]/g, '\\$&') + '%');
  // (R4) 拼音通道：纯字母关键词时按群名全拼/首字母补搜
  if (list.length < 10) {
    const py = require('../utils/pinyin');
    if (py.isPinyinQuery(kw)) {
      const seen = new Set(list.map(g => g.id));
      const cand = db.prepare('SELECT * FROM groups LIMIT 800').all();
      const scored = [];
      for (const g of cand) {
        if (seen.has(g.id)) continue;
        const k = py.nameKeys(g.name);
        if (g.py_full !== k.full) { try { db.prepare('UPDATE groups SET py_full=?, py_init=? WHERE id=?').run(k.full, k.init, g.id); } catch {} }
        const sc = py.matchScore(k, kw.toLowerCase());
        if (sc) scored.push({ g, sc });
      }
      scored.sort((a, b) => b.sc - a.sc);
      list.push(...scored.slice(0, 10 - list.length).map(x => ({ ...x.g, member_count: db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(x.g.id).c })));
    }
  }
  res.json(list);
});

// 我的群列表
router.get('/mine', (req, res) => {
  const list = db.prepare(`
    SELECT g.*, gm.role AS my_role, (SELECT COUNT(*) FROM group_members x WHERE x.group_id=g.id) AS member_count
    FROM groups g JOIN group_members gm ON gm.group_id=g.id
    WHERE gm.user_id=? ORDER BY g.id DESC
  `).all(req.userId);
  res.json(list);
});

// 申请入群 / 直接入群（open 模式）
router.post('/:id/join', (req, res) => {
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  if (myRole(g.id, req.userId)) return res.status(400).json({ msg: '你已在群内' });
  if (g.join_mode === 'open') {
    const capErr = capError(g);
    if (capErr) return res.status(400).json({ msg: capErr });
    db.prepare('INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)')
      .run(g.id, req.userId, 'member', Date.now());
    welcomeJoin(g.id, req.userId);
    return res.json({ ok: true, joined: true });
  }
  const pending = db.prepare("SELECT id FROM group_requests WHERE group_id=? AND user_id=? AND status='pending'").get(g.id, req.userId);
  if (pending) return res.status(400).json({ msg: '已提交申请，等待审批' });
  db.prepare('INSERT INTO group_requests (group_id, user_id, message, status, created_at) VALUES (?,?,?,?,?)')
    .run(g.id, req.userId, String(req.body.message || '').slice(0, 100), 'pending', Date.now());
  const admins = db.prepare("SELECT user_id FROM group_members WHERE group_id=? AND role IN ('owner','admin')").all(g.id);
  admins.forEach(a => notifyUser(a.user_id, 'group:join-request', { groupId: g.id, groupName: g.name, fromId: req.userId, message: String(req.body.message || '').slice(0, 100) }));
  res.json({ ok: true, joined: false, requested: true, msg: '验证消息已发送给群主，等待同意' });
});

// 入群申请列表（群主/管理员）
router.get('/:id/requests', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const list = db.prepare(`
    SELECT r.*, u.account, u.username, u.avatar FROM group_requests r
    LEFT JOIN users u ON u.id=r.user_id
    WHERE r.group_id=? AND r.status='pending' ORDER BY r.created_at
  `).all(req.params.id);
  res.json(list);
});
router.post('/:id/requests/:rid/handle', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const row = db.prepare("SELECT * FROM group_requests WHERE id=? AND group_id=? AND status='pending'").get(req.params.rid, req.params.id);
  if (!row) return res.status(404).json({ msg: '申请不存在' });
  if (req.body.action === 'accept') {
    const gRow = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
    const capErr = gRow ? capError(gRow) : '群不存在';
    if (capErr) return res.status(400).json({ msg: capErr });
    db.prepare("UPDATE group_requests SET status='accepted' WHERE id=?").run(row.id);
    const ins = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)')
      .run(req.params.id, row.user_id, 'member', Date.now());
    if (ins.changes) welcomeJoin(Number(req.params.id), row.user_id);
  } else {
    db.prepare("UPDATE group_requests SET status='rejected' WHERE id=?").run(row.id);
  }
  res.json({ ok: true });
});

/* v1.23.26 邀请好友进群：对方同意后才入群 */
router.post('/:id/invite', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me) return res.status(403).json({ msg: '你不在群内' });
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
  const ids = [...new Set((Array.isArray(req.body.userIds) ? req.body.userIds : [req.body.userId]).map(Number).filter(x => x && x !== req.userId))].slice(0, 50);
  if (!ids.length) return res.status(400).json({ msg: '请选择要邀请的好友' });
  let sent = 0;
  for (const uid of ids) {
    const isFriend = db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(req.userId, uid, uid, req.userId);
    if (!isFriend || myRole(g.id, uid)) continue;
    db.prepare("DELETE FROM group_invites WHERE group_id=? AND to_id=? AND status!='pending'").run(g.id, uid);
    const r = db.prepare("INSERT OR IGNORE INTO group_invites(group_id,from_id,to_id,message,status,created_at) VALUES (?,?,?,?,'pending',?)")
      .run(g.id, req.userId, uid, String(req.body.message || '').slice(0, 100), Date.now());
    if (r.changes) { sent++; notifyUser(uid, 'group:invite', { groupId: g.id, groupName: g.name, fromId: req.userId }); }
  }
  res.json({ ok: true, sent });
});
router.get('/invites/mine', (req, res) => {
  const list = db.prepare(`SELECT i.*, g.name AS group_name, g.avatar AS group_avatar,
    (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count,
    u.username AS from_name, u.avatar AS from_avatar
    FROM group_invites i JOIN groups g ON g.id=i.group_id LEFT JOIN users u ON u.id=i.from_id
    WHERE i.to_id=? AND i.status='pending' ORDER BY i.created_at DESC`).all(req.userId);
  res.json(list);
});
router.post('/invites/:iid/handle', (req, res) => {
  const row = db.prepare("SELECT * FROM group_invites WHERE id=? AND to_id=? AND status='pending'").get(req.params.iid, req.userId);
  if (!row) return res.status(404).json({ msg: '邀请不存在或已处理' });
  if (req.body.action === 'accept') {
    const g = db.prepare('SELECT * FROM groups WHERE id=?').get(row.group_id);
    if (!g) return res.status(404).json({ msg: '群不存在' });
    const capErr = capError(g); if (capErr) return res.status(400).json({ msg: capErr });
    db.prepare("UPDATE group_invites SET status='accepted' WHERE id=?").run(row.id);
    const ins = db.prepare('INSERT OR IGNORE INTO group_members(group_id,user_id,role,joined_at) VALUES (?,?,?,?)').run(row.group_id, req.userId, 'member', Date.now());
    if (ins.changes) welcomeJoin(row.group_id, req.userId);
    joinRoomSockets(row.group_id, req.userId);
    notifyUser(row.from_id, 'group:invite-accepted', { groupId: row.group_id, userId: req.userId });
    return res.json({ ok: true, joined: true, groupId: row.group_id });
  }
  db.prepare("UPDATE group_invites SET status='rejected' WHERE id=?").run(row.id);
  res.json({ ok: true, joined: false });
});

// 群详情 + 成员
router.get('/:id', (req, res) => {
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  const mine = myRole(g.id, req.userId);
  if (!mine) { // 非成员只给公开摘要，不泄漏成员名单/账号/在线状态
    const cnt = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(g.id).c;
    return res.json({ group: { id: g.id, name: g.name, avatar: g.avatar, announcement: g.announcement, join_mode: g.join_mode, member_count: cnt }, members: [], myRole: null });
  }
  const members = db.prepare(`
    SELECT gm.user_id, gm.role, gm.muted, u.account, u.username, u.avatar, u.presence, u.role AS site_role
    FROM group_members gm LEFT JOIN users u ON u.id=gm.user_id
    WHERE gm.group_id=? ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at
  `).all(g.id);
  res.json({ group: g, members, myRole: myRole(g.id, req.userId) });
});

router.get('/:id/members', (req, res) => {
  if (!myRole(req.params.id, req.userId)) return res.status(403).json({ msg: '不在群内' });
  const members = db.prepare(`SELECT gm.user_id, gm.role, gm.muted, gm.joined_at, u.account, u.username, u.avatar, u.presence
    FROM group_members gm LEFT JOIN users u ON u.id=gm.user_id WHERE gm.group_id=?
    ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at`).all(req.params.id);
  res.json({ members, member_count: members.length });
});
// 修改群资料 / 公告 / 加群方式（群主或管理员）
router.put('/:id', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const g = db.prepare('SELECT * FROM groups WHERE id=?').get(req.params.id);
  const { name, announcement, avatar, joinMode, muteAll } = req.body || {};
  if (avatar !== undefined && !require('../utils/avatar-url').isSafeAvatarUrl(avatar)) return res.status(400).json({ msg: '群头像链接不合法' });
  db.prepare('UPDATE groups SET name=?, announcement=?, avatar=?, join_mode=?, mute_all=? WHERE id=?').run(
    name !== undefined ? String(name).slice(0, 40) : g.name,
    announcement !== undefined ? String(announcement).slice(0, 500) : g.announcement,
    avatar !== undefined ? avatar : g.avatar,
    joinMode !== undefined ? (joinMode === 'open' ? 'open' : 'approve') : g.join_mode,
    muteAll !== undefined ? (muteAll ? 1 : 0) : (g.mute_all || 0),
    g.id
  );
  res.json({ ok: true });
});

router.post('/:id/rename', (req, res) => { req.body = { name: req.body.name }; 
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const name = String(req.body.name || '').trim().slice(0, 40); if (!name) return res.status(400).json({ msg: '群名必填' });
  db.prepare('UPDATE groups SET name=? WHERE id=?').run(name, req.params.id); res.json({ ok: true, name }); });
router.post('/:id/announcement', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const announcement = String(req.body.announcement || '').slice(0, 500);
  db.prepare('UPDATE groups SET announcement=? WHERE id=?').run(announcement, req.params.id); res.json({ ok: true, announcement }); });
// 设置管理员 / 取消管理员（仅群主）
router.post('/:id/set-role', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || me.role !== 'owner') return res.status(403).json({ msg: '仅群主可设置管理员' });
  const { userId, role } = req.body || {};
  if (!['admin', 'member'].includes(role)) return res.status(400).json({ msg: 'role 非法' });
  db.prepare('UPDATE group_members SET role=? WHERE group_id=? AND user_id=? AND role!=?')
    .run(role, req.params.id, Number(userId), 'owner');
  res.json({ ok: true });
});

// 踢人（群主/管理员，不能踢群主；管理员不能踢管理员）
router.post('/:id/kick', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const target = myRole(req.params.id, Number(req.body.userId));
  if (!target) return res.status(404).json({ msg: '对方不在群内' });
  if (target.role === 'owner') return res.status(403).json({ msg: '不能踢群主' });
  if (target.role === 'admin' && me.role !== 'owner') return res.status(403).json({ msg: '管理员不能踢管理员' });
  db.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?').run(req.params.id, target.user_id);
  leaveGroupSockets(req.params.id, target.user_id);
  res.json({ ok: true });
});

// 禁言 / 解禁（群主/管理员）
router.post('/:id/mute', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || (me.role !== 'owner' && me.role !== 'admin')) return res.status(403).json({ msg: '无权限' });
  const target = myRole(req.params.id, Number(req.body.userId));
  if (!target || target.role === 'owner') return res.status(403).json({ msg: '无法禁言该成员' });
  db.prepare('UPDATE group_members SET muted=? WHERE group_id=? AND user_id=?')
    .run(req.body.muted ? 1 : 0, req.params.id, target.user_id);
  res.json({ ok: true });
});

// 退群
router.post('/:id/quit', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me) return res.status(400).json({ msg: '你不在群内' });
  if (me.role === 'owner') return res.status(400).json({ msg: '群主不能退群，请解散群聊' });
  db.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?').run(req.params.id, req.userId);
  leaveGroupSockets(req.params.id, req.userId);
  res.json({ ok: true });
});

// 解散群（仅群主）
router.delete('/:id', (req, res) => {
  const me = myRole(req.params.id, req.userId);
  if (!me || me.role !== 'owner') return res.status(403).json({ msg: '仅群主可解散' });
  db.prepare('DELETE FROM groups WHERE id=?').run(req.params.id);
  db.prepare('DELETE FROM group_members WHERE group_id=?').run(req.params.id);
  db.prepare('DELETE FROM messages_group WHERE group_id=?').run(req.params.id);
  db.prepare('DELETE FROM group_requests WHERE group_id=?').run(req.params.id);
  leaveGroupSockets(req.params.id, null);
  res.json({ ok: true });
});

module.exports = router;
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
