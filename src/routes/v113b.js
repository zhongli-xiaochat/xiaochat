/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.13.0 追加) 后端新模块 B：彩蛋奖励 / 抽奖转盘奖池 / 性能包商店与真实限速 / 延迟优化。
 * 只新增本文件，不改其他文件。挂载（父级在 server.js 负责）：
 *   const v113b = require('./routes/v113b');
 *   app.use('/api', v113b.userRouter);            // /api/v113/egg|wheel|speedpack|latency/*
 *   app.use('/admin/api', v113b.adminRouter);     // /admin/api/v113/egg|wheel|speedpack/*（须挂主 admin 路由之前，自带鉴权）
 *   // 真实限速（须在对应路由/静态服务之前；中间件自带可选鉴权解析 Bearer/xc_media Cookie，
 *   // 不依赖路由内的 auth 先跑，游客/签名链接按基础档）：
 *   app.use('/api/upload', v113b.speedLimitMiddleware('up'));                    // 上传：请求流令牌桶
 *   app.use('/uploads', v113b.speedLimitMiddleware('down'));                     // 下载：响应流令牌桶（挂在 uploadsGuard 之前或之后均可，建议之前，见文件尾）
 *   // 可选：全局接口耗时采样（不挂也能用，latency/report 的 server_api 只含本模块路由）：
 *   app.use(v113b.latencyTimingMiddleware);
 *   // 可选：常用只读 GET 响应缓存（按用户隔离、ETag/304），示例见文件尾。
 * 约定（与 v113.js 一致）：响应 { code:0, msg:'ok', data }，错误 { code:<http>, msg }；
 *   用户鉴权 middleware/auth.auth（req.userId）；后台 adminAuth（req.admin），站长 isOwner 恒放行；
 *   配置存 v113_config（key=egg/wheel/speedpack），审计写 v113_audit + 管理员操作另写 admin-log 哈希链。
 * 钱/奖品衔接（全部真实落现有账本/表，不自创余额）：
 *   金币 = 钱包分（同 retention 口径），走 wallet.credit/debit（wallets + wallet_txns 哈希账本）；
 *   SVIP 天数走 membership.grantVip（users.vip_level/vip_until）；
 *   虚拟股票持仓写 stock_holdings（+stock_lots2 记当日批次走 T+1、stock_trades 留痕、stock_accounts 无户自动开户）；
 *   彩票券写 lottery_tickets（pending + draw_at=+60s，由 features29 巡检逐票开奖）；
 *   加速包写 v113_speedpack_orders，并镜像一份 legacy speed_packs（utils/speed.tierOf / f25 下载限速立即可见）。
 * 定价依据：现有 VIP ¥88/月（membership.PLANS[1].months[1]=8800 分，SVIP ¥888/月）；
 *   性能包 30 天 = VIP 月价一半 = ¥44（4400 分），7/90 天按天数比例折算，后台可改单价/天数档。
 * 速率口径：MB/s（1 MB = 1024×1024 字节）。基础档上/下行各 2 MB/s，加速 8 MB/s，极速 15 MB/s；
 *   实际速率还受服务器带宽上限（配置 server_bandwidth_mbps，0=未配置）与并发共享限制，
 *   接口如实返回 effective 与说明，不承诺超过物理带宽。
 */
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { idemMiddleware } = require('../utils/idempotency1289');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

/* ================= 建表（IF NOT EXISTS，模块加载即建） ================= */
function init() {
  try { require('../utils/wheel-shared').init(); } catch {}
  db.exec(`
CREATE TABLE IF NOT EXISTS v113_config (
  key TEXT PRIMARY KEY, value TEXT DEFAULT '', updated_by INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS v113_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT DEFAULT 'admin', actor_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', target_type TEXT DEFAULT '', target_id TEXT DEFAULT '',
  detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_v113_audit_t ON v113_audit(created_at);
CREATE TABLE IF NOT EXISTS v113_egg_claims (
  user_id INTEGER NOT NULL, egg_id TEXT NOT NULL, coins_cents INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, egg_id)
);
CREATE TABLE IF NOT EXISTS v113_wheel_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, day TEXT NOT NULL,
  prize_key TEXT NOT NULL, prize_label TEXT DEFAULT '', detail TEXT DEFAULT '{}',
  idem_key TEXT DEFAULT '', result_json TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_v113_wheel_user_day ON v113_wheel_draws(user_id, day);
CREATE UNIQUE INDEX IF NOT EXISTS idx_v113_wheel_idem ON v113_wheel_draws(user_id, idem_key) WHERE idem_key<>'';
CREATE TABLE IF NOT EXISTS v113_wheel_stock (
  prize_key TEXT PRIMARY KEY, stock INTEGER NOT NULL DEFAULT -1, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS v113_speedpack_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, plan_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'combo', rate_up_mbps REAL NOT NULL DEFAULT 2, rate_down_mbps REAL NOT NULL DEFAULT 2,
  days INTEGER NOT NULL DEFAULT 30, price_cents INTEGER NOT NULL DEFAULT 0, source TEXT DEFAULT 'buy',
  starts_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_v113_speedpack_user ON v113_speedpack_orders(user_id, expires_at);
-- 以下为衔接现有系统的表（正常已由各自模块建好，这里 IF NOT EXISTS 兜底加载顺序，结构与原模块一致）
CREATE TABLE IF NOT EXISTS speed_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT DEFAULT '',
  rate_kbps INTEGER NOT NULL, until INTEGER NOT NULL, perf_flag INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_accounts (
  user_id INTEGER PRIMARY KEY, cash_cents INTEGER DEFAULT 0, debt_cents INTEGER DEFAULT 0,
  frozen INTEGER DEFAULT 0, opened_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  shares INTEGER NOT NULL, avg_cost_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1, margin_cents INTEGER DEFAULT 0,
  UNIQUE(user_id, code_key, leverage)
);
CREATE TABLE IF NOT EXISTS stock_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL, side TEXT NOT NULL,
  shares INTEGER NOT NULL, price_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1,
  pnl_cents INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_lots2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  leverage INTEGER DEFAULT 1, day_key TEXT NOT NULL, shares INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lottery_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
  numbers TEXT DEFAULT '{}', period TEXT DEFAULT '', status TEXT DEFAULT 'pending',
  tier INTEGER DEFAULT 0, prize_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0,
  capped INTEGER DEFAULT 0, reduced INTEGER DEFAULT 0, bonus_bp INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, drawn_at INTEGER DEFAULT 0, claimed_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, version_name TEXT DEFAULT '',
  latency_ms INTEGER DEFAULT -1, startup_ms INTEGER DEFAULT -1, cache_hit_rate REAL DEFAULT -1,
  cache_hits INTEGER DEFAULT 0, cache_miss INTEGER DEFAULT 0, saved_bytes INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
`);
  // lottery_tickets 后补列（与 features29 同口径，幂等）
  for (const [col, def] of [['draw_at', 'INTEGER DEFAULT 0'], ['win_numbers', "TEXT DEFAULT ''"], ['seen', 'INTEGER DEFAULT 1']]) {
    try {
      const cols = db.prepare('PRAGMA table_info(lottery_tickets)').all().map(c => c.name);
      if (cols.length && !cols.includes(col)) db.exec(`ALTER TABLE lottery_tickets ADD COLUMN ${col} ${def}`);
    } catch {}
  }
  for (const [col, def] of [['opened_at', 'INTEGER DEFAULT 0'], ['interest_cents', 'INTEGER DEFAULT 0'], ['last_interest_at', 'INTEGER DEFAULT 0']]) {
    try {
      const cols = db.prepare('PRAGMA table_info(stock_holdings)').all().map(c => c.name);
      if (cols.length && !cols.includes(col)) db.exec(`ALTER TABLE stock_holdings ADD COLUMN ${col} ${def}`);
    } catch {}
  }
}
init();
try { require('../utils/wheel-shared').init(); } catch {} // (v1.14.2) 表建好后再补 paid/points_cost 列

/* ================= 通用小工具（同 v113.js 口径） ================= */
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) err(res, 500, '服务器内部错误：' + (e && e.message || e));
});
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const N = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const I = (v, lo, hi, dflt) => Math.floor(N(v, lo, hi, dflt));
const DAY = 86400000;
function todayStr(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
/* 同步事务（嵌套用 SAVEPOINT，与 wallet/stock-trade 的 withTxn 可互相嵌套） */
let spSeq = 0;
function withTxn(fn) {
  if (db.isTransaction) {
    const sp = 'xc_v113b_sp_' + (++spSeq);
    db.exec('SAVEPOINT ' + sp);
    try { const r = fn(); db.exec('RELEASE ' + sp); return r; }
    catch (e) { try { db.exec('ROLLBACK TO ' + sp); db.exec('RELEASE ' + sp); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function audit(req, action, targetType, targetId, detail) {
  const isAdmin = !!(req && req.admin);
  const actorId = isAdmin ? req.admin.id : (req && req.userId) || 0;
  try {
    db.prepare('INSERT INTO v113_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(isAdmin ? 'admin' : 'user', actorId, S(action, 60), S(targetType, 40), S(targetId, 80),
        JSON.stringify(detail || {}).slice(0, 2000), (req && req.ip) || '', Date.now());
  } catch {}
  if (isAdmin) { try { writeLog(actorId, 'v113b_' + action, targetType || '', Number(targetId) || 0, detail || {}, req.ip); } catch {} }
}
function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return err(res, 403, permDeniedMsg(perms[0]), { perm: perms[0] });
  };
}
function getConfig(key, dflt) {
  try {
    const r = db.prepare('SELECT value FROM v113_config WHERE key=?').get(key);
    if (r && r.value !== '') { try { return JSON.parse(r.value); } catch { return r.value; } }
  } catch {}
  return dflt;
}
function setConfig(key, value, adminId) {
  db.prepare('INSERT INTO v113_config(key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at')
    .run(key, JSON.stringify(value), adminId || 0, Date.now());
}
const wallet = () => require('./wallet'); // 懒加载防循环依赖（同 features16 口径）

/* ================= 1) 彩蛋 =================
 * 每账号每彩蛋限领一次：v113_egg_claims 主键 (user_id, egg_id) 防刷，
 * 先落台账再发金币、同事务，重复领取直接回 already，不二次入账。 */
const EGG_DEFAULTS = {
  enabled: 1,
  eggs: [
    { egg_id: 'zhongli_logo', name: '标志彩蛋', hint: '在首页标志上多点几下试试', coins_cents: 888,
      message: '被你发现啦！这是站长藏在标志里的彩蛋，金币已到账，感谢你陪小聊长大。' },
    { egg_id: 'zhongli_about', name: '站长站长的关于页彩蛋', hint: '去「关于小聊」里仔细看看版本号', coins_cents: 666,
      message: '站长站长在关于页留了小惊喜：愿你每次打开小聊，都有人惦记。金币已到账。' },
    { egg_id: 'zhongli_mascot', name: '吉祥物彩蛋', hint: '摸摸吉祥物，它好像有话说', coins_cents: 1288,
      message: '吉祥物替站长给你递了个红包：摸摸头，好运常伴。金币已到账。' },
    { egg_id: 'zhongli_night', name: '深夜彩蛋', hint: '夜深人静时，小聊里有盏灯', coins_cents: 1888,
      message: '深夜还醒着？站长陪你熬夜，但记得早点休息。金币已到账，晚安。' },
    { egg_id: 'zhongli_signature', name: '签名彩蛋', hint: '站长的签名里藏着两个字', coins_cents: 999,
      message: '彩蛋被你找到了——这是站长亲手埋的彩蛋，金币已到账。' },
  ],
};
function eggConfig() {
  const saved = getConfig('egg', null) || {};
  const eggs = (Array.isArray(saved.eggs) && saved.eggs.length ? saved.eggs : EGG_DEFAULTS.eggs)
    .filter(e => e && /^[a-z0-9_]{2,40}$/.test(String(e.egg_id || '')))
    .map(e => ({ egg_id: String(e.egg_id), name: S(e.name, 60) || String(e.egg_id), hint: S(e.hint, 120),
      coins_cents: I(e.coins_cents, 0, 10000000, 0), message: S(e.message, 300) }));
  return { enabled: saved.enabled === undefined ? 1 : (saved.enabled ? 1 : 0), eggs: eggs.length ? eggs : EGG_DEFAULTS.eggs };
}

const userRouter = express.Router();

/* 接口耗时采样（本模块路由自带；父级挂 latencyTimingMiddleware 时靠标记去重） */
const apiTimings = [];
function recordTiming(req, res) {
  if (req._v113bTimed) return;
  req._v113bTimed = true;
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const p = String(req.originalUrl || req.path || '').split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id');
    apiTimings.push({ p, ms: Math.round(ms * 10) / 10, at: Date.now(), code: res.statusCode });
    if (apiTimings.length > 2000) apiTimings.splice(0, apiTimings.length - 2000);
  });
}
function latencyTimingMiddleware(req, res, next) { recordTiming(req, res); next(); }
userRouter.use((req, res, next) => { recordTiming(req, res); next(); });

userRouter.get('/v113/egg/list', auth, (req, res) => {
  const cfg = eggConfig();
  const claimed = new Set(db.prepare('SELECT egg_id FROM v113_egg_claims WHERE user_id=?').all(req.userId).map(r => r.egg_id));
  ok(res, { enabled: cfg.enabled, eggs: cfg.eggs.map(e => ({ ...e, claimed: claimed.has(e.egg_id) })) });
});
userRouter.post('/v113/egg/claim', auth, ah(async (req, res) => {
  const cfg = eggConfig();
  if (!cfg.enabled) return err(res, 400, '彩蛋活动暂未开启');
  const eggId = S((req.body || {}).egg_id, 40);
  const egg = cfg.eggs.find(e => e.egg_id === eggId);
  if (!egg) return err(res, 404, '这个彩蛋不存在（egg_id 不对）');
  const out = withTxn(() => {
    const info = db.prepare('INSERT OR IGNORE INTO v113_egg_claims(user_id, egg_id, coins_cents, created_at) VALUES (?,?,?,?)')
      .run(req.userId, egg.egg_id, egg.coins_cents, Date.now());
    if (!info.changes) return { already: true, coins_cents: 0 };
    if (egg.coins_cents > 0) wallet().credit(req.userId, egg.coins_cents, 'egg_reward', 0, egg.egg_id, '彩蛋奖励：' + egg.name);
    return { already: false, coins_cents: egg.coins_cents };
  });
  audit(req, out.already ? 'egg_claim_repeat' : 'egg_claim', 'egg', egg.egg_id, { coins_cents: out.coins_cents });
  ok(res, { egg_id: egg.egg_id, name: egg.name, already: out.already, coins_cents: out.coins_cents,
    message: out.already ? '这个彩蛋你已经领过啦，金币每人每蛋只发一次。' : egg.message,
    balance_cents: wallet().walletOf(req.userId).balance_cents });
}));

/* ================= 2) 抽奖转盘 =================
 * 服务端按权重抽奖（crypto 随机），库存 v113_wheel_stock 条件扣减（-1=不限量），
 * 每日次数上限防刷，抽奖+扣库存+发奖+落记录同一事务，任一步失败全回滚。
 * 概率全站统一、奖池接口公示 pct，不做按人暗箱（同 features16 旧转盘红线）。 */
const PRIZE_TYPES = ['none', 'coins', 'lottery', 'svip', 'stock', 'speedpack', 'egg_rare'];
const WHEEL_DEFAULTS = {
  enabled: 1,
  daily_limit: 10, // (v1.14.2) 每日免费 10 次，双转盘共享
  paid_enabled: 1, paid_price_cents: 1000, paid_daily_limit: 0, // (v1.14.4) 付费抽扣抽奖账户 ¥10/次，0=不限次
  /* 现金等价期望（金币¥3/¥15/¥70+稀有彩蛋¥88.88+彩票券/股票保守估值，见 wheel-shared）
   * 约 ¥6.57/次，付费 ¥10 返奖率约 65.7%；旧档 ¥1/¥5/¥20 仅约 26.8%（配 ¥100 时 2.7%），已废弃。 */
  prizes: [
    { key: 'none', label: '谢谢参与', type: 'none', weight: 24, stock: -1 },
    { key: 'coins_100', label: '金币 ¥3', type: 'coins', weight: 25, stock: -1, coins_cents: 300 },
    { key: 'coins_500', label: '金币 ¥15', type: 'coins', weight: 14, stock: -1, coins_cents: 1500 },
    { key: 'coins_2000', label: '金币 ¥70', type: 'coins', weight: 4, stock: -1, coins_cents: 7000 },
    { key: 'lottery_1', label: '彩票券 ×1', type: 'lottery', weight: 14, stock: 1000, lottery_type: 'daletou', count: 1 },
    { key: 'svip_1', label: 'SVIP 1 天', type: 'svip', weight: 3, stock: 200, days: 1 },
    { key: 'svip_7', label: 'SVIP 7 天', type: 'svip', weight: 0.5, stock: 30, days: 7 },
    { key: 'stock_gift', label: '虚拟股票持仓', type: 'stock', weight: 6, stock: 300, code_key: 'A:000725', shares: 5 },
    { key: 'speed_3d', label: '组合加速包 3 天', type: 'speedpack', weight: 9, stock: 300, plan_key: 'combo_boost', days: 3 },
    { key: 'egg_rare', label: '稀有彩蛋 ¥88.88', type: 'egg_rare', weight: 0.5, stock: 20, coins_cents: 8888 },
  ],
};
function sanitizePrize(p) {
  if (!p || !/^[a-z0-9_]{2,40}$/.test(String(p.key || '')) || !PRIZE_TYPES.includes(p.type)) return null;
  const out = { key: String(p.key), label: S(p.label, 60) || String(p.key), type: p.type,
    weight: N(p.weight, 0, 10000, 0), stock: I(p.stock, -1, 1000000, -1) };
  if (p.type === 'coins' || p.type === 'egg_rare') out.coins_cents = I(p.coins_cents, 0, 10000000, 0);
  if (p.type === 'lottery') { out.lottery_type = ['daletou', 'shuangseqiu'].includes(p.lottery_type) ? p.lottery_type : 'daletou'; out.count = I(p.count, 1, 10, 1); }
  if (p.type === 'svip') out.days = I(p.days, 1, 365, 1);
  if (p.type === 'stock') { out.code_key = S(p.code_key, 30) || 'A:000725'; out.shares = I(p.shares, 1, 100000, 1); }
  if (p.type === 'speedpack') { out.plan_key = S(p.plan_key, 40) || 'combo_boost'; out.days = I(p.days, 1, 365, 3); }
  return out;
}
function wheelConfig() {
  const saved = getConfig('wheel', null) || {};
  let prizes = (Array.isArray(saved.prizes) && saved.prizes.length ? saved.prizes : WHEEL_DEFAULTS.prizes)
    .map(sanitizePrize).filter(Boolean);
  if (!prizes.length) prizes = WHEEL_DEFAULTS.prizes.map(sanitizePrize);
  const shared = require('../utils/wheel-shared').config(); // (v1.14.2) 免费/付费口径与幸运转盘共享
  return { enabled: saved.enabled === undefined ? 1 : (saved.enabled ? 1 : 0),
    daily_limit: shared.daily_limit, paid_enabled: shared.paid_enabled,
    paid_price_cents: shared.paid_price_cents, paid_daily_limit: shared.paid_daily_limit, prizes };
}
/* 库存以 v113_wheel_stock 为准（抽奖扣减落这里）；配置里的 stock 是后台设定值，
   首次出现/后台改设定时同步进库存表（见 admin PUT）。 */
/* 返奖率护栏存量迁移（一次性）：线上曾把付费价配到 ¥100（幸运转盘现金返奖率 1.08%）。
 * 付费开启且任一转盘回算超 30%–85% 时，单次价重置回 ¥10；奶蛙奖表在 ¥10 仍超界
 * （旧默认奖表）则一并重置为新默认奖表。区间内的后台自定义原样保留，之后保存走护栏校验。 */
function wheelReturnRates(cfg) {
  const ws = require('../utils/wheel-shared');
  return { lucky_wheel: ws.luckyReturnRate(cfg.paid_price_cents),
    naiwa_wheel: ws.naiwaReturnRate(cfg.prizes, cfg.paid_price_cents),
    min: ws.rtpGuard.RTP_MIN, max: ws.rtpGuard.RTP_MAX };
}
try {
  if (!db.prepare("SELECT value FROM site_settings WHERE key='wheel_rtp_guard_v1'").get()) {
    const cfg = wheelConfig(); const ws = require('../utils/wheel-shared');
    const rates = wheelReturnRates(cfg);
    if (cfg.paid_enabled && !(ws.rtpGuard.inRange(rates.lucky_wheel) && ws.rtpGuard.inRange(rates.naiwa_wheel))) {
      const prizes = ws.rtpGuard.inRange(ws.naiwaReturnRate(cfg.prizes, 1000))
        ? cfg.prizes : WHEEL_DEFAULTS.prizes.map(sanitizePrize).filter(Boolean);
      setConfig('wheel', { enabled: cfg.enabled, daily_limit: cfg.daily_limit,
        paid_enabled: cfg.paid_enabled, paid_price_cents: 1000,
        paid_daily_limit: cfg.paid_daily_limit, prizes }, 0);
      audit(null, 'wheel_rtp_guard_migration', 'config', 'wheel',
        { from_price_cents: cfg.paid_price_cents, to_price_cents: 1000, rates });
    }
    db.prepare("INSERT INTO site_settings(key,value) VALUES('wheel_rtp_guard_v1','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
} catch (e) { console.error('wheel rtp guard migration', e.message); }
function stockOf(prize) {
  const r = db.prepare('SELECT stock FROM v113_wheel_stock WHERE prize_key=?').get(prize.key);
  if (r) return r.stock;
  db.prepare('INSERT OR IGNORE INTO v113_wheel_stock(prize_key, stock, updated_at) VALUES (?,?,?)')
    .run(prize.key, prize.stock, Date.now());
  return prize.stock;
}
function sampleNums(max, k) {
  const pool = Array.from({ length: max }, (_, i) => i + 1);
  const out = [];
  for (let i = 0; i < k; i++) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out.sort((a, b) => a - b);
}
/* 奖品真实发放（调用方已在事务内）。返回 detail 供前端展示/审计。 */
function grantPrize(uid, prize) {
  const now = Date.now();
  switch (prize.type) {
    case 'none': return { message: '谢谢参与，明天再来试试手气。' };
    case 'coins': {
      const wid = require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key,
        label: prize.label, reward_type: 'coins', amount: prize.coins_cents, defer: true });
      return { coins_cents: prize.coins_cents, warehouse_id: wid, warehouse: true,
        message: '已放入奖品仓库，去「我的仓库」领取或点立即使用兑换码到账。' };
    }
    case 'egg_rare': {
      const wid = require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key,
        label: prize.label, reward_type: 'coins', amount: prize.coins_cents, defer: true });
      db.prepare('INSERT OR IGNORE INTO v113_egg_claims(user_id, egg_id, coins_cents, created_at) VALUES (?,?,?,?)')
        .run(uid, 'zhongli_wheel_rare', prize.coins_cents, now);
      return { coins_cents: prize.coins_cents, warehouse_id: wid, warehouse: true,
        message: '稀有彩蛋！奖品已放入奖品仓库，去领取吧。' };
    }
    case 'svip': {
      const wid = require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key,
        label: prize.label, reward_type: 'svip_days', amount: prize.days, defer: true });
      return { svip_days: prize.days, warehouse_id: wid, warehouse: true,
        message: '已放入奖品仓库，去「我的仓库」领取或点立即使用兑换码到账。' };
    }
    case 'lottery': {
      const type = prize.lottery_type || 'daletou';
      const period = todayStr().replace(/-/g, '');
      const tickets = [];
      for (let i = 0; i < (prize.count || 1); i++) {
        const numbers = type === 'daletou'
          ? { front: sampleNums(35, 5), back: sampleNums(12, 2) }
          : { red: sampleNums(33, 6), blue: [crypto.randomInt(16) + 1] };
        const info = db.prepare(`INSERT INTO lottery_tickets(user_id, type, numbers, period, status, created_at, draw_at, seen)
          VALUES (?,?,?,?, 'pending', ?, ?, 0)`).run(uid, type, JSON.stringify(numbers), period, now, now + 60000);
        tickets.push({ id: Number(info.lastInsertRowid), type, numbers, period, draw_at: now + 60000 });
      }
      require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key, label: prize.label, reward_type: 'item', amount: prize.count || 1, defer: false, detail: { tickets: tickets.map(t => t.id) } });
      return { tickets, warehouse: true, message: '彩票券已入账并记入奖品仓库，1 分钟后自动开奖，去彩票页看结果。' };
    }
    case 'stock': {
      const market = require('../utils/market');
      let st = market.byCode[prize.code_key];
      if (!st) st = market.byCode['A:000725'];
      const codeKey = st.market + ':' + st.code;
      const q = market.quote(st);
      const price = Math.max(1, Math.floor(q.price_cents || st.base_cents || 100));
      const shares = prize.shares;
      const value = price * shares;
      // 无股票账户自动开户（赠送持仓不走 ¥1000 首存门槛，现金为 0）
      db.prepare('INSERT OR IGNORE INTO stock_accounts(user_id, cash_cents, debt_cents, frozen, opened_at) VALUES (?,0,0,0,?)')
        .run(uid, now);
      const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(uid, codeKey);
      let holdingId;
      if (ex) {
        const totalShares = ex.shares + shares;
        const avg = Math.round((ex.avg_cost_cents * ex.shares + value) / totalShares);
        db.prepare('UPDATE stock_holdings SET shares=?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?')
          .run(totalShares, avg, value, ex.id);
        holdingId = ex.id;
      } else {
        const info = db.prepare(`INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents, opened_at, last_interest_at)
          VALUES (?,?,?,?,1,?,?,?)`).run(uid, codeKey, shares, price, value, now, now);
        holdingId = Number(info.lastInsertRowid);
      }
      // 当日批次记 stock_lots2：赠送股同样走 T+1，明日才可卖（与买入同口径）
      try { db.prepare('INSERT INTO stock_lots2(user_id, code_key, leverage, day_key, shares) VALUES (?,?,1,?,?)').run(uid, codeKey, todayStr(), shares); } catch {}
      db.prepare(`INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at)
        VALUES (?,?, 'gift', ?, ?, ?, 1, 0, ?, ?)`).run(uid, codeKey, shares, price, value, '转盘赠送持仓 ' + prize.label, now);
      require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key, label: prize.label, reward_type: 'item', amount: shares, defer: false, detail: { code_key: codeKey, shares } });
      return { holding_id: holdingId, code_key: codeKey, name: st.name, shares, price_cents: price, value_cents: value, warehouse: true,
        message: '虚拟股票持仓已入账（stock_holdings），T+1 明日可卖，去股票页查看。' };
    }
    case 'speedpack': {
      const order = grantSpeedpack(uid, prize.plan_key, prize.days, 0, 'wheel');
      require('../utils/prize-warehouse').addPrize(uid, { source: 'naiwa_wheel', prize_key: prize.key, label: prize.label, reward_type: 'item', amount: prize.days, defer: false, detail: { plan_key: prize.plan_key, days: prize.days } });
      return { speedpack: order, warehouse: true, message: '加速包已开通并记入奖品仓库，上传/下载限速档位立即生效。' };
    }
    default: return {};
  }
}
function wheelPoolOut(uid) {
  const cfg = wheelConfig();
  const prizes = cfg.prizes.map(p => ({ ...p, stock: stockOf(p) }));
  const totalW = prizes.filter(p => p.weight > 0 && p.stock !== 0).reduce((s, p) => s + p.weight, 0);
  const ws = require('../utils/wheel-shared');
  const usedToday = uid ? ws.freeUsedToday(uid) : 0;
  return { enabled: cfg.enabled, daily_limit: cfg.daily_limit, used_today: usedToday,
    paid_return_rate: wheelReturnRates({ ...cfg, prizes }).naiwa_wheel,
    left_today: Math.max(0, cfg.daily_limit - usedToday),
    ...(uid ? ws.stateOut(uid) : { paid_enabled: cfg.paid_enabled, paid_price_cents: cfg.paid_price_cents, paid_daily_limit: cfg.paid_daily_limit }),
    prizes: prizes.map(p => ({ key: p.key, label: p.label, type: p.type, weight: p.weight,
      pct: totalW > 0 && p.stock !== 0 ? Math.round(p.weight / totalW * 10000) / 100 : 0,
      stock: p.stock, sold_out: p.stock === 0,
      coins_cents: p.coins_cents, days: p.days, shares: p.shares, code_key: p.code_key,
      lottery_type: p.lottery_type, count: p.count, plan_key: p.plan_key })) };
}
userRouter.get('/v113/wheel/pool', auth, (req, res) => { res.setHeader('Deprecation', 'true'); res.setHeader('Link', '</api/v113/wheel/info>; rel="successor-version"'); ok(res, wheelPoolOut(req.userId)); }); /* fix1301 只读旧别名保留保旧 APK（无资金动作、无风险），标 Deprecation 引导改 /info，不恒 410 断旧版转盘展示 */
userRouter.get('/v113/wheel/info', auth, (req, res) => ok(res, wheelPoolOut(req.userId))); // (v1.14.2) 前端别名，旧版调用 /info 404
userRouter.post('/v113/wheel/draw', auth, idemMiddleware('wheel:v113-draw'), ah(async (req, res) => {
  const cfg = wheelConfig();
  if (!cfg.enabled) return err(res, 400, '抽奖转盘暂未开启');
  const ws = require('../utils/wheel-shared');
  const body = req.body || {};
  const idemKey = S(body.idem_key || req.headers['idempotency-key'], 128);
  if (idemKey) {
    const old = db.prepare('SELECT result_json FROM v113_wheel_draws WHERE user_id=? AND idem_key=?').get(req.userId, idemKey);
    if (old && old.result_json) { const replay = { ...safeObj(old.result_json), idempotent: true };
      req.idemTxnFinalize({ code: 0, msg: '操作成功', data: replay }, 200); return ok(res, replay); }
  }
  /* (v1.14.4) 免费次数双转盘共享；用完不锁定、不冷静期——从抽奖账户秒扣 ¥10/次继续抽，不用再输密码 */
  const freeLeft = ws.freeLeft(req.userId);
  const wantPaid = freeLeft <= 0;
  if (wantPaid) {
    if (!cfg.paid_enabled) return err(res, 400, '今日免费抽奖次数已用完（每日 ' + cfg.daily_limit + ' 次，两个转盘共享），付费抽奖暂未开启，明天再来', { code2: 'FREE_USED_UP', ...ws.stateOut(req.userId) });
    if (cfg.paid_daily_limit > 0 && ws.paidUsedToday(req.userId) >= cfg.paid_daily_limit) {
      return err(res, 400, '今日付费抽奖次数已达上限（每日 ' + cfg.paid_daily_limit + ' 次），明天再来', { code2: 'PAID_LIMIT', ...ws.stateOut(req.userId) });
    }
    /* 返奖率护栏（运行时兜底）：存量/直改 DB 使任一转盘超 30%–85% 时暂停付费抽，免费不受影响 */
    const wsGuard = require('../utils/wheel-shared');
    const ratesNow = wheelReturnRates(cfg);
    if (!wsGuard.rtpGuard.inRange(ratesNow.naiwa_wheel) || !wsGuard.rtpGuard.inRange(ratesNow.lucky_wheel)) {
      return err(res, 400, '付费抽奖暂停：当前单次价 ¥' + (cfg.paid_price_cents / 100).toFixed(2) +
        ' 回算返奖率（奶蛙转盘 ' + wsGuard.rtpGuard.pct(ratesNow.naiwa_wheel) + ' / 幸运转盘 ' +
        wsGuard.rtpGuard.pct(ratesNow.lucky_wheel) + '）超出 30%–85% 护栏，请联系站长在后台调整单次价/奖池（免费次数可继续用）',
        { code2: 'RTP_OUT_OF_RANGE', return_rates: ratesNow, ...ws.stateOut(req.userId) });
    }
    if (!body.pay_confirm) {
      return err(res, 400, '今日免费次数已用完（每日 ' + cfg.daily_limit + ' 次，两个转盘共享），付费抽奖 ¥' + (cfg.paid_price_cents / 100) + '/次（抽奖账户秒扣）',
        { code2: 'NEED_PAID_CONFIRM', need_paid_confirm: true, ...ws.stateOut(req.userId) });
    }
    if (ws.accountOf(req.userId) < cfg.paid_price_cents) {
      return err(res, 400, '抽奖账户余额不足：付费抽奖 ¥' + (cfg.paid_price_cents / 100) + '/次，当前余额 ¥' + (ws.accountOf(req.userId) / 100).toFixed(2) + '，先充值抽奖账户',
        { code2: 'WHEEL_ACCOUNT_NOT_ENOUGH', need_recharge: true, ...ws.stateOut(req.userId) });
    }
  }
  let result;
  try {
    result = withTxn(() => {
      if (idemKey) {
        const old = db.prepare('SELECT result_json FROM v113_wheel_draws WHERE user_id=? AND idem_key=?').get(req.userId, idemKey);
        if (old && old.result_json) { const replay = { ...JSON.parse(old.result_json), idempotent: true };
          req.idemTxnFinalize({ code: 0, msg: '操作成功', data: replay }, 200); return replay; }
      }
      const day = ws.dayStr();
      // 事务内复查免费/付费判定，防并发把免费次数抽超或重复扣抽奖账户
      const stillFree = ws.freeLeft(req.userId) > 0;
      let paid = 0, costCents = 0;
      if (!stillFree) {
        if (!wantPaid || !body.pay_confirm) { const e = new Error('今日免费次数已用完，付费抽奖 ¥' + (cfg.paid_price_cents / 100) + '/次'); e.status = 400; e.extra = { code2: 'NEED_PAID_CONFIRM', need_paid_confirm: true }; throw e; }
        if (!ws.debitAccount(req.userId, cfg.paid_price_cents, 'spin', 'v113_wheel', '奶蛙大转盘付费抽奖')) {
          const e = new Error('抽奖账户余额不足：付费抽奖 ¥' + (cfg.paid_price_cents / 100) + '/次，先充值抽奖账户');
          e.status = 400; e.extra = { code2: 'WHEEL_ACCOUNT_NOT_ENOUGH', need_recharge: true }; throw e;
        }
        paid = 1; costCents = cfg.paid_price_cents;
      }
      const candidates = cfg.prizes.filter(p => p.weight > 0 && stockOf(p) !== 0);
      const totalW = candidates.reduce((s, p) => s + p.weight, 0);
      if (!candidates.length || totalW <= 0) { const e = new Error('奖池已抽空或未配置，请联系站长补货'); e.status = 400; throw e; }
      let r = crypto.randomInt(Math.max(1, Math.round(totalW * 10000))) / 10000;
      let prize = candidates[candidates.length - 1];
      for (const p of candidates) { r -= p.weight; if (r < 0) { prize = p; break; } }
      const curStock = stockOf(prize);
      if (curStock > 0) {
        const info = db.prepare('UPDATE v113_wheel_stock SET stock=stock-1, updated_at=? WHERE prize_key=? AND stock>0')
          .run(Date.now(), prize.key);
        if (!info.changes) { const e = new Error('该奖品刚被抽空，请再抽一次'); e.status = 409; throw e; }
      }
      const detail = grantPrize(req.userId, prize);
      const out = { prize_key: prize.key, label: prize.label, type: prize.type, detail, paid: !!paid, cost_cents: costCents,
        ...ws.stateOut(req.userId), used_today: ws.freeUsedToday(req.userId) + (paid ? 0 : 1),
        left_today: Math.max(0, cfg.daily_limit - ws.freeUsedToday(req.userId) - (paid ? 0 : 1)), daily_limit: cfg.daily_limit };
      // stateOut 在落记录前算，free_left 手动扣掉本次免费抽
      if (!paid) { out.free_left = out.left_today; out.free_used_today = out.used_today; }
      db.prepare(`INSERT INTO v113_wheel_draws(user_id, day, prize_key, prize_label, detail, idem_key, result_json, paid, points_cost, cost_cents, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, day, prize.key, prize.label,
        JSON.stringify(detail).slice(0, 2000), idemKey, JSON.stringify(out).slice(0, 4000), paid, 0, costCents, Date.now());
      audit(req, 'wheel_draw', 'wheel', prize.key, { label: prize.label, type: prize.type, paid: !!paid, cost_cents: costCents });
      req.idemTxnFinalize({ code: 0, msg: '操作成功', data: out }, 200); /* fix1300 扣款+发奖+审计+幂等结果同事务 */
      return out;
    });
  } catch (e) {
    if (e && e.status) return err(res, e.status, e.message, e.extra || {});
    throw e;
  }
  ok(res, result);
}));
userRouter.get('/v113/wheel/history', auth, (req, res) => {
  const rows = db.prepare('SELECT id, day, prize_key, prize_label, created_at FROM v113_wheel_draws WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  ok(res, { list: rows, ...wheelPoolOut(req.userId) });
});

/* ================= 3) 性能包商店 =================
 * 定价：VIP 月价 ¥88（membership.PLANS[1].months[1]=8800 分）的一半 = ¥44/30 天。
 * 档位（MB/s，1MB=1024×1024B）：基础 2/2；上传极速 15/2；下载极速 2/15；组合加速 8/8。
 * 三个包同价、按方向取舍（单方向极速 vs 双方向加速），后台可改单价/天数/速率/带宽上限。 */
const VIP_MONTHLY_CENTS = 8800; // membership.js PLANS[1].months[1]，VIP ¥88/月（SVIP ¥888/月）
const SPEEDPACK_DEFAULTS = {
  enabled: 1,
  base_up_mbps: 2, base_down_mbps: 2,
  price_cents_30d: VIP_MONTHLY_CENTS / 2, // 4400 = ¥44
  days_options: [7, 30, 90],
  server_bandwidth_mbps: 0, // 0=未配置（不做全局封顶，但接口如实说明实际受带宽/并发限制）；后台填真实带宽后全局共享令牌桶封顶
  plans: [
    { plan_key: 'up_extreme', name: '上传极速包', kind: 'up', rate_up_mbps: 15, rate_down_mbps: 2,
      desc: '上传极速 15 MB/s，下载基础 2 MB/s（发大文件/视频快）' },
    { plan_key: 'down_extreme', name: '下载极速包', kind: 'down', rate_up_mbps: 2, rate_down_mbps: 15,
      desc: '下载极速 15 MB/s，上传基础 2 MB/s（下文件/看原图视频快）' },
    { plan_key: 'combo_boost', name: '组合加速包', kind: 'combo', rate_up_mbps: 8, rate_down_mbps: 8,
      desc: '上传+下载双向加速 8 MB/s（收发都快）' },
  ],
};
function speedpackConfig() {
  const saved = getConfig('speedpack', null) || {};
  let plans = (Array.isArray(saved.plans) && saved.plans.length ? saved.plans : SPEEDPACK_DEFAULTS.plans)
    .filter(p => p && /^[a-z0-9_]{2,40}$/.test(String(p.plan_key || '')))
    .map(p => ({ plan_key: String(p.plan_key), name: S(p.name, 40) || String(p.plan_key),
      kind: ['up', 'down', 'combo'].includes(p.kind) ? p.kind : 'combo',
      rate_up_mbps: N(p.rate_up_mbps, 0.1, 1000, 2), rate_down_mbps: N(p.rate_down_mbps, 0.1, 1000, 2),
      desc: S(p.desc, 160) }));
  if (!plans.length) plans = SPEEDPACK_DEFAULTS.plans;
  const daysOptions = (Array.isArray(saved.days_options) && saved.days_options.length ? saved.days_options : SPEEDPACK_DEFAULTS.days_options)
    .map(d => I(d, 1, 3650, 30)).filter((d, i, a) => a.indexOf(d) === i).sort((a, b) => a - b);
  return { enabled: saved.enabled === undefined ? 1 : (saved.enabled ? 1 : 0),
    base_up_mbps: N(saved.base_up_mbps, 0.1, 1000, SPEEDPACK_DEFAULTS.base_up_mbps),
    base_down_mbps: N(saved.base_down_mbps, 0.1, 1000, SPEEDPACK_DEFAULTS.base_down_mbps),
    price_cents_30d: I(saved.price_cents_30d, 0, 10000000, SPEEDPACK_DEFAULTS.price_cents_30d),
    days_options: daysOptions.length ? daysOptions : SPEEDPACK_DEFAULTS.days_options,
    server_bandwidth_mbps: N(saved.server_bandwidth_mbps, 0, 100000, 0),
    plans };
}
const priceForDays = (cfg, days) => Math.round(cfg.price_cents_30d * days / 30);
function pricingBasis(cfg) {
  return { vip_monthly_cents: VIP_MONTHLY_CENTS, vip_monthly_yuan: VIP_MONTHLY_CENTS / 100,
    svip_monthly_cents: 88800, basis: '性能包 30 天定价 = VIP 月价 ¥88 的一半 = ¥' + (cfg.price_cents_30d / 100).toFixed(2) +
      '（membership.PLANS VIP 1 个月 8800 分）；其他天数按天数比例折算，后台可调单价。',
    price_cents_30d: cfg.price_cents_30d, unit: '速率单位 MB/s（1 MB = 1024×1024 字节）' };
}
function bandwidthNote(cfg) {
  const bw = cfg.server_bandwidth_mbps;
  return { server_bandwidth_mbps: bw,
    note: bw > 0
      ? '服务器总带宽上限 ' + bw + ' Mbps（≈' + (bw / 8).toFixed(2) + ' MB/s）全站共享：单人实际速率不超过档位速率与带宽剩余的较小值，多人同时传输时按带宽共享，极速档在带宽不足时以带宽为准。'
      : '服务器带宽上限未在后台配置（server_bandwidth_mbps=0）：档位速率是单人上限，实际速率还受服务器真实带宽、并发人数与你的网络限制，带宽不足时以实际带宽为准，不承诺跑满档位。' };
}
/* 开通/续期一个性能包（买/转盘赠送共用）：同 plan_key 续期顺延，不同包并行取最高档。
   同步镜像 legacy speed_packs，让 utils/speed.tierOf 与 f25 下载限速立即认新档。 */
function grantSpeedpack(uid, planKey, days, priceCents, source) {
  const cfg = speedpackConfig();
  const plan = cfg.plans.find(p => p.plan_key === planKey) || cfg.plans.find(p => p.plan_key === 'combo_boost') || cfg.plans[0];
  const now = Date.now();
  const cur = db.prepare('SELECT MAX(expires_at) m FROM v113_speedpack_orders WHERE user_id=? AND plan_key=? AND expires_at>?')
    .get(uid, plan.plan_key, now);
  const startsAt = now;
  const expiresAt = Math.max(now, (cur && cur.m) || 0) + days * DAY;
  const info = db.prepare(`INSERT INTO v113_speedpack_orders(user_id, plan_key, kind, rate_up_mbps, rate_down_mbps,
      days, price_cents, source, starts_at, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(uid, plan.plan_key, plan.kind, plan.rate_up_mbps, plan.rate_down_mbps, days, priceCents || 0, source || 'buy', startsAt, expiresAt, now);
  try { // legacy 镜像：rate_kbps 为下载档（KB/s 口径，1MB=1024KB）
    db.prepare('INSERT INTO speed_packs(user_id, kind, rate_kbps, until, perf_flag, created_at) VALUES (?,?,?,?,1,?)')
      .run(uid, 'v113b_' + plan.plan_key, Math.round(plan.rate_down_mbps * 1024), expiresAt, now);
  } catch {}
  return { id: Number(info.lastInsertRowid), plan_key: plan.plan_key, name: plan.name, kind: plan.kind,
    rate_up_mbps: plan.rate_up_mbps, rate_down_mbps: plan.rate_down_mbps, days,
    price_cents: priceCents || 0, source: source || 'buy', starts_at: startsAt, expires_at: expiresAt };
}
/* 用户当前有效速率：基础档 / legacy 档（VIP 2、SVIP 5、旧速度包，KB/s→MB/s）/ 新性能包，三者取高，不降级老权益 */
function effectiveRates(uid) {
  const cfg = speedpackConfig();
  let up = cfg.base_up_mbps, down = cfg.base_down_mbps, source = '基础档';
  if (uid) {
    try {
      const legacy = require('../utils/speed').tierOf(uid);
      const legacyMbps = (legacy.rate_kbps || 0) / 1024;
      if (legacyMbps > down) { down = legacyMbps; source = legacy.source || '会员/旧速度包'; }
    } catch {}
    const rows = db.prepare('SELECT * FROM v113_speedpack_orders WHERE user_id=? AND expires_at>?').all(uid, Date.now());
    for (const r of rows) {
      if (r.rate_up_mbps > up) { up = r.rate_up_mbps; source = '性能包'; }
      if (r.rate_down_mbps > down) { down = r.rate_down_mbps; source = '性能包'; }
    }
  }
  const bwCapMbps = cfg.server_bandwidth_mbps > 0 ? cfg.server_bandwidth_mbps / 8 : 0;
  return { up_mbps: up, down_mbps: down, source,
    effective_up_mbps: bwCapMbps ? Math.min(up, bwCapMbps) : up,
    effective_down_mbps: bwCapMbps ? Math.min(down, bwCapMbps) : down,
    ...bandwidthNote(cfg) };
}
function isOwnerUid(uid) {
  if (!uid) return false;
  try {
    const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
    return !!(u && isOwner(u));
  } catch { return false; }
}
userRouter.get('/v113/speedpack/plans', auth, (req, res) => {
  const cfg = speedpackConfig();
  ok(res, { enabled: cfg.enabled, base: { up_mbps: cfg.base_up_mbps, down_mbps: cfg.base_down_mbps, name: '基础档' },
    tiers: [{ name: '基础档', mbps: 2 }, { name: '加速档', mbps: 8 }, { name: '极速档', mbps: 15 }],
    plans: cfg.plans.map(p => ({ ...p, options: cfg.days_options.map(days => ({ days, price_cents: priceForDays(cfg, days) })) })),
    pricing: pricingBasis(cfg), ...bandwidthNote(cfg), mine: effectiveRates(req.userId) });
});
userRouter.post('/v113/speedpack/buy', auth, idemMiddleware('v113:speedpack-buy'), ah(async (req, res) => {
  const cfg = speedpackConfig();
  if (!cfg.enabled) return err(res, 400, '性能包商店暂未开启');
  if (!require('../utils/vip').isUnlocked(req.userId, 'wallet')) return err(res, 403, '你的钱包已被管理员禁用，无法购买', { locked: 'wallet' });
  const planKey = S((req.body || {}).plan_key, 40);
  const days = I((req.body || {}).days, 0, 3650, 0);
  const plan = cfg.plans.find(p => p.plan_key === planKey);
  if (!plan) return err(res, 400, '性能包规格不存在（plan_key 不对）');
  if (!cfg.days_options.includes(days)) return err(res, 400, '时长只能选 ' + cfg.days_options.join('/') + ' 天');
  const price = priceForDays(cfg, days);
  const pw = wallet().verifyPayAuth(req.userId, price, req); // 复用现有统一消费验密（支付密码/扫脸凭证）
  if (!pw.ok) return wallet().payAuthFail(res, pw);
  let order;
  try {
    order = withTxn(() => {
      if (price > 0 && !wallet().debit(req.userId, price, 'speedpack_v113', 0, plan.plan_key,
        plan.name + ' ' + days + ' 天（上行 ' + plan.rate_up_mbps + ' MB/s / 下行 ' + plan.rate_down_mbps + ' MB/s）')) {
        const e = new Error(wallet().debitFailMsg(req.userId, price, 'speedpack_v113')); e.status = 400; throw e;
      }
      return grantSpeedpack(req.userId, plan.plan_key, days, price, 'buy');
    });
  } catch (e) { if (e && e.status) return err(res, e.status, e.message); throw e; }
  audit(req, 'speedpack_buy', 'speedpack', order.id, { plan_key: plan.plan_key, days, price_cents: price });
  ok(res, { order, pricing: pricingBasis(cfg), mine: effectiveRates(req.userId),
    balance_cents: wallet().walletOf(req.userId).balance_cents });
}));
userRouter.get('/v113/speedpack/mine', auth, (req, res) => {
  const now = Date.now();
  const orders = db.prepare('SELECT * FROM v113_speedpack_orders WHERE user_id=? ORDER BY expires_at DESC LIMIT 30').all(req.userId)
    .map(r => ({ ...r, active: r.expires_at > now }));
  ok(res, { rates: effectiveRates(req.userId), orders, pricing: pricingBasis(speedpackConfig()) });
});

/* ================= 4) 真实限速中间件 =================
 * 令牌桶：容量 = max(64KB, 速率×0.25s)（小突发，平均速率严格=档位）。
 * down：包装 res.write/res.end，64KB 切片排队按桶放行，队列积压时 write 返回 false
 *       触发 pipe 背压，排空后 emit('drain')；与 compression/static 的 pipe 兼容，
 *       字节不变（Content-Length/Range 语义不受影响，只是变慢）。
 * up：监听 req data 计量，桶透支即 req.pause()，按透支量/速率定时 resume；
 *       下游 multer/busboy 收到的数据平均速率=档位（单 chunk 突发 ≤64KB 量级）。
 * 全局带宽：server_bandwidth_mbps>0 时另有全站共享桶（上/下行各一），与个人桶同时满足才放行。
 * 站长恒放行（不限速）；游客/签名链接按基础档。 */
const MB = 1024 * 1024;
class TokenBucket {
  constructor(rateBps) { this.rate = Math.max(1024, rateBps); this.capacity = Math.max(65536, this.rate * 0.25); this.tokens = this.capacity; this.last = Date.now(); }
  setRate(rateBps) { this.refill(); this.rate = Math.max(1024, rateBps); this.capacity = Math.max(65536, this.rate * 0.25); this.tokens = Math.min(this.tokens, this.capacity); }
  refill() { const now = Date.now(); this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) / 1000 * this.rate); this.last = now; }
  /* 尝试消费 n 字节：够则扣并返回 0；不够返回需等待毫秒（不扣） */
  tryConsume(n) { this.refill(); if (this.tokens >= n) { this.tokens -= n; return 0; } return Math.ceil((n - this.tokens) / this.rate * 1000); }
  /* 只看需等待多久（不扣）：双桶（个人+全站共享）都就绪才真正扣，避免一桶扣了另一桶没过 */
  waitFor(n) { this.refill(); return this.tokens >= n ? 0 : Math.ceil((n - this.tokens) / this.rate * 1000); }
  /* 透支消费（上传已收到数据只能事后暂停）：扣到负数，返回需暂停毫秒 */
  consumeDebt(n) { this.refill(); this.tokens -= n; return this.tokens < 0 ? Math.ceil(-this.tokens / this.rate * 1000) : 0; }
}
const globalBuckets = { up: null, down: null };
function globalBucket(kind) {
  const bw = speedpackConfig().server_bandwidth_mbps;
  if (!(bw > 0)) return null;
  const rateBps = bw * 1000 * 1000 / 8; // Mbps→字节/秒（带宽口径 1Mbps=10^6 bit/s）
  if (!globalBuckets[kind]) globalBuckets[kind] = new TokenBucket(rateBps);
  else if (Math.abs(globalBuckets[kind].rate - rateBps) > 1) globalBuckets[kind].setRate(rateBps);
  return globalBuckets[kind];
}
function resolveUid(req) {
  if (req.userId) return req.userId;
  try {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) {
      const p = jwt.verify(h.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
      if ((!p.aud || p.aud === 'xiaochat-user') && p.uid) return p.uid;
    }
  } catch {}
  try { return require('../utils/media').cookieValid(req) || 0; } catch { return 0; }
}
function speedLimitMiddleware(kind, opts = {}) {
  const isUp = kind === 'up';
  return (req, res, next) => {
    try {
      if (opts.skipPaths && opts.skipPaths.test(req.path || req.url || '')) return next();
      const uid = resolveUid(req);
      if (uid && isOwnerUid(uid)) { res.setHeader('X-Speed-Limit-Mbps', 'unlimited-owner'); return next(); } // 站长恒放行
      const rates = effectiveRates(uid);
      const mbps = isUp ? rates.up_mbps : rates.down_mbps;
      const rateBps = mbps * MB;
      res.setHeader('X-Speed-Limit-Mbps', String(mbps));
      res.setHeader('X-Speed-Kind', isUp ? 'up' : 'down');
      res.setHeader('X-Speed-Source', encodeURIComponent(rates.source || '基础档'));
      req._v113bSpeed = { uid, kind: isUp ? 'up' : 'down', mbps };
      const bucket = new TokenBucket(rateBps);
      const shared = globalBucket(isUp ? 'up' : 'down');
      if (isUp) {
        if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
        let paused = false, timer = null, closed = false;
        req.on('data', chunk => {
          const wait = Math.max(bucket.consumeDebt(chunk.length), shared ? shared.consumeDebt(chunk.length) : 0);
          if (wait > 0 && !paused && !closed) {
            paused = true;
            try { req.pause(); } catch {}
            timer = setTimeout(() => { paused = false; if (!closed) { try { req.resume(); } catch {} } }, Math.min(wait, 60000));
            if (timer.unref) timer.unref();
          }
        });
        req.on('close', () => { closed = true; if (timer) clearTimeout(timer); });
        return next();
      }
      // down：包装响应流
      if (req.method === 'HEAD') return next();
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      const queue = []; // {buf, cb} | {end:true, cb}
      let queueBytes = 0, timer = null, closed = false, waitingDrain = false;
      const pump = () => {
        if (closed || waitingDrain) return;
        while (queue.length) {
          const head = queue[0];
          if (head.end) { queue.shift(); origEnd(head.cb); return; }
          const wait = Math.max(bucket.waitFor(head.buf.length), shared ? shared.waitFor(head.buf.length) : 0);
          if (wait > 0) {
            if (!timer) timer = setTimeout(() => { timer = null; pump(); }, Math.min(Math.max(wait, 5), 60000));
            if (timer && timer.unref) timer.unref();
            return;
          }
          bucket.tryConsume(head.buf.length);
          if (shared) shared.tryConsume(head.buf.length);
          queue.shift(); queueBytes -= head.buf.length;
          const canContinue = origWrite(head.buf, head.cb);
          if (!canContinue) { // 下游背压：等 drain 再继续
            waitingDrain = true;
            res.once('drain', () => { waitingDrain = false; pump(); });
            return;
          }
        }
        if (!queue.length) { try { res.emit('drain'); } catch {} }
      };
      const enqueue = (chunk, cb) => {
        if (chunk && chunk.length) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
          for (let off = 0; off < buf.length; off += 65536) {
            const piece = buf.subarray(off, Math.min(buf.length, off + 65536));
            queue.push({ buf: piece, cb: off + 65536 >= buf.length ? cb : undefined });
            queueBytes += piece.length;
          }
        } else if (cb) queue.push({ buf: Buffer.alloc(0), cb });
        pump();
        return queueBytes <= 512 * 1024; // 积压超 512KB 返回 false 触发上游 pipe 背压
      };
      res.write = function (chunk, encoding, cb) {
        if (typeof encoding === 'function') { cb = encoding; encoding = undefined; }
        if (closed) { if (cb) cb(); return false; }
        return enqueue(chunk, cb);
      };
      res.end = function (chunk, encoding, cb) {
        if (typeof chunk === 'function') { cb = chunk; chunk = undefined; }
        if (typeof encoding === 'function') { cb = encoding; encoding = undefined; }
        if (closed) { if (cb) cb(); return res; }
        if (chunk) enqueue(chunk, undefined);
        queue.push({ end: true, cb });
        pump();
        return res;
      };
      res.on('close', () => { closed = true; if (timer) clearTimeout(timer); queue.length = 0; queueBytes = 0; });
      return next();
    } catch { return next(); } // 限速异常绝不阻断正常请求（fail-open）
  };
}

/* ================= 5) 延迟优化 =================
 * 服务端能真实测的只有「服务端处理耗时」+ 客户端上报的往返延迟采样（perf_samples）；
 * DNS/TCP/TLS/首字节/下载/渲染分段需客户端 Performance Timing 上报，接口给出构成说明与建议字段，
 * 不编造分段数据。响应瘦身：全站已有 compression(gzip)；另提供 readCacheMiddleware
 * （只读 GET 按用户隔离缓存 + ETag/304）供父级挂常用只读接口。 */
function pctOf(sorted, q) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null; }
userRouter.get('/v113/latency/report', auth, (req, res) => {
  const since = Date.now() - 7 * DAY;
  let client = { samples: 0, p50_ms: null, p95_ms: null, avg_ms: null };
  try {
    const rows = db.prepare('SELECT latency_ms v FROM perf_samples WHERE created_at>=? AND latency_ms>=0 ORDER BY latency_ms')
      .all(since).map(r => r.v);
    if (rows.length) client = { samples: rows.length, p50_ms: pctOf(rows, 0.5), p95_ms: pctOf(rows, 0.95),
      avg_ms: Math.round(rows.reduce((s, v) => s + v, 0) / rows.length) };
  } catch {}
  const allMs = apiTimings.map(t => t.ms).sort((a, b) => a - b);
  const byPath = {};
  for (const t of apiTimings) {
    const e = byPath[t.p] || (byPath[t.p] = { path: t.p, count: 0, sum: 0, max_ms: 0, errors: 0 });
    e.count++; e.sum += t.ms; e.max_ms = Math.max(e.max_ms, t.ms); if (t.code >= 500) e.errors++;
  }
  const slowest = Object.values(byPath).map(e => ({ path: e.path, count: e.count,
    avg_ms: Math.round(e.sum / e.count * 10) / 10, max_ms: e.max_ms, errors: e.errors }))
    .sort((a, b) => b.avg_ms - a.avg_ms).slice(0, 20);
  ok(res, {
    server_api: { window: '最近 ' + apiTimings.length + ' 条 /api 请求（内存环形缓冲，重启清零）',
      count: apiTimings.length, p50_ms: pctOf(allMs, 0.5), p95_ms: pctOf(allMs, 0.95),
      avg_ms: allMs.length ? Math.round(allMs.reduce((s, v) => s + v, 0) / allMs.length * 10) / 10 : null,
      slowest,
      note: apiTimings.length ? '服务端处理耗时实测（不含网络往返）。父级挂 latencyTimingMiddleware 后覆盖全站 /api；未挂时只含本模块路由。'
        : '暂无采样：父级在 server.js 挂 app.use(v113b.latencyTimingMiddleware) 后开始统计全站接口耗时。' },
    client_roundtrip_7d: { ...client, source: 'perf_samples（客户端 /api/perf/report 上报的往返延迟采样）',
      note: client.samples ? '含网络往返的真实采样聚合。' : '暂无客户端采样（前端未上报或近 7 天无数据），不编造数值。' },
    latency_composition: {
      segments: [
        { key: 'dns', name: 'DNS 解析', server_measurable: false, note: '客户端测：performance.getEntriesByType("navigation")[0].domainLookupEnd-domainLookupStart' },
        { key: 'tcp_tls', name: 'TCP+TLS 握手', server_measurable: false, note: '客户端测：connectEnd-connectStart（含 TLS 时 secureConnectionStart 起算）' },
        { key: 'ttfb', name: '首字节 TTFB（含服务端处理）', server_measurable: 'partial', note: '服务端处理耗时见 server_api；TTFB=网络往返+服务端处理，客户端测 responseStart-requestStart' },
        { key: 'download', name: '响应下载', server_measurable: false, note: '受性能包档位/服务器带宽/用户网络共同限制，见 speedpack/plans 的带宽说明' },
        { key: 'render', name: '前端渲染', server_measurable: false, note: '客户端测：首屏渲染/长任务，加速引擎开关（v113 accel 配置）调优' },
      ],
      advice: [
        '只读列表接口挂 readCacheMiddleware（本模块导出，按用户隔离+ETag/304），切页命中缓存不等云端；',
        '全站已有 compression(gzip)，大 JSON 响应再瘦身靠字段裁剪（列表只回摘要、详情另查）；',
        '媒体走 /uploads 静态 + 7 天 immutable 缓存（server.js 现有），图片优先缩略图、原图按需；',
        '客户端把分段耗时随 /api/perf/report 一并上报后，本接口即可聚合真实构成（当前只聚合往返总延迟）。',
      ],
    },
    speed: effectiveRates(req.userId),
  });
});
/* 只读 GET 响应缓存中间件：按用户隔离（Authorization/Cookie 哈希进 key，绝不串用户），
 * 只缓存 200 JSON、≤256KB、无 Set-Cookie；ETag 命中回 304。用法见文件尾。 */
function readCacheMiddleware(opts = {}) {
  const ttlMs = I(opts.ttlMs, 1000, 3600000, 15000);
  const maxEntries = I(opts.maxEntries, 10, 10000, 500);
  const cache = new Map(); // key -> {body, etag, at}
  return (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (opts.paths && !opts.paths.test(req.path || '')) return next();
    const identity = crypto.createHash('sha256')
      .update(String(req.headers.authorization || req.headers.cookie || req.ip || '')).digest('hex').slice(0, 16);
    const key = identity + ' ' + (req.originalUrl || req.url);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('ETag', hit.etag);
      res.setHeader('Cache-Control', 'private, max-age=' + Math.floor(ttlMs / 1000));
      if (req.headers['if-none-match'] === hit.etag) return res.status(304).end();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(hit.body);
    }
    const origJson = res.json.bind(res);
    res.json = function (body) {
      try {
        if (res.statusCode === 200 && !res.getHeader('Set-Cookie')) {
          const text = JSON.stringify(body);
          if (text.length <= 256 * 1024) {
            const etag = '"' + crypto.createHash('md5').update(text).digest('hex') + '"';
            if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
            cache.set(key, { body: text, etag, at: Date.now() });
            res.setHeader('ETag', etag);
            res.setHeader('Cache-Control', 'private, max-age=' + Math.floor(ttlMs / 1000));
          }
        }
      } catch {}
      res.setHeader('X-Cache', 'MISS');
      return origJson(body);
    };
    next();
  };
}

/* ================= 后台 ================= */
const adminRouter = express.Router();
adminRouter.use('/v113', adminAuth); // 只拦本模块路径（同 v113.js/perf121）
const ADMIN_READ = requireAnyPerm('system', 'membership', 'wallet', 'lottery', 'stock', 'dashboard');
const ADMIN_WRITE = requireAnyPerm('system', 'membership'); // 改奖池/定价属发钱配置，收紧；站长恒放行

adminRouter.get('/v113/egg/config', ADMIN_READ, (req, res) => {
  const cfg = eggConfig();
  const stats = db.prepare('SELECT egg_id, COUNT(*) claims, COALESCE(SUM(coins_cents),0) paid_cents FROM v113_egg_claims GROUP BY egg_id').all();
  ok(res, { ...cfg, stats });
});
adminRouter.put('/v113/egg/config', ADMIN_WRITE, (req, res) => {
  const b = req.body || {};
  const cur = eggConfig();
  const next = { enabled: b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0),
    eggs: Array.isArray(b.eggs) && b.eggs.length ? b.eggs : cur.eggs };
  const cleaned = { enabled: next.enabled, eggs: next.eggs
    .filter(e => e && /^[a-z0-9_]{2,40}$/.test(String(e.egg_id || '')))
    .map(e => ({ egg_id: String(e.egg_id), name: S(e.name, 60), hint: S(e.hint, 120),
      coins_cents: I(e.coins_cents, 0, 10000000, 0), message: S(e.message, 300) })) };
  if (!cleaned.eggs.length) return err(res, 400, 'eggs 至少保留 1 个（egg_id 须为小写字母/数字/下划线）');
  setConfig('egg', cleaned, req.admin.id);
  audit(req, 'egg_config', 'config', 'egg', { enabled: cleaned.enabled, eggs: cleaned.eggs.map(e => e.egg_id + ':' + e.coins_cents) });
  ok(res, eggConfig());
});
adminRouter.get('/v113/wheel/config', ADMIN_READ, (req, res) => {
  const cfg = wheelConfig();
  const today = db.prepare('SELECT COUNT(*) c FROM v113_wheel_draws WHERE day=?').get(todayStr()).c;
  const byPrize = db.prepare('SELECT prize_key, COUNT(*) c FROM v113_wheel_draws GROUP BY prize_key').all();
  ok(res, { ...cfg, prizes: cfg.prizes.map(p => ({ ...p, stock: stockOf(p) })),
    return_rates: wheelReturnRates(cfg),
    stats: { draws_today: today, by_prize: byPrize } });
});
adminRouter.put('/v113/wheel/config', ADMIN_WRITE, (req, res) => {
  const b = req.body || {};
  const cur = wheelConfig();
  let prizes = cur.prizes;
  if (Array.isArray(b.prizes) && b.prizes.length) {
    prizes = b.prizes.map(sanitizePrize).filter(Boolean);
    if (!prizes.length) return err(res, 400, 'prizes 不合法（key 小写下划线、type 须为 ' + PRIZE_TYPES.join('/') + '）');
    if (!prizes.some(p => p.weight > 0)) return err(res, 400, '至少一个奖品权重 > 0');
  }
  const next = { enabled: b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0),
    daily_limit: b.daily_limit === undefined ? cur.daily_limit : I(b.daily_limit, 0, 1000, cur.daily_limit),
    paid_enabled: b.paid_enabled === undefined ? cur.paid_enabled : (b.paid_enabled ? 1 : 0),
    paid_price_cents: b.paid_price_cents === undefined
      ? (b.paid_points === undefined ? cur.paid_price_cents : Math.round(I(b.paid_points, 0, 1000000, 50) / 5 * 100))
      : I(b.paid_price_cents, 0, 10000000, cur.paid_price_cents),
    paid_daily_limit: b.paid_daily_limit === undefined ? cur.paid_daily_limit : I(b.paid_daily_limit, 0, 100000, cur.paid_daily_limit), prizes };
  /* 统一返奖率护栏：付费开启时双转盘（共用单次价）回算均须在 30%–85%，超界拒绝保存不落库；
   * 付费关闭时允许保存（止血/预配置），再次开启时重新校验。 */
  if (next.paid_enabled) {
    const ws = require('../utils/wheel-shared');
    if (!(next.paid_price_cents > 0)) return err(res, 400, '返奖率护栏拒绝保存：付费抽开启时单次价须大于 0（返奖率须在 30%–85% 之间），本次配置未生效。', { code2: 'RTP_OUT_OF_RANGE' });
    try {
      ws.rtpGuard.assertReturnRate('幸运转盘付费抽（单次价 ¥' + (next.paid_price_cents / 100).toFixed(2) + '）', ws.luckyReturnRate(next.paid_price_cents));
      ws.rtpGuard.assertReturnRate('奶蛙大转盘付费抽（单次价 ¥' + (next.paid_price_cents / 100).toFixed(2) + '）', ws.naiwaReturnRate(next.prizes, next.paid_price_cents));
    } catch (e) { return err(res, 400, e.message, { code2: 'RTP_OUT_OF_RANGE', return_rate: e.return_rate, return_rates: wheelReturnRates(next) }); }
  }
  withTxn(() => {
    setConfig('wheel', next, req.admin.id);
    // 后台设定库存 = 当前库存（绝对值补货/清仓），同步进库存表；未改 prizes 时不动库存
    if (Array.isArray(b.prizes) && b.prizes.length) {
      for (const p of prizes) {
        db.prepare(`INSERT INTO v113_wheel_stock(prize_key, stock, updated_at) VALUES (?,?,?)
          ON CONFLICT(prize_key) DO UPDATE SET stock=excluded.stock, updated_at=excluded.updated_at`)
          .run(p.key, p.stock, Date.now());
      }
    }
  });
  audit(req, 'wheel_config', 'config', 'wheel', { enabled: next.enabled, daily_limit: next.daily_limit, paid_enabled: next.paid_enabled, paid_price_cents: next.paid_price_cents, paid_daily_limit: next.paid_daily_limit,
    prizes: prizes.map(p => p.key + ':w' + p.weight + ':s' + p.stock) });
  ok(res, { ...wheelConfig(), prizes: wheelConfig().prizes.map(p => ({ ...p, stock: stockOf(p) })), return_rates: wheelReturnRates(wheelConfig()) });
});
adminRouter.get('/v113/wheel/draws', ADMIN_READ, (req, res) => {
  const page = Math.max(1, I(req.query.page, 1, 100000, 1));
  const size = I(req.query.size, 1, 100, 20);
  const total = db.prepare('SELECT COUNT(*) c FROM v113_wheel_draws').get().c;
  const list = db.prepare(`SELECT d.*, u.account, u.username FROM v113_wheel_draws d
    LEFT JOIN users u ON u.id=d.user_id ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  ok(res, { list, total, page, size });
});
/* (v1.14.4) 后台抽奖账户流水：充值/扣费/提现/兑换全记录 + 账户总览 */
adminRouter.get('/v113/wheel/account-ledger', ADMIN_READ, (req, res) => {
  require('../utils/wheel-shared').init();
  const page = Math.max(1, I(req.query.page, 1, 100000, 1));
  const size = I(req.query.size, 1, 100, 20);
  const q = String(req.query.q || '').trim();
  const where = q ? 'WHERE (u.account LIKE ? OR u.username LIKE ? OR CAST(t.user_id AS TEXT)=?)' : '';
  const args = q ? ['%' + q + '%', '%' + q + '%', q] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM wheel_account_txns t LEFT JOIN users u ON u.id=t.user_id ${where}`).get(...args).c;
  const list = db.prepare(`SELECT t.*, u.account, u.username FROM wheel_account_txns t
    LEFT JOIN users u ON u.id=t.user_id ${where} ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  const stats = {
    accounts: db.prepare('SELECT COUNT(*) c FROM wheel_account').get().c,
    total_balance_cents: db.prepare('SELECT COALESCE(SUM(balance_cents),0) s FROM wheel_account').get().s,
    deposit_cents: db.prepare("SELECT COALESCE(SUM(delta_cents),0) s FROM wheel_account_txns WHERE type='deposit'").get().s,
    spin_cents: db.prepare("SELECT COALESCE(SUM(-delta_cents),0) s FROM wheel_account_txns WHERE type='spin'").get().s,
    withdraw_cents: db.prepare("SELECT COALESCE(SUM(-delta_cents),0) s FROM wheel_account_txns WHERE type='withdraw'").get().s,
  };
  ok(res, { list, total, page, size, stats, config: { daily_limit: wheelConfig().daily_limit,
    paid_enabled: wheelConfig().paid_enabled, paid_price_cents: wheelConfig().paid_price_cents,
    paid_daily_limit: wheelConfig().paid_daily_limit, enabled: wheelConfig().enabled } });
});
adminRouter.get('/v113/speedpack/config', ADMIN_READ, (req, res) => {
  const cfg = speedpackConfig();
  const active = db.prepare('SELECT COUNT(*) c, COUNT(DISTINCT user_id) users FROM v113_speedpack_orders WHERE expires_at>?').get(Date.now());
  const revenue = db.prepare("SELECT COALESCE(SUM(price_cents),0) s FROM v113_speedpack_orders WHERE source='buy'").get().s;
  ok(res, { ...cfg, pricing: pricingBasis(cfg), ...bandwidthNote(cfg), stats: { active_orders: active.c, active_users: active.users, revenue_cents: revenue } });
});
adminRouter.put('/v113/speedpack/config', ADMIN_WRITE, (req, res) => {
  const b = req.body || {};
  const cur = speedpackConfig();
  const next = { ...cur };
  if (b.enabled !== undefined) next.enabled = b.enabled ? 1 : 0;
  if (b.base_up_mbps !== undefined) next.base_up_mbps = N(b.base_up_mbps, 0.1, 1000, cur.base_up_mbps);
  if (b.base_down_mbps !== undefined) next.base_down_mbps = N(b.base_down_mbps, 0.1, 1000, cur.base_down_mbps);
  if (b.price_cents_30d !== undefined) next.price_cents_30d = I(b.price_cents_30d, 0, 10000000, cur.price_cents_30d);
  if (b.server_bandwidth_mbps !== undefined) next.server_bandwidth_mbps = N(b.server_bandwidth_mbps, 0, 100000, 0);
  if (Array.isArray(b.days_options) && b.days_options.length) next.days_options = b.days_options.map(d => I(d, 1, 3650, 30));
  if (Array.isArray(b.plans) && b.plans.length) next.plans = b.plans;
  setConfig('speedpack', next, req.admin.id);
  const cfg = speedpackConfig(); // 回读清洗后的生效值
  audit(req, 'speedpack_config', 'config', 'speedpack', { price_cents_30d: cfg.price_cents_30d,
    server_bandwidth_mbps: cfg.server_bandwidth_mbps, base: [cfg.base_up_mbps, cfg.base_down_mbps] });
  ok(res, { ...cfg, pricing: pricingBasis(cfg), ...bandwidthNote(cfg) });
});

module.exports = { userRouter, adminRouter, speedLimitMiddleware, latencyTimingMiddleware, readCacheMiddleware,
  init, effectiveRates, grantSpeedpack,
  _test: { TokenBucket, eggConfig, wheelConfig, speedpackConfig, priceForDays, grantPrize, VIP_MONTHLY_CENTS } };

/* 父级挂载建议（server.js，精确位置）：
 *   const v113b = require('./routes/v113b');
 *   app.use(v113b.latencyTimingMiddleware);                    // 紧挨 perf121 timingMiddleware 行后
 *   app.use('/api/upload', v113b.speedLimitMiddleware('up'));  // 在 app.use('/api/upload', require('./routes/upload')) 之前
 *                                                             //（注意已有 tierLimit('rl_upload_max') 行，限速挂其后、路由前即可）
 *   app.use('/uploads', v113b.speedLimitMiddleware('down'));   // 在 uploadsGuard/express.static('/uploads') 之前
 *   app.use('/api', v113b.userRouter);                         // 紧挨 v113.userRouter 行后（extras 全局鉴权之前）
 *   app.use('/admin/api', v113b.adminRouter);                  // 紧挨 v113.adminRouter 行后（主 admin 路由之前）
 *   // 可选只读缓存（示例：会话/好友等高频只读列表，按用户隔离）：
 *   // app.use('/api', v113b.readCacheMiddleware({ ttlMs: 15000, paths: /^\/(friends|groups|conversations)/ }));
 * 注意：
 *   - f25 原文件下载（GET /api/f25/download）已有 makeThrottle 按 legacy 档限速；新包已镜像
 *     speed_packs 故该路径自动认新下载档，无需再叠 speedLimitMiddleware('down')（叠了会双重限速取慢者）。
 *   - /uploads 静态下载叠限速后，视频 Range 播放也按档位速率（基础档 2MB/s 看高码率视频可能缓冲）；
 *     如需视频豁免：speedLimitMiddleware('down', { skipPaths: /\/video\// })。
 *   - 上传分片（/api/upload/chunk/*）同走 'up' 桶：分片并行上传共享同一用户桶（每请求一个桶，
 *     并行 N 路实际总速率为 N×档位——如需严格按用户总速，父级告知后再改共享桶）。
 * 限速实测方法：
 *   1) 下载：登录后 curl -o /dev/null -w '%{speed_download}\n' -H "Authorization: Bearer <token>" \
 *        https://example.com/uploads/file/<大文件>   # 字节/秒，基础档应 ≈2×1024×1024=2097152
 *      响应头 X-Speed-Limit-Mbps 显示生效档位；买下载极速包后应 ≈15MB/s（受服务器带宽封顶）。
 *   2) 上传：curl -w '%{speed_upload}\n' -H "Authorization: Bearer <token>" \
 *        -F file=@<50MB文件> https://example.com/api/upload/file  # 基础档 ≈2097152 B/s
 *   3) 本地单测：node -e "const {TokenBucket}=require('./src/routes/v113b')._test; ..."（桶数学见类注释）。
 */
