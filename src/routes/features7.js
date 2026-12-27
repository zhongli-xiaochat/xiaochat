/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 礼物特效（7 种关系祝福）+ 续火花/关系绑定
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { vipLevel } = require('../utils/vip');
const spark = require('../utils/spark');
const router = express.Router();
router.use(auth);

/* 礼物特效种子（后台可改：名称/祝福语/动画/价格） */
const SEED_FX = [
  ['烟花之心·挚友', 'friend', 'fireworks', '愿我们的友谊像烟花一样绚烂长久，有福同享，有难同当！', 5200],
  ['星河告白', 'lover', 'stars', '星河滚烫，你是人间理想。这一片星光，只为你闪烁。', 131400],
  ['永生花海', 'couple', 'petals', '花开一季，爱你一生。愿我们的爱情如花海般浪漫不败。', 131400],
  ['姐妹星光', 'bestie', 'bubbles', '闺蜜是世界上另一个自己，愿你永远闪闪发光，被世界温柔以待。', 6600],
  ['兄弟齐心', 'bro', 'confetti', '兄弟齐心，其利断金！有事喊一声，刀山火海一起闯。', 6600],
  ['金榜题名', 'classmate', 'lanterns', '同窗数载，愿你前程似锦，金榜题名，顶峰相见！', 5200],
  ['福寿安康', 'parents', 'lanterns', '愿父母岁岁平安，福寿安康。您陪我长大，我陪您变老。', 8800],
  ['心心相印', 'lover', 'hearts', '心心相印，岁岁年年。想把全世界的温柔都给你。', 99900],
  ['头像流光·自用', 'self', 'halo', '给自己的头像点一圈流光，好运正在赶来的路上！', 3000],
  ['气泡幻彩·自用', 'self', 'bubbles', '换上幻彩气泡，心情也跟着冒泡啦！', 3000],
];
function seedFx() {
  const c = db.prepare('SELECT COUNT(*) c FROM gift_effects').get().c;
  if (c) return;
  const ins = db.prepare('INSERT INTO gift_effects(name, scene, anim, blessing, price_cents, sort) VALUES (?,?,?,?,?,?)');
  SEED_FX.forEach((s, i) => ins.run(s[0], s[1], s[2], s[3], s[4], i));
}
seedFx();

router.get('/gift-effects', (req, res) => {
  seedFx();
  const svip = vipLevel(req.userId) >= 2;
  res.json({ svip_free: svip, effects: db.prepare('SELECT * FROM gift_effects WHERE enabled=1 ORDER BY sort, id').all()
    .map(e => ({ ...e, final_cents: svip ? 0 : e.price_cents })) });
});
router.post('/gift-effects/send', (req, res) => {
  const fx = db.prepare('SELECT * FROM gift_effects WHERE id=? AND enabled=1').get(Number(req.body.effectId));
  if (!fx) return res.status(404).json({ msg: '特效不存在' });
  const toId = Number(req.body.toId || req.userId);
  const target = db.prepare('SELECT id, username FROM users WHERE id=?').get(toId);
  if (!target) return res.status(404).json({ msg: '对方不存在' });
  const svip = vipLevel(req.userId) >= 2;
  const price = svip ? 0 : fx.price_cents;
  if (price > 0) {
    const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
    if (!pw.ok) return res.status(400).json(pw);
    if (!wallet.debit(req.userId, price, 'giftfx', toId, 'fx_' + fx.id, `送出特效「${fx.name}」给 ${target.username}`)) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, price, 'giftfx') });
  }
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
  const payload = { fx_id: fx.id, name: fx.name, anim: fx.anim, blessing: fx.blessing, scene: fx.scene, from_id: req.userId, from_name: me.username, to_id: toId };
  if (toId !== req.userId) {
    const info = db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (?,?, 'giftfx', ?, ?)")
      .run(req.userId, toId, JSON.stringify(payload), Date.now());
    payload.msg_id = Number(info.lastInsertRowid);
  }
  try {
    const io = require('../utils/io').getIo();
    if (io) { io.to('room:user:' + toId).emit('giftfx:play', payload); if (toId !== req.userId) io.to('room:user:' + req.userId).emit('giftfx:play', { ...payload, self_echo: true }); }
  } catch {}
  res.json({ ok: true, played: payload });
});
/* ---------- 续火花 + 关系 ----------
   (38·AE1) 互相关系双向确认：双边类型（情侣/爱人/闺蜜/兄弟/姐妹/男同/女同）须对方点同意才生效；
   单边信息（备注/标签/分组）仍归个人即时生效，与此分开。邀请以聊天卡片送达对方。 */
function deliverRelCard(fromId, toId, inviteId, type) {
  const me = db.prepare('SELECT username FROM users WHERE id=?').get(fromId);
  const info = db.prepare('INSERT INTO messages (from_id, to_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(fromId, toId, 'rel_invite', (me ? me.username : '一位好友') + '想与你绑定为「' + type + '」', JSON.stringify({ invite_id: inviteId, rel_type: type }), Date.now());
  try { const io = require('../utils/io').getIo(); if (io) io.to('room:user:' + toId).emit('message:new', { id: Number(info.lastInsertRowid), from_id: fromId, to_id: toId, type: 'rel_invite', content: '', extra: { invite_id: inviteId, rel_type: type }, created_at: Date.now(), peer_id: fromId }); } catch {}
  return Number(info.lastInsertRowid);
}
function notifyUser38(uid, text) {
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, text, Date.now()); } catch {}
}
router.get('/spark/:uid', (req, res) => {
  const peer = Number(req.params.uid);
  const pend = spark.pendingRelOf(req.userId, peer);
  res.json({ spark: spark.sparkOf(req.userId, peer), relationship: spark.relationOf(req.userId, peer), types: spark.REL_TYPES, mutual_types: spark.MUTUAL_TYPES, pending: pend ? { type: pend.type, from_me: pend.from_id === req.userId, invite_id: pend.invite_id } : null });
});
router.post('/relationship', (req, res) => {
  const peer = Number(req.body.peerId);
  const type = String(req.body.type || '');
  if (!spark.REL_TYPES.includes(type)) return res.status(400).json({ msg: '关系类型不对' });
  if (!peer || peer === req.userId) return res.status(400).json({ msg: '请选择一位好友' });
  const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, peer);
  if (!isFriend) return res.status(403).json({ msg: '只能和好友绑定关系' });
  const key = spark.pairKey(req.userId, peer);
  if (!spark.MUTUAL_TYPES.includes(type)) {
    // 非双边类型：单边即时生效（旧口径不变）；同时作废该对未处理的互相关系邀请，免得旧卡被点同意后复活旧类型
    db.prepare("UPDATE rel_invites SET status='expired', decided_at=? WHERE pair_key=? AND status='pending'").run(Date.now(), key);
    db.prepare("INSERT INTO relationships(pair_key, a, b, type, set_by, created_at, status) VALUES (?,?,?,?,?,?, 'active') ON CONFLICT(pair_key) DO UPDATE SET type=excluded.type, set_by=excluded.set_by, status='active'")
      .run(key, Math.min(req.userId, peer), Math.max(req.userId, peer), type, req.userId, Date.now());
    return res.json({ ok: true, type, pending: false });
  }
  // 双边类型：已有生效绑定且同类型 → 直接返回；已有待确认 → 不重复发卡
  const cur = db.prepare('SELECT * FROM relationships WHERE pair_key=?').get(key);
  if (cur && cur.status === 'active' && cur.type === type) return res.json({ ok: true, type, pending: false });
  if (cur && cur.status === 'pending') {
    const inv = db.prepare("SELECT * FROM rel_invites WHERE pair_key=? AND status='pending' ORDER BY id DESC LIMIT 1").get(key);
    if (!inv) return res.json({ ok: true, type, pending: true, invite_id: 0, note: '等对方确认' });
    if (inv.type !== type) {
      // (38·AE1 修正) 改换类型时旧邀请作废：不许把旧类型的邀请当成新类型的回执
      // （否则 smoke 的「兄弟→闺蜜→情侣」连续改绑会一直拿着第一张邀请，情侣空间永不开）
      db.prepare("UPDATE rel_invites SET status='expired', decided_at=? WHERE id=?").run(Date.now(), inv.id);
    } else {
      if (inv.from_id === peer) {
        // 对方已先邀我，我再邀即视为同意：直接生效（双向奔赴不用来回发卡）
        db.prepare("UPDATE rel_invites SET status='accepted', decided_at=? WHERE id=?").run(Date.now(), inv.id);
        db.prepare("UPDATE relationships SET status='active' WHERE pair_key=?").run(key);
        notifyUser38(peer, '💞 对方已同意与你绑定为「' + type + '」');
        return res.json({ ok: true, type, pending: false });
      }
      return res.json({ ok: true, type, pending: true, invite_id: inv.id, note: '已发送过邀请，等对方确认' });
    }
  }
  // 拒绝冷却：同对同类型 24h 内被拒过 → 不许反复打扰
  const lastRej = db.prepare("SELECT decided_at FROM rel_invites WHERE pair_key=? AND type=? AND status='rejected' ORDER BY decided_at DESC LIMIT 1").get(key, type);
  if (lastRej && Date.now() - lastRej.decided_at < 24 * 3600000) return res.status(400).json({ msg: '对方最近拒绝过一次，请 24 小时后再试', code: 'REL_COOLDOWN' });
  db.prepare("INSERT INTO relationships(pair_key, a, b, type, set_by, created_at, status) VALUES (?,?,?,?,?,?, 'pending') ON CONFLICT(pair_key) DO UPDATE SET type=excluded.type, set_by=excluded.set_by, status='pending'")
    .run(key, Math.min(req.userId, peer), Math.max(req.userId, peer), type, req.userId, Date.now());
  const inv = db.prepare('INSERT INTO rel_invites(pair_key, from_id, to_id, type, status, created_at) VALUES (?,?,?,?,?,?)')
    .run(key, req.userId, peer, type, 'pending', Date.now());
  deliverRelCard(req.userId, peer, Number(inv.lastInsertRowid), type);
  res.json({ ok: true, type, pending: true, invite_id: Number(inv.lastInsertRowid) });
});
/* 关系邀请：同意 / 拒绝（仅被邀方） */
router.post('/relationship/invite/:id/accept', (req, res) => {
  const inv = db.prepare('SELECT * FROM rel_invites WHERE id=?').get(Number(req.params.id));
  if (!inv || inv.to_id !== req.userId) return res.status(404).json({ msg: '邀请不存在' });
  if (inv.status !== 'pending') return res.status(400).json({ msg: '这张邀请已处理过' });
  db.prepare("UPDATE rel_invites SET status='accepted', decided_at=? WHERE id=?").run(Date.now(), inv.id);
  db.prepare("INSERT INTO relationships(pair_key, a, b, type, set_by, created_at, status) VALUES (?,?,?,?,?,?, 'active') ON CONFLICT(pair_key) DO UPDATE SET type=excluded.type, status='active'")
    .run(inv.pair_key, Math.min(inv.from_id, inv.to_id), Math.max(inv.from_id, inv.to_id), inv.type, inv.from_id, Date.now());
  notifyUser38(inv.from_id, '💞 对方已同意与你绑定为「' + inv.type + '」');
  res.json({ ok: true, type: inv.type });
});
router.post('/relationship/invite/:id/reject', (req, res) => {
  const inv = db.prepare('SELECT * FROM rel_invites WHERE id=?').get(Number(req.params.id));
  if (!inv || inv.to_id !== req.userId) return res.status(404).json({ msg: '邀请不存在' });
  if (inv.status !== 'pending') return res.status(400).json({ msg: '这张邀请已处理过' });
  db.prepare("UPDATE rel_invites SET status='rejected', decided_at=? WHERE id=?").run(Date.now(), inv.id);
  db.prepare("DELETE FROM relationships WHERE pair_key=? AND status='pending'").run(inv.pair_key);
  // 拒绝不通知发起方（不打扰）；发起方看到的仍是未生效状态，24h 内不可重发同类型邀请
  res.json({ ok: true });
});
router.get('/relationship/invites', (req, res) => {
  const rows = db.prepare("SELECT * FROM rel_invites WHERE to_id=? AND status='pending' ORDER BY id DESC LIMIT 20").all(req.userId);
  res.json(rows.map(r => ({ ...r, from_name: (db.prepare('SELECT username FROM users WHERE id=?').get(r.from_id) || {}).username || '' })));
});
router.delete('/relationship/:uid', (req, res) => {
  const peer = Number(req.params.uid);
  const key = spark.pairKey(req.userId, peer);
  const cur = db.prepare('SELECT * FROM relationships WHERE pair_key=?').get(key);
  db.prepare('DELETE FROM relationships WHERE pair_key=?').run(key);
  // (38·AE1 修正) 解除时未处理的邀请置 'expired' 而非 'rejected'：删除不是对方的拒绝，
  // 置 rejected 会误触发 24h REL_COOLDOWN，导致解除后马上重邀同类型被拦（round38 AE26 实测）
  db.prepare("UPDATE rel_invites SET status='expired', decided_at=? WHERE pair_key=? AND status='pending'").run(Date.now(), key);
  if (cur && cur.status === 'active') notifyUser38(peer, '💔 对方已解除与你的「' + cur.type + '」关系绑定，情侣空间已冻结归档');
  res.json({ ok: true });
});
/* (38·AE1) 存量迁移（只跑一次）：此前单边自设的双边类型关系改为「待对方确认」，给对方补发一次确认卡；
   管理员设定的（set_by=0）与非双边类型保持正式生效。 */
try {
  const flag = db.prepare("SELECT value FROM site_settings WHERE key='rel_migrate38_done'").get();
  if (!flag) {
    const rows = db.prepare("SELECT * FROM relationships WHERE status IS NULL OR status='active'").all();
    let n = 0;
    for (const r of rows) {
      if (!spark.MUTUAL_TYPES.includes(r.type) || !r.set_by) continue;
      const other = r.set_by === r.a ? r.b : r.a;
      db.prepare("UPDATE relationships SET status='pending' WHERE pair_key=?").run(r.pair_key);
      const inv = db.prepare('INSERT INTO rel_invites(pair_key, from_id, to_id, type, status, created_at) VALUES (?,?,?,?,?,?)')
        .run(r.pair_key, r.set_by, other, r.type, 'pending', Date.now());
      deliverRelCard(r.set_by, other, Number(inv.lastInsertRowid), r.type);
      n++;
    }
    db.prepare("INSERT INTO site_settings(key, value) VALUES ('rel_migrate38_done','1')").run();
    if (n) console.log('[rel38] 存量关系迁移为待确认：' + n + ' 条，已补发确认卡');
  }
} catch (e) { console.error('[rel38] 迁移失败：', e && e.message); }
router.get('/my-sparks', (req, res) => {
  const rows = db.prepare('SELECT * FROM sparks WHERE a=? OR b=? ORDER BY days DESC LIMIT 30').all(req.userId, req.userId);
  res.json(rows.map(s => {
    const peerId = s.a === req.userId ? s.b : s.a;
    const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(peerId);
    return { peer_id: peerId, peer_name: u ? u.username : '', days: spark.sparkOf(req.userId, peerId).days, relationship: spark.relationOf(req.userId, peerId) };
  }));
});
module.exports = router;
