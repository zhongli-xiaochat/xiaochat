/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.17 未满项补齐前端层：人脸动画+本地实时检测/关闭统一/虚拟滚动/emoji清零(chrome)/
   首页中奖播报+历史开奖/交易快讯/数字滚动箭头/SW壳缓存联动。服务端判定与资金口径不变。 */
(function(){'use strict';
var EMOJI_RE=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F\u{1F000}-\u{1F2FF}]/gu; /* fix1267: ✕(U+2715)等UI字形不吞，见下方排除 */
function iconFor(ch){var m={'🔥':'trend','⭐':'star','❤':'heart','👍':'like','🎉':'gift','🏆':'trophy','💰':'wallet','📈':'kline','📉':'kline','🎲':'dice','🎁':'gift','🔔':'bell','⚙':'settings','🔍':'search','📷':'camera','🎵':'music','🏠':'home','💬':'message','👥':'contacts','🧭':'discover','👤':'me','🔒':'lock','✅':'check','⚠':'warn','ℹ':'info','ⓘ':'info','🛡':'shield','🚀':'rocket','🐸':'wheel','🎄':'gift','♟':'chess','⚔':'warn','🌍':'fx','💎':'crypto','🏦':'deposit','📊':'kline','🛒':'mall','🎮':'game','📺':'video','🎙':'mic','📍':'pin','🧧':'redpacket','💸':'wallet','🪙':'crypto','⏰':'clock','📅':'calendar'};
 if(ch==='✕'||ch==='×'||ch==='✖')return window.XCIcon?'<span class="xc-ico1247">'+XCIcon('close',18)+'</span>':'✕';var k=m[ch]||'star';return window.XCIcon?'<span class="xc-ico1247" aria-hidden="true">'+XCIcon(k,18)+'</span>':'';}
/* 8) emoji 清零：只动界面 chrome，跳过用户消息/动态正文/表情面板/吉祥物奶蛙主题区 */
var SKIP='.msg-bubble,.chat-msg,.moment-text,.post-text,#emojiPanel,.emoji-panel,[data-user-content],.mascot-zone,.frog-zone,.xt-orn-photo,textarea,input,[contenteditable="true"]';
function cleanEmoji(root){try{var w=document.createTreeWalker(root||document.body,NodeFilter.SHOW_TEXT);var nodes=[];while(w.nextNode()){var n=w.currentNode;if(EMOJI_RE.test(n.nodeValue)){EMOJI_RE.lastIndex=0;var pe=n.parentElement;if(pe&&!(pe.closest(SKIP))&&!pe.closest('button,a,[role="button"],.fx-close,.xc-close1247'))nodes.push(n);}}
 nodes.forEach(function(n){var span=document.createElement('span');span.innerHTML=n.nodeValue.replace(EMOJI_RE,function(ch){return iconFor(ch);}).replace(/&/g,'&amp;').replace(/<span class="xc-ico1247"/g,'<span class="xc-ico1247"');
  /* 上面 replace 后 & 转义会误伤已插入 SVG 的实体，改为逐段构建更安全： */
  span.innerHTML='';var parts=n.nodeValue.split(/([\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u{1F000}-\u{1F2FF}])/gu);
  parts.forEach(function(p){if(!p)return;if(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u{1F000}-\u{1F2FF}]$/u.test(p)){var t=document.createElement('span');t.innerHTML=iconFor(p);span.appendChild(t);}else span.appendChild(document.createTextNode(p));});
  n.parentNode.replaceChild(span,n);});}catch(e){}}
window.xcCleanEmoji1247=cleanEmoji;
/* 3) 关闭/返回统一：左上返回←右上关闭✕ 44px；弹窗无关闭钮时补一个 */
function unifyClose(root){try{(root||document).querySelectorAll('button,a,[role="button"]').forEach(function(b){
 var t=(b.textContent||'').trim(),al=b.getAttribute('aria-label')||'';
 if(/^(×|✕|✖|关闭)$/.test(t)||/关闭/.test(al)){b.classList.add('xc-close1247');b.setAttribute('aria-label','关闭');if(/^(×|✕|✖)$/.test(t)&&window.XCIcon)b.innerHTML=XCIcon('close',20);}
 else if(/^(‹|←|返回)$/.test(t)||/返回/.test(al)){b.classList.add('xc-back1247');b.setAttribute('aria-label','返回');if(/^(‹|←)$/.test(t)&&window.XCIcon)b.innerHTML=XCIcon('back',20);}});
 document.querySelectorAll('.modal,.modal-box,#modalBox,.sheet,.t118-sheet').forEach(function(m){
  if(m.querySelector('.xc-close1247'))return;var h=m.querySelector('h3,h2,.modal-title');if(!h||m.dataset.noClose1247)return;
  var wrap=document.createElement('div');wrap.className='modal-head1247';h.parentNode.insertBefore(wrap,h);wrap.appendChild(h);
  var btn=document.createElement('button');btn.type='button';btn.className='xc-close1247';btn.innerHTML=window.XCIcon?XCIcon('close',20):'✕';btn.setAttribute('aria-label','关闭');
  btn.onclick=function(){if(window.closeModal)closeModal();else m.style.display='none';};wrap.appendChild(btn);});}catch(e){}}
window.xcUnifyClose1247=unifyClose;
/* 6) 虚拟滚动：窗口渲染，长列表只渲染可视区±缓冲，滚动不重建全量 DOM */
window.xcVirtualList1247=function(el,items,rowH,renderRow){if(!el)return null;rowH=rowH||56;
 el.classList.add('vscroll1247');var inner=document.createElement('div');inner.className='vscroll1247-inner';
 inner.style.height=(items.length*rowH)+'px';el.innerHTML='';el.appendChild(inner);var lastStart=-1;
 function paint(){var st=el.scrollTop,vh=el.clientHeight||480;var start=Math.max(0,Math.floor(st/rowH)-4);
  var end=Math.min(items.length,Math.ceil((st+vh)/rowH)+4);if(start===lastStart&&inner.dataset.end==String(end))return;
  lastStart=start;inner.dataset.end=String(end);var html='';
  for(var i=start;i<end;i++)html+='<div class="vscroll1247-row" style="top:'+(i*rowH)+'px;height:'+rowH+'px">'+renderRow(items[i],i)+'</div>';
  inner.innerHTML=html;}
 el.addEventListener('scroll',function(){requestAnimationFrame(paint);},{passive:true});paint();
 return{refresh:function(n){items=n;inner.style.height=(items.length*rowH)+'px';lastStart=-1;paint();},paint:paint,rendered:function(){return inner.children.length;}};};
/* 自动接管超长静态列表（>120 行）：保留原行 HTML 做窗口渲染 */
function autoVirtual(){document.querySelectorAll('[data-vscroll],.company-list,.market-list,.moments-list').forEach(function(el){
 if(el.dataset.v1247||el.children.length<120)return;el.dataset.v1247='1';
 var rows=Array.prototype.map.call(el.children,function(c){return c.outerHTML;});
 var h=el.children[0]?Math.max(40,el.children[0].offsetHeight||56):56;
 if(!el.style.maxHeight)el.style.maxHeight='70vh';
 xcVirtualList1247(el,rows,h,function(r){return r;});});}
/* 2) 人脸动画示意 + 本地实时检测（光线/距离/角度/清晰度，前端判定仅提示） */
function faceEnhance(){document.querySelectorAll('#modalBox,.modal,.sheet').forEach(function(m){
 var txt=m.textContent||'';if(!/人脸|录入|活体|正脸/.test(txt)||m.dataset.face1247)return;m.dataset.face1247='1';
 var d=document.createElement('div');d.className='face-demo1247';
 d.innerHTML='<div class="face-oval1247" aria-hidden="true"></div><div class="face-live1247"><div>动作示意：正对镜头，缓慢眨眼、微转头（约 2 秒一轮）</div><div data-face-live>本地检测中：请把脸放进框内…</div></div>';
 m.prepend(d);var out=d.querySelector('[data-face-live]');var cv=document.createElement('canvas');cv.width=64;cv.height=48;
 var timer=setInterval(function(){if(!document.body.contains(m)){clearInterval(timer);return;}
  var v=m.querySelector('video')||document.querySelector('video');
  if(!v||!v.videoWidth){out.innerHTML='<span class="warn">还没看到画面</span> · 差什么：摄像头画面；怎么补：允许相机并正对镜头';return;}
  try{var ctx=cv.getContext('2d');ctx.drawImage(v,0,0,64,48);var px=ctx.getImageData(0,0,64,48).data;
   var sum=0,sum2=0,center=0,cn=0;for(var i=0;i<px.length;i+=4){var g=(px[i]+px[i+1]+px[i+2])/3;sum+=g;sum2+=g*g;
    var idx=i/4,x=idx%64,y=(idx/64)|0;if(x>20&&x<44&&y>10&&y<38){center+=g;cn++;}}
   var n=px.length/4,mean=sum/n,sd=Math.sqrt(Math.max(0,sum2/n-mean*mean)),cm=center/Math.max(1,cn);
   var tips=[];tips.push(mean<60?'<span class="warn">光线太暗，靠近光源</span>':mean>220?'<span class="warn">光线太强，避开直射</span>':'<span class="ok">光线合适</span>');
   tips.push(sd<18?'<span class="warn">画面太糊，擦镜头并稳住</span>':'<span class="ok">清晰度可以</span>');
   tips.push(Math.abs(cm-mean)>45?'<span class="warn">角度偏了，正对镜头</span>':'<span class="ok">角度正</span>');
   tips.push(sd>70?'<span class="warn">距离太近，稍退一点</span>':'<span class="ok">距离合适</span>');
   out.innerHTML='本地实时检测：'+tips.join(' · ');}catch(e){out.textContent='本地检测暂不可用，服务端判定照常进行';}},500);});}
/* 9) 首页中奖播报 + 历史开奖区块（真实接口优先，无数据标注模拟） */
async function homeBlocks(){var host=document.getElementById('guestView')&&!document.getElementById('guestView').classList.contains('hidden')
  ?document.querySelector('.guest-wrap'):document.querySelector('#pageChat .chat-home,#pageWxdiscover,.wx-home');
 if(!host||document.getElementById('winHome1247'))return;
 var win=document.createElement('section');win.id='winHome1247';win.className='win-home1247';
 win.innerHTML='<h3>中奖播报</h3><div data-win>加载中…</div>';host.appendChild(win);
 if(window.xcWinMarquee1246)xcWinMarquee1246(win.querySelector('[data-win]'));
 var draw=document.createElement('section');draw.id='drawHome1247';draw.className='draw-home1247';
 draw.innerHTML='<h3>历史开奖</h3><div data-draw>加载中…</div>';host.appendChild(draw);
 try{var d=await api('/api/lottery1183/draws?limit=5');var arr=(d&&(d.draws||d.items||d.list))||d||[];
  var rows=(Array.isArray(arr)?arr:[]).slice(0,5).map(function(x){var w=x.winning_front||x.winning||x.result||'';
   return '<div>'+(x.issue||x.id||'')+' 期 · 开奖 '+(Array.isArray(w)?w.join(' '):w||'待开奖')+'</div>';});
  draw.querySelector('[data-draw]').innerHTML=rows.length?rows.join(''):'暂无历史开奖，买一注后这里会显示最近 5 期';}
 catch(e){draw.querySelector('[data-draw]').textContent='历史开奖暂不可用，稍后再看';}}
/* 9) 交易大厅顶部快讯条 */
function tradeTicker(){var root=document.getElementById('trade118Root');if(!root||root.querySelector('.ticker1247'))return;
 var bar=document.createElement('div');bar.className='ticker1247';
 var items=['快讯：模拟指数小幅震荡','快讯：稳市机构待命监测','快讯：新标的上市','快讯：可转债限幅 ±20%','快讯：竞速场次每 3 分钟机器人兜底开场'];
 bar.innerHTML='<span>'+items.concat(items).join('　·　')+'</span>';
 var head=root.querySelector('.t118-riskbar')||root.firstChild;head.after(bar);}
/* 9) 数字更新反馈：原地改数字时加箭头+滚动，不闪底色 */
function numFeedback(){var seen=new WeakMap();
 new MutationObserver(function(ms){ms.forEach(function(m){var el=m.target.parentElement;if(!el)return;
  if(!el.matches('[data-role="rowPriceVal"],[data-role="rowChg"],.t118-price,.num1247'))return;
  var cur=parseFloat((el.textContent||'').replace(/[^0-9.\-]/g,''));if(isNaN(cur))return;
  var prev=seen.get(el);seen.set(el,cur);if(prev==null||prev===cur)return;
  el.classList.add('num-roll1247',cur>prev?'up':'down');el.dataset.arrow=cur>prev?'▲':'▼';
  setTimeout(function(){el.classList.remove('up','down');},400);});})
 .observe(document.body,{subtree:true,characterData:true});}
/* 7) SW 壳缓存联动：注册/更新提示，离线条与既有 offline1246 共用 */
function swLink(){if(!('serviceWorker' in navigator))return;
 navigator.serviceWorker.getRegistration('/').then(function(reg){if(!reg)return;
  reg.addEventListener('updatefound',function(){var nw=reg.installing;if(!nw)return;
   nw.addEventListener('statechange',function(){if(nw.state==='installed'&&navigator.serviceWorker.controller&&window.toast)
    toast('新版本已缓存，刷新即可用最新版（不会拿旧包）');});});}).catch(function(){});}
var ticking=false;
function scan(){if(ticking)return;ticking=true;requestAnimationFrame(function(){ticking=false;
 cleanEmoji();unifyClose();faceEnhance();autoVirtual();tradeTicker();homeBlocks();});}
function start(){scan();numFeedback();swLink();
 new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
