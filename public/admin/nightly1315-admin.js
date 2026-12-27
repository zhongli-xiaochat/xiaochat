/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1315-admin · 后台真实功能: Esc关抽屉/弹窗+焦点回退, aria-label, 长文title, 图片lazy, 表格横滑提示 */
(function(){'use strict';if(window.__xca1315)return;window.__xca1315=1;
var $$=function(s){return Array.prototype.slice.call(document.querySelectorAll(s))};
var lastFocus=null;
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('button,a');if(b)lastFocus=b},true);
document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;
 var open=$$('.drawer:not(.hidden),[class*="drawer"]:not(.hidden),.modal:not(.hidden),[class*="modal"]:not(.hidden)')
  .filter(function(m){return m.offsetParent});var top=open[open.length-1];if(!top)return;
 var close=top.querySelector('[class*="close"],button[aria-label="关闭"]');
 if(close)close.click();else top.classList.add('hidden');
 if(lastFocus&&lastFocus.focus)lastFocus.focus()});
var ARIA={'×':'关闭','✕':'关闭','‹':'返回','…':'更多','···':'更多','+':'添加'};
function run(){try{
 $$('button,a[role="button"]').forEach(function(el){if(el.getAttribute('aria-label'))return;
  var t=(el.textContent||'').trim();if(ARIA[t])el.setAttribute('aria-label',ARIA[t]);
  else if(!t&&el.title)el.setAttribute('aria-label',el.title)});
 $$('td,[class*="title"],[class*="name"]').forEach(function(el){var t=(el.textContent||'').trim();
  if(t.length>24&&!el.title)el.title=t});
 $$('img').forEach(function(img){if(!img.loading)img.loading='lazy';if(!img.decoding)img.decoding='async'});
 $$('table').forEach(function(tb){var p=tb.parentElement;
  if(p&&!p.classList.contains('table-scroll')&&p.scrollWidth>p.clientWidth+8)p.classList.add('table-scroll')});
}catch(_){}}
run();var n=0;var iv=setInterval(function(){run();if(++n>16)clearInterval(iv)},1500);
new MutationObserver(function(){clearTimeout(window.__xca1315t);window.__xca1315t=setTimeout(run,350)})
 .observe(document.documentElement,{childList:true,subtree:true});
})();
