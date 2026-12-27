/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1308 后台层 2026-12-25：v19 5.0.44 后台手机版——表格横滑有提示、
   按钮触控44px、搜索框键盘对型；不删任何页签功能 */
(function(){'use strict';
function ready(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn);else fn();}
ready(function(){
  document.querySelectorAll('table').forEach(function(t){
    if(t.parentNode&&t.parentNode.classList)t.parentNode.classList.add('xc-admin-tablewrap');
  });
  document.querySelectorAll('input[placeholder*="搜索"],input[type=search]').forEach(function(el){
    el.setAttribute('inputmode','search');el.setAttribute('enterkeyhint','search');
  });
  var bar=document.createElement('div');bar.id='xcAdminOffline1308';bar.className='hidden';
  bar.textContent='当前离线，恢复网络后会自动重连';bar.setAttribute('role','alert');
  document.body.appendChild(bar);
  window.addEventListener('offline',function(){bar.classList.remove('hidden');});
  window.addEventListener('online',function(){bar.classList.add('hidden');});
});
})();
