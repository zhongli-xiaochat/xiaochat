/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.18 安全加固层：CSP报告/自助解冻/脱敏工具/静态限流/Host校验 */
const express=require('express');const db=require('../db');const bcrypt=require('bcryptjs');
const {auth}=require('../middleware/auth');
db.exec(`CREATE TABLE IF NOT EXISTS csp_reports(id INTEGER PRIMARY KEY AUTOINCREMENT,ip TEXT,ua TEXT,body TEXT,created_at INTEGER);
CREATE TABLE IF NOT EXISTS sec1248_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER,action TEXT,detail TEXT,ip TEXT,created_at INTEGER)`);
const router=express.Router();const hits=new Map();const seen=new Map(); /* v1.23.51 同指纹10分钟只记1条，防CSP上报自激风暴 */
/* 5.0.54 安全报告整改：CSP端点未授权可写→大小8kb/类型白名单/IP每分钟1条/全局每分钟60条/同指纹1小时1条/落库截断2kb/表保留上限清理，超限静默204丢弃不写库，防刷满日志磁盘 */
let cspGlobal=[];
router.post('/csp-report',express.json({type:['application/json','application/csp-report','application/reports+json'],limit:'8kb'}),(req,res)=>{
 const now=Date.now();
 const ct=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
 if(!['application/json','application/csp-report','application/reports+json'].includes(ct))return res.status(204).end();
 cspGlobal=cspGlobal.filter(t=>now-t<60000);if(cspGlobal.length>=60)return res.status(204).end();
 const arr=(hits.get(req.ip)||[]).filter(t=>now-t<60000);if(arr.length>=1)return res.status(204).end();
 const fp=req.ip+'|'+JSON.stringify(req.body||{}).slice(0,300);if(seen.get(fp)&&now-seen.get(fp)<3600000)return res.status(204).end();
 seen.set(fp,now);if(seen.size>2000){for(const[k,v]of seen)if(now-v>=3600000)seen.delete(k);if(seen.size>2000)seen.clear();}
 arr.push(now);hits.set(req.ip,arr);if(hits.size>5000){for(const[k,v]of hits)if(!v.length||now-v[v.length-1]>=60000)hits.delete(k);}
 cspGlobal.push(now);
 try{db.prepare('INSERT INTO csp_reports(ip,ua,body,created_at) VALUES(?,?,?,?)').run(req.ip,String(req.headers['user-agent']||'').slice(0,160),JSON.stringify(req.body||{}).slice(0,2000),now);
 db.prepare('DELETE FROM csp_reports WHERE id NOT IN (SELECT id FROM csp_reports ORDER BY id DESC LIMIT 5000)').run();}catch{}
 res.status(204).end();});
/* 自助解冻：本人登录态+支付密码或登录密码验证；仅自动冻结可自助，管理员冻结须申诉；自动过期24h */
router.post('/wallet/self-unfreeze',auth,async(req,res)=>{
 const risk=require('../utils/risk');const info=risk.walletFreezeInfo(req.userId);
 if(!info.frozen)return res.json({ok:true,msg:'钱包未冻结，无需解冻'});
 const autoExpired=info.frozen_by==='auto'&&info.frozen_at&&Date.now()-info.frozen_at>24*3600000;
 if(autoExpired){risk.unfreezeWallet(req.userId,{by:'auto_expire'});audit(req,'self_unfreeze_expire','自动冻结超24小时自动过期解冻');return res.json({ok:true,msg:'冻结已自动过期并解除'});}
 if(info.frozen_by!=='auto')return res.status(403).json({msg:'该冻结由管理员设置，不能自助解除；请联系站长申诉，说明账号与情况',code:'ADMIN_FROZEN'});
 const pw=String((req.body||{}).pay_password||(req.body||{}).payPassword||(req.body||{}).password||'');
 if(!pw)return res.status(400).json({msg:'还差一步：请输入支付密码验证本人，验证通过立即解冻',need_password:true});
 /* 支付密码必须走 wallet.checkPayPw 统一计数/锁定：旧版直比 bcrypt 绕过
    5 次锁定，令牌被盗后可在此无限猜 6 位支付密码。登录密码仍作备用
    （非 6 位时 checkPayPw 只回格式错不计数，不误伤）。错误统一 400+PAY_PW，
    401 只留给登录失效（与钱包域全站口径一致）。 */
 let ok=false;try{ok=!!require('./wallet').checkPayPw(req.userId,pw).ok;}catch{}
 if(!ok){const u=db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.userId);
  try{if(u)ok=await require('../utils/crypto1279').verifyPassword(pw,u.password_hash);}catch{}}
 if(!ok){audit(req,'self_unfreeze_fail','密码验证失败');return res.status(400).json({msg:'密码不正确，钱包仍冻结；请确认支付密码后重试，多次失败请联系站长',code:'PAY_PW'});}
 risk.unfreezeWallet(req.userId,{by:'self'});audit(req,'self_unfreeze','本人验证通过自助解冻');res.json({ok:true,msg:'已解冻，风险分已清零'});});
router.get('/wallet/freeze-status',auth,(req,res)=>{const i=require('../utils/risk').walletFreezeInfo(req.userId);res.json({frozen:!!i.frozen,reason:i.reason||'',frozen_at:i.frozen_at||0,can_self_unfreeze:i.frozen&&i.frozen_by==='auto',auto_expire_at:i.frozen_by==='auto'&&i.frozen_at?i.frozen_at+24*3600000:0});});
function audit(req,action,detail){try{db.prepare('INSERT INTO sec1248_audit(uid,action,detail,ip,created_at) VALUES(?,?,?,?,?)').run(req.userId||0,action,detail,req.ip||'',Date.now());}catch{}}
/* Host白名单：env XC_ALLOWED_HOSTS 逗号分隔；未配置时仅拒明显非法（IP直连的admin/api探测由文档层处理），配置后非法Host 444等价断开 */
function hostGuard(req,res,next){const allow=(process.env.XC_ALLOWED_HOSTS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 if(!allow.length)return next();const host=String(req.headers.host||'').toLowerCase().split(':')[0];
 if(allow.includes(host)||host==='localhost'||host==='127.0.0.1')return next();return res.status(444).end();}
/* 静态单IP并发/速率兜底 */
const conn=new Map();function staticGuard(req,res,next){if(!/\.(js|css|woff2?|png|jpe?g|webp|svg|mp4)$/i.test(req.path))return next();
 const n=(conn.get(req.ip)||0)+1;if(n>24)return res.status(429).json({msg:'下载连接过多，请稍后再试'});conn.set(req.ip,n);
 let done=false;const dec=()=>{if(done)return;done=true;conn.set(req.ip,Math.max(0,(conn.get(req.ip)||1)-1));};res.on('finish',dec);res.on('close',dec);next();}
const ERR_CN=[[/Unexpected file field/i,'上传字段不对：请重新选择文件后重试'],[/LIMIT_FILE_SIZE|File too large/i,'文件太大了：请压缩或换小一点的文件'],[/released/i,'该记录已处理，不能重复操作'],[/multer/i,'上传失败：请检查文件后重试'],[/SQLITE|database/i,'服务暂时忙，请稍后再试'],[/ENOENT|no such file/i,'文件不存在或已过期'],[/jwt|token/i,'登录已过期，请重新登录']];
function cnError(msg){let s=String(msg||'');for(const[re,cn]of ERR_CN)if(re.test(s))return cn;if(/[A-Za-z]{4,}/.test(s)&&!/[\u4e00-\u9fff]/.test(s))return '操作失败，请检查后重试；仍不行请联系站长';return s.replace(/\([a-z_]+\)/g,'').slice(0,200);}
module.exports={router,hostGuard,staticGuard,cnError};
