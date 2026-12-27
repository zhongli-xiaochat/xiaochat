/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_albums_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_albums_7f3a;

const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
const addColumn = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addColumn('albums', 'upload_perm', "TEXT DEFAULT 'all'");
addColumn('albums', 'visibility', "TEXT DEFAULT 'friends'");
const albumPriv = require('../utils/album-privacy');
addColumn('albums', 'cover_photo_id', 'INTEGER DEFAULT 0');
addColumn('users', 'album_sort', "TEXT DEFAULT 'new'");
addColumn('users', 'push_show_detail', 'INTEGER DEFAULT 1');
const coverSql = `(SELECT COALESCE((SELECT url FROM photos p WHERE p.id=a.cover_photo_id), (SELECT url FROM photos p WHERE p.album_id=a.id ORDER BY p.id DESC LIMIT 1))) AS cover`;

// 我的相册 + 我所在群的群相册
router.get('/', (req, res) => {
  const mine = db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM photos p WHERE p.album_id=a.id) AS photo_count,
      ${coverSql}
    FROM albums a WHERE a.owner_id=? AND a.is_group=0 ORDER BY a.id DESC
  `).all(req.userId);
  const groupAlbums = db.prepare(`
    SELECT a.*, g.name AS group_name, (SELECT COUNT(*) FROM photos p WHERE p.album_id=a.id) AS photo_count,
      ${coverSql}
    FROM albums a JOIN groups g ON g.id=a.group_id
    JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=?
    WHERE a.is_group=1 ORDER BY a.id DESC
  `).all(req.userId);
  const pref = db.prepare('SELECT album_sort FROM users WHERE id=?').get(req.userId);
  res.json({ mine: mine.map(a=>({...a,visibility:albumPriv.normVis(a)})), groupAlbums, sortPref: (pref && pref.album_sort) || 'new' });
});

// (33·A) 相册排序偏好（new=最新在前 / old=最早在前），存用户级偏好
router.put('/sort-pref', (req, res) => {
  const sort = req.body.sort === 'old' ? 'old' : 'new';
  db.prepare('UPDATE users SET album_sort=? WHERE id=?').run(sort, req.userId);
  res.json({ ok: true, sort });
});

// (33·A) 重命名相册（仅相册主人）
router.patch('/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a || a.owner_id !== req.userId) return require('../utils/sec24').denyResource(req, res, 'PATCH /albums/:id', req.params.id);
  const name = String(req.body.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ msg: '相册名必填' });
  db.prepare('UPDATE albums SET name=? WHERE id=?').run(name, a.id);
  res.json({ ok: true, name });
});

// (33·A) 相册权限：群相册=上传权限（all 全员 / admins 仅群主与管理员）；个人相册=可见性（public/private）
router.put('/:id/permission', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '相册不存在' });
  if (a.is_group) {
    const gm = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, req.userId);
    if (a.owner_id !== req.userId && (!gm || (gm.role !== 'owner' && gm.role !== 'admin'))) return res.status(403).json({ msg: '只有相册主人或群管理员能改权限' });
    const perm = req.body.upload_perm === 'admins' ? 'admins' : 'all';
    db.prepare('UPDATE albums SET upload_perm=? WHERE id=?').run(perm, a.id);
    return res.json({ ok: true, upload_perm: perm });
  }
  if (a.owner_id !== req.userId) return res.status(403).json({ msg: '只有相册主人能改权限' });
  try {
    const r = albumPriv.setVisibility(a, req.body.visibility, req.body.allowIds, req.body.denyIds);
    albumPriv.audit(req.userId, 'user', a.id, 'set_visibility', r);
    res.json({ ok: true, ...r });
  } catch (e) { res.status(e.status || 400).json({ msg: e.message }); }
});

// (33·A) 设置封面（相册主人，或群相册的群主/管理员）
router.post('/:id/cover', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '相册不存在' });
  let can = a.owner_id === req.userId;
  if (!can && a.is_group) {
    const gm = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, req.userId);
    can = !!(gm && (gm.role === 'owner' || gm.role === 'admin'));
  }
  if (!can) return res.status(403).json({ msg: '无权设置封面' });
  const p = db.prepare('SELECT id FROM photos WHERE id=? AND album_id=?').get(Number(req.body.photoId), a.id);
  if (!p) return res.status(400).json({ msg: '照片不在该相册内' });
  db.prepare('UPDATE albums SET cover_photo_id=? WHERE id=?').run(p.id, a.id);
  res.json({ ok: true });
});

// 某用户的个人相册（好友可见）
router.get('/user/:uid', (req, res) => {
  const list = db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM photos p WHERE p.album_id=a.id) AS photo_count,
      ${coverSql}
    FROM albums a WHERE a.owner_id=? AND a.is_group=0 ORDER BY a.id DESC
  `).all(req.params.uid);
  res.json(list.filter(a => albumPriv.canViewAlbum(req.userId, a))
    .map(a => ({ ...a, visibility: albumPriv.normVis(a) })));
});

// 建相册（个人或群）
router.post('/', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ msg: '相册名必填' });
  const isGroup = req.body.isGroup ? 1 : 0;
  let groupId = null;
  if (isGroup) {
    groupId = Number(req.body.groupId);
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(groupId, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内，不能建群相册' });
  }
  const vis = isGroup ? 'friends' : (albumPriv.VIS.includes(req.body.visibility) ? req.body.visibility : 'friends');
  const info = db.prepare('INSERT INTO albums (owner_id, name, is_group, group_id, created_at, visibility, is_private) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, name, isGroup, groupId, Date.now(), vis, vis === 'private' ? 1 : 0);
  const id = Number(info.lastInsertRowid);
  if (!isGroup && (req.body.allowIds || req.body.denyIds)) {
    try { albumPriv.setVisibility({ id, owner_id: req.userId }, vis, req.body.allowIds, req.body.denyIds); } catch {}
  }
  albumPriv.audit(req.userId, 'user', id, 'create', { visibility: vis, isGroup });
  res.json({ ok: true, id, visibility: vis });
});

router.delete('/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a || a.owner_id !== req.userId) return require('../utils/sec24').denyResource(req, res, 'DELETE /albums/:id', req.params.id);
  const { deleteUploadFiles } = require('../utils/file');
  const urls = db.prepare('SELECT url FROM photos WHERE album_id=?').all(a.id).map(r => r.url);
  deleteUploadFiles(urls, req.userId);
  db.prepare('DELETE FROM albums WHERE id=?').run(a.id);
  db.prepare('DELETE FROM photos WHERE album_id=?').run(a.id);
  try { db.prepare('DELETE FROM album_acl WHERE album_id=?').run(a.id); } catch {}
  res.json({ ok: true });
});

// 相册内照片
router.get('/:id/photos', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '相册不存在' });
  if (a.is_group) {
    const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内' });
  } else if (!albumPriv.canViewAlbum(req.userId, a)) {
    return res.status(403).json({ msg: '该相册未对你开放' });
  }
  const photos = db.prepare(`
    SELECT p.*, u.username AS uploader_name,
      (SELECT COUNT(*) FROM photo_likes pl WHERE pl.photo_id=p.id) AS like_count,
      EXISTS(SELECT 1 FROM photo_likes pl WHERE pl.photo_id=p.id AND pl.user_id=?) AS liked
    FROM photos p LEFT JOIN users u ON u.id=p.uploader_id
    WHERE p.album_id=? ORDER BY p.id DESC
  `).all(req.userId, a.id);
  res.json({ album: a, photos });
});

// 往相册加照片（url 来自 /api/upload/image）
router.post('/:id/photos', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a) return res.status(404).json({ msg: '相册不存在' });
  if (a.is_group) {
    const member = db.prepare('SELECT role FROM group_members WHERE group_id=? AND user_id=?').get(a.group_id, req.userId);
    if (!member) return res.status(403).json({ msg: '不在群内' });
    // (33·A) 仅管理员上传：普通成员后端直接拒绝（前端隐藏入口只是表象，这里是真校验）
    if (a.upload_perm === 'admins' && a.owner_id !== req.userId && member.role !== 'owner' && member.role !== 'admin') {
      return res.status(403).json({ msg: '该群相册仅群主/管理员可上传' });
    }
  } else if (a.owner_id !== req.userId) {
    return res.status(403).json({ msg: '只能往自己的相册加照片' });
  }
  const urls = (Array.isArray(req.body.urls) ? req.body.urls.slice(0, 20) : [])
    .map(x => require('../utils/file').ownUploadUrl(String(x || ''), req.userId)).filter(Boolean);
  // (v1.15.2) 归一化查台账、查不到拒绝
  for (const url of urls) {
    db.prepare('INSERT INTO photos (album_id, uploader_id, url, thumbnail, created_at) VALUES (?,?,?,?,?)')
      .run(a.id, req.userId, url, url, Date.now());
  }
  res.json({ ok: true, added: urls.length });
});

router.delete('/photos/:pid', (req, res) => {
  const p = db.prepare('SELECT * FROM photos WHERE id=?').get(req.params.pid);
  const a = p ? db.prepare('SELECT * FROM albums WHERE id=?').get(p.album_id) : null;
  if (!p || (p.uploader_id !== req.userId && (!a || a.owner_id !== req.userId))) {
    return require('../utils/sec24').denyResource(req, res, 'DELETE /albums/photos/:pid', req.params.pid);
  }
  require('../utils/file').deleteUploadFile(p.url);
  db.prepare('DELETE FROM photos WHERE id=?').run(p.id);
  db.prepare('DELETE FROM photo_likes WHERE photo_id=?').run(p.id);
  res.json({ ok: true });
});

// 照片点赞
router.post('/photos/:pid/like', (req, res) => {
  const p = db.prepare('SELECT * FROM photos WHERE id=?').get(req.params.pid);
  const a = p ? db.prepare('SELECT * FROM albums WHERE id=?').get(p.album_id) : null;
  if (!p || !a || !albumPriv.canViewAlbum(req.userId, a)) return res.status(403).json({ msg: '无权查看该照片' });
  const exist = db.prepare('SELECT id FROM photo_likes WHERE photo_id=? AND user_id=?').get(req.params.pid, req.userId);
  if (exist) { db.prepare('DELETE FROM photo_likes WHERE id=?').run(exist.id); return res.json({ ok: true, liked: false }); }
  db.prepare('INSERT INTO photo_likes (photo_id, user_id, created_at) VALUES (?,?,?)').run(req.params.pid, req.userId, Date.now());
  res.json({ ok: true, liked: true });
});

// 相册隐私详情（主人看指定人/黑名单名单）
router.get('/:id/privacy', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(req.params.id);
  if (!a || a.owner_id !== req.userId || a.is_group) return res.status(403).json({ msg: '只有相册主人能看隐私设置' });
  res.json({ visibility: albumPriv.normVis(a), ...albumPriv.aclList(a.id) });
});
module.exports = router;
