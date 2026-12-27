/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.50 后台显示兜底：表格横滚包裹、空表中文空态、图片 alt、空按钮可达名、关闭按钮可见 */
(function(){'use strict';if(window.__xcAdminUi1283)return;window.__xcAdminUi1283=true;
function tidy(root){try{
 (root||document).querySelectorAll('table').forEach(function(t){
  if(!t.parentElement||t.parentElement.classList.contains('xc1283-tablewrap')||t.closest('.m-card,.m-scrollwrap'))return;
  var w=document.createElement('div');w.className='xc1283-tablewrap';t.parentNode.insertBefore(w,t);w.appendChild(t);});
 (root||document).querySelectorAll('tbody').forEach(function(tb){
  if(tb.children.length||tb.dataset.xc1283Empty)return;tb.dataset.xc1283Empty='1';
  var cols=1;var tbl=tb.closest('table');if(tbl){var th=tbl.querySelectorAll('thead th');cols=Math.max(1,th.length);}
  var tr=document.createElement('tr');tr.innerHTML='<td colspan="'+cols+'" style="text-align:center;color:var(--xc1283-sub,#5b6b82);padding:28px 12px">暂无数据</td>';tb.appendChild(tr);});
 (root||document).querySelectorAll('img:not([alt])').forEach(function(i){i.alt='图片';});
 (root||document).querySelectorAll('button').forEach(function(b){
  var txt=(b.textContent||'').trim();
  if(!txt&&!b.getAttribute('aria-label'))b.setAttribute('aria-label',b.title||'操作');
  if(/^(✕|×|x)$/i.test(txt)){b.setAttribute('aria-label','关闭');b.title=b.title||'关闭';b.style.minWidth='36px';b.style.minHeight='36px';}});
}catch(e){}}
var pending=false;
function schedule(){if(pending)return;pending=true;requestAnimationFrame(function(){pending=false;tidy(document);});}
document.addEventListener('DOMContentLoaded',function(){tidy(document);
 new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true});});
window.__xcAdminUi1283Tidy=tidy;
})();
