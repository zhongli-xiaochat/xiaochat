/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.17.0 安全工具集（独立模块，不改现有路由行为；由主 agent 按报告钩子挂载）
// ① 请求签名 HMAC-SHA256 + 时间戳防重放（宽容模式默认：无签名放行并记录，签名错误拒绝）
// ② 分接口令牌桶限流  ③ 数据脱敏  ④ 文件魔数校验  ⑤ 差分隐私拉普拉斯加噪
// 零新依赖，只用 node:crypto。密钥从环境变量 XC_SIGN_SECRET 读，禁止硬编码/占位密钥。
'use strict';
const crypto = require('crypto');

/* ================= ① 请求签名 =================
 * 客户端约定（新客户端逐步接入，旧客户端无签名走宽容放行）：
 *   X-XC-Timestamp: 毫秒时间戳
 *   X-XC-Nonce:     随机串（>=8 字符，防重放窗口内不可复用）
 *   X-XC-Signature: hex(HMAC_SHA256(secret, ts + '.' + nonce + '.' + METHOD + '.' + path + '.' + sha256hex(bodyRaw)))
 * bodyRaw 为原始请求体字符串；无 body 时用空串。服务端需 rawBody（express.json verify 钩子存 req.rawBody），
 * 没有 rawBody 时退化为 JSON.stringify(req.body||{}) —— 与客户端须同口径，报告里已注明优先 rawBody。
 */
const SIGN_WINDOW_MS = 5 * 60 * 1000; // 时间戳容忍窗口 ±5 分钟
const nonceSeen = new Map(); // nonce -> expireAt（进程内；多实例部署需换 Redis，单机 PM2 口径够用）
function pruneNonces(now) {
  if (nonceSeen.size < 5000) return;
  for (const [k, exp] of nonceSeen) if (exp < now) nonceSeen.delete(k);
}
function signPayload(secret, ts, nonce, method, path, bodyRaw) {
  const bodyHash = crypto.createHash('sha256').update(bodyRaw || '').digest('hex');
  return crypto.createHmac('sha256', secret)
    .update(`${ts}.${nonce}.${String(method || '').toUpperCase()}.${path}.${bodyHash}`).digest('hex');
}
// 纯函数校验，便于单测与 socket/非 express 场景复用。返回 {ok, reason, unsigned}
function verifySignature(opts) {
  const { secret, ts, nonce, signature, method, path, bodyRaw, now = Date.now(), windowMs = SIGN_WINDOW_MS } = opts || {};
  if (!signature && !ts && !nonce) return { ok: false, unsigned: true, reason: 'unsigned' };
  if (!secret) return { ok: false, unsigned: false, reason: 'no_secret_configured' };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(now - t) > windowMs) return { ok: false, reason: 'timestamp_out_of_window' };
  if (!nonce || String(nonce).length < 8) return { ok: false, reason: 'bad_nonce' };
  const expect = signPayload(secret, ts, nonce, method, path, bodyRaw);
  const a = Buffer.from(String(signature || ''), 'utf8');
  const b = Buffer.from(expect, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad_signature' };
  pruneNonces(now);
  if (nonceSeen.has(String(nonce))) return { ok: false, reason: 'replay_nonce' };
  nonceSeen.set(String(nonce), now + windowMs);
  return { ok: true, reason: 'ok' };
}
const signStats = { unsigned: 0, ok: 0, rejected: 0, byReason: {} };
/**
 * Express 中间件工厂。敏感接口可选启用：
 *   app.use('/api/wallet', requireSignature({ tolerant: true }))
 * tolerant=true（默认宽容）：无签名放行但计数+req.xcUnsigned=true（旧客户端不弄坏）；
 *   签名存在但错误/重放/超时一律 401 拒绝（带了假签名比没带更可疑）。
 * tolerant=false（严格）：无签名也拒绝——等新客户端全量带签名后再切。
 * secret 未配置时：宽容模式全部放行并告警计数（不因忘配 env 把站打挂），严格模式拒绝。
 */
function requireSignature(options = {}) {
  const tolerant = options.tolerant !== false;
  const secret = options.secret || process.env.XC_SIGN_SECRET || '';
  const onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
  return function xcRequireSignature(req, res, next) {
    const sig = req.get ? req.get('x-xc-signature') : (req.headers || {})['x-xc-signature'];
    const ts = req.get ? req.get('x-xc-timestamp') : (req.headers || {})['x-xc-timestamp'];
    const nonce = req.get ? req.get('x-xc-nonce') : (req.headers || {})['x-xc-nonce'];
    const bodyRaw = typeof req.rawBody === 'string' ? req.rawBody
      : (req.body && Object.keys(req.body).length ? JSON.stringify(req.body) : '');
    const path = (req.originalUrl || req.url || '').split('?')[0];
    const r = verifySignature({ secret, ts, nonce, signature: sig, method: req.method, path, bodyRaw });
    if (r.ok) { signStats.ok++; req.xcSigned = true; return next(); }
    signStats.byReason[r.reason] = (signStats.byReason[r.reason] || 0) + 1;
    if (onEvent) { try { onEvent({ reason: r.reason, unsigned: !!r.unsigned, method: req.method, path, ip: req.ip }); } catch {} }
    if (r.unsigned || r.reason === 'no_secret_configured') {
      signStats.unsigned++;
      if (tolerant) { req.xcUnsigned = true; return next(); }
    }
    signStats.rejected++;
    return res.status(401).json({ code: 401, msg: '请求签名校验失败', reason: r.reason });
  };
}

/* ================= ② 分接口令牌桶限流 =================
 * 每 (bucketName + key) 一只桶：capacity 突发上限，refillPerSec 持续速率。
 * key 默认取登录用户 id，退化为 IP（req.ip 已由 realip 口径处理时更准）。
 * 例：const payLimit = tokenBucket('wallet-pay', { capacity: 10, refillPerSec: 0.5 });
 */
const buckets = new Map(); // name:key -> {tokens, at}
function tokenBucket(name, { capacity = 30, refillPerSec = 5, keyFn = null } = {}) {
  return function xcTokenBucket(req, res, next) {
    const who = keyFn ? keyFn(req) : (req.userId || req.adminId || req.ip || 'anon');
    const k = name + ':' + who;
    const now = Date.now();
    let b = buckets.get(k);
    if (!b) { b = { tokens: capacity, at: now }; buckets.set(k, b); }
    b.tokens = Math.min(capacity, b.tokens + (now - b.at) / 1000 * refillPerSec);
    b.at = now;
    if (buckets.size > 20000) { // 防内存膨胀：清掉久未活动的满桶
      for (const [kk, vv] of buckets) if (now - vv.at > 3600e3) buckets.delete(kk);
    }
    if (b.tokens < 1) {
      const retryAfter = Math.ceil((1 - b.tokens) / refillPerSec);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ code: 429, msg: '请求太频繁，请稍后再试', retry_after: retryAfter });
    }
    b.tokens -= 1;
    return next();
  };
}
// 预置敏感接口口径（主 agent 挂载时直接取用，数值可调）
const LIMITS = {
  walletPay: () => tokenBucket('wallet-pay', { capacity: 10, refillPerSec: 0.5 }),
  authLogin: () => tokenBucket('auth-login', { capacity: 10, refillPerSec: 0.2 }),
  faceVerify: () => tokenBucket('face-verify', { capacity: 8, refillPerSec: 0.2 }),
  upload: () => tokenBucket('upload', { capacity: 20, refillPerSec: 1 }),
  adminWrite: () => tokenBucket('admin-write', { capacity: 30, refillPerSec: 2 }),
};

/* ================= ③ 数据脱敏 ================= */
const mask = {
  phone: v => { const s = String(v || ''); return s.length >= 7 ? s.slice(0, 3) + '****' + s.slice(-4) : '***'; },
  email: v => { const s = String(v || ''); const i = s.indexOf('@'); return i > 0 ? s[0] + '***' + s.slice(i) : '***'; },
  idCard: v => { const s = String(v || ''); return s.length >= 8 ? s.slice(0, 4) + '**********' + s.slice(-4) : '***'; },
  bankCard: v => { const s = String(v || '').replace(/\s/g, ''); return s.length >= 8 ? '**** **** **** ' + s.slice(-4) : '***'; },
  name: v => { const s = String(v || ''); return s ? s[0] + '*'.repeat(Math.max(1, s.length - 1)) : ''; },
  ip: v => { const s = String(v || ''); const p = s.split('.'); return p.length === 4 ? p[0] + '.' + p[1] + '.*.*' : (s.includes(':') ? s.split(':').slice(0, 2).join(':') + ':*' : '***'); },
  // 通用：保留首尾各 keep 位
  generic: (v, keep = 2) => { const s = String(v || ''); return s.length > keep * 2 ? s.slice(0, keep) + '***' + s.slice(-keep) : '***'; },
};
const SENSITIVE_KEYS = /password|passwd|pwd|pin|token|secret|authorization|cookie|pay_password|vault|sec_answer|id_card|bank|phone|mobile|email/i;
// 深拷贝脱敏：日志/审计/后台导出前过一遍，敏感键整值打码，phone/email 按形状打码
function maskDeep(obj, depth = 0) {
  if (depth > 6 || obj == null) return obj;
  if (Array.isArray(obj)) return obj.map(x => maskDeep(x, depth + 1));
  if (typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/password|passwd|pwd|token|secret|authorization|cookie|pay_password|vault|sec_answer/i.test(k)) out[k] = '***';
    else if (/phone|mobile/i.test(k) && typeof v === 'string') out[k] = mask.phone(v);
    else if (/email/i.test(k) && typeof v === 'string') out[k] = mask.email(v);
    else if (/id_card/i.test(k) && typeof v === 'string') out[k] = mask.idCard(v);
    else out[k] = maskDeep(v, depth + 1);
  }
  return out;
}

/* ================= ④ 文件魔数校验 =================
 * 不信扩展名/Content-Type，按文件头字节判真实类型；上传入口用 assertFileType(buf, ['jpg','png'])。
 */
const MAGIC = [
  { type: 'jpg', mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'png', mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'gif', mime: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { type: 'webp', mime: 'image/webp', bytes: [0x52, 0x49, 0x46, 0x46], offset: 0, also: { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] } },
  { type: 'bmp', mime: 'image/bmp', bytes: [0x42, 0x4d] },
  { type: 'pdf', mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
  { type: 'zip', mime: 'application/zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { type: 'mp4', mime: 'video/mp4', bytes: [0x66, 0x74, 0x79, 0x70], offset: 4 },
  { type: 'mp3', mime: 'audio/mpeg', bytes: [0x49, 0x44, 0x33] },
  { type: 'wav', mime: 'audio/wav', bytes: [0x52, 0x49, 0x46, 0x46], also: { offset: 8, bytes: [0x57, 0x41, 0x56, 0x45] } },
  { type: 'ogg', mime: 'audio/ogg', bytes: [0x4f, 0x67, 0x67, 0x53] },
  { type: 'exe', mime: 'application/x-msdownload', bytes: [0x4d, 0x5a], dangerous: true },
  { type: 'elf', mime: 'application/x-elf', bytes: [0x7f, 0x45, 0x4c, 0x46], dangerous: true },
  { type: 'apk', mime: 'application/vnd.android.package-archive', bytes: [0x50, 0x4b, 0x03, 0x04], note: '与 zip 同头，需再查包内 AndroidManifest.xml' },
];
function sniffFileType(buf) {
  if (!buf || buf.length < 4) return null;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  for (const m of MAGIC) {
    const off = m.offset || 0;
    if (b.length < off + m.bytes.length) continue;
    if (!m.bytes.every((x, i) => b[off + i] === x)) continue;
    if (m.also && !m.also.bytes.every((x, i) => b[m.also.offset + i] === x)) continue;
    if (m.type === 'apk') continue; // zip 先命中，apk 需结构校验，不在此误判
    return { type: m.type, mime: m.mime, dangerous: !!m.dangerous };
  }
  return null;
}
// 返回 {ok, sniffed, reason}；allowed 为类型数组如 ['jpg','png','webp']
function assertFileType(buf, allowed) {
  const s = sniffFileType(buf);
  if (!s) return { ok: false, sniffed: null, reason: 'unknown_magic' };
  if (s.dangerous) return { ok: false, sniffed: s, reason: 'dangerous_type' };
  if (allowed && allowed.length && !allowed.includes(s.type)) return { ok: false, sniffed: s, reason: 'type_not_allowed:' + s.type };
  return { ok: true, sniffed: s, reason: 'ok' };
}

/* ================= ⑤ 差分隐私加噪 =================
 * 拉普拉斯机制：对计数/聚合统计加噪，epsilon 越小隐私越强、误差越大。
 * 用途：后台统计导出、AI 优化脱敏样本聚合、人脸 optin 统计对外口径。
 * 注意：只对聚合值加噪，绝不对单人记录/余额/结算金额加噪。
 */
function laplaceNoise(epsilon = 1.0, sensitivity = 1) {
  const eps = Math.max(0.01, Number(epsilon) || 1);
  const scale = sensitivity / eps;
  let u = Math.random() - 0.5;
  if (u === 0) u = 1e-9;
  return -scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
}
function dpCount(count, epsilon = 1.0) {
  return Math.max(0, Math.round(Number(count || 0) + laplaceNoise(epsilon, 1)));
}
function dpHistogram(obj, epsilon = 1.0) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k] = dpCount(v, epsilon);
  return out;
}

module.exports = {
  signPayload, verifySignature, requireSignature, signStats, SIGN_WINDOW_MS,
  tokenBucket, LIMITS,
  mask, maskDeep, SENSITIVE_KEYS,
  sniffFileType, assertFileType,
  laplaceNoise, dpCount, dpHistogram,
};
