/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f26 地图与定位（高德地图接入 + 无 key 时 OSM/Nominatim 降级）。
   红线：所有位置都由用户主动发送/开启/签到产生；后台只能查站内分享过的记录；
   附近的人/漂流瓶只给约距，绝不返回他人精确坐标（情侣双向开启除外，双方自愿）。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const loc = require('../utils/loc');
const router = express.Router();
router.use(auth);

const now = () => Date.now();
const io = () => { try { return require('../utils/io').getIo(); } catch { return null; } };
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
function userOf(uid) { return db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(uid); }
function isFriend(a, b) { return !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(a, b); }
function cityOf(address) {
  let s = String(address || '');
  s = s.replace(/^.*?(省|自治区|特别行政区)/, ''); // 先剥省级前缀，避免把「四川省成都市」整段吞掉
  const m = s.match(/([一-龥]{2,}?市)/);
  if (m) return m[1];
  const m2 = s.match(/([一-龥]{2,}?(?:州|盟|地区))/);
  return m2 ? m2[1] : '';
}
function bodyLatLng(req) {
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  return loc.validLatLng(lat, lng) ? { lat, lng } : null;
}
// 插入一条私聊消息并实时推送（与 socket 发送同一张表/同一事件）
function insertPrivateMsg(fromId, toId, type, content, extra) {
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(fromId, toId, type, content || '', extra ? JSON.stringify(extra) : '', now());
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  const i = io(); if (i) { i.to('room:user:' + toId).emit('private:new', msg); i.to('room:user:' + fromId).emit('private:echo', msg); }
  return msg;
}
function insertGroupMsg(fromId, groupId, type, content, extra) {
  const info = db.prepare("INSERT INTO messages_group(group_id, from_id, type, content, mentions, extra, created_at) VALUES (?,?,?,?, '[]', ?, ?)")
    .run(groupId, fromId, type, content || '', extra ? JSON.stringify(extra) : '', now());
  const row = db.prepare('SELECT * FROM messages_group WHERE id=?').get(Number(info.lastInsertRowid));
  const me = userOf(fromId);
  const msg = { ...row, username: me ? me.username : '', avatar: me ? me.avatar : '' };
  const i = io(); if (i) i.to('group:' + groupId).emit('group:new', msg);
  return msg;
}

/* ---------- 地图配置 / 地理编码（无 key 降级走 Nominatim） ---------- */
router.get('/map-config', (req, res) => {
  const row = db.prepare("SELECT value FROM site_settings WHERE key='amap_key'").get();
  const key = row ? String(row.value || '') : '';
  res.json({ amap_key: key, has_key: !!key, engine: key ? 'amap' : 'osm' });
});
router.get('/geocode/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=8&accept-language=zh-CN&q=' + encodeURIComponent(q),
      { headers: { 'User-Agent': 'XiaoChat/1.0 (self-hosted)' } });
    const arr = await r.json();
    res.json((arr || []).map(x => ({ name: x.display_name, lat: Number(x.lat), lng: Number(x.lon) })));
  } catch (e) { res.status(502).json({ msg: '地点搜索服务暂时不可用' }); }
});
router.get('/geocode/reverse', async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  if (!loc.validLatLng(lat, lng)) return res.status(400).json({ msg: '坐标不合法' });
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&accept-language=zh-CN&lat=${lat}&lon=${lng}`,
      { headers: { 'User-Agent': 'XiaoChat/1.0 (self-hosted)' } });
    const j = await r.json();
    const a = j.address || {};
    res.json({ address: j.display_name || '', city: a.city || a.town || a.county || a.state || '', name: a.road || a.neighbourhood || '' });
  } catch (e) { res.status(502).json({ msg: '地址解析服务暂时不可用' }); }
});

/* ---------- 1. 发送定位 ---------- */
router.post('/send-location', (req, res) => {
  // (25) 定位资格门：未开通/被禁用/全局关闭时不许发位置（资格只是功能开关，发送永远是用户主动选点）
  try {
    const g = require('./features49').locGate25(req.userId);
    if (!g.can_chat) return res.status(403).json({ msg: !g.global_on ? '定位功能已被管理员全局关闭' : (g.perm === 2 ? '你的定位权限已被管理员禁用' : '未开通定位权限，请联系管理员开通') });
  } catch {}
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const kind = req.body.convKind === 'group' ? 'group' : 'private';
  const convId = Number(req.body.convId);
  const name = String(req.body.name || '我的位置').slice(0, 80);
  const address = String(req.body.address || '').slice(0, 200);
  const extra = { lat: p.lat, lng: p.lng, name, address };
  const content = address || name;
  let msg;
  if (kind === 'group') {
    const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(convId, req.userId);
    if (!m) return res.status(403).json({ msg: '不在群内' });
    msg = insertGroupMsg(req.userId, convId, 'location', content, extra);
  } else {
    const target = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(convId);
    if (!target) return res.status(404).json({ msg: '对方不存在' });
    const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(convId, req.userId);
    if (blocked) return res.status(403).json({ msg: '对方已将你拉黑，发送失败' });
    msg = insertPrivateMsg(req.userId, convId, 'location', content, extra);
  }
  loc.recordLocation(req.userId, 'send', p.lat, p.lng, { name, address, convKind: kind, convId });
  try { require('./features49').recordChatShare25(req.userId, p.lat, p.lng, address, String(req.body.city || '')); } catch {}
  res.json({ ok: true, msg });
});

/* ---------- 3. 实时位置共享 ---------- */
router.post('/share/start', (req, res) => {
  const toId = Number(req.body.toId);
  if (!toId || toId === req.userId) return res.status(400).json({ msg: '参数错误' });
  if (!isFriend(req.userId, toId)) return res.status(403).json({ msg: '只能和好友共享实时位置' });
  const s = loc.startShare(req.userId, toId, req.body.minutes);
  const i = io(); if (i) i.to('room:user:' + toId).emit('loc:share-start', { from: req.userId, shareId: s.id, endsAt: s.ends_at });
  res.json({ ok: true, shareId: s.id, endsAt: s.ends_at });
});
router.post('/share/update', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const r = loc.updateShare(req.userId, req.body.shareId, p.lat, p.lng);
  if (!r.ok) return res.status(r.expired ? 410 : 403).json({ msg: r.msg, expired: !!r.expired });
  const peer = loc.sharePeer(r.share, req.userId);
  const i = io(); if (i) i.to('room:user:' + peer).emit('loc:update', { from: req.userId, shareId: r.share.id, lat: p.lat, lng: p.lng, endsAt: r.share.ends_at });
  res.json({ ok: true });
});
router.post('/share/stop', (req, res) => {
  const r = loc.stopShare(req.userId, req.body.shareId);
  if (!r.ok) return res.status(403).json({ msg: r.msg });
  const peer = loc.sharePeer(r.share, req.userId);
  const i = io(); if (i) { i.to('room:user:' + peer).emit('loc:share-stop', { from: req.userId, shareId: r.share.id }); }
  res.json({ ok: true });
});
router.get('/share/active', (req, res) => {
  const list = loc.activeShares(req.userId).map(s => {
    const peerId = loc.sharePeer(s, req.userId);
    const peer = userOf(peerId);
    const peerLoc = loc.latestLocation(peerId, ['share']);
    const myLoc = loc.latestLocation(req.userId, ['share']);
    return { id: s.id, peer_id: peerId, peer_name: peer ? peer.username : '', peer_avatar: peer ? peer.avatar : '', ends_at: s.ends_at, started_by: s.a_id, peer_loc: peerLoc ? { lat: peerLoc.lat, lng: peerLoc.lng, at: peerLoc.created_at } : null, my_loc: myLoc ? { lat: myLoc.lat, lng: myLoc.lng, at: myLoc.created_at } : null };
  });
  res.json({ list });
});

/* ---------- 4/5. 附近的人 + 好友距离 ---------- */
router.post('/nearby/on', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  db.prepare('UPDATE users SET nearby_on=1 WHERE id=?').run(req.userId);
  db.prepare("DELETE FROM locations26 WHERE user_id=? AND kind='nearby'").run(req.userId);
  loc.recordLocation(req.userId, 'nearby', p.lat, p.lng, { name: String(req.body.name || '').slice(0, 80), address: String(req.body.address || '').slice(0, 200), expiresAt: now() + 2 * 3600000 });
  res.json({ ok: true, nearby_on: true, expires_at: now() + 2 * 3600000 });
});
router.post('/nearby/off', (req, res) => {
  db.prepare('UPDATE users SET nearby_on=0 WHERE id=?').run(req.userId);
  const del = db.prepare("DELETE FROM locations26 WHERE user_id=? AND kind='nearby'").run(req.userId);
  res.json({ ok: true, nearby_on: false, cleared: del.changes });
});
router.get('/nearby/list', (req, res) => {
  const me = db.prepare('SELECT nearby_on FROM users WHERE id=?').get(req.userId);
  const myLoc = loc.latestLocation(req.userId, ['nearby']);
  if (!me || !me.nearby_on || !myLoc) return res.json({ enabled: false, list: [] });
  const rows = db.prepare(`SELECT l.*, u.username, u.avatar FROM locations26 l JOIN users u ON u.id=l.user_id
    WHERE l.kind='nearby' AND l.user_id!=? AND (l.expires_at=0 OR l.expires_at>?) AND u.nearby_on=1
    AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=l.user_id) OR (bx.user_id=l.user_id AND bx.blocked_id=?))
    ORDER BY l.created_at DESC LIMIT 200`).all(req.userId, now(), req.userId, req.userId);
  const byUser = new Map();
  for (const r of rows) if (!byUser.has(r.user_id)) byUser.set(r.user_id, r);
  const list = [...byUser.values()].map(r => {
    const km = loc.haversineKm(myLoc.lat, myLoc.lng, r.lat, r.lng);
    return { user_id: r.user_id, username: r.username, avatar: r.avatar, distance_km: Math.round(km * 10) / 10, distance_label: loc.distLabel(km), is_friend: isFriend(req.userId, r.user_id) };
  }).sort((a, b) => a.distance_km - b.distance_km).slice(0, 50);
  res.json({ enabled: true, list });
});
router.post('/nearby/greet', (req, res) => {
  const toId = Number(req.body.toId);
  const target = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(toId);
  if (!target || toId === req.userId) return res.status(400).json({ msg: '参数错误' });
  const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(toId, req.userId);
  if (blocked) return res.status(403).json({ msg: '对方已将你拉黑' });
  const msg = insertPrivateMsg(req.userId, toId, 'text', '👋 你好！我在「附近的人」里看到你，过来打个招呼~', null);
  res.json({ ok: true, msg });
});
router.get('/distance/:uid', (req, res) => {
  const other = Number(req.params.uid);
  const meU = db.prepare('SELECT nearby_on FROM users WHERE id=?').get(req.userId);
  const otU = db.prepare('SELECT nearby_on FROM users WHERE id=?').get(other);
  if (!meU || !meU.nearby_on || !otU || !otU.nearby_on) return res.json({ visible: false });
  const a = loc.latestLocation(req.userId, ['nearby']);
  const b = loc.latestLocation(other, ['nearby']);
  if (!a || !b) return res.json({ visible: false });
  const km = loc.haversineKm(a.lat, a.lng, b.lat, b.lng);
  res.json({ visible: true, distance_km: Math.round(km * 10) / 10, distance_label: loc.distLabel(km) });
});

/* ---------- 7. 情侣位置（双向开启才可见） ---------- */
router.get('/couple/location', (req, res) => {
  const rel = db.prepare("SELECT * FROM relationships WHERE (a=? OR b=?) AND type IN ('情侣','爱人') AND (status IS NULL OR status='active')").get(req.userId, req.userId);
  if (!rel) return res.json({ couple: false, visible: false });
  const partnerId = rel.a === req.userId ? rel.b : rel.a;
  const partner = userOf(partnerId);
  const meU = db.prepare('SELECT nearby_on FROM users WHERE id=?').get(req.userId);
  const paU = db.prepare('SELECT nearby_on FROM users WHERE id=?').get(partnerId);
  if (!meU || !meU.nearby_on) return res.json({ couple: true, visible: false, reason: 'me_off', partner_id: partnerId, partner_name: partner ? partner.username : '' });
  if (!paU || !paU.nearby_on) return res.json({ couple: true, visible: false, reason: 'partner_off', partner_id: partnerId, partner_name: partner ? partner.username : '' });
  const mine = loc.latestLocation(req.userId, ['nearby', 'share']);
  const theirs = loc.latestLocation(partnerId, ['nearby', 'share']);
  if (!theirs) return res.json({ couple: true, visible: false, reason: 'partner_no_loc', partner_id: partnerId, partner_name: partner ? partner.username : '' });
  const km = mine ? loc.haversineKm(mine.lat, mine.lng, theirs.lat, theirs.lng) : null;
  res.json({ couple: true, visible: true, partner_id: partnerId, partner_name: partner ? partner.username : '', partner_avatar: partner ? partner.avatar : '', lat: theirs.lat, lng: theirs.lng, address: theirs.address, poi_name: theirs.poi_name, updated_at: theirs.created_at, distance_km: km === null ? null : Math.round(km * 10) / 10, distance_label: km === null ? '' : loc.distLabel(km) });
});

/* ---------- 8. 群集合点 ---------- */
const meetReports = new Map(); // 内存暂存成员当次上报（不落库）：key = gid:uid
router.post('/groups/:id/meet', (req, res) => {
  const gid = Number(req.params.id);
  const m = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  if (m.role !== 'owner' && m.role !== 'admin') return res.status(403).json({ msg: '只有群主或管理员可以设置集合点' });
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  db.prepare('UPDATE groups SET meet_lat=?, meet_lng=?, meet_name=?, meet_address=?, meet_by=?, meet_at=? WHERE id=?')
    .run(p.lat, p.lng, String(req.body.name || '集合点').slice(0, 80), String(req.body.address || '').slice(0, 200), req.userId, now(), gid);
  res.json({ ok: true });
});
router.post('/groups/:id/meet/report', (req, res) => {
  const gid = Number(req.params.id);
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  meetReports.set(gid + ':' + req.userId, { lat: p.lat, lng: p.lng, at: now() });
  res.json({ ok: true });
});
router.get('/groups/:id/meet', (req, res) => {
  const gid = Number(req.params.id);
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const g = db.prepare('SELECT meet_lat, meet_lng, meet_name, meet_address, meet_at FROM groups WHERE id=?').get(gid);
  if (!g || g.meet_lat === null || g.meet_lat === undefined) return res.json({ meet: null, members: [] });
  const members = db.prepare('SELECT gm.user_id, u.username, u.avatar FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=?').all(gid)
    .map(mb => {
      const r = meetReports.get(gid + ':' + mb.user_id);
      if (!r) return { user_id: mb.user_id, username: mb.username, avatar: mb.avatar, reported: false };
      const km = loc.haversineKm(r.lat, r.lng, g.meet_lat, g.meet_lng);
      return { user_id: mb.user_id, username: mb.username, avatar: mb.avatar, reported: true, distance_km: Math.round(km * 10) / 10, distance_label: loc.distLabel(km) };
    });
  let myKm = null;
  const qlat = Number(req.query.lat), qlng = Number(req.query.lng);
  if (loc.validLatLng(qlat, qlng)) myKm = Math.round(loc.haversineKm(qlat, qlng, g.meet_lat, g.meet_lng) * 10) / 10;
  res.json({ meet: { lat: g.meet_lat, lng: g.meet_lng, name: g.meet_name, address: g.meet_address, at: g.meet_at }, members, my_distance_km: myKm });
});

/* ---------- 9/10/15. 位置签到 / 足迹 / 签到榜 ---------- */
function insertMoment(uid, content, p, name, address, visibility) {
  const info = db.prepare(`INSERT INTO moments(user_id, content, title, tags, images, videos, visibility, anonymous, created_at, story_until, mentions, visible_to, exclude, is_article, live_video, location, loc_name, loc_lat, loc_lng, loc_city)
    VALUES (?,?, '', '[]', '[]', '[]', ?, 0, ?, 0, '[]', '', '', 0, '', ?, ?, ?, ?, ?)`)
    .run(uid, content, visibility || 'public', now(), name || '', name || '', p ? p.lat : null, p ? p.lng : null, cityOf(address));
  return Number(info.lastInsertRowid);
}
router.post('/checkin', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const name = String(req.body.name || '未知地点').slice(0, 80);
  const address = String(req.body.address || '').slice(0, 200);
  loc.recordLocation(req.userId, 'checkin', p.lat, p.lng, { name, address });
  const momentId = insertMoment(req.userId, `📍 位置签到：我在「${name}」`, p, name, address, 'public');
  res.json({ ok: true, moment_id: momentId });
});
router.get('/footprints', (req, res) => {
  const rows = db.prepare("SELECT * FROM locations26 WHERE user_id=? AND kind IN ('send','checkin') ORDER BY created_at DESC LIMIT 200").all(req.userId);
  res.json({ list: rows, total: rows.length });
});
router.get('/checkin/rank', (req, res) => {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const ids = db.prepare('SELECT friend_id FROM friends WHERE user_id=?').all(req.userId).map(r => r.friend_id);
  const all = [req.userId, ...ids];
  const ph = all.map(() => '?').join(',');
  const rows = db.prepare(`SELECT l.user_id, u.username, u.avatar, COUNT(*) c FROM locations26 l JOIN users u ON u.id=l.user_id
    WHERE l.kind='checkin' AND l.created_at>=? AND l.user_id IN (${ph}) GROUP BY l.user_id ORDER BY c DESC`).all(monday.getTime(), ...all);
  res.json({ week_start: monday.getTime(), list: rows.map(r => ({ user_id: r.user_id, username: r.username, avatar: r.avatar, count: r.c, is_me: r.user_id === req.userId })) });
});

/* ---------- 11. 漂流瓶带距离（只给距离段，绝不返回坐标） ---------- */
router.post('/bottles/throw-loc', (req, res) => {
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ msg: '瓶子内容不能为空' });
  if (require('../utils/words').hitSensitive(content)) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  const p = bodyLatLng(req);
  const info = db.prepare('INSERT INTO bottles(user_id, content, live_image, live_video, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, content, '', '', p ? p.lat : null, p ? p.lng : null, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), with_location: !!p });
});
router.post('/bottles/pick-loc', (req, res) => {
  const b = db.prepare('SELECT * FROM bottles WHERE picked_by=0 AND user_id!=? AND lat IS NOT NULL ORDER BY RANDOM() LIMIT 1').get(req.userId)
    || db.prepare('SELECT * FROM bottles WHERE picked_by=0 AND user_id!=? ORDER BY RANDOM() LIMIT 1').get(req.userId);
  if (!b) return res.json({ bottle: null });
  db.prepare('UPDATE bottles SET picked_by=?, picked_at=? WHERE id=?').run(req.userId, now(), b.id);
  const author = userOf(b.user_id);
  let distText = '来自远方';
  const p = (req.body && loc.validLatLng(Number(req.body.lat), Number(req.body.lng))) ? { lat: Number(req.body.lat), lng: Number(req.body.lng) } : null;
  if (p && b.lat !== null && b.lat !== undefined) distText = '来自' + loc.distLabel(loc.haversineKm(p.lat, p.lng, b.lat, b.lng)) + '外';
  res.json({ bottle: { id: b.id, content: b.content, from_name: author ? author.username : '陌生人', distance_text: distText, created_at: b.created_at } });
});

/* ---------- 12. SOS 求助 ---------- */
router.post('/sos', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const toIds = (Array.isArray(req.body.toIds) ? req.body.toIds : []).map(Number).filter(Boolean).slice(0, 10);
  if (!toIds.length) return res.status(400).json({ msg: '请至少选择一位好友' });
  const name = String(req.body.name || '我的位置').slice(0, 80);
  const address = String(req.body.address || '').slice(0, 200);
  const sent = [];
  for (const toId of toIds) {
    if (!isFriend(req.userId, toId)) continue;
    const blocked = db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(toId, req.userId);
    if (blocked) continue;
    const msg = insertPrivateMsg(req.userId, toId, 'location', address || name, { lat: p.lat, lng: p.lng, name, address, sos: 1 });
    sent.push({ to: toId, msg_id: msg.id });
  }
  if (!sent.length) return res.status(400).json({ msg: '没有可发送的好友（需互为好友）' });
  loc.recordLocation(req.userId, 'sos', p.lat, p.lng, { name, address });
  res.json({ ok: true, sent });
});

/* ---------- 13. 常用地点收藏 ---------- */
router.get('/place-favs', (req, res) => res.json({ list: db.prepare('SELECT * FROM place_favs26 WHERE user_id=? ORDER BY id DESC').all(req.userId) }));
router.post('/place-favs', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const info = db.prepare('INSERT INTO place_favs26(user_id, label, name, address, lat, lng, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, String(req.body.label || '').slice(0, 20), String(req.body.name || '地点').slice(0, 80), String(req.body.address || '').slice(0, 200), p.lat, p.lng, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/place-favs/:id', (req, res) => {
  const del = db.prepare('DELETE FROM place_favs26 WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true, deleted: del.changes });
});

/* ---------- 6/16/17. 动态位置 / 位置名片 / 城市名片 / 同城流 ---------- */
router.post('/moments/:id/location', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || m.user_id !== req.userId) return res.status(404).json({ msg: '动态不存在' });
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const name = String(req.body.name || '').slice(0, 80), address = String(req.body.address || '').slice(0, 200);
  db.prepare('UPDATE moments SET loc_name=?, loc_lat=?, loc_lng=?, loc_city=?, location=? WHERE id=?')
    .run(name, p.lat, p.lng, String(req.body.city || cityOf(address)).slice(0, 30), name, m.id);
  res.json({ ok: true });
});
router.post('/moment-with-location', (req, res) => {
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const name = String(req.body.name || '我的位置').slice(0, 80);
  const address = String(req.body.address || '').slice(0, 200);
  const content = String(req.body.content || `📍 ${name}`).slice(0, 2000);
  const id = insertMoment(req.userId, content, p, name, address, ['public', 'friends', 'private'].includes(req.body.visibility) ? req.body.visibility : 'public');
  res.json({ ok: true, moment_id: id });
});
router.get('/city-feed', (req, res) => {
  const city = String(req.query.city || '').trim().slice(0, 30);
  if (!city) return res.json([]);
  const rows = db.prepare(`SELECT m.*, u.username, u.avatar,
      (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) AS likeCount
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.anonymous IS NULL OR m.anonymous=0)
      AND (m.loc_city=? OR m.loc_name LIKE ?)
      AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=m.user_id) OR (bx.user_id=m.user_id AND bx.blocked_id=?))
    ORDER BY m.id DESC LIMIT 30`).all(city, '%' + city + '%', req.userId, req.userId);
  res.json(rows.map(m => ({ ...m, tags: safeArr(m.tags), images: safeArr(m.images), videos: safeArr(m.videos) })));
});
router.get('/city-card', (req, res) => {
  const u = db.prepare('SELECT city_card FROM users WHERE id=?').get(req.userId);
  res.json({ city_card: u ? (u.city_card || '') : '' });
});
router.put('/city-card', (req, res) => {
  const text = String(req.body.text || '').slice(0, 30);
  db.prepare('UPDATE users SET city_card=? WHERE id=?').run(text, req.userId);
  res.json({ ok: true, city_card: text });
});
router.get('/city-card/:uid', (req, res) => {
  const u = db.prepare('SELECT city_card FROM users WHERE id=?').get(Number(req.params.uid));
  res.json({ city_card: u ? (u.city_card || '') : '' });
});
router.post('/city-card/auto', (req, res) => {
  const last = loc.latestLocation(req.userId, ['send', 'checkin', 'nearby', 'share']);
  const city = last ? cityOf(last.address) : '';
  if (!city) return res.status(400).json({ msg: '还没有可用的位置记录，先发送一次定位或签到吧' });
  db.prepare('UPDATE users SET city_card=? WHERE id=?').run(city, req.userId);
  res.json({ ok: true, city_card: city });
});

/* ---------- 18. 群位置接龙 ---------- */
router.post('/group-solitaire', (req, res) => {
  const gid = Number(req.body.groupId);
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const info = db.prepare('INSERT INTO solitaire(group_id, title, entries, created_by, kind, created_at) VALUES (?,?,?,?,?,?)')
    .run(gid, String(req.body.title || '📍 位置接龙').slice(0, 40), '[]', req.userId, 'loc', now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/group-solitaire/:id/join', (req, res) => {
  const s = db.prepare('SELECT * FROM solitaire WHERE id=?').get(req.params.id);
  if (!s || s.kind !== 'loc') return res.status(404).json({ msg: '接龙不存在' });
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(s.group_id, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const p = bodyLatLng(req); if (!p) return res.status(400).json({ msg: '坐标不合法' });
  const me = userOf(req.userId);
  const entries = safeArr(s.entries);
  entries.push({ uid: req.userId, username: me ? me.username : '', name: String(req.body.name || '').slice(0, 80), address: String(req.body.address || '').slice(0, 200), lat: p.lat, lng: p.lng, at: now() });
  db.prepare('UPDATE solitaire SET entries=? WHERE id=?').run(JSON.stringify(entries), s.id);
  res.json({ ok: true, entries });
});
router.get('/group-solitaire/group/:gid', (req, res) => {
  const gid = Number(req.params.gid);
  const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!m) return res.status(403).json({ msg: '不在群内' });
  const rows = db.prepare("SELECT * FROM solitaire WHERE group_id=? AND kind='loc' ORDER BY id DESC LIMIT 10").all(gid);
  res.json(rows.map(r => ({ ...r, entries: safeArr(r.entries) })));
});

/* ---------- 我的位置管理 ---------- */
router.get('/my-locations', (req, res) => {
  const rows = db.prepare('SELECT * FROM locations26 WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(req.userId);
  res.json({ list: rows, total: rows.length });
});
router.delete('/my-locations', (req, res) => {
  const del = db.prepare('DELETE FROM locations26 WHERE user_id=?').run(req.userId);
  db.prepare('UPDATE users SET nearby_on=0 WHERE id=?').run(req.userId);
  res.json({ ok: true, deleted: del.changes });
});

module.exports = router;
