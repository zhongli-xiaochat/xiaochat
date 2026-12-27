/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 模拟炒股（演示币，仿同花顺）：开户绑定钱包且首存 ≥¥1000；杠杆上限/强平线/费率后台可配（stock-trade.tradeSettings）；
// (1.11) 保证金云端真实结算：开户/入金/出金/还款/买卖/强平全部事务原子+幂等+保证金流水（utils/stock-trade），
// 已实现盈利入保证金现金可出金，出金超额明确报错不截断，浮亏 50%/70% 预警、达强平线（默认 80%）强平。
// 行情由服务端引擎统一生成（周期性+周种子），价格全站一致；金池为后台可改的展示/承保规模
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const market = require('../utils/market');
const credit = require('../utils/credit');
const T = require('../utils/stock-trade');
const router = express.Router();
router.use(auth);
/* 存量重复持仓合并保险：stock_holdings 本有 UNIQUE(user_id,code_key,leverage)，
   但老库若建表时无唯一约束，并发买入可能留下同键多行（持仓显示重复、卖出只扣一行）。
   启动时事务内合并：股数/保证金/利息累加、成本加权、opened_at 取最早；无重复时零写入。 */
try {
  const cols = db.prepare('PRAGMA table_info(stock_holdings)').all().map(c => c.name);
  const has = c => cols.includes(c);
  const dups = db.prepare(`SELECT user_id, code_key, leverage, COUNT(*) c FROM stock_holdings
    GROUP BY user_id, code_key, leverage HAVING c>1`).all();
  if (dups.length) T.withTxn(() => {
    for (const d of dups) {
      const rows = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=? ORDER BY id')
        .all(d.user_id, d.code_key, d.leverage);
      const shares = rows.reduce((a, r) => a + r.shares, 0);
      const avg = shares > 0 ? Math.round(rows.reduce((a, r) => a + r.avg_cost_cents * r.shares, 0) / shares) : rows[0].avg_cost_cents;
      const sets = ['shares=?', 'avg_cost_cents=?', 'margin_cents=?'];
      const args = [shares, avg, rows.reduce((a, r) => a + (r.margin_cents || 0), 0)];
      if (has('interest_cents')) { sets.push('interest_cents=?'); args.push(rows.reduce((a, r) => a + (r.interest_cents || 0), 0)); }
      if (has('opened_at')) { sets.push('opened_at=?'); args.push(Math.min(...rows.map(r => r.opened_at || Infinity).filter(Number.isFinite), Date.now())); }
      if (has('last_interest_at')) { sets.push('last_interest_at=?'); args.push(Math.max(...rows.map(r => r.last_interest_at || 0))); }
      db.prepare(`UPDATE stock_holdings SET ${sets.join(',')} WHERE id=?`).run(...args, rows[0].id);
      for (const r of rows.slice(1)) db.prepare('DELETE FROM stock_holdings WHERE id=?').run(r.id);
    }
  });
} catch (e) { console.error('stock_holdings dedupe', e.message); }
const GOLD = { code: 'GOLD', name: '黄金', market: 'GOLD', sector: '贵金属', base_cents: 61200, real: 1 };
function findStock(key) {
  if (key === 'GOLD:GOLD' || key === 'GOLD') return GOLD;
  return market.byCode[key];
}
function accountOf(uid) { return db.prepare('SELECT * FROM stock_accounts WHERE user_id=?').get(uid); }
function holdingsOf(uid) {
  const T27 = require('../utils/stock-trade');
  return db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND shares>0').all(uid).map(h => {
    const st = findStock(h.code_key);
    const q = st ? market.quote(st) : null;
    const value = q ? q.price_cents * h.shares : 0;
    const pnl = value - h.avg_cost_cents * h.shares;
    const sellable = T27.sellableOf(uid, h);
    return { ...h, name: st ? st.name : h.code_key, price_cents: q ? q.price_cents : 0, change_pct: q ? q.change_pct : 0, value_cents: value, pnl_cents: pnl, sellable, today_bought: Math.max(0, h.shares - sellable), t_mode: T27.tradeSettings().t_mode, t_plus: T27.tPlusOf(), t_note: T27.tNoteOf() };
  });
}
// 强平+预警检查（统一走 stock-trade.checkMarginRisk：强平线取后台 s2_lev_maint_bp，默认 80%；
// 50%/70% 预警每仓位每档只发一次；强平事务结算+流水+通知）。返回被强平的 code_key 列表（兼容旧调用）。
function checkLiquidations(uid) {
  try { return T.checkMarginRisk(uid).liquidated.map(r => r.code_key); } catch { return []; }
}
/* 业务错误统一回 JSON（事务已回滚） */
function bizFail(res, e) {
  if (e && e.biz) return res.status(e.status || 400).json(e.payload);
  throw e;
}
function overviewData(uid) {
  checkLiquidations(uid); // 打开总览即做真实风控结算（预警/强平），与巡检同一口径
  const acc = accountOf(uid);
  const pool = market.setting('stock_pool_cents', 10000000000);
  const hs = acc ? holdingsOf(uid) : [];
  const margin = T.marginSummary(uid);
  return { pool_cents: pool, account: acc || null, holdings: hs, equity_cents: margin.equity_cents,
    margin, week_seed: market.weekSeed(), rule: margin.rule };
}
router.get('/overview', (req, res) => res.json(overviewData(req.userId)));
/* 保证金流水（本人）：入金/出金/买入占用/卖出释放+盈亏/强平/利息/手续费/打新冻结退回全落账 */
router.get('/margin-ledger', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.max(1, Math.min(100, Number(req.query.size) || 50));
  const type = String(req.query.type || '');
  const where = 'WHERE user_id=?' + (type ? ' AND type=?' : '');
  const args = type ? [req.userId, type] : [req.userId];
  const total = db.prepare(`SELECT COUNT(*) c FROM stock_margin_ledger ${where}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM stock_margin_ledger ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  res.json({ total, page, size, items, margin: T.marginSummary(req.userId),
    note: 'amount_cents 为该分项对净权益（保证金现金-负余额）的增减；balance_after_cents 为整笔结算后可用保证金现金（含已实现盈利，可出金）；equity_after_cents 逐行累计可对账' });
});

/* v1.23.13 资金别名接口（报告 P0-1：/account /positions /ledger /transfer 曾 404） */
router.get('/account', (req, res) => { const acc = accountOf(req.userId); const m = T.marginSummary(req.userId);
  res.json({ account: acc || null, cash_cents: acc ? acc.cash_cents : 0, frozen_cents: m.occupied_cents || 0,
    holdings_value_cents: (m.equity_cents || 0) - (acc ? acc.cash_cents : 0), equity_cents: m.equity_cents, margin: m, rule: m.rule }); });
router.get('/positions', (req, res) => res.json({ items: holdingsOf(req.userId) }));
router.get('/ledger', (req, res) => { const size = Math.max(1, Math.min(100, Number(req.query.size) || 50));
  const items = db.prepare('SELECT * FROM stock_margin_ledger WHERE user_id=? ORDER BY id DESC LIMIT ?').all(req.userId, size);
  res.json({ items, total: items.length }); });
router.post('/transfer', (req, res) => {
  const dir = String(req.body.dir || 'in'); const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (!['in', 'out'].includes(dir)) return res.status(400).json({ msg: '方向须为 in/out' });
  if (amount <= 0) return res.status(400).json({ msg: '金额不对' });
  const pw = dir === 'out' ? wallet.verifyPayAuth(req.userId, amount, req, { allowExempt: false }) : wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return dir === 'out' ? wallet.payAuthFail(res, pw) : res.status(400).json(pw);
  try {
    const r = T.runIdem(req.userId, 'stock-transfer-' + dir, T.idemKeyOf(req), () => {
      const pre = accountOf(req.userId); if (!pre) throw T.bizError('请先开户');
      if (dir === 'in') { walletDebitOrThrow(req.userId, amount, 'stock_in', '股票账户入金');
        db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents+? WHERE user_id=?').run(amount, req.userId);
        T.ledger(req.userId, [{ type: 'deposit', amount_cents: amount, note: '入金（钱包→保证金现金）' }], { pre, ref_type: 'wallet', idem_key: T.idemKeyOf(req) });
      } else { const debt = pre.debt_cents || 0; const avail = Math.max(0, pre.cash_cents - debt);
        if (amount > avail) throw T.bizError('出金超过可用 ¥' + (avail / 100).toFixed(2), 400, { code: 'WITHDRAW_EXCEEDS_AVAILABLE', available_cents: avail });
        if (debt > 0) db.prepare('UPDATE stock_accounts SET debt_cents=0, frozen=0 WHERE user_id=?').run(req.userId);
        T.debitCash(req.userId, amount + debt); wallet.credit(req.userId, amount, 'stock_out', 0, '', '股票账户出金到钱包');
        T.ledger(req.userId, [{ type: 'withdraw', amount_cents: -amount, note: '出金（保证金现金→钱包）' }], { pre, ref_type: 'wallet', idem_key: T.idemKeyOf(req) }); }
      return { ok: true, dir, cash_cents: accountOf(req.userId).cash_cents };
    }, req.body); res.json(r);
  } catch (e) { bizFail(res, e); }
});
/* 钱包扣款失败真因（事务内抛出触发全回滚） */
function walletDebitOrThrow(uid, amount, type, note) {
  if (!wallet.debit(uid, amount, type, 0, '', note)) {
    const r = wallet.debitBlockReason(uid, amount, type);
    throw T.bizError(r ? r.msg : '钱包余额不足', 400,
      { reason: r && r.code, balance_cents: r && r.balance_cents, need_loan: r ? r.code === 'insufficient' : true });
  }
}
router.post('/open', (req, res) => {
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount < 100000) return res.status(400).json({ msg: '开户首存不能低于 ¥1000', need_loan: true });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  try {
    const r = T.runIdem(req.userId, 'stock-open', T.idemKeyOf(req), () => {
      if (accountOf(req.userId)) throw T.bizError('已开户');
      walletDebitOrThrow(req.userId, amount, 'stock_in', '股票账户开户入金');
      db.prepare('INSERT INTO stock_accounts(user_id, cash_cents, opened_at) VALUES (?,?,?)').run(req.userId, amount, Date.now());
      T.ledger(req.userId, [{ type: 'open_deposit', amount_cents: amount, note: '开户首存入金（钱包→保证金现金）' }],
        { pre: { cash_cents: 0, debt_cents: 0 }, ref_type: 'wallet', idem_key: T.idemKeyOf(req) });
      return { ok: true, cash_cents: amount };
    }, req.body);
    res.json(r);
  } catch (e) { bizFail(res, e); }
});
router.post('/deposit', (req, res) => {
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0) return res.status(400).json({ msg: '金额不对' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  try {
    const r = T.runIdem(req.userId, 'stock-deposit', T.idemKeyOf(req), () => {
      const pre = accountOf(req.userId); if (!pre) throw T.bizError('请先开户');
      walletDebitOrThrow(req.userId, amount, 'stock_in', '股票账户入金');
      db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents+? WHERE user_id=?').run(amount, req.userId);
      T.ledger(req.userId, [{ type: 'deposit', amount_cents: amount, note: '入金（钱包→保证金现金）' }],
        { pre, ref_type: 'wallet', idem_key: T.idemKeyOf(req) });
      return { ok: true, cash_cents: accountOf(req.userId).cash_cents };
    }, req.body);
    res.json(r);
  } catch (e) { bizFail(res, e); }
});
router.post('/withdraw', (req, res) => {
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0) return res.status(400).json({ msg: '金额不对' });
  const pw = wallet.verifyPayAuth(req.userId, amount, req, { allowExempt: false }); // 出金永不免密
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  try {
    const r = T.runIdem(req.userId, 'stock-withdraw', T.idemKeyOf(req), () => {
      const pre = accountOf(req.userId); if (!pre) throw T.bizError('请先开户');
      /* 债务冻结抵扣出金：负余额先冻结等额现金，可出金=现金-负余额；
         现金足够覆盖债务+出金时先抵扣还清债务、再出金，禁止带债提走现金。 */
      const debt = pre.debt_cents || 0;
      const available = Math.max(0, pre.cash_cents - debt);
      if (amount > available) throw T.bizError(
        debt > 0 ? '有负余额 ¥' + (debt / 100).toFixed(2) + ' 已冻结等额现金，可出金 ¥' + (available / 100).toFixed(2) + '，本次申请 ¥' + (amount / 100).toFixed(2)
          : '出金金额超过可用保证金现金：可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '（含已实现盈利），本次申请 ¥' + (amount / 100).toFixed(2) + '，请改小金额重试',
        400, { code: 'WITHDRAW_EXCEEDS_AVAILABLE', available_cents: available, debt_cents: debt, need_cents: amount });
      const entries = [];
      if (debt > 0) {
        const info = db.prepare('UPDATE stock_accounts SET debt_cents=0, frozen=0 WHERE user_id=? AND debt_cents=?').run(req.userId, debt);
        if (!info.changes) throw T.bizError('负余额已变化，请重试');
        entries.push({ type: 'debt_offset', amount_cents: 0, note: '出金前冻结抵扣负余额 ¥' + (debt / 100).toFixed(2) + '（现金与负余额等额减少，净权益不变）' });
      }
      T.debitCash(req.userId, amount + debt);
      wallet.credit(req.userId, amount, 'stock_out', 0, '', '股票账户出金到钱包');
      entries.push({ type: 'withdraw', amount_cents: -amount, note: '出金（保证金现金→钱包，含已实现盈利可提）' });
      T.ledger(req.userId, entries, { pre, ref_type: 'wallet', idem_key: T.idemKeyOf(req) });
      return { ok: true, cash_cents: accountOf(req.userId).cash_cents, amount_cents: amount, debt_offset_cents: debt, debt_cents: 0 };
    }, req.body);
    res.json(r);
  } catch (e) { bizFail(res, e); }
});
router.post('/repay-debt', (req, res) => {
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  try {
    const r = T.runIdem(req.userId, 'stock-repay-debt', T.idemKeyOf(req), () => {
      const pre = accountOf(req.userId);
      if (!pre || pre.debt_cents <= 0) throw T.bizError('没有负余额');
      const amount = Math.min(pre.debt_cents, Math.floor(Number(req.body.amount_cents) || pre.debt_cents));
      if (amount <= 0) throw T.bizError('金额不对');
      walletDebitOrThrow(req.userId, amount, 'stock_debt', '偿还股票负余额');
      const info = db.prepare('UPDATE stock_accounts SET debt_cents=debt_cents-?, frozen=? WHERE user_id=? AND debt_cents>=?')
        .run(amount, pre.debt_cents - amount > 0 ? 1 : 0, req.userId, amount);
      if (!info.changes) throw T.bizError('负余额已变化，请重试');
      const debt = accountOf(req.userId).debt_cents;
      T.ledger(req.userId, [{ type: 'debt_repay', amount_cents: amount, note: '偿还负余额（钱包→股票账户）' }],
        { pre, ref_type: 'wallet', idem_key: T.idemKeyOf(req) });
      if (debt <= 0) credit.changeScore(req.userId, 10, '还清股票负余额，账户解冻');
      return { ok: true, debt_cents: debt };
    }, req.body);
    res.json(r);
  } catch (e) { bizFail(res, e); }
});
/* (v1.16 性能) 排序榜单结果缓存 8 秒：排序需全池(5300只)报价，榜单是展示数据、
   8 秒内复用不影响个股详情/交易取价（那两处永远实时 quote）。键含全部筛选参数，
   条目上限 64 防膨胀。未排序的分页列表只报当前页、本就便宜，不缓存。 */
const _sortedCache = new Map();
function listData(query) {
  const mkt = String(query.market || ''), sector = String(query.sector || ''), kw = String(query.q || '').toLowerCase();
  const page = Math.max(1, Number(query.page) || 1);
  /* (27) size/sort 为增量参数：不传时保持旧口径（每页 40、池序），老调用与回归断言不受影响 */
  const size = Math.max(1, Math.min(100, Number(query.size) || 40));
  const sort = String(query.sort || '');
  let list = market.STOCKS;
  if (mkt) list = list.filter(s => s.market === mkt);
  if (sector) list = list.filter(s => s.sector === sector);
  if (kw) list = list.filter(s => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw));
  const total = list.length;
  let items;
  if (['chg_desc', 'chg_asc', 'price_desc', 'price_asc', 'amount_desc'].includes(sort)) {
    const ck = [sort, mkt, sector, kw, page, size].join('|');
    const hit = _sortedCache.get(ck);
    if (hit && Date.now() - hit.at < 8000) {
      items = hit.items;
    } else {
      const quoted = list.map(s => market.quote(s));
      const by = { chg_desc: (a, b) => b.change_pct - a.change_pct, chg_asc: (a, b) => a.change_pct - b.change_pct, price_desc: (a, b) => b.price_cents - a.price_cents, price_asc: (a, b) => a.price_cents - b.price_cents, amount_desc: (a, b) => b.turnover_cents - a.turnover_cents }[sort];
      quoted.sort(by);
      items = quoted.slice((page - 1) * size, page * size);
      if (_sortedCache.size >= 64) _sortedCache.delete(_sortedCache.keys().next().value);
      _sortedCache.set(ck, { at: Date.now(), items });
    }
  } else {
    items = list.slice((page - 1) * size, page * size).map(s => market.quote(s));
  }
  return { total, page, size, items, gold: market.quote(GOLD) };
}
router.get('/list', (req, res) => {
  res.setHeader('Cache-Control', 'private, no-cache');
  res.json(listData(req.query));
});
/* v1.23.57 删除重复 /live 死路由（v1165 生效份已补 no-store） */
router.get('/quote/:key', (req, res) => {
  const st = findStock(req.params.key);
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  checkLiquidations(req.userId);
  res.setHeader('Cache-Control', 'private, no-store'); // 实时价不进 HTTP 缓存
  /* (v1.16) ?candles=0 时不带 30 根日K（个股页走 /kline 按需拉，旧版白算白传约 2KB）；
     不传参数保持旧口径，老调用/回归断言不受影响 */
  if (String(req.query.candles) === '0') return res.json({ quote: market.quote(st) });
  res.json({ quote: market.quote(st), candles: market.candles(st, 30) });
});
router.post('/trade', (req, res) => {
  return res.status(410).json({ msg: '旧交易通道已下线，请使用新版交易（/api/stock2/trade）' }); // 旧通道绕过手续费/税/T+1/停牌统一规则
  const acc = accountOf(req.userId); if (!acc) return res.status(400).json({ msg: '请先开户' });
  const st = findStock(String(req.body.code_key || ''));
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  const key = st.market + ':' + st.code === 'GOLD:GOLD' ? 'GOLD' : st.market + ':' + st.code;
  const side = req.body.side === 'sell' ? 'sell' : 'buy';
  const shares = Math.floor(Number(req.body.shares) || 0);
  const leverage = Math.max(1, Math.min(T.tradeSettings().lev_max, Math.floor(Number(req.body.leverage) || 1))); // 上限后台可配
  if (shares <= 0) return res.status(400).json({ msg: '数量不对' });
  const q = market.quote(st);
  const amount = q.price_cents * shares;
  const idemKey = T.idemKeyOf(req);
  /* 幂等重放：同 key 已结算直接返回原结果（买入仍验支付密码；不重复消费人脸票据/不重复扣保证金） */
  const cached = T.idemGet(req.userId, 'stock-trade', idemKey);
  if (cached) {
    if (side === 'buy') { const pw0 = wallet.verifyPayAuth(req.userId, amount, req); if (!pw0.ok) return wallet.payAuthFail(res, pw0); }
    return res.json(cached);
  }
  if ((acc.frozen || acc.debt_cents > 0) && side !== 'sell') return res.status(403).json({ msg: '账户因负余额被冻结，只能卖出平仓或先还款解冻' }); /* F-14 */
  if (acc.trade_frozen) return res.status(403).json({ msg: '交易权限已被管理员冻结' });
  if (side === 'buy' && q.limit_up) return res.status(400).json({ msg: '已涨停，买不进' });
  if (side === 'sell' && q.limit_down) return res.status(400).json({ msg: '已跌停，卖不出' });
  /* (28) ⑤ 股票风控人脸校验（与 stock2 通道同一口径）：高倍杠杆买入 + 已录入人脸 → 须持 purpose=stock 的核验 ticket */
  if (side === 'buy') {
    try {
      const face = require('./face');
      const levGate = face.fsetNum('face_stock_lev', 5);
      if (face.fOn('face_master_on') && face.fOn('face_stock_on') && wallet.tradeFaceEffective(req.userId) && leverage >= levGate && face.hasTemplate(req.userId)) { /* (v1.23.3) 交易人脸关则密码直接买 */
        const ticket = String(req.body.face_ticket || req.headers['x-face-ticket'] || '');
        if (!ticket) return res.status(400).json({ code: 'FACE_REQUIRED', msg: `高倍杠杆（≥${levGate} 倍）开仓需先完成人脸核验` });
        if (!face.consumeTicket(ticket, req.userId, 'stock')) {
          face.audit(req.userId, 'stock_guard', 'fail:BAD_TICKET', req);
          try { require('../utils/sec24').alert('face_stock', '股票人脸核验凭证无效，交易已拦截：用户 ' + req.userId, { userId: req.userId, ip: req.ip }); } catch {}
          return res.status(403).json({ code: 'FACE_INVALID', msg: '人脸核验未通过，交易已拦截' });
        }
        face.audit(req.userId, 'stock_guard', 'ok', req);
      }
    } catch {}
  }
  try {
    if (side === 'buy') {
      const pw = wallet.verifyPayAuth(req.userId, amount, req); // 股票买入验支付密码（卖出为收入不验）
      if (!pw.ok) return wallet.payAuthFail(res, pw);
      const margin = Math.ceil(amount / leverage);
      const r = T.runIdem(req.userId, 'stock-trade', idemKey, () => {
        const pre = accountOf(req.userId);
        if (!pre || pre.frozen || pre.debt_cents > 0 || pre.trade_frozen) throw T.bizError('账户已被冻结', 403);
        try { T.debitCash(req.userId, margin); }
        catch (e) { if (e.biz) { e.payload.need_loan = pre.cash_cents < 100000; e.payload.msg = '股票账户现金不足（需保证金 ¥' + (margin / 100).toFixed(2) + '，可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '）'; } throw e; }
        const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=?').get(req.userId, key, leverage);
        if (ex) {
          const totalShares = ex.shares + shares;
          const avg = Math.round((ex.avg_cost_cents * ex.shares + amount) / totalShares);
          db.prepare('UPDATE stock_holdings SET shares=?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?').run(totalShares, avg, margin, ex.id);
        } else {
          db.prepare('INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents, opened_at, last_interest_at) VALUES (?,?,?,?,?,?,?,?)')
            .run(req.userId, key, shares, q.price_cents, leverage, margin, Date.now(), Date.now());
        }
        const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, created_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(req.userId, key, 'buy', shares, q.price_cents, amount, leverage, Date.now());
        T.ledger(req.userId, [{ type: 'buy_margin', amount_cents: -margin, note: `买入占用保证金 ${st.name} ${shares}股 ${leverage}倍（旧通道无手续费）` }],
          { pre, code_key: key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: idemKey });
        return { ok: true, price_cents: q.price_cents, margin_cents: margin, cash_cents: accountOf(req.userId).cash_cents };
      }, req.body);
      return res.json(r);
    }
    const r = T.runIdem(req.userId, 'stock-trade', idemKey, () => {
      const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=?').get(req.userId, key, leverage)
        || db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? ORDER BY leverage LIMIT 1').get(req.userId, key);
      if (!h || h.shares < shares) throw T.bizError('持仓不足');
      T.accrueInterest(h);
      const pnl = (q.price_cents - h.avg_cost_cents) * shares;
      const marginBack = Math.round(h.margin_cents * shares / h.shares);
      const interestPart = Math.round((h.interest_cents || 0) * shares / h.shares);
      const proceeds = marginBack + pnl - interestPart;
      let info;
      if (h.shares === shares) info = db.prepare('DELETE FROM stock_holdings WHERE id=? AND shares=?').run(h.id, shares);
      else info = db.prepare('UPDATE stock_holdings SET shares=shares-?, margin_cents=margin_cents-?, interest_cents=interest_cents-? WHERE id=? AND shares>=?').run(shares, marginBack, interestPart, h.id, shares);
      if (!info.changes) throw T.bizError('持仓不足');
      const { pre } = T.settleProceeds(req.userId, proceeds);
      const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, pnl_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(req.userId, key, 'sell', shares, q.price_cents, amount, h.leverage, pnl - interestPart, interestPart ? `杠杆利息 ¥${(interestPart / 100).toFixed(2)}` : '', Date.now());
      const entries = [{ type: 'sell_release', amount_cents: marginBack, note: `卖出释放保证金 ${st.name} ${shares}股` }];
      if (pnl) entries.push({ type: 'sell_pnl', amount_cents: pnl, note: pnl > 0 ? '卖出已实现盈利（入保证金现金，可出金）' : '卖出已实现亏损（扣保证金）' });
      if (interestPart) entries.push({ type: 'interest', amount_cents: -interestPart, note: '杠杆利息扣除' });
      T.ledger(req.userId, entries, { pre, code_key: key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid), idem_key: idemKey });
      const a2 = accountOf(req.userId);
      return { ok: true, price_cents: q.price_cents, pnl_cents: pnl - interestPart, proceeds_cents: proceeds, cash_cents: a2.cash_cents, debt_cents: a2.debt_cents };
    }, req.body);
    return res.json(r);
  } catch (e) { return bizFail(res, e); }
});
/* (21) 大盘概览：三指数由站内股票池加权合成（口径见 market.indices），全站一致 */
router.get('/indices', (req, res) => res.json({ indices: market.indices(), note: '站内模拟指数 · 由站内股票池加权合成' }));
/* (21) 五档盘口（模拟）：引擎按时间桶确定性生成，同刻全站一致 */
router.get('/book/:key', (req, res) => {
  const st = findStock(req.params.key);
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  res.json({ book: market.book(st), simulated: true });
});
/* 真 K 线：多周期 OHLC + MA5/10/20 + 量柱，全部由行情引擎同一 priceAt 函数采样聚合，与实时价同源；
   (21) 周期补齐：min=分时（折线+均价线）、week=周K、month=月K */
router.get('/kline/:key', (req, res) => {
  const st = findStock(req.params.key);
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  const tf = ['5m', '15m', '60m', 'day', 'week', 'month', 'min'].includes(String(req.query.tf)) ? String(req.query.tf) : 'day';
  /* (v1.16) K线按周期分级缓存头：日/周/月K 历史段不变给 5 分钟私有缓存，
     分时/分钟级只给数秒；交易取价不走此接口，不受影响 */
  res.setHeader('Cache-Control', 'private, max-age=' + ({ min: 5, '5m': 10, '15m': 30, '60m': 60, day: 300, week: 300, month: 300 }[tf] || 30));
  const count = Math.max(20, Math.min(240, Number(req.query.count) || 60));
  const day = market.candlesTF(st, 'day', 2);
  const today = day[day.length - 1];
  const dayStats = today ? { open: today.open, high: today.high, low: today.low, vol: today.vol } : null;
  if (tf === 'min') return res.json({ quote: market.quote(st), tf, intraday: market.intraday(st), day_stats: dayStats });
  const candles = market.candlesTF(st, tf, count);
  res.json({ quote: market.quote(st), tf, candles, day_stats: dayStats });
});
/* 自选股（服务端存，换设备也在） */
function watchData(uid) {
  const rows = db.prepare('SELECT stock_key FROM stock_watch WHERE user_id=? ORDER BY created_at').all(uid);
  return rows.map(r => { const st = findStock(r.stock_key); return st ? { key: r.stock_key, ...market.quote(st) } : null; }).filter(Boolean);
}
router.get('/watch', (req, res) => res.json(watchData(req.userId)));
router.post('/watch', (req, res) => {
  const st = findStock(String(req.body.key || ''));
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  const key = st.market + ':' + st.code === 'GOLD:GOLD' ? 'GOLD' : st.market + ':' + st.code;
  if (req.body.on === false) db.prepare('DELETE FROM stock_watch WHERE user_id=? AND stock_key=?').run(req.userId, key);
  else db.prepare('INSERT OR IGNORE INTO stock_watch(user_id, stock_key, created_at) VALUES (?,?,?)').run(req.userId, key, Date.now());
  res.json({ ok: true, key });
});
router.get('/trades', (req, res) => res.json(db.prepare('SELECT * FROM stock_trades WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId)));
/* (38·AB) 盈亏分析：全部取自真实账本，不估算。口径（与页面小字、报告一致）：
   - 浮动盈亏 = Σ(现价 − 均价成本) × 股数；成本 = stock_holdings.avg_cost_cents（加权均价；买入手续费不计入成本，已从现金另扣）。
   - 已实现盈亏 = stock_trades 中 side IN ('sell','liquidate','short_close') 的 pnl_cents 之和。
     · 新通道（stock2/executeSell）落库的 pnl 已扣杠杆利息与手续费（佣金+印花+过户）；
     · 旧通道（/api/stock/trade）落库的 pnl 已扣杠杆利息、不收手续费（1.11 起与新通道统一扣息，历史成交以落库值为准）；
     · 强平 liquidate：两通道 1.11 起统一扣息——均以落库 pnl_cents 为准，不再二次调整。
   - 分红（side='dividend'）不计入已实现盈亏：分红现金已直接计入股票账户现金，另列 dividends_cents 展示。
   - AI 机器人盈亏在 stock_bot_trades 单独记账，不计入本口径。
   - 总盈亏 = 浮动 + 已实现。浮动不扣应计杠杆利息（利息在卖出时才从所得扣除），interest_accrued_cents 另列展示。
   - 今日盈亏 = 昨日已持部分(现价 − 昨日收盘) × 股数 + 今日建仓部分(现价 − 今日买入成交价) × 股数 + 今日已实现
     （今日 00:00 UTC 起；两部分股数由今日 buy/ipo/sell/liquidate 成交按 FIFO 推算、全持仓股数计入；
     昨日收盘取行情引擎 quote.prev_close_cents，与个股涨跌幅同源；UTC 日界与引擎一致）。
   - 胜率 = 盈利卖出笔数 / 全部卖出笔数（pnl>0 为胜；卖出含 sell/liquidate/short_close）。
   - 30 天曲线：累计盈亏 = 当日已实现累计（created_at < 次日 00:00 UTC 的卖出 pnl 求和）+ 按当前持仓回算的当日浮动（priceAt 收盘价 − 均价）× 股数；
     总资产线 = 今日总资产 −（今日累计盈亏 − 当日累计盈亏），即假设期间无出入金/分红的回推值，期间出入金会使整条线平移。
   - 月度柱：仅已实现盈亏，按 UTC 自然月分组，近 6 个月。
   - 无历史持仓快照表（无 stock_history 表）：历史价来自行情引擎 market.priceAt（确定性纯函数，与 K 线同源），曲线浮动部分按当前持仓回算——期间建仓/加仓会使早期点位偏离真实历史，页面小字已标注。 */
const PNL_NOTE = '口径：浮动=（现价−均价成本）×股数；已实现=卖出成交 pnl 之和（新通道扣利息与手续费，旧通道扣利息不收手续费）；总盈亏=浮动+已实现；今日盈亏=昨日已持部分（现价−昨日收盘）×股数+今日建仓部分（现价−今日买入成交价）×股数+今日已实现（今日买卖按 FIFO 推算各部分股数，全持仓股数计入）；分红现金已入股票账户、不计入已实现，另列；机器人盈亏另记不计入；30天曲线浮动按当前持仓回算历史价、总资产线为无出入金假设下的回推值。';
function pnlData(uid, summaryOnly) {
  const DAY = 86400000;
  const acc = accountOf(uid);
  const hs = acc ? holdingsOf(uid) : [];
  const equity = acc ? acc.cash_cents + hs.reduce((a, h) => a + h.margin_cents + h.pnl_cents, 0) : 0;
  const floating = hs.reduce((a, h) => a + h.pnl_cents, 0);
  const interestAccrued = hs.reduce((a, h) => a + (h.interest_cents || 0), 0);
  const holdings = hs.map(h => {
    const st = findStock(h.code_key);
    const q = st ? market.quote(st) : null;
    const prevClose = q ? q.prev_close_cents : h.price_cents;
    const cost = h.avg_cost_cents * h.shares;
    return { code_key: h.code_key, name: h.name, shares: h.shares, leverage: h.leverage,
      avg_cost_cents: h.avg_cost_cents, price_cents: h.price_cents, prev_close_cents: prevClose,
      value_cents: h.value_cents, cost_cents: cost, pnl_cents: h.pnl_cents,
      pnl_pct: cost > 0 ? Math.round(h.pnl_cents / cost * 10000) / 100 : 0,
      interest_cents: h.interest_cents || 0, sellable: h.sellable };
  });
  const sells = db.prepare(`SELECT * FROM stock_trades WHERE user_id=? AND side IN ('sell','liquidate','short_close') ORDER BY created_at ASC`).all(uid);
  const realized = sells.reduce((a, t) => a + (t.pnl_cents || 0), 0);
  const wins = sells.filter(t => (t.pnl_cents || 0) > 0).length;
  const dividends = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s FROM stock_trades WHERE user_id=? AND side='dividend'`).get(uid).s;
  const now = Date.now();
  const todayStart = now - (now % DAY);
  const todayRealized = sells.filter(t => t.created_at >= todayStart).reduce((a, t) => a + (t.pnl_cents || 0), 0);
  /* 今日持仓变动（修旧公式两错：①今日建仓按昨收算、刚买就显示亏/赚昨收差价；
     ②股数口径含混）。按 code_key+leverage 用今日成交推算（FIFO：卖出先消耗昨日仓）：
       昨日股数 = 现持 + 今日卖出(sell/liquidate) − 今日买入(buy/ipo)
       昨日仍持 = max(0, 昨日股数 − 今日卖出)，按 (现价−昨收) 算；
       今日仍持 = 现持 − 昨日仍持，按今日买入批次成交价算（卖出超昨日仓时剩余为较晚批次）。
     全持仓股数计入（昨日仍持+今日仍持=现持）。数据不一致（无成交记录的入账等）
     时昨日股数钳制 ≥0，今日仍持成本回退均价成本，不虚构。 */
  const todayTrades = db.prepare(`SELECT * FROM stock_trades WHERE user_id=? AND created_at>=?
    AND side IN ('buy','ipo','sell','liquidate') ORDER BY created_at ASC, id ASC`).all(uid, todayStart);
  const tradeMap = {};
  for (const t of todayTrades) {
    const k = t.code_key + '|' + (t.leverage || 1);
    const g = tradeMap[k] || (tradeMap[k] = { buys: [], buyShares: 0, sellShares: 0 });
    if (t.side === 'buy' || t.side === 'ipo') { g.buys.push(t); g.buyShares += t.shares; }
    else g.sellShares += t.shares;
  }
  let todayFloat = 0;
  for (const h of holdings) {
    const g = tradeMap[h.code_key + '|' + (h.leverage || 1)] || { buys: [], buyShares: 0, sellShares: 0 };
    const ydayShares = Math.max(0, h.shares + g.sellShares - g.buyShares);
    const oldHeld = Math.min(h.shares, Math.max(0, ydayShares - g.sellShares));
    let newHeld = h.shares - oldHeld;
    h.today_old_shares = oldHeld;
    h.today_new_shares = newHeld;
    let v = oldHeld * (h.price_cents - h.prev_close_cents);
    for (let i = g.buys.length - 1; i >= 0 && newHeld > 0; i--) {
      const take = Math.min(newHeld, g.buys[i].shares);
      v += take * (h.price_cents - g.buys[i].price_cents);
      newHeld -= take;
    }
    if (newHeld > 0) v += newHeld * (h.price_cents - h.avg_cost_cents);
    h.today_pnl_cents = v;
    todayFloat += v;
  }
  const today = todayFloat + todayRealized;
  const total = floating + realized;
  const base = { account: acc || null, equity_cents: equity, cash_cents: acc ? acc.cash_cents : 0,
    floating_cents: floating, realized_cents: realized, total_cents: total,
    today_cents: today, today_float_cents: todayFloat, today_realized_cents: todayRealized,
    dividends_cents: dividends, interest_accrued_cents: interestAccrued,
    win_rate: { wins, total: sells.length, pct: sells.length ? Math.round(wins / sells.length * 10000) / 100 : null },
    holdings, note: PNL_NOTE };
  if (summaryOnly) return base;
  // 单股榜：浮动（当前持仓）+ 已实现（该股全部卖出 pnl）
  const perMap = {};
  holdings.forEach(h => { perMap[h.code_key] = perMap[h.code_key] || { code_key: h.code_key, name: h.name, floating_cents: 0, realized_cents: 0 }; perMap[h.code_key].floating_cents += h.pnl_cents; });
  sells.forEach(t => { perMap[t.code_key] = perMap[t.code_key] || { code_key: t.code_key, name: (findStock(t.code_key) || {}).name || t.code_key, floating_cents: 0, realized_cents: 0 }; perMap[t.code_key].realized_cents += (t.pnl_cents || 0); });
  const perStock = Object.values(perMap).map(p => ({ ...p, total_cents: p.floating_cents + p.realized_cents })).sort((a, b) => b.total_cents - a.total_cents);
  // 30 天曲线（近 30 天，含今日）
  const cumPnl = [];
  const curveRaw = [];
  for (let i = 0; i < 30; i++) {
    const dStart = todayStart - (29 - i) * DAY;
    const isToday = i === 29;
    let floatD = 0;
    hs.forEach(h => {
      const st = findStock(h.code_key);
      const close = isToday ? h.price_cents : (st ? market.priceAt(st, dStart + DAY - 60000) : h.price_cents);
      floatD += (close - h.avg_cost_cents) * h.shares;
    });
    const cumReal = sells.filter(t => t.created_at < dStart + DAY).reduce((a, t) => a + (t.pnl_cents || 0), 0);
    const cum = floatD + cumReal;
    cumPnl.push(cum);
    curveRaw.push({ date: new Date(dStart).toISOString().slice(0, 10), cum_pnl_cents: cum });
  }
  const cumToday = cumPnl[29];
  const curve = curveRaw.map(c => ({ ...c, total_assets_cents: equity - (cumToday - c.cum_pnl_cents) }));
  // 月度已实现（近 6 个 UTC 自然月，含本月）
  const months = [];
  const baseDate = new Date(todayStart);
  for (let m = 5; m >= 0; m--) {
    const d = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() - m, 1));
    const key = d.toISOString().slice(0, 7);
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).getTime();
    const rows = sells.filter(t => t.created_at >= d.getTime() && t.created_at < next);
    months.push({ month: key, realized_cents: rows.reduce((a, t) => a + (t.pnl_cents || 0), 0), trades: rows.length });
  }
  return { ...base, per_stock: perStock, curve, monthly: months };
}
router.get('/pnl', (req, res) => res.json(pnlData(req.userId, false)));
/* 首屏合并接口：overview+watch+indices+pnl摘要+list第一页一次返回。
   旧首屏 overview/watch/indices/pnl/list/boards 等十余请求并行撞账号限流白屏；
   前端 loadStockHome 改单请求（失败回退旧并行）。list 筛选参数透传
   market/sector/q/sort，size 默认 20 与前端首批一致。 */
router.get('/bootstrap', (req, res) => {
  res.setHeader('Cache-Control', 'private, no-cache');
  const overview = overviewData(req.userId);
  res.json({
    overview,
    watch: watchData(req.userId),
    indices: { indices: market.indices(), note: '站内模拟指数 · 由站内股票池加权合成' },
    pnl: overview.account ? pnlData(req.userId, true) : null,
    list: listData({ market: req.query.market, sector: req.query.sector, q: req.query.q,
      sort: req.query.sort, page: 1, size: req.query.size || 20 }),
  });
});
module.exports = router;
module.exports.checkLiquidations = checkLiquidations;
module.exports.holdingsOf = holdingsOf;
