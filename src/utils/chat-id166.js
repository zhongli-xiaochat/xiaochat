/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.166 小聊号：验证码注册随机数字(≤6位) + 改ID唯一/保留词/冷却 */
const crypto=require('crypto');
const RESERVED=new Set(['admin','administrator','root','system','official','xiaochat','support','service','help','客服','官方','小聊','小聊项目','站长','管理员','系统','10000','10086','10010','110','119','120','12345','123456','000000','111111','888888','666666']);
function ensure(db){try{db.exec("CREATE TABLE IF NOT EXISTS custom_id_history(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,old_id TEXT,new_id TEXT,created_at INTEGER)");}catch{} try{db.exec('ALTER TABLE users ADD COLUMN custom_id_changed_at INTEGER DEFAULT 0');}catch{}}
function taken(db,cid,exceptUid){ensure(db);const c=String(cid);
 if(db.prepare('SELECT id FROM users WHERE (custom_id=? COLLATE NOCASE OR account=? COLLATE NOCASE OR CAST(id AS TEXT)=?) AND id!=?').get(c,c,c,exceptUid||0))return true;
 const h=db.prepare('SELECT user_id,created_at FROM custom_id_history WHERE old_id=? COLLATE NOCASE ORDER BY id DESC LIMIT 1').get(c);
 if(h&&h.user_id!==(exceptUid||0)&&Date.now()-h.created_at<90*864e5)return true;return false;}
function genNumericId(db){ensure(db);for(let i=0;i<200;i++){const len=i<80?6:5;const n=crypto.randomInt(Math.pow(10,len-1),Math.pow(10,len));const s=String(n);if(RESERVED.has(s))continue;if(!taken(db,s,0))return s;}throw new Error('小聊号分配失败，请重试');}
function validate(db,cid,exceptUid){const c=String(cid||'').trim();
 if(!/^[A-Za-z0-9_\u4e00-\u9fa5]{4,20}$/.test(c))return{ok:false,msg:'小聊号需为 4-20 位字母、数字、下划线或汉字'};
 if(RESERVED.has(c.toLowerCase())||RESERVED.has(c))return{ok:false,msg:'这个小聊号为系统保留，不能使用'};
 if(/^\d+$/.test(c)&&c.length>6)return{ok:false,msg:'纯数字小聊号不超过 6 位'};
 if(taken(db,c,exceptUid))return{ok:false,msg:'这个小聊号已被别人用了，换一个'};
 return{ok:true,cid:c};}
function cooldownDays(db){try{const r=db.prepare("SELECT value FROM site_settings WHERE key='custom_id_cooldown_days'").get();const n=r?Number(r.value):30;return Number.isFinite(n)?Math.max(0,Math.min(365,n)):30;}catch{return 30;}}
function change(db,uid,cid){ensure(db);const v=validate(db,cid,uid);if(!v.ok)return v;
 const u=db.prepare('SELECT custom_id,custom_id_changed_at FROM users WHERE id=?').get(uid);if(!u)return{ok:false,msg:'用户不存在'};
 if(u.custom_id&&u.custom_id.toLowerCase()===v.cid.toLowerCase())return{ok:true,cid:u.custom_id,unchanged:true};
 const days=cooldownDays(db),last=u.custom_id_changed_at||0;
 if(days>0&&last&&Date.now()-last<days*864e5){const left=Math.ceil((days*864e5-(Date.now()-last))/864e5);return{ok:false,msg:`小聊号 ${days} 天内只能改一次，还需等待 ${left} 天`};}
 try{if(taken(db,v.cid,uid))throw new Error('taken');db.exec('BEGIN');try{db.prepare('UPDATE users SET custom_id=?,custom_id_changed_at=? WHERE id=?').run(v.cid,Date.now(),uid);db.prepare('INSERT INTO custom_id_history(user_id,old_id,new_id,created_at) VALUES (?,?,?,?)').run(uid,u.custom_id||'',v.cid,Date.now());db.exec('COMMIT');}catch(e2){try{db.exec('ROLLBACK');}catch{}throw e2;}}
 catch(e){if(String(e.message).includes('taken')||String(e.message).includes('UNIQUE'))return{ok:false,msg:'这个小聊号已被别人用了，换一个'};throw e;}
 return{ok:true,cid:v.cid,cooldown_days:days};}
module.exports={genNumericId,validate,change,cooldownDays,RESERVED};
