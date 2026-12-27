/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (16) 轮 f38：后端群体系——群资料/公告/群内昵称与免打扰/专属头衔/权限开关/
   定时禁言 mute2/群主转让/二维码入群/群机器人（欢迎语+关键词）/群话题/群收藏/群背景/成员上限。
   成员上限 helper 在 utils/groupcap.js，入群欢迎流程在 utils/groupwelcome.js（与 groups.js 共用）。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { hashQrToken } = require('../utils/token-hash1290');
const { auth } = require('../middleware/auth');
const { vipLevel } = require('../utils/vip');
const { capError } = require('../utils/groupcap');
const { welcomeJoin, insertGroupMsg, emitGroupMsg } = require('../utils/groupwelcome');

const router = express.Router();
router.use(auth);

/* ---------------- 加列 / 建表（幂等，addCol 风格） ---------------- */
const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
// groups
addCol('groups', 'intro', "TEXT DEFAULT ''");
addCol('groups', 'bg_url', "TEXT DEFAULT ''");
addCol('groups', 'bg_blur', 'INTEGER DEFAULT 8');
addCol('groups', 'bg_opacity', 'REAL DEFAULT 0.85');
addCol('groups', 'robot_on', 'INTEGER DEFAULT 0');
addCol('groups', 'robot_welcome', "TEXT DEFAULT ''");
addCol('groups', 'robot_keywords', "TEXT DEFAULT '[]'");
addCol('groups', 'perm_upload', 'INTEGER DEFAULT 1');
addCol('groups', 'perm_invite', 'INTEGER DEFAULT 1');
addCol('groups', 'qr_token', "TEXT DEFAULT ''");
addCol('groups', 'qr_expires', 'INTEGER DEFAULT 0');
addCol('groups', 'transfer_to', 'INTEGER DEFAULT 0');
// group_members
addCol('group_members', 'nickname', "TEXT DEFAULT ''");
addCol('group_members', 'title', "TEXT DEFAULT ''");
addCol('group_members', 'title_gold', 'INTEGER DEFAULT 0');
addCol('group_members', 'dnd_mode', "TEXT DEFAULT 'off'");
addCol('group_members', 'dnd_start', 'INTEGER DEFAULT 1320');
addCol('group_members', 'dnd_end', 'INTEGER DEFAULT 480');
addCol('group_members', 'block_atall', 'INTEGER DEFAULT 0');
addCol('group_members', 'hide_preview', 'INTEGER DEFAULT 0');
addCol('group_members', 'sound', "TEXT DEFAULT ''");
// official 旗标由 certify.js 加列（users.official）；这里防御性补一次，保证 hub 独立可用
addCol('users', 'official', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS group_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, content TEXT DEFAULT '',
  popup INTEGER DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, name TEXT NOT NULL,
  created_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_topic_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, topic_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  content TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  msg_id INTEGER NOT NULL, snapshot TEXT DEFAULT '', created_at INTEGER NOT NULL,
  UNIQUE(group_id, msg_id)
);
CREATE INDEX IF NOT EXISTS idx_gann_group ON group_announcements(group_id, id);
CREATE INDEX IF NOT EXISTS idx_gtopic_group ON group_topics(group_id, id);
CREATE INDEX IF NOT EXISTS idx_gtopic_posts ON group_topic_posts(topic_id, id);
CREATE INDEX IF NOT EXISTS idx_gfav_group ON group_favorites(group_id, id);
`);

/* ---------------- 通用校验 ---------------- */
const now = () => Date.now();
function getGroup(id) { return db.prepare('SELECT * FROM groups WHERE id=?').get(Number(id)); }
function memberOf(gid, uid) { return db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(Number(gid), uid) || null; }
function needMember(req, res) {
  const g = getGroup(req.params.id);
  if (!g) { res.status(404).json({ msg: '群不存在' }); return null; }
  const me = memberOf(g.id, req.userId);
  if (!me) { res.status(403).json({ msg: '你不在群内' }); return null; }
  return { g, me };
}
function needAdmin(req, res) {
  const ctx = needMember(req, res);
  if (!ctx) return null;
  if (ctx.me.role !== 'owner' && ctx.me.role !== 'admin') { res.status(403).json({ msg: '无权限' }); return null; }
  return ctx;
}
function needOwner(req, res) {
  const ctx = needMember(req, res);
  if (!ctx) return null;
  if (ctx.me.role !== 'owner') { res.status(403).json({ msg: '仅群主可操作' }); return null; }
  return ctx;
}
function parseKeywords(g) { try { const a = JSON.parse(g.robot_keywords || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
function levelOf(count) { return Math.min(10, 1 + Math.floor(count / 50)); }
const clampInt = (v, min, max, dft) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dft; };

/* ---------------- 群 Hub ---------------- */
router.get('/groups/:id/hub', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const { g, me } = ctx;
  const count = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(g.id).c;
  const members = db.prepare(`
    SELECT gm.user_id, gm.role, gm.nickname, gm.title, gm.title_gold, gm.muted,
      u.username, u.avatar, u.official,
      (SELECT until FROM group_mutes gmu WHERE gmu.group_id=gm.group_id AND gmu.user_id=gm.user_id) AS mute_until
    FROM group_members gm LEFT JOIN users u ON u.id=gm.user_id
    WHERE gm.group_id=? ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at
  `).all(g.id).map(m => ({
    user_id: m.user_id, role: m.role, username: m.username || '', avatar: m.avatar || '',
    nickname: m.nickname || '', title: m.title || '', title_gold: m.title_gold || 0,
    muted: m.muted || 0, mute_until: (m.mute_until && m.mute_until > now()) ? m.mute_until : 0,
    vip_level: vipLevel(m.user_id), official: m.official || 0,
  }));
  const announcements = db.prepare('SELECT * FROM group_announcements WHERE group_id=? ORDER BY id DESC LIMIT 20').all(g.id);
  const isAdmin = me.role === 'owner' || me.role === 'admin';
  const robot = { on: g.robot_on || 0, welcome: g.robot_welcome || '' };
  if (isAdmin) robot.keywords = parseKeywords(g);
  res.json({
    ok: true,
    group: { ...g, member_count: count, level: levelOf(count) },
    members,
    my: {
      role: me.role, nickname: me.nickname || '', dnd_mode: me.dnd_mode || 'off',
      dnd_start: me.dnd_start != null ? me.dnd_start : 1320, dnd_end: me.dnd_end != null ? me.dnd_end : 480,
      block_atall: me.block_atall || 0, hide_preview: me.hide_preview || 0, sound: me.sound || '',
    },
    announcements,
    robot,
    transfer_to: g.transfer_to || 0,
  });
});

/* ---------------- 群资料 ---------------- */
router.put('/groups/:id/profile', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  const { g } = ctx;
  const { name, intro, avatar } = req.body || {};
  if (avatar !== undefined && !require('../utils/avatar-url').isSafeAvatarUrl(avatar)) return res.status(400).json({ msg: '群头像链接不合法' });
  db.prepare('UPDATE groups SET name=?, intro=?, avatar=? WHERE id=?').run(
    name !== undefined ? String(name).slice(0, 40) : g.name,
    intro !== undefined ? String(intro).slice(0, 500) : (g.intro || ''),
    avatar !== undefined ? String(avatar).slice(0, 500) : g.avatar,
    g.id
  );
  res.json({ ok: true, group: getGroup(g.id) });
});

/* ---------------- 群公告（多条版；最新一条同步回 groups.announcement 兼容旧前端） ---------------- */
router.post('/groups/:id/announcements', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  const content = String((req.body || {}).content || '').trim().slice(0, 1000);
  if (!content) return res.status(400).json({ msg: '公告内容不能为空' });
  const info = db.prepare('INSERT INTO group_announcements (group_id, content, popup, created_by, created_at) VALUES (?,?,?,?,?)')
    .run(ctx.g.id, content, req.body.popup ? 1 : 0, req.userId, now());
  db.prepare('UPDATE groups SET announcement=? WHERE id=?').run(content, ctx.g.id);
  res.json({ ok: true, announcement: db.prepare('SELECT * FROM group_announcements WHERE id=?').get(Number(info.lastInsertRowid)) });
});
router.get('/groups/:id/announcements', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  res.json({ ok: true, list: db.prepare('SELECT * FROM group_announcements WHERE group_id=? ORDER BY id DESC LIMIT 50').all(ctx.g.id) });
});
router.delete('/groups/:id/announcements/:aid', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  db.prepare('DELETE FROM group_announcements WHERE id=? AND group_id=?').run(Number(req.params.aid), ctx.g.id);
  // 删除后把剩余最新一条同步回 groups.announcement（没有则清空）
  const latest = db.prepare('SELECT content FROM group_announcements WHERE group_id=? ORDER BY id DESC LIMIT 1').get(ctx.g.id);
  db.prepare('UPDATE groups SET announcement=? WHERE id=?').run(latest ? latest.content : '', ctx.g.id);
  res.json({ ok: true });
});

/* ---------------- 我的群设置（群内昵称/免打扰/@全体屏蔽等） ---------------- */
router.put('/groups/:id/me', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const b = req.body || {};
  const sets = [], vals = [];
  if (b.nickname !== undefined) { sets.push('nickname=?'); vals.push(String(b.nickname).slice(0, 30)); }
  if (b.dnd_mode !== undefined) {
    // 三态：off 正常 / atonly 只接收@我 / scheduled 定时（前端 f38 面板口径；'on' 兼容映射 atonly）
    const mode = String(b.dnd_mode) === 'on' ? 'atonly' : String(b.dnd_mode);
    if (!['off', 'atonly', 'scheduled'].includes(mode)) return res.status(400).json({ msg: 'dnd_mode 非法' });
    sets.push('dnd_mode=?'); vals.push(mode);
  }
  // dnd_start/end 兼容分钟整数与 "HH:MM" 字符串（前端 time 输入框），统一存分钟
  const toMin = (v, dft) => {
    if (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v)) { const [h, m] = v.split(':').map(Number); return Math.min(1439, h * 60 + m); }
    return clampInt(v, 0, 1439, dft);
  };
  if (b.dnd_start !== undefined) { sets.push('dnd_start=?'); vals.push(toMin(b.dnd_start, 1320)); }
  if (b.dnd_end !== undefined) { sets.push('dnd_end=?'); vals.push(toMin(b.dnd_end, 480)); }
  if (b.block_atall !== undefined) { sets.push('block_atall=?'); vals.push(b.block_atall ? 1 : 0); }
  if (b.hide_preview !== undefined) { sets.push('hide_preview=?'); vals.push(b.hide_preview ? 1 : 0); }
  if (b.sound !== undefined) { sets.push('sound=?'); vals.push(String(b.sound).slice(0, 200)); }
  if (!sets.length) return res.status(400).json({ msg: '没有要改的内容' });
  vals.push(ctx.g.id, req.userId);
  db.prepare(`UPDATE group_members SET ${sets.join(',')} WHERE group_id=? AND user_id=?`).run(...vals);
  res.json({ ok: true, my: memberOf(ctx.g.id, req.userId) });
});

/* ---------------- 专属头衔（仅群主；鎏金需群主 SVIP） ---------------- */
router.post('/groups/:id/title', (req, res) => {
  const ctx = needOwner(req, res); if (!ctx) return;
  const target = memberOf(ctx.g.id, Number((req.body || {}).userId));
  if (!target) return res.status(404).json({ msg: '对方不在群内' });
  const gold = req.body.gold ? 1 : 0;
  if (gold && vipLevel(req.userId) < 2) return res.status(403).json({ msg: '鎏金头衔需要群主开通 SVIP' });
  db.prepare('UPDATE group_members SET title=?, title_gold=? WHERE group_id=? AND user_id=?')
    .run(String(req.body.title || '').slice(0, 20), gold, ctx.g.id, target.user_id);
  res.json({ ok: true });
});

/* ---------------- 群权限开关（仅群主） ---------------- */
router.post('/groups/:id/perms', (req, res) => {
  const ctx = needOwner(req, res); if (!ctx) return;
  const b = req.body || {};
  const sets = [], vals = [];
  if (b.perm_upload !== undefined) { sets.push('perm_upload=?'); vals.push(b.perm_upload ? 1 : 0); }
  if (b.perm_invite !== undefined) { sets.push('perm_invite=?'); vals.push(b.perm_invite ? 1 : 0); }
  if (!sets.length) return res.status(400).json({ msg: '没有要改的内容' });
  vals.push(ctx.g.id);
  db.prepare(`UPDATE groups SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json({ ok: true, group: getGroup(ctx.g.id) });
});

/* ---------------- 定时禁言 mute2（权限矩阵同 kick） ---------------- */
router.post('/groups/:id/mute2', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  const { g, me } = ctx;
  const target = memberOf(g.id, Number((req.body || {}).userId));
  if (!target) return res.status(404).json({ msg: '对方不在群内' });
  if (target.role === 'owner') return res.status(403).json({ msg: '不能禁言群主' });
  if (target.role === 'admin' && me.role !== 'owner') return res.status(403).json({ msg: '管理员不能禁言管理员' });
  const minutes = Math.floor(Number(req.body.minutes));
  if (!Number.isFinite(minutes)) return res.status(400).json({ msg: 'minutes 非法' });
  if (minutes === 0) {
    db.prepare('DELETE FROM group_mutes WHERE group_id=? AND user_id=?').run(g.id, target.user_id);
    db.prepare('UPDATE group_members SET muted=0 WHERE group_id=? AND user_id=?').run(g.id, target.user_id);
    return res.json({ ok: true, muted: 0, mute_until: 0 });
  }
  if (minutes === -1) {
    db.prepare('DELETE FROM group_mutes WHERE group_id=? AND user_id=?').run(g.id, target.user_id);
    db.prepare('UPDATE group_members SET muted=1 WHERE group_id=? AND user_id=?').run(g.id, target.user_id);
    return res.json({ ok: true, muted: 1, mute_until: 0 });
  }
  if (minutes < 0) return res.status(400).json({ msg: 'minutes 非法' });
  const until = now() + minutes * 60000;
  db.prepare('INSERT INTO group_mutes (group_id, user_id, until) VALUES (?,?,?) ON CONFLICT(group_id, user_id) DO UPDATE SET until=excluded.until')
    .run(g.id, target.user_id, until);
  db.prepare('UPDATE group_members SET muted=0 WHERE group_id=? AND user_id=?').run(g.id, target.user_id);
  res.json({ ok: true, muted: 0, mute_until: until });
});

/* ---------------- 群主转让 ---------------- */
router.post('/groups/:id/transfer', (req, res) => {
  const ctx = needOwner(req, res); if (!ctx) return;
  const target = memberOf(ctx.g.id, Number((req.body || {}).userId));
  if (!target) return res.status(400).json({ msg: '对方必须是群成员' });
  if (target.user_id === req.userId) return res.status(400).json({ msg: '不能转让给自己' });
  db.prepare('UPDATE groups SET transfer_to=? WHERE id=?').run(target.user_id, ctx.g.id);
  res.json({ ok: true, transfer_to: target.user_id });
});
router.post('/groups/:id/transfer/respond', (req, res) => {
  const g = getGroup(req.params.id);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  if ((g.transfer_to || 0) !== req.userId) return res.status(403).json({ msg: '没有待你确认的转让' });
  if (!req.body || !req.body.accept) {
    db.prepare('UPDATE groups SET transfer_to=0 WHERE id=?').run(g.id);
    return res.json({ ok: true, accepted: false });
  }
  const target = memberOf(g.id, req.userId);
  if (!target) return res.status(400).json({ msg: '你已不在群内' });
  db.prepare("UPDATE group_members SET role='member' WHERE group_id=? AND user_id=?").run(g.id, g.owner_id);
  db.prepare("UPDATE group_members SET role='owner' WHERE group_id=? AND user_id=?").run(g.id, req.userId);
  db.prepare('UPDATE groups SET owner_id=?, transfer_to=0 WHERE id=?').run(req.userId, g.id);
  const u = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  const row = insertGroupMsg(g.id, 0, 'system', `${u ? u.username : '新群主'} 成为新群主`);
  emitGroupMsg(g.id, row, '', '');
  res.json({ ok: true, accepted: true, owner_id: req.userId });
});

/* ---------------- 群二维码 ---------------- */
router.post('/groups/:id/qr', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  const days = clampInt((req.body || {}).days, 1, 365, 7);
  const token = crypto.randomBytes(16).toString('hex');
  const expires = now() + days * 86400000;
  db.prepare('UPDATE groups SET qr_token=?, qr_expires=? WHERE id=?').run(hashQrToken(token), expires, ctx.g.id); /* 只存哈希 */
  res.json({ ok: true, token, code: token, expires });
});
const joinCodeHits1301 = new Map(); /* fix1301 邀请码入群防爆破：单用户 1 分钟最多试 10 次 */
router.post('/join-by-code', (req, res) => {
  const nowMs = Date.now();
  const hits = (joinCodeHits1301.get(req.userId) || []).filter(t => nowMs - t < 60000);
  if (hits.length >= 10) return res.status(429).json({ msg: '尝试太频繁，请 1 分钟后再试' });
  hits.push(nowMs); joinCodeHits1301.set(req.userId, hits);
  const code = String((req.body || {}).code || (req.body || {}).token || '').trim();
  if (!code) return res.status(400).json({ msg: '缺少二维码 code' });
  let g = db.prepare('SELECT * FROM groups WHERE qr_token=?').get(hashQrToken(code));
  if (!g) { g = db.prepare('SELECT * FROM groups WHERE qr_token=?').get(code); if (g) { try { db.prepare('UPDATE groups SET qr_token=? WHERE id=?').run(hashQrToken(code), g.id); } catch {} } }
  if (!g) return res.status(404).json({ msg: '二维码无效' });
  if (!g.qr_expires || g.qr_expires <= now()) return res.status(400).json({ msg: '二维码已过期' });
  if (memberOf(g.id, req.userId)) return res.status(400).json({ msg: '你已在群内' });
  const capErr = capError(g);
  if (capErr) return res.status(400).json({ msg: capErr });
  db.prepare('INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?,?,?,?)')
    .run(g.id, req.userId, 'member', now());
  welcomeJoin(g.id, req.userId);
  res.json({ ok: true, joined: true, group_id: g.id, group: getGroup(g.id) });
});

/* ---------------- 群机器人设置 ---------------- */
router.put('/groups/:id/robot', (req, res) => {
  const ctx = needAdmin(req, res); if (!ctx) return;
  const b = req.body || {};
  let keywords = parseKeywords(ctx.g);
  if (b.keywords !== undefined) {
    if (!Array.isArray(b.keywords)) return res.status(400).json({ msg: 'keywords 必须是数组' });
    if (b.keywords.length > 20) return res.status(400).json({ msg: '关键词最多 20 条' });
    keywords = b.keywords.map(it => ({
      k: String((it && it.k) || '').slice(0, 20),
      r: String((it && it.r) || '').slice(0, 200),
    })).filter(it => it.k);
  }
  db.prepare('UPDATE groups SET robot_on=?, robot_welcome=?, robot_keywords=? WHERE id=?').run(
    b.on !== undefined ? (b.on ? 1 : 0) : (ctx.g.robot_on || 0),
    b.welcome !== undefined ? String(b.welcome).slice(0, 500) : (ctx.g.robot_welcome || ''),
    JSON.stringify(keywords),
    ctx.g.id
  );
  const g2 = getGroup(ctx.g.id);
  res.json({ ok: true, robot: { on: g2.robot_on || 0, welcome: g2.robot_welcome || '', keywords: parseKeywords(g2) } });
});

/* ---------------- 群话题 ---------------- */
router.post('/groups/:id/topics', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const name = String((req.body || {}).name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ msg: '话题名必填' });
  const info = db.prepare('INSERT INTO group_topics (group_id, name, created_by, created_at) VALUES (?,?,?,?)')
    .run(ctx.g.id, name, req.userId, now());
  res.json({ ok: true, topic: db.prepare('SELECT * FROM group_topics WHERE id=?').get(Number(info.lastInsertRowid)) });
});
router.get('/groups/:id/topics', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const list = db.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM group_topic_posts p WHERE p.topic_id=t.id) AS post_count,
      u.username AS creator_name
    FROM group_topics t LEFT JOIN users u ON u.id=t.created_by
    WHERE t.group_id=? ORDER BY t.id DESC LIMIT 100
  `).all(ctx.g.id);
  res.json({ ok: true, list });
});
function topicCtx(req, res) {
  const t = db.prepare('SELECT * FROM group_topics WHERE id=?').get(Number(req.params.tid));
  if (!t) { res.status(404).json({ msg: '话题不存在' }); return null; }
  if (!memberOf(t.group_id, req.userId)) { res.status(403).json({ msg: '你不在群内' }); return null; }
  return t;
}
router.post('/topics/:tid/posts', (req, res) => {
  const t = topicCtx(req, res); if (!t) return;
  const content = String((req.body || {}).content || '').trim().slice(0, 2000);
  if (!content) return res.status(400).json({ msg: '内容不能为空' });
  const info = db.prepare('INSERT INTO group_topic_posts (topic_id, user_id, content, created_at) VALUES (?,?,?,?)')
    .run(t.id, req.userId, content, now());
  res.json({ ok: true, post: db.prepare('SELECT * FROM group_topic_posts WHERE id=?').get(Number(info.lastInsertRowid)) });
});
router.get('/topics/:tid/posts', (req, res) => {
  const t = topicCtx(req, res); if (!t) return;
  const list = db.prepare(`
    SELECT p.*, u.username, u.avatar FROM group_topic_posts p LEFT JOIN users u ON u.id=p.user_id
    WHERE p.topic_id=? ORDER BY p.id ASC LIMIT 200
  `).all(t.id);
  res.json({ ok: true, list });
});

/* ---------------- 群收藏 ---------------- */
router.post('/groups/:id/favorites', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const msg = db.prepare('SELECT * FROM messages_group WHERE id=? AND group_id=?').get(Number((req.body || {}).msgId), ctx.g.id);
  if (!msg) return res.status(404).json({ msg: '消息不存在' });
  let fromName = '';
  if (msg.from_id) { const u = db.prepare('SELECT username FROM users WHERE id=?').get(msg.from_id); fromName = u ? u.username : ''; }
  const snapshot = JSON.stringify({ from_name: fromName, type: msg.type, content: msg.content || '' });
  db.prepare('INSERT OR IGNORE INTO group_favorites (group_id, user_id, msg_id, snapshot, created_at) VALUES (?,?,?,?,?)')
    .run(ctx.g.id, req.userId, msg.id, snapshot, now());
  const fav = db.prepare('SELECT * FROM group_favorites WHERE group_id=? AND msg_id=?').get(ctx.g.id, msg.id);
  res.json({ ok: true, favorite: fav });
});
router.get('/groups/:id/favorites', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const list = db.prepare(`
    SELECT f.*, u.username AS fav_by_name FROM group_favorites f LEFT JOIN users u ON u.id=f.user_id
    WHERE f.group_id=? ORDER BY f.id DESC LIMIT 100
  `).all(ctx.g.id).map(f => { let snap = {}; try { snap = JSON.parse(f.snapshot || '{}'); } catch {} return { ...f, snapshot: snap }; });
  res.json({ ok: true, list });
});
router.delete('/groups/:id/favorites/:fid', (req, res) => {
  const ctx = needMember(req, res); if (!ctx) return;
  const fav = db.prepare('SELECT * FROM group_favorites WHERE id=? AND group_id=?').get(Number(req.params.fid), ctx.g.id);
  if (!fav) return res.status(404).json({ msg: '收藏不存在' });
  if (fav.user_id !== req.userId && ctx.me.role !== 'owner' && ctx.me.role !== 'admin') {
    return res.status(403).json({ msg: '只能删除自己的收藏' });
  }
  db.prepare('DELETE FROM group_favorites WHERE id=?').run(fav.id);
  res.json({ ok: true });
});

/* ---------------- 群背景（仅群主） ---------------- */
router.put('/groups/:id/bg', (req, res) => {
  const ctx = needOwner(req, res); if (!ctx) return;
  const b = req.body || {};
  const blur = clampInt(b.blur, 0, 30, ctx.g.bg_blur != null ? ctx.g.bg_blur : 8);
  let opacity = Number(b.opacity);
  if (!Number.isFinite(opacity)) opacity = ctx.g.bg_opacity != null ? ctx.g.bg_opacity : 0.85;
  opacity = Math.min(1, Math.max(0, opacity));
  db.prepare('UPDATE groups SET bg_url=?, bg_blur=?, bg_opacity=? WHERE id=?').run(
    b.url !== undefined ? String(b.url).slice(0, 500) : (ctx.g.bg_url || ''), blur, opacity, ctx.g.id);
  res.json({ ok: true, group: getGroup(ctx.g.id) });
});

module.exports = router;
