/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 静态资源 Brotli/Gzip 预压缩缓存（性能优化2）。
 * 背景：compression 中间件对每个静态请求现压（br q4）；bundle-features.js
 * 2.1MB 现压约 47ms CPU/次且体积仍比 q9 大 22%。静态文件内容不变，
 * 压一次缓存复用即可：省 CPU + 更小体积。
 * 口径：
 * - Accept-Encoding 协商：br 优先（q 值解析，q=0 视为不支持），其次 gzip，
 *   都不支持则放行给 express.static 原样下发。
 * - 按需生成 + 启动预热：首次请求异步压缩（zlib 线程池，不阻塞事件循环）
 *   后入缓存；prewarm() 启动后后台逐个预压大文件，首访也命中。
 * - 质量 q9：实测 bundle q9=481,883B/188ms vs q11=442,323B/5,245ms，
 *   q11 收益 +8% 但 CPU 28 倍，2 核机不划算；q9 仍比现压 q4 小 18%。
 * - 缓存键=文件路径，校验 mtime+size，文件变更自动失效重压；
 *   总量上限 32MB LRU 淘汰，防内存膨胀。
 * - ETag/304、HEAD、Cache-Control 口径与 express.static 的 staticHeaders 一致
 *   （?v= immutable 长缓存、HTML no-cache）；Range 请求放行给 static。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const MIN_BYTES = 1024; // 小于 1KB 不值得压（与 compression threshold 同量级）
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};
const cache = new Map(); // filePath -> { mtimeMs, size, br?, gz?, bytes }
const inflight = new Map(); // filePath+enc -> Promise<Buffer>
let cacheBytes = 0;

function parseAcceptEncoding(header) {
  const out = {};
  for (const part of String(header || '').split(',')) {
    const [name, ...params] = part.trim().split(';');
    if (!name) continue;
    let q = 1;
    for (const p of params) {
      const m = /^\s*q=([0-9.]+)\s*$/.exec(p);
      if (m) q = Number(m[1]);
    }
    out[name.trim().toLowerCase()] = q;
  }
  return out;
}
function pickEncoding(header) {
  const ae = parseAcceptEncoding(header);
  const star = ae['*'];
  const q = (name) => (ae[name] !== undefined ? ae[name] : (star !== undefined ? star : 0));
  if (q('br') > 0) return 'br';
  if (q('gzip') > 0) return 'gzip';
  return null;
}

function compressBuf(buf, enc) {
  return new Promise((resolve, reject) => {
    if (enc === 'br') {
      zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } },
        (e, out) => (e ? reject(e) : resolve(out)));
    } else {
      zlib.gzip(buf, { level: 9 }, (e, out) => (e ? reject(e) : resolve(out)));
    }
  });
}
function decompressBuf(buf, enc) {
  return new Promise((resolve, reject) => {
    const fn = enc === 'br' ? zlib.brotliDecompress : zlib.gunzip;
    fn(buf, (e, out) => (e ? reject(e) : resolve(out)));
  });
}
function putCache(filePath, stat, enc, out) {
  let entry = cache.get(filePath);
  if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
    if (entry) cacheBytes -= entry.bytes;
    entry = { mtimeMs: stat.mtimeMs, size: stat.size, bytes: 0 };
    cache.set(filePath, entry);
  }
  if (entry[enc]) cacheBytes -= entry[enc].length;
  entry[enc] = out;
  entry.bytes = (entry.br ? entry.br.length : 0) + (entry.gzip ? entry.gzip.length : 0);
  cacheBytes += out.length;
  evictIfNeeded();
}

function evictIfNeeded() {
  while (cacheBytes > MAX_CACHE_BYTES && cache.size) {
    const oldestKey = cache.keys().next().value;
    const old = cache.get(oldestKey);
    cacheBytes -= old ? old.bytes : 0;
    cache.delete(oldestKey);
  }
}

async function getCompressed(filePath, stat, enc) {
  const hit = cache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size && hit[enc]) {
    cache.delete(filePath); cache.set(filePath, hit); // LRU 刷新
    return hit[enc];
  }
  const flightKey = filePath + '|' + enc + '|' + stat.mtimeMs + '|' + stat.size;
  if (inflight.has(flightKey)) return inflight.get(flightKey);
  const job = (async () => {
    /* 带宽排查两处根因：
       ① 旧版磁盘 .br/.gz 命中直接 readFile 返回、永不入内存缓存——每个请求
          都重读整个压缩包（bundle 405KB），prewarm 也白跑；
       ② 只比 mtime 判断预压缩是否过期：部署解包保留/刷新 mtime 时，旧 .br
          会被当新版下发，再叠加 ?v= immutable 一年缓存，老用户长期拿旧包。
       改法：首次加载读源文件校验磁盘预压缩解压后与源逐字节一致才用，
       一致则入 LRU 缓存复用；不一致/损坏则现压源文件并入缓存（不回写磁盘）。 */
    const buf = await fs.promises.readFile(filePath);
    // 读期间文件被改：本次仍下发刚读到的内容，但不入缓存防串版
    const st2 = await fs.promises.stat(filePath).catch(() => null);
    const stable = !!(st2 && st2.mtimeMs === stat.mtimeMs && st2.size === stat.size && buf.length === stat.size);
    const disk = filePath + (enc === 'br' ? '.br' : '.gz');
    try {
      const ds = await fs.promises.stat(disk);
      if (ds.mtimeMs >= stat.mtimeMs && ds.size > 0 && ds.size < buf.length) {
        const diskBuf = await fs.promises.readFile(disk);
        const raw = await decompressBuf(diskBuf, enc);
        if (raw.equals(buf)) {
          if (stable) putCache(filePath, stat, enc, diskBuf);
          return diskBuf;
        }
      }
    } catch {}
    const out = await compressBuf(buf, enc);
    if (stable) putCache(filePath, stat, enc, out);
    return out;
  })();
  inflight.set(flightKey, job);
  try { return await job; } finally { inflight.delete(flightKey); }
}

function cacheControlFor(filePath, url) {
  if (/\.html$/.test(filePath) || /(^|\/)sw[^/]*\.js$/.test(filePath)) return 'no-cache'; /* v1.23.57 SW永不immutable */
  if (/[?&]v=/.test(url || '')) return 'public, max-age=31536000, immutable';
  if (/\.(css|js)$/.test(filePath)) return 'public, max-age=86400';
  if (/\.svg$/.test(filePath)) return 'public, max-age=604800';
  return 'public, max-age=3600';
}

/* roots: [{ prefix: '/', dir: publicDir }, { prefix: '/admin/', dir: adminDir }]
 * 按 prefix 长者优先匹配；路径穿越（../、编码绕过）一律放行给 static 处理。 */
function middleware(roots) {
  const sorted = [...roots].sort((a, b) => b.prefix.length - a.prefix.length);
  return async (req, res, next) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.headers.range) return next();
      const enc = pickEncoding(req.headers['accept-encoding']);
      if (!enc) return next();
      let urlPath = req.path || '/';
      try { urlPath = decodeURIComponent(urlPath); } catch { return next(); }
      if (urlPath.startsWith('/api/') || urlPath.startsWith('/uploads/') || urlPath.startsWith('/socket.io/')) return next();
      let filePath = null;
      for (const root of sorted) {
        if (!urlPath.startsWith(root.prefix)) continue;
        let rel = urlPath.slice(root.prefix.length);
        if (rel === '' || rel.endsWith('/')) rel += 'index.html';
        const candidate = path.normalize(path.join(root.dir, rel));
        if (candidate !== root.dir && !candidate.startsWith(root.dir + path.sep)) return next();
        filePath = candidate;
        break;
      }
      if (!filePath) return next();
      const ext = path.extname(filePath).toLowerCase();
      if (!MIME[ext]) return next();
      const stat = await fs.promises.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile() || stat.size < MIN_BYTES) return next();
      const etag = 'W/"' + stat.size + '-' + Math.floor(stat.mtimeMs) + '-' + enc + '"';
      res.setHeader('ETag', etag);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', cacheControlFor(filePath, req.originalUrl || ''));
      res.setHeader('Last-Modified', new Date(stat.mtimeMs).toUTCString());
      const inm = req.headers['if-none-match'];
      if (inm && inm.split(',').map(s => s.trim()).includes(etag)) return res.status(304).end();
      const body = await getCompressed(filePath, stat, enc);
      res.setHeader('Content-Type', MIME[ext]);
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', body.length);
      if (req.method === 'HEAD') return res.end();
      return res.end(body);
    } catch { return next(); }
  };
}

/* 启动预热：后台逐个预压文本静态（大文件优先），不阻塞 listen；
 * 只预压 br（主流浏览器都支持），gzip 按需生成。 */
function prewarm(roots) {
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && MIME[path.extname(e.name).toLowerCase()]) {
        try { const st = fs.statSync(p); if (st.size >= MIN_BYTES) files.push({ p, st }); } catch {}
      }
    }
  };
  /* roots 有包含关系（/admin/ 在 public/ 之内）时只走最外层，避免同一文件预热两遍 */
  const dirs = roots.map(r => r.dir).filter((d, i, a) =>
    !a.some((o, j) => j !== i && (d === o ? j < i : d.startsWith(o + path.sep))));
  for (const dir of dirs) walk(dir);
  files.sort((a, b) => b.st.size - a.st.size);
  let i = 0;
  const step = async () => {
    if (i >= files.length) return;
    const { p, st } = files[i++];
    try { await getCompressed(p, st, 'br'); } catch {}
    setImmediate(step);
  };
  setImmediate(step);
  return files.length;
}

module.exports = { middleware, prewarm, pickEncoding, _cache: cache };
