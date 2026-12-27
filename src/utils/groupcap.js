/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 群成员上限：按群主会员档位 [100, 500, 2000]（普通/VIP/SVIP）。
// 测试覆盖：环境变量 XC_GROUP_CAPS="3,5,9" 时用它替换三档上限。
const db = require('../db');
const { vipLevel } = require('./vip');

function caps() {
  const raw = String(process.env.XC_GROUP_CAPS || '').trim();
  if (raw) {
    const parts = raw.split(',').map(s => Math.floor(Number(s.trim())));
    if (parts.length === 3 && parts.every(n => Number.isFinite(n) && n > 0)) return parts;
  }
  return [100, 500, 2000];
}
function capForOwner(ownerId) {
  const list = caps();
  const lv = vipLevel(ownerId);
  return list[lv] != null ? list[lv] : list[0];
}
function memberCount(groupId) {
  return db.prepare('SELECT COUNT(*) c FROM group_members WHERE group_id=?').get(groupId).c;
}
// 超限返回错误文案字符串，未超限返回 null。group 可传群行或群 id。
function capError(group) {
  const g = typeof group === 'object' && group !== null ? group : db.prepare('SELECT * FROM groups WHERE id=?').get(group);
  if (!g) return '群不存在';
  const cap = capForOwner(g.owner_id);
  if (memberCount(g.id) >= cap) return `群成员已达上限（${cap} 人）`;
  return null;
}
module.exports = { caps, capForOwner, memberCount, capError };
