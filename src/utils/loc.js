/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f26 地图与定位：共享工具（features26 路由与 sockets 共用）。
   红线：位置只来自用户主动发送/开启共享/签到等动作，绝不后台静默采集。 */
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS locations26 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'send',
  lat REAL NOT NULL, lng REAL NOT NULL,
  address TEXT DEFAULT '', poi_name TEXT DEFAULT '',
  conv_kind TEXT DEFAULT '', conv_id INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, expires_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_loc26_user ON locations26(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_loc26_kind ON locations26(kind, expires_at);
CREATE TABLE IF NOT EXISTS loc_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a_id INTEGER NOT NULL, b_id INTEGER NOT NULL,
  ends_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS place_favs26 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, label TEXT DEFAULT '',
  name TEXT NOT NULL, address TEXT DEFAULT '',
  lat REAL NOT NULL, lng REAL NOT NULL, created_at INTEGER NOT NULL
);`);
const addCol = (t, c, d) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`).run(); } catch {} };
addCol('users', 'nearby_on', 'INTEGER DEFAULT 0');       // 附近的人开关（用户手动开/关）
addCol('users', 'city_card', "TEXT DEFAULT ''");          // 城市名片（用户可编辑可清空）
addCol('moments', 'loc_name', "TEXT DEFAULT ''");
addCol('moments', 'loc_lat', 'REAL');
addCol('moments', 'loc_lng', 'REAL');
addCol('moments', 'loc_city', "TEXT DEFAULT ''");
addCol('groups', 'meet_lat', 'REAL');
addCol('groups', 'meet_lng', 'REAL');
addCol('groups', 'meet_name', "TEXT DEFAULT ''");
addCol('groups', 'meet_address', "TEXT DEFAULT ''");
addCol('groups', 'meet_by', 'INTEGER DEFAULT 0');
addCol('groups', 'meet_at', 'INTEGER DEFAULT 0');
addCol('redpackets', 'cover', "TEXT DEFAULT ''");
addCol('bottles', 'lat', 'REAL');
addCol('bottles', 'lng', 'REAL');
addCol('solitaire', 'kind', "TEXT DEFAULT 'text'");

const now = () => Date.now();

function validLatLng(lat, lng) {
  lat = Number(lat); lng = Number(lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371, rad = d => d * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
// 约距文案：只给距离段，不给精确坐标（附近的人/漂流瓶用）
function distLabel(km) {
  if (!Number.isFinite(km)) return '';
  if (km < 0.1) return '约 100 米内';
  if (km < 1) return '约 ' + Math.max(100, Math.round(km * 1000 / 100) * 100) + ' 米';
  if (km < 10) return '约 ' + km.toFixed(1) + ' km';
  return '约 ' + Math.round(km) + ' km';
}
function recordLocation(userId, kind, lat, lng, opts = {}) {
  const info = db.prepare(`INSERT INTO locations26(user_id, kind, lat, lng, address, poi_name, conv_kind, conv_id, created_at, expires_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(userId, kind, Number(lat), Number(lng), String(opts.address || '').slice(0, 200), String(opts.name || '').slice(0, 80),
      String(opts.convKind || ''), Number(opts.convId || 0), now(), Number(opts.expiresAt || 0));
  return Number(info.lastInsertRowid);
}
// 某用户最近一条未过期的位置（kinds 内），没有返回 null
function latestLocation(userId, kinds) {
  const ph = kinds.map(() => '?').join(',');
  return db.prepare(`SELECT * FROM locations26 WHERE user_id=? AND kind IN (${ph}) AND (expires_at=0 OR expires_at>?)
    ORDER BY created_at DESC LIMIT 1`).get(userId, ...kinds, now()) || null;
}

/* ---------- 实时位置共享 ---------- */
function startShare(aId, bId, minutes) {
  const mins = Math.min(120, Math.max(0.05, Number(minutes) || 30));
  db.prepare('UPDATE loc_shares SET active=0 WHERE active=1 AND ((a_id=? AND b_id=?) OR (a_id=? AND b_id=?))').run(aId, bId, bId, aId);
  const ends = now() + Math.round(mins * 60000);
  const info = db.prepare('INSERT INTO loc_shares(a_id, b_id, ends_at, active, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(aId, bId, ends, 1, now(), now());
  return db.prepare('SELECT * FROM loc_shares WHERE id=?').get(Number(info.lastInsertRowid));
}
function getShare(id) { return db.prepare('SELECT * FROM loc_shares WHERE id=?').get(Number(id)) || null; }
function sharePeer(share, uid) { return share.a_id === uid ? share.b_id : share.a_id; }
// 更新一帧位置：校验参与者与有效期；只保留最后一帧（kind=share，覆盖旧帧）
function updateShare(uid, shareId, lat, lng) {
  const s = getShare(shareId);
  if (!s || !s.active) return { ok: false, msg: '共享已结束' };
  if (s.a_id !== uid && s.b_id !== uid) return { ok: false, msg: '你不是共享参与者' };
  if (now() > s.ends_at) {
    db.prepare('UPDATE loc_shares SET active=0 WHERE id=?').run(s.id);
    db.prepare("DELETE FROM locations26 WHERE user_id=? AND kind='share'").run(uid);
    return { ok: false, expired: true, msg: '共享已到期' };
  }
  db.prepare('UPDATE loc_shares SET updated_at=? WHERE id=?').run(now(), s.id);
  db.prepare("DELETE FROM locations26 WHERE user_id=? AND kind='share'").run(uid);
  recordLocation(uid, 'share', lat, lng, { expiresAt: s.ends_at });
  return { ok: true, share: s };
}
function stopShare(uid, shareId) {
  const s = getShare(shareId);
  if (!s) return { ok: false, msg: '共享不存在' };
  if (s.a_id !== uid && s.b_id !== uid) return { ok: false, msg: '你不是共享参与者' };
  db.prepare('UPDATE loc_shares SET active=0 WHERE id=?').run(s.id);
  db.prepare("DELETE FROM locations26 WHERE kind='share' AND user_id IN (?,?)").run(s.a_id, s.b_id);
  return { ok: true, share: s };
}
function activeShares(uid) {
  const rows = db.prepare('SELECT * FROM loc_shares WHERE active=1 AND (a_id=? OR b_id=?) ORDER BY id DESC').all(uid, uid);
  const live = [];
  for (const s of rows) {
    if (now() > s.ends_at) { db.prepare('UPDATE loc_shares SET active=0 WHERE id=?').run(s.id); continue; }
    live.push(s);
  }
  return live;
}

module.exports = { validLatLng, haversineKm, distLabel, recordLocation, latestLocation, startShare, getShare, sharePeer, updateShare, stopShare, activeShares };
