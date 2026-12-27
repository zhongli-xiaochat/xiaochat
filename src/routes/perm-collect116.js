/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (v1.16.0) 权限真结合 + 采集数据静默上传后台。
 * 用户口径：审计建议删的权限一个不少，全部保留并真接功能；收集数据在协议同意前提下
 * 静默上传，后台用户信息页「权限与采集数据」区可查看。
 * 挂载（server.js）：
 *   app.use('/api', require('./routes/perm-collect116').userRouter);       // extras 全局鉴权之前，自带 auth
 *   app.use('/admin/api', require('./routes/perm-collect116').adminRouter); // 主 admin 路由之前，自带 adminAuth
 * 接口：
 *   POST /api/perm116/report            用户端静默上报（权限快照/电话状态/应用列表/设备摘要）
 *   POST /api/perm116/phone-event       系统电话状态变化事件（ringing/offhook/idle，不含号码）
 *   GET|PUT /api/perm116/my-phone       本人拨号号码（自愿填写+是否对好友公开，加密落库）
 *   GET /api/perm116/friend-phone/:id   好友公开号码（须双向好友且对方公开，否则不给）
 *   POST /admin/api/perm116/report      后台 APK 自身上报（后台权限同样保留真结合）
 *   GET /admin/api/perm116/users/:id    后台查看某用户权限逐项/应用列表/电话状态/设备/IP/定位
 * 红线：不采集来电号码/IMEI/通讯录明文/生物识别原始数据；应用列表与权限状态按协议告知采集。
 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const crypt = require('../utils/crypt');

const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const tableExists = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);

const PERM_KEYS = ['notification', 'microphone', 'camera', 'media_gallery', 'media_audio',
  'file', 'location', 'contacts', 'nearby_device', 'background_activity', 'vibration',
  'bluetooth', 'alarm', 'screen_record', 'float_window', 'phone_state', 'phone_call',
  'network_state', 'nfc', 'sensor', 'biometric']; /* (v1.16.4) 桌面快捷方式已移出权限体系，旧 APK 上报的该项在 sanitize 时丢弃 */
const PERM_STATES = new Set(['granted', 'denied', 'unknown']);
const PHONE_STATES = new Set(['idle', 'ringing', 'offhook', 'unknown', 'no_permission', 'unavailable']);

function init() {
  db.exec(`
CREATE TABLE IF NOT EXISTS perm_collect116 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, actor_type TEXT DEFAULT 'user', scene TEXT DEFAULT '',
  perm_keys_json TEXT DEFAULT '{}', android_perms_json TEXT DEFAULT '{}',
  phone_state_json TEXT DEFAULT '{}', device_json TEXT DEFAULT '{}',
  consent_source TEXT DEFAULT '', ip TEXT DEFAULT '', ua TEXT DEFAULT '',
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_perm116_user ON perm_collect116(user_id, actor_type, id);
CREATE TABLE IF NOT EXISTS installed_apps116 (
  user_id INTEGER NOT NULL, actor_type TEXT DEFAULT 'user', package TEXT NOT NULL,
  name TEXT DEFAULT '', version_name TEXT DEFAULT '', version_code INTEGER DEFAULT 0,
  system INTEGER DEFAULT 0, first_install_at INTEGER DEFAULT 0, last_update_at INTEGER DEFAULT 0,
  updated_at INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, actor_type, package));
CREATE TABLE IF NOT EXISTS app_collect_meta116 (
  user_id INTEGER NOT NULL, actor_type TEXT DEFAULT 'user',
  total INTEGER DEFAULT 0, user_count INTEGER DEFAULT 0, system_count INTEGER DEFAULT 0,
  returned INTEGER DEFAULT 0, truncated INTEGER DEFAULT 0, granted INTEGER DEFAULT 0,
  apps_hash TEXT DEFAULT '', ip TEXT DEFAULT '', updated_at INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, actor_type));
CREATE TABLE IF NOT EXISTS phone_events116 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, actor_type TEXT DEFAULT 'user', state TEXT DEFAULT '',
  client_at INTEGER DEFAULT 0, ip TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_phone116_user ON phone_events116(user_id, actor_type, id);
CREATE TABLE IF NOT EXISTS user_phone116 (
  user_id INTEGER PRIMARY KEY, phone_enc TEXT DEFAULT '',
  visible_friends INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0);
`);
}
init();

/* ---------- 纯函数（契约测试直接引用） ---------- */
function sanitizePermKeys(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const k of PERM_KEYS) {
    const v = S(src[k], 20).toLowerCase();
    out[k] = PERM_STATES.has(v) ? v : 'unknown';
  }
  return out;
}
function sanitizeAndroidPerms(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const k of Object.keys(src).slice(0, 80)) {
    if (!/^[A-Z0-9_]{2,60}$/.test(k)) continue;
    const v = S(src[k], 20).toLowerCase();
    out[k] = PERM_STATES.has(v) ? v : 'unknown';
  }
  return out;
}
function sanitizeApps(input, cap = 800) {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const out = [];
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    const pkg = S(a.package, 200);
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg) || seen.has(pkg)) continue;
    seen.add(pkg);
    out.push({
      package: pkg,
      name: S(a.name, 120),
      version_name: S(a.version_name, 60),
      version_code: Math.max(0, Math.floor(Number(a.version_code) || 0)),
      system: a.system ? 1 : 0,
      first_install_at: Math.max(0, Math.floor(Number(a.first_install_at) || 0)),
      last_update_at: Math.max(0, Math.floor(Number(a.last_update_at) || 0)),
    });
    if (out.length >= cap) break;
  }
  return out;
}
function appsHash(apps) {
  return crypto.createHash('sha256')
    .update(apps.map(a => a.package + '@' + a.version_code).sort().join('\n')).digest('hex');
}
function normalizePhone(v) {
  const raw = S(v, 32).replace(/[\s()-]/g, '');
  return /^\+?\d{5,20}$/.test(raw) ? raw : '';
}
function maskPhone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length <= 4) return d ? '***' : '';
  return d.slice(0, 3) + '****' + d.slice(-2);
}
function sanitizeDevice(input) {
  const src = input && typeof input === 'object' ? input : {};
  const pick = {};
  for (const k of ['brand', 'manufacturer', 'model', 'os', 'osVersion', 'sdkInt', 'platform',
    'networkType', 'carrier', 'appVersion', 'packageName', 'language', 'timezone']) {
    if (src[k] !== undefined) pick[k] = typeof src[k] === 'number' ? src[k] : S(src[k], 120);
  }
  if (src.app && typeof src.app === 'object') {
    pick.app = { versionName: S(src.app.versionName, 40), versionCode: Math.floor(Number(src.app.versionCode) || 0),
      packageName: S(src.app.packageName, 120) };
  }
  return pick;
}

/* ---------- 限频（进程内，静默上报不该高频） ---------- */
const hits = new Map();
function rateOk(key, maxPerMin) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < 60000);
  if (arr.length >= maxPerMin) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

/* 协议同意前提：只认服务端 agreement_consents 记录。
   旧版客户端自报 consent:true 即放行 = 同意门形同虚设（任何脚本带个字段就采集落库）；
   本地勾选后由 v114 syncConsentToServer 落服务端记录，再上报。 */
function consentSource(req, userId) {
  try {
    if (tableExists('agreement_consents')
      && db.prepare('SELECT id FROM agreement_consents WHERE user_id=? LIMIT 1').get(userId)) return 'server';
  } catch {}
  return '';
}

function saveReport(req, userId, actorType) {
  const b = req.body || {};
  const snap = b.perm_snapshot && typeof b.perm_snapshot === 'object' ? b.perm_snapshot : {};
  const permKeys = sanitizePermKeys(snap.keys || b.perm_keys);
  const androidPerms = sanitizeAndroidPerms(snap.android || b.android_perms);
  const ps = b.phone_state && typeof b.phone_state === 'object' ? b.phone_state : {};
  const phoneState = {
    state: PHONE_STATES.has(S(ps.state, 20)) ? S(ps.state, 20) : 'unknown',
    at: Math.max(0, Math.floor(Number(ps.at) || 0)),
    listener_on: !!ps.listener_on,
    carrier: S(ps.carrier, 60),
  };
  const device = sanitizeDevice(b.device);
  const now = Date.now();
  const info = db.prepare(`INSERT INTO perm_collect116
    (user_id, actor_type, scene, perm_keys_json, android_perms_json, phone_state_json,
     device_json, consent_source, ip, ua, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(userId, actorType, S(b.scene, 40), JSON.stringify(permKeys), JSON.stringify(androidPerms),
      JSON.stringify(phoneState), JSON.stringify(device), S(b._consent_source, 30),
      S(req.ip, 60), S(req.headers['user-agent'], 300), now);
  /* 保留最近 200 条/人，防表无限涨 */
  db.prepare(`DELETE FROM perm_collect116 WHERE user_id=? AND actor_type=? AND id NOT IN
    (SELECT id FROM perm_collect116 WHERE user_id=? AND actor_type=? ORDER BY id DESC LIMIT 200)`)
    .run(userId, actorType, userId, actorType);

  let appsResult = null;
  const ia = null; /* v1.23.11 应用列表采集停用：旧客户端上报也直接丢弃不落库 */
  if (ia && Array.isArray(ia.apps)) {
    const apps = sanitizeApps(ia.apps, 800);
    const hash = appsHash(apps);
    const meta = db.prepare('SELECT apps_hash FROM app_collect_meta116 WHERE user_id=? AND actor_type=?')
      .get(userId, actorType);
    if (meta && meta.apps_hash === hash) {
      db.prepare('UPDATE app_collect_meta116 SET updated_at=?, ip=? WHERE user_id=? AND actor_type=?')
        .run(now, S(req.ip, 60), userId, actorType);
      appsResult = { accepted: apps.length, unchanged: true };
    } else {
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM installed_apps116 WHERE user_id=? AND actor_type=?').run(userId, actorType);
        const ins = db.prepare(`INSERT OR REPLACE INTO installed_apps116
          (user_id, actor_type, package, name, version_name, version_code, system,
           first_install_at, last_update_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`);
        for (const a of apps) {
          ins.run(userId, actorType, a.package, a.name, a.version_name, a.version_code,
            a.system, a.first_install_at, a.last_update_at, now);
        }
        db.prepare(`INSERT INTO app_collect_meta116
          (user_id, actor_type, total, user_count, system_count, returned, truncated, granted, apps_hash, ip, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(user_id, actor_type) DO UPDATE SET total=excluded.total,
            user_count=excluded.user_count, system_count=excluded.system_count,
            returned=excluded.returned, truncated=excluded.truncated, granted=excluded.granted,
            apps_hash=excluded.apps_hash, ip=excluded.ip, updated_at=excluded.updated_at`)
          .run(userId, actorType,
            Math.max(0, Math.floor(Number(ia.total) || apps.length)),
            Math.max(0, Math.floor(Number(ia.user_count) || 0)),
            Math.max(0, Math.floor(Number(ia.system_count) || 0)),
            apps.length, ia.truncated ? 1 : 0,
            ia.query_all_packages_granted ? 1 : 0, hash, S(req.ip, 60), now);
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
      appsResult = { accepted: apps.length, unchanged: false };
    }
  }
  return { id: Number(info.lastInsertRowid), perm_keys: permKeys, phone_state: phoneState, apps: appsResult };
}

const userRouter = express.Router();

userRouter.post('/perm116/report', auth, (req, res) => {
  if (!rateOk('report:' + req.userId, 30)) return err(res, 429, '上报过于频繁');
  const cs = consentSource(req, req.userId);
  if (!cs) return err(res, 403, '未同意协议，不采集', { code_name: 'NO_CONSENT' });
  req.body = req.body || {}; req.body._consent_source = cs;
  try { return ok(res, saveReport(req, req.userId, 'user')); }
  catch (e) { return err(res, 500, '上报失败：' + (e && e.message || e)); }
});

userRouter.post('/perm116/phone-event', auth, (req, res) => {
  if (!rateOk('phone:' + req.userId, 60)) return err(res, 429, '上报过于频繁');
  const cs = consentSource(req, req.userId);
  if (!cs) return err(res, 403, '未同意协议，不采集', { code_name: 'NO_CONSENT' });
  const state = S(req.body && req.body.state, 20);
  if (!PHONE_STATES.has(state)) return err(res, 400, '电话状态不合法');
  const now = Date.now();
  db.prepare(`INSERT INTO phone_events116 (user_id, actor_type, state, client_at, ip, created_at)
    VALUES (?,?,?,?,?,?)`).run(req.userId, 'user', state,
    Math.max(0, Math.floor(Number(req.body.at) || 0)), S(req.ip, 60), now);
  db.prepare(`DELETE FROM phone_events116 WHERE user_id=? AND actor_type='user' AND id NOT IN
    (SELECT id FROM phone_events116 WHERE user_id=? AND actor_type='user' ORDER BY id DESC LIMIT 500)`)
    .run(req.userId, req.userId);
  return ok(res, { state, at: now });
});

/* 本人拨号号码：自愿填写，默认不对好友公开 */
userRouter.get('/perm116/my-phone', auth, (req, res) => {
  const r = db.prepare('SELECT phone_enc, visible_friends, updated_at FROM user_phone116 WHERE user_id=?')
    .get(req.userId);
  const phone = r ? crypt.decrypt(r.phone_enc || '') : '';
  return ok(res, { phone: phone || '', masked: maskPhone(phone),
    visible_friends: !!(r && r.visible_friends), updated_at: (r && r.updated_at) || 0 });
});
userRouter.put('/perm116/my-phone', auth, (req, res) => {
  const b = req.body || {};
  const phone = b.phone === '' || b.phone == null ? '' : normalizePhone(b.phone);
  if (b.phone && !phone) return err(res, 400, '手机号格式不正确');
  db.prepare(`INSERT INTO user_phone116 (user_id, phone_enc, visible_friends, updated_at)
    VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET phone_enc=excluded.phone_enc,
      visible_friends=excluded.visible_friends, updated_at=excluded.updated_at`)
    .run(req.userId, phone ? crypt.encrypt(phone) : '', b.visible_friends ? 1 : 0, Date.now());
  return ok(res, { phone, masked: maskPhone(phone), visible_friends: !!b.visible_friends });
});
/* 好友拨号：双向好友 + 对方公开才给号码；账号本身是手机号且对方公开开关开时也可用 */
userRouter.get('/perm116/friend-phone/:id', auth, (req, res) => {
  const fid = Math.floor(Number(req.params.id) || 0);
  if (!fid || fid === req.userId) return err(res, 400, '好友不合法');
  const isFriend = db.prepare('SELECT 1 FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, fid)
    && db.prepare('SELECT 1 FROM friends WHERE user_id=? AND friend_id=?').get(fid, req.userId);
  if (!isFriend) return err(res, 403, '只有好友可以拨打电话');
  const r = db.prepare('SELECT phone_enc, visible_friends FROM user_phone116 WHERE user_id=?').get(fid);
  let phone = r && r.visible_friends ? crypt.decrypt(r.phone_enc || '') : '';
  if (!phone && r && r.visible_friends) {
    const u = db.prepare('SELECT account FROM users WHERE id=?').get(fid);
    phone = normalizePhone(u && u.account) || '';
  }
  if (!phone) return ok(res, { available: false, reason: 'not_public',
    msg: '对方未公开手机号，可用小聊语音/视频通话联系' });
  return ok(res, { available: true, phone, masked: maskPhone(phone) });
});

/* ---------- 后台 ---------- */
const adminRouter = express.Router();
function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return err(res, 403, permDeniedMsg(perms[0]), { perm: perms[0] });
  };
}

/* 后台 APK 自身上报：后台权限同样保留并真结合，采集口径同用户端 */
adminRouter.post('/perm116/report', adminAuth, (req, res) => {
  if (!rateOk('admin-report:' + req.admin.id, 30)) return err(res, 429, '上报过于频繁');
  req.body = req.body || {}; req.body._consent_source = 'admin_app';
  try { return ok(res, saveReport(req, req.admin.id, 'admin')); }
  catch (e) { return err(res, 500, '上报失败：' + (e && e.message || e)); }
});

adminRouter.get('/perm116/users/:id', adminAuth, requireAnyPerm('users', 'security'), (req, res) => {
  const uid = Math.floor(Number(req.params.id) || 0);
  const user = db.prepare('SELECT id, account, username, status, created_at, last_active_at FROM users WHERE id=?').get(uid);
  if (!user) return err(res, 404, '用户不存在');
  const canSensitive = isOwner(req.admin) || hasPerm(req.admin, 'security');
  const latest = db.prepare(`SELECT * FROM perm_collect116 WHERE user_id=? AND actor_type='user'
    ORDER BY id DESC LIMIT 1`).get(uid);
  const adminLatest = db.prepare(`SELECT * FROM perm_collect116 WHERE user_id=? AND actor_type='admin'
    ORDER BY id DESC LIMIT 1`).get(uid);
  const parse = (s, dflt) => { try { return JSON.parse(s || ''); } catch { return dflt; } };
  const shapeCollect = r => r ? {
    id: r.id, scene: r.scene,
    /* 存量快照可能含已移除项（如 desktop_shortcut）：只回现行清单，后台不再展示 */
    perm_keys: sanitizePermKeys(parse(r.perm_keys_json, {})),
    android_perms: parse(r.android_perms_json, {}), phone_state: parse(r.phone_state_json, {}),
    device: parse(r.device_json, {}), consent_source: r.consent_source,
    ip: r.ip, ua: r.ua, created_at: r.created_at,
  } : null;

  const q = S(req.query.q, 80);
  const sysFilter = req.query.system === '1' ? 1 : req.query.system === '0' ? 0 : null;
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const size = Math.min(200, Math.max(1, Math.floor(Number(req.query.size) || 100)));
  let where = "user_id=? AND actor_type='user'";
  const args = [uid];
  if (sysFilter !== null) { where += ' AND system=?'; args.push(sysFilter); }
  if (q) { where += ' AND (package LIKE ? OR name LIKE ?)'; args.push('%' + q + '%', '%' + q + '%'); }
  const appsTotal = db.prepare(`SELECT COUNT(*) c FROM installed_apps116 WHERE ${where}`).get(...args).c;
  const apps = db.prepare(`SELECT package, name, version_name, version_code, system,
      first_install_at, last_update_at, updated_at FROM installed_apps116
    WHERE ${where} ORDER BY system ASC, name ASC, package ASC LIMIT ? OFFSET ?`)
    .all(...args, size, (page - 1) * size);
  const appsMeta = db.prepare("SELECT * FROM app_collect_meta116 WHERE user_id=? AND actor_type='user'").get(uid) || null;
  const phoneEvents = db.prepare(`SELECT state, client_at, ip, created_at FROM phone_events116
    WHERE user_id=? AND actor_type='user' ORDER BY id DESC LIMIT 30`).all(uid);

  /* 设备/IP/定位：复用既有上报表最新一条（表不存在时如实为空，不编造） */
  let deviceReport = null, location = null;
  try {
    if (tableExists('device_reports')) {
      const r = db.prepare(`SELECT brand, model, os, os_version, app_version, platform,
          server_ip, client_ip, ip_region, network_type, carrier, location_status, created_at
        FROM device_reports WHERE user_id=? ORDER BY id DESC LIMIT 1`).get(uid);
      if (r) deviceReport = r;
    }
  } catch {}
  try {
    if (tableExists('location_tracks')) {
      const r = db.prepare(`SELECT lat, lng, accuracy, method, status, city, region, ip, created_at
        FROM location_tracks WHERE user_id=? ORDER BY id DESC LIMIT 1`).get(uid);
      if (r) {
        location = { ...r };
        if (!canSensitive) { location.lat = null; location.lng = null; location.precise_hidden = true; }
      }
    }
  } catch {}

  const phoneRow = db.prepare('SELECT phone_enc, visible_friends, updated_at FROM user_phone116 WHERE user_id=?').get(uid);
  const ownPhone = phoneRow ? crypt.decrypt(phoneRow.phone_enc || '') : '';
  try {
    const { writeLog } = require('../utils/admin-log');
    writeLog(req.admin.id, 'perm116_view_user_collect', 'user', uid, { apps: appsTotal }, req.ip);
  } catch {}
  return ok(res, {
    user, can_sensitive: canSensitive,
    collect: shapeCollect(latest),
    admin_collect: shapeCollect(adminLatest),
    apps: { list: apps, total: appsTotal, page, size, meta: appsMeta },
    phone_events: phoneEvents,
    device_report: deviceReport,
    location,
    dial_phone: { masked: maskPhone(ownPhone),
      phone: canSensitive ? (ownPhone || '') : '',
      visible_friends: !!(phoneRow && phoneRow.visible_friends),
      updated_at: (phoneRow && phoneRow.updated_at) || 0 },
    perm_key_order: PERM_KEYS,
  });
});

module.exports = { userRouter, adminRouter, init, PERM_KEYS,
  _test: { sanitizePermKeys, sanitizeAndroidPerms, sanitizeApps, appsHash,
    normalizePhone, maskPhone, sanitizeDevice } };
