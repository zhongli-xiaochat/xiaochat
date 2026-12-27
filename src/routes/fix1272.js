/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.41 后台全测整改：BigInt安全/孤儿钱包/AI配对/中文可视化数据 */
const express=require('express');const db=require('../db');
const {adminAuth,isOwner,requirePerm}=require('../middleware/admin-auth');
function safeJson(req,res,next){const orig=res.json.bind(res);res.json=(body)=>{try{return orig(JSON.parse(JSON.stringify(body,(k,v)=>typeof v==='bigint'?v.toString():v)));}catch{try{return orig({code:500,msg:'响应数据异常'});}catch{return orig({});}}};next();} /* fix1299 循环引用不打挂全站响应 */
function orphanWallets(){try{return db.prepare(`SELECT CAST(w.user_id AS TEXT) user_id,CAST(w.balance_cents AS TEXT) balance_cents FROM wallets w LEFT JOIN users u ON u.id=w.user_id WHERE u.id IS NULL ORDER BY ABS(w.balance_cents) DESC LIMIT 100`).all();}catch{return[];}}
function aiPairCheck(baseUrl,model){const u=String(baseUrl||'').toLowerCase(),m=String(model||'').toLowerCase();const rules=[['bigmodel.cn','glm','智谱接口只能配智谱模型（glm开头），当前模型名不匹配会404'],['moonshot.cn','kimi','Kimi接口只能配Kimi模型（kimi开头），当前模型名不匹配会404'],['openai.com','gpt','OpenAI接口只能配GPT模型'],['deepseek.com','deepseek','DeepSeek接口只能配DeepSeek模型']];for(const[host,prefix,msg]of rules){if(u.includes(host)&&m&&!m.startsWith(prefix))return{ok:false,msg:msg+'。文本槽与视觉槽请分开建两个配置，各填自家地址、模型和密钥。'};}return{ok:true,msg:'地址与模型配对正常'};}
const adminRouter=express.Router();adminRouter.use(adminAuth,requirePerm('wallet')); /* fix1288 孤儿钱包须钱包权限 */
adminRouter.get('/orphan-wallets',(req,res)=>{const items=orphanWallets();res.json({code:0,data:{items,count:items.length,note:'孤儿钱包=不属于任何现存用户的钱包记录。不会自动删除，站长确认后点清理。金额以字符串显示防溢出。'}});});
adminRouter.post('/orphan-wallets/clean',(req,res)=>{if(!isOwner(req.admin))return res.status(403).json({code:403,msg:'只有站长能清理孤儿钱包'});if((req.body||{}).confirm!=='清理孤儿钱包')return res.status(400).json({code:400,msg:'请二次确认：输入「清理孤儿钱包」'});const items=orphanWallets();let deleted=0;for(const it of items){deleted+=db.prepare('DELETE FROM wallets WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM users WHERE id=wallets.user_id)').run(it.user_id).changes;}try{require('../utils/admin-log').writeLog(req.admin.id,'orphan_wallet_clean','wallet',0,{deleted},req.ip);}catch{}res.json({code:0,data:{deleted,msg:'已清理 '+deleted+' 条孤儿钱包，对账/资产/账本接口恢复'}});});
adminRouter.get('/overview-cn',(req,res)=>{const q=(sql)=>{try{return db.prepare(sql).get().c;}catch{return 0;}};let alerts=0;try{alerts=db.prepare("SELECT COUNT(*) c FROM sec_alerts").get().c;}catch{}res.json({code:0,data:{用户总数:q('SELECT COUNT(*) c FROM users'),孤儿钱包:orphanWallets().length,安全告警:alerts,待发邮件:q("SELECT COUNT(*) c FROM mail_queue WHERE status='pending'"),前端错误:q('SELECT COUNT(DISTINCT fingerprint) c FROM client_error_logs'),说明:'全部中文大数字卡片，字母代码已翻译成人话'}});});
module.exports={safeJson,orphanWallets,aiPairCheck,adminRouter};
