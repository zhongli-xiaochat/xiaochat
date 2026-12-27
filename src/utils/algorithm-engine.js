/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.17.0 算法引擎（移植重写自 xiaochat-201-ref 参考实现，适配 2 核 2G 部署）。
 * 纯函数/有界内存结构，零依赖（仅 node:crypto）。不接收私聊明文、人脸图/向量、精确位置。
 * 相对参考版的改进：中文 BM25 分词（CJK 二元组）、堆优先队列、一致性哈希二分查找、
 * UCB 赛马探索、拉普拉斯差分隐私加噪、dHash 汉明距离、ABR/抖动缓冲状态机、EMA 方差。 */
const crypto = require('node:crypto');

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

/* ---------- 基础哈希 / 随机 ---------- */
function hash32(value) {
  let h = 2166136261; const s = String(value);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
/* 确定性 PRNG（同种子同序列，用于赛马探索位/差分隐私可复现测试） */
function mulberry32(seed) {
  let a = hash32(seed);
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- FEC XOR 校验块（单块丢失恢复） ---------- */
function encodeXorParity(chunks) {
  if (!Array.isArray(chunks) || !chunks.length || chunks.length > 64) throw new Error('invalid_chunks');
  const arrays = chunks.map(x => Buffer.from(x)); const size = arrays[0].length;
  if (!size || arrays.some(x => x.length !== size)) throw new Error('chunk_size_mismatch');
  const parity = Buffer.alloc(size);
  for (const chunk of arrays) for (let i = 0; i < size; i++) parity[i] ^= chunk[i];
  return parity;
}
function recoverOneMissingChunk(chunks, parity) {
  if (!Array.isArray(chunks) || chunks.length > 64) throw new Error('invalid_chunks');
  const p = Buffer.from(parity); if (!p.length) throw new Error('invalid_parity');
  const missing = chunks.map((x, i) => (x == null ? i : -1)).filter(i => i >= 0);
  if (missing.length !== 1) throw new Error('exactly_one_missing_chunk_required');
  const out = Buffer.from(p);
  for (const chunk of chunks) if (chunk != null) {
    const b = Buffer.from(chunk); if (b.length !== out.length) throw new Error('chunk_size_mismatch');
    for (let i = 0; i < out.length; i++) out[i] ^= b[i];
  }
  return { index: missing[0], chunk: out };
}

/* ---------- 优先队列（二叉堆，大顶；同优先级 FIFO） ---------- */
class PriorityQueue {
  constructor(maxItems = 1000) { this.maxItems = Math.max(1, maxItems); this.heap = []; this.seq = 0; }
  get size() { return this.heap.length; }
  _less(a, b) { return a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq); }
  push(priority, value) {
    if (this.heap.length >= this.maxItems) return false;
    const item = { priority: num(priority), seq: this.seq++, value };
    const h = this.heap; h.push(item);
    let i = h.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (!this._less(h[i], h[p])) break;[h[i], h[p]] = [h[p], h[i]]; i = p; }
    return true;
  }
  peek() { return this.heap.length ? this.heap[0].value : undefined; }
  pop() {
    const h = this.heap; if (!h.length) return undefined;
    const top = h[0]; const last = h.pop();
    if (h.length) {
      h[0] = last; let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1; let m = i;
        if (l < h.length && this._less(h[l], h[m])) m = l;
        if (r < h.length && this._less(h[r], h[m])) m = r;
        if (m === i) break;[h[i], h[m]] = [h[m], h[i]]; i = m;
      }
    }
    return top.value;
  }
}

/* ---------- 指数退避（带抖动） ---------- */
function exponentialBackoff(attempt, baseMs = 500, maxMs = 30000, jitter = 0.2, rand = Math.random) {
  const raw = Math.min(maxMs, baseMs * Math.pow(2, clamp(attempt, 0, 16)));
  const j = clamp(jitter, 0, 1);
  return Math.round(raw * (1 - j + rand() * j * 2));
}

/* ---------- EMA（含方差估计） ---------- */
class Ema {
  constructor(alpha = 0.2) { this.alpha = clamp(alpha, 0.001, 1); this.value = null; this.variance = 0; this.count = 0; }
  push(x) {
    const n = Number(x); if (!Number.isFinite(n)) return this.value;
    if (this.value == null) { this.value = n; this.variance = 0; }
    else {
      const diff = n - this.value;
      this.value += this.alpha * diff;
      this.variance = (1 - this.alpha) * (this.variance + this.alpha * diff * diff);
    }
    this.count++; return this.value;
  }
  get sd() { return Math.sqrt(this.variance); }
}

/* ---------- 滑动窗口限流 ---------- */
class SlidingWindow {
  constructor({ windowMs = 60000, max = 60 } = {}) { this.windowMs = windowMs; this.max = max; this.hits = []; }
  _prune(now) { let i = 0; while (i < this.hits.length && now - this.hits[i] >= this.windowMs) i++; if (i) this.hits.splice(0, i); }
  hit(now = Date.now()) {
    this._prune(now);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now); return true;
  }
  count(now = Date.now()) { this._prune(now); return this.hits.length; }
  retryAfterMs(now = Date.now()) {
    this._prune(now);
    return this.hits.length >= this.max && this.hits.length ? Math.max(0, this.hits[0] + this.windowMs - now) : 0;
  }
}

/* ---------- 3σ 异常检测 ---------- */
function zScore(value, samples) {
  const xs = (Array.isArray(samples) ? samples : []).map(Number).filter(Number.isFinite);
  if (xs.length < 5) return { z: 0, mean: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0, sd: 0, anomalous: false, reason: 'insufficient_samples' };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  const z = sd ? (num(value) - mean) / sd : 0;
  return { z, mean, sd, anomalous: Math.abs(z) >= 3, reason: Math.abs(z) >= 3 ? 'three_sigma' : 'normal' };
}
/* 对序列逐点做滚动 3σ（用此前窗口判当前点），返回异动点下标 */
function anomalyScan(series, window = 30) {
  const xs = (Array.isArray(series) ? series : []).map(Number);
  const out = [];
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i])) continue;
    const hist = xs.slice(Math.max(0, i - window), i).filter(Number.isFinite);
    const r = zScore(xs[i], hist);
    if (r.anomalous) out.push({ index: i, value: xs[i], z: Math.round(r.z * 100) / 100 });
  }
  return out;
}

/* ---------- 分词 + BM25（中文二元组 + 拉丁词） ---------- */
function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];
  const runs = s.match(/[\p{L}\p{N}]+/gu) || [];
  for (const run of runs) {
    if (/^[a-z0-9]+$/.test(run)) { tokens.push(run.slice(0, 32)); continue; }
    // CJK 等表意文字：单字 + 相邻二元组（无词典分词的经典近似）
    const chars = [...run];
    for (let i = 0; i < chars.length; i++) {
      tokens.push(chars[i]);
      if (i + 1 < chars.length) tokens.push(chars[i] + chars[i + 1]);
    }
  }
  return tokens.slice(0, 4000);
}
function bm25(query, documents, { k1 = 1.2, b = 0.75, limit = 50 } = {}) {
  const docs = (Array.isArray(documents) ? documents : []).slice(0, 5000)
    .map(d => ({ raw: d, terms: tokenize(typeof d === 'string' ? d : (d.text || d.title || '')) }));
  if (!docs.length) return [];
  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  const avg = docs.reduce((s, d) => s + d.terms.length, 0) / docs.length || 1;
  const df = new Map(q.map(t => [t, 0]));
  const tfMaps = docs.map(d => {
    const m = new Map();
    for (const t of d.terms) m.set(t, (m.get(t) || 0) + 1);
    for (const t of q) if (m.has(t)) df.set(t, df.get(t) + 1);
    return m;
  });
  return docs.map((d, i) => {
    let score = 0;
    for (const term of q) {
      const tf = tfMaps[i].get(term) || 0; if (!tf) continue;
      const n = df.get(term) || 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      // 二元组命中比单字更有区分度，轻微加权
      const w = [...term].length > 1 ? 1.6 : 1;
      score += w * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * d.terms.length / avg));
    }
    return { ...(typeof d.raw === 'object' ? d.raw : { text: d.raw }), score: Math.round(score * 10000) / 10000 };
  }).filter(x => x.score > 0).sort((a, b2) => b2.score - a.score).slice(0, limit);
}

/* ---------- Jaccard 相似度 ---------- */
function jaccardSimilarity(a, b) {
  const A = new Set(Array.isArray(a) ? a : []), B = new Set(Array.isArray(b) ? b : []);
  if (!A.size && !B.size) return 1;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/* ---------- LRU 缓存（容量 + TTL） ---------- */
class LruCache {
  constructor(maxEntries = 512, maxAgeMs = 300000) {
    this.maxEntries = Math.max(1, maxEntries); this.maxAgeMs = maxAgeMs; this.map = new Map();
  }
  get(key, now = Date.now()) {
    const v = this.map.get(key); if (!v) return undefined;
    if (this.maxAgeMs > 0 && now - v.at > this.maxAgeMs) { this.map.delete(key); return undefined; }
    this.map.delete(key); this.map.set(key, v); return v.value;
  }
  set(key, value, now = Date.now()) {
    this.map.delete(key); this.map.set(key, { value, at: now });
    while (this.map.size > this.maxEntries) this.map.delete(this.map.keys().next().value);
  }
  delete(key) { return this.map.delete(key); }
  clear() { this.map.clear(); }
  get size() { return this.map.size; }
}

/* ---------- Bloom 过滤器 ---------- */
class BloomFilter {
  constructor(bits = 8192, hashes = 4) {
    this.bits = Math.max(64, bits); this.hashes = Math.max(1, hashes);
    this.bytes = new Uint8Array(Math.ceil(this.bits / 8)); this.added = 0;
  }
  _positions(value) {
    const s = String(value); let h1 = 2166136261, h2 = 0x9e3779b9;
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619);
      h2 = Math.imul(h2 ^ s.charCodeAt(i), 2246822519);
    }
    h1 >>>= 0; h2 = (h2 >>> 0) || 1;
    return Array.from({ length: this.hashes }, (_, i) => ((h1 + Math.imul(i, h2)) >>> 0) % this.bits);
  }
  add(value) { for (const n of this._positions(value)) this.bytes[n >> 3] |= 1 << (n & 7); this.added++; }
  mightContain(value) { return this._positions(value).every(n => (this.bytes[n >> 3] & (1 << (n & 7))) !== 0); }
  /* 估算已插入元素数（由置位数反推） */
  estimatedCount() {
    let set = 0; for (const byte of this.bytes) { let x = byte; while (x) { set += x & 1; x >>= 1; } }
    if (set >= this.bits) return Infinity;
    return Math.round(-(this.bits / this.hashes) * Math.log(1 - set / this.bits));
  }
}

/* ---------- 一致性哈希环（虚拟节点 + 二分查找） ---------- */
class ConsistentHashRing {
  constructor(nodes = [], replicas = 64) { this.replicas = Math.max(1, replicas); this.points = []; this.rebuild(nodes); }
  rebuild(nodes) {
    this.points = [];
    for (const node of [...new Set((nodes || []).map(String))])
      for (let i = 0; i < this.replicas; i++) this.points.push({ hash: hash32(`${node}#${i}`), node });
    this.points.sort((a, b) => a.hash - b.hash);
  }
  get(key) {
    if (!this.points.length) return null;
    const h = hash32(String(key));
    let lo = 0, hi = this.points.length - 1, ans = 0;
    if (h > this.points[hi].hash) return this.points[0].node;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (this.points[mid].hash >= h) { ans = mid; hi = mid - 1; } else lo = mid + 1; }
    return this.points[ans].node;
  }
  /* 取 key 顺时针方向 n 个不同节点（副本放置） */
  getN(key, n = 2) {
    const out = []; if (!this.points.length) return out;
    const h = hash32(String(key));
    let start = this.points.findIndex(p => p.hash >= h); if (start < 0) start = 0;
    for (let i = 0; i < this.points.length && out.length < n; i++) {
      const node = this.points[(start + i) % this.points.length].node;
      if (!out.includes(node)) out.push(node);
    }
    return out;
  }
}
function partitionHash(key, nodes) {
  const list = (Array.isArray(nodes) ? nodes : []).filter(Boolean).map(String).sort();
  return list.length ? list[hash32(key) % list.length] : null;
}

/* ---------- Gossip 版本状态（LWW + origin 平局裁决） ---------- */
class VersionedGossipState {
  constructor() { this.values = new Map(); }
  merge(key, value, version, origin = '') {
    const old = this.values.get(key); const v = num(version);
    if (old && (old.version > v || (old.version === v && old.origin >= String(origin)))) return false;
    this.values.set(key, { value, version: v, origin: String(origin) }); return true;
  }
  mergeAll(entries) {
    let changed = 0;
    for (const e of entries || []) if (this.merge(e.key, e.value, e.version, e.origin)) changed++;
    return changed;
  }
  get(key) { return this.values.get(key) || null; }
  digest() { return [...this.values.entries()].map(([key, v]) => ({ key, version: v.version, origin: v.origin })); }
  snapshot() { return [...this.values.entries()].map(([key, v]) => ({ key, ...v })); }
}

/* ---------- 令牌桶 ---------- */
class TokenBucket {
  constructor({ capacity = 10, refillPerSecond = 1 } = {}) {
    this.capacity = Math.max(1, capacity); this.rate = Math.max(0.001, refillPerSecond);
    this.tokens = this.capacity; this.updatedAt = Date.now();
  }
  _refill(now) {
    const elapsed = Math.max(0, now - this.updatedAt) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.rate);
    this.updatedAt = now;
  }
  take(cost = 1, now = Date.now()) {
    this._refill(now);
    if (cost > this.tokens) return false;
    this.tokens -= cost; return true;
  }
  available(now = Date.now()) { this._refill(now); return this.tokens; }
  retryAfterMs(cost = 1, now = Date.now()) {
    this._refill(now);
    return cost <= this.tokens ? 0 : Math.ceil((cost - this.tokens) / this.rate * 1000);
  }
}

/* ---------- 重放防护（nonce + 时间窗） ---------- */
class ReplayGuard {
  constructor({ windowMs = 300000, maxEntries = 10000 } = {}) {
    this.windowMs = windowMs; this.maxEntries = maxEntries; this.nonces = new Map();
  }
  accept(nonce, timestamp, now = Date.now()) {
    const ts = Number(timestamp);
    if (!nonce || !Number.isFinite(ts) || Math.abs(now - ts) > this.windowMs) return false;
    for (const [k, at] of this.nonces) if (now - at > this.windowMs) this.nonces.delete(k);
    const key = String(nonce);
    if (this.nonces.has(key)) return false;
    this.nonces.set(key, now);
    while (this.nonces.size > this.maxEntries) this.nonces.delete(this.nonces.keys().next().value);
    return true;
  }
}

/* ---------- HMAC 请求签名 ---------- */
function hmacRequest(secret, method, path, timestamp, nonce, body = '') {
  const bodyHash = crypto.createHash('sha256')
    .update(typeof body === 'string' ? body : JSON.stringify(body || {})).digest('hex');
  const canonical = [String(method).toUpperCase(), String(path), String(timestamp), String(nonce), bodyHash].join('\n');
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}
function verifyHmacRequest(secret, supplied, method, path, timestamp, nonce, body = '') {
  const expected = hmacRequest(secret, method, path, timestamp, nonce, body);
  const a = Buffer.from(String(supplied || ''), 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

/* ---------- 风险评分 ---------- */
function scoreRisk({ requestRate = 0, failedAuth = 0, duplicateActions = 0, ipReputation = 0, deviceAnomaly = 0 } = {}) {
  const score = clamp(num(requestRate) * 0.25 + num(failedAuth) * 4 + num(duplicateActions) * 2
    + num(ipReputation) * 0.35 + num(deviceAnomaly) * 3, 0, 100);
  return {
    score: Math.round(score * 10) / 10,
    level: score >= 75 ? 'high' : score >= 40 ? 'medium' : 'low',
    action: score >= 75 ? 'step_up_or_block' : score >= 40 ? 'throttle' : 'allow',
  };
}

/* ---------- 推荐：热度衰减 + 权重排序 + UCB 赛马探索 ---------- */
function heatDecay(score, ageSeconds, halfLifeSeconds = 21600) {
  return Math.max(0, num(score)) * Math.pow(0.5, Math.max(0, num(ageSeconds)) / Math.max(1, halfLifeSeconds));
}
const DEFAULT_FEED_WEIGHTS = { completion: 0.32, like: 0.18, comment: 0.16, share: 0.14, save: 0.12, freshness: 0.08 };
function rankFeed(items, weights = {}, now = Date.now()) {
  const w = { ...DEFAULT_FEED_WEIGHTS, ...weights };
  return (Array.isArray(items) ? items : []).slice(0, 1000).map(item => {
    const metric = k => clamp(item[k], 0, 1);
    const ageHours = Math.max(0, (now - (num(item.createdAt, now))) / 3600000);
    const freshness = Math.exp(-ageHours / 36);
    const score = metric('completion') * w.completion + metric('like') * w.like
      + metric('comment') * w.comment + metric('share') * w.share
      + metric('save') * w.save + freshness * w.freshness;
    return { ...item, rankScore: Math.round(score * 10000) / 10000, freshness: Math.round(freshness * 1000) / 1000 };
  }).sort((a, b) => b.rankScore - a.rankScore);
}
/* UCB1 上置信界：pulls=曝光，rewardRate=互动率；未曝光给最高探索优先 */
function ucbScore(rewardRate, pulls, totalPulls, c = 1.2) {
  const p = Math.max(0, num(pulls));
  if (p === 0) return Infinity;
  return clamp(rewardRate, 0, 1) + c * Math.sqrt(Math.log(Math.max(2, num(totalPulls))) / p);
}
/* 赛马排序：主体按 rankScore，exploreRatio 比例位置插入 UCB 探索候选（新/低曝光内容试跑）。
 * seed 固定时结果可复现（同用户同小时不乱序）。 */
function horseRaceRank(items, { exploreRatio = 0.15, seed = 'feed', limit = 50 } = {}) {
  const sorted = [...(items || [])].sort((a, b) => (b.rankScore || 0) - (a.rankScore || 0));
  const totalPulls = sorted.reduce((s, x) => s + Math.max(0, num(x.pulls)), 0) || 1;
  const explorePool = [...sorted]
    .map(x => ({ x, ucb: ucbScore(x.rewardRate, x.pulls, totalPulls) }))
    .sort((a, b) => b.ucb - a.ucb).map(e => e.x);
  const rand = mulberry32(seed);
  const out = []; const used = new Set();
  const ratio = clamp(exploreRatio, 0, 0.9);
  let si = 0, ei = 0;
  while (out.length < Math.min(limit, sorted.length)) {
    const wantExplore = ratio > 0 && out.length >= 2 && rand() < ratio;
    let pick = null, explored = false;
    if (wantExplore) {
      while (ei < explorePool.length && used.has(explorePool[ei])) ei++;
      if (ei < explorePool.length) { pick = explorePool[ei++]; explored = true; }
    }
    if (!pick) {
      while (si < sorted.length && used.has(sorted[si])) si++;
      if (si >= sorted.length) break;
      pick = sorted[si++];
    }
    used.add(pick);
    out.push({ ...pick, explored });
  }
  return out;
}

/* ---------- ABR 码率自适应（带迟滞防抖） ---------- */
const ABR_LADDER = [
  { label: '1080p', kbps: 8000 }, { label: '720p', kbps: 4000 },
  { label: '480p', kbps: 1500 }, { label: '360p', kbps: 700 },
];
function chooseAbr({ bandwidthKbps = 0, bufferSeconds = 0 } = {}) {
  const bw = Math.max(0, num(bandwidthKbps)), buffer = Math.max(0, num(bufferSeconds));
  if (bw >= 9000 && buffer >= 4) return '1080p';
  if (bw >= 4200 && buffer >= 2) return '720p';
  if (bw >= 1400 && buffer >= 1) return '480p';
  return '360p';
}
class AbrController {
  constructor() { this.current = '480p'; this.ema = new Ema(0.3); this.lastSwitchAt = 0; }
  update({ bandwidthKbps = 0, bufferSeconds = 0 } = {}, now = Date.now()) {
    const bw = this.ema.push(Math.max(0, num(bandwidthKbps)));
    const target = chooseAbr({ bandwidthKbps: bw, bufferSeconds });
    const curIdx = ABR_LADDER.findIndex(x => x.label === this.current);
    const tgtIdx = ABR_LADDER.findIndex(x => x.label === target);
    // 降档立即（保流畅），升档须间隔 8s 且缓冲充足（防来回跳）
    if (tgtIdx > curIdx || (tgtIdx < curIdx && now - this.lastSwitchAt >= 8000 && bufferSeconds >= 4)) {
      this.current = target; this.lastSwitchAt = now;
    }
    return this.current;
  }
}

/* ---------- VAD 语音活动检测（RMS + 过零率） ---------- */
function vadRms(samples, threshold = 0.012) {
  const xs = Array.from(samples || []).slice(0, 16384).map(Number).filter(Number.isFinite);
  if (!xs.length) return { speech: false, rms: 0, zeroCrossRate: 0 };
  const rms = Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
  let crossings = 0;
  for (let i = 1; i < xs.length; i++) if ((xs[i - 1] < 0) !== (xs[i] < 0)) crossings++;
  const zeroCrossRate = crossings / xs.length;
  // 高过零率多为噪声/摩擦声，语音过零率通常 < 0.35
  return { speech: rms >= threshold && zeroCrossRate < 0.45, rms, zeroCrossRate: Math.round(zeroCrossRate * 1000) / 1000 };
}

/* ---------- 抖动缓冲 ---------- */
function jitterBufferMs({ jitterMs = 0, lossPct = 0 } = {}) {
  return Math.round(clamp(40 + Math.max(0, num(jitterMs)) * 1.8 + Math.max(0, num(lossPct)) * 2.2, 40, 240));
}
class JitterBuffer {
  constructor() { this.jitterEma = new Ema(0.15); this.lastArrival = null; this.lastRtpTs = null; }
  /* 以到达间隔与 RTP 时间戳差估计抖动（RFC3550 风格简化） */
  observe(arrivalMs, rtpTsMs) {
    if (this.lastArrival != null && this.lastRtpTs != null) {
      const d = Math.abs((arrivalMs - this.lastArrival) - (rtpTsMs - this.lastRtpTs));
      this.jitterEma.push(d);
    }
    this.lastArrival = arrivalMs; this.lastRtpTs = rtpTsMs;
    return this.targetMs();
  }
  targetMs(lossPct = 0) { return jitterBufferMs({ jitterMs: this.jitterEma.value || 0, lossPct }); }
}

/* ---------- 社交：亲密度 / 群活跃 / 情绪提示 ---------- */
function socialAffinity({ messages = 0, activeDays = 0, mutualLikes = 0, fileShares = 0, gifts = 0, sparkDays = 0, mutualFollow = false } = {}) {
  const raw = Math.log1p(Math.max(0, num(messages))) * 8 + Math.max(0, num(activeDays)) * 1.5
    + Math.max(0, num(mutualLikes)) * 3 + Math.max(0, num(fileShares)) * 2
    + Math.max(0, num(gifts)) * 2 + Math.min(20, Math.max(0, num(sparkDays))) * 0.5
    + (mutualFollow ? 5 : 0);
  return Math.round(Math.min(100, raw) * 10) / 10;
}
function groupActivityScore({ messages7d = 0, activeMembers7d = 0, memberCount = 0 } = {}) {
  const members = Math.max(1, num(memberCount, 1));
  const activity = clamp(num(activeMembers7d) / members, 0, 1);
  const messageRate = 1 - Math.exp(-Math.max(0, num(messages7d)) / (members * 8));
  return Math.round((activity * 0.55 + messageRate * 0.45) * 1000) / 10;
}
function emotionHint(text) {
  // 轻量本地词典提示：非诊断，不得用于处罚用户
  const s = String(text || '').slice(0, 2000);
  const lex = {
    positive: ['开心', '谢谢', '喜欢', '太棒', '哈哈', '赞', '期待', '好耶', '恭喜', '幸福'],
    negative: ['难过', '委屈', '失望', '烦', '痛苦', '生气', '讨厌', '伤心', '累了'],
    aggressive: ['去死', '杀了你', '弄死', '威胁', '人肉', '打死你'],
  };
  const count = words => words.reduce((n, w) => n + (s.includes(w) ? 1 : 0), 0);
  const scores = { positive: count(lex.positive), negative: count(lex.negative), aggressive: count(lex.aggressive) };
  const mood = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return { hint: mood[1] ? mood[0] : 'neutral', scores, confidence: mood[1] ? Math.min(0.8, 0.35 + mood[1] * 0.12) : 0.25 };
}

/* ---------- 虚拟市场：筹码分布 / 资金流 / 波动率 / 异动 ---------- */
function virtualChipDistribution(trades, buckets = 12) {
  const n = clamp(Math.floor(buckets) || 12, 4, 40);
  const rows = (Array.isArray(trades) ? trades : [])
    .filter(t => num(t.price) > 0 && num(t.quantity) > 0).slice(0, 20000);
  if (!rows.length) return [];
  const min = Math.min(...rows.map(t => num(t.price)));
  const max = Math.max(...rows.map(t => num(t.price)));
  const width = Math.max(0.000001, (max - min) / n);
  const out = Array.from({ length: n }, (_, i) => ({
    from: Math.round((min + i * width) * 100) / 100,
    to: Math.round((min + (i + 1) * width) * 100) / 100, quantity: 0, share: 0,
  }));
  let total = 0;
  for (const t of rows) {
    const i = Math.min(n - 1, Math.floor((num(t.price) - min) / width));
    out[i].quantity += num(t.quantity); total += num(t.quantity);
  }
  if (total > 0) for (const b of out) b.share = Math.round(b.quantity / total * 10000) / 10000;
  return out;
}
function virtualOrderFlow(trades) {
  let buy = 0, sell = 0, bigBuy = 0, bigSell = 0;
  const rows = (Array.isArray(trades) ? trades : []).slice(0, 20000);
  const amounts = rows.map(t => Math.max(0, num(t.amount))).sort((a, b) => a - b);
  const bigLine = amounts.length ? amounts[Math.min(amounts.length - 1, Math.floor(amounts.length * 0.9))] : Infinity;
  for (const t of rows) {
    const amount = Math.max(0, num(t.amount));
    if (t.side === 'buy') { buy += amount; if (amount >= bigLine && amount > 0) bigBuy += amount; }
    else if (t.side === 'sell') { sell += amount; if (amount >= bigLine && amount > 0) bigSell += amount; }
  }
  return { buy, sell, net: buy - sell, big_buy: bigBuy, big_sell: bigSell, big_net: bigBuy - bigSell, label: '虚拟撮合统计' };
}
function volatilityScore(returns) {
  const xs = (Array.isArray(returns) ? returns : []).slice(-120).map(Number).filter(Number.isFinite);
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  return Math.min(100, Math.round(sd * 1000));
}
function marketSignal(previous, current, volumeRatio = 1) {
  const prev = Number(previous), cur = Number(current);
  if (!(prev > 0) || !Number.isFinite(cur))
    return { direction: 'FLAT', icon: 'sway', changePct: 0, volatility: 0, volumeBurst: false };
  const pct = (cur - prev) / prev * 100;
  let direction = pct > 0.015 ? 'UP' : pct < -0.015 ? 'DOWN' : 'FLAT';
  if (pct >= 0.35) direction = 'SPIKE_UP'; else if (pct <= -0.35) direction = 'SPIKE_DOWN';
  const icon = { UP: 'flame-arrow', DOWN: 'fracture-down', FLAT: 'sway', SPIKE_UP: 'lightning-burst', SPIKE_DOWN: 'shatter-fall' }[direction];
  return {
    direction, icon, changePct: Math.round(pct * 1000) / 1000,
    volatility: Math.min(1, Math.abs(pct) / 1.5), volumeBurst: num(volumeRatio, 1) >= 2.5,
  };
}

/* ---------- 信誉 / 虚拟额度 / 税额（虚拟口径） ---------- */
function virtualCreditScore({ onTimeRepayments = 0, lateRepayments = 0, abuseEvents = 0, activeMonths = 0 } = {}) {
  return clamp(300 + Math.min(120, Math.max(0, num(onTimeRepayments)) * 4)
    + Math.min(40, Math.max(0, num(activeMonths)))
    - Math.min(180, Math.max(0, num(lateRepayments)) * 20)
    - Math.min(100, Math.max(0, num(abuseEvents)) * 25), 0, 500);
}
function virtualLoanLimit({ score = 300, virtualAssets = 0, outstanding = 0, configuredCap = 0 } = {}) {
  const base = Math.max(0, num(virtualAssets)) * clamp(score, 0, 500) / 1000;
  return Math.max(0, Math.min(Math.max(0, num(configuredCap)), base - Math.max(0, num(outstanding))));
}
function virtualTax(amount, rateBps) {
  const cents = Math.max(0, Math.floor(num(amount)));
  const rate = clamp(Math.floor(num(rateBps)), 0, 10000);
  const tax = Math.floor(cents * rate / 10000);
  return { gross: cents, tax, net: cents - tax, rate_bps: rate, virtual_only: true };
}

/* ---------- dHash 图片指纹 ---------- */
/* gray: 灰度数组（Array/Uint8Array/Buffer），任意 >=9x8 尺寸，先盒式降采样到 9x8 再比相邻像素 */
function dHashFromGray(gray, width, height) {
  const w = Math.floor(num(width)), h = Math.floor(num(height));
  if (!gray || typeof gray.length !== 'number' || w < 9 || h < 8 || gray.length < w * h)
    throw new Error('invalid_grayscale_matrix');
  const small = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
    const x0 = Math.floor(x * w / 9), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / 9));
    const y0 = Math.floor(y * h / 8), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / 8));
    let sum = 0, cnt = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { sum += num(gray[yy * w + xx]); cnt++; }
    small.push(sum / cnt);
  }
  const bits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++)
    bits.push(small[y * 9 + x] > small[y * 9 + x + 1] ? '1' : '0');
  return BigInt('0b' + bits.join('')).toString(16).padStart(16, '0');
}
function hammingDistance(hashA, hashB) {
  let x = BigInt('0x' + String(hashA)) ^ BigInt('0x' + String(hashB));
  let n = 0; while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/* ---------- 卡尔曼滤波（一维） ---------- */
class Kalman1D {
  constructor({ q = 0.01, r = 0.1, initial = 0 } = {}) {
    this.q = q; this.r = r; this.x = initial; this.p = 1; this.ready = false;
  }
  update(measurement) {
    const z = Number(measurement); if (!Number.isFinite(z)) return this.x;
    if (!this.ready) { this.x = z; this.ready = true; return this.x; }
    this.p += this.q;
    const k = this.p / (this.p + this.r);
    this.x += k * (z - this.x);
    this.p *= (1 - k);
    return this.x;
  }
}

/* ---------- 差分隐私：拉普拉斯加噪计数 ---------- */
function laplaceNoise(scale, rand = Math.random) {
  const b = Math.max(0.0001, num(scale, 1));
  const u = clamp(rand(), 0.000001, 0.999999) - 0.5;
  return -b * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
}
/* epsilon 越小隐私越强、噪声越大；计数灵敏度=1 */
function dpCount(trueCount, epsilon = 1, rand = Math.random) {
  const eps = clamp(epsilon, 0.05, 10);
  return Math.max(0, Math.round(num(trueCount) + laplaceNoise(1 / eps, rand)));
}

/* ---------- 媒体质量启发（保留参考版） ---------- */
function videoQualityHeuristic({ width = 0, height = 0, bitrateKbps = 0, fps = 0, blurScore = 0, shakeScore = 0 } = {}) {
  const resolution = Math.min(1, Math.max(0, num(width)) * Math.max(0, num(height)) / (1920 * 1080));
  const bitrate = Math.min(1, Math.max(0, num(bitrateKbps)) / 8000);
  const frameRate = Math.min(1, Math.max(0, num(fps)) / 30);
  const score = Math.round((resolution * .25 + bitrate * .25 + frameRate * .15
    + (1 - clamp(blurScore, 0, 1)) * .2 + (1 - clamp(shakeScore, 0, 1)) * .15) * 100);
  return { score, recommendation: score < 45 ? 'reencode_low' : score < 72 ? 'balanced' : 'preserve_quality' };
}
function highlightCandidates(samples) {
  return (Array.isArray(samples) ? samples : []).slice(0, 3600)
    .map((s, i) => ({ at: num(s.at, i), score: Math.max(0, num(s.audioEnergy)) * .55 + Math.max(0, num(s.motion)) * .45 }))
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 8).sort((a, b) => a.at - b.at);
}
function normalizeAudioGain(rms, targetRms = 0.16) {
  return clamp(targetRms / Math.max(0.0001, num(rms, 0.0001)), 0.25, 4);
}

module.exports = {
  // 基础
  hash32, sha256, mulberry32, clamp,
  // FEC / 队列 / 退避
  encodeXorParity, recoverOneMissingChunk, PriorityQueue, exponentialBackoff,
  // 统计 / 限流
  Ema, SlidingWindow, zScore, anomalyScan, TokenBucket,
  // 检索 / 相似
  tokenize, bm25, jaccardSimilarity,
  // 数据结构
  LruCache, BloomFilter, ConsistentHashRing, partitionHash, VersionedGossipState,
  // 安全
  ReplayGuard, hmacRequest, verifyHmacRequest, scoreRisk,
  // 推荐
  heatDecay, rankFeed, ucbScore, horseRaceRank, DEFAULT_FEED_WEIGHTS,
  // 音视频
  chooseAbr, AbrController, ABR_LADDER, vadRms, jitterBufferMs, JitterBuffer,
  videoQualityHeuristic, highlightCandidates, normalizeAudioGain,
  // 社交
  socialAffinity, groupActivityScore, emotionHint,
  // 虚拟市场
  virtualChipDistribution, virtualOrderFlow, volatilityScore, marketSignal,
  virtualCreditScore, virtualLoanLimit, virtualTax,
  // 图像 / 滤波 / 隐私
  dHashFromGray, hammingDistance, Kalman1D, laplaceNoise, dpCount,
};
