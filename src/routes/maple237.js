/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.237 枫叶对战（MapleStock 玩法借鉴，自研实现，未复制其代码）：
 * 10 只 A 股对战房、90 万初始模拟资金、倒计时到期庄家砸盘 99%、
 * 买入拉升/卖出压价、成本摊薄、富豪排行榜（按总资产）、庄家后台。
 * 纯站内虚拟模拟，不接真实行情/充值提现。金额一律整数分。
 * 挂载：/api/maple（用户，auth）与 /admin/api/maple237（adminAuth+stock 权限）。
 * 无任何默认口令/免密入口，庄家操作走小聊后台鉴权并写审计日志。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const STOCKS = [
  { code: '000001', name: '平安银行', base_cents: 1250 },
  { code: '600519', name: '贵州茅台', base_cents: 168000 },
  { code: '000858', name: '五粮液', base_cents: 15680 },
  { code: '601318', name: '中国平安', base_cents: 4520 },
  { code: '600036', name: '招商银行', base_cents: 3860 },
  { code: '300750', name: '宁德时代', base_cents: 21050 },
  { code: '002594', name: '比亚迪', base_cents: 26830 },
  { code: '688981', name: '中芯国际', base_cents: 5240 },
  { code: '300059', name: '东方财富', base_cents: 1890 },
  { code: '600276', name: '恒瑞医药', base_cents: 4870 },
];
const BY_CODE = Object.fromEntries(STOCKS.map(s => [s.code, s]));
const INIT_CENTS = 900000 * 100; // 90 万模拟资金
const DRIFT = 0.003, VOL = 0.006; // 每秒随机游走：漂移 +0.3%/s、波动 0.6%/s

db.exec(`
CREATE TABLE IF NOT EXISTS maple_state (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS maple_accounts (
  user_id INTEGER PRIMARY KEY, balance_cents INTEGER NOT NULL,
  joined_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS maple_holdings (
  user_id INTEGER NOT NULL, code TEXT NOT NULL, shares INTEGER NOT NULL,
  avg_cost_cents INTEGER NOT NULL, PRIMARY KEY (user_id, code));
CREATE TABLE IF NOT EXISTS maple_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code TEXT NOT NULL,
  side TEXT NOT NULL, shares INTEGER NOT NULL, price_cents INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, round_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_maple_trades_user ON maple_trades(user_id, id DESC);
CREATE TABLE IF NOT EXISTS maple_klines (
  code TEXT NOT NULL, day TEXT NOT NULL, open_cents INTEGER NOT NULL,
  close_cents INTEGER NOT NULL, high_cents INTEGER NOT NULL, low_cents INTEGER NOT NULL,
  volume INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (code, day));
`);

/* ---------- 工具 ---------- */
function gauss() { // Box-Muller 高斯近似
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function dayStr(ts) { // 北京时间日期键
  const d = new Date(ts + 8 * 3600000);
  return d.toISOString().slice(0, 10);
}
function durationSec() {
  try {
    const r = db.prepare("SELECT value FROM site_settings WHERE key='maple_duration_sec'").get();
    const n = Math.floor(Number(r && r.value));
    if (n >= 10 && n <= 3600) return n;
  } catch {}
  return 60;
}
const ok = (res, data, msg) => res.json({ code: 0, msg: msg || 'ok', data });
const fail = (res, status, msg) => res.status(status).json({ code: status, msg });

/* ---------- 轮次状态（内存权威 + maple_state 落库） ---------- */
let S = null; // {round_id,status,started_at,ends_at,prices:{},open_prices:{},last_tick}
function persist() {
  const up = db.prepare('INSERT INTO maple_state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
  db.exec('BEGIN IMMEDIATE');
  try {
    up.run('round_id', String(S.round_id));
    up.run('status', S.status);
    up.run('started_at', String(S.started_at));
    up.run('ends_at', String(S.ends_at));
    up.run('prices', JSON.stringify(S.prices));
    up.run('open_prices', JSON.stringify(S.open_prices));
    up.run('last_tick', String(S.last_tick));
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function loadState() {
  const rows = db.prepare('SELECT k,v FROM maple_state').all();
  const m = Object.fromEntries(rows.map(r => [r.k, r.v]));
  if (!m.round_id || !m.prices) return null;
  try {
    const prices = JSON.parse(m.prices), open = JSON.parse(m.open_prices || '{}');
    for (const s of STOCKS) {
      if (!Number.isFinite(prices[s.code]) || prices[s.code] < 1) prices[s.code] = s.base_cents;
      if (!Number.isFinite(open[s.code]) || open[s.code] < 1) open[s.code] = prices[s.code];
    }
    return {
      round_id: Number(m.round_id) || 1,
      status: m.status === 'crashed' ? 'crashed' : 'running',
      started_at: Number(m.started_at) || Date.now(),
      ends_at: Number(m.ends_at) || (Date.now() + durationSec() * 1000),
      prices, open_prices: open,
      last_tick: Number(m.last_tick) || Date.now(),
    };
  } catch { return null; }
}
function freshPrices() {
  const prices = {};
  for (const s of STOCKS) prices[s.code] = Math.max(1, Math.round(s.base_cents * (0.8 + Math.random() * 0.4)));
  return prices;
}
function startRound(roundId) {
  const now = Date.now();
  const prices = freshPrices();
  S = {
    round_id: roundId, status: 'running', started_at: now,
    ends_at: now + durationSec() * 1000,
    prices, open_prices: { ...prices }, last_tick: now,
  };
  persist();
  touchTodayKlines(0);
}

/* ---------- K 线 ---------- */
function seedKlines() {
  const cnt = db.prepare('SELECT COUNT(*) c FROM maple_klines').get().c;
  if (cnt > 0) return;
  const ins = db.prepare('INSERT OR IGNORE INTO maple_klines(code,day,open_cents,close_cents,high_cents,low_cents,volume) VALUES(?,?,?,?,?,?,?)');
  const today = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of STOCKS) {
      // 先正向随机游走 199 天，再整体缩放使最后一日收盘=基准价（比例不变）
      const closes = [s.base_cents];
      for (let i = 1; i < 199; i++) closes.push(Math.max(1, closes[i - 1] * (1 + gauss() * 0.02)));
      const scale = s.base_cents / closes[198];
      let prevClose = null;
      for (let i = 0; i < 199; i++) {
        const close = Math.max(1, Math.round(closes[i] * scale));
        const open = prevClose == null ? Math.max(1, Math.round(close * (1 + gauss() * 0.01))) : prevClose;
        const high = Math.max(open, close, Math.round(Math.max(open, close) * (1 + Math.abs(gauss()) * 0.008)));
        const low = Math.max(1, Math.min(open, close, Math.round(Math.min(open, close) * (1 - Math.abs(gauss()) * 0.008))));
        const day = dayStr(today - (199 - i) * 86400000);
        ins.run(s.code, day, open, close, high, low, 100000 + Math.floor(Math.random() * 4900000));
        prevClose = close;
      }
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function touchTodayKlines(addVolume, codeOnly) {
  const day = dayStr(Date.now());
  const up = db.prepare(`INSERT INTO maple_klines(code,day,open_cents,close_cents,high_cents,low_cents,volume)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(code,day) DO UPDATE SET close_cents=excluded.close_cents,
      high_cents=MAX(high_cents,excluded.high_cents), low_cents=MIN(low_cents,excluded.low_cents),
      volume=volume+excluded.volume`);
  for (const s of STOCKS) {
    if (codeOnly && s.code !== codeOnly) continue;
    const p = S.prices[s.code];
    up.run(s.code, day, p, p, p, p, addVolume || 0);
  }
}

/* ---------- SSE 广播 ---------- */
const clients = new Set(); // {res,userId,heartbeat}
const MAX_CLIENTS = 500, MAX_PER_USER = 5;
function marketPayload() {
  return {
    round_id: S.round_id, status: S.status,
    started_at: S.started_at, ends_at: S.ends_at,
    server_now: Date.now(),
    remain_sec: S.status === 'running' ? Math.max(0, Math.ceil((S.ends_at - Date.now()) / 1000)) : 0,
    duration_sec: durationSec(),
    stocks: STOCKS.map(s => {
      const p = S.prices[s.code], o = S.open_prices[s.code];
      return {
        code: s.code, name: s.name, price_cents: p, open_cents: o,
        change_pct: o ? Math.round((p - o) / o * 10000) / 100 : 0,
      };
    }),
  };
}
function broadcast(event, data) {
  const frame = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for (const c of [...clients]) {
    try { c.res.write(frame); } catch { clients.delete(c); }
  }
}

/* ---------- 行情推进 / 砸盘 ---------- */
let crashing = false;
function crashRound(reason) {
  if (!S || S.status !== 'running' || crashing) return false;
  crashing = true;
  const pre = { ...S.prices };
  const f1 = 0.03 + Math.random() * 0.04;          // stage1 跌到剩 3%–7%
  const f2 = 0.005 + Math.random() * 0.015;        // stage2 跌到剩 0.5%–2%
  const f3 = Math.min(f2, 0.005 + Math.random() * 0.005); // stage3 结算剩约 0.5%–1%（砸盘 99%）
  const stagePrices = f => Object.fromEntries(STOCKS.map(s => [s.code, Math.max(1, Math.round(pre[s.code] * f))]));
  // 一次结算：状态与最终价立即落库，交易从此刻起禁止；三阶段仅作广播动画
  S.status = 'crashed';
  S.prices = stagePrices(f3);
  S.last_tick = Date.now();
  persist();
  touchTodayKlines(0);
  const base = marketPayload();
  const withPrices = prices => ({
    ...base, reason: reason || 'timeout',
    stocks: base.stocks.map(st => ({ ...st, price_cents: prices[st.code] })),
  });
  broadcast('crash', { ...withPrices(stagePrices(f1)), stage: 1 });
  setTimeout(() => broadcast('crash', { ...withPrices(stagePrices(f2)), stage: 2 }), 300).unref();
  setTimeout(() => {
    broadcast('crash', { ...withPrices(S.prices), stage: 3 });
    broadcast('tick', marketPayload());
    crashing = false;
  }, 600).unref();
  return true;
}
function advance(now) {
  if (!S || S.status !== 'running') return false;
  now = now || Date.now();
  if (now >= S.ends_at) {
    // 先把行情补到到期时刻，再砸盘
    const secs = Math.min(3600, Math.max(0, Math.floor((S.ends_at - S.last_tick) / 1000)));
    tickSeconds(secs);
    crashRound('timeout');
    return true;
  }
  const secs = Math.min(3600, Math.floor((now - S.last_tick) / 1000));
  if (secs <= 0) return false;
  tickSeconds(secs);
  S.last_tick += secs * 1000;
  persist();
  touchTodayKlines(Math.floor(Math.random() * 5000) * secs);
  return true;
}
function tickSeconds(secs) {
  for (let i = 0; i < secs; i++) {
    for (const s of STOCKS) {
      const p = S.prices[s.code];
      S.prices[s.code] = Math.max(1, Math.round(p * (1 + DRIFT + gauss() * VOL)));
    }
  }
}

/* ---------- 账户汇总 ---------- */
function accountOf(userId) {
  const acc = db.prepare('SELECT * FROM maple_accounts WHERE user_id=?').get(userId);
  if (!acc) return null;
  const holdings = db.prepare('SELECT code,shares,avg_cost_cents FROM maple_holdings WHERE user_id=? AND shares>0 ORDER BY code').all(userId)
    .map(h => {
      const price = S.prices[h.code] || 0;
      const value = price * h.shares, cost = h.avg_cost_cents * h.shares;
      return {
        code: h.code, name: BY_CODE[h.code] ? BY_CODE[h.code].name : h.code,
        shares: h.shares, avg_cost_cents: h.avg_cost_cents, price_cents: price,
        value_cents: value, profit_cents: value - cost,
        profit_pct: cost ? Math.round((value - cost) / cost * 10000) / 100 : 0,
      };
    });
  const marketValue = holdings.reduce((a, h) => a + h.value_cents, 0);
  const total = acc.balance_cents + marketValue;
  return {
    joined: true, balance_cents: acc.balance_cents, market_value_cents: marketValue,
    total_cents: total, profit_cents: total - INIT_CENTS,
    profit_pct: Math.round((total - INIT_CENTS) / INIT_CENTS * 10000) / 100,
    holdings, joined_at: acc.joined_at,
  };
}
function allTotals() {
  const accs = db.prepare(`SELECT a.user_id, a.balance_cents, a.joined_at, u.username, u.account
    FROM maple_accounts a LEFT JOIN users u ON u.id=a.user_id`).all();
  const holds = db.prepare('SELECT user_id,code,shares,avg_cost_cents FROM maple_holdings WHERE shares>0').all();
  const mv = new Map(), cost = new Map();
  for (const h of holds) {
    mv.set(h.user_id, (mv.get(h.user_id) || 0) + (S.prices[h.code] || 0) * h.shares);
    cost.set(h.user_id, (cost.get(h.user_id) || 0) + h.avg_cost_cents * h.shares);
  }
  return accs.map(a => {
    const market = mv.get(a.user_id) || 0;
    const total = a.balance_cents + market;
    return {
      user_id: a.user_id, username: a.username || a.account || ('用户' + a.user_id),
      balance_cents: a.balance_cents, market_value_cents: market,
      cost_cents: cost.get(a.user_id) || 0, total_cents: total,
      profit_cents: total - INIT_CENTS, joined_at: a.joined_at,
    };
  }).sort((x, y) => y.total_cents - x.total_cents || x.user_id - y.user_id);
}

/* ---------- 初始化：种子 K 线 + 首轮自动开 ---------- */
seedKlines();
S = loadState();
if (!S) startRound(1);
else { advance(); touchTodayKlines(0); }
const timer = setInterval(() => {
  try { if (advance()) broadcast('tick', marketPayload()); } catch {}
}, 1000);
timer.unref();

/* ---------- 用户接口 ---------- */
const userRouter = express.Router();
userRouter.use(auth);

userRouter.get('/state', (req, res) => {
  advance();
  const me = accountOf(req.userId);
  ok(res, { ...marketPayload(), joined: !!me, me: me || null, init_cents: INIT_CENTS });
});

userRouter.post('/join', (req, res) => {
  advance();
  const now = Date.now();
  db.prepare('INSERT OR IGNORE INTO maple_accounts(user_id,balance_cents,joined_at,updated_at) VALUES(?,?,?,?)')
    .run(req.userId, INIT_CENTS, now, now);
  ok(res, { ...marketPayload(), joined: true, me: accountOf(req.userId), init_cents: INIT_CENTS }, '已开户，90 万模拟资金到账');
});

userRouter.post('/trade', (req, res) => {
  advance();
  const body = req.body || {};
  const code = String(body.code || '');
  const side = String(body.side || '');
  const shares = Math.floor(Number(body.shares));
  if (!BY_CODE[code]) return fail(res, 400, '股票代码不合法');
  if (side !== 'buy' && side !== 'sell') return fail(res, 400, 'side 须为 buy 或 sell');
  if (!Number.isFinite(shares) || shares < 1 || shares > 10000000) return fail(res, 400, '股数须为 1–10000000 的整数');
  if (S.status !== 'running') return fail(res, 409, '本轮已砸盘，禁止交易，等庄家重置开新轮');
  const acc = db.prepare('SELECT * FROM maple_accounts WHERE user_id=?').get(req.userId);
  if (!acc) return fail(res, 409, '还没开户，先领取 90 万模拟资金');
  const price = S.prices[code];
  const boost = Math.min(1, 0.02 * (1 + shares / 100)); // 买入拉升/卖出压价，上限 100%
  const execPrice = side === 'buy'
    ? Math.max(1, Math.round(price * (1 + boost / 2)))   // 成交均价含一半滑点，防立即卖出套利
    : Math.max(1, Math.round(price * (1 - boost / 2)));
  const amount = execPrice * shares;
  const now = Date.now();
  try {
    db.exec('BEGIN IMMEDIATE');
    const fresh = db.prepare('SELECT * FROM maple_accounts WHERE user_id=?').get(req.userId);
    const hold = db.prepare('SELECT * FROM maple_holdings WHERE user_id=? AND code=?').get(req.userId, code);
    if (side === 'buy') {
      if (fresh.balance_cents < amount) throw Object.assign(new Error('模拟资金不足'), { status: 400 });
      const oldShares = hold ? hold.shares : 0;
      const oldCost = hold ? hold.avg_cost_cents * hold.shares : 0;
      const newAvg = Math.round((oldCost + amount) / (oldShares + shares)); // 成本摊薄
      db.prepare('UPDATE maple_accounts SET balance_cents=balance_cents-?, updated_at=? WHERE user_id=?').run(amount, now, req.userId);
      db.prepare(`INSERT INTO maple_holdings(user_id,code,shares,avg_cost_cents) VALUES(?,?,?,?)
        ON CONFLICT(user_id,code) DO UPDATE SET shares=excluded.shares, avg_cost_cents=excluded.avg_cost_cents`)
        .run(req.userId, code, oldShares + shares, newAvg);
    } else {
      if (!hold || hold.shares < shares) throw Object.assign(new Error('持仓不足'), { status: 400 });
      db.prepare('UPDATE maple_accounts SET balance_cents=balance_cents+?, updated_at=? WHERE user_id=?').run(amount, now, req.userId);
      if (hold.shares === shares) db.prepare('DELETE FROM maple_holdings WHERE user_id=? AND code=?').run(req.userId, code);
      else db.prepare('UPDATE maple_holdings SET shares=shares-? WHERE user_id=? AND code=?').run(shares, req.userId, code);
    }
    db.prepare('INSERT INTO maple_trades(user_id,code,side,shares,price_cents,amount_cents,round_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(req.userId, code, side, shares, execPrice, amount, S.round_id, now);
    // 成交后现价全幅移动
    S.prices[code] = Math.max(1, Math.round(price * (side === 'buy' ? 1 + boost : 1 - boost)));
    S.last_tick = now;
    const up = db.prepare('INSERT INTO maple_state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
    up.run('prices', JSON.stringify(S.prices));
    up.run('last_tick', String(S.last_tick));
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    return fail(res, e.status || 500, e.message || '交易失败');
  }
  touchTodayKlines(shares, code);
  broadcast('tick', marketPayload());
  ok(res, {
    code, side, shares, exec_price_cents: execPrice, amount_cents: amount,
    boost_pct: Math.round(boost * 10000) / 100,
    price_cents: S.prices[code], me: accountOf(req.userId), ...marketPayload(),
  }, side === 'buy' ? '买入成交' : '卖出成交');
});

userRouter.get('/klines/:code', (req, res) => {
  advance();
  const code = String(req.params.code || '');
  if (!BY_CODE[code]) return fail(res, 400, '股票代码不合法');
  let days = Math.floor(Number(req.query.days)) || 30;
  if (![30, 60, 90, 200].includes(days)) days = 30;
  const rows = db.prepare('SELECT day,open_cents,close_cents,high_cents,low_cents,volume FROM maple_klines WHERE code=? ORDER BY day DESC LIMIT ?')
    .all(code, days).reverse();
  ok(res, { code, name: BY_CODE[code].name, days, klines: rows });
});

userRouter.get('/rank', (req, res) => {
  advance();
  const all = allTotals();
  const list = all.slice(0, 50).map((r, i) => ({
    rank: i + 1, user_id: r.user_id, username: r.username,
    total_cents: r.total_cents, profit_cents: r.profit_cents, is_me: r.user_id === req.userId,
  }));
  const myIdx = all.findIndex(r => r.user_id === req.userId);
  ok(res, {
    round_id: S.round_id, status: S.status, participants: all.length, list,
    me: myIdx >= 0 ? { rank: myIdx + 1, total_cents: all[myIdx].total_cents, profit_cents: all[myIdx].profit_cents } : null,
  });
});

userRouter.get('/trades', (req, res) => {
  const rows = db.prepare('SELECT id,code,side,shares,price_cents,amount_cents,round_id,created_at FROM maple_trades WHERE user_id=? ORDER BY id DESC LIMIT 50')
    .all(req.userId)
    .map(r => ({ ...r, name: BY_CODE[r.code] ? BY_CODE[r.code].name : r.code }));
  ok(res, { trades: rows });
});

userRouter.get('/stream', (req, res) => {
  if (clients.size >= MAX_CLIENTS) return fail(res, 503, '对战房连接已满，请稍后再试');
  let mine = 0;
  for (const c of clients) if (c.userId === req.userId) mine++;
  if (mine >= MAX_PER_USER) return fail(res, 429, '同一账号连接过多');
  advance();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const client = { res, userId: req.userId, heartbeat: null };
  clients.add(client);
  res.write('event: init\ndata: ' + JSON.stringify(marketPayload()) + '\n\n');
  client.heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
  client.heartbeat.unref();
  const cleanup = () => { clearInterval(client.heartbeat); clients.delete(client); };
  req.on('close', cleanup);
  res.on('close', cleanup);
});

/* ---------- 庄家后台接口 ---------- */
const adminRouter = express.Router();
adminRouter.use(adminAuth);
adminRouter.use((req, res, next) => {
  if (hasPerm(req.admin, 'stock')) return next();
  return res.status(403).json({ code: 403, msg: permDeniedMsg('stock'), perm: 'stock' });
});

function overviewData() {
  advance();
  const all = allTotals();
  const buckets = [
    { label: '≥200万', min: 200000000 }, { label: '100–200万', min: 100000000 },
    { label: '90–100万', min: 90000000 }, { label: '50–90万', min: 50000000 },
    { label: '10–50万', min: 10000000 }, { label: '<10万', min: -Infinity },
  ];
  const distribution = buckets.map((b, i) => ({
    label: b.label,
    count: all.filter(r => r.total_cents >= b.min && (i === 0 || r.total_cents < buckets[i - 1].min)).length,
  }));
  return {
    ...marketPayload(),
    participants: all.length,
    total_assets_cents: all.reduce((a, r) => a + r.total_cents, 0),
    distribution,
    users: all.slice(0, 200),
    online_streams: clients.size,
  };
}
adminRouter.get('/overview', (req, res) => ok(res, overviewData()));

adminRouter.post('/crash', (req, res) => {
  advance();
  if (S.status !== 'running') return fail(res, 409, '本轮已经砸盘了');
  crashRound('admin');
  writeLog(req.admin.id, 'maple237_crash', 'stock', 0, { round_id: S.round_id }, req.ip);
  ok(res, overviewData(), '已砸盘');
});

adminRouter.post('/reset', (req, res) => {
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE maple_accounts SET balance_cents=?, updated_at=?').run(INIT_CENTS, now);
    db.prepare('DELETE FROM maple_holdings').run();
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return fail(res, 500, '重置失败'); }
  startRound(S.round_id + 1);
  broadcast('reset', marketPayload());
  writeLog(req.admin.id, 'maple237_reset', 'stock', 0, { round_id: S.round_id }, req.ip);
  ok(res, overviewData(), '已重置全员并开新轮');
});

adminRouter.post('/reset-user', (req, res) => {
  const userId = Math.floor(Number((req.body || {}).user_id));
  if (!userId) return fail(res, 400, 'user_id 不合法');
  const user = db.prepare('SELECT id FROM users WHERE id=?').get(userId);
  if (!user) return fail(res, 404, '用户不存在');
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO maple_accounts(user_id,balance_cents,joined_at,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET balance_cents=excluded.balance_cents, updated_at=excluded.updated_at`)
      .run(userId, INIT_CENTS, now, now);
    db.prepare('DELETE FROM maple_holdings WHERE user_id=?').run(userId);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return fail(res, 500, '重置失败'); }
  writeLog(req.admin.id, 'maple237_reset_user', 'user', userId, {}, req.ip);
  ok(res, overviewData(), '该用户已恢复 90 万并清持仓');
});

adminRouter.post('/settings', (req, res) => {
  const sec = Math.floor(Number((req.body || {}).duration_sec));
  if (!Number.isFinite(sec) || sec < 10 || sec > 3600) return fail(res, 400, '时长须为 10–3600 秒');
  db.prepare("INSERT INTO site_settings(key,value) VALUES('maple_duration_sec',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(String(sec));
  writeLog(req.admin.id, 'maple237_settings', 'stock', 0, { duration_sec: sec }, req.ip);
  ok(res, { duration_sec: sec, applied: 'next_round' }, '已保存，下一轮生效');
});

module.exports = { userRouter, adminRouter };
