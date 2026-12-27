/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.17.0 算法后端：BM25 搜索 / 快刷推荐（热度衰减+UCB 赛马）/ 亲密度 / 群活跃 /
 * 虚拟股票洞察（筹码·资金流·波动·异动）/ 图片 dHash 查重 / 后台算法中心（权重配置+差分隐私聚合）。
 * 挂载（server.js 各加一行）：
 *   app.use('/api', require('./routes/v1170-algo').userRouter);
 *   app.use('/admin/api', require('./routes/v1170-algo').adminRouter); // 须在主 admin 路由之前
 * 口径：只读现有业务表做聚合排序；计数全部来自真实行为，不造假数；
 * 股票为平台虚拟标的，洞察结果标注 virtual；后台聚合统计经拉普拉斯加噪（差分隐私）。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const algo = require('../utils/algorithm-engine');
const market = require('../utils/market');
const { cloneJson } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`
CREATE TABLE IF NOT EXISTS algo_config (
  key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '{}',
  updated_by INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS algo_image_hashes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  dhash TEXT NOT NULL, ref TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_algo_img_hash ON algo_image_hashes(dhash);
CREATE INDEX IF NOT EXISTS idx_algo_img_user ON algo_image_hashes(user_id, id);
CREATE TABLE IF NOT EXISTS algo_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
`);

const ok = (res, data) => res.json({ code: 0, ok: true, data });
const fail = (res, code, msg) => res.status(code).json({ code, msg });
const DAY = 86400000;

/* ---------- 可调权重（algo_config 表，5 秒缓存热生效） ---------- */
const DEFAULT_CONFIG = {
  feed_weights: { ...algo.DEFAULT_FEED_WEIGHTS },
  feed_half_life_hours: 6,        // 热度衰减半衰期
  feed_explore_ratio: 0.15,       // 赛马探索位比例
  search_k1: 1.2, search_b: 0.75, // BM25 参数
  dhash_threshold: 6,             // 汉明距离 <= 此值判近重复
  dp_epsilon: 1.0,                // 差分隐私预算（越小噪声越大）
};
const CONFIG_RANGES = {
  feed_half_life_hours: [0.5, 168], feed_explore_ratio: [0, 0.9],
  search_k1: [0.2, 3], search_b: [0, 1], dhash_threshold: [0, 32], dp_epsilon: [0.05, 10],
};
let cfgCache = null, cfgCacheAt = 0;
function getConfig() {
  if (cfgCache && Date.now() - cfgCacheAt < 5000) return cfgCache;
  const cfg = cloneJson(DEFAULT_CONFIG);
  try {
    const row = db.prepare("SELECT value FROM algo_config WHERE key='weights'").get();
    if (row) {
      const saved = JSON.parse(row.value || '{}');
      for (const k of Object.keys(DEFAULT_CONFIG)) {
        if (k === 'feed_weights' && saved.feed_weights && typeof saved.feed_weights === 'object') {
          for (const wk of Object.keys(DEFAULT_CONFIG.feed_weights))
            if (Number.isFinite(Number(saved.feed_weights[wk])))
              cfg.feed_weights[wk] = algo.clamp(saved.feed_weights[wk], 0, 2);
        } else if (Number.isFinite(Number(saved[k]))) {
          const [lo, hi] = CONFIG_RANGES[k] || [0, 1e9];
          cfg[k] = algo.clamp(saved[k], lo, hi);
        }
      }
    }
  } catch {}
  cfgCache = cfg; cfgCacheAt = Date.now();
  return cfg;
}
function saveConfig(patch, actorId) {
  const cfg = getConfig();
  const next = cloneJson(cfg);
  if (patch.feed_weights && typeof patch.feed_weights === 'object')
    for (const wk of Object.keys(DEFAULT_CONFIG.feed_weights))
      if (patch.feed_weights[wk] !== undefined)
        next.feed_weights[wk] = algo.clamp(patch.feed_weights[wk], 0, 2);
  for (const k of Object.keys(CONFIG_RANGES))
    if (patch[k] !== undefined) next[k] = algo.clamp(patch[k], ...CONFIG_RANGES[k]);
  db.prepare(`INSERT INTO algo_config(key,value,updated_by,updated_at) VALUES ('weights',?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
    .run(JSON.stringify(next), actorId || 0, Date.now());
  cfgCache = next; cfgCacheAt = Date.now();
  return next;
}
function audit(actorId, action, detail) {
  try {
    db.prepare('INSERT INTO algo_audit(actor_id,action,detail,created_at) VALUES (?,?,?,?)')
      .run(actorId || 0, action, String(detail || '').slice(0, 300), Date.now());
  } catch {}
}
/* 可选表探测（video_events/video_shares35 由其它路由建表，未加载时降级） */
const tableCache = new Map();
function hasTable(name) {
  if (!tableCache.has(name)) {
    let found = false;
    try { found = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name); } catch {}
    if (found) tableCache.set(name, true); // 只缓存阳性，表后建也能自愈
    return found;
  }
  return true;
}
const escLike = s => String(s).replace(/[%_\\]/g, c => '\\' + c);

const userRouter = express.Router();

/* ---------- BM25 搜索：用户 / 群 / 动态标题 ---------- */
userRouter.get('/algo/search', auth, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 64);
  if (!q) return fail(res, 400, '请输入搜索关键词');
  const type = ['all', 'user', 'group', 'moment'].includes(req.query.type) ? req.query.type : 'all';
  const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
  const cfg = getConfig();
  const bmOpts = { k1: cfg.search_k1, b: cfg.search_b, limit };
  // 候选预筛：关键词子串 LIKE（转义通配符），再 BM25 精排；候选集即语料（idf 口径见报告）
  const like = '%' + escLike(q) + '%';
  const out = { q, users: [], groups: [], moments: [] };
  if (type === 'all' || type === 'user') {
    const rows = db.prepare(`SELECT id, account, username, avatar, signature FROM users
      WHERE status='active' AND (username LIKE ? ESCAPE '\\' OR account LIKE ? ESCAPE '\\' OR signature LIKE ? ESCAPE '\\')
      ORDER BY last_active_at DESC LIMIT 500`).all(like, like, like);
    out.users = algo.bm25(q, rows.map(r => ({
      id: r.id, account: r.account, username: r.username, avatar: r.avatar, signature: r.signature || '',
      text: `${r.username} ${r.username} ${r.account} ${r.signature || ''}`, // 昵称加权（重复计入词频）
    })), bmOpts).map(({ text, ...r }) => r);
  }
  if (type === 'all' || type === 'group') {
    const rows = db.prepare(`SELECT g.id, g.name, g.avatar, g.announcement,
        (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count
      FROM groups g WHERE g.name LIKE ? ESCAPE '\\' OR g.announcement LIKE ? ESCAPE '\\'
      ORDER BY g.id DESC LIMIT 500`).all(like, like);
    out.groups = algo.bm25(q, rows.map(r => ({
      id: r.id, name: r.name, avatar: r.avatar, member_count: r.member_count,
      text: `${r.name} ${r.name} ${r.announcement || ''}`,
    })), bmOpts).map(({ text, ...r }) => r);
  }
  if (type === 'all' || type === 'moment') {
    const rows = db.prepare(`SELECT m.id, m.user_id, m.title, m.content, m.tags, m.channel, m.created_at,
        u.username AS author_name
      FROM moments m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.visibility='public' AND (m.title LIKE ? ESCAPE '\\' OR m.content LIKE ? ESCAPE '\\')
      ORDER BY m.id DESC LIMIT 500`).all(like, like);
    out.moments = algo.bm25(q, rows.map(r => {
      let tags = []; try { tags = JSON.parse(r.tags || '[]'); } catch {}
      return {
        id: r.id, user_id: r.user_id, author_name: r.author_name || '', title: r.title || '',
        snippet: String(r.content || '').slice(0, 120), channel: r.channel || 'moment', created_at: r.created_at,
        text: `${r.title || ''} ${r.title || ''} ${tags.join(' ')} ${String(r.content || '').slice(0, 500)}`,
      };
    }), bmOpts).map(({ text, ...r }) => r);
  }
  ok(res, out);
});

/* ---------- 快刷推荐：热度衰减 + 权重排序 + UCB 赛马 ---------- */
userRouter.get('/algo/feed-rank', auth, (req, res) => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 30)));
  const cfg = getConfig();
  const now = Date.now();
  // 快刷作品 = channel='kuaishuai' 或带视频的动态；无数据时降级为全部公开动态并标注
  let rows = db.prepare(`SELECT m.id, m.user_id, m.title, m.content, m.videos, m.views, m.created_at,
      u.username AS author_name, u.avatar AS author_avatar
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.channel='kuaishuai' OR (m.videos IS NOT NULL AND m.videos<>'[]' AND m.videos<>''))
    ORDER BY m.id DESC LIMIT 500`).all();
  let degraded = false;
  if (!rows.length) {
    degraded = true;
    rows = db.prepare(`SELECT m.id, m.user_id, m.title, m.content, m.videos, m.views, m.created_at,
        u.username AS author_name, u.avatar AS author_avatar
      FROM moments m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.visibility='public' ORDER BY m.id DESC LIMIT 500`).all();
  }
  if (!rows.length) return ok(res, { items: [], degraded, note: '暂无可推荐内容' });
  const ids = rows.map(r => r.id);
  const ph = ids.map(() => '?').join(',');
  const agg = new Map(ids.map(id => [id, { likes: 0, comments: 0, favs: 0, shares: 0, watch: 0, complete: 0, watchMs: 0 }]));
  const fill = (sql, fn) => { try { for (const r of db.prepare(sql).all(...ids)) fn(r); } catch {} };
  fill(`SELECT moment_id id, COUNT(*) c FROM moment_likes WHERE moment_id IN (${ph}) GROUP BY moment_id`,
    r => { agg.get(r.id).likes = r.c; });
  fill(`SELECT target_id id, COUNT(*) c FROM comments WHERE target_type='moment' AND target_id IN (${ph}) GROUP BY target_id`,
    r => { agg.get(r.id).comments = r.c; });
  fill(`SELECT moment_id id, COUNT(*) c FROM moment_favs WHERE moment_id IN (${ph}) GROUP BY moment_id`,
    r => { agg.get(r.id).favs = r.c; });
  if (hasTable('video_shares35'))
    fill(`SELECT moment_id id, COUNT(*) c FROM video_shares35 WHERE moment_id IN (${ph}) GROUP BY moment_id`,
      r => { agg.get(r.id).shares = r.c; });
  if (hasTable('video_events'))
    fill(`SELECT moment_id id, kind, COUNT(*) c, COALESCE(SUM(watch_ms),0) ms FROM video_events
          WHERE moment_id IN (${ph}) GROUP BY moment_id, kind`, r => {
      const a = agg.get(r.id); if (!a) return;
      if (r.kind === 'watch') { a.watch += r.c; a.watchMs += r.ms; }
      if (r.kind === 'complete') { a.complete += r.c; a.watchMs += r.ms; }
      if (r.kind === 'share') a.shares += r.c;
    });
  // 指标归一化：log1p 压缩长尾后除以本批最大值（相对热度，非造假计数）
  const raw = rows.map(r => {
    const a = agg.get(r.id);
    const pulls = Math.max(a.watch, r.views || 0);
    return { r, a, pulls, completion: a.watch > 0 ? Math.min(1, a.complete / a.watch) : 0 };
  });
  const maxOf = k => Math.max(1, ...raw.map(x => Math.log1p(x.a[k])));
  const maxLike = maxOf('likes'), maxComment = maxOf('comments'), maxShare = maxOf('shares'), maxFav = maxOf('favs');
  const items = raw.map(({ r, a, pulls, completion }) => {
    const engagement = a.likes + a.comments * 2 + a.shares * 2 + a.favs;
    const heat = algo.heatDecay(engagement, (now - (r.created_at || now)) / 1000, cfg.feed_half_life_hours * 3600);
    return {
      id: r.id, user_id: r.user_id, author_name: r.author_name || '', author_avatar: r.author_avatar || '',
      title: r.title || '', snippet: String(r.content || '').slice(0, 120), created_at: r.created_at,
      stats: { likes: a.likes, comments: a.comments, favs: a.favs, shares: a.shares, watch: a.watch, complete: a.complete, views: r.views || 0 },
      completion, like: Math.log1p(a.likes) / maxLike, comment: Math.log1p(a.comments) / maxComment,
      share: Math.log1p(a.shares) / maxShare, save: Math.log1p(a.favs) / maxFav,
      createdAt: r.created_at || now, heat: Math.round(heat * 100) / 100,
      pulls, rewardRate: pulls > 0 ? Math.min(1, engagement / pulls) : 0,
    };
  });
  const ranked = algo.rankFeed(items, cfg.feed_weights, now)
    .map(x => ({ ...x, rankScore: Math.round((x.rankScore + Math.min(0.2, x.heat / 500)) * 10000) / 10000 }));
  // 赛马种子：同用户同小时稳定，避免每次刷新乱序
  const seed = `feed:${req.userId}:${Math.floor(now / 3600000)}`;
  const raced = algo.horseRaceRank(ranked, { exploreRatio: cfg.feed_explore_ratio, seed, limit });
  ok(res, {
    degraded, weights: cfg.feed_weights, half_life_hours: cfg.feed_half_life_hours,
    explore_ratio: cfg.feed_explore_ratio,
    items: raced.map(({ completion, like, comment, share, save, createdAt, pulls, rewardRate, ...x }) => x),
  });
});

/* ---------- 亲密度 ---------- */
function intimacyOf(me, peer) {
  const since = Date.now() - 90 * DAY;
  const msg = db.prepare(`SELECT COUNT(*) c, COUNT(DISTINCT date(created_at/1000,'unixepoch','localtime')) d
    FROM messages WHERE created_at>=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))`)
    .get(since, me, peer, peer, me);
  const files = db.prepare(`SELECT COUNT(*) c FROM messages WHERE created_at>=? AND type<>'text'
    AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))`).get(since, me, peer, peer, me).c;
  const likes = db.prepare(`SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id
    WHERE (ml.user_id=? AND m.user_id=?) OR (ml.user_id=? AND m.user_id=?)`).get(me, peer, peer, me).c;
  const follow = db.prepare(`SELECT COUNT(*) c FROM follows
    WHERE (follower_id=? AND followee_id=?) OR (follower_id=? AND followee_id=?)`).get(me, peer, peer, me).c;
  let sparkDays = 0;
  try {
    const pair = me < peer ? [me, peer] : [peer, me];
    const s = db.prepare('SELECT days FROM sparks WHERE a=? AND b=?').get(pair[0], pair[1]);
    sparkDays = s ? s.days || 0 : 0;
  } catch {}
  const score = algo.socialAffinity({
    messages: msg.c, activeDays: msg.d, mutualLikes: likes, fileShares: files,
    sparkDays, mutualFollow: follow >= 2,
  });
  return {
    peer_id: peer, score,
    detail: { messages_90d: msg.c, active_days_90d: msg.d, file_shares_90d: files, mutual_likes: likes, spark_days: sparkDays, mutual_follow: follow >= 2 },
  };
}
userRouter.get('/algo/intimacy', auth, (req, res) => {
  const peer = Math.floor(Number(req.query.peer_id) || 0);
  if (peer) {
    if (peer === req.userId) return fail(res, 400, '不能计算与自己的亲密度');
    const u = db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(peer);
    if (!u) return fail(res, 404, '用户不存在');
    return ok(res, { ...intimacyOf(req.userId, peer), username: u.username, avatar: u.avatar });
  }
  // 无 peer：按近 90 天消息量取 Top 好友逐个算
  const since = Date.now() - 90 * DAY;
  const peers = db.prepare(`SELECT CASE WHEN from_id=? THEN to_id ELSE from_id END AS peer, COUNT(*) c
    FROM messages WHERE created_at>=? AND (from_id=? OR to_id=?)
    GROUP BY peer ORDER BY c DESC LIMIT 20`).all(req.userId, since, req.userId, req.userId);
  const list = peers.map(p => {
    const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(p.peer) || {};
    return { ...intimacyOf(req.userId, p.peer), username: u.username || '', avatar: u.avatar || '' };
  }).sort((a, b) => b.score - a.score);
  ok(res, { list });
});

/* ---------- 群活跃度 ---------- */
function groupActivityOf(gid) {
  const since = Date.now() - 7 * DAY;
  const members = db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(gid).c;
  const act = db.prepare(`SELECT COUNT(*) c, COUNT(DISTINCT from_id) u FROM messages_group
    WHERE group_id=? AND created_at>=?`).get(gid, since);
  return {
    group_id: gid, member_count: members, messages_7d: act.c, active_members_7d: act.u,
    score: algo.groupActivityScore({ messages7d: act.c, activeMembers7d: act.u, memberCount: members }),
  };
}
userRouter.get('/algo/group-activity', auth, (req, res) => {
  const gid = Math.floor(Number(req.query.group_id) || 0);
  if (gid) {
    const g = db.prepare('SELECT id, name, avatar FROM groups WHERE id=?').get(gid);
    if (!g) return fail(res, 404, '群不存在');
    const member = db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
    if (!member) return fail(res, 403, '你不在该群内');
    return ok(res, { ...groupActivityOf(gid), name: g.name, avatar: g.avatar });
  }
  const mine = db.prepare(`SELECT g.id, g.name, g.avatar FROM group_members gm JOIN groups g ON g.id=gm.group_id
    WHERE gm.user_id=? LIMIT 100`).all(req.userId);
  ok(res, {
    list: mine.map(g => ({ ...groupActivityOf(g.id), name: g.name, avatar: g.avatar }))
      .sort((a, b) => b.score - a.score),
  });
});

/* ---------- 虚拟股票洞察：筹码 / 资金流 / 波动 / 异动 ---------- */
function resolveStock(codeParam) {
  let raw = String(codeParam || '').trim(); try { raw = decodeURIComponent(raw); } catch {} /* fix1298 畸形编码不500 */
  if (!raw) return null;
  if (market.byCode[raw]) return market.byCode[raw];
  const upper = raw.toUpperCase();
  if (upper === 'GOLD') return { code: 'GOLD', name: '黄金', market: 'GOLD', sector: '贵金属', base_cents: 61200, real: 1 };
  return market.STOCKS.find(s => s.code === raw || s.code === upper) || null;
}
userRouter.get('/algo/stock-insight/:code', auth, (req, res) => {
  const st = resolveStock(req.params.code);
  if (!st) return fail(res, 404, '标的不存在');
  const key = st.market === 'GOLD' ? 'GOLD' : st.market + ':' + st.code;
  const q = market.quote(st);
  const candles = market.candles(st, 60);
  const closes = candles.map(c => c.close);
  const returns = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0) returns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  const lastReturn = returns.length ? returns[returns.length - 1] : 0;
  const anomaly = algo.zScore(lastReturn, returns.slice(0, -1));
  const ema = new algo.Ema(0.15); closes.forEach(c => ema.push(c));
  const kalman = new algo.Kalman1D({ q: 0.01, r: 0.5 }); closes.forEach(c => kalman.update(c));
  // 筹码/资金流：真实虚拟成交记录 stock_trades（近 30 天）；无成交时筹码降级为持仓成本分布
  const since30 = Date.now() - 30 * DAY, since7 = Date.now() - 7 * DAY;
  const trades = db.prepare(`SELECT side, shares, price_cents, amount_cents, created_at FROM stock_trades
    WHERE code_key=? AND created_at>=? ORDER BY id DESC LIMIT 5000`).all(key, since30);
  let chipSource = 'trades';
  let chip = algo.virtualChipDistribution(
    trades.map(t => ({ price: t.price_cents / 100, quantity: t.shares })), 12);
  if (!chip.length) {
    chipSource = 'holdings_cost';
    const holdings = db.prepare(`SELECT avg_cost_cents, shares FROM stock_holdings
      WHERE code_key=? AND shares>0 LIMIT 5000`).all(key);
    chip = algo.virtualChipDistribution(
      holdings.map(h => ({ price: h.avg_cost_cents / 100, quantity: h.shares })), 12);
  }
  const flow7 = algo.virtualOrderFlow(trades.filter(t => t.created_at >= since7)
    .map(t => ({ side: t.side, amount: t.amount_cents })));
  const signal = algo.marketSignal(q.prev_close_cents, q.price_cents,
    q.vol_shares > 0 ? 1 : 0);
  ok(res, {
    virtual: true, note: '平台虚拟标的，非真实股市；筹码/资金流来自站内虚拟成交记录',
    code: st.code, key, name: st.name, market: st.market, sector: st.sector,
    quote: {
      price_cents: q.price_cents, prev_close_cents: q.prev_close_cents,
      change_pct: q.change_pct, vol_shares: q.vol_shares, suspended: q.suspended,
    },
    signal, volatility_score: algo.volatilityScore(returns),
    anomaly: { last_return_pct: Math.round(lastReturn * 10000) / 100, z: Math.round(anomaly.z * 100) / 100, anomalous: anomaly.anomalous, reason: anomaly.reason },
    trend: { ema_cents: Math.round(ema.value || q.price_cents), kalman_cents: Math.round(kalman.x || q.price_cents) },
    chip: { source: chipSource, buckets: chip },
    fund_flow_7d_cents: flow7,
    trades_30d: trades.length,
  });
});

/* ---------- 图片 dHash 查重登记 ---------- */
const dhashBuckets = new Map(); // uid -> TokenBucket（防刷登记）
userRouter.post('/algo/image-dhash', auth, (req, res) => {
  let bucket = dhashBuckets.get(req.userId);
  if (!bucket) { bucket = new algo.TokenBucket({ capacity: 30, refillPerSecond: 0.5 }); dhashBuckets.set(req.userId, bucket); }
  if (!bucket.take()) return fail(res, 429, '操作太频繁，请稍后再试');
  const b = req.body || {};
  const width = Math.floor(Number(b.width) || 0), height = Math.floor(Number(b.height) || 0);
  let gray = null;
  if (Array.isArray(b.gray)) gray = b.gray;
  else if (typeof b.gray_base64 === 'string') {
    if (b.gray_base64.length > 2_800_000) return fail(res, 413, '灰度数据过大，请先缩小图片');
    gray = Buffer.from(b.gray_base64, 'base64');
  }
  if (!gray || width < 9 || height < 8 || width * height > 4_000_000 || gray.length < width * height)
    return fail(res, 400, '请提供灰度数组 gray 或 gray_base64 及 width/height（至少 9x8）');
  let hash;
  try { hash = algo.dHashFromGray(gray, width, height); }
  catch { return fail(res, 400, '灰度矩阵不合法'); }
  const threshold = getConfig().dhash_threshold;
  // 全表汉明比对有界：只比最近 5000 条登记（查重窗口口径）
  const rows = db.prepare('SELECT id, user_id, dhash, ref, created_at FROM algo_image_hashes ORDER BY id DESC LIMIT 5000').all();
  const matches = [];
  let othersCount = 0;
  for (const r of rows) {
    let dist; try { dist = algo.hammingDistance(hash, r.dhash); } catch { continue; }
    if (dist > threshold) continue;
    if (r.user_id === req.userId) matches.push({ id: r.id, ref: r.ref, distance: dist, created_at: r.created_at });
    else othersCount++; // 他人只报数量不报明细（隐私）
  }
  let registeredId = null;
  if (b.register !== false) {
    const info = db.prepare('INSERT INTO algo_image_hashes(user_id,dhash,ref,created_at) VALUES (?,?,?,?)')
      .run(req.userId, hash, String(b.ref || '').slice(0, 200), Date.now());
    registeredId = Number(info.lastInsertRowid);
  }
  ok(res, {
    dhash: hash, threshold, duplicate: matches.length > 0 || othersCount > 0,
    own_matches: matches.slice(0, 20), others_match_count: othersCount, registered_id: registeredId,
  });
});

/* ---------- 后台算法中心 ---------- */
const adminRouter = express.Router();
adminRouter.use('/algo', adminAuth);
adminRouter.use('/algo', (req, res, next) => {
  if (isOwner(req.admin) || hasPerm(req.admin, 'system') || hasPerm(req.admin, 'security')) return next();
  return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' });
});
const ENGINE_INVENTORY = [
  'FEC-XOR', 'PriorityQueue', 'ExponentialBackoff', 'EMA', 'SlidingWindow', '3σ-Anomaly',
  'BM25', 'Jaccard', 'LRU', 'BloomFilter', 'ConsistentHash', 'GossipVersion', 'TokenBucket',
  'ReplayGuard', 'RiskScore', 'HMAC', 'HeatDecay+RankFeed', 'UCB-HorseRace', 'ABR', 'VAD',
  'JitterBuffer', 'Intimacy', 'GroupActivity', 'EmotionHint', 'ChipDistribution', 'OrderFlow',
  'Volatility', 'MarketSignal', 'CreditScore', 'VirtualLimit/Tax', 'dHash', 'Kalman1D', 'DP-Laplace',
];
adminRouter.get('/algo/center', (req, res) => {
  const cfg = getConfig();
  const since7 = Date.now() - 7 * DAY;
  const count = (sql, ...args) => { try { return db.prepare(sql).get(...args).c; } catch { return 0; } };
  const raw = {
    users_active: count("SELECT COUNT(*) c FROM users WHERE status='active'"),
    groups: count('SELECT COUNT(*) c FROM groups'),
    moments_public: count("SELECT COUNT(*) c FROM moments WHERE visibility='public'"),
    messages_7d: count('SELECT COUNT(*) c FROM messages WHERE created_at>=?', since7),
    group_messages_7d: count('SELECT COUNT(*) c FROM messages_group WHERE created_at>=?', since7),
    video_events_7d: hasTable('video_events')
      ? count('SELECT COUNT(*) c FROM video_events WHERE created_at>=?', since7) : 0,
    stock_trades_7d: count('SELECT COUNT(*) c FROM stock_trades WHERE created_at>=?', since7),
    image_hashes: count('SELECT COUNT(*) c FROM algo_image_hashes'),
  };
  // 差分隐私：聚合计数加拉普拉斯噪声后再展示（epsilon 可调），不回原始精确值
  const noisy = {};
  for (const [k, v] of Object.entries(raw)) noisy[k] = algo.dpCount(v, cfg.dp_epsilon);
  ok(res, {
    config: cfg, config_ranges: CONFIG_RANGES,
    stats_dp: noisy, dp_epsilon: cfg.dp_epsilon,
    stats_note: '聚合统计经拉普拉斯差分隐私加噪（epsilon=' + cfg.dp_epsilon + '），为近似值非精确计数',
    engine: ENGINE_INVENTORY,
    audit: db.prepare('SELECT id, actor_id, action, detail, created_at FROM algo_audit ORDER BY id DESC LIMIT 50').all(),
  });
});
adminRouter.put('/algo/center/config', (req, res) => {
  const patch = req.body || {};
  const cfg = saveConfig(patch, req.admin.id);
  audit(req.admin.id, 'config_update', JSON.stringify(patch).slice(0, 300));
  ok(res, { config: cfg });
});

module.exports = { userRouter, adminRouter, getConfig, saveConfig, DEFAULT_CONFIG, intimacyOf, groupActivityOf };
