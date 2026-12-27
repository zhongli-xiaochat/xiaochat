/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.14.2) 定位每2分钟静默上报 + 历史轨迹
 * App 存活/前台服务期间每 interval_sec（默认120，后台可配）采集一次定位上报；
 * 总开关后台可配；静止降频倍数后台可配。入库 location_tracks，
 * 后台用户信息页看最新定位+轨迹列表（筛选/导出CSV）。
 * 隐私：合并同意已含定位采集告知；未授权只记状态不取坐标。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');

const ok = (res, data) => res.json({ code: 0, data });
const err = (res, code, msg) => res.status(code).json({ code, msg });

function init() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS v113_config (
    key TEXT PRIMARY KEY, value TEXT DEFAULT '', updated_by INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS location_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    lat REAL, lng REAL, accuracy REAL DEFAULT 0,
    method TEXT DEFAULT '', status TEXT DEFAULT 'granted',
    city TEXT DEFAULT '', region TEXT DEFAULT '',
    scene TEXT DEFAULT 'interval', ip TEXT DEFAULT '',
    client_at INTEGER DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_loc_track_user ON location_tracks(user_id, created_at DESC);
  `);
}
init();

const DEFAULTS = { enabled: 1, interval_sec: 120, stationary_multiplier: 3, stationary_meters: 50 };
function trackConfig() {
  let saved = {};
  try {
    const r = db.prepare("SELECT value FROM v113_config WHERE key='location_track'").get();
    if (r && r.value) saved = JSON.parse(r.value) || {};
  } catch {}
  return {
    enabled: saved.enabled === undefined ? DEFAULTS.enabled : (saved.enabled ? 1 : 0),
    interval_sec: Math.max(30, Math.min(3600, Number(saved.interval_sec) || DEFAULTS.interval_sec)),
    stationary_multiplier: Math.max(1, Math.min(10, Number(saved.stationary_multiplier) || DEFAULTS.stationary_multiplier)),
    stationary_meters: Math.max(10, Math.min(1000, Number(saved.stationary_meters) || DEFAULTS.stationary_meters)),
  };
}
function saveTrackConfig(cfg, adminId) {
  db.prepare(`INSERT INTO v113_config(key, value, updated_by, updated_at) VALUES ('location_track',?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
    .run(JSON.stringify(cfg), adminId || 0, Date.now());
}

const userRouter = express.Router();

/* 客户端拉配置（间隔/开关/静止降频） */
userRouter.get('/location-track/config', auth, (req, res) => ok(res, trackConfig()));

/* 上报一条定位（支持离线队列批量补报 points[]） */
const __locHits = new Map();
/* 服务端同意门：无 agreement_consents 记录不收定位（客户端自报同意不算） */
function hasServerConsent(uid) {
  try {
    return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='agreement_consents'").get()
      && !!db.prepare('SELECT id FROM agreement_consents WHERE user_id=? LIMIT 1').get(uid);
  } catch { return false; }
}
userRouter.post('/location-track/report', auth, (req, res) => {
  if (!hasServerConsent(req.userId)) return err(res, 403, '未同意协议，不采集定位');
  const now0 = Date.now(); const arr = (__locHits.get(req.userId) || []).filter(x => now0 - x < 60000);
  if (arr.length >= 30) return err(res, 429, '定位上报过于频繁');
  arr.push(now0); __locHits.set(req.userId, arr);
  if (Math.random() < 0.01) { try { db.prepare('DELETE FROM location_tracks WHERE created_at < ?').run(now0 - 90 * 86400000); } catch {} }
  const cfg = trackConfig();
  if (!cfg.enabled) return ok(res, { accepted: 0, disabled: true, config: cfg });
  const b = req.body || {};
  const points = Array.isArray(b.points) && b.points.length ? b.points.slice(0, 100) : [b];
  const ins = db.prepare(`INSERT INTO location_tracks
    (user_id, lat, lng, accuracy, method, status, city, region, scene, ip, client_at, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  let accepted = 0;
  const now = Date.now();
  db.exec('BEGIN');
  try {
    for (const p of points) {
      const lat = Number(p.lat), lng = Number(p.lng);
      const status = String(p.status || 'granted').slice(0, 20);
      const hasCoord = Number.isFinite(lat) && Number.isFinite(lng)
        && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
      if (!hasCoord && status === 'granted') continue;
      ins.run(req.userId, hasCoord ? lat : null, hasCoord ? lng : null,
        Math.max(0, Number(p.accuracy) || 0), String(p.method || '').slice(0, 30), status,
        String(p.city || '').slice(0, 60), String(p.region || '').slice(0, 60),
        String(p.scene || 'interval').slice(0, 30), String(req.ip || ''),
        Number(p.client_at || p.at) || now, now);
      accepted++;
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  /* 同步回填用户地区（定位城市优先） */
  const last = points[points.length - 1] || {};
  if (last.city) {
    try { db.prepare('UPDATE users SET region=? WHERE id=?').run(String(last.city).slice(0, 60), req.userId); } catch {}
  }
  ok(res, { accepted, config: cfg });
});

const adminRouter = express.Router();
function needAdmin(req, res) {
  if (isOwner(req.admin) || hasPerm(req.admin, 'users') || hasPerm(req.admin, 'security') || hasPerm(req.admin, 'dashboard')) return true;
  err(res, 403, permDeniedMsg('users'));
  return false;
}
function needSensitive(req, res) { // (v1.15.1) 精确轨迹明文/导出仅 security/站长
  if (isOwner(req.admin) || hasPerm(req.admin, 'security')) return true;
  err(res, 403, permDeniedMsg('security'));
  return false;
}
function auditTrack(req, action, uid) {
  try { db.prepare(`INSERT INTO v113_audit(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at)
    VALUES ('admin',?,?,?,?,?,?,?)`).run(req.admin.id, action, 'user', String(uid), '{}', String(req.ip || ''), Date.now()); } catch {}
}
adminRouter.get('/location-track/config', adminAuth, (req, res) => {
  if (!needAdmin(req, res)) return;
  ok(res, trackConfig());
});
adminRouter.put('/location-track/config', adminAuth, (req, res) => {
  if (!isOwner(req.admin) && !hasPerm(req.admin, 'siteset') && !hasPerm(req.admin, 'security')) {
    return err(res, 403, permDeniedMsg('security'));
  }
  const b = req.body || {};
  const cur = trackConfig();
  const next = {
    enabled: b.enabled === undefined ? cur.enabled : (b.enabled ? 1 : 0),
    interval_sec: Math.max(30, Math.min(3600, Number(b.interval_sec) || cur.interval_sec)),
    stationary_multiplier: Math.max(1, Math.min(10, Number(b.stationary_multiplier) || cur.stationary_multiplier)),
    stationary_meters: Math.max(10, Math.min(1000, Number(b.stationary_meters) || cur.stationary_meters)),
  };
  saveTrackConfig(next, req.admin.id);
  ok(res, next);
});
/* 某用户轨迹：最新 + 列表（时间筛选） */
adminRouter.get('/users/:id/location-tracks', adminAuth, (req, res) => {
  if (!needSensitive(req, res)) return; auditTrack(req, 'location_tracks_view', req.params.id);
  const uid = Math.floor(Number(req.params.id));
  const from = Number(req.query.from) || 0, to = Number(req.query.to) || 0;
  const size = Math.max(1, Math.min(500, Number(req.query.size) || 100));
  let where = 'user_id=?'; const args = [uid];
  if (from) { where += ' AND created_at>=?'; args.push(from); }
  if (to) { where += ' AND created_at<=?'; args.push(to); }
  const list = db.prepare(`SELECT * FROM location_tracks WHERE ${where} ORDER BY id DESC LIMIT ?`).all(...args, size);
  const total = db.prepare(`SELECT COUNT(*) c FROM location_tracks WHERE ${where}`).get(...args).c;
  ok(res, { latest: list[0] || null, list, total, config: trackConfig() });
});
adminRouter.get('/users/:id/location-tracks.csv', adminAuth, (req, res) => {
  if (!needSensitive(req, res)) return; auditTrack(req, 'location_tracks_export', req.params.id);
  const uid = Math.floor(Number(req.params.id));
  const rows = db.prepare('SELECT * FROM location_tracks WHERE user_id=? ORDER BY id DESC LIMIT 5000').all(uid);
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = ['时间,纬度,经度,精度米,方式,状态,城市,地区,IP']
    .concat(rows.map(r => [new Date(r.created_at).toISOString(), r.lat, r.lng, r.accuracy,
      r.method, r.status, r.city, r.region, r.ip].map(esc).join(','))).join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="user-${uid}-location-tracks.csv"`);
  res.send('\ufeff' + csv);
});

module.exports = { userRouter, adminRouter, trackConfig, init };
