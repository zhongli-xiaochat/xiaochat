/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 成长等级体系（仿 QQ）：成长值 → 月数 → 星星/月亮/太阳/皇冠/Hello Kitty 图标合成
// 30 成长值 = 1 个月 = 1 颗星；4 星 = 1 月亮；4 月亮 = 1 太阳；4 太阳 = 1 皇冠；4 皇冠 = 1 个 Hello Kitty（最高，彩色）
const db = require('../db');
const { vipLevel } = require('./vip');

function levelFromGrowth(growth) {
  const g = Number.isFinite(Number(growth)) ? Math.max(0, Math.min(1000000, Number(growth))) : 0;
  const months = Math.floor(g / 30);
  let rest = months;
  const kitty = Math.floor(rest / 256); rest %= 256;
  const crown = Math.floor(rest / 64); rest %= 64;
  const sun = Math.floor(rest / 16); rest %= 16;
  const moon = Math.floor(rest / 4); rest %= 4;
  const star = rest;
  return { months, kitty, crown, sun, moon, star, level: months };
}
function iconsOf(lv) {
  const parts = [];
  for (let i = 0; i < Math.min(4, lv.kitty || 0); i++) parts.push({ type: 'kitty', label: 'Hello Kitty' });
  for (let i = 0; i < lv.crown; i++) parts.push({ type: 'crown', label: '皇冠' });
  for (let i = 0; i < lv.sun; i++) parts.push({ type: 'sun', label: '太阳' });
  for (let i = 0; i < lv.moon; i++) parts.push({ type: 'moon', label: '月亮' });
  for (let i = 0; i < lv.star; i++) parts.push({ type: 'star', label: '星星' });
  return parts;
}
// 每日登录成长：普通 +1/天，VIP ×2，SVIP ×3（QQ 式会员加速成长）
function grantDailyGrowth(uid) {
  const today = new Date().toISOString().slice(0, 10);
  const u = db.prepare('SELECT growth_value, last_growth_day FROM users WHERE id=?').get(uid);
  if (!u || u.last_growth_day === today) return 0;
  const mult = [1, 2, 3][vipLevel(uid)] || 1;
  db.prepare('UPDATE users SET growth_value = growth_value + ?, last_growth_day=? WHERE id=?').run(mult, today, uid);
  return mult;
}
function addGrowth(uid, points) {
  // f29 成长加速包：growth_boost_until 未过期时按 growth_boost_mult 倍增（取整）后再入账；返回实际入账值
  let applied = points;
  if (points > 0) {
    try {
      const u = db.prepare('SELECT growth_boost_until, growth_boost_mult FROM users WHERE id=?').get(uid);
      if (u && (u.growth_boost_until || 0) > Date.now() && (u.growth_boost_mult || 1) > 1) {
        applied = Math.floor(points * u.growth_boost_mult);
      }
    } catch {}
  }
  db.prepare('UPDATE users SET growth_value = growth_value + ? WHERE id=?').run(applied, uid);
  return applied;
}
module.exports = { levelFromGrowth, iconsOf, grantDailyGrowth, addGrowth };
