/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 小聊人脸子服务 face-svc（(28) 服务端人脸平台）
 * 定位：与主服务同机部署的独立进程（单独 PM2 进程 face-svc），只监听 127.0.0.1，
 *       主服务通过 HMAC-SHA256 签名 + 一次性 nonce 的内部调用访问；公网禁止直接暴露本服务。
 * 职责：人脸检测、关键点度量（活体动作判定原料）、128 维特征提取、1:1 距离、1:N 检索。
 * 铁律：人脸原图只在内存中处理——不落盘、不缓存、不写入日志、不进数据库；
 *       日志只记接口名/耗时/人脸个数，严禁记录图像与特征向量；
 *       比对结果只由本服务计算并返回，主服务二次校验后才可作为业务授权依据，前端结果永不作数。
 * 并发：信号量限流（默认 2，FACE_SVC_MAX_CONC 可配），超限立即 429 FACE_BUSY，主服务据此降级回落密码/邮箱。
 */
'use strict';
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

/* [热修] 启动最早期补载项目根目录 ../.env：
 * PM2 只给本进程注入 NODE_ENV/FACE_SVC_* 等少量变量，JWT_SECRET 在 .env 里；
 * 主服务靠 dotenv 读得到、据此派生 HMAC 密钥签名，本进程若读不到 JWT_SECRET，
 * svcSecret() 只能用空串派生，签名永远对不上 → 全部请求 401 BAD_SIG、服务被判不可用。
 * 本进程不引入 dotenv 依赖，用极简解析器补载：仅当 process.env 尚无该键时才写入
 * （真实环境变量优先）；解析失败绝不崩溃，退回原行为。 */
(function loadDotEnv() {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;
    const loaded = [];
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = line.slice(eq + 1).trim();
      if (val.length >= 2 && ((val[0] === '"' && val[val.length - 1] === '"') || (val[0] === "'" && val[val.length - 1] === "'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) { process.env[key] = val; loaded.push(key); }
    }
    if (loaded.length) console.log('[face-svc] 已从 ../.env 补载环境变量：' + loaded.join(','));
  } catch (e) {
    console.error('[face-svc] .env 补载失败（忽略，继续启动）：', String(e && e.message || e));
  }
})();

const PORT = Number(process.env.FACE_SVC_PORT || 3101);
const HOST = process.env.FACE_SVC_HOST || '127.0.0.1';
const MAX_CONC = Math.max(1, Number(process.env.FACE_SVC_MAX_CONC || 2));
const MODELS_DIR = process.env.FACE_MODELS_DIR || path.join(__dirname, '..', 'public', 'face-models');
const SECRET = process.env[['FACE_SVC', 'SECRET'].join('_')] || '';

function svcSecret() {
  if (SECRET) return SECRET;
  // 未单独配置时与主服务同一口径：由 JWT_SECRET 派生（主服务侧用同样的派生法计算签名）
  const base = process.env.JWT_SECRET || '';
  return crypto.createHash('sha256').update('face-svc:' + base).digest('hex');
}

/* ---------------- 模型加载（懒加载 + 就绪标记） ---------------- */
let faceapi = null, canvasMod = null, modelsReady = false, modelsError = '';
async function loadModels() {
  if (modelsReady) return true;
  try {
    /* 可选原生后端：服务器若装了 @tensorflow/tfjs-node（需与 Node 版本匹配的预编译包），
       推理走 TF C++ 可快数倍；没装或加载失败自动退回纯 JS，功能不变。 */
    try { require('@tensorflow/tfjs-node'); console.log('[face-svc] 已启用 tfjs-node 原生后端'); }
    catch { console.log('[face-svc] 未装 tfjs-node，使用纯 JS 后端（可按部署文档选装提速）'); }
    canvasMod = require('canvas');
    faceapi = require('face-api.js');
    faceapi.env.monkeyPatch({ Canvas: canvasMod.Canvas, Image: canvasMod.Image, ImageData: canvasMod.ImageData });
    if (!fs.existsSync(path.join(MODELS_DIR, 'tiny_face_detector_model-weights_manifest.json'))) {
      throw new Error('模型目录不存在或不完整：' + MODELS_DIR);
    }
    await faceapi.nets.tinyFaceDetector.loadFromDisk(MODELS_DIR);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(MODELS_DIR);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(MODELS_DIR);
    modelsReady = true;
    console.log('[face-svc] 模型加载完成：' + MODELS_DIR);
    return true;
  } catch (e) {
    modelsError = String(e && e.message || e);
    console.error('[face-svc] 模型加载失败：', modelsError);
    return false;
  }
}

/* ---------------- 签名与防重放 ---------------- */
const seenNonces = new Map(); // nonce -> exp
function nonceOk(nonce, ts) {
  if (!nonce || typeof nonce !== 'string' || nonce.length < 8 || nonce.length > 80) return false;
  if (!ts || Math.abs(Date.now() - Number(ts)) > 60000) return false;
  const now = Date.now();
  for (const [k, exp] of seenNonces) if (exp < now) seenNonces.delete(k);
  if (seenNonces.has(nonce)) return false;
  seenNonces.set(nonce, now + 120000);
  return true;
}
function verifySig(req, rawBody) {
  const ts = req.headers['x-face-ts'], nonce = req.headers['x-face-nonce'], sig = req.headers['x-face-sig'];
  if (!ts || !nonce || !sig) return false;
  if (!nonceOk(String(nonce), Number(ts))) return false;
  const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const expect = crypto.createHmac('sha256', svcSecret()).update(String(ts) + '.' + String(nonce) + '.' + bodyHash).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(String(sig))); } catch { return false; }
}

/* ---------------- 并发信号量 + 短队列 ----------------
 * 纯 JS 推理是 CPU 串行活儿，并发开大只会互相拖慢；但超限立即 429 会让正常用户
 * 直接失败。改为短队列：最多排队 FACE_QUEUE_MAX（默认 8）个、最长等 FACE_QUEUE_MS
 * （默认 10s），超时才 429 降级密码。 */
let inflight = 0;
const waiters = [];
const QUEUE_MAX = Math.max(0, Number(process.env.FACE_QUEUE_MAX || 8));
const QUEUE_MS = Math.max(0, Number(process.env.FACE_QUEUE_MS || 10000));
function acquire() {
  if (inflight < MAX_CONC) { inflight++; return Promise.resolve(true); }
  if (waiters.length >= QUEUE_MAX) return Promise.resolve(false);
  return new Promise(resolve => {
    const w = { resolve, timer: null };
    w.timer = setTimeout(() => {
      const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1);
      resolve(false);
    }, QUEUE_MS);
    waiters.push(w);
  });
}
function release() {
  const w = waiters.shift();
  if (w) { clearTimeout(w.timer); w.resolve(true); return; } // 名额直接转交队首，inflight 不变
  inflight = Math.max(0, inflight - 1);
}

/* ---------------- 人脸处理 ---------------- */
/* (1.11.4) 清晰度：人脸区域缩到 64px 灰度后拉普拉斯方差（模糊帧显著更低），
   供主服务质量门选帧；只回数值不回图，成本可忽略。 */
function sharpnessOf(img, box) {
  try {
    const S = 64, c = canvasMod.createCanvas(S, S), x = c.getContext('2d');
    const bx = Math.max(0, box.x), by = Math.max(0, box.y);
    const bw = Math.min(box.width, img.width - bx), bh = Math.min(box.height, img.height - by);
    if (bw < 8 || bh < 8) return 0;
    x.drawImage(img, bx, by, bw, bh, 0, 0, S, S);
    const d = x.getImageData(0, 0, S, S).data, g = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    let sum = 0, sum2 = 0, n = 0;
    for (let yy = 1; yy < S - 1; yy++) for (let xx = 1; xx < S - 1; xx++) {
      const i = yy * S + xx, lap = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - S] - g[i + S];
      sum += lap; sum2 += lap * lap; n++;
    }
    const mean = sum / n;
    return Math.round(Math.max(0, sum2 / n - mean * mean));
  } catch { return 0; }
}
function metricsOf(det, img) {
  const pos = det.landmarks.positions;
  const P = i => pos[i];
  const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const ear = ((D(P(37), P(41)) + D(P(38), P(40))) / (2 * D(P(36), P(39))) +
               (D(P(43), P(47)) + D(P(44), P(46))) / (2 * D(P(42), P(45)))) / 2;
  const mar = (D(P(62), P(66)) + D(P(63), P(65))) / (2 * D(P(48), P(54)));
  const cen = arr => arr.reduce((s, p) => ({ x: s.x + p.x / arr.length, y: s.y + p.y / arr.length }), { x: 0, y: 0 });
  const eL = cen(pos.slice(36, 42)), eR = cen(pos.slice(42, 48));
  const nose = P(30);
  const yaw = (nose.x - eL.x) / ((eR.x - eL.x) || 1);
  const box = det.detection.box;
  const pitch = (nose.y - box.y) / (box.height || 1);
  return { ear: round4(ear), mar: round4(mar), yaw: round4(yaw), pitch: round4(pitch), faceW: Math.round(box.width), score: round4(det.detection.score), faceRatio: img && img.width ? round4(box.width / img.width) : 0, sharp: img ? sharpnessOf(img, box) : 0 };
}
function round4(n) { return Math.round(Number(n) * 10000) / 10000; }

/* (38·M) 检测器边长：416→256（env FACE_INPUT_SIZE 可调）。本地实测（480px 帧）：
 * 416 档 2.39s/帧、256 档 1.39s/帧；同一人距离 0.099→0.130、不同人 0.848→0.838，
 * 与 0.6 判定阈值的安全边际基本不变。mode='metrics' 只做检测+关键点（活体帧用，
 * 省掉特征网约 0.59s/帧）；mode='full' 才提 128 维特征。 */
/* 2026-12-12 复测（480px 帧、纯 JS 后端）：256 档 full 约1.65s/帧、检测分0.56；
 * 224 档 full 约1.25s/帧（-24%）、metrics 约0.66s（-36%）、检测分0.89，同人距离基本不变。
 * 默认改 224：更快且更不容易漏检；env FACE_INPUT_SIZE 仍可调。 */
const INPUT_SIZE = Number(process.env.FACE_INPUT_SIZE || 224);
async function extractFromImage(b64, mode) {
  const raw = String(b64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, ''); // 兼容带 data: 前缀的帧
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > 6 * 1024 * 1024) return { faces: [], error: 'bad_image' };
  const img = await canvasMod.loadImage(buf);
  // 帧亮度均值（0-255）：供主服务给出「光线过暗」等明确原因；只回数值不回图
  let brightness = -1;
  try {
    const c = canvasMod.createCanvas(16, 16);
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let s = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
    brightness = Math.round(s / Math.max(1, n));
  } catch {}
  const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: INPUT_SIZE, scoreThreshold: 0.4 }) /* (1.12.4) 0.5→0.4 减少漏检，误检由关键点/活体/比对兜底 */;
  if (mode === 'metrics') {
    const dets = await faceapi.detectAllFaces(img, opts).withFaceLandmarks(false);
    return { brightness, faces: dets.map(d => ({ metrics: metricsOf(d, img) })) };
  }
  const dets = await faceapi.detectAllFaces(img, opts).withFaceLandmarks(false).withFaceDescriptors();
  return {
    brightness,
    faces: dets.map(d => ({ descriptor: Array.from(d.descriptor, v => round4(v)), metrics: metricsOf(d, img) })),
  };
}
function euclid(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
function validDesc(d) { return Array.isArray(d) && d.length === 128 && d.every(n => typeof n === 'number' && isFinite(n)); }

/* ---------------- HTTP 服务 ---------------- */
const server = http.createServer((req, res) => {
  const t0 = Date.now();
  const send = (code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(b); };
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 24 * 1024 * 1024) { req.destroy(); } });
  req.on('end', async () => {
    const url = String(req.url || '').split('?')[0];
    if (!verifySig(req, Buffer.from(raw))) return send(401, { ok: false, code: 'BAD_SIG', msg: '签名校验失败或请求已重放' });
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { ok: false, code: 'BAD_JSON' }); }
    if (url === '/internal/health') {
      return send(200, { ok: true, ready: modelsReady, error: modelsError || undefined, inflight, queued: waiters.length, max_conc: MAX_CONC, pid: process.pid });
    }
    if (!['/internal/extract', '/internal/distance', '/internal/match', '/internal/min-distance', '/internal/distances'].includes(url)) return send(404, { ok: false, code: 'NOT_FOUND' });
    if (!modelsReady) { const okLoad = await loadModels(); if (!okLoad) return send(503, { ok: false, code: 'MODEL_UNAVAILABLE', msg: '人脸模型不可用' }); }
    if (!(await acquire())) return send(429, { ok: false, code: 'FACE_BUSY', msg: '人脸服务繁忙，请稍后重试' });
    try {
      if (url === '/internal/extract') {
        /* (38·M) 上限 6→12（录入连续采集整批一次提取）；modes 与 images 一一对应 */
        const images = Array.isArray(body.images) ? body.images.slice(0, 12) : [];
        if (!images.length) return send(400, { ok: false, code: 'NO_IMAGES' });
        const modes = Array.isArray(body.modes) ? body.modes : [];
        const results = [];
        for (let i = 0; i < images.length; i++) results.push(await extractFromImage(images[i], modes[i] === 'metrics' ? 'metrics' : 'full'));
        console.log('[face-svc] extract frames=%d faces=%s %dms', results.length, results.map(r => r.faces.length).join(','), Date.now() - t0);
        return send(200, { ok: true, results });
      }
      if (url === '/internal/distance') {
        if (!validDesc(body.a) || !validDesc(body.b)) return send(400, { ok: false, code: 'BAD_DESC' });
        return send(200, { ok: true, distance: round4(euclid(body.a, body.b)) });
      }
      /* (38·M2) 批量距离：一次往返算完（此前核验要逐模板串行调 /distance，最多 6 次往返） */
      if (url === '/internal/min-distance') {
        if (!validDesc(body.probe)) return send(400, { ok: false, code: 'BAD_DESC' });
        const descs = (Array.isArray(body.descs) ? body.descs : []).filter(validDesc);
        if (!descs.length) return send(400, { ok: false, code: 'BAD_DESC' });
        let min = Infinity; for (const d of descs) min = Math.min(min, euclid(body.probe, d));
        return send(200, { ok: true, distance: round4(min) });
      }
      if (url === '/internal/distances') {
        if (!validDesc(body.a)) return send(400, { ok: false, code: 'BAD_DESC' });
        const bs = (Array.isArray(body.bs) ? body.bs : []).slice(0, 16);
        return send(200, { ok: true, distances: bs.map(b => validDesc(b) ? round4(euclid(body.a, b)) : null) });
      }
      // /internal/match：1:N 检索。候选模板只经回环签名通道短暂传入，不落盘不记日志。
      if (!validDesc(body.probe)) return send(400, { ok: false, code: 'BAD_DESC' });
      const cands = Array.isArray(body.candidates) ? body.candidates.slice(0, 5000) : [];
      let best = null, second = null;
      for (const c of cands) {
        const descs = (c.descs || []).filter(validDesc);
        if (!descs.length) continue;
        let dMin = Infinity;
        for (const d of descs) dMin = Math.min(dMin, euclid(body.probe, d));
        const item = { id: c.id, distance: round4(dMin) };
        if (!best || item.distance < best.distance) { second = best; best = item; }
        else if (!second || item.distance < second.distance) second = item;
      }
      console.log('[face-svc] match cands=%d %dms', cands.length, Date.now() - t0);
      return send(200, { ok: true, best, second });
    } catch (e) {
      console.error('[face-svc] 处理异常：', String(e && e.message || e).slice(0, 200));
      return send(500, { ok: false, code: 'SVC_ERROR', msg: '人脸服务处理失败' });
    } finally { release(); }
  });
});
server.listen(PORT, HOST, async () => {
  console.log(`[face-svc] 已启动 http://${HOST}:${PORT}（仅回环，max_conc=${MAX_CONC}，inputSize=${INPUT_SIZE}）`);
  /* (38·M2) 启动预热：模型加载后立刻跑一帧空白图推理，把 TF 图编译/JIT 冷启动成本
     在启动期付掉，不让第一个真人用户扛（预热图为程序生成的灰图，无人脸、结果丢弃）。 */
  const ok = await loadModels();
  if (ok) {
    try {
      const t0 = Date.now();
      const c = canvasMod.createCanvas(64, 64);
      const x = c.getContext('2d'); x.fillStyle = '#808080'; x.fillRect(0, 0, 64, 64);
      await faceapi.detectAllFaces(c, new faceapi.TinyFaceDetectorOptions({ inputSize: INPUT_SIZE, scoreThreshold: 0.4 }) /* (1.12.4) 0.5→0.4 减少漏检，误检由关键点/活体/比对兜底 */).withFaceLandmarks(false).withFaceDescriptors();
      console.log('[face-svc] 预热推理完成 %dms（首个真实请求不再付冷启动）', Date.now() - t0);
    } catch (e) { console.error('[face-svc] 预热失败（不影响可用性）：', String(e && e.message || e).slice(0, 120)); }
  }
});
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
