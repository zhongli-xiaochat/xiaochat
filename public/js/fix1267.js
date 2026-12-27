/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.36 UI整改：空图标兜底修复、竖图标记、横滑提示。定向扫描+rAF，不全页高频扫。 */
(function(){'use strict';
function fixIcons(root){try{(root||document).querySelectorAll('svg').forEach(function(s){
 if(!s.children.length&&window.XCIcon){var host=s.closest('button,a,[role="button"]');
  var name=host&&(/关闭/.test(host.getAttribute('aria-label')||'')||host.classList.contains('fx-close'))?'close':'star';
  var tmp=document.createElement('span');tmp.innerHTML=XCIcon(name,20);s.replaceWith(tmp.firstChild);}});}catch(e){}}
function markPortrait(root){try{(root||document).querySelectorAll('.moment-imgs img').forEach(function(img){
 var apply=function(){if(img.naturalWidth&&img.naturalHeight/img.naturalWidth>1.35)img.classList.add('portrait1267');};
 if(img.complete)apply();else img.addEventListener('load',apply,{once:true});});}catch(e){}}
var ticking=false;
function scan(){if(ticking)return;ticking=true;requestAnimationFrame(function(){ticking=false;fixIcons();markPortrait();});}
window.xcFix1267={fixIcons:fixIcons,markPortrait:markPortrait};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan);else scan();
try{new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});}catch(e){}
})();
