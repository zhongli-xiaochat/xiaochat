/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 税务档案与年度汇算：全站统一税率（utils/tax，默认 20%）；年度汇算返还 30% 是返还比例、不是税率（全年纳税 ≥¥500 → 返还已纳税额 30%，每人每年一次）。历史流水按当时税率落账、不追溯。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { idemMiddleware } = require('../utils/idempotency1289');
const router = express.Router();
const { safeArr } = require('../utils/safeparse1298');
router.use(auth);
const taxMod = require('../utils/tax'); // 建表 + 统一税率

router.get('/archive', (req, res) => {
  const rows = db.prepare('SELECT * FROM tax_records WHERE user_id=? ORDER BY id DESC LIMIT 200').all(req.userId);
  const byMonth = {};
  // v1.18.9 审计修复：总额/月汇总全量聚合，不再只算最近200条
  let total = db.prepare('SELECT COALESCE(SUM(tax_cents),0) s FROM tax_records WHERE user_id=?').get(req.userId).s;
  for (const r of db.prepare('SELECT tax_cents, created_at FROM tax_records WHERE user_id=?').all(req.userId)) {
    const d = new Date(r.created_at);
    const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    byMonth[k] = (byMonth[k] || 0) + r.tax_cents;
  }
  res.json({ records: rows, by_month: byMonth, total_cents: total,
    tax_rate_bp: taxMod.taxRateBp(), tax_enabled: taxMod.taxEnabled(),
    refund_rate_bp: taxMod.REFUND_RATE_BP, refund_min_tax_cents: taxMod.REFUND_MIN_TAX_CENTS,
    note: `全站统一税率 ${(taxMod.taxRateBp() / 100).toFixed(0)}%（彩票中奖/拍卖成交全额计税，转账赠与只税超过 ¥200 的部分）；年度汇算返还 30% 是返还比例、不是税率。` });
});
router.get('/summary', (req, res) => {
  const year = Number.isInteger(Number(req.query.year)) && Number(req.query.year) >= 2000 ? Number(req.query.year) : new Date().getFullYear();
  const start = new Date(year, 0, 1).getTime(), end = new Date(year + 1, 0, 1).getTime();
  const total = db.prepare('SELECT COALESCE(SUM(tax_cents),0) s FROM tax_records WHERE user_id=? AND created_at>=? AND created_at<?').get(req.userId, start, end).s;
  const settled = db.prepare('SELECT * FROM tax_settlements WHERE user_id=? AND year=?').get(req.userId, year);
  res.json({ year, tax_total_cents: total, tax_rate_bp: taxMod.taxRateBp(), refund_rate_bp: taxMod.REFUND_RATE_BP, refund_eligible: total >= taxMod.REFUND_MIN_TAX_CENTS, refund_preview_cents: total >= taxMod.REFUND_MIN_TAX_CENTS ? Math.floor(total * taxMod.REFUND_RATE_BP / 10000) : 0, settled: settled || null });
});
router.post('/settle-year', (req, res) => {
  const year = Number((req.body || {}).year);
  if (!Number.isInteger(year) || year < 2000 || year >= new Date().getFullYear()) return res.status(400).json({ msg: '只能汇算已结束的年度' });
  const start = new Date(year, 0, 1).getTime(), end = new Date(year + 1, 0, 1).getTime();
  const total = db.prepare('SELECT COALESCE(SUM(tax_cents),0) s FROM tax_records WHERE user_id=? AND created_at>=? AND created_at<?').get(req.userId, start, end).s;
  if (total < taxMod.REFUND_MIN_TAX_CENTS) return res.status(400).json({ msg: `全年纳税 ¥${(total / 100).toFixed(2)}，未达 ¥500 汇算返还门槛` });
  const refund = Math.floor(total * taxMod.REFUND_RATE_BP / 10000); // 返还比例 30%（非税率）
  try {
    // v1.18.9 审计修复：标记+入账同一事务，入账失败不吞返还
    require('../utils/validate').withTxn(db, () => {
      db.prepare('INSERT INTO tax_settlements (user_id, year, tax_total_cents, refund_cents, created_at) VALUES (?,?,?,?,?)').run(req.userId, year, total, refund, Date.now());
      require('./wallet').credit(req.userId, refund, 'tax_refund', 0, 'TAX' + year, `${year} 年度汇算返还（返还已纳税额的 30%，返还比例非税率）`);
    });
  } catch (e) { return res.status(400).json({ msg: /UNIQUE|constraint/i.test(e.message) ? '该年度已汇算过' : '汇算失败请重试' }); }
  res.json({ ok: true, refund_cents: refund });
});

/* ================= v1.23.2 税务重做：累进分档 + 应税收入自动计税 + 税单申报缴纳 ================= */
const { adminAuth, hasPerm, isOwner } = require('../middleware/admin-auth');
db.exec(`CREATE TABLE IF NOT EXISTS tax_bills(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, period TEXT NOT NULL,
  income_cents INTEGER NOT NULL DEFAULT 0, taxable_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0, detail TEXT DEFAULT '[]', status TEXT NOT NULL DEFAULT 'unpaid',
  created_at INTEGER NOT NULL, paid_at INTEGER DEFAULT 0, UNIQUE(user_id, period));
CREATE TABLE IF NOT EXISTS tax_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_kind TEXT DEFAULT '', actor_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER NOT NULL);`);
const DEFAULT_BRACKETS = [ // 月应税收入累进（分）：上限/税率bp
  { up_to_cents: 500000, rate_bp: 0 }, { up_to_cents: 2000000, rate_bp: 500 },
  { up_to_cents: 5000000, rate_bp: 1000 }, { up_to_cents: 20000000, rate_bp: 2000 },
  { up_to_cents: 100000000, rate_bp: 3000 }, { up_to_cents: 0, rate_bp: 4000 }];
function brackets() {
  try {
    const r = db.prepare("SELECT value FROM site_settings WHERE key='tax_brackets_json'").get();
    if (r && r.value) { const a = JSON.parse(r.value); if (Array.isArray(a) && a.length) return a; }
  } catch {}
  return DEFAULT_BRACKETS;
}
function progressiveTax(incomeCents, br) {
  br = br || brackets();
  let prev = 0, tax = 0; const detail = [];
  for (const b of br) {
    const up = b.up_to_cents > 0 ? b.up_to_cents : Infinity;
    const seg = Math.max(0, Math.min(incomeCents, up) - prev);
    const t = Math.floor(seg * b.rate_bp / 10000);
    if (seg > 0) detail.push({ from_cents: prev, to_cents: up === Infinity ? 0 : up, rate_bp: b.rate_bp, seg_cents: seg, tax_cents: t });
    tax += t; prev = up;
    if (incomeCents <= up) break;
  }
  return { tax_cents: tax, detail };
}
// 应税收入：钱包正向入账，排除充值/转账入/贷款/退款/汇算返还/冻结解冻等非收入
const NON_INCOME = ['recharge','transfer_in','loan','loan_disburse','loan_in','refund','tax_refund','vpay_unfreeze','deposit_back','deposit_principal','withdraw_back','admin_adjust','newcomer_gift','welcome_grant','signup_bonus','register_gift','stock_out','deposit_out','deposit_mature','trade118_out','lottery_account_withdraw','wheel_account_withdraw','redpacket_in','qr_receive','vpay_pay_in','iou_back','iou_in','split_recv','auction_income','jar_shared_back','fin_back','wealth_out','arena_out','fx_out','eq_refund','eq_pledge_loan','crowd_in','transfer_claim','lottery_margin_withdraw','wealth_redeem','econ_hedge_redeem','fin_out','fx_exchange_in','stock_bot_out','transfer_refund','redpacket_refund','lottery1183_refund','vpay_pending_settle','vpay_refund_in','vpay_fee_refund','margin_withdraw','stock_margin_withdraw','trade_margin_withdraw','wheel_withdraw','deposit_withdraw','loan_refund']; /* fix1297 本金提回/退款不计税补齐实际type */ /* F-09 本金返回/内部划转/贷款不计税 */
function periodRange(period) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
  if (!m) return null;
  const y = +m[1], mo = +m[2]; if (mo < 1 || mo > 12) return null;
  return { start: new Date(y, mo - 1, 1).getTime(), end: new Date(y, mo, 1).getTime(), period: m[1] + '-' + m[2] };
}
function incomeOf(uid, start, end) {
  const ph = NON_INCOME.map(() => '?').join(',');
  const r = db.prepare(`SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) c FROM wallet_txns WHERE user_id=? AND amount_cents>0 AND type NOT IN (${ph}) AND created_at>=? AND created_at<?`).get(uid, ...NON_INCOME, start, end);
  const byType = db.prepare(`SELECT type, COALESCE(SUM(amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents>0 AND type NOT IN (${ph}) AND created_at>=? AND created_at<? GROUP BY type ORDER BY s DESC`).all(uid, ...NON_INCOME, start, end);
  return { income_cents: r.s, count: r.c, by_type: byType };
}
function taxAudit(kind, id, action, detail) {
  try { db.prepare('INSERT INTO tax_audit(actor_kind,actor_id,action,detail,created_at) VALUES (?,?,?,?,?)').run(kind, id || 0, action, String(detail || '').slice(0, 500), Date.now()); } catch {}
}
/* v1.23.43 税务重设计：最低税/使用金额/年月账单/一键缴税/逾期扣信誉 */
for (const [col, def] of [['usage_cents','INTEGER DEFAULT 0'],['due_at','INTEGER DEFAULT 0'],['late_fee_cents','INTEGER DEFAULT 0'],['penalty_tier','INTEGER DEFAULT 0'],['penalty_points','INTEGER DEFAULT 0'],['restored_points','INTEGER DEFAULT 0']]) {
  try { db.exec('ALTER TABLE tax_bills ADD COLUMN ' + col + ' ' + def); } catch {}
}
const taxCfgN = (k, d) => { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); const n = r ? Number(r.value) : NaN; return Number.isFinite(n) ? n : d; } catch { return d; } };
const taxConfig = () => ({
  min_tax_cents: Math.max(0, Math.floor(taxCfgN('tax_min_cents', 100))),
  due_day: Math.min(28, Math.max(1, Math.floor(taxCfgN('tax_due_day', 15)))),
  late_bp_day: Math.max(0, Math.floor(taxCfgN('tax_late_bp_day', 5))),
  late_cap_bp: Math.max(0, Math.floor(taxCfgN('tax_late_cap_bp', 5000))),
  penalty_tiers: (() => { try { const r = db.prepare("SELECT value FROM site_settings WHERE key='tax_penalty_tiers_json'").get(); const a = r && JSON.parse(r.value); if (Array.isArray(a) && a.length) return a; } catch {} return [{ days: 1, points: 5 }, { days: 8, points: 15 }, { days: 31, points: 30 }, { days: 91, points: 50 }]; })(),
  restore_ratio_bp: Math.min(10000, Math.max(0, Math.floor(taxCfgN('tax_restore_ratio_bp', 5000)))),
});
function usageOf(uid, start, end) {
  const r = db.prepare("SELECT COALESCE(SUM(-amount_cents),0) s, COUNT(*) c FROM wallet_txns WHERE user_id=? AND amount_cents<0 AND type NOT IN ('tax_pay','vpay_freeze') AND created_at>=? AND created_at<?").get(uid, start, end);
  return { usage_cents: r.s, count: r.c };
}
function dueAtOf(period) { const pr = periodRange(period); if (!pr) return 0; const d = new Date(pr.end); return new Date(d.getFullYear(), d.getMonth(), taxConfig().due_day, 23, 59, 59).getTime(); }
function calcTax(uid, pr) {
  const inc = incomeOf(uid, pr.start, pr.end), use = usageOf(uid, pr.start, pr.end);
  const prog = taxMod.taxEnabled() ? progressiveTax(inc.income_cents) : { tax_cents: 0, detail: [] };
  const minTax = taxMod.taxEnabled() && (inc.income_cents > 0 || use.usage_cents > 0) ? taxConfig().min_tax_cents : 0;
  return { income_cents: inc.income_cents, income_by_type: inc.by_type, usage_cents: use.usage_cents,
    progressive_cents: prog.tax_cents, min_tax_cents: minTax, tax_cents: Math.max(prog.tax_cents, minTax), detail: prog.detail };
}
function overdueInfo(b, at) {
  const due = b.due_at || dueAtOf(b.period);
  const days = b.status === 'paid' || !due ? 0 : Math.max(0, Math.floor(((at || Date.now()) - due) / 86400000));
  const cfg = taxConfig();
  const late = days > 0 ? Math.min(Math.floor(b.tax_cents * cfg.late_cap_bp / 10000), Math.floor(b.tax_cents * cfg.late_bp_day * days / 10000)) : 0;
  let tier = 0, points = 0;
  /* fix1302 零税单不扣信誉:无收入无使用月份税额0,逾期不罚(旧版逐张扣分把新用户扣到0冻结) */
  if ((b.tax_cents || 0) > 0) cfg.penalty_tiers.forEach((t, i) => { if (days >= t.days) { tier = i + 1; points = t.points; } });
  return { due_at: due, overdue_days: days, late_fee_cents: late, penalty_tier: tier, penalty_points: points, total_due_cents: b.tax_cents + late };
}
function applyOverduePenalty(b) {
  if (!b || b.status === 'paid') return b;
  const info = overdueInfo(b);
  if (info.penalty_tier > (b.penalty_tier || 0) && info.penalty_points > (b.penalty_points || 0)) {
    const delta = info.penalty_points - (b.penalty_points || 0);
    try { require('../utils/credit').changeScore(b.user_id, -delta, '税务逾期 ' + b.period + ' 扣信誉分'); } catch {}
    db.prepare('UPDATE tax_bills SET penalty_tier=?,penalty_points=?,late_fee_cents=?,due_at=? WHERE id=?')
      .run(info.penalty_tier, info.penalty_points, info.late_fee_cents, info.due_at, b.id);
    taxAudit('system', 0, 'overdue_penalty', 'bill=' + b.id + ' user=' + b.user_id + ' days=' + info.overdue_days + ' -' + delta + '分');
    return db.prepare('SELECT * FROM tax_bills WHERE id=?').get(b.id);
  }
  if (info.late_fee_cents !== (b.late_fee_cents || 0) || info.due_at !== (b.due_at || 0))
    db.prepare('UPDATE tax_bills SET late_fee_cents=?,due_at=? WHERE id=?').run(info.late_fee_cents, info.due_at, b.id);
  return db.prepare('SELECT * FROM tax_bills WHERE id=?').get(b.id);
}
function billView(b) { if (!b) return null; const info = overdueInfo(b); return { ...b, detail: safeArr(b.detail), ...info }; }
function ensureBill(uid, period) {
  const pr = periodRange(period); const calc = calcTax(uid, pr);
  let old = db.prepare('SELECT * FROM tax_bills WHERE user_id=? AND period=?').get(uid, pr.period);
  if (old && old.status === 'paid') return old;
  if (old) db.prepare('UPDATE tax_bills SET income_cents=?,taxable_cents=?,tax_cents=?,usage_cents=?,due_at=?,detail=? WHERE id=?')
    .run(calc.income_cents, calc.income_cents, calc.tax_cents, calc.usage_cents, dueAtOf(pr.period), JSON.stringify(calc.detail), old.id);
  else db.prepare('INSERT INTO tax_bills(user_id,period,income_cents,taxable_cents,tax_cents,usage_cents,due_at,detail,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(uid, pr.period, calc.income_cents, calc.income_cents, calc.tax_cents, calc.usage_cents, dueAtOf(pr.period), JSON.stringify(calc.detail), 'unpaid', Date.now());
  return applyOverduePenalty(db.prepare('SELECT * FROM tax_bills WHERE user_id=? AND period=?').get(uid, pr.period));
}
function payBill(uid, bill, wallet) {
  /* F-08 同一事务：条件更新账单+扣款+记税+恢复信誉，任一步失败全回滚，重试不重复扣 */
  return require('../utils/validate').withTxn(db, () => {
    bill = applyOverduePenalty(bill);
    const info = overdueInfo(bill); const total = info.total_due_cents;
    const upd = db.prepare("UPDATE tax_bills SET status='paid',paid_at=?,late_fee_cents=? WHERE id=? AND status='unpaid'")
      .run(Date.now(), info.late_fee_cents, bill.id);
    if (!upd.changes) throw Object.assign(new Error('该税单已缴纳'), { status: 400 });
    if (total > 0) {
      const d = wallet.debit(uid, total, 'tax_pay', 0, 'TAXBILL' + bill.id, bill.period + ' 税单缴纳（含滞纳金）');
      if (!d || d.ok === false) throw Object.assign(new Error(wallet.debitFailMsg(uid, total, 'tax_pay') || '余额不足'), { status: 400 });
      taxMod.recordTax(uid, 'income_tax', 'bill:' + bill.id, bill.income_cents, bill.tax_cents, 0);
    }
    let restored = 0;
    if ((bill.penalty_points || 0) > 0) {
      restored = Math.ceil(bill.penalty_points * taxConfig().restore_ratio_bp / 10000);
      if (restored > 0) require('../utils/credit').changeScore(uid, restored, '税务缴清恢复信誉分 ' + bill.period);
      db.prepare('UPDATE tax_bills SET restored_points=? WHERE id=?').run(restored, bill.id);
    }
    taxAudit('user', uid, 'bill_pay', 'bill=' + bill.id + ' tax=' + bill.tax_cents + ' late=' + info.late_fee_cents + ' restored=' + restored);
    return { bill: billView(db.prepare('SELECT * FROM tax_bills WHERE id=?').get(bill.id)), paid_cents: total, restored_points: restored };
  });
}
/* fix1302 存量补救:零税单误扣的信誉分一次性全额恢复+零税单标已缴(标记防重复) */
try {
  const flag = db.prepare("SELECT value FROM site_settings WHERE key='fix1302_tax_zero_repair'").get();
  if (!flag) {
    const rows = db.prepare("SELECT user_id, COALESCE(SUM(penalty_points),0) pts FROM tax_bills WHERE tax_cents<=0 AND penalty_points>0 GROUP BY user_id").all();
    for (const r of rows) { try { require('../utils/credit').changeScore(r.user_id, r.pts, '税务零税单误扣信誉分恢复'); } catch {} }
    db.prepare("UPDATE tax_bills SET status='paid',paid_at=?,penalty_points=0,penalty_tier=0 WHERE tax_cents<=0 AND status='unpaid'").run(Date.now());
    db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('fix1302_tax_zero_repair','1')").run();
  }
} catch {}
router.get('/overview', (req, res) => {
  const now = new Date(); const year = now.getFullYear();
  const cur = periodRange(year + '-' + String(now.getMonth() + 1).padStart(2, '0'));
  const calc = calcTax(req.userId, cur);
  let bills = db.prepare('SELECT * FROM tax_bills WHERE user_id=? ORDER BY period DESC LIMIT 24').all(req.userId).map(applyOverduePenalty).map(billView);
  const unpaid = bills.filter(b => b.status === 'unpaid').reduce((a, b) => a + b.total_due_cents, 0);
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const pr = periodRange(year + '-' + String(m).padStart(2, '0'));
    const c = calcTax(req.userId, pr);
    const bill = bills.find(b => b.period === pr.period);
    months.push({ period: pr.period, income_cents: c.income_cents, usage_cents: c.usage_cents,
      tax_cents: bill ? bill.tax_cents : c.tax_cents, status: bill ? bill.status : (m > now.getMonth() + 1 ? 'future' : 'unbilled'),
      late_fee_cents: bill ? bill.late_fee_cents : 0, overdue_days: bill ? bill.overdue_days : 0 });
  }
  const yearBill = { year, income_cents: months.reduce((a, x) => a + x.income_cents, 0),
    usage_cents: months.reduce((a, x) => a + x.usage_cents, 0),
    tax_cents: months.reduce((a, x) => a + x.tax_cents, 0),
    paid_cents: bills.filter(b => b.status === 'paid' && b.period.startsWith(year + '-')).reduce((a, b) => a + b.tax_cents + (b.late_fee_cents || 0), 0),
    unpaid_cents: unpaid, months };
  let credit = 500; try { credit = require('../utils/credit').scoreOf(req.userId); } catch {}
  res.json({ period: cur.period, income_cents: calc.income_cents, usage_cents: calc.usage_cents, income_by_type: calc.income_by_type,
    due_cents: calc.tax_cents, progressive_cents: calc.progressive_cents, min_tax_cents: calc.min_tax_cents,
    detail: calc.detail, brackets: brackets(), bills, unpaid_cents: unpaid, year_bill: yearBill, month_bill: months[now.getMonth()],
    config: taxConfig(), credit_score: credit,
    tax_enabled: taxMod.taxEnabled(), note: '用得多按累进多交，用得少至少交最低税（无收入无使用不交）；次月15日前缴，逾期滞纳金加扣信誉分，缴清恢复一半。' });
});
router.post('/bills/generate', (req, res) => {
  const pr = periodRange((req.body || {}).period) || periodRange(new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0'));
  if (pr.end > Date.now()) return res.status(400).json({ msg: pr.period + ' 还没结束，税单次月生成缴纳，不能提前锁单' }); /* fix1297 防预缴低税锁单逃税 */
  const old = db.prepare('SELECT * FROM tax_bills WHERE user_id=? AND period=?').get(req.userId, pr.period);
  if (old && old.status === 'paid') return res.status(400).json({ msg: pr.period + ' 税单已缴纳，不能重复生成' });
  const bill = ensureBill(req.userId, pr.period);
  taxAudit('user', req.userId, 'bill_generate', pr.period + ' tax=' + bill.tax_cents);
  res.json({ ok: true, bill: billView(bill) });
});
router.post('/pay-all', idemMiddleware('tax:pay-all'), (req, res) => {
  const wallet = require('./wallet');
  /* fix1297 一键缴税补生成最近12个已结束月份(历史漏单不再逃),当月未结束不锁单 */
  /* fix1302 只补注册后已结束月份,注册前不生成税单 */
  const _u = db.prepare('SELECT created_at FROM users WHERE id=?').get(req.userId);
  const _reg = _u && _u.created_at ? new Date(_u.created_at) : new Date();
  for (let i = 12; i >= 1; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
    if (d.getFullYear() * 12 + d.getMonth() < _reg.getFullYear() * 12 + _reg.getMonth()) continue;
    ensureBill(req.userId, d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
  /* fix1302 零税单直接标已缴,不悬空不扣分 */
  db.prepare("UPDATE tax_bills SET status='paid',paid_at=? WHERE user_id=? AND status='unpaid' AND tax_cents<=0").run(Date.now(), req.userId);
  let bills = db.prepare("SELECT * FROM tax_bills WHERE user_id=? AND status='unpaid' ORDER BY period").all(req.userId).map(applyOverduePenalty);
  const total = bills.reduce((a, b) => a + overdueInfo(b).total_due_cents, 0);
  if (total <= 0) { const empty = { ok: true, paid_cents: 0, count: 0, msg: '没有待缴税款' };
    req.idemTxnFinalize(empty, 200); return res.json(empty); }
  const pw = String((req.body || {}).pay_password || '');
  const chk = wallet.checkPayPw(req.userId, pw);
  if (!chk.ok) return res.status(400).json({ msg: chk.msg || '支付密码不正确', code: chk.code });
  /* fix1300 多笔缴税+幂等结果同一外层事务:逐笔 SAVEPOINT,部分成功与 idem done 一起提交,
     重放回原结果不重复缴;全失败整单回滚回 400(幂等占位释放可重试) */
  let outBody;
  try {
    outBody = require('../utils/validate').withTxn(db, () => {
      let paid = 0, restored = 0;
      try { for (const b of bills) { const r = payBill(req.userId, b, wallet); paid += r.paid_cents; restored += r.restored_points; } }
      catch (e) {
        if (paid > 0) { const partial = { ok: true, partial: true, paid_cents: paid, msg: '已缴 ¥' + (paid / 100).toFixed(2) + '，剩余税单未缴：' + e.message };
          req.idemTxnFinalize(partial, 200); return partial; }
        throw e;
      }
      const body = { ok: true, paid_cents: paid, count: bills.length, restored_points: restored, msg: '一键缴税完成' };
      req.idemTxnFinalize(body, 200);
      return body;
    });
  } catch (e) { return res.status(400).json({ msg: e.message, paid_cents: 0 }); }
  res.json(outBody);
});
router.post('/bills/:id/pay', idemMiddleware(req => 'tax:bill-pay:' + req.params.id), (req, res) => {
  const bill = db.prepare('SELECT * FROM tax_bills WHERE id=? AND user_id=?').get(+req.params.id, req.userId);
  if (!bill) return res.status(404).json({ msg: '税单不存在' });
  if (bill.status === 'paid') return res.status(400).json({ msg: '该税单已缴纳' });
  const _pr = periodRange(bill.period); if (_pr && _pr.end > Date.now()) return res.status(400).json({ msg: bill.period + ' 还没结束，不能提前缴纳锁单' });
  const wallet = require('./wallet');
  const total = overdueInfo(applyOverduePenalty(bill)).total_due_cents;
  if (total > 0) {
    const chk = wallet.checkPayPw(req.userId, String((req.body || {}).pay_password || ''));
    if (!chk.ok) return res.status(400).json({ msg: chk.msg || '支付密码不正确', code: chk.code });
  }
  try { const outBody = require('../utils/validate').withTxn(db, () => {
      const r = payBill(req.userId, bill, wallet);
      const body = { ok: true, ...r };
      req.idemTxnFinalize(body, 200); /* fix1300 缴税+幂等结果同事务 */
      return body;
    }); res.json(outBody); }
  catch (e) { res.status(400).json({ msg: e.message }); }
});
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (isOwner(req.admin) || hasPerm(req.admin, 'wallet')) return next();
  return res.status(403).json({ code: 403, msg: '无税务管理权限', perm: 'wallet' });
});
adminRouter.get('/state', (req, res) => {
  const bills = db.prepare('SELECT b.*,u.username,u.account FROM tax_bills b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.id DESC LIMIT 100').all().map(billView);
  const audit = db.prepare('SELECT * FROM tax_audit ORDER BY id DESC LIMIT 100').all();
  const agg = db.prepare("SELECT COALESCE(SUM(tax_cents),0) total, COALESCE(SUM(CASE WHEN status='paid' THEN tax_cents ELSE 0 END),0) paid, COALESCE(SUM(CASE WHEN status='unpaid' THEN tax_cents ELSE 0 END),0) unpaid, COUNT(*) c FROM tax_bills").get();
  res.json({ code: 0, data: { brackets: brackets(), tax_enabled: taxMod.taxEnabled(), flat_rate_bp: taxMod.taxRateBp(), config: taxConfig(), bills, audit, agg } });
});
adminRouter.post('/config', (req, res) => {
  const b = req.body || {};
  if (Array.isArray(b.brackets)) {
    const clean = b.brackets.map(x => ({ up_to_cents: Math.max(0, Math.floor(+x.up_to_cents || 0)), rate_bp: Math.min(10000, Math.max(0, Math.floor(+x.rate_bp || 0))) }))
      .filter((x, i, a) => i === a.length - 1 || x.up_to_cents > 0);
    if (!clean.length || clean.length > 12) return res.status(400).json({ code: 400, msg: '税率分档不合法' });
    for (let i = 1; i < clean.length - 1; i++) if (clean[i].up_to_cents <= clean[i - 1].up_to_cents) return res.status(400).json({ code: 400, msg: '分档上限须递增' });
    db.prepare("INSERT INTO site_settings(key,value) VALUES('tax_brackets_json',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(clean));
    taxAudit('admin', req.admin && req.admin.id, 'brackets_update', JSON.stringify(clean));
  }
  if (b.tax_enabled !== undefined) {
    db.prepare("INSERT INTO site_settings(key,value) VALUES('tax_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(b.tax_enabled ? '1' : '0');
    taxAudit('admin', req.admin && req.admin.id, 'tax_enabled', b.tax_enabled ? 'on' : 'off');
  }
  if (b.flat_rate_bp !== undefined) { taxMod.setTaxRateBp(b.flat_rate_bp); taxAudit('admin', req.admin && req.admin.id, 'flat_rate', String(b.flat_rate_bp)); }
  const setCfg = (k, v) => db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
  if (b.min_tax_cents !== undefined) setCfg('tax_min_cents', Math.max(0, Math.floor(+b.min_tax_cents || 0)));
  if (b.due_day !== undefined) setCfg('tax_due_day', Math.min(28, Math.max(1, Math.floor(+b.due_day || 15))));
  if (b.late_bp_day !== undefined) setCfg('tax_late_bp_day', Math.max(0, Math.floor(+b.late_bp_day || 0)));
  if (b.late_cap_bp !== undefined) setCfg('tax_late_cap_bp', Math.max(0, Math.floor(+b.late_cap_bp || 0)));
  if (b.restore_ratio_bp !== undefined) setCfg('tax_restore_ratio_bp', Math.min(10000, Math.max(0, Math.floor(+b.restore_ratio_bp || 0))));
  if (Array.isArray(b.penalty_tiers)) setCfg('tax_penalty_tiers_json', JSON.stringify(b.penalty_tiers.map(x => ({ days: Math.max(1, Math.floor(+x.days || 1)), points: Math.max(0, Math.floor(+x.points || 0)) })).sort((x, y) => x.days - y.days)));
  taxAudit('admin', req.admin && req.admin.id, 'tax_config1274', JSON.stringify(taxConfig()));
  res.json({ code: 0, data: { brackets: brackets(), tax_enabled: taxMod.taxEnabled(), flat_rate_bp: taxMod.taxRateBp(), config: taxConfig() } });
});
module.exports = router;
module.exports.adminRouter = adminRouter;
module.exports.progressiveTax = progressiveTax;
module.exports.taxConfig = taxConfig; module.exports.calcTax = calcTax; module.exports.overdueInfo = overdueInfo;
