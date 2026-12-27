/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.18.3 彩票一体化后端（纯虚拟模拟，非官方彩票，不接真实资金/真实开奖）。
   彩种：双色球式(红6/33+蓝1/16)、大乐透式(前5/35+后2/12)、快速10秒彩、竞猜赛事；
   刮刮乐(库存/格子/批量)、即开抽奖、守号(含自动守号)、合买(份额/保底/解散退款/按份分奖)。
   玩法：单式/复式 C(n,k)/胆拖/追加/倍数/机选/竞猜串关赔率。
   奖级按彩种分别定表（见 DEFAULT_PRIZES_BY_CODE），以真实组合概率计
   税前返奖率约 63%-67%（追加同口径），即开/刮刮乐同理重配（约 65%-66%），扣税后更低、无套利。
   中奖统一走全站税制 utils/tax（默认20%，小额也扣，站长口径），每笔 recordTax 落税账，
   税后自动入钱包，流水含税前/税额/税后；单注/复式整单奖金有上限 max_prize_cents。
   开奖口径：同一期只摇一组开奖号（竞猜为一组赛果），先落 lot_draws 再逐单按同一组号码结算，
   公示号与每单 win_front/win_back 一致；不再逐单抽奖级反推号码。
   后台可指定订单奖级（只改该单奖金、号码仍为全期统一号，审计留痕）、手动录入开奖号、
   一键结算、整期退款。
   干预全部写 lot_audit（触发器禁改禁删）+ admin_logs。购彩扣钱包并验支付密码。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { adminAuth, hasPerm } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const taxMod = require('../utils/tax');
const rtpGuard = require('../utils/rtp-guard'); // 统一返奖率护栏 30%–85%（保存配置回算拒绝超界）
const crypto = require('crypto');

db.exec(`
CREATE TABLE IF NOT EXISTS lot_games(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT,
 kind TEXT DEFAULT 'numbers', front_pool INTEGER DEFAULT 33, front_pick INTEGER DEFAULT 6,
 back_pool INTEGER DEFAULT 16, back_pick INTEGER DEFAULT 1, price_cents INTEGER DEFAULT 200,
 enabled INTEGER DEFAULT 1, draw_interval_sec INTEGER DEFAULT 86400,
 pool_mode TEXT DEFAULT 'float', pool_cents INTEGER DEFAULT 0, pool_base_cents INTEGER DEFAULT 0,
 config TEXT DEFAULT '{}', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS lot_draws(id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER, issue TEXT,
 status TEXT DEFAULT 'open', open_at INTEGER, close_at INTEGER, draw_at INTEGER,
 winning_front TEXT DEFAULT '[]', winning_back TEXT DEFAULT '[]', result TEXT DEFAULT '{}',
 pool_before INTEGER DEFAULT 0, pool_after INTEGER DEFAULT 0, settle_lock TEXT DEFAULT '',
 settled_at INTEGER DEFAULT 0, created_at INTEGER, UNIQUE(game_id,issue));
CREATE TABLE IF NOT EXISTS lot_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, game_id INTEGER DEFAULT 0,
 draw_id INTEGER DEFAULT 0, issue TEXT DEFAULT '', play_type TEXT DEFAULT 'single', picks TEXT DEFAULT '{}',
 notes INTEGER DEFAULT 1, multiple INTEGER DEFAULT 1, append INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'pending', prize_level INTEGER DEFAULT 0, prize_cents INTEGER DEFAULT 0,
 tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0, forced_level INTEGER DEFAULT -1,
 hebuy_id INTEGER DEFAULT 0, keep_id INTEGER DEFAULT 0, win_front TEXT DEFAULT '[]', win_back TEXT DEFAULT '[]',
 result TEXT DEFAULT '{}', idem_key TEXT DEFAULT '', created_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_orders_idem ON lot_orders(user_id,idem_key) WHERE idem_key<>'';
CREATE INDEX IF NOT EXISTS idx_lot_orders_draw ON lot_orders(draw_id,status);
CREATE INDEX IF NOT EXISTS idx_lot_orders_user ON lot_orders(user_id,id);
CREATE TABLE IF NOT EXISTS lot_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, type TEXT,
 amount_cents INTEGER DEFAULT 0, gross_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
 game_id INTEGER DEFAULT 0, order_id INTEGER DEFAULT 0, draw_id INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_lot_ledger_user ON lot_ledger(user_id,id);
CREATE TABLE IF NOT EXISTS lot_keep(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, game_id INTEGER,
 picks TEXT DEFAULT '{}', play_type TEXT DEFAULT 'single', notes INTEGER DEFAULT 1, multiple INTEGER DEFAULT 1,
 append INTEGER DEFAULT 0, auto INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, last_draw_id INTEGER DEFAULT 0,
 created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS lot_hebuy(id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER, game_id INTEGER,
 draw_id INTEGER, issue TEXT DEFAULT '', picks TEXT DEFAULT '{}', play_type TEXT DEFAULT 'single',
 notes INTEGER DEFAULT 1, multiple INTEGER DEFAULT 1, append INTEGER DEFAULT 0, total_cents INTEGER DEFAULT 0,
 total_shares INTEGER DEFAULT 0, share_price_cents INTEGER DEFAULT 0, guarantee_shares INTEGER DEFAULT 0,
 guarantee_held_cents INTEGER DEFAULT 0, sold_shares INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
 order_id INTEGER DEFAULT 0, prize_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
 idem_key TEXT DEFAULT '', created_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_hebuy_idem ON lot_hebuy(creator_id,idem_key) WHERE idem_key<>'';
CREATE TABLE IF NOT EXISTS lot_hebuy_sub(id INTEGER PRIMARY KEY AUTOINCREMENT, hebuy_id INTEGER, user_id INTEGER,
 shares INTEGER DEFAULT 0, amount_cents INTEGER DEFAULT 0, kind TEXT DEFAULT 'join',
 prize_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'paid', idem_key TEXT DEFAULT '', created_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_hebuy_sub_idem ON lot_hebuy_sub(user_id,idem_key) WHERE idem_key<>'';
CREATE TABLE IF NOT EXISTS lot_scratch(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT,
 price_cents INTEGER DEFAULT 1000, stock INTEGER DEFAULT 0, total_stock INTEGER DEFAULT 0,
 prize_config TEXT DEFAULT '[]', enabled INTEGER DEFAULT 1, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS lot_scratch_cards(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, scratch_id INTEGER,
 cells TEXT DEFAULT '[]', prize_cents INTEGER DEFAULT 0, tax_cents INTEGER DEFAULT 0, net_cents INTEGER DEFAULT 0,
 status TEXT DEFAULT 'bought', idem_key TEXT DEFAULT '', created_at INTEGER, revealed_at INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_scratch_idem ON lot_scratch_cards(user_id,idem_key) WHERE idem_key<>'';
CREATE TABLE IF NOT EXISTS lot_instant(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, name TEXT,
 price_cents INTEGER DEFAULT 100, stock INTEGER DEFAULT -1, prize_config TEXT DEFAULT '[]',
 enabled INTEGER DEFAULT 1, starts_at INTEGER DEFAULT 0, ends_at INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS lot_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '', action TEXT,
 target_type TEXT DEFAULT '', target_id INTEGER DEFAULT 0, detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_lot_audit_no_update BEFORE UPDATE ON lot_audit
 BEGIN SELECT RAISE(ABORT,'lot_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_lot_audit_no_delete BEFORE DELETE ON lot_audit
 BEGIN SELECT RAISE(ABORT,'lot_audit 不可删除'); END;
CREATE TABLE IF NOT EXISTS lot_blessings(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT DEFAULT 'blessing',
 title TEXT DEFAULT '', body TEXT DEFAULT '', author TEXT DEFAULT '', enabled INTEGER DEFAULT 1, created_at INTEGER);
`);
/* v1.23.7 彩票账户/订单号/刮刮乐防伪票号 */
db.exec(`
CREATE TABLE IF NOT EXISTS lot_account(user_id INTEGER PRIMARY KEY, balance_cents INTEGER DEFAULT 0, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS lot_account_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, order_no TEXT DEFAULT '',
 type TEXT, amount_cents INTEGER DEFAULT 0, balance_after INTEGER DEFAULT 0, ref_type TEXT DEFAULT '', ref_id TEXT DEFAULT '',
 note TEXT DEFAULT '', idem_key TEXT DEFAULT '', created_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_acct_idem ON lot_account_ledger(user_id,idem_key) WHERE idem_key<>'';
CREATE INDEX IF NOT EXISTS idx_lot_acct_order ON lot_account_ledger(order_no);
CREATE INDEX IF NOT EXISTS idx_lot_acct_user ON lot_account_ledger(user_id,id);
`);
for (const [tbl,col,def] of [['lot_orders','order_no',"TEXT DEFAULT ''"],['lot_orders','pay_source',"TEXT DEFAULT 'wallet'"],
 ['lot_scratch_cards','ticket_no',"TEXT DEFAULT ''"],['lot_scratch_cards','anti_code',"TEXT DEFAULT ''"],
 ['lot_scratch_cards','order_no',"TEXT DEFAULT ''"],['lot_scratch_cards','pay_source',"TEXT DEFAULT 'wallet'"],
 /* fix1299 合买原路退款：存量无来源记录默认 wallet（标注：存量合买退款仍退钱包，
    新建/参与写入真实来源后按来源退，彩票账户走 acctCredit 写流水） */
 ['lot_hebuy','pay_source',"TEXT DEFAULT 'wallet'"],['lot_hebuy_sub','pay_source',"TEXT DEFAULT 'wallet'"],
 ['lot_ledger','order_no',"TEXT DEFAULT ''"]]) {
  const cols=db.prepare(`PRAGMA table_info(${tbl})`).all().map(r=>r.name);
  if(!cols.includes(col)) db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${def}`);
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_orders_orderno ON lot_orders(order_no) WHERE order_no<>'';
CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_scratch_ticket ON lot_scratch_cards(ticket_no) WHERE ticket_no<>'';`);

const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400 });
const J = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch { return d; } };
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_lot_sp');
    try { const r = fn(); db.exec('RELEASE xc_lot_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_lot_sp'); db.exec('RELEASE xc_lot_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
/* ---------- 配置（site_settings，键前缀 lot1183_） ---------- */
const CFG_DEFAULTS = {
  enabled: 1, tax_rate_bp: 2000, tax_threshold_cents: 1000000, small_tax_exempt: 1,
  daily_limit_cents: 0, period_limit_cents: 0, global_daily_limit_cents: 0, // (v1.23.5) 购买彩票无上限：0=不限
  rate_limit_ms: 1000, max_notes: 10000, max_multiple: 100,
  user_big_cap_count: 3, big_cap_days: 30, big_level_max: 4,
  guess_return_bp: 6500, // 竞猜税前返奖率 65%（赔率按此归一，见 guessMatches） guess_max_odds: 500, pool_rate_bp: 5000, auto_settle_regular: 0,
  settle_batch: 100, max_prize_cents: 10000000000, settle_lock_stale_ms: 30000,
};
/* 按彩种定奖表（分）：真实组合概率下税前返奖率 ssq 66.9% / dlt 65.0% / quick10 62.9%（票价 ¥2）。
   旧版全彩种共用一张巨额奖表+逐单权重抽奖级，返奖率数十倍于票价，已废弃。 */
const DEFAULT_PRIZES_BY_CODE = {
  ssq:     { 1: 500000000, 2: 30000000, 3: 500000, 4: 30000, 5: 2000, 6: 800, 7: 0, 8: 0, 9: 0 },
  dlt:     { 1: 500000000, 2: 30000000, 3: 1000000, 4: 300000, 5: 50000, 6: 30000, 7: 10000, 8: 2500, 9: 800 },
  quick10: { 1: 6000, 2: 300, 3: 50, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 },
};
const DEFAULT_PRIZES_CENTS = DEFAULT_PRIZES_BY_CODE.ssq;
/* 权重仅作公示/兼容：双色球式各奖级真实组合数（总 17,721,088），结算不再按权重抽奖级 */
const DEFAULT_WEIGHTS = { 0: 16532100, 1: 1, 2: 15, 3: 162, 4: 7695, 5: 137475, 6: 1043640, 7: 0, 8: 0, 9: 0 };
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('lot1183_' + k); return r ? r.value : null; }
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : (CFG_DEFAULTS[k] != null ? CFG_DEFAULTS[k] : 0); }
function cfgJSON(k, d) { const v = cfgRaw(k); if (v == null || v === '') return d; const p = J(v, null); return p == null ? d : p; }
function setCfg(k, v) {
  db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run('lot1183_' + k, typeof v === 'object' ? JSON.stringify(v) : String(v));
}
function prizeTable(game) {
  const g = game ? J(game.config, {}) : {};
  const base = (game && DEFAULT_PRIZES_BY_CODE[game.code]) || DEFAULT_PRIZES_CENTS;
  return { ...base, ...(g.prizes_cents || {}) };
}
function weightTable(game) {
  const g = game ? J(game.config, {}) : {};
  return { ...DEFAULT_WEIGHTS, ...(g.weights || {}) };
}
/* 精确返奖率：枚举前/后区命中数 × 组合数概率 × 奖表（单注口径；复式/胆拖/倍数线性同率，
   追加奖金 x1.5 且票价 +50% 亦同率）。levelFromMatch/comb 在下方定义，调用时已初始化。 */
function levelProbabilities(game) {
  const out = {}; let total = 0;
  for (let f = 0; f <= game.front_pick; f++) {
    const cf = comb(game.front_pick, f) * comb(game.front_pool - game.front_pick, game.front_pick - f);
    for (let b = 0; b <= game.back_pick; b++) {
      const cb = game.back_pick ? comb(game.back_pick, b) * comb(game.back_pool - game.back_pick, game.back_pick - b) : 1;
      const lv = levelFromMatch(game, f, b);
      out[lv] = (out[lv] || 0) + cf * cb; total += cf * cb;
    }
  }
  for (const k of Object.keys(out)) out[k] = total ? out[k] / total : 0;
  return out;
}
function expectedReturn(game, prizes) {
  if (!game || !(game.price_cents > 0) || game.kind === 'guess') return null;
  const probs = levelProbabilities(game); const table = prizes || prizeTable(game);
  let ev = 0; for (let lv = 1; lv <= 9; lv++) ev += (probs[lv] || 0) * (Number(table[lv]) || 0);
  return ev / game.price_cents;
}
const tierReturn = rtpGuard.tierReturn; // Σ(奖金×权重)/Σ权重/售价
function publicCfg() {
  const out = {}; for (const k of Object.keys(CFG_DEFAULTS)) out[k] = cfgN(k);
  /* 税口径统一全站税制：税率以 utils/tax 为准（默认20%），小额也扣、无起征门槛 */
  out.tax_rate_bp = taxMod.taxRateBp(); out.tax_threshold_cents = 0; out.small_tax_exempt = 0;
  out.tax_enabled = taxMod.taxEnabled() ? 1 : 0;
  out.prizes_cents = prizeTable(typeof gameByCode === 'function' ? gameByCode('ssq') : null);
  out.prizes_by_game = {}; out.return_rates = {};
  for (const code of Object.keys(DEFAULT_PRIZES_BY_CODE)) {
    const g = typeof gameByCode === 'function' ? gameByCode(code) : null;
    out.prizes_by_game[code] = prizeTable(g);
    out.return_rates[code] = g ? expectedReturn(g) : null;
  }
  out.return_rates.guess = rtpGuard.clampRate(cfgN('guess_return_bp') / 10000);
  out.prizes_yuan = {}; for (const [k, v] of Object.entries(out.prizes_cents)) out.prizes_yuan[k] = v / 100;
  out.announce = cfgJSON('announce', null);
  out.virtual = true; out.notice = '纯虚拟模拟，非官方彩票，奖金为站内演示币';
  return out;
}
function audit(actor, action, targetType, targetId, detail) {
  try {
    db.prepare('INSERT INTO lot_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
      .run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0, JSON.stringify(detail || {}).slice(0, 2000), now());
  } catch (e) { console.error('lot audit', e.message); }
}
function ledger(uid, type, amount, o) {
  o = o || {};
  db.prepare(`INSERT INTO lot_ledger(user_id,type,amount_cents,gross_cents,tax_cents,net_cents,game_id,order_id,draw_id,note,created_at,order_no)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid || 0, type, Math.round(amount || 0), Math.round(o.gross || 0),
    Math.round(o.tax || 0), Math.round(o.net || 0), o.game_id || 0, o.order_id || 0, o.draw_id || 0,
    String(o.note || '').slice(0, 200), now(), o.order_no || '');
}
/* v1.23.7 订单号/防伪/彩票账户 */
/* fix1302 涉钱抽取用 crypto 随机（[0,1) 均匀，32 位精度），不用可预测的 Math.random */
function cryptoUnit(){return crypto.randomInt(0,4294967296)/4294967296;}
function genOrderNo(prefix){return (prefix||'LOT')+new Date().toISOString().slice(0,10).replace(/-/g,'')+crypto.randomBytes(5).toString('hex').toUpperCase();}
function lotSecret(){let v=cfgRaw('anti_secret');if(!v){v=crypto.randomBytes(32).toString('hex');setCfg('anti_secret',v);}return v;}
function antiCode(ticketNo,uid,scratchId){return crypto.createHmac('sha256',lotSecret()).update(ticketNo+'|'+uid+'|'+scratchId).digest('hex').slice(0,16).toUpperCase();}
function verifyAnti(c){return !!(c&&c.ticket_no&&c.anti_code&&c.anti_code===antiCode(c.ticket_no,c.user_id,c.scratch_id));}
function acctOf(uid){db.prepare('INSERT OR IGNORE INTO lot_account(user_id,balance_cents,updated_at) VALUES(?,0,?)').run(uid,now());
 return db.prepare('SELECT * FROM lot_account WHERE user_id=?').get(uid);}
function acctView(uid){const a=acctOf(uid);return{balance_cents:a.balance_cents,balance_yuan:a.balance_cents/100,updated_at:a.updated_at};}
function acctLedger(uid,orderNo,type,amount,balanceAfter,refType,refId,note,idem){
 db.prepare(`INSERT INTO lot_account_ledger(user_id,order_no,type,amount_cents,balance_after,ref_type,ref_id,note,idem_key,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?)`).run(uid,orderNo||'',type,Math.round(amount),Math.round(balanceAfter),refType||'',String(refId||''),String(note||'').slice(0,200),idem||'',now());}
function acctDebit(uid,amount,orderNo,note,refType,refId){
 if(!Number.isSafeInteger(amount)||amount<=0)throw err('彩票账户扣款金额不合法');
 const a=acctOf(uid);
 if(a.balance_cents<amount)throw Object.assign(err('彩票账户余额不足（当前 ¥'+(a.balance_cents/100).toFixed(2)+'，需 ¥'+(amount/100).toFixed(2)+'），请先充值彩票账户'),{pay_code:'LOT_ACCT_INSUFFICIENT'});
 const upd=db.prepare('UPDATE lot_account SET balance_cents=balance_cents-?,updated_at=? WHERE user_id=? AND balance_cents>=?').run(amount,now(),uid,amount);
 if(!upd.changes)throw err('彩票账户余额不足，请先充值彩票账户');
 const after=acctOf(uid).balance_cents;
 acctLedger(uid,orderNo,'consume',-amount,after,refType,refId,note||'彩票账户消费');
 return after;}
function acctCredit(uid,amount,orderNo,type,note,idem,refType,refId){
 if(!Number.isSafeInteger(amount)||amount<=0)throw err('彩票账户入账金额不合法');
 acctOf(uid);db.prepare('UPDATE lot_account SET balance_cents=balance_cents+?,updated_at=? WHERE user_id=?').run(amount,now(),uid);
 const after=acctOf(uid).balance_cents;acctLedger(uid,orderNo,type,amount,after,refType,refId,note,idem);return after;}
/* fix1299 与路由 ok() 同一响应体：业务事务内 idemTxnFinalize 落的正是最终响应 */
function lotOkBody(data){return{code:0,msg:'操作成功',data,virtual:true,notice:'纯虚拟模拟，非官方彩票，奖金为站内演示币'};}
function finalizeLot(req,data){if(req&&typeof req.idemTxnFinalize==='function')req.idemTxnFinalize(lotOkBody(data),200);}
/* fix1299 原路退款：lot_account 来源退回彩票账户(acctCredit 写 lot_account_ledger 流水)，
   wallet/free/存量默认退钱包。调用方须在事务内。 */
function refundBySource(uid,amount,source,walletType,ref,note,orderNo,refType){
 if(!amount||amount<=0)return 'none';
 if(source==='lot_account'){acctCredit(uid,amount,orderNo||genOrderNo('RF'),'refund',note,'',refType||'refund',ref||'');return 'lot_account';}
 wallet.credit(uid,amount,walletType,0,String(ref||''),note);return 'wallet';}

/* ---------- 组合数学 / 注数 / 奖级 ---------- */
function comb(n, k) {
  n = Math.floor(n); k = Math.floor(k);
  if (k < 0 || k > n || n < 0) return 0;
  k = Math.min(k, n - k); let r = 1;
  for (let i = 1; i <= k; i++) { r = r * (n - k + i) / i; if (r > 1e15) return Math.round(r); }
  return Math.round(r);
}
const uniqNums = (arr, pool, label) => {
  if (!Array.isArray(arr)) throw err(label + '号码须为数组');
  for (const x of arr) if (!Number.isInteger(Number(x)) || String(x).trim() === '' || Number(x) !== Math.floor(Number(x))) throw err(label + '号码须为整数：' + x);
  const out = [...new Set(arr.map(x => Number(x)))].sort((a, b) => a - b);
  if (out.length !== arr.length) throw err(label + '号码不能重复');
  for (const x of out) if (!Number.isInteger(x) || x < 1 || x > pool) throw err(label + '号码须在 1-' + pool + ' 之间');
  return out;
};
function normalizePicks(game, body) {
  body = body || {};
  const p = body.picks && typeof body.picks === 'object' ? body.picks : body;
  const front = p.front || p.reds || p.red || p.front_nums || p.nums || [];
  const back = p.back || p.blues || p.blue || p.back_nums || [];
  /* 胆拖别名兼容：前端契约 dan_reds/tuo_reds 与 bankers/drags、dan/tuo 等同义（顶层与 picks 内均认） */
  const bankers = p.bankers || p.front_bankers || p.dan_reds || p.dan || p.dan_nums || body.dan_reds || body.bankers || [];
  const drags = p.drags || p.front_drags || p.tuo_reds || p.tuo || p.tuo_nums || body.tuo_reds || body.drags || [];
  let play = String(body.play_type || body.play || body.mode || p.play_type || p.mode || '').toLowerCase(); if (play === 'dantuo') play = 'banker';
  if (!play) play = bankers.length ? 'banker' : (front.length > game.front_pick || back.length > game.back_pick) ? 'compound' : 'single';
  if (!['single', 'compound', 'banker', 'quickpick'].includes(play)) throw err('玩法不合法（single/compound/banker）');
  const out = { front: [], back: [], bankers: [], drags: [] };
  if (play === 'banker') {
    out.bankers = uniqNums(bankers, game.front_pool, '胆码');
    out.drags = uniqNums(drags, game.front_pool, '拖码');
    if (out.bankers.length < 1 || out.bankers.length >= game.front_pick) throw err('胆码须为 1-' + (game.front_pick - 1) + ' 个');
    if (out.drags.length < game.front_pick - out.bankers.length) throw err('拖码数量不足');
    if (out.bankers.some(x => out.drags.includes(x))) throw err('胆码与拖码不能重复');
    out.front = [...out.bankers, ...out.drags].sort((a, b) => a - b);
  } else {
    out.front = uniqNums(front, game.front_pool, '前区');
    if (play === 'single' && out.front.length !== game.front_pick) throw err('单式前区须选 ' + game.front_pick + ' 个');
    if (play === 'compound' && out.front.length < game.front_pick) throw err('复式前区至少选 ' + game.front_pick + ' 个');
  }
  if (game.back_pick > 0) {
    out.back = uniqNums(back, game.back_pool, '后区');
    if (out.back.length < game.back_pick) throw err('后区至少选 ' + game.back_pick + ' 个');
    if (play === 'single' && out.back.length !== game.back_pick) throw err('单式后区须选 ' + game.back_pick + ' 个');
  }
  return { picks: out, play_type: play === 'quickpick' ? 'single' : play };
}
function calcNotes(game, picks, playType) {
  let frontNotes;
  if (playType === 'banker') frontNotes = comb(picks.drags.length, game.front_pick - picks.bankers.length);
  else frontNotes = comb(picks.front.length, game.front_pick);
  const backNotes = game.back_pick > 0 ? comb(picks.back.length, game.back_pick) : 1;
  return frontNotes * backNotes;
}
function levelFromMatch(game, f, b) {
  const fp = game.front_pick, bp = game.back_pick;
  if (bp <= 0) return f >= fp ? 1 : f === fp - 1 ? 2 : f >= 1 ? 3 : 0; // 快速彩 3/10：中3/中2/中1
  if (bp === 1 && fp === 6) { // 双色球式常规 6 档：蓝中保底六等，其余不中
    if (f === 6 && b === 1) return 1;
    if (f === 6) return 2;
    if (f === 5 && b === 1) return 3;
    if ((f === 5 && b === 0) || (f === 4 && b === 1)) return 4;
    if ((f === 4 && b === 0) || (f === 3 && b === 1)) return 5;
    if (b === 1) return 6;
    return 0;
  }
  if (bp === 2 && fp === 5) { // 大乐透式常规 9 档
    const m = { '5,2': 1, '5,1': 2, '5,0': 3, '4,2': 4, '4,1': 5, '3,2': 6, '4,0': 7,
      '3,1': 8, '2,2': 8, '3,0': 9, '1,2': 9, '2,1': 9, '0,2': 9 };
    return m[f + ',' + b] || 0;
  }
  // 后台自建彩种兜底：命中越多奖级越高，0 命中必不中（旧映射大乐透全员中奖已废弃）
  const bf = b >= bp, bpart = b > 0 && b < bp;
  if (f >= fp && bf) return 1;
  if (f >= fp) return 2;
  if (f === fp - 1 && bf) return 3;
  if (f === fp - 1 || (f === fp - 2 && bf)) return 4;
  if (f === fp - 2 || (f === fp - 3 && bf)) return 5;
  if ((f === fp - 3 && f > 0) || (f === fp - 4 && bf && f > 0)) return 6;
  if (bf) return 7;
  if (bpart && f > 0) return 8;
  return 0;
}
function canonicalMatch(game, level) {
  const fp = game.front_pick, bp = game.back_pick;
  if (level <= 0) return { f: 0, b: 0 };
  if (bp <= 0) return { f: Math.max(0, fp - (level - 1)), b: 0 };
  if (bp === 1 && fp === 6) {
    const t = { 1: [6, 1], 2: [6, 0], 3: [5, 1], 4: [5, 0], 5: [4, 0], 6: [0, 1] };
    const [f, b] = t[Math.min(6, level)] || [0, 0]; return { f, b };
  }
  if (bp === 2 && fp === 5) {
    const t = { 1: [5, 2], 2: [5, 1], 3: [5, 0], 4: [4, 2], 5: [4, 1], 6: [3, 2], 7: [4, 0], 8: [3, 1], 9: [0, 2] };
    const [f, b] = t[Math.min(9, level)] || [0, 0]; return { f, b };
  }
  const table = { 1: [fp, bp], 2: [fp, bp - 1], 3: [fp - 1, bp], 4: [fp - 1, bp - 1], 5: [fp - 2, bp - 1],
    6: [fp - 3, bp - 1], 7: [0, bp], 8: [1, bp - 1], 9: [0, bp] };
  const [f, b] = table[Math.min(9, level)] || [0, 0];
  return { f: Math.max(0, Math.min(fp, f)), b: Math.max(0, Math.min(bp, b)) };
}
function taxCalc(grossCents) {
  /* 统一全站税制（utils/tax.taxOn）：默认20%、小额也扣，不再用彩票独立税率/免税门槛 */
  const t = taxMod.taxOn(Math.max(0, Math.round(grossCents || 0)));
  return { gross_cents: t.gross_cents, tax_cents: t.tax_cents, net_cents: t.net_cents,
    tax_rate_bp: t.rate_bp, rate_bp: t.rate_bp, tax_threshold_cents: 0, small_tax_exempt: 0 };
}
function pickLevel(game, rng) {
  const w = weightTable(game); let total = 0;
  const entries = [];
  for (let lv = 0; lv <= 9; lv++) { const x = Math.max(0, Number(w[lv]) || 0); entries.push([lv, x]); total += x; }
  if (total <= 0) return 0;
  let r = (rng || Math.random)() * total;
  for (const [lv, x] of entries) { r -= x; if (r < 0) return game.back_pick <= 0 && lv > 3 ? 0 : lv; }
  return 0;
}
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sample = (arr, n) => shuffle(arr).slice(0, Math.max(0, n));
const range = n => Array.from({ length: n }, (_, i) => i + 1);
function randomPicks(game) {
  return { front: sample(range(game.front_pool), game.front_pick).sort((a, b) => a - b),
    back: game.back_pick ? sample(range(game.back_pool), game.back_pick).sort((a, b) => a - b) : [], bankers: [], drags: [] };
}
/* 按奖级反推开奖号：从订单所选集合中取 f 个、集合外取其余，保证命中数与奖级一致。
   复式集合过大导致目标命中不可达时，取最接近的可达命中数（实际奖级以命中为准）。 */
function reverseWin(game, picks, level) {
  const want = canonicalMatch(game, level);
  const build = (set, pool, pick, hitsWanted, prefer) => {
    const outside = range(pool).filter(x => !set.includes(x));
    let hits = Math.max(Math.max(0, pick - outside.length), Math.min(pick, set.length, hitsWanted));
    if (hitsWanted < Math.max(0, pick - outside.length)) hits = Math.max(0, pick - outside.length);
    const pref = (prefer || []).filter(x => set.includes(x));
    const rest = set.filter(x => !pref.includes(x));
    const chosen = [...pref.slice(0, hits), ...sample(rest, Math.max(0, hits - pref.length))];
    const win = [...chosen, ...sample(outside, pick - chosen.length)].sort((a, b) => a - b);
    return win;
  };
  const front = build(picks.front, game.front_pool, game.front_pick, want.f, picks.bankers);
  const back = game.back_pick ? build(picks.back, game.back_pool, game.back_pick, want.b, []) : [];
  return { front, back };
}
/* 按开奖号计算整单奖金：复式/胆拖逐注命中分布用组合数计数（不枚举），追加奖金 x1.5（票价 +50%，返奖率不变）。 */
function calcPrize(game, picks, playType, win, multiple, append) {
  const prizes = prizeTable(game);
  const winF = new Set(win.front), winB = new Set(win.back);
  const frontDist = {}; // 命中数 -> 注数
  if (playType === 'banker') {
    const need = game.front_pick - picks.bankers.length;
    const bankerHits = picks.bankers.filter(x => winF.has(x)).length;
    const dragHits = picks.drags.filter(x => winF.has(x)).length;
    for (let y = 0; y <= need; y++) {
      const c = comb(dragHits, y) * comb(picks.drags.length - dragHits, need - y);
      if (c) frontDist[bankerHits + y] = (frontDist[bankerHits + y] || 0) + c;
    }
  } else {
    const hits = picks.front.filter(x => winF.has(x)).length;
    for (let x = 0; x <= game.front_pick; x++) {
      const c = comb(hits, x) * comb(picks.front.length - hits, game.front_pick - x);
      if (c) frontDist[x] = c;
    }
  }
  const backDist = {};
  if (game.back_pick > 0) {
    const hits = picks.back.filter(x => winB.has(x)).length;
    for (let x = 0; x <= game.back_pick; x++) {
      const c = comb(hits, x) * comb(picks.back.length - hits, game.back_pick - x);
      if (c) backDist[x] = c;
    }
  } else backDist[0] = 1;
  let gross = 0, bestLevel = 0; const breakdown = [];
  for (const [f, cf] of Object.entries(frontDist)) for (const [b, cb] of Object.entries(backDist)) {
    const lv = levelFromMatch(game, Number(f), Number(b));
    if (!lv) continue;
    const count = cf * cb;
    const amt = (Number(prizes[lv]) || 0) * count;
    gross += amt;
    if (!bestLevel || lv < bestLevel) bestLevel = lv;
    breakdown.push({ level: lv, front_hits: Number(f), back_hits: Number(b), notes: count, prize_cents: amt });
  }
  gross = Math.round(gross * (multiple || 1) * (append ? 1.5 : 1));
  breakdown.sort((a, b) => a.level - b.level);
  /* 复式/胆拖/倍数/追加整单奖金上限：多注命中叠加封顶，防复式奖金无上限铸币（后台可配，0=不限） */
  const cap = cfgN('max_prize_cents');
  const uncapped = gross;
  if (cap > 0 && gross > cap) gross = cap;
  return { gross_cents: gross, best_level: bestLevel, breakdown,
    capped: gross < uncapped, uncapped_gross_cents: uncapped, prize_cap_cents: cap };
}

const gameByCode = code => db.prepare('SELECT * FROM lot_games WHERE code=?').get(String(code || ''));
const gameById = id => db.prepare('SELECT * FROM lot_games WHERE id=?').get(Number(id) || 0);
/* ---------- 种子彩种 / 刮刮乐 / 即开 / 祝福 ---------- */
const GUESS_MATCHES = [
  { id: 'm1', league: '虚拟联赛', home: '红队', away: '蓝队', odds: { home: 1.85, draw: 3.20, away: 3.60 } },
  { id: 'm2', league: '虚拟联赛', home: '星城', away: '海港', odds: { home: 2.10, draw: 3.10, away: 3.10 } },
  { id: 'm3', league: '虚拟杯赛', home: '山鹰', away: '河马', odds: { home: 1.65, draw: 3.40, away: 4.20 } },
  { id: 'm4', league: '虚拟杯赛', home: '白塔', away: '黑石', odds: { home: 2.45, draw: 3.00, away: 2.65 } },
  { id: 'm5', league: '虚拟联赛', home: '青禾', away: '金穗', odds: { home: 1.95, draw: 3.25, away: 3.35 } },
  { id: 'm6', league: '虚拟联赛', home: '北辰', away: '南桥', odds: { home: 2.80, draw: 3.15, away: 2.25 } },
];
/* 刮刮乐档位：奖金随票价等比（¥10 基准），权重合计 1,000,000，中奖率 42.8%，
   税前返奖率 65.0%（旧档 713%-1093% 已废弃）。即开 ¥1：中奖率 30%，返奖率 66.1%（旧 1255%）。 */
const SCRATCH_TIERS_10 = [
  { prize_cents: 10000000, weight: 10 }, { prize_cents: 1000000, weight: 50 },
  { prize_cents: 100000, weight: 500 }, { prize_cents: 10000, weight: 5000 },
  { prize_cents: 5000, weight: 12000 }, { prize_cents: 2000, weight: 50000 },
  { prize_cents: 1000, weight: 120000 }, { prize_cents: 500, weight: 240000 },
  { prize_cents: 0, weight: 572440 }];
const scratchTiersFor = priceCents => SCRATCH_TIERS_10.map(t =>
  ({ prize_cents: Math.round(t.prize_cents * priceCents / 1000), weight: t.weight }));
const INSTANT_TIERS = [
  { prize_cents: 1000000, weight: 8 }, { prize_cents: 100000, weight: 50 },
  { prize_cents: 10000, weight: 500 }, { prize_cents: 1000, weight: 8000 },
  { prize_cents: 500, weight: 20000 }, { prize_cents: 200, weight: 70000 },
  { prize_cents: 100, weight: 120000 }, { prize_cents: 50, weight: 81442 },
  { prize_cents: 0, weight: 700000 }];
function seed() {
  const t = now();
  const insG = db.prepare(`INSERT OR IGNORE INTO lot_games(code,name,kind,front_pool,front_pick,back_pool,back_pick,
    price_cents,enabled,draw_interval_sec,pool_mode,pool_cents,pool_base_cents,config,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?)`);
  insG.run('ssq', '双色球式', 'numbers', 33, 6, 16, 1, 200, 86400, 'float', 50000000000, 50000000000, JSON.stringify({ desc: '红球6/33 + 蓝球1/16' }), t, t);
  insG.run('dlt', '大乐透式', 'numbers', 35, 5, 12, 2, 200, 86400, 'float', 50000000000, 50000000000, JSON.stringify({ desc: '前区5/35 + 后区2/12，可追加', allow_append: 1 }), t, t);
  insG.run('quick10', '快速10秒彩', 'quick', 10, 3, 0, 0, 200, 10, 'float', 1000000000, 1000000000, JSON.stringify({ desc: '10选3，每10秒开奖' }), t, t);
  insG.run('guess', '竞猜赛事', 'guess', 0, 0, 0, 0, 200, 86400, 'fixed', 10000000000, 10000000000, JSON.stringify({ desc: '胜平负串关赔率', matches: GUESS_MATCHES }), t, t);
  const insS = db.prepare(`INSERT OR IGNORE INTO lot_scratch(code,name,price_cents,stock,total_stock,prize_config,enabled,created_at,updated_at)
    VALUES(?,?,?,?,?,?,1,?,?)`);
  insS.run('scratch10', '福袋刮刮乐', 1000, 100000, 100000, JSON.stringify(scratchTiersFor(1000)), t, t);
  insS.run('scratch20', '金票刮刮乐', 2000, 100000, 100000, JSON.stringify(scratchTiersFor(2000)), t, t);
  insS.run('scratch50', '钻石刮刮乐', 5000, 100000, 100000, JSON.stringify(scratchTiersFor(5000)), t, t);
  const insI = db.prepare(`INSERT OR IGNORE INTO lot_instant(code,name,price_cents,stock,prize_config,enabled,created_at,updated_at)
    VALUES(?,?,?,?,?,1,?,?)`);
  insI.run('instant1', '幸运即开抽奖', 100, -1, JSON.stringify(INSTANT_TIERS), t, t);
  insI.run('instant_free', '每日祝福抽奖', 0, -1, JSON.stringify([
    { prize_cents: 50000, weight: 20 }, { prize_cents: 5000, weight: 500 }, { prize_cents: 1000, weight: 10000 },
    { prize_cents: 200, weight: 80000 }, { prize_cents: 0, weight: 909480 }]), t, t);
  if (!db.prepare("SELECT COUNT(*) c FROM lot_blessings WHERE kind='blessing'").get().c) {
    const insB = db.prepare("INSERT INTO lot_blessings(kind,title,body,author,enabled,created_at) VALUES('blessing',?,?,?,1,?)");
    [['好运常伴', '愿你选的每个号码，都被好运轻轻碰一下。', '小聊'],
     ['心想事成', '小奖不断，大奖在路上；理性娱乐，量力而行。', '小聊'],
     ['福星高照', '今日宜微笑，宜守号，宜把期待留给下一期。', '小聊'],
     ['鸿运当头', '好运不是偶然，是你一直坚持的回响。', '小聊']]
      .forEach(([a, b, c]) => insB.run(a, b, c, t));
  }
}
try { seed(); } catch (e) { console.error('lot1183 seed', e.message); }
/* P0 返奖率修复迁移（一次性）：存量配置若返奖率不在 50%-75% 区间则重置为新档，
   区间内的后台自定义保留。旧全局 weights/prizes_cents 不再被 prizeTable 读取，直接清除。 */
try{
 if(!cfgRaw('rtp_fix_v1')){
   db.prepare("DELETE FROM site_settings WHERE key IN ('lot1183_weights','lot1183_prizes_cents')").run();
   const gr=cfgN('guess_return_bp'); if(gr<5500||gr>7500) setCfg('guess_return_bp',6500);
   for(const code of Object.keys(DEFAULT_PRIZES_BY_CODE)){
     const g=gameByCode(code); if(!g) continue;
     const r=expectedReturn(g);
     if(r==null||r<0.5||r>0.75){
       const c=J(g.config,{}); delete c.prizes_cents; delete c.weights;
       db.prepare('UPDATE lot_games SET config=?,updated_at=? WHERE id=?').run(JSON.stringify(c),now(),g.id);
     }
   }
   for(const code of ['scratch10','scratch20','scratch50']){
     const r=db.prepare('SELECT * FROM lot_scratch WHERE code=?').get(code); if(!r) continue;
     const rate=tierReturn(J(r.prize_config,[]),r.price_cents);
     if(rate==null||rate<0.5||rate>0.75)
       db.prepare('UPDATE lot_scratch SET prize_config=?,updated_at=? WHERE id=?')
         .run(JSON.stringify(scratchTiersFor(r.price_cents)),now(),r.id);
   }
   const inst=db.prepare("SELECT * FROM lot_instant WHERE code='instant1'").get();
   if(inst){const rate=tierReturn(J(inst.prize_config,[]),inst.price_cents);
     if(rate==null||rate<0.5||rate>0.75)
       db.prepare('UPDATE lot_instant SET prize_config=?,updated_at=? WHERE id=?')
         .run(JSON.stringify(INSTANT_TIERS),now(),inst.id);}
   setCfg('rtp_fix_v1',1);
 }
 /* 存量刮刮乐补票号防伪 */
 const olds=db.prepare("SELECT * FROM lot_scratch_cards WHERE ticket_no='' OR anti_code=''").all();
 for(const c of olds){const tn=c.ticket_no||('GG'+String(c.id).padStart(10,'0')+crypto.randomBytes(3).toString('hex').toUpperCase());
   db.prepare('UPDATE lot_scratch_cards SET ticket_no=?,anti_code=? WHERE id=?').run(tn,antiCode(tn,c.user_id,c.scratch_id),c.id);}
 const oo=db.prepare("SELECT id FROM lot_orders WHERE order_no=''").all();
 for(const o of oo)db.prepare('UPDATE lot_orders SET order_no=? WHERE id=?').run(genOrderNo('LOT'),o.id);
}catch(e){console.error('lot1237 boost',e.message);}

/* ---------- 期次 ---------- */
function resolveGame(body) {
  body = body || {};
  const g = body.game_id ? gameById(body.game_id) : gameByCode(body.game_code || body.code || body.game || 'ssq');
  if (!g) throw err('彩种不存在', 404);
  return g;
}
function issueOf(game, t) {
  const d = new Date(t);
  const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  if (game.kind === 'quick') return ymd + '-' + Math.floor(t / (game.draw_interval_sec * 1000));
  const c = db.prepare("SELECT COUNT(*) c FROM lot_draws WHERE game_id=? AND issue LIKE ?").get(game.id, ymd + '-%').c;
  return ymd + '-' + String(c + 1).padStart(3, '0');
}
function createDraw(game) {
  const t = now();
  const intervalMs = Math.max(5, game.draw_interval_sec || 86400) * 1000;
  for (let i = 0; i < 5; i++) {
    try {
      let issue = issueOf(game, t + i);
      // 快速彩同桶内提前结算再开新期会撞期号：已存在则加序号后缀保证唯一
      if (db.prepare('SELECT id FROM lot_draws WHERE game_id=? AND issue=?').get(game.id, issue)) {
        const c = db.prepare('SELECT COUNT(*) c FROM lot_draws WHERE game_id=? AND issue LIKE ?').get(game.id, issue + '-%').c;
        issue = issue + '-' + (c + 2);
      }
      const info = db.prepare(`INSERT INTO lot_draws(game_id,issue,status,open_at,close_at,draw_at,pool_before,created_at)
        VALUES(?,?,'open',?,?,?,?,?)`).run(game.id, issue, t, t + intervalMs, t + intervalMs, game.pool_cents || 0, t);
      const draw = db.prepare('SELECT * FROM lot_draws WHERE id=?').get(Number(info.lastInsertRowid));
      setImmediate(() => { try { processAutoKeep(draw); } catch (e) { console.error('lot auto keep', e.message); } });
      return draw;
    } catch (e) { if (i === 4) throw e; }
  }
}
function currentDraw(game, create) {
  let d = db.prepare("SELECT * FROM lot_draws WHERE game_id=? AND status='open' AND close_at>? ORDER BY id DESC LIMIT 1").get(game.id, now());
  if (!d && create !== false) d = createDraw(game);
  return d || null;
}
const drawById = id => db.prepare('SELECT * FROM lot_draws WHERE id=?').get(Number(id) || 0);

/* ---------- 视图 ---------- */
function gameView(g) {
  if (!g) return null;
  const cfg = J(g.config, {});
  const draw = g.enabled ? currentDraw(g) : null;
  return { id: g.id, code: g.code, name: g.name, kind: g.kind, desc: cfg.desc || '',
    front_pool: g.front_pool, front_pick: g.front_pick, back_pool: g.back_pool, back_pick: g.back_pick,
    price_cents: g.price_cents, price_yuan: g.price_cents / 100, enabled: !!g.enabled,
    draw_interval_sec: g.draw_interval_sec, pool_mode: g.pool_mode, pool_cents: g.pool_cents,
    pool_yuan: g.pool_cents / 100, pool_base_cents: g.pool_base_cents,
    allow_append: cfg.allow_append == null ? true : !!cfg.allow_append,
    prizes_cents: g.kind === 'guess' ? undefined : prizeTable(g),
    return_rate: g.kind === 'guess' ? rtpGuard.clampRate(cfgN('guess_return_bp') / 10000) : expectedReturn(g),
    matches: g.kind === 'guess' ? guessMatches(g) : (cfg.matches || undefined),
    current_draw: draw ? drawView(draw) : null, virtual: true };
}
function drawView(d) {
  if (!d) return null;
  const g = gameById(d.game_id);
  const revealed = d.status !== 'open'; // 开售中不公示开奖号/赛果，截止/结算后全期同一组
  const result = J(d.result, {}); if (!revealed) delete result.match_results;
  return { id: d.id, game_id: d.game_id, game_code: g ? g.code : '', game_name: g ? g.name : '', issue: d.issue,
    status: d.status, open_at: d.open_at, close_at: d.close_at, draw_at: d.draw_at,
    countdown_ms: Math.max(0, (d.close_at || 0) - now()),
    winning_front: revealed ? J(d.winning_front, []) : [], winning_back: revealed ? J(d.winning_back, []) : [], result,
    pool_before_cents: d.pool_before, pool_after_cents: d.pool_after, settled_at: d.settled_at };
}
function orderView(o) {
  if (!o) return null;
  const g = o.game_id ? gameById(o.game_id) : null;
  return { id: o.id, order_no: o.order_no||'', pay_source: o.pay_source||'wallet', user_id: o.user_id, game_id: o.game_id, game_code: g ? g.code : '', game_name: g ? g.name : '',
    draw_id: o.draw_id, issue: o.issue, play_type: o.play_type, picks: J(o.picks, {}), notes: o.notes,
    multiple: o.multiple, append: !!o.append, amount_cents: o.amount_cents, amount_yuan: o.amount_cents / 100,
    status: o.status, prize_level: o.prize_level, prize_cents: o.prize_cents, prize_yuan: o.prize_cents / 100,
    tax_cents: o.tax_cents, tax_yuan: o.tax_cents / 100, net_cents: o.net_cents, net_yuan: o.net_cents / 100,
    hebuy_id: o.hebuy_id, keep_id: o.keep_id, winning_front: J(o.win_front, []), winning_back: J(o.win_back, []),
    result: J(o.result, {}), created_at: o.created_at, settled_at: o.settled_at, virtual: true };
}
const scratchView = (s, cards) => ({ id: s.id, code: s.code, name: s.name, price_cents: s.price_cents,
  price_yuan: s.price_cents / 100, stock: s.stock, total_stock: s.total_stock, enabled: !!s.enabled,
  prize_tiers: J(s.prize_config, []), return_rate: tierReturn(J(s.prize_config, []), s.price_cents),
  my_cards: cards || undefined, virtual: true });
function cardView(c) {
  const revealed = c.status === 'revealed';
  const st=db.prepare('SELECT name,code,price_cents FROM lot_scratch WHERE id=?').get(c.scratch_id)||{};
  return { id: c.id, ticket_no: c.ticket_no||'', anti_code: c.anti_code||'', anti_valid: verifyAnti(c),
    order_no: c.order_no||'', pay_source: c.pay_source||'wallet', scratch_id: c.scratch_id,
    scratch_name: st.name||'刮刮乐', name: st.name||'刮刮乐', price_cents: st.price_cents||0, status: c.status,
    cells: revealed ? J(c.cells, []) : J(c.cells, []).map(() => ({ covered: true })),
    prize_cents: revealed ? c.prize_cents : null, tax_cents: revealed ? c.tax_cents : null,
    net_cents: revealed ? c.net_cents : null, created_at: c.created_at, revealed_at: c.revealed_at };
}
const instantView = a => ({ id: a.id, code: a.code, name: a.name, price_cents: a.price_cents,
  price_yuan: a.price_cents / 100, stock: a.stock, enabled: !!a.enabled, prize_tiers: J(a.prize_config, []),
  return_rate: tierReturn(J(a.prize_config, []), a.price_cents),
  starts_at: a.starts_at, ends_at: a.ends_at, virtual: true });
const keepView = k => { const g = gameById(k.game_id); return { id: k.id, user_id: k.user_id, game_id: k.game_id,
  game_code: g ? g.code : '', game_name: g ? g.name : '', picks: J(k.picks, {}), play_type: k.play_type,
  notes: k.notes, multiple: k.multiple, append: !!k.append, auto: !!k.auto, enabled: !!k.enabled,
  last_draw_id: k.last_draw_id, created_at: k.created_at, updated_at: k.updated_at }; };
function hebuyView(h, subs) {
  const g = gameById(h.game_id);
  return { id: h.id, creator_id: h.creator_id, game_id: h.game_id, game_code: g ? g.code : '',
    game_name: g ? g.name : '', draw_id: h.draw_id, issue: h.issue, picks: J(h.picks, {}),
    play_type: h.play_type, notes: h.notes, multiple: h.multiple, append: !!h.append,
    total_cents: h.total_cents, total_shares: h.total_shares, share_price_cents: h.share_price_cents,
    guarantee_shares: h.guarantee_shares, sold_shares: h.sold_shares, pay_source: h.pay_source || 'wallet',
    remaining_shares: Math.max(0, h.total_shares - h.sold_shares),
    progress_pct: h.total_shares ? Math.round(h.sold_shares / h.total_shares * 100) : 0,
    status: h.status, order_id: h.order_id, prize_cents: h.prize_cents, tax_cents: h.tax_cents,
    net_cents: h.net_cents, subs: subs || undefined, created_at: h.created_at, virtual: true };
}

/* ---------- 限额 / 限流 / 验密扣款 ---------- */
const rateMap = new Map();
function rateCheck(uid) {
  const ms = cfgN('rate_limit_ms');
  if (!ms) return;
  const last = rateMap.get(uid) || 0;
  if (now() - last < ms) throw err('操作太频繁，请 ' + Math.ceil((ms - (now() - last)) / 1000) + ' 秒后再试（限流 1 秒 1 次）', 429);
  rateMap.set(uid, now());
}
function userLimit(uid) { return cfgJSON('userlimit_' + uid, {}); }
function checkLimits(uid, amount, drawId) {
  /* (v1.23.5) 购买无上限迁移：存量限额配置一次性清除，后台仍可改回有限 */
  try { if (!cfgRaw('unlimited1235')) { setCfg('daily_limit_cents', 0); setCfg('period_limit_cents', 0); setCfg('global_daily_limit_cents', 0); setCfg('unlimited1235', 1); } } catch {}
  const ul = userLimit(uid);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const daily = ul.daily_limit_cents != null ? Number(ul.daily_limit_cents) : cfgN('daily_limit_cents');
  if (daily > 0) {
    const spent = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lot_orders WHERE user_id=? AND created_at>=? AND status<>'refunded' AND play_type<>'hebuy'").get(uid, dayStart.getTime()).s
      + db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lot_hebuy_sub WHERE user_id=? AND created_at>=? AND status<>'refunded'").get(uid, dayStart.getTime()).s
      + db.prepare("SELECT COALESCE(SUM(-amount_cents),0) s FROM lot_ledger WHERE user_id=? AND type IN ('scratch_buy','instant_buy') AND created_at>=?").get(uid, dayStart.getTime()).s;
    if (spent + amount > daily) throw err('已超单日购彩限额 ¥' + (daily / 100).toFixed(2) + '（今日已购 ¥' + (spent / 100).toFixed(2) + '）');
  }
  const period = ul.period_limit_cents != null ? Number(ul.period_limit_cents) : cfgN('period_limit_cents');
  if (period > 0 && drawId) {
    const spent = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lot_orders WHERE user_id=? AND draw_id=? AND status<>'refunded' AND play_type<>'hebuy'").get(uid, drawId).s;
    if (spent + amount > period) throw err('已超单期限额 ¥' + (period / 100).toFixed(2));
  }
  const globalDaily = cfgN('global_daily_limit_cents');
  if (globalDaily > 0) {
    const spent = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM lot_orders WHERE created_at>=? AND status<>'refunded' AND play_type<>'hebuy'").get(dayStart.getTime()).s;
    if (spent + amount > globalDaily) throw err('已达全站单日购彩上限，请明天再来');
  }
}
function payAndDebit(uid, amount, req, note, orderNo, refType, refId) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw err('金额不合法，请输入大于 0 的整数分金额');
  if (amount === 0) return 'free';
  const body=(req&&req.body)||{};
  const hasPw=!!(body.pay_password||body.payPassword||body.face_proof);
  const wantAcct=body.pay_source==='lot_account'||body.pay_source==='lottery_account'||body.use_lot_account===true||(!hasPw&&body.pay_source!=='wallet');
  if(wantAcct){
    if(acctOf(uid).balance_cents>=amount){acctDebit(uid,amount,orderNo,note,refType,refId);return 'lot_account';}
    if(body.pay_source==='lot_account'||body.use_lot_account===true||!hasPw)
      throw Object.assign(err('彩票账户余额不足，请先充值彩票账户（充值验支付密码，之后买彩秒扣免密）'),{pay_code:'LOT_ACCT_INSUFFICIENT'});
  }
  const pw = wallet.verifyPayAuth(uid, amount, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
  if (!wallet.debit(uid, amount, 'lottery1183_buy', 0, orderNo||'', note || '购彩（虚拟模拟）'))
    throw err(wallet.debitFailMsg(uid, amount, 'lottery1183_buy'));
  return 'wallet';
}
function poolOnSale(game, amount, orderId, drawId) {
  if (game.pool_mode !== 'float') return;
  const add = Math.floor(amount * cfgN('pool_rate_bp') / 10000);
  if (add <= 0) return;
  db.prepare('UPDATE lot_games SET pool_cents=pool_cents+?,updated_at=? WHERE id=?').run(add, now(), game.id);
  ledger(0, 'pool_sales', add, { game_id: game.id, order_id: orderId || 0, draw_id: drawId || 0, note: '销售额注入奖池（浮动）' });
}
function poolOnPrize(game, gross, orderId, drawId) {
  if (!game || gross <= 0) return;
  if (game.pool_mode === 'fixed') {
    db.prepare('UPDATE lot_games SET pool_cents=pool_base_cents,updated_at=? WHERE id=?').run(now(), game.id);
    ledger(0, 'pool_fixed_prize', -gross, { game_id: game.id, order_id: orderId || 0, draw_id: drawId || 0, note: '固定奖池派奖（奖池保持固定额）' });
    return;
  }
  const cur = gameById(game.id);
  const deduct = Math.min(cur.pool_cents || 0, gross);
  db.prepare('UPDATE lot_games SET pool_cents=pool_cents-?,updated_at=? WHERE id=?').run(deduct, now(), game.id);
  ledger(0, 'pool_prize', -deduct, { game_id: game.id, order_id: orderId || 0, draw_id: drawId || 0,
    note: '浮动奖池派奖' + (deduct < gross ? '（奖池不足，差额平台补贴 ¥' + ((gross - deduct) / 100).toFixed(2) + '）' : '') });
}

/* ---------- 购彩核心 ---------- */
function ticketAmount(game, notes, multiple, append) {
  const unit = game.price_cents + (append ? 100 : 0);
  return unit * notes * multiple;
}
function insertOrder(o) {
  const info = db.prepare(`INSERT INTO lot_orders(user_id,game_id,draw_id,issue,play_type,picks,notes,multiple,append,
    amount_cents,status,hebuy_id,keep_id,idem_key,created_at,order_no,pay_source) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?)`)
    .run(o.user_id, o.game_id || 0, o.draw_id || 0, o.issue || '', o.play_type, JSON.stringify(o.picks || {}),
      o.notes || 1, o.multiple || 1, o.append ? 1 : 0, o.amount_cents || 0, o.hebuy_id || 0, o.keep_id || 0,
      o.idem_key || '', now(), o.order_no || genOrderNo('LOT'), o.pay_source || 'wallet');
  return db.prepare('SELECT * FROM lot_orders WHERE id=?').get(Number(info.lastInsertRowid));
}
function buyNumbers(uid, body, req, opts) {
  opts = opts || {};
  const game = resolveGame(body);
  if (game.kind === 'guess') throw err('竞猜赛事请用 /guess 接口');
  if (!game.enabled) throw err('该彩种已暂停销售');
  if (!cfgN('enabled')) throw err('彩票系统维护中');
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) {
    const hit = db.prepare('SELECT * FROM lot_orders WHERE user_id=? AND idem_key=?').get(uid, idem);
    if (hit) { const r = { order: orderView(hit), idempotent: true }; finalizeLot(req, r); return r; }
  }
  let picks, playType;
  if (body.quickpick || body.machine || body.mode === 'quickpick' || body.play_type === 'quickpick') {
    picks = randomPicks(game); playType = 'single';
  } else { const n = normalizePicks(game, body); picks = n.picks; playType = n.play_type; }
  if (body.auto) { const pw = wallet.checkPayPw(req.userId, String(body.pay_password || '')); if (!pw.ok) throw Object.assign(err('开启自动守号需验证支付密码：' + (pw.msg || '')), { pay_code: pw.code }); }
  const notes = calcNotes(game, picks, playType);
  if (!notes || notes > cfgN('max_notes')) throw err('注数不合法或超过上限 ' + cfgN('max_notes') + ' 注');
  const multiple = clampInt(body.multiple || body.times || 1, 1, cfgN('max_multiple') || 100, 1);
  const append = !!(body.append || body.additional);
  const amount = ticketAmount(game, notes, multiple, append);
  const draw = body.draw_id ? drawById(body.draw_id) : currentDraw(game);
  if (!draw || draw.game_id !== game.id) throw err('期次不存在', 404);
  if (draw.status !== 'open' || draw.close_at <= now()) throw err('该期已截止销售');
  if (!opts.skipRate) rateCheck(uid);
  checkLimits(uid, amount, draw.id);
  /* fix1299 后台每人每期限购注数真执行(0=不限) */
  try { const ls = JSON.parse((db.prepare("SELECT value FROM site_settings WHERE key='ops4_lottery_settings'").get() || {}).value || '{}');
    const cap = Math.floor(Number(ls.max_tickets_per_user) || 0);
    if (cap > 0) { const used = db.prepare("SELECT COALESCE(SUM(notes*multiple),0) s FROM lot_orders WHERE user_id=? AND draw_id=? AND status<>'refunded'").get(uid, draw.id).s;
      if (Number(used) + notes * multiple > cap) throw err('本期每人限购 ' + cap + ' 注，你已购 ' + Number(used) + ' 注'); } } catch (e) { if (e && e.msg) throw e; }
  let order; const orderNo=genOrderNo('LOT'); let paySource='wallet'; let result;
  withTxn(() => {
    if (!opts.skipPay) paySource=payAndDebit(uid, amount, req, '购彩 ' + game.name + ' ' + draw.issue + '（虚拟模拟）', orderNo,'order',orderNo);
    else if (opts.autoDebit) {
      if(acctOf(uid).balance_cents>=amount){acctDebit(uid,amount,orderNo,'自动守号购彩','order',orderNo);paySource='lot_account';}
      else if (!wallet.debit(uid, amount, 'lottery1183_buy', 0, orderNo, '自动守号购彩 ' + game.name + ' ' + draw.issue))
        throw err(wallet.debitFailMsg(uid, amount, 'lottery1183_buy'));
    }
    order = insertOrder({ user_id: uid, game_id: game.id, draw_id: draw.id, issue: draw.issue, play_type: playType,
      picks, notes, multiple, append, amount_cents: amount, keep_id: opts.keep_id || 0, idem_key: idem, order_no:orderNo, pay_source:paySource });
    ledger(uid, 'buy', -amount, { game_id: game.id, order_id: order.id, draw_id: draw.id, order_no:orderNo,
      note: game.name + ' ' + draw.issue + ' ' + notes + '注x' + multiple + (append ? ' 追加' : '') + ' 订单'+orderNo });
    poolOnSale(game, amount, order.id, draw.id);
    result = { order: orderView(order), order_no:orderNo, pay_source:paySource, lot_account:acctView(uid), draw: drawView(draw), notes, amount_cents: amount };
    finalizeLot(req, result); /* fix1299 扣款+建单+幂等结果同事务 */
  });
  return result;
}
/* 竞猜赔率按目标返奖率 R 归一：odds' = odds × R × Σ(1/odds)，则 Σ(1/odds')=1/R；
   赛果按 p=R/odds' 抽取，任一单选期望返奖率恰为 R。已归一的赔率再归一不变（幂等）。 */
function guessMatches(game) {
  const R = rtpGuard.clampRate(cfgN('guess_return_bp') / 10000); // 存量超界值运行时钳到护栏内
  const raw = J(game.config, {}).matches || GUESS_MATCHES;
  return raw.map(m => {
    const inv = ['home', 'draw', 'away'].reduce((a, k) => a + 1 / Math.max(1.01, Number(m.odds[k]) || 1.01), 0);
    const odds = {};
    for (const k of ['home', 'draw', 'away'])
      odds[k] = Math.max(1.01, +(Math.max(1.01, Number(m.odds[k]) || 1.01) * R * inv).toFixed(4));
    return { ...m, odds };
  });
}
function drawGuessResults(game) {
  const R = rtpGuard.clampRate(cfgN('guess_return_bp') / 10000); // 存量超界值运行时钳到护栏内
  const out = {};
  for (const m of guessMatches(game)) {
    let r = cryptoUnit(), pick = 'away'; /* fix1302 竞猜赛果 crypto 随机 */
    for (const k of ['home', 'draw', 'away']) { r -= R / m.odds[k]; if (r < 0) { pick = k; break; } }
    out[m.id] = pick;
  }
  return out;
}
function buyGuess(uid, body, req) {
  const game = resolveGame({ ...body, game_code: body.game_code || body.code || 'guess' });
  if (game.kind !== 'guess') throw err('该彩种不是竞猜赛事');
  if (!game.enabled || !cfgN('enabled')) throw err('竞猜已暂停');
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) { const hit = db.prepare('SELECT * FROM lot_orders WHERE user_id=? AND idem_key=?').get(uid, idem);
    if (hit) { const r = { order: orderView(hit), idempotent: true }; finalizeLot(req, r); return r; } }
  const matches = guessMatches(game);
  const selsIn = Array.isArray(body.selections) ? body.selections : [];
  if (!selsIn.length || selsIn.length > matches.length) throw err('请选择 1-' + matches.length + ' 场比赛串关');
  const seen = new Set(); let odds = 1;
  const selections = selsIn.map(s => {
    const m = matches.find(x => x.id === String(s.match_id || s.id));
    if (!m) throw err('赛事不存在：' + (s.match_id || s.id));
    if (seen.has(m.id)) throw err('同一场比赛不能重复选择');
    seen.add(m.id);
    const pick = ['home', 'draw', 'away'].includes(s.pick) ? s.pick : null;
    if (!pick) throw err('竞猜选项须为 home/draw/away');
    const o = Number(m.odds[pick]);
    if (!(o > 1)) throw err('赔率不合法');
    odds *= o;
    return { match_id: m.id, home: m.home, away: m.away, pick, odds: o };
  });
  /* 串关修正：全中概率 = Π(R/odds_i)，有效赔率 = Πodds_i × R^(1-n) 时任意串关返奖率同为 R */
  const R = rtpGuard.clampRate(cfgN('guess_return_bp') / 10000); // 存量超界值运行时钳到护栏内
  odds = Math.min(odds * Math.pow(R, 1 - selections.length), cfgN('guess_max_odds') || 500);
  const multiple = clampInt(body.multiple || body.times || 1, 1, cfgN('max_multiple') || 100, 1);
  const amount = body.amount_cents != null && body.amount_cents !== ''
    ? (() => { const n = require('../utils/validate').strictInt(body.amount_cents);
        return n !== null && n >= 100 && n <= 100000000 ? n : 0; })()
    : game.price_cents * multiple; /* fix1299 类型错位金额不静默钳制扣款 */
  if (!amount) throw err('投注金额不合法');
  const draw = currentDraw(game);
  rateCheck(uid); checkLimits(uid, amount, draw.id);
  let order; const orderNo=genOrderNo('LOT'); let paySource='wallet'; let result;
  withTxn(() => {
    paySource=payAndDebit(uid, amount, req, '竞猜串关 ' + draw.issue + '（虚拟模拟）',orderNo,'order',orderNo);
    order = insertOrder({ user_id: uid, game_id: game.id, draw_id: draw.id, issue: draw.issue, play_type: 'guess',
      picks: { selections, odds_product: +odds.toFixed(4) }, notes: 1, multiple, amount_cents: amount, idem_key: idem, order_no:orderNo, pay_source:paySource });
    ledger(uid, 'buy', -amount, { game_id: game.id, order_id: order.id, draw_id: draw.id, order_no:orderNo,
      note: '竞猜 ' + selections.length + '串1 赔率' + odds.toFixed(2)+' 订单'+orderNo });
    poolOnSale(game, amount, order.id, draw.id);
    result = { order: orderView(order), order_no:orderNo, pay_source:paySource, lot_account:acctView(uid), odds_product: +odds.toFixed(4), potential_cents: Math.floor(amount * odds) };
    finalizeLot(req, result); /* fix1299 同事务 */
  });
  return result;
}

/* ---------- 结算 ---------- */
function bigPrizeCount(uid) {
  const days = cfgN('big_cap_days') || 30;
  const since = now() - days * 86400000;
  return db.prepare(`SELECT COUNT(*) c FROM lot_orders WHERE user_id=? AND status='won' AND settled_at>=?
    AND prize_level>0 AND prize_level<=?`).get(uid, since, cfgN('big_level_max') || 4).c;
}
function applyBigCap(uid, level) {
  if (!level || level > (cfgN('big_level_max') || 4)) return { level, downgraded: false };
  const ul = userLimit(uid);
  const cap = ul.big_cap_count != null ? Number(ul.big_cap_count) : cfgN('user_big_cap_count');
  if (cap > 0 && bigPrizeCount(uid) >= cap) {
    const to = (cfgN('big_level_max') || 4) + 1;
    audit('system', 'big_cap_downgrade', 'user', uid, { from_level: level, to_level: to, cap, recent_big: bigPrizeCount(uid) });
    return { level: to, downgraded: true, cap };
  }
  return { level, downgraded: false };
}
function creditPrize(uid, gross, game, orderId, drawId, note) {
  const t = taxCalc(gross);
  if (t.tax_cents > 0) taxMod.recordTax(uid, 'lottery', 'lot1183:order:' + (orderId || 0), t.gross_cents, t.tax_cents, t.tax_rate_bp);
  if (t.net_cents > 0) wallet.credit(uid, t.net_cents, 'lottery1183_prize', 0, String(orderId || ''),
    (note || '彩票中奖') + ' 税前¥' + (t.gross_cents / 100).toFixed(2) + ' 税¥' + (t.tax_cents / 100).toFixed(2) + ' 税后¥' + (t.net_cents / 100).toFixed(2));
  ledger(uid, 'prize', t.net_cents, { gross: t.gross_cents, tax: t.tax_cents, net: t.net_cents,
    game_id: game ? game.id : 0, order_id: orderId || 0, draw_id: drawId || 0, note: note || '中奖入钱包' });
  return t;
}
/* 全期统一开奖：同一期只摇一组号码（竞猜一组赛果），先落 lot_draws 再结算任何订单；
   已落库的号码永不重摇（结算恢复/重复结算/单单先结都复用同一组），公示与每单一致。
   生成号码即截止该期销售（status open->closed），防公示后照号购票。 */
function ensureDrawWin(draw, game, opts) {
  opts = opts || {};
  if (!draw || !game) return { front: [], back: [], match_results: null };
  const cur = drawById(draw.id) || draw;
  if (game.kind === 'guess') {
    let mr = opts.matchResults || J(cur.result, {}).match_results || null;
    if (!mr) {
      mr = drawGuessResults(game);
      const result = { ...J(cur.result, {}), match_results: mr };
      db.prepare("UPDATE lot_draws SET result=?,status=CASE WHEN status='open' THEN 'closed' ELSE status END WHERE id=?")
        .run(JSON.stringify(result), cur.id);
    } else if (opts.matchResults && !J(cur.result, {}).match_results) {
      const result = { ...J(cur.result, {}), match_results: mr };
      db.prepare("UPDATE lot_draws SET result=?,status=CASE WHEN status='open' THEN 'closed' ELSE status END WHERE id=?")
        .run(JSON.stringify(result), cur.id);
    }
    return { front: [], back: [], match_results: mr };
  }
  let front = J(cur.winning_front, []), back = J(cur.winning_back, []);
  if (!front.length) {
    const win = opts.manualWin && opts.manualWin.front && opts.manualWin.front.length
      ? opts.manualWin : randomPicks(game);
    front = win.front; back = win.back || [];
    db.prepare("UPDATE lot_draws SET winning_front=?,winning_back=?,status=CASE WHEN status='open' THEN 'closed' ELSE status END WHERE id=?")
      .run(JSON.stringify(front), JSON.stringify(back), cur.id);
  }
  return { front, back, match_results: null };
}
/* 结算单：原子认领 pending->settling，只结一次。号码/赛果一律取全期统一开奖（ensureDrawWin）；
   后台 forced_level 只改该单奖金（审计留痕），不另摇号码。 */
function settleOrder(orderIn, opts) {
  opts = opts || {};
  let result = null;
  withTxn(() => {
    const claim = db.prepare("UPDATE lot_orders SET status='settling' WHERE id=? AND status='pending'").run(orderIn.id);
    if (!claim.changes) { result = { skipped: true, order_id: orderIn.id, reason: '已结算或已退款，只结一次' }; return; }
    const o = db.prepare('SELECT * FROM lot_orders WHERE id=?').get(orderIn.id);
    const game = gameById(o.game_id);
    const picks = J(o.picks, {});
    let gross = 0, level = 0, win = { front: [], back: [] }, detail = {};
    const draw = o.draw_id ? drawById(o.draw_id) : null;
    if (game && game.kind === 'guess') {
      const sels = picks.selections || [];
      const odds = Number(picks.odds_product) || 1;
      const mr = ensureDrawWin(draw, game, opts).match_results || {};
      const wonNatural = sels.length > 0 && sels.every(sel => mr[sel.match_id] === sel.pick);
      const won = o.forced_level >= 0 ? o.forced_level >= 1 : wonNatural;
      detail = { selections: sels, odds_product: odds, won, match_results: mr,
        forced: o.forced_level >= 0, unified_draw: true };
      gross = won ? Math.floor(o.amount_cents * odds) : 0;
      const gcap = cfgN('max_prize_cents');
      if (gcap > 0 && gross > gcap) { detail.prize_cap = { capped: true, uncapped_gross_cents: gross, prize_cap_cents: gcap }; gross = gcap; }
      level = won ? 1 : 0;
    } else if (game) {
      win = ensureDrawWin(draw, game, opts);
      detail.unified_draw = true;
      if (opts.manualWin) detail.manual = true;
      if (o.forced_level >= 0) {
        // 后台指定奖级：奖金按指定奖级单注额×倍数（追加 x1.5），号码仍为全期统一号
        level = o.forced_level; detail.forced = true; detail.forced_level = level;
        const prizes = prizeTable(game);
        gross = level > 0 ? Math.round((Number(prizes[level]) || 0) * (o.multiple || 1) * (o.append ? 1.5 : 1)) : 0;
        const cap = cfgN('max_prize_cents');
        if (cap > 0 && gross > cap) { detail.prize_cap = { capped: true, uncapped_gross_cents: gross, prize_cap_cents: cap }; gross = cap; }
      } else {
        const calc = calcPrize(game, picks, o.play_type === 'hebuy' ? (picks.play_type || 'single') : o.play_type, win, o.multiple, !!o.append);
        gross = calc.gross_cents; level = calc.best_level; detail.breakdown = calc.breakdown;
        if (calc.capped) detail.prize_cap = { capped: true, uncapped_gross_cents: calc.uncapped_gross_cents, prize_cap_cents: calc.prize_cap_cents };
      }
    }
    const t = taxCalc(gross);
    db.prepare(`UPDATE lot_orders SET status=?,prize_level=?,prize_cents=?,tax_cents=?,net_cents=?,
      win_front=?,win_back=?,result=?,settled_at=? WHERE id=?`)
      .run(gross > 0 ? 'won' : 'lost', level, t.gross_cents, t.tax_cents, t.net_cents,
        JSON.stringify(win.front), JSON.stringify(win.back), JSON.stringify(detail), now(), o.id);
    if (o.hebuy_id) {
      distributeHebuy(o, t, game);
    } else if (gross > 0) {
      creditPrize(o.user_id, gross, game, o.id, o.draw_id, (game ? game.name : '彩票') + ' ' + o.issue + ' 中奖' + (level ? ' ' + level + '等奖' : ''));
    } else {
      ledger(o.user_id, 'lost', 0, { game_id: o.game_id, order_id: o.id, draw_id: o.draw_id, note: '未中奖' });
    }
    if (game && gross > 0) poolOnPrize(game, gross, o.id, o.draw_id);
    result = { order_id: o.id, user_id: o.user_id, level, gross_cents: t.gross_cents, tax_cents: t.tax_cents,
      net_cents: t.net_cents, winning_front: win.front, winning_back: win.back, detail };
  });
  return result;
}
function distributeHebuy(order, t, game) {
  const h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(order.hebuy_id);
  if (!h) return;
  const subs = db.prepare("SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? AND status='paid' ORDER BY id").all(h.id);
  let usedGross = 0, usedTax = 0, usedNet = 0;
  subs.forEach((s, i) => {
    const last = i === subs.length - 1;
    const g = last ? t.gross_cents - usedGross : Math.floor(t.gross_cents * s.shares / h.total_shares);
    const tx = last ? t.tax_cents - usedTax : Math.floor(t.tax_cents * s.shares / h.total_shares);
    const net = last ? t.net_cents - usedNet : Math.floor(t.net_cents * s.shares / h.total_shares);
    usedGross += g; usedTax += tx; usedNet += net;
    db.prepare("UPDATE lot_hebuy_sub SET prize_cents=?,tax_cents=?,net_cents=?,status='settled' WHERE id=?").run(g, tx, net, s.id);
    if (tx > 0) taxMod.recordTax(s.user_id, 'lottery', 'lot1183:hebuy:' + order.id, g, tx, t.tax_rate_bp);
    if (net > 0) wallet.credit(s.user_id, net, 'lottery1183_hebuy_prize', 0, String(order.id),
      '合买分奖 税前¥' + (g / 100).toFixed(2) + ' 税¥' + (tx / 100).toFixed(2) + ' 税后¥' + (net / 100).toFixed(2));
    ledger(s.user_id, 'hebuy_prize', net, { gross: g, tax: tx, net, game_id: order.game_id,
      order_id: order.id, draw_id: order.draw_id, note: '合买按份分奖 ' + s.shares + '/' + h.total_shares + '份' });
  });
  db.prepare("UPDATE lot_hebuy SET status='settled',prize_cents=?,tax_cents=?,net_cents=?,settled_at=? WHERE id=?")
    .run(t.gross_cents, t.tax_cents, t.net_cents, now(), h.id);
}
/* 合买成团/解散：保底补足成团，未满且保底不够则解散退款。 */
function formHebuy(hIn, atClose) {
  let out = null;
  withTxn(() => {
    const h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(hIn.id);
    if (!h || !['open', 'full'].includes(h.status)) { out = { skipped: true, hebuy_id: hIn.id }; return; }
    const game = gameById(h.game_id);
    const remaining = h.total_shares - h.sold_shares;
    if (remaining > 0 && h.guarantee_shares < remaining) {
      if (!atClose) { out = { formed: false, waiting: true, remaining_shares: remaining }; return; }
      // 解散：退全部认购 + 保底金
      const subs = db.prepare("SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? AND status='paid'").all(h.id);
      for (const s of subs) {
        refundBySource(s.user_id, s.amount_cents, s.pay_source, 'lottery1183_hebuy_refund', h.id, '合买未成团解散退款（原路退回）', genOrderNo('RF'), 'hebuy_refund'); /* fix1299 原路退 */
        ledger(s.user_id, 'hebuy_refund', s.amount_cents, { game_id: h.game_id, draw_id: h.draw_id, note: '合买解散退款·' + (s.pay_source || 'wallet') });
        db.prepare("UPDATE lot_hebuy_sub SET status='refunded' WHERE id=?").run(s.id);
      }
      if (h.guarantee_held_cents > 0) {
        refundBySource(h.creator_id, h.guarantee_held_cents, h.pay_source, 'lottery1183_hebuy_refund', h.id, '合买保底金退回（原路退回）', genOrderNo('RF'), 'hebuy_guarantee_refund');
        ledger(h.creator_id, 'hebuy_refund', h.guarantee_held_cents, { game_id: h.game_id, draw_id: h.draw_id, note: '保底金退回·' + (h.pay_source || 'wallet') });
      }
      db.prepare("UPDATE lot_hebuy SET status='dissolved',guarantee_held_cents=0,settled_at=? WHERE id=?").run(now(), h.id);
      audit('system', 'hebuy_dissolve', 'hebuy', h.id, { sold: h.sold_shares, total: h.total_shares });
      out = { formed: false, dissolved: true, refunded_subs: subs.length };
      return;
    }
    // 成团：保底补足剩余份额，多余保底金退回发起人
    if (remaining > 0) {
      db.prepare(`INSERT INTO lot_hebuy_sub(hebuy_id,user_id,shares,amount_cents,kind,status,created_at,pay_source)
        VALUES(?,?,?,?, 'guarantee','paid',?,?)`).run(h.id, h.creator_id, remaining, remaining * h.share_price_cents, now(), h.pay_source || 'wallet'); /* fix1299 保底补足份额来源=发起人付款来源 */
      const refundHeld = h.guarantee_held_cents - remaining * h.share_price_cents;
      if (refundHeld > 0) {
        refundBySource(h.creator_id, refundHeld, h.pay_source, 'lottery1183_hebuy_refund', h.id, '合买保底未用部分退回（原路退回）', genOrderNo('RF'), 'hebuy_guarantee_refund');
        ledger(h.creator_id, 'hebuy_refund', refundHeld, { game_id: h.game_id, draw_id: h.draw_id, note: '保底未用退回·' + (h.pay_source || 'wallet') });
      }
      db.prepare('UPDATE lot_hebuy SET sold_shares=total_shares,guarantee_held_cents=0 WHERE id=?').run(h.id);
    } else if (h.guarantee_held_cents > 0) {
      refundBySource(h.creator_id, h.guarantee_held_cents, h.pay_source, 'lottery1183_hebuy_refund', h.id, '合买已满员保底金退回（原路退回）', genOrderNo('RF'), 'hebuy_guarantee_refund');
      ledger(h.creator_id, 'hebuy_refund', h.guarantee_held_cents, { game_id: h.game_id, draw_id: h.draw_id, note: '满员保底退回·' + (h.pay_source || 'wallet') });
      db.prepare('UPDATE lot_hebuy SET guarantee_held_cents=0 WHERE id=?').run(h.id);
    }
    const picks = J(h.picks, {});
    const order = insertOrder({ user_id: h.creator_id, game_id: h.game_id, draw_id: h.draw_id, issue: h.issue,
      play_type: 'hebuy', picks: { ...picks, play_type: h.play_type }, notes: h.notes, multiple: h.multiple,
      append: !!h.append, amount_cents: h.total_cents, hebuy_id: h.id, pay_source: h.pay_source || 'wallet' });
    db.prepare("UPDATE lot_hebuy SET status='formed',order_id=? WHERE id=?").run(order.id, h.id);
    ledger(h.creator_id, 'hebuy_formed', 0, { game_id: h.game_id, order_id: order.id, draw_id: h.draw_id, note: '合买成团出票' });
    if (game) poolOnSale(game, h.total_cents, order.id, h.draw_id);
    out = { formed: true, order_id: order.id, hebuy_id: h.id };
  });
  return out;
}
/* 整期结算：结算锁认领（只结一次）+ 异步分批。 */
async function settleDraw(drawId, opts) {
  opts = opts || {};
  const draw = drawById(drawId);
  if (!draw) throw err('期次不存在', 404);
  if (draw.status === 'settled') return { already_settled: true, draw: drawView(draw) };
  if (draw.status === 'refunded') throw err('该期已整期退款，不能结算');
  const lock = 'L' + now() + Math.random().toString(36).slice(2, 8);
  let recovered = false;
  if (draw.status === 'settling') {
    /* settling 可恢复：结算中途崩溃/进程重启后锁过期（或后台 force/recover）可重新认领续结；
       已结算订单 won/lost 不重结，卡在 settling 的订单重置 pending 重结（其派奖事务未提交）。 */
    const m = /^L(\d+)/.exec(draw.settle_lock || '');
    const lockAt = m ? Number(m[1]) : 0;
    const staleMs = Math.max(0, cfgN('settle_lock_stale_ms'));
    const stale = !lockAt || now() - lockAt >= staleMs;
    if (!stale && !opts.recover && !opts.force)
      return { already_settling: true, retry_after_ms: Math.max(0, staleMs - (now() - lockAt)), draw: drawView(draw) };
    const reclaim = db.prepare("UPDATE lot_draws SET status='settling',settle_lock=? WHERE id=? AND status='settling' AND settle_lock=?")
      .run(lock, draw.id, draw.settle_lock || '');
    if (!reclaim.changes) return { already_settling: true, draw: drawView(drawById(draw.id)) };
    const reset = db.prepare("UPDATE lot_orders SET status='pending' WHERE draw_id=? AND status='settling'").run(draw.id);
    recovered = true;
    audit(opts.actor || 'system', 'draw_settle_recover', 'draw', draw.id,
      { issue: draw.issue, stale_lock_at: lockAt, reset_orders: reset.changes });
  } else {
    const claim = db.prepare("UPDATE lot_draws SET status='settling',settle_lock=? WHERE id=? AND status IN ('open','closed')").run(lock, draw.id);
    if (!claim.changes) return { already_settling: true, draw: drawView(drawById(draw.id)) };
  }
  const game = gameById(draw.game_id);
  const poolBefore = game ? game.pool_cents : 0;
  // 合买先成团/解散
  const hebuys = db.prepare("SELECT * FROM lot_hebuy WHERE draw_id=? AND status IN ('open','full')").all(draw.id);
  const hebuyResults = hebuys.map(h => { try { return formHebuy(h, true); } catch (e) { return { hebuy_id: h.id, error: e.message }; } });
  const manualWin = opts.manualWin || (J(draw.winning_front, []).length
    ? { front: J(draw.winning_front, []), back: J(draw.winning_back, []) } : null);
  // 全期统一开奖：结算任何订单前先摇号/赛果并落库，之后每单同号（恢复续结亦复用）
  const unified = game ? ensureDrawWin(drawById(draw.id), game,
    { manualWin: game.kind !== 'guess' ? manualWin : null, matchResults: opts.matchResults || null }) : null;
  const matchResults = unified ? unified.match_results : null;
  const batch = Math.max(1, cfgN('settle_batch') || 100);
  const results = [];
  const failedIds = new Set(); // 死信：单笔持续失败不再无限循环/OOM，后续期次照常结算
  for (;;) {
    const exclude = [...failedIds];
    const orders = db.prepare("SELECT * FROM lot_orders WHERE draw_id=? AND status='pending'" +
      (exclude.length ? " AND id NOT IN (" + exclude.map(() => '?').join(',') + ")" : "") +
      " ORDER BY id LIMIT ?").all(draw.id, ...exclude, batch);
    if (!orders.length) break;
    let progressed = 0;
    for (const o of orders) {
      try { results.push(settleOrder(o, { manualWin: unified && game && game.kind !== 'guess'
        ? { front: unified.front, back: unified.back } : null, matchResults })); progressed++; }
      catch (e) {
        failedIds.add(o.id);
        if (results.length < 10000) results.push({ order_id: o.id, error: e.message });
        console.error('lot settle order dead-letter', o.id, e.message);
      }
    }
    if (!progressed && orders.every(o => failedIds.has(o.id))) break;
    await new Promise(r => setImmediate(r)); // 分批让路，不阻塞事件循环
  }
  if (failedIds.size) audit(opts.actor || 'system', 'draw_settle_dead_letter', 'draw', draw.id,
    { issue: draw.issue, failed_orders: [...failedIds].slice(0, 100) });
  // 期次开奖号 = 全期统一号（已在结算前落库），公示与每单 win_front/win_back 一致
  const winF = unified ? unified.front : [], winB = unified ? unified.back : [];
  const totals = results.reduce((a, r) => ({ gross: a.gross + (r.gross_cents || 0), tax: a.tax + (r.tax_cents || 0),
    net: a.net + (r.net_cents || 0), won: a.won + (r.gross_cents > 0 ? 1 : 0) }), { gross: 0, tax: 0, net: 0, won: 0 });
  const gameAfter = gameById(draw.game_id);
  /* v1.23.60 有失败单绝不标 settled：保持 settling 并把锁拨到 60 秒后可被巡检续结，
   * 否则失败单永久 pending 且整期退款也被 settled 挡住。 */
  if (failedIds.size) {
    db.prepare(`UPDATE lot_draws SET status='settling',settle_lock=?,winning_front=?,winning_back=?,result=? WHERE id=? AND settle_lock=?`)
      .run('L' + (now() + 30000) + 'retry', JSON.stringify(winF), JSON.stringify(winB),
        JSON.stringify({ ...J(draw.result, {}), totals, orders: results.length, failed_orders: [...failedIds].slice(0, 100) }), draw.id, lock);
    return { draw: drawView(drawById(draw.id)), settled_orders: results.length, totals, hebuy: hebuyResults, recovered, results, failed_orders: [...failedIds], partial: true };
  }
  db.prepare(`UPDATE lot_draws SET status='settled',winning_front=?,winning_back=?,result=?,pool_before=?,pool_after=?,settled_at=? WHERE id=? AND settle_lock=?`)
    .run(JSON.stringify(winF), JSON.stringify(winB),
      JSON.stringify({ ...J(draw.result, {}), ...(matchResults ? { match_results: matchResults } : {}), totals, orders: results.length }),
      poolBefore, gameAfter ? gameAfter.pool_cents : 0, now(), draw.id, lock);
  audit(opts.actor || 'system', 'draw_settle', 'draw', draw.id, { issue: draw.issue, ...totals, orders: results.length });
  return { draw: drawView(drawById(draw.id)), settled_orders: results.length, totals, hebuy: hebuyResults, recovered, results };
}
function refundDraw(drawId, actor) {
  let out;
  withTxn(() => {
    const draw = drawById(drawId);
    if (!draw) throw err('期次不存在', 404);
    if (draw.status === 'settled') throw err('该期已结算，不能整期退款');
    if (draw.status === 'refunded') { out = { already_refunded: true, draw: drawView(draw) }; return; }
    if (draw.status === 'settling') {
      /* 卡在 settling 且尚无任何订单结算完成时可整期退款恢复；已有 won/lost 必须走结算恢复续结，防双付 */
      const done = db.prepare("SELECT COUNT(*) c FROM lot_orders WHERE draw_id=? AND status IN ('won','lost')").get(draw.id).c;
      if (done > 0) throw err('该期结算已部分完成（' + done + ' 单已结算），请用结算恢复续结，不能整期退款');
    }
    const claim = db.prepare("UPDATE lot_draws SET status='refunded',settled_at=? WHERE id=? AND status IN ('open','closed','settling')").run(now(), draw.id);
    if (!claim.changes) throw err('该期状态不允许退款（' + draw.status + '）');
    let refunded = 0, amount = 0;
    const orders = db.prepare("SELECT * FROM lot_orders WHERE draw_id=? AND status IN ('pending','settling')").all(draw.id);
    for (const o of orders) {
      db.prepare("UPDATE lot_orders SET status='refunded',settled_at=? WHERE id=? AND status IN ('pending','settling')").run(now(), o.id);
      if (o.hebuy_id) continue; // 合买按认购退，见下
      refundBySource(o.user_id, o.amount_cents, o.pay_source, 'lottery1183_refund', o.id, '整期退款（原路退回） ' + o.issue, o.order_no || genOrderNo('RF'), 'order_refund'); /* fix1299 原路退 */
      ledger(o.user_id, 'refund', o.amount_cents, { game_id: o.game_id, order_id: o.id, draw_id: draw.id, order_no: o.order_no || '', note: '整期退款·' + (o.pay_source || 'wallet') });
      refunded++; amount += o.amount_cents;
    }
    const hebuys = db.prepare("SELECT * FROM lot_hebuy WHERE draw_id=? AND status IN ('open','full','formed')").all(draw.id);
    for (const h of hebuys) {
      const subs = db.prepare("SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? AND status='paid'").all(h.id);
      for (const s of subs) {
        refundBySource(s.user_id, s.amount_cents, s.pay_source, 'lottery1183_hebuy_refund', h.id, '整期退款（合买，原路退回）', genOrderNo('RF'), 'hebuy_refund');
        ledger(s.user_id, 'hebuy_refund', s.amount_cents, { game_id: h.game_id, draw_id: draw.id, note: '整期退款合买认购·' + (s.pay_source || 'wallet') });
        db.prepare("UPDATE lot_hebuy_sub SET status='refunded' WHERE id=?").run(s.id);
        refunded++; amount += s.amount_cents;
      }
      if (h.guarantee_held_cents > 0) {
        refundBySource(h.creator_id, h.guarantee_held_cents, h.pay_source, 'lottery1183_hebuy_refund', h.id, '整期退款保底金（原路退回）', genOrderNo('RF'), 'hebuy_guarantee_refund');
        ledger(h.creator_id, 'hebuy_refund', h.guarantee_held_cents, { game_id: h.game_id, draw_id: draw.id, note: '整期退款保底金·' + (h.pay_source || 'wallet') });
        amount += h.guarantee_held_cents;
      }
      db.prepare("UPDATE lot_hebuy SET status='refunded',guarantee_held_cents=0,settled_at=? WHERE id=?").run(now(), h.id);
    }
    audit(actor || 'system', 'draw_refund', 'draw', draw.id, { issue: draw.issue, refunded, amount_cents: amount });
    out = { draw: drawView(drawById(draw.id)), refunded_count: refunded, refunded_cents: amount };
  });
  return out;
}
/* 自动守号：新期开售时为开启 auto 的守号自动购彩（预授权扣钱包，失败记流水不重试本期）。 */
function processAutoKeep(draw) {
  const keeps = db.prepare('SELECT * FROM lot_keep WHERE game_id=? AND auto=1 AND enabled=1 AND last_draw_id<>?').all(draw.game_id, draw.id);
  const game = gameById(draw.game_id);
  const out = [];
  for (const k of keeps) {
    const exists = db.prepare('SELECT id FROM lot_orders WHERE keep_id=? AND draw_id=?').get(k.id, draw.id);
    db.prepare('UPDATE lot_keep SET last_draw_id=?,updated_at=? WHERE id=?').run(draw.id, now(), k.id);
    if (exists) continue;
    try {
      const r = buyNumbers(k.user_id, { game_id: game.id, draw_id: draw.id, picks: J(k.picks, {}),
        play_type: k.play_type, multiple: k.multiple, append: !!k.append },
        { body: {} }, { skipPay: true, autoDebit: true, skipRate: true, keep_id: k.id });
      out.push({ keep_id: k.id, order_id: r.order.id });
    } catch (e) {
      ledger(k.user_id, 'keep_auto_fail', 0, { game_id: game.id, draw_id: draw.id, note: '自动守号失败：' + e.message });
      out.push({ keep_id: k.id, error: e.message });
    }
  }
  return out;
}
/* 定时巡检：快速彩到期自动结算；定期彩到期关期（auto_settle_regular 开则自动结算）。 */
let dueRunning = false;
async function runDue() {
  if (dueRunning) return { skipped: true };
  dueRunning = true;
  const out = { settled: [], closed: [] };
  try {
    // 卡死 settling 自动恢复续结（锁过期才真正接管，未过期 settleDraw 直接返回 already_settling）
    const stuck = db.prepare("SELECT id FROM lot_draws WHERE status='settling' ORDER BY id LIMIT 20").all();
    for (const d of stuck) {
      try { const r = await settleDraw(d.id, { actor: 'system' });
        if (!r.already_settling) out.settled.push({ draw_id: d.id, recovered: true, orders: r.settled_orders });
      } catch (e) { console.error('lot settle recover', d.id, e.message); }
    }
    const due = db.prepare("SELECT d.*,g.kind FROM lot_draws d JOIN lot_games g ON g.id=d.game_id WHERE d.status='open' AND d.close_at<=? ORDER BY d.id LIMIT 50").all(now());
    for (const d of due) {
      if (d.kind === 'quick' || cfgN('auto_settle_regular')) {
        const r = await settleDraw(d.id, { actor: 'system' });
        out.settled.push({ draw_id: d.id, issue: d.issue, orders: r.settled_orders });
        const g = gameById(d.game_id); if (g && g.enabled) currentDraw(g); // 开下一期（含自动守号）
      } else {
        db.prepare("UPDATE lot_draws SET status='closed' WHERE id=? AND status='open'").run(d.id);
        out.closed.push(d.id);
        const g = gameById(d.game_id); if (g && g.enabled) currentDraw(g);
      }
    }
  } finally { dueRunning = false; }
  return out;
}
if (process.env.LOT1183_NO_LOOP !== '1') {
  const timer = setInterval(() => { runDue().catch(e => console.error('lot runDue', e.message)); }, 1000);
  if (timer.unref) timer.unref();
}

/* ---------- 刮刮乐 / 即开 ---------- */
function pickTier(tiers) {
  const list = (Array.isArray(tiers) ? tiers : []).filter(t => Number(t.weight) > 0);
  const total = list.reduce((a, t) => a + Number(t.weight), 0);
  if (!total) return 0;
  let r = cryptoUnit() * total; /* fix1302 刮刮乐奖档 crypto 随机 */
  for (const t of list) { r -= Number(t.weight); if (r < 0) return Math.max(0, Math.round(Number(t.prize_cents) || 0)); }
  return 0;
}
function scratchCells(prizeCents) {
  const pool = [200, 500, 1000, 2000, 5000, 10000, 50000, 100000];
  const cells = [];
  if (prizeCents > 0) {
    for (let i = 0; i < 3; i++) cells.push({ amount_cents: prizeCents, win: true });
    const others = pool.filter(x => x !== prizeCents);
    const counts = {};
    while (cells.length < 9) {
      const x = others[Math.floor(Math.random() * others.length)];
      if ((counts[x] || 0) >= 2) continue;
      counts[x] = (counts[x] || 0) + 1;
      cells.push({ amount_cents: x, win: false });
    }
  } else {
    const counts = {};
    while (cells.length < 9) {
      const x = pool[Math.floor(Math.random() * pool.length)];
      if ((counts[x] || 0) >= 2) continue;
      counts[x] = (counts[x] || 0) + 1;
      cells.push({ amount_cents: x, win: false });
    }
  }
  return shuffle(cells);
}
function buyScratch(uid, body, req) {
  const s = body.scratch_id ? db.prepare('SELECT * FROM lot_scratch WHERE id=?').get(Number(body.scratch_id))
    : db.prepare('SELECT * FROM lot_scratch WHERE code=?').get(String(body.code || body.scratch_code || 'scratch10'));
  if (!s) throw err('刮刮乐不存在', 404);
  if (!s.enabled || !cfgN('enabled')) throw err('该刮刮乐已停售');
  const countRaw = body.count == null || body.count === '' ? 1 : require('../utils/validate').strictInt(body.count);
  if (countRaw === null || countRaw < 1 || countRaw > 10000) throw err('购买张数不合法（单笔最多 10000 张）'); /* fix1302 旧上限 1000 万张：单请求循环发卡可打爆服务/账本，降至 1 万 */
  const count = countRaw; /* fix1299 负数/类型错位不静默变 1 张扣款 */
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) {
    /* 幂等前缀精确匹配（substr），不用 LIKE：idem 含 %/_ 通配符不得匹配他人/他单卡片 */
    const prefix = idem + '#';
    const hit = db.prepare('SELECT * FROM lot_scratch_cards WHERE user_id=? AND substr(idem_key,1,length(?))=? ORDER BY id')
      .all(uid, prefix, prefix);
    if (hit.length) { const r = { cards: hit.map(cardView), idempotent: true, amount_cents: s.price_cents * hit.length }; finalizeLot(req, r); return r; }
  }
  const amount = s.price_cents * count;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw err('购买金额不合法');
  rateCheck(uid); checkLimits(uid, amount, 0);
  const cards = []; const orderNo=genOrderNo('GG'); let paySource='wallet'; let result;
  withTxn(() => {
    const dec = db.prepare('UPDATE lot_scratch SET stock=stock-?,updated_at=? WHERE id=? AND stock>=?').run(count, now(), s.id, count);
    if (!dec.changes) throw err('库存不足，仅剩 ' + s.stock + ' 张');
    paySource=payAndDebit(uid, amount, req, '刮刮乐 ' + s.name + ' x' + count + '（虚拟模拟）',orderNo,'scratch_order',orderNo);
    for (let i = 0; i < count; i++) {
      const prize = pickTier(J(s.prize_config, []));
      const ticketNo='GG'+new Date().toISOString().slice(2,10).replace(/-/g,'')+crypto.randomBytes(6).toString('hex').toUpperCase();
      const info = db.prepare(`INSERT INTO lot_scratch_cards(user_id,scratch_id,cells,prize_cents,status,idem_key,created_at,ticket_no,anti_code,order_no,pay_source)
        VALUES(?,?,?,?,'bought',?,?,?,?,?,?)`).run(uid, s.id, JSON.stringify(scratchCells(prize)), prize,
        idem ? idem + '#' + i : '', now(), ticketNo, antiCode(ticketNo,uid,s.id), orderNo, paySource);
      cards.push(db.prepare('SELECT * FROM lot_scratch_cards WHERE id=?').get(Number(info.lastInsertRowid)));
    }
    ledger(uid, 'scratch_buy', -amount, { order_no:orderNo, note: '刮刮乐 ' + s.name + ' x' + count+' 订单'+orderNo });
    const after = db.prepare('SELECT * FROM lot_scratch WHERE id=?').get(s.id);
    result = { cards: cards.map(cardView), order_no:orderNo, pay_source:paySource, lot_account:acctView(uid), amount_cents: amount, stock_after: after.stock };
    finalizeLot(req, result); /* fix1299 扣库存+扣款+发卡+幂等结果同事务 */
  });
  return result;
}
function revealScratch(uid, cardId) {
  let out;
  withTxn(() => {
    const c = /^\d+$/.test(String(cardId)) ? db.prepare('SELECT * FROM lot_scratch_cards WHERE id=? AND user_id=?').get(Number(cardId), uid)
      : db.prepare('SELECT * FROM lot_scratch_cards WHERE ticket_no=? AND user_id=?').get(String(cardId), uid);
    if (!c) throw err('刮刮乐卡不存在', 404);
    if(!verifyAnti(c)) throw err('刮刮乐防伪校验失败，票面无效',403);
    if (c.status === 'revealed') { out = { card: cardView(c), already_revealed: true }; return; }
    const claim = db.prepare("UPDATE lot_scratch_cards SET status='revealed',revealed_at=? WHERE id=? AND status='bought'").run(now(), c.id);
    if (!claim.changes) throw err('该卡已刮开');
    const t = taxCalc(c.prize_cents);
    if (t.tax_cents > 0) taxMod.recordTax(uid, 'lottery', 'lot1183:scratch:' + c.id, t.gross_cents, t.tax_cents, t.tax_rate_bp);
    db.prepare('UPDATE lot_scratch_cards SET tax_cents=?,net_cents=? WHERE id=?').run(t.tax_cents, t.net_cents, c.id);
    if (t.net_cents > 0) {
      wallet.credit(uid, t.net_cents, 'lottery1183_scratch_prize', 0, String(c.id),
        '刮刮乐中奖 税前¥' + (t.gross_cents / 100).toFixed(2) + ' 税¥' + (t.tax_cents / 100).toFixed(2) + ' 税后¥' + (t.net_cents / 100).toFixed(2));
      ledger(uid, 'scratch_prize', t.net_cents, { gross: t.gross_cents, tax: t.tax_cents, net: t.net_cents, order_no:c.order_no||'', note: '刮刮乐 '+c.ticket_no+' 刮开税后自动入钱包' });
    } else ledger(uid, 'scratch_lost', 0, { order_no:c.order_no||'', note: '刮刮乐 '+c.ticket_no+' 未中奖' });
    out = { card: cardView(db.prepare('SELECT * FROM lot_scratch_cards WHERE id=?').get(c.id)),
      gross_cents: t.gross_cents, tax_cents: t.tax_cents, net_cents: t.net_cents };
  });
  return out;
}
function drawInstant(uid, body, req) {
  const a = body.instant_id ? db.prepare('SELECT * FROM lot_instant WHERE id=?').get(Number(body.instant_id))
    : db.prepare('SELECT * FROM lot_instant WHERE code=?').get(String(body.code || body.instant_code || 'instant1'));
  if (!a) throw err('即开活动不存在', 404);
  if (!a.enabled || !cfgN('enabled')) throw err('该活动已结束');
  if (a.starts_at && now() < a.starts_at) throw err('活动未开始');
  if (a.ends_at && now() > a.ends_at) throw err('活动已结束');
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) { const hit = db.prepare('SELECT * FROM lot_orders WHERE user_id=? AND idem_key=?').get(uid, idem);
    if (hit) { const r = { order: orderView(hit), idempotent: true, gross_cents: hit.prize_cents, tax_cents: hit.tax_cents, net_cents: hit.net_cents }; finalizeLot(req, r); return r; } }
  rateCheck(uid); checkLimits(uid, a.price_cents, 0);
  if (a.price_cents <= 0) { // 免费即开每人每天限 3 次，防多账号无限刷
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const used = db.prepare("SELECT COUNT(*) c FROM lot_orders WHERE user_id=? AND play_type='instant' AND amount_cents<=0 AND created_at>=?").get(uid, dayStart.getTime()).c;
    if (used >= 3) throw err('今日免费抽奖次数已用完，明天再来');
  }
  let order, t; const orderNo=genOrderNo('JK'); let paySource=a.price_cents>0?'wallet':'free'; let result;
  withTxn(() => {
    if (a.stock >= 0) {
      const dec = db.prepare('UPDATE lot_instant SET stock=stock-1,updated_at=? WHERE id=? AND stock>0').run(now(), a.id);
      if (!dec.changes) throw err('活动名额已抽完');
    }
    if (a.price_cents > 0) paySource=payAndDebit(uid, a.price_cents, req, '即开抽奖 ' + a.name + '（虚拟模拟）',orderNo,'order',orderNo);
    const prize = pickTier(J(a.prize_config, []));
    t = taxCalc(prize);
    order = insertOrder({ user_id: uid, game_id: 0, draw_id: 0, issue: a.code, play_type: 'instant',
      picks: { instant_id: a.id, instant_code: a.code }, notes: 1, multiple: 1, amount_cents: a.price_cents, idem_key: idem, order_no:orderNo, pay_source:paySource });
    db.prepare(`UPDATE lot_orders SET status=?,prize_level=?,prize_cents=?,tax_cents=?,net_cents=?,result=?,settled_at=? WHERE id=?`)
      .run(prize > 0 ? 'won' : 'lost', prize > 0 ? 1 : 0, t.gross_cents, t.tax_cents, t.net_cents,
        JSON.stringify({ instant_code: a.code }), now(), order.id);
    if (t.tax_cents > 0) taxMod.recordTax(uid, 'lottery', 'lot1183:instant:' + order.id, t.gross_cents, t.tax_cents, t.tax_rate_bp);
    ledger(uid, 'instant_buy', -a.price_cents, { order_id: order.id, order_no:orderNo, note: '即开抽奖 ' + a.name+' 订单'+orderNo });
    if (t.net_cents > 0) {
      wallet.credit(uid, t.net_cents, 'lottery1183_instant_prize', 0, String(order.id),
        '即开中奖 税前¥' + (t.gross_cents / 100).toFixed(2) + ' 税¥' + (t.tax_cents / 100).toFixed(2) + ' 税后¥' + (t.net_cents / 100).toFixed(2));
      ledger(uid, 'instant_prize', t.net_cents, { gross: t.gross_cents, tax: t.tax_cents, net: t.net_cents, order_id: order.id, note: '即开抽奖入钱包' });
    }
    order = db.prepare('SELECT * FROM lot_orders WHERE id=?').get(order.id);
    result = { order: orderView(order), order_no:orderNo, pay_source:paySource, lot_account:acctView(uid), gross_cents: t.gross_cents, tax_cents: t.tax_cents, net_cents: t.net_cents, won: t.gross_cents > 0 };
    finalizeLot(req, result); /* fix1299 同事务 */
  });
  return result;
}

/* ---------- 用户接口 ---------- */
const router = express.Router();
const { idemMiddleware } = require('../utils/idempotency1289'); /* v1.23.57 彩票指纹 */ router.use(auth);
const ok = (res, d) => res.json(lotOkBody(d)); /* fix1299 与事务内 finalize 同体 */
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message, pay_code: e.pay_code || undefined,
  code2: e.code2 || undefined, return_rate: e.return_rate, return_rate_min: e.return_rate_min, return_rate_max: e.return_rate_max });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || 50, 1, 200, 50);

router.get('/state', wrap(req => {
  const games = db.prepare('SELECT * FROM lot_games WHERE enabled=1 ORDER BY id').all().map(gameView);
  const w = wallet.walletOf(req.userId);
  const blessing = db.prepare("SELECT * FROM lot_blessings WHERE kind='blessing' AND enabled=1 ORDER BY RANDOM() LIMIT 1").get();
  return { wallet_cents: w.balance_cents, wallet_yuan: w.balance_cents / 100, lot_account: acctView(req.userId), games,
    scratch: db.prepare('SELECT * FROM lot_scratch WHERE enabled=1 ORDER BY id').all().map(s => scratchView(s)),
    instant: db.prepare('SELECT * FROM lot_instant WHERE enabled=1 ORDER BY id').all().map(instantView),
    config: publicCfg(), blessing: blessing || null,
    pending_orders: db.prepare("SELECT COUNT(*) c FROM lot_orders WHERE user_id=? AND status='pending'").get(req.userId).c,
    recent_draws: db.prepare("SELECT * FROM lot_draws WHERE status='settled' ORDER BY id DESC LIMIT 10").all().map(drawView) };
}));
router.get('/games', wrap(req => ({ items: db.prepare('SELECT * FROM lot_games ORDER BY id').all()
  .filter(g => g.enabled || req.query.all).map(gameView), config: publicCfg() })));
router.get('/draws', wrap(req => {
  let rows;
  if (req.query.game_code || req.query.code) {
    const g = resolveGame(req.query);
    rows = db.prepare('SELECT * FROM lot_draws WHERE game_id=? ORDER BY id DESC LIMIT ?').all(g.id, limitQ(req));
  } else rows = db.prepare('SELECT * FROM lot_draws ORDER BY id DESC LIMIT ?').all(limitQ(req));
  return { items: rows.map(drawView) };
}));
router.get('/orders', wrap(req => {
  const st = String(req.query.status || '');
  const rows = st
    ? db.prepare('SELECT * FROM lot_orders WHERE user_id=? AND status=? ORDER BY id DESC LIMIT ?').all(req.userId, st, limitQ(req))
    : db.prepare('SELECT * FROM lot_orders WHERE user_id=? ORDER BY id DESC LIMIT ?').all(req.userId, limitQ(req));
  return { items: rows.map(orderView) };
}));
router.get('/ledger', wrap(req => ({ items: db.prepare('SELECT * FROM lot_ledger WHERE user_id=? ORDER BY id DESC LIMIT ?')
  .all(req.userId, limitQ(req)) })));
router.get('/keep', wrap(req => ({ items: db.prepare('SELECT * FROM lot_keep WHERE user_id=? ORDER BY id DESC').all(req.userId).map(keepView) })));
router.get('/hebuy', wrap(req => {
  const rows = req.query.mine
    ? db.prepare('SELECT DISTINCT h.* FROM lot_hebuy h LEFT JOIN lot_hebuy_sub s ON s.hebuy_id=h.id WHERE h.creator_id=? OR s.user_id=? ORDER BY h.id DESC LIMIT ?').all(req.userId, req.userId, limitQ(req))
    : db.prepare("SELECT * FROM lot_hebuy WHERE status IN ('open','full','formed') ORDER BY id DESC LIMIT ?").all(limitQ(req));
  return { items: rows.map(h => hebuyView(h, db.prepare('SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? ORDER BY id').all(h.id))) };
}));
router.get('/scratch', wrap(req => ({
  items: db.prepare('SELECT * FROM lot_scratch ORDER BY id').all().filter(s => s.enabled || req.query.all).map(s => scratchView(s)),
  /* v1.23.7 未刮/已刮分离：刮完立即从 my_cards 消失，进 history */
  my_cards: db.prepare("SELECT * FROM lot_scratch_cards WHERE user_id=? AND status='bought' ORDER BY id DESC LIMIT ?").all(req.userId, limitQ(req)).map(cardView),
  history: db.prepare("SELECT * FROM lot_scratch_cards WHERE user_id=? AND status='revealed' ORDER BY revealed_at DESC,id DESC LIMIT ?").all(req.userId, limitQ(req)).map(cardView),
  lot_account: acctView(req.userId) })));
router.get('/instant', wrap(req => ({ items: db.prepare('SELECT * FROM lot_instant ORDER BY id').all()
  .filter(a => a.enabled || req.query.all).map(instantView) })));
router.get('/blessings', wrap(req => ({ items: db.prepare("SELECT * FROM lot_blessings WHERE kind='blessing' AND enabled=1 ORDER BY id DESC LIMIT ?")
  .all(limitQ(req)), announce: cfgJSON('announce', null) })));

router.get('/account', wrap(req => ({ lot_account: acctView(req.userId),
  items: db.prepare('SELECT * FROM lot_account_ledger WHERE user_id=? ORDER BY id DESC LIMIT ?').all(req.userId, limitQ(req)) })));
router.post('/account/recharge', idemMiddleware('lot-acct:recharge'), wrap(req => {
  const b=req.body||{}; const amount=require('../utils/validate').amountCents(b.amount_cents,1000000000000000);
  if(!amount) throw err('充值金额不合法，请输入大于 0 的整数分金额'); /* fix1299 类型错位/负数/小数不静默取整 */
  const idem=String(b.idem_key||b.idempotency_key||req.headers['idempotency-key']||'').slice(0,64);
  if(idem){const hit=db.prepare('SELECT * FROM lot_account_ledger WHERE user_id=? AND idem_key=?').get(req.userId,idem);
    if(hit&&(hit.type!=='recharge'||hit.amount_cents!==amount))throw err('幂等键已用于不同参数，请刷新后重试',409);
    if(hit){const r={lot_account:acctView(req.userId),order_no:hit.order_no,idempotent:true};finalizeLot(req,r);return r;}}
  const orderNo=genOrderNo('CZ'); let result;
  { const pw=wallet.verifyPayAuth(req.userId,amount,req,{allowExempt:false});
    if(!pw.ok)throw Object.assign(err(pw.msg||'支付密码不正确'),{pay_code:pw.code}); } /* fix1288 验密在事务外，失败计数不被回滚 */
  withTxn(()=>{
    if(!wallet.debit(req.userId,amount,'lottery_account_recharge',0,orderNo,'充值彩票账户 '+orderNo))
      throw err(wallet.debitFailMsg(req.userId,amount,'lottery_account_recharge'));
    const after=acctCredit(req.userId,amount,orderNo,'recharge','钱包充值彩票账户',idem,'recharge',orderNo);
    ledger(req.userId,'account_recharge',amount,{order_no:orderNo,note:'充值彩票账户 '+orderNo});
    result={lot_account:acctView(req.userId),balance_cents:after,order_no:orderNo,amount_cents:amount};
    finalizeLot(req,result); /* fix1299 钱包扣款+彩票账户入账+幂等结果同事务 */});
  return result;
}));
router.post('/account/withdraw', idemMiddleware('lot-acct:withdraw'), wrap(req => {
  const b=req.body||{}; const amount=require('../utils/validate').amountCents(b.amount_cents,1000000000000000);
  if(!amount) throw err('提取金额不合法，请输入大于 0 的整数分金额');
  const idem=String(b.idem_key||b.idempotency_key||req.headers['idempotency-key']||'').slice(0,64);
  if(idem){const hit=db.prepare('SELECT * FROM lot_account_ledger WHERE user_id=? AND idem_key=?').get(req.userId,idem);
    if(hit&&(hit.type!=='withdraw'||hit.amount_cents!==-amount))throw err('幂等键已用于不同参数，请刷新后重试',409);
    if(hit){const r={lot_account:acctView(req.userId),order_no:hit.order_no,idempotent:true};finalizeLot(req,r);return r;}}
  const orderNo=genOrderNo('TX'); let result;
  { const pw=wallet.verifyPayAuth(req.userId,amount,req,{allowExempt:false});
    if(!pw.ok)throw Object.assign(err(pw.msg||'支付密码不正确'),{pay_code:pw.code}); }
  withTxn(()=>{
    const a=acctOf(req.userId); if(a.balance_cents<amount)throw err('彩票账户余额不足');
    const upd=db.prepare('UPDATE lot_account SET balance_cents=balance_cents-?,updated_at=? WHERE user_id=? AND balance_cents>=?').run(amount,now(),req.userId,amount);
    if(!upd.changes)throw err('彩票账户余额不足'); const after=acctOf(req.userId).balance_cents;
    acctLedger(req.userId,orderNo,'withdraw',-amount,after,'withdraw',orderNo,'提取回钱包',idem);
    wallet.credit(req.userId,amount,'lottery_account_withdraw',0,orderNo,'彩票账户提取回钱包 '+orderNo);
    ledger(req.userId,'account_withdraw',-amount,{order_no:orderNo,note:'彩票账户提取回钱包 '+orderNo});
    result={lot_account:acctView(req.userId),balance_cents:after,order_no:orderNo,amount_cents:amount};
    finalizeLot(req,result); /* fix1299 同事务 */});
  return result;
}));
router.post('/buy', idemMiddleware(req=>'lot-buy:'+req.path), wrap(req => buyNumbers(req.userId, req.body || {}, req)));
router.post('/quickpick', wrap(req => {
  const game = resolveGame(req.body || {});
  if (game.kind === 'guess') throw err('竞猜赛事不支持机选号码');
  const count = clampInt((req.body || {}).count || 1, 1, 20, 1);
  const items = Array.from({ length: count }, () => randomPicks(game));
  return { game_code: game.code, items, picks: items[0] };
}));
router.post('/guess', idemMiddleware(req=>'lot-guess:'+req.path), wrap(req => buyGuess(req.userId, req.body || {}, req)));
router.post('/keep', wrap(req => {
  const body = req.body || {};
  if (body.id) { // 更新守号开关（自动守号/启用）
    const k = db.prepare('SELECT * FROM lot_keep WHERE id=? AND user_id=?').get(Number(body.id), req.userId);
    if (!k) throw err('守号不存在', 404);
    if (body.auto && !k.auto) { const pw = wallet.checkPayPw(req.userId, String(body.pay_password || '')); if (!pw.ok) throw Object.assign(err('开启自动守号需验证支付密码：' + (pw.msg || '')), { pay_code: pw.code }); } /* fix1297 自动扣款授权验密 */
    db.prepare('UPDATE lot_keep SET auto=?,enabled=?,updated_at=? WHERE id=?').run(
      body.auto != null ? (body.auto ? 1 : 0) : k.auto,
      body.enabled != null ? (body.enabled ? 1 : 0) : k.enabled, now(), k.id);
    return { keep: keepView(db.prepare('SELECT * FROM lot_keep WHERE id=?').get(k.id)) };
  }
  const game = resolveGame(body);
  if (game.kind === 'guess') throw err('竞猜赛事不支持守号');
  let picks, playType;
  if (body.quickpick || (!body.picks && !body.front && !body.red && !body.reds && !body.bankers && !body.dan_reds && !body.dan)) { picks = randomPicks(game); playType = 'single'; }
  else { const n = normalizePicks(game, body); picks = n.picks; playType = n.play_type; }
  const notes = calcNotes(game, picks, playType);
  const multiple = clampInt(body.multiple || 1, 1, cfgN('max_multiple') || 100, 1);
  /* fix1302 新建即开自动守号与更新开启同口径验支付密码（旧版新建 auto 免验，
     可绕过更新路径的验密直接授权自动扣款） */
  if (body.auto) { const pw = wallet.checkPayPw(req.userId, String(body.pay_password || '')); if (!pw.ok) throw Object.assign(err('开启自动守号需验证支付密码：' + (pw.msg || '')), { pay_code: pw.code }); }
  const info = db.prepare(`INSERT INTO lot_keep(user_id,game_id,picks,play_type,notes,multiple,append,auto,enabled,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,1,?,?)`).run(req.userId, game.id, JSON.stringify(picks), playType, notes, multiple,
    body.append ? 1 : 0, body.auto ? 1 : 0, now(), now());
  return { keep: keepView(db.prepare('SELECT * FROM lot_keep WHERE id=?').get(Number(info.lastInsertRowid))) };
}));
router.post('/keep/:id/buy', idemMiddleware(req=>'lot-keep-buy:'+req.path), wrap(req => {
  const k = db.prepare('SELECT * FROM lot_keep WHERE id=? AND user_id=?').get(Number(req.params.id), req.userId);
  if (!k) throw err('守号不存在', 404);
  const r = buyNumbers(req.userId, { game_id: k.game_id, picks: J(k.picks, {}), play_type: k.play_type,
    multiple: k.multiple, append: !!k.append, idem_key: (req.body || {}).idem_key || (req.body || {}).idempotency_key || req.headers['idempotency-key'] }, req, { keep_id: k.id });
  db.prepare('UPDATE lot_keep SET last_draw_id=?,updated_at=? WHERE id=?').run(r.order.draw_id, now(), k.id);
  return r;
}));
router.post('/hebuy', idemMiddleware(req=>'lot-hebuy:'+req.path), wrap(req => {
  const body = req.body || {};
  const game = resolveGame(body);
  if (game.kind === 'guess') throw err('竞猜赛事不支持合买');
  if (!game.enabled || !cfgN('enabled')) throw err('该彩种已暂停销售');
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) { const hit = db.prepare('SELECT * FROM lot_hebuy WHERE creator_id=? AND idem_key=?').get(req.userId, idem);
    if (hit) { const r = { hebuy: hebuyView(hit), idempotent: true }; finalizeLot(req, r); return r; } }
  let picks, playType;
  if (body.quickpick || (!body.picks && !body.front && !body.red && !body.reds && !body.bankers && !body.dan_reds && !body.dan)) { picks = randomPicks(game); playType = 'single'; }
  else { const n = normalizePicks(game, body); picks = n.picks; playType = n.play_type; }
  const notes = calcNotes(game, picks, playType);
  if (!notes || notes > cfgN('max_notes')) throw err('注数不合法或超过上限');
  const multiple = clampInt(body.multiple || 1, 1, cfgN('max_multiple') || 100, 1);
  const append = !!(body.append || body.additional);
  const total = ticketAmount(game, notes, multiple, append);
  const totalShares = clampInt(body.total_shares || body.shares_total || 10, 1, 100000, 10);
  if (total % totalShares !== 0) throw err('总金额 ¥' + (total / 100).toFixed(2) + ' 不能被 ' + totalShares + ' 份整除，请调整份数/倍数');
  const sharePrice = total / totalShares;
  const ownShares = clampInt(body.own_shares || body.my_shares || 1, 1, totalShares, 1);
  const guaranteeShares = clampInt(body.guarantee_shares || 0, 0, totalShares - ownShares, 0);
  const draw = currentDraw(game);
  rateCheck(req.userId); checkLimits(req.userId, (ownShares + guaranteeShares) * sharePrice, draw.id);
  let h, result;
  withTxn(() => {
    const paySource = payAndDebit(req.userId, (ownShares + guaranteeShares) * sharePrice, req, '发起合买 ' + game.name + ' ' + draw.issue + '（含保底）', genOrderNo('HB'),'hebuy','');
    const info = db.prepare(`INSERT INTO lot_hebuy(creator_id,game_id,draw_id,issue,picks,play_type,notes,multiple,append,
      total_cents,total_shares,share_price_cents,guarantee_shares,guarantee_held_cents,sold_shares,status,idem_key,created_at,pay_source)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?,?)`).run(req.userId, game.id, draw.id, draw.issue,
      JSON.stringify(picks), playType, notes, multiple, append ? 1 : 0, total, totalShares, sharePrice,
      guaranteeShares, guaranteeShares * sharePrice, ownShares, idem, now(), paySource); /* fix1299 真实来源落库 */
    h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(Number(info.lastInsertRowid));
    db.prepare(`INSERT INTO lot_hebuy_sub(hebuy_id,user_id,shares,amount_cents,kind,status,created_at,pay_source)
      VALUES(?,?,?,?,'creator','paid',?,?)`).run(h.id, req.userId, ownShares, ownShares * sharePrice, now(), paySource);
    ledger(req.userId, 'hebuy_create', -(ownShares + guaranteeShares) * sharePrice,
      { game_id: game.id, draw_id: draw.id, note: '发起合买 自购' + ownShares + '份 保底' + guaranteeShares + '份·' + paySource });
    if (h.sold_shares >= h.total_shares) formHebuy(h, false); /* fix1299 成团并入同一事务(嵌套savepoint) */
    h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(h.id);
    result = { hebuy: hebuyView(h, db.prepare('SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? ORDER BY id').all(h.id)) };
    finalizeLot(req, result);
  });
  return result;
}));
router.post('/hebuy/:id/join', idemMiddleware(req=>'lot-hebuy-join:'+req.path), wrap(req => {
  const body = req.body || {};
  const idem = String(body.idem_key || body.idempotency_key || '').slice(0, 64);
  if (idem) { const hit = db.prepare('SELECT * FROM lot_hebuy_sub WHERE user_id=? AND idem_key=?').get(req.userId, idem);
    if (hit) { const r = { sub: hit, hebuy: hebuyView(db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(hit.hebuy_id)), idempotent: true }; finalizeLot(req, r); return r; } }
  const sharesRaw = body.shares == null || body.shares === '' ? 1 : require('../utils/validate').strictInt(body.shares);
  if (sharesRaw === null || sharesRaw < 1 || sharesRaw > 100000) throw err('认购份数不合法');
  const shares = sharesRaw;
  let h, sub, result;
  withTxn(() => {
    h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(Number(req.params.id));
    if (!h) throw err('合买不存在', 404);
    if (!['open', 'full'].includes(h.status)) throw err('该合买已截止或已成团');
    const draw = drawById(h.draw_id);
    if (!draw || draw.status !== 'open' || draw.close_at <= now()) throw err('该期已截止销售');
    if (h.sold_shares + shares > h.total_shares) throw err('份额不足，仅剩 ' + (h.total_shares - h.sold_shares) + ' 份');
    const amount = shares * h.share_price_cents;
    rateCheck(req.userId); checkLimits(req.userId, amount, h.draw_id);
    const paySource = payAndDebit(req.userId, amount, req, '参与合买 ' + shares + '份（虚拟模拟）', genOrderNo('HB'),'hebuy_join',String(h.id));
    const upd = db.prepare('UPDATE lot_hebuy SET sold_shares=sold_shares+? WHERE id=? AND sold_shares+?<=total_shares').run(shares, h.id, shares);
    if (!upd.changes) throw err('份额已被抢完');
    const info = db.prepare(`INSERT INTO lot_hebuy_sub(hebuy_id,user_id,shares,amount_cents,kind,status,idem_key,created_at,pay_source)
      VALUES(?,?,?,?,'join','paid',?,?,?)`).run(h.id, req.userId, shares, amount, idem, now(), paySource); /* fix1299 真实来源 */
    sub = db.prepare('SELECT * FROM lot_hebuy_sub WHERE id=?').get(Number(info.lastInsertRowid));
    ledger(req.userId, 'hebuy_join', -amount, { game_id: h.game_id, draw_id: h.draw_id, note: '合买认购 ' + shares + '份·' + paySource });
    h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(h.id);
    if (h.sold_shares >= h.total_shares) formHebuy(h, false);
    h = db.prepare('SELECT * FROM lot_hebuy WHERE id=?').get(h.id);
    result = { sub, hebuy: hebuyView(h, db.prepare('SELECT * FROM lot_hebuy_sub WHERE hebuy_id=? ORDER BY id').all(h.id)) };
    finalizeLot(req, result); /* fix1299 扣款+认购+成团+幂等结果同事务 */
  });
  return result;
}));
router.post('/scratch/buy', idemMiddleware(req=>'lot-scratch-buy:'+req.path), wrap(req => buyScratch(req.userId, req.body || {}, req)));
router.post('/scratch/batch/reveal', wrap(req => {
  let ids = Array.isArray((req.body || {}).ids) ? req.body.ids.slice(0, 200) : [];
  if ((req.body||{}).all) ids=db.prepare("SELECT id FROM lot_scratch_cards WHERE user_id=? AND status='bought' ORDER BY id LIMIT 200").all(req.userId).map(r=>r.id);
  if (!ids.length) throw err('没有可刮开的刮刮乐');
  const items = ids.map(id => { try { return revealScratch(req.userId, id); } catch (e) { return { id, error: e.message }; } });
  const okItems=items.filter(x=>!x.error);
  return { items, count:okItems.length, won_count:okItems.filter(x=>(x.net_cents||0)>0).length,
    gross_cents:items.reduce((a,x)=>a+(x.gross_cents||0),0),
    net_cents: items.reduce((a, x) => a + (x.net_cents || 0), 0),
    remaining: db.prepare("SELECT COUNT(*) c FROM lot_scratch_cards WHERE user_id=? AND status='bought'").get(req.userId).c };
}));
router.post('/scratch/:id/reveal', wrap(req => revealScratch(req.userId, req.params.id)));
router.post('/instant/draw', idemMiddleware(req=>'lot-instant:'+req.path), wrap(req => drawInstant(req.userId, req.body || {}, req)));

/* ---------- 后台接口（adminAuth + lottery 权限，仿 trade118；全部审计） ---------- */
const admin = express.Router(); admin.use(adminAuth);
admin.use((req, res, next) => hasPerm(req.admin, 'lottery') ? next() : res.status(403).json({ code: 403, msg: '无彩票管理权限' }));
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'lottery1183', (out && (out.id || (out.draw && out.draw.id) || (out.order && out.order.id))) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'lottery1183_' + action, 'lottery1183', 0, { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };

admin.get('/overview', awrap('overview', req => {
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const agg = db.prepare(`SELECT COUNT(*) orders, COALESCE(SUM(amount_cents),0) sales,
    COALESCE(SUM(prize_cents),0) prize, COALESCE(SUM(tax_cents),0) tax, COALESCE(SUM(net_cents),0) net,
    SUM(CASE WHEN status='won' THEN 1 ELSE 0 END) won FROM lot_orders WHERE status<>'refunded'`).get();
  const today = db.prepare(`SELECT COUNT(*) orders, COALESCE(SUM(amount_cents),0) sales FROM lot_orders
    WHERE created_at>=? AND status<>'refunded'`).get(dayStart.getTime());
  return { totals: agg, today, config: publicCfg(), weights: weightTable(null),
    games: db.prepare('SELECT * FROM lot_games ORDER BY id').all().map(gameView),
    scratch: db.prepare('SELECT * FROM lot_scratch ORDER BY id').all().map(s => scratchView(s)),
    instant: db.prepare('SELECT * FROM lot_instant ORDER BY id').all().map(instantView),
    recent_draws: db.prepare('SELECT * FROM lot_draws ORDER BY id DESC LIMIT 20').all().map(drawView),
    pending_orders: db.prepare("SELECT COUNT(*) c FROM lot_orders WHERE status='pending'").get().c,
    open_hebuy: db.prepare("SELECT COUNT(*) c FROM lot_hebuy WHERE status IN ('open','full')").get().c };
}));
admin.get('/orders', awrap('orders', req => {
  const where = [], args = [];
  if (req.query.user_id) { where.push('user_id=?'); args.push(Number(req.query.user_id)); }
  if (req.query.status) { where.push('status=?'); args.push(String(req.query.status)); }
  if (req.query.draw_id) { where.push('draw_id=?'); args.push(Number(req.query.draw_id)); }
  if (req.query.game_code) { const g = gameByCode(req.query.game_code); where.push('game_id=?'); args.push(g ? g.id : -1); }
  if (req.query.order_no || req.query.q) { where.push('order_no LIKE ?'); args.push('%'+String(req.query.order_no||req.query.q)+'%'); }
  if (req.query.pay_source) { where.push('pay_source=?'); args.push(String(req.query.pay_source)); }
  const rows = db.prepare('SELECT * FROM lot_orders' + (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY id DESC LIMIT ?').all(...args, limitQ(req));
  return { items: rows.map(orderView) };
}));
admin.get('/order-lookup', awrap('order_lookup', req => {
  const q=String(req.query.order_no||req.query.q||'').trim(); if(!q)throw err('请输入订单号');
  const orders=db.prepare('SELECT * FROM lot_orders WHERE order_no LIKE ? ORDER BY id DESC LIMIT 50').all('%'+q+'%').map(orderView);
  const cards=db.prepare('SELECT * FROM lot_scratch_cards WHERE order_no LIKE ? OR ticket_no LIKE ? ORDER BY id DESC LIMIT 100').all('%'+q+'%','%'+q+'%').map(cardView);
  const acct=db.prepare('SELECT * FROM lot_account_ledger WHERE order_no LIKE ? ORDER BY id DESC LIMIT 100').all('%'+q+'%');
  const led=db.prepare('SELECT * FROM lot_ledger WHERE order_no LIKE ? ORDER BY id DESC LIMIT 100').all('%'+q+'%');
  return {order_no:q,orders,scratch_cards:cards,account_ledger:acct,ledger:led};
}));
admin.get('/scratch-card', awrap('scratch_card', req => {
  const q=String(req.query.ticket_no||req.query.q||req.query.id||'').trim(); if(!q)throw err('请输入票号');
  const c=/^\d+$/.test(q)?db.prepare('SELECT * FROM lot_scratch_cards WHERE id=?').get(Number(q))
    :db.prepare('SELECT * FROM lot_scratch_cards WHERE ticket_no=?').get(q);
  if(!c)throw err('刮刮乐票不存在',404);
  return {card:cardView(c),anti_valid:verifyAnti(c),
    account_ledger:db.prepare('SELECT * FROM lot_account_ledger WHERE order_no=? ORDER BY id').all(c.order_no||''),
    ledger:db.prepare('SELECT * FROM lot_ledger WHERE order_no=? ORDER BY id').all(c.order_no||'')};
}));
admin.get('/audit', awrap('audit', req => ({ items: db.prepare('SELECT * FROM lot_audit ORDER BY id DESC LIMIT ?')
  .all(limitQ(req)).map(r => ({ ...r, detail: J(r.detail, {}) })), immutable: true, note: '干预审计不可修改、不可删除（数据库触发器拦截）' })));
admin.get('/report', awrap('report', req => {
  const byGame = db.prepare(`SELECT g.code,g.name,COUNT(o.id) orders,COALESCE(SUM(o.amount_cents),0) sales_cents,
    COALESCE(SUM(o.prize_cents),0) prize_cents,COALESCE(SUM(o.tax_cents),0) tax_cents,COALESCE(SUM(o.net_cents),0) net_cents
    FROM lot_games g LEFT JOIN lot_orders o ON o.game_id=g.id AND o.status<>'refunded' GROUP BY g.id`).all();
  const byDay = db.prepare(`SELECT date(created_at/1000,'unixepoch','localtime') day,COUNT(*) orders,
    COALESCE(SUM(amount_cents),0) sales_cents,COALESCE(SUM(prize_cents),0) prize_cents,COALESCE(SUM(tax_cents),0) tax_cents
    FROM lot_orders WHERE status<>'refunded' GROUP BY day ORDER BY day DESC LIMIT 30`).all();
  const byLevel = db.prepare(`SELECT prize_level,COUNT(*) c,COALESCE(SUM(prize_cents),0) prize_cents,COALESCE(SUM(tax_cents),0) tax_cents
    FROM lot_orders WHERE status='won' GROUP BY prize_level ORDER BY prize_level`).all();
  const poolLedger = db.prepare("SELECT * FROM lot_ledger WHERE user_id=0 ORDER BY id DESC LIMIT 50").all();
  const scratch = db.prepare(`SELECT s.code,s.name,s.stock,COUNT(c.id) cards,COALESCE(SUM(c.prize_cents),0) prize_cents
    FROM lot_scratch s LEFT JOIN lot_scratch_cards c ON c.scratch_id=s.id GROUP BY s.id`).all();
  return { by_game: byGame, by_day: byDay, by_level: byLevel, pool_ledger: poolLedger, scratch, config: publicCfg() };
}));

admin.post('/game', awrap('game', req => {
  const b = req.body || {};
  const code = String(b.code || '').trim();
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(code)) throw err('彩种 code 不合法');
  const old = gameByCode(code);
  const cfg = { ...(old ? J(old.config, {}) : {}), ...(b.config || {}) };
  if (b.matches) cfg.matches = b.matches;
  if (b.weights) cfg.weights = b.weights;
  if (b.desc != null) cfg.desc = String(b.desc).slice(0, 100);
  const row = {
    name: String(b.name || (old && old.name) || code).slice(0, 40),
    kind: ['numbers', 'quick', 'guess'].includes(b.kind) ? b.kind : (old ? old.kind : 'numbers'),
    front_pool: clampInt(b.front_pool != null ? b.front_pool : old && old.front_pool, 0, 100, 33),
    front_pick: clampInt(b.front_pick != null ? b.front_pick : old && old.front_pick, 0, 20, 6),
    back_pool: clampInt(b.back_pool != null ? b.back_pool : old && old.back_pool, 0, 100, 16),
    back_pick: clampInt(b.back_pick != null ? b.back_pick : old && old.back_pick, 0, 10, 1),
    price_cents: clampInt(b.price_cents != null ? b.price_cents : old && old.price_cents, 0, 1000000, 200),
    enabled: b.enabled != null ? (b.enabled ? 1 : 0) : (old ? old.enabled : 1),
    draw_interval_sec: clampInt(b.draw_interval_sec != null ? b.draw_interval_sec : old && old.draw_interval_sec, 5, 604800, 86400),
    pool_mode: ['fixed', 'float'].includes(b.pool_mode) ? b.pool_mode : (old ? old.pool_mode : 'float'),
    pool_base_cents: clampInt(b.pool_base_cents != null ? b.pool_base_cents : old && old.pool_base_cents, 0, 1e15, 0),
  };
  /* 返奖率护栏：启用中的数字彩/快速彩保存前按拟保存的售价+奖表回算，超 30%–85% 拒绝不落库；
   * 竞猜返奖率由 guess_return_bp 决定（/config 保存时校验），此处不重复。停用保存允许（止血）。 */
  if (row.enabled && row.kind !== 'guess') {
    if (!(row.price_cents > 0)) throw err('返奖率护栏拒绝保存：启用中的付费彩种售价须大于 0（返奖率须在 30%–85% 之间），本次配置未生效。');
    const proposed = { code, kind: row.kind, front_pool: row.front_pool, front_pick: row.front_pick,
      back_pool: row.back_pool, back_pick: row.back_pick, price_cents: row.price_cents,
      config: JSON.stringify(cfg) };
    rtpGuard.assertReturnRate('彩种「' + row.name + '」', expectedReturn(proposed, prizeTable(proposed)));
  }
  if (old) {
    db.prepare(`UPDATE lot_games SET name=?,kind=?,front_pool=?,front_pick=?,back_pool=?,back_pick=?,price_cents=?,
      enabled=?,draw_interval_sec=?,pool_mode=?,pool_base_cents=?,config=?,updated_at=? WHERE id=?`)
      .run(row.name, row.kind, row.front_pool, row.front_pick, row.back_pool, row.back_pick, row.price_cents,
        row.enabled, row.draw_interval_sec, row.pool_mode, row.pool_base_cents, JSON.stringify(cfg), now(), old.id);
    if (row.pool_mode === 'fixed') db.prepare('UPDATE lot_games SET pool_cents=pool_base_cents WHERE id=?').run(old.id);
  } else {
    db.prepare(`INSERT INTO lot_games(code,name,kind,front_pool,front_pick,back_pool,back_pick,price_cents,enabled,
      draw_interval_sec,pool_mode,pool_cents,pool_base_cents,config,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(code, row.name, row.kind, row.front_pool, row.front_pick,
      row.back_pool, row.back_pick, row.price_cents, row.enabled, row.draw_interval_sec, row.pool_mode,
      row.pool_base_cents, row.pool_base_cents, JSON.stringify(cfg), now(), now());
  }
  const gv = gameView(gameByCode(code));
  return { game: gv, return_rate: gv.return_rate, return_rate_min: rtpGuard.RTP_MIN, return_rate_max: rtpGuard.RTP_MAX };
}));
admin.post('/prize-config', awrap('prize_config', req => {
  const b = req.body || {};
  /* 奖表按彩种存（game_code 缺省 ssq）；旧全局奖表已废弃。保存前回算返奖率，
     统一护栏 30%–85%：超界拒绝保存并明确报错（不再只是 warning）。 */
  const game = b.game_id ? (gameById(b.game_id) || resolveGame({ game_code: b.game_id }))
    : resolveGame({ game_code: b.game_code || b.code || 'ssq' });
  const cur = { ...prizeTable(game) };
  if (b.prizes_cents) for (const [k, v] of Object.entries(b.prizes_cents))
    if (/^[1-9]$/.test(k)) cur[k] = clampInt(v, 0, 1e13, 0);
  if (b.prizes_yuan) for (const [k, v] of Object.entries(b.prizes_yuan))
    if (/^[1-9]$/.test(k)) cur[k] = Math.max(0, Math.round(Number(v) * 100) || 0);
  /* 返奖率护栏：落库（含税率）前回算拟保存奖表，超 30%–85% 拒绝，旧配置保持不变 */
  if (game.enabled && game.kind !== 'guess')
    rtpGuard.assertReturnRate('彩种「' + game.name + '」奖表', expectedReturn(game, cur));
  if (b.prizes_cents || b.prizes_yuan) {
    const c = J(game.config, {}); c.prizes_cents = cur;
    db.prepare('UPDATE lot_games SET config=?,updated_at=? WHERE id=?').run(JSON.stringify(c), now(), game.id);
  }
  if (b.tax_rate_bp != null) taxMod.setTaxRateBp(clampInt(b.tax_rate_bp, 0, 10000, 2000));
  const g2 = gameById(game.id); const rate = expectedReturn(g2);
  return { game_code: g2.code, prizes_cents: prizeTable(g2), weights: weightTable(g2),
    return_rate: rate, return_rate_min: rtpGuard.RTP_MIN, return_rate_max: rtpGuard.RTP_MAX,
    note: 'weights 为真实组合概率公示，结算按全期统一开奖号，不再按权重逐单抽奖级',
    config: publicCfg() };
}));
admin.post('/config', awrap('config', req => {
  const b = req.body || {};
  /* 竞猜返奖率护栏：guess_return_bp 直接就是返奖率，须在 3000–8500bp（30%–85%），
   * 超界明确拒绝（不再静默钳到 7500），且在应用任何配置项之前校验、整批不生效。 */
  if (b.guess_return_bp != null) {
    const bp = Number(b.guess_return_bp);
    if (!Number.isFinite(bp)) throw err('返奖率护栏拒绝保存：竞猜返奖率 guess_return_bp 不是有效数字，本次配置未生效。');
    rtpGuard.assertReturnRate('竞猜赛事（guess_return_bp=' + Math.round(bp) + '）', bp / 10000);
  }
  const applied = {};
  for (const k of Object.keys(CFG_DEFAULTS)) {
    if (b[k] != null) { setCfg(k, k === 'guess_return_bp'
      ? Math.round(Number(b[k])) : clampInt(b[k], 0, 1e12, CFG_DEFAULTS[k])); applied[k] = cfgN(k); }
  }
  if (b.weights) { const cur = { ...weightTable(null) };
    for (const [k, v] of Object.entries(b.weights)) if (/^[0-9]$/.test(k)) cur[k] = Math.max(0, Number(v) || 0);
    setCfg('weights', cur); applied.weights = cur; }
  return { applied, config: publicCfg(), weights: weightTable(null) };
}));
function resolveDraw(body) {
  body = body || {};
  if (body.draw_id) { const d = drawById(body.draw_id); if (!d) throw err('期次不存在', 404); return d; }
  const g = resolveGame(body);
  const d = db.prepare("SELECT * FROM lot_draws WHERE game_id=? AND status IN ('open','closed','settling') ORDER BY id DESC LIMIT 1").get(g.id)
    || currentDraw(g);
  if (!d) throw err('没有可操作的期次', 404);
  return d;
}
admin.post('/draw/manual', awrap('draw_manual', async req => {
  const b = req.body || {};
  const draw = resolveDraw(b);
  const game = gameById(draw.game_id);
  let manualWin = null;
  if (game.kind !== 'guess') {
    const front = uniqNums(b.winning_front || b.front || [], game.front_pool, '开奖前区');
    const back = game.back_pick ? uniqNums(b.winning_back || b.back || [], game.back_pool, '开奖后区') : [];
    if (front.length !== game.front_pick) throw err('开奖前区须录入 ' + game.front_pick + ' 个号码');
    if (back.length !== game.back_pick) throw err('开奖后区须录入 ' + game.back_pick + ' 个号码');
    manualWin = { front, back };
    const existF = J(draw.winning_front, []);
    if (existF.length && JSON.stringify(existF) !== JSON.stringify(front)) {
      const settled = db.prepare("SELECT COUNT(*) c FROM lot_orders WHERE draw_id=? AND status IN ('won','lost')").get(draw.id).c;
      if (settled) throw err('该期已有 ' + settled + ' 单按统一开奖号结算，不能再改开奖号');
    }
    db.prepare("UPDATE lot_draws SET winning_front=?,winning_back=?,status=CASE WHEN status='open' THEN 'closed' ELSE status END WHERE id=?")
      .run(JSON.stringify(front), JSON.stringify(back), draw.id);
  }
  const matchResults = b.match_results || null;
  if (matchResults) {
    const cur = J(draw.result, {}); cur.match_results = matchResults;
    db.prepare("UPDATE lot_draws SET result=?,status=CASE WHEN status='open' THEN 'closed' ELSE status END WHERE id=?")
      .run(JSON.stringify(cur), draw.id);
  }
  audit('admin:' + req.admin.id, 'draw_manual_input', 'draw', draw.id, { manualWin, matchResults });
  if (b.settle === false) return { draw: drawView(drawById(draw.id)), settled: false };
  const out = await settleDraw(draw.id, { manualWin, matchResults, actor: 'admin:' + req.admin.id });
  return { ...out, results: undefined };
}));
admin.post('/draw/settle', awrap('draw_settle', async req => {
  const b = req.body || {};
  if (b.all) { // 一键结算全部待结算期次
    const draws = db.prepare("SELECT id FROM lot_draws WHERE (status IN ('open','closed') AND close_at<=?) OR status='settling' ORDER BY id LIMIT 100").all(now());
    const items = [];
    for (const d of draws) items.push(await settleDraw(d.id, { actor: 'admin:' + req.admin.id, recover: !!(b.recover || b.force) }));
    return { settled_draws: items.length, items: items.map(x => ({ draw: x.draw, settled_orders: x.settled_orders, totals: x.totals })) };
  }
  const draw = resolveDraw(b);
  if (b.mode === 'manual' && !J(draw.winning_front, []).length && !J(draw.result, {}).match_results)
    throw err('手动模式须先用 /draw/manual 录入开奖号码');
  const out = await settleDraw(draw.id, { actor: 'admin:' + req.admin.id, recover: !!(b.recover || b.force) });
  return { ...out, results: b.include_results ? out.results : undefined };
}));
admin.post('/draw/refund', awrap('draw_refund', req => refundDraw(resolveDraw(req.body || {}).id, 'admin:' + req.admin.id)));
admin.post('/order/force', awrap('order_force', async req => {
  const b = req.body || {};
  const o = db.prepare('SELECT * FROM lot_orders WHERE id=?').get(Number(b.order_id || b.id));
  if (!o) throw err('订单不存在', 404);
  const level = clampInt(b.level != null ? b.level : b.prize_level, 0, 9, -1);
  if (level < 0) throw err('奖级须为 0-9（0=不中奖）');
  if (o.status !== 'pending') throw err('订单已结算/退款，不能再指定奖级');
  db.prepare('UPDATE lot_orders SET forced_level=? WHERE id=?').run(level, o.id);
  audit('admin:' + req.admin.id, 'order_force_level', 'order', o.id, { user_id: o.user_id, level, issue: o.issue });
  let settled = null;
  if (b.settle_now) settled = settleOrder(db.prepare('SELECT * FROM lot_orders WHERE id=?').get(o.id), {});
  return { order: orderView(db.prepare('SELECT * FROM lot_orders WHERE id=?').get(o.id)), forced_level: level, settled };
}));
admin.post('/user-limit', awrap('user_limit', req => {
  const b = req.body || {};
  const uid = Number(b.user_id);
  if (!uid) throw err('请提供 user_id');
  const cur = userLimit(uid);
  for (const k of ['daily_limit_cents', 'period_limit_cents', 'big_cap_count'])
    if (b[k] != null) cur[k] = clampInt(b[k], 0, 1e12, 0);
  if (b.clear) { db.prepare('DELETE FROM site_settings WHERE key=?').run('lot1183_userlimit_' + uid); return { user_id: uid, limit: {} }; }
  setCfg('userlimit_' + uid, cur);
  audit('admin:' + req.admin.id, 'user_limit', 'user', uid, cur);
  return { user_id: uid, limit: cur, recent_big: bigPrizeCount(uid) };
}));
admin.post('/pool', awrap('pool', req => {
  const b = req.body || {};
  const game = resolveGame(b);
  if (b.pool_mode && ['fixed', 'float'].includes(b.pool_mode))
    db.prepare('UPDATE lot_games SET pool_mode=?,updated_at=? WHERE id=?').run(b.pool_mode, now(), game.id);
  if (b.pool_base_cents != null)
    db.prepare('UPDATE lot_games SET pool_base_cents=?,updated_at=? WHERE id=?').run(clampInt(b.pool_base_cents, 0, 1e15, 0), now(), game.id);
  const inject = Math.round(Number(b.amount_cents || b.inject_cents || 0));
  if (inject) {
    db.prepare('UPDATE lot_games SET pool_cents=MAX(0,pool_cents+?),updated_at=? WHERE id=?').run(inject, now(), game.id);
    ledger(0, 'pool_inject', inject, { game_id: game.id, note: '后台奖池注入/调整' });
    audit('admin:' + req.admin.id, 'pool_inject', 'game', game.id, { amount_cents: inject });
  }
  const g = gameById(game.id);
  if (g.pool_mode === 'fixed' && b.pool_base_cents != null)
    db.prepare('UPDATE lot_games SET pool_cents=pool_base_cents WHERE id=?').run(g.id);
  return { game: gameView(gameById(game.id)) };
}));
admin.post('/scratch', awrap('scratch_admin', req => {
  const b = req.body || {};
  const code = String(b.code || '').trim();
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(code)) throw err('刮刮乐 code 不合法');
  const old = db.prepare('SELECT * FROM lot_scratch WHERE code=?').get(code);
  const tiers = b.prize_config || b.prize_tiers || (old ? J(old.prize_config, []) : []);
  /* 返奖率护栏：启用中的刮刮乐保存前回算（售价/奖级权重任一改动都算），超 30%–85% 拒绝不落库 */
  const sPrice = clampInt(b.price_cents != null ? b.price_cents : old && old.price_cents, 0, 1000000, old ? old.price_cents : 1000);
  const sEnabled = b.enabled != null ? (b.enabled ? 1 : 0) : (old ? old.enabled : 1);
  if (sEnabled) {
    if (!(sPrice > 0)) throw err('返奖率护栏拒绝保存：启用中的刮刮乐售价须大于 0（返奖率须在 30%–85% 之间；免费刮刮乐会无限刷奖），本次配置未生效。');
    rtpGuard.assertReturnRate('刮刮乐「' + String(b.name || (old && old.name) || code) + '」', tierReturn(tiers, sPrice));
  }
  if (old) {
    let stock = old.stock;
    if (b.stock != null) stock = clampInt(b.stock, 0, 10000000, stock);
    if (b.add_stock != null) stock += clampInt(b.add_stock, 0, 10000000, 0);
    db.prepare('UPDATE lot_scratch SET name=?,price_cents=?,stock=?,total_stock=MAX(total_stock,?),prize_config=?,enabled=?,updated_at=? WHERE id=?')
      .run(String(b.name || old.name).slice(0, 40), clampInt(b.price_cents != null ? b.price_cents : old.price_cents, 0, 1000000, old.price_cents),
        stock, stock, JSON.stringify(tiers), b.enabled != null ? (b.enabled ? 1 : 0) : old.enabled, now(), old.id);
  } else {
    const stock = clampInt(b.stock != null ? b.stock : b.add_stock, 0, 10000000, 100);
    db.prepare(`INSERT INTO lot_scratch(code,name,price_cents,stock,total_stock,prize_config,enabled,created_at,updated_at)
      VALUES(?,?,?,?,?,?,1,?,?)`).run(code, String(b.name || code).slice(0, 40),
      clampInt(b.price_cents, 0, 1000000, 1000), stock, stock, JSON.stringify(tiers), now(), now());
  }
  const sv = scratchView(db.prepare('SELECT * FROM lot_scratch WHERE code=?').get(code));
  return { scratch: sv, return_rate: tierReturn(sv.prize_tiers, sv.price_cents),
    return_rate_min: rtpGuard.RTP_MIN, return_rate_max: rtpGuard.RTP_MAX };
}));
admin.post('/instant', awrap('instant_admin', req => {
  const b = req.body || {};
  const code = String(b.code || '').trim();
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(code)) throw err('即开活动 code 不合法');
  const old = db.prepare('SELECT * FROM lot_instant WHERE code=?').get(code);
  const tiers = b.prize_config || b.prize_tiers || (old ? J(old.prize_config, []) : []);
  /* 返奖率护栏：启用中的付费即开保存前回算，超 30%–85% 拒绝不落库；
   * 售价 0 的免费即开（如每日祝福抽奖，每人每天限 3 次）不套护栏，靠次数上限防刷。 */
  const iPrice = clampInt(b.price_cents != null ? b.price_cents : old && old.price_cents, 0, 1000000, old ? old.price_cents : 100);
  const iEnabled = b.enabled != null ? (b.enabled ? 1 : 0) : (old ? old.enabled : 1);
  if (iEnabled && iPrice > 0)
    rtpGuard.assertReturnRate('即开抽奖「' + String(b.name || (old && old.name) || code) + '」', tierReturn(tiers, iPrice));
  if (old) {
    db.prepare('UPDATE lot_instant SET name=?,price_cents=?,stock=?,prize_config=?,enabled=?,starts_at=?,ends_at=?,updated_at=? WHERE id=?')
      .run(String(b.name || old.name).slice(0, 40), clampInt(b.price_cents != null ? b.price_cents : old.price_cents, 0, 1000000, old.price_cents),
        b.stock != null ? clampInt(b.stock, -1, 10000000, old.stock) : old.stock, JSON.stringify(tiers),
        b.enabled != null ? (b.enabled ? 1 : 0) : old.enabled,
        b.starts_at != null ? Number(b.starts_at) || 0 : old.starts_at,
        b.ends_at != null ? Number(b.ends_at) || 0 : old.ends_at, now(), old.id);
  } else {
    db.prepare(`INSERT INTO lot_instant(code,name,price_cents,stock,prize_config,enabled,starts_at,ends_at,created_at,updated_at)
      VALUES(?,?,?,?,?,1,?,?,?,?)`).run(code, String(b.name || code).slice(0, 40),
      clampInt(b.price_cents, 0, 1000000, 100), b.stock != null ? clampInt(b.stock, -1, 10000000, -1) : -1,
      JSON.stringify(tiers), Number(b.starts_at) || 0, Number(b.ends_at) || 0, now(), now());
  }
  const iv = instantView(db.prepare('SELECT * FROM lot_instant WHERE code=?').get(code));
  return { instant: iv, return_rate: tierReturn(iv.prize_tiers, iv.price_cents),
    return_rate_min: rtpGuard.RTP_MIN, return_rate_max: rtpGuard.RTP_MAX };
}));
admin.post('/blessing', awrap('blessing', req => {
  const b = req.body || {};
  if (b.id && b.enabled != null) {
    db.prepare('UPDATE lot_blessings SET enabled=? WHERE id=?').run(b.enabled ? 1 : 0, Number(b.id));
    return { blessing: db.prepare('SELECT * FROM lot_blessings WHERE id=?').get(Number(b.id)) };
  }
  if (!String(b.body || b.title || '').trim()) throw err('祝福语不能为空');
  const info = db.prepare("INSERT INTO lot_blessings(kind,title,body,author,enabled,created_at) VALUES('blessing',?,?,?,1,?)")
    .run(String(b.title || '祝福').slice(0, 60), String(b.body || '').slice(0, 300), String(b.author || '站长').slice(0, 40), now());
  return { blessing: db.prepare('SELECT * FROM lot_blessings WHERE id=?').get(Number(info.lastInsertRowid)) };
}));
admin.post('/announce', awrap('announce', req => {
  const b = req.body || {};
  const ann = { title: String(b.title || '彩票公告').slice(0, 80), body: String(b.body || '').slice(0, 500), at: now() };
  setCfg('announce', ann);
  db.prepare("INSERT INTO lot_blessings(kind,title,body,author,enabled,created_at) VALUES('announce',?,?,?,1,?)")
    .run(ann.title, ann.body, '站长', now());
  return { announce: ann };
}));

module.exports = { userRouter: router, adminRouter: admin, runDue, settleDraw, refundDraw,
  _test: { comb, calcNotes, normalizePicks, levelFromMatch, canonicalMatch, taxCalc, pickLevel, reverseWin,
    calcPrize, settleOrder, settleDraw, refundDraw, formHebuy, buyNumbers, buyGuess, buyScratch, revealScratch,
    drawInstant, processAutoKeep, runDue, currentDraw, createDraw, gameByCode, prizeTable, weightTable,
    publicCfg, cfgN, setCfg, scratchCells, acctView, verifyAnti, antiCode, genOrderNo, DEFAULT_WEIGHTS, DEFAULT_PRIZES_CENTS,
    DEFAULT_PRIZES_BY_CODE, SCRATCH_TIERS_10, INSTANT_TIERS, scratchTiersFor, expectedReturn, tierReturn, rtpGuard,
    levelProbabilities, ensureDrawWin, guessMatches, drawGuessResults, applyBigCap, bigPrizeCount, ticketAmount, randomPicks } };
