/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 速度档位与存储配额（f25 下载节流、f29 速度包/存储页、upload 配额共用）
// 下载档位（KB/s）：普通 512 / VIP 2048 / SVIP 5120；速度包有效期内取更高档。
// 存储配额三档：后台站点设置可改（vip.js tierQuotaBytes，默认普通 200MB / VIP 1GB / SVIP 2GB）；
// users.storage_quota_override 单用户单独覆盖，优先级最高。本文件与 vip.js 共用同一数据源，不许各写一份。
const db = require('../db');
const { vipLevel, tierQuotaBytes } = require('./vip');

function addCol(t, c, def) { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} }
addCol('users', 'storage_quota_override', 'INTEGER');
addCol('users', 'growth_boost_until', 'INTEGER DEFAULT 0');
addCol('users', 'growth_boost_mult', 'INTEGER DEFAULT 1');
db.exec(`CREATE TABLE IF NOT EXISTS speed_packs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT DEFAULT '',
  rate_kbps INTEGER NOT NULL, until INTEGER NOT NULL, perf_flag INTEGER DEFAULT 0, created_at INTEGER NOT NULL
)`);

const BASE_RATES = [512, 2048, 5120];
const BASE_NAMES = ['基础档', 'VIP 档', 'SVIP 档'];
const QUOTAS = [200 * 1024 * 1024, 1073741824, 2 * 1073741824]; // 内置默认（字节），仅作兜底常量；实际生效值走 tierQuotaBytes()

function tierOf(uid) {
  const lv = vipLevel(uid);
  let rate = BASE_RATES[lv] || 512;
  let source = BASE_NAMES[lv] || '基础档';
  let packUntil = 0, packKind = '';
  const p = db.prepare('SELECT * FROM speed_packs WHERE user_id=? AND until>? ORDER BY rate_kbps DESC LIMIT 1').get(uid, Date.now());
  if (p) {
    packUntil = p.until; packKind = p.kind;
    if (p.rate_kbps > rate) { rate = p.rate_kbps; source = '速度包'; }
  }
  return { rate_kbps: rate, source, vip_level: lv, pack_until: packUntil, pack_kind: packKind };
}

function usedBytes(uid) {
  try {
    const r = db.prepare('SELECT COALESCE(SUM(size),0) s FROM upload_ledger WHERE user_id=?').get(uid);
    return r ? r.s : 0;
  } catch { return 0; }
}
function quotaOf(uid) {
  const lv = vipLevel(uid);
  let override = null;
  try {
    const u = db.prepare('SELECT storage_quota_override FROM users WHERE id=?').get(uid);
    if (u && u.storage_quota_override != null) override = u.storage_quota_override;
  } catch {}
  const tiers = tierQuotaBytes();
  return {
    used: usedBytes(uid), quota: override != null ? override : tiers[lv], override, vip_level: lv,
    tiers: { normal: tiers[0], vip: tiers[1], svip: tiers[2] },       // 当前生效三档（字节），供用户端文案动态渲染
    tiers_mb: { normal: tiers[0] / 1048576, vip: tiers[1] / 1048576, svip: tiers[2] / 1048576 },
  };
}

module.exports = { tierOf, quotaOf, usedBytes, BASE_RATES, QUOTAS };
