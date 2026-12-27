/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23.57 扫码令牌哈希落库：库中只存 SHA-256，原文只出现在二维码/响应一次 */
const crypto = require('crypto');
function hashQrToken(raw) {
  return crypto.createHash('sha256').update('xc1290-qr:' + String(raw || '')).digest('hex');
}
module.exports = { hashQrToken };
