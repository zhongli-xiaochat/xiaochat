/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1315 · 5.0.105-5.0.154 真实功能JS (防御式, 不动核心逻辑/资金/权限)
   借鉴只学思路: Apple两层玻璃/无障碍降级, Material3导航, Rocket.Chat无障碍, MIT五态/44px/省略。 */
(function(){'use strict';if(window.__xc1315)return;window.__xc1315=1;
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(_){return null}}
function hash(s){var h=0;for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return String(h)}

/* v1 顶部提示条自动消失记住 + v49 重复公告只留一条 */
function announce(){var bars=$$('.announce-banner');bars.slice(1).forEach(function(b){b.remove()});
 var b=bars[0];if(!b||b.dataset.lg15)return;b.dataset.lg15=1;
 var key='xc_ann15_'+hash((b.textContent||'').trim().slice(0,80));
 if(ls(key)){b.classList.add('hidden');return}
 setTimeout(function(){b.classList.add('lg15-hide');setTimeout(function(){b.classList.add('hidden')},400);ls(key,'1')},6000);
 b.addEventListener('click',function(e){if(e.target.closest('button,a,.xbtn'))ls(key,'1')});}

/* v3 钱包余额'—'人话加载中(不编造金额) + 黑条空浮条隐藏 */
function walletDash(){$$('.me-wallet-bal37,[class*="wallet-bal"],[class*="balance"]').forEach(function(el){
 if(/^\s*[—-]\s*$/.test(el.textContent||'')&&!el.dataset.lg15){el.dataset.lg15=1;el.title='余额加载中,稍后自动刷新'}});
 $$('[class*="float-bar"],[class*="black-bar"]').forEach(function(el){
  if(!(el.textContent||'').trim()&&!el.querySelector('button,a'))el.style.display='none'});}

/* v5 消息列表空态注入 */
function convEmpty(){var list=$('.conv-list,[class*="conv-list"],#convList');if(!list)return;
 var has=list.querySelector('[class*="conv-item"],[class*="chat-item"],li');
 if(!has&&!list.querySelector('.lg15-empty')){var d=document.createElement('div');d.className='lg15-empty';
  d.textContent='还没有会话。去通讯录找朋友,或在发现页逛逛圣诞树、音乐和象棋,开始第一句吧。';list.appendChild(d)}
 if(has){var e=list.querySelector('.lg15-empty');if(e)e.remove()}}

/* v6 Lv经验/成长值口径统一说明 */
function levelLabel(){$$('*').forEach(function(el){if(el.children.length)return;var t=el.textContent||'';
 if(/Lv\.?\s*\d+\s*[·・]\s*\d+\s*经验/.test(t)&&!el.dataset.lg15){el.dataset.lg15=1;
  el.title='等级按成长值计算,下方成长值即当前进度';el.textContent=t.replace(/(\d+)\s*经验/,'成长值 $1')}});}

/* v8 空图标灰块注入首字 */
function emptyIcons(){$$('.disc-hot-ic1292,[class*="task-ic"],[class*="entry-ic"]').forEach(function(el){
 if(!(el.textContent||'').trim()&&!el.querySelector('img,svg')){var p=el.closest('button,a,div');
  var label=p?(p.textContent||'').trim():'';el.textContent=label?label[0]:'·'}});}

/* v9 去冗余: 发现页重复入口只留显眼一处(同名同区, 保留第一个) */
function dedupeEntries(){var seen={};
 $$('.disc-hot1292 button,.disc-hot1292 a,[class*="disc-grid"] button,[class*="disc-grid"] a').forEach(function(el){
  var label=(el.textContent||'').replace(/\s+/g,'').slice(0,12);if(!label)return;
  if(seen[label]&&el.offsetParent){el.dataset.lg15dup=1;el.style.display='none'}else seen[label]=1});}

/* v10 滚动边缘渐隐 */
function fadeScroll(){$$('.conv-list,.disc-scroll,.page,.wx-page').forEach(function(el){
 if(el.scrollHeight>el.clientHeight+40)el.classList.add('lg15-fade-y')});}

/* v13 智能AI模式长期加载中 -> 人话可重试 */
var aiSince=0;
function aiLoading(){var hit=null;$$('*').forEach(function(el){if(!el.children.length&&/智能AI|AI模式/.test(el.textContent||'')&&/加载中|loading/i.test(el.textContent||''))hit=el});
 if(!hit){aiSince=0;return}if(!aiSince)aiSince=Date.now();
 if(Date.now()-aiSince>8000&&!hit.dataset.lg15){hit.dataset.lg15=1;
  hit.textContent=hit.textContent.replace(/加载中[.…]*/,'暂时没加载出来,点这里重试');
  hit.style.cursor='pointer';hit.addEventListener('click',function(){location.reload()},{once:true})}}

/* v15 钱包弹窗标题注入 */
function walletTitle(){$$('[class*="wallet-modal"],[class*="wallet-sheet"],.wallet-pop').forEach(function(m){
 if(m.querySelector('.lg15-wallet-title'))return;var h=m.querySelector('h1,h2,h3,[class*="title"]');
 if(!h||!(h.textContent||'').trim()){var d=document.createElement('div');d.className='lg15-wallet-title';
  d.textContent='我的钱包';m.insertBefore(d,m.firstChild)}});}

/* v16 账单英文类型中文映射补全 */
var BILL={deposit_in:'存入',deposit_out:'取出',transfer_in:'转账收入',transfer_out:'转账支出',
 redpacket_in:'红包收入',redpacket_out:'红包支出',lottery_win:'彩票中奖',lottery_bet:'彩票购买',
 stock_buy:'股票买入',stock_sell:'股票卖出',loan_in:'贷款到账',loan_repay:'贷款还款',
 shop_buy:'商城购买',checkin:'签到奖励',reward:'奖励',fee:'手续费',refund:'退款',
 margin_in:'保证金转入',margin_out:'保证金转出',interest:'利息',tax:'税费',gift:'礼物',vip:'会员'};
function billZh(){$$('*').forEach(function(el){if(el.children.length)return;var t=(el.textContent||'').trim();
 if(BILL[t])el.textContent=BILL[t]})}

/* v18 圣诞返回空圆补箭头 */
function treeBack(){$$('[class*="tree"] [class*="back"],[class*="christmas"] [class*="back"]').forEach(function(el){
 if(!(el.textContent||'').trim()){el.textContent='‹';el.setAttribute('aria-label','返回')}});}

/* v22 象棋打开中/加载中重叠去重 */
function chessLoading(){var seen={};$$('*').forEach(function(el){if(el.children.length)return;
 var t=(el.textContent||'').trim();if(/^(打开中|加载中)[.…]*$/.test(t)){if(seen[t])el.style.display='none';seen[t]=1}});}

/* v23 音乐少歌空态提示 */
function musicEmpty(){var list=$('[class*="music-list"],[class*="song-list"]');if(!list||list.querySelector('.lg15-empty'))return;
 var n=list.querySelectorAll('[class*="song"],li').length;
 if(n>0&&n<=3){var d=document.createElement('div');d.className='lg15-empty';
  d.textContent='歌单还不多,可以上传自己喜欢的歌,上传后点开就能听。';list.appendChild(d)}}

/* v24 商城坏图onload代码外露自愈 */
function stripCodeText(){$$('*').forEach(function(el){if(el.children.length)return;var t=el.textContent||'';
 if(/on(load|error)\s*=|this\.src\s*=/.test(t)&&t.length<300)el.textContent='图片暂时没加载出来'});}

/* v29/v30 笔记: 测试数据弱化 + 作者冒号自愈 */
function notesFix(){$$('.note-grid>*,[class*="note-card"]').forEach(function(card){
 var t=card.textContent||'';if(/测试数据|test\s*data/i.test(t))card.style.opacity='.55';
 $$('*',card).forEach(function(el){if(el.children.length)return;var s=(el.textContent||'').trim();
  if(s===':'||s==='：')el.textContent='小聊用户';
  else if(/^[：:]\s*\S/.test(s))el.textContent=s.replace(/^[：:]\s*/,'')});});}

/* v34 图标按钮aria-label补全 (Rocket.Chat: 图标配文字) */
var ARIA={'‹':'返回','›':'前进','×':'关闭','✕':'关闭','⌕':'搜索','🔍':'搜索','＋':'添加','+':'添加','…':'更多','···':'更多'};
function ariaLabels(){$$('button,a[role="button"]').forEach(function(el){
 if(el.getAttribute('aria-label'))return;var t=(el.textContent||'').trim();
 if(ARIA[t])el.setAttribute('aria-label',ARIA[t]);
 else if(!t&&el.title)el.setAttribute('aria-label',el.title)});}

/* v35 Esc关弹窗+焦点回退 */
var lastFocus=null;
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('button,a');if(b)lastFocus=b},true);
document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;
 var open=$$('.modal:not(.hidden),[class*="sheet"]:not(.hidden),[class*="popup"]:not(.hidden)').filter(function(m){return m.offsetParent});
 var top=open[open.length-1];if(!top)return;
 var close=top.querySelector('[class*="close"],.xbtn,button[aria-label="关闭"]');
 if(close)close.click();else top.classList.add('hidden');
 if(lastFocus&&lastFocus.focus)lastFocus.focus()});

/* v36 图片lazy+坏图占位 */
function imgLazy(){$$('img').forEach(function(img){if(!img.loading)img.loading='lazy';
 if(!img.decoding)img.decoding='async';
 if(!img.dataset.lg15){img.dataset.lg15=1;img.addEventListener('error',function(){
  if(!img.dataset.lg15r){img.dataset.lg15r=1;var s=img.getAttribute('src');
   if(s)setTimeout(function(){img.src=s+(s.indexOf('?')<0?'?':'&')+'r15=1'},600)}
  else img.classList.add('lg15-broken')})}});}

/* v37 长文title */
function longTitle(){$$('[class*="title"],[class*="name"],[class*="sub"]').forEach(function(el){
 var t=(el.textContent||'').trim();if(t.length>18&&!el.title)el.title=t});}

/* v40 重复toast去重 */
function toastDedupe(){var seen={};$$('[class*="toast"]').forEach(function(el){
 var t=(el.textContent||'').trim();if(!t)return;if(seen[t])el.remove();else seen[t]=1});}

function run(){try{announce();walletDash();convEmpty();levelLabel();emptyIcons();dedupeEntries();
 fadeScroll();aiLoading();walletTitle();billZh();treeBack();chessLoading();musicEmpty();
 stripCodeText();notesFix();ariaLabels();imgLazy();longTitle();toastDedupe()}catch(_){}}
run();var n=0;var iv=setInterval(function(){run();if(++n>20)clearInterval(iv)},1500);
new MutationObserver(function(){clearTimeout(window.__xc1315t);window.__xc1315t=setTimeout(run,350)})
 .observe(document.documentElement,{childList:true,subtree:true});
})();
