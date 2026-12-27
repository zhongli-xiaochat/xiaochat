/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.15 第三轮补测：做市机器人成交明细/新闻流/排行榜战报/种子场次（纯站内虚拟，机器人明示） */
const express = require('express');
const db = require('../db');
const { auth} = require('../middleware/auth');
const router = express.Router();
db.exec(`CREATE TABLE IF NOT EXISTS bot_trades1245(id INTEGER PRIMARY KEY AUTOINCREMENT,bot TEXT,action TEXT,code TEXT,name TEXT,qty REAL,price_cents INTEGER,amount_cents INTEGER,created_at INTEGER);
CREATE TABLE IF NOT EXISTS bot_news1245(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT,code TEXT,shock_bp INTEGER,created_at INTEGER);`);
const BOTS=[['稳健型·老张',100,500],['激进型·小李',1000,5000],['套利型·程序',200,800],['散户·阿明',50,300],['大鳄·K',8000,30000]];
const SYMS=[['COMET','彗星币',478],['MOON','月亮币',1200],['600519','贵州茅台',150000],['AAPL','Apple',165000],['00700','腾讯控股',37000],['002594','比亚迪',26000],['USD/CNY','美元/人民币',720]];
function enabled(){try{const r=db.prepare("SELECT value FROM site_settings WHERE key='seed1244_enabled'").get();return!(r&&r.value==='0');}catch{return true;}}
function botTick(n){if(!enabled())return 0;let made=0;const t=Date.now();
for(let i=0;i<(n||3);i++){const b=BOTS[Math.floor(Math.random()*BOTS.length)],s=SYMS[Math.floor(Math.random()*SYMS.length)];
const qty=Math.round((b[1]+Math.random()*(b[2]-b[1]))*100)/100;
const price=Math.max(1,Math.round(s[2]*(1+(Math.random()-0.5)*0.02)));
db.prepare('INSERT INTO bot_trades1245(bot,action,code,name,qty,price_cents,amount_cents,created_at) VALUES(?,?,?,?,?,?,?,?)')
.run(b[0],Math.random()<0.55?'买入':'卖出',s[0],s[1],qty,price,Math.round(qty*price),t-i*7000);made++;}
const last=db.prepare('SELECT MAX(created_at) m FROM bot_news1245').get().m||0;
if(t-last>60000){const pool=[['贵州茅台宣布回购股份，股价走高','600519',350],['央行降准，流动性宽松','USD/CNY',120],
['Apple尾盘突发大单买入','AAPL',600],['腾讯控股生态合作溢价','00700',500],['高波动币种短线回撤','COMET',-400]];
const p=pool[Math.floor(Math.random()*pool.length)];
db.prepare('INSERT INTO bot_news1245(title,code,shock_bp,created_at) VALUES(?,?,?,?)').run(p[0],p[1],p[2],t);}
return made;}
function seedAll(){if(!enabled())return;try{
botTick(5);
// 竞速场种子（加密+外汇共用 arena_races）
const open=db.prepare("SELECT COUNT(*) c FROM arena_races WHERE status IN ('open','running')").get().c;
for(let i=open;i<3;i++){const t=Date.now();
db.prepare("INSERT INTO arena_races(minutes,entry_cents,status,starts_at,ends_at,created_by,created_at) VALUES(?,?, 'open',?,?, 'seed1245',?)")
.run([3,5,10][i%3],10000,t,t+[3,5,10][i%3]*60000,t);}
// 股权拍卖/要约/提案/质押/转让种子（机器人卖家 id=0 系统种子）
const t=Date.now();
const cnt=(sql)=>db.prepare(sql).get().c;
if(cnt("SELECT COUNT(*) c FROM eq_auctions WHERE status='open'")<20){
const ins=db.prepare(`INSERT INTO eq_auctions(seller_id,market,code,qty_micro,start_price_cents,increment_cents,current_price_cents,status,created_at,ends_at) VALUES(0,?,?,?,?,?,?,'open',?,?)`);
const cos=[['sse','600519',150000],['hkex','00700',37000],['nasdaq','AAPL',165000],['szse','002594',26000]];
for(let i=cnt("SELECT COUNT(*) c FROM eq_auctions WHERE status='open'");i<20;i++){const c=cos[i%4];
ins.run(c[0],c[1],(i+1)*100*1000000,c[2],100,c[2],t,t+30*60000+i*60000);}}
if(cnt("SELECT COUNT(*) c FROM eq_tenders WHERE status='open'")<3){
const ins=db.prepare(`INSERT INTO eq_tenders(acquirer_id,market,code,price_cents,target_qty_micro,status,created_at,ends_at) VALUES(0,?,?,?,?,'open',?,?)`);
[['sse','600519',160000],['hkex','00700',39000],['szse','002594',28000]].forEach(c=>ins.run(c[0],c[1],c[2],10000*1000000,t,t+86400000));}
if(cnt("SELECT COUNT(*) c FROM eq_meetings WHERE status='voting'")<3){
const ins=db.prepare(`INSERT INTO eq_meetings(proposer_id,market,code,title,proposal_type,status,created_at,vote_ends_at) VALUES(0,?,?,?,?,'voting',?,?)`);
[['sse','600519','年度分红方案表决','dividend'],['hkex','00700','回购股份授权提案','buyback'],['szse','002594','扩产投资计划表决','investment']].forEach(c=>ins.run(c[0],c[1],c[2],c[3],t,t+86400000));}
if(cnt("SELECT COUNT(*) c FROM eq_transfers WHERE status='open'")<5){
const ins=db.prepare(`INSERT INTO eq_transfers(seller_id,market,code,qty_micro,price_cents,status,created_at,expires_at) VALUES(0,?,?,?,?,'open',?,?)`);
for(let i=0;i<5;i++)ins.run('sse','600519',(i+1)*100*1000000,148000,t,t+86400000);}
// 现实同名币（站内虚拟，标注非真实加密资产）
const coins=[['BTC','比特币（站内虚拟）',72000000],['ETH','以太坊（站内虚拟）',2600000],['USDT','泰达币（站内虚拟）',720],['BNB','币安币（站内虚拟）',430000],['SOL','Solana（站内虚拟）',140000],['XRP','瑞波币（站内虚拟）',450],['DOGE','狗狗币（站内虚拟）',110]];
for(const c of coins){if(!db.prepare('SELECT id FROM arena_coins WHERE code=?').get(c[0])){
db.prepare(`INSERT INTO arena_coins(code,name,desc,supply,price_cents,vol_bp,listed,status,zone,traits,open_cents,high_cents,low_cents,open_day,last_tick_at,created_by,created_at,updated_at)
VALUES(?,?, '站内虚拟同名币，非真实加密资产，不构成投资建议',100000000,?,800,1,'active','normal','{}',?,?,?,date('now'),?,'seed1245',?,?)`)
.run(c[0],c[1],c[2],c[2],c[2],c[2],t,t,t);}}
}catch(e){}}
router.get('/feed',auth,(req,res)=>{seedAll();
const trades=db.prepare('SELECT * FROM bot_trades1245 ORDER BY id DESC LIMIT 30').all();
const news=db.prepare('SELECT * FROM bot_news1245 ORDER BY id DESC LIMIT 20').all();
/* fix1298 盈亏真账:我的=持仓市值(override价或成本价)-成本;机器人=bot_trades1245卖出-买入净现金流,不再公式现编 */
let pnl=0;try{const hs=db.prepare('SELECT h.qty_micro,h.avg_price_cents,h.cost_cents,COALESCE(o.price_cents,0) ov FROM fx_company_holdings h LEFT JOIN fx_company_override o ON o.market=h.market AND o.code=h.code WHERE h.user_id=?').all(req.userId);
pnl=Math.round(hs.reduce((s,h)=>s+((Number(h.qty_micro)||0)/1e6)*((h.ov>0?h.ov:h.avg_price_cents)||0)-(Number(h.cost_cents)||0),0));}catch{}
const botPnl={};try{for(const r of db.prepare("SELECT bot,SUM(CASE WHEN action='卖出' THEN amount_cents ELSE -amount_cents END) s FROM bot_trades1245 GROUP BY bot").all())botPnl[r.bot]=r.s||0;}catch{}
const board=BOTS.map(b=>({name:b[0],pnl_cents:Math.round(botPnl[b[0]]||0),bot:true}));
board.push({name:'我',pnl_cents:pnl||0,me:true});board.sort((a,b)=>b.pnl_cents-a.pnl_cents);
res.json({trades,news,leaderboard:board,note:'机器人为站内虚拟做市，明示标注；非真实市场成交'});});
router.post('/tick',auth,(req,res)=>{const u=db.prepare('SELECT role FROM users WHERE id=?').get(req.userId);if(!u||!['owner','admin'].includes(u.role))return res.status(403).json({code:403,msg:'行情机器人只能由站长/管理员触发'});res.json({made:botTick(3)});}); /* fix1301 普通用户可触发 botTick 改管理员门，保留运维手动触发 */
module.exports={router,seedAll,botTick};
