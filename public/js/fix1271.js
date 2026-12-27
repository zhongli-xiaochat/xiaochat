/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.40 真机整改：钱包封面实时同步 / 断网不误报 / 圣诞树立体可交互 */
(function(){'use strict';
/* ===== 1 钱包封面同步：我的页金额实时云端刷新，不吃旧缓存 =====
   根因：refreshMeStatus 只在 renderMe 时跑且 5 秒节流，钱包里消费/充值后
   回到我的页封面还是旧值（封面 ¥1000 点进 ¥880.50）。这里独立现拉
   /api/wallet/me（no-store）回写封面：进我的页、关钱包弹窗、回前台、
   我的页可见时每 8 秒各刷一次。 */
var walBusy=false;
function syncWalletCover(){
  var el=document.getElementById('meWalletBal'); if(!el||walBusy) return;
  var tok=''; try{tok=localStorage.getItem('xc_token')||sessionStorage.getItem('xc_token')||'';}catch(e){}
  if(!tok&&typeof window.api!=='function') return;
  walBusy=true;
  var p=(typeof window.api==='function')
    ? window.api('/api/wallet/me')
    : fetch('/api/wallet/me',{headers:{Authorization:'Bearer '+tok},cache:'no-store'}).then(function(r){return r.json();});
  Promise.resolve(p).then(function(w){
    if(w&&w.balance_cents!=null){
      var txt=(typeof window.fmtBalBig==='function')?window.fmtBalBig(w.balance_cents):('¥'+(w.balance_cents/100).toFixed(2));
      if(el.textContent!==txt){el.textContent=txt;el.classList.remove('xc-bal-flash');void el.offsetWidth;el.classList.add('xc-bal-flash');}
      el.dataset.syncedAt=String(Date.now());
    }
  }).catch(function(){}).finally(function(){walBusy=false;});
}
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
document.addEventListener('click',function(e){
  var t=e.target;
  if(t.closest&&t.closest('[data-nav="settings"],.nav-btn')) setTimeout(syncWalletCover,60);
  /* 关钱包/支付弹窗后立刻回刷封面 */
  if(t.closest&&t.closest('.modal-x,.pg-x,[data-close]')) setTimeout(syncWalletCover,120);
},true);
document.addEventListener('visibilitychange',function(){if(!document.hidden)syncWalletCover();});
setInterval(function(){
  var page=document.getElementById('pageSettings');
  if(page&&page.offsetParent!==null&&!document.hidden) syncWalletCover();
},8000);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){setTimeout(syncWalletCover,400);});
else setTimeout(syncWalletCover,400);

/* ===== 2 断网不误报：navigator.onLine 在 WebView 里常误报 false =====
   旧逻辑只看 onLine 就常驻黑条。改真实探针：探 /api/perf/ping 通了就
   绝不显示；连续两次探不通才显示，恢复自动撤下，不常驻。 */
var failStreak=0,probing=false;
function probeNet(){
  if(probing)return; probing=true;
  var ctl=('AbortController' in window)?new AbortController():null;
  var timer=ctl?setTimeout(function(){ctl.abort();},4000):null;
  fetch('/api/perf/ping?t='+Date.now(),{cache:'no-store',signal:ctl?ctl.signal:undefined})
    .then(function(r){ if(timer)clearTimeout(timer);
      if(r.ok){failStreak=0;var b=document.getElementById('offline1246');if(b)b.remove();}
      else netFail();
    }).catch(function(){ if(timer)clearTimeout(timer); netFail(); })
    .finally(function(){probing=false;});
}
function netFail(){
  failStreak++;
  if(failStreak<3)return; /* v1.23.43 连续三次探不通才提示，单次/两次抖动绝不误报 */
  if(!document.getElementById('offline1246')){
    var b=document.createElement('div');b.id='offline1246';
    b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:1100;background:#3d3d45;color:#fff;text-align:center;padding:8px;font-size:13px;pointer-events:none';
    b.textContent='网络好像断了，恢复后自动继续';
    document.body.appendChild(b);
  }
}
window.addEventListener('offline',function(){setTimeout(probeNet,2000);setTimeout(probeNet,5000);setTimeout(probeNet,9000);}); /* 延迟复探，瞬时切网不误报 */
window.addEventListener('online',function(){failStreak=0;var b=document.getElementById('offline1246');if(b)b.remove();});
setInterval(function(){ if(document.getElementById('offline1246')) probeNet(); },12000);
/* 启动先撤旧黑条再探针确认，网络正常永不常驻 */
setTimeout(function(){var b=document.getElementById('offline1246');if(b)b.remove();probeNet();},300);

/* ===== 3 圣诞树立体可交互：图内元素全部可点 =====
   大厅/详情的 hero 图上叠透明热点（星星/爱心/礼物/信封/雪人/木牌/
   邮箱/苹果/元宝），点哪都有真功能；指针/触摸移动时整树 3D 倾斜+
   挂件视差，灯串闪烁，不再是一张点不动的图片。 */
var SPOTS=[
  {k:'star',   label:'树顶星星 · 摇一摇', x:50,y:12,w:16,h:13, act:function(){clickId('xtShakeBtn');}},
  {k:'heart',  label:'爱心挂件 · 挂祝福', x:63,y:36,w:18,h:14, act:function(){clickId('xtGiveBtn')||clickId('xtMyTree')||clickId('xtCreate');}},
  {k:'apple',  label:'平安果 · 热门文案', x:31,y:41,w:16,h:13, act:function(){clickNav('copy');}},
  {k:'gift',   label:'礼物盒 · 拆开祝福', x:38,y:76,w:24,h:16, act:function(){clickId('xtCountdown')||clickFlow('unlock')||clickId('xtMyTree')||clickId('xtCreate');}},
  {k:'snowman',label:'雪人 · 跨年留言',   x:16,y:66,w:20,h:24, act:function(){clickNav('wall');}},
  {k:'mailbox',label:'邮箱 · 邀请朋友',   x:66,y:72,w:16,h:20, act:function(){clickId('xtInviteBtn')||clickId('xtCopyMine')||clickId('xtShare');}},
  {k:'sign',   label:'木牌 · 我的圣诞树', x:84,y:64,w:22,h:18, act:function(){clickId('xtSignBtn')||clickNav('mine');}},
  {k:'envelope',label:'信封 · 收到的祝福',x:82,y:40,w:18,h:14, act:function(){clickFlow('msgs')||clickNav('mine');}},
  {k:'ingot',  label:'金元宝 · 荣耀墙',   x:60,y:55,w:18,h:13, act:function(){clickId('xtGloryChip')||clickId('xtGloryBtn');}},
  {k:'music',  label:'树身 · 播放音乐',   x:50,y:52,w:20,h:22, act:function(){clickId('xtMusicPlay');}}
];
function clickId(id){var el=document.getElementById(id);if(el){el.click();return true;}return false;}
function clickNav(n){var el=document.querySelector('.xt-nav [data-nav="'+n+'"]');if(el){el.click();return true;}return false;}
function clickFlow(f){var el=document.querySelector('[data-flow="'+f+'"]');if(el){el.click();return true;}return false;}
function decorateScene(scene){
  if(!scene||scene.dataset.xt1271)return; scene.dataset.xt1271='1';
  scene.classList.add('xt-scene-3d');
  var layer=document.createElement('div');layer.className='xt-hot-layer';
  SPOTS.forEach(function(s){
    var b=document.createElement('button');b.type='button';b.className='xt-hot xt-hot-'+s.k;
    b.setAttribute('aria-label',s.label);b.title=s.label;
    b.style.cssText='left:'+(s.x-s.w/2)+'%;top:'+(s.y-s.h/2)+'%;width:'+s.w+'%;height:'+s.h+'%';
    b.innerHTML='<span class="xt-hot-dot"></span><span class="xt-hot-tip">'+s.label.split(' · ')[1]+'</span>';
    b.addEventListener('click',function(ev){ev.stopPropagation();
      b.classList.remove('xt-hot-pop');void b.offsetWidth;b.classList.add('xt-hot-pop');
      if(window.xcVibrate1246)window.xcVibrate1246('tap');
      s.act();});
    layer.appendChild(b);
  });
  /* 灯串闪烁点 */
  for(var i=0;i<26;i++){
    var d=document.createElement('i');d.className='xt-twinkle';
    var t=i/25, ang=t*Math.PI*5.2, rad=6+t*30;
    d.style.left=(50+Math.cos(ang)*rad*0.72)+'%';
    d.style.top=(16+t*58)+'%';
    d.style.animationDelay=(i*0.17)+'s';
    layer.appendChild(d);
  }
  scene.appendChild(layer);
  /* 3D 倾斜+视差：鼠标/手指在树上移动整树跟着转 */
  function tilt(cx,cy){
    var r=scene.getBoundingClientRect();if(!r.width)return;
    var px=(cx-r.left)/r.width-0.5, py=(cy-r.top)/r.height-0.5;
    scene.style.setProperty('--xt-rx',(-py*7).toFixed(2)+'deg');
    scene.style.setProperty('--xt-ry',(px*9).toFixed(2)+'deg');
    scene.style.setProperty('--xt-px',(px*10).toFixed(1)+'px');
    scene.style.setProperty('--xt-py',(py*8).toFixed(1)+'px');
  }
  scene.addEventListener('pointermove',function(e){tilt(e.clientX,e.clientY);});
  scene.addEventListener('pointerleave',function(){
    scene.style.setProperty('--xt-rx','0deg');scene.style.setProperty('--xt-ry','0deg');
    scene.style.setProperty('--xt-px','0px');scene.style.setProperty('--xt-py','0px');});
}
function scanScenes(){document.querySelectorAll('.xt-scene').forEach(decorateScene);}
var scanT=0;new MutationObserver(function(){if(scanT||document.hidden)return;scanT=setTimeout(function(){scanT=0;scanScenes();},400);}).observe(document.documentElement,{childList:true,subtree:true}); /* 节流防卡顿 */
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scanScenes);else scanScenes();
window.__xtHotspots1271=SPOTS.map(function(s){return s.k;});
/* ===== 4 路由兜底：功能点开仍同页根治 =====
   入口 onclick 形如 window.openX&&openX() 时脚本未加载会静默无反应、
   看起来像点了还停在同页。这里捕获点击：函数不存在就明确提示加载中，
   绝不静默；短视频入口强制直达全屏刷视频。 */
document.addEventListener('click',function(e){
  var el=e.target.closest&&e.target.closest('[onclick]');
  if(!el)return;
  var oc=el.getAttribute('onclick')||'';
  if(/openDiscoverVideo/.test(oc)){
    e.preventDefault();e.stopPropagation();
    if(typeof window.openKuaishuai==='function')window.openKuaishuai();
    else if(window.__xcMarkFeatures)window.__xcMarkFeatures(true).then(function(){if(typeof window.openKuaishuai==='function')window.openKuaishuai();else if(window.toast)toast('短视频加载失败，请稍后再试');});
    else if(window.toast)toast('短视频加载中，请稍后再点一次');
    return;
  }
  var m=oc.match(/window\.(open[A-Za-z0-9_]+)\s*&&/);
  if(m&&typeof window[m[1]]!=='function'){
    e.preventDefault();e.stopPropagation();
    var fnName=m[1];
    var call=function(){if(typeof window[fnName]==='function')window[fnName]();else if(window.toast)toast('功能打开失败，请检查网络后重试');};
    if(window.__xcMarkFeatures)window.__xcMarkFeatures(true).then(call).catch(call);else call();
  }
},true);
})();
