/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.34 闪照入口加回显眼处：+面板首屏第一排后即见，不再藏更多>娱乐 */
(function(){'use strict';
function openFlash(){let n=0;const go=()=>{if(typeof window.sendFlashPhoto==='function'){window.sendFlashPhoto();return}if(++n<20)setTimeout(go,150);else if(window.toast)toast('闪照正在加载，请再点一次')};go()}
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
function ensure(){
 const panel=document.getElementById('xc1257Panel');if(!panel)return;
 const grid=panel.querySelector(':scope > .xc1257-grid');if(!grid)return;
 let btn=grid.querySelector('[data-flash1264]');
 if(!btn){btn=document.createElement('button');btn.type='button';btn.className='xc1257-item xc1264-flash';btn.dataset.flash1264='1';btn.dataset.label='闪照';btn.setAttribute('aria-label','发送闪照');
 btn.innerHTML='<span class="xc1257-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="27" height="27" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4.5 13.5H11L9.8 22l8.7-11.5H12z"/></svg></span><span class="xc1257-lb">闪照</span><span class="xc1257-sub">阅后即焚</span>';
 const more=grid.querySelector('.xc1257-morebtn');grid.insertBefore(btn,more||null);
 btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();panel.classList.remove('open');const d=panel.querySelector('.xc1257-drawer');if(d)d.hidden=true;openFlash()});}
 /* 更多抽屉里的旧闪照去重，只留首屏一个 */
 panel.querySelectorAll('.xc1257-drawer .xc1257-item[data-label="闪照"]').forEach(x=>x.remove());
}
let t=null;const sweep=()=>{clearTimeout(t);t=setTimeout(ensure,30)};
new MutationObserver(sweep).observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('#btnAttachToggle'))setTimeout(ensure,0)},true);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ensure);else ensure();
})();
