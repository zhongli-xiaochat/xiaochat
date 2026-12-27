/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 贷款：默认额度无上限（v1.18.9，后台可改回有限）；邀请码/按人设定可单独限额；
// 利息 30%/分钟单利（按秒折算，2026-12-05 由 80% 降息；SVIP 9 折=27%/分钟）；期限默认 10 天；逾期冻结账户，还清自动解冻，管理员可解冻/改每人利率与期限
// 还款走「冻结报价」：点还款先生成 60 秒冻结应还额，期间利息停涨，按冻结数结算；部分还款按冻结快照入账（剩余欠款=快照−实还，重置计息起点）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const credit = require('../utils/credit');
const { idemMiddleware } = require('../utils/idempotency1289');
const { parseBigIntValue, clampSafeNumber } = require('../utils/bigint1295'); /* fix1299 大额还款 */
const router = express.Router();
router.use(auth);

function loanOut(l) {
  /* 已还清的单子利息/待还必须定格：旧实现对 repaid 单也按 borrowed_at 继续滚利息，
     列表里会出现「已还清却待还还在涨」——这正是用户实测骂的「还了还在扣」的显示根因之一
     fix1299 数值字段钳制安全整数，精确金额走 *_text（BigInt 计算） */
  const principalB = credit.principalBigInt(l), repaidB = credit.repaidBigInt(l);
  const base = { ...l, principal_cents: clampSafeNumber(principalB), principal_cents_text: principalB.toString(),
    repaid_cents: clampSafeNumber(repaidB), repaid_cents_text: repaidB.toString(),
    rate_pct: (l.rate_bp == null ? 5 : Math.max(0,l.rate_bp)) / 100, rate_per_day_pct: (l.rate_bp == null ? 5 : Math.max(0,l.rate_bp)) / 100 };
  if (l.status === 'repaid') {
    const interestB = repaidB > principalB ? repaidB - principalB : 0n;
    return { ...base, interest_cents: clampSafeNumber(interestB), interest_cents_text: interestB.toString(), owed_cents: 0, owed_cents_text: '0' };
  }
  const atMs = Date.now(); const interestB = credit.interestBigInt(l, atMs), owedB = credit.owedBigInt(l, atMs); /* 同一时刻防利息/应还差1ms */
  return { ...base, interest_cents: clampSafeNumber(interestB), interest_cents_text: interestB.toString(),
    owed_cents: clampSafeNumber(owedB), owed_cents_text: owedB.toString() };
}
router.get('/me', (req, res) => {
  credit.settleCoveredLoans(req.userId); // 读列表前先自愈：还满了的单当场结清，利息定格
  credit.scanOverdue();
  const score = credit.scoreOf(req.userId);
  const info = credit.limitInfo(req.userId);
  const used = credit.usedCents(req.userId);
  const u = db.prepare('SELECT loan_frozen, loan_code_limit_cents FROM users WHERE id=?').get(req.userId);
  const loans = db.prepare('SELECT ' + credit.LOAN_COLS_BIG + ' FROM loans WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId).map(loanOut);
  const events = db.prepare('SELECT * FROM credit_events WHERE user_id=? ORDER BY id DESC LIMIT 15').all(req.userId);
  res.json({ score, limit_cents: info.limit_cents, limit_unlimited: info.unlimited, limit_source: info.source,
    used_cents: used, used_cents_text: credit.usedCentsBig(req.userId).toString(), available_cents: info.unlimited ? null : Math.max(0, (info.limit_cents || 0) - used), loans, events,
    rate_mode: credit.loanRateMode(), rate_per_minute_pct: credit.minuteRateBpOf(req.userId)/100, interest_per_minute_1000_cents: Math.floor(100000*credit.minuteRateBpOf(req.userId)/10000), rate_pct: credit.rateBpOf(req.userId) / 100, rate_per_day_pct: credit.rateBpOf(req.userId) / 100, /* v1.23.41 每分钟利息金额显示 */ annual_rate_pct: +(credit.rateBpOf(req.userId) / 100 * 365).toFixed(2), example_1000_10d_cents: 100000 + Math.floor(100000 * credit.rateBpOf(req.userId) / 10000 * 10), term_days: credit.termDaysOf(req.userId),
    code_unlocked: !!(u && u.loan_code_limit_cents != null), account_frozen: !!(u && u.loan_frozen),
    frozen: { borrow: score < 400, spend: score < 350, social: score < 300 } });
});
router.post('/borrow', idemMiddleware('loan:borrow'), (req, res) => {
  credit.scanOverdue();
  const amount = require('../utils/validate').strictInt(req.body.amount_cents);
  if (amount === null) return res.status(400).json({ msg: '借款金额不合法（须为整数分且在可信范围内）' });
  if (amount < 100) return res.status(400).json({ msg: '借款金额至少 ¥1' });
  if (amount > 1000000000000000) return res.status(400).json({ msg: '单笔金额超出账本可信运算范围（防溢出）' });
  const risk = credit.loanRiskSettings(); /* fix1298 开放贷款申请开关真生效 */
  if (!risk.enabled) return res.status(403).json({ msg: '贷款申请已暂停开放，请稍后再来或联系站长' });
  const score = credit.scoreOf(req.userId);
  if (score < 400) return res.status(403).json({ msg: '信誉分低于 400，暂时不能借款，先把逾期的还清涨回来' });
  const u = db.prepare('SELECT created_at, loan_frozen FROM users WHERE id=?').get(req.userId);
  if (u.loan_frozen) return res.status(403).json({ msg: '账户因贷款逾期被冻结，先还清欠款' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password || req.body.payPassword) /* 与 verifyPayAuth 同口径兼容两种字段名 */;
  if (!pw.ok) return res.status(400).json(pw);
  // v1.18.9：默认无上限，新号首日 ¥100 封顶一并去掉；仅当后台改回有限额度时才按可用额度拦截
  const info2 = credit.limitInfo(req.userId);
  if (!info2.unlimited) {
    const avail = credit.creditLimitCents(req.userId) - credit.usedCents(req.userId);
    if (amount > avail) return res.status(400).json({ msg: '超过可用额度 ¥' + (Math.max(0, avail) / 100).toFixed(2) });
  }
  const now = Date.now();
  const termDays = credit.termDaysOf(req.userId);
  const rateMode=credit.loanRateMode(); const rateBp=rateMode==='minute'?credit.minuteRateBpOf(req.userId):credit.rateBpOf(req.userId);
  // v1.18.9 审计修复：建单+入账同一事务，杜绝有债无钱
  const pendingManual = risk.auto_approve_credit_score > 0 && score < risk.auto_approve_credit_score;
  const outBody = require('../utils/validate').withTxn(db, () => {
    const info = db.prepare("INSERT INTO loans(user_id, principal_cents, status, borrowed_at, due_at, source, created_at, rate_bp, term_days, rate_mode) VALUES (?,?,?,?,?, 'self',?,?,?,?)")
      .run(req.userId, amount, pendingManual ? 'pending' : 'active', now, now + termDays * 86400000, now, rateBp, termDays, rateMode);
    const loanId = Number(info.lastInsertRowid);
    if (!pendingManual) wallet.credit(req.userId, amount, 'loan_in', 0, 'loan_' + loanId, `贷款到账（期限 ${termDays} 天，日利率 ${rateBp / 100}% 单利）`);
    const body = { ok: true, pending: pendingManual, msg: pendingManual ? '已提交人工审批，批准后自动放款到钱包' : undefined, loanId, due_at: now + termDays * 86400000, rate_pct: rateBp / 100, rate_per_day_pct: rateBp / 100, annual_rate_pct: +(rateBp / 100 * 365).toFixed(2), term_days: termDays, repay_at_due_cents: amount + Math.floor(amount * rateBp / 10000 * termDays) };
    req.idemTxnFinalize(body, 200); /* fix1299 建单+放款+幂等结果同事务 */
    return body;
  });
  res.json(outBody);
});
/* 还款冻结报价：点「还款」先向服务端要一张 60 秒有效的冻结应还额。
   报价生成瞬间把 本金+截至此刻利息 定格；60 秒内按此数结算，期间利息停涨（结算只认快照，不再实时重算）。 */
/* fix1302 只有已放款（active/overdue）可还款：pending 未放款、rejected 已拒绝
   旧版只拦 repaid，pending/rejected 也能走报价+还款白扣钱包。 */
function loanRepayBlock(loan) {
  if (!loan) return '贷款不存在或已还清';
  if (loan.status === 'active' || loan.status === 'overdue') return null;
  if (loan.status === 'pending') return '这笔贷款还在审批中、尚未放款，不能还款';
  if (loan.status === 'rejected') return '这笔贷款申请已被拒绝、未放款，无需还款';
  if (loan.status === 'repaid') return '贷款不存在或已还清';
  return '这笔贷款当前状态（' + loan.status + '）不可还款';
}
router.post('/repay-quote', (req, res) => {
  try { credit.ensureQuoteTable(); } catch (e) { return res.status(500).json({ msg: '还款报价服务初始化失败，请稍后重试或联系站长' }); }
  credit.settleCoveredLoans(req.userId);
  const loanId = Number((req.body || {}).loanId);
  if (!Number.isInteger(loanId) || loanId <= 0) return res.status(400).json({ msg: '缺少贷款参数 loanId' });
  const loan = credit.loanRowBig(loanId, req.userId);
  const blockQ = loanRepayBlock(loan);
  if (blockQ) return res.status(400).json({ msg: blockQ });
  const atMs = Date.now();
  const owedB = credit.owedBigInt(loan, atMs); /* fix1299 BigInt 应还，突破 1e15 分 */
  if (owedB <= 0n) { credit.settleCoveredLoans(req.userId); return res.status(400).json({ msg: '这笔贷款已经结清' }); }
  if (owedB > 9223372036854775807n) return res.status(400).json({ msg: '应还金额超出账本可信运算范围，请联系站长处理' });
  const interestB = credit.interestBigInt(loan, atMs);
  const now = atMs;
  db.prepare('UPDATE loan_repay_quotes SET used=1 WHERE loan_id=? AND user_id=? AND used=0').run(loan.id, req.userId);
  const info = db.prepare('INSERT INTO loan_repay_quotes(loan_id, user_id, owed_cents, expires_at, created_at) VALUES (?,?,?,?,?)')
    .run(loan.id, req.userId, owedB, now + 60000, now);
  res.json({ ok: true, quote_id: Number(info.lastInsertRowid), loan_id: loan.id,
    owed_cents: clampSafeNumber(owedB), owed_cents_text: owedB.toString(),
    interest_cents: clampSafeNumber(interestB), interest_cents_text: interestB.toString(),
    principal_cents_text: credit.principalBigInt(loan).toString(),
    expires_at: now + 60000, server_now: now });
});
/* fix1299 还款金额解析：整数 number / 纯数字字符串 / amount_cents_text；
   布尔/数组/对象/小数/负数一律拒（不静默取整），超安全整数走字符串精确值 */
function parseRepayAmountB(req) {
  const raw = req.body.amount_cents_text != null && req.body.amount_cents_text !== ''
    ? req.body.amount_cents_text : req.body.amount_cents;
  if (raw == null || raw === '') return null; /* 未传=全额 */
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 ? BigInt(raw) : undefined;
  if (typeof raw === 'string' && /^\d{1,19}$/.test(raw.trim())) {
    const v = BigInt(raw.trim()); return v > 0n ? v : undefined;
  }
  return undefined; /* 畸形 */
}
router.post('/repay', idemMiddleware(req => 'loan:repay:' + ((req.body || {}).loanId || '')), (req, res) => {
  credit.settleCoveredLoans(req.userId);
  const loanId = Number((req.body || {}).loanId);
  if (!Number.isInteger(loanId) || loanId <= 0) return res.status(400).json({ msg: '缺少贷款参数 loanId' });
  const loan = credit.loanRowBig(loanId, req.userId);
  const blockR = loanRepayBlock(loan);
  if (blockR) return res.status(400).json({ msg: blockR });
  /* 应还额口径：带 quote_id 时只认冻结快照（校验归属/未用/未过期）；不带时退回实时计算（兼容旧客户端） */
  try { credit.ensureQuoteTable(); } catch (e) { return res.status(500).json({ msg: '还款服务初始化失败，请稍后重试或联系站长' }); }
  let owedB = null, quote = null;
  if (req.body.quote_id) {
    quote = db.prepare('SELECT id, loan_id, user_id, CAST(owed_cents AS TEXT) owed_cents_text, expires_at, used FROM loan_repay_quotes WHERE id=? AND loan_id=? AND user_id=?').get(Number(req.body.quote_id), loan.id, req.userId);
    if (!quote || quote.used) return res.status(400).json({ msg: '还款报价已失效，正在为你刷新报价', code: 'QUOTE_EXPIRED' });
    if (Date.now() > quote.expires_at) return res.status(400).json({ msg: '冻结报价已过期，正在为你刷新报价', code: 'QUOTE_EXPIRED' });
    owedB = parseBigIntValue(quote.owed_cents_text);
  } else {
    owedB = credit.owedBigInt(loan);
  }
  if (owedB <= 0n) return res.status(400).json({ msg: '这笔贷款已经结清' });
  const wantB = parseRepayAmountB(req);
  if (wantB === undefined) return res.status(400).json({ msg: '还款金额不正确，请输入大于 0 的整数分金额' });
  const amountB = wantB === null || wantB > owedB ? owedB : wantB; /* 全额/超额钳到应还，单笔 BigInt 结算 */
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password || req.body.payPassword) /* 与 verifyPayAuth 同口径兼容两种字段名 */;
  if (!pw.ok) return res.status(400).json(pw);
  // 扣款+报价作废+贷款状态+幂等结果同一事务，杜绝已扣未还/已还结果未落库
  let outBody; try { outBody = require('../utils/validate').withTxn(db, () => {
    /* 事务内复查贷款状态，防并发双还（幂等占位之外再兜一层） */
    const cur = credit.loanRowBig(loan.id, req.userId);
    const blockT = loanRepayBlock(cur); /* 事务内复查已放款状态，防报价后被拒/状态变更仍扣款 */
    if (blockT) { const e = new Error(blockT); e.loanBizFail = true; throw e; }
    if (quote) {
      const q2 = db.prepare('SELECT used FROM loan_repay_quotes WHERE id=?').get(quote.id);
      if (!q2 || q2.used) { const e = new Error('还款报价已失效，正在为你刷新报价'); e.loanBizFail = true; e.code = 'QUOTE_EXPIRED'; throw e; }
    }
    if (!wallet.debit(req.userId, amountB, 'loan_repay', 0, 'loan_' + loan.id, '贷款还款（本金+利息）')) { const e = new Error(wallet.debitFailMsg(req.userId, amountB, 'loan_repay')); e.loanBizFail = true; throw e; }
    if (quote) db.prepare('UPDATE loan_repay_quotes SET used=1 WHERE id=?').run(quote.id);
    /* 还清判定只用本次快照 owedB：高于实时计息的旧实现曾出现「扣款后再涨利息→永远还不清」 */
    const done = amountB >= owedB;
    const repaidTotalB = credit.repaidBigInt(cur) + amountB;
    if (done) {
      db.prepare('UPDATE loans SET repaid_cents=?, status=? WHERE id=?').run(repaidTotalB, 'repaid', loan.id);
      if (cur.status === 'overdue') credit.changeScore(req.userId, 20, '逾期后还清（#' + loan.id + '），部分恢复');
      else credit.changeScore(req.userId, 10, '按时还款（#' + loan.id + '）');
      credit.syncCreditBlocks(req.userId);
      credit.maybeUnfreeze(req.userId);
    } else {
      /* 部分还款按冻结快照入账：剩余欠款 = 快照应还 − 本次实还，整体转为新本金并重置计息起点 */
      db.prepare('UPDATE loans SET principal_cents=?, repaid_cents=0, borrowed_at=? WHERE id=?').run(owedB - amountB, Date.now(), loan.id);
    }
    const body = { ok: true, paid_cents: clampSafeNumber(amountB), paid_cents_text: amountB.toString(),
      owed_cents: clampSafeNumber(owedB), owed_cents_text: owedB.toString(),
      remaining_cents: clampSafeNumber(owedB - amountB), remaining_cents_text: (owedB - amountB).toString(),
      frozen: !!quote, repaid_cents: clampSafeNumber(done ? repaidTotalB : amountB),
      repaid_cents_text: (done ? repaidTotalB : amountB).toString(), done, score: credit.scoreOf(req.userId) };
    req.idemTxnFinalize(body, 200); /* fix1299 同事务落幂等结果 */
    return body;
  }); } catch (e) { if (e.loanBizFail) return res.status(400).json({ msg: e.message, code: e.code }); throw e; }
  res.json(outBody);
});
/* 单笔贷款详情 + 历史账单（借/还逐笔明细，走钱包账本 ref=loan_<id>，与「历史账单」同源） */
router.get('/:id/history', (req, res) => {
  credit.settleCoveredLoans(req.userId);
  const loan = credit.loanRowBig(Number(req.params.id), req.userId);
  if (!loan) return res.status(404).json({ msg: '贷款不存在' });
  const txns = db.prepare("SELECT id, type, amount_cents, note, created_at FROM wallet_txns WHERE user_id=? AND ref=? AND type IN ('loan_in','loan_repay') ORDER BY id ASC")
    .all(req.userId, 'loan_' + loan.id);
  res.json({ loan: loanOut(loan), txns });
});
/* 输入后台邀请码 → 解锁码面额度（limit_cents = -1 为无限制；老码无额度值时按后台默认码面额度兼容） */
/* (32·M) 兑换端点防爆破：此前无限流，4 位起的短码可被高速枚举（码面最高=无限额度）。
   与 /api/invite/redeem 同口径：每用户 10 次/分钟（含失败尝试），超限 429。 */
const loanRedeemHits = new Map();
router.post('/redeem-code', (req, res) => {
  const hits = (loanRedeemHits.get(req.userId) || []).filter(t => Date.now() - t < 60000);
  if (hits.length >= 10) return res.status(429).json({ msg: '尝试太频繁，请 1 分钟后再试' });
  hits.push(Date.now());
  loanRedeemHits.set(req.userId, hits);
  const code = String(req.body.code || '').trim().toUpperCase();
  const row = db.prepare('SELECT * FROM loan_codes WHERE code=? AND enabled=1').get(code);
  if (!row) return res.status(400).json({ msg: '邀请码无效' });
  if (row.max_uses > 0 && row.used_count >= row.max_uses) return res.status(400).json({ msg: '这个邀请码已被用完' });
  const limit = row.limit_cents == null ? credit.loanCodeLimit() : row.limit_cents;
  /* v1.23.60 同一用户同一码只能兑换一次：防反复扣次数/覆盖降额 */
  db.exec('CREATE TABLE IF NOT EXISTS loan_code_redeems(user_id INTEGER, code_id INTEGER, created_at INTEGER, PRIMARY KEY(user_id, code_id))');
  const ins = db.prepare('INSERT OR IGNORE INTO loan_code_redeems(user_id,code_id,created_at) VALUES(?,?,?)').run(req.userId, row.id, Date.now());
  if (!ins.changes) return res.status(400).json({ msg: '你已经兑换过这个邀请码，额度已解锁，不用重复兑换' });
  db.prepare('UPDATE loan_codes SET used_count=used_count+1 WHERE id=?').run(row.id);
  db.prepare('UPDATE users SET loan_code_limit_cents=? WHERE id=?').run(limit, req.userId);
  res.json({ ok: true, limit_cents: limit === -1 ? null : limit, unlimited: limit === -1 });
});

/* ================= v1.23.59 统一还款中心 =================
   信誉分一键查看全部欠款、同一界面还清，不跳转：贷款/股票负余额/统一交易欠款/
   税单/先享后付/借条/AA分账/股权质押/拍卖未付。一次支付密码，逐笔事务结算，
   余额不足时已还的落账、没还的逐笔说明原因，绝不整单 500、绝不重复扣。 */
function tableExists1292(name) {
  try { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch { return false; }
}
function taxDue1292(b) {
  const tax = Math.max(0, Number(b.tax_cents) || 0);
  let late = Math.max(0, Number(b.late_fee_cents) || 0);
  const due = Number(b.due_at) || 0;
  if (due && Date.now() > due && tax > 0) {
    const cfgN = (k, d) => { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); const n = r ? Number(r.value) : NaN; return Number.isFinite(n) ? n : d; } catch { return d; } };
    const days = Math.floor((Date.now() - due) / 86400000);
    late = Math.max(late, Math.min(Math.floor(tax * cfgN('tax_late_cap_bp', 5000) / 10000),
      Math.floor(tax * cfgN('tax_late_bp_day', 5) * days / 10000)));
  }
  return tax + late;
}
function collectDebts1292(uid) {
  credit.settleCoveredLoans(uid);
  const items = [];
  const push = (kind, id, title, amount, extra) => {
    amount = Math.floor(Number(amount) || 0);
    if (amount > 0) items.push({ kind, id: id == null ? null : Number(id), title, amount_cents: amount, ...(extra || {}) });
  };
  db.prepare("SELECT " + credit.LOAN_COLS_BIG + " FROM loans WHERE user_id=? AND status IN ('active','overdue') ORDER BY due_at ASC, id ASC").all(uid)
    .forEach(l => { const owedB = credit.owedBigInt(l);
      push('loan', l.id, '贷款 #' + l.id + (l.status === 'overdue' ? '（已逾期）' : ''), clampSafeNumber(owedB),
        { due_at: l.due_at, overdue: l.status === 'overdue', partial: true, amount_cents_text: owedB.toString() }); });
  if (tableExists1292('stock_accounts')) {
    const a = db.prepare('SELECT debt_cents, frozen FROM stock_accounts WHERE user_id=?').get(uid);
    if (a) push('stock_debt', null, '股票负余额（还清解冻炒股账户）', a.debt_cents, { partial: true });
  }
  let tradeDebt = 0;
  if (tableExists1292('t118_acc')) { const a = db.prepare('SELECT debt_cents FROM t118_acc WHERE user_id=?').get(uid); tradeDebt += Math.max(0, Number(a && a.debt_cents) || 0); }
  if (tableExists1292('t118_credit')) { const a = db.prepare('SELECT debt_cents FROM t118_credit WHERE user_id=?').get(uid); tradeDebt += Math.max(0, Number(a && a.debt_cents) || 0); }
  push('trade_debt', null, '统一交易欠款（全仓/融券）', tradeDebt, { partial: true });
  if (tableExists1292('tax_bills')) db.prepare("SELECT * FROM tax_bills WHERE user_id=? AND status='unpaid' ORDER BY period ASC").all(uid)
    .forEach(b => push('tax', b.id, '税单 ' + b.period + '（含滞纳金）', taxDue1292(b), { due_at: b.due_at }));
  if (tableExists1292('shop_orders')) db.prepare("SELECT * FROM shop_orders WHERE user_id=? AND status='pending' ORDER BY due_at ASC").all(uid)
    .forEach(o => push('bnpl', o.id, '先享后付：' + (o.item_name || '商品'), o.price_cents, { due_at: o.due_at }));
  if (tableExists1292('ious')) db.prepare(`SELECT i.*, u.username peer_name FROM ious i LEFT JOIN users u ON u.id=i.from_id
      WHERE i.to_id=? AND i.status='active' ORDER BY i.due_at ASC`).all(uid)
    .forEach(i => push('iou', i.id, '借条：欠 ' + (i.peer_name || '好友'), i.amount_cents, { due_at: i.due_at }));
  if (tableExists1292('split_bills')) db.prepare("SELECT * FROM split_bills WHERE status='open' ORDER BY id ASC").all()
    .forEach(b => { let m = [], paid = []; try { m = JSON.parse(b.members || '[]').map(Number); paid = JSON.parse(b.paid || '[]').map(Number); } catch {}
      if (m.includes(uid) && !paid.includes(uid) && b.creator_id !== uid) push('split', b.id, 'AA分账：' + (b.title || ''), b.per_cents); });
  if (tableExists1292('eq_pledges')) db.prepare("SELECT * FROM eq_pledges WHERE user_id=? AND status IN ('active','defaulted') ORDER BY id ASC").all(uid)
    .forEach(pg => { const debt = pg.status === 'defaulted' ? pg.shortfall_cents
      : (Number(pg.loan_cents) || 0) + Math.floor((Number(pg.loan_cents) || 0) * (Number(pg.rate_bp) || 0) / 10000 * Math.max(0, (Date.now() - pg.created_at) / 86400000) / 365);
      push('pledge', pg.id, '股权质押 #' + pg.id + (pg.status === 'defaulted' ? '（强平差额）' : '（还清解押）'), debt); });
  if (tableExists1292('auctions')) db.prepare("SELECT * FROM auctions WHERE top_bidder=? AND status='unpaid' ORDER BY id ASC").all(uid)
    .forEach(a => push('auction', a.id, '拍卖未付：' + (a.name || ''), a.top_cents));
  const total = items.reduce((s2, i) => s2 + i.amount_cents, 0);
  let balance = 0;
  try { balance = Number(wallet.walletOf(uid).balance_cents) || 0; } catch {}
  return { items, total_cents: total, total_cents_text: items.reduce((a, i) => a + parseBigIntValue(i.amount_cents_text != null ? i.amount_cents_text : i.amount_cents), 0n).toString(), balance_cents: balance, score: credit.scoreOf(uid),
    account_frozen: !!((db.prepare('SELECT loan_frozen FROM users WHERE id=?').get(uid) || {}).loan_frozen) };
}
router.get('/debts', (req, res) => {
  try { res.json({ ok: true, ...collectDebts1292(req.userId) }); }
  catch (e) { console.error('debts list', e); res.status(500).json({ msg: '欠款查询失败，请稍后重试' }); }
});
function repayOne1292(uid, kind, id, want) {
  if (kind !== 'loan' && typeof want === 'string') want = Math.floor(Number(want)) || null; /* fix1299 文本金额仅贷款走 BigInt */
  const withTxn = require('../utils/validate').withTxn;
  const debitOrFail = (amount, type, peer, ref, note) => {
    if (!wallet.debit(uid, amount, type, peer || 0, ref || '', note)) {
      const e = new Error(wallet.debitFailMsg(uid, amount, type)); e.biz1292 = true; throw e;
    }
  };
  return withTxn(db, () => {
    if (kind === 'loan') {
      const loan = credit.loanRowBig(id, uid);
      if (!loan || loan.status === 'repaid') throw Object.assign(new Error('贷款不存在或已还清'), { biz1292: true });
      const owedB = credit.owedBigInt(loan); /* fix1299 统一还款贷款项同样 BigInt 全额 */
      const wantB = want == null ? owedB : parseBigIntValue(want);
      const amountB = wantB > 0n && wantB < owedB ? wantB : owedB;
      debitOrFail(amountB, 'loan_repay', 0, 'loan_' + loan.id, '统一还款·贷款还款');
      if (amountB >= owedB) {
        db.prepare("UPDATE loans SET repaid_cents=?, status='repaid' WHERE id=?").run(credit.repaidBigInt(loan) + amountB, loan.id);
        credit.changeScore(uid, loan.status === 'overdue' ? 20 : 10, '统一还款还清贷款 #' + loan.id);
        credit.syncCreditBlocks(uid); credit.maybeUnfreeze(uid);
      } else {
        db.prepare('UPDATE loans SET principal_cents=?, repaid_cents=0, borrowed_at=? WHERE id=?').run(owedB - amountB, Date.now(), loan.id);
      }
      return { paid_cents: clampSafeNumber(amountB), paid_cents_text: amountB.toString(),
        remaining_cents: clampSafeNumber(owedB - amountB), remaining_cents_text: (owedB - amountB).toString() };
    }
    if (kind === 'stock_debt') {
      const a = db.prepare('SELECT * FROM stock_accounts WHERE user_id=?').get(uid);
      if (!a || !(a.debt_cents > 0)) throw Object.assign(new Error('没有股票负余额'), { biz1292: true });
      const amount = Math.min(a.debt_cents, want || a.debt_cents);
      debitOrFail(amount, 'stock_debt', 0, '', '统一还款·偿还股票负余额');
      const left = a.debt_cents - amount;
      db.prepare('UPDATE stock_accounts SET debt_cents=?, frozen=? WHERE user_id=?').run(left, left > 0 ? 1 : 0, uid);
      try { db.prepare(`INSERT INTO stock_margin_ledger(user_id,type,amount_cents,balance_after_cents,debt_after_cents,equity_after_cents,note,created_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(uid, 'debt_repay', amount, a.cash_cents || 0, left, (a.cash_cents || 0) - left, '统一还款偿还负余额', Date.now()); } catch {}
      if (left <= 0) credit.changeScore(uid, 10, '还清股票负余额，账户解冻');
      return { paid_cents: amount, remaining_cents: left };
    }
    if (kind === 'trade_debt') {
      let left = 0, accDebt = 0, creditDebt = 0;
      if (tableExists1292('t118_acc')) { const a = db.prepare('SELECT debt_cents FROM t118_acc WHERE user_id=?').get(uid); accDebt = Math.max(0, Number(a && a.debt_cents) || 0); }
      if (tableExists1292('t118_credit')) { const a = db.prepare('SELECT debt_cents FROM t118_credit WHERE user_id=?').get(uid); creditDebt = Math.max(0, Number(a && a.debt_cents) || 0); }
      const owed = accDebt + creditDebt;
      if (owed <= 0) throw Object.assign(new Error('没有统一交易欠款'), { biz1292: true });
      const amount = Math.min(owed, want || owed);
      debitOrFail(amount, 'trade_debt_repay', 0, '', '统一还款·偿还统一交易欠款');
      let rest = amount;
      const payAcc = Math.min(rest, accDebt);
      if (payAcc > 0) { db.prepare('UPDATE t118_acc SET debt_cents=debt_cents-? WHERE user_id=?').run(payAcc, uid); rest -= payAcc; }
      if (rest > 0) db.prepare('UPDATE t118_credit SET debt_cents=debt_cents-? WHERE user_id=?').run(rest, uid);
      left = owed - amount;
      try { const a2 = db.prepare('SELECT cash_cents FROM t118_acc WHERE user_id=?').get(uid);
        db.prepare('INSERT INTO t118_ledger(user_id,type,amount_cents,balance_after,note,created_at) VALUES(?,?,?,?,?,?)')
          .run(uid, 'debt_repay', amount, a2 ? a2.cash_cents : 0, '统一还款偿还欠款', Date.now()); } catch {}
      if (left <= 0) credit.changeScore(uid, 10, '还清统一交易欠款');
      return { paid_cents: amount, remaining_cents: left };
    }
    if (kind === 'tax') {
      const b = db.prepare("SELECT * FROM tax_bills WHERE id=? AND user_id=? AND status='unpaid'").get(id, uid);
      if (!b) throw Object.assign(new Error('税单不存在或已缴纳'), { biz1292: true });
      const total = taxDue1292(b);
      if (total > 0) debitOrFail(total, 'tax_pay', 0, 'TAXBILL' + b.id, '统一还款·' + b.period + ' 税单缴纳（含滞纳金）');
      let restored = 0;
      if ((b.penalty_points || 0) > 0) { restored = Math.ceil(b.penalty_points / 2); credit.changeScore(uid, restored, '税务缴清恢复信誉分 ' + b.period); }
      db.prepare("UPDATE tax_bills SET status='paid',paid_at=?,late_fee_cents=?,restored_points=? WHERE id=?")
        .run(Date.now(), total - (b.tax_cents || 0), restored, b.id);
      return { paid_cents: total, remaining_cents: 0 };
    }
    if (kind === 'bnpl') {
      const o = db.prepare("SELECT * FROM shop_orders WHERE id=? AND user_id=? AND status='pending'").get(id, uid);
      if (!o) throw Object.assign(new Error('先享后付订单不存在或已处理'), { biz1292: true });
      debitOrFail(o.price_cents, 'shop_bnpl_repay', 0, o.item_id, '统一还款·先享后付付款：' + o.item_name);
      db.prepare("UPDATE shop_orders SET status='paid', paid_at=? WHERE id=?").run(Date.now(), o.id);
      return { paid_cents: o.price_cents, remaining_cents: 0 };
    }
    if (kind === 'iou') {
      const iou = db.prepare("SELECT * FROM ious WHERE id=? AND to_id=? AND status='active'").get(id, uid);
      if (!iou) throw Object.assign(new Error('借条不存在或已归还'), { biz1292: true });
      debitOrFail(iou.amount_cents, 'iou_repay', iou.from_id, '', '统一还款·归还借条');
      wallet.credit(iou.from_id, iou.amount_cents, 'iou_back', uid, '', '借条收回');
      db.prepare("UPDATE ious SET status='repaid' WHERE id=?").run(iou.id);
      credit.changeScore(uid, iou.due_at >= Date.now() ? 5 : 2, '归还借条');
      return { paid_cents: iou.amount_cents, remaining_cents: 0 };
    }
    if (kind === 'split') {
      const b = db.prepare("SELECT * FROM split_bills WHERE id=? AND status='open'").get(id);
      if (!b) throw Object.assign(new Error('AA分账不存在或已结清'), { biz1292: true });
      let members = [], paid = [];
      try { members = JSON.parse(b.members || '[]').map(Number); paid = JSON.parse(b.paid || '[]').map(Number); } catch {}
      if (b.creator_id === uid) throw Object.assign(new Error('你是这笔分账的发起人，不用付给自己'), { biz1292: true }); /* v1.23.60 防发起人自付刷完成 */
      if (!members.includes(uid) || paid.includes(uid)) throw Object.assign(new Error('这笔分账你已付过或不在成员中'), { biz1292: true });
      debitOrFail(b.per_cents, 'split_pay', b.creator_id, 'split_' + b.id, '统一还款·AA分账：' + b.title);
      wallet.credit(b.creator_id, b.per_cents, 'split_recv', uid, 'split_' + b.id, 'AA收款：' + b.title);
      paid.push(uid);
      db.prepare('UPDATE split_bills SET paid=?, status=? WHERE id=?')
        .run(JSON.stringify(paid), members.every(m => paid.includes(m)) ? 'done' : 'open', b.id);
      return { paid_cents: b.per_cents, remaining_cents: 0 };
    }
    if (kind === 'pledge') {
      const pg = db.prepare("SELECT * FROM eq_pledges WHERE id=? AND user_id=? AND status IN ('active','defaulted')").get(id, uid);
      if (!pg) throw Object.assign(new Error('质押不存在或已结清'), { biz1292: true });
      const debt = pg.status === 'defaulted' ? pg.shortfall_cents
        : (Number(pg.loan_cents) || 0) + Math.floor((Number(pg.loan_cents) || 0) * (Number(pg.rate_bp) || 0) / 10000 * Math.max(0, (Date.now() - pg.created_at) / 86400000) / 365);
      if (!(debt > 0)) throw Object.assign(new Error('无待偿金额'), { biz1292: true });
      debitOrFail(debt, 'eq_pledge_repay', 0, pg.market + ':' + pg.code, '统一还款·股权质押还款');
      db.prepare("UPDATE eq_pledges SET status='repaid',repaid_cents=?,shortfall_cents=0,closed_at=? WHERE id=?").run(debt, Date.now(), pg.id);
      return { paid_cents: debt, remaining_cents: 0 };
    }
    if (kind === 'auction') {
      const a = db.prepare("SELECT * FROM auctions WHERE id=? AND top_bidder=? AND status='unpaid'").get(id, uid);
      if (!a) throw Object.assign(new Error('拍卖未付单不存在或已处理'), { biz1292: true });
      debitOrFail(a.top_cents, 'auction_pay', a.seller_id, '', '统一还款·拍卖成交：' + a.name);
      wallet.credit(a.seller_id, a.top_cents, 'auction_income', uid, '', '拍卖成交收款：' + a.name);
      db.prepare("UPDATE auctions SET status='settled' WHERE id=?").run(a.id);
      return { paid_cents: a.top_cents, remaining_cents: 0 };
    }
    throw Object.assign(new Error('未知欠款类型'), { biz1292: true });
  });
}
router.post('/debts/repay', idemMiddleware('loan:debts-repay'), (req, res) => {
  const body = req.body || {};
  let targets;
  if (body.all) {
    targets = collectDebts1292(req.userId).items.map(i => ({ kind: i.kind, id: i.id, amount_cents: i.amount_cents_text != null ? i.amount_cents_text : i.amount_cents, title: i.title }));
  } else if (Array.isArray(body.items) && body.items.length) {
    targets = body.items.slice(0, 100).map(i => ({ kind: String(i.kind || ''), id: i.id == null ? null : Number(i.id),
      amount_cents: i.amount_cents_text != null ? String(i.amount_cents_text)
        : i.amount_cents == null ? null : (typeof i.amount_cents === 'string' && /^\d{1,19}$/.test(i.amount_cents.trim()) ? i.amount_cents.trim() : Math.floor(Number(i.amount_cents))),
      title: String(i.title || i.kind || '') }));
  } else return res.status(400).json({ msg: '请选择要还的欠款' });
  if (!targets.length) { const empty = { ok: true, paid_cents: 0, results: [], msg: '没有欠款，全部结清', ...collectDebts1292(req.userId) };
    req.idemTxnFinalize(empty, 200); return res.json(empty); }
  const pw = wallet.checkPayPw(req.userId, body.pay_password || body.payPassword);
  if (!pw.ok) return res.status(400).json(pw);
  /* fix1300 多笔统一还款+幂等结果同一外层事务:逐笔内层 SAVEPOINT 失败只回滚该笔,
     成功笔与 idem done 一起提交/回滚,消除「已还多笔、结果未落库」崩溃窗口后重放重复还。
     部分成功同样落 done(F-10),重放回原结果不重复扣。 */
  const outBody = require('../utils/validate').withTxn(db, () => {
    const results = [];
    let paidTotal = 0, paidTotalB = 0n;
    for (const t of targets) {
      try {
        const r = repayOne1292(req.userId, t.kind, t.id, t.amount_cents);
        paidTotal += r.paid_cents; paidTotalB += parseBigIntValue(r.paid_cents_text != null ? r.paid_cents_text : r.paid_cents);
        results.push({ kind: t.kind, id: t.id, title: t.title, ok: true, ...r });
      } catch (e) {
        results.push({ kind: t.kind, id: t.id, title: t.title, ok: false, msg: e.biz1292 ? e.message : '这笔还款失败，请稍后重试' });
        if (!e.biz1292) console.error('debts repay', t.kind, e);
      }
    }
    const after = collectDebts1292(req.userId);
    const bodyOut = { ok: true, all_ok: results.every(r => r.ok), partial: results.some(r => r.ok) && results.some(r => !r.ok), paid_cents: clampSafeNumber(paidTotalB), paid_cents_text: paidTotalB.toString(), results, ...after,
      msg: after.total_cents <= 0 ? '全部欠款已还清' : '已还 ¥' + (paidTotal / 100).toFixed(2) + '，还剩 ¥' + (after.total_cents / 100).toFixed(2) };
    req.idemTxnFinalize(bodyOut, 200); /* fix1300 同事务落幂等结果 */
    return bodyOut;
  });
  res.json(outBody);
});

module.exports = router;
