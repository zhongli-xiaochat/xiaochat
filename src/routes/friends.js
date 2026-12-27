/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_friends_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_friends_7f3a;

const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { isOnline } = require('../utils/online');
const router = express.Router();
router.use(auth);

/* (13) 共同好友可见开关：默认开；任一方关闭则接口层强制不返回 */
try { db.exec('ALTER TABLE users ADD COLUMN mutual_visible INTEGER DEFAULT 1'); } catch {}

/* (13) 好友申请实时推送：向目标用户的全部在线 socket 推待处理计数（微信式红点） */
function pendingReqCount(uid) {
  return db.prepare("SELECT COUNT(*) c FROM friend_requests WHERE to_id=? AND status='pending'").get(uid).c;
}
function pushFriendReq(uid) {
  try {
    const io = require('../utils/io').getIo();
    if (!io) return;
    const { onlineMap } = require('../utils/online');
    const count = pendingReqCount(uid);
    for (const [u, sid] of onlineMap.entries()) if (Number(u) === Number(uid)) io.to(sid).emit('friend:request', { count });
  } catch {}
}

// 搜索用户：支持登录账号 / 定制小聊号 / 数字 ID 精确查找 + 昵称模糊
router.get('/search', (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  if (!kw) return res.json([]);
  const asId = /^\d+$/.test(kw) ? Number(kw) : -1;
  // (R2) 搜人归一化：账号/小聊号大小写不敏感、忽略首尾空格（设计 03/16 ID 归一化口径）
  const kwN = kw.replace(/\s+/g, '');
  const list = db.prepare(`
    SELECT id, account, custom_id, username, avatar, signature, presence, role FROM users
    WHERE (LOWER(account) = LOWER(?) OR LOWER(custom_id) = LOWER(?) OR id = ? OR username LIKE ? ESCAPE '\\') AND id != ? AND status='active' LIMIT 30
  `).all(kwN, kwN, asId, '%' + kw.replace(/[\\%_]/g, '\\$&') + '%', req.userId);
  // (R4) 拼音通道：纯字母关键词且字面结果不足时，按昵称全拼/首字母补搜
  if (list.length < 10) {
    const py = require('../utils/pinyin');
    if (py.isPinyinQuery(kw)) {
      const seen = new Set(list.map(u => u.id));
      const cand = db.prepare("SELECT id, account, custom_id, username, avatar, signature, presence, role, py_full, py_init FROM users WHERE status='active' AND id != ? LIMIT 800").all(req.userId);
      const scored = [];
      for (const u of cand) {
        if (seen.has(u.id)) continue;
        const k = py.nameKeys(u.username);
        if (u.py_full !== k.full) { try { db.prepare('UPDATE users SET py_full=?, py_init=? WHERE id=?').run(k.full, k.init, u.id); } catch {} }
        const sc = py.matchScore(k, kw.toLowerCase());
        if (sc) scored.push({ u, sc });
      }
      scored.sort((a, b) => b.sc - a.sc);
      list.push(...scored.slice(0, 10 - list.length).map(x => x.u));
    }
  }
  res.json(list.map(u => {
    /* relation：与当前用户的关系，供添加朋友页渲染按钮状态（已添加/等待验证/待我处理） */
    let relation = 'none';
    if (db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, u.id)) relation = 'friend';
    else if (db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(req.userId, u.id)) relation = 'pending';
    else if (db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(u.id, req.userId)) relation = 'incoming';
    const { py_full, py_init, ...pub } = u; return { ...pub, relation, online: u.presence === 'invisible' ? false : isOnline(u.id) };
  }));
});

/* (13) 共同好友可见设置：读/写自己的开关 */
router.get('/mutual-setting', (req, res) => {
  const u = db.prepare('SELECT mutual_visible FROM users WHERE id=?').get(req.userId);
  res.json({ mutual_visible: !u || u.mutual_visible !== 0 });
});
router.put('/mutual-setting', (req, res) => {
  const on = req.body && req.body.visible ? 1 : 0;
  db.prepare('UPDATE users SET mutual_visible=? WHERE id=?').run(on, req.userId);
  res.json({ ok: true, mutual_visible: !!on });
});
/* 待处理好友申请数（App 打开/回前台时对齐角标） */
router.get('/requests/count', (req, res) => {
  res.json({ count: pendingReqCount(req.userId) });
});

/* 共同好友：我与某用户的共同好友（数量 + 名单），数据来自真实好友关系图（双向 friends 行取交集）
   (13) 隐私强制：查看方或被看方任一方关闭「共同好友可见」→ 不返回数量与名单，hidden=true */
router.get('/mutual/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  if (!uid || uid === req.userId) return res.json({ count: 0, list: [] });
  const me = db.prepare('SELECT mutual_visible FROM users WHERE id=?').get(req.userId);
  const other = db.prepare('SELECT mutual_visible FROM users WHERE id=?').get(uid);
  if ((me && me.mutual_visible === 0) || (other && other.mutual_visible === 0)) {
    return res.json({ count: 0, list: [], hidden: true });
  }
  const list = db.prepare(`
    SELECT u.id, u.username, u.avatar, u.signature FROM friends f1
    JOIN friends f2 ON f2.user_id=? AND f2.friend_id=f1.friend_id
    JOIN users u ON u.id=f1.friend_id
    WHERE f1.user_id=? ORDER BY u.username LIMIT 100`).all(uid, req.userId);
  res.json({ count: list.length, list });
});

// 发送好友申请
router.post('/request', (req, res) => {
  // (24) 蠕虫风控：批量加好友阈值（窗口内超限拦截+告警）
  { const wc = require('../utils/sec24').wormCheckFriend(req.userId); if (!wc.ok) return res.status(429).json({ msg: wc.msg }); }
  const toId = Number(req.body.toId);
  const message = String(req.body.message || '').slice(0, 100);
  if (!toId || toId === req.userId) return res.status(400).json({ msg: '参数错误' });
  const target = db.prepare('SELECT id, add_friend_mode, is_ai FROM users WHERE id=?').get(toId);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  if (Number(target.is_ai) === 1) return res.status(400).json({ msg: 'AI 助手是系统联系人，不能添加为好友，请在消息列表的「AI 助手」分组里和它对话' });
  if (target.add_friend_mode === 'none') return res.status(403).json({ msg: '对方已关闭好友申请' });
  const blockedByTarget = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(toId, req.userId);
  if (blockedByTarget) return res.status(403).json({ msg: '对方已将你拉黑，无法添加' });
  // (R2) 拉黑联动双向校验：我拉黑了对方也不能申请（先解除拉黑）
  const blockedByMe = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(req.userId, toId);
  if (blockedByMe) return res.status(400).json({ msg: '你已拉黑对方，请先解除拉黑再添加' });
  // (R2) 防骚扰冷却：被对方拒绝后 24 小时内不能重复申请同一人
  const lastRej = db.prepare("SELECT created_at FROM friend_requests WHERE from_id=? AND to_id=? AND status='rejected' ORDER BY id DESC LIMIT 1").get(req.userId, toId);
  if (lastRej && Date.now() - lastRej.created_at < 24 * 3600000) {
    return res.status(429).json({ msg: '对方刚拒绝过你的申请，24 小时后再试', code: 'REQ_COOLDOWN' });
  }
  const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, toId);
  if (isFriend) return res.status(400).json({ msg: '已经是好友了' });
  const pending = db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(req.userId, toId);
  if (pending) return res.status(400).json({ msg: '已发送过申请，等待对方处理' });
  // (R2) 对方设为「免验证直接添加」：跳过申请直接互为好友（仍受双方好友上限约束），申请记录留痕为 accepted
  if (target.add_friend_mode === 'direct') {
    const { vipLevel } = require('../utils/vip');
    const capOf = uid => [200, 1000, Infinity][vipLevel(uid)] ?? 200;
    const cntMe = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(req.userId).c;
    const cntTa = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(toId).c;
    if (cntMe >= capOf(req.userId)) return res.status(400).json({ msg: '你的好友已达上限' });
    if (cntTa >= capOf(toId)) return res.status(400).json({ msg: '对方好友已达上限' });
    db.prepare('INSERT INTO friend_requests (from_id, to_id, message, status, created_at) VALUES (?,?,?,?,?)')
      .run(req.userId, toId, message, 'accepted', Date.now());
    const gMe = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(req.userId);
    const gTa = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(toId);
    db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)').run(req.userId, toId, gMe ? gMe.id : null, Date.now());
    db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)').run(toId, req.userId, gTa ? gTa.id : null, Date.now());
    pushFriendHandled(req.userId, { action: 'accepted', by: toId, direct: true });
    return res.json({ ok: true, direct: true });
  }
  db.prepare('INSERT INTO friend_requests (from_id, to_id, message, status, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, toId, message, 'pending', Date.now());
  pushFriendReq(toId); // (13) 实时红点 +1
  res.json({ ok: true });
});

/* (R2) 申请结果回执：处理（或免验证直加）后实时通知申请人，免得对方一直等不到状态 */
function pushFriendHandled(uid, payload) {
  try {
    const io = require('../utils/io').getIo();
    if (!io) return;
    const { onlineMap } = require('../utils/online');
    for (const [u, sid] of onlineMap.entries()) if (Number(u) === Number(uid)) io.to(sid).emit('friend:handled', payload);
  } catch {}
}

// 收到的申请列表
router.get('/requests', (req, res) => {
  const list = db.prepare(`
    SELECT r.*, u.account, u.username, u.avatar, u.role FROM friend_requests r
    LEFT JOIN users u ON u.id = r.from_id
    WHERE r.to_id=? ORDER BY r.created_at DESC LIMIT 100
  `).all(req.userId);
  res.json(list);
});

// 处理申请：accept / reject
router.post('/requests/:id/handle', (req, res) => {
  const row = db.prepare('SELECT * FROM friend_requests WHERE id=? AND to_id=?').get(req.params.id, req.userId);
  if (!row || row.status !== 'pending') return res.status(404).json({ msg: '申请不存在或已处理' });
  const action = req.body.action;
  if (action === 'accept') {
    const blk = db.prepare('SELECT 1 FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(req.userId, row.from_id, row.from_id, req.userId);
    if (blk) { db.prepare("UPDATE friend_requests SET status='rejected' WHERE id=?").run(row.id); return res.status(403).json({ msg: '已拉黑，无法通过申请' }); }
    const fromU = db.prepare("SELECT status FROM users WHERE id=?").get(row.from_id);
    if (!fromU || fromU.status !== 'active') return res.status(404).json({ msg: '对方账号不可用' });
    // 好友上限按会员等级：普通 200 / VIP 1000 / SVIP 不限
    const { vipLevel } = require('../utils/vip');
    const cap = [200, 1000, Infinity][vipLevel(req.userId)] ?? 200;
    const cnt = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(req.userId).c;
    if (cnt >= cap) return res.status(400).json({ msg: `好友已达上限（${cap} 人），开通 ${vipLevel(req.userId) === 0 ? 'VIP 提升到 1000' : 'SVIP 不限量'}` });
    db.prepare("UPDATE friend_requests SET status='accepted' WHERE id=?").run(row.id);
    const myGroup = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(req.userId);
    const theirGroup = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(row.from_id);
    db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)')
      .run(req.userId, row.from_id, myGroup ? myGroup.id : null, Date.now());
    db.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)')
      .run(row.from_id, req.userId, theirGroup ? theirGroup.id : null, Date.now());
    pushFriendReq(req.userId); // (13) 角标消减（同步处理者其他端）
    pushFriendHandled(row.from_id, { action: 'accepted', by: req.userId }); // (R2) 回执申请人
    res.json({ ok: true });
  } else if (action === 'reject') {
    db.prepare("UPDATE friend_requests SET status='rejected' WHERE id=?").run(row.id);
    pushFriendReq(req.userId); // (13) 角标消减
    pushFriendHandled(row.from_id, { action: 'rejected', by: req.userId }); // (R2) 回执申请人
    res.json({ ok: true });
  } else {
    res.status(400).json({ msg: 'action 非法' });
  }
});

// 好友列表（带分组与在线状态）
// 冷启动合并请求：?bootstrap=1 时同一响应带回待处理申请数 + 我的群聊，
// 前端冷启动只发这一条（旧版好友/申请/群聊三条错峰空闲请求，点通讯录要等
// 空闲回调+三趟往返，实测冷启动好友列表约 3188ms 才出来）。
// vip_level 在 SQL 内按 vip_until 判定（口径同 utils/vip.vipLevel），
// 不再逐好友单独查库（N+1）。
router.get('/list', (req, res) => {
  const groups = db.prepare('SELECT * FROM friend_groups WHERE user_id=? ORDER BY id').all(req.userId);
  const now = Date.now();
  const friends = db.prepare(`
    SELECT f.friend_id, f.group_id, f.remark, f.starred, u.account,
      COALESCE(NULLIF(u.username,''),'(已注销)') AS username, u.avatar, u.signature, u.presence, u.presence_text, u.role,
      u.status AS peer_status, (CASE WHEN u.id IS NULL OR u.status='deleted' THEN 1 ELSE 0 END) AS deleted,
      (CASE WHEN u.vip_until IS NOT NULL AND u.vip_until > ? THEN COALESCE(u.vip_level,0) ELSE 0 END) AS vip_level
    FROM friends f LEFT JOIN users u ON u.id = f.friend_id
    WHERE f.user_id=? ORDER BY f.starred DESC, username
  `).all(now, req.userId).map(u => ({
    ...u, online: u.deleted ? false : (u.presence === 'invisible' ? false : isOnline(u.friend_id)),
  })).sort((a, b) => (b.starred - a.starred) || (b.vip_level - a.vip_level) || String(a.username).localeCompare(String(b.username)));
  const out = { groups, friends };
  if (String(req.query.bootstrap || '') === '1') {
    out.pending_requests = pendingReqCount(req.userId);
    try {
      out.my_groups = db.prepare(`
        SELECT g.*, gm.role AS my_role, (SELECT COUNT(*) FROM group_members x WHERE x.group_id=g.id) AS member_count
        FROM groups g JOIN group_members gm ON gm.group_id=g.id
        WHERE gm.user_id=? ORDER BY g.id DESC
      `).all(req.userId);
    } catch { out.my_groups = []; }
    out.server_now = now;
  }
  res.json(out);
});

// 分组管理（分组上限按会员等级放宽：普通 10 / VIP 20 / SVIP 50）
router.post('/groups', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 20);
  if (!name) return res.status(400).json({ msg: '分组名必填' });
  const lv = require('../utils/vip').vipLevel(req.userId);
  const cap = lv >= 2 ? 50 : lv >= 1 ? 20 : 10;
  const cnt = db.prepare('SELECT COUNT(*) c FROM friend_groups WHERE user_id=?').get(req.userId).c;
  if (cnt >= cap) return res.status(400).json({ msg: `好友分组已达上限（${cap} 个）${lv === 0 ? '，开通 VIP 可提升到 20 个' : lv === 1 ? '，开通 SVIP 可提升到 50 个' : ''}` });
  const info = db.prepare('INSERT INTO friend_groups (user_id, name, created_at) VALUES (?,?,?)')
    .run(req.userId, name, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.put('/groups/:id', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 20);
  db.prepare('UPDATE friend_groups SET name=? WHERE id=? AND user_id=?').run(name, req.params.id, req.userId);
  res.json({ ok: true });
});
router.delete('/groups/:id', (req, res) => {
  const g = db.prepare('SELECT * FROM friend_groups WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!g) return res.status(404).json({ msg: '分组不存在' });
  const def = db.prepare('SELECT id FROM friend_groups WHERE user_id=? AND id!=? ORDER BY id LIMIT 1').get(req.userId, g.id);
  db.prepare('UPDATE friends SET group_id=? WHERE user_id=? AND group_id=?').run(def ? def.id : null, req.userId, g.id);
  db.prepare('DELETE FROM friend_groups WHERE id=?').run(g.id);
  res.json({ ok: true });
});
// 移动好友到分组
router.put('/move', (req, res) => {
  db.prepare('UPDATE friends SET group_id=? WHERE user_id=? AND friend_id=?')
    .run(req.body.groupId || null, req.userId, Number(req.body.friendId));
  res.json({ ok: true });
});

// 好友备注 / 星标
router.put('/:uid/note', auth, (req, res) => {
  const { remark, starred } = req.body;
  const sets = [], vals = [];
  if (remark !== undefined) { sets.push('remark=?'); vals.push(String(remark).slice(0, 30)); }
  if (starred !== undefined) { sets.push('starred=?'); vals.push(starred ? 1 : 0); }
  if (!sets.length) return res.status(400).json({ msg: '没有要改的内容' });
  vals.push(req.userId, Number(req.params.uid));
  db.prepare(`UPDATE friends SET ${sets.join(',')} WHERE user_id=? AND friend_id=?`).run(...vals);
  res.json({ ok: true });
});

// 删除好友（双向，并记入可恢复列表，VIP 专属恢复）
router.delete('/:friendId', (req, res) => {
  const fid = Number(req.params.friendId);
  const was = db.prepare('SELECT 1 FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, fid);
  db.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').run(req.userId, fid);
  db.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').run(fid, req.userId);
  if (was) {
    db.prepare('INSERT INTO deleted_friends(user_id, friend_id, deleted_at) VALUES (?,?,?)').run(req.userId, fid, Date.now());
    db.prepare('INSERT INTO deleted_friends(user_id, friend_id, deleted_at) VALUES (?,?,?)').run(fid, req.userId, Date.now());
  }
  res.json({ ok: true });
});
/* 好友恢复（VIP 专属）：30 天内误删可找回 */
router.get('/deleted', (req, res) => {
  const rows = db.prepare(`SELECT d.friend_id, d.deleted_at, u.username, u.avatar FROM deleted_friends d
    LEFT JOIN users u ON u.id=d.friend_id WHERE d.user_id=? AND d.deleted_at>? ORDER BY d.deleted_at DESC LIMIT 30`)
    .all(req.userId, Date.now() - 30 * 86400000);
  res.json(rows);
});
router.post('/restore/:friendId', (req, res) => {
  if (!require('../utils/vip').vipLevel(req.userId)) return res.status(403).json({ msg: '好友恢复是 VIP 专属功能', locked: 'vip' });
  const fid = Number(req.params.friendId);
  const rec = db.prepare('SELECT id FROM deleted_friends WHERE user_id=? AND friend_id=? AND deleted_at>?').get(req.userId, fid, Date.now() - 30 * 86400000);
  if (!rec) return res.status(404).json({ msg: '没有可恢复的记录（超 30 天）' });
  try { const blk = db.prepare('SELECT 1 FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(fid, req.userId, req.userId, fid); if (blk) return res.status(403).json({ msg: '对方已拉黑，无法恢复' }); } catch {}
  const tgt=db.prepare("SELECT status FROM users WHERE id=?").get(fid); if(!tgt||tgt.status!=='active') return res.status(404).json({msg:'对方账号不可用，无法恢复'});
  db.prepare('INSERT OR IGNORE INTO friends(user_id, friend_id, created_at) VALUES (?,?,?)').run(req.userId, fid, Date.now());
  db.prepare('INSERT OR IGNORE INTO friends(user_id, friend_id, created_at) VALUES (?,?,?)').run(fid, req.userId, Date.now());
  db.prepare('DELETE FROM deleted_friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').run(req.userId, fid, fid, req.userId);
  res.json({ ok: true });
});
/* 生日提醒：7 天内过生日的好友 */
router.get('/birthdays', (req, res) => {
  const rows = db.prepare(`SELECT u.id, u.username, u.avatar, u.birthday FROM friends f JOIN users u ON u.id=f.friend_id
    WHERE f.user_id=? AND u.birthday IS NOT NULL AND u.birthday != ''`).all(req.userId);
  const now = new Date(); const soon = [];
  rows.forEach(r => {
    const parts = String(r.birthday).split('-'); if (parts.length < 3) return;
    const bd = new Date(now.getFullYear(), Number(parts[1]) - 1, Number(parts[2]));
    if (bd < now) bd.setFullYear(now.getFullYear() + 1);
    const days = Math.ceil((bd - now) / 86400000);
    if (days <= 7) soon.push({ ...r, days });
  });
  res.json(soon.sort((a, b) => a.days - b.days));
});

// 拉黑 / 解除 / 列表
router.post('/block', (req, res) => {
  const bid = Number(req.body.userId);
  if (!bid || bid === req.userId) return res.status(400).json({ msg: '参数错误' });
  db.prepare('INSERT OR IGNORE INTO blocked (user_id, blocked_id, created_at) VALUES (?,?,?)')
    .run(req.userId, bid, Date.now());
  db.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').run(req.userId, bid);
  db.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').run(bid, req.userId);
  try { db.prepare("UPDATE friend_requests SET status='rejected' WHERE status='pending' AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))").run(req.userId, bid, bid, req.userId); } catch {}
  res.json({ ok: true });
});
router.post('/unblock', (req, res) => {
  db.prepare('DELETE FROM blocked WHERE user_id=? AND blocked_id=?').run(req.userId, Number(req.body.userId));
  res.json({ ok: true });
});
router.get('/blocked', (req, res) => {
  const list = db.prepare(`
    SELECT b.blocked_id, u.account, u.username, u.avatar FROM blocked b
    LEFT JOIN users u ON u.id = b.blocked_id WHERE b.user_id=?
  `).all(req.userId);
  res.json(list);
});

module.exports = router;
