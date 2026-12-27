/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (35) 本轮后端：K 私信限制（服务端强制）/ L 弹幕设置云端保存 / I 视频分享卡片 + 播放校验 + 分享记录
   私信限制规则（用户 2026-12-06 定）：非好友且非互相关注时，A 每天只能给 B 发 1 条私信；
   发送成功落当日标记，当日再发拒绝（code=DM_LIMIT）；对方回关（互关成立）即时解除；好友不受限；
   每日按 Asia/Shanghai 日期键自然失效，无批量任务。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('comments', 'ctype', "TEXT DEFAULT 'text'");       // text | voice | danmaku（与 media_type 正交：媒体形态）
addCol('users', 'dm_settings35', "TEXT DEFAULT ''");      // 弹幕设置 JSON（按账号云端保存）
addCol('moments', 'labels35', "TEXT DEFAULT '[]'");       // 透明文字标签元数据 [{text,x,y,scale,rot,color}]
addCol('moments', 'filter35', "TEXT DEFAULT ''");         // 滤镜预设名（CSS filter，展示端同名渲染）

db.exec(`
CREATE TABLE IF NOT EXISTS dm_daily_marks (
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, day TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(from_id, to_id, day)
);
CREATE TABLE IF NOT EXISTS video_shares35 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  moment_id INTEGER NOT NULL, msg_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vshares_from ON video_shares35(from_id, id);
`);

/* ---------------- K. 私信限制 ---------------- */
function dayKey() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); } // Asia/Shanghai 日期
function isFriend(a, b) {
  return !!db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(a, b, b, a);
}
function isMutualFollow(a, b) {
  const ab = db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(a, b);
  const ba = db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(b, a);
  return !!(ab && ba);
}
function dmExempt(fromId, toId) { return fromId === toId || isFriend(fromId, toId) || isMutualFollow(fromId, toId); }
function checkDmLimit(fromId, toId) {
  if (dmExempt(fromId, toId)) return { limited: false, exempt: true };
  const m = db.prepare('SELECT from_id FROM dm_daily_marks WHERE from_id=? AND to_id=? AND day=?').get(fromId, toId, dayKey());
  return { limited: !!m, exempt: false };
}
function markDmSent(fromId, toId) {
  if (dmExempt(fromId, toId)) return;
  try { db.prepare('INSERT OR IGNORE INTO dm_daily_marks(from_id, to_id, day, created_at) VALUES (?,?,?,?)').run(fromId, toId, dayKey(), Date.now()); } catch {}
}
router.get('/dm-status/:uid', (req, res) => {
  const to = Number(req.params.uid);
  if (!to) return res.status(400).json({ msg: '参数错误' });
  const r = checkDmLimit(req.userId, to);
  const gate = require('../utils/dm-privacy').canDm(req.userId, to);
  res.json({ limited: r.limited, exempt: r.exempt, friend: isFriend(req.userId, to), mutual: isMutualFollow(req.userId, to),
    dm_scope: gate.scope, can_dm: gate.ok, dm_code: gate.ok ? '' : gate.code, dm_msg: gate.ok ? '' : gate.msg });
});

/* ---------------- L. 弹幕设置（云端按账号保存） ---------------- */
const DM_DEFAULTS = { enabled: true, onlyMe: false, density: 2, blockWords: [], receiveOthers: true };
function readDmSettings(uid) {
  try {
    const u = db.prepare('SELECT dm_settings35 FROM users WHERE id=?').get(uid);
    if (u && u.dm_settings35) return { ...DM_DEFAULTS, ...JSON.parse(u.dm_settings35) };
  } catch {}
  return { ...DM_DEFAULTS };
}
router.get('/dm-settings', (req, res) => res.json({ settings: readDmSettings(req.userId) }));
router.post('/dm-settings', (req, res) => {
  const b = req.body || {};
  const s = {
    enabled: b.enabled !== false,
    onlyMe: !!b.onlyMe,
    density: [1, 2, 3].includes(Number(b.density)) ? Number(b.density) : 2,
    blockWords: Array.isArray(b.blockWords) ? b.blockWords.map(w => String(w).trim().slice(0, 20)).filter(Boolean).slice(0, 30)
      : String(b.blockWords || '').split(/[,，]/).map(w => w.trim().slice(0, 20)).filter(Boolean).slice(0, 30),
    receiveOthers: b.receiveOthers !== false,
  };
  db.prepare('UPDATE users SET dm_settings35=? WHERE id=?').run(JSON.stringify(s), req.userId);
  res.json({ ok: true, settings: s });
});

/* ---------------- I. 视频分享卡片 ---------------- */
function momentVideo(m) {
  try { const v = JSON.parse(m.videos || '[]'); return Array.isArray(v) && v[0] ? String(v[0]) : ''; } catch { return ''; }
}
function canViewMoment(viewer, m) {
  if (!m) return false;
  if (m.user_id === viewer) return true;
  if (m.visibility === 'private') return false;
  if (m.visibility === 'friends' || m.visibility === 'followers') {
    if (isFriend(viewer, m.user_id)) return true;
    if (m.visibility === 'followers') {
      const f = db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(viewer, m.user_id);
      if (f) return true;
    }
    return false;
  }
  const blk = db.prepare('SELECT id FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(viewer, m.user_id, m.user_id, viewer);
  return !blk;
}
function shareCardPayload(m) {
  const author = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(m.user_id);
  let labels = []; try { labels = JSON.parse(m.labels35 || '[]'); } catch {}
  return {
    video_id: m.id, cover: m.cover || '', title: (m.title || m.content || '').slice(0, 80),
    author: author ? author.username : '', author_id: m.user_id, author_avatar: author ? author.avatar : '',
    video: momentVideo(m), filter: m.filter35 || '', labels,
  };
}
router.post('/share-video', (req, res) => {
  const to = Number(req.body.toId || req.body.to), mid = Number(req.body.momentId || req.body.video_id);
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(mid);
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  if (!momentVideo(m)) return res.status(400).json({ msg: '该作品没有视频' });
  if (to !== req.userId && !isFriend(req.userId, to)) return res.status(403).json({ msg: '只能分享给好友' });
  if (m.visibility === 'private' && m.user_id !== req.userId) return res.status(403).json({ msg: '该视频为私密，无法查看' });
  const payload = shareCardPayload(m);
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, to, 'video_card', JSON.stringify(payload), Date.now());
  const msgId = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO video_shares35(from_id, to_id, moment_id, msg_id, created_at) VALUES (?,?,?,?,?)').run(req.userId, to, mid, msgId, Date.now());
  try {
    const io = require('../utils/io').getIo();
    const row = db.prepare('SELECT * FROM messages WHERE id=?').get(msgId);
    if (io && row) { io.to('room:user:' + to).emit('private:new', row); io.to('room:user:' + req.userId).emit('private:echo', row); }
  } catch {}
  res.json({ ok: true, msg_id: msgId });
});
/* 分享记录（云端留存，换设备可见） */
router.get('/my-shares', (req, res) => {
  const rows = db.prepare(`SELECT s.id, s.moment_id, s.to_id, s.created_at, u.username AS to_name, m.title, m.content, m.cover
    FROM video_shares35 s LEFT JOIN users u ON u.id=s.to_id LEFT JOIN moments m ON m.id=s.moment_id
    WHERE s.from_id=? ORDER BY s.id DESC LIMIT 100`).all(req.userId);
  res.json({ shares: rows });
});
/* 卡片点开播放：服务端校验可见性，私密作品明确拒绝 */
router.get('/video/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(Number(req.params.id));
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  if (!canViewMoment(req.userId, m)) return res.json({ playable: false, private: m.visibility === 'private', msg: '该视频为私密，无法查看' });
  const p = shareCardPayload(m);
  const likeRow = db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(m.id);
  const cmtRow = db.prepare("SELECT COUNT(*) c FROM comments WHERE target_type='moment' AND target_id=?").get(m.id);
  res.json({ playable: true, ...p, likeCount: likeRow.c, commentCount: cmtRow.c });
});

/* ---------------- K. 个人主页浮层补充数据 ---------------- */
router.get('/profile-extra/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const u = db.prepare('SELECT id, username, avatar, custom_id, signature, cover, region, role, vip_level, vip_until, eq_car, eq_entrance, interests, gender, age FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const nowMs = Date.now();
  const vipActive = (u.vip_until || 0) > nowMs;
  res.json({
    user: { id: u.id, username: u.username, avatar: u.avatar, custom_id: u.custom_id, signature: u.signature, cover: u.cover, region: u.region, role: u.role, gender: u.gender, age: u.age },
    is_vip: vipActive && (u.vip_level || 0) >= 1, is_svip: vipActive && (u.vip_level || 0) >= 2,
    eq_car: u.eq_car || '', eq_entrance: u.eq_entrance || '',
    interests: String(u.interests || '').split(/[,，、\s]+/).filter(Boolean).slice(0, 12),
    is_friend: isFriend(req.userId, uid), mutual: isMutualFollow(req.userId, uid),
    dm_scope: require('../utils/dm-privacy').scopeOf(uid),
    can_dm: uid === req.userId ? true : require('../utils/dm-privacy').canDm(req.userId, uid).ok,
    dm: uid === req.userId ? { limited: false, exempt: true } : checkDmLimit(req.userId, uid),
  });
});
router.get('/follow-list/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const kind = req.query.kind === 'followers' ? 'followers' : 'following';
  const rows = kind === 'following'
    ? db.prepare('SELECT u.id, u.username, u.avatar, u.signature FROM follows f LEFT JOIN users u ON u.id=f.followee_id WHERE f.follower_id=? ORDER BY f.id DESC LIMIT 200').all(uid)
    : db.prepare('SELECT u.id, u.username, u.avatar, u.signature FROM follows f LEFT JOIN users u ON u.id=f.follower_id WHERE f.followee_id=? ORDER BY f.id DESC LIMIT 200').all(uid);
  res.json({ list: rows });
});
function parseArr35(s) { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
router.get('/profile-tabs/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const tab = ['works', 'liked', 'favorites', 'history'].includes(req.query.tab) ? req.query.tab : 'works';
  let rows = [];
  if (tab === 'history') {
    /* (38·I) 历史 Tab：观看历史仅本人可见（同收藏口径）；已删作品 JOIN 不到自动剔除 */
    if (uid !== req.userId) return res.json({ items: [], private: true });
    rows = db.prepare(`SELECT m.* FROM watch_history38 h JOIN moments m ON m.id=h.moment_id WHERE h.user_id=? ORDER BY h.watched_at DESC LIMIT 60`).all(uid)
      .filter(m => canViewMoment(req.userId, m));
  } else if (tab === 'works') {
    rows = db.prepare('SELECT * FROM moments WHERE user_id=? ORDER BY pinned DESC, id DESC LIMIT 60').all(uid)
      .filter(m => canViewMoment(req.userId, m));
  } else if (tab === 'liked') {
    rows = db.prepare(`SELECT m.* FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE ml.user_id=? ORDER BY ml.id DESC LIMIT 60`).all(uid)
      .filter(m => canViewMoment(req.userId, m));
  } else {
    if (uid !== req.userId) return res.json({ items: [], private: true }); // 收藏仅本人可见
    const favs = db.prepare("SELECT ref_id, snapshot FROM favorites WHERE user_id=? AND kind='moment' ORDER BY id DESC LIMIT 60").all(uid);
    const ids = favs.map(f => f.ref_id);
    if (ids.length) {
      const map = {};
      db.prepare(`SELECT * FROM moments WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).forEach(m => { map[m.id] = m; });
      rows = ids.map(id => map[id]).filter(Boolean);
    }
  }
  const items = rows.map(m => ({
    id: m.id, cover: m.cover || parseArr35(m.images)[0] || '', has_video: !!parseArr35(m.videos)[0],
    is_live: !!m.live_video, title: (m.title || m.content || '').slice(0, 40),
    plays: (() => { try { return db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='watch'").get(m.id).c; } catch { return 0; } })(),
  }));
  res.json({ items });
});

module.exports = router;
module.exports.dm = { checkDmLimit, markDmSent, dmExempt, dayKey };
