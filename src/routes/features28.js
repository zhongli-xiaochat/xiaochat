/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f28：聊天记录云端软清空 + SVIP 恢复 / 快刷（独立视频板块，推流控制+广告注入）
   / 创作者真实数据与作者主页 / 评论升级（动图·Live·@·红包·抽奖）/ 画质与 MP4 / 新奇玩法 20。
   计数一律真实表 COUNT；后台对数字的干预只通过真实操作（强制关注=真建 follows 行、限流=降权、下架=剔除）。 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

const now = () => Date.now();
const DAY = 86400000;
const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('comments', 'media_type', 'TEXT');
addCol('comments', 'media_url', "TEXT DEFAULT ''");
addCol('comments', 'live_video', "TEXT DEFAULT ''");
addCol('comments', 'mentions', "TEXT DEFAULT '[]'");
addCol('comments', 'packet_id', 'INTEGER DEFAULT 0');
addCol('comments', 'at_sec', 'INTEGER');
addCol('moments', 'video_low', "TEXT DEFAULT ''");
addCol('moments', 'cover', "TEXT DEFAULT ''");
addCol('moments', 'duet_of', 'INTEGER DEFAULT 0');
addCol('moments', 'series_id', 'INTEGER DEFAULT 0');
addCol('moments', 'music', "TEXT DEFAULT ''");
addCol('users', 'kq_max_quality', "TEXT DEFAULT ''");

db.exec(`
CREATE TABLE IF NOT EXISTS chat_clears (
  user_id INTEGER NOT NULL, conv_kind TEXT NOT NULL, conv_id INTEGER NOT NULL, cleared_at INTEGER NOT NULL,
  UNIQUE(user_id, conv_kind, conv_id)
);
CREATE TABLE IF NOT EXISTS feed_controls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, target_id INTEGER NOT NULL, mode TEXT NOT NULL,
  push_to_user INTEGER DEFAULT 0, weight REAL DEFAULT 0, expires_at INTEGER DEFAULT 0, created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feed_ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT DEFAULT '', media_url TEXT DEFAULT '', cover_url TEXT DEFAULT '',
  link_type TEXT DEFAULT 'moment', link_target TEXT DEFAULT '', freq INTEGER DEFAULT 8, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comment_packets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, comment_id INTEGER NOT NULL, moment_id INTEGER NOT NULL, from_id INTEGER NOT NULL,
  total_cents INTEGER NOT NULL, count INTEGER NOT NULL, claimed_cents INTEGER DEFAULT 0, claimed_count INTEGER DEFAULT 0,
  status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comment_packet_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT, packet_id INTEGER NOT NULL, user_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(packet_id, user_id)
);
CREATE TABLE IF NOT EXISTS comment_lotteries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, moment_id INTEGER NOT NULL, comment_id INTEGER DEFAULT 0, from_id INTEGER NOT NULL,
  keyword TEXT DEFAULT '', prize_cents INTEGER NOT NULL, status TEXT DEFAULT 'open', winner_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS work_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS force_follows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, target_id INTEGER NOT NULL, admin_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(user_id, target_id)
);
CREATE TABLE IF NOT EXISTS kq_history_clears (
  user_id INTEGER PRIMARY KEY, cleared_at INTEGER NOT NULL
);
`);

function getSetting(k, dft) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);
  return r && r.value !== '' && r.value != null ? r.value : dft;
}
function isAdmin(uid) {
  const u = db.prepare('SELECT role FROM users WHERE id=?').get(uid);
  return !!u && (u.role === 'admin' || u.role === 'owner');
}
const parseArr = s => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };

/* ================= A. 聊天记录：云端软清空 + SVIP 恢复 ================= */
router.post('/chat/clear', (req, res) => {
  const kind = req.body.kind === 'group' ? 'group' : 'private';
  const id = Number(req.body.id);
  if (!id) return res.status(400).json({ msg: '参数错误' });
  db.prepare(`INSERT INTO chat_clears(user_id, conv_kind, conv_id, cleared_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_kind, conv_id) DO UPDATE SET cleared_at=excluded.cleared_at`)
    .run(req.userId, kind, id, now());
  res.json({ ok: true, msg: '已清空：只是你这边看不到，云端保留 30 天，SVIP 可一键恢复' });
});
router.get('/chat/cleared', (req, res) => {
  const rows = db.prepare('SELECT * FROM chat_clears WHERE user_id=? ORDER BY cleared_at DESC').all(req.userId);
  const list = rows.map(r => {
    let name = '';
    if (r.conv_kind === 'private') {
      const u = db.prepare('SELECT username FROM users WHERE id=?').get(r.conv_id);
      name = u ? u.username : '用户' + r.conv_id;
    } else {
      const g = db.prepare('SELECT name FROM groups WHERE id=?').get(r.conv_id);
      name = g ? g.name : '群' + r.conv_id;
    }
    const daysPassed = Math.floor((now() - r.cleared_at) / DAY);
    return { kind: r.conv_kind, id: r.conv_id, name, cleared_at: r.cleared_at, days_left: Math.max(0, 30 - daysPassed), expired: daysPassed >= 30 };
  });
  const { vipLevel } = require('../utils/vip');
  res.json({ is_svip: vipLevel(req.userId) >= 2, list });
});
router.post('/chat/restore', (req, res) => {
  const { vipLevel } = require('../utils/vip');
  if (vipLevel(req.userId) < 2) return res.status(403).json({ msg: '聊天记录一键恢复是 SVIP 专属功能，开通 SVIP 后即可恢复 30 天内清空的记录', need_svip: true });
  const kind = req.body.kind === 'group' ? 'group' : 'private';
  const id = Number(req.body.id);
  const row = db.prepare('SELECT * FROM chat_clears WHERE user_id=? AND conv_kind=? AND conv_id=?').get(req.userId, kind, id);
  if (!row) return res.status(404).json({ msg: '没有这条清空记录' });
  if (now() - row.cleared_at > 30 * DAY) return res.status(410).json({ msg: '已超过 30 天，云端记录已过期，无法恢复', expired: true });
  db.prepare('DELETE FROM chat_clears WHERE user_id=? AND conv_kind=? AND conv_id=?').run(req.userId, kind, id);
  res.json({ ok: true, msg: '已恢复，重新打开会话即可看到全部历史' });
});

/* ================= B. 快刷 feed（f27 推荐 + 推流控制 + 广告注入） ================= */
function activeControls() {
  return db.prepare('SELECT * FROM feed_controls WHERE expires_at=0 OR expires_at>?').all(now());
}
function applyControls(items, uid, ctrls) {
  const myInterests = String((db.prepare('SELECT interests FROM users WHERE id=?').get(uid) || {}).interests || '')
    .split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const it of items) {
    let factor = 1, offline = false, push = false;
    for (const c of ctrls) {
      const hit = (c.scope === 'work' && c.target_id === it.id) || (c.scope === 'author' && c.target_id === it.user_id);
      if (!hit) continue;
      if (c.mode === 'offline' || c.mode === 'ban') offline = true;
      else if (c.mode === 'boost') factor *= (c.weight > 0 ? c.weight : 5);
      else if (c.mode === 'limit') factor *= (c.weight > 0 ? c.weight : 0.1);
      else if (c.mode === 'push_to' && c.push_to_user === uid) push = true;
    }
    if (offline) continue;
    let score = (it.score || 0) * factor;
    const tags = it.tags || [];
    if (myInterests.length && tags.some(t => myInterests.includes(t))) score *= 1.3;
    out.push({ ...it, score: Math.round(score * 1000) / 1000, pushed: push });
  }
  out.sort((a, b) => (b.pushed - a.pushed) || (b.score - a.score) || (b.id - a.id));
  // push_to 保证进前 3 条
  const pushedIdx = out.findIndex(x => x.pushed);
  if (pushedIdx > 2) { const [p] = out.splice(pushedIdx, 1); out.splice(2, 0, p); }
  return out;
}
function enrichWorkRows(rows, uid) {
  return rows.map(m => {
    const likeCount = db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(m.id).c;
    const commentCount = db.prepare("SELECT COUNT(*) c FROM comments WHERE target_type='moment' AND target_id=?").get(m.id).c;
    const liked = !!db.prepare('SELECT id FROM moment_likes WHERE moment_id=? AND user_id=?').get(m.id, uid);
    /* (38·I) 此前 enrichWorkRows 缺 favCount/faved/shareCount：follow/local 两 tab 的收藏数恒 0。
       与 recommend 路径同口径补齐（favorites 表 + video_events kind='share'）。 */
    const favCount = db.prepare("SELECT COUNT(*) c FROM favorites WHERE kind='moment' AND ref_id=?").get(m.id).c;
    const faved = !!db.prepare("SELECT id FROM favorites WHERE kind='moment' AND ref_id=? AND user_id=?").get(m.id, uid);
    const shareCount = db.prepare("SELECT COUNT(*) c FROM video_events WHERE kind='share' AND moment_id=?").get(m.id).c;
    const plays = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='watch'").get(m.id).c;
    const live = db.prepare("SELECT id, title FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(m.user_id);
    let duet = null;
    if (m.duet_of) {
      const dm = db.prepare('SELECT m.id, u.username FROM moments m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=?').get(m.duet_of);
      if (dm) duet = { id: dm.id, username: dm.username };
    }
    return {
      id: m.id, user_id: m.user_id, username: m.username, avatar: m.avatar,
      content: m.content || '', title: m.title || '', tags: parseArr(m.tags),
      videos: parseArr(m.videos), images: parseArr(m.images),
      video_low: m.video_low || '', cover: m.cover || parseArr(m.images)[0] || '',
      duet_of: m.duet_of || 0, duet, series_id: m.series_id || 0,
      music: m.music ? (() => { try { return JSON.parse(m.music); } catch { return null; } })() : null,
      likeCount, commentCount, liked, plays, favCount, faved, shareCount,
      product_dish_key: m.product_dish_key || '', product_shop_key: m.product_shop_key || '',
      author_official: 0,
      live_room: live ? { id: live.id, title: live.title } : null,
      created_at: m.created_at, visibility: m.visibility,
    };
  });
}
function injectAds(items) {
  const ads = db.prepare('SELECT * FROM feed_ads WHERE enabled=1 ORDER BY id').all();
  if (!ads.length || !items.length) return items;
  const freq = Math.max(3, Math.min(...ads.map(a => a.freq || 8)));
  const out = [];
  let ai = 0;
  items.forEach((it, i) => {
    out.push(it);
    if ((i + 1) % freq === 0) {
      const ad = ads[ai++ % ads.length];
      out.push({ is_ad: true, ad_id: ad.id, id: 'ad' + ad.id, title: ad.title, media_url: ad.media_url, cover_url: ad.cover_url, link_type: ad.link_type, link_target: ad.link_target, user_id: 0, username: '广告', avatar: '', content: ad.title, tags: [], videos: ad.media_url ? [ad.media_url] : [], images: ad.cover_url ? [ad.cover_url] : [], likeCount: 0, commentCount: 0, liked: false, plays: 0, created_at: ad.created_at });
    }
  });
  return out;
}
let recWeightsCache = null;
async function loopbackF27(req, size) {
  const port = process.env.PORT || 3000;
  const r = await fetch(`http://127.0.0.1:${port}/api/f27/feed?size=${size}`, { headers: { Authorization: req.headers.authorization || '' } });
  const j = await r.json();
  if (j && j.weights) recWeightsCache = j.weights;
  return Array.isArray(j.items) ? j.items : [];
}
/* v1.23.14 快刷种子200条站内生成内容（幂等，site_settings seed1244_enabled=0 可关） */
function seedKuaishuai1244(){try{
 const en=db.prepare("SELECT value FROM site_settings WHERE key='seed1244_enabled'").get();
 if(en&&en.value==='0')return;
 const c=db.prepare("SELECT COUNT(*) c FROM moments WHERE channel='kuaishuai' AND content LIKE '[站内种子]%'").get().c;
 if(c>=200)return;
 const bots=[];
 for(let i=1;i<=10;i++){const acc='seed1244_bot'+i;let u=db.prepare('SELECT id FROM users WHERE account=?').get(acc);
  if(!u){const info=db.prepare('INSERT INTO users(account,username,password_hash,created_at) VALUES(?,?,?,?)').run(acc,'小聊创作官'+i,'!seed1244-disabled',now());u={id:Number(info.lastInsertRowid)};}
  bots.push(u.id);}
 const topics=['城市夜色','山海之间','日常小确幸','运动瞬间','美食探店','萌宠日常','旅行碎片','手工日常','音乐现场','光影实验'];
 const ins=db.prepare(`INSERT INTO moments(user_id,content,images,videos,visibility,created_at,channel,title,tags) VALUES(?,?,'[]',?,'public',?,'kuaishuai',?,?)`);
 for(let i=c;i<200;i++){const topic=topics[i%10];
  ins.run(bots[i%10],'[站内种子] '+topic+' · 第'+(i+1)+'条（站内生成素材）',JSON.stringify(['/video/seed1244-'+(i%6+1)+'.mp4']),now()-i*60000,topic+' '+(i+1),JSON.stringify([topic,'站内种子']));}
}catch(e){}}
router.get('/feed', async (req, res) => { seedKuaishuai1244();
  const uid = req.userId;
  const tab = ['recommend', 'follow', 'local'].includes(req.query.tab) ? req.query.tab : 'recommend';
  const size = Math.min(30, Math.max(1, Number(req.query.size || 20)));
  const ctrls = activeControls();
  let items = [];
  try {
    if (tab === 'recommend') {
      const raw = await loopbackF27(req, 100);
      const ids = raw.map(x => x.id);
      const extra = {};
      if (ids.length) {
        db.prepare(`SELECT id, video_low, cover, duet_of, series_id, music, product_dish_key, product_shop_key FROM moments WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)
          .forEach(r => { extra[r.id] = r; });
      }
      const liveMap = {};
      items = raw.map(x => {
        const e = extra[x.id] || {};
        if (!(x.user_id in liveMap)) liveMap[x.user_id] = db.prepare("SELECT id, title FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(x.user_id) || null;
        return {
          ...x, video_low: e.video_low || '', cover: e.cover || (x.images || [])[0] || '',
          duet_of: e.duet_of || 0, series_id: e.series_id || 0,
          product_dish_key: e.product_dish_key || '', product_shop_key: e.product_shop_key || '',
          music: e.music ? (() => { try { return JSON.parse(e.music); } catch { return null; } })() : null,
          live_room: liveMap[x.user_id] ? { id: liveMap[x.user_id].id, title: liveMap[x.user_id].title } : null,
        };
      });
      items = applyControls(items, uid, ctrls);
      /* 付费加热/推流（f33）：只改分发顺序（权重排序），不改任何计数 */
      try {
        const boosts = db.prepare("SELECT moment_id, SUM(weight) w FROM video_boosts WHERE status='active' AND ends_at>? GROUP BY moment_id").all(Date.now());
        if (boosts.length) { const bm = {}; boosts.forEach(b => { bm[b.moment_id] = b.w; }); items = [...items].sort((a, b) => (bm[b.id] || 0) - (bm[a.id] || 0)); }
      } catch {}
    } else if (tab === 'follow') {
      const rows = db.prepare(`
        SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
        WHERE m.videos IS NOT NULL AND m.videos NOT IN ('', '[]') AND (m.anonymous IS NULL OR m.anonymous=0)
          AND (m.user_id=? OR ((m.visibility='public' OR (m.visibility='friends' AND EXISTS (SELECT 1 FROM friends fr WHERE fr.user_id=? AND fr.friend_id=m.user_id)) OR (m.visibility='followers' AND EXISTS (SELECT 1 FROM follows fo3 WHERE fo3.follower_id=? AND fo3.followee_id=m.user_id)))
            AND (EXISTS (SELECT 1 FROM follows fo WHERE fo.follower_id=? AND fo.followee_id=m.user_id)
              OR EXISTS (SELECT 1 FROM friends fr2 WHERE fr2.user_id=? AND fr2.friend_id=m.user_id))))
          AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=m.user_id) OR (bx.user_id=m.user_id AND bx.blocked_id=?))
        ORDER BY m.id DESC LIMIT 100`).all(uid, uid, uid, uid, uid, uid, uid);
      items = enrichWorkRows(rows, uid).map(x => ({ ...x, score: Math.pow(0.5, Math.max(0, (now() - x.created_at) / 3600000) / 72) * (1 + Math.log1p(x.likeCount * 2 + x.commentCount * 3)) }));
      items = applyControls(items, uid, ctrls);
    } else {
      const meRow = db.prepare('SELECT region FROM users WHERE id=?').get(uid);
      const region = meRow ? String(meRow.region || '') : '';
      const city = region ? region.split(/[\s·]/).filter(Boolean).pop() : '';
      if (!region) return res.json({ tab, needRegion: true, items: [], meta: feedMeta(uid) });
      const rows = db.prepare(`
        SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
        WHERE m.visibility='public' AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]') AND (m.anonymous IS NULL OR m.anonymous=0)
          AND (u.region=? OR m.loc_city=? OR m.loc_city LIKE ?)
          AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=m.user_id) OR (bx.user_id=m.user_id AND bx.blocked_id=?))
        ORDER BY m.id DESC LIMIT 100`).all(region, city, '%' + city + '%', uid, uid);
      items = enrichWorkRows(rows, uid).map(x => ({ ...x, score: Math.pow(0.5, Math.max(0, (now() - x.created_at) / 3600000) / 72) * (1 + Math.log1p(x.likeCount * 2 + x.commentCount * 3)) }));
      items = applyControls(items, uid, ctrls);
    }
  } catch (e) { return res.status(500).json({ msg: '快刷加载失败：' + e.message }); }
  const pageItems = injectAds(items.slice(0, size));
  // 正式版融合：给信息流条目补真实收藏/分享计数（收藏走 favorites 表、分享走 f27 埋点 kind='share'），前端收藏键做真 toggle
  try {
    const realIds = pageItems.filter(x => !x.is_ad && x.id).map(x => x.id);
    if (realIds.length) {
      const ph = realIds.map(() => '?').join(',');
      const favCnt = {}; const myFav = new Set();
      db.prepare(`SELECT ref_id, COUNT(*) c FROM favorites WHERE kind='moment' AND ref_id IN (${ph}) GROUP BY ref_id`).all(...realIds).forEach(r => { favCnt[r.ref_id] = r.c; });
      db.prepare(`SELECT ref_id FROM favorites WHERE user_id=? AND kind='moment' AND ref_id IN (${ph})`).all(uid, ...realIds).forEach(r => myFav.add(r.ref_id));
      const shareCnt = {};
      db.prepare(`SELECT moment_id, COUNT(*) c FROM video_events WHERE kind='share' AND moment_id IN (${ph}) GROUP BY moment_id`).all(...realIds).forEach(r => { shareCnt[r.moment_id] = r.c; });
      pageItems.forEach(x => { if (!x.is_ad && x.id) { x.favCount = favCnt[x.id] || 0; x.faved = myFav.has(x.id); x.shareCount = shareCnt[x.id] || 0; } });
    }
  } catch {}
  res.json({ tab, total: items.length, items: pageItems, meta: feedMeta(uid), weights: recWeightsCache });
});
/* (38·P) 快刷画质偏好（按账号）：quality_pref 三档 smooth/normal/original（空=未选过，走网络自动）；
 * saver_auto=省流量模式（自动跟随网络）总开关，默认开。 */
try { db.exec("ALTER TABLE users ADD COLUMN kq_quality_pref TEXT DEFAULT ''"); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN kq_saver_auto INTEGER DEFAULT 1'); } catch {}
router.get('/kq-prefs', (req, res) => {
  const u = db.prepare('SELECT kq_quality_pref, kq_saver_auto FROM users WHERE id=?').get(req.userId) || {};
  res.json({ quality_pref: u.kq_quality_pref || '', saver_auto: u.kq_saver_auto !== 0 });
});
router.post('/kq-prefs', (req, res) => {
  const sets = [], args = [];
  if (req.body.quality_pref !== undefined) {
    const v = ['smooth', 'normal', 'original', ''].includes(req.body.quality_pref) ? req.body.quality_pref : '';
    sets.push('kq_quality_pref=?'); args.push(v);
  }
  if (req.body.saver_auto !== undefined) { sets.push('kq_saver_auto=?'); args.push(req.body.saver_auto ? 1 : 0); }
  if (!sets.length) return res.status(400).json({ msg: '没有要修改的偏好' });
  db.prepare('UPDATE users SET ' + sets.join(',') + ' WHERE id=?').run(...args, req.userId);
  const u = db.prepare('SELECT kq_quality_pref, kq_saver_auto FROM users WHERE id=?').get(req.userId) || {};
  res.json({ ok: true, quality_pref: u.kq_quality_pref || '', saver_auto: u.kq_saver_auto !== 0 });
});
function feedMeta(uid) {
  const u = db.prepare('SELECT kq_max_quality, kq_quality_pref, kq_saver_auto FROM users WHERE id=?').get(uid) || {};
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const w = db.prepare("SELECT COALESCE(SUM(watch_ms),0) s FROM video_events WHERE user_id=? AND kind IN ('watch','complete') AND created_at>=?").get(uid, start.getTime());
  /* 播放画质按【观看者】等级：普通只给 480p 档，VIP/SVIP 可看 720p/原画档；后台单人上限可再收紧 */
  let lvl = 0;
  try { lvl = require('../utils/vip').vipLevel(uid); } catch {}
  let qd = getSetting('kq_quality_default', 'original');
  let qmax = u.kq_max_quality || '';
  if (lvl < 1) { qmax = 'low'; qd = 'low'; }
  return {
    quality_default: qd,
    quality_max: qmax,
    viewer_tier: lvl,
    quality_pref: u.kq_quality_pref || '',       // (38·P) 用户手动选过的档位（优先于自动策略）
    saver_auto: u.kq_saver_auto !== 0,           // (38·P) 省流量模式（自动跟随网络）开关
    daily_limit_min: Number(getSetting('kq_daily_limit_min', '0')) || 0,
    watched_today_ms: w ? w.s : 0,
  };
}
router.get('/quality/me', (req, res) => res.json(feedMeta(req.userId)));
/* 转码状态查询（前端/自测用） */
router.get('/rendition', (req, res) => {
  const src = String(req.query.src || '');
  let row = null;
  try { row = require('../utils/video').renditionFor(src); } catch {}
  if (!row) return res.status(404).json({ msg: '无此视频的转码记录' });
  res.json({ src_url: row.src_url, status: row.status, tier: row.tier, width: row.width, height: row.height, url_720: row.url_720 || '', url_480: row.url_480 || '', url_1080: row.url_1080 || '', error: row.error || '' });
});
router.post('/interests', (req, res) => {
  const tags = Array.isArray(req.body.tags) ? req.body.tags.map(t => String(t).trim().slice(0, 16)).filter(Boolean).slice(0, 16) : [];
  const cur = String((db.prepare('SELECT interests FROM users WHERE id=?').get(req.userId) || {}).interests || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
  const merged = [...new Set([...cur, ...tags])].slice(0, 20);
  db.prepare('UPDATE users SET interests=? WHERE id=?').run(merged.join('，'), req.userId);
  res.json({ ok: true, interests: merged });
});

/* ---------- 观看数据 / 创作者中心 / 作者主页（全部真实统计） ---------- */
function workStats(momentId) {
  const plays = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='watch'").get(momentId).c;
  const viewers = db.prepare("SELECT COUNT(DISTINCT user_id) c FROM video_events WHERE moment_id=? AND kind='watch'").get(momentId).c;
  const completes = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='complete'").get(momentId).c;
  const likes = db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(momentId).c;
  const comments = db.prepare("SELECT COUNT(*) c FROM comments WHERE target_type='moment' AND target_id=?").get(momentId).c;
  const shares = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='share'").get(momentId).c;
  const pct = (a, b) => b > 0 ? Math.round(a / b * 1000) / 10 : 0;
  return { moment_id: momentId, plays, viewers, completes, likes, comments, shares, complete_rate: pct(completes, plays), like_rate: pct(likes, plays), comment_rate: pct(comments, plays), share_rate: pct(shares, plays) };
}
router.get('/work-stats/:momentId', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.momentId);
  if (!m) return res.status(404).json({ msg: '作品不存在' });
  if (m.user_id !== req.userId && !isAdmin(req.userId)) return res.status(403).json({ msg: '只有作者本人或管理员能看作品数据' });
  res.json(workStats(m.id));
});
router.get('/creator/me', (req, res) => {
  const uid = req.userId;
  const likesTotal = db.prepare('SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=?').get(uid).c;
  const followers = db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(uid).c;
  const following = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(uid).c;
  const works = db.prepare(`SELECT * FROM moments WHERE user_id=? AND videos IS NOT NULL AND videos NOT IN ('', '[]') ORDER BY pinned DESC, id DESC LIMIT 50`).all(uid);
  const totalPlays = db.prepare("SELECT COUNT(*) c FROM video_events e JOIN moments m ON m.id=e.moment_id WHERE m.user_id=? AND e.kind='watch'").get(uid).c;
  const list = works.map(m => {
    const st = workStats(m.id);
    return { id: m.id, content: m.content || '', cover: m.cover || parseArr(m.images)[0] || '', videos: parseArr(m.videos), pinned: !!m.pinned, created_at: m.created_at, visibility: m.visibility, plays: st.plays, likes: st.likes, comments: st.comments };
  });
  res.json({ likes_total: likesTotal, followers, following, works_count: works.length, total_plays: totalPlays, works: list });
});
router.get('/author/:uid', (req, res) => {
  const target = Number(req.params.uid);
  const u = db.prepare('SELECT id, username, avatar, custom_id, signature, cover, live_video, region FROM users WHERE id=?').get(target);
  if (!u) return res.status(404).json({ msg: '用户不存在' });
  const isSelf = target === req.userId;
  const isFriend = !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, target);
  const likesTotal = db.prepare('SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=?').get(target).c;
  const followers = db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(target).c;
  const followingN = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower_id=?').get(target).c;
  const following = !!db.prepare('SELECT id FROM follows WHERE follower_id=? AND followee_id=?').get(req.userId, target);
  const rows = db.prepare(`SELECT * FROM moments WHERE user_id=? AND videos IS NOT NULL AND videos NOT IN ('', '[]')
    AND (? = 1 OR visibility='public' OR (visibility='friends' AND ? = 1)) ORDER BY pinned DESC, id DESC LIMIT 60`)
    .all(target, isSelf ? 1 : 0, isFriend ? 1 : 0);
  const works = rows.map(m => ({
    id: m.id, content: m.content || '', cover: m.cover || parseArr(m.images)[0] || '', videos: parseArr(m.videos),
    pinned: !!m.pinned, created_at: m.created_at,
    plays: db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='watch'").get(m.id).c,
  }));
  const live = db.prepare("SELECT id, title FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(target);
  const series = db.prepare('SELECT s.*, (SELECT COUNT(*) FROM moments mm WHERE mm.series_id=s.id) works_count FROM work_series s WHERE s.user_id=? ORDER BY s.id DESC').all(target);
  res.json({ user: u, stats: { likes_total: likesTotal, followers, following: followingN }, following, is_self: isSelf, works, live_room: live ? { id: live.id, title: live.title } : null, series });
});
router.get('/author/:uid/fans-rank', (req, res) => {
  const target = Number(req.params.uid);
  const gift = db.prepare('SELECT from_id, SUM(value_cents) v FROM live_gift_txns WHERE to_id=? GROUP BY from_id').all(target);
  const like = db.prepare('SELECT ml.user_id, COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=? GROUP BY ml.user_id').all(target);
  const map = new Map();
  gift.forEach(g => map.set(g.from_id, { user_id: g.from_id, gift_cents: g.v || 0, likes: 0 }));
  like.forEach(l => { const e = map.get(l.user_id) || { user_id: l.user_id, gift_cents: 0, likes: 0 }; e.likes = l.c; map.set(l.user_id, e); });
  const list = [...map.values()].map(e => ({ ...e, score: e.gift_cents + e.likes * 100 }))
    .sort((a, b) => b.score - a.score).slice(0, 10)
    .map(e => { const u = db.prepare('SELECT username, avatar FROM users WHERE id=?').get(e.user_id); return { ...e, username: u ? u.username : '', avatar: u ? u.avatar : '' }; });
  res.json(list);
});
router.get('/live-status/:uid', (req, res) => {
  const live = db.prepare("SELECT id, title FROM live_rooms WHERE host_id=? AND status='live' ORDER BY id DESC LIMIT 1").get(req.params.uid);
  res.json({ live: !!live, room: live || null });
});

/* ---------- 播放历史 / 话题页 / 合集 ---------- */
router.get('/history', (req, res) => {
  const cleared = db.prepare('SELECT cleared_at FROM kq_history_clears WHERE user_id=?').get(req.userId);
  const since = cleared ? cleared.cleared_at : 0;
  const rows = db.prepare(`
    SELECT e.moment_id, MAX(e.created_at) last_at, m.*, u.username, u.avatar
    FROM video_events e JOIN moments m ON m.id=e.moment_id LEFT JOIN users u ON u.id=m.user_id
    WHERE e.user_id=? AND e.kind IN ('watch','complete') AND e.created_at>?
    GROUP BY e.moment_id ORDER BY last_at DESC LIMIT 100`).all(req.userId, since);
  res.json(rows.map(m => ({ id: m.moment_id, user_id: m.user_id, username: m.username, avatar: m.avatar, content: m.content || '', cover: m.cover || parseArr(m.images)[0] || '', videos: parseArr(m.videos), last_at: m.last_at })));
});
router.delete('/history', (req, res) => {
  db.prepare('INSERT INTO kq_history_clears(user_id, cleared_at) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET cleared_at=excluded.cleared_at').run(req.userId, now());
  res.json({ ok: true });
});
router.get('/tag/:tag', (req, res) => {
  const tag = String(req.params.tag).replace(/"/g, '');
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]') AND (m.anonymous IS NULL OR m.anonymous=0)
      AND (m.tags LIKE ? OR m.content LIKE ?)
    ORDER BY m.id DESC LIMIT 100`).all('%"' + tag + '"%', '%#' + tag + '%');
  const list = enrichWorkRows(rows, req.userId).sort((a, b) => b.plays - a.plays);
  res.json({ tag, works_count: list.length, total_plays: list.reduce((s, x) => s + x.plays, 0), list });
});
router.post('/series', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ msg: '合集名不能为空' });
  const info = db.prepare('INSERT INTO work_series(user_id, name, created_at) VALUES (?,?,?)').run(req.userId, name, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.get('/series/mine', (req, res) => {
  res.json(db.prepare('SELECT s.*, (SELECT COUNT(*) FROM moments mm WHERE mm.series_id=s.id) works_count FROM work_series s WHERE s.user_id=? ORDER BY s.id DESC').all(req.userId));
});
router.post('/series/:id/add', (req, res) => {
  const s = db.prepare('SELECT * FROM work_series WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!s) return res.status(404).json({ msg: '合集不存在' });
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(Number(req.body.moment_id), req.userId);
  if (!m) return res.status(404).json({ msg: '作品不存在或不是你的' });
  db.prepare('UPDATE moments SET series_id=? WHERE id=?').run(s.id, m.id);
  res.json({ ok: true });
});
router.delete('/series/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM work_series WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!s) return res.status(404).json({ msg: '合集不存在' });
  db.prepare('UPDATE moments SET series_id=0 WHERE series_id=?').run(s.id);
  db.prepare('DELETE FROM work_series WHERE id=?').run(s.id);
  res.json({ ok: true });
});

/* ---------- 分享到群（E） ---------- */
router.post('/share-to-group', (req, res) => {
  const momentId = Number(req.body.moment_id), groupId = Number(req.body.group_id);
  const m = db.prepare('SELECT m.*, u.username FROM moments m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=?').get(momentId);
  if (!m || !require('../utils/moment-visibility').canViewMoment(m, req.userId) || (m.visibility !== 'public' && m.user_id !== req.userId)) return res.status(404).json({ msg: '作品不存在' }); // (v1.15.1)
  const member = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(groupId, req.userId);
  if (!member) return res.status(403).json({ msg: '不在群内' });
  const videos = parseArr(m.videos), images = parseArr(m.images);
  const extra = JSON.stringify({ moment_id: m.id, author: m.username, snippet: String(m.content || '').slice(0, 80), cover: m.cover || images[0] || '' });
  const info = db.prepare('INSERT INTO messages_group(group_id, from_id, type, content, extra, created_at) VALUES (?,?,?,?,?,?)')
    .run(groupId, req.userId, 'moment_share', videos[0] || images[0] || '', extra, now());
  try { require('./wallet').pushGroup(req.userId, groupId, Number(info.lastInsertRowid)); } catch {}
  res.json({ ok: true, message_id: Number(info.lastInsertRowid) });
});

/* ================= D. 评论红包 / 抽奖 / 点赞 / 弹幕 / 视频回复 ================= */
function createCommentPacket(fromId, commentId, momentId, pkt) {
  const total = require('../utils/validate').strictInt((pkt || {}).total_cents) || 0;
  const count = require('../utils/validate').strictInt((pkt || {}).count) || 0;
  if (!total || !count || count < 1 || count > 100) return { error: '红包参数不合法', status: 400 };
  if (total < count) return { error: '红包总额不能小于个数（每人至少 1 分）', status: 400 };
  if (total > 2000000) return { error: '单个评论红包上限 ¥20,000', status: 400 };
  const { checkPayPw, debit, debitFailMsg } = require('./wallet');
  const pw = checkPayPw(fromId, (pkt || {}).pay_password);
  if (!pw.ok) return { error: pw.msg, status: 400, code: 'PAY_PW' };
  /* (v1.16.0·①) 扣款+建包+挂评论同一事务：旧版建包失败已扣的钱不退；
     total/count 也走严格整数（true/[100] 类型混淆不进资金路径）。 */
  try {
    const pid = require('../utils/validate').withTxn(db, () => {
      if (!debit(fromId, total, 'comment_packet', 0, String(commentId), '评论红包')) throw new Error(debitFailMsg(fromId, total, 'comment_packet'));
      const info = db.prepare(`INSERT INTO comment_packets(comment_id, moment_id, from_id, total_cents, count, claimed_cents, claimed_count, status, created_at)
        VALUES (?,?,?,?,?,0,0,'open',?)`).run(commentId, momentId, fromId, total, count, now());
      const id = Number(info.lastInsertRowid);
      db.prepare('UPDATE comments SET packet_id=? WHERE id=?').run(id, commentId);
      return id;
    });
    return { ok: true, packet_id: pid };
  } catch (e) { return { error: e.message, status: 400 }; }
}
router.post('/packet/claim', (req, res) => {
  const p = db.prepare('SELECT * FROM comment_packets WHERE id=?').get(Number(req.body.packet_id));
  if (!p) return res.status(404).json({ msg: '红包不存在' });
  { const mm = db.prepare('SELECT * FROM moments WHERE id=?').get(p.moment_id);
    if (!mm || !require('../utils/moment-visibility').canViewMoment(mm, req.userId)) return res.status(404).json({ msg: '红包不存在' }); } // (v1.15.1)
  if (p.from_id === req.userId) return res.status(400).json({ msg: '不能抢自己发的红包' });
  const mine = db.prepare('SELECT * FROM comment_packet_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId);
  if (mine) return res.status(400).json({ msg: '你已经抢过了', amount_cents: mine.amount_cents });
  if (p.status !== 'open' || p.claimed_count >= p.count) return res.status(400).json({ msg: '红包已被抢完' });
  /* (v1.16.0·①) 事务内重读+条件推进+入账同事务：旧版用事务外旧快照算金额、
     无条件累加，credit 抛错时已记领取永不到账，并发下可超发。 */
  try {
    const out = require('../utils/validate').withTxn(db, () => {
      const cur = db.prepare('SELECT * FROM comment_packets WHERE id=?').get(p.id);
      if (!cur || cur.status !== 'open' || cur.claimed_count >= cur.count) throw new Error('红包已被抢完');
      if (db.prepare('SELECT id FROM comment_packet_claims WHERE packet_id=? AND user_id=?').get(p.id, req.userId)) throw new Error('你已经抢过了');
      const remain = cur.total_cents - cur.claimed_cents;
      const slots = cur.count - cur.claimed_count;
      if (remain < slots) throw new Error('红包已被抢完');
      let amt;
      if (slots === 1) amt = remain;
      else {
        const max = Math.max(1, Math.min(remain - (slots - 1), Math.floor(remain / slots * 2)));
        amt = 1 + Math.floor(Math.random() * max);
      }
      const done = cur.claimed_count + 1 >= cur.count;
      const upd = db.prepare(`UPDATE comment_packets SET claimed_cents=claimed_cents+?, claimed_count=claimed_count+?, status=?
        WHERE id=? AND status='open' AND claimed_count=?`).run(amt, 1, done ? 'done' : 'open', p.id, cur.claimed_count);
      if (!upd.changes) throw new Error('红包已被抢完');
      db.prepare('INSERT INTO comment_packet_claims(packet_id, user_id, amount_cents, created_at) VALUES (?,?,?,?)').run(p.id, req.userId, amt, now());
      require('./wallet').credit(req.userId, amt, 'comment_packet_in', cur.from_id, String(p.id), '抢评论红包');
      return { amt, done };
    });
    res.json({ ok: true, amount_cents: out.amt, finished: out.done });
  } catch (e) { res.status(400).json({ msg: e.message }); }
});
router.get('/packet/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM comment_packets WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ msg: '红包不存在' });
  const full = p.from_id === req.userId || isAdmin(req.userId);
  const claims = full
    ? db.prepare('SELECT c.*, u.username FROM comment_packet_claims c LEFT JOIN users u ON u.id=c.user_id WHERE c.packet_id=? ORDER BY c.id').all(p.id)
    : [];
  res.json({ packet: p, claims, can_view_claims: full });
});
router.post('/lottery', (req, res) => {
  const momentId = Number(req.body.moment_id);
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(momentId, req.userId);
  if (!m) return res.status(404).json({ msg: '只能在自己的作品下发起抽奖' });
  const keyword = String(req.body.keyword || '').trim().slice(0, 20);
  const prize = Math.floor(Number(req.body.prize_cents || 0));
  if (!keyword) return res.status(400).json({ msg: '请填写抽奖关键词' });
  if (!prize || prize <= 0 || prize > 2000000) return res.status(400).json({ msg: '奖金不合法' });
  const { checkPayPw, debit, debitFailMsg } = require('./wallet');
  const pw = checkPayPw(req.userId, req.body.pay_password);
  if (!pw.ok) return res.status(400).json({ msg: pw.msg, code: 'PAY_PW' });
  if (!debit(req.userId, prize, 'comment_lottery', 0, String(momentId), '评论抽奖托管')) return res.status(400).json({ msg: debitFailMsg(req.userId, prize, 'comment_lottery') });
  const cInfo = db.prepare(`INSERT INTO comments (target_type, target_id, from_id, content, reply_to, created_at) VALUES ('moment',?,?,?,?,?)`)
    .run(momentId, req.userId, `🎁 抽奖：评论区留言包含「${keyword}」即可参与，奖金 ¥${(prize / 100).toFixed(2)}，作者手动开奖`, null, now());
  const info = db.prepare("INSERT INTO comment_lotteries(moment_id, comment_id, from_id, keyword, prize_cents, status, created_at) VALUES (?,?,?,?,?,'open',?)")
    .run(momentId, Number(cInfo.lastInsertRowid), req.userId, keyword, prize, now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/lottery/:id/draw', (req, res) => {
  const l = db.prepare('SELECT * FROM comment_lotteries WHERE id=?').get(req.params.id);
  if (!l) return res.status(404).json({ msg: '抽奖不存在' });
  if (l.from_id !== req.userId) return res.status(403).json({ msg: '只有发起人能开奖' });
  if (l.status !== 'open') return res.status(400).json({ msg: '已经开过奖了' });
  const cands = db.prepare("SELECT * FROM comments WHERE target_type='moment' AND target_id=? AND from_id!=? AND content LIKE ?")
    .all(l.moment_id, l.from_id, '%' + l.keyword + '%');
  if (!cands.length) {
    // 无人参与：奖金退回发起人
    require('./wallet').credit(l.from_id, l.prize_cents, 'comment_lottery', 0, String(l.id), '抽奖无人参与退回');
    db.prepare("UPDATE comment_lotteries SET status='refunded' WHERE id=?").run(l.id);
    return res.json({ ok: true, refunded: true, msg: '没有符合关键词的评论，奖金已退回' });
  }
  const win = cands[Math.floor(Math.random() * cands.length)];
  require('./wallet').credit(win.from_id, l.prize_cents, 'comment_lottery_in', l.from_id, String(l.id), '评论抽奖中奖');
  db.prepare("UPDATE comment_lotteries SET status='drawn', winner_id=? WHERE id=?").run(win.from_id, l.id);
  const wu = db.prepare('SELECT username FROM users WHERE id=?').get(win.from_id);
  res.json({ ok: true, winner_id: win.from_id, winner_name: wu ? wu.username : '', prize_cents: l.prize_cents });
});
router.get('/lottery/by-moment/:momentId', (req, res) => {
  res.json(db.prepare('SELECT * FROM comment_lotteries WHERE moment_id=? ORDER BY id DESC').all(req.params.momentId));
});
router.post('/comments/:id/like', (req, res) => {
  const cid = Number(req.params.id);
  const c = db.prepare('SELECT id FROM comments WHERE id=?').get(cid);
  if (!c) return res.status(404).json({ msg: '评论不存在' });
  const exist = db.prepare('SELECT comment_id FROM comment_likes2 WHERE comment_id=? AND user_id=?').get(cid, req.userId);
  if (exist) { db.prepare('DELETE FROM comment_likes2 WHERE comment_id=? AND user_id=?').run(cid, req.userId); return res.json({ ok: true, liked: false }); }
  db.prepare('INSERT INTO comment_likes2(comment_id, user_id) VALUES (?,?)').run(cid, req.userId);
  res.json({ ok: true, liked: true });
});
router.get('/danmaku/:momentId', (req, res) => {
  const dm = db.prepare('SELECT * FROM moments WHERE id=?').get(Number(req.params.momentId));
  if (dm && !require('../utils/moment-visibility').canViewMoment(dm, req.userId)) return res.status(404).json({ msg: '作品不存在' });
  const rows = db.prepare(`SELECT c.id, c.from_id, c.content, c.at_sec, c.created_at, u.username, u.avatar
    FROM comments c LEFT JOIN users u ON u.id=c.from_id
    WHERE c.target_type='moment' AND c.target_id=? AND c.at_sec IS NOT NULL ORDER BY c.at_sec, c.id`).all(req.params.momentId);
  res.json(rows);
});
router.post('/comments/:id/video-reply', (req, res) => {
  const c = db.prepare("SELECT * FROM comments WHERE id=? AND target_type='moment'").get(req.params.id);
  if (!c) return res.status(404).json({ msg: '评论不存在' });
  const vm = db.prepare('SELECT * FROM moments WHERE id=?').get(c.target_id);
  if (!vm || !require('../utils/moment-visibility').canViewMoment(vm, req.userId)) return res.status(404).json({ msg: '作品不存在' });
  const videoUrl = String(req.body.video_url || '').slice(0, 300);
  if (!videoUrl) return res.status(400).json({ msg: '请先上传视频' });
  const target = db.prepare('SELECT username FROM users WHERE id=?').get(c.from_id);
  const content = String(req.body.content || '').trim().slice(0, 500) || `视频回复 @${target ? target.username : ''}`;
  const info = db.prepare(`INSERT INTO moments (user_id, content, title, tags, images, videos, visibility, anonymous, created_at, story_until, channel)
    VALUES (?,?, '', '[]', '[]', ?, 'public', 0, ?, 0, 'kuaishuai')`).run(req.userId, content, JSON.stringify([videoUrl]), now());
  const newMomentId = Number(info.lastInsertRowid);
  const cInfo = db.prepare(`INSERT INTO comments (target_type, target_id, from_id, content, reply_to, created_at, media_type, media_url)
    VALUES ('moment',?,?,?,?,?, 'video', ?)`)
    .run(c.target_id, req.userId, `🎬 视频回复（点开看作品 #${newMomentId}）`, c.id, now(), videoUrl);
  res.json({ ok: true, moment_id: newMomentId, comment_id: Number(cInfo.lastInsertRowid) });
});

/* ================= E2. 快刷搜索（真搜作品/视频/作者）+ 评论区增强 ================= */
db.exec(`
CREATE TABLE IF NOT EXISTS comment_dislikes (
  comment_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(comment_id, user_id)
);
`);
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 40);
  if (!q) return res.json({ q, items: [], authors: [] });
  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND (m.anonymous IS NULL OR m.anonymous=0)
      AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')
      AND (m.title LIKE ? OR m.content LIKE ? OR m.tags LIKE ? OR u.username LIKE ?)
      AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id=? AND bx.blocked_id=m.user_id) OR (bx.user_id=m.user_id AND bx.blocked_id=?))
    ORDER BY m.id DESC LIMIT 100`).all(like, like, like, like, req.userId, req.userId);
  const items = enrichWorkRows(rows, req.userId).sort((a, b) => b.plays - a.plays || b.id - a.id).slice(0, 50);
  const authors = db.prepare(`
    SELECT u.id, u.username, u.avatar,
      (SELECT COUNT(*) FROM moments m WHERE m.user_id=u.id AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')) works,
      (SELECT COUNT(*) FROM follows f WHERE f.followee_id=u.id) followers
    FROM users u WHERE u.username LIKE ? AND u.status='active' ORDER BY followers DESC LIMIT 10`).all(like);
  // 搜索行为计入热搜与推荐画像（真实行为）
  try { db.prepare('INSERT INTO ai_search_logs(user_id, q, created_at) VALUES (?,?,?)').run(req.userId, q, now()); } catch {}
  res.json({ q, items, authors });
});
function enrichedComments(momentId, uid) {
  const m = db.prepare('SELECT user_id FROM moments WHERE id=?').get(momentId);
  const rows = db.prepare(`
    SELECT c.*, u.username, u.avatar, u.region AS user_region, u.role AS author_role,
      (SELECT u2.username FROM comments c2 LEFT JOIN users u2 ON u2.id=c2.from_id WHERE c2.id=c.reply_to) AS reply_to_name
    FROM comments c LEFT JOIN users u ON u.id=c.from_id
    WHERE c.target_type='moment' AND c.target_id=? ORDER BY c.pinned DESC, c.id`).all(momentId);
  const ids = rows.map(c => c.id);
  const likeCnt = {}, disCnt = {}, myLike = new Set(), myDis = new Set();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    db.prepare(`SELECT comment_id, COUNT(*) c FROM comment_likes2 WHERE comment_id IN (${ph}) GROUP BY comment_id`).all(...ids).forEach(r => { likeCnt[r.comment_id] = r.c; });
    db.prepare(`SELECT comment_id, COUNT(*) c FROM comment_dislikes WHERE comment_id IN (${ph}) GROUP BY comment_id`).all(...ids).forEach(r => { disCnt[r.comment_id] = r.c; });
    db.prepare(`SELECT comment_id FROM comment_likes2 WHERE user_id=? AND comment_id IN (${ph})`).all(uid, ...ids).forEach(r => myLike.add(r.comment_id));
    db.prepare(`SELECT comment_id FROM comment_dislikes WHERE user_id=? AND comment_id IN (${ph})`).all(uid, ...ids).forEach(r => myDis.add(r.comment_id));
  }
  let top = null;
  rows.forEach(c => { c.like_count = likeCnt[c.id] || 0; if (!top || c.like_count > top.like_count) top = c; });
  return rows.map(c => {
    let packet = null;
    if (c.packet_id) {
      const p = db.prepare('SELECT total_cents, count, claimed_cents, claimed_count, status FROM comment_packets WHERE id=?').get(c.packet_id);
      if (p) packet = { id: c.packet_id, ...p, finished: p.status !== 'open' || p.claimed_count >= p.count };
    }
    return {
      ...c,
      like_count: likeCnt[c.id] || 0, liked: myLike.has(c.id),
      dislike_count: disCnt[c.id] || 0, disliked: myDis.has(c.id),
      is_god: !!top && c.id === top.id && top.like_count >= 3,
      is_author: m ? c.from_id === m.user_id : false,
      region: c.user_region || '',
      packet,
    };
  });
}
router.get('/comments/:momentId', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(Number(req.params.momentId));
  if (!m || !require('../utils/moment-visibility').canViewMoment(m, req.userId)) return res.status(404).json({ msg: '作品不存在' });
  let comments = enrichedComments(m.id, req.userId);
  // 正式版融合：评论排序 热度/最新（默认保持原顺序不传 sort 时行为不变）
  const sort = req.query.sort;
  if (sort === 'hot' || sort === 'new') {
    const roots = comments.filter(c => !c.parent_id);
    const replies = comments.filter(c => c.parent_id);
    roots.sort(sort === 'hot'
      ? (a, b) => ((b.pinned || 0) - (a.pinned || 0)) || (b.like_count - a.like_count) || (b.id - a.id)
      : (a, b) => ((b.pinned || 0) - (a.pinned || 0)) || (b.id - a.id));
    const ordered = [];
    roots.forEach(r => { ordered.push(r); replies.filter(x => x.parent_id === r.id).forEach(x => ordered.push(x)); });
    comments = ordered;
  }
  res.json({ comments });
});
router.post('/comments/:id/dislike', (req, res) => {
  const cid = Number(req.params.id);
  const c = db.prepare('SELECT id FROM comments WHERE id=?').get(cid);
  if (!c) return res.status(404).json({ msg: '评论不存在' });
  const exist = db.prepare('SELECT comment_id FROM comment_dislikes WHERE comment_id=? AND user_id=?').get(cid, req.userId);
  if (exist) {
    db.prepare('DELETE FROM comment_dislikes WHERE comment_id=? AND user_id=?').run(cid, req.userId);
    return res.json({ ok: true, disliked: false, dislike_count: db.prepare('SELECT COUNT(*) c FROM comment_dislikes WHERE comment_id=?').get(cid).c });
  }
  db.prepare('INSERT INTO comment_dislikes(comment_id, user_id, created_at) VALUES (?,?,?)').run(cid, req.userId, now());
  res.json({ ok: true, disliked: true, dislike_count: db.prepare('SELECT COUNT(*) c FROM comment_dislikes WHERE comment_id=?').get(cid).c });
});

/* ---------- 画质：服务端生成低码率版（ffmpeg） ---------- */
router.post('/video/low', (req, res) => {
  const url = String(req.body.url || '');
  if (!url.startsWith('/uploads/video/') || url.includes('..')) return res.status(400).json({ msg: '视频地址不合法' });
  const inPath = path.join(__dirname, '../../', url.replace(/^\//, ''));
  if (!fs.existsSync(inPath)) return res.status(404).json({ msg: '原视频不存在' });
  if (/_low\.mp4$/i.test(url)) return res.json({ ok: true, low_url: url });
  const lowUrl = url.replace(/\.[^.]+$/, '_low.mp4');
  const outPath = path.join(__dirname, '../../', lowUrl.replace(/^\//, ''));
  if (fs.existsSync(outPath)) return res.json({ ok: true, low_url: lowUrl });
  const { execFile } = require('child_process');
  execFile('ffmpeg', ['-y', '-i', inPath, '-vf', 'scale=480:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-c:a', 'aac', '-b:a', '64k', outPath],
    { timeout: 300000, maxBuffer: 1024 * 1024 }, (err) => {
      if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
        return res.json({ ok: false, low_url: '', msg: '低码率版生成失败（服务器无 ffmpeg 或转码失败），将只提供原画' });
      }
      res.json({ ok: true, low_url: lowUrl });
    });
});

module.exports = router;
module.exports.createCommentPacket = createCommentPacket;
module.exports.feedMeta = feedMeta;
