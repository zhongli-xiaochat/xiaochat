/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 信誉分（初始 500）+ 贷款规则（老大定版）：
// 默认额度无上限（v1.18.9，哨兵 -1；后台可改回有限）；邀请码/按人设定仍可单独限额（-1=无上限）；
// 利息（2026-12-05 降息）：30%/分钟单利，按原始本金计、不足 1 分钟按实际秒数折算（后台可改全局，也可按人改）；SVIP 9 折=27%/分钟；期限默认 10 天（后台可改/按人改）；
// 逾期：扣信誉分 + 冻结账户（管理员或还清后可解冻）
const db = require('../db');
const { parseBigIntValue, clampSafeNumber } = require('./bigint1295'); /* fix1299 大额还款 */

function setting(key, def) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
  const n = r ? Number(r.value) : NaN;
  return Number.isFinite(n) ? n : def;
}
const loanDefaultLimit = () => setting('loan_default_limit_cents', -1);        // -1 = 无上限（v1.18.9 默认）
const loanCodeLimit = () => setting('loan_code_limit_cents', 10000000);       // ¥100,000
const loanDefaultRateBp = () => Math.max(0, setting('loan_rate_bp', 5)); // v1.23.40 站长自定义日利率万分比无上限（5=0.05%/天），想改多少改多少
const loanDefaultTermDays = () => setting('loan_term_days', 10);
try{db.exec("ALTER TABLE loans ADD COLUMN rate_mode TEXT DEFAULT 'day'");}catch{}
try{db.exec('ALTER TABLE users ADD COLUMN loan_rate_bp_minute REAL');}catch{}
const loanRateMode=()=>{try{const r=db.prepare("SELECT value FROM site_settings WHERE key='loan_rate_mode'").get();return r&&r.value==='minute'?'minute':'day';}catch{return 'day';}}; /* v1.23.41 按分钟/按天计息切换 */
const loanMinuteRateBp=()=>Math.max(0,setting('loan_rate_bp_minute',0)); /* 每分钟利率万分比无上限 */              // 10 天

/* fix1298 贷款风控4字段真接线(此前只存JSON无人读):enabled/overdue_fee_rate/auto_approve_credit_score/max_overdue_days */
let _riskCache = null, _riskAt = 0;
function loanRiskSettings() {
  if (_riskCache && Date.now() - _riskAt < 500) return _riskCache;
  let s = {};
  try { const r = db.prepare("SELECT value FROM site_settings WHERE key='ops4_loan_risk_settings'").get(); s = JSON.parse((r && r.value) || '{}') || {}; } catch {}
  const fee = Number(s.overdue_fee_rate) || 0;
  _riskCache = { enabled: s.enabled == null ? true : !!s.enabled,
    overdue_fee_rate: fee > 100 ? 0 : Math.max(0, fee),
    auto_approve_credit_score: Math.max(0, Math.floor(Number(s.auto_approve_credit_score) || 0)),
    max_overdue_days: Math.max(0, Math.floor(Number(s.max_overdue_days) || 0)) };
  _riskAt = Date.now();
  return _riskCache;
}
function scoreOf(uid) {
  const u = db.prepare('SELECT credit_score FROM users WHERE id=?').get(uid);
  const s = u ? Number(u.credit_score) : NaN;
  // (v1.16.0·①) 存量脏值（NULL/NaN/负数/超 850）读时归一，永不把 NaN 传给额度/冻结判定
  return Number.isFinite(s) ? Math.max(0, Math.floor(s)) : 500; /* 5.0.169 信誉分无上限不封顶850 */
}
function changeScore(uid, delta, reason) {
  // (v1.16.0·①) delta 必须有限整数并钳制：旧版 NaN/Infinity 会把信誉分写成 NaN/NULL，
  // 之后 <400/<350 判定全为 false，等于信誉冻结被绕过。非法 delta 直接无操作返回现分。
  const d = require('./validate').strictInt(delta);
  if (d === null || d === 0) return scoreOf(uid);
  const step = d; /* 无上限 */
  const next = require('./validate').withTxn(db, () => {
    // 原子钳制更新（不读-改-写），改分与事件落库同一事务，防半截状态
    db.prepare('UPDATE users SET credit_score=MAX(0, COALESCE(credit_score,500)+?) WHERE id=?').run(step, uid);
    db.prepare('INSERT INTO credit_events(user_id, delta, reason, created_at) VALUES (?,?,?,?)')
      .run(uid, step, require('./validate').cleanText(reason, 120), Date.now());
    return scoreOf(uid);
  });
  syncCreditBlocks(uid);
  return next;
}
// 额度优先级：管理员按人设定 > 邀请码解锁额度 > 全站默认（默认无上限）；信誉分 <400 归零（风控保留）
// 任一层 -1 = 无限制（哨兵值）：creditLimitCents 内部折算为极大值，展示层用 limitInfo 区分
const UNLIMITED_LIMIT = Number.MAX_SAFE_INTEGER;
const clampLoanLimit = v => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(1000000000000, Math.floor(n))) : 0; };
function creditLimitCents(uid) {
  const u = db.prepare('SELECT loan_limit_cents, loan_code_limit_cents FROM users WHERE id=?').get(uid);
  if (!u) return 0;
  if (scoreOf(uid) < 400) return 0;
  if (u.loan_limit_cents != null) return u.loan_limit_cents === -1 ? UNLIMITED_LIMIT : clampLoanLimit(u.loan_limit_cents);
  if (u.loan_code_limit_cents != null) return u.loan_code_limit_cents === -1 ? UNLIMITED_LIMIT : clampLoanLimit(u.loan_code_limit_cents);
  const def = loanDefaultLimit();
  return def === -1 ? UNLIMITED_LIMIT : clampLoanLimit(def);
}
// 额度明细（给贷款页展示）：limit_cents 为 null 且 unlimited=true 表示不封顶；source: admin/code/default
function limitInfo(uid) {
  const u = db.prepare('SELECT loan_limit_cents, loan_code_limit_cents FROM users WHERE id=?').get(uid);
  if (!u) return { limit_cents: 0, unlimited: false, source: 'default' };
  if (scoreOf(uid) < 400) return { limit_cents: 0, unlimited: false, source: 'default' };
  if (u.loan_limit_cents != null) return u.loan_limit_cents === -1
    ? { limit_cents: null, unlimited: true, source: 'admin' }
    : { limit_cents: clampLoanLimit(u.loan_limit_cents), unlimited: false, source: 'admin' };
  if (u.loan_code_limit_cents != null) return u.loan_code_limit_cents === -1
    ? { limit_cents: null, unlimited: true, source: 'code' }
    : { limit_cents: clampLoanLimit(u.loan_code_limit_cents), unlimited: false, source: 'code' };
  const def = loanDefaultLimit();
  return def === -1
    ? { limit_cents: null, unlimited: true, source: 'default' }
    : { limit_cents: clampLoanLimit(def), unlimited: false, source: 'default' };
}
function rateBpOf(uid) {
  const u = db.prepare('SELECT loan_rate_bp FROM users WHERE id=?').get(uid);
  let bp = u && u.loan_rate_bp != null ? Number(u.loan_rate_bp) : loanDefaultRateBp();
  if (!Number.isFinite(bp)) bp = loanDefaultRateBp();
  try { if (require('./vip').vipLevel(uid) >= 2 && !(u && u.loan_rate_bp != null)) bp = Math.floor(bp * 0.9); } catch {}
  return Math.max(0, Math.round(bp * 100) / 100); // v1.23.40 日利率无上限，支持小数 bp（后台按 % 直填换算）
}
function minuteRateBpOf(uid){try{const u=db.prepare('SELECT loan_rate_bp_minute FROM users WHERE id=?').get(uid);if(u&&u.loan_rate_bp_minute!=null)return Math.max(0,Number(u.loan_rate_bp_minute)||0);}catch{}return loanMinuteRateBp();}
function termDaysOf(uid) {
  const u = db.prepare('SELECT loan_term_days FROM users WHERE id=?').get(uid);
  const d = u && u.loan_term_days != null ? Number(u.loan_term_days) : loanDefaultTermDays();
  return Number.isFinite(d) ? Math.max(1, Math.min(3650, Math.floor(d))) : 10;
}
function usedCentsBig(uid) {
  const rows = db.prepare("SELECT *, CAST(principal_cents AS TEXT) principal_cents_text, CAST(repaid_cents AS TEXT) repaid_cents_text FROM loans WHERE user_id=? AND status IN ('active','overdue')").all(uid);
  return rows.reduce((a, l) => a + owedBigInt(l), 0n);
}
function usedCents(uid) { return clampSafeNumber(usedCentsBig(uid)); }
// 利息（2026-12-05 降息版）：单利按分钟计——利息 = 本金 × 每分钟利率 × 借款分钟数；
// rate_bp 为每分钟利率（万分比，3000 = 30%/分钟，借款时快照在本笔上；存量单已由下方迁移统一刷新为新利率）；
// 分钟数按实际秒数折算（不足 1 分钟按比例），单利不滚利、不封顶；服务端以 borrowed_at 时间戳权威计算
function interestCents(loan, at) {
  /* v1.23.59 存量字段归一：空值/文本/未来时间/超大利率都不能让利息变 NaN/Infinity 拖出 500 */
  const t = Number.isFinite(Number(at)) && at ? Number(at) : Date.now();
  const borrowed = Number(loan && loan.borrowed_at);
  const principal = Math.max(0, Number(loan && loan.principal_cents) || 0);
  const mode = (loan && loan.rate_mode) || 'day';
  const span = Number.isFinite(borrowed) && borrowed > 0 ? Math.max(0, t - borrowed) : 0;
  const days = span / (mode === 'minute' ? 60000 : 86400000);
  const rb = loan && loan.rate_bp == null ? 5 : Number(loan && loan.rate_bp);
  let v = Math.floor(principal * (Number.isFinite(rb) ? Math.max(0, rb) : 5) / 10000 * days);
  /* fix1298 逾期罚息:到期后按后台%/天对本金加罚(0=不罚) */
  try { const fee = loanRiskSettings().overdue_fee_rate; const due = Number(loan && loan.due_at);
    if (fee > 0 && Number.isFinite(due) && due > 0 && t > due && loan.status !== 'repaid' && loan.status !== 'pending')
      v += Math.floor(principal * fee / 100 * ((t - due) / 86400000)); } catch {}
  return Number.isFinite(v) ? Math.min(v, Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
}
function owedCents(loan, at) {
  const principal = Math.max(0, Number(loan && loan.principal_cents) || 0);
  const repaid = Math.max(0, Number(loan && loan.repaid_cents) || 0);
  const v = principal + interestCents(loan, at) - repaid;
  return Number.isFinite(v) ? Math.max(0, Math.min(v, Number.MAX_SAFE_INTEGER)) : Number.MAX_SAFE_INTEGER;
}
/* fix1299 大额 BigInt 应还/利息：本金/已还优先读 CAST AS TEXT 字段
   (principal_cents_text/repaid_cents_text)，存量 REAL 科学计数法经
   parseBigIntValue 截断不抛错；利率(可小数 bp)按十进制有理数精确折算，
   全程 BigInt 地板除，突破 1e15 分与 Number 安全整数。 */
function decimalRational(v, dflt) {
  let t = String(v == null ? '' : v).trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) t = String(dflt);
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(t);
  if (!m) return { num: BigInt(dflt), den: 1n };
  let digits = ((m[2] || '') + (m[3] || '')).replace(/^0+(?=\d)/, '') || '0';
  let exp = (m[4] ? parseInt(m[4], 10) : 0) - (m[3] ? m[3].length : 0);
  if (!Number.isFinite(exp)) return { num: BigInt(dflt), den: 1n };
  exp = Math.max(-30, Math.min(30, exp)); /* 利率量级钳制，防异常配置撑爆 */
  let num = BigInt(digits), den = 1n;
  if (exp >= 0) num *= 10n ** BigInt(exp); else den = 10n ** BigInt(-exp);
  if (m[1] === '-') num = -num;
  return { num, den };
}
const principalBigInt = loan => { const v = parseBigIntValue(loan && (loan.principal_cents_text != null ? loan.principal_cents_text : loan.principal_cents)); return v > 0n ? v : 0n; };
const repaidBigInt = loan => { const v = parseBigIntValue(loan && (loan.repaid_cents_text != null ? loan.repaid_cents_text : loan.repaid_cents)); return v > 0n ? v : 0n; };
function interestBigInt(loan, at) {
  const t = Number.isFinite(Number(at)) && at ? Number(at) : Date.now();
  const borrowed = Number(loan && loan.borrowed_at);
  const principal = principalBigInt(loan);
  const mode = (loan && loan.rate_mode) || 'day';
  const span = Number.isFinite(borrowed) && borrowed > 0 ? Math.max(0, Math.floor(t - borrowed)) : 0;
  const rb = decimalRational(loan && loan.rate_bp == null ? 5 : loan.rate_bp, 5);
  let v = 0n;
  if (rb.num > 0n && principal > 0n && span > 0)
    v = principal * rb.num * BigInt(span) / (rb.den * 10000n * BigInt(mode === 'minute' ? 60000 : 86400000));
  try { const fee = loanRiskSettings().overdue_fee_rate; const due = Number(loan && loan.due_at);
    if (fee > 0 && Number.isFinite(due) && due > 0 && t > due && loan.status !== 'repaid' && loan.status !== 'pending') {
      const fr = decimalRational(fee, 0);
      if (fr.num > 0n) v += principal * fr.num * BigInt(Math.floor(t - due)) / (fr.den * 100n * 86400000n);
    } } catch {}
  return v;
}
function owedBigInt(loan, at) {
  const v = principalBigInt(loan) + interestBigInt(loan, at) - repaidBigInt(loan);
  return v > 0n ? v : 0n;
}
/* 带精确文本列的贷款行（大额路径统一从这里读，禁止 SELECT * 后 Number 运算） */
const LOAN_COLS_BIG = "*, CAST(principal_cents AS TEXT) principal_cents_text, CAST(repaid_cents AS TEXT) repaid_cents_text";
function loanRowBig(id, uid) {
  return uid == null
    ? db.prepare('SELECT ' + LOAN_COLS_BIG + ' FROM loans WHERE id=?').get(id)
    : db.prepare('SELECT ' + LOAN_COLS_BIG + ' FROM loans WHERE id=? AND user_id=?').get(id, uid);
}
/* v1.23.59 报价表自愈：建表/补列失败不再被吞成还款 500，每次报价/还款前确保结构完整 */
function ensureQuoteTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS loan_repay_quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, loan_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    owed_cents INTEGER NOT NULL, expires_at INTEGER NOT NULL, used INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`);
  const cols = db.prepare('PRAGMA table_info(loan_repay_quotes)').all().map(c => c.name);
  for (const [col, def] of [['used','INTEGER DEFAULT 0'],['expires_at','INTEGER NOT NULL DEFAULT 0'],['owed_cents','INTEGER NOT NULL DEFAULT 0'],['created_at','INTEGER NOT NULL DEFAULT 0']]) {
    if (!cols.includes(col)) db.exec('ALTER TABLE loan_repay_quotes ADD COLUMN ' + col + ' ' + def);
  }
}
/* 僵尸单自愈（2026-12-05 round15）：累计已还 ≥ 本金+当前利息（owedCents<=0）却仍 active/overdue 的单子
   必须立即结清。漏网根因：旧版结清判定只在「单笔还款 ≥ 瞬时应还」时触发，靠多次部分还款累计还满、
   或存量单 repaid_cents 已覆盖总额的，永远不会有人再点一次全额还款来触发判定，状态就卡在还款中、
   利息显示继续按 active 口径滚动（loanOut 对非 repaid 单实时计息）。这里做兜底结算：
   启动迁移 + 每次读贷款列表/逾期扫描前都跑一遍，幂等。 */
function settleCoveredLoans(uid) {
  const sql = uid
    ? "SELECT *, CAST(principal_cents AS TEXT) principal_cents_text, CAST(repaid_cents AS TEXT) repaid_cents_text FROM loans WHERE status IN ('active','overdue') AND user_id=?"
    : "SELECT *, CAST(principal_cents AS TEXT) principal_cents_text, CAST(repaid_cents AS TEXT) repaid_cents_text FROM loans WHERE status IN ('active','overdue')";
  const rows = uid ? db.prepare(sql).all(uid) : db.prepare(sql).all();
  let settled = 0;
  rows.forEach(l => {
    if (owedBigInt(l) <= 0n) {
      db.prepare("UPDATE loans SET status='repaid' WHERE id=?").run(l.id);
      settled++;
      try { maybeUnfreeze(l.user_id); } catch {}
    }
  });
  return settled;
}
// 信誉冻结线：<400 禁贷款；<350 钱包支出冻结（debit 层）；<300 自动禁用发动态/建群
function syncCreditBlocks(uid) {
  const score = scoreOf(uid);
  const should = score < 300 ? ['moments', 'create_group'] : [];
  const marked = db.prepare('SELECT feature FROM credit_block_marks WHERE user_id=?').all(uid).map(r => r.feature);
  should.forEach(f => {
    if (!marked.includes(f)) {
      db.prepare('INSERT OR IGNORE INTO user_blocks(user_id, feature, created_at) VALUES (?,?,?)').run(uid, f, Date.now());
      db.prepare('INSERT OR IGNORE INTO credit_block_marks(user_id, feature) VALUES (?,?)').run(uid, f);
    }
  });
  marked.forEach(f => {
    if (!should.includes(f)) {
      db.prepare('DELETE FROM user_blocks WHERE user_id=? AND feature=?').run(uid, f);
      db.prepare('DELETE FROM credit_block_marks WHERE user_id=? AND feature=?').run(uid, f);
    }
  });
}
// 逾期扫描：到期未还清 → overdue + 冻结账户；首次 -50 分，之后每天 -5
function scanOverdue() {
  settleCoveredLoans(); // 先自愈僵尸单：已还满的绝不能被误扫成逾期
  const now = Date.now();
  const rows = db.prepare("SELECT *, CAST(principal_cents AS TEXT) principal_cents_text, CAST(repaid_cents AS TEXT) repaid_cents_text FROM loans WHERE status='active' AND due_at<?").all(now)
    .filter(l => owedBigInt(l, now) > 0n);
  rows.forEach(l => {
    /* (J) 站长豁免贷款冻结（逾期照常记账扣分口径不变，只是不冻账户、不扣信誉分） */
    if (require('./risk').isOwnerUser(l.user_id)) {
      db.prepare("UPDATE loans SET status='overdue', overdue_days=1 WHERE id=?").run(l.id);
      db.prepare('UPDATE users SET loan_frozen=0 WHERE id=?').run(l.user_id);
      return;
    }
    db.prepare("UPDATE loans SET status='overdue', overdue_days=1 WHERE id=?").run(l.id);
    /* fix1298 逾期超天数自动冻结:max_overdue_days=0立即冻(原口径),>0宽限到期再冻 */
    const grace = loanRiskSettings().max_overdue_days;
    if (!(grace > 0)) db.prepare('UPDATE users SET loan_frozen=1 WHERE id=?').run(l.user_id);
    changeScore(l.user_id, -50, '贷款逾期（#' + l.id + '）');
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(l.user_id, '⛔ 你的贷款 #' + l.id + ' 已逾期，账户已被冻结，信誉分 -50。请尽快还清欠款自动解冻，或联系管理员', now);
  });
  const od = db.prepare("SELECT * FROM loans WHERE status='overdue'").all();
  od.forEach(l => {
    const days = Math.floor((now - l.due_at) / 86400000);
    if (days > (l.overdue_days || 0)) {
      const extra = days - (l.overdue_days || 0);
      db.prepare('UPDATE loans SET overdue_days=? WHERE id=?').run(days, l.id);
      changeScore(l.user_id, -5 * extra, '贷款持续逾期（#' + l.id + '）');
      const grace2 = loanRiskSettings().max_overdue_days; /* fix1298 宽限期满自动冻结 */
      if (grace2 > 0 && days > grace2 && !require('./risk').isOwnerUser(l.user_id))
        db.prepare('UPDATE users SET loan_frozen=1 WHERE id=?').run(l.user_id);
    }
  });
}
// 还清全部逾期贷款后自动解冻
function maybeUnfreeze(uid) {
  const left = db.prepare("SELECT COUNT(*) c FROM loans WHERE user_id=? AND status='overdue'").get(uid).c;
  if (!left) db.prepare('UPDATE users SET loan_frozen=0 WHERE id=?').run(uid);
}
/* ---------- 2026-12-05 降息迁移 + 还款冻结报价表（一次性，模块加载时执行） ----------
   口径（报告写明）：利率切换后，存量在贷单按新利率计息——
   ① site_settings 中若存有旧默认 8000 且未被站长手改过其它值（判据：恰为 8000），改存 3000；
   ② 所有 active/overdue 在贷单的 rate_bp 快照统一刷新为该用户当前生效利率 rateBpOf（个人覆盖优先、无覆盖时全局 30%，SVIP 再 9 折），
      即存量单自借款时起按新利率重新计息（利息按新率全程重算，不做分段计息）。 */
try {
  db.exec(`CREATE TABLE IF NOT EXISTS loan_repay_quotes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, loan_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    owed_cents INTEGER NOT NULL, expires_at INTEGER NOT NULL, used INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`);
  const mig = db.prepare("SELECT value FROM site_settings WHERE key='loan_rate_3000_v1'").get();
  if (!mig) {
    const cur = db.prepare("SELECT value FROM site_settings WHERE key='loan_rate_bp'").get();
    if (cur && Number(cur.value) === 8000) {
      db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_bp','3000') ON CONFLICT(key) DO UPDATE SET value='3000'").run();
    }
    const upd = db.prepare('UPDATE loans SET rate_bp=? WHERE id=?');
    db.prepare("SELECT id, user_id FROM loans WHERE status IN ('active','overdue')").all()
      .forEach(l => { try { upd.run(rateBpOf(l.user_id), l.id); } catch {} });
    db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_3000_v1','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
} catch {}

/* v1.18.9 贷款无上限迁移（一次性）：全站默认额度改 -1 无上限，存量用户按人/邀请码有限覆盖
   一并清除回默认无上限（否则老用户仍被旧有限额度卡住）；之后站长在后台改回有限
   （全局默认填正数、或按人填正数/0）即重新限额，本迁移不再重跑。信誉分<400 禁借、
   逾期冻结、支付密码、审计等风控不变。 */
try {
  const migU = db.prepare("SELECT value FROM site_settings WHERE key='loan_unlimited_v1189'").get();
  if (!migU) {
    db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_default_limit_cents','-1') ON CONFLICT(key) DO UPDATE SET value='-1'").run();
    db.prepare('UPDATE users SET loan_limit_cents=NULL, loan_code_limit_cents=NULL WHERE loan_limit_cents IS NOT NULL OR loan_code_limit_cents IS NOT NULL').run();
    db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_unlimited_v1189','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  }
} catch {}

/* v1.23.16 贷款日利率迁移：旧每分钟利率(>=100bp)纠正为日利率5bp，存量在贷单快照刷新 */
try { const m=db.prepare("SELECT value FROM site_settings WHERE key='loan_daily_rate_v1246'").get();
 if(!m){ db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_bp','5') ON CONFLICT(key) DO UPDATE SET value='5'").run();
  db.prepare('UPDATE users SET loan_rate_bp=NULL WHERE loan_rate_bp>50').run();
  const upd=db.prepare('UPDATE loans SET rate_bp=? WHERE id=?');
  db.prepare("SELECT id,user_id FROM loans WHERE status IN ('active','overdue')").all().forEach(l=>{try{upd.run(rateBpOf(l.user_id),l.id)}catch{}});
  db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_daily_rate_v1246','1') ON CONFLICT(key) DO UPDATE SET value='1'").run(); } } catch {}
/* v1.23.62 利率单位纠错（一次性）：旧后台把万分比当百分比保存时会出现 500%/天、50%/分钟这类
   明显单位错误。只纠正极端存量值到默认 0.05%/天、每分钟 0；迁移后站长仍可在后台直填任意利率，
   保存时前端会显示年化/示例并二次确认，不再静默改站长新设置。 */
try { const m=db.prepare("SELECT value FROM site_settings WHERE key='loan_rate_unit_fix1295'").get();
 if(!m){
  const day=setting('loan_rate_bp',5), minute=setting('loan_rate_bp_minute',0);
  if(day>10000) db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_bp','5') ON CONFLICT(key) DO UPDATE SET value='5'").run();
  if(minute>1000) db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_bp_minute','0') ON CONFLICT(key) DO UPDATE SET value='0'").run();
  db.prepare('UPDATE users SET loan_rate_bp=NULL WHERE loan_rate_bp>10000').run();
  const upd=db.prepare('UPDATE loans SET rate_bp=? WHERE id=? AND rate_bp>10000');
  db.prepare("SELECT id,user_id FROM loans WHERE status IN ('active','overdue') AND rate_bp>10000").all().forEach(l=>{try{upd.run(rateBpOf(l.user_id),l.id)}catch{}});
  db.prepare("INSERT INTO site_settings(key,value) VALUES('loan_rate_unit_fix1295','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
 } } catch {}
/* 启动迁移（模块加载即跑，幂等）：存量僵尸单一次性结清——用户线上那单靠这个自愈 */
try { settleCoveredLoans(); } catch {}

module.exports = { loanRiskSettings, loanRateMode, loanMinuteRateBp, scoreOf, changeScore, creditLimitCents, limitInfo, usedCents, usedCentsBig, syncCreditBlocks, scanOverdue, settleCoveredLoans, interestBigInt, owedBigInt, principalBigInt, repaidBigInt, loanRowBig, LOAN_COLS_BIG,
  loanDefaultLimit, loanCodeLimit, loanDefaultRateBp, loanDefaultTermDays, rateBpOf, minuteRateBpOf, termDaysOf, interestCents, owedCents, maybeUnfreeze, ensureQuoteTable };
