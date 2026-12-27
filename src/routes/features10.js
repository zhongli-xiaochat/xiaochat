/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 生活服务：直播 / 外卖团购 / 资讯 / 交友婚恋（音乐/地图为前端页）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
router.use(auth);
/* ---------- 直播 ---------- */
router.get('/live', (req, res) => res.json(db.prepare("SELECT l.*, u.username host_name FROM live_rooms l LEFT JOIN users u ON u.id=l.host_id WHERE l.status='live' ORDER BY l.id DESC LIMIT 30").all()));
router.post('/live', (req, res) => {
  const info = db.prepare("INSERT INTO live_rooms(host_id, title, created_at) VALUES (?,?,?)").run(req.userId, String(req.body.title || '我的直播间').slice(0, 60), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/live/:id/close', (req, res) => {
  db.prepare("UPDATE live_rooms SET status='ended' WHERE id=? AND host_id=?").run(req.params.id, req.userId);
  res.json({ ok: true });
});
router.get('/live/:id/msgs', (req, res) => {
  res.json(db.prepare('SELECT m.*, u.username FROM live_msgs m LEFT JOIN users u ON u.id=m.user_id WHERE m.room_id=? AND m.id>? ORDER BY m.id LIMIT 100').all(req.params.id, Number(req.query.after || 0)));
});
router.post('/live/:id/msgs', (req, res) => {
  const room = db.prepare("SELECT id FROM live_rooms WHERE id=? AND status='live'").get(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间已关闭' });
  const info = db.prepare('INSERT INTO live_msgs(room_id, user_id, content, created_at) VALUES (?,?,?,?)').run(req.params.id, req.userId, String(req.body.content || '').slice(0, 200), Date.now());
  db.prepare('UPDATE live_rooms SET viewers=viewers+1 WHERE id=?').run(req.params.id);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
/* ---------- 外卖 / 团购 ---------- */
const SHOPS = [
  ['老街牛肉面', ['招牌牛肉面', '卤蛋', '凉拌黄瓜'], [1800, 400, 600], '外卖'],
  ['蜜雪小饮', ['珍珠奶茶', '柠檬水', '冰淇淋'], [900, 500, 300], '外卖'],
  ['川香小馆', ['麻婆豆腐饭', '回锅肉饭', '酸辣粉'], [1600, 2200, 1200], '外卖'],
  ['日式便当屋', ['照烧鸡便当', '鳗鱼饭', '味增汤'], [2600, 3800, 800], '团购'],
  ['窑烤披萨', ['玛格丽特披萨', '薯条', '可乐'], [4200, 1200, 600], '团购'],
  ['鲜果切切乐', ['果切拼盘', '现榨橙汁'], [1500, 1300], '外卖'],
];
router.get('/food', (req, res) => {
  const builtin = SHOPS.map((s, i) => ({ id: i, name: s[0], kind: s[3], items: s[1].map((n, j) => ({ name: n, price_cents: s[2][j] })) }));
  let extra = [];
  try {
    extra = db.prepare("SELECT * FROM food_shops WHERE status='approved' ORDER BY id DESC LIMIT 30").all()
      .map(s => ({ id: 1000 + s.id, name: s.name, kind: s.kind, items: JSON.parse(s.items || '[]') }));
  } catch {}
  res.json([...builtin, ...extra]);
});
router.post('/food/order', (req, res) => {
  const sid = Number(req.body.shop_id);
  const idx = Number(req.body.item_idx);
  let shopName, itemName, price, kind, ownerId = 0;
  if (sid >= 1000) {
    const s = db.prepare("SELECT * FROM food_shops WHERE id=? AND status='approved'").get(sid - 1000);
    if (!s) return res.status(404).json({ msg: '店铺不存在' });
    const items = safeArr(s.items);
    if (!items[idx]) return res.status(400).json({ msg: '菜品不存在' });
    shopName = s.name; itemName = items[idx].name; price = items[idx].price_cents; kind = s.kind; ownerId = s.owner_id;
  } else {
    const shop = SHOPS[sid];
    if (!shop) return res.status(404).json({ msg: '店铺不存在' });
    price = shop[2][idx];
    if (!price) return res.status(400).json({ msg: '菜品不存在' });
    shopName = shop[0]; itemName = shop[1][idx]; kind = shop[3];
  }
  /* 造币防线：① 菜品价正整数且 ≤¥1000 上限（与装扮定价上限同口径，目录菜最高 ¥98）；
     ② 禁止买自己店（自买自卖+团购返利=每单净赚 10%）；③ 团购立减由商家承担
     （店主实收 price-groupCut），平台自营店才由平台补贴——全程零和，小号串通也不造币。 */
  if (!Number.isInteger(price) || price <= 0 || price > 100000) return res.status(400).json({ msg: '菜品价格不合法（须为 ¥0.01–¥1000）' });
  if (ownerId && ownerId === req.userId) return res.status(400).json({ msg: '不能购买自己店铺的商品' });
  const pw = wallet.verifyPayAuth(req.userId, price, req);
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  const groupCut = kind === '团购' ? Math.floor(price * 0.1) : 0;
  let orderId;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!wallet.debit(req.userId, price, 'food', ownerId, '', `${kind}：${shopName} ${itemName}`)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, price, 'food') });
    }
    if (ownerId) wallet.credit(ownerId, price - groupCut, 'food_income', req.userId, '', `店铺收入：${shopName} ${itemName}${groupCut ? '（团购立减商家承担）' : ''}`);
    if (groupCut) wallet.credit(req.userId, groupCut, 'food_back', ownerId, '', '团购立减返还');
    const info = db.prepare('INSERT INTO food_orders(user_id, shop, items, total_cents, kind, created_at) VALUES (?,?,?,?,?,?)')
      .run(req.userId, shopName, itemName, price - groupCut, kind, Date.now());
    orderId = Number(info.lastInsertRowid);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  res.json({ ok: true, orderId, paid_cents: price - groupCut, eta_min: 25 + Math.floor(Math.random() * 20) });
});
router.get('/food/orders', (req, res) => res.json(db.prepare('SELECT * FROM food_orders WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId)));
/* ---------- 资讯（全部站内真实数据，禁止随机拼凑） ----------
   来源口径：① 后台发布的官方资讯/公告（news_posts + announcements，真实落库、带发布时间）；
   ② 行情引擎真实异动（market.quote 实时价与真实涨跌幅，标的/幅度/时间都是引擎真值）；
   ③ 站内真实热门动态（真实内容、真实点赞/评论数）；④ 站内真实热门评论。
   每条带 at 时间戳与 ref（可点击直达并计入热搜统计）；后台发布新资讯时经 socket 实时推送 news:new。 */
router.get('/news', (req, res) => {
  const market = require('../utils/market');
  const now = Date.now();
  const out = [];
  try {
    db.prepare('SELECT * FROM news_posts ORDER BY pinned DESC, id DESC LIMIT 10').all().forEach(p =>
      out.push({ id: 'post' + p.id, kind: p.kind || '公告', title: p.title, body: p.body || '', at: p.created_at, ref: '', official: true }));
  } catch {}
  try {
    db.prepare('SELECT * FROM announcements ORDER BY id DESC LIMIT 3').all().forEach(a =>
      out.push({ id: 'ann' + a.id, kind: '公告', title: a.title || a.content || '', body: a.content || '', at: a.created_at || now, ref: '', official: true }));
  } catch {}
  market.STOCKS.filter(s => s.real).map(s => market.quote(s))
    .filter(q => Math.abs(q.change_pct) >= 0.5)
    .sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct)).slice(0, 6)
    .forEach(q => out.push({
      id: 'mv' + q.market + q.code, kind: '行情',
      title: `${q.name} 今日${q.change_pct >= 0 ? '上涨' : '下跌'} ${Math.abs(q.change_pct).toFixed(2)}%，现价 ¥${(q.price_cents / 100).toFixed(2)}`,
      body: `${q.market} · ${q.code} · ${q.sector} · 昨收 ¥${(q.prev_close_cents / 100).toFixed(2)}`,
      at: now, ref: 'stock:' + q.market + ':' + q.code,
    }));
  db.prepare(`SELECT m.id, m.content, m.created_at, u.username,
      (SELECT COUNT(*) FROM moment_likes l WHERE l.moment_id=m.id) likes,
      (SELECT COUNT(*) FROM comments c WHERE c.target_type='moment' AND c.target_id=m.id) cmts
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.anonymous IS NULL OR m.anonymous=0)
    ORDER BY (likes * 2 + cmts * 3) DESC, m.id DESC LIMIT 5`).all()
    .forEach(m => out.push({
      id: 'mom' + m.id, kind: '社区',
      title: '热门动态：' + (m.content || '[图片/视频动态]').slice(0, 60),
      body: `${m.username || ''} · ❤️ ${m.likes} · 💬 ${m.cmts}`,
      at: m.created_at, ref: 'moment:' + m.id,
    }));
  try {
    db.prepare(`SELECT c.id, c.content, c.created_at, u.username,
        (SELECT COUNT(*) FROM comment_likes2 cl WHERE cl.comment_id=c.id) likes, c.target_id
      FROM comments c LEFT JOIN users u ON u.id=c.from_id
      WHERE c.target_type='moment' ORDER BY likes DESC, c.id DESC LIMIT 4`).all()
      .forEach(c => out.push({
        id: 'cmt' + c.id, kind: '热评',
        title: `${c.username || '用户'}：${(c.content || '').slice(0, 50)}`,
        body: `热门评论 · ❤️ ${c.likes}`, at: c.created_at, ref: 'moment:' + c.target_id,
      }));
  } catch {}
  out.sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || b.at - a.at);
  res.json(out);
});
/* ---------- 交友 / 婚恋（自愿开启，互相喜欢才牵线） ---------- */
router.post('/dating/card', (req, res) => {
  const photo = String(req.body.photo || '');
  db.prepare('UPDATE users SET dating_on=1 WHERE id=?').run(req.userId);
  db.prepare('INSERT INTO dating_cards(user_id, bio, looking, photo, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio, looking=excluded.looking, photo=excluded.photo, updated_at=excluded.updated_at')
    .run(req.userId, String(req.body.bio || '').slice(0, 120), String(req.body.looking || '').slice(0, 60), photo.startsWith('/uploads/') ? photo.slice(0, 300) : '', Date.now());
  res.json({ ok: true });
});
router.get('/dating/my-card', (req, res) => {
  const u = db.prepare('SELECT dating_on FROM users WHERE id=?').get(req.userId);
  const card = db.prepare('SELECT * FROM dating_cards WHERE user_id=?').get(req.userId);
  res.json({ dating_on: !!(u && u.dating_on), card: card || null });
});
/* 跳过：记 pass，之后广场不再推这个人 */
router.post('/dating/pass', (req, res) => {
  const toId = Number(req.body.toId);
  if (!toId || toId === req.userId) return res.status(400).json({ msg: '参数不对' });
  db.prepare('INSERT OR IGNORE INTO dating_passes(from_id, to_id, created_at) VALUES (?,?,?)').run(req.userId, toId, Date.now());
  res.json({ ok: true });
});
/* 我的匹配：互相喜欢的人（可直接发起聊天） */
router.get('/dating/matches', (req, res) => {
  res.json(db.prepare(`SELECT u.id, u.username, u.avatar, u.region, u.signature, c.bio, c.looking, c.photo
    FROM dating_likes a JOIN dating_likes b ON b.from_id=a.to_id AND b.to_id=a.from_id
    JOIN users u ON u.id=a.to_id LEFT JOIN dating_cards c ON c.user_id=u.id
    WHERE a.from_id=? ORDER BY a.created_at DESC LIMIT 50`).all(req.userId));
});
router.post('/dating/off', (req, res) => {
  db.prepare('UPDATE users SET dating_on=0 WHERE id=?').run(req.userId);
  res.json({ ok: true });
});
router.get('/dating/cards', (req, res) => {
  /* (21) SVIP 优先展示：生效中的 SVIP 卡片在广场流里真实靠前（排序权重在查询里生效），
     并回 is_svip 供前端渲染鎏金标；同组内仍按卡片更新时间倒序。 */
  res.json(db.prepare(`SELECT u.id, u.username, u.avatar, u.region, u.signature, c.bio, c.looking, c.photo,
      EXISTS(SELECT 1 FROM dating_likes WHERE from_id=? AND to_id=u.id) liked,
      CASE WHEN u.vip_level>=2 AND u.vip_until>? THEN 1 ELSE 0 END AS is_svip
    FROM users u JOIN dating_cards c ON c.user_id=u.id
    WHERE u.dating_on=1 AND u.id!=? AND u.status='active'
      AND NOT EXISTS(SELECT 1 FROM dating_passes WHERE from_id=? AND to_id=u.id)
    ORDER BY is_svip DESC, c.updated_at DESC LIMIT 30`).all(req.userId, Date.now(), req.userId, req.userId));
});
router.post('/dating/like', (req, res) => {
  const toId = Number(req.body.toId);
  db.prepare('INSERT OR IGNORE INTO dating_likes(from_id, to_id, created_at) VALUES (?,?,?)').run(req.userId, toId, Date.now());
  const mutual = db.prepare('SELECT from_id FROM dating_likes WHERE from_id=? AND to_id=?').get(toId, req.userId);
  if (mutual) {
    const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
    db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?, 'text', ?, ?)")
      .run(req.userId, toId, `💞 你们在交友广场互相喜欢，系统帮你们打个招呼：嗨，我是 ${me.username}，很高兴认识你！`, Date.now());
    try { const io = require('../utils/io').getIo(); if (io) io.to('room:user:' + toId).emit('dating:match', { from: req.userId, name: me.username }); } catch {}
  }
  res.json({ ok: true, matched: !!mutual });
});
module.exports = router;
