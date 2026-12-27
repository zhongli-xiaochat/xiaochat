/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 赚钱中心（每日任务/答题/模拟广告/任务市场/二手闲置）+ 金融补齐（记账本/定投/众筹/拍卖）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1302 */
const router = express.Router();
router.use(auth);
const dayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const TASKS = [
  { key: 'checkin', name: '每日签到', desc: '去打卡页签到后回来领', reward: 50 },
  { key: 'msg3', name: '聊 3 句天', desc: '今天给好友发 3 条消息', reward: 30 },
  { key: 'moment', name: '发 1 条动态', desc: '今天发过动态即可领', reward: 40 },
  { key: 'login', name: '每日登录', desc: '打开小聊就算完成', reward: 20 },
  { key: 'quiz', name: '答题挑战', desc: '答对 3 道题', reward: 60 },
  { key: 'ad', name: '看广告', desc: '看完 5 秒广告', reward: 25 },
];
function taskProgress(uid, key) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime();
  if (key === 'login') return 1;
  if (key === 'checkin') return db.prepare('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND created_at>=?').get(uid, t0).c;
  if (key === 'msg3') return db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=? AND created_at>=?').get(uid, t0).c;
  if (key === 'moment') return db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at>=?').get(uid, t0).c;
  return 0;
}
const NEED = { checkin: 1, msg3: 3, moment: 1, login: 1, quiz: 1, ad: 1 };
router.get('/earn', (req, res) => {
  const day = dayStr();
  const done = new Set(db.prepare('SELECT task_key FROM earn_tasks_done WHERE user_id=? AND day=?').all(req.userId, day).map(r => r.task_key));
  res.json({
    tasks: TASKS.map(t => ({ ...t, need: NEED[t.key], progress: Math.min(NEED[t.key], taskProgress(req.userId, t.key)), claimed: done.has(t.key) })),
    methods: ['每日任务', '答题赚钱', '看广告', '任务市场接单', '二手闲置出售', '抢红包', '零钱理财收益', '幸运转盘', '炒股盈利', '众筹/拍卖变现'],
  });
});
router.post('/earn/claim', (req, res) => {
  const t = TASKS.find(x => x.key === req.body.task_key);
  if (!t) return res.status(404).json({ msg: '任务不存在' });
  if (['quiz', 'ad'].includes(t.key)) return res.status(400).json({ msg: '该奖励请通过答题/广告完成入口领取' });
  if (taskProgress(req.userId, t.key) < NEED[t.key]) return res.status(400).json({ msg: '任务还没完成' });
  try {
    db.prepare('INSERT INTO earn_tasks_done(user_id, task_key, day, reward_cents, created_at) VALUES (?,?,?,?,?)').run(req.userId, t.key, dayStr(), t.reward, Date.now());
  } catch { return res.status(400).json({ msg: '今天已经领过了' }); }
  wallet.credit(req.userId, t.reward, 'earn_task', 0, '', '赚钱中心：' + t.name);
  res.json({ ok: true, reward_cents: t.reward });
});
/* 答题 */
const QUIZ = [
  { q: '小聊的信誉分初始是多少？', opts: ['100', '500', '1000'], a: 1 },
  { q: '贷款逾期会怎样？', opts: ['没事', '扣信誉分并冻结账户', '送会员'], a: 1 },
  { q: '续火花满多少天送 1 天 VIP？', opts: ['3 天', '7 天', '10 天'], a: 2 },
  { q: 'A 股一天最大涨幅（默认涨跌停）？', opts: ['10%', '50%', '无限'], a: 0 },
  { q: '先享后付要在多久内付款？', opts: ['10 分钟', '1 天', '1 个月'], a: 0 },
  { q: '钱包余额存在哪里最安全？', opts: ['自己手机里', '云端服务器', '聊天记录里'], a: 1 },
];
router.get('/quiz', (req, res) => {
  const picks = [...QUIZ].sort(() => Math.random() - 0.5).slice(0, 3);
  req.app.locals['quiz_' + req.userId] = picks.map(p => p.a);
  res.json(picks.map(p => ({ q: p.q, opts: p.opts })));
});
router.post('/quiz', (req, res) => {
  const key = req.app.locals['quiz_' + req.userId];
  if (!key) return res.status(400).json({ msg: '先领取题目' });
  const answers = req.body.answers || [];
  const right = key.filter((a, i) => answers[i] === a).length;
  delete req.app.locals['quiz_' + req.userId];
  if (right >= 3) {
    try { db.prepare('INSERT INTO earn_tasks_done(user_id, task_key, day, reward_cents, created_at) VALUES (?,?,?,?,?)').run(req.userId, 'quiz', dayStr(), 60, Date.now()); }
    catch { return res.json({ ok: true, right, reward_cents: 0, msg: '今天答题奖励已领过' }); }
    wallet.credit(req.userId, 60, 'earn_task', 0, '', '答题赚钱：全对');
    return res.json({ ok: true, right, reward_cents: 60 });
  }
  res.json({ ok: true, right, reward_cents: 0 });
});
/* fix1302 看广告须先领观看凭证并真实等待,直调ad-done不再白领 */
router.post('/earn/ad-start', (req, res) => {
  const tok = require('crypto').randomBytes(12).toString('hex');
  req.app.locals['ad_' + req.userId] = { tok, at: Date.now() };
  res.json({ ok: true, token: tok, wait_seconds: 5 });
});
router.post('/earn/ad-done', (req, res) => {
  const rec = req.app.locals['ad_' + req.userId];
  if (!rec || rec.tok !== String(req.body.token || '')) return res.status(400).json({ msg: '请先完整观看广告再领取' });
  if (Date.now() - rec.at < 4500) return res.status(400).json({ msg: '广告还没看完，再等几秒' });
  delete req.app.locals['ad_' + req.userId];
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO earn_tasks_done(user_id, task_key, day, reward_cents, created_at) VALUES (?,?,?,?,?)').run(req.userId, 'ad', dayStr(), 25, Date.now());
    wallet.credit(req.userId, 25, 'earn_task', 0, '', '看广告奖励');
    db.exec('COMMIT');
  } catch { try { db.exec('ROLLBACK'); } catch {} return res.status(400).json({ msg: '今天广告奖励已领' }); }
  res.json({ ok: true, reward_cents: 25 });
});
/* 任务市场 */
router.get('/jobs', (req, res) => res.json(db.prepare('SELECT j.*, u.username publisher_name FROM job_tasks j LEFT JOIN users u ON u.id=j.publisher_id ORDER BY j.id DESC LIMIT 50').all().map(j => ({ ...j, mine: j.publisher_id === req.userId, is_taker: j.taker_id === req.userId }))));
router.post('/jobs', (req, res) => {
  const reward = Math.floor(Number(req.body.reward_cents) || 0);
  if (reward < 100) return res.status(400).json({ msg: '赏金至少 ¥1' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  let info;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!wallet.debit(req.userId, reward, 'job_escrow', 0, '', '发布任务托管赏金')) { db.exec('ROLLBACK'); return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, reward, 'job_escrow') }); }
    info = db.prepare("INSERT INTO job_tasks(publisher_id, title, detail, reward_cents, created_at) VALUES (?,?,?,?,?)")
      .run(req.userId, String(req.body.title || '').slice(0, 60), String(req.body.detail || '').slice(0, 300), reward, Date.now());
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '发布失败已回滚' }); }
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/jobs/:id/take', (req, res) => {
  const j = db.prepare("SELECT * FROM job_tasks WHERE id=? AND status='open'").get(req.params.id);
  if (!j || j.publisher_id === req.userId) return res.status(400).json({ msg: '任务不可接' });
  db.prepare("UPDATE job_tasks SET taker_id=?, status='taken' WHERE id=?").run(req.userId, j.id);
  res.json({ ok: true });
});
router.post('/jobs/:id/confirm', (req, res) => {
  const j = db.prepare("SELECT * FROM job_tasks WHERE id=? AND publisher_id=? AND status='taken'").get(req.params.id, req.userId);
  if (!j) return res.status(400).json({ msg: '任务状态不对' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const upd = db.prepare("UPDATE job_tasks SET status='done' WHERE id=? AND status='taken'").run(j.id);
    if (!upd.changes) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '任务状态不对' }); }
    wallet.credit(j.taker_id, j.reward_cents, 'job_reward', req.userId, '', '完成任务：' + j.title);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '确认失败已回滚：' + e.message }); }
  res.json({ ok: true });
});
/* fix1302 任务市场取消:无人接单发布人可取消全额退托管;已接单发布人取消退托管并通知接单人 */
router.post('/jobs/:id/cancel', idemMiddleware(req => 'f9:job-cancel:' + req.params.id), (req, res) => {
  const j = db.prepare("SELECT * FROM job_tasks WHERE id=? AND publisher_id=? AND status IN ('open','taken')").get(req.params.id, req.userId);
  if (!j) return res.status(400).json({ msg: '任务不可取消（不存在/不是你的/已结束）' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const upd = db.prepare("UPDATE job_tasks SET status='cancelled' WHERE id=? AND status IN ('open','taken')").run(j.id);
    if (!upd.changes) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '任务状态已变化' }); }
    wallet.credit(req.userId, j.reward_cents, 'job_refund', 0, '', '取消任务退回托管赏金：' + j.title);
    if (j.taker_id) { try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(j.taker_id, '你接的任务「' + j.title + '」已被发布人取消', Date.now()); } catch {} }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '取消失败已回滚' }); }
  res.json({ ok: true, refund_cents: j.reward_cents });
});
/* ---------- 二手闲置市场（闲鱼式重做）：瀑布流分页/搜索/详情（图+视频）/发布带媒体/PIN 购买正规账/仓库一键转闲置 ---------- */
function idleOut(r) {
  let media = [];
  try { media = JSON.parse(r.media || '[]'); } catch {}
  return { ...r, media, desc: r.desc || '', category: r.category || '其他' };
}
function cleanMedia(body) {
  const arr = Array.isArray(body.media) ? body.media : [];
  return arr.filter(m => m && typeof m.url === 'string' && m.url.startsWith('/uploads/') && (m.type === 'image' || m.type === 'video')).slice(0, 6)
    .map(m => ({ url: m.url.slice(0, 300), type: m.type }));
}
router.get('/idle', (req, res) => {
  const q = String(req.query.q || '').trim();
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const limit = Math.min(40, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
  const rows = q
    ? db.prepare("SELECT i.*, u.username seller_name, u.avatar seller_avatar FROM idle_items i LEFT JOIN users u ON u.id=i.seller_id WHERE i.status='on' AND i.name LIKE ? ORDER BY i.id DESC LIMIT ? OFFSET ?").all('%' + q + '%', limit + 1, offset)
    : db.prepare("SELECT i.*, u.username seller_name, u.avatar seller_avatar FROM idle_items i LEFT JOIN users u ON u.id=i.seller_id WHERE i.status='on' ORDER BY i.id DESC LIMIT ? OFFSET ?").all(limit + 1, offset);
  res.json({ list: rows.slice(0, limit).map(idleOut), has_more: rows.length > limit });
});
router.get('/idle/mine', (req, res) => {
  const selling = db.prepare('SELECT * FROM idle_items WHERE seller_id=? ORDER BY id DESC LIMIT 50').all(req.userId).map(idleOut);
  const bought = db.prepare("SELECT i.*, u.username seller_name FROM idle_items i LEFT JOIN users u ON u.id=i.seller_id WHERE i.buyer_id=? AND i.status='sold' ORDER BY i.id DESC LIMIT 50").all(req.userId).map(idleOut);
  res.json({ selling, bought });
});
router.get('/idle/:id', (req, res) => {
  const it = db.prepare("SELECT i.*, u.username seller_name, u.avatar seller_avatar FROM idle_items i LEFT JOIN users u ON u.id=i.seller_id WHERE i.id=?").get(req.params.id);
  if (!it) return res.status(404).json({ msg: '商品不存在' });
  res.json({ ...idleOut(it), mine: it.seller_id === req.userId });
});
router.post('/idle', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  const price = Math.floor(Number(req.body.price_cents) || 0);
  if (!name) return res.status(400).json({ msg: '给商品起个名字' });
  if (price < 1) return res.status(400).json({ msg: '价格至少 ¥0.01' });
  const info = db.prepare("INSERT INTO idle_items(seller_id, name, price_cents, desc, media, category, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(req.userId, name, price, String(req.body.desc || '').slice(0, 500), JSON.stringify(cleanMedia(req.body)), String(req.body.category || '其他').slice(0, 12), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
/* 仓库一键转闲置：从 user_items 扣 1 件 → 生成闲置挂牌（src_ref 记来源，下架时原样退回仓库） */
router.post('/idle/from-warehouse', (req, res) => {
  const ref = String(req.body.item_id || '');
  const price = Math.floor(Number(req.body.price_cents) || 0);
  if (price < 1) return res.status(400).json({ msg: '价格至少 ¥0.01' });
  const row = db.prepare('SELECT * FROM user_items WHERE user_id=? AND item_id=?').get(req.userId, ref);
  if (!row || row.qty < 1) return res.status(400).json({ msg: '仓库里没有这件物品' });
  /* 扣仓库与建挂牌必须原子：任一步失败整体回滚，绝不吞物品 */
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE user_items SET qty=qty-1 WHERE id=?').run(row.id);
    const info = db.prepare("INSERT INTO idle_items(seller_id, name, price_cents, desc, media, category, src_ref, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(req.userId, String(req.body.name || row.name).slice(0, 60), price, String(req.body.desc || '').slice(0, 500), JSON.stringify(cleanMedia(req.body)), '仓库转售', ref, Date.now());
    db.exec('COMMIT');
    res.json({ ok: true, id: Number(info.lastInsertRowid) });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(500).json({ msg: '转闲置失败，已回滚：' + e.message });
  }
});
/* 下架（仅卖家本人、仅在售）：仓库来源的物品退回仓库 */
router.post('/idle/:id/delist', (req, res) => {
  const it = db.prepare("SELECT * FROM idle_items WHERE id=? AND seller_id=? AND status='on'").get(req.params.id, req.userId);
  if (!it) return res.status(400).json({ msg: '商品不存在或已售出' });
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE idle_items SET status='off' WHERE id=?").run(it.id);
    if (it.src_ref) {
      const ex = db.prepare('SELECT * FROM user_items WHERE user_id=? AND item_id=?').get(req.userId, it.src_ref);
      if (ex) db.prepare('UPDATE user_items SET qty=qty+1 WHERE id=?').run(ex.id);
      else db.prepare("INSERT INTO user_items(user_id, item_id, name, category, qty, created_at) VALUES (?,?,?,'闲置退回',1,?)").run(req.userId, it.src_ref, it.name, Date.now());
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return res.status(500).json({ msg: '下架失败，已回滚：' + e.message }); }
  res.json({ ok: true, returned: !!it.src_ref });
});
router.post('/idle/:id/buy', (req, res) => {
  const it = db.prepare("SELECT * FROM idle_items WHERE id=? AND status='on'").get(req.params.id);
  if (!it || it.seller_id === req.userId) return res.status(400).json({ msg: '商品不可买' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    const claim = db.prepare("UPDATE idle_items SET status='sold', buyer_id=? WHERE id=? AND status='on'").run(req.userId, it.id);
    if (!claim.changes) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '商品不可买' }); }
    if (!wallet.debit(req.userId, it.price_cents, 'idle_buy', it.seller_id, 'idle_' + it.id, '二手闲置：' + it.name)) {
      db.exec('ROLLBACK'); return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, it.price_cents, 'idle_buy') });
    }
    wallet.credit(it.seller_id, it.price_cents, 'idle_sell', req.userId, 'idle_' + it.id, '闲置卖出：' + it.name);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '购买失败已回滚：' + e.message }); }
  res.json({ ok: true });
});
/* 记账本 */
router.get('/ledger', (req, res) => {
  /* 5.0.5 记账反映真实资金：手动记账 + 钱包流水（贷款到账/还款、商城消费等）
     合并统计与列表，旧版只算手动记账导致本月收支恒为 0。 */
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const ms = monthStart.getTime();
  const manual = db.prepare('SELECT * FROM ledger_entries WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId)
    .map(r => ({ ...r, source: 'manual' }));
  const TXN_CN = { recharge: '充值', withdraw: '提现', transfer_out: '转账支出', transfer_in: '转账收款', transfer_refund: '转账退回', redpacket_out: '发红包', redpacket_in: '领红包', redpacket_refund: '红包退回', admin_adjust: '管理员调整', welcome_grant: '新人礼包', shop_buy: '商城消费', loan_in: '贷款到账', loan_repay: '贷款还款', stock_in: '炒股入金', stock_out: '炒股出金', spin: '幸运转盘', jar_in: '存钱罐存入', jar_out: '存钱罐取出', transfer_fee: '转账手续费', deposit_in: '存款存入', deposit_out: '存款取出' };
  let walletRows = [], wIn = 0, wOut = 0;
  try {
    walletRows = db.prepare('SELECT * FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId)
      .map(r => ({ id: 'w' + r.id, kind: r.amount_cents >= 0 ? 'income' : 'expense', amount_cents: Math.abs(r.amount_cents), category: TXN_CN[r.type] || r.type, note: r.note || '', created_at: r.created_at, source: 'wallet' }));
    const agg = db.prepare(`SELECT COALESCE(SUM(CASE WHEN amount_cents>0 THEN amount_cents ELSE 0 END),0) i,
      COALESCE(SUM(CASE WHEN amount_cents<0 THEN -amount_cents ELSE 0 END),0) o
      FROM wallet_txns WHERE user_id=? AND created_at>=?`).get(req.userId, ms);
    wIn = agg.i || 0; wOut = agg.o || 0;
  } catch {}
  const m = db.prepare('SELECT kind, COALESCE(SUM(amount_cents),0) s FROM ledger_entries WHERE user_id=? AND created_at>=? GROUP BY kind').all(req.userId, ms);
  const rows = manual.concat(walletRows).sort((a, b) => b.created_at - a.created_at).slice(0, 100);
  res.json({ rows, month_in: ((m.find(x => x.kind === 'income') || {}).s || 0) + wIn, month_out: ((m.find(x => x.kind === 'expense') || {}).s || 0) + wOut });
});
router.post('/ledger', (req, res) => {
  db.prepare('INSERT INTO ledger_entries(user_id, kind, amount_cents, category, note, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, req.body.kind === 'income' ? 'income' : 'expense', Math.max(1, Math.floor(Number(req.body.amount_cents) || 0)), String(req.body.category || '其他').slice(0, 10), String(req.body.note || '').slice(0, 60), Date.now());
  res.json({ ok: true });
});
/* 定投 fix1302 真执行:建计划验支付密码首期立即按现价买入整手进炒股持仓;
   每期到期在打开定投页/列表时自动执行(用户已授权计划,余额不足跳过并提醒);
   可停用/删除。金额封顶,买不满一手不扣款并明示。 */
try { db.exec('ALTER TABLE dingtou_plans ADD COLUMN period_days INTEGER DEFAULT 7'); } catch {}
try { db.exec('ALTER TABLE dingtou_plans ADD COLUMN invested_cents INTEGER DEFAULT 0'); } catch {}
function dingtouExec(plan, payPassword) {
  const market = require('../utils/market');
  const st = market.byCode[plan.code_key];
  if (!st) return { ok: false, msg: '股票不存在' };
  const price = market.quote(st).price_cents;
  const lots = Math.floor(plan.amount_cents / (price * 100));
  if (lots < 1) return { ok: false, msg: '每期金额不够买一手（现价 ¥' + (price / 100).toFixed(2) + '，一手需 ¥' + (price).toFixed(2) + '），请调大每期金额' };
  const shares = lots * 100, cost = shares * price;
  if (payPassword !== undefined) {
    const pw = wallet.checkPayPw(plan.user_id, payPassword);
    if (!pw.ok) return { ok: false, msg: pw.msg || '支付密码不正确', code: pw.code };
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!wallet.debit(plan.user_id, cost, 'dingtou_buy', 0, 'dingtou_' + plan.id, '定投买入 ' + plan.code_key + ' ' + shares + '股')) {
      db.exec('ROLLBACK'); return { ok: false, msg: wallet.debitFailMsg(plan.user_id, cost, 'dingtou_buy') || '余额不足' };
    }
    db.prepare('INSERT OR IGNORE INTO stock_accounts(user_id, cash_cents, opened_at) VALUES (?,?,?)').run(plan.user_id, 0, Date.now());
    const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(plan.user_id, plan.code_key);
    if (ex) db.prepare('UPDATE stock_holdings SET shares=shares+?, avg_cost_cents=? WHERE id=?')
      .run(shares, Math.round((ex.avg_cost_cents * ex.shares + cost) / (ex.shares + shares)), ex.id);
    else db.prepare('INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents) VALUES (?,?,?,?,1,0)')
      .run(plan.user_id, plan.code_key, shares, price);
    db.prepare("INSERT INTO stock_trades(user_id, code_key, side, shares, price_cents, amount_cents, leverage, note, created_at) VALUES (?,?, 'buy', ?,?,?,1,'定投',?)")
      .run(plan.user_id, plan.code_key, shares, price, cost, Date.now());
    db.prepare('UPDATE dingtou_plans SET shares=shares+?, invested_cents=COALESCE(invested_cents,0)+?, last_run=? WHERE id=?').run(shares, cost, Date.now(), plan.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return { ok: false, msg: '定投执行失败：' + e.message }; }
  return { ok: true, shares, cost_cents: cost, price_cents: price };
}
router.post('/dingtou', idemMiddleware('f9:dingtou-create'), (req, res) => {
  const market = require('../utils/market');
  const st = market.byCode[String(req.body.code_key || '')];
  if (!st) return res.status(404).json({ msg: '股票不存在' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount < 1000) return res.status(400).json({ msg: '定投每期至少 ¥10' });
  if (amount > 10000000000) return res.status(400).json({ msg: '定投每期金额过大（上限 ¥1亿）' });
  const periodDays = Math.max(1, Math.min(90, Math.floor(Number(req.body.period_days) || 7)));
  const info = db.prepare('INSERT INTO dingtou_plans(user_id, code_key, amount_cents, period_days, last_run, created_at) VALUES (?,?,?,?,0,?)')
    .run(req.userId, st.market + ':' + st.code, amount, periodDays, Date.now());
  const plan = db.prepare('SELECT * FROM dingtou_plans WHERE id=?').get(Number(info.lastInsertRowid));
  const r = dingtouExec(plan, String(req.body.pay_password || ''));
  if (!r.ok) { db.prepare('DELETE FROM dingtou_plans WHERE id=?').run(plan.id); return res.status(400).json({ msg: r.msg, code: r.code }); }
  res.json({ ok: true, id: plan.id, first_shares: r.shares, first_cost_cents: r.cost_cents, note: '首期已买入 ' + r.shares + ' 股，之后每 ' + periodDays + ' 天打开定投页自动执行下一期' });
});
router.get('/dingtou', (req, res) => {
  /* 到期自动执行(每计划每周期最多一期,余额不足跳过提醒) */
  const due = db.prepare('SELECT * FROM dingtou_plans WHERE user_id=? AND active=1').all(req.userId)
    .filter(pl => Date.now() - (pl.last_run || 0) >= (pl.period_days || 7) * 86400000);
  for (const pl of due) {
    const r = dingtouExec(pl);
    try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(req.userId,
      r.ok ? '📈 定投已执行：' + pl.code_key + ' 买入 ' + r.shares + ' 股，花费 ¥' + (r.cost_cents / 100).toFixed(2)
           : '📈 定投本期未执行（' + pl.code_key + '）：' + r.msg, Date.now()); } catch {}
    if (!r.ok) db.prepare('UPDATE dingtou_plans SET last_run=? WHERE id=?').run(Date.now(), pl.id);
  }
  res.json(db.prepare('SELECT * FROM dingtou_plans WHERE user_id=? ORDER BY id DESC').all(req.userId));
});
router.post('/dingtou/:id/toggle', (req, res) => {
  const pl = db.prepare('SELECT * FROM dingtou_plans WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!pl) return res.status(404).json({ msg: '计划不存在' });
  db.prepare('UPDATE dingtou_plans SET active=? WHERE id=?').run(pl.active ? 0 : 1, pl.id);
  res.json({ ok: true, active: pl.active ? 0 : 1 });
});
router.post('/dingtou/:id/delete', (req, res) => {
  const info = db.prepare('DELETE FROM dingtou_plans WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  if (!info.changes) return res.status(404).json({ msg: '计划不存在' });
  res.json({ ok: true, msg: '计划已删除，已买入股票在炒股持仓里' });
});
/* 众筹（round15 重做：真跨用户 + 托管结算）
   旧模型断点：出资直接打给发起人、无期限、无达标/未达标结算，前端入口埋在文字列表里，
   其他用户既看不到进度也无从参与。新模型：出资进平台托管（只记 crowd_contribs，不即时给发起人），
   达标即结算给发起人；到期未达标逐笔原路退款。存量旧项目 escrow=0 保持旧口径（钱已直达，不再结算）。 */
for (const [t, c, def] of [['crowdfunds', 'deadline_at', 'INTEGER DEFAULT 0'], ['crowdfunds', 'escrow', 'INTEGER DEFAULT 0'], ['crowdfunds', 'settled_at', 'INTEGER DEFAULT 0']]) {
  try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {}
}
db.exec(`CREATE TABLE IF NOT EXISTS crowd_contribs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, crowd_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, refunded INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`);
function crowdOut(c) {
  const n = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(amount_cents),0) s FROM crowd_contribs WHERE crowd_id=? AND refunded=0').get(c.id);
  return { ...c, supporters: n.c, deadline_at: c.deadline_at || 0, escrow: !!c.escrow,
    status_label: c.status === 'open' ? '进行中' : c.status === 'success' ? '已达标' : c.status === 'failed' ? '未达标·已退款' : c.status === 'closed' ? '已关闭' : c.status };
}
function settleCrowd(c) {
  if (!c || c.status !== 'open' || !c.escrow) return c;
  const now = Date.now();
  const reached = (c.raised_cents || 0) >= c.goal_cents;
  if (!reached && !(c.deadline_at && now > c.deadline_at)) return c;
  db.exec('BEGIN IMMEDIATE');
  try {
  const claim = db.prepare("UPDATE crowdfunds SET status=?, settled_at=? WHERE id=? AND status='open'")
    .run(reached ? 'success' : 'failed', now, c.id);
  if (!claim.changes) { db.exec('ROLLBACK'); return db.prepare('SELECT * FROM crowdfunds WHERE id=?').get(c.id); }
  if (reached) {
    wallet.credit(c.creator_id, c.raised_cents, 'crowd_in', 0, 'crowd_' + c.id, '众筹达标结算：' + c.title);
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(c.creator_id, `🎉 你的众筹「${c.title}」已达标，¥${(c.raised_cents / 100).toFixed(2)} 已结算到钱包`, now);
  } else {
    const rows = db.prepare('SELECT * FROM crowd_contribs WHERE crowd_id=? AND refunded=0').all(c.id);
    rows.forEach(r => {
      wallet.credit(r.user_id, r.amount_cents, 'crowd_refund', c.creator_id, 'crowd_' + c.id, '众筹未达标退款：' + c.title);
      db.prepare('UPDATE crowd_contribs SET refunded=1 WHERE id=?').run(r.id);
    });
    db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(c.creator_id, `众筹「${c.title}」到期未达标，支持款已全部原路退回`, now);
  }
  db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  return db.prepare('SELECT * FROM crowdfunds WHERE id=?').get(c.id);
}
function settleOpenCrowds() {
  db.prepare("SELECT * FROM crowdfunds WHERE status='open' AND escrow=1").all().forEach(settleCrowd);
}
router.get('/crowd', (req, res) => {
  settleOpenCrowds();
  res.json(db.prepare('SELECT c.*, u.username creator_name FROM crowdfunds c LEFT JOIN users u ON u.id=c.creator_id ORDER BY c.id DESC LIMIT 30').all().map(crowdOut));
});
router.get('/crowd/:id', (req, res) => {
  let c = db.prepare('SELECT c.*, u.username creator_name FROM crowdfunds c LEFT JOIN users u ON u.id=c.creator_id WHERE c.id=?').get(req.params.id);
  if (!c) return res.status(404).json({ msg: '项目不存在' });
  c = settleCrowd(c) || c;
  const contribs = db.prepare('SELECT cc.amount_cents, cc.refunded, cc.created_at, u.username FROM crowd_contribs cc LEFT JOIN users u ON u.id=cc.user_id WHERE cc.crowd_id=? ORDER BY cc.id DESC LIMIT 50').all(c.id);
  const mine = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM crowd_contribs WHERE crowd_id=? AND user_id=? AND refunded=0').get(c.id, req.userId).s;
  res.json({ ...crowdOut(c), contribs, my_cents: mine });
});
router.post('/crowd', (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 60);
  if (!title) return res.status(400).json({ msg: '给众筹起个标题' });
  const days = Math.max(1, Math.min(90, Math.floor(Number(req.body.days) || 30)));
  const now = Date.now();
  const info = db.prepare("INSERT INTO crowdfunds(creator_id, title, story, goal_cents, created_at, deadline_at, escrow) VALUES (?,?,?,?,?,?,1)")
    .run(req.userId, title, String(req.body.story || '').slice(0, 500), Math.min(100000000000, Math.max(100, Math.floor(Number(req.body.goal_cents) || 0))), now, now + days * 86400000);
  res.json({ ok: true, id: Number(info.lastInsertRowid), deadline_at: now + days * 86400000 });
});
router.post('/crowd/:id/support', idemMiddleware(req => 'f9:crowd-support:' + req.params.id), (req, res) => {
  let c = db.prepare("SELECT * FROM crowdfunds WHERE id=? AND status='open'").get(req.params.id);
  if (!c) return res.status(404).json({ msg: '项目不存在或已结束' });
  c = settleCrowd(c) || c;
  if (c.status !== 'open') return res.status(400).json({ msg: '项目已结束（' + (crowdOut(c).status_label) + '）' });
  if (c.creator_id === req.userId) return res.status(400).json({ msg: '不能支持自己发起的众筹' });
  let amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount < 1) return res.status(400).json({ msg: '金额不对' });
  /* fix1302 超募封顶:只收距目标还差的金额,多余不扣 */
  const remain = Math.max(0, c.goal_cents - (c.raised_cents || 0));
  if (remain <= 0) return res.status(400).json({ msg: '项目已达标，不再接受支持' });
  if (amount > remain) amount = remain;
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, amount, 'crowd_out', c.creator_id, 'crowd_' + c.id, '支持众筹（托管中）：' + c.title)) {
    const r = wallet.debitBlockReason(req.userId, amount, 'crowd_out');
    return res.status(400).json({ msg: r ? r.msg : '余额不足' });
  }
  if (c.escrow) {
    db.prepare('INSERT INTO crowd_contribs(crowd_id, user_id, amount_cents, created_at) VALUES (?,?,?,?)').run(c.id, req.userId, amount, Date.now());
  } else {
    wallet.credit(c.creator_id, amount, 'crowd_in', req.userId, 'crowd_' + c.id, '众筹收到支持：' + c.title);
  }
  db.prepare('UPDATE crowdfunds SET raised_cents=raised_cents+? WHERE id=?').run(amount, c.id);
  db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(c.creator_id, `🤲 你的众筹「${c.title}」收到一笔 ¥${(amount / 100).toFixed(2)} 支持`, Date.now());
  const after = settleCrowd(db.prepare('SELECT * FROM crowdfunds WHERE id=?').get(c.id));
  res.json({ ok: true, raised_cents: after ? after.raised_cents : c.raised_cents + amount, status: after ? after.status : 'open' });
});
/* 拍卖 */
router.get('/auction', (req, res) => {
  // 到期结算：最高价者付款给卖家（余额不足则流拍），防止只喊价不付钱
  const ended = db.prepare("SELECT * FROM auctions WHERE status='open' AND ends_at<?").all(Date.now());
  ended.forEach(a => {
    if (a.top_bidder && a.top_cents > 0) {
      const paid = wallet.debit(a.top_bidder, a.top_cents, 'auction_pay', a.seller_id, '', '拍卖成交：' + a.name);
      if (paid) {
        wallet.credit(a.seller_id, a.top_cents, 'auction_income', a.top_bidder, '', '拍卖成交收款：' + a.name);
        db.prepare("UPDATE auctions SET status='settled' WHERE id=?").run(a.id);
      } else db.prepare("UPDATE auctions SET status='unpaid' WHERE id=?").run(a.id);
    } else db.prepare("UPDATE auctions SET status='ended' WHERE id=?").run(a.id);
  });
  res.json(db.prepare('SELECT a.*, u.username seller_name FROM auctions a LEFT JOIN users u ON u.id=a.seller_id ORDER BY a.id DESC LIMIT 30').all());
});
router.post('/auction', (req, res) => {
  const mins = Math.max(10, Math.min(10080, Number(req.body.minutes) || 60));
  const _name = String(req.body.name || '').trim().slice(0, 60);
  if (!_name) return res.status(400).json({ msg: '给拍品起个名字' });
  const info = db.prepare("INSERT INTO auctions(seller_id, name, start_cents, ends_at, created_at) VALUES (?,?,?,?,?)")
    .run(req.userId, _name, Math.max(100, Math.floor(Number(req.body.start_cents) || 0)), Date.now() + mins * 60000, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/auction/:id/bid', idemMiddleware(req => 'f9:auction-bid:' + req.params.id), (req, res) => {
  const a = db.prepare("SELECT * FROM auctions WHERE id=? AND status='open'").get(req.params.id);
  if (!a) return res.status(404).json({ msg: '拍卖不存在或已结束' });
  if (a.ends_at <= Date.now()) return res.status(400).json({ msg: '拍卖已到期，不能再出价' });
  if (a.seller_id === req.userId) return res.status(400).json({ msg: '不能给自己的拍品抬价' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= Math.max(a.start_cents, a.top_cents)) return res.status(400).json({ msg: '出价必须高于当前价' });
  const _bal = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(req.userId);
  if (!_bal || _bal.balance_cents < amount) return res.status(400).json({ msg: '余额不足以支撑这个出价' });
  const pw = wallet.verifyPayAuth(req.userId, amount, req); // 拍卖出价=承诺成交扣款，出价时验密
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  db.prepare('INSERT INTO auction_bids(auction_id, bidder_id, amount_cents, created_at) VALUES (?,?,?,?)').run(a.id, req.userId, amount, Date.now());
  db.prepare('UPDATE auctions SET top_cents=?, top_bidder=? WHERE id=?').run(amount, req.userId, a.id);
  res.json({ ok: true, top_cents: amount });
});
module.exports = router;
