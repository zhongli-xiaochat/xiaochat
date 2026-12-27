/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 在线状态内存表：userId -> socketId（单实例部署，2核2G 不上 Redis）
const onlineMap = new Map();
function isOnline(uid) { return onlineMap.has(Number(uid)); }
module.exports = { onlineMap, isOnline };
