/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 交友+10 / 钱包+10 / 朋友圈+10 / SVIP+10
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { vipLevel } = require('../utils/vip');
const { safeArr, safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
router.use(auth);
const now = () => Date.now();
const dayStr = () => new Date().toISOString().slice(0, 10);
const pushMsg = (fromId, toId, content) => {
  const info = db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,'text',?,?)").run(fromId, toId, content, now());
  try { const io = require('../utils/io').getIo(); if (io) { const m = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid)); io.to('room:user:' + toId).emit('private:new', m); } } catch {}
  return Number(info.lastInsertRowid);
};
const alert = (uid, text) => db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, now());
// 目标用户校验：空参/NaN/自己/不存在/已注销一律 400，避免 NOT NULL 500 与给幽灵用户发消息
const validTarget = (req, res) => {
  const toId = Number(req.body && req.body.toId);
  if (!Number.isInteger(toId) || toId <= 0 || toId === req.userId) { res.status(400).json({ msg: '目标用户不对' }); return 0; }
  const u = db.prepare("SELECT id FROM users WHERE id=? AND status='active'").get(toId);
  if (!u) { res.status(404).json({ msg: '用户不存在' }); return 0; }
  return toId;
};
/* ================= 交友 ================= */
const QUIZ = [
  { q: '周末更想怎么过？', opts: ['宅家休息', '出门逛逛', '约朋友聚会', '运动户外'] },
  { q: '你的性格更像？', opts: ['慢热内敛', '开朗外向', '随和佛系', '认真较真'] },
  { q: '旅行偏好？', opts: ['山水自然', '城市人文', '美食打卡', '随走随停'] },
  { q: '聊天风格？', opts: ['秒回党', '有空再回', '语音派', '表情包派'] },
  { q: '理想约会？', opts: ['看电影', '吃好吃的', '散步聊天', '一起玩游戏'] },
];
router.get('/dating/quiz', (req, res) => {
  const row = db.prepare('SELECT answers FROM dating_prefs WHERE user_id=?').get(req.userId);
  res.json({ questions: QUIZ, mine: row ? safeObj(row.answers) : {} });
});
router.post('/dating/quiz', (req, res) => {
  const a = req.body.answers || {};
  db.prepare('INSERT INTO dating_prefs(user_id, answers, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET answers=excluded.answers, updated_at=excluded.updated_at')
    .run(req.userId, JSON.stringify(a), now());
  res.json({ ok: true });
});
router.get('/dating/recommend', (req, res) => {
  const meRow = db.prepare('SELECT interests, region FROM users WHERE id=?').get(req.userId);
  const myInts = String((meRow && meRow.interests) || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  const cards = db.prepare(`SELECT u.id, u.username, u.avatar, u.region, u.interests, u.signature, c.bio, c.looking FROM users u JOIN dating_cards c ON c.user_id=u.id
    WHERE u.dating_on=1 AND u.id!=? AND u.status='active' LIMIT 60`).all(req.userId);
  const pref = db.prepare('SELECT answers, hidden FROM dating_prefs WHERE user_id=?').get(req.userId);
  const myAns = pref ? safeObj(pref.answers) : {};
  const hidden = pref ? safeArr(pref.hidden) : [];
  const scored = cards.filter(c => !hidden.includes(c.id)).map(c => {
    const ints = String(c.interests || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    const common = ints.filter(i => myInts.includes(i));
    const their = db.prepare('SELECT answers FROM dating_prefs WHERE user_id=?').get(c.id);
    const theirAns = their ? safeObj(their.answers) : {};
    let same = 0, total = 0;
    for (const k of Object.keys(myAns)) { if (theirAns[k] !== undefined) { total++; if (String(theirAns[k]) === String(myAns[k])) same++; } }
    return { ...c, common_interests: common, match_pct: Math.min(99, 50 + common.length * 12 + (total ? Math.round(same / total * 30) : 0)), quiz_same: same, quiz_total: total };
  }).sort((a, b) => b.match_pct - a.match_pct);
  res.json(scored.slice(0, 20));
});
router.get('/dating/likes-me', (req, res) => {
  res.json(db.prepare(`SELECT u.id, u.username, u.avatar, l.created_at FROM dating_likes l JOIN users u ON u.id=l.from_id WHERE l.to_id=? ORDER BY l.created_at DESC LIMIT 30`).all(req.userId));
});
router.post('/dating/super-like', (req, res) => {
  const toId = validTarget(req, res); if (!toId) return;
  const used = db.prepare('SELECT COUNT(*) c FROM dating_super WHERE from_id=? AND day=?').get(req.userId, dayStr()).c;
  if (used >= 1) return res.status(400).json({ msg: '超级喜欢每天只有 1 次，明天再来' });
  db.prepare('INSERT INTO dating_super(from_id, to_id, day, created_at) VALUES (?,?,?,?)').run(req.userId, toId, dayStr(), now());
  db.prepare('INSERT OR IGNORE INTO dating_likes(from_id, to_id, created_at) VALUES (?,?,?)').run(req.userId, toId, now());
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  pushMsg(req.userId, toId, `💛 ${me.username} 对你使用了「超级喜欢」！TA 很想认识你，去交友广场看看吧。`);
  alert(toId, `💛 ${me.username} 给了你一个超级喜欢`);
  res.json({ ok: true });
});
router.post('/dating/greet', (req, res) => {
  const toId = validTarget(req, res); if (!toId) return;
  const tpl = ['你好呀，看了你的资料觉得很有缘分，可以认识一下吗？', '嗨～你的兴趣爱好跟我很像，交个朋友吧！', '你好，看到你也在交友广场，来打个招呼👋'];
  const text = tpl[Math.abs(Number(req.body.tpl || 0)) % tpl.length];
  pushMsg(req.userId, toId, text);
  res.json({ ok: true });
});
router.get('/dating/nearby', (req, res) => {
  const meRow = db.prepare('SELECT region FROM users WHERE id=?').get(req.userId);
  if (!meRow || !meRow.region) return res.json({ need_region: true, list: [] });
  const list = db.prepare(`SELECT u.id, u.username, u.avatar, u.region, u.signature, c.bio FROM users u JOIN dating_cards c ON c.user_id=u.id
    WHERE u.dating_on=1 AND u.id!=? AND u.region=? AND u.status='active' LIMIT 30`).all(req.userId, meRow.region);
  res.json({ region: meRow.region, list });
});
router.post('/dating/signal', (req, res) => {
  const toId = validTarget(req, res); if (!toId) return;
  db.prepare('INSERT INTO dating_signals(from_id, to_id, created_at) VALUES (?,?,?)').run(req.userId, toId, now());
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  alert(toId, `💓 ${me.username} 向你发出了心动信号`);
  res.json({ ok: true });
});
router.post('/dating/hide', (req, res) => {
  const toId = validTarget(req, res); if (!toId) return;
  const row = db.prepare('SELECT hidden FROM dating_prefs WHERE user_id=?').get(req.userId);
  const hidden = row ? safeArr(row.hidden) : [];
  if (!hidden.includes(toId)) hidden.push(toId);
  db.prepare('INSERT INTO dating_prefs(user_id, hidden, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET hidden=excluded.hidden')
    .run(req.userId, JSON.stringify(hidden), now());
  res.json({ ok: true });
});
/* ================= 钱包 ================= */
router.get('/wallet/search', (req, res) => {
  const q = '%' + String(req.query.q || '') + '%';
  res.json(db.prepare('SELECT * FROM wallet_txns WHERE user_id=? AND (note LIKE ? OR type LIKE ?) ORDER BY id DESC LIMIT 50').all(req.userId, q, q));
});
router.get('/wallet/export.csv', (req, res) => {
  const rows = db.prepare('SELECT id, type, amount_cents, note, created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 1000').all(req.userId);
  const csv = '时间,类型,金额(元),备注\n' + rows.map(r => `${new Date(r.created_at).toISOString()},${r.type},${(r.amount_cents / 100).toFixed(2)},"${String(r.note || '').replace(/"/g, '""')}"`).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="wallet-bills.csv"');
  res.send('﻿' + csv);
});
router.post('/wallet/budget', (req, res) => {
  db.prepare('UPDATE users SET budget_cents=? WHERE id=?').run(Math.max(0, Math.floor(Number(req.body.yuan || 0) * 100)), req.userId);
  res.json({ ok: true });
});
router.get('/wallet/budget', (req, res) => {
  const u = db.prepare('SELECT budget_cents FROM users WHERE id=?').get(req.userId);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const spent = db.prepare('SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents<0 AND created_at>=?').get(req.userId, monthStart.getTime()).s;
  res.json({ budget_cents: u.budget_cents || 0, spent_cents: spent });
});
router.get('/wallet/rates', (req, res) => res.json({ base: 'CNY', rates: { USD: 0.138, EUR: 0.127, JPY: 21.6, HKD: 1.08, GBP: 0.109 }, note: '演示汇率，仅供换算参考' }));
router.post('/wallet/lock', (req, res) => {
  /* fix1301 钱包锁真生效（wallet.debit 拦截消费扣款）+ 解锁须验支付密码，防拿到登录态的人一键解锁 */
  const on = !!req.body.on;
  const cur = db.prepare('SELECT wallet_lock FROM users WHERE id=?').get(req.userId);
  if (!on && cur && cur.wallet_lock) {
    const pw = wallet.verifyPayAuth(req.userId, 1, req, { allowExempt: false });
    if (!pw.ok) return wallet.payAuthFail(res, pw);
  }
  db.prepare('UPDATE users SET wallet_lock=? WHERE id=?').run(on ? 1 : 0, req.userId);
  res.json({ ok: true, wallet_lock: on ? 1 : 0, note: on ? '钱包锁已开启：消费扣款将被拦截，还款/退款不受影响；解锁需支付密码' : '钱包锁已关闭' });
});
router.post('/wallet/fin-auto', (req, res) => {
  db.prepare('UPDATE users SET fin_auto=? WHERE id=?').run(req.body.on ? 1 : 0, req.userId);
  res.json({ ok: true });
});
router.get('/wallet/redpacket-stats', (req, res) => {
  const sent = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND type='redpacket_out' AND amount_cents<0").get(req.userId);
  const got = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(amount_cents),0) s FROM wallet_txns WHERE user_id=? AND type='redpacket_in' AND amount_cents>0").get(req.userId);
  res.json({ sent_count: sent.c, sent_cents: sent.s, got_count: got.c, got_cents: got.s });
});
router.post('/pay-request', (req, res) => {
  const toId = Number(req.body.toId);
  const cents = Math.floor(Number(req.body.yuan || 0) * 100);
  if (cents <= 0) return res.status(400).json({ msg: '金额不对' });
  const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, toId);
  if (!isFriend) return res.status(400).json({ msg: '只能向好友发起代付' });
  const info = db.prepare('INSERT INTO pay_requests(from_id, to_id, amount_cents, note, created_at) VALUES (?,?,?,?,?)').run(req.userId, toId, cents, String(req.body.note || '').slice(0, 100), now());
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  alert(toId, `🧾 ${me.username} 请你代付 ¥${(cents / 100).toFixed(2)}（${String(req.body.note || '无备注')}），在钱包→代付请求里处理`);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/pay-request', (req, res) => {
  res.json({
    incoming: db.prepare('SELECT p.*, u.username from_name FROM pay_requests p JOIN users u ON u.id=p.from_id WHERE p.to_id=? ORDER BY p.id DESC LIMIT 20').all(req.userId),
    outgoing: db.prepare('SELECT p.*, u.username to_name FROM pay_requests p JOIN users u ON u.id=p.to_id WHERE p.from_id=? ORDER BY p.id DESC LIMIT 20').all(req.userId),
  });
});
router.post('/pay-request/:id/pay', (req, res) => {
  const p = db.prepare('SELECT * FROM pay_requests WHERE id=? AND to_id=? AND status=?').get(req.params.id, req.userId, 'pending');
  if (!p) return res.status(404).json({ msg: '请求不存在或已处理' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, p.amount_cents, 'pay_for', p.from_id, '', '代付：' + (p.note || ''))) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, p.amount_cents, 'pay_for') });
  wallet.credit(p.from_id, p.amount_cents, 'pay_for_in', req.userId, '', '好友代付到账');
  db.prepare("UPDATE pay_requests SET status='paid' WHERE id=?").run(p.id);
  res.json({ ok: true });
});
router.post('/intimate/grant', (req, res) => {
  const friendId = Number(req.body.friendId);
  const limit = Math.floor(Number(req.body.yuan || 0) * 100);
  if (limit <= 0) return res.status(400).json({ msg: '额度不对' });
  const pw = wallet.verifyPayAuth(req.userId, limit, req, { allowExempt: false }); // 亲密付授权=预授权他人扣款，授权时验密
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  db.prepare('INSERT INTO intimate_grants(owner_id, friend_id, limit_cents, created_at) VALUES (?,?,?,?) ON CONFLICT(owner_id, friend_id) DO UPDATE SET limit_cents=excluded.limit_cents')
    .run(req.userId, friendId, limit, now());
  res.json({ ok: true });
});
router.get('/intimate', (req, res) => {
  res.json({
    granted: db.prepare('SELECT g.*, u.username friend_name FROM intimate_grants g JOIN users u ON u.id=g.friend_id WHERE g.owner_id=?').all(req.userId),
    received: db.prepare('SELECT g.*, u.username owner_name FROM intimate_grants g JOIN users u ON u.id=g.owner_id WHERE g.friend_id=?').all(req.userId),
  });
});
router.post('/intimate/use', (req, res) => {
  const g = db.prepare('SELECT * FROM intimate_grants WHERE owner_id=? AND friend_id=?').get(Number(req.body.ownerId), req.userId);
  if (!g) return res.status(404).json({ msg: '没有这个亲密付授权' });
  const cents = Math.floor(Number(req.body.yuan || 0) * 100);
  if (cents <= 0 || g.used_cents + cents > g.limit_cents) return res.status(400).json({ msg: '超过亲密付剩余额度 ¥' + ((g.limit_cents - g.used_cents) / 100).toFixed(2) });
  const pw = wallet.verifyPayAuth(req.userId, cents, req); // 亲密付消费由使用人输自己的支付密码确认
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  if (!wallet.debit(g.owner_id, cents, 'intimate', req.userId, '', '亲密付消费')) {
    const r = wallet.debitBlockReason(g.owner_id, cents, 'intimate');
    return res.status(400).json({ msg: r && r.code === 'insufficient' ? `对方余额不足：可用 ¥${(r.balance_cents / 100).toFixed(2)}，本次需要 ¥${(cents / 100).toFixed(2)}` : '对方钱包支出受限（信誉分不足或已超每日限额），暂时无法代付' });
  }
  wallet.credit(req.userId, cents, 'intimate_in', g.owner_id, '', '亲密付到账');
  db.prepare('UPDATE intimate_grants SET used_cents=used_cents+? WHERE id=?').run(cents, g.id);
  res.json({ ok: true });
});
/* ================= 朋友圈 ================= */
router.post('/moments/pin', (req, res) => {
  const m = db.prepare('SELECT id FROM moments WHERE id=? AND user_id=?').get(Number(req.body.momentId), req.userId);
  if (!m) return res.status(404).json({ msg: '只能置顶自己的动态' });
  db.prepare('UPDATE moments SET pinned=0 WHERE user_id=?').run(req.userId);
  db.prepare('UPDATE moments SET pinned=1 WHERE id=?').run(m.id);
  res.json({ ok: true });
});
router.post('/moments/fav', (req, res) => {
  const mid = Number(req.body && req.body.momentId);
  if (!Number.isInteger(mid) || mid <= 0) return res.status(400).json({ msg: '动态不对' });
  if (!db.prepare('SELECT id FROM moments WHERE id=?').get(mid)) return res.status(404).json({ msg: '动态不存在' });
  const exist = db.prepare('SELECT id FROM moment_favs WHERE user_id=? AND moment_id=?').get(req.userId, mid);
  if (exist) { db.prepare('DELETE FROM moment_favs WHERE id=?').run(exist.id); return res.json({ fav: false }); }
  db.prepare('INSERT INTO moment_favs(user_id, moment_id, created_at) VALUES (?,?,?)').run(req.userId, mid, now());
  res.json({ fav: true });
});
router.get('/moments/favs', (req, res) => {
  res.json(db.prepare(`SELECT m.*, u.username, u.avatar FROM moment_favs f JOIN moments m ON m.id=f.moment_id JOIN users u ON u.id=m.user_id WHERE f.user_id=? ORDER BY f.id DESC LIMIT 50`).all(req.userId));
});
router.post('/moments/drafts', (req, res) => {
  const info = db.prepare('INSERT INTO moment_drafts(user_id, content, images, created_at) VALUES (?,?,?,?)').run(req.userId, String(req.body.content || ''), JSON.stringify(req.body.images || []), now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/moments/drafts', (req, res) => res.json(db.prepare('SELECT * FROM moment_drafts WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId)));
router.delete('/moments/drafts/:id', (req, res) => { db.prepare('DELETE FROM moment_drafts WHERE id=? AND user_id=?').run(req.params.id, req.userId); res.json({ ok: true }); });
router.post('/moments/visibility-days', (req, res) => {
  const days = [0, 3, 30, 180].includes(Number(req.body.days)) ? Number(req.body.days) : 0;
  db.prepare('UPDATE users SET moments_days=? WHERE id=?').run(days, req.userId);
  res.json({ ok: true, days });
});
router.get('/moments/likes/:id', (req, res) => {
  res.json(db.prepare('SELECT u.id, u.username, u.avatar FROM moment_likes l JOIN users u ON u.id=l.user_id WHERE l.moment_id=? ORDER BY l.id LIMIT 100').all(req.params.id));
});
/* ================= SVIP ================= */
const needSvip = (req, res) => { if (vipLevel(req.userId) < 2) { res.status(403).json({ msg: '这是 SVIP 专属功能，开通 SVIP 后可用' }); return false; } return true; };
router.post('/svip/stealth', (req, res) => { if (!needSvip(req, res)) return; db.prepare('UPDATE users SET stealth_visit=? WHERE id=?').run(req.body.on ? 1 : 0, req.userId); res.json({ ok: true }); });
router.post('/svip/hide-read', (req, res) => { if (!needSvip(req, res)) return; db.prepare('UPDATE users SET hide_read=? WHERE id=?').run(req.body.on ? 1 : 0, req.userId); res.json({ ok: true }); });
router.get('/svip/stickers', (req, res) => {
  if (!needSvip(req, res)) return;
  res.json({ pack: 'SVIP 专属 · 皇室猫咪', stickers: ['👑🐱', '💎🐱', '🎩🐱', '🌟🐱', '🍾🐱', '🚗🐱', '🏆🐱', '💰🐱'] });
});
router.post('/svip/clear-visitors', (req, res) => { if (!needSvip(req, res)) return; db.prepare('DELETE FROM profile_views WHERE target_id=?').run(req.userId); res.json({ ok: true }); });
router.get('/svip/plaque', (req, res) => {
  if (!needSvip(req, res)) return;
  const u = db.prepare('SELECT vip_until FROM users WHERE id=?').get(req.userId);
  res.json({ plaque: 'SVIP 至尊铭牌', since: u.vip_until ? new Date(u.vip_until).toISOString().slice(0, 10) : '', desc: '尊贵身份象征，展示在主页与空间' });
});
router.post('/svip/monthly-gift', (req, res) => {
  if (!needSvip(req, res)) return;
  const month = new Date().toISOString().slice(0, 7);
  const key = 'svip_gift_' + month;
  const got = db.prepare('SELECT id FROM wallet_txns WHERE user_id=? AND type=? AND ref=?').get(req.userId, 'svip_gift', key);
  if (got) return res.status(400).json({ msg: '本月礼包已领取，下个月再来' });
  wallet.credit(req.userId, 2000, 'svip_gift', 0, key, 'SVIP 月度礼包 ¥20');
  const { addGrowth } = require('../utils/growth');
  addGrowth(req.userId, 30);
  res.json({ ok: true, msg: '🎁 已领取：¥20 + 30 成长值' });
});
router.get('/svip/shop', (req, res) => {
  if (!needSvip(req, res)) return;
  res.json([
    { id: 'svip-zone-1', name: 'SVIP 专属·星河头像框', price_cents: 0, desc: 'SVIP 免费领（专属区）' },
    { id: 'svip-zone-2', name: 'SVIP 专属·至尊称号', price_cents: 0, desc: 'SVIP 免费领（专属区）' },
    { id: 'svip-zone-3', name: 'SVIP 专属·入场龙凤特效', price_cents: 0, desc: 'SVIP 免费领（专属区）' },
  ]);
});
router.get('/svip/loan-rate', (req, res) => {
  if (!needSvip(req, res)) return;
  const credit = require('../utils/credit');
  res.json({ rate_pct: (credit.rateBpOf(req.userId) / 100).toFixed(0), discount: 'SVIP 借款利率 9 折已生效' });
});
/* SVIP 中心状态聚合：开关现值/礼包是否已领/粒子设置，前端一次拿到，避免开关摆设与状态脱节 */
router.get('/svip/state', (req, res) => {
  const lv = vipLevel(req.userId);
  const u = db.prepare('SELECT stealth_visit, hide_read, particle_dissolve_harmony, particle_level, vip_until FROM users WHERE id=?').get(req.userId) || {};
  const month = new Date().toISOString().slice(0, 7);
  const gift = db.prepare('SELECT id FROM wallet_txns WHERE user_id=? AND type=? AND ref=?').get(req.userId, 'svip_gift', 'svip_gift_' + month);
  const visitors = db.prepare('SELECT COUNT(*) c FROM profile_views WHERE target_id=?').get(req.userId).c;
  res.json({ is_svip: lv >= 2, is_vip: lv >= 1, vip_until: u.vip_until || 0,
    stealth: !!u.stealth_visit, hide_read: !!u.hide_read, gift_claimed: !!gift, visitor_count: visitors,
    particle: { on: !!u.particle_dissolve_harmony, level: u.particle_level == null ? 2 : u.particle_level } });
});
/* 粒子消散设置：仅 SVIP 可开启；普通用户可关不可开（前端开关置灰带锁，后端同样强制） */
router.post('/svip/particle', (req, res) => {
  const level = Math.max(0, Math.min(3, Math.floor(Number(req.body.level))));
  let on = !!req.body.on;
  if (level === 0) on = false;
  if (on && vipLevel(req.userId) < 2) return res.status(403).json({ msg: '粒子消散是 SVIP 专属特效，开通 SVIP 后可用' });
  db.prepare('UPDATE users SET particle_dissolve_harmony=?, particle_level=? WHERE id=?').run(on ? 1 : 0, Number.isFinite(level) ? level : 2, req.userId);
  res.json({ ok: true, on, level: Number.isFinite(level) ? level : 2 });
});
module.exports = router;
