/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R3) 媒体签名 URL 签发：把 /uploads/... 路径签成带过期时间的临时链接（下载/外发场景用） */
const express = require('express');
const { auth } = require('../middleware/auth');
const { signPath } = require('../utils/media');
const router = express.Router();
router.use(auth);

router.get('/sign', (req, res) => {
  const url = String(req.query.url || '');
  if (!url.startsWith('/uploads/') || url.includes('..')) return res.status(400).json({ msg: '只能签发 /uploads/ 下的文件' });
  // 只能为自己上传的文件签外链，防任意账号把他人私聊/人脸文件签发外发
  try { const db = require('../db'); const own = db.prepare('SELECT id FROM upload_ledger WHERE user_id=? AND url=?').get(req.userId, url);
    if (!own) return res.status(403).json({ msg: '只能签发自己上传的文件' }); } catch { return res.status(500).json({ msg: '签发失败' }); }
  const ttl = Math.min(86400, Math.max(60, Number(req.query.ttl) || 3600));
  const { exp, sig } = signPath(url, ttl);
  res.json({ url: `${url}?msig=${sig}&mexp=${exp}`, expires_at: exp * 1000 });
});

module.exports = router;
