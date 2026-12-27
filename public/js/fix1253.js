/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.23 真机整改+性能层:去浮盈条/水印、模拟声明只一次、已连接只异常、
   滑动减负(观察器节流+滚动期关毛玻璃动画)、误响治理(单铃主+去重)、异常兜底不白屏 */
(function(){'use strict';
var SIM_KEY='xc_sim_notice_seen_v12323';
function clean(){
  ['pnlBar1245','virtBadge1246'].forEach(function(id){var e=document.getElementById(id);if(e)e.remove();});
  var vb=document.querySelector('.virt-badge1246');if(vb)vb.remove();
  var c=document.getElementById('xcConn1242');
  if(c&&(c.textContent||'').trim()==='已连接'){c.textContent='';c.style.display='none';}
}
function wrapModal(){
  if(window.__xcSimOnce1253||typeof window.openModal!=='function')return;
  var orig=window.openModal;window.__xcSimOnce1253=true;
  window.openModal=function(html){
    try{
      if(typeof html==='string'&&html.indexOf('站内模拟声明')>=0){
        if(localStorage.getItem(SIM_KEY)==='1')return;
        localStorage.setItem(SIM_KEY,'1');
      }
    }catch(e){}
    return orig.apply(this,arguments);
  };
}
/* ---- 误响治理:三套铃声(features55/features30/装扮)只许一个响 ---- */
var ringOwner=null,ringUntil=0,lastToneAt=0;
window.__xcRingClaim1253=function(owner){
  try{if(localStorage.getItem('xc_snd_call')==='0')return false;}catch(e){}
  var now=Date.now();
  if(ringOwner&&ringOwner!==owner&&now<ringUntil)return false; /* 已有铃在响,不叠响 */
  ringOwner=owner;ringUntil=now+32000;return true;
};
window.__xcRingRelease1253=function(owner){
  if(!owner||ringOwner===owner){ringOwner=null;ringUntil=0;}
};
window.__xcToneGate1253=function(){ /* 消息提示音去重:900ms内只响一次 */
  var now=Date.now();if(now-lastToneAt<900)return false;lastToneAt=now;return true;
};
/* ---- 异常兜底:未捕获异常只记录不拖垮整页;启动白屏给重载条 ---- */
var errCount=0;
function onErr(msg){
  errCount++;
  try{console.error('[xc1253]',msg);}catch(e){}
  if(errCount===1){try{
    var body=JSON.stringify({message:String(msg||'').slice(0,300),url:location.pathname,at:Date.now()});
    if(navigator.sendBeacon)navigator.sendBeacon('/api/client-errors',new Blob([body],{type:'application/json'}));
  }catch(e){}}
}
window.addEventListener('error',function(e){onErr(e&&e.message);});
window.addEventListener('unhandledrejection',function(e){onErr(e&&e.reason&&(e.reason.message||e.reason));});
/* localStorage 写满/隐私模式抛错曾拖垮流程:统一吞掉 */
try{
  var rawSet=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){try{return rawSet.call(this,k,v);}catch(e){return undefined;}};
}catch(e){}
function bootWatchdog(){
  setTimeout(function(){
    try{
      var ids=['appView','authView','guestView'];
      var anyVisible=ids.some(function(id){var e=document.getElementById(id);return e&&!e.classList.contains('hidden')&&e.offsetHeight>0;});
      if(anyVisible||document.getElementById('xcReload1253'))return;
      var bar=document.createElement('div');bar.id='xcReload1253';
      bar.style.cssText='position:fixed;left:16px;right:16px;bottom:calc(20px + env(safe-area-inset-bottom));z-index:99999;background:#1d1d1f;color:#fff;border-radius:14px;padding:14px 16px;display:flex;align-items:center;gap:12px;font-size:14px;box-shadow:0 12px 32px rgba(0,0,0,.3)';
      bar.innerHTML='<span style="flex:1">页面没加载出来，点右边重新加载</span><button style="flex:none;border:0;border-radius:9px;padding:9px 16px;background:#07c160;color:#fff;font-size:14px">重新加载</button><button aria-label="关闭" style="flex:none;border:0;border-radius:9px;padding:9px 12px;background:#444;color:#fff;font-size:14px">✕</button>';
      bar.querySelectorAll('button')[0].onclick=function(){location.reload();};
      bar.querySelectorAll('button')[1].onclick=function(){bar.remove();};
      document.body.appendChild(bar);
      /* 5.0.49 页面随后加载出来（登录成功进主界面）自动撤条，不残留遮挡协议/底栏 */
      var iv=setInterval(function(){
        var ok=ids.some(function(id){var e=document.getElementById(id);return e&&!e.classList.contains('hidden')&&e.offsetHeight>0;});
        if(ok||!document.body.contains(bar)){bar.remove();clearInterval(iv);}
      },1000); setTimeout(function(){clearInterval(iv);},60000);
    }catch(e){}
  },9000);
}
/* ---- 滑动减负:滚动期间关毛玻璃/动画,停滚150ms恢复 ---- */
var scrollTimer=0;
document.addEventListener('scroll',function(){
  if(!document.body.classList.contains('xc-scrolling1253'))document.body.classList.add('xc-scrolling1253');
  clearTimeout(scrollTimer);
  scrollTimer=setTimeout(function(){document.body.classList.remove('xc-scrolling1253');},150);
},{capture:true,passive:true});
function start(){
  clean();wrapModal();bootWatchdog();
  /* 观察器节流:只在新增节点可能含目标时清理,rAF合并,滑动渲染不再全页扫描 */
  var queued=false;
  new MutationObserver(function(muts){
    if(queued)return;
    var hit=false;
    for(var i=0;i<muts.length&&!hit;i++){
      var nodes=muts[i].addedNodes;
      for(var j=0;j<nodes.length;j++){
        var n=nodes[j];
        if(n.nodeType===1&&(n.id==='pnlBar1245'||n.id==='virtBadge1246'||n.id==='xcConn1242'||(n.querySelector&&n.querySelector('#pnlBar1245,#virtBadge1246,#xcConn1242')))){hit=true;break;}
      }
    }
    if(!hit&&window.__xcSimOnce1253)return;
    queued=true;
    requestAnimationFrame(function(){queued=false;clean();wrapModal();});
  }).observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xcFix1253={simKey:SIM_KEY,clean:clean,ringOwner:function(){return ringOwner;}};
})();
