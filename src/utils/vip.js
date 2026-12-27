/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 会员等级：0 普通 / 1 VIP / 2 SVIP（仿 QQ SVIP 分层特权）
const db = require('../db');

function vipLevel(uid) {
  const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid);
  if (!u || !u.vip_until || u.vip_until <= Date.now()) return 0;
  return u.vip_level || 0;
}
// 后台可对单个用户禁用任意功能（优先级最高，SVIP 也拦得住）
function isBlocked(uid, feature) {
  return !!db.prepare('SELECT 1 FROM user_blocks WHERE user_id=? AND feature=?').get(uid, feature);
}
// SVIP 全功能自动解锁；VIP 自动解锁原画质；其余靠邀请码/后台指定解锁；被后台禁用则一律关
// 例外（2026-12-04 站长改定）：钱包对所有注册用户默认开通，不再需要 SVIP/后台指定解锁；
// user_unlocks 里的 wallet 记录从此只是无害摆设；后台「功能禁用」(user_blocks) 对钱包仍然有效。
function isUnlocked(uid, feature) {
  if (isBlocked(uid, feature)) return false;
  if (feature === 'wallet') return true;
  const lv = vipLevel(uid);
  if (lv >= 2) return true;
  if (lv >= 1 && feature === 'hd') return true;
  return !!db.prepare('SELECT 1 FROM user_unlocks WHERE user_id=? AND feature=?').get(uid, feature);
}
// 免费功能是否被后台禁用（发布动态/建群/语音/打卡/留言/认证/购物/加热/赠送）
function canUse(uid, feature) {
  return !isBlocked(uid, feature);
}
/* ---- 存储配额三档默认值（后台「站点设置」可改，走 site_settings） ----
   键：storage_quota_{normal,vip,svip}_mb，单位 MB（整数）。
   未设置 / 值非法 → 内置默认 200 / 1024 / 2048 MB，保证与旧行为完全一致。
   优先级：users.storage_quota_override（单用户单独设置）> 本三档设置 > 内置默认。
   读取带 5 秒内存缓存（上传是热路径，不许每次查库）；后台保存时调 invalidateTierQuotaCache() 立即失效。 */
const QUOTA_MB_DEFAULTS = [200, 1024, 2048];
const QUOTA_MB_KEYS = ['storage_quota_normal_mb', 'storage_quota_vip_mb', 'storage_quota_svip_mb'];
const QUOTA_MB_MIN = 10;       // 下限 10MB：0 或过小会锁死全站上传，服务端禁止
const QUOTA_MB_MAX = 102400;   // 上限 100GB：已远超单机磁盘总量（50GB），再大没有意义
function quotaMbValid(n) { return Number.isInteger(n) && n >= QUOTA_MB_MIN && n <= QUOTA_MB_MAX; }
let _quotaMbCache = { at: 0, mb: null };
function tierQuotaMB() {
  const now = Date.now();
  if (_quotaMbCache.mb && now - _quotaMbCache.at < 5000) return _quotaMbCache.mb;
  const mb = QUOTA_MB_DEFAULTS.slice();
  try {
    const rows = db.prepare('SELECT key, value FROM site_settings WHERE key IN (?,?,?)').all(...QUOTA_MB_KEYS);
    for (const r of rows) {
      const i = QUOTA_MB_KEYS.indexOf(r.key);
      const n = Number(r.value);
      if (i >= 0 && quotaMbValid(n)) mb[i] = n;
    }
  } catch {}
  _quotaMbCache = { at: now, mb };
  return mb;
}
function tierQuotaBytes() { return tierQuotaMB().map(m => m * 1024 * 1024); }
function invalidateTierQuotaCache() { _quotaMbCache = { at: 0, mb: null }; }

function quotaBytes(uid) {
  // 优先级：单用户 override > 后台三档设置 > 内置默认
  try {
    const u = db.prepare('SELECT storage_quota_override FROM users WHERE id=?').get(uid);
    if (u && u.storage_quota_override != null) return u.storage_quota_override;
  } catch {}
  const tiers = tierQuotaBytes();
  return tiers[vipLevel(uid)] || tiers[0];
}
function vaultLimit(uid) {
  const lv = vipLevel(uid);
  return lv >= 2 ? 100000 : lv >= 1 ? 200 : 50;
}
const FEATURE_CATALOG = [
  { key: 'wallet', name: '模拟钱包（转账/红包）【已改：全员默认开通，解锁设置已废弃】', gated: false },
  { key: 'vault', name: '保险箱', gated: true },
  { key: 'hd', name: '原画质发送', gated: true },
  { key: 'kitty_vip', name: '专属装扮', gated: true },
  { key: 'shop', name: '商城购物', gated: false },
  { key: 'moments', name: '发布动态', gated: false },
  { key: 'create_group', name: '创建群聊', gated: false },
  { key: 'voice', name: '语音消息', gated: false },
  { key: 'checkin', name: '每日打卡', gated: false },
  { key: 'board', name: '主页留言', gated: false },
  { key: 'verify', name: '申请官方认证', gated: false },
  { key: 'boost', name: '作品加热', gated: false },
  { key: 'gift', name: '赠送会员卡', gated: false },
  { key: 'feedback', name: '意见反馈', gated: false },
  { key: 'live_stream', name: '直播：开播', gated: false },
  { key: 'live_enter', name: '直播：进入直播间', gated: false },
  { key: 'live_chat', name: '直播：弹幕发言', gated: false },
  { key: 'live_gift', name: '直播：赠送礼物', gated: false },
  { key: 'post_work', name: '发布作品/动态', gated: false },
  { key: 'comment', name: '发表评论', gated: false },
  { key: 'follow', name: '关注他人', gated: false },
  { key: 'follow_recv', name: '禁止别人关注他（关闭被关注）', gated: false },
];
module.exports = { vipLevel, isUnlocked, isBlocked, canUse, quotaBytes, vaultLimit, FEATURE_CATALOG, tierQuotaMB, tierQuotaBytes, invalidateTierQuotaCache, quotaMbValid, QUOTA_MB_DEFAULTS, QUOTA_MB_KEYS, QUOTA_MB_MIN, QUOTA_MB_MAX };
