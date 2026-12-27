/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.15.1 体检) 动态可见性统一判定：详情/转发/收藏/评论/点赞/分享/红包共用。
 * 此前各入口只查 private 或不查，私密/好友/粉丝动态可被枚举 ID 读走、转发公开。 */
const db = require('../db');

function idList(v) {
  if (Array.isArray(v)) return v.map(Number).filter(Boolean);
  try { const p = JSON.parse(v || '[]'); if (Array.isArray(p)) return p.map(Number).filter(Boolean); } catch {}
  return String(v || '').split(',').map(Number).filter(Boolean);
}

function canViewMoment(m, viewerId) {
  if (!m || !viewerId) return false;
  if (m.user_id === viewerId) return true;
  const blocked = db.prepare('SELECT id FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)')
    .get(viewerId, m.user_id, m.user_id, viewerId);
  if (blocked) return false;
  if (idList(m.exclude).includes(viewerId)) return false;
  const vt = idList(m.visible_to);
  if (vt.length && !vt.includes(viewerId)) return false;
  try {
    const author = db.prepare('SELECT moments_days FROM users WHERE id=?').get(m.user_id);
    if (author && author.moments_days > 0 && Date.now() - m.created_at > author.moments_days * 86400000) return false;
  } catch {}
  const vis = m.visibility || 'public';
  if (vis === 'public') return true;
  if (vis === 'private') return false;
  if (vis === 'friends') {
    return !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(viewerId, m.user_id);
  }
  if (vis === 'followers') {
    return !!db.prepare('SELECT id FROM follows WHERE follower_id=? AND followee_id=?').get(viewerId, m.user_id)
      || !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(viewerId, m.user_id);
  }
  return false;
}

module.exports = { canViewMoment };
