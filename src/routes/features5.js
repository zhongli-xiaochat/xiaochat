/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 本轮：钱包好玩特性 + 全站好玩功能 + 空间数据
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1302 动钱幂等 */
const router = express.Router();
router.use(auth);
const dayStr = () => new Date().toISOString().slice(0, 10);
/* ---------- 存钱罐 ---------- */
router.get('/jars', (req, res) => res.json(db.prepare('SELECT * FROM savings_jars WHERE user_id=? ORDER BY id DESC').all(req.userId)));
router.post('/jars', (req, res) => {
  const info = db.prepare('INSERT INTO savings_jars(user_id, name, goal_cents, created_at) VALUES (?,?,?,?)')
    .run(req.userId, String(req.body.name || '我的小金库').slice(0, 20), Math.min(100000000000, Math.max(0, Math.floor(Number(req.body.goal_cents) || 0))), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/jars/:id/move', idemMiddleware(req => 'f5:jar-move:' + req.params.id), (req, res) => {
  const jar = db.prepare('SELECT * FROM savings_jars WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!jar) return res.status(404).json({ msg: '存钱罐不存在' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0) return res.status(400).json({ msg: '金额不正确' });
  const pw = wallet.verifyPayAuth(req.userId, amount, req); // 存钱罐存入/取出均验支付密码
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  if (req.body.dir === 'out') {
    if (jar.saved_cents < amount) return res.status(400).json({ msg: '罐里没这么多' });
    db.prepare('UPDATE savings_jars SET saved_cents=saved_cents-? WHERE id=?').run(amount, jar.id);
    wallet.credit(req.userId, amount, 'jar_out', 0, 'jar_' + jar.id, '存钱罐取出：' + jar.name);
  } else {
    if (!wallet.debit(req.userId, amount, 'jar_in', 0, 'jar_' + jar.id, '存进存钱罐：' + jar.name)) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'jar_in') });
    db.prepare('UPDATE savings_jars SET saved_cents=saved_cents+? WHERE id=?').run(amount, jar.id);
  }
  res.json({ ok: true });
});
/* ---------- 零钱理财（模拟收益） ---------- */
router.get('/fin', (req, res) => {
  const h = db.prepare('SELECT * FROM fin_holdings WHERE user_id=?').get(req.userId);
  res.json(h || { amount_cents: 0, earned_cents: 0 });
});
router.post('/fin/move', idemMiddleware('f5:fin-move'), (req, res) => {
  if (req.body.dir !== 'in' && req.body.dir !== 'out') return res.status(400).json({ msg: '方向不对（in 转入 / out 赎回）' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0) return res.status(400).json({ msg: '金额不正确' });
  const pw = wallet.verifyPayAuth(req.userId, amount, req); // 零钱理财转入/赎回均验支付密码
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  const h = db.prepare('SELECT * FROM fin_holdings WHERE user_id=?').get(req.userId) || { amount_cents: 0 };
  if (req.body.dir === 'out') {
    if (h.amount_cents < amount) return res.status(400).json({ msg: '理财余额不足' });
    db.prepare('UPDATE fin_holdings SET amount_cents=amount_cents-? WHERE user_id=?').run(amount, req.userId);
    wallet.credit(req.userId, amount, 'fin_out', 0, '', '理财赎回');
  } else {
    if (!wallet.debit(req.userId, amount, 'fin_in', 0, '', '转入零钱理财')) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'fin_in') });
    db.prepare('INSERT INTO fin_holdings(user_id, amount_cents, last_settle) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET amount_cents=amount_cents+excluded.amount_cents')
      .run(req.userId, amount, Date.now());
  }
  res.json({ ok: true });
});
/* ---------- AA 分账 ---------- */
router.post('/split', (req, res) => {
  /* 成员去重 + 存在性/状态校验：旧版重复成员抬高分母压低每人金额、
     不存在成员永远付不了账单永远不 done。 */
  const rawMembers = Array.isArray(req.body.members) ? req.body.members : [];
  if (rawMembers.length > 100) return res.status(400).json({ msg: '分账成员过多（上限 100 人）' });
  const members = [...new Set(rawMembers.map(Number).filter(x => Number.isSafeInteger(x) && x > 0 && x !== req.userId))];
  const total = Math.floor(Number(req.body.total_cents) || 0);
  if (!members.length || total <= 0) return res.status(400).json({ msg: '选好友并填总金额' });
  if (total > 100000000000) return res.status(400).json({ msg: '分账总金额过大（上限 ¥10亿）' });
  for (const mid of members) {
    const u = db.prepare('SELECT id, status FROM users WHERE id=?').get(mid);
    if (!u || u.status !== 'active') return res.status(400).json({ msg: '分账成员不存在或不可用：' + mid });
  }
  const per = Math.ceil(total / (members.length + 1));
  const info = db.prepare('INSERT INTO split_bills(creator_id, title, total_cents, per_cents, members, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, String(req.body.title || 'AA分账').slice(0, 30), total, per, JSON.stringify(members), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), per_cents: per });
});
router.get('/split', (req, res) => {
  /* fix1302 成员存数字JSON[2]无引号,旧LIKE '%"2"%'永不匹配成员看不到账单;改全表近200条JS精确判定 */
  const rows = db.prepare('SELECT * FROM split_bills ORDER BY id DESC LIMIT 200').all()
    .filter(r => r.creator_id === req.userId || safeArr(r.members).map(Number).includes(req.userId));
  const seen = new Set(); const out = [];
  rows.forEach(r => { if (!seen.has(r.id)) { seen.add(r.id); out.push({ ...r, members: safeArr(r.members), paid: safeArr(r.paid) }); } });
  res.json(out.slice(0, 20));
});
router.post('/split/:id/pay', (req, res) => {
  const b = db.prepare('SELECT * FROM split_bills WHERE id=?').get(req.params.id);
  if (!b) return res.status(404).json({ msg: '账单不存在' });
  /* 付款校验：账单须 open、付款人须为成员、创建者不得自付凑 done
     （旧版任何人可付、创建者自付 debit+credit 抵消却计入 paid，
     paid.length 凑满成员数即误标 done，真成员还没付）。 */
  if (b.status && b.status !== 'open') return res.status(400).json({ msg: '账单已结清' });
  let members = [], paid = [];
  try { members = JSON.parse(b.members || '[]'); paid = JSON.parse(b.paid || '[]'); } catch {}
  members = [...new Set(members.map(Number))];
  paid = [...new Set(paid.map(Number))].filter(x => members.includes(x));
  if (req.userId === b.creator_id) return res.status(400).json({ msg: '创建者无需为自己分账付款' });
  if (!members.includes(req.userId)) return res.status(403).json({ msg: '你不在这笔分账成员中' });
  if (paid.includes(req.userId)) return res.status(400).json({ msg: '你已经付过了' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  let done = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const cur = db.prepare('SELECT * FROM split_bills WHERE id=?').get(b.id);
    if (!cur || (cur.status && cur.status !== 'open')) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '账单已结清' }); }
    let curPaid = [];
    try { curPaid = JSON.parse(cur.paid || '[]'); } catch {}
    curPaid = [...new Set(curPaid.map(Number))].filter(x => members.includes(x));
    if (curPaid.includes(req.userId)) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '你已经付过了' }); }
    if (!wallet.debit(req.userId, cur.per_cents, 'split_pay', cur.creator_id, 'split_' + cur.id, 'AA分账：' + cur.title)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, cur.per_cents, 'split_pay') });
    }
    wallet.credit(cur.creator_id, cur.per_cents, 'split_recv', req.userId, 'split_' + cur.id, 'AA收款：' + cur.title);
    curPaid.push(req.userId);
    done = members.every(m => curPaid.includes(m));
    db.prepare('UPDATE split_bills SET paid=?, status=? WHERE id=?').run(JSON.stringify(curPaid), done ? 'done' : 'open', cur.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  res.json({ ok: true, done });
});
/* ---------- 账单统计 / 提醒 / 安全中心 ---------- */
router.get('/bill-stats', (req, res) => {
  const rows = db.prepare('SELECT type, SUM(amount_cents) s, COUNT(*) c FROM wallet_txns WHERE user_id=? GROUP BY type ORDER BY ABS(s) DESC').all(req.userId);
  const alerts = db.prepare('SELECT * FROM wallet_alerts WHERE user_id=? ORDER BY id DESC LIMIT 10').all(req.userId);
  const u = db.prepare('SELECT admin_daily_limit_cents, credit_score FROM users WHERE id=?').get(req.userId);
  /* daily_limit_cents 字段名保留（前端结构不崩），值改为【管理员限额】：用户自设限额已下线、不再拦截，
     真正生效的只有管理员设置的 admin_daily_limit_cents（NULL/0=不限）。另附 admin_daily_limit_cents 同值字段供新前端使用。 */
  const lim = require('./wallet').normalizeAdminDailyLimit(u.admin_daily_limit_cents);
  res.json({ byType: rows, alerts, daily_limit_cents: lim, admin_daily_limit_cents: lim, credit_score: u.credit_score });
});
router.post('/daily-limit', (req, res) => {
  /* 用户自设每日限额已下线：仍保存到 wallet_daily_limit_cents（不删接口、前端不报错），
     但 wallet.debitBlockReason 不再读取该列，不产生任何拦截效果；生效限额只有管理员的 admin_daily_limit_cents。 */
  const v = Math.max(0, Math.floor(Number(req.body.limit_cents) || 0));
  db.prepare('UPDATE users SET wallet_daily_limit_cents=? WHERE id=?').run(v, req.userId);
  res.json({ ok: true, note: '自设限额仅保存、不再拦截支出；每日支出上限由管理员统一设置' });
});
router.post('/birthday', (req, res) => {
  db.prepare('UPDATE users SET birthday=? WHERE id=?').run(String(req.body.birthday || '').slice(0, 10), req.userId);
  res.json({ ok: true });
});
/* ---------- 每日幸运转盘（奖品为演示币/成长值，每天 1 次） ---------- */
router.post('/spin', (req, res) => {
  const day = dayStr();
  const old = db.prepare('SELECT * FROM daily_spins WHERE user_id=? AND day=?').get(req.userId, day);
  if (old) return res.status(400).json({ msg: '今天已经抽过了，明天再来', prize: old.prize });
  const prizes = ['🧧 ¥1.00', '🧧 ¥2.00', '⭐ 成长+10', '🧧 ¥5.00', '⭐ 成长+30', '🍀 谢谢参与', '🧧 ¥8.88', '⭐ 成长+5'];
  const idx = Math.floor(Math.random() * prizes.length);
  const prize = prizes[idx];
  db.prepare('INSERT INTO daily_spins(user_id, day, prize) VALUES (?,?,?)').run(req.userId, day, prize);
  if (prize.includes('¥')) wallet.credit(req.userId, Math.round(parseFloat(prize.replace(/[^\d.]/g, '')) * 100), 'spin_win', 0, '', '幸运转盘中奖');
  if (prize.includes('成长')) {
    const g = parseInt(prize.replace(/[^\d]/g, ''), 10) || 0;
    db.prepare('UPDATE users SET growth_value=growth_value+? WHERE id=?').run(g, req.userId);
  }
  res.json({ ok: true, prize, idx, total: prizes.length, prizes });
});
/* ---------- 每日一签 ---------- */
router.get('/fortune', (req, res) => {
  const signs = ['大吉：宜表白、宜加好友', '中吉：宜发动态，会有惊喜点赞', '小吉：宜整理保险箱', '平签：宜安静聊天，忌冲动消费', '大吉：宜捞漂流瓶', '中吉：宜给老铁加热作品', '小吉：宜存钱罐+1'];
  const seed = (req.userId * 31 + Number(dayStr().replace(/-/g, ''))) % signs.length;
  res.json({ sign: signs[seed], day: dayStr() });
});
/* ---------- 成就墙（按真实数据计算） ---------- */
router.get('/achievements', (req, res) => {
  const uid = req.userId;
  const msgs = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(uid).c;
  const moments = db.prepare('SELECT COUNT(*) c FROM moments WHERE user_id=?').get(uid).c;
  const friends = db.prepare('SELECT COUNT(*) c FROM friends WHERE user_id=?').get(uid).c;
  const checkins = db.prepare('SELECT COUNT(*) c FROM checkins WHERE user_id=?').get(uid).c;
  const score = require('../utils/credit').scoreOf(uid);
  const list = [
    { icon: '💬', name: '健谈者', desc: '发送 100 条消息', got: msgs >= 100, prog: msgs + '/100' },
    { icon: '📝', name: '分享家', desc: '发布 10 条动态', got: moments >= 10, prog: moments + '/10' },
    { icon: '🤝', name: '人气王', desc: '拥有 10 位好友', got: friends >= 10, prog: friends + '/10' },
    { icon: '📅', name: '坚持者', desc: '打卡 7 天', got: checkins >= 7, prog: checkins + '/7' },
    { icon: '🛡', name: '守信之人', desc: '信誉分达到 600', got: score >= 600, prog: score + '/600' },
    { icon: '🌟', name: '初来乍到', desc: '完成注册', got: true, prog: '1/1' },
  ];
  res.json(list);
});
/* ---------- 访客记录（谁看过我） ---------- */
router.post('/view/:uid', (req, res) => {
  const owner = Number(req.params.uid);
  if (owner && owner !== req.userId) db.prepare('INSERT INTO profile_views(target_id, viewer_id, created_at) VALUES (?,?,?)').run(owner, req.userId, Date.now());
  res.json({ ok: true });
});
router.get('/visitors', (req, res) => {
  const rows = db.prepare(`SELECT v.viewer_id, u.username, u.avatar, COUNT(*) visits, MAX(v.created_at) last_at
    FROM profile_views v LEFT JOIN users u ON u.id=v.viewer_id WHERE v.target_id=? GROUP BY v.viewer_id ORDER BY last_at DESC LIMIT 20`).all(req.userId);
  res.json(rows);
});
/* ---------- 空间 ---------- */
router.get('/space/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  const likes = db.prepare('SELECT COUNT(*) c FROM space_likes WHERE owner_id=?').get(uid).c;
  const liked = !!db.prepare('SELECT 1 FROM space_likes WHERE owner_id=? AND liker_id=?').get(uid, req.userId);
  const visits = db.prepare('SELECT COUNT(*) c FROM profile_views WHERE target_id=?').get(uid).c;
  res.json({ likes, liked, visits });
});
router.post('/space/:uid/like', (req, res) => {
  const uid = Number(req.params.uid);
  const has = db.prepare('SELECT 1 FROM space_likes WHERE owner_id=? AND liker_id=?').get(uid, req.userId);
  if (has) db.prepare('DELETE FROM space_likes WHERE owner_id=? AND liker_id=?').run(uid, req.userId);
  else db.prepare('INSERT INTO space_likes(owner_id, liker_id) VALUES (?,?)').run(uid, req.userId);
  res.json({ ok: true, liked: !has });
});
/* ---------- 群接龙 ---------- */
router.post('/solitaire', (req, res) => {
  const gid = Number(req.body.groupId);
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.userId);
  if (!member) return res.status(403).json({ msg: '不在群内' });
  const info = db.prepare('INSERT INTO solitaire(group_id, title, created_by, created_at) VALUES (?,?,?,?)')
    .run(gid, String(req.body.title || '接龙').slice(0, 40), req.userId, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/solitaire/:id/join', (req, res) => {
  const s = db.prepare('SELECT * FROM solitaire WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ msg: '接龙不存在' });
  if (!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(s.group_id, req.userId)) return res.status(403).json({ msg: '不在群内' });
  const entries = safeArr(s.entries);
  entries.push({ uid: req.userId, text: String(req.body.text || '').slice(0, 60), at: Date.now() });
  db.prepare('UPDATE solitaire SET entries=? WHERE id=?').run(JSON.stringify(entries), s.id);
  res.json({ ok: true, entries });
});
router.get('/solitaire/group/:gid', (req, res) => {
  if (!db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(Number(req.params.gid), req.userId)) return res.status(403).json({ msg: '不在群内' });
  const rows = db.prepare('SELECT * FROM solitaire WHERE group_id=? ORDER BY id DESC LIMIT 10').all(Number(req.params.gid));
  res.json(rows.map(r => ({ ...r, entries: safeArr(r.entries) })));
});
/* ---------- 拍一拍 ---------- */
router.post('/pat', (req, res) => {
  const to = Number(req.body.to);
  if (!to) return res.status(400).json({ msg: '参数错误' });
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  const target = db.prepare('SELECT username FROM users WHERE id=?').get(to);
  if (!target) return res.status(404).json({ msg: '用户不存在' });
  const suffix = String(req.body.suffix || '的肩膀').slice(0, 12);
  const info = db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?, 'system', ?, ?)")
    .run(req.userId, to, `${me.username} 拍了拍 ${target.username} ${suffix}`, Date.now());
  try {
    const io = require('../utils/io').getIo();
    const row = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
    io.to('room:user:' + to).emit('private:new', row);
    io.to('room:user:' + req.userId).emit('private:new', row);
  } catch {}
  res.json({ ok: true });
});
/* ---------- 生日提醒（30 天内生日的好友） ---------- */
router.get('/birthdays', (req, res) => {
  const rows = db.prepare(`SELECT u.id, u.username, u.birthday FROM friends f JOIN users u ON u.id=f.friend_id
    WHERE f.user_id=? AND u.birthday IS NOT NULL AND u.birthday!=''`).all(req.userId);
  const now = new Date();
  const out = rows.map(r => {
    const [, m, d] = r.birthday.split('-').map(Number);
    let next = new Date(now.getFullYear(), m - 1, d);
    if (next < now) next = new Date(now.getFullYear() + 1, m - 1, d);
    return { ...r, inDays: Math.round((next - now) / 86400000) };
  }).filter(r => r.inDays <= 30).sort((a, b) => a.inDays - b.inDays);
  res.json(out);
});
module.exports = router;
