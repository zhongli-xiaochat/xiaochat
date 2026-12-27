/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.18.6 加密/高波动/竞速后端（纯虚拟模拟，非真实加密资产，不接真实交易所/链上钱包，
   币价为站内算法游走，收益为站内演示币，不可提现到外部）。
   独立表（未复用 trade118：其 t118_inst/t118_pos 为 REAL 价格/数量+隔离交易账户 cash，
   与本规格 price_cents/qty_micro 整数口径+钱包直连+下架保留可卖+traits 特性不合；
   复用 wallet.credit/debit/verifyPayAuth、auth、adminAuth/hasPerm、writeLog）。
   功能：后台发行任意虚拟币上市/下架/改价/波动/特性（分红/销毁/高波动/漂移）、
   随机上新币（后台开关+概率+间隔/手动触发）、秒级行情懒推进游走、虚拟事件公告
   （可关闭）、用户买卖（买入验支付密码扣钱包，卖出入钱包，下架后持仓保留可卖）、
   高波动专区（T+0、放宽涨跌熔断阈值、双向杠杆 arena_leverage、爆仓事件榜单）、
   短线竞速 3/5/10 分钟（报名隔离本金扣钱包入隔离池、场内虚拟交易计分排名、
   奖励+本金结算入钱包、回放 replay JSON）。
   配置 site_settings 前缀 arena1186_；全部变更写 arena_audit（触发器禁改禁删），
   后台操作另写 admin_logs（writeLog）。懒推进：访问接口时 tick 行情/分红/销毁/
   爆仓检查/竞速阶段推进/随机上新/事件生成；patrol() 供巡检全站推进。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { wrapResult, unwrapResult, idemMiddleware } = require('../utils/idempotency1289'); /* fix1302 */
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const MICRO = 1000000; // 1 币 = 1e6 micro
db.exec(`
CREATE TABLE IF NOT EXISTS arena_coins(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE,
 name TEXT, desc TEXT DEFAULT '', supply INTEGER DEFAULT 0, price_cents INTEGER DEFAULT 100,
 vol_bp INTEGER DEFAULT 300, listed INTEGER DEFAULT 1, status TEXT DEFAULT 'active',
 zone TEXT DEFAULT 'normal', traits TEXT DEFAULT '{}', open_cents INTEGER DEFAULT 0,
 high_cents INTEGER DEFAULT 0, low_cents INTEGER DEFAULT 0, open_day TEXT DEFAULT '',
 halted_until INTEGER DEFAULT 0, last_tick_at INTEGER DEFAULT 0,
 last_dividend_at INTEGER DEFAULT 0, last_burn_at INTEGER DEFAULT 0,
 created_by TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS arena_holdings(user_id INTEGER, coin_id INTEGER,
 qty_micro INTEGER DEFAULT 0, avg_price_cents INTEGER DEFAULT 0, updated_at INTEGER,
 PRIMARY KEY(user_id,coin_id));
CREATE INDEX IF NOT EXISTS idx_arena_holdings_coin ON arena_holdings(coin_id,qty_micro);
CREATE TABLE IF NOT EXISTS arena_events(id INTEGER PRIMARY KEY AUTOINCREMENT, coin_id INTEGER DEFAULT 0,
 type TEXT DEFAULT 'news', title TEXT, body TEXT DEFAULT '', impact_bp INTEGER DEFAULT 0,
 created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_arena_events_id ON arena_events(id);
CREATE TABLE IF NOT EXISTS arena_races(id INTEGER PRIMARY KEY AUTOINCREMENT, minutes INTEGER,
 entry_cents INTEGER DEFAULT 0, status TEXT DEFAULT 'open', starts_at INTEGER, ends_at INTEGER,
 settled_at INTEGER DEFAULT 0, created_by TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS arena_race_entries(race_id INTEGER, user_id INTEGER,
 principal_cents INTEGER DEFAULT 0, cash_cents INTEGER DEFAULT 0, positions TEXT DEFAULT '{}',
 score_bp INTEGER DEFAULT 0, rank INTEGER DEFAULT 0, reward_cents INTEGER DEFAULT 0,
 final_value_cents INTEGER DEFAULT 0, payout_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'joined', replay TEXT DEFAULT '[]', created_at INTEGER,
 PRIMARY KEY(race_id,user_id));
CREATE TABLE IF NOT EXISTS arena_leverage(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 coin_id INTEGER, side TEXT DEFAULT 'long', lev INTEGER DEFAULT 1, margin_cents INTEGER DEFAULT 0,
 qty_micro INTEGER DEFAULT 0, entry_price_cents INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
 pnl_cents INTEGER DEFAULT 0, payout_cents INTEGER DEFAULT 0, created_at INTEGER, closed_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_arena_lev_user ON arena_leverage(user_id,status,id);
CREATE INDEX IF NOT EXISTS idx_arena_lev_status ON arena_leverage(status,id);
CREATE TABLE IF NOT EXISTS arena_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 type TEXT, coin_id INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0, qty_micro INTEGER DEFAULT 0,
 price_cents INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_arena_ledger_user ON arena_ledger(user_id,id);
CREATE TABLE IF NOT EXISTS arena_idem(user_id INTEGER, k TEXT, result TEXT, created_at INTEGER,
 PRIMARY KEY(user_id,k));
CREATE TABLE IF NOT EXISTS arena_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '',
 action TEXT, target_type TEXT DEFAULT '', target_id INTEGER DEFAULT 0,
 detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_arena_audit_no_update BEFORE UPDATE ON arena_audit
 BEGIN SELECT RAISE(ABORT,'arena_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_arena_audit_no_delete BEFORE DELETE ON arena_audit
 BEGIN SELECT RAISE(ABORT,'arena_audit 不可删除'); END;
`);

const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const J = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch { return d; } };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const dayStr = t => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_arena_sp');
    try { const r = fn(); db.exec('RELEASE xc_arena_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_arena_sp'); db.exec('RELEASE xc_arena_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

/* ---------- 配置（site_settings，键前缀 arena1186_） ---------- */
const CFG_DEFAULTS = {
  enabled: 1, pause_trade: 0, tick_off: 0,
  events_enabled: 1, event_interval_sec: 1800,
  random_listing_enabled: 1, random_listing_prob_bp: 1000, random_interval_sec: 3600,
  dividend_enabled: 1, burn_enabled: 1,
  normal_limit_bp: 2000, highvol_limit_bp: 5000, halt_sec: 60,
  lev_max: 50, lev_liq_bp: 8000, race_bonus_bp: 1000,
  rate_limit_ms: 500, max_single_cents: 0,
};
const CFG_BOOL = ['enabled', 'pause_trade', 'tick_off', 'events_enabled',
  'random_listing_enabled', 'dividend_enabled', 'burn_enabled'];
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('arena1186_' + k); return r ? r.value : null; }
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : (CFG_DEFAULTS[k] != null ? CFG_DEFAULTS[k] : 0); }
function setCfg(k, v) {
  db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('arena1186_' + k, String(v));
}
function publicCfg() {
  const out = {}; for (const k of Object.keys(CFG_DEFAULTS)) out[k] = cfgN(k);
  out.virtual = true; out.max_leverage = out.lev_max;
  out.notice = '纯虚拟模拟加密/高波动/竞速，非真实加密资产，币价为站内算法游走，收益为站内演示币';
  return out;
}

/* ---------- 审计 / 流水 / 通知 / 事件公告 ---------- */
function audit(actor, action, targetType, targetId, detail) {
  try {
    db.prepare('INSERT INTO arena_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0,
        JSON.stringify(detail || {}).slice(0, 2000), now());
  } catch (e) { console.error('arena audit', e.message); }
}
function ledger(uid, type, coinId, amount, qtyMicro, price, note) {
  db.prepare(`INSERT INTO arena_ledger(user_id,type,coin_id,amount_cents,qty_micro,price_cents,note,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(uid, type, coinId || 0, Math.round(amount || 0),
    Math.round(qtyMicro || 0), Math.round(price || 0), String(note || '').slice(0, 200), now());
}
let notifCols = null;
function notify(uid, title, body) {
  const text = (title ? '[' + title + '] ' : '') + String(body || '');
  try {
    if (notifCols === null) {
      const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'").get();
      notifCols = t ? db.prepare('PRAGMA table_info(notifications)').all().map(c => c.name) : [];
    }
    if (notifCols.length) {
      const vals = { user_id: uid, uid, to_id: uid, title: title || '', body: String(body || ''),
        content: text, text, type: 'arena1186', created_at: now() };
      const cols = notifCols.filter(c => c !== 'id' && vals[c] !== undefined);
      if (cols.includes('user_id') || cols.includes('uid') || cols.includes('to_id')) {
        db.prepare(`INSERT INTO notifications(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`)
          .run(...cols.map(c => vals[c]));
        return;
      }
    }
    db.prepare('INSERT INTO wallet_alerts(user_id,text,created_at) VALUES(?,?,?)').run(uid, text.slice(0, 500), now());
  } catch {}
}
function addEvent(coinId, type, title, body, impactBp) {
  const info = db.prepare('INSERT INTO arena_events(coin_id,type,title,body,impact_bp,created_at) VALUES(?,?,?,?,?,?)')
    .run(coinId || 0, type || 'news', String(title || '').slice(0, 120),
      String(body || '').slice(0, 500), Math.round(impactBp || 0), now());
  return Number(info.lastInsertRowid);
}

/* ---------- 特性 traits 规范化 ---------- */
function normTraits(t) {
  t = (t && typeof t === 'object') ? t : {};
  return {
    dividend_bp: clampInt(t.dividend_bp, 0, 10000, 0),
    dividend_interval_sec: clampInt(t.dividend_interval_sec, 10, 86400 * 30, 86400),
    burn_bp: clampInt(t.burn_bp, 0, 9000, 0),
    burn_interval_sec: clampInt(t.burn_interval_sec, 10, 86400 * 30, 86400),
    highvol: t.highvol ? 1 : 0,
    drift_bp: clampInt(t.drift_bp, -5000, 5000, 0), // 每分钟漂移 bp
    tags: Array.isArray(t.tags) ? t.tags.slice(0, 8).map(s => String(s).slice(0, 20)) : [],
  };
}
const traitsOf = c => normTraits(J(c.traits, {}));

/* ---------- 种子币（仅表空时种入，全为虚构虚拟币） ---------- */
(function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM arena_coins').get().c > 0) return;
  const seeds = [
    // code,name,desc,supply,price_cents,vol_bp,zone,traits
    ['XIAO', '小聊币', '站内币', 100000000, 500, 300, 'normal', {}],
    ['MOON', '月亮币', '持币分红玩法（纯虚拟）', 50000000, 1200, 600, 'normal',
      { dividend_bp: 100, dividend_interval_sec: 86400, tags: ['分红'] }],
    ['EMBER', '余烬币', '定期销毁通缩玩法（纯虚拟）', 80000000, 300, 500, 'normal',
      { burn_bp: 100, burn_interval_sec: 86400, tags: ['销毁'] }],
    ['VOLT', '闪电币', '高波动专区 T+0 双向杠杆（纯虚拟）', 20000000, 2000, 1500, 'highvol',
      { highvol: 1, tags: ['高波动'] }],
    ['COMET', '彗星币', '高波动+分红（纯虚拟）', 10000000, 800, 1800, 'highvol',
      { highvol: 1, dividend_bp: 50, dividend_interval_sec: 43200, tags: ['高波动', '分红'] }],
  ];
  const ins = db.prepare(`INSERT INTO arena_coins(code,name,desc,supply,price_cents,vol_bp,listed,status,
    zone,traits,open_cents,high_cents,low_cents,open_day,last_tick_at,last_dividend_at,last_burn_at,
    created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,1,'active',?,?,?,?,?,?,?,?,?,'seed',?,?)`);
  const t = now();
  for (const s of seeds)
    ins.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], JSON.stringify(normTraits(s[7])),
      s[4], s[4], s[4], dayStr(t), t, t, t, t, t);
})();

/* ---------- 视图 ---------- */
const coinById = id => db.prepare('SELECT * FROM arena_coins WHERE id=?').get(Number(id));
const coinByCode = code => db.prepare('SELECT * FROM arena_coins WHERE code=?').get(String(code || '').toUpperCase());
function limitBpOf(c) { return c.zone === 'highvol' || traitsOf(c).highvol ? cfgN('highvol_limit_bp') : cfgN('normal_limit_bp'); }
function coinView(c) {
  if (!c) return null;
  const open = c.open_cents > 0 ? c.open_cents : c.price_cents;
  return { ...c, traits: traitsOf(c), listed: !!c.listed,
    change_bp: open > 0 ? Math.round((c.price_cents - open) / open * 10000) : 0,
    limit_bp: limitBpOf(c), halted: c.halted_until > now(),
    market_cap_cents: Math.round(c.supply * c.price_cents) };
}
function holdingView(h) {
  if (!h) return null;
  const c = coinById(h.coin_id);
  const price = c ? c.price_cents : 0;
  const value = Math.floor(h.qty_micro * price / MICRO);
  const cost = Math.floor(h.qty_micro * h.avg_price_cents / MICRO);
  return { ...h, code: c ? c.code : '', name: c ? c.name : '', zone: c ? c.zone : 'normal',
    listed: c ? !!c.listed : false, status: c ? c.status : '', price_cents: price,
    qty: h.qty_micro / MICRO, value_cents: value, cost_cents: cost, pnl_cents: value - cost,
    pnl_bp: cost > 0 ? Math.round((value - cost) / cost * 10000) : 0 };
}
const myHoldings = uid => db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND qty_micro>0 ORDER BY coin_id')
  .all(uid).map(holdingView);
function levPnl(l, price) {
  const dir = l.side === 'short' ? -1 : 1;
  return Math.floor(dir * (price - l.entry_price_cents) * l.qty_micro / MICRO);
}
function levView(l) {
  if (!l) return null;
  const c = coinById(l.coin_id);
  const price = c ? c.price_cents : l.entry_price_cents;
  const pnl = l.status === 'open' ? levPnl(l, price) : l.pnl_cents;
  return { ...l, code: c ? c.code : '', name: c ? c.name : '', price_cents: price,
    qty: l.qty_micro / MICRO, pnl_cents: pnl,
    pnl_bp: l.margin_cents > 0 ? Math.round(pnl / l.margin_cents * 10000) : 0,
    liq_price_cents: l.qty_micro > 0 ? Math.max(1, Math.round(l.entry_price_cents +
      (l.side === 'short' ? 1 : -1) * l.margin_cents * cfgN('lev_liq_bp') / 10000 * MICRO / l.qty_micro)) : 0 };
}

/* ---------- 行情游走（懒推进按秒）+ 熔断 ---------- */
/* 把目标价钳在当日涨跌熔断区间内；触界且试图越界时触发熔断停牌 halt_sec 秒并发公告。 */
function clampBreaker(c, target) {
  const open = c.open_cents > 0 ? c.open_cents : c.price_cents;
  const lim = limitBpOf(c) / 10000;
  const hi = Math.max(1, Math.floor(open * (1 + lim)));
  const lo = Math.max(1, Math.ceil(open * (1 - lim)));
  let price = Math.max(1, Math.round(target));
  let haltedUntil = c.halted_until;
  if ((price > hi || price < lo) && cfgN('halt_sec') > 0 && haltedUntil <= now()) {
    haltedUntil = now() + cfgN('halt_sec') * 1000;
    addEvent(c.id, 'halt', c.name + ' 触发涨跌熔断',
      c.code + ' 触及' + (price > hi ? '涨' : '跌') + '幅熔断阈值 ±' + (limitBpOf(c) / 100) +
      '%，暂停买入/开仓 ' + cfgN('halt_sec') + ' 秒（卖出/平仓仍可，纯虚拟）', price > hi ? limitBpOf(c) : -limitBpOf(c));
    audit('system', 'halt', 'coin', c.id, { code: c.code, target: price, hi, lo });
  }
  price = Math.min(hi, Math.max(lo, price));
  return { price, haltedUntil };
}
function setPrice(c, target, opts) {
  opts = opts || {};
  let price = Math.max(1, Math.round(target));
  let haltedUntil = c.halted_until;
  if (!opts.bypassBreaker) { const r = clampBreaker(c, price); price = r.price; haltedUntil = r.haltedUntil; }
  const t = now();
  const resetDay = c.open_day !== dayStr(t);
  db.prepare(`UPDATE arena_coins SET price_cents=?,open_cents=?,high_cents=?,low_cents=?,open_day=?,
    halted_until=?,last_tick_at=?,updated_at=? WHERE id=?`)
    .run(price, resetDay || opts.resetOpen ? price : (c.open_cents || price),
      resetDay || opts.resetOpen ? price : Math.max(c.high_cents || price, price),
      resetDay || opts.resetOpen ? price : Math.min(c.low_cents || price, price),
      dayStr(t), haltedUntil, t, t, c.id);
  return coinById(c.id);
}
function tickCoins() {
  if (cfgN('tick_off')) return { ticked: 0 };
  const t = now();
  let ticked = 0;
  const rows = db.prepare("SELECT * FROM arena_coins WHERE status='active'").all();
  for (const c of rows) {
    const sec = Math.floor((t - (c.last_tick_at || t)) / 1000);
    if (sec < 1) continue;
    const steps = Math.min(sec, 3600);
    const tr = traitsOf(c);
    // vol_bp 为每分钟波动 bp；按秒缩放 sqrt(steps/60)，三角分布冲击 + 特性漂移
    const shock = (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
    const moveBp = shock * c.vol_bp * Math.sqrt(steps / 60) + tr.drift_bp * steps / 60;
    setPrice(c, c.price_cents * (1 + moveBp / 10000));
    ticked++;
  }
  return { ticked };
}

/* ---------- 特性结算：分红 / 销毁（懒推进） ---------- */
function traitSettle() {
  const out = { dividends: 0, dividend_cents: 0, burns: 0 };
  const t = now();
  const rows = db.prepare("SELECT * FROM arena_coins WHERE status='active'").all();
  for (const c of rows) {
    const tr = traitsOf(c);
    if (tr.dividend_bp > 0 && cfgN('dividend_enabled') &&
        t - (c.last_dividend_at || c.created_at || t) >= tr.dividend_interval_sec * 1000) {
      withTxn(() => {
        const cur = coinById(c.id);
        db.prepare('UPDATE arena_coins SET last_dividend_at=?,updated_at=? WHERE id=?').run(t, t, c.id);
        const holders = db.prepare('SELECT * FROM arena_holdings WHERE coin_id=? AND qty_micro>0').all(c.id);
        let total = 0, paid = 0;
        for (const h of holders) {
          const amt = Math.floor(h.qty_micro * cur.price_cents / MICRO * tr.dividend_bp / 10000);
          if (amt > 0) {
            wallet.credit(h.user_id, amt, 'arena_dividend', 0, cur.code,
              cur.name + ' 持币分红（虚拟）');
            ledger(h.user_id, 'dividend', c.id, amt, h.qty_micro, cur.price_cents,
              cur.name + ' 分红 ' + (tr.dividend_bp / 100) + '%（虚拟模拟）');
            notify(h.user_id, '虚拟币分红', cur.name + ' 分红 ¥' + (amt / 100).toFixed(2) + ' 已入钱包（虚拟模拟）');
            total += amt; paid++;
          }
        }
        addEvent(c.id, 'dividend', cur.name + ' 发放持币分红',
          cur.code + ' 按持仓市值 ' + (tr.dividend_bp / 100) + '% 分红，共 ' + paid +
          ' 位持有人，合计 ¥' + (total / 100).toFixed(2) + '（纯虚拟）', 0);
        audit('system', 'dividend', 'coin', c.id, { code: cur.code, holders: paid, total_cents: total });
        out.dividends++; out.dividend_cents += total;
      });
    }
    if (tr.burn_bp > 0 && cfgN('burn_enabled') &&
        t - (c.last_burn_at || c.created_at || t) >= tr.burn_interval_sec * 1000) {
      withTxn(() => {
        const cur = coinById(c.id);
        const newSupply = Math.max(1, Math.floor(cur.supply * (1 - tr.burn_bp / 10000)));
        const burned = cur.supply - newSupply;
        db.prepare('UPDATE arena_coins SET supply=?,last_burn_at=?,updated_at=? WHERE id=?')
          .run(newSupply, t, t, c.id);
        // 通缩推价：价格按销毁比例上调（仍受熔断钳制）
        setPrice(coinById(c.id), cur.price_cents / (1 - tr.burn_bp / 10000));
        addEvent(c.id, 'burn', cur.name + ' 销毁 ' + burned + ' 枚',
          cur.code + ' 销毁流通量 ' + (tr.burn_bp / 100) + '%，剩余供应 ' + newSupply + '（纯虚拟）', tr.burn_bp);
        audit('system', 'burn', 'coin', c.id, { code: cur.code, burned, supply: newSupply });
        out.burns++;
      });
    }
  }
  return out;
}

/* ---------- 杠杆爆仓检查（懒推进） ---------- */
function closeLev(l, reason, actor) {
  const c = coinById(l.coin_id);
  const price = c ? c.price_cents : l.entry_price_cents;
  const pnl = Math.max(-l.margin_cents, levPnl(l, price));
  const payout = Math.max(0, l.margin_cents + pnl);
  const status = reason === 'liquidated' ? 'liquidated' : 'closed';
  const claim = db.prepare("UPDATE arena_leverage SET status=?,pnl_cents=?,payout_cents=?,closed_at=? WHERE id=? AND status='open'")
    .run(status, pnl, payout, now(), l.id);
  if (!claim.changes) return null;
  if (payout > 0) wallet.credit(l.user_id, payout, 'arena_lev_close', 0, c ? c.code : '',
    (c ? c.name : '') + ' 杠杆' + (status === 'liquidated' ? '爆仓结算' : '平仓') + '（虚拟）');
  ledger(l.user_id, status === 'liquidated' ? 'lev_liquidate' : 'lev_close', l.coin_id,
    payout, l.qty_micro, price, (c ? c.name : '') + ' ' + (l.side === 'short' ? '做空' : '做多') +
    ' ' + l.lev + 'x ' + (status === 'liquidated' ? '爆仓' : '平仓') + ' 盈亏 ¥' + (pnl / 100).toFixed(2) + '（虚拟模拟）');
  audit(actor || 'system', status === 'liquidated' ? 'lev_liquidate' : 'lev_close', 'leverage', l.id,
    { user_id: l.user_id, coin_id: l.coin_id, side: l.side, lev: l.lev, margin_cents: l.margin_cents, pnl_cents: pnl, payout_cents: payout });
  if (status === 'liquidated') {
    addEvent(l.coin_id, 'liquidation', (c ? c.name : '') + ' 杠杆爆仓',
      '一位用户 ' + (l.side === 'short' ? '做空' : '做多') + ' ' + l.lev + 'x 保证金 ¥' +
      (l.margin_cents / 100).toFixed(2) + ' 触发爆仓（纯虚拟）', 0);
    notify(l.user_id, '杠杆爆仓', (c ? c.name : '') + ' ' + l.lev + 'x 仓位已爆仓，返还 ¥' +
      (payout / 100).toFixed(2) + '（虚拟模拟）');
  }
  return levView(db.prepare('SELECT * FROM arena_leverage WHERE id=?').get(l.id));
}
function checkLiquidations() {
  let n = 0;
  const rows = db.prepare("SELECT * FROM arena_leverage WHERE status='open'").all();
  for (const l of rows) {
    const c = coinById(l.coin_id);
    if (!c) continue;
    if (levPnl(l, c.price_cents) <= -Math.floor(l.margin_cents * cfgN('lev_liq_bp') / 10000)) {
      try { withTxn(() => { if (closeLev(l, 'liquidated', 'system')) n++; }); }
      catch (e) { console.error('arena liq', l.id, e.message); }
    }
  }
  return { liquidated: n };
}

/* ---------- 随机上新币 ---------- */
const RND_PRE = ['星', '月', '云', '风', '海', '山', '光', '梦', '雪', '火', '雷', '冰', '金', '玉', '龙', '凤'];
const RND_SUF = ['尘币', '澜币', '曜币', '汐币', '岚币', '珩币', '烬币', '霁币', '朔币', '遥币'];
function randomCoin(actor) {
  let code;
  do { code = 'RND' + crypto.randomBytes(3).toString('hex').toUpperCase(); } while (coinByCode(code));
  const name = RND_PRE[Math.floor(Math.random() * RND_PRE.length)] +
    RND_SUF[Math.floor(Math.random() * RND_SUF.length)];
  const kind = Math.floor(Math.random() * 4); // 0普通 1分红 2销毁 3高波动
  const traits = kind === 1 ? { dividend_bp: 50 + Math.floor(Math.random() * 200), dividend_interval_sec: 86400, tags: ['分红', '新币'] }
    : kind === 2 ? { burn_bp: 50 + Math.floor(Math.random() * 200), burn_interval_sec: 86400, tags: ['销毁', '新币'] }
    : kind === 3 ? { highvol: 1, tags: ['高波动', '新币'] } : { tags: ['新币'] };
  const zone = kind === 3 ? 'highvol' : 'normal';
  const price = 50 + Math.floor(Math.random() * 4950);
  const vol = zone === 'highvol' ? 1200 + Math.floor(Math.random() * 1500) : 200 + Math.floor(Math.random() * 600);
  const supply = (1 + Math.floor(Math.random() * 99)) * 1000000;
  const t = now();
  const info = db.prepare(`INSERT INTO arena_coins(code,name,desc,supply,price_cents,vol_bp,listed,status,
    zone,traits,open_cents,high_cents,low_cents,open_day,last_tick_at,last_dividend_at,last_burn_at,
    created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,1,'active',?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(code, name, '随机上新虚拟币（纯虚拟模拟）', supply, price, vol, zone,
      JSON.stringify(normTraits(traits)), price, price, price, dayStr(t), t, t, t,
      actor || 'system-random', t, t);
  const coin = coinById(Number(info.lastInsertRowid));
  addEvent(coin.id, 'listing', '新币上市：' + name + '（' + code + '）',
    '发行量 ' + supply + '，上市价 ¥' + (price / 100).toFixed(2) + '，特性 ' +
    (normTraits(traits).tags.join('/') || '普通') + '（纯虚拟）', 0);
  audit(actor || 'system', 'random_listing', 'coin', coin.id, { code, name, zone, price_cents: price });
  return coinView(coin);
}
function maybeRandomList() {
  if (!cfgN('random_listing_enabled')) return null;
  const t = now();
  const last = Number(cfgRaw('last_random_at'));
  if (!Number.isFinite(last) || !last) { setCfg('last_random_at', t); return null; }
  if (t - last < cfgN('random_interval_sec') * 1000) return null;
  setCfg('last_random_at', t);
  if (Math.random() * 10000 >= cfgN('random_listing_prob_bp')) return null;
  return randomCoin('system-random');
}

/* ---------- 虚拟事件公告生成（可关闭） ---------- */
const EVENT_TPL = [
  ['利好：生态合作传闻', '市场传闻 %s 与站内生态达成合作，买盘涌入（纯虚拟）', 300, 1500],
  ['利空：大户抛售传闻', '传闻大户减持 %s，短线承压（纯虚拟）', -1500, -300],
  ['利好：社区热度飙升', '%s 社区讨论热度创新高（纯虚拟）', 200, 900],
  ['利空：监管风声', '虚拟市场监管风声再起，%s 跟随回调（纯虚拟）', -900, -200],
  ['异动：巨鲸转账', '监测到 %s 大额转账异动（纯虚拟）', -600, 600],
];
function generateEvent(actor, coinId, custom) {
  let c = coinId ? coinById(coinId) : null;
  if (!c) {
    const rows = db.prepare("SELECT * FROM arena_coins WHERE listed=1 AND status='active'").all();
    if (!rows.length) return null;
    c = rows[Math.floor(Math.random() * rows.length)];
  }
  let title, body, impact;
  if (custom && custom.title) {
    title = String(custom.title).slice(0, 120);
    body = String(custom.body || '').slice(0, 500);
    impact = clampInt(custom.impact_bp, -9000, 9000, 0);
  } else {
    const tpl = EVENT_TPL[Math.floor(Math.random() * EVENT_TPL.length)];
    title = c.name + ' ' + tpl[0];
    body = tpl[1].replace('%s', c.name);
    impact = tpl[2] + Math.floor(Math.random() * (tpl[3] - tpl[2] + 1));
  }
  let coin = c;
  if (impact) coin = setPrice(c, c.price_cents * (1 + impact / 10000));
  const id = addEvent(c.id, 'news', title, body, impact);
  audit(actor || 'system', 'event', 'coin', c.id, { event_id: id, title, impact_bp: impact });
  return { event: db.prepare('SELECT * FROM arena_events WHERE id=?').get(id), coin: coinView(coin) };
}
function maybeEvent() {
  if (!cfgN('events_enabled')) return null;
  const t = now();
  const last = Number(cfgRaw('last_event_at'));
  if (!Number.isFinite(last) || !last) { setCfg('last_event_at', t); return null; }
  if (t - last < cfgN('event_interval_sec') * 1000) return null;
  setCfg('last_event_at', t);
  return generateEvent('system');
}

/* ---------- 竞速 ---------- */
const raceById = id => db.prepare('SELECT * FROM arena_races WHERE id=?').get(Number(id));
const raceEntries = raceId => db.prepare('SELECT * FROM arena_race_entries WHERE race_id=?').all(raceId);
function entryValue(e) {
  const pos = J(e.positions, {});
  let v = e.cash_cents;
  for (const [cid, qty] of Object.entries(pos)) {
    const c = coinById(Number(cid));
    if (c && qty > 0) v += Math.floor(qty * c.price_cents / MICRO);
  }
  return v;
}
function entryView(e, withReplay) {
  if (!e) return null;
  const value = e.status === 'settled' || e.status === 'cancelled' ? e.final_value_cents : entryValue(e);
  const pos = J(e.positions, {});
  const positions = Object.entries(pos).filter(([, q]) => q > 0).map(([cid, qty]) => {
    const c = coinById(Number(cid));
    return { coin_id: Number(cid), code: c ? c.code : '', name: c ? c.name : '',
      qty_micro: qty, qty: qty / MICRO, price_cents: c ? c.price_cents : 0,
      value_cents: c ? Math.floor(qty * c.price_cents / MICRO) : 0 };
  });
  const out = { race_id: e.race_id, user_id: e.user_id, principal_cents: e.principal_cents,
    cash_cents: e.cash_cents, positions, value_cents: value,
    score_bp: e.status === 'settled' ? e.score_bp
      : (e.principal_cents > 0 ? Math.round((value - e.principal_cents) / e.principal_cents * 10000) : 0),
    rank: e.rank, reward_cents: e.reward_cents, final_value_cents: e.final_value_cents,
    payout_cents: e.payout_cents, status: e.status, created_at: e.created_at };
  if (withReplay) out.replay = J(e.replay, []);
  return out;
}
function raceView(r, uid) {
  if (!r) return null;
  const entries = raceEntries(r.id).map(e => entryView(e, false))
    .sort((a, b) => (a.rank || 999) - (b.rank || 999) || b.score_bp - a.score_bp || b.value_cents - a.value_cents);
  return { ...r, entry_count: entries.length,
    pool_cents: entries.reduce((s, e) => s + e.principal_cents, 0),
    entries, my_entry: uid ? (entries.find(e => e.user_id === uid) || null) : null };
}
/* 结算竞速（事务内调用）：按收益率排名，奖励池=总本金*race_bonus_bp，前三 50/30/20
   （不足三人按权重归一），最终市值+奖励入钱包。status 原子抢占防重复结算。 */
function settleRace(r, actor) {
  const claim = db.prepare("UPDATE arena_races SET status='settled',settled_at=? WHERE id=? AND status IN ('open','running')")
    .run(now(), r.id);
  if (!claim.changes) return null;
  const entries = raceEntries(r.id).filter(e => e.status === 'joined');
  const scored = entries.map(e => {
    const value = entryValue(e);
    return { e, value, score: e.principal_cents > 0
      ? Math.round((value - e.principal_cents) / e.principal_cents * 10000) : 0 };
  }).sort((a, b) => b.score - a.score || b.value - a.value || a.e.created_at - b.e.created_at);
  const pool = scored.length >= 2 ? Math.floor(r.entry_cents * entries.length * cfgN('race_bonus_bp') / 10000) : 0; // 奖励池按报名费计、至少2人才发，防自选本金放大铸币
  const weights = [50, 30, 20].slice(0, Math.min(3, scored.length));
  const wSum = weights.reduce((s, w) => s + w, 0) || 1;
  scored.forEach((s, i) => {
    const reward = i < weights.length ? Math.floor(pool * weights[i] / wSum) : 0;
    const payout = s.value + reward;
    const replay = J(s.e.replay, []);
    replay.push({ t: now(), action: 'settle', rank: i + 1, score_bp: s.score,
      final_value_cents: s.value, reward_cents: reward, payout_cents: payout });
    db.prepare(`UPDATE arena_race_entries SET score_bp=?,rank=?,reward_cents=?,final_value_cents=?,
      payout_cents=?,cash_cents=0,positions='{}',status='settled',replay=? WHERE race_id=? AND user_id=?`)
      .run(s.score, i + 1, reward, s.value, payout, JSON.stringify(replay).slice(0, 60000), r.id, s.e.user_id);
    if (payout > 0) wallet.credit(s.e.user_id, payout, 'arena_race_payout', 0, String(r.id),
      '短线竞速结算（第' + (i + 1) + '名，含奖励 ¥' + (reward / 100).toFixed(2) + '，虚拟）');
    ledger(s.e.user_id, 'race_payout', 0, payout, 0, 0,
      '竞速#' + r.id + ' 第' + (i + 1) + '名 收益率 ' + (s.score / 100) + '% 奖励 ¥' +
      (reward / 100).toFixed(2) + '（虚拟模拟）');
    notify(s.e.user_id, '竞速结算', '竞速#' + r.id + ' 第' + (i + 1) + '名，收益率 ' +
      (s.score / 100) + '%，到账 ¥' + (payout / 100).toFixed(2) + '（虚拟模拟）');
  });
  addEvent(0, 'race', '短线竞速#' + r.id + ' 结算',
    r.minutes + ' 分钟竞速结束，' + scored.length + ' 人参赛，奖励池 ¥' + (pool / 100).toFixed(2) + '（纯虚拟）', 0);
  audit(actor || 'system', 'race_settle', 'race', r.id,
    { entries: scored.length, pool_cents: pool, winner: scored.length ? scored[0].e.user_id : 0 });
  return raceView(raceById(r.id));
}
function cancelRace(r, actor) {
  const claim = db.prepare("UPDATE arena_races SET status='cancelled',settled_at=? WHERE id=? AND status IN ('open','running')")
    .run(now(), r.id);
  if (!claim.changes) return null;
  for (const e of raceEntries(r.id).filter(x => x.status === 'joined')) {
    const replay = J(e.replay, []);
    replay.push({ t: now(), action: 'cancel_refund', payout_cents: e.principal_cents });
    db.prepare(`UPDATE arena_race_entries SET final_value_cents=?,payout_cents=?,cash_cents=0,
      positions='{}',status='cancelled',replay=? WHERE race_id=? AND user_id=?`)
      .run(e.principal_cents, e.principal_cents, JSON.stringify(replay).slice(0, 60000), r.id, e.user_id);
    if (e.principal_cents > 0) wallet.credit(e.user_id, e.principal_cents, 'arena_race_refund', 0,
      String(r.id), '短线竞速取消退回本金（虚拟）');
    ledger(e.user_id, 'race_refund', 0, e.principal_cents, 0, 0, '竞速#' + r.id + ' 取消退回隔离本金（虚拟模拟）');
    notify(e.user_id, '竞速取消', '竞速#' + r.id + ' 已取消，本金 ¥' + (e.principal_cents / 100).toFixed(2) + ' 已退回钱包（虚拟模拟）');
  }
  audit(actor || 'system', 'race_cancel', 'race', r.id, {});
  return raceView(raceById(r.id));
}
/* v1.23.17 竞速机器人兜底：每 3 分钟检查，无 open/running 场次则自动开 3 分钟场（幂等，后台 seed_races_off 可关） */
let raceRobotLast1247 = 0;
function raceRobot1247() {
  const t = now(); if (t - raceRobotLast1247 < 180000) return { skipped: 'throttle' };
  raceRobotLast1247 = t;
  try { if (db.prepare("SELECT value FROM site_settings WHERE key='seed_races_off'").get()) return { skipped: 'off' }; } catch {}
  const open = db.prepare("SELECT COUNT(*) c FROM arena_races WHERE status IN ('open','running') AND ends_at>?").get(t).c;
  if (open > 0) return { open };
  const info = db.prepare(`INSERT INTO arena_races(minutes,entry_cents,status,starts_at,ends_at,created_by,created_at)
    VALUES(3,10000,'open',?,?, 'robot1247',?)`).run(t, t + 3 * 60000, t);
  return { created: Number(info.lastInsertRowid) };
}
function advanceRaces() {
  const t = now();
  let started = 0, settled = 0;
  for (const r of db.prepare("SELECT * FROM arena_races WHERE status IN ('open','running')").all()) {
    try {
      if (r.status === 'open' && t >= r.ends_at) { withTxn(() => settleRace(r, 'system')); settled++; }
      else if (r.status === 'open' && t >= r.starts_at) {
        db.prepare("UPDATE arena_races SET status='running' WHERE id=? AND status='open'").run(r.id);
        started++;
      } else if (r.status === 'running' && t >= r.ends_at) { withTxn(() => settleRace(r, 'system')); settled++; }
    } catch (e) { console.error('arena race advance', r.id, e.message); }
  }
  return { started, settled };
}

/* ---------- 懒推进总入口 / 巡检 ---------- */
function lazy() {
  const out = {};
  try { out.tick = tickCoins(); } catch (e) { console.error('arena tick', e.message); }
  try { out.traits = traitSettle(); } catch (e) { console.error('arena traits', e.message); }
  try { out.liquidations = checkLiquidations(); } catch (e) { console.error('arena liq', e.message); }
  try { out.race_robot = raceRobot1247(); out.races = advanceRaces(); } catch (e) { console.error('arena races', e.message); }
  try { const c = maybeRandomList(); if (c) out.random_listing = c; } catch (e) { console.error('arena random', e.message); }
  try { const ev = maybeEvent(); if (ev) out.event = ev.event; } catch (e) { console.error('arena event', e.message); }
  return out;
}
const patrol = () => lazy();

/* ---------- 限流 / 幂等 ---------- */
const rateMap = new Map();
function rateCheck(uid) {
  const ms = cfgN('rate_limit_ms');
  if (!ms) return;
  const last = rateMap.get(uid) || 0;
  if (now() - last < ms) throw err('操作太频繁，请稍后再试（限流）', 429);
  rateMap.set(uid, now());
}
function idemGet(uid, key, body) {
  if (!key) return null;
  const r = db.prepare('SELECT result FROM arena_idem WHERE user_id=? AND k=?').get(uid, key);
  if (!r) return null;
  const hit = unwrapResult(J(r.result, {}), body);
  return hit && typeof hit === 'object' ? { ...hit, idempotent: true } : hit;
}
function idemPut(uid, key, result, body) {
  if (!key) return;
  db.prepare('INSERT OR IGNORE INTO arena_idem(user_id,k,result,created_at) VALUES(?,?,?,?)')
    .run(uid, key, JSON.stringify(wrapResult(result, body)).slice(0, 8000), now());
}
const idemKeyOf = b => String((b && (b.idem_key || b.idempotency_key)) || '').slice(0, 64);
function resolveCoin(b) {
  const c = (b && (b.coin_id || b.id)) ? coinById(b.coin_id || b.id)
    : (b && b.code) ? coinByCode(b.code) : null;
  if (!c) throw err('虚拟币不存在', 404);
  return c;
}
function checkTradable(c, forBuy) {
  if (!cfgN('enabled')) throw err('加密/高波动/竞速已关闭');
  if (cfgN('pause_trade')) throw err('交易已暂停，请稍后再试');
  if (c.status === 'frozen') throw err(c.name + ' 已被冻结，暂不可交易');
  if (forBuy && !c.listed) throw err(c.name + ' 已下架，不可买入（持仓可卖出）');
  if (forBuy && c.halted_until > now()) throw err(c.name + ' 熔断停牌中，暂不可买入/开仓（可卖出/平仓）');
}

/* ---------- 用户买卖（云端仓库 arena_holdings） ---------- */
function buy(uid, body, req) {
  body = body || {};
  const _ik = idemKeyOf(body); const idem = _ik ? 'buy:' + _ik : '';
  const hit = idemGet(uid, idem, body); if (hit) return hit;
  const c = resolveCoin(body);
  checkTradable(c, true);
  rateCheck(uid);
  let qtyMicro, cost;
  if (body.qty_micro != null) {
    qtyMicro = Math.floor(Number(body.qty_micro));
    if (!Number.isFinite(qtyMicro) || qtyMicro <= 0) throw err('买入数量不合法（qty_micro 须为正整数）');
    cost = Math.ceil(qtyMicro * c.price_cents / MICRO);
  } else {
    const amount = Math.floor(Number(body.amount_cents));
    if (!Number.isFinite(amount) || amount <= 0) throw err('买入金额不合法（须为正整数分）');
    qtyMicro = Math.floor(amount * MICRO / c.price_cents);
    if (qtyMicro <= 0) throw err('买入金额太小，不足最小单位');
    cost = Math.ceil(qtyMicro * c.price_cents / MICRO);
    if (cost > amount) { qtyMicro = Math.floor((amount - 1) * MICRO / c.price_cents); cost = Math.ceil(qtyMicro * c.price_cents / MICRO); }
  }
  if (cost <= 0) throw err('买入金额太小');
  const maxSingle = cfgN('max_single_cents');
  if (maxSingle > 0 && cost > maxSingle) throw err('单笔买入上限 ¥' + (maxSingle / 100).toFixed(2));
  const pw = wallet.verifyPayAuth(uid, cost, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  let out;
  withTxn(() => {
    const cur = coinById(c.id);
    checkTradable(cur, true);
    if (!wallet.debit(uid, cost, 'arena_buy', 0, cur.code, '买入虚拟币 ' + cur.name + '（虚拟）'))
      throw err(wallet.debitFailMsg(uid, cost, 'arena_buy'));
    const h = db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND coin_id=?').get(uid, cur.id);
    const oldQty = h ? h.qty_micro : 0;
    const avg = oldQty + qtyMicro > 0
      ? Math.round(((h ? h.avg_price_cents * oldQty : 0) + cur.price_cents * qtyMicro) / (oldQty + qtyMicro))
      : cur.price_cents;
    db.prepare(`INSERT INTO arena_holdings(user_id,coin_id,qty_micro,avg_price_cents,updated_at)
      VALUES(?,?,?,?,?) ON CONFLICT(user_id,coin_id) DO UPDATE SET qty_micro=excluded.qty_micro,
      avg_price_cents=excluded.avg_price_cents,updated_at=excluded.updated_at`)
      .run(uid, cur.id, oldQty + qtyMicro, avg, now());
    ledger(uid, 'buy', cur.id, -cost, qtyMicro, cur.price_cents,
      '买入 ' + cur.name + ' ' + (qtyMicro / MICRO) + ' 枚（虚拟模拟）');
    audit('user:' + uid, 'buy', 'coin', cur.id, { code: cur.code, qty_micro: qtyMicro, cost_cents: cost, price_cents: cur.price_cents });
    out = { coin: coinView(cur), holding: holdingView(db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND coin_id=?').get(uid, cur.id)),
      qty_micro: qtyMicro, amount_cents: cost, cost_cents: cost, price_cents: cur.price_cents,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, idem, out, body);
  });
  return out;
}
function sell(uid, body) {
  body = body || {};
  const _ik = idemKeyOf(body); const idem = _ik ? 'sell:' + _ik : '';
  const hit = idemGet(uid, idem, body); if (hit) return hit;
  const c = resolveCoin(body);
  checkTradable(c, false); // 下架/熔断仍可卖出
  rateCheck(uid);
  let out;
  withTxn(() => {
    const cur = coinById(c.id);
    checkTradable(cur, false);
    const h = db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND coin_id=?').get(uid, cur.id);
    if (!h || h.qty_micro <= 0) throw err('无该币持仓可卖');
    let qtyMicro;
    if (body.all) qtyMicro = h.qty_micro;
    else if (body.qty_micro != null) qtyMicro = Math.floor(Number(body.qty_micro));
    else if (body.amount_cents != null) {
      const amount = Math.floor(Number(body.amount_cents));
      if (!Number.isFinite(amount) || amount <= 0) throw err('卖出金额不合法（须为正整数分）');
      qtyMicro = Math.min(h.qty_micro, Math.floor(amount * MICRO / cur.price_cents));
    } else throw err('请提供 qty_micro / amount_cents / all');
    if (!Number.isFinite(qtyMicro) || qtyMicro <= 0) throw err('卖出数量不合法');
    if (qtyMicro > h.qty_micro) throw err('卖出数量超过持仓');
    const proceeds = Math.floor(qtyMicro * cur.price_cents / MICRO);
    const remain = h.qty_micro - qtyMicro;
    if (remain > 0) db.prepare('UPDATE arena_holdings SET qty_micro=?,updated_at=? WHERE user_id=? AND coin_id=?')
      .run(remain, now(), uid, cur.id);
    else db.prepare('DELETE FROM arena_holdings WHERE user_id=? AND coin_id=?').run(uid, cur.id);
    if (proceeds > 0) wallet.credit(uid, proceeds, 'arena_sell', 0, cur.code,
      '卖出虚拟币 ' + cur.name + '（虚拟）');
    ledger(uid, 'sell', cur.id, proceeds, qtyMicro, cur.price_cents,
      '卖出 ' + cur.name + ' ' + (qtyMicro / MICRO) + ' 枚' + (cur.listed ? '' : '（已下架）') + '（虚拟模拟）');
    audit('user:' + uid, 'sell', 'coin', cur.id, { code: cur.code, qty_micro: qtyMicro, proceeds_cents: proceeds, price_cents: cur.price_cents, listed: !!cur.listed });
    const nh = db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND coin_id=?').get(uid, cur.id);
    out = { coin: coinView(cur), holding: nh ? holdingView(nh) : null, qty_micro: qtyMicro,
      amount_cents: proceeds, proceeds_cents: proceeds, price_cents: cur.price_cents,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, idem, out, body);
  });
  return out;
}

/* ---------- 高波动杠杆（双向） ---------- */
function levOpen(uid, body, req) {
  body = body || {};
  const _ik = idemKeyOf(body); const idem = _ik ? 'lev_open:' + _ik : '';
  const hit = idemGet(uid, idem, body); if (hit) return hit;
  const c = resolveCoin(body);
  checkTradable(c, true);
  if (!c.listed) throw err(c.name + ' 已下架，不可开仓');
  const side = body.side === 'short' ? 'short' : body.side === 'long' || !body.side ? 'long' : null;
  if (!side) throw err('side 须为 long/short');
  const _levRaw = Number(body.lev != null ? body.lev : body.leverage);
  if (!Number.isFinite(_levRaw) || _levRaw < 1 || _levRaw > (cfgN('lev_max') || 20)) throw err('杠杆倍数不合法（1-' + (cfgN('lev_max') || 20) + '），不会静默钳制'); /* fix1302 */
  const lev = Math.floor(_levRaw);
  const margin = Math.floor(Number(body.margin_cents));
  if (!Number.isFinite(margin) || margin <= 0) throw err('保证金不合法（须为正整数分）');
  const maxSingle = cfgN('max_single_cents');
  if (maxSingle > 0 && margin > maxSingle) throw err('单笔保证金上限 ¥' + (maxSingle / 100).toFixed(2));
  rateCheck(uid);
  const pw = wallet.verifyPayAuth(uid, margin, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  let out;
  withTxn(() => {
    const cur = coinById(c.id);
    checkTradable(cur, true);
    if (!wallet.debit(uid, margin, 'arena_lev_margin', 0, cur.code,
      cur.name + ' 杠杆保证金 ' + lev + 'x（虚拟）'))
      throw err(wallet.debitFailMsg(uid, margin, 'arena_lev_margin'));
    const qtyMicro = Math.floor(margin * lev * MICRO / cur.price_cents);
    if (qtyMicro <= 0) throw err('保证金太小，不足最小单位');
    const info = db.prepare(`INSERT INTO arena_leverage(user_id,coin_id,side,lev,margin_cents,qty_micro,
      entry_price_cents,status,created_at) VALUES(?,?,?,?,?,?,?,'open',?)`)
      .run(uid, cur.id, side, lev, margin, qtyMicro, cur.price_cents, now());
    const l = db.prepare('SELECT * FROM arena_leverage WHERE id=?').get(Number(info.lastInsertRowid));
    ledger(uid, 'lev_open', cur.id, -margin, qtyMicro, cur.price_cents,
      cur.name + ' ' + (side === 'short' ? '做空' : '做多') + ' ' + lev + 'x 开仓（虚拟模拟）');
    audit('user:' + uid, 'lev_open', 'leverage', l.id,
      { coin_id: cur.id, side, lev, margin_cents: margin, entry_price_cents: cur.price_cents });
    out = { leverage: levView(l), wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, idem, out, body);
  });
  return out;
}
function levClose(uid, body) {
  body = body || {};
  const id = Number(body.leverage_id || body.id);
  if (!id) throw err('请提供 leverage_id');
  rateCheck(uid);
  checkLiquidations();
  let out;
  withTxn(() => {
    const l = db.prepare('SELECT * FROM arena_leverage WHERE id=? AND user_id=?').get(id, uid);
    if (!l) throw err('杠杆仓不存在', 404);
    if (l.status !== 'open') throw err(l.status === 'liquidated' ? '该仓位已爆仓' : '该仓位已平仓');
    out = { leverage: closeLev(l, 'closed', 'user:' + uid) };
  });
  out.wallet_cents = wallet.walletOf(uid).balance_cents;
  return out;
}
function levBoard() {
  const liquidations = db.prepare("SELECT * FROM arena_leverage WHERE status='liquidated' ORDER BY closed_at DESC,id DESC LIMIT 50")
    .all().map(levView);
  const winners = db.prepare("SELECT * FROM arena_leverage WHERE status IN ('closed','liquidated') ORDER BY pnl_cents DESC LIMIT 20")
    .all().map(levView);
  const losers = db.prepare("SELECT * FROM arena_leverage WHERE status IN ('closed','liquidated') ORDER BY pnl_cents ASC LIMIT 20")
    .all().map(levView);
  return { liquidations, winners, losers };
}

/* ---------- 竞速报名 / 场内交易 ---------- */
function raceJoin(uid, body, req) {
  body = body || {};
  const _ik = idemKeyOf(body); const idem = _ik ? 'race_join:' + _ik : '';
  const hit = idemGet(uid, idem, body); if (hit) return hit;
  if (!cfgN('enabled')) throw err('加密/高波动/竞速已关闭');
  const r = raceById(body.race_id || body.id);
  if (!r) throw err('竞速场次不存在', 404);
  if (r.status !== 'open' || now() >= r.starts_at) throw err('该场次已开赛或已结束，不可报名');
  const principal = body.principal_cents != null ? Math.floor(Number(body.principal_cents)) : r.entry_cents;
  if (!Number.isFinite(principal) || principal < r.entry_cents)
    throw err('隔离本金不得低于报名费 ¥' + (r.entry_cents / 100).toFixed(2));
  if (principal > r.entry_cents * 5)
    throw err('隔离本金不得超过报名费 5 倍（防放大奖励池）');
  rateCheck(uid);
  const pw = wallet.verifyPayAuth(uid, principal, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  let out;
  withTxn(() => {
    const cur = raceById(r.id);
    if (cur.status !== 'open' || now() >= cur.starts_at) throw err('该场次已开赛或已结束，不可报名');
    if (db.prepare('SELECT 1 FROM arena_race_entries WHERE race_id=? AND user_id=?').get(r.id, uid))
      throw err('已报名该场次');
    if (!wallet.debit(uid, principal, 'arena_race_entry', 0, String(r.id),
      '短线竞速报名隔离本金（虚拟）'))
      throw err(wallet.debitFailMsg(uid, principal, 'arena_race_entry'));
    const replay = [{ t: now(), action: 'join', principal_cents: principal, cash_after: principal }];
    db.prepare(`INSERT INTO arena_race_entries(race_id,user_id,principal_cents,cash_cents,positions,
      status,replay,created_at) VALUES(?,?,?,?,'{}','joined',?,?)`)
      .run(r.id, uid, principal, principal, JSON.stringify(replay), now());
    ledger(uid, 'race_join', 0, -principal, 0, 0, '竞速#' + r.id + ' 报名隔离本金入隔离池（虚拟模拟）');
    audit('user:' + uid, 'race_join', 'race', r.id, { principal_cents: principal });
    const e = db.prepare('SELECT * FROM arena_race_entries WHERE race_id=? AND user_id=?').get(r.id, uid);
    out = { race: raceView(raceById(r.id), uid), entry: entryView(e, true),
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, idem, out, body);
  });
  return out;
}
function raceTrade(uid, body) {
  body = body || {};
  const r = raceById(body.race_id || body.id);
  if (!r) throw err('竞速场次不存在', 404);
  if (r.status !== 'running' || now() >= r.ends_at) throw err('竞速未在进行中（报名期/已结算不可场内交易）');
  const action = body.action === 'sell' ? 'sell' : body.action === 'buy' ? 'buy' : null;
  if (!action) throw err('action 须为 buy/sell');
  const c = resolveCoin(body);
  if (c.status === 'frozen') throw err(c.name + ' 已被冻结，暂不可交易');
  if (action === 'buy' && !c.listed) throw err(c.name + ' 已下架，不可买入');
  rateCheck(uid);
  let out;
  withTxn(() => {
    const cur = raceById(r.id);
    if (cur.status !== 'running' || now() >= cur.ends_at) throw err('竞速未在进行中');
    const e = db.prepare('SELECT * FROM arena_race_entries WHERE race_id=? AND user_id=?').get(r.id, uid);
    if (!e || e.status !== 'joined') throw err('未报名该场次', 404);
    const coin = coinById(c.id);
    const pos = J(e.positions, {});
    const replay = J(e.replay, []);
    let cash = e.cash_cents, qtyMicro, amount;
    if (action === 'buy') {
      if (body.qty_micro != null) {
        qtyMicro = Math.floor(Number(body.qty_micro));
        if (!Number.isFinite(qtyMicro) || qtyMicro <= 0) throw err('买入数量不合法');
        amount = Math.ceil(qtyMicro * coin.price_cents / MICRO);
      } else {
        amount = Math.floor(Number(body.amount_cents));
        if (!Number.isFinite(amount) || amount <= 0) throw err('买入金额不合法（须为正整数分）');
        qtyMicro = Math.floor(amount * MICRO / coin.price_cents);
        if (qtyMicro <= 0) throw err('买入金额太小，不足最小单位');
        amount = Math.ceil(qtyMicro * coin.price_cents / MICRO);
      }
      if (amount > cash) throw err('场内隔离资金不足（可用 ¥' + (cash / 100).toFixed(2) + '）');
      cash -= amount;
      pos[coin.id] = (pos[coin.id] || 0) + qtyMicro;
    } else {
      const held = pos[coin.id] || 0;
      if (held <= 0) throw err('场内无该币持仓可卖');
      if (body.all) qtyMicro = held;
      else if (body.qty_micro != null) qtyMicro = Math.floor(Number(body.qty_micro));
      else if (body.amount_cents != null) {
        const amt = Math.floor(Number(body.amount_cents));
        if (!Number.isFinite(amt) || amt <= 0) throw err('卖出金额不合法（须为正整数分）');
        qtyMicro = Math.min(held, Math.floor(amt * MICRO / coin.price_cents));
      } else throw err('请提供 qty_micro / amount_cents / all');
      if (!Number.isFinite(qtyMicro) || qtyMicro <= 0) throw err('卖出数量不合法');
      if (qtyMicro > held) throw err('卖出数量超过场内持仓');
      amount = Math.floor(qtyMicro * coin.price_cents / MICRO);
      cash += amount;
      pos[coin.id] = held - qtyMicro;
      if (pos[coin.id] <= 0) delete pos[coin.id];
    }
    replay.push({ t: now(), action, coin_id: coin.id, code: coin.code,
      price_cents: coin.price_cents, qty_micro: qtyMicro, amount_cents: amount, cash_after: cash });
    db.prepare('UPDATE arena_race_entries SET cash_cents=?,positions=?,replay=? WHERE race_id=? AND user_id=?')
      .run(cash, JSON.stringify(pos), JSON.stringify(replay).slice(0, 60000), r.id, uid);
    audit('user:' + uid, 'race_trade', 'race', r.id,
      { action, coin_id: coin.id, qty_micro: qtyMicro, amount_cents: amount, price_cents: coin.price_cents });
    const ne = db.prepare('SELECT * FROM arena_race_entries WHERE race_id=? AND user_id=?').get(r.id, uid);
    out = { race: raceView(raceById(r.id), uid), entry: entryView(ne, true),
      trade: { action, coin_id: coin.id, code: coin.code, qty_micro: qtyMicro,
        amount_cents: amount, price_cents: coin.price_cents } };
  });
  return out;
}

/* ---------- 用户接口 ---------- */
const router = express.Router(); router.use(auth);
router.use((req, res, next) => { lazy(); next(); });
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d, virtual: true,
  notice: '纯虚拟模拟加密/高波动/竞速，非真实加密资产，收益为站内演示币' });
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
  pay_code: e.pay_code || undefined });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || req.query.page_size || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);
const listedCoins = zone => db.prepare(
  "SELECT * FROM arena_coins WHERE listed=1" + (zone ? ' AND zone=?' : '') + ' ORDER BY zone DESC,id')
  .all(...(zone ? [zone] : [])).map(coinView);
const recentEvents = limit => db.prepare('SELECT * FROM arena_events ORDER BY id DESC LIMIT ?').all(limit);
const openRaces = uid => db.prepare(
  "SELECT * FROM arena_races WHERE status IN ('open','running') ORDER BY starts_at,id LIMIT 20")
  .all().map(r => raceView(r, uid));

router.get('/state', wrap(req => {
  const holdings = myHoldings(req.userId);
  const levs = db.prepare("SELECT * FROM arena_leverage WHERE user_id=? AND status='open' ORDER BY id DESC")
    .all(req.userId).map(levView);
  const walletCents = wallet.walletOf(req.userId).balance_cents;
  const holdingsCents = holdings.reduce((s, h) => s + h.value_cents, 0);
  return { wallet_cents: walletCents, balance_cents: walletCents,
    holdings_cents: holdingsCents, total_assets_cents: walletCents + holdingsCents,
    coins: listedCoins(''), highvol_coins: listedCoins('highvol'),
    holdings, leverage: levs, positions: levs, leverages: levs, events: recentEvents(20), races: openRaces(req.userId),
    config: publicCfg() };
}));
router.get('/coins', wrap(req => ({
  items: listedCoins(['normal', 'highvol'].includes(req.query.zone) ? req.query.zone : ''),
  config: publicCfg() })));
router.get('/coin/:id', wrap(req => {
  const c = coinById(req.params.id) || coinByCode(req.params.id);
  if (!c) throw err('虚拟币不存在', 404);
  const h = db.prepare('SELECT * FROM arena_holdings WHERE user_id=? AND coin_id=?').get(req.userId, c.id);
  return { coin: coinView(c), holding: h && h.qty_micro > 0 ? holdingView(h) : null,
    events: db.prepare('SELECT * FROM arena_events WHERE coin_id=? ORDER BY id DESC LIMIT 20').all(c.id) };
}));
router.get('/holdings', wrap(req => {
  const holdings = myHoldings(req.userId);
  return { items: holdings, holdings_cents: holdings.reduce((s, h) => s + h.value_cents, 0),
    wallet_cents: wallet.walletOf(req.userId).balance_cents };
}));
router.post('/buy', wrap(req => buy(req.userId, req.body || {}, req)));
router.post('/sell', wrap(req => sell(req.userId, req.body || {})));
router.get('/events', wrap(req => ({ items: recentEvents(limitQ(req)) })));
router.get('/ledger', wrap(req => {
  const type = String(req.query.type || '');
  const limit = limitQ(req), page = pageQ(req);
  const where = type ? 'user_id=? AND type=?' : 'user_id=?';
  const args = type ? [req.userId, type] : [req.userId];
  const total = db.prepare(`SELECT COUNT(*) c FROM arena_ledger WHERE ${where}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM arena_ledger WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));
router.get('/leverage', wrap(req => {
  const status = String(req.query.status || '');
  const rows = status
    ? db.prepare('SELECT * FROM arena_leverage WHERE user_id=? AND status=? ORDER BY id DESC LIMIT 100').all(req.userId, status)
    : db.prepare('SELECT * FROM arena_leverage WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId);
  return { items: rows.map(levView), highvol_coins: listedCoins('highvol'), config: publicCfg() };
}));
router.post('/leverage/open', (req, res) => res.status(410).json({ code: 410, msg: '该接口已下线，请改用 POST /api/arena1186/leverage 开仓' })); /* fix1301 与 /leverage 同 handler 重复写接口下线；现行前端走 /leverage，旧 APK 若误调得明确 410 而非重复开仓 */
router.post('/leverage', wrap(req => levOpen(req.userId, req.body || {}, req)));
router.post('/leverage/close', idemMiddleware(req => 'arena:lev-close:' + ((req.body || {}).id || (req.body || {}).position_id || '')), wrap(req => levClose(req.userId, req.body || {}))); /* fix1302 同键重试回放 */
router.get('/leverage/board', wrap(() => levBoard()));
router.get('/races', wrap(req => {
  const status = String(req.query.status || '');
  const rows = status
    ? db.prepare('SELECT * FROM arena_races WHERE status=? ORDER BY id DESC LIMIT 50').all(status)
    : db.prepare('SELECT * FROM arena_races ORDER BY id DESC LIMIT 50').all();
  return { items: rows.map(r => raceView(r, req.userId)), config: publicCfg() };
}));
router.get('/race/replay', wrap(req => {
  const raceId = Number(req.query.race_id || req.query.id);
  const uid = Number(req.query.user_id || req.userId);
  const e = db.prepare('SELECT * FROM arena_race_entries WHERE race_id=? AND user_id=?').get(raceId, uid);
  if (!e) throw err('参赛记录不存在', 404);
  return { entry: entryView(e, true), replay: J(e.replay, []) };
}));
router.get('/race/:id', wrap(req => {
  const r = raceById(req.params.id);
  if (!r) throw err('竞速场次不存在', 404);
  const view = raceView(r, req.userId);
  const mine = db.prepare('SELECT * FROM arena_race_entries WHERE race_id=? AND user_id=?').get(r.id, req.userId);
  view.my_entry = mine ? entryView(mine, true) : null;
  view.coins = listedCoins('');
  return { race: view };
}));
router.post('/race/join', wrap(req => raceJoin(req.userId, req.body || {}, req)));
router.post('/race/trade', wrap(req => raceTrade(req.userId, req.body || {})));

/* ---------- 后台接口（adminAuth + wallet/stock 任一权限，站长恒放行；全部审计） ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => (hasPerm(req.admin, 'wallet') || hasPerm(req.admin, 'stock'))
  ? next() : res.status(403).json({ code: 403, msg: '无钱包/炒股管理权限' }));
admin.use((req, res, next) => { if (req.method === 'GET') lazy(); next(); });
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'arena1186',
        (out && ((out.coin && out.coin.id) || (out.race && out.race.id) || out.id)) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'arena1186_' + action, 'arena1186', 0,
        { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};

admin.get('/overview', awrap('overview', () => {
  const coins = db.prepare('SELECT * FROM arena_coins ORDER BY id').all().map(coinView);
  const totals = {
    coins: coins.length, listed: coins.filter(c => c.listed).length,
    highvol: coins.filter(c => c.zone === 'highvol').length,
    holders: db.prepare('SELECT COUNT(DISTINCT user_id) c FROM arena_holdings WHERE qty_micro>0').get().c,
    holdings_value_cents: db.prepare(`SELECT COALESCE(SUM(h.qty_micro*c.price_cents/1000000),0) s
      FROM arena_holdings h JOIN arena_coins c ON c.id=h.coin_id WHERE h.qty_micro>0`).get().s,
    lev_open: db.prepare("SELECT COUNT(*) c FROM arena_leverage WHERE status='open'").get().c,
    lev_margin_cents: db.prepare("SELECT COALESCE(SUM(margin_cents),0) s FROM arena_leverage WHERE status='open'").get().s,
    lev_liquidated: db.prepare("SELECT COUNT(*) c FROM arena_leverage WHERE status='liquidated'").get().c,
    races_open: db.prepare("SELECT COUNT(*) c FROM arena_races WHERE status IN ('open','running')").get().c,
    race_pool_cents: db.prepare(`SELECT COALESCE(SUM(e.principal_cents),0) s FROM arena_race_entries e
      JOIN arena_races r ON r.id=e.race_id WHERE r.status IN ('open','running') AND e.status='joined'`).get().s,
  };
  return { totals, coins, config: publicCfg(), events: recentEvents(20),
    races: db.prepare('SELECT * FROM arena_races ORDER BY id DESC LIMIT 20').all().map(r => raceView(r)),
    board: levBoard(),
    recent_ledger: db.prepare('SELECT * FROM arena_ledger ORDER BY id DESC LIMIT 20').all() };
}));
admin.get('/coins', awrap('coins', req => {
  const zone = ['normal', 'highvol'].includes(req.query.zone) ? req.query.zone : '';
  const rows = zone ? db.prepare('SELECT * FROM arena_coins WHERE zone=? ORDER BY id').all(zone)
    : db.prepare('SELECT * FROM arena_coins ORDER BY id').all();
  return { items: rows.map(c => ({ ...coinView(c),
    holders: db.prepare('SELECT COUNT(*) c FROM arena_holdings WHERE coin_id=? AND qty_micro>0').get(c.id).c })) };
}));
admin.post('/coin', awrap('coin', req => {
  const b = req.body || {};
  const old = (b.id || b.coin_id) ? coinById(b.id || b.coin_id) : null;
  if ((b.id || b.coin_id) && !old) throw err('虚拟币不存在', 404);
  const code = String(b.code || (old && old.code) || '').toUpperCase().trim();
  if (!/^[A-Z0-9_-]{2,16}$/.test(code)) throw err('币代码须为 2-16 位大写字母/数字/_/-');
  const dup = coinByCode(code);
  if (dup && (!old || dup.id !== old.id)) throw err('币代码已存在');
  const traits = normTraits(b.traits != null ? b.traits : (old ? traitsOf(old) : {}));
  const zone = ['normal', 'highvol'].includes(b.zone) ? b.zone
    : (traits.highvol ? 'highvol' : (old ? old.zone : 'normal'));
  const row = {
    code,
    name: String(b.name || (old && old.name) || '').slice(0, 40),
    desc: String(b.desc != null ? b.desc : (old ? old.desc : '')).slice(0, 200),
    supply: clampInt(b.supply != null ? b.supply : old && old.supply, 1, 1e15, 100000000),
    price_cents: clampInt(b.price_cents != null ? b.price_cents : old && old.price_cents, 1, 1e12, 100),
    vol_bp: clampInt(b.vol_bp != null ? b.vol_bp : old && old.vol_bp, 0, 100000, 300),
    listed: b.listed != null ? (b.listed ? 1 : 0) : (old ? old.listed : 1),
    status: ['active', 'frozen'].includes(b.status) ? b.status : (old ? old.status : 'active'),
    zone, traits,
  };
  if (!row.name) throw err('币名称不能为空');
  const t = now();
  let coin;
  withTxn(() => {
    if (old) {
      const priceChanged = row.price_cents !== old.price_cents;
      db.prepare(`UPDATE arena_coins SET code=?,name=?,desc=?,supply=?,price_cents=?,vol_bp=?,listed=?,
        status=?,zone=?,traits=?,updated_at=? WHERE id=?`)
        .run(row.code, row.name, row.desc, row.supply, row.price_cents, row.vol_bp, row.listed,
          row.status, row.zone, JSON.stringify(row.traits), t, old.id);
      coin = coinById(old.id);
      // 后台改价：绕熔断并重置当日开盘，避免改价瞬间被旧开盘价熔断钳回
      if (priceChanged) coin = setPrice(coin, row.price_cents, { bypassBreaker: true, resetOpen: true });
      if (row.listed && !old.listed) addEvent(coin.id, 'listing', coin.name + ' 重新上市',
        coin.code + ' 已重新上市交易（纯虚拟）', 0);
      if (!row.listed && old.listed) addEvent(coin.id, 'delisting', coin.name + ' 下架',
        coin.code + ' 已下架，不可买入，持仓保留可卖出（纯虚拟）', 0);
    } else {
      const info = db.prepare(`INSERT INTO arena_coins(code,name,desc,supply,price_cents,vol_bp,listed,
        status,zone,traits,open_cents,high_cents,low_cents,open_day,last_tick_at,last_dividend_at,
        last_burn_at,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(row.code, row.name, row.desc, row.supply, row.price_cents, row.vol_bp, row.listed,
          row.status, row.zone, JSON.stringify(row.traits), row.price_cents, row.price_cents,
          row.price_cents, dayStr(t), t, t, t, 'admin:' + req.admin.id, t, t);
      coin = coinById(Number(info.lastInsertRowid));
      if (row.listed) addEvent(coin.id, 'listing', '新币上市：' + coin.name + '（' + coin.code + '）',
        '发行量 ' + coin.supply + '，上市价 ¥' + (coin.price_cents / 100).toFixed(2) + '（纯虚拟）', 0);
    }
  });
  checkLiquidations(); // 改价可能触发爆仓，立即检查
  return { coin: coinView(coinById(coin.id)) };
}));
admin.post('/coin/status', awrap('coin_status', req => {
  const b = req.body || {};
  const c = (b.coin_id || b.id) ? coinById(b.coin_id || b.id) : coinByCode(b.code);
  if (!c) throw err('虚拟币不存在', 404);
  const action = String(b.action || '');
  const t = now();
  if (action === 'list' || action === 'delist') {
    const listed = action === 'list' ? 1 : 0;
    db.prepare('UPDATE arena_coins SET listed=?,updated_at=? WHERE id=?').run(listed, t, c.id);
    addEvent(c.id, listed ? 'listing' : 'delisting',
      c.name + (listed ? ' 上市' : ' 下架'),
      c.code + (listed ? ' 已上市交易（纯虚拟）' : ' 已下架，不可买入，持仓保留可卖出（纯虚拟）'), 0);
  } else if (action === 'freeze' || action === 'unfreeze') {
    db.prepare('UPDATE arena_coins SET status=?,updated_at=? WHERE id=?')
      .run(action === 'freeze' ? 'frozen' : 'active', t, c.id);
  } else if (action === 'halt' || action === 'resume') {
    db.prepare('UPDATE arena_coins SET halted_until=?,updated_at=? WHERE id=?')
      .run(action === 'halt' ? t + clampInt(b.halt_sec, 1, 86400, cfgN('halt_sec') || 60) * 1000 : 0, t, c.id);
  } else throw err('action 须为 list/delist/freeze/unfreeze/halt/resume');
  return { coin: coinView(coinById(c.id)), action };
}));
admin.post('/coin/random', awrap('coin_random', req => ({ coin: randomCoin('admin:' + req.admin.id) })));
admin.post('/coin/price', awrap('coin_price', req => { /* fix1288 后台单币改价接口补齐 */
  const b = req.body || {}; const c = coinById(b.coin_id || b.id); if (!c) throw err('虚拟币不存在', 404);
  const price = Math.floor(Number(b.price_cents)); if (!(price > 0) || price > 1e13) throw err('价格须大于 0');
  db.prepare('UPDATE arena_coins SET price_cents=?,updated_at=? WHERE id=?').run(price, now(), c.id);
  return { coin: coinView(coinById(c.id)), msg: '价格已更新' };
}));
admin.post('/random-list', awrap('random_list', req => { /* fix1288 批量随机上新补齐 */
  const count = Math.max(1, Math.min(50, Math.floor(Number((req.body || {}).count)) || 1));
  const coins = []; for (let i = 0; i < count; i++) coins.push(randomCoin('admin:' + req.admin.id));
  return { coins, count: coins.length, msg: '已随机上新 ' + coins.length + ' 个币种' };
}));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  const applied = {};
  for (const k of Object.keys(CFG_DEFAULTS)) {
    if (b[k] != null) {
      let v;
      if (CFG_BOOL.includes(k)) v = b[k] ? 1 : 0;
      else if (k === 'random_listing_prob_bp' || k === 'lev_liq_bp' || k === 'race_bonus_bp')
        v = clampInt(b[k], 0, 10000, CFG_DEFAULTS[k]);
      else if (k === 'normal_limit_bp' || k === 'highvol_limit_bp') v = clampInt(b[k], 100, 100000, CFG_DEFAULTS[k]);
      else if (k === 'lev_max') v = clampInt(b[k], 1, 100, CFG_DEFAULTS[k]);
      else v = clampInt(b[k], 0, 1e13, CFG_DEFAULTS[k]);
      setCfg(k, v); applied[k] = cfgN(k);
    }
  }
  return { applied, config: publicCfg() };
}));
admin.post('/event', awrap('event', req => {
  const b = req.body || {};
  const out = generateEvent('admin:' + req.admin.id, b.coin_id || b.id,
    b.title ? { title: b.title, body: b.body, impact_bp: b.impact_bp } : null);
  if (!out) throw err('无上市币可生成事件');
  checkLiquidations();
  return out;
}));
admin.get('/events', awrap('events', req => ({ items: recentEvents(limitQ(req)) })));
admin.get('/holdings', awrap('holdings', req => {
  const where = ['qty_micro>0'], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.coin_id) { where.push('coin_id=?'); args.push(Number(req.query.coin_id)); }
  const limit = limitQ(req), page = pageQ(req);
  const cond = ' WHERE ' + where.join(' AND ');
  const total = db.prepare('SELECT COUNT(*) c FROM arena_holdings' + cond).get(...args).c;
  const items = db.prepare('SELECT * FROM arena_holdings' + cond + ' ORDER BY qty_micro DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit).map(holdingView);
  return { items, total, page, limit };
}));
admin.get('/leverage', awrap('leverage', req => {
  const where = [], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.coin_id) { where.push('coin_id=?'); args.push(Number(req.query.coin_id)); }
  if (req.query.status) { where.push('status=?'); args.push(String(req.query.status)); }
  const limit = limitQ(req), page = pageQ(req);
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM arena_leverage' + cond).get(...args).c;
  const items = db.prepare('SELECT * FROM arena_leverage' + cond + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit).map(levView);
  return { items, total, page, limit, board: levBoard() };
}));
admin.post('/leverage/action', awrap('leverage_action', req => {
  const b = req.body || {};
  if (!['close', 'liquidate'].includes(b.action)) throw err('action 须为 close/liquidate');
  const l = db.prepare('SELECT * FROM arena_leverage WHERE id=?').get(Number(b.leverage_id || b.id));
  if (!l) throw err('杠杆仓不存在', 404);
  if (l.status !== 'open') throw err('该仓位已结算');
  let out;
  withTxn(() => { out = { leverage: closeLev(l, b.action === 'liquidate' ? 'liquidated' : 'closed', 'admin:' + req.admin.id) }; });
  return out;
}));
admin.get('/races', awrap('races', req => {
  const status = String(req.query.status || '');
  const rows = status
    ? db.prepare('SELECT * FROM arena_races WHERE status=? ORDER BY id DESC LIMIT 50').all(status)
    : db.prepare('SELECT * FROM arena_races ORDER BY id DESC LIMIT 50').all();
  return { items: rows.map(r => raceView(r)) };
}));
admin.post('/race', awrap('race_create', req => {
  const b = req.body || {};
  const minutes = clampInt(b.minutes, 0, 100000, 0);
  if (![3, 5, 10].includes(minutes)) throw err('竞速时长 minutes 须为 3/5/10');
  const entry = Math.floor(Number(b.entry_cents));
  if (!Number.isFinite(entry) || entry <= 0) throw err('报名费 entry_cents 不合法（须为正整数分）');
  const joinSec = clampInt(b.join_sec != null ? b.join_sec : 60, 0, 86400, 60);
  const t = now();
  const starts = b.starts_at ? clampInt(b.starts_at, t, t + 86400 * 1000, t + joinSec * 1000) : t + joinSec * 1000;
  const info = db.prepare(`INSERT INTO arena_races(minutes,entry_cents,status,starts_at,ends_at,created_by,created_at)
    VALUES(?,?,'open',?,?,?,?)`).run(minutes, entry, starts, starts + minutes * 60000,
    'admin:' + req.admin.id, t);
  const race = raceById(Number(info.lastInsertRowid));
  addEvent(0, 'race', minutes + ' 分钟短线竞速开报名',
    '竞速#' + race.id + ' 报名费 ¥' + (entry / 100).toFixed(2) + '，隔离本金场内交易计分（纯虚拟）', 0);
  return { race: raceView(race) };
}));
admin.post('/race/action', awrap('race_action', req => {
  const b = req.body || {};
  const r = raceById(b.race_id || b.id);
  if (!r) throw err('竞速场次不存在', 404);
  const action = String(b.action || '');
  let out;
  if (action === 'start') {
    if (r.status !== 'open') throw err('只有报名中的场次可提前开赛');
    const t = now();
    db.prepare("UPDATE arena_races SET status='running',starts_at=?,ends_at=? WHERE id=? AND status='open'")
      .run(t, t + r.minutes * 60000, r.id);
    out = { race: raceView(raceById(r.id)), action };
  } else if (action === 'settle') {
    if (r.status !== 'running') throw err('只有进行中的场次可结算（报名中请取消退本金）');
    withTxn(() => { out = { race: settleRace(raceById(r.id), 'admin:' + req.admin.id), action }; });
    if (!out.race) throw err('该场次已结算');
  } else if (action === 'cancel') {
    if (!['open', 'running'].includes(r.status)) throw err('该场次已结算/取消');
    withTxn(() => { out = { race: cancelRace(raceById(r.id), 'admin:' + req.admin.id), action }; });
    if (!out.race) throw err('该场次已结算/取消');
  } else throw err('action 须为 start/settle/cancel');
  return out;
}));
admin.get('/race/entries', awrap('race_entries', req => {
  const raceId = Number(req.query.race_id || req.query.id);
  if (!raceId) throw err('请提供 race_id');
  const r = raceById(raceId);
  if (!r) throw err('竞速场次不存在', 404);
  return { race: raceView(r),
    items: raceEntries(raceId).map(e => entryView(e, true)) };
}));
admin.get('/ledger', awrap('ledger', req => {
  const where = [], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.coin_id) { where.push('coin_id=?'); args.push(Number(req.query.coin_id)); }
  if (req.query.type) { where.push('type=?'); args.push(String(req.query.type)); }
  const limit = limitQ(req), page = pageQ(req);
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM arena_ledger' + cond).get(...args).c;
  const items = db.prepare('SELECT * FROM arena_ledger' + cond + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));
admin.get('/audit', awrap('audit', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM arena_audit').get().c;
  const items = db.prepare('SELECT * FROM arena_audit ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(r => ({ ...r, detail: J(r.detail, {}) }));
  return { items, total, page, limit, immutable: true,
    note: '审计不可修改、不可删除（数据库触发器拦截）' };
}));
admin.post('/patrol', awrap('patrol', () => ({ patrol: patrol() })));

module.exports = { userRouter: router, adminRouter: admin, patrol, lazy,
  _test: { buy, sell, levOpen, levClose, raceJoin, raceTrade, tickCoins, traitSettle,
    checkLiquidations, advanceRaces, settleRace, cancelRace, randomCoin, generateEvent,
    maybeRandomList, maybeEvent, coinView, holdingView, levView, raceView, entryView,
    publicCfg, cfgN, setCfg, normTraits } };
