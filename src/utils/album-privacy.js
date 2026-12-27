/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.21.2 相册隐私：可见性 public(公开)/friends(好友,默认)/private(仅自己)/selected(指定人)/exclude(好友但黑名单不可见)
   服务端统一判定，列表/照片/点赞/媒体直链共用，防绕过。群相册仍按群成员。 */
const db = require('../db');
const VIS = ['public', 'friends', 'private', 'selected', 'exclude'];
db.exec(`
CREATE TABLE IF NOT EXISTS album_acl(album_id INTEGER, user_id INTEGER, kind TEXT, created_at INTEGER DEFAULT 0,
  PRIMARY KEY(album_id,user_id,kind));
CREATE TABLE IF NOT EXISTS album_privacy_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER DEFAULT 0, actor_kind TEXT DEFAULT 'user', album_id INTEGER DEFAULT 0,
  action TEXT DEFAULT '', detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_photos_url ON photos(url);
CREATE INDEX IF NOT EXISTS idx_album_acl_album ON album_acl(album_id,kind);
`);
try { db.prepare("ALTER TABLE albums ADD COLUMN visibility TEXT DEFAULT 'friends'").run(); } catch {}
/* 存量收紧（只跑一次）：旧默认公开 -> 好友可见，主人可自行改回公开 */
try {
  const done = db.prepare("SELECT value FROM site_settings WHERE key='album_priv1212_migrated'").get();
  if (!done) {
    db.prepare("UPDATE albums SET visibility='friends' WHERE is_group=0 AND COALESCE(is_private,0)=0 AND (visibility IS NULL OR visibility='' OR visibility='public')").run();
    db.prepare("INSERT INTO site_settings(key,value) VALUES('album_priv1212_migrated','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
} catch {}
function normVis(a) {
  if (!a) return 'private';
  if (a.is_private || a.visibility === 'private') return 'private';
  return VIS.includes(a.visibility) ? a.visibility : 'friends';
}
function isFriend(viewer, owner) {
  return !!db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)')
    .get(viewer, owner, owner, viewer);
}
function aclHas(albumId, uid, kind) {
  return !!db.prepare('SELECT 1 FROM album_acl WHERE album_id=? AND user_id=? AND kind=?').get(albumId, uid, kind);
}
function canViewAlbum(viewerId, a) {
  if (!a || !viewerId) return false;
  viewerId = Number(viewerId);
  if (a.is_group) return !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, viewerId);
  if (a.owner_id === viewerId) return true;
  const vis = normVis(a);
  if (vis === 'public') return !aclHas(a.id, viewerId, 'deny');
  if (vis === 'private') return false;
  if (vis === 'selected') return aclHas(a.id, viewerId, 'allow');
  if (vis === 'exclude') return isFriend(viewerId, a.owner_id) && !aclHas(a.id, viewerId, 'deny');
  return isFriend(viewerId, a.owner_id); // friends
}
/* 媒体直链：url 属于某相册照片时按相册可见性鉴权；同一文件被多相册引用时任一可见即可，
   但上传者本人恒可看自己文件。非相册文件返回 null（走原有登录鉴权）。 */
function canViewPhotoUrl(viewerId, url) {
  let rows;
  try { rows = db.prepare('SELECT p.uploader_id, a.* FROM photos p JOIN albums a ON a.id=p.album_id WHERE p.url=? OR p.thumbnail=?').all(url, url); }
  catch { return null; }
  if (!rows.length) return null;
  if (rows.some(r => r.uploader_id === Number(viewerId))) return true;
  return rows.some(r => canViewAlbum(viewerId, r));
}
function setVisibility(album, vis, allowIds, denyIds) {
  if (!VIS.includes(vis)) throw Object.assign(new Error('可见性不合法'), { status: 400 });
  const clean = ids => [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0 && n !== album.owner_id))].slice(0, 200);
  const allow = clean(allowIds), deny = clean(denyIds);
  if (vis === 'selected' && !allow.length) throw Object.assign(new Error('指定人可见需至少选一人'), { status: 400 });
  const tx = db.transaction ? null : null;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE albums SET visibility=?, is_private=? WHERE id=?').run(vis, vis === 'private' ? 1 : 0, album.id);
    db.prepare('DELETE FROM album_acl WHERE album_id=?').run(album.id);
    const ins = db.prepare('INSERT OR IGNORE INTO album_acl(album_id,user_id,kind,created_at) VALUES (?,?,?,?)');
    allow.forEach(id => ins.run(album.id, id, 'allow', Date.now()));
    deny.forEach(id => ins.run(album.id, id, 'deny', Date.now()));
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  return { visibility: vis, allow, deny };
}
function aclList(albumId) {
  const rows = db.prepare(`SELECT acl.kind, acl.user_id, u.username, u.account FROM album_acl acl
    LEFT JOIN users u ON u.id=acl.user_id WHERE acl.album_id=? ORDER BY acl.kind, acl.user_id`).all(albumId);
  return { allow: rows.filter(r => r.kind === 'allow'), deny: rows.filter(r => r.kind === 'deny') };
}
function audit(actorId, actorKind, albumId, action, detail) {
  try { db.prepare('INSERT INTO album_privacy_audit(actor_id,actor_kind,album_id,action,detail,created_at) VALUES (?,?,?,?,?,?)')
    .run(actorId || 0, actorKind, albumId || 0, action, JSON.stringify(detail || {}).slice(0, 1000), Date.now()); } catch {}
}
module.exports = { VIS, normVis, canViewAlbum, canViewPhotoUrl, setVisibility, aclList, audit, isFriend };
