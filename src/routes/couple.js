/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 情侣空间（仿 QQ 情侣空间）：绑定/相恋天数/纪念日/情侣相册/私密日记/每日打卡/亲密度/情侣 VIP（爱心标识）
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
db.exec(`CREATE TABLE IF NOT EXISTS couple_spaces (
  pair_key TEXT PRIMARY KEY, start_date TEXT NOT NULL, intimacy INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS couple_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pair_key TEXT NOT NULL, user_id INTEGER NOT NULL, url TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS couple_diaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pair_key TEXT NOT NULL, author_id INTEGER NOT NULL, content TEXT NOT NULL, mood TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS couple_checkins (
  pair_key TEXT NOT NULL, user_id INTEGER NOT NULL, day TEXT NOT NULL, PRIMARY KEY(pair_key, user_id, day)
);
CREATE TABLE IF NOT EXISTS couple_vip (
  pair_key TEXT PRIMARY KEY, until INTEGER NOT NULL, buyer_id INTEGER NOT NULL, updated_at INTEGER NOT NULL
);`);
try { db.prepare("ALTER TABLE couple_photos ADD COLUMN video TEXT DEFAULT ''").run(); } catch {}
try { db.prepare("ALTER TABLE couple_diaries ADD COLUMN kind TEXT DEFAULT 'diary'").run(); } catch {}
try { db.prepare("ALTER TABLE couple_diaries ADD COLUMN day TEXT DEFAULT ''").run(); } catch {}
/* (38·AE2) 自定义纪念日（绑定日自动记为 start_date；本表只记额外纪念日） */
db.exec(`CREATE TABLE IF NOT EXISTS couple_anniversaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pair_key TEXT NOT NULL, title TEXT NOT NULL,
  date TEXT NOT NULL, remind_days INTEGER DEFAULT 3, last_notify_year INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);`);
const now = () => Date.now();
const dayKey38 = () => new Date().toISOString().slice(0, 10);
function myCouple(uid) {
  // (38·AE1) 仅正式绑定（status='active'）才开通空间；待确认不生效
  const rel = db.prepare("SELECT * FROM relationships WHERE (a=? OR b=?) AND type IN ('情侣','爱人') AND (status IS NULL OR status='active')").get(uid, uid);
  if (!rel) return null;
  const partnerId = rel.a === uid ? rel.b : rel.a;
  return { pairKey: rel.pair_key, partnerId, type: rel.type };
}
/* 连打天数：从今天往前数连续有打卡记录的天数 */
function streakOf(pairKey, uid) {
  let n = 0; const d = new Date();
  for (;;) {
    const k = d.toISOString().slice(0, 10);
    const has = db.prepare('SELECT pair_key FROM couple_checkins WHERE pair_key=? AND user_id=? AND day=?').get(pairKey, uid, k);
    if (!has) break;
    n++; d.setDate(d.getDate() - 1);
    if (n > 3650) break;
  }
  return n;
}
function spaceOf(pairKey) {
  let s = db.prepare('SELECT * FROM couple_spaces WHERE pair_key=?').get(pairKey);
  if (!s) {
    const today = new Date().toISOString().slice(0, 10);
    db.prepare('INSERT INTO couple_spaces(pair_key, start_date, intimacy, created_at) VALUES (?,?,0,?)').run(pairKey, today, now());
    s = db.prepare('SELECT * FROM couple_spaces WHERE pair_key=?').get(pairKey);
  }
  return s;
}
function vipOf(pairKey) {
  const v = db.prepare('SELECT * FROM couple_vip WHERE pair_key=?').get(pairKey);
  return v && v.until > now() ? v : null;
}
function levelOf(intimacy) {
  if (intimacy >= 1000) return '挚爱永恒';
  if (intimacy >= 600) return '热恋期';
  if (intimacy >= 300) return '甜蜜期';
  if (intimacy >= 100) return '心动期';
  return '初恋期';
}
function addIntimacy(pairKey, n) {
  db.prepare('UPDATE couple_spaces SET intimacy=intimacy+? WHERE pair_key=?').run(n, pairKey);
}
router.get('/mine', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.json({ couple: null });
  const s = spaceOf(c.pairKey);
  const partner = db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(c.partnerId);
  const days = Math.max(1, Math.floor((new Date(new Date().toISOString().slice(0, 10)) - new Date(s.start_date)) / 86400000) + 1);
  const vip = vipOf(c.pairKey);
  const photos = db.prepare('SELECT COUNT(*) c FROM couple_photos WHERE pair_key=?').get(c.pairKey).c;
  const diaries = db.prepare("SELECT COUNT(*) c FROM couple_diaries WHERE pair_key=? AND (kind IS NULL OR kind='diary')").get(c.pairKey).c;
  const today = new Date().toISOString().slice(0, 10);
  const checked = !!db.prepare('SELECT pair_key FROM couple_checkins WHERE pair_key=? AND user_id=? AND day=?').get(c.pairKey, req.userId, today);
  const partnerChecked = !!db.prepare('SELECT pair_key FROM couple_checkins WHERE pair_key=? AND user_id=? AND day=?').get(c.pairKey, c.partnerId, today);
  // (38·AE2) 里程碑只做纪念点亮，不发任何奖励（VIP 类奖励仍走既有火花里程碑，不重复发）
  const milestones = [7, 30, 100, 365].map(d => ({ days: d, lit: days >= d }));
  const annivs = db.prepare('SELECT * FROM couple_anniversaries WHERE pair_key=? ORDER BY date').all(c.pairKey).map(a => {
    const next = new Date(a.date); const t = new Date(today);
    let diff = Math.round((next - t) / 86400000);
    // 每年重复的纪念日：今年已过则算明年
    if (diff < 0) { next.setFullYear(next.getFullYear() + 1); diff = Math.round((next - t) / 86400000); }
    return { ...a, in_days: diff };
  });
  // 纪念日提前提醒：进入提醒窗且本年度未提醒过 → 各给双方一条通知（一年一次）
  try {
    const year = new Date().getFullYear();
    for (const a of annivs) {
      if (a.in_days <= (a.remind_days || 0) && a.in_days >= 0 && a.last_notify_year !== year) {
        db.prepare('UPDATE couple_anniversaries SET last_notify_year=? WHERE id=?').run(year, a.id);
        for (const uid of [req.userId, c.partnerId]) db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, '💑 纪念日提醒：「' + a.title + '」还有 ' + a.in_days + ' 天', now());
      }
    }
  } catch {}
  const dailyToday = db.prepare("SELECT d.*, u.username FROM couple_diaries d JOIN users u ON u.id=d.author_id WHERE d.pair_key=? AND d.kind='daily' AND d.day=? ORDER BY d.id DESC").all(c.pairKey, today);
  res.json({ couple: { partner, type: c.type, start_date: s.start_date, days, intimacy: s.intimacy, level: levelOf(s.intimacy), vip_until: vip ? vip.until : 0, photos, diaries, checked_today: checked, partner_checked_today: partnerChecked, streak: streakOf(c.pairKey, req.userId), partner_streak: streakOf(c.pairKey, c.partnerId), milestones, anniversaries: annivs, daily_today: dailyToday, price_cents: 1800 } });
});
/* ---------- (38·AE2) 纪念日 ---------- */
router.get('/anniversaries', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  res.json(db.prepare('SELECT * FROM couple_anniversaries WHERE pair_key=? ORDER BY date').all(c.pairKey));
});
router.post('/anniversaries', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  const title = String(req.body.title || '').trim().slice(0, 30);
  const date = String(req.body.date || '').slice(0, 10);
  const remind = Math.max(0, Math.min(30, Number(req.body.remind_days) || 3));
  if (!title) return res.status(400).json({ msg: '纪念日名称不能为空' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ msg: '日期格式不对' });
  const info = db.prepare('INSERT INTO couple_anniversaries(pair_key, title, date, remind_days, created_at) VALUES (?,?,?,?,?)').run(c.pairKey, title, date, remind, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/anniversaries/:id', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  db.prepare('DELETE FROM couple_anniversaries WHERE id=? AND pair_key=?').run(req.params.id, c.pairKey);
  res.json({ ok: true });
});
/* ---------- (38·AE2) 空间留言板（双人可见；与私密日记分开两栏） ---------- */
router.get('/board', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  res.json(db.prepare(`SELECT d.*, u.username FROM couple_diaries d JOIN users u ON u.id=d.author_id WHERE d.pair_key=? AND d.kind='board' ORDER BY d.id DESC LIMIT 100`).all(c.pairKey));
});
router.post('/board', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  const content = String(req.body.content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ msg: '留言不能为空' });
  const info = db.prepare("INSERT INTO couple_diaries(pair_key, author_id, content, mood, kind, created_at) VALUES (?,?,?,?, 'board', ?)").run(c.pairKey, req.userId, content, '', now());
  addIntimacy(c.pairKey, 1);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
/* ---------- (38·AE2) 每日一句 / 心情打卡：每人每天一条，互相可见 ---------- */
router.post('/daily', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' });
  const text = String(req.body.text || '').trim().slice(0, 200);
  const mood = String(req.body.mood || '').slice(0, 10);
  if (!text) return res.status(400).json({ msg: '先写一句今日心情' });
  const today = dayKey38();
  const ex = db.prepare("SELECT id FROM couple_diaries WHERE pair_key=? AND author_id=? AND kind='daily' AND day=?").get(c.pairKey, req.userId, today);
  if (ex) db.prepare('UPDATE couple_diaries SET content=?, mood=? WHERE id=?').run(text, mood, ex.id);
  else db.prepare("INSERT INTO couple_diaries(pair_key, author_id, content, mood, kind, day, created_at) VALUES (?,?,?,?, 'daily', ?, ?)").run(c.pairKey, req.userId, text, mood, today, now());
  res.json({ ok: true });
});
router.post('/set-start', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '还没有绑定情侣关系' });
  spaceOf(c.pairKey);
  const d = String(req.body.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ msg: '日期格式不对' });
  db.prepare('UPDATE couple_spaces SET start_date=? WHERE pair_key=?').run(d, c.pairKey);
  res.json({ ok: true });
});
router.post('/photo', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '还没有绑定情侣关系' });
  const vip = vipOf(c.pairKey);
  const count = db.prepare('SELECT COUNT(*) c FROM couple_photos WHERE pair_key=?').get(c.pairKey).c;
  const limit = vip ? 200 : 20;
  if (count >= limit) return res.status(400).json({ msg: `相册已满（${limit} 张），开通情侣 VIP 可扩到 200 张` });
  const url = String(req.body.url || '').slice(0, 300);
  if (!url) return res.status(400).json({ msg: '缺少照片' });
  const video = String(req.body.video || '').slice(0, 300);
  const info = db.prepare('INSERT INTO couple_photos(pair_key, user_id, url, video, created_at) VALUES (?,?,?,?,?)').run(c.pairKey, req.userId, url, video, now());
  addIntimacy(c.pairKey, 2);
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/photos', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' }); // (38·AE2/AE3) 第三人 403，不返回他人相册
  res.json(db.prepare('SELECT * FROM couple_photos WHERE pair_key=? ORDER BY id DESC LIMIT 200').all(c.pairKey));
});
router.delete('/photo/:id', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '无情侣空间' });
  db.prepare('DELETE FROM couple_photos WHERE id=? AND pair_key=?').run(req.params.id, c.pairKey);
  res.json({ ok: true });
});
router.post('/diary', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '还没有绑定情侣关系' });
  const content = String(req.body.content || '').slice(0, 1000);
  if (!content) return res.status(400).json({ msg: '日记不能为空' });
  const info = db.prepare('INSERT INTO couple_diaries(pair_key, author_id, content, mood, created_at) VALUES (?,?,?,?,?)').run(c.pairKey, req.userId, content, String(req.body.mood || '').slice(0, 10), now());
  addIntimacy(c.pairKey, 3);
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(c.partnerId, '💌 TA 在情侣空间写了一篇新日记，去看看', now()); } catch {}
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/diaries', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(403).json({ msg: '仅情侣双方可见' }); // (38·AE2/AE3) 第三人 403
  res.json(db.prepare(`SELECT d.*, u.username FROM couple_diaries d JOIN users u ON u.id=d.author_id WHERE d.pair_key=? AND (d.kind IS NULL OR d.kind='diary') ORDER BY d.id DESC LIMIT 100`).all(c.pairKey));
});
router.post('/checkin', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '还没有绑定情侣关系' });
  spaceOf(c.pairKey);
  const today = new Date().toISOString().slice(0, 10);
  try { db.prepare('INSERT INTO couple_checkins(pair_key, user_id, day) VALUES (?,?,?)').run(c.pairKey, req.userId, today); }
  catch { return res.status(400).json({ msg: '今天已经打过卡啦' }); }
  addIntimacy(c.pairKey, 5);
  res.json({ ok: true, gained: 5 });
});
router.post('/vip/buy', (req, res) => {
  const c = myCouple(req.userId);
  if (!c) return res.status(400).json({ msg: '先绑定情侣关系才能开通情侣 VIP' });
  const months = [1, 3, 12].includes(Number(req.body.months)) ? Number(req.body.months) : 1;
  const price = 1800 * months;
  const wallet = require('./wallet');
  const pw = wallet.checkPayPw(req.userId, String(req.body.pay_password || ''));
  if (!pw.ok) return res.status(400).json({ msg: pw.msg });
  /* round18：旧代码不查 debit 返回值（debit 不抛错，try/catch 形同虚设）——扣款失败也照样开通情侣 VIP；且参数错位。改为失败即报真因、不开通 */
  if (!wallet.debit(req.userId, price, 'couple_vip', c.partnerId || 0, '', `情侣 VIP ${months} 个月`)) return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, price, 'couple_vip') });
  const cur = vipOf(c.pairKey);
  const base = cur ? cur.until : now();
  const until = base + months * 30 * 86400000;
  db.prepare('INSERT INTO couple_vip(pair_key, until, buyer_id, updated_at) VALUES (?,?,?,?) ON CONFLICT(pair_key) DO UPDATE SET until=excluded.until, buyer_id=excluded.buyer_id, updated_at=excluded.updated_at').run(c.pairKey, until, req.userId, now());
  try { db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(c.partnerId, '💖 TA 为你们开通了情侣 VIP，爱心标识已点亮', now()); } catch {}
  res.json({ ok: true, until });
});
router.get('/badge/:uid', (req, res) => {
  const c = myCouple(Number(req.params.uid));
  if (!c) return res.json({ couple_vip: false });
  res.json({ couple_vip: !!vipOf(c.pairKey), couple: true });
});
module.exports = router;
module.exports.myCouple = myCouple;
