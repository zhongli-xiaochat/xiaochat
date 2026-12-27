/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.18.6 模拟理财后端（纯虚拟模拟，非真实金融产品，不接真实资金，收益为站内演示币）。
   产品：活期（整天计息、复利开关、随时赎回）+ 定期（到期自动兑付本息入钱包、
   提前支取按 early_rate_bp 计息或产品禁止提前）。
   申购扣钱包并验支付密码（wallet.verifyPayAuth，不走小额免密）；赎回/到期/收益入钱包。
   懒结算：用户访问 /state、/holdings、/ledger、赎回时先结算本人持仓；
   settleAll() 供巡检全站结算（活期计息 + 定期到期兑付）。
   配置 site_settings 前缀 wealth1186_；全部变更写 wealth_audit（触发器禁改禁删），
   后台操作另写 admin_logs（writeLog）。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1299 理财补幂等 */

const DAY = 86400000;
db.exec(`
CREATE TABLE IF NOT EXISTS wealth_products(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT,
 desc TEXT DEFAULT '', kind TEXT DEFAULT 'demand', term_days INTEGER DEFAULT 0,
 rate_bp INTEGER DEFAULT 0, early_rate_bp INTEGER DEFAULT 0,
 min_cents INTEGER DEFAULT 0, max_cents INTEGER DEFAULT 0,
 allow_early INTEGER DEFAULT 1, status TEXT DEFAULT 'on', compound INTEGER DEFAULT 0,
 sort INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS wealth_holdings(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 product_id INTEGER, kind TEXT DEFAULT 'demand', principal_cents INTEGER DEFAULT 0,
 rate_bp INTEGER DEFAULT 0, early_rate_bp INTEGER DEFAULT 0, term_days INTEGER DEFAULT 0,
 allow_early INTEGER DEFAULT 1, compound INTEGER DEFAULT 0,
 accrued_cents INTEGER DEFAULT 0, paid_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'active', opened_at INTEGER, matures_at INTEGER DEFAULT 0,
 last_accrual_at INTEGER DEFAULT 0, closed_at INTEGER DEFAULT 0,
 idem_key TEXT DEFAULT '', order_no TEXT DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS idx_wealth_holdings_idem ON wealth_holdings(user_id,idem_key) WHERE idem_key<>'';
CREATE UNIQUE INDEX IF NOT EXISTS idx_wealth_holdings_order ON wealth_holdings(order_no) WHERE order_no<>'';
CREATE INDEX IF NOT EXISTS idx_wealth_holdings_user ON wealth_holdings(user_id,status,id);
CREATE INDEX IF NOT EXISTS idx_wealth_holdings_mature ON wealth_holdings(status,kind,matures_at);
CREATE TABLE IF NOT EXISTS wealth_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
 holding_id INTEGER DEFAULT 0, type TEXT, amount_cents INTEGER DEFAULT 0,
 principal_cents INTEGER DEFAULT 0, interest_cents INTEGER DEFAULT 0,
 note TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_wealth_ledger_user ON wealth_ledger(user_id,id);
CREATE TABLE IF NOT EXISTS wealth_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '',
 action TEXT, target_type TEXT DEFAULT '', target_id INTEGER DEFAULT 0,
 detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_wealth_audit_no_update BEFORE UPDATE ON wealth_audit
 BEGIN SELECT RAISE(ABORT,'wealth_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_wealth_audit_no_delete BEFORE DELETE ON wealth_audit
 BEGIN SELECT RAISE(ABORT,'wealth_audit 不可删除'); END;
`);

const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const J = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch { return d; } };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_wealth_sp');
    try { const r = fn(); db.exec('RELEASE xc_wealth_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_wealth_sp'); db.exec('RELEASE xc_wealth_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

/* fix1299 与路由 ok() 同一响应体，供事务内 idemTxnFinalize */
function wealthOkBody(data) { return { code: 0, msg: '操作成功', data, virtual: true,
  notice: '纯虚拟模拟理财，非真实金融产品，收益为站内演示币' }; }
function finalizeWealth(req, data) { if (req && typeof req.idemTxnFinalize === 'function') req.idemTxnFinalize(wealthOkBody(data), 200); }

/* ---------- 配置（site_settings，键前缀 wealth1186_） ---------- */
const CFG_DEFAULTS = {
  enabled: 1, pause_subscribe: 0, pause_payout: 0, compound_default: 1,
  daily_limit_cents: 50000000, total_limit_cents: 200000000, rate_limit_ms: 1000,
};
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('wealth1186_' + k); return r ? r.value : null; }
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : (CFG_DEFAULTS[k] != null ? CFG_DEFAULTS[k] : 0); }
function setCfg(k, v) {
  db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('wealth1186_' + k, String(v));
}
function publicCfg() {
  const out = {}; for (const k of Object.keys(CFG_DEFAULTS)) out[k] = cfgN(k);
  out.virtual = true; out.notice = '纯虚拟模拟理财，非真实金融产品，收益为站内演示币';
  return out;
}

/* ---------- 种子产品（仅表空时种入，后台改过不覆盖） ---------- */
(function seed() {
  const c = db.prepare('SELECT COUNT(*) c FROM wealth_products').get().c;
  if (c > 0) return;
  const seeds = [
    // name, desc, kind, term_days, rate_bp, early_rate_bp, min_cents, max_cents(0=不限), allow_early, compound, sort
    ['活期理财', '随时存取，按整天计息，复利（虚拟模拟）', 'demand', 0, 200, 200, 100, 0, 1, 1, 1],
    ['定期3天', '锁定3天，到期本息自动入钱包（虚拟模拟）', 'fixed', 3, 300, 35, 10000, 0, 1, 0, 2],
    ['定期7天', '锁定7天，到期本息自动入钱包（虚拟模拟）', 'fixed', 7, 350, 35, 10000, 0, 1, 0, 3],
    ['定期15天', '锁定15天，到期本息自动入钱包（虚拟模拟）', 'fixed', 15, 400, 35, 10000, 0, 1, 0, 4],
    ['定期30天', '锁定30天，到期本息自动入钱包（虚拟模拟）', 'fixed', 30, 450, 35, 10000, 0, 1, 0, 5],
    ['定期90天', '锁定90天，到期本息自动入钱包（虚拟模拟）', 'fixed', 90, 550, 35, 10000, 0, 1, 0, 6],
  ];
  const ins = db.prepare(`INSERT INTO wealth_products(name,desc,kind,term_days,rate_bp,early_rate_bp,
    min_cents,max_cents,allow_early,status,compound,sort,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,'on',?,?,?,?)`);
  for (const s of seeds) ins.run(...s, now(), now());
})();

/* ---------- 审计 / 流水 / 通知 ---------- */
function audit(actor, action, targetType, targetId, detail) {
  try {
    db.prepare('INSERT INTO wealth_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0,
        JSON.stringify(detail || {}).slice(0, 2000), now());
  } catch (e) { console.error('wealth audit', e.message); }
}
function ledger(uid, holdingId, type, amount, principal, interest, note, at) {
  db.prepare(`INSERT INTO wealth_ledger(user_id,holding_id,type,amount_cents,principal_cents,interest_cents,note,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(uid, holdingId || 0, type, Math.round(amount || 0),
    Math.round(principal || 0), Math.round(interest || 0), String(note || '').slice(0, 200), at || now());
}
/* 通知：现有库无 notifications 表（已查）；若将来有则按其列插入，否则走既有 wallet_alerts 通道。 */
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
        content: text, text, type: 'wealth1186', created_at: now() };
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

/* ---------- 视图 ---------- */
function productView(p) {
  if (!p) return null;
  return { ...p, rate_pct: p.rate_bp / 100, early_rate_pct: p.early_rate_bp / 100,
    allow_early: !!p.allow_early, compound: !!p.compound };
}
function fixedFullInterest(h) {
  if (h.compound) return Math.floor(h.principal_cents * (Math.pow(1 + h.rate_bp / 10000 / 365, h.term_days) - 1));
  return Math.floor(h.principal_cents * h.rate_bp / 10000 * h.term_days / 365);
}
function holdingView(h) {
  if (!h) return null;
  const p = db.prepare('SELECT name FROM wealth_products WHERE id=?').get(h.product_id);
  const est = h.kind === 'fixed' ? fixedFullInterest(h) : h.accrued_cents;
  return { ...h, product_name: p ? p.name : '', rate_pct: h.rate_bp / 100,
    early_rate_pct: h.early_rate_bp / 100, allow_early: !!h.allow_early, compound: !!h.compound,
    value_cents: h.principal_cents + h.accrued_cents, est_interest_cents: est,
    matured: h.kind === 'fixed' && h.matures_at > 0 && h.matures_at <= now() };
}
const productById = id => db.prepare('SELECT * FROM wealth_products WHERE id=?').get(Number(id));
const holdingById = id => db.prepare('SELECT * FROM wealth_holdings WHERE id=?').get(Number(id));

/* ---------- 计息 / 兑付核心 ---------- */
/* 活期整天计息：逐天取整（分），复利时利息并入计息基数；流水按计息日落账（昨日收益口径）。 */
function accrueDemand(h, at) {
  const days = Math.floor((at - h.last_accrual_at) / DAY);
  if (days <= 0 || h.status !== 'active') return 0;
  const n = Math.min(days, 3650);
  let base = h.principal_cents + (h.compound ? h.accrued_cents : 0);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const gain = Math.floor(base * h.rate_bp / 10000 / 365);
    if (gain > 0) {
      ledger(h.user_id, h.id, 'accrue', gain, 0, gain,
        '活期计息（虚拟模拟）', h.last_accrual_at + (i + 1) * DAY);
      total += gain;
      if (h.compound) base += gain;
    }
  }
  db.prepare('UPDATE wealth_holdings SET accrued_cents=accrued_cents+?,last_accrual_at=last_accrual_at+? WHERE id=?')
    .run(total, n * DAY, h.id);
  return total;
}
/* 兑付一笔持仓（调用方须在事务内）：interest 已算好，type=redeem|mature|payout。
   原子抢占 status 防重复兑付；本息 credit 入钱包。 */
function payoutHolding(h, interest, type, note, actor) {
  const status = type === 'mature' ? 'matured' : 'redeemed';
  const claim = db.prepare("UPDATE wealth_holdings SET status=?,closed_at=?,paid_cents=paid_cents+? WHERE id=? AND status IN ('active','frozen')")
    .run(status, now(), h.principal_cents + interest, h.id);
  if (!claim.changes) throw err('该持仓已兑付或状态异常');
  const total = h.principal_cents + interest;
  if (total > 0) wallet.credit(h.user_id, total, type === 'mature' ? 'wealth_mature' : 'wealth_redeem',
    0, h.order_no || String(h.id), note || '模拟理财兑付本息（虚拟）');
  ledger(h.user_id, h.id, type, total, h.principal_cents, interest, note || '兑付本息入钱包（虚拟模拟）');
  audit(actor || 'system', type, 'holding', h.id,
    { user_id: h.user_id, principal_cents: h.principal_cents, interest_cents: interest, total_cents: total });
  notify(h.user_id, '模拟理财兑付',
    '本金 ¥' + (h.principal_cents / 100).toFixed(2) + ' + 收益 ¥' + (interest / 100).toFixed(2) +
    ' 已入钱包（虚拟模拟）');
  return { holding: holdingView(holdingById(h.id)), principal_cents: h.principal_cents,
    interest_cents: interest, amount_cents: total, total_cents: total };
}
function matureHolding(h, actor) {
  return payoutHolding(h, fixedFullInterest(h), 'mature',
    '定期到期兑付本息（虚拟模拟）', actor);
}
/* 结算单个用户：活期计息 + 定期到期自动兑付（pause_payout 时只计息不兑付）。 */
function settleUser(uid, actor) {
  const out = { accrued_cents: 0, matured: 0, matured_cents: 0 };
  const rows = db.prepare("SELECT * FROM wealth_holdings WHERE user_id=? AND status='active' ORDER BY id").all(uid);
  for (const h of rows) {
    try {
      withTxn(() => {
        const cur = holdingById(h.id);
        if (!cur || cur.status !== 'active') return;
        if (cur.kind === 'demand') out.accrued_cents += accrueDemand(cur, now());
        else if (cur.matures_at > 0 && cur.matures_at <= now() && !cfgN('pause_payout')) {
          const r = matureHolding(cur, actor || 'system');
          out.matured++; out.matured_cents += r.total_cents;
        }
      });
    } catch (e) { console.error('wealth settle', h.id, e.message); }
  }
  return out;
}
/* 全站巡检入口：结算所有有 active 持仓的用户。 */
function settleAll(actor) {
  const uids = db.prepare("SELECT DISTINCT user_id FROM wealth_holdings WHERE status='active'").all().map(r => r.user_id);
  const out = { users: uids.length, accrued_cents: 0, matured: 0, matured_cents: 0 };
  for (const uid of uids) {
    const r = settleUser(uid, actor || 'patrol');
    out.accrued_cents += r.accrued_cents; out.matured += r.matured; out.matured_cents += r.matured_cents;
  }
  return out;
}

/* ---------- 限流 / 限额 ---------- */
const rateMap = new Map();
function rateCheck(uid) {
  const ms = cfgN('rate_limit_ms');
  if (!ms) return;
  const last = rateMap.get(uid) || 0;
  if (now() - last < ms) throw err('操作太频繁，请稍后再试（限流）', 429);
  rateMap.set(uid, now());
}
function checkSubscribeLimits(uid, amount) {
  const daily = cfgN('daily_limit_cents');
  if (daily > 0) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const spent = db.prepare(`SELECT COALESCE(SUM(principal_cents),0) s FROM wealth_ledger
      WHERE user_id=? AND type='subscribe' AND created_at>=?`).get(uid, dayStart.getTime()).s;
    if (spent + amount > daily)
      throw err('已超单日申购限额 ¥' + (daily / 100).toFixed(2) + '（今日已申购 ¥' + (spent / 100).toFixed(2) + '）');
  }
  const total = cfgN('total_limit_cents');
  if (total > 0) {
    const held = db.prepare(`SELECT COALESCE(SUM(principal_cents),0) s FROM wealth_holdings
      WHERE user_id=? AND status IN ('active','frozen')`).get(uid).s;
    if (held + amount > total)
      throw err('已超理财总持仓限额 ¥' + (total / 100).toFixed(2) + '（当前持仓本金 ¥' + (held / 100).toFixed(2) + '）');
  }
}

/* ---------- 申购 / 赎回 ---------- */
function subscribe(uid, body, req) {
  body = body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) {
    const hit = db.prepare('SELECT * FROM wealth_holdings WHERE user_id=? AND idem_key=?').get(uid, idem);
    if (hit && (hit.product_id !== Number(body.product_id || body.id) || hit.principal_cents !== Math.floor(Number(body.amount_cents)))) {
      const e = new Error('幂等键已用于不同参数，请刷新后重试'); e.status = 409; throw e;
    }
    if (hit) { const r = { holding: holdingView(hit), idempotent: true, amount_cents: hit.principal_cents,
      wallet_cents: wallet.walletOf(uid).balance_cents }; finalizeWealth(req, r); return r; }
  }
  if (!cfgN('enabled')) throw err('模拟理财已关闭');
  if (cfgN('pause_subscribe')) throw err('申购已暂停，请稍后再试');
  const product = productById(body.product_id || body.id);
  if (!product) throw err('理财产品不存在', 404);
  if (product.status !== 'on')
    throw err(product.status === 'soldout' ? '该产品已售罄' : '该产品已暂停申购');
  const amount = require('../utils/validate').strictInt(body.amount_cents);
  if (amount === null || amount <= 0) throw err('申购金额不合法（须为正整数分）'); /* fix1299 类型错位不静默取整 */
  if (product.min_cents > 0 && amount < product.min_cents)
    throw err('起购金额 ¥' + (product.min_cents / 100).toFixed(2));
  if (product.max_cents > 0 && amount > product.max_cents)
    throw err('单笔申购上限 ¥' + (product.max_cents / 100).toFixed(2));
  rateCheck(uid);
  checkSubscribeLimits(uid, amount);
  const pw = wallet.verifyPayAuth(uid, amount, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  let holding, result;
  withTxn(() => {
    if (!wallet.debit(uid, amount, 'wealth_subscribe', 0, '', '申购模拟理财 ' + product.name + '（虚拟）'))
      throw err(wallet.debitFailMsg(uid, amount, 'wealth_subscribe'));
    const t = now();
    const orderNo = 'W' + t.toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
    const info = db.prepare(`INSERT INTO wealth_holdings(user_id,product_id,kind,principal_cents,rate_bp,
      early_rate_bp,term_days,allow_early,compound,accrued_cents,paid_cents,status,opened_at,matures_at,
      last_accrual_at,closed_at,idem_key,order_no) VALUES(?,?,?,?,?,?,?,?,?,0,0,'active',?,?,?,0,?,?)`)
      .run(uid, product.id, product.kind, amount, product.rate_bp, product.early_rate_bp,
        product.term_days, product.allow_early, product.compound, t,
        product.kind === 'fixed' ? t + product.term_days * DAY : 0, t, idem, orderNo);
    holding = holdingById(Number(info.lastInsertRowid));
    ledger(uid, holding.id, 'subscribe', -amount, amount, 0,
      '申购 ' + product.name + '（虚拟模拟）');
    audit('user:' + uid, 'subscribe', 'holding', holding.id,
      { product_id: product.id, kind: product.kind, amount_cents: amount, order_no: orderNo });
    result = { holding: holdingView(holding), amount_cents: amount,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    finalizeWealth(req, result); /* fix1299 扣款+建仓+幂等结果同事务 */
  });
  return result;
}
function redeem(uid, body, req) {
  body = body || {};
  const id = require('../utils/validate').strictInt(body.holding_id != null ? body.holding_id : body.id);
  if (!id || id <= 0) throw err('请提供 holding_id');
  if (cfgN('pause_payout')) throw err('兑付已暂停，请稍后再试');
  rateCheck(uid);
  /* fix1299 先验支付密码(allowExempt:false)再结算，与 deposit 支取统一：
     归属/状态预检后验密，验密通过才懒结算+赎回，防令牌被盗无密提走本息 */
  const pre = db.prepare('SELECT * FROM wealth_holdings WHERE id=? AND user_id=?').get(id, uid);
  if (!pre) throw err('持仓不存在', 404);
  if (pre.status === 'frozen') throw err('该持仓已被冻结，暂不可赎回');
  if (pre.status !== 'active') throw err('该持仓已兑付');
  const pw = wallet.verifyPayAuth(uid, Math.max(1, (pre.principal_cents || 0) + (pre.accrued_cents || 0)),
    req || { body }, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  settleUser(uid); // 验密后懒结算（活期计息/定期到期自动兑付）
  let out;
  withTxn(() => {
    const h = db.prepare('SELECT * FROM wealth_holdings WHERE id=? AND user_id=?').get(id, uid);
    if (!h) throw err('持仓不存在', 404);
    if (h.status === 'frozen') throw err('该持仓已被冻结，暂不可赎回');
    if (h.status !== 'active') throw err('该持仓已兑付');
    if (h.kind === 'demand') {
      out = payoutHolding(h, h.accrued_cents, 'redeem', '活期赎回本息（虚拟模拟）', 'user:' + uid);
    } else if (h.matures_at > 0 && h.matures_at <= now()) {
      out = matureHolding(h, 'user:' + uid);
    } else {
      if (!h.allow_early) throw err('该定期产品不支持提前支取，到期自动兑付');
      const days = Math.max(0, Math.floor((now() - h.opened_at) / DAY));
      const interest = Math.floor(h.principal_cents * h.early_rate_bp / 10000 * days / 365);
      out = payoutHolding(h, interest, 'redeem',
        '定期提前支取（按提前利率计息 ' + days + ' 天，虚拟模拟）', 'user:' + uid);
      out.early = true; out.held_days = days;
    }
    out.wallet_cents = wallet.walletOf(uid).balance_cents;
    finalizeWealth(req, out); /* fix1299 兑付入账+幂等结果同事务 */
  });
  return out;
}

/* ---------- 资产概览 ---------- */
function overview(uid) {
  const agg = db.prepare(`SELECT kind, COALESCE(SUM(principal_cents),0) principal,
    COALESCE(SUM(accrued_cents),0) accrued, COUNT(*) c FROM wealth_holdings
    WHERE user_id=? AND status IN ('active','frozen') GROUP BY kind`).all(uid);
  const by = k => agg.find(r => r.kind === k) || { principal: 0, accrued: 0, c: 0 };
  const demand = by('demand'), fixed = by('fixed');
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const yStart = dayStart.getTime() - DAY;
  // 昨日收益：昨日计息 + 昨日到期/奖励/后台兑付收益 + 昨日定期赎回收益（活期赎回收益已在计息日计过，防双计）
  const yesterday = db.prepare(`SELECT COALESCE(SUM(l.interest_cents),0) s FROM wealth_ledger l
    LEFT JOIN wealth_holdings h ON h.id=l.holding_id
    WHERE l.user_id=? AND l.created_at>=? AND l.created_at<?
      AND (l.type IN ('accrue','mature','bonus','payout') OR (l.type='redeem' AND h.kind='fixed'))`)
    .get(uid, yStart, dayStart.getTime()).s;
  const paidInterest = db.prepare(`SELECT COALESCE(SUM(interest_cents),0) s FROM wealth_ledger
    WHERE user_id=? AND type IN ('redeem','mature','bonus','payout')`).get(uid).s;
  const walletCents = wallet.walletOf(uid).balance_cents;
  const demandCents = demand.principal + demand.accrued;
  const fixedCents = fixed.principal + fixed.accrued;
  return {
    wallet_cents: walletCents, balance_cents: walletCents,
    demand_cents: demandCents, demand_principal_cents: demand.principal,
    fixed_cents: fixedCents, fixed_principal_cents: fixed.principal,
    holdings_cents: demandCents + fixedCents,
    total_assets_cents: walletCents + demandCents + fixedCents,
    accrued_cents: demand.accrued + fixed.accrued,
    yesterday_cents: yesterday, yesterday_earned_cents: yesterday,
    total_earned_cents: paidInterest + demand.accrued + fixed.accrued,
    paid_interest_cents: paidInterest,
    holding_count: demand.c + fixed.c,
  };
}

/* ---------- 用户接口 ---------- */
const router = express.Router(); router.use(auth);
const ok = (res, d) => res.json(wealthOkBody(d));
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
  pay_code: e.pay_code || undefined });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || req.query.page_size || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);
const products = () => db.prepare('SELECT * FROM wealth_products ORDER BY sort,id').all().map(productView);
const myHoldings = (uid, status, limit, offset) => {
  const where = status ? 'user_id=? AND status=?' : 'user_id=?';
  const args = status ? [uid, status] : [uid];
  return db.prepare(`SELECT * FROM wealth_holdings WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset).map(holdingView);
};

router.get('/state', wrap(req => {
  const settled = settleUser(req.userId);
  return { ...overview(req.userId), settled, products: products(),
    holdings: myHoldings(req.userId, '', 100, 0).filter(h => ['active', 'frozen'].includes(h.status)),
    config: publicCfg() };
}));
router.get('/products', wrap(() => ({ items: products(), config: publicCfg() })));
router.post('/subscribe', idemMiddleware('wealth:subscribe'), wrap(req => subscribe(req.userId, req.body || {}, req)));
router.post('/redeem', idemMiddleware(req => 'wealth:redeem:' + ((req.body || {}).holding_id || (req.body || {}).id || '')), wrap(req => redeem(req.userId, req.body || {}, req)));
router.get('/holdings', wrap(req => {
  settleUser(req.userId);
  const status = String(req.query.status || '');
  const limit = limitQ(req), page = pageQ(req);
  const total = status
    ? db.prepare('SELECT COUNT(*) c FROM wealth_holdings WHERE user_id=? AND status=?').get(req.userId, status).c
    : db.prepare('SELECT COUNT(*) c FROM wealth_holdings WHERE user_id=?').get(req.userId).c;
  return { items: myHoldings(req.userId, status, limit, (page - 1) * limit), total, page, limit,
    ...overview(req.userId) };
}));
router.get('/ledger', wrap(req => {
  settleUser(req.userId);
  const type = String(req.query.type || '');
  const limit = limitQ(req), page = pageQ(req);
  const where = type ? 'user_id=? AND type=?' : 'user_id=?';
  const args = type ? [req.userId, type] : [req.userId];
  const total = db.prepare(`SELECT COUNT(*) c FROM wealth_ledger WHERE ${where}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM wealth_ledger WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));

/* ---------- 后台接口（adminAuth + wallet 权限，站长恒放行；全部审计） ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => hasPerm(req.admin, 'wallet')
  ? next() : res.status(403).json({ code: 403, msg: '无钱包/理财管理权限' }));
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'wealth1186',
        (out && ((out.product && out.product.id) || (out.holding && out.holding.id) || out.id)) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'wealth1186_' + action, 'wealth1186', 0,
        { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};

admin.get('/overview', awrap('overview', () => {
  const totals = db.prepare(`SELECT COUNT(*) holdings, COUNT(DISTINCT user_id) users,
    COALESCE(SUM(CASE WHEN status IN ('active','frozen') THEN principal_cents ELSE 0 END),0) active_principal_cents,
    COALESCE(SUM(CASE WHEN status IN ('active','frozen') AND kind='demand' THEN principal_cents+accrued_cents ELSE 0 END),0) demand_cents,
    COALESCE(SUM(CASE WHEN status IN ('active','frozen') AND kind='fixed' THEN principal_cents ELSE 0 END),0) fixed_principal_cents,
    COALESCE(SUM(accrued_cents),0) accrued_cents,
    COALESCE(SUM(paid_cents),0) paid_cents FROM wealth_holdings`).get();
  const byStatus = db.prepare(`SELECT status,COUNT(*) c,COALESCE(SUM(principal_cents),0) principal_cents
    FROM wealth_holdings GROUP BY status`).all();
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN type='subscribe' THEN principal_cents ELSE 0 END),0) subscribe_cents,
    COALESCE(SUM(CASE WHEN type IN ('redeem','mature','payout') THEN amount_cents ELSE 0 END),0) payout_cents,
    COALESCE(SUM(CASE WHEN type IN ('redeem','mature','bonus','payout') THEN interest_cents ELSE 0 END),0) interest_cents
    FROM wealth_ledger WHERE created_at>=?`).get(dayStart.getTime());
  const interestTotal = db.prepare(`SELECT COALESCE(SUM(interest_cents),0) s FROM wealth_ledger
    WHERE type IN ('redeem','mature','bonus','payout')`).get().s;
  const prods = db.prepare(`SELECT p.*, COUNT(h.id) holding_count,
    COALESCE(SUM(CASE WHEN h.status IN ('active','frozen') THEN h.principal_cents ELSE 0 END),0) held_principal_cents
    FROM wealth_products p LEFT JOIN wealth_holdings h ON h.product_id=p.id
    GROUP BY p.id ORDER BY p.sort,p.id`).all().map(productView);
  return { totals: { ...totals, interest_paid_cents: interestTotal }, today,
    by_status: byStatus, products: prods, config: publicCfg(),
    recent_ledger: db.prepare('SELECT * FROM wealth_ledger ORDER BY id DESC LIMIT 20').all() };
}));
admin.post('/product', awrap('product', req => {
  const b = req.body || {};
  const old = b.id || b.product_id ? productById(b.id || b.product_id) : null;
  if ((b.id || b.product_id) && !old) throw err('理财产品不存在', 404);
  const kind = ['demand', 'fixed'].includes(b.kind) ? b.kind : (old ? old.kind : 'demand');
  const row = {
    name: String(b.name || (old && old.name) || '').slice(0, 40),
    desc: String(b.desc != null ? b.desc : (old ? old.desc : '')).slice(0, 200),
    kind,
    term_days: kind === 'demand' ? 0 : clampInt(b.term_days != null ? b.term_days : old && old.term_days, 1, 3650, 30),
    rate_bp: clampInt(b.rate_bp != null ? b.rate_bp : old && old.rate_bp, 0, 50000, 200),
    early_rate_bp: clampInt(b.early_rate_bp != null ? b.early_rate_bp : old && old.early_rate_bp, 0, 50000, 35),
    min_cents: clampInt(b.min_cents != null ? b.min_cents : old && old.min_cents, 0, 1e13, 100),
    max_cents: clampInt(b.max_cents != null ? b.max_cents : old && old.max_cents, 0, 1e13, 0),
    allow_early: b.allow_early != null ? (b.allow_early ? 1 : 0) : (old ? old.allow_early : 1),
    status: ['on', 'paused', 'soldout'].includes(b.status) ? b.status : (old ? old.status : 'on'),
    compound: b.compound != null ? (b.compound ? 1 : 0)
      : (old ? old.compound : (kind === 'demand' ? cfgN('compound_default') : 0)),
    sort: clampInt(b.sort != null ? b.sort : old && old.sort, 0, 10000, 0),
  };
  if (!row.name) throw err('产品名称不能为空');
  if (row.max_cents > 0 && row.max_cents < row.min_cents) throw err('单笔上限不能小于起购金额');
  let id;
  if (old) {
    db.prepare(`UPDATE wealth_products SET name=?,desc=?,kind=?,term_days=?,rate_bp=?,early_rate_bp=?,
      min_cents=?,max_cents=?,allow_early=?,status=?,compound=?,sort=?,updated_at=? WHERE id=?`)
      .run(row.name, row.desc, row.kind, row.term_days, row.rate_bp, row.early_rate_bp, row.min_cents,
        row.max_cents, row.allow_early, row.status, row.compound, row.sort, now(), old.id);
    id = old.id;
  } else {
    const info = db.prepare(`INSERT INTO wealth_products(name,desc,kind,term_days,rate_bp,early_rate_bp,
      min_cents,max_cents,allow_early,status,compound,sort,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(row.name, row.desc, row.kind, row.term_days, row.rate_bp,
      row.early_rate_bp, row.min_cents, row.max_cents, row.allow_early, row.status, row.compound,
      row.sort, now(), now());
    id = Number(info.lastInsertRowid);
  }
  return { product: productView(productById(id)) };
}));
admin.post('/product/status', awrap('product_status', req => {
  const b = req.body || {};
  const p = productById(b.product_id || b.id);
  if (!p) throw err('理财产品不存在', 404);
  if (!['on', 'paused', 'soldout'].includes(b.status)) throw err('状态须为 on/paused/soldout');
  db.prepare('UPDATE wealth_products SET status=?,updated_at=? WHERE id=?').run(b.status, now(), p.id);
  return { product: productView(productById(p.id)) };
}));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  const applied = {};
  for (const k of Object.keys(CFG_DEFAULTS)) {
    if (b[k] != null) {
      const v = ['enabled', 'pause_subscribe', 'pause_payout', 'compound_default'].includes(k)
        ? (b[k] ? 1 : 0) : clampInt(b[k], 0, 1e13, CFG_DEFAULTS[k]);
      setCfg(k, v); applied[k] = cfgN(k);
    }
  }
  return { applied, config: publicCfg() };
}));
admin.get('/holdings', awrap('holdings', req => {
  const where = [], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.product_id) { where.push('product_id=?'); args.push(Number(req.query.product_id)); }
  if (req.query.status) { where.push('status=?'); args.push(String(req.query.status)); }
  if (req.query.kind) { where.push('kind=?'); args.push(String(req.query.kind)); }
  const limit = limitQ(req), page = pageQ(req);
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM wealth_holdings' + cond).get(...args).c;
  const items = db.prepare('SELECT * FROM wealth_holdings' + cond + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit).map(holdingView);
  return { items, total, page, limit };
}));
admin.post('/holding/action', awrap('holding_action', req => {
  const b = req.body || {};
  const action = String(b.action || '');
  if (!['freeze', 'unfreeze', 'payout', 'bonus'].includes(action))
    throw err('action 须为 freeze/unfreeze/payout/bonus');
  const h0 = holdingById(b.holding_id || b.id);
  if (!h0) throw err('持仓不存在', 404);
  let out;
  withTxn(() => {
    const h = holdingById(h0.id);
    if (action === 'freeze') {
      if (h.status !== 'active') throw err('只有持有中的持仓可冻结');
      if (h.kind === 'demand') accrueDemand(h, now()); // 冻结前先结清已满整天利息
      db.prepare("UPDATE wealth_holdings SET status='frozen' WHERE id=? AND status='active'").run(h.id);
      ledger(h.user_id, h.id, 'freeze', 0, h.principal_cents, 0, '后台冻结持仓');
      out = { holding: holdingView(holdingById(h.id)), action };
    } else if (action === 'unfreeze') {
      if (h.status !== 'frozen') throw err('该持仓未冻结');
      // 解冻起重新计息：冻结期不计息（活期 last_accrual_at 推到现在）
      db.prepare("UPDATE wealth_holdings SET status='active',last_accrual_at=? WHERE id=? AND status='frozen'")
        .run(now(), h.id);
      ledger(h.user_id, h.id, 'unfreeze', 0, h.principal_cents, 0, '后台解冻持仓');
      out = { holding: holdingView(holdingById(h.id)), action };
    } else if (action === 'bonus') {
      if (!['active', 'frozen'].includes(h.status)) throw err('该持仓已兑付，不能发奖励收益');
      const amount = Math.floor(Number(b.amount_cents));
      if (!Number.isFinite(amount) || amount <= 0) throw err('奖励金额不合法（须为正整数分）');
      wallet.credit(h.user_id, amount, 'wealth_bonus', 0, h.order_no || String(h.id),
        '模拟理财奖励收益（虚拟）');
      db.prepare('UPDATE wealth_holdings SET paid_cents=paid_cents+? WHERE id=?').run(amount, h.id);
      ledger(h.user_id, h.id, 'bonus', amount, 0, amount, '后台发放奖励收益入钱包（虚拟模拟）');
      notify(h.user_id, '模拟理财奖励', '奖励收益 ¥' + (amount / 100).toFixed(2) + ' 已入钱包（虚拟模拟）');
      out = { holding: holdingView(holdingById(h.id)), action, amount_cents: amount };
    } else { // payout：后台强制兑付（不受 pause_payout/allow_early 限制，审计留痕）
      if (!['active', 'frozen'].includes(h.status)) throw err('该持仓已兑付');
      let interest;
      if (h.kind === 'demand') {
        if (h.status === 'active') accrueDemand(h, now());
        interest = holdingById(h.id).accrued_cents;
      } else if (h.matures_at > 0 && h.matures_at <= now()) interest = fixedFullInterest(h);
      else {
        const days = Math.max(0, Math.floor((now() - h.opened_at) / DAY));
        interest = Math.floor(h.principal_cents * h.early_rate_bp / 10000 * days / 365);
      }
      out = { ...payoutHolding(holdingById(h.id), interest, 'payout',
        '后台兑付本息（虚拟模拟）', 'admin:' + req.admin.id), action };
    }
    audit('admin:' + req.admin.id, 'holding_' + action, 'holding', h.id,
      { user_id: h.user_id, amount_cents: b.amount_cents || 0 });
  });
  out.wallet_cents = wallet.walletOf(h0.user_id).balance_cents;
  return out;
}));
admin.get('/ledger', awrap('ledger', req => {
  const where = [], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.holding_id) { where.push('holding_id=?'); args.push(Number(req.query.holding_id)); }
  if (req.query.type) { where.push('type=?'); args.push(String(req.query.type)); }
  const limit = limitQ(req), page = pageQ(req);
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM wealth_ledger' + cond).get(...args).c;
  const items = db.prepare('SELECT * FROM wealth_ledger' + cond + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));
admin.get('/audit', awrap('audit', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM wealth_audit').get().c;
  const items = db.prepare('SELECT * FROM wealth_audit ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(r => ({ ...r, detail: J(r.detail, {}) }));
  return { items, total, page, limit, immutable: true,
    note: '审计不可修改、不可删除（数据库触发器拦截）' };
}));

module.exports = { userRouter: router, adminRouter: admin, settleAll, settleUser,
  _test: { subscribe, redeem, settleUser, settleAll, accrueDemand, fixedFullInterest,
    overview, publicCfg, cfgN, setCfg, productView, holdingView } };
