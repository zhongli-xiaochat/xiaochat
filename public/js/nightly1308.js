/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1308 2026-12-25 夜间迭代层（5.0.26-5.0.45）：最后加载，只做兜底/增强，
   不删任何功能；每节对应一个版本，见 nightly-2026-12-25-code-log.md。
   借鉴（只学思路，未引入代码）：空态分支表（加载/失败/筛选空/真空/搜索无结果分开说）、
   ChatUI/MobileBlueprint（MIT，触控48、状态三态、无障碍）、移动端拇指区与安全区做法。 */
(function(){'use strict';
window.XCNightly={ver:'5.0.50',code:203};
function ready(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn);else fn();}
window.__xcNightly2Ready=ready;
})();

/* v1 5.0.26 空态分支：搜索无结果/暂无类空态补 role=status 读屏可听 +
   有搜索词时给「清除搜索」主按钮（回显关键词），不再一句「暂无数据」死胡同 */
(function(){window.__xcNightly2Ready(function(){
  function fix(){document.querySelectorAll('.empty-tip:not([data-xc26])').forEach(function(el){
    el.setAttribute('data-xc26','1');el.setAttribute('role','status');
    var t=el.textContent||'';
    if(!/没有|暂无|未找到|无结果/.test(t))return;
    var inp=document.querySelector('input[type=search],input[placeholder*="搜索"]');
    var kw=inp&&inp.value.trim();
    if(kw&&!el.querySelector('[data-xc26-clear]')){
      var b=document.createElement('button');b.type='button';b.className='ghost small';
      b.setAttribute('data-xc26-clear','1');b.textContent='没找到「'+kw.slice(0,12)+'」，清除搜索看全部';
      b.onclick=function(){inp.value='';inp.dispatchEvent(new Event('input',{bubbles:true}));
        inp.dispatchEvent(new Event('change',{bubbles:true}));};
      el.appendChild(document.createElement('br'));el.appendChild(b);
    }
  });}
  fix();new MutationObserver(function(){fix();}).observe(document.body,{childList:true,subtree:true});
});})();

/* v2 5.0.27 表单即时校验：必填项失焦为空时就地红框+人话提示，填上即消；
   密码框提示长度要求，不等提交才报错 */
(function(){window.__xcNightly2Ready(function(){
  document.addEventListener('focusout',function(e){
    var el=e.target;if(!el||!el.matches||!el.matches('input,textarea'))return;
    var req=el.required||el.getAttribute('aria-required')==='true';
    var empty=!String(el.value||'').trim();
    var bad=(req&&empty)||(el.type==='password'&&el.value&&el.value.length<6);
    el.classList.toggle('xc-field-bad',!!bad);
    var hint=el.parentNode&&el.parentNode.querySelector('.xc-field-hint');
    if(bad&&!hint){hint=document.createElement('div');hint.className='xc-field-hint';
      hint.setAttribute('role','alert');
      hint.textContent=el.type==='password'&&el.value?'密码至少 6 位':'这一项还没填';
      el.parentNode.appendChild(hint);}
    if(!bad&&hint)hint.remove();
  });
  document.addEventListener('input',function(e){
    var el=e.target;if(el&&el.classList)el.classList.remove('xc-field-bad');
  });
});})();

/* v3 5.0.28 弹窗焦点管理：弹窗打开焦点进弹窗、Tab 在弹窗内循环、关闭回到触发按钮 */
(function(){window.__xcNightly2Ready(function(){
  var mask=document.getElementById('modalMask');if(!mask)return;
  var lastFocus=null;
  document.addEventListener('click',function(e){
    if(e.target.closest&&e.target.closest('button'))lastFocus=e.target.closest('button');
  },true);
  new MutationObserver(function(){
    if(!mask.classList.contains('hidden')){
      var f=mask.querySelector('input,button:not([disabled])');
      if(f)setTimeout(function(){f.focus({preventScroll:true});},60);
    }else if(lastFocus&&document.contains(lastFocus)){
      lastFocus.focus({preventScroll:true});
    }
  }).observe(mask,{attributes:true,attributeFilter:['class']});
  document.addEventListener('keydown',function(e){
    if(e.key!=='Tab'||mask.classList.contains('hidden'))return;
    var items=[].slice.call(mask.querySelectorAll('button,input,textarea,select,a[href]'))
      .filter(function(x){return !x.disabled&&x.offsetParent!==null;});
    if(!items.length)return;
    var first=items[0],last=items[items.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  });
});})();

/* v6 5.0.31 输入体验：手机输入框补 autocomplete/inputmode（手机号/验证码/金额键盘对型），
   减少打错；字号16px防iOS聚焦自动缩放见CSS */
(function(){window.__xcNightly2Ready(function(){
  function fix(root){(root||document).querySelectorAll('input:not([data-xc31])').forEach(function(el){
    el.setAttribute('data-xc31','1');
    var hint=((el.placeholder||'')+(el.name||'')+(el.id||''));
    if(/手机|电话|phone|mobile/i.test(hint)){el.setAttribute('inputmode','tel');el.setAttribute('autocomplete','tel');}
    else if(/验证码|code/i.test(hint)){el.setAttribute('inputmode','numeric');el.setAttribute('autocomplete','one-time-code');}
    else if(/金额|amount|price|money/i.test(hint)){el.setAttribute('inputmode','decimal');}
    else if(/邮箱|email/i.test(hint)){el.setAttribute('inputmode','email');el.setAttribute('autocomplete','email');}
    if(el.type==='password'&&!el.getAttribute('autocomplete'))
      el.setAttribute('autocomplete',/注册|新/.test(hint)?'new-password':'current-password');
  });}
  fix(document);
  new MutationObserver(function(){fix(document);}).observe(document.body,{childList:true,subtree:true});
});})();

/* v8 5.0.33 无障碍播报：toast 设 aria-live 读屏可听；未读总数变化节流播报不刷屏 */
(function(){window.__xcNightly2Ready(function(){
  var t=document.getElementById('toast');
  if(t){t.setAttribute('role','status');t.setAttribute('aria-live','polite');}
  var live=document.createElement('div');live.className='xc-sr-only';
  live.setAttribute('aria-live','polite');document.body.appendChild(live);
  var lastTotal=-1,lastSay=0;
  setInterval(function(){
    var b=document.getElementById('wxChatBadge');if(!b)return;
    var n=parseInt(b.textContent,10)||0;
    if(lastTotal>=0&&n>lastTotal&&Date.now()-lastSay>30000){
      live.textContent='有 '+n+' 条未读消息';lastSay=Date.now();
    }
    lastTotal=n;
  },3000);
});})();

/* v9 5.0.34 图片无障碍与性能：无 alt 图片补空 alt（装饰图读屏跳过，不念文件名），
   非首屏大图补 lazy（与1307互补：覆盖动态插入的背景式 img） */
(function(){window.__xcNightly2Ready(function(){
  function fix(){document.querySelectorAll('img:not([data-xc34])').forEach(function(img){
    img.setAttribute('data-xc34','1');
    if(!img.hasAttribute('alt'))img.setAttribute('alt','');
    if(!img.getAttribute('loading')&&img.getBoundingClientRect().top>window.innerHeight*1.5)
      img.loading='lazy';
  });}
  fix();new MutationObserver(function(){fix();}).observe(document.body,{childList:true,subtree:true});
});})();

/* v10 5.0.35 通用提交防连点：保存/提交/确定类按钮点击锁定2秒（支付类1307已管，
   这里补其余表单），防重复提交两条动态/两笔申请 */
(function(){window.__xcNightly2Ready(function(){
  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('button');if(!b||b.disabled)return;
    if(!/^(保存|提交|确定|发布|发送申请|确认)$/.test((b.textContent||'').trim()))return;
    b.disabled=true;b.setAttribute('aria-busy','true');
    setTimeout(function(){b.disabled=false;b.removeAttribute('aria-busy');},2000);
  },true);
});})();

/* v11 5.0.36 离线真状态：只听浏览器 online/offline 事件出横幅，恢复自动收起；
   不做定时探测误报（网络正常绝不误报断网） */
(function(){window.__xcNightly2Ready(function(){
  var bar=document.createElement('div');bar.id='xcOfflineBar1308';bar.className='hidden';
  bar.setAttribute('role','alert');bar.textContent='当前离线，恢复网络后会自动重连';
  document.body.appendChild(bar);
  window.addEventListener('offline',function(){bar.classList.add('hidden');}); /* 5.0.181 离线只由真实探针判定 */
  window.addEventListener('online',function(){bar.classList.add('hidden');
    if(window.toast)toast('网络已恢复');});
  bar.classList.add('hidden'); /* 5.0.181 WebView onLine常误报false,不凭此显示离线 */
});})();

/* v12 5.0.37 列表滚动位置恢复：会话/好友列表切页回来停在原位置，不瞬间跳回顶部 */
(function(){window.__xcNightly2Ready(function(){
  var list=document.getElementById('sideList');if(!list)return;
  var saved=0;
  list.addEventListener('scroll',function(){saved=list.scrollTop;},{passive:true});
  new MutationObserver(function(){
    if(saved>40&&list.scrollTop===0&&list.children.length>3)list.scrollTop=saved;
  }).observe(list,{childList:true});
});})();

/* v13 5.0.38 长页面回顶部：发现/商城等长滚动区下滑后出「回顶部」圆钮，
   手机拇指可达，不遮底导（bottom 避开底导+安全区） */
(function(){window.__xcNightly2Ready(function(){
  var btn=document.createElement('button');btn.type='button';btn.id='xcTopBtn1308';
  btn.className='hidden';btn.textContent='↑';btn.setAttribute('aria-label','回顶部');
  document.body.appendChild(btn);
  function scroller(){return document.scrollingElement||document.documentElement;}
  window.addEventListener('scroll',function(){
    btn.classList.toggle('hidden',scroller().scrollTop<900);
  },{passive:true});
  btn.onclick=function(){window.scrollTo({top:0,behavior:'smooth'});};
});})();

/* v14 5.0.39 截断文字可看全：省略号截断的标题/昵称补 title 属性，长按/悬停看全文 */
(function(){window.__xcNightly2Ready(function(){
  function fix(){document.querySelectorAll('.ellipsis,.truncate,[class*="title"],[class*="name"]').forEach(function(el){
    if(el.title||!el.textContent)return;
    if(el.scrollWidth>el.clientWidth+2)el.title=el.textContent.trim();
  });}
  setInterval(fix,4000);fix();
});})();

/* v15 5.0.40 键盘快捷：按 / 聚焦搜索框（输入中不触发），搜索框 Esc 清空并失焦 */
(function(){window.__xcNightly2Ready(function(){
  document.addEventListener('keydown',function(e){
    var tag=(document.activeElement||{}).tagName;
    if(e.key==='/'&&tag!=='INPUT'&&tag!=='TEXTAREA'){
      var inp=document.querySelector('input[type=search],input[placeholder*="搜索"]:not(.hidden)');
      if(inp&&inp.offsetParent!==null){e.preventDefault();inp.focus();}
    }
    if(e.key==='Escape'&&document.activeElement&&document.activeElement.matches
       &&document.activeElement.matches('input[type=search],input[placeholder*="搜索"]')){
      document.activeElement.value='';
      document.activeElement.dispatchEvent(new Event('input',{bubbles:true}));
      document.activeElement.blur();
    }
  });
});})();

/* v16 5.0.41 复制反馈：点复制类按钮后文案临时变「已复制」2秒，操作有回音不猜 */
(function(){window.__xcNightly2Ready(function(){
  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('button');if(!b)return;
    if(!/复制/.test(b.textContent||'')||b.dataset.xcCopied)return;
    var old=b.textContent;b.dataset.xcCopied='1';
    setTimeout(function(){b.textContent='已复制 ✓';
      setTimeout(function(){b.textContent=old;delete b.dataset.xcCopied;},2000);},80);
  });
});})();

/* v17 5.0.42 发送失败可感知：失败消息补 role=alert 与「点这里重试」提示文案，
   不再只有一个小红点看不懂（重试走既有点击逻辑） */
(function(){window.__xcNightly2Ready(function(){
  function fix(){document.querySelectorAll('.msg-failed,[class*="send-fail"],[class*="msg-error"]').forEach(function(el){
    if(el.dataset.xc42)return;el.dataset.xc42='1';
    el.setAttribute('role','alert');el.title='发送失败，点这里重试';
    el.setAttribute('aria-label','发送失败，点这里重试');
  });}
  fix();new MutationObserver(function(){fix();}).observe(document.body,{childList:true,subtree:true});
});})();

/* v18 5.0.43 时间可读：带 data-ts 的时间元素补完整日期 title，相对时间也能核对 */
(function(){window.__xcNightly2Ready(function(){
  function fix(){document.querySelectorAll('[data-ts]:not([data-xc43])').forEach(function(el){
    el.setAttribute('data-xc43','1');
    var ts=Number(el.getAttribute('data-ts'));
    if(ts>0){var d=new Date(ts<1e12?ts*1000:ts);
      el.title=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')
        +' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}
  });}
  fix();new MutationObserver(function(){fix();}).observe(document.body,{childList:true,subtree:true});
});})();

/* v19补 走查修复（2026-12-25 线上5.0.5实测）：顶部公告横幅关掉后记住不再每页冒；
   同文案横幅切页重现时自动收起（站长换新公告文案则重新显示） */
(function(){window.__xcNightly2Ready(function(){
  var KEY='xc_banner_dismissed1308';
  function scan(){
    document.querySelectorAll('body div').forEach(function(el){
      if(el.children.length>3||el.dataset.xcBanner)return;
      var t=(el.textContent||'').trim();
      if(t.length<4||t.length>60)return;
      var closeBtn=el.querySelector('button');
      if(!closeBtn||!/✕|×|关闭/.test(closeBtn.textContent||''))return;
      var r=el.getBoundingClientRect();
      if(r.top>120||r.width<window.innerWidth*0.6)return;
      el.dataset.xcBanner='1';
      var dismissed=null;try{dismissed=localStorage.getItem(KEY);}catch(e){}
      if(dismissed===t){el.style.display='none';return;}
      closeBtn.addEventListener('click',function(){
        try{localStorage.setItem(KEY,t);}catch(e){}
      });
    });
  }
  scan();setInterval(scan,2500);
});})();
