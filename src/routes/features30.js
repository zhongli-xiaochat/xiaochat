/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f30：个性装扮中心（字体/名片/输入状态/来电铃声 4 类自管装扮 + 商城三类货架 + SVIP 免费领）
   + 等级报告（注册/连续登录/好友排名/加速倍率）+ 用户存储清理（台账统计/删文件释放空间）。
   钱一律走 wallet.js 的 debit（账本哈希链）；商城件的免费领只入 user_items 不走钱。
   装扮目录为代码内静态目录（src/data/shop-items.js 不动），拥有/装备存 dress_owned / dress_equip。 */
const express = require('express');
const fs = require('fs');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { vipLevel } = require('../utils/vip');
const { debit, walletOf, debitFailMsg, verifyPayAuth, payAuthFail } = require('./wallet');
const { pwOrFace } = require('./features46'); // (38·AC1) 手动购买服务端强制验密：无支付密码/扫脸票据一律拒付
const { quotaOf } = require('../utils/speed');
const fa = require('../utils/file-archive');
const ITEMS = require('../data/shop-items');
const router = express.Router();
router.use(auth);

const now = () => Date.now();
const DAY = 86400000;

db.exec(`
CREATE TABLE IF NOT EXISTS dress_owned (
  user_id INTEGER NOT NULL, item_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(user_id, item_key)
);
CREATE TABLE IF NOT EXISTS dress_equip (
  user_id INTEGER NOT NULL, slot TEXT NOT NULL, item_key TEXT DEFAULT '',
  UNIQUE(user_id, slot)
);
`);

/* ---------------- 静态目录：字体 / 名片 / 输入状态 / 来电铃声 ---------------- */
const FONT_ITEMS = [
  { key: 'font-cream', name: '奶油手写体', price_cents: 300, css: { family: '"Segoe Print","Comic Sans MS","PingFang SC",cursive', weight: 600, color: '#92400e' } },
  { key: 'font-sakura', name: '樱花粉字', price_cents: 500, css: { family: '"Yuanti SC","PingFang SC",sans-serif', weight: 600, color: '#ec4899' } },
  { key: 'font-mint', name: '薄荷清新', price_cents: 400, css: { family: '"PingFang SC",sans-serif', weight: 600, color: '#059669' } },
  { key: 'font-blackcat', name: '黑猫手写', price_cents: 600, css: { family: '"Segoe Print","Comic Sans MS",cursive', weight: 700, color: '#111827' } },
  { key: 'font-candy', name: '糖果圆体', price_cents: 700, css: { family: '"Yuanti SC","PingFang SC",sans-serif', weight: 700, color: '#f43f5e' } },
  { key: 'font-mecha', name: '机甲粗体', price_cents: 900, css: { family: '"Arial Black","PingFang SC",sans-serif', weight: 900, color: '#1f2937' } },
  { key: 'font-ink', name: '水墨行书', price_cents: 1200, css: { family: '"Kaiti SC","STKaiti","KaiTi",serif', weight: 600, color: '#374151' } },
  { key: 'font-rainbow', name: '彩虹泡泡字', price_cents: 1500, css: { weight: 800, gradient: 'linear-gradient(90deg,#ef4444,#f59e0b,#22c55e,#3b82f6,#a855f7)' } },
  { key: 'font-star', name: '星空炫彩字', price_cents: 1800, css: { weight: 800, gradient: 'linear-gradient(90deg,#6366f1,#ec4899,#f59e0b)' } },
  { key: 'font-brush', name: '狂草书法', price_cents: 2000, css: { family: '"Xingkai SC","STXingkai","KaiTi",serif', weight: 700, color: '#7c2d12' } },
  { key: 'font-neon', name: '霓虹荧光', price_cents: 2400, css: { weight: 800, gradient: 'linear-gradient(90deg,#22d3ee,#a3e635)' } },
  { key: 'font-gold', name: '鎏金典藏', price_cents: 3000, css: { weight: 900, gradient: 'linear-gradient(90deg,#b45309,#f59e0b,#fbbf24)' } },
];
const CARD_ITEMS = [
  { key: 'card-pearl', name: '珍珠奶油', price_cents: 400, css: { background: 'linear-gradient(135deg,#fffbeb,#fef3c7)' } },
  { key: 'card-forest', name: '森系小径', price_cents: 500, css: { background: 'linear-gradient(135deg,#f0fdf4,#86efac)' } },
  { key: 'card-sakura', name: '樱花物语', price_cents: 600, css: { background: 'linear-gradient(135deg,#fdf2f8,#fbcfe8)' } },
  { key: 'card-candy', name: '糖果甜心', price_cents: 700, css: { background: 'linear-gradient(135deg,#fff1f2,#fda4af)' } },
  { key: 'card-ocean', name: '深海之蓝', price_cents: 800, css: { background: 'linear-gradient(135deg,#e0f2fe,#38bdf8)' } },
  { key: 'card-sunset', name: '落日熔金', price_cents: 900, css: { background: 'linear-gradient(135deg,#fff7ed,#fdba74)' } },
  { key: 'card-ink', name: '水墨丹青', price_cents: 1000, css: { background: 'linear-gradient(135deg,#f8fafc,#cbd5e1)' } },
  { key: 'card-ember', name: '烈焰之心', price_cents: 1200, css: { background: 'linear-gradient(135deg,#fef2f2,#fca5a5)' } },
  { key: 'card-star', name: '星空之约', price_cents: 1500, css: { background: 'linear-gradient(135deg,#1e1b4b,#4c1d95)', dark: 1 } },
  { key: 'card-neon', name: '霓虹都市', price_cents: 1800, css: { background: 'linear-gradient(135deg,#111827,#7c3aed)', dark: 1 } },
  { key: 'card-galaxy', name: '银河漫游', price_cents: 2200, css: { background: 'linear-gradient(135deg,#0f172a,#155e75)', dark: 1 } },
  { key: 'card-gold', name: '鎏金典藏', price_cents: 3000, css: { background: 'linear-gradient(135deg,#fef3c7,#f59e0b)' } },
];
const TYPING_ITEMS = [
  { key: 'typing-q', name: 'Q弹打字', price_cents: 300, icon: '🚀', text: '正在Q弹打字中…' },
  { key: 'typing-empathy', name: '狠狠共情', price_cents: 300, icon: '💗', text: '狠狠共情ing…' },
  { key: 'typing-search', name: '深度求索', price_cents: 300, icon: '🔍', text: '深度求索中…' },
  { key: 'typing-nofuel', name: '手机没油', price_cents: 300, icon: '⛽', text: '手机没油了…' },
  { key: 'typing-think', name: '组织语言', price_cents: 300, icon: '🤔', text: '组织语言中…' },
  { key: 'typing-reply', name: '在回了', price_cents: 400, icon: '💬', text: '在回了在回了…' },
  { key: 'typing-eat', name: '干饭回复', price_cents: 400, icon: '🍚', text: '干饭间隙回复中…' },
  { key: 'typing-study', name: '假装学习', price_cents: 400, icon: '📖', text: '假装学习中…' },
  { key: 'typing-foot', name: '用脚打字', price_cents: 500, icon: '🦶', text: '用脚打字中…' },
  { key: 'typing-ddl', name: '严肃赶DDL', price_cents: 500, icon: '📚', text: '正在严肃赶DDL…' },
  { key: 'typing-sleep', name: '梦游打字', price_cents: 500, icon: '😴', text: '梦游打字中…' },
  { key: 'typing-car', name: 'Q弹小车', price_cents: 600, icon: '🚗', text: 'Q弹小车行驶中…' },
  { key: 'typing-secret', name: '加密通话', price_cents: 600, icon: '🔐', text: '正在加密通话中…' },
  { key: 'typing-cat', name: '猫猫代打', price_cents: 700, icon: '🐱', text: '猫猫代打中…' },
  { key: 'typing-ad', name: '广告招租', price_cents: 800, icon: '🚧', text: '广告位招租中…' },
  { key: 'typing-rich', name: '数钱勿扰', price_cents: 900, icon: '💰', text: '数钱中勿扰…' },
];
const RINGTONE_ITEMS = [
  { key: 'ring-classic', name: '经典电话', price_cents: 0, tone: [{ f: 440, t: 400 }, { f: 480, t: 400 }] },
  { key: 'ring-penguin', name: '企鹅叫叫', price_cents: 300, tone: [{ f: 880, t: 120 }, { f: 1174, t: 120 }, { f: 880, t: 120 }, { f: 1174, t: 220 }] },
  { key: 'ring-urgent', name: '急促提醒', price_cents: 300, tone: [{ f: 1046, t: 100 }, { f: 0, t: 60 }, { f: 1046, t: 100 }, { f: 0, t: 60 }, { f: 1046, t: 180 }] },
  { key: 'ring-morning', name: '轻柔晨光', price_cents: 400, tone: [{ f: 392, t: 250 }, { f: 523, t: 250 }, { f: 659, t: 380 }] },
  { key: 'ring-cat', name: '猫猫撒娇', price_cents: 500, tone: [{ f: 740, t: 150 }, { f: 660, t: 150 }, { f: 880, t: 250 }, { f: 784, t: 320 }] },
  { key: 'ring-star', name: '星空旋律', price_cents: 600, tone: [{ f: 523, t: 200 }, { f: 523, t: 200 }, { f: 784, t: 200 }, { f: 784, t: 200 }, { f: 880, t: 200 }, { f: 880, t: 200 }, { f: 784, t: 380 }] },
];
const CATALOGS = { font: FONT_ITEMS, card: CARD_ITEMS, typing: TYPING_ITEMS, ringtone: RINGTONE_ITEMS };
const SLOTS = Object.keys(CATALOGS);

/* ---------------- SVIP 臻藏目录（轮15 H 项新增） ----------------
   臻藏单品/套装不可购买，只能 SVIP 免费领取（/claim-zc）；拥有关系仍存 dress_owned（key 前缀 zc-），零迁移。
   装备通道复用现有槽位：font/card 走 dress_equip 原槽；bubble 走 dress_equip 扩展槽 'bubble' 并回 bubbleColor
   （前端落 localStorage xc_diy_bme，与商城气泡同一渲染通道）；frame/entrance 装备时同步写
   users.eq_frame / users.eq_entrance（与商城件同一列、同一渲染端消费）。 */
const ZC_BUNDLES = [
  { key: 'liuxu', name: '鎏序', fam: '鎏金' },
  { key: 'xinglan', name: '星澜', fam: '星尘' },
  { key: 'yuejin', name: '月烬', fam: '焰火' },
  { key: 'jinyu', name: '金屿', fam: '极光' },
];
const ZC_ITEMS = [
  // 鎏序（香槟金）
  { key: 'zc-liuxu-bubble', bundle: 'liuxu', slot: 'bubble', name: '鎏序·气泡皮肤·典藏', color: '#f7e3b0' },
  { key: 'zc-liuxu-frame', bundle: 'liuxu', slot: 'frame', name: '鎏金·头像框·传说' },
  { key: 'zc-liuxu-font', bundle: 'liuxu', slot: 'font', name: '鎏序鎏金字', css: { weight: 800, gradient: 'linear-gradient(90deg,#a97b1e,#d9b45b,#f3dfa0,#d9b45b)' } },
  { key: 'zc-liuxu-card', bundle: 'liuxu', slot: 'card', name: '鎏序鎏金名片', css: { background: 'linear-gradient(135deg,rgba(250,243,220,.96),rgba(233,205,140,.88))' } },
  { key: 'zc-liuxu-entrance', bundle: 'liuxu', slot: 'entrance', name: '鎏金·入场特效·传说' },
  // 星澜（靛蓝星尘）
  { key: 'zc-xinglan-bubble', bundle: 'xinglan', slot: 'bubble', name: '星澜·气泡皮肤·典藏', color: '#d7dcff' },
  { key: 'zc-xinglan-frame', bundle: 'xinglan', slot: 'frame', name: '星河·头像框·传说' },
  { key: 'zc-xinglan-font', bundle: 'xinglan', slot: 'font', name: '星澜星尘字', css: { weight: 800, gradient: 'linear-gradient(90deg,#6366f1,#a5b4fc,#f3dfa0)' } },
  { key: 'zc-xinglan-card', bundle: 'xinglan', slot: 'card', name: '星澜名片', css: { background: 'linear-gradient(135deg,#23234d,#4c4a8a)', dark: 1 } },
  { key: 'zc-xinglan-entrance', bundle: 'xinglan', slot: 'entrance', name: '星尘·入场特效·传说' },
  // 月烬（暗紫余烬）
  { key: 'zc-yuejin-bubble', bundle: 'yuejin', slot: 'bubble', name: '月烬·气泡皮肤·典藏', color: '#e6d9f7' },
  { key: 'zc-yuejin-frame', bundle: 'yuejin', slot: 'frame', name: '霓虹·头像框·传说' },
  { key: 'zc-yuejin-font', bundle: 'yuejin', slot: 'font', name: '月烬余烬字', css: { weight: 800, gradient: 'linear-gradient(90deg,#7c3aed,#c084fc,#e8b34b)' } },
  { key: 'zc-yuejin-card', bundle: 'yuejin', slot: 'card', name: '月烬名片', css: { background: 'linear-gradient(135deg,#1d1430,#4c2a6e)', dark: 1 } },
  { key: 'zc-yuejin-entrance', bundle: 'yuejin', slot: 'entrance', name: '焰火·入场特效·传说' },
  // 金屿（青金）
  { key: 'zc-jinyu-bubble', bundle: 'jinyu', slot: 'bubble', name: '金屿·气泡皮肤·典藏', color: '#d3f2e4' },
  { key: 'zc-jinyu-frame', bundle: 'jinyu', slot: 'frame', name: '极光·头像框·传说' },
  { key: 'zc-jinyu-font', bundle: 'jinyu', slot: 'font', name: '金屿青金字', css: { weight: 800, gradient: 'linear-gradient(90deg,#0f766e,#5ec9b3,#e8cf8a)' } },
  { key: 'zc-jinyu-card', bundle: 'jinyu', slot: 'card', name: '金屿名片', css: { background: 'linear-gradient(135deg,#e9f7f1,#bfe6cf)' } },
  { key: 'zc-jinyu-entrance', bundle: 'jinyu', slot: 'entrance', name: '极光·入场特效·传说' },
];
const ZC_SLOTS = ['bubble', 'frame', 'font', 'card', 'entrance'];
const findZc = key => ZC_ITEMS.find(i => i.key === key) || null;
const findItem = key => {
  const zc = findZc(key);
  if (zc) return { ...zc, zc: true };
  for (const slot of SLOTS) { const it = CATALOGS[slot].find(i => i.key === key); if (it) return { ...it, slot }; }
  return null;
};
const ownedSet = uid => new Set(db.prepare('SELECT item_key FROM dress_owned WHERE user_id=?').all(uid).map(r => r.item_key));
function equippedOf(uid) {
  const out = { font: '', card: '', typing: '', ringtone: '', bubble: '', frame: '', entrance: '' };
  for (const r of db.prepare('SELECT slot, item_key FROM dress_equip WHERE user_id=?').all(uid)) if (r.slot in out) out[r.slot] = r.item_key || '';
  return out;
}
// sockets.js 用：某用户装备的输入状态文案（没装备返回 ''）
function typingTextOf(uid) {
  try {
    const r = db.prepare("SELECT item_key FROM dress_equip WHERE user_id=? AND slot='typing'").get(uid);
    if (!r || !r.item_key) return '';
    const it = TYPING_ITEMS.find(i => i.key === r.item_key);
    return it ? it.text : '';
  } catch { return ''; }
}

/* ---------------- 装扮中心 ---------------- */
router.get('/center', (req, res) => {
  const owned = ownedSet(req.userId);
  const lv = vipLevel(req.userId);
  const catalogs = {};
  for (const slot of SLOTS) catalogs[slot] = CATALOGS[slot].map(i => ({ ...i, owned: owned.has(i.key) }));
  res.json({
    catalogs, owned: [...owned], equipped: equippedOf(req.userId),
    vip_level: lv, is_svip: lv >= 2, free_rarities: ['普通', '稀有'],
    zc: {
      bundles: ZC_BUNDLES.map(b => ({ ...b, items: ZC_ITEMS.filter(i => i.bundle === b.key).map(i => ({ ...i, owned: owned.has(i.key) })) })),
      items: ZC_ITEMS.map(i => ({ ...i, owned: owned.has(i.key) })),
    },
  });
});

router.post('/buy', (req, res) => {
  const item = findItem(String((req.body || {}).item_key || ''));
  if (!item) return res.status(404).json({ msg: '装扮不存在' });
  if (item.zc) return res.status(403).json({ msg: '该装扮为 SVIP 专属臻藏内容，无法单独购买，开通 SVIP 即可全部解锁', need_svip: true });
  if (ownedSet(req.userId).has(item.key)) return res.status(400).json({ msg: '已经拥有这件装扮了' });
  if (item.price_cents > 0) {
    const pw = verifyPayAuth(req.userId, item.price_cents, req);
    if (!pw.ok) { try { require('../utils/sec24').audit(req.userId, 'pay_pw_blocked', 'dress_buy 无有效支付凭证拒付'); } catch {} return payAuthFail(res, pw); }
    if (!debit(req.userId, item.price_cents, 'dress_buy', 0, item.key, '个性装扮：' + item.name)) {
      return res.status(400).json({ msg: debitFailMsg(req.userId, item.price_cents, 'dress_buy') });
    }
  }
  db.prepare('INSERT INTO dress_owned (user_id, item_key, created_at) VALUES (?,?,?)').run(req.userId, item.key, now());
  res.json({ ok: true, item_key: item.key, price_cents: item.price_cents, balance_cents: walletOf(req.userId).balance_cents });
});

const setEquip = (uid, slot, key) => db.prepare('INSERT INTO dress_equip (user_id, slot, item_key) VALUES (?,?,?) ON CONFLICT(user_id, slot) DO UPDATE SET item_key=excluded.item_key').run(uid, slot, key);
router.post('/equip', (req, res) => {
  const slot = String((req.body || {}).slot || '');
  const key = String((req.body || {}).item_key || '');
  if (!SLOTS.includes(slot) && !ZC_SLOTS.includes(slot)) return res.status(400).json({ msg: '装扮槽位不存在' });
  if (!key) { // 卸下
    setEquip(req.userId, slot, '');
    if (slot === 'frame') { try { db.prepare('UPDATE users SET eq_frame=NULL WHERE id=?').run(req.userId); } catch {} }
    if (slot === 'entrance') { try { db.prepare('UPDATE users SET eq_entrance=NULL WHERE id=?').run(req.userId); } catch {} }
    return res.json({ ok: true, slot, item_key: '' });
  }
  const item = findItem(key);
  if (!item || item.slot !== slot) return res.status(400).json({ msg: '装扮与槽位不匹配' });
  if (!item.zc && !SLOTS.includes(slot)) return res.status(400).json({ msg: '装扮槽位不存在' });
  if (!ownedSet(req.userId).has(key)) return res.status(403).json({ msg: '尚未拥有这件装扮，先去购买' });
  setEquip(req.userId, slot, key);
  const out = { ok: true, slot, item_key: key };
  if (item.zc && slot === 'bubble') { out.bubbleColor = item.color; out.name = item.name; }
  if (item.zc && slot === 'frame') { try { db.prepare('UPDATE users SET eq_frame=? WHERE id=?').run('✦ ' + item.name, req.userId); } catch {} out.value = '✦ ' + item.name; }
  if (item.zc && slot === 'entrance') { try { db.prepare('UPDATE users SET eq_entrance=? WHERE id=?').run('✦ ' + item.name, req.userId); } catch {} out.value = '✦ ' + item.name; }
  res.json(out);
});

/* ---------------- SVIP 臻藏领取（服务端强制：仅 SVIP、不可购买） ---------------- */
router.post('/claim-zc', (req, res) => {
  if (vipLevel(req.userId) < 2) return res.status(403).json({ msg: '该装扮为 SVIP 专属臻藏内容，无法单独购买，开通 SVIP 即可全部解锁', need_svip: true });
  const body = req.body || {};
  let items = [];
  if (body.bundle) {
    if (!ZC_BUNDLES.some(b => b.key === String(body.bundle))) return res.status(404).json({ msg: '臻藏套装不存在' });
    items = ZC_ITEMS.filter(i => i.bundle === String(body.bundle));
  } else if (body.item_key) {
    const it = findZc(String(body.item_key));
    if (!it) return res.status(404).json({ msg: '臻藏装扮不存在' });
    items = [it];
  } else return res.status(400).json({ msg: '缺少领取目标' });
  const owned = ownedSet(req.userId);
  const ins = db.prepare('INSERT OR IGNORE INTO dress_owned (user_id, item_key, created_at) VALUES (?,?,?)');
  let got = 0;
  for (const it of items) if (!owned.has(it.key)) { ins.run(req.userId, it.key, now()); got++; }
  res.json({ ok: true, claimed: got, keys: items.map(i => i.key) });
});

// 公开装备（渲染他人消息字体/资料卡背景用）：只给 key + 样式定义，不给价格
router.get('/equip-of/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const eq = equippedOf(uid);
  const font = eq.font ? (FONT_ITEMS.find(i => i.key === eq.font) || findZc(eq.font)) : null;
  const card = eq.card ? (CARD_ITEMS.find(i => i.key === eq.card) || findZc(eq.card)) : null;
  const typing = eq.typing ? TYPING_ITEMS.find(i => i.key === eq.typing) : null;
  let entrance = '';
  try { const u = db.prepare('SELECT eq_entrance FROM users WHERE id=?').get(uid); entrance = (u && u.eq_entrance) || ''; } catch {}
  res.json({
    font: font ? { key: font.key, name: font.name, css: font.css } : null,
    card: card ? { key: card.key, name: card.name, css: card.css } : null,
    typing: typing ? { key: typing.key, name: typing.name, icon: typing.icon, text: typing.text } : null,
    entrance,
  });
});

/* ---------------- SVIP 免费领商城件（普通/稀有，展示/装备类） ---------------- */
const FREE_RARITIES = ['普通', '稀有'];
router.post('/claim-free', (req, res) => {
  if (vipLevel(req.userId) < 2) return res.status(403).json({ msg: 'SVIP 专享：开通 SVIP 后可免费领取普通/稀有装扮', need_svip: true });
  const item = ITEMS.find(i => i.id === String((req.body || {}).item_id || ''));
  if (!item) return res.status(404).json({ msg: '商品不存在' });
  if (!FREE_RARITIES.includes(item.rarity)) return res.status(400).json({ msg: `「${item.rarity}」稀有度不在 SVIP 免费领取范围内（仅普通/稀有）` });
  if (['growth', 'vipday'].includes(item.effect)) return res.status(400).json({ msg: '即时生效类商品不能免费领取' });
  const has = db.prepare('SELECT id FROM user_items WHERE user_id=? AND item_id=?').get(req.userId, item.id);
  if (has) return res.status(400).json({ msg: '已经拥有这件商品了' });
  db.prepare(`INSERT INTO user_items(user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?,1,?)
    ON CONFLICT(user_id, item_id) DO UPDATE SET qty = qty + 1`)
    .run(req.userId, item.id, item.name, item.category, item.icon, now());
  db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)')
    .run(req.userId, `🎁 SVIP 免费领取成功：${item.icon} ${item.name}（${item.categoryName}），已放入背包`, now());
  res.json({ ok: true, item_id: item.id, name: item.name });
});

/* ---------------- 等级报告 ---------------- */
function levelFriends(uid) {
  const { levelInfo } = require('./features29');
  const rows = db.prepare('SELECT u.id, u.username, u.avatar, u.growth_value FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=?').all(uid);
  const meRow = db.prepare('SELECT id, username, avatar, growth_value FROM users WHERE id=?').get(uid);
  const all = [...rows.map(r => ({ ...r, is_me: 0 })), ...(meRow ? [{ ...meRow, is_me: 1 }] : [])];
  return all.map(r => {
    const info = levelInfo(r.growth_value || 0);
    return { user_id: r.id, username: r.username, avatar: r.avatar || '', is_me: !!r.is_me, growth: info.growth, level: info.level, mascot: info.mascot };
  }).sort((a, b) => b.growth - a.growth);
}
router.get('/level-report', (req, res) => {
  const { levelInfo } = require('./features29');
  const u = db.prepare('SELECT created_at, growth_value, growth_boost_until, growth_boost_mult FROM users WHERE id=?').get(req.userId);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const t = now();
  const regDays = Math.max(1, Math.floor((t - (u.created_at || t)) / DAY) + 1);
  // 登录天数：login_logs 按本地日期去重
  const daySet = new Set(db.prepare("SELECT DISTINCT date(created_at/1000, 'unixepoch', 'localtime') d FROM login_logs WHERE user_id=?").all(req.userId).map(r => r.d).filter(Boolean));
  const dayStr = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }; // 本地 yyyy-mm-dd，与 SQL localtime 对齐
  let streak = 0;
  let cursor = t;
  if (!daySet.has(dayStr(cursor))) cursor -= DAY; // 今天还没登录记录时从昨天起算（streak 未断）
  while (daySet.has(dayStr(cursor))) { streak++; cursor -= DAY; }
  const info = levelInfo(u.growth_value || 0);
  const vipMult = [1, 2, 3][vipLevel(req.userId)] || 1;
  const boostActive = (u.growth_boost_until || 0) > t;
  const boostMult = boostActive ? (u.growth_boost_mult || 1) : 1;
  const list = levelFriends(req.userId);
  const myIdx = list.findIndex(r => r.is_me);
  res.json({
    reg_days: regDays,
    login_days_total: daySet.size,
    login_streak: streak,
    growth: info.growth, level: info.level, mascot: info.mascot,
    next_need: info.next_need,
    // 无成长流水表：今日明细用「当前成长值 / 距下一级 / 按每日登录成长估算天数」如实给
    growth_detail: {
      current: info.growth, next_need: info.next_need,
      est_days: info.next_need > 0 ? Math.ceil(info.next_need / vipMult) : 0,
      basis: '按每日登录成长（会员倍率后）估算，不含任务/活动成长',
    },
    accel: {
      base: 1, vip_daily_mult: vipMult, boost_mult: boostMult, boost_active: boostActive,
      note: '每日登录成长 = 基础 1 点 × 会员倍率（普通 ×1 / VIP ×2 / SVIP ×3）；成长加速包有效期内，任务等成长入账再 ×' + (boostActive ? boostMult : 2) + '（当前' + (boostActive ? '生效中' : '未生效') + '）',
    },
    friend_rank: myIdx >= 0 ? myIdx + 1 : list.length,
    friend_total: list.length,
    podium: list.slice(0, 3),
    friends: list,
  });
});

/* ---------------- 用户存储清理 ---------------- */
function bucketOf(url) {
  const cat = fa.classify(fa.baseName(url), '');
  if (cat === 'image') return 'image';
  if (cat === 'video') return 'video';
  if (cat === 'audio') return 'audio';
  return 'file';
}
const BUCKETS = { image: '图片', video: '视频', audio: '语音', file: '文件' };
router.get('/storage/me', (req, res) => {
  const rows = db.prepare('SELECT url, size FROM upload_ledger WHERE user_id=?').all(req.userId);
  const by = { image: { count: 0, bytes: 0 }, video: { count: 0, bytes: 0 }, audio: { count: 0, bytes: 0 }, file: { count: 0, bytes: 0 } };
  let total = 0;
  for (const r of rows) { const b = bucketOf(r.url); by[b].count++; by[b].bytes += r.size || 0; total += r.size || 0; }
  const q = quotaOf(req.userId);
  res.json({ used: total, quota: q.quota, remaining: Math.max(0, q.quota - total), override: q.override, vip_level: q.vip_level, tiers: q.tiers, tiers_mb: q.tiers_mb, by_kind: by, labels: BUCKETS });
});
router.get('/storage/files', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1') || 1);
  const size = Math.min(100, Math.max(1, parseInt(req.query.size || '30') || 30));
  const kind = String(req.query.kind || '');
  let rows = db.prepare('SELECT id, url, size, created_at FROM upload_ledger WHERE user_id=? ORDER BY id DESC').all(req.userId)
    .map(r => ({ ...r, name: fa.baseName(r.url), kind: bucketOf(r.url) }));
  if (kind && BUCKETS[kind]) rows = rows.filter(r => r.kind === kind);
  const total = rows.length;
  res.json({ total, page, size, list: rows.slice((page - 1) * size, page * size) });
});
router.post('/storage/delete', (req, res) => {
  const body = req.body || {};
  let rows = [];
  if (body.all_kind && BUCKETS[body.all_kind]) {
    rows = db.prepare('SELECT id, url, size FROM upload_ledger WHERE user_id=?').all(req.userId)
      .filter(r => bucketOf(r.url) === body.all_kind);
  } else if (Array.isArray(body.ledger_ids) && body.ledger_ids.length) {
    const ids = body.ledger_ids.map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 500);
    if (ids.length) rows = db.prepare(`SELECT id, url, size FROM upload_ledger WHERE user_id=? AND id IN (${ids.map(() => '?').join(',')})`).all(req.userId, ...ids);
  }
  if (!rows.length) return res.status(400).json({ msg: '没有可删除的文件' });
  let freed = 0, deleted = 0, filesRemoved = 0;
  for (const r of rows) {
    db.prepare('DELETE FROM upload_ledger WHERE id=? AND user_id=?').run(r.id, req.userId);
    freed += r.size || 0; deleted++;
    // 台账行删掉后再查引用：消息/动态等还引用着就不真删磁盘文件
    if (fa.countRefs(r.url) === 0) {
      const full = fa.resolveUploadPath(r.url);
      if (full) { try { if (fs.existsSync(full)) { fs.unlinkSync(full); filesRemoved++; } } catch {} }
    }
  }
  const q = quotaOf(req.userId);
  res.json({ ok: true, deleted, freed_bytes: freed, files_removed: filesRemoved, used: q.used, quota: q.quota });
});

module.exports = router;
module.exports.typingTextOf = typingTextOf;
module.exports.CATALOGS = CATALOGS;
