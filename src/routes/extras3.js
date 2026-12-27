/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 扩展功能三：好友推荐 / 群文件柜 / 动态编辑 / 评论点赞 / 私密相册
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

/* ---------- 可能认识的人（共同好友推荐） ---------- */
router.get('/recommend', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.avatar, u.signature, COUNT(*) mutual
    FROM friends f1
    JOIN friends f2 ON f2.user_id = f1.friend_id
    JOIN users u ON u.id = f2.friend_id
    WHERE f1.user_id = ? AND f2.friend_id != ?
      AND NOT EXISTS (SELECT 1 FROM friends fx WHERE fx.user_id = ? AND fx.friend_id = f2.friend_id)
      AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE bx.user_id = ? AND bx.blocked_id = f2.friend_id)
      AND u.status = 'active'
    GROUP BY f2.friend_id ORDER BY mutual DESC LIMIT 12
  `).all(req.userId, req.userId, req.userId, req.userId);
  // 共同好友不足时补上最新注册用户
  if (rows.length < 6) {
    const extra = db.prepare(`SELECT id, username, avatar, signature, 0 mutual FROM users
      WHERE id != ? AND status='active'
        AND NOT EXISTS (SELECT 1 FROM friends fx WHERE fx.user_id = ? AND fx.friend_id = users.id)
      ORDER BY id DESC LIMIT ?`).all(req.userId, req.userId, 6 - rows.length);
    const seen = new Set(rows.map(r => r.id));
    rows.push(...extra.filter(e => !seen.has(e.id)));
  }
  res.json(rows);
});

/* ---------- 群文件柜 ---------- */
router.get('/groups/:id/files', (req, res) => {
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(403).json({ msg: '不是群成员' });
  const rows = db.prepare(`SELECT mg.id, mg.type, mg.content, mg.file_name, mg.file_size, mg.created_at, u.username
    FROM messages_group mg JOIN users u ON u.id=mg.from_id
    WHERE mg.group_id=? AND mg.type IN ('file','video','image') AND mg.recalled=0
    ORDER BY mg.id DESC LIMIT 100`).all(req.params.id);
  res.json(rows);
});

/* ---------- 动态编辑 / 定位 ---------- */
/* v1.23.57 删除重复 moments PUT 死路由（title/敏感词已并入 moments.js 生效份；24h限制从未生效不引入） */

/* ---------- 评论点赞 ---------- */
db.exec(`CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(comment_id, user_id)
);`);
router.post('/comments/:cid/like', (req, res) => {
  const exist = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(req.params.cid, req.userId);
  if (exist) db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?').run(req.params.cid, req.userId);
  else db.prepare('INSERT INTO comment_likes(comment_id, user_id) VALUES (?,?)').run(req.params.cid, req.userId);
  const count = db.prepare('SELECT COUNT(*) c FROM comment_likes WHERE comment_id=?').get(req.params.cid).c;
  res.json({ liked: !exist, count });
});

/* ---------- 私密相册（保险箱令牌解锁） ---------- */
router.put('/albums/:id/private', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a || a.owner_id !== req.userId) return res.status(403).json({ msg: '只能设置自己的相册' });
  db.prepare('UPDATE albums SET is_private=?, visibility=? WHERE id=?').run(req.body.isPrivate ? 1 : 0, req.body.isPrivate ? 'private' : 'friends', a.id); // (v1.15.2) 双标记同步
  res.json({ ok: true });
});
function vaultTokenOk(req) {
  const t = req.headers['x-vault-token'];
  if (!t) return false;
  try { const p = jwt.verify(t, JWT_SECRET, { algorithms: ['HS256'] }); return p.vault && p.uid === req.userId && (!p.aud || p.aud === 'xiaochat-vault'); } catch { return false; }
}
router.get('/albums/:id/photos-guarded', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '相册不存在' });
  // (v1.15.2) 与 /photos 同一可见性：群相册查成员，个人私密（任一标记）仅主人+保险箱验证
  if (a.is_group) {
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内' });
  } else if (!require('../utils/album-privacy').canViewAlbum(req.userId, a)) {
    return res.status(403).json({ msg: '该相册未对你开放' });
  }
  if ((a.is_private || a.visibility === 'private') && !vaultTokenOk(req)) return res.status(401).json({ msg: '这是私密相册，请先在保险箱验证密码', needVault: true });
  const photos = db.prepare('SELECT * FROM photos WHERE album_id=? ORDER BY id DESC').all(a.id);
  res.json({ album: a, photos });
});

/* ---------- 全局搜索（好友/群/消息/动态一次搜完） ---------- */
/* (R4) 拼音索引懒回填：py_full 为空时按昵称/群名现算并写回（改名后旧值在下次搜索时按名字对不上自动重算） */
const py = require('../utils/pinyin');
function userKeys(u) {
  const k = py.nameKeys(u.username);
  if (u.py_full !== k.full || u.py_init !== k.init) { try { db.prepare('UPDATE users SET py_full=?, py_init=? WHERE id=?').run(k.full, k.init, u.id); } catch {} }
  return k;
}
function groupKeys(g) {
  const k = py.nameKeys(g.name);
  if (g.py_full !== k.full || g.py_init !== k.init) { try { db.prepare('UPDATE groups SET py_full=?, py_init=? WHERE id=?').run(k.full, k.init, g.id); } catch {} }
  return k;
}
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 50);
  if (!q) return res.json({ users: [], groups: [], messages: [], moments: [] });
  const like = '%' + q + '%';
  let users = db.prepare(`SELECT id, username, avatar, signature, custom_id FROM users
    WHERE status='active' AND (username LIKE ? OR custom_id LIKE ? OR account LIKE ?) LIMIT 10`).all(like, like, like);
  let groups = db.prepare(`SELECT g.id, g.name, g.avatar, g.announcement FROM groups g
    WHERE (g.join_mode != 'invite' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=g.id AND gm.user_id=?)) AND g.name LIKE ? LIMIT 10`).all(req.userId, like);
  /* (R4) 拼音通道：纯字母查询时补拼音全拼/首字母匹配（用户按好友优先、精确小聊号优先排序） */
  if (py.isPinyinQuery(q)) {
    const ql = q.toLowerCase();
    const friendIds = new Set(db.prepare('SELECT friend_id FROM friends WHERE user_id=?').all(req.userId).map(r => r.friend_id));
    const seen = new Set(users.map(u => u.id));
    const cand = db.prepare(`SELECT id, username, avatar, signature, custom_id, py_full, py_init FROM users WHERE status='active' LIMIT 800`).all();
    const scored = [];
    for (const u of cand) {
      if (seen.has(u.id)) continue;
      const sc = py.matchScore(userKeys(u), ql);
      if (sc) scored.push({ u, sc: sc + (friendIds.has(u.id) ? 5 : 0) });
    }
    scored.sort((a, b) => b.sc - a.sc);
    users = [...scored.map(x => x.u), ...users].slice(0, 10);
    const gseen = new Set(groups.map(g => g.id));
    const gcand = db.prepare(`SELECT id, name, avatar, announcement, py_full, py_init FROM groups LIMIT 800`).all();
    const gscored = [];
    for (const g of gcand) { if (!gseen.has(g.id)) { const sc = py.matchScore(groupKeys(g), ql); if (sc) gscored.push({ g, sc }); } }
    gscored.sort((a, b) => b.sc - a.sc);
    groups = [...gscored.map(x => x.g), ...groups].slice(0, 10);
  }
  const messages = db.prepare(`
    SELECT 'private' kind, m.id, m.content, m.created_at, m.from_id, m.to_id, u.username
    FROM messages m JOIN users u ON u.id = m.from_id
    WHERE (m.from_id=? OR m.to_id=?) AND m.type='text' AND m.recalled=0 AND m.content LIKE ? AND m.content NOT LIKE 'E2EE1:%'
    ORDER BY m.id DESC LIMIT 20`).all(req.userId, req.userId, like);
  const gm = db.prepare(`
    SELECT 'group' kind, m.id, m.content, m.created_at, m.from_id, m.group_id, u.username, g.name group_name
    FROM messages_group m JOIN users u ON u.id = m.from_id JOIN groups g ON g.id = m.group_id
    JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?
    WHERE m.type='text' AND m.recalled=0 AND m.content LIKE ?
    ORDER BY m.id DESC LIMIT 20`).all(req.userId, like);
  const moments = db.prepare(`SELECT m.id, m.title, m.content, m.created_at, u.username, u.avatar
    FROM moments m JOIN users u ON u.id=m.user_id
    WHERE m.anonymous=0 AND (m.content LIKE ? OR m.title LIKE ?) AND (m.visibility='public' OR m.user_id=?)
    ORDER BY m.id DESC LIMIT 15`).all(like, like, req.userId);
  res.json({ users, groups, messages: [...messages, ...gm].sort((a, b) => b.id - a.id).slice(0, 25), moments });
});

/* ---------- SVIP 专属：主页封面 + 炫彩昵称 ---------- */
router.put('/auth/svip-style', (req, res) => {
  const { vipLevel } = require('../utils/vip');
  if (vipLevel(req.userId) < 2) return res.status(403).json({ msg: '这是 SVIP 专属功能，开通 SVIP 后可用' });
  const { cover, nameColor } = req.body;
  if (cover !== undefined) {
    if (cover && (!String(cover).startsWith('/uploads/') || !require('../utils/avatar-url').isSafeAvatarUrl(String(cover)))) return res.status(400).json({ msg: '封面地址不正确' });
    db.prepare('UPDATE users SET cover=? WHERE id=?').run(String(cover), req.userId);
  }
  if (nameColor !== undefined) {
    const c = String(nameColor);
    /* (v1.15 体检·安全) grad: 后缀旧版不校验，SVIP 可存 grad:x" onmouseover="… 注入他人资料卡 style 属性（存储 XSS）；
       只放行 linear-gradient(角度, #色, …) 白名单形状，与前端预置彩虹值同口径 */
    if (c && !/^#[0-9a-fA-F]{6}$/.test(c) && !/^grad:linear-gradient\(\d{1,3}deg(#[0-9a-fA-F]{6})?(,#[0-9a-fA-F]{6}){1,5}\)$/.test(c.replace(/\s+/g, ''))) return res.status(400).json({ msg: '颜色格式不正确' });
    db.prepare('UPDATE users SET name_color=? WHERE id=?').run(c.replace(/\s+/g, '').slice(0, 80), req.userId); // 旧 slice(0,40) 把 51 字符的彩虹渐变预置值截成坏 CSS
  }
  res.json({ ok: true });
});

/* 分享作品到私聊（抖音式）—— (35·I) 升级为标准视频分享卡片消息（带 video_id/封面/标题/作者），
   点卡片在站内播放器播放；无视频的图文作品仍发卡片（封面取首图）；分享记录云端留存 */
router.post('/share-moment', auth, (req, res) => {
  const to = Number(req.body.to), mid = Number(req.body.momentId);
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(mid);
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  const fr = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, to);
  if (!fr) return res.status(403).json({ msg: '只能分享给好友' });
  if (!require('../utils/moment-visibility').canViewMoment(m, req.userId) || (m.visibility !== 'public' && m.user_id !== req.userId)) return res.status(403).json({ msg: '该作品不可分享' }); // (v1.15.1)
  const author = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(m.user_id);
  let video = ''; try { const v = JSON.parse(m.videos || '[]'); video = Array.isArray(v) && v[0] ? String(v[0]) : ''; } catch {}
  let firstImg = ''; try { const im = JSON.parse(m.images || '[]'); firstImg = Array.isArray(im) && im[0] ? String(im[0]) : ''; } catch {}
  let labels = []; try { labels = JSON.parse(m.labels35 || '[]'); } catch {}
  const payload = {
    video_id: mid, cover: m.cover || firstImg || '', title: (m.title || m.content || '').slice(0, 80),
    author: author ? author.username : '', author_id: m.user_id, author_avatar: author ? author.avatar : '',
    video, filter: m.filter35 || '', labels,
  };
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, to, 'video_card', JSON.stringify(payload), Date.now());
  try { db.prepare('INSERT INTO video_shares35(from_id, to_id, moment_id, msg_id, created_at) VALUES (?,?,?,?,?)').run(req.userId, to, mid, Number(info.lastInsertRowid), Date.now()); } catch {}
  try {
    const io = require('../utils/io').getIo();
    const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
    io.to('room:user:' + to).emit('private:new', row);
    io.to('room:user:' + req.userId).emit('private:echo', row);
  } catch {}
  res.json({ ok: true });
});
/* 粉丝榜（快手式）：给 TA 点赞最多的人 */
router.get('/profile/:uid/fans', auth, (req, res) => {
  const uid = Number(req.params.uid);
  const rows = db.prepare(`
    SELECT ml.user_id, u.username, u.avatar, COUNT(*) AS likes
    FROM moment_likes ml JOIN moments m ON m.id = ml.moment_id JOIN users u ON u.id = ml.user_id
    WHERE m.user_id=? AND ml.user_id != ? GROUP BY ml.user_id ORDER BY likes DESC LIMIT 10
  `).all(uid, uid);
  res.json(rows);
});
/* 老铁亲密度：与好友的互动条数（私聊+群聊同群消息估算用私聊） */
router.get('/profile/:uid/intimacy', auth, (req, res) => {
  const uid = Number(req.params.uid);
  const row = db.prepare(`SELECT COUNT(*) c FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)`)
    .get(req.userId, uid, uid, req.userId);
  const msgs = row.c;
  const level = msgs >= 500 ? '金牌老铁' : msgs >= 200 ? '铁杆老铁' : msgs >= 50 ? '熟络老铁' : msgs >= 10 ? '新晋老铁' : '初识';
  res.json({ messages: msgs, level, score: Math.min(999, msgs) });
});
/* 主页橱窗：展示已装备/拥有的藏品 */
router.get('/profile/:uid/showcase', auth, (req, res) => {
  const rows = db.prepare('SELECT item_id, name, category, icon, qty FROM user_items WHERE user_id=? ORDER BY id DESC LIMIT 12').all(Number(req.params.uid));
  res.json(rows);
});
module.exports = router;
