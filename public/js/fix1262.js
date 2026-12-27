/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.32 中奖仓库入口兜底：发现/我的显眼标注「中奖仓库」，旧「我的仓库」文案改名去重。
   抽奖页入口在 v113-frog 转盘页底部大按钮。轻量定时补挂，不做全页观察器扫描。 */
(function(){'use strict';
function openWh(){ if(window.openWarehouse1142)window.openWarehouse1142(); else if(window.v113Warehouse)window.v113Warehouse(); }
function relabel(host){
  if(!host)return 0; var found=0;
  host.querySelectorAll('.v113f-entry,.wx-entry,.wx-entry2').forEach(function(row){
    var txt=(row.textContent||'').replace(/\s+/g,'');
    if(txt.indexOf('中奖仓库')>=0||txt.indexOf('我的仓库')>=0){
      found++;
      if(found>1){row.remove();return;}
      row.classList.add('entry1262-warehouse');
      row.setAttribute('data-entry-key','warehouse1262');
      /* 只改首个文本节点文案，不动图标/副文案结构 */
      row.childNodes.forEach(function(n){ if(n.nodeType===3&&n.textContent.indexOf('我的仓库')>=0)n.textContent=n.textContent.replace('我的仓库','中奖仓库'); });
      if(!row.__wh1262){row.__wh1262=1;var old=row.onclick;row.onclick=function(e){if(window.openWarehouse1142||window.v113Warehouse){openWh();}else if(old)old.call(row,e);};}
    }
  });
  return found;
}
function ensureMirror(){
  var disc=document.getElementById('pageWxdiscover'); if(!disc)return;
  var cards=disc.querySelectorAll('.entry1262-mirror');
  cards.forEach(function(c,i){if(i>0)c.remove();});
  if(cards.length)return;
  var card=document.createElement('button');
  card.type='button'; card.className='entry1262-mirror'; card.setAttribute('data-entry-key','mirror1262');
  card.innerHTML='<span class="m1262-ic">◎</span><span><b>照妖镜 · 图像检测</b><span>磨皮打分 / 翻拍 / AI痕迹，本地离线不上传图片</span></span><i>›</i>';
  card.onclick=function(){ if(window.openOfflineToolbox1259)window.openOfflineToolbox1259(); else if(window.openToolbox1258)window.openToolbox1258(); };
  var tree=disc.querySelector('.xt-entry');
  if(tree&&tree.parentNode===disc)disc.insertBefore(card,tree.nextSibling);
  else disc.insertBefore(card,disc.firstChild);
}
function ensure(){
  relabel(document.getElementById('pageWxdiscover'));
  relabel(document.getElementById('pageSettings'));
  ensureMirror();
}
function start(){ensure();setTimeout(ensure,900);setTimeout(ensure,2600);
  document.addEventListener('click',function(){setTimeout(ensure,400);},true);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xcFix1262={ensure:ensure,openWarehouse:openWh};
})();
