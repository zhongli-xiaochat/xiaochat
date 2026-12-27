/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.22 后台深度审计整改：可观测性/安全/可靠性/性能配置位
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { adminAuth, ownerOnly, isOwner } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const setting = (k, d) => { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } };

/* ---- schema ---- */
for (const sql of [
  "ALTER TABLE users ADD COLUMN is_test INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN deleted_at INTEGER DEFAULT 0",
  "ALTER TABLE sec_alerts ADD COLUMN hit_count INTEGER DEFAULT 1",
  "ALTER TABLE sec_alerts ADD COLUMN last_at INTEGER DEFAULT 0",
]) { try { db.exec(sql); } catch {} }
db.exec(`CREATE TABLE IF NOT EXISTS fix1252_slow_queries(
  id INTEGER PRIMARY KEY AUTOINCREMENT, ms INTEGER, sql TEXT, trace_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS fix1252_config_changes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, old_value TEXT, new_value TEXT,
  admin_id INTEGER DEFAULT 0, trace_id TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS fix1252_integrity_runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT, checked INTEGER, bad_count INTEGER, detail TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS fix1252_rum(
  id INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT, ms INTEGER, region TEXT, ua TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS fix1252_admin_devices(
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, fp TEXT, ip TEXT, first_at INTEGER, last_at INTEGER,
  UNIQUE(admin_id, fp));`);

/* ---- traceId 全链路 ---- */
function traceMiddleware(req, res, next) {
  const incoming = String(req.headers['x-trace-id'] || '').slice(0, 64);
  req.traceId = /^[A-Za-z0-9_-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Trace-Id', req.traceId);
  const t0 = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - t0;
    if (ms > 200 && (req.path.startsWith('/api') || req.path.startsWith('/admin/api'))) {
      try { db.prepare('INSERT INTO fix1252_slow_queries(ms,sql,trace_id,created_at) VALUES (?,?,?,?)')
        .run(ms, (req.method + ' ' + req.path).slice(0, 300), req.traceId, Date.now()); } catch {}
    }
    if (res.statusCode >= 500) console.error(`[500] traceId=${req.traceId} ${req.method} ${req.path} ${ms}ms`);
  });
  next();
}

/* ---- 后台 API 按 token 限流 20/秒（登录除外，登录有独立限流） ---- */
const adminBuckets = new Map();
function adminRateLimit(req, res, next) {
  if ((req.originalUrl || req.path).startsWith('/admin/api/auth/')) return next(); /* fix1288 挂载后 req.path 截断，用 originalUrl */
  const auth = String(req.headers.authorization || '');
  const cookie = /(?:^|;\s*)xc_admin=([^;]+)/.exec(req.headers.cookie || '');
  const key = crypto.createHash('sha256').update(auth || (cookie ? cookie[1] : '') || req.ip || '').digest('hex').slice(0, 24);
  const now = Date.now();
  /* 令牌桶：持续20/秒 + 突发60（后台首屏并行加载不误伤，持续抽库仍被卡）；
     XC_ADMIN_RATE_MULT 测试环境放宽（生产默认1） */
  const mult = Math.max(1, parseInt(process.env.XC_ADMIN_RATE_MULT || '1', 10) || 1);
  const rate = Math.max(1, parseInt(setting('admin_api_rate_per_sec', '20'), 10) || 20) * mult;
  const burst = rate * 3;
  let b = adminBuckets.get(key);
  if (!b) { b = { tokens: burst, at: now }; adminBuckets.set(key, b); }
  b.tokens = Math.min(burst, b.tokens + (now - b.at) / 1000 * rate); b.at = now;
  if (adminBuckets.size > 5000) adminBuckets.clear();
  if (b.tokens < 1) return res.status(429).json({ code: 429, msg: '后台接口请求过于频繁，稍等一下', traceId: req.traceId });
  b.tokens -= 1;
  next();
}

/* ---- CSRF 双提交：cookie 鉴权的写操作须带 X-CSRF-Token（Bearer 鉴权天然免疫 CSRF，放行） ---- */
function csrfTokenFor(req) {
  const cookie = /(?:^|;\s*)xc_admin=([^;]+)/.exec(req.headers.cookie || '');
  const seed = cookie ? cookie[1] : '';
  return crypto.createHmac('sha256', require('../middleware/auth').JWT_SECRET).update('csrf1252|' + seed).digest('hex').slice(0, 32);
}
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if ((req.originalUrl || req.path).startsWith('/admin/api/auth/')) return next(); /* fix1288 挂载后 req.path 截断，用 originalUrl */
  if (String(req.headers.authorization || '').startsWith('Bearer ')) return next();
  if (!/(?:^|;\s*)xc_admin=/.test(req.headers.cookie || '')) return next(); // 无 cookie 鉴权，后续 adminAuth 会 401
  const got = String(req.headers['x-csrf-token'] || '');
  if (got && got === csrfTokenFor(req)) return next();
  return res.status(403).json({ code: 403, msg: 'CSRF 校验失败，请刷新后台页面后重试', traceId: req.traceId });
}

/* ---- 高危操作二次验证：开启开关后须带 X-Reauth 当前密码（默认关，站长后台可开） ---- */
const REAUTH_PATHS = [/^\/admin\/api\/users\/\d+\/reset-login-password$/, /^\/admin\/api\/users\/\d+\/freeze-wallet$/,
  /^\/admin\/api\/users\/batch$/, /^\/admin\/api\/config\//, /^\/admin\/api\/security\/policies$/];
async function reauthGuard(req, res, next) {
  if (setting('admin_reauth_required', '0') !== '1') return next();
  if (!REAUTH_PATHS.some(re => re.test((req.originalUrl || req.path).split('?')[0]))) return next(); /* fix1288 二次验证真生效 */
  const pw = String(req.headers['x-reauth'] || '');
  // 先验 admin 身份再验密码
  const { verifyAdminToken } = require('../middleware/admin-auth');
  const header = req.headers.authorization || '';
  let token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) { const m = /(?:^|;\s*)xc_admin=([^;]+)/.exec(req.headers.cookie || ''); if (m) { try { token = decodeURIComponent(m[1]); } catch { token = m[1]; } } /* fix1298 畸形cookie不500 */ }
  if (!token) return next(); // 交给 adminAuth 401
  const v = verifyAdminToken(token);
  if (v.error) return next();
  if (!pw) return res.status(403).json({ code: 403, msg: '高危操作需二次验证：请带当前管理员密码重试', need_reauth: true, traceId: req.traceId });
  const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(v.user.id);
  let okPw = false;
  try { okPw = row && await require('bcryptjs').compare(pw.slice(0, 128), row.password_hash); } catch {}
  if (!okPw) return res.status(403).json({ code: 403, msg: '二次验证密码不正确', need_reauth: true, traceId: req.traceId });
  next();
}

/* ---- 钱包完整性（BigInt 安全：大额余额不溢出/不抛错） ---- */
function walletIntegrity() {
  const salt = String(process.env.JWT_SECRET || 'xc');
  const users = db.prepare('SELECT user_id, balance_cents FROM wallets').all();
  const bad = [];
  for (const w of users) {
    const txns = db.prepare('SELECT * FROM wallet_txns WHERE user_id=? ORDER BY id').all(w.user_id);
    let prev = 'GENESIS', sum = 0n, chainOk = true;
    for (const t of txns) {
      sum += BigInt(Math.trunc(num(t.amount_cents)));
      if (t.hash) {
        const h = crypto.createHash('sha256').update(salt + '|' + prev + '|' + t.user_id + '|' + t.type + '|' + t.amount_cents + '|' + t.created_at).digest('hex');
        if (h !== t.hash || t.prev_hash !== prev) chainOk = false;
        prev = t.hash;
      }
    }
    const bal = BigInt(Math.trunc(num(w.balance_cents)));
    if (!chainOk || sum !== bal) bad.push({ user_id: w.user_id, chainOk, ledger_sum: Number(sum), balance: Number(bal) });
  }
  return { checked: users.length, bad };
}
function runIntegrityPatrol() {
  try {
    const r = walletIntegrity();
    db.prepare('INSERT INTO fix1252_integrity_runs(checked,bad_count,detail,created_at) VALUES (?,?,?,?)')
      .run(r.checked, r.bad.length, JSON.stringify(r.bad.slice(0, 20)), Date.now());
    if (r.bad.length) {
      try { require('../utils/sec24').alert('wallet_integrity', `钱包完整性校验发现 ${r.bad.length} 个账户不平，请立即查看账本校验`, {}); } catch {}
    }
    return r;
  } catch (e) { console.error('integrity patrol', e.message); return null; }
}

/* ---- 配置变更留痕（site-settings.set 钩子调用） ---- */
function noteConfigChange(key, oldValue, newValue, adminId, traceId) {
  try {
    const mask = v => /secret|password|passwd|token|key/i.test(key) ? '••••' : String(v == null ? '' : v).slice(0, 200);
    db.prepare('INSERT INTO fix1252_config_changes(key,old_value,new_value,admin_id,trace_id,created_at) VALUES (?,?,?,?,?,?)')
      .run(String(key).slice(0, 120), mask(oldValue), mask(newValue), adminId || 0, traceId || '', Date.now());
  } catch {}
}

const adminRouter = express.Router();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });

adminRouter.get('/auth/csrf', adminAuth, (req, res) => ok(res, { csrf: csrfTokenFor(req) }));

adminRouter.get('/health', adminAuth, (req, res) => {
  let disk = null;
  try { const s = fs.statfsSync(path.join(__dirname, '../../uploads')); disk = { total: Number(s.blocks) * Number(s.bsize), free: Number(s.bavail) * Number(s.bsize) }; } catch {}
  let dbOk = false, users = 0;
  try { users = db.prepare('SELECT COUNT(*) c FROM users WHERE COALESCE(is_test,0)=0').get().c; dbOk = true; } catch {}
  ok(res, { db: dbOk ? 'ok' : 'error', disk, uptime_sec: Math.floor(process.uptime()), users,
    version: require('../version'), traceId: req.traceId, at: Date.now() });
});

/* clienterrors 页签接口（别名， ops3 原接口保留） */
adminRouter.get('/client-errors', adminAuth, (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM client_error_logs ORDER BY id DESC LIMIT 100').all();
    return ok(res, { list: rows, total: rows.length });
  } catch { return ok(res, { list: [], total: 0, note: '暂无前端错误上报' }); }
});

adminRouter.get('/slow-queries', adminAuth, (req, res) => {
  const rows = db.prepare('SELECT sql, COUNT(*) hits, MAX(ms) max_ms, AVG(ms) avg_ms FROM fix1252_slow_queries WHERE created_at>? GROUP BY sql ORDER BY max_ms DESC LIMIT 20')
    .all(Date.now() - 86400000);
  ok(res, { top: rows });
});

/* 首屏接口合并 dashboard */
adminRouter.get('/dashboard1252', adminAuth, (req, res) => {
  const c = sql => { try { return num(db.prepare(sql).get().c); } catch { return 0; } };
  ok(res, {
    users: c('SELECT COUNT(*) c FROM users WHERE COALESCE(is_test,0)=0 AND COALESCE(deleted_at,0)=0'),
    test_users: c('SELECT COUNT(*) c FROM users WHERE COALESCE(is_test,0)=1'),
    messages: c('SELECT COUNT(*) c FROM messages'),
    alerts_open: c('SELECT COUNT(*) c FROM sec_alerts WHERE handled=0'),
    version: require('../version'),
    integrity_last: db.prepare('SELECT * FROM fix1252_integrity_runs ORDER BY id DESC LIMIT 1').get() || null,
  });
});

adminRouter.get('/version-board', adminAuth, (req, res) => {
  let changelog = [];
  try { changelog = db.prepare('SELECT version_name,version_code,title,summary,publish_at FROM changelog_versions ORDER BY version_code DESC LIMIT 5').all(); } catch {}
  ok(res, { current: require('../version'), changelog,
    planning: { postgres: '规划中（配置位 XC_DB_URL，未迁移）', redis: '规划中（配置位 XC_REDIS_URL，未迁移）',
      object_storage: '规划中（配置位 OSS_*，未迁移）', audit_archive_days: 90 } });
});

adminRouter.get('/config-changes', adminAuth, (req, res) => {
  ok(res, { list: db.prepare('SELECT * FROM fix1252_config_changes ORDER BY id DESC LIMIT 100').all() });
});

/* 回收站：软删除 7 天恢复 */
adminRouter.get('/recycle-bin', adminAuth, (req, res) => {
  const rows = db.prepare("SELECT id,account,username,role,deleted_at FROM users WHERE COALESCE(deleted_at,0)>0 ORDER BY deleted_at DESC LIMIT 100").all();
  ok(res, { list: rows.map(r => ({ ...r, restore_until: num(r.deleted_at) + 7 * 86400000 })) });
});
adminRouter.post('/recycle-bin/:id/restore', adminAuth, ownerOnly, (req, res) => {
  const id = Number(req.params.id);
  const r = db.prepare("UPDATE users SET deleted_at=0, status='active' WHERE id=? AND COALESCE(deleted_at,0)>0").run(id);
  if (!r.changes) return res.status(404).json({ msg: '回收站里没有这个用户（可能已过期清除）' });
  writeLog(req.admin.id, 'recycle_restore', 'user', id, {}, req.ip);
  ok(res, { restored: id });
});

/* 测试账号打标 */
adminRouter.post('/users/:id/mark-test', adminAuth, ownerOnly, (req, res) => {
  const id = Number(req.params.id);
  const on = req.body && req.body.is_test ? 1 : 0;
  const r = db.prepare('UPDATE users SET is_test=? WHERE id=?').run(on, id);
  if (!r.changes) return res.status(404).json({ msg: '用户不存在' });
  writeLog(req.admin.id, 'mark_test', 'user', id, { is_test: on }, req.ip);
  ok(res, { id, is_test: on });
});

/* 钱包完整性手动跑 + 历史 */
adminRouter.post('/wallet-integrity/run', adminAuth, (req, res) => { const r = runIntegrityPatrol(); ok(res, r); });
adminRouter.get('/wallet-integrity/runs', adminAuth, (req, res) =>
  ok(res, { list: db.prepare('SELECT * FROM fix1252_integrity_runs ORDER BY id DESC LIMIT 20').all() }));

/* OpenAPI 文档（fix1299:遍历 Express 路由栈生成全部路由,含挂载前缀/路径参数） */
adminRouter.get('/openapi.json', adminAuth, (req, res) => {
  try {
    res.json(require('../utils/openapi1299').buildOpenApi(req.app,
      { title: '小聊 API（用户端+后台全部路由）', version: require('../version').name }));
  } catch (e) { res.status(500).json({ code: 500, msg: 'OpenAPI 生成失败：' + e.message }); }
});

/* RUM 真实用户测速上报（用户端） */
const userRouter = express.Router();
userRouter.post('/rum1252', (req, res) => {
  const b = req.body || {};
  try { db.prepare('INSERT INTO fix1252_rum(page,ms,region,ua,created_at) VALUES (?,?,?,?,?)')
    .run(String(b.page || '').slice(0, 80), Math.min(60000, Math.max(0, Math.trunc(num(b.ms)))),
      String(b.region || '').slice(0, 40), String(req.headers['user-agent'] || '').slice(0, 120), Date.now()); } catch {}
  res.json({ ok: true, traceId: req.traceId });
});
adminRouter.get('/rum', adminAuth, (req, res) => {
  ok(res, { by_region: db.prepare('SELECT region, COUNT(*) hits, AVG(ms) avg_ms FROM fix1252_rum WHERE created_at>? GROUP BY region ORDER BY hits DESC LIMIT 20').all(Date.now() - 86400000) });
});

/* 每小时钱包完整性 + 回收站过期清除 */
function startPatrols() {
  const run = () => {
    runIntegrityPatrol();
    try { db.prepare('DELETE FROM users WHERE COALESCE(deleted_at,0)>0 AND deleted_at<?').run(Date.now() - 7 * 86400000); } catch {}
    try { db.prepare('DELETE FROM fix1252_slow_queries WHERE created_at<?').run(Date.now() - 7 * 86400000); } catch {}
  };
  setTimeout(run, 120000).unref();
  setInterval(run, 3600000).unref();
}

module.exports = { traceMiddleware, adminRateLimit, csrfGuard, reauthGuard, adminRouter, userRouter,
  walletIntegrity, runIntegrityPatrol, noteConfigChange, startPatrols, csrfTokenFor };
