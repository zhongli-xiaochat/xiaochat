/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.46 网站数据总览：基础数据/用户时间/访客管理/趋势/IP回访。合规：IP仅哈希+脱敏，不凭IP断言身份，匿名估算。 */
const express=require('express'),crypto=require('crypto');
const db=require('../db');
const {adminAuth}=require('../middleware/admin-auth');
function cols(t){try{return db.prepare(`PRAGMA table_info(${t})`).all().map(r=>r.name)}catch{return[]}}
function addCol(t,c,d){if(!cols(t).includes(c))try{db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`)}catch{}}
addCol('users','last_login_at','INTEGER');addCol('users','login_count','INTEGER DEFAULT 0');addCol('users','first_seen_at','INTEGER');
db.exec(`
CREATE TABLE IF NOT EXISTS user_activity(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,activity_date TEXT NOT NULL,first_active_at INTEGER,last_active_at INTEGER,request_count INTEGER DEFAULT 0,duration_seconds INTEGER DEFAULT 0,UNIQUE(user_id,activity_date));
CREATE TABLE IF NOT EXISTS site_daily_stats(stat_date TEXT PRIMARY KEY,pv_count INTEGER DEFAULT 0,uv_count INTEGER DEFAULT 0,new_users INTEGER DEFAULT 0,active_users INTEGER DEFAULT 0,online_peak INTEGER DEFAULT 0,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS visitor_profiles(id INTEGER PRIMARY KEY AUTOINCREMENT,anon_id TEXT UNIQUE,display_name TEXT DEFAULT '匿名访客',first_seen_at INTEGER,last_seen_at INTEGER,last_ip_hash TEXT,ip_masked TEXT,visit_count INTEGER DEFAULT 0,total_duration INTEGER DEFAULT 0,location_summary TEXT DEFAULT '',user_id INTEGER,note TEXT DEFAULT '',created_at INTEGER,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS visitor_visits(id INTEGER PRIMARY KEY AUTOINCREMENT,visitor_id INTEGER,ip_hash TEXT,ip_masked TEXT,country TEXT DEFAULT '',province TEXT DEFAULT '',city TEXT DEFAULT '',isp TEXT DEFAULT '',page_url TEXT,page_title TEXT DEFAULT '',referrer TEXT DEFAULT '',user_agent TEXT DEFAULT '',device_type TEXT DEFAULT '',browser TEXT DEFAULT '',os TEXT DEFAULT '',visited_at INTEGER,previous_visited_at INTEGER,interval_seconds INTEGER,session_id TEXT DEFAULT '',user_id INTEGER);
CREATE TABLE IF NOT EXISTS visitor_identities(id INTEGER PRIMARY KEY AUTOINCREMENT,visitor_id INTEGER,identity_type TEXT,identity_value TEXT,verified INTEGER DEFAULT 0,source TEXT DEFAULT '',confirmed_at INTEGER);
CREATE TABLE IF NOT EXISTS site_stats_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,admin_id INTEGER,action TEXT,detail TEXT DEFAULT '',created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_vv_time ON visitor_visits(visited_at);CREATE INDEX IF NOT EXISTS idx_vv_visitor ON visitor_visits(visitor_id,visited_at);CREATE INDEX IF NOT EXISTS idx_ua_date ON user_activity(activity_date);`);
/* site_settings 已有 key/value 表，存 launch_date/online_threshold_minutes/data_retention_days/privacy_notice */
function setting(k,d){try{const r=db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);return r&&r.value!==''?r.value:d}catch{return d}}
function setSetting(k,v){db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,String(v))}
const DAY=864e5;
function dstr(ts){const d=new Date(ts+8*36e5);return d.toISOString().slice(0,10)} // Asia/Shanghai 日期
function dayStart(ts){return Date.parse(dstr(ts)+'T00:00:00+08:00')}
function ago(ts,now){if(!ts)return'从未';let s=Math.max(0,Math.floor((now-ts)/1000));if(s<60)return s+'秒前';if(s<3600)return Math.floor(s/60)+'分钟前';if(s<86400)return Math.floor(s/3600)+'小时前';return Math.floor(s/86400)+'天前'}
function durText(sec){if(sec==null)return'首次访问';sec=Math.max(0,Math.floor(sec));const d=Math.floor(sec/86400),h=Math.floor(sec%86400/3600),m=Math.floor(sec%3600/60);return (d?d+'天 ':'')+(h?h+'小时 ':'')+m+'分钟'}
function maskIp(ip){ip=String(ip||'');if(ip.includes('.')){const p=ip.split('.');return p[0]+'.'+p[1]+'.*.*'}if(ip.includes(':'))return ip.split(':').slice(0,2).join(':')+':*:*';return'未知'}
function hashIp(ip){return crypto.createHash('sha256').update('xc-visitor:'+String(ip||'')).digest('hex')}
function regionOf(ip){ // 粗略：仅内网/回环标注，公网无离线库时留空不编造
  if(/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1)/.test(String(ip)))return{country:'本地/内网',province:'',city:'',isp:''};
  return{country:'',province:'',city:'',isp:''};}
function uaInfo(ua){ua=String(ua||'');return{device:/Mobile|Android|iPhone/i.test(ua)?'手机':'电脑',browser:/Edg\//.test(ua)?'Edge':/Chrome\//.test(ua)?'Chrome':/Firefox\//.test(ua)?'Firefox':/Safari\//.test(ua)?'Safari':'其他',os:/Android/.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':/Mac OS/.test(ua)?'macOS':/Linux/.test(ua)?'Linux':'其他'}}
function optUid(req){try{const h=req.headers.authorization||'';if(!h.startsWith('Bearer '))return null;const p=require('jsonwebtoken').verify(h.slice(7),require('../middleware/auth').JWT_SECRET,{algorithms:['HS256']});if(p.aud&&p.aud!=='xiaochat-user')return null;return p.uid||null}catch{return null}}
function touchActivity(uid,now){if(!uid)return;const d=dstr(now);
  db.prepare(`INSERT INTO user_activity(user_id,activity_date,first_active_at,last_active_at,request_count) VALUES(?,?,?,?,1) ON CONFLICT(user_id,activity_date) DO UPDATE SET last_active_at=excluded.last_active_at,request_count=request_count+1`).run(uid,d,now,now);
  try{db.prepare('UPDATE users SET last_active_at=?,first_seen_at=COALESCE(first_seen_at,?) WHERE id=?').run(now,now,uid)}catch{}}
const lastTouch=new Map();
function recordVisit(req,pageUrl,title){
  try{const now=Date.now();const ip=req.clientIp||req.ip||'';const uid=optUid(req);
  let anon='';const m=/(?:^|;\s*)xc_anon=([a-f0-9-]{16,64})/.exec(req.headers.cookie||'');if(m)anon=m[1];
  if(!anon){anon=crypto.randomUUID();req._setAnon=anon;}
  let prof=db.prepare('SELECT * FROM visitor_profiles WHERE anon_id=?').get(anon);
  const reg=regionOf(ip),ua=uaInfo(req.headers['user-agent']);
  if(!prof){const r=db.prepare(`INSERT INTO visitor_profiles(anon_id,first_seen_at,last_seen_at,last_ip_hash,ip_masked,visit_count,location_summary,user_id,created_at,updated_at) VALUES(?,?,?,?,?,0,?,?,?,?)`).run(anon,now,now,hashIp(ip),maskIp(ip),[reg.country,reg.province,reg.city].filter(Boolean).join(' '),uid,now,now);prof=db.prepare('SELECT * FROM visitor_profiles WHERE id=?').get(r.lastInsertRowid);}
  const prev=prof.visit_count>0?prof.last_seen_at:null;
  db.prepare(`INSERT INTO visitor_visits(visitor_id,ip_hash,ip_masked,country,province,city,isp,page_url,page_title,referrer,user_agent,device_type,browser,os,visited_at,previous_visited_at,interval_seconds,session_id,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(prof.id,hashIp(ip),maskIp(ip),reg.country,reg.province,reg.city,reg.isp,String(pageUrl||'/').slice(0,300),String(title||'').slice(0,120),String(req.headers.referer||'').slice(0,300),String(req.headers['user-agent']||'').slice(0,300),ua.device,ua.browser,ua.os,now,prev,prev?Math.floor((now-prev)/1000):null,anon.slice(0,16),uid);
  db.prepare('UPDATE visitor_profiles SET last_seen_at=?,last_ip_hash=?,ip_masked=?,visit_count=visit_count+1,user_id=COALESCE(?,user_id),updated_at=? WHERE id=?').run(now,hashIp(ip),maskIp(ip),uid,now,prof.id);
  if(uid){if(!lastTouch.get(uid)||now-lastTouch.get(uid)>60000){touchActivity(uid,now);lastTouch.set(uid,now);}
    if(uid&&!db.prepare('SELECT id FROM visitor_identities WHERE visitor_id=? AND identity_type=? AND identity_value=?').get(prof.id,'账号',String(uid)))
      db.prepare('INSERT INTO visitor_identities(visitor_id,identity_type,identity_value,verified,source,confirmed_at) VALUES(?,?,?,?,?,?)').run(prof.id,'账号',String(uid),1,'登录',now);}
  return prof;}catch(e){return null}}
/* 页面访问中间件：只记页面类 GET，避免接口刷爆；登录用户活跃另记 */
function trackingMiddleware(req,res,next){
  try{const p=req.path||'';
    if(req.method==='GET'&&(p==='/'||p==='/index.html'||p==='/admin/'||p==='/admin/index.html'||p.endsWith('.html'))&&!/\.(js|css|png|jpg|svg|ico)$/.test(p)){
      const prof=recordVisit(req,p,'');
      if(req._setAnon)res.setHeader('Set-Cookie','xc_anon='+req._setAnon+'; Path=/; Max-Age='+(180*86400)+'; SameSite=Lax; HttpOnly'+((req.secure||String(req.headers['x-forwarded-proto']||'').includes('https')||process.env.NODE_ENV==='production')?'; Secure':''));
    }else if(p.startsWith('/api/')){const uid=optUid(req);const now=Date.now();if(uid&&(!lastTouch.get(uid)||now-lastTouch.get(uid)>60000)){touchActivity(uid,now);lastTouch.set(uid,now);}}
  }catch{}
  next();}
function thresholdMin(){const v=parseInt(setting('online_threshold_minutes','5'),10);return[3,5,10,15].includes(v)?v:5}
function onlineCounts(now){const since=now-thresholdMin()*60000;
  const login=db.prepare('SELECT COUNT(*) c FROM users WHERE last_active_at>=?').get(since).c;
  const anon=db.prepare('SELECT COUNT(*) c FROM visitor_profiles WHERE last_seen_at>=? AND user_id IS NULL').get(since).c;
  return{login,anonymous:anon,total:login+anon,thresholdMinutes:thresholdMin(),note:'匿名访客为估算（清Cookie/换设备会算新访客）'}}
function aggregateDay(date){const s=Date.parse(date+'T00:00:00+08:00'),e=s+DAY;
  const pv=db.prepare('SELECT COUNT(*) c FROM visitor_visits WHERE visited_at>=? AND visited_at<?').get(s,e).c;
  const uv=db.prepare('SELECT COUNT(DISTINCT visitor_id) c FROM visitor_visits WHERE visited_at>=? AND visited_at<?').get(s,e).c;
  const nu=db.prepare('SELECT COUNT(*) c FROM users WHERE created_at>=? AND created_at<?').get(s,e).c;
  const au=db.prepare('SELECT COUNT(DISTINCT user_id) c FROM user_activity WHERE activity_date=?').get(date).c;
  const peak=onlineCounts(Date.now()).total;
  db.prepare(`INSERT INTO site_daily_stats(stat_date,pv_count,uv_count,new_users,active_users,online_peak,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(stat_date) DO UPDATE SET pv_count=excluded.pv_count,uv_count=excluded.uv_count,new_users=excluded.new_users,active_users=excluded.active_users,online_peak=MAX(online_peak,excluded.online_peak),updated_at=excluded.updated_at`).run(date,pv,uv,nu,au,peak,Date.now());
  return{date,pv,uv,newUsers:nu,activeUsers:au}}
function cleanup(){const days=Math.max(7,parseInt(setting('data_retention_days','90'),10)||90);const cut=Date.now()-days*DAY;
  const r=db.prepare('DELETE FROM visitor_visits WHERE visited_at<?').run(cut);return{retentionDays:days,deleted:r.changes}}
let timer=setInterval(()=>{try{aggregateDay(dstr(Date.now()));cleanup()}catch{}},3600e3);timer.unref&&timer.unref();
function audit(req,action,detail){try{db.prepare('INSERT INTO site_stats_audit(admin_id,action,detail,created_at) VALUES(?,?,?,?)').run(req.admin&&req.admin.id,action,String(detail||'').slice(0,200),Date.now())}catch{}}
function userStatus(u,now){if(u.last_active_at&&now-u.last_active_at<=thresholdMin()*60000)return'在线';if(u.last_active_at&&dstr(u.last_active_at)===dstr(now))return'今日活跃';if(u.last_active_at&&now-u.last_active_at<30*DAY)return'近期活跃';return'长期未登录'}
function enrichUser(u,now){const act=db.prepare('SELECT COUNT(DISTINCT activity_date) days,MIN(first_active_at) first,MAX(last_active_at) last,SUM(duration_seconds) dur FROM user_activity WHERE user_id=?').get(u.id);
  const regMs=u.created_at?now-u.created_at:0;
  return{id:u.id,account:u.account,username:u.username,status:u.status,role:u.role,createdAt:u.created_at,registeredFor:u.created_at?(Math.floor(regMs/DAY)+'天 '+Math.floor(regMs%DAY/36e5)+'小时'):'未知',firstSeenAt:u.first_seen_at||act.first||null,lastLoginAt:u.last_login_at||null,lastActiveAt:u.last_active_at||act.last||null,lastActiveAgo:ago(u.last_active_at||act.last,now),loginCount:u.login_count||0,activeDays:act.days||0,activeDurationSeconds:act.dur||0,presenceStatus:userStatus(u,now)}}
const adminRouter=express.Router();
adminRouter.get('/site-stats/overview',(req,res)=>{const now=Date.now(),today=dayStart(now);
  aggregateDay(dstr(now));
  const launch=setting('launch_date','')||null;
  const firstUser=db.prepare('SELECT MIN(created_at) m FROM users').get().m;
  const launchTs=launch?Date.parse(launch+'T00:00:00+08:00'):(firstUser||now);
  const cnt=(sql,...a)=>db.prepare(sql).get(...a).c;
  const trend=[];for(let i=6;i>=0;i--){const d=dstr(now-i*DAY);trend.push(aggregateDay(d))}
  let hot=[],latestMsgs=[];
  try{hot=db.prepare('SELECT page_url,COUNT(*) views FROM visitor_visits WHERE visited_at>=? GROUP BY page_url ORDER BY views DESC LIMIT 8').all(now-30*DAY)}catch{}
  try{const t=cols('guestbook').length?'guestbook':(cols('board_messages').length?'board_messages':null);if(t)latestMsgs=db.prepare(`SELECT * FROM ${t} ORDER BY id DESC LIMIT 5`).all().map(r=>({id:r.id,name:r.name||r.nickname||r.username||'访客',content:String(r.content||r.message||'').slice(0,80),createdAt:r.created_at}))}catch{}
  const totalUv=cnt('SELECT COUNT(*) c FROM visitor_profiles');
  const daysRun=Math.max(1,Math.floor((today-dayStart(launchTs))/DAY)+1);
  res.json({code:0,data:{updatedAt:now,launchDate:launch,launchDateSource:launch?'后台设置':'首次注册记录（请在下方设置上线日期）',runningDays:daysRun,
    totalUsers:cnt('SELECT COUNT(*) c FROM users'),todayNew:cnt('SELECT COUNT(*) c FROM users WHERE created_at>=?',today),
    weekNew:cnt('SELECT COUNT(*) c FROM users WHERE created_at>=?',now-7*DAY),monthNew:cnt('SELECT COUNT(*) c FROM users WHERE created_at>=?',now-30*DAY),
    totalVisitors:totalUv,todayUv:cnt('SELECT COUNT(DISTINCT visitor_id) c FROM visitor_visits WHERE visited_at>=?',today),
    todayPv:cnt('SELECT COUNT(*) c FROM visitor_visits WHERE visited_at>=?',today),totalPv:cnt('SELECT COUNT(*) c FROM visitor_visits'),
    online:onlineCounts(now),todayActive:cnt('SELECT COUNT(DISTINCT user_id) c FROM user_activity WHERE activity_date=?',dstr(now)),
    avgDailyVisitors:Math.round(totalUv/daysRun*10)/10,avgActiveDays:(()=>{const r=db.prepare('SELECT AVG(days) a FROM (SELECT COUNT(DISTINCT activity_date) days FROM user_activity GROUP BY user_id)').get();return Math.round((r.a||0)*10)/10})(),
    trend7:trend,hotPages:hot,latestUsers:db.prepare('SELECT id,account,username,created_at,last_active_at,last_login_at,login_count,first_seen_at,status,role FROM users ORDER BY created_at DESC LIMIT 8').all().map(u=>enrichUser(u,now)),
    latestMessages:latestMsgs,settings:{launchDate:launch,onlineThresholdMinutes:thresholdMin(),dataRetentionDays:parseInt(setting('data_retention_days','90'),10)||90,privacyNotice:setting('privacy_notice','本站记录访问时间、页面与脱敏网络信息用于统计与安全，完整IP不公开保存展示；匿名访客数为估算。')},
    compliance:'不凭IP断言真实身份；同IP可能多人共用；完整IP仅哈希保存、页面脱敏显示。'}})});
adminRouter.post('/site-stats/settings',(req,res)=>{const b=req.body||{};
  if(b.launchDate!==undefined){if(b.launchDate&&!/^\d{4}-\d{2}-\d{2}$/.test(b.launchDate))return res.json({code:400,msg:'上线日期格式应为 YYYY-MM-DD'});setSetting('launch_date',b.launchDate||'')}
  if(b.onlineThresholdMinutes!==undefined){if(![3,5,10,15].includes(+b.onlineThresholdMinutes))return res.json({code:400,msg:'在线阈值只能选 3/5/10/15 分钟'});setSetting('online_threshold_minutes',+b.onlineThresholdMinutes)}
  if(b.dataRetentionDays!==undefined)setSetting('data_retention_days',Math.min(730,Math.max(7,+b.dataRetentionDays||90)));
  if(b.privacyNotice!==undefined)setSetting('privacy_notice',String(b.privacyNotice).slice(0,1000));
  audit(req,'settings',JSON.stringify(b).slice(0,150));res.json({code:0,msg:'已保存'})});
adminRouter.post('/site-stats/refresh',(req,res)=>{const r=aggregateDay(dstr(Date.now()));audit(req,'refresh');res.json({code:0,data:{updatedAt:Date.now(),today:r}})});
adminRouter.get('/site-stats/trend',(req,res)=>{const days=[7,30,90].includes(+req.query.days)?+req.query.days:7;const rows=[];
  for(let i=days-1;i>=0;i--)rows.push(aggregateDay(dstr(Date.now()-i*DAY)));
  const actDays=db.prepare('SELECT days,COUNT(*) users FROM (SELECT user_id,COUNT(DISTINCT activity_date) days FROM user_activity GROUP BY user_id) GROUP BY days ORDER BY days').all();
  res.json({code:0,data:{days,rows,activeDaysDistribution:actDays}})});
adminRouter.get('/site-stats/users',(req,res)=>{const now=Date.now();const q=String(req.query.q||'');const page=Math.max(1,+req.query.page||1),size=50;
  const where=q?'WHERE account LIKE ? OR username LIKE ?':'';const args=q?['%'+q+'%','%'+q+'%']:[];
  const total=db.prepare(`SELECT COUNT(*) c FROM users ${where}`).get(...args).c;
  const rows=db.prepare(`SELECT id,account,username,created_at,last_active_at,last_login_at,login_count,first_seen_at,status,role FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args,size,(page-1)*size);
  res.json({code:0,data:{total,page,rows:rows.map(u=>enrichUser(u,now))}})});
adminRouter.get('/site-stats/users/:id/activity',(req,res)=>{const rows=db.prepare('SELECT * FROM user_activity WHERE user_id=? ORDER BY activity_date DESC LIMIT 90').all(+req.params.id);res.json({code:0,data:rows})});
function visitorTag(v,now){const hour=db.prepare('SELECT COUNT(*) c FROM visitor_visits WHERE visitor_id=? AND visited_at>=?').get(v.id,now-36e5).c;
  if(hour>=60)return'异常高频';if(v.visit_count>=20)return'高频访问';if(v.visit_count>1)return'回访访客';return'陌生访客'}
adminRouter.get('/site-stats/visitors',(req,res)=>{const now=Date.now();const page=Math.max(1,+req.query.page||1),size=50;
  const total=db.prepare('SELECT COUNT(*) c FROM visitor_profiles').get().c;
  const rows=db.prepare(`SELECT p.*,u.account,u.username,(SELECT page_url FROM visitor_visits WHERE visitor_id=p.id ORDER BY id DESC LIMIT 1) last_page,
    (SELECT interval_seconds FROM visitor_visits WHERE visitor_id=p.id ORDER BY id DESC LIMIT 1) last_interval
    FROM visitor_profiles p LEFT JOIN users u ON u.id=p.user_id ORDER BY p.last_seen_at DESC LIMIT ? OFFSET ?`).all(size,(page-1)*size);
  res.json({code:0,data:{total,page,rows:rows.map(v=>({id:v.id,code:'V'+String(v.id).padStart(6,'0'),displayName:v.username||v.display_name,ipMasked:v.ip_masked,location:v.location_summary||'未知地区',firstSeenAt:v.first_seen_at,lastSeenAt:v.last_seen_at,lastAgo:ago(v.last_seen_at,now),lastInterval:v.last_interval==null?'首次访问':durText(v.last_interval),visitCount:v.visit_count,lastPage:v.last_page,registered:!!v.user_id,account:v.account||null,tag:visitorTag(v,now)}))}})});
adminRouter.get('/site-stats/visitors/:id',(req,res)=>{const v=db.prepare('SELECT * FROM visitor_profiles WHERE id=?').get(+req.params.id);if(!v)return res.json({code:404,msg:'访客不存在'});
  const visits=db.prepare('SELECT id,ip_masked,country,province,city,isp,page_url,referrer,device_type,browser,os,visited_at,previous_visited_at,interval_seconds,user_id FROM visitor_visits WHERE visitor_id=? ORDER BY visited_at DESC LIMIT 200').all(v.id)
    .map(x=>({...x,intervalText:x.interval_seconds==null?'首次访问':durText(x.interval_seconds)}));
  const ids=db.prepare('SELECT identity_type,identity_value,verified,source,confirmed_at FROM visitor_identities WHERE visitor_id=?').all(v.id);
  audit(req,'visitor_view','V'+v.id);res.json({code:0,data:{visitor:{id:v.id,code:'V'+String(v.id).padStart(6,'0'),displayName:v.display_name,ipMasked:v.ip_masked,location:v.location_summary,firstSeenAt:v.first_seen_at,lastSeenAt:v.last_seen_at,visitCount:v.visit_count,registered:!!v.user_id},visits,identities:ids}})});
adminRouter.get('/site-stats/visits',(req,res)=>{const where=[],args=[];
  if(req.query.date){const s=Date.parse(req.query.date+'T00:00:00+08:00');where.push('visited_at>=? AND visited_at<?');args.push(s,s+DAY)}
  if(req.query.page){where.push('page_url LIKE ?');args.push('%'+req.query.page+'%')}
  if(req.query.region){where.push('(country LIKE ? OR province LIKE ? OR city LIKE ?)');args.push('%'+req.query.region+'%','%'+req.query.region+'%','%'+req.query.region+'%')}
  const rows=db.prepare(`SELECT id,visitor_id,ip_masked,country,province,city,page_url,device_type,browser,os,visited_at,interval_seconds,user_id FROM visitor_visits ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY visited_at DESC LIMIT 200`).all(...args);
  res.json({code:0,data:rows})});
adminRouter.get('/site-stats/returning',(req,res)=>{const now=Date.now(),today=dayStart(now);
  const firstToday=db.prepare('SELECT COUNT(*) c FROM visitor_profiles WHERE first_seen_at>=?').get(today).c;
  const backToday=db.prepare('SELECT COUNT(DISTINCT visitor_id) c FROM visitor_visits WHERE visited_at>=? AND previous_visited_at IS NOT NULL').get(today).c;
  const avg=db.prepare('SELECT AVG(interval_seconds) a FROM visitor_visits WHERE interval_seconds IS NOT NULL').get().a;
  const regions=db.prepare("SELECT COALESCE(NULLIF(TRIM(country||' '||province||' '||city),''),'未知地区') region,COUNT(*) c FROM visitor_visits GROUP BY region ORDER BY c DESC LIMIT 10").all();
  const pages=db.prepare('SELECT page_url,COUNT(*) c FROM visitor_visits GROUP BY page_url ORDER BY c DESC LIMIT 10').all();
  const alerts=db.prepare('SELECT visitor_id,COUNT(*) c FROM visitor_visits WHERE visited_at>=? GROUP BY visitor_id HAVING c>=60 ORDER BY c DESC LIMIT 20').all(now-36e5);
  res.json({code:0,data:{firstToday,returningToday:backToday,avgReturnInterval:avg!=null?durText(avg):'暂无',active7d:db.prepare('SELECT COUNT(DISTINCT visitor_id) c FROM visitor_visits WHERE visited_at>=?').get(now-7*DAY).c,regions,pages,anomalyAlerts:alerts.map(a=>({visitor:'V'+String(a.visitor_id).padStart(6,'0'),visitsLastHour:a.c,note:'短时间高频，已有接口限流；请人工核查'}))}})});
adminRouter.get('/site-stats/export.csv',(req,res)=>{audit(req,'export');
  const rows=db.prepare('SELECT id,display_name,ip_masked,location_summary,first_seen_at,last_seen_at,visit_count,user_id FROM visitor_profiles ORDER BY id DESC LIMIT 5000').all();
  const csv='编号,显示名称,脱敏IP,地区,首次访问,最近访问,访问次数,是否注册\n'+rows.map(r=>['V'+String(r.id).padStart(6,'0'),r.display_name,r.ip_masked,r.location_summary,new Date(r.first_seen_at).toISOString(),new Date(r.last_seen_at).toISOString(),r.visit_count,r.user_id?'是':'否'].map(x=>'"'+String(x??'').replace(/"/g,'""')+'"').join(',')).join('\n');
  res.setHeader('Content-Type','text/csv; charset=utf-8');res.setHeader('Content-Disposition','attachment; filename="visitors.csv"');res.send('\ufeff'+csv)});
adminRouter.delete('/site-stats/visitors/:id',(req,res)=>{const id=+req.params.id;
  db.prepare('DELETE FROM visitor_visits WHERE visitor_id=?').run(id);db.prepare('DELETE FROM visitor_identities WHERE visitor_id=?').run(id);db.prepare('DELETE FROM visitor_profiles WHERE id=?').run(id);
  audit(req,'visitor_delete','V'+id);res.json({code:0,msg:'已删除该访客记录'})});
adminRouter.post('/site-stats/cleanup',(req,res)=>{const r=cleanup();audit(req,'cleanup',JSON.stringify(r));res.json({code:0,data:r})});
adminRouter.get('/site-stats/audit',(req,res)=>{res.json({code:0,data:db.prepare('SELECT * FROM site_stats_audit ORDER BY id DESC LIMIT 100').all()})});
const userRouter=express.Router();
userRouter.post('/site-stats/visit',(req,res)=>{const prof=recordVisit(req,(req.body&&req.body.page)||'/',(req.body&&req.body.title)||'');
  if(req._setAnon)res.setHeader('Set-Cookie','xc_anon='+req._setAnon+'; Path=/; Max-Age='+(180*86400)+'; SameSite=Lax; HttpOnly'+((req.secure||String(req.headers['x-forwarded-proto']||'').includes('https')||process.env.NODE_ENV==='production')?'; Secure':''));
  res.json({code:0,data:{visitor:prof?'V'+String(prof.id).padStart(6,'0'):null}})});
userRouter.get('/site-stats/privacy',(req,res)=>res.json({code:0,data:{notice:setting('privacy_notice','本站记录访问时间、页面与脱敏网络信息用于统计与安全，完整IP不公开；匿名访客数为估算。可联系站长查询/删除个人数据。')}}));
module.exports={adminRouter,userRouter,trackingMiddleware,recordVisit,touchActivity,_test:{maskIp,durText,aggregateDay,onlineCounts}};
