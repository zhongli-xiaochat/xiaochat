/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 拍卖行 + 仓库：用户闲置物品/装扮/SVIP 天数可挂牌出售。
   规则（站长口径，写死）：
   - 挂牌即托管：资产先从卖家名下扣下，流拍/下架原样退回。
   - 成交税走全站统一税率（utils/tax，默认 20%），从卖家所得扣，页面明示税前/税额/税后，税款记入平台账「拍卖行账户」并落税务档案。
   - SVIP 天数挂牌：只能卖自己的剩余天数，单次上限 10 天（红线）。
   - 防自买自卖：同账号禁止竞拍/购买自己的挂牌（服务端强制）。
   - 竞拍出价即托管扣款，被超价立即退回；全部走 wallet 正规账 + PIN 验证。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');

const router = express.Router();
router.use(auth);

db.exec(`
CREATE TABLE IF NOT EXISTS auction_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL,
  kind TEXT NOT NULL, ref_key TEXT DEFAULT '', name TEXT NOT NULL, icon TEXT DEFAULT '',
  qty INTEGER DEFAULT 1, days INTEGER DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'fixed', start_price_cents INTEGER NOT NULL, current_bid_cents INTEGER DEFAULT 0,
  highest_bidder INTEGER DEFAULT 0, media_url TEXT DEFAULT '', media_type TEXT DEFAULT '',
  ends_at INTEGER NOT NULL, status TEXT DEFAULT 'open', winner_id INTEGER DEFAULT 0, deal_price_cents INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auction_listing_bids (
  id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL, bidder_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auction_status ON auction_listings(status, ends_at);
`);
const now = () => Date.now();
const DAY = 86400000;
const taxMod = require('../utils/tax'); // (1.11·F) 全站统一税率，默认 20%
const taxRate = () => taxMod.taxRateBp() / 10000;
const SVIP_MAX_DAYS = 10;

function dressName(key) {
  try {
    const { CATALOGS } = require('./features30');
    for (const slot of Object.keys(CATALOGS)) { const it = CATALOGS[slot].find(i => i.key === key); if (it) return { name: it.name, slot }; }
  } catch {}
  return { name: key, slot: '' };
}
/* ---------- 仓库 ---------- */
function warehouseOf(uid) {
  const items = db.prepare('SELECT * FROM user_items WHERE user_id=? AND qty>0 ORDER BY id DESC').all(uid)
    .map(r => ({ kind: 'item', ref_key: r.item_id, name: r.name, category: r.category, icon: r.icon || '🎁', qty: r.qty, source: '商城购买' }));
  const dresses = db.prepare('SELECT * FROM dress_owned WHERE user_id=? ORDER BY created_at DESC').all(uid)
    .map(r => { const d = dressName(r.item_key); return { kind: 'dress', ref_key: r.item_key, name: d.name, category: '装扮·' + (d.slot || ''), icon: '🎀', qty: 1, source: '装扮中心' }; });
  const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid) || {};
  const svipDays = (u.vip_level >= 2 && u.vip_until > now()) ? Math.floor((u.vip_until - now()) / DAY) : 0;
  return { items, dresses, svip: { is_svip: svipDays > 0, remaining_days: svipDays, max_list_days: SVIP_MAX_DAYS } };
}
router.get('/warehouse', (req, res) => res.json(warehouseOf(req.userId)));

/* ---------- 资产托管进出 ---------- */
function takeAsset(uid, kind, refKey, qty, days) {
  if (kind === 'item') {
    const row = db.prepare('SELECT * FROM user_items WHERE user_id=? AND item_id=?').get(uid, refKey);
    if (!row || row.qty < qty) throw new Error('仓库里这件物品数量不足');
    db.prepare('UPDATE user_items SET qty=qty-? WHERE user_id=? AND item_id=?').run(qty, uid, refKey);
    return { name: row.name, icon: row.icon || '🎁' };
  }
  if (kind === 'dress') {
    const row = db.prepare('SELECT * FROM dress_owned WHERE user_id=? AND item_key=?').get(uid, refKey);
    if (!row) throw new Error('你还没有这件装扮');
    const eq = db.prepare('SELECT * FROM dress_equip WHERE user_id=? AND item_key=?').get(uid, refKey);
    if (eq) db.prepare('UPDATE dress_equip SET item_key=\'\' WHERE user_id=? AND item_key=?').run(uid, refKey);
    db.prepare('DELETE FROM dress_owned WHERE user_id=? AND item_key=?').run(uid, refKey);
    return { name: dressName(refKey).name, icon: '🎀' };
  }
  if (kind === 'svip_days') {
    const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid);
    if (!u || u.vip_level < 2 || !u.vip_until || u.vip_until <= now()) throw new Error('你当前不是 SVIP，没有可售天数');
    if (days > SVIP_MAX_DAYS) throw new Error(`SVIP 天数单次挂牌上限 ${SVIP_MAX_DAYS} 天`);
    if (u.vip_until - days * DAY < now()) throw new Error('你的 SVIP 剩余天数不足 ' + days + ' 天');
    db.prepare('UPDATE users SET vip_until=vip_until-? WHERE id=?').run(days * DAY, uid);
    return { name: `SVIP ${days} 天`, icon: '👑' };
  }
  throw new Error('不支持的资产类型');
}
/* v1.23.14 种子挂牌30条（含股份，幂等，site_settings seed1244_enabled=0 可关） */
function seedAuction1244(){try{
 const en=db.prepare("SELECT value FROM site_settings WHERE key='seed1244_enabled'").get();
 if(en&&en.value==='0')return;
 const open=db.prepare("SELECT COUNT(*) c FROM auction_listings WHERE status='open' AND ref_key LIKE 'seed1244-%'").get().c;
 if(open>=30)return;
 const names=[['share','贵州茅台股份凭证 ×100股'],['share','比亚迪股份凭证 ×500股'],['share','宁德时代股份凭证 ×200股'],['share','腾讯控股股份凭证 ×100股'],['share','苹果股份凭证 ×50股'],['share','英伟达股份凭证 ×20股']];
 for(let i=open;i<30;i++){const isShare=i<names.length;
  const nm=isShare?names[i][1]:['限定头像框','星空聊天气泡','奶蛙主题包','SVIP体验卡','金色昵称牌','稀有贴纸包','动态封面模板','专属入场特效'][i%8]+' · 第'+(i+1)+'号';
  db.prepare(`INSERT INTO auction_listings(seller_id,kind,ref_key,name,icon,qty,days,mode,start_price_cents,current_bid_cents,highest_bidder,media_url,media_type,ends_at,created_at)
   VALUES(0,?,?,?,?,1,0,'auction',?,0,0,'','',?,?)`).run(isShare?'share':'item','seed1244-'+i,nm,isShare?'📈':'🎁',(i+1)*1000,now()+72*3600000,now());}
}catch(e){}}
function giveAsset(uid, l) {
  if (l.kind === 'share' || l.kind === 'item') {
    db.prepare(`INSERT INTO user_items(user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?, ?,?)
      ON CONFLICT(user_id, item_id) DO UPDATE SET qty = qty + excluded.qty`)
      .run(uid, l.ref_key, l.name, '拍卖行', l.icon || '🎁', l.qty, now());
  } else if (l.kind === 'dress') {
    db.prepare('INSERT OR IGNORE INTO dress_owned (user_id, item_key, created_at) VALUES (?,?,?)').run(uid, l.ref_key, now());
  } else if (l.kind === 'svip_days') {
    require('./membership').grantVip(uid, 2, l.days);
  }
}
function listingView(l, uid) {
  const seller = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(l.seller_id) || {};
  const bids = db.prepare('SELECT COUNT(*) c FROM auction_listing_bids WHERE listing_id=?').get(l.id).c;
  return { ...l, seller_name: seller.username || (l.seller_id === 0 ? '平台官方' : ''), seller_avatar: seller.avatar || '', bid_count: bids, is_mine: l.seller_id === uid, tax_rate_bp: taxMod.taxRateBp(), tax_note: `成交收 ${(taxMod.taxRateBp() / 100).toFixed(0)}% 税（从卖家所得扣）`, agreement: '股份/资产拍卖协议：成交价含20%交易税（卖家承担），税前/税额/税后明示；站内虚拟资产，不可提现，不构成投资建议。竞拍即同意本协议。' };
}
/* ---------- 结算扫描（读接口触发，与全站懒结算口径一致） ---------- */
function settleExpired() {
  const rows = db.prepare("SELECT * FROM auction_listings WHERE status='open' AND ends_at<=?").all(now());
  for (const l of rows) {
    try {
      db.exec('BEGIN');
      if (l.mode === 'auction' && l.highest_bidder) {
        const price = l.current_bid_cents;
        const tx = taxMod.taxOn(price); const tax = tx.tax_cents;
        giveAsset(l.highest_bidder, l);
        /* fix1302 种子拍品seller_id=0平台挂牌:所得记平台账,不credit(0)抛错锁死托管金 */
        if (l.seller_id > 0) wallet.credit(l.seller_id, tx.net_cents, 'auction_income', l.highest_bidder, 'auction:' + l.id, `拍卖成交「${l.name}」：税前 ¥${(price / 100).toFixed(2)}，扣税 ${(tx.rate_bp / 100).toFixed(0)}% ¥${(tax / 100).toFixed(2)}，税后 ¥${(tx.net_cents / 100).toFixed(2)}`);
        taxMod.recordTax(l.seller_id, 'auction', 'auction:' + l.id, price, tax, tx.rate_bp);
        try { require('../utils/platform').record('auction', 1, tax, l.seller_id, 'auction:' + l.id, `拍卖成交税 ${(tx.rate_bp / 100).toFixed(0)}%`); } catch {}
        db.prepare("UPDATE auction_listings SET status='sold', winner_id=?, deal_price_cents=? WHERE id=?").run(l.highest_bidder, price, l.id);
      } else {
        if (l.highest_bidder && l.current_bid_cents > 0) wallet.credit(l.highest_bidder, l.current_bid_cents, 'auction_refund', l.seller_id, 'auction:' + l.id, '拍卖流拍，出价退回');
        if (l.seller_id > 0) giveAsset(l.seller_id, l);
        db.prepare("UPDATE auction_listings SET status='expired' WHERE id=?").run(l.id);
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} }
  }
}

/* ---------- 挂牌 ---------- */
router.post('/listings', (req, res) => {
  const b = req.body || {};
  const kind = ['item', 'dress', 'svip_days'].includes(b.kind) ? b.kind : '';
  if (!kind) return res.status(400).json({ msg: '请选择要出售的资产' });
  const pw = wallet.checkPayPw(req.userId, b.pay_password);
  if (!pw.ok) return res.status(400).json({ msg: pw.msg });
  const mode = b.mode === 'auction' ? 'auction' : 'fixed';
  const price = Math.round(Number(b.start_price_cents) || 0);
  if (price < 100) return res.status(400).json({ msg: '价格至少 ¥1' });
  if (price > 100000000) return res.status(400).json({ msg: '价格过高' });
  const hours = Math.min(168, Math.max(1, Math.round(Number(b.hours) || 24)));
  const qty = kind === 'item' ? Math.min(999, Math.max(1, Math.round(Number(b.qty) || 1))) : 1;
  const days = kind === 'svip_days' ? Math.round(Number(b.days) || 0) : 0;
  if (kind === 'svip_days' && (days < 1 || days > SVIP_MAX_DAYS)) return res.status(400).json({ msg: `SVIP 天数须为 1–${SVIP_MAX_DAYS} 天（单次挂牌上限 ${SVIP_MAX_DAYS} 天）` });
  if (kind === 'dress') {
    const dup = db.prepare("SELECT id FROM auction_listings WHERE seller_id=? AND kind='dress' AND ref_key=? AND status='open'").get(req.userId, String(b.ref_key || ''));
    if (dup) return res.status(400).json({ msg: '这件装扮已在挂牌中' });
  }
  try {
    db.exec('BEGIN');
    const meta = takeAsset(req.userId, kind, String(b.ref_key || ''), qty, days);
    const info = db.prepare(`INSERT INTO auction_listings (seller_id, kind, ref_key, name, icon, qty, days, mode, start_price_cents, media_url, media_type, ends_at, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, kind, String(b.ref_key || ''), meta.name, meta.icon, qty, days, mode, price,
      String(b.media_url || '').slice(0, 300), b.media_type === 'video' ? 'video' : (b.media_url ? 'image' : ''), now() + hours * 3600000, now());
    db.exec('COMMIT');
    res.json({ ok: true, id: Number(info.lastInsertRowid), tax_rate: taxRate(), tax_rate_bp: taxMod.taxRateBp() });
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
/* ---------- 浏览 / 搜索 ---------- */
router.get('/listings', (req, res) => {
  seedAuction1244(); settleExpired();
  const q = String(req.query.q || '').trim();
  const kind = String(req.query.kind || '');
  let sql = "SELECT * FROM auction_listings WHERE status='open'";
  const args = [];
  if (q) { sql += ' AND name LIKE ?'; args.push('%' + q + '%'); }
  if (['item', 'dress', 'svip_days'].includes(kind)) { sql += ' AND kind=?'; args.push(kind); }
  sql += ' ORDER BY id DESC LIMIT 100';
  res.json({ list: db.prepare(sql).all(...args).map(l => listingView(l, req.userId)) });
});
router.get('/listings/mine', (req, res) => {
  settleExpired();
  const list = db.prepare('SELECT * FROM auction_listings WHERE seller_id=? ORDER BY id DESC LIMIT 100').all(req.userId).map(l => listingView(l, req.userId));
  const myBids = db.prepare(`SELECT b.*, l.name, l.icon, l.status AS listing_status, l.current_bid_cents, l.ends_at, l.mode FROM auction_listing_bids b JOIN auction_listings l ON l.id=b.listing_id WHERE b.bidder_id=? ORDER BY b.id DESC LIMIT 100`).all(req.userId);
  res.json({ list, my_bids: myBids });
});
router.get('/listings/:id', (req, res) => {
  settleExpired();
  const l = db.prepare('SELECT * FROM auction_listings WHERE id=?').get(req.params.id);
  if (!l) return res.status(404).json({ msg: '挂牌不存在' });
  const bids = db.prepare(`SELECT b.amount_cents, b.created_at, u.username FROM auction_listing_bids b LEFT JOIN users u ON u.id=b.bidder_id WHERE b.listing_id=? ORDER BY b.amount_cents DESC LIMIT 20`).all(l.id)
    .map(x => ({ ...x, username: x.username ? x.username.slice(0, 1) + '**' : '用户' }));
  res.json({ listing: listingView(l, req.userId), bids });
});
/* ---------- 出价（托管） ---------- */
router.post('/listings/:id/bid', (req, res) => {
  settleExpired();
  const l = db.prepare('SELECT * FROM auction_listings WHERE id=?').get(req.params.id);
  if (!l || l.status !== 'open') return res.status(400).json({ msg: '挂牌已结束' });
  if (l.mode !== 'auction') return res.status(400).json({ msg: '这是一口价挂牌，请直接购买' });
  if (l.seller_id === req.userId) return res.status(400).json({ msg: '不能竞拍自己挂牌的物品（防自买自卖）' });
  const amount = Math.round(Number(req.body.amount_cents) || 0);
  const floor = l.highest_bidder ? l.current_bid_cents + 100 : l.start_price_cents;
  if (amount < floor) return res.status(400).json({ msg: `出价至少 ¥${(floor / 100).toFixed(2)}（每次至少加价 ¥1）` });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json({ msg: pw.msg });
  try {
    db.exec('BEGIN');
    const dok = wallet.debit(req.userId, amount, 'auction_hold', l.seller_id, 'auction:' + l.id, `竞拍托管「${l.name}」`);
    if (!dok) throw new Error(wallet.debitFailMsg(req.userId, amount, 'auction_hold'));
    if (l.highest_bidder && l.current_bid_cents > 0) wallet.credit(l.highest_bidder, l.current_bid_cents, 'auction_refund', req.userId, 'auction:' + l.id, '出价被超过，托管退回');
    db.prepare('INSERT INTO auction_listing_bids (listing_id, bidder_id, amount_cents, created_at) VALUES (?,?,?,?)').run(l.id, req.userId, amount, now());
    db.prepare('UPDATE auction_listings SET current_bid_cents=?, highest_bidder=? WHERE id=?').run(amount, req.userId, l.id);
    db.exec('COMMIT');
    res.json({ ok: true, current_bid_cents: amount });
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
/* ---------- 一口价购买（即时结算） ---------- */
router.post('/listings/:id/buy', (req, res) => {
  settleExpired();
  const l = db.prepare('SELECT * FROM auction_listings WHERE id=?').get(req.params.id);
  if (!l || l.status !== 'open') return res.status(400).json({ msg: '挂牌已结束' });
  if (l.mode !== 'fixed') return res.status(400).json({ msg: '这是竞拍挂牌，请出价' });
  if (l.seller_id === req.userId) return res.status(400).json({ msg: '不能购买自己挂牌的物品（防自买自卖）' });
  const pw = wallet.checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json({ msg: pw.msg });
  const price = l.start_price_cents;
  const tx = taxMod.taxOn(price); const tax = tx.tax_cents;
  try {
    db.exec('BEGIN');
    const dok = wallet.debit(req.userId, price, 'auction_buy', l.seller_id, 'auction:' + l.id, `拍卖行购买「${l.name}」`);
    if (!dok) throw new Error(wallet.debitFailMsg(req.userId, price, 'auction_buy'));
    giveAsset(req.userId, l);
    if (l.seller_id > 0) wallet.credit(l.seller_id, tx.net_cents, 'auction_income', req.userId, 'auction:' + l.id, `拍卖成交「${l.name}」：税前 ¥${(price / 100).toFixed(2)}，扣税 ${(tx.rate_bp / 100).toFixed(0)}% ¥${(tax / 100).toFixed(2)}，税后 ¥${(tx.net_cents / 100).toFixed(2)}`);
    taxMod.recordTax(l.seller_id, 'auction', 'auction:' + l.id, price, tax, tx.rate_bp);
    try { require('../utils/platform').record('auction', 1, tax, l.seller_id, 'auction:' + l.id, `拍卖成交税 ${(tx.rate_bp / 100).toFixed(0)}%`); } catch {}
    db.prepare("UPDATE auction_listings SET status='sold', winner_id=?, deal_price_cents=? WHERE id=?").run(req.userId, price, l.id);
    db.exec('COMMIT');
    res.json({ ok: true, price_cents: price, gross_cents: price, tax_cents: tax, tax_rate_bp: tx.rate_bp, net_cents: tx.net_cents, seller_net_cents: tx.net_cents });
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});
/* ---------- 下架（无出价时） ---------- */
router.post('/listings/:id/cancel', (req, res) => {
  const l = db.prepare('SELECT * FROM auction_listings WHERE id=?').get(req.params.id);
  if (!l || l.seller_id !== req.userId) return res.status(404).json({ msg: '挂牌不存在' });
  if (l.status !== 'open') return res.status(400).json({ msg: '挂牌已结束' });
  if (l.highest_bidder) return res.status(400).json({ msg: '已有出价，不能下架（等结束自动结算）' });
  try {
    db.exec('BEGIN');
    giveAsset(req.userId, l);
    db.prepare("UPDATE auction_listings SET status='cancelled' WHERE id=?").run(l.id);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} res.status(400).json({ msg: e.message }); }
});

module.exports = router;
