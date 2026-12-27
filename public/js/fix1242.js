/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.12 融合整改：审查上传补丁后并入源码（无外联/无凭据），根因修复优先 */
(function(){'use strict';
function clampQuote(o){o=o||{};var prev=Number(o.prevClose||o.prev||0),p=Number(o.price||0);if(!prev)return{price:p,changed:false};
 var b=String(o.board||'A').toUpperCase(),cap=.10;
 if(b==='ST')cap=.05;else if(b==='STAR'||b==='GEM'||b==='创业板'||b==='科创板')cap=.20;else if(b==='INDEX'||b==='指数')cap=.03;else if(b==='US'||b==='HK')cap=99;
 var up=+(prev*(1+cap)).toFixed(2),down=+(prev*(1-cap)).toFixed(2),fixed=cap>=99?p:Math.min(Math.max(p,down),up);
 return{price:fixed,up:up,down:down,cap:cap,limitUp:cap<99&&fixed>=up,limitDown:cap<99&&fixed<=down,changed:fixed!==p};}
var snapshot1242=null;
function quoteSnapshot(q){ /* 盘口与头部共用同一快照 */
 if(q){var c=clampQuote(q);snapshot1242=Object.assign({},q,{price:c.price,clamped:c});}
 return snapshot1242;}
function scanDeadButtons(){var bad=[];document.querySelectorAll('[onclick]').forEach(function(el){
 var raw=el.getAttribute('onclick')||'',m=raw.match(/^\s*([A-Za-z_$][\w$]*)\s*\(/);if(!m)return;
 if(typeof window[m[1]]!=='function')bad.push({fn:m[1],text:(el.innerText||'').replace(/\n/g,'/').slice(0,30)});});
 if(bad.length)console.warn('[XCFix] 死按钮',bad);else console.log('[XCFix] 没有死按钮');return bad;}
async function guardPayPin(onHasPin){var has=false;
 try{var r=await fetch('/api/wallet/pin/status',{credentials:'include',headers:{Authorization:'Bearer '+(localStorage.getItem('xc_token')||'')}});
  var j=await r.json();has=!!(j&&(j.hasPin||j.has_pin||(j.data&&(j.data.hasPin||j.data.has_pin))));}catch(e){}
 if(has){onHasPin&&onHasPin();return true;}
 window.__xcPendingPay=onHasPin;
 if(typeof window.openSetPayPin==='function')window.openSetPayPin();
 else if(typeof window.toast==='function')window.toast('请先设置 6 位支付密码，设置完自动继续');
 return false;}
window.xcAfterPinSet=function(){var fn=window.__xcPendingPay;window.__xcPendingPay=null;if(typeof fn==='function')fn();};
function tidy(){var tabs=document.querySelectorAll('.wx-tabs');for(var i=1;i<tabs.length;i++)tabs[i].remove();
 document.querySelectorAll('.modal').forEach(function(m){m.style.background='';m.classList.add('xc-solid1242');});}
function connState(s){var el=document.getElementById('xcConn1242');if(!el){el=document.createElement('span');el.id='xcConn1242';el.className='conn1242';
  var host=document.querySelector('.chat-head,[class*=chat-head],header');if(host)host.appendChild(el);else return;}
 el.textContent=s==='on'?'':s==='off'?'已断开，重连中…':'连接中…';el.style.display=s==='on'?'none':'';el.dataset.state=s;} /* v1.23.23 已连接字样去掉，只异常时提示 */
function isMinor(){try{if(localStorage.getItem('xc_teen_mode')==='1')return true;
 var u=JSON.parse(localStorage.getItem('xc_user')||'{}');if(u.is_minor||u.teen_mode)return true;
 if(u.birthday){var age=(Date.now()-new Date(u.birthday))/31557600000;if(age<18)return true;}}catch(e){}return false;}
function hideMinor(){if(!isMinor())return;document.querySelectorAll('[onclick*="Lottery"],[onclick*="lottery"],[onclick*="Leverage"],[onclick*="leverage"],[data-nav="lottery"]')
 .forEach(function(el){el.style.display='none';el.setAttribute('data-minor-hidden1242','1');});}
var GIFT_ICONS=['🎁','🌹','🍰','🧸','💎','🚀'];
function fixCards(){document.querySelectorAll('.rp-card').forEach(function(c){
 if(c.querySelector('.rp-amount1242'))return;var t=c.textContent||'';
 var m=t.match(/¥\s*([\d,.]+)/);if(m&&/红包|恭喜发财/.test(t)){var d=document.createElement('div');d.className='rp-amount1242';d.textContent='¥'+m[1];c.appendChild(d);}
 if(/礼物/.test(t)&&!c.querySelector('.gift-ico1242')){var i=Math.abs([].reduce.call(t,function(a,ch){return a+ch.charCodeAt(0)},0))%6;
  var s=document.createElement('span');s.className='gift-ico1242';s.textContent=GIFT_ICONS[i];c.prepend(s);}});}
function fixSearchClose(){document.querySelectorAll('[class*=search]').forEach(function(p){
 if(!/搜索聊天记录|聊天记录/.test(p.textContent||''))return;
 p.querySelectorAll('button,[class*=close]').forEach(function(b){b.style.pointerEvents='auto';b.style.zIndex='192200';b.style.position='relative';});
 if(!p._xc1242){p._xc1242=1;p.addEventListener('click',function(e){if(e.target===p){p.classList.add('hidden');p.style.display='none';}});}});}
function fixEmpty(){ /* v1.23.45 空态不再注入添加好友/局域网聊天按钮（所有场景），并清掉旧版已注入的节点 */
 document.querySelectorAll('.empty-actions1242').forEach(function(el){el.remove();});}
function fixFileInputs(){document.querySelectorAll('input[type=file]').forEach(function(inp){
 if(inp._xc1242)return;inp._xc1242=1;inp.classList.add('xc-file1242');
 if(inp.parentNode&&getComputedStyle(inp).display!=='none'&&inp.offsetParent){
  var b=document.createElement('button');b.type='button';b.className='xc-file-btn1242';b.textContent='选择文件';
  b.onclick=function(){inp.click();};inp.parentNode.insertBefore(b,inp);}});}
/* 入口统一挂 window.XC，快刷等点击有效 */
window.XC=window.XC||{};
['openKuaishuai','openLottery','openStock','openTree','openLanChat','openAddFriend'].forEach(function(n){
 Object.defineProperty(window.XC,n,{get:function(){return window[n];},configurable:true});});
window.XC.clampQuote=clampQuote;window.XC.quoteSnapshot=quoteSnapshot;window.XC.guardPayPin=guardPayPin;
window.XCFix={scanDeadButtons:scanDeadButtons,clampQuote:clampQuote,guardPayPin:guardPayPin,tidyDom:tidy,connState:connState,quoteSnapshot:quoteSnapshot,isMinor:isMinor};
/* 长按菜单跟随：记录最后触点，菜单出现时定位到触点附近而非(0,0) */
var lastPt={x:0,y:0};
document.addEventListener('pointerdown',function(e){lastPt={x:e.clientX,y:e.clientY};},true);
document.addEventListener('contextmenu',function(e){lastPt={x:e.clientX,y:e.clientY};},true);
function fixMenus(){document.querySelectorAll('[class*=ctx-menu],[class*=context-menu],[class*=msg-menu],[class*=longpress]').forEach(function(m){
 if(m.offsetParent&&m.getBoundingClientRect().left===0&&m.getBoundingClientRect().top===0&&lastPt.x){
  m.style.left=Math.min(lastPt.x,innerWidth-180)+'px';m.style.top=Math.min(lastPt.y,innerHeight-220)+'px';m.style.position='fixed';}});}
/* 位置误报 HTTPS 修正 + 地图灰屏兜底文案 */
function fixLocation(){document.querySelectorAll('*').forEach(function(el){
 if(el.children.length===0&&/需 HTTPS 环境|需要 HTTPS/.test(el.textContent||'')&&location.protocol==='https:')
  el.textContent='正在加载地图…若长时间空白请检查定位权限';});}
var moT=0;var mo=new MutationObserver(function(){if(moT||document.hidden)return;moT=setTimeout(function(){moT=0;tidy();fixCards();fixSearchClose();fixEmpty();fixMenus();hideMinor();},350);}); /* v1.23.43 节流防全页扫描卡顿 */
function boot(){tidy();fixCards();fixSearchClose();fixEmpty();fixFileInputs();fixLocation();hideMinor();connState('on'); /* v1.23.43 onLine 误报源头禁用：连接状态只由真实请求/探针判定，网络正常永不显示已断开 */
 window.addEventListener('online',function(){connState('on')});window.addEventListener('offline',function(){});
 if(document.body)mo.observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
