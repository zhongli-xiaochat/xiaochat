/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
const __xcOriginMark_moments_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c'; void __xcOriginMark_moments_7f3a;

const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
const { safeArr } = require('../utils/safeparse1298');
router.use(auth);
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); // async 路由错误转全局处理

/* (性能优化4) 动态流 enrich 批量化消 N+1：旧版每条动态 5~7 次查询
 * （点赞数/是否赞/评论/评论数/评论赞×2/点赞名单/视频封面），20 条一页
 * 约 120 次；现整页批量 IN + GROUP BY 共 6 次，与条数无关。
 * 评论上限 30 条（置顶优先、时间正序，同旧排序取前 30）+ commentCount 总数，
 * comments_truncated 标记是否截断，前端可据此提示看全部。 */
const COMMENT_LIMIT = 30;
function enrichMany(rows, uid, withComments = true) {
  if (!rows.length) return [];
  const ids = rows.map(m => m.id);
  const ph = ids.map(() => '?').join(',');
  const likeMap = new Map();
  db.prepare(`SELECT moment_id, COUNT(*) c, SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) liked
    FROM moment_likes WHERE moment_id IN (${ph}) GROUP BY moment_id`).all(uid, ...ids)
    .forEach(r => likeMap.set(r.moment_id, r));
  const likersMap = new Map();
  try {
    db.prepare(`SELECT moment_id, username FROM (
        SELECT l.moment_id, u.username,
          ROW_NUMBER() OVER (PARTITION BY l.moment_id ORDER BY l.id) AS rn
        FROM moment_likes l LEFT JOIN users u ON u.id=l.user_id
        WHERE l.moment_id IN (${ph})
      ) WHERE rn <= 12 ORDER BY moment_id, rn`).all(...ids)
      .forEach(r => {
        if (!r.username) return;
        const arr = likersMap.get(r.moment_id) || [];
        arr.push(r.username); likersMap.set(r.moment_id, arr);
      });
  } catch {}
  const commentCountMap = new Map();
  db.prepare(`SELECT target_id, COUNT(*) c FROM comments
    WHERE target_type='moment' AND target_id IN (${ph}) GROUP BY target_id`).all(...ids)
    .forEach(r => commentCountMap.set(r.target_id, r.c));
  const commentsMap = new Map();
  if (withComments) {
    const commentRows = db.prepare(`
      SELECT * FROM (
        SELECT c.*, u.username, u.avatar, u.role AS author_role,
          ROW_NUMBER() OVER (PARTITION BY c.target_id ORDER BY c.pinned DESC, c.created_at, c.id) AS _rn
        FROM comments c LEFT JOIN users u ON u.id=c.from_id
        WHERE c.target_type='moment' AND c.target_id IN (${ph})
      ) WHERE _rn <= ${COMMENT_LIMIT} ORDER BY target_id, _rn`).all(...ids);
    try {
      if (commentRows.length) {
        const cids = commentRows.map(c => c.id);
        const cph = cids.map(() => '?').join(',');
        const cnt = new Map();
        db.prepare(`SELECT comment_id, COUNT(*) c, SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) mine
          FROM comment_likes2 WHERE comment_id IN (${cph}) GROUP BY comment_id`).all(uid, ...cids)
          .forEach(r => cnt.set(r.comment_id, r));
        commentRows.forEach(c => {
          const r = cnt.get(c.id);
          c.like_count = r ? r.c : 0;
          c.liked = !!(r && r.mine);
        });
      }
    } catch {}
    commentRows.forEach(c => {
      delete c._rn;
      const arr = commentsMap.get(c.target_id) || [];
      arr.push(c); commentsMap.set(c.target_id, arr);
    });
    commentsMap.forEach(comments => {
      let top = null;
      comments.forEach(c => { if (c.like_count === undefined) { c.like_count = 0; c.liked = false; } if (!top || c.like_count > top.like_count) top = c; });
      comments.forEach(c => { c.is_god = !!top && c.id === top.id && top.like_count >= 3; });
    });
  }
  const rendMap = new Map();
  try {
    const srcs = [...new Set(rows.map(m => { try { return (JSON.parse(m.videos || '[]'))[0] || ''; } catch { return ''; } }).filter(Boolean))];
    if (srcs.length) {
      const sph = srcs.map(() => '?').join(',');
      db.prepare(`SELECT src_url, poster_url, width, height FROM video_renditions WHERE src_url IN (${sph})`).all(...srcs)
        .forEach(r => rendMap.set(r.src_url, r));
    }
  } catch {}
  return rows.map(m => {
    const images = safeArr(m.images);
    const videos = safeArr(m.videos);
    let poster = '', videoW = 0, videoH = 0;
    if (videos.length) {
      const rend = rendMap.get(videos[0]);
      if (rend) { poster = rend.poster_url || ''; videoW = rend.width || 0; videoH = rend.height || 0; }
    }
    const like = likeMap.get(m.id);
    const comments = commentsMap.get(m.id) || [];
    const commentCount = commentCountMap.get(m.id) || 0;
    const pub = { ...m };
    if (m.user_id !== uid) { delete pub.visible_to; delete pub.exclude; delete pub.mentions; }
    if (m.anonymous && m.user_id !== uid) { pub.user_id = 0; pub.username = '匿名用户'; pub.avatar = ''; pub.author_role = ''; }
    return {
      ...pub,
      title: m.title || '',
      tags: safeArr(m.tags),
      images,
      videos,
      cover: m.cover || images[0] || poster,
      video_w: videoW, video_h: videoH,
      likeCount: like ? like.c : 0, liked: !!(like && like.liked),
      likers: likersMap.get(m.id) || [], comments, commentCount,
      comments_truncated: commentCount > comments.length,
    };
  });
}
function enrich(m, uid, withComments = true) { return enrichMany([m], uid, withComments)[0]; }

function visibleFor(m, viewerId) { return require('../utils/moment-visibility').canViewMoment(m, viewerId); } // (v1.15.1) 统一可见性
// 发现页（小红书式）：全站公开笔记，按点赞热度+时间排序，可搜关键词/标签
router.get('/discover', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1'));
  const size = 20, offset = (page - 1) * size;
  const kw = String(req.query.keyword || '').trim();
  const where = ["m.visibility='public'", "(m.anonymous IS NULL OR m.anonymous=0)", "(m.channel IS NULL OR m.channel <> 'kuaishuai')"];
  const params = [];
  if (kw) { where.push('(m.content LIKE ? OR m.title LIKE ? OR m.tags LIKE ?)'); params.push('%' + kw + '%', '%' + kw + '%', '%' + kw + '%'); }
  // 黑名单同步（f22 隐私）：拉黑/被拉黑的人的动态不在发现页出现
  where.push('NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id = ? AND bx.blocked_id = m.user_id) OR (bx.user_id = m.user_id AND bx.blocked_id = ?))');
  params.push(req.userId, req.userId);
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role,
      (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) AS hot
    FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE ${where.join(' AND ')}
    ORDER BY (CASE WHEN m.boost_until > ${Date.now()} THEN 100000 ELSE 0 END) + hot DESC, m.id DESC LIMIT ? OFFSET ?
  `).all(...params, size, offset);
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId, false));
});

// 关注页：我关注的人 + 好友的动态（小红书式关注流）
router.get('/following', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1'));
  const size = 20, offset = (page - 1) * size;
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility != 'private' AND (m.channel IS NULL OR m.channel <> 'kuaishuai') AND (
      EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followee_id=m.user_id)
      OR EXISTS (SELECT 1 FROM friends fr WHERE fr.user_id=? AND fr.friend_id=m.user_id)
      OR m.user_id=?
    )
    ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(req.userId, req.userId, req.userId, size, offset);
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)).sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || b.id - a.id), req.userId));
});

// 笔记详情（发现页点开）
router.get('/detail/:id', (req, res) => {
  const m = db.prepare('SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=?').get(req.params.id);
  if (!m) return res.status(404).json({ msg: '笔记不存在' });
  if (!visibleFor(m, req.userId)) return res.status(403).json({ msg: '这条动态对你不可见' }); // (v1.15.1)
  // 浏览计数 + 热搜浏览事件（真实行为）
  try {
    db.prepare('UPDATE moments SET views = COALESCE(views,0) + 1 WHERE id=?').run(m.id);
    if (m.user_id !== req.userId) db.prepare('INSERT INTO hot_events(user_id, kind, target_key, title, action, created_at) VALUES (?,?,?,?,?,?)')
      .run(req.userId, 'moment', 'moment:' + m.id, (m.content || '动态').slice(0, 60), 'view', Date.now());
  } catch {}
  res.json(enrich(m, req.userId));
});

/* 限时动态条（未过期的 24 小时故事） */
router.get('/stories', (req, res) => {
  const rows = db.prepare(`SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.story_until > ? AND (m.channel IS NULL OR m.channel <> 'kuaishuai') ORDER BY m.id DESC LIMIT 30`).all(Date.now());
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId)); // (v1.15.1) stories 同样过可见性
});
// 动态流：自己的 + 好友的（按可见范围过滤）+ 公开的
router.get('/feed', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page || '1'));
  const size = 20, offset = (page - 1) * size;
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE (m.story_until = 0 OR m.story_until > ${Date.now()}) AND (m.channel IS NULL OR m.channel <> 'kuaishuai') AND (m.anonymous IS NULL OR m.anonymous=0 OR m.user_id = ?) AND (
      m.user_id = ?
      OR (m.visibility = 'public')
      OR (m.visibility = 'friends' AND EXISTS (SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = m.user_id))
    )
    AND NOT EXISTS (SELECT 1 FROM blocked bx WHERE (bx.user_id = ? AND bx.blocked_id = m.user_id) OR (bx.user_id = m.user_id AND bx.blocked_id = ?))
    ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(req.userId, req.userId, req.userId, req.userId, req.userId, size, offset);
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId));
});

// 某人的动态墙
router.get('/user/:uid', (req, res) => {
  const target = Number(req.params.uid);
  const isSelf = target === req.userId;
  const isFriend = !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, target);
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.user_id=? AND (m.channel IS NULL OR m.channel <> 'kuaishuai') AND (
      ? = 1
      OR m.visibility='public'
      OR (m.visibility='friends' AND ? = 1)
    ) ORDER BY m.id DESC LIMIT 100
  `).all(target, isSelf ? 1 : 0, isFriend ? 1 : 0);
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId)); // (v1.15.1) 用户墙过可见性
});

// 发布动态/笔记（可带标题与标签，成为「作品」进发现页）
router.post('/', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'moments')) return res.status(403).json({ msg: '你的发布动态功能已被管理员限制' });
  if (!require('../utils/vip').canUse(req.userId, 'post_work')) return res.status(403).json({ msg: '你的发布作品功能已被管理员限制' });
  const content = String(req.body.content || '').slice(0, 2000);
  const title = String(req.body.title || '').slice(0, 60);
  if (require('../utils/words').hitSensitive(content + title)) { try { const a36 = require('./ai36'); a36.queueReview({ kind: 'moment', author_id: req.userId, source: 'rule', text: (title ? title + ' ' : '') + content }); a36.notifyBlocked(req.userId, '动态', '包含敏感词'); } catch {} return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() }); }
  // (24) XSS 特征筛查：命中脚本特征 → 隔离不发布
  { const _hit = require('../utils/sec24').screenXss(content + ' ' + (typeof title === 'string' ? title : ''));
    if (_hit) { const _act = require('../utils/sec24').handleXssHit(req, 'moment', content, _hit); if (_act !== 'alert') return res.status(400).json({ msg: '内容包含危险代码，无法发布' }); } }
  // (v1.4.0) 自动审核规则集：block 拦截不发布；hide/review 落库后处理
  const modResult = (() => { try { return require('./ops2').checkContent({ userId: req.userId, content: (title ? title + ' ' : '') + content, contentType: 'moment' }); } catch { return { action: 'allow', hits: [] }; } })();
  if (modResult.action === 'block') {
    try { require('./ops2').finalizeMod(modResult, { userId: req.userId, content, contentType: 'moment', contentRef: 0 }); } catch {}
    return res.status(400).json({ msg: modResult.reason || '内容命中自动审核规则，已拦截发布', mod_blocked: true });
  }
  const tags = Array.isArray(req.body.tags) ? req.body.tags.map(t => String(t).trim().slice(0, 16)).filter(Boolean).slice(0, 6) : [];
  const storyUntil = req.body.storyHours ? Date.now() + Math.min(72, Math.max(1, Number(req.body.storyHours))) * 3600000 : 0;
  const ownMedia = (arr) => (Array.isArray(arr) ? arr : []).map(x => require('../utils/file').ownUploadUrl(String(x || ''), req.userId)).filter(Boolean);
  // (v1.15.2) 归一化后查台账、查不到拒绝，堵编码 URL 引用他人文件后删除源文件
  const images = ownMedia(req.body.images).slice(0, 9);
  const videos = ownMedia(req.body.videos).slice(0, 1);
  const visibility = ['public', 'friends', 'private', 'followers'].includes(req.body.visibility) ? req.body.visibility : 'public';
  if (!content && !title && !images.length && !videos.length) return res.status(400).json({ msg: '动态内容不能为空' });
  const anonymous = req.body.anonymous ? 1 : 0;
  const mentions = Array.isArray(req.body.mentions) ? req.body.mentions.map(Number).filter(Boolean).slice(0, 10) : [];
  const liveVideo = String(req.body.liveVideo || '').slice(0, 300);
  // f28 发布扩展：低码率版 / 自定义封面 / 合拍来源 / 合集 / 配乐
  const videoLow = String(req.body.videoLow || '').slice(0, 300);
  const cover = String(req.body.cover || '').slice(0, 300);
  const duetOf = Number(req.body.duetOf || 0) || 0;
  const seriesId = Number(req.body.seriesId || 0) || 0;
  const music = req.body.music ? JSON.stringify({ name: String(req.body.music.name || '').slice(0, 60), url: String(req.body.music.url || '').slice(0, 300) }) : '';
  const channel = req.body.channel === 'kuaishuai' ? 'kuaishuai' : 'moment';
  // (35·K) 发布器元数据：透明文字标签（位置/大小/角度/颜色）+ 滤镜预设，随作品入库，展示端按元数据渲染
  const labels35 = Array.isArray(req.body.labels) ? req.body.labels.slice(0, 12).map(l => ({
    text: String((l && l.text) || '').slice(0, 40),
    x: Math.max(0, Math.min(1, Number(l && l.x) || 0.5)), y: Math.max(0, Math.min(1, Number(l && l.y) || 0.5)),
    scale: Math.max(0.5, Math.min(3, Number(l && l.scale) || 1)), rot: Math.max(-180, Math.min(180, Number(l && l.rot) || 0)),
    color: /^#[0-9a-fA-F]{6}$/.test(String((l && l.color) || '')) ? String(l.color) : '#ffffff',
  })).filter(l => l.text) : [];
  const filter35 = /^[a-z0-9_-]{0,24}$/i.test(String(req.body.filter || '')) ? String(req.body.filter || '') : '';
  const info = db.prepare('INSERT INTO moments (user_id, content, title, tags, images, videos, visibility, anonymous, created_at, story_until, mentions, visible_to, exclude, is_article, live_video, video_low, cover, duet_of, series_id, music, channel, labels35, filter35) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(req.userId, content, title, JSON.stringify(tags), JSON.stringify(images), JSON.stringify(videos), visibility, anonymous, Date.now(), storyUntil,
      JSON.stringify(mentions), String(req.body.visible_to || ''), String(req.body.exclude || ''), req.body.is_article ? 1 : 0, liveVideo,
      videoLow, cover, duetOf, seriesId, music, channel, JSON.stringify(labels35), filter35);
  const momentId = Number(info.lastInsertRowid);
  // (v1.4.0) 自动审核落库后处理：hide 置仅自己可见（原可见范围存 mod_hidden_content 可恢复），review 生成审核工单
  if (modResult.action === 'hide' || modResult.action === 'review') {
    try {
      require('./ops2').finalizeMod(modResult, { userId: req.userId, content, contentType: 'moment', contentRef: momentId, origVisibility: visibility });
      if (modResult.action === 'hide') db.prepare("UPDATE moments SET visibility='private' WHERE id=?").run(momentId);
    } catch {}
  }
  // f28：关注我的粉丝收到「新作提醒」（公开作品才推，防打扰上限 200 人）
  if (visibility === 'public') {
    try {
      const meRow = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
      const fans = db.prepare('SELECT follower_id FROM follows WHERE followee_id=? LIMIT 200').all(req.userId);
      const io = require('../utils/io').getIo();
      for (const f of fans) {
        db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(f.follower_id, `🎬 你关注的 ${meRow.username} 发布了新作品，去快刷看看`, Date.now());
        if (io) io.to('room:user:' + f.follower_id).emit('author:new_work', { momentId, from: req.userId, name: meRow.username });
      }
    } catch {}
  }
  if (mentions.length) {
    const me = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
    for (const mid of mentions) {
      if (mid === req.userId) continue;
      db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(mid, `📣 ${me.username} 在动态里 @ 了你，去发现页看看`, Date.now());
      try { const io = require('../utils/io').getIo(); if (io) io.to('room:user:' + mid).emit('moment:mention', { momentId, from: req.userId, name: me.username }); } catch {}
    }
  }
  const m = db.prepare('SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=?')
    .get(Number(info.lastInsertRowid));
  res.json(enrich(m, req.userId));
});

// 删除自己的动态
/* 编辑动态：位置文字 / 可见范围（单条改可见，不用删了重发）
 * (38·L1) 扩为作者作品编辑：文案 content（#话题重新解析进 tags）、可见范围补 'followers'（仅粉丝）。
 * 非作者一律 404（与既有口径一致，不泄露存在性）；改完 feed/详情/分享播放器读同一行即时生效。 */
router.put('/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || m.user_id !== req.userId) return res.status(404).json({ msg: '动态不存在' });
  const sets = [], args = [];
  if (req.body.title !== undefined) { sets.push('title=?'); args.push(String(req.body.title).slice(0, 60)); }
  if ((req.body.content !== undefined || req.body.title !== undefined) && require('../utils/words').hitSensitive(String(req.body.content ?? m.content) + String(req.body.title ?? m.title ?? ''))) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  if (req.body.location !== undefined) { sets.push('location=?'); args.push(String(req.body.location).slice(0, 60)); }
  if (['public', 'friends', 'private', 'followers'].includes(req.body.visibility)) { sets.push('visibility=?'); args.push(req.body.visibility); }
  if (req.body.content !== undefined) {
    const content = String(req.body.content).slice(0, 2000);
    sets.push('content=?'); args.push(content);
    // #话题 重新解析：显式 tags 优先，否则从新文案里抽取（与发布口径一致）
    let tags = Array.isArray(req.body.tags) ? req.body.tags.map(t => String(t).trim().slice(0, 16)).filter(Boolean).slice(0, 6) : null;
    if (!tags) {
      tags = [];
      const re = /#([^\s#]{1,16})/g; let mm;
      while ((mm = re.exec(content)) && tags.length < 6) { if (!tags.includes(mm[1])) tags.push(mm[1]); }
    }
    sets.push('tags=?'); args.push(JSON.stringify(tags));
  } else if (Array.isArray(req.body.tags)) {
    sets.push('tags=?'); args.push(JSON.stringify(req.body.tags.map(t => String(t).trim().slice(0, 16)).filter(Boolean).slice(0, 6)));
  }
  if (!sets.length) return res.status(400).json({ msg: '没有可修改的内容' });
  db.prepare('UPDATE moments SET ' + sets.join(',') + ' WHERE id=?').run(...args, m.id);
  const updated = db.prepare('SELECT * FROM moments WHERE id=?').get(m.id);
  res.json({ ok: true, moment: enrich(updated, req.userId) });
});
router.delete('/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || m.user_id !== req.userId) return require('../utils/sec24').denyResource(req, res, 'DELETE /moments/:id', req.params.id);
  const { deleteUploadFiles } = require('../utils/file');
  deleteUploadFiles([...safeArr(m.images), ...safeArr(m.videos)], req.userId); // (v1.15.2) 只删自己台账文件
  /* (38·L2) 级联一致性：转码档文件一并删；他人收藏/观看历史/埋点/复核队列同步剔除，
     不留死链（口径=自动剔除，收藏与历史列表里直接消失，不显示「已删除」占位）。 */
  try {
    const vids = safeArr(m.videos);
    for (const v of vids) {
      const rend = db.prepare('SELECT * FROM video_renditions WHERE src_url=?').get(v);
      if (rend) {
        deleteUploadFiles([rend.url_720, rend.url_480, rend.url_1080, rend.poster_url].filter(u => u && u !== v)); // (38·AA2) poster 帧一并删
        db.prepare('DELETE FROM video_renditions WHERE src_url=?').run(v);
      }
    }
  } catch {}
  db.prepare('DELETE FROM moments WHERE id=?').run(m.id);
  /* (38·W5) 公开回答动态被删 → 提问记录同步置 deleted */
  if (m.anon_q_id) { try { db.prepare("UPDATE anon_questions SET status='deleted' WHERE id=?").run(m.anon_q_id); } catch {} }
  db.prepare('DELETE FROM moment_likes WHERE moment_id=?').run(m.id);
  db.prepare("DELETE FROM comments WHERE target_type='moment' AND target_id=?").run(m.id);
  try { db.prepare("DELETE FROM favorites WHERE kind='moment' AND ref_id=?").run(m.id); } catch {}
  try { db.prepare('DELETE FROM watch_history38 WHERE moment_id=?').run(m.id); } catch {}
  try { db.prepare('DELETE FROM video_events WHERE moment_id=?').run(m.id); } catch {}
  try { db.prepare("DELETE FROM ai_reviews36 WHERE kind='moment' AND ref_id=?").run(m.id); } catch {}
  res.json({ ok: true });
});

// 点赞 / 取消点赞
router.post('/:id/like', (req, res) => {
  const mm = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!mm || !visibleFor(mm, req.userId)) return res.status(404).json({ msg: '动态不存在' }); // (v1.15.1)
  const exist = db.prepare('SELECT id FROM moment_likes WHERE moment_id=? AND user_id=?').get(req.params.id, req.userId);
  if (exist) {
    db.prepare('DELETE FROM moment_likes WHERE id=?').run(exist.id);
    res.json({ ok: true, liked: false });
  } else {
    db.prepare('INSERT INTO moment_likes (moment_id, user_id, created_at) VALUES (?,?,?)')
      .run(req.params.id, req.userId, Date.now());
    res.json({ ok: true, liked: true });
  }
});

/* (37·I1) 单条动态统计：快刷滑入刷新计数用（此前前端调 GET /api/moments/:id 但服务端无此路由，
   命中全局 404「接口不存在」反复弹 toast 且计数永不刷新）。只回计数与本人状态，不计浏览量。 */
router.get('/:id', (req, res, next) => {
  if (!/^\d+$/.test(String(req.params.id))) return next(); // 非数字让行给 /videos /local /hot /tag 等静态路由（定义在本路由之后）
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || !visibleFor(m, req.userId)) return res.status(404).json({ msg: '动态不存在' }); // (v1.15.1)
  const likeCount = db.prepare('SELECT COUNT(*) c FROM moment_likes WHERE moment_id=?').get(m.id).c;
  const commentCount = db.prepare("SELECT COUNT(*) c FROM comments WHERE target_type='moment' AND target_id=?").get(m.id).c;
  let favCount = 0, shareCount = 0, faved = false;
  try { favCount = db.prepare("SELECT COUNT(*) c FROM favorites WHERE kind='moment' AND ref_id=?").get(m.id).c; faved = !!db.prepare("SELECT id FROM favorites WHERE kind='moment' AND ref_id=? AND user_id=?").get(m.id, req.userId); } catch {}
  try { shareCount = db.prepare("SELECT COUNT(*) c FROM video_events WHERE moment_id=? AND kind='share'").get(m.id).c; } catch {}
  const liked = !!db.prepare('SELECT id FROM moment_likes WHERE moment_id=? AND user_id=?').get(m.id, req.userId);
  res.json({ id: m.id, likeCount, commentCount, favCount, shareCount, liked, faved });
});

/* (38·AA2) 视频封面懒生成：存量无 poster 的作品，首次被发现页请求时现抽一帧并缓存。
 * 已有 poster / 用户自设 cover 直接回 URL，不重复抽帧；抽成功后把 poster 回填 moments.cover
 * （cover 为空时），后续 enrich 直接下发。抽帧失败回 503 + 原因，前端保留浅色占位、不黑卡。 */
router.get('/:id/poster', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(404).json({ msg: '动态不存在', poster: '' });
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || !visibleFor(m, req.userId)) return res.status(404).json({ msg: '动态不存在', poster: '' }); // (v1.15.1)
  let vids = []; try { vids = JSON.parse(m.videos || '[]'); } catch {}
  const src = vids[0] || '';
  if (!src) return res.status(404).json({ msg: '该动态没有视频', poster: '' });
  if (m.cover) return res.json({ poster: m.cover, cached: true, source: 'cover' });
  const video = require('../utils/video');
  let rend = null; try { rend = video.renditionFor(src); } catch {}
  if (rend && rend.poster_url) {
    const rel = rend.poster_url.replace(/^\/uploads\//, '');
    if (fs.existsSync(path.join(__dirname, '../../uploads', rel))) return res.json({ poster: rend.poster_url, cached: true, source: 'rendition' });
  }
  if (video.hasFfmpeg() === false) return res.status(503).json({ poster: '', reason: 'no_ffmpeg', msg: '服务器未安装 ffmpeg，无法抽帧' });
  const url = await video.extractPoster(src, m.user_id, rend ? { w: rend.width, h: rend.height } : null);
  if (!url) return res.status(503).json({ poster: '', reason: 'extract_failed', msg: '封面抽帧失败（源文件缺失或视频损坏）' });
  try { db.prepare("UPDATE moments SET cover=? WHERE id=? AND (cover IS NULL OR cover='')").run(url, m.id); } catch {}
  res.json({ poster: url, cached: false, source: 'generated' });
});

// 评论 / 回复评论（f28 升级：动图/Live 实况/@好友/评论红包/弹幕时间点）
router.post('/:id/comments', async (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'comment')) return res.status(403).json({ msg: '你的评论功能已被管理员限制' });
  const content = String(req.body.content || '').trim().slice(0, 500);
  const mediaType = ['gif', 'live', 'image', 'video', 'voice'].includes(req.body.media_type) ? req.body.media_type : null;
  const mediaUrl = String(req.body.media_url || '').slice(0, 300);
  const liveVideo = String(req.body.live_video || '').slice(0, 300);
  if (!content && !mediaUrl) return res.status(400).json({ msg: '评论不能为空' });
  { const _hit = require('../utils/sec24').screenXss(content);
    if (_hit) { const _act = require('../utils/sec24').handleXssHit(req, 'moment_comment', content, _hit); if (_act !== 'alert') return res.status(400).json({ msg: '内容包含危险代码，无法发布' }); } }
  // 评论权限细化（f22 隐私）：动态作者可设「仅好友可评论 / 关闭评论」
  const ownerRow = db.prepare('SELECT m.*, u.moment_comment_scope AS scope FROM moments m JOIN users u ON u.id=m.user_id WHERE m.id=?').get(req.params.id);
  if (!ownerRow || !visibleFor(ownerRow, req.userId)) return res.status(404).json({ msg: '动态不存在' }); // (v1.15.1)
  if (ownerRow.user_id !== req.userId) {
    if (ownerRow.scope === 'none') return res.status(403).json({ msg: '作者已关闭这条动态的评论' });
    if (ownerRow.scope === 'friends') {
      const isFriend = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(ownerRow.user_id, req.userId);
      if (!isFriend) return res.status(403).json({ msg: '作者设置了仅好友可评论' });
    }
    // 黑名单同步（f22 隐私）：任一方拉黑都不能评论
    const blk = db.prepare('SELECT id FROM blocked WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)').get(req.userId, ownerRow.user_id, ownerRow.user_id, req.userId);
    if (blk) return res.status(403).json({ msg: '无法评论（黑名单）' });
  }
  if (content && require('../utils/words').hitSensitive(content)) { try { const a36 = require('./ai36'); a36.queueReview({ kind: 'comment', author_id: req.userId, source: 'rule', text: content }); a36.notifyBlocked(req.userId, '评论', '包含敏感词'); } catch {} return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() }); }
  const mentions = Array.isArray(req.body.mentions) ? req.body.mentions.map(Number).filter(Boolean).slice(0, 10) : [];
  const atSec = req.body.at_sec != null && Number(req.body.at_sec) >= 0 ? Math.floor(Number(req.body.at_sec)) : null;
  const ctype35 = atSec != null ? 'danmaku' : (mediaType === 'voice' ? 'voice' : 'text'); // (35·L) 评论分型：弹幕/语音/文本云端存储
  const info = db.prepare(`INSERT INTO comments (target_type, target_id, from_id, content, reply_to, created_at, media_type, media_url, live_video, mentions, at_sec, ctype)
    VALUES ('moment',?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.params.id, req.userId, content, req.body.replyTo || null, Date.now(),
      mediaType, mediaUrl, liveVideo, JSON.stringify(mentions), atSec, ctype35);
  const commentId = Number(info.lastInsertRowid);
  // 评论红包：附带红包时走 f28 的托管发放（验支付密码+扣款），失败则回滚这条评论
  if (req.body.packet) {
    const r = require('./features28').createCommentPacket(req.userId, commentId, Number(req.params.id), req.body.packet);
    if (!r.ok) {
      db.prepare('DELETE FROM comments WHERE id=?').run(commentId);
      return res.status(r.status || 400).json({ msg: r.error || '红包发送失败', ...(r.code ? { code: r.code } : {}) });
    }
  }
  // @ 好友提醒
  if (mentions.length) {
    try {
      const meRow = db.prepare('SELECT username FROM users WHERE id=?').get(req.userId);
      const io = require('../utils/io').getIo();
      for (const mid of mentions) {
        if (mid === req.userId) continue;
        db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(mid, `📣 ${meRow.username} 在评论里 @ 了你`, Date.now());
        if (io) io.to('room:user:' + mid).emit('comment:mention', { momentId: Number(req.params.id), commentId, from: req.userId, name: meRow.username });
      }
    } catch {}
  }
  const c = db.prepare(`SELECT c.*, u.username, u.avatar, u.role AS author_role FROM comments c LEFT JOIN users u ON u.id=c.from_id WHERE c.id=?`)
    .get(commentId);
  // 热搜统计：真实评论行为计入对应动态的热度（站内真实数据，非编造）
  try {
    const m = db.prepare('SELECT content FROM moments WHERE id=?').get(req.params.id);
    db.prepare('INSERT INTO hot_events(user_id, kind, target_key, title, action, created_at) VALUES (?,?,?,?,?,?)')
      .run(req.userId, 'moment', 'moment:' + req.params.id, ((m && m.content) || '动态').slice(0, 60), 'comment', Date.now());
  } catch {}
  res.json(c);
});
router.delete('/comments/:cid', (req, res) => {
  const c = db.prepare('SELECT * FROM comments WHERE id=?').get(req.params.cid);
  if (!c || c.from_id !== req.userId) return require('../utils/sec24').denyResource(req, res, 'DELETE /moments/comments/:cid', req.params.cid);
  db.prepare('DELETE FROM comments WHERE id=?').run(c.id);
  res.json({ ok: true });
});

/* ---------- 抖音/快手特性接口 ---------- */
// 竖屏短视频流：全站公开视频动态
router.get('/videos', (req, res) => {
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND m.videos IS NOT NULL AND m.videos NOT IN ('', '[]')
      AND (m.anonymous IS NULL OR m.anonymous=0)
    ORDER BY m.id DESC LIMIT 40
  `).all();
  res.json(enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId, false));
});
// 同城动态：和我同地区的作者
router.get('/local', (req, res) => {
  const meRow = db.prepare('SELECT region FROM users WHERE id=?').get(req.userId);
  if (!meRow || !meRow.region) return res.json({ needRegion: true, list: [] });
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND u.region=? AND (m.anonymous IS NULL OR m.anonymous=0)
    ORDER BY m.id DESC LIMIT 30
  `).all(meRow.region);
  res.json({ region: meRow.region, list: enrichMany(rows.filter(m => visibleFor(m, req.userId)), req.userId, false) });
});
// 热搜榜：按标签热度（出现次数×点赞）排
router.get('/hot', (req, res) => {
  const rows = db.prepare(`SELECT tags, (SELECT COUNT(*) FROM moment_likes ml WHERE ml.moment_id=m.id) AS likes
    FROM moments m WHERE m.visibility='public' AND tags IS NOT NULL AND tags NOT IN ('','[]') ORDER BY m.id DESC LIMIT 300`).all();
  const map = new Map();
  rows.forEach(r => { try { JSON.parse(r.tags || '[]').forEach(t => map.set(t, (map.get(t) || 0) + 10 + (r.likes || 0))); } catch {} });
  const hot = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([tag, score], i) => ({ rank: i + 1, tag, score }));
  res.json(hot);
});
// 话题页：某个标签下的全部动态 + 参与人数
router.get('/tag/:tag', (req, res) => {
  const tag = String(req.params.tag);
  const rows = db.prepare(`
    SELECT m.*, u.username, u.avatar, u.role AS author_role FROM moments m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.visibility='public' AND m.tags LIKE ? AND (m.anonymous IS NULL OR m.anonymous=0)
    ORDER BY m.id DESC LIMIT 50
  `).all('%"' + tag.replace(/"/g, '') + '"%');
  const vis = rows.filter(m => visibleFor(m, req.userId));
  const authors = new Set(vis.map(r => r.user_id));
  res.json({ tag, count: vis.length, authors: authors.size, list: enrichMany(vis, req.userId, false) });
});
// 评论置顶（仅动态作者）
router.post('/comments/:cid/pin', (req, res) => {
  const c = db.prepare("SELECT * FROM comments WHERE id=? AND target_type='moment'").get(req.params.cid);
  if (!c) return res.status(404).json({ msg: '评论不存在' });
  const m = db.prepare('SELECT user_id FROM moments WHERE id=?').get(c.target_id);
  if (!m || m.user_id !== req.userId) return res.status(403).json({ msg: '只有作者能置顶评论' });
  db.prepare("UPDATE comments SET pinned=0 WHERE target_type='moment' AND target_id=?").run(c.target_id);
  db.prepare('UPDATE comments SET pinned=1 WHERE id=?').run(c.id);
  res.json({ ok: true });
});
// 作品加热（快手粉条式）：花演示余额提升曝光 24 小时
router.post('/:id/boost', ah(async (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'boost')) return res.status(403).json({ msg: '你的作品加热功能已被管理员限制' });
  const m = db.prepare('SELECT * FROM moments WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!m) return res.status(404).json({ msg: '只能加热自己的作品' });
  const { isUnlocked } = require('../utils/vip');
  if (!isUnlocked(req.userId, 'wallet')) return res.status(403).json({ msg: '你的钱包已被管理员禁用，无法加热', locked: 'wallet' });
  const { debit, debitFailMsg, verifyPayAuthAsync, payAuthFail } = require('./wallet');
  const pw = await verifyPayAuthAsync(req.userId, 500, req);
  if (!pw.ok) return payAuthFail(res, pw);
  if (!debit(req.userId, 500, 'boost', 0, String(m.id), '作品加热24小时')) return res.status(400).json({ msg: debitFailMsg(req.userId, 500, 'boost') });
  db.prepare('UPDATE moments SET boost_until=? WHERE id=?').run(Date.now() + 24 * 3600000, m.id);
  res.json({ ok: true, boostUntil: Date.now() + 24 * 3600000 });
}));
// 转发动态（生成一条新动态，注明转发）
router.post('/:id/forward', (req, res) => {
  const m = db.prepare('SELECT * FROM moments WHERE id=?').get(req.params.id);
  if (!m || !visibleFor(m, req.userId)) return res.status(404).json({ msg: '动态不存在' }); // (v1.15.1)
  if (m.visibility !== 'public' && m.user_id !== req.userId) return res.status(403).json({ msg: '非公开动态不能转发' });
  const author = db.prepare('SELECT username FROM users WHERE id=?').get(m.user_id);
  const content = '转发 @' + (m.anonymous && m.user_id !== req.userId ? '匿名用户' : (author ? author.username : '')) + '：' + (m.content || '');
  const info = db.prepare('INSERT INTO moments (user_id, content, images, videos, visibility, created_at) VALUES (?,?,?,?,?,?)')
    .run(req.userId, content.slice(0, 2000), m.images, m.videos, 'public', Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});

module.exports = router;
