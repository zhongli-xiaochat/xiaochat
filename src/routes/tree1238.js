/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.9 圣诞树挂祝福（定时锁/挂件/荣耀墙/跨年墙）+ v1.23.8 圣诞树留言墙：建树/邀请码/分享链接/未登录留言/点赞/联系树主/双向邀请奖励/后台活动管理。
   数据进小聊现有 SQLite；奖励走 wallet.credit 正规账本（站内虚拟权益，不可变现）。
   实名仅为自愿填写的显示昵称，不收集任何证件。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { adminAuth, requirePerm } = require('../middleware/admin-auth');
const settings = require('../utils/site-settings');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { execFile } = require('child_process');
const { hitSensitive } = require('../utils/words');

db.exec(`
CREATE TABLE IF NOT EXISTS xmas_trees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  title TEXT DEFAULT '',
  greeting TEXT DEFAULT '',
  theme TEXT DEFAULT 'classic',
  festival TEXT DEFAULT 'christmas',
  is_public INTEGER DEFAULT 1,
  views INTEGER DEFAULT 0,
  last_seen_at INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS xmas_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tree_id INTEGER NOT NULL,
  from_user_id INTEGER DEFAULT 0,
  nickname TEXT DEFAULT '',
  anon INTEGER DEFAULT 0,
  content TEXT NOT NULL,
  likes INTEGER DEFAULT 0,
  status TEXT DEFAULT 'visible',
  ip TEXT DEFAULT '', device TEXT DEFAULT '',
  reply TEXT DEFAULT '', replied_at INTEGER DEFAULT 0,
  created_at INTEGER, expires_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_xmas_msg_tree ON xmas_messages(tree_id, status, id DESC);
CREATE TABLE IF NOT EXISTS xmas_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  msg_id INTEGER NOT NULL, user_id INTEGER DEFAULT 0, ip TEXT DEFAULT '',
  created_at INTEGER, UNIQUE(msg_id, user_id, ip)
);
CREATE TABLE IF NOT EXISTS xmas_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL, blocked_user_id INTEGER DEFAULT 0, blocked_ip TEXT DEFAULT '',
  created_at INTEGER, UNIQUE(owner_id, blocked_user_id, blocked_ip)
);
CREATE TABLE IF NOT EXISTS xmas_invite_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inviter_id INTEGER NOT NULL, invitee_id INTEGER NOT NULL UNIQUE,
  code TEXT DEFAULT '', device TEXT DEFAULT '', ip TEXT DEFAULT '',
  inviter_cents INTEGER DEFAULT 0, invitee_cents INTEGER DEFAULT 0,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_xmas_reward_inviter ON xmas_invite_rewards(inviter_id, created_at);
`);

// v1.23.9 迁移：解锁时间/皮肤/背景/音乐 + 挂件/位置 + 跨年留言墙
for (const sql of [
  "ALTER TABLE xmas_trees ADD COLUMN unlock_at INTEGER DEFAULT 0",
  "ALTER TABLE xmas_trees ADD COLUMN unlock_mode TEXT DEFAULT 'timed'",
  "ALTER TABLE xmas_trees ADD COLUMN skin TEXT DEFAULT 'classic'",
  "ALTER TABLE xmas_trees ADD COLUMN bg TEXT DEFAULT 'aurora'",
  "ALTER TABLE xmas_trees ADD COLUMN music TEXT DEFAULT 'jingle'",
  "ALTER TABLE xmas_messages ADD COLUMN ornament TEXT DEFAULT 'cat'",
  "ALTER TABLE xmas_messages ADD COLUMN pos_x REAL DEFAULT 50",
  "ALTER TABLE xmas_messages ADD COLUMN pos_y REAL DEFAULT 50",
]) { try { db.exec(sql); } catch {} }
// v1.23.30 圣诞树多媒体挂件：私有目录+pending审核+定时揭晓+打卡
for (const sql of [
  "ALTER TABLE xmas_messages ADD COLUMN media_id INTEGER DEFAULT 0",
  "ALTER TABLE xmas_messages ADD COLUMN reveal_at INTEGER DEFAULT 0",
  "ALTER TABLE xmas_wall ADD COLUMN media_id INTEGER DEFAULT 0",
  "ALTER TABLE xmas_trees ADD COLUMN custom_style TEXT DEFAULT '{}'",
]) { try { db.exec(sql); } catch {} }
db.exec(`CREATE TABLE IF NOT EXISTS tree_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL,
  kind TEXT NOT NULL, file_name TEXT NOT NULL, thumb_name TEXT DEFAULT '',
  mime TEXT DEFAULT '', orig_name TEXT DEFAULT '',
  width INTEGER DEFAULT 0, height INTEGER DEFAULT 0, duration REAL DEFAULT 0,
  size INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', transcode TEXT DEFAULT '',
  shared INTEGER DEFAULT 0, created_at INTEGER, reviewed_at INTEGER DEFAULT 0, reviewer TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_tree_media_owner ON tree_media(owner_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_tree_media_status ON tree_media(status, id DESC);
CREATE TABLE IF NOT EXISTS tree_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, checkin_date TEXT NOT NULL,
  created_at INTEGER, UNIQUE(user_id, checkin_date));
CREATE INDEX IF NOT EXISTS idx_tree_checkin_user ON tree_checkins(user_id, checkin_date DESC);`);
const TREE_MEDIA_DIR = path.join(__dirname, '../../data/tree-media-private');
try { fs.mkdirSync(TREE_MEDIA_DIR, { recursive: true }); } catch {}
const MEDIA_QUOTA = { img: 20, video: 3, audio: Infinity }; // v1.23.40 用户音乐无数量限制
const MEDIA_LIMIT = { img: { bytes: 10*1024*1024 }, video: { bytes: 10*1024*1024, sec: 15 }, audio: { bytes: Infinity, sec: Infinity } }; // v1.23.40 音乐无大小/时长限制
function mediaQuotaMax(kind){ if(kind==='audio')return Infinity; const v=Number(settings.get('tree_media_quota_'+kind)); return Number.isFinite(v)&&v>0?Math.min(200,Math.floor(v)):MEDIA_QUOTA[kind]; }
function mediaUsed(uid,kind){ return db.prepare("SELECT COUNT(*) c FROM tree_media WHERE owner_id=? AND kind=? AND status<>'reject'").get(uid,kind).c; }
function quotaView(uid){ const o={}; for(const k of ['img','video','audio']){const used=mediaUsed(uid,k),max=mediaQuotaMax(k);o[k]={used,max:Number.isFinite(max)?max:null,left:Number.isFinite(max)?Math.max(0,max-used):null,full:Number.isFinite(max)&&used>=max};} return o; }
function mediaSign(id, scope, ttlMs){ const exp=Date.now()+(ttlMs||3600000); const sig=crypto.createHmac('sha256',String(JWT_SECRET)).update(id+'.'+scope+'.'+exp).digest('hex').slice(0,32); return exp+'.'+scope+'.'+sig; }
function mediaUrl(id, scope){ return '/api/tree1238/media/file/'+id+'?t='+mediaSign(id,scope||'p'); }
function mediaThumbUrl(id, scope){ return '/api/tree1238/media/file/'+id+'?thumb=1&t='+mediaSign(id,scope||'p'); }
function verifyMediaToken(id,t){ try{ const [exp,scope,sig]=String(t||'').split('.'); if(!exp||Number(exp)<Date.now())return ''; const want=crypto.createHmac('sha256',String(JWT_SECRET)).update(id+'.'+scope+'.'+exp).digest('hex').slice(0,32); return crypto.timingSafeEqual(Buffer.from(sig||''),Buffer.from(want))?scope:''; }catch{return '';} }
function mediaView(row, scope){ if(!row)return null; return { id:row.id, kind:row.kind, status:row.status, width:row.width||0, height:row.height||0, duration:row.duration||0, size:row.size||0, transcode:row.transcode||'', shared:!!row.shared, orig_name:row.orig_name||'', created_at:row.created_at, url:mediaUrl(row.id,scope||'p'), thumb:row.thumb_name?mediaThumbUrl(row.id,scope||'p'):(row.kind==='img'?mediaUrl(row.id,scope||'p'):'' ) }; }
function checkinInfo(uid){ if(!uid)return null; const rows=db.prepare('SELECT checkin_date FROM tree_checkins WHERE user_id=? ORDER BY checkin_date DESC LIMIT 60').all(uid).map(r=>r.checkin_date); const today=new Date(); const fmt=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); let streak=0; const cur=new Date(today); if(!rows.includes(fmt(cur)))cur.setDate(cur.getDate()-1); while(rows.includes(fmt(cur))){streak++;cur.setDate(cur.getDate()-1);} return { today:rows.includes(fmt(today)), streak, total:db.prepare('SELECT COUNT(*) c FROM tree_checkins WHERE user_id=?').get(uid).c, limited_ornament:streak>=7?'star':'' }; }
function doCheckin(uid){ if(!uid)return null; const d=new Date(); const date=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); try{db.prepare('INSERT INTO tree_checkins(user_id,checkin_date,created_at) VALUES (?,?,?)').run(uid,date,Date.now());}catch{} return checkinInfo(uid); }
function cleanupTreeMedia(){ try{ const cutoff=Date.now()-30*86400000; const rows=db.prepare(`SELECT * FROM tree_media WHERE created_at<? AND id NOT IN (SELECT media_id FROM xmas_messages WHERE media_id>0) AND id NOT IN (SELECT media_id FROM xmas_wall WHERE media_id>0)`).all(cutoff); for(const r of rows){ for(const f of [r.file_name,r.thumb_name]){ if(f)try{fs.unlinkSync(path.join(TREE_MEDIA_DIR,path.basename(f)));}catch{} } db.prepare('DELETE FROM tree_media WHERE id=?').run(r.id); } }catch{} }
cleanupTreeMedia(); setInterval(cleanupTreeMedia, 3600000).unref?.();
db.exec(`CREATE TABLE IF NOT EXISTS xmas_wall (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, nickname TEXT DEFAULT '',
  anon INTEGER DEFAULT 0, content TEXT NOT NULL, likes INTEGER DEFAULT 0, status TEXT DEFAULT 'visible',
  ip TEXT DEFAULT '', created_at INTEGER, expires_at INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_xmas_wall ON xmas_wall(status, id DESC);`);
/* 新库修复：上面的 media_id 迁移在建表前执行会静默失败（老库表已存在不受影响），
   建表后再补一次，否则全新部署跨年墙留言 INSERT media_id 直接 500。 */
try { db.exec('ALTER TABLE xmas_wall ADD COLUMN media_id INTEGER DEFAULT 0'); } catch {}
/* 点赞幂等防脚本刷爆：同一人对同一条留言/跨年墙留言只计一次。
   身份键 liker_key：登录用户 'u:<uid>'（换 IP 也只计一次，旧唯一键含 IP 可换 IP 重刷）；
   游客 'ip:<ip>'。迁移：回填旧行→同人同留言只留最早一条→唯一索引兜底→
   计数按去重后真实行数重算（刷出来的虚高赞数会被压回真实值）。
   跨年墙旧版点赞无记录表、直接 likes+1 可无限刷，现补 xmas_wall_likes 同口径；
   墙上存量计数无从溯源、保留为基数，之后每人只再 +1 一次。 */
try { db.exec("ALTER TABLE xmas_likes ADD COLUMN liker_key TEXT DEFAULT ''"); } catch {}
db.exec(`CREATE TABLE IF NOT EXISTS xmas_wall_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wall_id INTEGER NOT NULL, user_id INTEGER DEFAULT 0, ip TEXT DEFAULT '',
  liker_key TEXT NOT NULL, created_at INTEGER, UNIQUE(wall_id, liker_key));
CREATE INDEX IF NOT EXISTS idx_xmas_wall_likes ON xmas_wall_likes(wall_id);`);
try {
  /* 先按计算身份键去重、再回填：反过来回填会先撞上已建的唯一索引整段 abort */
  db.exec(`DELETE FROM xmas_likes WHERE id NOT IN
    (SELECT MIN(id) FROM xmas_likes GROUP BY msg_id,
      CASE WHEN liker_key<>'' AND liker_key IS NOT NULL THEN liker_key
           WHEN user_id>0 THEN 'u:'||user_id ELSE 'ip:'||ip END)`);
  db.exec(`UPDATE xmas_likes SET liker_key=CASE WHEN user_id>0 THEN 'u:'||user_id ELSE 'ip:'||ip END
    WHERE liker_key='' OR liker_key IS NULL`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_xmas_likes_once ON xmas_likes(msg_id, liker_key) WHERE liker_key<>''`);
  db.exec(`UPDATE xmas_messages SET likes=(SELECT COUNT(*) FROM xmas_likes WHERE msg_id=xmas_messages.id)
    WHERE id IN (SELECT msg_id FROM xmas_likes)
      AND likes<>(SELECT COUNT(*) FROM xmas_likes WHERE msg_id=xmas_messages.id)`);
} catch (e) { console.error('xmas likes dedupe', e.message); }
function likerKey(uid, ip) { return uid ? 'u:' + uid : 'ip:' + String(ip || ''); }
/* 站长/管理员判定（与 admin-auth 同口径：owner/super_admin/is_owner/admin）：
   前台浏览圣诞树时也能删违规留言，不必切后台。30 秒缓存免每条留言查库。 */
const _staffCache = new Map();
function isTreeStaff(uid) {
  if (!uid) return false;
  const c = _staffCache.get(uid);
  if (c && Date.now() - c.at < 30000) return c.ok;
  let ok = false;
  try {
    let u = null;
    try { u = db.prepare('SELECT role,is_owner FROM users WHERE id=?').get(uid); }
    catch { u = db.prepare('SELECT role FROM users WHERE id=?').get(uid); }
    const role = String((u && u.role) || '').trim().toLowerCase();
    ok = ['owner', 'super_admin', 'superadmin', 'admin'].includes(role) ||
      !!(u && (u.is_owner === 1 || u.is_owner === '1' || u.is_owner === true));
  } catch {}
  _staffCache.set(uid, { at: Date.now(), ok });
  if (_staffCache.size > 5000) _staffCache.clear();
  return ok;
}
const THEMES = ['classic', 'gold', 'purple', 'pink', 'ice'];
const SKINS = ['classic', 'snowy', 'gold', 'pink', 'ice', 'purple'];
const BGS = ['aurora', 'night', 'rose', 'ocean', 'gold'];
const MUSICS = ['jingle', 'silent', 'wish', 'off'];
const ORNAMENTS = [
  ['cat','圣诞小猫'],['penguin','小企鹅'],['santa','圣诞老人'],['heart','爱心'],['apple','平安果'],
  ['peanut','花生'],['bear','小熊'],['flower','小花'],['ingot','金元宝'],['snowman','雪人'],
  ['bell','铃铛'],['gift','礼物盒'],['star','星星'],['sock','圣诞袜'],
];
const ORN_KEYS = ORNAMENTS.map(o => o[0]);
const COPYWRITING = [
  '圣诞快乐，愿你被世界温柔以待','平安夜的苹果，替我陪你过冬','新的一年，平安喜乐，万事顺遂',
  '愿你的愿望，都在圣诞夜悄悄实现','雪落无声，祝福有声','把烦恼留在今年，把好运带进明年',
  '愿你眼里有光，心里有暖','圣诞的铃声，为你敲响好运','跨年倒数时，第一个想到的人是你',
  '愿你三冬暖，愿你春不寒','好运常伴，平安健康','愿所有美好，都如约而至',
  '今年的遗憾，是明年惊喜的铺垫','愿你被爱包围，被好运眷顾','圣诞快乐，明年也要一起玩',
  '愿你的生活像圣诞树一样闪闪发光','平安喜乐，得偿所愿','新年新气象，暴富暴美暴开心',
  '愿你想要的都拥有，得不到的都释怀','冬日有暖阳，人间有温情','把祝福挂上树，把思念寄给你',
  '愿你岁岁平安，年年有余','圣诞夜许的愿，明年都会实现','和你一起跨年，是我最想要的仪式感',
];
function defaultUnlockAt() {
  const now = new Date();
  let d = new Date(now.getFullYear(), 11, 24, 20, 0, 0, 0);
  if (d.getTime() <= now.getTime()) d = new Date(now.getFullYear() + 1, 11, 24, 20, 0, 0, 0);
  return d.getTime();
}
function isLocked(t) {
  if (!t) return false;
  const mode = t.unlock_mode || 'timed';
  if (mode === 'immediate' || mode === 'open') return false;
  const at = Number(t.unlock_at) || 0;
  return at > Date.now();
}
function cfg() {
  const num = (k, d) => { const v = Number(settings.get(k)); return Number.isFinite(v) && settings.get(k) !== null ? v : d; };
  return {
    enabled: settings.get('tree1238_enabled') !== '0',
    guest_enabled: settings.get('tree1238_guest_enabled') !== '0',
    festival: settings.get('tree1238_festival') === 'newyear' ? 'newyear' : 'christmas',
    expire_days: Math.max(0, num('tree1238_expire_days', 30)),
    reward_enabled: settings.get('tree1238_reward_enabled') !== '0',
    reward_inviter_cents: Math.max(0, Math.min(1000000, Math.floor(num('tree1238_reward_inviter_cents', 500)))),
    reward_invitee_cents: Math.max(0, Math.min(1000000, Math.floor(num('tree1238_reward_invitee_cents', 500)))),
    reward_daily_cap: Math.max(0, Math.min(1000, Math.floor(num('tree1238_reward_daily_cap', 20)))),
    extra_words: String(settings.get('tree1238_extra_words') || ''),
    music_enabled: settings.get('tree_music_enabled') !== '0',
    music_track: ['jingle','silent','wish','lastchristmas','custom','off'].includes(settings.get('tree_music_track')) ? settings.get('tree_music_track') : 'jingle',
    music_custom_id: Math.max(0, Math.floor(num('tree_music_custom_id', 0))),
    music_custom_name: String(settings.get('tree_music_custom_name') || ''),
  };
}
function clean(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
/* 消息 XSS/长度口径推广：公开文本（留言/跨年墙/回复/树名/问候/联系留言）统一走
   sec24.validatePublicText——危险标签恒拒、超长明确拒绝不静默截断、正常祝福 emoji 保留。
   校验在验证码之前执行，被拒不烧一次性验证码。返回 value 或 null（已回错误响应）。 */
const sec24 = require('../utils/sec24');
function pubText(req, res, raw, max, label, scene) {
  const v = sec24.validatePublicText(raw, { max, label, scene, req: { userId: req.userId || optionalUser(req) || 0, ip: req.ip || '' } });
  if (!v.ok) { res.status(v.status).json({ code: v.status, error_code: v.code, msg: v.msg }); return null; }
  return v.value;
}
/* ===== 游客昵称防冒充：保留昵称拦截 + 游客标识 =====
   游客（未登录）自填昵称不得冒充站长/管理员/官方/树主：10086、站长、管理员、
   官方、客服、系统通知、admin 等保留词不可用，站长与管理员的真实账号名
   （username/account/小聊号，动态查库）与当前树主名同样不可用。
   归一化堵绕过：全角（１００８６）、空格标点分隔（站 长 / 站.长）、零宽字符、
   中文数字（一零零八六）、常见同形字母（аdmin）先归一再比对。
   本人例外：登录用户用自己的账号名不拦；站长可用「站长」、管理员可用「管理员」，
   其余人（游客与普通登录用户自填昵称）一律拦。匿名留言不显示昵称、不存昵称。 */
const RESERVED_NICK_CONTAINS = ['10086', '站长', '管理员', '官方', '客服', '系统通知', '系统管理员', '树主', 'admin', 'superadmin'];
const RESERVED_NICK_EXACT = ['10000', '系统', '小聊', 'xiaochat', 'owner', 'root', 'moderator', 'official', 'support'];
function normalizeNick(s) {
  const homo = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ѕ': 's', 'һ': 'h', 'ο': 'o', 'α': 'a' };
  return String(s == null ? '' : s).normalize('NFKC').toLowerCase()
    .replace(/[零〇]/g, '0').replace(/[一幺]/g, '1').replace(/二/g, '2').replace(/三/g, '3')
    .replace(/四/g, '4').replace(/五/g, '5').replace(/六/g, '6').replace(/七/g, '7')
    .replace(/八/g, '8').replace(/九/g, '9')
    .split('').map(ch => homo[ch] || ch).join('')
    .replace(/[^a-z0-9\u3400-\u9fff]/g, '');
}
let _staffNamesCache = { at: 0, names: [] };
function staffReservedNames() {
  if (Date.now() - _staffNamesCache.at < 30000) return _staffNamesCache.names;
  const names = [];
  try {
    let hasIsOwner = false;
    try { hasIsOwner = db.prepare('PRAGMA table_info(users)').all().some(r => r.name === 'is_owner'); } catch {}
    const rows = db.prepare(`SELECT id, username, account, custom_id FROM users WHERE status='active'
      AND (LOWER(COALESCE(role,'')) IN ('owner','super_admin','superadmin','admin')${hasIsOwner ? ' OR is_owner=1' : ''}) LIMIT 200`).all();
    for (const r of rows) for (const v of [r.username, r.account, r.custom_id]) {
      const n = normalizeNick(v);
      if (n.length >= 2) names.push({ uid: r.id, name: n });
    }
  } catch {}
  _staffNamesCache = { at: Date.now(), names };
  return names;
}
/* 返回命中说明字符串（应拦截）或 null（放行）。uid=0 为游客；treeOwnerId 为当前树主（跨年墙传 0）。 */
function reservedNicknameHit(nickname, uid, treeOwnerId) {
  const n = normalizeNick(nickname);
  if (!n) return null;
  let me = null;
  if (uid) { try { me = db.prepare('SELECT id, username, account, custom_id, role FROM users WHERE id=?').get(uid); } catch {} }
  if (me) {
    const own = [me.username, me.account, me.custom_id].map(normalizeNick).filter(Boolean);
    if (own.includes(n)) return null; // 本人账号名
    const role = String(me.role || '').trim().toLowerCase();
    const isOwnerRole = ['owner', 'super_admin', 'superadmin'].includes(role);
    if (isOwnerRole && ['站长', '超级站长', '管理员', '超级管理员'].includes(n)) return null;
    if (role === 'admin' && ['管理员', '超级管理员'].includes(n)) return null;
  }
  if (RESERVED_NICK_EXACT.includes(n)) return 'reserved';
  if (RESERVED_NICK_CONTAINS.some(w => n.includes(w))) return 'reserved';
  for (const s of staffReservedNames()) {
    if (uid && s.uid === uid) continue;
    if (n.includes(s.name)) return 'staff_name';
  }
  if (treeOwnerId && uid !== treeOwnerId) {
    try {
      const o = db.prepare('SELECT username, account FROM users WHERE id=?').get(treeOwnerId);
      for (const v of o ? [o.username, o.account] : []) {
        const on = normalizeNick(v);
        if (on.length >= 2 && n.includes(on)) return 'tree_owner_name';
      }
    } catch {}
  }
  return null;
}
const RESERVED_NICK_MSG = '这个昵称是保留名称（站长/管理员/官方/10086 等不能冒充），换一个昵称吧';
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let t = 0; t < 20; t++) {
    let c = '';
    const b = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) c += chars[b[i] % chars.length];
    if (!db.prepare('SELECT id FROM xmas_trees WHERE code=?').get(c)) return c;
  }
  return 'T' + Date.now().toString(36).toUpperCase();
}
function optionalUser(req) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return 0;
    const payload = require('jsonwebtoken').verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (payload.vault || payload.purpose) return 0;
    const u = db.prepare('SELECT id,status,token_version FROM users WHERE id=?').get(payload.uid);
    if (!u || u.status !== 'active') return 0;
    if ((payload.tv || 0) !== (u.token_version || 0)) return 0;
    return u.id;
  } catch { return 0; }
}
function treeView(t, viewerId) {
  if (!t) return null;
  const owner = db.prepare('SELECT id,username,avatar FROM users WHERE id=?').get(t.owner_id) || {};
  const msgCount = db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE tree_id=? AND status='visible' AND (expires_at=0 OR expires_at>?)").get(t.id, Date.now()).c;
  const likeCount = db.prepare("SELECT COALESCE(SUM(likes),0) s FROM xmas_messages WHERE tree_id=? AND status='visible'").get(t.id).s;
  const ornCount = db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE tree_id=? AND status='visible' AND media_id>0").get(t.id).c;
  let customStyle = {}; try { customStyle = JSON.parse(t.custom_style || '{}') || {}; } catch {}
  return {
    id: t.id, owner_id: t.owner_id, owner_name: owner.username || '', owner_avatar: owner.avatar || '',
    code: t.code, title: t.title || ((owner.username || '我') + '的圣诞树'),
    greeting: t.greeting || '', theme: THEMES.includes(t.theme) ? t.theme : 'classic',
    festival: t.festival === 'newyear' ? 'newyear' : 'christmas',
    is_public: !!t.is_public, views: t.views || 0, msg_count: msgCount, like_count: likeCount, ornament_count: ornCount, custom_style: customStyle,
    is_mine: !!viewerId && viewerId === t.owner_id,
    unlock_at: Number(t.unlock_at) || 0, unlock_mode: t.unlock_mode || 'timed', locked: isLocked(t),
    skin: SKINS.includes(t.skin) ? t.skin : 'classic', bg: BGS.includes(t.bg) ? t.bg : 'aurora',
    music: MUSICS.includes(t.music) ? t.music : 'jingle', server_now: Date.now(),
    share_path: '/tree/' + t.code, created_at: t.created_at,
  };
}
function msgView(m, viewerId, treeOwnerId, tree) {
  const treeLocked = tree ? isLocked(tree) : false;
  const revealAt = Number(m.reveal_at) || 0;
  const pendingReveal = revealAt > Date.now();
  const isSender = !!viewerId && viewerId === m.from_user_id;
  const locked = (treeLocked || pendingReveal) && !isSender;
  let senderTreeCode = '';
  if (m.from_user_id) { const st = db.prepare('SELECT code FROM xmas_trees WHERE owner_id=?').get(m.from_user_id); if (st) senderTreeCode = st.code; }
  let media = null, mediaPending = false, mediaKind = '';
  if (m.media_id) {
    const row = db.prepare('SELECT * FROM tree_media WHERE id=?').get(m.media_id);
    if (row) {
      mediaKind = row.kind;
      if (row.status === 'ok' && !locked) media = mediaView(row, 'p');
      else if (isSender) { media = mediaView(row, 'o'); mediaPending = row.status !== 'ok'; } // pending 仅上传者本人可见，树主也不行
      else mediaPending = row.status !== 'ok' && false; // pending 对他人完全不可见
    }
  }
  return {
    id: m.id, tree_id: m.tree_id, from_user_id: m.from_user_id || 0,
    nickname: m.anon ? '匿名' : (m.nickname || '路人'), anon: !!m.anon,
    /* 游客标识：未登录留言恒带 is_guest，前端在挂件标签/列表/弹窗显示「游客」徽标，
       历史游客留言（from_user_id=0）同样自动带标，与注册用户一眼可分。 */
    is_guest: !m.from_user_id, guest: !m.from_user_id, sender_badge: !m.from_user_id ? '游客' : '',
    locked, pending_reveal: pendingReveal, reveal_at: revealAt,
    char_count: [...String(m.content || '')].length,
    content: locked ? '' : m.content, likes: m.likes || 0,
    reply: locked ? '' : (m.reply || ''), replied_at: m.replied_at || 0,
    ornament: ORN_KEYS.includes(m.ornament) ? m.ornament : 'cat',
    ornament_name: (ORNAMENTS.find(o => o[0] === m.ornament) || ORNAMENTS[0])[1],
    media_id: m.media_id || 0, media, media_kind: mediaKind, media_pending: mediaPending,
    pos_x: Number(m.pos_x) || 50, pos_y: Number(m.pos_y) || 50,
    sender_tree_code: senderTreeCode,
    created_at: m.created_at, expires_at: m.expires_at || 0,
    can_delete: !!viewerId && (viewerId === treeOwnerId || viewerId === m.from_user_id || isTreeStaff(viewerId)),
    can_block: !!viewerId && viewerId === treeOwnerId && m.from_user_id && m.from_user_id !== treeOwnerId,
  };
}
function notifyOwner(ownerId, title, content) {
  const text = '[' + title + '] ' + content;
  try { db.prepare("INSERT INTO messages(from_id,to_id,type,content,created_at) VALUES (0,?,'text',?,?)").run(ownerId, text.slice(0, 1000), Date.now()); } catch {}
  try { db.prepare('INSERT INTO wallet_alerts(user_id,text,created_at) VALUES (?,?,?)').run(ownerId, text.slice(0, 500), Date.now()); } catch {}
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + ownerId).emit('broadcast', { text: '系统通知：' + text.slice(0, 200), at: Date.now(), tree1238: true });
  } catch {}
}
function ensureTree(uid) {
  let t = db.prepare('SELECT * FROM xmas_trees WHERE owner_id=?').get(uid);
  if (t) return t;
  const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid) || {};
  const c = cfg();
  const now = Date.now();
  const info = db.prepare(`INSERT INTO xmas_trees(owner_id,code,title,greeting,theme,festival,is_public,last_seen_at,created_at,updated_at,unlock_at,unlock_mode,skin,bg,music)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid, genCode(), (u.username || '我') + '的圣诞树',
    c.festival === 'newyear' ? '新年快乐，把祝福挂上我的树吧' : '圣诞快乐，把祝福挂上我的树吧',
    'classic', c.festival, 1, now, now, now, defaultUnlockAt(), 'timed', 'classic', 'aurora', 'jingle');
  return db.prepare('SELECT * FROM xmas_trees WHERE id=?').get(Number(info.lastInsertRowid));
}
/* 双向邀请奖励：注册时（auth.js 调用）或登录后 claim。防重复：invitee 唯一、设备唯一、邀请人每日上限。 */
function claimInvite(inviteeId, codeRaw, device, ip) {
  const c = cfg();
  const code = clean(codeRaw, 12).toUpperCase();
  if (!c.enabled || !c.reward_enabled || !code) return { ok: false, reason: 'disabled' };
  const tree = db.prepare('SELECT * FROM xmas_trees WHERE code=?').get(code);
  if (!tree) return { ok: false, reason: 'bad_code' };
  if (tree.owner_id === inviteeId) return { ok: false, reason: 'self' };
  const invitee = db.prepare('SELECT id,created_at FROM users WHERE id=?').get(inviteeId);
  if (!invitee) return { ok: false, reason: 'no_user' };
  if (invitee.created_at && Date.now() - invitee.created_at > 7 * 86400000) return { ok: false, reason: 'not_new' };
  if (db.prepare('SELECT id FROM xmas_invite_rewards WHERE invitee_id=?').get(inviteeId)) return { ok: false, reason: 'already' };
  const dev = clean(device, 80);
  if (dev && db.prepare('SELECT id FROM xmas_invite_rewards WHERE device=? AND invitee_id<>?').get(dev, inviteeId)) return { ok: false, reason: 'device_used' };
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const today = db.prepare('SELECT COUNT(*) c FROM xmas_invite_rewards WHERE inviter_id=? AND created_at>=?').get(tree.owner_id, dayStart.getTime()).c;
  if (c.reward_daily_cap > 0 && today >= c.reward_daily_cap) return { ok: false, reason: 'daily_cap' };
  try {
    db.prepare(`INSERT INTO xmas_invite_rewards(inviter_id,invitee_id,code,device,ip,inviter_cents,invitee_cents,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(tree.owner_id, inviteeId, code, dev, String(ip || ''), c.reward_inviter_cents, c.reward_invitee_cents, Date.now());
  } catch { return { ok: false, reason: 'already' }; }
  try {
    const wallet = require('./wallet');
    if (c.reward_inviter_cents > 0) wallet.credit(tree.owner_id, c.reward_inviter_cents, 'tree_invite_reward', inviteeId, code, '圣诞树邀请奖励（站内虚拟权益）');
    if (c.reward_invitee_cents > 0) wallet.credit(inviteeId, c.reward_invitee_cents, 'tree_invite_reward', tree.owner_id, code, '圣诞树新人奖励（站内虚拟权益）');
  } catch {}
  try {
    db.prepare("UPDATE users SET eq_title='圣诞树邀请者' WHERE id=? AND (eq_title IS NULL OR eq_title='')").run(tree.owner_id);
    db.prepare("UPDATE users SET eq_title='圣诞新人' WHERE id=? AND (eq_title IS NULL OR eq_title='')").run(inviteeId);
  } catch {}
  notifyOwner(tree.owner_id, '圣诞树邀请奖励', '有朋友通过你的圣诞树链接加入小聊，奖励 ¥' + (c.reward_inviter_cents / 100).toFixed(2) + ' 已到账钱包。');
  return { ok: true, inviter_id: tree.owner_id, inviter_cents: c.reward_inviter_cents, invitee_cents: c.reward_invitee_cents };
}

/* 未登录留言验证码（简单算术，服务端校验，一次性） */
const captchas = new Map();
function makeCaptcha(ip) {
  const a = 2 + Math.floor(Math.random() * 8), b = 2 + Math.floor(Math.random() * 8);
  const id = crypto.randomBytes(8).toString('hex');
  captchas.set(id, { ans: a + b, exp: Date.now() + 5 * 60000, ip: String(ip || '') });
  if (captchas.size > 5000) { const now = Date.now(); for (const [k, v] of captchas) if (v.exp < now) captchas.delete(k); }
  return { id, question: a + ' + ' + b + ' = ?' };
}
function checkCaptcha(id, answer) {
  const c = captchas.get(String(id || ''));
  if (!c) return false;
  captchas.delete(String(id || ''));
  return c.exp > Date.now() && Number(answer) === c.ans;
}
/* 限流：IP/账号维度滑动窗口 */
const hits = new Map();
function rateOk(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr);
  if (hits.size > 20000) { for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k); }
  return true;
}

const userRouter = express.Router();
function gate(req, res, next) {
  if (!cfg().enabled) return res.status(403).json({ code: 403, msg: '圣诞树活动暂未开启' });
  next();
}
function musicView(){ const c=cfg(); let custom=null;
 if(c.music_custom_id){ const r=db.prepare("SELECT * FROM tree_media WHERE id=? AND kind='audio' AND status='ok'").get(c.music_custom_id);
  if(r) custom={id:r.id,name:c.music_custom_name||r.orig_name||'自定义音乐',url:mediaUrl(r.id,'p'),duration:r.duration||0}; }
 return {enabled:c.music_enabled,track:c.music_track,custom,limits:{audio_mb:null,audio_sec:null,unlimited:true},review:'audio_direct_ok'}; }
userRouter.get('/config', (req, res) => {
  const c = cfg();
  res.json({ code: 0, data: { enabled: c.enabled, guest_enabled: c.guest_enabled, festival: c.festival, expire_days: c.expire_days, reward_enabled: c.reward_enabled, reward_inviter_cents: c.reward_inviter_cents, reward_invitee_cents: c.reward_invitee_cents, themes: THEMES, skins: SKINS, bgs: BGS, musics: MUSICS, music: musicView(), ornaments: ORNAMENTS.map(o => ({ key: o[0], name: o[1] })), copywriting: COPYWRITING, media: { quota: MEDIA_QUOTA, limits: { img_mb: 10, video_mb: 10, video_sec: 15, audio_mb: null, audio_sec: null, audio_unlimited: true }, review: 'pending_manual', aliyun: { configured: !!(settings.get('tree_media_aliyun_key') || process.env.TREE_MEDIA_ALIYUN_KEY), note: '阿里云内容安全每月2000次免费额度为配置位，未配置时后台人工审核，不虚报已接' } } } });
});
userRouter.get('/captcha', (req, res) => res.json({ code: 0, data: makeCaptcha(req.ip) }));

userRouter.get('/hall', gate, (req, res) => {
  const uid = optionalUser(req);
  const now = Date.now();
  const base = `SELECT t.*, (SELECT COUNT(*) FROM xmas_messages m WHERE m.tree_id=t.id AND m.status='visible' AND (m.expires_at=0 OR m.expires_at>${now})) mc
    FROM xmas_trees t WHERE t.is_public=1`;
  const hot = db.prepare(base + ' ORDER BY mc DESC, t.views DESC, t.id DESC LIMIT 20').all();
  const latest = db.prepare(base + ' ORDER BY t.id DESC LIMIT 20').all();
  let mine = null, messaged = [], unread = 0;
  if (uid) {
    const mt = db.prepare('SELECT * FROM xmas_trees WHERE owner_id=?').get(uid);
    if (mt) {
      mine = treeView(mt, uid);
      unread = db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE tree_id=? AND status='visible' AND created_at>? AND from_user_id<>?")
        .get(mt.id, mt.last_seen_at || 0, uid).c;
    }
    messaged = db.prepare(`SELECT DISTINCT t.* FROM xmas_trees t JOIN xmas_messages m ON m.tree_id=t.id
      WHERE m.from_user_id=? AND t.owner_id<>? ORDER BY m.id DESC LIMIT 20`).all(uid, uid);
  }
  res.json({ code: 0, data: { hot: hot.map(t => treeView(t, uid)), latest: latest.map(t => treeView(t, uid)), mine, messaged: messaged.map(t => treeView(t, uid)), unread, checkin: checkinInfo(uid), festival: cfg().festival, entry_epoch: Number(settings.get('tree1238_entry_epoch') || 1) || 1 } });
});

userRouter.post('/mine', gate, auth, (req, res) => {
  const t = ensureTree(req.userId);
  res.json({ code: 0, data: { tree: treeView(t, req.userId) } });
});
userRouter.get('/mine', gate, auth, (req, res) => {
  const t = db.prepare('SELECT * FROM xmas_trees WHERE owner_id=?').get(req.userId);
  let unread = 0;
  if (t) unread = db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE tree_id=? AND status='visible' AND created_at>? AND from_user_id<>?").get(t.id, t.last_seen_at || 0, req.userId).c;
  res.json({ code: 0, data: { tree: t ? treeView(t, req.userId) : null, unread } });
});
userRouter.put('/mine', gate, auth, (req, res) => {
  const t = ensureTree(req.userId);
  const b = req.body || {};
  let title = t.title, greeting = t.greeting;
  if (b.title !== undefined) { title = pubText(req, res, b.title, 30, '树名', 'tree_title'); if (title === null) return; }
  if (b.greeting !== undefined) { greeting = pubText(req, res, b.greeting, 80, '问候语', 'tree_greeting'); if (greeting === null) return; }
  const theme = THEMES.includes(b.theme) ? b.theme : t.theme;
  const festival = ['christmas', 'newyear'].includes(b.festival) ? b.festival : t.festival;
  const isPublic = b.is_public !== undefined ? (b.is_public ? 1 : 0) : t.is_public;
  if (hitSensitive(title + greeting, { userId: req.userId, scene: 'tree' })) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  // v1.23.9 全自定义：解锁年月日时分任意改，改完立即生效；也可立即拆开/永不上锁
  let unlockMode = ['timed', 'immediate', 'open'].includes(b.unlock_mode) ? b.unlock_mode : (t.unlock_mode || 'timed');
  let unlockAt = Number(t.unlock_at) || 0;
  if (b.unlock_at !== undefined && b.unlock_at !== null && b.unlock_at !== '') {
    const v = typeof b.unlock_at === 'number' ? b.unlock_at : Date.parse(String(b.unlock_at));
    if (!Number.isFinite(v) || v <= 0) return res.status(400).json({ code: 400, msg: '解锁时间格式不对，请用日期时间选择器选年月日时分' });
    unlockAt = Math.floor(v); unlockMode = 'timed';
  }
  if (unlockMode === 'immediate') unlockAt = Date.now();
  if (unlockMode === 'timed' && !unlockAt) unlockAt = defaultUnlockAt();
  const skin = SKINS.includes(b.skin) ? b.skin : (t.skin || 'classic');
  const bg = BGS.includes(b.bg) ? b.bg : (t.bg || 'aurora');
  const music = MUSICS.includes(b.music) ? b.music : (t.music || 'jingle');
  let customStyle = {}; try { customStyle = JSON.parse(t.custom_style || '{}') || {}; } catch {}
  if (b.custom_style && typeof b.custom_style === 'object') {
    const hex = v => /^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : undefined;
    customStyle = { accent: hex(b.custom_style.accent) || customStyle.accent || '#e8b44a', ring: hex(b.custom_style.ring) || customStyle.ring || '#d97706', snow: b.custom_style.snow !== false, sign: clean(b.custom_style.sign, 12) };
  }
  db.prepare('UPDATE xmas_trees SET title=?,greeting=?,theme=?,festival=?,is_public=?,unlock_at=?,unlock_mode=?,skin=?,bg=?,music=?,custom_style=?,updated_at=? WHERE id=?')
    .run(title, greeting, theme, festival, isPublic, unlockAt, unlockMode, skin, bg, music, JSON.stringify(customStyle), Date.now(), t.id);
  res.json({ code: 0, data: { tree: treeView(db.prepare('SELECT * FROM xmas_trees WHERE id=?').get(t.id), req.userId) } });
});
userRouter.post('/mine/seen', gate, auth, (req, res) => {
  db.prepare('UPDATE xmas_trees SET last_seen_at=? WHERE owner_id=?').run(Date.now(), req.userId);
  res.json({ code: 0, data: { ok: true } });
});

function treeByCode(code) {
  return db.prepare('SELECT * FROM xmas_trees WHERE code=?').get(clean(code, 12).toUpperCase());
}
userRouter.get('/by-code/:code', gate, (req, res) => {
  const t = treeByCode(req.params.code);
  if (!t) return res.status(404).json({ code: 404, msg: '这棵圣诞树不存在，检查一下邀请码' });
  const uid = optionalUser(req);
  if (!t.is_public && uid !== t.owner_id && !req.query.code_ok) {
    // 私密树凭邀请码/链接仍可看（链接即通行证），大厅不展示
  }
  db.prepare('UPDATE xmas_trees SET views=views+1 WHERE id=?').run(t.id);
  const rows = db.prepare(`SELECT * FROM xmas_messages WHERE tree_id=? AND status='visible'
    AND (expires_at=0 OR expires_at>?) ORDER BY id DESC LIMIT 100`).all(t.id, Date.now());
  let isFriend = false;
  if (uid && uid !== t.owner_id) isFriend = !!db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(uid, t.owner_id);
  res.json({ code: 0, data: { tree: treeView(db.prepare('SELECT * FROM xmas_trees WHERE id=?').get(t.id), uid), messages: rows.map(m => msgView(m, uid, t.owner_id, t)), is_friend: isFriend, logged_in: !!uid } });
});

userRouter.post('/by-code/:code/messages', gate, (req, res) => {
  const t = treeByCode(req.params.code);
  if (!t) return res.status(404).json({ code: 404, msg: '这棵圣诞树不存在' });
  const c = cfg();
  const uid = optionalUser(req);
  const b = req.body || {};
  /* 先校验内容与保留昵称、后验验证码：昵称被拦时不烧掉一次性验证码，
     用户改个昵称就能用原验证码重发，不用重新算一遍。 */
  const content = pubText(req, res, b.content, 200, '祝福', 'tree_message');
  if (content === null) return;
  if (!content) return res.status(400).json({ code: 400, msg: '祝福不能为空' });
  const anon = b.anon ? 1 : 0;
  let nickname = '';
  if (!anon) { nickname = pubText(req, res, b.nickname, 20, '昵称', 'tree_nickname'); if (nickname === null) return; } // 匿名不存昵称，杜绝任何展示路径漏出
  if (uid && !anon && !nickname) {
    const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid);
    nickname = u ? u.username : '';
  }
  if (!anon && !nickname) nickname = '路人';
  if (!anon && reservedNicknameHit(nickname, uid, t.owner_id)) {
    return res.status(400).json({ code: 400, msg: RESERVED_NICK_MSG, error_code: 'RESERVED_NICKNAME' });
  }
  if (!uid) {
    if (!c.guest_enabled) return res.status(403).json({ code: 403, msg: '未登录留言已关闭，请登录后再留言' });
    if (!checkCaptcha(b.captcha_id, b.captcha_answer)) return res.status(400).json({ code: 400, msg: '验证码不正确，请刷新重试', need_captcha: true });
    if (!rateOk('guest:' + req.ip, 6, 10 * 60000)) return res.status(429).json({ code: 429, msg: '留言太频繁了，歇一会儿再来' });
  } else {
    if (!rateOk('user:' + uid, 30, 10 * 60000)) return res.status(429).json({ code: 429, msg: '留言太频繁了，歇一会儿再来' });
    if (!rateOk('ip:' + req.ip, 60, 10 * 60000)) return res.status(429).json({ code: 429, msg: '留言太频繁了，歇一会儿再来' });
  }
  const extra = c.extra_words.split(/[,，\n]/).map(s => s.trim()).filter(Boolean);
  if (hitSensitive(content + nickname, { userId: uid, scene: 'tree' }) || extra.some(w => content.includes(w) || nickname.includes(w))) {
    return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  }
  const blocked = db.prepare('SELECT id FROM xmas_blocks WHERE owner_id=? AND ((blocked_user_id<>0 AND blocked_user_id=?) OR (blocked_ip<>\'\' AND blocked_ip=?))')
    .get(t.owner_id, uid || -1, String(req.ip || ''));
  if (blocked && uid !== t.owner_id) return res.status(403).json({ code: 403, msg: '你已被树主拉黑，不能在这棵树上留言' });
  const now = Date.now();
  let mediaId = Number(b.mediaId || b.media_id) || 0;
  if (mediaId) {
    if (!uid) return res.status(403).json({ code: 403, msg: '登录后才能挂照片/视频/音乐挂件' });
    const mr = db.prepare('SELECT * FROM tree_media WHERE id=?').get(mediaId);
    if (!mr || mr.owner_id !== uid) return res.status(400).json({ code: 400, msg: '挂件不存在或不是你的' });
    if (mr.status === 'reject') return res.status(400).json({ code: 400, msg: '这个挂件没通过审核，换一个吧' });
  }
  let revealAt = Number(b.revealAt || b.reveal_at) || 0;
  if (revealAt && revealAt <= now) revealAt = 0;
  if (revealAt > now + 366 * 86400000) return res.status(400).json({ code: 400, msg: '定时挂上时间太远了，最多一年内' });
  const expires = c.expire_days > 0 ? now + Math.floor(c.expire_days * 86400000) : 0;
  const ornament = ORN_KEYS.includes(b.ornament) ? b.ornament : 'cat';
  const posY = 16 + Math.random() * 62;
  const half = 8 + (posY / 100) * 34;
  const posX = 50 + (Math.random() * 2 - 1) * half;
  const info = db.prepare(`INSERT INTO xmas_messages(tree_id,from_user_id,nickname,anon,content,ip,device,created_at,expires_at,ornament,pos_x,pos_y,media_id,reveal_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(t.id, uid || 0, nickname, anon, content, String(req.ip || ''), clean(b.device, 80), now, expires, ornament, Math.round(posX * 10) / 10, Math.round(posY * 10) / 10, mediaId, revealAt);
  const checkin = uid ? doCheckin(uid) : null;
  const m = db.prepare('SELECT * FROM xmas_messages WHERE id=?').get(Number(info.lastInsertRowid));
  if (uid !== t.owner_id) {
    notifyOwner(t.owner_id, '圣诞树新祝福', (anon ? '匿名朋友' : nickname + (uid ? '' : '（游客）')) + ' 在你的圣诞树上挂了祝福' +
      (isLocked(t) ? '，拆开时间到了就能看。' : '：' + content.slice(0, 60)));
  }
  res.json({ code: 0, data: { message: msgView(m, uid, t.owner_id, t), checkin } });
});

userRouter.post('/messages/:id/like', gate, (req, res) => {
  const m = db.prepare("SELECT * FROM xmas_messages WHERE id=? AND status='visible'").get(+req.params.id);
  if (!m) return res.status(404).json({ code: 404, msg: '留言不存在' });
  const uid = optionalUser(req);
  const key = likerKey(uid, req.ip);
  /* 幂等：同人（登录 uid / 游客 IP）对同一条留言只计一次，重复点/脚本重放
     直接回当前计数 + already，不再 +1，也不吃限频额度。 */
  if (db.prepare('SELECT id FROM xmas_likes WHERE msg_id=? AND liker_key=?').get(m.id, key)) {
    return res.json({ code: 0, data: { likes: m.likes || 0, already: true } });
  }
  if (!rateOk('like-ip:' + req.ip, 30, 60000) || (uid && !rateOk('like-user:' + uid, 30, 60000))) {
    return res.status(429).json({ code: 429, msg: '点太快了，歇一会儿再赞' });
  }
  const ins = db.prepare('INSERT OR IGNORE INTO xmas_likes(msg_id,user_id,ip,liker_key,created_at) VALUES (?,?,?,?,?)')
    .run(m.id, uid || 0, String(req.ip || ''), key, Date.now());
  if (!Number(ins.changes)) {
    const cur = db.prepare('SELECT likes FROM xmas_messages WHERE id=?').get(m.id);
    return res.json({ code: 0, data: { likes: cur ? cur.likes || 0 : 0, already: true } });
  }
  db.prepare('UPDATE xmas_messages SET likes=likes+1 WHERE id=?').run(m.id);
  const cur = db.prepare('SELECT likes FROM xmas_messages WHERE id=?').get(m.id);
  res.json({ code: 0, data: { likes: cur ? cur.likes || 0 : (m.likes || 0) + 1, already: false } });
});
userRouter.post('/messages/:id/reply', gate, auth, (req, res) => {
  const m = db.prepare('SELECT m.*,t.owner_id FROM xmas_messages m JOIN xmas_trees t ON t.id=m.tree_id WHERE m.id=?').get(+req.params.id);
  if (!m) return res.status(404).json({ code: 404, msg: '留言不存在' });
  if (m.owner_id !== req.userId) return res.status(403).json({ code: 403, msg: '只有树主能回复自己树上的留言' });
  const reply = pubText(req, res, (req.body || {}).reply, 200, '回复', 'tree_reply');
  if (reply === null) return;
  if (!reply) return res.status(400).json({ code: 400, msg: '回复不能为空' });
  if (hitSensitive(reply, { userId: req.userId, scene: 'tree' })) return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  db.prepare('UPDATE xmas_messages SET reply=?,replied_at=? WHERE id=?').run(reply, Date.now(), m.id);
  if (m.from_user_id && m.from_user_id !== req.userId) notifyOwner(m.from_user_id, '圣诞树回复', '树主回复了你的祝福：' + reply.slice(0, 60));
  res.json({ code: 0, data: { ok: true } });
});
userRouter.delete('/messages/:id', gate, auth, (req, res) => {
  const m = db.prepare('SELECT m.*,t.owner_id FROM xmas_messages m JOIN xmas_trees t ON t.id=m.tree_id WHERE m.id=?').get(+req.params.id);
  if (!m) return res.status(404).json({ code: 404, msg: '留言不存在' });
  /* 树主 / 留言者本人 / 站长·管理员（前台巡查直接删，不必切后台；后台入口另见 adminRouter） */
  const staff = isTreeStaff(req.userId);
  if (m.owner_id !== req.userId && m.from_user_id !== req.userId && !staff) return res.status(403).json({ code: 403, msg: '无权删除这条留言' });
  db.prepare("UPDATE xmas_messages SET status='deleted' WHERE id=?").run(m.id);
  if (staff && m.owner_id !== req.userId && m.from_user_id !== req.userId) {
    try { require('../utils/admin-log').writeLog(req.userId, 'tree1238_msg_delete', 'xmas_message', m.id, { content: String(m.content).slice(0, 80), via: 'front' }, req.ip || ''); } catch {}
  }
  res.json({ code: 0, data: { ok: true } });
});
userRouter.post('/block', gate, auth, (req, res) => {
  const b = req.body || {};
  let targetId = Number(b.user_id) || 0, targetIp = '';
  if (b.message_id) {
    const m = db.prepare('SELECT m.*,t.owner_id FROM xmas_messages m JOIN xmas_trees t ON t.id=m.tree_id WHERE m.id=?').get(+b.message_id);
    if (!m || m.owner_id !== req.userId) return res.status(403).json({ code: 403, msg: '只能拉黑自己树上的留言者' });
    targetId = m.from_user_id || 0; targetIp = m.ip || '';
  }
  if (!targetId && !targetIp) return res.status(400).json({ code: 400, msg: '缺少拉黑对象' });
  if (targetId === req.userId) return res.status(400).json({ code: 400, msg: '不能拉黑自己' });
  try { db.prepare('INSERT INTO xmas_blocks(owner_id,blocked_user_id,blocked_ip,created_at) VALUES (?,?,?,?)').run(req.userId, targetId, targetId ? '' : targetIp, Date.now()); } catch {}
  res.json({ code: 0, data: { ok: true } });
});
userRouter.post('/unblock', gate, auth, (req, res) => {
  db.prepare('DELETE FROM xmas_blocks WHERE owner_id=? AND blocked_user_id=?').run(req.userId, Number((req.body || {}).user_id) || 0);
  res.json({ code: 0, data: { ok: true } });
});
/* 联系树主：走现有好友验证流程 */
userRouter.post('/by-code/:code/contact', gate, auth, (req, res) => {
  const t = treeByCode(req.params.code);
  if (!t) return res.status(404).json({ code: 404, msg: '这棵圣诞树不存在' });
  const toId = t.owner_id;
  if (toId === req.userId) return res.status(400).json({ code: 400, msg: '这是你自己的树' });
  if (db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, toId)) {
    return res.json({ code: 0, data: { status: 'friend', owner_id: toId } });
  }
  const target = db.prepare('SELECT id,add_friend_mode,is_ai FROM users WHERE id=?').get(toId);
  if (!target) return res.status(404).json({ code: 404, msg: '树主账号不存在' });
  if (target.add_friend_mode === 'none') return res.status(403).json({ code: 403, msg: '树主已关闭好友申请' });
  if (db.prepare('SELECT id FROM blocked WHERE user_id=? AND blocked_id=?').get(toId, req.userId)) return res.status(403).json({ code: 403, msg: '对方已将你拉黑' });
  if (db.prepare("SELECT id FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").get(req.userId, toId)) {
    return res.json({ code: 0, data: { status: 'pending', owner_id: toId } });
  }
  let message = pubText(req, res, (req.body || {}).message, 100, '好友申请留言', 'tree_contact');
  if (message === null) return;
  message = message || '我在你的圣诞树上挂了祝福，想加你好友';
  if (target.add_friend_mode === 'direct') {
    db.prepare("INSERT INTO friend_requests(from_id,to_id,message,status,created_at) VALUES (?,?,?,'accepted',?)").run(req.userId, toId, message, Date.now());
    const gMe = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(req.userId);
    const gTa = db.prepare('SELECT id FROM friend_groups WHERE user_id=? ORDER BY id LIMIT 1').get(toId);
    db.prepare('INSERT OR IGNORE INTO friends(user_id,friend_id,group_id,created_at) VALUES (?,?,?,?)').run(req.userId, toId, gMe ? gMe.id : null, Date.now());
    db.prepare('INSERT OR IGNORE INTO friends(user_id,friend_id,group_id,created_at) VALUES (?,?,?,?)').run(toId, req.userId, gTa ? gTa.id : null, Date.now());
    return res.json({ code: 0, data: { status: 'friend', direct: true, owner_id: toId } });
  }
  db.prepare("INSERT INTO friend_requests(from_id,to_id,message,status,created_at) VALUES (?,?,?,'pending',?)").run(req.userId, toId, message, Date.now());
  notifyOwner(toId, '圣诞树好友申请', '有人通过你的圣诞树想加你好友，去好友申请里看看吧。');
  res.json({ code: 0, data: { status: 'pending', owner_id: toId } });
});
/* v1.23.9 荣耀墙/热门文案/跨年留言墙/海报数据 */
userRouter.get('/glory', gate, (req, res) => {
  const uid = optionalUser(req); const now = Date.now();
  const rows = db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM xmas_messages m WHERE m.tree_id=t.id AND m.status='visible' AND (m.expires_at=0 OR m.expires_at>${now})) mc,
    (SELECT COUNT(*) FROM xmas_messages m WHERE m.tree_id=t.id AND m.status='visible' AND m.media_id>0) oc,
    (SELECT COALESCE(SUM(likes),0) FROM xmas_messages m WHERE m.tree_id=t.id AND m.status='visible') lc
    FROM xmas_trees t WHERE t.is_public=1 ORDER BY (mc+oc) DESC, lc DESC, t.views DESC LIMIT 30`).all();
  res.json({ code: 0, data: { list: rows.map((t, i) => ({ rank: i + 1, ...treeView(t, uid) })) } });
});
userRouter.get('/copywriting', gate, (req, res) => res.json({ code: 0, data: { list: COPYWRITING } }));
userRouter.get('/wall', gate, (req, res) => {
  const uid = optionalUser(req);
  const rows = db.prepare("SELECT * FROM xmas_wall WHERE status='visible' AND (expires_at=0 OR expires_at>?) ORDER BY id DESC LIMIT 80").all(Date.now());
  res.json({ code: 0, data: { list: rows.map(m => {
    let media = null;
    if (m.media_id) { const r = db.prepare('SELECT * FROM tree_media WHERE id=?').get(m.media_id); if (r && (r.status === 'ok' || r.owner_id === uid)) media = mediaView(r, r.status === 'ok' ? 'p' : 'o'); }
    return { id: m.id, user_id: m.user_id, nickname: m.anon ? '匿名' : (m.nickname || '路人'), anon: !!m.anon, is_guest: !m.user_id, guest: !m.user_id, sender_badge: !m.user_id ? '游客' : '', content: m.content, likes: m.likes || 0, created_at: m.created_at, media_id: m.media_id || 0, media, can_delete: !!uid && (uid === m.user_id || isTreeStaff(uid)) };
  }) } });
});
userRouter.post('/wall', gate, (req, res) => {
  const c = cfg(); const uid = optionalUser(req); const b = req.body || {};
  const content = pubText(req, res, b.content, 200, '留言', 'tree_wall');
  if (content === null) return;
  if (!content) return res.status(400).json({ code: 400, msg: '留言不能为空' });
  const anon = b.anon ? 1 : 0;
  let nickname = '';
  if (!anon) { nickname = pubText(req, res, b.nickname, 20, '昵称', 'tree_wall_nickname'); if (nickname === null) return; }
  if (uid && !anon && !nickname) { const u = db.prepare('SELECT username FROM users WHERE id=?').get(uid); nickname = u ? u.username : ''; }
  if (!anon && !nickname) nickname = '路人';
  if (!anon && reservedNicknameHit(nickname, uid, 0)) {
    return res.status(400).json({ code: 400, msg: RESERVED_NICK_MSG, error_code: 'RESERVED_NICKNAME' });
  }
  if (!uid) {
    if (!c.guest_enabled) return res.status(403).json({ code: 403, msg: '未登录留言已关闭' });
    if (!checkCaptcha(b.captcha_id, b.captcha_answer)) return res.status(400).json({ code: 400, msg: '验证码不正确', need_captcha: true });
    if (!rateOk('wall-guest:' + req.ip, 6, 10 * 60000)) return res.status(429).json({ code: 429, msg: '留言太频繁了' });
  } else if (!rateOk('wall-user:' + uid, 30, 10 * 60000)) return res.status(429).json({ code: 429, msg: '留言太频繁了' });
  const extra = c.extra_words.split(/[,，\n]/).map(x => x.trim()).filter(Boolean);
  if (hitSensitive(content + nickname, { userId: uid, scene: 'tree' }) || extra.some(w => content.includes(w) || nickname.includes(w)))
    return res.status(400).json({ code: 'VIOLATION_WORD', msg: require('../utils/words').violationNotice() });
  let mediaId = Number(b.mediaId || b.media_id) || 0;
  if (mediaId) {
    if (!uid) return res.status(403).json({ code: 403, msg: '登录后才能带图留言' });
    const mr = db.prepare('SELECT * FROM tree_media WHERE id=?').get(mediaId);
    if (!mr || mr.owner_id !== uid || mr.status === 'reject') return res.status(400).json({ code: 400, msg: '挂件不存在或不是你的' });
  }
  const now = Date.now();
  const info = db.prepare('INSERT INTO xmas_wall(user_id,nickname,anon,content,ip,created_at,expires_at,media_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid || 0, nickname, anon, content, String(req.ip || ''), now, c.expire_days > 0 ? now + Math.floor(c.expire_days * 86400000) : 0, mediaId);
  res.json({ code: 0, data: { id: Number(info.lastInsertRowid), nickname: anon ? '匿名' : nickname, anon: !!anon, is_guest: !uid, guest: !uid, sender_badge: !uid ? '游客' : '', content, likes: 0, created_at: now, media_id: mediaId } });
});
userRouter.post('/wall/:id/like', gate, (req, res) => {
  const w = db.prepare("SELECT * FROM xmas_wall WHERE id=? AND status='visible'").get(+req.params.id);
  if (!w) return res.status(404).json({ code: 404, msg: '留言不存在' });
  const uid = optionalUser(req);
  const key = likerKey(uid, req.ip);
  /* 跨年墙同口径幂等（旧版无记录直接 +1，脚本可无限刷爆） */
  if (db.prepare('SELECT id FROM xmas_wall_likes WHERE wall_id=? AND liker_key=?').get(w.id, key)) {
    return res.json({ code: 0, data: { likes: w.likes || 0, already: true } });
  }
  if (!rateOk('wall-like-ip:' + req.ip, 30, 60000) || (uid && !rateOk('wall-like-user:' + uid, 30, 60000))) {
    return res.status(429).json({ code: 429, msg: '点太快了，歇一会儿再赞' });
  }
  const ins = db.prepare('INSERT OR IGNORE INTO xmas_wall_likes(wall_id,user_id,ip,liker_key,created_at) VALUES (?,?,?,?,?)')
    .run(w.id, uid || 0, String(req.ip || ''), key, Date.now());
  if (!Number(ins.changes)) {
    const cur = db.prepare('SELECT likes FROM xmas_wall WHERE id=?').get(w.id);
    return res.json({ code: 0, data: { likes: cur ? cur.likes || 0 : 0, already: true } });
  }
  db.prepare('UPDATE xmas_wall SET likes=likes+1 WHERE id=?').run(w.id);
  const cur = db.prepare('SELECT likes FROM xmas_wall WHERE id=?').get(w.id);
  res.json({ code: 0, data: { likes: cur ? cur.likes || 0 : (w.likes || 0) + 1, already: false } });
});
/* 跨年墙删除：留言作者本人或站长/管理员（前台入口见 tree1238.js 墙列表删除按钮） */
userRouter.delete('/wall/:id', gate, auth, (req, res) => {
  const w = db.prepare('SELECT * FROM xmas_wall WHERE id=?').get(+req.params.id);
  if (!w) return res.status(404).json({ code: 404, msg: '留言不存在' });
  const staff = isTreeStaff(req.userId);
  if (w.user_id !== req.userId && !staff) return res.status(403).json({ code: 403, msg: '无权删除这条留言' });
  db.prepare("UPDATE xmas_wall SET status='deleted' WHERE id=?").run(w.id);
  if (staff && w.user_id !== req.userId) {
    try { require('../utils/admin-log').writeLog(req.userId, 'tree1238_wall_delete', 'xmas_wall', w.id, { content: String(w.content).slice(0, 80), via: 'front' }, req.ip || ''); } catch {}
  }
  res.json({ code: 0, data: { ok: true } });
});
userRouter.get('/poster/:code', gate, (req, res) => {
  const t = treeByCode(req.params.code);
  if (!t) return res.status(404).json({ code: 404, msg: '这棵圣诞树不存在' });
  const v = treeView(t, optionalUser(req));
  res.json({ code: 0, data: { title: v.title, owner_name: v.owner_name, code: v.code, share_path: v.share_path,
    msg_count: v.msg_count, unlock_at: v.unlock_at, unlock_mode: v.unlock_mode, locked: v.locked,
    festival: v.festival, theme: v.theme, skin: v.skin, bg: v.bg } });
});
/* ===== v1.23.30 多媒体挂件三接口：upload / quota+list / 挂载定时（messages 带 mediaId+revealAt） ===== */
function sniffKind(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return { kind: 'img', ext: '.jpg', mime: 'image/jpeg' };
  if (buf.toString('hex', 0, 8) === '89504e470d0a1a0a') return { kind: 'img', ext: '.png', mime: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { kind: 'img', ext: '.webp', mime: 'image/webp' };
  if (buf.toString('ascii', 0, 6).startsWith('GIF8')) return { kind: 'img', ext: '.gif', mime: 'image/gif' };
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (/M4A|mp42|isom|avc1|mp41/.test(brand) && /M4A/.test(brand)) return { kind: 'audio', ext: '.m4a', mime: 'audio/mp4' };
    return { kind: 'video', ext: '.mp4', mime: 'video/mp4' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: 'video', ext: '.webm', mime: 'video/webm' };
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { kind: 'audio', ext: '.mp3', mime: 'audio/mpeg' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return { kind: 'audio', ext: '.wav', mime: 'audio/wav' };
  if(buf.toString('ascii',0,4)==='OggS')return{kind:'audio',ext:'.ogg',mime:'audio/ogg'}; if(buf.toString('ascii',0,4)==='fLaC')return{kind:'audio',ext:'.flac',mime:'audio/flac'}; if(buf.toString('ascii',0,3)==='MAC')return{kind:'audio',ext:'.ape',mime:'audio/x-ape'}; if(buf.toString('ascii',0,4)==='FORM')return{kind:'audio',ext:'.aiff',mime:'audio/aiff'}; if(buf[0]===0x30&&buf[1]===0x26)return{kind:'audio',ext:'.wma',mime:'audio/x-ms-wma'}; /* v1.23.41 全格式原声 */
  return null;
}
function runFfmpeg(args, timeoutMs) {
  return new Promise(resolve => {
    execFile('ffmpeg', args, { timeout: timeoutMs || 45000 }, err => resolve(!err));
  });
}
function probeDuration(file) {
  return new Promise(resolve => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 8000 }, (err, out) => {
      const v = parseFloat(String(out || '').trim());
      resolve(err || !Number.isFinite(v) ? 0 : v);
    });
  });
}
/* fix1288 大文件改磁盘流式存储：旧版 memoryStorage 1GB 进内存，2G 服务器并发上传即 OOM */
const TREE_TMP_DIR = path.join(TREE_MEDIA_DIR, 'tmp'); try { fs.mkdirSync(TREE_TMP_DIR, { recursive: true }); } catch {}
const treeMediaUpload = multer({ storage: multer.diskStorage({ destination: (req, file, cb) => cb(null, TREE_TMP_DIR),
  filename: (req, file, cb) => cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex') + '.tmp') }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 1, fields: 10, fieldSize: 512 * 1024 } }).single('file');
userRouter.post('/media/upload', gate, auth, (req, res) => {
  if (!rateOk('tree-media:' + req.userId, 30, 10 * 60000)) return res.status(429).json({ code: 429, msg: '上传太频繁了，歇一会儿' });
  treeMediaUpload(req, res, async err => {
    if (err) return res.status(400).json({ code: 400, msg: err.code === 'LIMIT_FILE_SIZE' ? '文件太大了：图片/视频最多 10MB' : '上传失败，请重新选择文件' });
    try {
      if (!req.file || !req.file.size) return res.status(400).json({ code: 400, msg: '没有收到文件' });
      const dropTmp = () => { try { fs.unlinkSync(req.file.path); } catch {} };
      const head = Buffer.alloc(64); { const fd = fs.openSync(req.file.path, 'r'); fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd); }
      const sniff = sniffKind(head);
      if (!sniff) { dropTmp(); return res.status(400).json({ code: 400, msg: '文件格式不对，只支持图片、视频、音乐（按文件头校验）' }); }
      const kind = sniff.kind;
      const want = String((req.body || {}).kind || '');
      if (want && want !== kind) { dropTmp(); return res.status(400).json({ code: 400, msg: '文件类型和选择的不一致' }); }
      if (req.file.size > MEDIA_LIMIT[kind].bytes) { dropTmp(); return res.status(400).json({ code: 400, msg: '文件最多 10MB' }); }
      if (mediaUsed(req.userId, kind) >= mediaQuotaMax(kind)) { dropTmp(); return res.status(400).json({ code: 400, msg: '配额用完了：' + ({ img: '图片', video: '视频', audio: '音乐' }[kind]) + '最多 ' + mediaQuotaMax(kind) + ' 个，先删旧的', quota: quotaView(req.userId) }); }
      fs.mkdirSync(TREE_MEDIA_DIR, { recursive: true });
      const base = Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex');
      const srcName = base + '-src' + sniff.ext;
      const srcPath = path.join(TREE_MEDIA_DIR, srcName);
      fs.renameSync(req.file.path, srcPath);
      let duration = Math.max(0, Number((req.body || {}).duration) || 0);
      if (kind !== 'img') {
        const probed = await probeDuration(srcPath);
        if (probed > 0) duration = probed;
        if (duration > MEDIA_LIMIT[kind].sec + 0.5) {
          try { fs.unlinkSync(srcPath); } catch {}
          return res.status(400).json({ code: 400, msg: '视频 ' + duration.toFixed(1) + ' 秒，最多 15 秒' });
        }
      }
      let fileName = srcName, mime = sniff.mime, transcode = 'original';
      let width = Math.max(0, Math.floor(Number((req.body || {}).width) || 0));
      let height = Math.max(0, Math.floor(Number((req.body || {}).height) || 0));
      if (kind === 'img') {
        const out = base + '.webp';
        const ok = await runFfmpeg(['-y', '-loglevel', 'error', '-i', srcPath, '-vf', "scale=w='min(800,iw)':h='min(800,ih)':force_original_aspect_ratio=decrease", '-map_metadata', '-1', '-c:v', 'libwebp', '-quality', '82', path.join(TREE_MEDIA_DIR, out)], 20000);
        if (ok && fs.existsSync(path.join(TREE_MEDIA_DIR, out))) { fileName = out; mime = 'image/webp'; transcode = 'webp800_exif_stripped'; try { fs.unlinkSync(srcPath); } catch {} }
        else transcode = 'degraded_no_ffmpeg';
      } else if (kind === 'video') {
        const out = base + '.mp4';
        const ok = await runFfmpeg(['-y', '-loglevel', 'error', '-i', srcPath, '-vf', 'scale=-2:480', '-c:v', 'libx264', '-crf', '28', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', path.join(TREE_MEDIA_DIR, out)], 60000);
        if (ok && fs.existsSync(path.join(TREE_MEDIA_DIR, out))) { fileName = out; mime = 'video/mp4'; transcode = 'ffmpeg_480p'; try { fs.unlinkSync(srcPath); } catch {} }
        else transcode = 'degraded_no_ffmpeg_original_limited';
      } else if (kind === 'audio') { transcode='original_no_transcode'; /* v1.23.41 原汁原味高清原音频不转码不压缩 */ }
      let thumbName = '';
      if (kind === 'video') {
        const th = base + '-thumb.jpg';
        const ok = await runFfmpeg(['-y', '-loglevel', 'error', '-ss', '0.3', '-i', path.join(TREE_MEDIA_DIR, fileName), '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', path.join(TREE_MEDIA_DIR, th)], 15000);
        if (ok && fs.existsSync(path.join(TREE_MEDIA_DIR, th))) thumbName = th;
      }
      if (!thumbName && (req.body || {}).thumb) {
        try {
          const m = String(req.body.thumb).match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
          if (m) {
            const buf = Buffer.from(m[2], 'base64');
            if (buf.length > 0 && buf.length <= 300 * 1024 && sniffKind(buf) && sniffKind(buf).kind === 'img') {
              thumbName = base + '-thumb' + sniffKind(buf).ext;
              fs.writeFileSync(path.join(TREE_MEDIA_DIR, thumbName), buf);
            }
          }
        } catch {}
      }
      const finalPath = path.join(TREE_MEDIA_DIR, fileName);
      const size = fs.existsSync(finalPath) ? fs.statSync(finalPath).size : req.file.size;
      const info = db.prepare(`INSERT INTO tree_media(owner_id,kind,file_name,thumb_name,mime,orig_name,width,height,duration,size,status,transcode,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.userId, kind, fileName, thumbName, mime, clean((req.body || {}).name || req.file.originalname, 80), width, height, duration, size, kind === 'audio' ? 'ok' : 'pending', transcode, Date.now()); /* fix1269 用户音乐免审核直接可用 */
      const row = db.prepare('SELECT * FROM tree_media WHERE id=?').get(Number(info.lastInsertRowid));
      res.json({ code: 0, data: { ...mediaView(row, 'o'), quota: quotaView(req.userId), review_note: kind === 'audio' ? '音乐已上传，可直接播放使用' : '已提交审核，通过后朋友才能看到' } });
    } catch (e) {
      res.status(500).json({ code: 500, msg: '上传处理失败，请重试' });
    }
  });
});
userRouter.get('/media/quota', gate, auth, (req, res) => res.json({ code: 0, data: { quota: quotaView(req.userId) } }));
userRouter.get('/media/list', gate, auth, (req, res) => {
  const kind = ['img', 'video', 'audio'].includes(req.query.kind) ? req.query.kind : '';
  const rows = kind
    ? db.prepare('SELECT * FROM tree_media WHERE owner_id=? AND kind=? ORDER BY id DESC LIMIT 60').all(req.userId, kind)
    : db.prepare('SELECT * FROM tree_media WHERE owner_id=? ORDER BY id DESC LIMIT 80').all(req.userId);
  res.json({ code: 0, data: { list: rows.map(r => mediaView(r, 'o')), quota: quotaView(req.userId) } });
});
userRouter.delete('/media/:id', gate, auth, (req, res) => {
  const row = db.prepare('SELECT * FROM tree_media WHERE id=? AND owner_id=?').get(+req.params.id, req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '挂件不存在' });
  db.prepare('UPDATE xmas_messages SET media_id=0 WHERE media_id=?').run(row.id);
  db.prepare('UPDATE xmas_wall SET media_id=0 WHERE media_id=?').run(row.id);
  for (const f of [row.file_name, row.thumb_name]) if (f) try { fs.unlinkSync(path.join(TREE_MEDIA_DIR, path.basename(f))); } catch {}
  db.prepare('DELETE FROM tree_media WHERE id=?').run(row.id);
  res.json({ code: 0, data: { ok: true, quota: quotaView(req.userId) } });
});
userRouter.get('/media/file/:id', gate, (req, res) => {
  const row = db.prepare('SELECT * FROM tree_media WHERE id=?').get(+req.params.id);
  if (!row) return res.status(404).json({ code: 404, msg: '文件不存在' });
  const scope = verifyMediaToken(row.id, req.query.t);
  const uid = optionalUser(req);
  const ownerOk = uid && uid === row.owner_id;
  const publicOk = row.status === 'ok' && row.shared;
  if (!ownerOk && !publicOk && !scope) return res.status(404).json({ code: 404, msg: '文件不存在或还没通过审核' });
  if (row.status !== 'ok' && scope === 'p' && !ownerOk) return res.status(404).json({ code: 404, msg: '文件不存在或还没通过审核' });
  const name = req.query.thumb && row.thumb_name ? row.thumb_name : row.file_name;
  const fp = path.join(TREE_MEDIA_DIR, path.basename(name));
  if (!fs.existsSync(fp)) return res.status(404).json({ code: 404, msg: '文件不存在' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(req.query.thumb && row.thumb_name ? 'image/jpeg' : (row.mime || 'application/octet-stream'));
  res.sendFile(fp);
});
userRouter.post('/checkin', gate, auth, (req, res) => res.json({ code: 0, data: { checkin: doCheckin(req.userId) } }));
userRouter.post('/media/:id/share-kuaishuai', gate, auth, (req, res) => {
  const row = db.prepare('SELECT * FROM tree_media WHERE id=? AND owner_id=?').get(+req.params.id, req.userId);
  if (!row) return res.status(404).json({ code: 404, msg: '挂件不存在' });
  if (row.status !== 'ok') return res.status(400).json({ code: 400, msg: '审核通过后才能分享到快刷' });
  db.prepare('UPDATE tree_media SET shared=1 WHERE id=?').run(row.id);
  const url = '/api/tree1238/media/file/' + row.id;
  const content = clean((req.body || {}).content, 200) || '把圣诞树上的挂件分享给大家';
  let momentId = 0;
  try {
    const info = db.prepare("INSERT INTO moments(user_id,content,images,videos,visibility,created_at,channel,title,tags) VALUES (?,?,?,?, 'public',?,'kuaishuai','圣诞树挂件','圣诞树')")
      .run(req.userId, content, JSON.stringify(row.kind === 'img' ? [url] : []), JSON.stringify(row.kind === 'video' ? [url] : []), Date.now());
    momentId = Number(info.lastInsertRowid);
  } catch {
    try {
      const info = db.prepare("INSERT INTO moments(user_id,content,images,videos,visibility,created_at) VALUES (?,?,?,?, 'public',?)")
        .run(req.userId, content, JSON.stringify(row.kind === 'img' ? [url] : []), JSON.stringify(row.kind === 'video' ? [url] : []), Date.now());
      momentId = Number(info.lastInsertRowid);
    } catch {}
  }
  res.json({ code: 0, data: { ok: true, moment_id: momentId, url } });
});

userRouter.post('/claim-invite', gate, auth, (req, res) => {
  const b = req.body || {};
  const r = claimInvite(req.userId, b.code, b.device, req.ip);
  res.json({ code: 0, data: r });
});

/* 分享落地页 /tree/<code>：先预览体验再引导注册/下载，不强制下载 */
const pageRouter = express.Router();
pageRouter.get('/:code', (req, res) => {
  const code = clean(req.params.code, 12).toUpperCase();
  res.type('html').send(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>圣诞树祝福 · 小聊</title>
<link rel="stylesheet" href="/css/tree1238.css?v=1295"><link rel="stylesheet" href="/css/tree-media1260.css?v=1295"><link rel="stylesheet" href="/css/injected1293.css?v=1295"></head>
<body class="xt-standalone"><div id="xtRoot" data-code="${code.replace(/[^A-Z0-9]/g, '')}"></div>
<script src="/js/tree-media1260.js?v=1295"></script><script src="/js/tree1238.js?v=1295"></script>
<script src="/js/tree-standalone1294.js?v=1295"></script>
</body></html>`);
});

/* 后台「圣诞树活动」 */
const adminRouter = express.Router();
adminRouter.use(adminAuth, requirePerm('content')); /* fix1288 圣诞树后台须内容权限 */
adminRouter.get('/state', (req, res) => {
  const c = cfg(); const now = Date.now();
  const stats = {
    trees: db.prepare('SELECT COUNT(*) c FROM xmas_trees').get().c,
    messages: db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE status='visible'").get().c,
    messages_today: db.prepare("SELECT COUNT(*) c FROM xmas_messages WHERE created_at>=?").get(new Date().setHours(0, 0, 0, 0)).c,
    views: db.prepare('SELECT COALESCE(SUM(views),0) s FROM xmas_trees').get().s,
    media_pending: db.prepare("SELECT COUNT(*) c FROM tree_media WHERE status='pending'").get().c,
    media_total: db.prepare('SELECT COUNT(*) c FROM tree_media').get().c,
    invite_registers: db.prepare('SELECT COUNT(*) c FROM xmas_invite_rewards').get().c,
    reward_cents: db.prepare('SELECT COALESCE(SUM(inviter_cents+invitee_cents),0) s FROM xmas_invite_rewards').get().s,
  };
  stats.conversion = stats.views ? Math.round(stats.invite_registers / stats.views * 1000) / 10 : 0;
  const messages = db.prepare(`SELECT m.*,t.code,t.owner_id,u.username owner_name FROM xmas_messages m
    JOIN xmas_trees t ON t.id=m.tree_id LEFT JOIN users u ON u.id=t.owner_id
    ORDER BY m.id DESC LIMIT 100`).all()
    .map(m => ({ id: m.id, code: m.code, owner_name: m.owner_name || '', nickname: m.anon ? '匿名' : m.nickname, is_guest: !m.from_user_id, sender_badge: !m.from_user_id ? '游客' : '', content: m.content, ornament: m.ornament || 'cat', likes: m.likes, status: m.status, from_user_id: m.from_user_id, created_at: m.created_at, expires_at: m.expires_at }));
  const trees = db.prepare(`SELECT t.*,u.username owner_name FROM xmas_trees t LEFT JOIN users u ON u.id=t.owner_id ORDER BY t.id DESC LIMIT 50`).all()
    .map(t => ({ id: t.id, code: t.code, title: t.title, owner_name: t.owner_name || '', owner_id: t.owner_id, views: t.views, is_public: !!t.is_public, unlock_at: Number(t.unlock_at) || 0, unlock_mode: t.unlock_mode || 'timed', locked: isLocked(t), created_at: t.created_at }));
  const media = db.prepare(`SELECT m.*,u.username owner_name FROM tree_media m LEFT JOIN users u ON u.id=m.owner_id
    ORDER BY (m.status='pending') DESC, m.id DESC LIMIT 100`).all()
    .map(m => ({ ...mediaView(m, 'o'), owner_id: m.owner_id, owner_name: m.owner_name || '', orig_name: m.orig_name || '' }));
  /* 跨年墙留言同样进后台审核（原只有树留言，墙上违规留言后台删不掉） */
  const wall = db.prepare('SELECT * FROM xmas_wall ORDER BY id DESC LIMIT 100').all()
    .map(m => ({ id: m.id, nickname: m.anon ? '匿名' : m.nickname, is_guest: !m.user_id, sender_badge: !m.user_id ? '游客' : '', content: m.content, likes: m.likes, status: m.status, user_id: m.user_id, created_at: m.created_at, expires_at: m.expires_at }));
  stats.wall_messages = db.prepare("SELECT COUNT(*) c FROM xmas_wall WHERE status='visible'").get().c;
  res.json({ code: 0, data: { config: c, music: musicView(), music_options: media.filter(m=>m.kind==='audio'&&m.status==='ok'), stats, messages, wall, trees, media, aliyun: { configured: !!(settings.get('tree_media_aliyun_key') || process.env.TREE_MEDIA_ALIYUN_KEY), note: '阿里云内容安全每月2000次免费额度为配置位，未配置时后台人工审核，不虚报已接' } } });
});
adminRouter.post('/config', (req, res) => {
  const b = req.body || {};
  const map = {
    enabled: 'tree1238_enabled', guest_enabled: 'tree1238_guest_enabled', festival: 'tree1238_festival', entry_epoch: 'tree1238_entry_epoch',
    expire_days: 'tree1238_expire_days', reward_enabled: 'tree1238_reward_enabled',
    reward_inviter_cents: 'tree1238_reward_inviter_cents', reward_invitee_cents: 'tree1238_reward_invitee_cents',
    reward_daily_cap: 'tree1238_reward_daily_cap', extra_words: 'tree1238_extra_words',
    media_quota_img: 'tree_media_quota_img', media_quota_video: 'tree_media_quota_video', media_quota_audio: 'tree_media_quota_audio',
    music_enabled: 'tree_music_enabled', music_track: 'tree_music_track', music_custom_id: 'tree_music_custom_id', music_custom_name: 'tree_music_custom_name',
  };
  for (const [k, sk] of Object.entries(map)) {
    if (b[k] === undefined) continue;
    let v = b[k];
    if (k === 'festival') v = v === 'newyear' ? 'newyear' : 'christmas';
    else if (k === 'extra_words') v = clean(v, 2000);
    else if (['enabled', 'guest_enabled', 'reward_enabled', 'music_enabled'].includes(k)) v = v ? '1' : '0';
    else if (k === 'music_track') v = ['jingle','silent','wish','lastchristmas','custom','off'].includes(v) ? v : 'jingle';
    else if (k === 'music_custom_name') v = clean(v, 80);
    else v = String(Math.max(0, Number(v) || 0));
    settings.set(sk, String(v));
  }
  try { require('../utils/admin-log').writeLog(req.admin && req.admin.id, 'tree1238_config', 'tree', 0, b, req.ip || ''); } catch {}
  res.json({ code: 0, data: { config: cfg() } });
});
adminRouter.post('/messages/:id/:action', (req, res) => {
  const m = db.prepare('SELECT * FROM xmas_messages WHERE id=?').get(+req.params.id);
  if (!m) return res.status(404).json({ code: 404, msg: '留言不存在' });
  const action = req.params.action;
  if (action === 'delete') db.prepare("UPDATE xmas_messages SET status='deleted' WHERE id=?").run(m.id);
  else if (action === 'hide') db.prepare("UPDATE xmas_messages SET status='hidden' WHERE id=?").run(m.id);
  else if (action === 'restore') db.prepare("UPDATE xmas_messages SET status='visible' WHERE id=?").run(m.id);
  else return res.status(400).json({ code: 400, msg: 'action 只能 delete/hide/restore' });
  try { require('../utils/admin-log').writeLog(req.admin && req.admin.id, 'tree1238_msg_' + action, 'xmas_message', m.id, { content: String(m.content).slice(0, 80) }, req.ip || ''); } catch {}
  res.json({ code: 0, data: { ok: true, id: m.id, status: action === 'delete' ? 'deleted' : action === 'hide' ? 'hidden' : 'visible' } });
});
/* 后台跨年墙留言删除/隐藏/恢复：站长与管理员（adminAuth 已校验后台令牌+管理员身份） */
adminRouter.post('/wall/:id/:action', (req, res) => {
  const w = db.prepare('SELECT * FROM xmas_wall WHERE id=?').get(+req.params.id);
  if (!w) return res.status(404).json({ code: 404, msg: '留言不存在' });
  const action = req.params.action;
  if (action === 'delete') db.prepare("UPDATE xmas_wall SET status='deleted' WHERE id=?").run(w.id);
  else if (action === 'hide') db.prepare("UPDATE xmas_wall SET status='hidden' WHERE id=?").run(w.id);
  else if (action === 'restore') db.prepare("UPDATE xmas_wall SET status='visible' WHERE id=?").run(w.id);
  else return res.status(400).json({ code: 400, msg: 'action 只能 delete/hide/restore' });
  try { require('../utils/admin-log').writeLog(req.admin && req.admin.id, 'tree1238_wall_' + action, 'xmas_wall', w.id, { content: String(w.content).slice(0, 80) }, req.ip || ''); } catch {}
  res.json({ code: 0, data: { ok: true, id: w.id, status: action === 'delete' ? 'deleted' : action === 'hide' ? 'hidden' : 'visible' } });
});
adminRouter.post('/media/:id/:action', (req, res) => {
  const row = db.prepare('SELECT * FROM tree_media WHERE id=?').get(+req.params.id);
  if (!row) return res.status(404).json({ code: 404, msg: '挂件不存在' });
  const action = req.params.action;
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ code: 400, msg: 'action 只能 approve/reject' });
  const status = action === 'approve' ? 'ok' : 'reject';
  db.prepare('UPDATE tree_media SET status=?,reviewed_at=?,reviewer=? WHERE id=?').run(status, Date.now(), String((req.admin && (req.admin.username || req.admin.id)) || 'admin'), row.id);
  try { require('../utils/admin-log').writeLog(req.admin && req.admin.id, 'tree_media_' + action, 'tree_media', row.id, { kind: row.kind }, req.ip || ''); } catch {}
  notifyOwner(row.owner_id, '圣诞树挂件审核', action === 'approve' ? '你的挂件审核通过，朋友能看到啦。' : '你的挂件没通过审核，换一张再试。');
  res.json({ code: 0, data: { ok: true, status } });
});
adminRouter.post('/media-batch-approve', (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(Number).filter(Boolean).slice(0, 100) : [];
  let n = 0;
  for (const id of ids) n += Number(db.prepare("UPDATE tree_media SET status='ok',reviewed_at=? WHERE id=? AND status='pending'").run(Date.now(), id).changes || 0);
  res.json({ code: 0, data: { ok: true, approved: n } });
});
adminRouter.post('/music/upload', (req, res) => {
  treeMediaUpload(req, res, async err => {
    if (err) return res.status(400).json({ code: 400, msg: '音乐上传失败，请重新选择' });
    try {
      if (!req.file || !req.file.size) return res.status(400).json({ code: 400, msg: '没有收到音乐文件' });
      const sniff = sniffKind(req.file.buffer);
      if (!sniff || sniff.kind !== 'audio') return res.status(400).json({ code: 400, msg: '只支持音乐文件（按文件头校验）' });
            fs.mkdirSync(TREE_MEDIA_DIR, { recursive: true });
      const base = Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex');
      const fileName = base + sniff.ext; const fp = path.join(TREE_MEDIA_DIR, fileName);
      fs.writeFileSync(fp, req.file.buffer);
      let duration = Math.max(0, Number((req.body || {}).duration) || 0);
      const probed = await probeDuration(fp); if (probed > 0) duration = probed;
            const name = clean((req.body || {}).name || req.file.originalname, 80) || '自定义音乐';
      const info = db.prepare(`INSERT INTO tree_media(owner_id,kind,file_name,mime,orig_name,duration,size,status,transcode,created_at,reviewed_at,reviewer) VALUES (0,'audio',?,?,?,?,?,'ok','admin_upload',?,?,?)`)
        .run(fileName, sniff.mime, name, duration, req.file.size, Date.now(), Date.now(), String((req.admin && (req.admin.username || req.admin.id)) || 'admin'));
      const id = Number(info.lastInsertRowid);
      settings.set('tree_music_custom_id', String(id)); settings.set('tree_music_custom_name', name);
      settings.set('tree_music_track', 'custom'); settings.set('tree_music_enabled', '1');
      try { require('../utils/admin-log').writeLog(req.admin && req.admin.id, 'tree_music_upload', 'tree_media', id, { name }, req.ip || ''); } catch {}
      res.json({ code: 0, data: { id, name, music: musicView(), config: cfg() } });
    } catch (e) { res.status(500).json({ code: 500, msg: '音乐上传失败，请重试' }); }
  });
});
adminRouter.post('/cleanup', (req, res) => {
  const info = db.prepare("UPDATE xmas_messages SET status='deleted' WHERE status='visible' AND expires_at>0 AND expires_at<=?").run(Date.now());
  res.json({ code: 0, data: { cleaned: Number(info.changes || 0) } });
});

module.exports = { userRouter, adminRouter, pageRouter, claimInvite, ensureTree, _reservedNicknameHit: reservedNicknameHit, _normalizeNick: normalizeNick };
