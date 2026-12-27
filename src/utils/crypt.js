/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 静态加密（AES-256-GCM）：v1.23.47 起委托 crypto1279 密钥环（随机IV、kid轮换、
// enc:v2 格式；历史 enc:v1 密文照常可解）。密钥 env XC_ENC_KEYS 或 JWT_SECRET 派生。
const c = require('./crypto1279');
module.exports = { encrypt: c.encrypt, decrypt: c.decrypt, isEncrypted: c.isEncrypted };
