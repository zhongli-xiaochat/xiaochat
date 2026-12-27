/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (33) 闪照 v2 共享逻辑：配置钳制（服务端为准）、查看计数、销毁处理。
   配置随消息 extra 落库（JSON: {fv:次数, fs:秒, fx:中途退出消耗, nf:禁转发, nfv:禁收藏, ns:禁保存}），
   但读取时一律按白名单钳制——前端篡改 extra 也只能落在合法集合内。
   查看计数走新表 flash_views33（可多行/人）；旧 flash_views（PK 单行）仅作历史兼容计数。 */
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS flash_views33 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT, message_id INTEGER, user_id INTEGER, viewed_at INTEGER, counted INTEGER DEFAULT 1
)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_fv33 ON flash_views33(kind, message_id, user_id)`);

const VIEW_SET = [1, 2, 3, 5];
const SEC_SET = [3, 5, 10, 30, 60];

function flashCfgOf(m) {
  let cfg = {};
  try { cfg = JSON.parse((m && m.extra) || '{}') || {}; } catch { cfg = {}; }
  const legacy = cfg.fv === undefined && cfg.fs === undefined;
  return {
    views: VIEW_SET.includes(Number(cfg.fv ?? cfg.maxViews ?? cfg.views_max ?? cfg.views)) ? Number(cfg.fv ?? cfg.maxViews ?? cfg.views_max ?? cfg.views) : 1,
    seconds: SEC_SET.includes(Number(cfg.fs ?? cfg.burnAfter ?? cfg.seconds)) ? Number(cfg.fs ?? cfg.burnAfter ?? cfg.seconds) : (legacy ? 5 : 10),
    consumeOnExit: cfg.fx === undefined ? 1 : (cfg.fx ? 1 : 0),
    noForward: cfg.nf === undefined ? 1 : (cfg.nf ? 1 : 0),
    noFav: cfg.nfv === undefined ? 1 : (cfg.nfv ? 1 : 0),
    noSave: cfg.ns === undefined ? 1 : (cfg.ns ? 1 : 0),
    legacy,
  };
}

function countedViews(kind, messageId, userId) {
  const r = db.prepare('SELECT COUNT(*) c FROM flash_views33 WHERE kind=? AND message_id=? AND user_id=? AND counted=1').get(kind, messageId, userId);
  let n = r ? r.c : 0;
  // 旧版单次查看记录兼容：老表有行且新表无任何记录时，算已消耗 1 次
  try {
    const anyNew = db.prepare('SELECT COUNT(*) c FROM flash_views33 WHERE kind=? AND message_id=? AND user_id=?').get(kind, messageId, userId);
    if ((!anyNew || !anyNew.c) && db.prepare('SELECT 1 FROM flash_views WHERE kind=? AND message_id=? AND user_id=?').get(kind, messageId, userId)) n = Math.max(n, 1);
  } catch {}
  return n;
}
function totalViews(kind, messageId) {
  const r = db.prepare('SELECT COUNT(*) c FROM flash_views33 WHERE kind=? AND message_id=? AND counted=1').get(kind, messageId);
  let n = r ? r.c : 0;
  try {
    const old = db.prepare('SELECT COUNT(*) c FROM flash_views WHERE kind=? AND message_id=?').get(kind, messageId);
    if (old && old.c && !n) n = old.c;
  } catch {}
  return n;
}

/* 组装给某个查看者的占位卡元数据（零图片：绝不带 content/url） */
function flashMetaFor(kind, m, viewerId) {
  const cfg = flashCfgOf(m);
  const mine = Number(m.from_id) === Number(viewerId);
  const myViews = mine ? 0 : countedViews(kind, m.id, viewerId);
  const tot = totalViews(kind, m.id);
  let destroyed = !!m.flash_viewed;
  if (!destroyed && !mine && myViews >= cfg.views) destroyed = true;
  if (!destroyed && kind === 'private' && mine && tot >= cfg.views) destroyed = true; // 私聊：对方看满即焚
  return {
    views_max: cfg.views, seconds: cfg.seconds,
    my_views: myViews, total_views: tot,
    views_left: Math.max(0, cfg.views - myViews),
    destroyed, is_video: /\.(mp4|webm|mov|mkv)$/i.test(String(m.content || m._media_hint || '')),
    no_forward: cfg.noForward, no_fav: cfg.noFav, no_save: cfg.noSave,
  };
}

/* 私聊闪照：接收方 counted 次数看满 → 真销毁（清 content + 删原文件 + 广播） */
function destroyPrivateIfDone(m) {
  if (!m || m.flash_viewed) return false;
  const cfg = flashCfgOf(m);
  if (countedViews('private', m.id, m.to_id) < cfg.views) return false;
  const url = m.content;
  db.prepare("UPDATE messages SET flash_viewed=1, content='' WHERE id=?").run(m.id);
  try { require('./file').deleteUploadFile(url); } catch {}
  try {
    const io = require('./io').getIo();
    if (io) {
      io.to('room:user:' + m.from_id).emit('message:burned', { kind: 'private', id: m.id, from: m.from_id });
      io.to('room:user:' + m.to_id).emit('message:burned', { kind: 'private', id: m.id, from: m.from_id });
    }
  } catch {}
  return true;
}


/* v1.23.28 私有目录+状态账本：闪照文件移出 /uploads，直链403，一次性令牌流式 */
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const PRIV=path.join(__dirname,'../../data/flash-private');fs.mkdirSync(PRIV,{recursive:true});
db.exec(`CREATE TABLE IF NOT EXISTS flash_state1258(kind TEXT,message_id INTEGER,views_left INTEGER,total_views INTEGER,destroyed INTEGER DEFAULT 0,private_name TEXT,updated_at INTEGER,PRIMARY KEY(kind,message_id))`);
function syncState(kind,m,viewerId){const cfg=flashCfgOf(m),tot=totalViews(kind,m.id);const mine=viewerId&&Number(m.from_id)===Number(viewerId);const my=mine?0:countedViews(kind,m.id,viewerId);const left=Math.max(0,cfg.views-my);const destroyed=(!!m.flash_viewed||left<=0&&!mine||(kind==='private'&&tot>=cfg.views))?1:0;db.prepare(`INSERT INTO flash_state1258(kind,message_id,views_left,total_views,destroyed,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,message_id) DO UPDATE SET views_left=excluded.views_left,total_views=excluded.total_views,destroyed=MAX(destroyed,excluded.destroyed),updated_at=excluded.updated_at`).run(kind,m.id,left,tot,destroyed,Date.now());return{views_left:left,total_views:tot,my_views:my,destroyed:!!destroyed,views_max:cfg.views,seconds:cfg.seconds};}
function ensurePrivate(kind,m){const table=kind==='group'?'messages_group':'messages';let row=db.prepare('SELECT private_name FROM flash_state1258 WHERE kind=? AND message_id=?').get(kind,m.id);if(row&&row.private_name&&fs.existsSync(path.join(PRIV,row.private_name)))return path.join(PRIV,row.private_name);const src=require('./file').resolveUploadPath(String(m.content||''));if(!src||!fs.existsSync(src))return null;const ext=path.extname(src)||'.jpg';const name=crypto.randomBytes(16).toString('hex')+ext;const dst=path.join(PRIV,name);try{fs.renameSync(src,dst)}catch{fs.copyFileSync(src,dst);try{fs.unlinkSync(src)}catch{}}syncState(kind,m,m.from_id);db.prepare('UPDATE flash_state1258 SET private_name=? WHERE kind=? AND message_id=?').run(name,kind,m.id);return dst;}
function privatePath(kind,m){const row=db.prepare('SELECT private_name FROM flash_state1258 WHERE kind=? AND message_id=?').get(kind,m.id);if(row&&row.private_name)return path.join(PRIV,row.private_name);return ensurePrivate(kind,m);}
function purgeIfDestroyed(kind,m){const st=syncState(kind,m,m.to_id||m.from_id);if(!st.destroyed)return false;const f=privatePath(kind,m);const table=kind==='group'?'messages_group':'messages';db.prepare(`UPDATE ${table} SET flash_viewed=1,content='' WHERE id=?`).run(m.id);if(f)try{fs.unlinkSync(f)}catch{}try{const io=require('./io').getIo();if(io){io.to('room:user:'+m.from_id).emit('flash:destroyed',{kind,id:m.id});if(m.to_id)io.to('room:user:'+m.to_id).emit('flash:destroyed',{kind,id:m.id});}}catch{}return true;}
function migrateOld(){let n=0;for(const[kind,table]of[['private','messages'],['group','messages_group']]){try{for(const m of db.prepare(`SELECT * FROM ${table} WHERE type='flash' AND content LIKE '/uploads/%' LIMIT 500`).all()){if(ensurePrivate(kind,m))n++;}}catch{}}return n;}
setInterval(()=>{try{migrateOld();const rows=db.prepare('SELECT * FROM flash_state1258 WHERE destroyed=1 AND private_name IS NOT NULL').all();for(const r of rows){const table=r.kind==='group'?'messages_group':'messages';const m=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(r.message_id);if(m&&!m.content)purgeIfDestroyed(r.kind,m);}}catch{}},3600000).unref();
module.exports = { flashCfgOf, countedViews, totalViews, flashMetaFor, destroyPrivateIfDone, VIEW_SET, SEC_SET, syncState, ensurePrivate, privatePath, purgeIfDestroyed, migrateOld, PRIV };

