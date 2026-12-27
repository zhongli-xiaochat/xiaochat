/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.157 AI专区+豆包式全屏AI聊天+前台UI液态玻璃深化+性能(图片懒加载补齐) */
(function(){
'use strict';
var meta=null, curSession=null, curRole='naimiao', sending=false, pendingImage='';
function esc157(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function toast157(t){ if(window.toast) toast(t); }
async function api157(path,opts){ return api(path,opts||{}); }
async function loadMeta(){ if(meta&&meta.plays&&meta.plays.length) return meta; try{ meta=await api157('/api/ai/play/meta'); }catch(e){ /*161 游客期失败不缓存，登录后重试*/ return {roles:[{key:'naimiao',name:'奶喵',emoji:'🐱',desc:'可爱伙伴'}],plays:[],configured:false}; } return meta; }
window.__xcAiZoneRetry161=function(){ var g=document.getElementById('aiZoneGrid157'); if(!g||g.querySelectorAll('.ai-cell157').length>1)return; g.classList.add('only-big161'); loadMeta().then(function(m){ var grid=document.getElementById('aiZoneGrid157'); if(!grid||!(m.plays||[]).length)return; grid.classList.remove('only-big161'); m.plays.forEach(function(pl){ if(grid.querySelector('[data-play161="'+pl.key+'"]'))return; var b=document.createElement('button'); b.type='button'; b.className='ai-cell157'; b.dataset.play161=pl.key; b.innerHTML='<span>'+esc157(pl.emoji)+'</span><b>'+esc157(pl.name)+'</b><small>'+esc157(pl.desc)+'</small>'; b.onclick=function(){openAiPlay157(pl.key);}; grid.appendChild(b); }); }); };

/* ---------- 发现页 AI 专区宫格 + 消息页入口 ---------- */
function injectEntries(){
  var hero=document.querySelector('.disc-hero1307');
  if(hero && !document.getElementById('aiZone157')){
    var zone=document.createElement('section'); zone.id='aiZone157'; zone.className='ai-zone157';
    zone.innerHTML='<div class="ai-zone-head157"><b>✦ AI 专区</b><span>聊天伙伴 · 玩法 · 写作</span>'
      +'<button type="button" class="ai-zone-all157" onclick="openAiChat157()">打开 AI 聊天 ›</button></div>'
      +'<div class="ai-zone-grid157" id="aiZoneGrid157"><button type="button" class="ai-cell157 big" onclick="openAiChat157()"><span>🐱</span><b>AI 聊天</b><small>奶喵/御姐/毒舌/学霸陪聊</small></button></div>';
    hero.parentNode.insertBefore(zone, hero.nextSibling);
    var _g0=document.getElementById('aiZoneGrid157'); if(_g0)_g0.classList.add('only-big161');
    loadMeta().then(function(m){
      var grid=document.getElementById('aiZoneGrid157'); if(!grid) return; if((m.plays||[]).length)grid.classList.remove('only-big161');
      (m.plays||[]).forEach(function(p){
        var b=document.createElement('button'); b.type='button'; b.className='ai-cell157';
        b.innerHTML='<span>'+esc157(p.emoji)+'</span><b>'+esc157(p.name)+'</b><small>'+esc157(p.desc)+'</small>';
        b.onclick=function(){ openAiPlay157(p.key); };
        grid.appendChild(b);
      });
    });
  }
  var side=document.getElementById('sideList');
  if(side && !document.getElementById('aiChatEntry157')){
    var card=document.createElement('button'); card.type='button'; card.id='aiChatEntry157'; card.className='ai-entry157';
    card.innerHTML='<span class="ai-entry-av157">✦</span><span class="ai-entry-main157"><b>AI 聊天</b><small>奶喵陪聊 · 故事接龙 · 运势签 · 翻译润色</small></span><i>›</i>';
    card.onclick=function(){ openAiChat157(); };
    if((document.getElementById('listTitle')||{}).textContent==='通讯录')card.classList.add('hidden');
    side.parentNode.insertBefore(card, side);
  }
}

/* ---------- 全屏 AI 聊天（豆包式） ---------- */
function ensureOverlay(){
  var ov=document.getElementById('aiChat157'); if(ov) return ov;
  ov=document.createElement('div'); ov.id='aiChat157'; ov.className='ai-chat157 hidden';
  ov.innerHTML=
   '<header class="ai-head157"><button type="button" class="ai-icon157" id="aiBack157" aria-label="返回">‹</button>'
  +'<button type="button" class="ai-title157" id="aiRoleBtn157"><b id="aiRoleName157">🐱 奶喵</b><small id="aiRoleDesc157">可爱又靠谱的小伙伴</small></button>'
  +'<button type="button" class="ai-icon157" id="aiHist157" aria-label="历史会话">☰</button>'
  +'<button type="button" class="ai-icon157" id="aiNew157" aria-label="新对话">＋</button></header>'
  +'<div class="ai-roles157 hidden" id="aiRoles157"></div>'
  +'<div class="ai-sessions157 hidden" id="aiSessions157"></div>'
  +'<main class="ai-msgs157" id="aiMsgs157"></main>'
  +'<div class="ai-topics157" id="aiTopics157"></div>'
  +'<div class="ai-imgprev157 hidden" id="aiImgPrev157"><img alt="待发送图片"><button type="button" id="aiImgDel157">✕</button></div>'
  +'<footer class="ai-inputbar157"><button type="button" class="ai-round157" id="aiPlus157" aria-label="发图片">＋</button>'
  +'<input type="file" id="aiFile157" accept="image/*" class="hidden">'
  +'<textarea id="aiInput157" rows="1" placeholder="和 AI 聊聊…"></textarea>'
  +'<button type="button" class="ai-round157" id="aiVoice157" aria-label="语音输入">🎙</button>'
  +'<button type="button" class="ai-send157" id="aiSend157">发送</button></footer>';
  document.body.appendChild(ov);
  ov.querySelector('#aiBack157').onclick=function(){ ov.classList.add('hidden'); document.body.classList.remove('ai-open157'); };
  ov.querySelector('#aiNew157').onclick=function(){ curSession=null; renderMsgs([]); toast157('新对话开始'); };
  ov.querySelector('#aiRoleBtn157').onclick=function(){ ov.querySelector('#aiRoles157').classList.toggle('hidden'); };
  ov.querySelector('#aiHist157').onclick=toggleSessions;
  ov.querySelector('#aiSend157').onclick=sendChat;
  ov.querySelector('#aiInput157').addEventListener('keydown',function(e){ if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); sendChat(); }});
  ov.querySelector('#aiPlus157').onclick=function(){ ov.querySelector('#aiFile157').click(); };
  ov.querySelector('#aiFile157').onchange=function(){
    var f=this.files&&this.files[0]; if(!f) return;
    if(f.size>5*1024*1024){ toast157('图片太大，选5MB以内的'); return; }
    var rd=new FileReader(); rd.onload=function(){ pendingImage=String(rd.result||'');
      var p=ov.querySelector('#aiImgPrev157'); p.querySelector('img').src=pendingImage; p.classList.remove('hidden'); };
    rd.readAsDataURL(f); this.value='';
  };
  ov.querySelector('#aiImgDel157').onclick=function(){ pendingImage=''; ov.querySelector('#aiImgPrev157').classList.add('hidden'); };
  ov.querySelector('#aiVoice157').onclick=voiceInput;
  var topics=['讲个笑话','陪我成语接龙','抽今日运势签','帮我写祝福','辩论：读书有没有用','故事接龙开始'];
  var tbar=ov.querySelector('#aiTopics157');
  topics.forEach(function(t){ var b=document.createElement('button'); b.type='button'; b.textContent=t;
    b.onclick=function(){ ov.querySelector('#aiInput157').value=t; sendChat(); }; tbar.appendChild(b); });
  return ov;
}
function renderRoles(){
  loadMeta().then(function(m){
    var box=document.getElementById('aiRoles157'); if(!box) return;
    box.innerHTML='';
    (m.roles||[]).forEach(function(r){
      var b=document.createElement('button'); b.type='button'; b.className='ai-role157'+(r.key===curRole?' active':'');
      b.innerHTML='<span>'+esc157(r.emoji)+'</span><b>'+esc157(r.name)+'</b><small>'+esc157(r.desc)+'</small>';
      b.onclick=function(){ curRole=r.key; curSession=null;
        document.getElementById('aiRoleName157').textContent=r.emoji+' '+r.name;
        document.getElementById('aiRoleDesc157').textContent=r.desc;
        box.classList.add('hidden'); renderMsgs([]); renderRoles(); };
      box.appendChild(b);
    });
  });
}
async function toggleSessions(){
  var box=document.getElementById('aiSessions157');
  if(!box.classList.contains('hidden')){ box.classList.add('hidden'); return; }
  box.innerHTML='<div class="ai-empty157">加载中…</div>'; box.classList.remove('hidden');
  try{
    var d=await api157('/api/ai/play/sessions');
    if(!d.sessions.length){ box.innerHTML='<div class="ai-empty157">还没有历史会话，先聊一句吧</div>'; return; }
    box.innerHTML='';
    d.sessions.forEach(function(s){
      var row=document.createElement('div'); row.className='ai-sess157';
      row.innerHTML='<button type="button" class="ai-sess-main157"><b>'+esc157(s.role_emoji)+' '+esc157(s.title||'聊天')+'</b><small>'+esc157(s.role_name)+' · '+new Date(s.updated_at).toLocaleString('zh-CN')+'</small></button><button type="button" class="ai-sess-del157" aria-label="删除">🗑</button>';
      row.querySelector('.ai-sess-main157').onclick=async function(){
        curSession=s.id; curRole=s.role_key; box.classList.add('hidden'); renderRoles();
        var m=await loadMeta(); var r=(m.roles||[]).find(function(x){return x.key===curRole;});
        if(r){ document.getElementById('aiRoleName157').textContent=r.emoji+' '+r.name; document.getElementById('aiRoleDesc157').textContent=r.desc; }
        var d2=await api157('/api/ai/play/sessions/'+s.id+'/messages');
        renderMsgs(d2.messages||[]);
      };
      row.querySelector('.ai-sess-del157').onclick=async function(){
        await api157('/api/ai/play/sessions/'+s.id,{method:'DELETE'}); row.remove(); toast157('已删除');
      };
      box.appendChild(row);
    });
  }catch(e){ box.innerHTML='<div class="ai-empty157">加载失败，稍后再试</div>'; }
}
function bubble(role,text){
  var main=document.getElementById('aiMsgs157');
  var wrap=document.createElement('div'); wrap.className='ai-row157 '+(role==='user'?'me':'ai');
  wrap.innerHTML=(role==='user'?'':'<span class="ai-av157">✦</span>')+'<div class="ai-bubble157"></div>';
  wrap.querySelector('.ai-bubble157').textContent=text;
  main.appendChild(wrap); main.scrollTop=main.scrollHeight;
  return wrap.querySelector('.ai-bubble157');
}
function renderMsgs(list){
  var main=document.getElementById('aiMsgs157'); main.innerHTML='';
  if(!list.length){
    main.innerHTML='<div class="ai-welcome157"><div class="ai-welcome-ic157">✦</div><b>你好，我是你的 AI 伙伴</b><p>陪聊、讲故事、成语接龙、写祝福、翻译润色、看图聊天都可以。点上方名字换性格。</p></div>';
    return;
  }
  list.forEach(function(m){ bubble(m.role,m.content); });
}
function voiceInput(){
  if(window.xcVoice158){ xcVoice158({input:document.getElementById('aiInput157'),btn:document.getElementById('aiVoice157'),context:'AI聊天'}); return; }
  toast157('语音组件加载中，稍后再试');
}
async function sendChat(){
  if(sending) return;
  var inp=document.getElementById('aiInput157');
  var text=inp.value.trim(); if(!text&&!pendingImage) return;
  sending=true; inp.value='';
  bubble('user', text||'[图片]');
  var img=pendingImage; pendingImage='';
  document.getElementById('aiImgPrev157').classList.add('hidden');
  var out=bubble('assistant','思考中…');
  try{
    var r=await fetch('/api/ai/play/chat',{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+(typeof token!=='undefined'?token:(localStorage.getItem('xc_token')||''))},
      body:JSON.stringify({session_id:curSession,role_key:curRole,text:text,image_data:img||undefined,stream:true})});
    var ct=r.headers.get('content-type')||'';
    if(ct.indexOf('text/event-stream')>=0 && r.body && r.body.getReader){
      var reader=r.body.getReader(), dec=new TextDecoder(), buf='', full='';
      out.textContent='';
      for(;;){ var chunk=await reader.read(); if(chunk.done) break;
        buf+=dec.decode(chunk.value,{stream:true});
        var parts=buf.split('\n\n'); buf=parts.pop();
        for(var i=0;i<parts.length;i++){ var line=parts[i].trim(); if(line.indexOf('data:')!==0) continue;
          try{ var j=JSON.parse(line.slice(5));
            if(j.session_id) curSession=j.session_id;
            if(j.t){ full+=j.t; out.textContent=full; }
            if(j.done){ full=j.text||full; out.textContent=full; if(j.session_id)curSession=j.session_id; }
          }catch(e){}
        }
        var main=document.getElementById('aiMsgs157'); main.scrollTop=main.scrollHeight;
      }
      if(!full) out.textContent='这次没生成出来，再发一次试试';
    }else{
      var d=await r.json().catch(function(){return{};});
      if(!r.ok) throw new Error(d.msg||'发送失败');
      curSession=d.session_id||curSession; out.textContent=d.text||'';
    }
  }catch(e){ out.textContent='发送失败：'+(e.message||e)+'，稍后再试'; }
  sending=false;
}
window.openAiChat157=function(roleKey){
  var ov=ensureOverlay();
  if(roleKey) curRole=roleKey;
  ov.classList.remove('hidden'); document.body.classList.add('ai-open157');
  renderRoles();
  if(!document.getElementById('aiMsgs157').children.length) renderMsgs([]);
  setTimeout(function(){ var i=document.getElementById('aiInput157'); if(i&&window.innerWidth>700)i.focus(); },80);
};

/* ---------- 玩法面板 ---------- */
window.openAiPlay157=async function(playKey){
  var m=await loadMeta();
  var p=(m.plays||[]).find(function(x){return x.key===playKey;}); if(!p){ openAiChat157(); return; }
  var old=document.getElementById('aiPlay157'); if(old) old.remove();
  var ov=document.createElement('div'); ov.id='aiPlay157'; ov.className='ai-play157';
  var placeholders={story:'把故事写到哪了？留空让AI开个头',idiom:'出一个成语，或留空AI先出',guess:'回答AI的问题，或留空开始',
    avatar_desc:'喜欢什么风格？如：治愈猫咪、酷炫机车',sign_name:'关键词，如：自由、夜猫子、摄影',blessing:'写给谁？什么场合？',
    fortune:'综合运/财运/桃花运…',debate:'你的观点，或留空选辩题',translate:'粘贴要翻译润色的文字',summarize:'粘贴要总结的长文/聊天记录',
    group_game:'海龟汤/脑筋急转弯/真心话…',joke:'轻松/冷笑话/职场…'};
  ov.innerHTML='<div class="ai-play-card157"><header><b>'+esc157(p.emoji)+' '+esc157(p.name)+'</b><span>'+esc157(p.desc)+'</span>'
    +'<button type="button" id="aiPlayClose157">✕</button></header>'
    +'<textarea id="aiPlayInput157" rows="3" placeholder="'+esc157(placeholders[playKey]||'输入内容')+'"></textarea>'
    +'<button type="button" class="ai-play-go157" id="aiPlayGo157">开始</button>'
    +'<div class="ai-play-out157" id="aiPlayOut157"></div>'
    +(playKey==='blessing'?'<button type="button" class="ai-play-tree157" id="aiPlayTree157">🎄 去圣诞树挂祝福</button>':'')
    +(playKey==='avatar_desc'?'<button type="button" class="ai-play-tree157" id="aiPlayImg158">🎨 生成头像图片</button><div id="aiPlayImgOut158"></div>':'')
    +'</div>';
  document.body.appendChild(ov);
  ov.querySelector('#aiPlayClose157').onclick=function(){ ov.remove(); };
  ov.addEventListener('click',function(e){ if(e.target===ov) ov.remove(); });
  var imgBtn=ov.querySelector('#aiPlayImg158');
  if(imgBtn) imgBtn.onclick=async function(){
    var out2=ov.querySelector('#aiPlayImgOut158'); imgBtn.disabled=true; imgBtn.textContent='生成中…';
    try{
      var d=await api157('/api/ai/play/avatar-image',{method:'POST',body:{prompt:ov.querySelector('#aiPlayInput157').value},timeout:90000});
      out2.innerHTML='<img src="'+esc157(d.image_url)+'" alt="头像" style="width:100%;border-radius:20px;margin-top:12px">'
        +'<div style="color:var(--ai157-sub);font-size:12.5px;margin-top:8px">'+esc157(d.note||'')+'</div>'
        +'<a href="'+esc157(d.image_url)+'" download="xiaochat-avatar" target="_blank" rel="noopener" style="display:block;text-align:center;margin-top:10px;font-weight:700">保存图片</a>';
    }catch(e){ out2.textContent='生成失败：'+(e.message||e); }
    imgBtn.disabled=false; imgBtn.textContent='🎨 再生成一张';
  };
  var treeBtn=ov.querySelector('#aiPlayTree157');
  if(treeBtn) treeBtn.onclick=function(){ ov.remove(); if(window.openTree1238) openTree1238(); };
  ov.querySelector('#aiPlayGo157').onclick=async function(){
    var btn=this, out=ov.querySelector('#aiPlayOut157');
    btn.disabled=true; btn.textContent='AI 思考中…'; out.textContent='';
    try{
      var d=await api157('/api/ai/play/run',{method:'POST',body:{play:playKey,input:ov.querySelector('#aiPlayInput157').value},timeout:90000});
      out.textContent=d.text||'';
      if(d.fallback) out.textContent+='\n\n（本地兜底，模型恢复后更精彩）';
    }catch(e){ out.textContent='失败：'+(e.message||e); }
    btn.disabled=false; btn.textContent='再来一次';
  };
};

/* ---------- 性能：图片懒加载补齐（不改已有逻辑） ---------- */
function lazyImgs(root){
  (root||document).querySelectorAll('img:not([loading])').forEach(function(img){
    if(img.closest('.wx-topbar,.chat-head,#aiChat157')) return;
    img.loading='lazy'; img.decoding='async';
  });
}
var mo=null;
function boot(){
  injectEntries(); lazyImgs(document);
  if(!mo && window.MutationObserver){
    var pending=false;
    mo=new MutationObserver(function(){ if(pending) return; pending=true;
      requestAnimationFrame(function(){ pending=false; injectEntries(); lazyImgs(document); }); });
    mo.observe(document.body,{childList:true,subtree:true});
  }
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',boot); else boot();
setTimeout(boot,1500);
})();
