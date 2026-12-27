/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 陌生人私信门槛 + uid 遍历群发限频。
   谁能给我发私信（users.dm_scope）：all=所有人 / friends=仅好友（默认）/ mutual=仅互相关注。
   - friends：仅好友（任一方向 friends 行）可发，互关但非好友也不行——这是选这一档的意义。
   - mutual：互相关注可发；好友是更强关系，同样放行（不让好友被互关档误伤）。
   - 对方曾主动给我发过消息（真实用户消息）时允许回复：对方已表达联系意愿，
     且遍历群发者拿不到这条豁免（没人先给他发）。
   - all 时仍叠加 round35 规则：非好友非互关每天每人 1 条（sockets 层执行）。
   群发限频：按发送者统计窗口内联系的「不同陌生人」数（好友/互关不计、同一人重复不重复计、
   被门槛拒绝/目标不存在的尝试也计——遍历 uid 探测同样被截断并告警）。 */
const db = require('../db');
const settings = require('./site-settings');

const SCOPES = ['all', 'friends', 'mutual'];
const DEFAULT_SCOPE = 'friends';
function normalizeScope(v) { return SCOPES.includes(v) ? v : DEFAULT_SCOPE; }
function scopeOf(uid) {
  try {
    const r = db.prepare('SELECT dm_scope FROM users WHERE id=?').get(uid);
    return normalizeScope(r && r.dm_scope);
  } catch { return DEFAULT_SCOPE; }
}
function isFriend(a, b) {
  try { return !!db.prepare('SELECT id FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(a, b, b, a); }
  catch { return false; }
}
function isMutualFollow(a, b) {
  try {
    return !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(a, b)
      && !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(b, a);
  } catch { return false; }
}
function hasPriorInbound(fromId, toId) {
  // toId 曾主动给 fromId 发过真实消息（排除系统卡/官方通知类）
  try {
    return !!db.prepare(`SELECT id FROM messages WHERE from_id=? AND to_id=?
      AND type NOT IN ('system','broadcast') LIMIT 1`).get(toId, fromId);
  } catch { return false; }
}
function relationOf(fromId, toId) {
  if (fromId === toId) return 'self';
  if (isFriend(fromId, toId)) return 'friend';
  if (isMutualFollow(fromId, toId)) return 'mutual';
  return 'stranger';
}
function canDm(fromId, toId) {
  const scope = scopeOf(toId);
  const relation = relationOf(fromId, toId);
  if (relation === 'self' || scope === 'all') return { ok: true, scope, relation };
  if (scope === 'friends' && relation === 'friend') return { ok: true, scope, relation };
  if (scope === 'mutual' && (relation === 'mutual' || relation === 'friend')) return { ok: true, scope, relation };
  if (hasPriorInbound(fromId, toId)) return { ok: true, scope, relation, reply: true };
  return scope === 'mutual'
    ? { ok: false, scope, relation, code: 'DM_MUTUAL_ONLY', msg: '对方只接收互相关注的人私信，互关后就能聊' }
    : { ok: false, scope, relation, code: 'DM_FRIENDS_ONLY', msg: '对方只接收好友私信，先加好友再聊吧' };
}

/* ---- uid 遍历群发限频（内存滑动窗口，与 sec24 蠕虫风控同口径，重启清零） ---- */
const _fanout = new Map(); // fromId -> Map(toId -> firstTs)
function fanoutCfg() {
  const num = (k, d, lo, hi) => {
    const v = Number(settings.get(k));
    return Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, Math.floor(v))) : d;
  };
  return {
    max: num('dm_fanout_max', 10, 3, 100),            // 窗口内最多联系的不同陌生人数
    windowMs: num('dm_fanout_window_sec', 600, 60, 86400) * 1000,
  };
}
function checkFanout(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return { ok: true };
  if (relationOf(fromId, toId) !== 'stranger') return { ok: true }; // 好友/互关群发祝福不计
  const { max, windowMs } = fanoutCfg();
  const now = Date.now();
  let m = _fanout.get(fromId);
  if (!m) { m = new Map(); _fanout.set(fromId, m); }
  for (const [k, ts] of m) if (now - ts >= windowMs) m.delete(k);
  if (m.has(toId)) return { ok: true, distinct: m.size }; // 同一人重复发不重复计
  if (m.size >= max) {
    const oldest = Math.min(...m.values());
    const retry = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    try {
      require('./sec24').alert('worm',
        `uid遍历群发限频：用户 ${fromId} ${Math.round(windowMs / 60000)} 分钟内已尝试联系 ${m.size} 位不同陌生人（上限 ${max}），已拦截`,
        { userId: fromId });
    } catch {}
    return {
      ok: false, code: 'DM_FANOUT_LIMIT', distinct: m.size, retry_after_sec: retry,
      msg: `短时间内给太多陌生人发私信了，请稍后再试（${Math.round(windowMs / 60000)} 分钟内最多联系 ${max} 位陌生人）`,
    };
  }
  m.set(toId, now);
  if (_fanout.size > 20000) { // 防内存无限增长：清掉窗口已空的发送者
    for (const [uid, mm] of _fanout) { for (const [k, ts] of mm) if (now - ts >= windowMs) mm.delete(k); if (!mm.size) _fanout.delete(uid); }
  }
  return { ok: true, distinct: m.size };
}

module.exports = {
  SCOPES, DEFAULT_SCOPE, normalizeScope, scopeOf,
  isFriend, isMutualFollow, relationOf, canDm, checkFanout,
  _resetFanout: () => _fanout.clear(),
};
