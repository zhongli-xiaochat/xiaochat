/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
const V = require('../utils/validate'); // (v1.16.0·①)
/* (v1.16.4·C) 已注销/被删对方：会话只读保留历史，删会话走 per-user chat_clears
   （与 f28 软清空同表同口径）；本路由先于 f28 加载，建表自保幂等。 */
try { db.exec(`CREATE TABLE IF NOT EXISTS chat_clears (
  user_id INTEGER NOT NULL, conv_kind TEXT NOT NULL, conv_id INTEGER NOT NULL, cleared_at INTEGER NOT NULL,
  UNIQUE(user_id, conv_kind, conv_id))`); } catch {}
function peerState(uid) {
  const u = db.prepare('SELECT status FROM users WHERE id=?').get(Number(uid));
  if (!u) return { peer_status: 'missing', peer_deleted: 1 };
  return { peer_status: u.status, peer_deleted: u.status === 'deleted' ? 1 : 0 };
}

const PAGE = 30;
/* (v1.15.1) 消息统一脱敏：撤回/未解锁胶囊/E2EE 密文不下发原文（历史/同步/搜索共用） */
function sanitizeMsg(m, viewerId, scope) {
  if (!m) return m;
  if (m.recalled) { m.content = ''; m.quote_snapshot = null; }
  else if (m.type === 'capsule' && Number(m.extra || 0) > Date.now() && m.from_id !== viewerId) m.content = '';
  else if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]';
  if (m.type === 'flash') {
    try { m.flash = require('../utils/flash33').flashMetaFor(scope || 'private', m, viewerId); } catch {}
    m.content = '';
  }
  return m;
}

// 给一页消息挂上 Tapback 反应聚合（[{emoji, count, users:[uid]}]），前端直接渲染角标
function attachReactions(list, scope) {
  if (!list.length) return list;
  const ids = list.map(m => m.id);
  const rows = db.prepare(`SELECT message_id, emoji, user_id FROM message_reactions WHERE scope=? AND message_id IN (${ids.map(() => '?').join(',')})`).all(scope, ...ids);
  const byMsg = {};
  rows.forEach(r => {
    const arr = byMsg[r.message_id] || (byMsg[r.message_id] = []);
    let g = arr.find(x => x.emoji === r.emoji);
    if (!g) { g = { emoji: r.emoji, count: 0, users: [] }; arr.push(g); }
    g.count++; g.users.push(r.user_id);
  });
  list.forEach(m => { m.reactions = byMsg[m.id] || []; });
  return list;
}

/* v1.23.26 首屏合并：群/群邀请/好友申请计数一请求返回，冷启动少发请求 */
router.get('/bootstrap1256', (req, res) => {
  const uid = req.userId;
  let invites = [];
  try { invites = db.prepare(`SELECT i.*, g.name AS group_name, (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count,
    u.username AS from_name FROM group_invites i JOIN groups g ON g.id=i.group_id LEFT JOIN users u ON u.id=i.from_id
    WHERE i.to_id=? AND i.status='pending' ORDER BY i.created_at DESC`).all(uid); } catch {}
  const groups = db.prepare(`SELECT g.*, gm.role AS my_role, (SELECT COUNT(*) FROM group_members x WHERE x.group_id=g.id) AS member_count
    FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE gm.user_id=? ORDER BY g.id DESC`).all(uid);
  const friendReq = db.prepare("SELECT COUNT(*) c FROM friend_requests WHERE to_id=? AND status='pending'").get(uid).c;
  res.json({ ok: true, groups, group_invites: invites, friend_requests_pending: friendReq });
});
// 会话列表：私聊伙伴 + 群，带最后一条消息与未读数
router.get('/conversations', (req, res) => {
  const uid = req.userId;
  /* (性能优化3) CTE 聚合只算一次：旧版每会话把「最后一条」子查询重复跑 3 遍
     （content/type/time 各一遍 UNION ALL 全扫）+ 未读再一遍；现 visible 一遍
     聚合出 MAX(id)+未读数，再 JOIN 回 messages 取最后一条字段。
     语义不变：chat_clears/隐藏过滤、已注销对方保留、flash/E2EE 脱敏同旧。
     LIMIT 200（与前端缓存上限一致）；未读总数在 LIMIT 前以窗口函数算好，
     经 X-Total-Unread 头下发，截断列表不丢总红点数。 */
  const privates = db.prepare(`
    WITH clears AS (SELECT conv_id, cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private'),
    agg AS (
      SELECT CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END AS partner_id,
        MAX(m.id) AS last_id,
        SUM(CASE WHEN m.to_id=? AND m.is_read=0 THEN 1 ELSE 0 END) AS unread
      FROM messages m
      LEFT JOIN clears c ON c.conv_id = CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END
      WHERE (m.from_id=? OR m.to_id=?)
        AND m.created_at > COALESCE(c.cleared_at, 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)
      GROUP BY partner_id
    )
    SELECT a.partner_id AS id, 'private' AS kind,
      substr(CASE WHEN COALESCE(lm.recalled,0)=1 THEN '' ELSE lm.content END,1,160) AS last_content,
      lm.type AS last_type, lm.created_at AS last_time, a.unread AS unread,
      SUM(a.unread) OVER () AS total_unread,
      CASE WHEN a.partner_id=0 THEN '系统通知' ELSE COALESCE(NULLIF(u.username,''),'(已注销)') END AS name, u.avatar, u.role AS role,
      u.status AS peer_status, (CASE WHEN a.partner_id=0 THEN 0 WHEN u.id IS NULL OR u.status='deleted' THEN 1 ELSE 0 END) AS peer_deleted
    FROM agg a
    JOIN messages lm ON lm.id = a.last_id
    LEFT JOIN users u ON u.id = a.partner_id
    ORDER BY lm.created_at DESC, lm.id DESC LIMIT 200
  `).all(uid, uid, uid, uid, uid, uid, uid);
  const groups = db.prepare(`
    WITH clears AS (SELECT conv_id, cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group'),
    agg AS (
      SELECT m.group_id AS gid, MAX(m.id) AS last_id,
        SUM(CASE WHEN m.id > COALESCE(gr.last_read_id,0) AND m.from_id != ? THEN 1 ELSE 0 END) AS unread,
        SUM(CASE WHEN m.id > COALESCE(gr.last_read_id,0) AND m.from_id != ? AND m.mentions LIKE '%"' || ? || '"%' THEN 1 ELSE 0 END) AS mention_unread
      FROM messages_group m
      JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=?
      LEFT JOIN group_reads gr ON gr.user_id=? AND gr.group_id=m.group_id
      LEFT JOIN clears c ON c.conv_id = m.group_id
      WHERE m.created_at > COALESCE(c.cleared_at, 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)
      GROUP BY m.group_id
    )
    SELECT g.id AS id, 'group' AS kind, g.name, g.avatar,
      substr(CASE WHEN COALESCE(lm.recalled,0)=1 THEN '' ELSE lm.content END,1,160) AS last_content,
      lm.type AS last_type, lm.created_at AS last_time, a.unread AS unread,
      a.mention_unread AS mention_unread, SUM(a.unread) OVER () AS total_unread
    FROM agg a
    JOIN groups g ON g.id = a.gid
    JOIN messages_group lm ON lm.id = a.last_id
    ORDER BY lm.created_at DESC, lm.id DESC LIMIT 200
  `).all(uid, uid, uid, String(uid), uid, uid, uid);
  const totalUnread = (privates.length ? privates[0].total_unread : 0) + (groups.length ? groups[0].total_unread : 0);
  privates.forEach(c => delete c.total_unread);
  groups.forEach(c => delete c.total_unread);
  /* (v1.16.4·C) 已删除/已清空的会话不再占行：agg 只含可见消息，
     全被 chat_clears/隐藏挡住的会话自然不出现；对方再发新消息自然回来。 */
  const all = [...privates, ...groups].filter(c => c.last_time)
    .sort((a, b) => (b.last_time || 0) - (a.last_time || 0)).slice(0, 200);
  // (33·F/D) 会话列表脱敏：闪照只给类型不给地址；E2EE 正文一律占位，密文不出服务端
  all.forEach(c => {
    if (c.last_type === 'flash' || c.last_type === 'capsule') c.last_content = ''; // (v1.15.1)
    else if (typeof c.last_content === 'string' && c.last_content.startsWith('E2EE1:')) c.last_content = '[加密消息]';
  });
  res.setHeader('X-Total-Unread', String(totalUnread));
  /* (v1.16.1·聊天) 轻量同步：ETag 校验，未变回 304 空体（新消息/在线状态高频触发
     loadConversations 时不再整表下发+前端全量重绘）；private 不进共享缓存。 */
  const body = JSON.stringify(all);
  const etag = '"' + require('crypto').createHash('sha1').update(body + '|' + totalUnread).digest('hex') + '"';
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  res.type('application/json').send(body);
});

// 私聊历史分页（page=1 为最近一页），打开即标记已读
router.get('/private/:uid', (req, res) => {
  const page = V.clampInt(req.query.page, 1, 1000000, 1); // (v1.16.0·①) page=abc/1e999 不再 offset=NaN/Infinity 绑定抛错 500
  /* (v1.16.1·聊天) 游标分页 beforeId+limit：offset 分页在翻历史期间有新消息插入时
     整页后移 → 重复条+漏条；游标以已见最小 id 为界，新消息不影响历史页。 */
  const beforeId = V.clampInt(req.query.beforeId, 0, Number.MAX_SAFE_INTEGER, 0);
  const limit = V.clampInt(req.query.limit, 1, 50, PAGE);
  const offset = beforeId ? 0 : (page - 1) * limit;
  const list = db.prepare(`
    SELECT id, from_id, to_id, type, content, file_name, file_size, is_read, recalled, quote_id, quote_snapshot, created_at, burn, edited, status, read_at, extra, seq FROM (
      SELECT id, from_id, to_id, type, content, file_name, file_size, is_read, recalled, quote_id, quote_snapshot, created_at, burn, edited, status, read_at, extra, seq FROM messages WHERE from_id=? AND to_id=?
      UNION ALL
      SELECT id, from_id, to_id, type, content, file_name, file_size, is_read, recalled, quote_id, quote_snapshot, created_at, burn, edited, status, read_at, extra, seq FROM messages WHERE from_id=? AND to_id=? AND from_id != to_id
    ) m
    WHERE NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=?), 0)
      AND (? = 0 OR m.id < ?)
    ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(req.userId, req.params.uid, req.params.uid, req.userId, req.userId, req.userId, Number(req.params.uid), beforeId, beforeId, limit, offset).reverse();
  // 时光胶囊：未到解锁时间且查看者是接收方时，正文在服务端打码
  list.forEach(m => sanitizeMsg(m, req.userId, 'private')); // (v1.15.1)
  const unreadBefore = db.prepare('SELECT COALESCE(MAX(id),0) mx FROM messages WHERE from_id=? AND to_id=? AND is_read=0').get(req.params.uid, req.userId).mx;
  db.prepare('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=? AND is_read=0').run(req.params.uid, req.userId);
  // 状态机：被读到的消息定格 read + read_at，并实时通知发送方（对方打开会话 = 已读）
  if (unreadBefore) {
    db.prepare("UPDATE messages SET status='read', read_at=? WHERE from_id=? AND to_id=? AND status!='read'").run(Date.now(), req.params.uid, req.userId);
    try {
      const io = require('../utils/io').getIo();
      if (io) io.to('room:user:' + Number(req.params.uid)).emit('msg:status', { peer: req.userId, readUpTo: unreadBefore, status: 'read' });
    } catch {}
  }
  const maxId = list.length ? list[list.length - 1].id : 0;
  if (maxId) db.prepare('INSERT INTO private_reads(user_id, peer_id, last_read_id) VALUES (?,?,?) ON CONFLICT(user_id, peer_id) DO UPDATE SET last_read_id=MAX(last_read_id, excluded.last_read_id)').run(req.userId, req.params.uid, maxId);
  const peerRead = db.prepare('SELECT last_read_id FROM private_reads WHERE user_id=? AND peer_id=?').get(req.params.uid, req.userId);
  attachReactions(list, 'private');
  /* (v1.16.4·C) 对方已注销/不存在也正常回历史（只读）+ 状态标记，前端据此禁用输入 */
  res.json({ messages: list, peerLastReadId: peerRead ? peerRead.last_read_id : 0, hasMore: list.length >= limit, nextBeforeId: list.length ? list[0].id : 0, ...peerState(req.params.uid) });
});

/* (v1.16.4·C) 单会话标已读（长按清红点，不必打开）：对方已注销/不存在同样成功 */
router.post('/private/:uid/read', (req, res) => {
  const peer = Number(req.params.uid);
  if (!peer) return res.status(400).json({ msg: '参数错误' });
  const r = db.prepare('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=? AND is_read=0').run(peer, req.userId);
  const mx = db.prepare('SELECT COALESCE(MAX(id),0) mx FROM messages WHERE from_id=? AND to_id=?').get(peer, req.userId).mx;
  if (mx) db.prepare('INSERT INTO private_reads(user_id, peer_id, last_read_id) VALUES (?,?,?) ON CONFLICT(user_id, peer_id) DO UPDATE SET last_read_id=MAX(last_read_id, excluded.last_read_id)').run(req.userId, peer, mx);
  res.json({ ok: true, cleared: Number(r.changes) || 0, ...peerState(peer) });
});

/* (v1.16.4·C) 删除会话（微信式：只删自己这边的列表行+历史视图，不动对方、不物理删消息；
   chat_clears 软清空口径，SVIP 30 天内可恢复）。对方已注销/不存在同样成功，并顺带清未读。 */
router.post('/conversations/delete', (req, res) => {
  const kind = (req.body || {}).kind === 'group' ? 'group' : 'private';
  const id = Number((req.body || {}).id);
  if (!id) return res.status(400).json({ msg: '参数错误' });
  db.prepare(`INSERT INTO chat_clears(user_id, conv_kind, conv_id, cleared_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_kind, conv_id) DO UPDATE SET cleared_at=excluded.cleared_at`)
    .run(req.userId, kind, id, Date.now());
  if (kind === 'private') {
    db.prepare('UPDATE messages SET is_read=1 WHERE from_id=? AND to_id=? AND is_read=0').run(id, req.userId);
  } else {
    const mx = db.prepare('SELECT COALESCE(MAX(id),0) mx FROM messages_group WHERE group_id=?').get(id).mx;
    db.prepare(`INSERT INTO group_reads (user_id, group_id, last_read_id) VALUES (?,?,?)
      ON CONFLICT(user_id, group_id) DO UPDATE SET last_read_id=excluded.last_read_id`).run(req.userId, id, mx);
  }
  res.json({ ok: true, ...(kind === 'private' ? peerState(id) : {}) });
});

// 群历史分页 + 更新已读位点
router.get('/group/:groupId', (req, res) => {
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.groupId, req.userId);
  if (!member) return res.status(403).json({ msg: '不在群内' });
  const page = V.clampInt(req.query.page, 1, 1000000, 1); // (v1.16.0·①) page=abc/1e999 不再 offset=NaN/Infinity 绑定抛错 500
  const beforeId = V.clampInt(req.query.beforeId, 0, Number.MAX_SAFE_INTEGER, 0); // (v1.16.1·聊天) 游标分页，同私聊
  const limit = V.clampInt(req.query.limit, 1, 50, PAGE);
  const offset = beforeId ? 0 : (page - 1) * limit;
  const list = db.prepare(`
    SELECT m.id, m.group_id, m.from_id, m.type, m.content, m.file_name, m.file_size, m.mentions, m.recalled, m.quote_id, m.quote_snapshot, m.created_at, m.burn, m.edited, m.status, m.read_at, m.extra, m.seq, u.username, u.avatar, u.role AS from_role FROM messages_group m
    LEFT JOIN users u ON u.id = m.from_id
    WHERE m.group_id=? AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=?), 0)
      AND (? = 0 OR m.id < ?)
    ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(req.params.groupId, req.userId, req.userId, Number(req.params.groupId), beforeId, beforeId, limit, offset).reverse();
  // 群闪照（33 重构）：永不下发原图地址，只给占位卡元数据（每人独立次数）
  list.forEach(m => sanitizeMsg(m, req.userId, 'group')); // (v1.15.1)
  const maxId = db.prepare('SELECT COALESCE(MAX(id),0) mx FROM messages_group WHERE group_id=?').get(req.params.groupId).mx;
  db.prepare(`INSERT INTO group_reads (user_id, group_id, last_read_id) VALUES (?,?,?)
    ON CONFLICT(user_id, group_id) DO UPDATE SET last_read_id=excluded.last_read_id`)
    .run(req.userId, req.params.groupId, maxId);
  attachReactions(list, 'group');
  res.json(list);
});

/* (R1) 增量同步（REST 版，与 sockets 的 sync:* 同口径）：按会话 seq 拉取 afterSeq 之后的消息，
   不触发已读标记；私聊仅限双方会话、群聊必须已是成员（不通过同步接口创建任何成员/已读记录） */
router.get('/sync/private/:uid', (req, res) => {
  const peer = Number(req.params.uid);
  const after = V.clampInt(req.query.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
  if (!peer) return res.status(400).json({ msg: '参数错误' });
  const rows = db.prepare(`SELECT * FROM messages m WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?)) AND m.seq>?
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=?), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)
      ORDER BY m.seq ASC LIMIT 200`)
    .all(req.userId, peer, peer, req.userId, after, req.userId, peer, req.userId);
  rows.forEach(m => sanitizeMsg(m, req.userId, 'private')); // (v1.15.1)
  attachReactions(rows, 'private');
  res.json({ messages: rows, lastSeq: rows.length ? rows[rows.length - 1].seq : after, hasMore: rows.length >= 200 });
});
router.get('/sync/group/:groupId', (req, res) => {
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.groupId, req.userId);
  if (!member) return res.status(403).json({ msg: '不在群内' });
  const after = V.clampInt(req.query.afterSeq, 0, Number.MAX_SAFE_INTEGER, 0);
  const rows = db.prepare(`SELECT m.*, u.username, u.avatar, u.role AS from_role FROM messages_group m LEFT JOIN users u ON u.id=m.from_id
      WHERE m.group_id=? AND m.seq>?
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=?), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)
      ORDER BY m.seq ASC LIMIT 200`)
    .all(req.params.groupId, after, req.userId, Number(req.params.groupId), req.userId);
  rows.forEach(m => sanitizeMsg(m, req.userId, 'group')); // (v1.15.1)
  attachReactions(rows, 'group');
  res.json({ messages: rows, lastSeq: rows.length ? rows[rows.length - 1].seq : after, hasMore: rows.length >= 200 });
});

// 聊天记录搜索（私聊会话内关键词）
router.get('/search/private/:uid', (req, res) => {
  const kw = '%' + V.escapeLike(V.cleanText(req.query.keyword, 100)) + '%'; // (v1.16.0·①) %/_ 不再当通配符、超长关键词截断
  const list = db.prepare(`
    SELECT id, from_id, to_id, type, content, file_name, file_size, is_read, recalled, quote_id, quote_snapshot, created_at, burn, edited, status, read_at, extra, seq FROM messages m
    WHERE ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?)) AND m.type='text' AND COALESCE(m.recalled,0)=0 AND m.content LIKE ? ESCAPE '\\' AND m.content NOT LIKE 'E2EE1:%'
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=?), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)
    ORDER BY m.id DESC LIMIT 100
  `).all(req.userId, req.params.uid, req.params.uid, req.userId, kw, req.userId, Number(req.params.uid), req.userId);
  // (33·F) 密文行只回占位，E2EE1: 原文不进任何展示层
  list.forEach(m => { if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]'; });
  res.json(list);
});
router.get('/search/group/:groupId', (req, res) => {
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.groupId, req.userId);
  if (!member) return res.status(403).json({ msg: '不在群内' });
  const kw = '%' + V.escapeLike(V.cleanText(req.query.keyword, 100)) + '%'; // (v1.16.0·①) %/_ 不再当通配符、超长关键词截断
  const list = db.prepare(`
    SELECT m.*, u.username FROM messages_group m LEFT JOIN users u ON u.id=m.from_id
    WHERE m.group_id=? AND m.type='text' AND COALESCE(m.recalled,0)=0 AND m.content LIKE ? ESCAPE '\\' AND m.content NOT LIKE 'E2EE1:%'
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='group' AND conv_id=?), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='group' AND h.msg_id=m.id)
    ORDER BY m.id DESC LIMIT 100
  `).all(req.params.groupId, kw, req.userId, Number(req.params.groupId), req.userId);
  list.forEach(m => { if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]'; });
  res.json(list);
});

// 删除单条（语义如实标注：只能删自己发的，物理删除——双方都不再可见；(23) 起删除实时广播，
// 对方与自己其他在线设备立即同步移除，不再是「删了对方还留着/换设备又冒出来」）
router.delete('/private/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id=?').get(req.params.id);
  // (24) 越权统一口径：不存在与无权同响应「无权访问该资源」，并计入越权检测
  if (!m || m.from_id !== req.userId) return require('../utils/sec24').denyResource(req, res, 'DELETE /messages/private/:id', req.params.id);
  if (['image', 'video', 'file'].includes(m.type)) require('../utils/file').deleteUploadFile(m.content);
  db.prepare('DELETE FROM messages WHERE id=?').run(m.id);
  try {
    const io = require('../utils/io').getIo();
    if (io) {
      const ev = { kind: 'private', id: m.id, from: m.from_id, to: m.to_id };
      io.to('room:user:' + m.to_id).emit('message:deleted', ev);
      io.to('room:user:' + m.from_id).emit('message:deleted', ev);
    }
  } catch {}
  res.json({ ok: true });
});

// 清空与某人的会话：仅对自己软清空（chat_clears），不得物理删除对方记录
router.delete('/private/conversation/:uid', (req, res) => {
  const peer = Number(req.params.uid);
  if (!Number.isInteger(peer) || peer <= 0) return res.status(400).json({ msg: '参数不对' });
  db.prepare(`INSERT INTO chat_clears(user_id, conv_kind, conv_id, cleared_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_kind, conv_id) DO UPDATE SET cleared_at=excluded.cleared_at`)
    .run(req.userId, 'private', peer, Date.now());
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + req.userId).emit('conversation:cleared', { peer });
  } catch {}
  res.json({ ok: true });
});

module.exports = router;
