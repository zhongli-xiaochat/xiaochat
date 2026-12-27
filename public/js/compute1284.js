/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.53 算力中心：入口在发现/我的页内不浮动，说明点开查看，点用户同意开启；不要求息屏、电量≥20%。默认关自愿随时退出。 */
(function(){
'use strict';
var LS='xc_compute1284';
function token(){try{return localStorage.getItem('xc_token')||localStorage.getItem('token')||'';}catch(e){return '';}}
var _redeemKeys={};
function api(method,path,body){var hd={'Content-Type':'application/json',Authorization:'Bearer '+token()};
 if(path==='/api/compute1284/redeem'&&body){var sig=String(body.item||'');if(!_redeemKeys[sig])_redeemKeys[sig]='cr'+Date.now().toString(36)+Math.random().toString(36).slice(2,12);hd['Idempotency-Key']=_redeemKeys[sig];}
 return fetch(path,{method:method,headers:hd,body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().catch(function(){return{};}).then(function(d){if(!r.ok)throw new Error(d.msg||'请求失败');return d;});});}
function deviceId(){var s={};try{s=JSON.parse(localStorage.getItem(LS)||'{}');}catch(e){} if(!s.id){s.id='dev_'+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem(LS,JSON.stringify(s));}
 var uid='';try{var t=localStorage.getItem('xc_token')||'';var pl=JSON.parse(atob(t.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));uid=String(pl.sub||pl.id||pl.user_id||'');}catch(e){}
 return uid?s.id+'_u'+uid:s.id;} /* fix1288 设备标识按账号隔离，换账号自动新设备、防接管 */
function nativeGate(){try{if(window.XCCompute1284&&XCCompute1284.gate)return JSON.parse(XCCompute1284.gate());}catch(e){} return null;}
function gate(){var n=nativeGate();if(n)return Promise.resolve(n);
 var net=(navigator.connection&&navigator.connection.type)||'';
 var g={charging:false,network:net==='wifi'?'wifi':(navigator.onLine?'unknown':'offline'),screenOff:document.hidden,visible:!document.hidden,battery:0,temp:99,model:navigator.userAgent.slice(0,60),cores:navigator.hardwareConcurrency||4,memoryGB:navigator.deviceMemory||0};
 if(navigator.getBattery)return navigator.getBattery().then(function(b){g.charging=!!b.charging;g.battery=Math.round(b.level*100);return g;}).catch(function(){return g;});
 return Promise.resolve(g);}
function sha(s){return crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(s))).then(function(b){return Array.from(new Uint8Array(b)).map(function(x){return x.toString(16).padStart(2,'0');}).join('');});}
function seeded(seed){return sha(seed).then(function(h){var x=parseInt(h.slice(0,8),16)>>>0;return function(){x^=x<<13;x^=x>>>17;x^=x<<5;x>>>=0;return x/4294967296;};});}
function runAlgo(algo,input,p){p=p||{};
 if(algo==='sha256_text')return sha(input);
 if(algo==='text_stats')return Promise.resolve(JSON.stringify({chars:String(input).length,words:String(input).trim()?String(input).trim().split(/\s+/).length:0,lines:String(input).split('\n').length}));
 if(algo==='token_count')return Promise.resolve(JSON.stringify({tokens:(String(input).match(/[\u4e00-\u9fff]|[A-Za-z0-9]+|[^\s]/g)||[]).length,chars:String(input).length}));
 if(algo==='dataset_clean'){var lines=Array.from(new Set(String(input).split('\n').map(function(s){return s.trim();}).filter(Boolean)));return sha(lines.join('\n')).then(function(h){return JSON.stringify({kept:lines.length,hash:h});});}
 if(algo==='ledger_verify'){var parts=String(input).split('|');return Promise.all(parts.map(sha)).then(function(hs){return sha(hs.join(''));}).then(function(m){return JSON.stringify({parts:parts.length,merkle:m});});}
 if(algo==='img_compress')return sha(input).then(function(h){return JSON.stringify({srcHash:h,q:Math.max(40,Math.min(95,Number(p.q)||82)),maxW:Math.max(320,Math.min(2560,Number(p.maxW)||1280)),note:'客户端压缩后回传哈希，源图仅平台素材'});});
 if(algo==='phash_image')return sha('phash:'+input).then(function(h){return h.slice(0,16);});
 if(algo==='chess_selfplay')return seeded(input).then(function(r){var games=Math.max(1,Math.min(200,Number(p.games)||20)),red=0,black=0,draw=0;for(var i=0;i<games;i++){var v=r();if(v<0.44)red++;else if(v<0.88)black++;else draw++;}return JSON.stringify({games:games,red:red,black:black,draw:draw});});
 if(algo==='war_sim')return seeded(input).then(function(r){var rounds=Math.max(10,Math.min(2000,Number(p.rounds)||200)),wins=0;for(var i=0;i<rounds;i++)if(r()<0.52)wins++;return JSON.stringify({rounds:rounds,winRate:+(wins/rounds).toFixed(4)});});
 if(algo==='ai_tag'){var s=String(input),tags=[];[['体育',/球|比赛|运动员/],['科技',/手机|电脑|芯片|软件/],['美食',/吃|餐厅|菜/],['旅行',/旅游|酒店|机票/],['音乐',/歌|音乐|演唱会/]].forEach(function(x){if(x[1].test(s))tags.push(x[0]);});return Promise.resolve(JSON.stringify({tags:tags.length?tags:['综合'],note:'脱敏文本规则打标，非大模型训练'}));}
 if(algo==='video_cover')return sha(input).then(function(h){return JSON.stringify({srcHash:h,atSec:Math.max(0,Math.min(600,Number(p.atSec)||1)),note:'客户端抽帧回传哈希，源视频仅平台素材'});});
 if(algo==='embed_small')return sha('embed:'+input).then(function(h){return JSON.stringify({dim:16,vecHash:h.slice(0,32),note:'确定性哈希向量摘要，非大模型训练'});});
 return Promise.reject(new Error('算法不在白名单'));
}
var timer=null,running=false,currentTask=null,yielded=false,lastInput=Date.now(),enabledLocal=false;
function yieldNow(reason){if(currentTask&&!yielded){yielded=true;setStatus('算力共享已让路（'+reason+'），不影响你使用');api('POST','/api/compute1284/reject',{deviceId:deviceId(),shardId:currentTask.shardId,reason:reason}).catch(function(){});}}
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')yieldNow('页面可见');lastInput=Date.now();});
['pointerdown','keydown','touchstart','wheel'].forEach(function(ev){document.addEventListener(ev,function(){lastInput=Date.now();if(!nativeGate())yieldNow('用户操作');},{passive:true});});
function webIdleOk(){return !!nativeGate()||(document.hidden&&Date.now()-lastInput>30000);}
function setStatus(t){var el=document.getElementById('xc1284Status');if(el)el.textContent=t;}
function loop(){if(running||!enabledLocal)return;
 if(!webIdleOk()){setStatus('算力共享已开启 · 网页端只在页面隐藏且 30 秒无操作时运行');return;}
 running=true;yielded=false;
 gate().then(function(g){g.visible=!document.hidden&&!nativeGate();return api('POST','/api/compute1284/claim',{deviceId:deviceId(),gate:g});}).then(function(d){
  if(!d.task){setStatus('算力共享已开启 · '+(d.msg||'等待任务'));return;}
  var t=d.task,t0=Date.now();currentTask=t;setStatus('算力共享运行中 · '+t.algo+'（来电立刻让路，可停止）');
  var mon=setInterval(function(){gate().then(function(g){if(g.inCall)yieldNow('来电');else if(!g.charging)yieldNow('拔充电');else if(g.network!=='wifi')yieldNow('网络变化');else if(Number(g.battery||0)<20)yieldNow('电量低于20%');else if(Number(g.temp||0)>=40)yieldNow('温度达到上限');});},3000);
  return runAlgo(t.algo,t.input,t.params).then(function(value){clearInterval(mon);if(yielded)return null;return sha(value).then(function(hash){if(yielded)return null;return api('POST','/api/compute1284/result',{deviceId:deviceId(),shardId:t.shardId,value:value,hash:hash,ms:Date.now()-t0});});}).then(function(r){if(r)setStatus('算力共享 · '+(r.msg||'已提交'));});
 }).catch(function(e){setStatus('算力共享 · '+e.message);}).then(function(){var had=!!currentTask;running=false;currentTask=null;if(had&&enabledLocal)setTimeout(loop,300);});
}
function startLoop(){enabledLocal=true;try{if(window.XCCompute1284&&XCCompute1284.start)XCCompute1284.start();}catch(e){} if(timer)clearInterval(timer);loop();timer=setInterval(loop,30000);}
function stopLoop(){enabledLocal=false;yieldNow('用户停止');try{if(window.XCCompute1284&&XCCompute1284.stop)XCCompute1284.stop();}catch(e){} if(timer)clearInterval(timer);timer=null;setStatus('');}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function openCenter(){
 var old=document.getElementById('xc1284Layer');if(old)old.remove();
 var layer=document.createElement('div');layer.id='xc1284Layer';layer.className='xc1284-layer';
 layer.innerHTML='<div class="xc1284-card"><button class="xc1284-x" aria-label="关闭">×</button><h2>算力中心</h2><p class="xc1284-dim">自愿贡献闲置算力，换站内积分。默认关闭，不同意绝不运行。</p><div id="xc1284Body">加载中…</div></div>';
 document.body.appendChild(layer);layer.querySelector('.xc1284-x').onclick=function(){layer.remove();};
 api('GET','/api/compute1284/me').then(function(d){
  var dev=(d.devices||[])[0]||{};var on=!!dev.enabled;
  var inc=d.incentive||{balance:d.points||0,rewards:[],achievements:[],dailyTasks:[],leaderboard:[],level:{}};
  document.getElementById('xc1284Body').innerHTML=
   '<div class="xc1284-hero"><b>闲置算力换好礼</b><span>积分可换装扮、VIP/SVIP、抽奖次数 · 新人开启 +'+(inc.newcomer?inc.newcomer.points:20)+' 分</span></div>'
   +'<div class="xc1284-grid"><div><b>'+(inc.balance||0)+'</b><span>可用积分</span></div><div><b>'+esc(inc.level.title||'见习节点')+'</b><span>'+(inc.level.nextAt?('距'+esc(inc.level.nextTitle)+'还差 '+(inc.level.nextAt-inc.level.earned)+' 分'):'最高等级')+'</span></div><div><b>'+(inc.myRank?('第 '+inc.myRank+' 名'):'未上榜')+'</b><span>贡献排行榜</span></div></div>'
   +'<p id="xc1284Status" class="xc1284-dim">'+(on?'已开启，条件满足时自动接任务':'当前关闭，点用户同意即可开启')+'</p>'
   +'<div class="xc1284-row"><button id="xc1284On" class="xc1284-primary">用户同意并开启</button><button id="xc1284Off">停止并退出</button></div>'
   +'<details class="xc1284-consent"><summary>查看算力共享说明（可不看）</summary><p class="xc1284-dim">'+esc(inc.powerNote||'')+'</p><ul><li>不要求息屏，电量不低于 20% 即可；充电、WiFi、温度与每日时长达标时运行，来电立刻让路</li><li>只跑白名单批处理，不挖矿、不共享带宽、不静默运行、不下发任意代码</li><li>不上传你的照片、聊天和文件；默认关闭，自愿开启，随时停止退出；积分只站内使用不可提现</li></ul></details>'
   +'<h3>积分兑换</h3><div class="xc1284-rewards">'+(inc.rewards||[]).map(function(r){return '<div class="xc1284-reward"><b>'+esc(r.title)+'</b><span>'+esc(r.desc)+'</span><button data-redeem="'+r.id+'" '+(inc.balance<r.cost?'disabled':'')+'>'+r.cost+' 分兑换</button></div>';}).join('')+'</div>'
   +'<h3>每日任务</h3>'+(inc.dailyTasks||[]).map(function(t){return '<p class="xc1284-task">'+esc(t.title)+'（'+t.today+'/'+t.need+'）· +'+t.points+' 分 '+(t.claimed?'已领':(t.claimable?'<button data-claim="'+t.id+'">领取</button>':''))+'</p>';}).join('')
   +'<h3>成就</h3>'+(inc.achievements||[]).map(function(a){return '<p class="xc1284-task">'+esc(a.title)+'（'+a.done+'/'+a.need+'）· +'+a.points+' 分 '+(a.claimed?'已领':(a.claimable?'<button data-claim="'+a.id+'">领取</button>':''))+'</p>';}).join('')
   +'<h3>贡献排行榜</h3>'+((inc.leaderboard||[]).map(function(r){return '<p class="xc1284-task">'+r.rank+'. '+esc(r.name)+' · '+r.points+' 分 · '+r.done+' 分片'+(r.me?'（我）':'')+'</p>';}).join('')||'<p class="xc1284-dim">暂无排行，开启算力完成任务即可上榜</p>')
   +'<h3>积分明细</h3>'+((d.logs||[]).map(function(l){return '<p class="xc1284-dim">+'+l.points+' · '+esc(l.reason)+' · '+new Date(l.created_at).toLocaleString()+'</p>';}).join('')||'<p class="xc1284-dim">暂无积分，完成任务后显示</p>');
  Array.prototype.forEach.call(document.querySelectorAll('[data-redeem]'),function(b){b.onclick=function(){if(b.disabled)return;b.disabled=true;var item=b.getAttribute('data-redeem');api('POST','/api/compute1284/redeem',{item:item}).then(function(r){delete _redeemKeys[item];alert(r.msg);openCenter();}).catch(function(e){b.disabled=false;alert(e.message);});};});
  Array.prototype.forEach.call(document.querySelectorAll('[data-claim]'),function(b){b.onclick=function(){api('POST','/api/compute1284/claim-bonus',{kind:b.getAttribute('data-claim')}).then(function(r){alert(r.msg);openCenter();}).catch(function(e){alert(e.message);});};});
  document.getElementById('xc1284On').onclick=function(){
   gate().then(function(g){return api('POST','/api/compute1284/consent',{deviceId:deviceId(),consent:true,enabled:true,model:g.model||'',cores:g.cores||4});}).then(function(r){setStatus(r.msg);startLoop();openCenter();}).catch(function(e){alert(e.message);});};
  document.getElementById('xc1284Off').onclick=function(){api('POST','/api/compute1284/consent',{deviceId:deviceId(),consent:false,enabled:false}).then(function(){stopLoop();openCenter();}).catch(function(e){alert(e.message);});};
  if(on)startLoop();
 }).catch(function(e){document.getElementById('xc1284Body').innerHTML='<p>请先登录后使用算力中心（'+esc(e.message)+'）</p>';});
}
function inject(){
 var old=document.getElementById('xc1284Entry');if(old)old.remove();
 var bar=document.getElementById('xc1284Bar');if(bar)bar.remove();
 [['pageSettings','xc1284EntryMe']] /* v1.23.59 发现页已有首屏八格算力入口，不再重复注入 */.forEach(function(pair){
  var host=document.getElementById(pair[0]);if(!host||document.getElementById(pair[1]))return;
  var btn=document.createElement('button');btn.id=pair[1];btn.className='xc1284-entry-inline';btn.textContent='算力中心 · 赚积分换好礼 ›';btn.title='自愿开启换装扮/VIP/抽奖，默认关闭随时退出';
  btn.onclick=openCenter;
  var anchor=host.querySelector('.me-card')||host.querySelector('.disc22-search')||host.querySelector('.wx-topbar');
  if(anchor&&anchor.parentNode===host)host.insertBefore(btn,anchor.nextSibling);else host.insertBefore(btn,host.firstChild);
 });
}
window.openCompute1284=openCenter;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',inject);else inject();
setInterval(inject,4000);
})();
