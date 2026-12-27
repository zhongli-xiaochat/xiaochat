/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (v1.5.0) 后台运营增强三期 ops3：接口监控 / 错误日志中心 / 任务队列 /
   用户分层分群 / 注册渠道分析 / 黑灰名单池 / 设备风控台账 / 用户资产总览 /
   内容定时发布 / 热度人工干预 / 私信骚扰拦截 / 话题管理。
   挂载：adminRouter → /admin/api/ops3（主 admin 路由前，自带 adminAuth+权限位）；
   userRouter → /api（client-errors / device/report / topics，extras 全局 auth 前）；
   apiMonitor 中间件挂在全部 /api 路由之前做耗时/错误/高频统计。
   只加新表，不改旧表语义；金额对外「元」+ *Cents 原始分。 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

const now = () => Date.now();
const DAY = 86400000;
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) });
const err = (res, status, msg) => res.status(status).json({ code: status, msg });
const yuan = c => Math.round(Number(c || 0)) / 100;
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
const tableExists = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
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
function notifyUser(uid, title, content) {
  const text = title ? ('[' + title + '] ' + content) : String(content || '');
  try { db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,'text',?,?)").run(uid, text.slice(0, 1000), now()); } catch {}
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text.slice(0, 500), now()); } catch {}
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + uid).emit('broadcast', { text: '系统通知：' + text.slice(0, 200), at: now() });
  } catch {}
}
/* 定向推送（复用推送中心 push_records/push_targets 表 + 站内通知通道） */
function pushToUsers(uids, title, content, targetDesc, createdBy) {
  const ids = [...new Set((uids || []).map(Number).filter(x => x > 0))];
  let recordId = 0;
  try {
    const info = db.prepare(`INSERT INTO push_records(title, content, target_type, target_desc, sent_count, read_count, channel, created_by, created_at)
      VALUES (?,?, 'segment', ?, ?, 0, 'notice', ?, ?)`).run(title, content, targetDesc || '', ids.length, createdBy || 0, now());
    recordId = Number(info.lastInsertRowid);
    const ins = db.prepare('INSERT OR IGNORE INTO push_targets(record_id, user_id, read_at) VALUES (?,?,0)');
    ids.forEach(id => ins.run(recordId, id));
  } catch {}
  ids.forEach(id => notifyUser(id, title, content));
  return { record_id: recordId, sent: ids.length };
}

/* ================= 建表（只加不改） ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS api_stats (
  bucket INTEGER NOT NULL, route_key TEXT NOT NULL, method TEXT NOT NULL DEFAULT 'GET',
  count INTEGER NOT NULL DEFAULT 0, err_count INTEGER NOT NULL DEFAULT 0,
  slow_count INTEGER NOT NULL DEFAULT 0, total_ms INTEGER NOT NULL DEFAULT 0, max_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, route_key, method));
CREATE TABLE IF NOT EXISTS client_error_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, platform TEXT DEFAULT '',
  app_version TEXT DEFAULT '', device_model TEXT DEFAULT '', os_version TEXT DEFAULT '',
  error_type TEXT DEFAULT '', message TEXT DEFAULT '', stack TEXT DEFAULT '', page TEXT DEFAULT '',
  ua TEXT DEFAULT '', ip TEXT DEFAULT '', fingerprint TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_client_err_at ON client_error_logs(created_at, id);
CREATE INDEX IF NOT EXISTS idx_client_err_fp ON client_error_logs(fingerprint, created_at);
CREATE TABLE IF NOT EXISTS task_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT DEFAULT '', payload TEXT DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at INTEGER NOT NULL DEFAULT 0, last_error TEXT DEFAULT '', result TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER DEFAULT 0, finished_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_task_queue_status ON task_queue(status, run_at, id);
CREATE TABLE IF NOT EXISTS user_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, rules TEXT DEFAULT '{}',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS register_sources (
  user_id INTEGER PRIMARY KEY, channel TEXT NOT NULL DEFAULT 'unknown', detail TEXT DEFAULT '',
  invite_code TEXT DEFAULT '', ip TEXT DEFAULT '', ua TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_reg_src_channel ON register_sources(channel, created_at);
CREATE TABLE IF NOT EXISTS user_restrictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'gray',
  reason TEXT DEFAULT '', restrict_speak INTEGER NOT NULL DEFAULT 1, restrict_trade INTEGER NOT NULL DEFAULT 1,
  starts_at INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  released_by INTEGER DEFAULT 0, released_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_restrictions_user ON user_restrictions(user_id, status, id);
CREATE TABLE IF NOT EXISTS device_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, device_fp TEXT NOT NULL,
  device_model TEXT DEFAULT '', platform TEXT DEFAULT '', ua TEXT DEFAULT '', ip TEXT DEFAULT '',
  flags TEXT DEFAULT '', login_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
  UNIQUE(user_id, device_fp));
CREATE INDEX IF NOT EXISTS idx_device_fp ON device_bindings(device_fp, user_id);
CREATE TABLE IF NOT EXISTS scheduled_contents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT DEFAULT '', content TEXT DEFAULT '',
  payload TEXT DEFAULT '{}', publish_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  result_ref INTEGER DEFAULT 0, fail_reason TEXT DEFAULT '',
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, published_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_sched_contents ON scheduled_contents(status, publish_at, id);
CREATE TABLE IF NOT EXISTS heat_controls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, target_type TEXT NOT NULL, target_key TEXT NOT NULL,
  title TEXT DEFAULT '', action TEXT NOT NULL, weight INTEGER NOT NULL DEFAULT 0,
  orig_visibility TEXT DEFAULT '', starts_at INTEGER NOT NULL DEFAULT 0, ends_at INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  cancelled_by INTEGER DEFAULT 0, cancelled_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_heat_controls ON heat_controls(target_type, target_key, status);
CREATE TABLE IF NOT EXISTS heat_control_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, control_id INTEGER DEFAULT 0, admin_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS dm_spam_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL, window_start INTEGER NOT NULL,
  msg_count INTEGER NOT NULL DEFAULT 0, distinct_receivers INTEGER NOT NULL DEFAULT 0,
  sample TEXT DEFAULT '', rule TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL, handled_by INTEGER DEFAULT 0, handled_at INTEGER DEFAULT 0,
  UNIQUE(sender_id, window_start));
CREATE INDEX IF NOT EXISTS idx_dm_spam_status ON dm_spam_records(status, id);
CREATE TABLE IF NOT EXISTS topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT DEFAULT '',
  cover TEXT DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0, created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0);
`);

/* ================= 1. 接口监控 ================= */
const apiBuf = new Map();       // bucket|route|method -> 聚合
const floodMap = new Map();     // ip|route -> {minute,count,alerted}
function routeKeyOf(p) {
  return String(p || '').split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/:id').slice(0, 120);
}
function flushApiStats() {
  if (!apiBuf.size) return;
  const rows = [...apiBuf.entries()]; apiBuf.clear();
  try {
    const up = db.prepare(`INSERT INTO api_stats(bucket, route_key, method, count, err_count, slow_count, total_ms, max_ms)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(bucket, route_key, method) DO UPDATE SET
      count=count+excluded.count, err_count=err_count+excluded.err_count, slow_count=slow_count+excluded.slow_count,
      total_ms=total_ms+excluded.total_ms, max_ms=MAX(max_ms, excluded.max_ms)`);
    rows.forEach(([k, v]) => { const [bucket, route, method] = k.split('|'); up.run(Number(bucket), route, method, v.count, v.err, v.slow, v.totalMs, v.maxMs); });
  } catch {}
}
setInterval(flushApiStats, 10000).unref();
function apiMonitor(req, res, next) {
  const p = req.path || '';
  if (!p.startsWith('/api') && !p.startsWith('/admin/api')) return next();
  const route = routeKeyOf(p);
  /* 高频刷接口识别 + 自动限流（仅用户端 /api，后台不误伤管理员） */
  if (p.startsWith('/api/')) {
    const limit = Math.max(10, Number(getSetting('api_flood_per_min', '300')) || 300);
    const minute = Math.floor(now() / 60000);
    const fk = ((req.jwtPayload && req.jwtPayload.uid) ? 'u:' + req.jwtPayload.uid : 'ip:' + (req.ip || '')) + '|' + route; /* v1.23.19 已登录按 uid 防洪，共享 IP 不互相拖累 */
    let f = floodMap.get(fk);
    if (!f || f.minute !== minute) { f = { minute, count: 0, alerted: false }; floodMap.set(fk, f); }
    f.count++;
    if (f.count > limit) {
      if (!f.alerted) {
        f.alerted = true;
        try { require('../utils/exceptions').recordException('api_flood', new Error(`接口高频访问：${req.ip} 对 ${route} 一分钟内 ${f.count} 次（阈值 ${limit}）`), 'api-monitor'); } catch {}
      }
      if (getSetting('api_auto_throttle', '1') !== '0') {
        return res.status(429).json({ code: 429, msg: '请求过于频繁，请稍后再试' });
      }
    }
    if (floodMap.size > 5000) { for (const [k, v] of floodMap) if (v.minute < minute) floodMap.delete(k); }
  }
  const t0 = Date.now();
  res.on('finish', () => {
    try {
      const ms = Date.now() - t0;
      const bucket = Math.floor(t0 / 60000) * 60000;
      const k = bucket + '|' + route + '|' + req.method;
      let v = apiBuf.get(k);
      if (!v) { v = { count: 0, err: 0, slow: 0, totalMs: 0, maxMs: 0 }; apiBuf.set(k, v); }
      v.count++; v.totalMs += ms; if (ms > v.maxMs) v.maxMs = ms;
      if (res.statusCode >= 500) v.err++;
      if (ms >= (Number(getSetting('api_slow_ms', '1000')) || 1000)) v.slow++;
    } catch {}
  });
  next();
}

/* ================= 6. 黑灰名单（核心逻辑，前台挂钩共用） ================= */
function activeRestrictions(uid) {
  try {
    return db.prepare(`SELECT * FROM user_restrictions WHERE user_id=? AND status='active'
      AND (starts_at=0 OR starts_at<=?) AND (expires_at=0 OR expires_at>?) ORDER BY id DESC`).all(uid, now(), now());
  } catch { return []; }
}
function restrictionBlock(uid, kind) { // kind: speak | trade
  const rows = activeRestrictions(uid);
  for (const r of rows) {
    if (r.kind === 'black') return r;
    if (kind === 'speak' && r.restrict_speak) return r;
    if (kind === 'trade' && r.restrict_trade) return r;
  }
  return null;
}
function applyRestriction(userId, kind, reason, opts = {}) {
  const hours = Number(opts.hours || 0);
  const expires = opts.expires_at ? Number(opts.expires_at) : (hours > 0 ? now() + hours * 3600000 : 0);
  const info = db.prepare(`INSERT INTO user_restrictions(user_id, kind, reason, restrict_speak, restrict_trade, starts_at, expires_at, status, created_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(userId, kind, String(reason || '').slice(0, 300),
    opts.restrict_speak === false ? 0 : 1, opts.restrict_trade === false ? 0 : 1,
    now(), expires, 'active', opts.created_by || 0, now());
  if (kind === 'black') {
    try { db.prepare("UPDATE users SET status='banned', banned_until=?, banned_reason=? WHERE id=? AND role NOT IN ('owner')")
      .run(expires, String(reason || '').slice(0, 200), userId); } catch {}
  }
  return Number(info.lastInsertRowid);
}
function releaseRestriction(id, adminId, auto) {
  const r = db.prepare('SELECT * FROM user_restrictions WHERE id=?').get(id);
  if (!r || r.status !== 'active') return false;
  db.prepare("UPDATE user_restrictions SET status=?, released_by=?, released_at=? WHERE id=?")
    .run(auto ? 'expired' : 'released', adminId || 0, now(), id);
  if (r.kind === 'black' && !activeRestrictions(r.user_id).some(x => x.kind === 'black')) {
    try { db.prepare("UPDATE users SET status='active', banned_until=0 WHERE id=? AND status='banned'").run(r.user_id); } catch {}
  }
  return true;
}
function expireRestrictions() {
  let n = 0;
  try {
    db.prepare("SELECT id FROM user_restrictions WHERE status='active' AND expires_at>0 AND expires_at<=?").all(now())
      .forEach(r => { if (releaseRestriction(r.id, 0, true)) n++; });
  } catch {}
  return n;
}

/* ================= 4. 用户分层 & 分群 ================= */
function userFeatureRows() {
  return db.prepare(`
    SELECT u.id, u.account, u.username, u.role, u.status, u.vip_level, u.risk_score, u.credit_score,
      u.created_at, u.last_active_at,
      COALESCE((SELECT -SUM(amount_cents) FROM wallet_txns w WHERE w.user_id=u.id AND w.amount_cents<0),0) AS spend_cents,
      COALESCE((SELECT balance_cents FROM wallets WHERE user_id=u.id),0) AS balance_cents,
      EXISTS(SELECT 1 FROM loans l WHERE l.user_id=u.id AND l.status NOT IN ('repaid','closed','done','cancelled')) AS has_loan,
      EXISTS(SELECT 1 FROM stock_holdings s WHERE s.user_id=u.id AND s.shares>0) AS has_stock
    FROM users u WHERE u.role NOT IN ('owner')`).all();
}
function matchRules(u, rules, tagSet) {
  const t = now();
  if (rules.active_within_days != null && !(u.last_active_at >= t - rules.active_within_days * DAY)) return false;
  if (rules.inactive_days != null && !(u.last_active_at < t - rules.inactive_days * DAY)) return false;
  if (rules.spend_min_yuan != null && !(u.spend_cents >= rules.spend_min_yuan * 100)) return false;
  if (rules.spend_max_yuan != null && !(u.spend_cents <= rules.spend_max_yuan * 100)) return false;
  if (rules.risk_min != null && !(u.risk_score >= rules.risk_min)) return false;
  if (rules.risk_max != null && !(u.risk_score <= rules.risk_max)) return false;
  if (rules.registered_within_days != null && !(u.created_at >= t - rules.registered_within_days * DAY)) return false;
  if (rules.registered_before_days != null && !(u.created_at < t - rules.registered_before_days * DAY)) return false;
  if (rules.has_loan != null && !!u.has_loan !== !!rules.has_loan) return false;
  if (rules.has_stock != null && !!u.has_stock !== !!rules.has_stock) return false;
  if (rules.vip_min != null && !(u.vip_level >= rules.vip_min)) return false;
  if (rules.tag && !(tagSet && tagSet.has(u.id + '|' + rules.tag))) return false;
  return true;
}
function segmentMembers(rules) {
  const rows = userFeatureRows();
  let tagSet = null;
  if (rules && rules.tag) {
    tagSet = new Set(db.prepare('SELECT user_id, tag FROM user_tags WHERE tag=?').all(rules.tag).map(r => r.user_id + '|' + r.tag));
  }
  return rows.filter(u => matchRules(u, rules || {}, tagSet));
}
function autoTagsFor(u) {
  const t = now(), tags = [];
  const ageDays = (t - u.created_at) / DAY, idleDays = (t - (u.last_active_at || u.created_at)) / DAY;
  if (ageDays <= 7) tags.push('新用户'); else if (ageDays >= 180) tags.push('老用户');
  if (idleDays <= 1) tags.push('高活跃'); else if (idleDays > 30) tags.push('流失风险'); else if (idleDays >= 7) tags.push('沉睡用户');
  if (u.spend_cents >= 100000) tags.push('高消费');
  if (u.has_loan) tags.push('借贷用户');
  if (u.has_stock) tags.push('炒股用户');
  if (u.risk_score >= 60) tags.push('高风险');
  if (u.vip_level >= 1) tags.push('VIP用户');
  return tags;
}
function refreshAutoTags() {
  const rows = userFeatureRows();
  db.prepare("DELETE FROM user_tags WHERE source='segment'").run();
  const ins = db.prepare("INSERT OR IGNORE INTO user_tags(user_id, tag, source, score, created_by, created_at) VALUES (?,?,'segment',0,0,?)");
  let n = 0;
  rows.forEach(u => autoTagsFor(u).forEach(tag => { ins.run(u.id, tag, now()); n++; }));
  return { users: rows.length, tags: n };
}

/* ================= 5. 注册渠道 ================= */
const CHANNELS = { invite: '邀请码', web: '网页注册', apk: 'APK注册', qr: '扫码注册', email: '邮箱注册', unknown: '未标记' };
function recordRegisterSource(uid, req) {
  try {
    const b = (req && req.body) || {};
    let channel = String(b.channel || b.source || '').toLowerCase();
    const inviteCode = String(b.invite_code || b.inviteCode || '').slice(0, 60);
    if (!CHANNELS[channel]) {
      if (inviteCode) channel = 'invite';
      else if (b.email) channel = 'email';
      else if (/xiaochat|android.*wv|; wv\)/i.test(String(req.headers['user-agent'] || ''))) channel = 'apk';
      else channel = 'web';
    }
    db.prepare(`INSERT OR IGNORE INTO register_sources(user_id, channel, detail, invite_code, ip, ua, created_at)
      VALUES (?,?,?,?,?,?,?)`).run(uid, channel, String(b.channel_detail || '').slice(0, 120), inviteCode,
      req.ip || '', String(req.headers['user-agent'] || '').slice(0, 300), now());
  } catch {}
}

/* ================= 7. 设备风控 ================= */
function deviceFlags(model, ua, clientFlags) {
  const flags = new Set(String(clientFlags || '').split(',').map(s => s.trim()).filter(Boolean));
  const s = (String(model || '') + ' ' + String(ua || '')).toLowerCase();
  if (/emulator|sdk_gphone|generic.*android|android sdk|vbox|genymotion|bluestacks|nox|ldplayer|mumu/.test(s)) flags.add('疑似模拟器');
  if (/headless|webdriver|phantom/.test(s)) flags.add('疑似自动化环境');
  return [...flags].slice(0, 6).join(',');
}
function recordDevice(uid, req, body = {}) {
  try {
    const ua = String(req.headers['user-agent'] || '').slice(0, 300);
    const fp = String(body.device_fp || '').slice(0, 80) ||
      crypto.createHash('sha256').update(ua + '|' + (req.ip || '')).digest('hex').slice(0, 32);
    const model = String(body.device_model || '').slice(0, 80);
    const platform = String(body.platform || (/android/i.test(ua) ? 'android' : /iphone|ipad/i.test(ua) ? 'ios' : 'web')).slice(0, 30);
    const flags = deviceFlags(model, ua, body.flags);
    db.prepare(`INSERT INTO device_bindings(user_id, device_fp, device_model, platform, ua, ip, flags, login_count, first_seen_at, last_seen_at)
      VALUES (?,?,?,?,?,?,?,1,?,?) ON CONFLICT(user_id, device_fp) DO UPDATE SET
      device_model=CASE WHEN excluded.device_model<>'' THEN excluded.device_model ELSE device_model END,
      platform=excluded.platform, ua=excluded.ua, ip=excluded.ip,
      flags=CASE WHEN excluded.flags<>'' THEN excluded.flags ELSE flags END,
      login_count=login_count+1, last_seen_at=excluded.last_seen_at`)
      .run(uid, fp, model, platform, ua, req.ip || '', flags, now(), now());
    const cnt = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM device_bindings WHERE device_fp=?').get(fp).c;
    const threshold = Math.max(2, Number(getSetting('device_multi_account_alert', '3')) || 3);
    if (cnt >= threshold) {
      try { require('../utils/exceptions').recordException('device_multi_account',
        new Error(`同一设备绑定 ${cnt} 个账号（指纹 ${fp.slice(0, 12)}…），疑似批量注册/多开`), 'device-risk'); } catch {}
    }
    return { device_fp: fp, accounts: cnt, flags };
  } catch { return null; }
}

/* ================= 9. 内容定时发布 ================= */
function publishScheduled(row) {
const payload = safeObj(row.payload);
let ref = 0;
if (row.kind === 'moment') {
const uid = Number(payload.user_id || row.created_by || 0);
if (!uid) throw new Error('动态缺少发布账号');
const info = db.prepare(`INSERT INTO moments(user_id, content, title, tags, images, videos, visibility, anonymous, created_at, channel)
VALUES (?,?,?,?, '[]', '[]', 'public', 0,?,?)`)
.run(uid, row.content, row.title || '', JSON.stringify(payload.tags || []), now(), payload.channel || null);
ref = Number(info.lastInsertRowid);
} else if (row.kind === 'announcement' || row.kind === 'checkin') {
const text = row.kind === 'checkin'
? ('' + (row.title || '') + (row.content? '\n' + row.content: ''))
: ((row.title? row.title + '\n': '') + row.content);
const info = db.prepare('INSERT INTO announcements(content, created_by, created_at, pinned_top) VALUES (?,?,?,?)')
.run(text.slice(0, 2000), row.created_by || 0, now(), payload.pinned? 1: 0);
ref = Number(info.lastInsertRowid);
} else if (row.kind === 'hot') {
const info = db.prepare('INSERT INTO news_posts(title, body, kind, created_by, pinned, created_at) VALUES (?,?,?,?,?,?)')
.run(row.title || '资讯', row.content, payload.news_kind || 'news', row.created_by || 0, payload.pinned? 1: 0, now());
ref = Number(info.lastInsertRowid);
try { db.prepare('INSERT INTO hot_events(user_id, kind, target_key, title, action, created_at) VALUES (0,?,?,?,?,?)')
.run('news', 'news:' + ref, row.title || '资讯', 'view', now());} catch {}
} else throw new Error('未知定时内容类型 ' + row.kind);
db.prepare("UPDATE scheduled_contents SET status='published', result_ref=?, published_at=? WHERE id=?").run(ref, now(), row.id);
return ref;
}
function runDueScheduled() {
let done = 0, failed = 0;
try {
db.prepare("SELECT * FROM scheduled_contents WHERE status='pending' AND publish_at<=? ORDER BY publish_at LIMIT 50").all(now())
.forEach(row => {
try { publishScheduled(row); done++;}
catch (e) {
failed++;
db.prepare("UPDATE scheduled_contents SET status='failed', fail_reason=? WHERE id=?").run(String(e.message || e).slice(0, 300), row.id);
}
});
} catch {}
return { done, failed};
}

/* ================= 11. 私信骚扰识别 ================= */
function scanDmSpam(windowMs) {
const win = windowMs || 3600000;
const since = now() - win;
const minMsgs = Math.max(5, Number(getSetting('dm_spam_msgs_per_hour', '50')) || 50);
const minRecv = Math.max(2, Number(getSetting('dm_spam_receivers', '10')) || 10);
const windowStart = Math.floor(since / win) * win;
let added = 0;
try {
const rows = db.prepare(`SELECT from_id, COUNT(*) c, COUNT(DISTINCT to_id) receivers,
(SELECT content FROM messages m2 WHERE m2.from_id=m.from_id AND m2.created_at>=? ORDER BY m2.id DESC LIMIT 1) sample
FROM messages m WHERE m.created_at>=? AND m.from_id>0 GROUP BY m.from_id
HAVING c>=? AND receivers>=?`).all(since, since, minMsgs, minRecv);
const ins = db.prepare(`INSERT OR IGNORE INTO dm_spam_records(sender_id, window_start, msg_count, distinct_receivers, sample, rule, status, created_at)
VALUES (?,?,?,?,?,?,'pending',?)`);
rows.forEach(r => {
const info = ins.run(r.from_id, windowStart, r.c, r.receivers, String(r.sample || '').slice(0, 200),
`1小时内私信 ${r.c} 条 / ${r.receivers} 人（阈值 ${minMsgs} 条/${minRecv} 人）`, now());
if (info.changes) added++;
});
} catch {}
return added;
}

/* ================= 3. 任务队列 ================= */
function enqueueTask(kind, title, payload, opts = {}) {
const info = db.prepare(`INSERT INTO task_queue(kind, title, payload, status, max_attempts, run_at, created_by, created_at, updated_at)
VALUES (?,?,?,'pending',?,?,?,?,?)`).run(kind, title || kind, JSON.stringify(payload || {}),
Math.max(1, Number(opts.max_attempts || 3)), Number(opts.run_at || now()), opts.created_by || 0, now(), now());
return Number(info.lastInsertRowid);
}
const taskHandlers = {
push_notice(payload, task) {
const ids = payload.user_ids && payload.user_ids.length? payload.user_ids
: db.prepare("SELECT id FROM users WHERE role NOT IN ('owner')").all().map(r => r.id);
const r = pushToUsers(ids, payload.title || '通知', payload.content || '', payload.target_desc || '任务队列推送', task.created_by);
return '已推送 ' + r.sent + ' 人（记录 #' + r.record_id + '）';
},
export_users(payload) {
const dir = path.join(__dirname, '..', '..', 'data', 'exports');
fs.mkdirSync(dir, { recursive: true});
const rows = db.prepare('SELECT id, account, username, role, status, vip_level, risk_score, created_at, last_active_at FROM users ORDER BY id').all();
const csv = 'id,account,username,role,status,vip_level,risk_score,created_at,last_active_at\n' +
rows.map(r => [r.id, r.account, '"' + String(r.username || '').replace(/"/g, '""') + '"', r.role, r.status, r.vip_level, r.risk_score, r.created_at, r.last_active_at].join(',')).join('\n');
const file = 'users-export-' + Date.now() + '.csv';
fs.writeFileSync(path.join(dir, file), '﻿' + csv);
return '导出 ' + rows.length + ' 位用户到 data/exports/' + file;
},
scheduled_publish() {
const r = runDueScheduled();
return '定时内容发布 ' + r.done + ' 条，失败 ' + r.failed + ' 条';
},
dm_spam_scan() { return '私信骚扰扫描新增记录 ' + scanDmSpam() + ' 条';},
refresh_tags() { const r = refreshAutoTags(); return '分层标签刷新：' + r.users + ' 位用户 / ' + r.tags + ' 个标签';},
expire_restrictions() { return '到期自动解封/释放 ' + expireRestrictions() + ' 条';},
};
function runTask(task) {
db.prepare("UPDATE task_queue SET status='running', attempts=attempts+1, started_at=?, updated_at=? WHERE id=?").run(now(), now(), task.id);
try {
const handler = taskHandlers[task.kind];
if (!handler) throw new Error('未知任务类型 ' + task.kind);
const result = handler(JSON.parse(task.payload || '{}'), task) || '完成';
db.prepare("UPDATE task_queue SET status='done', result=?, last_error='', finished_at=?, updated_at=? WHERE id=?")
.run(String(result).slice(0, 500), now(), now(), task.id);
return true;
} catch (e) {
const attempts = (task.attempts || 0) + 1;
const retry = attempts < (task.max_attempts || 3);
db.prepare('UPDATE task_queue SET status=?, last_error=?, run_at=?, finished_at=?, updated_at=? WHERE id=?')
.run(retry? 'pending': 'failed', String(e.message || e).slice(0, 500),
retry? now() + attempts * 60000: task.run_at, retry? 0: now(), now(), task.id);
return false;
}
}
function runDueTasks(limit = 10) {
let done = 0, failed = 0;
try {
db.prepare("SELECT * FROM task_queue WHERE status='pending' AND run_at<=? ORDER BY run_at, id LIMIT?").all(now(), limit)
.forEach(t => { if (runTask(t)) done++; else failed++;});
} catch {}
return { done, failed};
}
let lastHourly = 0;
function tick() {
try { runDueTasks(10);} catch {}
try { runDueScheduled();} catch {}
try { expireRestrictions();} catch {}
if (now() - lastHourly > 3600000) {
lastHourly = now();
try { scanDmSpam();} catch {}
try { flushApiStats(); db.prepare('DELETE FROM api_stats WHERE bucket<?').run(now() - 30 * DAY);} catch {}
}
}
setInterval(tick, 5000).unref();
setTimeout(tick, 3000).unref();

/* ================= 后台接口 ================= */
const adminRouter = express.Router();
adminRouter.use(adminAuth);

/* ---- 1. 接口监控 ---- */
adminRouter.get('/apimon/overview', readOf('system'), (req, res) => {
  flushApiStats();
  const hours = Math.min(24 * 30, Math.max(1, Number(req.query.hours || 24)));
  const since = now() - hours * 3600000;
  const total = db.prepare(`SELECT COALESCE(SUM(count),0) count, COALESCE(SUM(err_count),0) err,
    COALESCE(SUM(slow_count),0) slow, COALESCE(SUM(total_ms),0) total_ms, COALESCE(MAX(max_ms),0) max_ms
    FROM api_stats WHERE bucket>=?`).get(since);
  const routes = db.prepare(`SELECT route_key, method, SUM(count) count, SUM(err_count) err_count,
      SUM(slow_count) slow_count, SUM(total_ms) total_ms, MAX(max_ms) max_ms
    FROM api_stats WHERE bucket>=? GROUP BY route_key, method ORDER BY count DESC LIMIT 50`).all(since)
    .map(r => ({ ...r, avg_ms: r.count ? Math.round(r.total_ms / r.count) : 0, err_rate: r.count ? +(r.err_count / r.count * 100).toFixed(2) : 0 }));
  const trend = db.prepare(`SELECT bucket, SUM(count) count, SUM(err_count) err_count FROM api_stats
    WHERE bucket>=? GROUP BY bucket ORDER BY bucket`).all(now() - 60 * 60000);
  let floods = [];
  try {
    floods = db.prepare("SELECT id, message, count, last_at, status FROM system_exceptions WHERE type='api_flood' ORDER BY last_at DESC LIMIT 20").all();
  } catch {}
  ok(res, {
    hours, total: { ...total, avg_ms: total.count ? Math.round(total.total_ms / total.count) : 0,
      err_rate: total.count ? +(total.err_count / total.count * 100).toFixed(2) : 0 },
    routes, trend, floods,
    settings: {
      api_flood_per_min: Number(getSetting('api_flood_per_min', '300')),
      api_slow_ms: Number(getSetting('api_slow_ms', '1000')),
      api_auto_throttle: getSetting('api_auto_throttle', '1') !== '0',
    },
  });
});
adminRouter.post('/apimon/settings', needWrite('system'), (req, res) => {
  const b = req.body || {};
  if (b.api_flood_per_min != null) setSetting('api_flood_per_min', Math.max(10, Number(b.api_flood_per_min) || 300));
  if (b.api_slow_ms != null) setSetting('api_slow_ms', Math.max(50, Number(b.api_slow_ms) || 1000));
  if (b.api_auto_throttle != null) setSetting('api_auto_throttle', b.api_auto_throttle ? '1' : '0');
  audit(req, 'apimon_settings', 'system', 0, b);
  ok(res, { saved: true });
});

/* ---- 2. 错误日志中心 ---- */
adminRouter.get('/client-errors', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.platform) { where.push('e.platform=?'); args.push(req.query.platform); }
  if (req.query.app_version) { where.push('e.app_version=?'); args.push(req.query.app_version); }
  if (req.query.error_type) { where.push('e.error_type=?'); args.push(req.query.error_type); }
  if (req.query.keyword) { where.push('(e.message LIKE ? OR e.device_model LIKE ?)'); args.push('%' + req.query.keyword + '%', '%' + req.query.keyword + '%'); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM client_error_logs e ${w}`).get(...args).c;
  const items = db.prepare(`SELECT e.*, u.account, u.username FROM client_error_logs e
    LEFT JOIN users u ON u.id=e.user_id ${w} ORDER BY e.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  const byVersion = db.prepare(`SELECT app_version, COUNT(*) c FROM client_error_logs GROUP BY app_version ORDER BY c DESC LIMIT 10`).all();
  const byModel = db.prepare(`SELECT device_model, COUNT(*) c FROM client_error_logs WHERE device_model<>'' GROUP BY device_model ORDER BY c DESC LIMIT 10`).all();
  const byType = db.prepare(`SELECT error_type, COUNT(*) c FROM client_error_logs GROUP BY error_type ORDER BY c DESC LIMIT 10`).all();
  const topFp = db.prepare(`SELECT fingerprint, MAX(message) message, COUNT(*) c, MAX(created_at) last_at
    FROM client_error_logs GROUP BY fingerprint ORDER BY c DESC LIMIT 10`).all();
  ok(res, { items, total, page, size, by_version: byVersion, by_model: byModel, by_type: byType, top_fingerprints: topFp });
});
adminRouter.post('/client-errors/clean', needWrite('system'), (req, res) => {
  const days = Math.max(1, Number((req.body || {}).days || 30));
  const info = db.prepare('DELETE FROM client_error_logs WHERE created_at<?').run(now() - days * DAY);
  audit(req, 'client_errors_clean', 'system', 0, { days, deleted: info.changes });
  ok(res, { deleted: info.changes });
});

/* ---- 3. 任务队列 ---- */
adminRouter.get('/tasks', readOf('system'), (req, res) => {
  const { page, size } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.status) { where.push('status=?'); args.push(req.query.status); }
  if (req.query.kind) { where.push('kind=?'); args.push(req.query.kind); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM task_queue ${w}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM task_queue ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size);
  const counts = {};
  db.prepare('SELECT status, COUNT(*) c FROM task_queue GROUP BY status').all().forEach(r => { counts[r.status] = r.c; });
  ok(res, { items, total, page, size, counts, kinds: Object.keys(taskHandlers) });
});
adminRouter.post('/tasks', needWrite('system'), (req, res) => {
  const b = req.body || {};
  if (!taskHandlers[b.kind]) return err(res, 400, '未知任务类型');
  const id = enqueueTask(b.kind, b.title || b.kind, b.payload || {}, { created_by: req.admin.id, run_at: b.run_at || now() });
  audit(req, 'task_create', 'task', id, { kind: b.kind });
  ok(res, { id });
});
adminRouter.post('/tasks/:id/retry', needWrite('system'), (req, res) => {
  const t = db.prepare('SELECT * FROM task_queue WHERE id=?').get(req.params.id);
  if (!t) return err(res, 404, '任务不存在');
  if (t.status === 'running') return err(res, 400, '任务执行中');
  db.prepare("UPDATE task_queue SET status='pending', attempts=0, run_at=?, last_error='', updated_at=? WHERE id=?").run(now(), now(), t.id);
  const r = runDueTasks(10);
  audit(req, 'task_retry', 'task', t.id, r);
  ok(res, { retried: true, ...r, task: db.prepare('SELECT * FROM task_queue WHERE id=?').get(t.id) });
});
adminRouter.post('/tasks/:id/cancel', needWrite('system'), (req, res) => {
  const t = db.prepare('SELECT * FROM task_queue WHERE id=?').get(req.params.id);
  if (!t) return err(res, 404, '任务不存在');
  if (t.status === 'running') return err(res, 400, '任务执行中，无法终止');
  db.prepare("UPDATE task_queue SET status='cancelled', updated_at=? WHERE id=?").run(now(), t.id);
  audit(req, 'task_cancel', 'task', t.id, {});
  ok(res, { cancelled: true });
});
adminRouter.post('/tasks/run-due', needWrite('system'), (req, res) => ok(res, runDueTasks(20)));

/* ---- 4. 用户分层 & 分群 ---- */
function cleanRules(b) {
  const r = {};
  ['active_within_days', 'inactive_days', 'spend_min_yuan', 'spend_max_yuan', 'risk_min', 'risk_max',
   'registered_within_days', 'registered_before_days', 'vip_min'].forEach(k => {
    if (b && b[k] != null && b[k] !== '') r[k] = Number(b[k]);
  });
  if (b && b.has_loan != null && b.has_loan !== '') r.has_loan = !!b.has_loan;
  if (b && b.has_stock != null && b.has_stock !== '') r.has_stock = !!b.has_stock;
  if (b && b.tag) r.tag = String(b.tag).slice(0, 40);
  return r;
}
adminRouter.get('/segments', readOf('users'), (req, res) => {
  const list = db.prepare('SELECT * FROM user_segments ORDER BY id DESC').all().map(s => {
    const rules = JSON.parse(s.rules || '{}');
    return { ...s, rules, member_count: segmentMembers(rules).length };
  });
  const tagCounts = db.prepare(`SELECT tag, source, COUNT(*) c FROM user_tags GROUP BY tag, source ORDER BY c DESC LIMIT 40`).all();
  ok(res, { items: list, tag_counts: tagCounts });
});
adminRouter.post('/segments/preview', readOf('users'), (req, res) => {
  const members = segmentMembers(cleanRules(req.body || {}));
  ok(res, { count: members.length, sample: members.slice(0, 20).map(u => ({ id: u.id, account: u.account, username: u.username })) });
});
adminRouter.post('/segments', needWrite('users'), (req, res) => {
  const b = req.body || {};
  if (!String(b.name || '').trim()) return err(res, 400, '分群名称必填');
  const rules = cleanRules(b.rules || b);
  const info = db.prepare('INSERT INTO user_segments(name, rules, created_by, created_at, updated_at) VALUES (?,?,?,?,?)')
    .run(String(b.name).trim().slice(0, 60), JSON.stringify(rules), req.admin.id, now(), now());
  audit(req, 'segment_create', 'segment', Number(info.lastInsertRowid), { name: b.name, rules });
  ok(res, { id: Number(info.lastInsertRowid), member_count: segmentMembers(rules).length });
});
adminRouter.put('/segments/:id', needWrite('users'), (req, res) => {
  const s = db.prepare('SELECT * FROM user_segments WHERE id=?').get(req.params.id);
  if (!s) return err(res, 404, '分群不存在');
  const b = req.body || {};
  const rules = cleanRules(b.rules || b);
  db.prepare('UPDATE user_segments SET name=?, rules=?, updated_at=? WHERE id=?')
    .run(String(b.name || s.name).slice(0, 60), JSON.stringify(rules), now(), s.id);
  audit(req, 'segment_update', 'segment', s.id, { rules });
  ok(res, { saved: true, member_count: segmentMembers(rules).length });
});
adminRouter.delete('/segments/:id', needWrite('users'), (req, res) => {
  db.prepare('DELETE FROM user_segments WHERE id=?').run(req.params.id);
  audit(req, 'segment_delete', 'segment', Number(req.params.id), {});
  ok(res, { deleted: true });
});
adminRouter.get('/segments/:id/members', readOf('users'), (req, res) => {
  const s = db.prepare('SELECT * FROM user_segments WHERE id=?').get(req.params.id);
  if (!s) return err(res, 404, '分群不存在');
  const { page, size } = pageOf(req, 30);
  const members = segmentMembers(JSON.parse(s.rules || '{}'));
  ok(res, { total: members.length, page, size, items: members.slice((page - 1) * size, page * size)
    .map(u => ({ ...u, spend_yuan: yuan(u.spend_cents), balance_yuan: yuan(u.balance_cents) })) });
});
adminRouter.post('/segments/:id/action', needWrite('users', 'announce'), (req, res) => {
  const s = db.prepare('SELECT * FROM user_segments WHERE id=?').get(req.params.id);
  if (!s) return err(res, 404, '分群不存在');
  const b = req.body || {};
  const members = segmentMembers(JSON.parse(s.rules || '{}'));
  const ids = members.map(u => u.id);
  if (b.action === 'push' || b.action === 'announce') {
    if (!String(b.title || '').trim() || !String(b.content || '').trim()) return err(res, 400, '标题和内容必填');
    const r = pushToUsers(ids, String(b.title).slice(0, 80), String(b.content).slice(0, 1000),
      '分群「' + s.name + '」' + (b.action === 'announce' ? '定向公告' : '定向推送'), req.admin.id);
    audit(req, 'segment_' + b.action, 'segment', s.id, { sent: r.sent, title: b.title });
    return ok(res, r);
  }
  if (b.action === 'restrict') {
    const kind = b.kind === 'black' ? 'black' : 'gray';
    let n = 0;
    ids.forEach(uid => { applyRestriction(uid, kind, b.reason || ('分群「' + s.name + '」定向限制'),
      { hours: b.hours, created_by: req.admin.id, restrict_speak: b.restrict_speak !== false, restrict_trade: b.restrict_trade !== false }); n++; });
    audit(req, 'segment_restrict', 'segment', s.id, { kind, count: n, reason: b.reason });
    return ok(res, { restricted: n, kind });
  }
  return err(res, 400, '未知操作');
});
adminRouter.post('/segments/refresh-tags', needWrite('users'), (req, res) => {
  const r = refreshAutoTags();
  audit(req, 'segment_refresh_tags', 'segment', 0, r);
  ok(res, r);
});

/* ---- 5. 注册渠道分析 ---- */
adminRouter.get('/channels', readOf('announce'), (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days || 30)));
  const since = now() - days * DAY;
  const rows = db.prepare(`
    SELECT COALESCE(rs.channel,'unknown') channel, COUNT(*) reg_count,
      SUM(CASE WHEN EXISTS(SELECT 1 FROM messages m WHERE m.from_id=u.id) OR EXISTS(SELECT 1 FROM moments mo WHERE mo.user_id=u.id) THEN 1 ELSE 0 END) activated,
      SUM(CASE WHEN u.last_active_at - u.created_at >= 7*86400000 THEN 1 ELSE 0 END) retained7,
      SUM(CASE WHEN EXISTS(SELECT 1 FROM wallet_txns w WHERE w.user_id=u.id AND w.amount_cents<0 AND w.type NOT IN ('transfer_out')) THEN 1 ELSE 0 END) spenders
    FROM users u LEFT JOIN register_sources rs ON rs.user_id=u.id
    WHERE u.created_at>=? AND u.role NOT IN ('owner') GROUP BY channel`).all(since)
    .map(r => ({ ...r, channel_name: CHANNELS[r.channel] || r.channel,
      activation_rate: r.reg_count ? +(r.activated / r.reg_count * 100).toFixed(1) : 0,
      retention7_rate: r.reg_count ? +(r.retained7 / r.reg_count * 100).toFixed(1) : 0 }));
  const trend = db.prepare(`SELECT date(u.created_at/1000,'unixepoch','localtime') day,
      COALESCE(rs.channel,'unknown') channel, COUNT(*) c
    FROM users u LEFT JOIN register_sources rs ON rs.user_id=u.id
    WHERE u.created_at>=? GROUP BY day, channel ORDER BY day`).all(now() - 14 * DAY);
  const inviteTop = db.prepare(`SELECT invite_code, COUNT(*) c FROM register_sources
    WHERE channel='invite' AND invite_code<>'' GROUP BY invite_code ORDER BY c DESC LIMIT 10`).all();
  ok(res, { days, items: rows, trend, invite_top: inviteTop, channels: CHANNELS });
});

/* ---- 6. 黑灰名单池 ---- */
adminRouter.get('/restrictions', readOf('security'), (req, res) => {
  expireRestrictions();
  const { page, size } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.kind) { where.push('r.kind=?'); args.push(req.query.kind); }
  if (req.query.status) { where.push('r.status=?'); args.push(req.query.status); }
  if (req.query.keyword) { where.push('(u.account LIKE ? OR u.username LIKE ? OR r.user_id=?)');
    args.push('%' + req.query.keyword + '%', '%' + req.query.keyword + '%', Number(req.query.keyword) || -1); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM user_restrictions r LEFT JOIN users u ON u.id=r.user_id ${w}`).get(...args).c;
  const items = db.prepare(`SELECT r.*, u.account, u.username, u.status AS user_status
    FROM user_restrictions r LEFT JOIN users u ON u.id=r.user_id ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  const counts = {};
  db.prepare("SELECT kind, COUNT(*) c FROM user_restrictions WHERE status='active' GROUP BY kind").all()
    .forEach(r => { counts[r.kind] = r.c; });
  ok(res, { items, total, page, size, counts });
});
adminRouter.post('/restrictions', needWrite('security', 'users'), (req, res) => {
  const b = req.body || {};
  let uid = Number(b.user_id || 0);
  if (!uid && b.account) { const u = db.prepare('SELECT id FROM users WHERE account=?').get(String(b.account)); uid = u ? u.id : 0; }
  if (!uid) return err(res, 400, '用户不存在');
  const target = db.prepare('SELECT id, role FROM users WHERE id=?').get(uid);
  if (!target) return err(res, 404, '用户不存在');
  if (isOwner(target)) return err(res, 403, '不能限制站长账号');
  const kind = b.kind === 'black' ? 'black' : 'gray';
  const id = applyRestriction(uid, kind, b.reason, { hours: b.hours, created_by: req.admin.id,
    restrict_speak: b.restrict_speak !== false, restrict_trade: b.restrict_trade !== false });
  audit(req, 'restriction_add', 'user', uid, { kind, reason: b.reason, hours: b.hours });
  notifyUser(uid, '账号限制通知', kind === 'black' ? '你的账号已被封禁' + (b.reason ? '：' + b.reason : '')
    : '你的账号已被限制部分功能' + (b.reason ? '：' + b.reason : ''));
  ok(res, { id });
});
adminRouter.post('/restrictions/:id/release', needWrite('security', 'users'), (req, res) => {
  if (!releaseRestriction(Number(req.params.id), req.admin.id, false)) return err(res, 404, '记录不存在或已释放');
  audit(req, 'restriction_release', 'restriction', Number(req.params.id), {});
  ok(res, { released: true });
});

/* ---- 7. 设备风控台账 ---- */
adminRouter.get('/devices', readOf('security'), (req, res) => {
  const { page, size } = pageOf(req, 30);
  const threshold = Math.max(2, Number(getSetting('device_multi_account_alert', '3')) || 3);
  const onlyMulti = req.query.multi === '1';
  const having = onlyMulti ? 'HAVING accounts>=?' : '';
  const args = onlyMulti ? [threshold] : [];
  const totalRow = db.prepare(`SELECT COUNT(*) c FROM (SELECT device_fp, COUNT(DISTINCT user_id) accounts
    FROM device_bindings GROUP BY device_fp ${having})`).get(...args);
  const items = db.prepare(`SELECT device_fp, COUNT(DISTINCT user_id) accounts, MAX(device_model) device_model,
      MAX(platform) platform, MAX(flags) flags, MAX(last_seen_at) last_seen_at, SUM(login_count) logins,
      GROUP_CONCAT(DISTINCT user_id) user_ids
    FROM device_bindings GROUP BY device_fp ${having} ORDER BY accounts DESC, last_seen_at DESC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size)
    .map(r => ({ ...r, alert: r.accounts >= threshold,
      users: String(r.user_ids || '').split(',').filter(Boolean).map(id => {
        const u = db.prepare('SELECT id, account, username FROM users WHERE id=?').get(Number(id));
        return u || { id: Number(id) };
      }) }));
  const flagged = db.prepare("SELECT COUNT(DISTINCT device_fp) c FROM device_bindings WHERE flags<>''").get().c;
  ok(res, { items, total: totalRow.c, page, size, threshold, flagged_devices: flagged });
});
adminRouter.post('/devices/flag', needWrite('security'), (req, res) => {
  const b = req.body || {};
  if (!b.device_fp) return err(res, 400, '缺少设备指纹');
  db.prepare('UPDATE device_bindings SET flags=? WHERE device_fp=?').run(String(b.flags || '').slice(0, 120), b.device_fp);
  audit(req, 'device_flag', 'device', 0, { fp: String(b.device_fp).slice(0, 16), flags: b.flags });
  ok(res, { saved: true });
});
adminRouter.post('/devices/settings', needWrite('security'), (req, res) => {
  setSetting('device_multi_account_alert', Math.max(2, Number((req.body || {}).threshold) || 3));
  ok(res, { saved: true });
});

/* ---- 8. 用户资产总览 ---- */
function assetRow(u) {
  const stock = db.prepare(`SELECT COALESCE(SUM(shares*avg_cost_cents),0) cost, COUNT(*) kinds
    FROM stock_holdings WHERE user_id=? AND shares>0`).get(u.id);
  const stockAcc = db.prepare('SELECT cash_cents, debt_cents FROM stock_accounts WHERE user_id=?').get(u.id) || { cash_cents: 0, debt_cents: 0 };
  const loan = db.prepare(`SELECT COALESCE(SUM(principal_cents-repaid_cents),0) outstanding, COUNT(*) cnt
    FROM loans WHERE user_id=? AND status NOT IN ('repaid','closed','done','cancelled')`).get(u.id);
  const lottery = db.prepare(`SELECT COUNT(*) cnt, COALESCE(SUM(prize_cents),0) prize
    FROM lottery_tickets WHERE user_id=? AND status IN ('pending','won')`).get(u.id);
  const items = db.prepare('SELECT COALESCE(SUM(qty),0) qty, COUNT(*) kinds FROM user_items WHERE user_id=?').get(u.id);
  let depositCents = 0, finCents = 0;
  try { depositCents = db.prepare("SELECT COALESCE(SUM(principal_cents),0) s FROM deposits WHERE user_id=? AND status='active'").get(u.id).s; } catch {}
  try { finCents = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM fin_holdings WHERE user_id=?').get(u.id).s; } catch {}
  const balanceRow=db.prepare('SELECT CAST(balance_cents AS TEXT) b FROM wallets WHERE user_id=?').get(u.id);const balance=balanceRow?clampSafe1295(balanceRow.b):0;const balance_cents_text=balanceRow?bigText1295(balanceRow.b):'0'; /* v1.23.41 BigInt安全 */
  const totalAssets = balance + stock.cost + stockAcc.cash_cents + depositCents + finCents + lottery.prize;
  return {
    user_id: u.id, account: u.account, username: u.username, vip_level: u.vip_level, credit_score: u.credit_score,
    balance_cents: balance, balance_cents_text, balance_yuan: yuan(balance),
    stock_cost_cents: stock.cost, stock_kinds: stock.kinds, stock_cash_cents: stockAcc.cash_cents, stock_debt_cents: stockAcc.debt_cents,
    loan_outstanding_cents: loan.outstanding, loan_count: loan.cnt,
    lottery_pending: lottery.cnt, lottery_prize_cents: lottery.prize,
    gift_qty: items.qty, gift_kinds: items.kinds,
    deposit_cents: depositCents, fin_cents: finCents,
    total_assets_cents: totalAssets, total_assets_yuan: yuan(totalAssets),
    net_cents: totalAssets - loan.outstanding - stockAcc.debt_cents, net_yuan: yuan(totalAssets - loan.outstanding - stockAcc.debt_cents),
  };
}
adminRouter.get('/assets', readOf('wallet'), (req, res) => {
  const { page, size } = pageOf(req, 20);
  const kw = String(req.query.keyword || '').trim();
  const users = kw
    ? db.prepare('SELECT id, account, username, vip_level, credit_score FROM users WHERE account LIKE ? OR username LIKE ? OR id=? ORDER BY id LIMIT 200')
        .all('%' + kw + '%', '%' + kw + '%', Number(kw) || -1)
    : db.prepare('SELECT id, account, username, vip_level, credit_score FROM users ORDER BY id DESC LIMIT 200').all();
  const rows = users.map(assetRow).sort((a, b) => b.total_assets_cents - a.total_assets_cents);
  ok(res, { total: rows.length, page, size, items: rows.slice((page - 1) * size, page * size) });
});
adminRouter.get('/assets/:uid', readOf('wallet'), (req, res) => {
  const u = db.prepare('SELECT id, account, username, vip_level, credit_score FROM users WHERE id=?').get(req.params.uid);
  if (!u) return err(res, 404, '用户不存在');
  const holdings = db.prepare('SELECT code_key, shares, avg_cost_cents, leverage, margin_cents FROM stock_holdings WHERE user_id=? AND shares>0').all(u.id);
  const loans = db.prepare('SELECT id, principal_cents, repaid_cents, status, due_at, overdue_days FROM loans WHERE user_id=? ORDER BY id DESC LIMIT 20').all(u.id);
  ok(res, { ...assetRow(u), holdings, loans });
});

/* ---- 9. 内容定时发布 ---- */
adminRouter.get('/scheduled', readOf('content'), (req, res) => {
  const { page, size } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.status) { where.push('status=?'); args.push(req.query.status); }
  if (req.query.kind) { where.push('kind=?'); args.push(req.query.kind); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM scheduled_contents ${w}`).get(...args).c;
  const items = db.prepare(`SELECT * FROM scheduled_contents ${w} ORDER BY publish_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  ok(res, { items, total, page, size });
});
adminRouter.post('/scheduled', needWrite('content', 'announce'), (req, res) => {
  const b = req.body || {};
  if (!['moment', 'announcement', 'hot', 'checkin'].includes(b.kind)) return err(res, 400, '类型不合法');
  if (!String(b.content || '').trim() && !String(b.title || '').trim()) return err(res, 400, '标题或内容必填');
  const publishAt = Number(b.publish_at || 0);
  if (!publishAt) return err(res, 400, '发布时间必填');
  const payload = { ...(b.payload || {}), user_id: b.user_id || req.admin.id, pinned: !!b.pinned, channel: b.channel || undefined, tags: b.tags || [] };
  const info = db.prepare(`INSERT INTO scheduled_contents(kind, title, content, payload, publish_at, status, created_by, created_at)
    VALUES (?,?,?,?,?,'pending',?,?)`).run(b.kind, String(b.title || '').slice(0, 120), String(b.content || '').slice(0, 4000),
    JSON.stringify(payload), publishAt, req.admin.id, now());
  audit(req, 'scheduled_create', 'scheduled', Number(info.lastInsertRowid), { kind: b.kind, publish_at: publishAt });
  if (publishAt <= now()) runDueScheduled();
  ok(res, { id: Number(info.lastInsertRowid), row: db.prepare('SELECT * FROM scheduled_contents WHERE id=?').get(Number(info.lastInsertRowid)) });
});
adminRouter.post('/scheduled/:id/cancel', needWrite('content', 'announce'), (req, res) => {
  const r = db.prepare('SELECT * FROM scheduled_contents WHERE id=?').get(req.params.id);
  if (!r) return err(res, 404, '记录不存在');
  if (r.status !== 'pending') return err(res, 400, '只有待发布内容可取消');
  db.prepare("UPDATE scheduled_contents SET status='cancelled' WHERE id=?").run(r.id);
  audit(req, 'scheduled_cancel', 'scheduled', r.id, {});
  ok(res, { cancelled: true });
});
adminRouter.post('/scheduled/run-due', needWrite('content'), (req, res) => ok(res, runDueScheduled()));

/* ---- 10. 热度人工干预 ---- */
function applyHeatControl(c) {
  if (c.target_type === 'moment') {
    const m = db.prepare('SELECT id, visibility FROM moments WHERE id=?').get(Number(c.target_key));
    if (!m) throw new Error('动态不存在');
    if (c.action === 'hide') {
      db.prepare('UPDATE heat_controls SET orig_visibility=? WHERE id=?').run(m.visibility, c.id);
      db.prepare("UPDATE moments SET visibility='private' WHERE id=?").run(m.id);
    } else if (c.action === 'pin') db.prepare('UPDATE moments SET official_pin=1, pinned=1 WHERE id=?').run(m.id);
    else if (c.action === 'boost') db.prepare('UPDATE moments SET boost_until=? WHERE id=?')
      .run(c.ends_at || now() + 24 * 3600000, m.id);
    else if (c.action === 'suppress') db.prepare('UPDATE moments SET boost_until=0, official_pin=0, pinned=0 WHERE id=?').run(m.id);
  } else if (c.target_type === 'hot' && c.action === 'pin') {
    const [kind, ...rest] = String(c.target_key).split(':');
    db.prepare('INSERT INTO hot_pins(kind, target_key, title, sort, created_by, expires_at, created_at) VALUES (?,?,?,0,?,?,?)')
      .run(kind || 'news', rest.join(':') || c.target_key, c.title || c.target_key, c.created_by, c.ends_at || 0, now());
  }
}
function revertHeatControl(c) {
  if (c.target_type === 'moment') {
    const id = Number(c.target_key);
    if (c.action === 'hide' && c.orig_visibility) db.prepare('UPDATE moments SET visibility=? WHERE id=?').run(c.orig_visibility, id);
    if (c.action === 'pin') db.prepare('UPDATE moments SET official_pin=0, pinned=0 WHERE id=?').run(id);
    if (c.action === 'boost') db.prepare('UPDATE moments SET boost_until=0 WHERE id=?').run(id);
  } else if (c.target_type === 'hot' && c.action === 'pin') {
    const [kind, ...rest] = String(c.target_key).split(':');
    db.prepare('DELETE FROM hot_pins WHERE kind=? AND target_key=?').run(kind || 'news', rest.join(':') || c.target_key);
  }
}
adminRouter.get('/heat', readOf('content'), (req, res) => {
  const items = db.prepare('SELECT * FROM heat_controls ORDER BY id DESC LIMIT 100').all();
  const logs = db.prepare('SELECT * FROM heat_control_logs ORDER BY id DESC LIMIT 50').all();
  let hotNow = [];
  try {
    hotNow = db.prepare(`SELECT kind, target_key, MAX(title) title, COUNT(*) events FROM hot_events
      WHERE created_at>=? GROUP BY kind, target_key ORDER BY events DESC LIMIT 20`).all(now() - DAY);
  } catch {}
  const videos = db.prepare(`SELECT id, user_id, content, views, boost_until, official_pin, visibility, created_at
    FROM moments WHERE channel='kuaishuai' OR videos<>'[]' ORDER BY id DESC LIMIT 20`).all();
  ok(res, { items, logs, hot_now: hotNow, videos });
});
adminRouter.post('/heat', needWrite('content'), (req, res) => {
  const b = req.body || {};
  if (!['hot', 'moment'].includes(b.target_type)) return err(res, 400, '目标类型不合法');
  if (!['boost', 'suppress', 'hide', 'pin'].includes(b.action)) return err(res, 400, '干预动作不合法');
  if (!String(b.target_key || '').trim()) return err(res, 400, '目标必填');
  const hours = Number(b.hours || 24);
  const info = db.prepare(`INSERT INTO heat_controls(target_type, target_key, title, action, weight, starts_at, ends_at, status, created_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(b.target_type, String(b.target_key).slice(0, 120), String(b.title || '').slice(0, 120),
    b.action, Math.max(-90, Math.min(500, Number(b.weight || (b.action === 'boost' ? 100 : b.action === 'suppress' ? -50 : 0)))),
    now(), hours > 0 ? now() + hours * 3600000 : 0, 'active', req.admin.id, now());
  const id = Number(info.lastInsertRowid);
  const c = db.prepare('SELECT * FROM heat_controls WHERE id=?').get(id);
  try { applyHeatControl(c); } catch (e) {
    db.prepare("UPDATE heat_controls SET status='cancelled' WHERE id=?").run(id);
    return err(res, 400, e.message);
  }
  db.prepare('INSERT INTO heat_control_logs(control_id, admin_id, action, detail, created_at) VALUES (?,?,?,?,?)')
    .run(id, req.admin.id, b.action, `${b.target_type}:${b.target_key} 权重${c.weight}`, now());
  audit(req, 'heat_control', 'heat', id, { target_type: b.target_type, target_key: b.target_key, action: b.action, weight: c.weight });
  ok(res, { id });
});
adminRouter.post('/heat/:id/cancel', needWrite('content'), (req, res) => {
  const c = db.prepare('SELECT * FROM heat_controls WHERE id=?').get(req.params.id);
  if (!c) return err(res, 404, '干预记录不存在');
  if (c.status !== 'active') return err(res, 400, '该干预已结束');
  try { revertHeatControl(c); } catch {}
  db.prepare("UPDATE heat_controls SET status='cancelled', cancelled_by=?, cancelled_at=? WHERE id=?").run(req.admin.id, now(), c.id);
  db.prepare('INSERT INTO heat_control_logs(control_id, admin_id, action, detail, created_at) VALUES (?,?,?,?,?)')
    .run(c.id, req.admin.id, 'cancel', `${c.target_type}:${c.target_key}`, now());
  audit(req, 'heat_cancel', 'heat', c.id, {});
  ok(res, { cancelled: true });
});

/* ---- 11. 私信骚扰拦截 ---- */
adminRouter.get('/dm-spam', readOf('content'), (req, res) => {
  const { page, size } = pageOf(req, 30);
  const where = [], args = [];
  if (req.query.status) { where.push('s.status=?'); args.push(req.query.status); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM dm_spam_records s ${w}`).get(...args).c;
  const items = db.prepare(`SELECT s.*, u.account, u.username, u.status AS user_status
    FROM dm_spam_records s LEFT JOIN users u ON u.id=s.sender_id ${w} ORDER BY s.id DESC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  ok(res, { items, total, page, size, settings: {
    dm_spam_msgs_per_hour: Number(getSetting('dm_spam_msgs_per_hour', '50')),
    dm_spam_receivers: Number(getSetting('dm_spam_receivers', '10')) } });
});
adminRouter.post('/dm-spam/scan', needWrite('content'), (req, res) => {
  const added = scanDmSpam();
  audit(req, 'dm_spam_scan', 'dm_spam', 0, { added });
  ok(res, { added });
});
adminRouter.post('/dm-spam/settings', needWrite('content'), (req, res) => {
  const b = req.body || {};
  if (b.dm_spam_msgs_per_hour != null) setSetting('dm_spam_msgs_per_hour', Math.max(5, Number(b.dm_spam_msgs_per_hour) || 50));
  if (b.dm_spam_receivers != null) setSetting('dm_spam_receivers', Math.max(2, Number(b.dm_spam_receivers) || 10));
  ok(res, { saved: true });
});
adminRouter.post('/dm-spam/ban', needWrite('content', 'security'), (req, res) => {
  const b = req.body || {};
  const ids = (b.ids || []).map(Number).filter(Boolean);
  const senderIds = (b.sender_ids || []).map(Number).filter(Boolean);
  let records = [];
  if (ids.length) records = db.prepare(`SELECT * FROM dm_spam_records WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  const targets = [...new Set([...records.map(r => r.sender_id), ...senderIds])];
  if (!targets.length) return err(res, 400, '请选择要封禁的发送者');
  let banned = 0;
  targets.forEach(uid => {
    const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
    if (!u || isOwner(u)) return;
    applyRestriction(uid, 'black', b.reason || '私信骚扰/批量群发', { hours: b.hours || 0, created_by: req.admin.id });
    banned++;
  });
  if (ids.length) db.prepare(`UPDATE dm_spam_records SET status='banned', handled_by=?, handled_at=? WHERE id IN (${ids.map(() => '?').join(',')})`)
    .run(req.admin.id, now(), ...ids);
  audit(req, 'dm_spam_ban', 'dm_spam', 0, { targets, banned });
  ok(res, { banned });
});
adminRouter.post('/dm-spam/:id/ignore', needWrite('content'), (req, res) => {
  db.prepare("UPDATE dm_spam_records SET status='ignored', handled_by=?, handled_at=? WHERE id=?").run(req.admin.id, now(), req.params.id);
  ok(res, { ignored: true });
});

/* ---- 12. 话题管理 ---- */
function topicRow(t) {
  const postCount = db.prepare(`SELECT COUNT(*) c FROM moments WHERE visibility='public'
    AND (tags LIKE ? OR content LIKE ?)`).get('%"' + t.name + '"%', '%#' + t.name + '%').c;
  return { ...t, post_count: postCount };
}
adminRouter.get('/topics', readOf('content'), (req, res) => {
  ok(res, { items: db.prepare('SELECT * FROM topics ORDER BY pinned DESC, sort, id DESC').all().map(topicRow) });
});
adminRouter.post('/topics', needWrite('content'), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().replace(/^#/, '').slice(0, 40);
  if (!name) return err(res, 400, '话题名必填');
  try {
    const info = db.prepare(`INSERT INTO topics(name, description, cover, pinned, banned, sort, created_by, created_at, updated_at)
      VALUES (?,?,?,?,0,?,?,?,?)`).run(name, String(b.description || '').slice(0, 300), String(b.cover || '').slice(0, 300),
      b.pinned ? 1 : 0, Number(b.sort || 0), req.admin.id, now(), now());
    const id = Number(info.lastInsertRowid);
    if (b.pinned) try { db.prepare('INSERT INTO hot_pins(kind, target_key, title, sort, created_by, expires_at, created_at) VALUES (?,?,?,?,?,0,?)')
      .run('topic', 'topic:' + id, '#' + name, 0, req.admin.id, now()); } catch {}
    audit(req, 'topic_create', 'topic', id, { name });
    ok(res, { id });
  } catch (e) { return err(res, 400, '话题已存在'); }
});
adminRouter.put('/topics/:id', needWrite('content'), (req, res) => {
  const t = db.prepare('SELECT * FROM topics WHERE id=?').get(req.params.id);
  if (!t) return err(res, 404, '话题不存在');
  const b = req.body || {};
  db.prepare('UPDATE topics SET description=?, cover=?, pinned=?, banned=?, sort=?, updated_at=? WHERE id=?').run(
    b.description != null ? String(b.description).slice(0, 300) : t.description,
    b.cover != null ? String(b.cover).slice(0, 300) : t.cover,
    b.pinned != null ? (b.pinned ? 1 : 0) : t.pinned,
    b.banned != null ? (b.banned ? 1 : 0) : t.banned,
    b.sort != null ? Number(b.sort) : t.sort, now(), t.id);
  /* 与热搜联动：置顶话题进热搜置顶，封禁/取消置顶移出 */
  try {
    db.prepare("DELETE FROM hot_pins WHERE kind='topic' AND target_key=?").run('topic:' + t.id);
    const nt = db.prepare('SELECT * FROM topics WHERE id=?').get(t.id);
    if (nt.pinned && !nt.banned) db.prepare('INSERT INTO hot_pins(kind, target_key, title, sort, created_by, expires_at, created_at) VALUES (?,?,?,?,?,0,?)')
      .run('topic', 'topic:' + t.id, '#' + nt.name, 0, req.admin.id, now());
  } catch {}
  audit(req, 'topic_update', 'topic', t.id, b);
  ok(res, { saved: true, topic: topicRow(db.prepare('SELECT * FROM topics WHERE id=?').get(t.id)) });
});
adminRouter.delete('/topics/:id', needWrite('content'), (req, res) => {
  db.prepare("DELETE FROM hot_pins WHERE kind='topic' AND target_key=?").run('topic:' + req.params.id);
  db.prepare('DELETE FROM topics WHERE id=?').run(req.params.id);
  audit(req, 'topic_delete', 'topic', Number(req.params.id), {});
  ok(res, { deleted: true });
});

/* ================= 用户端接口 ================= */
const userRouter = express.Router();
function optionalUid(req) {
  try {
    const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!tok) return 0;
    return require('jsonwebtoken').verify(tok, require('../middleware/auth').JWT_SECRET).uid || 0;
  } catch { return 0; }
}
const errReportHits = new Map();
userRouter.post('/client-errors', (req, res) => {
  const minute = Math.floor(now() / 60000);
  const k = (req.ip || '') + '|' + minute;
  const c = (errReportHits.get(k) || 0) + 1;
  errReportHits.set(k, c);
  if (errReportHits.size > 3000) errReportHits.clear();
  if (c > 60) return err(res, 429, '上报过于频繁');
  const b = req.body || {};
  const message = String(b.message || '').slice(0, 500);
  if (!message) return err(res, 400, 'message 必填');
  const fp = crypto.createHash('sha256')
    .update(String(b.error_type || '') + '|' + message.replace(/\d+/g, '#') + '|' + String(b.page || '')).digest('hex').slice(0, 32);
  db.prepare(`INSERT INTO client_error_logs(user_id, platform, app_version, device_model, os_version, error_type, message, stack, page, ua, ip, fingerprint, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(optionalUid(req), String(b.platform || '').slice(0, 30),
    String(b.app_version || '').slice(0, 30), String(b.device_model || '').slice(0, 80),
    String(b.os_version || '').slice(0, 40), String(b.error_type || 'error').slice(0, 40), message,
    String(b.stack || '').slice(0, 4000), String(b.page || '').slice(0, 200),
    String(req.headers['user-agent'] || '').slice(0, 300), req.ip || '', fp, now());
  ok(res, { recorded: true });
});
userRouter.post('/device/report', (req, res) => {
  const uid = optionalUid(req);
  if (!uid) return err(res, 401, '请先登录');
  const r = recordDevice(uid, req, req.body || {});
  ok(res, r || { recorded: false });
});
userRouter.get('/topics', (req, res) => {
  if (!optionalUid(req)) return err(res, 401, '请先登录');
  ok(res, { items: db.prepare('SELECT * FROM topics WHERE banned=0 ORDER BY pinned DESC, sort, id DESC LIMIT 100').all().map(topicRow) });
});
userRouter.get('/topics/:id/moments', (req, res) => {
  if (!optionalUid(req)) return err(res, 401, '请先登录');
  const t = db.prepare('SELECT * FROM topics WHERE id=? AND banned=0').get(req.params.id);
  if (!t) return err(res, 404, '话题不存在或已被封禁');
  const { page, size } = pageOf(req, 20);
  const items = db.prepare(`SELECT m.id, m.user_id, m.content, m.title, m.images, m.videos, m.views, m.created_at,
      u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.tags LIKE ? OR m.content LIKE ?)
    ORDER BY m.id DESC LIMIT ? OFFSET ?`).all('%"' + t.name + '"%', '%#' + t.name + '%', size, (page - 1) * size);
  ok(res, { topic: topicRow(t), items, page, size });
});

module.exports = {
  adminRouter, userRouter, apiMonitor,
  recordRegisterSource, recordDevice, restrictionBlock, applyRestriction, releaseRestriction,
  segmentMembers, refreshAutoTags, enqueueTask, runDueTasks, runDueScheduled, scanDmSpam, flushApiStats,
};
