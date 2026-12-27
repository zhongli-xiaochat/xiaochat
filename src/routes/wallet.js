/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 模拟钱包（演示币）：余额/充值/转账/红包/账单。无任何真实资金通道，金额仅为站内演示数字。
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { isUnlocked } = require('../utils/vip');
const router = express.Router();
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); // async 路由错误转全局处理
const V = require('../utils/validate'); // (v1.16.0·①)
const { parseBigIntValue, clampSafeNumber, bigIntText } = require('../utils/bigint1295');
router.use(auth);

const now = () => Date.now();
function walletOf(uid) {
  /* v1.23.59 F-01：余额超安全整数时 SELECT * 物化直接 RangeError 500。
     金额列 CAST AS TEXT 读取，balance_cents 给安全数、balance_cents_text 给精确字符串。 */
  const q = () => db.prepare(`SELECT user_id, CAST(balance_cents AS TEXT) balance_text,
    CAST(COALESCE(frozen_cents,0) AS TEXT) frozen_text,
    CAST(COALESCE(pending_cents,0) AS TEXT) pending_text, pay_password,
    COALESCE(pay_fails,0) pay_fails, COALESCE(pay_locked_until,0) pay_locked_until, updated_at
    FROM wallets WHERE user_id=?`).get(uid);
  let w = q();
  if (!w) {
    db.prepare('INSERT OR IGNORE INTO wallets(user_id, balance_cents, updated_at) VALUES (?,0,?)').run(uid, now());
    w = q();
  }
  /* 5.0.175 灰度读密文: 校验通过才用解密值, 不一致 wallet175 内部回退+审计 */
  try { const c = require('./wallet175').readCipher(uid);
    if (c) { w.balance_text = c.balance_text; w.frozen_text = c.frozen_text; w.pending_text = c.pending_text; w.enc_source = c.source; } } catch {}
  /* fix1295：存量 REAL 科学计数法余额（1.0e+30）BigInt 直转抛 Cannot convert，统一解析 */
  const balB = parseBigIntValue(w.balance_text);
  const froB = parseBigIntValue(w.frozen_text);
  const penB = parseBigIntValue(w.pending_text);
  w.balance_text = balB.toString(); w.balance_cents_text = w.balance_text;
  w.frozen_text = froB.toString(); w.pending_text = penB.toString();
  w.balance_cents = clampSafeNumber(balB);
  w.frozen_cents = clampSafeNumber(froB);
  w.pending_cents = clampSafeNumber(penB);
  w.pay_fails = Math.max(0, Math.min(1000000, Math.trunc(Number(w.pay_fails) || 0)));
  w.pay_locked_until = clampSafeNumber(w.pay_locked_until);
  w.updated_at = clampSafeNumber(w.updated_at);
  return w;
}
function requireWallet(req, res, next) {
  // 钱包已全员默认开通（2026-12-04 站长改定）；isUnlocked('wallet') 仅在被后台「功能禁用」时为 false
  if (!isUnlocked(req.userId, 'wallet')) {
    return res.status(403).json({ msg: '你的钱包功能已被管理员禁用', locked: 'wallet' });
  }
  /* (J) 冻结状态单一事实源 utils/risk.walletFreezeInfo：含原因明示 + 站长存量误冻自愈 */
  const fz = require('../utils/risk').walletFreezeInfo(req.userId);
  const freezeAllow1292 = /\/(set-pay-password|transfer\/\d+\/claim|redpacket\/\d+\/claim)/.test(req.path || ''); /* v1.23.60 实际路由带id，旧正则永不命中冻结领取 */
  if (fz.frozen && req.method !== 'GET' && !freezeAllow1292) { /* F-05 冻结可设PIN/领取入账，防还款死锁 */
    return res.status(403).json({ msg: '你的钱包已被冻结：' + fz.reason + '。暂时只能查看余额与账单，如有疑问请联系站长申诉解封', code: 'WALLET_FROZEN', frozen: fz });
  }
  // (R7) 青少年模式静默时段：所有钱包写操作（转账/红包/提现/充值等）统一后端拦截
  if (req.method !== 'GET' && require('../utils/teen').teenBlocked(req.userId)) {
    return res.status(403).json({ msg: '青少年模式：22:30–06:00 休息时间，钱包操作已暂停', code: 'TEEN_QUIET' });
  }
  next();
}
const crypto = require('crypto');
/* (R1) 事务助手：已在外层事务中时用 SAVEPOINT 嵌套，避免「transaction within transaction」；
   credit/debit 被转账/会员/商户等多处在 BEGIN 块内调用，必须可重入。 */
function withTxn(fn) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT xc_wallet_sp');
    try { const r = fn(); db.exec('RELEASE xc_wallet_sp'); return r; }
    catch (e) { try { db.exec('ROLLBACK TO xc_wallet_sp'); db.exec('RELEASE xc_wallet_sp'); } catch {} throw e; }
  }
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
function txnHash(prev, uid, type, amount, ts) {
  return crypto.createHash('sha256').update(String(process.env.JWT_SECRET || 'xc') + '|' + prev + '|' + uid + '|' + type + '|' + amount + '|' + ts).digest('hex');
}
function txn(uid, type, amount, peerId, ref, note) {
  const ts = now();
  // 账本哈希链：每一笔都锁住上一笔的指纹，任何人改一笔，后面全对不上（防篡改核心）
  const last = db.prepare('SELECT hash FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 1').get(uid);
  const prev = last ? last.hash : 'GENESIS';
  const hash = txnHash(prev, uid, type, amount, ts);
  // (v1.16.0·①) 账本字段有界：note/ref/type 超长或控制符不落库（祝福语/备注曾可塞满账本与推送文案）
  type = V.cleanText(type, 40) || 'txn'; ref = V.cleanText(ref, 64); note = V.cleanText(note, 120);
  peerId = V.validId(peerId);
  const info = db.prepare('INSERT INTO wallet_txns(user_id, type, amount_cents, peer_id, ref, note, created_at, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(uid, type, amount, peerId, ref, note, ts, prev, hash);
  // 平台分账镜像：涉及平台收付的流水同步记入 platform_ledger（只追加不可改），源头唯一、逐笔可对账
  try { require('../utils/platform').mirrorFromTxn({ id: Number(info.lastInsertRowid), user_id: uid, type, amount_cents: amount, peer_id: peerId || 0, ref: ref || '', note: note || '' }); } catch {}
  // 微信支付式实时提醒：余额变动立刻推送给本人
  try {
    const io = require('../utils/io').getIo();
    if (io) {
      const bal = db.prepare('SELECT CAST(balance_cents AS TEXT) b FROM wallets WHERE user_id=?').get(uid).b; const amtN = Number(amount), balN = Number(bal);
      io.to('room:user:' + uid).emit('wallet:notify', {
        amount_cents: String(amount), balance_cents: bal, note: note || type,
        text: amtN >= 0 ? `已到账 ¥${(amtN / 100).toLocaleString('zh-CN')}` : `已扣除 ¥${(-amtN / 100).toLocaleString('zh-CN')}`, /* 5.0.236 小灵动岛只显金额，不带余额/长备注 */
      });
    }
  } catch {}
}
/* 金额原语兜底（造币面收口）：金额必须是正整数分。
   - 0 = 合法无操作（优惠全额抵扣的免费单、手续费吃满的净额 0 等既有路径），不写账本直接成功；
   - 负数/浮点/NaN/非数字一律拒绝：debit 返回 false，credit 抛错（让外层事务回滚，
     绝不静默吞掉入账或把负数 credit 变成扣款、负数 debit 变成加钱）。 */
/* (v1.16.0·①) 单笔账本金额封顶 10^15 分（¥10 万亿）：再大已超出 JS 安全整数与
   SQLite int64 的可信运算范围，继续入账会让余额精度丢失/溢出报错。 */
const WALLET_AMOUNT_MAX = 1000000000000000;
function validWalletAmount(amount) { if (typeof amount==='bigint') return amount>0n && amount<=4000000000000000000n; return Number.isSafeInteger(amount) && amount > 0 && amount <= WALLET_AMOUNT_MAX; } /* v1.23.43 大额 BigInt：字符串传输落 int64，不经浮点 */
function credit(uid, amount, type, peerId, ref, note) {
  if (!V.validId(uid)) throw new Error('钱包入账用户不合法：' + uid);
  /* v1.23.60 入账前校验用户存在，防给已删/不存在用户建孤儿钱包（外层事务回滚） */
  if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid)) throw new Error('钱包入账用户不存在：' + uid);
  if (amount === 0 || amount === 0n) return true;
  if (!validWalletAmount(amount)) throw new Error('钱包入账金额不合法，请输入大于 0 的金额');
  // (R1) 改余额+写账本收进同一事务：中途崩溃不再出现余额变了账本没记（或反之）
  walletOf(uid);
  withTxn(() => {
    db.prepare('UPDATE wallets SET balance_cents = balance_cents + ?, updated_at=? WHERE user_id=?').run(amount, now(), uid);
    txn(uid, type, amount, peerId, ref, note);
    require('./wallet175').syncUser(uid); /* 5.0.175 密文影子同事务结算 */
  });
  return true;
}
/* 支出拦截原因（round15）：旧 debit 把「真余额不足 / 信誉分<350 冻结支出 / 每日限额」三种失败
   全压成一个 false，上层（如炒股入金）只能一律报「余额不足」——用户钱包里几百万、
   因僵尸贷款拖低信誉分被冻结支出时也误报余额不足，误导极强。这里把原因拆开返回，
   debit 本身保持布尔契约不变（28+ 调用点零影响）。
   【每日限额改制】用户自设限额（wallet_daily_limit_cents，曾全员默认 ¥5,000/日）整体下线、不再拦截；
   现在只查管理员自定义限额 admin_daily_limit_cents（NULL/0=不限，>0=每日支出上限/分，
   后台 POST /admin/api/users/:id/account-limit 设置）。loan_repay 豁免规则沿用旧逻辑。 */
/* 退款扣回不是自愿消费：收款方信誉冻结/每日限额不能成为拒绝退款的理由
   （余额不足仍拦——那正是退款造币的防线）。loan_repay 沿用既有豁免。 */
const DEBIT_LIMIT_EXEMPT = new Set(['loan_repay', 'stock_debt', 'trade_debt_repay', 'tax_pay', 'iou_repay', 'split_pay', 'shop_bnpl_repay', 'eq_pledge_repay', 'eq_pledge_shortfall', 'auction_pay', 'eq_auction_pay', 'food_refund_out', 'qr_refund_out', 'food_back_out', 'vpay_freeze', 'vpay_refund_out']); /* v1.23.59 还款类一律豁免信誉冻结/每日限额/钱包冻结拦截，只查余额——欠款不能因信誉低而还不了 */ // vpay_freeze=可用→冻结内部划转，非消费
/* 管理员每日限额封顶：¥50,000,000,000/日（500 亿）= 5,000,000,000,000 分。
   此前封顶 ¥1,000,000/日，站长要求账户每日上限改 500 亿；封顶本身保留，
   防超大值（如 9.99e21）落库后前端显示天文数字、且仍可区分「不限」。
   口径：写入超封顶直接 400（admin.js）；存量超大值读取/判断时归一为封顶值；
   NULL/0/负数/非有限 = 不限（归一 0）；站长不限额语义不变（debit 层 owner 豁免）。
   注意：存量已落库的旧封顶值（100,000,000 分）不会自动放大，需后台按新上限重设。 */
const ADMIN_DAILY_LIMIT_MAX_CENTS = 5000000000000;
function normalizeAdminDailyLimit(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), ADMIN_DAILY_LIMIT_MAX_CENTS);
}
function debitBlockReason(uid, amount, type) {
  if (amount === 0) return null; // 免费单无操作，信誉冻结也不拦
  if (!validWalletAmount(amount)) return { code: 'invalid_amount', need_cents: String(amount), msg: '金额不合法，请输入大于 0 的金额' };
  const w = walletOf(uid);
  const balance = parseBigIntValue(db.prepare('SELECT CAST(balance_cents AS TEXT) b FROM wallets WHERE user_id=?').get(uid)?.b);
  const amtB = parseBigIntValue(amount);
  if (balance < amtB) return { code: 'insufficient', balance_cents: balance.toString(), need_cents: amtB.toString(), msg: `钱包余额不足：可用 ¥${(Number(balance)/100).toLocaleString('zh-CN')}，本次需要 ¥${(Number(amtB)/100).toLocaleString('zh-CN')}` };
  const u = db.prepare('SELECT credit_score, admin_daily_limit_cents, role, wallet_lock FROM users WHERE id=?').get(uid);
  const ownerExempt = require('../utils/risk').isOwnerRow(u);
  /* (J) 扣款层统一查钱包冻结：旧版只在 /api/wallet 路由拦，商城/其它消费走 debit 可绕过冻结；
     还款/退款类豁免（DEBIT_LIMIT_EXEMPT）不拦，站长豁免。 */
  if (!ownerExempt && !DEBIT_LIMIT_EXEMPT.has(type)) {
    const fz = require('../utils/risk').walletFreezeInfo(uid);
    if (fz.frozen) return { code: 'wallet_frozen', msg: '你的钱包已被冻结：' + fz.reason + '。如有疑问请联系站长申诉解封' };
  }
  if (u && u.wallet_lock && !DEBIT_LIMIT_EXEMPT.has(type)) { /* fix1301 用户自设钱包锁消费端：还款/退款豁免，解锁走 /api/f14/wallet/lock 验支付密码 */
    return { code: 'wallet_self_locked', msg: '你已开启钱包锁，消费扣款已暂停。到「发现→更多功能→钱包锁」输入支付密码解锁后再付' };
  }
  if (!ownerExempt && u && u.credit_score < 350 && !DEBIT_LIMIT_EXEMPT.has(type)) {
    return { code: 'credit_frozen', balance_cents: balance.toString(), score: u.credit_score, msg: `不是余额问题：你的信誉分 ${u.credit_score} 低于 350，钱包支出已被冻结（余额 ¥${(Number(balance) / 100).toFixed(2)} 还在）。还款不受此限，先到信誉分页把欠款还清涨回来，或联系管理员` };
  }
  const dailyLimit = u ? normalizeAdminDailyLimit(u.admin_daily_limit_cents) : 0;
  if (!DEBIT_LIMIT_EXEMPT.has(type) && !ownerExempt && dailyLimit > 0) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const spentB = parseBigIntValue(db.prepare("SELECT CAST(COALESCE(SUM(-amount_cents),0) AS TEXT) s FROM wallet_txns WHERE user_id=? AND amount_cents<0 AND type NOT IN ('vpay_freeze','vpay_unfreeze') AND created_at>=?").get(uid, dayStart.getTime())?.s);
    if (spentB + amtB > BigInt(dailyLimit)) {
      return { code: 'daily_limit', balance_cents: balance.toString(), limit_cents: dailyLimit, spent_cents: spentB.toString(), msg: `已超管理员设置的每日限额 ¥${(dailyLimit / 100).toFixed(2)}（今日已支出 ¥${(Number(spentB) / 100).toFixed(2)}），明天再试或联系管理员调整` };
    }
  }
  return null;
}
function debit(uid, amount, type, peerId, ref, note) {
  if (!V.validId(uid)) return false;
  if (amount === 0 || amount === 0n) return true; // 免费单：不扣款、不写账本
  if (debitBlockReason(uid, amount, type)) return false;
  // (R1) 原子扣减：UPDATE 带 balance_cents>=amount 条件 + 事务，跨 await 路径也不能扣成负数/双花
  return withTxn(() => {
    const info = db.prepare('UPDATE wallets SET balance_cents = balance_cents - ?, updated_at=? WHERE user_id=? AND balance_cents>=?').run(amount, now(), uid, amount);
    if (!info.changes) return false;
    txn(uid, type, -amount, peerId, ref, note);
    require('./wallet175').syncUser(uid); /* 5.0.175 密文影子同事务结算 */
    return true;
  });
}
/* debit 失败真因文案（round18）：debit 只回布尔，失败真因有三——真余额不足 / 信誉分<350 冻结支出 / 管理员每日限额。
   (15) 只给炒股入金接了真因，其余 30+ 条扣款路径仍把三种失败一律写死报「余额不足」：
   余额几千亿的用户被管理员限额或信誉冻结拦下时，看到的也是「余额不足」，完全被误导。
   所有扣款路径的失败分支统一走这里取真因（真不足时文案带可用/需要金额），禁止再写死「余额不足」。 */
function debitFailMsg(uid, amount, type) {
  const r = debitBlockReason(uid, amount, type);
  return r ? r.msg : '钱包余额不足';
}
/* (性能优化6) 支付密码 bcrypt 异步化：compareSync 成本 10 约 100ms+ 同步冻结
 * 事件循环，支付高峰所有请求一起卡。checkPayPwAsync/verifyPayAuthAsync 用
 * bcrypt.compare 异步版（分片让行），本文件转账/红包/设密与 moments 加热
 * 已切 await 调用链。同步版保留给域外旧调用方（trade/fx/equity/merchant 等
 * 本轮文件域外模块仍同步调用，改签名会直接打断其支付）；全站调用方切完
 * await 后可删同步版。两版共用预检/收尾逻辑，失败锁定口径完全一致。 */
const payFailMem = new Map(); /* fix1288 失败计数内存权威：验密在业务事务内时 DB 写入会被回滚，内存计数防绕过锁定 */
function payPwPrecheck(uid, pw) {
  const w = walletOf(uid);
  const mem = payFailMem.get(uid);
  if (mem && mem.lockedUntil > Date.now()) return { result: { ok: false, code: 'PAY_PASSWORD_LOCKED', msg: '支付密码输错太多次，已锁定 30 分钟' } };
  if (!w.pay_password) return { result: { ok: false, code: 'PAY_PASSWORD_NOT_SET', msg: '请先设置支付密码，再进行消费' } };
  if (w.pay_locked_until && w.pay_locked_until > Date.now()) return { result: { ok: false, code: 'PAY_PASSWORD_LOCKED', msg: '支付密码输错太多次，已锁定 30 分钟' } };
  if (!/^\d{6}$/.test(String(pw || ''))) return { result: { ok: false, code: String(pw || '') ? 'PAY_PASSWORD_WRONG' : 'PAY_PASSWORD_REQUIRED', msg: '请输入 6 位支付密码' } };
  /* v1.23.60 并发预占尝试额度：异步 compare 期间并行请求不能稀释 5 次锁定，
   * 已失败+在途 >=5 直接拒；finish 时释放预占（成功清零、失败转正式计数） */
  const m2 = payFailMem.get(uid) || { fails: 0, lockedUntil: 0, inflight: 0 };
  if ((m2.fails || 0) + (m2.inflight || 0) >= 5) return { result: { ok: false, code: 'PAY_PASSWORD_LOCKED', msg: '支付密码尝试太频繁，请稍后再试' } };
  m2.inflight = (m2.inflight || 0) + 1; payFailMem.set(uid, m2);
  return { w };
}
function payPwFinish(uid, w, matched) {
  const _m = payFailMem.get(uid); if (_m && _m.inflight) _m.inflight--; /* 释放预占 */
  if (!matched) {
    try { require('../utils/risk').addRisk(uid, 'paypw_fail', '支付密码输错'); } catch {}
    // 异步期间并发输错可能已更新计数：重读最新 fails 再累加，防锁定被并发稀释
    const cur = walletOf(uid);
    if (cur.pay_locked_until && cur.pay_locked_until > Date.now()) {
      return { ok: false, code: 'PAY_PASSWORD_LOCKED', msg: '支付密码输错太多次，已锁定 30 分钟' };
    }
    const mem = payFailMem.get(uid) || { fails: 0, lockedUntil: 0 };
    const fails = Math.max(cur.pay_fails || 0, mem.fails || 0) + 1;
    if (fails >= 5) {
      payFailMem.set(uid, { fails: 0, lockedUntil: Date.now() + 1800000, inflight: (payFailMem.get(uid) || {}).inflight || 0 });
      db.prepare('UPDATE wallets SET pay_fails=0, pay_locked_until=? WHERE user_id=?').run(Date.now() + 1800000, uid);
      return { ok: false, code: 'PAY_PASSWORD_LOCKED', msg: '支付密码连续输错 5 次，已锁定 30 分钟' };
    }
    payFailMem.set(uid, { fails, lockedUntil: 0, inflight: (payFailMem.get(uid) || {}).inflight || 0 });
    db.prepare('UPDATE wallets SET pay_fails=? WHERE user_id=?').run(fails, uid);
    return { ok: false, code: 'PAY_PASSWORD_WRONG', msg: '支付密码不正确（还可试 ' + (5 - fails) + ' 次）' };
  }
  payFailMem.delete(uid);
  if (walletOf(uid).pay_fails) db.prepare('UPDATE wallets SET pay_fails=0 WHERE user_id=?').run(uid);
  return { ok: true };
}
function checkPayPw(uid, pw) {
  const pre = payPwPrecheck(uid, pw);
  if (pre.result) return pre.result;
  let matched = false;
  try { matched = bcrypt.compareSync(String(pw), pre.w.pay_password); } catch {}
  return payPwFinish(uid, pre.w, matched);
}
async function checkPayPwAsync(uid, pw) {
  const pre = payPwPrecheck(uid, pw);
  if (pre.result) return pre.result;
  let matched = false;
  try { matched = await bcrypt.compare(String(pw), pre.w.pay_password); } catch {}
  return payPwFinish(uid, pre.w, matched);
}
/* ---------- 统一消费验密（Bug2：所有花钱消费必须验支付密码） ----------
   口径（全站消费入口共用，禁止各接口自创免密；金额分档，后台可配）：
   - 实付金额 <=0（免费/优惠券全额抵扣）不验；>0 一律验。
   - 小额免密：site_settings.pay_no_pw_max_cents（分），默认 0 = 全部要密码，
     硬顶 ¥10,000（读侧钳制，防通用配置误填天文数字变全站免密）。
     后台「站点设置 → 支付验证」经 GET/POST /admin/api/pay-auth-settings 设置
     （带版本可回滚）。转账/红包/提现/扫码等传 { allowExempt:false } 永不免密。
   - 大额建议人脸：site_settings.pay_face_threshold_cents（分，默认 ¥5,000，
     兼容旧键 wallet_large_verify_cents），金额达到即 face_suggested=true，
     人脸票据可用；密码永远是等效备用，绝不强制扫脸（网页版口径）。
     用户自设转账人脸门槛（wallet_face_settings）仅在后台未显式设置时作
     生效门槛；后台显式设置后以站长值为准（face-settings 接口回显来源）。
   - 中间档（免密额度 < 金额 < 人脸门槛）：支付密码（或已签发扫脸 proof）。
   - 凭证三选一：① 6 位支付密码（pay_password / payPassword，错 5 次锁 30 分钟，
     沿用 checkPayPw）；② 扫脸支付凭证 proof（48 位 hex，features46 签发，
     一次性 5 分钟，可放在 payPassword 或 face_proof，任意金额可用）；
     ③ 人脸票据 face_ticket（purpose='pay'）——用户开启人脸验证且金额达到
     生效门槛时可用，否则要求改输支付密码（票据不消费）。
   - 未设置支付密码：PAY_PASSWORD_NOT_SET 明确引导先设置，绝不无密码扣款
     （免密档除外：站长显式开通的小额免密不依赖支付密码，沿用既有语义）。
   - 错误码：PAY_PASSWORD_REQUIRED / PAY_PASSWORD_WRONG / PAY_PASSWORD_NOT_SET /
     PAY_PASSWORD_LOCKED；响应里 code 保持历史值 'PAY_PW'（前端/旧测试契约，
     401 保留给登录失效），明细码放 pay_code。 */
const PAY_NO_PW_MAX_CAP_CENTS = 1000000; // 免密额度硬顶 ¥10,000
const PAY_FACE_THRESHOLD_DEFAULT_CENTS = 500000; // 人脸建议门槛默认 ¥5,000
const PAY_FACE_THRESHOLD_MAX_CENTS = 100000000; // 人脸门槛上限 ¥1,000,000
function payNoPwMaxCents() {
  const n = Number(settingVal0('pay_no_pw_max_cents'));
  return Number.isInteger(n) && n > 0 ? Math.min(n, PAY_NO_PW_MAX_CAP_CENTS) : 0;
}
/* 后台人脸门槛：显式键 pay_face_threshold_cents 优先，旧键 wallet_large_verify_cents
   兼容；两者都未设/非法 → 默认 ¥5,000。explicit=站长是否显式配过（决定是否压过用户自设）。 */
function payFaceThreshold() {
  for (const key of ['pay_face_threshold_cents', 'wallet_large_verify_cents']) {
    const raw = settingVal0(key);
    if (raw === null || raw === '') continue;
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0) return { cents: Math.min(n, PAY_FACE_THRESHOLD_MAX_CENTS), explicit: true };
  }
  return { cents: PAY_FACE_THRESHOLD_DEFAULT_CENTS, explicit: false };
}
function payFaceThresholdCents() { return payFaceThreshold().cents; }
/* 某用户当前生效的人脸门槛：后台显式设置 > 用户自设（未开人脸验证时仍回后台/默认供展示） */
function effectiveFaceThreshold(uid) {
  const admin = payFaceThreshold();
  const user = faceTransferCfg(uid);
  return admin.explicit
    ? { cents: admin.cents, source: 'admin', on: user.on, user_cents: user.threshold_cents }
    : { cents: user.threshold_cents, source: 'user', on: user.on, user_cents: user.threshold_cents };
}
/* 金额分档（供前端提示与后台回显；服务端判定仍在 verifyPayAuth）：
   exempt=小额免密（仅 allowExempt 入口）/ password=输密码 / face=建议人脸（密码可替代） */
function payAuthTier(amountCents, opts = {}) {
  const amount = Math.floor(Number(amountCents) || 0);
  if (amount <= 0) return 'free';
  if (opts.allowExempt !== false && amount <= payNoPwMaxCents()) return 'exempt';
  if (amount >= payFaceThresholdCents() && (opts.uid === undefined || tradeFaceEffective(opts.uid))) return 'face'; /* (v1.23.3) 交易人脸关则大额也只是密码档 */
  return 'password';
}
/* verifyPayAuth 前置判定（金额/免密/人脸凭证）：返回 {result} 已定论，
 * 或 {pw} 还需验支付密码。同步/异步两版共用，口径不分叉。 */
function verifyPayAuthPre(uid, amountCents, req, opts = {}) {
  /* F-17 金额只接受整数分/BigInt/整数字符串，小数分拒绝，超安全整数按大额档判定不截断免密 */
  let amountB;
  try {
    if (typeof amountCents === 'bigint') amountB = amountCents;
    else if (typeof amountCents === 'string' && /^-?\d+$/.test(amountCents.trim())) amountB = BigInt(amountCents.trim());
    else if (Number.isSafeInteger(amountCents)) amountB = BigInt(amountCents);
    else return { result: { ok: false, code: 'PAY_AMOUNT_INVALID', msg: '金额不合法，请输入整数分金额' } };
  } catch { return { result: { ok: false, code: 'PAY_AMOUNT_INVALID', msg: '金额不合法' } }; }
  const amount = amountB > 9007199254740991n ? 9007199254740991 : Number(amountB);
  if (amountB < 0n) return { result: { ok: false, code: 'PAY_AMOUNT_INVALID', msg: '金额不合法' } };
  if (amount === 0) return { result: opts.allowFree ? { ok: true, via: 'free' } : { ok: false, code: 'PAY_AMOUNT_INVALID', msg: '金额不合法' } };
  if (opts.allowExempt !== false && amount <= payNoPwMaxCents()) return { result: { ok: true, via: 'exempt' } };
  const body = (req && req.body) || req || {};
  const w = walletOf(uid);
  if (!w.pay_password) return { result: { ok: false, code: 'PAY_PASSWORD_NOT_SET', msg: '请先设置支付密码，再进行消费' } };
  const pw = String(body.pay_password || body.payPassword || '');
  const proof = String(body.face_proof || '');
  const ticket = String(body.face_ticket || (req && req.headers && req.headers['x-face-ticket']) || '');
  // 扫脸凭证 proof（与转账 pwOrFace 同一口径）
  const proofToken = /^[a-f0-9]{48}$/.test(pw) ? pw : (/^[a-f0-9]{48}$/.test(proof) ? proof : '');
  if (proofToken) {
    let okProof = false;
    try { okProof = require('./features46').consumeFaceProof(uid, proofToken); } catch {}
    return { result: okProof ? { ok: true, via: 'face' } : { ok: false, code: 'PAY_PASSWORD_WRONG', msg: '扫脸核验已失效，请重新扫脸或改用支付密码' } };
  }
  if (ticket && !pw) {
    const eff = effectiveFaceThreshold(uid);
    if (!eff.on || amount < eff.cents) {
      return { result: { ok: false, code: 'PAY_PASSWORD_REQUIRED', face_suggested: tradeFaceEffective(uid) && amount >= payFaceThresholdCents(), face_threshold_cents: eff.cents, pay_no_pw_max_cents: payNoPwMaxCents(), msg: '本笔请使用支付密码确认（人脸票据仅在开启人脸验证且金额达到门槛 ¥' + (eff.cents / 100).toFixed(2) + ' 时可用）' } };
    }
    let okTicket = false;
    try { okTicket = require('./face').consumeTicket(ticket, uid, 'pay'); } catch {}
    return { result: okTicket ? { ok: true, via: 'face' } : { ok: false, code: 'PAY_PASSWORD_WRONG', msg: '人脸核验凭证无效，请重新扫脸或改用支付密码' } };
  }
  if (!pw) { const sug = tradeFaceEffective(uid) && amount >= payFaceThresholdCents(); return { result: { ok: false, code: 'PAY_PASSWORD_REQUIRED', face_suggested: sug, face_threshold_cents: payFaceThresholdCents(), pay_no_pw_max_cents: payNoPwMaxCents(), msg: sug ? '大额付款：可扫脸确认，也可输入支付密码' : '请输入支付密码确认付款' } }; }
  return { pw };
}
function verifyPayAuth(uid, amountCents, req, opts = {}) {
  const pre = verifyPayAuthPre(uid, amountCents, req, opts);
  if (pre.result) return pre.result;
  const r = checkPayPw(uid, pre.pw);
  return r.ok ? { ok: true, via: 'password' } : r;
}
async function verifyPayAuthAsync(uid, amountCents, req, opts = {}) {
  const pre = verifyPayAuthPre(uid, amountCents, req, opts);
  if (pre.result) return pre.result;
  const r = await checkPayPwAsync(uid, pre.pw);
  return r.ok ? { ok: true, via: 'password' } : r;
}
/* 验密失败统一响应：400 + code:'PAY_PW'（历史契约）+ pay_code 明细码；
   附分档字段供前端决定弹密码盘还是建议扫脸（旧前端忽略未知字段）。 */
function payAuthFail(res, r) {
  const out = { msg: r.msg, code: 'PAY_PW', pay_code: r.code || 'PAY_PASSWORD_WRONG' };
  if (r.face_suggested !== undefined) out.face_suggested = !!r.face_suggested;
  if (r.face_threshold_cents !== undefined) out.face_threshold_cents = r.face_threshold_cents;
  if (r.pay_no_pw_max_cents !== undefined) out.pay_no_pw_max_cents = r.pay_no_pw_max_cents;
  return res.status(400).json(out);
}
const validAmount = c => Number.isInteger(c) && c > 0 && c <= 20000000; // 单笔上限 ¥200,000（演示）
/* 转账优惠（站长后台设 transfer_discount_bp，万分比：10000=无优惠，8000=8 折，合法区间 1000–10000）。
   口径：只限用户间转账（红包/商城/还款不享）；发送方实付 = floor(原额 × bp / 10000)，最低 1 分；
   收款方足额到账，差额为平台补贴——补贴不进任何用户钱包账本（不是造币），每个钱包流水和仍等于余额；
   每日支出限额按【原额】计入，防用优惠绕限额。 */
function transferDiscountBp() {
  const raw = require('../utils/site-settings').get('transfer_discount_bp');
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 1000 && n <= 10000 ? n : 10000;
}
function transferPaid(amount, bp) { return bp >= 10000 ? amount : Math.max(1, Math.floor(amount * bp / 10000)); }
/* 防互转薅补贴（第二轮实测 P0）：折扣开着时两人互转可无限生钱，故补贴封顶——
   每用户每日补贴上限默认 ¥50（transfer_subsidy_daily_cap_cents）、同一对用户
   （双向合计）每日默认 ¥20（transfer_subsidy_pair_daily_cap_cents），后台可配，
   0=不给补贴，硬顶 ¥100 万/日防误填天文数字。超限部分不优惠、按原额实付并明示，
   恒有 实付 + 补贴 = 入账原额。已退款的转账不占额度（补贴未真正支出）。 */
function subsidyCapCents(key, def) {
  const raw = require('../utils/site-settings').get(key);
  const n = raw === null ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 100000000) : def;
}
function transferSubsidyCaps() {
  return {
    daily_cap_cents: subsidyCapCents('transfer_subsidy_daily_cap_cents', 5000),
    pair_daily_cap_cents: subsidyCapCents('transfer_subsidy_pair_daily_cap_cents', 2000),
  };
}
/* 本笔可享补贴：min(折扣差额, 每人今日剩余额度, 同对今日剩余额度)；toId 缺省只算每人额度 */
function transferSubsidy(fromId, toId, amount, bp) {
  const want = amount - transferPaid(amount, bp);
  const caps = transferSubsidyCaps();
  if (want <= 0) return { subsidy_cents: 0, paid_cents: amount, capped: false, ...caps, daily_used_cents: 0, pair_used_cents: 0 };
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const dailyUsed = db.prepare("SELECT COALESCE(SUM(discount_cents),0) s FROM transfers WHERE from_id=? AND discount_cents>0 AND status<>'refunded' AND created_at>=?")
    .get(fromId, dayStart.getTime()).s;
  let pairUsed = 0, pairLeft = Infinity;
  if (toId) {
    pairUsed = db.prepare("SELECT COALESCE(SUM(discount_cents),0) s FROM transfers WHERE discount_cents>0 AND status<>'refunded' AND created_at>=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))")
      .get(dayStart.getTime(), fromId, toId, toId, fromId).s;
    pairLeft = Math.max(0, caps.pair_daily_cap_cents - pairUsed);
  }
  const subsidy = Math.max(0, Math.min(want, caps.daily_cap_cents - dailyUsed, pairLeft));
  return { subsidy_cents: subsidy, paid_cents: amount - subsidy, capped: subsidy < want,
    ...caps, daily_used_cents: dailyUsed, pair_used_cents: pairUsed };
}
function pushPrivate(fromId, toId, msgId) {
  try {
    const io = require('../utils/io').getIo();
    if (!io) return;
    const row = db.prepare('SELECT * FROM messages WHERE id=?').get(msgId);
    const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(fromId);
    const msg = { ...row, username: u && u.username, avatar: u && u.avatar };
    io.to('room:user:' + toId).emit('private:new', msg);
    io.to('room:user:' + fromId).emit('private:new', msg);
  } catch {}
}
function pushGroup(fromId, groupId, msgId) {
  try {
    const io = require('../utils/io').getIo();
    if (!io) return;
    const row = db.prepare('SELECT * FROM messages_group WHERE id=?').get(msgId);
    const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(fromId);
    io.to('group:' + groupId).emit('group:new', { ...row, username: u && u.username, avatar: u && u.avatar });
  } catch {}
}

/* ---------- (39) 转账人脸验证设置 + 大额强验证阈值 ---------- */
db.exec(`CREATE TABLE IF NOT EXISTS wallet_face_settings (
  user_id INTEGER PRIMARY KEY, transfer_face_on INTEGER DEFAULT 0, threshold_cents INTEGER DEFAULT 20000, updated_at INTEGER DEFAULT 0
)`);
try { db.exec('ALTER TABLE wallet_face_settings ADD COLUMN trade_face_on INTEGER DEFAULT 1'); } catch {} /* (v1.23.3) 大额交易人脸用户开关，默认开可关 */
function faceTransferCfg(uid) {
  const r = db.prepare('SELECT * FROM wallet_face_settings WHERE user_id=?').get(uid);
  return { on: !!(r && r.transfer_face_on), threshold_cents: r && r.threshold_cents > 0 ? r.threshold_cents : 20000,
    trade_on: !r || r.trade_face_on === null || r.trade_face_on === undefined ? true : !!r.trade_face_on };
}
/* (v1.23.3) 大额交易人脸双开关：后台 face_trade_on（关=全站交易不弹人脸）+ 用户 trade_face_on
   （关=本人转账/买股票/大额支付只输支付密码）。任一关即不建议、不强制、不弹扫脸。 */
function adminTradeFaceOn() { return settingVal0('face_trade_on') !== '0'; }
function tradeFaceEffective(uid) { return adminTradeFaceOn() && faceTransferCfg(uid).trade_on; }
/* 大额强验证阈值 = 后台人脸建议门槛（pay_face_threshold_cents，兼容旧键
   wallet_large_verify_cents，默认 ¥5,000）：达到即建议人脸、密码可替代；
   转账接口本来就笔笔必验，本阈值用于前端强提示、预览标注与票据可用性。 */
function largeVerifyCents() { return payFaceThresholdCents(); }
/* v1.23.16 刷脸门槛单一真相源：face-settings 与 transfer/preview 共用 */
function needFaceForTransfer(uid, amountCents) { const eff = effectiveFaceThreshold(uid); return { required: tradeFaceEffective(uid) && eff.on && amountCents >= eff.cents, threshold_cents: eff.cents, source: eff.source }; }
function settingVal0(key) { return require('../utils/site-settings').get(key); } // (性能优化5) 5s TTL 缓存

/* ---------- 钱包主页 ---------- */
router.get('/me', requireWallet, (req, res) => {
  const w = walletOf(req.userId);
  /* (J) 冻结状态随钱包主页下发（原因/时间/风险分/贷款冻结/信誉冻结一并明示），
     no-store 防前端/代理吃缓存导致「后台已解封、钱包页仍显示冻结」。 */
  res.setHeader('Cache-Control', 'no-store');
  const fz = require('../utils/risk').walletFreezeInfo(req.userId);
  const vpay = require('../utils/vpay');
  const bal3 = vpay.balancesOf(req.userId);
  res.json({ balance_cents: w.balance_cents, balance_cents_text: bal3.balance_cents_text, available_cents: bal3.available_cents, available_cents_text: bal3.available_cents_text, frozen_cents: bal3.frozen_cents, frozen_cents_text: bal3.frozen_cents_text, pending_cents: bal3.pending_cents, pending_cents_text: bal3.pending_cents_text, total_cents: bal3.total_cents, total_cents_text: bal3.total_cents_text,
    virtual: true, notice: vpay.NOTICE, withdraw_enabled: false, real_channel_connected: false,
    transfer_fee: vpay.feeCalc('transfer', 10000), transfer_fee_bp: vpay.cfg('transfer_fee_bp'),
    has_pay_password: !!w.pay_password, trade_face_on: faceTransferCfg(req.userId).trade_on, admin_trade_face_on: adminTradeFaceOn(), trade_face_effective: tradeFaceEffective(req.userId), demo: true, transfer_discount_bp: transferDiscountBp(), large_verify_cents: largeVerifyCents(), pay_face_threshold_cents: payFaceThresholdCents(), pay_no_pw_max_cents: payNoPwMaxCents(),
    frozen: fz.frozen, freeze_reason: fz.reason || '', frozen_at: fz.frozen_at || 0, frozen_by: fz.frozen_by || '',
    risk_score: fz.risk_score || 0, loan_frozen: !!fz.loan_frozen, credit_score: fz.credit_score, credit_frozen: !!fz.credit_frozen,
    pay_locked_until: w.pay_locked_until || 0 });
});
/* v1.23.50 全站测评：fix1242 guardPayPin 调用的支付密码状态接口此前不存在，
   守卫永远以为没设密码、反复弹设置。补齐只回布尔不回哈希。 */
router.get('/pin/status', requireWallet, (req, res) => {
  const w = walletOf(req.userId);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ hasPin: !!w.pay_password, has_pin: !!w.pay_password, has_pay_password: !!w.pay_password, pay_locked_until: w.pay_locked_until || 0 });
});
router.get('/face-settings', requireWallet, (req, res) => {
  const cfg = faceTransferCfg(req.userId);
  const eff = effectiveFaceThreshold(req.userId);
  let hasFace = false;
  try { hasFace = require('./face').hasTemplate(req.userId); } catch {}
  res.json({ ok: true, transfer_face_on: cfg.on, threshold_cents: eff.cents, user_threshold_cents: cfg.threshold_cents, trade_face_on: cfg.trade_on, admin_trade_face_on: adminTradeFaceOn(), trade_face_effective: tradeFaceEffective(req.userId),
    effective_threshold_cents: eff.cents, threshold_source: eff.source,
    admin_face_threshold_cents: payFaceThreshold().explicit ? payFaceThresholdCents() : null,
    pay_face_threshold_cents: eff.cents, pay_no_pw_max_cents: payNoPwMaxCents(),
    large_verify_cents: eff.cents, has_face_template: hasFace });
});
router.post('/face-settings', requireWallet, (req, res) => {
  const cur = faceTransferCfg(req.userId);
  const on = req.body.transfer_face_on === undefined ? (cur.on ? 1 : 0) : (req.body.transfer_face_on ? 1 : 0);
  const tradeOn = req.body.trade_face_on === undefined ? (cur.trade_on ? 1 : 0) : (req.body.trade_face_on ? 1 : 0); /* (v1.23.3) */
  let th = V.strictInt(req.body.threshold_cents);
  if (th === null) th = cur.threshold_cents;
  if (th < 100 || th > 20000000) return res.status(400).json({ msg: '人脸验证金额门槛需在 ¥1 到 ¥200,000 之间' });
  if (on) {
    let hasFace = false;
    try { hasFace = require('./face').hasTemplate(req.userId); } catch {}
    if (!hasFace) return res.status(400).json({ msg: '请先录入人脸，再开启转账人脸验证', code: 'NO_TEMPLATE' });
  }
  db.prepare('INSERT INTO wallet_face_settings(user_id, transfer_face_on, threshold_cents, trade_face_on, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET transfer_face_on=excluded.transfer_face_on, threshold_cents=excluded.threshold_cents, trade_face_on=excluded.trade_face_on, updated_at=excluded.updated_at')
    .run(req.userId, on, th, tradeOn, now());
  const eff = effectiveFaceThreshold(req.userId);
  res.json({ ok: true, transfer_face_on: !!on, threshold_cents: eff.cents, user_threshold_cents: th, trade_face_on: !!tradeOn, admin_trade_face_on: adminTradeFaceOn(), trade_face_effective: tradeFaceEffective(req.userId), effective_threshold_cents: eff.cents, threshold_source: eff.source });
});
router.get('/txns', requireWallet, (req, res) => {
  /* (39) 明细筛选：type 精确匹配类型；q 按对方昵称/备注模糊搜。无参数时与旧行为一致。 */
  const type = String(req.query.type || '').slice(0, 40);
  const q = String(req.query.q || '').slice(0, 40).trim();
  let sql = `SELECT t.*, CAST(t.amount_cents AS TEXT) amount_cents_text, u.username AS peer_name FROM wallet_txns t
    LEFT JOIN users u ON u.id = t.peer_id WHERE t.user_id=?`;
  const args = [req.userId];
  if (type) { sql += ' AND t.type=?'; args.push(type); }
  if (q) { sql += ' AND (u.username LIKE ? OR t.note LIKE ?)'; args.push('%' + q + '%', '%' + q + '%'); }
  sql += ' ORDER BY t.id DESC LIMIT 100';
  res.json(db.prepare(sql).all(...args).map(r=>({...r,amount_cents:clampSafeNumber(r.amount_cents_text),amount_cents_text:bigIntText(r.amount_cents_text),created_at:clampSafeNumber(r.created_at)})));
});
/* (39) 常用收款人：最近转账对象（按最近一笔排序），供转账页快捷选择 */
router.get('/transfer/contacts', requireWallet, (req, res) => {
  const rows = db.prepare(`SELECT t.to_id AS user_id, COUNT(*) AS times, MAX(t.created_at) AS last_at,
      u.username, u.avatar FROM transfers t JOIN users u ON u.id = t.to_id
    WHERE t.from_id=? GROUP BY t.to_id ORDER BY last_at DESC LIMIT 10`).all(req.userId);
  res.json({ ok: true, contacts: rows });
});
/* (39) 转账预览：确认前把实付/优惠/税/合计一次算清，口径与 POST /transfer 完全一致
   （同一组函数计算），前端展示什么、服务端就扣什么，不许两套口径。 */
router.get('/transfer/preview', requireWallet, (req, res) => {
  const amount = Number(req.query.amount_cents);
  if (!validAmount(amount)) return res.status(400).json({ msg: '金额不正确（需大于 0）' });
  const bp = transferDiscountBp();
  const toId = V.validId(req.query.to);
  const sub = transferSubsidy(req.userId, toId, amount, bp); /* 与 POST 同口径含补贴封顶 */
  const paid = sub.paid_cents;
  const taxMod = require('../utils/tax');
  const tax = taxMod.taxEnabled() ? taxMod.transferTax(amount) : { tax_cents: 0, rate_bp: 0 };
  const cfg = faceTransferCfg(req.userId);
  const eff = effectiveFaceThreshold(req.userId);
  const bal = walletOf(req.userId).balance_cents;
  const fee = require('../utils/vpay').feeCalc('transfer', amount);
  res.json({
    ok: true, amount_cents: amount, paid_cents: paid, discount_bp: bp, discount_cents: sub.subsidy_cents,
    subsidy_cents: sub.subsidy_cents, subsidy_capped: sub.capped,
    subsidy_daily_cap_cents: sub.daily_cap_cents, subsidy_pair_daily_cap_cents: sub.pair_daily_cap_cents,
    subsidy_daily_used_cents: sub.daily_used_cents, subsidy_pair_used_cents: sub.pair_used_cents,
    subsidy_note: sub.capped ? `今日转账补贴额度已用满（每人每日上限 ¥${(sub.daily_cap_cents / 100).toFixed(2)}、同一好友每日上限 ¥${(sub.pair_daily_cap_cents / 100).toFixed(2)}），超出部分按原额实付` : '',
    fee_cents: fee.fee_cents, fee_bp: fee.fee_bp, fee_refundable_on_expire: true, tax_refundable_on_expire: false,
    tax_cents: tax.tax_cents, tax_rate_bp: tax.rate_bp, total_debit_cents: paid + tax.tax_cents + fee.fee_cents,
    balance_cents: bal, available_cents: bal, sufficient: bal >= paid + tax.tax_cents + fee.fee_cents, virtual: true,
    face_required: needFaceForTransfer(req.userId, amount).required, face_threshold_cents: eff.cents, threshold_cents: eff.cents, threshold_source: eff.source,
    face_suggested: tradeFaceEffective(req.userId) && amount >= eff.cents, pay_face_threshold_cents: eff.cents,
    trade_face_on: cfg.trade_on, admin_trade_face_on: adminTradeFaceOn(), trade_face_effective: tradeFaceEffective(req.userId),
    pay_no_pw_max_cents: payNoPwMaxCents(), pay_tier: payAuthTier(amount, { allowExempt: false, uid: req.userId }),
    large_verify_cents: eff.cents, large_verify: tradeFaceEffective(req.userId) && amount >= eff.cents, tax_brackets: tax.brackets || '', gross_cents: amount, net_cents: amount,
  });
});
/* (v1.16.0·①) 设置支付密码要验登录密码：旧版无失败限制，令牌被盗后可无限猜登录密码
   改掉支付密码再转走余额。按用户限 5 次/10 分钟（内存，单进程口径同登录锁定）。 */
const setPayFails = new Map();
router.post('/set-pay-password', requireWallet, ah(async (req, res) => {
  const { payPassword, loginPassword } = req.body;
  if (!/^\d{6}$/.test(String(payPassword || ''))) return res.status(400).json({ msg: '支付密码必须是 6 位数字' });
  const f = setPayFails.get(req.userId);
  if (f && f.count >= 5 && Date.now() - f.last < 10 * 60 * 1000) return res.status(429).json({ msg: '验证失败次数过多，请 10 分钟后再试', code: 'LOGIN_PW_LOCKED' });
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.userId);
  if (String(loginPassword || '').length > 128 || !(await require('../utils/crypto1279').verifyPassword(String(loginPassword || ''), u.password_hash).catch(() => false))) {
    if (setPayFails.size > 10000) { const cut = Date.now() - 10 * 60 * 1000; for (const [k, v] of setPayFails) if (v.last < cut) setPayFails.delete(k); }
    setPayFails.set(req.userId, { count: (f && Date.now() - f.last < 10 * 60 * 1000 ? f.count : 0) + 1, last: Date.now() });
    return res.status(400).json({ msg: '登录密码不正确', code: 'LOGIN_PW' }); // 同 PAY_PW 口径：密码类错误不用 401，避免前端误判登录失效
  }
  setPayFails.delete(req.userId); payFailMem.delete(req.userId);
  walletOf(req.userId); // 先确保钱包行存在，否则 UPDATE 命中 0 行、密码存不进去
  db.prepare('UPDATE wallets SET pay_password=? WHERE user_id=?').run(await bcrypt.hash(String(payPassword), 10), req.userId);
  res.json({ ok: true });
}));
/* 幂等防重复提交（服务端）：同用户+同接口+同幂等键重复到达时返回首次结果，不重复扣款。
   覆盖本文件充值/提现/转账/红包发送，并导出 idemMiddleware 供其它支付入口复用。
   键来源：Idempotency-Key 头，或 body.idempotency_key / body.idem_key（与其它模块同口径）；
   头与 body 同时给出且不一致 → 400，不猜。无键 = 旧行为（不幂等），前端付费动作应带键。
   修掉旧版三处真问题：
   ① wallet_idem 主键只有 idem_key、storeKey 不含用户：用户 B 与 A 同键时 B 的结果
      INSERT OR IGNORE 被吞，B 重试会真扣第二次。现 storeKey 含 user_id 隔离。
   ② 结果在 handler 执行后才落库：并发重复请求可双双通过检查、双扣。现先原子
      INSERT 占位（pending）再执行，并发/重试撞占位回 409 IDEM_IN_PROGRESS；
      成功后把占位更新为最终结果回放，失败删占位允许同键改正后重试。
      崩溃窗口（已扣款、结果未落）重试只会拿到 409 而非二次扣款——安全方向，
      用户查账单确认即可；占位随 7 天清理过期。
   ③ 指纹含支付密码/人脸凭证：重试换凭证（新 proof）会被误判异参 409。现指纹为
      规范化请求体（键序无关）且剔除凭证与幂等键本身，只绑定业务参数；
      同键改金额/收款人仍 409 IDEM_KEY_CONFLICT，跨接口同键互不串（scope 隔离）。 */
const IDEM_CREDENTIAL_FIELDS = new Set(['payPassword', 'pay_password', 'face_proof', 'face_ticket', 'idem_key', 'idempotency_key', 'idem']);
function idemFingerprint(body) {
  const canon = (v) => {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  };
  const clean = {};
  for (const [k, v] of Object.entries(body || {})) if (!IDEM_CREDENTIAL_FIELDS.has(k)) clean[k] = v;
  return crypto.createHash('sha256').update(canon(clean)).digest('hex').slice(0, 32);
}
function idem(req, res, next) {
  /* fix1299 与 idempotency1289 同钩子：业务事务提交前同事务落 done */
  req.idemTxnFinalize = () => false;
  const body = req.body || {};
  const headerKey = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']) : '';
  const bodyKey = String(body.idempotency_key || body.idem_key || body.idem || '');
  /* fix1297 与刮刮乐同口径:头键为准并改写请求体三字段,旧APK头体异键不再400付不了;同键异参仍409 */
  const key = headerKey || bodyKey;
  if (key && req.body && typeof req.body === 'object') { req.body.idem_key = key; req.body.idempotency_key = key; req.body.idem = key; }
  if (!key) return next();
  if (!/^[A-Za-z0-9._:\-]{8,128}$/.test(key)) return res.status(400).json({ msg: '幂等键格式不合法（8-128 位字母数字或 . _ : -）', code: 'IDEM_KEY_INVALID' });
  const scope = req.method + ' ' + (req.baseUrl || '') + req.path;
  const storeKey = scope + '\n' + req.userId + '\n' + key;
  const fp = idemFingerprint(body);
  const replayOrConflict = (row) => {
    let saved = null;
    try { saved = JSON.parse(row.result); } catch {}
    if (!saved || typeof saved !== 'object') return res.status(409).json({ msg: '该幂等键已提交，请勿重复提交，稍后查账单确认结果', code: 'IDEM_IN_PROGRESS' });
    if (saved.__fp && saved.__fp !== fp) return res.status(409).json({ msg: '该幂等键已用于另一笔不同参数的请求，请换新键重试', code: 'IDEM_KEY_CONFLICT' });
    if (saved.__pending) return res.status(409).json({ msg: '该笔正在处理或已提交，请勿重复提交，稍后查账单确认结果', code: 'IDEM_IN_PROGRESS' });
    const out = saved.body !== undefined ? saved.body : saved; // 存量旧格式兼容回放
    return res.json(out && typeof out === 'object' ? { ...out, idempotent: true } : out);
  };
  // 原子占位：INSERT 成功才执行 handler；冲突说明同键已在处理/已完成
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      db.prepare('INSERT INTO wallet_idem(idem_key, user_id, result, created_at) VALUES (?,?,?,?)')
        .run(storeKey, req.userId, JSON.stringify({ __fp: fp, __pending: 1 }), Date.now());
      break;
    } catch (e) {
      const row = db.prepare('SELECT result FROM wallet_idem WHERE idem_key=? AND user_id=?').get(storeKey, req.userId);
      if (row) return replayOrConflict(row);
      if (attempt === 1) return res.status(409).json({ msg: '该幂等键正在处理，请稍后重试', code: 'IDEM_IN_PROGRESS' });
      // 行刚被失败清理删除：再试一次占位
    }
  }
  req.idemTxnFinalize = (outBody, status) => {
    if (status && status >= 400) return false;
    const row = db.prepare('SELECT result FROM wallet_idem WHERE idem_key=? AND user_id=?').get(storeKey, req.userId);
    if (!row) return false;
    let saved = null; try { saved = JSON.parse(row.result); } catch {}
    if (!saved || !saved.__pending) return false; /* 已落 done 不重复写 */
    const info = db.prepare('UPDATE wallet_idem SET result=? WHERE idem_key=? AND user_id=?')
      .run(JSON.stringify({ __fp: fp, body: outBody }), storeKey, req.userId);
    return info.changes > 0;
  };
  let finalized = false;
  const origJson = res.json.bind(res);
  res.json = (outBody) => {
    if (!finalized) {
      finalized = true;
      try {
        /* fix1299 业务事务内已 finalize：查已 done 不重复写/不误删 */
        const row0 = db.prepare('SELECT result FROM wallet_idem WHERE idem_key=? AND user_id=?').get(storeKey, req.userId);
        let saved0 = null; try { saved0 = row0 && JSON.parse(row0.result); } catch {}
        if (saved0 && !saved0.__pending && saved0.body !== undefined) return origJson(outBody);
        if (res.statusCode < 300 && outBody && (outBody.ok === true || outBody.code === 0)) {
          db.prepare('UPDATE wallet_idem SET result=? WHERE idem_key=? AND user_id=?')
            .run(JSON.stringify({ __fp: fp, body: outBody }), storeKey, req.userId);
          // 顺手清 7 天前幂等记录，防表无限增长（低频：约 1/64 概率触发）
          if (Math.random() < 0.016) db.prepare('DELETE FROM wallet_idem WHERE created_at<?').run(Date.now() - 7 * 86400000);
        } else {
          // 失败不烧键：删占位，同键改正参数/密码后可重试（失败本就未扣款）
          db.prepare('DELETE FROM wallet_idem WHERE idem_key=? AND user_id=?').run(storeKey, req.userId);
        }
      } catch {}
    }
    return origJson(outBody);
  };
  next();
}
/* ---------- 充值（模拟，不接任何真实渠道） ---------- */
/* (R1·P0) 模拟充值默认关闭：站点设置 recharge_enabled='1' 才开放（后台站点设置可开），
   开放时也有每日上限 recharge_daily_cap_cents（默认 ¥10,000），防无限铸币刷爆虚拟经济。 */
function settingVal(key) { return require('../utils/site-settings').get(key); }
router.post('/recharge', requireWallet, idem, (req, res) => {
  if (settingVal('recharge_enabled') !== '1') return res.status(403).json({ msg: '模拟充值已关闭（演示币由管理员发放或通过签到/活动获取）', code: 'RECHARGE_OFF' });
  if (require('../utils/teen').teenBlocked(req.userId)) return res.status(403).json({ msg: '青少年模式：休息时间充值已暂停', code: 'TEEN_QUIET' });
  const amount = V.amountCents(req.body.amount_cents, 20000000);
  if (!amount) return res.status(400).json({ msg: '充值金额不正确' });
  // (v1.16.0·①) 每日上限配置钳制：存量/误填的超大值（如 1e18）不再等于无限充值
  const cap = V.clampInt(settingVal('recharge_daily_cap_cents'), 0, 100000000, 1000000) || 1000000;
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM wallet_txns WHERE user_id=? AND type='recharge' AND created_at>=?").get(req.userId, dayStart.getTime()).s;
  if (today + amount > cap) return res.status(400).json({ msg: `已达今日充值上限 ¥${(cap / 100).toFixed(2)}（今日已充 ¥${(today / 100).toFixed(2)}）`, code: 'RECHARGE_CAP' });
  let outBody;
  db.exec('BEGIN IMMEDIATE');
  try {
    credit(req.userId, amount, 'recharge', 0, '', '模拟充值（站内币）');
    const vpay = require('../utils/vpay');
    const orderNo = vpay.createOrder({ user_id: req.userId, kind: 'virtual_recharge', channel: 'virtual_recharge',
      amount_cents: amount, status: 'settled', note: '模拟充值（站内币，非真实到账）' }).order_no;
    outBody = { ok: true, balance_cents: walletOf(req.userId).balance_cents, order_no: orderNo, virtual: true,
      notice: vpay.NOTICE };
    req.idemTxnFinalize(outBody, 200); /* fix1299 入账+订单+幂等结果同事务 */
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return res.status(400).json({ msg: e.message }); }
  res.json(outBody);
});

/* ---------- 提现（31 轮补真实演示实现：走站内账本扣款并生成一条真实账单记录，不接任何真实渠道） ---------- */
router.post('/withdraw', requireWallet, idem, (req, res) => {
  // 纯虚拟口径：无提现到外部（旧演示提现扣款下线，余额不再凭空消失）
  /* fix1300 孤儿危险路由审查:保留 403 占位(requireWallet+幂等),尝试落审计,永不扣款 */
  try { require('../utils/vpay').audit('user:' + req.userId, 'wallet_withdraw_blocked', 'wallet', '', { ip: req.ip || '' }); } catch {}
  return res.status(403).json({ msg: '站内币不支持提现到外部，余额只能在站内使用', code: 'VIRTUAL_WITHDRAW_DISABLED', virtual: true, withdraw_enabled: false });
});

/* ---------- 转账（待收款，24 小时未收自动退回） ---------- */
router.post('/transfer', requireWallet, idem, ah(async (req, res) => {
  try { const rb = require('./ops3').restrictionBlock(req.userId, 'trade'); if (rb) return res.status(403).json({ msg: rb.kind === 'black' ? '账号已被封禁' : '账号已被限制交易' + (rb.reason ? '：' + rb.reason : ''), code: 'RESTRICTED' }); } catch {}
  const toId = V.validId(req.body.to);
  const amount = V.amountCents(req.body.amount_cents, 20000000);
  const note = V.cleanText(req.body.note, 60);
  if (!toId || toId === req.userId) return res.status(400).json({ msg: '收款人不正确' });
  if (!amount) return res.status(400).json({ msg: '金额不正确（需大于 0）' });
  /* (39) 人脸 step-up（服务端强制，不靠前端拦）：用户开了「转账人脸验证」且金额达到
     其自设门槛时，本笔必须二选一——绑定本笔要素的人脸票据（face_proof，改金额/换人/
     重放皆失效），或支付密码备用。两者都没给 → FACE_REQUIRED 让前端拉起扫脸。 */
  let viaBoundFace = false;
  if (String(req.body.face_proof || '')) {
    if (!require('./face').consumeTransferProof(String(req.body.face_proof), req.userId, toId, amount)) {
      return res.status(400).json({ msg: '人脸转账凭证无效或与收款人/金额不符，请重新扫脸', code: 'FACE_PROOF' });
    }
    viaBoundFace = true;
  }
  if (!viaBoundFace) {
    const eff = effectiveFaceThreshold(req.userId);
    if (tradeFaceEffective(req.userId) && eff.on && amount >= eff.cents && !String(req.body.payPassword || '')) { /* (v1.23.3) 交易人脸关则密码直转 */
      return res.status(400).json({ msg: `已开启转账人脸验证：单笔满 ¥${(eff.cents / 100).toFixed(2)} 建议先完成人脸验证（也可改用支付密码）`, code: 'FACE_REQUIRED', face_required: true, face_suggested: true, threshold_cents: eff.cents, threshold_source: eff.source });
    }
    const pw = await verifyPayAuthAsync(req.userId, amount, req, { allowExempt: false }); // 转账永不免密，扫脸凭证可替代支付密码
    /* 支付密码失败绝不能用 401：401 是登录失效的保留状态码，前端 api() 见 401 即按会话过期处理（登出），
       曾导致「输完支付密码却被当成未登录/登录失效」。全仓统一 400 + code:'PAY_PW'，未带 token 才由 auth 回 401。 */
    if (!pw.ok) return payAuthFail(res, pw);
  }
  /* (J) 已验支付密码的正常转账不计风控分（旧版 ≥¥1000 每次 +8，正常转账 10 笔即误冻钱包） */
  const target = db.prepare("SELECT id, is_ai FROM users WHERE id=? AND status='active'").get(toId);
  if (!target) return res.status(404).json({ msg: '对方不存在' });
  if (Number(target.is_ai) === 1) return res.status(400).json({ msg: 'AI 助手是系统联系人，不能向它转账' });
  /* 转账优惠：实付按折扣算且补贴封顶（每人/同对每日上限，防互转薅补贴），
     管理员每日限额按原额预检（debit 内部按实付再检一层，只会更严不会更松） */
  const bp = transferDiscountBp();
  let sub = transferSubsidy(req.userId, toId, amount, bp);
  let paid = sub.paid_cents;
  let discount = sub.subsidy_cents;
  if (discount > 0) {
    const u = db.prepare('SELECT admin_daily_limit_cents, role FROM users WHERE id=?').get(req.userId);
    const dailyLimit = u && !require('../utils/risk').isOwnerRow(u) ? normalizeAdminDailyLimit(u.admin_daily_limit_cents) : 0;
    if (dailyLimit > 0) {
      const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
      const other = db.prepare("SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents<0 AND type<>'transfer_out' AND created_at>=?").get(req.userId, dayStart.getTime()).s;
      const trOrig = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM transfers WHERE from_id=? AND created_at>=? AND status<>'refunded'").get(req.userId, dayStart.getTime()).s;
      if (other + trOrig + amount > dailyLimit) return res.status(400).json({ msg: `已达管理员设置的每日限额 ¥${(dailyLimit / 100).toFixed(2)}（今日已支出 ¥${((other + trOrig) / 100).toFixed(2)}，转账优惠按原额计入限额）` });
    }
  }
  /* (R7) 转账税：单笔分档累进、只税 >¥200 部分、付款方承担（utils/tax，tax_enabled=0 可关） */
  const taxMod = require('../utils/tax');
  const tax = taxMod.taxEnabled() ? taxMod.transferTax(amount) : { tax_cents: 0, rate_bp: 0 };
  const vpay = require('../utils/vpay');
  const fee = vpay.feeCalc('transfer', amount);
  let risk;
  try { risk = vpay.riskCheck(req.userId, amount, 'transfer'); }
  catch (e) { return res.status(e.status || 400).json({ msg: e.message, code: e.code || 'VPAY_RISK' }); }
  if (tax.tax_cents > 0 || fee.fee_cents > 0) {
    const bal = walletOf(req.userId).balance_cents;
    if (bal < paid + tax.tax_cents + fee.fee_cents) return res.status(400).json({ msg: `余额不足：转账实付 ¥${(paid / 100).toFixed(2)} + 税款 ¥${(tax.tax_cents / 100).toFixed(2)} + 手续费 ¥${(fee.fee_cents / 100).toFixed(2)}`, code: 'TAX_BALANCE' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    /* 事务内重算补贴额度（BEGIN IMMEDIATE 串行化，并发互转不能双双吃满额度）；
       服务端恒校验 实付 + 平台补贴 = 收款方入账原额，不等直接回滚拒绝。 */
    sub = transferSubsidy(req.userId, toId, amount, bp);
    paid = sub.paid_cents; discount = sub.subsidy_cents;
    if (paid + discount !== amount || paid < 1 || discount < 0) throw new Error('转账金额校验失败（实付+补贴≠入账），已拒绝');
    const order = vpay.createOrder({ user_id: req.userId, peer_id: toId, kind: 'transfer', channel: 'balance',
      amount_cents: amount, fee_cents: fee.fee_cents, tax_cents: tax.tax_cents, status: 'pending',
      ref_type: 'transfer', note: note || '转账（虚拟）', risk_flag: risk.flag });
    if (!debit(req.userId, paid, 'transfer_out', toId, order.order_no, note || '转账')) throw new Error(debitFailMsg(req.userId, paid, 'transfer_out'));
    if (fee.fee_cents > 0 && !debit(req.userId, fee.fee_cents, 'transfer_fee', toId, order.order_no, '转账手续费（虚拟）'))
      throw new Error(debitFailMsg(req.userId, fee.fee_cents, 'transfer_fee'));
    if (tax.tax_cents > 0) {
      if (!debit(req.userId, tax.tax_cents, 'tax_transfer', 0, order.order_no, `转账税（${(tax.rate_bp / 100).toFixed(0)}% 档）`)) throw new Error('税款扣除失败');
      taxMod.recordTax(req.userId, 'transfer', '', amount, tax.tax_cents, tax.rate_bp);
    }
    const info = db.prepare('INSERT INTO transfers(from_id, to_id, amount_cents, note, status, created_at, expires_at, paid_cents, discount_cents, fee_cents, vpay_order_no) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(req.userId, toId, amount, note, 'pending', now(), now() + 24 * 3600000, paid, discount, fee.fee_cents, order.order_no);
    const tid = Number(info.lastInsertRowid);
    db.prepare('UPDATE vpay_orders SET ref_id=? WHERE order_no=?').run(String(tid), order.order_no);
    // 收款方待入账：未收款前计入其 pending 三余额，收款时转可用，过期取消并退回发送方
    vpay.pendingIn(toId, amount, { ref: 'T' + tid, orderNo: order.order_no, note: '转账待收款（虚拟）', actor: 'user:' + req.userId });
    const content = JSON.stringify({ transferId: tid, amount_cents: amount, paid_cents: paid, discount_cents: discount, note, status: 'pending' });
    const m = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)')
      .run(req.userId, toId, 'transfer', content, now());
    const outBody = { ok: true, status: 'pending_claim', claim_required: true, recipient_pending_cents: amount, transferId: tid, messageId: Number(m.lastInsertRowid), balance_cents: walletOf(req.userId).balance_cents, paid_cents: paid, discount_cents: discount, discount_bp: bp, subsidy_cents: discount, subsidy_capped: sub.capped, subsidy_note: sub.capped ? `今日转账补贴额度已用满（每人每日上限 ¥${(sub.daily_cap_cents / 100).toFixed(2)}、同一好友每日上限 ¥${(sub.pair_daily_cap_cents / 100).toFixed(2)}），超出部分已按原额实付` : '', tax_cents: tax.tax_cents, tax_rate_bp: tax.rate_bp, fee_cents: fee.fee_cents, fee_bp: fee.fee_bp, order_no: order.order_no, virtual: true };
    req.idemTxnFinalize(outBody, 200); /* fix1299 扣款+待收+幂等结果同事务，提交后才推送 */
    db.exec('COMMIT');
    try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(toId, `收到一笔 ¥${(amount/100).toFixed(2)} 转账待收款，打开聊天点转账卡即可收款（24小时内有效）`, now()); } catch {}
    pushPrivate(req.userId, toId, Number(m.lastInsertRowid));
    res.json(outBody);
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
}));
/* 转账 24 小时过期巡检：无人打开也自动退回发送方 */
setInterval(() => {
  try {
    const rows = db.prepare("SELECT * FROM transfers WHERE status='pending' AND expires_at<? LIMIT 200").all(now());
    rows.forEach(t => { try { settleTransfer(t); } catch {} });
  } catch {}
}, 5 * 60e3).unref?.();
function settleTransfer(t) {
  if (t.status === 'pending' && t.expires_at < now()) {
    // (v1.16.0·①) 必须看 changes：旧版不看，巡检/详情/收款并发（或多进程）时
    // 状态已被别人改走仍照样退款，等于重复到账。状态推进与退款同一事务。
    return V.withTxn(db, () => {
      const upd = db.prepare("UPDATE transfers SET status='refunded' WHERE id=? AND status='pending'").run(t.id);
      if (!upd.changes) {
        const cur = db.prepare('SELECT status FROM transfers WHERE id=?').get(t.id);
        return cur ? cur.status : 'refunded';
      }
      // 退回只退发送方实付额（优惠部分本就没扣，不能凭空退全额）；旧数据 paid_cents 为 NULL 时按全额
      const vpay = require('../utils/vpay');
      const hold = vpay.holdByRef('T' + t.id, 'pending');
      if (hold) vpay.cancelPending(hold.id, { note: '转账过期，待入账取消（虚拟）' });
      credit(t.from_id, t.paid_cents != null ? t.paid_cents : t.amount_cents, 'transfer_refund', t.to_id, 'T' + t.id, '转账过期退回');
      if (t.fee_cents > 0) credit(t.from_id, t.fee_cents, 'transfer_fee_refund', t.to_id, t.vpay_order_no || ('T' + t.id), '转账过期退手续费（虚拟）');
      if (t.vpay_order_no) vpay.setOrderStatus(t.vpay_order_no, 'refunded', { refunded_cents: t.amount_cents, fee_refunded_cents: t.fee_cents || 0 });
      return 'refunded';
    });
  }
  return t.status;
}
router.get('/transfer/:id', requireWallet, (req, res) => {
  const t = db.prepare('SELECT * FROM transfers WHERE id=?').get(req.params.id);
  if (!t || (t.from_id !== req.userId && t.to_id !== req.userId)) return res.status(404).json({ msg: '转账不存在' });
  t.status = settleTransfer(t);
  const from = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(t.from_id);
  const to = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(t.to_id);
  res.json({ ...t, from_name: from && from.username, to_name: to && to.username, order_no: 'XC' + String(t.created_at) + t.id });
});
router.post('/transfer/:id/claim', requireWallet, (req, res) => {
  const t = db.prepare('SELECT * FROM transfers WHERE id=?').get(req.params.id);
  if (!t || t.to_id !== req.userId) return res.status(404).json({ msg: '转账不存在' });
  if (settleTransfer(t) !== 'pending') return res.status(400).json({ msg: '该转账已处理或已过期退回' });
  try {
    V.withTxn(db, () => {
      // (v1.16.0·①) 条件更新看 changes + 事务内复查过期：双击/多端并发收款只到账一次
      const cur = db.prepare('SELECT * FROM transfers WHERE id=?').get(t.id);
      if (!cur || cur.status !== 'pending' || cur.expires_at < now()) throw new Error('该转账已处理或已过期退回');
      const upd = db.prepare("UPDATE transfers SET status='claimed' WHERE id=? AND status='pending'").run(t.id);
      if (!upd.changes) throw new Error('该转账已处理或已过期退回');
      const vpay = require('../utils/vpay');
      const hold = vpay.holdByRef('T' + t.id, 'pending');
      if (hold) vpay.settlePending(hold.id, { creditType: 'transfer_in', peerId: cur.from_id, note: cur.note || '收款' });
      else {
        // 只有从未有过 hold 的存量转账才走 fallback；hold 已被后台 settled/cancelled 的不能再入账（防双倍到账）
        const anyHold = db.prepare("SELECT id FROM vpay_holds WHERE ref=? AND bucket='pending'").get('T' + t.id);
        if (anyHold) throw new Error('该转账待入账已被处理，不能重复收款');
        credit(req.userId, cur.amount_cents, 'transfer_in', cur.from_id, 'T' + t.id, cur.note || '收款');
      }
      if (cur.vpay_order_no) vpay.setOrderStatus(cur.vpay_order_no, 'settled');
    });
    res.json({ ok: true, balance_cents: walletOf(req.userId).balance_cents });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});

/* ---------- 红包 ---------- */
function splitLucky(total, count) {
  const parts = [];
  let rest = total, restN = count;
  for (let i = 0; i < count - 1; i++) {
    const max = Math.max(1, Math.floor((rest / restN) * 2));
    /* fix1302 红包拆分 crypto 随机（randomInt 无偏），不用可预测的 Math.random */
    const amt = 1 + crypto.randomInt(Math.min(max, rest - (restN - 1)));
    parts.push(amt); rest -= amt; restN--;
  }
  parts.push(rest);
  for (let i = parts.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [parts[i], parts[j]] = [parts[j], parts[i]]; }
  return parts;
}
router.post('/redpacket/send', requireWallet, idem, ah(async (req, res) => { // (v1.15) 与转账/提现同口径幂等，防双击/重试发两个红包扣两次
  const kind = req.body.chatKind === 'group' ? 'group' : 'private';
  const targetId = V.validId(req.body.targetId);
  const mode = req.body.mode === 'equal' ? 'equal' : 'lucky';
  const total = V.amountCents(req.body.total_cents, 20000000);
  let count = V.strictInt(req.body.count);
  if (count === null) count = 1;
  const blessing = V.cleanText(req.body.blessing, 30) || '恭喜发财，大吉大利';
  const cover = V.cleanText(req.body.cover, 40); // f26：位置红包封面（纯样式，不影响资金路径）
  if (!targetId) return res.status(400).json({ msg: '会话不正确' });
  if (kind === 'private') count = 1;
  if (count < 1 || count > 100) return res.status(400).json({ msg: '红包个数 1-100' });
  if (!total || total < count) return res.status(400).json({ msg: '总金额至少保证每人 0.01' });
  const pw = await verifyPayAuthAsync(req.userId, total, req, { allowExempt: false }); // 红包永不免密
  if (!pw.ok) return payAuthFail(res, pw); // 同转账：支付密码失败用 400+PAY_PW，禁止 401 撞登录失效
  if (kind === 'group') {
    const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(targetId, req.userId);
    if (!m) return res.status(403).json({ msg: '不是群成员' });
  } else { // (v1.15.2) 私聊红包校验接收者，防资金锁给不存在/AI/自己
    if (targetId === req.userId) return res.status(400).json({ msg: '不能给自己发私聊红包' });
    const t = db.prepare("SELECT id, is_ai FROM users WHERE id=? AND status='active'").get(targetId);
    if (!t || Number(t.is_ai) === 1) return res.status(400).json({ msg: '对方不存在或不可用' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!debit(req.userId, total, 'redpacket_out', targetId, '', blessing)) throw new Error(debitFailMsg(req.userId, total, 'redpacket_out'));
    const info = db.prepare(`INSERT INTO redpackets(sender_id, chat_kind, target_id, mode, total_cents, count, remaining_cents, remaining_count, blessing, status, created_at, expires_at, cover)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(req.userId, kind, targetId, mode, total, count, total, count, blessing, 'active', now(), now() + 24 * 3600000, cover);
    const pid = Number(info.lastInsertRowid);
    try { require('../utils/vpay').createOrder({ user_id: req.userId, peer_id: kind === 'private' ? targetId : 0,
      kind: 'redpacket', channel: 'balance', amount_cents: total, status: 'pending',
      ref_type: 'redpacket', ref_id: String(pid), note: blessing }); } catch {}
    const content = JSON.stringify({ packetId: pid, blessing, mode, total_cents: total, count, cover });
    let messageId;
    if (kind === 'private') {
      const m = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)')
        .run(req.userId, targetId, 'redpacket', content, now());
      messageId = Number(m.lastInsertRowid);
    } else {
      const m = db.prepare('INSERT INTO messages_group(group_id, from_id, type, content, mentions, created_at) VALUES (?,?,?,?,?,?)')
        .run(targetId, req.userId, 'redpacket', content, '[]', now());
      messageId = Number(m.lastInsertRowid);
    }
    const outBody = { ok: true, packetId: pid, messageId, balance_cents: walletOf(req.userId).balance_cents };
    req.idemTxnFinalize(outBody, 200); /* fix1299 扣款+建包+幂等结果同事务 */
    db.exec('COMMIT');
    if (kind === 'private') pushPrivate(req.userId, targetId, messageId);
    else pushGroup(req.userId, targetId, messageId);
    res.json(outBody);
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
}));
function settlePacket(p) {
  if (p.status === 'active' && p.expires_at < now()) {
    // 状态推进+退款同一事务，崩溃不丢钱
    return V.withTxn(db, () => {
      const cur = db.prepare('SELECT * FROM redpackets WHERE id=?').get(p.id);
      if (!cur || cur.status !== 'active') return cur ? cur.status : 'expired';
      const upd = db.prepare("UPDATE redpackets SET status='expired' WHERE id=? AND status='active'").run(p.id);
      if (upd.changes && cur.remaining_cents > 0) credit(cur.sender_id, cur.remaining_cents, 'redpacket_refund', 0, 'P' + p.id, '红包过期退回');
      if (upd.changes) try {
        const vpay = require('../utils/vpay');
        const o = db.prepare("SELECT order_no FROM vpay_orders WHERE ref_type='redpacket' AND ref_id=? ORDER BY id DESC LIMIT 1").get(String(p.id));
        if (o) vpay.setOrderStatus(o.order_no, cur.remaining_cents >= cur.total_cents ? 'refunded' : 'partially_refunded', { refunded_cents: cur.remaining_cents });
      } catch {}
      return 'expired';
    });
  }
  return p.status;
}
/* (32) 红包过期巡检：此前只有「打开红包时懒结算」，没人点开的红包永不退回。
   每 60 秒扫一遍到期未结的红包并退回剩余金额（真实定时巡检，与懒结算共用 settlePacket）。 */
function patrolExpiredPackets() {
  try {
    const rows = db.prepare("SELECT * FROM redpackets WHERE status='active' AND expires_at<? ORDER BY id ASC LIMIT 200").all(now());
    for (const p of rows) settlePacket(p);
    return rows.length;
  } catch { return 0; }
}
setInterval(patrolExpiredPackets, 60000).unref?.();
setTimeout(patrolExpiredPackets, 15000).unref?.();
router.get('/redpacket/:id', requireWallet, (req, res) => {
  const p = db.prepare('SELECT * FROM redpackets WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ msg: '红包不存在' });
  // 当事人校验（同转账详情）：仅发送者/领取者/私聊接收者/群成员可见详情，其他人一律 404 防枚举
  const isParty = p.sender_id === req.userId
    || (p.chat_kind === 'private' && p.target_id === req.userId)
    || (p.chat_kind === 'group' && !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(p.target_id, req.userId))
    || !!db.prepare('SELECT id FROM redpacket_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId);
  if (!isParty) return res.status(404).json({ msg: '红包不存在' });
  p.status = settlePacket(p);
  const sender = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(p.sender_id);
  const claims = db.prepare(`SELECT c.amount_cents, c.created_at, u.username, u.avatar FROM redpacket_claims c
    JOIN users u ON u.id=c.user_id WHERE c.packet_id=? ORDER BY c.id`).all(p.id);
  const myClaim = db.prepare('SELECT amount_cents FROM redpacket_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId);
  const out = { ...p, sender_name: sender && sender.username, sender_avatar: sender && sender.avatar, claims, my_claim: myClaim ? myClaim.amount_cents : null,
    claimed_cents: claims.reduce((s, c) => s + c.amount_cents, 0) };
  /* (32) 群红包未领取名单：仅发送者/群成员可见（详情页「未领取」标记），上限 100 人 + 总数 */
  if (p.chat_kind === 'group') {
    const isSender = p.sender_id === req.userId;
    const isMember = !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(p.target_id, req.userId);
    if (isSender || isMember) {
      const claimedIds = new Set(db.prepare('SELECT user_id FROM redpacket_claims WHERE packet_id=?').all(p.id).map(r => r.user_id));
      const members = db.prepare(`SELECT u.id, u.username, u.avatar FROM group_members gm JOIN users u ON u.id=gm.user_id
        WHERE gm.group_id=? AND gm.user_id!=? ORDER BY gm.id`).all(p.target_id, p.sender_id);
      const unclaimed = members.filter(m => !claimedIds.has(m.id));
      out.unclaimed_count = unclaimed.length;
      out.unclaimed = unclaimed.slice(0, 100).map(m => ({ username: m.username, avatar: m.avatar }));
    }
  }
  res.json(out);
});
/* (32) 红包记录：dir=sent|got，range=today|7d|month；列表点进详情用 packet_id */
router.get('/redpacket/records/list', requireWallet, (req, res) => {
  const dir = req.query.dir === 'got' ? 'got' : 'sent';
  const range = ['today', '7d', 'month'].includes(req.query.range) ? req.query.range : '7d';
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const since = range === 'today' ? d0.getTime() : range === 'month' ? new Date(d0.getFullYear(), d0.getMonth(), 1).getTime() : Date.now() - 7 * 86400000;
  if (dir === 'sent') {
    const rows = db.prepare(`SELECT p.*, (SELECT COALESCE(SUM(amount_cents),0) FROM redpacket_claims WHERE packet_id=p.id) AS claimed_cents,
      (SELECT COUNT(*) FROM redpacket_claims WHERE packet_id=p.id) AS claimed_count
      FROM redpackets p WHERE p.sender_id=? AND p.created_at>=? ORDER BY p.id DESC LIMIT 100`).all(req.userId, since);
    rows.forEach(p => { const st = settlePacket(p); if (st !== p.status) { const fresh = db.prepare('SELECT * FROM redpackets WHERE id=?').get(p.id); Object.assign(p, fresh, { status: st }); } });
    return res.json({ ok: true, dir, range, list: rows });
  }
  const rows = db.prepare(`SELECT c.packet_id, c.amount_cents, c.created_at, p.blessing, p.mode, p.total_cents, p.count, p.status,
    u.username AS sender_name, u.avatar AS sender_avatar
    FROM redpacket_claims c JOIN redpackets p ON p.id=c.packet_id JOIN users u ON u.id=p.sender_id
    WHERE c.user_id=? AND c.created_at>=? ORDER BY c.id DESC LIMIT 100`).all(req.userId, since);
  res.json({ ok: true, dir, range, list: rows });
});
router.post('/redpacket/:id/claim', requireWallet, (req, res) => {
  const p = db.prepare('SELECT * FROM redpackets WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ msg: '红包不存在' });
  if (p.chat_kind === 'private' && p.target_id !== req.userId && p.sender_id !== req.userId) return res.status(403).json({ msg: '这不是发给你的红包' });
  if (p.chat_kind === 'private' && p.sender_id === req.userId) return res.status(400).json({ msg: '不能领自己发的私聊红包' });
  if (p.chat_kind === 'group') {
    const m = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(p.target_id, req.userId);
    if (!m) return res.status(403).json({ msg: '不是群成员' });
  }
  if (settlePacket(p) !== 'active') return res.status(400).json({ msg: '红包已过期，余额已退回发包人' });
  const already = db.prepare('SELECT id FROM redpacket_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId);
  if (already) return res.status(400).json({ msg: '你已经领过这个红包了' });
  try {
    /* (v1.16.0·①) 事务内全复查：状态/过期/已领/剩余都在锁内重读，条件扣减看 changes。
       旧版只在事务外查已领与状态、事务内无条件扣减，多端并发/过期巡检竞态下
       可重复领、领已过期已退款的红包（超发）。UNIQUE(packet_id,user_id) 是最后一道。 */
    const out = V.withTxn(db, () => {
      const cur = db.prepare('SELECT * FROM redpackets WHERE id=?').get(p.id);
      if (!cur || cur.status !== 'active' || cur.expires_at < now()) throw new Error('红包已过期，余额已退回发包人');
      if (cur.remaining_count <= 0 || cur.remaining_cents <= 0) throw new Error('红包已抢完');
      if (db.prepare('SELECT id FROM redpacket_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId)) throw new Error('你已经领过这个红包了');
      let amt;
      if (cur.remaining_count === 1) amt = cur.remaining_cents;
      else if (cur.mode === 'equal') amt = Math.floor(cur.remaining_cents / cur.remaining_count);
      else amt = splitLucky(cur.remaining_cents, cur.remaining_count)[0];
      amt = Math.max(1, Math.min(amt, cur.remaining_cents - (cur.remaining_count - 1)));
      const upd = db.prepare(`UPDATE redpackets SET remaining_cents = remaining_cents - ?, remaining_count = remaining_count - 1
        WHERE id=? AND status='active' AND remaining_count>0 AND remaining_cents>=?`).run(amt, p.id, amt);
      if (!upd.changes) throw new Error('红包已抢完');
      db.prepare('INSERT INTO redpacket_claims(packet_id, user_id, amount_cents, created_at) VALUES (?,?,?,?)').run(p.id, req.userId, amt, now());
      credit(req.userId, amt, 'redpacket_in', cur.sender_id, 'P' + p.id, cur.blessing);
      const left = db.prepare('SELECT remaining_count FROM redpackets WHERE id=?').get(p.id).remaining_count;
      if (left === 0) db.prepare("UPDATE redpackets SET status='finished' WHERE id=? AND status='active'").run(p.id);
      return { amt, left };
    });
    res.json({ ok: true, amount_cents: out.amt, finished: out.left === 0, balance_cents: walletOf(req.userId).balance_cents });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});

module.exports = router;
module.exports.walletOf = walletOf;
module.exports.patrolExpiredPackets = patrolExpiredPackets;
module.exports.credit = credit;
module.exports.debit = debit;
module.exports.debitBlockReason = debitBlockReason;
module.exports.debitFailMsg = debitFailMsg;
module.exports.clearPayFailMem = uid => payFailMem.delete(Number(uid)); /* fix1288 后台解锁/重置时清内存锁定 */
module.exports.checkPayPw = checkPayPw;
module.exports.checkPayPwAsync = checkPayPwAsync;
module.exports.verifyPayAuth = verifyPayAuth;
module.exports.verifyPayAuthAsync = verifyPayAuthAsync;
module.exports.payAuthFail = payAuthFail;
module.exports.payNoPwMaxCents = payNoPwMaxCents;
module.exports.payFaceThreshold = payFaceThreshold;
module.exports.payFaceThresholdCents = payFaceThresholdCents;
module.exports.effectiveFaceThreshold = effectiveFaceThreshold;
module.exports.adminTradeFaceOn = adminTradeFaceOn;
module.exports.tradeFaceEffective = tradeFaceEffective;
module.exports.faceTransferCfg = faceTransferCfg;
module.exports.payAuthTier = payAuthTier;
module.exports.PAY_NO_PW_MAX_CAP_CENTS = PAY_NO_PW_MAX_CAP_CENTS;
module.exports.PAY_FACE_THRESHOLD_DEFAULT_CENTS = PAY_FACE_THRESHOLD_DEFAULT_CENTS;
module.exports.PAY_FACE_THRESHOLD_MAX_CENTS = PAY_FACE_THRESHOLD_MAX_CENTS;
module.exports.idemMiddleware = idem;
module.exports.txn = txn;
module.exports.validWalletAmount = validWalletAmount;
module.exports.ADMIN_DAILY_LIMIT_MAX_CENTS = ADMIN_DAILY_LIMIT_MAX_CENTS;
module.exports.normalizeAdminDailyLimit = normalizeAdminDailyLimit;
module.exports.transferSubsidyCaps = transferSubsidyCaps;
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
