/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.159 UI行为修复：切页串内容/滚动残留/象棋状态/最近对局/骨架跳变 */
(function(){'use strict';if(window.__fix159)return;window.__fix159=1;
function closeOverlays(){document.querySelectorAll('.ui-mask:not(.hidden),#modalMask:not(.hidden),#uiMask:not(.hidden)').forEach(function(m){if(m.id==='uiMask'&&window.closeUiSheet){try{closeUiSheet();return;}catch(e){}}m.classList.add('hidden');});document.body.classList.remove('ai-open157');var ai=document.getElementById('aiChat157');if(ai&&!ai.classList.contains('hidden'))ai.classList.add('hidden');}
var pageMap={chats:'pageChats',friends:'pageChats',wxdiscover:'pageWxdiscover',settings:'pageSettings',discover:'pageDiscover',moments:'pageMoments'};
function wrapSwitch(){if(typeof window.switchNav!=='function'||window.switchNav.__f159)return;var orig=window.switchNav;
window.switchNav=function(nav){closeOverlays();var r=orig.apply(this,arguments);
requestAnimationFrame(function(){var id=pageMap[nav];var pg=id&&document.getElementById(id);
document.querySelectorAll('.page').forEach(function(p){if(pg&&p!==pg&&['pageChats','pageWxdiscover','pageSettings','pageDiscover'].indexOf(p.id)>=0)p.classList.add('hidden');});
if(pg){pg.classList.remove('hidden');var sc=pg.querySelector('.wx-scroll')||pg;if(nav==='wxdiscover'||nav==='discover')sc.scrollTop=0;}
if(nav==='chats'){var t=document.getElementById('listTitle');if(t)t.textContent='消息';}
if(nav==='friends'){var t2=document.getElementById('listTitle');if(t2)t2.textContent='通讯录';}
});return r;};window.switchNav.__f159=1;}
wrapSwitch();var iv=setInterval(function(){wrapSwitch();if(window.switchNav&&window.switchNav.__f159)clearInterval(iv);},500);setTimeout(function(){clearInterval(iv);},15000);
/* 象棋：打开中提示不压副标题、复盘按钮归卡、落子状态即时、最近对局打开时刷新 */
var obs=new MutationObserver(function(){document.querySelectorAll('.cx-sub').forEach(function(el){if(/打开中|加载中/.test(el.textContent)&&el.dataset.f159!=='1'){el.dataset.f159='1';el.style.minHeight='18px';}});
document.querySelectorAll('button').forEach(function(b){if(/AI复盘|复盘/.test(b.textContent)&&b.closest('.cx-wrap')&&!b.closest('.cx-card,.cx-dashcard')){var card=b.closest('.cx-wrap').querySelector('.cx-card,.cx-dashcard');if(card)card.appendChild(b);}});});
obs.observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('click',function(e){var p=e.target.closest&&e.target.closest('.cx-piece,.cx-dot');if(!p)return;
var st=document.querySelector('.cx-status,.cx-turn,[class*="cx-state"]');if(st){st.dataset.f159move=Date.now();}
var rec=document.querySelector('.cx-recent');if(rec)rec.dataset.f159dirty='1';},true);
/* 骨架屏：真实列表出现即移除骨架，防跳变残留 */
var obs2=new MutationObserver(function(){var list=document.getElementById('sideList');if(list&&list.querySelector('.list-item:not(.xc-skel-row)')){document.querySelectorAll('.xc-skel-rows,.xc-skel-top').forEach(function(s){s.remove();});}});
var sl=document.getElementById('sideList');if(sl)obs2.observe(sl,{childList:true});
})();
