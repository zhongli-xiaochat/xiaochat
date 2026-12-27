/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.2 延迟专项后端工具：进程内 LRU 热点缓存 / Bloom 防穿透 / ETag 304 /
// 接口 P95 环形缓冲统计 / 页面请求数上报聚合 / HTTP 版本计数 / 限流与超时降级配置 /
// 视频 ABR 档位配置 / 股票 tick 短键映射表。
// 口径：全部为进程内状态（重启清零，后台面板标注 since）；私有数据缓存键必含 userId，
// 绝不跨用户共享；配置落 site_settings（经 utils/config 留版本可回滚）。
const crypto = require('crypto');
const { cloneJson } = require('./safeparse1298'); /* fix1299 脏JSON不500 */

/* ---------------- LRU（带 TTL + 命中统计） ---------------- */
class LRU {
  constructor(max = 512, ttlMs = 3000) {
    this.max = Math.max(1, Math.floor(max) || 512);
    this.ttlMs = Math.max(0, Math.floor(ttlMs) || 0);
    this.map = new Map(); // key -> {v, exp}
    this.hits = 0; this.misses = 0; this.evictions = 0; this.expired = 0;
  }
  get(key, now = Date.now()) {
    const e = this.map.get(key);
    if (!e) { this.misses++; return undefined; }
    if (e.exp && e.exp <= now) { this.map.delete(key); this.expired++; this.misses++; return undefined; }
    this.map.delete(key); this.map.set(key, e); // 触摸到队尾（最近使用）
    this.hits++;
    return e.v;
  }
  set(key, value, ttlMs) {
    const ttl = ttlMs == null ? this.ttlMs : Math.max(0, Math.floor(ttlMs) || 0);
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { v: value, exp: ttl ? Date.now() + ttl : 0 });
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value);
      this.evictions++;
    }
    return value;
  }
  has(key, now = Date.now()) {
    const e = this.map.get(key);
    if (!e) return false;
    if (e.exp && e.exp <= now) { this.map.delete(key); this.expired++; return false; }
    return true;
  }
  delete(key) { return this.map.delete(key); }
  clear() { this.map.clear(); }
  stats() {
    const total = this.hits + this.misses;
    return { size: this.map.size, max: this.max, ttl_ms: this.ttlMs, hits: this.hits, misses: this.misses,
      hit_rate: total ? Math.round(this.hits / total * 1000) / 1000 : null, evictions: this.evictions, expired: this.expired };
  }
}

/* ---------------- Bloom 过滤器（双重哈希） ----------------
 * 用途（防穿透）：记录「已知不存在」的键（图片缺失等）。
 * mightContain=false => 一定不在负缓存集合，可直接走源站；
 * mightContain=true  => 可能在集合，再查精确负缓存 LRU 确认，
 * 布隆假阳性只多一次 LRU 查询，绝不误杀真实存在的资源。 */
class Bloom {
  constructor(bits = 16384, hashes = 4) {
    this.bits = Math.max(64, Math.floor(bits) || 16384);
    this.hashes = Math.max(1, Math.min(16, Math.floor(hashes) || 4));
    this.bytes = new Uint8Array(Math.ceil(this.bits / 8));
    this.added = 0;
  }
  _pos(key) {
    const s = String(key);
    let h1 = 2166136261, h2 = 5381;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = (Math.imul(h2, 33) ^ c) | 0;
    }
    h1 >>>= 0; h2 = (h2 >>> 0) || 1;
    const out = [];
    for (let i = 0; i < this.hashes; i++) out.push((h1 + i * h2) % this.bits);
    return out;
  }
  add(key) {
    for (const p of this._pos(key)) this.bytes[p >> 3] |= (1 << (p & 7));
    this.added++;
    return this;
  }
  mightContain(key) {
    for (const p of this._pos(key)) if (!(this.bytes[p >> 3] & (1 << (p & 7)))) return false;
    return true;
  }
  clear() { this.bytes.fill(0); this.added = 0; }
  stats() {
    let set = 0;
    for (const b of this.bytes) { let x = b; while (x) { x &= x - 1; set++; } }
    return { bits: this.bits, hashes: this.hashes, added: this.added, fill_ratio: Math.round(set / this.bits * 1000) / 1000 };
  }
}

/* 热点缓存（BFF 私有数据，键含 userId）+ 负缓存（缺失资源防穿透） */
const hotCache = new LRU(512, 3000);
const negativeCache = new LRU(1024, 30000);
const negativeBloom = new Bloom(16384, 4);
function markMissing(key) { negativeBloom.add(key); negativeCache.set(key, 1, 30000); }
function isKnownMissing(key) {
  if (!negativeBloom.mightContain(key)) return false; // 一定没被标记过缺失
  return negativeCache.get(key) !== undefined;        // 精确确认，假阳性不误杀
}
function clearMissing(key) { negativeCache.delete(key); } // Bloom 不可删，靠精确层失效

/* ---------------- ETag / 304 ---------------- */
function etagFor(body) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  return '"' + crypto.createHash('sha1').update(buf).digest('hex') + '"';
}
function ifNoneMatchHit(req, etag) {
  const inm = req.headers && req.headers['if-none-match'];
  if (!inm) return false;
  return String(inm).split(',').map(s => s.trim().replace(/^W\//, '')).some(t => t === '*' || t === etag);
}
/* 给 res.json 套 ETag：内容未变回 304 空体。私有数据默认 private, no-cache
 * （可存但每次校验）；调用方已设 Cache-Control 时不覆盖。 */
function etagMiddleware(opts = {}) {
  const cacheControl = opts.cacheControl || 'private, no-cache';
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const origJson = res.json.bind(res);
    res.json = (obj) => {
      if (res.headersSent || res.statusCode !== 200) return origJson(obj);
      let body;
      try { body = JSON.stringify(obj); } catch { return origJson(obj); }
      const etag = etagFor(body);
      res.setHeader('ETag', etag);
      if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', cacheControl);
      if (ifNoneMatchHit(req, etag)) return res.status(304).end();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(body);
    };
    next();
  };
}

/* ---------------- 热点缓存中间件（须挂在 auth 之后） ----------------
 * 键 = userId + method + originalUrl，私有数据按用户隔离；
 * 命中回存量 body 并同样走 ETag/304；只缓存 200 JSON。 */
function hotCacheMiddleware(opts = {}) {
  const ttlMs = opts.ttlMs == null ? 2000 : opts.ttlMs;
  const cache = opts.cache || hotCache;
  return (req, res, next) => {
    if (req.method !== 'GET') return next();
    const uid = req.userId || req.admin && req.admin.id || 0;
    const key = uid + '|' + req.originalUrl;
    const hit = cache.get(key);
    if (hit) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('ETag', hit.etag);
      res.setHeader('Cache-Control', 'private, no-cache');
      if (ifNoneMatchHit(req, hit.etag)) return res.status(304).end();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(hit.body);
    }
    const origJson = res.json.bind(res);
    res.json = (obj) => {
      if (res.headersSent || res.statusCode !== 200) return origJson(obj);
      let body;
      try { body = JSON.stringify(obj); } catch { return origJson(obj); }
      const etag = etagFor(body);
      if (!(obj && Array.isArray(obj.degraded) && obj.degraded.length)) cache.set(key, { body, etag }, ttlMs); /* 降级结果不缓存 */
      res.setHeader('X-Cache', 'MISS');
      res.setHeader('ETag', etag);
      if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'private, no-cache');
      if (ifNoneMatchHit(req, etag)) return res.status(304).end();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(body);
    };
    next();
  };
}

/* ---------------- 配置（site_settings，带 5 秒进程内缓存） ---------------- */
const CFG_KEYS = {
  rate_limit: 'latency1172_rate_limit',
  timeout: 'latency1172_timeout',
  abr: 'latency1172_abr',
};
const DEFAULTS = {
  // 限流默认关：站内已有全局 600/min/IP，本开关是延迟面板的附加闸，站长开启才生效
  rate_limit: { enabled: false, window_ms: 60000, max_per_ip: 300, per_user_per_min: 600, burst: 60, scope: 'api' },
  // 超时降级：BFF 聚合超过 timeout_ms 后跳过未执行的次要区块（字段降级 null），不整单 500
  timeout: { enabled: true, timeout_ms: 800, api_ms: 800, upload_ms: 60000, slow_threshold_ms: 300, degrade_mode: 'null-fields' },
  abr: {
    enabled: true, default: '720p',
    levels: [
      { name: '360p', width: 640, height: 360, bitrate_kbps: 600, audio_kbps: 64 },
      { name: '480p', width: 854, height: 480, bitrate_kbps: 1100, audio_kbps: 96 },
      { name: '720p', width: 1280, height: 720, bitrate_kbps: 2200, audio_kbps: 128 },
      { name: '1080p', width: 1920, height: 1080, bitrate_kbps: 4500, audio_kbps: 160 },
    ],
    note: '档位为播放端选档与转码目标配置；实际可用档以视频 renditions 已生成文件为准',
  },
};
const _cfgCache = new Map(); // name -> {at, value}
function _db() { return require('../db'); }
function getConfig(name) {
  const hit = _cfgCache.get(name);
  if (hit && Date.now() - hit.at < 5000) return hit.value;
  let value = cloneJson(DEFAULTS[name]);
  try {
    const r = _db().prepare('SELECT value FROM site_settings WHERE key=?').get(CFG_KEYS[name]);
    if (r && r.value) {
      const saved = JSON.parse(r.value);
      if (saved && typeof saved === 'object') value = { ...value, ...saved };
    }
  } catch {}
  _cfgCache.set(name, { at: Date.now(), value });
  return value;
}
function setConfig(name, value, adminId) {
  const json = JSON.stringify(value);
  try { require('./config').setSetting(CFG_KEYS[name], json, adminId || 0, 'latency1172 ' + name); }
  catch {
    _db().prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(CFG_KEYS[name], json);
  }
  _cfgCache.set(name, { at: Date.now(), value });
  return value;
}
const clampInt = (v, min, max, dft) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dft;
};
function sanitizeRateLimit(patch, cur) {
  const b = patch || {};
  /* (v1.17.4) 后台表单字段 per_ip_per_min/per_user_per_min/burst 与内部 max_per_ip 同步落库、真生效 */
  const perIp = b.per_ip_per_min != null ? b.per_ip_per_min : b.max_per_ip;
  return {
    enabled: b.enabled != null ? !!b.enabled : !!cur.enabled,
    window_ms: clampInt(b.window_ms, 1000, 3600000, cur.window_ms),
    max_per_ip: clampInt(perIp, 10, 100000, cur.max_per_ip),
    per_ip_per_min: clampInt(perIp, 10, 100000, cur.per_ip_per_min != null ? cur.per_ip_per_min : cur.max_per_ip),
    per_user_per_min: clampInt(b.per_user_per_min, 10, 100000, cur.per_user_per_min != null ? cur.per_user_per_min : 600),
    burst: clampInt(b.burst, 0, 100000, cur.burst != null ? cur.burst : 60),
    scope: ['api', 'bff', 'all'].includes(b.scope) ? b.scope : cur.scope,
  };
}
function sanitizeTimeout(patch, cur) {
  const b = patch || {};
  /* (v1.17.4) 表单 api_ms 与内部 timeout_ms（BFF 降级真生效）同步；upload_ms/slow 一并持久化 */
  const apiMs = b.api_ms != null ? b.api_ms : b.timeout_ms;
  const timeoutMs = clampInt(apiMs, 50, 30000, cur.timeout_ms);
  return {
    enabled: b.enabled != null ? !!b.enabled : !!cur.enabled,
    timeout_ms: timeoutMs,
    api_ms: timeoutMs,
    upload_ms: clampInt(b.upload_ms != null ? b.upload_ms : b.slow_ms, 1000, 600000, cur.upload_ms != null ? cur.upload_ms : 60000),
    slow_threshold_ms: clampInt(b.slow_threshold_ms, 10, 30000, cur.slow_threshold_ms),
    degrade_mode: ['null-fields', 'stale-cache'].includes(b.degrade_mode) ? b.degrade_mode : cur.degrade_mode,
  };
}
function sanitizeAbr(patch, cur) {
  const b = patch || {};
  let levels = cur.levels;
  if (Array.isArray(b.levels)) {
    levels = b.levels.slice(0, 8).map(l => ({
      name: String((l && l.name) || '').slice(0, 16) || 'custom',
      width: clampInt(l && l.width, 160, 3840, 640),
      height: clampInt(l && l.height, 90, 2160, 360),
      bitrate_kbps: clampInt(l && l.bitrate_kbps, 100, 50000, 600),
      audio_kbps: clampInt(l && l.audio_kbps, 32, 512, 96),
    })).filter(l => l.width > 0 && l.height > 0);
    if (!levels.length) levels = cur.levels;
    levels.sort((a, b2) => a.height - b2.height);
  }
  const names = levels.map(l => l.name);
  return {
    enabled: b.enabled != null ? !!b.enabled : !!cur.enabled,
    default: names.includes(b.default) ? b.default : (names.includes(cur.default) ? cur.default : names[names.length - 1]),
    levels,
    note: DEFAULTS.abr.note,
  };
}

/* ---------------- 接口统计：环形缓冲 + P50/P95/P99 ---------------- */
const STATS_SINCE = Date.now();
const ROUTE_CAP = 300, SAMPLE_CAP = 200;
const routeStats = new Map(); // "GET /api/x/:id" -> {samples:[], count, errors, totalMs, maxMs, statuses:{}}
const httpVersions = new Map(); // "1.1" -> count
let totalRequests = 0, totalErrors = 0, rateLimitedCount = 0;
function normalizePath(p) {
  return String(p || '/').split('?')[0]
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/:hash')
    .slice(0, 160);
}
function recordRequest(method, path, status, ms, httpVersion) {
  totalRequests++;
  if (status >= 500) totalErrors++;
  const hv = String(httpVersion || 'unknown');
  httpVersions.set(hv, (httpVersions.get(hv) || 0) + 1);
  const key = method + ' ' + normalizePath(path);
  let r = routeStats.get(key);
  if (!r) {
    if (routeStats.size >= ROUTE_CAP) routeStats.delete(routeStats.keys().next().value);
    r = { samples: [], count: 0, errors: 0, totalMs: 0, maxMs: 0, statuses: {}, lastAt: 0 };
    routeStats.set(key, r);
  }
  r.count++; r.totalMs += ms; r.lastAt = Date.now();
  if (ms > r.maxMs) r.maxMs = ms;
  if (status >= 400) r.errors++;
  r.statuses[status] = (r.statuses[status] || 0) + 1;
  r.samples.push(Math.round(ms * 10) / 10);
  if (r.samples.length > SAMPLE_CAP) r.samples.shift();
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1));
  return sorted[i];
}
function routeSummary(limit = 50) {
  const rows = [];
  for (const [key, r] of routeStats) {
    const s = [...r.samples].sort((a, b) => a - b);
    rows.push({
      route: key, count: r.count, errors: r.errors,
      error_rate: r.count ? Math.round(r.errors / r.count * 1000) / 1000 : 0,
      avg_ms: r.count ? Math.round(r.totalMs / r.count * 10) / 10 : 0,
      p50_ms: percentile(s, 50), p95_ms: percentile(s, 95), p99_ms: percentile(s, 99),
      max_ms: Math.round(r.maxMs * 10) / 10, sample_size: s.length, last_at: r.lastAt,
    });
  }
  rows.sort((a, b) => (b.p95_ms || 0) - (a.p95_ms || 0));
  return rows.slice(0, Math.max(1, Math.min(300, limit || 50)));
}

/* 页面请求数：前端上报（每页打开时发一次 {page, requests, duration_ms}） */
const pageStats = new Map(); // page -> {views, requests, totalDurationMs, lastAt}
function recordPageReport(report) {
  const page = String((report && report.page) || '').replace(/[^\w\-/#.]/g, '').slice(0, 80) || 'unknown';
  const requests = clampInt(report && report.requests, 0, 10000, 0);
  const duration = clampInt(report && report.duration_ms, 0, 600000, 0);
  let p = pageStats.get(page);
  if (!p) {
    if (pageStats.size >= 200) pageStats.delete(pageStats.keys().next().value);
    p = { views: 0, requests: 0, totalDurationMs: 0, lastAt: 0 };
    pageStats.set(page, p);
  }
  p.views++; p.requests += requests; p.totalDurationMs += duration; p.lastAt = Date.now();
  return { page, views: p.views, requests: p.requests };
}
function pageSummary(limit = 30) {
  return [...pageStats.entries()].map(([page, p]) => ({
    page, views: p.views, requests: p.requests,
    avg_requests_per_view: p.views ? Math.round(p.requests / p.views * 10) / 10 : 0,
    avg_duration_ms: p.views ? Math.round(p.totalDurationMs / p.views) : 0,
    last_at: p.lastAt,
  })).sort((a, b) => b.views - a.views).slice(0, Math.max(1, Math.min(200, limit || 30)));
}

function eventLoop() {
  try { return require('./perf1171').eventLoopStats(); }
  catch { return { available: false }; }
}
function dashboard() {
  const routes = routeSummary(50);
  const allSamples = [];
  for (const r of routeStats.values()) allSamples.push(...r.samples);
  allSamples.sort((a, b) => a - b);
  return {
    since: STATS_SINCE, uptime_ms: Date.now() - STATS_SINCE,
    total_requests: totalRequests, total_errors_5xx: totalErrors,
    overall: { p50_ms: percentile(allSamples, 50), p95_ms: percentile(allSamples, 95), p99_ms: percentile(allSamples, 99), sample_size: allSamples.length },
    routes,
    pages: pageSummary(30),
    http_versions: Object.fromEntries([...httpVersions.entries()].sort()),
    event_loop: eventLoop(),
    cache: { hot: hotCache.stats(), negative: negativeCache.stats(), negative_bloom: negativeBloom.stats() },
    rate_limit: getConfig('rate_limit'),
    timeout: getConfig('timeout'),
    /* (v1.17.4) 后台延迟看板前端契约别名（真实同源数据，不编数） */
    summary: { p50_ms: percentile(allSamples, 50), p95_ms: percentile(allSamples, 95), p99_ms: percentile(allSamples, 99),
      avg_ms: allSamples.length ? Math.round(allSamples.reduce((a, x) => a + x, 0) / allSamples.length * 10) / 10 : null,
      requests: totalRequests, qps: Math.round(totalRequests / Math.max(1, (Date.now() - STATS_SINCE) / 1000) * 10) / 10,
      error_rate: totalRequests ? Math.round(totalErrors / totalRequests * 10000) / 10000 : 0,
      timeout_rate: null, rate_limited: rateLimitedCount },
    endpoints: routeSummary(50).map(r => ({ ...r, path: r.route.replace(/^[A-Z]+ /, ''), method: (r.route.match(/^[A-Z]+/) || [''])[0] })),
    pages: pageSummary(30).map(p => ({ page: p.page, samples: p.views, avg_requests: p.avg_requests_per_view, total_requests: p.requests })),
    trend: [],
    config: latencyConfigOut(),
    abr: getConfig('abr'),
    memory: (() => { const m = process.memoryUsage(); return { rss_mb: Math.round(m.rss / 1048576), heap_used_mb: Math.round(m.heapUsed / 1048576) }; })(),
    note: '进程内统计，服务重启清零；P95 基于每路由最近 ' + SAMPLE_CAP + ' 个样本环形缓冲',
  };
}

/* (v1.17.4) 后台「限流/超时配置」表单契约：读写同一份 site_settings 配置、保存即热生效 */
function latencyConfigOut() {
  const rl = getConfig('rate_limit'), to = getConfig('timeout');
  return {
    rate_limit: { enabled: !!rl.enabled, per_user_per_min: rl.per_user_per_min != null ? rl.per_user_per_min : 600,
      per_ip_per_min: rl.per_ip_per_min != null ? rl.per_ip_per_min : rl.max_per_ip, burst: rl.burst != null ? rl.burst : 60,
      window_ms: rl.window_ms, max_per_ip: rl.max_per_ip, scope: rl.scope },
    timeout: { enabled: to.enabled !== false, api_ms: to.api_ms != null ? to.api_ms : to.timeout_ms,
      upload_ms: to.upload_ms != null ? to.upload_ms : 60000, slow_ms: to.upload_ms != null ? to.upload_ms : 60000,
      timeout_ms: to.timeout_ms, slow_threshold_ms: to.slow_threshold_ms, degrade_mode: to.degrade_mode },
    slow_threshold_ms: to.slow_threshold_ms,
  };
}
function setLatencyConfig(patch, adminId) {
  const b = patch || {};
  const rlIn = b.rate_limit || b.rateLimit || null;
  const toIn = { ...(b.timeout || b.timeouts || {}) };
  if (b.slow_threshold_ms != null) toIn.slow_threshold_ms = b.slow_threshold_ms;
  if (rlIn) setConfig('rate_limit', sanitizeRateLimit(rlIn, getConfig('rate_limit')), adminId);
  if (Object.keys(toIn).length) setConfig('timeout', sanitizeTimeout(toIn, getConfig('timeout')), adminId);
  return latencyConfigOut();
}

/* ---------------- 全局统计 + 附加限流中间件（server 挂载） ---------------- */
const _rateHits = new Map(); // ip -> [ts]
function statsMiddleware(req, res, next) {
  const t0 = process.hrtime.bigint();
  const reqPath = req.path; // 入口捕获：finish 时 req.path 已被 /api 路由剥掉前缀
  const isApi = reqPath.startsWith('/api/') || reqPath.startsWith('/admin/api/');
  // 附加限流闸（后台开关，默认关）：scope=bff 只拦 BFF，api 拦全部 /api（不含后台），all 两者
  try {
    const rl = getConfig('rate_limit');
    if (rl.enabled && req.method !== 'OPTIONS') {
      const inScope = rl.scope === 'bff' ? req.path.startsWith('/api/bff/')
        : rl.scope === 'all' ? isApi
        : req.path.startsWith('/api/');
      if (inScope && req.path !== '/api/perf/ping') {
        const now = Date.now();
        const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
        /* (v1.17.4) per_ip + burst 突发容量为 IP 上限；带令牌请求另按令牌哈希做 per_user 限流（不存令牌原文） */
        const ipLimit = rl.max_per_ip + (Number(rl.burst) || 0);
        const authz = String(req.headers.authorization || '');
        /* v1.23.19 已登录只按用户计（令牌哈希键，不存原文），未登录才按 IP——共享出口不连坐 */
        const checks = authz && rl.per_user_per_min
          ? [{ key: 'u:' + crypto.createHash('sha256').update(authz).digest('hex').slice(0, 16), limit: rl.per_user_per_min + (Number(rl.burst) || 0) }]
          : [{ key: 'ip:' + ip, limit: ipLimit }];
        for (const c of checks) {
          const arr = (_rateHits.get(c.key) || []).filter(t => now - t < rl.window_ms);
          if (arr.length >= c.limit) {
            _rateHits.set(c.key, arr); rateLimitedCount++;
            res.setHeader('Retry-After', String(Math.max(1, Math.ceil((rl.window_ms - (now - arr[0])) / 1000))));
            return res.status(429).json({ code: 429, msg: '请求过于频繁（延迟面板限流闸）' });
          }
          c.arr = arr;
        }
        for (const c of checks) { c.arr.push(now); _rateHits.set(c.key, c.arr); }
        if (_rateHits.size > 5000) _rateHits.clear();
      }
    }
  } catch {}
  if (isApi) {
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      try { recordRequest(req.method, reqPath, res.statusCode, ms, req.httpVersion); } catch {}
    });
  } else {
    // 非 API 也计 HTTP 版本（静态页走 HTTP/2 与否后台要看），不进路由表
    const hv = String(req.httpVersion || 'unknown');
    httpVersions.set(hv, (httpVersions.get(hv) || 0) + 1);
  }
  next();
}

/* ---------------- 股票 tick 短键映射（与 stock-live compact 同口径，不改 stock-live） ---------------- */
const STOCK_TICK_FIELD_MAP = {
  k: 'key', p: 'price_cents', b: 'base_cents', pc: 'prev_close_cents',
  c: 'change_pct', j: 'jump_pct', s: 'state_code', v: 'vol_shares', h: 'heat',
  bd: 'bid_cents', ak: 'ask_cents', bq: 'bid_qty', aq: 'ask_qty',
  g: 'big_code', u: 'suspended',
};
const STOCK_TICK_STATE_MAP = { 1: 'up', '-1': 'down', 0: 'flat', 2: 'surge', '-2': 'plunge' };
const STOCK_TICK_BIG_MAP = { 1: 'buy', '-1': 'sell', 0: '' };
function expandTick(o, at) {
  if (!o || typeof o !== 'object') return null;
  return {
    key: o.k, price_cents: o.p, base_cents: o.b, prev_close_cents: o.pc,
    change_pct: o.c, jump_pct: o.j, state: STOCK_TICK_STATE_MAP[o.s] || 'flat',
    vol_shares: o.v, heat: o.h, bid_cents: o.bd, ask_cents: o.ak,
    bid_qty: o.bq, ask_qty: o.aq, big: STOCK_TICK_BIG_MAP[o.g] || '',
    suspended: !!o.u, at: at || Date.now(),
  };
}

module.exports = {
  LRU, Bloom, hotCache, negativeCache, negativeBloom, markMissing, isKnownMissing, clearMissing,
  etagFor, ifNoneMatchHit, etagMiddleware, hotCacheMiddleware,
  getConfig, setConfig, sanitizeRateLimit, sanitizeTimeout, sanitizeAbr, clampInt, latencyConfigOut, setLatencyConfig,
  recordRequest, recordPageReport, routeSummary, pageSummary, dashboard, statsMiddleware, normalizePath,
  STOCK_TICK_FIELD_MAP, STOCK_TICK_STATE_MAP, STOCK_TICK_BIG_MAP, expandTick,
};
