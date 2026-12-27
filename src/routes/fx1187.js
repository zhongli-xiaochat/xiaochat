/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.18.7 全球外汇/多币种存款/全球公司后端（纯虚拟模拟，非真实外汇/证券交易，
   不接真实银行/交易所，汇率与股价为站内算法游走，收益为站内演示币，不可提现到外部）。
   口径：基准 CNY=平台币（钱包，整数分）；汇率 rate_micro 整数微（1 外币 = rate_micro/1e6 CNY）；
   币量 amount_micro（1 单位 = 1e6 micro）；金额一律整数分。
   懒推进（适配 2 核 2G）：只推进被访问的币种/货币对（秒级游走，单次上限 900 步），
   公司行情为确定性哈希种子+时间函数（O(1)/家，只算被访问的单家/分页），
   限价挂单/止盈止损/爆仓/存款计息到期/竞速阶段均在访问时懒触发；
   后台改价/事件冲击时结算受影响货币对的全部持仓与挂单。
   复用 wallet.credit/debit/verifyPayAuth、auth、adminAuth/hasPerm、writeLog；
   配置 site_settings 前缀 fx1187_；全部变更写 fx_audit（触发器禁改禁删），
   后台操作另写 admin_logs（writeLog）。幂等 fx_idem（user+endpoint+key）。 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { wrapResult, unwrapResult, idemMiddleware } = require('../utils/idempotency1289'); /* fix1299 fx赎回补幂等 */
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 */

const MICRO = 1000000;
const DAY = 86400000;
const NOTICE = '纯虚拟模拟外汇/全球公司，非真实金融交易，汇率与股价为站内算法游走，收益为站内演示币';
const fxOkBody = data => ({ code: 0, msg: '操作成功', data, virtual: true, notice: NOTICE });
function finalizeFx(req, data) { if (req && typeof req.idemTxnFinalize === 'function') req.idemTxnFinalize(fxOkBody(data), 200); }
db.exec(`
CREATE TABLE IF NOT EXISTS fx_currencies(code TEXT PRIMARY KEY, name TEXT, symbol TEXT DEFAULT '',
 color TEXT DEFAULT '#888888', rate_micro INTEGER DEFAULT 1000000, rate_carry REAL DEFAULT 0,
 open_rate_micro INTEGER DEFAULT 0, open_day TEXT DEFAULT '', spread_bp INTEGER DEFAULT 30,
 cash_spread_bp INTEGER DEFAULT 80, vol_bp INTEGER DEFAULT 60, listed INTEGER DEFAULT 1,
 demand_rate_bp INTEGER DEFAULT 100, term_rates TEXT DEFAULT '{}', sort INTEGER DEFAULT 0,
 last_tick_at INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS fx_pairs(pair TEXT PRIMARY KEY, base TEXT, quote TEXT,
 lev_max INTEGER DEFAULT 5, enabled INTEGER DEFAULT 1,
 open_price_micro INTEGER DEFAULT 0, open_day TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS fx_balances(user_id INTEGER, code TEXT, amount_micro INTEGER DEFAULT 0,
 updated_at INTEGER, PRIMARY KEY(user_id,code));
CREATE TABLE IF NOT EXISTS fx_positions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 pair TEXT, side TEXT DEFAULT 'long', lev INTEGER DEFAULT 2, margin_cents INTEGER DEFAULT 0,
 entry_price_micro INTEGER DEFAULT 0, tp_bp INTEGER DEFAULT 0, sl_bp INTEGER DEFAULT 0,
 status TEXT DEFAULT 'open', close_price_micro INTEGER DEFAULT 0, pnl_cents INTEGER DEFAULT 0,
 payout_cents INTEGER DEFAULT 0, close_reason TEXT DEFAULT '', idem_key TEXT DEFAULT '',
 opened_at INTEGER, closed_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_fx_pos_user ON fx_positions(user_id,status,id);
CREATE INDEX IF NOT EXISTS idx_fx_pos_pair ON fx_positions(pair,status);
CREATE TABLE IF NOT EXISTS fx_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 pair TEXT, side TEXT DEFAULT 'long', lev INTEGER DEFAULT 2, margin_cents INTEGER DEFAULT 0,
 limit_price_micro INTEGER DEFAULT 0, tp_bp INTEGER DEFAULT 0, sl_bp INTEGER DEFAULT 0,
 status TEXT DEFAULT 'pending', position_id INTEGER DEFAULT 0, idem_key TEXT DEFAULT '',
 created_at INTEGER, filled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_fx_ord_user ON fx_orders(user_id,status,id);
CREATE INDEX IF NOT EXISTS idx_fx_ord_pair ON fx_orders(pair,status);
CREATE TABLE IF NOT EXISTS fx_deposits(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 code TEXT, kind TEXT DEFAULT 'demand', days INTEGER DEFAULT 0,
 principal_micro INTEGER DEFAULT 0, rate_bp INTEGER DEFAULT 0, accrued_micro INTEGER DEFAULT 0,
 status TEXT DEFAULT 'active', opened_at INTEGER, matures_at INTEGER DEFAULT 0,
 last_accrual_at INTEGER DEFAULT 0, closed_at INTEGER DEFAULT 0, paid_micro INTEGER DEFAULT 0,
 idem_key TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_fx_dep_user ON fx_deposits(user_id,status,id);
CREATE TABLE IF NOT EXISTS fx_races(id INTEGER PRIMARY KEY AUTOINCREMENT, minutes INTEGER,
 entry_cents INTEGER DEFAULT 0, pair TEXT DEFAULT 'USD/CNY', status TEXT DEFAULT 'open',
 starts_at INTEGER, ends_at INTEGER, settled_at INTEGER DEFAULT 0,
 created_by TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS fx_race_entries(race_id INTEGER, user_id INTEGER,
 principal_cents INTEGER DEFAULT 0, cash_cents INTEGER DEFAULT 0,
 side TEXT DEFAULT '', lev INTEGER DEFAULT 1, entry_price_micro INTEGER DEFAULT 0,
 pos_base_cents INTEGER DEFAULT 0, score_bp INTEGER DEFAULT 0, rank INTEGER DEFAULT 0,
 reward_cents INTEGER DEFAULT 0, final_value_cents INTEGER DEFAULT 0,
 payout_cents INTEGER DEFAULT 0, status TEXT DEFAULT 'joined', replay TEXT DEFAULT '[]',
 created_at INTEGER, PRIMARY KEY(race_id,user_id));
CREATE TABLE IF NOT EXISTS fx_events(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT DEFAULT '',
 title TEXT, body TEXT DEFAULT '', shock_bp INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS fx_company_override(market TEXT, code TEXT,
 price_cents INTEGER DEFAULT 0, halted INTEGER DEFAULT 0, listed INTEGER DEFAULT 1,
 updated_by TEXT DEFAULT '', updated_at INTEGER, PRIMARY KEY(market,code));
CREATE TABLE IF NOT EXISTS fx_company_holdings(user_id INTEGER, market TEXT, code TEXT,
 qty_micro INTEGER DEFAULT 0, avg_price_cents INTEGER DEFAULT 0, cost_cents INTEGER DEFAULT 0,
 updated_at INTEGER, PRIMARY KEY(user_id,market,code));
CREATE INDEX IF NOT EXISTS idx_fx_co_hold_user ON fx_company_holdings(user_id,qty_micro);
CREATE TABLE IF NOT EXISTS fx_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 type TEXT, from_code TEXT DEFAULT '', to_code TEXT DEFAULT '',
 amount_micro INTEGER DEFAULT 0, out_micro INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0,
 ref TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_fx_ledger_user ON fx_ledger(user_id,id);
CREATE TABLE IF NOT EXISTS fx_idem(user_id INTEGER, k TEXT, result TEXT, created_at INTEGER,
 PRIMARY KEY(user_id,k));
CREATE TABLE IF NOT EXISTS fx_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '',
 action TEXT, target_type TEXT DEFAULT '', target_id INTEGER DEFAULT 0,
 detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_fx_audit_no_update BEFORE UPDATE ON fx_audit
 BEGIN SELECT RAISE(ABORT,'fx_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_fx_audit_no_delete BEFORE DELETE ON fx_audit
 BEGIN SELECT RAISE(ABORT,'fx_audit 不可删除'); END;
`);

/* 汇率波动体系完善：波动率分级/事件冲击衰减/动态点差/后台干预（冻结/锚定） */
(function volColumns() {
  const add = (table, col, def) => {
    const cols = db.prepare('PRAGMA table_info(' + table + ')').all().map(r => r.name);
    if (cols.length && !cols.includes(col)) db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + col + ' ' + def);
  };
  add('fx_currencies', 'vol_tier', "TEXT DEFAULT ''");
  add('fx_currencies', 'tick_frozen', 'INTEGER DEFAULT 0');
  add('fx_currencies', 'peg_rate_micro', 'INTEGER DEFAULT 0');
  add('fx_currencies', 'peg_strength_bp', 'INTEGER DEFAULT 0');
  add('fx_currencies', 'vol_boost_bp', 'INTEGER DEFAULT 0');
  add('fx_currencies', 'vol_boost_until', 'INTEGER DEFAULT 0');
  add('fx_currencies', 'intervention_note', "TEXT DEFAULT ''");
  add('fx_events', 'kind', "TEXT DEFAULT 'admin'");
  add('fx_events', 'severity', "TEXT DEFAULT ''");
  add('fx_events', 'vol_boost_bp', 'INTEGER DEFAULT 0');
  add('fx_company_override', 'price_adj_num', 'INTEGER DEFAULT 1');
  add('fx_company_override', 'price_adj_den', 'INTEGER DEFAULT 1');
})();
const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const J = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch { return d; } };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const dayStr = t => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_fx_sp');
    try { const r = fn(); db.exec('RELEASE xc_fx_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_fx_sp'); db.exec('RELEASE xc_fx_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
/* 确定性哈希（FNV-1a + 混洗），行情游走/公司种子共用，跨重启一致 */
function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return h >>> 0;
}
const hashUnit = str => hash32(str) / 4294967296; // [0,1)
/* BigInt 乘除向下取整（a*b/c，c>0），防大额 micro 溢出 JS 安全整数 */
const mulDiv = (a, b, c) => { const d = Math.trunc(Number(c)); if (!Number.isFinite(d) || d === 0) return 0; return Number((BigInt(Math.trunc(Number(a) || 0)) * BigInt(Math.trunc(Number(b) || 0))) / BigInt(d)); }; /* fix1298 除零/NaN不抛 */
/* v1.23.43 大额 BigInt 全链路：micro/cents 以字符串传输、BigInt 计算、SQLite int64 落库，
   9999999999 元存款 micro=9999999999000000 超 JS 安全整数也不溢出不误报。 */
const MAX_I64 = 9223372036854775807n;
const toBig = v => { const t=String(v==null?'':v).trim(); return /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(t)||typeof v==='bigint'||typeof v==='number' ? parseBig1295(v) : null; };
const bigOf = v => toBig(v) ?? 0n;
const mulDivBig = (a, b, c) => (bigOf(a) * bigOf(b)) / bigOf(c);
const centsNum = v => { const b = bigOf(v); return b <= 1000000000000000n && b >= -1000000000000000n ? Number(b) : null; };
const parseMicro = (v, label) => { const strict=/^-?\d+$/.test(String(v==null?'':v).trim())||Number.isSafeInteger(v); const b = strict ? toBig(v) : null; if (b == null || b <= 0n || b > MAX_I64) throw err(label + '金额不合法：请输入大于 0 的金额'); return b; };

/* ---------- 配置（site_settings，键前缀 fx1187_） ---------- */
const CFG_DEFAULTS = {
  enabled: 1, pause_trade: 0, tick_off: 0,
  events_enabled: 1, event_interval_sec: 1800,
  random_listing_enabled: 1, random_interval_sec: 3600,
  lev_liq_bp: 8000, race_bonus_bp: 1000, join_sec_default: 60,
  rate_limit_ms: 300, max_single_cents: 0,
  vol_regime_enabled: 1, vol_multiplier_bp: 10000, vol_spread_link_bp: 1000,
  vol_boost_decay_sec: 3600, event_shock_max_bp: 2000, event_shock_scale_bp: 10000,
  company_fee_bp: 30, // 全球公司买卖各收 0.3% 手续费（短时可预测波动套利不划算）
};
const CFG_BOOL = ['enabled', 'pause_trade', 'tick_off', 'events_enabled', 'random_listing_enabled', 'vol_regime_enabled'];
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('fx1187_' + k); return r ? r.value : null; }
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : (CFG_DEFAULTS[k] != null ? CFG_DEFAULTS[k] : 0); }
function setCfg(k, v) {
  db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('fx1187_' + k, String(v));
}
function publicCfg() {
  const out = {}; for (const k of Object.keys(CFG_DEFAULTS)) out[k] = cfgN(k);
  out.virtual = true; out.notice = NOTICE;
  return out;
}

/* ---------- 种子币种 / 货币对（仅缺失时种入，后台改过不覆盖） ---------- */
// code,name,symbol,color,rate_micro,spread_bp,cash_spread_bp,vol_bp,demand_rate_bp
const SEED_CURRENCIES = [
  ['CNY', '人民币', '¥', '#DE2910', 1000000, 0, 0, 0, 150],
  ['USD', '美元', '$', '#2E7D32', 7200000, 25, 70, 60, 350],
  ['EUR', '欧元', '€', '#1565C0', 7800000, 30, 80, 60, 250],
  ['GBP', '英镑', '£', '#6A1B9A', 9100000, 35, 90, 70, 320],
  ['JPY', '日元', '¥', '#C62828', 48000, 35, 90, 90, 50],
  ['AUD', '澳元', 'A$', '#00838F', 4700000, 40, 100, 70, 300],
  ['CAD', '加元', 'C$', '#AD1457', 5150000, 40, 100, 65, 280],
  ['CHF', '瑞士法郎', 'CHF', '#B71C1C', 8200000, 35, 90, 55, 120],
  ['SGD', '新加坡元', 'S$', '#EF6C00', 5350000, 40, 100, 50, 220],
  ['HKD', '港元', 'HK$', '#0277BD', 920000, 30, 80, 25, 300],
  ['KRW', '韩元', '₩', '#283593', 5200, 50, 120, 90, 260],
  ['THB', '泰铢', '฿', '#4527A0', 200000, 60, 150, 80, 180],
  ['MYR', '马来西亚林吉特', 'RM', '#00695C', 1600000, 60, 150, 80, 240],
];
const TERM_DAYS = [7, 15, 30, 90];
function defaultTermRates(demandBp) {
  return { '7': demandBp + 20, '15': demandBp + 40, '30': demandBp + 70, '90': demandBp + 120 };
}
const SEED_PAIRS = ['USD/CNY', 'EUR/CNY', 'GBP/CNY', 'JPY/CNY', 'HKD/CNY', 'AUD/CNY',
  'USD/JPY', 'GBP/USD', 'EUR/USD', 'EUR/JPY', 'AUD/USD', 'USD/CHF', 'USD/SGD',
  'USD/HKD', 'USD/KRW', 'EUR/GBP'];
(function seed() {
  const ins = db.prepare(`INSERT OR IGNORE INTO fx_currencies(code,name,symbol,color,rate_micro,
    open_rate_micro,open_day,spread_bp,cash_spread_bp,vol_bp,listed,demand_rate_bp,term_rates,
    sort,last_tick_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?)`);
  SEED_CURRENCIES.forEach((s, i) => ins.run(s[0], s[1], s[2], s[3], s[4], s[4], dayStr(now()),
    s[5], s[6], s[7], s[8], JSON.stringify(defaultTermRates(s[8])), i, now(), now(), now()));
  const insP = db.prepare(`INSERT OR IGNORE INTO fx_pairs(pair,base,quote,lev_max,enabled,
    open_day,created_at,updated_at) VALUES(?,?,?,5,1,?,?,?)`);
  for (const p of SEED_PAIRS) { const [b, q] = p.split('/'); insP.run(p, b, q, dayStr(now()), now(), now()); }
})();

/* ---------- 审计 / 流水 / 幂等 / 限流 ---------- */
function audit(actor, action, targetType, targetId, detail) {
  try {
    db.prepare('INSERT INTO fx_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0,
        JSON.stringify(detail || {}, (k, v) => typeof v === 'bigint' ? v.toString() : v).slice(0, 2000), now());
  } catch (e) { console.error('fx audit', e.message); }
}
function ledger(uid, type, fromCode, toCode, amountMicro, outMicro, amountCents, ref, note) {
  db.prepare(`INSERT INTO fx_ledger(user_id,type,from_code,to_code,amount_micro,out_micro,
    amount_cents,ref,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(uid, type, fromCode || '', toCode || '', bigOf(amountMicro),
      bigOf(outMicro), bigOf(amountCents), String(ref || '').slice(0, 64),
      String(note || '').slice(0, 200), now());
}
function idemGet(uid, endpoint, key, body) {
  if (!key) return null;
  const r = db.prepare('SELECT result FROM fx_idem WHERE user_id=? AND k=?').get(uid, endpoint + ':' + key);
  return r ? unwrapResult(J(r.result, null), body) : null;
}
function idemPut(uid, endpoint, key, result, body) {
  if (!key) return;
  try {
    db.prepare('INSERT OR IGNORE INTO fx_idem(user_id,k,result,created_at) VALUES(?,?,?,?)')
      .run(uid, endpoint + ':' + key, JSON.stringify(wrapResult(result, body), (k, v) => typeof v === 'bigint' ? v.toString() : v).slice(0, 4000), now());
  } catch {}
}
const rateMap = new Map();
function rateCheck(uid) {
  const ms = cfgN('rate_limit_ms');
  if (!ms) return;
  const last = rateMap.get(uid) || 0;
  if (now() - last < ms) throw err('操作太频繁，请稍后再试（限流）', 429);
  rateMap.set(uid, now());
}
function checkEnabled() {
  if (!cfgN('enabled')) throw err('全球外汇（虚拟模拟）已关闭');
  if (cfgN('pause_trade')) throw err('交易已暂停，请稍后再试');
}
function checkMaxSingle(cents) {
  const max = cfgN('max_single_cents');
  if (max > 0 && cents > max) throw err('单笔上限 ¥' + (max / 100).toFixed(2));
}
function verifyPay(uid, cents, req) {
  const pw = wallet.verifyPayAuth(uid, cents, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
}

/* ---------- 波动率分级 / 动态点差 ----------
 * 分级（按基础 vol_bp）：calm 平稳 <40 / normal 常规 40-79 / volatile 高波动 80-149 / extreme 极端 >=150。
 * 有效波动 = 基础 vol_bp × 全局倍率 × (1+事件冲击增幅衰减)；冲击后 vol_boost 随时间线性衰减到 0。
 * 有效点差 = 基础点差 + 有效波动 × vol_spread_link_bp/10000（波动越大点差越宽，兑换按有效点差结算）。 */
const VOL_TIERS = { calm: { label: '平稳', vol_bp: 25 }, normal: { label: '常规', vol_bp: 60 },
  volatile: { label: '高波动', vol_bp: 120 }, extreme: { label: '极端波动', vol_bp: 250 } };
function volTierOf(volBp) {
  const v = Number(volBp) || 0;
  return v < 40 ? 'calm' : v < 80 ? 'normal' : v < 150 ? 'volatile' : 'extreme';
}
function volBoostBp(row, at) {
  if (!cfgN('vol_regime_enabled') || !row.vol_boost_bp || !row.vol_boost_until) return 0;
  const decayMs = Math.max(60, cfgN('vol_boost_decay_sec')) * 1000;
  const remain = row.vol_boost_until - (at || now());
  if (remain <= 0) return 0;
  return Math.round(row.vol_boost_bp * Math.min(1, remain / decayMs));
}
function effectiveVolBp(row, at) {
  if (!row || row.code === 'CNY') return 0;
  const mult = cfgN('vol_regime_enabled') ? cfgN('vol_multiplier_bp') / 10000 : 1;
  return Math.round((row.vol_bp || 0) * mult * (1 + volBoostBp(row, at) / 10000));
}
function effectiveSpreadBp(row, kind, at) {
  if (!row || row.code === 'CNY') return 0;
  const base = kind === 'cash' ? row.cash_spread_bp : row.spread_bp;
  const link = cfgN('vol_regime_enabled') ? cfgN('vol_spread_link_bp') : 0;
  return Math.min(5000, base + Math.round(effectiveVolBp(row, at) * link / 10000));
}
function shockSeverity(shockBp) {
  const a = Math.abs(Number(shockBp) || 0);
  return a < 50 ? 'minor' : a < 150 ? 'moderate' : a < 400 ? 'major' : 'extreme';
}
function volatilitySummary() {
  const rows = db.prepare('SELECT * FROM fx_currencies WHERE listed=1').all()
    .map(r => tickCurrency(r)).filter(r => r.code !== 'CNY');
  const tiers = { calm: 0, normal: 0, volatile: 0, extreme: 0 };
  let volSum = 0, widest = null;
  for (const r of rows) {
    tiers[volTierOf(r.vol_bp)]++;
    const ev = effectiveVolBp(r); volSum += ev;
    const sp = effectiveSpreadBp(r, 'spot');
    if (!widest || sp > widest.effective_spread_bp) widest = { code: r.code, effective_spread_bp: sp };
  }
  const avg = rows.length ? Math.round(volSum / rows.length) : 0;
  return { tiers, avg_effective_vol_bp: avg, regime: volTierOf(avg),
    regime_label: VOL_TIERS[volTierOf(avg)].label, widest_spread: widest,
    multiplier_bp: cfgN('vol_multiplier_bp'), spread_link_bp: cfgN('vol_spread_link_bp'),
    frozen: rows.filter(r => r.tick_frozen).map(r => r.code),
    pegged: rows.filter(r => r.peg_rate_micro > 0).map(r => r.code), virtual: true };
}

/* ---------- 币种行情：秒级懒推进游走（只推进被访问币种） ---------- */
const curRow = code => db.prepare('SELECT * FROM fx_currencies WHERE code=?').get(String(code || '').toUpperCase());
function tickCurrency(row, at) {
  if (!row || row.code === 'CNY') return row;
  at = at || now();
  const today = dayStr(at);
  let { rate_micro, rate_carry, open_rate_micro, open_day, last_tick_at } = row;
  let dirty = false;
  if (open_day !== today) { open_rate_micro = rate_micro; open_day = today; dirty = true; }
  if (!cfgN('tick_off') && !row.tick_frozen && row.vol_bp > 0 && last_tick_at > 0 && at > last_tick_at) {
    const elapsedSec = Math.floor((at - last_tick_at) / 1000);
    if (elapsedSec > 0) {
      const steps = Math.min(elapsedSec, 900); // 单次上限 900 步，防长离线后全量补算
      const endSec = Math.floor(at / 1000);
      const effVol = effectiveVolBp(row, at);
      let totalBp = 0;
      for (let s = endSec - steps + 1; s <= endSec; s++)
        totalBp += (hashUnit(companyPriceSalt() + '|fx|' + row.code + ':' + s) - 0.5) * 2 * effVol / 60; // 服务端秘密盐，防离线复算未来汇率
      // 后台锚定干预：向 peg 目标均值回归（强度 peg_strength_bp，单次拉回封顶 5%）
      if (row.peg_rate_micro > 0 && row.peg_strength_bp > 0 && rate_micro > 0) {
        const gapBp = (row.peg_rate_micro - rate_micro) / rate_micro * 10000;
        totalBp += Math.max(-500, Math.min(500, gapBp * row.peg_strength_bp / 10000));
      }
      const exact = (rate_micro + (rate_carry || 0)) * (1 + totalBp / 10000);
      rate_micro = Math.max(1, Math.floor(exact));
      rate_carry = exact - rate_micro;
      last_tick_at = at; dirty = true;
    }
  } else if (!last_tick_at) { last_tick_at = at; dirty = true; }
  if (dirty) {
    db.prepare('UPDATE fx_currencies SET rate_micro=?,rate_carry=?,open_rate_micro=?,open_day=?,last_tick_at=? WHERE code=?')
      .run(rate_micro, rate_carry || 0, open_rate_micro, open_day, last_tick_at, row.code);
    return { ...row, rate_micro, rate_carry, open_rate_micro, open_day, last_tick_at };
  }
  return row;
}
function getCurrency(code, opts) {
  const row = curRow(code);
  if (!row) return null;
  return (opts && opts.noTick) ? row : tickCurrency(row);
}
function currencyView(r) {
  const changeBp = r.open_rate_micro > 0
    ? Math.round((r.rate_micro - r.open_rate_micro) / r.open_rate_micro * 10000) : 0;
  return {
    code: r.code, name: r.name, symbol: r.symbol, color: r.color,
    badge: { text: r.code, color: r.color },
    rate: r.rate_micro / MICRO, rate_micro: r.rate_micro,
    open_rate: r.open_rate_micro / MICRO, change_bp: changeBp,
    spread_bp: r.spread_bp, cash_spread_bp: r.cash_spread_bp, vol_bp: r.vol_bp,
    vol_tier: r.code === 'CNY' ? 'calm' : volTierOf(r.vol_bp),
    vol_tier_label: VOL_TIERS[r.code === 'CNY' ? 'calm' : volTierOf(r.vol_bp)].label,
    effective_vol_bp: effectiveVolBp(r), vol_boost_bp: volBoostBp(r),
    effective_spread_bp: effectiveSpreadBp(r, 'spot'),
    effective_cash_spread_bp: effectiveSpreadBp(r, 'cash'),
    bid_rate_micro: Math.max(1, Math.floor(r.rate_micro * (1 - effectiveSpreadBp(r, 'spot') / 10000))),
    ask_rate_micro: Math.ceil(r.rate_micro * (1 + effectiveSpreadBp(r, 'spot') / 10000)),
    tick_frozen: !!r.tick_frozen, peg_rate_micro: r.peg_rate_micro || 0,
    peg_rate: r.peg_rate_micro ? r.peg_rate_micro / MICRO : 0,
    peg_strength_bp: r.peg_strength_bp || 0, intervention_note: r.intervention_note || '',
    listed: !!r.listed, demand_rate_bp: r.demand_rate_bp,
    term_rates: J(r.term_rates, defaultTermRates(r.demand_rate_bp)),
    sort: r.sort,
  };
}
const allCurrencies = (listedOnly) => db.prepare(
  'SELECT * FROM fx_currencies' + (listedOnly ? ' WHERE listed=1' : '') + ' ORDER BY sort,code')
  .all().map(r => currencyView(tickCurrency(r)));

/* ---------- 货币对：价格由两币种对 CNY 汇率折算（直盘/交叉盘统一） ---------- */
const pairRow = pair => db.prepare('SELECT * FROM fx_pairs WHERE pair=?').get(String(pair || '').toUpperCase());
function pairPriceMicro(p) {
  const b = getCurrency(p.base), q = getCurrency(p.quote);
  if (!b || !q || q.rate_micro <= 0) return 0;
  return mulDiv(b.rate_micro, MICRO, q.rate_micro);
}
function pairView(p) {
  const priceMicro = pairPriceMicro(p);
  const today = dayStr(now());
  let open = p.open_price_micro;
  if (p.open_day !== today || !open) {
    open = priceMicro;
    db.prepare('UPDATE fx_pairs SET open_price_micro=?,open_day=? WHERE pair=?').run(open, today, p.pair);
  }
  const bRow = getCurrency(p.base), qRow = getCurrency(p.quote);
  const pairSpread = (bRow ? effectiveSpreadBp(bRow, 'spot') : 0) + (qRow ? effectiveSpreadBp(qRow, 'spot') : 0);
  const pairVol = Math.round(Math.sqrt(Math.pow(bRow ? effectiveVolBp(bRow) : 0, 2)
    + Math.pow(qRow ? effectiveVolBp(qRow) : 0, 2)));
  return {
    pair: p.pair, base: p.base, quote: p.quote,
    price: priceMicro / MICRO, price_micro: priceMicro,
    open_price: open / MICRO,
    change_bp: open > 0 ? Math.round((priceMicro - open) / open * 10000) : 0,
    spread_bp: pairSpread, effective_vol_bp: pairVol, vol_tier: volTierOf(pairVol),
    vol_tier_label: VOL_TIERS[volTierOf(pairVol)].label,
    bid_price_micro: Math.max(1, Math.floor(priceMicro * (1 - pairSpread / 10000))),
    ask_price_micro: Math.ceil(priceMicro * (1 + pairSpread / 10000)),
    lev_max: p.lev_max, enabled: !!p.enabled, levs: [2, 3, 5].filter(l => l <= p.lev_max),
  };
}
const allPairs = (enabledOnly) => db.prepare(
  'SELECT * FROM fx_pairs' + (enabledOnly ? ' WHERE enabled=1' : '') + ' ORDER BY pair')
  .all().map(pairView);

/* 外币 micro 折 CNY 分：amount/1e6 单位 * rate CNY/单位 * 100 分 = amount*rate_micro/1e10 */
const valueCentsBig = (code, amountMicro) => {
  if (code === 'CNY') return bigOf(amountMicro) / 10000n;
  const r = getCurrency(code);
  return r ? mulDivBig(amountMicro, r.rate_micro, 10000000000n) : 0n;
};
const valueCents = (code, amountMicro) => Number(valueCentsBig(code, amountMicro));

/* ---------- 币种现金账户 ---------- */
const balanceOfBig = (uid, code) => {
  const r = db.prepare('SELECT CAST(amount_micro AS TEXT) a FROM fx_balances WHERE user_id=? AND code=?').get(uid, code);
  return r ? bigOf(r.a) : 0n;
};
const balanceOf = (uid, code) => Number(balanceOfBig(uid, code));
function addBalance(uid, code, deltaMicro) {
  db.prepare(`INSERT INTO fx_balances(user_id,code,amount_micro,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id,code) DO UPDATE SET amount_micro=amount_micro+excluded.amount_micro,
    updated_at=excluded.updated_at`).run(uid, code, bigOf(deltaMicro), now());
}
function subBalance(uid, code, amountMicro) {
  const amt = bigOf(amountMicro);
  const info = db.prepare(`UPDATE fx_balances SET amount_micro=amount_micro-?,updated_at=?
    WHERE user_id=? AND code=? AND amount_micro>=?`).run(amt, now(), uid, code, amt);
  return !!info.changes;
}
function balancesView(uid) {
  return db.prepare('SELECT code,CAST(amount_micro AS TEXT) amount_micro FROM fx_balances WHERE user_id=? AND amount_micro>0 ORDER BY code')
    .all(uid).map(r => {
      const c = getCurrency(r.code);
      return { code: r.code, amount_micro: r.amount_micro, amount: (Number(bigOf(r.amount_micro) / 10000n) / 100).toString(),
        symbol: c ? c.symbol : '', color: c ? c.color : '#888888',
        rate: c ? c.rate_micro / MICRO : 0, value_cents: valueCentsBig(r.code, r.amount_micro).toString() };
    });
}

/* ---------- 兑换：CNY<->外币、外币互兑经 CNY 折算 ----------
   点差：每个外币腿收一档点差（现汇 spread_bp / 现钞 cash_spread_bp，现钞更高）；
   卖出外币腿按 (1-sp)，买入外币腿按 1/(1+sp)。from=CNY 扣钱包并验支付密码，
   to=CNY 入钱包；外币腿走币种现金账户。amount_micro 为 from 币种数量。 */
function exchange(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'exchange', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const from = String(body.from || '').toUpperCase(), to = String(body.to || '').toUpperCase();
  const kind = body.kind === 'cash' ? 'cash' : 'spot';
  if (!from || !to || from === to) throw err('兑换币种不合法（from/to 不能相同）');
  const amountMicro = parseMicro(body.amount_micro, '兑换');
  const cf = getCurrency(from), ct = getCurrency(to);
  if (!cf) throw err('币种不存在：' + from, 404);
  if (!ct) throw err('币种不存在：' + to, 404);
  if (!cf.listed || !ct.listed) throw err('该币种已下架，暂不可兑换');
  const spFrom = effectiveSpreadBp(cf, kind); // 动态点差：基础点差+波动联动（CNY 为 0）
  const spTo = effectiveSpreadBp(ct, kind);
  // out = amount * rate_from/rate_to * (10000-spFrom)/10000 * 10000/(10000+spTo)
  const outMicro = (amountMicro * bigOf(cf.rate_micro) *
    BigInt(10000 - spFrom) * 10000n) /
    (bigOf(ct.rate_micro) * 10000n * BigInt(10000 + spTo));
  if (outMicro <= 0n || outMicro > MAX_I64) throw err('兑换金额太小或太大，请调整金额再试');
  let debitCents = 0, creditCents = 0;
  if (from === 'CNY') {
    if (amountMicro % 10000n !== 0n) throw err('人民币兑换金额须精确到分');
    debitCents = centsNum(amountMicro / 10000n);
    if (debitCents == null) throw err('兑换金额超过单笔可结算上限，请拆分兑换');
    checkMaxSingle(debitCents);
  }
  if (to === 'CNY') {
    creditCents = centsNum(outMicro / 10000n);
    if (!creditCents || creditCents <= 0) throw err('兑换金额太小或太大，请调整金额再试');
  }
  if (from !== 'CNY' && balanceOfBig(uid, from) < amountMicro)
    throw err(from + ' 现金账户余额不足');
  rateCheck(uid);
  if (from === 'CNY') verifyPay(uid, debitCents, req);
  let out;
  withTxn(() => {
    if (from === 'CNY') {
      if (!wallet.debit(uid, debitCents, 'fx_exchange_out', 0, to, '兑换 ' + to + '（虚拟模拟）'))
        throw err(wallet.debitFailMsg(uid, debitCents, 'fx_exchange_out'));
    } else if (!subBalance(uid, from, amountMicro)) throw err(from + ' 现金账户余额不足');
    if (to === 'CNY')
      wallet.credit(uid, creditCents, 'fx_exchange_in', 0, from, '兑换回人民币（虚拟模拟）');
    else addBalance(uid, to, outMicro);
    const midCents = valueCentsBig(from, amountMicro);
    ledger(uid, 'exchange', from, to, amountMicro, outMicro,
      from === 'CNY' ? -debitCents : (to === 'CNY' ? creditCents : midCents), kind,
      '兑换 ' + from + '→' + to + '（' + (kind === 'cash' ? '现钞' : '现汇') + '，虚拟模拟）');
    audit('user:' + uid, 'exchange', 'currency', 0,
      { from, to, kind, amount_micro: amountMicro, out_micro: outMicro, debit_cents: debitCents, credit_cents: creditCents });
    out = {
      from, to, kind, amount_micro: amountMicro.toString(), out_micro: outMicro.toString(),
      amount: (Number(amountMicro / 10000n) / 100).toString(), out_amount: (Number(outMicro / 10000n) / 100).toString(),
      rate_from: cf.rate_micro / MICRO, rate_to: ct.rate_micro / MICRO,
      spread_bp: spFrom + spTo, spread_from_bp: spFrom, spread_to_bp: spTo,
      base_spread_from_bp: from === 'CNY' ? 0 : (kind === 'cash' ? cf.cash_spread_bp : cf.spread_bp),
      base_spread_to_bp: to === 'CNY' ? 0 : (kind === 'cash' ? ct.cash_spread_bp : ct.spread_bp),
      vol_tier_from: volTierOf(cf.vol_bp), vol_tier_to: volTierOf(ct.vol_bp),
      effective_vol_from_bp: effectiveVolBp(cf), effective_vol_to_bp: effectiveVolBp(ct),
      debit_cents: debitCents, credit_cents: creditCents,
      wallet_cents: wallet.walletOf(uid).balance_cents, balances: balancesView(uid),
    };
    idemPut(uid, 'exchange', idem, out, body);
  });
  return out;
}

/* ---------- 保证金交易：多空杠杆 2/3/5、爆仓强平、限价挂单、止盈止损懒触发 ----------
   pnl_cents = margin * lev * (price-entry)/entry * 方向；亏损达保证金 lev_liq_bp
   （默认 80%）强平；tp_bp/sl_bp 为价格有利/不利移动 bp 阈值，懒触发。 */
function positionPnl(pos, priceMicro) {
  if (!pos.entry_price_micro || !priceMicro) return 0;
  const diff = bigOf(Math.trunc(Number(priceMicro)||0) - Math.trunc(Number(pos.entry_price_micro)||0)) * (pos.side === 'short' ? -1n : 1n);
  return Number(bigOf(pos.margin_cents) * bigOf(pos.lev) * diff / (bigOf(pos.entry_price_micro) || 1n));
}
function positionView(pos) {
  const p = pairRow(pos.pair);
  const priceMicro = p ? pairPriceMicro(p) : 0;
  const pnl = pos.status === 'open' ? positionPnl(pos, priceMicro) : pos.pnl_cents;
  return { ...pos, price: priceMicro / MICRO, price_micro: priceMicro,
    entry_price: pos.entry_price_micro / MICRO,
    notional_cents: pos.margin_cents * pos.lev,
    pnl_cents: pnl, equity_cents: Math.max(0, pos.margin_cents + pnl),
    pnl_bp: pos.margin_cents > 0 ? Math.round(pnl / pos.margin_cents * 10000) : 0 };
}
/* 平仓一笔（调用方须在事务内）：原子抢占 status 防重复结算，返还入钱包 */
function closePosition(pos, priceMicro, reason, actor) {
  const pnl = positionPnl(pos, priceMicro);
  const payout = Math.max(0, pos.margin_cents + pnl);
  const status = reason === 'liquidated' ? 'liquidated' : 'closed';
  const claim = db.prepare(`UPDATE fx_positions SET status=?,close_price_micro=?,pnl_cents=?,
    payout_cents=?,close_reason=?,closed_at=? WHERE id=? AND status='open'`)
    .run(status, priceMicro, pnl, payout, reason, now(), pos.id);
  if (!claim.changes) return null;
  if (payout > 0) wallet.credit(pos.user_id, payout,
    reason === 'liquidated' ? 'fx_margin_liquidated' : 'fx_margin_close', 0, pos.pair,
    '外汇保证金' + (reason === 'liquidated' ? '爆仓强平返还' : '平仓返还') + ' ' + pos.pair + '（虚拟）');
  ledger(pos.user_id, 'margin_' + reason, pos.pair.split('/')[0], pos.pair.split('/')[1],
    0, 0, payout, String(pos.id),
    pos.pair + ' ' + (pos.side === 'short' ? '做空' : '做多') + pos.lev + 'x ' +
    ({ liquidated: '爆仓强平', take_profit: '止盈', stop_loss: '止损', manual: '手动平仓' }[reason] || reason) +
    ' 盈亏 ¥' + (pnl / 100).toFixed(2) + '（虚拟模拟）');
  audit(actor || 'system', 'margin_' + reason, 'position', pos.id,
    { user_id: pos.user_id, pair: pos.pair, side: pos.side, lev: pos.lev,
      margin_cents: pos.margin_cents, pnl_cents: pnl, payout_cents: payout, price_micro: priceMicro });
  return positionView(db.prepare('SELECT * FROM fx_positions WHERE id=?').get(pos.id));
}
/* 检查一笔持仓是否触发爆仓/止盈/止损（懒触发核心） */
function checkPosition(pos, actor) {
  if (pos.status !== 'open') return null;
  const p = pairRow(pos.pair);
  if (!p) return null;
  const priceMicro = pairPriceMicro(p);
  if (!priceMicro || !pos.entry_price_micro) return null;
  const pnl = positionPnl(pos, priceMicro);
  const moveBp = Math.round((priceMicro - pos.entry_price_micro) / pos.entry_price_micro * 10000) *
    (pos.side === 'short' ? -1 : 1); // 有利方向移动 bp
  let reason = '';
  if (pnl <= -Math.floor(pos.margin_cents * cfgN('lev_liq_bp') / 10000)) reason = 'liquidated';
  else if (pos.tp_bp > 0 && moveBp >= pos.tp_bp) reason = 'take_profit';
  else if (pos.sl_bp > 0 && moveBp <= -pos.sl_bp) reason = 'stop_loss';
  if (!reason) return null;
  let out = null;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM fx_positions WHERE id=?').get(pos.id);
    if (cur && cur.status === 'open') out = closePosition(cur, priceMicro, reason, actor);
  });
  return out;
}
/* 限价挂单懒触发：做多 price<=limit、做空 price>=limit 成交（保证金已预扣托管） */
function checkOrder(order, actor) {
  if (order.status !== 'pending') return null;
  const p = pairRow(order.pair);
  if (!p) return null;
  const priceMicro = pairPriceMicro(p);
  if (!priceMicro) return null;
  const hit = order.side === 'short' ? priceMicro >= order.limit_price_micro
    : priceMicro <= order.limit_price_micro;
  if (!hit) return null;
  let out = null;
  withTxn(() => {
    const claim = db.prepare("UPDATE fx_orders SET status='filled',filled_at=? WHERE id=? AND status='pending'")
      .run(now(), order.id);
    if (!claim.changes) return;
    const info = db.prepare(`INSERT INTO fx_positions(user_id,pair,side,lev,margin_cents,
      entry_price_micro,tp_bp,sl_bp,status,idem_key,opened_at) VALUES(?,?,?,?,?,?,?,?,'open',?,?)`)
      .run(order.user_id, order.pair, order.side, order.lev, order.margin_cents,
        priceMicro, order.tp_bp, order.sl_bp, '', now());
    const posId = Number(info.lastInsertRowid);
    db.prepare('UPDATE fx_orders SET position_id=? WHERE id=?').run(posId, order.id);
    ledger(order.user_id, 'order_filled', order.pair.split('/')[0], order.pair.split('/')[1],
      0, 0, -order.margin_cents, String(order.id),
      '限价挂单成交 ' + order.pair + ' @' + (priceMicro / MICRO) + '（虚拟模拟）');
    audit(actor || 'system', 'order_filled', 'order', order.id,
      { user_id: order.user_id, pair: order.pair, position_id: posId, price_micro: priceMicro });
    out = positionView(db.prepare('SELECT * FROM fx_positions WHERE id=?').get(posId));
  });
  return out;
}
function settleUserTrading(uid, actor) {
  const out = { liquidated: 0, closed: 0, filled: 0 };
  for (const o of db.prepare("SELECT * FROM fx_orders WHERE user_id=? AND status='pending'").all(uid))
    if (checkOrder(o, actor)) out.filled++;
  for (const p of db.prepare("SELECT * FROM fx_positions WHERE user_id=? AND status='open'").all(uid)) {
    const r = checkPosition(p, actor);
    if (r) { if (r.status === 'liquidated') out.liquidated++; else out.closed++; }
  }
  return out;
}
/* 后台改价/事件冲击后：结算受影响货币对的全部挂单与持仓 */
function settlePairs(pairs, actor) {
  const out = { liquidated: 0, closed: 0, filled: 0 };
  for (const pair of [...new Set(pairs)]) {
    for (const o of db.prepare("SELECT * FROM fx_orders WHERE pair=? AND status='pending'").all(pair))
      if (checkOrder(o, actor)) out.filled++;
    for (const p of db.prepare("SELECT * FROM fx_positions WHERE pair=? AND status='open'").all(pair)) {
      const r = checkPosition(p, actor);
      if (r) { if (r.status === 'liquidated') out.liquidated++; else out.closed++; }
    }
  }
  return out;
}
const pairsOfCurrency = code => db.prepare('SELECT pair FROM fx_pairs WHERE base=? OR quote=?')
  .all(code, code).map(r => r.pair);

function parseTradeBody(body) {
  const pair = String(body.pair || '').toUpperCase();
  const p = pairRow(pair);
  if (!p) throw err('货币对不存在：' + pair, 404);
  if (!p.enabled) throw err('该货币对已停用');
  const side = ['long', 'short'].includes(body.side) ? body.side : null;
  if (!side) throw err('side 须为 long/short');
  const lev = Math.floor(Number(body.lev));
  if (![2, 3, 5].includes(lev)) throw err('杠杆只支持 2/3/5 倍');
  if (lev > p.lev_max) throw err('该货币对杠杆上限 ' + p.lev_max + ' 倍');
  const margin = Math.floor(Number(body.margin_cents));
  if (!Number.isSafeInteger(margin) || margin <= 0) throw err('保证金不合法（须为正整数分）');
  checkMaxSingle(margin);
  return { p, pair, side, lev, margin,
    tpBp: clampInt(body.tp_bp, 0, 100000, 0), slBp: clampInt(body.sl_bp, 0, 100000, 0) };
}
function marginOpen(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'margin_open', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const t = parseTradeBody(body);
  const priceMicro = pairPriceMicro(t.p);
  if (!priceMicro) throw err('行情异常，暂不可开仓');
  rateCheck(uid);
  verifyPay(uid, t.margin, req);
  let out;
  withTxn(() => {
    if (!wallet.debit(uid, t.margin, 'fx_margin_open', 0, t.pair,
      '外汇保证金开仓 ' + t.pair + '（虚拟）'))
      throw err(wallet.debitFailMsg(uid, t.margin, 'fx_margin_open'));
    const info = db.prepare(`INSERT INTO fx_positions(user_id,pair,side,lev,margin_cents,
      entry_price_micro,tp_bp,sl_bp,status,idem_key,opened_at) VALUES(?,?,?,?,?,?,?,?,'open',?,?)`)
      .run(uid, t.pair, t.side, t.lev, t.margin, priceMicro, t.tpBp, t.slBp, idem, now());
    const pos = db.prepare('SELECT * FROM fx_positions WHERE id=?').get(Number(info.lastInsertRowid));
    ledger(uid, 'margin_open', t.p.base, t.p.quote, 0, 0, -t.margin, String(pos.id),
      '开仓 ' + t.pair + ' ' + (t.side === 'short' ? '做空' : '做多') + t.lev + 'x @' +
      (priceMicro / MICRO) + '（虚拟模拟）');
    audit('user:' + uid, 'margin_open', 'position', pos.id,
      { pair: t.pair, side: t.side, lev: t.lev, margin_cents: t.margin, price_micro: priceMicro });
    out = { position: positionView(pos), wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'margin_open', idem, out, body);
  });
  return out;
}
function marginClose(uid, body) {
  body = body || {};
  const id = Number(body.id || body.position_id);
  if (!id) throw err('请提供持仓 id');
  rateCheck(uid);
  settleUserTrading(uid, 'user:' + uid); // 先懒触发爆仓/止盈止损
  let out;
  withTxn(() => {
    const pos = db.prepare('SELECT * FROM fx_positions WHERE id=? AND user_id=?').get(id, uid);
    if (!pos) throw err('持仓不存在', 404);
    if (pos.status !== 'open') throw err('该持仓已平仓/强平');
    const priceMicro = pairPriceMicro(pairRow(pos.pair));
    out = { position: closePosition(pos, priceMicro, 'manual', 'user:' + uid) };
  });
  out.wallet_cents = wallet.walletOf(uid).balance_cents;
  return out;
}
function orderCreate(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'order', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const t = parseTradeBody(body);
  let limitMicro = Math.floor(Number(body.limit_price_micro)) || 0;
  if (!limitMicro && Number(body.limit_rate) > 0) limitMicro = Math.round(Number(body.limit_rate) * MICRO);
  if (!limitMicro || limitMicro <= 0) throw err('请提供限价 limit_rate');
  rateCheck(uid);
  verifyPay(uid, t.margin, req);
  let out;
  withTxn(() => {
    if (!wallet.debit(uid, t.margin, 'fx_order_margin', 0, t.pair,
      '外汇限价挂单保证金托管 ' + t.pair + '（虚拟）'))
      throw err(wallet.debitFailMsg(uid, t.margin, 'fx_order_margin'));
    const info = db.prepare(`INSERT INTO fx_orders(user_id,pair,side,lev,margin_cents,
      limit_price_micro,tp_bp,sl_bp,status,idem_key,created_at) VALUES(?,?,?,?,?,?,?,?,'pending',?,?)`)
      .run(uid, t.pair, t.side, t.lev, t.margin, limitMicro, t.tpBp, t.slBp, idem, now());
    const order = db.prepare('SELECT * FROM fx_orders WHERE id=?').get(Number(info.lastInsertRowid));
    ledger(uid, 'order_create', t.p.base, t.p.quote, 0, 0, -t.margin, String(order.id),
      '限价挂单 ' + t.pair + ' ' + (t.side === 'short' ? '做空' : '做多') + t.lev + 'x @' +
      (limitMicro / MICRO) + '（虚拟模拟）');
    audit('user:' + uid, 'order_create', 'order', order.id,
      { pair: t.pair, side: t.side, lev: t.lev, margin_cents: t.margin, limit_price_micro: limitMicro });
    out = { order: orderView(order), wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'order', idem, out, body);
  });
  // 限价已穿越现价则立即成交
  const filled = checkOrder(db.prepare('SELECT * FROM fx_orders WHERE id=?').get(out.order.id), 'user:' + uid);
  if (filled) {
    out.order = orderView(db.prepare('SELECT * FROM fx_orders WHERE id=?').get(out.order.id));
    out.position = filled;
  }
  return out;
}
const orderView = o => ({ ...o, limit_rate: o.limit_price_micro / MICRO,
  limit_price: o.limit_price_micro / MICRO });
function orderCancel(uid, body) {
  body = body || {};
  const id = Number(body.id || body.order_id);
  if (!id) throw err('请提供挂单 id');
  rateCheck(uid);
  let out;
  withTxn(() => {
    const o = db.prepare('SELECT * FROM fx_orders WHERE id=? AND user_id=?').get(id, uid);
    if (!o) throw err('挂单不存在', 404);
    if (o.status !== 'pending') throw err('该挂单已成交/撤销');
    const claim = db.prepare("UPDATE fx_orders SET status='cancelled' WHERE id=? AND status='pending'").run(id);
    if (!claim.changes) throw err('该挂单已成交/撤销');
    wallet.credit(uid, o.margin_cents, 'fx_order_refund', 0, o.pair,
      '外汇限价挂单撤销退保证金 ' + o.pair + '（虚拟）');
    ledger(uid, 'order_cancel', o.pair.split('/')[0], o.pair.split('/')[1], 0, 0,
      o.margin_cents, String(id), '撤销挂单退保证金 ' + o.pair + '（虚拟模拟）');
    audit('user:' + uid, 'order_cancel', 'order', id, { pair: o.pair, margin_cents: o.margin_cents });
    out = { order: orderView(db.prepare('SELECT * FROM fx_orders WHERE id=?').get(id)),
      refund_cents: o.margin_cents, wallet_cents: wallet.walletOf(uid).balance_cents };
  });
  return out;
}

/* ---------- 多币种存款：活期按日计息（复利）/ 定期 7/15/30/90 到期本息入币种账户 ----------
   CNY 存款走钱包（分），外币走币种现金账户（micro）；利率每币种可配
   （demand_rate_bp + term_rates）。提前支取定期按活期利率计已满整天利息。 */
const DEP_COLS = 'id,user_id,code,kind,days,CAST(principal_micro AS TEXT) principal_micro,rate_bp,CAST(accrued_micro AS TEXT) accrued_micro,status,opened_at,matures_at,last_accrual_at,closed_at,CAST(paid_micro AS TEXT) paid_micro,idem_key';
const depById = id => db.prepare('SELECT ' + DEP_COLS + ' FROM fx_deposits WHERE id=?').get(id);
function depositView(d) {
  const principal = bigOf(d.principal_micro), accrued = bigOf(d.accrued_micro);
  const fullInterest = d.kind === 'fixed'
    ? mulDivBig(mulDivBig(principal, d.rate_bp, 10000n), d.days, 365n) : accrued;
  return { ...d, principal_micro: principal.toString(), accrued_micro: accrued.toString(), paid_micro: bigOf(d.paid_micro).toString(),
    amount_micro: principal.toString(), amount: (Number(principal / 10000n) / 100).toString(),
    accrued: (Number(accrued / 10000n) / 100).toString(), est_interest_micro: fullInterest.toString(),
    value_micro: (principal + accrued).toString(),
    value_cents: valueCentsBig(d.code, principal + accrued).toString(),
    matured: d.kind === 'fixed' && d.matures_at > 0 && d.matures_at <= now() };
}
function payoutDeposit(d, interestMicro, type, actor) {
  const totalMicro = bigOf(d.principal_micro) + bigOf(interestMicro);
  const status = type === 'mature' ? 'matured' : 'redeemed';
  const claim = db.prepare(`UPDATE fx_deposits SET status=?,closed_at=?,paid_micro=?
    WHERE id=? AND status='active'`).run(status, now(), totalMicro, d.id);
  if (!claim.changes) throw err('该存款已兑付');
  let creditCents = 0;
  if (d.code === 'CNY') {
    creditCents = centsNum(totalMicro / 10000n) || 0;
    if (creditCents > 0) wallet.credit(d.user_id, creditCents,
      type === 'mature' ? 'fx_deposit_mature' : 'fx_deposit_redeem', 0, d.code,
      '多币种存款兑付本息（虚拟）');
  } else addBalance(d.user_id, d.code, totalMicro);
  ledger(d.user_id, 'deposit_' + type, d.code, d.code, d.principal_micro, totalMicro,
    creditCents || valueCentsBig(d.code, totalMicro), String(d.id),
    d.code + ' 存款' + (type === 'mature' ? '到期兑付' : '赎回') + '本息（虚拟模拟）');
  audit(actor || 'system', 'deposit_' + type, 'deposit', d.id,
    { user_id: d.user_id, code: d.code, principal_micro: d.principal_micro,
      interest_micro: interestMicro, total_micro: totalMicro });
  return { deposit: depositView(depById(d.id)),
    principal_micro: bigOf(d.principal_micro).toString(), interest_micro: bigOf(interestMicro).toString(),
    total_micro: totalMicro.toString(), credit_cents: creditCents };
}
function settleUserDeposits(uid, actor) {
  const out = { accrued_micro: '0', matured: 0 };
  const rows = db.prepare('SELECT ' + DEP_COLS + " FROM fx_deposits WHERE user_id=? AND status='active' ORDER BY id").all(uid);
  for (const d of rows) {
    try {
      withTxn(() => {
        const cur = depById(d.id);
        if (!cur || cur.status !== 'active') return;
        if (cur.kind === 'fixed') {
          if (cur.matures_at > 0 && cur.matures_at <= now()) {
            const interest = mulDivBig(mulDivBig(cur.principal_micro, cur.rate_bp, 10000n), cur.days, 365n);
            payoutDeposit(cur, interest, 'mature', actor || 'system');
            out.matured++;
          }
        } else {
          const days = Math.floor((now() - cur.last_accrual_at) / DAY);
          if (days > 0) {
            const n = Math.min(days, 3650);
            let base = bigOf(cur.principal_micro) + bigOf(cur.accrued_micro), total = 0n;
            for (let i = 0; i < n; i++) {
              const gain = mulDivBig(mulDivBig(base, cur.rate_bp, 10000n), 1n, 365n);
              total += gain; base += gain;
            }
            if (total > 0n) ledger(uid, 'deposit_accrue', cur.code, cur.code, 0, total,
              valueCentsBig(cur.code, total), String(cur.id), cur.code + ' 活期计息（虚拟模拟）');
            db.prepare('UPDATE fx_deposits SET accrued_micro=accrued_micro+?,last_accrual_at=last_accrual_at+? WHERE id=?')
              .run(total, n * DAY, cur.id);
            out.accrued_micro = (bigOf(out.accrued_micro) + total).toString();
          }
        }
      });
    } catch (e) { console.error('fx deposit settle', d.id, e.message); }
  }
  return out;
}
function depositCreate(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'deposit', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const code = String(body.code || '').toUpperCase();
  const cur = getCurrency(code);
  if (!cur) throw err('币种不存在：' + code, 404);
  if (!cur.listed) throw err('该币种已下架，暂不可存款');
  const amountMicro = parseMicro(body.amount_micro, '存款');
  const days = Math.floor(Number(body.days != null ? body.days : body.term_days)) || 0; // v1.23.15 term_days 别名
  if (days !== 0 && !TERM_DAYS.includes(days)) throw err('定期天数只支持 7/15/30/90，活期传 days=0');
  const termRates = J(cur.term_rates, defaultTermRates(cur.demand_rate_bp));
  const rateBp = days === 0 ? cur.demand_rate_bp : (Number(termRates[String(days)]) || cur.demand_rate_bp);
  let debitCents = 0;
  if (code === 'CNY') {
    if (amountMicro % 10000n !== 0n) throw err('人民币存款金额须精确到分');
    debitCents = centsNum(amountMicro / 10000n);
    if (debitCents == null) throw err('存款金额超过单笔可结算上限，请拆分存入');
    checkMaxSingle(debitCents);
  } else if (balanceOfBig(uid, code) < amountMicro) throw err(code + ' 现金账户余额不足');
  rateCheck(uid);
  if (code === 'CNY') verifyPay(uid, debitCents, req); // v1.18.9 审计修复：人民币存款扣钱包须验支付密码
  let out;
  withTxn(() => {
    if (code === 'CNY') {
      if (!wallet.debit(uid, debitCents, 'fx_deposit', 0, code, '多币种存款（虚拟）'))
        throw err(wallet.debitFailMsg(uid, debitCents, 'fx_deposit'));
    } else if (!subBalance(uid, code, amountMicro)) throw err(code + ' 现金账户余额不足');
    const t = now();
    const info = db.prepare(`INSERT INTO fx_deposits(user_id,code,kind,days,principal_micro,rate_bp,
      accrued_micro,status,opened_at,matures_at,last_accrual_at,idem_key)
      VALUES(?,?,?,?,?,?,0,'active',?,?,?,?)`)
      .run(uid, code, days === 0 ? 'demand' : 'fixed', days, amountMicro, rateBp, t,
        days ? t + days * DAY : 0, t, idem);
    const dep = depById(Number(info.lastInsertRowid));
    ledger(uid, 'deposit_create', code, code, amountMicro, 0,
      code === 'CNY' ? -debitCents : -valueCentsBig(code, amountMicro), String(dep.id),
      code + ' ' + (days ? '定期' + days + '天' : '活期') + '存款（虚拟模拟）');
    audit('user:' + uid, 'deposit_create', 'deposit', dep.id,
      { code, days, amount_micro: amountMicro, rate_bp: rateBp });
    out = { deposit: depositView(dep), wallet_cents: wallet.walletOf(uid).balance_cents,
      balances: balancesView(uid) };
    idemPut(uid, 'deposit', idem, out, body);
  });
  return out;
}
function depositRedeem(uid, body, req) {
  body = body || {};
  const id = require('../utils/validate').strictInt(body.id != null ? body.id : body.deposit_id);
  if (!id || id <= 0) throw err('请提供存款 id');
  rateCheck(uid);
  /* fix1299 先验支付密码(allowExempt:false)再结算，与 deposit 支取统一 */
  const pre = db.prepare('SELECT ' + DEP_COLS + ' FROM fx_deposits WHERE id=? AND user_id=?').get(id, uid);
  if (!pre) throw err('存款不存在', 404);
  if (pre.status !== 'active') throw err('该存款已兑付');
  const estCentsB = valueCentsBig(pre.code, bigOf(pre.principal_micro) + bigOf(pre.accrued_micro));
  verifyPay(uid, estCentsB > 0n ? estCentsB : 1n, req || { body });
  settleUserDeposits(uid, 'user:' + uid); // 验密后懒结算计息/到期兑付
  let out;
  withTxn(() => {
    const d = db.prepare('SELECT ' + DEP_COLS + ' FROM fx_deposits WHERE id=? AND user_id=?').get(id, uid);
    if (!d) throw err('存款不存在', 404);
    if (d.status !== 'active') throw err('该存款已兑付');
    if (d.kind === 'demand') {
      out = payoutDeposit(d, d.accrued_micro, 'redeem', 'user:' + uid);
    } else if (d.matures_at > 0 && d.matures_at <= now()) {
      out = payoutDeposit(d, mulDivBig(mulDivBig(d.principal_micro, d.rate_bp, 10000n), d.days, 365n),
        'mature', 'user:' + uid);
    } else {
      const cur = getCurrency(d.code);
      const heldDays = Math.max(0, Math.floor((now() - d.opened_at) / DAY));
      const interest = mulDivBig(mulDivBig(d.principal_micro, cur ? cur.demand_rate_bp : 0, 10000n), heldDays, 365n);
      out = payoutDeposit(d, interest, 'redeem', 'user:' + uid);
      out.early = true; out.held_days = heldDays;
    }
    out.wallet_cents = wallet.walletOf(uid).balance_cents;
    out.balances = balancesView(uid);
    finalizeFx(req, out); /* fix1299 兑付+幂等结果同事务 */
  });
  return out;
}
/* 套利提示：息差（carry）排行 + 三角价差（交叉盘由 CNY 折算，理论偏差 0，
   展示点差成本，诚实标注无无风险套利） */
function arbitrageHints() {
  const curs = allCurrencies(true).filter(c => c.code !== 'CNY');
  const cny = getCurrency('CNY');
  const carry = curs.map(c => ({
    type: 'carry', code: c.code, pair: c.code + '/CNY',
    demand_rate_bp: c.demand_rate_bp, base_rate_bp: cny.demand_rate_bp,
    spread_bp: c.demand_rate_bp - cny.demand_rate_bp,
    term90_rate_bp: Number(c.term_rates['90']) || c.demand_rate_bp,
    note: '息差提示（虚拟模拟）：持有' + c.name + '活期年化与人民币息差，汇率波动可能吞噬息差',
  })).sort((a, b) => b.spread_bp - a.spread_bp).slice(0, 5);
  const triangle = [];
  for (const p of allPairs(true).filter(x => x.quote !== 'CNY').slice(0, 6)) {
    const b = getCurrency(p.base), q = getCurrency(p.quote);
    const implied = b && q ? mulDiv(b.rate_micro, MICRO, q.rate_micro) : 0;
    triangle.push({
      type: 'triangle', pair: p.pair, price: p.price, implied_price: implied / MICRO,
      deviation_bp: implied > 0 ? Math.round((p.price_micro - implied) / implied * 10000) : 0,
      cost_bp: (b ? b.spread_bp : 0) + (q ? q.spread_bp : 0),
      note: '三角价差（虚拟模拟）：交叉盘经人民币折算，理论偏差 0，兑换需付双腿点差',
    });
  }
  return [...carry, ...triangle];
}

/* ---------- 外汇竞速 3/5/10 分钟：报名隔离本金、场内多空杠杆计分、排名奖励 ---------- */
function raceEntryValue(race, e) {
  if (!e.side || !e.entry_price_micro) return e.cash_cents;
  const p = pairRow(race.pair);
  const priceMicro = p ? pairPriceMicro(p) : e.entry_price_micro;
  const diff = bigOf(Math.trunc(Number(priceMicro)||0) - Math.trunc(Number(e.entry_price_micro)||0)) * (e.side === 'short' ? -1n : 1n);
  const pnl = Number(bigOf(e.pos_base_cents) * bigOf(e.lev) * diff / (bigOf(e.entry_price_micro) || 1n));
  return Math.max(0, e.cash_cents + pnl);
}
function raceView(race, uid) {
  const entries = db.prepare('SELECT * FROM fx_race_entries WHERE race_id=?').all(race.id)
    .map(e => {
      const value = race.status === 'settled' || race.status === 'cancelled'
        ? (e.final_value_cents || e.cash_cents) : raceEntryValue(race, e);
      return { user_id: e.user_id, principal_cents: e.principal_cents, cash_cents: e.cash_cents,
        side: e.side, lev: e.lev, entry_price: e.entry_price_micro / MICRO,
        value_cents: value,
        score_bp: e.principal_cents > 0
          ? Math.round((value - e.principal_cents) / e.principal_cents * 10000) : e.score_bp,
        rank: e.rank, reward_cents: e.reward_cents, payout_cents: e.payout_cents,
        status: e.status };
    }).sort((a, b) => (a.rank || 999) - (b.rank || 999) || b.value_cents - a.value_cents);
  const my = uid ? entries.find(e => e.user_id === uid) || null : null;
  return { ...race, entries, my_entry: my, entry_count: entries.length };
}
function settleRace(race, actor) {
  if (race.status === 'settled' || race.status === 'cancelled') return raceView(race);
  let view;
  withTxn(() => {
    const claim = db.prepare("UPDATE fx_races SET status='settled',settled_at=? WHERE id=? AND status IN ('open','running')")
      .run(now(), race.id);
    if (!claim.changes) { view = raceView(db.prepare('SELECT * FROM fx_races WHERE id=?').get(race.id)); return; }
    const entries = db.prepare('SELECT * FROM fx_race_entries WHERE race_id=?').all(race.id)
      .map(e => ({ ...e, value: raceEntryValue(race, e) }))
      .sort((a, b) => ((b.value - b.principal_cents) / Math.max(1, b.principal_cents)) -
        ((a.value - a.principal_cents) / Math.max(1, a.principal_cents)) || b.value - a.value); // 按收益率排名
    const totalPrincipal = entries.reduce((s, e) => s + e.principal_cents, 0);
    const pool = entries.length >= 2 ? Math.floor(race.entry_cents * entries.length * cfgN('race_bonus_bp') / 10000) : 0;
    const weights = [50, 30, 20].slice(0, Math.min(3, entries.length));
    const wSum = weights.reduce((s, w) => s + w, 0) || 1;
    entries.forEach((e, i) => {
      const reward = i < weights.length ? Math.floor(pool * weights[i] / wSum) : 0;
      const payout = e.value + reward;
      const scoreBp = e.principal_cents > 0
        ? Math.round((e.value - e.principal_cents) / e.principal_cents * 10000) : 0;
      const replay = J(e.replay, []);
      replay.push({ action: 'settle', at: now(), value_cents: e.value, reward_cents: reward, rank: i + 1 });
      db.prepare(`UPDATE fx_race_entries SET score_bp=?,rank=?,reward_cents=?,final_value_cents=?,
        payout_cents=?,status='settled',replay=? WHERE race_id=? AND user_id=?`)
        .run(scoreBp, i + 1, reward, e.value, payout, JSON.stringify(replay).slice(0, 8000), race.id, e.user_id);
      if (payout > 0) wallet.credit(e.user_id, payout, 'fx_race_payout', 0, String(race.id),
        '外汇竞速结算市值+奖励（虚拟）');
      ledger(e.user_id, 'race_payout', race.pair.split('/')[0], race.pair.split('/')[1], 0, 0,
        payout, String(race.id), '外汇竞速第' + (i + 1) + '名结算（虚拟模拟）');
    });
    audit(actor || 'system', 'race_settle', 'race', race.id,
      { entries: entries.length, total_principal_cents: totalPrincipal, pool_cents: pool });
    view = raceView(db.prepare('SELECT * FROM fx_races WHERE id=?').get(race.id));
  });
  return view;
}
function cancelRace(race, actor) {
  if (race.status === 'settled' || race.status === 'cancelled') throw err('该竞速已结算/取消');
  let view;
  withTxn(() => {
    const claim = db.prepare("UPDATE fx_races SET status='cancelled',settled_at=? WHERE id=? AND status IN ('open','running')")
      .run(now(), race.id);
    if (!claim.changes) throw err('该竞速已结算/取消');
    for (const e of db.prepare('SELECT * FROM fx_race_entries WHERE race_id=?').all(race.id)) {
      const value = raceEntryValue(race, e);
      db.prepare(`UPDATE fx_race_entries SET final_value_cents=?,payout_cents=?,status='cancelled'
        WHERE race_id=? AND user_id=?`).run(value, value, race.id, e.user_id);
      if (value > 0) wallet.credit(e.user_id, value, 'fx_race_refund', 0, String(race.id),
        '外汇竞速取消退回隔离资金（虚拟）');
      ledger(e.user_id, 'race_refund', race.pair.split('/')[0], race.pair.split('/')[1], 0, 0,
        value, String(race.id), '外汇竞速取消退款（虚拟模拟）');
    }
    audit(actor || 'system', 'race_cancel', 'race', race.id, {});
    view = raceView(db.prepare('SELECT * FROM fx_races WHERE id=?').get(race.id));
  });
  return view;
}
/* 竞速阶段懒推进：open 到点开赛、running 到点结算 */
function advanceRaces(actor) {
  const t = now();
  for (const r of db.prepare("SELECT * FROM fx_races WHERE status IN ('open','running') ORDER BY id").all()) {
    if (r.status === 'open' && t >= r.starts_at)
      db.prepare("UPDATE fx_races SET status='running' WHERE id=? AND status='open'").run(r.id);
    const cur = db.prepare('SELECT * FROM fx_races WHERE id=?').get(r.id);
    if (cur && cur.status === 'running' && t >= cur.ends_at) settleRace(cur, actor || 'system');
  }
}
function raceJoin(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'race_join', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  advanceRaces();
  const race = db.prepare('SELECT * FROM fx_races WHERE id=?').get(Number(body.race_id || body.id));
  if (!race) throw err('竞速场次不存在', 404);
  if (race.status !== 'open') throw err('该竞速已开赛/结束，不可报名');
  const principal = Math.floor(Number(body.principal_cents)) || race.entry_cents;
  if (!Number.isSafeInteger(principal) || principal <= 0) throw err('报名本金不合法');
  if (principal < race.entry_cents) throw err('报名本金不得低于报名费 ¥' + (race.entry_cents / 100).toFixed(2));
  if (principal > race.entry_cents * 5) throw err('报名本金不得超过报名费 5 倍（防放大奖励池）');
  checkMaxSingle(principal);
  if (db.prepare('SELECT 1 FROM fx_race_entries WHERE race_id=? AND user_id=?').get(race.id, uid))
    throw err('已报名该场次，不可重复报名');
  rateCheck(uid);
  verifyPay(uid, principal, req);
  let out;
  withTxn(() => {
    if (!wallet.debit(uid, principal, 'fx_race_join', 0, String(race.id),
      '外汇竞速报名隔离本金（虚拟）'))
      throw err(wallet.debitFailMsg(uid, principal, 'fx_race_join'));
    const replay = [{ action: 'join', at: now(), principal_cents: principal }];
    db.prepare(`INSERT INTO fx_race_entries(race_id,user_id,principal_cents,cash_cents,replay,created_at)
      VALUES(?,?,?,?,?,?)`).run(race.id, uid, principal, principal, JSON.stringify(replay), now());
    ledger(uid, 'race_join', race.pair.split('/')[0], race.pair.split('/')[1], 0, 0,
      -principal, String(race.id), '外汇竞速报名隔离本金 ' + race.pair + '（虚拟模拟）');
    audit('user:' + uid, 'race_join', 'race', race.id, { principal_cents: principal });
    out = { race: raceView(race, uid), entry: raceView(race, uid).my_entry,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'race_join', idem, out, body);
  });
  return out;
}
function raceTrade(uid, body) {
  body = body || {};
  checkEnabled();
  advanceRaces();
  const race = db.prepare('SELECT * FROM fx_races WHERE id=?').get(Number(body.race_id || body.id));
  if (!race) throw err('竞速场次不存在', 404);
  if (race.status !== 'running') throw err(race.status === 'open' ? '竞速尚未开赛，报名期不可交易' : '竞速已结束');
  const e = db.prepare('SELECT * FROM fx_race_entries WHERE race_id=? AND user_id=?').get(race.id, uid);
  if (!e) throw err('未报名该场次');
  const side = String(body.side || body.action || '').toLowerCase();
  if (!['long', 'short', 'flat', 'close'].includes(side)) throw err('side 须为 long/short/flat');
  const lev = side === 'flat' || side === 'close' ? 1 : Math.floor(Number(body.lev)) || 1;
  if (![1, 2, 3, 5].includes(lev)) throw err('竞速杠杆只支持 1/2/3/5 倍');
  rateCheck(uid);
  const priceMicro = pairPriceMicro(pairRow(race.pair));
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM fx_race_entries WHERE race_id=? AND user_id=?').get(race.id, uid);
    const value = raceEntryValue(race, cur); // 先按现价实现旧仓盈亏
    const replay = J(cur.replay, []);
    replay.push({ action: 'trade', at: now(), side, lev, price_micro: priceMicro, value_cents: value });
    if (side === 'flat' || side === 'close') {
      db.prepare(`UPDATE fx_race_entries SET cash_cents=?,side='',lev=1,entry_price_micro=0,
        pos_base_cents=0,replay=? WHERE race_id=? AND user_id=?`)
        .run(value, JSON.stringify(replay).slice(0, 8000), race.id, uid);
    } else {
      if (value <= 0) throw err('隔离资金已亏光，不可再开仓');
      db.prepare(`UPDATE fx_race_entries SET cash_cents=?,side=?,lev=?,entry_price_micro=?,
        pos_base_cents=?,replay=? WHERE race_id=? AND user_id=?`)
        .run(value, side, lev, priceMicro, value, JSON.stringify(replay).slice(0, 8000), race.id, uid);
    }
    audit('user:' + uid, 'race_trade', 'race', race.id, { side, lev, price_micro: priceMicro });
    out = { race: raceView(race, uid), entry: raceView(race, uid).my_entry };
  });
  return out;
}

/* ---------- 全球公司：19166 家懒加载内存索引 + 确定性哈希种子行情 ----------
   数据 src/data/companies1187.json.gz：[market,code,name,board,industry,region]。
   首次访问时解压入内存建索引（market/industry 分组、market|code 映射），
   之后零 IO；价格为种子+时间的确定性函数 O(1)/家，只算被访问的单家/分页 50 家，
   秒级抖动+日内波浪，跨重启一致。后台覆盖表改价/停牌/上下架。 */
const MARKET_LABELS = { SSE: '上交所', SZSE: '深交所', BSE: '北交所', HKEX: '港交所', US: '美股', EU: '欧洲' };
const MARKET_ALIAS = { HK: 'HKEX', HKG: 'HKEX', SH: 'SSE', SHA: 'SSE', SZ: 'SZSE', SHE: 'SZSE',
  BJ: 'BSE', NASDAQ: 'US', NYSE: 'US', USA: 'US', EUROPE: 'EU' };
const normMarket = m => { const x = String(m || '').trim().toUpperCase(); return MARKET_ALIAS[x] || x; };
/* 货币对归一：USDJPY -> USD/JPY（后台表单无斜杠写法），两边币种都存在才拆 */
function normPair(raw) {
  const x = String(raw || '').trim().toUpperCase();
  if (x.includes('/')) return x;
  if (/^[A-Z0-9]{6,12}$/.test(x)) {
    for (const n of [3, 4, 5, 6]) {
      const b = x.slice(0, n), q = x.slice(n);
      if (q.length >= 3 && curRow(b) && curRow(q)) return b + '/' + q;
    }
  }
  return x;
}
const MARKET_PRICE_RANGE = { SSE: [300, 9000], SZSE: [300, 9000], BSE: [300, 6000],
  HKEX: [200, 30000], US: [500, 60000], EU: [1000, 80000] };
const BADGE_COLORS = ['#1565C0', '#2E7D32', '#6A1B9A', '#C62828', '#00838F', '#EF6C00',
  '#4527A0', '#00695C', '#AD1457', '#283593', '#4E342E', '#37474F'];
/* 全球公司股价秘密盐：env FX_COMPANY_PRICE_SALT 优先，否则 DB 生成持久盐。
   盐只进服务端价格函数，绝不下发（publicCfg/接口均不含）；无盐时股价是
   market|code 的公开确定性函数，可离线算出未来价格零费用套利。 */
let _companySalt = null;
function companyPriceSalt() {
  if (_companySalt) return _companySalt;
  const envSalt = String(process.env.FX_COMPANY_PRICE_SALT || '');
  if (envSalt) { _companySalt = envSalt; return _companySalt; }
  db.exec('CREATE TABLE IF NOT EXISTS fx_secret(k TEXT PRIMARY KEY, v TEXT)');
  db.prepare('INSERT OR IGNORE INTO fx_secret(k,v) VALUES(?,?)')
    .run('company_price_salt', crypto.randomBytes(32).toString('hex'));
  _companySalt = db.prepare('SELECT v FROM fx_secret WHERE k=?').get('company_price_salt').v;
  return _companySalt;
}
const companySeed = c => hash32(companyPriceSalt() + '|' + c.market + '|' + c.code);
let companyIndex = null;
function loadCompanies() {
  if (companyIndex) return companyIndex;
  const file = path.join(__dirname, '../data/companies1187.json.gz');
  let rows = []; try { rows = safeArr(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8')); } catch { rows = []; } /* fix1299 种子文件损坏降级空表不500 */
  const byKey = new Map(), byMarket = new Map(), byIndustry = new Map();
  const items = rows.map(r => {
    const c = { market: r[0], code: String(r[1]), name: r[2], board: r[3] || '',
      industry: r[4] || '未分类', region: r[5] || '' };
    if (!r[4] || r[4] === '未分类') { // v1.23.15 行业关键词补全
      const nm = c.name;
      c.industry = /银行/.test(nm) ? '银行' : /证券|保险|信托|期货/.test(nm) ? '非银金融'
        : /科技|电子|半导体|芯片|软件|网络|通信|光电/.test(nm) ? '科技电子'
        : /医药|生物|制药|医疗|健康/.test(nm) ? '医药生物'
        : /汽车|新能源|锂|光伏|风电|电力|能源/.test(nm) ? '新能源电力'
        : /食品|饮料|酒|乳业|农业/.test(nm) ? '食品饮料'
        : /地产|建筑|建材|钢铁|化工|矿业|煤炭/.test(nm) ? '周期制造' : '综合'; }
    c.seed = hash32(c.market + '|' + c.code);
    c.search = (c.code + ' ' + c.name).toLowerCase();
    byKey.set(c.market + '|' + c.code, c);
    if (!byMarket.has(c.market)) byMarket.set(c.market, []);
    byMarket.get(c.market).push(c);
    if (!byIndustry.has(c.industry)) byIndustry.set(c.industry, []);
    byIndustry.get(c.industry).push(c);
    return c;
  });
  for (let i = 1; i <= 20; i++) { // v1.23.15 仙股：总股本小、¥1量级，强行买断买得起
    const c = { market: 'sse', code: 'PENNY' + String(i).padStart(2, '0'), name: '仙股小盘' + i + '号', board: '仙股', industry: '小盘股', region: '站内' };
    c.seed = hash32(c.market + '|' + c.code); c.search = (c.code + ' ' + c.name).toLowerCase();
    items.push(c); byKey.set(c.market + '|' + c.code, c);
    if (!byMarket.has(c.market)) byMarket.set(c.market, []); byMarket.get(c.market).push(c);
    if (!byIndustry.has(c.industry)) byIndustry.set(c.industry, []); byIndustry.get(c.industry).push(c); }
  companyIndex = { items, byKey, byMarket, byIndustry, total: items.length, loaded_at: now() };
  return companyIndex;
}
const ANCHOR1245={'600519':150000,'AAPL':165000,'00700':37000,'002594':26000,'000001':1100,'601318':5200,'600036':3800,'300750':26000,'MSFT':310000,'NVDA':95000,'TSLA':180000,'09988':8500,'03690':13000,'01810':3200};
function companyBasePrice(c) {
  if (ANCHOR1245[c.code]) return ANCHOR1245[c.code]; // v1.23.15 名企价格锚定真实量级
  if (/^PENNY/.test(c.code)) return 100; // 仙股 ¥1
  const [lo, hi] = MARKET_PRICE_RANGE[c.market] || [300, 9000];
  const u = (companySeed(c) % 10000) / 10000;
  return Math.round(lo * Math.pow(hi / lo, u));
}
function companyPriceAt(c, atMs) {
  /* v1.23.16 价格单一真相源：交易大厅有同一标的时直接读 t118_inst，股权页与交易页同价 */
  try { const mp={SSE:'A',SZSE:'A',BSE:'A',HKEX:'HK',US:'US'}[c.market];
    if(mp){ const r=db.prepare('SELECT price FROM t118_inst WHERE code=?').get('S:'+mp+':'+c.code);
      if(r&&r.price>0) return Math.round(r.price*100); } } catch {}
  const seed = companySeed(c);
  const base = companyBasePrice(c);
  const t = Math.floor(atMs / 1000);
  const volScale = 0.5 + (seed % 100) / 100; // 0.5~1.49
  const p1 = (seed % 628) / 100, p2 = ((seed >> 8) % 628) / 100;
  const wave = volScale * (0.04 * Math.sin(2 * Math.PI * t / 21600 + p1) +
    0.02 * Math.sin(2 * Math.PI * t / 1800 + p2));
  const jitter = (hashUnit(companyPriceSalt() + '|' + c.market + '|' + c.code + ':' + t) - 0.5) * 0.0016; // 秒级 ±8bp（盐化）
  return Math.max(10, Math.round(base * Math.exp(wave + jitter)));
}
const overrideRow = (market, code) =>
  db.prepare('SELECT * FROM fx_company_override WHERE market=? AND code=?').get(market, code);
function companyBadge(c) {
  const latin = /^[A-Za-z]/.test(c.name);
  const text = latin ? c.code.slice(0, 4) : c.name.slice(0, 2);
  return { text, color: BADGE_COLORS[c.seed % BADGE_COLORS.length] };
}
function companyView(c, atMs) {
  const ov = overrideRow(c.market, c.code);
  const t = atMs || now();
  const dayStart = new Date(t); dayStart.setHours(0, 0, 0, 0);
  const open = companyPriceAt(c, dayStart.getTime());
  let price = ov && ov.price_cents > 0 ? ov.price_cents : companyPriceAt(c, t);
  if (ov && ov.price_adj_num > 0 && ov.price_adj_den > 0 && (ov.price_adj_num !== 1 || ov.price_adj_den !== 1))
    price = Math.max(1, Math.round(price * ov.price_adj_num / ov.price_adj_den)); // 拆股/并股价格同步调整，市值不变
  return {
    market: c.market, market_label: MARKET_LABELS[c.market] || c.market,
    code: c.code, name: c.name, board: c.board, industry: c.industry, region: c.region,
    price_cents: price, open_price_cents: open,
    change_bp: open > 0 ? Math.round((price - open) / open * 10000) : 0,
    halted: !!(ov && ov.halted), listed: !(ov && !ov.listed),
    override_price_cents: ov ? ov.price_cents : 0, total_qty: /^PENNY/.test(c.code) ? 100000 : 0, anchor_price_cents: ANCHOR1245[c.code] || 0,
    badge: companyBadge(c),
  };
}
let companiesStatsCache = { fp: '', data: null };
function companiesStats() {
  const fpRow = db.prepare(`SELECT COUNT(*) c,COALESCE(MAX(updated_at),0) m,
    COALESCE(SUM(CASE WHEN listed=0 THEN 1 ELSE 0 END),0) d FROM fx_company_override`).get();
  const fp = fpRow.c + '|' + fpRow.m + '|' + fpRow.d;
  if (companiesStatsCache.fp === fp && companiesStatsCache.data) return companiesStatsCache.data;
  const idx = loadCompanies();
  const delisted = new Set(db.prepare('SELECT market,code FROM fx_company_override WHERE listed=0')
    .all().map(r => r.market + '|' + r.code));
  const markets = [...idx.byMarket.entries()].map(([market, arr]) => ({
    market, label: MARKET_LABELS[market] || market,
    count: arr.filter(c => !delisted.has(market + '|' + c.code)).length,
    total: arr.length,
  })).sort((a, b) => b.count - a.count);
  const industries = [...idx.byIndustry.entries()]
    .map(([industry, arr]) => ({ industry, count: arr.length }))
    .sort((a, b) => b.count - a.count);
  const data = { total: idx.total - delisted.size, total_all: idx.total, markets, industries };
  companiesStatsCache = { fp, data };
  return data;
}
function companiesQuery(q) {
  const idx = loadCompanies();
  const market = normMarket(q.market);
  const industry = String(q.industry || '');
  const kw = String(q.q || '').trim().toLowerCase();
  const page = clampInt(q.page || 1, 1, 100000, 1);
  const size = clampInt(q.size || q.limit || 50, 1, 50, 50); // 分页上限 50 家
  let pool = idx.items;
  if (market) pool = idx.byMarket.has(market) ? idx.byMarket.get(market) : []; // 未知市场返回空，不再误返全部19166家
  if (industry && idx.byIndustry.has(industry)) {
    const set = new Set(idx.byIndustry.get(industry));
    pool = pool.filter(c => set.has(c));
  } else if (industry) pool = [];
  const delisted = new Set(db.prepare('SELECT market,code FROM fx_company_override WHERE listed=0')
    .all().map(r => r.market + '|' + r.code));
  const matched = [];
  for (const c of pool) {
    if (delisted.has(c.market + '|' + c.code)) continue;
    const ALIAS1245={'苹果':'aapl','茅台':'600519','腾讯':'00700','比亚迪':'002594','特斯拉':'tsla','英伟达':'nvda','微软':'msft','阿里':'09988','美团':'03690','小米':'01810','宁德':'300750'};
    if (kw && !c.search.includes(kw) && !(ALIAS1245[kw] && c.code.toLowerCase()===ALIAS1245[kw])) continue;
    matched.push(c);
  }
  const total = matched.length;
  const items = matched.slice((page - 1) * size, page * size).map(c => companyView(c));
  return { total, page, size, items };
}
function findCompany(market, code) {
  const idx = loadCompanies();
  return idx.byKey.get(normMarket(market) + '|' + String(code || '').trim()) || null;
}
const HOLD_COLS = 'user_id,market,code,CAST(qty_micro AS TEXT) qty_micro,CAST(avg_price_cents AS TEXT) avg_price_cents,CAST(cost_cents AS TEXT) cost_cents,updated_at';
function companyHoldingView(uid, h) {
  const c = findCompany(h.market, h.code);
  const v = c ? companyView(c) : null;
  const price = v ? v.price_cents : 0;
  const value = mulDivBig(h.qty_micro, price, BigInt(MICRO));
  return { market: h.market, code: h.code, name: c ? c.name : '', board: c ? c.board : '',
    industry: c ? c.industry : '', region: c ? c.region : '',
    qty_micro: bigOf(h.qty_micro).toString(), qty: (Number(bigOf(h.qty_micro) / 10000n) / 100).toString(),
    avg_price_cents: bigOf(h.avg_price_cents).toString(), cost_cents: bigOf(h.cost_cents).toString(),
    price_cents: price, change_bp: v ? v.change_bp : 0,
    halted: v ? v.halted : false, listed: v ? v.listed : false,
    badge: v ? v.badge : { text: h.code.slice(0, 2), color: '#888888' },
    value_cents: value.toString(), pnl_cents: (value - bigOf(h.cost_cents)).toString() };
}
const myCompanyHoldings = uid => db.prepare(
  'SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND qty_micro>0 ORDER BY market,code')
  .all(uid).map(h => companyHoldingView(uid, h));
/* v1.18.9 审计修复：股权锁定量（质押/拍卖/转让/预受要约），FX 卖出不得绕过 */
function eqLockedQty(uid, market, code) {
  try {
    const q = sql => bigOf(db.prepare(sql).get(uid, market, code).s);
    return q(`SELECT CAST(COALESCE(SUM(qty_micro),0) AS TEXT) s FROM eq_pledges WHERE user_id=? AND market=? AND code=? AND status='active'`)
      + q(`SELECT CAST(COALESCE(SUM(qty_micro),0) AS TEXT) s FROM eq_auctions WHERE seller_id=? AND market=? AND code=? AND status='open'`)
      + q(`SELECT CAST(COALESCE(SUM(qty_micro),0) AS TEXT) s FROM eq_transfers WHERE seller_id=? AND market=? AND code=? AND status='open'`)
      + bigOf(db.prepare(`SELECT CAST(COALESCE(SUM(a.qty_micro),0) AS TEXT) s FROM eq_tender_accepts a JOIN eq_tenders t ON t.id=a.tender_id
          WHERE a.user_id=? AND t.market=? AND t.code=? AND a.status='tendered' AND t.status='open'`).get(uid, market, code).s);
  } catch { return 0n; }
}
function companyBuy(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'company_buy', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const c = findCompany(body.market, body.code);
  if (!c) throw err('公司不存在', 404);
  const v = companyView(c);
  if (!v.listed) throw err('该公司已下架，不可买入');
  if (v.halted) throw err('该公司停牌中，暂不可交易');
  const amountBig = toBig(body.amount_cents);
  if (amountBig == null || amountBig <= 0n) throw err('买入金额不合法：请输入大于 0 的金额');
  const amount = centsNum(amountBig);
  if (amount == null) throw err('买入金额超过单笔可结算上限，请拆分买入');
  checkMaxSingle(amount); // 后台单笔上限默认 0=不限
  if (!(v.price_cents > 0)) throw err('股价异常，暂不可买入');
  const feeBp = Math.max(0, Math.min(500, cfgN('company_fee_bp')));
  const feeCents = Number((amountBig * bigOf(feeBp) + 9999n) / 10000n);
  const netAmount = amount - feeCents;
  if (netAmount <= 0) throw err('买入金额太小（扣除手续费后为零）');
  const qtyMicro = mulDivBig(netAmount, MICRO, v.price_cents);
  if (qtyMicro <= 0n || qtyMicro > MAX_I64) throw err('买入金额太小或太大，请调整金额再试');
  rateCheck(uid);
  verifyPay(uid, amount, req);
  let out;
  withTxn(() => {
    if (!wallet.debit(uid, amount, 'fx_company_buy', 0, c.market + ':' + c.code,
      '买入全球公司 ' + c.name + '（虚拟）'))
      throw err(wallet.debitFailMsg(uid, amount, 'fx_company_buy'));
    /* v1.18.9：买入量超流通股时系统增发扩股（总股本同步扩大），保购买无上限且持股比例不超100% */
    try {
      const st = db.prepare('SELECT total_qty_micro FROM eq_company_state WHERE market=? AND code=?').get(c.market, c.code);
      if (st) {
        const held = bigOf(db.prepare('SELECT CAST(COALESCE(SUM(qty_micro),0) AS TEXT) s FROM fx_company_holdings WHERE market=? AND code=?').get(c.market, c.code).s);
        const need = held + qtyMicro - bigOf(st.total_qty_micro);
        if (need > 0n) db.prepare('UPDATE eq_company_state SET total_qty_micro=total_qty_micro+?,updated_at=? WHERE market=? AND code=?').run(need, now(), c.market, c.code);
      }
    } catch {}
    const old = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
      .get(uid, c.market, c.code);
    const newQty = (old ? bigOf(old.qty_micro) : 0n) + qtyMicro;
    const newCost = (old ? bigOf(old.cost_cents) : 0n) + amountBig;
    if (newQty > MAX_I64 || newCost > MAX_I64)
      throw err('持仓金额太大，请拆分买入');
    const avg = newQty > 0n ? mulDivBig(newCost, MICRO, newQty) : bigOf(v.price_cents);
    db.prepare(`INSERT INTO fx_company_holdings(user_id,market,code,qty_micro,avg_price_cents,cost_cents,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,market,code) DO UPDATE SET
      qty_micro=excluded.qty_micro,avg_price_cents=excluded.avg_price_cents,
      cost_cents=excluded.cost_cents,updated_at=excluded.updated_at`)
      .run(uid, c.market, c.code, newQty, avg, newCost, now());
    ledger(uid, 'company_buy', c.market, c.code, qtyMicro, 0, -amount, c.market + ':' + c.code,
      '买入 ' + c.name + ' @¥' + (v.price_cents / 100).toFixed(2) + ' 手续费¥' + (feeCents / 100).toFixed(2) + '（虚拟模拟）');
    audit('user:' + uid, 'company_buy', 'company', 0,
      { market: c.market, code: c.code, amount_cents: amount, fee_cents: feeCents, qty_micro: qtyMicro, price_cents: v.price_cents });
    const h = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
      .get(uid, c.market, c.code);
    out = { company: v, holding: companyHoldingView(uid, h), qty_micro: qtyMicro.toString(),
      amount_cents: amount, fee_cents: feeCents, fee_bp: feeBp, net_amount_cents: netAmount,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'company_buy', idem, out, body);
  });
  return out;
}
function companySell(uid, body) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  const hit = idemGet(uid, 'company_sell', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled();
  const c = findCompany(body.market, body.code);
  if (!c) throw err('公司不存在', 404);
  const v = companyView(c);
  if (v.halted) throw err('该公司停牌中，暂不可交易');
  // 下架后持仓保留可卖（同 arena 口径）
  const h0 = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
    .get(uid, c.market, c.code);
  if (!h0 || bigOf(h0.qty_micro) <= 0n) throw err('无该公司持仓');
  const qtyMicro = body.all ? bigOf(h0.qty_micro) : parseMicro(body.qty_micro, '卖出');
  if (qtyMicro > bigOf(h0.qty_micro)) throw err('卖出数量超过持仓');
  const locked0 = eqLockedQty(uid, c.market, c.code);
  if (qtyMicro > bigOf(h0.qty_micro) - locked0) throw err('该股份已质押/拍卖/转让/预受要约锁定，可卖数量不足');
  const grossBig = mulDivBig(qtyMicro, v.price_cents, BigInt(MICRO));
  const grossProceeds = centsNum(grossBig);
  if (grossProceeds == null) throw err('卖出金额超过单笔可结算上限，请拆分卖出');
  const feeBp = Math.max(0, Math.min(500, cfgN('company_fee_bp')));
  const feeCents = Number((grossBig * bigOf(feeBp) + 9999n) / 10000n);
  const proceeds = Math.max(0, grossProceeds - feeCents);
  rateCheck(uid);
  let out;
  withTxn(() => {
    const h = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
      .get(uid, c.market, c.code);
    if (!h || bigOf(h.qty_micro) < qtyMicro) throw err('卖出数量超过持仓');
    if (qtyMicro > bigOf(h.qty_micro) - eqLockedQty(uid, c.market, c.code)) throw err('该股份已锁定，可卖数量不足');
    const costOut = qtyMicro === bigOf(h.qty_micro) ? bigOf(h.cost_cents) : mulDivBig(h.cost_cents, qtyMicro, h.qty_micro);
    const newQty = bigOf(h.qty_micro) - qtyMicro, newCost = bigOf(h.cost_cents) - costOut;
    db.prepare(`UPDATE fx_company_holdings SET qty_micro=?,cost_cents=?,
      avg_price_cents=?,updated_at=? WHERE user_id=? AND market=? AND code=?`)
      .run(newQty, newCost, newQty > 0n ? mulDivBig(newCost, MICRO, newQty) : 0n, now(), uid, c.market, c.code);
    if (proceeds > 0) wallet.credit(uid, proceeds, 'fx_company_sell', 0, c.market + ':' + c.code,
      '卖出全球公司 ' + c.name + '（虚拟）');
    ledger(uid, 'company_sell', c.market, c.code, qtyMicro, 0, proceeds, c.market + ':' + c.code,
      '卖出 ' + c.name + ' @¥' + (v.price_cents / 100).toFixed(2) + ' 手续费¥' + (feeCents / 100).toFixed(2) + '（虚拟模拟）');
    audit('user:' + uid, 'company_sell', 'company', 0,
      { market: c.market, code: c.code, qty_micro: qtyMicro, proceeds_cents: proceeds, gross_cents: grossProceeds, fee_cents: feeCents, price_cents: v.price_cents });
    const nh = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
      .get(uid, c.market, c.code);
    out = { company: v, holding: companyHoldingView(uid, nh), qty_micro: qtyMicro.toString(),
      proceeds_cents: proceeds, gross_cents: grossProceeds, fee_cents: feeCents, fee_bp: feeBp,
      pnl_cents: (bigOf(proceeds) - costOut).toString(),
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'company_sell', idem, out, body);
  });
  return out;
}

/* ---------- 事件冲击 / 随机上新（懒触发，后台开关） ---------- */
const RANDOM_CURRENCIES = [
  ['NZD', '新西兰元', 'NZ$', '#33691E', 4250000, 220], ['SEK', '瑞典克朗', 'kr', '#F9A825', 680000, 180],
  ['NOK', '挪威克朗', 'kr', '#283593', 660000, 200], ['DKK', '丹麦克朗', 'kr', '#C62828', 1045000, 160],
  ['PLN', '波兰兹罗提', 'zł', '#AD1457', 1820000, 320], ['INR', '印度卢比', '₹', '#EF6C00', 86000, 420],
  ['IDR', '印尼盾', 'Rp', '#00695C', 450, 380], ['VND', '越南盾', '₫', '#B71C1C', 285, 300],
  ['PHP', '菲律宾比索', '₱', '#1565C0', 123000, 350], ['ZAR', '南非兰特', 'R', '#2E7D32', 395000, 450],
  ['MXN', '墨西哥比索', 'Mex$', '#33691E', 355000, 600], ['BRL', '巴西雷亚尔', 'R$', '#F9A825', 1420000, 800],
  ['TRY', '土耳其里拉', '₺', '#C62828', 210000, 2500], ['AED', '阿联酋迪拉姆', 'د.إ', '#00695C', 1960000, 200],
  ['SAR', '沙特里亚尔', '﷼', '#1B5E20', 1920000, 200], ['RUB', '俄罗斯卢布', '₽', '#37474F', 79000, 900],
];
function applyShock(code, shockBp, actor, opts) {
  const cur = getCurrency(code);
  if (!cur || code === 'CNY' || !shockBp) return cur;
  // 事件冲击封顶（后台直接改价/冲击走 /rate 不封顶，事件走 createEvent 传 clamp）
  if (opts && opts.clamp) {
    const cap = Math.max(0, cfgN('event_shock_max_bp'));
    if (cap > 0) shockBp = Math.max(-cap, Math.min(cap, shockBp));
  }
  const exact = (cur.rate_micro + (cur.rate_carry || 0)) * (1 + shockBp / 10000);
  const rateMicro = Math.max(1, Math.floor(exact));
  // 冲击后波动增幅：|冲击|/2 封顶 500bp，随 vol_boost_decay_sec 线性衰减
  const boost = cfgN('vol_regime_enabled') ? Math.min(500, Math.round(Math.abs(shockBp) / 2)) : 0;
  db.prepare(`UPDATE fx_currencies SET rate_micro=?,rate_carry=?,vol_boost_bp=?,vol_boost_until=?,updated_at=? WHERE code=?`)
    .run(rateMicro, exact - rateMicro, boost, boost ? now() + Math.max(60, cfgN('vol_boost_decay_sec')) * 1000 : 0, now(), code);
  const settled = settlePairs(pairsOfCurrency(code), actor || 'system');
  audit(actor || 'system', 'rate_shock', 'currency', 0, { code, shock_bp: shockBp, rate_micro: rateMicro, vol_boost_bp: boost, settled });
  return getCurrency(code, { noTick: true });
}
function createEvent(title, code, shockBp, actor, bodyText, kind) {
  const cap = Math.max(0, cfgN('event_shock_max_bp'));
  if (cap > 0 && shockBp) shockBp = Math.max(-cap, Math.min(cap, shockBp));
  const boost = shockBp && cfgN('vol_regime_enabled') ? Math.min(500, Math.round(Math.abs(shockBp) / 2)) : 0;
  const info = db.prepare('INSERT INTO fx_events(code,title,body,shock_bp,created_at,kind,severity,vol_boost_bp) VALUES(?,?,?,?,?,?,?,?)')
    .run(code || '', String(title || '').slice(0, 120),
      bodyText ? String(bodyText).slice(0, 500) : NOTICE, shockBp || 0, now(),
      kind || (actor === 'system' ? 'auto' : 'admin'), shockSeverity(shockBp), boost);
  let currency = null;
  if (code && shockBp) currency = currencyView(applyShock(code, shockBp, actor, { clamp: true }));
  audit(actor || 'system', 'event', 'event', Number(info.lastInsertRowid),
    { title, code, shock_bp: shockBp });
  return { event: db.prepare('SELECT * FROM fx_events WHERE id=?').get(Number(info.lastInsertRowid)), currency };
}
function randomListing(actor) {
  const roll = Math.random();
  const pool = RANDOM_CURRENCIES.filter(r => !curRow(r[0]));
  if (roll < 0.5 && pool.length) {
    const r = pool[Math.floor(Math.random() * pool.length)];
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM fx_currencies').get().s;
    db.prepare(`INSERT INTO fx_currencies(code,name,symbol,color,rate_micro,open_rate_micro,open_day,
      spread_bp,cash_spread_bp,vol_bp,listed,demand_rate_bp,term_rates,sort,last_tick_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,70,1,?,?,?,?,?,?)`)
      .run(r[0], r[1], r[2], r[3], r[4], r[4], dayStr(now()), 60, 150, r[5],
        JSON.stringify(defaultTermRates(r[5])), sort, now(), now(), now());
    createEvent('新币种上新：' + r[1] + '（' + r[0] + '）已开放兑换（虚拟模拟）', '', 0, actor);
    audit(actor || 'system', 'random_listing', 'currency', 0, { code: r[0] });
    return { type: 'currency', currency: currencyView(getCurrency(r[0])) };
  }
  if (roll < 0.8) {
    const curs = db.prepare("SELECT code FROM fx_currencies WHERE listed=1 AND code<>'CNY'").all().map(r => r.code);
    for (let i = 0; i < 20; i++) {
      const b = curs[Math.floor(Math.random() * curs.length)];
      const q = curs[Math.floor(Math.random() * curs.length)];
      if (b === q || pairRow(b + '/' + q)) continue;
      db.prepare(`INSERT INTO fx_pairs(pair,base,quote,lev_max,enabled,open_day,created_at,updated_at)
        VALUES(?,?,?,5,1,?,?,?)`).run(b + '/' + q, b, q, dayStr(now()), now(), now());
      createEvent('新货币对上新：' + b + '/' + q + ' 已开放保证金交易（虚拟模拟）', '', 0, actor);
      audit(actor || 'system', 'random_listing', 'pair', 0, { pair: b + '/' + q });
      return { type: 'pair', pair: pairView(pairRow(b + '/' + q)) };
    }
  }
  const curs = db.prepare("SELECT code,name FROM fx_currencies WHERE listed=1 AND code<>'CNY'").all();
  const c = curs[Math.floor(Math.random() * curs.length)];
  const shock = (Math.random() < 0.5 ? -1 : 1) * (50 + Math.floor(Math.random() * 250));
  const r = createEvent(c.name + (shock > 0 ? '走强' : '走弱') + '（虚拟事件）', c.code, shock, actor);
  audit(actor || 'system', 'random_listing', 'event', r.event.id, { code: c.code, shock_bp: shock });
  return { type: 'event', ...r };
}
/* 懒推进全局：自动事件/随机上新（间隔节流，访问 state 时触发） */
function lazyGlobal() {
  const t = now();
  try {
    if (cfgN('events_enabled')) {
      const last = Number(cfgRaw('last_event_at')) || 0;
      if (t - last >= cfgN('event_interval_sec') * 1000) {
        setCfg('last_event_at', t);
        if (last > 0) { // 首次只记时不生成，避免冷启动刷事件
          const curs = db.prepare("SELECT code,name,vol_bp FROM fx_currencies WHERE listed=1 AND code<>'CNY'").all();
          const c = curs[Math.floor(Math.random() * curs.length)];
          if (c) {
            // 冲击幅度随币种波动分级缩放：平稳币小冲击、极端币大冲击，再乘后台 scale
            const tierScale = { calm: 0.5, normal: 1, volatile: 1.8, extreme: 3 }[volTierOf(c.vol_bp)];
            const shock = Math.round((Math.random() < 0.5 ? -1 : 1) * (30 + Math.floor(Math.random() * 170))
              * tierScale * cfgN('event_shock_scale_bp') / 10000);
            createEvent(c.name + (shock > 0 ? '受利好走强' : '受利空走弱') + '（虚拟事件）',
              c.code, shock, 'system');
          }
        }
      }
    }
    if (cfgN('random_listing_enabled')) {
      const last = Number(cfgRaw('last_random_at')) || 0;
      if (t - last >= cfgN('random_interval_sec') * 1000) {
        setCfg('last_random_at', t);
        if (last > 0) randomListing('system');
      }
    }
  } catch (e) { console.error('fx lazyGlobal', e.message); }
}

/* ---------- 用户 state 聚合 ---------- */
function userState(uid) {
  lazyGlobal();
  advanceRaces();
  const depSettled = settleUserDeposits(uid);
  const tradeSettled = settleUserTrading(uid);
  const walletCents = (() => { try { const r = db.prepare('SELECT CAST(balance_cents AS TEXT) b FROM wallets WHERE user_id=?').get(uid); return r ? r.b : '0'; } catch { return String(wallet.walletOf(uid).balance_cents); } })();
  const balances = balancesView(uid);
  const deposits = db.prepare('SELECT ' + DEP_COLS + " FROM fx_deposits WHERE user_id=? AND status='active' ORDER BY id DESC")
    .all(uid).map(depositView);
  const positions = db.prepare("SELECT * FROM fx_positions WHERE user_id=? AND status='open' ORDER BY id DESC")
    .all(uid).map(positionView);
  const orders = db.prepare("SELECT * FROM fx_orders WHERE user_id=? AND status='pending' ORDER BY id DESC")
    .all(uid).map(orderView);
  const races = db.prepare('SELECT * FROM fx_races ORDER BY id DESC LIMIT 20').all()
    .map(r => raceView(r, uid));
  const holdings = myCompanyHoldings(uid);
  const fxValue = balances.reduce((s, b) => s + bigOf(b.value_cents), 0n) +
    deposits.reduce((s, d) => s + bigOf(d.value_cents), 0n);
  const marginEquity = positions.reduce((s, p) => s + bigOf(p.equity_cents), 0n) +
    orders.reduce((s, o) => s + bigOf(o.margin_cents), 0n);
  const companyValue = holdings.reduce((s, h) => s + bigOf(h.value_cents), 0n);
  return {
    notice: NOTICE, virtual: true, config: publicCfg(),
    currencies: allCurrencies(true), pairs: allPairs(true),
    wallet_cents: bigText1295(walletCents), balances, deposits, positions, orders, races,
    company_holdings: holdings,
    assets: {
      total_cents: (bigOf(walletCents) + fxValue + marginEquity + companyValue).toString(),
      wallet_cents: bigText1295(walletCents), fx_value_cents: fxValue.toString(),
      margin_equity_cents: marginEquity.toString(), company_value_cents: companyValue.toString(),
    },
    margin_gate: marginGate(uid), companies: companiesStats(), volatility: volatilitySummary(),
    arbitrage: arbitrageHints(),
    events: db.prepare('SELECT * FROM fx_events ORDER BY id DESC LIMIT 20').all(),
    settled: { deposits: depSettled, trading: tradeSettled },
  };
}

/* v1.23.43 保证金门槛：交易/全球货币统一保证金账户=t118_acc 现金；未充值不能用新开功能，
   卖出/平仓/赎回/撤单等退出类放行防存量资产锁死。 */
function marginGate(uid) {
  try { db.exec("CREATE TABLE IF NOT EXISTS t118_acc(user_id INTEGER PRIMARY KEY, cash_cents INTEGER DEFAULT 0, frozen_cents INTEGER DEFAULT 0, opened_at INTEGER)"); } catch {}
  const r = db.prepare('SELECT CAST(cash_cents AS TEXT) c FROM t118_acc WHERE user_id=?').get(uid);
  const bal = r ? parseBig1295(r.c) : 0n;
  return { balance_cents: bal.toString(), unlocked: bal > 0n,
    note: bal > 0n ? '保证金已充值，功能已解锁' : '请先充值保证金，充值后解锁全球货币与上市公司全部功能' };
}
function requireMargin(uid) {
  const g = marginGate(uid);
  if (!g.unlocked) throw err('请先充值保证金：充值到账后自动解锁全球货币、上市公司、存款等全部功能', 403);
  return g;
}
/* ---------- 用户接口 ---------- */
const router = express.Router(); router.use(auth);
const ok = (res, d) => res.json(fxOkBody(d));
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
  pay_code: e.pay_code || undefined });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || req.query.page_size || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);

router.get('/state', wrap(req => userState(req.userId)));
router.get('/companies', wrap(req => companiesQuery(req.query)));
router.get('/company', wrap(req => {
  const c = findCompany(req.query.market, req.query.code);
  if (!c) throw err('公司不存在', 404);
  const h = db.prepare('SELECT ' + HOLD_COLS + ' FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?')
    .get(req.userId, c.market, c.code);
  const holding = h && bigOf(h.qty_micro) > 0n ? companyHoldingView(req.userId, h) : null;
  return { ...companyView(c), holding, holdings: holding ? [holding] : [] };
}));
router.get('/company/holdings', wrap(req => {
  const items = myCompanyHoldings(req.userId);
  return { items, total: items.length,
    value_cents: items.reduce((s, h) => s + bigOf(h.value_cents), 0n).toString(),
    pnl_cents: items.reduce((s, h) => s + bigOf(h.pnl_cents), 0n).toString() };
}));
router.post('/company/buy', wrap(req => { requireMargin(req.userId); return companyBuy(req.userId, req.body || {}, req); }));
router.post('/company/sell', wrap(req => companySell(req.userId, req.body || {})));
router.post('/exchange', wrap(req => { requireMargin(req.userId); return exchange(req.userId, req.body || {}, req); }));
router.post('/margin/open', wrap(req => { requireMargin(req.userId); return marginOpen(req.userId, req.body || {}, req); }));
router.post('/margin/close', idemMiddleware(req => 'fx:margin-close:' + ((req.body || {}).id || (req.body || {}).position_id || '')), wrap(req => marginClose(req.userId, req.body || {})));
router.post('/order', wrap(req => { requireMargin(req.userId); return orderCreate(req.userId, req.body || {}, req); }));
router.post('/order/cancel', idemMiddleware(req => 'fx:order-cancel:' + ((req.body || {}).id || (req.body || {}).order_id || '')), wrap(req => orderCancel(req.userId, req.body || {})));
router.post('/deposit', wrap(req => { requireMargin(req.userId); return depositCreate(req.userId, req.body || {}, req); }));
router.post('/deposit/redeem', idemMiddleware(req => 'fx:deposit-redeem:' + ((req.body || {}).id || (req.body || {}).deposit_id || '')), wrap(req => depositRedeem(req.userId, req.body || {}, req)));
router.get('/races', wrap(req => {
  advanceRaces();
  const items = db.prepare('SELECT * FROM fx_races ORDER BY id DESC LIMIT 50').all()
    .map(r => raceView(r, req.userId));
  return { items, total: items.length };
}));
router.post('/race/join', wrap(req => { requireMargin(req.userId); return raceJoin(req.userId, req.body || {}, req); }));
router.post('/race/trade', wrap(req => raceTrade(req.userId, req.body || {})));
router.get('/ledger', wrap(req => {
  settleUserDeposits(req.userId); settleUserTrading(req.userId); advanceRaces();
  const type = String(req.query.type || '');
  const limit = limitQ(req), page = pageQ(req);
  const where = type ? 'user_id=? AND type=?' : 'user_id=?';
  const args = type ? [req.userId, type] : [req.userId];
  const total = db.prepare(`SELECT COUNT(*) c FROM fx_ledger WHERE ${where}`).get(...args).c;
  const items = db.prepare(`SELECT id,user_id,type,from_code,to_code,CAST(amount_micro AS TEXT) amount_micro,CAST(out_micro AS TEXT) out_micro,CAST(amount_cents AS TEXT) amount_cents,ref,note,created_at FROM fx_ledger WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));

/* ---------- 后台接口（adminAuth + wallet/stock 权限，站长恒放行；全部审计） ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => (hasPerm(req.admin, 'wallet') || hasPerm(req.admin, 'stock'))
  ? next() : res.status(403).json({ code: 403, msg: '无钱包/外汇管理权限' }));
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'fx1187', (out && out.id) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'fx1187_' + action, 'fx1187', 0,
        { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};
/* rate 入参：小数汇率（如 7.2）；>1000 视为 rate_micro 整数微；或直接传 rate_micro */
function parseRateMicro(body, old) {
  if (body.rate_micro != null) {
    const n = Math.floor(Number(body.rate_micro));
    if (!Number.isSafeInteger(n) || n <= 0) throw err('rate_micro 不合法');
    return n;
  }
  if (body.rate != null) {
    const n = Number(body.rate);
    if (!Number.isFinite(n) || n <= 0) throw err('rate 不合法');
    return n > 1000 ? Math.floor(n) : Math.max(1, Math.round(n * MICRO));
  }
  return old ? old.rate_micro : null;
}
admin.get('/state', awrap('state', () => {
  advanceRaces();
  const totals = {
    currencies: db.prepare('SELECT COUNT(*) c FROM fx_currencies').get().c,
    pairs: db.prepare('SELECT COUNT(*) c FROM fx_pairs').get().c,
    balances_users: db.prepare('SELECT COUNT(DISTINCT user_id) c FROM fx_balances WHERE amount_micro>0').get().c,
    positions_open: db.prepare("SELECT COUNT(*) c FROM fx_positions WHERE status='open'").get().c,
    positions_liquidated: db.prepare("SELECT COUNT(*) c FROM fx_positions WHERE status='liquidated'").get().c,
    orders_pending: db.prepare("SELECT COUNT(*) c FROM fx_orders WHERE status='pending'").get().c,
    deposits_active: db.prepare("SELECT COUNT(*) c FROM fx_deposits WHERE status='active'").get().c,
    company_holdings: db.prepare('SELECT COUNT(*) c FROM fx_company_holdings WHERE qty_micro>0').get().c,
    overrides: db.prepare('SELECT COUNT(*) c FROM fx_company_override').get().c,
  };
  return {
    notice: NOTICE, virtual: true, config: publicCfg(), totals,
    currencies: allCurrencies(false), pairs: allPairs(false),
    companies: companiesStats(), volatility: volatilitySummary(), vol_tiers: VOL_TIERS,
    overrides: db.prepare('SELECT * FROM fx_company_override ORDER BY updated_at DESC LIMIT 100').all(),
    races: db.prepare('SELECT * FROM fx_races ORDER BY id DESC LIMIT 20').all().map(r => raceView(r)),
    events: db.prepare('SELECT * FROM fx_events ORDER BY id DESC LIMIT 20').all(),
    arbitrage: arbitrageHints(),
    recent_ledger: db.prepare('SELECT * FROM fx_ledger ORDER BY id DESC LIMIT 20').all(),
  };
}));
admin.post('/currency', awrap('currency', req => {
  const b = req.body || {};
  const code = String(b.code || '').toUpperCase();
  if (!/^[A-Z0-9]{3,6}$/.test(code)) throw err('币种代码须为 3-6 位大写字母/数字');
  const old = curRow(code);
  const rateMicro = parseRateMicro(b, old);
  if (!rateMicro) throw err('新建币种须提供 rate');
  const demandBp = clampInt(b.demand_rate_bp != null ? b.demand_rate_bp : old && old.demand_rate_bp, 0, 50000, 100);
  const row = {
    name: String(b.name || (old && old.name) || code).slice(0, 30),
    symbol: String(b.symbol != null ? b.symbol : (old ? old.symbol : code)).slice(0, 8),
    color: String(b.color || (old && old.color) || '#888888').slice(0, 16),
    rate_micro: code === 'CNY' ? MICRO : rateMicro,
    spread_bp: clampInt(b.spread_bp != null ? b.spread_bp : old && old.spread_bp, 0, 5000, 30),
    cash_spread_bp: clampInt(b.cash_spread_bp != null ? b.cash_spread_bp : old && old.cash_spread_bp, 0, 5000, 80),
    vol_bp: b.vol_tier && VOL_TIERS[String(b.vol_tier)]
      ? VOL_TIERS[String(b.vol_tier)].vol_bp
      : clampInt(b.vol_bp != null ? b.vol_bp : old && old.vol_bp, 0, 5000, 60),
    listed: b.listed != null ? (b.listed ? 1 : 0) : (old ? old.listed : 1),
    demand_rate_bp: demandBp,
    term_rates: JSON.stringify(b.term_rates && typeof b.term_rates === 'object'
      ? Object.fromEntries(TERM_DAYS.map(d => [String(d),
          clampInt(b.term_rates[String(d)], 0, 50000, defaultTermRates(demandBp)[String(d)])]))
      : (old ? J(old.term_rates, defaultTermRates(demandBp)) : defaultTermRates(demandBp))),
  };
  if (old) {
    db.prepare(`UPDATE fx_currencies SET name=?,symbol=?,color=?,rate_micro=?,rate_carry=0,spread_bp=?,
      cash_spread_bp=?,vol_bp=?,listed=?,demand_rate_bp=?,term_rates=?,updated_at=? WHERE code=?`)
      .run(row.name, row.symbol, row.color, row.rate_micro, row.spread_bp, row.cash_spread_bp,
        row.vol_bp, row.listed, row.demand_rate_bp, row.term_rates, now(), code);
  } else {
    const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM fx_currencies').get().s;
    db.prepare(`INSERT INTO fx_currencies(code,name,symbol,color,rate_micro,open_rate_micro,open_day,
      spread_bp,cash_spread_bp,vol_bp,listed,demand_rate_bp,term_rates,sort,last_tick_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(code, row.name, row.symbol, row.color, row.rate_micro, row.rate_micro, dayStr(now()),
        row.spread_bp, row.cash_spread_bp, row.vol_bp, row.listed, row.demand_rate_bp,
        row.term_rates, sort, now(), now(), now());
  }
  // 波动干预字段（可选）：冻结游走/锚定目标/备注
  if (b.tick_frozen != null || b.peg_rate != null || b.peg_rate_micro != null
      || b.peg_strength_bp != null || b.intervention_note != null || b.vol_tier != null) {
    const cur = curRow(code);
    const pegMicro = b.peg_rate_micro != null ? clampInt(b.peg_rate_micro, 0, 100000000000, 0)
      : b.peg_rate != null ? Math.max(0, Math.round(Number(b.peg_rate) * MICRO)) : (cur.peg_rate_micro || 0);
    db.prepare(`UPDATE fx_currencies SET vol_tier=?,tick_frozen=?,peg_rate_micro=?,peg_strength_bp=?,
      intervention_note=?,updated_at=? WHERE code=?`).run(
      volTierOf(row.vol_bp),
      b.tick_frozen != null ? (b.tick_frozen ? 1 : 0) : (cur.tick_frozen || 0),
      code === 'CNY' ? 0 : pegMicro,
      clampInt(b.peg_strength_bp != null ? b.peg_strength_bp : cur.peg_strength_bp, 0, 10000, 0),
      String(b.intervention_note != null ? b.intervention_note : (cur.intervention_note || '')).slice(0, 120),
      now(), code);
  }
  const settled = settlePairs(pairsOfCurrency(code), 'admin:' + req.admin.id);
  return { currency: currencyView(getCurrency(code, { noTick: true })), settled };
}));
/* 波动率分级设置：tier 预设或自定义 vol_bp；可批量 codes */
admin.post('/volatility', awrap('volatility', req => {
  const b = req.body || {};
  const codes = (Array.isArray(b.codes) ? b.codes : [b.code]).map(c => String(c || '').toUpperCase()).filter(Boolean);
  if (!codes.length) throw err('请提供 code 或 codes');
  let volBp = null;
  if (b.tier || b.vol_tier) {
    const tier = String(b.tier || b.vol_tier);
    if (!VOL_TIERS[tier]) throw err('tier 须为 calm/normal/volatile/extreme');
    volBp = VOL_TIERS[tier].vol_bp;
  } else if (b.vol_bp != null) volBp = clampInt(b.vol_bp, 0, 5000, 60);
  else throw err('请提供 tier 或 vol_bp');
  const out = [];
  for (const code of codes) {
    if (code === 'CNY') throw err('人民币为基准币，无波动率');
    if (!curRow(code)) throw err('币种不存在：' + code, 404);
    db.prepare('UPDATE fx_currencies SET vol_bp=?,vol_tier=?,updated_at=? WHERE code=?')
      .run(volBp, volTierOf(volBp), now(), code);
    out.push(currencyView(getCurrency(code, { noTick: true })));
  }
  return { currencies: out, volatility: volatilitySummary() };
}));
/* 后台干预：freeze/unfreeze 冻结游走、peg/clear_peg 锚定、shock 冲击、clear_boost 清冲击增幅 */
admin.post('/intervention', awrap('intervention', req => {
  const b = req.body || {};
  const code = String(b.code || '').toUpperCase();
  const old = curRow(code);
  if (!old) throw err('币种不存在：' + code, 404);
  if (code === 'CNY') throw err('人民币为基准币，不可干预');
  const action = String(b.action || '');
  const note = String(b.note || '').slice(0, 120);
  let settled = { liquidated: 0, closed: 0, filled: 0 };
  if (action === 'freeze' || action === 'unfreeze') {
    db.prepare('UPDATE fx_currencies SET tick_frozen=?,intervention_note=?,last_tick_at=?,updated_at=? WHERE code=?')
      .run(action === 'freeze' ? 1 : 0, note, now(), now(), code);
  } else if (action === 'peg') {
    const pegMicro = b.peg_rate_micro != null ? clampInt(b.peg_rate_micro, 1, 100000000000, 0)
      : Math.round(Number(b.peg_rate) * MICRO);
    if (!pegMicro || pegMicro <= 0) throw err('请提供 peg_rate（锚定汇率）');
    db.prepare('UPDATE fx_currencies SET peg_rate_micro=?,peg_strength_bp=?,intervention_note=?,updated_at=? WHERE code=?')
      .run(pegMicro, clampInt(b.peg_strength_bp != null ? b.peg_strength_bp : 2000, 0, 10000, 2000), note, now(), code);
  } else if (action === 'clear_peg') {
    db.prepare('UPDATE fx_currencies SET peg_rate_micro=0,peg_strength_bp=0,intervention_note=?,updated_at=? WHERE code=?')
      .run(note, now(), code);
  } else if (action === 'shock') {
    const shock = clampInt(b.shock_bp, -9000, 90000, 0);
    if (!shock) throw err('请提供 shock_bp');
    applyShock(code, shock, 'admin:' + req.admin.id);
    settled = settlePairs(pairsOfCurrency(code), 'admin:' + req.admin.id);
  } else if (action === 'clear_boost') {
    db.prepare('UPDATE fx_currencies SET vol_boost_bp=0,vol_boost_until=0,updated_at=? WHERE code=?').run(now(), code);
  } else throw err('action 须为 freeze/unfreeze/peg/clear_peg/shock/clear_boost');
  return { currency: currencyView(getCurrency(code, { noTick: true })), settled, volatility: volatilitySummary() };
}));
admin.post('/rate', awrap('rate', req => {
  const b = req.body || {};
  const code = String(b.code || '').toUpperCase();
  const old = curRow(code);
  if (!old) throw err('币种不存在：' + code, 404);
  if (code === 'CNY') throw err('人民币为基准币，汇率恒为 1');
  let settled = { liquidated: 0, closed: 0, filled: 0 };
  if (b.shock_bp != null && Number(b.shock_bp) !== 0) {
    applyShock(code, clampInt(b.shock_bp, -9000, 90000, 0), 'admin:' + req.admin.id);
  } else {
    const rateMicro = parseRateMicro(b, null);
    if (!rateMicro) throw err('请提供 rate 或 shock_bp');
    db.prepare('UPDATE fx_currencies SET rate_micro=?,rate_carry=0,updated_at=? WHERE code=?')
      .run(rateMicro, now(), code);
    settled = settlePairs(pairsOfCurrency(code), 'admin:' + req.admin.id);
  }
  return { currency: currencyView(getCurrency(code, { noTick: true })), settled };
}));
admin.post('/event', awrap('event', req => {
  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) throw err('事件标题不能为空');
  const code = String(b.code || '').toUpperCase();
  if (code && !curRow(code)) throw err('币种不存在：' + code, 404);
  return createEvent(title, code, clampInt(b.shock_bp, -9000, 90000, 0), 'admin:' + req.admin.id, b.body);
}));
admin.post('/pair', awrap('pair', req => {
  const b = req.body || {};
  const pair = normPair(b.pair);
  const m = pair.match(/^([A-Z0-9]{3,6})\/([A-Z0-9]{3,6})$/);
  if (!m || m[1] === m[2]) throw err('货币对格式须为 BASE/QUOTE');
  if (!curRow(m[1]) || !curRow(m[2])) throw err('货币对币种不存在');
  const old = pairRow(pair);
  const levMax = clampInt(b.lev_max != null ? b.lev_max : old && old.lev_max, 1, 5, 5);
  const enabledRaw = b.enabled != null ? b.enabled : b.listed; // 后台开关字段 listed 与 enabled 同义
  const enabled = enabledRaw != null ? (enabledRaw ? 1 : 0) : (old ? old.enabled : 1);
  if (old) db.prepare('UPDATE fx_pairs SET lev_max=?,enabled=?,updated_at=? WHERE pair=?')
    .run(levMax, enabled, now(), pair);
  else db.prepare(`INSERT INTO fx_pairs(pair,base,quote,lev_max,enabled,open_day,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(pair, m[1], m[2], levMax, enabled, dayStr(now()), now(), now());
  return { pair: pairView(pairRow(pair)) };
}));
admin.post('/race', awrap('race', req => {
  const b = req.body || {};
  const minutes = Math.floor(Number(b.minutes != null ? b.minutes : b.duration_min));
  if (![3, 5, 10].includes(minutes)) throw err('竞速时长只支持 3/5/10 分钟');
  const entry = Math.floor(Number(b.entry_cents != null ? b.entry_cents : b.entry_fee_cents));
  if (!Number.isSafeInteger(entry) || entry <= 0) throw err('报名费不合法（须为正整数分）');
  const pair = normPair(b.pair || 'USD/CNY');
  if (!pairRow(pair)) throw err('货币对不存在：' + pair, 404);
  const joinSec = clampInt(b.join_sec != null ? b.join_sec : cfgN('join_sec_default'), 0, 86400, 60);
  const starts = now() + joinSec * 1000;
  const info = db.prepare(`INSERT INTO fx_races(minutes,entry_cents,pair,status,starts_at,ends_at,
    created_by,created_at) VALUES(?,?,?, 'open',?,?,?,?)`)
    .run(minutes, entry, pair, starts, starts + minutes * 60000, 'admin:' + req.admin.id, now());
  const race = db.prepare('SELECT * FROM fx_races WHERE id=?').get(Number(info.lastInsertRowid));
  if (joinSec === 0) advanceRaces('admin:' + req.admin.id);
  return { race: raceView(db.prepare('SELECT * FROM fx_races WHERE id=?').get(race.id)) };
}));
admin.post('/race/action', awrap('race_action', req => {
  const b = req.body || {};
  const race = db.prepare('SELECT * FROM fx_races WHERE id=?').get(Number(b.race_id || b.id));
  if (!race) throw err('竞速场次不存在', 404);
  const action = String(b.action || '');
  if (action === 'start') {
    if (race.status !== 'open') throw err('该竞速不在报名期');
    const t = now();
    db.prepare("UPDATE fx_races SET status='running',starts_at=?,ends_at=? WHERE id=? AND status='open'")
      .run(t, t + race.minutes * 60000, race.id);
    return { race: raceView(db.prepare('SELECT * FROM fx_races WHERE id=?').get(race.id)) };
  }
  if (action === 'settle') {
    if (race.status === 'settled' || race.status === 'cancelled') throw err('该竞速已结算/取消');
    return { race: settleRace(race, 'admin:' + req.admin.id) };
  }
  if (action === 'cancel') return { race: cancelRace(race, 'admin:' + req.admin.id) };
  throw err('action 须为 start/settle/cancel');
}));
admin.post('/company/override', awrap('company_override', req => {
  const b = req.body || {};
  const c = findCompany(b.market, b.code);
  if (!c) throw err('公司不存在', 404);
  const old = overrideRow(c.market, c.code) || { price_cents: 0, halted: 0, listed: 1 };
  const price = b.price_cents != null ? clampInt(b.price_cents, 0, 100000000, 0) : old.price_cents;
  const haltedRaw = b.halted != null ? b.halted : b.suspended;
  const halted = haltedRaw != null ? (haltedRaw ? 1 : 0) : old.halted;
  const listed = b.listed != null ? (b.listed ? 1 : 0) : old.listed;
  db.prepare(`INSERT INTO fx_company_override(market,code,price_cents,halted,listed,updated_by,updated_at)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(market,code) DO UPDATE SET price_cents=excluded.price_cents,
    halted=excluded.halted,listed=excluded.listed,updated_by=excluded.updated_by,
    updated_at=excluded.updated_at`)
    .run(c.market, c.code, price, halted, listed, 'admin:' + req.admin.id, now());
  return { company: companyView(c), override: overrideRow(c.market, c.code) };
}));
admin.post('/random', awrap('random', req => randomListing('admin:' + req.admin.id)));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  const applied = {};
  const CFG_RANGES = { company_fee_bp: [0, 500], vol_multiplier_bp: [0, 50000], vol_spread_link_bp: [0, 10000],
    vol_boost_decay_sec: [60, 86400], event_shock_max_bp: [0, 90000], event_shock_scale_bp: [0, 50000] };
  const applyOne = (k, v) => {
    if (!(k in CFG_DEFAULTS)) throw err('未知配置项：' + k);
    const range = CFG_RANGES[k] || [0, 1e13];
    const val = CFG_BOOL.includes(k) ? (v ? 1 : 0) : clampInt(v, range[0], range[1], CFG_DEFAULTS[k]);
    setCfg(k, val); applied[k] = cfgN(k);
  };
  if (b.key != null) applyOne(String(b.key), b.value);
  else {
    for (const k of Object.keys(b)) if (!(k in CFG_DEFAULTS)) throw err('未知配置项：' + k);
    for (const k of Object.keys(CFG_DEFAULTS)) if (b[k] != null) applyOne(k, b[k]);
  }
  return { applied, config: publicCfg() };
}));
admin.get('/audit', awrap('audit', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM fx_audit').get().c;
  const items = db.prepare('SELECT * FROM fx_audit ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(r => ({ ...r, detail: J(r.detail, {}) }));
  return { items, total, page, limit, immutable: true,
    note: '审计不可修改、不可删除（数据库触发器拦截）' };
}));

/* 全站巡检入口（供 server 定时调用，非必需：访问时已懒推进） */
function patrol(actor) {
  lazyGlobal(); advanceRaces();
  const uids = new Set([
    ...db.prepare("SELECT DISTINCT user_id FROM fx_positions WHERE status='open'").all().map(r => r.user_id),
    ...db.prepare("SELECT DISTINCT user_id FROM fx_orders WHERE status='pending'").all().map(r => r.user_id),
    ...db.prepare("SELECT DISTINCT user_id FROM fx_deposits WHERE status='active'").all().map(r => r.user_id),
  ]);
  const out = { users: uids.size, liquidated: 0, closed: 0, filled: 0, matured: 0 };
  for (const uid of uids) {
    const t = settleUserTrading(uid, actor || 'patrol');
    out.liquidated += t.liquidated; out.closed += t.closed; out.filled += t.filled;
    out.matured += settleUserDeposits(uid, actor || 'patrol').matured;
  }
  return out;
}

module.exports = { userRouter: router, adminRouter: admin, patrol,
  /* 股权体系（routes/equity）复用上市公司索引/行情：只读导出，不改既有行为 */
  findCompany, companyView, loadCompanies, companiesStats, companiesQuery,
  _test: { exchange, marginOpen, marginClose, orderCreate, orderCancel, depositCreate,
    depositRedeem, settleUserDeposits, settleUserTrading, settlePairs, applyShock,
    companiesQuery, companiesStats, companyView, findCompany, loadCompanies, userState,
    publicCfg, cfgN, setCfg, getCurrency, pairView, pairRow, balanceOf,
    volTierOf, effectiveVolBp, effectiveSpreadBp, volatilitySummary, createEvent, currencyView } };
