/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.13 报告整改：防白页/股票资金抽屉/入口可达/象棋画布兜底/协议五项选择保存 */
(function(){'use strict';
/* 4) about:blank 全局拦截：空 href、javascript:、about:blank、target 误开一律拦下，不白页不重登 */
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a');if(!a)return;
 var h=a.getAttribute('href');
 if(!h||h==='#'||/^about:blank/i.test(h)||/^javascript:\s*(void|;|$)/i.test(h)){e.preventDefault();return;} /* v1.23.17 bugfix: 只防白页不 stopPropagation，否则协议/忘记密码/扫码登录 onclick 被拦死 */
 if(/^javascript:/i.test(h)){e.preventDefault();return;}
},true);
var _open=window.open;
window.open=function(u){if(!u||u==='about:blank'||u==='#'){return null;}return _open.apply(window,arguments);};
if(location.href==='about:blank'){try{location.replace('/');}catch(e){}}
/* 1) 股票资金抽屉：入金/出金(股票账户+交易账户)/持仓/委托/流水，股票页常驻按钮 */
function Y(c){return '¥'+((Number(c)||0)/100).toFixed(2);}
async function transfer1243(kind,dir){
 var amt=await uiPrompt(dir==='in'?'入金金额（元，从钱包转入）':'出金金额（元，转回钱包）');if(!amt)return;
 var cents=Math.round(Number(amt)*100);if(!(cents>0)){toast('金额不对');return;}
 var pw=await pinPadAsk({title:(kind==='stock'?'股票账户':'交易账户')+(dir==='in'?'入金':'出金'),sub:'输入支付密码确认'});if(pw===null)return;
 var url=kind==='stock'?'/api/stock/transfer':'/api/trade118/transfer';
 var r=await api(url,{method:'POST',body:{dir:dir,amount_cents:cents,pay_password:pw,idem_key:'fd1243-'+Date.now()+'-'+Math.random().toString(36).slice(2,9)}}).catch(function(e){toast(window.uiErrText38?uiErrText38(e):(e.message||'失败'));return null;});
 if(r){toast(dir==='in'?'入金成功':'出金成功，已回钱包');openStockFund1243();if(window.loadStockHome116)loadStockHome116();}
}
window.openStockFund1243=async function(){
 var ov=await api('/api/stock/overview').catch(function(){return null;});
 var t118=await api('/api/trade118/account').catch(function(){return null;});
 var orders=await api('/api/stock2/orders').catch(function(){return [];});
 var ledger=await api('/api/stock/ledger?size=20').catch(function(){return {items:[]};});
 var a=ov&&ov.account,mg=(ov&&ov.margin)||{};
 var holds=(ov&&ov.holdings)||[];
 var tAcc=t118&&(t118.data||t118);
 var ordList=Array.isArray(orders)?orders:(orders.items||orders.orders||[]);
 openModal('<h3>资金账户</h3>'
 +'<div class="board-item"><b>股票账户</b><div class="b-meta">可用现金 '+Y(a?a.cash_cents:0)+' · 保证金占用 '+Y(mg.occupied_cents||0)+' · 持仓市值 '+Y(holds.reduce(function(s,h){return s+(h.value_cents||0);},0))+' · 总权益 '+Y(ov?ov.equity_cents:0)+'</div>'
 +'<div style="display:flex;gap:8px;margin-top:8px;"><button class="primary small" id="fdStockIn">从钱包转入</button><button class="ghost small" id="fdStockOut">转出到钱包</button></div></div>'
 +'<div class="board-item"><b>统一交易账户</b><div class="b-meta">可用现金 '+Y(tAcc?tAcc.cash_cents:0)+' · 冻结 '+Y(tAcc?tAcc.frozen_cents:0)+' · 总权益 '+Y(tAcc?(tAcc.equity_cents||tAcc.net_equity_cents):0)+'</div>'
 +'<div style="display:flex;gap:8px;margin-top:8px;"><button class="primary small" id="fdTradeIn">从钱包转入</button><button class="ghost small" id="fdTradeOut">转出到钱包</button></div></div>'
 +'<div class="stk-sec-t" style="margin-top:10px;">我的持仓（'+holds.length+'）</div>'
 +(holds.map(function(h){return '<div class="board-item stk-row"><span><b>'+esc(h.name)+'</b> <span class="b-meta">'+h.shares+'股 · 市值 '+Y(h.value_cents)+'</span></span><span class="stk-num">'+Y(h.pnl_cents)+'</span></div>';}).join('')||'<div class="empty-tip">暂无持仓</div>')
 +'<div class="stk-sec-t" style="margin-top:10px;">我的委托（'+ordList.length+'）</div>'
 +(ordList.slice(0,10).map(function(o){return '<div class="board-item"><span class="b-meta">'+esc(o.code_key||o.code||'')+' '+esc(o.side||'')+' '+esc(String(o.shares||o.qty||''))+'股 · '+esc(o.status||'pending')+'</span></div>';}).join('')||'<div class="empty-tip">暂无委托</div>')
 +'<div class="stk-sec-t" style="margin-top:10px;">保证金流水</div>'
 +((ledger.items||[]).slice(0,15).map(function(l){return '<div class="board-item"><span class="b-meta">'+new Date(l.created_at).toLocaleString('zh-CN')+' · '+esc(l.type||'')+' '+esc(l.note||'')+'</span><span class="stk-num" style="float:right;">'+Y(l.amount_cents)+'</span></div>';}).join('')||'<div class="empty-tip">暂无流水</div>')
 +'<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
 var bind=function(id,kind,dir){var el=document.getElementById(id);if(el)el.onclick=function(){transfer1243(kind,dir);};};
 bind('fdStockIn','stock','in');bind('fdStockOut','stock','out');bind('fdTradeIn','trade','in');bind('fdTradeOut','trade','out');
};
function injectFundBtn(){var page=document.getElementById('pageStock');if(!page||document.getElementById('stockFundBtn1243'))return;
 var bar=page.querySelector('.page-head,.stk-head,header')||page.firstElementChild;if(!bar)return;
 var b=document.createElement('button');b.type='button';b.id='stockFundBtn1243';b.className='primary small';b.textContent='资金';
 b.style.cssText='position:absolute;right:12px;top:10px;z-index:50;';
 b.onclick=function(){openStockFund1243();};page.style.position=page.style.position||'relative';page.appendChild(b);}
/* 战争/拍卖/众筹/定投/联机/快刷/直播入口可达：发现页补齐并改名明示 */
function injectEntries(){
 document.querySelectorAll('.wx-entry').forEach(function(el){
  if(/通胀与全球局势/.test(el.textContent)&&!/战争/.test(el.textContent)){el.childNodes.forEach(function(n){if(n.nodeType===3&&/通胀/.test(n.textContent))n.textContent='全球战争模拟 · 通胀与局势';});}
 });
 var groups=document.querySelectorAll('.wx-group');if(!groups.length)return;
 var host=null;groups.forEach(function(g){if(/金融中心|炒股/.test(g.textContent))host=g;});if(!host)host=groups[0];
 [['拍卖行','openAuction35','openAuctionF11'],['众筹','openCrowdF11'],['定投计划','openDingtouF11'],['全球战争模拟','openEcon120'],['联机对战','openGames17'],['快刷','openKuaishuai'],['直播','openLiveList27']].forEach(function(it){
  var exists=false;document.querySelectorAll('.wx-entry').forEach(function(el){if(el.textContent.indexOf(it[0])>=0)exists=true;});
  if(exists||document.getElementById('entry1243-'+it[1]))return;
  var d=document.createElement('div');d.className='wx-entry';d.id='entry1243-'+it[1];
  d.innerHTML='<span class="wx-ico"></span>'+it[0]+'<i>›</i>';
  d.onclick=function(){var fn=window[it[1]]||(it[2]&&window[it[2]]);if(fn)fn();else if(window.toast)toast('加载中，请稍后再试');};
  host.appendChild(d);});
}
/* 象棋棋盘 canvas 宽高为 0 不崩：给零尺寸 canvas 兜底尺寸并触发 resize */
function fixChessCanvas(){document.querySelectorAll('canvas').forEach(function(c){
 if(!c.width||!c.height){c.width=c.clientWidth||360;c.height=c.clientHeight||400;}
 if(c.clientWidth===0){c.style.width='min(92vw,420px)';c.style.height='auto';c.style.aspectRatio='9/10';}});}
/* 协议五项选择保存（可撤回：设置里改开关同步此记录） */
window.xcConsent1243=function(){try{return JSON.parse(localStorage.getItem('xc_consent1243')||'{}');}catch(e){return{};}};
function saveConsent(){var g=function(id){var el=document.getElementById(id);return !!(el&&el.checked);};
 var rec={base:g('agreeBox'),privacy:g('agreePrivacy1242'),face:g('agreeBio1242'),location:g('agreeLoc1243'),device:g('agreeDev1243'),at:Date.now()};
 try{localStorage.setItem('xc_consent1243',JSON.stringify(rec));
  if(rec.face)localStorage.setItem('xc_face_privacy_agreed','1');else localStorage.removeItem('xc_face_privacy_agreed');
  localStorage.setItem('xc_loc_optin',rec.location?'1':'0');
  localStorage.setItem('xc_collect_optin',rec.device?'1':'0');}catch(e){}}
document.addEventListener('change',function(e){if(/agree/.test(e.target.id||''))saveConsent();});
var obs=new MutationObserver(function(){injectFundBtn();injectEntries();fixChessCanvas();});
function start(){injectFundBtn();injectEntries();fixChessCanvas();obs.observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
