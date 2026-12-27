/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (27) 股票交易执行层（stock2 专用）：手续费 / 交易单位 / T+1 可卖量（lots) / 杠杆利息。
   旧 /api/stock/trade 保持原口径不经本层，避免动既有回归断言；新通道（批量/限价/止盈止损/做空/机器人）全走本层。
   金额一律整数分；价格一律取 market.quote（全站同价）。 */
const db = require('../db');
const { wrapResult, unwrapResult } = require('./idempotency1289');
const market = require('./market');

function settingStr(key, def) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r && r.value !== '' && r.value != null ? String(r.value) : def; }
function settingNum(key, def) { const n = Number(settingStr(key, '')); return Number.isFinite(n) && settingStr(key, '') !== '' ? n : def; }
function setSetting(key, val) { db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(val)); }

/* ================= (1.11) 保证金云端真实结算基础设施 =================
   口径（全通道统一，禁止各路由自创）：
   - stock_accounts.cash_cents = 保证金可用现金（可出金，含已实现盈利）；holdings/shorts.margin_cents = 已占用保证金；
     打新 pending 的 frozen_cents 亦为占用。卖出/平仓所得（保证金释放+盈亏-利息-手续费）>=0 入现金，
     <0 全额记 debt_cents 并冻结（沿用既有现金/负余额拆分，不拿可用现金抵扣）。
   - 全部资金动作走 withTxn（node:sqlite 同步事务；嵌套用 SAVEPOINT，与 wallet.debit/credit 的
     withTxn 同一机制可互相嵌套）：钱包扣款、保证金账户、持仓、成交、流水、幂等记录同事务，
     任一步失败/抛错全回滚，禁止先扣钱包后写账户失败丢钱。
   - 扣现金一律条件更新 UPDATE ... WHERE cash_cents>=? 并检查 changes，防并发双花扣成负数。
   - 幂等：stock_idem(user_id,scope,idem_key) 与结算同事务落库；同 key 重复请求返回原结果
     （附 idempotent:true），不重复结算。前端不传 idem_key 时行为与旧版一致。
   - 流水 stock_margin_ledger：amount_cents 为该分项对净权益（cash-debt）的增减（分，带符号），
     balance_after_cents/debt_after_cents 为整笔结算后的可用现金/负余额，
     equity_after_cents 为逐分项累计的 cash-debt，逐行可对账。 */
function ensureMarginTables() {
  db.exec(`
CREATE TABLE IF NOT EXISTS stock_margin_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, balance_after_cents INTEGER NOT NULL DEFAULT 0,
  debt_after_cents INTEGER NOT NULL DEFAULT 0, equity_after_cents INTEGER NOT NULL DEFAULT 0,
  code_key TEXT DEFAULT '', ref_type TEXT DEFAULT '', ref_id INTEGER DEFAULT 0,
  idem_key TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_margin_ledger_user ON stock_margin_ledger(user_id, id);
CREATE INDEX IF NOT EXISTS idx_margin_ledger_type ON stock_margin_ledger(type, id);
CREATE TABLE IF NOT EXISTS stock_idem (
  user_id INTEGER NOT NULL, scope TEXT NOT NULL, idem_key TEXT NOT NULL,
  result_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, scope, idem_key));
CREATE TABLE IF NOT EXISTS stock_margin_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, position_key TEXT NOT NULL,
  level_bp INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(user_id, position_key, level_bp));
CREATE INDEX IF NOT EXISTS idx_margin_alerts_user ON stock_margin_alerts(user_id, position_key);
`);
  /* 保证金结算依赖的列（与 stock2 迁移同口径，幂等补齐，防只加载 stock 通道时缺列） */
  for (const [table, column, def] of [
    ['stock_accounts', 'trade_frozen', 'INTEGER DEFAULT 0'], ['stock_accounts', 'lev_ack', 'INTEGER DEFAULT 0'],
    ['stock_holdings', 'opened_at', 'INTEGER DEFAULT 0'], ['stock_holdings', 'interest_cents', 'INTEGER DEFAULT 0'],
    ['stock_holdings', 'last_interest_at', 'INTEGER DEFAULT 0'],
  ]) {
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
      if (cols.length && !cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
    } catch {}
  }
}
try { ensureMarginTables(); } catch {}
let spSeq = 0;
function withTxn(fn) {
  if (db.isTransaction) {
    const sp = 'xc_stock_sp_' + (++spSeq);
    db.exec('SAVEPOINT ' + sp);
    try { const r = fn(); db.exec('RELEASE ' + sp); return r; }
    catch (e) { try { db.exec('ROLLBACK TO ' + sp); db.exec('RELEASE ' + sp); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
/* 业务错误：路由层 catch 后按 status/payload 回 JSON；抛出即触发事务回滚 */
function bizError(msg, status, payload) {
  const e = new Error(msg); e.biz = true; e.status = status || 400;
  e.payload = { msg, ...(payload || {}) }; return e;
}
function idemKeyOf(req) {
  const raw = (req && req.body && (req.body.idem_key || req.body.idempotency_key))
    || (req && req.headers && req.headers['idempotency-key']) || '';
  return String(raw).trim().slice(0, 128);
}
function idemGet(uid, scope, key, body) {
  if (!key) return null;
  try {
    const r = db.prepare('SELECT result_json FROM stock_idem WHERE user_id=? AND scope=? AND idem_key=?').get(uid, scope, key);
    if (!r) return null;
    const hit = unwrapResult(JSON.parse(r.result_json || '{}'), body); return { ...hit, idempotent: true };
  } catch (e) {
    if (e && e.code === 'IDEMPOTENCY_CONFLICT') throw bizError(e.message, 409, { code: 'IDEMPOTENCY_CONFLICT' }); /* F-12 冲突明确409不500 */
    return null;
  }
}
function idemPut(uid, scope, key, result, body) {
  if (!key) return;
  db.prepare('INSERT INTO stock_idem(user_id, scope, idem_key, result_json, created_at) VALUES (?,?,?,?,?)')
    .run(uid, scope, key, JSON.stringify(wrapResult(result || {}, body)), Date.now());
}
/* 幂等执行：查缓存→执行→存结果，与 fn 内的资金动作同一事务。
   fn 抛 bizError 时回滚且不存幂等（失败可重试）；成功才落幂等记录。 */
function runIdem(uid, scope, key, fn, body) {
  return withTxn(() => {
    const cached = idemGet(uid, scope, key, body);
    if (cached) return cached;
    const result = fn();
    idemPut(uid, scope, key, result, body);
    return result;
  });
}
/* 条件扣保证金现金：余额不足抛 bizError（调用方事务随之回滚），绝不扣成负数 */
function debitCash(uid, amount, msg) {
  if (!Number.isInteger(amount) || amount < 0) throw bizError('金额不合法（须为非负整数分）');
  if (amount === 0) return;
  const info = db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents-? WHERE user_id=? AND cash_cents>=?').run(amount, uid, amount);
  if (!info.changes) {
    const acc = accountOf(uid);
    throw bizError(msg || ('保证金可用现金不足：可用 ¥' + (((acc && acc.cash_cents) || 0) / 100).toFixed(2) + '，本次需要 ¥' + (amount / 100).toFixed(2)),
      400, { code: 'MARGIN_INSUFFICIENT', available_cents: acc ? acc.cash_cents : 0, need_cents: amount });
  }
}
/* 平仓所得结算：>=0 入保证金现金（盈利可提），<0 记负余额并冻结。返回结算前账户快照供流水对账 */
function settleProceeds(uid, proceeds) {
  const pre = accountOf(uid);
  if (!pre) throw bizError('请先开户');
  let cash = pre.cash_cents, debt = pre.debt_cents;
  if (proceeds >= 0) { const off = Math.min(debt, proceeds); debt -= off; cash += proceeds - off; } /* F-14 卖出所得先抵负余额 */
  else debt += -proceeds;
  db.prepare('UPDATE stock_accounts SET cash_cents=?, debt_cents=?, frozen=? WHERE user_id=?')
    .run(cash, debt, debt > 0 ? 1 : (pre.frozen && pre.debt_cents > 0 ? 0 : pre.frozen), uid);
  return { pre, cash_cents: cash, debt_cents: debt };
}
/* 写保证金流水（须在资金动作同一事务内、账户已更新后调用）。
   entries: [{type, amount_cents, code_key?, ref_type?, ref_id?, note?}]，amount 为净权益增减；
   opts.pre 为结算前账户 {cash_cents,debt_cents}，缺省按分项合计反推（适用于纯现金增减）。 */
function ledger(uid, entries, opts = {}) {
  const acc = accountOf(uid);
  const cashAfter = acc ? acc.cash_cents : 0;
  const debtAfter = acc ? acc.debt_cents : 0;
  const total = entries.reduce((a, e) => a + (e.amount_cents || 0), 0);
  let equity = opts.pre ? (opts.pre.cash_cents - opts.pre.debt_cents) : (cashAfter - debtAfter - total);
  const now = Date.now();
  const stmt = db.prepare(`INSERT INTO stock_margin_ledger(user_id, type, amount_cents, balance_after_cents, debt_after_cents, equity_after_cents, code_key, ref_type, ref_id, idem_key, note, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const e of entries) {
    equity += (e.amount_cents || 0);
    stmt.run(uid, e.type, e.amount_cents || 0, cashAfter, debtAfter, equity,
      e.code_key || opts.code_key || '', e.ref_type || opts.ref_type || '', e.ref_id || opts.ref_id || 0,
      opts.idem_key || '', e.note || opts.note || '', now);
  }
}
const MARGIN_WARN_BP = [5000, 7000]; // 浮亏达保证金 50%/70% 预警（每仓位每档只发一次）
function marginRuleText(S) {
  const s = S || tradeSettings();
  return `开户首存 ≥¥1000（从钱包转入保证金现金）；杠杆 1-${s.lev_max} 倍（后台可配）；买入占用保证金、卖出释放保证金并结算盈亏，`
    + `已实现盈利进入保证金现金后可出金到钱包（出金不得超过可用现金，超额明确报错、不会自动截断）；`
    + `浮亏达保证金 50%/70% 发预警，达 ${(s.lev_maint_bp / 100).toFixed(0)}% 强制平仓，剩余退回保证金现金、不足记负余额冻结交易并影响信誉分；`
    + `杠杆利息按日计提、平仓时扣除，手续费按后台费率收取；全部资金动作有保证金流水可查`;
}
/* 保证金汇总：可用/占用（持仓+做空+打新冻结）/浮盈亏/强平线/规则文案 */
function marginSummary(uid) {
  const S = tradeSettings();
  const acc = accountOf(uid);
  if (!acc) return { has_account: false, available_cents: 0, occupied_cents: 0, floating_pnl_cents: 0, debt_cents: 0, equity_cents: 0, lev_max: S.lev_max, maint_bp: S.lev_maint_bp, warn_bp: MARGIN_WARN_BP, rule: marginRuleText(S) };
  let occHold = 0, floatHold = 0;
  for (const h of db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND shares>0').all(uid)) {
    occHold += h.margin_cents || 0;
    const st = findStock(h.code_key);
    if (st) floatHold += (market.quote(st).price_cents - h.avg_cost_cents) * h.shares;
  }
  let occShort = 0, floatShort = 0, ipoFrozen = 0;
  try {
    for (const s of db.prepare('SELECT * FROM stock_shorts WHERE user_id=?').all(uid)) {
      occShort += s.margin_cents || 0;
      const st = findStock(s.code_key);
      if (st) floatShort += (s.avg_price_cents - market.quote(st).price_cents) * s.shares;
    }
  } catch {}
  try { ipoFrozen = db.prepare("SELECT COALESCE(SUM(frozen_cents),0) s FROM stock_ipo_subs WHERE user_id=? AND status='pending'").get(uid).s; } catch {}
  const occupied = occHold + occShort + ipoFrozen;
  const floating = floatHold + floatShort;
  return {
    has_account: true, available_cents: acc.cash_cents, cash_cents: acc.cash_cents,
    occupied_cents: occupied, occupied_holdings_cents: occHold, occupied_shorts_cents: occShort, ipo_frozen_cents: ipoFrozen,
    floating_pnl_cents: floating, debt_cents: acc.debt_cents || 0, frozen: acc.frozen ? 1 : 0,
    equity_cents: acc.cash_cents + occupied + floating - (acc.debt_cents || 0),
    lev_max: S.lev_max, maint_bp: S.lev_maint_bp, warn_bp: MARGIN_WARN_BP,
    fees: { note: '费用成交时自动扣除并入流水' }, /* v1.23.19 后台调参字段不下发 */
    rule: marginRuleText(S),
  };
}

function tradeSettings() {
  return {
    commission_bp: settingNum('s2_commission_bp', 3),       // 佣金 0.03%，最低 ¥1
    stamp_bp: settingNum('s2_stamp_bp', 5),                 // 印花税 0.05%，仅卖出
    transfer_bp: settingNum('s2_transfer_bp', 1),           // 过户费 0.01%
    /* fix1300 做空开仓手续费与多头买入同口径(佣金+过户,最低¥1,费率0免):
       后台可关(s2_short_fee_on=0),可单独配费率(s2_short_commission_bp/
       s2_short_transfer_bp,缺省 -1=跟随多头 s2_commission_bp/s2_transfer_bp) */
    short_fee_on: settingNum('s2_short_fee_on', 1) === 1,
    short_commission_bp: settingNum('s2_short_commission_bp', -1),
    short_transfer_bp: settingNum('s2_short_transfer_bp', -1),
    lot: { A: Math.max(1, settingNum('s2_lot_a', 100)), US: Math.max(1, settingNum('s2_lot_us', 1)), HK: Math.max(1, settingNum('s2_lot_hk', 1)), GOLD: 1 },
    /* T 模式配置驱动（后台 s2_t_mode 可切 T0/T1，默认 T0=当日买入当日可卖；
       切 T1 后同股当日买入不可当日卖出、次日可卖）。上一轮强制 T1 已作废：
       T0 是站长后台配置的正确行为，不再钳制。可转债/加密在 trade118 仍 T+0，不经本层。 */
    t_mode: settingStr('s2_t_mode', 'T0') === 'T1' ? 'T1' : 'T0',
    lev_max: Math.max(1, Math.min(20, settingNum('s2_lev_max', 10))),
    /* fix1299 杠杆档位随上限走且含上限本身:后台把最高杠杆改成 4/20 时真能选到,
       不再被写死档位表 [1,2,3,5,10] 拦下(max_leverage 预留表单接线) */
    lev_allowed: [...new Set([1, 2, 3, 5, 10, 20].filter(x => x <= Math.max(1, Math.min(20, settingNum('s2_lev_max', 10))))
      .concat(Math.max(1, Math.min(20, settingNum('s2_lev_max', 10)))))].sort((a, b) => a - b),
    /* fix1299 最低交易金额(ops4 股票管控表单):0=不限,买入时校验,卖出不拦(允许退出) */
    min_trade_cents: (() => { try { const o = JSON.parse(settingStr('ops4_stock_settings', '{}') || '{}');
      return Math.max(0, Math.floor(Number(o.min_trade_cents) || 0)); } catch { return 0; } })(),
    lev_maint_bp: Math.max(1, Math.min(10000, settingNum('s2_lev_maint_bp', 8000))), // 浮亏达保证金该比例强平（默认 80%，后台可配）
    lev_rate_bp_day: settingNum('s2_lev_rate_bp_day', 10),  // 借款日利率 0.10%
    batch_max: Math.max(0, Math.floor(settingNum('s2_batch_max', 0))), // 0=不限（默认不限，站长显式设 >0 才拦截）
    sw: {
      trade: settingNum('s2_sw_trade', 1) === 1,
      market: settingNum('s2_sw_market', 1) === 1,
      leverage: settingNum('s2_sw_leverage', 1) === 1,
      short: settingNum('s2_sw_short', 0) === 1,
      ipo: settingNum('s2_sw_ipo', 1) === 1,
      dividend: settingNum('s2_sw_dividend', 1) === 1,
      limit: settingNum('s2_sw_limit', 1) === 1,
      bot: settingNum('s2_sw_bot', 1) === 1,
    },
  };
}
/* 上海时区日期键（T+1 判定口径，与签到 dateStr 同为本地日） */
function dayKey(ts) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts || Date.now()));
}
function feesFor(amountCents, side, S) {
  const s = S || tradeSettings();
  /* fix1299 佣金率设 0 真免佣(后台 fee_rate=0);>0 时最低 ¥1 沿用旧口径 */
  const commission = s.commission_bp > 0 ? Math.max(100, Math.round(amountCents * s.commission_bp / 10000)) : 0;
  const transfer = Math.round(amountCents * s.transfer_bp / 10000);
  const stamp = side === 'sell' ? Math.round(amountCents * s.stamp_bp / 10000) : 0;
  return { commission, transfer, stamp, total: commission + transfer + stamp };
}
/* fix1300 做空开仓手续费:与多头买入 feesFor(amount,'buy') 同口径,
   后台关停或费率设 0 时为 0;单独费率 >=0 时用单独值,否则跟随多头 */
function feesForShort(amountCents, S) {
  const s = S || tradeSettings();
  if (!s.short_fee_on) return { commission: 0, transfer: 0, stamp: 0, total: 0, fee_on: false };
  const commissionBp = s.short_commission_bp >= 0 ? s.short_commission_bp : s.commission_bp;
  const transferBp = s.short_transfer_bp >= 0 ? s.short_transfer_bp : s.transfer_bp;
  const commission = commissionBp > 0 ? Math.max(100, Math.round(amountCents * commissionBp / 10000)) : 0;
  const transfer = transferBp > 0 ? Math.round(amountCents * transferBp / 10000) : 0;
  return { commission, transfer, stamp: 0, total: commission + transfer, fee_on: true,
    commission_bp: commissionBp, transfer_bp: transferBp };
}
function accountOf(uid) { return db.prepare('SELECT * FROM stock_accounts WHERE user_id=?').get(uid); }
function findStock(key) {
  if (key === 'GOLD' || key === 'GOLD:GOLD') return { code: 'GOLD', name: '黄金', market: 'GOLD', sector: '贵金属', base_cents: 61200, real: 1 };
  return market.byCode[key];
}
function keyOf(st) { return st.market === 'GOLD' ? 'GOLD' : st.market + ':' + st.code; }
/* 今日买入量（lots)：T+1 时这部分不可卖；无 lot 记录的历史持仓视为全可卖（兼容旧通道） */
function todayBought(uid, codeKey, leverage) {
  const r = db.prepare('SELECT COALESCE(SUM(shares),0) s FROM stock_lots2 WHERE user_id=? AND code_key=? AND leverage=? AND day_key=?').get(uid, codeKey, leverage, dayKey());
  return r ? r.s : 0;
}
/* T 模式文案与配置一致：预览/成交/config 共用同一口径，禁止各处写死 T+1 */
function tPlusOf(S) { return ((S || tradeSettings()).t_mode === 'T1') ? 1 : 0; }
function tNoteOf(S) {
  return tPlusOf(S)
    ? 'T+1：同股当日买入不可当日卖出，次日可卖；可转债/加密在交易大厅仍 T+0'
    : 'T+0：当日买入当日可卖（后台可切 T+1）；可转债/加密在交易大厅仍 T+0';
}
function sellableOf(uid, h, S) {
  /* 配置驱动：T0 全可卖；T1 只扣当日买入批次，昨日及以前底仓仍可卖，当日新买部分次日解锁。 */
  if (!tPlusOf(S)) return Math.max(0, h.shares);
  return Math.max(0, h.shares - todayBought(uid, h.code_key, h.leverage));
}
function recordLot(uid, codeKey, leverage, shares) {
  db.prepare('INSERT INTO stock_lots2(user_id, code_key, leverage, day_key, shares) VALUES (?,?,?,?,?)').run(uid, codeKey, leverage, dayKey(), shares);
}
/* 杠杆利息：按持仓时长逐日计提（巡检调用 + 卖出/强平前结算），计提额记在持仓行上，卖出时从所得里扣 */
function accrueInterest(h, S) {
  if (!h || h.leverage <= 1) return 0;
  const s = S || tradeSettings();
  const now = Date.now();
  const from = h.last_interest_at || h.opened_at || now;
  const days = Math.max(0, (now - from) / 86400000);
  if (days <= 0) return h.interest_cents || 0;
  const loan = Math.max(0, (h.margin_cents || 0) * (h.leverage - 1)); // 借款额 = 总仓位 - 保证金 = margin*(lev-1)
  const add = Math.floor(loan * (s.lev_rate_bp_day / 10000) * days);
  /* v1.23.60 巡检 20 秒一轮时 add 常 floor 为 0：此时绝不推进时间戳，
   * 否则利息永远累积不起来（杠杆近乎免息）。add>0 才推进，余数时长保留到下轮。 */
  if (add <= 0) return h.interest_cents || 0;
  const total = (h.interest_cents || 0) + add;
  db.prepare('UPDATE stock_holdings SET interest_cents=?, last_interest_at=? WHERE id=?').run(total, now, h.id);
  h.interest_cents = total; h.last_interest_at = now;
  return total;
}
/* 买入执行：现金 -> 保证金（杠杆）/ 全额（现货），扣手续费（从现金另扣）。返回 {ok,msg,...}
   (1.11) 全程事务+条件扣现金+保证金流水；opts.idemKey 幂等（同 key 只成交一次、返回原结果）。 */
function executeBuy(uid, st, shares, leverage, opts = {}) {
  const S = opts.settings || tradeSettings();
  if (!opts.idemBody) opts.idemBody = { side: 'buy', code: keyOf(st), shares, leverage };
  const cachedBuy = idemGet(uid, opts.idemScope || 'stock-trade', opts.idemKey || '', opts.idemBody);
  if (cachedBuy) return cachedBuy;
  const acc0 = accountOf(uid); if (!acc0) return { ok: false, msg: '请先开户' };
  if (acc0.frozen || acc0.debt_cents > 0) return { ok: false, msg: '账户因负余额被冻结' };
  if (acc0.trade_frozen) return { ok: false, msg: '交易权限已被管理员冻结' };
  const q = market.quote(st);
  if (q.suspended) return { ok: false, msg: '该股票已停牌' };
  if (q.limit_up && S.sw.limit) return { ok: false, msg: '已涨停封板，买不进', code: 'LIMIT_UP', limit_up: true };
  const key = keyOf(st);
  const amount = q.price_cents * shares;
  if (S.min_trade_cents > 0 && amount < S.min_trade_cents) {
    return { ok: false, code: 'MIN_TRADE', msg: '单笔买入金额低于后台最低交易金额 ¥' + (S.min_trade_cents / 100).toFixed(2) };
  }
  const margin = Math.ceil(amount / leverage);
  const fees = feesFor(amount, 'buy', S);
  try {
    return runIdem(uid, opts.idemScope || 'stock-trade', opts.idemKey || '', () => {
      const pre = accountOf(uid);
      if (!pre || pre.frozen || pre.debt_cents > 0 || pre.trade_frozen) throw bizError('账户已被冻结');
      debitCash(uid, margin + fees.total, '股票账户现金不足（需保证金 ¥' + (margin / 100).toFixed(2) + ' + 手续费 ¥' + (fees.total / 100).toFixed(2) + '，可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '）');
      const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=?').get(uid, key, leverage);
      let holdingId;
      if (ex) {
        accrueInterest(ex, S); /* v1.23.60 加仓前先结算旧仓利息，防新保证金被追溯计息 */
        const totalShares = ex.shares + shares;
        const avg = Math.round((ex.avg_cost_cents * ex.shares + amount) / totalShares);
        db.prepare('UPDATE stock_holdings SET shares=?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?').run(totalShares, avg, margin, ex.id);
        holdingId = ex.id;
      } else {
        const info = db.prepare('INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents, opened_at, last_interest_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(uid, key, shares, q.price_cents, leverage, margin, Date.now(), Date.now());
        holdingId = Number(info.lastInsertRowid);
      }
      recordLot(uid, key, leverage, shares);
      const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(uid, key, opts.sideLabel || 'buy', shares, q.price_cents, amount, leverage, (opts.note || '') + (fees.total ? ` · 手续费 ¥${(fees.total / 100).toFixed(2)}（佣金 ¥${(fees.commission / 100).toFixed(2)}/过户 ¥${(fees.transfer / 100).toFixed(2)}）` : ''), Date.now());
      const entries = [{ type: 'buy_margin', amount_cents: -margin, note: `买入占用保证金 ${st.name || key} ${shares}股 ${leverage}倍` }];
      if (fees.total) entries.push({ type: 'fee', amount_cents: -fees.total, note: `买入手续费（佣金 ¥${(fees.commission / 100).toFixed(2)}/过户 ¥${(fees.transfer / 100).toFixed(2)}）` });
      ledger(uid, entries, { pre, code_key: key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: opts.idemKey || '' });
      market.bumpUserVol(); // 成交量累加立即可见（失效5秒缓存）
      return { ok: true, price_cents: q.price_cents, amount_cents: amount, margin_cents: margin, fees, holding_id: holdingId, cash_cents: accountOf(uid).cash_cents, t_mode: S.t_mode, t_plus: tPlusOf(S), today_bought: todayBought(uid, key, leverage), t_note: tNoteOf(S), t1_note: tNoteOf(S) };
    }, opts.idemBody);
  } catch (e) { if (e.biz) return { ok: false, msg: e.payload.msg, ...e.payload }; throw e; }
}
/* 卖出执行：结算保证金+盈亏-利息-手续费；T 模式按后台配置（T0 当日可卖/T1 当日买入次日解锁，
   止盈止损/限价同口径，系统强平走 liquidateHolding 独立通道）。
   (1.11) 事务内重读持仓+条件更新防双卖；所得入保证金现金（盈利可提）或记负余额冻结；流水分项落账。 */
function executeSell(uid, h, shares, opts = {}) {
  const S = opts.settings || tradeSettings();
  if (!opts.idemBody) opts.idemBody = { side: 'sell', holding_id: h.id, code: h.code_key, shares };
  const cachedSell = idemGet(uid, opts.idemScope || 'stock-trade', opts.idemKey || '', opts.idemBody);
  if (cachedSell) return cachedSell;
  const acc0 = accountOf(uid); if (!acc0) return { ok: false, msg: '请先开户' };
  const st = findStock(h.code_key); if (!st) return { ok: false, msg: '股票不存在' };
  const q = market.quote(st);
  if (q.suspended) return { ok: false, msg: '该股票已停牌' };
  if (q.limit_down && S.sw.limit && !opts.bypassLimit) return { ok: false, msg: '已跌停封板，卖不出', code: 'LIMIT_DOWN', limit_down: true };
  try {
    return runIdem(uid, opts.idemScope || 'stock-trade', opts.idemKey || '', () => {
      const cur = db.prepare('SELECT * FROM stock_holdings WHERE id=? AND user_id=?').get(h.id, uid);
      if (!cur || shares > cur.shares) throw bizError('持仓不足');
      const sellable = sellableOf(uid, cur, S);
      if (shares > sellable) throw bizError(`T+1：同股当日买入不可当日卖出，今日买入的 ${cur.shares - sellable} 股次日才可卖，当前可卖 ${sellable} 股（可转债/加密在交易大厅仍 T+0）`, 400, { code: 'T_PLUS_1', sellable, today_bought: cur.shares - sellable, t_plus: 1 });
      accrueInterest(cur, S);
      const amount = q.price_cents * shares;
      const fees = feesFor(amount, 'sell', S);
      const pnl = (q.price_cents - cur.avg_cost_cents) * shares;
      const marginBack = Math.round(cur.margin_cents * shares / cur.shares);
      const interestPart = Math.round((cur.interest_cents || 0) * shares / cur.shares);
      /* (v1.11) 股票盈利税：净盈利（盈亏-利息-手续费>0）按全站统一税率（默认20%）扣税入保证金结算 */
      const netPnl = pnl - interestPart - fees.total;
      const taxInfo = netPnl > 0 ? require('./tax').taxOn(netPnl) : { tax_cents: 0, rate_bp: require('./tax').taxRateBp() };
      const profitTax = taxInfo.tax_cents;
      const proceeds = marginBack + netPnl - profitTax;
      let info;
      if (cur.shares === shares) info = db.prepare('DELETE FROM stock_holdings WHERE id=? AND shares=?').run(cur.id, shares);
      else info = db.prepare('UPDATE stock_holdings SET shares=shares-?, margin_cents=margin_cents-?, interest_cents=interest_cents-? WHERE id=? AND shares>=?').run(shares, marginBack, interestPart, cur.id, shares);
      if (!info.changes) throw bizError('持仓不足');
      const { pre } = settleProceeds(uid, proceeds);
      const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(uid, cur.code_key, opts.sideLabel || 'sell', shares, q.price_cents, amount, cur.leverage, netPnl - profitTax, (opts.note || '') + (profitTax ? ` · 盈利税 ¥${(profitTax / 100).toFixed(2)}（税前盈利 ¥${(netPnl / 100).toFixed(2)}，税率 ${(taxInfo.rate_bp / 100).toFixed(0)}%）` : '') + ` · 手续费 ¥${(fees.total / 100).toFixed(2)}（佣金/印花/过户）` + (interestPart ? ` · 杠杆利息 ¥${(interestPart / 100).toFixed(2)}` : ''), Date.now());
      const entries = [{ type: 'sell_release', amount_cents: marginBack, note: `卖出释放保证金 ${st.name || cur.code_key} ${shares}股` }];
      if (pnl) entries.push({ type: 'sell_pnl', amount_cents: pnl, note: pnl > 0 ? '卖出已实现盈利（入保证金现金，可出金）' : '卖出已实现亏损（扣保证金）' });
      if (interestPart) entries.push({ type: 'interest', amount_cents: -interestPart, note: '杠杆利息扣除' });
      if (fees.total) entries.push({ type: 'fee', amount_cents: -fees.total, note: '卖出手续费（佣金/印花/过户）' });
      if (profitTax) { entries.push({ type: 'profit_tax', amount_cents: -profitTax, note: `股票盈利税（税前 ¥${(netPnl / 100).toFixed(2)} × ${(taxInfo.rate_bp / 100).toFixed(0)}%）` }); require('./tax').recordTax(uid, 'stock_profit', String(tinfo.lastInsertRowid), netPnl, profitTax, taxInfo.rate_bp); }
      ledger(uid, entries, { pre, code_key: cur.code_key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: opts.idemKey || '' });
      const acc = accountOf(uid);
      market.bumpUserVol();
      return { ok: true, price_cents: q.price_cents, pnl_cents: netPnl - profitTax, gross_pnl_cents: netPnl, profit_tax_cents: profitTax, tax_rate_bp: taxInfo.rate_bp, proceeds_cents: proceeds, fees, interest_cents: interestPart, cash_cents: acc.cash_cents, debt_cents: acc.debt_cents };
    }, opts.idemBody);
  } catch (e) { if (e.biz) return { ok: false, msg: e.payload.msg, ...e.payload }; throw e; }
}

/* 强平一笔多头持仓（整仓）：事务内删除持仓+结算所得+成交+流水+通知+信誉扣分。
   所得 = 保证金 + 浮盈亏 - 应计利息；>=0 退回保证金现金，<0 记负余额冻结。 */
function liquidateHolding(uid, holdingId, opts = {}) {
  return withTxn(() => {
    const h = db.prepare('SELECT * FROM stock_holdings WHERE id=? AND user_id=?').get(holdingId, uid);
    if (!h || h.shares <= 0) return null;
    const st = findStock(h.code_key);
    const q = st ? market.quote(st) : { price_cents: opts.price_cents || 0 };
    const price = opts.price_cents != null ? opts.price_cents : q.price_cents;
    accrueInterest(h, opts.settings);
    const pnl = (price - h.avg_cost_cents) * h.shares;
    const interest = h.interest_cents || 0;
    const proceeds = h.margin_cents + pnl - interest;
    const info = db.prepare('DELETE FROM stock_holdings WHERE id=? AND shares=?').run(h.id, h.shares);
    if (!info.changes) return null;
    const { pre, debt_cents } = settleProceeds(uid, proceeds);
    const S = opts.settings || tradeSettings();
    const note = opts.note || `⚠️ 强制平仓：浮亏达保证金 ${(S.lev_maint_bp / 100).toFixed(0)}%`;
    const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(uid, h.code_key, 'liquidate', h.shares, price, Math.max(0, proceeds), h.leverage, pnl - interest, note, Date.now());
    const entries = [{ type: 'liquidate_release', amount_cents: h.margin_cents, note: `强平释放保证金 ${st ? st.name : h.code_key}` }];
    if (pnl) entries.push({ type: 'liquidate_pnl', amount_cents: pnl, note: '强平盈亏（扣保证金）' });
    if (interest) entries.push({ type: 'interest', amount_cents: -interest, note: '强平扣除杠杆利息' });
    ledger(uid, entries, { pre, code_key: h.code_key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid) });
    try { db.prepare('DELETE FROM stock_margin_alerts WHERE user_id=? AND position_key=?').run(uid, 'holding:' + h.id); } catch {}
    const name = st ? st.name : h.code_key;
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid,
      opts.alertText || `⚠️ 强平通知：${name} 杠杆仓位浮亏达保证金 ${(S.lev_maint_bp / 100).toFixed(0)}%，已强制平仓，盈亏 ¥${((pnl - interest) / 100).toFixed(2)}${proceeds >= 0 ? '，剩余保证金 ¥' + (proceeds / 100).toFixed(2) + ' 已退回保证金现金' : ''}${debt_cents > 0 ? '，账户负余额 ¥' + (debt_cents / 100).toFixed(2) + '，已冻结交易，请从钱包还款' : ''}`, Date.now());
    if (opts.creditPenalty !== false) { try { require('./credit').changeScore(uid, -30, '杠杆仓位被强制平仓（' + name + '）'); } catch {} }
    return { code_key: h.code_key, name, shares: h.shares, price_cents: price, pnl_cents: pnl - interest, proceeds_cents: proceeds, debt_cents };
  });
}
/* 强平一笔做空仓位（整仓买回）：口径同多头，所得 = 保证金 + 做空盈亏 */
function liquidateShort(uid, shortId, opts = {}) {
  return withTxn(() => {
    let s; try { s = db.prepare('SELECT * FROM stock_shorts WHERE id=? AND user_id=?').get(shortId, uid); } catch { return null; }
    if (!s) return null;
    const st = findStock(s.code_key);
    const price = opts.price_cents != null ? opts.price_cents : (st ? market.quote(st).price_cents : s.avg_price_cents);
    const pnl = (s.avg_price_cents - price) * s.shares;
    const proceeds = s.margin_cents + pnl;
    const info = db.prepare('DELETE FROM stock_shorts WHERE id=?').run(s.id);
    if (!info.changes) return null;
    const { pre, debt_cents } = settleProceeds(uid, proceeds);
    const S = opts.settings || tradeSettings();
    const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(uid, s.code_key, 'liquidate', s.shares, price, Math.max(0, proceeds), s.leverage, pnl, opts.note || `⚠️ 做空强制平仓：浮亏达保证金 ${(S.lev_maint_bp / 100).toFixed(0)}%`, Date.now());
    const entries = [{ type: 'liquidate_release', amount_cents: s.margin_cents, note: `做空强平释放保证金 ${st ? st.name : s.code_key}` }];
    if (pnl) entries.push({ type: 'liquidate_pnl', amount_cents: pnl, note: '做空强平盈亏（扣保证金）' });
    ledger(uid, entries, { pre, code_key: s.code_key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid) });
    try { db.prepare('DELETE FROM stock_margin_alerts WHERE user_id=? AND position_key=?').run(uid, 'short:' + s.id); } catch {}
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid,
      `⚠️ 强平通知：${st ? st.name : s.code_key} 做空仓位浮亏达保证金 ${(S.lev_maint_bp / 100).toFixed(0)}%，已强制买回平仓，盈亏 ¥${(pnl / 100).toFixed(2)}${debt_cents > 0 ? '，账户负余额 ¥' + (debt_cents / 100).toFixed(2) + '，已冻结交易，请从钱包还款' : ''}`, Date.now());
    if (opts.creditPenalty !== false) { try { require('./credit').changeScore(uid, -30, '做空仓位被强制平仓（' + (st ? st.name : s.code_key) + '）'); } catch {} }
    return { code_key: s.code_key, shares: s.shares, price_cents: price, pnl_cents: pnl, proceeds_cents: proceeds, debt_cents };
  });
}
/* 预警：浮亏达保证金 50%/70% 各发一次 wallet_alerts（stock_margin_alerts 唯一键防重复轰炸；
   直接跳到 70% 只发 70% 一条并同时标记 50% 已发）。返回是否新发。 */
function marginWarn(uid, positionKey, name, marginCents, pnlCents, S) {
  if (!marginCents || pnlCents >= 0) return false;
  const lossBp = Math.floor(-pnlCents * 10000 / marginCents);
  const level = lossBp >= 7000 ? 7000 : lossBp >= 5000 ? 5000 : 0;
  if (!level || level >= S.lev_maint_bp) return false;
  let sent = false;
  withTxn(() => {
    for (const lv of MARGIN_WARN_BP.filter(x => x <= level)) {
      const info = db.prepare('INSERT OR IGNORE INTO stock_margin_alerts(user_id, position_key, level_bp, created_at) VALUES (?,?,?,?)').run(uid, positionKey, lv, Date.now());
      if (lv === level && info.changes) sent = true;
    }
    if (sent) {
      db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid,
        `⚠️ 保证金预警：${name} 浮亏已达保证金 ${(lossBp / 100).toFixed(1)}%（预警线 ${level / 100}%，强平线 ${(S.lev_maint_bp / 100).toFixed(0)}%），浮亏 ¥${(pnlCents / 100).toFixed(2)}，请及时补保证金或减仓`, Date.now());
    }
  });
  return sent;
}
/* 保证金风控巡检（单用户）：杠杆多头 + 做空仓位计提利息、50%/70% 预警、达强平线强制平仓。
   现货多头（1 倍、全额保证金）不强平。触发口径：浮亏 pnl（不含应计利息）达保证金 maint_bp。 */
function checkMarginRisk(uid, opts = {}) {
  const S = opts.settings || tradeSettings();
  const acc = accountOf(uid); if (!acc) return { liquidated: [], warned: 0 };
  const liquidated = []; let warned = 0;
  const holdings = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND leverage>1 AND shares>0').all(uid);
  for (const h of holdings) {
    accrueInterest(h, S);
    const st = findStock(h.code_key); if (!st) continue;
    const q = market.quote(st);
    const pnl = (q.price_cents - h.avg_cost_cents) * h.shares;
    if (h.margin_cents > 0 && pnl <= -Math.floor(h.margin_cents * S.lev_maint_bp / 10000)) {
      const r = liquidateHolding(uid, h.id, { settings: S, price_cents: q.price_cents });
      if (r) liquidated.push(r);
    } else if (marginWarn(uid, 'holding:' + h.id, st.name, h.margin_cents, pnl, S)) warned++;
  }
  let shorts = [];
  try { shorts = db.prepare('SELECT * FROM stock_shorts WHERE user_id=?').all(uid); } catch {}
  for (const s of shorts) {
    const st = findStock(s.code_key); if (!st) continue;
    const q = market.quote(st);
    const pnl = (s.avg_price_cents - q.price_cents) * s.shares;
    if (s.margin_cents > 0 && pnl <= -Math.floor(s.margin_cents * S.lev_maint_bp / 10000)) {
      const r = liquidateShort(uid, s.id, { settings: S, price_cents: q.price_cents });
      if (r) liquidated.push(r);
    } else if (marginWarn(uid, 'short:' + s.id, st.name + '（做空）', s.margin_cents, pnl, S)) warned++;
  }
  return { liquidated, warned };
}

module.exports = { tradeSettings, settingStr, settingNum, setSetting, dayKey, feesFor, feesForShort, accountOf, findStock, keyOf, todayBought, sellableOf, tPlusOf, tNoteOf, recordLot, accrueInterest, executeBuy, executeSell,
  ensureMarginTables, withTxn, bizError, idemKeyOf, idemGet, idemPut, runIdem, debitCash, settleProceeds, ledger,
  MARGIN_WARN_BP, marginRuleText, marginSummary, liquidateHolding, liquidateShort, marginWarn, checkMarginRisk };
