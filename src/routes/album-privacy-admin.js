/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.21.2 后台相册隐私管控：总览/强制收紧可见性/审计。普通管理员需 security 权限，站长恒放行。 */
const express = require('express');
const db = require('../db');
const { adminAuth, requirePerm } = require('../middleware/admin-auth');
const albumPriv = require('../utils/album-privacy');
const router = express.Router();
router.use(adminAuth, requirePerm('security'));
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d });

router.get('/state', (req, res) => {
  const vis = String(req.query.visibility || '');
  const q = String(req.query.q || '').slice(0, 40);
  let rows = db.prepare(`SELECT a.id,a.name,a.owner_id,a.is_group,a.visibility,a.is_private,a.created_at,
    u.username AS owner_name, u.account AS owner_account,
    (SELECT COUNT(*) FROM photos p WHERE p.album_id=a.id) AS photo_count,
    (SELECT COUNT(*) FROM album_acl x WHERE x.album_id=a.id AND x.kind='allow') AS allow_count,
    (SELECT COUNT(*) FROM album_acl x WHERE x.album_id=a.id AND x.kind='deny') AS deny_count
    FROM albums a LEFT JOIN users u ON u.id=a.owner_id WHERE a.is_group=0 ORDER BY a.id DESC LIMIT 500`).all();
  rows = rows.map(a => ({ ...a, visibility: albumPriv.normVis(a) }));
  if (albumPriv.VIS.includes(vis)) rows = rows.filter(a => a.visibility === vis);
  if (q) rows = rows.filter(a => (a.name || '').includes(q) || (a.owner_name || '').includes(q) || String(a.owner_id) === q);
  const counts = {};
  db.prepare('SELECT visibility, COUNT(*) c FROM albums WHERE is_group=0 GROUP BY visibility').all()
    .forEach(r => { counts[r.visibility || 'friends'] = r.c; });
  const audit = db.prepare('SELECT * FROM album_privacy_audit ORDER BY id DESC LIMIT 100').all();
  ok(res, { albums: rows.slice(0, 200), counts, audit });
});
router.put('/albums/:id/visibility', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=? AND is_group=0').get(req.params.id);
  if (!a) return res.status(404).json({ code: 404, msg: '相册不存在' });
  try {
    const cur = albumPriv.aclList(a.id);
    const r = albumPriv.setVisibility(a, req.body.visibility,
      req.body.allowIds || cur.allow.map(x => x.user_id), req.body.denyIds || cur.deny.map(x => x.user_id));
    albumPriv.audit(req.admin.id, 'admin', a.id, 'admin_set_visibility', { from: albumPriv.normVis(a), ...r });
    try { require('../utils/admin-log').writeLog(req.admin.id, 'album_privacy', 'album', a.id, r, req.ip); } catch {}
    ok(res, r);
  } catch (e) { res.status(e.status || 400).json({ code: e.status || 400, msg: e.message }); }
});
module.exports = router;
