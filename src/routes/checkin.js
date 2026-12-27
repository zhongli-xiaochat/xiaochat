/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_checkin_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_checkin_7f3a;

const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
const V = require('../utils/validate'); // (v1.16.0·①)

/* (19) 拍照打卡记录：照片走既有上传链路（upload_ledger 台账），这里只存引用+位置+时间。
   透明口径：前端点开页面先明示、相机预览全程可见、用户点「确认上传」才调上传与本接口；
   本接口只接受本人提交、且 photo_url 必须能在 upload_ledger 里查到属于本人，杜绝伪造/盗用他人照片。 */
db.exec(`CREATE TABLE IF NOT EXISTS photo_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  photo_url TEXT NOT NULL,
  lat REAL, lng REAL, address TEXT DEFAULT '',
  checkin_date TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photo_checkins_user ON photo_checkins(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_photo_checkins_date ON photo_checkins(checkin_date, id);`);

function dateStr(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function streakOf(uid) {
  const rows = db.prepare('SELECT checkin_date FROM checkins WHERE user_id=?').all(uid);
  const set = new Set(rows.map(r => r.checkin_date));
  let streak = 0;
  const cursor = new Date();
  if (!set.has(dateStr(cursor))) cursor.setDate(cursor.getDate() - 1); // 今天还没打卡时，从昨天往前数
  while (set.has(dateStr(cursor))) { streak++; cursor.setDate(cursor.getDate() - 1); }
  return { streak, total: rows.length };
}

router.get('/status', (req, res) => {
  const today = dateStr(new Date());
  const row = db.prepare('SELECT * FROM checkins WHERE user_id=? AND checkin_date=?').get(req.userId, today);
  const { streak, total } = streakOf(req.userId);
  res.json({ checked: !!row, today: row || null, streak, total });
});

router.post('/', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'checkin')) return res.status(403).json({ msg: '你的打卡功能已被管理员限制' });
  const today = dateStr(new Date());
  /* (v1.16.0·①) INSERT OR IGNORE + changes 判定：并发双击/多端同打只有一路发成长值，
     旧版先查后插在多进程下两路都过、成长值双发（UNIQUE 冲突还会抛 500）。 */
  const ins = db.prepare('INSERT OR IGNORE INTO checkins (user_id, checkin_date, note, mood, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, today, V.cleanText((req.body || {}).note, 200), V.cleanText((req.body || {}).mood, 4), Date.now());
  if (!ins.changes) return res.status(400).json({ msg: '今天已打卡' });
  const { streak, total } = streakOf(req.userId);
  // 签到领成长（快手极速版式）：基础 +5 成长值，VIP ×2、SVIP ×3
  let growthGain = 0;
  try {
    const mult = [1, 2, 3][require('../utils/vip').vipLevel(req.userId)] || 1;
    growthGain = 5 * mult;
    require('../utils/growth').addGrowth(req.userId, growthGain);
  } catch {}
  res.json({ ok: true, streak, total, growthGain });
});

/* (19) 拍照打卡提交：body { photo_url, lat, lng, address }
   - photo_url 必须是本人经 /api/upload/image 上传成功的图片（upload_ledger 查属主）；
   - 落 photo_checkins 一条记录；当日还没打过卡时同时完成当日打卡并发成长值（与文字打卡共用一份，不重复发）。 */
router.post('/photo', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'checkin')) return res.status(403).json({ msg: '你的打卡功能已被管理员限制' });
  const { photo_url, lat, lng, address } = req.body || {};
  if (!photo_url || typeof photo_url !== 'string' || !photo_url.startsWith('/uploads/image/')) {
    return res.status(400).json({ msg: '请先拍摄并确认上传照片' });
  }
  const own = db.prepare('SELECT id FROM upload_ledger WHERE user_id=? AND url=?').get(req.userId, photo_url);
  if (!own) return res.status(400).json({ msg: '照片未上传成功或不属于你，请重新拍摄上传' });
  let la = null, ln = null;
  if (lat !== undefined && lat !== null && lat !== '' && lng !== undefined && lng !== null && lng !== '') {
    // (v1.16.0·①) 布尔/数组坐标拒绝（Number(true)===1 曾可伪造坐标落库）
    if (typeof lat === 'boolean' || typeof lng === 'boolean' || Array.isArray(lat) || Array.isArray(lng)) return res.status(400).json({ msg: '位置坐标不合法' });
    la = Number(lat); ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) {
      return res.status(400).json({ msg: '位置坐标不合法' });
    }
  }
  const today = dateStr(new Date());
  const now = Date.now();
  // (v1.16.0·①) 拍照打卡每日上限：旧版可无限刷 photo_checkins 行（存储/列表膨胀）
  const todayPhotos = db.prepare('SELECT COUNT(*) c FROM photo_checkins WHERE user_id=? AND checkin_date=?').get(req.userId, today).c;
  if (todayPhotos >= 30) return res.status(429).json({ msg: '今日拍照打卡次数已达上限' });
  const ins = db.prepare('INSERT INTO photo_checkins (user_id, photo_url, lat, lng, address, checkin_date, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.userId, photo_url, la, ln, V.cleanText(address, 200), today, now);
  // 与每日打卡打通：今天还没打过 → 顺带完成打卡 + 发成长（规则与文字打卡完全一致）；已打过则只记照片，不重复发
  let checkedNow = false, growthGain = 0;
  const chkIns = db.prepare('INSERT OR IGNORE INTO checkins (user_id, checkin_date, note, mood, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, today, '拍照打卡', '', now);
  if (chkIns.changes) {
    checkedNow = true;
    try {
      const mult = [1, 2, 3][require('../utils/vip').vipLevel(req.userId)] || 1;
      growthGain = 5 * mult;
      require('../utils/growth').addGrowth(req.userId, growthGain);
    } catch {}
  }
  const { streak, total } = streakOf(req.userId);
  res.json({ ok: true, id: ins.lastInsertRowid, checkedNow, growthGain, streak, total });
});

// (19) 我的拍照打卡记录（只看自己的）
router.get('/photo/mine', (req, res) => {
  const rows = db.prepare('SELECT id, photo_url, lat, lng, address, checkin_date, created_at FROM photo_checkins WHERE user_id=? ORDER BY id DESC LIMIT 60')
    .all(req.userId);
  res.json(rows);
});

// 打卡日历：某年某月打过卡的日期
router.get('/calendar', (req, res) => {
  const ymRaw = String(req.query.ym || dateStr(new Date()).slice(0, 7)); // YYYY-MM
  // (v1.16.0·①) ym 严格格式：旧版 ym='%' 可 LIKE 匹配全部打卡记录、超长串进查询
  const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(ymRaw) ? ymRaw : dateStr(new Date()).slice(0, 7);
  const rows = db.prepare("SELECT checkin_date, note FROM checkins WHERE user_id=? AND checkin_date LIKE ?")
    .all(req.userId, ym + '%');
  res.json(rows);
});

// 打卡排行榜：scope=friends 好友圈（按连续天数）/ scope=all 全站（按累计天数）
router.get('/ranking', (req, res) => {
  if (req.query.scope === 'all') {
    const list = db.prepare(`SELECT u.id, u.username, u.avatar, COUNT(*) total FROM checkins c JOIN users u ON u.id=c.user_id
      GROUP BY c.user_id ORDER BY total DESC LIMIT 30`).all();
    return res.json(list.map(r => ({ ...r, streak: streakOf(r.id).streak })));
  }
  const friends = db.prepare('SELECT friend_id FROM friends WHERE user_id=?').all(req.userId).map(r => r.friend_id);
  const ids = [req.userId, ...friends];
  const list = ids.map(id => {
    const u = db.prepare('SELECT id, username, avatar FROM users WHERE id=?').get(id);
    const { streak, total } = streakOf(id);
    return { ...u, streak, total };
  }).sort((a, b) => b.streak - a.streak || b.total - a.total);
  res.json(list);
});

module.exports = router;
