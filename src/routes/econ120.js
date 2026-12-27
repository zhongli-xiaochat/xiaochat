/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.20 经济与世界局势后端（纯娱乐模拟：通胀系数/保值存款/虚拟国家战争推演，
非真实金融产品、不接真实资金、不影射真实国家；金额均为站内演示币分）。
导出 { userRouter, adminRouter, patrol, inflationCoef}。
配置 site_settings 前缀 econ120_；全部变更写 econ_audit（触发器禁改禁删），
后台写操作另写 admin_logs。战争冲击系数写入 site_settings
econ120_shock_*（及 war_shock_* 别名）供股票/通胀/商城读取。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth} = require('../middleware/auth');
const wallet = require('./wallet');
const { adminAuth, hasPerm, isOwner} = require('../middleware/admin-auth');
const { writeLog} = require('../utils/admin-log');
const { vipLevel} = require('../utils/vip');
const { idemMiddleware } = require('../utils/idempotency1289');

const DAY = 86400000;
const now = () => Date.now();
const err = (msg, status) => Object.assign(new Error(msg), { status: status || 400});
const J = (s, d) => { try { const v = JSON.parse(s); return v == null? d: v;} catch { return d;}};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampInt = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n)? clamp(n, lo, hi): d;};
const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n)? clamp(n, lo, hi): d;};
function withTxn(fn) {
if (db.isTransaction) {
db.exec('SAVEPOINT xc_econ120_sp');
try { const r = fn(); db.exec('RELEASE xc_econ120_sp'); return r;}
catch (e) { try { db.exec('ROLLBACK TO xc_econ120_sp'); db.exec('RELEASE xc_econ120_sp');} catch {} throw e;}
}
db.exec('BEGIN IMMEDIATE');
try { const r = fn(); db.exec('COMMIT'); return r;}
catch (e) { try { db.exec('ROLLBACK');} catch {} throw e;}
}
/* 可复现随机数：mulberry32（同种子+回合 => 同推演结果） */
function mulberry32(seed) {
let a = (Number(seed) || 0) >>> 0;
return function () {
a |= 0; a = (a + 0x6D2B79F5) | 0;
let t = Math.imul(a ^ (a >>> 15), 1 | a);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
}
const tableExists = t =>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
const tableCols = t => tableExists(t)? db.prepare('PRAGMA table_info(' + t + ')').all().map(c => c.name): [];

/* ================= 建表 ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS econ_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT DEFAULT '',
action TEXT, target_type TEXT DEFAULT '', target_id INTEGER DEFAULT 0,
detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE TRIGGER IF NOT EXISTS trg_econ_audit_no_update BEFORE UPDATE ON econ_audit
BEGIN SELECT RAISE(ABORT,'econ_audit 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_econ_audit_no_delete BEFORE DELETE ON econ_audit
BEGIN SELECT RAISE(ABORT,'econ_audit 不可删除'); END;
CREATE TABLE IF NOT EXISTS econ_inflation_history(id INTEGER PRIMARY KEY AUTOINCREMENT,
mode TEXT DEFAULT 'auto', raw_bp INTEGER DEFAULT 0, applied_bp INTEGER DEFAULT 0,
coef_before REAL DEFAULT 1, coef_after REAL DEFAULT 1, melted INTEGER DEFAULT 0,
detail TEXT DEFAULT '{}', actor TEXT DEFAULT 'system', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_econ_infl_hist ON econ_inflation_history(id);
CREATE TRIGGER IF NOT EXISTS trg_econ_infl_no_update BEFORE UPDATE ON econ_inflation_history
BEGIN SELECT RAISE(ABORT,'econ_inflation_history 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_econ_infl_no_delete BEFORE DELETE ON econ_inflation_history
BEGIN SELECT RAISE(ABORT,'econ_inflation_history 不可删除'); END;
CREATE TABLE IF NOT EXISTS econ_hedge_deposits(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, principal_cents INTEGER DEFAULT 0, coef_in REAL DEFAULT 1,
status TEXT DEFAULT 'active', payout_cents INTEGER DEFAULT 0,
compensation_cents INTEGER DEFAULT 0, idem_key TEXT DEFAULT '',
created_at INTEGER, redeemed_at INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_econ_hedge_idem ON econ_hedge_deposits(user_id,idem_key) WHERE idem_key<>'';
CREATE INDEX IF NOT EXISTS idx_econ_hedge_user ON econ_hedge_deposits(user_id,status,id);
CREATE TABLE IF NOT EXISTS econ_countries(id INTEGER PRIMARY KEY AUTOINCREMENT,
code TEXT UNIQUE, name TEXT, population INTEGER DEFAULT 0, treasury_cents INTEGER DEFAULT 0,
stability INTEGER DEFAULT 70, morale INTEGER DEFAULT 60, favor INTEGER DEFAULT 50,
ind_military INTEGER DEFAULT 50, ind_economy INTEGER DEFAULT 50, ind_tech INTEGER DEFAULT 50,
res_oil INTEGER DEFAULT 100, res_food INTEGER DEFAULT 100, res_metal INTEGER DEFAULT 100, res_rare INTEGER DEFAULT 50,
army INTEGER DEFAULT 0, navy INTEGER DEFAULT 0, airforce INTEGER DEFAULT 0,
missiles INTEGER DEFAULT 0, nukes INTEGER DEFAULT 0,
template TEXT DEFAULT 'dove', is_unsc INTEGER DEFAULT 0,
diplomacy TEXT DEFAULT '{}', unrest INTEGER DEFAULT 0, famine INTEGER DEFAULT 0,
refugees INTEGER DEFAULT 0, sanctioned INTEGER DEFAULT 0,
created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS econ_conflicts(id INTEGER PRIMARY KEY AUTOINCREMENT,
a_id INTEGER, b_id INTEGER, kind TEXT DEFAULT 'friction', status TEXT DEFAULT 'active',
round INTEGER DEFAULT 0, seed INTEGER DEFAULT 1, intensity INTEGER DEFAULT 20,
winner_id INTEGER DEFAULT 0, initial_power_a REAL DEFAULT 0, initial_power_b REAL DEFAULT 0,
nuclear_used INTEGER DEFAULT 0, created_by TEXT DEFAULT 'system',
started_at INTEGER, ended_at INTEGER DEFAULT 0, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_econ_conf_status ON econ_conflicts(status,id);
CREATE TABLE IF NOT EXISTS econ_war_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,
conflict_id INTEGER DEFAULT 0, round INTEGER DEFAULT 0, phase TEXT DEFAULT '',
text TEXT DEFAULT '', detail TEXT DEFAULT '{}', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_econ_war_logs ON econ_war_logs(conflict_id,id);
CREATE TRIGGER IF NOT EXISTS trg_econ_warlog_no_update BEFORE UPDATE ON econ_war_logs
BEGIN SELECT RAISE(ABORT,'econ_war_logs 不可修改'); END;
CREATE TRIGGER IF NOT EXISTS trg_econ_warlog_no_delete BEFORE DELETE ON econ_war_logs
BEGIN SELECT RAISE(ABORT,'econ_war_logs 不可删除'); END;
CREATE TABLE IF NOT EXISTS econ_news(id INTEGER PRIMARY KEY AUTOINCREMENT,
kind TEXT DEFAULT 'news', title TEXT DEFAULT '', body TEXT DEFAULT '',
conflict_id INTEGER DEFAULT 0, country_id INTEGER DEFAULT 0, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_econ_news ON econ_news(id);
CREATE TABLE IF NOT EXISTS econ_un_proposals(id INTEGER PRIMARY KEY AUTOINCREMENT,
title TEXT DEFAULT '', kind TEXT DEFAULT 'condemn', target_country_id INTEGER DEFAULT 0,
conflict_id INTEGER DEFAULT 0, status TEXT DEFAULT 'open',
yes INTEGER DEFAULT 0, no INTEGER DEFAULT 0, abstain INTEGER DEFAULT 0, veto_by INTEGER DEFAULT 0,
detail TEXT DEFAULT '{}', created_at INTEGER, closes_at INTEGER DEFAULT 0, decided_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS econ_un_votes(id INTEGER PRIMARY KEY AUTOINCREMENT,
proposal_id INTEGER, country_id INTEGER, vote TEXT DEFAULT 'abstain', created_at INTEGER,
UNIQUE(proposal_id,country_id));
CREATE TABLE IF NOT EXISTS econ_user_votes(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, proposal_id INTEGER, choice TEXT DEFAULT 'support',
reward_cents INTEGER DEFAULT 0, test_mode INTEGER DEFAULT 0, created_at INTEGER,
UNIQUE(user_id,proposal_id));
CREATE TABLE IF NOT EXISTS econ_intel(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, country_id INTEGER DEFAULT 0, conflict_id INTEGER DEFAULT 0,
price_cents INTEGER DEFAULT 0, report TEXT DEFAULT '{}', test_mode INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS econ_aid(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, country_id INTEGER, kind TEXT DEFAULT 'money',
amount_cents INTEGER DEFAULT 0, qty INTEGER DEFAULT 0, test_mode INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS econ_volunteers(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, country_id INTEGER, conflict_id INTEGER DEFAULT 0, role TEXT DEFAULT 'medic',
reward_cents INTEGER DEFAULT 0, test_mode INTEGER DEFAULT 0, created_at INTEGER,
UNIQUE(user_id,country_id,conflict_id));
CREATE TABLE IF NOT EXISTS econ_bets(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, conflict_id INTEGER, pick_country_id INTEGER, amount_cents INTEGER DEFAULT 0,
odds_bp INTEGER DEFAULT 18000, status TEXT DEFAULT 'open', payout_cents INTEGER DEFAULT 0,
test_mode INTEGER DEFAULT 0, created_at INTEGER, settled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_econ_bets_conf ON econ_bets(conflict_id,status);
CREATE TABLE IF NOT EXISTS econ_discuss(id INTEGER PRIMARY KEY AUTOINCREMENT,
user_id INTEGER, conflict_id INTEGER DEFAULT 0, country_id INTEGER DEFAULT 0,
content TEXT DEFAULT '', created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_econ_discuss ON econ_discuss(conflict_id,id);
CREATE TABLE IF NOT EXISTS econ_user_stats(user_id INTEGER PRIMARY KEY,
votes INTEGER DEFAULT 0, intel INTEGER DEFAULT 0, aids INTEGER DEFAULT 0,
aid_cents INTEGER DEFAULT 0, volunteers INTEGER DEFAULT 0, bets INTEGER DEFAULT 0,
bets_won INTEGER DEFAULT 0, bet_cents INTEGER DEFAULT 0, discuss INTEGER DEFAULT 0,
points INTEGER DEFAULT 0, ai_on INTEGER DEFAULT 0, ai_calls INTEGER DEFAULT 0,
ai_call_day TEXT DEFAULT '', updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS econ_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT,
name TEXT DEFAULT '', data TEXT DEFAULT '{}', created_by INTEGER DEFAULT 0, created_at INTEGER);
`);

/* 商城商品基准价列：dressup_items（及若存在的 shop 商品表）加 base_price_cents / whitelist。
whitelist=1 的商品价格锁定不随通胀系数浮动；base 为空时以现价回填为基准价。 */
(function ensureShopPriceCols() {
for (const t of ['dressup_items', 'shop_items', 'shop_products', 'products']) {
if (!tableExists(t)) continue;
const cols = tableCols(t);
try {
if (!cols.includes('base_price_cents')) db.exec(`ALTER TABLE ${t} ADD COLUMN base_price_cents INTEGER DEFAULT 0`);
if (!cols.includes('whitelist')) db.exec(`ALTER TABLE ${t} ADD COLUMN whitelist INTEGER DEFAULT 0`);
const priceCol = cols.includes('price_cents')? 'price_cents': (cols.includes('price')? 'price': null);
if (priceCol) db.exec(`UPDATE ${t} SET base_price_cents=${priceCol} WHERE (base_price_cents IS NULL OR base_price_cents=0) AND ${priceCol}>0`);
} catch (e) { console.error('econ120 shop cols', t, e.message);}
}
})();

/* ================= 配置（site_settings，键前缀 econ120_） ================= */
const CFG_DEFAULTS = {
enabled: 1,
/* 通胀 */
inflation_enabled: 1, inflation_period_sec: 86400,
inflation_min_bp: -200, inflation_max_bp: 500, inflation_buffer_bp: 100,
inflation_manual_bp: 100, inflation_melt_enabled: 1, inflation_melt_threshold_bp: 1000,
inflation_announce_threshold_bp: 300,
w_circulation: 30, w_shop: 20, w_lending: 20, w_tax_recycle: 15, w_deposit_release: 15,
link_shop: 1, link_hedge: 1, link_debt: 0,
hedge_min_cents: 100, hedge_max_cents: 0, hedge_bonus_bp: 0,
/* 战争 */
war_enabled: 1, war_auto_step_sec: 0, war_test_mode: 0, war_melted: 0,
war_link_inflation: 1, war_link_market: 1, war_max_rounds: 30,
war_event_chance_bp: 2500, war_un_chance_bp: 3000,
nuclear_enabled: 1, nuclear_min_round: 3, nuclear_stability_max: 35,
/* AI 辅助（总开关默认关 + 三级深度 + 分项；用户个人开关另存 econ_user_stats.ai_on 默认关） */
ai_enabled: 0, ai_level: 1, ai_allow_inflation: 1, ai_allow_war: 1, ai_daily_limit: 20,
/* 用户参与 */
play_enabled: 1, vote_reward_cents: 100, intel_price_cents: 500,
aid_min_cents: 100, aid_supply_price_cents: 100,
bet_min_cents: 100, bet_max_cents: 1000000,
volunteer_svip_only: 0, /* fix1302 默认普通用户可报名,后台可改回SVIP专属 */ volunteer_reward_cents: 500, discuss_max_len: 500,
};
const CFG_STR_DEFAULTS = { inflation_mode: 'auto'}; // auto | manual
const CFG_RANGES = {
inflation_period_sec: [60, 30 * 86400], inflation_min_bp: [-5000, 0], inflation_max_bp: [0, 10000],
inflation_buffer_bp: [0, 5000], inflation_manual_bp: [-5000, 10000],
inflation_melt_threshold_bp: [100, 20000], inflation_announce_threshold_bp: [0, 10000],
w_circulation: [0, 100], w_shop: [0, 100], w_lending: [0, 100], w_tax_recycle: [0, 100], w_deposit_release: [0, 100],
hedge_min_cents: [1, 1e12], hedge_max_cents: [0, 1e13], hedge_bonus_bp: [0, 10000],
war_auto_step_sec: [0, 30 * 86400], war_max_rounds: [1, 1000],
war_event_chance_bp: [0, 10000], war_un_chance_bp: [0, 10000],
nuclear_min_round: [0, 100], nuclear_stability_max: [0, 100],
ai_level: [1, 3], ai_daily_limit: [0, 10000],
vote_reward_cents: [0, 1e9], intel_price_cents: [0, 1e9], aid_min_cents: [1, 1e12],
aid_supply_price_cents: [1, 1e9], bet_min_cents: [1, 1e12], bet_max_cents: [0, 1e13],
volunteer_reward_cents: [0, 1e9], discuss_max_len: [10, 2000],
};
const CFG_BOOL = new Set(['enabled', 'inflation_enabled', 'inflation_melt_enabled', 'link_shop', 'link_hedge',
'link_debt', 'war_enabled', 'war_test_mode', 'war_melted', 'war_link_inflation', 'war_link_market',
'nuclear_enabled', 'ai_enabled', 'ai_allow_inflation', 'ai_allow_war', 'play_enabled', 'volunteer_svip_only']);
function cfgRaw(k) { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('econ120_' + k); return r? r.value: null;}
function cfgN(k) { const v = cfgRaw(k); const n = Number(v); return v!= null && v!== '' && Number.isFinite(n)? n: (CFG_DEFAULTS[k]!= null? CFG_DEFAULTS[k]: 0);}
function cfgS(k) { const v = cfgRaw(k); return v!= null && v!== ''? v: (CFG_STR_DEFAULTS[k] || '');}
function setCfg(k, v) {
db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
.run('econ120_' + k, String(v));
}
function setSetting(key, v) {
db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
.run(key, String(v));
}
/* 通胀系数（累乘，存 econ120_coef；下限 0.1 上限 100 防数值失控） */
function inflationCoef() {
const n = Number(cfgRaw('coef'));
return Number.isFinite(n) && n > 0? clamp(n, 0.1, 100): 1;
}
function publicCfg() {
const out = {};
for (const k of Object.keys(CFG_DEFAULTS)) out[k] = CFG_BOOL.has(k)?!!cfgN(k): cfgN(k);
out.inflation_mode = cfgS('inflation_mode');
out.coef = inflationCoef();
out.last_rate_bp = cfgN('last_rate_bp');
out.last_settle_at = cfgN('last_settle_at');
out.inflation_melted =!!cfgN('inflation_melted');
out.nuclear_winter_stage = cfgN('nuclear_winter_stage');
out.virtual = true;
out.notice = '纯娱乐模拟：通胀/保值存款/虚拟国家战争均为站内演示，不接真实资金、不影射真实国家';
return out;
}
function applyCfg(body, allowedKeys) {
const applied = {};
for (const k of allowedKeys) {
if (body[k] == null) continue;
if (k === 'inflation_mode') {
if (!['auto', 'manual'].includes(body[k])) throw err('inflation_mode 须为 auto/manual');
setCfg(k, body[k]); applied[k] = body[k]; continue;
}
if (CFG_BOOL.has(k)) { setCfg(k, body[k]? 1: 0); applied[k] =!!cfgN(k); continue;}
const r = CFG_RANGES[k] || [0, 1e13];
setCfg(k, clampInt(body[k], r[0], r[1], CFG_DEFAULTS[k] || 0));
applied[k] = cfgN(k);
}
return applied;
}

/* ================= 审计 / 新闻 / 公告 ================= */
function audit(actor, action, targetType, targetId, detail) {
try {
db.prepare('INSERT INTO econ_audit(actor,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?)')
.run(String(actor || 'system'), action, targetType || '', Number(targetId) || 0,
JSON.stringify(detail || {}).slice(0, 3000), now());
} catch (e) { console.error('econ120 audit', e.message);}
}
function news(kind, title, body, conflictId, countryId) {
try {
const info = db.prepare('INSERT INTO econ_news(kind,title,body,conflict_id,country_id,created_at) VALUES(?,?,?,?,?,?)')
.run(kind || 'news', String(title || '').slice(0, 120), String(body || '').slice(0, 1000),
conflictId || 0, countryId || 0, now());
return Number(info.lastInsertRowid);
} catch { return 0;}
}
/* 阈值公告：写入现有 announcements 机制（存在时），同时落 econ_news */
function announce(title, body) {
news('announce', title, body, 0, 0);
try {
if (tableExists('announcements')) {
const cols = tableCols('announcements');
const vals = { content: (title ? '\u3010' + title + '\u3011' : '') + body, created_by: 0, created_at: now(), pinned_top: 0, image: '', starts_at: 0, ends_at: 0};
const use = cols.filter(c => c!== 'id' && vals[c]!== undefined);
if (use.includes('content')) {
db.prepare(`INSERT INTO announcements(${use.join(',')}) VALUES(${use.map(() => '?').join(',')})`)
.run(...use.map(c => vals[c]));
return true;
}
}
} catch (e) { console.error('econ120 announce', e.message);}
return false;
}
function warLog(conflictId, round, phase, text, detail) {
try {
db.prepare('INSERT INTO econ_war_logs(conflict_id,round,phase,text,detail,created_at) VALUES(?,?,?,?,?,?)')
.run(conflictId || 0, round || 0, phase || '', String(text || '').slice(0, 1000),
JSON.stringify(detail || {}).slice(0, 2000), now());
} catch {}
}
function notify(uid, title, body) {
try {
if (tableExists('wallet_alerts'))
db.prepare('INSERT INTO wallet_alerts(user_id,text,created_at) VALUES(?,?,?)')
.run(uid, ('[' + title + '] ' + body).slice(0, 500), now());
} catch {}
}

/* ================= 国家种子（≥24 虚构国家；模板 鹰派hawk/鸽派dove/贸易trade/霸权hegemon/孤立isolationist） ================= */
/* code,name,人口(万),国库(亿分),稳定,军工,经济,科技,油,粮,矿,稀有,陆军,海军,空军,导弹,核,模板,常任 */
const COUNTRY_SEEDS = [
  ['LANC', '澜沧联邦', 32000, 90000, 78, 88, 92, 90, 420, 760, 520, 300, 1400000, 320, 2400, 900, 320, 'hegemon', 1],
  ['BEIC', '北辰帝国', 14500, 52000, 72, 90, 70, 78, 880, 540, 760, 260, 1150000, 260, 1900, 1100, 280, 'hawk', 1],
  ['CANG', '沧海共和国', 9800, 61000, 82, 62, 94, 88, 260, 480, 300, 420, 420000, 300, 1100, 260, 40, 'trade', 1],
  ['XUEY', '雪原联盟', 7600, 38000, 80, 74, 64, 72, 720, 380, 680, 240, 680000, 140, 900, 520, 120, 'isolationist', 1],
  ['XING', '星辉联邦', 8900, 56000, 85, 58, 90, 95, 180, 520, 240, 520, 380000, 220, 1000, 300, 60, 'dove', 1],
  ['JINS', '金沙王国', 3400, 47000, 76, 55, 82, 60, 980, 160, 420, 180, 260000, 90, 620, 180, 0, 'trade', 0],
  ['FEIC', '翡翠群岛', 2100, 19000, 81, 34, 74, 58, 120, 680, 160, 90, 90000, 160, 240, 40, 0, 'trade', 0],
  ['TIEB', '铁壁公国', 2600, 21000, 74, 84, 58, 66, 300, 360, 720, 200, 520000, 60, 700, 420, 0, 'hawk', 0],
  ['MOBE', '漠北联邦', 4100, 17000, 66, 76, 48, 52, 560, 300, 640, 160, 640000, 40, 520, 380, 20, 'hawk', 0],
  ['QING', '青岚共和国', 5300, 28000, 84, 42, 78, 74, 200, 720, 260, 140, 210000, 110, 380, 90, 0, 'dove', 0],
  ['CHIH', '赤焰王国', 3800, 15000, 63, 80, 44, 48, 640, 240, 480, 120, 580000, 80, 560, 460, 10, 'hawk', 0],
  ['BING', '冰原自治领', 900, 8000, 88, 30, 56, 62, 480, 180, 520, 300, 60000, 50, 160, 60, 0, 'isolationist', 0],
  ['LUZH', '绿洲联盟', 2900, 16000, 71, 48, 66, 50, 820, 280, 300, 110, 240000, 70, 340, 140, 0, 'trade', 0],
  ['HAIL', '海蓝群岛', 1700, 14000, 79, 40, 72, 64, 160, 460, 180, 130, 110000, 240, 300, 70, 0, 'trade', 0],
  ['SHAN', '山岳公国', 1300, 7000, 83, 52, 50, 46, 140, 340, 780, 220, 180000, 10, 180, 120, 0, 'isolationist', 0],
  ['PING', '平原联邦', 6700, 24000, 77, 50, 70, 58, 320, 940, 360, 100, 330000, 60, 460, 130, 0, 'dove', 0],
  ['KUAN', '矿石共和国', 2400, 13000, 69, 56, 62, 44, 380, 260, 920, 380, 260000, 50, 320, 110, 0, 'trade', 0],
  ['SENL', '森罗王国', 3100, 11000, 80, 38, 60, 52, 220, 820, 420, 160, 170000, 40, 260, 60, 0, 'dove', 0],
  ['YANH', '盐湖联邦', 1900, 10000, 73, 46, 64, 56, 520, 300, 560, 340, 150000, 30, 280, 90, 0, 'trade', 0],
  ['LEIT', '雷霆帝国', 7200, 33000, 68, 86, 62, 70, 460, 420, 600, 210, 820000, 180, 1200, 640, 80, 'hawk', 0],
  ['YUEG', '月港自由邦', 800, 26000, 90, 28, 96, 84, 60, 120, 80, 260, 40000, 90, 200, 50, 0, 'trade', 0],
  ['FENG', '风暴群岛', 1500, 9000, 65, 66, 52, 50, 340, 320, 280, 90, 200000, 210, 420, 200, 0, 'hawk', 0],
  ['NUAN', '暖阳共和国', 4600, 20000, 86, 36, 76, 68, 180, 780, 220, 120, 160000, 80, 320, 70, 0, 'dove', 0],
  ['GAOY', '高原王国', 1100, 6000, 82, 44, 46, 42, 120, 300, 660, 280, 140000, 5, 150, 80, 0, 'isolationist', 0],
  ['SHUI', '水乡联邦', 5800, 23000, 81, 40, 74, 66, 160, 880, 240, 110, 220000, 130, 360, 80, 0, 'dove', 0],
  ['HUOS', '火山群岛', 700, 5000, 75, 34, 54, 58, 420, 260, 480, 190, 50000, 70, 140, 40, 0, 'isolationist', 0],
  ['JIGU', '极光联盟', 1600, 15000, 87, 42, 72, 80, 560, 240, 540, 320, 120000, 100, 340, 160, 0, 'dove', 0],
  ['WANGL', '望海帝国', 10400, 44000, 70, 82, 76, 74, 500, 500, 560, 230, 900000, 290, 1500, 720, 150, 'hegemon', 0],
];
const TEMPLATE_CN = { hawk: '鹰派', dove: '鸽派', trade: '贸易派', hegemon: '霸权派', isolationist: '孤立派' };
function pairFavor(a, b) {
  // 确定性外交好感：模板相性 + 代码哈希扰动，-80..80
  const compat = { hawk: { hawk: -30, dove: -20, trade: 0, hegemon: -40, isolationist: -10 },
    dove: { hawk: -20, dove: 45, trade: 35, hegemon: -25, isolationist: 10 },
    trade: { hawk: 0, dove: 35, trade: 50, hegemon: 5, isolationist: -5 },
    hegemon: { hawk: -40, dove: -25, trade: 5, hegemon: -55, isolationist: -15 },
    isolationist: { hawk: -10, dove: 10, trade: -5, hegemon: -15, isolationist: 20 } };
  let h = 0; const s = a[0] + '|' + b[0];
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  const jitter = ((h >>> 0) % 41) - 20;
  return clamp(((compat[a[17]] || {})[b[17]] || 0) + jitter, -80, 80);
}
(function seedCountries() {
  const c = db.prepare('SELECT COUNT(*) c FROM econ_countries').get().c;
  if (c > 0) return;
  const ins = db.prepare(`INSERT INTO econ_countries(code,name,population,treasury_cents,stability,morale,favor,
    ind_military,ind_economy,ind_tech,res_oil,res_food,res_metal,res_rare,army,navy,airforce,missiles,nukes,
    template,is_unsc,diplomacy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const t = now();
  withTxn(() => {
    for (const s of COUNTRY_SEEDS) {
      const dip = {};
      for (const o of COUNTRY_SEEDS) {
        if (o[0] === s[0]) continue;
        const score = pairFavor(s, o);
        dip[o[0]] = { score, status: score >= 40 ? 'ally' : score <= -40 ? 'hostile' : 'neutral' };
      }
      ins.run(s[0], s[1], s[2] * 10000, s[3] * 100000000, s[4], 60, 50, s[5], s[6], s[7],
        s[8], s[9], s[10], s[11], s[12], s[13], s[14], s[15], s[16], s[17], s[18],
        JSON.stringify(dip), t, t);
    }
  });
})();

const countryById = id => db.prepare('SELECT * FROM econ_countries WHERE id=?').get(Number(id));
const countryByCode = code => db.prepare('SELECT * FROM econ_countries WHERE code=?').get(String(code || '').toUpperCase());
function resolveCountry(ref) {
  if (ref == null || ref === '') return null;
  return Number.isFinite(Number(ref)) && String(ref).trim() !== '' && /^\d+$/.test(String(ref).trim())
    ? countryById(ref) : countryByCode(ref);
}
function powerOf(c) {
  if (!c) return 0;
  return c.army / 1000 + c.navy * 6 + c.airforce * 2.5 + c.missiles * 4 + c.nukes * 20
    + c.ind_military * 8 + c.ind_tech * 3 + Math.max(0, c.stability) * 2 + Math.max(0, c.morale);
}
function countryView(c) {
  if (!c) return null;
  const _atWar = db.prepare("SELECT COUNT(*) c FROM econ_conflicts WHERE status='active' AND (a_id=? OR b_id=?)").get(c.id, c.id).c > 0;
  return { ...c, template_cn: TEMPLATE_CN[c.template] || c.template, is_unsc: !!c.is_unsc,
    status: _atWar ? 'at_war' : 'neutral', economy: c.ind_economy, gdp: c.ind_economy, /* fix1302 前端字段别名 */
    sanctioned: !!c.sanctioned, power: Math.round(powerOf(c)),
    diplomacy: J(c.diplomacy, {}),
    industry: { military: c.ind_military, economy: c.ind_economy, tech: c.ind_tech },
    resources: { oil: c.res_oil, food: c.res_food, metal: c.res_metal, rare: c.res_rare },
    forces: { army: c.army, navy: c.navy, airforce: c.airforce, missiles: c.missiles, nukes: c.nukes } };
}
const conflictById = id => db.prepare('SELECT * FROM econ_conflicts WHERE id=?').get(Number(id));
function conflictView(cf, withLogs) {
  if (!cf) return null;
  const a = countryById(cf.a_id), b = countryById(cf.b_id);
  const out = { ...cf, a: a ? { id: a.id, code: a.code, name: a.name, stability: a.stability, power: Math.round(powerOf(a)) } : null,
    b: b ? { id: b.id, code: b.code, name: b.name, stability: b.stability, power: Math.round(powerOf(b)) } : null,
    winner: cf.winner_id ? (() => { const w = countryById(cf.winner_id); return w ? { id: w.id, code: w.code, name: w.name } : null; })() : null,
    a_name: a ? a.name : '', b_name: b ? b.name : '', side_a: a ? a.name : '', side_b: b ? b.name : '',
    score_a: cf.score_a || 0, score_b: cf.score_b || 0,
    volunteers: db.prepare('SELECT COUNT(*) c FROM econ_volunteers WHERE conflict_id=?').get(cf.id).c,
    bet_pool_cents: db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM econ_bets WHERE conflict_id=? AND status='open'").get(cf.id).s };
  if (withLogs) out.logs = db.prepare('SELECT * FROM econ_war_logs WHERE conflict_id=? ORDER BY id DESC LIMIT 100').all(cf.id)
    .map(r => ({ ...r, detail: J(r.detail, {}) })).reverse();
  return out;
}

/* 战争冲击系数 -> site_settings（股票/商城/通胀读取；war_link_market 关时清零市场项） */
function updateShock() {
  const rows = db.prepare("SELECT * FROM econ_conflicts WHERE status='active'").all();
  const kindW = { friction: 0.3, raid: 0.6, declare: 1, proxy: 0.5, full: 1.6 };
  let heat = 0;
  for (const cf of rows) heat += (kindW[cf.kind] || 1) * (cf.intensity || 0);
  const winter = cfgN('nuclear_winter_stage');
  heat += winter * 120;
  const link = cfgN('war_link_market');
  const shock = {
    heat: Math.round(heat),
    stock_bp: link ? -clamp(Math.round(heat * 2), 0, 3000) : 0,
    shop_bp: link ? clamp(Math.round(heat * 1.2), 0, 2000) : 0,
    oil_bp: link ? clamp(Math.round(heat * 3), 0, 5000) : 0,
    inflation_bp: cfgN('war_link_inflation') ? clamp(Math.round(heat * 0.8), 0, 1500) : 0,
    nuclear_winter_stage: winter, active_conflicts: rows.length, updated_at: now(),
  };
  setCfg('shock_stock_bp', shock.stock_bp); setCfg('shock_shop_bp', shock.shop_bp);
  setCfg('shock_oil_bp', shock.oil_bp); setCfg('shock_inflation_bp', shock.inflation_bp);
  setCfg('shock_heat', shock.heat); setCfg('shock_updated_at', shock.updated_at);
  setSetting('war_shock_stock_bp', shock.stock_bp); setSetting('war_shock_shop_bp', shock.shop_bp);
  setSetting('war_shock_oil_bp', shock.oil_bp); setSetting('war_shock_inflation_bp', shock.inflation_bp);
  setSetting('war_shock_bp', shock.stock_bp);
  return shock;
}
const shockView = () => ({ heat: cfgN('shock_heat'), stock_bp: cfgN('shock_stock_bp'),
  shop_bp: cfgN('shock_shop_bp'), oil_bp: cfgN('shock_oil_bp'),
  inflation_bp: cfgN('shock_inflation_bp'), nuclear_winter_stage: cfgN('nuclear_winter_stage'),
  active_conflicts: db.prepare("SELECT COUNT(*) c FROM econ_conflicts WHERE status='active'").get().c,
  updated_at: cfgN('shock_updated_at') });

/* ================= 通胀结算 ================= */
function sumSafe(sql, args) { try { const r = db.prepare(sql).get(...(args || [])); return r && r.s ? Number(r.s) : 0; } catch { return 0; } }
/* 五分项信号（bp）：流通量增速 / 商城交易增速 / 放款强度 / 税收回收（负）/ 存款释放 */
function inflationComponents(periodMs) {
  const t = now(), from = t - periodMs, prevFrom = t - periodMs * 2;
  const circulation = tableExists('wallets') ? sumSafe('SELECT COALESCE(SUM(balance_cents),0) s FROM wallets') : 0;
  const prevCirc = Number(cfgRaw('snap_circulation')) || 0;
  const circBp = prevCirc > 0 && circulation > 0
    ? clamp(Math.round((circulation - prevCirc) / prevCirc * 10000), -2000, 2000) : 0;
  const shopCur = sumSafe(`SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns
    WHERE amount_cents<0 AND created_at>=? AND (type LIKE '%shop%' OR type LIKE '%dressup%')`, [from]);
  const shopPrev = sumSafe(`SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns
    WHERE amount_cents<0 AND created_at>=? AND created_at<? AND (type LIKE '%shop%' OR type LIKE '%dressup%')`, [prevFrom, from]);
  const shopBp = shopPrev > 0 ? clamp(Math.round((shopCur - shopPrev) / shopPrev * 10000), -2000, 2000)
    : (shopCur > 0 && circulation > 0 ? clamp(Math.round(shopCur / circulation * 10000), 0, 500) : 0);
  const lending = tableExists('loans')
    ? sumSafe('SELECT COALESCE(SUM(principal_cents),0) s FROM loans WHERE created_at>=?', [from]) : 0;
  const lendingBp = circulation > 0 ? clamp(Math.round(lending / circulation * 10000), 0, 2000) : 0;
  const tax = tableExists('tax_records')
    ? sumSafe('SELECT COALESCE(SUM(tax_cents),0) s FROM tax_records WHERE created_at>=?', [from]) : 0;
  const taxBp = circulation > 0 ? -clamp(Math.round(tax / circulation * 10000), 0, 2000) : 0;
  let release = 0;
  if (tableExists('wealth_ledger'))
    release += sumSafe(`SELECT COALESCE(SUM(amount_cents),0) s FROM wealth_ledger
      WHERE type IN ('redeem','mature','payout') AND created_at>=?`, [from]);
  release += sumSafe(`SELECT COALESCE(SUM(payout_cents),0) s FROM econ_hedge_deposits WHERE redeemed_at>=?`, [from]);
  const releaseBp = circulation > 0 ? clamp(Math.round(release / circulation * 10000), 0, 2000) : 0;
  return { circulation_cents: circulation, circ_bp: circBp, shop_bp: shopBp, lending_bp: lendingBp,
    tax_recycle_bp: taxBp, deposit_release_bp: releaseBp,
    raw_amounts: { shop_cents: shopCur, lending_cents: lending, tax_cents: tax, release_cents: release } };
}
/* 债务联动：按本期通胀率调整 loans 未还本金（容错查表结构；principal += 未还*rate） */
function adjustDebt(rateBp) {
  const out = { enabled: !!cfgN('link_debt'), loans: 0, delta_cents: 0 };
  if (!out.enabled || !rateBp || !tableExists('loans')) return out;
  const cols = tableCols('loans');
  if (!cols.includes('principal_cents')) return out;
  const hasRepaid = cols.includes('repaid_cents'), hasStatus = cols.includes('status');
  const rows = db.prepare(`SELECT id,principal_cents${hasRepaid ? ',repaid_cents' : ''} FROM loans
    ${hasStatus ? "WHERE status IN ('active','overdue')" : ''}`).all();
  const upd = db.prepare('UPDATE loans SET principal_cents=? WHERE id=?');
  for (const r of rows) {
    const outstanding = Math.max(0, r.principal_cents - (hasRepaid ? r.repaid_cents || 0 : 0));
    if (!outstanding) continue;
    const delta = Math.round(outstanding * rateBp / 10000);
    if (!delta) continue;
    upd.run(Math.max(hasRepaid ? r.repaid_cents || 0 : 0, r.principal_cents + delta), r.id);
    out.loans++; out.delta_cents += delta;
  }
  return out;
}
function settleInflation(actor, opts) {
  opts = opts || {};
  if (!cfgN('enabled') || !cfgN('inflation_enabled')) throw err('通胀系统已关闭');
  if (cfgN('inflation_melted') && !opts.force) throw err('通胀熔断中：请站长在后台解除熔断后再结算', 423);
  const mode = opts.mode || cfgS('inflation_mode');
  const periodMs = cfgN('inflation_period_sec') * 1000;
  const comp = inflationComponents(periodMs);
  let rawBp, detail = { components: comp };
  if (mode === 'manual') {
    rawBp = clampInt(opts.rate_bp != null ? opts.rate_bp : cfgN('inflation_manual_bp'), -5000, 10000, 0);
    detail.manual_bp = rawBp;
  } else {
    const w = { circ: cfgN('w_circulation'), shop: cfgN('w_shop'), lending: cfgN('w_lending'),
      tax: cfgN('w_tax_recycle'), release: cfgN('w_deposit_release') };
    const wSum = w.circ + w.shop + w.lending + w.tax + w.release;
    if (wSum <= 0) throw err('通胀权重全为 0，请先在后台配置权重');
    rawBp = Math.round((comp.circ_bp * w.circ + comp.shop_bp * w.shop + comp.lending_bp * w.lending
      + comp.tax_recycle_bp * w.tax + comp.deposit_release_bp * w.release) / wSum);
    detail.weights = w;
    if (cfgN('war_link_inflation')) {
      const warBp = cfgN('shock_inflation_bp');
      detail.war_shock_bp = warBp;
      rawBp += clamp(warBp, 0, 1500);
    }
  }
  /* 熔断：原始通胀率超阈值则冻结系数、不结算（站长手动解除） */
  if (cfgN('inflation_melt_enabled') && Math.abs(rawBp) > cfgN('inflation_melt_threshold_bp') && !opts.bypass_melt) {
    setCfg('inflation_melted', 1);
    const coef = inflationCoef();
    const info = db.prepare(`INSERT INTO econ_inflation_history(mode,raw_bp,applied_bp,coef_before,coef_after,melted,detail,actor,created_at)
      VALUES(?,?,0,?,?,1,?,?,?)`).run(mode, rawBp, coef, coef, JSON.stringify(detail), actor || 'system', now());
    audit(actor, 'inflation_melt', 'inflation', Number(info.lastInsertRowid), { raw_bp: rawBp, threshold_bp: cfgN('inflation_melt_threshold_bp') });
    announce('通胀熔断', '本期原始通胀率 ' + (rawBp / 100).toFixed(2) + '% 超过熔断阈值，价格系数已冻结，等待站长处理（纯娱乐模拟）。');
    return { melted: true, raw_bp: rawBp, applied_bp: 0, coef, history_id: Number(info.lastInsertRowid), detail };
  }
  /* 单期缓冲：本期率相对上期率的摆动不超过 buffer_bp，再钳制上下限 */
  const lastRate = cfgN('last_rate_bp'), buffer = cfgN('inflation_buffer_bp');
  let applied = buffer > 0 && cfgN('last_settle_at') > 0
    ? lastRate + clamp(rawBp - lastRate, -buffer, buffer) : rawBp;
  applied = clamp(applied, cfgN('inflation_min_bp'), cfgN('inflation_max_bp'));
  let result;
  withTxn(() => {
    const coefBefore = inflationCoef();
    const coefAfter = clamp(coefBefore * (1 + applied / 10000), 0.1, 100);
    const debt = adjustDebt(applied);
    detail.debt = debt; detail.buffer_bp = buffer; detail.last_rate_bp = lastRate;
    setCfg('coef', coefAfter.toFixed(8));
    setCfg('last_rate_bp', applied);
    setCfg('last_settle_at', now());
    setCfg('snap_circulation', comp.circulation_cents);
    const info = db.prepare(`INSERT INTO econ_inflation_history(mode,raw_bp,applied_bp,coef_before,coef_after,melted,detail,actor,created_at)
      VALUES(?,?,?,?,?,0,?,?,?)`).run(mode, rawBp, applied, coefBefore, coefAfter,
      JSON.stringify(detail), actor || 'system', now());
    result = { melted: false, mode, raw_bp: rawBp, applied_bp: applied, rate_bp: applied,
      coef_before: coefBefore, coef_after: coefAfter, coef: coefAfter,
      history_id: Number(info.lastInsertRowid), detail };
    audit(actor, 'inflation_settle', 'inflation', result.history_id,
      { mode, raw_bp: rawBp, applied_bp: applied, coef_before: coefBefore, coef_after: coefAfter, debt });
  });
  news('inflation', '通胀结算', '本期通胀率 ' + (applied / 100).toFixed(2) + '%，价格系数 ' +
    result.coef_before.toFixed(4) + ' → ' + result.coef_after.toFixed(4) + '（纯娱乐模拟）。');
  if (Math.abs(applied) >= cfgN('inflation_announce_threshold_bp') && cfgN('inflation_announce_threshold_bp') > 0)
    announce('价格指数变动', '本期通胀率 ' + (applied / 100).toFixed(2) + '%，商城非白名单商品价格已按系数 ' +
      result.coef_after.toFixed(4) + ' 调整（纯娱乐模拟）。');
  return result;
}

/* ================= 商城价格 / 保值存款 / 税收报表 ================= */
function shopPrices(limit, offset, source) {
  const coef = inflationCoef(), linked = !!cfgN('link_shop');
  const items = [];
  if ((!source || source === 'dressup') && tableExists('dressup_items')) {
    const cols = tableCols('dressup_items');
    const rows = db.prepare(`SELECT * FROM dressup_items ${cols.includes('status') ? "WHERE status='on'" : ''}
      ORDER BY ${cols.includes('sort') ? 'sort,' : ''}id LIMIT ? OFFSET ?`).all(limit, offset);
    for (const r of rows) {
      const base = r.base_price_cents > 0 ? r.base_price_cents : (r.price || 0);
      const locked = !!r.whitelist || !linked;
      items.push({ source: 'dressup', id: r.id, sku: r.sku || '', name: r.name, category: r.category,
        base_price_cents: base, whitelist: !!r.whitelist, locked,
        price_cents: locked ? base : Math.max(1, Math.round(base * coef)) });
    }
  }
  if (!source || source === 'shop') {
    try {
      const ITEMS = require('../data/shop-items');
      const list = Array.isArray(ITEMS) ? ITEMS : (ITEMS.ITEMS || []);
      for (const i of list.slice(offset, offset + limit)) {
        const base = i.price_cents || 0;
        items.push({ source: 'shop', id: i.id, sku: i.id, name: i.name, category: i.category,
          base_price_cents: base, whitelist: false, locked: !linked,
          price_cents: linked ? Math.max(1, Math.round(base * coef)) : base });
      }
    } catch {}
  }
  return { coef, link_shop: linked, items, total_returned: items.length };
}
function hedgeView(h) {
  if (!h) return null;
  const coef = inflationCoef();
  const comp = cfgN('link_hedge') ? Math.round(h.principal_cents * Math.max(0, coef / h.coef_in - 1)) : 0;
  return { ...h, coef_now: coef, est_compensation_cents: h.status === 'active' ? comp : h.compensation_cents,
    est_payout_cents: h.status === 'active' ? h.principal_cents + comp : h.payout_cents };
}
function taxReport(uid) {
  const coef = inflationCoef();
  const sources = [];
  let nominalTax = 0, nominalGross = 0; const byKind = {};
  const add = (kind, gross, tax, count) => {
    nominalTax += tax; nominalGross += gross;
    byKind[kind] = byKind[kind] || { kind, count: 0, gross_cents: 0, tax_cents: 0 };
    byKind[kind].count += count; byKind[kind].gross_cents += gross; byKind[kind].tax_cents += tax;
  };
  if (tableExists('tax_records')) {
    sources.push('tax_records');
    for (const r of db.prepare(`SELECT kind,COUNT(*) c,COALESCE(SUM(amount_cents),0) g,COALESCE(SUM(tax_cents),0) t
      FROM tax_records WHERE user_id=? GROUP BY kind`).all(uid)) add(r.kind, r.g, r.t, r.c);
  }
  if (tableExists('eq_tax_certs')) {
    sources.push('eq_tax_certs');
    for (const r of db.prepare(`SELECT kind,COUNT(*) c,COALESCE(SUM(gross_cents),0) g,COALESCE(SUM(tax_cents),0) t
      FROM eq_tax_certs WHERE user_id=? GROUP BY kind`).all(uid)) add('equity_' + r.kind, r.g, r.t, r.c);
  }
  const kinds = Object.values(byKind).map(k => ({ ...k,
    constant_tax_cents: Math.round(k.tax_cents / coef), constant_gross_cents: Math.round(k.gross_cents / coef) }));
  return { coef, sources, by_kind: kinds,
    current_price: { gross_cents: nominalGross, tax_cents: nominalTax },
    constant_price: { gross_cents: Math.round(nominalGross / coef), tax_cents: Math.round(nominalTax / coef) },
    note: '现价为名义金额；不变价=现价/通胀系数（纯娱乐模拟）' };
}

/* ================= 战争引擎 ================= */
const CONFLICT_KINDS = ['friction', 'raid', 'declare', 'proxy', 'full'];
const KIND_CN = { friction: '摩擦', raid: '突袭', declare: '宣战', proxy: '代理人战争', full: '全面战争' };
const EVENT_KINDS = ['unrest', 'riot', 'coup', 'famine', 'refugees', 'rebuild',
  'oil_tanker', 'harvest', 'mineral', 'epidemic', 'pirate', 'tech'];
const EVENT_CN = { unrest: '内乱', riot: '暴动', coup: '政变', famine: '饥荒', refugees: '难民潮', rebuild: '战后重建',
  oil_tanker: '油轮丰收', harvest: '农业丰收', mineral: '发现矿脉', epidemic: '流行病', pirate: '海盗袭扰', tech: '科技突破' };
function saveCountry(c) {
  db.prepare(`UPDATE econ_countries SET population=?,treasury_cents=?,stability=?,morale=?,favor=?,
    ind_military=?,ind_economy=?,ind_tech=?,res_oil=?,res_food=?,res_metal=?,res_rare=?,
    army=?,navy=?,airforce=?,missiles=?,nukes=?,template=?,is_unsc=?,diplomacy=?,
    unrest=?,famine=?,refugees=?,sanctioned=?,updated_at=? WHERE id=?`)
    .run(Math.max(0, Math.round(c.population)), Math.round(c.treasury_cents),
      clamp(Math.round(c.stability), 0, 100), clamp(Math.round(c.morale), 0, 100), clamp(Math.round(c.favor), 0, 100),
      clamp(Math.round(c.ind_military), 0, 100), clamp(Math.round(c.ind_economy), 0, 100), clamp(Math.round(c.ind_tech), 0, 100),
      Math.max(0, Math.round(c.res_oil)), Math.max(0, Math.round(c.res_food)),
      Math.max(0, Math.round(c.res_metal)), Math.max(0, Math.round(c.res_rare)),
      Math.max(0, Math.round(c.army)), Math.max(0, Math.round(c.navy)), Math.max(0, Math.round(c.airforce)),
      Math.max(0, Math.round(c.missiles)), Math.max(0, Math.round(c.nukes)),
      c.template, c.is_unsc ? 1 : 0, typeof c.diplomacy === 'string' ? c.diplomacy : JSON.stringify(c.diplomacy || {}),
      clamp(Math.round(c.unrest || 0), 0, 100), clamp(Math.round(c.famine || 0), 0, 100),
      Math.max(0, Math.round(c.refugees || 0)), c.sanctioned ? 1 : 0, now(), c.id);
  return countryById(c.id);
}
function applyEvent(kind, country, conflict, rng, actor) {
  if (!EVENT_KINDS.includes(kind)) throw err('事件类型须为 ' + EVENT_KINDS.join('/'));
  if (!country) throw err('国家不存在', 404);
  rng = rng || mulberry32((Date.now() % 2147483647) ^ country.id);
  const c = { ...country }; const r = () => 0.7 + rng() * 0.6;
  let text = '';
  switch (kind) {
    case 'unrest': c.unrest = clamp((c.unrest || 0) + 18 * r(), 0, 100); c.stability -= 6 * r(); c.morale -= 5; text = c.name + '爆发内乱，稳定度下滑'; break;
    case 'riot': c.unrest = clamp((c.unrest || 0) + 28 * r(), 0, 100); c.stability -= 10 * r(); c.treasury_cents -= Math.round(c.treasury_cents * 0.02 * r()); text = c.name + '多地暴动，国库受损'; break;
    case 'coup': c.stability = clamp(c.stability - 16 * r(), 5, 100); c.morale -= 10; c.unrest = clamp((c.unrest || 0) + 20, 0, 100);
      c.template = ['hawk', 'isolationist', 'hegemon'][Math.floor(rng() * 3)]; text = c.name + '发生政变，新政权转向' + TEMPLATE_CN[c.template]; break;
    case 'famine': c.famine = clamp((c.famine || 0) + 30 * r(), 0, 100); c.res_food = Math.max(0, c.res_food - 120 * r()); c.stability -= 8 * r(); c.refugees = (c.refugees || 0) + Math.round(c.population * 0.004 * r()); text = c.name + '饥荒蔓延，粮食告急'; break;
    case 'refugees': c.refugees = (c.refugees || 0) + Math.round(c.population * 0.01 * r()); c.stability -= 4 * r(); c.treasury_cents -= Math.round(c.treasury_cents * 0.015 * r()); text = c.name + '涌入大批难民，安置压力陡增'; break;
    case 'rebuild': c.stability += 8 * r(); c.unrest = Math.max(0, (c.unrest || 0) - 20); c.famine = Math.max(0, (c.famine || 0) - 20);
      c.refugees = Math.round((c.refugees || 0) * 0.5); c.ind_economy = clamp(c.ind_economy + 3, 0, 100); text = c.name + '启动重建计划，局势回稳'; break;
    case 'oil_tanker': c.res_oil += Math.round(160 * r()); c.treasury_cents += Math.round(800000000 * r()); text = c.name + '油轮船队满载而归，能源与国库双丰收'; break;
    case 'harvest': c.res_food += Math.round(220 * r()); c.famine = Math.max(0, (c.famine || 0) - 25); c.stability += 4; text = c.name + '农业大丰收，粮价回落'; break;
    case 'mineral': c.res_metal += Math.round(180 * r()); c.res_rare += Math.round(90 * r()); c.treasury_cents += Math.round(500000000 * r()); text = c.name + '发现大型矿脉，资源储备大增'; break;
    case 'epidemic': c.population = Math.round(c.population * (1 - 0.003 * r())); c.stability -= 7 * r(); c.ind_economy = clamp(c.ind_economy - 4, 0, 100); text = c.name + '流行病扩散，经济承压'; break;
    case 'pirate': c.treasury_cents -= Math.round(c.treasury_cents * 0.012 * r()); c.navy = Math.max(0, c.navy - Math.round(4 * r())); text = c.name + '商船遭海盗袭扰，海军出动护航'; break;
    case 'tech': c.ind_tech = clamp(c.ind_tech + 6 * r(), 0, 100); c.ind_military = clamp(c.ind_military + 2, 0, 100); text = c.name + '取得科技突破，军工与产业升级'; break;
  }
  const saved = saveCountry(c);
  news('event', EVENT_CN[kind], text + '（纯娱乐模拟）。', conflict ? conflict.id : 0, c.id);
  if (conflict) warLog(conflict.id, conflict.round, 'event', text, { kind, country_id: c.id });
  audit(actor || 'system', 'war_event', 'country', c.id, { kind, text });
  updateShock();
  return { kind, kind_cn: EVENT_CN[kind], text, country: countryView(saved) };
}
/* 联合国：提案创建即按模板/外交生成各国票（常任国可否决），到期或强制裁决 */
function createUnProposal(body, actor) {
  const kind = ['condemn', 'ceasefire', 'sanction', 'peacekeeping', 'humanitarian'].includes(body.kind) ? body.kind : 'condemn';
  const target = body.target_country_id || body.country_id ? resolveCountry(body.target_country_id || body.country_id) : null;
  const conflict = body.conflict_id ? conflictById(body.conflict_id) : null;
  if ((body.target_country_id || body.country_id) && !target) throw err('目标国家不存在', 404);
  if (body.conflict_id && !conflict) throw err('冲突不存在', 404);
  const title = String(body.title || ({ condemn: '谴责侵略行为', ceasefire: '呼吁立即停火', sanction: '实施经济制裁',
    peacekeeping: '派遣维和部队', humanitarian: '人道主义援助通道' }[kind] + (target ? '（针对' + target.name + '）' : ''))).slice(0, 120);
  let proposal;
  withTxn(() => {
    const info = db.prepare(`INSERT INTO econ_un_proposals(title,kind,target_country_id,conflict_id,status,detail,created_at,closes_at)
      VALUES(?,?,?,?,'open',?,?,?)`).run(title, kind, target ? target.id : 0, conflict ? conflict.id : 0,
      JSON.stringify(body.detail || {}), now(), now() + clampInt(body.ttl_sec, 60, 30 * 86400, 86400) * 1000);
    const pid = Number(info.lastInsertRowid);
    const rng = mulberry32(pid * 2654435761);
    let yes = 0, no = 0, abstain = 0, vetoBy = 0;
    const insVote = db.prepare('INSERT OR IGNORE INTO econ_un_votes(proposal_id,country_id,vote,created_at) VALUES(?,?,?,?)');
    for (const c of db.prepare('SELECT * FROM econ_countries ORDER BY id').all()) {
      let score = { dove: 55, trade: 40, isolationist: 0, hawk: -25, hegemon: -35 }[c.template] || 0;
      if (target && c.id === target.id) score = -100;
      else if (target) {
        const dip = J(c.diplomacy, {})[target.code];
        if (dip) score -= dip.score; // 与目标关系越好越反对制裁/谴责
      }
      score += (rng() - 0.5) * 50;
      let vote = score > 18 ? 'yes' : score < -18 ? 'no' : 'abstain';
      if (c.is_unsc && vote === 'no' && score < -45 && !vetoBy) { vote = 'veto'; vetoBy = c.id; }
      insVote.run(pid, c.id, vote, now());
      if (vote === 'yes') yes++; else if (vote === 'abstain') abstain++; else no++;
    }
    db.prepare('UPDATE econ_un_proposals SET yes=?,no=?,abstain=?,veto_by=? WHERE id=?').run(yes, no, abstain, vetoBy, pid);
    proposal = db.prepare('SELECT * FROM econ_un_proposals WHERE id=?').get(pid);
  });
  news('un', '联合国提案', title + ' 已提交表决（赞成 ' + proposal.yes + ' / 反对 ' + proposal.no +
    ' / 弃权 ' + proposal.abstain + (proposal.veto_by ? ' / 常任理事国拟行使否决' : '') + '，纯娱乐模拟）。',
    conflict ? conflict.id : 0, target ? target.id : 0);
  audit(actor || 'system', 'un_create', 'un_proposal', proposal.id, { kind, title });
  return proposalView(proposal);
}
function proposalView(p, uid) {
  if (!p) return null;
  const target = p.target_country_id ? countryById(p.target_country_id) : null;
  const veto = p.veto_by ? countryById(p.veto_by) : null;
  return { ...p, detail: J(p.detail, {}),
    target: target ? { id: target.id, code: target.code, name: target.name } : null,
    veto_country: veto ? { id: veto.id, code: veto.code, name: veto.name } : null,
    my_vote: uid ? ((db.prepare('SELECT choice FROM econ_user_votes WHERE user_id=? AND proposal_id=?').get(uid, p.id) || {}).choice || null) : null,
    votes: db.prepare(`SELECT v.vote,c.id country_id,c.code,c.name,c.is_unsc FROM econ_un_votes v
      JOIN econ_countries c ON c.id=v.country_id WHERE v.proposal_id=? ORDER BY c.id`).all(p.id) };
}
function decideUnProposal(p, force, actor) {
  if (!p) throw err('提案不存在', 404);
  if (p.status !== 'open' && !force) throw err('提案已裁决：' + p.status);
  let status;
  if (force === 'pass') status = 'passed';
  else if (force === 'veto') status = 'vetoed';
  else if (force === 'reject') status = 'rejected';
  else if (p.veto_by) status = 'vetoed';
  else status = p.yes > p.no ? 'passed' : 'rejected';
  let effect = null;
  withTxn(() => {
    db.prepare('UPDATE econ_un_proposals SET status=?,decided_at=? WHERE id=?').run(status, now(), p.id);
    if (status === 'passed') {
      const target = p.target_country_id ? countryById(p.target_country_id) : null;
      const conflict = p.conflict_id ? conflictById(p.conflict_id) : null;
      if (p.kind === 'sanction' && target) {
        const c = { ...target, sanctioned: 1, stability: target.stability - 5,
          treasury_cents: Math.round(target.treasury_cents * 0.94), ind_economy: clamp(target.ind_economy - 3, 0, 100) };
        saveCountry(c); effect = target.name + '遭经济制裁，国库与产业受损';
      } else if (p.kind === 'peacekeeping' && conflict && conflict.status === 'active') {
        db.prepare('UPDATE econ_conflicts SET intensity=MAX(5,intensity-25),updated_at=? WHERE id=?').run(now(), conflict.id);
        warLog(conflict.id, conflict.round, 'un', '维和部队进驻，冲突烈度下降', { proposal_id: p.id });
        effect = '维和部队进驻，冲突烈度下降';
      } else if (p.kind === 'ceasefire' && conflict && conflict.status === 'active') {
        effect = '停火决议通过，等待双方执行（站长可强制停战）';
        warLog(conflict.id, conflict.round, 'un', effect, { proposal_id: p.id });
      } else if (p.kind === 'humanitarian' && target) {
        const c = { ...target, res_food: target.res_food + 150, famine: Math.max(0, (target.famine || 0) - 20),
          refugees: Math.round((target.refugees || 0) * 0.7), stability: target.stability + 3 };
        saveCountry(c); effect = target.name + '获得人道主义援助';
      } else if (target) {
        const c = { ...target, favor: clamp(target.favor - 8, 0, 100), stability: target.stability - 2 };
        saveCountry(c); effect = target.name + '遭国际谴责，声望受损';
      }
    }
  });
  news('un', '联合国裁决', '提案「' + p.title + '」结果：' +
    ({ passed: '通过', vetoed: '被否决', rejected: '未通过' }[status] || status) +
    (effect ? '；' + effect : '') + '（纯娱乐模拟）。', p.conflict_id, p.target_country_id);
  audit(actor || 'system', 'un_decide', 'un_proposal', p.id, { status, force: force || '', effect });
  updateShock();
  return { proposal: proposalView(db.prepare('SELECT * FROM econ_un_proposals WHERE id=?').get(p.id)), effect };
}
function settleBets(conflict) {
  const bets = db.prepare("SELECT * FROM econ_bets WHERE conflict_id=? AND status='open'").all(conflict.id);
  let paid = 0, refunded = 0;
  for (const bet of bets) {
    withTxn(() => {
      const cur = db.prepare('SELECT * FROM econ_bets WHERE id=?').get(bet.id);
      if (!cur || cur.status !== 'open') return;
      let status, payout = 0;
      if (!conflict.winner_id && cur.pick_country_id === 0) { status = 'won'; payout = cur.test_mode ? 0 : Math.round(cur.amount_cents * cur.odds_bp / 10000); paid++; }
      else if (!conflict.winner_id) { status = 'refunded'; payout = cur.test_mode ? 0 : cur.amount_cents; refunded++; }
      else if (cur.pick_country_id === conflict.winner_id) {
        status = 'won'; payout = cur.test_mode ? 0 : Math.round(cur.amount_cents * cur.odds_bp / 10000); paid++;
      } else status = 'lost';
      db.prepare('UPDATE econ_bets SET status=?,payout_cents=?,settled_at=? WHERE id=?')
        .run(status, payout, now(), cur.id);
      if (payout > 0) wallet.credit(cur.user_id, payout, status === 'won' ? 'econ_bet_win' : 'econ_bet_refund',
        0, String(conflict.id), status === 'won' ? '局势竞猜命中派奖（虚拟）' : '局势竞猜退款（虚拟）');
      if (status === 'won') bumpStats(cur.user_id, { bets_won: 1, points: 20 });
      notify(cur.user_id, '局势竞猜结算', status === 'won' ? '竞猜命中，派奖 ¥' + (payout / 100).toFixed(2) + ' 已入钱包（虚拟）'
        : status === 'refunded' ? '冲突无胜负，竞猜本金已退回（虚拟）' : '竞猜未命中（虚拟）');
    });
  }
  return { settled: bets.length, paid, refunded };
}
function endConflict(conflict, winnerId, reason, actor) {
  let out;
  withTxn(() => {
    const cur = conflictById(conflict.id);
    if (!cur || cur.status === 'ended') { out = cur; return; }
    db.prepare("UPDATE econ_conflicts SET status='ended',winner_id=?,ended_at=?,updated_at=? WHERE id=?")
      .run(winnerId || 0, now(), now(), cur.id);
    out = conflictById(cur.id);
  });
  const a = countryById(out.a_id), b = countryById(out.b_id);
  const winner = winnerId ? countryById(winnerId) : null;
  const text = (a ? a.name : '?') + ' 与 ' + (b ? b.name : '?') + ' 的' + (KIND_CN[out.kind] || out.kind) +
    '结束：' + (winner ? winner.name + ' 获胜' : '无胜负停战') + (reason ? '（' + reason + '）' : '');
  warLog(out.id, out.round, 'end', text, { winner_id: winnerId || 0, reason: reason || '' });
  news('war', '冲突结束', text + '（纯娱乐模拟）。', out.id, winnerId || 0);
  audit(actor || 'system', 'war_end', 'conflict', out.id, { winner_id: winnerId || 0, reason: reason || '' });
  const bets = settleBets(out);
  updateShock();
  return { conflict: conflictView(out, true), bets };
}
function startConflict(body, actor) {
  if (!cfgN('enabled') || !cfgN('war_enabled')) throw err('战争推演已关闭');
  if (cfgN('war_melted')) throw err('战争熔断中：请站长解除熔断后再开战', 423);
  const a = resolveCountry(body.a_id || body.a || body.attacker_id);
  const b = resolveCountry(body.b_id || body.b || body.defender_id);
  if (!a || !b) throw err('双方国家不存在（传 a_id/b_id 或代码）', 404);
  if (a.id === b.id) throw err('不能与自己开战');
  const kind = CONFLICT_KINDS.includes(body.kind) ? body.kind : 'declare';
  const dup = db.prepare(`SELECT id FROM econ_conflicts WHERE status='active'
    AND ((a_id=? AND b_id=?) OR (a_id=? AND b_id=?))`).get(a.id, b.id, b.id, a.id);
  if (dup && !body.allow_duplicate) throw err('双方已有进行中的冲突 #' + dup.id);
  const seed = body.seed != null ? clampInt(body.seed, 1, 2147483647, 1)
    : crypto.randomBytes(4).readUInt32LE(0) % 2147483647 || 1;
  const intensity = { friction: 15, raid: 35, declare: 55, proxy: 40, full: 85 }[kind];
  let conflict;
  withTxn(() => {
    const info = db.prepare(`INSERT INTO econ_conflicts(a_id,b_id,kind,status,round,seed,intensity,
      initial_power_a,initial_power_b,created_by,started_at,updated_at)
      VALUES(?,?,?,'active',0,?,?,?,?,?,?,?)`).run(a.id, b.id, kind, seed, intensity,
      powerOf(a), powerOf(b), actor || 'system', now(), now());
    conflict = conflictById(Number(info.lastInsertRowid));
    for (const [x, y, score] of [[a, b, -60], [b, a, -60]]) {
      const dip = J(x.diplomacy, {});
      dip[y.code] = { score, status: 'war' };
      saveCountry({ ...x, diplomacy: dip, stability: x.stability - (kind === 'full' ? 5 : 2) });
    }
  });
  const text = a.name + ' 与 ' + b.name + ' 爆发' + KIND_CN[kind] + '（种子 ' + seed + '，纯娱乐模拟）';
  warLog(conflict.id, 0, 'start', text, { kind, seed });
  news('war', KIND_CN[kind] + '爆发', text + '。', conflict.id, a.id);
  if (['declare', 'full'].includes(kind)) {
    try { createUnProposal({ kind: 'condemn', target_country_id: a.id, conflict_id: conflict.id }, actor); } catch {}
  }
  audit(actor, 'war_start', 'conflict', conflict.id, { a_id: a.id, b_id: b.id, kind, seed });
  updateShock();
  return conflictView(conflictById(conflict.id), true);
}
/* 回合推演：侦察/空战/海战/陆战/导弹五阶段，mulberry32(seed^round) 可复现 */
function stepConflict(conflict, actor) {
  if (cfgN('war_melted')) throw err('战争熔断中：推演已冻结', 423);
  const cur = conflictById(conflict.id);
  if (!cur) throw err('冲突不存在', 404);
  if (cur.status !== 'active') throw err('冲突已结束或停战，不能推演');
  const round = cur.round + 1;
  const rng = mulberry32((cur.seed ^ Math.imul(round, 2654435761)) >>> 0);
  let a = { ...countryById(cur.a_id) }, b = { ...countryById(cur.b_id) };
  const kindMul = { friction: 0.25, raid: 0.6, declare: 1, proxy: 0.55, full: 1.7 }[cur.kind] || 1;
  const logs = [];
  const phase = (name, atkKey, defKey, weight, label) => {
    const pa = Math.max(1, (a[atkKey] || 0) * weight * (0.6 + a.ind_military / 100) * (0.7 + a.morale / 100));
    const pb = Math.max(1, (b[atkKey] || 0) * weight * (0.6 + b.ind_military / 100) * (0.7 + b.morale / 100));
    const ratioA = pa / (pa + pb);
    const lossRate = 0.012 * kindMul * (0.5 + rng());
    const aLoss = Math.min(a[defKey] || 0, Math.round((a[defKey] || 0) * lossRate * (1 - ratioA) * 2));
    const bLoss = Math.min(b[defKey] || 0, Math.round((b[defKey] || 0) * lossRate * ratioA * 2));
    a[defKey] = Math.max(0, (a[defKey] || 0) - aLoss);
    b[defKey] = Math.max(0, (b[defKey] || 0) - bLoss);
    const text = label + '：' + a.name + ' 损失 ' + aLoss + '，' + b.name + ' 损失 ' + bLoss +
      '（' + (ratioA >= 0.5 ? a.name : b.name) + ' 占优）';
    logs.push({ phase: name, text, detail: { a_loss: aLoss, b_loss: bLoss, ratio_a: +ratioA.toFixed(3) } });
    return ratioA;
  };
  const reconEdge = (a.ind_tech - b.ind_tech) / 100 + (rng() - 0.5) * 0.4;
  logs.push({ phase: 'recon', text: '侦察阶段：' + (reconEdge >= 0 ? a.name : b.name) + ' 情报占优',
    detail: { edge: +reconEdge.toFixed(3) } });
  a.morale = clamp(a.morale + reconEdge * 4, 0, 100); b.morale = clamp(b.morale - reconEdge * 4, 0, 100);
  phase('air', 'airforce', 'airforce', 2.5, '空战');
  phase('naval', 'navy', 'navy', 6, '海战');
  phase('land', 'army', 'army', 0.001, '陆战');
  if ((a.missiles > 0 || b.missiles > 0) && ['declare', 'full', 'raid'].includes(cur.kind)) {
    const aFire = Math.min(a.missiles, Math.round(a.missiles * 0.08 * kindMul * (0.5 + rng())));
    const bFire = Math.min(b.missiles, Math.round(b.missiles * 0.08 * kindMul * (0.5 + rng())));
    a.missiles -= aFire; b.missiles -= bFire;
    a.army = Math.max(0, a.army - Math.round(bFire * 120 * rng()));
    b.army = Math.max(0, b.army - Math.round(aFire * 120 * rng()));
    a.stability -= bFire > 0 ? 1 + rng() * 2 * kindMul : 0;
    b.stability -= aFire > 0 ? 1 + rng() * 2 * kindMul : 0;
    logs.push({ phase: 'missile', text: '导弹互射：' + a.name + ' 发射 ' + aFire + ' 枚，' + b.name + ' 发射 ' + bFire + ' 枚',
      detail: { a_fire: aFire, b_fire: bFire } });
  }
  for (const c of [a, b]) {
    const cost = Math.round((powerOf(c) * 40000 + c.population * 2) * kindMul * (0.7 + rng() * 0.6));
    c.treasury_cents -= cost;
    c.population = Math.max(0, c.population - Math.round(c.population * 0.0004 * kindMul * rng()));
    c.stability -= (0.6 + rng() * 1.4) * kindMul;
    c.res_oil = Math.max(0, c.res_oil - Math.round(6 * kindMul * rng()));
    c.res_food = Math.max(0, c.res_food - Math.round(5 * kindMul * rng()));
    c.res_metal = Math.max(0, c.res_metal - Math.round(4 * kindMul * rng()));
    if (c.stability < 35) { c.unrest = clamp((c.unrest || 0) + 4 * rng(), 0, 100); c.refugees = (c.refugees || 0) + Math.round(c.population * 0.001 * rng()); }
    if (c.res_food < 60) c.famine = clamp((c.famine || 0) + 6, 0, 100);
    if (c.treasury_cents < 0) { c.stability -= 3; c.morale -= 4; }
  }
  let intensity = clamp(Math.round(cur.intensity + (rng() - 0.42) * 14 * kindMul), 5, 100);
  let kind = cur.kind;
  if (kind === 'friction' && rng() < 0.18) { kind = 'raid'; intensity = Math.max(intensity, 35); logs.push({ phase: 'escalate', text: '摩擦升级为突袭', detail: {} }); }
  else if (kind === 'raid' && rng() < 0.12) { kind = 'declare'; intensity = Math.max(intensity, 55); logs.push({ phase: 'escalate', text: '突袭升级为正式宣战', detail: {} }); }
  else if (kind === 'declare' && rng() < 0.06) { kind = 'full'; intensity = Math.max(intensity, 85); logs.push({ phase: 'escalate', text: '战争全面升级', detail: {} }); }
  withTxn(() => {
    saveCountry(a); saveCountry(b);
    db.prepare('UPDATE econ_conflicts SET round=?,intensity=?,kind=?,updated_at=? WHERE id=?')
      .run(round, intensity, kind, now(), cur.id);
    for (const l of logs) warLog(cur.id, round, l.phase, l.text, l.detail);
  });
  /* 随机事件（内乱/饥荒/丰收/科技等） */
  let event = null;
  if (rng() * 10000 < cfgN('war_event_chance_bp')) {
    const pool = ['unrest', 'riot', 'famine', 'refugees', 'oil_tanker', 'harvest', 'mineral', 'epidemic', 'pirate', 'tech'];
    const target = rng() < 0.5 ? countryById(cur.a_id) : countryById(cur.b_id);
    try { event = applyEvent(pool[Math.floor(rng() * pool.length)], target, conflictById(cur.id), rng, actor || 'system'); } catch {}
  }
  /* 联合国自动介入 */
  let un = null;
  if (intensity >= 60 && rng() * 10000 < cfgN('war_un_chance_bp')) {
    try {
      un = createUnProposal({ kind: ['ceasefire', 'sanction', 'peacekeeping'][Math.floor(rng() * 3)],
        target_country_id: rng() < 0.5 ? cur.a_id : cur.b_id, conflict_id: cur.id }, actor || 'system');
    } catch {}
  }
  /* 胜负判定 */
  const na = countryById(cur.a_id), nb = countryById(cur.b_id);
  const pa = powerOf(na), pb = powerOf(nb);
  let ended = null;
  if (na.stability <= 5 || pa < cur.initial_power_a * 0.12) ended = endConflict(cur, nb.id, na.name + ' 崩溃/战力耗尽', actor);
  else if (nb.stability <= 5 || pb < cur.initial_power_b * 0.12) ended = endConflict(cur, na.id, nb.name + ' 崩溃/战力耗尽', actor);
  else if (round >= cfgN('war_max_rounds')) {
    const winner = Math.abs(pa - pb) / Math.max(pa, pb) < 0.08 ? 0 : (pa > pb ? na.id : nb.id);
    ended = endConflict(cur, winner, '达到最大回合按战力判定', actor);
  }
  audit(actor || 'system', 'war_step', 'conflict', cur.id, { round, intensity, kind, ended: !!ended });
  const shock = updateShock();
  return { conflict: conflictView(conflictById(cur.id), true), round, logs, event, un_proposal: un,
    ended: ended ? ended.conflict : null, bets: ended ? ended.bets : null, shock };
}
/* 核打击：门槛（开关/存量/回合或绝境稳定度）+ 核冬天三阶段 */
function nuclearStrike(body, actor) {
  if (!cfgN('nuclear_enabled')) throw err('核武器系统已关闭');
  const attacker = resolveCountry(body.country_id || body.attacker_id || body.a_id);
  if (!attacker) throw err('发起国家不存在', 404);
  const conflict = body.conflict_id ? conflictById(body.conflict_id) : null;
  let target = body.target_id || body.target_country_id ? resolveCountry(body.target_id || body.target_country_id) : null;
  if (!target && conflict) target = countryById(conflict.a_id === attacker.id ? conflict.b_id : conflict.a_id);
  if (!target) throw err('目标国家不存在（传 target_id 或 conflict_id）', 404);
  if (attacker.nukes <= 0) throw err(attacker.name + ' 无核武器存量');
  const desperate = attacker.stability <= cfgN('nuclear_stability_max');
  const roundOk = conflict && conflict.round >= cfgN('nuclear_min_round');
  if (!body.force && !desperate && !roundOk)
    throw err('未达核门槛：需冲突回合≥' + cfgN('nuclear_min_round') + ' 或发起方稳定度≤' +
      cfgN('nuclear_stability_max') + '（站长可 force 强制）', 423);
  const rng = mulberry32((conflict ? conflict.seed : attacker.id * 7919) ^ 0x9e3779b9);
  const stage = clamp(cfgN('nuclear_winter_stage') + 1, 1, 3);
  let result;
  withTxn(() => {
    const atk = { ...countryById(attacker.id) }, tgt = { ...countryById(target.id) };
    atk.nukes -= 1; atk.stability -= 12; atk.favor = clamp(atk.favor - 30, 0, 100); atk.sanctioned = 1;
    const devastation = 0.06 + rng() * 0.08;
    tgt.population = Math.round(tgt.population * (1 - devastation));
    tgt.army = Math.round(tgt.army * 0.72); tgt.navy = Math.round(tgt.navy * 0.8);
    tgt.airforce = Math.round(tgt.airforce * 0.75); tgt.stability = clamp(tgt.stability - 34, 0, 100);
    tgt.morale = clamp(tgt.morale - 30, 0, 100); tgt.famine = clamp((tgt.famine || 0) + 40, 0, 100);
    tgt.refugees = (tgt.refugees || 0) + Math.round(tgt.population * 0.03);
    tgt.treasury_cents = Math.round(tgt.treasury_cents * 0.8);
    saveCountry(atk); saveCountry(tgt);
    for (const c of db.prepare('SELECT * FROM econ_countries WHERE id NOT IN (?,?)').all(atk.id, tgt.id))
      saveCountry({ ...c, stability: c.stability - stage * 2, res_food: Math.max(0, c.res_food - stage * 14) });
    setCfg('nuclear_winter_stage', stage);
    setCfg('nuclear_winter_at', now());
    if (conflict) db.prepare('UPDATE econ_conflicts SET nuclear_used=nuclear_used+1,intensity=100,updated_at=? WHERE id=?')
      .run(now(), conflict.id);
    result = { attacker: countryView(countryById(atk.id)), target: countryView(countryById(tgt.id)),
      nuclear_winter_stage: stage, devastation_bp: Math.round(devastation * 10000) };
  });
  const text = attacker.name + ' 对 ' + target.name + ' 实施核打击，全球进入核冬天第 ' + stage + ' 阶段';
  warLog(conflict ? conflict.id : 0, conflict ? conflict.round : 0, 'nuclear', text, result);
  announce('核打击警报', text + '：粮食与能源价格剧烈波动（纯娱乐模拟）。');
  audit(actor, 'war_nuclear', 'country', target.id, { attacker_id: attacker.id, stage, force: !!body.force });
  result.shock = updateShock();
  return result;
}
function snapshotWar(name, actorId) {
  const data = {
    countries: db.prepare('SELECT * FROM econ_countries ORDER BY id').all(),
    conflicts: db.prepare('SELECT * FROM econ_conflicts ORDER BY id').all(),
    un_proposals: db.prepare('SELECT * FROM econ_un_proposals ORDER BY id').all(),
    settings: db.prepare("SELECT key,value FROM site_settings WHERE key LIKE 'econ120_%'").all(),
    saved_at: now(),
  };
  const info = db.prepare('INSERT INTO econ_snapshots(name,data,created_by,created_at) VALUES(?,?,?,?)')
    .run(String(name || '快照 ' + new Date().toISOString()).slice(0, 80), JSON.stringify(data), actorId || 0, now());
  audit('admin:' + actorId, 'war_snapshot', 'snapshot', Number(info.lastInsertRowid),
    { countries: data.countries.length, conflicts: data.conflicts.length });
  return { id: Number(info.lastInsertRowid), name: String(name || '').slice(0, 80),
    countries: data.countries.length, conflicts: data.conflicts.length, saved_at: data.saved_at };
}
function restoreWar(snapshotId, actorId) {
  const snap = db.prepare('SELECT * FROM econ_snapshots WHERE id=?').get(Number(snapshotId));
  if (!snap) throw err('快照不存在', 404);
  const data = J(snap.data, null);
  if (!data || !Array.isArray(data.countries)) throw err('快照数据损坏');
  withTxn(() => {
    db.exec('DELETE FROM econ_un_votes; DELETE FROM econ_un_proposals; DELETE FROM econ_conflicts; DELETE FROM econ_countries;');
    const insC = db.prepare(`INSERT INTO econ_countries(id,code,name,population,treasury_cents,stability,morale,favor,
      ind_military,ind_economy,ind_tech,res_oil,res_food,res_metal,res_rare,army,navy,airforce,missiles,nukes,
      template,is_unsc,diplomacy,unrest,famine,refugees,sanctioned,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const c of data.countries) insC.run(c.id, c.code, c.name, c.population, c.treasury_cents, c.stability,
      c.morale, c.favor, c.ind_military, c.ind_economy, c.ind_tech, c.res_oil, c.res_food, c.res_metal,
      c.res_rare, c.army, c.navy, c.airforce, c.missiles, c.nukes, c.template, c.is_unsc, c.diplomacy,
      c.unrest || 0, c.famine || 0, c.refugees || 0, c.sanctioned || 0, c.created_at, c.updated_at);
    const insF = db.prepare(`INSERT INTO econ_conflicts(id,a_id,b_id,kind,status,round,seed,intensity,winner_id,
      initial_power_a,initial_power_b,nuclear_used,created_by,started_at,ended_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const f of data.conflicts || []) insF.run(f.id, f.a_id, f.b_id, f.kind, f.status, f.round, f.seed,
      f.intensity, f.winner_id, f.initial_power_a, f.initial_power_b, f.nuclear_used, f.created_by,
      f.started_at, f.ended_at, f.updated_at);
    for (const s of data.settings || []) setSetting(s.key, s.value);
  });
  audit('admin:' + actorId, 'war_restore', 'snapshot', snap.id, { saved_at: data.saved_at });
  news('war', '局势回档', '站长已恢复快照「' + snap.name + '」（用户资产与竞猜记录不回档，纯娱乐模拟）。');
  updateShock();
  return { restored: true, snapshot_id: snap.id, name: snap.name, countries: data.countries.length,
    conflicts: (data.conflicts || []).length, note: '仅恢复国家/冲突/配置，用户钱包与竞猜援助记录不回档' };
}

/* ================= 用户参与 / 成就 / AI 辅助 ================= */
function statsOf(uid) {
  let s = db.prepare('SELECT * FROM econ_user_stats WHERE user_id=?').get(uid);
  if (!s) {
    db.prepare('INSERT OR IGNORE INTO econ_user_stats(user_id,updated_at) VALUES(?,?)').run(uid, now());
    s = db.prepare('SELECT * FROM econ_user_stats WHERE user_id=?').get(uid);
  }
  return s;
}
function bumpStats(uid, delta) {
  statsOf(uid);
  const cols = ['votes', 'intel', 'aids', 'aid_cents', 'volunteers', 'bets', 'bets_won', 'bet_cents', 'discuss', 'points'];
  const sets = [], args = [];
  for (const c of cols) if (delta[c]) { sets.push(c + '=' + c + '+?'); args.push(Math.round(delta[c])); }
  if (!sets.length) return statsOf(uid);
  db.prepare('UPDATE econ_user_stats SET ' + sets.join(',') + ',updated_at=? WHERE user_id=?').run(...args, now(), uid);
  return statsOf(uid);
}
const ACHIEVEMENTS = [
  { key: 'first_vote', name: '民意发声', desc: '参与 1 次民意投票', field: 'votes', target: 1 },
  { key: 'vote_10', name: '舆论领袖', desc: '参与 10 次民意投票', field: 'votes', target: 10 },
  { key: 'first_intel', name: '情报贩子', desc: '购买 1 次情报', field: 'intel', target: 1 },
  { key: 'intel_10', name: '全知之眼', desc: '购买 10 次情报', field: 'intel', target: 10 },
  { key: 'first_aid', name: '人道主义者', desc: '援助 1 次', field: 'aids', target: 1 },
  { key: 'aid_big', name: '慷慨解囊', desc: '累计援助 ¥1000', field: 'aid_cents', target: 100000 },
  { key: 'volunteer', name: '志愿者', desc: '成为 1 次志愿者', field: 'volunteers', target: 1 },
  { key: 'first_bet', name: '局势观察家', desc: '竞猜 1 次', field: 'bets', target: 1 },
  { key: 'bet_win_5', name: '预言家', desc: '竞猜命中 5 次', field: 'bets_won', target: 5 },
  { key: 'discuss_10', name: '论坛常客', desc: '留言讨论 10 次', field: 'discuss', target: 10 },
  { key: 'points_200', name: '世界公民', desc: '成就积分达到 200', field: 'points', target: 200 },
];
function achievementsOf(uid) {
  const s = statsOf(uid);
  const items = ACHIEVEMENTS.map(a => ({ ...a, progress: Math.min(s[a.field] || 0, a.target),
    unlocked: (s[a.field] || 0) >= a.target }));
  return { stats: s, points: s.points, level: 1 + Math.floor(s.points / 100),
    unlocked_count: items.filter(i => i.unlocked).length, items };
}
function aiInsight(uid) {
  /* 双层开关：后台总开关默认关 + 用户个人开关默认关，任一关 => 403 且不执行推演 */
  if (!cfgN('ai_enabled')) throw err('AI 辅助未开启（后台总开关关闭）', 403);
  const s = statsOf(uid);
  if (!s.ai_on) throw err('AI 辅助未开启（请先打开个人开关）', 403);
  const day = new Date().toISOString().slice(0, 10);
  const calls = s.ai_call_day === day ? s.ai_calls : 0;
  if (cfgN('ai_daily_limit') > 0 && calls >= cfgN('ai_daily_limit')) throw err('今日 AI 辅助次数已用完', 429);
  db.prepare('UPDATE econ_user_stats SET ai_calls=?,ai_call_day=?,updated_at=? WHERE user_id=?')
    .run(calls + 1, day, now(), uid);
  const level = cfgN('ai_level');
  const out = { level, coef: inflationCoef(), last_rate_bp: cfgN('last_rate_bp'),
    shock: shockView(), generated_at: now(), engine: 'local-rules',
    note: '本地规则推演（纯娱乐模拟），非投资建议' };
  if (cfgN('ai_allow_inflation')) {
    const hist = db.prepare('SELECT applied_bp FROM econ_inflation_history WHERE melted=0 ORDER BY id DESC LIMIT 5').all();
    const avg = hist.length ? hist.reduce((x, r) => x + r.applied_bp, 0) / hist.length : 0;
    out.inflation = { trend_bp: Math.round(avg),
      advice: avg > 200 ? '通胀偏高：非白名单商品将涨价，可考虑保值存款对冲'
        : avg < -50 ? '通缩倾向：现金购买力上升，保值存款补偿有限'
        : '通胀温和：价格系数平稳' };
    if (level >= 2) out.inflation.components = inflationComponents(cfgN('inflation_period_sec') * 1000);
  }
  if (cfgN('ai_allow_war')) {
    const conflicts = db.prepare("SELECT * FROM econ_conflicts WHERE status='active' ORDER BY intensity DESC LIMIT 10").all();
    out.war = { active: conflicts.length, risks: conflicts.map(cf => {
      const a = countryById(cf.a_id), b = countryById(cf.b_id);
      const pa = powerOf(a), pb = powerOf(b);
      return { conflict_id: cf.id, kind: cf.kind, intensity: cf.intensity, round: cf.round,
        a: a.name, b: b.name, favored: pa >= pb ? a.name : b.name,
        win_prob_a_bp: Math.round(pa / Math.max(1, pa + pb) * 10000) };
    }) };
    if (level >= 2) {
      out.war.unstable = db.prepare('SELECT id,code,name,stability,unrest,famine FROM econ_countries ORDER BY stability ASC LIMIT 5').all();
    }
    if (level >= 3) {
      out.war.strongest = db.prepare('SELECT * FROM econ_countries').all()
        .map(c => ({ id: c.id, code: c.code, name: c.name, power: Math.round(powerOf(c)) }))
        .sort((x, y) => y.power - x.power).slice(0, 5);
      out.war.nuclear_winter_stage = cfgN('nuclear_winter_stage');
    }
  }
  return out;
}

/* ================= 用户接口 ================= */
const router = express.Router(); router.use(auth);
const ok = (res, d) => res.json(econOkBody(d));
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message,
  pay_code: e.pay_code || undefined });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const limitQ = req => clampInt(req.query.limit || req.query.page_size || 50, 1, 200, 50);
const pageQ = req => clampInt(req.query.page || 1, 1, 100000, 1);
const testMode = () => !!cfgN('war_test_mode');
function requirePlay() {
  if (!cfgN('enabled')) throw err('经济与局势系统已关闭');
  if (!cfgN('play_enabled')) throw err('用户参与功能已关闭');
}
function payCheck(uid, amount, req) {
  const pw = wallet.verifyPayAuth(uid, amount, req, { allowExempt: false });
  if (!pw.ok) throw Object.assign(err(pw.msg || '支付密码不正确'), { pay_code: pw.code });
}
const econOkBody = data => ({ code: 0, msg: '操作成功', data, virtual: true,
  notice: '纯娱乐模拟：通胀/保值存款/虚拟国家战争均为站内演示，不接真实资金' });
function finalizeEcon(req, data) { if (req && typeof req.idemTxnFinalize === 'function') req.idemTxnFinalize(econOkBody(data), 200); }
function debitOrThrow(uid, amount, type, ref, note) {
  if (!wallet.debit(uid, amount, type, 0, ref || '', note))
    throw err(wallet.debitFailMsg(uid, amount, type));
}
const myHedge = uid => db.prepare('SELECT * FROM econ_hedge_deposits WHERE user_id=? ORDER BY id DESC LIMIT 100')
  .all(uid).map(hedgeView);
const myBets = uid => db.prepare('SELECT * FROM econ_bets WHERE user_id=? ORDER BY id DESC LIMIT 50').all(uid);

/* v1.23.14 种子：无冲突立刻开1场+联合国提案（幂等，后台 econ120_seed1244=0 可关） */
function seedWar1244(){try{
 if(cfgRaw('seed1244')==='0')return;
 const active=db.prepare("SELECT COUNT(*) c FROM econ_conflicts WHERE status='active'").get().c;
 if(active>0)return;
 const cs=db.prepare('SELECT * FROM econ_countries ORDER BY ind_military DESC LIMIT 6').all();
 if(cs.length<2)return;
 startConflict({a_id:cs[0].id,b_id:cs[cs.length-1].id,kind:'declare',seed:1244},'seed1244');
}catch(e){}}
router.get('/state', wrap(req => { seedWar1244();
  const s = statsOf(req.userId);
  return {
    config: publicCfg(), coef: inflationCoef(), shock: shockView(),
    rate_bp: publicCfg().last_rate_bp || 0, inflation_bp: publicCfg().last_rate_bp || 0,
    ai_enabled: !!s.ai_on, ai_on: !!s.ai_on, /* fix1302 前端顶层字段 */
    inflation_history: db.prepare('SELECT * FROM econ_inflation_history ORDER BY id DESC LIMIT 20').all()
      .map(r => ({ ...r, detail: J(r.detail, {}) })),
    countries_count: db.prepare('SELECT COUNT(*) c FROM econ_countries').get().c,
    conflicts: db.prepare("SELECT * FROM econ_conflicts WHERE status='active' ORDER BY intensity DESC,id DESC LIMIT 20")
      .all().map(cf => conflictView(cf)),
    un_open: db.prepare("SELECT * FROM econ_un_proposals WHERE status='open' ORDER BY id DESC LIMIT 10")
      .all().map(x => proposalView(x, req.userId)),
    news: db.prepare('SELECT * FROM econ_news ORDER BY id DESC LIMIT 20').all(),
    wallet_cents: wallet.walletOf(req.userId).balance_cents,
    hedge: myHedge(req.userId), bets: myBets(req.userId),
    ai: { global_on: !!cfgN('ai_enabled'), level: cfgN('ai_level'), my_on: !!s.ai_on },
    achievements: achievementsOf(req.userId),
  };
}));
router.get('/countries', wrap(req => {
  const tpl = String(req.query.template || '');
  const rows = tpl ? db.prepare('SELECT * FROM econ_countries WHERE template=? ORDER BY id').all(tpl)
    : db.prepare('SELECT * FROM econ_countries ORDER BY id').all();
  return { items: rows.map(countryView), total: rows.length, templates: TEMPLATE_CN };
}));
router.get('/conflicts', wrap(req => { seedWar1244();
  const status = String(req.query.status || '');
  const rows = status ? db.prepare('SELECT * FROM econ_conflicts WHERE status=? ORDER BY id DESC LIMIT ?')
      .all(status, limitQ(req))
    : db.prepare('SELECT * FROM econ_conflicts ORDER BY id DESC LIMIT ?').all(limitQ(req));
  return { items: rows.map(cf => conflictView(cf)), shock: shockView() };
}));
router.get('/conflicts/:id', wrap(req => {
  const cf = conflictById(req.params.id);
  if (!cf) throw err('冲突不存在', 404);
  const _cv = conflictView(cf, true);
  const _disc = db.prepare(`SELECT d.*,u.username FROM econ_discuss d LEFT JOIN users u ON u.id=d.user_id
      WHERE d.conflict_id=? ORDER BY d.id DESC LIMIT 50`).all(cf.id);
  return { conflict: _cv, logs: _cv.logs, rounds: _cv.logs, discuss: _disc, discussions: _disc }; /* fix1302 顶层别名 */
}));
router.get('/un', wrap(req => {
  const status = String(req.query.status || '');
  const rows = status ? db.prepare('SELECT * FROM econ_un_proposals WHERE status=? ORDER BY id DESC LIMIT ?')
      .all(status, limitQ(req))
    : db.prepare('SELECT * FROM econ_un_proposals ORDER BY id DESC LIMIT ?').all(limitQ(req));
  return { items: rows.map(x => proposalView(x, req.userId)) };
}));
router.get('/news', wrap(req => ({
  items: db.prepare('SELECT * FROM econ_news ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(limitQ(req), (pageQ(req) - 1) * limitQ(req)),
  total: db.prepare('SELECT COUNT(*) c FROM econ_news').get().c,
})));
router.get('/achievements', wrap(req => achievementsOf(req.userId)));
router.get('/shop-prices', wrap(req => shopPrices(limitQ(req), (pageQ(req) - 1) * limitQ(req),
  String(req.query.source || ''))));
router.get('/tax-report', wrap(req => taxReport(req.userId)));
router.get('/hedge', wrap(req => ({ items: myHedge(req.userId), coef: inflationCoef(), config: publicCfg() })));
router.get('/discuss', wrap(req => {
  const cid = Number(req.query.conflict_id || 0);
  const rows = cid ? db.prepare(`SELECT d.*,u.username FROM econ_discuss d LEFT JOIN users u ON u.id=d.user_id
      WHERE d.conflict_id=? ORDER BY d.id DESC LIMIT ?`).all(cid, limitQ(req))
    : db.prepare(`SELECT d.*,u.username FROM econ_discuss d LEFT JOIN users u ON u.id=d.user_id
      ORDER BY d.id DESC LIMIT ?`).all(limitQ(req));
  return { items: rows };
}));
router.get('/ai-insight', wrap(req => aiInsight(req.userId)));

router.post('/un/vote', wrap(req => {
  requirePlay();
  const b = req.body || {};
  const p = db.prepare('SELECT * FROM econ_un_proposals WHERE id=?').get(Number(b.proposal_id || b.id));
  if (!p) throw err('提案不存在', 404);
  if (p.status !== 'open') throw err('提案已裁决，不能投票');
  if (db.prepare('SELECT id FROM econ_user_votes WHERE user_id=? AND proposal_id=?').get(req.userId, p.id))
    throw err('已对该提案投过票，不能重复领取奖励');
  const choice = { support: 'support', yes: 'support', oppose: 'oppose', no: 'oppose', abstain: 'abstain' }[String(b.choice || '')] || null;
  if (!choice) throw err('投票选项不合法（support/oppose/abstain）'); /* fix1302 反对不再记成赞成 */
  const reward = testMode() ? 0 : cfgN('vote_reward_cents');
  let vote;
  withTxn(() => {
    const info = db.prepare(`INSERT INTO econ_user_votes(user_id,proposal_id,choice,reward_cents,test_mode,created_at)
      VALUES(?,?,?,?,?,?)`).run(req.userId, p.id, choice, reward, testMode() ? 1 : 0, now());
    vote = db.prepare('SELECT * FROM econ_user_votes WHERE id=?').get(Number(info.lastInsertRowid));
    if (reward > 0) wallet.credit(req.userId, reward, 'econ_vote_reward', 0, String(p.id), '民意投票奖励（虚拟）');
  });
  bumpStats(req.userId, { votes: 1, points: 5 });
  audit('user:' + req.userId, 'un_vote', 'un_proposal', p.id, { choice, reward, test_mode: testMode() });
  return { vote, reward_cents: reward, test_mode: testMode(),
    wallet_cents: wallet.walletOf(req.userId).balance_cents,
    tally: db.prepare(`SELECT choice,COUNT(*) c FROM econ_user_votes WHERE proposal_id=? GROUP BY choice`).all(p.id) };
}));
router.post('/intel', idemMiddleware('econ120:/intel'), wrap(req => {
  requirePlay();
  const b = req.body || {};
  const country = b.country_id || b.country ? resolveCountry(b.country_id || b.country) : null;
  const conflict = b.conflict_id ? conflictById(b.conflict_id) : null;
  if (!country && !conflict) throw err('请提供 country_id 或 conflict_id', 404);
  const price = testMode() ? 0 : cfgN('intel_price_cents');
  if (price > 0) payCheck(req.userId, price, req);
  const rng = mulberry32((country ? country.id : conflict.id) * 40503 ^ Math.floor(now() / DAY));
  const report = { generated_at: now(), accuracy_bp: 7000 + Math.floor(rng() * 2500) };
  if (country) {
    const jitter = v => Math.max(0, Math.round(v * (0.9 + rng() * 0.2)));
    report.country = { id: country.id, code: country.code, name: country.name, template: country.template,
      stability: country.stability, morale: country.morale, unrest: country.unrest, famine: country.famine,
      est_forces: { army: jitter(country.army), navy: jitter(country.navy), airforce: jitter(country.airforce),
        missiles: jitter(country.missiles), nukes: country.nukes },
      est_treasury_cents: jitter(country.treasury_cents), power: Math.round(powerOf(country)),
      weak_points: [country.res_food < 150 ? '粮食储备偏低' : null, country.stability < 50 ? '国内稳定度低' : null,
        country.treasury_cents < 0 ? '国库赤字' : null, country.sanctioned ? '正遭制裁' : null].filter(Boolean) };
  }
  if (conflict) {
    const a = countryById(conflict.a_id), bb = countryById(conflict.b_id);
    report.conflict = { id: conflict.id, kind: conflict.kind, round: conflict.round, intensity: conflict.intensity,
      a: a.name, b: bb.name, win_prob_a_bp: Math.round(powerOf(a) / Math.max(1, powerOf(a) + powerOf(bb)) * 10000) };
  }
  let result;
  withTxn(() => {
    if (price > 0) debitOrThrow(req.userId, price, 'econ_intel', String(country ? country.id : conflict.id), '购买局势情报（虚拟）');
    const info = db.prepare(`INSERT INTO econ_intel(user_id,country_id,conflict_id,price_cents,report,test_mode,created_at)
      VALUES(?,?,?,?,?,?,?)`).run(req.userId, country ? country.id : 0, conflict ? conflict.id : 0,
      price, JSON.stringify(report), testMode() ? 1 : 0, now());
    const row = db.prepare('SELECT * FROM econ_intel WHERE id=?').get(Number(info.lastInsertRowid));
    bumpStats(req.userId, { intel: 1, points: 3 });
    audit('user:' + req.userId, 'intel', country ? 'country' : 'conflict', country ? country.id : conflict.id, { price, test_mode: testMode() });
    result = { intel: { ...row, report }, price_cents: price, test_mode: testMode(),
      wallet_cents: wallet.walletOf(req.userId).balance_cents };
    finalizeEcon(req, result); /* fix1300 扣款+落单+幂等结果同事务 */
  });
  return result;
}));
router.post('/aid', idemMiddleware('econ120:/aid'), wrap(req => {
  requirePlay();
  const b = req.body || {};
  const country = resolveCountry(b.country_id || b.country);
  if (!country) throw err('国家不存在', 404);
  const kind = b.kind === 'supplies' ? 'supplies' : 'money';
  let amount, qty = 0;
  if (kind === 'supplies') {
    qty = clampInt(b.qty, 1, 100000, 0);
    if (!qty) throw err('物资数量不合法');
    amount = qty * cfgN('aid_supply_price_cents');
  } else {
    amount = Math.floor(Number(b.amount_cents));
    if (!Number.isFinite(amount) || amount < cfgN('aid_min_cents'))
      throw err('援助金额不合法（最低 ¥' + (cfgN('aid_min_cents') / 100).toFixed(2) + '）');
  }
  const charge = testMode() ? 0 : amount;
  if (charge > 0) payCheck(req.userId, charge, req);
  let result;
  withTxn(() => {
    if (charge > 0) debitOrThrow(req.userId, charge, 'econ_aid', String(country.id),
      '援助' + country.name + (kind === 'supplies' ? '物资' : '资金') + '（虚拟）');
    const info = db.prepare(`INSERT INTO econ_aid(user_id,country_id,kind,amount_cents,qty,test_mode,created_at)
      VALUES(?,?,?,?,?,?,?)`).run(req.userId, country.id, kind, amount, qty, testMode() ? 1 : 0, now());
    const row = db.prepare('SELECT * FROM econ_aid WHERE id=?').get(Number(info.lastInsertRowid));
    const c = { ...countryById(country.id) };
    if (kind === 'money') c.treasury_cents += amount;
    else { c.res_food += qty; c.famine = Math.max(0, (c.famine || 0) - Math.min(20, qty / 10)); }
    c.stability = clamp(c.stability + Math.min(5, amount / 10000000), 0, 100);
    c.morale = clamp(c.morale + 2, 0, 100); c.favor = clamp(c.favor + 1, 0, 100);
    const saved = saveCountry(c);
    bumpStats(req.userId, { aids: 1, aid_cents: testMode() ? 0 : amount, points: 8 });
    news('aid', '民间援助', '有用户向' + country.name + '提供' +
      (kind === 'supplies' ? qty + ' 单位物资' : '¥' + (amount / 100).toFixed(2) + ' 援助金') + '（纯娱乐模拟）。', 0, country.id);
    audit('user:' + req.userId, 'aid', 'country', country.id, { kind, amount, qty, test_mode: testMode() });
    result = { aid: row, country: countryView(saved), test_mode: testMode(),
      wallet_cents: wallet.walletOf(req.userId).balance_cents };
    finalizeEcon(req, result); /* fix1300 同事务 */
  });
  return result;
}));
router.post('/volunteer', wrap(req => {
  requirePlay();
  const b = req.body || {};
  const country = resolveCountry(b.country_id || b.country);
  if (!country) throw err('国家不存在', 404);
  const conflict = b.conflict_id ? conflictById(b.conflict_id) : null;
  if (b.conflict_id && !conflict) throw err('冲突不存在', 404);
  if (cfgN('volunteer_svip_only') && vipLevel(req.userId) < 2)
    throw err('志愿者为 SVIP 专属（后台可关闭此限制）', 403);
  if (db.prepare('SELECT id FROM econ_volunteers WHERE user_id=? AND country_id=? AND conflict_id=?')
    .get(req.userId, country.id, conflict ? conflict.id : 0)) throw err('已在该地担任志愿者，不能重复报名');
  const role = { medic: 'medic', medical: 'medic', engineer: 'engineer', engineering: 'engineer', logistics: 'logistics', observer: 'observer', recon: 'observer' }[String(b.role || '')] || null;
  if (!role) throw err('志愿岗位不合法'); /* fix1302 岗位名对齐不误记 */
  const reward = testMode() ? 0 : cfgN('volunteer_reward_cents');
  let row, saved;
  withTxn(() => {
    const info = db.prepare(`INSERT INTO econ_volunteers(user_id,country_id,conflict_id,role,reward_cents,test_mode,created_at)
      VALUES(?,?,?,?,?,?,?)`).run(req.userId, country.id, conflict ? conflict.id : 0, role, reward,
      testMode() ? 1 : 0, now());
    row = db.prepare('SELECT * FROM econ_volunteers WHERE id=?').get(Number(info.lastInsertRowid));
    if (reward > 0) wallet.credit(req.userId, reward, 'econ_volunteer', 0, String(country.id), '志愿者补贴（虚拟）');
    const c = { ...countryById(country.id) };
    c.morale = clamp(c.morale + 3, 0, 100); c.stability = clamp(c.stability + 1, 0, 100);
    if (role === 'medic') c.famine = Math.max(0, (c.famine || 0) - 3);
    saved = saveCountry(c);
  });
  bumpStats(req.userId, { volunteers: 1, points: 10 });
  audit('user:' + req.userId, 'volunteer', 'country', country.id, { role, reward, test_mode: testMode() });
  return { volunteer: row, country: countryView(saved), reward_cents: reward, test_mode: testMode(),
    wallet_cents: wallet.walletOf(req.userId).balance_cents };
}));
router.post('/bet', idemMiddleware('econ120:/bet'), wrap(req => {
  requirePlay();
  const b = req.body || {};
  const conflict = conflictById(b.conflict_id);
  if (!conflict) throw err('冲突不存在', 404);
  if (conflict.status !== 'active') throw err('冲突已结束，不能竞猜');
  /* fix1302 前端传 side/option a|b|draw 与后端对齐;draw=和谈 pick_country_id=0 */
  const _side = String(b.side || b.option || '');
  let pick = null, isDraw = false;
  if (_side === 'a') pick = countryById(conflict.a_id);
  else if (_side === 'b') pick = countryById(conflict.b_id);
  else if (_side === 'draw') isDraw = true;
  else pick = resolveCountry(b.pick_country_id || b.pick || b.country_id);
  if (!isDraw && (!pick || ![conflict.a_id, conflict.b_id].includes(pick.id))) throw err('竞猜对象须为冲突双方之一或和谈');
  const amount = Math.floor(Number(b.amount_cents));
  if (!Number.isFinite(amount) || amount < cfgN('bet_min_cents'))
    throw err('竞猜金额不合法（最低 ¥' + (cfgN('bet_min_cents') / 100).toFixed(2) + '）');
  if (cfgN('bet_max_cents') > 0 && amount > cfgN('bet_max_cents'))
    throw err('单笔竞猜上限 ¥' + (cfgN('bet_max_cents') / 100).toFixed(2));
  const a = countryById(conflict.a_id), bb = countryById(conflict.b_id);
  const pickPower = isDraw ? 0 : (pick.id === a.id ? powerOf(a) : powerOf(bb));
  const prob = isDraw ? 0.25 : clamp(pickPower / Math.max(1, powerOf(a) + powerOf(bb)), 0.15, 0.85);
  const oddsBp = clamp(Math.round(9200 / prob), 11000, 60000); // 含 8% 平台边际的公平赔率
  const charge = testMode() ? 0 : amount;
  if (charge > 0) payCheck(req.userId, charge, req);
  let result;
  withTxn(() => {
    if (charge > 0) debitOrThrow(req.userId, charge, 'econ_bet', String(conflict.id), '局势竞猜下注（虚拟）');
    const info = db.prepare(`INSERT INTO econ_bets(user_id,conflict_id,pick_country_id,amount_cents,odds_bp,status,test_mode,created_at)
      VALUES(?,?,?,?,?,'open',?,?)`).run(req.userId, conflict.id, isDraw ? 0 : pick.id, amount, oddsBp, testMode() ? 1 : 0, now());
    const bet = db.prepare('SELECT * FROM econ_bets WHERE id=?').get(Number(info.lastInsertRowid));
    bumpStats(req.userId, { bets: 1, bet_cents: testMode() ? 0 : amount, points: 2 });
    audit('user:' + req.userId, 'bet', 'conflict', conflict.id, { pick: isDraw ? 0 : pick.id, amount, odds_bp: oddsBp, test_mode: testMode() });
    result = { bet, odds: oddsBp / 10000, est_payout_cents: Math.round(amount * oddsBp / 10000),
      test_mode: testMode(), wallet_cents: wallet.walletOf(req.userId).balance_cents };
    finalizeEcon(req, result); /* fix1300 同事务 */
  });
  return result;
}));
router.post('/discuss', wrap(req => {
  requirePlay();
  const b = req.body || {};
  const content = String(b.content || '').trim().slice(0, cfgN('discuss_max_len'));
  if (!content) throw err('留言不能为空');
  const conflict = b.conflict_id ? conflictById(b.conflict_id) : null;
  if (b.conflict_id && !conflict) throw err('冲突不存在', 404);
  const country = b.country_id ? resolveCountry(b.country_id) : null;
  const last = db.prepare('SELECT created_at FROM econ_discuss WHERE user_id=? ORDER BY id DESC LIMIT 1').get(req.userId);
  if (last && now() - last.created_at < 3000) throw err('留言太频繁，请稍后再试', 429);
  const info = db.prepare('INSERT INTO econ_discuss(user_id,conflict_id,country_id,content,created_at) VALUES(?,?,?,?,?)')
    .run(req.userId, conflict ? conflict.id : 0, country ? country.id : 0, content, now());
  bumpStats(req.userId, { discuss: 1, points: 1 });
  return { item: db.prepare(`SELECT d.*,u.username FROM econ_discuss d LEFT JOIN users u ON u.id=d.user_id WHERE d.id=?`)
    .get(Number(info.lastInsertRowid)) };
}));
router.post('/ai-toggle', wrap(req => {
  const _b = req.body || {}; const _v = _b.on != null ? _b.on : (_b.enabled != null ? _b.enabled : _b.ai_enabled);
  const on = _v != null ? !!_v : !statsOf(req.userId).ai_on; /* fix1302 明确传值不toggle反转 */
  statsOf(req.userId);
  db.prepare('UPDATE econ_user_stats SET ai_on=?,updated_at=? WHERE user_id=?').run(on ? 1 : 0, now(), req.userId);
  audit('user:' + req.userId, 'ai_toggle', 'user', req.userId, { on });
  return { ai_enabled: on, ai_on: on, ai: { global_on: !!cfgN('ai_enabled'), level: cfgN('ai_level'), my_on: on } };
}));
router.post('/hedge-deposit', idemMiddleware('econ120:/hedge-deposit'), wrap(req => {
  if (!cfgN('enabled') || !cfgN('inflation_enabled')) throw err('通胀系统已关闭');
  const b = req.body || {};
  const idem = String(b.idem_key || b.idempotency_key || '').slice(0, 64);
  if (idem) {
    const hit = db.prepare('SELECT * FROM econ_hedge_deposits WHERE user_id=? AND idem_key=?').get(req.userId, idem);
    if (hit && hit.principal_cents !== Math.floor(Number(b.amount_cents))) throw err('幂等键已用于不同参数，请刷新后重试', 409);
    if (hit) { const r = { deposit: hedgeView(hit), idempotent: true, wallet_cents: wallet.walletOf(req.userId).balance_cents }; finalizeEcon(req, r); return r; }
  }
  const amount = require('../utils/validate').strictInt(b.amount_cents);
  if (amount === null || amount < cfgN('hedge_min_cents'))
    throw err('保值存款金额不合法（最低 ¥' + (cfgN('hedge_min_cents') / 100).toFixed(2) + '）');
  if (cfgN('hedge_max_cents') > 0 && amount > cfgN('hedge_max_cents'))
    throw err('保值存款上限 ¥' + (cfgN('hedge_max_cents') / 100).toFixed(2));
  payCheck(req.userId, amount, req);
  let dep, result;
  withTxn(() => {
    debitOrThrow(req.userId, amount, 'econ_hedge_deposit', '', '存入保值存款（虚拟）');
    const info = db.prepare(`INSERT INTO econ_hedge_deposits(user_id,principal_cents,coef_in,status,idem_key,created_at)
      VALUES(?,?,?,'active',?,?)`).run(req.userId, amount, inflationCoef(), idem, now());
    dep = db.prepare('SELECT * FROM econ_hedge_deposits WHERE id=?').get(Number(info.lastInsertRowid));
    audit('user:' + req.userId, 'hedge_deposit', 'hedge', dep.id, { amount, coef_in: dep.coef_in });
    result = { deposit: hedgeView(dep), wallet_cents: wallet.walletOf(req.userId).balance_cents };
    finalizeEcon(req, result); /* fix1299 同事务 */
  });
  return result;
}));
router.post('/hedge-redeem', idemMiddleware('econ120:/hedge-redeem'), wrap(req => {
  const b = req.body || {};
  /* fix1299 先验支付密码(allowExempt:false)再结算，与 deposit 支取统一 */
  const depId = require('../utils/validate').strictInt(b.deposit_id != null ? b.deposit_id : b.id);
  if (!depId || depId <= 0) throw err('保值存款不存在', 404);
  const pre = db.prepare('SELECT * FROM econ_hedge_deposits WHERE id=? AND user_id=?').get(depId, req.userId);
  if (!pre) throw err('保值存款不存在', 404);
  if (pre.status !== 'active') throw err('该存款已赎回');
  payCheck(req.userId, Math.max(1, pre.principal_cents || 1), req);
  let out;
  withTxn(() => {
    const dep = db.prepare('SELECT * FROM econ_hedge_deposits WHERE id=? AND user_id=?')
      .get(Number(b.deposit_id || b.id), req.userId);
    if (!dep) throw err('保值存款不存在', 404);
    if (dep.status !== 'active') throw err('该存款已赎回');
    const coef = inflationCoef();
    let comp = cfgN('link_hedge') ? Math.round(dep.principal_cents * Math.max(0, coef / dep.coef_in - 1)) : 0;
    comp += Math.round(dep.principal_cents * cfgN('hedge_bonus_bp') / 10000);
    const payout = dep.principal_cents + comp;
    const claim = db.prepare(`UPDATE econ_hedge_deposits SET status='redeemed',payout_cents=?,
      compensation_cents=?,redeemed_at=? WHERE id=? AND status='active'`).run(payout, comp, now(), dep.id);
    if (!claim.changes) throw err('该存款已赎回');
    wallet.credit(req.userId, payout, 'econ_hedge_redeem', 0, String(dep.id),
      '保值存款赎回（本金+通胀补偿，虚拟）');
    out = { deposit: hedgeView(db.prepare('SELECT * FROM econ_hedge_deposits WHERE id=?').get(dep.id)),
      principal_cents: dep.principal_cents, compensation_cents: comp, payout_cents: payout,
      coef_in: dep.coef_in, coef_now: coef };
    audit('user:' + req.userId, 'hedge_redeem', 'hedge', dep.id, { payout, comp });
    out.wallet_cents = wallet.walletOf(req.userId).balance_cents;
    finalizeEcon(req, out); /* fix1299 赎回入账+幂等结果同事务 */
  });
  return out;
}));

/* ================= 后台接口 =================
   权限：adminAuth 后分层——只读/普通配置需 wallet 或 stock 权限（站长恒放行）；
   高危操作（手动通胀/债务联动开关/宣战停战判胜/改国家外交/事件/核/联合国强制/
   快照恢复/熔断/AI 总开关）仅站长 owner/super_admin（isOwner）。 */
const admin = express.Router(); admin.use(adminAuth);
const canRead = req => isOwner(req.admin) || hasPerm(req.admin, 'wallet') || hasPerm(req.admin, 'stock');
admin.use((req, res, next) => canRead(req) ? next()
  : res.status(403).json({ code: 403, msg: '无经济与局势管理权限（需 wallet 或 stock 权限，站长恒放行）' }));
function ownerGate(req) {
  if (!isOwner(req.admin)) throw err('高危操作仅站长（owner/super_admin）可执行', 403);
}
const sanitizeBody = b => { const o = { ...(b || {}) }; delete o.pay_password; delete o.payPassword; return o; };
const summarize = o => { try { return JSON.parse(JSON.stringify(o || {}).slice(0, 800)); } catch { return {}; } };
const awrap = (action, fn) => async (req, res) => {
  try {
    const out = await fn(req);
    if (req.method !== 'GET') {
      audit('admin:' + req.admin.id, action, 'econ120', (out && out.id) || 0,
        { body: sanitizeBody(req.body), result: summarize(out) });
      writeLog(req.admin.id, 'econ120_' + action, 'econ120', 0,
        { detail: JSON.stringify(sanitizeBody(req.body)).slice(0, 300) }, req.ip);
    }
    ok(res, out);
  } catch (e) { fail(res, e); }
};
const adminState = () => ({
  config: publicCfg(), coef: inflationCoef(), shock: shockView(),
  countries: db.prepare('SELECT * FROM econ_countries ORDER BY id').all().map(countryView),
  conflicts: db.prepare('SELECT * FROM econ_conflicts ORDER BY id DESC LIMIT 50').all().map(cf => conflictView(cf)),
  un: db.prepare('SELECT * FROM econ_un_proposals ORDER BY id DESC LIMIT 30').all().map(x => proposalView(x, req.userId)),
  inflation_history: db.prepare('SELECT * FROM econ_inflation_history ORDER BY id DESC LIMIT 30').all()
    .map(r => ({ ...r, detail: J(r.detail, {}) })),
  snapshots: db.prepare('SELECT id,name,created_by,created_at FROM econ_snapshots ORDER BY id DESC LIMIT 30').all(),
  stats: {
    hedge_active_cents: sumSafe("SELECT COALESCE(SUM(principal_cents),0) s FROM econ_hedge_deposits WHERE status='active'"),
    bets_open: db.prepare("SELECT COUNT(*) c FROM econ_bets WHERE status='open'").get().c,
    bets_open_cents: sumSafe("SELECT COALESCE(SUM(amount_cents),0) s FROM econ_bets WHERE status='open'"),
    aid_total_cents: sumSafe('SELECT COALESCE(SUM(amount_cents),0) s FROM econ_aid'),
    users_played: db.prepare('SELECT COUNT(*) c FROM econ_user_stats').get().c,
  },
  news: db.prepare('SELECT * FROM econ_news ORDER BY id DESC LIMIT 20').all(),
});
admin.get('/state', awrap('state', () => adminState()));
admin.get('/logs', awrap('logs', req => {
  const type = String(req.query.type || 'audit');
  const limit = limitQ(req), page = pageQ(req), off = (page - 1) * limit;
  if (type === 'war') {
    const cid = Number(req.query.conflict_id || 0);
    const where = cid ? 'WHERE conflict_id=?' : '', args = cid ? [cid] : [];
    return { type, total: db.prepare('SELECT COUNT(*) c FROM econ_war_logs ' + where).get(...args).c,
      items: db.prepare('SELECT * FROM econ_war_logs ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?')
        .all(...args, limit, off).map(r => ({ ...r, detail: J(r.detail, {}) })), immutable: true };
  }
  if (type === 'news') return { type, total: db.prepare('SELECT COUNT(*) c FROM econ_news').get().c,
    items: db.prepare('SELECT * FROM econ_news ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, off) };
  if (type === 'inflation') return { type, total: db.prepare('SELECT COUNT(*) c FROM econ_inflation_history').get().c,
    items: db.prepare('SELECT * FROM econ_inflation_history ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(limit, off).map(r => ({ ...r, detail: J(r.detail, {}) })), immutable: true };
  return { type: 'audit', total: db.prepare('SELECT COUNT(*) c FROM econ_audit').get().c,
    items: db.prepare('SELECT * FROM econ_audit ORDER BY id DESC LIMIT ? OFFSET ?')
      .all(limit, off).map(r => ({ ...r, detail: J(r.detail, {}) })), immutable: true,
    note: '审计不可修改、不可删除（数据库触发器拦截）' };
}));
admin.post('/inflation/config', awrap('inflation_config', req => {
  const b = req.body || {};
  /* 债务联动开关属高危（直接改用户贷款本金），仅站长 */
  if (b.link_debt != null && !!b.link_debt !== !!cfgN('link_debt')) ownerGate(req);
  const applied = applyCfg(b, ['enabled', 'inflation_enabled', 'inflation_mode', 'inflation_period_sec',
    'inflation_min_bp', 'inflation_max_bp', 'inflation_buffer_bp', 'inflation_manual_bp',
    'inflation_melt_enabled', 'inflation_melt_threshold_bp', 'inflation_announce_threshold_bp',
    'w_circulation', 'w_shop', 'w_lending', 'w_tax_recycle', 'w_deposit_release',
    'link_shop', 'link_hedge', 'link_debt', 'hedge_min_cents', 'hedge_max_cents', 'hedge_bonus_bp']);
  if (cfgN('inflation_min_bp') > cfgN('inflation_max_bp')) throw err('通胀下限不能大于上限');
  return { applied, config: publicCfg() };
}));
admin.post('/inflation/manual', awrap('inflation_manual', req => {
  ownerGate(req);
  const b = req.body || {};
  if (b.rate_bp != null) setCfg('inflation_manual_bp', clampInt(b.rate_bp, -5000, 10000, 0));
  setCfg('inflation_mode', 'manual');
  if (b.settle === false) return { config: publicCfg(), settled: false };
  const r = settleInflation('admin:' + req.admin.id,
    { mode: 'manual', rate_bp: cfgN('inflation_manual_bp'), bypass_melt: !!b.bypass_melt, force: !!b.force });
  return { ...r, config: publicCfg() };
}));
admin.post('/inflation/settle', awrap('inflation_settle', req => {
  ownerGate(req);
  const b = req.body || {};
  const r = settleInflation('admin:' + req.admin.id,
    { mode: b.mode || undefined, rate_bp: b.rate_bp, bypass_melt: !!b.bypass_melt, force: !!b.force });
  return { ...r, config: publicCfg() };
}));
admin.post('/war/config', awrap('war_config', req => {
  const b = req.body || {};
  if ((b.war_test_mode != null && !!b.war_test_mode !== !!cfgN('war_test_mode'))
    || (b.nuclear_enabled != null && !!b.nuclear_enabled !== !!cfgN('nuclear_enabled'))) ownerGate(req);
  const applied = applyCfg(b, ['war_enabled', 'war_auto_step_sec', 'war_test_mode', 'war_link_inflation',
    'war_link_market', 'war_max_rounds', 'war_event_chance_bp', 'war_un_chance_bp',
    'nuclear_enabled', 'nuclear_min_round', 'nuclear_stability_max']);
  updateShock();
  return { applied, config: publicCfg(), shock: shockView() };
}));
admin.post('/war/start', awrap('war_start', req => {
  ownerGate(req);
  return { conflict: startConflict(req.body || {}, 'admin:' + req.admin.id), shock: shockView() };
}));
admin.post('/war/step', awrap('war_step', req => {
  ownerGate(req);
  const b = req.body || {};
  if (b.conflict_id || b.id) {
    const cf = conflictById(b.conflict_id || b.id);
    if (!cf) throw err('冲突不存在', 404);
    return stepConflict(cf, 'admin:' + req.admin.id);
  }
  const actives = db.prepare("SELECT * FROM econ_conflicts WHERE status='active' ORDER BY id").all();
  const results = actives.map(cf => {
    try { const r = stepConflict(cf, 'admin:' + req.admin.id); return { conflict_id: cf.id, round: r.round, ended: !!r.ended }; }
    catch (e) { return { conflict_id: cf.id, error: e.message }; }
  });
  return { stepped: results.length, results, shock: shockView() };
}));
admin.post('/war/force-peace', awrap('war_force_peace', req => {
  ownerGate(req);
  const b = req.body || {};
  const cf = conflictById(b.conflict_id || b.id);
  if (!cf) throw err('冲突不存在', 404);
  if (cf.status === 'ended') throw err('冲突已结束');
  let winnerId = 0;
  if (b.winner_id || b.winner) {
    const w = resolveCountry(b.winner_id || b.winner);
    if (!w || ![cf.a_id, cf.b_id].includes(w.id)) throw err('胜方须为冲突双方之一');
    winnerId = w.id;
  }
  if (b.ceasefire_only && !winnerId) {
    db.prepare("UPDATE econ_conflicts SET status='ceasefire',updated_at=? WHERE id=?").run(now(), cf.id);
    warLog(cf.id, cf.round, 'ceasefire', '站长强制停火（未判胜负，竞猜暂不结算）', {});
    news('war', '强制停火', '站长下令停火，冲突 #' + cf.id + ' 进入停火状态（纯娱乐模拟）。', cf.id, 0);
    audit('admin:' + req.admin.id, 'war_ceasefire', 'conflict', cf.id, {});
    updateShock();
    return { conflict: conflictView(conflictById(cf.id), true), ceasefire: true };
  }
  const r = endConflict(cf, winnerId, b.reason || '站长强制停战判胜', 'admin:' + req.admin.id);
  return { conflict: r.conflict, bets: r.bets, shock: shockView() };
}));
admin.post('/war/country', awrap('war_country', req => {
  ownerGate(req);
  const b = req.body || {};
  const c0 = resolveCountry(b.country_id || b.id || b.code);
  if (!c0) throw err('国家不存在', 404);
  const c = { ...c0 };
  const numFields = { population: [0, 1e12], treasury_cents: [-1e15, 1e15], stability: [0, 100],
    morale: [0, 100], favor: [0, 100], ind_military: [0, 100], ind_economy: [0, 100], ind_tech: [0, 100],
    res_oil: [0, 1e9], res_food: [0, 1e9], res_metal: [0, 1e9], res_rare: [0, 1e9],
    army: [0, 1e10], navy: [0, 1e7], airforce: [0, 1e7], missiles: [0, 1e7], nukes: [0, 1e6],
    unrest: [0, 100], famine: [0, 100], refugees: [0, 1e12] };
  for (const [k, r] of Object.entries(numFields))
    if (b[k] != null) c[k] = clampInt(b[k], r[0], r[1], c[k]);
  if (b.name) c.name = String(b.name).slice(0, 40);
  if (b.template) {
    if (!TEMPLATE_CN[b.template]) throw err('template 须为 hawk/dove/trade/hegemon/isolationist');
    c.template = b.template;
  }
  if (b.is_unsc != null) c.is_unsc = b.is_unsc ? 1 : 0;
  if (b.sanctioned != null) c.sanctioned = b.sanctioned ? 1 : 0;
  const saved = saveCountry(c);
  if (b.name) db.prepare('UPDATE econ_countries SET name=? WHERE id=?').run(c.name, c.id);
  audit('admin:' + req.admin.id, 'war_country', 'country', c.id, { fields: Object.keys(b) });
  return { country: countryView(countryById(c.id)) };
}));
admin.post('/war/diplomacy', awrap('war_diplomacy', req => {
  ownerGate(req);
  const b = req.body || {};
  const a = resolveCountry(b.a_id || b.a || b.country_id);
  const bb = resolveCountry(b.b_id || b.b || b.target_id);
  if (!a || !bb || a.id === bb.id) throw err('双方国家不合法', 404);
  const score = clampInt(b.score, -100, 100, 0);
  const status = ['ally', 'neutral', 'hostile', 'war', 'trade'].includes(b.status) ? b.status
    : score >= 40 ? 'ally' : score <= -40 ? 'hostile' : 'neutral';
  for (const [x, y] of [[a, bb], [bb, a]]) {
    const dip = J(x.diplomacy, {});
    dip[y.code] = { score, status };
    saveCountry({ ...x, diplomacy: dip });
  }
  audit('admin:' + req.admin.id, 'war_diplomacy', 'country', a.id, { b_id: bb.id, score, status });
  news('diplomacy', '外交变动', a.name + ' 与 ' + bb.name + ' 关系调整为 ' + status + '（好感 ' + score + '，纯娱乐模拟）。', 0, a.id);
  return { a: countryView(countryById(a.id)), b: countryView(countryById(bb.id)), score, status };
}));
admin.post('/war/event', awrap('war_event', req => {
  ownerGate(req);
  const b = req.body || {};
  const country = resolveCountry(b.country_id || b.country || b.id);
  if (!country) throw err('国家不存在', 404);
  const conflict = b.conflict_id ? conflictById(b.conflict_id) : null;
  const kind = b.kind && b.kind !== 'random' ? b.kind
    : EVENT_KINDS[Math.floor(mulberry32(now() % 2147483647)() * EVENT_KINDS.length)];
  const r = applyEvent(kind, country, conflict, b.seed != null ? mulberry32(b.seed) : null, 'admin:' + req.admin.id);
  return { ...r, shock: shockView() };
}));
admin.post('/war/nuclear', awrap('war_nuclear', req => {
  ownerGate(req);
  return nuclearStrike(req.body || {}, 'admin:' + req.admin.id);
}));
admin.post('/war/un-force', awrap('war_un_force', req => {
  ownerGate(req);
  const b = req.body || {};
  const action = b.action || (b.proposal_id ? 'decide' : 'create');
  if (action === 'create') return { proposal: createUnProposal(b, 'admin:' + req.admin.id) };
  const p = db.prepare('SELECT * FROM econ_un_proposals WHERE id=?').get(Number(b.proposal_id || b.id));
  if (!p) throw err('提案不存在', 404);
  const force = ['pass', 'veto', 'reject'].includes(b.force) ? b.force
    : ['pass', 'veto', 'reject'].includes(action) ? action : null;
  return decideUnProposal(p, force, 'admin:' + req.admin.id);
}));
admin.post('/war/snapshot', awrap('war_snapshot', req => {
  ownerGate(req);
  return snapshotWar((req.body || {}).name, req.admin.id);
}));
admin.post('/war/restore', awrap('war_restore', req => {
  ownerGate(req);
  const b = req.body || {};
  return restoreWar(b.snapshot_id || b.id, req.admin.id);
}));
admin.post('/war/melt', awrap('war_melt', req => {
  ownerGate(req);
  const b = req.body || {};
  const scope = ['war', 'inflation', 'all'].includes(b.scope) ? b.scope : 'all';
  const on = b.on != null ? !!b.on : true;
  if (scope === 'war' || scope === 'all') setCfg('war_melted', on ? 1 : 0);
  if (scope === 'inflation' || scope === 'all') setCfg('inflation_melted', on ? 1 : 0);
  if (b.reset_nuclear_winter) { setCfg('nuclear_winter_stage', 0); setCfg('nuclear_winter_at', 0); }
  audit('admin:' + req.admin.id, 'melt', 'econ120', 0, { scope, on });
  news('system', on ? '系统熔断' : '熔断解除',
    (scope === 'all' ? '战争与通胀' : scope === 'war' ? '战争推演' : '通胀结算') +
    (on ? '已熔断冻结' : '熔断已解除') + '（纯娱乐模拟）。');
  updateShock();
  return { scope, on, config: publicCfg(), shock: shockView() };
}));
admin.post('/war/ai-config', awrap('war_ai_config', req => {
  const b = req.body || {};
  if (b.ai_enabled != null && !!b.ai_enabled !== !!cfgN('ai_enabled')) ownerGate(req);
  const applied = applyCfg(b, ['ai_enabled', 'ai_level', 'ai_allow_inflation', 'ai_allow_war', 'ai_daily_limit']);
  return { applied, config: publicCfg() };
}));
admin.post('/war/userplay-config', awrap('war_userplay_config', req => {
  const applied = applyCfg(req.body || {}, ['play_enabled', 'vote_reward_cents', 'intel_price_cents',
    'aid_min_cents', 'aid_supply_price_cents', 'bet_min_cents', 'bet_max_cents',
    'volunteer_svip_only', 'volunteer_reward_cents', 'discuss_max_len']);
  return { applied, config: publicCfg() };
}));

/* ================= 巡检 ================= */
function patrol(actor) {
  const out = { inflation: null, war_steps: 0, un_decided: 0, nuclear_winter_stage: cfgN('nuclear_winter_stage') };
  try {
    if (cfgN('enabled') && cfgN('inflation_enabled') && cfgS('inflation_mode') === 'auto'
      && !cfgN('inflation_melted')
      && now() - cfgN('last_settle_at') >= cfgN('inflation_period_sec') * 1000) {
      out.inflation = settleInflation(actor || 'patrol', { mode: 'auto' });
    }
  } catch (e) { out.inflation_error = e.message; }
  try {
    const interval = cfgN('war_auto_step_sec');
    if (cfgN('enabled') && cfgN('war_enabled') && !cfgN('war_melted') && interval > 0
      && now() - cfgN('last_war_step_at') >= interval * 1000) {
      setCfg('last_war_step_at', now());
      for (const cf of db.prepare("SELECT * FROM econ_conflicts WHERE status='active' ORDER BY id").all()) {
        try { stepConflict(cf, actor || 'patrol'); out.war_steps++; } catch {}
      }
    }
  } catch (e) { out.war_error = e.message; }
  try {
    for (const p of db.prepare("SELECT * FROM econ_un_proposals WHERE status='open' AND closes_at>0 AND closes_at<=?")
      .all(now())) {
      try { decideUnProposal(p, null, actor || 'patrol'); out.un_decided++; } catch {}
    }
  } catch {}
  try {
    /* 核冬天三阶段自然衰减：每阶段持续 7 天后降一阶 */
    const stage = cfgN('nuclear_winter_stage'), at = cfgN('nuclear_winter_at');
    if (stage > 0 && at > 0 && now() - at >= 7 * DAY) {
      setCfg('nuclear_winter_stage', stage - 1);
      setCfg('nuclear_winter_at', stage - 1 > 0 ? now() : 0);
      out.nuclear_winter_stage = stage - 1;
      news('nuclear', '核冬天缓解', '核冬天降至第 ' + (stage - 1) + ' 阶段（纯娱乐模拟）。');
    }
  } catch {}
  try { out.shock = updateShock(); } catch {}
  return out;
}

module.exports = { userRouter: router, adminRouter: admin, patrol, inflationCoef,
  _test: { settleInflation, inflationComponents, adjustDebt, shopPrices, taxReport, startConflict,
    stepConflict, endConflict, applyEvent, nuclearStrike, createUnProposal, decideUnProposal,
    snapshotWar, restoreWar, updateShock, publicCfg, cfgN, cfgS, setCfg, mulberry32,
    countryView, conflictView, achievementsOf, aiInsight } };
