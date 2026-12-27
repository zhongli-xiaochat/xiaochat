/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 上市公司股权体系（纯虚拟模拟，非真实证券交易/股权登记，不接真实交易所/登记结算机构，
股价为 fx1187 站内算法游走，资金为站内演示币，不可提现到外部；盈亏自负）。
接 fx1187 全球公司 19166 家（market+code）与 fx_company_holdings 持仓（qty_micro，
1 股=1e6 micro）及钱包（wallet.credit/debit/verifyPayAuth，allowExempt:false 笔笔验密）。
总股本：eq_company_state 懒建，缺省由公司种子确定性生成（100万~2亿股），后台可改；
公众流通股 = 总股本 - 用户持仓合计（下限 0），要约收购可含流通股、私有化买断其余全部。
锁定量不另建表：由在途质押/拍卖/协议转让/已预受要约汇总，available=持仓-锁定。
全部金额整数分、股价整数分/股；事务 withTxn（SAVEPOINT 可重入）；幂等 eq_idem；
审计 eq_audit 触发器禁改禁删，后台操作另写 admin_logs；配置 site_settings 前缀 eq_。
税费为模拟证券税费（分红税/资本利得税/印花税/亏损抵税/完税凭证），后台可配开关税率，
同时落 tax_records 进既有税务档案。到期结算懒推进 advance() + patrol()。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { wrapResult, unwrapResult, idemMiddleware } = require('../utils/idempotency1289'); /* fix1301 */
const { auth} = require('../middleware/auth');
const wallet = require('./wallet');
const fx = require('./fx1187');
const taxMod = require('../utils/tax');
const { adminAuth, hasPerm} = require('../middleware/admin-auth');
const { writeLog} = require('../utils/admin-log');

const MICRO = 1000000;
const DAY = 86400000;
const NOTICE = '纯虚拟模拟股权，非真实证券/股权交易，股价为站内算法游走，收益为站内演示币，盈亏自负';
const RISK_TEXT = '本人确认：本股权交易为纯虚拟模拟，不构成真实证券投资；已充分知悉价格波动、流动性、质押强平、要约/私有化、税费扣除等风险，盈亏自负。';

db.exec(`
CREATE TABLE IF NOT EXISTS eq_company_state(market TEXT, code TEXT,
total_qty_micro INTEGER DEFAULT 0, status TEXT DEFAULT 'listed',
controller_user_id INTEGER DEFAULT 0, merged_into TEXT DEFAULT '',
updated_by TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER,
PRIMARY KEY(market,code));
CREATE TABLE IF NOT EXISTS eq_tenders(id INTEGER PRIMARY KEY AUTOINCREMENT,
acquirer_id INTEGER, market TEXT, code TEXT, price_cents INTEGER,
target_qty_micro INTEGER, tendered_qty_micro INTEGER DEFAULT 0,
escrow_cents INTEGER DEFAULT 0, include_float INTEGER DEFAULT 1,
min_accept_bp INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
agreement_id INTEGER DEFAULT 0, result TEXT DEFAULT '{}',
created_at INTEGER, ends_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_eq_tender_co ON eq_tenders(market,code,status,id);
CREATE TABLE IF NOT EXISTS eq_tender_accepts(id INTEGER PRIMARY KEY AUTOINCREMENT,
tender_id INTEGER, user_id INTEGER, qty_micro INTEGER, status TEXT DEFAULT 'tendered',
agreement_id INTEGER DEFAULT 0, gross_cents INTEGER DEFAULT 0,
tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_tacc_tender ON eq_tender_accepts(tender_id,status);
CREATE INDEX IF NOT EXISTS idx_eq_tacc_user ON eq_tender_accepts(user_id,status);
CREATE TABLE IF NOT EXISTS eq_meetings(id INTEGER PRIMARY KEY AUTOINCREMENT,
proposer_id INTEGER DEFAULT 0, market TEXT, code TEXT, title TEXT,
proposal_type TEXT DEFAULT 'generic', params TEXT DEFAULT '{}',
escrow_cents INTEGER DEFAULT 0, snapshot_qty_micro INTEGER DEFAULT 0,
for_qty_micro INTEGER DEFAULT 0, against_qty_micro INTEGER DEFAULT 0,
abstain_qty_micro INTEGER DEFAULT 0, status TEXT DEFAULT 'voting',
result TEXT DEFAULT '{}', agreement_id INTEGER DEFAULT 0,
created_at INTEGER, vote_ends_at INTEGER, closed_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_eq_meet_co ON eq_meetings(market,code,status,id);
CREATE TABLE IF NOT EXISTS eq_meeting_voters(meeting_id INTEGER, user_id INTEGER,
qty_micro INTEGER DEFAULT 0, choice TEXT DEFAULT '', voted_at INTEGER DEFAULT 0,
PRIMARY KEY(meeting_id,user_id));
CREATE TABLE IF NOT EXISTS eq_pledges(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, market TEXT, code TEXT, qty_micro INTEGER,
price_cents INTEGER, value_cents INTEGER, loan_cents INTEGER,
rate_bp INTEGER, days INTEGER, status TEXT DEFAULT 'active',
repaid_cents INTEGER DEFAULT 0, shortfall_cents INTEGER DEFAULT 0,
agreement_id INTEGER DEFAULT 0, created_at INTEGER, due_at INTEGER,
closed_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_eq_pledge_user ON eq_pledges(user_id,status,id);
CREATE TABLE IF NOT EXISTS eq_transfers(id INTEGER PRIMARY KEY AUTOINCREMENT,
seller_id INTEGER, buyer_id INTEGER DEFAULT 0, market TEXT, code TEXT,
qty_micro INTEGER, price_cents INTEGER, status TEXT DEFAULT 'open',
agreement_id INTEGER DEFAULT 0, gross_cents INTEGER DEFAULT 0,
tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
created_at INTEGER, expires_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_eq_trans_user ON eq_transfers(seller_id,status,id);
CREATE TABLE IF NOT EXISTS eq_auctions(id INTEGER PRIMARY KEY AUTOINCREMENT,
seller_id INTEGER, market TEXT, code TEXT, qty_micro INTEGER,
start_price_cents INTEGER, increment_cents INTEGER DEFAULT 1,
buy_now_price_cents INTEGER DEFAULT 0, current_price_cents INTEGER DEFAULT 0,
leader_id INTEGER DEFAULT 0, deposit_bp INTEGER DEFAULT 1000,
extensions INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
agreement_id INTEGER DEFAULT 0, gross_cents INTEGER DEFAULT 0,
tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
created_at INTEGER, ends_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_eq_auc_status ON eq_auctions(status,ends_at,id);
CREATE TABLE IF NOT EXISTS eq_auction_bids(id INTEGER PRIMARY KEY AUTOINCREMENT,
auction_id INTEGER, user_id INTEGER, price_cents INTEGER,
deposit_cents INTEGER DEFAULT 0, deposit_status TEXT DEFAULT 'held',
agreement_id INTEGER DEFAULT 0, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_bid_auc ON eq_auction_bids(auction_id,id);
CREATE TABLE IF NOT EXISTS eq_agreements(id INTEGER PRIMARY KEY AUTOINCREMENT,
kind TEXT, ref_id INTEGER DEFAULT 0, market TEXT DEFAULT '', code TEXT DEFAULT '',
party_a INTEGER DEFAULT 0, party_b INTEGER DEFAULT 0, title TEXT,
terms TEXT, terms_hash TEXT, amount_cents INTEGER DEFAULT 0,
qty_micro INTEGER DEFAULT 0, price_cents INTEGER DEFAULT 0,
status TEXT DEFAULT 'pending',
a_sign_name TEXT DEFAULT '', a_signed_at INTEGER DEFAULT 0, a_sig_hash TEXT DEFAULT '',
b_sign_name TEXT DEFAULT '', b_signed_at INTEGER DEFAULT 0, b_sig_hash TEXT DEFAULT '',
created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_agr_a ON eq_agreements(party_a,id);
CREATE INDEX IF NOT EXISTS idx_eq_agr_b ON eq_agreements(party_b,id);
CREATE TABLE IF NOT EXISTS eq_tax_certs(id INTEGER PRIMARY KEY AUTOINCREMENT,
cert_no TEXT UNIQUE, user_id INTEGER, kind TEXT, market TEXT DEFAULT '',
code TEXT DEFAULT '', gross_cents INTEGER DEFAULT 0, taxable_cents INTEGER DEFAULT 0,
loss_offset_cents INTEGER DEFAULT 0, rate_bp INTEGER DEFAULT 0,
tax_cents INTEGER DEFAULT 0, ref TEXT DEFAULT '', year INTEGER, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_cert_user ON eq_tax_certs(user_id,id);
CREATE TABLE IF NOT EXISTS eq_loss_pool(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, amount_cents INTEGER, remaining_cents INTEGER,
origin_year INTEGER, expires_at INTEGER, ref TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_loss_user ON eq_loss_pool(user_id,remaining_cents,id);
CREATE TABLE IF NOT EXISTS eq_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, type TEXT, market TEXT DEFAULT '', code TEXT DEFAULT '',
qty_micro INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0,
ref TEXT DEFAULT '', note TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_eq_ledger_user ON eq_ledger(user_id,id);
CREATE TABLE IF NOT EXISTS eq_idem(user_id INTEGER, k TEXT, result TEXT,
created_at INTEGER, PRIMARY KEY(user_id,k));
CREATE TABLE IF NOT EXISTS eq_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,
actor TEXT DEFAULT '', action TEXT, target_type TEXT DEFAULT '',
target_id INTEGER DEFAULT 0, detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_eq_audit_no_update BEFORE UPDATE ON eq_audit
BEGIN SELECT RAISE(ABORT,'eq_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_eq_audit_no_delete BEFORE DELETE ON eq_audit
BEGIN SELECT RAISE(ABORT,'eq_audit 不可删除'); END;
`);

const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400});
const J = (s, d) => { try { const v = JSON.parse(s); return v == null? d: v;} catch { return d;}};
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n)? Math.max(lo, Math.min(hi, n)): d;};
const mulDiv = (a, b, c) => { const A=Math.trunc(Number(a)),B=Math.trunc(Number(b)),C=Math.trunc(Number(c)); if(!Number.isFinite(A)||!Number.isFinite(B)||!Number.isFinite(C)||C===0) return 0; return Number((BigInt(A)*BigInt(B))/BigInt(C)); }; /* 5.0 NaN/除零守卫 */
const ceilDiv = (a, b) => { const A=Math.trunc(Number(a)),B=Math.trunc(Number(b)); if(!Number.isFinite(A)||!Number.isFinite(B)||B===0) return 0; return Number((BigInt(A)+BigInt(B)-1n)/BigInt(B)); };
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function withTxn(fn) {
if (db.isTransaction) {
db.exec('SAVEPOINT xc_eq_sp');
try { const r = fn(); db.exec('RELEASE xc_eq_sp'); return r;}
catch (e) { try { db.exec('ROLLBACK TO xc_eq_sp'); db.exec('RELEASE xc_eq_sp');} catch {} throw e;}
}
db.exec('BEGIN IMMEDIATE');
try { const r = fn(); db.exec('COMMIT'); return r;}
catch (e) { try { db.exec('ROLLBACK');} catch {} throw e;}
}

/* ---------- 配置（site_settings，键前缀 eq_） ---------- */
const CFG_DEFAULTS = {
enabled: 1, tender_enabled: 1, privatize_enabled: 1, meeting_enabled: 1,
pledge_enabled: 1, transfer_enabled: 1, restructure_enabled: 1, auction_enabled: 1,
agreement_enabled: 1, tax_enabled: 1, loss_offset_enabled: 1,
dividend_tax_bp: 2000, capital_gains_tax_bp: 1000, stamp_duty_bp: 5,
loss_carry_years: 5,
major_holder_bp: 500, important_bp: 1000, control_bp: 3000, absolute_bp: 5000,
squeeze_bp: 7500, proposal_min_bp: 100, meeting_quorum_bp: 1000, special_bp: 6667,
pledge_ltv_bp: 5000, pledge_rate_bp: 800, pledge_maintenance_bp: 13000, pledge_max_days: 365,
auction_deposit_bp: 1000, auction_extend_window_sec: 60, auction_extend_sec: 60,
auction_max_extensions: 20,
tender_min_premium_bp: 0, privatize_min_premium_bp: 1000,
rate_limit_ms: 200, max_single_cents: 0,
};
const CFG_BOOL = ['enabled', 'tender_enabled', 'privatize_enabled', 'meeting_enabled',
'pledge_enabled', 'transfer_enabled', 'restructure_enabled', 'auction_enabled',
'agreement_enabled', 'tax_enabled', 'loss_offset_enabled'];
const CFG_RANGE = { dividend_tax_bp: [0, 10000], capital_gains_tax_bp: [0, 10000],
stamp_duty_bp: [0, 1000], loss_carry_years: [0, 30], major_holder_bp: [1, 10000],
important_bp: [1, 10000], control_bp: [1, 10000], absolute_bp: [1, 10000],
squeeze_bp: [1, 10000], proposal_min_bp: [0, 10000], meeting_quorum_bp: [0, 10000],
special_bp: [5000, 10000], pledge_ltv_bp: [0, 9500], pledge_rate_bp: [0, 10000],
pledge_maintenance_bp: [10000, 30000], pledge_max_days: [1, 3650],
auction_deposit_bp: [0, 10000], auction_extend_window_sec: [0, 3600],
auction_extend_sec: [0, 3600], auction_max_extensions: [0, 200],
tender_min_premium_bp: [-9000, 100000], privatize_min_premium_bp: [-9000, 100000],
rate_limit_ms: [0, 60000], max_single_cents: [0, 1000000000000000]};
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('eq_' + k); return r? r.value: null;}
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v!= null && v!== '' && Number.isFinite(n)? n: (CFG_DEFAULTS[k]!= null? CFG_DEFAULTS[k]: 0);}
function setCfg(k, v) {
db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
.run('eq_' + k, String(v));
}
function publicCfg() {
const out = {}; for (const k of Object.keys(CFG_DEFAULTS)) out[k] = cfgN(k);
out.virtual = true; out.notice = NOTICE; return out;
}
function checkEnabled(featureKey, label) {
if (!cfgN('enabled')) throw err('上市公司股权体系（虚拟模拟）已关闭');
if (featureKey &&!cfgN(featureKey)) throw err((label || '该股权功能') + '已关闭（虚拟模拟）');
}
function checkMaxSingle(cents) {
const max = cfgN('max_single_cents');
if (max > 0 && cents > max) throw err('单笔上限 ¥' + (max / 100).toFixed(2));
}

/* ---------- 审计 / 流水 / 幂等 / 限流 / 验密 ---------- */
function audit(actor, action, targetType, targetId, detail) {
try {
db.prepare('INSERT INTO eq_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
.run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0,
JSON.stringify(detail || {}).slice(0, 2000), now());
} catch (e) { console.error('eq audit', e.message);}
}
function ledger(uid, type, market, code, qtyMicro, amountCents, ref, note) {
if (!uid) return;
db.prepare(`INSERT INTO eq_ledger(user_id,type,market,code,qty_micro,amount_cents,ref,note,created_at)
VALUES(?,?,?,?,?,?,?,?,?)`).run(uid, type, market || '', code || '',
Math.round(qtyMicro || 0), Math.round(amountCents || 0),
String(ref || '').slice(0, 64), String(note || '').slice(0, 200), now());
}
function idemGet(uid, endpoint, key, body) {
if (!key) return null;
const r = db.prepare('SELECT result FROM eq_idem WHERE user_id=? AND k=?').get(uid, endpoint + ':' + key);
return r ? unwrapResult(J(r.result, null), body) : null;
}
function idemPut(uid, endpoint, key, result, body) {
if (!key) return;
/* F-13 禁止截断JSON：截断后重放解析失败会重复执行；落库失败上抛使事务回滚 */
db.prepare('INSERT OR IGNORE INTO eq_idem(user_id,k,result,created_at) VALUES(?,?,?,?)')
.run(uid, endpoint + ':' + key, JSON.stringify(wrapResult(result, body)), now());
}
const idemKeyOf = body => String((body && (body.idem_key || body.idempotency_key)) || '').slice(0, 64);
const rateMap = new Map();
function rateCheck(uid) {
const ms = cfgN('rate_limit_ms');
if (!ms) return;
const last = rateMap.get(uid) || 0;
if (now() - last < ms) throw err('操作太频繁，请稍后再试（限流）', 429);
rateMap.set(uid, now());
}
function verifyPay(uid, cents, req) {
const pw = wallet.verifyPayAuth(uid, cents, req, { allowExempt: false});
if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code});
}
function debitOrThrow(uid, cents, type, ref, note) {
if (cents <= 0) return;
if (!wallet.debit(uid, cents, type, 0, ref, note))
throw err(wallet.debitFailMsg(uid, cents, type));
}
const userName = uid => {
if (!uid) return '公众流通股/公司';
const u = db.prepare('SELECT username,account FROM users WHERE id=?').get(uid);
return u? (u.username || u.account || ('用户' + uid)): ('用户' + uid);
};

/* ---------- 电子签协议 ---------- */
function requireSign(body) {
body = body || {};
const name = String(body.sign_name || body.signName || '').trim().slice(0, 30);
const ack = body.risk_ack === true || body.risk_ack === 1 || body.risk_ack === '1' || body.risk_ack === 'true';
if (!name) throw err('须填写电子签署姓名');
if (!ack) throw err('须勾选确认「盈亏自负」后电子签署');
return name;
}
function agreementTerms(kindLabel, market, code, qtyMicro, priceCents, amountCents, extra) {
return ['' + kindLabel,
'标的：' + market + ':' + code + '，数量 ' + (qtyMicro / MICRO) + ' 股，价格 ¥' +
(priceCents / 100).toFixed(2) + '/股，金额 ¥' + (amountCents / 100).toFixed(2) + '（站内演示币）。',
extra || '', RISK_TEXT, NOTICE + '。'].filter(Boolean).join('\n');
}
function createAgreement(o) {
const terms = o.terms || agreementTerms(o.title, o.market, o.code, o.qty_micro || 0,
o.price_cents || 0, o.amount_cents || 0, o.extra);
const info = db.prepare(`INSERT INTO eq_agreements(kind,ref_id,market,code,party_a,party_b,
title,terms,terms_hash,amount_cents,qty_micro,price_cents,status,created_at)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'pending',?)`)
.run(o.kind, o.ref_id || 0, o.market || '', o.code || '', o.party_a || 0, o.party_b || 0,
String(o.title).slice(0, 120), terms, sha(terms), o.amount_cents || 0,
o.qty_micro || 0, o.price_cents || 0, now());
const id = Number(info.lastInsertRowid);
if (o.sign_a_name && o.party_a) signAgreementRow(id, o.party_a, o.sign_a_name);
if (o.sign_b_name && o.party_b) signAgreementRow(id, o.party_b, o.sign_b_name);
return id;
}
function signAgreementRow(id, uid, name) {
const a = db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(id);
if (!a) throw err('协议不存在', 404);
const ts = now();
const sig = sha(a.terms_hash + '|' + uid + '|' + name + '|' + ts);
if (uid === a.party_a &&!a.a_signed_at)
db.prepare('UPDATE eq_agreements SET a_sign_name=?,a_signed_at=?,a_sig_hash=? WHERE id=?').run(name, ts, sig, id);
else if (uid === a.party_b &&!a.b_signed_at)
db.prepare('UPDATE eq_agreements SET b_sign_name=?,b_signed_at=?,b_sig_hash=? WHERE id=?').run(name, ts, sig, id);
else if (uid!== a.party_a && uid!== a.party_b) throw err('你不是该协议当事人', 403);
const b = db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(id);
const aDone =!b.party_a ||!!b.a_signed_at;
const bDone =!b.party_b ||!!b.b_signed_at;
const status = aDone && bDone? 'signed': ((b.a_signed_at || b.b_signed_at)? 'partial': 'pending');
db.prepare('UPDATE eq_agreements SET status=? WHERE id=?').run(status, id);
return db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(id);
}
function agreementView(a) {
if (!a) return null;
return {...a, party_a_name: userName(a.party_a), party_b_name: userName(a.party_b),
qty: a.qty_micro / MICRO, virtual: true, notice: NOTICE, risk_text: RISK_TEXT};
}

/* ---------- 公司股本 / 持仓 / 锁定 / 控制权 ---------- */
function defaultTotalQtyMicro(c) {
const u = (c.seed % 100000) / 100000;
const shares = Math.round(1000000 * Math.pow(200, u)); // 100万~2亿股
return shares * MICRO;
}
function companyState(c) {
let s = db.prepare('SELECT * FROM eq_company_state WHERE market=? AND code=?').get(c.market, c.code);
if (!s) {
db.prepare(`INSERT OR IGNORE INTO eq_company_state(market,code,total_qty_micro,status,created_at,updated_at)
VALUES(?,?,?,'listed',?,?)`).run(c.market, c.code, defaultTotalQtyMicro(c), now(), now());
s = db.prepare('SELECT * FROM eq_company_state WHERE market=? AND code=?').get(c.market, c.code);
}
return s;
}
function mustCompany(body) {
const c = fx.findCompany(body && body.market, body && body.code);
if (!c) throw err('公司不存在（须为 fx1187 上市公司 market+code）', 404);
return c;
}
function userHeldQty(market, code) {
return db.prepare(`SELECT COALESCE(SUM(qty_micro),0) s FROM fx_company_holdings
WHERE market=? AND code=? AND qty_micro>0`).get(market, code).s;
}
function equityInfo(c) {
const st = companyState(c);
const held = userHeldQty(c.market, c.code);
const floatQty = Math.max(0, st.total_qty_micro - held);
const v = fx.companyView(c);
return { state: st, total_qty_micro: st.total_qty_micro, total_shares: st.total_qty_micro / MICRO,
user_held_qty_micro: held, float_qty_micro: floatQty,
float_bp: st.total_qty_micro > 0? mulDiv(floatQty, 10000, st.total_qty_micro): 0,
market_cap_cents: mulDiv(st.total_qty_micro, v.price_cents, MICRO),
status: st.status, controller_user_id: st.controller_user_id,
controller_name: st.controller_user_id? userName(st.controller_user_id): '',
merged_into: st.merged_into || ''};
}
const pctBp = (qty, total) => total > 0? Math.min(10000, mulDiv(qty, 10000, total)): 0;
function tierOf(bp, qtyMicro) {
if (qtyMicro > 0 && bp < 50) return { tier: 'retail', label: '散户' };
if (bp >= 50 && bp < 200) return { tier: 'minor', label: '小股东' };
if (bp >= 200 && bp < 500) return { tier: 'notable', label: '重要个人股东' };
if (bp >= cfgN('squeeze_bp')) return { tier: 'squeeze', label: '强行买断/私有化资格股东'};
if (bp >= cfgN('absolute_bp')) return { tier: 'absolute', label: '绝对控股股东'};
if (bp >= cfgN('control_bp')) return { tier: 'control', label: '相对控制/大股东'};
if (bp >= cfgN('important_bp')) return { tier: 'important', label: '重要股东'};
if (bp >= cfgN('major_holder_bp')) return { tier: 'major', label: '大股东'};
if (bp >= cfgN('proposal_min_bp')) return { tier: 'proposal', label: '提案股东'};
if (bp > 0) return { tier: 'minor', label: '普通股东'};
return { tier: 'none', label: '未持股'};
}
function rightsOf(bp) {
const r = [];
if (bp > 0) r.push('分红权', '股东大会投票权（按持股加权）', '查阅股东名册');
if (bp >= cfgN('proposal_min_bp')) r.push('股东大会提案权');
if (bp >= cfgN('major_holder_bp')) r.push('大股东披露身份', '董事提名建议权（模拟）');
if (bp >= cfgN('important_bp')) r.push('提议召开临时股东大会');
if (bp >= cfgN('control_bp')) r.push('相对控制权', '发起要约收购/重组主导权');
if (bp >= cfgN('absolute_bp')) r.push('绝对控制权（普通决议可单独通过）');
if (bp >= cfgN('squeeze_bp')) r.push('强行买断剩余股份/私有化资格');
return r;
}
const holdingRow = (uid, market, code) =>
db.prepare('SELECT * FROM fx_company_holdings WHERE user_id=? AND market=? AND code=?').get(uid, market, code);
function lockedQty(uid, market, code) {
const q = (sql) => db.prepare(sql).get(uid, market, code).s;
return q(`SELECT COALESCE(SUM(qty_micro),0) s FROM eq_pledges
WHERE user_id=? AND market=? AND code=? AND status='active'`)
+ q(`SELECT COALESCE(SUM(qty_micro),0) s FROM eq_auctions
WHERE seller_id=? AND market=? AND code=? AND status='open'`)
+ q(`SELECT COALESCE(SUM(qty_micro),0) s FROM eq_transfers
WHERE seller_id=? AND market=? AND code=? AND status='open'`)
+ db.prepare(`SELECT COALESCE(SUM(a.qty_micro),0) s FROM eq_tender_accepts a
JOIN eq_tenders t ON t.id=a.tender_id
WHERE a.user_id=? AND t.market=? AND t.code=? AND a.status='tendered' AND t.status='open'`)
.get(uid, market, code).s;
}
function availableQty(uid, market, code) {
const h = holdingRow(uid, market, code);
return Math.max(0, (h? h.qty_micro: 0) - lockedQty(uid, market, code));
}
function addShares(uid, market, code, qtyMicro, costAddCents) {
const old = holdingRow(uid, market, code);
const newQty = (old? old.qty_micro: 0) + qtyMicro;
const newCost = (old? old.cost_cents: 0) + costAddCents;
if (!Number.isSafeInteger(newQty) ||!Number.isSafeInteger(newCost)) throw err('持仓超出可结算范围（防溢出）');
db.prepare(`INSERT INTO fx_company_holdings(user_id,market,code,qty_micro,avg_price_cents,cost_cents,updated_at)
VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,market,code) DO UPDATE SET
qty_micro=excluded.qty_micro,avg_price_cents=excluded.avg_price_cents,
cost_cents=excluded.cost_cents,updated_at=excluded.updated_at`)
.run(uid, market, code, newQty, newQty > 0? mulDiv(newCost, MICRO, newQty): 0, newCost, now());
}
function removeShares(uid, market, code, qtyMicro) {
const h = holdingRow(uid, market, code);
if (!h || h.qty_micro < qtyMicro) throw err('持股不足');
const costOut = qtyMicro === h.qty_micro? h.cost_cents: mulDiv(h.cost_cents, qtyMicro, h.qty_micro);
const newQty = h.qty_micro - qtyMicro, newCost = h.cost_cents - costOut;
db.prepare(`UPDATE fx_company_holdings SET qty_micro=?,cost_cents=?,avg_price_cents=?,updated_at=?
WHERE user_id=? AND market=? AND code=?`)
.run(newQty, newCost, newQty > 0? mulDiv(newCost, MICRO, newQty): 0, now(), uid, market, code);
return costOut;
}
function holdingEquityView(uid, h) {
const c = fx.findCompany(h.market, h.code);
const v = c? fx.companyView(c): null;
const eq = c? equityInfo(c): null;
const bp = eq? pctBp(h.qty_micro, eq.total_qty_micro): 0;
const locked = lockedQty(uid, h.market, h.code);
const value = v? mulDiv(h.qty_micro, v.price_cents, MICRO): 0;
return { market: h.market, code: h.code, name: c? c.name: '', board: c? c.board: '',
industry: c? c.industry: '', badge: v? v.badge: { text: h.code.slice(0, 2), color: '#888888'},
qty_micro: h.qty_micro, qty: h.qty_micro / MICRO, locked_qty_micro: locked,
available_qty_micro: Math.max(0, h.qty_micro - locked),
avg_price_cents: h.avg_price_cents, cost_cents: h.cost_cents,
price_cents: v? v.price_cents: 0, change_bp: v? v.change_bp: 0,
value_cents: value, pnl_cents: value - h.cost_cents,
total_qty_micro: eq? eq.total_qty_micro: 0, pct_bp: bp, pct: eq && eq.total_qty_micro ? h.qty_micro / eq.total_qty_micro * 100 : 0,
...tierOf(bp, h.qty_micro), rights: rightsOf(bp),
company_status: eq? eq.status: '', halted: v? v.halted: false, listed: v? v.listed: false};
}
const myHoldings = uid => db.prepare(
'SELECT * FROM fx_company_holdings WHERE user_id=? AND qty_micro>0 ORDER BY market,code')
.all(uid).map(h => holdingEquityView(uid, h));
function holdersOf(market, code, limit) {
const c = fx.findCompany(market, code);
const eq = c? equityInfo(c): null;
const rows = db.prepare(`SELECT user_id,qty_micro,cost_cents FROM fx_company_holdings
WHERE market=? AND code=? AND qty_micro>0 ORDER BY qty_micro DESC LIMIT?`)
.all(market, code, limit || 50);
return rows.map((r, i) => {
const bp = eq? pctBp(r.qty_micro, eq.total_qty_micro): 0;
return { rank: i + 1, user_id: r.user_id, username: userName(r.user_id),
qty_micro: r.qty_micro, qty: r.qty_micro / MICRO, pct_bp: bp, pct: bp / 100,
...tierOf(bp, r.qty_micro)};
});
}
function checkCompanyTradable(c, opts) {
const eq = equityInfo(c);
if (eq.status === 'privatized') throw err('该公司已私有化退市（虚拟），股权不可再交易');
if (eq.status === 'merged') throw err('该公司已合并注销（虚拟）' + (eq.merged_into? '，并入 ' + eq.merged_into: ''));
if (opts && opts.checkHalt) {
const v = fx.companyView(c);
if (!v.listed) throw err('该公司已下架，不可交易');
if (v.halted) throw err('该公司停牌中，暂不可交易');
}
return eq;
}
function parseQty(body, maxQty) {
if (body.all) {
if (!maxQty || maxQty <= 0) throw err('无可用股份');
return maxQty;
}
let q = Math.floor(Number(body.qty_micro));
if (!(q > 0) && Number(body.qty) > 0) q = Math.round(Number(body.qty) * MICRO);
if (!Number.isSafeInteger(q) || q <= 0) throw err('股份数量不合法（qty_micro 须为正整数，1股=1000000）');
return q;
}
function parsePrice(body, key) {
let p = Math.floor(Number(body[key || 'price_cents']));
if (!(p > 0) && Number(body.price_yuan) > 0) p = Math.round(Number(body.price_yuan) * 100);
if (!Number.isSafeInteger(p) || p <= 0) throw err('价格不合法（price_cents 须为正整数分/股）');
return p;
}
const grossOf = (qtyMicro, priceCents) => mulDiv(qtyMicro, priceCents, MICRO);

/* ---------- 模拟证券税费：分红/资本利得/印花/亏损抵税/完税凭证 ---------- */
function issueCert(uid, kind, market, code, gross, taxable, lossOffset, rateBp, tax, ref) {
const info = db.prepare(`INSERT INTO eq_tax_certs(cert_no,user_id,kind,market,code,gross_cents,
taxable_cents,loss_offset_cents,rate_bp,tax_cents,ref,year,created_at)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
.run('EQ-TMP-' + crypto.randomBytes(8).toString('hex'), uid, kind, market || '', code || '',
gross, taxable, lossOffset, rateBp, tax, String(ref || '').slice(0, 64),
new Date().getFullYear(), now());
const id = Number(info.lastInsertRowid);
const d = new Date();
const certNo = 'EQ' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') +
String(d.getDate()).padStart(2, '0') + '-' + String(id).padStart(8, '0');
db.prepare('UPDATE eq_tax_certs SET cert_no=? WHERE id=?').run(certNo, id);
if (tax > 0) { try { taxMod.recordTax(uid, 'equity_' + kind, certNo, gross, tax, rateBp);} catch {}}
return db.prepare('SELECT * FROM eq_tax_certs WHERE id=?').get(id);
}
function consumeLosses(uid, gain) {
if (!cfgN('loss_offset_enabled') || gain <= 0) return 0;
let remain = gain, used = 0;
const rows = db.prepare(`SELECT * FROM eq_loss_pool WHERE user_id=? AND remaining_cents>0
AND expires_at>? ORDER BY id`).all(uid, now());
for (const r of rows) {
if (remain <= 0) break;
const take = Math.min(remain, r.remaining_cents);
db.prepare('UPDATE eq_loss_pool SET remaining_cents=remaining_cents-? WHERE id=?').run(take, r.id);
remain -= take; used += take;
}
return used;
}
function addLoss(uid, lossCents, ref) {
if (!cfgN('loss_offset_enabled') || lossCents <= 0) return null;
const years = cfgN('loss_carry_years');
const info = db.prepare(`INSERT INTO eq_loss_pool(user_id,amount_cents,remaining_cents,
origin_year,expires_at,ref,created_at) VALUES(?,?,?,?,?,?,?)`)
.run(uid, lossCents, lossCents, new Date().getFullYear(),
now() + Math.max(0, years) * 365 * DAY, String(ref || '').slice(0, 64), now());
return Number(info.lastInsertRowid);
}
/* 卖方结算计税（不入账，调用方按 net 入账/抵债）：返回税前/税额/税后全口径 */
function taxSettleSeller(uid, o) {
const gross = Math.max(0, Math.floor(o.proceeds_cents || 0));
const costOut = Math.max(0, Math.floor(o.cost_out_cents || 0));
const gain = gross - costOut;
const certs = [];
let cgTax = 0, stampTax = 0, lossOffset = 0, taxable = 0, lossAdded = 0;
if (cfgN('tax_enabled')) {
if (gain > 0) {
lossOffset = consumeLosses(uid, gain);
taxable = gain - lossOffset;
cgTax = mulDiv(taxable, cfgN('capital_gains_tax_bp'), 10000);
certs.push(issueCert(uid, 'capital_gains', o.market, o.code, gross, taxable,
lossOffset, cfgN('capital_gains_tax_bp'), cgTax, o.ref));
} else if (gain < 0) {
lossAdded = -gain;
addLoss(uid, lossAdded, o.ref);
certs.push(issueCert(uid, 'capital_loss', o.market, o.code, gross, 0, 0, 0, 0, o.ref));
}
if (!o.stamp_exempt && gross > 0 && cfgN('stamp_duty_bp') > 0) {
stampTax = mulDiv(gross, cfgN('stamp_duty_bp'), 10000);
certs.push(issueCert(uid, 'stamp_duty', o.market, o.code, gross, gross, 0,
cfgN('stamp_duty_bp'), stampTax, o.ref));
}
} else if (gain < 0) { lossAdded = -gain; addLoss(uid, lossAdded, o.ref);}
const totalTax = cgTax + stampTax;
return { gross_cents: gross, cost_out_cents: costOut, gain_cents: gain,
loss_offset_cents: lossOffset, taxable_cents: taxable, loss_added_cents: lossAdded,
capital_gains_tax_cents: cgTax, stamp_duty_cents: stampTax,
tax_cents: totalTax, net_cents: gross - totalTax, certs};
}
function taxDividend(uid, market, code, gross, ref) {
let tax = 0; const certs = [];
if (cfgN('tax_enabled') && gross > 0) {
tax = mulDiv(gross, cfgN('dividend_tax_bp'), 10000);
certs.push(issueCert(uid, 'dividend', market, code, gross, gross, 0,
cfgN('dividend_tax_bp'), tax, ref));
}
return { gross_cents: gross, tax_cents: tax, net_cents: gross - tax,
rate_bp: cfgN('dividend_tax_bp'), certs};
}
function taxSummary(uid) {
const year = new Date().getFullYear();
const certs = db.prepare('SELECT * FROM eq_tax_certs WHERE user_id=? ORDER BY id DESC LIMIT 100').all(uid);
const byKind = {};
let totalTax = 0, yearTax = 0;
for (const r of db.prepare('SELECT kind,year,SUM(tax_cents) s,COUNT(*) c FROM eq_tax_certs WHERE user_id=? GROUP BY kind,year').all(uid)) {
byKind[r.kind] = (byKind[r.kind] || 0) + r.s;
totalTax += r.s;
if (r.year === year) yearTax += r.s;
}
const losses = db.prepare(`SELECT * FROM eq_loss_pool WHERE user_id=? AND remaining_cents>0
ORDER BY id DESC LIMIT 50`).all(uid).map(r => ({...r, expired: r.expires_at <= now()}));
return { year, total_tax_cents: totalTax, year_tax_cents: yearTax, by_kind: byKind,
rates: { dividend_tax_bp: cfgN('dividend_tax_bp'),
capital_gains_tax_bp: cfgN('capital_gains_tax_bp'), stamp_duty_bp: cfgN('stamp_duty_bp'),
tax_enabled:!!cfgN('tax_enabled'), loss_offset_enabled:!!cfgN('loss_offset_enabled'),
loss_carry_years: cfgN('loss_carry_years')},
loss_pool_cents: losses.filter(r =>!r.expired).reduce((s, r) => s + r.remaining_cents, 0),
losses, certs, virtual: true, notice: NOTICE};
}

/* ---------- 要约收购 ---------- */
function tenderView(t, uid) {
  if (!t) return null;
  const c = fx.findCompany(t.market, t.code);
  const accepts = db.prepare(`SELECT * FROM eq_tender_accepts WHERE tender_id=? ORDER BY id`).all(t.id)
    .map(a => ({ ...a, username: userName(a.user_id), qty: a.qty_micro / MICRO }));
  return { ...t, name: c ? c.name : '', badge: c ? fx.companyView(c).badge : null,
    acquirer_name: userName(t.acquirer_id), target_qty: t.target_qty_micro / MICRO,
    tendered_qty: t.tendered_qty_micro / MICRO, result: J(t.result, {}),
    accepts, my_accepts: uid ? accepts.filter(a => a.user_id === uid) : [],
    virtual: true, notice: NOTICE };
}
function tenderCreate(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'tender_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('tender_enabled', '要约收购');
  const c = mustCompany(body);
  const eq = checkCompanyTradable(c, { checkHalt: true });
  const price = parsePrice(body);
  const marketPrice = fx.companyView(c).price_cents;
  const minPrice = Math.ceil(marketPrice * (10000 + cfgN('tender_min_premium_bp')) / 10000);
  if (price < minPrice) throw err('要约价低于最低溢价要求 ¥' + (minPrice / 100).toFixed(2) + '/股');
  let targetQty;
  if (Number(body.target_bp) > 0) targetQty = mulDiv(eq.total_qty_micro, clampInt(body.target_bp, 1, 10000, 0), 10000);
  else targetQty = parseQty(body);
  if (targetQty <= 0) throw err('要约收购数量不合法');
  const escrow = grossOf(targetQty, price);
  if (escrow <= 0) throw err('要约金额太小');
  checkMaxSingle(escrow);
  const includeFloat = body.include_float === undefined ? 1 : (body.include_float ? 1 : 0);
  const minAcceptBp = clampInt(body.min_accept_bp, 0, 10000, 0);
  const minutes = clampInt(body.duration_min, 1, 60 * 24 * 30, 60 * 24);
  const signName = requireSign(body);
  rateCheck(uid);
  verifyPay(uid, escrow, req);
  let out;
  withTxn(() => {
    debitOrThrow(uid, escrow, 'eq_tender_escrow', c.market + ':' + c.code,
      '要约收购保证金托管 ' + c.name + '（虚拟）');
    const info = db.prepare(`INSERT INTO eq_tenders(acquirer_id,market,code,price_cents,
      target_qty_micro,escrow_cents,include_float,min_accept_bp,status,created_at,ends_at)
      VALUES(?,?,?,?,?,?,?,?,'open',?,?)`)
      .run(uid, c.market, c.code, price, targetQty, escrow, includeFloat, minAcceptBp,
        now(), now() + minutes * 60000);
    const id = Number(info.lastInsertRowid);
    const agrId = createAgreement({ kind: 'tender_offer', ref_id: id, market: c.market, code: c.code,
      party_a: uid, party_b: 0, title: '要约收购协议 ' + c.name,
      qty_micro: targetQty, price_cents: price, amount_cents: escrow, sign_a_name: signName,
      extra: '收购方托管全额要约款；预受股东按要约价结算并扣模拟证券税费，未成交部分托管款退回。' });
    db.prepare('UPDATE eq_tenders SET agreement_id=? WHERE id=?').run(agrId, id);
    ledger(uid, 'tender_escrow', c.market, c.code, targetQty, -escrow, 'tender:' + id, '要约收购托管（虚拟）');
    audit('user:' + uid, 'tender_create', 'tender', id,
      { market: c.market, code: c.code, price_cents: price, target_qty_micro: targetQty, escrow_cents: escrow });
    out = { tender: tenderView(db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(id), uid),
      agreement: agreementView(db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(agrId)),
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'tender_create', idem, out, body);
  });
  return out;
}
function tenderAccept(uid, body) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'tender_accept', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('tender_enabled', '要约收购');
  advance();
  const t = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(Number(body.tender_id || body.id));
  if (!t) throw err('要约收购不存在', 404);
  if (t.status !== 'open') throw err('该要约已结束，不可预受');
  if (t.acquirer_id === uid) throw err('收购方不能预受自己的要约');
  const avail = availableQty(uid, t.market, t.code);
  let qty = parseQty(body, avail);
  if (qty > avail) throw err('可用股份不足（持仓减锁定后 ' + (avail / MICRO) + ' 股）');
  const remaining = t.target_qty_micro - t.tendered_qty_micro;
  if (remaining <= 0) throw err('要约数量已预受满');
  qty = Math.min(qty, remaining);
  const signName = requireSign(body);
  rateCheck(uid);
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(t.id);
    if (cur.status !== 'open') throw err('该要约已结束');
    const qty2 = Math.min(qty, cur.target_qty_micro - cur.tendered_qty_micro);
    if (qty2 <= 0) throw err('要约数量已预受满');
    if (availableQty(uid, t.market, t.code) < qty2) throw err('可用股份不足');
    const info = db.prepare(`INSERT INTO eq_tender_accepts(tender_id,user_id,qty_micro,status,created_at)
      VALUES(?,?,?,'tendered',?)`).run(t.id, uid, qty2, now());
    const aid = Number(info.lastInsertRowid);
    const agrId = createAgreement({ kind: 'tender_accept', ref_id: t.id, market: t.market, code: t.code,
      party_a: t.acquirer_id, party_b: uid, title: '预受要约协议',
      qty_micro: qty2, price_cents: t.price_cents, amount_cents: grossOf(qty2, t.price_cents),
      sign_b_name: signName, extra: '预受股份在要约结算前锁定；结算按要约价支付并扣模拟证券税费。' });
    db.prepare('UPDATE eq_tender_accepts SET agreement_id=? WHERE id=?').run(agrId, aid);
    db.prepare('UPDATE eq_tenders SET tendered_qty_micro=tendered_qty_micro+? WHERE id=?').run(qty2, t.id);
    audit('user:' + uid, 'tender_accept', 'tender', t.id, { qty_micro: qty2 });
    out = { tender: tenderView(db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(t.id), uid),
      accepted_qty_micro: qty2, agreement_id: agrId };
    idemPut(uid, 'tender_accept', idem, out, body);
  });
  return out;
}
function settleTender(t, actor, forceCancel) {
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(t.id);
    if (!cur || cur.status !== 'open') { out = { tender: tenderView(cur), skipped: true }; return; }
    const c = fx.findCompany(cur.market, cur.code);
    const accepts = db.prepare(`SELECT * FROM eq_tender_accepts WHERE tender_id=? AND status='tendered' ORDER BY id`).all(cur.id);
    const tenderedQty = accepts.reduce((s, a) => s + a.qty_micro, 0);
    let floatQty = 0;
    if (!forceCancel && cur.include_float) {
      const eq = equityInfo(c);
      floatQty = Math.min(eq.float_qty_micro, Math.max(0, cur.target_qty_micro - tenderedQty));
    }
    const acquiredQty = forceCancel ? 0 : tenderedQty + floatQty;
    const minQty = mulDiv(cur.target_qty_micro, cur.min_accept_bp, 10000);
    const success = !forceCancel && acquiredQty >= minQty && acquiredQty > 0;
    let paidGross = 0;
    if (success) {
      for (const a of accepts) {
        const gross = grossOf(a.qty_micro, cur.price_cents);
        const costOut = removeShares(a.user_id, cur.market, cur.code, a.qty_micro);
        const tax = taxSettleSeller(a.user_id, { proceeds_cents: gross, cost_out_cents: costOut,
          market: cur.market, code: cur.code, ref: 'tender:' + cur.id });
        if (tax.net_cents > 0) wallet.credit(a.user_id, tax.net_cents, 'eq_tender_pay',
          cur.acquirer_id, cur.market + ':' + cur.code, '要约收购结算（虚拟，税后）');
        db.prepare(`UPDATE eq_tender_accepts SET status='settled',gross_cents=?,tax_cents=?,net_cents=? WHERE id=?`)
          .run(gross, tax.tax_cents, tax.net_cents, a.id);
        ledger(a.user_id, 'tender_sell', cur.market, cur.code, -a.qty_micro, tax.net_cents,
          'tender:' + cur.id, '预受要约结算（税前¥' + (gross / 100).toFixed(2) + ' 税¥' + (tax.tax_cents / 100).toFixed(2) + '）');
        paidGross += gross;
      }
      if (acquiredQty > 0)
        addShares(cur.acquirer_id, cur.market, cur.code, acquiredQty, grossOf(acquiredQty, cur.price_cents));
      paidGross += grossOf(floatQty, cur.price_cents);
      ledger(cur.acquirer_id, 'tender_buy', cur.market, cur.code, acquiredQty, -paidGross,
        'tender:' + cur.id, '要约收购成交（含流通股 ' + (floatQty / MICRO) + ' 股，虚拟）');
    } else {
      db.prepare(`UPDATE eq_tender_accepts SET status='returned' WHERE tender_id=? AND status='tendered'`).run(cur.id);
    }
    const refund = cur.escrow_cents - paidGross;
    if (refund > 0) wallet.credit(cur.acquirer_id, refund, 'eq_refund', 0,
      cur.market + ':' + cur.code, '要约收购托管退回（虚拟）');
    const status = forceCancel ? 'cancelled' : (success ? 'settled' : 'failed');
    const result = { acquired_qty_micro: success ? acquiredQty : 0, float_qty_micro: success ? floatQty : 0,
      tendered_qty_micro: tenderedQty, paid_gross_cents: paidGross, refund_cents: refund,
      min_accept_bp: cur.min_accept_bp };
    db.prepare(`UPDATE eq_tenders SET status=?,result=?,settled_at=? WHERE id=?`)
      .run(status, JSON.stringify(result), now(), cur.id);
    audit(actor || 'system', 'tender_' + status, 'tender', cur.id, result);
    out = { tender: tenderView(db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(cur.id)), result };
  });
  return out;
}

/* ---------- 强行买断 / 私有化 ---------- */
function privatize(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'privatize', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('privatize_enabled', '强行买断/私有化');
  const c = mustCompany(body);
  const eq = checkCompanyTradable(c);
  const mine = holdingRow(uid, c.market, c.code);
  const myQty = mine ? mine.qty_micro : 0;
  const bp = pctBp(myQty, eq.total_qty_micro);
  let viaMeeting = false;
  if (bp < cfgN('squeeze_bp') && bp >= cfgN('control_bp')) {
    const m = db.prepare(`SELECT id FROM eq_meetings WHERE market=? AND code=?
      AND proposal_type='privatize_intent' AND status='passed' AND proposer_id=?
      AND closed_at>? ORDER BY id DESC LIMIT 1`).get(c.market, c.code, uid, now() - 30 * DAY);
    viaMeeting = !!m;
  }
  if (bp < cfgN('squeeze_bp') && !viaMeeting)
    throw err('持股 ' + (bp / 100).toFixed(2) + '% 未达强行买断门槛 ' +
      (cfgN('squeeze_bp') / 100) + '%（或先经股东大会通过私有化议案且持股达控制线）');
  const price = parsePrice(body);
  const marketPrice = fx.companyView(c).price_cents;
  const minPrice = Math.ceil(marketPrice * (10000 + cfgN('privatize_min_premium_bp')) / 10000);
  if (price < minPrice) throw err('买断价低于最低溢价要求 ¥' + (minPrice / 100).toFixed(2) + '/股');
  const others = db.prepare(`SELECT * FROM fx_company_holdings WHERE market=? AND code=?
    AND qty_micro>0 AND user_id<>?`).all(c.market, c.code, uid);
  const otherQty = others.reduce((s, h) => s + h.qty_micro, 0);
  const payableQty = otherQty + eq.float_qty_micro;
  const totalCost = grossOf(payableQty, price);
  if (totalCost <= 0) throw err('无剩余股份可买断');
  checkMaxSingle(totalCost);
  const signName = requireSign(body);
  rateCheck(uid);
  verifyPay(uid, totalCost, req);
  let out;
  withTxn(() => {
    /* 锁定中的他人股份一并买断：在途单据失效（拍卖/转让取消、预受退回、质押强平式结清见下） */
    debitOrThrow(uid, totalCost, 'eq_privatize', c.market + ':' + c.code,
      '强行买断/私有化 ' + c.name + '（虚拟）');
    const agrId = createAgreement({ kind: 'privatize', ref_id: 0, market: c.market, code: c.code,
      party_a: uid, party_b: 0, title: '强行买断/私有化协议 ' + c.name,
      qty_micro: payableQty, price_cents: price, amount_cents: totalCost, sign_a_name: signName,
      extra: '买断其余全部股份（含公众流通股）后公司私有化退市；被买断股东按买断价结算并扣模拟证券税费。' });
    const payouts = [];
    for (const h of others) {
      const gross = grossOf(h.qty_micro, price);
      const costOut = removeShares(h.user_id, c.market, c.code, h.qty_micro);
      const tax = taxSettleSeller(h.user_id, { proceeds_cents: gross, cost_out_cents: costOut,
        market: c.market, code: c.code, ref: 'privatize:' + agrId });
      if (tax.net_cents > 0) wallet.credit(h.user_id, tax.net_cents, 'eq_privatize_pay',
        uid, c.market + ':' + c.code, '私有化买断结算（虚拟，税后）');
      ledger(h.user_id, 'privatize_sell', c.market, c.code, -h.qty_micro, tax.net_cents,
        'agreement:' + agrId, '被强行买断（税前¥' + (gross / 100).toFixed(2) + ' 税¥' + (tax.tax_cents / 100).toFixed(2) + '）');
      payouts.push({ user_id: h.user_id, username: userName(h.user_id), qty_micro: h.qty_micro,
        gross_cents: gross, tax_cents: tax.tax_cents, net_cents: tax.net_cents });
    }
    addShares(uid, c.market, c.code, payableQty, totalCost);
    /* 在途单据清理：拍卖/转让取消退保证金，预受退回托管，质押以买断款先偿债 */
    cancelCompanyOrders(c, 'privatize', uid);
    db.prepare(`UPDATE eq_company_state SET status='privatized',controller_user_id=?,updated_by=?,updated_at=?
      WHERE market=? AND code=?`).run(uid, 'user:' + uid, now(), c.market, c.code);
    db.prepare(`INSERT INTO fx_company_override(market,code,price_cents,halted,listed,updated_by,updated_at)
      VALUES(?,?,0,1,0,?,?) ON CONFLICT(market,code) DO UPDATE SET halted=1,listed=0,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .run(c.market, c.code, 'equity-privatize', now());
    ledger(uid, 'privatize_buy', c.market, c.code, payableQty, -totalCost,
      'agreement:' + agrId, '强行买断/私有化完成（虚拟）');
    audit('user:' + uid, 'privatize', 'company', agrId,
      { market: c.market, code: c.code, price_cents: price, payable_qty_micro: payableQty, total_cost_cents: totalCost });
    out = { company: fx.companyView(c), equity: equityInfo(c), payouts,
      payable_qty_micro: payableQty, float_qty_micro: eq.float_qty_micro,
      total_cost_cents: totalCost, price_cents: price, via_meeting: viaMeeting,
      agreement: agreementView(db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(agrId)),
      holding: holdingEquityView(uid, holdingRow(uid, c.market, c.code)),
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'privatize', idem, out, body);
  });
  return out;
}
/* 公司级在途单据清理（私有化/合并时）：退款退锁，不动已结算 */
function cancelCompanyOrders(c, reason, actorUid) {
  const auctions = db.prepare(`SELECT * FROM eq_auctions WHERE market=? AND code=? AND status='open'`).all(c.market, c.code);
  for (const a of auctions) {
    refundAuctionDeposits(a, reason);
    db.prepare(`UPDATE eq_auctions SET status='cancelled',settled_at=? WHERE id=?`).run(now(), a.id);
  }
  db.prepare(`UPDATE eq_transfers SET status='cancelled',settled_at=? WHERE market=? AND code=? AND status='open'`)
    .run(now(), c.market, c.code);
  const tenders = db.prepare(`SELECT * FROM eq_tenders WHERE market=? AND code=? AND status='open'`).all(c.market, c.code);
  for (const t of tenders) {
    if (t.escrow_cents > 0) wallet.credit(t.acquirer_id, t.escrow_cents, 'eq_refund', 0,
      c.market + ':' + c.code, '要约因' + reason + '取消托管退回（虚拟）');
    db.prepare(`UPDATE eq_tender_accepts SET status='returned' WHERE tender_id=? AND status='tendered'`).run(t.id);
    db.prepare(`UPDATE eq_tenders SET status='cancelled',settled_at=? WHERE id=?`).run(now(), t.id);
  }
  const pledges = db.prepare(`SELECT * FROM eq_pledges WHERE market=? AND code=? AND status='active'`).all(c.market, c.code);
  for (const p of pledges) {
    /* 持仓已被买断/合并处理时质押债务仍在：标记 defaulted 待偿（不凭空销债） */
    db.prepare(`UPDATE eq_pledges SET status='defaulted',shortfall_cents=?,closed_at=? WHERE id=?`)
      .run(pledgeDebt(p), now(), p.id);
  }
  audit(actorUid ? 'user:' + actorUid : 'system', 'cancel_company_orders', 'company', 0,
    { market: c.market, code: c.code, reason, auctions: auctions.length, tenders: tenders.length, pledges: pledges.length });
}

/* ---------- 股东大会（提案/投票）+ 重组执行 ---------- */
const PROPOSAL_TYPES = ['generic', 'dividend', 'split', 'reverse_split', 'merger',
  'buyback', 'issuance', 'privatize_intent'];
const SPECIAL_TYPES = new Set(['split', 'reverse_split', 'merger', 'buyback', 'issuance', 'privatize_intent']);
function meetingView(m, uid) {
  if (!m) return null;
  const c = fx.findCompany(m.market, m.code);
  const voters = db.prepare('SELECT * FROM eq_meeting_voters WHERE meeting_id=? ORDER BY qty_micro DESC').all(m.id)
    .map(v => ({ ...v, username: userName(v.user_id), qty: v.qty_micro / MICRO }));
  const cast = m.for_qty_micro + m.against_qty_micro + m.abstain_qty_micro;
  return { ...m, name: c ? c.name : '', proposer_name: m.proposer_id ? userName(m.proposer_id) : '后台/公司',
    params: J(m.params, {}), result: J(m.result, {}), voters,
    my_vote: uid ? (voters.find(v => v.user_id === uid) || null) : null,
    cast_qty_micro: cast,
    quorum_bp: m.snapshot_qty_micro > 0 ? mulDiv(cast, 10000, m.snapshot_qty_micro) : 10000,
    virtual: true, notice: NOTICE };
}
function meetingCreate(uid, body, req, isAdmin) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'meeting_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('meeting_enabled', '股东大会');
  const c = mustCompany(body);
  const eq = checkCompanyTradable(c);
  const type = PROPOSAL_TYPES.includes(body.proposal_type) ? body.proposal_type : 'generic';
  if (SPECIAL_TYPES.has(type) || type === 'dividend') checkEnabled('restructure_enabled', '重组/分红提案');
  const title = String(body.title || '').trim().slice(0, 120);
  if (!title) throw err('提案标题必填');
  let myBp = 10000;
  if (!isAdmin) {
    const mine = holdingRow(uid, c.market, c.code);
    myBp = pctBp(mine ? mine.qty_micro : 0, eq.total_qty_micro);
    if (myBp < cfgN('proposal_min_bp'))
      throw err('持股 ' + (myBp / 100).toFixed(2) + '% 未达提案门槛 ' + (cfgN('proposal_min_bp') / 100) + '%');
  }
  const holders = db.prepare(`SELECT user_id,qty_micro FROM fx_company_holdings
    WHERE market=? AND code=? AND qty_micro>0`).all(c.market, c.code);
  const snapshotQty = holders.reduce((s, h) => s + h.qty_micro, 0);
  const params = { description: String(body.description || '').slice(0, 500) };
  let escrow = 0;
  const refPrice = fx.companyView(c).price_cents;
  params.ref_price_cents = refPrice;
  if (type === 'dividend') {
    const perShare = Math.floor(Number(body.dividend_per_share_cents));
    if (!Number.isSafeInteger(perShare) || perShare <= 0) throw err('每股分红不合法（dividend_per_share_cents 正整数分）');
    params.dividend_per_share_cents = perShare;
    escrow = isAdmin ? 0 : ceilDiv(perShare * snapshotQty, MICRO);
    if (!isAdmin && escrow <= 0) throw err('无登记股东可分红');
  } else if (type === 'split' || type === 'reverse_split') {
    const num = clampInt(body.ratio_num, 1, 1000, 0), den = clampInt(body.ratio_den, 1, 1000, 0);
    if (!num || !den || num === den) throw err('拆分/合并比例不合法（ratio_num/ratio_den）');
    if (type === 'split' && num < den) throw err('拆股须 ratio_num>ratio_den');
    if (type === 'reverse_split' && num > den) throw err('并股须 ratio_num<ratio_den');
    params.ratio_num = num; params.ratio_den = den;
  } else if (type === 'merger') {
    const tc = fx.findCompany(body.target_market, body.target_code);
    if (!tc) throw err('合并目标公司不存在', 404);
    if (tc.market === c.market && tc.code === c.code) throw err('不能与自身合并');
    checkCompanyTradable(tc);
    const num = clampInt(body.ratio_num, 1, 1000, 0), den = clampInt(body.ratio_den, 1, 1000, 0);
    if (!num || !den) throw err('换股比例不合法（ratio_num/ratio_den）');
    // 换股比例须接近双方股价比（±25%），防低价股换入高价股大量股份铸币
    const srcPrice = fx.companyView(c).price_cents, tgtPrice = fx.companyView(tc).price_cents;
    if (srcPrice > 0 && tgtPrice > 0) {
      const fair = srcPrice / tgtPrice, given = num / den;
      if (given < fair * 0.8 || given > fair * 1.25)
        throw err('换股比例偏离双方股价比过大（公允约 ' + fair.toFixed(4) + '，允许 ±25%）');
    }
    params.target_market = tc.market; params.target_code = tc.code;
    params.target_name = tc.name; params.ratio_num = num; params.ratio_den = den;
  } else if (type === 'buyback' || type === 'issuance') {
    const amount = Math.floor(Number(body.amount_cents));
    if (!Number.isSafeInteger(amount) || amount <= 0) throw err('回购/增发金额不合法（amount_cents 正整数分）');
    params.amount_cents = amount;
    escrow = isAdmin ? 0 : amount;
    if (type === 'buyback' && grossOf(eq.float_qty_micro, refPrice) < amount && !isAdmin)
      throw err('回购金额超过公众流通股市值');
  }
  if (escrow > 0) checkMaxSingle(escrow);
  const minutes = clampInt(body.vote_minutes, 1, 60 * 24 * 30, 60 * 24);
  const signName = isAdmin ? '' : requireSign(body);
  if (!isAdmin) rateCheck(uid);
  if (escrow > 0) verifyPay(uid, escrow, req);
  let out;
  withTxn(() => {
    if (escrow > 0) debitOrThrow(uid, escrow, 'eq_meeting_escrow', c.market + ':' + c.code,
      '股东大会提案托管 ' + title + '（虚拟）');
    const info = db.prepare(`INSERT INTO eq_meetings(proposer_id,market,code,title,proposal_type,
      params,escrow_cents,snapshot_qty_micro,status,created_at,vote_ends_at)
      VALUES(?,?,?,?,?,?,?,?,'voting',?,?)`)
      .run(isAdmin ? 0 : uid, c.market, c.code, title, type, JSON.stringify(params),
        escrow, snapshotQty, now(), now() + minutes * 60000);
    const id = Number(info.lastInsertRowid);
    const ins = db.prepare('INSERT INTO eq_meeting_voters(meeting_id,user_id,qty_micro) VALUES(?,?,?)');
    holders.forEach(h => ins.run(id, h.user_id, h.qty_micro));
    let agrId = 0;
    if (!isAdmin) {
      agrId = createAgreement({ kind: 'meeting_proposal', ref_id: id, market: c.market, code: c.code,
        party_a: uid, party_b: 0, title: '股东大会提案协议：' + title,
        qty_micro: snapshotQty, price_cents: refPrice, amount_cents: escrow, sign_a_name: signName,
        extra: '提案类型 ' + type + '；投票权按股权登记日（提案时）持股快照加权，决议执行结果盈亏自负。' });
      db.prepare('UPDATE eq_meetings SET agreement_id=? WHERE id=?').run(agrId, id);
    }
    audit(isAdmin ? 'admin' : 'user:' + uid, 'meeting_create', 'meeting', id,
      { market: c.market, code: c.code, type, escrow_cents: escrow, snapshot_qty_micro: snapshotQty });
    out = { meeting: meetingView(db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(id), uid),
      agreement_id: agrId, wallet_cents: isAdmin ? undefined : wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'meeting_create', idem, out, body);
  });
  return out;
}
function meetingVote(uid, body) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'meeting_vote', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('meeting_enabled', '股东大会');
  advance();
  const m = db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(Number(body.meeting_id || body.id));
  if (!m) throw err('股东大会不存在', 404);
  if (m.status !== 'voting') throw err('该股东大会已结束投票');
  const choice = ['for', 'against', 'abstain'].includes(body.choice) ? body.choice : '';
  if (!choice) throw err('choice 须为 for/against/abstain');
  const voter = db.prepare('SELECT * FROM eq_meeting_voters WHERE meeting_id=? AND user_id=?').get(m.id, uid);
  if (!voter || voter.qty_micro <= 0) throw err('你不在股权登记日股东名册内，无投票权', 403);
  rateCheck(uid);
  let out;
  withTxn(() => {
    db.prepare('UPDATE eq_meeting_voters SET choice=?,voted_at=? WHERE meeting_id=? AND user_id=?')
      .run(choice, now(), m.id, uid);
    const sums = { for: 0, against: 0, abstain: 0 };
    db.prepare(`SELECT choice,COALESCE(SUM(qty_micro),0) s FROM eq_meeting_voters
      WHERE meeting_id=? AND choice<>'' GROUP BY choice`).all(m.id)
      .forEach(r => { sums[r.choice] = r.s; });
    db.prepare(`UPDATE eq_meetings SET for_qty_micro=?,against_qty_micro=?,abstain_qty_micro=? WHERE id=?`)
      .run(sums.for, sums.against, sums.abstain, m.id);
    audit('user:' + uid, 'meeting_vote', 'meeting', m.id, { choice, qty_micro: voter.qty_micro });
    out = { meeting: meetingView(db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(m.id), uid) };
    idemPut(uid, 'meeting_vote', idem, out, body);
  });
  return out;
}
function companyHasLocks(market, code) {
  const n = db.prepare(`SELECT
    (SELECT COUNT(*) FROM eq_pledges WHERE market=? AND code=? AND status='active') +
    (SELECT COUNT(*) FROM eq_auctions WHERE market=? AND code=? AND status='open') +
    (SELECT COUNT(*) FROM eq_transfers WHERE market=? AND code=? AND status='open') +
    (SELECT COUNT(*) FROM eq_tenders WHERE market=? AND code=? AND status='open') AS n`)
    .get(market, code, market, code, market, code, market, code).n;
  return n;
}
function executeMeeting(m, actor) {
  /* 在 settleMeeting 事务内调用：决议通过后的执行（分红/重组），返回 result 增量 */
  const c = fx.findCompany(m.market, m.code);
  const params = J(m.params, {});
  const type = m.proposal_type;
  if (type === 'generic' || type === 'privatize_intent')
    return { executed: type === 'privatize_intent' ? '私有化意向通过，提案人30天内可按控制线行使买断' : '普通决议记录' };
  if (type === 'dividend') {
    const perShare = params.dividend_per_share_cents;
    const voters = db.prepare('SELECT * FROM eq_meeting_voters WHERE meeting_id=? AND qty_micro>0').all(m.id);
    let paidGross = 0; const payouts = [];
    for (const v of voters) {
      const gross = grossOf(v.qty_micro, perShare);
      if (gross <= 0) continue;
      const tax = taxDividend(v.user_id, m.market, m.code, gross, 'meeting:' + m.id);
      if (tax.net_cents > 0) wallet.credit(v.user_id, tax.net_cents, 'eq_dividend', m.proposer_id,
        m.market + ':' + m.code, '股东分红（虚拟，税后）');
      ledger(v.user_id, 'dividend', m.market, m.code, v.qty_micro, tax.net_cents,
        'meeting:' + m.id, '分红 税前¥' + (gross / 100).toFixed(2) + ' 分红税¥' + (tax.tax_cents / 100).toFixed(2));
      paidGross += gross;
      payouts.push({ user_id: v.user_id, gross_cents: gross, tax_cents: tax.tax_cents, net_cents: tax.net_cents });
    }
    const refund = m.escrow_cents - paidGross;
    if (refund > 0 && m.proposer_id) wallet.credit(m.proposer_id, refund, 'eq_refund', 0,
      m.market + ':' + m.code, '分红托管余款退回（虚拟）');
    return { executed: 'dividend', paid_gross_cents: paidGross, refund_cents: Math.max(0, refund), payouts };
  }
  if (type === 'split' || type === 'reverse_split' || type === 'merger') {
    if (companyHasLocks(m.market, m.code) > 0)
      throw err('公司存在在途质押/拍卖/转让/要约，重组暂不可执行（先了结在途单据）');
  }
  if (type === 'split' || type === 'reverse_split') {
    const { ratio_num: num, ratio_den: den } = params;
    const rows = db.prepare(`SELECT * FROM fx_company_holdings WHERE market=? AND code=? AND qty_micro>0`).all(m.market, m.code);
    for (const h of rows) {
      const newQty = mulDiv(h.qty_micro, num, den);
      db.prepare(`UPDATE fx_company_holdings SET qty_micro=?,avg_price_cents=?,updated_at=?
        WHERE user_id=? AND market=? AND code=?`)
        .run(newQty, newQty > 0 ? mulDiv(h.cost_cents, MICRO, newQty) : 0, now(), h.user_id, m.market, m.code);
      ledger(h.user_id, type, m.market, m.code, newQty - h.qty_micro, 0, 'meeting:' + m.id,
        (type === 'split' ? '拆股' : '并股') + ' ' + num + ':' + den + '（虚拟）');
    }
    const st = companyState(c);
    db.prepare('UPDATE eq_company_state SET total_qty_micro=?,updated_at=? WHERE market=? AND code=?')
      .run(mulDiv(st.total_qty_micro, num, den), now(), m.market, m.code);
    // 股价同步反向调整（拆股除比例/并股乘比例），执行前后总市值不变，防拆股放大卖出铸币
    const ov = db.prepare('SELECT price_adj_num,price_adj_den FROM fx_company_override WHERE market=? AND code=?').get(m.market, m.code);
    const adjNum = (ov && ov.price_adj_num > 0 ? ov.price_adj_num : 1) * den;
    const adjDen = (ov && ov.price_adj_den > 0 ? ov.price_adj_den : 1) * num;
    const g = (() => { let a = adjNum, b = adjDen; while (b) { const t = a % b; a = b; b = t; } return a || 1; })();
    db.prepare(`INSERT INTO fx_company_override(market,code,price_cents,halted,listed,price_adj_num,price_adj_den,updated_by,updated_at)
      VALUES(?,?,0,0,1,?,?,?,?) ON CONFLICT(market,code) DO UPDATE SET price_adj_num=excluded.price_adj_num,
      price_adj_den=excluded.price_adj_den,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .run(m.market, m.code, adjNum / g, adjDen / g, 'equity-split', now());
    return { executed: type, ratio_num: num, ratio_den: den, holders: rows.length };
  }
  if (type === 'merger') {
    const tc = fx.findCompany(params.target_market, params.target_code);
    if (!tc) throw err('合并目标公司不存在');
    checkCompanyTradable(tc);
    const { ratio_num: num, ratio_den: den } = params;
    const rows = db.prepare(`SELECT * FROM fx_company_holdings WHERE market=? AND code=? AND qty_micro>0`).all(m.market, m.code);
    for (const h of rows) {
      const newQty = mulDiv(h.qty_micro, num, den);
      removeShares(h.user_id, m.market, m.code, h.qty_micro);
      if (newQty > 0) addShares(h.user_id, tc.market, tc.code, newQty, h.cost_cents);
      ledger(h.user_id, 'merger', m.market, m.code, -h.qty_micro, 0, 'meeting:' + m.id,
        '合并换股并入 ' + tc.market + ':' + tc.code + ' ' + num + ':' + den + '（虚拟）');
    }
    db.prepare(`UPDATE eq_company_state SET status='merged',merged_into=?,updated_at=?
      WHERE market=? AND code=?`).run(tc.market + ':' + tc.code, now(), m.market, m.code);
    db.prepare(`INSERT INTO fx_company_override(market,code,price_cents,halted,listed,updated_by,updated_at)
      VALUES(?,?,0,1,0,?,?) ON CONFLICT(market,code) DO UPDATE SET halted=1,listed=0,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .run(m.market, m.code, 'equity-merger', now());
    return { executed: 'merger', target: tc.market + ':' + tc.code, holders: rows.length };
  }
  if (type === 'buyback') {
    const amount = params.amount_cents;
    const qty = mulDiv(amount, MICRO, params.ref_price_cents);
    const eq = equityInfo(c);
    const cancelQty = Math.min(qty, eq.float_qty_micro);
    db.prepare('UPDATE eq_company_state SET total_qty_micro=?,updated_at=? WHERE market=? AND code=?')
      .run(eq.total_qty_micro - cancelQty, now(), m.market, m.code);
    ledger(m.proposer_id, 'buyback', m.market, m.code, -cancelQty, -amount, 'meeting:' + m.id,
      '回购注销流通股（虚拟）');
    return { executed: 'buyback', cancelled_qty_micro: cancelQty, amount_cents: amount };
  }
  if (type === 'issuance') {
    const amount = params.amount_cents;
    const qty = mulDiv(amount, MICRO, params.ref_price_cents);
    if (qty <= 0) throw err('增发数量为 0');
    const eq = equityInfo(c);
    db.prepare('UPDATE eq_company_state SET total_qty_micro=?,updated_at=? WHERE market=? AND code=?')
      .run(eq.total_qty_micro + qty, now(), m.market, m.code);
    if (m.proposer_id) {
      addShares(m.proposer_id, m.market, m.code, qty, amount);
      ledger(m.proposer_id, 'issuance', m.market, m.code, qty, -amount, 'meeting:' + m.id, '定向增发认购（虚拟）');
    }
    return { executed: 'issuance', issued_qty_micro: qty, amount_cents: amount };
  }
  return { executed: 'none' };
}
function settleMeeting(m, actor) {
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(m.id);
    if (!cur || cur.status !== 'voting') { out = { meeting: meetingView(cur), skipped: true }; return; }
    const cast = cur.for_qty_micro + cur.against_qty_micro + cur.abstain_qty_micro;
    const quorumBp = cur.snapshot_qty_micro > 0 ? mulDiv(cast, 10000, cur.snapshot_qty_micro) : 10000;
    const decisive = cur.for_qty_micro + cur.against_qty_micro;
    const needBp = SPECIAL_TYPES.has(cur.proposal_type) ? cfgN('special_bp') : 5001;
    const quorumOk = quorumBp >= cfgN('meeting_quorum_bp');
    const passed = quorumOk && decisive > 0 &&
      mulDiv(cur.for_qty_micro, 10000, decisive) >= needBp;
    let result = { quorum_bp: quorumBp, quorum_ok: quorumOk, need_bp: needBp,
      for_qty_micro: cur.for_qty_micro, against_qty_micro: cur.against_qty_micro,
      abstain_qty_micro: cur.abstain_qty_micro };
    let status = passed ? 'passed' : 'rejected';
    if (passed) {
      try { result = { ...result, ...withTxn(() => executeMeeting(cur, actor)) }; } // v1.18.9 执行失败整体回滚不部分生效
      catch (e) {
        status = 'execute_failed';
        result.execute_error = e.message;
        if (cur.escrow_cents > 0 && cur.proposer_id)
          wallet.credit(cur.proposer_id, cur.escrow_cents, 'eq_refund', 0,
            cur.market + ':' + cur.code, '决议执行失败托管退回（虚拟）');
      }
    } else if (cur.escrow_cents > 0 && cur.proposer_id) {
      wallet.credit(cur.proposer_id, cur.escrow_cents, 'eq_refund', 0,
        cur.market + ':' + cur.code, '提案未通过托管退回（虚拟）');
      result.refund_cents = cur.escrow_cents;
    }
    db.prepare(`UPDATE eq_meetings SET status=?,result=?,closed_at=? WHERE id=?`)
      .run(status, JSON.stringify(result), now(), cur.id);
    audit(actor || 'system', 'meeting_' + status, 'meeting', cur.id, result);
    out = { meeting: meetingView(db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(cur.id)), result };
  });
  return out;
}

/* ---------- 股权质押 ---------- */
function pledgeDebt(p, at) {
  const elapsedDays = Math.max(0, ((at || now()) - p.created_at) / DAY);
  const interest = Math.floor(p.loan_cents * p.rate_bp / 10000 * elapsedDays / 365);
  return p.loan_cents + interest;
}
function pledgeView(p) {
  if (!p) return null;
  const c = fx.findCompany(p.market, p.code);
  const price = c ? fx.companyView(c).price_cents : 0;
  const value = grossOf(p.qty_micro, price);
  const debt = p.status === 'active' ? pledgeDebt(p) : (p.repaid_cents || p.shortfall_cents || 0);
  return { ...p, name: c ? c.name : '', qty: p.qty_micro / MICRO,
    current_price_cents: price, current_value_cents: value, debt_cents: debt,
    coverage_bp: debt > 0 ? mulDiv(value, 10000, debt) : 0,
    maintenance_bp: cfgN('pledge_maintenance_bp'),
    margin_call: p.status === 'active' && debt > 0 &&
      mulDiv(value, 10000, debt) < cfgN('pledge_maintenance_bp') + 2000,
    virtual: true, notice: NOTICE };
}
function pledgeCreate(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'pledge_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('pledge_enabled', '股权质押');
  const c = mustCompany(body);
  checkCompanyTradable(c);
  const avail = availableQty(uid, c.market, c.code);
  const qty = parseQty(body, avail);
  if (qty > avail) throw err('可用股份不足（锁定后 ' + (avail / MICRO) + ' 股）');
  const price = fx.companyView(c).price_cents;
  const value = grossOf(qty, price);
  const loan = mulDiv(value, cfgN('pledge_ltv_bp'), 10000);
  if (loan <= 0) throw err('质押市值太小，融资金额为 0');
  checkMaxSingle(loan);
  const days = clampInt(body.days, 1, cfgN('pledge_max_days'), 30);
  const signName = requireSign(body);
  rateCheck(uid);
  verifyPay(uid, loan, req);
  let out;
  withTxn(() => {
    if (availableQty(uid, c.market, c.code) < qty) throw err('可用股份不足');
    const info = db.prepare(`INSERT INTO eq_pledges(user_id,market,code,qty_micro,price_cents,
      value_cents,loan_cents,rate_bp,days,status,created_at,due_at)
      VALUES(?,?,?,?,?,?,?,?,?,'active',?,?)`)
      .run(uid, c.market, c.code, qty, price, value, loan, cfgN('pledge_rate_bp'), days,
        now(), now() + days * DAY);
    const id = Number(info.lastInsertRowid);
    const agrId = createAgreement({ kind: 'pledge', ref_id: id, market: c.market, code: c.code,
      party_a: uid, party_b: 0, title: '股权质押协议 ' + c.name,
      qty_micro: qty, price_cents: price, amount_cents: loan, sign_a_name: signName,
      extra: '质押率 ' + (cfgN('pledge_ltv_bp') / 100) + '%，年化 ' + (cfgN('pledge_rate_bp') / 100) +
        '%，期限 ' + days + ' 天；市值跌破维持担保比例或逾期将强制平仓处置质押股份。' });
    db.prepare('UPDATE eq_pledges SET agreement_id=? WHERE id=?').run(agrId, id);
    wallet.credit(uid, loan, 'eq_pledge_loan', 0, c.market + ':' + c.code, '股权质押融资（虚拟）');
    ledger(uid, 'pledge_loan', c.market, c.code, qty, loan, 'pledge:' + id, '质押融资到账（虚拟）');
    audit('user:' + uid, 'pledge_create', 'pledge', id,
      { market: c.market, code: c.code, qty_micro: qty, loan_cents: loan, days });
    out = { pledge: pledgeView(db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(id)),
      agreement_id: agrId, wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'pledge_create', idem, out, body);
  });
  return out;
}
function pledgeRepay(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'pledge_repay', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('pledge_enabled', '股权质押');
  const p = db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(Number(body.pledge_id || body.id));
  if (!p) throw err('质押不存在', 404);
  if (p.user_id !== uid) throw err('只能偿还自己的质押', 403);
  if (p.status !== 'active' && p.status !== 'defaulted') throw err('该质押已结清');
  const debt = p.status === 'defaulted' ? p.shortfall_cents : pledgeDebt(p);
  if (debt <= 0) throw err('无待偿金额');
  rateCheck(uid);
  verifyPay(uid, debt, req);
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(p.id);
    if (cur.status !== 'active' && cur.status !== 'defaulted') throw err('该质押已结清');
    debitOrThrow(uid, debt, 'eq_pledge_repay', cur.market + ':' + cur.code, '股权质押还款（虚拟）');
    db.prepare(`UPDATE eq_pledges SET status='repaid',repaid_cents=?,shortfall_cents=0,closed_at=? WHERE id=?`)
      .run(debt, now(), cur.id);
    ledger(uid, 'pledge_repay', cur.market, cur.code, cur.qty_micro, -debt,
      'pledge:' + cur.id, '质押还款解押（虚拟）');
    audit('user:' + uid, 'pledge_repay', 'pledge', cur.id, { debt_cents: debt });
    out = { pledge: pledgeView(db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(cur.id)),
      repaid_cents: debt, wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'pledge_repay', idem, out, body);
  });
  return out;
}
function liquidatePledge(p, actor, reason) {
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(p.id);
    if (!cur || cur.status !== 'active') { out = { pledge: pledgeView(cur), skipped: true }; return; }
    const c = fx.findCompany(cur.market, cur.code);
    const price = c ? fx.companyView(c).price_cents : 0;
    const proceeds = grossOf(cur.qty_micro, price);
    const debt = pledgeDebt(cur);
    const costOut = removeShares(cur.user_id, cur.market, cur.code, cur.qty_micro);
    const tax = taxSettleSeller(cur.user_id, { proceeds_cents: proceeds, cost_out_cents: costOut,
      market: cur.market, code: cur.code, ref: 'pledge_liq:' + cur.id });
    let surplus = 0, shortfall = 0;
    if (tax.net_cents >= debt) {
      surplus = tax.net_cents - debt;
      if (surplus > 0) wallet.credit(cur.user_id, surplus, 'eq_pledge_surplus', 0,
        cur.market + ':' + cur.code, '质押强平剩余返还（虚拟）');
    } else {
      shortfall = debt - tax.net_cents;
      /* 预授权追偿：余额够则直接扣，不够记 defaulted 待偿 */
      if (wallet.debit(cur.user_id, shortfall, 'eq_pledge_shortfall', 0,
        cur.market + ':' + cur.code, '质押强平差额追偿（虚拟）')) shortfall = 0;
    }
    const status = shortfall > 0 ? 'defaulted' : 'liquidated';
    db.prepare(`UPDATE eq_pledges SET status=?,repaid_cents=?,shortfall_cents=?,closed_at=? WHERE id=?`)
      .run(status, Math.min(debt, tax.net_cents), shortfall, now(), cur.id);
    ledger(cur.user_id, 'pledge_liquidate', cur.market, cur.code, -cur.qty_micro,
      surplus - (shortfall > 0 ? 0 : Math.max(0, debt - tax.net_cents)),
      'pledge:' + cur.id, '质押强制平仓（' + reason + '，成交¥' + (proceeds / 100).toFixed(2) +
        ' 税¥' + (tax.tax_cents / 100).toFixed(2) + ' 债务¥' + (debt / 100).toFixed(2) + '）');
    audit(actor || 'system', 'pledge_liquidate', 'pledge', cur.id,
      { reason, proceeds_cents: proceeds, debt_cents: debt, tax_cents: tax.tax_cents, surplus, shortfall });
    out = { pledge: pledgeView(db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(cur.id)),
      proceeds_cents: proceeds, debt_cents: debt, tax, surplus_cents: surplus, shortfall_cents: shortfall };
  });
  return out;
}

/* ---------- 协议转让 ---------- */
function transferView(t, uid) {
  if (!t) return null;
  const c = fx.findCompany(t.market, t.code);
  return { ...t, name: c ? c.name : '', badge: c ? fx.companyView(c).badge : null,
    seller_name: userName(t.seller_id), buyer_name: t.buyer_id ? userName(t.buyer_id) : '公开受让',
    qty: t.qty_micro / MICRO, gross_cents: t.gross_cents || grossOf(t.qty_micro, t.price_cents),
    virtual: true, notice: NOTICE };
}
function transferCreate(uid, body) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'transfer_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('transfer_enabled', '协议转让');
  const c = mustCompany(body);
  checkCompanyTradable(c);
  const avail = availableQty(uid, c.market, c.code);
  const qty = parseQty(body, avail);
  if (qty > avail) throw err('可用股份不足（锁定后 ' + (avail / MICRO) + ' 股）');
  const price = parsePrice(body);
  let buyerId = Math.floor(Number(body.buyer_id)) || 0;
  if (!buyerId && body.buyer_account) {
    const u = db.prepare('SELECT id FROM users WHERE account=? OR username=?')
      .get(String(body.buyer_account), String(body.buyer_account));
    if (!u) throw err('受让方账号不存在', 404);
    buyerId = u.id;
  }
  if (buyerId === uid) throw err('不能转让给自己');
  const minutes = clampInt(body.expires_min, 1, 60 * 24 * 30, 60 * 24);
  const signName = requireSign(body);
  rateCheck(uid);
  let out;
  withTxn(() => {
    if (availableQty(uid, c.market, c.code) < qty) throw err('可用股份不足');
    const info = db.prepare(`INSERT INTO eq_transfers(seller_id,buyer_id,market,code,qty_micro,
      price_cents,status,created_at,expires_at) VALUES(?,?,?,?,?,?,'open',?,?)`)
      .run(uid, buyerId, c.market, c.code, qty, price, now(), now() + minutes * 60000);
    const id = Number(info.lastInsertRowid);
    const agrId = createAgreement({ kind: 'protocol_transfer', ref_id: id, market: c.market, code: c.code,
      party_a: uid, party_b: buyerId, title: '股份协议转让 ' + c.name,
      qty_micro: qty, price_cents: price, amount_cents: grossOf(qty, price), sign_a_name: signName,
      extra: '转让方已电子签署；受让方电子签署并验支付密码付款后过户，转让方按模拟证券税费扣税后到账。' });
    db.prepare('UPDATE eq_transfers SET agreement_id=? WHERE id=?').run(agrId, id);
    audit('user:' + uid, 'transfer_create', 'transfer', id,
      { market: c.market, code: c.code, qty_micro: qty, price_cents: price, buyer_id: buyerId });
    out = { transfer: transferView(db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(id), uid),
      agreement_id: agrId };
    idemPut(uid, 'transfer_create', idem, out, body);
  });
  return out;
}
function transferAccept(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'transfer_accept', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('transfer_enabled', '协议转让');
  advance();
  const t = db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(Number(body.transfer_id || body.id));
  if (!t) throw err('协议转让不存在', 404);
  if (t.status !== 'open') throw err('该协议转让已结束');
  if (t.seller_id === uid) throw err('不能受让自己的股份');
  if (t.buyer_id && t.buyer_id !== uid) throw err('该协议转让指定了其他受让方', 403);
  const gross = grossOf(t.qty_micro, t.price_cents);
  checkMaxSingle(gross);
  const signName = requireSign(body);
  rateCheck(uid);
  verifyPay(uid, gross, req);
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(t.id);
    if (cur.status !== 'open') throw err('该协议转让已结束');
    debitOrThrow(uid, gross, 'eq_transfer_pay', cur.market + ':' + cur.code, '协议受让股份（虚拟）');
    const costOut = removeShares(cur.seller_id, cur.market, cur.code, cur.qty_micro);
    const tax = taxSettleSeller(cur.seller_id, { proceeds_cents: gross, cost_out_cents: costOut,
      market: cur.market, code: cur.code, ref: 'transfer:' + cur.id });
    addShares(uid, cur.market, cur.code, cur.qty_micro, gross);
    if (tax.net_cents > 0) wallet.credit(cur.seller_id, tax.net_cents, 'eq_transfer_income',
      uid, cur.market + ':' + cur.code, '协议转让收入（虚拟，税后）');
    if (cur.agreement_id) {
      const agr = db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(cur.agreement_id);
      if (agr && !agr.party_b) db.prepare('UPDATE eq_agreements SET party_b=? WHERE id=?').run(uid, agr.id);
      signAgreementRow(cur.agreement_id, uid, signName);
    }
    db.prepare(`UPDATE eq_transfers SET status='done',buyer_id=?,gross_cents=?,tax_cents=?,net_cents=?,settled_at=? WHERE id=?`)
      .run(uid, gross, tax.tax_cents, tax.net_cents, now(), cur.id);
    ledger(uid, 'transfer_buy', cur.market, cur.code, cur.qty_micro, -gross, 'transfer:' + cur.id, '协议受让（虚拟）');
    ledger(cur.seller_id, 'transfer_sell', cur.market, cur.code, -cur.qty_micro, tax.net_cents,
      'transfer:' + cur.id, '协议转让 税前¥' + (gross / 100).toFixed(2) + ' 税¥' + (tax.tax_cents / 100).toFixed(2));
    audit('user:' + uid, 'transfer_accept', 'transfer', cur.id, { gross_cents: gross, tax_cents: tax.tax_cents });
    out = { transfer: transferView(db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(cur.id), uid),
      gross_cents: gross, tax, agreement: agreementView(db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(cur.agreement_id)),
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'transfer_accept', idem, out, body);
  });
  return out;
}

/* ---------- 股权拍卖市场 ---------- */
function auctionView(a, uid) {
  if (!a) return null;
  const c = fx.findCompany(a.market, a.code);
  const bids = db.prepare('SELECT * FROM eq_auction_bids WHERE auction_id=? ORDER BY id DESC LIMIT 50').all(a.id)
    .map(b => ({ ...b, username: userName(b.user_id) }));
  const myBid = uid ? bids.find(b => b.user_id === uid && b.deposit_status === 'held') : null;
  return { ...a, name: c ? c.name : '', badge: c ? fx.companyView(c).badge : null,
    seller_name: userName(a.seller_id), leader_name: a.leader_id ? userName(a.leader_id) : '',
    qty: a.qty_micro / MICRO, bids, my_deposit_cents: myBid ? myBid.deposit_cents : 0,
    next_min_price_cents: a.leader_id ? a.current_price_cents + a.increment_cents : a.start_price_cents,
    seconds_left: Math.max(0, Math.floor((a.ends_at - now()) / 1000)),
    virtual: true, notice: NOTICE };
}
function refundAuctionDeposits(a, reason) {
  const held = db.prepare(`SELECT * FROM eq_auction_bids WHERE auction_id=? AND deposit_status='held'`).all(a.id);
  for (const b of held) {
    if (b.deposit_cents > 0) wallet.credit(b.user_id, b.deposit_cents, 'eq_refund', 0,
      a.market + ':' + a.code, '拍卖保证金退回（' + reason + '，虚拟）');
    db.prepare(`UPDATE eq_auction_bids SET deposit_status='refunded' WHERE id=?`).run(b.id);
    ledger(b.user_id, 'auction_deposit_refund', a.market, a.code, 0, b.deposit_cents,
      'auction:' + a.id, '保证金退回（' + reason + '）');
  }
  return held.length;
}
function auctionCreate(uid, body) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'auction_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('auction_enabled', '股权拍卖');
  const c = mustCompany(body);
  checkCompanyTradable(c, { checkHalt: true });
  const avail = availableQty(uid, c.market, c.code);
  const qty = parseQty(body, avail);
  if (qty > avail) throw err('可用股份不足（锁定后 ' + (avail / MICRO) + ' 股）');
  const startPrice = parsePrice(body, 'start_price_cents');
  const increment = body.increment_cents != null
    ? clampInt(body.increment_cents, 1, 100000000, 1)
    : Math.max(1, Math.ceil(startPrice * 0.01));
  let buyNow = 0;
  if (body.buy_now_price_cents != null && Number(body.buy_now_price_cents) > 0) {
    buyNow = parsePrice(body, 'buy_now_price_cents');
    if (buyNow <= startPrice) throw err('一口价须高于起拍价');
  }
  const minutes = clampInt(body.duration_min, 1, 60 * 24 * 30, 60);
  const signName = requireSign(body);
  rateCheck(uid);
  let out;
  withTxn(() => {
    if (availableQty(uid, c.market, c.code) < qty) throw err('可用股份不足');
    const info = db.prepare(`INSERT INTO eq_auctions(seller_id,market,code,qty_micro,
      start_price_cents,increment_cents,buy_now_price_cents,deposit_bp,status,created_at,ends_at)
      VALUES(?,?,?,?,?,?,?,?, 'open',?,?)`)
      .run(uid, c.market, c.code, qty, startPrice, increment, buyNow,
        cfgN('auction_deposit_bp'), now(), now() + minutes * 60000);
    const id = Number(info.lastInsertRowid);
    const agrId = createAgreement({ kind: 'auction_list', ref_id: id, market: c.market, code: c.code,
      party_a: uid, party_b: 0, title: '股权拍卖委托协议 ' + c.name,
      qty_micro: qty, price_cents: startPrice, amount_cents: grossOf(qty, startPrice),
      sign_a_name: signName,
      extra: '增价拍卖' + (buyNow ? '，一口价 ¥' + (buyNow / 100).toFixed(2) + '/股' : '') +
        '；竞买保证金 ' + (cfgN('auction_deposit_bp') / 100) + '%，临近结束出价自动延时防狙击；成交扣模拟证券税费。' });
    db.prepare('UPDATE eq_auctions SET agreement_id=? WHERE id=?').run(agrId, id);
    audit('user:' + uid, 'auction_create', 'auction', id,
      { market: c.market, code: c.code, qty_micro: qty, start_price_cents: startPrice, buy_now_price_cents: buyNow });
    out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(id), uid),
      agreement_id: agrId };
    idemPut(uid, 'auction_create', idem, out, body);
  });
  return out;
}
function auctionBid(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'auction_bid', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('auction_enabled', '股权拍卖');
  advance();
  const a = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(Number(body.auction_id || body.id));
  if (!a) throw err('拍卖不存在', 404);
  if (a.status !== 'open') throw err('该拍卖已结束');
  if (a.seller_id === uid) throw err('卖家不能竞拍自己的股份');
  const bidPrice = parsePrice(body, 'bid_price_cents');
  const minBid = a.leader_id ? a.current_price_cents + a.increment_cents : a.start_price_cents;
  if (bidPrice < minBid) throw err('出价低于最低加价 ¥' + (minBid / 100).toFixed(2) + '/股');
  if (a.buy_now_price_cents && bidPrice >= a.buy_now_price_cents)
    throw err('出价已达一口价，请使用一口价直接成交');
  const total = grossOf(a.qty_micro, bidPrice);
  checkMaxSingle(total);
  const depositNeed = a.deposit_bp > 0 ? Math.max(1, ceilDiv(total * a.deposit_bp, 10000)) : 0;
  const myHeld = db.prepare(`SELECT COALESCE(SUM(deposit_cents),0) s FROM eq_auction_bids
    WHERE auction_id=? AND user_id=? AND deposit_status='held'`).get(a.id, uid).s;
  const topUp = Math.max(0, depositNeed - myHeld);
  const signName = requireSign(body);
  rateCheck(uid);
  if (topUp > 0) verifyPay(uid, topUp, req);
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(a.id);
    if (cur.status !== 'open') throw err('该拍卖已结束');
    const min2 = cur.leader_id ? cur.current_price_cents + cur.increment_cents : cur.start_price_cents;
    if (bidPrice < min2) throw err('出价已被超越，最低 ¥' + (min2 / 100).toFixed(2) + '/股');
    if (topUp > 0) debitOrThrow(uid, topUp, 'eq_auction_deposit', cur.market + ':' + cur.code,
      '拍卖保证金（虚拟）');
    /* 被超越者保证金即时退回（本人加价时保留已缴部分） */
    const held = db.prepare(`SELECT * FROM eq_auction_bids WHERE auction_id=? AND deposit_status='held'`).all(cur.id);
    for (const b of held) {
      if (b.user_id === uid) continue;
      if (b.deposit_cents > 0) wallet.credit(b.user_id, b.deposit_cents, 'eq_refund', 0,
        cur.market + ':' + cur.code, '拍卖被超越保证金退回（虚拟）');
      db.prepare(`UPDATE eq_auction_bids SET deposit_status='refunded' WHERE id=?`).run(b.id);
    }
    const agrId = createAgreement({ kind: 'auction_bid', ref_id: cur.id, market: cur.market, code: cur.code,
      party_a: cur.seller_id, party_b: uid, title: '股权竞买协议',
      qty_micro: cur.qty_micro, price_cents: bidPrice, amount_cents: total, sign_b_name: signName,
      extra: '竞买人确认：成交后保证金抵扣价款，余款预授权自动扣款；余款扣款失败保证金没收给卖家。' });
    const info = db.prepare(`INSERT INTO eq_auction_bids(auction_id,user_id,price_cents,
      deposit_cents,deposit_status,agreement_id,created_at) VALUES(?,?,?,?, 'held',?,?)`)
      .run(cur.id, uid, bidPrice, myHeld + topUp, agrId, now());
    db.prepare(`UPDATE eq_auction_bids SET deposit_status='superseded'
      WHERE auction_id=? AND user_id=? AND deposit_status='held' AND id<>?`).run(cur.id, uid, Number(info.lastInsertRowid));
    /* 延时防狙击：临近结束出价自动延长 */
    let endsAt = cur.ends_at, extensions = cur.extensions, extended = false;
    const windowMs = cfgN('auction_extend_window_sec') * 1000;
    if (windowMs > 0 && endsAt - now() <= windowMs && extensions < cfgN('auction_max_extensions')) {
      endsAt += cfgN('auction_extend_sec') * 1000;
      extensions += 1; extended = true;
    }
    db.prepare(`UPDATE eq_auctions SET current_price_cents=?,leader_id=?,ends_at=?,extensions=? WHERE id=?`)
      .run(bidPrice, uid, endsAt, extensions, cur.id);
    ledger(uid, 'auction_deposit', cur.market, cur.code, 0, -topUp, 'auction:' + cur.id,
      '竞拍保证金 出价¥' + (bidPrice / 100).toFixed(2) + '/股');
    audit('user:' + uid, 'auction_bid', 'auction', cur.id,
      { bid_price_cents: bidPrice, deposit_cents: myHeld + topUp, extended, ends_at: endsAt });
    out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(cur.id), uid),
      deposit_cents: myHeld + topUp, extended, agreement_id: agrId,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'auction_bid', idem, out, body);
  });
  return out;
}
function settleAuctionSale(a, buyerId, priceCents, gross, depositApplied, actor, via) {
  /* 事务内：卖方计税到账、过户、保证金状态、拍卖终态 */
  const costOut = removeShares(a.seller_id, a.market, a.code, a.qty_micro);
  const tax = taxSettleSeller(a.seller_id, { proceeds_cents: gross, cost_out_cents: costOut,
    market: a.market, code: a.code, ref: 'auction:' + a.id });
  addShares(buyerId, a.market, a.code, a.qty_micro, gross);
  if (tax.net_cents > 0) wallet.credit(a.seller_id, tax.net_cents, 'eq_auction_income',
    buyerId, a.market + ':' + a.code, '股权拍卖成交收入（虚拟，税后）');
  db.prepare(`UPDATE eq_auction_bids SET deposit_status='applied'
    WHERE auction_id=? AND user_id=? AND deposit_status='held'`).run(a.id, buyerId);
  refundAuctionDeposits(a, '拍卖结束');
  db.prepare(`UPDATE eq_auctions SET status='sold',current_price_cents=?,leader_id=?,
    gross_cents=?,tax_cents=?,net_cents=?,settled_at=? WHERE id=?`)
    .run(priceCents, buyerId, gross, tax.tax_cents, tax.net_cents, now(), a.id);
  ledger(buyerId, 'auction_buy', a.market, a.code, a.qty_micro, -gross, 'auction:' + a.id,
    '拍卖成交（' + via + '，保证金抵扣¥' + (depositApplied / 100).toFixed(2) + '）');
  ledger(a.seller_id, 'auction_sell', a.market, a.code, -a.qty_micro, tax.net_cents,
    'auction:' + a.id, '拍卖成交 税前¥' + (gross / 100).toFixed(2) + ' 税¥' + (tax.tax_cents / 100).toFixed(2));
  audit(actor || 'system', 'auction_sold', 'auction', a.id,
    { buyer_id: buyerId, price_cents: priceCents, gross_cents: gross, tax_cents: tax.tax_cents, via });
  return tax;
}
function auctionBuyNow(uid, body, req) {
  body = body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(uid, 'auction_buy_now', idem, body);
  if (hit) return { ...hit, idempotent: true };
  checkEnabled('auction_enabled', '股权拍卖');
  advance();
  const a = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(Number(body.auction_id || body.id));
  if (!a) throw err('拍卖不存在', 404);
  if (a.status !== 'open') throw err('该拍卖已结束');
  if (!a.buy_now_price_cents) throw err('该拍卖未设一口价');
  if (a.seller_id === uid) throw err('卖家不能买自己的股份');
  const gross = grossOf(a.qty_micro, a.buy_now_price_cents);
  checkMaxSingle(gross);
  const myHeld = db.prepare(`SELECT COALESCE(SUM(deposit_cents),0) s FROM eq_auction_bids
    WHERE auction_id=? AND user_id=? AND deposit_status='held'`).get(a.id, uid).s;
  const due = Math.max(0, gross - myHeld);
  const signName = requireSign(body);
  rateCheck(uid);
  if (due > 0) verifyPay(uid, due, req);
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(a.id);
    if (cur.status !== 'open') throw err('该拍卖已结束');
    if (due > 0) debitOrThrow(uid, due, 'eq_auction_pay', cur.market + ':' + cur.code,
      '股权拍卖一口价（虚拟）');
    const agrId = createAgreement({ kind: 'auction_buy_now', ref_id: cur.id, market: cur.market, code: cur.code,
      party_a: cur.seller_id, party_b: uid, title: '股权拍卖一口价成交协议',
      qty_micro: cur.qty_micro, price_cents: cur.buy_now_price_cents, amount_cents: gross,
      sign_b_name: signName, extra: '一口价即时成交，保证金（如有）抵扣价款，卖方扣模拟证券税费。' });
    const tax = settleAuctionSale(cur, uid, cur.buy_now_price_cents, gross, myHeld, 'user:' + uid, '一口价');
    out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(cur.id), uid),
      gross_cents: gross, due_cents: due, tax, agreement_id: agrId,
      wallet_cents: wallet.walletOf(uid).balance_cents };
    idemPut(uid, 'auction_buy_now', idem, out, body);
  });
  return out;
}
function settleAuction(a, actor) {
  let out;
  withTxn(() => {
    const cur = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(a.id);
    if (!cur || cur.status !== 'open') { out = { auction: auctionView(cur), skipped: true }; return; }
    if (!cur.leader_id) {
      db.prepare(`UPDATE eq_auctions SET status='expired',settled_at=? WHERE id=?`).run(now(), cur.id);
      audit(actor || 'system', 'auction_expired', 'auction', cur.id, {});
      out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(cur.id)) };
      return;
    }
    const gross = grossOf(cur.qty_micro, cur.current_price_cents);
    const deposit = db.prepare(`SELECT COALESCE(SUM(deposit_cents),0) s FROM eq_auction_bids
      WHERE auction_id=? AND user_id=? AND deposit_status='held'`).get(cur.id, cur.leader_id).s;
    const due = Math.max(0, gross - deposit);
    let paid = due === 0;
    if (due > 0) paid = wallet.debit(cur.leader_id, due, 'eq_auction_pay', 0,
      cur.market + ':' + cur.code, '股权拍卖成交余款（预授权，虚拟）');
    if (!paid) {
      /* 余款扣款失败：保证金没收给卖家（计税），股份解锁，拍卖流拍 */
      const tax = deposit > 0 ? taxSettleSeller(cur.seller_id,
        { proceeds_cents: deposit, cost_out_cents: 0, market: cur.market, code: cur.code,
          ref: 'auction_forfeit:' + cur.id, stamp_exempt: true }) : { net_cents: 0, tax_cents: 0 };
      if (tax.net_cents > 0) wallet.credit(cur.seller_id, tax.net_cents, 'eq_auction_forfeit',
        cur.leader_id, cur.market + ':' + cur.code, '拍卖保证金没收补偿（虚拟，税后）');
      db.prepare(`UPDATE eq_auction_bids SET deposit_status='forfeited'
        WHERE auction_id=? AND user_id=? AND deposit_status='held'`).run(cur.id, cur.leader_id);
      refundAuctionDeposits(cur, '拍卖流拍');
      db.prepare(`UPDATE eq_auctions SET status='failed',gross_cents=?,tax_cents=?,net_cents=?,settled_at=? WHERE id=?`)
        .run(deposit, tax.tax_cents, tax.net_cents, now(), cur.id);
      ledger(cur.leader_id, 'auction_default', cur.market, cur.code, 0, -deposit,
        'auction:' + cur.id, '成交余款扣款失败，保证金没收');
      audit(actor || 'system', 'auction_failed', 'auction', cur.id,
        { leader_id: cur.leader_id, gross_cents: gross, deposit_cents: deposit, due_cents: due });
      out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(cur.id)),
        defaulted: true, deposit_forfeited_cents: deposit };
      return;
    }
    const tax = settleAuctionSale(cur, cur.leader_id, cur.current_price_cents, gross, deposit,
      actor || 'system', '增价拍卖');
    out = { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(cur.id), cur.leader_id),
      gross_cents: gross, due_cents: due, tax };
  });
  return out;
}

/* ---------- 懒推进：到期要约/拍卖/大会/转让过期/质押强平 ---------- */
let advancing = false;
function advance(actor) {
  if (advancing) return { skipped: true };
  advancing = true;
  const out = { tenders: 0, auctions: 0, meetings: 0, transfers: 0, pledges_liquidated: 0 };
  try {
    const t = now();
    for (const row of db.prepare(`SELECT * FROM eq_tenders WHERE status='open' AND ends_at<=? ORDER BY id LIMIT 50`).all(t)) {
      try { settleTender(row, actor || 'system'); out.tenders++; }
      catch (e) { console.error('eq advance tender', row.id, e.message); }
    }
    for (const row of db.prepare(`SELECT * FROM eq_auctions WHERE status='open' AND ends_at<=? ORDER BY id LIMIT 50`).all(t)) {
      try { settleAuction(row, actor || 'system'); out.auctions++; }
      catch (e) { console.error('eq advance auction', row.id, e.message); }
    }
    for (const row of db.prepare(`SELECT * FROM eq_meetings WHERE status='voting' AND vote_ends_at<=? ORDER BY id LIMIT 50`).all(t)) {
      try { settleMeeting(row, actor || 'system'); out.meetings++; }
      catch (e) { console.error('eq advance meeting', row.id, e.message); }
    }
    const expired = db.prepare(`UPDATE eq_transfers SET status='expired',settled_at=?
      WHERE status='open' AND expires_at<=?`).run(t, t);
    out.transfers = expired.changes;
    /* 质押巡检分批扫完：旧版 ORDER BY id LIMIT 200，前 200 笔健康质押会
       永久饿死其后到期/破维持比例的质押。改到期优先 (due_at,id) 游标
       分批扫完全部 active；同公司价格本轮缓存，避免重复 companyView。 */
    {
      const priceCache = new Map();
      let cursorDue = -1, cursorId = 0;
      for (;;) {
        const batch = db.prepare(`SELECT *, COALESCE(due_at,0) AS _due FROM eq_pledges WHERE status='active'
          AND (COALESCE(due_at,0) > ? OR (COALESCE(due_at,0) = ? AND id > ?))
          ORDER BY COALESCE(due_at,0) ASC, id ASC LIMIT 200`).all(cursorDue, cursorDue, cursorId);
        if (!batch.length) break;
        for (const p of batch) {
          cursorDue = p._due; cursorId = p.id;
          try {
            const c = fx.findCompany(p.market, p.code);
            if (!c) continue;
            const key = p.market + '|' + p.code;
            if (!priceCache.has(key)) priceCache.set(key, fx.companyView(c).price_cents);
            const value = grossOf(p.qty_micro, priceCache.get(key));
            const debt = pledgeDebt(p);
            const overdue = p.due_at <= t;
            const breach = debt > 0 && mulDiv(value, 10000, debt) < cfgN('pledge_maintenance_bp');
            if (overdue || breach) {
              liquidatePledge(p, actor || 'system', overdue ? '质押到期未还' : '跌破维持担保比例');
              out.pledges_liquidated++;
            }
          } catch (e) { console.error('eq advance pledge', p.id, e.message); }
        }
        if (batch.length < 200) break;
      }
    }
  } finally { advancing = false; }
  return out;
}
function patrol(actor) { return advance(actor || 'patrol'); }

/* ---------- 状态聚合 / 视图 ---------- */
function companyEquityView(uid, c) {
  const v = fx.companyView(c);
  const eq = equityInfo(c);
  const mine = holdingRow(uid, c.market, c.code);
  const myView = mine && mine.qty_micro > 0 ? holdingEquityView(uid, mine) : null;
  return { ...v, equity: eq, total_shares: eq.total_shares,
    float_shares: eq.float_qty_micro / MICRO, market_cap_cents: eq.market_cap_cents,
    company_status: eq.status, controller_name: eq.controller_name,
    holding: myView, holders: holdersOf(c.market, c.code, 20),
    open_tenders: db.prepare(`SELECT * FROM eq_tenders WHERE market=? AND code=? AND status='open' ORDER BY id DESC LIMIT 20`)
      .all(c.market, c.code).map(t => tenderView(t, uid)),
    open_auctions: db.prepare(`SELECT * FROM eq_auctions WHERE market=? AND code=? AND status='open' ORDER BY id DESC LIMIT 20`)
      .all(c.market, c.code).map(a => auctionView(a, uid)),
    open_meetings: db.prepare(`SELECT * FROM eq_meetings WHERE market=? AND code=? AND status='voting' ORDER BY id DESC LIMIT 20`)
      .all(c.market, c.code).map(m => meetingView(m, uid)),
    open_transfers: db.prepare(`SELECT * FROM eq_transfers WHERE market=? AND code=? AND status='open'
      AND (buyer_id=0 OR buyer_id=? OR seller_id=?) ORDER BY id DESC LIMIT 20`)
      .all(c.market, c.code, uid, uid).map(t => transferView(t, uid)),
    virtual: true, notice: NOTICE };
}
function userState(uid) {
  advance();
  const holdings = myHoldings(uid);
  return { notice: NOTICE, virtual: true, config: publicCfg(),
    wallet_cents: wallet.walletOf(uid).balance_cents,
    holdings, holdings_value_cents: holdings.reduce((s, h) => s + h.value_cents, 0),
    companies_total: fx.companiesStats().total_all,
    open_tenders: db.prepare(`SELECT * FROM eq_tenders WHERE status='open' ORDER BY id DESC LIMIT 50`)
      .all().map(t => tenderView(t, uid)),
    my_tenders: db.prepare(`SELECT * FROM eq_tenders WHERE acquirer_id=? ORDER BY id DESC LIMIT 20`)
      .all(uid).map(t => tenderView(t, uid)),
    open_meetings: db.prepare(`SELECT * FROM eq_meetings WHERE status='voting' ORDER BY id DESC LIMIT 50`)
      .all().map(m => meetingView(m, uid)),
    my_meetings: db.prepare(`SELECT * FROM eq_meetings WHERE proposer_id=? ORDER BY id DESC LIMIT 20`)
      .all(uid).map(m => meetingView(m, uid)),
    my_pledges: db.prepare(`SELECT * FROM eq_pledges WHERE user_id=? ORDER BY id DESC LIMIT 50`)
      .all(uid).map(pledgeView),
    open_transfers: db.prepare(`SELECT * FROM eq_transfers WHERE status='open'
      AND (buyer_id=0 OR buyer_id=? OR seller_id=?) ORDER BY id DESC LIMIT 50`)
      .all(uid, uid).map(t => transferView(t, uid)),
    my_transfers: db.prepare(`SELECT * FROM eq_transfers WHERE seller_id=? OR buyer_id=?
      ORDER BY id DESC LIMIT 20`).all(uid, uid).map(t => transferView(t, uid)),
    open_auctions: db.prepare(`SELECT * FROM eq_auctions WHERE status='open' ORDER BY ends_at LIMIT 50`)
      .all().map(a => auctionView(a, uid)),
    my_auctions: db.prepare(`SELECT * FROM eq_auctions WHERE seller_id=? OR leader_id=?
      ORDER BY id DESC LIMIT 20`).all(uid, uid).map(a => auctionView(a, uid)),
    agreements: db.prepare(`SELECT * FROM eq_agreements WHERE party_a=? OR party_b=?
      ORDER BY id DESC LIMIT 50`).all(uid, uid).map(agreementView),
    tax: taxSummary(uid),
    ledger: db.prepare('SELECT * FROM eq_ledger WHERE user_id=? ORDER BY id DESC LIMIT 50').all(uid),
  };
}

/* ---------- 用户接口 ---------- */
const router = express.Router(); router.use(auth);
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d, virtual: true, notice: NOTICE });
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
  pay_code: e.pay_code || undefined });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || req.query.page_size || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);

router.get('/state', wrap(req => userState(req.userId)));
router.get('/company', wrap(req => {
  advance();
  return companyEquityView(req.userId, mustCompany(req.query));
}));
router.get('/holders', wrap(req => {
  const c = mustCompany(req.query);
  return { market: c.market, code: c.code, name: c.name, equity: equityInfo(c),
    holders: holdersOf(c.market, c.code, limitQ(req)) };
}));
router.get('/holdings', wrap(req => {
  advance();
  const items = myHoldings(req.userId);
  return { items, total: items.length, value_cents: items.reduce((s, h) => s + h.value_cents, 0) };
}));
router.post('/tender', wrap(req => tenderCreate(req.userId, req.body || {}, req)));
router.post('/tender/accept', wrap(req => tenderAccept(req.userId, req.body || {})));
router.post('/tender/close', wrap(req => {
  const t = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(Number((req.body || {}).tender_id || (req.body || {}).id));
  if (!t) throw err('要约收购不存在', 404);
  if (t.acquirer_id !== req.userId) throw err('只有收购方可提前结算要约', 403);
  return settleTender(t, 'user:' + req.userId);
}));
router.post('/tender/cancel', idemMiddleware('equity:tender-cancel'), wrap(req => { /* fix1301 取消要约涉冻结资金统一幂等 */
  const t = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(Number((req.body || {}).tender_id || (req.body || {}).id));
  if (!t) throw err('要约收购不存在', 404);
  if (t.acquirer_id !== req.userId) throw err('只有收购方可取消要约', 403);
  if (t.tendered_qty_micro > 0) throw err('已有股东预受，不可取消；可提前结算');
  return settleTender(t, 'user:' + req.userId, true);
}));
router.post('/privatize', wrap(req => privatize(req.userId, req.body || {}, req)));
router.post('/meeting', wrap(req => meetingCreate(req.userId, req.body || {}, req, false)));
router.post('/meeting/vote', wrap(req => meetingVote(req.userId, req.body || {})));
router.post('/meeting/close', wrap(req => {
  const m = db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(Number((req.body || {}).meeting_id || (req.body || {}).id));
  if (!m) throw err('股东大会不存在', 404);
  if (m.proposer_id !== req.userId) throw err('只有提案人可提前结束投票', 403);
  return settleMeeting(m, 'user:' + req.userId);
}));
router.post('/pledge', wrap(req => pledgeCreate(req.userId, req.body || {}, req)));
router.post('/pledge/repay', wrap(req => pledgeRepay(req.userId, req.body || {}, req)));
router.post('/transfer', wrap(req => transferCreate(req.userId, req.body || {})));
router.post('/transfer/accept', wrap(req => transferAccept(req.userId, req.body || {}, req)));
router.post('/transfer/cancel', wrap(req => {
  const t = db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(Number((req.body || {}).transfer_id || (req.body || {}).id));
  if (!t) throw err('协议转让不存在', 404);
  if (t.seller_id !== req.userId) throw err('只有转让方可取消', 403);
  if (t.status !== 'open') throw err('该协议转让已结束');
  db.prepare(`UPDATE eq_transfers SET status='cancelled',settled_at=? WHERE id=?`).run(now(), t.id);
  audit('user:' + req.userId, 'transfer_cancel', 'transfer', t.id, {});
  return { transfer: transferView(db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(t.id), req.userId) };
}));
router.post('/auction', wrap(req => auctionCreate(req.userId, req.body || {})));
router.post('/auction/bid', wrap(req => auctionBid(req.userId, req.body || {}, req)));
router.post('/auction/buy-now', wrap(req => auctionBuyNow(req.userId, req.body || {}, req)));
router.post('/auction/cancel', wrap(req => {
  const a = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(Number((req.body || {}).auction_id || (req.body || {}).id));
  if (!a) throw err('拍卖不存在', 404);
  if (a.seller_id !== req.userId) throw err('只有卖家可取消拍卖', 403);
  if (a.status !== 'open') throw err('该拍卖已结束');
  if (a.leader_id) throw err('已有出价，不可取消拍卖');
  db.prepare(`UPDATE eq_auctions SET status='cancelled',settled_at=? WHERE id=?`).run(now(), a.id);
  audit('user:' + req.userId, 'auction_cancel', 'auction', a.id, {});
  return { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(a.id), req.userId) };
}));
router.post('/agreement', wrap(req => {
  checkEnabled('agreement_enabled', '股份协议签署');
  const body = req.body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(req.userId, 'agreement_create', idem, body);
  if (hit) return { ...hit, idempotent: true };
  const counterparty = Math.floor(Number(body.counterparty_id)) || 0;
  if (!counterparty || counterparty === req.userId) throw err('须指定协议对方 counterparty_id');
  if (!db.prepare('SELECT id FROM users WHERE id=?').get(counterparty)) throw err('协议对方不存在', 404);
  const c = body.market && body.code ? mustCompany(body) : null;
  const signName = requireSign(body);
  rateCheck(req.userId);
  let out;
  withTxn(() => {
    const qty = body.qty_micro != null ? parseQty(body) : 0;
    const price = body.price_cents != null ? parsePrice(body) : 0;
    const amount = body.amount_cents != null ? Math.floor(Number(body.amount_cents)) : grossOf(qty, price);
    const agrId = createAgreement({ kind: 'standalone', ref_id: 0,
      market: c ? c.market : '', code: c ? c.code : '',
      party_a: req.userId, party_b: counterparty,
      title: String(body.title || '股份协议').slice(0, 120),
      qty_micro: qty, price_cents: price, amount_cents: amount, sign_a_name: signName,
      terms: body.terms ? String(body.terms).slice(0, 2000) + '\n' + RISK_TEXT + '\n' + NOTICE + '。' : undefined,
      extra: String(body.extra || '').slice(0, 500) });
    audit('user:' + req.userId, 'agreement_create', 'agreement', agrId, { counterparty });
    out = { agreement: agreementView(db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(agrId)) };
    idemPut(req.userId, 'agreement_create', idem, out, body);
  });
  return out;
}));
router.post('/agreement/sign', wrap(req => {
  checkEnabled('agreement_enabled', '股份协议签署');
  const body = req.body || {};
  const idem = idemKeyOf(body);
  const hit = idemGet(req.userId, 'agreement_sign', idem, body);
  if (hit) return { ...hit, idempotent: true };
  const signName = requireSign(body);
  rateCheck(req.userId);
  let out;
  withTxn(() => {
    const a = signAgreementRow(Number(body.agreement_id || body.id), req.userId, signName);
    audit('user:' + req.userId, 'agreement_sign', 'agreement', a.id, { status: a.status });
    out = { agreement: agreementView(a) };
    idemPut(req.userId, 'agreement_sign', idem, out, body);
  });
  return out;
}));
router.get('/agreements', wrap(req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM eq_agreements WHERE party_a=? OR party_b=?')
    .get(req.userId, req.userId).c;
  const items = db.prepare(`SELECT * FROM eq_agreements WHERE party_a=? OR party_b=?
    ORDER BY id DESC LIMIT ? OFFSET ?`).all(req.userId, req.userId, limit, (page - 1) * limit)
    .map(agreementView);
  return { items, total, page, limit };
}));
router.get('/agreement', wrap(req => {
  const a = db.prepare('SELECT * FROM eq_agreements WHERE id=?').get(Number(req.query.id));
  if (!a) throw err('协议不存在', 404);
  if (a.party_a !== req.userId && a.party_b !== req.userId) throw err('无权查看该协议', 403);
  return { agreement: agreementView(a) };
}));
router.get('/tax', wrap(req => taxSummary(req.userId)));
router.get('/tax/cert', wrap(req => {
  const cert = req.query.cert_no
    ? db.prepare('SELECT * FROM eq_tax_certs WHERE cert_no=?').get(String(req.query.cert_no))
    : db.prepare('SELECT * FROM eq_tax_certs WHERE id=?').get(Number(req.query.id));
  if (!cert) throw err('完税凭证不存在', 404);
  if (cert.user_id !== req.userId) throw err('无权查看该完税凭证', 403);
  return { cert: { ...cert, username: userName(cert.user_id), virtual: true, notice: NOTICE,
    note: '模拟证券税费完税凭证（站内演示币），非真实税务凭证' } };
}));
router.get('/ledger', wrap(req => {
  advance();
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM eq_ledger WHERE user_id=?').get(req.userId).c;
  const items = db.prepare('SELECT * FROM eq_ledger WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(req.userId, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));

/* ---------- 后台接口（adminAuth + wallet/stock 权限，站长恒放行；全部审计） ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => (hasPerm(req.admin, 'wallet') || hasPerm(req.admin, 'stock'))
  ? next() : res.status(403).json({ code: 403, msg: '无钱包/股权管理权限' }));
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'equity', (out && out.id) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'equity_' + action, 'equity', 0,
        { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};
admin.get('/state', awrap('state', () => {
  advance('admin');
  const totals = {
    companies_total: fx.companiesStats().total_all,
    company_states: db.prepare('SELECT COUNT(*) c FROM eq_company_state').get().c,
    privatized: db.prepare(`SELECT COUNT(*) c FROM eq_company_state WHERE status='privatized'`).get().c,
    merged: db.prepare(`SELECT COUNT(*) c FROM eq_company_state WHERE status='merged'`).get().c,
    holders: db.prepare('SELECT COUNT(DISTINCT user_id) c FROM fx_company_holdings WHERE qty_micro>0').get().c,
    tenders_open: db.prepare(`SELECT COUNT(*) c FROM eq_tenders WHERE status='open'`).get().c,
    meetings_voting: db.prepare(`SELECT COUNT(*) c FROM eq_meetings WHERE status='voting'`).get().c,
    pledges_active: db.prepare(`SELECT COUNT(*) c FROM eq_pledges WHERE status='active'`).get().c,
    pledges_defaulted: db.prepare(`SELECT COUNT(*) c FROM eq_pledges WHERE status='defaulted'`).get().c,
    auctions_open: db.prepare(`SELECT COUNT(*) c FROM eq_auctions WHERE status='open'`).get().c,
    transfers_open: db.prepare(`SELECT COUNT(*) c FROM eq_transfers WHERE status='open'`).get().c,
    agreements: db.prepare('SELECT COUNT(*) c FROM eq_agreements').get().c,
    tax_certs: db.prepare('SELECT COUNT(*) c FROM eq_tax_certs').get().c,
    tax_total_cents: db.prepare('SELECT COALESCE(SUM(tax_cents),0) s FROM eq_tax_certs').get().s,
    loss_pool_cents: db.prepare(`SELECT COALESCE(SUM(remaining_cents),0) s FROM eq_loss_pool
      WHERE remaining_cents>0 AND expires_at>?`).get(now()).s,
  };
  return { notice: NOTICE, virtual: true, config: publicCfg(), totals,
    tenders: db.prepare('SELECT * FROM eq_tenders ORDER BY id DESC LIMIT 30').all().map(t => tenderView(t)),
    meetings: db.prepare('SELECT * FROM eq_meetings ORDER BY id DESC LIMIT 30').all().map(m => meetingView(m)),
    pledges: db.prepare('SELECT * FROM eq_pledges ORDER BY id DESC LIMIT 30').all().map(pledgeView),
    auctions: db.prepare('SELECT * FROM eq_auctions ORDER BY id DESC LIMIT 30').all().map(a => auctionView(a)),
    transfers: db.prepare('SELECT * FROM eq_transfers ORDER BY id DESC LIMIT 30').all().map(t => transferView(t)),
    company_states: db.prepare('SELECT * FROM eq_company_state ORDER BY updated_at DESC LIMIT 50').all(),
    recent_certs: db.prepare('SELECT * FROM eq_tax_certs ORDER BY id DESC LIMIT 20').all(),
    recent_ledger: db.prepare('SELECT * FROM eq_ledger ORDER BY id DESC LIMIT 20').all(),
  };
}));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  const applied = {};
  const applyOne = (k, v) => {
    if (!(k in CFG_DEFAULTS)) throw err('未知配置项：' + k);
    let val;
    if (CFG_BOOL.includes(k)) val = v ? 1 : 0;
    else {
      const [lo, hi] = CFG_RANGE[k] || [0, 1000000000000000];
      val = clampInt(v, lo, hi, CFG_DEFAULTS[k]);
    }
    setCfg(k, val); applied[k] = cfgN(k);
  };
  if (b.key != null) applyOne(String(b.key), b.value);
  else {
    for (const k of Object.keys(b)) if (!(k in CFG_DEFAULTS)) throw err('未知配置项：' + k);
    for (const k of Object.keys(CFG_DEFAULTS)) if (b[k] != null) applyOne(k, b[k]);
  }
  return { applied, config: publicCfg() };
}));
admin.post('/company', awrap('company', req => {
  const b = req.body || {};
  const c = mustCompany(b);
  const st = companyState(c);
  let total = st.total_qty_micro;
  if (b.total_qty_micro != null) total = Math.floor(Number(b.total_qty_micro));
  else if (b.total_shares != null) total = Math.round(Number(b.total_shares) * MICRO);
  if (!Number.isSafeInteger(total) || total <= 0) throw err('总股本不合法');
  const status = ['listed', 'privatized', 'merged'].includes(b.status) ? b.status : st.status;
  const controller = b.controller_user_id != null
    ? clampInt(b.controller_user_id, 0, 1000000000, 0) : st.controller_user_id;
  withTxn(() => {
    db.prepare(`UPDATE eq_company_state SET total_qty_micro=?,status=?,controller_user_id=?,
      merged_into=?,updated_by=?,updated_at=? WHERE market=? AND code=?`)
      .run(total, status, controller,
        b.merged_into != null ? String(b.merged_into).slice(0, 40) : st.merged_into,
        'admin:' + req.admin.id, now(), c.market, c.code);
    if (status === 'listed') {
      /* 重新上市：清私有化/合并留下的停牌下架覆盖（改价覆盖保留 price） */
      const ov = db.prepare('SELECT * FROM fx_company_override WHERE market=? AND code=?').get(c.market, c.code);
      if (ov && (ov.updated_by === 'equity-privatize' || ov.updated_by === 'equity-merger'))
        db.prepare(`UPDATE fx_company_override SET halted=0,listed=1,updated_by=?,updated_at=?
          WHERE market=? AND code=?`).run('admin:' + req.admin.id, now(), c.market, c.code);
    }
  });
  return { company: fx.companyView(c), equity: equityInfo(c) };
}));
/* fix1302 后台分红加幂等（沿用 idemMiddleware 模式，仿 admin-ops batch-coins：
   管理员 id 作幂等主体；带键重试回放首次结果不重复派发，无键兼容旧后台放行） */
admin.post('/dividend', (req, res, next) => { req.userId = req.admin.id; return idemMiddleware('admin:equity-dividend')(req, res, next); }, awrap('dividend', req => {
  /* 后台宣告分红：虚拟公司金库出资（模拟），按当前持仓派发并扣分红税 */
  const b = req.body || {};
  checkEnabled('meeting_enabled', '分红');
  const c = mustCompany(b);
  checkCompanyTradable(c);
  const perShare = Math.floor(Number(b.dividend_per_share_cents));
  if (!Number.isSafeInteger(perShare) || perShare <= 0) throw err('每股分红不合法');
  let out;
  withTxn(() => {
    const holders = db.prepare(`SELECT user_id,qty_micro FROM fx_company_holdings
      WHERE market=? AND code=? AND qty_micro>0`).all(c.market, c.code);
    const estGross = holders.reduce((sum, h) => sum + grossOf(h.qty_micro, perShare), 0);
    const { isOwner } = require('../middleware/admin-auth');
    if (!isOwner(req.admin) && estGross >= 50000)
      throw err('非站长后台分红总额须小于 ¥500（与调账复核同口径），大额请站长宣告');
    let paidGross = 0, paidTax = 0; const payouts = [];
    for (const h of holders) {
      const gross = grossOf(h.qty_micro, perShare);
      if (gross <= 0) continue;
      const tax = taxDividend(h.user_id, c.market, c.code, gross, 'admin_dividend');
      if (tax.net_cents > 0) wallet.credit(h.user_id, tax.net_cents, 'eq_dividend', 0,
        c.market + ':' + c.code, '公司分红（虚拟金库，税后）');
      ledger(h.user_id, 'dividend', c.market, c.code, h.qty_micro, tax.net_cents,
        'admin_dividend', '后台宣告分红 税前¥' + (gross / 100).toFixed(2));
      paidGross += gross; paidTax += tax.tax_cents;
      payouts.push({ user_id: h.user_id, gross_cents: gross, tax_cents: tax.tax_cents, net_cents: tax.net_cents });
    }
    out = { market: c.market, code: c.code, dividend_per_share_cents: perShare,
      holders: payouts.length, paid_gross_cents: paidGross, tax_cents: paidTax, payouts };
    /* fix1302 派发+幂等结果同事务落库（信封与 awrap ok() 一致），崩溃窗口重试不重派 */
    if (typeof req.idemTxnFinalize === 'function')
      req.idemTxnFinalize({ code: 0, msg: '操作成功', data: out, virtual: true, notice: NOTICE }, 200);
  });
  return out;
}));
admin.post('/meeting', awrap('meeting_create', req =>
  meetingCreate(req.admin.id, req.body || {}, req, true)));
admin.post('/action', awrap('action', req => {
  const b = req.body || {};
  const kind = String(b.kind || ''), action = String(b.action || ''), id = Number(b.id);
  const actor = 'admin:' + req.admin.id;
  if (kind === 'tender') {
    const t = db.prepare('SELECT * FROM eq_tenders WHERE id=?').get(id);
    if (!t) throw err('要约不存在', 404);
    if (action === 'settle') return settleTender(t, actor);
    if (action === 'cancel') return settleTender(t, actor, true);
  } else if (kind === 'auction') {
    const a = db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(id);
    if (!a) throw err('拍卖不存在', 404);
    if (action === 'settle') return settleAuction(a, actor);
    if (action === 'cancel') {
      if (a.status !== 'open') throw err('拍卖已结束');
      withTxn(() => {
        refundAuctionDeposits(a, '后台取消');
        db.prepare(`UPDATE eq_auctions SET status='cancelled',settled_at=? WHERE id=?`).run(now(), a.id);
      });
      return { auction: auctionView(db.prepare('SELECT * FROM eq_auctions WHERE id=?').get(id)) };
    }
  } else if (kind === 'meeting') {
    const m = db.prepare('SELECT * FROM eq_meetings WHERE id=?').get(id);
    if (!m) throw err('股东大会不存在', 404);
    if (action === 'close' || action === 'settle') return settleMeeting(m, actor);
  } else if (kind === 'pledge') {
    const p = db.prepare('SELECT * FROM eq_pledges WHERE id=?').get(id);
    if (!p) throw err('质押不存在', 404);
    if (action === 'liquidate') return liquidatePledge(p, actor, '后台强制平仓');
  } else if (kind === 'transfer') {
    const t = db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(id);
    if (!t) throw err('协议转让不存在', 404);
    if (action === 'cancel') {
      if (t.status !== 'open') throw err('协议转让已结束');
      db.prepare(`UPDATE eq_transfers SET status='cancelled',settled_at=? WHERE id=?`).run(now(), t.id);
      return { transfer: transferView(db.prepare('SELECT * FROM eq_transfers WHERE id=?').get(id)) };
    }
  }
  throw err('kind/action 不支持：' + kind + '/' + action);
}));
admin.get('/agreements', awrap('agreements', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM eq_agreements').get().c;
  const items = db.prepare('SELECT * FROM eq_agreements ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(agreementView);
  return { items, total, page, limit };
}));
admin.get('/tax-certs', awrap('tax_certs', req => {
  const limit = limitQ(req), page = pageQ(req);
  const uid = Math.floor(Number(req.query.user_id)) || 0;
  const where = uid ? 'WHERE user_id=?' : '';
  const args = uid ? [uid] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM eq_tax_certs ${where}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM eq_tax_certs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, (page - 1) * limit);
  return { items, total, page, limit };
}));
admin.get('/audit', awrap('audit', req => {
  const limit = limitQ(req), page = pageQ(req);
  const total = db.prepare('SELECT COUNT(*) c FROM eq_audit').get().c;
  const items = db.prepare('SELECT * FROM eq_audit ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limit, (page - 1) * limit).map(r => ({ ...r, detail: J(r.detail, {}) }));
  return { items, total, page, limit, immutable: true,
    note: '审计不可修改、不可删除（数据库触发器拦截）' };
}));

module.exports = { userRouter: router, adminRouter: admin, patrol, advance,
  _test: { tenderCreate, tenderAccept, settleTender, privatize, meetingCreate, meetingVote,
    settleMeeting, pledgeCreate, pledgeRepay, liquidatePledge, transferCreate, transferAccept,
    auctionCreate, auctionBid, auctionBuyNow, settleAuction, userState, companyEquityView,
    equityInfo, holdersOf, myHoldings, lockedQty, availableQty, taxSummary, taxSettleSeller,
    publicCfg, cfgN, setCfg, advance } };
