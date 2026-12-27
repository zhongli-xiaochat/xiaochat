/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (v1.14.0) 后端新模块：静默上报四节点打通 / NFC 业务 / 蓝牙日志 / 后台用户详情聚合。
 * 挂载（server.js）：
 *   app.use('/api', require('./routes/v114').userRouter);        // extras 全局鉴权之前，自带 auth
 *   app.use('/admin/api', require('./routes/v114').adminRouter); // 主 admin 路由之前，自带 adminAuth
 * 上报节点：注册 / 登录 / 人脸登录（auth.js、face.js 成功处调 recordReport 钩子，
 *   客户端在请求体带 device/report 字段即全量落库；不带也记登录历史+双IP）、
 *   打开 App（POST /api/v114/device/heartbeat 已登录心跳 / backfill 老用户补报）。
 * 约定：响应 {code:0,msg:'ok',data}；敏感字段 crypt 加密（定位/设备号/NFC 载荷）；
 *   不采集 IMEI；定位拒绝标 denied/unauthorized 不阻塞；资金走 wallet debit/credit
 *   事务+流水，验支付密码口径同现有红包（verifyPayAuth allowExempt:false 永不免密）。
 */
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const crypt = require('../utils/crypt');
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1301 */

const now = () => Date.now();
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
const err = (res, status, msg, extra) => res.status(status).json({ code: status, msg, ...(extra || {}) });
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  try { require('../utils/exceptions').recordException('http_500', e, req.method + ' ' + req.path); } catch {}
  if (!res.headersSent) err(res, 500, '服务器内部错误：' + (e && e.message || e));
});
const S = (v, n = 200) => String(v == null ? '' : v).trim().slice(0, n);
const N = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const tableExists = n => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n);
function columnsOf(t) { try { return db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); } catch { return []; } }
function addColumn(t, col, def) {
  try { if (tableExists(t) && !columnsOf(t).includes(col)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`); } catch {}
}
function pageOf(req, defSize = 20, maxSize = 100) {
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const size = Math.min(maxSize, Math.max(1, Math.floor(Number(req.query.size) || defSize)));
  return { page, size, offset: (page - 1) * size };
}
function getSetting(key, def) {
  try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r ? r.value : def; } catch { return def; }
}
function setSetting(key, value) {
  db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
const switchOn = key => getSetting(key, '1') !== '0';
function audit(req, action, targetType, targetId, detail) {
  try {
    if (tableExists('v113_audit')) {
      db.prepare('INSERT INTO v113_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(req.admin ? 'admin' : 'user', (req.admin && req.admin.id) || req.userId || 0,
          S(action, 60), S(targetType, 40), S(targetId, 80),
          JSON.stringify(detail || {}).slice(0, 2000), S(req.ip, 60), now());
    }
  } catch {}
  if (req.admin) { try { writeLog(req.admin.id, 'v114_' + action, targetType || '', Number(targetId) || 0, detail || {}, req.ip); } catch {} }
}
function optionalAuth(req, res, next) {
  req.userId = 0;
  try {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) {
      const p = jwt.verify(h.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
      if ((!p.aud || p.aud === 'xiaochat-user') && p.uid) {
        const u = db.prepare('SELECT id, status FROM users WHERE id=?').get(p.uid);
        if (u && u.status === 'active') req.userId = u.id;
      }
    }
  } catch {}
  next();
}
function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.admin) return err(res, 401, '未登录后台');
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return err(res, 403, permDeniedMsg(perms[0]), { perm: perms[0] });
  };
}
const canSeeSensitive = req => !!req.admin && (isOwner(req.admin) || hasPerm(req.admin, 'security'));

/* ================= 建表（迁移式，只加不改） ================= */
function init() {
  // 复用 v113 的 device_reports / login_history_v113（先确保存在，独立加载也不崩）
  try { require('./v113').init(); } catch {}
  db.exec(`
CREATE TABLE IF NOT EXISTS nfc_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, peer_id INTEGER DEFAULT 0,
  type TEXT DEFAULT '', tag_uid TEXT DEFAULT '', amount_cents INTEGER DEFAULT 0,
  detail_enc TEXT DEFAULT '', status TEXT DEFAULT 'ok', ip TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_nfc_records_user ON nfc_records(user_id, id);
CREATE INDEX IF NOT EXISTS idx_nfc_records_type ON nfc_records(type, id);
CREATE TABLE IF NOT EXISTS nfc_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tag_uid TEXT DEFAULT '',
  name TEXT DEFAULT '', kind TEXT DEFAULT 'custom', payload_enc TEXT DEFAULT '',
  status TEXT DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_nfc_tags_user ON nfc_tags(user_id, id);
CREATE INDEX IF NOT EXISTS idx_nfc_tags_uid ON nfc_tags(tag_uid);
CREATE TABLE IF NOT EXISTS nfc_redpackets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
  blessing TEXT DEFAULT '', status TEXT DEFAULT 'active', claimed_by INTEGER DEFAULT 0,
  claimed_at INTEGER DEFAULT 0, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_nfc_rp_sender ON nfc_redpackets(sender_id, id);
CREATE TABLE IF NOT EXISTS nfc_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, tag_key TEXT DEFAULT '',
  place TEXT DEFAULT '', day TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(user_id, tag_key, day));
CREATE TABLE IF NOT EXISTS bluetooth_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, peer_id INTEGER DEFAULT 0,
  device_name TEXT DEFAULT '', direction TEXT DEFAULT 'send', file_name TEXT DEFAULT '',
  size_bytes INTEGER DEFAULT 0, status TEXT DEFAULT 'ok', duration_ms INTEGER DEFAULT 0,
  detail_enc TEXT DEFAULT '', ip TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bt_transfers_user ON bluetooth_transfers(user_id, id);
CREATE TABLE IF NOT EXISTS bluetooth_pairings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, peer_id INTEGER DEFAULT 0,
  device_name TEXT DEFAULT '', device_addr_hash TEXT DEFAULT '', result TEXT DEFAULT 'paired',
  ip TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bt_pairings_user ON bluetooth_pairings(user_id, id);
`);
  // 上报扩展列：场景/幂等键/权限状态/地区（旧行默认空，向后兼容）
  addColumn('device_reports', 'scene', "TEXT DEFAULT ''");
  addColumn('device_reports', 'client_report_id', "TEXT DEFAULT ''");
  addColumn('device_reports', 'permissions_json', "TEXT DEFAULT '{}'");
  addColumn('device_reports', 'region', "TEXT DEFAULT ''");
  addColumn('device_reports', 'city', "TEXT DEFAULT ''");
  addColumn('login_history_v113', 'scene', "TEXT DEFAULT ''");
  addColumn('login_history_v113', 'method', "TEXT DEFAULT ''");
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_device_report_idem
      ON device_reports(user_id, client_report_id) WHERE client_report_id <> ''`);
  } catch {}
}
init();

/* ================= 1) 静默上报：四节点全量设备/IP/定位/权限 ================= */
const SCENES = ['register', 'login', 'face_login', 'app_open', 'heartbeat', 'backfill', 'manual'];
function ipRegionOf(req, ip) {
  const h = (req && req.headers) || {};
  const country = S(h['cf-ipcountry'] || h['x-vercel-ip-country'] || h['x-country-code'] || h['x-geo-country'], 8).toUpperCase();
  if (country && country !== 'XX') return country;
  const s = S(ip, 60);
  if (!s) return '未知';
  if (s === '127.0.0.1' || s === '::1' || /^10\./.test(s) || /^192\.168\./.test(s)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(s) || /^fe80:/i.test(s)) return '内网/本地';
  return '未知'; // 无 GeoIP 库，如实标未知，不编造归属
}
function sanitizePermissions(raw) {
  const out = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw).slice(0, 40)) {
      const key = S(k, 40).replace(/[^\w-]/g, '');
      if (!key) continue;
      out[key] = typeof v === 'boolean' ? (v ? 'granted' : 'denied') : S(v, 20);
    }
  }
  return out;
}
function sanitizeReport(b) {
  b = (b && typeof b === 'object') ? b : {};
  // 客户端可把上报体嵌在 device/report 字段里（登录/注册请求体复用），也支持平铺
  const nested = (b.report && typeof b.report === 'object') ? b.report
    : (b.deviceReport && typeof b.deviceReport === 'object') ? b.deviceReport : null;
  if (nested) b = { ...nested, ...b, device: b.device || nested.device, location: b.location || nested.location,
    permissions: b.permissions || nested.permissions, network: b.network || nested.network };
  const d = (b.device && typeof b.device === 'object') ? b.device : {};
  const net = (b.network && typeof b.network === 'object') ? b.network : {};
  const loc = (b.location && typeof b.location === 'object') ? b.location : null;
  const pick = (obj, keys) => { const o = {}; for (const k of keys) if (obj[k] !== undefined) o[k] = typeof obj[k] === 'number' || typeof obj[k] === 'boolean' ? obj[k] : S(obj[k], 200); return o; };
  let location = null, locationStatus = 'unauthorized';
  if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng)) && (Number(loc.lat) !== 0 || Number(loc.lng) !== 0)) {
    location = { lat: N(loc.lat, -90, 90, 0), lng: N(loc.lng, -180, 180, 0),
      accuracy: N(loc.accuracy, 0, 100000, -1), address: S(loc.address, 300),
      city: S(loc.city || loc.locality, 60), province: S(loc.province || loc.region, 60),
      district: S(loc.district, 60), at: N(loc.at, 0, 9e15, now()) };
    locationStatus = 'granted';
  } else if (S(b.locationStatus || b.location_status || (loc && loc.status), 20) === 'denied') locationStatus = 'denied';
  else if (S(b.locationStatus || b.location_status, 20) === 'granted') locationStatus = 'granted_no_fix';
  const city = S((loc && (loc.city || loc.locality)) || b.city, 60);
  return {
    scene: SCENES.includes(S(b.scene, 20)) ? S(b.scene, 20) : 'manual',
    clientReportId: S(b.client_report_id || b.clientReportId || b.report_id, 80),
    deviceId: S(b.deviceId || b.device_id || d.id || d.deviceId || '', 200),
    brand: S(b.brand || d.brand, 60), model: S(b.model || d.model, 80),
    os: S(b.os || d.os, 40), osVersion: S(b.osVersion || b.os_version || d.osVersion, 40),
    appVersion: S(b.appVersion || b.version || (b.app && b.app.versionName), 30),
    platform: S(b.platform || d.platform, 30),
    clientIp: S(b.clientIp || b.client_ip, 60),
    networkType: S(b.networkType || net.type, 30), carrier: S(b.carrier || net.carrier, 60),
    location, locationStatus, city,
    permissions: sanitizePermissions(b.permissions || b.permission_status || d.permissions),
    extra: {
      device: pick({ ...d, ...b }, ['manufacturer', 'sdkInt', 'cpu', 'ramMb', 'storageFreeMb', 'screenW', 'screenH', 'density', 'battery', 'charging', 'timezone', 'language', 'vendor', 'isEmulator', 'isRooted',
        'device', 'product', 'hardware', 'board', 'buildId', 'buildDisplay', 'buildFingerprint', 'buildIncremental', 'securityPatch', 'browser',
        'cpuArch', 'cpuModel', 'cpuCores', 'ramTotalMb', 'ramAvailMb', 'deviceMemoryGB', 'storageTotalMb', 'touchPoints',
        'androidId', 'oaid', 'oaidStatus', 'imei', 'wifiSsid', 'consentVersion', 'reportedAt', 'timestamp', 'inApp', 'online', 'ipSource']),
      cpuAbiList: Array.isArray(b.cpuAbiList) ? b.cpuAbiList.slice(0, 8).map(x => S(x, 40)) : [],
      languages: Array.isArray(b.languages) ? b.languages.slice(0, 8).map(x => S(x, 40)) : [],
      screen: (b.screen && typeof b.screen === 'object') ? b.screen : {},
      sensors: (b.sensors && typeof b.sensors === 'object') ? b.sensors : {},
      bluetooth: (b.bluetooth && typeof b.bluetooth === 'object') ? b.bluetooth : {},
      battery_detail: (b.battery && typeof b.battery === 'object') ? b.battery : {},
      storage_detail: (b.storage && typeof b.storage === 'object') ? b.storage : {},
      app: (b.app && typeof b.app === 'object') ? b.app : {},
      permission_details: (b.permissionDetails && typeof b.permissionDetails === 'object') ? b.permissionDetails : {},
      network: pick(net, ['type', 'effectiveType', 'carrier', 'wifiSsid', 'wifiBssid', 'wifiRssiDbm', 'wifiLinkSpeedMbps', 'wifiFrequencyMhz', 'signalDbm', 'downlinkMbps', 'rttMs', 'saveData']),
      keepalive: pick((b.keepalive && typeof b.keepalive === 'object') ? b.keepalive : {}, ['vendor', 'channel', 'voip', 'heartbeatOk']),
    },
  };
}
/* 核心落库：设备上报 + 登录历史（登录类场景）+ 地区回填。
 * 幂等：client_report_id 同用户只落一行；app_open/heartbeat/backfill 同设备同日去重。 */
/* 服务端同意门：只认 agreement_consents 记录（客户端自报/本地勾选不算）。
   无同意时 recordReport 只留登录审计最小集（场景/IP/UA/账号/结果），
   设备标识/定位/权限/扩展画像一律剥掉不落库；同意落服务端后后续上报恢复全量。 */
function hasServerConsent(uid) {
  if (!uid) return false;
  try {
    return tableExists('agreement_consents')
      && !!db.prepare('SELECT id FROM agreement_consents WHERE user_id=? LIMIT 1').get(uid);
  } catch { return false; }
}
function recordReport(req, uid, rawBody, sceneOverride, opts = {}) {
  const r = sanitizeReport(rawBody);
  if (!hasServerConsent(Math.floor(Number(uid)) || 0)) {
    r.deviceId = ''; r.location = null; r.locationStatus = 'unauthorized'; r.city = '';
    r.permissions = {}; r.extra = {}; r.clientIp = ''; r.networkType = ''; r.carrier = '';
    r.brand = ''; r.model = ''; r.os = ''; r.osVersion = ''; r.platform = '';
    r.consentStripped = true;
  }
  const scene = SCENES.includes(sceneOverride) ? sceneOverride : r.scene;
  const serverIp = S(req && req.ip, 60);
  const ipRegion = ipRegionOf(req, serverIp);
  const region = r.city || (r.location && (r.location.city || r.location.province)) || ipRegion;
  const deviceHash = r.deviceId ? sha256('v113-device:' + r.deviceId) : '';
  uid = Math.floor(Number(uid)) || 0;
  // 幂等键命中：直接回既有记录
  if (r.clientReportId) {
    const exist = db.prepare('SELECT id, banned, location_status FROM device_reports WHERE user_id=? AND client_report_id=?')
      .get(uid, r.clientReportId);
    if (exist) return { id: exist.id, deduped: true, banned: !!exist.banned, scene,
      server_ip: serverIp, client_ip: r.clientIp, ip_match: !!(r.clientIp && r.clientIp === serverIp),
      ip_region: ipRegion, region, location_status: exist.location_status };
  }
  // 打开 App/心跳/补报：同用户同设备同日只记一行（老用户自动补报不刷屏）
  if (uid && deviceHash && ['app_open', 'heartbeat', 'backfill'].includes(scene)) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const exist = db.prepare(`SELECT id, banned, location_status FROM device_reports
      WHERE user_id=? AND device_id_hash=? AND scene IN ('app_open','heartbeat','backfill') AND created_at>=? ORDER BY id DESC LIMIT 1`)
      .get(uid, deviceHash, dayStart.getTime());
    if (exist && !opts.force) {
      // 仍刷新权限/定位状态到既有行，保持详情聚合是最新态
      try {
        db.prepare(`UPDATE device_reports SET permissions_json=?, location_status=?,
          location_enc=CASE WHEN ?<>'' THEN ? ELSE location_enc END,
          city=CASE WHEN ?<>'' THEN ? ELSE city END, region=?, server_ip=?, client_ip=? WHERE id=?`)
          .run(JSON.stringify(r.permissions), r.locationStatus,
            r.location ? 'x' : '', r.location ? crypt.encrypt(JSON.stringify(r.location)) : '',
            r.city, r.city, region, serverIp, r.clientIp, exist.id);
      } catch {}
      return { id: exist.id, deduped: true, banned: !!exist.banned, scene, server_ip: serverIp,
        client_ip: r.clientIp, ip_match: !!(r.clientIp && r.clientIp === serverIp),
        ip_region: ipRegion, region, location_status: r.locationStatus };
    }
  }
  let banned = 0;
  try { banned = deviceHash && tableExists('v113_device_bans')
    && db.prepare('SELECT device_id_hash FROM v113_device_bans WHERE device_id_hash=?').get(deviceHash) ? 1 : 0; } catch {}
  const info = db.prepare(`INSERT INTO device_reports(user_id, device_id_hash, device_id_enc, brand, model, os, os_version,
      app_version, platform, ua, server_ip, client_ip, ip_match, ip_region, network_type, carrier,
      location_status, location_enc, payload_enc, banned, created_at, scene, client_report_id, permissions_json, region, city)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    uid, deviceHash, r.deviceId ? crypt.encrypt(r.deviceId) : '',
    r.brand, r.model, r.os, r.osVersion, r.appVersion, r.platform,
    S(req && req.headers && req.headers['user-agent'], 300), serverIp, r.clientIp,
    r.clientIp && serverIp && r.clientIp === serverIp ? 1 : 0, ipRegion,
    r.networkType, r.carrier, r.locationStatus,
    r.location ? crypt.encrypt(JSON.stringify(r.location)) : '',
    crypt.encrypt(JSON.stringify({ ...r, deviceId: undefined, location: undefined })),
    banned, now(), scene, r.clientReportId, JSON.stringify(r.permissions), region, r.city);
  const reportId = Number(info.lastInsertRowid);
  // 登录类节点同步写登录历史（方式/双IP/归属/定位/风险标记）
  if (['register', 'login', 'face_login'].includes(scene) || opts.loginHistory) {
    try {
      const method = scene === 'face_login' ? 'face' : (scene === 'register' ? 'register' : 'password');
      db.prepare(`INSERT INTO login_history_v113(user_id, account, ip, client_ip, ip_region, device_id_hash, ua, result, reason, location_status, location_enc, created_at, scene, method)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid, S(opts.account, 60), serverIp, r.clientIp, ipRegion,
        deviceHash, S(req && req.headers && req.headers['user-agent'], 300),
        opts.result || 'ok', S(opts.reason, 120), r.locationStatus,
        r.location ? crypt.encrypt(JSON.stringify(r.location)) : '', now(), scene, method);
    } catch {}
  }
  // 地区回填：定位城市优先，其次 IP 归属（国家码）；只填空缺，不覆盖用户自设地区
  if (uid && region && region !== '未知' && region !== '内网/本地') {
    try {
      const cols = columnsOf('users');
      if (cols.includes('location')) {
        db.prepare("UPDATE users SET location=? WHERE id=? AND (location IS NULL OR location='')").run(region, uid);
      }
      if (cols.includes('region')) {
        db.prepare("UPDATE users SET region=? WHERE id=? AND (region IS NULL OR region='')").run(region, uid);
      }
    } catch {}
  }
  return { id: reportId, deduped: false, banned: !!banned, scene, server_ip: serverIp,
    client_ip: r.clientIp, ip_match: !!(r.clientIp && r.clientIp === serverIp),
    ip_region: ipRegion, region, location_status: r.locationStatus };
}

const userRouter = express.Router();
const __devHits114 = new Map();
function devRate114(req, res) { const now0 = Date.now(); const arr = (__devHits114.get(req.userId) || []).filter(x => now0 - x < 60000); if (arr.length >= 20) { err(res, 429, '设备上报过于频繁'); return false; } arr.push(now0); __devHits114.set(req.userId, arr); return true; }
userRouter.post('/v114/device/report', auth, (req, res) => {
  if (!hasServerConsent(req.userId)) return err(res, 403, '未同意协议，不采集', { code_name: 'NO_CONSENT' });
  if (!devRate114(req, res)) return;
  const out = recordReport(req, req.userId, req.body || {});
  if (req.userId) { try { require('./v113').syncFaceBackup(req.userId); } catch {} }
  if (out.banned) return err(res, 403, '该设备已被拉黑，如有疑问请联系管理员', { device_banned: true, report_id: out.id });
  ok(res, out);
});
/* 打开 App（已登录态）：心跳与老用户补报同一落库口径，同设备同日去重 */
userRouter.post('/v114/device/heartbeat', auth, (req, res) => {
  if (!hasServerConsent(req.userId)) return err(res, 403, '未同意协议，不采集', { code_name: 'NO_CONSENT' });
  const out = recordReport(req, req.userId, req.body || {}, 'app_open');
  if (out.banned) return err(res, 403, '该设备已被拉黑，如有疑问请联系管理员', { device_banned: true, report_id: out.id });
  ok(res, { ...out, heartbeat: true });
});
userRouter.post('/v114/device/backfill', auth, (req, res) => {
  if (!hasServerConsent(req.userId)) return err(res, 403, '未同意协议，不采集', { code_name: 'NO_CONSENT' });
  const out = recordReport(req, req.userId, req.body || {}, 'backfill');
  if (out.banned) return err(res, 403, '该设备已被拉黑，如有疑问请联系管理员', { device_banned: true, report_id: out.id });
  ok(res, { ...out, backfill: true });
});
userRouter.get('/v114/device/report-status', auth, (req, res) => {
  const last = db.prepare('SELECT id, scene, server_ip, ip_region, region, city, location_status, created_at FROM device_reports WHERE user_id=? ORDER BY id DESC LIMIT 1').get(req.userId);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = db.prepare('SELECT COUNT(*) c FROM device_reports WHERE user_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
  ok(res, { has_report: !!last, last_report: last || null, reports_today: today,
    need_backfill: !last || last.created_at < dayStart.getTime() });
});

/* ================= 2) NFC 业务 =================
 * 凭证：base64url(payload).HMAC-SHA256 签名，payload 含 kind/uid/iat/exp/nonce，
 * 防篡改+过期+（红包/名片）服务端状态防重放。开关存 site_settings 默认开。 */
const NFC_SWITCHES = {
  nfc_enabled: 'NFC 总开关', nfc_card_enabled: 'NFC 名片', nfc_friend_enabled: '碰一碰加好友',
  nfc_redpacket_enabled: 'NFC 红包', nfc_checkin_enabled: 'NFC 打卡', nfc_tag_enabled: 'NFC 标签',
};
const BT_SWITCHES = {
  bluetooth_enabled: '蓝牙总开关', bluetooth_transfer_enabled: '蓝牙传输日志',
  bluetooth_pairing_enabled: '蓝牙配对记录',
};
function nfcConfig() {
  const switches = {};
  for (const k of Object.keys(NFC_SWITCHES)) switches[k] = switchOn(k) ? 1 : 0;
  return { switches, labels: NFC_SWITCHES,
    enabled: switches.nfc_enabled, master_on: switches.nfc_enabled, nfc_enabled: switches.nfc_enabled,
    friend_enabled: switches.nfc_friend_enabled, redpacket_enabled: switches.nfc_redpacket_enabled,
    checkin_enabled: switches.nfc_checkin_enabled, card_enabled: switches.nfc_card_enabled,
    tag_enabled: switches.nfc_tag_enabled,
    redpacket_expire_hours: Math.floor(N(getSetting('nfc_redpacket_expire_hours', '24'), 1, 720, 24)),
    redpacket_max_cents: Math.floor(N(getSetting('nfc_redpacket_max_cents', '50000'), 100, 100000000, 50000)) };
}
function btConfig() {
  const switches = {};
  for (const k of Object.keys(BT_SWITCHES)) switches[k] = switchOn(k) ? 1 : 0;
  const policy = getSetting('bluetooth_disconnect_policy', 'idle');
  return { switches, labels: BT_SWITCHES,
    enabled: switches.bluetooth_enabled, master_on: switches.bluetooth_enabled,
    bluetooth_enabled: switches.bluetooth_enabled,
    transfer_enabled: switches.bluetooth_transfer_enabled,
    pairing_enabled: switches.bluetooth_pairing_enabled,
    disconnect_policy: ['idle', 'after_transfer', 'manual', 'never'].includes(policy) ? policy : 'idle',
    idle_timeout_sec: Math.floor(N(getSetting('bluetooth_idle_timeout_sec', '300'), 10, 86400, 300)),
    max_file_mb: Math.floor(N(getSetting('bluetooth_max_file_mb', '100'), 1, 10240, 100)) };
}
function nfcGate(res, key) {
  if (!switchOn('nfc_enabled')) { err(res, 403, 'NFC 功能已被管理员关闭'); return false; }
  if (key && !switchOn(key)) { err(res, 403, (NFC_SWITCHES[key] || '该 NFC 功能') + '已被管理员关闭'); return false; }
  return true;
}
function btGate(res, key) {
  if (!switchOn('bluetooth_enabled')) { err(res, 403, '蓝牙功能已被管理员关闭'); return false; }
  if (key && !switchOn(key)) { err(res, 403, (BT_SWITCHES[key] || '该蓝牙功能') + '已被管理员关闭'); return false; }
  return true;
}
/* 30 秒冷却限流：同用户同动作 30 秒内超 10 次触发 30 秒冷却（服务端计时） */
const nfcCooldown = new Map();
function cooldownGate(req, res, action, max = 10) {
  const key = req.userId + ':' + action;
  const t = now();
  let st = nfcCooldown.get(key);
  if (!st) { st = { hits: [], until: 0 }; nfcCooldown.set(key, st); }
  if (st.until > t) {
    const wait = Math.ceil((st.until - t) / 1000);
    res.setHeader('Retry-After', String(wait));
    err(res, 429, '操作过于频繁，请等待 ' + wait + ' 秒后重试', { retry_after: wait, cooldown: true });
    return false;
  }
  st.hits = st.hits.filter(x => t - x < 30000);
  st.hits.push(t);
  if (st.hits.length > max) { st.until = t + 30000; st.hits = []; }
  if (nfcCooldown.size > 50000) for (const [k, v] of nfcCooldown) if (v.until < t && !v.hits.length) nfcCooldown.delete(k);
  return true;
}
function signCredential(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update('v114-nfc:' + body).digest('hex');
  return body + '.' + sig;
}
function verifyCredential(credential, expectKind) {
  try {
    const [body, sig] = String(credential || '').split('.');
    if (!body || !sig) return { error: '凭证格式不正确' };
    const expect = crypto.createHmac('sha256', JWT_SECRET).update('v114-nfc:' + body).digest('hex');
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) {
      return { error: '凭证签名校验失败（可能已被篡改）' };
    }
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (expectKind && payload.kind !== expectKind) return { error: '凭证类型不匹配' };
    if (payload.exp && payload.exp < now()) return { error: '凭证已过期，请重新碰一碰' };
    return { payload };
  } catch { return { error: '凭证解析失败' }; }
}
function nfcRecord(req, type, peerId, tagUid, amountCents, detail, status) {
  try {
    const info = db.prepare(`INSERT INTO nfc_records(user_id, peer_id, type, tag_uid, amount_cents, detail_enc, status, ip, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(req.userId || 0, peerId || 0, S(type, 30), S(tagUid, 80),
      Math.floor(Number(amountCents) || 0), crypt.encrypt(JSON.stringify(detail || {}).slice(0, 2000)),
      status || 'ok', S(req.ip, 60), now());
    return Number(info.lastInsertRowid);
  } catch { return 0; }
}
const publicUserLite = u => u && ({ id: u.id, account: u.account, username: u.username, avatar: u.avatar || '' });

userRouter.get('/v114/nfc/config', auth, (req, res) => ok(res, nfcConfig()));
userRouter.get('/v114/bluetooth/config', auth, (req, res) => ok(res, btConfig()));

/* NFC 名片凭证（短时有效，防截图转发重放：默认 5 分钟，后台不可配时长写死安全口径） */
userRouter.post('/v114/nfc/card/credential', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_card_enabled')) return;
  if (!cooldownGate(req, res, 'card_credential')) return;
  const exp = now() + 5 * 60000;
  const credential = signCredential({ v: 1, kind: 'card', uid: req.userId, iat: now(), exp,
    nonce: crypto.randomBytes(8).toString('hex') });
  const me = db.prepare('SELECT id, account, username, avatar FROM users WHERE id=?').get(req.userId);
  nfcRecord(req, 'card_credential', 0, '', 0, { exp });
  ok(res, { credential, expires_at: exp, user: publicUserLite(me) });
});
/* 碰一碰加好友：解析对方名片凭证 → 按对方 add_friend_mode 直加或发申请；30 秒内同对去重 */
function touchFriend(req, res) {
  if (!nfcGate(res, 'nfc_friend_enabled')) return;
  if (!cooldownGate(req, res, 'friend_touch')) return;
  const v = verifyCredential((req.body || {}).credential, 'card');
  if (v.error) return err(res, 400, v.error);
  const peerId = Math.floor(Number(v.payload.uid));
  if (!peerId || peerId === req.userId) return err(res, 400, '不能添加自己为好友');
  const target = db.prepare('SELECT id, account, username, avatar, add_friend_mode, is_ai, status FROM users WHERE id=?').get(peerId);
  if (!target || target.status !== 'active') return err(res, 404, '对方不存在或账号不可用');
  if (Number(target.is_ai) === 1) return err(res, 400, 'AI 助手是系统联系人，不能添加为好友');
  if (target.add_friend_mode === 'none') return err(res, 403, '对方已关闭好友申请');
  if (db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(peerId, req.userId)) {
    return err(res, 403, '对方已将你拉黑，无法添加');
  }
  if (db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(req.userId, peerId)) {
    return err(res, 400, '你已拉黑对方，请先解除拉黑再添加');
  }
  const dup = db.prepare(`SELECT id FROM nfc_records WHERE user_id=? AND peer_id=? AND type='friend_touch' AND created_at>=?`)
    .get(req.userId, peerId, now() - 30000);
  const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, peerId);
  if (isFriend) {
    nfcRecord(req, 'friend_touch', peerId, '', 0, { relation: 'already_friend' });
    return ok(res, { relation: 'already_friend', user: publicUserLite(target), deduped: !!dup });
  }
  let relation;
  if (target.add_friend_mode === 'direct') {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO friend_requests(from_id, to_id, message, status, created_at) VALUES (?,?,?,?,?)')
        .run(req.userId, peerId, 'NFC 碰一碰添加', 'accepted', now());
      const gMe = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(req.userId);
      const gTa = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(peerId);
      db.prepare('INSERT OR IGNORE INTO friends(user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)').run(req.userId, peerId, gMe ? gMe.id : null, now());
      db.prepare('INSERT OR IGNORE INTO friends(user_id, friend_id, group_id, created_at) VALUES (?,?,?,?)').run(peerId, req.userId, gTa ? gTa.id : null, now());
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    relation = 'friend';
  } else {
    const pending = db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(req.userId, peerId);
    if (!pending) {
      db.prepare('INSERT INTO friend_requests(from_id, to_id, message, status, created_at) VALUES (?,?,?,?,?)')
        .run(req.userId, peerId, 'NFC 碰一碰添加', 'pending', now());
    }
    relation = 'pending';
  }
  nfcRecord(req, 'friend_touch', peerId, '', 0, { relation });
  ok(res, { relation, user: publicUserLite(target), deduped: !!dup });
}
userRouter.post('/v114/nfc/card/resolve', auth, ah(async (req, res) => touchFriend(req, res)));
userRouter.post('/v114/nfc/friend/touch', auth, ah(async (req, res) => touchFriend(req, res)));

/* NFC 红包：创建验支付密码（同现有红包永不免密）扣款进托管，凭证签名+有效期，
 * 领取防重复（状态机 active→claimed 原子更新），过期/取消退回发包人，账单流水齐全。 */
function settleNfcRedpacket(p) {
  if (p.status === 'active' && p.expires_at < now()) {
    const upd = db.prepare("UPDATE nfc_redpackets SET status='expired' WHERE id=? AND status='active'").run(p.id);
    if (upd.changes) {
      try { require('./wallet').credit(p.sender_id, p.amount_cents, 'nfc_redpacket_refund', 0, 'NFC' + p.id, 'NFC 红包过期退回'); } catch {}
    }
    return 'expired';
  }
  return p.status;
}
userRouter.post('/v114/nfc/redpacket/create', auth, idemMiddleware('v114:nfc-redpacket-create'), (req, res) => { /* fix1301 扣款托管统一幂等 */
  if (!nfcGate(res, 'nfc_redpacket_enabled')) return;
  if (!cooldownGate(req, res, 'redpacket_create')) return;
  const cfg = nfcConfig();
  const amount = Math.floor(Number((req.body || {}).amount_cents));
  const blessing = S((req.body || {}).blessing || '恭喜发财，大吉大利', 30);
  if (!Number.isInteger(amount) || amount < 1) return err(res, 400, '红包金额至少 ¥0.01');
  if (amount > cfg.redpacket_max_cents) return err(res, 400, 'NFC 红包单笔不能超过 ¥' + (cfg.redpacket_max_cents / 100).toFixed(2));
  const wallet = require('./wallet');
  const pw = wallet.verifyPayAuth(req.userId, amount, req, { allowExempt: false });
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  const expiresAt = now() + cfg.redpacket_expire_hours * 3600000;
  let packetId;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!wallet.debit(req.userId, amount, 'nfc_redpacket_out', 0, '', blessing)) {
      throw new Error(wallet.debitFailMsg(req.userId, amount, 'nfc_redpacket_out'));
    }
    const info = db.prepare(`INSERT INTO nfc_redpackets(sender_id, amount_cents, blessing, status, expires_at, created_at)
      VALUES (?,?,?,'active',?,?)`).run(req.userId, amount, blessing, expiresAt, now());
    packetId = Number(info.lastInsertRowid);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return err(res, 400, e.message); }
  const credential = signCredential({ v: 1, kind: 'redpacket', packet_id: packetId, uid: req.userId,
    amount_cents: amount, iat: now(), exp: expiresAt, nonce: crypto.randomBytes(8).toString('hex') });
  nfcRecord(req, 'redpacket_create', 0, '', amount, { packet_id: packetId, expires_at: expiresAt });
  ok(res, { packet_id: packetId, credential, amount_cents: amount, blessing, expires_at: expiresAt,
    balance_cents: wallet.walletOf(req.userId).balance_cents });
});
userRouter.post('/v114/nfc/redpacket/claim', auth, idemMiddleware('v114:nfc-redpacket-claim'), (req, res) => { /* fix1301 领取统一幂等（状态机外再加回放） */
  if (!nfcGate(res, 'nfc_redpacket_enabled')) return;
  if (!cooldownGate(req, res, 'redpacket_claim')) return;
  const v = verifyCredential((req.body || {}).credential, 'redpacket');
  if (v.error) return err(res, 400, v.error);
  const packetId = Math.floor(Number(v.payload.packet_id));
  const p = db.prepare('SELECT * FROM nfc_redpackets WHERE id=?').get(packetId);
  if (!p) return err(res, 404, '红包不存在');
  if (p.sender_id === req.userId) return err(res, 400, '不能领取自己发的 NFC 红包');
  if (settleNfcRedpacket(p) !== 'active') {
    nfcRecord(req, 'redpacket_claim', p.sender_id, '', p.amount_cents, { packet_id: packetId, result: p.status }, 'rejected');
    return err(res, 400, p.status === 'claimed' ? '红包已被领取' : '红包已过期，余额已退回发包人');
  }
  const wallet = require('./wallet');
  db.exec('BEGIN IMMEDIATE');
  try {
    const upd = db.prepare("UPDATE nfc_redpackets SET status='claimed', claimed_by=?, claimed_at=? WHERE id=? AND status='active'")
      .run(req.userId, now(), packetId);
    if (!upd.changes) { db.exec('ROLLBACK'); return err(res, 400, '红包已被领取'); }
    wallet.credit(req.userId, p.amount_cents, 'nfc_redpacket_in', p.sender_id, 'NFC' + packetId, p.blessing);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return err(res, 400, e.message); }
  nfcRecord(req, 'redpacket_claim', p.sender_id, '', p.amount_cents, { packet_id: packetId });
  const sender = db.prepare('SELECT id, account, username, avatar FROM users WHERE id=?').get(p.sender_id);
  ok(res, { packet_id: packetId, amount_cents: p.amount_cents, blessing: p.blessing,
    sender: publicUserLite(sender), balance_cents: wallet.walletOf(req.userId).balance_cents });
});
userRouter.get('/v114/nfc/redpacket/:id', auth, (req, res) => {
  const p = db.prepare('SELECT * FROM nfc_redpackets WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!p || (p.sender_id !== req.userId && p.claimed_by !== req.userId)) return err(res, 404, '红包不存在');
  p.status = settleNfcRedpacket(p);
  ok(res, p);
});
userRouter.post('/v114/nfc/redpacket/:id/cancel', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_redpacket_enabled')) return;
  const p = db.prepare('SELECT * FROM nfc_redpackets WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!p || p.sender_id !== req.userId) return err(res, 404, '红包不存在');
  if (settleNfcRedpacket(p) !== 'active') return err(res, 400, '红包已' + (p.status === 'claimed' ? '被领取' : '过期') + '，不能取消');
  db.exec('BEGIN IMMEDIATE');
  try {
    const upd = db.prepare("UPDATE nfc_redpackets SET status='cancelled' WHERE id=? AND status='active'").run(p.id);
    if (!upd.changes) { db.exec('ROLLBACK'); return err(res, 400, '红包状态已变化'); }
    require('./wallet').credit(req.userId, p.amount_cents, 'nfc_redpacket_refund', 0, 'NFC' + p.id, 'NFC 红包取消退回');
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return err(res, 400, e.message); }
  nfcRecord(req, 'redpacket_cancel', 0, '', p.amount_cents, { packet_id: p.id });
  ok(res, { packet_id: p.id, refunded_cents: p.amount_cents,
    balance_cents: require('./wallet').walletOf(req.userId).balance_cents });
});

/* NFC 打卡：同用户同标签同日幂等（重复碰只回 already，不重复计数） */
userRouter.post('/v114/nfc/checkin', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_checkin_enabled')) return;
  if (!cooldownGate(req, res, 'checkin', 30)) return;
  const b = req.body || {};
  let tagKey = S(b.tag_uid || b.tagUid || b.place || 'default', 80);
  if (b.credential) {
    const v = verifyCredential(b.credential, 'tag');
    if (v.error) return err(res, 400, v.error);
    tagKey = S(v.payload.tag_uid || ('tag:' + v.payload.tag_id), 80);
  }
  const day = new Date(); const dayStr = day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0');
  const info = db.prepare('INSERT OR IGNORE INTO nfc_checkins(user_id, tag_key, place, day, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, tagKey, S(b.place, 80), dayStr, now());
  const row = db.prepare('SELECT * FROM nfc_checkins WHERE user_id=? AND tag_key=? AND day=?').get(req.userId, tagKey, dayStr);
  const already = !info.changes;
  if (!already) nfcRecord(req, 'checkin', 0, tagKey, 0, { place: S(b.place, 80), day: dayStr });
  const total = db.prepare('SELECT COUNT(*) c FROM nfc_checkins WHERE user_id=?').get(req.userId).c;
  ok(res, { checkin: row, already, day: dayStr, total_checkins: total });
});
userRouter.get('/v114/nfc/checkins', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM nfc_checkins WHERE user_id=?').get(req.userId).c;
  const list = db.prepare('SELECT * FROM nfc_checkins WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?').all(req.userId, size, offset);
  ok(res, { list, total, page, size });
});

/* NFC 标签注册/列表/删除 + 主题/WiFi/主页载荷签名校验。
 * 载荷加密落库；签名凭证防篡改，resolve 验签后才回载荷（WiFi 密码即分享目的）。 */
const TAG_KINDS = ['theme', 'wifi', 'homepage', 'checkin', 'custom'];
function tagOut(r, withPayload) {
  let payload = null;
  if (withPayload && r.payload_enc) { try { payload = JSON.parse(crypt.decrypt(r.payload_enc)); } catch {} }
  return { id: r.id, user_id: r.user_id, tag_uid: r.tag_uid, name: r.name, kind: r.kind,
    status: r.status, created_at: r.created_at, updated_at: r.updated_at, ...(withPayload ? { payload } : {}) };
}
userRouter.post('/v114/nfc/tags', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_tag_enabled')) return;
  if (!cooldownGate(req, res, 'tag_register')) return;
  const b = req.body || {};
  const kind = TAG_KINDS.includes(b.kind) ? b.kind : 'custom';
  const payload = (b.payload && typeof b.payload === 'object') ? b.payload : {};
  const info = db.prepare(`INSERT INTO nfc_tags(user_id, tag_uid, name, kind, payload_enc, status, created_at, updated_at)
    VALUES (?,?,?,?,?,'active',?,?)`).run(req.userId, S(b.tag_uid || b.tagUid, 80), S(b.name || kind, 60),
    kind, crypt.encrypt(JSON.stringify(payload).slice(0, 4000)), now(), now());
  const id = Number(info.lastInsertRowid);
  const row = db.prepare('SELECT * FROM nfc_tags WHERE id=?').get(id);
  const credential = signCredential({ v: 1, kind: 'tag', tag_id: id, tag_uid: row.tag_uid,
    tag_kind: kind, uid: req.userId, iat: now(), exp: 0, nonce: crypto.randomBytes(8).toString('hex') });
  nfcRecord(req, 'tag_register', 0, row.tag_uid, 0, { tag_id: id, kind });
  ok(res, { tag: tagOut(row, true), credential });
});
userRouter.get('/v114/nfc/tags', auth, (req, res) => {
  const rows = db.prepare("SELECT * FROM nfc_tags WHERE user_id=? AND status='active' ORDER BY id DESC LIMIT 100").all(req.userId);
  ok(res, { list: rows.map(r => tagOut(r, true)), total: rows.length });
});
userRouter.delete('/v114/nfc/tags/:id', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM nfc_tags WHERE id=? AND user_id=?').get(Math.floor(Number(req.params.id)), req.userId);
  if (!row) return err(res, 404, '标签不存在');
  db.prepare("UPDATE nfc_tags SET status='deleted', updated_at=? WHERE id=?").run(now(), row.id);
  nfcRecord(req, 'tag_delete', 0, row.tag_uid, 0, { tag_id: row.id });
  ok(res, { deleted: true, id: row.id });
});
userRouter.post('/v114/nfc/tags/resolve', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_tag_enabled')) return;
  if (!cooldownGate(req, res, 'tag_resolve', 30)) return;
  const b = req.body || {};
  let row = null;
  if (b.credential) {
    const v = verifyCredential(b.credential, 'tag');
    if (v.error) return err(res, 400, v.error);
    row = db.prepare("SELECT * FROM nfc_tags WHERE id=? AND status='active'").get(Math.floor(Number(v.payload.tag_id)));
  } else if (b.tag_uid || b.tagUid) {
    row = db.prepare("SELECT * FROM nfc_tags WHERE tag_uid=? AND status='active' ORDER BY id DESC LIMIT 1").get(S(b.tag_uid || b.tagUid, 80));
  }
  if (!row) return err(res, 404, '标签不存在或已删除');
  nfcRecord(req, 'tag_resolve', row.user_id, row.tag_uid, 0, { tag_id: row.id, kind: row.kind });
  ok(res, { tag: tagOut(row, true) });
});
/* 独立载荷签名（不落标签表）：主题/WiFi/主页一次性分享凭证，默认 24 小时有效 */
userRouter.post('/v114/nfc/payload/sign', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_tag_enabled')) return;
  if (!cooldownGate(req, res, 'payload_sign')) return;
  const b = req.body || {};
  const kind = TAG_KINDS.includes(b.kind) ? b.kind : 'custom';
  const payload = (b.payload && typeof b.payload === 'object') ? b.payload : {};
  const exp = now() + Math.floor(N(b.expire_hours, 1, 720, 24)) * 3600000;
  const credential = signCredential({ v: 1, kind: 'payload', payload_kind: kind, uid: req.userId,
    payload_enc: crypt.encrypt(JSON.stringify(payload).slice(0, 4000)), iat: now(), exp,
    nonce: crypto.randomBytes(8).toString('hex') });
  nfcRecord(req, 'payload_sign', 0, '', 0, { kind });
  ok(res, { credential, kind, expires_at: exp });
});
userRouter.post('/v114/nfc/payload/verify', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_tag_enabled')) return;
  const v = verifyCredential((req.body || {}).credential, 'payload');
  if (v.error) return err(res, 400, v.error);
  let payload = null;
  try { payload = JSON.parse(crypt.decrypt(v.payload.payload_enc)); } catch { return err(res, 400, '载荷解密失败'); }
  nfcRecord(req, 'payload_verify', v.payload.uid, '', 0, { kind: v.payload.payload_kind });
  ok(res, { kind: v.payload.payload_kind, payload, owner_id: v.payload.uid, expires_at: v.payload.exp });
});

/* ================= 3) 蓝牙传输/配对日志 ================= */
userRouter.post('/v114/bluetooth/transfer/report', auth, (req, res) => {
  if (!btGate(res, 'bluetooth_transfer_enabled')) return;
  if (!cooldownGate(req, res, 'bt_transfer', 60)) return;
  const b = req.body || {};
  const info = db.prepare(`INSERT INTO bluetooth_transfers(user_id, peer_id, device_name, direction, file_name, size_bytes, status, duration_ms, detail_enc, ip, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, Math.floor(Number(b.peer_id || b.peerId)) || 0,
    S(b.device_name || b.deviceName, 80), b.direction === 'receive' ? 'receive' : 'send',
    S(b.file_name || b.fileName, 200), Math.floor(N(b.size_bytes || b.size, 0, 1e12, 0)),
    ['ok', 'failed', 'cancelled'].includes(b.status) ? b.status : 'ok',
    Math.floor(N(b.duration_ms, 0, 86400000, 0)),
    crypt.encrypt(JSON.stringify(b).slice(0, 2000)), S(req.ip, 60), now());
  ok(res, { id: Number(info.lastInsertRowid), saved: true });
});
userRouter.get('/v114/bluetooth/transfers', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM bluetooth_transfers WHERE user_id=?').get(req.userId).c;
  const list = db.prepare('SELECT id, peer_id, device_name, direction, file_name, size_bytes, status, duration_ms, created_at FROM bluetooth_transfers WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(req.userId, size, offset);
  ok(res, { list, total, page, size });
});
userRouter.post('/v114/bluetooth/pairing/report', auth, (req, res) => {
  if (!btGate(res, 'bluetooth_pairing_enabled')) return;
  if (!cooldownGate(req, res, 'bt_pairing', 60)) return;
  const b = req.body || {};
  // 蓝牙地址只存哈希，不存明文 MAC
  const addrRaw = b.device_addr || b.deviceAddr || b.mac || b.address || b.addr;
  const addrHash = addrRaw
    ? sha256('v114-bt:' + S(addrRaw, 40).toLowerCase()) : S(b.device_addr_hash, 64);
  const info = db.prepare(`INSERT INTO bluetooth_pairings(user_id, peer_id, device_name, device_addr_hash, result, ip, created_at)
    VALUES (?,?,?,?,?,?,?)`).run(req.userId, Math.floor(Number(b.peer_id || b.peerId)) || 0,
    S(b.device_name || b.deviceName, 80), addrHash,
    ['paired', 'failed', 'unpaired'].includes(b.result) ? b.result : 'paired', S(req.ip, 60), now());
  ok(res, { id: Number(info.lastInsertRowid), saved: true });
});
userRouter.get('/v114/bluetooth/pairings', auth, (req, res) => {
  const { page, size, offset } = pageOf(req);
  const total = db.prepare('SELECT COUNT(*) c FROM bluetooth_pairings WHERE user_id=?').get(req.userId).c;
  const list = db.prepare('SELECT id, peer_id, device_name, result, created_at FROM bluetooth_pairings WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(req.userId, size, offset);
  ok(res, { list, total, page, size });
});

/* ================= 4) 后台：NFC / 蓝牙记录与开关 ================= */
const adminRouter = express.Router();
adminRouter.use(['/nfc', '/bluetooth', '/users'], adminAuth);

adminRouter.get('/nfc/config', requireAnyPerm('security', 'system', 'users'), (req, res) => ok(res, nfcConfig()));
function saveNfcConfig(req, res) {
  const b = req.body || {};
  const sw = (b.switches && typeof b.switches === 'object') ? b.switches : b;
  for (const k of Object.keys(NFC_SWITCHES)) {
    if (sw[k] !== undefined) setSetting(k, sw[k] ? '1' : '0');
  }
  const alias = { enabled: 'nfc_enabled', master_on: 'nfc_enabled', friend_enabled: 'nfc_friend_enabled',
    redpacket_enabled: 'nfc_redpacket_enabled', checkin_enabled: 'nfc_checkin_enabled',
    card_enabled: 'nfc_card_enabled', tag_enabled: 'nfc_tag_enabled' };
  for (const [k, target] of Object.entries(alias)) {
    if (b[k] !== undefined) setSetting(target, b[k] ? '1' : '0');
  }
  if (b.redpacket_expire_hours !== undefined || b.expire_hours !== undefined) {
    setSetting('nfc_redpacket_expire_hours', Math.floor(N(b.redpacket_expire_hours != null ? b.redpacket_expire_hours : b.expire_hours, 1, 720, 24)));
  }
  if (b.redpacket_max_cents !== undefined) {
    setSetting('nfc_redpacket_max_cents', Math.floor(N(b.redpacket_max_cents, 100, 100000000, 50000)));
  }
  audit(req, 'nfc_config', 'site_settings', 0, nfcConfig());
  ok(res, nfcConfig());
}
adminRouter.put('/nfc/config', requireAnyPerm('security', 'system'), saveNfcConfig);
adminRouter.post('/nfc/config', requireAnyPerm('security', 'system'), saveNfcConfig);
adminRouter.get('/nfc/records', requireAnyPerm('security', 'users', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const w = [], vals = [];
  if (req.query.type) { w.push('r.type=?'); vals.push(S(req.query.type, 30)); }
  if (req.query.user_id) { w.push('r.user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  if (req.query.q) { w.push('(u.account LIKE ? OR u.username LIKE ? OR r.tag_uid LIKE ?)'); const like = '%' + S(req.query.q, 60) + '%'; vals.push(like, like, like); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM nfc_records r LEFT JOIN users u ON u.id=r.user_id ' + where).get(...vals).c;
  const rows = db.prepare(`SELECT r.id, r.user_id, r.peer_id, r.type, r.tag_uid, r.amount_cents, r.status, r.ip, r.created_at,
      u.account, u.username, pu.username AS peer_name FROM nfc_records r
      LEFT JOIN users u ON u.id=r.user_id LEFT JOIN users pu ON pu.id=r.peer_id ${where}
    ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  const stats = db.prepare('SELECT type, COUNT(*) c, COALESCE(SUM(amount_cents),0) amt FROM nfc_records GROUP BY type').all();
  ok(res, { list: rows, total, page, size, stats });
});
adminRouter.get('/nfc/redpackets', requireAnyPerm('security', 'wallet', 'users'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const w = [], vals = [];
  if (req.query.status) { w.push('p.status=?'); vals.push(S(req.query.status, 20)); }
  if (req.query.user_id) { w.push('p.sender_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM nfc_redpackets p ' + where).get(...vals).c;
  const rows = db.prepare(`SELECT p.*, u.account AS sender_account, u.username AS sender_name
    FROM nfc_redpackets p LEFT JOIN users u ON u.id=p.sender_id ${where}
    ORDER BY p.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  rows.forEach(p => { p.status = settleNfcRedpacket(p); });
  ok(res, { list: rows, total, page, size });
});
adminRouter.get('/nfc/tags', requireAnyPerm('security', 'users'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const w = [], vals = [];
  if (req.query.user_id) { w.push('t.user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  if (req.query.kind) { w.push('t.kind=?'); vals.push(S(req.query.kind, 20)); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM nfc_tags t ' + where).get(...vals).c;
  const rows = db.prepare(`SELECT t.*, u.account, u.username FROM nfc_tags t LEFT JOIN users u ON u.id=t.user_id ${where}
    ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  // 后台列表不回载荷明文（WiFi 密码等），只回元信息
  ok(res, { list: rows.map(r => ({ ...tagOut(r, false), account: r.account, username: r.username })), total, page, size });
});
adminRouter.delete('/nfc/tags/:id', requireAnyPerm('security', 'system'), (req, res) => {
  const row = db.prepare('SELECT * FROM nfc_tags WHERE id=?').get(Math.floor(Number(req.params.id)));
  if (!row) return err(res, 404, '标签不存在');
  db.prepare("UPDATE nfc_tags SET status='deleted', updated_at=? WHERE id=?").run(now(), row.id);
  audit(req, 'nfc_tag_delete', 'nfc_tag', row.id, { user_id: row.user_id, kind: row.kind });
  ok(res, { deleted: true, id: row.id });
});
adminRouter.get('/bluetooth/config', requireAnyPerm('security', 'system', 'users'), (req, res) => ok(res, btConfig()));
function saveBtConfig(req, res) {
  const b = req.body || {};
  const sw = (b.switches && typeof b.switches === 'object') ? b.switches : b;
  for (const k of Object.keys(BT_SWITCHES)) {
    if (sw[k] !== undefined) setSetting(k, sw[k] ? '1' : '0');
  }
  if (b.enabled !== undefined || b.master_on !== undefined) {
    setSetting('bluetooth_enabled', (b.enabled != null ? b.enabled : b.master_on) ? '1' : '0');
  }
  if (b.transfer_enabled !== undefined) setSetting('bluetooth_transfer_enabled', b.transfer_enabled ? '1' : '0');
  if (b.pairing_enabled !== undefined) setSetting('bluetooth_pairing_enabled', b.pairing_enabled ? '1' : '0');
  if (['idle', 'after_transfer', 'manual', 'never'].includes(b.disconnect_policy)) {
    setSetting('bluetooth_disconnect_policy', b.disconnect_policy);
  }
  if (b.idle_timeout_sec !== undefined) setSetting('bluetooth_idle_timeout_sec', Math.floor(N(b.idle_timeout_sec, 10, 86400, 300)));
  if (b.max_file_mb !== undefined) setSetting('bluetooth_max_file_mb', Math.floor(N(b.max_file_mb, 1, 10240, 100)));
  audit(req, 'bluetooth_config', 'site_settings', 0, btConfig());
  ok(res, btConfig());
}
adminRouter.put('/bluetooth/config', requireAnyPerm('security', 'system'), saveBtConfig);
adminRouter.post('/bluetooth/config', requireAnyPerm('security', 'system'), saveBtConfig);
adminRouter.get('/bluetooth/records', requireAnyPerm('security', 'users', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const w = [], vals = [];
  if (req.query.user_id) { w.push('t.user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  if (req.query.status) { w.push('t.status=?'); vals.push(S(req.query.status, 20)); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM bluetooth_transfers t ' + where).get(...vals).c;
  const rows = db.prepare(`SELECT t.id, t.user_id, t.peer_id, t.device_name, t.direction, t.file_name,
      t.size_bytes, t.status, t.duration_ms, t.ip, t.created_at, u.account, u.username
    FROM bluetooth_transfers t LEFT JOIN users u ON u.id=t.user_id ${where}
    ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  ok(res, { list: rows, total, page, size });
});
/* 前端 v114 蓝牙页契约：GET /bluetooth/logs 合并传输+配对日志（支持 q 搜索） */
adminRouter.get('/bluetooth/logs', requireAnyPerm('security', 'users', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const q = S(req.query.q, 60);
  const uid = Math.floor(Number(req.query.user_id)) || 0;
  const like = '%' + q + '%';
  const tWhere = [], tVals = [], pWhere = [], pVals = [];
  if (uid) { tWhere.push('t.user_id=?'); tVals.push(uid); pWhere.push('t.user_id=?'); pVals.push(uid); }
  if (q) {
    tWhere.push('(u.account LIKE ? OR u.username LIKE ? OR t.device_name LIKE ? OR t.file_name LIKE ?)');
    tVals.push(like, like, like, like);
    pWhere.push('(u.account LIKE ? OR u.username LIKE ? OR t.device_name LIKE ?)');
    pVals.push(like, like, like);
  }
  const tw = tWhere.length ? 'WHERE ' + tWhere.join(' AND ') : '';
  const pw = pWhere.length ? 'WHERE ' + pWhere.join(' AND ') : '';
  const transfers = db.prepare(`SELECT t.id, t.user_id, t.peer_id, t.device_name, t.direction, t.file_name,
      t.size_bytes, t.status, t.duration_ms, t.created_at, u.account, u.username, 'transfer' AS type
    FROM bluetooth_transfers t LEFT JOIN users u ON u.id=t.user_id ${tw} ORDER BY t.id DESC LIMIT 500`).all(...tVals);
  const pairings = db.prepare(`SELECT t.id, t.user_id, t.peer_id, t.device_name, '' AS direction, '' AS file_name,
      0 AS size_bytes, t.result AS status, 0 AS duration_ms, t.created_at, u.account, u.username, 'pairing' AS type
    FROM bluetooth_pairings t LEFT JOIN users u ON u.id=t.user_id ${pw} ORDER BY t.id DESC LIMIT 500`).all(...pVals);
  const all = [...transfers, ...pairings].sort((a, b) => b.created_at - a.created_at);
  ok(res, { list: all.slice(offset, offset + size), total: all.length, page, size });
});
adminRouter.get('/bluetooth/pairings', requireAnyPerm('security', 'users', 'logs'), (req, res) => {
  const { page, size, offset } = pageOf(req);
  const w = [], vals = [];
  if (req.query.user_id) { w.push('t.user_id=?'); vals.push(Math.floor(Number(req.query.user_id))); }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) c FROM bluetooth_pairings t ' + where).get(...vals).c;
  const rows = db.prepare(`SELECT t.id, t.user_id, t.peer_id, t.device_name, t.result, t.ip, t.created_at, u.account, u.username
    FROM bluetooth_pairings t LEFT JOIN users u ON u.id=t.user_id ${where}
    ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...vals, size, offset);
  ok(res, { list: rows, total, page, size });
});

/* ================= 5) 后台用户详情聚合 =================
 * 一页聚合：基本资料/地区/设备全字段/登录历史/人脸四图状态与预览凭证入口/
 * 钱包·会员·贷款/权限状态/NFC·蓝牙记录。
 * 分级沿用现有模式：users 权限看聚合骨架；security/站长才看定位明文、设备号、
 * 人脸预览凭证入口（三权分离：看图仍须走 v113 一次性凭证接口，本接口不直接出图）。 */
adminRouter.get('/users/:id/full-profile', requireAnyPerm('users', 'security'), (req, res) => {
  const uid = Math.floor(Number(req.params.id));
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!u) return err(res, 404, '用户不存在');
  const high = canSeeSensitive(req);
  const { password_hash, vault_pin, vault_pattern, pay_password, sec_answer, app_lock_pin, totp_secret, face_template, ...safeUser } = u; // (v1.15.1) 敏感哈希不下发
  if (!high) { delete safeUser.email; delete safeUser.phone; }
  const { normalizeAdminDailyLimit, ADMIN_DAILY_LIMIT_MAX_CENTS } = require('./wallet');
  safeUser.admin_daily_limit_capped = Number(safeUser.admin_daily_limit_cents) > ADMIN_DAILY_LIMIT_MAX_CENTS;
  safeUser.admin_daily_limit_cents = normalizeAdminDailyLimit(safeUser.admin_daily_limit_cents) || null;
  safeUser.admin_daily_limit_max_cents = ADMIN_DAILY_LIMIT_MAX_CENTS;
  // 设备列表（全字段；敏感字段按权限脱敏）
  let devices = [];
  try {
    devices = db.prepare('SELECT * FROM device_reports WHERE user_id=? ORDER BY id DESC LIMIT 20').all(uid).map(r => {
      let location = null, payload = null;
      if (high && r.location_enc) { try { location = JSON.parse(crypt.decrypt(r.location_enc)); } catch {} }
      if (high && r.payload_enc) { try { payload = JSON.parse(crypt.decrypt(r.payload_enc)); } catch {} }
      let permissions = {};
      try { permissions = JSON.parse(r.permissions_json || '{}'); } catch {}
      return { id: r.id, scene: r.scene || '', brand: r.brand, model: r.model, os: r.os,
        os_version: r.os_version, app_version: r.app_version, platform: r.platform, ua: r.ua,
        device_id: high && r.device_id_enc ? crypt.decrypt(r.device_id_enc) : '',
        device_id_hash: r.device_id_hash ? r.device_id_hash.slice(0, 16) + '…' : '',
        server_ip: r.server_ip, client_ip: r.client_ip, ip_match: !!r.ip_match,
        ip_region: r.ip_region, region: r.region || '', city: r.city || '',
        network_type: r.network_type, carrier: r.carrier,
        location_status: r.location_status, location, permissions,
        detail: payload, banned: !!r.banned, created_at: r.created_at };
    });
  } catch {}
  const latestDevice = devices[0] || null;
  // 地区：用户自设 > 定位城市 > IP 归属，标来源
  const regionInfo = {
    location: u.location || '', region: u.region || '',
    device_region: latestDevice ? latestDevice.region : '',
    device_city: latestDevice ? latestDevice.city : '',
    ip_region: latestDevice ? latestDevice.ip_region : '未知',
    source: u.location ? '用户资料' : (latestDevice && latestDevice.city ? '定位城市回填'
      : (latestDevice && latestDevice.ip_region && latestDevice.ip_region !== '未知' ? 'IP 归属（请求头）' : '未知（无 GeoIP 库）')),
    display: u.location || u.region || (latestDevice && (latestDevice.city || latestDevice.region)) || '未知',
  };
  // 登录历史（v113 新表 + 旧 login_logs 合并）
  let loginHistory = [];
  try {
    if (tableExists('login_history_v113')) {
      loginHistory = db.prepare('SELECT * FROM login_history_v113 WHERE user_id=? ORDER BY id DESC LIMIT 30').all(uid).map(r => {
        let location = null;
        if (high && r.location_enc) { try { location = JSON.parse(crypt.decrypt(r.location_enc)); } catch {} }
        return { id: 'v113-' + r.id, scene: r.scene || '', method: r.method || (r.scene === 'face_login' ? 'face' : 'password'),
          ip: r.ip, client_ip: r.client_ip, ip_match: !!(r.client_ip && r.client_ip === r.ip),
          ip_region: r.ip_region, location_status: r.location_status, location,
          result: r.result, reason: r.reason, ua: r.ua, created_at: r.created_at,
          risk: r.result !== 'ok' && r.result !== 'success' ? 'failed' : (r.client_ip && r.client_ip !== r.ip ? 'ip_mismatch' : 'normal') };
      });
    }
    const old = db.prepare('SELECT * FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 30').all(uid)
      .map(r => ({ id: 'log-' + r.id, scene: 'login', method: 'password', ip: r.ip, client_ip: '',
        ip_match: false, ip_region: '未知', location_status: 'unauthorized', location: null,
        result: 'ok', reason: '', ua: r.ua, created_at: r.created_at, risk: 'normal' }));
    loginHistory = [...loginHistory, ...old].sort((a, b) => b.created_at - a.created_at).slice(0, 30);
  } catch {}
  // 人脸四图状态与预览凭证入口
  let face = { poses: {}, complete: false, has_template: false, can_view_image: high, photos: [] };
  try {
    const rows = tableExists('face_photos')
      ? db.prepare('SELECT id, pose, mime, size, quality, stored, created_at, updated_at FROM face_photos WHERE user_id=? ORDER BY pose').all(uid) : [];
    for (const pose of ['front', 'up', 'left', 'right']) {
      const r = rows.find(x => x.pose === pose);
      face.poses[pose] = r ? { id: r.id, quality: r.quality, size: r.size, stored: !!r.stored, updated_at: r.updated_at } : null;
    }
    face.complete = ['front', 'up', 'left', 'right'].every(p => face.poses[p]);
    face.photos = rows.map(r => ({ ...r, stored: !!r.stored,
      preview: high && r.stored ? {
        ticket_endpoint: '/admin/api/v113/face/users/' + uid + '/photos/' + r.id + '/ticket',
        note: '一次性 60 秒凭证，取图走 v113 接口并记审计（三权分离）',
      } : null }));
    try { face.has_template = !!db.prepare("SELECT user_id FROM user_face_template WHERE user_id=? AND template_enc<>''").get(uid); } catch {}
    try { face.sync = require('./v113').faceSyncStatus(uid); } catch {}
  } catch {}
  // 钱包 / 会员 / 贷款
  let walletInfo = { balance_cents: 0, has_pay_password: false, frozen: false };
  try {
    const w = db.prepare('SELECT balance_cents, pay_password FROM wallets WHERE user_id=?').get(uid);
    if (w) walletInfo = { balance_cents: w.balance_cents, has_pay_password: !!w.pay_password, frozen: false };
    try { const fz = require('../utils/risk').walletFreezeInfo(uid); walletInfo.frozen = !!fz.frozen; walletInfo.frozen_reason = fz.reason || ''; } catch {}
    walletInfo.recent_txns = db.prepare('SELECT id, type, amount_cents, peer_id, note, created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 10').all(uid);
  } catch {}
  const membership = { vip_level: u.vip_level || 0, vip_until: u.vip_until || 0,
    vip_active: !!(u.vip_until && u.vip_until > now() && (u.vip_level || 0) >= 1),
    svip_active: !!(u.vip_until && u.vip_until > now() && (u.vip_level || 0) >= 2) };
  let loans = { list: [], active_count: 0, outstanding_cents: 0 };
  try {
    const rows = db.prepare('SELECT * FROM loans WHERE user_id=? ORDER BY id DESC LIMIT 10').all(uid);
    loans = { list: rows, active_count: rows.filter(r => r.status === 'active' || r.status === 'overdue').length,
      outstanding_cents: rows.filter(r => r.status === 'active' || r.status === 'overdue')
        .reduce((s, r) => s + Math.max(0, (r.principal_cents || 0) - (r.repaid_cents || 0)), 0) };
  } catch {}
  // 权限状态：最近上报的权限快照 + 权限审计/覆写
  let permInfo = { reported: latestDevice ? latestDevice.permissions : {}, overrides: [], recent_audit: [] };
  try {
    if (tableExists('perm_user_overrides')) {
      permInfo.overrides = db.prepare('SELECT * FROM perm_user_overrides WHERE user_id=? ORDER BY id DESC LIMIT 20').all(uid);
    }
    if (tableExists('perm_audit_logs')) {
      permInfo.recent_audit = db.prepare('SELECT * FROM perm_audit_logs WHERE user_id=? ORDER BY id DESC LIMIT 10').all(uid);
    }
  } catch {}
  // NFC / 蓝牙记录
  const nfc = {
    records: db.prepare('SELECT id, peer_id, type, tag_uid, amount_cents, status, ip, created_at FROM nfc_records WHERE user_id=? ORDER BY id DESC LIMIT 20').all(uid),
    tags: db.prepare("SELECT id, tag_uid, name, kind, status, created_at FROM nfc_tags WHERE user_id=? ORDER BY id DESC LIMIT 20").all(uid),
    redpackets_sent: db.prepare('SELECT * FROM nfc_redpackets WHERE sender_id=? ORDER BY id DESC LIMIT 10').all(uid),
    checkins: db.prepare('SELECT * FROM nfc_checkins WHERE user_id=? ORDER BY id DESC LIMIT 10').all(uid),
  };
  const bluetooth = {
    transfers: db.prepare('SELECT id, peer_id, device_name, direction, file_name, size_bytes, status, duration_ms, created_at FROM bluetooth_transfers WHERE user_id=? ORDER BY id DESC LIMIT 20').all(uid),
    pairings: db.prepare('SELECT id, peer_id, device_name, result, created_at FROM bluetooth_pairings WHERE user_id=? ORDER BY id DESC LIMIT 20').all(uid),
  };
  /* (v1.14.2) 仓库奖品 / 兑换记录 / 风险标签 / 无值原因 */
  let warehouse = { list: [], counts: {} }, redeem = { records: [], codes: [] };
  try {
    require('../utils/prize-warehouse').init();
    const rows = db.prepare('SELECT * FROM prize_warehouse WHERE user_id=? ORDER BY id DESC LIMIT 50').all(uid);
    warehouse = { list: rows, counts: rows.reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {}) };
    redeem = {
      records: db.prepare(`SELECT r.*, c.code FROM redeem_records r LEFT JOIN redeem_codes c ON c.id=r.code_id
        WHERE r.user_id=? ORDER BY r.id DESC LIMIT 50`).all(uid),
      codes: db.prepare('SELECT id, code, label, reward_type, amount, used_count, total_limit, enabled, expires_at, source FROM redeem_codes WHERE owner_user_id=? ORDER BY id DESC LIMIT 50').all(uid),
    };
  } catch {}
  const riskTags = [];
  if (u.status === 'banned') riskTags.push('已封禁');
  if (walletInfo.frozen) riskTags.push('钱包冻结');
  if (latestDevice && latestDevice.server_ip && latestDevice.client_ip && !latestDevice.ip_match) riskTags.push('双IP不一致');
  if (latestDevice && latestDevice.location_status && latestDevice.location_status !== 'granted') riskTags.push('定位未授权');
  if (!latestDevice) riskTags.push('无设备上报');
  const missing = {};
  if (!latestDevice) missing.device = '未上报（用户未用新版 App 打开，或未过权限门）';
  if (latestDevice && !latestDevice.city && !latestDevice.region) {
    missing.region = latestDevice.location_status === 'granted'
      ? '已授权定位但未解析到城市（无 GeoIP/逆地理）' : '定位未授权，地区未知';
  }
  if (!face.photos.length) missing.face_photos = face.has_template ? '已录入特征但原图未保存（保存开关关或已自删）' : '未录入人脸';
  if (!warehouse.list.length) missing.warehouse = '暂无中奖记录';
  if (!redeem.records.length) missing.redeem = '暂无兑换记录';
  audit(req, 'user_full_profile', 'user', uid, { view: high ? 'full' : 'basic' });
  ok(res, { user: safeUser, region: regionInfo, devices, latest_device: latestDevice,
    login_history: loginHistory, face, wallet: walletInfo, membership, loans,
    permissions: permInfo, nfc, bluetooth, warehouse, redeem,
    risk_tags: riskTags, missing, fetched_at: now(), can_view_sensitive: high,
    location_track: (() => { // (v1.15.1) 精确轨迹仅 security/站长
      if (!high) return { latest: null, list: [], restricted: true, note: '精确轨迹仅安全权限管理员可见' };
      try {
        require('./location-track').init();
        const rows = db.prepare('SELECT * FROM location_tracks WHERE user_id=? ORDER BY id DESC LIMIT 50').all(uid);
        return { latest: rows[0] || null, list: rows, config: require('./location-track').trackConfig() };
      } catch { return { latest: null, list: [] }; } })() });
});


/* ================= 5) 前端契约适配层（v1.14 整合） =================
 * 用户端 public/js/v114.js 调用 /api/nfc/*、/api/bluetooth/*（无 v114 前缀），
 * 这里映射到上方 /v114/* 真实业务并对齐字段形状（token/amount 元/label 等）。 */
function forward114(req, res, target, bodyMap, dataMap) {
  if (bodyMap) req.body = bodyMap(req.body || {}) || req.body;
  const origJson = res.json.bind(res);
  if (dataMap) {
    res.json = (obj) => {
      try { if (obj && obj.code === 0 && obj.data) obj.data = dataMap(obj.data) || obj.data; } catch {}
      return origJson(obj);
    };
  }
  req.url = target;
  userRouter.handle(req, res, () => err(res, 404, '接口不存在'));
}
userRouter.get('/nfc/config', auth, (req, res) => {
  const c = nfcConfig();
  ok(res, { ...c, enabled: !!c.enabled, max_tag_bytes: 888,
    switches: { card: c.card_enabled, friend: c.friend_enabled, redpacket: c.redpacket_enabled,
      checkin: c.checkin_enabled, music: c.tag_enabled, file: c.tag_enabled,
      theme: c.tag_enabled, wifi: c.tag_enabled, profile: c.card_enabled, bt_handover: c.enabled },
    redpacket: { max: c.redpacket_max_cents / 100, expire_hours: c.redpacket_expire_hours } });
});
userRouter.get('/bluetooth/config', auth, (req, res) => {
  const c = btConfig();
  ok(res, { ...c, enabled: !!c.enabled, chunk_kb: 16,
    switches: { scan: c.enabled, transfer: c.transfer_enabled, offline_chat: c.enabled, pairing: c.pairing_enabled } });
});
userRouter.post('/nfc/card/issue', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/card/credential', null, d => ({ ...d, token: d.credential })));
userRouter.post('/nfc/card/redeem', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/card/resolve',
    b => ({ ...b, credential: b.credential || b.token || '' }),
    d => ({ ...d, already_friend: d.relation === 'already_friend',
      request_sent: d.relation === 'pending' || d.relation === 'friend',
      user: d.user ? { ...d.user, nickname: d.user.username } : d.user })));
userRouter.post('/nfc/redpacket/create', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/redpacket/create',
    b => ({ ...b, amount_cents: b.amount_cents != null ? b.amount_cents : Math.round(Number(b.amount) * 100),
      blessing: b.blessing || b.greeting || '' }),
    d => ({ ...d, id: d.packet_id, token: d.credential, amount: d.amount_cents / 100 })));
userRouter.post('/nfc/redpacket/claim', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/redpacket/claim',
    b => ({ ...b, credential: b.credential || b.token || '' }),
    d => ({ ...d, amount: d.amount_cents / 100, balance: d.balance_cents != null ? d.balance_cents / 100 : undefined })));
userRouter.post('/nfc/checkin/issue', auth, (req, res) => {
  if (!nfcGate(res, 'nfc_checkin_enabled')) return;
  if (!cooldownGate(req, res, 'checkin_issue')) return;
  const label = S((req.body || {}).label || '打卡点', 60);
  const credential = signCredential({ v: 1, kind: 'tag', tag_id: 0,
    tag_uid: 'checkin:' + label, tag_kind: 'checkin', label, uid: req.userId,
    iat: now(), exp: 0, nonce: crypto.randomBytes(8).toString('hex') });
  nfcRecord(req, 'checkin_issue', 0, 'checkin:' + label, 0, { label });
  ok(res, { token: credential, credential, label });
});
userRouter.post('/nfc/checkin', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/checkin',
    b => ({ ...b, credential: b.credential || b.token || '', place: b.place || b.label || '' }),
    d => ({ ...d, points: d.already ? 0 : 10, streak: d.total_checkins })));
const TAG_KIND_MAP = { card: 'custom', redpacket: 'custom', music: 'custom', file: 'custom',
  profile: 'homepage', bt_handover: 'custom' };
userRouter.post('/nfc/tags', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/tags',
    b => ({ ...b, name: b.name || b.label || b.kind || '标签',
      kind: TAG_KIND_MAP[b.kind] || b.kind,
      payload: (b.payload && typeof b.payload === 'object') ? b.payload : { raw: S(b.payload, 2000), kind: b.kind, size: b.size } }),
    d => ({ ...d, id: d.tag && d.tag.id, token: d.credential })));
userRouter.get('/nfc/tags', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/tags', null,
    d => ({ ...d, list: (d.list || []).map(x => ({ ...x, label: x.name,
      size: x.payload && x.payload.size })) })));
userRouter.post('/nfc/tags/clear', auth, (req, res) => {
  const info = db.prepare("UPDATE nfc_tags SET status='deleted', updated_at=? WHERE user_id=? AND status='active'")
    .run(now(), req.userId);
  nfcRecord(req, 'tag_clear', 0, '', 0, { cleared: info.changes });
  ok(res, { cleared: info.changes });
});
userRouter.delete('/nfc/tags/:id', auth, (req, res) =>
  forward114(req, res, '/v114/nfc/tags/' + encodeURIComponent(req.params.id)));
userRouter.post('/nfc/log', auth, (req, res) => {
  const b = req.body || {};
  nfcRecord(req, S(b.action || 'log', 30), 0, '', 0,
    { kind: S(b.kind, 30), result: S(b.result, 30), detail: S(b.detail, 500) },
    b.result === 'fail' ? 'failed' : 'ok');
  ok(res, { saved: true });
});
userRouter.post('/bluetooth/log', auth, (req, res) => {
  const b = req.body || {};
  try {
    db.prepare(`INSERT INTO bluetooth_transfers(user_id, peer_id, device_name, direction, file_name, size_bytes, status, duration_ms, detail_enc, ip, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, 0, '', 'send',
      S(b.action || 'log', 200), 0, b.result === 'fail' ? 'failed' : 'ok', 0,
      crypt.encrypt(JSON.stringify(b).slice(0, 2000)), S(req.ip, 60), now());
  } catch {}
  ok(res, { saved: true });
});
/* 蓝牙附近用户 presence：临时标识→小聊用户，内存表 10 分钟过期（不落库、不存 MAC） */
const btPresence = new Map();
userRouter.post('/bluetooth/presence', auth, (req, res) => {
  if (!btGate(res, null)) return;
  const b = req.body || {};
  const eid = S(b.ephemeral_id, 80);
  if (!eid) return err(res, 400, '缺少临时标识');
  const me = db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(req.userId);
  btPresence.set(eid, { ephemeral_id: eid, user_id: req.userId,
    nickname: (me && me.username) || S(b.nickname, 60), avatar: (me && me.avatar) || '',
    model: S(b.model, 80), at: now() });
  if (btPresence.size > 10000) for (const [k, v] of btPresence) if (now() - v.at > 600000) btPresence.delete(k);
  ok(res, { saved: true, ephemeral_id: eid });
});
userRouter.get('/bluetooth/presence', auth, (req, res) => {
  const ids = S(req.query.ids, 2000).split(',').map(s => s.trim()).filter(Boolean).slice(0, 100);
  const users = ids.map(id => btPresence.get(id))
    .filter(u => u && now() - u.at < 600000)
    .map(u => ({ ephemeral_id: u.ephemeral_id, user_id: u.user_id, nickname: u.nickname, avatar: u.avatar, model: u.model }));
  ok(res, { users, list: users });
});
userRouter.post('/bluetooth/transfer/report', auth, (req, res) =>
  forward114(req, res, '/v114/bluetooth/transfer/report'));
userRouter.post('/bluetooth/pairing/report', auth, (req, res) =>
  forward114(req, res, '/v114/bluetooth/pairing/report'));

module.exports = { userRouter, adminRouter, init, recordReport, sanitizeReport,
  nfcConfig, btConfig, signCredential, verifyCredential, settleNfcRedpacket,
  _test: { ipRegionOf, sanitizePermissions } };
