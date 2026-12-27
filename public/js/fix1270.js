/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.39 弹窗迟到根治：动态层级栈。
   根因：各功能弹层 z-index 写死不一（支付设置 149500、象棋/闪照等
   6万~19万），而钱包等 modal 是 192000——从二级页里点开的弹层被
   当前页整层盖住，看似无反应，退出二级页后才冒出来。
   修法：新显示的固定弹层按打开顺序自动抬到栈顶（192300 起递增），
   当前页立即弹出；隐藏后下次打开重新抬。PIN 盘恒在栈顶之上，
   toast 恒最高。文件选择：游离 input 挂进 DOM 再 click，WebView
   立即弹系统选择器，不等退出页面。 */
(function(){'use strict';
var counter=192300;
var shown=new WeakMap();
var RE=/(mask|modal|sheet|popup|dialog|drawer|-page|-layer|ps-mask|f52-|f53-|f47-|v114-|m113-player)/i; /* v1.23.60 音乐播放页纳入层级栈，防被列表页192310压住点歌不跳播放页 */
function isCand(el){
  if(!el||el.nodeType!==1)return false;
  var id=el.id||'',cls=typeof el.className==='string'?el.className:'';
  if(id==='pinPadMask'||/toast/i.test(cls+id))return false;
  if(!RE.test(cls+' '+id))return false;
  try{return getComputedStyle(el).position==='fixed';}catch(e){return false;}
}
function visible(el){
  if(el.classList&&el.classList.contains('hidden'))return false;
  if(el.hidden)return false;
  try{var s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden';}catch(e){return true;}
}
function raise(el){
  if(!isCand(el))return;
  if(!visible(el)){shown.set(el,false);return;}
  if(shown.get(el))return;
  shown.set(el,true);
  counter+=10;
  if(counter>198500){ /* v1.23.60 回绕时先把仍可见的层按现有z重排到低段，新层再抬到栈顶，防新弹窗被旧层压住 */
    var vis=[];document.querySelectorAll('[class*="mask"],[class*="modal"],[class*="sheet"],[class*="-page"],[class*="-layer"],[class*="popup"],[class*="dialog"],[class*="drawer"],[class*="m113-player"]').forEach(function(x){if(x!==el&&visible(x)&&isCand(x))vis.push(x);});
    vis.sort(function(a,b){return (parseInt(a.style.zIndex,10)||0)-(parseInt(b.style.zIndex,10)||0);});
    counter=192300;vis.forEach(function(x){counter+=10;x.style.setProperty('z-index',String(counter),'important');});
    counter+=10;
  }
  el.style.setProperty('z-index',String(counter),'important');
  var pin=document.getElementById('pinPadMask');
  if(pin&&visible(pin))pin.style.setProperty('z-index',String(counter+1000),'important');
}
function scanNode(n){
  if(!n||n.nodeType!==1)return;
  raise(n);
  if(n.querySelectorAll)n.querySelectorAll('[class*="mask"],[class*="modal"],[class*="sheet"],[class*="-page"],[class*="-layer"],[class*="popup"],[class*="dialog"],[class*="drawer"],[class*="m113-player"]').forEach(raise);
}
function scanAll(){document.querySelectorAll('[class*="mask"],[class*="modal"],[class*="sheet"],[class*="-page"],[class*="-layer"],[class*="popup"],[class*="dialog"],[class*="drawer"],[class*="m113-player"]').forEach(raise);}
try{
  new MutationObserver(function(ms){
    for(var i=0;i<ms.length;i++){var m=ms[i];
      if(m.type==='childList'){m.addedNodes.forEach(scanNode);}
      else if(m.target&&m.target.nodeType===1){raise(m.target);}
    }
  }).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden']});
}catch(e){}
document.addEventListener('click',function(){requestAnimationFrame(scanAll);},true);
/* 文件选择立即弹出：游离 input 先挂 DOM（隐藏）再 click，
   选完/取消后移除；已在 DOM 的不干预。 */
try{
  var origClick=HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click=function(){
    if(this.type==='file'&&!this.isConnected){
      var inp=this;
      inp.style.cssText='position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
      document.body.appendChild(inp);
      var clean=function(){setTimeout(function(){if(inp.parentNode)inp.remove();},400);};
      inp.addEventListener('change',clean,{once:true});
      inp.addEventListener('cancel',clean,{once:true});
      window.addEventListener('focus',function h(){window.removeEventListener('focus',h);setTimeout(clean,600);});
    }
    return origClick.call(this);
  };
}catch(e){}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scanAll);else scanAll();
window.__xcFix1270={scanAll:scanAll,raise:raise};
})();
