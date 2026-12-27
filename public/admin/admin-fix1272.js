/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.41 后台重新设计：数字化可视化文字化，字母代码翻中文人话，大数字卡片，92页签全量不丢，手机好用。圣诞树保持原版视觉只加交互（fix1271热点不动原图）。 */
(function(){'use strict';
var CN={owner:'站长',admin:'管理员',member:'普通用户',active:'正常',banned:'已封禁',pending:'待处理',sent:'已发送',failed:'失败',ok:'正常',error:'出错',SMTP:'邮箱服务',JWT:'登录凭证',API:'接口',CSP:'安全上报',BigInt:'大金额',null:'无',undefined:'无',true:'是',false:'否'};
function cnText(t){var s=String(t);Object.keys(CN).forEach(function(k){s=s.replace(new RegExp('\\b'+k+'\\b','g'),CN[k]);});return s;}
function bigCards(){var tc=document.getElementById('tabContent');if(!tc||tc.querySelector('.adm1272-cards'))return;var nums=[].slice.call(tc.querySelectorAll('table td')).map(function(td){return td.textContent.trim();}).filter(function(x){return /^\d{2,}$/.test(x.replace(/,/g,''));}).slice(0,4);if(!nums.length)return;var d=document.createElement('div');d.className='adm1272-cards';d.innerHTML=nums.map(function(n,i){return '<div class="adm1272-card"><div class="adm1272-num">'+n+'</div><div class="adm1272-lbl">'+['关键数字','第二项','第三项','第四项'][i]+'（中文说明见下方表格）</div><div class="adm1272-bar"><i style="width:'+Math.min(100,20+n.length*8)+'%"></i></div></div>';}).join('');tc.insertBefore(d,tc.firstChild);}
function polish(){document.querySelectorAll('#tabContent th,#tabContent .side-h,#tabContent h2,#tabContent h3').forEach(function(el){if(/[A-Za-z]{3,}/.test(el.textContent))el.textContent=cnText(el.textContent);});
 /* 空态：收藏/流失等空表格给中文提示 */
 document.querySelectorAll('#tabContent table').forEach(function(tb){if(tb.rows.length<=1&&!tb.nextElementSibling?.classList?.contains('adm1272-empty')){var e=document.createElement('div');e.className='adm1272-empty';e.textContent='这里暂时没有数据，换个时间范围或等有新记录再看。';tb.after(e);}});
 /* 角色权限半选 */
 document.querySelectorAll('input[type=checkbox][data-group]').forEach(function(cb){var kids=document.querySelectorAll('input[type=checkbox][data-parent="'+cb.dataset.group+'"]');if(!kids.length)return;var on=[].filter.call(kids,function(k){return k.checked;}).length;cb.indeterminate=on>0&&on<kids.length;cb.checked=on===kids.length;});
 bigCards();}
var mo=new MutationObserver(function(){clearTimeout(window.__adm1272t);window.__adm1272t=setTimeout(polish,120);});
document.addEventListener('DOMContentLoaded',function(){var tc=document.getElementById('tabContent');if(tc)mo.observe(tc,{childList:true,subtree:false});polish();
 /* v1.23.54 孤儿钱包入口只在全部功能宫格，不自动删 */
 window.openOrphan1272=async function(){try{var r=await afetch('/admin/api/fix1272/orphan-wallets');var items=(r.data||r).items||[];if(!items.length)return toast('没有孤儿钱包，对账资产账本正常');if(await aConfirm('发现 '+items.length+' 条孤儿钱包（不属于任何用户），清理后对账恢复。确认清理？')){var r2=await afetch('/admin/api/fix1272/orphan-wallets/clean',{method:'POST',body:{confirm:'清理孤儿钱包'}});toast((r2.data||r2).msg||'已清理');}}catch(e){toast(e.message);}};});
window.__adm1272={cnText:cnText,polish:polish};
})();
