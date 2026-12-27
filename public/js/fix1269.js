/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.38 发现页圣诞树显眼入口（照妖镜卡上方），唯一去重；消息页入口由 tree1238/fix1261 保障 */
(function(){'use strict';
var TREE_SVG='<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l4.5 6h-2.8L18 15H6l4.3-6H7.5z"/><path d="M12 15v6M8.5 21h7"/></svg>';
function ensure(){
  var disc=document.getElementById('pageWxdiscover'); if(!disc)return;
  var cards=disc.querySelectorAll('.entry1269-tree');
  cards.forEach(function(c,i){if(i>0)c.remove();});
  if(disc.querySelector('.xt-entry')){cards.forEach(function(c){c.remove();});return;} /* fix1298 tree1238大卡已在,不再叠第二张 */
  if(cards.length)return;
  var card=document.createElement('button');
  card.type='button'; card.className='entry1269-tree'; card.setAttribute('data-entry-key','tree1269');
  card.innerHTML='<span class="t1269-ic">'+TREE_SVG+'</span><span><b>圣诞树 · 挂祝福</b><span>种一棵树，朋友来挂祝福，一起定时拆开</span></span><i>›</i>';
  card.onclick=function(){ if(window.openTree1238)window.openTree1238(); };
  var mirror=disc.querySelector('.entry1262-mirror');
  if(mirror&&mirror.parentNode===disc)disc.insertBefore(card,mirror);
  else disc.insertBefore(card,disc.firstChild);
}
function start(){ensure();setTimeout(ensure,900);setTimeout(ensure,2600);
  document.addEventListener('click',function(){setTimeout(ensure,400);},true);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xcFix1269={ensure:ensure};
})();
