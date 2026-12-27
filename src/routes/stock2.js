/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (27) 股票系统升级（挂载 /api/stock2）：限价委托 / 止盈止损 / 批量买入 / 手续费与 T+1（经 utils/stock-trade 执行层）/
   做空 / 打新 / 分红 / AI 炒股机器人 / 全站巡检（强平+利息+挂单触发+机器人决策）。
   红线：行情与控盘只来自 market 引擎（整只股/整板块，全站同价）；机器人盈亏只由策略+行情决定，无任何按人/按类倾向设置。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const market = require('../utils/market');
const T = require('../utils/stock-trade');
const { idemMiddleware } = require('../utils/idempotency1289');

const router = express.Router();
router.use(auth);

/* ---------- 迁移：新表与新列（幂等） ---------- */
function addCol(table, column, def) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (cols.length && !cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  } catch {}
}
addCol('stock_accounts', 'trade_frozen', 'INTEGER DEFAULT 0');
addCol('stock_accounts', 'lev_ack', 'INTEGER DEFAULT 0');
addCol('stock_holdings', 'opened_at', 'INTEGER DEFAULT 0');
addCol('stock_holdings', 'interest_cents', 'INTEGER DEFAULT 0');
addCol('stock_holdings', 'last_interest_at', 'INTEGER DEFAULT 0');
addCol('stock_bias', 'mode', "TEXT DEFAULT ''");
addCol('stock_bias', 'fixed_cents', 'INTEGER DEFAULT 0');
addCol('stock_bots', 'last_tick_at', 'INTEGER DEFAULT 0');
addCol('stock_shorts', 'borrow_code', "TEXT DEFAULT ''");
addCol('stock_shorts', 'borrow_qty', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS stock_lots2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  leverage INTEGER DEFAULT 1, day_key TEXT NOT NULL, shares INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_lots2 ON stock_lots2(user_id, code_key, day_key);
CREATE TABLE IF NOT EXISTS stock_orders2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  side TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'limit',   -- limit / tp / sl
  trigger_cents INTEGER NOT NULL, shares INTEGER NOT NULL, leverage INTEGER DEFAULT 1,
  holding_id INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'open',  -- open/filled/cancelled
  idem_key TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER NOT NULL, filled_at INTEGER DEFAULT 0, fill_price_cents INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_orders2_user ON stock_orders2(user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders2_idem ON stock_orders2(user_id, idem_key) WHERE idem_key!='';
CREATE TABLE IF NOT EXISTS stock_shorts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  shares INTEGER NOT NULL, avg_price_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1,
  margin_cents INTEGER DEFAULT 0, interest_cents INTEGER DEFAULT 0, last_interest_at INTEGER DEFAULT 0, opened_at INTEGER NOT NULL,
  borrow_code TEXT DEFAULT '', borrow_qty INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_custom (
  code TEXT NOT NULL, market TEXT NOT NULL, name TEXT NOT NULL, sector TEXT DEFAULT '科技',
  base_cents INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(market, code));
CREATE TABLE IF NOT EXISTS stock_ipos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code_key TEXT NOT NULL, name TEXT NOT NULL,
  issue_cents INTEGER NOT NULL, allot_bp INTEGER DEFAULT 2000, status TEXT NOT NULL DEFAULT 'open', -- open/settled
  created_at INTEGER NOT NULL, settled_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_ipo_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ipo_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  shares INTEGER NOT NULL, frozen_cents INTEGER NOT NULL, won_shares INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_dividends (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code_key TEXT NOT NULL, per_share_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned', created_at INTEGER NOT NULL, executed_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, strategy TEXT NOT NULL,
  capital_cents INTEGER NOT NULL, cash_cents INTEGER NOT NULL,
  scope_type TEXT NOT NULL DEFAULT 'all', scope_value TEXT DEFAULT '',
  tp_pct REAL DEFAULT 20, sl_pct REAL DEFAULT 10, allow_leverage INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',  -- running/paused/closed_tp/closed_sl/closed_user/closed_expired/frozen
  started_at INTEGER NOT NULL, ends_at INTEGER DEFAULT 0, last_action_at INTEGER DEFAULT 0, last_tick_at INTEGER DEFAULT 0, closed_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_bot_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  shares INTEGER NOT NULL, avg_cost_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1, margin_cents INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS stock_bot_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  side TEXT NOT NULL, shares INTEGER NOT NULL, price_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
  pnl_cents INTEGER DEFAULT 0, reason TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_bot_equity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, equity_cents INTEGER NOT NULL, created_at INTEGER NOT NULL);
`);
/* 自定义标的灌入行情引擎 */
try { db.prepare('SELECT * FROM stock_custom').all().forEach(r => market.addCustomStock(r)); } catch {}

const FX_NOTE = '美股/港股标的按固定演示汇率折算为钱包币结算（美股 ×7.10、港股 ×0.92，仅演示口径，盈亏以后端账本为准）';
const FX = { US: 7.10, HK: 0.92 };
function notify(uid, text) { try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, Date.now()); } catch {} }
function audit(uid, action, detail) { try { db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?)').run(uid, '-', action, 0, 0, 0, detail || '', Date.now()); } catch {} }

/* ---------- 公开配置（前端渲染用） ---------- */
router.get('/config', (req, res) => { /* v1.23.18 只下发前端必要字段，强平/担保/日息等敏感参数服务端保留 */
  const S = T.tradeSettings();
  const pub={sw:S.sw,lot:S.lot,lev_allowed:S.lev_allowed,lev_max:S.lev_max,t_mode:S.t_mode,t_plus:T.tPlusOf(S),t_note:T.tNoteOf(S),t1_note:T.tNoteOf(S),short_fee_on:S.short_fee_on,fee_note:'手续费成交时自动扣除并入流水;做空开仓手续费与买入同口径(后台可关)'};
  /* 开关关也 200 返回状态（前端据 sw 提示未开启），绝不 404 让用户以为股票不存在；
     sw 顶层镜像一份，兼容只读 cfg.sw 的旧前端形状。 */
  res.json({ settings: pub, sw: S.sw, enabled: { short: !!S.sw.short, ipo: !!S.sw.ipo, bot: !!S.sw.bot },
    fx_note: FX_NOTE, lev_ack: (T.accountOf(req.userId) || {}).lev_ack ? 1 : 0 });
});
router.post('/lev-ack', (req, res) => {
  db.prepare('UPDATE stock_accounts SET lev_ack=1 WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});

/* ---------- 市价交易（新通道：带手续费/T+1/单位校验） ---------- */
function lotCheck(st, shares, S) {
  const lot = S.lot[st.market] || 1;
  if (shares % lot !== 0) return `${st.market === 'A' ? 'A股' : '该市场'}按 ${lot} 股为一手，数量需为 ${lot} 的整数倍`;
  return '';
}
router.post('/trade', idemMiddleware('stock2:trade'), (req, res) => {
  const S = T.tradeSettings();
  if (!S.sw.trade) return res.status(403).json({ msg: '交易系统已被管理员关闭' });
  const acc = T.accountOf(req.userId); if (!acc) return res.status(400).json({ msg: '请先开户' });
  const side0 = req.body.side === 'sell' ? 'sell' : 'buy';
  if (acc.trade_frozen) return res.status(403).json({ msg: '交易权限已被管理员冻结' });
  if (acc.frozen && side0 !== 'sell') return res.status(403).json({ msg: '账户因负余额被冻结，只能卖出平仓或先还款解冻' }); /* F-14 冻结可卖仓还债 */
  const st = T.findStock(String(req.body.code_key || '')); if (!st) return res.status(404).json({ msg: '股票不存在' });
  const side = req.body.side === 'sell' ? 'sell' : 'buy';
  const shares = Math.floor(Number(req.body.shares) || 0);
  const _levRaw = Number(req.body.leverage == null ? 1 : req.body.leverage);
  if (!Number.isFinite(_levRaw) || _levRaw < 1 || _levRaw > S.lev_max) return res.status(400).json({ msg: '杠杆倍数不合法（1-' + S.lev_max + '，可选 ' + S.lev_allowed.join('/') + '），不会静默钳制' }); /* fix1302 */
  const leverage = Math.floor(_levRaw);
  if (shares <= 0) return res.status(400).json({ msg: '数量不对' });
  if (leverage > 1) {
    if (!S.sw.leverage) return res.status(403).json({ msg: '杠杆功能已被管理员关闭' });
    if (!S.lev_allowed.includes(leverage)) return res.status(400).json({ msg: '杠杆倍数只可选 ' + S.lev_allowed.join('/') });
    if (!acc.lev_ack) return res.status(400).json({ msg: '首次使用杠杆需先确认风险提示', need_lev_ack: true });
  }
  /* (28) ⑤ 股票风控人脸校验：高倍杠杆开仓（买入）且账号已录入人脸 → 必须先过服务端人脸核验（purpose=stock 的一次性 ticket）；
     核验失败拦截交易 + 告警 + 邮件通知。未录入人脸的账号不拦截（无从核验），仅按既有风控走。 */
  if (side === 'buy' && leverage >= 1) {
    try {
      const face = require('./face');
      const levGate = face.fsetNum('face_stock_lev', 5);
      if (face.fOn('face_master_on') && face.fOn('face_stock_on') && wallet.tradeFaceEffective(req.userId) && leverage >= levGate && face.hasTemplate(req.userId)) { /* (v1.23.3) 交易人脸关则密码直接买 */
        const ticket = String(req.body.face_ticket || req.headers['x-face-ticket'] || '');
        if (!ticket) return res.status(400).json({ code: 'FACE_REQUIRED', msg: `高倍杠杆（≥${levGate} 倍）开仓需先完成人脸核验` });
        if (!face.consumeTicket(ticket, req.userId, 'stock')) {
          face.audit(req.userId, 'stock_guard', 'fail:BAD_TICKET', req);
          try { require('../utils/sec24').alert('face_stock', '股票人脸核验凭证无效，交易已拦截：用户 ' + req.userId, { userId: req.userId, ip: req.ip }); } catch {}
          try { require('./email').notifyUser(req.userId, '交易风控提醒', '你的一笔高倍杠杆开仓因人脸核验未通过被拦截。如非本人操作请尽快检查账号安全。', true); } catch {}
          return res.status(403).json({ code: 'FACE_INVALID', msg: '人脸核验未通过，交易已拦截' });
        }
        face.audit(req.userId, 'stock_guard', 'ok', req);
      }
    } catch {}
  }
  const lc = lotCheck(st, shares, S); if (lc) return res.status(400).json({ msg: lc });
  const idemKey = T.idemKeyOf(req);
  if (side === 'buy') {
    const pw = wallet.verifyPayAuth(req.userId, market.quote(st).price_cents * shares, req); // 股票买入验支付密码
    if (!pw.ok) return wallet.payAuthFail(res, pw);
    /* fix1300 成交(stock_idem 同事务)+xc 幂等结果同一外层事务提交 */
    const r = T.withTxn(() => { const rr = T.executeBuy(req.userId, st, shares, leverage, { settings: S, idemKey });
      if (rr.ok) req.idemTxnFinalize(rr, 200); return rr; });
    return r.ok ? res.json(r) : res.status(400).json({ msg: r.msg, code: r.code, available_cents: r.available_cents });
  }
  const cachedSell = T.idemGet(req.userId, 'stock-trade', idemKey); // 卖光后重放仍返回原结果
  if (cachedSell) { req.idemTxnFinalize(cachedSell, 200); return res.json(cachedSell); }
  const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=?').get(req.userId, T.keyOf(st), leverage)
    || db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? ORDER BY leverage LIMIT 1').get(req.userId, T.keyOf(st));
  if (!h) return res.status(400).json({ msg: '没有该持仓' });
  const r = T.withTxn(() => { const rr = T.executeSell(req.userId, h, shares, { settings: S, idemKey });
    if (rr.ok) req.idemTxnFinalize(rr, 200); return rr; }); /* fix1300 同事务 */
  return r.ok ? res.json(r) : res.status(400).json({ msg: r.msg, code: r.code, sellable: r.sellable, today_bought: r.today_bought, t_mode: S.t_mode, t_plus: T.tPlusOf(S) });
});

/* ---------- 批量买入：逐单幂等、逐只回执、已成单不回滚 ---------- */
router.post('/batch-buy', idemMiddleware('stock2:batch-buy'), (req, res) => { /* fix1301 与市价交易同口径 xc 幂等：同键同参回放、异参 409 */
  const S = T.tradeSettings();
  if (!S.sw.trade) return res.status(403).json({ msg: '交易系统已被管理员关闭' });
  const acc = T.accountOf(req.userId); if (!acc) return res.status(400).json({ msg: '请先开户' });
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ msg: '没有选择股票' });
  for (const it of items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return res.status(400).json({ msg: '批量买入条目不合法' });
    const bad = (v) => v != null && (!Number.isInteger(Number(v)) || Number(v) <= 0 || typeof v === 'boolean' || Array.isArray(v));
    if (bad(it.amount_cents) || bad(it.shares) || (!it.amount_cents && !it.shares)) return res.status(400).json({ msg: '批量买入数量/金额必须为正整数' });
  }
  if (S.batch_max > 0 && items.length > S.batch_max) return res.status(400).json({ msg: `单次批量上限 ${S.batch_max} 只` });
  const leverage = Math.max(1, Math.min(S.lev_max, Math.floor(Number(req.body.leverage) || 1)));
  if (leverage > 1 && !acc.lev_ack) return res.status(400).json({ msg: '首次使用杠杆需先确认风险提示', need_lev_ack: true });
  const batchId = String(req.body.batch_id || T.idemKeyOf(req) || ''); /* fix1301 无 batch_id 时用 xc 幂等键派生逐只键，旧客户端只带头/体幂等键也不重复成交 */
  { // 批量买入整单验一次支付密码（按各只名义金额估算总额）
    let totalEst = 0;
    for (const it of items) { const st0 = T.findStock(String(it.code_key || '')); if (!st0) continue;
      totalEst += it.amount_cents ? Math.floor(Number(it.amount_cents) || 0) : market.quote(st0).price_cents * Math.max(0, Math.floor(Number(it.shares) || 0)); }
    const pw = wallet.verifyPayAuth(req.userId, totalEst, req);
    if (!pw.ok) return wallet.payAuthFail(res, pw);
  }
  const results = [];
  for (const it of items) {
    const st = T.findStock(String(it.code_key || ''));
    if (!st) { results.push({ code_key: it.code_key, ok: false, msg: '股票不存在' }); continue; }
    const key = T.keyOf(st);
    const occ = items.slice(0, items.indexOf(it)).filter(x => { const s0 = T.findStock(String((x || {}).code_key || '')); return s0 && T.keyOf(s0) === key; }).length;
    const idem = batchId ? `batch:${batchId}:${key}` + (occ ? ':' + occ : '') : '';
    const idemBody = { side: 'buy', code: key, shares: Math.floor(Number(it.shares) || 0), amount_cents: Math.floor(Number(it.amount_cents) || 0), leverage };
    if (idem) {
      let done = null;
      try { done = T.idemGet(req.userId, 'stock-batch', idem, idemBody); }
      catch (e) { return res.status(e.status || 409).json({ ok: false, code: 409, msg: e.message }); } /* fix1301 同 batch 键异参 409，不静默跳过 */
      done = done || db.prepare('SELECT id FROM stock_trades WHERE user_id=? AND instr(note,?)>0').get(req.userId, `idem:${idem}`);
      if (done) { results.push({ code_key: key, ok: true, msg: '已成交（幂等跳过）', idempotent: true }); continue; }
    }
    let shares = Math.floor(Number(it.shares) || 0);
    if (!shares && it.amount_cents) { const q = market.quote(st); shares = Math.floor(Math.floor(Number(it.amount_cents)) / q.price_cents); }
    const lot = S.lot[st.market] || 1;
    shares = Math.floor(shares / lot) * lot;
    if (shares <= 0) { results.push({ code_key: key, ok: false, msg: '数量不足一手或金额太小' }); continue; }
    const r = T.executeBuy(req.userId, st, shares, leverage, { settings: S, idemKey: idem, idemScope: 'stock-batch', idemBody, note: '批量买入' + (idem ? ` idem:${idem}` : '') });
    results.push(r.ok ? { code_key: key, ok: true, shares, price_cents: r.price_cents, margin_cents: r.margin_cents } : { code_key: key, ok: false, msg: r.msg });
  }
  const success = results.filter(r => r.ok).length;
  const out = { ok: success > 0, results, success, total: results.length, ...(success ? {} : { msg: '批量买入全部未成交，见逐只回执' }) };
  if (success) req.idemTxnFinalize(out, 200); /* fix1301 至少一单成交才落 xc done；全失败 ok:false 释放占位可同键重试 */
  res.json(out);
});

/* ---------- 限价委托 + 止盈止损 ---------- */
router.get('/orders', (req, res) => {
  res.json(db.prepare('SELECT * FROM stock_orders2 WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId));
});
router.post('/orders', idemMiddleware('stock2:orders'), (req, res) => { /* fix1301 限价/止盈止损委托统一 xc 幂等 */
  const S = T.tradeSettings();
  const st = T.findStock(String(req.body.code_key || '')); if (!st) return res.status(404).json({ msg: '股票不存在' });
  const kind = ['limit', 'tp', 'sl'].includes(req.body.kind) ? req.body.kind : 'limit';
  const side = kind === 'limit' ? (req.body.side === 'sell' ? 'sell' : 'buy') : 'sell';
  const trigger = Math.floor(Number(req.body.trigger_cents) || 0);
  const shares = Math.floor(Number(req.body.shares) || 0);
  const leverage = Math.max(1, Math.min(S.lev_max, Math.floor(Number(req.body.leverage) || 1)));
  if (trigger <= 0 || shares <= 0) return res.status(400).json({ msg: '触发价与数量必填' });
  let holdingId = 0;
  if (kind !== 'limit') {
    const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? ORDER BY leverage LIMIT 1').get(req.userId, T.keyOf(st));
    if (!h) return res.status(400).json({ msg: '没有该持仓，无法设置止盈止损' });
    holdingId = h.id;
  }
  if (kind === 'limit' && side === 'buy') { // 限价买入委托下单时验密，巡检触发成交不再验（已授权）
    const pw = wallet.verifyPayAuth(req.userId, Math.ceil(trigger * shares / leverage), req);
    if (!pw.ok) return wallet.payAuthFail(res, pw);
  }
  const idem = T.idemKeyOf(req); /* fix1301 头/体三字段已由中间件统一，旧 APK 只带头键也认 */
  if (idem) { const ex = db.prepare('SELECT * FROM stock_orders2 WHERE user_id=? AND idem_key=?').get(req.userId, idem);
    if (ex) {
      if (ex.code_key !== T.keyOf(st) || ex.side !== side || ex.kind !== kind || ex.trigger_cents !== trigger || ex.shares !== shares || ex.leverage !== leverage)
        return res.status(409).json({ ok: false, code: 409, msg: '幂等键已用于不同参数，请刷新后重试' }); /* fix1301 同键异参 409 */
      const replay = { ok: true, order: ex, idempotent: true }; req.idemTxnFinalize(replay, 200); return res.json(replay);
    } }
  const created = T.withTxn(() => {
    const info = db.prepare('INSERT INTO stock_orders2(user_id, code_key, side, kind, trigger_cents, shares, leverage, holding_id, idem_key, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(req.userId, T.keyOf(st), side, kind, trigger, shares, leverage, holdingId, idem, Date.now());
    return db.prepare('SELECT * FROM stock_orders2 WHERE id=?').get(Number(info.lastInsertRowid));
  });
  const out1301 = { ok: true, order: created, t_mode: S.t_mode, t_plus: T.tPlusOf(S), t_note: T.tPlusOf(S) ? (side === 'sell' ? 'T+1：当日买入部分次日才可卖，委托触发时未解锁会保留到次日再触发' : 'T+1：成交当日不可卖出，次日可卖') : 'T+0：成交当日即可卖出', t1_note: T.tPlusOf(S) ? (side === 'sell' ? 'T+1：当日买入部分次日才可卖，委托触发时未解锁会保留到次日再触发' : 'T+1：成交当日不可卖出，次日可卖') : 'T+0：成交当日即可卖出' };
  req.idemTxnFinalize(out1301, 200); res.json(out1301);
});
router.post('/orders/:id/cancel', idemMiddleware(req => 'stock2:order-cancel:' + String(req.params.id || '')), (req, res) => { /* fix1301 撤单统一 xc 幂等（按委托分域） */
  const o = db.prepare('SELECT * FROM stock_orders2 WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!o) return res.status(404).json({ msg: '委托不存在' });
  if (o.status === 'cancelled') { const replay = { ok: true, idempotent: true, msg: '该委托已撤销' }; req.idemTxnFinalize(replay, 200); return res.json(replay); } /* fix1301 重复撤单回放成功，不重复动作 */
  if (o.status !== 'open') return res.status(400).json({ msg: '该委托已结束' });
  const upd = db.prepare("UPDATE stock_orders2 SET status='cancelled' WHERE id=? AND status='open'").run(o.id);
  if (!upd.changes) { const cur = db.prepare('SELECT status FROM stock_orders2 WHERE id=?').get(o.id);
    if (cur && cur.status === 'cancelled') { const replay = { ok: true, idempotent: true, msg: '该委托已撤销' }; req.idemTxnFinalize(replay, 200); return res.json(replay); }
    return res.status(400).json({ msg: '该委托已结束' }); }
  const out = { ok: true }; req.idemTxnFinalize(out, 200); res.json(out);
});

/* 普通做空统一走融券监管券源（与 trade118 /credit/short 同一监管口径）：
   t118_credit_on/global_off 总闸、单标的 paused、券源可用量（裸卖空关闭时）、
   占用/释放 t118_borrow_stock.borrowed_qty。券源表未建时按默认总量建行。 */
function t118Cfg(key, dflt) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('t118_' + key);
    const n = r ? Number(r.value) : NaN; return Number.isFinite(n) && r.value !== '' ? n : dflt; } catch { return dflt; }
}
function borrowCodeOf(st) { return st.market === 'GOLD' ? '' : 'S:' + st.market + ':' + st.code; }
function planStockBorrow(st, shares) {
  const code = borrowCodeOf(st);
  if (!code) return { code: '', qty: 0 };
  if (!t118Cfg('credit_on', 1) || t118Cfg('credit_global_off', 0))
    throw T.bizError('融券业务已暂停（监管关闭），普通做空同步暂停', 403);
  db.exec(`CREATE TABLE IF NOT EXISTS t118_borrow_stock(code TEXT PRIMARY KEY, total_qty REAL DEFAULT 0,
    borrowed_qty REAL DEFAULT 0, paused INTEGER DEFAULT 0, margin_ratio_bp INTEGER DEFAULT -1, updated_at INTEGER)`);
  let b = db.prepare('SELECT * FROM t118_borrow_stock WHERE code=?').get(code);
  if (!b) { db.prepare('INSERT INTO t118_borrow_stock(code,total_qty,borrowed_qty,paused,margin_ratio_bp,updated_at) VALUES(?,?,0,0,-1,?)')
      .run(code, Math.max(0, t118Cfg('credit_borrow_total_qty', 100000)), Date.now());
    b = db.prepare('SELECT * FROM t118_borrow_stock WHERE code=?').get(code); }
  if (b.paused) throw T.bizError('该标的融券已被监管暂停，普通做空同步暂停', 403);
  const available = b.total_qty - b.borrowed_qty;
  if (!t118Cfg('credit_naked_on', 0) && shares > available)
    throw T.bizError('券源不足：可借 ' + Math.max(0, available) + ' 股，申请 ' + shares + ' 股（裸卖空当前关闭）');
  return { code, qty: shares, available_qty: Math.max(0, available) };
}
function commitStockBorrow(plan) {
  if (!plan || !plan.code || !plan.qty) return;
  db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=borrowed_qty+?,updated_at=? WHERE code=?').run(plan.qty, Date.now(), plan.code);
}
function releaseStockBorrow(code, qty) {
  if (!code || !(qty > 0)) return;
  try { db.prepare('UPDATE t118_borrow_stock SET borrowed_qty=MAX(0,borrowed_qty-?),updated_at=? WHERE code=?').run(qty, Date.now(), code); } catch {}
}

/* ---------- 做空（借券卖出 -> 买回平仓），独立开关默认关 ---------- */
router.get('/shorts', (req, res) => { /* 开关关也 200 返回已有仓位（可平仓），未开启状态由 /config 的 sw.short 明示 */
  const S = T.tradeSettings();
  const rows = db.prepare('SELECT * FROM stock_shorts WHERE user_id=? ORDER BY id DESC').all(req.userId).map(s => {
    const st = T.findStock(s.code_key); const q = st ? market.quote(st) : null;
    const pnl = q ? (s.avg_price_cents - q.price_cents) * s.shares : 0;
    const t1Locked = T.tPlusOf(S) === 1 && T.dayKey(s.opened_at) === T.dayKey();
    return { ...s, name: st ? st.name : s.code_key, price_cents: q ? q.price_cents : 0, pnl_cents: pnl, t_mode: S.t_mode, t_plus: T.tPlusOf(S), can_close: !t1Locked, close_label: t1Locked ? 'T+1 明日可平' : '买回平仓' };
  });
  res.json(rows);
});
router.post('/short/open', idemMiddleware('stock2:short-open'), (req, res) => {
  const S = T.tradeSettings();
  if (!S.sw.short) return res.status(403).json({ msg: '做空功能未开启' });
  const acc = T.accountOf(req.userId); if (!acc) return res.status(400).json({ msg: '请先开户' });
  if (acc.trade_frozen || acc.frozen) return res.status(403).json({ msg: '账户被冻结' });
  const st = T.findStock(String(req.body.code_key || '')); if (!st) return res.status(404).json({ msg: '股票不存在' });
  const shares = Math.floor(Number(req.body.shares) || 0);
  const leverage = Math.max(1, Math.min(S.lev_max, Math.floor(Number(req.body.leverage) || 1)));
  if (shares <= 0) return res.status(400).json({ msg: '数量不对' });
  /* 做空整手校验（与买入 lotCheck 同口径）：A股 100 股整数倍，101 股拦截；
     旧版做空漏校验可开任意股数，与买入/融券券源口径不一致。 */
  const lc = lotCheck(st, shares, S); if (lc) return res.status(400).json({ msg: '做空' + lc, code: 'LOT_SIZE', lot: S.lot[st.market] || 1 });
  const q = market.quote(st);
  if (q.suspended) return res.status(400).json({ msg: '该股票已停牌' });
  /* fix1299 做空开仓同样受后台最高杠杆/最低交易金额管控(此前只钳制不校验档位) */
  if (leverage > 1 && !S.sw.leverage) return res.status(403).json({ msg: '杠杆功能已被管理员关闭' });
  if (!S.lev_allowed.includes(leverage)) return res.status(400).json({ msg: '杠杆倍数只可选 ' + S.lev_allowed.join('/') });
  if (S.min_trade_cents > 0 && q.price_cents * shares < S.min_trade_cents) {
    return res.status(400).json({ code: 'MIN_TRADE', msg: '单笔金额低于后台最低交易金额 ¥' + (S.min_trade_cents / 100).toFixed(2) });
  }
  const margin = Math.ceil(q.price_cents * shares / leverage);
  /* fix1300 做空开仓手续费与多头买入同口径(佣金+过户/最低¥1),后台可关可单独配费率 */
  const fees = T.feesForShort(q.price_cents * shares, S);
  const pw = wallet.verifyPayAuth(req.userId, margin + fees.total, req); // 做空开仓扣保证金+手续费验支付密码
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  try {
    const r = T.runIdem(req.userId, 'stock-short-open', T.idemKeyOf(req), () => {
      const pre = T.accountOf(req.userId);
      if (!pre || pre.trade_frozen || pre.frozen) throw T.bizError('账户被冻结', 403);
      const borrowPlan = planStockBorrow(st, shares); // 监管券源校验（事务内，失败全回滚）
      T.debitCash(req.userId, margin + fees.total, '保证金不足：可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '，需保证金 ¥' + (margin / 100).toFixed(2) + (fees.total ? ' + 手续费 ¥' + (fees.total / 100).toFixed(2) : ''));
      const info = db.prepare('INSERT INTO stock_shorts(user_id, code_key, shares, avg_price_cents, leverage, margin_cents, last_interest_at, opened_at, borrow_code, borrow_qty) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(req.userId, T.keyOf(st), shares, q.price_cents, leverage, margin, Date.now(), Date.now(), borrowPlan.code, borrowPlan.qty);
      commitStockBorrow(borrowPlan);
      const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, note, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(req.userId, T.keyOf(st), 'short_open', shares, q.price_cents, q.price_cents * shares, leverage,
          '做空开仓（借券卖出）' + (fees.total ? ` · 手续费 ¥${(fees.total / 100).toFixed(2)}（佣金 ¥${(fees.commission / 100).toFixed(2)}/过户 ¥${(fees.transfer / 100).toFixed(2)}）` : ''), Date.now());
      const entries = [{ type: 'short_margin', amount_cents: -margin, note: `做空开仓占用保证金 ${st.name} ${shares}股 ${leverage}倍` }];
      if (fees.total) entries.push({ type: 'fee', amount_cents: -fees.total, note: `做空开仓手续费（佣金 ¥${(fees.commission / 100).toFixed(2)}/过户 ¥${(fees.transfer / 100).toFixed(2)}）` });
      T.ledger(req.userId, entries,
        { pre, code_key: T.keyOf(st), ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: T.idemKeyOf(req) });
      const out = { ok: true, id: Number(info.lastInsertRowid), margin_cents: margin, amount_cents: q.price_cents * shares, fees, fee_cents: fees.total, price_cents: q.price_cents, cash_cents: T.accountOf(req.userId).cash_cents };
      req.idemTxnFinalize(out, 200); /* fix1300 保证金+手续费+建仓+幂等结果同事务 */
      return out;
    }, req.body);
    req.idemTxnFinalize(r, 200); /* 命中 stock_idem 缓存时补落 xc done(单语句,无资金动作) */
    res.json(r);
  } catch (e) { if (e.biz) return res.status(e.status || 400).json(e.payload); throw e; }
});
router.post('/short/close', idemMiddleware(req => 'stock2:short-close:' + String((req.body || {}).id || '')), (req, res) => {
  try {
    const r = T.runIdem(req.userId, 'stock-short-close', T.idemKeyOf(req), () => {
      const s = db.prepare('SELECT * FROM stock_shorts WHERE id=? AND user_id=?').get(Number(req.body.id), req.userId);
      if (!s) throw T.bizError('做空仓位不存在', 404);
      if (T.tPlusOf() === 1 && T.dayKey(s.opened_at) === T.dayKey()) throw T.bizError('T+1：当日开仓的做空不可当日平仓，次日可平（系统强平不受此限）', 400, { code: 'T_PLUS_1', t_plus: 1 });
      const st = T.findStock(s.code_key); const q = market.quote(st);
      const pnl = (s.avg_price_cents - q.price_cents) * s.shares;
      const proceeds = s.margin_cents + pnl;
      const info = db.prepare('DELETE FROM stock_shorts WHERE id=?').run(s.id);
      if (!info.changes) throw T.bizError('做空仓位不存在', 404);
      releaseStockBorrow(s.borrow_code, s.borrow_qty || s.shares); // 平仓归还券源
      const { pre } = T.settleProceeds(req.userId, proceeds);
      const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(req.userId, s.code_key, 'short_close', s.shares, q.price_cents, q.price_cents * s.shares, s.leverage, pnl, '做空平仓（买回）', Date.now());
      const entries = [{ type: 'short_release', amount_cents: s.margin_cents, note: `做空平仓释放保证金 ${st ? st.name : s.code_key}` }];
      if (pnl) entries.push({ type: 'short_pnl', amount_cents: pnl, note: pnl > 0 ? '做空已实现盈利（入保证金现金，可出金）' : '做空已实现亏损（扣保证金）' });
      T.ledger(req.userId, entries, { pre, code_key: s.code_key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: T.idemKeyOf(req) });
      try { db.prepare('DELETE FROM stock_margin_alerts WHERE user_id=? AND position_key=?').run(req.userId, 'short:' + s.id); } catch {}
      const acc = T.accountOf(req.userId);
      const out = { ok: true, pnl_cents: pnl, proceeds_cents: proceeds, cash_cents: acc.cash_cents, debt_cents: acc.debt_cents };
      req.idemTxnFinalize(out, 200); /* fix1300 平仓结算+幂等结果同事务 */
      return out;
    }, req.body);
    req.idemTxnFinalize(r, 200);
    res.json(r);
  } catch (e) { if (e.biz) return res.status(e.status || 400).json(e.payload); throw e; }
});

/* ---------- 打新（用户侧：列表/申购/我的申购） ---------- */
router.get('/ipos', (req, res) => {
  const on = !!T.tradeSettings().sw.ipo;
  const list = db.prepare('SELECT * FROM stock_ipos ORDER BY id DESC LIMIT 30').all();
  const mine = db.prepare('SELECT * FROM stock_ipo_subs WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  res.json({ list, mine, enabled: on, note: on ? '' : '打新功能当前未开启（后台股票管控中心可开）' });
});
router.post('/ipos/:id/subscribe', idemMiddleware(req => 'stock2:ipo-subscribe:' + req.params.id), (req, res) => {
  const S = T.tradeSettings();
  if (!S.sw.ipo) return res.status(403).json({ msg: '打新功能已被管理员关闭' });
  const ipo = db.prepare('SELECT * FROM stock_ipos WHERE id=?').get(Number(req.params.id));
  const shares = Math.floor(Number(req.body.shares) || 0);
  if (shares <= 0) return res.status(400).json({ msg: '申购数量不对' });
  const frozen = ipo ? ipo.issue_cents * shares : 0;
  const pw = wallet.verifyPayAuth(req.userId, frozen, req); // 打新申购冻结资金验支付密码
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  try {
    const r = T.runIdem(req.userId, 'stock-ipo-subscribe', T.idemKeyOf(req), () => {
      const cur = db.prepare('SELECT * FROM stock_ipos WHERE id=?').get(Number(req.params.id));
      if (!cur || cur.status !== 'open') throw T.bizError('该新股不在申购期');
      const pre = T.accountOf(req.userId); if (!pre) throw T.bizError('请先开户');
      T.debitCash(req.userId, frozen, '股票账户现金不足：可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '，申购需冻结 ¥' + (frozen / 100).toFixed(2));
      const info = db.prepare('INSERT INTO stock_ipo_subs(ipo_id, user_id, shares, frozen_cents, created_at) VALUES (?,?,?,?,?)').run(cur.id, req.userId, shares, frozen, Date.now());
      T.ledger(req.userId, [{ type: 'ipo_freeze', amount_cents: -frozen, note: `打新申购冻结 ${cur.name} ${shares}股` }],
        { pre, code_key: cur.code_key, ref_type: 'stock_ipo_sub', ref_id: Number(info.lastInsertRowid), idem_key: T.idemKeyOf(req) });
      const out = { ok: true, frozen_cents: frozen, sub_id: Number(info.lastInsertRowid), cash_cents: T.accountOf(req.userId).cash_cents };
      req.idemTxnFinalize(out, 200); /* fix1300 冻结+申购+幂等结果同事务 */
      return out;
    }, req.body);
    req.idemTxnFinalize(r, 200);
    res.json(r);
  } catch (e) { if (e.biz) return res.status(e.status || 400).json(e.payload); throw e; }
});

/* ================= (27) AI 炒股机器人 =================
   资金隔离：委托资金从钱包划入机器人独立资金池（stock_bots.cash_cents），只动池内钱与池内持仓，
   绝不触碰手动仓/杠杆保证金。盈亏只由策略规则 + 行情引擎决定；后台只有全站统一策略参数，无按人/按类倾向设置。 */
const STRAT_CN = { steady: '稳健型', balanced: '均衡型', aggressive: '激进型', dca: '定投型', rotation: '套利轮动型' };
function botSettings() {
  return {
    max_capital_cents: Math.max(0, Math.floor(T.settingNum('s2_bot_max_capital_cents', 0))), // 0=不限（默认不限）
    freq_min: { steady: T.settingNum('s2_bot_freq_steady', 30), balanced: T.settingNum('s2_bot_freq_balanced', 15), aggressive: T.settingNum('s2_bot_freq_aggressive', 5), dca: T.settingNum('s2_bot_freq_dca', 60), rotation: T.settingNum('s2_bot_freq_rotation', 20) },
    enabled: { steady: T.settingNum('s2_bot_on_steady', 1) === 1, balanced: T.settingNum('s2_bot_on_balanced', 1) === 1, aggressive: T.settingNum('s2_bot_on_aggressive', 1) === 1, dca: T.settingNum('s2_bot_on_dca', 1) === 1, rotation: T.settingNum('s2_bot_on_rotation', 1) === 1 },
    pos_cap_bp: { steady: 3000, balanced: 5000, aggressive: 8000, dca: 10000, rotation: 6000 }, // 单标的仓位上限（占池权益 bp）
    def_tp: { steady: 8, balanced: 15, aggressive: 25, dca: 30, rotation: 18 },
    def_sl: { steady: 5, balanced: 8, aggressive: 12, dca: 15, rotation: 10 },
  };
}
function botPositions(botId) { return db.prepare('SELECT * FROM stock_bot_positions WHERE bot_id=? AND shares>0').all(botId); }
function botEquity(bot) {
  let eq = bot.cash_cents;
  for (const p of botPositions(bot.id)) { const st = T.findStock(p.code_key); if (st) eq += p.margin_cents + (market.quote(st).price_cents - p.avg_cost_cents) * p.shares; }
  return eq;
}
function botBuy(bot, st, budgetCents, leverage, reason) {
  const q = market.quote(st);
  if (q.suspended || budgetCents < q.price_cents) return null;
  const shares = Math.floor(budgetCents / (q.price_cents / leverage)) ;
  const useShares = Math.max(0, Math.floor(shares));
  if (useShares <= 0) return null;
  const amount = q.price_cents * useShares;
  const margin = Math.ceil(amount / leverage);
  if (margin > bot.cash_cents) return null;
  const _bi = db.prepare('UPDATE stock_bots SET cash_cents=cash_cents-? WHERE id=? AND cash_cents>=?').run(margin, bot.id, margin); if (!_bi.changes) return null;
  bot.cash_cents -= margin;
  const key = T.keyOf(st);
  const ex = db.prepare('SELECT * FROM stock_bot_positions WHERE bot_id=? AND code_key=? AND leverage=?').get(bot.id, key, leverage);
  if (ex) {
    const tot = ex.shares + useShares;
    db.prepare('UPDATE stock_bot_positions SET shares=?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?').run(tot, Math.round((ex.avg_cost_cents * ex.shares + amount) / tot), margin, ex.id);
  } else {
    db.prepare('INSERT INTO stock_bot_positions(bot_id, user_id, code_key, shares, avg_cost_cents, leverage, margin_cents) VALUES (?,?,?,?,?,?,?)').run(bot.id, bot.user_id, key, useShares, q.price_cents, leverage, margin);
  }
  db.prepare('INSERT INTO stock_bot_trades(bot_id, user_id, code_key, side, shares, price_cents, amount_cents, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(bot.id, bot.user_id, key, 'buy', useShares, q.price_cents, amount, reason, Date.now());
  market.bumpUserVol();
  return { shares: useShares, price_cents: q.price_cents };
}
function botTodayBought(botId, codeKey, leverage) {
  /* 机器人独立池同走后台 T 模式：T1 时以当日 buy 流水为批次（上海日界），卖出只动昨日及以前底仓；T0 全可卖。 */
  const start = (() => { const k = T.dayKey(); return Date.parse(k + 'T00:00:00+08:00'); })();
  const r = db.prepare("SELECT COALESCE(SUM(shares),0) s FROM stock_bot_trades WHERE bot_id=? AND code_key=? AND side='buy' AND created_at>=?").get(botId, codeKey, start);
  return r ? r.s : 0;
}
function botSellable(botId, pos) {
  if (T.tPlusOf() === 0) return Math.max(0, pos.shares);
  return Math.max(0, pos.shares - botTodayBought(botId, pos.code_key, pos.leverage));
}
function botSell(bot, pos, shares, reason) {
  shares = Math.min(shares, botSellable(bot.id, pos)); // T1 当日买入部分不卖；T0 全可卖（配置驱动）
  if (shares <= 0) return null;
  const st = T.findStock(pos.code_key); if (!st) return null;
  const q = market.quote(st);
  const pnl = (q.price_cents - pos.avg_cost_cents) * shares;
  const marginBack = Math.round(pos.margin_cents * shares / pos.shares);
  const proceeds = marginBack + pnl;
  db.prepare('UPDATE stock_bots SET cash_cents=cash_cents+? WHERE id=?').run(Math.max(0, proceeds), bot.id);
  bot.cash_cents += Math.max(0, proceeds);
  if (shares >= pos.shares) db.prepare('DELETE FROM stock_bot_positions WHERE id=?').run(pos.id);
  else db.prepare('UPDATE stock_bot_positions SET shares=shares-?, margin_cents=margin_cents-? WHERE id=?').run(shares, marginBack, pos.id);
  db.prepare('INSERT INTO stock_bot_trades(bot_id, user_id, code_key, side, shares, price_cents, amount_cents, pnl_cents, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(bot.id, bot.user_id, pos.code_key, 'sell', shares, q.price_cents, q.price_cents * shares, pnl, reason, Date.now());
  market.bumpUserVol();
  return { pnl_cents: pnl, price_cents: q.price_cents };
}
function botLiquidateAll(bot, reason) { for (const p of botPositions(bot.id)) botSell(bot, p, p.shares, reason); }
function botSettle(bot, status) {
  return T.withTxn(() => {
    const cur = db.prepare('SELECT * FROM stock_bots WHERE id=?').get(bot.id);
    if (!cur || !['running', 'paused', 'frozen'].includes(cur.status)) return { settled_cents: 0, pnl_cents: 0 };
    Object.assign(bot, cur);
    botLiquidateAll(bot, status === 'closed_tp' ? '达到止盈目标，清仓结算' : status === 'closed_sl' ? '触及止损底线，清仓结算' : status === 'closed_expired' ? '运行周期到期，清仓结算' : '用户清仓赎回');
    const locked = botPositions(bot.id).filter(p => botSellable(bot.id, p) < p.shares);
    if (locked.length) return { settled_cents: 0, pnl_cents: 0, blocked_t1: true, code: 'T_PLUS_1', t_plus: 1,
      locked_positions: locked.map(p => ({ code_key: p.code_key, shares: p.shares, sellable: botSellable(bot.id, p) })),
      msg: 'T+1：机器人当日买入的股票次日才可卖，已卖出可卖底仓，剩余持仓次日再清仓结算，资金未提前赎回' };
    const back = bot.cash_cents;
    db.prepare("UPDATE stock_bots SET status=?, cash_cents=0, closed_at=? WHERE id=?").run(status, Date.now(), bot.id);
    if (back > 0) wallet.credit(bot.user_id, back, 'stock_bot_out', 0, '', `AI 机器人（${STRAT_CN[bot.strategy] || bot.strategy}）结算赎回`);
    const pnl = back - bot.capital_cents;
    notify(bot.user_id, `🤖 AI 机器人已结算：${STRAT_CN[bot.strategy] || bot.strategy}，赎回 ¥${(back / 100).toFixed(2)}，累计盈亏 ${pnl >= 0 ? '+' : ''}¥${(pnl / 100).toFixed(2)}（模拟演示）`);
    return { settled_cents: back, pnl_cents: pnl };
  });
}
function botScopeStocks(bot) {
  let list = market.STOCKS;
  if (bot.scope_type === 'stock' && bot.scope_value) list = list.filter(s => (s.market + ':' + s.code) === bot.scope_value || s.code === bot.scope_value);
  else if (bot.scope_type === 'industry' && bot.scope_value) list = list.filter(s => s.sector === bot.scope_value);
  else if (bot.scope_type === 'watchlist') {
    const keys = db.prepare('SELECT stock_key FROM stock_watch WHERE user_id=?').all(bot.user_id).map(r => r.stock_key);
    list = list.filter(s => keys.includes(s.market + ':' + s.code) || keys.includes('GOLD'));
  }
  return list.filter(s => s.market !== 'GOLD');
}
/* 单次决策周期：返回本轮动作数。决策因子 = 涨跌幅/5日趋势/量能代理 + 策略内确定性随机偏差（bot.id+动作计数做种） */
function botTick(bot, force) {
  const BS = botSettings();
  if (bot.status !== 'running') return 0;
  const now = Date.now();
  const freqMs = (BS.freq_min[bot.strategy] || 15) * 60000;
  if (!force && bot.last_tick_at && now - bot.last_tick_at < freqMs) return 0;
  db.prepare('UPDATE stock_bots SET last_tick_at=? WHERE id=?').run(now, bot.id);
  bot.last_tick_at = now;
  if (bot.ends_at && now > bot.ends_at) { botSettle(bot, 'closed_expired'); return 1; }
  const eq = botEquity(bot);
  db.prepare('INSERT INTO stock_bot_equity(bot_id, equity_cents, created_at) VALUES (?,?,?)').run(bot.id, eq, now);
  if (bot.sl_pct > 0 && eq <= bot.capital_cents * (1 - bot.sl_pct / 100)) { botSettle(bot, 'closed_sl'); return 1; }
  if (bot.tp_pct > 0 && eq >= bot.capital_cents * (1 + bot.tp_pct / 100)) { botSettle(bot, 'closed_tp'); return 1; }
  const pool = botScopeStocks(bot);
  if (!pool.length) return 0;
  // 决策扫描池上限 240 只（按成交额代理量取头部）：避免全池 5000+ 只逐个算趋势拖垮巡检，口径确定性、全站一致
  const scanPool = pool.length > 240 ? pool.map(s => ({ s, tp: market.turnoverProxy(s, s.base_cents).turnover_cents })).sort((a, b) => b.tp - a.tp).slice(0, 240).map(x => x.s) : pool;
  const seed = crypto.createHash('md5').update(bot.id + ':' + Math.floor(now / 60000) + ':' + db.prepare('SELECT COUNT(*) c FROM stock_bot_trades WHERE bot_id=?').get(bot.id).c).digest();
  const rnd = seed[0] / 255; // 策略内随机偏差（同一分钟同状态可复现）
  const positions = botPositions(bot.id);
  const capBp = BS.pos_cap_bp[bot.strategy] || 5000;
  const maxPerStock = Math.floor(eq * capBp / 10000);
  let acted = 0;
  const tryBuy = (st, budget, reason, lev) => { if (budget >= 100) { const r = botBuy(bot, st, budget, lev || 1, reason); if (r) acted++; } };
  if (bot.strategy === 'steady') {
    for (const p of positions) { const st = T.findStock(p.code_key); if (!st) continue; const q = market.quote(st); const pnlPct = (q.price_cents - p.avg_cost_cents) / p.avg_cost_cents * 100; if (pnlPct >= 4) { botSell(bot, p, p.shares, '稳健止盈：浮盈达 4% 落袋'); acted++; } else if (pnlPct <= -3) { botSell(bot, p, Math.ceil(p.shares / 2), '稳健减仓：浮亏近止损线先减半'); acted++; } }
    if (!acted && bot.cash_cents > eq * 0.3) {
      const calm = scanPool.map(s => market.quote(s)).filter(q => q.change_pct >= -2 && q.change_pct <= 1 && !q.suspended).sort((a, b) => Math.abs(a.change_pct) - Math.abs(b.change_pct))[0];
      if (calm) tryBuy(T.findStock(calm.market + ':' + calm.code), Math.min(maxPerStock, Math.floor(eq * 0.1)), '稳健建仓：低波动标的小仓位分批买入');
    }
  } else if (bot.strategy === 'balanced' || bot.strategy === 'rotation') {
    const qs = scanPool.map(s => ({ st: s, q: market.quote(s) })).filter(x => !x.q.suspended);
    const trend = x => { const cs = market.candlesTF(x.st, 'day', 6); if (cs.length < 6) return 0; const ma = cs.slice(-5).reduce((a, c) => a + c.close, 0) / 5; return (x.q.price_cents - ma) / ma * 100; };
    if (bot.strategy === 'rotation' && positions.length) {
      const weakest = positions.map(p => { const st = T.findStock(p.code_key); return { p, t: st ? trend({ st, q: market.quote(st) }) : 0 }; }).sort((a, b) => a.t - b.t)[0];
      const strongest = qs.map(x => ({ ...x, t: trend(x) })).sort((a, b) => b.t - a.t)[0];
      if (weakest && strongest && weakest.t < 0 && trend(strongest) > 0.5) { botSell(bot, weakest.p, weakest.p.shares, '板块轮动：卖出弱势标的'); acted++; tryBuy(strongest.st, Math.min(maxPerStock, Math.floor(eq * 0.15)), '板块轮动：切换至强势标的'); }
    } else {
      for (const p of positions) { const st = T.findStock(p.code_key); if (!st) continue; const t = trend({ st, q: market.quote(st) }); if (t < -0.5) { botSell(bot, p, p.shares, '趋势转弱：跌破 5 日均线减仓离场'); acted++; } }
      if (!acted) { const up = qs.map(x => ({ ...x, t: trend(x) })).filter(x => x.t > 0.3).sort((a, b) => b.t - a.t)[0]; if (up) tryBuy(up.st, Math.min(maxPerStock, Math.floor(eq * 0.15)), '趋势跟随：站上 5 日均线加仓'); }
    }
  } else if (bot.strategy === 'aggressive') {
    for (const p of positions) { const st = T.findStock(p.code_key); if (!st) continue; const q = market.quote(st); const pnlPct = (q.price_cents - p.avg_cost_cents) / p.avg_cost_cents * 100; if (pnlPct <= -6) { botSell(bot, p, p.shares, '快速止损：浮亏达 6% 立即离场'); acted++; } else if (pnlPct >= 10) { botSell(bot, p, p.shares, '强势止盈：浮盈达 10% 落袋'); acted++; } }
    if (!acted) {
      const hotList = scanPool.map(s => market.quote(s)).filter(q => q.change_pct > 2 && !q.suspended).sort((a, b) => b.change_pct - a.change_pct);
      const hot = hotList[Math.floor(rnd * 2)] || hotList[0];
      if (hot) tryBuy(T.findStock(hot.market + ':' + hot.code), Math.min(maxPerStock, Math.floor(eq * 0.3)), '追逐强势：板块领涨标的跟进', bot.allow_leverage && T.tradeSettings().sw.leverage ? 2 : 1);
    }
  } else if (bot.strategy === 'dca') {
    const budget = Math.min(bot.cash_cents, Math.floor(bot.capital_cents / 10));
    const startIdx = Math.floor(rnd * Math.min(pool.length, 8));
    let target = null;
    for (let k = 0; k < Math.min(pool.length, 60); k++) { const s = pool[(startIdx + k) % pool.length]; if (market.quote(s).price_cents <= budget) { target = s; break; } }
    if (target) tryBuy(target, budget, '定投买入：固定周期固定金额，忽略短期涨跌');
  }
  if (acted) db.prepare('UPDATE stock_bots SET last_action_at=? WHERE id=?').run(now, bot.id);
  return acted;
}

router.get('/bots/config', (req, res) => { const BS = botSettings(); const on = !!T.tradeSettings().sw.bot; res.json({ enabled: on, note: on ? '' : 'AI 机器人功能当前未开启（后台股票管控中心可开）', strategies: Object.keys(STRAT_CN).map(k => ({ key: k, name: STRAT_CN[k], enabled: BS.enabled[k], def_tp: BS.def_tp[k], def_sl: BS.def_sl[k], freq_min: BS.freq_min[k] })), max_capital_cents: BS.max_capital_cents, disclaimer: '模拟演示，不代表真实投资收益' }); });
router.get('/bots', (req, res) => { /* 开关关也 200 返回已有机器人，未开启状态由 /bots/config 的 enabled 明示 */
  const rows = db.prepare('SELECT * FROM stock_bots WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  res.json(rows.map(b => { const eq = b.status === 'running' || b.status === 'paused' || b.status === 'frozen' ? botEquity(b) : b.cash_cents; return { ...b, strategy_name: STRAT_CN[b.strategy] || b.strategy, equity_cents: eq, pnl_cents: eq - b.capital_cents, positions: botPositions(b.id).length }; }));
});
router.post('/bots', idemMiddleware('stock2:bots-create'), (req, res) => {
  const S = T.tradeSettings();
  if (!S.sw.bot) return res.status(403).json({ msg: 'AI 机器人功能已被管理员关闭' });
  const BS = botSettings();
  const strategy = String(req.body.strategy || '');
  if (!STRAT_CN[strategy]) return res.status(400).json({ msg: '策略不存在' });
  if (!BS.enabled[strategy]) return res.status(403).json({ msg: '该策略已被管理员关闭' });
  const capital = Math.floor(Number(req.body.capital_cents) || 0);
  if (capital < 10000) return res.status(400).json({ msg: '委托金额至少 ¥100' });
  if (!Number.isSafeInteger(capital)) return res.status(400).json({ msg: '委托金额不合法' });
  if (BS.max_capital_cents > 0 && capital > BS.max_capital_cents) return res.status(400).json({ msg: '超过单账户委托上限 ¥' + (BS.max_capital_cents / 100).toFixed(0) });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  const days = Math.max(0, Math.floor(Number(req.body.days) || 0));
  const tpPct = req.body.tp_pct === undefined || req.body.tp_pct === '' ? BS.def_tp[strategy] : Math.max(0, Number(req.body.tp_pct) || 0);
  const slPct = req.body.sl_pct === undefined || req.body.sl_pct === '' ? BS.def_sl[strategy] : Math.max(0, Number(req.body.sl_pct) || 0);
  let outBody;
  try {
    outBody = T.withTxn(() => {
      if (!wallet.debit(req.userId, capital, 'stock_bot_in', 0, '', `AI 机器人委托资金（${STRAT_CN[strategy]}）`)) {
        const r = wallet.debitBlockReason(req.userId, capital, 'stock_bot_in');
        throw T.bizError(r ? r.msg : '钱包余额不足');
      }
      const info = db.prepare('INSERT INTO stock_bots(user_id, strategy, capital_cents, cash_cents, scope_type, scope_value, tp_pct, sl_pct, allow_leverage, started_at, ends_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(req.userId, strategy, capital, capital, ['stock', 'watchlist', 'industry', 'all'].includes(req.body.scope_type) ? req.body.scope_type : 'all', String(req.body.scope_value || ''), tpPct, slPct, req.body.allow_leverage && S.sw.leverage ? 1 : 0, Date.now(), days ? Date.now() + days * 86400000 : 0);
      const body = { ok: true, bot: db.prepare('SELECT * FROM stock_bots WHERE id=?').get(Number(info.lastInsertRowid)) };
      req.idemTxnFinalize(body, 200); /* fix1300 扣委托金+建机器人+幂等结果同事务 */
      return body;
    });
  } catch (e) { if (e.biz) return res.status(400).json(e.payload); throw e; }
  /* 首轮 tick 在提交后跑(扫描耗时不占写事务锁);响应为落库时机器人快照,前端列表刷新看 tick 后状态 */
  try { botTick(db.prepare('SELECT * FROM stock_bots WHERE id=?').get(outBody.bot.id), true); } catch (e) { console.error('bot first tick', e); }
  res.json(outBody);
});
router.get('/bots/:id', (req, res) => {
  const bot = db.prepare('SELECT * FROM stock_bots WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!bot) return res.status(404).json({ msg: '机器人不存在' });
  const positions = botPositions(bot.id).map(p => { const st = T.findStock(p.code_key); const q = st ? market.quote(st) : null; const sellable = botSellable(bot.id, p); return { ...p, name: st ? st.name : p.code_key, price_cents: q ? q.price_cents : 0, pnl_cents: q ? (q.price_cents - p.avg_cost_cents) * p.shares : 0, sellable, t_mode: T.tradeSettings().t_mode, t_plus: T.tPlusOf() }; });
  const trades = db.prepare('SELECT * FROM stock_bot_trades WHERE bot_id=? ORDER BY id DESC LIMIT 60').all(bot.id);
  const curve = db.prepare('SELECT equity_cents, created_at FROM stock_bot_equity WHERE bot_id=? ORDER BY id DESC LIMIT 60').all(bot.id).reverse();
  res.json({ bot: { ...bot, strategy_name: STRAT_CN[bot.strategy], equity_cents: botEquity(bot), pnl_cents: botEquity(bot) - bot.capital_cents }, positions, trades, curve });
});
router.post('/bots/:id/pause', (req, res) => { const b = db.prepare('SELECT * FROM stock_bots WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId); if (!b) return res.status(404).json({ msg: '机器人不存在' }); if (b.status !== 'running') return res.status(400).json({ msg: '机器人不在运行中' }); db.prepare("UPDATE stock_bots SET status='paused' WHERE id=?").run(b.id); res.json({ ok: true }); });
router.post('/bots/:id/resume', (req, res) => { const b = db.prepare('SELECT * FROM stock_bots WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId); if (!b) return res.status(404).json({ msg: '机器人不存在' }); if (b.status !== 'paused') return res.status(400).json({ msg: '机器人不在暂停状态' }); db.prepare("UPDATE stock_bots SET status='running' WHERE id=?").run(b.id); res.json({ ok: true }); });
router.post('/bots/:id/close', (req, res) => { const b = db.prepare('SELECT * FROM stock_bots WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId); if (!b) return res.status(404).json({ msg: '机器人不存在' }); if (!['running', 'paused', 'frozen'].includes(b.status)) return res.status(400).json({ msg: '机器人已结算' }); const r = botSettle(b, 'closed_user'); if (r.blocked_t1) return res.status(400).json(r); res.json({ ok: true, ...r }); });
router.post('/bots/:id/tick', (req, res) => { const b = db.prepare('SELECT * FROM stock_bots WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId); if (!b) return res.status(404).json({ msg: '机器人不存在' }); const acted = botTick(b, true); res.json({ ok: true, acted, bot: db.prepare('SELECT * FROM stock_bots WHERE id=?').get(b.id) }); });

/* ================= 全站巡检：挂单触发 / 止盈止损 / 杠杆利息与强平 / 机器人 ================= */
function runOrderPatrol() {
  const S = T.tradeSettings();
  let filled = 0;
  const open = db.prepare("SELECT * FROM stock_orders2 WHERE status='open' ORDER BY id LIMIT 200").all();
  for (const o of open) {
    const st = T.findStock(o.code_key); if (!st) continue;
    const q = market.quote(st);
    let hit = false;
    if (o.kind === 'limit') hit = o.side === 'buy' ? q.price_cents <= o.trigger_cents : q.price_cents >= o.trigger_cents;
    else if (o.kind === 'tp') hit = q.price_cents >= o.trigger_cents;
    else if (o.kind === 'sl') hit = q.price_cents <= o.trigger_cents;
    if (!hit) continue;
    if (o.kind === 'limit' && o.side === 'buy') {
      const r = T.withTxn(() => {
        const rr = T.executeBuy(o.user_id, st, o.shares, o.leverage, { settings: S, idemKey: 'order:' + o.id, idemScope: 'stock-order-fill', note: `限价委托 #${o.id} 触发成交` });
        if (rr.ok) { db.prepare("UPDATE stock_orders2 SET status='filled', filled_at=?, fill_price_cents=? WHERE id=? AND status='open'").run(Date.now(), rr.price_cents, o.id); notify(o.user_id, `📌 限价买入已成交：${st.name} ${o.shares} 股 @ ¥${(rr.price_cents / 100).toFixed(2)}`); }
        else db.prepare("UPDATE stock_orders2 SET status='cancelled', note=? WHERE id=? AND status='open'").run('触发时执行失败：' + rr.msg, o.id);
        return rr;
      });
      if (r.ok) filled++;
    } else {
      const h = db.prepare('SELECT * FROM stock_holdings WHERE id=?').get(o.holding_id) || db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? ORDER BY leverage LIMIT 1').get(o.user_id, o.code_key);
      if (!h || h.shares <= 0) { db.prepare("UPDATE stock_orders2 SET status='cancelled', note='持仓已不存在' WHERE id=?").run(o.id); continue; }
      const shares = Math.min(o.shares, h.shares);
      const r = T.withTxn(() => {
        const rr = T.executeSell(o.user_id, h, shares, { settings: S, bypassLimit: o.kind !== 'limit', idemKey: 'order:' + o.id, idemScope: 'stock-order-fill', note: `${o.kind === 'tp' ? '止盈' : o.kind === 'sl' ? '止损' : '限价卖出'}委托 #${o.id} 触发成交` });
        if (rr.ok) { db.prepare("UPDATE stock_orders2 SET status='filled', filled_at=?, fill_price_cents=? WHERE id=? AND status='open'").run(Date.now(), rr.price_cents, o.id); notify(o.user_id, `📌 ${o.kind === 'tp' ? '止盈' : o.kind === 'sl' ? '止损' : '限价卖出'}已成交：${st.name} ${shares} 股 @ ¥${(rr.price_cents / 100).toFixed(2)}`); }
        else if (rr.code === 'T_PLUS_1') db.prepare("UPDATE stock_orders2 SET note=? WHERE id=? AND status='open'").run('T+1 未解锁：当日买入次日可卖，委托保留次日触发', o.id);
        else db.prepare("UPDATE stock_orders2 SET status='cancelled', note=? WHERE id=? AND status='open'").run('触发时执行失败：' + rr.msg, o.id);
        return rr;
      });
      if (r.ok) filled++;
    }
  }
  return filled;
}
function runLeveragePatrol() {
  const S = T.tradeSettings();
  const uids = new Set();
  db.prepare('SELECT DISTINCT user_id FROM stock_holdings WHERE leverage>1 AND shares>0').all().forEach(r => uids.add(r.user_id));
  try { db.prepare('SELECT DISTINCT user_id FROM stock_shorts').all().forEach(r => uids.add(r.user_id)); } catch {}
  let liquidated = 0, warned = 0;
  for (const uid of uids) {
    try { const r = T.checkMarginRisk(uid, { settings: S }); liquidated += r.liquidated.length; warned += r.warned; } catch {}
  }
  return { liquidated, warned, interest: uids.size };
}
function runBotPatrol() {
  let acted = 0;
  for (const b of db.prepare("SELECT * FROM stock_bots WHERE status='running'").all()) { try { acted += botTick(b, false); } catch {} }
  return acted;
}
let patrolState = { last_at: 0, orders: 0, liquidated: 0, bots: 0 };
function runPatrol27() {
  try {
    patrolState.orders = runOrderPatrol();
    const lv = runLeveragePatrol(); patrolState.liquidated = lv.liquidated;
    patrolState.bots = runBotPatrol();
    patrolState.last_at = Date.now();
  } catch {}
  return patrolState;
}

module.exports = router;
module.exports.runPatrol27 = runPatrol27;
module.exports.patrolState = patrolState;
module.exports.botTick = botTick;
module.exports.botSettle = botSettle;
module.exports.botSettings = botSettings;
module.exports.STRAT_CN = STRAT_CN;
module.exports.notify = notify;
