/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 新功能 +10：每日一句/快捷回复/聊天背景云同步/勿扰时段/登录设备/个人屏蔽词/评论点赞/红包手气最佳/群在线人数/公告已读
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { pwOrFace } = require('./features46'); // (38·AC1) 手动购买服务端强制验密：无支付密码/扫脸票据一律拒付
const { idemMiddleware } = require('../utils/idempotency1289');
const router = express.Router();
router.use(auth);
db.exec(`CREATE TABLE IF NOT EXISTS quick_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comment_likes2 (
  comment_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS ann_acks (
  user_id INTEGER NOT NULL, ann_key TEXT NOT NULL, PRIMARY KEY(user_id, ann_key)
);`);
try { db.prepare("ALTER TABLE users ADD COLUMN chat_bg TEXT DEFAULT ''").run(); } catch {}
try { db.prepare("ALTER TABLE users ADD COLUMN dnd TEXT DEFAULT ''").run(); } catch {}
try { db.prepare("ALTER TABLE users ADD COLUMN block_words TEXT DEFAULT ''").run(); } catch {}
const QUOTES = ['把日子过成想要的样子，是成年人最大的体面。', '慢慢来，比较快。', '今天也要好好吃饭，好好睡觉。', '所有失去的，都会以另一种方式归来。', '心有山海，静而不争。', '愿你眼里有光，心里有爱。', '把平凡的日子，过成值得纪念的时光。', '不赶什么浪潮，也不搭什么船，我有自己的海。', '生活明朗，万物可爱。', '慢慢理解世界，慢慢更新自己。'];
router.get('/quote', (req, res) => {
  const day = Math.floor(Date.now() / 86400000);
  res.json({ quote: QUOTES[day % QUOTES.length], date: new Date().toISOString().slice(0, 10) });
});
router.get('/quick-replies', (req, res) => res.json(db.prepare('SELECT * FROM quick_replies WHERE user_id=? ORDER BY id').all(req.userId)));
router.post('/quick-replies', (req, res) => {
  const text = String(req.body.text || '').slice(0, 200);
  if (!text) return res.status(400).json({ msg: '内容不能为空' });
  const c = db.prepare('SELECT COUNT(*) c FROM quick_replies WHERE user_id=?').get(req.userId).c;
  if (c >= 20) return res.status(400).json({ msg: '最多 20 条快捷回复' });
  const info = db.prepare('INSERT INTO quick_replies(user_id, text, created_at) VALUES (?,?,?)').run(req.userId, text, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/quick-replies/:id', (req, res) => { db.prepare('DELETE FROM quick_replies WHERE id=? AND user_id=?').run(req.params.id, req.userId); res.json({ ok: true }); });
router.post('/chat-bg', (req, res) => { db.prepare('UPDATE users SET chat_bg=? WHERE id=?').run(String(req.body.bg || '').slice(0, 300), req.userId); res.json({ ok: true }); });
router.get('/chat-bg', (req, res) => { const u = db.prepare('SELECT chat_bg FROM users WHERE id=?').get(req.userId); res.json({ bg: (u && u.chat_bg) || '' }); });
router.post('/dnd', (req, res) => {
  const dnd = req.body.on ? `${Number(req.body.from) || 23}-${Number(req.body.to) || 7}` : '';
  db.prepare('UPDATE users SET dnd=? WHERE id=?').run(dnd, req.userId);
  res.json({ ok: true, dnd });
});
router.get('/devices', (req, res) => {
  res.json(db.prepare('SELECT ip, created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 10').all(req.userId));
});
router.post('/block-words', (req, res) => { db.prepare('UPDATE users SET block_words=? WHERE id=?').run(String(req.body.words || '').slice(0, 500), req.userId); res.json({ ok: true }); });
router.get('/block-words', (req, res) => { const u = db.prepare('SELECT block_words FROM users WHERE id=?').get(req.userId); res.json({ words: (u && u.block_words) || '' }); });
router.post('/comments/:id/like', (req, res) => {
  const cid = Number(req.params.id);
  const exist = db.prepare('SELECT comment_id FROM comment_likes2 WHERE comment_id=? AND user_id=?').get(cid, req.userId);
  if (exist) { db.prepare('DELETE FROM comment_likes2 WHERE comment_id=? AND user_id=?').run(cid, req.userId); return res.json({ liked: false }); }
  db.prepare('INSERT INTO comment_likes2(comment_id, user_id) VALUES (?,?)').run(cid, req.userId);
  res.json({ liked: true });
});
router.get('/redpacket/:id/best', (req, res) => {
  /* (v1.17.4) IDOR 修复：仅发送者/私聊接收者/群成员/已领取者可见，非当事人一律 404 防枚举（同 wallet 红包详情口径） */
  const p = db.prepare('SELECT * FROM redpackets WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ msg: '红包不存在' });
  const isParty = p.sender_id === req.userId
    || (p.chat_kind === 'private' && p.target_id === req.userId)
    || (p.chat_kind === 'group' && !!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(p.target_id, req.userId))
    || !!db.prepare('SELECT id FROM redpacket_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId);
  if (!isParty) return res.status(404).json({ msg: '红包不存在' });
  const claims = db.prepare('SELECT c.*, u.username FROM redpacket_claims c JOIN users u ON u.id=c.user_id WHERE c.packet_id=? ORDER BY c.amount_cents DESC').all(req.params.id);
  res.json({ best: claims[0] || null, claims });
});
router.get('/groups/:id/online', (req, res) => {
  const { onlineMap } = require('../utils/online');
  const members = db.prepare('SELECT user_id FROM group_members WHERE group_id=?').all(req.params.id);
  const online = members.filter(m => onlineMap.has(m.user_id)).length;
  res.json({ total: members.length, online });
});
router.post('/ann-ack', (req, res) => {
  db.prepare('INSERT OR IGNORE INTO ann_acks(user_id, ann_key) VALUES (?,?)').run(req.userId, String(req.body.key || '').slice(0, 100));
  res.json({ ok: true });
});
// ---- 幸运转盘（入口在彩蛋页内） (13) 重构：10 档全站统一概率公示 + 保底 + 连抽 + 次数兑换/任务 ----
db.exec(`CREATE TABLE IF NOT EXISTS wheel_spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, day TEXT NOT NULL, free INTEGER NOT NULL DEFAULT 0, prize TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wheel_bonus (
  user_id INTEGER PRIMARY KEY, spins INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS wheel_task_claims (
  user_id INTEGER NOT NULL, day TEXT NOT NULL, PRIMARY KEY(user_id, day)
);
CREATE TABLE IF NOT EXISTS live_points (
  user_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);`);
const growth = require('../utils/growth');
/* 概率全站统一、前端公示，不做任何按人暗箱（红线）。big=大奖档（参与保底判定）。
 * 奖表与奶蛙转盘共用付费价，统一存 utils/wheel-shared 并按返奖率护栏 30%–85% 回算：
 * 现金档 ¥10/¥20/¥100，含保底现金期望约 ¥6.34，付费 ¥10/次返奖率约 63.4%。 */
const ws = require('../utils/wheel-shared'); ws.init(); // (v1.14.2) wheel_spins 建好后补 points_cost 列
const WHEEL_PRIZES = ws.LUCKY_WHEEL_PRIZES;
const WHEEL_TOTAL = WHEEL_PRIZES.reduce((s, p) => s + p.w, 0);
const WHEEL_COST = 200;      // 已弃用：(v1.14.4) 付费抽扣抽奖账户，单价见 wheel-shared paid_price_cents
const WHEEL_PITY = ws.LUCKY_WHEEL_PITY; // 保底：连续 30 次未出大奖，第 30 次必出大奖
const BIG_LABELS = WHEEL_PRIZES.filter(p => p.big).map(p => p.label);
function wheelDay() { return ws.dayStr(); } // (v1.14.2) 与奶蛙转盘统一北京时间
function wheelFreeLeft(uid) { return ws.freeLeft(uid); } // (v1.14.2) 双转盘共享每日免费次数（默认10）
function wheelBonus(uid) {
  const r = db.prepare('SELECT spins FROM wheel_bonus WHERE user_id=?').get(uid);
  return r ? r.spins : 0;
}
function wheelAddBonus(uid, n) {
  db.prepare('INSERT INTO wheel_bonus(user_id, spins) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET spins=spins+excluded.spins').run(uid, n);
}
function wheelMissCount(uid) {
  const rows = db.prepare('SELECT prize FROM wheel_spins WHERE user_id=? ORDER BY id DESC LIMIT ?').all(uid, WHEEL_PITY + 1);
  let n = 0;
  for (const r of rows) { if (BIG_LABELS.includes(r.prize)) break; n++; }
  return n;
}
function wheelTaskAvailable(uid) {
  const day = wheelDay();
  const ci = db.prepare('SELECT id FROM checkins WHERE user_id=? AND checkin_date=?').get(uid, day);
  if (!ci) return false;
  return !db.prepare('SELECT user_id FROM wheel_task_claims WHERE user_id=? AND day=?').get(uid, day);
}
function wheelState(uid) {
  const wallet = require('./wallet');
  const miss = wheelMissCount(uid);
  return {
    prizes: WHEEL_PRIZES.map(p => ({ label: p.label, pct: +(p.w / WHEEL_TOTAL * 100).toFixed(2), big: !!p.big })),
    free_left: wheelFreeLeft(uid),
    bonus_spins: wheelBonus(uid),
    cost_cents: ws.config().paid_price_cents,
    ...ws.stateOut(uid),
    balance_cents: wallet.walletOf(uid).balance_cents,
    miss_count: miss,
    pity_n: WHEEL_PITY,
    pity_left: Math.max(0, WHEEL_PITY - miss),
    task_available: wheelTaskAvailable(uid),
    paid_return_rate: ws.luckyReturnRate(ws.config().paid_price_cents), // 含保底现金返奖率（护栏 30%–85%）
  };
}
function wheelDrawIdx(uid) {
  /* 保底：已连续 (PITY-1) 次未出大奖 → 本次只在大奖档内按原权重抽（概率规则仍公示） */
  if (wheelMissCount(uid) >= WHEEL_PITY - 1) {
    const bigs = WHEEL_PRIZES.map((p, i) => [p, i]).filter(([p]) => p.big);
    const bt = bigs.reduce((s, [p]) => s + p.w, 0);
    let r = Math.random() * bt;
    for (const [p, i] of bigs) { r -= p.w; if (r <= 0) return i; }
    return bigs[bigs.length - 1][1];
  }
  let r = Math.random() * WHEEL_TOTAL;
  for (let i = 0; i < WHEEL_PRIZES.length; i++) { r -= WHEEL_PRIZES[i].w; if (r <= 0) return i; }
  return WHEEL_PRIZES.length - 1;
}
function wheelApplyPrize(uid, prize) {
  /* (v1.14.2) 中奖进奖品仓库未领取，领取/兑换码核销时才发放 */
  const pw = require('../utils/prize-warehouse');
  if (prize.cents) return pw.addPrize(uid, { source: 'lucky_wheel', label: prize.label, reward_type: 'coins', amount: prize.cents, defer: true });
  if (prize.points) return pw.addPrize(uid, { source: 'lucky_wheel', label: prize.label, reward_type: 'points', amount: prize.points, defer: true });
  if (prize.growth) return pw.addPrize(uid, { source: 'lucky_wheel', label: prize.label, reward_type: 'growth', amount: prize.growth, defer: true });
  if (prize.vip) return pw.addPrize(uid, { source: 'lucky_wheel', label: prize.label, reward_type: 'vip_days', amount: prize.vip, defer: true });
  if (prize.svip) return pw.addPrize(uid, { source: 'lucky_wheel', label: prize.label, reward_type: 'svip_days', amount: prize.svip, defer: true });
  return 0;
}
function wheelSpinOnce(uid, payMode) {
  const wallet = require('./wallet');
  /* (v1.14.4) 付费抽扣抽奖账户（默认¥10/次，秒扣不用再输密码）：条件扣减失败绝不发奖 */
  const paidCents = payMode === 'paid' ? ws.config().paid_price_cents : 0;
  if (payMode === 'paid' && !(paidCents > 0)) { const e = new Error('付费抽奖价格未配置（须大于 0），已暂停付费抽'); e.code2 = 'PAID_PRICE_INVALID'; throw e; }
  if (payMode === 'paid' && !ws.debitAccount(uid, paidCents, 'spin', 'wheel_spin', '幸运转盘付费抽奖')) {
    const e = new Error('抽奖账户余额不足：付费抽奖 ¥' + (paidCents / 100) + '/次，当前余额 ¥' + (ws.accountOf(uid) / 100).toFixed(2) + '，先充值抽奖账户');
    e.code2 = 'WHEEL_ACCOUNT_NOT_ENOUGH'; throw e;
  }
  if (payMode === 'bonus') wheelAddBonus(uid, -1);
  const idx = wheelDrawIdx(uid);
  const prize = WHEEL_PRIZES[idx];
  db.prepare('INSERT INTO wheel_spins(user_id, day, free, prize, points_cost, cost_cents, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(uid, wheelDay(), payMode === 'free' ? 1 : 0, prize.label, 0, paidCents, Date.now());
  const warehouseId = wheelApplyPrize(uid, prize);
  return { idx, prize: prize.label, pay: payMode, cost_cents: paidCents, warehouse_id: warehouseId, warehouse: !!warehouseId };
}
router.get('/wheel/info', (req, res) => res.json(wheelState(req.userId)));
router.post('/wheel/spin', idemMiddleware('wheel:spin'), (req, res) => {
  try {
    /* (v1.17.4) count 显式校验：负数/0/超大/非整数一律 400，不钳制误扣（未传默认 1） */
    const rawCount = req.body && req.body.count;
    const count = rawCount === undefined || rawCount === null ? 1 : Number(rawCount);
    if (!Number.isInteger(count) || count < 1 || count > 10) return res.status(400).json({ msg: '抽奖次数须为 1–10 的整数', code2: 'COUNT_INVALID' });
    const wallet = require('./wallet');
    const cfg = ws.config();
    let freeLeft = wheelFreeLeft(req.userId);
    let bonus = wheelBonus(req.userId);
    const paidNeeded = Math.max(0, count - freeLeft - bonus);
    /* (v1.14.4) 免费用完不锁定：付费抽从抽奖账户秒扣（默认¥10/次），不用再输密码；
       余额不足明示充值。pay_confirm 为前端明确点击付费抽的确认标记。 */
    if (paidNeeded > 0) {
      if (!(cfg.paid_price_cents > 0)) return res.status(400).json({ msg: '付费抽奖价格未配置（须大于 0），已暂停付费抽', code2: 'PAID_PRICE_INVALID', ...ws.stateOut(req.userId) });
      if (!cfg.paid_enabled) return res.status(400).json({ msg: '今日免费抽奖次数已用完（每日 ' + cfg.daily_limit + ' 次，两个转盘共享），付费抽奖暂未开启，明天再来', code2: 'FREE_USED_UP', ...ws.stateOut(req.userId) });
      /* 返奖率护栏（运行时兜底）：存量/直改 DB 的付费价使返奖率超 30%–85% 时暂停付费抽，免费次数不受影响 */
      try { ws.rtpGuard.assertReturnRate('幸运转盘付费抽', ws.luckyReturnRate(cfg.paid_price_cents)); }
      catch (e) { return res.status(400).json({ msg: '付费抽奖暂停：当前单次价 ¥' + (cfg.paid_price_cents / 100).toFixed(2) + ' 回算返奖率 ' + ws.rtpGuard.pct(e.return_rate) + '，超出 30%–85% 护栏，请联系站长在后台调整单次价（免费次数可继续用）', code2: 'RTP_OUT_OF_RANGE', return_rate: e.return_rate, ...ws.stateOut(req.userId) }); }
      if (cfg.paid_daily_limit > 0 && ws.paidUsedToday(req.userId) + paidNeeded > cfg.paid_daily_limit) {
        return res.status(400).json({ msg: '今日付费抽奖次数已达上限（每日 ' + cfg.paid_daily_limit + ' 次），明天再来', code2: 'PAID_LIMIT', ...ws.stateOut(req.userId) });
      }
      if (!(req.body && req.body.pay_confirm)) {
        return res.status(400).json({ msg: '今日免费次数已用完（每日 ' + cfg.daily_limit + ' 次，两个转盘共享），本次付费 ' + paidNeeded + ' 次，从抽奖账户扣 ¥' + (paidNeeded * cfg.paid_price_cents / 100), code2: 'NEED_PAID_CONFIRM', need_paid_confirm: true, paid_needed: paidNeeded, ...ws.stateOut(req.userId) });
      }
      if (ws.accountOf(req.userId) < paidNeeded * cfg.paid_price_cents) {
        return res.status(400).json({ msg: `抽奖账户余额不足：本次付费 ${paidNeeded} 次需 ¥${(paidNeeded * cfg.paid_price_cents / 100).toFixed(2)}，当前余额 ¥${(ws.accountOf(req.userId) / 100).toFixed(2)}，先充值抽奖账户`, code2: 'WHEEL_ACCOUNT_NOT_ENOUGH', need_recharge: true, ...ws.stateOut(req.userId) });
      }
    }
    const results = [];
    // 整批同一事务：扣抽奖账户/发奖/落记录/幂等结果(fix1300)任一步失败全回滚
    let outBody;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (let i = 0; i < count; i++) {
        let mode = 'paid';
        if (freeLeft > 0) { mode = 'free'; freeLeft--; }
        else if (bonus > 0) { mode = 'bonus'; bonus--; }
        results.push(wheelSpinOnce(req.userId, mode));
      }
      outBody = { ok: true, idx: results[0].idx, prize: results[0].prize, free: results[0].pay === 'free', results, ...wheelState(req.userId) };
      req.idemTxnFinalize(outBody, 200); /* fix1300 扣款+发奖+幂等结果同事务 */
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    res.json(outBody);
  } catch (e) { res.status(400).json({ msg: e.message }); }
});
/* (v1.14.4) 抽奖账户：余额/流水/充值（钱包→抽奖账户，验支付密码，金额自定）/
 * 提现（抽奖账户→钱包，验密码）。付费抽从账户秒扣不用再输密码。幂等防重复动钱。 */
function wheelAccountOut(uid) {
  const wallet = require('./wallet');
  return { ok: true, wheel_account_cents: ws.accountOf(uid), wallet_balance_cents: wallet.walletOf(uid).balance_cents,
    paid_price_cents: ws.config().paid_price_cents, ...ws.stateOut(uid) };
}
router.get('/wheel/account', (req, res) => res.json(wheelAccountOut(req.userId)));
router.get('/wheel/account/ledger', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1') || 1);
  const size = Math.min(50, Math.max(1, parseInt(req.query.size || '20') || 20));
  const total = db.prepare('SELECT COUNT(*) c FROM wheel_account_txns WHERE user_id=?').get(req.userId).c;
  const list = db.prepare('SELECT id, type, delta_cents, balance_after_cents, ref, note, created_at FROM wheel_account_txns WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(req.userId, size, (page - 1) * size);
  res.json({ ok: true, total, page, size, list, ...wheelAccountOut(req.userId) });
});
function wheelAccountMove(req, res, dir) { // dir: deposit 钱包→账户 / withdraw 账户→钱包
  try {
    const wallet = require('./wallet');
    const amount = Math.floor(Number((req.body || {}).amount_cents) || 0);
    if (!Number.isInteger(amount) || amount < 100 || amount > 10000000) {
      return res.status(400).json({ msg: '金额不正确：单次 ¥1–¥100000', code2: 'AMOUNT_INVALID' });
    }
    const idemKey = String((req.body || {}).idem_key || req.headers['idempotency-key'] || '').slice(0, 128) || null;
    const replay = ws.accountIdemReplay(req.userId, idemKey, { type: dir, delta_cents: dir === 'deposit' ? amount : -amount });
    if (replay) { req.idemTxnFinalize(replay, 200); return res.json(replay); }
    if (dir === 'withdraw' && ws.accountOf(req.userId) < amount) {
      return res.status(400).json({ msg: '抽奖账户余额不足：当前 ¥' + (ws.accountOf(req.userId) / 100).toFixed(2), code2: 'WHEEL_ACCOUNT_NOT_ENOUGH', ...wheelAccountOut(req.userId) });
    }
    /* 充值/提现都验支付密码（扫脸凭证可替代），永不免密 */
    const pw = wallet.verifyPayAuth(req.userId, amount, req, { allowExempt: false });
    if (!pw.ok) return wallet.payAuthFail(res, pw);
    let out;
    db.exec('BEGIN IMMEDIATE');
    try {
      const again = ws.accountIdemReplay(req.userId, idemKey, { type: dir, delta_cents: dir === 'deposit' ? amount : -amount });
      if (again) { req.idemTxnFinalize(again, 200); db.exec('COMMIT'); return res.json(again); }
      if (dir === 'deposit') {
        if (!wallet.debit(req.userId, amount, 'wheel_account_deposit', 0, '', '充值抽奖账户（钱包→抽奖账户）')) {
          throw new Error(wallet.debitFailMsg(req.userId, amount, 'wheel_account_deposit'));
        }
        const bal = ws.accountOf(req.userId) + amount;
        out = { ok: true, amount_cents: amount, wheel_account_cents: bal, wallet_balance_cents: wallet.walletOf(req.userId).balance_cents };
        ws.creditAccount(req.userId, amount, 'deposit', 'wheel_account', '充值抽奖账户（已验支付密码）', idemKey, out);
      } else {
        if (!ws.debitAccount(req.userId, amount, 'withdraw', 'wheel_account', '抽奖账户提现回钱包（已验支付密码）', idemKey)) {
          throw new Error('抽奖账户余额不足');
        }
        wallet.credit(req.userId, amount, 'wheel_account_withdraw', 0, '', '抽奖账户提现回钱包');
        out = { ok: true, amount_cents: amount, wheel_account_cents: ws.accountOf(req.userId), wallet_balance_cents: wallet.walletOf(req.userId).balance_cents };
        // 补写幂等结果（流水行已由 debitAccount 落，更新 result_json 供重放）
        if (idemKey) db.prepare('UPDATE wheel_account_txns SET result_json=? WHERE user_id=? AND idem_key=?').run(JSON.stringify(out), req.userId, idemKey);
      }
      out = { ...out, ...wheelAccountOut(req.userId) };
      req.idemTxnFinalize(out, 200); /* fix1300 划转+幂等结果同事务,不再靠 res.json 补写 */
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    res.json(out);
  } catch (e) { res.status(400).json({ msg: e.message }); }
}
router.post('/wheel/account/deposit', idemMiddleware('wheel:account-deposit'), (req, res) => wheelAccountMove(req, res, 'deposit'));
router.post('/wheel/account/withdraw', idemMiddleware('wheel:account-withdraw'), (req, res) => wheelAccountMove(req, res, 'withdraw'));
/* 存量次数兑换：从抽奖账户扣单次价兑 1 次（秒扣不用再输密码） */
router.post('/wheel/exchange', idemMiddleware('wheel:exchange'), (req, res) => {
  try {
    const rawCount = req.body && req.body.count;
    const count = rawCount === undefined || rawCount === null ? 1 : Number(rawCount);
    if (!Number.isInteger(count) || count < 1 || count > 50) return res.status(400).json({ msg: '兑换次数须为 1–50 的整数', code2: 'COUNT_INVALID' });
    const cfg = ws.config();
    /* 0 元无限兑换封堵：单次价<=0 或付费抽未开启时禁止兑换次数 */
    if (!cfg.paid_enabled) return res.status(400).json({ msg: '付费抽奖暂未开启，不能兑换次数', code2: 'FREE_USED_UP', ...ws.stateOut(req.userId) });
    if (!(cfg.paid_price_cents > 0)) return res.status(400).json({ msg: '付费抽奖价格未配置（须大于 0），已暂停兑换次数', code2: 'PAID_PRICE_INVALID', ...ws.stateOut(req.userId) });
    try { ws.rtpGuard.assertReturnRate('幸运转盘付费抽', ws.luckyReturnRate(cfg.paid_price_cents)); }
    catch (e) { return res.status(400).json({ msg: '兑换次数暂停：当前单次价回算返奖率 ' + ws.rtpGuard.pct(e.return_rate) + '，超出 30%–85% 护栏，请联系站长调整单次价', code2: 'RTP_OUT_OF_RANGE', return_rate: e.return_rate, ...ws.stateOut(req.userId) }); }
    const total = count * cfg.paid_price_cents;
    if (!(total > 0)) return res.status(400).json({ msg: '兑换金额不合法', code2: 'PAID_PRICE_INVALID' });
    if (ws.accountOf(req.userId) < total) return res.status(400).json({ msg: '抽奖账户余额不足：兑 ' + count + ' 次需 ¥' + (total / 100).toFixed(2) + '，当前 ¥' + (ws.accountOf(req.userId) / 100).toFixed(2) + '，先充值抽奖账户', code2: 'WHEEL_ACCOUNT_NOT_ENOUGH', need_recharge: true, ...ws.stateOut(req.userId) });
    let outBody;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!ws.debitAccount(req.userId, total, 'exchange', 'wheel_exchange', '兑换转盘次数 ×' + count)) throw new Error('抽奖账户余额不足，先充值抽奖账户');
      wheelAddBonus(req.userId, count);
      outBody = { ok: true, ...wheelState(req.userId) };
      req.idemTxnFinalize(outBody, 200); /* fix1300 扣账户+加次数+幂等结果同事务 */
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    res.json(outBody);
  } catch (e) { res.status(400).json({ msg: e.message }); }
});
/* 每日任务：今日已签到 → 领 1 次免费抽（每天限 1 次） */
router.post('/wheel/task-claim', (req, res) => {
  if (!wheelTaskAvailable(req.userId)) return res.status(400).json({ msg: '今日任务未完成或已领取（先去签到再来领）' });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO wheel_task_claims(user_id, day) VALUES (?,?)').run(req.userId, wheelDay());
    wheelAddBonus(req.userId, 1);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(400).json({ msg: '今日任务奖励已领取' }); }
  res.json({ ok: true, ...wheelState(req.userId) });
});
/* 中奖记录：我的最近 30 条 + 全站大奖播报 */
router.get('/wheel/history', (req, res) => {
  const mine = db.prepare('SELECT prize, free, created_at FROM wheel_spins WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  const big = db.prepare(`SELECT s.prize, s.created_at, u.username FROM wheel_spins s JOIN users u ON u.id=s.user_id
    WHERE s.prize IN (${BIG_LABELS.map(() => '?').join(',')}) ORDER BY s.id DESC LIMIT 10`).all(...BIG_LABELS);
  res.json({ mine, big });
});
module.exports = router;
