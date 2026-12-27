/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 智能风控引擎：行为事件 → 风险分（带衰减）→ 分级自动处置
// (v1.11 子任务J 钱包误冻结修复) 旧口径三大误伤/秒冻根因，一并收口到本文件（冻结单一事实源）：
//  ① 大额转账(≥¥1000)每次 +8：正常转账 10 笔即冻钱包——已验支付密码的正常消费/红包/入金一律不计分；
//  ② 登录失败/支付密码错/蜜罐/诈骗举报无上限无去重：他人可拿账号名反复输错密码把受害者冻掉，
//     一条消息命中多个蜜罐词瞬间 +100——现按类设每日计分上限 + 蜜罐 60 秒去重；
//  ③ 后台「解冻钱包」只清 wallet_frozen 不清风险分：分仍 ≥80，下一次任意计分事件立刻再冻（秒冻），
//     用户感知为「解封不生效」——现所有解封路径统一走 unfreezeWallet（清标记+清分+清支付锁+审计）。
// 另：衰减旧实现靠 server 启动后 24h 定时器，频繁重启永远不衰减——改惰性按天结算（applyDecay）。
// 自动冻结门槛：风险分 ≥80 且近 7 天至少 2 类不同计分事件（单一向量有各自的锁定机制，
// 如登录锁/支付密码锁，不再单独冻钱包，防单点误伤与恶意刷分冻结他人）。
// 站长（owner/super_admin/is_owner）全程豁免：不计分、不自动冻、存量误冻自愈清除。
const db = require('../db');

/* 冻结原因/时间/来源落 users 列（幂等补列，与各模块 ALTER 惯例一致），供用户横幅与后台明示 */
for (const [col, def] of [['wallet_frozen_reason', "TEXT DEFAULT ''"], ['wallet_frozen_at', 'INTEGER DEFAULT 0'],
  ['wallet_frozen_by', "TEXT DEFAULT ''"]]) {
  try { db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`); } catch {}
}
let _hasIsOwner = null;
function userRow(uid) {
  if (_hasIsOwner === null) {
    try { _hasIsOwner = db.prepare('PRAGMA table_info(users)').all().some(r => r.name === 'is_owner'); }
    catch { _hasIsOwner = false; }
  }
  return db.prepare(`SELECT id, role, risk_score, wallet_frozen, loan_frozen, credit_score,
    wallet_frozen_reason, wallet_frozen_at, wallet_frozen_by${_hasIsOwner ? ', is_owner' : ''}
    FROM users WHERE id=?`).get(uid);
}
const OWNER_ROLES = new Set(['owner', 'super_admin', 'superadmin']);
function isOwnerRow(u) {
  if (!u) return false;
  if (OWNER_ROLES.has(String(u.role || '').trim().toLowerCase())) return true;
  const f = u.is_owner;
  return f === true || f === 1 || f === '1' || f === 'true';
}
function isOwnerUser(uid) { try { return isOwnerRow(userRow(uid)); } catch { return false; } }

const POINTS = { login_fail: 6, paypw_fail: 10, honeypot: 25, large_transfer: 0, rapid_msgs: 12, report_confirmed: 20, loan_overdue: 15, multi_account_ip: 10, scam_warn: 3 };
/* 每类每日计分上限（分）：单类刷满也到不了 80，且配合衰减不会靠单类累积冻结 */
const DAILY_CAP = { login_fail: 30, paypw_fail: 50, honeypot: 50, scam_warn: 6, rapid_msgs: 24, report_confirmed: 40, loan_overdue: 15, multi_account_ip: 20 };
const KIND_CN = { login_fail: '登录密码输错', paypw_fail: '支付密码输错', honeypot: '触发蜜罐词', scam_warn: '疑似诈骗消息被举报', rapid_msgs: '消息发送过频', report_confirmed: '举报核实成立', loan_overdue: '贷款逾期', multi_account_ip: '同 IP 多账号' };
const FREEZE_SCORE = 80;

/* 惰性衰减：按距上次结算的天数扣分（10/天），重启不影响；首次只记账不扣（不追溯） */
function applyDecay() {
  try {
    const row = db.prepare("SELECT value FROM site_settings WHERE key='risk_decay_at'").get();
    const now = Date.now();
    if (!row) {
      db.prepare("INSERT OR IGNORE INTO site_settings(key,value) VALUES('risk_decay_at',?)").run(String(now));
      return;
    }
    const days = Math.floor((now - Number(row.value || now)) / 86400000);
    if (days <= 0) return;
    db.prepare('UPDATE users SET risk_score = MAX(0, COALESCE(risk_score,0) - ?) WHERE risk_score > 0').run(10 * days);
    db.prepare("UPDATE site_settings SET value=? WHERE key='risk_decay_at'").run(String(Number(row.value) + days * 86400000));
  } catch {}
}
function decayDaily() { applyDecay(); }

function freezeReasonText(uid, score) {
  try {
    const rows = db.prepare(`SELECT kind, COUNT(*) c FROM risk_events
      WHERE user_id=? AND points>0 AND created_at>=? GROUP BY kind ORDER BY SUM(points) DESC`)
      .all(uid, Date.now() - 7 * 86400000);
    const parts = rows.map(r => `${KIND_CN[r.kind] || r.kind}×${r.c}`);
    return `风控自动冻结：风险分 ${score}（${parts.join('、') || '异常行为累积'}）`;
  } catch { return `风控自动冻结：风险分 ${score}`; }
}

/* 统一冻结入口（自动/手动都走这里）：写标记+原因+审计事件+用户提醒。站长拒绝冻结。 */
function freezeWallet(uid, opts = {}) {
  const u = userRow(uid);
  if (!u) return { ok: false, msg: '用户不存在' };
  if (isOwnerRow(u)) return { ok: false, owner: true, msg: '站长账号豁免冻结，不能冻结站长钱包' };
  const by = opts.by || 'auto';
  const reason = String(opts.reason || (by === 'auto' ? freezeReasonText(uid, u.risk_score || 0) : '管理员手动冻结')).slice(0, 200);
  db.prepare('UPDATE users SET wallet_frozen=1, wallet_frozen_reason=?, wallet_frozen_at=?, wallet_frozen_by=? WHERE id=?')
    .run(reason, Date.now(), by, uid);
  try {
    db.prepare('INSERT INTO risk_events(user_id, kind, points, detail, created_at) VALUES (?,?,?,?,?)')
      .run(uid, by === 'auto' ? 'auto_freeze' : 'admin_freeze', 0, reason, Date.now());
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)')
      .run(uid, `🛡 你的钱包已被冻结：${reason}。暂时只能查看余额与账单，如有疑问请联系站长申诉解封。`, Date.now());
  } catch {}
  return { ok: true, reason };
}

/* 统一解封入口：清全部钱包冻结标记 + 风险分归零（防秒冻）+ 解支付密码锁 + 审计 + 通知用户。
   opts.all=true 时连带清贷款冻结，并把信誉分抬回支出冻结线 350（管理员显式「全部解封」才动这两项，
   默认解封不动贷款/信誉，但返回值会明示仍存在的限制，杜绝「解了还显示冻结」无下文）。 */
function unfreezeWallet(uid, opts = {}) {
  const u = userRow(uid);
  if (!u) return { ok: false, msg: '用户不存在' };
  db.prepare("UPDATE users SET wallet_frozen=0, wallet_frozen_reason='', wallet_frozen_at=0, wallet_frozen_by='', risk_score=0 WHERE id=?").run(uid);
  try { db.prepare('UPDATE wallets SET pay_fails=0, pay_locked_until=0 WHERE user_id=?').run(uid); } catch {}
  let loanCleared = false, creditRestored = false;
  if (opts.all) {
    if (u.loan_frozen) { db.prepare('UPDATE users SET loan_frozen=0 WHERE id=?').run(uid); loanCleared = true; }
    if (u.credit_score != null && u.credit_score < 350) {
      db.prepare('UPDATE users SET credit_score=350 WHERE id=?').run(uid);
      try { db.prepare('INSERT INTO credit_events(user_id, delta, reason, created_at) VALUES (?,?,?,?)').run(uid, 350 - u.credit_score, '管理员全部解封恢复信誉分至 350', Date.now()); } catch {}
      creditRestored = true;
    }
  }
  try {
    db.prepare('INSERT INTO risk_events(user_id, kind, points, detail, created_at) VALUES (?,?,?,?,?)')
      .run(uid, 'admin_unfreeze', 0, (opts.all ? '管理员全部解封（钱包+风险分+支付锁' + (loanCleared ? '+贷款冻结' : '') + (creditRestored ? '+信誉分' : '') + '）' : '管理员解封钱包并清除风险分'), Date.now());
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)')
      .run(uid, '✅ 你的钱包已解封，风险分已清除，可正常转账/消费。', Date.now());
  } catch {}
  const after = userRow(uid);
  return { ok: true, all: !!opts.all, loan_cleared: loanCleared, credit_restored: creditRestored,
    remaining: {
      loan_frozen: !!(after && after.loan_frozen),
      credit_score: after ? after.credit_score : null,
      credit_frozen: !!(after && after.credit_score != null && after.credit_score < 350),
    } };
}

/* 冻结状态单一事实源（钱包页横幅/后台列表/拦截文案共用）：站长存量误冻在此自愈。 */
function walletFreezeInfo(uid) {
  const u = userRow(uid);
  if (!u) return { frozen: false, risk_score: 0 };
  if (isOwnerRow(u)) {
    if (u.wallet_frozen || (u.risk_score || 0) > 0) {
      try { db.prepare("UPDATE users SET wallet_frozen=0, wallet_frozen_reason='', wallet_frozen_at=0, wallet_frozen_by='', risk_score=0 WHERE id=?").run(uid); } catch {}
    }
    return { frozen: false, owner_exempt: true, risk_score: 0, loan_frozen: false, credit_score: u.credit_score, credit_frozen: false };
  }
  return {
    frozen: !!u.wallet_frozen,
    reason: u.wallet_frozen ? (u.wallet_frozen_reason || '管理员冻结（旧数据无原因记录）') : '',
    frozen_at: u.wallet_frozen_at || 0,
    frozen_by: u.wallet_frozen_by || '',
    risk_score: u.risk_score || 0,
    loan_frozen: !!u.loan_frozen,
    credit_score: u.credit_score,
    credit_frozen: u.credit_score != null && u.credit_score < 350,
  };
}

function addRisk(uid, kind, detail) {
  if (!uid || !(kind in POINTS) || !POINTS[kind]) return; // large_transfer 等正常操作 0 分直接忽略
  try {
    applyDecay();
    const u0 = userRow(uid);
    if (!u0 || isOwnerRow(u0)) return; // 站长不计分
    const now = Date.now();
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    /* 蜜罐去重：一条消息命中多个蜜罐词只计一次（60 秒内同类不重复计分） */
    if (kind === 'honeypot') {
      const last = db.prepare("SELECT created_at FROM risk_events WHERE user_id=? AND kind='honeypot' AND points>0 ORDER BY id DESC LIMIT 1").get(uid);
      if (last && now - last.created_at < 60000) return;
    }
    const cap = DAILY_CAP[kind];
    let pts = POINTS[kind];
    if (cap != null) {
      const used = db.prepare('SELECT COALESCE(SUM(points),0) s FROM risk_events WHERE user_id=? AND kind=? AND created_at>=?')
        .get(uid, kind, dayStart.getTime()).s;
      if (used >= cap) return; // 今日该类已计满，不再累积（防刷分冻结他人）
      pts = Math.min(pts, cap - used);
    }
    db.prepare('INSERT INTO risk_events(user_id, kind, points, detail, created_at) VALUES (?,?,?,?,?)')
      .run(uid, kind, pts, String(detail || '').slice(0, 120), now);
    db.prepare('UPDATE users SET risk_score = MIN(100, COALESCE(risk_score,0) + ?) WHERE id=?').run(pts, uid);
    const u = userRow(uid);
    if (u && u.risk_score >= FREEZE_SCORE && !u.wallet_frozen) {
      const kinds = db.prepare(`SELECT COUNT(DISTINCT kind) c FROM risk_events
        WHERE user_id=? AND points>0 AND created_at>=?`).get(uid, now - 7 * 86400000).c;
      if (kinds >= 2) freezeWallet(uid, { by: 'auto' });
    }
  } catch {}
}

module.exports = { addRisk, decayDaily, applyDecay, POINTS, DAILY_CAP, FREEZE_SCORE, KIND_CN,
  isOwnerRow, isOwnerUser, freezeWallet, unfreezeWallet, walletFreezeInfo };
