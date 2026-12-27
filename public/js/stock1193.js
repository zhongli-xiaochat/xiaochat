/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.19.3 交易主题切换 + 横屏炒股 */
(function(){
 var THEMES=[['white','白色经典','#ffffff'],['dark','深色科技','#0e1626'],['green','墨绿','#0d2417'],['violet','紫蓝','#1a1440']];
 function page(){return document.getElementById('pageStock');}
 function applyTheme(t){var p=page();if(!p)return;p.dataset.stktheme=t;try{localStorage.setItem('xc_stock_theme',t);}catch(e){}
  p.querySelectorAll('.stk-sw[data-theme]').forEach(function(b){b.classList.toggle('on',b.dataset.theme===t);});}
 function applyLand(on){var p=page();if(!p)return;p.classList.toggle('stk-land',!!on);try{localStorage.setItem('xc_stock_land',on?'1':'0');}catch(e){}
  var b=p.querySelector('.stk-land-btn');if(b)b.textContent=on?'竖屏':'横屏炒股';
  try{if(on&&screen.orientation&&screen.orientation.lock)screen.orientation.lock('landscape').catch(function(){});
      if(!on&&screen.orientation&&screen.orientation.unlock)screen.orientation.unlock();}catch(e){}}
 function mount(){var p=page();if(!p||p.querySelector('.stk-themebar'))return;
  var bar=document.createElement('div');bar.className='stk-themebar';
  bar.innerHTML='<span class="lbl">交易主题</span>'+THEMES.map(function(t){return '<button type="button" class="stk-sw" data-theme="'+t[0]+'"><i style="background:'+t[2]+'"></i>'+t[1]+'</button>';}).join('')+'<button type="button" class="stk-sw stk-land-btn">横屏炒股</button><button type="button" class="stk-sw stk-extreme-btn">异动提醒</button>';
  var head=p.querySelector('.page-head');head.after(bar);
  bar.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;
   if(b.dataset.theme)applyTheme(b.dataset.theme);
   if(b.classList.contains('stk-land-btn'))applyLand(!p.classList.contains('stk-land'));
   if(b.classList.contains('stk-extreme-btn')){var off=false;try{off=localStorage.getItem('xc_extreme_off')==='1';localStorage.setItem('xc_extreme_off',off?'0':'1');}catch(e){}b.textContent=off?'异动提醒开':'异动提醒关';b.classList.toggle('on',!off);}});
  var t='dark',l=false;try{t=localStorage.getItem('xc_stock_theme')||'dark';l=localStorage.getItem('xc_stock_land')==='1';}catch(e){}
  applyTheme(t);var _eo=false;try{_eo=localStorage.getItem('xc_extreme_off')==='1';}catch(e){}var _eb=p.querySelector('.stk-extreme-btn');if(_eb){_eb.textContent=_eo?'异动提醒关':'异动提醒开';_eb.classList.toggle('on',!_eo);}
  if(l)p.classList.add('stk-land');var lb=p.querySelector('.stk-land-btn');if(lb)lb.textContent=l?'竖屏':'横屏炒股';}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
 window.__xcStockTheme={apply:applyTheme,land:applyLand};
})();
