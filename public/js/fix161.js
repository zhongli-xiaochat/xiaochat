/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.161 切页串内容根修：底导点击不被弹窗遮罩吞掉，同步切页+标题+列表 */
(function(){'use strict';if(window.__fix161)return;window.__fix161=1;
function closeAll161(){
  try{if(window.closeModal)closeModal();}catch(e){}
  document.querySelectorAll('.ui-mask,#modalMask,#uiMask,.modal-mask,.v113-mask,.xc-modal-mask').forEach(function(m){m.classList.add('hidden');m.style.pointerEvents='none';});
  var ai=document.getElementById('aiChat157');if(ai)ai.classList.add('hidden');
  document.body.classList.remove('ai-open157');
}
/* 捕获阶段：弹窗开着点底导，先关弹窗再切页，点击不丢失 */
document.addEventListener('click',function(e){
  var btn=e.target.closest&&e.target.closest('#wxTabs button,.wx-tabs button');
  if(!btn)return;
  var maskOpen=document.querySelector('#modalMask:not(.hidden),.ui-mask:not(.hidden),#uiMask:not(.hidden)');
  if(maskOpen){closeAll161();}
},true);
/* 包 switchNav：同步隐藏其他页+标题+列表渲染，不等 rAF，防串内容 */
function wrap161(){
  if(typeof window.switchNav!=='function'||window.switchNav.__f161)return;
  var orig=window.switchNav;
  window.switchNav=function(nav){
    closeAll161();
    var r=orig.apply(this,arguments);
    var map={chats:'pageChats',friends:'pageChats',wxdiscover:'pageWxdiscover',settings:'pageSettings',discover:'pageDiscover',moments:'pageMoments'};
    var id=map[nav];
    if(id){
      document.querySelectorAll('.page').forEach(function(p){if(p.id!==id)p.classList.add('hidden');});
      var pg=document.getElementById(id);if(pg)pg.classList.remove('hidden');
    }
    if(nav==='chats'||nav==='friends'){
      var t=document.getElementById('listTitle');if(t)t.textContent=nav==='chats'?'消息':'通讯录';
      var ae=document.getElementById('aiChatEntry157');if(ae)ae.classList.toggle('hidden',nav!=='chats');
      try{if(window.renderSideList)renderSideList();}catch(e){}
    }
    /* AI专区玩法未加载（游客期meta失败）时进发现页重试注入 */
    if(nav==='wxdiscover'&&window.__xcAiZoneRetry161)try{__xcAiZoneRetry161();}catch(e){}
    return r;
  };
  window.switchNav.__f161=1;
}
wrap161();var iv=setInterval(function(){wrap161();if(window.switchNav&&window.switchNav.__f161)clearInterval(iv);},400);
setTimeout(function(){clearInterval(iv);},20000);
})();
