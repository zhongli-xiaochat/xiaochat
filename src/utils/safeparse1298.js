/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1298 库内 JSON 字段安全解析:存量脏数据一条不打挂整页/整接口
   fix1299 统一工具补齐:safeParse(任意回退)/cloneJson(深拷贝不抛)。
   约定:脏数据/空值/非字符串一律回退,永不抛错;回退值由调用方传新鲜字面量。 */
function safeParse(v, fallback = null) {
  if (v == null || v === '') return fallback;
  if (typeof v === 'object') return v; // 已是对象/数组(上游已解析)直接用
  try { const o = JSON.parse(v); return o == null ? fallback : o; } catch { return fallback; }
}
function safeArr(v) { const a = safeParse(v, []); return Array.isArray(a) ? a : []; }
function safeObj(v) { const o = safeParse(v, {}); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
function cloneJson(v, fallback = {}) {
  try { return JSON.parse(JSON.stringify(v)); } catch { return fallback; }
}
module.exports = { safeArr, safeObj, safeParse, cloneJson };
