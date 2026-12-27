/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.31 圣诞树入口兜底：消息页一登录可见、发现页唯一显眼、游客落地页保留。
   根因：入口等 /hall 成功才挂 + 旧关闭记录记住后永不再显。现默认挂、旧记录作废。 */
(function(){'use strict';
function dedupe(){
  ['chatListView','pageWxdiscover'].forEach(function(id){
    var host=document.getElementById(id);if(!host)return;
    host.querySelectorAll('.xt-entry').forEach(function(x,i){if(i>0)x.remove();});
  });
}
function ensure(){
  dedupe();
  /* 入口被其它渲染清掉时补挂（tree1238 mountEntry 已默认可见） */
  var chat=document.getElementById('chatListView');
  if(chat&&!chat.querySelector('.xt-entry')&&window.XCTree1238&&window.openTree1238){
    /* 触发 tree1238 内部重试：派发可见性事件无副作用，靠其 interval 补挂；这里直接克隆发现页卡兜底 */
    var disc=document.querySelector('#pageWxdiscover .xt-entry');
    if(disc){var c=disc.cloneNode(true);c.onclick=function(e){if(e.target.closest('.xt-close')){try{localStorage.setItem('xc_tree_entry_closed_v3_1261','2');}catch(err){}document.querySelectorAll('.xt-entry').forEach(function(x){x.remove();});return;}window.openTree1238();};
      var anchor=chat.querySelector('.side-tools');if(anchor)chat.insertBefore(c,anchor);else chat.insertBefore(c,chat.firstChild);}
  }
  dedupe();
}
function start(){ensure();setTimeout(ensure,800);setTimeout(ensure,2500);
  document.addEventListener('click',function(){setTimeout(ensure,350);},true);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xcFix1261={ensure:ensure,dedupe:dedupe};
})();
