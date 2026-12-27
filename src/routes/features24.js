/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f24：Live 实况照片（消息/动态/头像/表情/漂流瓶/胶囊/情侣相册/群封面/精选）
   + 幸运签彩蛋 + 搜索升级（聊天记录搜索 / 最近添加的好友）。
   live 资产 = 静图 URL（消息 content / moments.images[0] / users.avatar / groups.avatar）
             + 短视频 URL（extra.video / moments.live_video / users.live_video / groups.live_video）。
   本模块幂等补齐 bottles / stickers 的 live 列。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

for (const [t, c, def] of [
  ['bottles', 'live_image', "TEXT DEFAULT ''"],
  ['bottles', 'live_video', "TEXT DEFAULT ''"],
  ['stickers', 'stype', "TEXT DEFAULT 'image'"],
  ['stickers', 'video', "TEXT DEFAULT ''"],
]) {
  try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {}
}
db.exec(`CREATE TABLE IF NOT EXISTS lucky_signs (
  user_id INTEGER NOT NULL, day TEXT NOT NULL, hit INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(user_id, day)
);
CREATE TABLE IF NOT EXISTS capsule_live (
  message_id INTEGER PRIMARY KEY, image TEXT DEFAULT '', video TEXT DEFAULT ''
);`);
const now = () => Date.now();
const dayKey = () => new Date().toISOString().slice(0, 10);
const urlOk = u => typeof u === 'string' && u.startsWith('/uploads/') && u.length <= 300 && !/[\s"'<>`\\]/.test(u) && !u.split('/').includes('..') && !/%2e/i.test(u); // (v1.15) 防 ../ 穿越落库

/* ---------- ① 实况头像 ---------- */
router.put('/live/avatar', (req, res) => {
  const image = String(req.body.image || ''), video = String(req.body.video || '');
  if (!urlOk(image) || !urlOk(video)) return res.status(400).json({ msg: '实况头像需要一张静图和一段短视频' });
  db.prepare('UPDATE users SET avatar=?, live_video=? WHERE id=?').run(image, video, req.userId);
  res.json({ ok: true, avatar: image, live_video: video });
});
router.get('/live/avatar/:uid', (req, res) => {
  const u = db.prepare('SELECT avatar, live_video FROM users WHERE id=?').get(req.params.uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  res.json({ avatar: u.avatar || '', live_video: u.live_video || '' });
});
router.delete('/live/avatar', (req, res) => {
  db.prepare("UPDATE users SET live_video='' WHERE id=?").run(req.userId);
  res.json({ ok: true });
});

/* ---------- ② 实况表情包 ---------- */
router.post('/live/sticker', (req, res) => {
  const url = String(req.body.url || ''), video = String(req.body.video || '');
  if (!urlOk(url) || !urlOk(video)) return res.status(400).json({ msg: '实况表情需要静图和短视频各一个' });
  const info = db.prepare("INSERT INTO stickers(user_id, url, stype, video, created_at) VALUES (?,?, 'live', ?, ?)").run(req.userId, url, video, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), url, video, stype: 'live' });
});

/* ---------- ⑧ 群实况封面（群主/管理员） ---------- */
router.put('/live/group/:id', (req, res) => {
  const gid = Number(req.params.id);
  const role = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!role) return res.status(403).json({ msg: '你不在这个群里' });
  if (role.role !== 'owner' && role.role !== 'admin') return res.status(403).json({ msg: '只有群主或管理员能设置群封面' });
  const image = String(req.body.image || ''), video = String(req.body.video || '');
  if (!urlOk(image) || !urlOk(video)) return res.status(400).json({ msg: '群实况封面需要一张静图和一段短视频' });
  db.prepare('UPDATE groups SET avatar=?, live_video=? WHERE id=?').run(image, video, gid);
  res.json({ ok: true, avatar: image, live_video: video });
});
router.get('/live/group/:id', (req, res) => {
  const g = db.prepare('SELECT avatar, live_video FROM groups WHERE id=?').get(req.params.id);
  if (!g) return res.status(404).json({ msg: '群不存在' });
  res.json({ avatar: g.avatar || '', live_video: g.live_video || '' });
});

/* ---------- ⑥ 实况时光胶囊（自带发送，逻辑与 f4 一致 + live 附件旁表） ---------- */
router.post('/capsule-live/send', (req, res) => {
  const to = Number(req.body.to);
  const unlockAt = Number(req.body.unlockAt || 0);
  const content = String(req.body.content || '').trim().slice(0, 1000);
  if (!to || !content || !Number.isSafeInteger(unlockAt) || unlockAt < now() + 60000 || unlockAt > now() + 10 * 365 * 86400000) return res.status(400).json({ msg: '胶囊解锁时间需在 1 分钟后至 10 年内' }); // (v1.16.0·①)
  const fr = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, to);
  if (!fr && to !== req.userId) return res.status(403).json({ msg: '只能给好友发时光胶囊' });
  const live = req.body.live || {};
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, to, 'capsule', content, String(unlockAt), now());
  const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  if (urlOk(String(live.image || '')) && urlOk(String(live.video || ''))) {
    db.prepare('INSERT INTO capsule_live(message_id, image, video) VALUES (?,?,?)').run(row.id, String(live.image), String(live.video));
  }
  try {
    const io = require('../utils/io').getIo();
    io.to('room:user:' + to).emit('private:new', { ...row, content: '' });
    io.to('room:user:' + req.userId).emit('private:new', row);
  } catch {}
  res.json({ ok: true, id: row.id });
});
router.get('/capsule-live/:msgId', (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id=? AND type=?').get(req.params.msgId, 'capsule');
  if (!m || (m.from_id !== req.userId && m.to_id !== req.userId)) return res.status(404).json({ msg: '胶囊不存在' });
  const cl = db.prepare('SELECT * FROM capsule_live WHERE message_id=?').get(m.id);
  if (!cl) return res.json({ has_live: false });
  const locked = m.to_id === req.userId && Number(m.extra || 0) > now();
  if (locked) return res.json({ has_live: true, locked: true, unlock_at: Number(m.extra || 0) });
  res.json({ has_live: true, locked: false, image: cl.image, video: cl.video });
});

/* ---------- 实况短片截取（round15）：把实况短片截到约 3 秒（苹果 Live Photo 口径） ----------
   无 ffmpeg 时原样返回并标注 trimmed=false，前端照常可用，不假装截过。 */
router.post('/live/trim', (req, res) => {
  const video = String(req.body.video || '');
  if (!urlOk(video)) return res.status(400).json({ msg: '视频地址不对' });
  const fs = require('fs'), path = require('path');
  /* (v1.15 体检·安全) 源与输出都必须落在 uploads 内：旧版 /uploads/../x 可让 ffmpeg
     读 uploads 外文件并在其旁写 -live3.mp4 */
  const src = require('../utils/file').resolveUploadPath(video);
  if (!src || !fs.existsSync(src)) return res.status(404).json({ msg: '视频文件不存在' });
  if (/_live3\.mp4$/i.test(video)) return res.json({ ok: true, url: video, trimmed: true });
  const rel = path.relative(path.join(__dirname, '../../uploads'), src).split(path.sep).join('/');
  const outRel = rel.replace(/\.[^.]+$/, '') + '-live3.mp4';
  const out = require('../utils/file').resolveUploadPath('/uploads/' + outRel);
  if (!out) return res.status(400).json({ msg: '视频地址不对' });
  const { execFile } = require('child_process');
  execFile('ffmpeg', ['-y', '-i', src, '-t', '3', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', '-movflags', '+faststart', out],
    { timeout: 120000 }, (err) => {
      if (err || !fs.existsSync(out) || fs.statSync(out).size === 0) {
        try { fs.unlinkSync(out); } catch {}
        return res.json({ ok: true, url: video, trimmed: false, note: '服务器暂不能截取，已按原片发布（建议选 3 秒左右的短片）' });
      }
      try { const st = fs.statSync(out); db.prepare('INSERT INTO upload_ledger (user_id, url, size, created_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM upload_ledger WHERE user_id=? AND url=?)').run(req.userId, '/uploads/' + outRel.split(path.sep).join('/'), st.size, Date.now(), req.userId, '/uploads/' + outRel.split(path.sep).join('/')); } catch {}
      res.json({ ok: true, url: '/uploads/' + outRel.split(path.sep).join('/'), trimmed: true });
    });
});

/* ---------- ⑩ 实况精选（按点赞数） ---------- */
router.get('/live/top', (req, res) => {
  const rows = db.prepare(`
    SELECT m.id, m.user_id, m.content, m.images, m.live_video, m.created_at, u.username, u.avatar,
      (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) AS like_count
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.live_video != '' AND m.visibility='public' AND (m.anonymous IS NULL OR m.anonymous=0)
    ORDER BY like_count DESC, m.id DESC LIMIT 20`).all();
  res.json(rows.map(m => ({ ...m, images: JSON.parse(m.images || '[]'), likeCount: m.like_count })));
});

/* ---------- ⑥ 彩蛋：每日幸运签（按天幂等，命中给成长值 +5） ---------- */
router.get('/lucky-sign', (req, res) => {
  const day = dayKey();
  const old = db.prepare('SELECT * FROM lucky_signs WHERE user_id=? AND day=?').get(req.userId, day);
  if (old) return res.json({ hit: !!old.hit, claimed: true, growth: old.hit ? 5 : 0 });
  const hit = Math.random() < 0.10 ? 1 : 0;
  db.prepare('INSERT INTO lucky_signs(user_id, day, hit, created_at) VALUES (?,?,?,?)').run(req.userId, day, hit, now());
  if (hit) { try { require('../utils/growth').addGrowth(req.userId, 5); } catch {} }
  res.json({ hit: !!hit, claimed: false, growth: hit ? 5 : 0 });
});

/* ---------- 搜索：聊天记录（跳过 E2EE 密文） ---------- */
router.get('/search/messages', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (!q) return res.json({ list: [], total: 0 });
  const page = Math.max(1, parseInt(req.query.page || '1'));
  const size = 20, off = (page - 1) * size;
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const priv = db.prepare(`
    SELECT m.id AS msg_id, 'private' AS kind, m.from_id, m.content, m.created_at,
      CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END AS conv_id,
      u.username AS from_name, pu.username AS conv_name
    FROM messages m
    LEFT JOIN users u ON u.id=m.from_id
    LEFT JOIN users pu ON pu.id = (CASE WHEN m.from_id=? THEN m.to_id ELSE m.from_id END)
    WHERE (m.from_id=? OR m.to_id=?) AND m.type='text' AND m.recalled=0
      AND m.content LIKE ? AND m.content NOT LIKE 'E2EE1:%'
    ORDER BY m.id DESC LIMIT 200`).all(req.userId, req.userId, req.userId, req.userId, like);
  const grp = db.prepare(`
    SELECT gm.id AS msg_id, 'group' AS kind, gm.from_id, gm.content, gm.created_at,
      gm.group_id AS conv_id, u.username AS from_name, g.name AS conv_name
    FROM messages_group gm
    JOIN group_members mem ON mem.group_id=gm.group_id AND mem.user_id=?
    LEFT JOIN users u ON u.id=gm.from_id
    LEFT JOIN groups g ON g.id=gm.group_id
    WHERE gm.type='text' AND gm.recalled=0 AND gm.content LIKE ?
    ORDER BY gm.id DESC LIMIT 200`).all(req.userId, like);
  const all = [...priv, ...grp].sort((a, b) => b.msg_id - a.msg_id || b.created_at - a.created_at);
  const total = all.length;
  const list = all.slice(off, off + size).map(r => ({ ...r, snippet: String(r.content || '').slice(0, 120) }));
  res.json({ list, total, page, size });
});

/* ---------- 最近添加的好友（7 天） ---------- */
router.get('/friends/recent', (req, res) => {
  const since = now() - 7 * 86400000;
  const rows = db.prepare(`
    SELECT f.friend_id, f.created_at, u.username, u.avatar, u.signature
    FROM friends f LEFT JOIN users u ON u.id=f.friend_id
    WHERE f.user_id=? AND f.created_at>=? ORDER BY f.created_at DESC LIMIT 30`).all(req.userId, since);
  res.json(rows);
});

module.exports = router;
