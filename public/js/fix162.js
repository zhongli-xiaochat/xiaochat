/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.162 首屏占位+通讯录任务卡不压添加好友+侧栏头像默认图 */
(function(){'use strict';if(window.__fix162)return;window.__fix162=1;
function retClosed162(){try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('xc_ret_card_closed_')===0&&localStorage.getItem(k)==='1')return true;}}catch(e){}return false;}
function placeholders162(){
  var host=document.getElementById('chatListView');if(!host)return;
  if(!document.getElementById('retHomeCard')&&!retClosed162()){
    var card=document.createElement('div');card.id='retHomeCard';card.className='xc-ret-ph162';card.setAttribute('aria-hidden','true');
    card.innerHTML='<div class="xc-skel-card162"></div>';
    var tools=host.querySelector('.side-tools');
    if(tools&&tools.nextSibling)host.insertBefore(card,tools.nextSibling);else host.appendChild(card);
  }
  var side=document.getElementById('sideList');
  if(side&&!document.getElementById('aiChatEntry157')&&!document.getElementById('aiEntryPh162')){
    var ph=document.createElement('div');ph.id='aiEntryPh162';ph.setAttribute('aria-hidden','true');
    if((document.getElementById('listTitle')||{}).textContent==='通讯录')ph.classList.add('hidden');
    side.parentNode.insertBefore(ph,side);
  }
  var real=document.getElementById('aiChatEntry157'),ph2=document.getElementById('aiEntryPh162');
  if(real&&ph2)ph2.remove();
}
function railAvatar162(){
  var img=document.getElementById('railAvatar');if(!img)return;
  if(!img.getAttribute('src'))img.src='/img/mascot/icon-naimiao.svg';
  try{
    var me=JSON.parse(localStorage.getItem('xc_cache_me_v1')||'null');
    if(me&&window.avatarUrlRaw)img.src=avatarUrlRaw(me.avatar,me.username);
    else{var mca=document.getElementById('meCardAvatar');if(mca&&mca.getAttribute('src'))img.src=mca.src;}
  }catch(e){}
  img.onerror=function(){img.onerror=null;img.src='/img/mascot/icon-naimiao.svg';};
}
function wrap162(){
  if(typeof window.switchNav!=='function'||window.switchNav.__f162)return;
  var orig=window.switchNav;
  window.switchNav=function(nav){
    var r=orig.apply(this,arguments);
    var card=document.getElementById('retHomeCard');
    if(card)card.classList.toggle('hidden',nav!=='chats');
    var ph=document.getElementById('aiEntryPh162');
    if(ph)ph.classList.toggle('hidden',nav!=='chats');
    if(nav==='friends'){var sl=document.getElementById('sideList');if(sl)sl.scrollTop=0;}
    placeholders162();railAvatar162();
    return r;
  };
  window.switchNav.__f162=1;
}
placeholders162();railAvatar162();wrap162();
var iv=setInterval(function(){placeholders162();railAvatar162();wrap162();
  if(document.getElementById('aiChatEntry157')&&window.switchNav&&window.switchNav.__f162)clearInterval(iv);},400);
setTimeout(function(){clearInterval(iv);},20000);
})();
