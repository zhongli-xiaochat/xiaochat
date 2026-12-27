/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (v1.4.0) 后台运营增强二期 ops2：交易流水对账 / 流失预警 / 管理员登录风控 /
工单客服 / 审核工单 / 自动审核规则集 / 推送中心。
挂载：adminRouter → /admin/api/ops2（须在 admin 主路由前，自带 adminAuth+权限位）；
userRouter → /api（/api/tickets*、/api/push/read、/api/mod/media-flag，须在 extras 全局 auth 前）。
只加新表，不改旧表语义。金额对外一律「元」（amount/balanceAfter/ledgerSum 等），
同时附 *Cents 原始分值字段供前端精确展示。站内通知沿用既有通道：
官方私信 messages(from_id=0) + wallet_alerts + socket broadcast；App 推送走 utils/push 的 Web Push。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { auth} = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog} = require('../utils/admin-log');

const now = () => Date.now();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data,...(data && typeof data === 'object' &&!Array.isArray(data)? data: {})});
const err = (res, status, msg) => res.status(status).json({ code: status, msg});
const yuan = cents => Math.round(Number(cents || 0)) / 100;
function pageOf(req, defSize = 20) {
const p = parseInt(req.query.page || '1', 10);
const s = parseInt(req.query.pageSize || req.query.size || String(defSize), 10);
return { page: Number.isFinite(p)? Math.max(1, p): 1, size: Number.isFinite(s)? Math.min(200, Math.max(1, s)): defSize};
}
function getSetting(key, def) {
try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r? r.value: def;} catch { return def;}
}
function setSetting(key, value) {
db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
const tableExists = name =>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
const colExists = (table, col) => tableExists(table) && db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);

/* ================= 建表（只加不改） ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS admin_login_events (
id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, account TEXT DEFAULT '',
ip TEXT DEFAULT '', ua TEXT DEFAULT '', device_fp TEXT DEFAULT '',
result TEXT NOT NULL DEFAULT 'success', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_admin_login_ev_admin ON admin_login_events(admin_id, id);
CREATE INDEX IF NOT EXISTS idx_admin_login_ev_ip ON admin_login_events(ip, result, created_at);
CREATE TABLE IF NOT EXISTS admin_sessions (
id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL, ip TEXT DEFAULT '', ua TEXT DEFAULT '',
token_hash TEXT DEFAULT '', created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL DEFAULT 0,
revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id, revoked, id);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_hash ON admin_sessions(token_hash);
CREATE TABLE IF NOT EXISTS tickets (
id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, category TEXT DEFAULT 'other',
title TEXT DEFAULT '', content TEXT DEFAULT '',
status TEXT NOT NULL DEFAULT 'pending', assignee_admin_id INTEGER DEFAULT 0,
feedback_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, id);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_feedback ON tickets(feedback_id) WHERE feedback_id > 0;
CREATE TABLE IF NOT EXISTS ticket_messages (
id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL,
sender_type TEXT NOT NULL DEFAULT 'user', sender_id INTEGER DEFAULT 0,
content TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON ticket_messages(ticket_id, id);
CREATE TABLE IF NOT EXISTS review_tickets (
id INTEGER PRIMARY KEY AUTOINCREMENT, source_type TEXT NOT NULL, source_id INTEGER NOT NULL,
summary TEXT DEFAULT '', reporter_id INTEGER DEFAULT 0,
status TEXT NOT NULL DEFAULT 'pending', assignee INTEGER DEFAULT 0,
handled_by INTEGER DEFAULT 0, handled_at INTEGER DEFAULT 0, note TEXT DEFAULT '',
created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
UNIQUE(source_type, source_id));
CREATE INDEX IF NOT EXISTS idx_review_tickets_status ON review_tickets(status, id);
CREATE TABLE IF NOT EXISTS mod_rules (
id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '',
type TEXT NOT NULL DEFAULT 'keyword', pattern TEXT DEFAULT '',
action TEXT NOT NULL DEFAULT 'review', enabled INTEGER NOT NULL DEFAULT 0,
created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mod_hits (
id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL, user_id INTEGER DEFAULT 0,
content_type TEXT DEFAULT '', content_ref INTEGER DEFAULT 0, snippet TEXT DEFAULT '',
action_taken TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_mod_hits_at ON mod_hits(created_at, id);
CREATE TABLE IF NOT EXISTS mod_hidden_content (
id INTEGER PRIMARY KEY AUTOINCREMENT, content_type TEXT NOT NULL, content_ref INTEGER NOT NULL,
rule_id INTEGER DEFAULT 0, orig_visibility TEXT DEFAULT '', created_at INTEGER NOT NULL,
UNIQUE(content_type, content_ref));
CREATE TABLE IF NOT EXISTS push_records (
id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT DEFAULT '', content TEXT DEFAULT '',
target_type TEXT DEFAULT 'all', target_desc TEXT DEFAULT '',
sent_count INTEGER NOT NULL DEFAULT 0, read_count INTEGER NOT NULL DEFAULT 0,
channel TEXT DEFAULT 'notice', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS push_targets (
record_id INTEGER NOT NULL, user_id INTEGER NOT NULL, read_at INTEGER DEFAULT 0,
PRIMARY KEY (record_id, user_id));
CREATE INDEX IF NOT EXISTS idx_push_targets_user ON push_targets(user_id, record_id);
CREATE TABLE IF NOT EXISTS user_tags (
id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tag TEXT NOT NULL,
source TEXT NOT NULL DEFAULT 'auto', score INTEGER DEFAULT 0,
created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(user_id, tag, source));
`);
/* 预置 3 条保守规则（默认关，启用前零影响；总开关 mod_rules_enabled 默认开） */
try {
if (!db.prepare('SELECT id FROM mod_rules LIMIT 1').get()) {
const ins = db.prepare('INSERT INTO mod_rules(name, type, pattern, action, enabled, created_at, updated_at) VALUES (?,?,?,?,0,?,?)');
ins.run('外链短域名黑名单（默认关）', 'link', 'bit.ly,t.cn,suo.im,dwz.cn,url.cn', 'review', now(), now());
ins.run('导流话术组合（默认关）', 'keyword', '加微信,返现', 'review', now(), now());
ins.run('短时重复刷屏（默认关）', 'spam', '5/60', 'review', now(), now());
}
} catch {}

/* ================= 权限：读 dashboard，写 siteset 或对应权限位，owner 全权 ================= */
function needPerm(...perms) {
return (req, res, next) => {
if (req.admin && (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p)))) return next();
return err(res, 403, permDeniedMsg(perms[0]));
};
}
/* 读按域收紧（旧版任一权限位可读全部：账本/会话/设备/资产全裸奔）；写去掉 siteset 兜底，
   只认对应域权限。站长由 needPerm 内 isOwner 恒放行，不受收紧影响。 */
const readOf = perm => needPerm(perm);
const needRead = needPerm('security', 'system');
const needWrite = (...specific) => needPerm(...specific);
/* (v1.4.0 集成) 前端入参别名兼容：管理员可传 ID 或账号 */
function resolveAdminId(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (/^\d+$/.test(String(v).trim())) return Number(v);
  try { const u = db.prepare("SELECT id FROM users WHERE account=? AND role IN ('admin','owner')").get(String(v).trim()); return u ? u.id : 0; } catch { return 0; }
}
const audit = (req, action, targetType, targetId, detail) => {
try { writeLog(req.admin && req.admin.id, action, targetType, targetId || 0, detail || {}, req.ip || '');} catch {}
};

/* ================= 站内通知（既有通道） ================= */
function notifyUser(uid, title, content) {
const text = title ? ('[' + title + '] ' + content) : String(content || '');
try { db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,'text',?,?)").run(uid, text.slice(0, 1000), now());} catch {}
try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text.slice(0, 500), now());} catch {}
try {
const io = require('../utils/io').getIo();
if (io) io.to('room:user:' + uid).emit('broadcast', { text: '系统通知：' + text.slice(0, 200), at: now()});
} catch {}
}
function webPushUsers(uids, title, content) {
/* 有 Web Push 订阅才算有 App 推送通道；异步发送不阻塞接口 */
let subs = 0;
try {
if (uids.length) {
const ph = uids.map(() => '?').join(',');
subs = db.prepare(`SELECT COUNT(DISTINCT user_id) c FROM push_subs WHERE user_id IN (${ph})`).get(...uids).c;
}
} catch {}
if (subs > 0) {
try {
const push = require('../utils/push');
for (const uid of uids) push.sendToUser(uid, { title: title || '小聊通知', body: String(content || '').slice(0, 120), url: '/'}).catch(() => {});
} catch {}
}
return subs;
}

const adminRouter = express.Router();
adminRouter.use(adminAuth);
const userRouter = express.Router();

/* ================= 1. 交易流水对账中心 =================
账本 = wallet_txns（amount_cents 带符号，无 balance_after 列）；
balanceAfter 用累计和现算；对账 = SUM(amount_cents) vs wallets.balance_cents。 */
const TYPE_LABELS = {
recharge: '充值', admin_grant: '管理员发放', welcome_grant: '新人礼包', welcome: '新人礼包',
transfer_in: '转账入', transfer_out: '转账出', transfer_refund: '转账退款',
qr_receive: '扫码收款', qr_pay: '扫码付款', qr_refund_in: '扫码退款入', qr_refund_out: '扫码退款出',
loan_in: '贷款放款', loan_repay: '贷款还款', tax_transfer: '缴税', tax_refund: '退税',
lottery_buy: '彩票购买', lottery_win: '彩票中奖',
stock_in: '股票入金', stock_out: '股票出金', stock_debt: '股票负债',
redpacket_in: '红包入', redpacket_out: '红包出', redpacket_refund: '红包退款',
comment_packet: '评论红包', comment_lottery: '评论抽奖',
shop_buy: '商城消费', vip_buy: '会员购买', vip_renew: '会员续费', vip_gift: '会员赠送', svip_gift: 'SVIP赠送',
deposit_in: '存款存入', deposit_out: '存款取出', deposit_mature: '存款到期',
withdraw: '提现', earn_task: '任务奖励', retention_reward: '留存奖励',
};
function typeLabel(type) {
if (TYPE_LABELS[type]) return TYPE_LABELS[type];
if (/^tax/.test(type)) return '缴税';
if (/^lottery/.test(type)) return '彩票';
if (/^stock/.test(type)) return '股票';
if (/^redpacket/.test(type)) return '红包';
if (/^loan/.test(type)) return '贷款';
if (/^transfer/.test(type)) return '转账';
return '其他';
}
/* 分类键 → SQL 条件（type 参数可传分类键 / 原始 type / 中文名） */
const LEDGER_CATS = {
recharge: "t.type='recharge'",
spend: "t.amount_cents<0 AND t.type NOT IN ('transfer_out','qr_pay','loan_repay') AND t.type NOT LIKE 'tax%' AND t.type NOT LIKE 'lottery%' AND t.type NOT LIKE 'stock%' AND t.type NOT LIKE 'redpacket%'",
consume: null, // alias spend
transfer_in: "t.type IN ('transfer_in','qr_receive')",
transfer_out: "t.type IN ('transfer_out','qr_pay')",
loan_disburse: "t.type='loan_in'",
loan_in: "t.type='loan_in'",
loan_repay: "t.type='loan_repay'",
tax: "t.type LIKE 'tax%'",
lottery: "t.type LIKE 'lottery%'",
stock: "t.type LIKE 'stock%'",
redpacket: "(t.type LIKE 'redpacket%' OR t.type LIKE 'comment_packet%')",
other: "t.type NOT IN ('recharge','transfer_in','transfer_out','qr_receive','qr_pay','loan_in','loan_repay') AND t.type NOT LIKE 'tax%' AND t.type NOT LIKE 'lottery%' AND t.type NOT LIKE 'stock%' AND t.type NOT LIKE 'redpacket%' AND NOT (t.amount_cents<0)",
};
LEDGER_CATS.consume = LEDGER_CATS.spend;
const CN_TO_CAT = { '充值': 'recharge', '消费': 'spend', '转账入': 'transfer_in', '转账出': 'transfer_out', '贷款放款': 'loan_disburse', '还款': 'loan_repay', '缴税': 'tax', '彩票': 'lottery', '股票': 'stock', '红包': 'redpacket', '其他': 'other'};
function parseTs(v) {
if (v === undefined || v === null || v === '') return null;
const n = Number(v);
if (Number.isFinite(n) && n > 0) return n < 1e12? n * 1000: n; // 秒级时间戳自动放大
const d = Date.parse(String(v));
return Number.isFinite(d)? d: null;
}

adminRouter.get('/ledger', readOf('wallet'), (req, res) => {
const { page, size} = pageOf(req);
const cond = ['1=1'], args = [];
const userQ = String(req.query.user_id || req.query.user || req.query.keyword || '').trim(); // 别名 user_id/keyword
if (userQ) {
if (/^\d+$/.test(userQ)) { cond.push('t.user_id=?'); args.push(Number(userQ));}
else { cond.push('(u.account LIKE? OR u.username LIKE?)'); args.push('%' + userQ + '%', '%' + userQ + '%');}
}
const typeQ = String(req.query.type || '').trim();
if (typeQ) {
const cat = LEDGER_CATS[typeQ]? typeQ: CN_TO_CAT[typeQ];
if (cat) cond.push('(' + LEDGER_CATS[cat] + ')');
else { cond.push('t.type=?'); args.push(typeQ);}
}
const from = parseTs(req.query.from !== undefined ? req.query.from : req.query.start);
let to = parseTs(req.query.to !== undefined ? req.query.to : req.query.end); // 别名 start/end
const toRaw = String(req.query.to !== undefined ? req.query.to : (req.query.end || ''));
if (to && /^\d{4}-\d{2}-\d{2}$/.test(toRaw)) to += 86399999; // 日期型结束日含当天
if (from) { cond.push('t.created_at>=?'); args.push(from);}
if (to) { cond.push('t.created_at<=?'); args.push(to);}
const where = cond.join(' AND ');
const total = db.prepare(`SELECT COUNT(*) c FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id WHERE ${where}`).get(...args).c;
const rows = db.prepare(`
SELECT t.id, t.user_id, u.username, u.account, t.type, t.amount_cents, t.peer_id, t.note, t.created_at,
(SELECT COALESCE(SUM(amount_cents),0) FROM wallet_txns WHERE user_id=t.user_id AND id<=t.id) AS balance_after_cents
FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id
WHERE ${where} ORDER BY t.id DESC LIMIT? OFFSET?`).all(...args, size, (page - 1) * size);
const agg = db.prepare(`SELECT COALESCE(SUM(CASE WHEN t.amount_cents>0 THEN t.amount_cents ELSE 0 END),0) AS in_cents,
COALESCE(SUM(CASE WHEN t.amount_cents<0 THEN -t.amount_cents ELSE 0 END),0) AS out_cents
FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id WHERE ${where}`).get(...args);
ok(res, {
items: rows.map(r => ({
id: r.id, userId: r.user_id, user_id: r.user_id, username: r.username || '', account: r.account || '',
type: r.type, typeLabel: typeLabel(r.type), type_label: typeLabel(r.type),
amount: yuan(r.amount_cents), amountCents: r.amount_cents, amount_cents: r.amount_cents,
balanceAfter: yuan(r.balance_after_cents), balanceAfterCents: r.balance_after_cents, balance_after_cents: r.balance_after_cents,
peerId: r.peer_id || 0, peer_id: r.peer_id || 0, remark: r.note || '', note: r.note || '', createdAt: r.created_at, created_at: r.created_at,
})),
types: [['recharge','充值'],['spend','消费'],['transfer_in','转账入'],['transfer_out','转账出'],['loan_disburse','贷款放款'],['loan_repay','贷款还款'],['tax','缴税'],['lottery','彩票'],['stock','股票'],['redpacket','红包'],['other','其他']],
summary: { total, in_cents: agg.in_cents, out_cents: agg.out_cents },
total, page, pageSize: size, size,
});
});

adminRouter.get('/reconcile', readOf('wallet'), (req, res) => {
const rows = db.prepare(`
SELECT u.id AS user_id, u.username, u.account,
CAST(COALESCE(w.balance_cents,0) AS TEXT) AS balance_cents_text,
CAST(COALESCE((SELECT SUM(amount_cents) FROM wallet_txns WHERE user_id=u.id),0) AS TEXT) AS ledger_cents_text,
(SELECT COUNT(*) FROM wallet_txns WHERE user_id=u.id) AS txn_count,
CASE WHEN w.user_id IS NULL THEN 0 ELSE 1 END AS has_wallet
FROM users u LEFT JOIN wallets w ON w.user_id=u.id
WHERE w.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM wallet_txns WHERE user_id=u.id)`).all();
const diffs = [];
let okUsers = 0;
for (const r of rows) {
r.balance_cents_text=bigText1295(r.balance_cents_text);r.ledger_cents_text=bigText1295(r.ledger_cents_text);r.balance_cents=clampSafe1295(r.balance_cents_text);r.ledger_cents=clampSafe1295(r.ledger_cents_text);const diffB=parseBig1295(r.balance_cents_text)-parseBig1295(r.ledger_cents_text);const diffCents=clampSafe1295(diffB); /* v1.23.41 BigInt安全对账不500 */
if (diffB === 0n) okUsers++;
else diffs.push({
userId: r.user_id, user_id: r.user_id, username: r.username || '', account: r.account || '',
ledgerSum: yuan(r.ledger_cents), ledgerSumCents: r.ledger_cents, ledger_cents: r.ledger_cents,
currentBalance: yuan(r.balance_cents), currentBalanceCents: r.balance_cents, balance_cents: r.balance_cents,
diff: yuan(diffCents), diffCents, diff_cents: diffCents, txnCount: r.txn_count, kind: '账实不符',
});
}
ok(res, { checkedUsers: rows.length, checked_users: rows.length, checked: rows.length, okUsers, ok_users: okUsers, ok: okUsers, diffs, ranAt: now()});
});

adminRouter.get('/ledger/anomalies', readOf('wallet'), (req, res) => {
const thresholdYuan = Number(getSetting('ops2_ledger_anomaly_yuan', '50000')) || 50000;
const thresholdCents = Math.round(thresholdYuan * 100);
const items = [];
const big = db.prepare(`
SELECT t.id, t.user_id, u.username, t.type, t.amount_cents, t.note, t.created_at
FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id
WHERE ABS(t.amount_cents) >? ORDER BY t.id DESC LIMIT 200`).all(thresholdCents);
for (const r of big) items.push({
id: r.id, userId: r.user_id, user_id: r.user_id, username: r.username || '', type: r.type, typeLabel: typeLabel(r.type),
amount: yuan(r.amount_cents), amountCents: r.amount_cents, amount_cents: r.amount_cents,
reason: `单笔金额超阈值（|¥${Math.abs(yuan(r.amount_cents))}| > ¥${thresholdYuan}）`, detail: `单笔金额超阈值（|¥${Math.abs(yuan(r.amount_cents))}| > ¥${thresholdYuan}）`, kind: 'large_amount', createdAt: r.created_at, created_at: r.created_at,
});
/* 重复扣款嫌疑：同用户同类型同金额，120 秒内出现 ≥3 笔 */
const dups = db.prepare(`
SELECT t.id, t.user_id, u.username, t.type, t.amount_cents, t.created_at,
(SELECT COUNT(*) FROM wallet_txns d WHERE d.user_id=t.user_id AND d.type=t.type
AND d.amount_cents=t.amount_cents AND ABS(d.created_at - t.created_at) <= 120000) AS near_cnt
FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id
WHERE t.amount_cents < 0 ORDER BY t.id DESC LIMIT 2000`).all()
.filter(r => r.near_cnt >= 3).slice(0, 200);
const seen = new Set(items.map(i => i.id));
for (const r of dups) {
if (seen.has(r.id)) continue;
items.push({
id: r.id, userId: r.user_id, user_id: r.user_id, username: r.username || '', type: r.type, typeLabel: typeLabel(r.type),
amount: yuan(r.amount_cents), amountCents: r.amount_cents, amount_cents: r.amount_cents,
reason: `重复扣款嫌疑：120 秒内同类型同金额共 ${r.near_cnt} 笔`, detail: `重复扣款嫌疑：120 秒内同类型同金额共 ${r.near_cnt} 笔`, kind: 'duplicate', createdAt: r.created_at, created_at: r.created_at,
});
}
items.sort((a, b) => b.createdAt - a.createdAt);
ok(res, { items, threshold: thresholdYuan, total: items.length});
});

/* ================= 2. 流失预警 =================
   reason 优先级：banned（封禁中）> restricted（钱包冻结/贷款冻结/风控分≥60/有功能禁用）
   > dropped（不活跃前 30 天发过 ≥20 条消息，曾活跃骤降）> silent（自然沉默）。 */
adminRouter.get('/churn', readOf('users'), (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days || '7', 10) || 7));
  const cutoff = now() - days * 86400000;
  const hasBlocks = tableExists('user_blocks');
  const rows = db.prepare(`
    SELECT u.id, u.username, u.account, u.status, u.banned_until, u.last_active_at, u.created_at,
      COALESCE(u.wallet_frozen,0) AS wallet_frozen, COALESCE(u.loan_frozen,0) AS loan_frozen,
      COALESCE(u.risk_score,0) AS risk_score, COALESCE(u.vip_level,0) AS vip_level,
      ${hasBlocks ? '(SELECT COUNT(*) FROM user_blocks WHERE user_id=u.id)' : '0'} AS block_cnt,
      (SELECT COUNT(*) FROM messages WHERE from_id=u.id AND created_at >= COALESCE(u.last_active_at, u.created_at) - 2592000000
         AND created_at <= COALESCE(u.last_active_at, u.created_at)) AS msgs_before
    FROM users u
    WHERE COALESCE(u.is_ai,0)=0 AND u.role='member'
      AND COALESCE(u.last_active_at, u.created_at, 0) < ?
    ORDER BY COALESCE(u.last_active_at, u.created_at, 0) ASC LIMIT 1000`).all(cutoff);
  const summary = { banned: 0, restricted: 0, dropped: 0, silent: 0 };
  const items = rows.map(r => {
    const lastActiveAt = r.last_active_at || r.created_at || 0;
    const inactiveDays = Math.max(0, Math.floor((now() - lastActiveAt) / 86400000));
    let reason;
    if (r.status === 'banned' && (!r.banned_until || r.banned_until > now())) reason = 'banned';
    else if (r.wallet_frozen || r.loan_frozen || r.risk_score >= 60 || r.block_cnt > 0) reason = 'restricted';
    else if (r.msgs_before >= 20) reason = 'dropped';
    else reason = 'silent';
    summary[reason]++;
    const level = reason === 'banned' || inactiveDays >= 30 ? 'high' : inactiveDays >= 14 ? 'medium' : 'low';
    return {
      id: r.id, userId: r.id, user_id: r.id, username: r.username || '', nickname: r.username || '', account: r.account || '',
      lastActiveAt, last_active_at: lastActiveAt, inactiveDays, inactive_days: inactiveDays, reason, level,
      vipLevel: r.vip_level, vip_level: r.vip_level, status: r.status, created_at: r.created_at || 0,
    };
  });
  const REASON_CN = { banned: '封禁中', restricted: '受限/冻结', dropped: '曾活跃骤降', silent: '自然沉默' };
  ok(res, { days, total: items.length, items, summary,
    reasons: Object.entries(summary).map(([reason, count]) => ({ reason: REASON_CN[reason] || reason, count })) });
});

adminRouter.post('/churn/recall', needWrite('users', 'announce'), (req, res) => {
  const body = req.body || {};
  const rawIds = Array.isArray(body.userIds) ? body.userIds : (Array.isArray(body.user_ids) ? body.user_ids : (Array.isArray(body.ids) ? body.ids : []));
  const userIds = [...new Set(rawIds.map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 1000);
  const title = String(body.title || '想你了').trim().slice(0, 60);
  const content = String(body.content || '').trim().slice(0, 500);
  if (!userIds.length) return err(res, 400, '请选择要召回的用户');
  if (!content) return err(res, 400, '召回内容不能为空');
  const requestedRaw = String(body.channel || 'notice').toLowerCase();
  /* inapp→notice；email/sms 无通道降级 notice 并标注 */
  const requested = requestedRaw === 'push' ? 'push' : (['email', 'sms'].includes(requestedRaw) ? requestedRaw : 'notice');
  const valid = userIds.filter(uid => db.prepare('SELECT id FROM users WHERE id=?').get(uid));
  let pushSent = 0;
  if (requested === 'push') pushSent = webPushUsers(valid, title, content);
  /* push 无订阅通道时降级站内信；有通道也同步落站内信留痕 */
  for (const uid of valid) notifyUser(uid, title, content);
  const channel = requested === 'push' && pushSent > 0 ? 'push' : 'notice';
  const degraded = requested !== channel;
  const note = degraded ? (requested === 'push' ? '无 App 推送订阅通道，已降级站内信' : requested + ' 通道未接入，已降级站内信') : '';
  audit(req, 'ops2_churn_recall', 'user', 0, { count: valid.length, requested, channel, pushSent, title, degraded, note });
  ok(res, { sent: valid.length, channel, requestedChannel: requested, requested_channel: requested, pushSent, degraded, note });
});

/* ================= 3. 管理员登录风控 =================
   会话吊销实现（最小侵入）：以 admin token 的 sha256 哈希为会话键存 admin_sessions.token_hash；
   adminAuth 校验时若哈希命中 revoked=1 的会话即 401。旧 token（无会话行）兼容放行，更新不掉登录。 */
const tokenHash = token => crypto.createHash('sha256').update(String(token || '')).digest('hex');
const deviceFpOf = (req) => {
  const given = String((req.body || {}).deviceFp || (req.body || {}).device_fp || '').trim().slice(0, 128);
  if (given) return given;
  return crypto.createHash('sha256').update(String(req.headers['user-agent'] || '') + '|' + String(req.headers['accept-language'] || '')).digest('hex').slice(0, 32);
};
function adminIpLocked(ip) {
  try {
    const c = db.prepare("SELECT COUNT(*) c FROM admin_login_events WHERE ip=? AND result='fail' AND created_at>?")
      .get(String(ip || ''), now() - 10 * 60000).c;
    return c >= 10;
  } catch { return false; }
}
function recordAdminLoginFail(req, account, user) {
  try {
    db.prepare('INSERT INTO admin_login_events(admin_id, account, ip, ua, device_fp, result, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(user ? user.id : 0, String(account || '').slice(0, 64), String(req.ip || ''), String(req.headers['user-agent'] || '').slice(0, 300), deviceFpOf(req), 'fail', now());
  } catch {}
}
function recordAdminLoginSuccess(req, user, token) {
  try {
    const ip = String(req.ip || ''), ua = String(req.headers['user-agent'] || '').slice(0, 300), fp = deviceFpOf(req);
    const hist = db.prepare("SELECT DISTINCT ip, ua, device_fp FROM admin_login_events WHERE admin_id=? AND result='success'").all(user.id);
    const isFirst = hist.length === 0;
    const newIp = !isFirst && !hist.some(h => h.ip === ip);
    const newDevice = !isFirst && !hist.some(h => h.device_fp === fp) && !hist.some(h => h.ua === ua);
    db.prepare('INSERT INTO admin_login_events(admin_id, account, ip, ua, device_fp, result, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(user.id, user.account || '', ip, ua, fp, 'success', now());
    const info = db.prepare('INSERT INTO admin_sessions(admin_id, ip, ua, token_hash, created_at, last_seen_at, revoked) VALUES (?,?,?,?,?,?,0)')
      .run(user.id, ip, ua, tokenHash(token), now(), now());
    if (newIp || newDevice) {
      const what = [newIp ? '新 IP ' + ip : '', newDevice ? '新设备' : ''].filter(Boolean).join('、');
      const msg = `管理员 ${user.username || user.account}（#${user.id}）从${what}登录后台，请确认是否本人操作`;
      try {
        const fpKey = crypto.createHash('sha1').update('admin_login_new|' + user.id + '|' + ip + '|' + fp).digest('hex');
        db.prepare(`INSERT INTO system_exceptions(fingerprint, type, message, stack, context, count, status, auto_action, first_at, last_at)
          VALUES (?,?,?,?,?,1,'open','',?,?)
          ON CONFLICT(fingerprint) DO UPDATE SET count=count+1, last_at=excluded.last_at, status='open'`)
          .run(fpKey, 'admin_login_new_device', msg, '', 'ops2 admin-login-risk', now(), now());
      } catch (e) { try { require('../utils/exceptions').recordException('admin_login_new_device', new Error(msg), 'ops2'); } catch {} }
      try {
        for (const o of db.prepare("SELECT id FROM users WHERE role='owner'").all()) notifyUser(o.id, '管理员登录风控告警', msg);
        require('../utils/activities').notifyGlobal({ type: 'security', title: '管理员新设备/新 IP 登录', subtitle: msg, priority: 20, payload: { tab: 'security' } });
      } catch {}
    }
    return { sessionId: Number(info.lastInsertRowid), newIp, newDevice };
  } catch (e) { return { sessionId: 0, newIp: false, newDevice: false }; }
}
function reqToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  const m = /(?:^|;\s*)xc_admin=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return ''; try { return decodeURIComponent(m[1]); } catch { return m[1]; } /* fix1298 */
}
adminRouter.get('/admin-sessions', readOf('security'), (req, res) => {
  const showAll = req.query.all === '1';
  const rows = db.prepare(`
    SELECT s.*, u.username, u.account FROM admin_sessions s LEFT JOIN users u ON u.id=s.admin_id
    ${showAll ? '' : 'WHERE s.revoked=0'} ORDER BY s.id DESC LIMIT 200`).all();
  const curHash = tokenHash(reqToken(req));
  ok(res, {
    items: rows.map(r => ({
      id: r.id, adminId: r.admin_id, admin_id: r.admin_id, adminName: r.username || r.account || '', admin_name: r.username || r.account || '',
      username: r.username || '', account: r.account || '',
      ip: r.ip, ua: r.ua, device: r.ua, createdAt: r.created_at, created_at: r.created_at, login_at: r.created_at,
      lastSeenAt: r.last_seen_at, last_seen_at: r.last_seen_at, last_active_at: r.last_seen_at,
      status: r.revoked ? 'revoked' : 'active',
      revoked: !!r.revoked, current: !!curHash && r.token_hash === curHash, is_current: !!curHash && r.token_hash === curHash,
    })),
    total: rows.length,
  });
});
adminRouter.post('/admin-sessions/:id/kick', needWrite('security'), (req, res) => {
  const s = db.prepare('SELECT * FROM admin_sessions WHERE id=?').get(Number(req.params.id) || 0);
  if (!s) return err(res, 404, '会话不存在');
  db.prepare('UPDATE admin_sessions SET revoked=1 WHERE id=?').run(s.id);
  audit(req, 'ops2_admin_session_kick', 'admin_session', s.id, { adminId: s.admin_id, ip: s.ip });
  ok(res, { kicked: true, id: s.id, self: tokenHash(reqToken(req)) === s.token_hash });
});
adminRouter.get('/admin-login-events', readOf('security'), (req, res) => {
  const { page, size } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM admin_login_events').get().c;
  const rows = db.prepare(`
    SELECT e.*, u.username FROM admin_login_events e LEFT JOIN users u ON u.id=e.admin_id
    ORDER BY e.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  ok(res, {
    items: rows.map(r => ({
      id: r.id, adminId: r.admin_id, admin_id: r.admin_id, adminName: r.username || r.account || '', admin_name: r.username || r.account || '',
      username: r.username || '', account: r.account || '',
      ip: r.ip, ua: r.ua, device: r.ua, deviceFp: r.device_fp, result: r.result, success: r.result === 'success',
      createdAt: r.created_at, created_at: r.created_at,
    })),
    total, page, pageSize: size,
  });
});

/* ================= 4. 工单客服 =================
   钩现有反馈：features3 POST /api/f3/feedback 落库后调 createTicketFromFeedback；
   另在工单列表/我的工单时增量同步 feedbacks（覆盖 AI 转人工/申诉/商家等其它反馈入口）。
   工单回复双写 feedback_replies + feedbacks 状态，旧反馈中心与新工单视图一致。 */
const FB_TO_TICKET = { submitted: 'pending', open: 'pending', processing: 'processing', replied: 'replied', resolved: 'closed', closed: 'closed' };
const TICKET_TO_FB = { pending: 'submitted', processing: 'processing', replied: 'replied', closed: 'resolved' };
function createTicketFromFeedback(feedbackId) {
  try {
    const f = db.prepare('SELECT * FROM feedbacks WHERE id=?').get(Number(feedbackId) || 0);
    if (!f) return 0;
    const exist = db.prepare('SELECT id FROM tickets WHERE feedback_id=?').get(f.id);
    if (exist) return exist.id;
    const info = db.prepare(`INSERT INTO tickets(user_id, category, title, content, status, feedback_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(f.user_id, f.category || 'other', f.title || '', f.content || '',
      FB_TO_TICKET[f.status] || 'pending', f.id, f.created_at || now(), now());
    const tid = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO ticket_messages(ticket_id, sender_type, sender_id, content, created_at) VALUES (?,'user',?,?,?)")
      .run(tid, f.user_id, f.content || '', f.created_at || now());
    return tid;
  } catch { return 0; }
}
function syncTicketsFromFeedbacks(userId) {
  try {
    const rows = userId
      ? db.prepare('SELECT id FROM feedbacks WHERE user_id=? AND id NOT IN (SELECT feedback_id FROM tickets WHERE feedback_id>0) ORDER BY id LIMIT 200').all(userId)
      : db.prepare('SELECT id FROM feedbacks WHERE id NOT IN (SELECT feedback_id FROM tickets WHERE feedback_id>0) ORDER BY id LIMIT 500').all();
    for (const r of rows) createTicketFromFeedback(r.id);
  } catch {}
}
const ticketOut = r => ({
  id: r.id, userId: r.user_id, user_id: r.user_id, username: r.username || '', account: r.account || '',
  category: r.category || 'other', title: r.title || '', content: r.content || '',
  status: r.status, assignee: r.assignee_admin_id || 0, assigneeAdminId: r.assignee_admin_id || 0, assignee_id: r.assignee_admin_id || 0,
  assigneeName: r.assignee_name || '', assignee_name: r.assignee_name || '', feedbackId: r.feedback_id || 0, feedback_id: r.feedback_id || 0,
  createdAt: r.created_at, created_at: r.created_at, updatedAt: r.updated_at, updated_at: r.updated_at,
  lastMessage: r.last_message || '', last_message: r.last_message || '',
});
const TICKET_SELECT = `SELECT t.*, u.username, u.account, a.username AS assignee_name,
  (SELECT content FROM ticket_messages WHERE ticket_id=t.id ORDER BY id DESC LIMIT 1) AS last_message
  FROM tickets t LEFT JOIN users u ON u.id=t.user_id LEFT JOIN users a ON a.id=t.assignee_admin_id`;

adminRouter.get('/tickets', readOf('content'), (req, res) => {
  syncTicketsFromFeedbacks(0);
  const { page, size } = pageOf(req);
  const status = String(req.query.status || '');
  const where = ['pending', 'processing', 'replied', 'closed'].includes(status) ? 'WHERE t.status=?' : '';
  const args = where ? [status] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM tickets t ${where}`).get(...args).c;
  const rows = db.prepare(`${TICKET_SELECT} ${where} ORDER BY t.updated_at DESC, t.id DESC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  const counts = { pending: 0, processing: 0, replied: 0, closed: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM tickets GROUP BY status').all()) {
    if (counts[r.status] !== undefined) counts[r.status] = r.c;
  }
  ok(res, { items: rows.map(ticketOut), total, counts, page, pageSize: size });
});
adminRouter.get('/tickets/:id', readOf('content'), (req, res) => {
  const r = db.prepare(`${TICKET_SELECT} WHERE t.id=?`).get(Number(req.params.id) || 0);
  if (!r) return err(res, 404, '工单不存在');
  const messages = db.prepare(`SELECT m.*, u.username AS sender_name FROM ticket_messages m
    LEFT JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.id ASC`).all(r.id)
    .map(m => ({ id: m.id, ticketId: m.ticket_id, senderType: m.sender_type, sender_type: m.sender_type, sender: m.sender_type, author: m.sender_type, is_admin: m.sender_type === 'admin', senderId: m.sender_id, sender_id: m.sender_id, senderName: m.sender_name || '', sender_name: m.sender_name || '', content: m.content, createdAt: m.created_at, created_at: m.created_at }));
  ok(res, { ticket: ticketOut(r), messages });
});
function ticketOr404(req, res) {
  const t = db.prepare('SELECT * FROM tickets WHERE id=?').get(Number(req.params.id) || 0);
  if (!t) { err(res, 404, '工单不存在'); return null; }
  return t;
}
adminRouter.post('/tickets/:id/reply', needWrite('content'), (req, res) => {
  const t = ticketOr404(req, res); if (!t) return;
  const content = String((req.body || {}).content || '').trim().slice(0, 2000);
  if (!content) return err(res, 400, '回复内容不能为空');
  db.prepare("INSERT INTO ticket_messages(ticket_id, sender_type, sender_id, content, created_at) VALUES (?,'admin',?,?,?)")
    .run(t.id, req.admin.id, content, now());
  db.prepare("UPDATE tickets SET status='replied', assignee_admin_id=CASE WHEN assignee_admin_id=0 THEN ? ELSE assignee_admin_id END, updated_at=? WHERE id=?")
    .run(req.admin.id, now(), t.id);
  if (t.feedback_id) {
    try {
      db.prepare("INSERT INTO feedback_replies(feedback_id, author, user_id, content, created_at) VALUES (?, 'official', ?, ?, ?)").run(t.feedback_id, req.admin.id, content, now());
      db.prepare("UPDATE feedbacks SET reply=?, replied_at=?, status='replied' WHERE id=?").run(content, now(), t.feedback_id);
    } catch {}
  }
  notifyUser(t.user_id, '工单回复', `你的工单 #${t.id}「${t.title || '反馈'}」收到了客服回复，去反馈中心看看`);
  audit(req, 'ops2_ticket_reply', 'ticket', t.id, { userId: t.user_id });
  ok(res, { replied: true, id: t.id, status: 'replied' });
});
adminRouter.post('/tickets/:id/assign', needWrite('content'), (req, res) => {
  const t = ticketOr404(req, res); if (!t) return;
  const bb = req.body || {};
  const adminId = resolveAdminId(bb.adminId !== undefined ? bb.adminId : (bb.assignee_id !== undefined ? bb.assignee_id
    : (bb.assigneeId !== undefined ? bb.assigneeId : (bb.assignee !== undefined ? bb.assignee : bb.assignee_account)))) || req.admin.id;
  const a = db.prepare("SELECT id FROM users WHERE id=? AND role IN ('admin','owner')").get(adminId);
  if (!a) return err(res, 400, '指派对象不是管理员');
  db.prepare("UPDATE tickets SET assignee_admin_id=?, status=CASE WHEN status='pending' THEN 'processing' ELSE status END, updated_at=? WHERE id=?")
    .run(adminId, now(), t.id);
  audit(req, 'ops2_ticket_assign', 'ticket', t.id, { adminId });
  ok(res, { assigned: true, id: t.id, assignee: adminId, assignee_id: adminId });
});
adminRouter.post('/tickets/:id/close', needWrite('content'), (req, res) => {
  const t = ticketOr404(req, res); if (!t) return;
  db.prepare("UPDATE tickets SET status='closed', updated_at=? WHERE id=?").run(now(), t.id);
  if (t.feedback_id) { try { db.prepare("UPDATE feedbacks SET status='resolved' WHERE id=?").run(t.feedback_id); } catch {} }
  notifyUser(t.user_id, '工单已关闭', `你的工单 #${t.id}「${t.title || '反馈'}」已处理完成`);
  audit(req, 'ops2_ticket_close', 'ticket', t.id, { userId: t.user_id });
  ok(res, { closed: true, id: t.id, status: 'closed' });
});

/* 用户端工单 */
userRouter.post('/tickets', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim().slice(0, 2000);
  if (!content) return err(res, 400, '工单内容不能为空');
  const category = String((req.body || {}).category || 'other').slice(0, 32);
  const title = String((req.body || {}).title || '').trim().slice(0, 60);
  let feedbackId = 0;
  try {
    const cols = db.prepare('PRAGMA table_info(feedbacks)').all().map(c => c.name);
    if (cols.includes('category') && cols.includes('title')) {
      feedbackId = Number(db.prepare("INSERT INTO feedbacks(user_id, content, status, category, media, title, created_at) VALUES (?,?,'submitted',?,'[]',?,?)")
        .run(req.userId, content, category, title, now()).lastInsertRowid);
    } else {
      feedbackId = Number(db.prepare("INSERT INTO feedbacks(user_id, content, status, created_at) VALUES (?,?,'submitted',?)")
        .run(req.userId, content, now()).lastInsertRowid);
    }
  } catch {}
  const tid = feedbackId ? createTicketFromFeedback(feedbackId) : 0;
  if (!tid) {
    const info = db.prepare('INSERT INTO tickets(user_id, category, title, content, status, created_at, updated_at) VALUES (?,?,?,?,\'pending\',?,?)')
      .run(req.userId, category, title, content, now(), now());
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO ticket_messages(ticket_id, sender_type, sender_id, content, created_at) VALUES (?,'user',?,?,?)").run(id, req.userId, content, now());
    return ok(res, { id, ticketId: id, status: 'pending' });
  }
  ok(res, { id: tid, ticketId: tid, feedbackId, status: 'pending' });
});
userRouter.get('/tickets/mine', auth, (req, res) => {
  syncTicketsFromFeedbacks(req.userId);
  const rows = db.prepare(`${TICKET_SELECT} WHERE t.user_id=? ORDER BY t.updated_at DESC, t.id DESC LIMIT 100`).all(req.userId);
  const items = rows.map(r => ({
    ...ticketOut(r),
    messages: db.prepare('SELECT id, sender_type, sender_id, content, created_at FROM ticket_messages WHERE ticket_id=? ORDER BY id ASC').all(r.id)
      .map(m => ({ id: m.id, senderType: m.sender_type, sender_type: m.sender_type, sender: m.sender_type, author: m.sender_type, is_admin: m.sender_type === 'admin', senderId: m.sender_id, sender_id: m.sender_id, content: m.content, createdAt: m.created_at, created_at: m.created_at })),
  }));
  ok(res, { items, total: items.length });
});
userRouter.post('/tickets/:id/reply', auth, (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE id=? AND user_id=?').get(Number(req.params.id) || 0, req.userId);
  if (!t) return err(res, 404, '工单不存在');
  const content = String((req.body || {}).content || '').trim().slice(0, 2000);
  if (!content) return err(res, 400, '追问内容不能为空');
  db.prepare("INSERT INTO ticket_messages(ticket_id, sender_type, sender_id, content, created_at) VALUES (?,'user',?,?,?)")
    .run(t.id, req.userId, content, now());
  db.prepare("UPDATE tickets SET status='processing', updated_at=? WHERE id=?").run(now(), t.id);
  if (t.feedback_id) {
    try {
      db.prepare("INSERT INTO feedback_replies(feedback_id, author, user_id, content, created_at) VALUES (?, 'user', ?, ?, ?)").run(t.feedback_id, req.userId, content, now());
      db.prepare("UPDATE feedbacks SET status='processing' WHERE id=?").run(t.feedback_id);
    } catch {}
  }
  ok(res, { replied: true, id: t.id, status: 'processing' });
});

/* ================= 5. 审核工单 =================
   来源：reports（举报）+ ai_reviews36（AI/规则复核队列）+ mod_*（自动审核 review 档生成）。
   列表时增量同步建单；approve=处置成立（删内容/驳回申诉对象），reject=不成立（保留/恢复）。 */
function upsertReviewTicket(sourceType, sourceId, summary, reporterId, status, createdAt) {
  try {
    const exist = db.prepare('SELECT id, status, handled_by FROM review_tickets WHERE source_type=? AND source_id=?').get(sourceType, sourceId);
    if (!exist) {
      db.prepare(`INSERT INTO review_tickets(source_type, source_id, summary, reporter_id, status, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?)`).run(sourceType, sourceId, String(summary || '').slice(0, 300), reporterId || 0, status || 'pending', createdAt || now(), now());
    } else if (status && status !== 'pending' && exist.status === 'pending' && !exist.handled_by) {
      /* 来源已被旧接口处理 → 工单同步收尾，避免两处不一致 */
      db.prepare('UPDATE review_tickets SET status=?, updated_at=? WHERE id=?').run(status, now(), exist.id);
    }
  } catch {}
}
function syncReviewTickets() {
  try {
    for (const r of db.prepare('SELECT * FROM reports ORDER BY id DESC LIMIT 500').all()) {
      upsertReviewTicket('report', r.id,
        `举报 ${r.target_type} #${r.target_id}${r.reason ? '：' + r.reason : ''}`,
        r.reporter_id, r.status === 'pending' ? 'pending' : r.status === 'rejected' ? 'rejected' : 'done', r.created_at);
    }
  } catch {}
  try {
    if (tableExists('ai_reviews36')) {
      for (const r of db.prepare('SELECT * FROM ai_reviews36 ORDER BY id DESC LIMIT 500').all()) {
        const st = ['queued', 'ai_done', 'rules_only', 'appealed'].includes(r.status) ? 'pending' : 'done';
        upsertReviewTicket('ai_review', r.id,
          `复核 ${r.kind} #${r.ref_id || 0}${r.ai_category ? '（' + r.ai_category + '）' : ''}：${String(r.text_snapshot || '').slice(0, 120)}`,
          r.reporter_id || 0, st, r.created_at);
      }
    }
  } catch {}
}
function createModReviewTicket(contentType, contentRef, summary, userId) {
  upsertReviewTicket('mod_' + contentType, contentRef || 0, summary, 0, 'pending', now());
  try {
    const t = db.prepare('SELECT id FROM review_tickets WHERE source_type=? AND source_id=?').get('mod_' + contentType, contentRef || 0);
    return t ? t.id : 0;
  } catch { return 0; }
}
const reviewOut = r => ({
  id: r.id, sourceType: r.source_type, source_type: r.source_type, type: r.source_type,
  sourceId: r.source_id, source_id: r.source_id, summary: r.summary || '', content: r.summary || '',
  reporter: r.reporter_name || '', reporterId: r.reporter_id || 0, reporter_id: r.reporter_id || 0,
  user_id: r.reporter_id || 0, username: r.reporter_name || '',
  status: r.status, assignee: r.assignee || 0, assignee_id: r.assignee || 0,
  assigneeName: r.assignee_name || '', assignee_name: r.assignee_name || '',
  handledBy: r.handled_by || 0, handled_by: r.handled_by || 0, handledAt: r.handled_at || 0, handled_at: r.handled_at || 0, note: r.note || '',
  createdAt: r.created_at, created_at: r.created_at, updatedAt: r.updated_at, updated_at: r.updated_at,
});
adminRouter.get('/review-tickets', readOf('content'), (req, res) => {
  syncReviewTickets();
  const { page, size } = pageOf(req);
  const statusRaw = String(req.query.status || '');
  const status = { approved: 'done', passed: 'done', claimed: 'processing' }[statusRaw] || statusRaw;
  const where = ['pending', 'processing', 'done', 'rejected'].includes(status) ? 'WHERE rt.status=?' : '';
  const args = where ? [status] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM review_tickets rt ${where}`).get(...args).c;
  const rows = db.prepare(`
    SELECT rt.*, u.username AS reporter_name, a.username AS assignee_name
    FROM review_tickets rt LEFT JOIN users u ON u.id=rt.reporter_id LEFT JOIN users a ON a.id=rt.assignee
    ${where} ORDER BY rt.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  const counts = { pending: 0, processing: 0, done: 0, rejected: 0, approved: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM review_tickets GROUP BY status').all()) {
    if (counts[r.status] !== undefined) counts[r.status] = r.c;
  }
  counts.approved = counts.done;
  ok(res, { items: rows.map(reviewOut), total, counts, page, pageSize: size });
});

/* 处置动作：按来源执行原审核逻辑 */
function deleteMoment(momentId) {
  try { db.prepare('DELETE FROM moments WHERE id=?').run(momentId); } catch {}
  try { db.prepare('DELETE FROM moment_likes WHERE moment_id=?').run(momentId); } catch {}
  try { db.prepare("DELETE FROM comments WHERE target_type='moment' AND target_id=?").run(momentId); } catch {}
}
function recallMessage(table, id) {
  try { db.prepare(`UPDATE ${table} SET recalled=1, content='' WHERE id=?`).run(id); } catch {}
}
function restoreHidden(contentType, contentRef) {
  try {
    const h = db.prepare('SELECT * FROM mod_hidden_content WHERE content_type=? AND content_ref=?').get(contentType, contentRef);
    if (contentType === 'moment' && h && h.orig_visibility) {
      db.prepare('UPDATE moments SET visibility=? WHERE id=?').run(h.orig_visibility, contentRef);
    }
    if (contentType === 'private') { try { db.prepare("DELETE FROM msg_hidden WHERE kind='private' AND msg_id=?").run(contentRef); } catch {} }
    if (contentType === 'group') { try { db.prepare("DELETE FROM msg_hidden WHERE kind='group' AND msg_id=?").run(contentRef); } catch {} }
    db.prepare('DELETE FROM mod_hidden_content WHERE content_type=? AND content_ref=?').run(contentType, contentRef);
  } catch {}
}
function handleReviewTicket(t, action, adminId, toAdminId, note) {
  if (action === 'claim') {
    db.prepare("UPDATE review_tickets SET assignee=?, status='processing', note=?, updated_at=? WHERE id=?")
      .run(adminId, String(note || t.note || '').slice(0, 300), now(), t.id);
    return { status: 'processing', assignee: adminId };
  }
  if (action === 'transfer') {
    const target = Number(toAdminId) || 0;
    const a = db.prepare("SELECT id FROM users WHERE id=? AND role IN ('admin','owner')").get(target);
    if (!a) return { error: '转交对象不是管理员' };
    db.prepare("UPDATE review_tickets SET assignee=?, status='processing', note=?, updated_at=? WHERE id=?")
      .run(target, String(note || t.note || '').slice(0, 300), now(), t.id);
    return { status: 'processing', assignee: target };
  }
  const approve = action === 'approve';
  /* --- 同步执行原审核动作 --- */
  if (t.source_type === 'report') {
    const r = db.prepare('SELECT * FROM reports WHERE id=?').get(t.source_id);
    if (r && approve) {
      if (r.target_type === 'moment') deleteMoment(r.target_id);
      else if (r.target_type === 'message') recallMessage('messages', r.target_id);
      else if (r.target_type === 'guestbook') { try { db.prepare('DELETE FROM gb_posts WHERE id=?').run(r.target_id); } catch {} }
      /* target_type=user：不自动封号，仅结案（封禁走用户管理，避免误封） */
    }
    if (r) db.prepare('UPDATE reports SET status=? WHERE id=?').run(approve ? 'resolved' : 'rejected', r.id);
  } else if (t.source_type === 'ai_review' && tableExists('ai_reviews36')) {
    const r = db.prepare('SELECT * FROM ai_reviews36 WHERE id=?').get(t.source_id);
    if (r) {
      if (approve) {
        if (r.kind === 'moment' && r.ref_id) deleteMoment(r.ref_id);
        else if (r.kind === 'comment' && r.ref_id) { try { db.prepare('DELETE FROM comments WHERE id=?').run(r.ref_id); } catch {} }
        else if (r.kind === 'profile' && r.ref_id) { try { db.prepare("UPDATE users SET signature='' WHERE id=?").run(r.ref_id); } catch {} }
      }
      db.prepare("UPDATE ai_reviews36 SET status='actioned', decided_at=?, decided_by=? WHERE id=?").run(now(), adminId, r.id);
      if (r.author_id) {
        try {
          require('./ai36').notifyCard(r.author_id, {
            kind: 'moderation', review_id: r.id,
            title: approve ? '内容已被处理' : '复核已完成',
            body: approve ? '经复核，你的一条公开内容违反社区规范，已被删除。如有疑问可在此申诉。' : '经复核，你的公开内容未发现违规，举报不成立。',
            can_appeal: approve, at: now(),
          });
        } catch {}
      }
    }
  } else if (t.source_type.startsWith('mod_')) {
    const contentType = t.source_type.slice(4);
    if (approve) {
      if (contentType === 'moment') deleteMoment(t.source_id);
      else if (contentType === 'private') recallMessage('messages', t.source_id);
      else if (contentType === 'group') recallMessage('messages_group', t.source_id);
      try { db.prepare('DELETE FROM mod_hidden_content WHERE content_type=? AND content_ref=?').run(contentType, t.source_id); } catch {}
    } else {
      restoreHidden(contentType, t.source_id);
    }
  }
  const status = approve ? 'done' : 'rejected';
  db.prepare('UPDATE review_tickets SET status=?, handled_by=?, handled_at=?, note=?, updated_at=? WHERE id=?')
    .run(status, adminId, now(), String(note || '').slice(0, 300), now(), t.id);
  return { status };
}
const reviewHandleArgs = body => ({
  toAdminId: resolveAdminId(body.toAdminId !== undefined ? body.toAdminId : (body.assignee_id !== undefined ? body.assignee_id
    : (body.assigneeId !== undefined ? body.assigneeId : (body.target_admin_id !== undefined ? body.target_admin_id
    : (body.assignee !== undefined ? body.assignee : body.assignee_account))))),
  note: body.note !== undefined ? body.note : body.reason,
});
adminRouter.post('/review-tickets/batch', needWrite('content'), (req, res) => {
  const ids = [...new Set((Array.isArray((req.body || {}).ids) ? req.body.ids : []).map(Number).filter(n => n > 0))].slice(0, 200);
  const action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '请选择审核工单');
  if (!['approve', 'reject', 'claim', 'transfer'].includes(action)) return err(res, 400, '动作不对');
  let done = 0; const results = [];
  for (const id of ids) {
    const t = db.prepare('SELECT * FROM review_tickets WHERE id=?').get(id);
    if (!t) { results.push({ id, ok: false, msg: '不存在' }); continue; }
    const ha = reviewHandleArgs(req.body || {});
    const r = handleReviewTicket(t, action, req.admin.id, ha.toAdminId, ha.note);
    if (r.error) results.push({ id, ok: false, msg: r.error });
    else { done++; results.push({ id, ok: true, status: r.status }); }
  }
  audit(req, 'ops2_review_batch', 'review_ticket', 0, { ids, action, done });
  ok(res, { done, total: ids.length, results });
});
adminRouter.post('/review-tickets/:id/handle', needWrite('content'), (req, res) => {
  const t = db.prepare('SELECT * FROM review_tickets WHERE id=?').get(Number(req.params.id) || 0);
  if (!t) return err(res, 404, '审核工单不存在');
  const action = String((req.body || {}).action || '');
  if (!['approve', 'reject', 'claim', 'transfer'].includes(action)) return err(res, 400, '动作不对（approve/reject/claim/transfer）');
  const ha = reviewHandleArgs(req.body || {});
  const r = handleReviewTicket(t, action, req.admin.id, ha.toAdminId, ha.note);
  if (r.error) return err(res, 400, r.error);
  audit(req, 'ops2_review_handle', 'review_ticket', t.id, { action, sourceType: t.source_type, sourceId: t.source_id, status: r.status });
  ok(res, { id: t.id, action, status: r.status, assignee: r.assignee || t.assignee || 0 });
});

/* ================= 6. 自动审核规则集 =================
   接入点：动态发布（moments POST）、私聊/群聊发送（sockets private:send / group:send）。
   checkContent 只判定不落库；finalizeMod 在内容落库后写 mod_hits，
   review 档生成审核工单，hide 档由调用方隐藏（动态置 private / 消息不投递+msg_hidden）。
   保守口径：keyword 须词组全部命中；spam 默认 5 条/60 秒且长度≥4；总开关 mod_rules_enabled 默认开，
   无启用规则时零影响。E2EE 密文不判定。 */
const MOD_TYPES = ['link', 'spam', 'keyword', 'media'];
const MOD_ACTIONS = ['block', 'hide', 'review'];
const ruleOut = r => ({
  id: r.id, name: r.name, type: r.type, pattern: r.pattern || '', action: r.action,
  enabled: !!r.enabled, hits: r.hits || 0, hit_count: r.hits || 0,
  createdAt: r.created_at, created_at: r.created_at, updatedAt: r.updated_at || 0, updated_at: r.updated_at || 0,
});
adminRouter.get('/mod-rules', readOf('content'), (req, res) => {
  const rows = db.prepare('SELECT r.*, (SELECT COUNT(*) FROM mod_hits h WHERE h.rule_id=r.id) AS hits FROM mod_rules r ORDER BY r.id ASC').all();
  ok(res, { items: rows.map(ruleOut), total: rows.length, enabled: getSetting('mod_rules_enabled', '1') !== '0' });
});
adminRouter.post('/mod-rules', needWrite('content', 'announce'), (req, res) => {
  const b = req.body || {};
  if (b.enabled !== undefined && b.name === undefined && b.type === undefined && b.pattern === undefined) {
    /* 总开关：POST {enabled} */
    setSetting('mod_rules_enabled', b.enabled ? '1' : '0');
    audit(req, 'ops2_mod_rules_toggle', 'mod_rule', 0, { enabled: !!b.enabled });
    return ok(res, { enabled: !!b.enabled });
  }
  const type = MOD_TYPES.includes(b.type) ? b.type : null;
  const action = MOD_ACTIONS.includes(b.action) ? b.action : 'review';
  if (!type) return err(res, 400, '规则类型不对（link/spam/keyword/media）');
  const name = String(b.name || '').trim().slice(0, 60) || (type + ' 规则');
  const pattern = String(b.pattern || '').trim().slice(0, 500);
  const info = db.prepare('INSERT INTO mod_rules(name, type, pattern, action, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(name, type, pattern, action, b.enabled ? 1 : 0, now(), now());
  audit(req, 'ops2_mod_rule_create', 'mod_rule', Number(info.lastInsertRowid), { name, type, action, enabled: !!b.enabled });
  ok(res, { id: Number(info.lastInsertRowid), rule: ruleOut(db.prepare('SELECT * FROM mod_rules WHERE id=?').get(Number(info.lastInsertRowid))) });
});
adminRouter.put('/mod-rules/:id', needWrite('content', 'announce'), (req, res) => {
  const r = db.prepare('SELECT * FROM mod_rules WHERE id=?').get(Number(req.params.id) || 0);
  if (!r) return err(res, 404, '规则不存在');
  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) || r.name : r.name;
  const type = MOD_TYPES.includes(b.type) ? b.type : r.type;
  const pattern = b.pattern !== undefined ? String(b.pattern).slice(0, 500) : r.pattern;
  const action = MOD_ACTIONS.includes(b.action) ? b.action : r.action;
  const enabled = b.enabled !== undefined ? (b.enabled ? 1 : 0) : r.enabled;
  db.prepare('UPDATE mod_rules SET name=?, type=?, pattern=?, action=?, enabled=?, updated_at=? WHERE id=?')
    .run(name, type, pattern, action, enabled, now(), r.id);
  audit(req, 'ops2_mod_rule_update', 'mod_rule', r.id, { name, type, action, enabled: !!enabled });
  ok(res, { rule: ruleOut(db.prepare('SELECT * FROM mod_rules WHERE id=?').get(r.id)) });
});
adminRouter.delete('/mod-rules/:id', needWrite('content', 'announce'), (req, res) => {
  const r = db.prepare('SELECT * FROM mod_rules WHERE id=?').get(Number(req.params.id) || 0);
  if (!r) return err(res, 404, '规则不存在');
  db.prepare('DELETE FROM mod_rules WHERE id=?').run(r.id);
  audit(req, 'ops2_mod_rule_delete', 'mod_rule', r.id, { name: r.name });
  ok(res, { deleted: true, id: r.id });
});
adminRouter.get('/mod-hits', readOf('content'), (req, res) => {
  const { page, size } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM mod_hits').get().c;
  const rows = db.prepare(`
    SELECT h.*, u.username, r.name AS rule_name, r.type AS rule_type
    FROM mod_hits h LEFT JOIN users u ON u.id=h.user_id LEFT JOIN mod_rules r ON r.id=h.rule_id
    ORDER BY h.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  ok(res, {
    items: rows.map(r => ({
      id: r.id, ruleId: r.rule_id, rule_id: r.rule_id, ruleName: r.rule_name || '', rule_name: r.rule_name || '',
      ruleType: r.rule_type || '', rule_type: r.rule_type || '',
      userId: r.user_id, user_id: r.user_id, username: r.username || '', contentType: r.content_type, content_type: r.content_type,
      contentRef: r.content_ref, content_ref: r.content_ref, snippet: r.snippet || '', content: r.snippet || '',
      actionTaken: r.action_taken, action_taken: r.action_taken, action: r.action_taken,
      createdAt: r.created_at, created_at: r.created_at,
    })),
    total, page, pageSize: size,
  });
});

function modEnabled() { return getSetting('mod_rules_enabled', '1') !== '0'; }
function ruleMatches(rule, userId, content) {
  const text = String(content || '');
  if (rule.type === 'link') {
    const urls = text.match(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/gi) || [];
    if (!urls.length) return false;
    const domains = String(rule.pattern || '').split(/[,，\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!domains.length || domains.includes('*')) return true;
    return urls.some(u => {
      let host = '';
      try { host = new URL(u.startsWith('http') ? u : 'http://' + u).hostname.toLowerCase(); } catch { return false; }
      return domains.some(d => host === d || host.endsWith('.' + d));
    });
  }
  if (rule.type === 'keyword') {
    const words = String(rule.pattern || '').split(/[,，]/).map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!words.length) return false;
    const low = text.toLowerCase();
    return words.every(w => low.includes(w)); // 组合命中才触发，防误伤
  }
  if (rule.type === 'spam') {
    const norm = text.trim();
    if (norm.length < 4) return false;
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(rule.pattern || '').trim());
    const need = m ? Math.max(2, parseInt(m[1], 10)) : 5;
    const windowMs = (m ? Math.max(5, parseInt(m[2], 10)) : 60) * 1000;
    const since = now() - windowMs;
    let prior = 0;
    try {
      prior += db.prepare("SELECT COUNT(*) c FROM messages WHERE from_id=? AND type='text' AND content=? AND created_at>=?").get(userId, norm, since).c;
      prior += db.prepare("SELECT COUNT(*) c FROM messages_group WHERE from_id=? AND type='text' AND content=? AND created_at>=?").get(userId, norm, since).c;
      prior += db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=? AND content=? AND created_at>=?').get(userId, norm, since).c;
    } catch {}
    return prior >= need - 1;
  }
  return false; // media 走 media-flag 占位接口
}
/* 返回 {action:'allow'|'block'|'hide'|'review', hits:[rule...], reason}；block>hide>review 取最严 */
function checkContent({ userId, content, contentType }) {
  const allow = { action: 'allow', hits: [], reason: '' };
  try {
    if (!content || String(content).startsWith('E2EE1:')) return allow;
    if (!modEnabled()) return allow;
    const rules = db.prepare("SELECT * FROM mod_rules WHERE enabled=1 AND type!='media' ORDER BY id").all();
    if (!rules.length) return allow;
    const hits = rules.filter(r => { try { return ruleMatches(r, userId, content); } catch { return false; } });
    if (!hits.length) return allow;
    const rank = { review: 1, hide: 2, block: 3 };
    const action = hits.reduce((a, r) => (rank[r.action] > rank[a] ? r.action : a), 'review');
    const reason = action === 'block' ? '内容命中自动审核规则，已拦截发送'
      : action === 'hide' ? '内容命中自动审核规则，已隐藏待复核' : '内容已进入人工复核';
    return { action, hits, reason, contentType: contentType || '' };
  } catch { return allow; }
}
/* 内容落库后调用：写 mod_hits；review 档生成审核工单；hide 档登记 mod_hidden_content */
function finalizeMod(result, { userId, content, contentType, contentRef, origVisibility }) {
  if (!result || result.action === 'allow' || !result.hits || !result.hits.length) return;
  try {
    for (const rule of result.hits) {
      db.prepare('INSERT INTO mod_hits(rule_id, user_id, content_type, content_ref, snippet, action_taken, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(rule.id, userId || 0, contentType || '', contentRef || 0, String(content || '').slice(0, 200), result.action, now());
    }
    if (result.action === 'review' && contentRef) {
      createModReviewTicket(contentType, contentRef,
        `自动审核命中「${result.hits.map(h => h.name).join('、')}」：${String(content || '').slice(0, 120)}`, userId);
    }
    if (result.action === 'hide' && contentRef) {
      db.prepare(`INSERT INTO mod_hidden_content(content_type, content_ref, rule_id, orig_visibility, created_at) VALUES (?,?,?,?,?)
        ON CONFLICT(content_type, content_ref) DO UPDATE SET rule_id=excluded.rule_id`)
        .run(contentType, contentRef, result.hits[0].id, origVisibility || '', now());
      createModReviewTicket(contentType, contentRef,
        `自动审核隐藏「${result.hits.map(h => h.name).join('、')}」：${String(content || '').slice(0, 120)}`, userId);
    }
  } catch {}
}
/* media 规则占位：内部/客户端标记图片视频违规（默认无启用 media 规则 → flagged=false 零影响） */
userRouter.post('/mod/media-flag', auth, (req, res) => {
  const b = req.body || {};
  const contentType = String(b.contentType || 'media').slice(0, 32);
  const contentRef = Number(b.contentRef) || 0;
  const labels = (Array.isArray(b.labels) ? b.labels : []).map(x => String(x).slice(0, 40));
  const text = (labels.join(' ') + ' ' + String(b.reason || '')).trim();
  if (!modEnabled()) return ok(res, { flagged: false, action: 'allow' });
  const rules = db.prepare("SELECT * FROM mod_rules WHERE enabled=1 AND type='media' ORDER BY id").all();
  const hits = rules.filter(r => {
    const words = String(r.pattern || '').split(/[,，]/).map(s => s.trim().toLowerCase()).filter(Boolean);
    return !words.length || words.some(w => text.toLowerCase().includes(w));
  });
  if (!hits.length) return ok(res, { flagged: false, action: 'allow' });
  const rank = { review: 1, hide: 2, block: 3 };
  const action = hits.reduce((a, r) => (rank[r.action] > rank[a] ? r.action : a), 'review');
  finalizeMod({ action, hits }, { userId: req.userId, content: text, contentType, contentRef });
  ok(res, { flagged: true, action });
});

/* ================= 7. 推送中心 ================= */
function resolvePushTargets(target) {
  const t = target || {};
  const type = ['all', 'group', 'users', 'tag'].includes(t.type) ? t.type : 'all';
  let ids = [], desc = '';
  if (type === 'all') {
    ids = db.prepare("SELECT id FROM users WHERE status='active' AND COALESCE(is_ai,0)=0").all().map(r => r.id);
    desc = '全部用户';
  } else if (type === 'group') {
    const g = ['vip', 'svip', 'normal'].includes(t.group) ? t.group : 'normal';
    if (g === 'svip') ids = db.prepare("SELECT id FROM users WHERE status='active' AND COALESCE(is_ai,0)=0 AND vip_level>=2 AND vip_until>?").all(now()).map(r => r.id);
    else if (g === 'vip') ids = db.prepare("SELECT id FROM users WHERE status='active' AND COALESCE(is_ai,0)=0 AND vip_level>=1 AND vip_until>?").all(now()).map(r => r.id);
    else ids = db.prepare("SELECT id FROM users WHERE status='active' AND COALESCE(is_ai,0)=0 AND NOT (vip_level>=1 AND vip_until>?)").all(now()).map(r => r.id);
    desc = { vip: 'VIP 用户', svip: 'SVIP 用户', normal: '普通用户' }[g];
  } else if (type === 'users') {
    ids = [...new Set((Array.isArray(t.userIds) ? t.userIds : (Array.isArray(t.user_ids) ? t.user_ids : [])).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 5000)
      .filter(uid => db.prepare('SELECT id FROM users WHERE id=?').get(uid));
    desc = `指定用户 ${ids.length} 人`;
  } else if (type === 'tag') {
    const tag = String(t.tag || '').trim().slice(0, 60);
    if (tag) ids = db.prepare('SELECT DISTINCT user_id AS id FROM user_tags WHERE tag=?').all(tag).map(r => r.id);
    desc = '标签：' + (tag || '(空)');
  }
  return { type, ids: [...new Set(ids)], desc };
}
adminRouter.post('/push', needWrite('announce'), (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 60);
  const content = String(b.content || '').trim().slice(0, 1000);
  if (!title && !content) return err(res, 400, '推送标题与内容不能都为空');
  /* 扁平入参 {target_type,target,group,user_ids,tag} 转内部 target 结构 */
  const targetObj = (b.target && typeof b.target === 'object') ? { ...b.target } : {};
  if (!targetObj.type) targetObj.type = b.target_type || (typeof b.target === 'string' ? b.target : 'all');
  if (targetObj.group === undefined && b.group !== undefined) targetObj.group = b.group;
  if (targetObj.userIds === undefined && targetObj.user_ids === undefined) targetObj.userIds = b.user_ids || b.userIds || b.users;
  if (targetObj.tag === undefined && b.tag !== undefined) targetObj.tag = b.tag;
  const { type, ids, desc } = resolvePushTargets(targetObj); if(type==='all'&&!b.target&&!b.target_type&&typeof b.target!=='string'&&b.confirm_all!==true) return err(res,400,'推送防误发：没写清发给谁，已拦下没发全站。确认发全站请带 confirm_all 并二次确认人数 '+ids.length+' 人'); /* v1.23.41 推送误发全站二次确认防参数错 */
  const pushSubs = webPushUsers(ids, title, content);
  const channel = pushSubs > 0 ? 'notice+push' : 'notice';
  const info = db.prepare(`INSERT INTO push_records(title, content, target_type, target_desc, sent_count, read_count, channel, created_by, created_at)
    VALUES (?,?,?,?,?,0,?,?,?)`).run(title, content, type, desc, ids.length, channel, req.admin.id, now());
  const recordId = Number(info.lastInsertRowid);
  const insTarget = db.prepare('INSERT OR IGNORE INTO push_targets(record_id, user_id, read_at) VALUES (?,?,0)');
  for (const uid of ids) {
    insTarget.run(recordId, uid);
    notifyUser(uid, title || '系统推送', content);
  }
  audit(req, 'ops2_push_send', 'push_record', recordId, { targetType: type, targetDesc: desc, sent: ids.length, channel, title });
  ok(res, { recordId, record_id: recordId, id: recordId, sent: ids.length, channel, targetDesc: desc, target_desc: desc, pushSubs });
});
adminRouter.get('/push/records', readOf('announce'), (req, res) => {
  const { page, size } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM push_records').get().c;
  const rows = db.prepare(`
    SELECT p.*, u.username AS sender_name, (SELECT COUNT(*) FROM push_targets WHERE record_id=p.id AND read_at>0) AS real_read
    FROM push_records p LEFT JOIN users u ON u.id=p.created_by ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(size, (page - 1) * size);
  ok(res, {
    items: rows.map(r => ({
      id: r.id, title: r.title, content: r.content, targetType: r.target_type, target_type: r.target_type,
      targetDesc: r.target_desc, target_desc: r.target_desc,
      sentCount: r.sent_count, sent_count: r.sent_count, sent: r.sent_count,
      readCount: r.real_read, read_count: r.real_read,
      readRate: r.sent_count ? Math.round((r.real_read / r.sent_count) * 1000) / 10 : 0,
      read_rate: r.sent_count ? r.real_read / r.sent_count : 0,
      channel: r.channel || 'notice', createdBy: r.created_by, created_by: r.created_by,
      sender: r.sender_name || '', sender_name: r.sender_name || '',
      createdAt: r.created_at, created_at: r.created_at,
    })),
    total, page, pageSize: size,
  });
});
/* 用户读通知回填：POST /api/push/read {recordId}（不传 recordId = 全部标已读） */
userRouter.post('/push/read', auth, (req, res) => {
  const pb = req.body || {};
  const recordId = Number(pb.recordId !== undefined ? pb.recordId : (pb.pushRecordId !== undefined ? pb.pushRecordId
    : (pb.push_record_id !== undefined ? pb.push_record_id : (pb.record_id !== undefined ? pb.record_id : pb.id)))) || 0;
  let changed = 0;
  if (recordId) {
    changed = db.prepare('UPDATE push_targets SET read_at=? WHERE record_id=? AND user_id=? AND read_at=0')
      .run(now(), recordId, req.userId).changes;
    db.prepare('UPDATE push_records SET read_count=(SELECT COUNT(*) FROM push_targets WHERE record_id=? AND read_at>0) WHERE id=?')
      .run(recordId, recordId);
  } else {
    const recs = db.prepare('SELECT DISTINCT record_id FROM push_targets WHERE user_id=? AND read_at=0').all(req.userId);
    changed = db.prepare('UPDATE push_targets SET read_at=? WHERE user_id=? AND read_at=0').run(now(), req.userId).changes;
    for (const r of recs) {
      db.prepare('UPDATE push_records SET read_count=(SELECT COUNT(*) FROM push_targets WHERE record_id=? AND read_at>0) WHERE id=?')
        .run(r.record_id, r.record_id);
    }
  }
  ok(res, { read: true, changed });
});
userRouter.get('/push/mine', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.id, p.title, p.content, p.created_at, t.read_at
    FROM push_targets t JOIN push_records p ON p.id=t.record_id
    WHERE t.user_id=? ORDER BY p.id DESC LIMIT 50`).all(req.userId);
  ok(res, {
    items: rows.map(r => ({ recordId: r.id, record_id: r.id, pushRecordId: r.id, id: r.id, title: r.title, content: r.content, createdAt: r.created_at, created_at: r.created_at, readAt: r.read_at || 0, read_at: r.read_at || 0 })),
    unread: rows.filter(r => !r.read_at).length,
  });
});

module.exports = {
  adminRouter, userRouter,
  checkContent, finalizeMod,
  recordAdminLoginSuccess, recordAdminLoginFail, adminIpLocked,
  createTicketFromFeedback, syncReviewTickets, createModReviewTicket,
};
