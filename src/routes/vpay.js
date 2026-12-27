/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 虚拟支付整合接口（站内行情币）：三余额资产总览/即时付款/退款/账单凭证 +
 * 后台订单/渠道/费率/资金池/风控/对账。现实充值仅开关配置位，未接真实渠道；
 * 无提现。核心账务在 utils/vpay，钱包转账/充值/红包已同步落 vpay_orders。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const wallet = require('./wallet');
const vpay = require('../utils/vpay');
const V = require('../utils/validate');

const now = () => Date.now();
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d, virtual: true, notice: vpay.NOTICE });
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message, err_code: e.code || undefined, virtual: true });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const limitQ = req => clampInt(req.query.limit || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);

function requireWalletWrite(req) {
  if (!require('../utils/vip').isUnlocked(req.userId, 'wallet'))
    throw vpay.err('你的钱包功能已被管理员禁用', 403, 'WALLET_LOCKED');
  const fz = require('../utils/risk').walletFreezeInfo(req.userId);
  if (fz.frozen) throw vpay.err('你的钱包已被冻结：' + fz.reason, 403, 'WALLET_FROZEN');
  if (require('../utils/teen').teenBlocked(req.userId))
    throw vpay.err('青少年模式：22:30–06:00 休息时间，钱包操作已暂停', 403, 'TEEN_QUIET');
}
function verifyPay(uid, amount, req) {
  const pw = wallet.verifyPayAuth(uid, amount, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(vpay.err(pw.msg || '支付密码不正确'), { code: pw.code });
}

/* 退款核心（收款方 -> 付款方，可部分退；手续费按比例退回付款方）：
 * 调用方负责验密/权限；本函数单事务原子：扣收款方可用 + 入付款方可用 + 退费 + 订单状态。 */
function refundOrder(orderNo, amountCents, actor, req) {
  if (!vpay.cfg('refund_enabled')) throw vpay.err('退款已关闭', 403, 'REFUND_OFF');
  return vpay.withTxn(() => {
    const o = vpay.getOrder(orderNo);
    if (!o) throw vpay.err('订单不存在', 404);
    if (!['pay', 'transfer'].includes(o.kind))
      throw vpay.err('该订单类型不支持在此退款（' + o.kind + '，扫码支付走二维码退款审核）');
    if (!['settled', 'paid', 'partially_refunded'].includes(o.status))
      throw vpay.err('该订单状态不可退款（' + o.status + '）');
    const refundable = o.amount_cents - o.refunded_cents;
    const amount = amountCents == null ? refundable : Math.floor(Number(amountCents));
    if (!vpay.validAmount(amount) || amount > refundable)
      throw vpay.err('退款金额不合法（可退 ¥' + (refundable / 100).toFixed(2) + '）');
    if (!o.peer_id) throw vpay.err('订单无收款方，不可退款');
    if (!wallet.debit(o.peer_id, amount, 'vpay_refund_out', o.user_id, o.order_no, '退款支出（虚拟）'))
      throw vpay.err('收款方可用余额不足，无法退款：' + wallet.debitFailMsg(o.peer_id, amount, 'vpay_refund_out'));
    /* fix1297 转账优惠防套利:发送方只按实付比例收回(优惠补贴不退现金),两人循环退款不能造币 */
    let senderBack = amount;
    if (o.kind === 'transfer') {
      try { const t = db.prepare('SELECT paid_cents,amount_cents FROM transfers WHERE vpay_order_no=?').get(o.order_no);
        if (t && t.paid_cents != null && t.amount_cents > 0 && t.paid_cents < t.amount_cents) {
          const target = Math.floor(t.paid_cents * (o.refunded_cents + amount) / o.amount_cents);
          const prev = Math.floor(t.paid_cents * o.refunded_cents / o.amount_cents);
          senderBack = Math.max(0, target - prev);
        } } catch {}
    }
    if (senderBack > 0) wallet.credit(o.user_id, senderBack, 'vpay_refund_in', o.peer_id, o.order_no, '退款到账（虚拟）');
    let feeBack = 0;
    if (vpay.cfg('refund_fee_back') && o.fee_cents > 0 && o.amount_cents > 0) {
      const target = Math.floor(o.fee_cents * (o.refunded_cents + amount) / o.amount_cents);
      feeBack = Math.max(0, target - o.fee_refunded_cents);
      if (feeBack > 0) wallet.credit(o.user_id, feeBack, 'vpay_fee_refund', 0, o.order_no, '退款退手续费（虚拟）');
    }
    const newRefunded = o.refunded_cents + amount;
    const status = newRefunded >= o.amount_cents ? 'refunded' : 'partially_refunded';
    const updated = vpay.setOrderStatus(o.order_no, status, {
      refunded_cents: newRefunded, fee_refunded_cents: o.fee_refunded_cents + feeBack });
    vpay.audit(actor, 'refund', 'order', o.order_no, { amount_cents: amount, fee_back_cents: feeBack, status });
    const data = { order: vpay.orderView(updated), refund_cents: amount, fee_back_cents: feeBack,
      balances: vpay.balancesOf(o.user_id) };
    /* fix1300 用户端退款:扣收款方+退付款方+审计+幂等结果同事务(后台退款无 req 跳过) */
    if (req && typeof req.idemTxnFinalize === 'function')
      req.idemTxnFinalize({ code: 0, msg: '操作成功', data, virtual: true, notice: vpay.NOTICE }, 200);
    return data;
  });
}

/* ---------- 用户端 ---------- */
const router = express.Router(); router.use(auth);

router.get('/state', wrap(req => ({
  ...vpay.assetOverview(req.userId),
  orders: db.prepare('SELECT * FROM vpay_orders WHERE user_id=? OR peer_id=? ORDER BY id DESC LIMIT 20')
    .all(req.userId, req.userId).map(vpay.orderView),
})));
router.get('/channels', wrap(() => ({ channels: vpay.channels(), config: vpay.publicCfg() })));
router.get('/orders', wrap(req => {
  const limit = limitQ(req), page = pageQ(req);
  const status = String(req.query.status || '').slice(0, 30);
  const where = status ? '(user_id=? OR peer_id=?) AND status=?' : '(user_id=? OR peer_id=?)';
  const args = status ? [req.userId, req.userId, status] : [req.userId, req.userId];
  const total = db.prepare('SELECT COUNT(*) c FROM vpay_orders WHERE ' + where).get(...args).c;
  const items = db.prepare('SELECT * FROM vpay_orders WHERE ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit).map(vpay.orderView);
  return { items, total, page, limit };
}));
function voucher(orderNo, uid, isAdmin) {
  const o = vpay.getOrder(orderNo);
  if (!o || (!isAdmin && o.user_id !== uid && o.peer_id !== uid)) throw vpay.err('订单不存在', 404);
  const refs = [o.order_no];
  if (o.ref_type === 'transfer' && o.ref_id) refs.push('T' + o.ref_id);
  if (o.ref_type === 'redpacket' && o.ref_id) refs.push('P' + o.ref_id);
  const ph = refs.map(() => '?').join(',');
  const txns = db.prepare('SELECT id,user_id,type,amount_cents,peer_id,ref,note,created_at,hash FROM wallet_txns WHERE ref IN (' + ph + ') ORDER BY id')
    .all(...refs);
  const bucket = db.prepare('SELECT * FROM vpay_bucket_ledger WHERE order_no=? ORDER BY id').all(o.order_no);
  const holds = db.prepare('SELECT * FROM vpay_holds WHERE order_no=? ORDER BY id').all(o.order_no);
  return { voucher_no: o.order_no, order: vpay.orderView(o), wallet_txns: txns, bucket_ledger: bucket, holds,
    issued_at: now(), virtual: true, notice: vpay.NOTICE };
}
router.get('/orders/:orderNo', wrap(req => voucher(req.params.orderNo, req.userId, false)));
router.get('/bill', wrap(req => {
  const m = String(req.query.month || '');
  const mm = m.match(/^(\d{4})-(\d{2})$/);
  const base = mm ? new Date(Number(mm[1]), Number(mm[2]) - 1, 1) : (() => { const d = new Date(); d.setDate(1); return d; })();
  base.setHours(0, 0, 0, 0);
  const end = new Date(base.getFullYear(), base.getMonth() + 1, 1).getTime();
  const agg = db.prepare(`SELECT type, COUNT(*) c, COALESCE(SUM(amount_cents),0) s FROM wallet_txns
    WHERE user_id=? AND created_at>=? AND created_at<? GROUP BY type ORDER BY ABS(s) DESC`).all(req.userId, base.getTime(), end);
  const totals = agg.reduce((a, r) => {
    if (r.type === 'vpay_freeze' || r.type === 'vpay_unfreeze') a.internal_cents += Math.abs(r.s);
    else if (r.s >= 0) a.in_cents += r.s; else a.out_cents += -r.s;
    if (r.type === 'transfer_fee' || r.type === 'vpay_fee') a.fee_cents += -r.s;
    if (r.type === 'vpay_refund_in' || r.type === 'transfer_refund') a.refund_cents += r.s;
    return a;
  }, { in_cents: 0, out_cents: 0, fee_cents: 0, refund_cents: 0, internal_cents: 0 });
  const limit = limitQ(req), page = pageQ(req);
  const items = db.prepare(`SELECT t.*, u.username AS peer_name FROM wallet_txns t LEFT JOIN users u ON u.id=t.peer_id
    WHERE t.user_id=? AND t.created_at>=? AND t.created_at<? ORDER BY t.id DESC LIMIT ? OFFSET ?`)
    .all(req.userId, base.getTime(), end, limit, (page - 1) * limit);
  return { month: base.getFullYear() + '-' + String(base.getMonth() + 1).padStart(2, '0'),
    totals: { ...totals, net_cents: totals.in_cents - totals.out_cents }, by_type: agg, items, page, limit,
    balances: vpay.balancesOf(req.userId) };
}));
router.get('/ledger', wrap(req => {
  const limit = limitQ(req);
  const avail = db.prepare('SELECT id,type,amount_cents,peer_id,ref,note,created_at,hash FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT ?')
    .all(req.userId, limit).map(r => ({ ...r, bucket: 'available', delta_cents: r.amount_cents }));
  const bucket = db.prepare('SELECT * FROM vpay_bucket_ledger WHERE user_id=? ORDER BY id DESC LIMIT ?')
    .all(req.userId, limit).map(r => ({ id: 'b' + r.id, type: r.type, bucket: r.bucket,
      delta_cents: r.delta_cents, amount_cents: r.delta_cents, balance_after_cents: r.balance_after_cents,
      ref: r.ref, order_no: r.order_no, note: r.note, created_at: r.created_at }));
  const items = [...avail, ...bucket].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
  return { items, balances: vpay.balancesOf(req.userId) };
}));

/* 即时付款：扣付款方(金额+手续费) -> 收款方可用；大额风控门槛命中则转收款方待入账审核 */
router.post('/pay', wallet.idemMiddleware, wrap(req => {
  requireWalletWrite(req);
  const toId = V.validId((req.body || {}).to);
  const amount = V.amountCents((req.body || {}).amount_cents, 20000000);
  const note = V.cleanText((req.body || {}).note, 60);
  if (!toId || toId === req.userId) throw vpay.err('收款人不正确');
  if (!amount) throw vpay.err('金额不正确（需大于 0）');
  const target = db.prepare("SELECT id,is_ai FROM users WHERE id=? AND status='active'").get(toId);
  if (!target) throw vpay.err('对方不存在', 404);
  if (Number(target.is_ai) === 1) throw vpay.err('AI 助手是系统联系人，不能向它付款');
  const risk = vpay.riskCheck(req.userId, amount, 'pay');
  const fee = vpay.feeCalc('pay', amount);
  verifyPay(req.userId, amount, req);
  return vpay.withTxn(() => {
    const order = vpay.createOrder({ user_id: req.userId, peer_id: toId, kind: 'pay', channel: 'balance',
      amount_cents: amount, fee_cents: fee.fee_cents, status: risk.hold ? 'held' : 'pending',
      note: note || '即时付款（虚拟）', risk_flag: risk.flag });
    if (!wallet.debit(req.userId, amount, 'vpay_pay_out', toId, order.order_no, note || '即时付款（虚拟）'))
      throw vpay.err(wallet.debitFailMsg(req.userId, amount, 'vpay_pay_out'));
    if (fee.fee_cents > 0 && !wallet.debit(req.userId, fee.fee_cents, 'vpay_fee', toId, order.order_no, '付款手续费（虚拟）'))
      throw vpay.err(wallet.debitFailMsg(req.userId, fee.fee_cents, 'vpay_fee'));
    if (risk.hold) {
      vpay.pendingIn(toId, amount, { ref: order.order_no, orderNo: order.order_no,
        note: '大额付款待入账审核（虚拟）', actor: 'risk' });
    } else {
      wallet.credit(toId, amount, 'vpay_pay_in', req.userId, order.order_no, note || '即时付款到账（虚拟）');
      vpay.setOrderStatus(order.order_no, 'settled');
    }
    vpay.audit('user:' + req.userId, 'pay', 'order', order.order_no, { to: toId, amount_cents: amount, fee_cents: fee.fee_cents, held: risk.hold });
    const data = { order: vpay.orderView(vpay.getOrder(order.order_no)), held: risk.hold,
      balances: vpay.balancesOf(req.userId) };
    req.idemTxnFinalize({ code: 0, msg: '操作成功', data, virtual: true, notice: vpay.NOTICE }, 200); /* fix1300 同事务 */
    return data;
  });
}));
/* 收款方退款（验收款方支付密码） */
router.post('/refund', wallet.idemMiddleware, wrap(req => {
  requireWalletWrite(req);
  const orderNo = String((req.body || {}).order_no || '');
  const o = vpay.getOrder(orderNo);
  if (!o) throw vpay.err('订单不存在', 404);
  if (o.peer_id !== req.userId) throw vpay.err('只有收款方可以发起退款', 403);
  const amount = (req.body || {}).amount_cents == null ? (o.amount_cents - o.refunded_cents)
    : Math.floor(Number(req.body.amount_cents));
  verifyPay(req.userId, amount, req);
  /* fix1300 孤儿危险路由审查:保留。登录+仅收款方+验支付密码+钱包幂等+审计齐全 */
  return refundOrder(orderNo, amount, 'user:' + req.userId, req);
}));
/* 付款方取消待收款转账（未收款前撤回，退实付+手续费） */
router.post('/orders/:orderNo/cancel', wrap(req => {
  requireWalletWrite(req);
  const o = vpay.getOrder(req.params.orderNo);
  if (!o || o.user_id !== req.userId) throw vpay.err('订单不存在', 404);
  if (o.kind !== 'transfer' || o.status !== 'pending') throw vpay.err('该订单不可取消（' + o.kind + '/' + o.status + '）');
  return vpay.withTxn(() => {
    const t = db.prepare('SELECT * FROM transfers WHERE id=?').get(Number(o.ref_id));
    if (!t || t.status !== 'pending') throw vpay.err('该转账已处理，不可取消');
    const upd = db.prepare("UPDATE transfers SET status='refunded' WHERE id=? AND status='pending'").run(t.id);
    if (!upd.changes) throw vpay.err('该转账已处理，不可取消');
    const hold = vpay.holdByRef('T' + t.id, 'pending');
    if (hold) vpay.cancelPending(hold.id, { note: '发送方取消转账，待入账取消（虚拟）' });
    wallet.credit(req.userId, t.paid_cents != null ? t.paid_cents : t.amount_cents,
      'transfer_refund', t.to_id, 'T' + t.id, '取消转账退回');
    if (t.fee_cents > 0) wallet.credit(req.userId, t.fee_cents, 'transfer_fee_refund', t.to_id, o.order_no, '取消转账退手续费（虚拟）');
    const updated = vpay.setOrderStatus(o.order_no, 'refunded', { refunded_cents: t.amount_cents, fee_refunded_cents: t.fee_cents || 0 });
    vpay.audit('user:' + req.userId, 'transfer_cancel', 'order', o.order_no, { transfer_id: t.id });
    return { order: vpay.orderView(updated), balances: vpay.balancesOf(req.userId) };
  });
}));
/* 自助冻结/解冻（自己锁自己的钱，验支付密码；后台冻结不可自助解） */
router.post('/freeze', wallet.idemMiddleware, wrap(req => {
  requireWalletWrite(req);
  const amount = V.amountCents((req.body || {}).amount_cents, 20000000);
  if (!amount) throw vpay.err('冻结金额不正确');
  verifyPay(req.userId, amount, req);
  return vpay.withTxn(() => {
    const hold = vpay.freezeAvailable(req.userId, amount, {
      ref: 'self', note: V.cleanText((req.body || {}).note, 60) || '自助冻结（虚拟）', actor: 'self:' + req.userId });
    const data = { hold, balances: vpay.balancesOf(req.userId) };
    req.idemTxnFinalize({ code: 0, msg: '操作成功', data, virtual: true, notice: vpay.NOTICE }, 200); /* fix1300 同事务 */
    return data;
  });
}));
router.post('/holds/:id/release', wrap(req => {
  requireWalletWrite(req);
  const h = db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(Number(req.params.id));
  if (!h || h.user_id !== req.userId || h.bucket !== 'frozen') throw vpay.err('冻结记录不存在', 404);
  if (h.actor !== 'self:' + req.userId) throw vpay.err('该冻结由管理员设置，请联系站长解冻', 403);
  verifyPay(req.userId, h.amount_cents, req);
  return vpay.releaseFrozen(h.id, { actor: 'self:' + req.userId });
}));
/* 现实充值：仅配置位，开关开/关都明确未接通，绝不伪造到账。
   fix1300 孤儿危险路由审查:保留 403 占位(登录后才可达),尝试落审计,永不入账。 */
router.post('/recharge/real', wrap(req => {
  const channel = String((req.body || {}).channel || '');
  vpay.audit('user:' + req.userId, 'recharge_real_blocked', 'channel', channel.slice(0, 40), { ip: req.ip || '' });
  throw Object.assign(vpay.err('现实充值未接通：本站为站内币，未接微信/支付宝等真实渠道'
    + (channel ? '（' + channel + ' 仅为开关配置位）' : ''), 403, 'REAL_CHANNEL_NOT_CONNECTED'),
    { channels: vpay.channels() });
}));
router.post('/withdraw', wrap(req => {
  /* fix1300 孤儿危险路由审查:保留 403 占位,尝试落审计,永不扣款/出账 */
  vpay.audit('user:' + req.userId, 'withdraw_blocked', 'vpay', '', { ip: req.ip || '' });
  throw vpay.err('站内币不支持提现到外部', 403, 'VIRTUAL_WITHDRAW_DISABLED');
}));

/* ---------- 后台 ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => hasPerm(req.admin, 'wallet')
  ? next() : res.status(403).json({ code: 403, msg: '无钱包管理权限' }));
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      vpay.audit('admin:' + req.admin.id, action, 'vpay', '', { body: sanitize(req.body) });
      writeLog(req.admin.id, 'vpay_' + action, 'vpay', 0,
        { detail: JSON.stringify(sanitize(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};
const sanitize = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };

admin.get('/state', awrap('state', () => ({
  config: vpay.publicCfg(), config_meta: vpay.CFG, channels: vpay.channels(),
  pool: vpay.poolOverview(),
  recent_orders: db.prepare('SELECT * FROM vpay_orders ORDER BY id DESC LIMIT 30').all().map(vpay.orderView),
  risk_events: db.prepare('SELECT * FROM vpay_risk_events ORDER BY id DESC LIMIT 30').all(),
  holds: db.prepare("SELECT * FROM vpay_holds WHERE status='active' ORDER BY id DESC LIMIT 30").all(),
})));
admin.get('/orders', awrap('orders', req => {
  const limit = limitQ(req), page = pageQ(req);
  const status = String(req.query.status || '').slice(0, 30);
  const kind = String(req.query.kind || '').slice(0, 30);
  const conds = [], args = [];
  if (status) { conds.push('status=?'); args.push(status); }
  if (kind) { conds.push('kind=?'); args.push(kind); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM vpay_orders ' + where).get(...args).c;
  const items = db.prepare('SELECT * FROM vpay_orders ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit).map(vpay.orderView);
  // 扫码支付存量订单一并展示（统一订单视图，只读映射）
  let qrOrders = [];
  try {
    qrOrders = db.prepare('SELECT * FROM pay_order ORDER BY id DESC LIMIT 30').all().map(o => ({
      order_no: o.order_no, user_id: o.pay_uid, peer_id: o.receive_uid, kind: 'qr_pay',
      channel: o.channel || 'wallet', amount_cents: o.amount_cents, fee_cents: o.fee_cents,
      status: o.status, note: o.remark || '', created_at: o.created_at, virtual: true }));
  } catch {}
  return { items, total, page, limit, qr_orders: qrOrders };
}));
admin.get('/orders/:orderNo', awrap('order', req => voucher(req.params.orderNo, 0, true)));
admin.get('/channels', awrap('channels', () => ({ channels: vpay.channels(), config: vpay.publicCfg() })));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  const applied = {};
  const applyOne = (k, v) => { applied[k] = vpay.setCfg(k, v); };
  if (b.key != null) applyOne(String(b.key), b.value);
  else {
    for (const k of Object.keys(b)) if (!(k in vpay.CFG)) throw vpay.err('未知配置项：' + k);
    for (const k of Object.keys(b)) applyOne(k, b[k]);
  }
  return { applied, config: vpay.publicCfg(), channels: vpay.channels() };
}));
admin.get('/pool', awrap('pool', () => vpay.poolOverview()));
admin.get('/reconcile', awrap('reconcile', req => vpay.reconcile(req.query.limit)));
admin.post('/reconcile', awrap('reconcile_run', req => vpay.reconcile((req.body || {}).limit)));
admin.get('/risk', awrap('risk', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM vpay_risk_events').get().c;
  const items = db.prepare('SELECT * FROM vpay_risk_events ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit);
  return { items, total, page, limit, config: vpay.publicCfg() };
}));
admin.get('/holds', awrap('holds', req => {
  const limit = limitQ(req), page = pageQ(req);
  const status = String(req.query.status || 'active').slice(0, 20);
  const total = db.prepare('SELECT COUNT(*) c FROM vpay_holds WHERE status=?').get(status).c;
  const items = db.prepare('SELECT * FROM vpay_holds WHERE status=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(status, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));
/* 后台风控处置：冻结用户可用 / 解冻 / 没收进资金池 / 待入账放行 / 待入账拒绝退回付款方 */
admin.post('/hold', awrap('hold', req => {
  const b = req.body || {};
  const actor = 'admin:' + req.admin.id;
  const action = String(b.action || '');
  if (action === 'freeze') {
    const uid = V.validId(b.user_id);
    const amount = Math.floor(Number(b.amount_cents));
    if (!uid) throw vpay.err('用户不正确');
    if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid)) throw vpay.err('用户不存在', 404);
    const hold = vpay.freezeAvailable(uid, amount, {
      ref: 'admin', note: V.cleanText(b.note, 80) || '后台风控冻结（虚拟）', actor });
    return { hold, balances: vpay.balancesOf(uid) };
  }
  const holdId = Number(b.hold_id || b.id);
  if (!holdId) throw vpay.err('请提供 hold_id');
  const h = db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(holdId);
  if (!h) throw vpay.err('记录不存在', 404);
  if (action === 'release') return vpay.releaseFrozen(holdId, { actor, note: V.cleanText(b.note, 80) || undefined });
  if (action === 'forfeit') return vpay.forfeitFrozen(holdId, { actor, note: V.cleanText(b.note, 80) || undefined });
  if (action === 'settle_pending') {
    return vpay.withTxn(() => {
      const out = vpay.settlePending(holdId, { actor, note: '后台审核放行待入账（虚拟）' });
      if (h.order_no) vpay.setOrderStatus(h.order_no, 'settled');
      // 转账 hold：同步推进 transfers 状态，防收款方再 claim 双倍到账/过期再退款
      const tm = /^T(\d+)$/.exec(h.ref || '');
      if (tm) db.prepare("UPDATE transfers SET status='claimed' WHERE id=? AND status='pending'").run(Number(tm[1]));
      return out;
    });
  }
  if (action === 'reject_pending') {
    return vpay.withTxn(() => {
      const o = h.order_no ? vpay.getOrder(h.order_no) : null;
      const out = vpay.cancelPending(holdId, { actor, note: '后台审核拒绝，待入账退回（虚拟）' });
      const tm = /^T(\d+)$/.exec(h.ref || '');
      if (tm) {
        const t = db.prepare('SELECT * FROM transfers WHERE id=?').get(Number(tm[1]));
        if (t && t.status === 'pending') {
          const upd = db.prepare("UPDATE transfers SET status='refunded' WHERE id=? AND status='pending'").run(t.id);
          if (upd.changes) {
            wallet.credit(t.from_id, t.paid_cents != null ? t.paid_cents : t.amount_cents, 'transfer_refund', t.to_id, 'T' + t.id, '后台拒绝待入账，转账退回');
            if (t.fee_cents > 0) wallet.credit(t.from_id, t.fee_cents, 'transfer_fee_refund', t.to_id, t.vpay_order_no || ('T' + t.id), '后台拒绝退手续费');
            if (t.vpay_order_no) vpay.setOrderStatus(t.vpay_order_no, 'refunded', { refunded_cents: t.amount_cents, fee_refunded_cents: t.fee_cents || 0 });
          }
        }
      }
      if (o && o.kind === 'pay') {
        wallet.credit(o.user_id, o.amount_cents, 'vpay_refund_in', o.peer_id, o.order_no, '审核拒绝退款（虚拟）');
        if (o.fee_cents > 0) wallet.credit(o.user_id, o.fee_cents, 'vpay_fee_refund', 0, o.order_no, '审核拒绝退手续费（虚拟）');
        vpay.setOrderStatus(o.order_no, 'refunded', { refunded_cents: o.amount_cents, fee_refunded_cents: o.fee_cents });
      }
      return out;
    });
  }
  throw vpay.err('action 须为 freeze/release/forfeit/settle_pending/reject_pending');
}));
/* fix1302 后台退款加幂等（与用户端退款同用 wallet.idemMiddleware，管理员 id 作主体；
   带键重试回放首次结果不重复退款，无键兼容旧后台放行） */
admin.post('/refund', (req, res, next) => { req.userId = req.admin.id; return wallet.idemMiddleware(req, res, next); }, awrap('refund', req => {
  const b = req.body || {};
  /* 传 req 使 refundOrder 事务内 idemTxnFinalize 同事务落库（旧版无 req 跳过） */
  return refundOrder(String(b.order_no || ''),
    b.amount_cents == null ? null : Math.floor(Number(b.amount_cents)), 'admin:' + req.admin.id, req);
}));
admin.get('/audit', awrap('audit', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM vpay_audit').get().c;
  const items = db.prepare('SELECT * FROM vpay_audit ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(r => ({ ...r, detail: (() => { try { return JSON.parse(r.detail); } catch { return {}; } })() }));
  return { items, total, page, limit, immutable: true };
}));

module.exports = { userRouter: router, adminRouter: admin, refundOrder,
  _test: { refundOrder } };
