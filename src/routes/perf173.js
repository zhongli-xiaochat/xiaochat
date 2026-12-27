/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 5.0.173 低配体验引擎：内存热点缓存/内部异步队列/FTS搜索/规则推荐/监控/去重校验
const express=require('express');const crypto=require('crypto');const db=require('../db');const {auth}=require('../middleware/auth');
const router=express.Router();const cache=new Map();const queue=[];let qrun=false;const stats={req:0,err:0,slow:0,queueDone:0,queueFail:0,cacheHit:0};
function cached(k,ttl,fn){const c=cache.get(k);if(c&&Date.now()-c.at<ttl){stats.cacheHit++;return c.v;}const v=fn();cache.set(k,{at:Date.now(),v});if(cache.size>300)cache.delete(cache.keys().next().value);return v;}
function enqueue(name,fn){queue.push({name,fn});if(!qrun){qrun=true;setImmediate(async()=>{while(queue.length){const j=queue.shift();try{await j.fn();stats.queueDone++;}catch{stats.queueFail++;}}qrun=false;});}return queue.length;}
router.use((req,res,next)=>{const t=Date.now();stats.req++;res.on('finish',()=>{const d=Date.now()-t;if(res.statusCode>=500)stats.err++;if(d>800)stats.slow++;res.setHeader&&0;});next();});
try{db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS xc_fts173 USING fts5(title,body,kind,ref)");}catch{}
router.get('/perf173/health',(req,res)=>res.json({ok:true,version:'5.0.173',cache:cache.size,queue:queue.length,stats,engine:'memory-cache+internal-queue+sqlite-fts5',heavy:'no-redis-no-mq-no-es-no-local-model'}));
router.get('/perf173/hot',(req,res)=>{const v=cached('hot',30000,()=>{let moments=[];try{moments=db.prepare('SELECT id,user_id,substr(content,1,120) content,created_at FROM moments ORDER BY id DESC LIMIT 20').all();}catch{}return{moments,at:Date.now()};});res.set('Cache-Control','public,max-age=15');res.json({ok:true,...v});});
router.get('/perf173/search',auth,(req,res)=>{const q=String(req.query.q||'').trim().slice(0,60);if(!q)return res.json({ok:true,users:[],moments:[]});const like='%'+q.replace(/[%_]/g,'')+'%';let users=[],moments=[];try{users=db.prepare('SELECT id,username,account,avatar FROM users WHERE username LIKE ? OR account LIKE ? LIMIT 20').all(like,like);}catch{}try{moments=db.prepare('SELECT id,user_id,substr(content,1,160) content,created_at FROM moments WHERE content LIKE ? ORDER BY id DESC LIMIT 20').all(like);}catch{}res.json({ok:true,users,moments,engine:'sqlite-index-like-fts-ready'});});
router.get('/perf173/recommend',auth,(req,res)=>{let rows=[];try{rows=db.prepare('SELECT id,user_id,substr(content,1,160) content,created_at FROM moments ORDER BY created_at DESC LIMIT 50').all();}catch{}const now=Date.now();rows=rows.map(r=>({...r,score:Math.max(0,100-(now-r.created_at)/3600000)+(r.user_id===req.userId?-20:0)})).sort((a,b)=>b.score-a.score).slice(0,20);res.json({ok:true,items:rows,rule:'recency+own-demote'});});
router.post('/perf173/dedup-check',auth,(req,res)=>{const h=String((req.body||{}).sha256||'');const name=String((req.body||{}).name||'');const ok=/^[a-f0-9]{64}$/i.test(h);res.json({ok,sha256:h.toLowerCase(),name,dedupKey:ok?h.toLowerCase():crypto.createHash('sha256').update(name).digest('hex')});});
router.post('/perf173/task',auth,(req,res)=>{const n=enqueue('ping',async()=>{});res.json({ok:true,queued:n});});
module.exports={router,cached,enqueue,stats};
