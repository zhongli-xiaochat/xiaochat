/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1314 后台层：低配降级/坏图占位/抽屉Esc关闭/表格横滑提示 */
(function(){'use strict';if(window.__xcAdmin1314)return;window.__xcAdmin1314=1;
try{if((navigator.hardwareConcurrency||8)<=4||(navigator.deviceMemory&&navigator.deviceMemory<=3))document.documentElement.classList.add('lg-lite')}catch(e){}
document.addEventListener('error',function(e){var t=e.target;if(t&&t.tagName==='IMG'){if(t.dataset.lgRetry!=='1'&&t.src.indexOf('data:')!==0){t.dataset.lgRetry='1';t.src=t.src.split('?')[0]+'?r=1314'}else{t.style.opacity='0';t.alt=t.alt||'图片没加载出来'}}},true);
document.addEventListener('keydown',function(e){if(e.key==='Escape'){var d=document.getElementById('drawer');var c=document.getElementById('drawerClose');if(d&&!d.classList.contains('hidden')&&c)c.click()}});
var raf=0;document.addEventListener('pointermove',function(e){if(raf)return;raf=requestAnimationFrame(function(){raf=0;var t=e.target.closest&&e.target.closest('.side a,.side button,.content .card');if(!t)return;var r=t.getBoundingClientRect();t.style.setProperty('--mx',((e.clientX-r.left)/Math.max(1,r.width)*100)+'%')})},{passive:true});
})();
