/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 会员中心：用钱包演示余额购买 VIP/SVIP（仿 QQ 会员充值）+ 自动续费 + 赠送好友会员卡
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { walletOf, debit, checkPayPw, debitFailMsg, verifyPayAuth, payAuthFail } = require('./wallet');
const { pwOrFace } = require('./features46'); // (23) 扫脸核验凭证可替代支付密码
const { isUnlocked, vipLevel } = require('../utils/vip');
const { idemMiddleware } = require('../utils/idempotency1289');
const router = express.Router();
router.use(auth);

// 价格表（演示币，人民币计价展示）：VIP ¥88/月，SVIP ¥888/月；买得越久越划算，包年最划算
const PLANS = {
  1: { name: 'VIP', months: { 1: 8800, 2: 16800, 3: 23800, 6: 44800, 12: 78800 } },
  2: { name: 'SVIP', months: { 1: 88800, 2: 168800, 3: 238800, 6: 468800, 12: 888800 } },
};
function priceOf(level, months) {
  const p = PLANS[level];
  if (!p || !p.months[months]) return null;
  return p.months[months];
}
function grantVip(uid, level, days) {
  const u = db.prepare('SELECT vip_until, vip_level FROM users WHERE id=?').get(uid);
  const now = Date.now();
  const stillValid = u && u.vip_until && u.vip_until > now;
  const cur = stillValid ? (u.vip_level || 0) : 0;
  let until, keepLevel;
  if (!stillValid || cur === level) { until = (stillValid ? u.vip_until : now) + days * 86400000; keepLevel = level; }
  else if (cur > level) { // 低等级时长按价格比折算成高等级天数，禁止低价顺延 SVIP
    const ratio = (PLANS[level].months[1] / PLANS[cur].months[1]);
    until = u.vip_until + Math.floor(days * ratio) * 86400000; keepLevel = cur;
  } else { // 升级：剩余低等级时长按价格比折算后从现在起算高等级
    const remainDays = Math.max(0, (u.vip_until - now) / 86400000);
    const ratio = (PLANS[cur].months[1] / PLANS[level].months[1]);
    until = now + (days + Math.floor(remainDays * ratio)) * 86400000; keepLevel = level;
  }
  db.prepare('UPDATE users SET vip_level=?, vip_until=? WHERE id=?').run(keepLevel, until, uid);
  return until;
}
router.get('/plans', (req, res) => {
  const u = db.prepare('SELECT vip_level, vip_until, auto_renew_level, auto_renew_months, growth_value FROM users WHERE id=?').get(req.userId);
  const { levelFromGrowth, iconsOf } = require('../utils/growth');
  const lv = levelFromGrowth(u.growth_value || 0);
  res.json({
    plans: PLANS, benefits: (() => { try { const r = db.prepare("SELECT value FROM site_settings WHERE key='membership_benefits'").get(); const v = r && r.value ? JSON.parse(r.value) : null; return Array.isArray(v) && v.length ? v : [
      { label: '专属红名/铭牌', vip: '有', svip: '有' }, { label: '成长值加速', vip: '×2', svip: '×3' },
      { label: '好友上限提升', vip: '提升', svip: '更高' }, { label: '消息撤回时限', vip: '延长', svip: '24 小时' },
      { label: '商城折扣', vip: '见商城当前生效折扣', svip: '见商城当前生效折扣' }]; } catch { return []; } })(),
    walletUnlocked: isUnlocked(req.userId, 'wallet'),
    balance_cents: isUnlocked(req.userId, 'wallet') ? walletOf(req.userId).balance_cents : 0,
    vip: { level: vipLevel(req.userId), rawLevel: u.vip_level || 0, until: u.vip_until || 0 },
    autoRenew: { level: u.auto_renew_level || 0, months: u.auto_renew_months || 0 },
    growth: { value: u.growth_value || 0, ...lv, icons: iconsOf(lv) },
  });
});
router.post('/buy', idemMiddleware('membership:buy'), (req, res) => {
  if (!isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用，无法购买', locked: 'wallet' });
  const level = Number(req.body.level), months = Number(req.body.months);
  const price = priceOf(level, months);
  if (!price) return res.status(400).json({ msg: '套餐不存在' });
  const pw = verifyPayAuth(req.userId, price, req);
  if (!pw.ok) return payAuthFail(res, pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!debit(req.userId, price, 'vip_buy', 0, '', `开通${PLANS[level].name} ${months}个月`)) throw new Error(debitFailMsg(req.userId, price, 'vip_buy'));
    const until = grantVip(req.userId, level, months * 30);
    if (req.body.autoRenew) db.prepare('UPDATE users SET auto_renew_level=?, auto_renew_months=? WHERE id=?').run(level, months, req.userId);
    const outBody = { ok: true, until, balance_cents: walletOf(req.userId).balance_cents };
    req.idemTxnFinalize(outBody, 200); /* fix1300 扣款+开通+幂等结果同事务 */
    db.exec('COMMIT');
    res.json(outBody);
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
router.post('/auto-renew', (req, res) => {
  const level = Number(req.body.level || 0), months = Number(req.body.months || 0);
  if (level === 0) { db.prepare('UPDATE users SET auto_renew_level=0, auto_renew_months=0 WHERE id=?').run(req.userId); return res.json({ ok: true, off: true }); }
  if (!priceOf(level, months)) return res.status(400).json({ msg: '套餐不存在' });
  const pw = verifyPayAuth(req.userId, priceOf(level, months), req, { allowExempt: false }); // 开启自动续费=预授权扣款，开启时验密
  if (!pw.ok) return payAuthFail(res, pw);
  db.prepare('UPDATE users SET auto_renew_level=?, auto_renew_months=? WHERE id=?').run(level, months, req.userId);
  res.json({ ok: true });
});
/* 赠送好友会员卡 */
router.post('/gift', idemMiddleware('membership:gift'), (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'gift')) return res.status(403).json({ msg: '你的赠送功能已被管理员限制' });
  if (!isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用', locked: 'wallet' });
  const toId = Number(req.body.to);
  const level = Number(req.body.level), months = Number(req.body.months);
  const price = priceOf(level, months);
  if (!price || !toId || toId === req.userId) return res.status(400).json({ msg: '参数不正确' });
  const friend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, toId);
  if (!friend) return res.status(403).json({ msg: '只能赠送给好友' });
  const pw = verifyPayAuth(req.userId, price, req);
  if (!pw.ok) return payAuthFail(res, pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!debit(req.userId, price, 'vip_gift', toId, '', `赠送${PLANS[level].name} ${months}个月`)) throw new Error(debitFailMsg(req.userId, price, 'vip_gift'));
    const info = db.prepare('INSERT INTO gift_cards(buyer_id, receiver_id, level, days, price_cents, status, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(req.userId, toId, level, months * 30, price, 'pending', Date.now());
    const gid = Number(info.lastInsertRowid);
    const content = JSON.stringify({ giftId: gid, level, months, name: PLANS[level].name });
    const m = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)')
      .run(req.userId, toId, 'giftcard', content, Date.now());
    const outBody = { ok: true, giftId: gid, balance_cents: walletOf(req.userId).balance_cents };
    req.idemTxnFinalize(outBody, 200); /* fix1300 扣款+建卡+幂等结果同事务,提交后才推送 */
    db.exec('COMMIT');
    try {
      const io = require('../utils/io').getIo();
      const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(m.lastInsertRowid));
      const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(req.userId);
      const msg = { ...row, username: u && u.username, avatar: u && u.avatar };
      io.to('room:user:' + toId).emit('private:new', msg);
      io.to('room:user:' + req.userId).emit('private:new', msg);
    } catch {}
    res.json(outBody);
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
router.post('/gift/:id/claim', (req, res) => {
  const g = db.prepare('SELECT * FROM gift_cards WHERE id=?').get(req.params.id);
  if (!g || g.receiver_id !== req.userId) return res.status(404).json({ msg: '礼物卡不存在' });
  if (g.status !== 'pending') return res.status(400).json({ msg: '这张卡已经被领取过了' });
  db.prepare("UPDATE gift_cards SET status='claimed', claimed_at=? WHERE id=? AND status='pending'").run(Date.now(), g.id);
  const until = grantVip(req.userId, g.level, g.days);
  res.json({ ok: true, until, level: g.level, days: g.days });
});
/* 自动续费：到期前 24 小时内、余额足够则自动扣款续期（登录时与定时器触发） */
function tryAutoRenew(uid) {
  const u = db.prepare('SELECT vip_until, auto_renew_level, auto_renew_months FROM users WHERE id=?').get(uid);
  if (!u || !u.auto_renew_level || !u.auto_renew_months) return false;
  if (!u.vip_until || u.vip_until - Date.now() > 24 * 3600000) return false;
  // 续费是用户预先授权的系统扣款：只拦管理员封禁，不看 isUnlocked——否则 VIP 过期后钱包回锁，
  // 与定时巡检「把已过期用户也扫入续费名单」的口径自相矛盾，过期即永远续不上。余额/日限额/信誉冻结在 debit 内仍有闸。
  if (require('../utils/vip').isBlocked(uid, 'wallet')) return false;
  const price = priceOf(u.auto_renew_level, u.auto_renew_months);
  if (!price) return false;
  if (!debit(uid, price, 'vip_renew', 0, '', `自动续费${PLANS[u.auto_renew_level].name} ${u.auto_renew_months}个月`)) return false;
  grantVip(uid, u.auto_renew_level, u.auto_renew_months * 30);
  return true;
}
module.exports = router;
module.exports.tryAutoRenew = tryAutoRenew;
module.exports.grantVip = grantVip;
module.exports.PLANS = PLANS;
