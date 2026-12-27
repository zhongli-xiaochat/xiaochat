/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 虚拟商城：500 件虚拟商品，余额购买，进背包，可装备（头像框/称号/勋章/座驾/入场特效/气泡）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { walletOf, debit, checkPayPw, debitFailMsg, verifyPayAuth, payAuthFail } = require('./wallet');
const { pwOrFace } = require('./features46'); // (23) 扫脸核验凭证可替代支付密码
const { isUnlocked, vipLevel } = require('../utils/vip');
const ITEMS = require('../data/shop-items');
const { idemMiddleware } = require('../utils/idempotency1289');
const router = express.Router();
router.use(auth);
/* 先享后付防白嫖：下单前快照会员状态/成长入账，逾期违约按快照收回权益；
   defaulted_at 供违约冷却判定。存量订单新列为 0，收回时走兜底口径。 */
for (const [col, def] of [['prev_vip_level', 'INTEGER DEFAULT 0'], ['prev_vip_until', 'INTEGER DEFAULT 0'],
  ['granted_growth', 'INTEGER DEFAULT 0'], ['defaulted_at', 'INTEGER DEFAULT 0']]) {
  try { db.prepare(`ALTER TABLE shop_orders ADD COLUMN ${col} ${def}`).run(); } catch {}
}
const BNPL_MIN_CREDIT = 400;                 // 信誉下限（与贷款额度归零线一致，初始 500）
const BNPL_DEFAULT_COOLDOWN_MS = 30 * 86400000; // 违约后 30 天内禁止再先享后付
const BNPL_MAX_PENDING = 3;                  // 同时未结清上限（既有口径）
const BNPL_MAX_PENDING_DAYCARD = 1;          // 一日卡同时最多 1 单，防叠加白嫖天数
const byId = id => ITEMS.find(i => i.id === id);
/* 一日会员卡（商城特供）：VIP ¥5/天，SVIP ¥10/天 */
const DAY_CARDS = [
  { id: 'vipday-1', name: 'VIP 一日体验卡', category: 'vipday', categoryName: '会员一日卡', icon: '⭐', effect: 'vipday', level: 1, rarity: '稀有', price_cents: 500, desc: '开通 1 天 VIP：原画质/3GB/200 件保险箱/撤回 10 分钟' },
  { id: 'vipday-2', name: 'SVIP 一日体验卡', category: 'vipday', categoryName: '会员一日卡', icon: '👑', effect: 'vipday', level: 2, rarity: '史诗', price_cents: 1000, desc: '开通 1 天 SVIP：全部功能解锁/10GB/保险箱不限量/钱包可用' },
];
/* (29) 小食特供：¥1 棒棒糖——小额扫脸直付的招牌场景（识别通过即付款） */
const SNACKS = [
  { id: 'snack-lollipop', name: '棒棒糖', category: 'snack', categoryName: '小食', icon: '🍭', effect: 'collect', rarity: '普通', price_cents: 100, desc: '一颗棒棒糖，甜一下（收藏展示）' },
];
/* (34) 座驾系列：写实图商品（public/img/shop-vehicles/），effect=car 沿用既有座驾装备/展示逻辑；
   烈焰GT 四档同车体、涂装与特效递进，价格递增。货币为钱包余额 ¥。 */
const VEHICLES = [
  { id: 'veh-night-ranger', name: '暗夜游侠', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '稀有', price_cents: 68000, orig_cents: 88000, img: '/img/shop-vehicles/night-ranger.webp', desc: '黑色哑光车身配红色轮毂，低调凌厉（特效预览见详情）', vtag: '座驾' },
  { id: 'veh-flame-bike', name: '烈焰机车', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '普通', price_cents: 32000, orig_cents: 42000, img: '/img/shop-vehicles/flame-bike.webp', desc: '红黑运动摩托，尾部带火焰光轨', vtag: '座驾' },
  { id: 'veh-desert', name: '沙漠征服者', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '典藏', price_cents: 98000, orig_cents: 128000, img: '/img/shop-vehicles/desert-suv.webp', desc: '白色越野 SUV，金色流沙粒子环绕', vtag: '座驾' },
  { id: 'veh-hover', name: '悬浮未来', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '至尊', price_cents: 128000, orig_cents: 168000, img: '/img/shop-vehicles/hover-future.webp', desc: '无轮悬浮概念车，底部悬浮光晕', vtag: '座驾' },
  { id: 'veh-mecha', name: '雷霆战甲', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '典藏', price_cents: 108000, orig_cents: 138000, img: '/img/shop-vehicles/thunder-mecha.webp', desc: '银灰机甲坐骑，关节电弧光效', vtag: '座驾' },
  { id: 'veh-sky', name: '苍穹飞骑', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '至尊', price_cents: 158000, orig_cents: 198000, img: '/img/shop-vehicles/sky-rider.webp', desc: '未来飞行器，发光推进环与浅蓝光纹', vtag: '座驾' },
  { id: 'veh-gt-std', name: '烈焰GT · 标准版', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '普通', price_cents: 52000, orig_cents: 68000, img: '/img/shop-vehicles/gt-standard.webp', desc: '与典藏版车体一致，纯红基础漆、无特效', vtag: '涂装' },
  { id: 'veh-gt-stream', name: '烈焰GT · 流光版', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '稀有', price_cents: 86000, orig_cents: 108000, img: '/img/shop-vehicles/gt-streamer.webp', desc: '与典藏版车体一致，升级珠光漆与红色轮廓光', vtag: '涂装' },
  { id: 'veh-gt-collect', name: '烈焰GT · 典藏版', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '典藏', price_cents: 138000, orig_cents: 178000, img: '/img/shop-vehicles/gt-collectors.webp', desc: '与标准版车体一致，升级幻境涂装与环绕粒子', vtag: '限定' },
  { id: 'veh-gt-supreme', name: '烈焰GT · 至尊版', category: 'car', categoryName: '豪华座驾', icon: '◆', effect: 'car', rarity: '至尊', price_cents: 198000, orig_cents: 258000, img: '/img/shop-vehicles/gt-supreme.webp', desc: '与标准版车体一致，顶配涂装与全套入场特效', vtag: '限定' },
];
/* (性能优化7) 座驾小变体：1920 原图 266~541KB，列表卡片仅约 170×104 显示，
   768w 小图（-sm.webp，17~41KB）供列表/横幅；详情仍下发原图 img。 */
VEHICLES.forEach(v => { v.img_sm = v.img.replace(/\.webp$/, '-sm.webp'); });
const byIdAll = id => byId(id) || DAY_CARDS.find(i => i.id === id) || SNACKS.find(i => i.id === id) || VEHICLES.find(i => i.id === id);
function discountOf(uid) { const lv = vipLevel(uid); return lv >= 2 ? 0.8 : lv >= 1 ? 0.9 : 1; }
/* 5.0.158 管家改价：site_settings.shop_price_override {itemId: cents} 覆盖静态价，列表与购买同口径 */
function priceOverride158() { try { const r = db.prepare("SELECT value FROM site_settings WHERE key='shop_price_override'").get(); return r ? JSON.parse(r.value) : {}; } catch { return {}; } }
function effPrice158(item) { const o = priceOverride158(); const v = Number(o[item.id]); return Number.isFinite(v) && v > 0 ? Math.floor(v) : item.price_cents; }

router.get('/items', (req, res) => {
  const cat = String(req.query.category || '');
  const kw = String(req.query.q || '').toLowerCase();
  let disabled = [];
  try { const row = db.prepare("SELECT value FROM site_settings WHERE key='shop_disabled'").get(); if (row) disabled = JSON.parse(row.value); } catch {}
  const ALL = [...DAY_CARDS, ...SNACKS, ...VEHICLES, ...ITEMS];
  let list = ALL.filter(i => !disabled.includes(i.id));
  if (cat) list = list.filter(i => i.category === cat);
  if (kw) list = list.filter(i => i.name.toLowerCase().includes(kw) || i.desc.includes(kw));
  const owned = new Set(db.prepare('SELECT item_id FROM user_items WHERE user_id=?').all(req.userId).map(r => r.item_id));
  res.json({
    total: ALL.length, discount: discountOf(req.userId),
    categories: [...new Set(ALL.map(i => i.category))].map(k => ({ key: k, name: ALL.find(i => i.category === k).categoryName, icon: ALL.find(i => i.category === k).icon })),
    items: list.slice(0, 120).map(i => ({ ...i, price_cents: effPrice158(i), owned: owned.has(i.id), final_cents: Math.round(effPrice158(i) * discountOf(req.userId)) })),
    truncated: list.length > 120,
  });
});
router.get('/inventory', (req, res) => {
  const rows = db.prepare('SELECT * FROM user_items WHERE user_id=? ORDER BY id DESC').all(req.userId);
  const u = db.prepare('SELECT eq_frame, eq_title, eq_badge, eq_car, eq_entrance FROM users WHERE id=?').get(req.userId);
  res.json({ items: rows.map(r => ({ ...r, def: byId(r.item_id) || null })), equipped: u });
});
router.post('/buy', idemMiddleware(req => 'shop:buy:' + String((req.body||{}).itemId||'')), (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'shop')) return res.status(403).json({ msg: '你的商城购物功能已被管理员限制' });
  if (!isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用，无法购物', locked: 'wallet' });
  const item = byIdAll(String(req.body.itemId || ''));
  if (!item) return res.status(404).json({ msg: '商品不存在' });
  try { const row = db.prepare("SELECT value FROM site_settings WHERE key='shop_disabled'").get(); if (row && JSON.parse(row.value).includes(item.id)) return res.status(400).json({ msg: '商品已下架' }); } catch {}
  const price = Math.round(effPrice158(item) * discountOf(req.userId)); /* 5.0.158 改价覆盖 */
  const pw = verifyPayAuth(req.userId, price, req);
  if (!pw.ok) return payAuthFail(res, pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!debit(req.userId, price, 'shop_buy', 0, item.id, '商城购买：' + item.name)) throw new Error(debitFailMsg(req.userId, price, 'shop_buy'));
    let outBody;
    if (item.effect === 'vipday') {
      require('./membership').grantVip(req.userId, item.level, 1);
      outBody = { ok: true, balance_cents: walletOf(req.userId).balance_cents, vip_day: item.level };
    } else {
      if (item.effect === 'growth') {
        require('../utils/growth').addGrowth(req.userId, item.growth_points || 30);
      }
      db.prepare(`INSERT INTO user_items(user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?,1,?)
        ON CONFLICT(user_id, item_id) DO UPDATE SET qty = qty + 1`)
        .run(req.userId, item.id, item.name, item.category, item.icon, Date.now());
      outBody = { ok: true, balance_cents: walletOf(req.userId).balance_cents, growth_applied: item.effect === 'growth' ? (item.growth_points || 30) : 0 };
    }
    req.idemTxnFinalize(outBody, 200); /* fix1300 扣款+发货+幂等结果同事务 */
    db.exec('COMMIT');
    res.json(outBody);
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
/* ---------- 先享后付：先拿货，10 分钟内付款；超时自动收回权益 + 扣信誉 + 冷却 ---------- */
const EQUIP_SLOT = { frame: 'eq_frame', title: 'eq_title', badge: 'eq_badge', car: 'eq_car', entrance: 'eq_entrance', bubble: 'bubble' };
function grantItem(uid, item) {
  if (item.effect === 'growth') return { growth: require('../utils/growth').addGrowth(uid, item.growth_points || 30) };
  if (item.effect === 'vipday') { require('./membership').grantVip(uid, item.level, 1); return {}; }
  db.prepare(`INSERT INTO user_items(user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?,1,?)
    ON CONFLICT(user_id, item_id) DO UPDATE SET qty = qty + 1`)
    .run(uid, item.id, item.name, item.category, item.icon, Date.now());
  return {};
}
/* 逾期收回（order 为下单快照行）：
   - 一日卡：扣回叠加的 1 天；扣完不晚于下单前到期时间，且下单前会员仍有效则恢复原等级，
     否则等级清零。期间另行付费延长的天数只扣这 1 天，不误伤。
   - 成长：按实际入账（含加速倍增）扣回。
   - 装备类：qty-1，归零时同步清装备槽（旧逻辑只减 qty，已装备效果永久残留）。 */
function revokeItem(uid, item, order) {
  if (item.effect === 'growth') {
    require('../utils/growth').addGrowth(uid, -((order && order.granted_growth) || item.growth_points || 30));
    return;
  }
  if (item.effect === 'vipday') {
    const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid);
    if (!u) return;
    const prevUntil = (order && order.prev_vip_until) || 0;
    const prevLevel = (order && order.prev_vip_level) || 0;
    let until = (u.vip_until || 0) - 86400000;
    if (prevUntil > Date.now()) until = Math.max(until, prevUntil);
    if (until <= Date.now()) {
      if (prevUntil > Date.now()) db.prepare('UPDATE users SET vip_level=?, vip_until=? WHERE id=?').run(prevLevel, prevUntil, uid);
      else db.prepare('UPDATE users SET vip_level=0, vip_until=? WHERE id=?').run(until, uid);
    } else {
      db.prepare('UPDATE users SET vip_until=? WHERE id=?').run(until, uid);
    }
    return;
  }
  db.prepare('UPDATE user_items SET qty = qty - 1 WHERE user_id=? AND item_id=? AND qty>0').run(uid, item.id);
  const row = db.prepare('SELECT qty FROM user_items WHERE user_id=? AND item_id=?').get(uid, item.id);
  const col = EQUIP_SLOT[item.effect];
  if (col && col !== 'bubble' && (!row || row.qty <= 0)) {
    db.prepare(`UPDATE users SET ${col}='' WHERE id=? AND ${col}=?`).run(uid, item.icon + ' ' + item.name);
  }
}
router.post('/buy-later', idemMiddleware(req => 'shop:buy-later:' + String((req.body||{}).itemId||'')), (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'shop')) return res.status(403).json({ msg: '你的商城购物功能已被管理员限制' });
  if (!isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用', locked: 'wallet' });
  const item = byIdAll(String(req.body.itemId || ''));
  if (!item) return res.status(404).json({ msg: '商品不存在' });
  try { const row = db.prepare("SELECT value FROM site_settings WHERE key='shop_disabled'").get(); if (row && JSON.parse(row.value).includes(item.id)) return res.status(400).json({ msg: '商品已下架' }); } catch {}
  sweepOrders(); // 先把逾期单结清为违约，再判资格（防靠不查订单绕过冷却）
  const score = require('../utils/credit').scoreOf(req.userId);
  if (score < BNPL_MIN_CREDIT) return res.status(400).json({ msg: `信誉分 ${score} 低于 ${BNPL_MIN_CREDIT}，不能使用先享后付，请直接付款购买` });
  const lastDefault = db.prepare(`SELECT MAX(CASE WHEN defaulted_at>0 THEN defaulted_at ELSE due_at END) t
    FROM shop_orders WHERE user_id=? AND status='defaulted'`).get(req.userId).t;
  if (lastDefault && Date.now() - lastDefault < BNPL_DEFAULT_COOLDOWN_MS) {
    const days = Math.ceil((BNPL_DEFAULT_COOLDOWN_MS - (Date.now() - lastDefault)) / 86400000);
    return res.status(400).json({ msg: `你有先享后付逾期未付记录，冷却期内不能再用（还剩约 ${days} 天），请直接付款购买` });
  }
  const pending = db.prepare("SELECT COUNT(*) c FROM shop_orders WHERE user_id=? AND status='pending'").get(req.userId).c;
  if (pending >= BNPL_MAX_PENDING) return res.status(400).json({ msg: '最多同时 3 笔先享后付，先把之前的付清' });
  if (item.effect === 'vipday') {
    const pendingCards = db.prepare("SELECT COUNT(*) c FROM shop_orders WHERE user_id=? AND status='pending' AND item_id IN ('vipday-1','vipday-2')").get(req.userId).c;
    if (pendingCards >= BNPL_MAX_PENDING_DAYCARD) return res.status(400).json({ msg: '会员一日卡先享后付同时最多 1 单，先把之前的付清' });
  }
  const price = Math.round(effPrice158(item) * discountOf(req.userId)); /* 5.0.158 改价覆盖 */
  const pw = verifyPayAuth(req.userId, price, req); // 先享后付拿货前先验密（付款时再验一次）
  if (!pw.ok) return payAuthFail(res, pw);
  const dueAt = Date.now() + 10 * 60000;
  let orderId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const prev = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(req.userId) || {};
    const info = db.prepare(`INSERT INTO shop_orders(user_id, item_id, item_name, price_cents, due_at, created_at, prev_vip_level, prev_vip_until)
      VALUES (?,?,?,?,?,?,?,?)`).run(req.userId, item.id, item.name, price, dueAt, Date.now(), prev.vip_level || 0, prev.vip_until || 0);
    orderId = Number(info.lastInsertRowid);
    const granted = grantItem(req.userId, item);
    if (granted.growth) db.prepare('UPDATE shop_orders SET granted_growth=? WHERE id=?').run(granted.growth, orderId);
    req.idemTxnFinalize({ ok: true, orderId, due_at: dueAt, price_cents: price }, 200); /* fix1300 建单+发货+幂等结果同事务 */
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  res.json({ ok: true, orderId, due_at: dueAt, price_cents: price });
});
router.get('/orders', (req, res) => {
  sweepOrders();
  res.json(db.prepare('SELECT * FROM shop_orders WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId));
});
router.post('/orders/:id/pay', idemMiddleware(req => 'shop:order-pay:' + req.params.id), (req, res) => {
  sweepOrders();
  const o = db.prepare('SELECT * FROM shop_orders WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!o || o.status !== 'pending') return res.status(400).json({ msg: '订单不存在或已处理' });
  const pw = verifyPayAuth(req.userId, o.price_cents, req);
  if (!pw.ok) return payAuthFail(res, pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    const cur = db.prepare("SELECT status FROM shop_orders WHERE id=? AND user_id=?").get(o.id, req.userId);
    if (!cur || cur.status !== 'pending') { db.exec('ROLLBACK'); return res.status(400).json({ msg: '订单不存在或已处理' }); }
    if (!debit(req.userId, o.price_cents, 'shop_bnpl_repay', 0, o.item_id, '先享后付付款：' + o.item_name)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ msg: debitFailMsg(req.userId, o.price_cents, 'shop_bnpl_repay') });
    }
    db.prepare("UPDATE shop_orders SET status='paid', paid_at=? WHERE id=?").run(Date.now(), o.id);
    req.idemTxnFinalize({ ok: true }, 200); /* fix1300 扣款+结单+幂等结果同事务 */
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  res.json({ ok: true });
});
function sweepOrders() {
  const overdue = db.prepare("SELECT * FROM shop_orders WHERE status='pending' AND due_at<?").all(Date.now());
  let done = 0;
  overdue.forEach(o => {
    /* 单笔事务 + 状态条件更新：崩溃/重复扫描不会重复收回、重复扣分 */
    db.exec('BEGIN IMMEDIATE');
    try {
      const upd = db.prepare("UPDATE shop_orders SET status='defaulted', defaulted_at=? WHERE id=? AND status='pending'").run(Date.now(), o.id);
      if (!upd.changes) { db.exec('ROLLBACK'); return; }
      const item = byIdAll(o.item_id);
      if (item) revokeItem(o.user_id, item, o);
      db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(o.user_id, `⏰ 先享后付订单「${o.item_name}」超过 10 分钟未付款，物品/权益已收回，信誉分 -10，30 天内不能再用先享后付`, Date.now());
      try { require('../utils/credit').changeScore(o.user_id, -10, '先享后付逾期未付（订单 #' + o.id + '）'); } catch {}
      db.exec('COMMIT');
      done++;
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} console.error('shop sweep order', o.id, e.message); } // 单笔失败不阻断整批
  });
  return done;
}
const SLOT = EQUIP_SLOT;
router.post('/equip', (req, res) => {
  const row = db.prepare('SELECT * FROM user_items WHERE user_id=? AND item_id=?').get(req.userId, String(req.body.itemId || ''));
  if (!row || row.qty <= 0) return res.status(404).json({ msg: '背包里没有这个物品' });
  const def = byId(row.item_id);
  if (!def) return res.status(400).json({ msg: '物品数据缺失' });
  if (def.effect === 'bubble') return res.json({ ok: true, bubbleColor: def.color, name: def.name });
  const col = SLOT[def.effect];
  if (!col || col === 'bubble') return res.status(400).json({ msg: '这个物品不能装备（收藏/消耗类）' });
  db.prepare(`UPDATE users SET ${col}=? WHERE id=?`).run(def.icon + ' ' + def.name, req.userId);
  res.json({ ok: true, slot: def.effect, value: def.icon + ' ' + def.name });
});
router.post('/use-rename', (req, res) => {
  const row = db.prepare("SELECT * FROM user_items WHERE user_id=? AND category='rename' AND qty>0 LIMIT 1").get(req.userId);
  if (!row) return res.status(400).json({ msg: '背包里没有改名卡，去商城买一张' });
  /* 改名不可逆：先享后付未付款的改名卡不能消耗（逾期收回不了已改的号），付清后才可用 */
  const pendingRename = db.prepare("SELECT COUNT(*) c FROM shop_orders WHERE user_id=? AND status='pending' AND item_id=?").get(req.userId, row.item_id).c;
  if (row.qty <= pendingRename) return res.status(400).json({ msg: '这张改名卡是先享后付未付款的，付清后才能使用' });
  const cid = String(req.body.customId || '').trim();
  if (!/^[A-Za-z0-9_一-龥]{4,20}$/.test(cid)) return res.status(400).json({ msg: '小聊号需 4-20 位（字母/数字/下划线/中文）' });
  const dup = db.prepare('SELECT id FROM users WHERE custom_id=? AND id!=?').get(cid, req.userId);
  if (dup) return res.status(400).json({ msg: '这个小聊号已被占用' });
  const dupAcc = db.prepare('SELECT id FROM users WHERE account=? AND id!=?').get(cid, req.userId);
  if (dupAcc) return res.status(400).json({ msg: '这个小聊号与他人登录账号冲突' });
  db.prepare('UPDATE user_items SET qty = qty - 1 WHERE id=?').run(row.id);
  db.prepare('UPDATE users SET custom_id=? WHERE id=?').run(cid, req.userId);
  res.json({ ok: true, custom_id: cid });
});
module.exports = router;
module.exports.sweepOrders = sweepOrders;
module.exports.VEHICLES = VEHICLES;
