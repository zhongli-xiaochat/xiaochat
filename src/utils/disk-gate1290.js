/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23.57 磁盘水位闸：落盘类请求写入前检查剩余空间（后台 disk_alert_gb 可配，默认保留2GB）。
   不恢复单文件大小限制，只防服务器磁盘被写满拖垮全站。 */
const fs = require('fs');
const path = require('path');
function diskInfo() {
  try {
    const root = path.join(__dirname, '..', '..');
    const st = fs.statfsSync(root);
    return { free: Number(st.bavail) * Number(st.bsize), total: Number(st.blocks) * Number(st.bsize) };
  } catch { return { free: Infinity, total: Infinity }; }
}
function freeBytes() { return diskInfo().free; }
function reserveBytes() {
  let gb = 2;
  try {
    const db = require('../db');
    const r = db.prepare("SELECT value FROM site_settings WHERE key='disk_alert_gb'").get();
    if (r) gb = Number(r.value) || 2;
  } catch {}
  const want = Math.max(0.1, gb) * 1024 * 1024 * 1024;
  const total = diskInfo().total;
  return Number.isFinite(total) && gb <= 10 ? Math.min(want, total * 0.05) : want; /* 小磁盘按5%保留，防误锁 */
}
function diskGate(req, res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  const p = String(req.path || '');
  if (!/(upload|music|tree|media|backup|import|app-update|release|dressup|files|chunk)/i.test(p)) return next();
  const len = Number(req.headers['content-length'] || 0) || 0;
  const free = freeBytes();
  if (free - len < reserveBytes()) {
    try { require('./exceptions').recordException('disk_low', new Error('磁盘剩余不足，拒绝写入 ' + p), req.method + ' ' + p); } catch {}
    return res.status(507).json({ code: 507, msg: '服务器存储空间不足，已暂停上传，请联系站长清理后再试' });
  }
  next();
}
module.exports = { diskGate, freeBytes, reserveBytes };
