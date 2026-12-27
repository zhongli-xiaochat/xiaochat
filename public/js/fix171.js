/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */

/* 5.0.171 */
(function(){
 // P0-D 首帧缓存登录态：有token先隐藏guest首页防闪未登录
 try{if(localStorage.getItem('xc_token')||localStorage.getItem('xc_uid')){document.documentElement.classList.add('xc-cached-login');var s=document.createElement('style');s.textContent='.xc-cached-login #guestView,.xc-cached-login .guest-home{visibility:hidden!important}';document.head.appendChild(s);}}catch(e){}
 // P0-B 引导跳过持久化：拦截跳过/完成按钮写统一标记，并阻止已标记再弹
 function mark(){try{localStorage.setItem('xc_onboard_done','1');var uid=localStorage.getItem('xc_uid')||'u';localStorage.setItem('xc_ret_onboard_'+uid,'1');}catch(e){}}
 document.addEventListener('click',function(e){var t=e.target;if(t&&/^(跳过|稍后再说|开始新手任务)$/.test((t.textContent||'').trim()))mark();},true);
 var mo=new MutationObserver(function(){try{if(localStorage.getItem('xc_onboard_done')==='1'){var ob=document.querySelector('#modalBox [data-onboard]');if(ob&&window.closeModal)closeModal();}}catch(e){}});
 document.addEventListener('DOMContentLoaded',function(){mo.observe(document.body,{childList:true,subtree:true});});
 // D-1/D-2 死入口与AI时有时无：发现页卡片兜底路由、AI入口常驻注入
 function ensureAI(){var old=document.getElementById('xcAiEntry171');if(old)old.remove();/* 5.0.235 AI客服静态入口在index.html消息页+我的页,旧注入名不对且openAiChat不存在已删 */}
 function fixCards(){
   document.querySelectorAll('.tool-item,.wx-centry,[class*="discover"] .card').forEach(function(el){
     var txt=(el.textContent||'').trim();
     var icon=el.querySelector('.icon,.wx-cico,[class*="ico"]');
     if(icon&&!icon.querySelector('img,svg')&&!icon.textContent.trim()){icon.innerHTML='<span class="icon-fallback">'+(txt[0]||'小')+'</span>';}
     if(/音乐/.test(txt)&&!el.dataset.xc171){el.dataset.xc171=1;el.addEventListener('click',function(ev){setTimeout(function(){var opened=document.querySelector('#musicPage:not(.hidden),.m113-page:not(.hidden)');if(!opened&&window.openMusic113)openMusic113();else if(!opened&&window.toast)toast('音乐打开中…');},350);});}
     if(/照妖镜|病毒查杀|蓝牙/.test(txt)&&!el.dataset.xc171b){el.dataset.xc171b=1;el.addEventListener('click',function(){setTimeout(function(){if(window.toast&&!document.querySelector('.modal:not(.hidden),#modalBox:not(:empty)'))toast(txt.slice(0,12)+' 打开中…');},400);});}
   });
   // 我的页交易去重
   var seen={};document.querySelectorAll('#pageMe .card,#pageMine .card,[id*="Me"] button').forEach(function(el){var t=(el.textContent||'').trim();if(t==='交易'){if(seen[t])el.style.display='none';seen[t]=1;}});
   // 小聊号复制按钮
   document.querySelectorAll('*').forEach(function(el){if(el.children.length===0&&/小聊号[:：]\s*\d+/.test(el.textContent||'')&&!el.dataset.xcCopy){el.dataset.xcCopy=1;var b=document.createElement('button');b.textContent='复制';b.className='ghost small';b.onclick=function(){var n=(el.textContent.match(/\d+/)||[])[0];if(n&&navigator.clipboard)navigator.clipboard.writeText(n);if(window.toast)toast('小聊号已复制');};el.after(b);}});
 }
 setInterval(function(){ensureAI();fixCards();},1500);
 document.addEventListener('DOMContentLoaded',function(){ensureAI();fixCards();});
})();
