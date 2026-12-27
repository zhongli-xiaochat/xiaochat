/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* fix1295 存量大额根治：SQLite INTEGER 列存入 JS 超 int64 数字后实际类型变 REAL，
   CAST AS TEXT 形如 1.0e+30 / 123.45，BigInt(text) 直接抛
   "Cannot convert ... to a BigInt"，让 /api/wallet/me 与支付整链 500。
   本工具把整数、科学计数法、小数文本统一截断为 BigInt（向零），永不抛错。 */
const MAX_SAFE = 9007199254740991n;
function parseBigIntValue(v, fallback = 0n) {
  try {
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return fallback;
      if (Number.isSafeInteger(v)) return BigInt(v);
      v = String(v);
    }
    const t = String(v == null ? '' : v).trim();
    const m = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(t);
    if (!m) return fallback;
    const sign = m[1] === '-' ? -1n : 1n;
    let digits = (m[2] + (m[3] || '')).replace(/^0+(?=\d)/, '');
    let exp = (m[4] ? parseInt(m[4], 10) : 0) - (m[3] ? m[3].length : 0);
    if (!Number.isFinite(exp)) return fallback;
    if (digits === '0') return 0n;
    if (exp >= 0) {
      if (exp > 400) exp = 400; // DB REAL 上限约 1e308，封顶防异常文本撑爆内存
      return sign * BigInt(digits + '0'.repeat(exp));
    }
    const cut = digits.length + exp;
    if (cut <= 0) return 0n;
    return sign * BigInt(digits.slice(0, cut));
  } catch { return fallback; }
}
function clampSafeNumber(v) {
  const b = parseBigIntValue(v);
  return b > MAX_SAFE ? 9007199254740991 : b < -MAX_SAFE ? -9007199254740991 : Number(b);
}
function bigIntText(v) { return parseBigIntValue(v).toString(); }
module.exports = { parseBigIntValue, clampSafeNumber, bigIntText, MAX_SAFE };
