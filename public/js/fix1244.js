/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.14 第五轮补测整改：象棋入口桩/层栈单层/人脸5步向导/六金融入口/快刷三bug/象棋规则复盘 */
(function(){'use strict';
function loadBundle(){return window.__xcMarkFeatures?window.__xcMarkFeatures(true):Promise.resolve(false);}
/* 2) openChess45 早期桩：只动态加载象棋单文件（约 85KB），不拉整个 bundle。
   加载失败清掉 loading 标记，再点入口即可重试。 */
var chessLoading1244=null;
function loadChess45(){
 if(window.__xcChessReal1244)return Promise.resolve(true);
 if(chessLoading1244)return chessLoading1244;
 chessLoading1244=new Promise(function(resolve){
  var sc=document.createElement('script');
  sc.src='/js/chess-local1255.js?v=1350';sc.onload=function(){var s2=document.createElement('script');s2.src='/js/features45.js?v=1350';s2.onload=function(){chessLoading1244=null;if(window.openChess45&&!window.openChess45._stub1244){window.__xcChessReal1244=window.openChess45;resolve(true);}else{s2.remove();resolve(false);}};s2.onerror=function(){chessLoading1244=null;s2.remove();resolve(false);};document.head.appendChild(s2);};
  sc.onerror=function(){chessLoading1244=null;sc.remove();resolve(false);};
  document.head.appendChild(sc);
 });
 return chessLoading1244;
}
if(!window.openChess45||window.openChess45._stub1244){
 var stub=function(){var args=arguments;
  if(window.__xcChessReal1244)return window.__xcChessReal1244.apply(null,args);
  if(window.toast)toast('象棋打开中…');
  loadChess45().then(function(ok){
   if(ok&&window.__xcChessReal1244)window.__xcChessReal1244.apply(null,args);
   else if(window.toast)toast('象棋加载失败，请检查网络后点入口重试');});};
 stub._stub1244=true;window.openChess45=stub;
}
window.XC=window.XC||{};Object.defineProperty(window.XC,'openChess45',{get:function(){return window.openChess45;},configurable:true});
/* 象棋规则复盘（最小可用，不依赖大模型）：按棋谱步数/吃子/将军标记生成讲解 */
window.chessReview1244=function(moves){moves=moves||[];
 if(!moves.length)return '暂无棋谱：先完成一局对弈，复盘会按每步吃子、将军与子力变化逐段讲解。';
 var caps=moves.filter(function(m){return /吃|×|x/.test(String(m));}).length;
 var checks=moves.filter(function(m){return /将|check|\+/.test(String(m));}).length;
 return '本局共 '+moves.length+' 步，吃子 '+caps+' 次，将军 '+checks+' 次。'
  +(caps>=6?'中局交换频繁，子力转化是胜负关键；':'局面偏平稳，开局出子效率决定先手；')
  +(checks>=3?'连续将军压迫明显，注意将军后是否漏防反击。':'将军次数不多，残局拼的是兵卒推进与将帅安全。')
  +'建议回看第 '+Math.max(1,Math.floor(moves.length/2))+' 步前后的子力变化，那里通常是转折点。';};
/* 8) 层栈管理：任一时刻只有一个业务层可见 */
window.XCLayer1244={stack:[],
 open:function(el){if(!el)return;this.stack=this.stack.filter(function(x){return x!==el&&document.body.contains(x);});
  this.stack.forEach(function(x){x.style.display='none';x.setAttribute('data-layer-hidden1244','1');});
  el.style.display='';el.removeAttribute('data-layer-hidden1244');this.stack.push(el);},
 close:function(el){this.stack=this.stack.filter(function(x){return x!==el;});
  var top=this.stack[this.stack.length-1];if(top){top.style.display='';top.removeAttribute('data-layer-hidden1244');}}};
function tidyLayers(){/* v1.23.59 删周期猜层隐藏：合法叠层被 3 秒一隐藏再显示=全场景闪。
 层栈只由 XCLayer1244.open/close 显式管理，不再按 DOM 顺序猜。 */ return; }
/* 6) 人脸5步录入向导 */
window.openFaceWizard1244=function(){var steps=['第1步：正对镜头，光线均匀','第2步：缓慢抬头','第3步：缓慢左转','第4步：缓慢右转','第5步：眨眼确认活体'];
 var i=0;function render(){openModal('<h3>录入人脸（5步向导）</h3><div class="b-meta">三阈值活体 · 开源声明见人脸设置 · 未授权不采集、不参与训练</div>'
  +'<div style="font-size:18px;margin:18px 0;">'+steps[i]+'</div><div class="b-meta">进度 '+(i+1)+' / 5</div>'
  +'<div class="m-row"><button class="ghost" id="fwPrev" '+(i?'':'disabled')+'>上一步</button>'
  +(i<4?'<button class="primary" id="fwNext">下一步</button>':'<button class="primary" id="fwStart">开始录入</button>')
  +'<button class="ghost" onclick="closeModal()">取消</button></div>');
  var n=document.getElementById('fwNext');if(n)n.onclick=function(){i++;render();};
  var p=document.getElementById('fwPrev');if(p)p.onclick=function(){i--;render();};
  var s=document.getElementById('fwStart');if(s)s.onclick=function(){closeModal();loadBundle().then(function(){
   if(window.openFacePaySettings47)openFacePaySettings47();else if(window.openFaceSettings52)openFaceSettings52();
   else toast('人脸设置加载失败，请改用密码');});};}
 render();};
/* 4) 六金融玩法入口（众筹/定投/存钱罐/52周/AA/借条） */
var FIN1244=[['众筹','openCrowdF11'],['定投计划','openDingtouF11'],['存钱罐','openJarsF5'],['52周挑战','openChallengeF8'],['AA分账','openSplitF5'],['借条','openIouF8'],['录入人脸','openFaceWizard1244']];
FIN1244.forEach(function(it){if(!window[it[1]])window[it[1]]=function(){loadBundle().then(function(){
 if(window[it[1]]&&window[it[1]]._stub1244!==true)window[it[1]]();else if(window.toast)toast('加载中，请稍后再试');});window[it[1]]._stub1244=true;};});
function injectFin(){var groups=document.querySelectorAll('.wx-group');if(!groups.length)return;
 var host=null;groups.forEach(function(g){if(/金融中心|炒股/.test(g.textContent))host=g;});if(!host)return;
 FIN1244.forEach(function(it){var exists=false;document.querySelectorAll('.wx-entry').forEach(function(el){if(el.textContent.indexOf(it[0])>=0)exists=true;});
  if(exists)return;var d=document.createElement('div');d.className='wx-entry';d.id='entry1244-'+it[1];
  d.innerHTML='<span class="wx-ico"></span>'+it[0]+'<i>›</i>';
  d.onclick=function(){window[it[1]]();};host.appendChild(d);});}
/* 7) 快刷三bug：加载中超时清除、跳过可点、直播tab可点 */
function fixKuaishuai(){
 document.querySelectorAll('*').forEach(function(el){
  if(el.children.length===0&&el.textContent==='加载中…'&&!el._kq1244){el._kq1244=1;
   setTimeout(function(){if(el.isConnected&&el.textContent==='加载中…')el.textContent='内容加载较慢，下拉重试或稍后再来';},6000);}});
 var skip=document.getElementById('kqInterestSkip');
 if(skip&&!skip._kq1244){skip._kq1244=1;skip.style.pointerEvents='auto';skip.style.position='relative';skip.style.zIndex='99999';
  skip.addEventListener('click',function(){var p=skip.closest('[class*=interest],[class*=guide],.modal')||skip.parentElement;
   if(p)p.style.display='none';try{localStorage.setItem('xc_kq_interest_done','1');}catch(e){}},true);}
 document.querySelectorAll('[data-tab="live"]').forEach(function(el){if(el._kq1244)return;el._kq1244=1;
  el.style.pointerEvents='auto';el.addEventListener('click',function(){loadBundle().then(function(){
   if(window.openLivePlaza28)openLivePlaza28();else if(window.openLiveList27)openLiveList27();});});});
}
var _ft=0,_fpend=false;
var obs=new MutationObserver(function(){injectFin();
 /* v1.23.60 fixKuaishuai全DOM扫描加400ms节流 */
 var now=Date.now();if(now-_ft<400){if(!_fpend){_fpend=true;setTimeout(function(){_fpend=false;_ft=Date.now();fixKuaishuai();},400);}return;}
 _ft=now;fixKuaishuai();});
function start(){injectFin();fixKuaishuai();tidyLayers();obs.observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
