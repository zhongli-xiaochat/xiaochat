/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 认证体系（J）：商家认证 + 官方账号认证（站长授予）。
// 与既有 /api/verify（个人/企业徽章申请制）并存不冲突：本模块管的是「商家店铺认证」与「官方账号」。
// 商家认证 10 玩法：①认证徽章全站展示 ②认证商家专属榜 ③信用分（真实经营数据算）
// ④保证金标识（¥500 代管、可退） ⑤店铺列表优先排序 ⑥认证专属平台优惠券发放权
// ⑦认证年检（1 年期、到期提醒、续期申请） ⑧撤销与申诉通道 ⑨数据看板升级（近 7 日趋势）
// ⑩认证特权页（商家中心集中展示开通状态）
// 官方认证 10 玩法：①官方徽章 ②官方公告/活动发布（socket 全站推送） ③官方旗舰店标识
// ④官方话题 ⑤官方直播标识（作者页数据带 official） ⑥用户搜索置顶
// ⑦官方数据看板（后台认证管理页） ⑧官方客服入口 ⑨官方活动（公告的活动类） ⑩官方账号列表页
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');

const router = express.Router();
router.use(auth);

const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('users', 'official', 'INTEGER DEFAULT 0');
addCol('food_shops', 'verified', 'INTEGER DEFAULT 0');
addCol('food_shops', 'verify_expires', 'INTEGER DEFAULT 0');
addCol('food_shops', 'deposit_cents', 'INTEGER DEFAULT 0');
addCol('shop_coupons', 'scope', "TEXT DEFAULT 'shop'");
db.exec(`
CREATE TABLE IF NOT EXISTS merchant_verifies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  shop_name TEXT DEFAULT '', category TEXT DEFAULT '', contact TEXT DEFAULT '',
  storefront_url TEXT DEFAULT '', license_url TEXT DEFAULT '',
  status TEXT DEFAULT 'pending', reason TEXT DEFAULT '', appeal TEXT DEFAULT '',
  created_at INTEGER NOT NULL, reviewed_at INTEGER DEFAULT 0, expires_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS official_topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
);
`);

const DEPOSIT = 50000; // ¥500 保证金
function myShop(uid) { return db.prepare('SELECT * FROM food_shops WHERE owner_id=? ORDER BY id DESC LIMIT 1').get(uid); }
function creditScore(shop) {
  const total = db.prepare('SELECT COUNT(*) c FROM meal_orders WHERE shop_key=?').get('m' + shop.id).c;
  const refunds = db.prepare("SELECT COUNT(*) c FROM meal_orders WHERE shop_key=? AND status IN ('refunded','refund_pending')").get('m' + shop.id).c;
  const rv = db.prepare('SELECT COALESCE(AVG(stars),0) a FROM dish_reviews WHERE shop_key=?').get('m' + shop.id);
  const rating = rv ? rv.a : 0;
  const refundRate = total ? refunds / total : 0;
  return Math.max(0, Math.min(100, Math.round(50 + rating * 9 + Math.min(20, total * 0.2) - refundRate * 40)));
}
function shopOut(shop) {
  return { ...shop, full_reduce: (() => { try { return JSON.parse(shop.full_reduce || '[]'); } catch { return []; } })(),
    credit_score: creditScore(shop), verified: !!shop.verified, deposit_paid: (shop.deposit_cents || 0) >= DEPOSIT };
}

/* ---------- 商家认证 ---------- */
router.get('/mine', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop) return res.json({ shop: null });
  const app = db.prepare('SELECT * FROM merchant_verifies WHERE shop_id=? ORDER BY id DESC LIMIT 1').get(shop.id);
  const trend = db.prepare(`SELECT date(created_at/1000, 'unixepoch', 'localtime') d, COUNT(*) orders, COALESCE(SUM(total_cents),0) income
    FROM meal_orders WHERE shop_key=? AND created_at>? GROUP BY d ORDER BY d`).all('m' + shop.id, Date.now() - 7 * 86400000);
  res.json({ shop: shopOut(shop), application: app || null, trend, deposit_required: DEPOSIT });
});
router.post('/apply', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop || shop.status !== 'approved') return res.status(400).json({ msg: '先通过商家入驻审核，再申请认证' });
  const pending = db.prepare("SELECT id FROM merchant_verifies WHERE shop_id=? AND status IN ('pending','appealed')").get(shop.id);
  if (pending) return res.status(400).json({ msg: '已有认证申请在审核中' });
  const info = db.prepare('INSERT INTO merchant_verifies(shop_id, user_id, shop_name, category, contact, storefront_url, license_url, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(shop.id, req.userId, String(req.body.shop_name || shop.name).slice(0, 40), String(req.body.category || '').slice(0, 20),
      String(req.body.contact || '').slice(0, 40), String(req.body.storefront_url || '').slice(0, 300), String(req.body.license_url || '').slice(0, 300), 'pending', Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/appeal', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop) return res.status(400).json({ msg: '没有店铺' });
  const app = db.prepare("SELECT * FROM merchant_verifies WHERE shop_id=? AND status IN ('rejected','revoked') ORDER BY id DESC LIMIT 1").get(shop.id);
  if (!app) return res.status(400).json({ msg: '没有可申诉的认证记录' });
  db.prepare("UPDATE merchant_verifies SET status='appealed', appeal=? WHERE id=?").run(String(req.body.text || '').slice(0, 500), app.id);
  res.json({ ok: true });
});
router.post('/deposit/pay', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop || !shop.verified) return res.status(400).json({ msg: '认证通过后才能缴保证金' });
  if ((shop.deposit_cents || 0) >= DEPOSIT) return res.status(400).json({ msg: '保证金已缴足' });
  const chk = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!chk.ok) return res.status(400).json({ msg: chk.msg });
  if (!wallet.debit(req.userId, DEPOSIT - (shop.deposit_cents || 0), 'verify_deposit', 0, '', '商家认证保证金 ' + shop.name))
    return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, DEPOSIT - (shop.deposit_cents || 0), 'verify_deposit') });
  db.prepare('UPDATE food_shops SET deposit_cents=? WHERE id=?').run(DEPOSIT, shop.id);
  res.json({ ok: true, deposit_cents: DEPOSIT });
});
router.post('/deposit/refund', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop || (shop.deposit_cents || 0) < DEPOSIT) return res.status(400).json({ msg: '没有可退的保证金' });
  const pendingRefund = db.prepare("SELECT id FROM meal_orders WHERE shop_key=? AND status='refund_pending'").get('m' + shop.id);
  if (pendingRefund) return res.status(400).json({ msg: '有未处理的退款单，处理完才能退保证金' });
  wallet.credit(req.userId, DEPOSIT, 'verify_deposit_back', 0, '', '商家认证保证金退还 ' + shop.name);
  db.prepare('UPDATE food_shops SET deposit_cents=0 WHERE id=?').run(shop.id);
  res.json({ ok: true });
});
/* 认证商家专属：平台通用券（普通商家只能发本店券） */
router.post('/platform-coupon', (req, res) => {
  const shop = myShop(req.userId);
  if (!shop || !shop.verified) return res.status(403).json({ msg: '认证商家专属：通过商家认证后可发放平台通用券' });
  const threshold = Math.max(0, Number(req.body.threshold_cents || 0));
  const off = Math.max(1, Number(req.body.off_cents || 0));
  const total = Math.min(1000, Math.max(1, Number(req.body.total || 50)));
  const info = db.prepare("INSERT INTO shop_coupons(shop_key, title, off_cents, min_cents, total, claimed, enabled, expires_at, scope, created_at) VALUES ('',?,?,?,?,0,1,0,'platform',?)")
    .run('认证商家平台券 · ' + shop.name, off, threshold, total, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

/* ---------- 官方认证 ---------- */
router.get('/officials', (req, res) => {
  const rows = db.prepare('SELECT id, username, avatar, custom_id, signature FROM users WHERE official=1 ORDER BY id').all();
  res.json(rows.map(u => ({
    ...u,
    followers: db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(u.id).c,
    works: db.prepare("SELECT COUNT(*) c FROM moments WHERE user_id=? AND videos IS NOT NULL AND videos NOT IN ('', '[]')").get(u.id).c,
  })));
});
router.get('/topics', (req, res) => {
  const rows = db.prepare('SELECT t.*, u.username FROM official_topics t LEFT JOIN users u ON u.id=t.created_by ORDER BY t.id DESC LIMIT 50').all();
  res.json(rows.map(t => ({ ...t, moments: db.prepare('SELECT COUNT(*) c FROM moments WHERE tags LIKE ? OR content LIKE ?').get('%"' + t.name + '"%', '%#' + t.name + '%').c })));
});
router.post('/official/announce', (req, res) => {
  const me = db.prepare('SELECT official FROM users WHERE id=?').get(req.userId);
  if (!me || !me.official) return res.status(403).json({ msg: '官方账号专属功能' });
  const title = String(req.body.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ msg: '标题必填' });
  const kind = req.body.kind === '官方活动' ? '官方活动' : '官方公告';
  const info = db.prepare('INSERT INTO news_posts(title, body, kind, created_by, pinned, created_at) VALUES (?,?,?,?,1,?)')
    .run(title, String(req.body.body || '').slice(0, 2000), kind, req.userId, Date.now());
  try { const io = require('../utils/io').getIo(); if (io) io.emit('news:new', { id: Number(info.lastInsertRowid), title, kind, at: Date.now() }); } catch {}
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/official/topics', (req, res) => {
  const me = db.prepare('SELECT official FROM users WHERE id=?').get(req.userId);
  if (!me || !me.official) return res.status(403).json({ msg: '官方账号专属功能' });
  const name = String(req.body.name || '').replace(/^#/, '').trim().slice(0, 20);
  if (!name) return res.status(400).json({ msg: '话题名必填' });
  const info = db.prepare('INSERT INTO official_topics(name, created_by, created_at) VALUES (?,?,?)').run(name, req.userId, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

/* 认证三态查询（第 15 轮 G 项新增）：供前端组件判断 已认证 / 申请中 / 无
   official=users.official 旗标；badge=verify 体系徽章（official 优先）；pending=verify_apps 有待审申请 */
router.get('/official-status/:uid', (req, res) => {
  const uid = Number(req.params.uid);
  if (!uid) return res.status(400).json({ msg: '参数不正确' });
  const u = db.prepare('SELECT official FROM users WHERE id=?').get(uid);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const badge = db.prepare("SELECT kind, color, label FROM verifications WHERE user_id=? ORDER BY (kind='official') DESC, id LIMIT 1").get(uid) || null;
  const pending = !!db.prepare("SELECT id FROM verify_apps WHERE user_id=? AND status='pending' LIMIT 1").get(uid);
  res.json({ official: !!u.official, badge, pending });
});

module.exports = router;
/* 源流有记：小聊之木，根在钟李，枝叶可改，根不可冒。 */
