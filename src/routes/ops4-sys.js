/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (ops4) 后台安全/系统/顶层 9 项（6~14）：
   6 操作回放/风险会话日志  7 IP 风控面板  8 证书&密钥管理  9 隐私脱敏预览
   10 日志归档管理  11 通知渠道统一管理  12 配置变更对比  13 服务健康探针  14 自动化任务编排
   挂载（由集成方在 server.js 完成，本文件不自挂）：
     const ops4sys = require('./routes/ops4-sys');
     app.use(ops4sys.ipGuard);                       // 尽早挂，全部路由之前
     app.use('/admin/api/ops4', ops4sys.adminRouter); // 与 ops4 另一文件同前缀，路径不冲突
     setInterval(() => ops4sys.runAutomationTick(), 5 * 60 * 1000).unref();
   只加新表（ops_* 前缀 + user_tags 兜底建表，与 admin-ops/ops2 同构），不改旧表语义；
   写操作一律 writeLog 审计；密钥只回名称/用途/是否配置/长度等级，绝不回明文值。
   降级口径（如实标注，不假装）：无 GeoIP 库，地区限制靠请求头 cf-ipcountry 等尽力匹配；
   无短信服务商，sms 渠道未接入；敏感拦截开关只落 site_settings，既有 words.hitSensitive
   尚未读取该开关（待审核规则侧接入）；渠道开关落 site_settings，既有发送路径未全部读取。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');

const now = () => Date.now();
const DAY = 86400000;
const root = path.join(__dirname, '..', '..');
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) });
const err = (res, status, msg) => res.status(status).json({ code: status, msg });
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
function getSettingJson(key, def) {
  try { const v = getSetting(key, ''); return v ? JSON.parse(v) : def; } catch { return def; }
}
const tableExists = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
function columnsOf(table) {
  try { return db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name); } catch { return []; }
}
const audit = (req, action, tt, tid, detail) => { try { writeLog(req.admin && req.admin.id, action, tt, tid || 0, detail || {}, req.ip || ''); } catch {} };
function needPerm(...perms) {
  return (req, res, next) => {
    if (req.admin && (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p)))) return next();
    return err(res, 403, permDeniedMsg(perms[0]));
  };
}
/* 读按域收紧（旧版任一权限位可读全部：账本/会话/设备/资产全裸奔）；写去掉 siteset 兜底，
   只认对应域权限。站长由 needPerm 内 isOwner 恒放行，不受收紧影响。 */
const readOf = perm => needPerm(perm);
const needRead = needPerm('security', 'system');
const needWrite = (...specific) => needPerm(...specific);
const needSecSys = needPerm('security', 'system');
const parseJson = (s, def) => { try { return JSON.parse(s || ''); } catch { return def; } };
const clampStr = (v, n) => String(v == null ? '' : v).slice(0, n);

/* ================= 建表（只加不改） ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS ops_risk_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, admin_name TEXT DEFAULT '',
  action TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'other', target TEXT DEFAULT '',
  detail TEXT DEFAULT '{}', ip TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_risk_at ON ops_risk_ops(created_at, id);
CREATE INDEX IF NOT EXISTS idx_ops_risk_cat ON ops_risk_ops(category, created_at);
CREATE TABLE IF NOT EXISTS ops_ip_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ip_or_cidr TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'black',
  region TEXT DEFAULT '', action TEXT NOT NULL DEFAULT 'block', reason TEXT DEFAULT '',
  expires_at INTEGER DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_ip_rules_status ON ops_ip_rules(status, kind);
CREATE TABLE IF NOT EXISTS ops_ip_hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT DEFAULT '', path TEXT DEFAULT '',
  rule_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_ip_hits_at ON ops_ip_hits(created_at, id);
CREATE INDEX IF NOT EXISTS idx_ops_ip_hits_ip ON ops_ip_hits(ip, created_at);
CREATE TABLE IF NOT EXISTS ops_key_rotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key_name TEXT NOT NULL, admin_id INTEGER DEFAULT 0,
  note TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_key_rot ON ops_key_rotations(key_name, created_at);
CREATE TABLE IF NOT EXISTS ops_privacy_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL, target_user_id INTEGER NOT NULL,
  field TEXT NOT NULL, reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
  approver_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  decided_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_ops_priv_status ON ops_privacy_requests(status, created_at);
CREATE TABLE IF NOT EXISTS ops_log_archive_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, detail TEXT DEFAULT '{}',
  total_deleted INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_channel_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, level TEXT DEFAULT 'error',
  message TEXT DEFAULT '', created_at INTEGER NOT NULL, resolved_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_ops_chan_alert ON ops_channel_alerts(channel, created_at);
CREATE TABLE IF NOT EXISTS ops_config_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, old_value TEXT, new_value TEXT,
  admin_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL, note TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_ops_cfg_key ON ops_config_changes(key, created_at);
CREATE TABLE IF NOT EXISTS ops_config_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER DEFAULT 0, data TEXT NOT NULL,
  key_count INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_auto_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0, config TEXT DEFAULT '{}', schedule_desc TEXT DEFAULT '',
  last_run_at INTEGER DEFAULT 0, last_result TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_auto_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, rule_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'running',
  detail TEXT DEFAULT '', started_at INTEGER NOT NULL, finished_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_ops_auto_runs ON ops_auto_runs(rule_id, started_at);
CREATE TABLE IF NOT EXISTS user_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tag TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto', score INTEGER DEFAULT 0,
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(user_id, tag, source));
`);

const adminRouter = express.Router();
adminRouter.use(adminAuth);

/* ================= 6. 操作回放 / 风险会话日志 ================= */
const RISK_CATEGORIES = ['perm', 'fund', 'risk', 'config', 'other'];
/* 供其他模块调用：recordRiskOp(req, category, action, target, detail)
   req 可为 express req（取 req.admin/req.ip），也可为 null 或 {admin_id, admin_name, ip}。 */
function recordRiskOp(req, category, action, target, detail) {
  try {
    const admin = (req && req.admin) || {};
    const adminId = Number(admin.id || (req && req.admin_id) || 0);
    let adminName = admin.username || admin.account || (req && req.admin_name) || '';
    if (!adminName && adminId) {
      const u = db.prepare('SELECT username, account FROM users WHERE id=?').get(adminId);
      if (u) adminName = u.username || u.account || '';
    }
    const cat = RISK_CATEGORIES.includes(category) ? category : 'other';
    const info = db.prepare(`INSERT INTO ops_risk_ops(admin_id, admin_name, action, category, target, detail, ip, created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(adminId, clampStr(adminName, 80), clampStr(action, 120), cat,
      clampStr(target, 200), JSON.stringify(detail || {}).slice(0, 8000),
      clampStr((req && req.ip) || '', 64), now());
    return Number(info.lastInsertRowid);
  } catch { return 0; }
}
/* admin_logs 高危动作归类（聚合来源：既有哈希链操作日志表 admin_logs） */
function categorizeAdminAction(action) {
  const a = String(action || '').toLowerCase();
  if (/(perm|role|admin_create|admin_delete|admin_update|grant|revoke|owner|rbac)/.test(a)) return 'perm';
  if (/(wallet|balance|loan|freeze|unfreeze|transfer|recharge|refund|credit|adjust|payout|stock|lottery)/.test(a)) return 'fund';
  if (/(ban|black|restrict|ip_|security|delete_user|kick|force|lock|honeypot|soc)/.test(a)) return 'risk';
  if (/(setting|config|flag|switch|site|announce|word|channel|backup|restore)/.test(a)) return 'config';
  return null; // 非高危不聚合
}
const HIGH_RISK_SQL = `(lower(action) LIKE '%perm%' OR lower(action) LIKE '%role%' OR lower(action) LIKE '%grant%'
  OR lower(action) LIKE '%revoke%' OR lower(action) LIKE '%wallet%' OR lower(action) LIKE '%balance%'
  OR lower(action) LIKE '%loan%' OR lower(action) LIKE '%freeze%' OR lower(action) LIKE '%transfer%'
  OR lower(action) LIKE '%recharge%' OR lower(action) LIKE '%refund%' OR lower(action) LIKE '%credit%'
  OR lower(action) LIKE '%ban%' OR lower(action) LIKE '%black%' OR lower(action) LIKE '%restrict%'
  OR lower(action) LIKE '%ip_%' OR lower(action) LIKE '%security%' OR lower(action) LIKE '%delete%'
  OR lower(action) LIKE '%setting%' OR lower(action) LIKE '%config%' OR lower(action) LIKE '%flag%'
  OR lower(action) LIKE '%backup%' OR lower(action) LIKE '%restore%' OR lower(action) LIKE '%admin_%')`;
function riskRowOut(r) {
  return {
    id: 'risk-' + r.id, source: 'ops_risk_ops', source_id: r.id,
    admin_id: r.admin_id, admin_name: r.admin_name, action: r.action, category: r.category,
    target: r.target, detail: parseJson(r.detail, {}), ip: r.ip, created_at: r.created_at,
  };
}
function logRowOut(r) {
  return {
    id: 'log-' + r.id, source: 'admin_logs', source_id: r.id,
    admin_id: r.admin_id, admin_name: r.admin_name || '', action: r.action,
    category: categorizeAdminAction(r.action) || 'other',
    target: (r.target_type || '') + (r.target_id ? ':' + r.target_id : ''),
    detail: parseJson(r.detail, {}), ip: r.ip, created_at: r.created_at,
  };
}
adminRouter.get('/risk-ops', readOf('security'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const category = RISK_CATEGORIES.includes(req.query.category) ? req.query.category : '';
  const adminId = Number(req.query.admin_id || req.query.admin || 0) || 0;
  const from = Number(req.query.from || req.query.start || 0) || 0;
  const to = Number(req.query.to || req.query.end || 0) || 0;
  const fetchN = page * size;
  const w1 = [], a1 = [];
  if (category) { w1.push('category=?'); a1.push(category); }
  if (adminId) { w1.push('admin_id=?'); a1.push(adminId); }
  if (from) { w1.push('created_at>=?'); a1.push(from); }
  if (to) { w1.push('created_at<=?'); a1.push(to); }
  const where1 = w1.length ? ' WHERE ' + w1.join(' AND ') : '';
  const riskRows = db.prepare(`SELECT * FROM ops_risk_ops${where1} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...a1, fetchN);
  const riskTotal = db.prepare(`SELECT COUNT(*) c FROM ops_risk_ops${where1}`).get(...a1).c;
  let logRows = [], logTotal = 0;
  if (tableExists('admin_logs')) {
    const w2 = [HIGH_RISK_SQL], a2 = [];
    if (adminId) { w2.push('l.admin_id=?'); a2.push(adminId); }
    if (from) { w2.push('l.created_at>=?'); a2.push(from); }
    if (to) { w2.push('l.created_at<=?'); a2.push(to); }
    const where2 = ' WHERE ' + w2.join(' AND ');
    /* category 过滤在 JS 侧按 categorizeAdminAction 精确匹配，故多取一些再过滤 */
    const raw = db.prepare(`SELECT l.*, COALESCE(u.username, u.account, '') AS admin_name
      FROM admin_logs l LEFT JOIN users u ON u.id=l.admin_id${where2}
      ORDER BY l.created_at DESC, l.id DESC LIMIT ?`).all(...a2, category ? fetchN * 5 : fetchN);
    const mapped = raw.map(logRowOut).filter(r => !category || r.category === category);
    logRows = mapped.slice(0, fetchN);
    logTotal = category ? mapped.length : db.prepare(`SELECT COUNT(*) c FROM admin_logs l${where2}`).get(...a2).c;
  }
  const merged = [...riskRows.map(riskRowOut), ...logRows]
    .sort((x, y) => (y.created_at - x.created_at) || String(y.id).localeCompare(String(x.id)));
  ok(res, {
    items: merged.slice((page - 1) * size, page * size),
    total: riskTotal + logTotal, page, size,
    sources: { ops_risk_ops: riskTotal, admin_logs_high_risk: logTotal },
    note: '聚合 ops_risk_ops（recordRiskOp 写入）与 admin_logs 高危动作（按动作名归类 perm/fund/risk/config）；id 前缀 risk-/log- 区分来源',
  });
});
adminRouter.get('/risk-ops/export', readOf('security'), (req, res) => {
  const rows = db.prepare('SELECT * FROM ops_risk_ops ORDER BY id DESC LIMIT 1000').all();
  const csv = 'id,action,target,created_at\n' + rows.map(r => [r.id, r.action || '', String(r.target || '').replace(/,/g, ' '), r.created_at || ''].join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="risk-ops.csv"');
  res.send(csv);
});
adminRouter.get('/risk-ops/:id', readOf('security'), (req, res) => {
  const rawId = String(req.params.id || '');
  let item = null;
  if (rawId.startsWith('log-')) {
    const r = tableExists('admin_logs') && db.prepare(`SELECT l.*, COALESCE(u.username, u.account, '') AS admin_name
      FROM admin_logs l LEFT JOIN users u ON u.id=l.admin_id WHERE l.id=?`).get(Number(rawId.slice(4)));
    if (r) item = logRowOut(r);
  } else {
    const id = Number(rawId.replace(/^risk-/, ''));
    const r = db.prepare('SELECT * FROM ops_risk_ops WHERE id=?').get(id);
    if (r) item = riskRowOut(r);
    else if (tableExists('admin_logs')) {
      const l = db.prepare(`SELECT l.*, COALESCE(u.username, u.account, '') AS admin_name
        FROM admin_logs l LEFT JOIN users u ON u.id=l.admin_id WHERE l.id=?`).get(id);
      if (l) item = logRowOut(l);
    }
  }
  if (!item) return err(res, 404, '风险操作记录不存在');
  /* 上下文步骤：优先 detail.steps；否则合成步骤 + 同管理员前后 5 分钟内的 admin_logs 作为上下文 */
  let steps = Array.isArray(item.detail && item.detail.steps) ? item.detail.steps : null;
  if (!steps) {
    steps = [
      { step: '发起', at: item.created_at, text: `管理员 ${item.admin_name || item.admin_id}（IP ${item.ip || '未知'}）发起 ${item.action}` },
      { step: '目标', at: item.created_at, text: '操作目标：' + (item.target || '未记录') },
      { step: '详情', at: item.created_at, text: JSON.stringify(item.detail || {}).slice(0, 500) },
    ];
    if (tableExists('admin_logs') && item.admin_id) {
      const ctx = db.prepare(`SELECT action, target_type, target_id, created_at FROM admin_logs
        WHERE admin_id=? AND created_at BETWEEN ? AND ? ORDER BY created_at LIMIT 20`)
        .all(item.admin_id, item.created_at - 300000, item.created_at + 300000);
      ctx.forEach(c => steps.push({
        step: '上下文', at: c.created_at,
        text: `${c.action} → ${c.target_type || ''}${c.target_id ? ':' + c.target_id : ''}`,
      }));
    }
    steps.sort((a, b) => a.at - b.at);
  }
  ok(res, { ...item, detail: { ...(item.detail || {}), steps }, steps });
});

/* ================= 7. IP 风控面板 ================= */
function normalizeIp(ip) {
  let s = String(ip || '').trim().toLowerCase();
  if (s.startsWith('::ffff:')) s = s.slice(7);
  return s;
}
function ipToBigInt(ip) {
  const s = normalizeIp(ip);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const parts = s.split('.').map(Number);
    if (parts.some(p => p > 255)) return null;
    return { v: 4, n: parts.reduce((a, p) => (a << 8n) + BigInt(p), 0n), bits: 32 };
  }
  if (s.includes(':')) {
    try {
      let [head, tail] = s.split('::');
      const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
      if (tail === undefined && h.length !== 8) return null;
      const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
      if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
      return { v: 6, n: groups.reduce((a, g) => (a << 16n) + BigInt(parseInt(g, 16)), 0n), bits: 128 };
    } catch { return null; }
  }
  return null;
}
function ipMatchesRule(ip, ipOrCidr) {
  const rule = String(ipOrCidr || '').trim();
  if (!rule) return false;
  if (!rule.includes('/')) return normalizeIp(ip) === normalizeIp(rule);
  const [base, prefixStr] = rule.split('/');
  const a = ipToBigInt(ip), b = ipToBigInt(base);
  const prefix = Number(prefixStr);
  if (!a || !b || a.v !== b.v || !Number.isInteger(prefix) || prefix < 0 || prefix > a.bits) return false;
  if (prefix === 0) return true;
  const shift = BigInt(a.bits - prefix);
  return (a.n >> shift) === (b.n >> shift);
}
function validIpOrCidr(s) {
  const v = String(s || '').trim();
  if (!v || v.length > 64) return false;
  if (!v.includes('/')) return !!ipToBigInt(v);
  const [base, p] = v.split('/');
  const b = ipToBigInt(base), prefix = Number(p);
  return !!b && Number.isInteger(prefix) && prefix >= 0 && prefix <= b.bits;
}
const IP_SETTINGS_KEY = 'ops4_ip_risk_settings';
function ipSettings() {
  const s = getSettingJson(IP_SETTINGS_KEY, {});
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : d; };
  return {
    proxyBlock: !!s.proxyBlock,
    regionsBlocked: Array.isArray(s.regionsBlocked) ? s.regionsBlocked.map(x => String(x).toUpperCase()) : [],
    /* (v1.14.0) 前端阈值表单字段：自动封禁开关/登录失败阈值/单IP限流/自动封禁时长 */
    auto_block: s.auto_block == null ? true : !!s.auto_block,
    max_login_fail: num(s.max_login_fail, 20, 3, 10000),
    rate_limit_per_min: num(s.rate_limit_per_min, 600, 10, 100000),
    block_hours: num(s.block_hours, 24, 1, 8760),
  };
}
let ipRuleCache = { at: 0, rules: [] };
function activeIpRules() {
  if (now() - ipRuleCache.at < 5000) return ipRuleCache.rules;
  let rules = [];
  try {
    rules = db.prepare(`SELECT * FROM ops_ip_rules WHERE status='active' AND (expires_at=0 OR expires_at>?)`).all(now());
  } catch {}
  ipRuleCache = { at: now(), rules };
  return rules;
}
const ipRateHits = new Map();
function ipRateLimited(ip, perMin) {
  const t = now();
  const arr = (ipRateHits.get(ip) || []).filter(x => t - x < 60000);
  arr.push(t); ipRateHits.set(ip, arr);
  if (ipRateHits.size > 50000) for (const [k, v] of ipRateHits) if (!v.length || t - v[v.length - 1] > 60000) ipRateHits.delete(k);
  return arr.length > perMin;
}
function recordIpHit(ip, p, ruleId) {
  try { db.prepare('INSERT INTO ops_ip_hits(ip, path, rule_id, created_at) VALUES (?,?,?,?)').run(clampStr(ip, 64), clampStr(p, 200), ruleId || 0, now()); } catch {}
}
function countryOf(req) {
  const h = req.headers || {};
  return String(h['cf-ipcountry'] || h['x-vercel-ip-country'] || h['x-country-code'] || h['x-geo-country'] || '').trim().toUpperCase();
}
/* ipGuard：挂在全部路由之前。allow 规则优先放行；black 规则命中 403 记 hits；
   region 规则/regionsBlocked 靠请求头国家码尽力匹配（无 GeoIP 库，头缺失则不拦，如实降级）；
   proxyBlock 开时：Via 头或 X-Forwarded-For 多级（>1 跳）视为代理特征拦截。
   注意：本站若在 nginx/Cloudflare 后且未正确配置 trust proxy，XFF 多级可能误伤，开关默认关。 */
/* 验证码/解锁白名单（防死锁，报告整改）：本层挂全站，req.path 为全路径。
   只放行验证码取图/校验本身与邮件解锁，不放行登录/支付：
   /api/captcha/*（滑块 slide/new|verify）、/api/sec24/captcha*、/api/f22/security/captcha*、
   /api/auth/email/human-*、/api/auth/email-unlock/*、/admin/api/auth/email-unlock/*（后两者预留）。 */
const CAPTCHA_UNLOCK_RE = /^\/(api\/captcha(\/|$)|api\/sec24\/captcha(\/|$)|api\/f22\/security\/captcha(\/|$)|api\/auth\/email\/human-[a-z-]+|api\/auth\/email-unlock(\/|$)|admin\/api\/auth\/email-unlock(\/|$))/;
function ipGuard(req, res, next) {
  try {
    if (CAPTCHA_UNLOCK_RE.test(req.path || '')) return next();
    const ip = normalizeIp(req.ip || (req.socket && req.socket.remoteAddress) || '');
    const rules = activeIpRules();
    const blackRules = rules.filter(r => r.kind === 'black');
    if (blackRules.some(r => r.action === 'allow' && ipMatchesRule(ip, r.ip_or_cidr))) return next();
    /* (v1.14.0) limit 规则：命中网段按 rate_limit_per_min 限流（内存滑窗，单进程口径） */
    const limitHit = blackRules.find(r => r.action === 'limit' && ipMatchesRule(ip, r.ip_or_cidr));
    if (limitHit && ipRateLimited(ip, ipSettings().rate_limit_per_min)) {
      recordIpHit(ip, req.path || req.url || '', limitHit.id);
      res.setHeader('Retry-After', '60'); return res.status(429).json({ code: 429, retry_after: 60, msg: '该 IP 请求过于频繁，已被风控限流，约 60 秒后恢复', unlock_url: '/api/sec1248/wallet/self-unfreeze' });
    }
    const hit = blackRules.find(r => r.action === 'block' && ipMatchesRule(ip, r.ip_or_cidr));
    if (hit) {
      recordIpHit(ip, req.path || req.url || '', hit.id);
      /* 5.0.182 风控分级：临时规则 429+Retry-After 给恢复时间；永久规则 429+申诉提示，不再裸 403。
         retry_after=真实剩余秒（按 expires_at 算）：封禁不因重试延长，故只会递减不会变大；
         unlock_url 与 security 层 ipGuard 一致。 */
      const retryAfter = hit.expires_at && hit.expires_at > now() ? Math.max(1, Math.ceil((hit.expires_at - now()) / 1000)) : 3600;
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ code: 429, retry_after: retryAfter, msg: hit.expires_at ? '该 IP 已被风控临时限制，约 ' + retryAfter + ' 秒后自动恢复' : '该 IP 已被风控限制，如为误伤请联系站长申诉解封', unlock_url: '/api/sec1248/wallet/self-unfreeze' });
    }
    const country = countryOf(req);
    if (country) {
      const regionHit = rules.find(r => r.kind === 'region' && r.action === 'block'
        && String(r.region || '').toUpperCase() === country);
      const settings = ipSettings();
      if (regionHit || settings.regionsBlocked.includes(country)) {
        recordIpHit(ip, req.path || req.url || '', regionHit ? regionHit.id : 0);
        return res.status(403).json({ code: 403, msg: '该地区访问已被限制', unlock_url: '/api/sec1248/wallet/self-unfreeze' });
      }
    }
    if (ipSettings().proxyBlock) {
      const xff = String(req.headers['x-forwarded-for'] || '');
      const hops = xff ? xff.split(',').map(s => s.trim()).filter(Boolean).length : 0;
      if (req.headers.via || hops > 1) {
        recordIpHit(ip, req.path || req.url || '', 0);
        return res.status(403).json({ code: 403, msg: '检测到代理访问，已被风控拦截', unlock_url: '/api/sec1248/wallet/self-unfreeze' });
      }
    }
  } catch { /* 风控中间件自身异常绝不阻断业务 */ }
  return next();
}
adminRouter.get('/ip-risk/overview', readOf('security'), (req, res) => {
  const since = now() - DAY;
  const ruleStats = db.prepare(`SELECT kind, action, status, COUNT(*) c FROM ops_ip_rules GROUP BY kind, action, status`).all();
  const hits24h = db.prepare('SELECT COUNT(*) c FROM ops_ip_hits WHERE created_at>=?').get(since).c;
  const topIps = db.prepare(`SELECT ip, COUNT(*) c, MAX(created_at) last_at FROM ops_ip_hits
    WHERE created_at>=? GROUP BY ip ORDER BY c DESC LIMIT 10`).all(since);
  const recentHits = db.prepare('SELECT * FROM ops_ip_hits ORDER BY id DESC LIMIT 20').all();
  ok(res, {
    rules_total: db.prepare('SELECT COUNT(*) c FROM ops_ip_rules').get().c,
    rules_active: db.prepare("SELECT COUNT(*) c FROM ops_ip_rules WHERE status='active' AND (expires_at=0 OR expires_at>?)").get(now()).c,
    rule_stats: ruleStats, hits_24h: hits24h, blocked_24h: hits24h,
    top_ips: topIps, attack_top: topIps, recent_hits: recentHits,
    settings: ipSettings(),
    note: '无 GeoIP 库：地区限制靠 cf-ipcountry/x-vercel-ip-country/x-country-code 请求头尽力匹配，头缺失时不拦截；代理拦截靠 Via 头与 X-Forwarded-For 多级特征',
  });
});
adminRouter.get('/ip-rules', readOf('security'), (req, res) => {
  const { page, size } = pageOf(req, 50);
  const w = [], a = [];
  if (req.query.kind) { w.push('kind=?'); a.push(req.query.kind); }
  if (req.query.status) { w.push('status=?'); a.push(req.query.status); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const rows = db.prepare(`SELECT * FROM ops_ip_rules${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_ip_rules${where}`).get(...a).c;
  const items = rows.map(ipRuleOut);
  ok(res, { items, rules: items, total, page, size, settings: ipSettings() });
});
adminRouter.post('/ip-rules', needWrite('security', 'system'), (req, res) => {
  const b = req.body || {};
  const kind = b.kind === 'region' ? 'region' : 'black';
  const action = ['allow', 'limit'].includes(b.action) ? b.action : 'block';
  const ipOrCidr = clampStr(b.ip_or_cidr || b.ip || '', 64).trim();
  const region = clampStr(b.region || '', 16).trim().toUpperCase();
  if (kind === 'black' && !validIpOrCidr(ipOrCidr)) return err(res, 400, 'ip_or_cidr 不是合法 IP 或 CIDR');
  if (kind === 'region' && !/^[A-Z]{2}$/.test(region)) return err(res, 400, 'region 须为 2 位国家/地区码（如 CN、US）');
  const hours = Number(b.hours != null ? b.hours : b.expires_hours);
  const expiresAt = Number(b.expires_at || 0) || (hours > 0 ? now() + Math.min(hours, 87600) * 3600000 : 0);
  const info = db.prepare(`INSERT INTO ops_ip_rules(ip_or_cidr, kind, region, action, reason, expires_at, status, created_by, created_at)
    VALUES (?,?,?,?,?,?, 'active', ?, ?)`).run(ipOrCidr, kind, region, action, clampStr(b.reason, 300), expiresAt, req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  ipRuleCache.at = 0;
  audit(req, 'ip_rule_create', 'ops_ip_rule', id, { ip_or_cidr: ipOrCidr, kind, region, action });
  recordRiskOp(req, 'risk', 'ip_rule_create', 'ip_rule:' + id, { ip_or_cidr: ipOrCidr, kind, region, action, reason: clampStr(b.reason, 300) });
  ok(res, { id, rule: ipRuleOut(db.prepare('SELECT * FROM ops_ip_rules WHERE id=?').get(id)) });
});
adminRouter.delete('/ip-rules/:id', needWrite('security', 'system'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_ip_rules WHERE id=?').get(req.params.id);
  if (!rule) return err(res, 404, 'IP 规则不存在');
  db.prepare('DELETE FROM ops_ip_rules WHERE id=?').run(rule.id);
  ipRuleCache.at = 0;
  audit(req, 'ip_rule_delete', 'ops_ip_rule', rule.id, { ip_or_cidr: rule.ip_or_cidr, kind: rule.kind, region: rule.region });
  recordRiskOp(req, 'risk', 'ip_rule_delete', 'ip_rule:' + rule.id, { ip_or_cidr: rule.ip_or_cidr, kind: rule.kind, region: rule.region });
  ok(res, { deleted: true, id: rule.id });
});
adminRouter.post('/ip-risk/settings', needWrite('security', 'system'), (req, res) => {
  const b = req.body || {};
  const cur = ipSettings();
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Math.floor(n))) : d; };
  const nextSettings = {
    proxyBlock: b.proxyBlock != null ? !!b.proxyBlock : cur.proxyBlock,
    regionsBlocked: Array.isArray(b.regionsBlocked)
      ? [...new Set(b.regionsBlocked.map(x => String(x).trim().toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x)))]
      : cur.regionsBlocked,
    auto_block: b.auto_block != null ? !!b.auto_block : cur.auto_block,
    max_login_fail: num(b.max_login_fail != null ? b.max_login_fail : b.login_fail_limit, cur.max_login_fail, 3, 10000),
    rate_limit_per_min: num(b.rate_limit_per_min != null ? b.rate_limit_per_min : b.rate_limit, cur.rate_limit_per_min, 10, 100000),
    block_hours: num(b.block_hours, cur.block_hours, 1, 8760),
  };
  setSetting(IP_SETTINGS_KEY, JSON.stringify(nextSettings));
  audit(req, 'ip_risk_settings', 'site_settings', 0, nextSettings);
  recordRiskOp(req, 'config', 'ip_risk_settings', 'site_settings:' + IP_SETTINGS_KEY, nextSettings);
  ok(res, { settings: nextSettings });
});


/* (v1.14.0) IP 风控前端契约补齐：此前只有 /ip-risk/overview + /ip-rules + /ip-risk/settings，
   前端 ops4.js 调用的 GET /ip-risk、POST /ip-risk/block|unblock|batch-block|batch-unblock、
   GET /ip-risk/export 全部 404（接口不存在）。以下按前端形状真实实现，
   封禁落 ops_ip_rules（kind=black, action=block），ipGuard 即时生效（清缓存）。 */
function ipRuleOut(r) {
  if (!r) return r;
  return { ...r, ip: r.ip_or_cidr, cidr: r.ip_or_cidr, address: r.ip_or_cidr,
    type: r.action, note: r.reason, expire_at: r.expires_at };
}
function upsertBlockRule(req, ip, hours, reason, source) {
  const expiresAt = hours > 0 ? now() + Math.min(hours, 87600) * 3600000 : 0;
  const exist = db.prepare(`SELECT * FROM ops_ip_rules WHERE kind='black' AND action='block' AND ip_or_cidr=? AND status='active'`).get(ip);
  /* 封禁不延长（报告整改）：auto 来源且已有未过期 block 规则（expires_at=0 永久亦算未过期）
     时原样返回，绝不刷新 expires_at/reason；manual/batch 是站长显式操作，可更新。
     runAutoBlock 已有跳过逻辑，此处为第二道防线（防巡检竞态/直调）。 */
  if (source === 'auto' && exist && (!exist.expires_at || exist.expires_at > now())) {
    return ipRuleOut(exist);
  }
  let id;
  if (exist) {
    db.prepare('UPDATE ops_ip_rules SET expires_at=?, reason=? WHERE id=?').run(expiresAt, clampStr(reason, 300), exist.id);
    id = exist.id;
  } else {
    const info = db.prepare(`INSERT INTO ops_ip_rules(ip_or_cidr, kind, region, action, reason, expires_at, status, created_by, created_at)
      VALUES (?, 'black', '', 'block', ?, ?, 'active', ?, ?)`).run(ip, clampStr(reason, 300), expiresAt, req.admin ? req.admin.id : 0, now());
    id = Number(info.lastInsertRowid);
  }
  ipRuleCache.at = 0;
  audit(req, 'ip_risk_block', 'ops_ip_rule', id, { ip, hours, source: source || 'manual', reason: clampStr(reason, 200) });
  recordRiskOp(req, 'risk', 'ip_risk_block', 'ip:' + ip, { ip, hours, source: source || 'manual', reason: clampStr(reason, 200) });
  return ipRuleOut(db.prepare('SELECT * FROM ops_ip_rules WHERE id=?').get(id));
}
function removeBlockRules(req, ip) {
  const rows = db.prepare(`SELECT id FROM ops_ip_rules WHERE kind='black' AND action='block' AND ip_or_cidr=?`).all(ip);
  db.prepare(`DELETE FROM ops_ip_rules WHERE kind='black' AND action='block' AND ip_or_cidr=?`).run(ip);
  ipRuleCache.at = 0;
  audit(req, 'ip_risk_unblock', 'ops_ip_rule', rows.length ? rows[0].id : 0, { ip, removed: rows.length });
  recordRiskOp(req, 'risk', 'ip_risk_unblock', 'ip:' + ip, { ip, removed: rows.length });
  return rows.length;
}
/* 可疑 IP 聚合：登录历史（成功/失败）+ 拦截命中 + 冷却事件 + 安全告警 + 设备上报，
   近 7 天按 IP 汇总真实计数，风险分由失败数/账号数/告警数加权（封顶 100）。 */
function suspiciousIps() {
  const since = now() - 7 * DAY;
  const map = new Map();
  const get = ip => {
    ip = normalizeIp(ip);
    if (!ip) return null;
    if (!map.has(ip)) map.set(ip, { ip, requests: 0, login_fails: 0, login_ok: 0, blocked_hits: 0,
      cooldowns: 0, alerts: 0, accounts: new Set(), region: '', last_seen_at: 0, reasons: [] });
    return map.get(ip);
  };
  const touch = (e, at) => { if (at > e.last_seen_at) e.last_seen_at = at; };
  const safe = fn => { try { fn(); } catch {} };
  safe(() => { if (tableExists('login_history_v113')) {
    for (const r of db.prepare(`SELECT ip, account, result, ip_region, created_at FROM login_history_v113 WHERE created_at>=? AND ip<>'' ORDER BY id DESC LIMIT 20000`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.requests++; touch(e, r.created_at);
      if (r.account) e.accounts.add(r.account);
      if (r.ip_region && r.ip_region !== '未知') e.region = r.ip_region;
      if (r.result === 'ok' || r.result === 'success') e.login_ok++; else e.login_fails++;
    } } });
  safe(() => { if (tableExists('login_logs')) {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c, COUNT(DISTINCT user_id) ac, MAX(created_at) last_at FROM login_logs WHERE created_at>=? AND ip<>'' GROUP BY ip`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.requests += r.c; e.login_ok += r.c; touch(e, r.last_at);
      for (let i = 0; i < r.ac; i++) e.accounts.add('uid:' + r.ip + ':' + i);
    } } });
  safe(() => { if (tableExists('admin_login_events')) {
    for (const r of db.prepare(`SELECT ip, account, result, created_at FROM admin_login_events WHERE created_at>=? AND ip<>'' ORDER BY id DESC LIMIT 5000`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.requests++; touch(e, r.created_at);
      if (r.account) e.accounts.add('admin:' + r.account);
      if (r.result === 'success' || r.result === 'ok') e.login_ok++; else e.login_fails++;
    } } });
  safe(() => {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c, MAX(created_at) last_at FROM ops_ip_hits WHERE created_at>=? AND ip<>'' GROUP BY ip`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.blocked_hits += r.c; e.requests += r.c; touch(e, r.last_at);
    } });
  safe(() => { if (tableExists('cooldown_events')) {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c, MAX(created_at) last_at FROM cooldown_events WHERE created_at>=? AND ip<>'' GROUP BY ip`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.cooldowns += r.c; touch(e, r.last_at);
    } } });
  safe(() => { if (tableExists('sec_alerts')) {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c, MAX(created_at) last_at FROM sec_alerts WHERE created_at>=? AND ip<>'' GROUP BY ip`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.alerts += r.c; touch(e, r.last_at);
    } } });
  safe(() => { if (tableExists('device_reports')) {
    for (const r of db.prepare(`SELECT server_ip ip, COUNT(*) c, MAX(created_at) last_at, MAX(ip_region) region FROM device_reports WHERE created_at>=? AND server_ip<>'' GROUP BY server_ip`).all(since)) {
      const e = get(r.ip); if (!e) continue;
      e.requests += r.c; touch(e, r.last_at);
      if (r.region && r.region !== '未知' && !e.region) e.region = r.region;
    } } });
  const rules = activeIpRules();
  const out = [];
  for (const e of map.values()) {
    const blockedRule = rules.find(r => r.kind === 'black' && r.action === 'block' && ipMatchesRule(e.ip, r.ip_or_cidr));
    const allowRule = rules.find(r => r.kind === 'black' && r.action === 'allow' && ipMatchesRule(e.ip, r.ip_or_cidr));
    const reasons = [];
    if (e.login_fails) reasons.push('登录失败 ' + e.login_fails + ' 次');
    if (e.accounts.size > 3) reasons.push('涉及 ' + e.accounts.size + ' 个账号');
    if (e.blocked_hits) reasons.push('风控拦截命中 ' + e.blocked_hits + ' 次');
    if (e.cooldowns) reasons.push('触发冷却 ' + e.cooldowns + ' 次');
    if (e.alerts) reasons.push('安全告警 ' + e.alerts + ' 条');
    const risk = Math.min(100, e.login_fails * 4 + Math.max(0, e.accounts.size - 1) * 6
      + e.blocked_hits * 2 + e.cooldowns * 10 + e.alerts * 8);
    const suspicious = risk >= 20 || e.login_fails >= 5 || e.alerts > 0;
    if (!blockedRule && !allowRule && !suspicious) continue;
    out.push({ ip: e.ip, address: e.ip, requests: e.requests, request_count: e.requests,
      login_fails: e.login_fails, fail_count: e.login_fails, fails: e.login_fails, login_ok: e.login_ok,
      blocked_hits: e.blocked_hits, accounts: e.accounts.size, risk_score: risk, score: risk,
      reason: (blockedRule && blockedRule.reason) || reasons.join('；') || '白名单放行',
      region: e.region || '未知', location: e.region || '未知',
      last_seen_at: e.last_seen_at, last_at: e.last_seen_at,
      blocked: !!blockedRule, status: blockedRule ? 'blocked' : (allowRule ? 'allowed' : 'suspicious'),
      rule_id: blockedRule ? blockedRule.id : (allowRule ? allowRule.id : 0) });
  }
  // 已封禁但近 7 天无活动的 IP 也要出现在列表（可解封）
  for (const r of rules) {
    if (r.kind !== 'black' || r.action !== 'block') continue;
    if (!out.some(x => x.ip === normalizeIp(r.ip_or_cidr))) {
      out.push({ ip: r.ip_or_cidr, address: r.ip_or_cidr, requests: 0, request_count: 0,
        login_fails: 0, fail_count: 0, fails: 0, login_ok: 0, blocked_hits: 0, accounts: 0,
        risk_score: 100, score: 100, reason: r.reason || '手动封禁', region: '未知', location: '未知',
        last_seen_at: r.created_at, last_at: r.created_at, blocked: true, status: 'blocked', rule_id: r.id });
    }
  }
  return out.sort((a, b) => b.risk_score - a.risk_score || b.last_seen_at - a.last_seen_at);
}
/* 自动封禁巡检：登录失败达阈值（近 1 小时）的 IP 自动封 block_hours，白名单豁免。
   在 GET /ip-risk 时顺带执行（无定时器依赖），封禁真实落规则表并审计。 */
function runAutoBlock(req) {
  const cfg = ipSettings();
  if (!cfg.auto_block) return [];
  const since = now() - 3600000;
  const fails = new Map();
  const add = (ip, c) => { ip = normalizeIp(ip); if (ip) fails.set(ip, (fails.get(ip) || 0) + c); };
  try { if (tableExists('login_history_v113')) {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c FROM login_history_v113 WHERE created_at>=? AND ip<>'' AND result NOT IN ('ok','success') GROUP BY ip`).all(since)) add(r.ip, r.c);
  } } catch {}
  try { if (tableExists('admin_login_events')) {
    for (const r of db.prepare(`SELECT ip, COUNT(*) c FROM admin_login_events WHERE created_at>=? AND ip<>'' AND result NOT IN ('ok','success') GROUP BY ip`).all(since)) add(r.ip, r.c);
  } } catch {}
  const rules = activeIpRules();
  const done = [];
  for (const [ip, c] of fails) {
    if (c < cfg.max_login_fail) continue;
    if (rules.some(r => r.kind === 'black' && r.action === 'allow' && ipMatchesRule(ip, r.ip_or_cidr))) continue;
    if (rules.some(r => r.kind === 'black' && r.action === 'block' && ipMatchesRule(ip, r.ip_or_cidr))) continue;
    upsertBlockRule(req, ip, cfg.block_hours, '自动封禁：1 小时内登录失败 ' + c + ' 次（阈值 ' + cfg.max_login_fail + '）', 'auto');
    done.push(ip);
  }
  return done;
}
adminRouter.get('/ip-risk', readOf('security'), (req, res) => {
  const autoBlocked = runAutoBlock(req);
  const { page, size } = pageOf(req, 20);
  let items = suspiciousIps();
  const status = String(req.query.status || '');
  const kw = String(req.query.keyword || req.query.q || '').trim();
  if (status) items = items.filter(x => x.status === status);
  if (kw) items = items.filter(x => x.ip.includes(kw) || String(x.reason).includes(kw));
  const rules = db.prepare('SELECT * FROM ops_ip_rules ORDER BY id DESC LIMIT 200').all().map(ipRuleOut);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const autoToday = db.prepare(`SELECT COUNT(*) c FROM ops_ip_rules WHERE kind='black' AND action='block' AND reason LIKE '自动封禁%' AND created_at>=?`).get(dayStart.getTime()).c;
  const all = suspiciousIps();
  ok(res, {
    ips: items.slice((page - 1) * size, page * size), suspicious: items.slice((page - 1) * size, page * size),
    items: items.slice((page - 1) * size, page * size),
    total: items.length, page, size, rules, rule_count: rules.length,
    blocked: all.filter(x => x.blocked).length, blocked_count: all.filter(x => x.blocked).length,
    suspicious_count: all.filter(x => x.status === 'suspicious').length,
    auto_blocked_today: autoToday, today_blocked: autoToday, auto_blocked_now: autoBlocked,
    settings: ipSettings(),
    note: '可疑 IP 由近 7 天登录历史/拦截命中/冷却/安全告警/设备上报真实聚合；无 GeoIP 库地区标未知',
  });
});
adminRouter.post('/ip-risk/block', needWrite('security', 'system'), (req, res) => {
  const b = req.body || {};
  const ip = clampStr(b.ip || b.ip_or_cidr || '', 64).trim();
  if (!validIpOrCidr(ip)) return err(res, 400, 'IP / 网段（CIDR）格式不正确');
  const hours = b.hours == null ? 24 : Math.max(0, Number(b.hours) || 0);
  const rule = upsertBlockRule(req, ip, hours, clampStr(b.reason || '手动封禁', 300), 'manual');
  ok(res, { blocked: true, ip, hours, rule });
});
adminRouter.post('/ip-risk/unblock', needWrite('security', 'system'), (req, res) => {
  const ip = clampStr((req.body || {}).ip || '', 64).trim();
  if (!ip) return err(res, 400, '缺少 ip');
  const removed = removeBlockRules(req, ip);
  ok(res, { unblocked: true, ip, removed });
});
adminRouter.post('/ip-risk/batch-block', needWrite('security', 'system'), (req, res) => {
  const b = req.body || {};
  const ips = Array.isArray(b.ips) ? b.ips.slice(0, 200) : [];
  if (!ips.length) return err(res, 400, '缺少 ips 数组');
  const hours = b.hours == null ? 24 : Math.max(0, Number(b.hours) || 0);
  const done = [], failed = [];
  for (const raw of ips) {
    const ip = clampStr(raw, 64).trim();
    if (!validIpOrCidr(ip)) { failed.push(ip); continue; }
    upsertBlockRule(req, ip, hours, clampStr(b.reason || '批量封禁', 300), 'batch');
    done.push(ip);
  }
  ok(res, { blocked: done, failed, count: done.length, hours });
});
adminRouter.post('/ip-risk/batch-unblock', needWrite('security', 'system'), (req, res) => {
  const ips = Array.isArray((req.body || {}).ips) ? req.body.ips.slice(0, 200) : [];
  if (!ips.length) return err(res, 400, '缺少 ips 数组');
  let removed = 0;
  for (const raw of ips) removed += removeBlockRules(req, clampStr(raw, 64).trim());
  ok(res, { unblocked: ips, removed, count: ips.length });
});
adminRouter.get('/ip-risk/export', readOf('security'), (req, res) => {
  const items = suspiciousIps();
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = '﻿IP,状态,风险分,请求数,登录失败,涉及账号,原因,地区,最近活跃\n' + items.map(x =>
    [x.ip, x.status, x.risk_score, x.requests, x.login_fails, x.accounts, x.reason, x.region,
     x.last_seen_at ? new Date(x.last_seen_at).toLocaleString('zh-CN') : ''].map(cell).join(',')).join('\n');
  audit(req, 'ip_risk_export', 'ops_ip_rule', 0, { rows: items.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ip-risk.csv"');
  res.send(csv);
});
adminRouter.get('/ip-risk/settings', readOf('security'), (req, res) => ok(res, { settings: ipSettings() }));

/* ================= 8. 证书 & 密钥管理（绝不返回明文值） ================= */
function lengthGrade(len) {
  if (!len) return 'none';
  if (len < 16) return 'weak';
  if (len < 32) return 'medium';
  return 'strong';
}
/* 清单来源：.env.example（JWT_SECRET）+ 代码引用 process.env / site_settings 密文项。
   configured/length_grade 只看存在性与长度，不回显任何字符。 */
function keyCatalog() {
  const envLen = k => String(process.env[k] || '').length;
  const settingLen = k => String(getSetting(k, '') || '').length;
  const lastRotation = name => {
    const r = db.prepare('SELECT MAX(created_at) t FROM ops_key_rotations WHERE key_name=?').get(name);
    return r && r.t ? r.t : 0;
  };
  const item = (name, purpose, source, configured, len, note) => ({
    id: name, name, key_name: name, purpose, source, configured: !!configured,
    status: configured ? 'active' : 'not_configured', builtin: true,
    fingerprint: configured ? 'sha256:…' + lengthGrade(len) : '',
    created_at: lastRotation(name), last_used_at: 0, expires_at: 0,
    length_grade: configured ? lengthGrade(len) : 'none',
    last_rotated_at: lastRotation(name), note: note || '',
  });
  return [
    item('JWT_SECRET', '登录令牌签名（用户端+后台）与多处密钥派生根', 'env (.env)', envLen('JWT_SECRET') > 0, envLen('JWT_SECRET'),
      '轮换后全部登录态失效，需全员重新登录；FACE/AI/SMTP 派生密钥随之变化'),
    item('FACE_ENC_KEY', '人脸特征模板加密', 'env (.env)', envLen('FACE_ENC_KEY') > 0, envLen('FACE_ENC_KEY'),
      envLen('FACE_ENC_KEY') ? '' : '未单独配置，当前由 JWT_SECRET 派生，建议单独配置'),
    item('FACE_SVC_SECRET', '主服务→face-svc HMAC 签名', 'env (.env)', envLen('FACE_SVC_SECRET') > 0, envLen('FACE_SVC_SECRET'),
      envLen('FACE_SVC_SECRET') ? '' : '未单独配置，当前由 JWT_SECRET 派生'),
    item('AI_ENC_KEY', 'AI 大模型 API Key 落库加密', 'env (.env)', envLen('AI_ENC_KEY') > 0, envLen('AI_ENC_KEY'),
      envLen('AI_ENC_KEY') ? '' : '未单独配置，当前由 JWT_SECRET 派生'),
    item('ai_key_enc', 'AI 大模型 API Key（密文存 site_settings）', 'site_settings', settingLen('ai_key_enc') > 0, 32,
      'AES-256-GCM 密文存储，长度等级按加密存储计'),
    item('mail_smtp_pass_enc', '邮箱 SMTP 授权码（密文存 site_settings）', 'site_settings', settingLen('mail_smtp_pass_enc') > 0 || settingLen('mail_smtp_pass') > 0, 32,
      'AES-256-GCM 密文存储；在邮箱设置页更换'),
    item('vapid_private', 'Web Push VAPID 私钥（存 site_settings）', 'site_settings', settingLen('vapid_private') > 0, settingLen('vapid_private'),
      '轮换后既有浏览器推送订阅失效，需用户重新订阅'),
    item('APK_SIGNING_KEY', 'Android APK 签名密钥（更新不掉登录的关键）', '站长离线保管，不在服务器', false, 0,
      '不在服务器上，无法在此检测；须离线备份，丢失后新版无法覆盖安装'),
    item('PAYMENT_GATEWAY_KEY', '第三方支付网关密钥', '未接入', false, 0,
      '本站钱包为站内账本，未接入支付宝/微信支付等第三方网关，无此密钥'),
  ];
}
adminRouter.get('/keys', needSecSys, (req, res) => {
  ok(res, { items: keyCatalog(), note: '仅返回名称/用途/是否配置/长度等级/上次轮换记录时间，绝不返回密钥明文或任何字符片段' });
});
adminRouter.post('/keys/rotate', needSecSys, (req, res) => {
  const b = req.body || {};
  const keyName = clampStr(b.keyName || b.key_name || '', 64).trim();
  const catalog = keyCatalog();
  const target = catalog.find(k => k.name === keyName);
  if (!target) return err(res, 400, 'keyName 不在密钥清单内');
  const info = db.prepare('INSERT INTO ops_key_rotations(key_name, admin_id, note, created_at) VALUES (?,?,?,?)')
    .run(keyName, req.admin.id, clampStr(b.note, 500), now());
  const id = Number(info.lastInsertRowid);
  const stepsBySource = {
    'env (.env)': [
      '在服务器生成新密钥：node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"',
      `把新值写入服务器 .env 的 ${keyName}（本页不实际修改 .env，避免误操作锁死服务）`,
      '重启服务使新密钥生效（pm2 restart / systemctl restart）',
      keyName === 'JWT_SECRET' ? '通知全员重新登录；检查人脸/AI/SMTP 派生密钥是否需同步处理' : '验证对应功能（人脸/AI）仍可用',
      '确认无误后销毁旧密钥副本，并在本页备注完成时间',
    ],
    'site_settings': [
      '到对应设置页（邮箱设置/AI 大模型）填入新凭证保存，系统自动加密落库',
      '用该渠道的测试功能验证新凭证可用',
      '在服务商后台吊销旧凭证',
    ],
  };
  const steps = stepsBySource[target.source] || [
    '该密钥不在服务器上管理（离线保管/未接入），请按线下流程处理',
    '处理完成后在本页记录轮换备注',
  ];
  audit(req, 'key_rotation_record', 'ops_key_rotation', id, { key_name: keyName });
  recordRiskOp(req, 'config', 'key_rotation_record', 'key:' + keyName, { rotation_id: id, note: clampStr(b.note, 200) });
  ok(res, { id, key_name: keyName, recorded: true, steps, note: '仅记录轮换流程与提醒，不实际修改 .env/配置' });
});
/* fix1288 删除先注册的假轮换 handler，真轮换见下方同路径注册 */
adminRouter.get('/keys/rotations', needSecSys, (req, res) => {
  const { page, size } = pageOf(req, 20);
  const w = [], a = [];
  if (req.query.key_name || req.query.keyName) { w.push('key_name=?'); a.push(req.query.key_name || req.query.keyName); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const items = db.prepare(`SELECT r.*, COALESCE(u.username, u.account, '') AS admin_name
    FROM ops_key_rotations r LEFT JOIN users u ON u.id=r.admin_id${where}
    ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_key_rotations${where}`).get(...a).c;
  ok(res, { items, total, page, size });
});

/* ================= 9. 隐私脱敏预览 ================= */
/* users 表无独立 phone 列：phone 字段取 phone 列（若将来有），否则账号本身是手机号时取账号。 */
const PRIVACY_FIELDS = ['phone', 'email', 'location', 'birthday', 'account', 'region'];
function privacyValue(user, field) {
  if (!user) return '';
  if (field === 'phone') {
    if (user.phone) return String(user.phone);
    return /^1[3-9]\d{9}$/.test(String(user.account || '')) ? String(user.account) : '';
  }
  return String(user[field] || '');
}
function maskValue(field, v) {
  const s = String(v || '');
  if (!s) return '';
  if (field === 'phone' || /^1[3-9]\d{9}$/.test(s)) return s.slice(0, 3) + '****' + s.slice(-4);
  if (field === 'email' || s.includes('@')) {
    const at = s.indexOf('@');
    const name = s.slice(0, at);
    return (name.length <= 2 ? name[0] + '***' : name.slice(0, 2) + '***') + s.slice(at);
  }
  if (field === 'birthday') return s.slice(0, 4) + '-**-**';
  if (field === 'location' || field === 'region') return s.length > 4 ? s.slice(0, 4) + '***' : s[0] + '***';
  return s.length > 2 ? s[0] + '***' + s.slice(-1) : s[0] + '***';
}
adminRouter.get('/privacy/users', needPerm('users', 'security', 'system'), (req, res) => {
  const q = clampStr(req.query.q || '', 64).trim();
  const { page, size } = pageOf(req, 20);
  const cols = columnsOf('users');
  const sel = ['id', 'account', 'username', 'role', 'status', 'created_at', 'last_active_at',
    ...['email', 'location', 'birthday', 'region', 'phone'].filter(c => cols.includes(c))].join(', ');
  const w = [], a = [];
  if (q) { w.push('(account LIKE ? OR username LIKE ? OR id=?)'); a.push('%' + q + '%', '%' + q + '%', Number(q) || -1); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const rows = db.prepare(`SELECT ${sel} FROM users${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM users${where}`).get(...a).c;
  const items = rows.map(u => ({
    id: u.id, username: u.username, role: u.role, status: u.status,
    created_at: u.created_at, last_active_at: u.last_active_at,
    account: maskValue('account', u.account),
    phone: maskValue('phone', privacyValue(u, 'phone')),
    email: maskValue('email', privacyValue(u, 'email')),
    location: maskValue('location', privacyValue(u, 'location')),
    birthday: maskValue('birthday', privacyValue(u, 'birthday')),
    region: maskValue('region', privacyValue(u, 'region')),
    has: Object.fromEntries(PRIVACY_FIELDS.map(f => [f, !!privacyValue(u, f)])),
  }));
  ok(res, { items, total, page, size, fields: PRIVACY_FIELDS, note: '默认全部脱敏；明文须走申请→审批→reveal，每次查看都审计' });
});
adminRouter.post('/privacy/request', needPerm('users', 'security', 'system'), (req, res) => {
  const b = req.body || {};
  const userId = Number(b.userId || b.target_user_id || b.user_id || 0);
  const field = clampStr(b.field || '', 32).trim();
  const reason = clampStr(b.reason || '', 500).trim();
  if (!userId) return err(res, 400, 'userId 必填');
  if (!PRIVACY_FIELDS.includes(field)) return err(res, 400, 'field 须为 ' + PRIVACY_FIELDS.join('/'));
  if (reason.length < 4) return err(res, 400, 'reason 必填（至少 4 字，说明查看事由）');
  const user = db.prepare('SELECT id FROM users WHERE id=?').get(userId);
  if (!user) return err(res, 404, '目标用户不存在');
  const dup = db.prepare(`SELECT id FROM ops_privacy_requests WHERE admin_id=? AND target_user_id=? AND field=? AND status='pending'`)
    .get(req.admin.id, userId, field);
  if (dup) return err(res, 409, '已有同字段待审批申请（#' + dup.id + '），请勿重复提交');
  const info = db.prepare(`INSERT INTO ops_privacy_requests(admin_id, target_user_id, field, reason, status, created_at)
    VALUES (?,?,?,?, 'pending', ?)`).run(req.admin.id, userId, field, reason, now());
  const id = Number(info.lastInsertRowid);
  audit(req, 'privacy_request_create', 'ops_privacy_request', id, { target_user_id: userId, field });
  ok(res, { id, status: 'pending' });
});
adminRouter.get('/privacy/requests', needPerm('users', 'security', 'system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const w = [], a = [];
  if (req.query.status) { w.push('r.status=?'); a.push(req.query.status); }
  if (req.query.mine === '1') { w.push('r.admin_id=?'); a.push(req.admin.id); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const items = db.prepare(`SELECT r.*,
      COALESCE(a.username, a.account, '') AS admin_name,
      COALESCE(t.username, t.account, '') AS target_name,
      COALESCE(ap.username, ap.account, '') AS approver_name
    FROM ops_privacy_requests r
    LEFT JOIN users a ON a.id=r.admin_id
    LEFT JOIN users t ON t.id=r.target_user_id
    LEFT JOIN users ap ON ap.id=r.approver_id${where}
    ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_privacy_requests r${where}`).get(...a).c;
  ok(res, { items, total, page, size });
});
adminRouter.post('/privacy/requests/:id/decide', needPerm('security'), (req, res) => {
  const r = db.prepare('SELECT * FROM ops_privacy_requests WHERE id=?').get(req.params.id);
  if (!r) return err(res, 404, '隐私申请不存在');
  if (r.status !== 'pending') return err(res, 409, '该申请已处理（' + r.status + '）');
  if (r.admin_id === req.admin.id) return err(res, 403, '不能审批自己的申请，须由另一位 owner/security 管理员审批');
  const approve = !!(req.body && (req.body.approve === true || req.body.approve === 1 || req.body.approve === '1'));
  const hours = Math.min(72, Math.max(1, Number((req.body || {}).hours || 24) || 24));
  const expiresAt = approve ? now() + hours * 3600000 : 0;
  db.prepare(`UPDATE ops_privacy_requests SET status=?, approver_id=?, decided_at=?, expires_at=? WHERE id=?`)
    .run(approve ? 'approved' : 'rejected', req.admin.id, now(), expiresAt, r.id);
  audit(req, 'privacy_request_decide', 'ops_privacy_request', r.id, { approve, target_user_id: r.target_user_id, field: r.field });
  recordRiskOp(req, 'risk', 'privacy_request_decide', 'privacy_request:' + r.id,
    { approve, target_user_id: r.target_user_id, field: r.field, applicant_id: r.admin_id });
  ok(res, { id: r.id, status: approve ? 'approved' : 'rejected', expires_at: expiresAt });
});
adminRouter.get('/privacy/reveal', needPerm('users', 'security', 'system'), (req, res) => {
  const requestId = Number(req.query.requestId || req.query.request_id || req.query.id || 0);
  if (!requestId) return err(res, 400, 'requestId 必填');
  const r = db.prepare('SELECT * FROM ops_privacy_requests WHERE id=?').get(requestId);
  if (!r) return err(res, 404, '隐私申请不存在');
  if (r.admin_id !== req.admin.id && !isOwner(req.admin)) return err(res, 403, '只有申请人本人（或站长）可查看该申请的明文');
  if (r.status !== 'approved') return err(res, 403, '申请未批准（当前 ' + r.status + '），不能查看明文');
  if (r.expires_at && r.expires_at < now()) return err(res, 403, '批准已过期，请重新申请');
  const cols = columnsOf('users');
  const sel = ['id', 'account', ...['email', 'location', 'birthday', 'region', 'phone'].filter(c => cols.includes(c))].join(', ');
  const user = db.prepare(`SELECT ${sel} FROM users WHERE id=?`).get(r.target_user_id);
  if (!user) return err(res, 404, '目标用户不存在');
  audit(req, 'privacy_reveal', 'user', r.target_user_id, { request_id: r.id, field: r.field });
  recordRiskOp(req, 'risk', 'privacy_reveal', 'user:' + r.target_user_id, { request_id: r.id, field: r.field });
  ok(res, { request_id: r.id, user_id: r.target_user_id, field: r.field, value: privacyValue(user, r.field), expires_at: r.expires_at });
});

/* ================= 10. 日志归档管理 ================= */
/* 可归档日志表白名单：表名 → 时间列（只认这张表，防任意表删除/导出） */
const LOG_TABLES = {
  admin_logs: { timeCol: 'created_at', label: '管理员操作日志（哈希链）', defaultDays: 365 },
  system_exceptions: { timeCol: 'last_at', label: '系统异常中心（仅已处理）', defaultDays: 180, extraWhere: "status!='open'" },
  api_stats: { timeCol: 'bucket', label: '接口监控分钟聚合', defaultDays: 90 },
  client_error_logs: { timeCol: 'created_at', label: '客户端错误日志', defaultDays: 90 },
  login_logs: { timeCol: 'created_at', label: '用户登录日志', defaultDays: 180 },
  admin_login_events: { timeCol: 'created_at', label: '管理员登录事件', defaultDays: 365 },
  email_operation_log: { timeCol: 'created_at', label: '邮箱操作日志', defaultDays: 180 },
  sensitive_hits: { timeCol: 'created_at', label: '敏感词命中', defaultDays: 180 },
  mod_hits: { timeCol: 'created_at', label: '审核规则命中', defaultDays: 180 },
  perm_audit_logs: { timeCol: 'created_at', label: '权限审计日志', defaultDays: 365 },
  sec_audit: { timeCol: 'created_at', label: '安全审计', defaultDays: 365 },
  face_operation_log: { timeCol: 'created_at', label: '人脸操作日志', defaultDays: 365 },
  ai_logs: { timeCol: 'created_at', label: 'AI 调用日志', defaultDays: 90 },
  honeypot_hits: { timeCol: 'created_at', label: '蜜罐命中', defaultDays: 180 },
  paste_logs: { timeCol: 'created_at', label: '粘贴查库日志', defaultDays: 180 },
  ops_ip_hits: { timeCol: 'created_at', label: 'IP 风控拦截记录', defaultDays: 180 },
  ops_risk_ops: { timeCol: 'created_at', label: '风险操作日志', defaultDays: 365 },
};
const LOG_RETENTION_KEY = 'ops4_log_retention_days';
function logRetention() {
  const saved = getSettingJson(LOG_RETENTION_KEY, {});
  const out = {};
  for (const [t, meta] of Object.entries(LOG_TABLES)) {
    const d = Number(saved[t]);
    out[t] = Number.isFinite(d) && d > 0 ? Math.min(3650, Math.floor(d)) : meta.defaultDays;
  }
  return out;
}
function tableSizeBytes(table) {
  try {
    const r = db.prepare('SELECT SUM(pgsize) s FROM dbstat WHERE name=?').get(table);
    if (r && r.s != null) return { bytes: r.s, estimated: false };
  } catch {}
  return null; // 调用方按行数估算
}
function logArchiveOverview() {
  const retention = logRetention();
  const items = [];
  for (const [table, meta] of Object.entries(LOG_TABLES)) {
    if (!tableExists(table) || !columnsOf(table).includes(meta.timeCol)) continue;
    const agg = db.prepare(`SELECT COUNT(*) c, MIN(${meta.timeCol}) earliest, MAX(${meta.timeCol}) latest FROM ${table}`).get();
    const size = tableSizeBytes(table);
    const cutoff = now() - retention[table] * DAY;
    const extra = meta.extraWhere ? ' AND ' + meta.extraWhere : '';
    const expired = db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${meta.timeCol}<?${extra}`).get(cutoff).c;
    items.push({
      table, label: meta.label, rows: agg.c, earliest_at: agg.earliest || 0, latest_at: agg.latest || 0,
      size_bytes: size ? size.bytes : agg.c * 200, size_estimated: !size,
      retention_days: retention[table], expired_rows: expired,
    });
  }
  return items;
}
function runLogArchive(adminId) {
  const retention = logRetention();
  const detail = {};
  let total = 0;
  for (const [table, meta] of Object.entries(LOG_TABLES)) {
    if (!tableExists(table) || !columnsOf(table).includes(meta.timeCol)) continue;
    const cutoff = now() - retention[table] * DAY;
    const extra = meta.extraWhere ? ' AND ' + meta.extraWhere : '';
    try {
      const info = db.prepare(`DELETE FROM ${table} WHERE ${meta.timeCol}<?${extra}`).run(cutoff);
      detail[table] = { deleted: Number(info.changes), retention_days: retention[table] };
      total += Number(info.changes);
    } catch (e) { detail[table] = { deleted: 0, error: e.message }; }
  }
  const info = db.prepare('INSERT INTO ops_log_archive_runs(admin_id, detail, total_deleted, created_at) VALUES (?,?,?,?)')
    .run(adminId || 0, JSON.stringify(detail), total, now());
  return { run_id: Number(info.lastInsertRowid), total_deleted: total, detail };
}
adminRouter.get('/log-archive/overview', readOf('system'), (req, res) => {
  const items = logArchiveOverview();
  const runs = db.prepare('SELECT * FROM ops_log_archive_runs ORDER BY id DESC LIMIT 10').all()
    .map(r => ({ ...r, detail: parseJson(r.detail, {}) }));
  ok(res, {
    items, total_rows: items.reduce((a, x) => a + x.rows, 0),
    total_size_bytes: items.reduce((a, x) => a + x.size_bytes, 0),
    retention_days: logRetention(), recent_runs: runs,
    note: '占用为 dbstat 实测（不可用时按 200B/行估算并标 size_estimated）；system_exceptions 只清已处理，open 异常永不删',
  });
});
adminRouter.post('/log-archive/settings', needWrite('system', 'security'), (req, res) => {
  let input = (req.body && (req.body.retentionDays || req.body.retention_days)) || {};
  /* (v1.17.4) 后台表单传单个天数 = 统一覆盖全部日志表（此前 Object.entries(数字)=[] 静默无效） */
  if (typeof input === 'number' || (typeof input === 'string' && input.trim() !== '')) {
    const daysAll = Number(input);
    input = {}; for (const t of Object.keys(LOG_TABLES)) input[t] = daysAll;
  }
  const cur = getSettingJson(LOG_RETENTION_KEY, {});
  for (const [t, d] of Object.entries(input)) {
    if (!LOG_TABLES[t]) return err(res, 400, '未知日志表：' + t);
    const days = Number(d);
    if (!Number.isFinite(days) || days < 1 || days > 3650) return err(res, 400, t + ' 保留天数须为 1~3650');
    cur[t] = Math.floor(days);
  }
  setSetting(LOG_RETENTION_KEY, JSON.stringify(cur));
  audit(req, 'log_archive_settings', 'site_settings', 0, cur);
  ok(res, { retention_days: logRetention() });
});
adminRouter.post('/log-archive/run', needWrite('system', 'security'), (req, res) => {
  const result = runLogArchive(req.admin.id);
  audit(req, 'log_archive_run', 'ops_log_archive_run', result.run_id, { total_deleted: result.total_deleted });
  recordRiskOp(req, 'config', 'log_archive_run', 'log_archive:' + result.run_id, { total_deleted: result.total_deleted });
  ok(res, result);
});
adminRouter.get('/log-archive/export', needSecSys, (req, res) => {
  const table = clampStr(req.query.table || '', 64).trim();
  const format = clampStr(req.query.format || 'csv', 16).toLowerCase();
  if (!LOG_TABLES[table]) return err(res, 400, 'table 须为可归档日志表之一：' + Object.keys(LOG_TABLES).join(','));
  if (format !== 'csv') return err(res, 400, '目前仅支持 format=csv');
  if (!tableExists(table)) return err(res, 404, '表不存在（对应模块未启用）：' + table);
  const limit = Math.min(5000, Math.max(1, Number(req.query.limit || 5000) || 5000));
  const cols = columnsOf(table);
  const rows = db.prepare(`SELECT * FROM ${table} ORDER BY ${LOG_TABLES[table].timeCol} DESC LIMIT ?`).all(limit);
  const esc = v => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = '﻿' + [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\r\n');
  audit(req, 'log_archive_export', 'log_table', 0, { table, rows: rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${table}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

/* ================= 11. 通知渠道统一管理 ================= */
const CHANNELS = ['email', 'push', 'notice', 'sms'];
const channelEnabled = name => getSetting('ops4_channel_' + name + '_enabled', '1') !== '0';
function channelAlert(channel, message) {
  try {
    db.prepare('INSERT INTO ops_channel_alerts(channel, level, message, created_at) VALUES (?, \'error\', ?, ?)')
      .run(channel, clampStr(message, 500), now());
  } catch {}
  try { require('../utils/exceptions').recordException('channel_' + channel, new Error(message), 'ops4-channels'); } catch {}
}
function countWhere(sql, ...args) {
  try { return db.prepare(sql).get(...args).c || 0; } catch { return 0; }
}
function channelsOverview() {
  const since = now() - DAY;
  let mailConfigured = false;
  try { mailConfigured = require('../utils/mailer').configured(); } catch {}
  const vapidSet = !!getSetting('vapid_private', '');
  const pushSubs = tableExists('push_subs') ? countWhere('SELECT COUNT(*) c FROM push_subs') : 0;
  const pushRecords24h = tableExists('push_records')
    ? countWhere("SELECT COUNT(*) c FROM push_records WHERE created_at>=? AND channel!='notice'", since) : 0;
  const noticeRecords24h = tableExists('push_records')
    ? countWhere("SELECT COUNT(*) c FROM push_records WHERE created_at>=? AND channel='notice'", since) : 0;
  const noticeAlerts24h = tableExists('wallet_alerts')
    ? countWhere('SELECT COUNT(*) c FROM wallet_alerts WHERE created_at>=?', since) : 0;
  const mailSent = tableExists('mail_queue')
    ? countWhere("SELECT COUNT(*) c FROM mail_queue WHERE status='sent' AND created_at>=?", since) : 0;
  const mailFailed = tableExists('mail_queue')
    ? countWhere("SELECT COUNT(*) c FROM mail_queue WHERE status='failed' AND created_at>=?", since) : 0;
  const mailPending = tableExists('mail_queue')
    ? countWhere("SELECT COUNT(*) c FROM mail_queue WHERE status='pending' AND created_at>=?", since) : 0;
  const alerts = db.prepare('SELECT * FROM ops_channel_alerts ORDER BY id DESC LIMIT 20').all();
  const items = [
    {
      name: 'email', label: '邮件（SMTP）', enabled: channelEnabled('email'), configured: mailConfigured,
      success_24h: mailSent, fail_24h: mailFailed, pending_24h: mailPending,
      detail: mailConfigured ? 'SMTP 已配置，统计来自 mail_queue' : 'SMTP 未配置，邮件只进 mail_queue 待发队列',
      enforced: true, note: '开关真生效：关闭后邮件只入队不发送，验证码邮件也会停，请谨慎关闭', /* fix1298 */
    },
    {
      name: 'push', label: '浏览器离线推送', enabled: channelEnabled('push'), configured: vapidSet,
      success_24h: pushRecords24h, fail_24h: 0, subscribers: pushSubs,
      detail: vapidSet ? `浏览器离线推送密钥已生成，已有 ${pushSubs} 台设备订阅；这里只统计真正发出的离线推送` : '浏览器离线推送密钥尚未生成，第一次发送时会自动生成，不用手动配置',
      enforced: true, note: '开关真生效：关闭后浏览器离线推送不再发送', /* fix1298 */
    },
    {
      name: 'notice', label: '站内通知', enabled: channelEnabled('notice'), configured: true,
      success_24h: noticeRecords24h + noticeAlerts24h, fail_24h: 0,
      detail: '统计来自 push_records(channel=notice) + wallet_alerts；站内落库即成功，无失败通道',
      enforced: false, note: '站内通知为落库消息，此开关暂未门控（关了站内通知照常到达）', /* fix1298 如实标注 */
    },
    {
      name: 'sms', label: '短信', enabled: channelEnabled('sms'), configured: false,
      success_24h: 0, fail_24h: 0,
      detail: '未接入短信服务商，无发送记录（如实为 0）',
      enforced: false, note: '接入服务商后在此统一管理',
    },
  ];
  try {
    for (const c of db.prepare('SELECT * FROM ops_custom_channels ORDER BY id').all()) {
      items.push({ id: 'custom-' + c.id, name: c.name, label: c.name, type: c.type,
        enabled: !!c.enabled, configured: true, custom: true,
        config: parseJson(c.config, {}), success_24h: 0, fail_24h: 0,
        detail: '自定义渠道配置（已落库；发送路径未接入，启用仅保存配置）',
        enforced: false, note: '自定义渠道尚未接入实际发送' });
    }
  } catch {}
  for (const it of items) { /* fix1298 前端读 success_rate/sent_today,服务端补别名不再恒'-' */
    it.sent_today = it.success_24h || 0;
    const tot = (it.success_24h || 0) + (it.fail_24h || 0);
    it.success_rate = tot > 0 ? +((it.success_24h / tot) * 100).toFixed(1) : null;
  }
  return { items, alerts };
}
adminRouter.get('/channels', readOf('system'), (req, res) => ok(res, channelsOverview()));
adminRouter.post('/channels/batch', needWrite('system', 'announce'), (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(String).slice(0, 50) : [];
  const enabled = (req.body || {}).action === 'enable';
  let done = 0;
  for (const id of ids) {
    if (CHANNELS.includes(id)) { setSetting('ops4_channel_' + id + '_enabled', enabled ? '1' : '0'); done++; }
    else if (id.startsWith('custom-')) { try { db.prepare('UPDATE ops_custom_channels SET enabled=? WHERE id=?').run(enabled ? 1 : 0, Number(id.slice(7))); done++; } catch {} }
  }
  audit(req, 'channel_batch', 'channel', 0, { ids, enabled, done });
  ok(res, { done, ...channelsOverview() });
});
adminRouter.post('/channels/:name', needWrite('system', 'announce'), (req, res) => {
  const name = String(req.params.name || '');
  if (!CHANNELS.includes(name)) return err(res, 400, '渠道须为 ' + CHANNELS.join('/'));
  const enabled = !!((req.body || {}).enabled);
  setSetting('ops4_channel_' + name + '_enabled', enabled ? '1' : '0');
  audit(req, 'channel_toggle', 'channel', 0, { channel: name, enabled });
  recordRiskOp(req, 'config', 'channel_toggle', 'channel:' + name, { enabled });
  ok(res, { name, enabled, ...channelsOverview() });
});
adminRouter.post('/channels/:name/test', needWrite('system', 'announce'), async (req, res) => {
  const name = String(req.params.name || '');
  if (!CHANNELS.includes(name)) return err(res, 400, '渠道须为 ' + CHANNELS.join('/'));
  const b = req.body || {};
  let result;
  try {
    if (name === 'email') {
      const mailer = require('../utils/mailer');
      const me = db.prepare('SELECT email FROM users WHERE id=?').get(req.admin.id);
      const to = clampStr(b.to || (me && me.email) || '', 120).trim();
      if (!mailer.configured()) throw new Error('SMTP 未配置，无法测试发送（邮件只会进待发队列）');
      if (!to || !to.includes('@')) throw new Error('请提供测试收件邮箱 to，或先给管理员账号绑定邮箱');
      const r = await mailer.queueMail(to, '小聊通知渠道测试', '这是一封来自后台「通知渠道统一管理」的测试邮件，收到即表示邮件渠道连通。', 'ops4_test');
      if (!r.sent) throw new Error('测试邮件发送失败：' + (r.error || '已进入待发队列'));
      result = { ok: true, detail: '测试邮件已发送至 ' + to.replace(/^(.{2})[^@]*/, '$1***') };
    } else if (name === 'push') {
      const subs = tableExists('push_subs') ? countWhere('SELECT COUNT(*) c FROM push_subs WHERE user_id=?', req.admin.id) : 0;
      if (!subs) throw new Error('当前管理员账号无 Web Push 订阅，请先在浏览器/App 内开启推送订阅再测');
      const sent = await require('../utils/push').sendToUser(req.admin.id, { title: '小聊渠道测试', body: 'Web Push 渠道连通测试' });
      if (!sent) throw new Error('推送发送 0 条（订阅可能已失效）');
      result = { ok: true, detail: `已向当前管理员的 ${sent} 个订阅推送测试通知` };
    } else if (name === 'notice') {
      db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)')
        .run(req.admin.id, '🔔 通知渠道测试：站内通知渠道正常', now());
      try {
        db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,'text',?,?)")
          .run(req.admin.id, '[渠道测试] 站内通知渠道正常', now());
      } catch {}
      result = { ok: true, detail: '已给当前管理员发一条站内通知' };
    } else {
      throw new Error('短信渠道未接入服务商，无法测试');
    }
  } catch (e) {
    channelAlert(name, '渠道测试失败：' + e.message);
    audit(req, 'channel_test', 'channel', 0, { channel: name, ok: false, error: e.message });
    return ok(res, { name, ok: false, detail: e.message, alert_recorded: true });
  }
  audit(req, 'channel_test', 'channel', 0, { channel: name, ok: true });
  ok(res, { name, ...result });
});

/* ================= 12. 配置变更对比（键级，与配置中心版本体系并存） ================= */
const SECRET_KEY_RE = /(pass|secret|token|private|_key$|_key_|api_key|vapid)/i;
function maskedSettingValue(key, value) {
  if (value == null) return null;
  if (SECRET_KEY_RE.test(key)) return `***masked(len=${String(value).length})`;
  return clampStr(value, 2000);
}
function currentSettingsMasked() {
  const out = {};
  db.prepare('SELECT key, value FROM site_settings ORDER BY key').all()
    .forEach(r => { out[r.key] = maskedSettingValue(r.key, r.value); });
  return out;
}
adminRouter.get('/config-changes', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const w = [], a = [];
  if (req.query.key) { w.push('c.key=?'); a.push(req.query.key); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const items = db.prepare(`SELECT c.*, COALESCE(u.username, u.account, '') AS admin_name
    FROM ops_config_changes c LEFT JOIN users u ON u.id=c.admin_id${where}
    ORDER BY c.id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_config_changes c${where}`).get(...a).c;
  const lastSnapshot = db.prepare('SELECT id, key_count, created_at FROM ops_config_snapshots ORDER BY id DESC LIMIT 1').get();
  ok(res, {
    items, total, page, size, last_snapshot: lastSnapshot || null,
    note: '键级对比：点「快照」把当前 site_settings 与上次快照 diff 生成变更记录；密钥类键只存掩码、不可回滚。与现有配置中心版本体系并存',
  });
});
adminRouter.post('/config-changes/snapshot', needWrite('system', 'security'), (req, res) => {
  const current = currentSettingsMasked();
  const prev = db.prepare('SELECT * FROM ops_config_snapshots ORDER BY id DESC LIMIT 1').get();
  const info = db.prepare('INSERT INTO ops_config_snapshots(admin_id, data, key_count, created_at) VALUES (?,?,?,?)')
    .run(req.admin.id, JSON.stringify(current), Object.keys(current).length, now());
  const snapshotId = Number(info.lastInsertRowid);
  const changes = [];
  if (prev) {
    const before = parseJson(prev.data, {});
    const keys = new Set([...Object.keys(before), ...Object.keys(current)]);
    const ins = db.prepare(`INSERT INTO ops_config_changes(key, old_value, new_value, admin_id, created_at, note)
      VALUES (?,?,?,?,?,?)`);
    for (const k of keys) {
      const oldV = Object.prototype.hasOwnProperty.call(before, k) ? before[k] : null;
      const newV = Object.prototype.hasOwnProperty.call(current, k) ? current[k] : null;
      if (oldV !== newV) {
        const ci = ins.run(k, oldV, newV, req.admin.id, now(), 'snapshot#' + snapshotId + ' diff snapshot#' + prev.id);
        changes.push({ id: Number(ci.lastInsertRowid), key: k, old_value: oldV, new_value: newV });
      }
    }
  }
  audit(req, 'config_snapshot', 'ops_config_snapshot', snapshotId, { key_count: Object.keys(current).length, changes: changes.length, baseline: !prev });
  ok(res, {
    snapshot_id: snapshotId, key_count: Object.keys(current).length,
    baseline: !prev, changes, change_count: changes.length,
    note: prev ? undefined : '首次快照为基线，不生成变更记录；之后每次快照与上次 diff',
  });
});
adminRouter.post('/config-changes/rollback', needWrite('system', 'security'), (req, res) => {
  const changeId = Number((req.body || {}).changeId || (req.body || {}).change_id || (req.body || {}).id || 0);
  if (!changeId) return err(res, 400, 'changeId 必填');
  const change = db.prepare('SELECT * FROM ops_config_changes WHERE id=?').get(changeId);
  if (!change) return err(res, 404, '配置变更记录不存在');
  if (SECRET_KEY_RE.test(change.key)) return err(res, 403, '密钥类配置只存掩码，不能通过本页回滚，请到对应设置页修改');
  const curRow = db.prepare('SELECT value FROM site_settings WHERE key=?').get(change.key);
  const curValue = curRow ? curRow.value : null;
  if (change.old_value == null) db.prepare('DELETE FROM site_settings WHERE key=?').run(change.key);
  else setSetting(change.key, change.old_value);
  const info = db.prepare(`INSERT INTO ops_config_changes(key, old_value, new_value, admin_id, created_at, note)
    VALUES (?,?,?,?,?,?)`).run(change.key, maskedSettingValue(change.key, curValue),
    change.old_value, req.admin.id, now(), 'rollback of change#' + change.id);
  audit(req, 'config_rollback', 'site_settings', 0, { key: change.key, change_id: change.id });
  recordRiskOp(req, 'config', 'config_rollback', 'site_settings:' + change.key, { change_id: change.id });
  ok(res, { key: change.key, restored_value: change.old_value, new_change_id: Number(info.lastInsertRowid) });
});

/* ================= 13. 服务健康探针 ================= */
async function healthCheck(opts = {}) {
  const record = opts.record !== false;
  /* fix1300 timeout 逐探针生效：每探针单独与 timeout_ms 竞速（utils/health-probe1300），
     慢探针只标自己 timed_out，不拖死整轮、不吃其它探针预算。 */
  const timeoutMs = Math.max(1, Math.floor(Number(opts.timeout_ms) || healthSettings().timeout_ms));
  const probes = [
    { name: 'server', label: '服务进程', errorDetail: '服务进程检测失败，请查看服务器日志', fn: () => {
      /* server 进程（v1.14.0 判定修正）：按 heapUsed/heap_size_limit 判定，
         >85% 告警、>95% 异常；RSS 超后台阈值 health_rss_warn_mb（默认 1536MB）告警。 */
      const mem = process.memoryUsage();
      let heapLimit = 0;
      try { heapLimit = require('v8').getHeapStatistics().heap_size_limit || 0; } catch {}
      const heapPct = heapLimit ? mem.heapUsed / heapLimit : 0;
      const rssWarnMb = Number(getSetting('health_rss_warn_mb', '1536')) || 1536;
      const rssMb = mem.rss / 1048576;
      let status = 'ok', why = '';
      if (heapPct > 0.95) { status = 'down'; why = `程序内存已用上限 ${(heapPct * 100).toFixed(1)}%，接近内存耗尽`; }
      else if (heapPct > 0.85) { status = 'warn'; why = `程序内存已用上限 ${(heapPct * 100).toFixed(1)}%（告警线 85%）`; }
      else if (rssMb > rssWarnMb) { status = 'warn'; why = `进程实际占用内存 ${rssMb.toFixed(0)}MB，超过告警线 ${rssWarnMb}MB`; }
      return { status,
        detail: `已连续运行 ${Math.floor(process.uptime())} 秒，进程实际占用内存 ${rssMb.toFixed(1)}MB，程序内存 ${(mem.heapUsed / 1048576).toFixed(1)}/${heapLimit ? (heapLimit / 1048576).toFixed(0) : '?'}MB（占上限 ${(heapPct * 100).toFixed(1)}%）` + (why ? '；' + why : '，内存正常'),
        uptime_sec: Math.floor(process.uptime()), rss_mb: +rssMb.toFixed(1),
        heap_used_mb: +(mem.heapUsed / 1048576).toFixed(1),
        heap_limit_mb: heapLimit ? +(heapLimit / 1048576).toFixed(0) : null,
        heap_pct: +(heapPct * 100).toFixed(1) };
    } },
    { name: 'database', label: '数据库', errorDetail: '数据库写入检测失败，请检查磁盘和数据库文件权限', fn: () => {
      /* database 可写探针（临时表，不污染业务表） */
      const t0 = Date.now();
      db.exec('CREATE TEMP TABLE IF NOT EXISTS ops4_health_probe (v INTEGER)');
      db.prepare('INSERT INTO ops4_health_probe(v) VALUES (?)').run(now());
      db.prepare('DELETE FROM ops4_health_probe').run();
      const tables = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table'").get().c;
      return { status: 'ok', detail: `本站数据库可正常读写（用时 ${Date.now() - t0} 毫秒），共 ${tables} 张数据表`, tables };
    } },
    { name: 'storage', label: '上传文件存储', errorDetail: '上传文件目录不可写，请检查目录权限和磁盘空间', fn: () => {
      const uploadsDir = path.join(root, 'uploads');
      fs.mkdirSync(uploadsDir, { recursive: true });
      const probeFile = path.join(uploadsDir, '.ops4-health-probe');
      fs.writeFileSync(probeFile, 'ok');
      fs.unlinkSync(probeFile);
      let freeGB = null, totalGB = null;
      try {
        const st = fs.statfsSync(root);
        freeGB = (st.bavail * st.bsize) / 1073741824;
        totalGB = (st.blocks * st.bsize) / 1073741824;
      } catch {}
      const threshold = Number(getSetting('disk_alert_gb', '2')) || 2;
      const low = freeGB != null && freeGB < threshold;
      return { status: low ? 'warn' : 'ok',
        detail: '上传文件目录可正常写入' + (freeGB != null ? `，磁盘剩余 ${freeGB.toFixed(2)}GB / ${totalGB.toFixed(1)}GB（告警阈值 ${threshold}GB）` : '，磁盘空间读取失败'),
        free_gb: freeGB != null ? +freeGB.toFixed(2) : null, total_gb: totalGB != null ? +totalGB.toFixed(1) : null };
    } },
    { name: 'push', label: '推送服务', errorDetail: '推送状态检测失败；站内通知和聊天消息不受影响', fn: () => {
      const ch = channelsOverview().items.find(c => c.name === 'push');
      /* 推送是可选渠道：关闭/未配置 VAPID 不是故障，标 na 不拉低整体状态。 */
      const status = ch.enabled && ch.configured ? 'ok' : 'na';
      return { status,
        detail: `浏览器离线推送${ch.enabled ? '已开启' : '未开启'}；${ch.detail}；最近24小时发出 ${ch.success_24h} 条` + (status === 'na' ? '。这是可选功能，没开启不算故障；站内通知和聊天消息不受影响。' : ''),
        enabled: ch.enabled, configured: ch.configured, subscribers: ch.subscribers || 0 };
    } },
    { name: 'face_svc', label: '人脸识别服务',
      timeoutStatus: process.env.FACE_SVC_URL ? 'down' : 'warn',
      timeoutDetail: '人脸识别服务探测超时，人脸入口降级回落密码/邮箱',
      errorStatus: process.env.FACE_SVC_URL ? 'down' : 'warn',
      errorDetail: '人脸服务暂不可用，登录/支付会自动改用密码或邮箱验证',
      fn: async () => {
        /* face-svc 探活同 face-client 口径；本探针单独受 timeout_ms 竞速，
           不再被 healthFast 固定 1.5 秒或整轮超时左右。 */
        const h = await require('../utils/face-client').healthFast();
        return { status: h.available ? 'ok' : (process.env.FACE_SVC_URL ? 'down' : 'warn'),
          detail: h.available ? `模型就绪，推理中 ${h.inflight || 0}/${h.max_conc || 0}` : '不可达或模型未就绪，人脸入口降级回落密码/邮箱',
          inflight: h.inflight || 0, max_conc: h.max_conc || 0 };
      } },
    { name: 'redis', label: '缓存服务（本站不适用）', fn: () => ({
      status: 'na', detail: '本站不需要 Redis：数据存在本站数据库里，临时缓存由服务进程自己管理。这不是故障，也不用另外安装或开启。' }) },
  ];
  const items = await require('../utils/health-probe1300').runProbes(probes, timeoutMs);
  const rank = { ok: 0, na: 0, warn: 1, down: 2 };
  const overall = items.reduce((a, x) => (rank[x.status] > rank[a] ? x.status : a), 'ok');
  const counts = {
    total: items.length, component_count: items.length,
    ok: items.filter(x => x.status === 'ok').length,
    healthy_count: items.filter(x => x.status === 'ok').length,
    warn: items.filter(x => x.status === 'warn').length,
    down: items.filter(x => x.status === 'down').length,
    error_count: items.filter(x => x.status === 'down').length,
    unhealthy_count: items.filter(x => x.status === 'down').length,
    na: items.filter(x => x.status === 'na').length,
    timed_out: items.filter(x => x.timed_out).length,
  };
  const latencies = items.map(x => x.latency_ms).filter(v => Number.isFinite(v));
  const avgLatency = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
  if (record) {
    for (const it of items) {
      if (it.status === 'down' || (it.status === 'warn' && it.name === 'storage')) {
        try { require('../utils/exceptions').recordException('health_' + it.name, new Error(it.label + '：' + it.detail), 'ops4-health'); } catch {}
      }
    }
  }
  return { status: overall, overall, items, components: items, ...counts,
    avg_latency_ms: avgLatency, latency_ms: avgLatency, timeout_ms: timeoutMs,
    settings: healthSettings(), checked_at: now() };
}

adminRouter.get('/health', readOf('system'), async (req, res) => {
  try { ok(res, await healthCheck({ record: req.query.record !== '0' })); }
  catch (e) { return err(res, 500, '健康检查失败：' + e.message); }
});
/* (v1.14.0) 前端「立即检测/探针设置」契约：POST /health/check、POST /health/settings */
function healthSettings() {
  const s = getSettingJson('ops4_health_settings', {});
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.floor(n))) : d; };
  return { enabled: s.enabled == null ? true : !!s.enabled,
    interval_sec: num(s.interval_sec, 60, 10, 86400),
    timeout_ms: num(s.timeout_ms, 3000, 100, 60000),
    alert_enabled: s.alert_enabled == null ? true : !!s.alert_enabled,
    fail_threshold: num(s.fail_threshold, 3, 1, 100) };
}
adminRouter.post('/health/check', readOf('system'), async (req, res) => {
  try { ok(res, await healthCheck({ record: true })); }
  catch (e) { return err(res, 500, '健康检查失败：' + e.message); }
});
adminRouter.get('/health/settings', readOf('system'), (req, res) => ok(res, { settings: healthSettings() }));
/* fix1299 健康探针定时探测真接线(此前设置只落库、从不执行):
   server 每 10 秒调 runHealthProbeTick,按 interval_sec 节流真探测;
   组件 down/warn 连续达 fail_threshold 且 alert_enabled 时告警落库
   (ops_health_alerts + 异常中心 system_exceptions),同组件只告警一次,
   恢复 ok 时写恢复记录并清计数。fix1300 timeout_ms 逐探针生效(异步竞速截断,同步跑完按耗时判定 timed_out)。
   最近一轮结果摘要落 site_settings.ops4_health_last 供后台/巡检读取。 */
db.exec(`CREATE TABLE IF NOT EXISTS ops_health_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, component TEXT NOT NULL, label TEXT DEFAULT '',
  status TEXT NOT NULL, detail TEXT DEFAULT '', fail_count INTEGER DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'alert', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ops_health_alerts_at ON ops_health_alerts(created_at);`);
const healthProbeState = { lastRunAt: 0, running: false, fails: {}, alerted: {} };
async function runHealthProbeTick(at) {
  const t = at || now();
  const cfg = healthSettings();
  if (!cfg.enabled || healthProbeState.running) return { enabled: cfg.enabled, ran: false };
  if (t - healthProbeState.lastRunAt < cfg.interval_sec * 1000) return { enabled: true, ran: false };
  healthProbeState.running = true;
  healthProbeState.lastRunAt = t;
  try {
    /* fix1300 不再整轮竞速：healthCheck 内每探针单独受 cfg.timeout_ms 约束，
       单探针超时只记该组件 timed_out 并计入连续失败，不整轮报 down。 */
    const result = await healthCheck({ record: false, timeout_ms: cfg.timeout_ms });
    const alerts = [];
    for (const it of result.items || []) {
      if (it.status === 'ok' || it.status === 'na') {
        if (healthProbeState.alerted[it.name]) {
          try { db.prepare('INSERT INTO ops_health_alerts(component,label,status,detail,fail_count,kind,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(it.name, it.label || '', it.status, '已恢复正常', healthProbeState.fails[it.name] || 0, 'recovery', now()); } catch {}
          delete healthProbeState.alerted[it.name];
        }
        healthProbeState.fails[it.name] = 0;
        continue;
      }
      healthProbeState.fails[it.name] = (healthProbeState.fails[it.name] || 0) + 1;
      if (cfg.alert_enabled && healthProbeState.fails[it.name] >= cfg.fail_threshold
          && !healthProbeState.alerted[it.name]) {
        healthProbeState.alerted[it.name] = now();
        try { db.prepare('INSERT INTO ops_health_alerts(component,label,status,detail,fail_count,kind,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(it.name, it.label || '', it.status, String(it.detail || '').slice(0, 500),
            healthProbeState.fails[it.name], 'alert', now()); } catch {}
        try { require('../utils/exceptions').recordException('health_probe_' + it.name,
          new Error((it.label || it.name) + '连续 ' + healthProbeState.fails[it.name] + ' 次探测异常：' + (it.detail || '')),
          'ops4-health-probe'); } catch {}
        alerts.push(it.name);
      }
    }
    try { setSetting('ops4_health_last', JSON.stringify({ status: result.status,
      ok: result.ok, warn: result.warn, down: result.down, checked_at: result.checked_at,
      fails: healthProbeState.fails, alerts })); } catch {}
    return { enabled: true, ran: true, status: result.status, alerts };
  } catch (e) {
    try { setSetting('ops4_health_last', JSON.stringify({ status: 'down', error: e.message, checked_at: now() })); } catch {}
    if (cfg.alert_enabled) {
      try { require('../utils/exceptions').recordException('health_probe_timeout', e, 'ops4-health-probe'); } catch {}
    }
    return { enabled: true, ran: true, status: 'down', error: e.message };
  } finally { healthProbeState.running = false; }
}
adminRouter.get('/health/alerts', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const items = db.prepare('SELECT * FROM ops_health_alerts ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(size, (page - 1) * size);
  const total = db.prepare('SELECT COUNT(*) c FROM ops_health_alerts').get().c;
  ok(res, { items, total, page, size,
    last: getSettingJson('ops4_health_last', null), settings: healthSettings() });
});

adminRouter.post('/health/settings', needWrite('system', 'security'), (req, res) => {
  const b = req.body || {};
  const cur = healthSettings();
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Math.floor(n))) : d; };
  const next = { enabled: b.enabled != null ? !!b.enabled : cur.enabled,
    interval_sec: num(b.interval_sec != null ? b.interval_sec : b.interval, cur.interval_sec, 10, 86400),
    timeout_ms: num(b.timeout_ms, cur.timeout_ms, 100, 60000),
    alert_enabled: b.alert_enabled != null ? !!b.alert_enabled : cur.alert_enabled,
    fail_threshold: num(b.fail_threshold, cur.fail_threshold, 1, 100) };
  setSetting('ops4_health_settings', JSON.stringify(next));
  /* fix1299 设置变更即生效:清连续失败计数,下一轮 tick 按新间隔探测 */
  healthProbeState.fails = {}; healthProbeState.alerted = {}; healthProbeState.lastRunAt = 0;
  audit(req, 'health_settings', 'site_settings', 0, next);
  recordRiskOp(req, 'config', 'health_settings', 'site_settings:ops4_health_settings', next);
  ok(res, { settings: next });
});

/* ================= 14. 自动化任务编排 ================= */
const AUTO_KINDS = ['overdue_credit', 'sensitive_block', 'churn_tag', 'auto_backup', 'coupon_recycle', 'log_archive'];
const AUTO_SEED = [
  { name: '贷款逾期扣信用分', kind: 'overdue_credit', enabled: 1, config: { intervalHours: 1 }, schedule_desc: '每小时扫描逾期贷款，扣信用分/冻结（复用 credit.scanOverdue，与既有每小时扫描幂等）' },
  { name: '敏感词拦截开关衔接', kind: 'sensitive_block', enabled: 1, config: { enabled: true, intervalHours: 24 }, schedule_desc: '每日把拦截开关写入 site_settings（ops4_sensitive_block_enabled）供审核规则读取' },
  { name: '流失用户自动打标', kind: 'churn_tag', enabled: 1, config: { days: 30, tag: '流失风险', atHour: 4 }, schedule_desc: '每日 04:00 后给 30 天未活跃用户打「流失风险」标，活跃后自动摘标' },
  { name: '凌晨自动备份', kind: 'auto_backup', enabled: 1, config: { keep: 14, atHour: 3 }, schedule_desc: '每日 03:00 后 VACUUM INTO 一致性备份，保留最近 14 份' },
  { name: '优惠券过期回收', kind: 'coupon_recycle', enabled: 1, config: { atHour: 4 }, schedule_desc: '每日 04:00 后下架过期商城券并回收未使用过期券' },
  { name: '日志归档清理', kind: 'log_archive', enabled: 0, config: { atHour: 5 }, schedule_desc: '每日 05:00 后按保留期删除超期日志（默认关，确认保留期后再开启）' },
];
try {
  if (!db.prepare('SELECT id FROM ops_auto_rules LIMIT 1').get()) {
    const ins = db.prepare(`INSERT INTO ops_auto_rules(name, kind, enabled, config, schedule_desc, created_by, created_at)
      VALUES (?,?,?,?,?,0,?)`);
    AUTO_SEED.forEach(s => ins.run(s.name, s.kind, s.enabled, JSON.stringify(s.config), s.schedule_desc, now()));
  }
} catch {}
function autoRuleOut(r) {
  return { ...r, enabled: !!r.enabled, config: parseJson(r.config, {}) };
}
function execAutoRule(rule) {
  const cfg = parseJson(rule.config, {});
  switch (rule.kind) {
    case 'overdue_credit': {
      const before = countWhere("SELECT COUNT(*) c FROM loans WHERE status='overdue'");
      require('../utils/credit').scanOverdue();
      const after = countWhere("SELECT COUNT(*) c FROM loans WHERE status='overdue'");
      return { overdue_before: before, overdue_after: after, newly_overdue: Math.max(0, after - before), detail: `逾期贷款 ${before}→${after} 笔（扣分/冻结由 credit.scanOverdue 执行）` };
    }
    case 'sensitive_block': {
      const on = cfg.enabled !== false;
      setSetting('ops4_sensitive_block_enabled', on ? '1' : '0');
      setSetting('sensitive_block_enabled', on ? '1' : '0');
      if (cfg.syncModRules) setSetting('mod_rules_enabled', on ? '1' : '0');
      return {
        enabled: on, synced_mod_rules: !!cfg.syncModRules,
        detail: `敏感拦截开关已${on ? '开启' : '关闭'}并真生效（words.hitSensitive 实时读取；syncModRules=true 时同步 ops2 审核规则总开关）`, /* fix1298 */
      };
    }
    case 'churn_tag': {
      const days = Math.max(1, Number(cfg.days || 30) || 30);
      const tag = clampStr(cfg.tag || '流失风险', 40);
      const cutoff = now() - days * DAY;
      const churned = db.prepare(`SELECT id FROM users WHERE role NOT IN ('owner','admin')
        AND COALESCE(NULLIF(last_active_at,0), created_at, 0) < ? AND COALESCE(NULLIF(last_active_at,0), created_at, 0) > 0`).all(cutoff);
      const ins = db.prepare(`INSERT OR IGNORE INTO user_tags(user_id, tag, source, score, created_by, created_at)
        VALUES (?,?,'auto',0,0,?)`);
      let added = 0;
      churned.forEach(u => { added += Number(ins.run(u.id, tag, now()).changes); });
      let removed = 0;
      if (cfg.removeWhenActive !== false) {
        removed = Number(db.prepare(`DELETE FROM user_tags WHERE tag=? AND source='auto'
          AND user_id IN (SELECT id FROM users WHERE last_active_at>=?)`).run(tag, cutoff).changes);
      }
      return { days, tag, churned: churned.length, tagged: added, untagged: removed, detail: `${days} 天未活跃 ${churned.length} 人，新打标 ${added}，活跃摘标 ${removed}` };
    }
    case 'auto_backup': {
      const keep = Math.min(60, Math.max(1, Number(cfg.keep || 14) || 14));
      const dest = require('../utils/backup').runBackup(keep);
      let size = 0;
      try { size = fs.statSync(dest).size; } catch {}
      return { file: path.basename(dest), size_bytes: size, keep, detail: `备份完成 ${path.basename(dest)}（${(size / 1048576).toFixed(2)}MB，保留 ${keep} 份）` };
    }
    case 'coupon_recycle': {
      let disabledCoupons = 0, recycledUserCoupons = 0;
      if (tableExists('shop_coupons')) {
        disabledCoupons = Number(db.prepare('UPDATE shop_coupons SET enabled=0 WHERE enabled=1 AND expires_at>0 AND expires_at<?').run(now()).changes);
      }
      if (tableExists('user_coupons') && tableExists('shop_coupons')) {
        recycledUserCoupons = Number(db.prepare(`DELETE FROM user_coupons WHERE used_order_id=0
          AND coupon_id IN (SELECT id FROM shop_coupons WHERE expires_at>0 AND expires_at<?)`).run(now()).changes);
      }
      /* 兼容同前缀另一文件可能建的通用券表（有 expires_at+status 列才动） */
      let generic = 0;
      for (const t of ['coupons', 'ops_coupons']) {
        if (tableExists(t)) {
          const cols = columnsOf(t);
          if (cols.includes('expires_at') && cols.includes('status')) {
            try { generic += Number(db.prepare(`UPDATE ${t} SET status='expired' WHERE status='active' AND expires_at>0 AND expires_at<?`).run(now()).changes); } catch {}
          }
        }
      }
      return {
        disabled_coupons: disabledCoupons, recycled_user_coupons: recycledUserCoupons, generic_expired: generic,
        detail: `下架过期商城券 ${disabledCoupons}，回收未使用过期用户券 ${recycledUserCoupons}${generic ? '，通用券表过期 ' + generic : ''}`,
      };
    }
    case 'log_archive': {
      const r = runLogArchive(0);
      return { ...r, detail: `日志归档删除 ${r.total_deleted} 行（run#${r.run_id}）` };
    }
    default:
      throw new Error('未知自动化类型：' + rule.kind);
  }
}
const runningRules = new Set();
function runAutoRule(rule, trigger) {
  if (runningRules.has(rule.id)) return { rule_id: rule.id, status: 'skipped', detail: '该规则正在执行中' };
  runningRules.add(rule.id);
  const started = now();
  const info = db.prepare("INSERT INTO ops_auto_runs(rule_id, status, started_at) VALUES (?, 'running', ?)")
    .run(rule.id, started);
  const runId = Number(info.lastInsertRowid);
  try {
    const result = execAutoRule(rule);
    const detail = clampStr(result.detail || JSON.stringify(result), 1000);
    db.prepare("UPDATE ops_auto_runs SET status='success', detail=?, finished_at=? WHERE id=?").run(detail, now(), runId);
    db.prepare('UPDATE ops_auto_rules SET last_run_at=?, last_result=? WHERE id=?').run(now(), detail, rule.id);
    return { rule_id: rule.id, run_id: runId, status: 'success', trigger: trigger || 'manual', result, detail };
  } catch (e) {
    db.prepare("UPDATE ops_auto_runs SET status='failed', detail=?, finished_at=? WHERE id=?")
      .run(clampStr(e.message, 1000), now(), runId);
    db.prepare('UPDATE ops_auto_rules SET last_run_at=?, last_result=? WHERE id=?')
      .run(now(), '失败：' + clampStr(e.message, 300), rule.id);
    try { require('../utils/exceptions').recordException('automation_' + rule.kind, e, 'ops4-automation'); } catch {}
    return { rule_id: rule.id, run_id: runId, status: 'failed', trigger: trigger || 'manual', detail: e.message };
  } finally { runningRules.delete(rule.id); }
}
function autoRuleDue(rule, at) {
  const cfg = parseJson(rule.config, {});
  const last = rule.last_run_at || 0;
  if (cfg.atHour != null) {
    /* 每日定点：今天已过 atHour 且今天还没跑过（含停机后补跑） */
    const d = new Date(at);
    const todayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return d.getHours() >= Number(cfg.atHour) && last < todayStart + Number(cfg.atHour) * 3600000;
  }
  const intervalMs = Math.max(1, Number(cfg.intervalHours || 24) || 24) * 3600000;
  return at - last >= intervalMs;
}
/* 供 server 定时调用（建议每 5 分钟）：检查到期规则并执行 */
function runAutomationTick() {
  const at = now();
  let rules = [];
  try { rules = db.prepare('SELECT * FROM ops_auto_rules WHERE enabled=1').all(); } catch { return { checked: 0, ran: [] }; }
  const ran = [];
  for (const rule of rules) {
    try { if (autoRuleDue(rule, at)) ran.push(runAutoRule(rule, 'tick')); } catch {}
  }
  return { checked: rules.length, ran, at };
}
adminRouter.get('/automation/rules', readOf('system'), (req, res) => {
  const items = db.prepare('SELECT * FROM ops_auto_rules ORDER BY id').all().map(autoRuleOut);
  ok(res, { items, kinds: AUTO_KINDS });
});
adminRouter.post('/automation/rules', needWrite('system', 'security'), (req, res) => {
  const b = req.body || {};
  const kind = clampStr(b.kind || '', 40).trim();
  if (!AUTO_KINDS.includes(kind)) return err(res, 400, 'kind 须为 ' + AUTO_KINDS.join('/'));
  const name = clampStr(b.name || kind, 80).trim();
  const config = b.config && typeof b.config === 'object' ? b.config : {};
  const info = db.prepare(`INSERT INTO ops_auto_rules(name, kind, enabled, config, schedule_desc, created_by, created_at)
    VALUES (?,?,?,?,?,?,?)`).run(name, kind, b.enabled ? 1 : 0, JSON.stringify(config),
    clampStr(b.schedule_desc || '', 300), req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  audit(req, 'automation_rule_create', 'ops_auto_rule', id, { name, kind });
  ok(res, { id, rule: autoRuleOut(db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(id)) });
});
adminRouter.put('/automation/rules/:id', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(req.params.id);
  if (!rule) return err(res, 404, '自动化规则不存在');
  const b = req.body || {};
  const config = b.config && typeof b.config === 'object'
    ? { ...parseJson(rule.config, {}), ...b.config } : parseJson(rule.config, {});
  db.prepare('UPDATE ops_auto_rules SET name=?, enabled=?, config=?, schedule_desc=? WHERE id=?').run(
    b.name != null ? clampStr(b.name, 80) : rule.name,
    b.enabled != null ? (b.enabled ? 1 : 0) : rule.enabled,
    JSON.stringify(config),
    b.schedule_desc != null ? clampStr(b.schedule_desc, 300) : rule.schedule_desc,
    rule.id);
  audit(req, 'automation_rule_update', 'ops_auto_rule', rule.id, { enabled: b.enabled, config: b.config });
  recordRiskOp(req, 'config', 'automation_rule_update', 'auto_rule:' + rule.id, { kind: rule.kind, enabled: b.enabled });
  ok(res, { rule: autoRuleOut(db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(rule.id)) });
});
adminRouter.post('/automation/rules/:id/run', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(req.params.id);
  if (!rule) return err(res, 404, '自动化规则不存在');
  const result = runAutoRule(rule, 'manual');
  audit(req, 'automation_rule_run', 'ops_auto_rule', rule.id, { kind: rule.kind, status: result.status });
  if (result.status === 'failed') return err(res, 500, '执行失败：' + result.detail);
  ok(res, result);
});
adminRouter.get('/automation/runs', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const w = [], a = [];
  if (req.query.rule_id) { w.push('r.rule_id=?'); a.push(Number(req.query.rule_id)); }
  if (req.query.status) { w.push('r.status=?'); a.push(req.query.status); }
  const where = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const items = db.prepare(`SELECT r.*, COALESCE(a.name, '') AS rule_name, COALESCE(a.kind, '') AS kind
    FROM ops_auto_runs r LEFT JOIN ops_auto_rules a ON a.id=r.rule_id${where}
    ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...a, size, (page - 1) * size);
  const total = db.prepare(`SELECT COUNT(*) c FROM ops_auto_runs r${where}`).get(...a).c;
  ok(res, { items, total, page, size });
});


/* ================= (v1.14.0) 前端 ops4.js 契约适配层 =================
 * 自动化/渠道/密钥/隐私/日志归档/配置回滚/风险回滚的前端路径此前不存在，
 * 以下按前端形状补齐，全部落真实表/真实逻辑，写操作审计；不支持的动作明确报错。 */
const crypto114 = require('crypto');
db.exec(`
CREATE TABLE IF NOT EXISTS ops_custom_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, purpose TEXT DEFAULT '',
  secret_hash TEXT NOT NULL, fingerprint TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
  expires_at INTEGER DEFAULT 0, last_used_at INTEGER DEFAULT 0,
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_privacy_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT, field TEXT NOT NULL, mask_type TEXT NOT NULL DEFAULT 'partial',
  enabled INTEGER NOT NULL DEFAULT 1, note TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_custom_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'webhook',
  config TEXT DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
`);
function sendCsv114(res, filename, header, rows) {
  const cell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
  res.send('﻿' + header.join(',') + '\n' + rows.map(r => r.map(cell).join(',')).join('\n'));
}
const idsOf114 = b => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(Number).filter(x => x > 0))].slice(0, 500);

/* ---- 自动化 /automation ---- */
function autoOut114(r) {
  const runs = db.prepare('SELECT COUNT(*) c FROM ops_auto_runs WHERE rule_id=?').get(r.id).c;
  return { ...autoRuleOut(r), trigger_type: r.kind, action_type: r.kind,
    condition: r.config, schedule: r.schedule_desc, run_count: runs };
}
adminRouter.get('/automation', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const status = String(req.query.status || ''), kw = String(req.query.keyword || '').trim();
  let rows = db.prepare('SELECT * FROM ops_auto_rules ORDER BY id').all().map(autoOut114);
  if (status === 'enabled') rows = rows.filter(r => r.enabled);
  if (status === 'disabled') rows = rows.filter(r => !r.enabled);
  if (kw) rows = rows.filter(r => r.name.includes(kw) || r.kind.includes(kw));
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const runsToday = db.prepare('SELECT COUNT(*) c FROM ops_auto_runs WHERE started_at>=?').get(todayStart.getTime()).c;
  const failedToday = db.prepare("SELECT COUNT(*) c FROM ops_auto_runs WHERE started_at>=? AND status='failed'").get(todayStart.getTime()).c;
  ok(res, { rules: rows.slice((page - 1) * size, page * size),
    items: rows.slice((page - 1) * size, page * size), total: rows.length, page, size,
    enabled: rows.filter(r => r.enabled).length, enabled_count: rows.filter(r => r.enabled).length,
    runs_today: runsToday, failed_today: failedToday, kinds: AUTO_KINDS });
});
function autoKindOf(b) {
  const k = clampStr(b.kind || b.trigger_type || b.action_type || '', 40).trim();
  return AUTO_KINDS.includes(k) ? k : '';
}
adminRouter.post('/automation', needWrite('system', 'security'), (req, res) => {
  const b = req.body || {};
  const kind = autoKindOf(b);
  if (!kind) return err(res, 400, 'trigger_type/action_type 须为已支持的自动化类型：' + AUTO_KINDS.join('/'));
  const name = clampStr(b.name || kind, 80).trim();
  let config = {};
  if (b.config && typeof b.config === 'object') config = b.config;
  else if (b.condition) { try { config = JSON.parse(b.condition); } catch { config = { condition: clampStr(b.condition, 500) }; } }
  if (b.action_params && typeof b.action_params === 'object') config = { ...config, ...b.action_params };
  const info = db.prepare(`INSERT INTO ops_auto_rules(name, kind, enabled, config, schedule_desc, created_by, created_at)
    VALUES (?,?,?,?,?,?,?)`).run(name, kind, b.enabled === false ? 0 : 1, JSON.stringify(config),
    clampStr(b.schedule_desc || b.schedule || '', 300), req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  audit(req, 'automation_rule_create', 'ops_auto_rule', id, { name, kind });
  ok(res, { id, rule: autoOut114(db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(id)) });
});
adminRouter.put('/automation/:id', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '自动化规则不存在');
  const b = req.body || {};
  let config = parseJson(rule.config, {});
  if (b.config && typeof b.config === 'object') config = { ...config, ...b.config };
  else if (b.condition) { try { config = { ...config, ...JSON.parse(b.condition) }; } catch { config.condition = clampStr(b.condition, 500); } }
  if (b.action_params && typeof b.action_params === 'object') config = { ...config, ...b.action_params };
  db.prepare('UPDATE ops_auto_rules SET name=?, enabled=?, config=?, schedule_desc=? WHERE id=?').run(
    b.name != null ? clampStr(b.name, 80) : rule.name,
    b.enabled != null ? (b.enabled ? 1 : 0) : rule.enabled,
    JSON.stringify(config),
    b.schedule_desc != null || b.schedule != null ? clampStr(b.schedule_desc || b.schedule, 300) : rule.schedule_desc,
    rule.id);
  audit(req, 'automation_rule_update', 'ops_auto_rule', rule.id, { enabled: b.enabled });
  ok(res, { rule: autoOut114(db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(rule.id)) });
});
adminRouter.delete('/automation/:id', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '自动化规则不存在');
  db.prepare('DELETE FROM ops_auto_rules WHERE id=?').run(rule.id);
  audit(req, 'automation_rule_delete', 'ops_auto_rule', rule.id, { name: rule.name, kind: rule.kind });
  ok(res, { deleted: true, id: rule.id });
});
adminRouter.post('/automation/:id/toggle', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '自动化规则不存在');
  const enabled = (req.body || {}).enabled != null ? !!(req.body || {}).enabled : !rule.enabled;
  db.prepare('UPDATE ops_auto_rules SET enabled=? WHERE id=?').run(enabled ? 1 : 0, rule.id);
  audit(req, 'automation_rule_toggle', 'ops_auto_rule', rule.id, { enabled });
  ok(res, { id: rule.id, enabled });
});
adminRouter.post('/automation/:id/run', needWrite('system', 'security'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_auto_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '自动化规则不存在');
  const result = runAutoRule(rule, 'manual');
  audit(req, 'automation_rule_run', 'ops_auto_rule', rule.id, { kind: rule.kind, status: result.status });
  if (result.status === 'failed') return err(res, 500, '执行失败：' + result.detail);
  ok(res, result);
});
adminRouter.post('/automation/batch', needWrite('system', 'security'), (req, res) => {
  const ids = idsOf114(req.body), action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '缺少 ids');
  let done = 0;
  for (const id of ids) {
    if (action === 'enable') done += Number(db.prepare('UPDATE ops_auto_rules SET enabled=1 WHERE id=?').run(id).changes);
    else if (action === 'disable') done += Number(db.prepare('UPDATE ops_auto_rules SET enabled=0 WHERE id=?').run(id).changes);
    else if (action === 'delete') done += Number(db.prepare('DELETE FROM ops_auto_rules WHERE id=?').run(id).changes);
    else return err(res, 400, 'action 须为 enable/disable/delete');
  }
  audit(req, 'automation_batch', 'ops_auto_rule', 0, { ids, action, done });
  ok(res, { action, done, count: done });
});
adminRouter.get('/automation/export', readOf('system'), (req, res) => {
  const rows = db.prepare('SELECT * FROM ops_auto_rules ORDER BY id').all().map(autoOut114);
  audit(req, 'automation_export', 'ops_auto_rule', 0, { rows: rows.length });
  sendCsv114(res, 'automation.csv', ['id', '规则', '类型', '启用', '运行次数', '上次运行', '上次结果'],
    rows.map(r => [r.id, r.name, r.kind, r.enabled ? '是' : '否', r.run_count,
      r.last_run_at ? new Date(r.last_run_at).toLocaleString('zh-CN') : '', r.last_result || '']));
});

/* ---- 通知渠道 /channels ---- */
function channelRef(id) {
  const s = String(id || '');
  if (CHANNELS.includes(s)) return { builtin: true, name: s };
  const m = s.match(/^custom-(\d+)$/) || s.match(/^(\d+)$/);
  if (m) {
    const row = db.prepare('SELECT * FROM ops_custom_channels WHERE id=?').get(Number(m[1]));
    if (row) return { builtin: false, row };
  }
  return null;
}
adminRouter.post('/channels', needWrite('system', 'announce'), (req, res) => {
  const b = req.body || {};
  const name = clampStr(b.name || '', 60).trim();
  const type = clampStr(b.type || 'webhook', 30).trim() || 'webhook';
  if (!name) return err(res, 400, '渠道名必填');
  if (CHANNELS.includes(name)) {
    setSetting('ops4_channel_' + name + '_enabled', b.enabled === false ? '0' : '1');
    audit(req, 'channel_toggle', 'channel', 0, { channel: name, enabled: b.enabled !== false });
    return ok(res, { id: name, name, builtin: true, ...channelsOverview() });
  }
  let config = {};
  if (b.config && typeof b.config === 'object') config = b.config;
  else if (b.config) { try { config = JSON.parse(b.config); } catch { config = { raw: clampStr(b.config, 1000) }; } }
  const info = db.prepare(`INSERT INTO ops_custom_channels(name, type, config, enabled, created_by, created_at)
    VALUES (?,?,?,?,?,?)`).run(name, type, JSON.stringify(config), b.enabled === false ? 0 : 1, req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  audit(req, 'channel_create', 'ops_custom_channel', id, { name, type });
  ok(res, { id: 'custom-' + id, name, type, custom: true,
    note: '自定义渠道配置已落库；发送路径未接入，启用仅保存配置', ...channelsOverview() });
});
adminRouter.put('/channels/:id', needWrite('system', 'announce'), (req, res) => {
  const ref = channelRef(req.params.id);
  if (!ref) return err(res, 404, '渠道不存在');
  const b = req.body || {};
  if (ref.builtin) {
    if (b.enabled != null) setSetting('ops4_channel_' + ref.name + '_enabled', b.enabled ? '1' : '0');
    audit(req, 'channel_update', 'channel', 0, { channel: ref.name, enabled: b.enabled });
    return ok(res, { id: ref.name, name: ref.name, ...channelsOverview() });
  }
  let config = parseJson(ref.row.config, {});
  if (b.config && typeof b.config === 'object') config = { ...config, ...b.config };
  else if (b.config) { try { config = { ...config, ...JSON.parse(b.config) }; } catch { config.raw = clampStr(b.config, 1000); } }
  db.prepare('UPDATE ops_custom_channels SET name=?, type=?, config=?, enabled=? WHERE id=?').run(
    b.name ? clampStr(b.name, 60) : ref.row.name,
    b.type ? clampStr(b.type, 30) : ref.row.type,
    JSON.stringify(config),
    b.enabled != null ? (b.enabled ? 1 : 0) : ref.row.enabled, ref.row.id);
  audit(req, 'channel_update', 'ops_custom_channel', ref.row.id, { enabled: b.enabled });
  ok(res, { id: 'custom-' + ref.row.id, ...channelsOverview() });
});
adminRouter.post('/channels/:id/toggle', needWrite('system', 'announce'), (req, res) => {
  const ref = channelRef(req.params.id);
  if (!ref) return err(res, 404, '渠道不存在');
  if (ref.builtin) {
    const enabled = (req.body || {}).enabled != null ? !!(req.body || {}).enabled : !channelEnabled(ref.name);
    setSetting('ops4_channel_' + ref.name + '_enabled', enabled ? '1' : '0');
    audit(req, 'channel_toggle', 'channel', 0, { channel: ref.name, enabled });
    recordRiskOp(req, 'config', 'channel_toggle', 'channel:' + ref.name, { enabled });
    return ok(res, { id: ref.name, name: ref.name, enabled });
  }
  const enabled = (req.body || {}).enabled != null ? !!(req.body || {}).enabled : !ref.row.enabled;
  db.prepare('UPDATE ops_custom_channels SET enabled=? WHERE id=?').run(enabled ? 1 : 0, ref.row.id);
  audit(req, 'channel_toggle', 'ops_custom_channel', ref.row.id, { enabled });
  ok(res, { id: 'custom-' + ref.row.id, enabled });
});
adminRouter.delete('/channels/:id', needWrite('system', 'announce'), (req, res) => {
  const ref = channelRef(req.params.id);
  if (!ref) return err(res, 404, '渠道不存在');
  if (ref.builtin) return err(res, 400, '内置渠道（email/push/notice/sms）不能删除，可用开关停用');
  db.prepare('DELETE FROM ops_custom_channels WHERE id=?').run(ref.row.id);
  audit(req, 'channel_delete', 'ops_custom_channel', ref.row.id, { name: ref.row.name });
  ok(res, { deleted: true, id: 'custom-' + ref.row.id });
});

/* ---- 密钥 /keys（自定义密钥只存哈希，明文仅创建/轮换时返回一次） ---- */
function customKeyOut(r) {
  return { id: 'custom-' + r.id, name: r.name, key_name: r.name, purpose: r.purpose,
    source: 'ops_custom_keys', configured: true, custom: true, status: r.status,
    fingerprint: r.fingerprint, created_at: r.created_at, expires_at: r.expires_at,
    last_used_at: r.last_used_at, length_grade: 'strong', last_rotated_at: 0 };
}
function newSecret() {
  const secret = 'xc_' + crypto114.randomBytes(32).toString('hex');
  return { secret, hash: crypto114.createHash('sha256').update(secret).digest('hex'),
    fingerprint: 'sha256:' + crypto114.createHash('sha256').update(secret).digest('hex').slice(0, 12) };
}
adminRouter.post('/keys', needSecSys, (req, res) => {
  const b = req.body || {};
  const name = clampStr(b.name || b.key_name || '', 64).trim();
  if (!name) return err(res, 400, '密钥名必填');
  const expiresAt = b.expires_at ? (Number(b.expires_at) || Date.parse(b.expires_at) || 0) : 0;
  const { secret, hash, fingerprint } = newSecret();
  const info = db.prepare(`INSERT INTO ops_custom_keys(name, purpose, secret_hash, fingerprint, status, expires_at, created_by, created_at)
    VALUES (?,?,?,?, 'active', ?,?,?)`).run(name, clampStr(b.purpose || b.note || '', 200), hash, fingerprint,
    expiresAt, req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  audit(req, 'key_create', 'ops_custom_key', id, { name, fingerprint });
  recordRiskOp(req, 'config', 'key_create', 'key:' + name, { key_id: id, fingerprint });
  ok(res, { item: customKeyOut(db.prepare('SELECT * FROM ops_custom_keys WHERE id=?').get(id)),
    secret, note: '密钥明文只返回这一次，服务端只存 SHA-256 哈希，请立即保存' });
});
function customKeyRef(id) {
  const m = String(id || '').match(/^custom-(\d+)$/) || String(id || '').match(/^(\d+)$/);
  if (!m) return null;
  return db.prepare('SELECT * FROM ops_custom_keys WHERE id=?').get(Number(m[1])) || null;
}
adminRouter.post('/keys/:id/rotate', needSecSys, (req, res) => {
  const custom = customKeyRef(req.params.id);
  if (custom) {
    if (custom.status !== 'active') return err(res, 400, '该密钥已吊销，不能轮换');
    const { secret, hash, fingerprint } = newSecret();
    db.prepare('UPDATE ops_custom_keys SET secret_hash=?, fingerprint=? WHERE id=?').run(hash, fingerprint, custom.id);
    db.prepare('INSERT INTO ops_key_rotations(key_name, admin_id, note, created_at) VALUES (?,?,?,?)')
      .run(custom.name, req.admin.id, '自定义密钥轮换', now());
    audit(req, 'key_rotate', 'ops_custom_key', custom.id, { name: custom.name, fingerprint });
    return ok(res, { id: 'custom-' + custom.id, name: custom.name, secret, fingerprint,
      note: '新密钥明文只返回这一次，旧密钥已失效' });
  }
  const target = keyCatalog().find(k => k.name === String(req.params.id));
  if (!target) return err(res, 404, '密钥不存在');
  const info = db.prepare('INSERT INTO ops_key_rotations(key_name, admin_id, note, created_at) VALUES (?,?,?,?)')
    .run(target.name, req.admin.id, clampStr((req.body || {}).note, 500), now());
  audit(req, 'key_rotation_record', 'ops_key_rotation', Number(info.lastInsertRowid), { key_name: target.name });
  ok(res, { id: target.name, key_name: target.name, recorded: true,
    note: '系统密钥不在本页实际更换：已记录轮换流程，请按密钥页步骤改 .env/对应设置后重启' });
});
adminRouter.post('/keys/:id/revoke', needSecSys, (req, res) => {
  const custom = customKeyRef(req.params.id);
  if (!custom) {
    if (keyCatalog().some(k => k.name === String(req.params.id))) {
      return err(res, 400, '系统密钥不能在此吊销（会锁死服务），请按轮换流程更换');
    }
    return err(res, 404, '密钥不存在');
  }
  db.prepare("UPDATE ops_custom_keys SET status='revoked' WHERE id=?").run(custom.id);
  audit(req, 'key_revoke', 'ops_custom_key', custom.id, { name: custom.name });
  recordRiskOp(req, 'config', 'key_revoke', 'key:' + custom.name, { key_id: custom.id });
  ok(res, { id: 'custom-' + custom.id, name: custom.name, status: 'revoked' });
});
adminRouter.delete('/keys/:id', needSecSys, (req, res) => {
  const custom = customKeyRef(req.params.id);
  if (!custom) {
    if (keyCatalog().some(k => k.name === String(req.params.id))) {
      return err(res, 400, '系统密钥不能删除，只能按轮换流程更换');
    }
    return err(res, 404, '密钥不存在');
  }
  db.prepare('DELETE FROM ops_custom_keys WHERE id=?').run(custom.id);
  audit(req, 'key_delete', 'ops_custom_key', custom.id, { name: custom.name });
  ok(res, { deleted: true, id: 'custom-' + custom.id });
});

/* ---- 隐私脱敏 /privacy ---- */
const PRIVACY_MASK_KEYS = ['mask_phone', 'mask_email', 'mask_id_card', 'mask_bank_card',
  'mask_name', 'mask_address', 'mask_ip', 'mask_chat'];
function privacySettings() {
  const s = getSettingJson('ops4_privacy_settings', {});
  const out = {};
  for (const k of PRIVACY_MASK_KEYS) out[k] = s[k] == null ? true : !!s[k];
  return out;
}
try { db.exec('ALTER TABLE ops_privacy_rules ADD COLUMN pattern TEXT DEFAULT \'\''); } catch {}
try { db.exec('ALTER TABLE ops_privacy_rules ADD COLUMN replacement TEXT DEFAULT \'\''); } catch {}
function privacyRuleOut(r) {
  return { ...r, enabled: !!r.enabled, type: r.field, rule_type: r.field };
}
adminRouter.get('/privacy', needPerm('users', 'security', 'system'), (req, res) => {
  const rules = db.prepare('SELECT * FROM ops_privacy_rules ORDER BY id DESC LIMIT 200').all().map(privacyRuleOut);
  const pending = db.prepare("SELECT COUNT(*) c FROM ops_privacy_requests WHERE status='pending'").get().c;
  ok(res, { settings: privacySettings(), rules, items: rules,
    masked_fields: PRIVACY_MASK_KEYS.filter(k => privacySettings()[k]).length,
    pending_requests: pending, pending: pending,
    note: '用户隐私页默认全部脱敏、明文走申请审批；此处开关与规则用于脱敏预览与策略落库' });
});
adminRouter.post('/privacy/settings', needPerm('security', 'system'), (req, res) => {
  const b = req.body || {}, cur = privacySettings(), next = { ...cur };
  for (const k of PRIVACY_MASK_KEYS) if (b[k] != null) next[k] = !!b[k];
  setSetting('ops4_privacy_settings', JSON.stringify(next));
  audit(req, 'privacy_settings', 'site_settings', 0, next);
  ok(res, { settings: next });
});
adminRouter.post('/privacy/rules', needPerm('security', 'system'), (req, res) => {
  const b = req.body || {};
  const field = clampStr(b.field || b.type || b.rule_type || '', 40).trim();
  if (!field) return err(res, 400, 'field 必填（如 phone/email/id_card/bank_card/name/address/ip/chat）');
  const maskType = clampStr(b.mask_type || b.maskType || 'partial', 20);
  const info = db.prepare(`INSERT INTO ops_privacy_rules(field, mask_type, enabled, note, created_by, created_at, pattern, replacement)
    VALUES (?,?,?,?,?,?,?,?)`).run(field, maskType, b.enabled === false ? 0 : 1,
    clampStr(b.note || '', 200), req.admin.id, now(),
    clampStr(b.pattern || '', 300), clampStr(b.replacement || '', 200)); /* fix1298 pattern/replacement真存不再丢弃 */
  const id = Number(info.lastInsertRowid);
  audit(req, 'privacy_rule_create', 'ops_privacy_rule', id, { field, mask_type: maskType });
  ok(res, { item: privacyRuleOut(db.prepare('SELECT * FROM ops_privacy_rules WHERE id=?').get(id)) });
});
adminRouter.put('/privacy/rules/:id', needPerm('security', 'system'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_privacy_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '脱敏规则不存在');
  const b = req.body || {};
  db.prepare('UPDATE ops_privacy_rules SET field=?, mask_type=?, enabled=?, note=? WHERE id=?').run(
    b.field || b.type ? clampStr(b.field || b.type, 40) : rule.field,
    b.mask_type ? clampStr(b.mask_type, 20) : rule.mask_type,
    b.enabled != null ? (b.enabled ? 1 : 0) : rule.enabled,
    b.note != null ? clampStr(b.note, 200) : rule.note, rule.id);
  audit(req, 'privacy_rule_update', 'ops_privacy_rule', rule.id, { enabled: b.enabled });
  ok(res, { item: privacyRuleOut(db.prepare('SELECT * FROM ops_privacy_rules WHERE id=?').get(rule.id)) });
});
adminRouter.delete('/privacy/rules/:id', needPerm('security', 'system'), (req, res) => {
  const rule = db.prepare('SELECT * FROM ops_privacy_rules WHERE id=?').get(Number(req.params.id));
  if (!rule) return err(res, 404, '脱敏规则不存在');
  db.prepare('DELETE FROM ops_privacy_rules WHERE id=?').run(rule.id);
  audit(req, 'privacy_rule_delete', 'ops_privacy_rule', rule.id, { field: rule.field });
  ok(res, { deleted: true, id: rule.id });
});
adminRouter.post('/privacy/preview', needPerm('users', 'security', 'system'), (req, res) => {
  const b = req.body || {};
  const settings = privacySettings();
  const samples = {
    phone: b.phone || '13800138000', email: b.email || 'zhangsan@example.com',
    id_card: b.id_card || '110101199001011234', bank_card: b.bank_card || '6222021234567890123',
    name: b.name || '张三丰', address: b.address || '北京市朝阳区建国路 88 号',
    ip: b.ip || '203.0.113.8', chat: b.chat || '我的手机号是 13800138000，邮箱 zhangsan@example.com',
  };
  const maskId = v => v.length > 8 ? v.slice(0, 4) + '********' + v.slice(-4) : '****';
  const maskBank = v => v.length > 8 ? v.slice(0, 4) + ' **** **** ' + v.slice(-4) : '****';
  const maskName = v => v.length > 1 ? v[0] + '*'.repeat(v.length - 1) : '*';
  const maskIp = v => v.replace(/(\d+\.\d+)\.\d+\.\d+/, '$1.*.*');
  const maskChat = v => String(v)
    .replace(/1[3-9]\d{9}/g, m => m.slice(0, 3) + '****' + m.slice(-4))
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, m => m.slice(0, 2) + '***@' + m.split('@')[1]);
  const masked = {
    phone: settings.mask_phone ? maskValue('phone', samples.phone) : samples.phone,
    email: settings.mask_email ? maskValue('email', samples.email) : samples.email,
    id_card: settings.mask_id_card ? maskId(String(samples.id_card)) : samples.id_card,
    bank_card: settings.mask_bank_card ? maskBank(String(samples.bank_card)) : samples.bank_card,
    name: settings.mask_name ? maskName(String(samples.name)) : samples.name,
    address: settings.mask_address ? maskValue('location', samples.address) : samples.address,
    ip: settings.mask_ip ? maskIp(String(samples.ip)) : samples.ip,
    chat: settings.mask_chat ? maskChat(samples.chat) : samples.chat,
  };
  /* fix1298 前端传 text 自由文本预览 + 自定义规则正则真应用 */
  if (b.text) masked.text = settings.mask_chat ? maskChat(String(b.text)) : String(b.text);
  try { for (const r of db.prepare('SELECT * FROM ops_privacy_rules WHERE enabled=1 AND pattern<>\'\'').all()) {
    try { const re = new RegExp(r.pattern, 'g');
      for (const k of Object.keys(masked)) if (typeof masked[k] === 'string') masked[k] = masked[k].replace(re, r.replacement || '****');
    } catch {} } } catch {}
  ok(res, { original: samples, masked, preview: masked, settings,
    note: '预览按当前开关真实计算；样例为示例数据或请求传入值，不读用户明文' });
});

/* ---- 日志归档 /log-archive ---- */
function archiveRunOut(r) {
  const detail = parseJson(r.detail, {});
  const size = Object.values(detail).reduce((s, d) => s + (Number(d && d.deleted) || 0), 0) * 200;
  const retVals = Object.values(detail).map(d => Number(d && d.retention_days)).filter(x => isFinite(x) && x > 0);
  return { id: r.id, name: '归档清理 #' + r.id, admin_id: r.admin_id, type: '全部日志表',
    total_deleted: r.total_deleted, rows: r.total_deleted, log_count: r.total_deleted,
    size_bytes: size, size_estimated: true,
    retention_days: retVals.length ? (Math.min(...retVals) === Math.max(...retVals) ? retVals[0] : Math.min(...retVals) + '–' + Math.max(...retVals)) : null,
    detail, created_at: r.created_at, status: 'done' };
}
adminRouter.get('/log-archive', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const kw = String(req.query.keyword || '').trim();
  let rows = db.prepare('SELECT * FROM ops_log_archive_runs ORDER BY id DESC LIMIT 1000').all().map(archiveRunOut);
  if (kw) rows = rows.filter(r => String(r.id).includes(kw) || r.name.includes(kw));
  const totalDeleted = db.prepare('SELECT COALESCE(SUM(total_deleted),0) s FROM ops_log_archive_runs').get().s;
  const ret = logRetention(); const retNums = Object.values(ret);
  const totalSize = rows.reduce((s, r) => s + r.size_bytes, 0);
  ok(res, { archives: rows.slice((page - 1) * size, page * size),
    items: rows.slice((page - 1) * size, page * size), total: rows.length, page, size,
    total_size_bytes: totalSize,
    total_size_text: totalSize >= 1048576 ? (totalSize / 1048576).toFixed(1) + ' MB' : Math.ceil(totalSize / 1024) + ' KB',
    total_deleted: totalDeleted, retention_days: ret,
    retention_days_text: Math.min(...retNums) === Math.max(...retNums) ? String(retNums[0]) + ' 天' : Math.min(...retNums) + '–' + Math.max(...retNums) + ' 天' });
});
adminRouter.get('/log-archive/:id/download', needSecSys, (req, res) => {
  const run = db.prepare('SELECT * FROM ops_log_archive_runs WHERE id=?').get(Number(req.params.id));
  if (!run) return err(res, 404, '归档记录不存在');
  const detail = parseJson(run.detail, {});
  audit(req, 'log_archive_download', 'ops_log_archive_run', run.id, { total_deleted: run.total_deleted });
  sendCsv114(res, 'log-archive-' + run.id + '.csv', ['表', '删除行数', '保留天数', '错误'],
    Object.entries(detail).map(([t, d]) => [t, (d && d.deleted) || 0, (d && d.retention_days) || '', (d && d.error) || '']));
});
adminRouter.delete('/log-archive/:id', needWrite('system', 'security'), (req, res) => {
  const run = db.prepare('SELECT * FROM ops_log_archive_runs WHERE id=?').get(Number(req.params.id));
  if (!run) return err(res, 404, '归档记录不存在');
  db.prepare('DELETE FROM ops_log_archive_runs WHERE id=?').run(run.id);
  audit(req, 'log_archive_delete', 'ops_log_archive_run', run.id, {});
  ok(res, { deleted: true, id: run.id });
});
adminRouter.post('/log-archive/batch', needWrite('system', 'security'), (req, res) => {
  const ids = idsOf114(req.body), action = String((req.body || {}).action || '');
  if (!ids.length) return err(res, 400, '缺少 ids');
  if (action !== 'delete') return err(res, 400, '归档记录仅支持批量删除');
  let done = 0;
  for (const id of ids) done += Number(db.prepare('DELETE FROM ops_log_archive_runs WHERE id=?').run(id).changes);
  audit(req, 'log_archive_batch_delete', 'ops_log_archive_run', 0, { ids, done });
  ok(res, { action, done, count: done });
});

/* ---- 配置变更 /config-changes/:id/rollback 与导出 ---- */
adminRouter.post('/config-changes/:id/rollback', needWrite('system', 'security'), (req, res) => {
  const change = db.prepare('SELECT * FROM ops_config_changes WHERE id=?').get(Number(req.params.id));
  if (!change) return err(res, 404, '配置变更记录不存在');
  if (SECRET_KEY_RE.test(change.key)) return err(res, 403, '密钥类配置只存掩码，不能通过本页回滚，请到对应设置页修改');
  const curRow = db.prepare('SELECT value FROM site_settings WHERE key=?').get(change.key);
  const curValue = curRow ? curRow.value : null;
  if (change.old_value == null) db.prepare('DELETE FROM site_settings WHERE key=?').run(change.key);
  else setSetting(change.key, change.old_value);
  const info = db.prepare(`INSERT INTO ops_config_changes(key, old_value, new_value, admin_id, created_at, note)
    VALUES (?,?,?,?,?,?)`).run(change.key, maskedSettingValue(change.key, curValue),
    change.old_value, req.admin.id, now(), 'rollback of change#' + change.id);
  audit(req, 'config_rollback', 'site_settings', 0, { key: change.key, change_id: change.id });
  recordRiskOp(req, 'config', 'config_rollback', 'site_settings:' + change.key, { change_id: change.id });
  ok(res, { id: change.id, key: change.key, restored_value: change.old_value,
    new_change_id: Number(info.lastInsertRowid) });
});
adminRouter.get('/config-changes/export', readOf('system'), (req, res) => {
  const rows = db.prepare(`SELECT c.*, COALESCE(u.username, u.account, '') AS admin_name
    FROM ops_config_changes c LEFT JOIN users u ON u.id=c.admin_id ORDER BY c.id DESC LIMIT 5000`).all();
  audit(req, 'config_changes_export', 'ops_config_change', 0, { rows: rows.length });
  sendCsv114(res, 'config-changes.csv', ['id', '配置键', '旧值', '新值', '操作人', '备注', '时间'],
    rows.map(r => [r.id, r.key, r.old_value, r.new_value, r.admin_name, r.note,
      new Date(r.created_at).toLocaleString('zh-CN')]));
});

/* ---- 操作回放回滚 /risk-ops/:id/rollback ---- */
adminRouter.post('/risk-ops/:id/rollback', needWrite('security', 'system'), (req, res) => {
  const raw = String(req.params.id || '');
  const m = raw.match(/^(risk|log)-(\d+)$/) || raw.match(/^(\d+)$/);
  if (!m) return err(res, 400, 'id 须为 risk-<id> 或 log-<id>');
  const source = m.length === 3 ? m[1] : 'risk';
  const sid = Number(m[m.length - 1]);
  const row = source === 'risk'
    ? db.prepare('SELECT * FROM ops_risk_ops WHERE id=?').get(sid)
    : (tableExists('admin_logs') ? db.prepare('SELECT * FROM admin_logs WHERE id=?').get(sid) : null);
  if (!row) return err(res, 404, '操作记录不存在');
  const detail = parseJson(row.detail, {});
  const action = String(row.action || '');
  // IP 封禁/解封可逆
  if ((action === 'ip_block' || action === 'ip_risk_block') && detail.ip) {
    const n = db.prepare("DELETE FROM ops_ip_rules WHERE ip_or_cidr=? AND action='block'").run(detail.ip).changes;
    try { ipRuleCache.at = 0; } catch {}
    audit(req, 'risk_op_rollback', 'ops_ip_rule', 0, { of: raw, ip: detail.ip, removed: Number(n) });
    recordRiskOp(req, 'risk', 'ip_unblock', 'ip:' + detail.ip, { ip: detail.ip, rollback_of: raw });
    return ok(res, { id: raw, rolled_back: true, detail: '已解除 IP ' + detail.ip + ' 的封禁（删除规则 ' + n + ' 条）' });
  }
  // 渠道开关可逆
  if (action === 'channel_toggle' && String(row.target || '').startsWith('channel:')) {
    const name = String(row.target).slice('channel:'.length);
    if (CHANNELS.includes(name) && detail.enabled != null) {
      setSetting('ops4_channel_' + name + '_enabled', detail.enabled ? '0' : '1');
      audit(req, 'risk_op_rollback', 'channel', 0, { of: raw, channel: name, enabled: !detail.enabled });
      return ok(res, { id: raw, rolled_back: true, detail: '渠道 ' + name + ' 已恢复为' + (detail.enabled ? '关闭' : '开启') });
    }
  }
  // 带 before/old_value 的配置类可逆
  const rb = detail.rollback && typeof detail.rollback === 'object' ? detail.rollback : null;
  const key = (rb && rb.key) || detail.key || detail.setting_key || '';
  const oldValue = rb && 'value' in rb ? rb.value
    : ('old_value' in detail ? detail.old_value : ('before' in detail && typeof detail.before !== 'object' ? detail.before : undefined));
  if (key && oldValue !== undefined && !SECRET_KEY_RE.test(key)) {
    if (oldValue == null) db.prepare('DELETE FROM site_settings WHERE key=?').run(key);
    else setSetting(key, String(oldValue));
    audit(req, 'risk_op_rollback', 'site_settings', 0, { of: raw, key });
    recordRiskOp(req, 'config', 'risk_op_rollback', 'site_settings:' + key, { rollback_of: raw });
    return ok(res, { id: raw, rolled_back: true, detail: '配置 ' + key + ' 已恢复为操作前的值' });
  }
  return err(res, 409, '该操作无可逆记录（detail 未保存操作前状态），不能自动回滚，请到对应功能页手动处理');
});

module.exports = { adminRouter, ipGuard, runAutomationTick, healthCheck, recordRiskOp, runHealthProbeTick, healthSettings }; /* fix1299 */
