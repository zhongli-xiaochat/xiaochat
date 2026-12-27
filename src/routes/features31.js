/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f31：悬浮窗系统 + 灵动岛（应用内模拟岛）后端。
   - 用户设置云同步：user_kv 通用键值（悬浮球位置/透明度/打开的小窗/岛开关与偏移/勿扰 等），跨设备一致。
   - 备忘（user_kv.float_memo）与待办（float_todos 表）云端 CRUD。
   - 只读聚合：钱包迷你（只读展示，不碰钱路口径）、彩票迷你、自选股（stock_watch 表 + market 行情）。
   - 站长全局开关：site_settings.float_features / island_events（JSON），用户端 /config 实时下发。
   红线：本模块不写钱包、不动账本；岛/小窗不采集任何数据。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const market = require('../utils/market');

const router = express.Router();
router.use(auth);

db.exec(`
CREATE TABLE IF NOT EXISTS user_kv (
  user_id INTEGER NOT NULL, k TEXT NOT NULL, v TEXT DEFAULT '', updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, k)
);
CREATE TABLE IF NOT EXISTS float_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  text TEXT NOT NULL, done INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_float_todos_user ON float_todos(user_id, id);
CREATE TABLE IF NOT EXISTS stock_watch (
  user_id INTEGER NOT NULL, stock_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, stock_key)
);
`);

/* ---------------- 玩法 / 岛事件注册表（与前端 features31.js 保持同名） ---------------- */
const FLOAT_FEATURES = [
  'ball_menu', 'call_mini', 'live_mini', 'feed_pip', 'voice_bar', 'msg_preview',
  'redpacket_tip', 'memo', 'todo', 'calculator', 'timer', 'lottery_cd',
  'stock_watch', 'wallet_mini', 'my_qrcode', 'loc_status', 'transfer_progress',
  'group_game', 'owner_contact', 'dnd',
];
const ISLAND_EVENTS = [
  'call', 'message', 'call_timer', 'voice', 'live_start', 'redpacket',
  'lottery_win', 'timer_done', 'transfer_done', 'stock_alert',
];
const SETTING_KEYS = [
  'float_enabled', 'float_ball_pos', 'float_opacity', 'float_open',
  'island_enabled', 'island_events', 'island_offset_y', 'island_offset_x',
  'island_stay_ms', 'dnd_until', 'timer_state',
];

function siteJson(key) {
  try {
    const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
    return r && r.value ? JSON.parse(r.value) : {};
  } catch { return {}; }
}
function siteMap(key, allKeys) {
  const saved = siteJson(key);
  const out = {};
  allKeys.forEach(k => { out[k] = saved[k] !== undefined ? !!saved[k] : true; });
  return out;
}
function kvGet(uid, k) {
  const r = db.prepare('SELECT v FROM user_kv WHERE user_id=? AND k=?').get(uid, k);
  return r ? r.v : null;
}
function kvSet(uid, k, v) {
  db.prepare('INSERT INTO user_kv(user_id,k,v,updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id,k) DO UPDATE SET v=excluded.v, updated_at=excluded.updated_at')
    .run(uid, k, String(v == null ? '' : v), Date.now());
}

/* ---------------- 配置下发：个人设置 + 站长全局开关 ---------------- */
router.get('/config', (req, res) => {
  const rows = db.prepare('SELECT k, v FROM user_kv WHERE user_id=?').all(req.userId);
  const settings = {};
  rows.forEach(r => { if (SETTING_KEYS.includes(r.k)) settings[r.k] = r.v; });
  res.json({
    settings,
    site: {
      features: siteMap('float_features', FLOAT_FEATURES), /* v1.23.18 仅白名单键下发，site_settings 其余隐藏开关不外泄 */
      island: siteMap('island_events', ISLAND_EVENTS),
    },
    server_now: Date.now(),
  });
});

router.put('/settings', (req, res) => {
  const { key, value } = req.body || {};
  if (!SETTING_KEYS.includes(key)) return res.status(400).json({ msg: '不允许的设置项' });
  const v = String(value == null ? '' : value);
  if (v.length > 4000) return res.status(400).json({ msg: '设置内容过长' });
  kvSet(req.userId, key, v);
  res.json({ ok: true, key, value: v });
});

/* ---------------- 备忘（云端单文档） ---------------- */
router.get('/memo', (req, res) => res.json({ content: kvGet(req.userId, 'float_memo') || '' }));
router.put('/memo', (req, res) => {
  const content = String((req.body || {}).content || '').slice(0, 5000);
  kvSet(req.userId, 'float_memo', content);
  res.json({ ok: true, content });
});
router.delete('/memo', (req, res) => {
  db.prepare("DELETE FROM user_kv WHERE user_id=? AND k='float_memo'").run(req.userId);
  res.json({ ok: true });
});

/* ---------------- 待办（云端清单） ---------------- */
router.get('/todos', (req, res) => {
  res.json(db.prepare('SELECT * FROM float_todos WHERE user_id=? ORDER BY done, id DESC LIMIT 200').all(req.userId));
});
router.post('/todos', (req, res) => {
  const text = String((req.body || {}).text || '').trim().slice(0, 200);
  if (!text) return res.status(400).json({ msg: '待办内容不能为空' });
  const cnt = db.prepare('SELECT COUNT(*) c FROM float_todos WHERE user_id=?').get(req.userId).c;
  if (cnt >= 200) return res.status(400).json({ msg: '待办最多 200 条' });
  const info = db.prepare('INSERT INTO float_todos(user_id, text, done, created_at) VALUES (?,?,0,?)').run(req.userId, text, Date.now());
  res.json(db.prepare('SELECT * FROM float_todos WHERE id=?').get(Number(info.lastInsertRowid)));
});
router.put('/todos/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM float_todos WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!t) return res.status(404).json({ msg: '待办不存在' });
  const b = req.body || {};
  const text = b.text !== undefined ? String(b.text).trim().slice(0, 200) : t.text;
  const done = b.done !== undefined ? (b.done ? 1 : 0) : t.done;
  if (!text) return res.status(400).json({ msg: '待办内容不能为空' });
  db.prepare('UPDATE float_todos SET text=?, done=? WHERE id=?').run(text, done, t.id);
  res.json(db.prepare('SELECT * FROM float_todos WHERE id=?').get(t.id));
});
router.delete('/todos/:id', (req, res) => {
  db.prepare('DELETE FROM float_todos WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

/* ---------------- 钱包迷你（只读展示） ---------------- */
function transferDiscountBp() {
  const r = db.prepare("SELECT value FROM site_settings WHERE key='transfer_discount_bp'").get();
  const bp = r ? Number(r.value) : 10000;
  return Number.isFinite(bp) && bp >= 1000 && bp <= 10000 ? bp : 10000;
}
router.get('/wallet-mini', (req, res) => {
  const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(req.userId);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const sums = db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN amount_cents>0 THEN amount_cents ELSE 0 END),0) AS in_c,
    COALESCE(SUM(CASE WHEN amount_cents<0 THEN -amount_cents ELSE 0 END),0) AS out_c
    FROM wallet_txns WHERE user_id=? AND created_at>=?`).get(req.userId, dayStart.getTime());
  const disc = db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(discount_cents),0) s FROM transfers
    WHERE from_id=? AND created_at>=? AND discount_cents>0`).get(req.userId, dayStart.getTime());
  res.json({
    balance_cents: w ? w.balance_cents : 0,
    today_in_cents: sums.in_c, today_out_cents: sums.out_c,
    discount_bp: transferDiscountBp(),
    discount_today_cents: disc.s, discount_today_count: disc.c,
  });
});

/* ---------------- 彩票迷你 ---------------- */
function nextDrawAt(nowTs) {
  const d = new Date(nowTs); d.setHours(12, 0, 0, 0);
  if (nowTs >= d.getTime()) d.setDate(d.getDate() + 1);
  return d.getTime();
}
router.get('/lottery-mini', (req, res) => {
  const mine = db.prepare("SELECT COUNT(*) c FROM lottery_tickets WHERE user_id=? AND status='pending'").get(req.userId).c;
  const unclaimed = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(prize_cents),0) s FROM lottery_tickets WHERE user_id=? AND status!='pending' AND prize_cents>0 AND claimed_at=0").get(req.userId);
  res.json({ next_draw_at: nextDrawAt(Date.now()), my_pending: mine, unclaimed_count: unclaimed.c, unclaimed_cents: unclaimed.s });
});

/* ---------------- 自选股 ---------------- */
const GOLD = { code: 'GOLD', name: '黄金', market: 'GOLD', sector: '贵金属', base_cents: 61200, real: 1 };
function findStock(key) {
  if (key === 'GOLD:GOLD' || key === 'GOLD') return GOLD;
  if (market.byCode[key]) return market.byCode[key];
  const hit = market.STOCKS.find(s => s.code === key); // 容错：只填代码时自动匹配
  return hit || null;
}
function keyOf(st) { return st.market + ':' + st.code; }
router.get('/watch', (req, res) => {
  const rows = db.prepare('SELECT stock_key FROM stock_watch WHERE user_id=? ORDER BY created_at').all(req.userId);
  res.json(rows.map(r => {
    const st = findStock(r.stock_key);
    if (!st) return { key: r.stock_key, missing: true };
    const q = market.quote(st);
    return { key: r.stock_key, code: q.code, name: q.name, price_cents: q.price_cents, change_pct: q.change_pct };
  }));
});
router.post('/watch', (req, res) => {
  const raw = String((req.body || {}).key || '').trim();
  const st = findStock(raw);
  if (!st) return res.status(404).json({ msg: '股票不存在（填代码如 600519，或 GOLD）' });
  const key = keyOf(st);
  const cnt = db.prepare('SELECT COUNT(*) c FROM stock_watch WHERE user_id=?').get(req.userId).c;
  if (cnt >= 30) return res.status(400).json({ msg: '自选最多 30 只' });
  db.prepare('INSERT OR IGNORE INTO stock_watch(user_id, stock_key, created_at) VALUES (?,?,?)').run(req.userId, key, Date.now());
  res.json({ ok: true, key });
});
router.delete('/watch/:key', (req, res) => {
  db.prepare('DELETE FROM stock_watch WHERE user_id=? AND stock_key=?').run(req.userId, req.params.key /* fix1298 Express已解码,二次decode畸形编码500 */);
  res.json({ ok: true });
});
router.get('/quotes', (req, res) => {
  const keys = String(req.query.keys || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 30);
  res.json(keys.map(k => {
    const st = findStock(k);
    if (!st) return { key: k, missing: true };
    const q = market.quote(st);
    return { key: keyOf(st), code: q.code, name: q.name, price_cents: q.price_cents, change_pct: q.change_pct };
  }));
});

/* ---------------- 站长直达 ---------------- */
router.get('/owner-contact', (req, res) => {
  const o = db.prepare("SELECT id, username, avatar FROM users WHERE role='owner' ORDER BY id LIMIT 1").get();
  if (!o) return res.status(404).json({ msg: '暂无站长账号' });
  res.json(o);
});

module.exports = router;
module.exports.FLOAT_FEATURES = FLOAT_FEATURES;
module.exports.ISLAND_EVENTS = ISLAND_EVENTS;
