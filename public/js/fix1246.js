/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.16 40条+体验30条前端层：fmtMoney/层栈/我的页4金刚5分组/音效震动/离线/播报/渠道置灰/钱包四桶条 */
(function(){'use strict';
/* 要求23 金额统一 fmtMoney(cents)，点击切换全精度 */
window.fmtMoney1246=function(cents,full){var v=(Number(cents)||0)/100;var s=v<0?'-':'';v=Math.abs(v);
 if(full)return s+'¥'+v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(v<10000)return s+'¥'+v.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
 if(v<1000000)return s+'¥'+(v/10000).toFixed(2)+' 万';
 return s+'¥'+(v/100000000).toFixed(4)+' 亿';};
document.addEventListener('click',function(e){var el=e.target.closest&&e.target.closest('[data-money-cents]');
 if(el){var full=el.dataset.full==='1';el.dataset.full=full?'0':'1';el.textContent=fmtMoney1246(+el.dataset.moneyCents,!full);}});
/* 要求25 全局层栈：最多3层，返回键关最上层 */
var stack=[];
window.pushLayer=function(el){if(!el)return;if(stack.length>=3){var old=stack.shift();if(old)old.style.display='none';}
 el.style.zIndex=1000+stack.length*10;stack.push(el);document.body.style.overflow='hidden';
 try{history.pushState({xcLayer:stack.length},'');}catch(e){}};
window.popLayer=function(){var el=stack.pop();if(el)el.style.display='none';
 if(!stack.length)document.body.style.overflow='';return el;};
window.layerStack1246={push:pushLayer,pop:popLayer,size:function(){return stack.length;}};
window.addEventListener('popstate',function(){if(stack.length)popLayer();});
/* 要求16 app-lock短路标记（与既有单例缓存叠加：false后本会话不再请求） */
window.__xcAppLockOff1246=false;
/* 30条#3/#4 音效+震动（可关：localStorage xc_sound_off/xc_vibrate_off） */
var AC=null;
window.xcSound1246=function(kind){try{if(localStorage.getItem('xc_sound_off')==='1')return;
 AC=AC||new (window.AudioContext||window.webkitAudioContext)();
 var f={roll:440,stop:660,hit:880,win:1180,fail:220}[kind]||520;
 var o=AC.createOscillator(),g=AC.createGain();o.frequency.value=f;o.type='sine';
 g.gain.setValueAtTime(.08,AC.currentTime);g.gain.exponentialRampToValueAtTime(.001,AC.currentTime+.25);
 o.connect(g);g.connect(AC.destination);o.start();o.stop(AC.currentTime+.26);}catch(e){}};
window.xcVibrate1246=function(kind){try{if(localStorage.getItem('xc_vibrate_off')==='1'||!navigator.vibrate)return;
 navigator.vibrate(kind==='hit'?[30,60,30]:kind==='win'?[0,50,80,50]:10);}catch(e){}};
/* 30条#26 离线提示 */
function offlineBar(){var b=document.getElementById('offline1246'); if(b)b.remove(); return; /* v1.23.42 断网黑条只由真实探针fix1271判定，onLine误报源头禁用不常驻 */
 if(!navigator.onLine){if(!b){b=document.createElement('div');b.id='offline1246';
  b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:1100;background:#3d3d45;color:#fff;text-align:center;padding:8px;font-size:13px';
  b.textContent='网络不可用，恢复后自动继续（差什么：网络连接；怎么补：检查 Wi-Fi/流量后下拉刷新）';document.body.appendChild(b);}}
 else if(b)b.remove();}
window.addEventListener('offline',offlineBar);window.addEventListener('online',offlineBar);
/* v1.23.23 虚拟演示水印/常驻徽标已去掉；模拟说明只在协议/风险小字与首次提示（fix1253） */
function virtBadge(){var b=document.getElementById('virtBadge1246');if(b)b.remove();}
/* 要求18/30条#9/#14 我的页4金刚+金融6+更多，分组默认折叠（贷款2次点击） */
function mePage(){var page=document.getElementById('pageSettings');if(!page||document.getElementById('meKing1246'))return;
 var card=page.querySelector('.me-card');if(!card)return;
 var king=document.createElement('div');king.id='meKing1246';king.className='me-king1246';
 [['聊天','message',function(){window.switchNav&&switchNav('chats') /* v1.23.60 分支名是chats，chat会整页空白 */;}],['钱包','wallet',function(){var e=document.getElementById('btnWallet');e&&e.click();}],
  ['快刷','kuaishuai',function(){if(typeof window.openKuaishuai==='function')openKuaishuai();else if(window.__xcMarkFeatures)window.__xcMarkFeatures(true).then(function(){if(typeof window.openKuaishuai==='function')openKuaishuai();else if(window.toast)toast('快刷加载失败，请稍后再试');});else if(window.toast)toast('快刷加载中，请稍后再点一次');}],['交易','kline',function(){window.openTrade118&&openTrade118();}]]
 .forEach(function(it){var b=document.createElement('button');b.innerHTML=(window.XCIcon?XCIcon(it[1],24):'')+it[0];
  b.onclick=function(){try{it[2]();}catch(e){}};king.appendChild(b);}); /* fix1288 去 eval，网页版 CSP 不再拦死 */
 card.after(king);
 var fin=document.createElement('div');fin.id='meFin1246';
 fin.innerHTML='<div class="me-group-title37">金融</div><div class="sim-note1246">ⓘ 站内模拟行情，非真实金融资产</div>';
 var grid=document.createElement('div');grid.className='me-fin1246';
 [['交易','kline',function(){openTrade118();}], /* fix1298 金融格删重复钱包(大卡+四金刚已有) */
  ['加密','crypto',function(){openArena1186();}],['外汇','fx',function(){openFx1187();}],['股权','equity',function(){openEquity();}],
  ['彩票','lottery',function(){openLottery29();}],['贷款','loan',function(){openLoanF5();}],['存款','deposit',function(){openDeposit64();}],
  ['理财','chart',function(){openWealth1186();}], /* fix182 补第 9 格，3 列九宫格不再缺角 */
  ['更多金融','more',function(){switchNav('wxdiscover');}]]
 .forEach(function(it){var b=document.createElement('button');b.innerHTML=(window.XCIcon?XCIcon(it[1],20):'')+it[0];
  b.onclick=function(){try{it[2]();}catch(e){if(window.__xcMarkFeatures)window.__xcMarkFeatures(true).then(function(){try{it[2]();}catch(e2){if(window.toast)toast('功能打开失败，请检查网络后重试');}});else if(window.toast)toast('功能打开失败，请检查网络后重试');}};grid.appendChild(b);});
 fin.appendChild(grid);king.after(fin);
 /* 5分组折叠：标题点击展开/收起，默认只展开第一组 */
 var titles=page.querySelectorAll('.me-group-title37');var first=true;
 titles.forEach(function(t){if(t.parentNode.id==='meFin1246')return;
  var sec=t.nextElementSibling;
  if(sec&&sec.classList.contains('set-section')){if(!first)sec.classList.add('collapsed1246');first=false;
   t.title='点击展开/收起';t.onclick=function(){sec.classList.toggle('collapsed1246');};}});}
/* 要求20 奶蛙合并卡（发现页入口存在时注入一张） */
function frogCard(){if(document.getElementById('frogCard1246'))return;
 var page=document.getElementById('pageWxdiscover');if(!page)return;
 var d=document.createElement('div');d.id='frogCard1246';d.className='wx-entry';
 d.innerHTML='<span class="wx-ico">'+(window.XCIcon?XCIcon('wheel',20):'')+'</span>奶蛙大转盘<span class="wx-entry-sub">主题皮肤 · 大肚蛙陪聊</span><i>›</i>';
 /* 转盘去重：奶蛙卡直达奶蛙大转盘（与幸运转盘两个盘、共享免费次数），不再误开幸运转盘 */ d.onclick=function(){if(window.v113Wheel)v113Wheel();else if(window.openWheel)openWheel();};
 var g=page.querySelector('.wx-group');if(g)g.prepend(d);}
/* 要求4 未开通渠道置灰 / 要求3 钱包四桶堆叠条 / 30条#27 空公告不占位 / #28 余额剧情 */
function polish(){document.querySelectorAll('*').forEach(function(el){
  if(el.children.length===0&&/微信支付|支付宝|提现到外部/.test(el.textContent)&&!el._c1246){el._c1246=1;
   var row=el.closest('.wx-entry,.board-item,.m-row');if(!row||row.closest('#pageWxdiscover'))return;row.classList.add('chan-off1246'); /* fix1298 只置灰支付行,不劫持发现页/正文同名词 */
   if(!/未开通/.test(row.textContent))row.insertAdjacentHTML('beforeend','<span style="float:right;font-size:12px">未开通</span>');
   row.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();
    if(window.toast)toast('该渠道暂未开放，可使用站内余额');},true);}
  if(el.children.length===0&&/大家好呀/.test(el.textContent)){var bar=el.closest('div');if(bar)bar.style.display='none';}
 });}
/* 30条#15/#16/#30 中奖播报与晒动态（真实数据接口有则显示） */
window.xcShareWin1246=function(text){try{if(navigator.share)navigator.share({title:'小聊中奖',text:text});
 else if(window.toast)toast('已复制，去动态粘贴分享吧');}catch(e){}};
function start(){virtBadge();mePage();frogCard();polish();offlineBar();
 /* v1.23.60 polish全DOM扫描加400ms节流，防每次DOM变更两轮全站扫描卡顿闪烁 */
 var _pt=0,_pend=false;
 new MutationObserver(function(){mePage();frogCard();
  var now=Date.now();if(now-_pt<400){if(!_pend){_pend=true;setTimeout(function(){_pend=false;_pt=Date.now();polish();},400);}return;}
  _pt=now;polish();}).observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
/* 人脸录入：进度圆点 + 本次动作 + 即时反馈提示（本地文案，服务端判定不变） */
(function(){const obs=new MutationObserver(()=>{const m=document.querySelector('#modalBox');if(!m||m.dataset.face1246)return;
 const txt=m.textContent||'';if(!/人脸|录入/.test(txt)||!/正脸|活体/.test(txt))return;m.dataset.face1246='1';
 const mm=txt.match(/已采\s*(\d+)\/(\d+)/);const done=mm?+mm[1]:0,need=mm?+mm[2]:3;
 const d=document.createElement('div');d.className='face-progress1246';
 d.innerHTML='<div>本次动作：'+(/活体|眨眼|张嘴|转头/.test(txt)?'眨眼 / 张嘴 / 微转头':'正对镜头保持清晰')+'</div><div class="face-dots1246">'+
  Array.from({length:need},(_,i)=>'<i class="'+(i<done?'on':'')+'"></i>').join('')+'</div><div class="b-meta">光线太暗请靠近光源 · 脸太远请靠近镜头 · 角度不对请正对镜头</div>';
 m.prepend(d);});obs.observe(document.body,{childList:true,subtree:true});})();
/* 中奖播报跑马灯 + 市场快讯（真实订单优先，无数据标注模拟示例） */
window.xcWinMarquee1246=async function(el){if(!el||el.dataset.done)return;el.dataset.done='1';
 let items=[];try{const d=await api('/api/lottery1183/orders?limit=10');const arr=Array.isArray(d)?d:(d.orders||d.list||[]);
  items=arr.filter(o=>(o.prize_cents||o.net_cents||0)>0).map(o=>'用户中奖 ¥'+((o.prize_cents||o.net_cents)/100).toFixed(2));}catch{}
 if(!items.length)items=['模拟播报：暂无真实中奖记录','模拟快讯：指数小幅震荡','模拟快讯：稳市机构待命中','模拟快讯：新标的上市','模拟快讯：彩票近10期可在订单查看'];
 el.innerHTML='<div class="marquee1246"><span>'+items.join('　·　')+'</span></div>';};
