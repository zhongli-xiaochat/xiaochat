/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R1) 青少年模式后端强制：开启 teen_mode 的用户，在 22:30–次日 06:00（Asia/Shanghai）
   禁止发送聊天消息与钱包支付类操作。开关在 /api/auth/teen-mode，默认关，旧用户不受影响。 */
const db = require('../db');

function isQuietHours(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    const h = Number((parts.find(p => p.type === 'hour') || {}).value || 0);
    const m = Number((parts.find(p => p.type === 'minute') || {}).value || 0);
    const mins = h * 60 + m;
    return mins >= 22 * 60 + 30 || mins < 6 * 60;
  } catch { return false; }
}
function teenBlocked(uid) {
  if (!isQuietHours()) return false;
  try {
    const u = db.prepare('SELECT teen_mode FROM users WHERE id=?').get(uid);
    return !!(u && u.teen_mode);
  } catch { return false; }
}
module.exports = { isQuietHours, teenBlocked };
