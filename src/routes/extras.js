/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 扩展功能：邀请码解锁 / 保险箱 / 举报 / 群投票 / 表情包 / 消息置顶 / 公告 / 全局搜索
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();
const { safeArr } = require('../utils/safeparse1298');
const now = () => Date.now();

/* ---------- 邀请码解锁 ---------- */
const FEATURES = { vault: '保险箱', hd: '原画质发送', kitty_vip: '专属装扮', wallet: '钱包（转账/红包）' };
const { isUnlocked, vaultLimit, vipLevel } = require('../utils/vip');
router.get('/invite/features', auth, (req, res) => {
  const unlocked = Object.keys(FEATURES).filter(f => isUnlocked(req.userId, f));
  res.json({ features: FEATURES, unlocked, vipLevel: vipLevel(req.userId) });
});
const redeemHits = new Map();
/* 兑换发放：会员码的到期叠加口径与商城购买一致（同级或更高级未过期则顺延，否则从现在起算） */
function grantVipByCode(uid, level, days) {
  const u = db.prepare('SELECT vip_until, vip_level FROM users WHERE id=?').get(uid);
  const nowTs = Date.now();
  const stillValid = u && u.vip_until && u.vip_until > nowTs;
  const base = (stillValid && (u.vip_level || 0) >= level) ? u.vip_until : nowTs;
  const keepLevel = stillValid ? Math.max(u.vip_level || 0, level) : level;
  const until = base + days * 86400000;
  db.prepare('UPDATE users SET vip_level=?, vip_until=? WHERE id=?').run(keepLevel, until, uid);
  return until;
}
router.post('/invite/redeem', auth, (req, res) => {
  const gate = require('./fix1278').redeemGate(req); // v1.23.47 连错5次强制滑块
  if (gate) return res.status(429).json(gate);
  const hits = (redeemHits.get(req.userId) || []).filter(t => Date.now() - t < 60000);
  if (hits.length >= 10) return res.status(429).json({ msg: '尝试太频繁，请 1 分钟后再试' });
  hits.push(Date.now());
  redeemHits.set(req.userId, hits);
  const code = String(req.body.code || '').trim();
  const wantFeature = String(req.body.feature || ''); // 旧解锁弹窗会带 feature；通用兑换入口不带
  if (!code) return res.status(400).json({ msg: '请输入邀请码' });
  const row = db.prepare('SELECT * FROM invite_codes WHERE code=?').get(code);
  if (!row || row.disabled) { require('./fix1278').redeemNote(req, false); return res.status(404).json({ msg: '邀请码无效' }); }
  if (row.expires_at && row.expires_at < Date.now()) return res.status(400).json({ msg: '该邀请码已过期' });
  if (row.used_count >= row.max_uses) return res.status(400).json({ msg: '邀请码已被用完' });
  const UNLOCK_TYPES = ['vault', 'hd', 'kitty_vip', 'wallet'];
  if (wantFeature && UNLOCK_TYPES.includes(row.feature) && row.feature !== wantFeature) {
    return res.status(400).json({ msg: '这个邀请码不是解锁该功能的' });
  }
  // 同一用户同一码只能成功兑换一次（消耗型与解锁型都算）
  const dup = db.prepare('SELECT 1 FROM invite_redemptions WHERE code_id=? AND user_id=?').get(row.id, req.userId);
  if (dup) return res.status(400).json({ msg: '你已经兑换过这个邀请码了' });
  const uid = req.userId;
  // (v1.15.2) 先原子占用次数+落兑换记录再发奖，防并发/失败重复兑换
  const claim = db.prepare('UPDATE invite_codes SET used_count=used_count+1 WHERE id=? AND used_count<max_uses').run(row.id);
  if (!claim.changes) return res.status(400).json({ msg: '邀请码已被用完' });
  try { db.prepare('INSERT INTO invite_redemptions(code_id, user_id, redeemed_at) VALUES (?,?,?)').run(row.id, uid, now()); }
  catch { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); return res.status(400).json({ msg: '你已经兑换过这个邀请码了' }); }
  let msg = '兑换成功 🎉';
  if (UNLOCK_TYPES.includes(row.feature)) {
    const already = db.prepare('SELECT 1 FROM user_unlocks WHERE user_id=? AND feature=?').get(uid, row.feature);
    if (already) { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); db.prepare('DELETE FROM invite_redemptions WHERE code_id=? AND user_id=?').run(row.id, uid); return res.json({ ok: true, msg: '已经解锁过了' }); } // (v1.15.2) 未实际兑换退回占用
    db.prepare('INSERT INTO user_unlocks(user_id, feature, unlocked_at) VALUES (?,?,?)').run(uid, row.feature, now());
    msg = '解锁成功 🎉 已解锁「' + (FEATURES[row.feature] || row.feature) + '」';
  } else if (row.feature === 'unlock_all') {
    const { FEATURE_CATALOG } = require('../utils/vip');
    const gated = FEATURE_CATALOG.filter(f => f.gated).map(f => f.key);
    const ins = db.prepare('INSERT OR IGNORE INTO user_unlocks(user_id, feature, unlocked_at) VALUES (?,?,?)');
    gated.forEach(f => ins.run(uid, f, now()));
    msg = '🎉 全功能解锁成功：保险箱 / 原画质发送 / 专属装扮 已全部开通';
  } else if (row.feature === 'loan_cash') {
    require('./wallet').credit(uid, 10000000, 'invite_loan', 0, 'INV' + row.id, '邀请码到账 ¥100,000');
    msg = '💰 兑换成功：¥100,000 已入账你的钱包';
  } else if (row.feature === 'balance') {
    if (!(row.amount_cents > 0)) { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); db.prepare('DELETE FROM invite_redemptions WHERE code_id=? AND user_id=?').run(row.id, uid); return res.status(400).json({ msg: '该邀请码金额配置异常，请联系管理员' }); }
    require('./wallet').credit(uid, row.amount_cents, 'invite_balance', 0, 'INV' + row.id, '邀请码余额到账');
    msg = '💰 兑换成功：¥' + (row.amount_cents / 100).toFixed(2) + ' 已入账你的钱包';
  } else if (row.feature === 'vip' || row.feature === 'svip') {
    const level = row.feature === 'svip' ? 2 : 1;
    const days = Math.max(1, row.days || 30);
    const until = grantVipByCode(uid, level, days);
    msg = '👑 兑换成功：' + (level === 2 ? 'SVIP' : 'VIP') + ' ' + days + ' 天已开通，到期 ' + new Date(until).toLocaleDateString('zh-CN');
  } else if (row.feature === 'points') {
    if (!(row.points > 0)) { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); db.prepare('DELETE FROM invite_redemptions WHERE code_id=? AND user_id=?').run(row.id, uid); return res.status(400).json({ msg: '该邀请码点券配置异常，请联系管理员' }); }
    const r = db.prepare('SELECT * FROM live_points WHERE user_id=?').get(uid);
    if (!r) db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,?,?)').run(uid, row.points, now());
    else db.prepare('UPDATE live_points SET balance=balance+?, updated_at=? WHERE user_id=?').run(row.points, now(), uid);
    msg = '🎟 兑换成功：' + row.points + ' 点券已到账（直播间可用）';
  } else if (row.feature === 'growth') {
    if (!(row.growth > 0)) { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); db.prepare('DELETE FROM invite_redemptions WHERE code_id=? AND user_id=?').run(row.id, uid); return res.status(400).json({ msg: '该邀请码成长值配置异常，请联系管理员' }); }
    require('../utils/growth').addGrowth(uid, row.growth);
    msg = '🌱 兑换成功：成长值 +' + row.growth + ' 已到账';
  } else {
    { db.prepare('UPDATE invite_codes SET used_count=used_count-1 WHERE id=?').run(row.id); db.prepare('DELETE FROM invite_redemptions WHERE code_id=? AND user_id=?').run(row.id, uid); return res.status(400).json({ msg: '该邀请码类型暂不支持兑换' }); }
  }
  require('./fix1278').redeemNote(req, true);
  res.json({ ok: true, msg }); // (v1.15.2) 占用与记录已在发奖前原子完成
});


/* ---------- 保险箱（邀请码解锁 + PIN/手势双验证） ---------- */
function vaultGuard(req, res, next) {
  if (!isUnlocked(req.userId, 'vault')) return res.status(403).json({ msg: '保险箱未解锁，请先输入邀请码解锁', locked: true });
  const t = req.headers['x-vault-token'];
  if (!t) return res.status(401).json({ msg: '请先验证保险箱密码', needVerify: true });
  try {
    const p = jwt.verify(t, JWT_SECRET, { algorithms: ['HS256'] });
    if (!p.vault || p.uid !== req.userId || (p.aud && p.aud !== 'xiaochat-vault')) throw new Error('bad'); // (v1.15.2)
    next();
  } catch { res.status(401).json({ msg: '保险箱验证已过期，请重新验证', needVerify: true }); }
}
router.get('/vault/status', auth, (req, res) => {
  const u = db.prepare('SELECT vault_pin, vault_pattern FROM users WHERE id=?').get(req.userId);
  res.json({
    unlocked: isUnlocked(req.userId, 'vault'),
    hasPin: !!u.vault_pin, hasPattern: !!u.vault_pattern,
  });
});
router.post('/vault/setup', auth, (req, res) => {
  if (!isUnlocked(req.userId, 'vault')) return res.status(403).json({ msg: '请先用邀请码解锁保险箱' });
  const { pin, pattern } = req.body;
  const sets = [], vals = [];
  if (pin !== undefined) {
    if (!/^\d{4}$|^\d{6}$/.test(String(pin))) return res.status(400).json({ msg: '密码必须是 4 位或 6 位数字' });
    sets.push('vault_pin=?'); vals.push(bcrypt.hashSync(String(pin), 10));
  }
  if (pattern !== undefined) {
    const p = String(pattern);
    if (!/^[0-8]{4,9}$/.test(p) || new Set(p).size !== p.length) return res.status(400).json({ msg: '手势至少连 4 个点且不能重复' });
    sets.push('vault_pattern=?'); vals.push(bcrypt.hashSync(p, 10));
  }
  if (!sets.length) return res.status(400).json({ msg: '没有要设置的内容' });
  vals.push(req.userId);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...vals);
  res.json({ ok: true });
});
const vaultFails = new Map();
router.post('/vault/verify', auth, (req, res) => {
  if (!isUnlocked(req.userId, 'vault')) return res.status(403).json({ msg: '请先用邀请码解锁保险箱' });
  const f = vaultFails.get(req.userId);
  if (f && f.lockUntil > Date.now()) return res.status(429).json({ msg: '保险箱已锁定，请 10 分钟后再试' });
  const u = db.prepare('SELECT vault_pin, vault_pattern FROM users WHERE id=?').get(req.userId);
  const { pin, pattern } = req.body;
  let ok = false;
  if (pin && u.vault_pin) ok = bcrypt.compareSync(String(pin), u.vault_pin);
  if (!ok && pattern && u.vault_pattern) ok = bcrypt.compareSync(String(pattern), u.vault_pattern);
  if (!ok) {
    const cur = vaultFails.get(req.userId) || { count: 0, lockUntil: 0 };
    cur.count++;
    if (cur.count >= 5) { cur.lockUntil = Date.now() + 10 * 60000; cur.count = 0; }
    vaultFails.set(req.userId, cur);
    return res.status(401).json({ msg: '密码或手势不正确' });
  }
  vaultFails.delete(req.userId);
  const token = jwt.sign({ uid: req.userId, vault: 1, iss: 'xiaochat', aud: 'xiaochat-vault' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '30m' }); // (v1.15.2) 专用 aud，防当登录令牌用
  res.json({ ok: true, vaultToken: token });
});
router.get('/vault/items', auth, vaultGuard, (req, res) => {
  res.json(db.prepare('SELECT * FROM vault_items WHERE user_id=? ORDER BY id DESC LIMIT 300').all(req.userId));
});
router.post('/vault/items', auth, vaultGuard, (req, res) => {
  const { kind, url, snapshot } = req.body;
  if (!['image', 'video', 'message'].includes(kind)) return res.status(400).json({ msg: '类型不对' });
  const cnt = db.prepare('SELECT COUNT(*) c FROM vault_items WHERE user_id=?').get(req.userId).c;
  if (cnt >= vaultLimit(req.userId)) return res.status(400).json({ msg: `保险箱已满（当前等级上限 ${vaultLimit(req.userId)} 件，VIP 200 件、SVIP 不限量）` });
  const info = db.prepare('INSERT INTO vault_items(user_id, kind, url, snapshot, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, kind, String(url || ''), String(snapshot || '').slice(0, 2000), now());
  res.json({ id: info.lastInsertRowid });
});
router.delete('/vault/items/:id', auth, vaultGuard, (req, res) => {
  db.prepare('DELETE FROM vault_items WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

/* ---------- 举报 ---------- */
router.post('/reports', auth, (req, res) => {
  const { targetType, targetId, reason } = req.body;
  if (!['user', 'message', 'moment'].includes(targetType)) return res.status(400).json({ msg: '举报类型不对' });
  db.prepare('INSERT INTO reports(reporter_id, target_type, target_id, reason, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, targetType, Number(targetId) || 0, String(reason || '').slice(0, 300), now());
  // (36·G) 公域内容被举报 → 进 AI 语义复核队列（仅建议，管理员处置）；私聊 message 目标在钩子内显式跳过
  try { require('./ai36').reviewFromReport(req.userId, targetType, Number(targetId) || 0); } catch {}
  // 灵动通知条：新举报合并推送到后台（同 type 已有活动则更新计数，不刷屏）
  try {
    const pending = db.prepare("SELECT COUNT(*) c FROM reports WHERE status='pending'").get().c;
    require('../utils/activities').notifyGlobal({
      type: 'report', title: '新举报待处理', subtitle: `当前共 ${pending} 条待处理举报`, priority: 30,
      payload: { tab: 'reports', pending },
    });
  } catch {}
  res.json({ ok: true });
});

/* ---------- 群投票 ---------- */
function groupMember(gid, uid) {
  return db.prepare('SELECT * FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
}
function pollOut(p, uid) {
  const votes = db.prepare('SELECT option_idx, COUNT(*) c FROM poll_votes WHERE poll_id=? GROUP BY option_idx').all(p.id);
  const counts = safeArr(p.options).map((_, i) => (votes.find(v => v.option_idx === i) || {}).c || 0);
  const mine = db.prepare('SELECT option_idx FROM poll_votes WHERE poll_id=? AND user_id=?').get(p.id, uid);
  const out = { ...p, options: safeArr(p.options), counts, total: counts.reduce((a, b) => a + b, 0), myVote: mine ? mine.option_idx : -1 };
  // 实名投票公开投票人；匿名投票只给票数，保护隐私
  if (!p.anonymous) {
    const rows = db.prepare('SELECT v.option_idx, u.username FROM poll_votes v LEFT JOIN users u ON u.id=v.user_id WHERE v.poll_id=?').all(p.id);
    out.voters = rows.map(r => ({ option: r.option_idx, name: r.username }));
  }
  return out;
}
router.post('/groups/:id/polls', auth, (req, res) => {
  if (!groupMember(req.params.id, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const question = String(req.body.question || '').trim();
  const options = (req.body.options || []).map(o => String(o).trim()).filter(Boolean).slice(0, 8);
  if (!question || options.length < 2) return res.status(400).json({ msg: '投票要有问题和至少 2 个选项' });
  const info = db.prepare('INSERT INTO polls(group_id, creator_id, question, options, created_at, anonymous) VALUES (?,?,?,?,?,?)')
    .run(req.params.id, req.userId, question.slice(0, 200), JSON.stringify(options), now(), req.body.anonymous ? 1 : 0);
  res.json(pollOut(db.prepare('SELECT * FROM polls WHERE id=?').get(info.lastInsertRowid), req.userId));
});
router.get('/groups/:id/polls', auth, (req, res) => {
  if (!groupMember(req.params.id, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  res.json(db.prepare('SELECT * FROM polls WHERE group_id=? ORDER BY id DESC LIMIT 30').all(req.params.id).map(p => pollOut(p, req.userId)));
});
router.post('/groups/:id/polls/:pid/vote', auth, (req, res) => {
  if (!groupMember(req.params.id, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const idx = Number(req.body.optionIdx);
  const poll = db.prepare('SELECT * FROM polls WHERE id=? AND group_id=?').get(req.params.pid, req.params.id);
  if (!poll || idx < 0 || idx >= safeArr(poll.options).length) return res.status(400).json({ msg: '选项不对' });
  db.prepare('INSERT INTO poll_votes(poll_id, user_id, option_idx) VALUES (?,?,?) ON CONFLICT(poll_id, user_id) DO UPDATE SET option_idx=excluded.option_idx')
    .run(poll.id, req.userId, idx);
  res.json(pollOut(poll, req.userId));
});

/* ---------- 自定义表情包 ---------- */
router.get('/stickers', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM stickers WHERE user_id=? ORDER BY id DESC LIMIT 120').all(req.userId));
});
router.post('/stickers', auth, (req, res) => {
  const url = String(req.body.url || '');
  if (!url.startsWith('/uploads/')) return res.status(400).json({ msg: '地址不对' });
  const info = db.prepare('INSERT INTO stickers(user_id, url, created_at) VALUES (?,?,?)').run(req.userId, url, now());
  res.json({ id: info.lastInsertRowid, url });
});
router.delete('/stickers/:id', auth, (req, res) => {
  db.prepare('DELETE FROM stickers WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

/* ---------- 消息置顶 ---------- */
function canAccessScope(scope, scopeId, uid) {
  if (scope === 'private') return true; // 私聊双方由消息归属校验
  return !!groupMember(scopeId, uid);
}
/* (R9) 置顶权限收口：群聊（含班级群）只有群主/管理员能置顶/取消，且被置顶消息必须确实属于该会话；
   此前任何群成员可置顶任意 ID 的消息、DELETE 甚至不校验会话归属，可跨群乱删他人置顶。
   私聊维持双方均可置顶（消息归属校验兜底）。操作后经 Socket 向群房间广播，成员端实时刷新置顶条。 */
function pinCheck(scope, scopeId, messageId, uid) {
  if (scope === 'group') {
    const m = groupMember(scopeId, uid);
    if (!m) return { err: 403, msg: '不是群成员' };
    if (m.role !== 'owner' && m.role !== 'admin') return { err: 403, msg: '只有群主或管理员可以置顶' };
    const msg = db.prepare('SELECT id FROM messages_group WHERE id=? AND group_id=?').get(messageId, scopeId);
    if (!msg) return { err: 404, msg: '消息不存在或不属于本群' };
    return { ok: true };
  }
  if (scope === 'private') {
    const msg = db.prepare('SELECT id FROM messages WHERE id=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))')
      .get(messageId, uid, scopeId, scopeId, uid);
    if (!msg) return { err: 404, msg: '消息不存在或不属于本会话' };
    return { ok: true };
  }
  return { err: 400, msg: 'scope 非法' };
}
function emitPin(scope, scopeId, event, payload) {
  if (scope !== 'group') return;
  try { const io = require('../utils/io').getIo(); if (io) io.to('group:' + scopeId).emit(event, { groupId: scopeId, ...payload }); } catch {}
}
router.get('/pins', auth, (req, res) => {
  const { scope, scopeId } = req.query;
  const sid = Number(scopeId);
  if (!['group', 'private'].includes(scope) || !Number.isInteger(sid) || sid <= 0) return res.status(400).json({ msg: '参数不对' });
  if (!canAccessScope(scope, sid, req.userId)) return res.status(403).json({ msg: '无权查看' });
  const table = scope === 'group' ? 'messages_group' : 'messages';
  // 私聊置顶必须限定消息确属本人会话，否则任意用户传 scopeId 即可读他人置顶内容（IDOR）
  const priv = scope === 'private' ? ' AND ((m.from_id=? AND m.to_id=?) OR (m.from_id=? AND m.to_id=?))' : '';
  const args = scope === 'private' ? [scope, sid, req.userId, sid, sid, req.userId] : [scope, sid];
  const rows = db.prepare(`SELECT p.message_id, m.type, m.content, m.created_at FROM pinned_messages p JOIN ${table} m ON m.id=p.message_id WHERE p.scope=? AND p.scope_id=?${priv} ORDER BY p.id DESC`).all(...args);
  res.json(rows);
});
router.post('/pins', auth, (req, res) => {
  const { scope, scopeId, messageId } = req.body || {};
  const chk = pinCheck(scope, Number(scopeId), Number(messageId), req.userId);
  if (!chk.ok) return res.status(chk.err).json({ msg: chk.msg });
  db.prepare('INSERT OR IGNORE INTO pinned_messages(scope, scope_id, message_id, pinned_by, created_at) VALUES (?,?,?,?,?)')
    .run(scope, Number(scopeId), Number(messageId), req.userId, now());
  emitPin(scope, Number(scopeId), 'group:pin', { messageId: Number(messageId), pinnedBy: req.userId });
  res.json({ ok: true });
});
router.delete('/pins', auth, (req, res) => {
  const { scope, scopeId, messageId } = req.body || {};
  const sid = Number(scopeId), mid = Number(messageId);
  if (!['group', 'private'].includes(scope) || !Number.isInteger(sid) || sid <= 0 || !Number.isInteger(mid) || mid <= 0)
    return res.status(400).json({ msg: '参数不对' });
  const chk = pinCheck(scope, sid, mid, req.userId);
  // 与 POST 同口径的权限校验（此前 DELETE 无任何校验，任意登录用户可跨群取消他人置顶）；
  // 额外放行「置顶本人」：收口前普通成员置顶的存量记录，允许其本人取消。
  const row = db.prepare('SELECT pinned_by FROM pinned_messages WHERE scope=? AND scope_id=? AND message_id=?').get(scope, sid, mid);
  const byPinner = !!row && row.pinned_by === req.userId && canAccessScope(scope, sid, req.userId);
  if (!chk.ok && !byPinner) return res.status(chk.err).json({ msg: chk.msg });
  db.prepare('DELETE FROM pinned_messages WHERE scope=? AND scope_id=? AND message_id=?').run(scope, sid, mid);
  emitPin(scope, sid, 'group:unpin', { messageId: mid });
  res.json({ ok: true });
});

/* ---------- 公告（用户侧读取） ---------- */
/* (R9) 关闭状态按用户记在服务端：此前只存浏览器 localStorage，换设备/清缓存后同一公告反复弹。
   关闭后 latest 直接跳过该条（返回下一条未关闭的），前端 localStorage 仅作即时隐藏的缓存。 */
db.exec(`CREATE TABLE IF NOT EXISTS announcement_dismissals (
  user_id INTEGER, announcement_id INTEGER, created_at INTEGER,
  PRIMARY KEY (user_id, announcement_id)
)`);
router.get('/announcements/latest', auth, (req, res) => {
  const t = Date.now();
  const a = db.prepare(`SELECT * FROM announcements
    WHERE (starts_at=0 OR starts_at<=?) AND (ends_at=0 OR ends_at>=?)
      AND NOT EXISTS(SELECT 1 FROM announcement_dismissals d WHERE d.announcement_id=announcements.id AND d.user_id=?)
    ORDER BY id DESC LIMIT 1`).get(t, t, req.userId);
  const w = db.prepare("SELECT value FROM site_settings WHERE key='welcome_msg'").get();
  res.json({ announcement: a || null, welcome: w ? w.value : '' });
});
router.post('/announcements/:id/dismiss', auth, (req, res) => {
  const a = db.prepare('SELECT id FROM announcements WHERE id=?').get(Number(req.params.id));
  if (!a) return res.status(404).json({ msg: '公告不存在' });
  db.prepare('INSERT OR IGNORE INTO announcement_dismissals (user_id, announcement_id, created_at) VALUES (?,?,?)')
    .run(req.userId, a.id, now());
  res.json({ ok: true });
});

/* ---------- 全局聊天记录搜索 ---------- */
router.get('/messages/search-all', auth, (req, res) => {
  const kw = String(req.query.keyword || '').trim();
  if (!kw) return res.json([]);
  const like = '%' + kw + '%';
  const priv = db.prepare(`SELECT m.id, 'private' scope, m.from_id, m.to_id scope_id, m.content, m.created_at, u.username from_name
    FROM messages m JOIN users u ON u.id=m.from_id
    WHERE (m.from_id=? OR m.to_id=?) AND m.type='text' AND m.recalled=0 AND m.content LIKE ? AND m.content NOT LIKE 'E2EE1:%' ORDER BY m.id DESC LIMIT 30`).all(req.userId, req.userId, like);
  const grp = db.prepare(`SELECT m.id, 'group' scope, m.from_id, m.group_id scope_id, m.content, m.created_at, u.username from_name
    FROM messages_group m JOIN users u ON u.id=m.from_id
    JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=?
    WHERE m.type='text' AND m.recalled=0 AND m.content LIKE ? ORDER BY m.id DESC LIMIT 30`).all(req.userId, like);
  res.json([...priv, ...grp].sort((a, b) => b.created_at - a.created_at).slice(0, 40));
});

module.exports = router;
