/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// Socket.IO 实例持有者（让 REST 路由也能实时推送，如钱包卡片消息）
let io = null;
module.exports = { setIo(v) { io = v; }, getIo() { return io; } };
