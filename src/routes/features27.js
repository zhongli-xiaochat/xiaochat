/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f27 直播 + 点券礼物经济 + 房管权限 + 短视频推荐算法 + AI 智能接口。
   红线：全部金额为站内演示币；点券兑换/提现一律走 wallet.js 的 debit/credit（账本哈希链不断）；
   平台抽成/提现手续费比例后台可调（全局 site_settings + 用户级覆盖 users.live_cut_bp / live_withdraw_bp）。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { canUse } = require('../utils/vip');
const { hitSensitive } = require('../utils/words');
const wallet = require('./wallet');
const { pwOrFace } = require('./features46');
const stockTrade27 = require('../utils/stock-trade'); // 股票福袋同走 stock2 T+1（防转赠绕过当日不可卖） // (38·AC1) 手动购买服务端强制验密：无支付密码/扫脸票据一律拒付
const { gifts, byId, CATS } = require('../data/live-gifts');
const router = express.Router();
router.use(auth);

const now = () => Date.now();
const io = () => { try { return require('../utils/io').getIo(); } catch { return null; } };
const { safeArr, safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`
CREATE TABLE IF NOT EXISTS live_points (
  user_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS live_earnings (
  user_id INTEGER PRIMARY KEY, balance_cents INTEGER DEFAULT 0, total_cents INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS live_gift_txns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, room_id INTEGER NOT NULL,
  gift_id TEXT NOT NULL, gift_name TEXT DEFAULT '', count INTEGER DEFAULT 1, points INTEGER DEFAULT 0,
  value_cents INTEGER DEFAULT 0, cut_cents INTEGER DEFAULT 0, host_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lgt_room ON live_gift_txns(room_id, id);
CREATE INDEX IF NOT EXISTS idx_lgt_to ON live_gift_txns(to_id, created_at);
CREATE TABLE IF NOT EXISTS live_mods (
  host_id INTEGER NOT NULL, user_id INTEGER NOT NULL, perms TEXT DEFAULT '{}', created_at INTEGER NOT NULL,
  PRIMARY KEY(host_id, user_id)
);
CREATE TABLE IF NOT EXISTS live_mod_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, host_id INTEGER NOT NULL, room_id INTEGER DEFAULT 0,
  actor_id INTEGER NOT NULL, action TEXT NOT NULL, target_id INTEGER DEFAULT 0, detail TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS live_room_mutes (
  room_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(room_id, user_id)
);
CREATE TABLE IF NOT EXISTS live_room_bans (
  room_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  PRIMARY KEY(room_id, user_id)
);
CREATE TABLE IF NOT EXISTS live_room_pins (
  room_id INTEGER PRIMARY KEY, content TEXT DEFAULT '', by_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS video_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, moment_id INTEGER NOT NULL,
  kind TEXT NOT NULL, watch_ms INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ve_user ON video_events(user_id, id);
CREATE INDEX IF NOT EXISTS idx_ve_moment ON video_events(moment_id, kind);
CREATE TABLE IF NOT EXISTS ai_search_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, q TEXT NOT NULL, created_at INTEGER NOT NULL
);
`);
try { db.exec('ALTER TABLE users ADD COLUMN live_cut_bp INTEGER'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN live_withdraw_bp INTEGER'); } catch {}
try { db.exec('ALTER TABLE live_rooms ADD COLUMN started_at INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE live_rooms ADD COLUMN ended_at INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE live_rooms ADD COLUMN peak_online INTEGER DEFAULT 0'); } catch {}
db.exec(`
CREATE TABLE IF NOT EXISTS live_room_viewers (
  room_id INTEGER NOT NULL, user_id INTEGER NOT NULL, first_at INTEGER NOT NULL,
  PRIMARY KEY(room_id, user_id)
);
CREATE TABLE IF NOT EXISTS live_lucky_bags (
  id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL, host_id INTEGER NOT NULL,
  kind TEXT NOT NULL, total_cents INTEGER DEFAULT 0, total_points INTEGER DEFAULT 0,
  stock_key TEXT DEFAULT '', stock_name TEXT DEFAULT '', stock_cost INTEGER DEFAULT 0, total_shares INTEGER DEFAULT 0,
  count INTEGER NOT NULL, claimed_count INTEGER DEFAULT 0, claimed_cents INTEGER DEFAULT 0,
  claimed_points INTEGER DEFAULT 0, claimed_shares INTEGER DEFAULT 0,
  status TEXT DEFAULT 'open', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS live_lucky_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bag_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  amount_cents INTEGER DEFAULT 0, points INTEGER DEFAULT 0, shares INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(bag_id, user_id)
);
`);
function isAdmin27(uid) {
  const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
  return !!u && (u.role === 'admin' || u.role === 'owner');
}
function maskName(name) {
  const s = String(name || '');
  if (!s) return '神秘观众';
  return [...s][0] + '**';
}
/* 礼物特效家族：按礼物大类映射到原创矢量动效（前端 SVG/Canvas 渲染，不用外部图片） */
const GIFT_FX = { love: 'hearts', flower: 'petals', food: 'sweets', pet: 'paws', car: 'racer', jewel: 'gems', castle: 'castle', star: 'rocket', fest: 'fireworks', royal: 'crown' };
function fxOfGift(g) { return (g && GIFT_FX[g.category]) || 'hearts'; }
/* 直播间特效目录（50 条）：入场 8 / 弹幕样式 10 / 点赞 6 / 礼物 12 / 福袋 6 / 连击 8。
   每条都有前端渲染器与真实触发点（见 public/js/features27.js 的 LVFX 目录，key 一一对应）。 */
const LIVE_FX_CATALOG = [
  // 入场 entrance ×8
  ['enter_plain', '入场·欢迎飘字', 'entrance', '普通观众进房，昵称飘字欢迎'],
  ['enter_vip', '入场·金字横幅', 'entrance', '本房高贡献观众进房，金字横幅'],
  ['enter_svip', '入场·星光横幅', 'entrance', '全站高消费用户进房，星光横幅'],
  ['enter_host', '入场·主播光环', 'entrance', '主播进房/开播，光环头像'],
  ['enter_mod', '入场·房管盾牌', 'entrance', '房管进房，盾牌标识'],
  ['enter_fan1', '入场·榜一驾到', 'entrance', '本房榜一进房，专属横幅'],
  ['enter_return', '入场·老粉回访', 'entrance', '本房送过礼的老粉回房'],
  ['enter_guest', '入场·嘉宾连麦', 'entrance', '连麦/订阅关系进房提示'],
  // 弹幕样式 danmaku ×10
  ['dm_plain', '弹幕·默认白字', 'danmaku', '普通弹幕样式'],
  ['dm_vip', '弹幕·贡献金字', 'danmaku', '本房有贡献观众的金字弹幕'],
  ['dm_svip', '弹幕·星彩渐变', 'danmaku', '高贡献观众渐变彩字弹幕'],
  ['dm_host', '弹幕·主播红字', 'danmaku', '主播弹幕红色描边'],
  ['dm_mod', '弹幕·房管蓝字', 'danmaku', '房管弹幕蓝色'],
  ['dm_fan', '弹幕·粉丝团紫字', 'danmaku', '关注主播的粉丝紫字'],
  ['dm_combo', '弹幕·连击火焰', 'danmaku', '礼物连击时弹幕带火焰尾'],
  ['dm_bag', '弹幕·福袋红字', 'danmaku', '福袋相关系统弹幕红色喜庆风'],
  ['dm_gift', '弹幕·礼物金字', 'danmaku', '送礼播报金字弹幕'],
  ['dm_sys', '弹幕·系统灰字', 'danmaku', '系统消息灰字'],
  // 点赞 like ×6
  ['like_single', '点赞·单颗爱心', 'like', '双击画面出单颗大爱心'],
  ['like_rain', '点赞·连击心雨', 'like', '连续双击触发爱心雨'],
  ['like_big', '点赞·超大爱心', 'like', '长连击触发超大爱心'],
  ['like_bloom', '点赞·心花绽放', 'like', '爱心绽放成花瓣'],
  ['like_ring', '点赞·爱心光环', 'like', '爱心带光环扩散'],
  ['like_star', '点赞·星星爱心', 'like', '爱心与星星混爆'],
  // 礼物 gift ×12
  ['gift_float', '礼物·飘屏小物', 'gift', '小礼物图标飘过画面'],
  ['gift_banner', '礼物·金字横幅', 'gift', '中档礼物横幅播报'],
  ['gift_goldrain', '礼物·金币雨', 'gift', '珠宝类礼物金币雨'],
  ['gift_fireworks', '礼物·全屏烟花', 'gift', '节日类礼物 Canvas 烟花'],
  ['gift_rocket', '礼物·星际火箭', 'gift', '星空类礼物 SVG 火箭升空'],
  ['gift_racer', '礼物·幻影跑车', 'gift', '座驾类礼物 SVG 跑车驶过'],
  ['gift_castle', '礼物·梦幻城堡', 'gift', '城堡类礼物 SVG 城堡升起'],
  ['gift_galaxy', '礼物·星河旋转', 'gift', '高档礼物星河粒子旋转'],
  ['gift_crown', '礼物·帝王皇冠', 'gift', '豪华类礼物 SVG 皇冠加冕'],
  ['gift_petals', '礼物·花海飘落', 'gift', '鲜花类礼物花瓣飘落'],
  ['gift_paws', '礼物·萌宠爪印', 'gift', '萌宠类礼物爪印 trail'],
  ['gift_confetti', '礼物·彩带庆典', 'gift', '甜品/庆典类礼物彩带'],
  // 福袋 luckybag ×6
  ['bag_drop', '福袋·天降福袋', 'luckybag', '福袋发出时从顶部落下'],
  ['bag_ring', '福袋·倒计时光圈', 'luckybag', '福袋卡倒计时光圈收尾提醒'],
  ['bag_coins', '福袋·抢中金币雨', 'luckybag', '抢到现金福袋金币雨'],
  ['bag_open', '福袋·红包开封', 'luckybag', '抢到红包类福袋开封动画'],
  ['bag_refund', '福袋·余量退回', 'luckybag', '福袋到期未抢完，退回提示'],
  ['bag_rain', '福袋·福袋雨', 'luckybag', '大额福袋多个小福袋飘落'],
  // 连击 combo ×8
  ['combo_5', '连击·×5 小火苗', 'combo', '礼物连击 5 触发'],
  ['combo_10', '连击·×10 火焰字', 'combo', '礼物连击 10 触发'],
  ['combo_20', '连击·×20 闪电', 'combo', '礼物连击 20 触发'],
  ['combo_50', '连击·×50 金字塔', 'combo', '礼物连击 50 触发'],
  ['combo_66', '连击·×66 流光', 'combo', '礼物连击 66 触发'],
  ['combo_99', '连击·×99 皇冠连击', 'combo', '礼物连击 99 触发'],
  ['combo_188', '连击·×188 星爆', 'combo', '礼物连击 188 触发'],
  ['combo_520', '连击·×520 爱心风暴', 'combo', '礼物连击 520 触发'],
].map(([key, name, family, desc]) => ({ key, name, family, desc }));
router.get('/live/fx-catalog', (req, res) => res.json(LIVE_FX_CATALOG));

/* ---------- 工具 ---------- */
function getSetting(key, def) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
  if (!r || r.value === '' || r.value == null) return def;
  const n = Number(r.value);
  return Number.isFinite(n) ? n : def;
}
function pointsRate() { return Math.min(1000, Math.max(1, getSetting('points_rate', 10))); }
function pointsOf(uid) {
  let r = db.prepare('SELECT * FROM live_points WHERE user_id=?').get(uid);
  if (!r) { db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,0,?)').run(uid, now()); r = { user_id: uid, balance: 0 }; }
  return r.balance || 0;
}
function earningsOf(uid) {
  let r = db.prepare('SELECT * FROM live_earnings WHERE user_id=?').get(uid);
  if (!r) { db.prepare('INSERT INTO live_earnings(user_id, balance_cents, total_cents, updated_at) VALUES (?,0,0,?)').run(uid, now()); r = { user_id: uid, balance_cents: 0, total_cents: 0 }; }
  return r;
}
function userOf(uid) { return db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(uid); }
function roomOf(id) { return db.prepare('SELECT * FROM live_rooms WHERE id=?').get(Number(id)); }
function isRoomBanned(roomId, uid) {
  const b = db.prepare('SELECT * FROM live_room_bans WHERE room_id=? AND user_id=?').get(roomId, uid);
  return !!b && (!b.until || b.until > now());
}
function isRoomMuted(roomId, uid) {
  const m = db.prepare('SELECT * FROM live_room_mutes WHERE room_id=? AND user_id=?').get(roomId, uid);
  return !!m && m.until > now();
}
function modPerms(hostId, uid) {
  if (uid === hostId) return { kick: 1, mute: 1, black: 1, del: 1, pin: 1, host: true };
  const r = db.prepare('SELECT perms FROM live_mods WHERE host_id=? AND user_id=?').get(hostId, uid);
  if (!r) return null;
  try { return { ...JSON.parse(r.perms || '{}'), host: false }; } catch { return null; }
}
function cutBpOf(hostId) {
  const u = db.prepare('SELECT live_cut_bp FROM users WHERE id=?').get(hostId);
  if (u && u.live_cut_bp != null) return Math.min(10000, Math.max(0, u.live_cut_bp));
  return Math.min(10000, Math.max(0, getSetting('live_cut_bp', 2000))); // (1.11·F) 打赏平台抽成默认 20%（非税，独立配置/单人覆盖仍可调）
}
function withdrawBpOf(uid) {
  const u = db.prepare('SELECT live_withdraw_bp FROM users WHERE id=?').get(uid);
  if (u && u.live_withdraw_bp != null) return Math.min(10000, Math.max(0, u.live_withdraw_bp));
  return Math.min(10000, Math.max(0, getSetting('live_withdraw_bp', 2000))); // (1.11·F) 直播提现手续费默认 20%（非税，独立配置/单人覆盖仍可调）
}
function modLog(hostId, roomId, actorId, action, targetId, detail) {
  db.prepare('INSERT INTO live_mod_logs(host_id, room_id, actor_id, action, target_id, detail, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(hostId, roomId || 0, actorId, action, targetId || 0, String(detail || '').slice(0, 120), now());
}
function kickFromRoom(roomId, targetId, reason) {
  const i = io(); if (!i) return;
  const roomName = 'live:room:' + roomId;
  for (const [, s] of i.sockets.sockets) {
    if (s.uid === targetId && s.rooms.has(roomName)) {
      s.emit('live:kicked', { roomId, reason: reason || '你已被移出直播间' });
      s.leave(roomName);
      if (s.liveRoom === roomId) s.liveRoom = 0;
    }
  }
  emitViewers(roomId);
}
function emitViewers(roomId) {
  const i = io(); if (!i) return;
  const set = i.sockets.adapter.rooms.get('live:room:' + roomId);
  i.to('live:room:' + roomId).emit('live:viewers', { roomId, count: set ? set.size : 0 });
}

/* ---------- 点券 ---------- */
router.get('/points/me', (req, res) => {
  const e = earningsOf(req.userId);
  res.json({
    points: pointsOf(req.userId), points_rate: pointsRate(),
    earnings_cents: e.balance_cents, earnings_total_cents: e.total_cents,
    cut_bp: cutBpOf(req.userId), withdraw_bp: withdrawBpOf(req.userId),
    wallet_cents: wallet.walletOf(req.userId).balance_cents,
  });
});
router.post('/points/exchange', (req, res) => {
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (!Number.isInteger(amount) || amount <= 0) return res.status(400).json({ msg: '金额不合法' });
  if (amount % 100 !== 0) return res.status(400).json({ msg: '兑换需为整元（¥1 起）' });
  if (amount > 20000000) return res.status(400).json({ msg: '单笔兑换过大' });
  if (!require('../utils/vip').isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用，无法兑换点券' });
  const rate = pointsRate();
  const gain = amount / 100 * rate;
  { const pw = wallet.verifyPayAuth(req.userId, amount, req); if (!pw.ok) { try { require('../utils/sec24').audit(req.userId, 'pay_pw_blocked', 'points_buy 无有效支付凭证拒付'); } catch {} return wallet.payAuthFail(res, pw); } }
  const okDebit = wallet.debit(req.userId, amount, 'points_buy', 0, '', `兑换点券 ×${gain}`);
  if (!okDebit) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, amount, 'points_buy') });
  db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance=balance+excluded.balance, updated_at=excluded.updated_at')
    .run(req.userId, gain, now());
  res.json({ ok: true, gained: gain, points: pointsOf(req.userId), wallet_cents: wallet.walletOf(req.userId).balance_cents });
});

/* ---------- 礼物 ---------- */
router.get('/gifts', (req, res) => {
  const cat = String(req.query.cat || '');
  const tier = Number(req.query.tier || 0);
  let list = gifts;
  if (cat) list = list.filter(g => g.category === cat);
  if (tier) list = list.filter(g => g.tier === tier);
  const page = Math.max(1, Number(req.query.page || 1));
  const size = Math.min(200, Math.max(1, Number(req.query.size || 100)));
  res.json({ total: list.length, cats: CATS, items: list.slice((page - 1) * size, page * size).map(g => ({ ...g, fx: fxOfGift(g) })) });
});

const comboMap = new Map(); // roomId:uid:giftId -> {n, at}
router.post('/gift/send', (req, res) => {
  const roomId = Number(req.body.room_id);
  const gift = byId.get(String(req.body.gift_id || ''));
  const count = Math.min(999, Math.max(1, Math.floor(Number(req.body.count) || 1)));
  if (!gift) return res.status(400).json({ msg: '礼物不存在' });
  const room = roomOf(roomId);
  if (!room || room.status !== 'live') return res.status(404).json({ msg: '直播间未在播' });
  if (room.host_id === req.userId) return res.status(400).json({ msg: '不能给自己送礼' });
  if (!canUse(req.userId, 'live_gift')) return res.status(403).json({ msg: '你的送礼权限已被管理员限制' });
  if (isRoomBanned(roomId, req.userId)) return res.status(403).json({ msg: '你已被拉黑，无法在本房间送礼' });
  const totalPoints = gift.points * count;
  const bal = pointsOf(req.userId);
  if (bal < totalPoints) return res.status(400).json({ msg: `点券不足（需要 ${totalPoints}，当前 ${bal}），先去兑换` });
  // 送礼消费点券（点券由余额兑换）同样验支付密码，金额按点券折算价
  { const pw = wallet.verifyPayAuth(req.userId, Math.max(1, Math.round(totalPoints * 100 / pointsRate())), req); if (!pw.ok) return wallet.payAuthFail(res, pw); }
  db.prepare('UPDATE live_points SET balance=balance-?, updated_at=? WHERE user_id=?').run(totalPoints, now(), req.userId);
  const rate = pointsRate();
  const valueCents = Math.round(totalPoints * 100 / rate);
  const cutBp = cutBpOf(room.host_id);
  const cutCents = Math.floor(valueCents * cutBp / 10000);
  const hostCents = valueCents - cutCents;
  db.prepare('INSERT INTO live_earnings(user_id, balance_cents, total_cents, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance_cents=balance_cents+excluded.balance_cents, total_cents=total_cents+excluded.total_cents, updated_at=excluded.updated_at')
    .run(room.host_id, hostCents, hostCents, now());
  const info = db.prepare('INSERT INTO live_gift_txns(from_id, to_id, room_id, gift_id, gift_name, count, points, value_cents, cut_cents, host_cents, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(req.userId, room.host_id, roomId, gift.id, gift.name, count, totalPoints, valueCents, cutCents, hostCents, now());
  const key = roomId + ':' + req.userId + ':' + gift.id;
  const prev = comboMap.get(key);
  const combo = prev && now() - prev.at < 10000 ? prev.n + count : count;
  comboMap.set(key, { n: combo, at: now() });
  const me = userOf(req.userId);
  const payload = {
    id: Number(info.lastInsertRowid), room_id: roomId, from_id: req.userId, from_name: me ? me.username : '',
    gift_id: gift.id, gift_name: gift.name, icon: gift.icon, count, points: totalPoints,
    value_cents: valueCents, effect: gift.effect, tier: gift.tier, combo, fx: fxOfGift(gift), created_at: now(),
  };
  const i = io(); if (i) i.to('live:room:' + roomId).emit('live:gift', payload);
  res.json({ ok: true, ...payload, host_cents: hostCents, cut_cents: cutCents, points: pointsOf(req.userId) });
});

/* ---------- 提现 ---------- */
router.post('/withdraw', (req, res) => {
  const amount = Math.floor(Number(req.body.amount_cents) || 0);
  if (!Number.isInteger(amount) || amount < 1000) return res.status(400).json({ msg: '最低提现 ¥10' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  const e = earningsOf(req.userId);
  if (e.balance_cents < amount) return res.status(400).json({ msg: '收益余额不足' });
  const bp = withdrawBpOf(req.userId);
  const fee = Math.floor(amount * bp / 10000);
  const net = amount - fee;
  db.prepare('UPDATE live_earnings SET balance_cents=balance_cents-?, updated_at=? WHERE user_id=?').run(amount, now(), req.userId);
  wallet.credit(req.userId, net, 'live_withdraw', 0, '', `直播收益提现（手续费 ${(bp / 100).toFixed(0)}%）`);
  res.json({ ok: true, amount_cents: amount, fee_cents: fee, net_cents: net, earnings_cents: earningsOf(req.userId).balance_cents, wallet_cents: wallet.walletOf(req.userId).balance_cents });
});

/* ---------- 直播间 ---------- */
router.get('/rooms/live', (req, res) => {
  const rows = db.prepare(`SELECT l.*, u.username host_name, u.avatar host_avatar,
      (SELECT COALESCE(SUM(value_cents),0) FROM live_gift_txns t WHERE t.room_id=l.id) gift_cents
    FROM live_rooms l LEFT JOIN users u ON u.id=l.host_id WHERE l.status='live' ORDER BY l.id DESC LIMIT 30`).all();
  const i = io();
  res.json(rows.map(r => ({ ...r, online: i ? (i.sockets.adapter.rooms.get('live:room:' + r.id) || new Set()).size : 0 })));
});
router.post('/rooms/start', (req, res) => {
  if (!canUse(req.userId, 'live_stream')) return res.status(403).json({ msg: '你的开播权限已被管理员限制' });
  const title = String(req.body.title || '我的直播间').slice(0, 60);
  const exist = db.prepare("SELECT * FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(req.userId);
  if (exist) { db.prepare('UPDATE live_rooms SET title=? WHERE id=?').run(title, exist.id); return res.json({ ok: true, room: { ...exist, title }, reused: true }); }
  const info = db.prepare("INSERT INTO live_rooms(host_id, title, status, viewers, created_at, started_at) VALUES (?,?,'live',0,?,?)")
    .run(req.userId, title, now(), now());
  res.json({ ok: true, room: roomOf(Number(info.lastInsertRowid)) });
});
function roomSummary(room) {
  const end = room.status === 'ended' && room.ended_at ? room.ended_at : now();
  const giftAgg = db.prepare('SELECT COALESCE(SUM(value_cents),0) v, COALESCE(SUM(host_cents),0) h, COUNT(*) c FROM live_gift_txns WHERE room_id=?').get(room.id);
  const i = io();
  const onlineNow = room.status === 'live' && i ? (i.sockets.adapter.rooms.get('live:room:' + room.id) || new Set()).size : 0;
  return {
    room_id: room.id, title: room.title, status: room.status,
    duration_sec: Math.max(0, Math.round((end - (room.started_at || room.created_at || end)) / 1000)),
    online_now: onlineNow,
    peak_online: Math.max(room.peak_online || 0, onlineNow),
    unique_viewers: db.prepare('SELECT COUNT(*) c FROM live_room_viewers WHERE room_id=?').get(room.id).c,
    gift_cents: giftAgg.v, gift_count: giftAgg.c, host_income_cents: giftAgg.h,
    danmaku_count: db.prepare('SELECT COUNT(*) c FROM live_msgs WHERE room_id=?').get(room.id).c,
    started_at: room.started_at || room.created_at, ended_at: room.ended_at || 0,
  };
}
router.post('/rooms/:id/end', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间不存在' });
  if (room.host_id !== req.userId) return res.status(403).json({ msg: '只有主播本人可以关播（站长可在后台强关）' });
  sweepLuckyBags(room.id, true); // 关播先结算未抢完的福袋（退回主播）
  db.prepare("UPDATE live_rooms SET status='ended', ended_at=? WHERE id=?").run(now(), room.id);
  const i = io(); if (i) i.to('live:room:' + room.id).emit('live:ended', { roomId: room.id });
  res.json({ ok: true, summary: roomSummary(roomOf(room.id)) });
});
router.get('/rooms/:id/summary', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间不存在' });
  res.json(roomSummary(room));
});
router.get('/rooms/:id', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间不存在' });
  const host = userOf(room.host_id);
  const pin = db.prepare('SELECT * FROM live_room_pins WHERE room_id=?').get(room.id);
  const i = io();
  const onlineNow = i ? (i.sockets.adapter.rooms.get('live:room:' + room.id) || new Set()).size : 0;
  // 观众足迹（独立观众数）+ 峰值在线：真实连接/进房记录，不估算
  try {
    db.prepare('INSERT OR IGNORE INTO live_room_viewers(room_id, user_id, first_at) VALUES (?,?,?)').run(room.id, req.userId, now());
    if (onlineNow > (room.peak_online || 0)) db.prepare('UPDATE live_rooms SET peak_online=? WHERE id=?').run(onlineNow, room.id);
  } catch {}
  res.json({
    room: { ...room, host_name: host ? host.username : '', host_avatar: host ? host.avatar : '' },
    online: onlineNow,
    pinned: pin ? pin.content : '',
    my_perms: modPerms(room.host_id, req.userId),
    is_host: room.host_id === req.userId,
    muted_until: (() => { const m = db.prepare('SELECT until FROM live_room_mutes WHERE room_id=? AND user_id=?').get(room.id, req.userId); return m ? m.until : 0; })(),
    banned: isRoomBanned(room.id, req.userId),
    gift_total_cents: db.prepare('SELECT COALESCE(SUM(value_cents),0) s FROM live_gift_txns WHERE room_id=?').get(room.id).s,
  });
});
router.get('/rooms/:id/msgs', (req, res) => {
  const room = roomOf(req.params.id); if (!room) return res.status(404).json({ msg: '直播间不存在' });
  const rows = db.prepare('SELECT m.*, u.username, u.avatar FROM live_msgs m LEFT JOIN users u ON u.id=m.user_id WHERE m.room_id=? AND m.id>? ORDER BY m.id LIMIT 100')
    .all(room.id, Number(req.query.after || 0));
  res.json(rows.map(m => ({ ...m, is_mod: !!modPerms(room.host_id, m.user_id), is_host: m.user_id === room.host_id, is_fan: !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(m.user_id, room.host_id) })));
});
router.get('/rooms/:id/gifts', (req, res) => {
  const room = roomOf(req.params.id); if (!room) return res.status(404).json({ msg: '直播间不存在' });
  const rows = db.prepare(`SELECT t.*, u.username from_name FROM live_gift_txns t LEFT JOIN users u ON u.id=t.from_id
    WHERE t.room_id=? AND t.id>? ORDER BY t.id LIMIT 50`).all(room.id, Number(req.query.after || 0));
  res.json(rows.map(t => ({ ...t, icon: (byId.get(t.gift_id) || {}).icon || '🎁', effect: (byId.get(t.gift_id) || {}).effect || 0, fx: fxOfGift(byId.get(t.gift_id)) })));
});
router.post('/rooms/:id/danmaku', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room || room.status !== 'live') return res.status(404).json({ msg: '直播间未在播' });
  if (!canUse(req.userId, 'live_chat')) return res.status(403).json({ msg: '你的直播发言权限已被管理员限制' });
  if (isRoomBanned(room.id, req.userId)) return res.status(403).json({ msg: '你已被本房间拉黑' });
  if (isRoomMuted(room.id, req.userId)) return res.status(403).json({ msg: '你已被禁言' });
  const content = String(req.body.content || '').slice(0, 200);
  if (!content) return res.status(400).json({ msg: '弹幕不能为空' });
  if (hitSensitive(content)) return res.status(400).json({ msg: '弹幕包含敏感词' });
  const info = db.prepare('INSERT INTO live_msgs(room_id, user_id, content, created_at) VALUES (?,?,?,?)').run(room.id, req.userId, content, now());
  const me = userOf(req.userId);
  const msg = { id: Number(info.lastInsertRowid), room_id: room.id, user_id: req.userId, username: me.username, avatar: me.avatar, content, created_at: now(), is_mod: !!modPerms(room.host_id, req.userId), is_host: room.host_id === req.userId, is_fan: !!db.prepare('SELECT follower_id FROM follows WHERE follower_id=? AND followee_id=?').get(req.userId, room.host_id) };
  const i = io(); if (i) i.to('live:room:' + room.id).emit('live:danmaku', msg);
  res.json({ ok: true, msg });
});

/* ---------- 主播福袋（现金 / 点券 / 股票，全程正规账本与持仓） ---------- */
function bagView(bag, uid) {
  const mine = db.prepare('SELECT * FROM live_lucky_claims WHERE bag_id=? AND user_id=?').get(bag.id, uid);
  const claims = db.prepare(`SELECT c.*, u.username FROM live_lucky_claims c LEFT JOIN users u ON u.id=c.user_id WHERE c.bag_id=? ORDER BY c.id`).all(bag.id)
    .map(c => ({ user_id: c.user_id, name_masked: maskName(c.username), amount_cents: c.amount_cents, points: c.points, shares: c.shares, created_at: c.created_at }));
  return { ...bag, mine: mine || null, claims, remain_count: bag.count - bag.claimed_count };
}
function refundBagRemainder(bag) {
  const rc = bag.total_cents - bag.claimed_cents;
  const rp = bag.total_points - bag.claimed_points;
  const rs = bag.total_shares - bag.claimed_shares;
  if (bag.kind === 'cash' && rc > 0) wallet.credit(bag.host_id, rc, 'live_luckybag_refund', 0, String(bag.id), '福袋未抢完退回');
  if (bag.kind === 'points' && rp > 0) {
    db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance=balance+excluded.balance, updated_at=excluded.updated_at')
      .run(bag.host_id, rp, now());
  }
  if (bag.kind === 'stock' && rs > 0) grantShares(bag.host_id, bag.stock_key, rs, bag.stock_cost);
}
function grantShares(uid, stockKey, shares, costCents) {
  const ex = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(uid, stockKey);
  if (ex) {
    const total = ex.shares + shares;
    const avg = Math.round((ex.avg_cost_cents * ex.shares + costCents * shares) / total);
    db.prepare('UPDATE stock_holdings SET shares=?, avg_cost_cents=?, margin_cents=margin_cents+? WHERE id=?').run(total, avg, costCents * shares, ex.id);
  } else {
    db.prepare('INSERT INTO stock_holdings(user_id, code_key, shares, avg_cost_cents, leverage, margin_cents) VALUES (?,?,?, ?,1,?)').run(uid, stockKey, shares, costCents, costCents * shares);
  }
  try { stockTrade27.recordLot(uid, stockKey, 1, shares); } catch {} // 受赠/退回股记当日批次，T+1 次日可卖
}
function sweepLuckyBags(roomId, forceAll) {
  const rows = db.prepare("SELECT * FROM live_lucky_bags WHERE room_id=? AND status='open'").all(roomId);
  const i = io();
  for (const bag of rows) {
    if (!forceAll && bag.expires_at > now()) continue;
    refundBagRemainder(bag);
    db.prepare("UPDATE live_lucky_bags SET status='expired' WHERE id=?").run(bag.id);
    if (i) i.to('live:room:' + roomId).emit('live:luckybag', { bag: bagView({ ...bag, status: 'expired' }, bag.host_id), fx: 'bag_refund' });
  }
}
router.post('/rooms/:id/luckybag', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room || room.status !== 'live') return res.status(404).json({ msg: '直播间未在播' });
  if (room.host_id !== req.userId) return res.status(403).json({ msg: '只有主播能发福袋' });
  const kind = ['cash', 'points', 'stock'].includes(req.body.kind) ? req.body.kind : 'cash';
  const count = Math.floor(Number(req.body.count) || 0);
  const secs = Math.min(600, Math.max(10, Math.floor(Number(req.body.countdown_sec) || 60)));
  if (count < 1 || count > 200) return res.status(400).json({ msg: '福袋份数要在 1–200 之间' });
  const bag = { room_id: room.id, host_id: req.userId, kind, total_cents: 0, total_points: 0, stock_key: '', stock_name: '', stock_cost: 0, total_shares: 0, count };
  if (kind === 'cash') {
    bag.total_cents = Math.floor(Number(req.body.total_cents) || 0);
    if (bag.total_cents < count) return res.status(400).json({ msg: '总额至少要够每人 1 分钱' });
    if (bag.total_cents > 10000000) return res.status(400).json({ msg: '单个福袋上限 ¥100,000' });
    const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
    if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  } else if (kind === 'points') {
    bag.total_points = Math.floor(Number(req.body.total_points) || 0);
    if (bag.total_points < count) return res.status(400).json({ msg: '点券总数至少要够每人 1 点券' });
    if (bag.total_points > 1000000) return res.status(400).json({ msg: '单个福袋点券上限 100 万' });
    if (pointsOf(req.userId) < bag.total_points) return res.status(400).json({ msg: '点券不足，先去兑换' });
    const pw = wallet.verifyPayAuth(req.userId, Math.max(1, Math.round(bag.total_points * 100 / pointsRate())), req); // 点券福袋与现金/股票福袋同口径验密
    if (!pw.ok) return wallet.payAuthFail(res, pw);
  } else {
    const key = String(req.body.stock_key || '');
    const market = require('../utils/market');
    const st = market.byCode[key] || (key === 'GOLD' ? market.byCode['GOLD:GOLD'] : null);
    if (!st) return res.status(404).json({ msg: '股票不存在' });
    bag.stock_key = key === 'GOLD' || (st.market + ':' + st.code) === 'GOLD:GOLD' ? 'GOLD' : st.market + ':' + st.code;
    bag.total_shares = Math.floor(Number(req.body.total_shares) || 0);
    if (bag.total_shares < count) return res.status(400).json({ msg: '股数至少要够每人 1 股' });
    const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(req.userId, bag.stock_key);
    if (!h || h.shares < bag.total_shares) return res.status(400).json({ msg: '持仓不足（只支持无杠杆持仓送福袋）' });
    if (stockTrade27.sellableOf(req.userId, h) < bag.total_shares) return res.status(400).json({ msg: 'T+1：当日买入的股票不可当日卖出/转赠送福袋，次日可送（当前可送 ' + stockTrade27.sellableOf(req.userId, h) + ' 股）', code: 'T_PLUS_1' });
    bag.stock_name = st.name || bag.stock_key;
    bag.stock_cost = h.avg_cost_cents;
    const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
    if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  }
  const info = db.prepare(`INSERT INTO live_lucky_bags(room_id, host_id, kind, total_cents, total_points, stock_key, stock_name, stock_cost, total_shares, count, status, created_at, expires_at)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'funding', ?, ?)`).run(bag.room_id, bag.host_id, bag.kind, bag.total_cents, bag.total_points, bag.stock_key, bag.stock_name, bag.stock_cost, bag.total_shares, bag.count, now(), now() + secs * 1000);
  const bagId = Number(info.lastInsertRowid);
  // 托管扣减（任何一步失败回滚删袋）
  let funded = false;
  if (kind === 'cash') funded = wallet.debit(req.userId, bag.total_cents, 'live_luckybag', 0, String(bagId), '直播间福袋托管');
  else if (kind === 'points') {
    const r = db.prepare('UPDATE live_points SET balance=balance-?, updated_at=? WHERE user_id=? AND balance>=?').run(bag.total_points, now(), req.userId, bag.total_points);
    funded = r.changes > 0;
  } else {
    const h = db.prepare('SELECT * FROM stock_holdings WHERE user_id=? AND code_key=? AND leverage=1').get(req.userId, bag.stock_key);
    if (h && h.shares >= bag.total_shares) {
      const marginBack = Math.round(h.margin_cents * bag.total_shares / h.shares);
      if (h.shares === bag.total_shares) db.prepare('DELETE FROM stock_holdings WHERE id=?').run(h.id);
      else db.prepare('UPDATE stock_holdings SET shares=shares-?, margin_cents=margin_cents-? WHERE id=?').run(bag.total_shares, marginBack, h.id);
      funded = true;
    }
  }
  if (!funded) {
    db.prepare('DELETE FROM live_lucky_bags WHERE id=?').run(bagId);
    return res.status(400).json({ msg: kind === 'cash' ? wallet.debitFailMsg(req.userId, bag.total_cents, 'live_luckybag') : '托管扣减失败' });
  }
  db.prepare("UPDATE live_lucky_bags SET status='open' WHERE id=?").run(bagId);
  const full = db.prepare('SELECT * FROM live_lucky_bags WHERE id=?').get(bagId);
  const i = io(); if (i) i.to('live:room:' + room.id).emit('live:luckybag', { bag: bagView(full, req.userId), fx: full.total_cents >= 10000 || full.total_points >= 1000 ? 'bag_rain' : 'bag_drop' });
  res.json({ ok: true, bag: bagView(full, req.userId) });
});
router.get('/rooms/:id/luckybags', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间不存在' });
  sweepLuckyBags(room.id, false);
  const rows = db.prepare('SELECT * FROM live_lucky_bags WHERE room_id=? ORDER BY id DESC LIMIT 10').all(room.id);
  res.json(rows.map(b => bagView(b, req.userId)));
});
router.post('/luckybag/:id/claim', (req, res) => {
  const bag = db.prepare('SELECT * FROM live_lucky_bags WHERE id=?').get(Number(req.params.id));
  if (!bag) return res.status(404).json({ msg: '福袋不存在' });
  if (bag.host_id === req.userId) return res.status(400).json({ msg: '主播不能抢自己发的福袋' });
  if (bag.status === 'open' && bag.expires_at <= now()) { sweepLuckyBags(bag.room_id, false); return res.status(400).json({ msg: '福袋已过期，未抢完的部分已退回主播' }); }
  if (bag.status !== 'open') return res.status(400).json({ msg: bag.status === 'done' ? '福袋已被抢完' : '福袋已结束' });
  if (db.prepare('SELECT id FROM live_lucky_claims WHERE bag_id=? AND user_id=?').get(bag.id, req.userId)) return res.status(400).json({ msg: '你已经抢过这个福袋了' });
  const slots = bag.count - bag.claimed_count;
  if (slots <= 0) return res.status(400).json({ msg: '福袋已被抢完' });
  const split = (total, claimed) => {
    const remain = total - claimed;
    if (slots === 1) return remain;
    const max = Math.max(1, Math.min(remain - (slots - 1), Math.floor(remain / slots * 2)));
    return 1 + Math.floor(Math.random() * max);
  };
  const claim = { amount_cents: 0, points: 0, shares: 0 };
  if (bag.kind === 'cash') claim.amount_cents = split(bag.total_cents, bag.claimed_cents);
  else if (bag.kind === 'points') claim.points = split(bag.total_points, bag.claimed_points);
  else claim.shares = split(bag.total_shares, bag.claimed_shares);
  try {
    db.prepare('INSERT INTO live_lucky_claims(bag_id, user_id, amount_cents, points, shares, created_at) VALUES (?,?,?,?,?,?)')
      .run(bag.id, req.userId, claim.amount_cents, claim.points, claim.shares, now());
  } catch { return res.status(400).json({ msg: '你已经抢过这个福袋了' }); }
  const done = bag.claimed_count + 1 >= bag.count;
  db.prepare('UPDATE live_lucky_bags SET claimed_count=claimed_count+1, claimed_cents=claimed_cents+?, claimed_points=claimed_points+?, claimed_shares=claimed_shares+?, status=? WHERE id=?')
    .run(claim.amount_cents, claim.points, claim.shares, done ? 'done' : 'open', bag.id);
  if (bag.kind === 'cash' && claim.amount_cents > 0) wallet.credit(req.userId, claim.amount_cents, 'live_luckybag_in', bag.host_id, String(bag.id), '抢直播间福袋');
  if (bag.kind === 'points' && claim.points > 0) {
    db.prepare('INSERT INTO live_points(user_id, balance, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance=balance+excluded.balance, updated_at=excluded.updated_at')
      .run(req.userId, claim.points, now());
  }
  if (bag.kind === 'stock' && claim.shares > 0) grantShares(req.userId, bag.stock_key, claim.shares, bag.stock_cost);
  const me = userOf(req.userId);
  const fresh = db.prepare('SELECT * FROM live_lucky_bags WHERE id=?').get(bag.id);
  const i = io();
  if (i) i.to('live:room:' + bag.room_id).emit('live:luckybag-claim', {
    bag_id: bag.id, user_id: req.userId, name_masked: maskName(me ? me.username : ''),
    amount_cents: claim.amount_cents, points: claim.points, shares: claim.shares, kind: bag.kind,
    stock_name: bag.stock_name, remain_count: fresh.count - fresh.claimed_count, status: fresh.status,
  });
  res.json({ ok: true, ...claim, kind: bag.kind, stock_name: bag.stock_name, bag: bagView(fresh, req.userId) });
});

/* ---------- 榜单 ---------- */
function rankRows(where, params, limit) {
  return db.prepare(`SELECT t.from_id, u.username, u.avatar, SUM(t.value_cents) total_cents, SUM(t.count) gift_count
    FROM live_gift_txns t LEFT JOIN users u ON u.id=t.from_id WHERE ${where} GROUP BY t.from_id ORDER BY total_cents DESC LIMIT ?`)
    .all(...params, limit || 20);
}
router.get('/rooms/:id/rank', (req, res) => {
  const room = roomOf(req.params.id); if (!room) return res.status(404).json({ msg: '直播间不存在' });
  res.json(rankRows('t.room_id=?', [room.id]));
});
router.get('/rank/day', (req, res) => res.json(rankRows('t.created_at>=?', [new Date().setHours(0, 0, 0, 0)])));
router.get('/rank/week', (req, res) => res.json(rankRows('t.created_at>=?', [now() - 7 * 86400000])));

/* ---------- 房管 ---------- */
router.get('/mods', (req, res) => {
  const rows = db.prepare('SELECT m.*, u.username, u.avatar FROM live_mods m LEFT JOIN users u ON u.id=m.user_id WHERE m.host_id=? ORDER BY m.created_at').all(req.userId);
  res.json(rows.map(r => ({ ...r, perms: safeObj(r.perms) })));
});
router.post('/mods', (req, res) => {
  const target = Number(req.body.user_id);
  if (!target || target === req.userId) return res.status(400).json({ msg: '房管人选不合法' });
  if (!userOf(target)) return res.status(404).json({ msg: '用户不存在' });
  const p = req.body.perms || {};
  const perms = { kick: p.kick ? 1 : 0, mute: p.mute ? 1 : 0, black: p.black ? 1 : 0, del: p.del ? 1 : 0, pin: p.pin ? 1 : 0 };
  db.prepare('INSERT INTO live_mods(host_id, user_id, perms, created_at) VALUES (?,?,?,?) ON CONFLICT(host_id, user_id) DO UPDATE SET perms=excluded.perms')
    .run(req.userId, target, JSON.stringify(perms), now());
  modLog(req.userId, 0, req.userId, 'appoint', target, JSON.stringify(perms));
  res.json({ ok: true, perms });
});
router.delete('/mods/:uid', (req, res) => {
  const info = db.prepare('DELETE FROM live_mods WHERE host_id=? AND user_id=?').run(req.userId, Number(req.params.uid));
  if (info.changes) modLog(req.userId, 0, req.userId, 'revoke', Number(req.params.uid), '');
  res.json({ ok: true, removed: info.changes });
});
router.post('/rooms/:id/mod-action', (req, res) => {
  const room = roomOf(req.params.id);
  if (!room) return res.status(404).json({ msg: '直播间不存在' });
  const action = String(req.body.action || '');
  if (!['kick', 'mute', 'black', 'del', 'pin'].includes(action)) return res.status(400).json({ msg: '动作不合法' });
  const perms = modPerms(room.host_id, req.userId);
  if (!perms || !perms[action]) return res.status(403).json({ msg: '你没有这项房管权限' });
  const target = Number(req.body.target_id || 0);
  const i = io();
  if (action === 'kick' || action === 'black') {
    if (!target || target === room.host_id) return res.status(400).json({ msg: '不能对主播执行此操作' });
    if (action === 'black') db.prepare('INSERT INTO live_room_bans(room_id, user_id, until, created_at) VALUES (?,?,0,?) ON CONFLICT(room_id, user_id) DO UPDATE SET until=0').run(room.id, target, now());
    kickFromRoom(room.id, target, action === 'black' ? '你已被房管拉黑' : '你已被房管移出直播间');
  } else if (action === 'mute') {
    if (!target || target === room.host_id) return res.status(400).json({ msg: '不能对主播禁言' });
    const minutes = Math.min(1440, Math.max(1, Number(req.body.minutes || 10)));
    db.prepare('INSERT INTO live_room_mutes(room_id, user_id, until, created_at) VALUES (?,?,?,?) ON CONFLICT(room_id, user_id) DO UPDATE SET until=excluded.until')
      .run(room.id, target, now() + minutes * 60000, now());
    if (i) i.to('live:room:' + room.id).emit('live:mod', { action, roomId: room.id, target_id: target, minutes });
  } else if (action === 'del') {
    const mid = Number(req.body.msg_id || 0);
    if (!mid) return res.status(400).json({ msg: '缺少弹幕 ID' });
    db.prepare('DELETE FROM live_msgs WHERE id=? AND room_id=?').run(mid, room.id);
    if (i) i.to('live:room:' + room.id).emit('live:danmaku-del', { roomId: room.id, msgId: mid });
  } else if (action === 'pin') {
    let content = String(req.body.content || '').slice(0, 200);
    if (!content && req.body.msg_id) {
      const m = db.prepare('SELECT content FROM live_msgs WHERE id=? AND room_id=?').get(Number(req.body.msg_id), room.id);
      content = m ? m.content : '';
    }
    if (!content) return res.status(400).json({ msg: '置顶内容为空' });
    db.prepare('INSERT INTO live_room_pins(room_id, content, by_id, created_at) VALUES (?,?,?,?) ON CONFLICT(room_id) DO UPDATE SET content=excluded.content, by_id=excluded.by_id, created_at=excluded.created_at')
      .run(room.id, content, req.userId, now());
    if (i) i.to('live:room:' + room.id).emit('live:pin', { roomId: room.id, content });
  }
  modLog(room.host_id, room.id, req.userId, action, target, String(req.body.minutes || req.body.msg_id || ''));
  res.json({ ok: true });
});
router.get('/rooms/:id/mod-logs', (req, res) => {
  const room = roomOf(req.params.id); if (!room) return res.status(404).json({ msg: '直播间不存在' });
  if (room.host_id !== req.userId) return res.status(403).json({ msg: '只有主播可查看本房间的房管日志' });
  const rows = db.prepare(`SELECT l.*, a.username actor_name, t.username target_name FROM live_mod_logs l
    LEFT JOIN users a ON a.id=l.actor_id LEFT JOIN users t ON t.id=l.target_id
    WHERE l.host_id=? AND (l.room_id=? OR l.room_id=0) ORDER BY l.id DESC LIMIT 100`).all(room.host_id, room.id);
  res.json(rows);
});

/* ---------- 短视频推荐 ---------- */
function parseTags(raw) { try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }
function tagsOfContent(content) {
  const out = []; const re = /#([^\s#]{1,20})/g; let m;
  while ((m = re.exec(String(content || '')))) out.push(m[1]);
  return out;
}
/* (38·I) 观看历史：独立表（用户×作品唯一，watched_at 取最近），cap 每人 200 条。
 * 与 video_events 分析埋点分开：历史是用户资产，要可查可清、删作品时级联剔除。 */
db.exec(`CREATE TABLE IF NOT EXISTS watch_history38 (
  user_id INTEGER NOT NULL, moment_id INTEGER NOT NULL, watched_at INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, moment_id)
)`);
router.post('/video/event', (req, res) => {
  const mid = Number(req.body.moment_id);
  const kind = String(req.body.kind || '');
  if (!mid || !['watch', 'complete', 'like', 'comment', 'share', 'not_interested'].includes(kind)) return res.status(400).json({ msg: '参数不合法' });
  if (!db.prepare('SELECT id FROM moments WHERE id=?').get(mid)) return res.status(404).json({ msg: '作品不存在' });
  db.prepare('INSERT INTO video_events(user_id, moment_id, kind, watch_ms, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, mid, kind, Math.max(0, Math.min(3600000, Number(req.body.watch_ms || 0))), now());
  if (kind === 'watch' || kind === 'complete') {
    db.prepare('INSERT INTO watch_history38(user_id, moment_id, watched_at) VALUES (?,?,?) ON CONFLICT(user_id, moment_id) DO UPDATE SET watched_at=excluded.watched_at')
      .run(req.userId, mid, now());
    // cap 200：偶发清理（约每 40 次写入触发一次全量修剪该用户）
    if (Math.random() < 0.025) {
      db.prepare('DELETE FROM watch_history38 WHERE user_id=? AND moment_id NOT IN (SELECT moment_id FROM watch_history38 WHERE user_id=? ORDER BY watched_at DESC LIMIT 200)').run(req.userId, req.userId);
    }
  }
  res.json({ ok: true });
});
/* 推荐权重（后台「推荐管理」可调，存 site_settings；改的是排序，计数永远只来自真实行为） */
function recWeights() {
  const g = (k, d, min, max) => Math.min(max, Math.max(min, getSetting(k, d)));
  return {
    complete: g('rec_w_complete', 1, 0, 10),   // 完播率权重
    dwell: g('rec_w_dwell', 0.5, 0, 10),       // 平均停留时长权重
    like: g('rec_w_like', 2, 0, 20),           // 点赞在热度里的权重
    comment: g('rec_w_comment', 3, 0, 20),     // 评论在热度里的权重
    follow: g('rec_w_follow', 1.5, 1, 10),     // 好友/关注关系加成倍数
    search: g('rec_w_search', 2, 0, 20),       // 搜索相关性加成
    freshHours: g('rec_w_fresh', 72, 1, 720),  // 新鲜度半衰期（小时）
    explore: g('rec_explore', 0.15, 0, 0.9),   // 探索流量比例
  };
}
function buildRecProfile(uid) {
  const me = db.prepare('SELECT interests FROM users WHERE id=?').get(uid);
  const registered = String((me && me.interests) || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  const tagScore = {}, authorMap = {};
  const addWork = (m, w) => {
    authorMap[m.user_id] = (authorMap[m.user_id] || 0) + w;
    [...parseTags(m.tags), ...tagsOfContent(m.content)].forEach(t => { tagScore[t] = (tagScore[t] || 0) + w; });
  };
  db.prepare('SELECT m.tags, m.content, m.user_id FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE ml.user_id=? LIMIT 200').all(uid)
    .forEach(m => addWork(m, 1));
  db.prepare(`SELECT e.kind, e.watch_ms, m.user_id, m.tags, m.content FROM video_events e JOIN moments m ON m.id=e.moment_id WHERE e.user_id=? ORDER BY e.id DESC LIMIT 500`).all(uid)
    .forEach(e => { if (e.kind === 'complete') addWork(e, 0.8); else if (e.kind === 'comment') addWork(e, 0.7); else if (e.kind === 'share') addWork(e, 0.9); else if (e.kind === 'watch' && e.watch_ms >= 10000) addWork(e, 0.3); });
  const topTags = Object.entries(tagScore).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag, score]) => ({ tag, score: Math.round(score * 10) / 10 }));
  const topAuthors = Object.entries(authorMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, score]) => {
    const u = userOf(Number(id));
    return { user_id: Number(id), username: u ? u.username : '', score: Math.round(score * 10) / 10 };
  });
  const stats = db.prepare(`SELECT kind, COUNT(*) c, COALESCE(SUM(watch_ms),0) ms FROM video_events WHERE user_id=? GROUP BY kind`).all(uid);
  const st = { watches: 0, completes: 0, likes: 0, comments: 0, shares: 0, total_watch_ms: 0 };
  stats.forEach(s => {
    if (s.kind === 'watch') { st.watches = s.c; st.total_watch_ms += s.ms; }
    if (s.kind === 'complete') { st.completes = s.c; st.total_watch_ms += s.ms; }
    if (s.kind === 'like') st.likes = s.c;
    if (s.kind === 'comment') st.comments = s.c;
    if (s.kind === 'share') st.shares = s.c;
  });
  st.avg_watch_ms = st.watches + st.completes > 0 ? Math.round(st.total_watch_ms / (st.watches + st.completes)) : 0;
  return { user_id: uid, registered_interests: registered, top_tags: topTags, top_authors: topAuthors, stats: st };
}
router.get('/rec/profile', (req, res) => res.json(buildRecProfile(req.userId)));
router.get('/rec/profile/:uid', (req, res) => {
  if (!isAdmin27(req.userId)) return res.status(403).json({ msg: '只有管理员能查看他人兴趣画像' });
  const u = userOf(Number(req.params.uid));
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  res.json({ ...buildRecProfile(u.id), username: u.username });
});
router.get('/feed', (req, res) => {
  const uid = req.userId;
  const W = recWeights();
  const q = String(req.query.q || '').trim().slice(0, 40);
  const page = Math.max(1, Number(req.query.page || 1));
  const size = Math.min(30, Math.max(1, Number(req.query.size || 15)));
  const rows = db.prepare(`SELECT m.*, u.username, u.avatar,
      (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) like_count,
      (SELECT COUNT(*) FROM comments c WHERE c.target_type='moment' AND c.target_id=m.id) comment_count,
      EXISTS (SELECT 1 FROM moment_likes ml2 WHERE ml2.moment_id=m.id AND ml2.user_id=?) liked,
      EXISTS (SELECT 1 FROM friends f WHERE f.user_id=? AND f.friend_id=m.user_id) is_friend,
      EXISTS (SELECT 1 FROM follows fo WHERE fo.follower_id=? AND fo.followee_id=m.user_id) is_follow
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.anonymous IS NULL OR m.anonymous=0)
      AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')
      AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=m.user_id) OR (bx.user_id=m.user_id AND bx.blocked_id=?))
    ORDER BY m.id DESC LIMIT 300`).all(uid, uid, uid, uid, uid);
  const ids = rows.map(r => r.id);
  // 完播率 + 平均停留（全站真实行为聚合）
  const compMap = {};
  if (ids.length) {
    const agg = db.prepare(`SELECT moment_id, kind, COUNT(*) c, COALESCE(SUM(watch_ms),0) ms FROM video_events WHERE moment_id IN (${ids.map(() => '?').join(',')}) GROUP BY moment_id, kind`).all(...ids);
    agg.forEach(a => {
      compMap[a.moment_id] = compMap[a.moment_id] || { watch: 0, complete: 0, dwellMs: 0 };
      if (a.kind === 'watch') { compMap[a.moment_id].watch = a.c; compMap[a.moment_id].dwellMs += a.ms; }
      if (a.kind === 'complete') { compMap[a.moment_id].complete = a.c; compMap[a.moment_id].dwellMs += a.ms; }
    });
  }
  // 我的兴趣画像：点赞过的作品标签/作者 + 完播作者 + 已看集合 + 不感兴趣
  const tagScore = {}, authorScore = {};
  const likedRows = db.prepare('SELECT m.tags, m.content, m.user_id FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE ml.user_id=? LIMIT 200').all(uid);
  likedRows.forEach(m => {
    authorScore[m.user_id] = (authorScore[m.user_id] || 0) + 1;
    [...parseTags(m.tags), ...tagsOfContent(m.content)].forEach(t => { tagScore[t] = (tagScore[t] || 0) + 1; });
  });
  const myEv = db.prepare(`SELECT e.kind, m.user_id, m.tags, m.content, e.moment_id FROM video_events e JOIN moments m ON m.id=e.moment_id
    WHERE e.user_id=? ORDER BY e.id DESC LIMIT 500`).all(uid);
  const watched = new Set(), niAuthors = new Set(), niTags = new Set();
  myEv.forEach(e => {
    if (e.kind === 'watch' || e.kind === 'complete') { watched.add(e.moment_id); if (e.kind === 'complete') authorScore[e.user_id] = (authorScore[e.user_id] || 0) + 0.5; }
    if (e.kind === 'not_interested') { niAuthors.add(e.user_id); [...parseTags(e.tags), ...tagsOfContent(e.content)].forEach(t => niTags.add(t)); }
  });
  const scored = rows.map(m => {
    const tags = [...parseTags(m.tags), ...tagsOfContent(m.content)];
    const ageH = Math.max(0, (now() - m.created_at) / 3600000);
    const fresh = Math.pow(0.5, ageH / W.freshHours);
    const hot = Math.log1p(m.like_count * W.like + m.comment_count * W.comment);
    const rel = (m.user_id === uid || m.is_friend || m.is_follow) ? W.follow : 1;
    let interest = 1;
    tags.forEach(t => { interest += (tagScore[t] || 0) * 0.15; });
    interest += (authorScore[m.user_id] || 0) * 0.2;
    const cm = compMap[m.id] || { watch: 0, complete: 0, dwellMs: 0 };
    const compRate = cm.watch ? cm.complete / cm.watch : 0;
    const sessions = cm.watch + cm.complete;
    const avgDwellSec = sessions ? (cm.dwellMs / sessions) / 1000 : 0;
    const dwellF = 1 + Math.min(avgDwellSec, 180) / 180 * W.dwell;
    let score = fresh * (1 + hot) * rel * interest * (1 + compRate * W.complete) * dwellF;
    // 搜索相关性：标题/文案/标签/作者命中时加权（找作品时 feed 同样吃这一套信号）
    let searchHit = 0;
    if (q) {
      const hay = (m.title || '') + ' ' + (m.content || '') + ' ' + tags.join(' ') + ' ' + (m.username || '');
      if (hay.toLowerCase().includes(q.toLowerCase())) { searchHit = 1; score *= (1 + W.search); }
      else score *= 0.15;
    }
    if (niAuthors.has(m.user_id)) score *= 0.05;
    tags.forEach(t => { if (niTags.has(t)) score *= 0.3; });
    if (watched.has(m.id)) score *= 0.25;
    if (m.boost_until && m.boost_until > now()) score *= 2;
    const vids = safeArr(m.videos);
    let rend = null;
    try { rend = vids[0] ? require('../utils/video').renditionFor(vids[0]) : null; } catch {}
    return {
      id: m.id, user_id: m.user_id, username: m.username, avatar: m.avatar, content: m.content || '', title: m.title || '',
      tags, videos: vids, images: safeArr(m.images),
      video_720: rend && rend.status === 'done' ? (rend.url_720 || '') : '',
      video_1080: rend && rend.status === 'done' ? (rend.url_1080 || '') : '',
      video_480: rend && rend.status === 'done' ? (rend.url_480 || '') : '',
      likeCount: m.like_count, commentCount: m.comment_count, liked: !!m.liked, created_at: m.created_at,
      is_friend: !!m.is_friend, is_follow: !!m.is_follow,
      score: Math.round(score * 1000) / 1000,
      score_parts: { fresh: Math.round(fresh * 100) / 100, hot: Math.round(hot * 100) / 100, rel, interest: Math.round(interest * 100) / 100, comp_rate: Math.round(compRate * 100) / 100, avg_dwell_sec: Math.round(avgDwellSec), search_hit: searchHit, watched: watched.has(m.id) },
    };
  });
  scored.sort((a, b) => b.score - a.score || b.id - a.id);
  /* 探索流量：按比例把未看过的新内容穿插进结果（只在第一页、无搜索词时） */
  if (page === 1 && !q && W.explore > 0 && scored.length > size) {
    const head = scored.slice(0, size);
    const seenInHead = new Set(head.map(x => x.id));
    const freshPool = scored.filter(x => !seenInHead.has(x.id) && !x.score_parts.watched);
    const nExplore = Math.min(freshPool.length, Math.round(size * W.explore));
    for (let i = 0; i < nExplore; i++) {
      const pick = freshPool.splice(Math.floor(Math.random() * freshPool.length), 1)[0];
      head.splice(Math.min(head.length, 2 + i * 3), 0, pick);
    }
    scored.splice(0, scored.length, ...head, ...scored.filter(x => !head.includes(x)));
  }
  /* 多样性打散：同一作者最多连续出现 2 条 */
  for (let i = 2; i < scored.length; i++) {
    if (scored[i].user_id === scored[i - 1].user_id && scored[i].user_id === scored[i - 2].user_id) {
      let j = i + 1;
      while (j < scored.length && scored[j].user_id === scored[i].user_id) j++;
      if (j < scored.length) { const [x] = scored.splice(j, 1); scored.splice(i, 0, x); }
    }
  }
  res.json({ total: scored.length, page, weights: W, items: scored.slice((page - 1) * size, page * size) });
});

/* ---------- AI 智能（本地/规则型） ---------- */
router.get('/ai/friend-suggest', (req, res) => {
  const uid = req.userId;
  const myFriends = new Set(db.prepare('SELECT friend_id FROM friends WHERE user_id=?').all(uid).map(r => r.friend_id));
  const myGroups = new Set(db.prepare('SELECT group_id FROM group_members WHERE user_id=?').all(uid).map(r => r.group_id));
  const me = db.prepare('SELECT interests FROM users WHERE id=?').get(uid);
  const myInterests = new Set(String((me && me.interests) || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean));
  const cands = db.prepare("SELECT id, username, avatar, interests FROM users WHERE id!=? AND status='active' LIMIT 300").all(uid);
  const out = [];
  for (const c of cands) {
    if (myFriends.has(c.id)) continue;
    const blocked = db.prepare('SELECT id FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(uid, c.id, c.id, uid);
    if (blocked) continue;
    const hisFriends = new Set(db.prepare('SELECT friend_id FROM friends WHERE user_id=?').all(c.id).map(r => r.friend_id));
    let mutual = 0; myFriends.forEach(f => { if (hisFriends.has(f)) mutual++; });
    const hisGroups = db.prepare('SELECT group_id FROM group_members WHERE user_id=?').all(c.id).map(r => r.group_id);
    const commonGroups = hisGroups.filter(g => myGroups.has(g)).length;
    const hisInterests = String(c.interests || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    const commonInterests = hisInterests.filter(x => myInterests.has(x));
    const score = mutual * 3 + commonGroups * 2 + commonInterests.length * 2;
    if (score <= 0) continue;
    const reasons = [];
    if (mutual) reasons.push(`${mutual} 位共同好友`);
    if (commonGroups) reasons.push(`${commonGroups} 个共同群`);
    if (commonInterests.length) reasons.push('都喜欢' + commonInterests.slice(0, 2).join('、'));
    out.push({ id: c.id, username: c.username, avatar: c.avatar, score, reasons });
  }
  out.sort((a, b) => b.score - a.score);
  res.json(out.slice(0, 10));
});
router.post('/ai/search-log', (req, res) => {
  const q = String(req.body.q || '').trim().slice(0, 40);
  if (q) db.prepare('INSERT INTO ai_search_logs(user_id, q, created_at) VALUES (?,?,?)').run(req.userId, q, now());
  res.json({ ok: true });
});
router.get('/ai/search-suggest', (req, res) => {
  const q = String(req.query.q || '').trim();
  const mine = q
    ? db.prepare('SELECT DISTINCT q FROM ai_search_logs WHERE user_id=? AND q LIKE ? ORDER BY id DESC LIMIT 5').all(req.userId, q + '%').map(r => r.q)
    : db.prepare('SELECT q, COUNT(*) c FROM ai_search_logs WHERE user_id=? GROUP BY q ORDER BY c DESC, MAX(id) DESC LIMIT 5').all(req.userId).map(r => r.q);
  const tagCount = {};
  db.prepare("SELECT tags, content FROM moments WHERE visibility='public' ORDER BY id DESC LIMIT 300").all().forEach(m => {
    [...parseTags(m.tags), ...tagsOfContent(m.content)].forEach(t => { tagCount[t] = (tagCount[t] || 0) + 1; });
  });
  let hot = Object.entries(tagCount).sort((a, b) => b[1] - a[1]).map(([t]) => '#' + t);
  if (q) hot = hot.filter(t => t.includes(q));
  res.json({ mine, hot: hot.slice(0, 8) });
});
router.post('/ai/risk-report', (req, res) => {
  const fromId = Number(req.body.from_id || 0);
  const pattern = String(req.body.pattern || '').slice(0, 40);
  if (!fromId || fromId === req.userId) return res.json({ ok: true, skipped: true });
  const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, fromId);
  if (isFriend) return res.json({ ok: true, skipped: 'friend' });
  try { require('../utils/risk').addRisk(fromId, 'scam_warn', '陌生人消息疑似诈骗模式：' + pattern + '（举报人 ' + req.userId + '）'); } catch {}
  res.json({ ok: true });
});
router.get('/ai/memory', (req, res) => {
  const uid = req.userId;
  const weekAgo = now() - 7 * 86400000;
  const lyStart = weekAgo - 365 * 86400000, lyEnd = now() - 365 * 86400000;
  const myWeek = db.prepare('SELECT * FROM moments WHERE user_id=? AND created_at>=? ORDER BY id DESC LIMIT 20').all(uid, weekAgo)
    .map(m => ({ id: m.id, content: (m.content || '').slice(0, 80), created_at: m.created_at, like_count: db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(m.id).c }));
  const lastYear = db.prepare('SELECT * FROM moments WHERE user_id=? AND created_at BETWEEN ? AND ? ORDER BY id DESC LIMIT 10').all(uid, lyStart, lyEnd)
    .map(m => ({ id: m.id, content: (m.content || '').slice(0, 80), created_at: m.created_at }));
  const msgCount = db.prepare('SELECT COUNT(*) c FROM messages WHERE from_id=? AND created_at>=?').get(uid, weekAgo).c
    + db.prepare('SELECT COUNT(*) c FROM messages_group WHERE from_id=? AND created_at>=?').get(uid, weekAgo).c;
  const giftSent = db.prepare('SELECT COALESCE(SUM(value_cents),0) s FROM live_gift_txns WHERE from_id=? AND created_at>=?').get(uid, weekAgo).s;
  res.json({ week_moments: myWeek, last_year: lastYear, week_messages: msgCount, week_gift_cents: giftSent });
});

/* ================= 赚钱中心 v2（本模块重做：奖励提价 + 任务扩容） =================
   与 f9 旧赚钱中心共用 earn_tasks_done 同一张领取表（UNIQUE(user_id, task_key, day) 防重复领）：
   既有 4 个任务沿用原 key（login/checkin/msg3/moment），在哪个界面先领都只算一次；
   新增任务用 v2_ 前缀 key。每个任务的 progress 都来自真实行为表的当日计数，查不到来源的任务不许上架。
   奖励调整（分）：login 20→30、checkin 50→80、msg3 30→50、moment 40→60（+50%~+67%）；
   quiz/ad 的发放写死在 f9 答题/广告完成流程里（60/25），不在本模块改动范围，v2 界面以入口形式保留。 */
const earnDayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const earnDayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
function earnCount(sql, ...params) { try { return db.prepare(sql).get(...params).c || 0; } catch { return 0; } }
const EARN_TASKS = [
  { key: 'login', name: '每日登录', desc: '打开小聊就算完成', need: 1, reward: 30, count: () => 1 },
  { key: 'checkin', name: '每日签到', desc: '去打卡页签到后回来领', need: 1, reward: 80, count: uid => earnCount('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'msg3', name: '聊 3 句天', desc: '今天给好友发 3 条私聊消息', need: 3, reward: 50, count: uid => earnCount('SELECT COUNT(*) c FROM messages WHERE from_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'moment', name: '发 1 条动态', desc: '今天发过动态即可领', need: 1, reward: 60, count: uid => earnCount('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'v2_chat10', name: '热聊达人', desc: '今天私聊发 10 条消息', need: 10, reward: 80, count: uid => earnCount('SELECT COUNT(*) c FROM messages WHERE from_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'v2_group5', name: '群聊活跃', desc: '今天在群聊发 5 条消息', need: 5, reward: 60, count: uid => earnCount('SELECT COUNT(*) c FROM messages_group WHERE from_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'v2_moment3', name: '动态连发', desc: '今天发 3 条动态', need: 3, reward: 90, count: uid => earnCount('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at>=?', uid, earnDayStart()) },
  { key: 'v2_video5', name: '快刷观众', desc: '今天在快刷看 5 个视频', need: 5, reward: 50, count: uid => earnCount("SELECT COUNT(*) c FROM video_events WHERE user_id=? AND kind IN ('watch','complete') AND created_at>=?", uid, earnDayStart()) },
  { key: 'v2_video20', name: '快刷达人', desc: '今天在快刷看 20 个视频', need: 20, reward: 120, count: uid => earnCount("SELECT COUNT(*) c FROM video_events WHERE user_id=? AND kind IN ('watch','complete') AND created_at>=?", uid, earnDayStart()) },
  { key: 'v2_gb1', name: '留言墙留声', desc: '今天在任意留言墙写 1 条留言', need: 1, reward: 50, count: uid => earnCount("SELECT COUNT(*) c FROM gb_posts WHERE from_id=? AND status='ok' AND created_at>=?", uid, earnDayStart()) },
  // 象棋模块由另一执行者开发：chess_games 表可能尚未建好，earnCount 的 try/catch 兜底为 0（表不存在时任务显示 0 进度、不可领，不报错）
  { key: 'v2_chess1', name: '象棋对局', desc: '今天完成 1 局象棋对局', need: 1, reward: 100, count: uid => earnCount('SELECT COUNT(*) c FROM chess_games WHERE (red_id=? OR black_id=?) AND finished_at>0 AND finished_at>=?', uid, uid, earnDayStart()) },
];
router.get('/earn', (req, res) => {
  const day = earnDayStr();
  const done = new Set(db.prepare('SELECT task_key FROM earn_tasks_done WHERE user_id=? AND day=?').all(req.userId, day).map(r => r.task_key));
  res.json({
    day,
    wallet_cents: wallet.walletOf(req.userId).balance_cents,
    tasks: EARN_TASKS.map(t => ({ key: t.key, name: t.name, desc: t.desc, need: t.need, reward: t.reward, progress: Math.min(t.need, t.count(req.userId)), claimed: done.has(t.key) })),
    methods: ['每日任务', '答题赚钱', '看广告', '任务市场接单', '二手闲置出售', '抢红包', '零钱理财收益', '幸运转盘', '炒股盈利', '众筹/拍卖变现'],
  });
});
router.post('/earn/claim', (req, res) => {
  const t = EARN_TASKS.find(x => x.key === String((req.body || {}).task_key || ''));
  if (!t) return res.status(404).json({ msg: '任务不存在' });
  if (t.count(req.userId) < t.need) return res.status(400).json({ msg: '任务还没完成' });
  try {
    db.prepare('INSERT INTO earn_tasks_done(user_id, task_key, day, reward_cents, created_at) VALUES (?,?,?,?,?)').run(req.userId, t.key, earnDayStr(), t.reward, Date.now());
  } catch { return res.status(400).json({ msg: '今天已经领过了' }); }
  wallet.credit(req.userId, t.reward, 'earn_task', 0, '', '赚钱中心：' + t.name);
  res.json({ ok: true, reward_cents: t.reward, balance_cents: wallet.walletOf(req.userId).balance_cents });
});

module.exports = router;
module.exports.modPerms = modPerms;
module.exports.kickFromRoom = kickFromRoom;
module.exports.buildRecProfile = buildRecProfile;
