/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.37 补齐：滚动动效节流、模块入口自检标记、空图标/关闭兜底复用 */
(function(){'use strict';
var scrollTimer=null,scrolling=false;
function onScroll(){if(!scrolling){scrolling=true;document.body.classList.add('xc-scrolling');}
 clearTimeout(scrollTimer);scrollTimer=setTimeout(function(){scrolling=false;document.body.classList.remove('xc-scrolling');},140);}
try{window.addEventListener('scroll',onScroll,{passive:true,capture:true});}catch(e){}
var MODULES=['保险箱','相册','打卡','树洞','收藏','工单','公告','认证'];
function auditModules(){var found={};try{document.querySelectorAll('.wx-entry,.wx-entry2,.list-item,button,a').forEach(function(el){
 var t=(el.textContent||'').trim();MODULES.forEach(function(m){if(t.indexOf(m)>=0)found[m]=true;});});}catch(e){}
 window.__xcModuleAudit1268=found;return found;}
function fixClose(root){try{(root||document).querySelectorAll('.pg-x,.fx-close,.modal-close,[aria-label="关闭"]').forEach(function(b){
 if(!b.textContent.trim()&&!b.querySelector('svg'))b.textContent='✕';b.setAttribute('aria-label','关闭');});}catch(e){}}
var ticking=false;
function scan(){if(ticking)return;ticking=true;requestAnimationFrame(function(){ticking=false;fixClose();if(window.xcFix1267)xcFix1267.fixIcons();auditModules();});}
window.xcFix1268={auditModules:auditModules,fixClose:fixClose,modules:MODULES};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan);else scan();
try{new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});}catch(e){}
})();
