/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (ops4) 后台业务运营五项：活动运营中心 / 优惠券·奖励包 / 贷款风控仪表盘 /
   股票管控台 / 彩票开奖管理。
   挂载（由 server.js 负责，本文件不自挂）：adminRouter → /admin/api/ops4（自带 adminAuth+权限位）；
   userRouter → /api（仅 /ops4 前缀走用户 auth，不拦截其它 /api 路由）。
   只加新表，不改旧表语义；金额分存储，对外同时给「元」字段与 *Cents 原始分；
   管理员写操作全部 writeLog 审计。衔接点：
   - 钱包入账走 wallet.credit（账本哈希链+流水），不直改 wallets；
   - 信用分用现成 users.credit_score（默认 500）+ utils/credit.changeScore（写 credit_events），故不建 ops_credit_scores；
   - 贷款应还用 utils/credit.owedCents（本金+按分钟单利-已还），与贷款页口径一致；
   - 股票停牌/漂移走现成 stock_bias（mode='suspend' / drift_bp），行情走 utils/market.quote，全站同价；
     休市开关同步现成 s2_sw_market（stock2 交易开关），公告存 site_settings；
   - 彩票开奖结算复用 features29.adminDraw（按录入号码真实匹配、奖池封顶、写 lottery_draws），
     本文件另建 ops_lottery_draws 存证（操作人/时间/哈希链）。中奖奖金仍由用户在彩票页领取（现成流程扣税）。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { auth } = require('../middleware/auth');
const { writeLog } = require('../utils/admin-log');
const wallet = require('./wallet');
const credit = require('../utils/credit');
const market = require('../utils/market');

const now = () => Date.now();
const DAY = 86400000;
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) });
const err = (res, status, msg) => res.status(status).json({ code: status, msg });
const yuan = c => Math.round(Number(c || 0)) / 100;
const intOf = (v, dft) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : (dft || 0); };
const strOf = (v, max) => String(v == null ? '' : v).slice(0, max || 200);
/* 金额入参兼容：*_cents / *Cents 为分；无后缀同名字段按元换算 */
function centsOf(body, snake, camel, yuanKey) {
  if (body[snake] != null) return intOf(body[snake]);
  if (camel && body[camel] != null) return intOf(body[camel]);
  if (yuanKey && body[yuanKey] != null) return Math.round(Number(body[yuanKey]) * 100) || 0;
  return null;
}
function pageOf(req, def = 20) {
  const p = parseInt(req.query.page || '1', 10), s = parseInt(req.query.pageSize || req.query.size || String(def), 10);
  return { page: Number.isFinite(p) ? Math.max(1, p) : 1, size: Number.isFinite(s) ? Math.min(200, Math.max(1, s)) : def };
}
function getSetting(key, def) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r ? r.value : def; } catch { return def; }
}
function setSetting(key, value) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
const tableExists = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
const audit = (req, action, tt, tid, detail) => { try { writeLog(req.admin && req.admin.id, action, tt, tid || 0, detail || {}, req.ip || ''); } catch {} };
function needPerm(...perms) {
  return (req, res, next) => {
    if (req.admin && (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p)))) return next();
    return err(res, 403, permDeniedMsg(perms[0]));
  };
}
function notifyUser(uid, title, content) {
  const text = title ? ('[' + title + '] ' + content) : String(content || '');
  try { db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,'text',?,?)").run(uid, text.slice(0, 1000), now()); } catch {}
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text.slice(0, 500), now()); } catch {}
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + uid).emit('broadcast', { text: '系统通知：' + text.slice(0, 200), at: now() });
  } catch {}
}
/* 成长等级（与 features29.levelInfo 同口径：cum(n)=25n(n+1)，0-100 级；本地复刻避免跨路由循环 require） */
function levelOfGrowth(growth) {
  growth = Math.max(0, intOf(growth));
  let level = Math.max(0, Math.min(100, Math.floor((Math.sqrt(1 + 0.16 * growth) - 1) / 2)));
  while (level < 100 && 25 * (level + 1) * (level + 2) <= growth) level++;
  while (level > 0 && 25 * level * (level + 1) > growth) level--;
  return level;
}
const parseJson = (s, dft) => { try { const v = JSON.parse(s || ''); return v && typeof v === 'object' ? v : dft; } catch { return dft; } };

/* ================= 建表（只加不改） ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS ops_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'festival', reward_desc TEXT DEFAULT '',
  reward_cents INTEGER NOT NULL DEFAULT 0, starts_at INTEGER NOT NULL DEFAULT 0,
  ends_at INTEGER NOT NULL DEFAULT 0, min_level INTEGER NOT NULL DEFAULT 0,
  min_days INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
  config TEXT DEFAULT '{}', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_activity_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT, activity_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  reward_cents INTEGER NOT NULL DEFAULT 0, rank_no INTEGER DEFAULT 0, detail TEXT DEFAULT '',
  created_at INTEGER NOT NULL, UNIQUE(activity_id, user_id));
CREATE INDEX IF NOT EXISTS idx_ops_claims_act ON ops_activity_claims(activity_id, id);
CREATE TABLE IF NOT EXISTS ops_coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'coupon', amount_cents INTEGER NOT NULL DEFAULT 0,
  min_spend_cents INTEGER NOT NULL DEFAULT 0, total_qty INTEGER NOT NULL DEFAULT 0,
  issued_qty INTEGER NOT NULL DEFAULT 0, valid_days INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'active', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_coupon_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT, coupon_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'unused', granted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0, used_at INTEGER DEFAULT 0, used_ref TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_ops_grants_user ON ops_coupon_grants(user_id, status, id);
CREATE INDEX IF NOT EXISTS idx_ops_grants_coupon ON ops_coupon_grants(coupon_id, status);
CREATE TABLE IF NOT EXISTS ops_loan_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, loan_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  note TEXT DEFAULT '', admin_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_collections_loan ON ops_loan_collections(loan_id, id);
CREATE TABLE IF NOT EXISTS ops_stock_controls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, action TEXT NOT NULL,
  detail TEXT DEFAULT '{}', admin_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_stock_controls ON ops_stock_controls(id DESC);
CREATE TABLE IF NOT EXISTS ops_lottery_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'daletou',
  numbers TEXT DEFAULT '{}', hash TEXT DEFAULT '', prev_hash TEXT DEFAULT '',
  admin_id INTEGER DEFAULT 0, settled_tickets INTEGER DEFAULT 0, winners INTEGER DEFAULT 0,
  paid_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_lottery_draws ON ops_lottery_draws(type, issue, id);
`);
/* stock_bias 控盘列（stock2 也会加；这里幂等补齐，保证本文件单独挂载时停牌可用） */
for (const [c, def] of [['mode', "TEXT DEFAULT ''"], ['fixed_cents', 'INTEGER DEFAULT 0']]) {
  try { db.prepare(`ALTER TABLE stock_bias ADD COLUMN ${c} ${def}`).run(); } catch {}
}

const adminRouter = express.Router();
adminRouter.use(adminAuth);
const userRouter = express.Router();
userRouter.use('/ops4', auth);

/* ================= 1. 活动运营中心 ================= */
const ACT_KINDS = ['checkin', 'invite', 'festival', 'leaderboard'];
const ACT_STATUS = ['draft', 'active', 'off'];
function activityOut(r, extra) {
  const cfg = parseJson(r.config, {});
  return {
    id: r.id, title: r.title, kind: r.kind, reward_desc: r.reward_desc || '',
    reward_cents: r.reward_cents, rewardCents: r.reward_cents, reward_yuan: yuan(r.reward_cents),
    starts_at: r.starts_at, ends_at: r.ends_at, min_level: r.min_level, min_days: r.min_days,
    status: r.status, config: cfg, created_by: r.created_by, created_at: r.created_at, ...(extra || {}),
  };
}
function activityInput(body, base) {
  const b = body || {}, o = base ? { ...base } : {};
  if (b.title != null) o.title = strOf(b.title, 100).trim();
  if (b.kind != null) o.kind = ACT_KINDS.includes(b.kind) ? b.kind : null;
  if (b.reward_desc != null || b.rewardDesc != null) o.reward_desc = strOf(b.reward_desc != null ? b.reward_desc : b.rewardDesc, 300);
  const rc = centsOf(b, 'reward_cents', 'rewardCents', 'reward');
  if (rc != null) o.reward_cents = Math.max(0, rc);
  for (const [k, camel] of [['starts_at', 'startsAt'], ['ends_at', 'endsAt'], ['min_level', 'minLevel'], ['min_days', 'minDays']]) {
    const v = b[k] != null ? b[k] : b[camel];
    if (v != null) o[k] = Math.max(0, intOf(v));
  }
  if (b.status != null) o.status = ACT_STATUS.includes(b.status) ? b.status : null;
  if (b.config != null) o.config = typeof b.config === 'string' ? b.config : JSON.stringify(b.config || {});
  return o;
}
const actRead = needPerm('announce');
const actWrite = needPerm('announce'); /* 写去 siteset 兜底，站长恒放行 */

adminRouter.get('/activities', actRead, (req, res) => {
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.status) { where.push('a.status=?'); params.push(String(req.query.status)); }
  if (req.query.kind) { where.push('a.kind=?'); params.push(String(req.query.kind)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_activities a ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT a.*,
      (SELECT COUNT(*) FROM ops_activity_claims c WHERE c.activity_id=a.id) claim_count,
      (SELECT COALESCE(SUM(reward_cents),0) FROM ops_activity_claims c WHERE c.activity_id=a.id) paid_cents
    FROM ops_activities a ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, {
    total, page, size,
    items: rows.map(r => activityOut(r, {
      claim_count: r.claim_count, participants: r.claim_count,
      paid_cents: r.paid_cents, paidCents: r.paid_cents, paid_yuan: yuan(r.paid_cents),
    })),
  });
});
adminRouter.post('/activities', actWrite, (req, res) => {
  const o = activityInput(req.body, {
    title: '', kind: 'festival', reward_desc: '', reward_cents: 0, starts_at: 0, ends_at: 0,
    min_level: 0, min_days: 0, status: 'draft', config: '{}',
  });
  if (!o.title) return err(res, 400, '活动标题必填');
  if (!o.kind) return err(res, 400, '活动类型不对（checkin/invite/festival/leaderboard）');
  if (!o.status) return err(res, 400, '状态不对（draft/active/off）');
  if (o.ends_at && o.starts_at && o.ends_at <= o.starts_at) return err(res, 400, '结束时间须晚于开始时间');
  const info = db.prepare(`INSERT INTO ops_activities(title,kind,reward_desc,reward_cents,starts_at,ends_at,min_level,min_days,status,config,created_by,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(o.title, o.kind, o.reward_desc, o.reward_cents, o.starts_at, o.ends_at,
    o.min_level, o.min_days, o.status, o.config, req.admin.id, now());
  const row = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(Number(info.lastInsertRowid));
  audit(req, 'ops4_activity_create', 'ops_activity', row.id, { title: row.title, kind: row.kind, reward_cents: row.reward_cents, status: row.status });
  ok(res, { item: activityOut(row) });
});
adminRouter.put('/activities/:id', actWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '活动不存在');
  const o = activityInput(req.body, cur);
  if (!o.title) return err(res, 400, '活动标题必填');
  if (!o.kind) return err(res, 400, '活动类型不对（checkin/invite/festival/leaderboard）');
  if (!o.status) return err(res, 400, '状态不对（draft/active/off）');
  if (o.ends_at && o.starts_at && o.ends_at <= o.starts_at) return err(res, 400, '结束时间须晚于开始时间');
  db.prepare(`UPDATE ops_activities SET title=?,kind=?,reward_desc=?,reward_cents=?,starts_at=?,ends_at=?,min_level=?,min_days=?,status=?,config=? WHERE id=?`)
    .run(o.title, o.kind, o.reward_desc, o.reward_cents, o.starts_at, o.ends_at, o.min_level, o.min_days, o.status, o.config, cur.id);
  const row = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(cur.id);
  audit(req, 'ops4_activity_update', 'ops_activity', row.id, { title: row.title, kind: row.kind, reward_cents: row.reward_cents, status: row.status });
  ok(res, { item: activityOut(row) });
});
adminRouter.delete('/activities/:id', actWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '活动不存在');
  const claims = db.prepare('SELECT COUNT(*) c FROM ops_activity_claims WHERE activity_id=?').get(cur.id).c;
  db.prepare('DELETE FROM ops_activities WHERE id=?').run(cur.id);
  /* 领取记录保留作发放凭证，不随活动删除（防删活动抹账） */
  audit(req, 'ops4_activity_delete', 'ops_activity', cur.id, { title: cur.title, claims_kept: claims });
  ok(res, { deleted: true, id: cur.id, claims_kept: claims });
});

/* 排行榜计分：config.metric = growth(默认,成长值) / checkin(活动窗内签到次数) /
   messages(活动窗内发私聊条数) / invite(经本人邀请码注册人数，需 ops3 的 register_sources) */
function leaderboardScores(act) {
  const cfg = parseJson(act.config, {});
  const metric = ['growth', 'checkin', 'messages', 'invite'].includes(cfg.metric) ? cfg.metric : 'growth';
  const from = act.starts_at || 0, to = act.ends_at || now();
  let rows = [];
  try {
    if (metric === 'growth') {
      rows = db.prepare("SELECT id user_id, username, COALESCE(growth_value,0) score FROM users WHERE status='active'").all();
    } else if (metric === 'checkin') {
      rows = db.prepare(`SELECT u.id user_id, u.username, COUNT(c.id) score FROM users u
        LEFT JOIN checkins c ON c.user_id=u.id AND c.created_at>=? AND c.created_at<=?
        WHERE u.status='active' GROUP BY u.id`).all(from, to);
    } else if (metric === 'messages') {
      rows = db.prepare(`SELECT u.id user_id, u.username, COUNT(m.id) score FROM users u
        LEFT JOIN messages m ON m.from_id=u.id AND m.created_at>=? AND m.created_at<=?
        WHERE u.status='active' GROUP BY u.id`).all(from, to);
    } else if (tableExists('register_sources')) {
      rows = db.prepare(`SELECT u.id user_id, u.username, COUNT(r.user_id) score FROM users u
        LEFT JOIN invite_codes ic ON ic.created_by=u.id
        LEFT JOIN register_sources r ON r.invite_code=ic.code AND r.created_at>=? AND r.created_at<=?
        WHERE u.status='active' GROUP BY u.id`).all(from, to);
    } else {
      rows = db.prepare("SELECT id user_id, username, COALESCE(growth_value,0) score FROM users WHERE status='active'").all();
    }
  } catch { rows = []; }
  rows.sort((a, b) => (b.score - a.score) || (a.user_id - b.user_id));
  return { metric, rows };
}
function userGate(act, uid) {
  const u = db.prepare('SELECT id, created_at, COALESCE(growth_value,0) growth_value FROM users WHERE id=?').get(uid);
  if (!u) return { ok: false, msg: '账号不存在' };
  const level = levelOfGrowth(u.growth_value);
  const days = u.created_at ? Math.floor((now() - u.created_at) / DAY) : 0;
  if (act.min_level > 0 && level < act.min_level) return { ok: false, msg: `等级不足：需 Lv.${act.min_level}，你当前 Lv.${level}`, level, days };
  if (act.min_days > 0 && days < act.min_days) return { ok: false, msg: `注册天数不足：需满 ${act.min_days} 天，你已注册 ${days} 天`, level, days };
  return { ok: true, level, days, user: u };
}
userRouter.get('/ops4/activities', (req, res) => {
  const t = now();
  const rows = db.prepare(`SELECT a.*,
      (SELECT COUNT(*) FROM ops_activity_claims c WHERE c.activity_id=a.id AND c.user_id=?) claimed,
      (SELECT COUNT(*) FROM ops_activity_claims c WHERE c.activity_id=a.id) claim_count
    FROM ops_activities a WHERE a.status='active'
      AND (a.starts_at=0 OR a.starts_at<=?) AND (a.ends_at=0 OR a.ends_at>=?)
    ORDER BY a.id DESC LIMIT 100`).all(req.userId, t, t);
  const items = rows.map(r => {
    const gate = userGate(r, req.userId);
    const extra = { claimed: !!r.claimed, claim_count: r.claim_count, eligible: gate.ok, my_level: gate.level, my_days: gate.days };
    if (!gate.ok) extra.ineligible_reason = gate.msg;
    if (r.kind === 'leaderboard') {
      const { metric, rows: board } = leaderboardScores(r);
      const idx = board.findIndex(x => x.user_id === req.userId);
      extra.metric = metric;
      extra.my_rank = idx >= 0 ? idx + 1 : 0;
      extra.my_score = idx >= 0 ? board[idx].score : 0;
      extra.top = board.slice(0, 10).map((x, i) => ({ rank: i + 1, user_id: x.user_id, username: x.username, score: x.score }));
    }
    return activityOut(r, extra);
  });
  ok(res, { items, total: items.length });
});
userRouter.post('/ops4/activities/:id/claim', (req, res) => {
  const act = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(intOf(req.params.id));
  if (!act) return err(res, 404, '活动不存在');
  const t = now();
  if (act.status !== 'active') return err(res, 400, '活动未开启或已下线');
  if (act.starts_at && t < act.starts_at) return err(res, 400, '活动还没开始');
  if (act.ends_at && t > act.ends_at) return err(res, 400, '活动已结束');
  const gate = userGate(act, req.userId);
  if (!gate.ok) return err(res, 403, gate.msg);
  if (db.prepare('SELECT id FROM ops_activity_claims WHERE activity_id=? AND user_id=?').get(act.id, req.userId)) {
    return err(res, 409, '你已领取过该活动奖励');
  }
  const cfg = parseJson(act.config, {});
  let reward = act.reward_cents, rankNo = 0, detail = '';
  if (act.kind === 'checkin' && intOf(cfg.minCheckins) > 0) {
    const c = db.prepare('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND created_at>=? AND created_at<=?')
      .get(req.userId, act.starts_at || 0, act.ends_at || t).c;
    if (c < intOf(cfg.minCheckins)) return err(res, 403, `签到次数不足：需 ${intOf(cfg.minCheckins)} 次，活动期内你已签到 ${c} 次`);
    detail = 'checkins=' + c;
  }
  if (act.kind === 'invite' && intOf(cfg.minInvites) > 0) {
    let c = 0;
    if (tableExists('register_sources')) {
      c = db.prepare(`SELECT COUNT(*) c FROM register_sources r JOIN invite_codes ic ON ic.code=r.invite_code
        WHERE ic.created_by=? AND r.created_at>=? AND r.created_at<=?`).get(req.userId, act.starts_at || 0, act.ends_at || t).c;
    }
    if (c < intOf(cfg.minInvites)) return err(res, 403, `邀请人数不足：需 ${intOf(cfg.minInvites)} 人，你已邀请 ${c} 人`);
    detail = 'invites=' + c;
  }
  if (act.kind === 'leaderboard') {
    const { metric, rows: board } = leaderboardScores(act);
    const idx = board.findIndex(x => x.user_id === req.userId);
    rankNo = idx >= 0 ? idx + 1 : 0;
    const score = idx >= 0 ? board[idx].score : 0;
    const topN = Math.max(1, intOf(cfg.topN, 10));
    const byRank = cfg.prizeCentsByRank || {};
    reward = byRank[rankNo] != null ? Math.max(0, intOf(byRank[rankNo])) : act.reward_cents;
    detail = `metric=${metric} score=${score} rank=${rankNo}`;
    if (!rankNo || rankNo > topN) {
      /* 未进奖励名次：只返回排名不发奖、不落领取记录，排名提升后可再来领 */
      return ok(res, {
        claimed: false, rank: rankNo, my_rank: rankNo, score, metric, topN,
        reward_cents: 0, rewardCents: 0,
        msg: rankNo ? `你当前第 ${rankNo} 名，前 ${topN} 名可领奖` : '暂无排名数据',
        top: board.slice(0, 10).map((x, i) => ({ rank: i + 1, user_id: x.user_id, username: x.username, score: x.score })),
      });
    }
  }
  let claimId;
  try {
    const info = db.prepare('INSERT INTO ops_activity_claims(activity_id,user_id,reward_cents,rank_no,detail,created_at) VALUES (?,?,?,?,?,?)')
      .run(act.id, req.userId, reward, rankNo, detail, t);
    claimId = Number(info.lastInsertRowid);
  } catch { return err(res, 409, '你已领取过该活动奖励'); }
  if (reward > 0) {
    try {
      wallet.credit(req.userId, reward, 'activity_reward', 0, 'ops_activity:' + act.id, '活动奖励：' + act.title);
    } catch (e) {
      try { db.prepare('DELETE FROM ops_activity_claims WHERE id=?').run(claimId); } catch {}
      return err(res, 500, '奖励入账失败，请稍后重试');
    }
  }
  ok(res, {
    claimed: true, claim_id: claimId, activity_id: act.id, rank: rankNo, my_rank: rankNo,
    reward_cents: reward, rewardCents: reward, reward_yuan: yuan(reward),
    balance_cents: wallet.walletOf(req.userId).balance_cents,
  });
});

/* ================= 2. 优惠券 / 奖励包 ================= */
const couponRead = needPerm('wallet');
const couponWrite = needPerm('wallet');
function couponOut(r, extra) {
  return {
    id: r.id, title: r.title, kind: r.kind,
    amount_cents: r.amount_cents, amountCents: r.amount_cents, amount_yuan: yuan(r.amount_cents),
    min_spend_cents: r.min_spend_cents, minSpendCents: r.min_spend_cents, min_spend_yuan: yuan(r.min_spend_cents),
    total_qty: r.total_qty, issued_qty: r.issued_qty,
    remaining_qty: r.total_qty > 0 ? Math.max(0, r.total_qty - r.issued_qty) : null, /* total_qty=0 表示不限量 */
    valid_days: r.valid_days, status: r.status, created_by: r.created_by, created_at: r.created_at, ...(extra || {}),
  };
}
function expireCoupons() {
  const info = db.prepare("UPDATE ops_coupon_grants SET status='expired' WHERE status='unused' AND expires_at>0 AND expires_at<?").run(now());
  return Number(info.changes || 0);
}
adminRouter.get('/coupons', couponRead, (req, res) => {
  expireCoupons();
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.status) { where.push('c.status=?'); params.push(String(req.query.status)); }
  if (req.query.kind) { where.push('c.kind=?'); params.push(String(req.query.kind)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_coupons c ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT c.*,
      (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id) grant_count,
      (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id AND g.status='used') used_count,
      (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id AND g.status='expired') expired_count,
      (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id AND g.status='unused') unused_count
    FROM ops_coupons c ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, {
    total, page, size,
    items: rows.map(r => couponOut(r, {
      grant_count: r.grant_count, used_count: r.used_count,
      expired_count: r.expired_count, unused_count: r.unused_count,
    })),
  });
});
adminRouter.post('/coupons', couponWrite, (req, res) => {
  const b = req.body || {};
  const title = strOf(b.title, 100).trim();
  if (!title) return err(res, 400, '券名必填');
  const kind = b.kind == null ? 'coupon' : (['coupon', 'trial'].includes(b.kind) ? b.kind : null);
  if (!kind) return err(res, 400, '类型不对（coupon/trial）');
  const amount = centsOf(b, 'amount_cents', 'amountCents', 'amount');
  if (amount == null || amount <= 0) return err(res, 400, '券面额须大于 0');
  const minSpend = Math.max(0, centsOf(b, 'min_spend_cents', 'minSpendCents', 'min_spend') || 0);
  const totalQty = Math.max(0, intOf(b.total_qty != null ? b.total_qty : b.totalQty));
  const validDays = Math.max(1, intOf(b.valid_days != null ? b.valid_days : b.validDays, 30));
  const status = b.status == null ? 'active' : (['active', 'off'].includes(b.status) ? b.status : null);
  if (!status) return err(res, 400, '状态不对（active/off）');
  const info = db.prepare(`INSERT INTO ops_coupons(title,kind,amount_cents,min_spend_cents,total_qty,issued_qty,valid_days,status,created_by,created_at)
    VALUES (?,?,?,?,?,0,?,?,?,?)`).run(title, kind, amount, minSpend, totalQty, validDays, status, req.admin.id, now());
  const row = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(Number(info.lastInsertRowid));
  audit(req, 'ops4_coupon_create', 'ops_coupon', row.id, { title, kind, amount_cents: amount, total_qty: totalQty });
  ok(res, { item: couponOut(row) });
});
adminRouter.post('/coupons/:id/grant', couponWrite, (req, res) => {
  const coupon = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(intOf(req.params.id));
  if (!coupon) return err(res, 404, '优惠券不存在');
  if (coupon.status !== 'active') return err(res, 400, '该券已下线，不能发放');
  const b = req.body || {};
  let ids;
  if (b.all === true || b.all === 1 || b.all === '1') {
    ids = db.prepare("SELECT id FROM users WHERE status='active' ORDER BY id LIMIT 20000").all().map(r => r.id);
  } else {
    ids = [...new Set((Array.isArray(b.userIds) ? b.userIds : (Array.isArray(b.user_ids) ? b.user_ids : []))
      .map(Number).filter(x => x > 0))];
  }
  if (!ids.length) return err(res, 400, '请提供 userIds 数组或 all:true');
  const exist = new Set(db.prepare("SELECT id FROM users WHERE status='active'").all().map(r => r.id));
  const targets = ids.filter(id => exist.has(id));
  const invalid = ids.length - targets.length;
  const remaining = coupon.total_qty > 0 ? Math.max(0, coupon.total_qty - coupon.issued_qty) : Infinity;
  if (remaining <= 0) return err(res, 409, '该券库存已发完');
  const toGrant = targets.slice(0, remaining === Infinity ? targets.length : remaining);
  const skippedStock = targets.length - toGrant.length;
  const t = now(), expiresAt = t + coupon.valid_days * DAY;
  const ins = db.prepare('INSERT INTO ops_coupon_grants(coupon_id,user_id,status,granted_at,expires_at) VALUES (?,?,\'unused\',?,?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    toGrant.forEach(uid => ins.run(coupon.id, uid, t, expiresAt));
    db.prepare('UPDATE ops_coupons SET issued_qty=issued_qty+? WHERE id=?').run(toGrant.length, coupon.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return err(res, 500, '发放失败：' + e.message); }
  toGrant.forEach(uid => notifyUser(uid, '优惠券到账',
    `你收到一张「${coupon.title}」（${coupon.kind === 'trial' ? '体验奖励包' : '优惠券'} ¥${yuan(coupon.amount_cents)}` +
    `${coupon.min_spend_cents ? '，满 ¥' + yuan(coupon.min_spend_cents) + ' 可用' : ''}），有效期至 ${new Date(expiresAt).toLocaleDateString('zh-CN')}，在「我的优惠券」使用。`));
  audit(req, 'ops4_coupon_grant', 'ops_coupon', coupon.id,
    { granted: toGrant.length, skipped_stock: skippedStock, invalid, all: !!b.all });
  ok(res, {
    coupon_id: coupon.id, granted: toGrant.length, skipped_stock: skippedStock, invalid,
    issued_qty: coupon.issued_qty + toGrant.length,
    remaining_qty: coupon.total_qty > 0 ? Math.max(0, coupon.total_qty - coupon.issued_qty - toGrant.length) : null,
  });
});
adminRouter.post('/coupons/recycle-expired', couponWrite, (req, res) => {
  const recycled = expireCoupons();
  audit(req, 'ops4_coupon_recycle_expired', 'ops_coupon', 0, { recycled });
  ok(res, { recycled });
});
adminRouter.get('/coupons/grants', couponRead, (req, res) => {
  expireCoupons();
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.coupon_id || req.query.couponId) { where.push('g.coupon_id=?'); params.push(intOf(req.query.coupon_id || req.query.couponId)); }
  if (req.query.user_id || req.query.userId) { where.push('g.user_id=?'); params.push(intOf(req.query.user_id || req.query.userId)); }
  if (req.query.status) { where.push('g.status=?'); params.push(String(req.query.status)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_coupon_grants g ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT g.*, c.title coupon_title, c.kind coupon_kind, c.amount_cents, c.min_spend_cents, u.username
    FROM ops_coupon_grants g LEFT JOIN ops_coupons c ON c.id=g.coupon_id LEFT JOIN users u ON u.id=g.user_id
    ${w} ORDER BY g.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, {
    total, page, size,
    items: rows.map(r => ({ ...r, amountCents: r.amount_cents, amount_yuan: yuan(r.amount_cents) })),
  });
});
userRouter.get('/ops4/coupons/mine', (req, res) => {
  expireCoupons();
  const where = ['g.user_id=?'], params = [req.userId];
  if (req.query.status) { where.push('g.status=?'); params.push(String(req.query.status)); }
  const rows = db.prepare(`SELECT g.*, c.title, c.kind, c.amount_cents, c.min_spend_cents, c.valid_days
    FROM ops_coupon_grants g JOIN ops_coupons c ON c.id=g.coupon_id
    WHERE ${where.join(' AND ')} ORDER BY (g.status='unused') DESC, g.id DESC LIMIT 200`).all(...params);
  const items = rows.map(r => ({
    grant_id: r.id, id: r.id, coupon_id: r.coupon_id, title: r.title, kind: r.kind, status: r.status,
    amount_cents: r.amount_cents, amountCents: r.amount_cents, amount_yuan: yuan(r.amount_cents),
    min_spend_cents: r.min_spend_cents, minSpendCents: r.min_spend_cents, min_spend_yuan: yuan(r.min_spend_cents),
    granted_at: r.granted_at, expires_at: r.expires_at, used_at: r.used_at, used_ref: r.used_ref || '',
  }));
  ok(res, { items, total: items.length, unused_count: items.filter(i => i.status === 'unused').length });
});
userRouter.post('/ops4/coupons/:grantId/use', (req, res) => {
  const grantId = intOf(req.params.grantId);
  const amountCents = centsOf(req.body || {}, 'amount_cents', 'amountCents', 'amount');
  if (amountCents == null || amountCents <= 0) return err(res, 400, '请提供订单金额 amountCents（分）');
  expireCoupons();
  const g = db.prepare(`SELECT g.*, c.title, c.amount_cents coupon_amount, c.min_spend_cents
    FROM ops_coupon_grants g JOIN ops_coupons c ON c.id=g.coupon_id WHERE g.id=?`).get(grantId);
  if (!g || g.user_id !== req.userId) return err(res, 404, '优惠券不存在');
  if (g.status === 'used') return err(res, 409, '该券已使用');
  if (g.status === 'expired' || (g.expires_at && g.expires_at < now())) return err(res, 409, '该券已过期');
  if (g.status !== 'unused') return err(res, 409, '该券当前不可用（' + g.status + '）');
  if (amountCents < g.min_spend_cents) {
    return err(res, 400, `未达到使用门槛：订单需满 ¥${yuan(g.min_spend_cents)}，本次 ¥${yuan(amountCents)}`);
  }
  /* v1.18.9 审计修复：核销须绑定真实消费流水——ref 须为本人一笔已扣款流水号/引用，
     金额覆盖订单额且未被其他券用过，杜绝传假订单金额造币 */
  const refIn = strOf((req.body || {}).ref || (req.body || {}).orderRef || '', 100);
  if (!refIn) return err(res, 400, '请提供真实订单流水 ref 后再核销优惠券');
  const spend = db.prepare(`SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns
    WHERE user_id=? AND amount_cents<0 AND type NOT IN ('coupon_cashback') AND (ref=? OR CAST(id AS TEXT)=?)`)
    .get(req.userId, refIn, refIn).s;
  if (spend < amountCents) return err(res, 400, '未找到覆盖订单金额的真实消费流水，无法核销');
  if (db.prepare("SELECT COUNT(*) c FROM ops_coupon_grants WHERE used_ref=? AND status='used'").get(refIn).c)
    return err(res, 409, '该订单流水已核销过优惠券');
  const discount = Math.min(g.coupon_amount, amountCents);
  const upd = db.prepare("UPDATE ops_coupon_grants SET status='used', used_at=?, used_ref=? WHERE id=? AND status='unused'")
    .run(now(), strOf((req.body || {}).ref || (req.body || {}).orderRef || '', 100), grantId);
  if (!upd.changes) return err(res, 409, '该券已被使用');
  try {
    wallet.credit(req.userId, discount, 'coupon_cashback', 0, 'ops_coupon_grant:' + grantId, '优惠券抵扣返现：' + g.title);
  } catch (e) {
    try { db.prepare("UPDATE ops_coupon_grants SET status='unused', used_at=0 WHERE id=?").run(grantId); } catch {}
    return err(res, 500, '抵扣入账失败，请稍后重试');
  }
  ok(res, {
    grant_id: grantId, discount_cents: discount, discountCents: discount, discount_yuan: yuan(discount),
    pay_cents: amountCents - discount, payCents: amountCents - discount,
    balance_cents: wallet.walletOf(req.userId).balance_cents,
  });
});

/* ================= 3. 贷款风控仪表盘 =================
   现有 loans(id,user_id,principal_cents,repaid_cents,status[active/overdue/repaid],
   borrowed_at,due_at,overdue_days,rate_bp,term_days)；信用分 users.credit_score。 */
const loanRead = needPerm('dashboard', 'wallet');
const loanWrite = needPerm('wallet');
const overdueWhere = "(l.status='overdue' OR (l.status='active' AND l.due_at<?))";
function loanOut(l, t) {
  const owed = credit.owedCents(l, t);
  const overdueDays = l.due_at && t > l.due_at ? Math.floor((t - l.due_at) / DAY) : 0;
  return {
    id: l.id, loan_id: l.id, user_id: l.user_id, username: l.username || '', account: l.account || '',
    principal_cents: l.principal_cents, principalCents: l.principal_cents, principal_yuan: yuan(l.principal_cents),
    repaid_cents: l.repaid_cents || 0, owed_cents: owed, owedCents: owed, owed_yuan: yuan(owed),
    status: l.status, borrowed_at: l.borrowed_at, due_at: l.due_at,
    overdue_days: overdueDays, credit_score: l.credit_score == null ? 500 : l.credit_score,
    loan_frozen: l.loan_frozen || 0,
  };
}
adminRouter.get('/loan-risk/overview', loanRead, (req, res) => {
  const t = now();
  const open = db.prepare(`SELECT l.*, u.username, u.account, u.credit_score, u.loan_frozen
    FROM loans l LEFT JOIN users u ON u.id=l.user_id WHERE l.status IN ('active','overdue')`).all();
  let totalOwed = 0, overdueCount = 0, overdueOwed = 0, badCount = 0, badOwed = 0, activeCount = 0;
  const overdueUsers = new Set();
  for (const l of open) {
    const owed = credit.owedCents(l, t);
    totalOwed += owed;
    const isOverdue = l.status === 'overdue' || l.due_at < t;
    if (isOverdue && owed > 0) {
      overdueCount++; overdueOwed += owed; overdueUsers.add(l.user_id);
      if (t - l.due_at > 90 * DAY) { badCount++; badOwed += owed; }
    } else activeCount++;
  }
  const buckets = [
    { label: '<300', min: -1, max: 299 }, { label: '300-399', min: 300, max: 399 },
    { label: '400-499', min: 400, max: 499 }, { label: '500-599', min: 500, max: 599 },
    { label: '600-699', min: 600, max: 699 }, { label: '700+', min: 700, max: 100000 },
  ].map(bk => ({
    ...bk,
    count: db.prepare("SELECT COUNT(*) c FROM users WHERE status='active' AND COALESCE(credit_score,500)>? AND COALESCE(credit_score,500)<=?")
      .get(bk.min, bk.max).c,
  }));
  const repaid = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(principal_cents),0) p FROM loans WHERE status='repaid'").get();
  ok(res, {
    open_count: open.length, active_count: activeCount,
    total_owed_cents: totalOwed, totalOwedCents: totalOwed, total_owed_yuan: yuan(totalOwed),
    overdue_count: overdueCount, overdue_user_count: overdueUsers.size,
    overdue_cents: overdueOwed, overdueCents: overdueOwed, overdue_yuan: yuan(overdueOwed),
    bad_debt_count: badCount, bad_debt_cents: badOwed, badDebtCents: badOwed, bad_debt_yuan: yuan(badOwed),
    repaid_count: repaid.c, repaid_principal_cents: repaid.p,
    credit_distribution: buckets,
  });
});
adminRouter.get('/loan-risk/overdue', loanRead, (req, res) => {
  const t = now();
  const { page, size } = pageOf(req, 50);
  const minDays = Math.max(0, intOf(req.query.min_days != null ? req.query.min_days : req.query.minDays));
  const rowsAll = db.prepare(`SELECT l.*, u.username, u.account, u.credit_score, u.loan_frozen
    FROM loans l LEFT JOIN users u ON u.id=l.user_id
    WHERE ${overdueWhere} ORDER BY l.due_at ASC`).all(t)
    .map(l => loanOut(l, t))
    .filter(l => l.owed_cents > 0 && l.overdue_days >= minDays);
  ok(res, {
    total: rowsAll.length, page, size,
    items: rowsAll.slice((page - 1) * size, page * size),
  });
});
adminRouter.post('/loan-risk/remind', loanWrite, (req, res) => {
  const t = now(), b = req.body || {};
  let loans;
  if (b.allOverdue === true || b.all_overdue === true || b.all === true) {
    loans = db.prepare(`SELECT l.* FROM loans l WHERE ${overdueWhere} ORDER BY l.due_at ASC LIMIT 5000`).all(t);
  } else {
    const ids = [...new Set((Array.isArray(b.loanIds) ? b.loanIds : (Array.isArray(b.loan_ids) ? b.loan_ids : []))
      .map(Number).filter(x => x > 0))];
    if (!ids.length) return err(res, 400, '请提供 loanIds 数组或 allOverdue:true');
    loans = ids.map(id => db.prepare('SELECT * FROM loans WHERE id=?').get(id)).filter(Boolean);
  }
  loans = loans.filter(l => credit.owedCents(l, t) > 0 && l.status !== 'repaid');
  if (!loans.length) return ok(res, { reminded_loans: 0, reminded_users: 0 });
  const byUser = new Map();
  for (const l of loans) {
    if (!byUser.has(l.user_id)) byUser.set(l.user_id, []);
    byUser.get(l.user_id).push(l);
  }
  const insColl = db.prepare('INSERT INTO ops_loan_collections(loan_id,user_id,note,admin_id,created_at) VALUES (?,?,?,?,?)');
  for (const [uid, ls] of byUser) {
    const owed = ls.reduce((a, l) => a + credit.owedCents(l, t), 0);
    const maxDays = Math.max(...ls.map(l => Math.max(0, Math.floor((t - l.due_at) / DAY))));
    notifyUser(uid, '贷款还款提醒',
      `你有 ${ls.length} 笔贷款待还，合计应还 ¥${yuan(owed)}${maxDays > 0 ? `，最长已逾期 ${maxDays} 天` : ''}。请尽快到钱包→贷款还款，逾期将冻结账户并扣信誉分。`);
    ls.forEach(l => insColl.run(l.id, uid, '[批量提醒] 已发送站内还款提醒，应还 ¥' + yuan(credit.owedCents(l, t)), req.admin.id, t));
  }
  audit(req, 'ops4_loan_remind', 'loan', 0, { loans: loans.length, users: byUser.size, all_overdue: !!b.allOverdue });
  ok(res, { reminded_loans: loans.length, reminded_users: byUser.size });
});
adminRouter.get('/loan-risk/collections', loanRead, (req, res) => {
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.loan_id || req.query.loanId) { where.push('c.loan_id=?'); params.push(intOf(req.query.loan_id || req.query.loanId)); }
  if (req.query.user_id || req.query.userId) { where.push('c.user_id=?'); params.push(intOf(req.query.user_id || req.query.userId)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_loan_collections c ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT c.*, u.username, a.username admin_name
    FROM ops_loan_collections c LEFT JOIN users u ON u.id=c.user_id LEFT JOIN users a ON a.id=c.admin_id
    ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, { total, page, size, items: rows });
});
adminRouter.post('/loan-risk/collections', loanWrite, (req, res) => {
  const b = req.body || {};
  const loanId = intOf(b.loanId != null ? b.loanId : b.loan_id);
  const note = strOf(b.note, 500).trim();
  if (!loanId) return err(res, 400, 'loanId 必填');
  if (!note) return err(res, 400, '催收备注必填');
  const loan = db.prepare('SELECT * FROM loans WHERE id=?').get(loanId);
  if (!loan) return err(res, 404, '贷款不存在');
  const info = db.prepare('INSERT INTO ops_loan_collections(loan_id,user_id,note,admin_id,created_at) VALUES (?,?,?,?,?)')
    .run(loanId, loan.user_id, note, req.admin.id, now());
  audit(req, 'ops4_loan_collection_add', 'loan', loanId, { user_id: loan.user_id, note: note.slice(0, 100) });
  ok(res, { item: db.prepare('SELECT * FROM ops_loan_collections WHERE id=?').get(Number(info.lastInsertRowid)) });
});
adminRouter.post('/loan-risk/credit', loanWrite, (req, res) => {
  const b = req.body || {};
  const userId = intOf(b.userId != null ? b.userId : b.user_id);
  const delta = intOf(b.delta);
  const reason = strOf(b.reason || '后台风控调整', 200);
  if (!userId) return err(res, 400, 'userId 必填');
  if (!delta) return err(res, 400, 'delta 不能为 0');
  const u = db.prepare('SELECT id, username FROM users WHERE id=?').get(userId);
  if (!u) return err(res, 404, '用户不存在');
  const before = credit.scoreOf(userId);
  const after = credit.changeScore(userId, delta, '[ops4风控] ' + reason); /* 写 credit_events 并同步信誉冻结线 */
  audit(req, 'ops4_credit_adjust', 'user', userId, { delta, before, after, reason });
  ok(res, { user_id: userId, username: u.username, before, after, score: after, delta: after - before });
});

/* ================= 4. 股票管控台 =================
   现有：market.STOCKS + quote（全站同价）；stock_bias(code,drift_bp,limit_pct,since,mode,fixed_cents)
   控盘；stock_trades(user_id,code_key,side,shares,price_cents,amount_cents,created_at) 交易流水。 */
const stockRead = needPerm('dashboard', 'stock');
const stockWrite = needPerm('stock');
const GOLD = { code: 'GOLD', name: '黄金', market: 'GOLD', sector: '贵金属', base_cents: 61200, real: 1 };
function resolveStock(code) {
  const raw = strOf(code, 40).trim();
  if (!raw) return null;
  if (raw === 'GOLD' || raw === 'GOLD:GOLD') return { stock: GOLD, key: 'GOLD' };
  if (market.byCode[raw]) return { stock: market.byCode[raw], key: raw };
  const found = market.STOCKS.find(s => s.code === raw);
  return found ? { stock: found, key: found.market + ':' + found.code } : null;
}
function stockControlLog(req, code, action, detail) {
  try {
    db.prepare('INSERT INTO ops_stock_controls(code,action,detail,admin_id,created_at) VALUES (?,?,?,?,?)')
      .run(code, action, JSON.stringify(detail || {}), req.admin.id, now());
  } catch {}
  audit(req, 'ops4_stock_' + action, 'stock', 0, { code, ...(detail || {}) });
}
function marketState() {
  const open = getSetting('ops4_stock_market_open', null);
  const openBool = open != null ? open !== '0' : getSetting('s2_sw_market', '1') !== '0';
  return {
    market_open: openBool, open: openBool,
    notice: getSetting('ops4_stock_market_notice', ''),
    notice_at: intOf(getSetting('ops4_stock_market_notice_at', '0')),
  };
}
adminRouter.get('/stock-control/overview', stockRead, (req, res) => {
  const { page, size } = pageOf(req, 50);
  const kw = String(req.query.q || '').toLowerCase(), mkt = String(req.query.market || '');
  let list = market.STOCKS;
  if (mkt) list = list.filter(s => s.market === mkt);
  if (kw) list = list.filter(s => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw));
  const total = list.length;
  const items = list.slice((page - 1) * size, page * size).map(s => {
    const q = market.quote(s);
    const b = db.prepare('SELECT * FROM stock_bias WHERE code=?').get(s.market + ':' + s.code);
    return {
      ...q, key: s.market + ':' + s.code, code_key: s.market + ':' + s.code,
      price_yuan: yuan(q.price_cents), halted: !!q.suspended, suspended: !!q.suspended,
      control: b ? { mode: b.mode || '', drift_bp: b.drift_bp || 0, fixed_cents: b.fixed_cents || 0, since: b.since || 0 } : null,
    };
  });
  const haltedCount = db.prepare("SELECT COUNT(*) c FROM stock_bias WHERE mode='suspend'").get().c;
  const dayStart = now() - (now() % DAY);
  const today = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount_cents),0) a FROM stock_trades WHERE created_at>=?').get(dayStart);
  ok(res, {
    ...marketState(), total, total_stocks: market.STOCKS.length, halted_count: haltedCount,
    page, size, items, today_trades: today.c, today_amount_cents: today.a,
  });
});
adminRouter.post('/stock-control/halt', stockWrite, (req, res) => {
  const b = req.body || {};
  const r = resolveStock(b.code || b.code_key || b.key);
  if (!r) return err(res, 404, '股票不存在（code 可传 A:600519 或裸代码）');
  const halted = b.halted === true || b.halted === 1 || b.halted === '1' || b.halted === 'true';
  const before = market.quote(r.stock);
  if (halted) {
    db.prepare(`INSERT INTO stock_bias(code,drift_bp,limit_pct,since,updated_at,mode,fixed_cents) VALUES (?,0,0,?,?,'suspend',0)
      ON CONFLICT(code) DO UPDATE SET drift_bp=0,since=excluded.since,updated_at=excluded.updated_at,mode='suspend',fixed_cents=0`)
      .run(r.key, now(), now());
  } else {
    const bias = db.prepare('SELECT * FROM stock_bias WHERE code=?').get(r.key);
    if (bias && bias.mode === 'suspend') db.prepare('DELETE FROM stock_bias WHERE code=?').run(r.key);
  }
  const after = market.quote(r.stock);
  stockControlLog(req, r.key, halted ? 'halt' : 'resume', { name: r.stock.name, price_cents: after.price_cents });
  ok(res, { code: r.key, name: r.stock.name, halted, suspended: halted, price_cents: after.price_cents, price_yuan: yuan(after.price_cents), price_before_cents: before.price_cents });
});
adminRouter.get('/stock-control/market', stockRead, (req, res) => ok(res, marketState()));
adminRouter.post('/stock-control/market', stockWrite, (req, res) => {
  const b = req.body || {};
  if (b.open == null && b.notice == null) return err(res, 400, '请提供 open（bool）或 notice');
  if (b.open != null) {
    const open = b.open === true || b.open === 1 || b.open === '1' || b.open === 'true';
    setSetting('ops4_stock_market_open', open ? '1' : '0');
    setSetting('s2_sw_market', open ? '1' : '0'); /* 同步现成交易开关，休市对 stock2 交易真实生效 */
  }
  if (b.notice != null) {
    setSetting('ops4_stock_market_notice', strOf(b.notice, 500));
    setSetting('ops4_stock_market_notice_at', String(now()));
  }
  const state = marketState();
  stockControlLog(req, 'MARKET', state.open ? 'market_open' : 'market_close', { notice: state.notice });
  ok(res, state);
});
adminRouter.post('/stock-control/volatility', stockWrite, (req, res) => {
  const b = req.body || {};
  const r = resolveStock(b.code || b.code_key || b.key);
  if (!r) return err(res, 404, '股票不存在（code 可传 A:600519 或裸代码）');
  const driftPct = Number(b.driftPct != null ? b.driftPct : (b.drift_pct != null ? b.drift_pct : b.pct));
  if (!Number.isFinite(driftPct) || driftPct === 0) return err(res, 400, 'driftPct 必填且不能为 0（如 5 表示 +5%，-3 表示 -3%）');
  const pct = Math.max(-30, Math.min(30, driftPct));
  const before = market.quote(r.stock);
  /* 走现成 drift_bp 漂移：since 回拨 1 天使价格立即移动约 driftPct，之后按日继续同向漂移；
     再次调用覆盖旧漂移，halt/resume 或 stock27 控盘 clear 可解除。涨跌停封顶仍由行情引擎执行。 */
  db.prepare(`INSERT INTO stock_bias(code,drift_bp,limit_pct,since,updated_at,mode,fixed_cents) VALUES (?,?,0,?,?,'',0)
    ON CONFLICT(code) DO UPDATE SET drift_bp=excluded.drift_bp,since=excluded.since,updated_at=excluded.updated_at,mode='',fixed_cents=0`)
    .run(r.key, Math.round(pct * 100), now() - DAY, now());
  const after = market.quote(r.stock);
  stockControlLog(req, r.key, 'volatility', {
    name: r.stock.name, drift_pct: pct, drift_bp: Math.round(pct * 100),
    price_before_cents: before.price_cents, price_after_cents: after.price_cents,
  });
  ok(res, {
    code: r.key, name: r.stock.name, drift_pct: pct, driftPct: pct,
    price_before_cents: before.price_cents, price_cents: after.price_cents, price_yuan: yuan(after.price_cents),
    change_pct: after.change_pct,
  });
});
adminRouter.get('/stock-control/anomalies', stockRead, (req, res) => {
  const t = now();
  const freqHours = Math.max(1, Math.min(72, intOf(req.query.hours, 1)));
  const freqThreshold = Math.max(1, intOf(req.query.freqThreshold != null ? req.query.freqThreshold : req.query.freq_threshold, 20));
  const largeThreshold = Math.max(1, intOf(
    req.query.thresholdCents != null ? req.query.thresholdCents
      : (req.query.threshold_cents != null ? req.query.threshold_cents : getSetting('ops4_stock_large_cents', '10000000'))));
  const largeHours = Math.max(1, Math.min(168, intOf(req.query.largeHours, 24)));
  const highFrequency = db.prepare(`SELECT t.user_id, u.username, COUNT(*) trade_count,
      COALESCE(SUM(t.amount_cents),0) total_cents, MAX(t.created_at) last_at
    FROM stock_trades t LEFT JOIN users u ON u.id=t.user_id
    WHERE t.created_at>=? GROUP BY t.user_id HAVING COUNT(*)>? ORDER BY trade_count DESC LIMIT 100`)
    .all(t - freqHours * 3600000, freqThreshold)
    .map(r => ({ ...r, totalCents: r.total_cents, total_yuan: yuan(r.total_cents) }));
  const largeTrades = db.prepare(`SELECT t.*, u.username FROM stock_trades t LEFT JOIN users u ON u.id=t.user_id
    WHERE t.created_at>=? AND t.amount_cents>? ORDER BY t.amount_cents DESC LIMIT 100`)
    .all(t - largeHours * 3600000, largeThreshold)
    .map(r => ({ ...r, amountCents: r.amount_cents, amount_yuan: yuan(r.amount_cents) }));
  ok(res, {
    high_frequency: highFrequency, highFrequency,
    large_trades: largeTrades, largeTrades,
    freq_hours: freqHours, freq_threshold: freqThreshold,
    threshold_cents: largeThreshold, thresholdCents: largeThreshold, large_hours: largeHours,
  });
});
adminRouter.get('/stock-control/logs', stockRead, (req, res) => {
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.code) { where.push('c.code=?'); params.push(String(req.query.code)); }
  if (req.query.action) { where.push('c.action=?'); params.push(String(req.query.action)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_stock_controls c ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT c.*, a.username admin_name FROM ops_stock_controls c
    LEFT JOIN users a ON a.id=c.admin_id ${w} ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, { total, page, size, items: rows.map(r => ({ ...r, detail: parseJson(r.detail, {}) })) });
});

/* ================= 5. 彩票开奖管理 =================
   现有：lottery_tickets(type,period,numbers,status[pending/won/lost/claimed],tier,prize_cents…)，
   lottery_draws(type,period,numbers,drawn_at)，配置 site_settings.lottery_cfg（奖池 pool_cents）。
   逐票开奖制：购票 +60s 自动结算；本页录入号码 = 对该期全部待开奖票按录入号码真实结算。 */
const lotteryRead = needPerm('dashboard', 'lottery');
const lotteryWrite = needPerm('lottery');
function lotteryCfg() {
  try { return require('./features29').getCfg(); } catch {
    const saved = parseJson(getSetting('lottery_cfg', '{}'), {});
    return { enabled: 1, price_cents: 200, pool_cents: 0, ...saved };
  }
}
function normalizeNumbers(type, numbers) {
  if (Array.isArray(numbers)) {
    const nums = numbers.map(Number);
    if (type === 'daletou' && nums.length === 7) return { front: nums.slice(0, 5), back: nums.slice(5) };
    if (type === 'shuangseqiu' && nums.length === 7) return { red: nums.slice(0, 6), blue: nums.slice(6) };
    return null;
  }
  if (numbers && typeof numbers === 'object') {
    if (type === 'daletou' && numbers.front && numbers.back) return { front: numbers.front, back: numbers.back };
    if (type === 'shuangseqiu' && numbers.red && numbers.blue) {
      return { red: numbers.red, blue: Array.isArray(numbers.blue) ? numbers.blue : [numbers.blue] };
    }
  }
  return null;
}
adminRouter.get('/lottery-admin/overview', lotteryRead, (req, res) => {
  const cfg = lotteryCfg();
  const hasTickets = tableExists('lottery_tickets');
  const pending = hasTickets ? db.prepare(`SELECT type, period, COUNT(*) c FROM lottery_tickets
    WHERE status='pending' GROUP BY type, period ORDER BY period DESC, type LIMIT 20`).all() : [];
  const dayStart = now() - (now() % DAY);
  const today = hasTickets
    ? db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE created_at>=?').get(dayStart).c : 0;
  const pendingClaims = hasTickets
    ? db.prepare("SELECT COUNT(*) c, COALESCE(SUM(prize_cents),0) s FROM lottery_tickets WHERE status='won'").get()
    : { c: 0, s: 0 };
  const recentDraws = db.prepare('SELECT * FROM ops_lottery_draws ORDER BY id DESC LIMIT 10').all()
    .map(r => ({ ...r, numbers: parseJson(r.numbers, {}), paid_yuan: yuan(r.paid_cents) }));
  ok(res, {
    enabled: cfg.enabled, price_cents: cfg.price_cents, price_yuan: yuan(cfg.price_cents),
    pool_cents: cfg.pool_cents, poolCents: cfg.pool_cents, pool_yuan: yuan(cfg.pool_cents),
    max_prize_cents: cfg.max_prize_cents || 0,
    pending_issues: pending, pending_tickets: pending.reduce((a, p) => a + p.c, 0),
    today_tickets: today,
    pending_claims: pendingClaims.c, pending_claim_cents: pendingClaims.s,
    recent_draws: recentDraws,
    note: '逐票开奖制：购票 60 秒后自动结算；录入开奖号码将对该期全部待开奖票按录入号码结算，中奖奖金由用户在彩票页领取（扣税口径不变）。',
  });
});
adminRouter.post('/lottery-admin/draw', lotteryWrite, (req, res) => {
  const b = req.body || {};
  const type = ['daletou', 'shuangseqiu'].includes(b.type) ? b.type : 'daletou';
  const issue = strOf(b.issue != null ? b.issue : b.period, 40).trim();
  if (!issue) return err(res, 400, 'issue（期号）必填');
  const numbers = normalizeNumbers(type, b.numbers);
  if (!numbers) return err(res, 400, type === 'daletou'
    ? 'numbers 格式：{front:[5个1-35],back:[2个1-12]} 或 7 位数组'
    : 'numbers 格式：{red:[6个1-33],blue:[1个1-16]} 或 7 位数组');
  const dup = db.prepare('SELECT id FROM ops_lottery_draws WHERE type=? AND issue=? ORDER BY id DESC LIMIT 1').get(type, issue);
  if (dup && !(b.force === true || b.force === 1)) {
    return err(res, 409, `该期（${type} ${issue}）已录入开奖，如需对剩余待开奖票再次结算请传 force:true`);
  }
  let result;
  try { result = require('./features29').adminDraw(type, numbers, issue); }
  catch (e) { return err(res, 500, '结算失败：' + e.message); }
  if (!result || result.error) return err(res, 400, (result && result.error) || '开奖号码不合法');
  const t = now();
  const prev = db.prepare("SELECT hash FROM ops_lottery_draws WHERE hash!='' ORDER BY id DESC LIMIT 1").get();
  const prevHash = prev && prev.hash ? prev.hash : 'GENESIS';
  const numbersStr = JSON.stringify(result.numbers || numbers);
  const hash = crypto.createHash('sha256')
    .update([prevHash, type, issue, numbersStr, req.admin.id, t].join('|')).digest('hex');
  const settled = result.settled || { tickets: 0, winners: 0, paid_cents: 0 };
  const info = db.prepare(`INSERT INTO ops_lottery_draws(issue,type,numbers,hash,prev_hash,admin_id,settled_tickets,winners,paid_cents,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(issue, type, numbersStr, hash, prevHash, req.admin.id,
    settled.tickets || 0, settled.winners || 0, settled.paid_cents || 0, t);
  audit(req, 'ops4_lottery_draw', 'lottery', Number(info.lastInsertRowid),
    { type, issue, numbers: result.numbers || numbers, settled, hash });
  ok(res, {
    id: Number(info.lastInsertRowid), type, issue, numbers: result.numbers || numbers,
    hash, prev_hash: prevHash, settled_tickets: settled.tickets || 0,
    winners: settled.winners || 0, paid_cents: settled.paid_cents || 0, paid_yuan: yuan(settled.paid_cents || 0),
    pool_cents: result.pool_cents, pool_yuan: yuan(result.pool_cents || 0),
    note: '已按录入号码结算该期全部待开奖票；中奖票状态为 won，用户在彩票页领取奖金（现成扣税流程）。',
  });
});
adminRouter.get('/lottery-admin/draws', lotteryRead, (req, res) => {
  const { page, size } = pageOf(req, 50);
  const where = [], params = [];
  if (req.query.type) { where.push('d.type=?'); params.push(String(req.query.type)); }
  if (req.query.issue) { where.push('d.issue=?'); params.push(String(req.query.issue)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_lottery_draws d ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT d.*, a.username admin_name FROM ops_lottery_draws d
    LEFT JOIN users a ON a.id=d.admin_id ${w} ORDER BY d.id DESC LIMIT ? OFFSET ?`).all(...params, size, (page - 1) * size);
  ok(res, {
    total, page, size,
    items: rows.map(r => ({ ...r, numbers: parseJson(r.numbers, {}), paid_yuan: yuan(r.paid_cents) })),
  });
});
adminRouter.get('/lottery-admin/winners', lotteryRead, (req, res) => {
  let issue = strOf(req.query.issue || req.query.period || '', 40).trim();
  const type = ['daletou', 'shuangseqiu', 'guaguale'].includes(req.query.type) ? req.query.type : '';
  if (!issue) {
    const last = db.prepare('SELECT issue FROM ops_lottery_draws ORDER BY id DESC LIMIT 1').get();
    if (last) issue = last.issue;
  }
  if (!issue) return err(res, 400, '请提供 issue（期号），且尚无开奖记录可默认');
  if (!tableExists('lottery_tickets')) return ok(res, { issue, total: 0, items: [] });
  const where = ["t.period=?", "t.status IN ('won','claimed')"], params = [issue];
  if (type) { where.push('t.type=?'); params.push(type); }
  const rows = db.prepare(`SELECT t.id ticket_id, t.user_id, u.username, u.account, t.type, t.period,
      t.numbers, t.win_numbers, t.tier, t.prize_cents, t.tax_cents, t.status, t.created_at, t.drawn_at, t.claimed_at
    FROM lottery_tickets t LEFT JOIN users u ON u.id=t.user_id
    WHERE ${where.join(' AND ')} ORDER BY t.tier ASC, t.prize_cents DESC, t.id ASC LIMIT 5000`).all(...params);
  const items = rows.map(r => ({
    ...r, numbers: parseJson(r.numbers, {}), win_numbers: r.win_numbers ? parseJson(r.win_numbers, {}) : null,
    prizeCents: r.prize_cents, prize_yuan: yuan(r.prize_cents),
  }));
  if (String(req.query.format || '').toLowerCase() === 'csv') {
    const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = ['ticket_id,user_id,username,account,type,issue,tier,prize_yuan,tax_yuan,status,numbers,win_numbers,drawn_at,claimed_at'];
    for (const r of rows) {
      lines.push([r.ticket_id, r.user_id, esc(r.username), esc(r.account), r.type, esc(r.period), r.tier,
        yuan(r.prize_cents), yuan(r.tax_cents || 0), r.status, esc(r.numbers), esc(r.win_numbers || ''),
        r.drawn_at || '', r.claimed_at || ''].join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lottery-winners-${issue}.csv"`);
    return res.send('﻿' + lines.join('\n'));
  }
  ok(res, {
    issue, type: type || 'all', total: items.length, items,
    total_prize_cents: items.reduce((a, i) => a + i.prize_cents, 0),
    total_prize_yuan: yuan(items.reduce((a, i) => a + i.prize_cents, 0)),
  });
});


/* ================= (v1.14.0) 前端 ops4.js 契约适配层 =================
 * 前端活动/券/贷款/股票/彩票页调用的 toggle/batch/export/列表聚合等路径此前不存在，
 * 以下按前端形状补齐，全部落真实表/真实逻辑（与上方规范接口同源），写操作审计。 */
function sendCsv(res, filename, header, rows) {
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send('﻿' + header.join(',') + '\n' + rows.map(r => r.map(cell).join(',')).join('\n'));
}
const idsOf = b => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(Number).filter(x => x > 0))].slice(0, 500);

/* ---- 活动 toggle/batch/export ---- */
adminRouter.post('/activities/:id/toggle', actWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_activities WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '活动不存在');
  const enabled = (req.body || {}).enabled != null ? !!(req.body || {}).enabled : cur.status !== 'active';
  db.prepare('UPDATE ops_activities SET status=? WHERE id=?').run(enabled ? 'active' : 'off', cur.id);
  audit(req, 'ops4_activity_toggle', 'ops_activity', cur.id, { enabled });
  ok(res, { id: cur.id, enabled, status: enabled ? 'active' : 'off' });
});
adminRouter.post('/activities/batch', actWrite, (req, res) => {
  const ids = idsOf(req.body), action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '缺少 ids');
  let done = 0;
  for (const id of ids) {
    if (action === 'enable') done += db.prepare("UPDATE ops_activities SET status='active' WHERE id=?").run(id).changes;
    else if (action === 'disable') done += db.prepare("UPDATE ops_activities SET status='off' WHERE id=?").run(id).changes;
    else if (action === 'delete') done += db.prepare('DELETE FROM ops_activities WHERE id=?').run(id).changes;
    else return err(res, 400, 'action 须为 enable/disable/delete');
  }
  audit(req, 'ops4_activity_batch', 'ops_activity', 0, { ids, action, done });
  ok(res, { action, done, count: done });
});
adminRouter.get('/activities/export', actRead, (req, res) => {
  const rows = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM ops_activity_claims c WHERE c.activity_id=a.id) participants,
    (SELECT COALESCE(SUM(reward_cents),0) FROM ops_activity_claims c WHERE c.activity_id=a.id) paid_cents
    FROM ops_activities a ORDER BY a.id DESC LIMIT 5000`).all();
  audit(req, 'ops4_activity_export', 'ops_activity', 0, { rows: rows.length });
  sendCsv(res, 'activities.csv', ['id', '活动', '类型', '状态', '奖励分', '参与人次', '已发奖励分', '开始', '结束', '创建时间'],
    rows.map(r => [r.id, r.title, r.kind, r.status, r.reward_cents, r.participants, r.paid_cents,
      r.starts_at ? new Date(r.starts_at).toLocaleString('zh-CN') : '',
      r.ends_at ? new Date(r.ends_at).toLocaleString('zh-CN') : '',
      new Date(r.created_at).toLocaleString('zh-CN')]));
});

/* ---- 优惠券 update/delete/toggle/issue/batch/export ---- */
adminRouter.put('/coupons/:id', couponWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '优惠券不存在');
  const b = req.body || {};
  const title = b.title != null || b.name != null ? strOf(b.title || b.name, 100).trim() : cur.title;
  if (!title) return err(res, 400, '券名必填');
  const amount = centsOf(b, 'amount_cents', 'amountCents', 'amount');
  const minSpend = centsOf(b, 'threshold_cents', 'minSpendCents', 'threshold');
  const totalQty = b.total != null ? Math.max(0, intOf(b.total)) : (b.total_qty != null ? Math.max(0, intOf(b.total_qty)) : cur.total_qty);
  const status = b.enabled != null ? (b.enabled ? 'active' : 'off')
    : (['active', 'off', 'disabled'].includes(b.status) ? (b.status === 'disabled' ? 'off' : b.status) : cur.status);
  db.prepare('UPDATE ops_coupons SET title=?, amount_cents=?, min_spend_cents=?, total_qty=?, status=? WHERE id=?')
    .run(title, amount != null && amount > 0 ? amount : cur.amount_cents,
      minSpend != null ? Math.max(0, minSpend) : cur.min_spend_cents, totalQty, status, cur.id);
  audit(req, 'ops4_coupon_update', 'ops_coupon', cur.id, { title, status });
  ok(res, { item: couponOut(db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(cur.id)) });
});
adminRouter.delete('/coupons/:id', couponWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '优惠券不存在');
  db.prepare('DELETE FROM ops_coupons WHERE id=?').run(cur.id);
  audit(req, 'ops4_coupon_delete', 'ops_coupon', cur.id, { title: cur.title });
  ok(res, { deleted: true, id: cur.id });
});
adminRouter.post('/coupons/:id/toggle', couponWrite, (req, res) => {
  const cur = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(intOf(req.params.id));
  if (!cur) return err(res, 404, '优惠券不存在');
  const enabled = (req.body || {}).enabled != null ? !!(req.body || {}).enabled : cur.status !== 'active';
  db.prepare('UPDATE ops_coupons SET status=? WHERE id=?').run(enabled ? 'active' : 'off', cur.id);
  audit(req, 'ops4_coupon_toggle', 'ops_coupon', cur.id, { enabled });
  ok(res, { id: cur.id, enabled, status: enabled ? 'active' : 'off' });
});
adminRouter.post('/coupons/:id/issue', couponWrite, (req, res) => {
  const coupon = db.prepare('SELECT * FROM ops_coupons WHERE id=?').get(intOf(req.params.id));
  if (!coupon) return err(res, 404, '优惠券不存在');
  if (coupon.status !== 'active') return err(res, 400, '该券已停用，不能发放');
  const b = req.body || {};
  const count = Math.max(1, Math.min(100, intOf(b.count, 1)));
  let targets;
  if (b.user_id || b.account) {
    const u = b.user_id
      ? db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(intOf(b.user_id))
      : db.prepare("SELECT id FROM users WHERE account=? AND status='active'").get(strOf(b.account, 60));
    if (!u) return err(res, 404, '用户不存在');
    targets = Array(count).fill(u.id);
  } else {
    targets = db.prepare("SELECT id FROM users WHERE status='active' ORDER BY id LIMIT 20000").all()
      .flatMap(r => Array(count).fill(r.id));
  }
  const remaining = coupon.total_qty > 0 ? Math.max(0, coupon.total_qty - coupon.issued_qty) : Infinity;
  if (remaining <= 0) return err(res, 409, '该券库存已发完');
  const toGrant = targets.slice(0, remaining === Infinity ? targets.length : remaining);
  const t = now(), expiresAt = t + coupon.valid_days * DAY;
  const ins = db.prepare("INSERT INTO ops_coupon_grants(coupon_id,user_id,status,granted_at,expires_at) VALUES (?,?,'unused',?,?)");
  db.exec('BEGIN IMMEDIATE');
  try {
    toGrant.forEach(uid => ins.run(coupon.id, uid, t, expiresAt));
    db.prepare('UPDATE ops_coupons SET issued_qty=issued_qty+? WHERE id=?').run(toGrant.length, coupon.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return err(res, 500, '发放失败：' + e.message); }
  [...new Set(toGrant)].forEach(uid => notifyUser(uid, '优惠券到账',
    `你收到「${coupon.title}」¥${yuan(coupon.amount_cents)}，有效期至 ${new Date(expiresAt).toLocaleDateString('zh-CN')}。`));
  audit(req, 'ops4_coupon_issue', 'ops_coupon', coupon.id, { issued: toGrant.length, count });
  ok(res, { coupon_id: coupon.id, issued: toGrant.length, count: toGrant.length,
    skipped_stock: targets.length - toGrant.length });
});
adminRouter.post('/coupons/batch', couponWrite, (req, res) => {
  const ids = idsOf(req.body), action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '缺少 ids');
  let done = 0;
  for (const id of ids) {
    if (action === 'enable') done += db.prepare("UPDATE ops_coupons SET status='active' WHERE id=?").run(id).changes;
    else if (action === 'disable') done += db.prepare("UPDATE ops_coupons SET status='off' WHERE id=?").run(id).changes;
    else if (action === 'delete') done += db.prepare('DELETE FROM ops_coupons WHERE id=?').run(id).changes;
    else return err(res, 400, 'action 须为 enable/disable/delete');
  }
  audit(req, 'ops4_coupon_batch', 'ops_coupon', 0, { ids, action, done });
  ok(res, { action, done, count: done });
});
adminRouter.get('/coupons/export', couponRead, (req, res) => {
  expireCoupons();
  const rows = db.prepare(`SELECT c.*,
    (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id) issued,
    (SELECT COUNT(*) FROM ops_coupon_grants g WHERE g.coupon_id=c.id AND g.status='used') used
    FROM ops_coupons c ORDER BY c.id DESC LIMIT 5000`).all();
  audit(req, 'ops4_coupon_export', 'ops_coupon', 0, { rows: rows.length });
  sendCsv(res, 'coupons.csv', ['id', '券名', '类型', '面额分', '门槛分', '总库存', '已发', '已用', '状态', '创建时间'],
    rows.map(r => [r.id, r.title, r.kind, r.amount_cents, r.min_spend_cents, r.total_qty, r.issued, r.used, r.status,
      new Date(r.created_at).toLocaleString('zh-CN')]));
});

/* ---- 贷款风控列表/设置/单笔动作/批量/导出 ---- */
function loanSettings() {
  const s = parseJson(getSetting('ops4_loan_risk_settings', '{}'), {});
  /* fix1297 年利率以实际日利率为准派生(日%×365),与「贷款利率」页保存互相同步不打架 */
  let annual = Number(s.interest_rate) || 0;
  try { annual = +(require('../utils/credit').loanDefaultRateBp() / 100 * 365).toFixed(6); } catch {}
  let rateMode = 'day', minutePct = 0, defLimit = -1;
  try { const c = require('../utils/credit'); rateMode = c.loanRateMode(); minutePct = c.loanMinuteRateBp() / 100; defLimit = c.loanDefaultLimit(); } catch {}
  const rawOverdue = Number(s.overdue_fee_rate) || 0;
  return { enabled: s.enabled == null ? true : !!s.enabled,
    /* fix1297 单笔最高额度与实际默认额度同步:-1/0=无上限,天文数不再展示 */
    max_amount_cents: defLimit > 0 ? defLimit : 0, max_amount_unlimited: !(defLimit > 0),
    interest_rate: annual, daily_rate_pct: +(annual / 365).toFixed(6),
    rate_mode: rateMode, rate_per_minute_pct: minutePct,
    /* fix1297 逾期罚息极端存量(>100%/天,如999999)视为误填纠正为0,保存时前端再确认示例 */
    overdue_fee_rate: rawOverdue > 100 ? 0 : rawOverdue, overdue_corrected: rawOverdue > 100,
    auto_approve_credit_score: intOf(s.auto_approve_credit_score),
    max_overdue_days: intOf(s.max_overdue_days) };
}
adminRouter.get('/loan-risk', loanRead, (req, res) => {
  const t = now();
  const { page, size } = pageOf(req, 20);
  const status = String(req.query.status || ''), kw = String(req.query.keyword || '').trim();
  let rows = db.prepare(`SELECT l.*, u.username, u.account, u.credit_score, u.loan_frozen
    FROM loans l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 5000`).all()
    .map(l => {
      const o = loanOut(l, t);
      const disp = l.loan_frozen ? 'frozen'
        : (l.status === 'active' && l.due_at < t && o.owed_cents > 0 ? 'overdue'
        : (l.status === 'active' ? 'approved' : l.status));
      return { ...o, status: disp, raw_status: l.status,
        outstanding_cents: o.owed_cents, remaining_cents: o.owed_cents };
    });
  if (status) rows = rows.filter(r => r.status === status || (status === 'approved' && r.raw_status === 'active'));
  if (kw) rows = rows.filter(r => String(r.username).includes(kw) || String(r.account).includes(kw) || String(r.user_id) === kw);
  const all = db.prepare('SELECT status, COUNT(*) c FROM loans GROUP BY status').all();
  const byStatus = Object.fromEntries(all.map(r => [r.status, r.c]));
  const open = rows.filter(r => r.raw_status === 'active' || r.raw_status === 'overdue');
  ok(res, { loans: rows.slice((page - 1) * size, page * size),
    items: rows.slice((page - 1) * size, page * size), total: rows.length, page, size,
    pending: byStatus.pending || 0, pending_count: byStatus.pending || 0,
    overdue: rows.filter(r => r.status === 'overdue').length,
    overdue_count: rows.filter(r => r.status === 'overdue').length,
    outstanding_cents: open.reduce((s, r) => s + r.owed_cents, 0),
    overdue_amount_cents: rows.filter(r => r.status === 'overdue').reduce((s, r) => s + r.owed_cents, 0),
    settings: loanSettings() });
});
adminRouter.post('/loan-risk/settings', loanWrite, (req, res) => {
  const b = req.body || {}, cur = loanSettings();
  const next = { enabled: b.enabled != null ? !!b.enabled : cur.enabled,
    max_amount_cents: b.max_amount_cents !== '' && b.max_amount_cents != null ? Math.max(0, intOf(b.max_amount_cents)) : cur.max_amount_cents,
    interest_rate: b.interest_rate !== '' && b.interest_rate != null ? Number(b.interest_rate) || 0 : cur.interest_rate,
    overdue_fee_rate: b.overdue_fee_rate !== '' && b.overdue_fee_rate != null ? Number(b.overdue_fee_rate) || 0 : cur.overdue_fee_rate,
    auto_approve_credit_score: b.auto_approve_credit_score !== '' && b.auto_approve_credit_score != null ? intOf(b.auto_approve_credit_score) : cur.auto_approve_credit_score,
    max_overdue_days: b.max_overdue_days !== '' && b.max_overdue_days != null ? intOf(b.max_overdue_days) : cur.max_overdue_days };
  if (b.rate_mode === 'minute' || b.rate_mode === 'day') next.rate_mode = b.rate_mode; else next.rate_mode = cur.rate_mode;
  if (b.rate_per_minute_pct !== '' && b.rate_per_minute_pct != null) {
    if (!Number.isFinite(Number(b.rate_per_minute_pct)) || Number(b.rate_per_minute_pct) < 0) return err(res, 400, '每分钟利率必须是数字（%）');
    next.rate_per_minute_pct = Number(b.rate_per_minute_pct);
  } else next.rate_per_minute_pct = cur.rate_per_minute_pct;
  setSetting('ops4_loan_risk_settings', JSON.stringify(next));
  try {
    setSetting('loan_default_limit_cents', next.max_amount_cents > 0 ? String(next.max_amount_cents) : '-1');
    /* fix1297 空年利率不改动(不清空);计息方式/每分钟利率与贷款利率页同一套设置互相同步 */
    if (b.interest_rate !== '' && b.interest_rate != null) setSetting('loan_rate_bp', String(Math.max(0, next.interest_rate * 100 / 365)));
    setSetting('loan_rate_mode', next.rate_mode);
    setSetting('loan_rate_bp_minute', String(Math.max(0, next.rate_per_minute_pct * 100)));
  } catch {}
  next.settings = loanSettings();
  audit(req, 'ops4_loan_settings', 'site_settings', 0, next);
  ok(res, { settings: loanSettings() });
});
function loanAction(req, loan, action) {
  const t = now();
  if (action === 'remind') {
    notifyUser(loan.user_id, '贷款还款提醒',
      `你的贷款 #${loan.id} 待还 ¥${yuan(credit.owedCents(loan, t))}，请尽快到钱包→贷款还款。`);
    db.prepare('INSERT INTO ops_loan_collections(loan_id,user_id,note,admin_id,created_at) VALUES (?,?,?,?,?)')
      .run(loan.id, loan.user_id, '[催收] 已发送站内还款提醒', req.admin.id, t);
    return { reminded: true };
  }
  if (action === 'freeze' || action === 'unfreeze') {
    try { db.prepare('UPDATE users SET loan_frozen=? WHERE id=?').run(action === 'freeze' ? 1 : 0, loan.user_id); } catch {}
    return { loan_frozen: action === 'freeze' ? 1 : 0 };
  }
  if (action === 'approve' || action === 'reject') {
    if (loan.status !== 'pending') return { error: '该贷款不是待审批状态（当前 ' + loan.status + '）' };
    if (action === 'approve') { /* fix1298 人工批准真放款(旧版只改状态不给钱) */
      const wallet = require('./wallet'); const now2 = Date.now();
      require('../utils/validate').withTxn(db, () => {
        db.prepare("UPDATE loans SET status='active', borrowed_at=?, due_at=? WHERE id=?").run(now2, now2 + (loan.term_days || 10) * 86400000, loan.id);
        wallet.credit(loan.user_id, loan.principal_cents, 'loan_in', 0, 'loan_' + loan.id, '贷款审批通过到账');
      });
    } else db.prepare('UPDATE loans SET status=? WHERE id=?').run('rejected', loan.id);
    return { status: action === 'approve' ? 'active' : 'rejected' };
  }
  return { error: 'action 须为 approve/reject/remind/freeze/unfreeze' };
}
adminRouter.post('/loan-risk/batch', loanWrite, (req, res) => {
  const ids = idsOf(req.body), action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '缺少 ids');
  let done = 0; const failed = [];
  for (const id of ids) {
    const loan = db.prepare('SELECT * FROM loans WHERE id=?').get(id);
    if (!loan) { failed.push(id); continue; }
    const r = loanAction(req, loan, action);
    if (r.error) failed.push(id); else done++;
  }
  audit(req, 'ops4_loan_batch', 'loan', 0, { ids, action, done });
  ok(res, { action, done, count: done, failed });
});
adminRouter.post('/loan-risk/:id/:action', loanWrite, (req, res) => {
  const loan = db.prepare('SELECT * FROM loans WHERE id=?').get(intOf(req.params.id));
  if (!loan) return err(res, 404, '贷款不存在');
  const r = loanAction(req, loan, String(req.params.action));
  if (r.error) return err(res, 400, r.error);
  audit(req, 'ops4_loan_' + req.params.action, 'loan', loan.id, { user_id: loan.user_id });
  ok(res, { id: loan.id, action: req.params.action, ...r });
});
adminRouter.get('/loan-risk/export', loanRead, (req, res) => {
  const t = now();
  const rows = db.prepare(`SELECT l.*, u.username, u.account, u.credit_score, u.loan_frozen
    FROM loans l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 5000`).all()
    .map(l => loanOut(l, t));
  audit(req, 'ops4_loan_export', 'loan', 0, { rows: rows.length });
  sendCsv(res, 'loan-risk.csv', ['id', '用户ID', '账号', '昵称', '本金分', '已还分', '待还分', '信用分', '到期', '逾期天数', '状态'],
    rows.map(r => [r.id, r.user_id, r.account, r.username, r.principal_cents, r.repaid_cents, r.owed_cents,
      r.credit_score, r.due_at ? new Date(r.due_at).toLocaleString('zh-CN') : '', r.overdue_days, r.status]));
});

/* ---- 股票管控列表/设置/个股开关调价/全市场/导出 ---- */
function stockSettings() {
  const s = parseJson(getSetting('ops4_stock_settings', '{}'), {});
  const ms = marketState();
  /* fix1299 预留表单真接线:fee_rate/max_leverage/price_limit_pct 与交易执行层
     真实键(s2_commission_bp/s2_lev_max/stock_limit_pct)同源,ops4 未设时回读真实值,
     后台看到的就是成交时用的,不再是两套账。fee_rate 单位 %(0.03=万分之三)。 */
  const feeBp = Number(getSetting('s2_commission_bp', ''));
  const levMax = Number(getSetting('s2_lev_max', ''));
  const limPct = Number(getSetting('stock_limit_pct', ''));
  return { trading_enabled: ms.open, enabled: ms.open,
    fee_rate: s.fee_rate != null && s.fee_rate !== '' ? Number(s.fee_rate) || 0
      : (Number.isFinite(feeBp) && getSetting('s2_commission_bp', '') !== '' ? feeBp / 100 : 0.03),
    max_leverage: Number(s.max_leverage) || (Number.isFinite(levMax) && levMax > 0 ? levMax : 10),
    price_limit_pct: Number(s.price_limit_pct) || (Number.isFinite(limPct) && limPct > 0 ? limPct : 0),
    min_trade_cents: intOf(s.min_trade_cents) };
}
adminRouter.get('/stock-control', stockRead, (req, res) => {
  const { page, size } = pageOf(req, 20);
  const status = String(req.query.status || ''), kw = String(req.query.keyword || '').toLowerCase();
  let list = market.STOCKS.map(s => {
    const q = market.quote(s);
    const holders = tableExists('stock_holdings')
      ? db.prepare('SELECT COUNT(DISTINCT user_id) c FROM stock_holdings WHERE code_key=? AND shares>0').get(s.market + ':' + s.code).c : 0;
    return { ...q, key: s.market + ':' + s.code, code_key: s.market + ':' + s.code,
      name: s.name, suspended: !!q.suspended, status: q.suspended ? 'suspended' : 'trading', holders };
  });
  if (status) list = list.filter(x => x.status === status);
  if (kw) list = list.filter(x => x.name.toLowerCase().includes(kw) || String(x.code).toLowerCase().includes(kw));
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = tableExists('stock_trades')
    ? db.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount_cents),0) a FROM stock_trades WHERE created_at>=?').get(dayStart.getTime())
    : { c: 0, a: 0 };
  ok(res, { stocks: list.slice((page - 1) * size, page * size),
    items: list.slice((page - 1) * size, page * size), total: list.length, page, size,
    suspended: list.filter(x => x.suspended).length,
    suspended_count: list.filter(x => x.suspended).length,
    trades_today: today.c, volume_today_cents: today.a, settings: stockSettings() });
});
adminRouter.post('/stock-control/settings', stockWrite, (req, res) => {
  const b = req.body || {}, cur = stockSettings();
  if (b.trading_enabled != null || b.enabled != null) {
    const open = !!(b.trading_enabled != null ? b.trading_enabled : b.enabled);
    setSetting('ops4_stock_market_open', open ? '1' : '0');
    setSetting('s2_sw_market', open ? '1' : '0');
  }
  /* fix1299 校验+同步真实键:填了就必须真生效,填错明确报错不静默存假值 */
  const numField = (v, curV, lo, hi, label) => {
    if (v === '' || v == null) return { v: curV };
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) return { error: label + '须为 ' + lo + '–' + hi + ' 之间的数字' };
    return { v: n };
  };
  const fFee = numField(b.fee_rate, cur.fee_rate, 0, 100, '交易手续费率（%）');
  const fLev = numField(b.max_leverage, cur.max_leverage, 1, 20, '最高杠杆倍数');
  const fLim = numField(b.price_limit_pct, cur.price_limit_pct, 0, 30, '单日涨跌幅上限（%）');
  const fMin = numField(b.min_trade_cents, cur.min_trade_cents, 0, 100000000000, '最低交易金额（分）');
  for (const f of [fFee, fLev, fLim, fMin]) if (f.error) return err(res, 400, f.error);
  const next = { fee_rate: fFee.v, max_leverage: Math.floor(fLev.v),
    price_limit_pct: fLim.v, min_trade_cents: Math.floor(fMin.v) };
  setSetting('ops4_stock_settings', JSON.stringify(next));
  /* 同步执行层真实键:手续费佣金 bp(1%=100bp)、杠杆上限、涨跌幅上限(0=恢复板块默认) */
  if (b.fee_rate !== '' && b.fee_rate != null) setSetting('s2_commission_bp', String(Math.round(next.fee_rate * 100)));
  if (b.max_leverage !== '' && b.max_leverage != null) setSetting('s2_lev_max', String(next.max_leverage));
  if (b.price_limit_pct !== '' && b.price_limit_pct != null) {
    if (next.price_limit_pct > 0) setSetting('stock_limit_pct', String(next.price_limit_pct));
    else try { db.prepare("DELETE FROM site_settings WHERE key='stock_limit_pct'").run(); } catch {}
  }
  stockControlLog(req, 'MARKET', 'settings', next);
  ok(res, { settings: stockSettings() });
});
adminRouter.post('/stock-control/halt-all', stockWrite, (req, res) => {
  setSetting('ops4_stock_market_open', '0'); setSetting('s2_sw_market', '0');
  stockControlLog(req, 'MARKET', 'halt_all', {});
  ok(res, { halted_all: true, ...marketState() });
});
adminRouter.post('/stock-control/resume-all', stockWrite, (req, res) => {
  setSetting('ops4_stock_market_open', '1'); setSetting('s2_sw_market', '1');
  stockControlLog(req, 'MARKET', 'resume_all', {});
  ok(res, { halted_all: false, ...marketState() });
});
adminRouter.post('/stock-control/:key/toggle', stockWrite, (req, res) => {
  const r = resolveStock(req.params.key);
  if (!r) return err(res, 404, '股票不存在');
  const suspended = (req.body || {}).suspended != null ? !!(req.body || {}).suspended
    : !market.quote(r.stock).suspended;
  if (suspended) {
    db.prepare(`INSERT INTO stock_bias(code,drift_bp,limit_pct,since,updated_at,mode,fixed_cents) VALUES (?,0,0,?,?,'suspend',0)
      ON CONFLICT(code) DO UPDATE SET mode='suspend',since=excluded.since,updated_at=excluded.updated_at`)
      .run(r.key, now(), now());
  } else {
    const bias = db.prepare('SELECT * FROM stock_bias WHERE code=?').get(r.key);
    if (bias && bias.mode === 'suspend') db.prepare('DELETE FROM stock_bias WHERE code=?').run(r.key);
  }
  stockControlLog(req, r.key, suspended ? 'halt' : 'resume', { name: r.stock.name });
  ok(res, { code_key: r.key, name: r.stock.name, suspended, halted: suspended });
});
adminRouter.put('/stock-control/:key', stockWrite, (req, res) => {
  const r = resolveStock(req.params.key);
  if (!r) return err(res, 404, '股票不存在');
  const priceCents = intOf((req.body || {}).price_cents);
  if (priceCents <= 0) return err(res, 400, 'price_cents 须大于 0');
  const before = market.quote(r.stock);
  db.prepare(`INSERT INTO stock_bias(code,drift_bp,limit_pct,since,updated_at,mode,fixed_cents) VALUES (?,0,0,?,?,'fixed',?)
    ON CONFLICT(code) DO UPDATE SET mode='fixed',fixed_cents=excluded.fixed_cents,since=excluded.since,updated_at=excluded.updated_at`)
    .run(r.key, now(), now(), priceCents);
  stockControlLog(req, r.key, 'fixed_price', { name: r.stock.name, price_cents: priceCents,
    price_before_cents: before.price_cents, reason: strOf((req.body || {}).reason, 200) });
  const after = market.quote(r.stock);
  ok(res, { code_key: r.key, name: r.stock.name, price_cents: after.price_cents,
    price_before_cents: before.price_cents, fixed_cents: priceCents });
});
adminRouter.get('/stock-control/export', stockRead, (req, res) => {
  const rows = market.STOCKS.map(s => {
    const q = market.quote(s);
    return [s.market + ':' + s.code, s.name, q.price_cents, q.change_pct, q.suspended ? 'suspended' : 'trading'];
  });
  audit(req, 'ops4_stock_export', 'stock', 0, { rows: rows.length });
  sendCsv(res, 'stock-control.csv', ['代码', '名称', '现价分', '涨跌幅%', '状态'], rows);
});

/* ---- 彩票期号/设置/开奖/公布/作废/导出 ---- */
db.exec(`CREATE TABLE IF NOT EXISTS ops_lottery_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'daily',
  ticket_price_cents INTEGER DEFAULT 200, prize_pool_cents INTEGER DEFAULT 0,
  draw_at INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  numbers TEXT DEFAULT '', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`);
function lotterySettings() {
  const cfg = lotteryCfg();
  const s = parseJson(getSetting('ops4_lottery_settings', '{}'), {});
  return { enabled: cfg.enabled == null ? true : !!cfg.enabled,
    auto_draw: !!s.auto_draw, draw_time: s.draw_time || '',
    max_tickets_per_user: intOf(s.max_tickets_per_user),
    price_cents: cfg.price_cents, pool_cents: cfg.pool_cents };
}
function lotteryIssueOut(r) {
  const tickets = tableExists('lottery_tickets')
    ? db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE period=?').get(r.issue).c : 0;
  return { id: r.id, issue: r.issue, period: r.issue, game: r.type, type: r.type,
    ticket_price_cents: r.ticket_price_cents, prize_pool_cents: r.prize_pool_cents,
    pool_cents: r.prize_pool_cents, tickets, ticket_count: tickets,
    numbers: r.numbers || '', draw_at: r.draw_at, status: r.status, created_at: r.created_at };
}
adminRouter.get('/lottery-admin', lotteryRead, (req, res) => {
  const { page, size } = pageOf(req, 20);
  const status = String(req.query.status || ''), kw = String(req.query.keyword || '').trim();
  let rows = db.prepare('SELECT * FROM ops_lottery_issues ORDER BY id DESC LIMIT 500').all().map(lotteryIssueOut);
  // 已开奖存证但无期号行的历史期次也并入列表
  const known = new Set(rows.map(r => r.issue));
  for (const d of db.prepare('SELECT * FROM ops_lottery_draws ORDER BY id DESC LIMIT 100').all()) {
    if (!known.has(d.issue)) {
      rows.push({ id: 'draw-' + d.id, issue: d.issue, period: d.issue, game: d.type, type: d.type,
        tickets: d.settled_tickets, ticket_count: d.settled_tickets,
        prize_pool_cents: lotteryCfg().pool_cents, pool_cents: lotteryCfg().pool_cents,
        numbers: typeof d.numbers === 'string' ? d.numbers : JSON.stringify(d.numbers),
        draw_at: d.created_at, status: 'drawn', created_at: d.created_at });
    }
  }
  if (status) rows = rows.filter(r => r.status === status);
  if (kw) rows = rows.filter(r => String(r.issue).includes(kw));
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const todayTickets = tableExists('lottery_tickets')
    ? db.prepare('SELECT COUNT(*) c FROM lottery_tickets WHERE created_at>=?').get(dayStart.getTime()).c : 0;
  ok(res, { draws: rows.slice((page - 1) * size, page * size),
    items: rows.slice((page - 1) * size, page * size), total: rows.length, page, size,
    pending: rows.filter(r => r.status === 'pending').length,
    pending_count: rows.filter(r => r.status === 'pending').length,
    tickets_today: todayTickets, prize_pool_cents: lotteryCfg().pool_cents,
    settings: lotterySettings() });
});
adminRouter.post('/lottery-admin', lotteryWrite, (req, res) => {
  const b = req.body || {};
  const issue = strOf(b.issue || b.period, 40).trim() || ('L' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + String(now()).slice(-4));
  const type = strOf(b.game || b.type || 'daily', 20);
  const drawAt = b.draw_at ? (Number(b.draw_at) || Date.parse(b.draw_at) || 0) : 0;
  const info = db.prepare(`INSERT INTO ops_lottery_issues(issue,type,ticket_price_cents,prize_pool_cents,draw_at,status,created_by,created_at)
    VALUES (?,?,?,?,?,'pending',?,?)`).run(issue, type,
    Math.max(0, intOf(b.ticket_price_cents, 200)), Math.max(0, intOf(b.prize_pool_cents)),
    drawAt, req.admin.id, now());
  const row = db.prepare('SELECT * FROM ops_lottery_issues WHERE id=?').get(Number(info.lastInsertRowid));
  audit(req, 'ops4_lottery_issue_create', 'lottery', row.id, { issue, type });
  ok(res, { item: lotteryIssueOut(row) });
});
adminRouter.post('/lottery-admin/settings', lotteryWrite, (req, res) => {
  const b = req.body || {};
  const cur = parseJson(getSetting('ops4_lottery_settings', '{}'), {});
  if (b.draw_time != null && String(b.draw_time).trim() !== ''
      && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(b.draw_time).trim())) {
    return err(res, 400, '每日开奖时间须为 HH:MM（如 21:30），或留空只按期号开奖时间');
  }
  const next = { auto_draw: b.auto_draw != null ? !!b.auto_draw : !!cur.auto_draw,
    draw_time: b.draw_time != null ? strOf(b.draw_time, 10).trim() : (cur.draw_time || ''),
    max_tickets_per_user: b.max_tickets_per_user !== '' && b.max_tickets_per_user != null
      ? Math.max(0, intOf(b.max_tickets_per_user)) : intOf(cur.max_tickets_per_user) };
  setSetting('ops4_lottery_settings', JSON.stringify(next));
  if (b.enabled != null) {
    try {
      const cfg = lotteryCfg();
      cfg.enabled = b.enabled ? 1 : 0;
      setSetting('lottery_cfg', JSON.stringify(cfg));
    } catch {}
  }
  audit(req, 'ops4_lottery_settings', 'site_settings', 0, next);
  /* fix1299 刚打开 auto_draw 立即扫一轮,已到期期号不用等下一轮巡检 */
  let autoDrawn = [];
  if (next.auto_draw) { try { autoDrawn = runLotteryAutoDraw().drawn; } catch {} }
  ok(res, { settings: lotterySettings(), auto_drawn: autoDrawn });
});
function randomNumbers(type) {
  const pickN = (n, max) => {
    const pool = Array.from({ length: max }, (_, i) => i + 1);
    const out = [];
    for (let i = 0; i < n; i++) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
    return out.sort((a, b) => a - b);
  };
  return type === 'shuangseqiu'
    ? { red: pickN(6, 33), blue: pickN(1, 16) }
    : { front: pickN(5, 35), back: pickN(2, 12) };
}
/* fix1299 开奖执行抽成函数:手动开奖与 auto_draw 定时开奖共用同一结算/存证路径。
   状态认领 pending->drawing 条件更新,手动与定时撞车只开一次;失败回滚 pending 可重试;
   进程中途死掉的 drawing 由巡检超时(10分钟)释放。adminId=0 表示系统自动开奖。 */
try { db.exec('ALTER TABLE ops_lottery_issues ADD COLUMN draw_claimed_at INTEGER DEFAULT 0'); } catch {}
function drawLotteryIssue(row, adminId, numbersInput) {
  if (!row) return { error: '期号不存在', status: 404 };
  if (row.status === 'void') return { error: '该期已作废，不能开奖', status: 400 };
  if (row.status === 'drawn' || row.status === 'published') return { error: '该期已开奖', status: 400 };
  const claim = db.prepare("UPDATE ops_lottery_issues SET status='drawing', draw_claimed_at=? WHERE id=? AND status='pending'")
    .run(now(), row.id);
  if (!claim.changes) return { error: '该期正在开奖或状态已变化', status: 409 };
  const release = () => { try { db.prepare("UPDATE ops_lottery_issues SET status='pending', draw_claimed_at=0 WHERE id=? AND status='drawing'").run(row.id); } catch {} };
  const type = ['daletou', 'shuangseqiu'].includes(row.type) ? row.type : 'daletou';
  const numbers = normalizeNumbers(type, numbersInput) || randomNumbers(type);
  let result;
  try { result = require('./features29').adminDraw(type, numbers, row.issue); }
  catch (e) { release(); return { error: '结算失败：' + e.message, status: 500 }; }
  if (!result || result.error) { release(); return { error: (result && result.error) || '开奖号码不合法', status: 400 }; }
  const numbersStr = JSON.stringify(result.numbers || numbers);
  db.prepare("UPDATE ops_lottery_issues SET status='drawn', numbers=?, draw_claimed_at=0 WHERE id=?").run(numbersStr, row.id);
  const prev = db.prepare("SELECT hash FROM ops_lottery_draws WHERE hash!='' ORDER BY id DESC LIMIT 1").get();
  const prevHash = prev && prev.hash ? prev.hash : 'GENESIS';
  const hash = crypto.createHash('sha256').update([prevHash, type, row.issue, numbersStr, adminId, now()].join('|')).digest('hex');
  const settled = result.settled || { tickets: 0, winners: 0, paid_cents: 0 };
  db.prepare(`INSERT INTO ops_lottery_draws(issue,type,numbers,hash,prev_hash,admin_id,settled_tickets,winners,paid_cents,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(row.issue, type, numbersStr, hash, prevHash, adminId,
    settled.tickets || 0, settled.winners || 0, settled.paid_cents || 0, now());
  return { id: row.id, issue: row.issue, numbers: result.numbers || numbers, status: 'drawn',
    settled_tickets: settled.tickets || 0, winners: settled.winners || 0, paid_cents: settled.paid_cents || 0 };
}
adminRouter.post('/lottery-admin/:id/draw', lotteryWrite, (req, res) => {
  const row = db.prepare('SELECT * FROM ops_lottery_issues WHERE id=?').get(intOf(req.params.id));
  const r = drawLotteryIssue(row, req.admin.id, (req.body || {}).numbers);
  if (r.error) return err(res, r.status || 400, r.error);
  audit(req, 'ops4_lottery_draw_issue', 'lottery', r.id, { issue: r.issue, numbers: r.numbers });
  ok(res, r);
});
/* fix1299 auto_draw 定时开奖巡检(server 每 30 秒调):开关开时,
   到 draw_at 的 pending 期号自动开;无 draw_at 的按 draw_time(HH:MM,服务器本地时)
   当日到点且期号创建于到点之前自动开。停机错过会在恢复后首轮补开。 */
function runLotteryAutoDraw(at) {
  const t = at || now();
  let settings;
  try { settings = parseJson(getSetting('ops4_lottery_settings', '{}'), {}); } catch { return { enabled: false, drawn: [] }; }
  /* 超时认领释放(开奖中途进程重启) */
  try { db.prepare("UPDATE ops_lottery_issues SET status='pending', draw_claimed_at=0 WHERE status='drawing' AND COALESCE(draw_claimed_at,0)>0 AND draw_claimed_at<?")
    .run(t - 10 * 60000); } catch {}
  if (!settings.auto_draw) return { enabled: false, drawn: [] };
  let dueAt = 0;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(settings.draw_time || '').trim());
  if (m) { const d = new Date(t); d.setHours(Math.min(23, +m[1]), Math.min(59, +m[2]), 0, 0); dueAt = d.getTime(); }
  const rows = db.prepare("SELECT * FROM ops_lottery_issues WHERE status='pending' ORDER BY id LIMIT 50").all();
  const drawn = [];
  for (const row of rows) {
    const due = row.draw_at > 0 ? row.draw_at <= t
      : (dueAt > 0 && t >= dueAt && row.created_at < dueAt);
    if (!due) continue;
    const r = drawLotteryIssue(row, 0, null);
    if (!r.error) drawn.push({ id: r.id, issue: r.issue, numbers: r.numbers });
    else console.error('[auto_draw]', row.issue, r.error);
  }
  return { enabled: true, drawn, checked: rows.length };
}
adminRouter.post('/lottery-admin/:id/:action', lotteryWrite, (req, res) => {
  const row = db.prepare('SELECT * FROM ops_lottery_issues WHERE id=?').get(intOf(req.params.id));
  if (!row) return err(res, 404, '期号不存在');
  const action = String(req.params.action);
  if (action === 'publish') {
    if (row.status !== 'drawn') return err(res, 400, '只有已开奖期号可公布派奖（当前 ' + row.status + '）');
    db.prepare("UPDATE ops_lottery_issues SET status='published' WHERE id=?").run(row.id);
    audit(req, 'ops4_lottery_publish', 'lottery', row.id, { issue: row.issue });
    return ok(res, { id: row.id, issue: row.issue, status: 'published',
      note: '中奖票已在开奖时结算为 won，用户在彩票页领取（扣税口径不变）' });
  }
  if (action === 'void') {
    if (row.status === 'void') return err(res, 400, '该期已作废');
    if (row.status === 'published') return err(res, 400, '已公布派奖的期号不能作废');
    let refunded = 0, refundCents = 0;
    if (tableExists('lottery_tickets')) {
      const pending = db.prepare("SELECT id, user_id FROM lottery_tickets WHERE period=? AND status='pending'").all(row.issue);
      const price = row.ticket_price_cents || lotteryCfg().price_cents || 200;
      for (const t of pending) {
        const upd = db.prepare("UPDATE lottery_tickets SET status='void' WHERE id=? AND status='pending'").run(t.id);
        if (upd.changes) {
          try { wallet.credit(t.user_id, price, 'lottery_void_refund', 0, row.issue, '彩票期号作废退款'); refunded++; refundCents += price; } catch {}
        }
      }
    }
    db.prepare("UPDATE ops_lottery_issues SET status='void' WHERE id=?").run(row.id);
    audit(req, 'ops4_lottery_void', 'lottery', row.id, { issue: row.issue, refunded, refund_cents: refundCents });
    return ok(res, { id: row.id, issue: row.issue, status: 'void', refunded_tickets: refunded, refund_cents: refundCents });
  }
  return err(res, 400, 'action 须为 publish/void');
});
adminRouter.get('/lottery-admin/export', lotteryRead, (req, res) => {
  const rows = db.prepare('SELECT * FROM ops_lottery_issues ORDER BY id DESC LIMIT 5000').all().map(lotteryIssueOut);
  audit(req, 'ops4_lottery_export', 'lottery', 0, { rows: rows.length });
  sendCsv(res, 'lottery-admin.csv', ['id', '期号', '玩法', '售票注数', '奖池分', '开奖号码', '开奖时间', '状态'],
    rows.map(r => [r.id, r.issue, r.type, r.tickets, r.prize_pool_cents, r.numbers,
      r.draw_at ? new Date(r.draw_at).toLocaleString('zh-CN') : '', r.status]));
});

module.exports = { adminRouter, userRouter, runLotteryAutoDraw, drawLotteryIssue }; /* fix1299 */
