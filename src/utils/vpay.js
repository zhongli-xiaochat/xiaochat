/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 虚拟支付整合核心（站内行情币，非真实支付）：
 * 三余额口径：wallets.balance_cents=可用（沿用既有钱包账本 wallet_txns，
 *   全部既有 credit/debit 只动可用，账实不变式 balance=SUM(wallet_txns) 不破）；
 *   wallets.frozen_cents=冻结、wallets.pending_cents=待入账，两桶只经本模块
 *   holds 进出，每笔桶变动写只追加 vpay_bucket_ledger（触发器禁改禁删），
 *   对账：冻结=桶账本 frozen 合计=active frozen holds 合计，待入账同理。
 * 现实充值（微信/支付宝等）只保留开关配置位：开关打开也明确返回未接通，
 *   绝不伪造到账；无提现到外部。全部金额整数分，变更一律单事务原子完成。 */
const crypto = require('crypto');
const db = require('../db');
const { parseBigIntValue, clampSafeNumber } = require('./bigint1295');

const NOTICE = '站内支付：站内币，不接微信/支付宝等真实渠道，不可提现到外部';
const now = () => Date.now();
const err = (msg, status, code) => Object.assign(new Error(msg), { status: status || 400, code });

function ensureColumn(table, col, def) {
  const cols = db.prepare('PRAGMA table_info(' + table + ')').all().map(r => r.name);
  if (cols.length && !cols.includes(col)) db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + col + ' ' + def);
}
ensureColumn('wallets', 'frozen_cents', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('wallets', 'pending_cents', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('transfers', 'fee_cents', 'INTEGER DEFAULT 0');
ensureColumn('transfers', 'vpay_order_no', "TEXT DEFAULT ''");

db.exec(`
CREATE TABLE IF NOT EXISTS vpay_orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_no TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL, peer_id INTEGER DEFAULT 0,
  kind TEXT NOT NULL, channel TEXT DEFAULT 'balance',
  amount_cents INTEGER NOT NULL DEFAULT 0, fee_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0, refunded_cents INTEGER NOT NULL DEFAULT 0,
  fee_refunded_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', ref_type TEXT DEFAULT '', ref_id TEXT DEFAULT '',
  note TEXT DEFAULT '', risk_flag TEXT DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, settled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_vpay_orders_user ON vpay_orders(user_id,id);
CREATE INDEX IF NOT EXISTS idx_vpay_orders_peer ON vpay_orders(peer_id,id);
CREATE INDEX IF NOT EXISTS idx_vpay_orders_status ON vpay_orders(status,id);
CREATE TABLE IF NOT EXISTS vpay_holds(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  bucket TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', ref TEXT DEFAULT '', order_no TEXT DEFAULT '',
  note TEXT DEFAULT '', actor TEXT DEFAULT '', expires_at INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, resolved_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_vpay_holds_user ON vpay_holds(user_id,status,id);
CREATE INDEX IF NOT EXISTS idx_vpay_holds_ref ON vpay_holds(ref,status);
CREATE TABLE IF NOT EXISTS vpay_bucket_ledger(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  bucket TEXT NOT NULL, delta_cents INTEGER NOT NULL, balance_after_cents INTEGER NOT NULL,
  type TEXT NOT NULL, ref TEXT DEFAULT '', order_no TEXT DEFAULT '', note TEXT DEFAULT '',
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vpay_bucket_user ON vpay_bucket_ledger(user_id,id);
CREATE TRIGGER IF NOT EXISTS trg_vpay_bucket_no_update BEFORE UPDATE ON vpay_bucket_ledger
  BEGIN SELECT RAISE(ABORT,'vpay_bucket_ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_vpay_bucket_no_delete BEFORE DELETE ON vpay_bucket_ledger
  BEGIN SELECT RAISE(ABORT,'vpay_bucket_ledger is append-only'); END;
CREATE TABLE IF NOT EXISTS vpay_risk_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL, amount_cents INTEGER DEFAULT 0, detail TEXT DEFAULT '',
  action TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vpay_risk_user ON vpay_risk_events(user_id,id);
CREATE TABLE IF NOT EXISTS vpay_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '', action TEXT NOT NULL,
  target_type TEXT DEFAULT '', target_id TEXT DEFAULT '', detail TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS trg_vpay_audit_no_update BEFORE UPDATE ON vpay_audit
  BEGIN SELECT RAISE(ABORT,'vpay_audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_vpay_audit_no_delete BEFORE DELETE ON vpay_audit
  BEGIN SELECT RAISE(ABORT,'vpay_audit is append-only'); END;
`);

function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_vpay_sp');
    try { const r = fn(); db.exec('RELEASE xc_vpay_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_vpay_sp'); db.exec('RELEASE xc_vpay_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
const walletMod = () => require('../routes/wallet');

/* ---------- 配置（site_settings 前缀 vpay_，后台可配、热生效） ---------- */
const CFG = {
  enabled:            { d: 1, min: 0, max: 1, bool: 1, label: '虚拟支付总开关' },
  transfer_fee_bp:    { d: 0, min: 0, max: 2000, label: '转账手续费率(bp，100=1%)' },
  transfer_fee_min_cents: { d: 0, min: 0, max: 100000, label: '转账手续费最低(分)' },
  transfer_fee_max_cents: { d: 0, min: 0, max: 10000000, label: '转账手续费封顶(分，0=不封顶)' },
  transfer_fee_free_below_cents: { d: 0, min: 0, max: 10000000, label: '转账免手续费门槛(分，金额<=此值免)' },
  pay_fee_bp:         { d: 0, min: 0, max: 2000, label: '即时付款手续费率(bp)' },
  refund_enabled:     { d: 1, min: 0, max: 1, bool: 1, label: '退款开关' },
  refund_fee_back:    { d: 1, min: 0, max: 1, bool: 1, label: '退款按比例退手续费' },
  risk_single_max_cents: { d: 0, min: 0, max: 5000000000000, label: '风控单笔上限(分，0=不限)' },
  risk_daily_max_cents:  { d: 0, min: 0, max: 5000000000000, label: '风控单日支出上限(分，0=不限)' },
  risk_velocity_count:   { d: 0, min: 0, max: 10000, label: '风控频次上限(窗口内笔数，0=不限)' },
  risk_velocity_window_sec: { d: 3600, min: 60, max: 86400, label: '风控频次窗口(秒)' },
  risk_hold_threshold_cents: { d: 0, min: 0, max: 5000000000000, label: '大额转待入账审核门槛(分，0=关)' },
  real_recharge_enabled: { d: 0, min: 0, max: 1, bool: 1, label: '现实充值开关(仅配置位，未接真实渠道)' },
  real_recharge_wechat:  { d: 0, min: 0, max: 1, bool: 1, label: '微信充值配置位(未接通)' },
  real_recharge_alipay:  { d: 0, min: 0, max: 1, bool: 1, label: '支付宝充值配置位(未接通)' },
};
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('vpay_' + k); return r ? r.value : null; }
function cfg(k) {
  const meta = CFG[k]; if (!meta) return 0;
  const raw = cfgRaw(k); const n = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(n)) return meta.d;
  return Math.max(meta.min, Math.min(meta.max, Math.floor(n)));
}
function setCfg(k, v) {
  const meta = CFG[k]; if (!meta) throw err('未知配置项：' + k);
  const n = Number(v);
  if (!Number.isFinite(n)) throw err('配置值须为数字：' + k);
  const val = meta.bool ? (n ? 1 : 0) : Math.max(meta.min, Math.min(meta.max, Math.floor(n)));
  db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('vpay_' + k, String(val));
  return val;
}
function publicCfg() {
  const out = {};
  for (const k of Object.keys(CFG)) out[k] = cfg(k);
  out.withdraw_enabled = 0; // 纯虚拟：无提现到外部，恒关（非配置位）
  out.real_channel_connected = false;
  out.virtual = true; out.notice = NOTICE;
  return out;
}
function channels() {
  const virtualOn = (() => { const r = db.prepare("SELECT value FROM site_settings WHERE key='recharge_enabled'").get(); return r && r.value === '1'; })();
  return [
    { key: 'balance', name: '站内虚拟余额', kind: 'virtual', enabled: !!cfg('enabled'), connected: true, note: '可用余额支付/转账/退款，纯虚拟' },
    { key: 'virtual_recharge', name: '模拟充值（演示币）', kind: 'virtual', enabled: !!virtualOn, connected: true, note: '后台站点设置 recharge_enabled 控制，演示币非真实到账' },
    { key: 'wechat', name: '微信支付', kind: 'real', enabled: !!cfg('real_recharge_wechat'), connected: false, note: '仅开关配置位，未接真实微信支付，开了也不能充值' },
    { key: 'alipay', name: '支付宝', kind: 'real', enabled: !!cfg('real_recharge_alipay'), connected: false, note: '仅开关配置位，未接真实支付宝，开了也不能充值' },
    { key: 'withdraw', name: '提现到外部', kind: 'real', enabled: false, connected: false, note: '纯虚拟币，无提现' },
  ];
}

/* ---------- 手续费 ---------- */
function feeCalc(kind, amountCents) {
  const amount = Math.floor(Number(amountCents) || 0);
  if (amount <= 0) return { fee_cents: 0, fee_bp: 0 };
  if (kind === 'transfer') {
    const freeBelow = cfg('transfer_fee_free_below_cents');
    if (freeBelow > 0 && amount <= freeBelow) return { fee_cents: 0, fee_bp: cfg('transfer_fee_bp'), free: true };
    const bp = cfg('transfer_fee_bp');
    let fee = Math.floor(amount * bp / 10000);
    if (bp > 0) fee = Math.max(fee, cfg('transfer_fee_min_cents'));
    const cap = cfg('transfer_fee_max_cents');
    if (cap > 0) fee = Math.min(fee, cap);
    return { fee_cents: Math.min(fee, amount), fee_bp: bp };
  }
  const bp = cfg('pay_fee_bp');
  return { fee_cents: Math.min(Math.floor(amount * bp / 10000), amount), fee_bp: bp };
}

/* ---------- 三余额 ---------- */
function balancesOf(uid) {
  const w = walletMod().walletOf(uid);
  const availableB = parseBigIntValue(w.balance_cents_text);
  const frozenB = parseBigIntValue(w.frozen_text);
  const pendingB = parseBigIntValue(w.pending_text);
  const totalB = availableB + frozenB + pendingB;
  return {
    available_cents: clampSafeNumber(availableB), balance_cents: clampSafeNumber(availableB),
    frozen_cents: clampSafeNumber(frozenB), pending_cents: clampSafeNumber(pendingB),
    total_cents: clampSafeNumber(totalB),
    available_cents_text: availableB.toString(), balance_cents_text: availableB.toString(),
    frozen_cents_text: frozenB.toString(), pending_cents_text: pendingB.toString(),
    total_cents_text: totalB.toString(),
  };
}
function bucketLedger(uid, bucket, delta, type, ref, orderNo, note) {
  const col = bucket === 'frozen' ? 'frozen_cents' : 'pending_cents';
  const w = db.prepare('SELECT CAST(' + col + ' AS TEXT) v FROM wallets WHERE user_id=?').get(uid);
  db.prepare(`INSERT INTO vpay_bucket_ledger(user_id,bucket,delta_cents,balance_after_cents,type,ref,order_no,note,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(uid, bucket, delta, w ? parseBigIntValue(w.v).toString() : '0', type, String(ref || '').slice(0, 64),
    String(orderNo || '').slice(0, 40), String(note || '').slice(0, 160), now());
}
function audit(actor, action, targetType, targetId, detail) {
  try {
    db.prepare('INSERT INTO vpay_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(String(actor || 'system'), action, targetType || '', String(targetId == null ? '' : targetId),
        JSON.stringify(detail || {}).slice(0, 2000), now());
  } catch (e) { console.error('vpay audit', e.message); }
}
function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 1000000000000000;
}
function insertHold(uid, bucket, amount, opts) {
  const info = db.prepare(`INSERT INTO vpay_holds(user_id,bucket,amount_cents,status,ref,order_no,note,actor,expires_at,created_at)
    VALUES(?,?,?,'active',?,?,?,?,?,?)`).run(uid, bucket, amount, String(opts.ref || '').slice(0, 64),
    String(opts.orderNo || '').slice(0, 40), String(opts.note || '').slice(0, 160),
    String(opts.actor || '').slice(0, 40), opts.expiresAt || 0, now());
  return db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(Number(info.lastInsertRowid));
}
/* 可用 -> 冻结（原子：扣可用账本 + 冻结桶 + hold，任一失败全回滚） */
function freezeAvailable(uid, amount, opts = {}) {
  if (!validAmount(amount)) throw err('冻结金额不合法（须为正整数分）');
  return withTxn(() => {
    walletMod().walletOf(uid);
    if (!walletMod().debit(uid, amount, 'vpay_freeze', 0, opts.ref || '', opts.note || '资金冻结（虚拟）'))
      throw err(walletMod().debitFailMsg(uid, amount, 'vpay_freeze'));
    db.prepare('UPDATE wallets SET frozen_cents=frozen_cents+?,updated_at=? WHERE user_id=?').run(amount, now(), uid);
    bucketLedger(uid, 'frozen', amount, 'freeze', opts.ref, opts.orderNo, opts.note);
    const hold = insertHold(uid, 'frozen', amount, opts);
    audit(opts.actor || ('user:' + uid), 'freeze', 'hold', hold.id, { user_id: uid, amount_cents: amount, ref: opts.ref || '' });
    return hold;
  });
}
function claimHold(holdId, bucket) {
  const h = db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(holdId);
  if (!h || (bucket && h.bucket !== bucket)) throw err('冻结/待入账记录不存在', 404);
  if (h.status !== 'active') throw err('该记录已处理（' + h.status + '）');
  return h;
}
/* 冻结 -> 可用（解冻） */
function releaseFrozen(holdId, opts = {}) {
  return withTxn(() => {
    const h = claimHold(holdId, 'frozen');
    const upd = db.prepare("UPDATE vpay_holds SET status='released',resolved_at=? WHERE id=? AND status='active'").run(now(), h.id);
    if (!upd.changes) throw err('该冻结已处理');
    const dec = db.prepare('UPDATE wallets SET frozen_cents=frozen_cents-?,updated_at=? WHERE user_id=? AND frozen_cents>=?')
      .run(h.amount_cents, now(), h.user_id, h.amount_cents);
    if (!dec.changes) throw err('冻结余额不足，账实异常已拦截');
    bucketLedger(h.user_id, 'frozen', -h.amount_cents, 'unfreeze', h.ref, h.order_no, opts.note || '解冻回可用（虚拟）');
    walletMod().credit(h.user_id, h.amount_cents, 'vpay_unfreeze', 0, h.ref || '', opts.note || '解冻回可用（虚拟）');
    audit(opts.actor || 'system', 'unfreeze', 'hold', h.id, { user_id: h.user_id, amount_cents: h.amount_cents });
    return { hold: db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(h.id), balances: balancesOf(h.user_id) };
  });
}
/* 冻结 -> 平台资金池（风控没收/罚没，后台专用；不造币，池账可对） */
function forfeitFrozen(holdId, opts = {}) {
  return withTxn(() => {
    const h = claimHold(holdId, 'frozen');
    const upd = db.prepare("UPDATE vpay_holds SET status='forfeited',resolved_at=? WHERE id=? AND status='active'").run(now(), h.id);
    if (!upd.changes) throw err('该冻结已处理');
    const dec = db.prepare('UPDATE wallets SET frozen_cents=frozen_cents-?,updated_at=? WHERE user_id=? AND frozen_cents>=?')
      .run(h.amount_cents, now(), h.user_id, h.amount_cents);
    if (!dec.changes) throw err('冻结余额不足，账实异常已拦截');
    bucketLedger(h.user_id, 'frozen', -h.amount_cents, 'forfeit', h.ref, h.order_no, opts.note || '冻结资金划入平台资金池（虚拟）');
    try { require('./platform').record('vpay_pool', 1, h.amount_cents, h.user_id, h.order_no || h.ref || '', opts.note || '冻结划入资金池（虚拟）', 0); } catch {}
    audit(opts.actor || 'system', 'forfeit', 'hold', h.id, { user_id: h.user_id, amount_cents: h.amount_cents });
    return { hold: db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(h.id), balances: balancesOf(h.user_id) };
  });
}
/* 外部托管 -> 待入账（转账待收款/大额审核/退款待入账；资金来源由调用方同事务扣减） */
function pendingIn(uid, amount, opts = {}) {
  if (!validAmount(amount)) throw err('待入账金额不合法（须为正整数分）');
  return withTxn(() => {
    walletMod().walletOf(uid);
    db.prepare('UPDATE wallets SET pending_cents=pending_cents+?,updated_at=? WHERE user_id=?').run(amount, now(), uid);
    bucketLedger(uid, 'pending', amount, opts.type || 'pending_in', opts.ref, opts.orderNo, opts.note);
    const hold = insertHold(uid, 'pending', amount, opts);
    audit(opts.actor || 'system', 'pending_in', 'hold', hold.id, { user_id: uid, amount_cents: amount, ref: opts.ref || '' });
    return hold;
  });
}
/* 待入账 -> 可用（收款/审核放行） */
function settlePending(holdId, opts = {}) {
  return withTxn(() => {
    const h = claimHold(holdId, 'pending');
    const upd = db.prepare("UPDATE vpay_holds SET status='settled',resolved_at=? WHERE id=? AND status='active'").run(now(), h.id);
    if (!upd.changes) throw err('该待入账已处理');
    const dec = db.prepare('UPDATE wallets SET pending_cents=pending_cents-?,updated_at=? WHERE user_id=? AND pending_cents>=?')
      .run(h.amount_cents, now(), h.user_id, h.amount_cents);
    if (!dec.changes) throw err('待入账余额不足，账实异常已拦截');
    bucketLedger(h.user_id, 'pending', -h.amount_cents, 'pending_settle', h.ref, h.order_no, opts.note || '待入账到账（虚拟）');
    walletMod().credit(h.user_id, h.amount_cents, opts.creditType || 'vpay_pending_settle',
      opts.peerId || 0, h.ref || '', opts.note || '待入账到账（虚拟）');
    audit(opts.actor || 'system', 'pending_settle', 'hold', h.id, { user_id: h.user_id, amount_cents: h.amount_cents });
    return { hold: db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(h.id), balances: balancesOf(h.user_id) };
  });
}
/* 待入账取消（过期退回/审核拒绝；退回来源由调用方同事务入账） */
function cancelPending(holdId, opts = {}) {
  return withTxn(() => {
    const h = claimHold(holdId, 'pending');
    const upd = db.prepare("UPDATE vpay_holds SET status='cancelled',resolved_at=? WHERE id=? AND status='active'").run(now(), h.id);
    if (!upd.changes) throw err('该待入账已处理');
    const dec = db.prepare('UPDATE wallets SET pending_cents=pending_cents-?,updated_at=? WHERE user_id=? AND pending_cents>=?')
      .run(h.amount_cents, now(), h.user_id, h.amount_cents);
    if (!dec.changes) throw err('待入账余额不足，账实异常已拦截');
    bucketLedger(h.user_id, 'pending', -h.amount_cents, 'pending_cancel', h.ref, h.order_no, opts.note || '待入账取消（虚拟）');
    audit(opts.actor || 'system', 'pending_cancel', 'hold', h.id, { user_id: h.user_id, amount_cents: h.amount_cents });
    return { hold: db.prepare('SELECT * FROM vpay_holds WHERE id=?').get(h.id), balances: balancesOf(h.user_id) };
  });
}
const holdByRef = (ref, bucket) => db.prepare(
  "SELECT * FROM vpay_holds WHERE ref=? AND bucket=? AND status='active' ORDER BY id DESC LIMIT 1").get(String(ref), bucket);

/* ---------- 订单 ---------- */
function newOrderNo() {
  return 'VP' + now().toString(36).toUpperCase() + crypto.randomBytes(4).toString('hex').toUpperCase();
}
function createOrder(o) {
  const orderNo = o.order_no || newOrderNo();
  const t = now();
  db.prepare(`INSERT INTO vpay_orders(order_no,user_id,peer_id,kind,channel,amount_cents,fee_cents,
    tax_cents,status,ref_type,ref_id,note,risk_flag,created_at,updated_at,settled_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(orderNo, o.user_id, o.peer_id || 0, o.kind,
    o.channel || 'balance', o.amount_cents || 0, o.fee_cents || 0, o.tax_cents || 0,
    o.status || 'pending', o.ref_type || '', String(o.ref_id == null ? '' : o.ref_id),
    String(o.note || '').slice(0, 160), o.risk_flag || '', t, t,
    (o.status === 'settled' || o.status === 'paid') ? t : 0);
  return getOrder(orderNo);
}
const getOrder = orderNo => db.prepare('SELECT * FROM vpay_orders WHERE order_no=?').get(String(orderNo || ''));
function setOrderStatus(orderNo, status, extra = {}) {
  const sets = ['status=?', 'updated_at=?']; const args = [status, now()];
  if (status === 'settled' || status === 'paid') { sets.push('settled_at=?'); args.push(now()); }
  for (const k of ['refunded_cents', 'fee_refunded_cents', 'risk_flag']) {
    if (extra[k] != null) { sets.push(k + '=?'); args.push(extra[k]); }
  }
  args.push(orderNo);
  db.prepare('UPDATE vpay_orders SET ' + sets.join(',') + ' WHERE order_no=?').run(...args);
  return getOrder(orderNo);
}
function orderView(o) {
  if (!o) return null;
  const payer = db.prepare('SELECT username FROM users WHERE id=?').get(o.user_id);
  const peer = o.peer_id ? db.prepare('SELECT username FROM users WHERE id=?').get(o.peer_id) : null;
  return { ...o, payer_name: payer ? payer.username : '', peer_name: peer ? peer.username : '',
    total_debit_cents: o.amount_cents + o.fee_cents + o.tax_cents,
    refundable_cents: Math.max(0, o.amount_cents - o.refunded_cents), virtual: true, notice: NOTICE };
}

/* ---------- 风控 ---------- */
function riskEvent(uid, kind, amount, detail, action) {
  try {
    db.prepare('INSERT INTO vpay_risk_events(user_id,kind,amount_cents,detail,action,created_at) VALUES(?,?,?,?,?,?)')
      .run(uid, kind, amount || 0, String(detail || '').slice(0, 300), action || '', now());
  } catch {}
}
/* 返回 {hold:boolean, flag}；超限抛错并记风控事件。站长豁免单笔/单日/频次（与钱包限额口径一致） */
function riskCheck(uid, amount, kind) {
  if (!cfg('enabled')) throw err('虚拟支付已关闭', 403, 'VPAY_OFF');
  const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
  const owner = u && require('./risk').isOwnerRow(u);
  if (!owner) {
    const single = cfg('risk_single_max_cents');
    if (single > 0 && amount > single) {
      riskEvent(uid, 'single_max', amount, kind + ' 单笔超风控上限', 'blocked');
      throw err('已超风控单笔上限 ¥' + (single / 100).toFixed(2) + '（虚拟支付风控）', 403, 'VPAY_RISK_SINGLE');
    }
    const daily = cfg('risk_daily_max_cents');
    if (daily > 0) {
      const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
      const spent = db.prepare(`SELECT COALESCE(SUM(amount_cents+fee_cents+tax_cents),0) s FROM vpay_orders
        WHERE user_id=? AND created_at>=? AND status NOT IN ('failed','cancelled','refunded')`).get(uid, dayStart.getTime()).s;
      if (spent + amount > daily) {
        riskEvent(uid, 'daily_max', amount, kind + ' 单日超风控上限，已支出 ' + spent, 'blocked');
        throw err('已超风控单日上限 ¥' + (daily / 100).toFixed(2) + '（虚拟支付风控）', 403, 'VPAY_RISK_DAILY');
      }
    }
    const vc = cfg('risk_velocity_count');
    if (vc > 0) {
      const since = now() - cfg('risk_velocity_window_sec') * 1000;
      const cnt = db.prepare('SELECT COUNT(*) c FROM vpay_orders WHERE user_id=? AND created_at>=?').get(uid, since).c;
      if (cnt >= vc) {
        riskEvent(uid, 'velocity', amount, kind + ' 窗口内已 ' + cnt + ' 笔', 'blocked');
        throw err('操作太频繁，已触发虚拟支付风控频次限制，请稍后再试', 429, 'VPAY_RISK_VELOCITY');
      }
    }
  }
  const holdTh = cfg('risk_hold_threshold_cents');
  const hold = holdTh > 0 && amount >= holdTh;
  if (hold) riskEvent(uid, 'large_hold', amount, kind + ' 大额转待入账审核', 'held');
  return { hold, flag: hold ? 'large_hold' : '' };
}

/* ---------- 资产总览 / 资金池 / 对账 ---------- */
function assetOverview(uid) {
  const bal = balancesOf(uid);
  let fxCentsB = 0n;
  try {
    const rows = db.prepare(`SELECT CAST(b.amount_micro AS TEXT) amount_micro, CAST(c.rate_micro AS TEXT) rate_micro, b.code FROM fx_balances b
      JOIN fx_currencies c ON c.code=b.code WHERE b.user_id=? AND b.amount_micro>0`).all(uid);
    for (const r of rows) fxCentsB += r.code === 'CNY'
      ? parseBigIntValue(r.amount_micro) / 10000n
      : (parseBigIntValue(r.amount_micro) * parseBigIntValue(r.rate_micro)) / 10000000000n;
  } catch {}
  const fxCents = clampSafeNumber(fxCentsB);
  const holds = db.prepare("SELECT *, CAST(amount_cents AS TEXT) amount_cents_text FROM vpay_holds WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 50").all(uid).map(h=>({...h,amount_cents:clampSafeNumber(h.amount_cents_text),amount_cents_text:parseBigIntValue(h.amount_cents_text).toString()}));
  const monthStart = (() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const agg = db.prepare(`SELECT
    CAST(COALESCE(SUM(CASE WHEN amount_cents>0 THEN amount_cents ELSE 0 END),0) AS TEXT) in_c,
    CAST(COALESCE(SUM(CASE WHEN amount_cents<0 THEN -amount_cents ELSE 0 END),0) AS TEXT) out_c,
    COUNT(*) c FROM wallet_txns WHERE user_id=? AND created_at>=?
    AND type NOT IN ('vpay_freeze','vpay_unfreeze')`).get(uid, monthStart);
  return {
    ...bal, fx_value_cents: fxCents, fx_value_cents_text: fxCentsB.toString(),
    grand_total_cents: clampSafeNumber(parseBigIntValue(bal.total_cents_text)+fxCentsB),
    grand_total_cents_text: (parseBigIntValue(bal.total_cents_text)+fxCentsB).toString(),
    holds, channels: channels(), config: publicCfg(),
    month: { in_cents: clampSafeNumber(agg.in_c), in_cents_text: parseBigIntValue(agg.in_c).toString(), out_cents: clampSafeNumber(agg.out_c), out_cents_text: parseBigIntValue(agg.out_c).toString(), net_cents: clampSafeNumber(parseBigIntValue(agg.in_c)-parseBigIntValue(agg.out_c)), net_cents_text: (parseBigIntValue(agg.in_c)-parseBigIntValue(agg.out_c)).toString(), txn_count: agg.c },
    virtual: true, notice: NOTICE,
  };
}
function poolOverview() {
  const sums = db.prepare(`SELECT COUNT(*) users, CAST(COALESCE(SUM(balance_cents),0) AS TEXT) available,
    CAST(COALESCE(SUM(frozen_cents),0) AS TEXT) frozen, CAST(COALESCE(SUM(pending_cents),0) AS TEXT) pending FROM wallets`).get();
  const poolRows = (() => {
    try {
      return db.prepare(`SELECT account, CAST(COALESCE(SUM(direction*amount_cents),0) AS TEXT) bal, COUNT(*) cnt
        FROM platform_ledger WHERE account IN ('vpay_fee','vpay_pool') GROUP BY account`).all();
    } catch { return []; }
  })();
  const pool = { vpay_fee_cents: 0, vpay_pool_cents: 0 };
  for (const r of poolRows) { pool[r.account + '_cents'] = clampSafeNumber(r.bal); pool[r.account + '_cents_text'] = parseBigIntValue(r.bal).toString(); }
  const orders = db.prepare(`SELECT status, COUNT(*) c, CAST(COALESCE(SUM(amount_cents),0) AS TEXT) amt,
    CAST(COALESCE(SUM(fee_cents),0) AS TEXT) fee FROM vpay_orders GROUP BY status`).all()
    .map(r=>({...r,amt:clampSafeNumber(r.amt),amt_text:parseBigIntValue(r.amt).toString(),fee:clampSafeNumber(r.fee),fee_text:parseBigIntValue(r.fee).toString()}));
  return {
    users: sums.users, available_cents: clampSafeNumber(sums.available), available_cents_text: parseBigIntValue(sums.available).toString(),
    frozen_cents: clampSafeNumber(sums.frozen), frozen_cents_text: parseBigIntValue(sums.frozen).toString(),
    pending_cents: clampSafeNumber(sums.pending), pending_cents_text: parseBigIntValue(sums.pending).toString(),
    total_cents: clampSafeNumber(parseBigIntValue(sums.available)+parseBigIntValue(sums.frozen)+parseBigIntValue(sums.pending)),
    total_cents_text: (parseBigIntValue(sums.available)+parseBigIntValue(sums.frozen)+parseBigIntValue(sums.pending)).toString(),
    ...pool, orders_by_status: orders, virtual: true, notice: NOTICE,
  };
}
function reconcile(limit) {
  const cap = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
  const wallets = db.prepare('SELECT user_id,CAST(balance_cents AS TEXT) balance_cents,CAST(frozen_cents AS TEXT) frozen_cents,CAST(pending_cents AS TEXT) pending_cents FROM wallets').all();
  const discrepancies = [];
  let checked = 0;
  for (const w of wallets) {
    checked++;
    const availLedger = db.prepare('SELECT CAST(COALESCE(SUM(amount_cents),0) AS TEXT) s FROM wallet_txns WHERE user_id=?').get(w.user_id).s;
    const frozenLedger = db.prepare("SELECT CAST(COALESCE(SUM(delta_cents),0) AS TEXT) s FROM vpay_bucket_ledger WHERE user_id=? AND bucket='frozen'").get(w.user_id).s;
    const pendingLedger = db.prepare("SELECT CAST(COALESCE(SUM(delta_cents),0) AS TEXT) s FROM vpay_bucket_ledger WHERE user_id=? AND bucket='pending'").get(w.user_id).s;
    const frozenHolds = db.prepare("SELECT CAST(COALESCE(SUM(amount_cents),0) AS TEXT) s FROM vpay_holds WHERE user_id=? AND bucket='frozen' AND status='active'").get(w.user_id).s;
    const pendingHolds = db.prepare("SELECT CAST(COALESCE(SUM(amount_cents),0) AS TEXT) s FROM vpay_holds WHERE user_id=? AND bucket='pending' AND status='active'").get(w.user_id).s;
    const checks = [
      ['available', w.balance_cents, availLedger], ['frozen_ledger', w.frozen_cents, frozenLedger],
      ['pending_ledger', w.pending_cents, pendingLedger], ['frozen_holds', w.frozen_cents, frozenHolds],
      ['pending_holds', w.pending_cents, pendingHolds],
    ];
    for (const [name, actual, expected] of checks) {
      const aB=parseBigIntValue(actual), eB=parseBigIntValue(expected);
      if (aB !== eB && discrepancies.length < cap)
        discrepancies.push({ user_id: w.user_id, check: name, balance_cents: clampSafeNumber(aB), balance_cents_text:aB.toString(), ledger_cents: clampSafeNumber(eB), ledger_cents_text:eB.toString(), diff_cents: clampSafeNumber(aB-eB), diff_cents_text:(aB-eB).toString() });
    }
    if ((parseBigIntValue(w.balance_cents) < 0n || parseBigIntValue(w.frozen_cents) < 0n || parseBigIntValue(w.pending_cents) < 0n) && discrepancies.length < cap)
      discrepancies.push({ user_id: w.user_id, check: 'negative', balance_cents: clampSafeNumber(w.balance_cents), frozen_cents: clampSafeNumber(w.frozen_cents), pending_cents: clampSafeNumber(w.pending_cents) });
  }
  const feeOrders = db.prepare(`SELECT CAST(COALESCE(SUM(fee_cents-fee_refunded_cents),0) AS TEXT) s FROM vpay_orders
    WHERE kind<>'qr_pay' AND status IN ('settled','paid','partially_refunded','refunded','held','pending')`).get().s;
  let feePool = '0';
  try {
    feePool = db.prepare("SELECT CAST(COALESCE(SUM(direction*amount_cents),0) AS TEXT) s FROM platform_ledger WHERE account='vpay_fee'").get().s;
  } catch {}
  // 待收款转账手续费已入池但订单 pending 亦计入 feeOrders；过期退款订单 fee 已退（fee_refunded=fee）净额 0
  return {
    ok: discrepancies.length === 0, checked_users: checked, discrepancies,
    fee_orders_net_cents: clampSafeNumber(feeOrders), fee_orders_net_cents_text: parseBigIntValue(feeOrders).toString(),
    fee_pool_cents: clampSafeNumber(feePool), fee_pool_cents_text: parseBigIntValue(feePool).toString(),
    fee_diff_cents: clampSafeNumber(parseBigIntValue(feePool)-parseBigIntValue(feeOrders)),
    fee_diff_cents_text: (parseBigIntValue(feePool)-parseBigIntValue(feeOrders)).toString(),
    pool: poolOverview(), virtual: true, notice: NOTICE, at: now(),
  };
}

module.exports = {
  NOTICE, CFG, cfg, setCfg, publicCfg, channels, feeCalc, balancesOf, assetOverview,
  freezeAvailable, releaseFrozen, forfeitFrozen, pendingIn, settlePending, cancelPending,
  holdByRef, createOrder, getOrder, setOrderStatus, orderView, riskCheck, riskEvent,
  poolOverview, reconcile, audit, withTxn, validAmount, err,
};
