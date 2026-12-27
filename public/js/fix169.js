/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.169 深度体验修复 */
(function(){
'use strict';
/* AI客服 ** 渲染：把 **粗体** 转 <b>，其余 ** 去掉；MutationObserver 盯聊天区 */
function renderMd(el){
  if(!el||el.dataset.xc169md)return;
  var t=el.textContent||'';
  if(t.indexOf('**')<0)return;
  el.dataset.xc169md='1';
  var esc=t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  el.innerHTML=esc.replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/\*\*/g,'').replace(/\n/g,'<br>');
}
function scanMd(root){(root||document).querySelectorAll('.msg-text,.ai-msg,.chat-msg,.bubble,.support-msg,[class*="ai"] p,[class*="support"] p').forEach(renderMd)}
/* 钱包英文账单类型中文映射 + 延迟骨架即时反馈 */
var WALLET_CN={recharge:'充值',withdraw:'提现',transfer_in:'转账收入',transfer_out:'转账支出',red_packet:'红包',redpacket:'红包',loan:'贷款',repay:'还款',repayment:'还款',purchase:'商城购买',refund:'退款',reward:'奖励',bonus:'奖励',tax:'税费',fee:'手续费',interest:'利息',lottery:'彩票',stock:'股票',trade:'交易',admin_adjust:'后台调整',adjust:'调整',bind_email:'绑定邮箱奖励',signup:'注册奖励',checkin:'签到奖励',vip:'会员',svip:'会员',freeze:'冻结',unfreeze:'解冻',penalty:'扣款',income:'收入',expense:'支出',payment:'支付',receive:'收款',send:'付款'};
function walletCn(root){(root||document).querySelectorAll('*').forEach(function(el){
  if(el.children.length)return;var t=(el.textContent||'').trim();
  if(WALLET_CN[t])el.textContent=WALLET_CN[t];
  else if(/^[a-z_]+$/.test(t)&&WALLET_CN[t.toLowerCase()])el.textContent=WALLET_CN[t.toLowerCase()];
})}
/* 发现页重复入口去重（同文案同区域只留第一个）+ 重叠修正 */
function dedupDiscover(){
  var seen={};
  document.querySelectorAll('#wxDiscoverView .wx-entry,#wxDiscoverView .disc-entry,#wxDiscoverView [data-entry],#discoverView .wx-entry').forEach(function(el){
    var key=(el.textContent||'').replace(/\s+/g,' ').trim().slice(0,24);
    if(!key)return;
    if(seen[key]&&seen[key]!==el){el.style.display='none';el.dataset.xc169dup='1'}
    else seen[key]=el;
  });
}
/* 我的页注销重复：只留设置详情里的一个，我的页入口隐藏 */
function dedupDelete(){
  var a=document.getElementById('btnDeleteAccount'),b=document.getElementById('btnCloseAccount');
  if(a&&b){var row=a.closest('.wx-entry2')||a;row.style.display='none'}
}
/* 热门树卡片整卡可点（委托，含图片/文字区） */
document.addEventListener('click',function(e){
  var card=e.target.closest&&e.target.closest('.xt-hall-card');
  if(card&&card.dataset.code&&window.openTree&&!e.target.closest('button,a')){
    /* 原卡已有 onclick 时不重复触发 */
    if(!card.onclick)window.openTree(card.dataset.code);
  }
},true);
/* 通讯录索引不压行：索引条点击滚动并留白 */
function fixContactsIndex(){
  document.querySelectorAll('.wx-index,.contacts-index,[class*="index-bar"],[class*="alpha-index"]').forEach(function(el){
    el.style.zIndex='5';el.style.pointerEvents='auto';
  });
}
var mo=new MutationObserver(function(muts){
  var need=false;
  muts.forEach(function(m){if(m.addedNodes.length)need=true});
  if(need){clearTimeout(window.__xc169t);window.__xc169t=setTimeout(function(){scanMd();walletCn();dedupDiscover();dedupDelete();fixContactsIndex()},120)}
});
function init(){scanMd();walletCn();dedupDiscover();dedupDelete();fixContactsIndex();
  try{mo.observe(document.body,{childList:true,subtree:true})}catch(e){}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
setInterval(function(){scanMd();walletCn()},3000);
})();
/* 5.0.169b 弹窗/toast 当前界面立即弹出：顶层元素、不排队、新提示直接替换旧提示 */
(function(){
var el=null,timer=null;
function ensure(){if(el&&document.body.contains(el))return el;
 el=document.createElement('div');el.id='xc169Toast';el.setAttribute('role','status');el.setAttribute('aria-live','polite');
 el.style.cssText='position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 14px);transform:translateX(-50%) translateY(-8px);z-index:2147483000;max-width:min(92vw,440px);padding:11px 18px;border-radius:999px;background:rgba(20,32,28,.94);color:#fff;font-size:14px;font-weight:600;text-align:center;box-shadow:0 12px 36px rgba(0,0,0,.28);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s';
 document.body.appendChild(el);return el}
function show(msg){var e=ensure();e.textContent=String(msg==null?'':msg);
 /* 立即显示，不等当前弹窗关闭/页面返回 */
 e.style.opacity='1';e.style.transform='translateX(-50%) translateY(0)';
 clearTimeout(timer);timer=setTimeout(function(){e.style.opacity='0';e.style.transform='translateX(-50%) translateY(-8px)'},2400)}
var prev=window.toast;
window.toast=function(msg){show(msg);try{if(prev&&prev!==window.toast&&/¥|到账|余额/.test(String(msg)))prev(msg)}catch(e){}};
window.toast33=function(msg){show(msg)};
/* 确认/选择弹窗抬到最上层，当前二级页内立即可见 */
var mo=new MutationObserver(function(){document.querySelectorAll('.ui-mask,.modal-mask,#modalMask,.confirm-mask,[class*="confirm"],[role="alertdialog"]').forEach(function(m){
 if(m.classList&&!m.classList.contains('hidden')){m.style.zIndex='2147482000'}})});
try{mo.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']})}catch(e){}
})();
