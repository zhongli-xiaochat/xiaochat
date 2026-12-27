/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台夜间层 1346（v225-v233） */
(function(){'use strict';if(window.__nightly1346Admin)return;window.__nightly1346Admin=1;
var $$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
var txt=function(el){return (el&&el.textContent||'').trim()};
/* v226 当前页签自动滚入视野，页签全量不丢 */
function navScroll(){var a=document.querySelector('.side a.active,.sidebar a.active,.nav-item.active');
 if(a&&!a.dataset.xa46){a.dataset.xa46=1;try{a.scrollIntoView({block:'nearest'})}catch(e){}}}
/* v227 搜索清空+Esc+空结果 */
function searchFix(){$$('input[type="search"],input[placeholder*="搜索"]').forEach(function(inp){
 if(inp.dataset.xa46)return;inp.dataset.xa46=1;
 var b=document.createElement('button');b.className='xa-search-clear';b.type='button';
 b.setAttribute('aria-label','清空搜索');b.textContent='×';b.style.display='none';
 inp.addEventListener('input',function(){b.style.display=inp.value?'':'none'});
 inp.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&inp.value){inp.value='';
  inp.dispatchEvent(new Event('input',{bubbles:true}))}});
 b.addEventListener('click',function(){inp.value='';b.style.display='none';
  inp.dispatchEvent(new Event('input',{bubbles:true}));inp.focus()});
 inp.parentNode&&inp.parentNode.appendChild(b);});}
/* v228 表格横滑容器自动标记 */
function tableFix(){$$('.content table,table').forEach(function(t){
 if(t.parentNode&&!t.parentNode.classList.contains('table-wrap')&&t.scrollWidth>t.clientWidth){
  var w=document.createElement('div');w.className='table-wrap';
  t.parentNode.insertBefore(w,t);w.appendChild(t);}});}
/* v229 弹窗 Esc+焦点回退 */
var lastFocus=null;
document.addEventListener('click',function(ev){var b=ev.target.closest&&ev.target.closest('button,a');
 if(b)lastFocus=b},true);
document.addEventListener('keydown',function(ev){if(ev.key!=='Escape')return;
 var open=$$('.drawer:not(.hidden),.modal:not(.hidden),.dialog:not(.hidden)').filter(function(m){return m.offsetParent!==null});
 var top=open[open.length-1];if(!top)return;
 var c=top.querySelector('.xbtn,.close,[aria-label="关闭"]');if(c)c.click();
 if(lastFocus){try{lastFocus.focus({preventScroll:true})}catch(e){}}});
/* v230 加载超时转错误卡 */
var seen=new WeakMap();
function loadingTimeout(){$$('.loading,[class*="loading"]').forEach(function(el){
 if(el.offsetParent===null)return;
 if(!seen.has(el)){seen.set(el,Date.now());return}
 if(Date.now()-seen.get(el)>15000&&!el.dataset.xa46){el.dataset.xa46=1;
  var card=document.createElement('div');card.className='xa-state';card.dataset.kind='error';
  var t=document.createElement('div');t.textContent='这一页没加载出来，可能是网络慢或服务忙。';
  var b=document.createElement('button');b.type='button';b.textContent='重新加载';
  b.addEventListener('click',function(){location.reload()});
  card.appendChild(t);card.appendChild(b);
  el.parentNode&&el.parentNode.insertBefore(card,el.nextSibling);el.style.display='none';}});}
/* v233 重复浮钮只留一个（去冗余） */
function dupFloat(){var seen={};
 $$('button,a').forEach(function(b){var st=getComputedStyle(b);
  if(st.position!=='fixed')return;
  var key=(b.title||txt(b)).slice(0,20);if(!key)return;
  if(seen[key])b.style.display='none';else seen[key]=1;});}
/* 长文 title+图片 lazy */
function misc(){$$('td,.title,.name').forEach(function(el){var t=txt(el);
  if(t.length>24&&!el.title&&!el.children.length)el.title=t});
 $$('img:not([loading])').forEach(function(img){img.loading='lazy';img.decoding='async'});}
function run(){[navScroll,searchFix,tableFix,loadingTimeout,dupFloat,misc].forEach(function(fn){
 try{fn()}catch(e){}})}
var timer=null;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',run);else run();
new MutationObserver(function(){clearTimeout(timer);timer=setTimeout(run,400)})
 .observe(document.documentElement,{childList:true,subtree:true});
setInterval(run,5000);})();
