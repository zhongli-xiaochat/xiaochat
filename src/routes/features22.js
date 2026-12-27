/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 大功能批：应用锁 / 闪照 / 闪聊 / 草稿云同步 / 设备与可信设备 / 敏感操作二次验证 /
   验证码 / 安全事件 / 隐私细化（全局阅后即焚、在线可见范围、资料可见范围、评论权限、
   陌生人消息盒子、隐藏正在输入）等。表与列都在本模块幂等创建，不动 db.js 顺序。 */
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

function addCol(table, col, def) { try { db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run(); } catch {} }
addCol('users', 'app_lock_enabled', 'INTEGER DEFAULT 0');
addCol('users', 'app_lock_pin', 'TEXT');
addCol('users', 'login_protect', 'INTEGER DEFAULT 0');
addCol('users', 'burn_all', 'INTEGER DEFAULT 0');
addCol('users', 'hide_typing', 'INTEGER DEFAULT 0');
addCol('users', 'chat_watermark', 'INTEGER DEFAULT 1');
addCol('users', 'presence_scope', "TEXT DEFAULT 'all'");
addCol('users', 'profile_scope', "TEXT DEFAULT 'all'");
addCol('users', 'moment_comment_scope', "TEXT DEFAULT 'all'");
addCol('messages', 'flash_viewed', 'INTEGER DEFAULT 0');
addCol('messages_group', 'flash_viewed', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS flash_chats (
  pair_key TEXT PRIMARY KEY, user_a INTEGER, user_b INTEGER,
  enabled INTEGER DEFAULT 0, enabled_by INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS flash_views (
  kind TEXT, message_id INTEGER, user_id INTEGER, viewed_at INTEGER,
  PRIMARY KEY (kind, message_id, user_id)
);
CREATE TABLE IF NOT EXISTS msg_drafts (
  user_id INTEGER, conv_key TEXT, content TEXT, updated_at INTEGER,
  PRIMARY KEY (user_id, conv_key)
);
CREATE TABLE IF NOT EXISTS conv_mutes (
  user_id INTEGER, conv_key TEXT, muted INTEGER DEFAULT 0, updated_at INTEGER,
  PRIMARY KEY (user_id, conv_key)
);
CREATE TABLE IF NOT EXISTS msg_hidden (
  user_id INTEGER, kind TEXT, msg_id INTEGER,
  PRIMARY KEY (user_id, kind, msg_id)
);
CREATE TABLE IF NOT EXISTS conv_settings (
  user_id INTEGER, conv_key TEXT, bg TEXT DEFAULT '', updated_at INTEGER,
  PRIMARY KEY (user_id, conv_key)
);
CREATE TABLE IF NOT EXISTS search_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, keyword TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS trusted_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, label TEXT DEFAULT '',
  ip TEXT DEFAULT '', ua TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS op_proofs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, token TEXT, scope TEXT DEFAULT '',
  expires_at INTEGER, used INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS captcha_challenges (
  id TEXT PRIMARY KEY, answer TEXT, expires_at INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, detail TEXT DEFAULT '', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS msg_nonces (
  user_id INTEGER, nonce TEXT, kind TEXT, msg_id INTEGER, created_at INTEGER,
  PRIMARY KEY (user_id, nonce)
);
`);
const pairKey = (a, b) => (a < b ? a + '_' + b : b + '_' + a);
const emitBurned = (kind, rows) => {
  try {
    const io = require('../utils/io').getIo();
    if (!io) return;
    rows.forEach(r => {
      if (kind === 'private') {
        io.to('room:user:' + r.from_id).emit('message:burned', { kind, id: r.id, from: r.from_id });
        io.to('room:user:' + r.to_id).emit('message:burned', { kind, id: r.id, from: r.from_id });
      } else {
        io.to('group:' + r.group_id).emit('message:burned', { kind, id: r.id, groupId: r.group_id });
      }
    });
  } catch {}
};

/* ================= 1. 应用锁 ================= */
router.get('/app-lock', (req, res) => {
  const u = db.prepare('SELECT app_lock_enabled, app_lock_pin FROM users WHERE id=?').get(req.userId);
  res.json({ enabled: !!(u && u.app_lock_enabled), hasPin: !!(u && u.app_lock_pin) });
});
router.put('/app-lock', (req, res) => {
  const { enabled, pin } = req.body || {};
  if (pin !== undefined && pin !== null && pin !== '') {
    if (!/^\d{4}$/.test(String(pin))) return res.status(400).json({ msg: 'PIN 必须是 4 位数字' });
    db.prepare('UPDATE users SET app_lock_pin=? WHERE id=?').run(bcrypt.hashSync(String(pin), 10), req.userId);
  }
  if (enabled !== undefined) {
    if (enabled) {
      const u = db.prepare('SELECT app_lock_pin FROM users WHERE id=?').get(req.userId);
      if (!u || !u.app_lock_pin) return res.status(400).json({ msg: '请先设置 4 位 PIN 再开启应用锁' });
    }
    db.prepare('UPDATE users SET app_lock_enabled=? WHERE id=?').run(enabled ? 1 : 0, req.userId);
  }
  const u = db.prepare('SELECT app_lock_enabled, app_lock_pin FROM users WHERE id=?').get(req.userId);
  res.json({ ok: true, enabled: !!u.app_lock_enabled, hasPin: !!u.app_lock_pin });
});
// 应用锁 PIN 连错锁定（与支付密码防爆破同一思路）：4 位 PIN 只有 1 万种组合，无锁定可被在线穷举
const pinFailMap = new Map(); // uid -> { n, until }
router.post('/app-lock/verify', (req, res) => {
  const st = pinFailMap.get(req.userId);
  if (st && st.until > Date.now()) return res.status(429).json({ msg: 'PIN 输错过多，请 2 分钟后再试（或联系管理员在后台关闭应用锁）' });
  const u = db.prepare('SELECT app_lock_pin FROM users WHERE id=?').get(req.userId);
  if (!u || !u.app_lock_pin) return res.status(400).json({ msg: '未设置应用锁 PIN' });
  if (!bcrypt.compareSync(String(req.body.pin || ''), u.app_lock_pin)) {
    const cur = pinFailMap.get(req.userId) || { n: 0, until: 0 };
    cur.n++;
    if (cur.n >= 10) { cur.until = Date.now() + 120000; cur.n = 0; pinFailMap.set(req.userId, cur); return res.status(429).json({ msg: 'PIN 输错过多，请 2 分钟后再试（或联系管理员在后台关闭应用锁）' }); }
    pinFailMap.set(req.userId, cur);
    return res.status(401).json({ msg: 'PIN 不正确' });
  }
  pinFailMap.delete(req.userId);
  res.json({ ok: true });
});

/* ================= 3. 闪照 v2（33 轮重构）：占位卡零图片 + 一次性 token 拉取 =================
   流程：POST /flash/view 校验身份/次数/时效 → 记一次查看 → 发一次性 token（90 秒、绑定用户、单次使用）；
   GET /flash/media?token= 凭 token+登录态流式返回原文件，token 用后即焚。
   原始 /uploads 地址永不下发给客户端。配置以服务端钳制为准（utils/flash33）。 */
const flash33 = require('../utils/flash33');
const flashTokens = new Map(); // token -> {kind, id, userId, exp, viewRowId, used}
function issueFlashToken(kind, id, userId, viewRowId) {
  const t = require('crypto').randomBytes(24).toString('hex');
  flashTokens.set(t, { kind, id, userId, exp: Date.now() + 90 * 1000, viewRowId: viewRowId || 0, used: false });
  return t;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of flashTokens) if (v.exp < now) flashTokens.delete(k); }, 60000).unref();

router.post('/flash/view', (req, res) => {
  const kind = req.body.kind === 'group' ? 'group' : 'private';
  const id = Number(req.body.id);
  const preview = !!req.body.preview;
  const table = kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
  if (!m || m.type !== 'flash') return res.status(404).json({ msg: '闪照不存在' });
  if (!m.content) return res.status(410).json({ msg: '这张闪照已销毁' });
  const cfg = flash33.flashCfgOf(m);
  // 发送者预览自己发的闪照：单独权限，不消耗次数
  if (m.from_id === req.userId) {
    if (!preview) return res.status(400).json({ msg: '自己发的闪照请用预览' });
    const token = issueFlashToken(kind, id, req.userId, 0);
    return res.json({ ok: true, token, seconds: cfg.seconds, preview: true, is_video: /\.(mp4|webm|mov|mkv)$/i.test(m.content), cfg: { no_forward: cfg.noForward, no_fav: cfg.noFav, no_save: cfg.noSave } });
  }
  if (kind === 'private' && m.to_id !== req.userId) return res.status(403).json({ msg: '无权查看' });
  if (kind === 'group') {
    const inGroup = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, req.userId);
    if (!inGroup) return res.status(403).json({ msg: '无权查看' });
  }
  if (m.flash_viewed) return res.status(410).json({ msg: '这张闪照已销毁' });
  flash33.ensurePrivate(kind,m);
  let ins,used;
  db.exec('BEGIN IMMEDIATE');
  try{used=flash33.countedViews(kind,id,req.userId);if(used>=cfg.views){db.exec('ROLLBACK');return res.status(410).json({msg:'次数已用完',flash:flash33.syncState(kind,m,req.userId)});}
  ins=db.prepare('INSERT INTO flash_views33(kind,message_id,user_id,viewed_at,counted) VALUES(?,?,?,?,1)').run(kind,id,req.userId,Date.now());db.exec('COMMIT');}catch(e){try{db.exec('ROLLBACK')}catch{}throw e;}
  const token=issueFlashToken(kind,id,req.userId,Number(ins.lastInsertRowid));
  const meta=flash33.syncState(kind,m,req.userId);
  try{const io=require('../utils/io').getIo();if(io)io.to('room:user:'+m.from_id).emit('flash:viewed',{kind,id,total_views:meta.total_views,destroyed:meta.destroyed});}catch{}
  res.json({ok:true,token,seconds:cfg.seconds,is_video:/\.(mp4|webm|mov|mkv)$/i.test(m.content),views_left:meta.views_left,flash:meta,cfg:{no_forward:cfg.noForward,no_fav:cfg.noFav,no_save:cfg.noSave,consume_on_exit:1}});
});

/* 看完补计（consume_on_exit=0 时由客户端在倒计时结束时调用；须本人持有 token） */
router.post('/flash/complete', (req, res) => {
  const rec = flashTokens.get(String(req.body.token || ''));
  if (!rec || rec.userId !== req.userId) return res.status(403).json({ msg: '凭证无效' });
  if (rec.viewRowId) {
    db.prepare('UPDATE flash_views33 SET counted=1 WHERE id=? AND counted=0').run(rec.viewRowId);
    if (rec.kind === 'private') {
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(rec.id);
      if (m) flash33.destroyPrivateIfDone(m);
    }
  }
  const mm=db.prepare(`SELECT * FROM ${rec.kind==='group'?'messages_group':'messages'} WHERE id=?`).get(rec.id);
  res.json({ok:true,flash:mm?flash33.syncState(rec.kind,mm,req.userId):null});
});

/* 一次性媒体拉取：token 单次使用、90 秒过期、绑定签发用户；响应不缓存 */
router.get('/flash/media', (req, res) => {
  const rec = flashTokens.get(String(req.query.token || ''));
  if (!rec) return res.status(403).json({ msg: '凭证无效或已过期' });
  if (rec.used) return res.status(410).json({ msg: '凭证已使用' });
  if (rec.exp < Date.now()) { flashTokens.delete(String(req.query.token)); return res.status(410).json({ msg: '凭证已过期' }); }
  if (rec.userId !== req.userId) return res.status(403).json({ msg: '凭证与当前用户不匹配' });
  rec.used = true;
  const table = rec.kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT content FROM ${table} WHERE id=?`).get(rec.id);
  if (!m || !m.content) return res.status(410).json({ msg: '闪照已销毁' });
  const fs = require('fs');
  /* (v1.15 体检·安全) content 是发送方任意填写的字符串：裸 path.join 可用
     /uploads/../data/chat.db 穿越读任意文件。必须走统一安全解析，越界一律当已销毁。 */
  const file = flash33.privatePath(rec.kind, db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(rec.id)) || require('../utils/file').resolveUploadPath(String(m.content));
  if (!file || !fs.existsSync(file)) return res.status(410).json({ msg: '闪照文件已销毁' });
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',/\.mp4$/i.test(file)?'video/mp4':/\.png$/i.test(file)?'image/png':'image/jpeg');
  const stream=require('fs').createReadStream(file);stream.pipe(res);stream.on('end',()=>{const mm=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(rec.id);if(mm)setTimeout(()=>flash33.purgeIfDestroyed(rec.kind,mm),500);});
});

/* 占位卡状态刷新（发送者看对方查看进度 / 接收者看剩余次数） */
router.get('/flash/meta/:kind/:id', (req, res) => {
  const kind = req.params.kind === 'group' ? 'group' : 'private';
  const table = kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(Number(req.params.id));
  if (!m || m.type !== 'flash') return res.status(404).json({ msg: '闪照不存在' });
  if (kind === 'private' && req.userId !== m.from_id && req.userId !== m.to_id) return res.status(403).json({ msg: '无权查看' });
  if (kind === 'group' && req.userId !== m.from_id && !db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(m.group_id, req.userId)) return res.status(403).json({ msg: '无权查看' });
  res.json(flash33.flashMetaFor(kind, m, req.userId));
});

router.get('/flash/views/:kind/:id', (req, res) => {
  const kind = req.params.kind === 'group' ? 'group' : 'private';
  const table = kind === 'group' ? 'messages_group' : 'messages';
  const m = db.prepare(`SELECT from_id FROM ${table} WHERE id=?`).get(Number(req.params.id));
  if (!m || m.from_id !== req.userId) return res.status(403).json({ msg: '只有发送者能看查看记录' });
  /* (33) 查看记录合并新旧两表：新流程记 flash_views33（counted=1），旧记录在 flash_views */
  const rows = db.prepare(`SELECT v.user_id, v.viewed_at, u.username FROM (
    SELECT user_id, viewed_at FROM flash_views33 WHERE kind=? AND message_id=? AND counted=1
    UNION ALL
    SELECT user_id, viewed_at FROM flash_views WHERE kind=? AND message_id=?
  ) v LEFT JOIN users u ON u.id=v.user_id`).all(kind, Number(req.params.id), kind, Number(req.params.id));
  res.json(rows);
});


/* v1.23.28 照妖镜合规三方案：真容互换(双方同意10秒即焚私有目录)+隐身访问(明示可关限次)+头像双份 */
db.exec(`CREATE TABLE IF NOT EXISTS trueface1258(id INTEGER PRIMARY KEY AUTOINCREMENT,a INTEGER,b INTEGER,a_ok INTEGER DEFAULT 0,b_ok INTEGER DEFAULT 0,a_img TEXT,b_img TEXT,created_at INTEGER,expires_at INTEGER);
CREATE TABLE IF NOT EXISTS invisible1258(user_id INTEGER PRIMARY KEY,enabled INTEGER DEFAULT 0,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS visit_log1258(id INTEGER PRIMARY KEY AUTOINCREMENT,visitor INTEGER,host INTEGER,invisible INTEGER,created_at INTEGER);`);
router.post('/trueface/start',(req,res)=>{const peer=Number(req.body.peerId);if(!peer||peer===req.userId)return res.status(400).json({msg:'对方不正确'});const img=String(req.body.image||'');const r=db.prepare('INSERT INTO trueface1258(a,b,a_ok,a_img,created_at,expires_at) VALUES(?,?,1,?,?,?)').run(req.userId,peer,img,Date.now(),Date.now()+86400000);try{const io=require('../utils/io').getIo();if(io)io.to('room:user:'+peer).emit('trueface:invite',{id:Number(r.lastInsertRowid),from:req.userId});}catch{}res.json({ok:true,id:Number(r.lastInsertRowid),seconds:10});});
router.post('/trueface/accept',(req,res)=>{const row=db.prepare('SELECT * FROM trueface1258 WHERE id=?').get(Number(req.body.id));if(!row||row.b!==req.userId)return res.status(403).json({msg:'无权或已过期'});db.prepare('UPDATE trueface1258 SET b_ok=1,b_img=? WHERE id=?').run(String(req.body.image||''),row.id);res.json({ok:true,seconds:10,peerImage:row.a_img||'',note:'双方同意后各看10秒，看完即焚；系统截图无法完全阻止，泄露可溯源'});});
router.get('/trueface/:id',(req,res)=>{const row=db.prepare('SELECT * FROM trueface1258 WHERE id=?').get(Number(req.params.id));if(!row||(row.a!==req.userId&&row.b!==req.userId)||!row.a_ok||!row.b_ok)return res.status(403).json({msg:'需双方同意'});res.json({ok:true,seconds:10,peerImage:req.userId===row.a?row.b_img:row.a_img});setTimeout(()=>{try{db.prepare('UPDATE trueface1258 SET a_img=\'\',b_img=\'\' WHERE id=?').run(row.id)}catch{}},11000).unref();});
router.post('/invisible',(req,res)=>{db.prepare('INSERT INTO invisible1258(user_id,enabled,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at').run(req.userId,req.body.enabled?1:0,Date.now());res.json({ok:true,enabled:!!req.body.enabled,note:'隐身访问已明示，可随时关闭，每日限20次'});});
router.post('/visit',(req,res)=>{const host=Number(req.body.hostId);const inv=db.prepare('SELECT enabled FROM invisible1258 WHERE user_id=?').get(req.userId);const day=Date.now()-86400000;const n=db.prepare('SELECT COUNT(*) c FROM visit_log1258 WHERE visitor=? AND invisible=1 AND created_at>?').get(req.userId,day).c;if(inv&&inv.enabled&&n>=20)return res.status(429).json({msg:'今日隐身访问已达上限20次'});db.prepare('INSERT INTO visit_log1258(visitor,host,invisible,created_at) VALUES(?,?,?,?)').run(req.userId,host,inv&&inv.enabled?1:0,Date.now());res.json({ok:true,invisible:!!(inv&&inv.enabled),left:Math.max(0,20-n-(inv&&inv.enabled?1:0))});});
router.get('/avatar-variants/:id',(req,res)=>{const u=db.prepare('SELECT id,username,avatar FROM users WHERE id=?').get(Number(req.params.id));if(!u)return res.status(404).json({msg:'用户不存在'});res.json({id:u.id,username:u.username,original:u.avatar||'',thumb128:u.avatar?(u.avatar+(u.avatar.includes('?')?'&':'?')+'w=128'):'',note:'列表用128缩略，资料页用原图'});});

/* ================= 4. 闪聊（私密会话模式） ================= */
router.get('/flashchat/:peerId', (req, res) => {
  const row = db.prepare('SELECT * FROM flash_chats WHERE pair_key=?').get(pairKey(req.userId, Number(req.params.peerId)));
  const u = db.prepare('SELECT chat_watermark FROM users WHERE id=?').get(req.userId);
  res.json({ enabled: !!(row && row.enabled), watermark: !u || u.chat_watermark !== 0 });
});
router.put('/flashchat', (req, res) => {
  const peerId = Number(req.body.peerId);
  if (!peerId || peerId === req.userId) return res.status(400).json({ msg: '参数错误' });
  const key = pairKey(req.userId, peerId);
  const [a, b] = req.userId < peerId ? [req.userId, peerId] : [peerId, req.userId];
  db.prepare(`INSERT INTO flash_chats(pair_key, user_a, user_b, enabled, enabled_by, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(pair_key) DO UPDATE SET enabled=excluded.enabled, enabled_by=excluded.enabled_by, updated_at=excluded.updated_at`)
    .run(key, a, b, req.body.enabled ? 1 : 0, req.userId, Date.now());
  try {
    const io = require('../utils/io').getIo();
    if (io) io.to('room:user:' + peerId).emit('flashchat:changed', { peerId: req.userId, enabled: !!req.body.enabled });
  } catch {}
  res.json({ ok: true, enabled: !!req.body.enabled });
});
const BURN_DELAY = Number(process.env.FLASHCHAT_BURN_MS || 10000);
router.post('/flashchat/burn-read', (req, res) => {
  const peerId = Number(req.body.peerId);
  const row = db.prepare('SELECT * FROM flash_chats WHERE pair_key=?').get(pairKey(req.userId, peerId));
  if (!row || !row.enabled) return res.status(400).json({ msg: '闪聊未开启' });
  // 对方发给我、且已读的消息，10 秒后双向销毁
  const ids = db.prepare('SELECT id, from_id, to_id FROM messages WHERE from_id=? AND to_id=? AND is_read=1').all(peerId, req.userId);
  if (ids.length) {
    const snapshot = ids.map(r => ({ ...r }));
    setTimeout(() => {
      try {
        const del = db.prepare('DELETE FROM messages WHERE id=?');
        snapshot.forEach(r => del.run(r.id));
        emitBurned('private', snapshot);
      } catch {}
    }, BURN_DELAY).unref();
  }
  res.json({ ok: true, count: ids.length, delayMs: BURN_DELAY });
});

/* ================= 功能 +10 ================= */
// F1 草稿云同步
router.get('/drafts', (req, res) => res.json(db.prepare('SELECT conv_key, content, updated_at FROM msg_drafts WHERE user_id=?').all(req.userId)));
router.put('/drafts', (req, res) => {
  const key = String(req.body.convKey || '').slice(0, 60);
  const content = String(req.body.content || '').slice(0, 2000);
  if (!key) return res.status(400).json({ msg: '参数错误' });
  if (!content) db.prepare('DELETE FROM msg_drafts WHERE user_id=? AND conv_key=?').run(req.userId, key);
  else db.prepare(`INSERT INTO msg_drafts(user_id, conv_key, content, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_key) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at`).run(req.userId, key, content, Date.now());
  res.json({ ok: true });
});
// F2 群成员搜索
router.get('/groups/:gid/members/search', (req, res) => {
  const meIn = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!meIn) return res.status(403).json({ msg: '不在群内' });
  const q = '%' + String(req.query.q || '') + '%';
  const rows = db.prepare(`SELECT gm.user_id, gm.role, u.username, u.avatar FROM group_members gm JOIN users u ON u.id=gm.user_id
    WHERE gm.group_id=? AND u.username LIKE ? ORDER BY gm.user_id LIMIT 50`).all(req.params.gid, q);
  res.json(rows);
});
// F3 聊天记录按日期跳转
router.get('/history/private/:uid', (req, res) => {
  const d = String(req.query.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ msg: '日期格式应为 YYYY-MM-DD' });
  const start = new Date(d + 'T00:00:00').getTime(), end = start + 86400000;
  const rows = db.prepare(`SELECT * FROM messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND created_at>=? AND created_at<?
    AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=messages.id)
    ORDER BY id ASC LIMIT 200`).all(req.userId, req.params.uid, req.params.uid, req.userId, start, end, req.userId);
  /* (v1.15 体检·安全) 与 messages 历史同口径：闪照永不下发原图地址（旧版只清已销毁的，
     未看闪照地址可从按日期历史直接拿到绕过次数/销毁）；E2EE 密文不进展示层；撤回清正文 */
  rows.forEach(m => {
    if (m.type === 'flash') { try { m.flash = require('../utils/flash33').flashMetaFor('private', m, req.userId); } catch {} m.content = ''; }
    else if (m.recalled) m.content = '';
    else if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]';
  });
  res.json({ date: d, messages: rows });
});
router.get('/history/group/:gid', (req, res) => {
  const meIn = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!meIn) return res.status(403).json({ msg: '不在群内' });
  const d = String(req.query.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ msg: '日期格式应为 YYYY-MM-DD' });
  const start = new Date(d + 'T00:00:00').getTime(), end = start + 86400000;
  const rows = db.prepare(`SELECT m.*, u.username, u.avatar FROM messages_group m LEFT JOIN users u ON u.id=m.from_id
    WHERE m.group_id=? AND m.created_at>=? AND m.created_at<? ORDER BY m.id ASC LIMIT 200`).all(req.params.gid, start, end);
  rows.forEach(m => {
    if (m.type === 'flash') { try { m.flash = require('../utils/flash33').flashMetaFor('group', m, req.userId); } catch {} m.content = ''; }
    else if (m.recalled) m.content = '';
    else if (typeof m.content === 'string' && m.content.startsWith('E2EE1:')) m.content = '[加密消息]';
  });
  res.json({ date: d, messages: rows });
});
// F4 会话免打扰（云端版）
router.get('/conv-mutes', (req, res) => res.json(db.prepare('SELECT conv_key, muted FROM conv_mutes WHERE user_id=?').all(req.userId)));
router.put('/conv-mute', (req, res) => {
  const key = String(req.body.convKey || '').slice(0, 60);
  if (!key) return res.status(400).json({ msg: '参数错误' });
  db.prepare(`INSERT INTO conv_mutes(user_id, conv_key, muted, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_key) DO UPDATE SET muted=excluded.muted, updated_at=excluded.updated_at`).run(req.userId, key, req.body.muted ? 1 : 0, Date.now());
  res.json({ ok: true, muted: !!req.body.muted });
});
// F5 批量隐藏消息（删除聊天记录，仅自己不可见）
router.post('/messages/hide', (req, res) => {
  const kind = req.body.kind === 'group' ? 'group' : 'private';
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Boolean).slice(0, 200);
  const ins = db.prepare('INSERT OR IGNORE INTO msg_hidden(user_id, kind, msg_id) VALUES (?,?,?)');
  ids.forEach(id => ins.run(req.userId, kind, id));
  res.json({ ok: true, hidden: ids.length });
});
// F6 主页数据统计
router.get('/profile/stats', (req, res) => {
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const viewsToday = db.prepare('SELECT COUNT(*) c FROM profile_views WHERE target_id=? AND created_at>=?').get(req.userId, dayStart.getTime()).c;
  const viewsWeek = db.prepare('SELECT COUNT(*) c FROM profile_views WHERE target_id=? AND created_at>=?').get(req.userId, Date.now() - 7 * 86400000).c;
  const viewsTotal = db.prepare('SELECT COUNT(*) c FROM profile_views WHERE target_id=?').get(req.userId).c;
  const likes = db.prepare('SELECT COUNT(*) c FROM moment_likes ml JOIN moments m ON m.id=ml.moment_id WHERE m.user_id=?').get(req.userId).c;
  const fans = db.prepare('SELECT COUNT(*) c FROM follows WHERE followee_id=?').get(req.userId).c;
  res.json({ views_today: viewsToday, views_week: viewsWeek, views_total: viewsTotal, likes_received: likes, fans });
});
// F7 群文件按类型筛选
router.get('/groups/:gid/files', (req, res) => {
  const meIn = db.prepare('SELECT id FROM group_members WHERE group_id=? AND user_id=?').get(req.params.gid, req.userId);
  if (!meIn) return res.status(403).json({ msg: '不在群内' });
  /* (v1.15 体检·安全) 闪照绝不进群文件列表：旧版 type=flash 返回 SELECT * 含原图地址，
     绕过一次性 token/次数/销毁；撤回文件同样不下发。只回展示所需列。 */
  const type = ['image', 'video', 'file'].includes(req.query.type) ? req.query.type : null;
  const rows = type
    ? db.prepare('SELECT id, group_id, from_id, type, content, file_name, file_size, created_at FROM messages_group WHERE group_id=? AND type=? AND recalled=0 ORDER BY id DESC LIMIT 100').all(req.params.gid, type)
    : db.prepare("SELECT id, group_id, from_id, type, content, file_name, file_size, created_at FROM messages_group WHERE group_id=? AND type IN ('image','video','file') AND recalled=0 ORDER BY id DESC LIMIT 100").all(req.params.gid);
  res.json(rows);
});
// F8 按会话设置聊天背景（云同步）
router.put('/conv-bg', (req, res) => {
  const key = String(req.body.convKey || '').slice(0, 60);
  if (!key) return res.status(400).json({ msg: '参数错误' });
  db.prepare(`INSERT INTO conv_settings(user_id, conv_key, bg, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(user_id, conv_key) DO UPDATE SET bg=excluded.bg, updated_at=excluded.updated_at`).run(req.userId, key, String(req.body.bg || '').slice(0, 300), Date.now());
  res.json({ ok: true });
});
router.get('/conv-bg', (req, res) => {
  const row = db.prepare('SELECT bg FROM conv_settings WHERE user_id=? AND conv_key=?').get(req.userId, String(req.query.convKey || ''));
  res.json({ bg: row ? row.bg : '' });
});
// F9 通讯录按最近联系排序
router.get('/friends/recent', (req, res) => {
  const rows = db.prepare(`SELECT f.friend_id, f.remark, f.starred, u.username, u.avatar,
      (SELECT MAX(created_at) FROM messages WHERE (from_id=f.user_id AND to_id=f.friend_id) OR (from_id=f.friend_id AND to_id=f.user_id)) AS last_chat_at
    FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=? ORDER BY (last_chat_at IS NULL), last_chat_at DESC LIMIT 100`).all(req.userId);
  res.json(rows);
});
// F10 搜索历史云同步
router.get('/search-history', (req, res) => res.json(db.prepare('SELECT keyword, created_at FROM search_history WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId)));
router.post('/search-history', (req, res) => {
  const kw = String(req.body.keyword || '').trim().slice(0, 60);
  if (!kw) return res.status(400).json({ msg: '关键词为空' });
  db.prepare('DELETE FROM search_history WHERE user_id=? AND keyword=?').run(req.userId, kw);
  db.prepare('INSERT INTO search_history(user_id, keyword, created_at) VALUES (?,?,?)').run(req.userId, kw, Date.now());
  res.json({ ok: true });
});
router.delete('/search-history', (req, res) => { db.prepare('DELETE FROM search_history WHERE user_id=?').run(req.userId); res.json({ ok: true }); });

/* ================= 安全 +10 ================= */
// S1 敏感操作二次验证（支付密码换一次性 proof，5 分钟有效、用后即焚）
router.post('/security/verify-paypass', (req, res) => {
  const { checkPayPw } = require('./wallet');
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (!w || !w.pay_password) return res.status(400).json({ msg: '你还没设置支付密码，无法做二次验证' });
  const r = checkPayPw(req.userId, String(req.body.payPassword || ''));
  if (!r.ok) return res.status(400).json({ msg: r.msg || '支付密码不正确', code: 'PAY_PW' });
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO op_proofs(user_id, token, scope, expires_at, used, created_at) VALUES (?,?,?,?,0,?)')
    .run(req.userId, token, String(req.body.scope || '').slice(0, 40), Date.now() + 5 * 60000, Date.now());
  res.json({ ok: true, proof: token, expires_in: 300 });
});
function consumeProof(uid, token) {
  if (!token) return false;
  const row = db.prepare('SELECT * FROM op_proofs WHERE user_id=? AND token=? AND used=0 AND expires_at>?').get(uid, String(token), Date.now());
  if (!row) return false;
  db.prepare('UPDATE op_proofs SET used=1 WHERE id=?').run(row.id);
  return true;
}
router.post('/security/use-proof', (req, res) => {
  if (!consumeProof(req.userId, req.body.proof)) return res.status(401).json({ msg: '二次验证已失效，请重新验证' });
  res.json({ ok: true });
});
// S2 数学验证码（登录连错后前端先过验证码）
router.get('/security/captcha', (req, res) => {
  const a = 2 + Math.floor(Math.random() * 8), b = 1 + Math.floor(Math.random() * 9);
  const id = crypto.randomBytes(8).toString('hex');
  db.prepare('INSERT INTO captcha_challenges(id, answer, expires_at, created_at) VALUES (?,?,?,?)').run(id, String(a + b), Date.now() + 5 * 60000, Date.now());
  res.json({ id, question: `${a} + ${b} = ?` });
});
router.post('/security/captcha/verify', (req, res) => {
  const row = db.prepare('SELECT * FROM captcha_challenges WHERE id=? AND expires_at>?').get(String(req.body.id || ''), Date.now());
  if (!row) return res.status(400).json({ msg: '验证码已过期，请刷新' });
  db.prepare('DELETE FROM captcha_challenges WHERE id=?').run(row.id);
  if (String(req.body.answer || '').trim() !== row.answer) return res.status(400).json({ msg: '验证码算错了' });
  res.json({ ok: true });
});
router.get('/security/captcha/required', (req, res) => {
  let required = false;
  try {
    const { failMap } = require('./auth');
    const f = failMap.get(String(req.query.account || ''));
    required = !!f && f.count >= 3;
  } catch {}
  res.json({ required });
});
// S3 登录保护 + 可信设备名单（开关在 auth.js 登录处强制执行）
router.get('/devices/trusted', (req, res) => res.json(db.prepare('SELECT id, label, ip, ua, created_at FROM trusted_devices WHERE user_id=? ORDER BY id DESC').all(req.userId)));
router.post('/devices/trust', (req, res) => {
  const ip = req.ip || '';
  const dup = db.prepare('SELECT id FROM trusted_devices WHERE user_id=? AND ip=?').get(req.userId, ip);
  if (dup) return res.json({ ok: true, id: dup.id, already: true });
  const info = db.prepare('INSERT INTO trusted_devices(user_id, label, ip, ua, created_at) VALUES (?,?,?,?,?)')
    .run(req.userId, String(req.body.label || '我的设备').slice(0, 40), ip, String(req.headers['user-agent'] || '').slice(0, 120), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.delete('/devices/trusted/:id', (req, res) => {
  db.prepare('DELETE FROM trusted_devices WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});
router.put('/security/login-protect', (req, res) => {
  db.prepare('UPDATE users SET login_protect=? WHERE id=?').run(req.body.enabled ? 1 : 0, req.userId);
  res.json({ ok: true, enabled: !!req.body.enabled });
});
router.get('/security/login-protect', (req, res) => {
  const u = db.prepare('SELECT login_protect FROM users WHERE id=?').get(req.userId);
  res.json({ enabled: !!(u && u.login_protect) });
});
// S8 登录历史（含新设备标记）
router.get('/security/login-history', (req, res) => {
  const rows = db.prepare('SELECT ip, ua, created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId);
  const seen = new Set();
  const asc = [...rows].reverse();
  const firstSeen = new Map();
  asc.forEach(r => { if (!firstSeen.has(r.ip)) firstSeen.set(r.ip, r.created_at); });
  rows.forEach(r => { r.is_new_device = firstSeen.get(r.ip) === r.created_at; });
  res.json(rows);
});
// S9 密码强度评估
const COMMON_PW = ['12345678', 'password', 'qwerty123', '11111111', '123456789', 'abc12345', 'iloveyou', '123123123'];
router.post('/security/password-score', (req, res) => {
  const pw = String(req.body.password || '');
  let score = 0; const tips = [];
  if (pw.length >= 8) score++; else tips.push('至少 8 位');
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++; else tips.push('混合大小写字母');
  if (/\d/.test(pw)) score++; else tips.push('加上数字');
  if (/[^a-zA-Z0-9]/.test(pw)) score++; else tips.push('加上符号更安全');
  if (/(.)\1\1/.test(pw)) { score--; tips.push('不要连续重复字符'); }
  if (/012|123|234|345|456|567|678|789|abc|bcd|cde|qwe|wer/.test(pw.toLowerCase())) { score--; tips.push('不要用连续序列'); }
  if (COMMON_PW.includes(pw.toLowerCase())) { score = 0; tips.push('这是最常见的弱密码之一，必须换'); }
  score = Math.max(0, Math.min(4, score));
  res.json({ score, label: ['很弱', '弱', '一般', '强', '很强'][score], tips });
});
// S10 安全事件上报（截屏/录屏/复制敏感内容，前端检测到时上报，后台可查）
router.post('/security/report-event', (req, res) => {
  const type = ['screenshot', 'screen_record', 'copy_sensitive', 'flash_view'].includes(req.body.type) ? req.body.type : 'screenshot';
  db.prepare('INSERT INTO security_events(user_id, type, detail, created_at) VALUES (?,?,?,?)')
    .run(req.userId, type, String(req.body.detail || '').slice(0, 200), Date.now());
  res.json({ ok: true });
});
router.get('/security/my-events', (req, res) => res.json(db.prepare('SELECT type, detail, created_at FROM security_events WHERE user_id=? ORDER BY id DESC LIMIT 30').all(req.userId)));

/* ================= 隐私 +10 ================= */
// P1 全局阅后即焚（sockets 发送时强制 burn）
router.put('/privacy/burn-all', (req, res) => {
  db.prepare('UPDATE users SET burn_all=? WHERE id=?').run(req.body.enabled ? 1 : 0, req.userId);
  res.json({ ok: true, enabled: !!req.body.enabled });
});
router.get('/privacy/settings', (req, res) => {
  const u = db.prepare('SELECT burn_all, hide_typing, chat_watermark, presence_scope, profile_scope, moment_comment_scope, login_protect, app_lock_enabled FROM users WHERE id=?').get(req.userId);
  res.json(u || {});
});
// P2 在线状态可见范围 + 按范围过滤的在线好友
router.put('/privacy/presence-scope', (req, res) => {
  if (!['all', 'friends', 'none'].includes(req.body.scope)) return res.status(400).json({ msg: '参数不对' });
  db.prepare('UPDATE users SET presence_scope=? WHERE id=?').run(req.body.scope, req.userId);
  res.json({ ok: true, scope: req.body.scope });
});
router.get('/privacy/online-friends', (req, res) => {
  const { onlineMap } = require('../utils/online');
  const rows = db.prepare(`SELECT f.friend_id, u.username, u.avatar, u.presence_scope FROM friends f JOIN users u ON u.id=f.friend_id WHERE f.user_id=?`).all(req.userId);
  res.json(rows.filter(r => onlineMap.has(r.friend_id) && r.presence_scope !== 'none').map(r => ({ friend_id: r.friend_id, username: r.username, avatar: r.avatar })));
});
// P3 好友备注（仅自己可见，独立接口强化隔离）
router.get('/privacy/remark/:fid', (req, res) => {
  const f = db.prepare('SELECT remark FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, req.params.fid);
  if (!f) return res.status(404).json({ msg: '不是好友' });
  res.json({ remark: f.remark || '' });
});
router.put('/privacy/remark/:fid', (req, res) => {
  const f = db.prepare('SELECT id FROM friends WHERE user_id=? AND friend_id=?').get(req.userId, req.params.fid);
  if (!f) return res.status(404).json({ msg: '不是好友' });
  db.prepare('UPDATE friends SET remark=? WHERE user_id=? AND friend_id=?').run(String(req.body.remark || '').slice(0, 30), req.userId, req.params.fid);
  res.json({ ok: true });
});
// P4 动态评论权限
router.put('/privacy/moment-comment-scope', (req, res) => {
  if (!['all', 'friends', 'none'].includes(req.body.scope)) return res.status(400).json({ msg: '参数不对' });
  db.prepare('UPDATE users SET moment_comment_scope=? WHERE id=?').run(req.body.scope, req.userId);
  res.json({ ok: true, scope: req.body.scope });
});
// P6 设备管理：登录设备列表 + 一键踢下线（有支付密码时需二次验证 proof）
router.get('/devices', (req, res) => {
  const rows = db.prepare(`SELECT ip, ua, MAX(created_at) AS last_at, COUNT(*) AS times FROM login_logs WHERE user_id=? GROUP BY ip, ua ORDER BY last_at DESC LIMIT 20`).all(req.userId);
  const trusted = db.prepare('SELECT ip FROM trusted_devices WHERE user_id=?').all(req.userId).map(r => r.ip);
  rows.forEach(r => { r.is_trusted = trusted.includes(r.ip); r.is_current = r.ip === (req.ip || ''); });
  res.json(rows);
});
router.post('/devices/kick-all', (req, res) => {
  const w = db.prepare('SELECT pay_password FROM wallets WHERE user_id=?').get(req.userId);
  if (w && w.pay_password && !consumeProof(req.userId, req.body.proof)) {
    return res.status(403).json({ msg: '踢下线是敏感操作，请先完成支付密码二次验证', need_proof: true });
  }
  db.prepare('UPDATE users SET token_version=COALESCE(token_version,0)+1 WHERE id=?').run(req.userId);
  try { require('../utils/tokens').revokeAllRefresh(req.userId); } catch {}
  res.json({ ok: true });
});
// P7 私聊水印开关（闪聊/聊天页防截屏追溯水印）
router.put('/privacy/chat-watermark', (req, res) => {
  db.prepare('UPDATE users SET chat_watermark=? WHERE id=?').run(req.body.enabled ? 1 : 0, req.userId);
  res.json({ ok: true, enabled: !!req.body.enabled });
});
// P8 隐藏正在输入
router.put('/privacy/hide-typing', (req, res) => {
  db.prepare('UPDATE users SET hide_typing=? WHERE id=?').run(req.body.enabled ? 1 : 0, req.userId);
  res.json({ ok: true, enabled: !!req.body.enabled });
});
// P9 陌生人消息盒子（非好友私聊单独成列）
router.get('/privacy/stranger-box', (req, res) => {
  const rows = db.prepare(`
    SELECT p.partner_id AS id, u.username AS name, u.avatar,
      (SELECT content FROM messages WHERE (from_id=? AND to_id=p.partner_id) OR (from_id=p.partner_id AND to_id=?) ORDER BY id DESC LIMIT 1) AS last_content,
      (SELECT type FROM messages WHERE (from_id=? AND to_id=p.partner_id) OR (from_id=p.partner_id AND to_id=?) ORDER BY id DESC LIMIT 1) AS last_type,
      (SELECT created_at FROM messages WHERE (from_id=? AND to_id=p.partner_id) OR (from_id=p.partner_id AND to_id=?) ORDER BY id DESC LIMIT 1) AS last_time,
      (SELECT COUNT(*) FROM messages m WHERE m.from_id=p.partner_id AND m.to_id=? AND m.is_read=0
        AND m.created_at > COALESCE((SELECT cleared_at FROM chat_clears WHERE user_id=? AND conv_kind='private' AND conv_id=p.partner_id), 0)
        AND NOT EXISTS (SELECT 1 FROM msg_hidden h WHERE h.user_id=? AND h.kind='private' AND h.msg_id=m.id)) AS unread
    FROM (SELECT DISTINCT CASE WHEN from_id=? THEN to_id ELSE from_id END AS partner_id FROM messages WHERE from_id=? OR to_id=?) p
    LEFT JOIN users u ON u.id = p.partner_id
    WHERE NOT EXISTS (SELECT 1 FROM friends f WHERE f.user_id=? AND f.friend_id=p.partner_id) AND p.partner_id != ?
    ORDER BY last_time DESC`).all(req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId, req.userId);
  /* (v1.15 体检·安全) 陌生人盒子预览与会话列表同口径：闪照/E2EE 不下发原文 */
  rows.forEach(r => {
    if (r.last_type === 'flash') r.last_content = '[闪照]';
    else if (typeof r.last_content === 'string' && r.last_content.startsWith('E2EE1:')) r.last_content = '[加密消息]';
  });
  res.json(rows);
});
// P10 资料可见范围
router.put('/privacy/profile-scope', (req, res) => {
  if (!['all', 'friends'].includes(req.body.scope)) return res.status(400).json({ msg: '参数不对' });
  db.prepare('UPDATE users SET profile_scope=? WHERE id=?').run(req.body.scope, req.userId);
  res.json({ ok: true, scope: req.body.scope });
});

module.exports = router;
module.exports.consumeProof = consumeProof;
