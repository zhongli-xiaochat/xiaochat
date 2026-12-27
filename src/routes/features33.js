/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 快刷增强（I）：团购/商城频道、视频草稿、作品管理、付费加热与商家推流、商家广告申请。
// 红线：加热/推流只改变分发权重（video_boosts.weight，feed 排序时生效），
// 点赞/评论/播放计数全部由真实行为产生，本文件与后台都没有改计数的入口。
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');

const router = express.Router();
router.use(auth);

const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('moments', 'product_dish_key', "TEXT DEFAULT ''");
addCol('moments', 'product_shop_key', "TEXT DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS video_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, payload TEXT DEFAULT '{}', updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS video_boosts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, moment_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  kind TEXT DEFAULT 'dou', fee_cents INTEGER NOT NULL, weight INTEGER NOT NULL,
  starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, status TEXT DEFAULT 'active', created_at INTEGER NOT NULL
);
`);

const parseArr = s => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

function enrich(rows, uid) {
  return rows.map(m => {
    const likeCount = db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(m.id).c;
    const commentCount = db.prepare("SELECT COUNT(*) c FROM comments WHERE target_type='moment' AND target_id=?").get(m.id).c;
    const liked = !!db.prepare('SELECT id FROM moment_likes WHERE moment_id=? AND user_id=?').get(m.id, uid);
    const plays = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='watch'").get(m.id).c;
    const live = db.prepare("SELECT id, title FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(m.user_id);
    const au = db.prepare('SELECT official FROM users WHERE id=?').get(m.user_id);
    return {
      id: m.id, user_id: m.user_id, username: m.username, avatar: m.avatar,
      content: m.content || '', title: m.title || '', tags: parseArr(m.tags),
      videos: parseArr(m.videos), images: parseArr(m.images),
      video_low: m.video_low || '', cover: m.cover || parseArr(m.images)[0] || '',
      duet_of: m.duet_of || 0, series_id: m.series_id || 0,
      music: m.music ? (() => { try { return JSON.parse(m.music); } catch { return null; } })() : null,
      likeCount, commentCount, liked, plays,
      product_dish_key: m.product_dish_key || '', product_shop_key: m.product_shop_key || '',
      author_official: au && au.official ? 1 : 0,
      live_room: live ? { id: live.id, title: live.title } : null,
      created_at: m.created_at, visibility: m.visibility,
    };
  });
}

/* 团购频道：挂了「正在拼团的菜」的视频；商城频道：挂了平台自营店商品的视频 */
router.get('/feed', (req, res) => {
  const tab = req.query.tab === 'mall' ? 'mall' : 'group';
  const size = Math.min(30, Math.max(1, Number(req.query.size || 20)));
  let rows;
  if (tab === 'mall') {
    rows = db.prepare(`SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.visibility='public' AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')
        AND m.product_shop_key LIKE 'p%' AND m.product_dish_key <> ''
      ORDER BY m.id DESC LIMIT 100`).all();
  } else {
    rows = db.prepare(`SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.visibility='public' AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]') AND m.product_dish_key <> ''
        AND EXISTS (SELECT 1 FROM groupbuy_sessions g WHERE g.status='open' AND g.expires_at>? AND g.dish_key = m.product_dish_key)
      ORDER BY m.id DESC LIMIT 100`).all(Date.now());
  }
  res.json({ tab, total: rows.length, items: enrich(rows, req.userId).slice(0, size) });
});

/* 视频所挂商品（刷流商品卡用） */
router.get('/video/:id/product', (req, res) => {
  const m = db.prepare('SELECT product_dish_key, product_shop_key FROM moments WHERE id=?').get(Number(req.params.id));
  if (!m || !m.product_dish_key) return res.json(null);
  const key = m.product_dish_key;
  let d = null;
  if (key.startsWith('s')) d = db.prepare('SELECT * FROM shop_dishes WHERE id=?').get(Number(key.slice(1)));
  else if (key.startsWith('c')) d = db.prepare('SELECT * FROM dish_catalog WHERE id=?').get(Number(key.slice(1)));
  else if (key.startsWith('combo:')) { const c = db.prepare('SELECT * FROM shop_combos WHERE id=?').get(Number(key.slice(6))); if (c) d = { name: '🍱 ' + c.name, price_cents: c.price_cents, shop_key: c.shop_key, sales: 0 }; }
  if (!d) return res.json(null);
  const flash = db.prepare('SELECT * FROM flash_sales WHERE dish_key=? AND enabled=1 AND starts_at<=? AND ends_at>? AND sold<stock ORDER BY id DESC LIMIT 1').get(key, Date.now(), Date.now());
  res.json({ dish_key: key, shop_key: m.product_shop_key || d.shop_key || (key.startsWith('s') ? 'm' + d.shop_id : ''), name: d.name, price_cents: flash ? flash.price_cents : d.price_cents, orig_price_cents: d.price_cents, flash: !!flash, sales: d.sales || 0 });
});

/* 发布后的扩展字段（挂商品/地点）——发布本体走既有 POST /api/moments，这里只补它不收的字段 */
router.post('/work/:id/extras', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  const dishKey = String(req.body.product_dish_key || '').slice(0, 60);
  const shopKey = String(req.body.product_shop_key || '').slice(0, 20);
  if (dishKey) {
    const okDish = dishKey.startsWith('s') ? db.prepare('SELECT id FROM shop_dishes WHERE id=?').get(Number(dishKey.slice(1)))
      : dishKey.startsWith('combo:') ? db.prepare('SELECT id FROM shop_combos WHERE id=?').get(Number(dishKey.slice(6)))
      : db.prepare('SELECT id FROM dish_catalog WHERE id=?').get(Number(dishKey.slice(1)));
    if (!okDish) return res.status(400).json({ msg: '商品不存在' });
  }
  db.prepare('UPDATE moments SET product_dish_key=?, product_shop_key=? WHERE id=?').run(dishKey, shopKey, m.id);
  if (req.body.loc_city) { try { db.prepare('UPDATE moments SET loc_city=? WHERE id=?').run(String(req.body.loc_city).slice(0, 30), m.id); } catch {} }
  res.json({ ok: true });
});

/* 作品管理：置顶/改可见范围（删除走既有 DELETE /api/moments/:id） */
router.post('/work/:id/manage', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  const a = String(req.body.action || '');
  if (a === 'pin') db.prepare('UPDATE moments SET pinned=1 WHERE id=?').run(m.id);
  else if (a === 'unpin') db.prepare('UPDATE moments SET pinned=0 WHERE id=?').run(m.id);
  else if (['private', 'public', 'friends'].includes(a)) db.prepare('UPDATE moments SET visibility=? WHERE id=?').run(a, m.id);
  else return res.status(400).json({ msg: '不支持的操作' });
  res.json({ ok: true });
});

/* ---------- 草稿箱（独立表，绝不进 feed） ---------- */
router.get('/drafts', (req, res) => {
  const rows = db.prepare('SELECT * FROM video_drafts WHERE user_id=? ORDER BY updated_at DESC').all(req.userId);
  res.json(rows.map(r => ({ id: r.id, updated_at: r.updated_at, payload: (() => { try { return JSON.parse(r.payload); } catch { return {}; } })() })));
});
router.post('/drafts', (req, res) => {
  const payload = JSON.stringify(req.body.payload || {});
  if (req.body.id) {
    db.prepare('UPDATE video_drafts SET payload=?, updated_at=? WHERE id=? AND user_id=?').run(payload, Date.now(), Number(req.body.id), req.userId);
    return res.json({ ok: true, id: Number(req.body.id) });
  }
  const info = db.prepare('INSERT INTO video_drafts(user_id, payload, updated_at) VALUES (?,?,?)').run(req.userId, payload, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/drafts/:id', (req, res) => {
  db.prepare('DELETE FROM video_drafts WHERE id=? AND user_id=?').run(Number(req.params.id), req.userId);
  res.json({ ok: true });
});

/* ---------- 加热 / 推流（只买分发权重） ---------- */
const BOOST_PRICE_PER_HOUR = 500; // ¥5/小时
router.post('/boost', (req, res) => {
  const mid = Number(req.body.moment_id);
  const hours = Math.min(72, Math.max(1, Number(req.body.hours || 1)));
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(mid);
  if (!m || !parseArr(m.videos).length) return res.status(404).json({ msg: '视频作品不存在' });
  let kind = null;
  if (m.user_id === req.userId) kind = 'dou';
  else {
    const shop = db.prepare("SELECT * FROM food_shops WHERE owner_id=? AND status='approved'").get(req.userId);
    if (shop && m.product_shop_key === shop.shop_key) kind = 'merchant';
  }
  if (!kind) return res.status(403).json({ msg: '只能给自己的作品加热，或给挂了你店铺商品的视频推流' });
  const fee = BOOST_PRICE_PER_HOUR * hours;
  const chk = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!chk.ok) return res.status(400).json({ msg: chk.msg });
  if (!wallet.debit(req.userId, fee, 'boost_pay', req.userId, '', (kind === 'merchant' ? '商家推流' : '视频加热') + ' #' + mid + ' ' + hours + '小时'))
    return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, fee, 'boost_pay') });
  const now = Date.now();
  const info = db.prepare('INSERT INTO video_boosts(moment_id, user_id, kind, fee_cents, weight, starts_at, ends_at, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(mid, req.userId, kind, fee, hours * 10, now, now + hours * 3600000, 'active', now);
  res.json({ ok: true, id: Number(info.lastInsertRowid), fee_cents: fee, ends_at: now + hours * 3600000 });
});
router.get('/boosts/mine', (req, res) => {
  const rows = db.prepare('SELECT b.*, m.content FROM video_boosts b LEFT JOIN moments m ON m.id=b.moment_id WHERE b.user_id=? ORDER BY b.id DESC LIMIT 50').all(req.userId);
  res.json(rows);
});

/* ---------- 商家广告申请（付费 → 后台在快刷管理里启用） ---------- */
router.post('/ad-apply', (req, res) => {
  const shop = db.prepare("SELECT * FROM food_shops WHERE owner_id=? AND status='approved'").get(req.userId);
  if (!shop) return res.status(403).json({ msg: '只有入驻商家可以投放广告' });
  const days = Math.min(30, Math.max(1, Number(req.body.days || 1)));
  const title = String(req.body.title || '').slice(0, 60);
  if (!title) return res.status(400).json({ msg: '广告标题必填' });
  const fee = 2000 * days;
  const chk = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!chk.ok) return res.status(400).json({ msg: chk.msg });
  if (!wallet.debit(req.userId, fee, 'ad_pay', req.userId, '', '快刷广告投放 ' + days + '天：' + title))
    return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, fee, 'ad_pay') });
  const info = db.prepare('INSERT INTO feed_ads(title, media_url, cover_url, link_type, link_target, freq, enabled, created_at) VALUES (?,?,?,?,?,?,0,?)')
    .run(title, String(req.body.media_url || '').slice(0, 300), String(req.body.cover_url || '').slice(0, 300),
      ['dish', 'shop', 'moment', 'url'].includes(req.body.link_type) ? req.body.link_type : 'shop',
      String(req.body.link_target || shop.shop_key).slice(0, 120), 8, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), fee_cents: fee, note: '已提交，平台启用后开始展示（带广告标识）' });
});


/* ================= (33 轮) 批量上传并发配置 + 通知偏好 ================= */
try { db.exec("ALTER TABLE users ADD COLUMN push_show_detail INTEGER DEFAULT 1"); } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN album_sort TEXT DEFAULT 'new'"); } catch {}
function getSetting33(key, def) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r ? r.value : def; } catch { return def; }
}
/* 批量上传并发上限：后台站点设置 batch_upload_concurrency（默认 2，钳制 1–4） */
router.get('/config33', (req, res) => {
  let conc = parseInt(getSetting33('batch_upload_concurrency', '2'), 10);
  if (!Number.isFinite(conc)) conc = 2;
  conc = Math.min(4, Math.max(1, conc));
  res.json({ batchConcurrency: conc });
});
/* 通知偏好：showDetail=1 推送带消息预览；=0 只提示「你收到一条新消息」（sockets 推送时读 users.push_show_detail） */
router.get('/notify-prefs', (req, res) => {
  const u = db.prepare('SELECT push_show_detail FROM users WHERE id=?').get(req.userId);
  res.json({ showDetail: !u || u.push_show_detail !== 0 });
});
router.put('/notify-prefs', (req, res) => {
  const v = req.body && req.body.showDetail ? 1 : 0;
  db.prepare('UPDATE users SET push_show_detail=? WHERE id=?').run(v, req.userId);
  res.json({ ok: true, showDetail: !!v });
});

module.exports = router;
