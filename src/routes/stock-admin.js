/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (27) 管理后台API（挂载 /admin/api/stock27，需 stock 权限）：
行情总览 / 股票库管理 / 整股或整板块控盘（全站同价）/ 交易参数 / 用户持仓订单 / 打新分红 / 机器人管控 / 任务状态。
红线：控盘只作用于整只股票或整个板块（stock_bias），不存在按用户改价；改资金/强平/冻结全部写审计日志（admin_logs 哈希链）。 */
const express = require('express');
const db = require('../db');
const { adminAuth, hasPerm} = require('../middleware/admin-auth');
const { writeLog} = require('../utils/admin-log');
const market = require('../utils/market');
const T = require('../utils/stock-trade');
const stock2 = require('./stock2');

const router = express.Router();
router.use(adminAuth);
router.use((req, res, next) => {
if (hasPerm(req.admin, 'stock')) return next(); /* hasPerm 对站长恒真 */
return res.status(403).json({ code: 403, msg: require('../middleware/admin-auth').permDeniedMsg('stock'), perm: 'stock'});
});
const ok = (res, data, msg) => res.json({ code: 0, msg: msg || 'ok', data});
const SETTING_KEYS = ['s2_commission_bp', 's2_stamp_bp', 's2_transfer_bp', 's2_short_fee_on', 's2_short_commission_bp', 's2_short_transfer_bp', 's2_lot_a', 's2_lot_us', 's2_lot_hk', 's2_t_mode', 's2_lev_max', 's2_lev_maint_bp', 's2_lev_rate_bp_day', 's2_batch_max', 's2_sw_trade', 's2_sw_market', 's2_sw_leverage', 's2_sw_short', 's2_sw_ipo', 's2_sw_dividend', 's2_sw_limit', 's2_sw_bot', 'stock_amp_pct', 's2_bot_max_capital_cents', 's2_bot_freq_steady', 's2_bot_freq_balanced', 's2_bot_freq_aggressive', 's2_bot_freq_dca', 's2_bot_freq_rotation', 's2_bot_on_steady', 's2_bot_on_balanced', 's2_bot_on_aggressive', 's2_bot_on_dca', 's2_bot_on_rotation'];

router.get('/overview', (req, res) => {
const S = T.tradeSettings();
const dayStart = Date.now() - (Date.now() % 86400000);
let up = 0, down = 0, flat = 0, turnover = 0;
const stride = Math.max(1, Math.floor(market.STOCKS.length / 300));
for (let i = 0; i < market.STOCKS.length; i += stride) { const q = market.quote(market.STOCKS[i]); if (q.change_pct > 0.05) up++; else if (q.change_pct < -0.05) down++; else flat++; turnover += q.turnover_cents;}
const todayTrades = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount_cents),0) a FROM stock_trades WHERE created_at>?').get(dayStart);
const liq = db.prepare("SELECT COUNT(*) c FROM stock_trades WHERE side='liquidate' AND created_at>?").get(dayStart);
const bots = db.prepare("SELECT COUNT(*) c FROM stock_bots WHERE status='running'").get();
const marginTotals = {
accounts: db.prepare('SELECT COUNT(*) c FROM stock_accounts').get().c,
cash_cents: db.prepare('SELECT COALESCE(SUM(cash_cents),0) s FROM stock_accounts').get().s,
debt_cents: db.prepare('SELECT COALESCE(SUM(debt_cents),0) s FROM stock_accounts').get().s,
occupied_cents: db.prepare('SELECT COALESCE(SUM(margin_cents),0) s FROM stock_holdings WHERE shares>0').get().s,
ledger_rows: (() => { try { return db.prepare('SELECT COUNT(*) c FROM stock_margin_ledger').get().c; } catch { return 0; } })(),
};
ok(res, {
margin: marginTotals,
total_stocks: market.STOCKS.length, up, down, flat, sample_turnover_cents: turnover,
today_trades: todayTrades.c, today_amount_cents: todayTrades.a, today_liquidations: liq.c,
running_bots: bots.c, settings: S, bot: stock2.botSettings(), patrol: stock2.patrolState, week_seed: market.weekSeed(),
switches: S.sw,
});
});
const SETTING_RANGES = { s2_lev_max: [1, 20], s2_lev_maint_bp: [1, 10000], s2_commission_bp: [0, 1000], s2_stamp_bp: [0, 1000], s2_transfer_bp: [0, 1000], s2_short_fee_on: [0, 1], s2_short_commission_bp: [-1, 1000], s2_short_transfer_bp: [-1, 1000], s2_lev_rate_bp_day: [0, 10000], s2_batch_max: [0, 100000] };
router.post('/settings', (req, res) => {
const body = req.body || {};
const changed = {};
for (const k of SETTING_KEYS) if (body[k]!== undefined) {
if (k === 's2_t_mode') { const v = String(body[k]); if (!['T0', 'T1'].includes(v)) return res.status(400).json({ code: 400, msg: 's2_t_mode 须为 T0 或 T1'}); T.setSetting(k, v); changed[k] = v; continue; } // 配置驱动：站长后台可切 T0/T1（上一轮强制 T1 已作废）
const range = SETTING_RANGES[k];
if (range) { const v = Number(body[k]); if (!Number.isFinite(v) || v < range[0] || v > range[1]) return res.status(400).json({ code: 400, msg: k + ' 须在 ' + range[0] + '-' + range[1] + ' 之间'}); }
T.setSetting(k, body[k]); changed[k] = body[k];}
if (!Object.keys(changed).length) return res.status(400).json({ code: 400, msg: '没有可保存的参数'});
writeLog(req.admin.id, 'stock27_settings', 'stock', 0, changed, req.ip);
ok(res, { settings: T.tradeSettings(), bot: stock2.botSettings()});
});
/* 控盘：key = 市场:代码 或 SECTOR:板块；mode: up/down（漂移）/ fixed（指定价，含横盘）/ suspend（停牌）/ clear */
router.post('/control', (req, res) => {
/* (28) ⑨ 批量控盘人脸核验：录入过人脸的管理员须持 admin ticket */
{ const g = require('./face').adminFaceGate(req); if (g.required && !g.ok) return res.status(403).json({ code: 'FACE_REQUIRED', msg: '控盘操作需先完成管理员人脸核验' }); }
const key = String(req.body.key || '').trim();
const mode = String(req.body.mode || '');
if (!key) return res.status(400).json({ code: 400, msg: '需要股票键或 SECTOR:板块名'});
if (!key.startsWith('SECTOR:') &&!market.byCode[key] && key!== 'GOLD') return res.status(404).json({ code: 404, msg: '股票不存在'});
if (mode === 'clear') {
db.prepare('DELETE FROM stock_bias WHERE code=?').run(key);
writeLog(req.admin.id, 'stock27_control_clear', 'stock', 0, { key}, req.ip);
return ok(res, { key, mode: ''});
}
if (!['up', 'down', 'fixed', 'suspend'].includes(mode)) return res.status(400).json({ code: 400, msg: '控盘模式不对'});
const drift = mode === 'up'? Math.abs(Math.floor(Number(req.body.drift_bp) || 300)): mode === 'down'? -Math.abs(Math.floor(Number(req.body.drift_bp) || 300)): 0;
let fixed = Math.floor(Number(req.body.fixed_cents) || 0);
if (mode === 'fixed' && fixed <= 0) {
// 横盘：固定在当前价
const st = key.startsWith('SECTOR:')? market.STOCKS.find(s => s.sector === key.slice(7)): market.byCode[key];
if (!st) return res.status(400).json({ code: 400, msg: '板块为空'});
fixed = market.quote(st).price_cents;
}
db.prepare('INSERT INTO stock_bias(code, drift_bp, limit_pct, since, updated_at, mode, fixed_cents) VALUES (?,?,?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET drift_bp=excluded.drift_bp, since=excluded.since, updated_at=excluded.updated_at, mode=excluded.mode, fixed_cents=excluded.fixed_cents')
.run(key, drift, Number(req.body.limit_pct) || 0, Date.now(), Date.now(), mode, fixed);
writeLog(req.admin.id, 'stock27_control', 'stock', 0, { key, mode, drift_bp: drift, fixed_cents: fixed}, req.ip);
ok(res, { key, mode, drift_bp: drift, fixed_cents: fixed});
});
router.get('/stocks', (req, res) => {
const kw = String(req.query.q || '').toLowerCase(), mkt = String(req.query.market || '');
const page = Math.max(1, Number(req.query.page) || 1), size = Math.min(100, Math.max(1, Number(req.query.size) || 30));
let list = market.STOCKS;
if (mkt) list = list.filter(s => s.market === mkt);
if (kw) list = list.filter(s => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw));
const total = list.length;
ok(res, { total, page, items: list.slice((page - 1) * size, page * size).map(s => { const q = market.quote(s); const b = db.prepare('SELECT * FROM stock_bias WHERE code=?').get(s.market + ':' + s.code); return {...q, key: s.market + ':' + s.code, custom:!!s.custom, control: b? { mode: b.mode, drift_bp: b.drift_bp, fixed_cents: b.fixed_cents}: null};})});
});
router.post('/stocks', (req, res) => {
const { code, name, market: mkt, sector, base_cents} = req.body || {};
if (!code ||!name || !['A', 'US', 'HK'].includes(mkt)) return res.status(400).json({ code: 400, msg: '代码/名称/市场必填'});
if (market.byCode[mkt + ':' + code]) return res.status(400).json({ code: 400, msg: '该标的已存在'});
const row = { code: String(code), market: mkt, name: String(name), sector: String(sector || '科技'), base_cents: Math.max(10, Math.floor(Number(base_cents) || 1000))};
db.prepare('INSERT INTO stock_custom(code, market, name, sector, base_cents, created_at) VALUES (?,?,?,?,?,?)').run(row.code, row.market, row.name, row.sector, row.base_cents, Date.now());
market.addCustomStock(row);
writeLog(req.admin.id, 'stock27_add_stock', 'stock', 0, row, req.ip);
ok(res, row);
});
router.post('/stocks/import', (req, res) => {
const rows = Array.isArray(req.body.rows)? req.body.rows: [];
let added = 0, skipped = 0;
for (const r of rows.slice(0, 500)) {
if (!r.code ||!r.name || !['A', 'US', 'HK'].includes(r.market)) { skipped++; continue;}
if (market.byCode[r.market + ':' + r.code]) { skipped++; continue;}
const row = { code: String(r.code), market: r.market, name: String(r.name), sector: String(r.sector || '科技'), base_cents: Math.max(10, Math.floor(Number(r.base_cents) || 1000))};
db.prepare('INSERT OR IGNORE INTO stock_custom(code, market, name, sector, base_cents, created_at) VALUES (?,?,?,?,?,?)').run(row.code, row.market, row.name, row.sector, row.base_cents, Date.now());
market.addCustomStock(row); added++;
}
writeLog(req.admin.id, 'stock27_import', 'stock', 0, { added, skipped}, req.ip);
ok(res, { added, skipped});
});
router.delete('/stocks/:key', (req, res) => {
const st = market.byCode[req.params.key];
if (!st) return res.status(404).json({ code: 404, msg: '股票不存在'});
if (!st.custom) return res.status(400).json({ code: 400, msg: '内置标的不可删除（可停牌）'});
db.prepare('DELETE FROM stock_custom WHERE market=? AND code=?').run(st.market, st.code);
const i = market.STOCKS.indexOf(st); if (i >= 0) market.STOCKS.splice(i, 1);
delete market.byCode[req.params.key];
writeLog(req.admin.id, 'stock27_del_stock', 'stock', 0, { key: req.params.key}, req.ip);
ok(res, { key: req.params.key});
});
router.get('/positions', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = Math.min(100, Math.max(1, Number(req.query.size) || 30));
const total = db.prepare('SELECT COUNT(*) c FROM stock_holdings WHERE shares>0').get().c;
const rows = db.prepare('SELECT h.*, u.username, u.account FROM stock_holdings h LEFT JOIN users u ON u.id=h.user_id WHERE h.shares>0 ORDER BY h.id DESC LIMIT? OFFSET?').all(size, (page - 1) * size)
.map(h => { const st = T.findStock(h.code_key); const q = st? market.quote(st): null; return {...h, name: st? st.name: h.code_key, price_cents: q? q.price_cents: 0, pnl_cents: q? (q.price_cents - h.avg_cost_cents) * h.shares: 0, sellable: T.sellableOf(h.user_id, h)};});
ok(res, { total, page, items: rows});
});
router.get('/orders', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = Math.min(100, Math.max(1, Number(req.query.size) || 30));
const uid = Number(req.query.uid) || 0;
const total = db.prepare('SELECT COUNT(*) c FROM stock_trades' + (uid? ' WHERE user_id=?': '')).get(...(uid? [uid]: [])).c;
const rows = db.prepare('SELECT t.*, u.username FROM stock_trades t LEFT JOIN users u ON u.id=t.user_id' + (uid? ' WHERE t.user_id=?': '') + ' ORDER BY t.id DESC LIMIT? OFFSET?').all(...(uid? [uid, size, (page - 1) * size]: [size, (page - 1) * size]));
ok(res, { total, page, items: rows});
});
/* 保证金流水查询：?uid=&type=&page=&size=（全部用户或单用户） */
router.get('/margin-ledger', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = Math.min(100, Math.max(1, Number(req.query.size) || 30));
const uid = Number(req.query.uid) || 0, type = String(req.query.type || '');
const cond = [], args = [];
if (uid) { cond.push('l.user_id=?'); args.push(uid); }
if (type) { cond.push('l.type=?'); args.push(type); }
const where = cond.length ? ' WHERE ' + cond.join(' AND ') : '';
const total = db.prepare('SELECT COUNT(*) c FROM stock_margin_ledger l' + where).get(...args).c;
const rows = db.prepare('SELECT l.*, u.username, u.account FROM stock_margin_ledger l LEFT JOIN users u ON u.id=l.user_id' + where + ' ORDER BY l.id DESC LIMIT ? OFFSET ?').all(...args, size, (page - 1) * size);
ok(res, { total, page, items: rows, summary: uid ? T.marginSummary(uid) : null });
});
/* 强平记录查询：?uid=&page=&size= */
router.get('/liquidations', (req, res) => {
const page = Math.max(1, Number(req.query.page) || 1), size = Math.min(100, Math.max(1, Number(req.query.size) || 30));
const uid = Number(req.query.uid) || 0;
const where = " WHERE t.side='liquidate'" + (uid ? ' AND t.user_id=?' : '');
const args = uid ? [uid] : [];
const total = db.prepare('SELECT COUNT(*) c FROM stock_trades t' + where).get(...args).c;
const rows = db.prepare('SELECT t.*, u.username, u.account FROM stock_trades t LEFT JOIN users u ON u.id=t.user_id' + where + ' ORDER BY t.id DESC LIMIT ? OFFSET ?').all(...args, size, (page - 1) * size);
ok(res, { total, page, items: rows });
});
router.post('/user-action', (req, res) => {
const uid = Number(req.body.uid) || 0;
const action = String(req.body.action || '');
const acc = T.accountOf(uid);
if (!acc) return res.status(404).json({ code: 404, msg: '该用户未开户'});
if (action === 'freeze_trade') db.prepare('UPDATE stock_accounts SET trade_frozen=1 WHERE user_id=?').run(uid);
else if (action === 'unfreeze_trade') db.prepare('UPDATE stock_accounts SET trade_frozen=0 WHERE user_id=?').run(uid);
else if (action === 'adjust_cash') {
const delta = Math.floor(Number(req.body.delta_cents) || 0);
if (!delta) return res.status(400).json({ code: 400, msg: '调整金额不能为 0'});
try {
T.withTxn(() => {
const pre = T.accountOf(uid);
const info = db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents+? WHERE user_id=? AND cash_cents+?>=0').run(delta, uid, delta);
if (!info.changes) throw T.bizError('调整后保证金现金不能为负（当前可用 ¥' + (pre.cash_cents / 100).toFixed(2) + '）');
T.ledger(uid, [{ type: 'admin_adjust', amount_cents: delta, note: '管理员调整保证金现金' }], { pre, ref_type: 'admin', ref_id: req.admin.id });
stock2.notify(uid, `管理员已调整你的股票账户资金 ${delta >= 0? '+': ''}¥${(delta / 100).toFixed(2)}`);
});
} catch (e) { if (e.biz) return res.status(400).json({ code: 400, msg: e.payload.msg }); throw e; }
} else if (action === 'force_liquidate') {
let n = 0;
T.withTxn(() => {
for (const h of db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND leverage>1 AND shares>0').all(uid)) {
const _st = T.findStock(h.code_key); const r = T.liquidateHolding(uid, h.id, { note: '管理员强制平仓', creditPenalty: false, alertText: '⚠️ 管理员已对你的 ' + (_st ? _st.name : h.code_key) + ' 杠杆仓位执行强制平仓，剩余保证金已退回保证金现金（不足部分记负余额）' });
if (r) n++;
}
try { for (const sh of db.prepare('SELECT * FROM stock_shorts WHERE user_id=?').all(uid)) { if (T.liquidateShort(uid, sh.id, { note: '管理员强制平仓（做空）', creditPenalty: false })) n++; } } catch {}
});
stock2.notify(uid, `管理员已对你的 ${n} 个杠杆/做空仓位执行强制平仓`);
writeLog(req.admin.id, 'stock27_force_liquidate', 'user', uid, { count: n}, req.ip);
return ok(res, { liquidated: n});
} else return res.status(400).json({ code: 400, msg: '未知操作'});
writeLog(req.admin.id, 'stock27_user_' + action, 'user', uid, { delta_cents: req.body.delta_cents}, req.ip);
ok(res, { uid, action, account: T.accountOf(uid)});
});
/* 打新与分红（后台） */
router.post('/ipos', (req, res) => {
const { name, code, market: mkt, issue_cents, allot_bp} = req.body || {};
if (!name ||!code || !['A', 'US', 'HK'].includes(mkt) ||!(Number(issue_cents) > 0)) return res.status(400).json({ code: 400, msg: '名称/代码/市场/发行价必填'});
const key = mkt + ':' + code;
if (!market.byCode[key]) {
const row = { code: String(code), market: mkt, name: String(name), sector: '科技', base_cents: Math.floor(Number(issue_cents))};
db.prepare('INSERT OR IGNORE INTO stock_custom(code, market, name, sector, base_cents, created_at) VALUES (?,?,?,?,?,?)').run(row.code, row.market, row.name, row.sector, row.base_cents, Date.now());
market.addCustomStock(row);
}
const info = db.prepare('INSERT INTO stock_ipos(code_key, name, issue_cents, allot_bp, created_at) VALUES (?,?,?,?,?)').run(key, String(name), Math.floor(Number(issue_cents)), Math.max(0, Math.min(10000, Math.floor(Number(allot_bp) || 2000))), Date.now());
writeLog(req.admin.id, 'stock27_ipo_create', 'stock', 0, { key, issue_cents}, req.ip);
ok(res, db.prepare('SELECT * FROM stock_ipos WHERE id=?').get(Number(info.lastInsertRowid)));
});
router.post('/ipos/:id/settle', (req, res) => {
const ipo0 = db.prepare('SELECT * FROM stock_ipos WHERE id=?').get(Number(req.params.id));
if (!ipo0 || ipo0.status!== 'open') return res.status(400).json({ code: 400, msg: '新股不存在或已结算'});
let subsCount = 0, winners = 0, refunded = 0;
T.withTxn(() => {
const ipo = db.prepare('SELECT * FROM stock_ipos WHERE id=?').get(ipo0.id);
if (!ipo || ipo.status !== 'open') throw T.bizError('新股不存在或已结算');
const subs = db.prepare("SELECT * FROM stock_ipo_subs WHERE ipo_id=? AND status='pending'").all(ipo.id);
subsCount = subs.length;
for (const s of subs) {
// 中签判定：按申购序号与中签率确定性判定（全站一致口径，非按人暗箱：同一申购批次同一规则）
const won = Math.floor(s.shares * ipo.allot_bp / 10000);
const refund = (s.shares - won) * ipo.issue_cents;
const pre = T.accountOf(s.user_id);
if (refund > 0) { db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents+? WHERE user_id=?').run(refund, s.user_id); refunded += refund;}
let tradeId = 0;
if (won > 0) {
const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(s.user_id, ipo.code_key);
if (ex) db.prepare('UPDATE stock_holdings SET shares=shares+?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?').run(won, Math.round((ex.avg_cost_cents * ex.shares + ipo.issue_cents * won) / (ex.shares + won)), ipo.issue_cents * won, ex.id);
else db.prepare('INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents, opened_at, last_interest_at) VALUES (?,?,?,?,?,?,?,?)').run(s.user_id, ipo.code_key, won, ipo.issue_cents, 1, ipo.issue_cents * won, Date.now(), Date.now());
const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?)').run(s.user_id, ipo.code_key, 'ipo', won, ipo.issue_cents, ipo.issue_cents * won, '打新中签，按发行价成交（' + (T.tPlusOf() ? 'T+1 次日可卖' : 'T+0 当日可卖') + '）', Date.now());
try { T.recordLot(s.user_id, ipo.code_key, 1, won); } catch {} // 中签股记当日批次：T1 结算当日不可卖，T0 当日可卖（配置驱动）
tradeId = Number(tinfo.lastInsertRowid);
winners++;
}
const entries = [];
if (refund > 0) entries.push({ type: 'ipo_refund', amount_cents: refund, note: `打新未中签退回冻结资金 ${ipo.name}` });
if (won > 0) entries.push({ type: 'ipo_win', amount_cents: 0, note: `打新中签 ${won} 股，冻结资金 ¥${(ipo.issue_cents * won / 100).toFixed(2)} 转为持仓保证金` });
if (entries.length && pre) T.ledger(s.user_id, entries, { pre, code_key: ipo.code_key, ref_type: 'stock_ipo_sub', ref_id: s.id });
db.prepare("UPDATE stock_ipo_subs SET status='settled', won_shares=? WHERE id=? AND status='pending'").run(won, s.id);
stock2.notify(s.user_id, won > 0? `🎉 打新中签：${ipo.name} 中签 ${won} 股，已按发行价 ¥${(ipo.issue_cents / 100).toFixed(2)} 成交，未中签资金已退回`: `打新未中签：${ipo.name} 申购资金已全额退回`);
}
db.prepare("UPDATE stock_ipos SET status='settled', settled_at=? WHERE id=? AND status='open'").run(Date.now(), ipo.id);
});
writeLog(req.admin.id, 'stock27_ipo_settle', 'stock', ipo0.id, { subs: subsCount, winners}, req.ip);
ok(res, { subs: subsCount, winners, refunded_cents: refunded});
});
router.post('/dividends', (req, res) => {
const st = market.byCode[String(req.body.code_key || '')];
if (!st) return res.status(404).json({ code: 404, msg: '股票不存在'});
const per = Math.floor(Number(req.body.per_share_cents) || 0);
if (per <= 0) return res.status(400).json({ code: 400, msg: '每股分红金额不对'});
const info = db.prepare('INSERT INTO stock_dividends(code_key, per_share_cents, created_at) VALUES (?,?,?)').run(T.keyOf(st), per, Date.now());
writeLog(req.admin.id, 'stock27_dividend_plan', 'stock', 0, { code_key: T.keyOf(st), per_share_cents: per}, req.ip);
ok(res, db.prepare('SELECT * FROM stock_dividends WHERE id=?').get(Number(info.lastInsertRowid)));
});
router.post('/dividends/:id/execute', (req, res) => {
const d0 = db.prepare('SELECT * FROM stock_dividends WHERE id=?').get(Number(req.params.id));
if (!d0 || d0.status!== 'planned') return res.status(400).json({ code: 400, msg: '分红方案不存在或已执行'});
let holdersCount = 0, total = 0;
T.withTxn(() => {
const d = db.prepare('SELECT * FROM stock_dividends WHERE id=?').get(d0.id);
if (!d || d.status !== 'planned') throw T.bizError('分红方案不存在或已执行');
const holders = db.prepare('SELECT user_id, SUM(shares) shares FROM stock_holdings WHERE code_key=? AND shares>0 GROUP BY user_id').all(d.code_key);
holdersCount = holders.length;
for (const h of holders) {
const amt = h.shares * d.per_share_cents;
const pre = T.accountOf(h.user_id);
db.prepare('UPDATE stock_accounts SET cash_cents=cash_cents+? WHERE user_id=?').run(amt, h.user_id);
const tinfo = db.prepare('INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, note, created_at) VALUES (?,?,?,?,?,?,?,?)').run(h.user_id, d.code_key, 'dividend', h.shares, d.per_share_cents, amt, `持仓分红：每股 ¥${(d.per_share_cents / 100).toFixed(2)}`, Date.now());
if (pre) T.ledger(h.user_id, [{ type: 'dividend', amount_cents: amt, note: `持仓分红入保证金现金（每股 ¥${(d.per_share_cents / 100).toFixed(2)}，可出金）` }], { pre, code_key: d.code_key, ref_type: 'stock_trade', ref_id: Number(tinfo.lastInsertRowid) });
total += amt;
}
db.prepare("UPDATE stock_dividends SET status='executed', executed_at=? WHERE id=? AND status='planned'").run(Date.now(), d.id);
});
writeLog(req.admin.id, 'stock27_dividend_exec', 'stock', d0.id, { holders: holdersCount, total_cents: total}, req.ip);
ok(res, { holders: holdersCount, total_cents: total});
});
router.get('/plans', (req, res) => ok(res, { ipos: db.prepare('SELECT * FROM stock_ipos ORDER BY id DESC LIMIT 30').all(), dividends: db.prepare('SELECT * FROM stock_dividends ORDER BY id DESC LIMIT 30').all()}));
/* 机器人管控 */
router.get('/bots', (req, res) => {
const rows = db.prepare('SELECT b.*, u.username, u.account FROM stock_bots b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.id DESC LIMIT 100').all();
ok(res, rows);
});
router.post('/bots/:id/action', (req, res) => {
const bot = db.prepare('SELECT * FROM stock_bots WHERE id=?').get(Number(req.params.id));
if (!bot) return res.status(404).json({ code: 404, msg: '机器人不存在'});
const action = String(req.body.action || '');
if (action === 'pause' && bot.status === 'running') db.prepare("UPDATE stock_bots SET status='paused' WHERE id=?").run(bot.id);
else if (action === 'freeze' && ['running', 'paused'].includes(bot.status)) db.prepare("UPDATE stock_bots SET status='frozen' WHERE id=?").run(bot.id);
else if (action === 'resume' && ['paused', 'frozen'].includes(bot.status)) db.prepare("UPDATE stock_bots SET status='running' WHERE id=?").run(bot.id);
else if (action === 'close' && ['running', 'paused', 'frozen'].includes(bot.status)) { const r = stock2.botSettle(bot, 'closed_user'); writeLog(req.admin.id, 'stock27_bot_close', 'stock_bot', bot.id, r, req.ip); return ok(res, r);}
else return res.status(400).json({ code: 400, msg: '当前状态不可执行该操作'});
writeLog(req.admin.id, 'stock27_bot_' + action, 'stock_bot', bot.id, {}, req.ip);
ok(res, db.prepare('SELECT * FROM stock_bots WHERE id=?').get(bot.id));
});
router.get('/bots/:id/trades.csv', (req, res) => {
const rows = db.prepare('SELECT * FROM stock_bot_trades WHERE bot_id=? ORDER BY id').all(Number(req.params.id));
const csv = 'id,bot_id,user_id,code_key,side,shares,price_cents,amount_cents,pnl_cents,reason,created_at\n' + rows.map(r => [r.id, r.bot_id, r.user_id, r.code_key, r.side, r.shares, r.price_cents, r.amount_cents, r.pnl_cents, '"' + String(r.reason || '').replace(/"/g, '""') + '"', r.created_at].join(',')).join('\n');
writeLog(req.admin.id, 'stock27_bot_export', 'stock_bot', Number(req.params.id), { rows: rows.length}, req.ip);
res.setHeader('Content-Type', 'text/csv; charset=utf-8');
res.send(csv);
});
router.post('/patrol/run', (req, res) => { const st = stock2.runPatrol27(); writeLog(req.admin.id, 'stock27_patrol', 'stock', 0, st, req.ip); ok(res, st);});

module.exports = router;
