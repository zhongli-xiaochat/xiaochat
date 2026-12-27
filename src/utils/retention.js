/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-retention) 用户留存 + 活跃系统 · 工具层
   设计要点：
   - daily_activity：轻量打点（user_id, day, feature），登录/关键行为每天每人每功能一行；
     由 server.js 的打点中间件写入（路径前缀 → 功能名），'app' 表示当日活跃。
     历史活跃用 login_logs 在统计时 UNION 兜底，并可一次性回填。
   - retention_claims：全部奖励的发放台账，UNIQUE(user_id, kind, ref) 保证幂等——
     领奖先落台账再发钱，重复点只发一次；金币走 wallet.credit 正规账本（type=retention_reward）。
   - retention_exp：经验值（与既有 growth_value 并行，互不干扰）；发经验有单日总上限与分来源上限防刷。
   - 金币（钱包分）奖励有单日总上限（默认 ¥5=500 分，后台 retention_daily_coin_cap_cents 可配）。
   - 总开关 site_settings.retention_enabled（默认开），关后不发新奖励、面板数据仍可查。 */
const db = require('../db');
const cfg = require('./config');

db.exec(`CREATE TABLE IF NOT EXISTS daily_activity (
  user_id INTEGER NOT NULL, day TEXT NOT NULL, feature TEXT NOT NULL,
  PRIMARY KEY (user_id, day, feature)
);
CREATE INDEX IF NOT EXISTS idx_daily_activity_day ON daily_activity(day, feature);
CREATE TABLE IF NOT EXISTS retention_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL,
  coins_cents INTEGER NOT NULL DEFAULT 0, exp INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE (user_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS idx_retention_claims_user ON retention_claims(user_id, day);
CREATE TABLE IF NOT EXISTS retention_exp (
  user_id INTEGER PRIMARY KEY, exp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS retention_exp_daily (
  user_id INTEGER NOT NULL, day TEXT NOT NULL, source TEXT NOT NULL, exp INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, source)
);
CREATE TABLE IF NOT EXISTS retention_items (
  user_id INTEGER NOT NULL, item TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, item)
);`);

/* ---------- 日期工具（本地时区，与 checkins 的 checkin_date 口径一致） ---------- */
function dateStr(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function todayStr() { return dateStr(new Date()); }
function dayStartMs(dayStr) { const d = new Date(dayStr + 'T00:00:00'); return d.getTime(); }
function addDays(dayStr, n) { const d = new Date(dayStr + 'T00:00:00'); d.setDate(d.getDate() + n); return dateStr(d); }
/* ISO 周键：YYYY-Www（周一起） */
function weekKey(dayStr) {
  const d = new Date(dayStr + 'T00:00:00');
  const dow = (d.getDay() + 6) % 7; // 周一=0
  d.setDate(d.getDate() - dow + 3); // 本周周四定年份
  const year = d.getFullYear();
  const firstThu = new Date(year, 0, 4);
  const fdow = (firstThu.getDay() + 6) % 7;
  firstThu.setDate(firstThu.getDate() - fdow + 3);
  const week = 1 + Math.round((d - firstThu) / (7 * 86400000));
  return year + '-W' + String(week).padStart(2, '0');
}
function weekStartDay(dayStr) {
  const d = new Date(dayStr + 'T00:00:00');
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return dateStr(d);
}

/* ---------- 配置 ---------- */
function enabled() { return cfg.getSetting('retention_enabled') !== '0'; }
function coinDailyCap() {
  const v = parseInt(cfg.getSetting('retention_daily_coin_cap_cents') || '', 10);
  return Number.isFinite(v) && v >= 0 ? v : 500; // 默认 ¥5/日
}
function expDailyCap() {
  const v = parseInt(cfg.getSetting('retention_daily_exp_cap') || '', 10);
  return Number.isFinite(v) && v > 0 ? v : 300;
}

/* ---------- 打点 ---------- */
/* (性能优化5) 内存 Set 去重：此前每个 /api 请求都 INSERT OR IGNORE 写一次库
 * （抢 SQLite 写锁）；现在同人同日同功能进程内只写首次，后续零 DB 操作。
 * Set 按日滚动清理 + 容量上限，防长驻内存膨胀；写失败则移出 Set 允许重试。 */
const _trackSeen = new Set();
let _trackDay = '';
function track(uid, feature) {
  if (!uid || !feature) return;
  const day = todayStr();
  if (day !== _trackDay) { _trackSeen.clear(); _trackDay = day; }
  const feat = String(feature).slice(0, 24);
  const key = uid + '|' + feat;
  if (_trackSeen.has(key)) return;
  if (_trackSeen.size >= 200000) _trackSeen.clear(); // 极端量下宁可多写几次库也不爆内存
  _trackSeen.add(key);
  try {
    db.prepare('INSERT OR IGNORE INTO daily_activity (user_id, day, feature) VALUES (?,?,?)')
      .run(uid, day, feat);
  } catch { _trackSeen.delete(key); }
}
/* 把 login_logs 的历史登录回填为 'app' 活跃（幂等，可重复调用） */
let backfilled = false;
function backfillFromLoginLogs() {
  if (backfilled) return; backfilled = true;
  try {
    db.exec(`INSERT OR IGNORE INTO daily_activity (user_id, day, feature)
      SELECT user_id, date(created_at/1000, 'unixepoch', 'localtime'), 'app' FROM login_logs`);
  } catch {}
}

/* ---------- 签到连续天数（与 checkin.js streakOf 同口径） ---------- */
function checkinDates(uid) {
  return new Set(db.prepare('SELECT checkin_date FROM checkins WHERE user_id=?').all(uid).map(r => r.checkin_date));
}
function streakOf(uid) {
  const set = checkinDates(uid);
  let streak = 0;
  let cursor = todayStr();
  if (!set.has(cursor)) cursor = addDays(cursor, -1);
  while (set.has(cursor)) { streak++; cursor = addDays(cursor, -1); }
  return { streak, total: set.size, episodeStart: streak ? addDays(cursor, 1) : todayStr() };
}

/* ---------- 经验与等级（Lv1–Lv50）：need(L)=25·L·(L-1) 累计经验 ---------- */
function levelNeed(level) { return 25 * level * (level - 1); }
function levelOf(exp) {
  let lv = 1;
  while (lv < 50 && exp >= levelNeed(lv + 1)) lv++;
  return lv;
}
function expOf(uid) {
  const r = db.prepare('SELECT exp FROM retention_exp WHERE user_id=?').get(uid);
  return r ? r.exp : 0;
}
const EXP_SOURCE_CAPS = { task: 220, achv: 220, checkin: 80, newbie: 400, comeback: 60, misc: 100 };
function grantExp(uid, amount, source) {
  amount = Math.floor(Number(amount) || 0);
  if (amount <= 0) return 0;
  const day = todayStr();
  const srcCap = EXP_SOURCE_CAPS[source] || 100;
  const srcRow = db.prepare('SELECT exp FROM retention_exp_daily WHERE user_id=? AND day=? AND source=?').get(uid, day, source);
  const srcUsed = srcRow ? srcRow.exp : 0;
  const allRow = db.prepare('SELECT COALESCE(SUM(exp),0) s FROM retention_exp_daily WHERE user_id=? AND day=?').get(uid, day);
  const allUsed = allRow ? allRow.s : 0;
  const grant = Math.max(0, Math.min(amount, srcCap - srcUsed, expDailyCap() - allUsed));
  if (grant <= 0) return 0;
  db.prepare(`INSERT INTO retention_exp_daily (user_id, day, source, exp) VALUES (?,?,?,?)
    ON CONFLICT(user_id, day, source) DO UPDATE SET exp=exp+excluded.exp`).run(uid, day, source, grant);
  db.prepare(`INSERT INTO retention_exp (user_id, exp, updated_at) VALUES (?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET exp=exp+excluded.exp, updated_at=excluded.updated_at`).run(uid, grant, Date.now());
  return grant;
}

/* ---------- 奖励发放（幂等 + 金币日上限 + 账本留痕） ----------
   返回 { ok, already, coins, exp }；already=true 表示此前已领过。 */
function claimReward(uid, kind, ref, coins, exp, source, note) {
  if (!enabled()) return { ok: false, disabled: true, coins: 0, exp: 0 };
  coins = Math.max(0, Math.floor(Number(coins) || 0));
  const day = todayStr();
  // 金币日上限：今日已发金币（含本系统全部 kind）封顶
  let grantCoins = coins;
  if (coins > 0) {
    const row = db.prepare('SELECT COALESCE(SUM(coins_cents),0) s FROM retention_claims WHERE user_id=? AND day=?').get(uid, day);
    const used = row ? row.s : 0;
    grantCoins = Math.max(0, Math.min(coins, coinDailyCap() - used));
  }
  let info;
  try {
    info = db.prepare('INSERT INTO retention_claims (user_id, kind, ref, coins_cents, exp, day, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(uid, kind, String(ref), grantCoins, 0, day, Date.now());
  } catch (e) {
    if (String(e && e.message || '').includes('UNIQUE')) return { ok: true, already: true, coins: 0, exp: 0 };
    throw e;
  }
  let grantedExp = 0;
  try {
    if (grantCoins > 0) require('../routes/wallet').credit(uid, grantCoins, 'retention_reward', 0, kind + ':' + ref, note || '留存奖励');
    grantedExp = grantExp(uid, exp, source || kind);
    if (grantedExp) db.prepare('UPDATE retention_claims SET exp=? WHERE id=?').run(grantedExp, Number(info.lastInsertRowid));
  } catch (e) {
    // 发放失败则回滚台账，允许重试
    try { db.prepare('DELETE FROM retention_claims WHERE id=?').run(Number(info.lastInsertRowid)); } catch {}
    throw e;
  }
  return { ok: true, already: false, coins: grantCoins, exp: grantedExp };
}
function hasClaimed(uid, kind, ref) {
  return !!db.prepare('SELECT id FROM retention_claims WHERE user_id=? AND kind=? AND ref=?').get(uid, kind, String(ref));
}
function claimedRefs(uid, kind) {
  return new Set(db.prepare('SELECT ref FROM retention_claims WHERE user_id=? AND kind=?').all(uid, kind).map(r => r.ref));
}

/* ---------- 留存道具（补签卡等） ---------- */
function itemQty(uid, item) {
  const r = db.prepare('SELECT qty FROM retention_items WHERE user_id=? AND item=?').get(uid, item);
  return r ? r.qty : 0;
}
function addItem(uid, item, delta) {
  db.prepare(`INSERT INTO retention_items (user_id, item, qty) VALUES (?,?,?)
    ON CONFLICT(user_id, item) DO UPDATE SET qty=MAX(0, qty+excluded.qty)`).run(uid, item, delta);
  return itemQty(uid, item);
}

module.exports = {
  dateStr, todayStr, dayStartMs, addDays, weekKey, weekStartDay,
  enabled, coinDailyCap, expDailyCap,
  track, backfillFromLoginLogs,
  checkinDates, streakOf,
  levelNeed, levelOf, expOf, grantExp,
  claimReward, hasClaimed, claimedRefs,
  itemQty, addItem,
};
