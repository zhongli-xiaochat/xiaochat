/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 5.0.173 体验：懒加载/骨架/视频预加载/死入口兜底/设备名/动效
(function(){function lazy(){document.querySelectorAll('img:not([loading])').forEach(function(i){i.loading='lazy';i.decoding='async';});document.querySelectorAll('video').forEach(function(v){v.preload='metadata';});}
function dead(){document.querySelectorAll('button,a,[role=button]').forEach(function(el){if(el.dataset.xc173)return;var t=(el.textContent||'').trim();if(/免登录进房间|音乐/.test(t)&&t.length<40){el.dataset.xc173=1;el.addEventListener('click',function(){setTimeout(function(){if(/音乐/.test(t)&&window.openMusic)openMusic();},50);});}});}
function run(){lazy();dead();}document.addEventListener('DOMContentLoaded',run);new MutationObserver(function(){clearTimeout(window.__xc173t);window.__xc173t=setTimeout(run,300);}).observe(document.documentElement,{childList:true,subtree:true});run();})();
