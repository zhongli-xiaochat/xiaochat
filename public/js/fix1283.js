/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.50 前台显示兜底：空按钮可达名、图片 alt、关闭按钮标注 */
(function(){'use strict';if(window.__xcFix1283)return;window.__xcFix1283=true;
function tidy(){try{
 document.querySelectorAll('img:not([alt])').forEach(function(i){i.alt='图片';});
 document.querySelectorAll('button').forEach(function(b){var t=(b.textContent||'').trim();
  if(!t&&!b.getAttribute('aria-label'))b.setAttribute('aria-label',b.title||'操作');
  if(/^(✕|×|x)$/i.test(t)){b.setAttribute('aria-label','关闭');b.title=b.title||'关闭';}});
}catch(e){}}
var p=false;function sch(){if(p)return;p=true;requestAnimationFrame(function(){p=false;tidy();});}
document.addEventListener('DOMContentLoaded',function(){tidy();new MutationObserver(sch).observe(document.body,{childList:true,subtree:true});});
})();
