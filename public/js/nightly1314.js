/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1314 5.0.55-5.0.104 前台修复/功能层（最后加载，不删功能） */
(function(){'use strict';if(window.__xcNightly1314)return;window.__xcNightly1314=1;
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
/* v20 低配降级 + 滚动时降 blur 保流畅 */
try{if((navigator.hardwareConcurrency||8)<=4||(navigator.deviceMemory&&navigator.deviceMemory<=3))document.documentElement.classList.add('lg-lite');
if(localStorage.getItem('xc_glass')==='0')document.documentElement.classList.add('lg-no-glass');}catch(e){}
var scrollT;addEventListener('scroll',function(){document.documentElement.classList.add('lg-scrolling');clearTimeout(scrollT);scrollT=setTimeout(function(){document.documentElement.classList.remove('lg-scrolling')},140)},{passive:true,capture:true});
/* v16 高光跟随（节流 rAF，只写 CSS 变量） */
var raf=0;document.addEventListener('pointermove',function(e){if(raf)return;raf=requestAnimationFrame(function(){raf=0;var t=e.target.closest&&e.target.closest('.me-card,.guest-card,.disc-hero-card1307,.modal,.ui-sheet,.wx-rail-btn,.disc-hot-cell1292');if(!t)return;t.classList.add('lg-shine');var r=t.getBoundingClientRect();t.style.setProperty('--mx',((e.clientX-r.left)/Math.max(1,r.width)*100)+'%');t.style.setProperty('--my',((e.clientY-r.top)/Math.max(1,r.height)*100)+'%')})},{passive:true});
/* v2/v5/v35 坏图统一处理：重试一次→玻璃占位/重试钮，绝不外露代码文本 */
document.addEventListener('error',function(e){var t=e.target;if(!t||t.tagName!=='IMG')return;
if(t.dataset.lgRetry!=='1'&&t.src&&t.src.indexOf('data:')!==0){t.dataset.lgRetry='1';var s=t.src.split('?')[0];setTimeout(function(){t.src=s+'?r=1314'},60);return}
t.classList.add('lg-broken');t.alt=t.alt||'图片没加载出来';
var p=t.parentNode;if(p&&p.classList&&p.classList.contains('shop34-img')&&!p.querySelector('.shop34-img-retry')){var b=document.createElement('button');b.type='button';b.className='shop34-img-retry';b.textContent='图片没加载出来，点这里重试';b.onclick=function(ev){ev.stopPropagation();b.textContent='图片加载中…';if(window.renderShop34)window.renderShop34()};p.appendChild(b)}},true);
/* 清理已外露的 onerror 文本节点（存量坏渲染自愈） */
function cleanExposed(root){$$('*',root).forEach(function(el){if(el.children.length===0&&/onload=|onerror=/.test(el.textContent||''))el.textContent='图片没加载出来，点这里重试'})}
/* v7 钱包：账单英文类型中文 + 重复行去重（只藏完全重复行） */
var BILL={deposit_out:'存款支出',deposit_in:'存款存入',deposit:'存款',withdraw:'提现',recharge:'充值',transfer_in:'转账收入',transfer_out:'转账支出',redpacket:'红包',loan:'贷款',repay:'还款',shop:'商城消费',lottery:'彩票',tax:'税费'};
function fixWallet(root){var w=document.createTreeWalker(root||document.body,NodeFilter.SHOW_TEXT);var n;while(n=w.nextNode()){var v=n.nodeValue.trim();if(BILL[v])n.nodeValue=n.nodeValue.replace(v,BILL[v])}
$$('.modal *,.ui-sheet *').forEach(function(el){}); /* 去重在下方 dedupeRows */
dedupeRows()}
function dedupeRows(){var seen={};$$('.modal .m-row,.modal .wx-row,.ui-sheet .m-row,.modal li,.ui-sheet li').forEach(function(el){var k=(el.textContent||'').replace(/\s+/g,' ').trim();if(k.length<4)return;if(seen[k]&&/可用|冻结|积分|余额/.test(k))el.classList.add('lg-dedupe-hide');else seen[k]=1})}
/* v8 公告语义：给公告条补「公告」前缀（不改站长原文） */
function fixAnnounce(){var a=$('#announceText');if(a&&a.textContent.trim()&&!/^公告/.test(a.textContent.trim()))a.textContent='公告：'+a.textContent.trim()}
/* v8 发现三卡在标题上方：把标题节点移到三卡之前（只调顺序不删入口） */
function fixDiscoverOrder(){var hero=$('.disc-hero1307');if(!hero||hero.dataset.lgOrdered)return;var head=hero.parentNode&&hero.parentNode.querySelector('.wx-topbar,.page-head,.disc-head');if(head&&hero.compareDocumentPosition(head)&Node.DOCUMENT_POSITION_FOLLOWING){hero.parentNode.insertBefore(head,hero);hero.dataset.lgOrdered='1'}}
/* v23 骨架屏硬超时撤除 */
setTimeout(function(){var s=$('#xcSkeleton');if(s){s.classList.add('xc-skel-hide');setTimeout(function(){s.remove()},250)}},6000);
/* v24 象棋打开中超时给人话提示不白屏 */
function chessWatch(){$$('*').forEach(function(el){if(el.children.length===0&&/象棋.*打开中|打开中…/.test(el.textContent||'')&&!el.dataset.lgChess){el.dataset.lgChess='1';setTimeout(function(){if(document.body.contains(el)&&/打开中/.test(el.textContent))el.textContent='象棋加载有点慢，网络恢复后点返回再进一次即可，战绩不会丢。'},8000)}})}
/* v49 横幅/浮条关闭记住 */
document.addEventListener('click',function(e){var c=e.target.closest&&e.target.closest('#announceClose,.announce-banner .xbtn');if(c){try{localStorage.setItem('xc_announce_closed1314',String(Date.now()))}catch(_){}}});
/* 观察弹窗/页面变化做轻量修复（节流） */
var pend=0;function sweep(){if(pend)return;pend=setTimeout(function(){pend=0;try{cleanExposed(document.body);fixWallet(document.body);fixAnnounce();fixDiscoverOrder();chessWatch()}catch(e){}},250)}
new MutationObserver(sweep).observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('DOMContentLoaded',sweep);sweep();
window.__xcNightly1314Fix={fixWallet:fixWallet,cleanExposed:cleanExposed};
})();
