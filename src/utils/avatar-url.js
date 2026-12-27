/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 头像/封面 URL 白名单（存储型 XSS 防线，与前端 avatarUrlRaw 同一口径）：
   只允许站内上传/静态路径（/uploads/、/img/、/assets/）或 https 外链，
   且不含空白、引号、尖括号、反引号、反斜杠等可跳出 HTML 属性的字符。
   空字符串表示清除头像，视为合法。 */
const SAFE_AVATAR_RE = /^(?:\/(?:uploads|img|assets)\/[^\s"'<>`\\]+|https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>`\\]*)?)$/i;

function isSafeAvatarUrl(v) {
  if (v === '' || v === null || v === undefined) return true;
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!s) return true;
  if (s.length > 500) return false;
  return SAFE_AVATAR_RE.test(s);
}

module.exports = { isSafeAvatarUrl, SAFE_AVATAR_RE };
