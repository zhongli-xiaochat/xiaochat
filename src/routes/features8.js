/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 聊天 +5（私聊置顶/定时消息/骰子/石头剪刀布/相识纪念日）+ 金融玩法（借条/共同存钱罐/52周存钱挑战）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { idemMiddleware } = require('../utils/idempotency1289'); /* fix1302 */
const router = express.Router();
router.use(auth);
const pairKey = (a, b) => Math.min(a, b) + '_' + Math.max(a, b);
/* 私聊置顶消息 */
router.post('/pin', (req, res) => {
  const peer = Number(req.body.peerId), mid = Number(req.body.msgId);
  const m = db.prepare('SELECT id FROM messages WHERE id=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))').get(mid, req.userId, peer, peer, req.userId);
  if (!m) return res.status(404).json({ msg: '消息不存在' });
  db.prepare('INSERT INTO private_pins(pair_key, msg_id, pinned_by, created_at) VALUES (?,?,?,?) ON CONFLICT(pair_key) DO UPDATE SET msg_id=excluded.msg_id, pinned_by=excluded.pinned_by')
    .run(pairKey(req.userId, peer), mid, req.userId, Date.now());
  res.json({ ok: true });
});
router.get('/pin/:peer', (req, res) => {
  const p = db.prepare('SELECT * FROM private_pins WHERE pair_key=?').get(pairKey(req.userId, Number(req.params.peer)));
  if (!p) return res.json(null);
  const m = db.prepare('SELECT * FROM messages WHERE id=?').get(p.msg_id);
  res.json(m ? { ...p, message: m } : null);
});
router.delete('/pin/:peer', (req, res) => {
  db.prepare('DELETE FROM private_pins WHERE pair_key=?').run(pairKey(req.userId, Number(req.params.peer)));
  res.json({ ok: true });
});
/* 定时消息 */
router.post('/schedule-msg', (req, res) => {
  const toId = Number(req.body.toId);
  const at = Number(req.body.send_at);
  const content = String(req.body.content || '').slice(0, 500);
  if (!toId || !content || !at || at < Date.now() + 5000) return res.status(400).json({ msg: '参数不对（至少 5 秒后）' });
  { const dmp = require('../utils/dm-privacy');
    const fo = dmp.checkFanout(req.userId, toId);
    if (!fo.ok) return res.status(429).json({ code: fo.code, msg: fo.msg, retry_after_sec: fo.retry_after_sec });
    const gate = dmp.canDm(req.userId, toId);
    if (!gate.ok) return res.status(403).json({ code: gate.code, msg: gate.msg, dm_scope: gate.scope }); }
  const info = db.prepare('INSERT INTO scheduled_msgs(from_id, to_id, content, send_at, created_at) VALUES (?,?,?,?,?)').run(req.userId, toId, content, at, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/schedule-msg', (req, res) => res.json(db.prepare('SELECT * FROM scheduled_msgs WHERE from_id=? AND sent=0 ORDER BY send_at').all(req.userId)));
router.delete('/schedule-msg/:id', (req, res) => {
  db.prepare('DELETE FROM scheduled_msgs WHERE id=? AND from_id=? AND sent=0').run(req.params.id, req.userId);
  res.json({ ok: true });
});
/* 骰子 / 石头剪刀布（服务端出结果，防作弊） */
router.post('/play', (req, res) => {
  const peer = Number(req.body.peerId);
  if (!peer) return res.status(400).json({ msg: '参数错误' });
  { const dmp = require('../utils/dm-privacy');
    const fo = dmp.checkFanout(req.userId, peer);
    if (!fo.ok) return res.status(429).json({ code: fo.code, msg: fo.msg, retry_after_sec: fo.retry_after_sec });
    const gate = dmp.canDm(req.userId, peer);
    if (!gate.ok) return res.status(403).json({ code: gate.code, msg: gate.msg, dm_scope: gate.scope }); }
  const kind = req.body.kind === 'rps' ? 'rps' : 'dice';
  const mine = kind === 'dice' ? 1 + Math.floor(Math.random() * 6) : ['✊ 石头', '✌️ 剪刀', '🖐 布'][Math.floor(Math.random() * 3)];
  const theirs = kind === 'dice' ? 1 + Math.floor(Math.random() * 6) : ['✊ 石头', '✌️ 剪刀', '🖐 布'][Math.floor(Math.random() * 3)];
  const content = JSON.stringify({ kind, mine, theirs, from: req.userId });
  const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,?,?,?)').run(req.userId, peer, kind, content, Date.now());
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid));
  try { const io = require('../utils/io').getIo(); if (io) { io.to('room:user:' + peer).emit('private:new', msg); io.to('room:user:' + req.userId).emit('private:echo', msg); } } catch {}
  try { require('../utils/spark').touchSpark(req.userId, peer, require('../utils/io').getIo()); } catch {}
  res.json({ ok: true, msg });
});
/* 相识纪念日 */
router.get('/frienday/:peer', (req, res) => {
  const f = db.prepare('SELECT created_at FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, Number(req.params.peer));
  if (!f) return res.json({ days: 0 });
  const days = Math.floor((Date.now() - f.created_at) / 86400000);
  res.json({ days, since: f.created_at, next_milestone: [100, 200, 365, 520, 730, 1000].find(m => m > days) || null });
});
/* ---------- 借条 ---------- */
router.post('/iou', (req, res) => {
  const toId = Number(req.body.toId);
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  const days = Math.max(1, Math.min(365, Number(req.body.days) || 30));
  if (!toId || amount <= 0) return res.status(400).json({ msg: '参数不对' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, amount, 'iou_out', toId, '', '借条借出')) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'iou_out') });
  wallet.credit(toId, amount, 'iou_in', req.userId, '', '收到借条借款');
  const info = db.prepare("INSERT INTO ious(from_id, to_id, amount_cents, note, due_at, status, created_at) VALUES (?,?,?,?,?,'active',?)")
    .run(req.userId, toId, amount, String(req.body.note || '').slice(0, 100), Date.now() + days * 86400000, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/iou', (req, res) => {
  res.json({
    lent: db.prepare('SELECT i.*, u.username peer_name FROM ious i LEFT JOIN users u ON u.id=i.to_id WHERE i.from_id=? ORDER BY i.id DESC').all(req.userId),
    borrowed: db.prepare('SELECT i.*, u.username peer_name FROM ious i LEFT JOIN users u ON u.id=i.from_id WHERE i.to_id=? ORDER BY i.id DESC').all(req.userId),
  });
});
router.post('/iou/:id/repay', (req, res) => {
  const iou = db.prepare('SELECT * FROM ious WHERE id=? AND to_id=? AND status=\'active\'').get(req.params.id, req.userId);
  if (!iou) return res.status(404).json({ msg: '借条不存在' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, iou.amount_cents, 'iou_repay', iou.from_id, '', '归还借条')) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, iou.amount_cents, 'iou_repay') });
  wallet.credit(iou.from_id, iou.amount_cents, 'iou_back', req.userId, '', '借条收回');
  db.prepare("UPDATE ious SET status='repaid' WHERE id=?").run(iou.id);
  require('../utils/credit').changeScore(req.userId, iou.due_at >= Date.now() ? 5 : 2, '归还借条');
  res.json({ ok: true });
});
/* ---------- 共同存钱罐 ---------- */
router.post('/shared-jar', (req, res) => {
  const peer = Number(req.body.peerId);
  if (!peer || peer === req.userId) return res.status(400).json({ msg: '选个好友一起存（不能选自己）' });
  const _pu = db.prepare('SELECT id,status FROM users WHERE id=?').get(peer);
  if (!_pu || _pu.status !== 'active') return res.status(400).json({ msg: '对方不存在或不可用' });
  const info = db.prepare('INSERT INTO shared_jars(name, a, b, target_cents, created_at) VALUES (?,?,?,?,?)')
    .run(String(req.body.name || '我们的存钱罐').slice(0, 30), req.userId, peer, Math.max(0, Math.floor(Number(req.body.target_cents) || 0)), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/shared-jar', (req, res) => res.json(db.prepare('SELECT j.*, u.username a_name, v.username b_name FROM shared_jars j LEFT JOIN users u ON u.id=j.a LEFT JOIN users v ON v.id=j.b WHERE j.a=? OR j.b=? ORDER BY j.id DESC').all(req.userId, req.userId)));
router.post('/shared-jar/:id/in', idemMiddleware(req => 'f8:sjar-in:' + req.params.id), (req, res) => {
  const j = db.prepare('SELECT * FROM shared_jars WHERE id=? AND (a=? OR b=?)').get(req.params.id, req.userId, req.userId);
  if (!j) return res.status(404).json({ msg: '罐子不存在' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0) return res.status(400).json({ msg: '存入金额不对' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, amount, 'jar_shared_in', 0, 'sjar_' + j.id, '共同存钱罐存入：' + j.name)) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'jar_shared_in') });
  db.prepare('UPDATE shared_jars SET balance_cents=balance_cents+? WHERE id=?').run(amount, j.id);
  res.json({ ok: true, balance_cents: j.balance_cents + amount });
});
/* 共同存钱罐取出（round15 补断点：旧版只有存入没有取出，钱进不出）。
   规则：任一成员可取到自己钱包（≤罐内余额），需支付密码，取出后另一位成员收到站内提醒，全程走账本。 */
router.post('/shared-jar/:id/out', idemMiddleware(req => 'f8:sjar-out:' + req.params.id), (req, res) => {
  const j = db.prepare('SELECT * FROM shared_jars WHERE id=? AND (a=? OR b=?)').get(req.params.id, req.userId, req.userId);
  if (!j) return res.status(404).json({ msg: '罐子不存在' });
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (amount <= 0 || amount > (j.balance_cents || 0)) return res.status(400).json({ msg: '取出金额不对（罐里现有 ¥' + ((j.balance_cents || 0) / 100).toFixed(2) + '）' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  db.prepare('UPDATE shared_jars SET balance_cents=balance_cents-? WHERE id=?').run(amount, j.id);
  wallet.credit(req.userId, amount, 'jar_shared_out', 0, 'sjar_' + j.id, '共同存钱罐取出：' + j.name);
  const peer = j.a === req.userId ? j.b : j.a;
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(peer, `🐷 共同存钱罐「${j.name}」被对方取出了 ¥${(amount / 100).toFixed(2)}，罐里还剩 ¥${((j.balance_cents - amount) / 100).toFixed(2)}`, Date.now()); } catch {}
  res.json({ ok: true, balance_cents: j.balance_cents - amount });
});
/* ---------- 52 周存钱挑战 ---------- */
try { db.exec('ALTER TABLE save_challenges ADD COLUMN withdrawn INTEGER DEFAULT 0'); } catch {}
router.get('/challenge', (req, res) => {
  const rows = db.prepare('SELECT * FROM save_challenges WHERE user_id=? ORDER BY week_no').all(req.userId);
  const doneWeeks = rows.map(r => r.week_no);
  const next = doneWeeks.length ? Math.max(...doneWeeks) + 1 : 1;
  res.json({ done: rows, next_week: next, next_amount_cents: next * 100, total_cents: rows.reduce((a, r) => a + r.amount_cents, 0), available_cents: rows.filter(r => !r.withdrawn).reduce((a, r) => a + r.amount_cents, 0) });
});
router.post('/challenge/do', idemMiddleware('f8:challenge-do'), (req, res) => {
  const rows = db.prepare('SELECT week_no FROM save_challenges WHERE user_id=?').all(req.userId);
  const next = rows.length ? Math.max(...rows.map(r => r.week_no)) + 1 : 1;
  if (next > 52) return res.status(400).json({ msg: '挑战已完成，封神！' });
  const amount = next * 100;
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  if (!wallet.debit(req.userId, amount, 'challenge', 0, '', '52周挑战第' + next + '周')) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'challenge') });
  db.prepare('INSERT INTO save_challenges(user_id, week_no, amount_cents, created_at) VALUES (?,?,?,?)').run(req.userId, next, amount, Date.now());
  res.json({ ok: true, week_no: next, amount_cents: amount });
});
/* fix1302 52周钱能取出:已存周次金额可随时全额取回钱包(验支付密码+幂等),取回后该周标记withdrawn不可重复取 */
router.post('/challenge/withdraw', idemMiddleware('f8:challenge-withdraw'), (req, res) => {
  const rows = db.prepare('SELECT * FROM save_challenges WHERE user_id=? AND COALESCE(withdrawn,0)=0').all(req.userId);
  const total = rows.reduce((a, r) => a + r.amount_cents, 0);
  if (total <= 0) return res.status(400).json({ msg: '挑战罐里没有可取的钱' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json(pw);
  db.exec('BEGIN IMMEDIATE');
  try {
    const upd = db.prepare('UPDATE save_challenges SET withdrawn=1 WHERE user_id=? AND COALESCE(withdrawn,0)=0').run(req.userId);
    if (!upd.changes) { db.exec('ROLLBACK'); return res.status(400).json({ msg: '挑战罐里没有可取的钱' }); }
    wallet.credit(req.userId, total, 'challenge_back', 0, '', '52周挑战取回 ¥' + (total / 100).toFixed(2));
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} return res.status(500).json({ msg: '取回失败，请重试' }); }
  res.json({ ok: true, amount_cents: total });
});
module.exports = router;
/* 定时消息发送器（server.js 每 20 秒调一次） */
module.exports.runScheduled = function () {
  const due = db.prepare('SELECT * FROM scheduled_msgs WHERE sent=0 AND send_at<=?').all(Date.now());
  due.forEach(s => {
    const info = db.prepare('INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?,\'text\',?,?)').run(s.from_id, s.to_id, s.content, Date.now());
    db.prepare('UPDATE scheduled_msgs SET sent=1 WHERE id=?').run(s.id);
    try { const io = require('../utils/io').getIo(); const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(Number(info.lastInsertRowid)); if (io && msg) { io.to('room:user:' + s.to_id).emit('private:new', msg); io.to('room:user:' + s.from_id).emit('private:echo', msg); } } catch {}
  });
};
