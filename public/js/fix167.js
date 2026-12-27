/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.167 底导：滑动时隐藏，停止约350ms后出现；顶部/触摸底导时常显 */
(function(){var timer=null,lastY=0;
function show(){document.body.classList.remove('xc167-nav-hide')}
function hide(){var t=document.getElementById('wxTabs');if(t&&!t.classList.contains('hidden'))document.body.classList.add('xc167-nav-hide')}
function onScroll(e){var el=e.target;var y=(el&&el.scrollTop!=null)?el.scrollTop:window.scrollY;
 if(Math.abs(y-lastY)<4)return;lastY=y;
 if(y<40){show();clearTimeout(timer);return}
 hide();clearTimeout(timer);timer=setTimeout(show,350)}
document.addEventListener('scroll',onScroll,{passive:true,capture:true});
document.addEventListener('touchstart',function(e){if(e.target.closest&&e.target.closest('#wxTabs')){clearTimeout(timer);show()}},{passive:true});
document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('#wxTabs button')){clearTimeout(timer);show()}});
})();
