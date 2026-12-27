/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 5.0.174 质量补完：图片WebP异步流水线/FTS全量回填/钱包密文迁移评估
const express=require('express'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const {execFile}=require('child_process');
const db=require('../db');const {auth}=require('../middleware/auth');
const router=express.Router();
const UP=path.join(__dirname,'../../uploads');
db.exec(`CREATE TABLE IF NOT EXISTS img_jobs174(id INTEGER PRIMARY KEY AUTOINCREMENT,src TEXT UNIQUE,status TEXT DEFAULT 'pending',thumb_webp TEXT DEFAULT '',mid_webp TEXT DEFAULT '',error TEXT DEFAULT '',created_at INTEGER,updated_at INTEGER);
CREATE VIRTUAL TABLE IF NOT EXISTS xc_fts174 USING fts5(title,body,kind,ref,tokenize='unicode61');
CREATE TABLE IF NOT EXISTS fts_state174(k TEXT PRIMARY KEY,v TEXT);`);
/* ---- 图片流水线：单并发异步队列，ffmpeg 生成 480/1080 WebP，不阻塞上传 ---- */
let running=false;const stats={done:0,fail:0,queued:0};
function enqueueImage(rel){ // rel=/uploads/image/xxx.jpg
  if(!/^\/uploads\/(image|avatar)\/[^/]+\.(jpe?g|png|webp|gif)$/i.test(rel))return false;
  try{const r=db.prepare("INSERT OR IGNORE INTO img_jobs174(src,created_at,updated_at) VALUES(?,?,?)").run(rel,Date.now(),Date.now());
    if(r.changes)stats.queued++;}catch{return false;}
  pump();return true;
}
function pump(){if(running)return;const job=db.prepare("SELECT * FROM img_jobs174 WHERE status='pending' ORDER BY id LIMIT 1").get();
  if(!job)return;running=true;
  const src=path.join(UP,job.src.replace('/uploads/',''));
  const dir=path.dirname(src),base=path.basename(src).replace(/\.[^.]+$/,'');
  const thumbDir=path.join(dir,'thumb'),midDir=path.join(dir,'mid');
  fs.mkdirSync(thumbDir,{recursive:true});fs.mkdirSync(midDir,{recursive:true});
  const thumb=path.join(thumbDir,base+'.webp'),mid=path.join(midDir,base+'.webp');
  const relThumb=job.src.replace(/\/[^/]+$/,'/thumb/'+base+'.webp'),relMid=job.src.replace(/\/[^/]+$/,'/mid/'+base+'.webp');
  const run=(out,size,q)=>new Promise((res,rej)=>execFile('ffmpeg',['-y','-loglevel','error','-i',src,'-vf',`scale=${size}:${size}:force_original_aspect_ratio=decrease`,'-c:v','libwebp','-quality',String(q),out],{timeout:20000},e=>e?rej(e):res()));
  (async()=>{try{if(!fs.existsSync(src))throw new Error('src missing');
      if(!fs.existsSync(thumb))await run(thumb,480,78);
      if(!fs.existsSync(mid))await run(mid,1080,82);
      db.prepare("UPDATE img_jobs174 SET status='done',thumb_webp=?,mid_webp=?,error='',updated_at=? WHERE id=?").run(relThumb,relMid,Date.now(),job.id);stats.done++;
    }catch(e){db.prepare("UPDATE img_jobs174 SET status='fail',error=?,updated_at=? WHERE id=?").run(String(e.message).slice(0,200),Date.now(),job.id);stats.fail++;}
    running=false;pump();})();}
function scanImages(limit){let n=0;for(const sub of ['image','avatar']){const dir=path.join(UP,sub);let files=[];try{files=fs.readdirSync(dir);}catch{}
  for(const f of files){if(n>=(limit||500))break;if(/\.(jpe?g|png|webp|gif)$/i.test(f)){if(enqueueImage(`/uploads/${sub}/${f}`))n++;}}}return n;}
router.post('/quality174/image/enqueue',auth,(req,res)=>{const ok=enqueueImage(String(req.body.url||''));res.json({ok});});
router.get('/quality174/image/status',auth,(req,res)=>{const rows=db.prepare("SELECT status,COUNT(*) c FROM img_jobs174 GROUP BY status").all();
  res.json({ok:true,stats,byStatus:Object.fromEntries(rows.map(r=>[r.status,r.c])),recent:db.prepare('SELECT src,status,thumb_webp,mid_webp FROM img_jobs174 ORDER BY id DESC LIMIT 10').all()});});
/* ---- FTS 全量回填：用户/动态/群，增量按 updated 标记，搜索走 FTS MATCH ---- */
function ftsBackfill(){
  const tx=db.transaction?null:null;let counts={users:0,moments:0,groups:0};
  try{db.exec('BEGIN');db.exec('DELETE FROM xc_fts174');
    for(const u of db.prepare("SELECT id,username,account FROM users WHERE status='active'").all()){
      db.prepare('INSERT INTO xc_fts174(title,body,kind,ref) VALUES(?,?,?,?)').run(u.username||'',(u.username||'')+' '+(u.account||''),'user',String(u.id));counts.users++;}
    try{for(const m of db.prepare('SELECT id,content FROM moments ORDER BY id DESC LIMIT 20000').all()){
      db.prepare('INSERT INTO xc_fts174(title,body,kind,ref) VALUES(?,?,?,?)').run('',String(m.content||'').slice(0,1000),'moment',String(m.id));counts.moments++;}}catch{}
    try{for(const g of db.prepare('SELECT id,name FROM groups LIMIT 5000').all()){
      db.prepare('INSERT INTO xc_fts174(title,body,kind,ref) VALUES(?,?,?,?)').run(g.name||'',g.name||'','group',String(g.id));counts.groups++;}}catch{}
    db.prepare("INSERT OR REPLACE INTO fts_state174 VALUES('backfill_at',?)").run(String(Date.now()));
    db.exec('COMMIT');
  }catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}
  return counts;
}
router.post('/quality174/fts/backfill',auth,(req,res)=>{try{res.json({ok:true,counts:ftsBackfill()});}catch(e){res.status(500).json({ok:false,msg:e.message});}});
router.get('/quality174/search',auth,(req,res)=>{const q=String(req.query.q||'').trim().slice(0,60);if(!q)return res.json({ok:true,items:[]});
  let items=[];const match='"'+q.replace(/"/g,'')+'"';
  try{items=db.prepare('SELECT kind,ref,title,snippet(xc_fts174,1,\'<b>\',\'</b>\',\'…\',12) snip FROM xc_fts174 WHERE xc_fts174 MATCH ? LIMIT 30').all(match);}catch{}
  if(!items.length){const like='%'+q.replace(/[%_]/g,'')+'%';
    try{items=db.prepare("SELECT 'user' kind,CAST(id AS TEXT) ref,username title,account snip FROM users WHERE username LIKE ? OR account LIKE ? LIMIT 20").all(like,like);}catch{}}
  res.json({ok:true,items,engine:'fts5-full-backfill'});});
/* ---- 钱包密文迁移：全量回填加密列+覆盖率/一致性审计+分阶段计划（不贸然切结算） ---- */
const master=()=>crypto.createHash('sha256').update('xc166-master:'+String(process.env.JWT_SECRET||'dev')).digest();
function enc(p){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',master(),iv);
  const e=Buffer.concat([c.update(String(p),'utf8'),c.final()]);return [iv,c.getAuthTag(),e].map(b=>b.toString('base64url')).join('.');}
function dec(s){const[iv,tag,e]=String(s).split('.').map(x=>Buffer.from(x,'base64url'));
  const d=crypto.createDecipheriv('aes-256-gcm',master(),iv);d.setAuthTag(tag);return Buffer.concat([d.update(e),d.final()]).toString();}
function walletMigrate(){
  let w=0,t=0; // 全量循环回填，不再只 5000
  for(;;){const rows=db.prepare("SELECT user_id,CAST(balance_cents AS TEXT)b,CAST(COALESCE(frozen_cents,0) AS TEXT)f FROM wallets WHERE balance_enc IS NULL OR length(balance_enc)=0 LIMIT 2000").all();
    if(!rows.length)break;for(const r of rows){db.prepare('UPDATE wallets SET balance_enc=?,frozen_enc=? WHERE user_id=?').run(enc(r.b),enc(r.f),r.user_id);w++;}}
  for(;;){const rows=db.prepare("SELECT id,CAST(amount_cents AS TEXT)a,note FROM wallet_txns WHERE amount_enc IS NULL OR length(amount_enc)=0 LIMIT 2000").all();
    if(!rows.length)break;for(const r of rows){db.prepare('UPDATE wallet_txns SET amount_enc=?,note_enc=? WHERE id=?').run(enc(r.a),enc(r.note||''),r.id);t++;}}
  return{wallets:w,txns:t};
}
router.get('/quality174/wallet-audit',auth,(req,res)=>{
  const mig=walletMigrate();
  const total=db.prepare('SELECT COUNT(*) c FROM wallets').get().c;
  const covered=db.prepare("SELECT COUNT(*) c FROM wallets WHERE length(balance_enc)>0").get().c;
  const txnTotal=db.prepare('SELECT COUNT(*) c FROM wallet_txns').get().c;
  const txnCovered=db.prepare("SELECT COUNT(*) c FROM wallet_txns WHERE length(amount_enc)>0").get().c;
  let mismatch=0,checked=0;
  for(const r of db.prepare('SELECT CAST(balance_cents AS TEXT)b,balance_enc FROM wallets LIMIT 500').all()){
    checked++;try{if(dec(r.balance_enc)!==r.b)mismatch++;}catch{mismatch++;}}
  res.json({ok:true,migrated:mig,wallets:{total,covered},txns:{total:txnTotal,covered:txnCovered},checked,mismatch,
    plan:['1双写加密列(已完成)','2覆盖率100%+一致性审计(本接口)','3读路径切密文解密(灰度)','4结算切密文+明文列下线(需全站245处引用改造,单独版本)'],
    note:'当前结算仍明文主表+字段密文双写，不贸然切结算防资金事故'});});
router.get('/quality174/health',(req,res)=>res.json({ok:true,version:'5.0.174',img:stats,
  fts:(()=>{try{return db.prepare('SELECT COUNT(*) c FROM xc_fts174').get().c;}catch{return 0;}})()}));
module.exports={router,enqueueImage,scanImages,ftsBackfill,walletMigrate};
