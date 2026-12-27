/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 个性装扮商城（重做）：主题/气泡/挂件/字体/名片/进群特效/输入状态/聊天背景/头像/铃声/浮屏。
   - 商品与拥有关系存新表 dressup_items / dressup_owned（只加表，不动旧 dress_owned/dress_equip，
     旧装扮中心数据保留；新商城为唯一入口，旧 /f30 接口继续服务等级报告/存储清理等）。
   - 购买强制走 wallet.verifyPayAuth（1.6.1 统一验密口径：付费必验支付密码/扫脸凭证，
     无/错一律拒付）；SVIP 且 svip_free=1 免费领，活动款 is_activity=1 免费领。
   - 装备状态存服务端（dressup_owned.equipped 按品类槽位唯一），换设备同步；
     对方可见的（气泡/挂件/名片/字体/进群/输入）经 equip-of 与 auth publicUser.dressup 下发。
   - 后台 CRUD 走 adminAuth + content 权限（站长恒放行），写操作记 admin_logs 审计。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { vipLevel, canUse } = require('../utils/vip');
const { walletOf, debit, debitFailMsg, verifyPayAuth, payAuthFail } = require('./wallet');
const { CATEGORIES, STYLES, PALETTES, STYLE_NAME_TO_KEY, STYLE_KEY_TO_NAME, SEED } = require('../data/dressup-seed');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1301 */

const CAT_KEYS = CATEGORIES.map(c => c.key);
const CAT_NAME = Object.fromEntries(CATEGORIES.map(c => [c.key, c.name]));
const now = () => Date.now();

db.exec(`
CREATE TABLE IF NOT EXISTS dressup_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT UNIQUE,
  category TEXT NOT NULL,
  style TEXT DEFAULT '',
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 300,
  image TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'on',
  sort INTEGER NOT NULL DEFAULT 0,
  svip_free INTEGER NOT NULL DEFAULT 1,
  is_activity INTEGER NOT NULL DEFAULT 0,
  meta TEXT DEFAULT '{}',
  owner_id INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dressup_items_cat ON dressup_items(category, status, sort);
CREATE TABLE IF NOT EXISTS dressup_owned (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  slot TEXT NOT NULL DEFAULT '',
  equipped INTEGER NOT NULL DEFAULT 0,
  price_paid INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'buy',
  meta TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_dressup_owned_user ON dressup_owned(user_id, equipped);
`);

/* ---------------- 种子 + manifest 对齐 ---------------- */
function seedItems() {
  const ins = db.prepare(`INSERT OR IGNORE INTO dressup_items
    (sku, category, style, name, price, image, status, sort, svip_free, is_activity, meta, owner_id, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const t = now();
  for (const s of SEED) {
    ins.run(s.sku, s.category, s.style, s.name, s.price, s.image, s.status, s.sort,
      s.svip_free, s.is_activity, JSON.stringify(s.meta), 0, t, t);
  }
  syncManifest();
}
/* 图片路 manifest.json（原创款名+风格）就绪后对齐一次：只同步 meta.manifest_applied 未置位的种子款，
   之后后台改名/改风格不再被覆盖。manifest 未就绪时静默跳过（用种子兜底款名）。 */
function syncManifest() {
  let list = null;
  try {
    const raw = fs.readFileSync(path.join(__dirname, '../../public/assets/dressup/manifest.json'), 'utf8');
    const parsed = JSON.parse(raw);
    list = Array.isArray(parsed) ? parsed : (parsed.items || parsed.files || null);
  } catch { return 0; }
  if (!Array.isArray(list)) return 0;
  let n = 0;
  for (const e of list) {
    const file = String((e && (e.file || e.image || e.filename)) || '').split('/').pop();
    const name = String((e && (e.name || e.title)) || '').trim().slice(0, 40);
    if (!file || !name) continue;
    const row = db.prepare('SELECT * FROM dressup_items WHERE image=? AND owner_id=0').get('/assets/dressup/' + file);
    if (!row) continue;
    let meta = {}; try { meta = JSON.parse(row.meta || '{}'); } catch {}
    if (meta.manifest_applied) continue;
    const styleKey = STYLE_NAME_TO_KEY[String(e.style || '').trim()] || row.style;
    const p = PALETTES[styleKey];
    if (p) {
      meta.palette = p;
      if (row.category === 'theme') { meta.accent = p.accent; meta.bubble_bg = p.bubble; meta.bubble_text = p.text; meta.bg_tint = p.bg; }
      if (row.category === 'bubble') { meta.bg = p.bubble; meta.bg2 = p.bg; meta.text = p.text; meta.border = p.accent; }
      if (row.category === 'pendant') { meta.ring = p.ring; meta.ring2 = p.accent; }
    }
    meta.manifest_applied = 1;
    db.prepare('UPDATE dressup_items SET name=?, style=?, meta=?, updated_at=? WHERE id=?')
      .run(name, styleKey, JSON.stringify(meta), now(), row.id);
    n++;
  }
  return n;
}
seedItems();

/* ---------------- 通用 ---------------- */
function parseMeta(row) { try { return JSON.parse(row.meta || '{}'); } catch { return {}; } }
function itemOut(row, ownedMap) {
  const o = ownedMap ? ownedMap.get(row.id) : null;
  return {
    id: row.id, sku: row.sku || '', category: row.category, category_name: CAT_NAME[row.category] || row.category,
    style: row.style || '', style_name: STYLE_KEY_TO_NAME[row.style] || row.style || '',
    name: row.name, price: row.price, price_cents: row.price, image: row.image || '',
    status: row.status, sort: row.sort, svip_free: !!row.svip_free, is_activity: !!row.is_activity,
    meta: parseMeta(row), owned: !!o, equipped: !!(o && o.equipped),
  };
}
function ownedMapOf(uid) {
  return new Map(db.prepare('SELECT * FROM dressup_owned WHERE user_id=?').all(uid).map(r => [r.item_id, r]));
}
function effectivePrice(uid, item) {
  if (item.is_activity) return 0;
  if (item.svip_free && vipLevel(uid) >= 2) return 0;
  return item.price;
}
function equippedOf(uid) {
  const out = {};
  try {
    const rows = db.prepare(`SELECT i.*, o.equipped FROM dressup_owned o JOIN dressup_items i ON i.id=o.item_id
      WHERE o.user_id=? AND o.equipped=1`).all(uid);
    for (const r of rows) out[r.category] = itemOut(r, new Map([[r.id, { equipped: 1 }]]));
  } catch {}
  return out;
}
/* sockets 用：新商城输入状态文案优先，旧 f30 装备兜底在 sockets 侧串联 */
function typingTextOf(uid) {
  try {
    const eq = equippedOf(uid);
    return (eq.typing && eq.typing.meta && eq.typing.meta.text) || '';
  } catch { return ''; }
}
function entranceOf(uid) {
  try {
    const eq = equippedOf(uid);
    return eq.entrance || null;
  } catch { return null; }
}

const router = express.Router();
router.use(auth);

/* GET /api/dressup/items?category=&style=&q=  category 空/recommend=混排推荐 */
router.get('/items', (req, res) => {
  const category = String(req.query.category || '').trim();
  const style = String(req.query.style || '').trim();
  const q = String(req.query.q || '').trim().slice(0, 40);
  if (category && category !== 'recommend' && !CAT_KEYS.includes(category)) {
    return res.status(400).json({ msg: '品类不存在' });
  }
  if (style && !PALETTES[style]) return res.status(400).json({ msg: '风格不存在' });
  let rows = db.prepare("SELECT * FROM dressup_items WHERE status='on' AND owner_id=0 ORDER BY sort, id").all();
  if (category && category !== 'recommend') rows = rows.filter(r => r.category === category);
  if (style) rows = rows.filter(r => r.style === style);
  if (q) rows = rows.filter(r => r.name.includes(q) || (CAT_NAME[r.category] || '').includes(q));
  if (!category || category === 'recommend') {
    /* 推荐混排：按品类轮转取件，避免某一品类霸屏 */
    const byCat = new Map();
    for (const r of rows) { if (!byCat.has(r.category)) byCat.set(r.category, []); byCat.get(r.category).push(r); }
    const mixed = [];
    let more = true;
    while (more) {
      more = false;
      for (const k of CAT_KEYS) {
        const arr = byCat.get(k);
        if (arr && arr.length) { mixed.push(arr.shift()); more = true; }
      }
    }
    rows = mixed;
  }
  const owned = ownedMapOf(req.userId);
  const lv = vipLevel(req.userId);
  const u = db.prepare('SELECT vip_until FROM users WHERE id=?').get(req.userId);
  res.json({
    ok: true,
    categories: CATEGORIES, styles: STYLES,
    vip_level: lv, is_svip: lv >= 2, vip_until: (u && u.vip_until) || 0,
    items: rows.map(r => ({ ...itemOut(r, owned), effective_price: effectivePrice(req.userId, r) })),
  });
});

/* 搭配灵感：同风格 主题+气泡+挂件 组合（服务端拼装，保证三件都在架） */
router.get('/inspiration', (req, res) => {
  const owned = ownedMapOf(req.userId);
  const on = cat => db.prepare("SELECT * FROM dressup_items WHERE status='on' AND owner_id=0 AND category=? ORDER BY sort, id").all(cat);
  const themes = on('theme'), bubbles = on('bubble'), pendants = on('pendant');
  const combos = [];
  themes.forEach((t, i) => {
    const b = bubbles.find(x => x.style === t.style && !combos.some(c => c.items[1].id === x.id)) || bubbles[i % bubbles.length];
    const p = pendants.find(x => x.style === t.style && !combos.some(c => c.items[2].id === x.id)) || pendants[i % pendants.length];
    if (!b || !p) return;
    const items = [t, b, p].map(r => ({ ...itemOut(r, owned), effective_price: effectivePrice(req.userId, r) }));
    combos.push({
      id: 'combo-' + t.id, name: t.name + ' · 整套搭配', style: t.style,
      style_name: STYLE_KEY_TO_NAME[t.style] || t.style, items,
      total_price: items.reduce((s, x) => s + x.price, 0),
      effective_total: items.reduce((s, x) => s + (x.owned ? 0 : x.effective_price), 0),
      all_owned: items.every(x => x.owned),
    });
  });
  res.json({ ok: true, combos, is_svip: vipLevel(req.userId) >= 2 });
});

router.get('/mine', (req, res) => {
  const rows = db.prepare(`SELECT i.*, o.equipped, o.price_paid, o.source, o.created_at AS owned_at
    FROM dressup_owned o JOIN dressup_items i ON i.id=o.item_id WHERE o.user_id=? ORDER BY i.category, i.sort, i.id`).all(req.userId);
  const owned = ownedMapOf(req.userId);
  const groups = {};
  for (const r of rows) {
    if (!groups[r.category]) groups[r.category] = [];
    groups[r.category].push({ ...itemOut(r, owned), price_paid: r.price_paid, source: r.source, owned_at: r.owned_at });
  }
  res.json({ ok: true, groups, equipped: equippedOf(req.userId), categories: CATEGORIES, is_svip: vipLevel(req.userId) >= 2 });
});

router.get('/equipped', (req, res) => res.json({ ok: true, equipped: equippedOf(req.userId) }));

/* 对方可见装备（气泡/挂件/名片/字体/进群/输入/主题/浮屏/铃声全量下发，前端按需取） */
router.get('/equip-of/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  if (!Number.isInteger(uid) || uid <= 0) return res.status(400).json({ msg: '用户 ID 不合法' });
  const u = db.prepare('SELECT id FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  res.json({ ok: true, user_id: uid, equipped: equippedOf(uid) });
});

/* ---------------- 购买 / 领取 ---------------- */
function buyItems(uid, itemRows, req) {
  /* 返回 {ok} 或 {status, body}；付费必验密（verifyPayAuth 统一口径），整单一次验密 */
  const owned = ownedMapOf(uid);
  const fresh = itemRows.filter(r => !owned.has(r.id));
  if (!fresh.length) return { status: 400, body: { msg: '已经拥有这件装扮了' } };
  const total = fresh.reduce((s, r) => s + effectivePrice(uid, r), 0);
  if (total > 0) {
    if (!canUse(uid, 'shop')) return { status: 403, body: { msg: '你的商城购物功能已被管理员限制' } };
    const pw = verifyPayAuth(uid, total, req);
    if (!pw.ok) {
      try { require('../utils/sec24').audit(uid, 'pay_pw_blocked', 'dressup_buy 无有效支付凭证拒付'); } catch {}
      return { payFail: pw };
    }
  }
  const isSvip = vipLevel(uid) >= 2;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (total > 0 && !debit(uid, total, 'dressup_buy', 0, fresh.map(r => r.sku || r.id).join(','),
      '个性装扮：' + fresh.map(r => r.name).join('、'))) {
      throw new Error(debitFailMsg(uid, total, 'dressup_buy'));
    }
    const ins = db.prepare(`INSERT INTO dressup_owned (user_id, item_id, slot, equipped, price_paid, source, created_at)
      VALUES (?,?,?,0,?,?,?)`);
    for (const r of fresh) {
      const paid = effectivePrice(uid, r);
      const source = paid > 0 ? 'buy' : (r.is_activity ? 'activity' : (isSvip && r.svip_free ? 'svip' : 'free'));
      ins.run(uid, r.id, r.category, paid, source, now());
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    return { status: 400, body: { msg: e.message } };
  }
  return { ok: true, bought: fresh.map(r => r.id), total_paid: total, balance_cents: walletOf(uid).balance_cents };
}
function loadBuyable(ids) {
  const rows = [];
  for (const id of ids) {
    const r = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id);
    if (!r) return { status: 404, body: { msg: '装扮不存在' } };
    if (r.status !== 'on' || r.owner_id !== 0) return { status: 400, body: { msg: '该装扮已下架' } };
    rows.push(r);
  }
  return { rows };
}
router.post('/buy', (req, res) => {
  const id = Number((req.body || {}).item_id ?? (req.body || {}).itemId);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ msg: '缺少装扮 ID' });
  const loaded = loadBuyable([id]);
  if (!loaded.rows) return res.status(loaded.status).json(loaded.body);
  const r = buyItems(req.userId, loaded.rows, req);
  if (r.payFail) return payAuthFail(res, r.payFail);
  if (!r.ok) return res.status(r.status).json(r.body);
  res.json({ ok: true, ...r, item: itemOut(loaded.rows[0], ownedMapOf(req.userId)) });
});
router.post('/claim', idemMiddleware('dressup:claim'), (req, res) => { /* fix1301 免费领统一幂等防连点重复入仓 */
  /* 免费领取通道：只允许实付为 0 的件（SVIP 免费/活动款），付费件必须走 /buy 验密 */
  const id = Number((req.body || {}).item_id ?? (req.body || {}).itemId);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ msg: '缺少装扮 ID' });
  const loaded = loadBuyable([id]);
  if (!loaded.rows) return res.status(loaded.status).json(loaded.body);
  if (effectivePrice(req.userId, loaded.rows[0]) > 0) {
    return res.status(403).json({ msg: '这件装扮需要付费购买，开通 SVIP 可免费领取', need_svip: true });
  }
  const r = buyItems(req.userId, loaded.rows, req);
  if (r.payFail) return payAuthFail(res, r.payFail);
  if (!r.ok) return res.status(r.status).json(r.body);
  res.json({ ok: true, ...r, item: itemOut(loaded.rows[0], ownedMapOf(req.userId)) });
});
router.post('/buy-bundle', (req, res) => {
  const ids = Array.isArray((req.body || {}).item_ids) ? req.body.item_ids.map(Number) : [];
  const uniq = [...new Set(ids.filter(n => Number.isInteger(n) && n > 0))].slice(0, 12);
  if (!uniq.length) return res.status(400).json({ msg: '缺少整套装扮 ID' });
  const loaded = loadBuyable(uniq);
  if (!loaded.rows) return res.status(loaded.status).json(loaded.body);
  const r = buyItems(req.userId, loaded.rows, req);
  if (r.payFail) return payAuthFail(res, r.payFail);
  if (!r.ok) return res.status(r.status).json(r.body);
  res.json({ ok: true, ...r });
});

/* ---------------- 装备 / 卸下 ---------------- */
function setEquipped(uid, itemRow, on) {
  if (on) {
    db.prepare(`UPDATE dressup_owned SET equipped=0 WHERE user_id=? AND slot=?`).run(uid, itemRow.category);
    db.prepare('UPDATE dressup_owned SET equipped=1 WHERE user_id=? AND item_id=?').run(uid, itemRow.id);
  } else {
    db.prepare('UPDATE dressup_owned SET equipped=0 WHERE user_id=? AND item_id=?').run(uid, itemRow.id);
  }
  /* 头像品类装备即换头像；卸下恢复装备前头像（存在 owned.meta.prev_avatar） */
  if (itemRow.category === 'avatar') {
    const own = db.prepare('SELECT * FROM dressup_owned WHERE user_id=? AND item_id=?').get(uid, itemRow.id);
    let om = {}; try { om = JSON.parse((own && own.meta) || '{}'); } catch {}
    if (on) {
      const u = db.prepare('SELECT avatar FROM users WHERE id=?').get(uid);
      if (u && u.avatar !== itemRow.image) {
        om.prev_avatar = u.avatar || '';
        db.prepare('UPDATE dressup_owned SET meta=? WHERE user_id=? AND item_id=?').run(JSON.stringify(om), uid, itemRow.id);
      }
      db.prepare('UPDATE users SET avatar=? WHERE id=?').run(itemRow.image, uid);
    } else if (om.prev_avatar !== undefined) {
      db.prepare('UPDATE users SET avatar=? WHERE id=?').run(om.prev_avatar, uid);
    }
  }
}
router.post('/equip', (req, res) => {
  const body = req.body || {};
  const id = Number(body.item_id ?? body.itemId);
  if (Number.isInteger(id) && id > 0) {
    const item = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id);
    if (!item) return res.status(404).json({ msg: '装扮不存在' });
    const own = db.prepare('SELECT * FROM dressup_owned WHERE user_id=? AND item_id=?').get(req.userId, id);
    if (!own) return res.status(403).json({ msg: '尚未拥有这件装扮，先购买或领取' });
    setEquipped(req.userId, item, true);
    return res.json({ ok: true, equipped: equippedOf(req.userId), item: itemOut(item, ownedMapOf(req.userId)) });
  }
  /* 按槽位卸下：{category:'bubble'} 或 {slot:'bubble'} */
  const slot = String(body.category || body.slot || '');
  if (CAT_KEYS.includes(slot)) {
    const cur = db.prepare(`SELECT i.* FROM dressup_owned o JOIN dressup_items i ON i.id=o.item_id
      WHERE o.user_id=? AND o.slot=? AND o.equipped=1`).get(req.userId, slot);
    if (cur) setEquipped(req.userId, cur, false);
    return res.json({ ok: true, equipped: equippedOf(req.userId) });
  }
  return res.status(400).json({ msg: '缺少装扮 ID 或槽位' });
});
router.post('/unequip', (req, res) => {
  const body = req.body || {};
  const id = Number(body.item_id ?? body.itemId);
  if (Number.isInteger(id) && id > 0) {
    const item = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id);
    if (!item) return res.status(404).json({ msg: '装扮不存在' });
    setEquipped(req.userId, item, false);
    return res.json({ ok: true, equipped: equippedOf(req.userId) });
  }
  const slot = String(body.category || body.slot || '');
  if (!CAT_KEYS.includes(slot)) return res.status(400).json({ msg: '缺少装扮 ID 或槽位' });
  const cur = db.prepare(`SELECT i.* FROM dressup_owned o JOIN dressup_items i ON i.id=o.item_id
    WHERE o.user_id=? AND o.slot=? AND o.equipped=1`).get(req.userId, slot);
  if (cur) setEquipped(req.userId, cur, false);
  res.json({ ok: true, equipped: equippedOf(req.userId) });
});

/* ---------------- DIY 装扮：上传图做聊天背景/头像（图片走既有 /api/upload/image|avatar） ---------------- */
router.post('/diy', (req, res) => {
  const body = req.body || {};
  const kind = String(body.kind || '');
  if (!['chatbg', 'avatar'].includes(kind)) return res.status(400).json({ msg: 'DIY 类型只支持聊天背景或头像' });
  const image = String(body.image || '').trim();
  if (!/^\/uploads\/(image|avatar)\/[A-Za-z0-9._-]+$/.test(image)) {
    return res.status(400).json({ msg: '请先上传图片再创建 DIY 装扮' });
  }
  const name = String(body.name || (kind === 'chatbg' ? '我的 DIY 背景' : '我的 DIY 头像')).trim().slice(0, 24) || '我的 DIY 装扮';
  const t = now();
  const info = db.prepare(`INSERT INTO dressup_items
    (sku, category, style, name, price, image, status, sort, svip_free, is_activity, meta, owner_id, created_at, updated_at)
    VALUES (NULL,?,'',?,0,?,'private',0,1,0,?,?,?,?)`)
    .run(kind, name, image, JSON.stringify({ diy: 1 }), req.userId, t, t);
  const itemId = Number(info.lastInsertRowid);
  db.prepare(`INSERT INTO dressup_owned (user_id, item_id, slot, equipped, price_paid, source, created_at)
    VALUES (?,?,?,0,0,'diy',?)`).run(req.userId, itemId, kind, t);
  const item = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(itemId);
  if (body.equip !== false) setEquipped(req.userId, item, true);
  res.json({ ok: true, item: itemOut(item, ownedMapOf(req.userId)), equipped: equippedOf(req.userId) });
});

/* ---------------- 后台装扮管理 ---------------- */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (!hasPerm(req.admin, 'content')) return res.status(403).json({ code: 403, msg: permDeniedMsg('content'), perm: 'content' });
  next();
});
const adminOk = (res, data) => res.json({ code: 0, msg: '操作成功', data });

adminRouter.get('/items', (req, res) => {
  const category = String(req.query.category || '').trim();
  const style = String(req.query.style || '').trim();
  const q = String(req.query.q || '').trim().slice(0, 40);
  const status = String(req.query.status || '').trim();
  if (category && !CAT_KEYS.includes(category)) return res.status(400).json({ code: 400, msg: '品类不存在' });
  if (style && !PALETTES[style]) return res.status(400).json({ code: 400, msg: '风格不存在' });
  if (status && !['on', 'off', 'private'].includes(status)) return res.status(400).json({ code: 400, msg: '状态不合法' });
  let rows = db.prepare(`SELECT i.*,
      (SELECT COUNT(*) FROM dressup_owned o WHERE o.item_id=i.id) AS sales,
      (SELECT COALESCE(SUM(o.price_paid),0) FROM dressup_owned o WHERE o.item_id=i.id) AS revenue,
      (SELECT COUNT(*) FROM dressup_owned o WHERE o.item_id=i.id AND o.equipped=1) AS equipped_count
    FROM dressup_items i ORDER BY i.category, i.sort, i.id`).all();
  if (!status) rows = rows.filter(r => r.status !== 'private');
  else rows = rows.filter(r => r.status === status);
  if (category) rows = rows.filter(r => r.category === category);
  if (style) rows = rows.filter(r => r.style === style);
  if (q) rows = rows.filter(r => r.name.includes(q));
  adminOk(res, {
    categories: CATEGORIES, styles: [...STYLES,
      { key: 'fresh', name: '清新' }, { key: 'dark', name: '暗黑' }],
    items: rows.map(r => ({ ...itemOut(r, null), sales: r.sales, revenue: r.revenue, equipped_count: r.equipped_count, owner_id: r.owner_id })),
  });
});
adminRouter.get('/stats', (req, res) => {
  const byCat = db.prepare(`SELECT i.category, COUNT(DISTINCT i.id) items,
      COUNT(o.id) sales, COALESCE(SUM(o.price_paid),0) revenue
    FROM dressup_items i LEFT JOIN dressup_owned o ON o.item_id=i.id
    WHERE i.status!='private' GROUP BY i.category`).all()
    .map(r => ({ ...r, category_name: CAT_NAME[r.category] || r.category }));
  const total = db.prepare(`SELECT COUNT(*) sales, COALESCE(SUM(price_paid),0) revenue,
      SUM(CASE WHEN source='svip' THEN 1 ELSE 0 END) svip_claims,
      SUM(CASE WHEN source='activity' THEN 1 ELSE 0 END) activity_claims
    FROM dressup_owned`).get();
  const top = db.prepare(`SELECT i.id, i.name, i.category, COUNT(o.id) sales, COALESCE(SUM(o.price_paid),0) revenue
    FROM dressup_items i JOIN dressup_owned o ON o.item_id=i.id
    GROUP BY i.id ORDER BY sales DESC, revenue DESC LIMIT 10`).all();
  adminOk(res, { by_category: byCat, total, top });
});
function validItemBody(body, partial) {
  const out = {};
  if (!partial || body.category !== undefined) {
    if (!CAT_KEYS.includes(String(body.category || ''))) return { err: '品类不合法' };
    out.category = String(body.category);
  }
  if (!partial || body.name !== undefined) {
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) return { err: '名称不能为空' };
    out.name = name;
  }
  if (body.style !== undefined) {
    const style = String(body.style || '');
    if (style && !PALETTES[style]) return { err: '风格不合法' };
    out.style = style;
  }
  if (body.price !== undefined) {
    const price = Number(body.price);
    if (!Number.isInteger(price) || price < 0 || price > 100000) return { err: '价格需为 0–100000 分的整数' };
    out.price = price;
  }
  if (body.image !== undefined) {
    const image = String(body.image || '').trim().slice(0, 300);
    if (image && !/^(\/assets\/dressup\/|\/uploads\/)[A-Za-z0-9._/-]+$/.test(image)) return { err: '图片路径不合法' };
    out.image = image;
  }
  if (body.status !== undefined) {
    if (!['on', 'off'].includes(String(body.status))) return { err: '状态只支持上架/下架' };
    out.status = String(body.status);
  }
  if (body.sort !== undefined) {
    const sort = Number(body.sort);
    if (!Number.isInteger(sort) || sort < 0 || sort > 9999) return { err: '排序需为 0–9999 整数' };
    out.sort = sort;
  }
  if (body.svip_free !== undefined) out.svip_free = body.svip_free ? 1 : 0;
  if (body.is_activity !== undefined) out.is_activity = body.is_activity ? 1 : 0;
  if (body.meta !== undefined) {
    if (!body.meta || typeof body.meta !== 'object' || Array.isArray(body.meta)) return { err: 'meta 需为对象' };
    out.meta = JSON.stringify(body.meta).slice(0, 4000);
  }
  return { out };
}
adminRouter.post('/items', (req, res) => {
  const { out, err } = validItemBody(req.body || {}, false);
  if (err) return res.status(400).json({ code: 400, msg: err });
  const t = now();
  const meta = out.meta ? safeObj(out.meta) : { palette: PALETTES[out.style] || PALETTES.guofeng };
  const info = db.prepare(`INSERT INTO dressup_items
    (sku, category, style, name, price, image, status, sort, svip_free, is_activity, meta, owner_id, created_at, updated_at)
    VALUES (NULL,?,?,?,?,?,?,?,?,?,?,0,?,?)`).run(
    out.category, out.style || '', out.name, out.price ?? 300, out.image || '', out.status || 'on',
    out.sort ?? 99, out.svip_free ?? 1, out.is_activity ?? 0, JSON.stringify(meta), t, t);
  const id = Number(info.lastInsertRowid);
  writeLog(req.admin.id, 'dressup_create', 'dressup_item', id, { name: out.name, category: out.category, price: out.price ?? 300 }, req.ip);
  adminOk(res, { item: itemOut(db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id), null) });
});
adminRouter.put('/items/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id);
  if (!cur) return res.status(404).json({ code: 404, msg: '装扮不存在' });
  if (cur.status === 'private') return res.status(400).json({ code: 400, msg: '用户 DIY 装扮不可编辑' });
  const { out, err } = validItemBody(req.body || {}, true);
  if (err) return res.status(400).json({ code: 400, msg: err });
  const keys = Object.keys(out);
  if (!keys.length) return res.status(400).json({ code: 400, msg: '没有可更新的字段' });
  db.prepare('UPDATE dressup_items SET ' + keys.map(k => k + '=?').join(',') + ', updated_at=? WHERE id=?')
    .run(...keys.map(k => out[k]), now(), id);
  writeLog(req.admin.id, 'dressup_update', 'dressup_item', id, { name: cur.name, changed: out }, req.ip);
  adminOk(res, { item: itemOut(db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id), null) });
});
adminRouter.post('/items/:id/delete', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM dressup_items WHERE id=?').get(id);
  if (!cur) return res.status(404).json({ code: 404, msg: '装扮不存在' });
  const sales = db.prepare('SELECT COUNT(*) c FROM dressup_owned WHERE item_id=?').get(id).c;
  if (sales > 0) {
    db.prepare("UPDATE dressup_items SET status='off', updated_at=? WHERE id=?").run(now(), id);
    writeLog(req.admin.id, 'dressup_offline', 'dressup_item', id, { name: cur.name, sales, reason: '已有销量，改为下架' }, req.ip);
    return adminOk(res, { deleted: false, offlined: true, msg: '该装扮已有 ' + sales + ' 位用户拥有，已改为下架（不影响已购用户装备）' });
  }
  db.prepare('DELETE FROM dressup_items WHERE id=?').run(id);
  writeLog(req.admin.id, 'dressup_delete', 'dressup_item', id, { name: cur.name }, req.ip);
  adminOk(res, { deleted: true });
});
/* 后台新增装扮传图：图片落 uploads/dressup/（部署保留目录），登录用户经媒体 Cookie 可见 */
const multer = require('multer');
const dressupUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(__dirname, '../../uploads/dressup');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 10) + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext)) return cb(new Error('只支持 jpg/png/gif/webp 图片'));
    cb(null, true);
  },
}).single('file');
adminRouter.post('/upload', (req, res) => {
  dressupUpload(req, res, err => {
    if (err) return res.status(400).json({ code: 400, msg: err.message });
    if (!req.file) return res.status(400).json({ code: 400, msg: '没有收到文件' });
    const ext = path.extname(req.file.filename).toLowerCase();
    if (!require('../utils/file').checkMagic(req.file.path, ext)) {
      try { fs.unlinkSync(req.file.path); } catch {}
      return res.status(400).json({ code: 400, msg: '文件内容与格式不符，已拒绝' });
    }
    const url = '/uploads/dressup/' + req.file.filename;
    writeLog(req.admin.id, 'dressup_upload', 'dressup_item', 0, { url, size: req.file.size }, req.ip);
    adminOk(res, { url });
  });
});

module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.equippedOf = equippedOf;
module.exports.typingTextOf = typingTextOf;
module.exports.entranceOf = entranceOf;
module.exports.syncManifest = syncManifest;
