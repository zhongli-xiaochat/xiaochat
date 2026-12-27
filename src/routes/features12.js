/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// PWA 推送订阅 / 数据导出与注销 / 群游戏（成语接龙·你画我猜）/ 商家入驻与店铺
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { IDIOMS, DRAW_WORDS } = require('../data/idioms');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
router.use(auth);
/* ---------- Web Push ---------- */
router.get('/push/key', (req, res) => {
  const key = require('../utils/push').ensureKeys();
  res.json({ key });
});
router.post('/push/subscribe', (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys || !keys.p256dh || !keys.auth) return res.status(400).json({ msg: '订阅参数不完整' });
  db.prepare('INSERT INTO push_subs(user_id, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id')
    .run(req.userId, String(endpoint), String(keys.p256dh), String(keys.auth), Date.now());
  res.json({ ok: true });
});
router.post('/push/unsubscribe', (req, res) => {
  db.prepare('DELETE FROM push_subs WHERE user_id=? AND endpoint=?').run(req.userId, String((req.body || {}).endpoint || ''));
  res.json({ ok: true });
});
/* ---------- 我的数据导出 / 注销 ---------- */
router.get('/me/export', (req, res) => {
  const uid = req.userId;
  const data = {
    profile: db.prepare('SELECT id, account, username, gender, age, interests, signature, region, created_at FROM users WHERE id=?').get(uid),
    messages_sent: db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=?').get(uid).c,
    moments: db.prepare('SELECT id, content, created_at FROM moments WHERE user_id=? ORDER BY id DESC LIMIT 500').all(uid),
    friends: db.prepare('SELECT friend_id, created_at FROM friends WHERE user_id=?').all(uid),
    wallet_txns: db.prepare('SELECT type, amount_cents, note, created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 500').all(uid),
    exported_at: new Date().toISOString(),
  };
  res.setHeader('Content-Disposition', 'attachment; filename="xiaochat-my-data.json"');
  res.json(data);
});
router.post('/me/delete', (req, res) => {
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.userId);
  if (!require('../utils/crypto1279').verifyPasswordSync(String((req.body || {}).password || ''), u.password_hash)) return res.status(401).json({ msg: '密码不正确，注销已取消' });
  db.prepare("UPDATE users SET status='deleted', username='已注销用户', avatar='', signature='', token_version=COALESCE(token_version,0)+1 WHERE id=?").run(req.userId);
  try { require('../utils/tokens').revokeAllRefresh(req.userId); } catch {}
  db.prepare('DELETE FROM push_subs WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});
/* ---------- 群游戏：成语接龙 ---------- */
const member = (gid, uid) => db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
router.post('/games/idiom/start', (req, res) => {
  const gid = Number(req.body.groupId);
  if (!member(gid, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const first = IDIOMS[Math.floor(Math.random() * IDIOMS.length)];
  db.prepare("UPDATE group_games SET status='ended' WHERE group_id=? AND kind='idiom' AND status='playing'").run(gid);
  const info = db.prepare("INSERT INTO group_games(group_id, kind, state, turn_user, created_at) VALUES (?,?,?,0,?)")
    .run(gid, 'idiom', JSON.stringify({ chain: [first], scores: {} }), Date.now());
  res.json({ ok: true, gameId: Number(info.lastInsertRowid), first });
});
router.get('/games/idiom/:gid', (req, res) => {
  if (!member(req.params.gid, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const g = db.prepare("SELECT * FROM group_games WHERE group_id=? AND kind='idiom' AND status='playing' ORDER BY id DESC LIMIT 1").get(req.params.gid);
  if (!g) return res.json(null);
  res.json({ id: g.id, ...safeObj(g.state) });
});
router.post('/games/idiom/answer', (req, res) => {
  const gid = Number(req.body.groupId);
  if (!member(gid, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const g = db.prepare("SELECT * FROM group_games WHERE group_id=? AND kind='idiom' AND status='playing' ORDER BY id DESC LIMIT 1").get(gid);
  if (!g) return res.status(404).json({ msg: '没有进行中的接龙，先开一局' });
  const state = safeObj(g.state);
  const word = String(req.body.word || '').trim();
  const last = state.chain[state.chain.length - 1];
  if (!IDIOMS.includes(word)) return res.status(400).json({ msg: '词库里没有这个成语，换一个' });
  if (word[0] !== last[last.length - 1]) return res.status(400).json({ msg: `要接「${last[last.length - 1]}」开头的成语` });
  if (state.chain.includes(word)) return res.status(400).json({ msg: '这个成语已经用过了' });
  state.chain.push(word);
  state.scores[req.userId] = (state.scores[req.userId] || 0) + 1;
  db.prepare('UPDATE group_games SET state=? WHERE id=?').run(JSON.stringify(state), g.id);
  res.json({ ok: true, chain: state.chain, scores: state.scores });
});
/* ---------- 群游戏：你画我猜 ---------- */
router.post('/games/draw/start', (req, res) => {
  const gid = Number(req.body.groupId);
  if (!member(gid, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const word = DRAW_WORDS[Math.floor(Math.random() * DRAW_WORDS.length)];
  db.prepare("UPDATE group_games SET status='ended' WHERE group_id=? AND kind='draw' AND status='playing'").run(gid);
  const info = db.prepare("INSERT INTO group_games(group_id, kind, state, turn_user, created_at) VALUES (?,?,?,?,?)")
    .run(gid, 'draw', JSON.stringify({ word, drawer: req.userId }), req.userId, Date.now());
  res.json({ ok: true, gameId: Number(info.lastInsertRowid), word, hint: word.length + ' 个字' });
});
router.get('/games/draw/:gid', (req, res) => {
  const g = db.prepare("SELECT * FROM group_games WHERE group_id=? AND kind='draw' AND status='playing' ORDER BY id DESC LIMIT 1").get(req.params.gid);
  if (!g) return res.json(null);
  const st = safeObj(g.state);
  const isDrawer = st.drawer === req.userId;
  res.json({ id: g.id, drawer: st.drawer, hint: (st.word || '').length + ' 个字', word: isDrawer ? st.word : undefined });
});
router.post('/games/draw/guess', (req, res) => {
  const gid = Number(req.body.groupId);
  if (!member(gid, req.userId)) return res.status(403).json({ msg: '不是群成员' });
  const g = db.prepare("SELECT * FROM group_games WHERE group_id=? AND kind='draw' AND status='playing' ORDER BY id DESC LIMIT 1").get(gid);
  if (!g) return res.status(404).json({ msg: '没有进行中的画猜' });
  const st = safeObj(g.state);
  if (st.drawer === req.userId) return res.status(400).json({ msg: '你是画手，不能猜自己的题' });
  if (String(req.body.guess || '').trim() === st.word) {
    db.prepare("UPDATE group_games SET status='ended' WHERE id=?").run(g.id);
    return res.json({ ok: true, win: true, word: st.word });
  }
  res.json({ ok: true, win: false });
});
/* ---------- 商家入驻 / 店铺 ---------- */
/* (22) 入驻重做：门店信息（分类/位置/营业时间/公告）+ 资质材料（门头照/执照多图/视频）；
   首道菜改为可选；带 shop_id 且是本人被驳回的申请 → 原地更新同一条记录重新提交（两边状态同源）。 */
router.post('/shops/apply', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ msg: '店铺名称必填' });
  /* 菜品价上限 ¥1000（与 merchant 菜品/装扮定价同口径）：天价菜是自买返利造币的放大器 */
  const items = Array.isArray(b.items) ? b.items.slice(0, 20).map(i => ({ name: String(i.name || '').slice(0, 30), price_cents: Math.max(1, Math.floor(Number(i.price_cents) || 0)) })).filter(i => i.name && i.price_cents > 0) : [];
  if (items.some(i => i.price_cents > 100000)) return res.status(400).json({ msg: '菜品价格不能超过 ¥1000' });
  const category = ['餐饮', '饮品', '甜品', '商超'].includes(b.category) ? b.category : '';
  const materials = Array.isArray(b.materials) ? b.materials.map(x => String(x).slice(0, 300)).filter(Boolean).slice(0, 6) : [];
  const fields = [name, JSON.stringify(items), b.kind === '团购' ? '团购' : '外卖', category,
    String(b.location || '').slice(0, 80), String(b.open_hours || '').slice(0, 20), String(b.notice || '').slice(0, 100),
    String(b.cover || '').slice(0, 300), JSON.stringify(materials), String(b.video || '').slice(0, 300)];
  const reId = Number(b.shop_id) || 0;
  if (reId) {
    const old = db.prepare('SELECT * FROM food_shops WHERE id=? AND owner_id=?').get(reId, req.userId);
    if (!old) return res.status(404).json({ msg: '申请不存在' });
    if (old.status === 'approved') return res.status(400).json({ msg: '店铺已通过审核，去商家中心经营吧' });
    db.prepare(`UPDATE food_shops SET name=?, items=?, kind=?, category=?, location=?, open_hours=?, notice=?, cover=?, materials=?, video=?,
      status='pending', reject_reason='', updated_at=? WHERE id=?`).run(...fields, Date.now(), reId);
    return res.json({ ok: true, id: reId, status: 'pending', reapplied: true });
  }
  const info = db.prepare(`INSERT INTO food_shops(owner_id, name, items, kind, category, location, open_hours, notice, cover, materials, video, status, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)`)
    .run(req.userId, ...fields, Date.now(), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), status: 'pending' });
});
router.get('/shops/mine', (req, res) => res.json(db.prepare('SELECT * FROM food_shops WHERE owner_id=? ORDER BY id DESC').all(req.userId)));
module.exports = router;
