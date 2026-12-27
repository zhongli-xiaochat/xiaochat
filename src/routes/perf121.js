/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (v1.12.1) 加速引擎：真实性能数据通道
// - GET  /api/perf/ping       轻量测速端点（客户端实测往返延迟，服务端只回时间戳）
// - GET  /api/perf/defaults   面板开关默认值（后台可配）
// - POST /api/perf/report     客户端上报真实采样（延迟/启动/缓存命中/版本），落库供后台概览
// - GET  /admin/api/perf/overview  全站性能概览（接口耗时分布=服务端实测、客户端采样聚合、版本分布）
// - POST /admin/api/perf/defaults  后台改开关默认值
// 数据口径：全部来自真实请求计时与客户端真实采样，无采样时返回空/0 并标注，前端显示「暂无数据」。
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { JWT_SECRET } = require('../middleware/auth');
const { adminAuth, isOwner, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
const cfg = require('../utils/config');
const perf1171 = require('../utils/perf1171');

db.exec(`CREATE TABLE IF NOT EXISTS perf_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 0,
  version_name TEXT DEFAULT '',
  latency_ms INTEGER DEFAULT -1,
  startup_ms INTEGER DEFAULT -1,
  cache_hit_rate REAL DEFAULT -1,
  cache_hits INTEGER DEFAULT 0,
  cache_miss INTEGER DEFAULT 0,
  saved_bytes INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_perf_samples_t ON perf_samples(created_at);`);

/* 服务端接口耗时实测：环形缓冲最近 2000 条 /api 请求（路径归一化去数字段） */
const apiTimings = [];
function timingMiddleware(req, res, next) {
  if (!req.path.startsWith('/api/') && !req.path.startsWith('/admin/api/')) return next();
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const p = req.path.replace(/\/\d+(?=\/|$)/g, '/:id');
    apiTimings.push({ p, ms: Math.round(ms * 10) / 10, at: Date.now(), code: res.statusCode });
    if (apiTimings.length > 2000) apiTimings.splice(0, apiTimings.length - 2000);
  });
  next();
}

const DEFAULTS = { prefetch: 1, localCache: 1, saveData: 0, smoothAnim: 0, autoClean: 1 };
function readDefaults() {
  try {
    const raw = cfg.getSetting('perf_panel_defaults');
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {}
  return { ...DEFAULTS };
}

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const router = express.Router();

/* v1.23.57 /perf/ping 由 server fastPing 生效，删重复死路由 */
router.get('/perf/defaults', (req, res) => ok(res, readDefaults()));

router.post('/perf/report', (req, res) => {
  let uid = 0;
  try {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) uid = jwt.verify(h.slice(7), JWT_SECRET).uid || 0; // (v1.15) 令牌字段是 uid，旧版读 .id 恒为 0，采样全记匿名
  } catch {}
  const b = req.body || {};
  const num = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
  try {
    db.prepare(`INSERT INTO perf_samples(user_id, version_name, latency_ms, startup_ms, cache_hit_rate, cache_hits, cache_miss, saved_bytes, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      uid, String(b.version || '').slice(0, 20),
      Math.round(num(b.latencyMs, -1, 60000, -1)),
      Math.round(num(b.startupMs, -1, 120000, -1)),
      num(b.cacheHitRate, -1, 1, -1),
      Math.round(num(b.cacheHits, 0, 1e7, 0)),
      Math.round(num(b.cacheMiss, 0, 1e7, 0)),
      Math.round(num(b.savedBytes, 0, 1e10, 0)),
      Date.now());
    /* 只留最近 30 天采样，防表膨胀 */
    db.prepare('DELETE FROM perf_samples WHERE created_at < ?').run(Date.now() - 30 * 864e5);
  } catch {}
  ok(res, { saved: true });
});

const adminRouter = express.Router();
adminRouter.use('/perf', adminAuth); /* 只拦本模块路径，勿挡其他 /admin/api 路由 */
adminRouter.get('/perf/overview', (req, res) => {
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'dashboard') && !hasPerm(req.admin, 'system'))
    return res.status(403).json({ code: 403, msg: permDeniedMsg('dashboard'), perm: 'dashboard' }); // (v1.15.1)
  const since = Date.now() - 7 * 864e5;
  const agg = db.prepare(`SELECT COUNT(*) c,
      AVG(CASE WHEN latency_ms>=0 THEN latency_ms END) lat_avg,
      AVG(CASE WHEN startup_ms>=0 THEN startup_ms END) start_avg,
      AVG(CASE WHEN cache_hit_rate>=0 THEN cache_hit_rate END) hit_avg,
      SUM(cache_hits) hits, SUM(cache_miss) miss, SUM(saved_bytes) saved,
      COUNT(DISTINCT user_id) users
    FROM perf_samples WHERE created_at>=?`).get(since);
  const latRows = db.prepare('SELECT latency_ms v FROM perf_samples WHERE created_at>=? AND latency_ms>=0 ORDER BY latency_ms').all(since).map(r => r.v);
  const pct = q => latRows.length ? latRows[Math.min(latRows.length - 1, Math.floor(latRows.length * q))] : null;
  const versions = db.prepare(`SELECT version_name v, COUNT(*) c FROM perf_samples
    WHERE created_at>=? AND version_name<>'' GROUP BY version_name ORDER BY c DESC LIMIT 10`).all(since);
  /* 接口耗时分布（服务端实测，最近缓冲） */
  const byPath = {};
  for (const t of apiTimings) {
    const e = byPath[t.p] || (byPath[t.p] = { p: t.p, n: 0, sum: 0, max: 0, err: 0, arr: [] });
    e.n++; e.sum += t.ms; e.max = Math.max(e.max, t.ms); e.arr.push(t.ms); if (t.code >= 500) e.err++;
  }
  const apis = Object.values(byPath).map(e => { const s=[...e.arr].sort((a,b)=>a-b); return { path: e.p, count: e.n, avgMs: Math.round(e.sum / e.n * 10) / 10, p95Ms: s[Math.min(s.length-1,Math.floor(s.length*0.95))], maxMs: e.max, errors: e.err }; })
    .sort((a, b) => b.avgMs - a.avgMs).slice(0, 20);
  const allMs = apiTimings.map(t => t.ms).sort((a, b) => a - b);
  ok(res, {
    windowDays: 7,
    samples: agg.c || 0, users: agg.users || 0,
    latencyAvgMs: agg.lat_avg == null ? null : Math.round(agg.lat_avg),
    latencyP50Ms: pct(0.5), latencyP95Ms: pct(0.95),
    startupAvgMs: agg.start_avg == null ? null : Math.round(agg.start_avg),
    cacheHitRateAvg: agg.hit_avg == null ? null : Math.round(agg.hit_avg * 1000) / 1000,
    cacheHits: agg.hits || 0, cacheMiss: agg.miss || 0, savedBytes: agg.saved || 0,
    versions,
    apiWindow: { count: apiTimings.length, p50Ms: allMs.length ? allMs[Math.floor(allMs.length * 0.5)] : null, p95Ms: allMs.length ? allMs[Math.floor(allMs.length * 0.95)] : null },
    slowestApis: apis,
    eventLoop: perf1171.eventLoopStats(), // v1.17.1 事件循环延迟
    defaults: readDefaults(),
  });
});
adminRouter.post('/perf/defaults', (req, res) => {
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'system') && !hasPerm(req.admin, 'siteset'))
    return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' }); // (v1.15.1) 配置写收紧
  const b = req.body || {};
  const next = { ...readDefaults() };
  for (const k of Object.keys(DEFAULTS)) if (b[k] !== undefined) next[k] = b[k] ? 1 : 0;
  cfg.setSetting('perf_panel_defaults', JSON.stringify(next), req.admin && req.admin.id, '加速引擎开关默认值');
  ok(res, next);
});

module.exports = { router, adminRouter, timingMiddleware };
