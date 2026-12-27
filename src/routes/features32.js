/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 本轮：音乐（用户上传曲库 + 同步歌词）/ 热搜（站内真实行为统计）/ 行为上报
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

/* ================= 音乐 ================= */
router.get('/songs', (req, res) => {
  res.json(db.prepare(`SELECT s.*, u.username AS uploader_name,
      (SELECT COUNT(*) FROM comments c WHERE c.target_type='song' AND c.target_id=s.id) comment_count
    FROM songs s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.id DESC LIMIT 100`).all()
    .map(s => ({ ...s, lrc: undefined, has_lrc: !!s.lrc })));
});
router.post('/songs', (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 80);
  const url = String(req.body.url || '').slice(0, 300);
  if (!title) return res.status(400).json({ msg: '歌名不能为空' });
  if (!url.startsWith('/uploads/')) return res.status(400).json({ msg: '请先上传音频文件' });
  const lrc = String(req.body.lrc || '').slice(0, 60000);
  const info = db.prepare('INSERT INTO songs(user_id, title, artist, url, lrc, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, title, String(req.body.artist || '').trim().slice(0, 60), url, lrc, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/songs/:id/play', (req, res) => {
  const s = db.prepare('SELECT * FROM songs WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ msg: '歌曲不存在' });
  db.prepare('UPDATE songs SET plays=plays+1 WHERE id=?').run(s.id);
  res.json({ ok: true, url: s.url, lrc: s.lrc || '', title: s.title, artist: s.artist });
});
router.delete('/songs/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM songs WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ msg: '歌曲不存在' });
  if (s.user_id !== req.userId) return res.status(403).json({ msg: '只能删自己的歌' });
  db.prepare('DELETE FROM songs WHERE id=?').run(s.id);
  res.json({ ok: true });
});
router.get('/songs/:id/comments', (req, res) => {
  res.json(db.prepare(`SELECT c.*, u.username, u.avatar FROM comments c LEFT JOIN users u ON u.id=c.from_id
    WHERE c.target_type='song' AND c.target_id=? ORDER BY c.id`).all(req.params.id));
});
router.post('/songs/:id/comments', (req, res) => {
  const s = db.prepare('SELECT id FROM songs WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ msg: '歌曲不存在' });
  const content = String(req.body.content || '').trim().slice(0, 300);
  if (!content) return res.status(400).json({ msg: '评论不能为空' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  const info = db.prepare("INSERT INTO comments(target_type, target_id, from_id, content, created_at) VALUES ('song',?,?,?,?)")
    .run(s.id, req.userId, content, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

/* ================= 热搜 ================= */
const WEIGHTS = { search: 3, click: 2, view: 1, comment: 4 };
function heatRows(since, until) {
  return db.prepare(`SELECT kind, target_key, MAX(title) title,
      SUM(CASE action WHEN 'search' THEN 3 WHEN 'click' THEN 2 WHEN 'view' THEN 1 WHEN 'comment' THEN 4 ELSE 0 END) heat,
      COUNT(DISTINCT CASE WHEN action IN ('view','click') THEN user_id END) viewers,
      SUM(CASE WHEN action='click' THEN 1 ELSE 0 END) clicks,
      SUM(CASE WHEN action='search' THEN 1 ELSE 0 END) searches,
      SUM(CASE WHEN action='comment' THEN 1 ELSE 0 END) comments
    FROM hot_events WHERE created_at>=? AND created_at<? GROUP BY kind, target_key`).all(since, until);
}
function computeHot(limit) {
  const now = Date.now(), DAY = 86400000;
  const cur = heatRows(now - DAY, now + 1);
  const prev = {}; heatRows(now - 2 * DAY, now - DAY).forEach(r => { prev[r.kind + '|' + r.target_key] = r.heat; });
  cur.forEach(r => {
    const p = prev[r.kind + '|' + r.target_key] || 0;
    r.trend = r.heat > p * 1.2 ? 'up' : (r.heat < p * 0.8 && p > 0 ? 'down' : 'flat');
    r.is_new = p === 0;
  });
  /* (v1.5.0) 热度人工干预：hide 移出热搜，boost/suppress 按权重百分比调整热度 */
  try {
    const ctrls = db.prepare("SELECT * FROM heat_controls WHERE target_type='hot' AND status='active' AND (ends_at=0 OR ends_at>?)").all(now);
    const cmap = {};
    ctrls.forEach(c => { cmap[c.target_key] = c; });
    for (let i = cur.length - 1; i >= 0; i--) {
      const c = cmap[cur[i].kind + ':' + cur[i].target_key] || cmap[cur[i].target_key];
      if (!c) continue;
      if (c.action === 'hide') cur.splice(i, 1);
      else if (c.action === 'boost' || c.action === 'suppress') cur[i].heat = Math.max(0, Math.round(cur[i].heat * (1 + c.weight / 100)));
    }
  } catch {}
  cur.sort((a, b) => b.heat - a.heat);
  const pins = db.prepare('SELECT * FROM hot_pins WHERE expires_at=0 OR expires_at>? ORDER BY sort, id').all(now)
    .map(p => {
      const nat = cur.find(r => r.kind === p.kind && r.target_key === p.target_key);
      return { kind: p.kind, target_key: p.target_key, title: p.title, heat: nat ? nat.heat : 0,
        viewers: nat ? nat.viewers : 0, clicks: nat ? nat.clicks : 0, searches: nat ? nat.searches : 0, comments: nat ? nat.comments : 0,
        trend: 'flat', is_new: false, pinned: true, pin_id: p.id };
    });
  const pinKeys = new Set(pins.map(p => p.kind + '|' + p.target_key));
  const natural = cur.filter(r => !pinKeys.has(r.kind + '|' + r.target_key)).slice(0, Math.max(0, (limit || 20) - pins.length));
  return [...pins, ...natural].map((r, i) => ({ rank: i + 1, ...r }));
}
router.get('/hot', (req, res) => res.json(computeHot(20)));

/* 行为上报：只接受站内真实存在的内容（股票/动态/菜品按库校验，标题以库为准，不信客户端传的） */
router.post('/track', (req, res) => {
  const kind = String(req.body.kind || ''), action = String(req.body.action || '');
  const key = String(req.body.target_key || '').slice(0, 120);
  if (!WEIGHTS[action]) return res.status(400).json({ msg: 'action 不合法' });
  let title = '';
  try {
    if (kind === 'stock') {
      const market = require('../utils/market');
      const st = market.byCode[key];
      if (!st) return res.status(404).json({ msg: '内容不存在' });
      title = st.name;
    } else if (kind === 'moment') {
      const m = db.prepare('SELECT content FROM moments WHERE id=?').get(key.replace('moment:', ''));
      if (!m) return res.status(404).json({ msg: '内容不存在' });
      title = (m.content || '动态').slice(0, 60);
    } else if (kind === 'dish') {
      const id = Number(key.replace(/^[cs]/, ''));
      const d = key.startsWith('c') ? db.prepare('SELECT name FROM dish_catalog WHERE id=?').get(id)
        : db.prepare('SELECT name FROM shop_dishes WHERE id=?').get(id);
      if (!d) return res.status(404).json({ msg: '内容不存在' });
      title = d.name;
    } else if (kind === 'news') {
      title = String(req.body.title || '').slice(0, 60);
      if (!title) return res.status(400).json({ msg: '缺标题' });
    } else if (kind === 'query') {
      title = String(req.body.title || key.replace(/^q:/, '')).slice(0, 40);
      if (!title) return res.status(400).json({ msg: '缺关键词' });
    } else return res.status(400).json({ msg: 'kind 不合法' });
  } catch { return res.status(400).json({ msg: '上报失败' }); }
  db.prepare('INSERT INTO hot_events(user_id, kind, target_key, title, action, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, kind, key, title, action, Date.now());
  res.json({ ok: true });
});

module.exports = router;
module.exports.computeHot = computeHot;
