/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 双转盘共享口径：奶蛙大转盘(v113b) + 幸运转盘(features16)
 * - 每日免费次数两转盘共享计数，默认 10 次/人/天（后台 wheel 配置 daily_limit 可配）
 * - (v1.14.4) 付费抽改抽奖账户（去点券）：钱包充值进抽奖账户（验支付密码）、
 *   可提现回钱包（验密码）；付费抽默认 ¥10/次从抽奖账户秒扣、不用再输密码，
 *   后台可配 paid_price_cents / paid_enabled / paid_daily_limit(0=不限)
 * - 抽奖账户条件扣减 + wheel_account_txns 流水（充值/扣费/提现/中奖），
 *   余额不足绝不发奖；充值/提现/扣费幂等防重复动钱
 * - 抽奖不适用 30 秒冷静期：本模块不产生任何 cooldown/retry_after 响应 */
const db = require('../db');
const rtpGuard = require('./rtp-guard');

function init() {
  db.exec(`CREATE TABLE IF NOT EXISTS live_points (
    user_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS wheel_points_txns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL DEFAULT 0, reason TEXT DEFAULT '', ref TEXT DEFAULT '',
    created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_wheel_points_txns_user ON wheel_points_txns(user_id, id);
  CREATE TABLE IF NOT EXISTS wheel_account (
    user_id INTEGER PRIMARY KEY, balance_cents INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS wheel_account_txns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
    delta_cents INTEGER NOT NULL, balance_after_cents INTEGER NOT NULL DEFAULT 0,
    ref TEXT DEFAULT '', note TEXT DEFAULT '', idem_key TEXT, result_json TEXT DEFAULT '',
    created_at INTEGER NOT NULL, UNIQUE(user_id, idem_key));
  CREATE INDEX IF NOT EXISTS idx_wheel_account_txns_user ON wheel_account_txns(user_id, id);`);
  // v113 抽奖记录补 paid/points_cost 列（旧行 paid=0，即历史免费抽，共享计数口径不变）
  try {
    const cols = db.prepare('PRAGMA table_info(v113_wheel_draws)').all().map(c => c.name);
    if (cols.length && !cols.includes('paid')) db.exec('ALTER TABLE v113_wheel_draws ADD COLUMN paid INTEGER DEFAULT 0');
    if (cols.length && !cols.includes('points_cost')) db.exec('ALTER TABLE v113_wheel_draws ADD COLUMN points_cost INTEGER DEFAULT 0');
    if (cols.length && !cols.includes('cost_cents')) db.exec('ALTER TABLE v113_wheel_draws ADD COLUMN cost_cents INTEGER DEFAULT 0');
  } catch {}
  // wheel_spins 补 points_cost（付费抽扣了多少点券，流水对账）
  try {
    const cols = db.prepare('PRAGMA table_info(wheel_spins)').all().map(c => c.name);
    if (cols.length && !cols.includes('points_cost')) db.exec('ALTER TABLE wheel_spins ADD COLUMN points_cost INTEGER DEFAULT 0');
    if (cols.length && !cols.includes('cost_cents')) db.exec('ALTER TABLE wheel_spins ADD COLUMN cost_cents INTEGER DEFAULT 0');
  } catch {}
}
init();
/* v1.23.16 存量免费次数100/10纠正为3（一次性，之后后台可再改） */
try{ const f=db.prepare("SELECT value FROM site_settings WHERE key='wheel_free3_v1246'").get();
 if(!f){ const r=db.prepare("SELECT value FROM v113_config WHERE key='wheel'").get();
  if(r){ const v=JSON.parse(r.value||'{}'); if(Number(v.daily_limit)>3){ v.daily_limit=3;
   db.prepare("UPDATE v113_config SET value=? WHERE key='wheel'").run(JSON.stringify(v)); } }
  db.prepare("INSERT INTO site_settings(key,value) VALUES('wheel_free3_v1246','1') ON CONFLICT(key) DO UPDATE SET value='1'").run(); } }catch{}

/* 北京时间日期串（两转盘统一，防 UTC/本地口径不一致导致共享计数错位） */
function dayStr(d = new Date()) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
}

function savedWheelConfig() {
  try {
    const r = db.prepare("SELECT value FROM v113_config WHERE key='wheel'").get();
    if (r && r.value) { const v = JSON.parse(r.value); if (v && typeof v === 'object') return v; }
  } catch {}
  return {};
}
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
/* 共享配置：旧配置（无 paid_points/paid_price_cents）是 v1.14.1 前默认 daily_limit=3，
 * 迁移为 10；(v1.14.4) 单次价 paid_price_cents 默认 ¥10=1000 分，旧 paid_points
 * 配置按 1元=5点券折算迁移，后台保存新价后完全尊重后台值。 */
function config() {
  const s = savedWheelConfig();
  const legacy = s.paid_points === undefined && s.paid_price_cents === undefined;
  const priceCents = s.paid_price_cents !== undefined
    ? clampInt(s.paid_price_cents, 0, 10000000, 1000)
    : (s.paid_points !== undefined ? Math.round(clampInt(s.paid_points, 0, 1000000, 50) / 5 * 100) : 1000);
  return {
    daily_limit: legacy ? 3 : clampInt(s.daily_limit, 0, 1000, 3), // v1.23.16 每日免费3次
    paid_enabled: s.paid_enabled === undefined ? 1 : (s.paid_enabled ? 1 : 0),
    paid_price_cents: priceCents,
    paid_daily_limit: clampInt(s.paid_daily_limit, 0, 100000, 0),
  };
}


/* ---------- 双转盘付费返奖率回算（统一护栏 30%–85%，见 utils/rtp-guard） ----------
 * 幸运转盘奖表写死在此（features16 共用同一份，概率公示口径不变）：
 * 现金档 ¥10(13%)/¥20(7%)/¥100(3%，大奖) —— 旧档 ¥1/¥5/¥20 现金期望仅 ¥1.08，
 * 付费价被配到 ¥100 时返奖率 1.08%、默认 ¥10 时也只有 10.8%，均远低于下限。
 * 新档单次现金期望 ¥5.70；含 30 次保底稳态 ¥6.34，付费 ¥10/次返奖率 63.4%
 * （加点券按默认兑换价 10 点券=¥1 折算约 67%），落在 60%–75% 目标区。
 * 免费次数（双转盘共享 3 次/天 + 签到任务 1 次）与付费同奖表，但次数封顶、
 * 兑换次数按付费价扣费且期望<售价，免费→付费循环必亏，不构成套利。 */
const LUCKY_WHEEL_PRIZES = [
  { label: '谢谢参与', w: 26 },
  { label: '+5 成长值', w: 20, growth: 5 },
  { label: '10 点券', w: 15, points: 10 },
  { label: '¥10', w: 13, cents: 1000 },
  { label: '+20 成长值', w: 9, growth: 20 },
  { label: '¥20', w: 7, cents: 2000 },
  { label: '50 点券', w: 4.5, points: 50 },
  { label: '¥100', w: 3, cents: 10000, big: 1 },
  { label: '1 天 VIP', w: 1.7, vip: 1, big: 1 },
  { label: '1 天 SVIP', w: 0.8, svip: 1, big: 1 },
];
const LUCKY_WHEEL_PITY = 30; // 保底：连续 29 次未出大奖，第 30 次必出大奖（features16 同口径）
/* 含保底稳态单次现金期望（分）：一个保底周期 = 首次出大奖或第 PITY 次强制大奖；
 * E[周期抽数]=Σ_{i=0}^{PITY-1}(1-p大奖)^i，周期现金=(E抽数-1)×非大奖档现金期望+大奖档现金期望。 */
function luckyWheelCashEvCents() {
  const total = LUCKY_WHEEL_PRIZES.reduce((a, x) => a + x.w, 0);
  const big = LUCKY_WHEEL_PRIZES.filter(x => x.big);
  const bigW = big.reduce((a, x) => a + x.w, 0);
  const evBig = big.reduce((a, x) => a + x.w * (x.cents || 0), 0) / bigW;
  const evNonBig = LUCKY_WHEEL_PRIZES.filter(x => !x.big)
    .reduce((a, x) => a + x.w * (x.cents || 0), 0) / (total - bigW);
  const q = 1 - bigW / total;
  let eDraws = 0; for (let i = 0; i < LUCKY_WHEEL_PITY; i++) eDraws += Math.pow(q, i);
  return ((eDraws - 1) * evNonBig + evBig) / eDraws;
}
function luckyReturnRate(priceCents) {
  return Number(priceCents) > 0 ? luckyWheelCashEvCents() / Number(priceCents) : null;
}
/* 奶蛙转盘奖品现金等价估值（分，保守口径）：金币/稀有彩蛋按面值；彩票券按
 * ¥2 票面×约 65% 返奖率≈¥1.30；虚拟股票按 ¥1/股下限估（实际股价更高，T+1 可卖）；
 * SVIP/加速包为不可变现权益不计入返奖率（另有库存上限约束）。 */
function naiwaPrizeValueCents(prize) {
  if (!prize) return 0;
  if (prize.type === 'coins' || prize.type === 'egg_rare') return Math.max(0, Number(prize.coins_cents) || 0);
  if (prize.type === 'lottery') return 130 * Math.max(1, Number(prize.count) || 1);
  if (prize.type === 'stock') return 100 * Math.max(1, Number(prize.shares) || 1);
  return 0;
}
/* 奶蛙转盘返奖率：只计可抽档（权重>0 且库存未抽空，与实际抽奖候选一致） */
function naiwaReturnRate(prizes, priceCents) {
  const list = (Array.isArray(prizes) ? prizes : []).filter(x => x && Number(x.weight) > 0 && x.stock !== 0);
  const total = list.reduce((a, x) => a + Number(x.weight), 0);
  if (!total || !(Number(priceCents) > 0)) return null;
  return list.reduce((a, x) => a + Number(x.weight) * naiwaPrizeValueCents(x), 0) / total / Number(priceCents);
}

function tableExists(name) {
  try { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch { return false; }
}
function hasCol(table, col) {
  try { return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col); } catch { return false; }
}
/* 今日已用免费次数（双转盘共享）：奶蛙转盘 paid=0 的记录 + 幸运转盘 free=1 的记录 */
function freeUsedToday(uid, day = dayStr()) {
  let n = 0;
  if (tableExists('v113_wheel_draws')) {
    const cond = hasCol('v113_wheel_draws', 'paid') ? ' AND COALESCE(paid,0)=0' : '';
    n += db.prepare(`SELECT COUNT(*) c FROM v113_wheel_draws WHERE user_id=? AND day=?${cond}`).get(uid, day).c;
  }
  if (tableExists('wheel_spins')) {
    n += db.prepare('SELECT COUNT(*) c FROM wheel_spins WHERE user_id=? AND day=? AND free=1').get(uid, day).c;
  }
  return n;
}
/* 今日已付费次数（双转盘共享，供 paid_daily_limit 判定） */
function paidUsedToday(uid, day = dayStr()) {
  let n = 0;
  if (tableExists('v113_wheel_draws') && hasCol('v113_wheel_draws', 'paid')) {
    n += db.prepare('SELECT COUNT(*) c FROM v113_wheel_draws WHERE user_id=? AND day=? AND COALESCE(paid,0)=1').get(uid, day).c;
  }
  if (tableExists('wheel_spins')) {
    const cond = hasCol('wheel_spins', 'cost_cents')
      ? '(COALESCE(cost_cents,0)>0 OR COALESCE(points_cost,0)>0)'
      : (hasCol('wheel_spins', 'points_cost') ? 'COALESCE(points_cost,0)>0' : 'free=0');
    n += db.prepare(`SELECT COUNT(*) c FROM wheel_spins WHERE user_id=? AND day=? AND ${cond}`).get(uid, day).c;
  }
  return n;
}
function freeLeft(uid) {
  const cfg = config();
  return Math.max(0, cfg.daily_limit - freeUsedToday(uid));
}
function pointsOf(uid) {
  const r = db.prepare('SELECT balance FROM live_points WHERE user_id=?').get(uid);
  return r ? r.balance : 0;
}
/* 扣点券（调用方应在事务内）：条件扣减防并发超扣，成功写流水；失败返回 false 不动账 */
function deductPoints(uid, n, reason, ref = '') {
  if (!(n > 0)) return true;
  const r = db.prepare('UPDATE live_points SET balance=balance-?, updated_at=? WHERE user_id=? AND balance>=?')
    .run(n, Date.now(), uid, n);
  if (!r.changes) return false;
  db.prepare('INSERT INTO wheel_points_txns(user_id, delta, balance_after, reason, ref, created_at) VALUES (?,?,?,?,?,?)')
    .run(uid, -n, pointsOf(uid), String(reason || '').slice(0, 80), String(ref || '').slice(0, 80), Date.now());
  return true;
}
function creditPoints(uid, n, reason, ref = '') {
  if (!(n > 0)) return pointsOf(uid);
  db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance=balance+excluded.balance, updated_at=excluded.updated_at')
    .run(uid, n, Date.now());
  const bal = pointsOf(uid);
  db.prepare('INSERT INTO wheel_points_txns(user_id, delta, balance_after, reason, ref, created_at) VALUES (?,?,?,?,?,?)')
    .run(uid, n, bal, String(reason || '').slice(0, 80), String(ref || '').slice(0, 80), Date.now());
  return bal;
}
/* ---------- (v1.14.4) 抽奖账户 ---------- */
function accountOf(uid) {
  const r = db.prepare('SELECT balance_cents FROM wheel_account WHERE user_id=?').get(uid);
  return r ? r.balance_cents : 0;
}
function accountLedger(uid, type, delta, ref, note, idemKey, result) {
  db.prepare(`INSERT INTO wheel_account_txns(user_id, type, delta_cents, balance_after_cents, ref, note, idem_key, result_json, created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(uid, type, delta, accountOf(uid), String(ref || '').slice(0, 80), String(note || '').slice(0, 120),
      idemKey || null, result ? JSON.stringify(result) : '', Date.now());
}
function accountIdemReplay(uid, idemKey, expected) {
  if (!idemKey) return null;
  const row = db.prepare('SELECT type,delta_cents,result_json FROM wheel_account_txns WHERE user_id=? AND idem_key=?').get(uid, idemKey);
  if (row && expected && (row.type !== expected.type || row.delta_cents !== expected.delta_cents)) {
    const e = new Error('幂等键已用于不同参数，请刷新后重试'); e.status = 409; throw e;
  }
  if (row && row.result_json) { try { return { ...JSON.parse(row.result_json), idempotent: true }; } catch {} }
  return null;
}
/* 扣抽奖账户（调用方应在事务内）：条件扣减防并发超扣，成功写流水；失败不动账 */
function debitAccount(uid, cents, type, ref, note, idemKey) {
  if (!(cents > 0)) return true;
  const r = db.prepare('UPDATE wheel_account SET balance_cents=balance_cents-?, updated_at=? WHERE user_id=? AND balance_cents>=?')
    .run(cents, Date.now(), uid, cents);
  if (!r.changes) return false;
  accountLedger(uid, type || 'spin', -cents, ref, note, idemKey);
  return true;
}
function creditAccount(uid, cents, type, ref, note, idemKey, result) {
  if (!(cents > 0)) return accountOf(uid);
  db.prepare(`INSERT INTO wheel_account(user_id, balance_cents, updated_at) VALUES (?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET balance_cents=balance_cents+excluded.balance_cents, updated_at=excluded.updated_at`)
    .run(uid, cents, Date.now());
  accountLedger(uid, type || 'credit', cents, ref, note, idemKey, result);
  return accountOf(uid);
}
/* 给前端的统一状态块（两转盘页面文案共用） */
function stateOut(uid) {
  const cfg = config();
  const used = freeUsedToday(uid);
  return {
    daily_free_limit: cfg.daily_limit,
    free_used_today: used,
    free_left: Math.max(0, cfg.daily_limit - used),
    paid_enabled: cfg.paid_enabled,
    paid_price_cents: cfg.paid_price_cents,
    paid_yuan: cfg.paid_price_cents / 100,
    paid_daily_limit: cfg.paid_daily_limit,
    paid_used_today: paidUsedToday(uid),
    wheel_account_cents: accountOf(uid),
    lucky_return_rate: luckyReturnRate(cfg.paid_price_cents),
    return_rate_min: rtpGuard.RTP_MIN, return_rate_max: rtpGuard.RTP_MAX,
    shared_note: '两个转盘共享每日免费次数',
  };
}

module.exports = { dayStr, config, LUCKY_WHEEL_PRIZES, LUCKY_WHEEL_PITY, luckyWheelCashEvCents, luckyReturnRate, naiwaPrizeValueCents, naiwaReturnRate, rtpGuard, freeUsedToday, paidUsedToday, freeLeft, pointsOf, deductPoints, creditPoints, accountOf, debitAccount, creditAccount, accountLedger, accountIdemReplay, stateOut, init };
