/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-retention) 用户留存 + 活跃系统 · 路由
   用户端 /api/retention/*；后台 /admin/api/retention/*（adminRouter）。
   任务/成就的进度一律从源表实时计算（消息/动态/点赞/签到/好友/钱包流水等），不另存计数器，
   领奖走 utils/retention.claimReward：台账 UNIQUE 幂等 + 金币日上限 + wallet 账本留痕。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const R = require('../utils/retention');
const cfg = require('../utils/config');

const router = express.Router();
router.use(auth);

const EXPLORE_FEATURES = ['novel', 'music', 'chess', 'stock', 'live', 'class'];
const cnt = (sql, ...args) => { try { const r = db.prepare(sql).get(...args); return r ? (r.c || 0) : 0; } catch { return 0; } };
function dayRange(day) { const s = R.dayStartMs(day); return [s, s + 86400000]; }
function msgCount(uid, s, e) {
  return cnt('SELECT (SELECT COUNT(*) FROM messages WHERE from_id=? AND created_at>=? AND created_at<?) + (SELECT COUNT(*) FROM messages_group WHERE from_id=? AND created_at>=? AND created_at<?) c', uid, s, e, uid, s, e);
}
function exploreDayCount(uid, fromDay, toDay) {
  try {
    const r = db.prepare(`SELECT COUNT(DISTINCT day) c FROM daily_activity WHERE user_id=? AND day>=? AND day<=? AND feature IN (${EXPLORE_FEATURES.map(() => '?').join(',')})`)
      .get(uid, fromDay, toDay, ...EXPLORE_FEATURES);
    return r ? r.c : 0;
  } catch { return 0; }
}
function exploreUsed(uid, fromDay, toDay) {
  try {
    const r = db.prepare(`SELECT COUNT(*) c FROM daily_activity WHERE user_id=? AND day>=? AND day<=? AND feature IN (${EXPLORE_FEATURES.map(() => '?').join(',')})`)
      .get(uid, fromDay, toDay, ...EXPLORE_FEATURES);
    return r ? r.c : 0;
  } catch { return 0; }
}

/* ================= 任务定义 ================= */
/* 每日任务：period=日期；每周任务：period=周键。progress/target 实时计算。 */
function taskDefs(uid) {
  const today = R.todayStr();
  const [ds, de] = dayRange(today);
  const wk = R.weekKey(today);
  const wStart = R.weekStartDay(today);
  const ws = R.dayStartMs(wStart), we = ws + 7 * 86400000;
  const checkedToday = cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND checkin_date=?', uid, today) > 0;
  const wkCheckinDays = cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND checkin_date>=? AND checkin_date<=?', uid, wStart, R.addDays(wStart, 6));
  return [
    // 每日
    { id: 'd_checkin', cycle: 'daily', period: today, name: '今日签到', desc: '完成今天的每日签到', target: 1, progress: checkedToday ? 1 : 0, coins: 10, exp: 10, go: 'checkin' },
    { id: 'd_msg3', cycle: 'daily', period: today, name: '畅聊一会儿', desc: '今天发送 3 条消息', target: 3, progress: msgCount(uid, ds, de), coins: 15, exp: 15, go: 'chat' },
    { id: 'd_moment1', cycle: 'daily', period: today, name: '分享日常', desc: '今天发布 1 条动态', target: 1, progress: cnt('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at>=? AND created_at<?', uid, ds, de), coins: 15, exp: 15, go: 'moments' },
    { id: 'd_like5', cycle: 'daily', period: today, name: '热心点赞', desc: '今天给动态点赞 5 次', target: 5, progress: cnt('SELECT COUNT(*) c FROM moment_likes WHERE user_id=? AND created_at>=? AND created_at<?', uid, ds, de), coins: 10, exp: 10, go: 'moments' },
    { id: 'd_explore1', cycle: 'daily', period: today, name: '探索新玩法', desc: '今天体验小说/音乐/象棋/股票/直播/班级任一功能', target: 1, progress: exploreUsed(uid, today, today), coins: 15, exp: 15, go: 'discover' },
    // 每周
    { id: 'w_msg30', cycle: 'weekly', period: wk, name: '本周话痨', desc: '本周发送 30 条消息', target: 30, progress: msgCount(uid, ws, we), coins: 60, exp: 50, go: 'chat' },
    { id: 'w_checkin5', cycle: 'weekly', period: wk, name: '签到不断档', desc: '本周签到 5 天', target: 5, progress: wkCheckinDays, coins: 60, exp: 50, go: 'checkin' },
    { id: 'w_moment3', cycle: 'weekly', period: wk, name: '记录生活', desc: '本周发布 3 条动态', target: 3, progress: cnt('SELECT COUNT(*) c FROM moments WHERE user_id=? AND created_at>=? AND created_at<?', uid, ws, we), coins: 50, exp: 40, go: 'moments' },
    { id: 'w_explore3', cycle: 'weekly', period: wk, name: '多栖玩家', desc: '本周在 3 个不同的日子体验探索功能', target: 3, progress: exploreDayCount(uid, wStart, R.addDays(wStart, 6)), coins: 50, exp: 40, go: 'discover' },
  ];
}
function taskState(uid, t) {
  const ref = t.id + '@' + t.period;
  const claimed = R.hasClaimed(uid, 'task', ref);
  const progress = Math.min(t.progress, t.target);
  return { ...t, progress, ref, claimed, claimable: !claimed && progress >= t.target };
}

/* 新手任务（一次性） */
function newbieDefs(uid) {
  const u = db.prepare('SELECT avatar, signature, interests FROM users WHERE id=?').get(uid) || {};
  const w = (() => { try { return db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(uid); } catch { return null; } })();
  return [
    { id: 'n_profile', name: '完善资料', desc: '设置头像或个性签名', done: !!(u.avatar || (u.signature && u.signature.trim())), coins: 20, exp: 20, go: 'profile' },
    { id: 'n_friend1', name: '第一个好友', desc: '添加 1 位好友', done: cnt('SELECT COUNT(*) c FROM friends WHERE user_id=?', uid) >= 1, coins: 30, exp: 25, go: 'friends' },
    { id: 'n_msg1', name: '第一条消息', desc: '给好友发 1 条消息', done: msgCount(uid, 0, Date.now() + 1) >= 1, coins: 20, exp: 20, go: 'chat' },
    { id: 'n_group1', name: '加入集体', desc: '加入 1 个群聊或班级', done: cnt('SELECT COUNT(*) c FROM group_members WHERE user_id=?', uid) >= 1 || cnt('SELECT COUNT(*) c FROM class_members WHERE user_id=?', uid) >= 1, coins: 30, exp: 25, go: 'groups' },
    { id: 'n_moment1', name: '第一条动态', desc: '发布 1 条动态', done: cnt('SELECT COUNT(*) c FROM moments WHERE user_id=?', uid) >= 1, coins: 20, exp: 20, go: 'moments' },
    { id: 'n_wallet', name: '开通钱包', desc: '设置 6 位支付密码', done: !!(w && w.pay_password), coins: 30, exp: 25, go: 'wallet' },
    { id: 'n_checkin1', name: '第一次签到', desc: '完成 1 次每日签到', done: cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=?', uid) >= 1, coins: 20, exp: 20, go: 'checkin' },
    { id: 'n_explore1', name: '逛逛发现', desc: '体验小说/音乐/象棋/股票任一功能', done: exploreUsed(uid, '1970-01-01', R.todayStr()) >= 1 || cnt('SELECT COUNT(*) c FROM novel_progress WHERE user_id=?', uid) >= 1 || cnt('SELECT COUNT(*) c FROM stock_trades WHERE user_id=?', uid) >= 1 || cnt('SELECT COUNT(*) c FROM chess_games WHERE red_id=? OR black_id=?', uid, uid) >= 1, coins: 20, exp: 20, go: 'discover' },
  ];
}

/* 成就（里程碑，一次性） */
function achvDefs(uid) {
  const totalMsg = msgCount(uid, 0, Date.now() + 1);
  const streak = R.streakOf(uid);
  const exp = R.expOf(uid);
  const defs = [
    { id: 'first_chat', name: '破冰者', desc: '发出第一条消息', target: 1, progress: totalMsg },
    { id: 'chat_100', name: '消息达人', desc: '累计发送 100 条消息', target: 100, progress: totalMsg },
    { id: 'chat_1000', name: '健谈者', desc: '累计发送 1000 条消息', target: 1000, progress: totalMsg },
    { id: 'friend_1', name: '初识', desc: '添加第一个好友', target: 1, progress: cnt('SELECT COUNT(*) c FROM friends WHERE user_id=?', uid) },
    { id: 'friend_10', name: '人缘好', desc: '拥有 10 位好友', target: 10, progress: cnt('SELECT COUNT(*) c FROM friends WHERE user_id=?', uid) },
    { id: 'group_1', name: '合群', desc: '加入第一个群聊', target: 1, progress: cnt('SELECT COUNT(*) c FROM group_members WHERE user_id=?', uid) },
    { id: 'moment_1', name: '初次分享', desc: '发布第一条动态', target: 1, progress: cnt('SELECT COUNT(*) c FROM moments WHERE user_id=?', uid) },
    { id: 'moment_20', name: '动态达人', desc: '累计发布 20 条动态', target: 20, progress: cnt('SELECT COUNT(*) c FROM moments WHERE user_id=?', uid) },
    { id: 'like_50', name: '热心肠', desc: '累计点赞 50 次', target: 50, progress: cnt('SELECT COUNT(*) c FROM moment_likes WHERE user_id=?', uid) },
    { id: 'checkin_total_7', name: '签到达人', desc: '累计签到 7 天', target: 7, progress: streak.total },
    { id: 'checkin_streak_30', name: '毅力帝', desc: '连续签到 30 天', target: 30, progress: streak.streak },
    { id: 'transfer_1', name: '第一笔转账', desc: '完成一次转账', target: 1, progress: cnt("SELECT COUNT(*) c FROM wallet_txns WHERE user_id=? AND type='transfer_out'", uid) },
    { id: 'redpacket_1', name: '散财童子', desc: '发出第一个红包', target: 1, progress: cnt("SELECT COUNT(*) c FROM wallet_txns WHERE user_id=? AND type='redpacket_out'", uid) },
    { id: 'deposit_1', name: '储蓄新星', desc: '完成第一笔存款', target: 1, progress: cnt('SELECT COUNT(*) c FROM deposits WHERE user_id=?', uid) },
    { id: 'stock_1', name: '股市初体验', desc: '完成第一笔股票交易', target: 1, progress: cnt('SELECT COUNT(*) c FROM stock_trades WHERE user_id=?', uid) },
    { id: 'novel_1', name: '书虫', desc: '开始阅读一本小说', target: 1, progress: cnt('SELECT COUNT(*) c FROM novel_progress WHERE user_id=?', uid) },
    { id: 'chess_1', name: '棋手', desc: '完成一局象棋对局', target: 1, progress: cnt('SELECT COUNT(*) c FROM chess_games WHERE red_id=? OR black_id=?', uid, uid) },
    { id: 'class_1', name: '同班同学', desc: '加入一个班级', target: 1, progress: cnt('SELECT COUNT(*) c FROM class_members WHERE user_id=?', uid) },
    { id: 'homework_1', name: '按时交作业', desc: '提交第一份作业', target: 1, progress: cnt('SELECT COUNT(*) c FROM homework_submissions WHERE student_id=?', uid) },
    { id: 'level_10', name: '成长新星', desc: '成长等级达到 Lv10', target: 10, progress: R.levelOf(exp) },
  ];
  return defs.map(d => ({ ...d, progress: Math.min(d.progress, d.target), coins: 30, exp: 30 }));
}

/* ================= 聚合首页 ================= */
function comebackStatus(uid) {
  // 最近一次活跃日（不含今天）：优先 daily_activity，其次 login_logs
  const today = R.todayStr();
  let lastDay = null;
  try {
    const r = db.prepare("SELECT MAX(day) d FROM daily_activity WHERE user_id=? AND feature='app' AND day<?").get(uid, today);
    if (r && r.d) lastDay = r.d;
  } catch {}
  if (!lastDay) {
    try {
      const rows = db.prepare('SELECT created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 2').all(uid);
      if (rows.length >= 2) lastDay = R.dateStr(new Date(rows[1].created_at));
      else if (rows.length === 1) {
        const u = db.prepare('SELECT created_at FROM users WHERE id=?').get(uid);
        if (u && rows[0].created_at - u.created_at > 7 * 86400000) lastDay = R.dateStr(new Date(u.created_at));
      }
    } catch {}
  }
  if (!lastDay) return { pending: false };
  const gapDays = Math.round((R.dayStartMs(today) - R.dayStartMs(lastDay)) / 86400000);
  if (gapDays < 7) return { pending: false, gapDays };
  // 30 天内只领一次：查最近一次 comeback 台账
  const last = db.prepare("SELECT created_at FROM retention_claims WHERE user_id=? AND kind='comeback' ORDER BY id DESC LIMIT 1").get(uid);
  if (last && Date.now() - last.created_at < 30 * 86400000) return { pending: false, gapDays };
  return { pending: true, gapDays };
}

router.get('/home', (req, res) => {
  const uid = req.userId;
  R.track(uid, 'app');
  const today = R.todayStr();
  const tasks = taskDefs(uid).map(t => taskState(uid, t));
  const newbie = newbieDefs(uid).map(t => ({ ...t, claimed: R.hasClaimed(uid, 'newbie', t.id) }));
  const newbieAllDone = newbie.every(t => t.done);
  const newbiePackClaimed = R.hasClaimed(uid, 'newbie_pack', 'all');
  const achvs = achvDefs(uid).map(a => ({ ...a, claimed: R.hasClaimed(uid, 'achv', a.id), achieved: a.progress >= a.target }));
  const exp = R.expOf(uid);
  const level = R.levelOf(exp);
  const claimableCount = tasks.filter(t => t.claimable).length
    + newbie.filter(t => t.done && !t.claimed).length
    + (newbieAllDone && !newbiePackClaimed ? 1 : 0)
    + achvs.filter(a => a.achieved && !a.claimed).length;
  // 待办聚合
  const [ds, de] = dayRange(today);
  const todo = {
    unreadPrivate: cnt(`SELECT COUNT(*) c FROM messages m WHERE m.to_id=? AND m.is_read=0
      AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=m.from_id), 0)
      AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)`, uid, uid, uid),
    friendRequests: cnt("SELECT COUNT(*) c FROM friend_requests WHERE to_id=? AND status='pending'", uid),
    pendingHomework: cnt(`SELECT COUNT(*) c FROM homeworks h JOIN class_members m ON m.class_id=h.class_id AND m.user_id=?
      WHERE NOT EXISTS (SELECT 1 FROM homework_submissions s WHERE s.homework_id=h.id AND s.student_id=?)`, uid, uid),
    claimable: claimableCount,
    checkedToday: cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND checkin_date=?', uid, today) > 0,
  };
  res.json({
    enabled: R.enabled(),
    todo,
    level: { level, exp, curNeed: R.levelNeed(level), nextNeed: level >= 50 ? null : R.levelNeed(level + 1) },
    newbie: { tasks: newbie, allDone: newbieAllDone, packClaimed: newbiePackClaimed, pack: { coins: 200, exp: 100 } },
    tasks,
    achievements: { total: achvs.length, done: achvs.filter(a => a.claimed).length, newlyAchieved: achvs.filter(a => a.achieved && !a.claimed) },
    comeback: comebackStatus(uid),
    streak: R.streakOf(uid),
    makeupCards: R.itemQty(uid, 'makeup_card'),
  });
});

/* ================= 领奖 ================= */
function claimHandler(kind) {
  return (req, res) => {
    const uid = req.userId;
    const id = String((req.body || {}).id || '');
    if (kind === 'task') {
      const t = taskDefs(uid).map(x => taskState(uid, x)).find(x => x.id === id);
      if (!t) return res.status(404).json({ msg: '任务不存在' });
      if (t.claimed) return res.status(400).json({ msg: '已领取' });
      if (!t.claimable) return res.status(400).json({ msg: '任务尚未完成' });
      const r = R.claimReward(uid, 'task', t.ref, t.coins, t.exp, 'task', '任务奖励：' + t.name);
      return res.json({ ok: true, ...r });
    }
    if (kind === 'newbie') {
      const t = newbieDefs(uid).find(x => x.id === id);
      if (!t) return res.status(404).json({ msg: '任务不存在' });
      if (!t.done) return res.status(400).json({ msg: '任务尚未完成' });
      const r = R.claimReward(uid, 'newbie', t.id, t.coins, t.exp, 'newbie', '新手任务：' + t.name);
      if (r.already) return res.status(400).json({ msg: '已领取' });
      return res.json({ ok: true, ...r });
    }
    if (kind === 'achv') {
      const a = achvDefs(uid).find(x => x.id === id);
      if (!a) return res.status(404).json({ msg: '成就不存在' });
      if (a.progress < a.target) return res.status(400).json({ msg: '成就尚未达成' });
      const r = R.claimReward(uid, 'achv', a.id, a.coins, a.exp, 'achv', '成就奖励：' + a.name);
      if (r.already) return res.status(400).json({ msg: '已领取' });
      return res.json({ ok: true, ...r });
    }
    return res.status(404).json({ msg: 'not found' });
  };
}
router.post('/claim/task', claimHandler('task'));
router.post('/claim/newbie', claimHandler('newbie'));
router.post('/claim/achv', claimHandler('achv'));

router.post('/claim/newbie-pack', (req, res) => {
  const uid = req.userId;
  const list = newbieDefs(uid);
  if (!list.every(t => t.done)) return res.status(400).json({ msg: '新手任务尚未全部完成' });
  const r = R.claimReward(uid, 'newbie_pack', 'all', 200, 100, 'newbie', '新手大礼包');
  if (r.already) return res.status(400).json({ msg: '已领取' });
  res.json({ ok: true, ...r });
});

/* 等级奖励：每达到一级可领一次（金币随等级递增，封顶走日上限） */
router.get('/level', (req, res) => {
  const uid = req.userId;
  const exp = R.expOf(uid);
  const level = R.levelOf(exp);
  const claimed = R.claimedRefs(uid, 'levelup');
  const claimable = [];
  for (let lv = 2; lv <= level; lv++) if (!claimed.has(String(lv))) claimable.push(lv);
  res.json({ level, exp, curNeed: R.levelNeed(level), nextNeed: level >= 50 ? null : R.levelNeed(level + 1), claimable });
});
router.post('/claim/levelup', (req, res) => {
  const uid = req.userId;
  const lv = Math.floor(Number((req.body || {}).level) || 0);
  const level = R.levelOf(R.expOf(uid));
  if (lv < 2 || lv > level) return res.status(400).json({ msg: '等级尚未达到' });
  const coins = Math.min(20 + lv * 5, 200);
  const r = R.claimReward(uid, 'levelup', String(lv), coins, 0, 'levelup', '升级奖励 Lv' + lv);
  if (r.already) return res.status(400).json({ msg: '已领取' });
  // 小特权：Lv10 发放专属头像框（走商城装备体系 user_items，已拥有则跳过）
  let frameGranted = false;
  if (lv === 10) {
    try {
      const own = db.prepare("SELECT id FROM user_items WHERE user_id=? AND item_id='frame-0'").get(uid);
      if (!own) {
        db.prepare('INSERT INTO user_items (user_id, item_id, name, category, icon, qty, created_at) VALUES (?,?,?,?,?,1,?)')
          .run(uid, 'frame-0', '头像框·蔷薇', 'frame', '🖼', Date.now());
        frameGranted = true;
      }
    } catch {}
  }
  res.json({ ok: true, ...r, frameGranted });
});

/* ================= 签到升级 ================= */
const STREAK_MILESTONES = [3, 7, 15, 30];
function milestoneReward(days) { return { 3: 20, 7: 50, 15: 100, 30: 200 }[days] || 0; }

router.get('/checkin', (req, res) => {
  const uid = req.userId;
  // 每月自动发 1 张补签卡（台账幂等，每月一次）
  const ym = R.todayStr().slice(0, 7);
  if (R.enabled() && !R.hasClaimed(uid, 'makeup_monthly', ym)) {
    try {
      db.prepare('INSERT INTO retention_claims (user_id, kind, ref, coins_cents, exp, day, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(uid, 'makeup_monthly', ym, 0, 0, R.todayStr(), Date.now());
      R.addItem(uid, 'makeup_card', 1);
    } catch {}
  }
  const st = R.streakOf(uid);
  const milestones = STREAK_MILESTONES.map(d => {
    const ref = d + '@' + st.episodeStart;
    return { days: d, reward: milestoneReward(d), reached: st.streak >= d, claimed: R.hasClaimed(uid, 'streak_ms', ref) };
  });
  const ymPrefix = ym;
  const rows = db.prepare('SELECT checkin_date, note FROM checkins WHERE user_id=? AND checkin_date LIKE ?').all(uid, ymPrefix + '%');
  res.json({
    streak: st.streak, total: st.total, episodeStart: st.episodeStart,
    checkedToday: cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND checkin_date=?', uid, R.todayStr()) > 0,
    makeupCards: R.itemQty(uid, 'makeup_card'),
    milestones,
    monthDays: rows.map(r => r.checkin_date),
  });
});

router.post('/checkin/makeup', (req, res) => {
  const uid = req.userId;
  if (!R.enabled()) return res.status(403).json({ msg: '留存奖励已关闭' });
  const date = String((req.body || {}).date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ msg: '日期格式不正确' });
  const today = R.todayStr();
  if (date >= today) return res.status(400).json({ msg: '只能补签过去的日期' });
  if (R.dayStartMs(today) - R.dayStartMs(date) > 31 * 86400000) return res.status(400).json({ msg: '只能补签最近 31 天内的日期' });
  if (cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=? AND checkin_date=?', uid, date)) return res.status(400).json({ msg: '这天已经签到过了' });
  if (R.itemQty(uid, 'makeup_card') < 1) return res.status(400).json({ msg: '没有可用的补签卡（每月自动发放 1 张）' });
  R.addItem(uid, 'makeup_card', -1);
  try {
    db.prepare('INSERT INTO checkins (user_id, checkin_date, note, created_at) VALUES (?,?,?,?)').run(uid, date, '补签', Date.now());
  } catch (e) {
    R.addItem(uid, 'makeup_card', 1);
    return res.status(400).json({ msg: '补签失败，请重试' });
  }
  res.json({ ok: true, streak: R.streakOf(uid), makeupCards: R.itemQty(uid, 'makeup_card') });
});

router.post('/checkin/milestone', (req, res) => {
  const uid = req.userId;
  const days = Math.floor(Number((req.body || {}).days) || 0);
  if (!STREAK_MILESTONES.includes(days)) return res.status(400).json({ msg: '里程碑不存在' });
  const st = R.streakOf(uid);
  if (st.streak < days) return res.status(400).json({ msg: `连续签到 ${days} 天后可领取` });
  const r = R.claimReward(uid, 'streak_ms', days + '@' + st.episodeStart, milestoneReward(days), days * 2, 'checkin', `连签 ${days} 天里程碑`);
  if (r.already) return res.status(400).json({ msg: '已领取' });
  res.json({ ok: true, ...r });
});

/* ================= 回归礼包 ================= */
router.post('/claim/comeback', (req, res) => {
  const uid = req.userId;
  const st = comebackStatus(uid);
  if (!st.pending) return res.status(400).json({ msg: '暂无可领取的回归礼包' });
  const r = R.claimReward(uid, 'comeback', R.todayStr(), 150, 50, 'comeback', '回归礼包');
  if (r.already) return res.status(400).json({ msg: '已领取' });
  R.addItem(uid, 'makeup_card', 1); // 礼包附赠补签卡 1 张
  // 会员体验：未持有 VIP 时给 3 天 VIP 体验（直接写 vip 字段，与 membership 口径一致）；已有会员则折算金币已在上方发放
  let vipDays = 0;
  try {
    const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid);
    const now = Date.now();
    if (!u || !(u.vip_until > now && (u.vip_level || 0) >= 1)) {
      db.prepare('UPDATE users SET vip_level=1, vip_until=? WHERE id=?').run(now + 3 * 86400000, uid);
      vipDays = 3;
    }
  } catch {}
  res.json({ ok: true, ...r, makeupCards: 1, vipDays });
});

/* ================= 新手引导 / 发现推荐 ================= */
router.get('/onboarding', (req, res) => {
  const uid = req.userId;
  const u = db.prepare('SELECT created_at, interests FROM users WHERE id=?').get(uid);
  const recUsers = db.prepare(`SELECT id, username, avatar, signature FROM users
    WHERE id<>? AND status='active' AND id NOT IN (SELECT friend_id FROM friends WHERE user_id=?)
    ORDER BY last_active_at DESC LIMIT 6`).all(uid, uid);
  const recGroups = db.prepare(`SELECT g.id, g.name, g.avatar, (SELECT COUNT(*) FROM group_members m WHERE m.group_id=g.id) members
    FROM groups g WHERE g.id NOT IN (SELECT group_id FROM group_members WHERE user_id=?) ORDER BY members DESC LIMIT 6`).all(uid);
  res.json({
    isNew: u ? (Date.now() - u.created_at < 3 * 86400000) : false,
    interests: (u && u.interests) || '',
    interestOptions: ['学习', '游戏', '音乐', '运动', '动漫', '美食', '科技', '阅读', '摄影', '聊天交友'],
    users: recUsers, groups: recGroups,
    topic: todayTopic(),
  });
});

function todayTopic() {
  const text = cfg.getSetting('retention_topic') || '今天你最想分享的一件小事';
  const tag = cfg.getSetting('retention_topic_tag') || '今日话题';
  return { text, tag };
}

router.get('/discover', (req, res) => {
  const uid = req.userId;
  const since = Date.now() - 48 * 3600000;
  const hotMoments = db.prepare(`SELECT m.id, m.content, m.created_at, u.username, u.avatar,
      (SELECT COUNT(*) FROM moment_likes l WHERE l.moment_id=m.id) likes
    FROM moments m JOIN users u ON u.id=m.user_id
    WHERE m.created_at>=? AND m.visibility='public' ORDER BY likes DESC, m.id DESC LIMIT 5`).all(since);
  const hotGroups = db.prepare(`SELECT g.id, g.name, g.avatar,
      (SELECT COUNT(*) FROM group_members mm WHERE mm.group_id=g.id) members,
      (SELECT COUNT(*) FROM messages_group mg WHERE mg.group_id=g.id AND mg.created_at>=?) recent_msgs
    FROM groups g ORDER BY recent_msgs DESC, members DESC LIMIT 5`).all(since);
  const recUsers = db.prepare(`SELECT id, username, avatar, signature FROM users
    WHERE id<>? AND status='active' AND id NOT IN (SELECT friend_id FROM friends WHERE user_id=?)
    ORDER BY last_active_at DESC LIMIT 5`).all(uid, uid);
  res.json({ topic: todayTopic(), hotMoments, hotGroups, recUsers });
});

/* 成就墙 */
router.get('/achievements', (req, res) => {
  const uid = req.userId;
  const list = achvDefs(uid).map(a => ({ ...a, claimed: R.hasClaimed(uid, 'achv', a.id), achieved: a.progress >= a.target }));
  res.json({ list, done: list.filter(a => a.claimed).length, total: list.length });
});
router.get('/tasks', (req, res) => {
  const uid = req.userId;
  res.json({ daily: taskDefs(uid).filter(t => t.cycle === 'daily').map(t => taskState(uid, t)), weekly: taskDefs(uid).filter(t => t.cycle === 'weekly').map(t => taskState(uid, t)) });
});

/* ================= 后台：留存与活跃面板 ================= */
const adminRouter = express.Router();
{
  const { adminAuth, hasPerm, permDeniedMsg } = require('../middleware/admin-auth');
  const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });
  adminRouter.use((req, res, next) => {
    adminAuth(req, res, () => {
      if (!hasPerm(req.admin, 'dashboard')) return res.status(403).json({ code: 403, msg: permDeniedMsg('dashboard'), perm: 'dashboard' });
      next();
    });
  });

  function activeUsersOn(day) {
    const r = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM daily_activity WHERE day=? AND feature=?').get(day, 'app');
    return r ? r.c : 0;
  }
  function activeUsersBetween(fromDay, toDay) {
    const r = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM daily_activity WHERE day>=? AND day<=? AND feature=?').get(fromDay, toDay, 'app');
    return r ? r.c : 0;
  }

  adminRouter.get('/stats', (req, res) => {
    R.backfillFromLoginLogs();
    const today = R.todayStr();
    const totalUsers = cnt('SELECT COUNT(*) c FROM users');
    const dau = activeUsersOn(today);
    const wau = activeUsersBetween(R.addDays(today, -6), today);
    const mau = activeUsersBetween(R.addDays(today, -29), today);
    const newToday = cnt('SELECT COUNT(*) c FROM users WHERE created_at>=?', R.dayStartMs(today));
    const new7 = cnt('SELECT COUNT(*) c FROM users WHERE created_at>=?', R.dayStartMs(R.addDays(today, -6)));
    const churned = cnt('SELECT COUNT(*) c FROM users WHERE last_active_at IS NOT NULL AND last_active_at<?', Date.now() - 14 * 86400000);
    // cohort 留存：注册满 N 天的批次中，在第 N 天当天活跃的占比
    function cohort(n) {
      const regDay = R.addDays(today, -n);
      const cohortSize = cnt('SELECT COUNT(*) c FROM users WHERE created_at>=? AND created_at<?', R.dayStartMs(regDay), R.dayStartMs(regDay) + 86400000);
      if (!cohortSize) return { days: n, cohort: 0, retained: 0, rate: null };
      const retained = cnt(`SELECT COUNT(*) c FROM users u WHERE u.created_at>=? AND u.created_at<?
        AND EXISTS (SELECT 1 FROM daily_activity a WHERE a.user_id=u.id AND a.day=? AND a.feature='app')`,
        R.dayStartMs(regDay), R.dayStartMs(regDay) + 86400000, today);
      return { days: n, cohort: cohortSize, retained, rate: Math.round(retained / cohortSize * 1000) / 10 };
    }
    const cohorts = [1, 3, 7, 30].map(cohort);
    // 近 14 天 DAU / 新增趋势
    const trend = [];
    for (let i = 13; i >= 0; i--) {
      const d = R.addDays(today, -i);
      trend.push({ day: d, dau: activeUsersOn(d), newUsers: cnt('SELECT COUNT(*) c FROM users WHERE created_at>=? AND created_at<?', R.dayStartMs(d), R.dayStartMs(d) + 86400000) });
    }
    // 功能使用率（近 7/30 天，用过该功能的活跃用户占同期活跃用户比）
    const FEATURE_LABELS = { chat: '聊天', moments: '动态', wallet: '钱包', stock: '股票', class: '班级', novel: '小说', music: '音乐', chess: '象棋', live: '直播', checkin: '签到', shop: '商城/会员', merchant: '商户' };
    function featureUsage(daysBack) {
      const from = R.addDays(today, -daysBack);
      const base = activeUsersBetween(from, today) || 0;
      return Object.keys(FEATURE_LABELS).map(f => {
        const r = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM daily_activity WHERE day>=? AND day<=? AND feature=?').get(from, today, f);
        const users = r ? r.c : 0;
        return { feature: f, label: FEATURE_LABELS[f], users, rate: base ? Math.round(users / base * 1000) / 10 : 0 };
      }).sort((a, b) => b.users - a.users);
    }
    const checkinToday = cnt('SELECT COUNT(*) c FROM checkins WHERE checkin_date=?', today);
    const claimsToday = db.prepare('SELECT kind, COUNT(*) n, COALESCE(SUM(coins_cents),0) coins FROM retention_claims WHERE day=? GROUP BY kind').all(today);
    const taskDoneUsers = cnt("SELECT COUNT(DISTINCT user_id) c FROM retention_claims WHERE day=? AND kind='task'", today);
    ok(res, {
      totalUsers, dau, wau, mau,
      dauRate: totalUsers ? Math.round(dau / totalUsers * 1000) / 10 : 0,
      newToday, new7, churned,
      cohorts, trend,
      features7: featureUsage(6), features30: featureUsage(29),
      checkinToday, checkinRate: dau ? Math.round(checkinToday / dau * 1000) / 10 : 0,
      taskDoneUsers, claimsToday,
      config: { enabled: R.enabled(), coinDailyCap: R.coinDailyCap(), topic: todayTopic() },
    });
  });

  /* 留存配置写入（走配置中心留版本） */
  adminRouter.post('/config', (req, res) => {
    const { isOwner } = require('../middleware/admin-auth');
    if (!isOwner(req.admin) && !hasPerm(req.admin, 'system') && !hasPerm(req.admin, 'siteset'))
      return res.status(403).json({ code: 403, msg: permDeniedMsg('system'), perm: 'system' }); // (v1.15.1) 配置写收紧
    const { key, value } = req.body || {};
    const ALLOWED = ['retention_enabled', 'retention_daily_coin_cap_cents', 'retention_daily_exp_cap', 'retention_topic', 'retention_topic_tag'];
    if (!ALLOWED.includes(key)) return res.status(400).json({ code: 400, msg: '不允许的配置键' });
    let v = String(value);
    if (key === 'retention_daily_coin_cap_cents') v = String(Math.max(0, Math.min(1000000, Math.floor(Number(value) || 0)))); // (v1.15.1) 金币日上限钳制 ¥10,000
    if (key === 'retention_daily_exp_cap') v = String(Math.max(0, Math.min(100000, Math.floor(Number(value) || 0))));
    const vid = cfg.setSetting(key, v, req.admin.id, 'retention-panel');
    ok(res, { version_id: vid, key, value: v });
  });
}

module.exports = router;
module.exports.adminRouter = adminRouter;
