/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R7) 存款系统（按设计文档 13/25）：活期（积数法按日计息、随时取）+ 定期（7/30/90/180/365 天单利、
   到期自动转存可关、提前支取按活期利率重算）。利率后台可调（site_settings），开户时快照利率。
   资金走钱包 credit/debit（原子扣减+哈希链账本），利息由平台发放（txn 类型 deposit_interest）。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { idemMiddleware } = require('../utils/idempotency1289');
const router = express.Router();
router.use(auth);
const V = require('../utils/validate'); // (v1.16.0·①)

db.exec(`CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  principal_cents INTEGER NOT NULL,
  rate_bp INTEGER NOT NULL,
  term_days INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active',
  auto_renew INTEGER DEFAULT 1,
  accrued_cents INTEGER DEFAULT 0,
  opened_at INTEGER NOT NULL,
  matures_at INTEGER DEFAULT 0,
  last_accrual_at INTEGER NOT NULL,
  closed_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_deposits_user ON deposits(user_id, status);`);

const DAY = 86400000;
const now = () => Date.now();
function settingInt(key, dflt) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); const n = r ? Number(r.value) : NaN; return Number.isFinite(n) && n >= 0 ? Math.min(n, 20000) : dflt; } // (v1.16.0·①) 年利率钳制 ≤200%，误填超大值不再造天文利息
/* 年利率（万分比 bp）：活期默认 200（2%），定期默认按设计表 500/600/700/800/900 */
function rates() {
  return {
    demand_bp: settingInt('deposit_rate_demand_bp', 200),
    fixed: { 7: settingInt('deposit_rate_7_bp', 500), 30: settingInt('deposit_rate_30_bp', 600), 90: settingInt('deposit_rate_90_bp', 700), 180: settingInt('deposit_rate_180_bp', 800), 365: settingInt('deposit_rate_365_bp', 900) },
  };
}
const interestFor = (principal, rateBp, days) => Math.floor(principal * rateBp * days / (10000 * 365));

/* 活期结息到 accrued_cents（按整天） */
function settleDemand(d) {
  if (d.kind !== 'demand' || d.status !== 'active') return d;
  const days = Math.floor((now() - d.last_accrual_at) / DAY);
  if (days > 0 && d.principal_cents > 0) {
    const gain = interestFor(d.principal_cents, d.rate_bp, days);
    // (v1.16.0·①) 以 last_accrual_at 为版本条件：并发两次结息只有一次生效，防利息重复累加
    const upd = db.prepare('UPDATE deposits SET accrued_cents=accrued_cents+?, last_accrual_at=last_accrual_at+? WHERE id=? AND status=\'active\' AND last_accrual_at=?')
      .run(gain, days * DAY, d.id, d.last_accrual_at);
    if (upd.changes) { d.accrued_cents += gain; d.last_accrual_at += days * DAY; }
  }
  return d;
}
/* 定期到期处理：自动转存（利息并入本金续存同期限）或到期返还钱包 */
function settleFixed(d, wallet) {
  if (d.kind !== 'fixed' || d.status !== 'active' || !d.matures_at || now() < d.matures_at) return d;
  const interest = interestFor(d.principal_cents, d.rate_bp, d.term_days);
  if (d.auto_renew) {
    // (v1.16.0·①) 以旧 matures_at 为条件推进：并发查看/支取时转存只发生一次，不重复并息
    const upd = db.prepare('UPDATE deposits SET principal_cents=principal_cents+?, opened_at=?, matures_at=?, last_accrual_at=? WHERE id=? AND status=\'active\' AND matures_at=?')
      .run(interest, now(), now() + d.term_days * DAY, now(), d.id, d.matures_at);
    if (upd.changes) { d.principal_cents += interest; d.opened_at = now(); d.matures_at = now() + d.term_days * DAY; }
  } else {
    /* (v1.16.0·①) 先条件关单再入账且同一事务：旧版先 credit 后关单，
       并发两次查看到期存款会各入账一次（重复到账），关单失败也已入账。 */
    V.withTxn(db, () => {
      const upd = db.prepare("UPDATE deposits SET status='closed', closed_at=? WHERE id=? AND status='active'").run(now(), d.id);
      if (!upd.changes) return;
      wallet.credit(d.user_id, d.principal_cents + interest, 'deposit_mature', 0, 'D' + d.id, '定期存款到期（本金+利息）');
    });
    d.status = 'closed';
  }
  return d;
}
function view(d, wallet) {
  d = settleFixed({ ...d }, wallet);
  if (d.status === 'active') d = settleDemand(d);
  const fresh = db.prepare('SELECT * FROM deposits WHERE id=?').get(d.id);
  return { ...fresh, total_cents: fresh.principal_cents + (fresh.accrued_cents || 0) };
}

router.get('/products', (req, res) => {
  res.json({ rates: rates(), demand_min_cents: 100, fixed_min_cents: 10000, note: '活期按日计息随时可取；定期提前支取按活期利率重算；利率以后台设置为准，开户时快照。' });
});
router.get('/mine', (req, res) => {
  const wallet = require('./wallet');
  const rows = db.prepare('SELECT * FROM deposits WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId);
  res.json(rows.map(d => view(d, wallet)));
});
router.post('/open', idemMiddleware('deposit:open'), (req, res) => {
  const wallet = require('./wallet');
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：休息时间存款操作已暂停', code: 'TEEN_QUIET' });
  const kind = (req.body || {}).kind;
  if (kind !== 'fixed' && kind !== 'demand') return res.status(400).json({ msg: '存款类型不对（demand 活期 / fixed 定期）' }); /* fix1302 */
  const amount = V.amountCents((req.body || {}).amount_cents, 200000000) || 0; // (v1.16.0·①) 严格整数分，不静默取整/类型混淆
  const R = rates();
  if (kind === 'demand' && amount < 100) return res.status(400).json({ msg: '活期起存 ¥1' });
  if (kind === 'fixed' && !R.fixed[Number((req.body || {}).term_days)]) return res.status(400).json({ msg: '期限可选 7/30/90/180/365 天' });
  if (kind === 'fixed' && amount < 10000) return res.status(400).json({ msg: '定期起存 ¥100' });
  { const pw = wallet.verifyPayAuth(req.userId, amount, req); if (!pw.ok) return wallet.payAuthFail(res, pw); } // 存入存款扣钱包余额验密
  /* (v1.16.0·①) 扣款+建单同一事务：旧版先 debit 后 INSERT，建单失败钱就没了且无存款单 */
  try {
    const outBody = V.withTxn(db, () => {
      let id;
      if (kind === 'demand') {
        if (!wallet.debit(req.userId, amount, 'deposit_in', 0, '', '存入活期存款')) throw new Error(wallet.debitFailMsg(req.userId, amount, 'deposit_in'));
        const info = db.prepare('INSERT INTO deposits (user_id, kind, principal_cents, rate_bp, term_days, auto_renew, opened_at, last_accrual_at) VALUES (?,?,?,?,?,0,?,?)')
          .run(req.userId, 'demand', amount, R.demand_bp, 0, now(), now());
        id = Number(info.lastInsertRowid);
      } else {
        const term = Number((req.body || {}).term_days);
        if (!wallet.debit(req.userId, amount, 'deposit_in', 0, '', `存入定期存款 ${term} 天`)) throw new Error(wallet.debitFailMsg(req.userId, amount, 'deposit_in'));
        const info = db.prepare('INSERT INTO deposits (user_id, kind, principal_cents, rate_bp, term_days, auto_renew, opened_at, matures_at, last_accrual_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(req.userId, 'fixed', amount, R.fixed[term], term, (req.body || {}).auto_renew === 0 ? 0 : 1, now(), now() + term * DAY, now());
        id = Number(info.lastInsertRowid);
      }
      const body = { ok: true, id };
      req.idemTxnFinalize(body, 200); /* fix1299 扣款+建单+幂等结果同事务 */
      return body;
    });
    return res.json(outBody);
  } catch (e) { return res.status(400).json({ msg: e.message }); }
});
/* 支取：活期可部分（本金+已结利息一并按比例？简化：先取利息再取本金）；定期只能全额（提前按活期重算） */
router.post('/:id/withdraw', idemMiddleware(req => 'deposit:withdraw:' + req.params.id), (req, res) => {
  const wallet = require('./wallet');
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：休息时间存款操作已暂停', code: 'TEEN_QUIET' });
  let d = db.prepare('SELECT * FROM deposits WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!d || d.status !== 'active') return res.status(404).json({ msg: '存款不存在或已关闭' });
  { const pwD = wallet.verifyPayAuth(req.userId, Math.max(1, d.principal_cents || 1), req, { allowExempt: false });
    if (!pwD.ok) return wallet.payAuthFail(res, pwD); } /* F-06 支取验密，与股票/彩票出金同口径 */
  d = view(d, wallet);
  if (d.status !== 'active') return res.status(400).json({ msg: '该存款刚到期已自动返还钱包' });
  if (d.kind === 'demand') {
    const total = d.principal_cents + d.accrued_cents;
    /* (v1.16.0·①) 传了 amount_cents 就必须合法：旧版畸形金额（'abc'/true）被当成
       「没传」直接全额支取。没传仍为全额（兼容旧客户端）。 */
    const rawAmt = (req.body || {}).amount_cents;
    const parsed = rawAmt === undefined || rawAmt === null ? total : V.amountCents(rawAmt, 200000000);
    if (!parsed) return res.status(400).json({ msg: '金额不正确' });
    const amount = Math.min(total, parsed);
    if (amount <= 0) return res.status(400).json({ msg: '金额不正确' });
    const fromInterest = Math.min(d.accrued_cents, amount);
    const fromPrincipal = amount - fromInterest;
    const closing = d.principal_cents - fromPrincipal <= 0 && d.accrued_cents - fromInterest <= 0;
    let outBody;
    try {
      outBody = V.withTxn(db, () => {
        // 条件扣减：本金/利息足够且仍 active 才推进，与入账同事务，防并发双支取/半截状态
        const upd = db.prepare(`UPDATE deposits SET principal_cents=principal_cents-?, accrued_cents=accrued_cents-?, status=?, closed_at=?
          WHERE id=? AND status='active' AND principal_cents>=? AND accrued_cents>=?`)
          .run(fromPrincipal, fromInterest, closing ? 'closed' : 'active', closing ? now() : 0, d.id, fromPrincipal, fromInterest);
        if (!upd.changes) throw new Error('存款状态已变化，请刷新后重试');
        wallet.credit(req.userId, amount, 'deposit_out', 0, 'D' + d.id, '活期存款支取');
        const body = { ok: true, amount_cents: amount, interest_part_cents: fromInterest };
        req.idemTxnFinalize(body, 200); /* fix1299 支取+入账+幂等结果同事务 */
        return body;
      });
    } catch (e) { return res.status(400).json({ msg: e.message }); }
    return res.json(outBody);
  }
  // 定期全额支取：未到期按活期利率重算已持有天数利息
  const heldDays = Math.max(0, Math.floor((now() - d.opened_at) / DAY));
  const interest = now() >= d.matures_at
    ? interestFor(d.principal_cents, d.rate_bp, d.term_days)
    : interestFor(d.principal_cents, rates().demand_bp, heldDays);
  const total = d.principal_cents + interest;
  let outBody;
  try {
    outBody = V.withTxn(db, () => {
      const upd = db.prepare("UPDATE deposits SET status='closed', closed_at=? WHERE id=? AND status='active'").run(now(), d.id);
      if (!upd.changes) throw new Error('该存款已支取或已关闭');
      wallet.credit(req.userId, total, now() >= d.matures_at ? 'deposit_mature' : 'deposit_out', 0, 'D' + d.id, now() >= d.matures_at ? '定期到期支取' : '定期提前支取（按活期计息）');
      const body = { ok: true, amount_cents: total, interest_cents: interest, early: now() < d.matures_at };
      req.idemTxnFinalize(body, 200); /* fix1299 同事务 */
      return body;
    });
  } catch (e) { return res.status(400).json({ msg: e.message }); }
  res.json(outBody);
});
router.post('/:id/auto-renew', (req, res) => {
  const d = db.prepare('SELECT * FROM deposits WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!d || d.kind !== 'fixed') return res.status(404).json({ msg: '定期存款不存在' });
  db.prepare('UPDATE deposits SET auto_renew=? WHERE id=?').run((req.body || {}).on ? 1 : 0, d.id);
  res.json({ ok: true, auto_renew: !!(req.body || {}).on });
});

module.exports = router;
