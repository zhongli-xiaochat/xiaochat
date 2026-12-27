/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.236 所有支出/金额提示改顶部正中小灵动岛（苹果风黑胶囊）：只显已扣除/到账金额，
   不显剩余余额、不显长备注、不展开大圆圈。覆盖 toast / F31岛 / xcIsland 三条入口，全场景统一。 */
(function(){'use strict';if(window.__xcIsland236)return;window.__xcIsland236=true;
var css=[
'.xc-island-wrap{top:calc(env(safe-area-inset-top,0px) + 8px)!important;z-index:2147482800!important;padding:0 10px!important}',
'.xc-island{width:fit-content!important;min-width:0!important;max-width:86vw!important;height:auto!important;max-height:48px!important;aspect-ratio:auto!important;border-radius:999px!important;padding:7px 14px 7px 8px!important;gap:8px!important;background:rgba(0,0,0,.92)!important;color:#fff!important;border:1px solid rgba(255,255,255,.14)!important;box-shadow:0 10px 30px rgba(0,0,0,.35)!important;align-items:center!important;overflow:hidden!important}',
'.xc-island.expanded{border-radius:999px!important;padding:7px 14px 7px 8px!important;align-items:center!important}',
'.xc-island .xc-i-mascot,.xc-island .xc-i-icon{width:24px!important;height:24px!important;font-size:13px!important;background:rgba(255,255,255,.14)!important}',
'.xc-island .xc-i-main{flex:none!important}',
'.xc-island .xc-i-title{color:#fff!important;font-size:13px!important;font-weight:700!important;white-space:nowrap!important}',
'.xc-island .xc-i-sub,.xc-island .xc-i-detail,.xc-island .xc-i-go,.xc-island .xc-i-x,.xc-island .xc-i-tax{display:none!important}',
'.xc-island .xc-i-amt{color:#fff!important;font-size:14px!important;font-weight:800!important;min-width:0!important;white-space:nowrap!important}',
'.xc-island .xc-i-amt.neg{color:#ff6b6b!important}.xc-island .xc-i-amt.pos{color:#34c759!important}',
'.f31-island{top:calc(env(safe-area-inset-top,0px) + 8px)!important;width:fit-content!important;min-width:0!important;max-width:86vw!important;height:auto!important;max-height:48px!important;aspect-ratio:auto!important;border-radius:999px!important;padding:7px 14px!important;background:rgba(0,0,0,.92)!important;color:#fff!important;overflow:hidden!important}',
'.f31-island.expanded{border-radius:999px!important;padding:7px 14px!important}',
'.f31-island .f31-i-t{color:#fff!important;font-size:13px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}',
'.f31-island .f31-i-s{color:rgba(255,255,255,.72)!important;max-width:46vw!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}',
'.toast{top:calc(env(safe-area-inset-top,0px) + 8px)!important;width:fit-content!important;max-width:86vw!important;height:auto!important;max-height:48px!important;aspect-ratio:auto!important;border-radius:999px!important;padding:8px 16px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}'
].join('\n');
var st=document.createElement('style');st.id='xcIsland236Style';st.textContent=css;(document.head||document.documentElement).appendChild(st);
function amt(text){var m=/(?:支出|已扣除|扣除|扣款|付款|支付|消费|购买|扣)\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/.exec(text)||/¥\s*(-?[\d,]+(?:\.\d+)?)/.exec(text);return m?Math.round(parseFloat(m[1].replace(/,/g,''))*100):null;}
function isExpense(t){return /支出|已扣除|扣除|扣款|付款成功|支付成功|消费|购买成功|扣费|手续费/.test(t)&&!/收入|到账|退款/.test(t.split('，')[0]);}
function showExpense(cents){if(cents==null)return false;cents=-Math.abs(cents);
 if(window.__xcIslandOrig236){window.__xcIslandOrig236({kind:'expense',title:'已扣除',sub:'',detail:'',amount_cents:cents,duration:2600,priority:1});return true;}
 return false;}
function showMoney(text){var c=amt(text);if(c==null)return false;
 if(/中奖/.test(text)&&!/未中奖|没中/.test(text)&&window.__xcIslandOrig236){window.__xcIslandOrig236({kind:'lottery_win',title:'彩票中奖',sub:'',detail:'',amount_cents:Math.abs(c),duration:3200,priority:1});return true;}
 if(isExpense(text))return showExpense(c);
 if(/收入|到账|收款|退款|入账/.test(text)&&window.__xcIslandOrig236){window.__xcIslandOrig236({kind:'income',title:'已到账',sub:'',detail:'',amount_cents:Math.abs(c),duration:2600,priority:1});return true;}
 return false;}
/* xcIsland：剥余额/长详情，支出只留扣除额 */
if(typeof window.xcIsland==='function'){var orig=window.xcIsland;window.__xcIslandOrig236=orig;
 window.xcIsland=function(o){if(!o||typeof o!=='object')return orig(o);var n={};for(var k in o)n[k]=o[k];
  var cents=n.amount_cents!=null?Number(n.amount_cents):(typeof n.amount==='number'?Number(n.amount):null);
  if(cents!=null&&cents<0){n.kind='expense';n.title='已扣除';n.sub='';n.detail='';n.tax_cents=null;n.fee_cents=null;n.gross_cents=null;n.duration=Math.min(Number(n.duration)||2600,3200);}
  else{if(n.kind==='lottery_win'||/中奖/.test(n.title||'')){n.title='彩票中奖';n.sub='';n.detail='';n.tax_cents=null;n.gross_cents=null;}n.sub=String(n.sub||'').replace(/[·，,]\s*余额\s*¥?[\d,]+(?:\.\d+)?/g,'').replace(/当前余额\s*¥?[\d,]+(?:\.\d+)?/g,'');
   n.detail='';if(n.title==='到账提醒')n.title='已到账';if(n.title==='转账到账')n.title='已到账';n.sub='';}
  return orig(n);};}
/* toast：金额类直接小岛，只显扣除/到账 */
if(typeof window.toast==='function'){var prevToast=window.toast;
 window.toast=function(msg){var t=String(msg==null?'':msg);
  if(/¥|支出|收入|到账|扣款|付款|余额|中奖/.test(t)&&showMoney(t))return;
  return prevToast(t.replace(/[，,]\s*余额\s*¥?[\d,]+(?:\.\d+)?/g,''));};}
/* F31岛：toast_money 改小岛，其余原样但受上面小胶囊 CSS 约束 */
function wrapF31(){if(!window.F31||typeof window.F31.island!=='function'||window.F31.__wrap236)return;
 var origF=window.F31.island;window.F31.__wrap236=true;
 window.F31.island=function(item){try{
   if(item&&(item.key==='toast_money'||item.key==='lottery_win')){
     var t=String(item.sub||item.title||'');
     if(item.key==='toast_money'&&showMoney(t))return;
     if(item.key==='lottery_win'){var c=amt(t);if(c!=null&&window.__xcIslandOrig236){window.__xcIslandOrig236({kind:'lottery_win',title:'彩票中奖',sub:'',detail:'',amount_cents:Math.abs(c),duration:3200,priority:1});return;}}
   }}catch(e){}
  return origF(item);};}
wrapF31();setInterval(wrapF31,3000);
window.__xcShowExpense236=showExpense;
})();
