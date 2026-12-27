/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* nightly1307 2026-12-24 夜间迭代层（5.0.6-5.0.25）：最后加载，只做兜底/增强，
   不删任何功能；每节对应一个版本，见 nightly-2026-12-24-code-log.md */
(function(){'use strict';
window.XCNightly={ver:'5.0.25',code:178};
window.xcHumanErr=function(e){var m=String((e&&e.message)||e||'');
  if(!m||/Failed to fetch|NetworkError|Load failed/i.test(m))return '网络不通，请检查网络后重试';
  if(/TIMEOUT|超时/.test(m)||(e&&e.code==='TIMEOUT'))return '网络超时，请稍后再试';
  if((e&&e.status===401)||/未登录|登录已过期/.test(m))return '登录状态已失效，请重新登录';
  if(e&&e.status===429)return '操作太频繁，请稍等一会儿再试';
  if(e&&e.status>=500)return '服务器忙，请稍后再试';
  if(/\{[\s\S]*\}|\[object|undefined|null/.test(m))return '操作没成功，请稍后再试';
  return m;};
function ready(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn);else fn();}
window.__xcNightlyReady=ready;
})();

/* v3 5.0.8 骨架屏看门狗：好友/列表骨架超过 8 秒没被真实内容替换，出重试入口不无限转 */
(function(){var since=0;setInterval(function(){
  var sk=document.querySelector('#sideList .xc-fskel');
  if(!sk){since=0;return;}
  if(!since){since=Date.now();return;}
  if(Date.now()-since>8000&&!sk.querySelector('[data-skel-retry]')){
    var d=document.createElement('div');d.className='empty-tip';
    d.innerHTML='列表加载有点久，网络可能不稳 <button type="button" class="ghost small" data-skel-retry>点这里重试</button>';
    sk.appendChild(d);
    d.querySelector('[data-skel-retry]').onclick=function(){since=0;
      if(typeof loadFriends==='function')loadFriends().catch(function(){});
      if(typeof loadConversations==='function')loadConversations().catch(function(){});};
  }
},1000);})();

/* v4 5.0.9 消息页：空态引导（无会话时给添加好友/建群/扫一扫入口，不空白）+
   未读角标一致性（底导/侧栏/标题三处同源清零，不残留） */
(function(){window.__xcNightlyReady(function(){
  setInterval(function(){
    if(document.hidden)return;
    var list=document.getElementById('sideList');
    var title=document.getElementById('listTitle');
    if(list&&title&&title.textContent==='消息'&&!list.children.length&&window.__xcEntered
       &&!list.querySelector('[data-empty-guide]')){
      var d=document.createElement('div');d.className='empty-tip';d.setAttribute('data-empty-guide','1');
      d.innerHTML='还没有会话<br><span style="font-size:13px">加个好友或建个群，就能开始聊天</span><br>'
        +'<button type="button" class="primary small" data-eg="add">添加好友</button> '
        +'<button type="button" class="ghost small" data-eg="group">建群</button> '
        +'<button type="button" class="ghost small" data-eg="scan">扫一扫</button>';
      list.appendChild(d);
      d.querySelector('[data-eg=add]').onclick=function(){if(typeof switchNav==='function')switchNav('addfriend');};
      d.querySelector('[data-eg=group]').onclick=function(){var b=document.getElementById('btnNewGroup');if(b)b.click();};
      d.querySelector('[data-eg=scan]').onclick=function(){if(typeof openScan37==='function')openScan37();};
    }
    /* 角标一致性：底导为 0/隐藏时侧栏同步隐藏，反之同步数字 */
    [['wxChatBadge','railChatBadge'],['wxReqBadge','railReqBadge']].forEach(function(p){
      var s=document.getElementById(p[0]),t=document.getElementById(p[1]);if(!s||!t)return;
      var zero=s.classList.contains('hidden')||!s.textContent||s.textContent==='0';
      t.classList.toggle('hidden',zero);if(!zero)t.textContent=s.textContent;
      if(zero)s.classList.add('hidden');
    });
  },1200);
});})();

/* v5 5.0.10 聊天滚动：看历史时新消息只出提示条不拽走；点提示平滑回底部；
   自己发送的消息平滑跟随（发送按钮点击后短窗内自动贴底） */
(function(){window.__xcNightlyReady(function(){
  var ml=document.getElementById('msgList');if(!ml)return;
  var bar=document.createElement('button');bar.type='button';bar.className='xc-newmsg-bar hidden';
  bar.textContent='有新消息 ↓';bar.setAttribute('aria-label','有新消息，点这里回到底部');
  ml.parentNode.insertBefore(bar,ml.nextSibling);
  function nearBottom(){return ml.scrollHeight-ml.scrollTop-ml.clientHeight<160;}
  var lastCount=0,selfSendUntil=0;
  var send=document.getElementById('btnSend');
  if(send)send.addEventListener('click',function(){selfSendUntil=Date.now()+2500;});
  bar.onclick=function(){bar.classList.add('hidden');ml.scrollTo({top:ml.scrollHeight,behavior:'smooth'});};
  ml.addEventListener('scroll',function(){if(nearBottom())bar.classList.add('hidden');},{passive:true});
  new MutationObserver(function(){
    var c=ml.children.length;
    if(c>lastCount&&lastCount>0){
      if(Date.now()<selfSendUntil||nearBottom())ml.scrollTo({top:ml.scrollHeight,behavior:'smooth'});
      else bar.classList.remove('hidden');
    }
    lastCount=c;
  }).observe(ml,{childList:true});
});})();

/* v7 5.0.12 我的页钱包：切回前台/页面可见时刷新余额；失败保留旧值并小字提示，不清零不误报 */
(function(){var lastFailToast=0;
  function refresh(){if(document.hidden||!window.__xcEntered)return;
    var bal=document.getElementById('meWalletBal');var before=bal?bal.textContent:'';
    if(typeof window.refreshMeStatus==='function'){
      Promise.resolve(window.refreshMeStatus(true)).catch(function(){});
      setTimeout(function(){ /* 刷新后仍是旧值且曾有值：保留旧值，只轻提示一次/分钟 */
        if(bal&&before&&before!=='—'&&bal.textContent===before&&Date.now()-lastFailToast>60000
           &&!document.getElementById('pageSettings').classList.contains('hidden')){
          /* 无法区分未变/失败，只在离线时提示，避免误报 */
          if(!navigator.onLine){lastFailToast=Date.now();if(window.toast)toast('当前离线，余额为上次的数值');}
        }},1800);
    }}
  document.addEventListener('visibilitychange',function(){if(!document.hidden)refresh();});
  window.addEventListener('focus',refresh);
  window.addEventListener('online',refresh);
})();

/* v8 5.0.13 支付防重复付：支付/转账/红包类确认按钮点击后立即锁定 3 秒并改文案，
   防连点双付（服务端幂等键之外的前端第一道闸）；超时文案人话化见 xcHumanErr */
(function(){window.__xcNightlyReady(function(){
  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('button');if(!b||b.disabled)return;
    var t=(b.textContent||'').trim();
    if(!/^(确认支付|立即支付|确认转账|发红包|确认付款|支付)$/.test(t))return;
    var old=b.textContent;b.disabled=true;b.textContent='处理中，请勿重复点击…';
    b.setAttribute('aria-busy','true');
    setTimeout(function(){b.disabled=false;b.textContent=old;b.removeAttribute('aria-busy');},3000);
  },true);
});})();

/* v9 5.0.14 商城/全站图片：未标懒加载的图片补 lazy+async 解码（首屏图除外），
   加载失败的图片给可点重试（重新拉原图一次），不再空白一片 */
(function(){window.__xcNightlyReady(function(){
  function fix(root){(root||document).querySelectorAll('img:not([data-xc-imgfix])').forEach(function(img,i){
    img.setAttribute('data-xc-imgfix','1');
    if(!img.getAttribute('loading')&&img.getBoundingClientRect().top>window.innerHeight)img.loading='lazy';
    if(!img.getAttribute('decoding'))img.decoding='async';
    img.addEventListener('error',function(){
      if(img.dataset.xcRetried)return;img.dataset.xcRetried='1';
      img.classList.add('xc-img-failed');img.title='图片没加载出来，点这里重试';
      img.style.cursor='pointer';
      img.onclick=function(){img.classList.remove('xc-img-failed');var s=img.src;img.src='';img.src=s;};
    });
  });}
  fix(document);
  new MutationObserver(function(ms){ms.forEach(function(m){m.addedNodes.forEach(function(n){
    if(n.nodeType===1)fix(n.parentNode||document);});});}).observe(document.body,{childList:true,subtree:true});
});})();

/* v10 5.0.15 象棋：AI 思考条残留看门狗（思考文案挂超过 45 秒自动清理并提示可重试），
   求和/认输等按钮连点锁定防重复请求 */
(function(){var thinkSince=0;
  setInterval(function(){
    var els=document.querySelectorAll('[class*="thinking"],[id*="thinking"],[id*="Think"]');
    var visible=null;
    els.forEach(function(el){if(el.offsetParent!==null&&/思考/.test(el.textContent||''))visible=el;});
    if(!visible){thinkSince=0;return;}
    if(!thinkSince){thinkSince=Date.now();return;}
    if(Date.now()-thinkSince>45000){visible.style.display='none';thinkSince=0;
      if(window.toast)toast('AI 思考超时已清理，可以继续下或重新开局');}
  },2000);
  document.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('button');if(!b||b.disabled)return;
    if(!/^(求和|认输|悔棋)$/.test((b.textContent||'').trim()))return;
    b.disabled=true;setTimeout(function(){b.disabled=false;},2500);
  },true);
})();

/* v7补 走查C：钱包余额停「—」重试拉取（最多5次/3秒）；头像失败首字兜底不空白方框 */
(function(){var tries=0;var iv=setInterval(function(){
  var bal=document.getElementById('meWalletBal');
  if(!bal||!window.__xcEntered)return;
  if(bal.textContent.trim()!=='—'){clearInterval(iv);return;}
  if(++tries>5){clearInterval(iv);if(window.toast)toast('余额没刷新出来，点钱包可查看');return;}
  if(typeof window.refreshMeStatus==='function')window.refreshMeStatus(true);
},3000);
document.addEventListener('error',function(e){var img=e.target;
  if(!img||img.tagName!=='IMG'||img.dataset.xcAvFb)return;
  if(!/avatar/.test((img.className||'')+img.id))return;
  img.dataset.xcAvFb='1';
  var name=(img.alt||'聊').trim().slice(0,1)||'聊';
  img.src='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dbeafe"/><text x="40" y="52" font-size="34" text-anchor="middle" fill="#1e40af">'+name+'</text></svg>');
},true);})();

/* v10补 走查E：「象棋打开中…」toast 残留压标题，6秒强制收起 */
(function(){setInterval(function(){var t=document.getElementById('toast');
  if(t&&!t.classList.contains('hidden')&&/打开中/.test(t.textContent||'')){
    if(!t.dataset.xcSince)t.dataset.xcSince=Date.now();
    if(Date.now()-Number(t.dataset.xcSince)>6000){t.classList.add('hidden');delete t.dataset.xcSince;}
  }else if(t)delete t.dataset.xcSince;
},1000);})();

/* v11 5.0.16 音乐：坏源/断流人话提示（监听 audio error，区分网络/格式），
   封面失败占位不空白；点歌进播放页由既有逻辑负责，这里补状态可见性 */
(function(){window.__xcNightlyReady(function(){
  document.addEventListener('error',function(e){
    var el=e.target;
    if(el&&el.tagName==='AUDIO'){
      if(window.toast)toast(navigator.onLine?'这首歌的音频源有问题，已尝试自动续播/重连':'网络断了，恢复后会自动续播');
    }
    if(el&&el.tagName==='IMG'&&/cover|m113/.test((el.className||'')+el.id)&&!el.dataset.xcCoverFb){
      el.dataset.xcCoverFb='1';
      el.src='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#1f2937"/><text x="60" y="72" font-size="44" text-anchor="middle" fill="#f9fafb">♪</text></svg>');
    }
  },true);
  /* 播放状态可见：标题栏同步正在播放（切页也知道在播什么） */
  setInterval(function(){
    var a=document.querySelector('audio');
    if(a&&!a.paused&&a.currentSrc&&!document.title.startsWith('♪')){
      document.title='♪ '+document.title.replace(/^♪ /,'');
    }else if((!a||a.paused)&&document.title.startsWith('♪')){
      document.title=document.title.replace(/^♪ /,'');
    }
  },2000);
});})();

/* v12 异动提示限频：同类 toast 10 秒内不重复刷屏 */
(function(){var last={},orig=null;
  var iv=setInterval(function(){
    if(typeof window.toast!=='function'||window.toast._xcRate)return;
    orig=window.toast;
    var wrapped=function(msg){
      var key=String(msg||'').replace(/\d+(\.\d+)?%?/g,'#');
      if(/涨|跌|异动|强平|中奖|开奖/.test(key)){
        var now=Date.now();
        if(last[key]&&now-last[key]<10000)return;
        last[key]=now;
      }
      return orig.apply(this,arguments);
    };
    wrapped._xcRate=true;window.toast=wrapped;clearInterval(iv);
  },500);
  setTimeout(function(){clearInterval(iv);},15000);
})();

/* v13 5.0.18 过期登录统一识别（走查A真修）：主框架在但接口持续401/骨架卡住时，
   全站统一弹「登录已过期，请重新登录」并可一键去登录，不再各页各说各话卡骨架；
   弹窗层级：modal 打开时锁定背景滚动、Esc/返回优先关弹窗；残影浮层清理 */
(function(){window.__xcNightlyReady(function(){
  var shown=false;
  function showExpired(){
    if(shown)return;shown=true;
    var bar=document.createElement('div');bar.id='xcExpiredBar1307';
    bar.setAttribute('role','alert');
    bar.innerHTML='<span>登录已过期，请重新登录后继续使用</span>'
      +'<button type="button" id="xcExpiredGo">去重新登录</button>'
      +'<button type="button" id="xcExpiredClose" aria-label="关闭">✕</button>';
    document.body.appendChild(bar);
    bar.querySelector('#xcExpiredGo').onclick=function(){
      bar.remove();shown=false;
      if(typeof logout==='function'){try{logout();return;}catch(e){}}
      location.reload();
    };
    bar.querySelector('#xcExpiredClose').onclick=function(){bar.remove();};
  }
  window.xcShowExpired1307=showExpired;
  /* 探测：已进主框架但 /api/auth/me 明确401 → 统一提示（网络失败不误报，v3口径） */
  /* 5.0.49 过期条防误报：探针成功即撤条（重新登录后旧条不残留遮挡）；
     骨架卡住只作怀疑，必须 /me 明确401才弹，弱网慢加载不再误报过期 */
  function clearExpired(){var b=document.getElementById('xcExpiredBar1307');if(b)b.remove();shown=false;}
  window.xcClearExpired1307=clearExpired;
  setTimeout(function(){
    if(!window.__xcEntered||typeof api!=='function')return;
    api('/api/auth/me').then(clearExpired).catch(function(e){
      if(e&&e.status===401)showExpired();
    });
  },4000);
  setTimeout(function(){
    var sk=document.querySelector('#sideList .xc-fskel');
    if(sk&&window.__xcEntered&&typeof api==='function'){
      api('/api/auth/me').then(clearExpired).catch(function(e){if(e&&e.status===401)showExpired();});
    }
  },14000);
  setInterval(function(){ /* 已登录且authView隐藏时残留过期条自动撤 */
    var av=document.getElementById('authView');
    if(window.__xcEntered&&av&&av.classList.contains('hidden')){
      var b=document.getElementById('xcExpiredBar1307');
      if(b&&typeof api==='function')api('/api/auth/me').then(clearExpired).catch(function(){});
    }
  },8000);
  /* 弹窗层级：modal 可见时锁背景滚动 */
  var mask=document.getElementById('modalMask');
  if(mask)new MutationObserver(function(){
    document.body.style.overflow=mask.classList.contains('hidden')?'':'hidden';
  }).observe(mask,{attributes:true,attributeFilter:['class']});
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&mask&&!mask.classList.contains('hidden')
       &&typeof closeModal==='function')closeModal();
  });
  /* 残影清理：右缘竖条类空浮层（无文字、极窄、贴右缘）隐藏 */
  setInterval(function(){
    document.querySelectorAll('body>div').forEach(function(el){
      if(el.id==='xcExpiredBar1307'||el.children.length||(el.textContent||'').trim())return;
      var r=el.getBoundingClientRect();
      if(r.width>0&&r.width<=6&&r.height>200&&r.right>=window.innerWidth-2)el.style.display='none';
    });
  },3000);
});})();

/* v17补 走查D：切电脑/手机版或切页后数据重拉（通讯录骨架不重拉、消息不一致修复）；
   图标按钮补 aria-label（无文字按钮读屏可读） */
(function(){window.__xcNightlyReady(function(){
  var lastMode=document.documentElement.className;
  setInterval(function(){
    var mode=document.documentElement.className;
    if(mode!==lastMode){lastMode=mode;
      if(typeof loadConversations==='function')loadConversations().catch(function(){});
      if(typeof loadFriends==='function')loadFriends().catch(function(){});
      if(typeof renderSideList==='function')renderSideList();
    }
  },800);
  document.querySelectorAll('button[title]:not([aria-label])').forEach(function(b){
    if(!(b.textContent||'').trim())b.setAttribute('aria-label',b.title);
  });
});})();

/* v18 5.0.23 游客先玩：游客点关键动作先记下意图，登录成功后自动续接（不丢操作）；
   游客圣诞树/热门树入口保持免登录（既有 guest1241），这里补续接 */
(function(){window.__xcNightlyReady(function(){
  document.querySelectorAll('#guestView button,#guestView .guest-card').forEach(function(b){
    b.addEventListener('click',function(){
      try{localStorage.setItem('xc_guest_intent1307',b.id||(b.textContent||'').trim().slice(0,20));}catch(e){}
    });
  });
  var iv=setInterval(function(){
    if(!window.__xcEntered)return;clearInterval(iv);
    var intent=null;
    try{intent=localStorage.getItem('xc_guest_intent1307');localStorage.removeItem('xc_guest_intent1307');}catch(e){}
    if(intent&&/Tree|圣诞/.test(intent)&&window.openTree1238){
      setTimeout(function(){openTree1238();},600);
    }else if(intent&&/Discover|发现/.test(intent)&&typeof switchNav==='function'){
      setTimeout(function(){switchNav('wxdiscover');},600);
    }
  },1000);
  setTimeout(function(){clearInterval(iv);},120000);
});})();

/* v19 5.0.24 错误人话化：拦截把原始JSON/英文码直接 toast 给用户的情况，统一翻译 */
(function(){var iv=setInterval(function(){
  if(typeof window.toast!=='function'||window.toast._xcHuman)return;
  var orig=window.toast;
  var wrapped=function(msg){
    var m=String(msg==null?'':msg);
    if(/^\s*[\{\[]/.test(m)||/\[object|undefined|null|Error:|TypeError|Failed to fetch/i.test(m)){
      m=window.xcHumanErr?xcHumanErr(new Error(m)):'操作没成功，请稍后再试';
    }
    return orig.call(this,m);
  };
  wrapped._xcHuman=true;wrapped._xcRate=orig._xcRate;
  window.toast=wrapped;clearInterval(iv);
},600);setTimeout(function(){clearInterval(iv);},20000);})();
