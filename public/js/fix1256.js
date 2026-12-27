/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.26：去浮盈条/水印演示模拟字样/成就横幅、快捷条可关、圣诞横幅、
   群邀请同意入群+成员格子点头像、@高亮强提醒、时间戳5分钟合并、群消息状态、
   图片长按保存、查看器关闭钮兜底。协议/风险小字不在界面显眼处（合规一句保留在协议页）。 */
(function(){'use strict';
var STRIP_KEY='xc_quick_strip_off1256';
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v);}catch(e){return null;}}
if(ls(STRIP_KEY)==='1')document.body&&document.body.classList.add('xc-strip-off1256');
window.openQuickStrip1256=function(){ls(STRIP_KEY,'0');document.body.classList.remove('xc-strip-off1256');if(window.renderPluginStrip63)renderPluginStrip63();};

/* toast 拦截：成就/模拟声明/演示字样永不弹 */
function wrapToast(){
  if(window.__xcToast1256||typeof window.toast!=='function')return;
  var orig=window.toast;window.__xcToast1256=true;
  window.toast=function(t){
    var s=String(t||'');
    if(/新成就达成|站内模拟声明/.test(s))return;
    s=s.replace(/虚拟演示/g,'').replace(/演示/g,'').replace(/模拟/g,'站内');
    return orig(s);
  };
}
function clean(){
  ['pnlBar1245','virtBadge1246'].forEach(function(id){var e=document.getElementById(id);if(e)e.remove();});
  document.querySelectorAll('.virt-badge1246').forEach(function(e){e.remove();});
  var c=document.getElementById('xcConn1242');if(c)c.remove();
  /* 界面文字清演示/模拟（协议弹窗与风险小字跳过，合规一句只留协议页） */
  document.querySelectorAll('body *:not(script):not(style):not(textarea):not(input)').forEach(function(el){
    if(el.children.length||el.closest('.modal,.f47-sheet'))return;
    var t=el.textContent||'';
    if(/虚拟演示|演示|模拟/.test(t)&&t.length<80){
      el.textContent=t.replace(/虚拟演示/g,'').replace(/站内模拟/g,'站内').replace(/模拟/g,'站内').replace(/演示/g,'').trim();
      if(!el.textContent)el.style.display='none';
    }
  });
  /* 快捷条关闭钮 */
  var strip=document.getElementById('pluginStrip63');
  if(strip&&!strip.querySelector('.xc-strip-close1256')){
    var b=document.createElement('button');b.type='button';b.className='ghost small xc-strip-close1256';b.textContent='✕';b.title='关闭快捷短语';
    b.onclick=function(){ls(STRIP_KEY,'1');document.body.classList.add('xc-strip-off1256');};
    strip.appendChild(b);
  }
  if(ls(STRIP_KEY)==='1')document.body.classList.add('xc-strip-off1256');
  /* 查看器关闭钮兜底 */
  document.querySelectorAll('.viewer51').forEach(function(v){
    if(!v.querySelector('[data-a="close"],.xc-viewer-close1256')){
      var cb=document.createElement('button');cb.className='xc-viewer-close1256';cb.textContent='✕';
      cb.style.cssText='position:absolute;top:calc(10px + env(safe-area-inset-top));left:12px;width:44px;height:44px;border-radius:50%;border:0;background:rgba(255,255,255,.16);color:#fff;font-size:18px;z-index:5';
      cb.onclick=function(){if(window.closeViewer51)closeViewer51();else v.remove();};
      v.appendChild(cb);
    }
  });
  polishMsgs();
}
function polishMsgs(){
  var list=document.getElementById('msgList');if(!list)return;
  var lastTs=0;
  list.querySelectorAll('.msg-row').forEach(function(row){
    var ts=Number(row.dataset.ts||(row._msg&&row._msg.created_at)||0);
    var meta=row.querySelector('.msg-meta>span:first-child');
    if(meta&&ts){meta.classList.toggle('xc-ts-hide1256',!!lastTs&&ts-lastTs<5*60000);if(!meta.classList.contains('xc-ts-hide1256'))lastTs=ts;}
    /* 群聊自己消息也显示状态 */
    var m=row._msg;
    if(m&&window.me&&m.from_id===me.id&&!row.querySelector('.msg-status')){
      var mm=row.querySelector('.msg-meta');
      if(mm){var sp=document.createElement('span');sp.className='msg-status';
        sp.textContent=m.status==='sending'?'发送中…':m.status==='failed'?'发送失败':m.status==='queued'?'未送达 · 等待网络':'已送达';
        mm.appendChild(sp);}
    }
    /* @ 高亮可点 */
    var bubble=row.querySelector('.bubble');
    if(bubble&&!bubble.dataset.at1256&&m&&m.type==='text'){
      bubble.dataset.at1256='1';
      var walker=document.createTreeWalker(bubble,NodeFilter.SHOW_TEXT),nodes=[];
      while(walker.nextNode())nodes.push(walker.currentNode);
      nodes.forEach(function(n){
        if(!/@[^\s@]{1,30}/.test(n.nodeValue))return;
        var frag=document.createDocumentFragment(),parts=n.nodeValue.split(/(@[^\s@]{1,30})/g);
        parts.forEach(function(part){
          if(/^@/.test(part)){var a=document.createElement('span');a.className='xc-mention1256';a.textContent=part;
            a.onclick=function(){var name=part.slice(1);var mem=(window.groupMembersCache||[]).find(function(x){return x.username===name;});
              if(mem&&window.showProfile)showProfile(mem.user_id);};
            frag.appendChild(a);}
          else frag.appendChild(document.createTextNode(part));
        });
        n.parentNode.replaceChild(frag,n);
      });
    }
    /* @我 强提醒条（每会话一次） */
    if(row.classList.contains('mention-me')&&window.currentChat&&!list.querySelector('.xc-mention-bar1256')){
      var bar=document.createElement('div');bar.className='xc-mention-bar1256';
      bar.innerHTML='<span>有人 @ 了你</span><button type="button">✕</button>';
      bar.querySelector('button').onclick=function(){bar.remove();};
      bar.onclick=function(e){if(e.target.tagName!=='BUTTON')row.scrollIntoView({behavior:'smooth',block:'center'});};
      list.prepend(bar);
    }
    /* 图片长按保存 */
    row.querySelectorAll('img.chat-img').forEach(function(img){
      if(img.dataset.save1256)return;img.dataset.save1256='1';
      var timer=0;
      img.addEventListener('pointerdown',function(){timer=setTimeout(function(){
        var a=document.createElement('a');a.href=img.dataset.xcarg1||img.src;a.download='xiaochat-img.jpg';a.target='_blank';
        document.body.appendChild(a);a.click();a.remove();if(window.toast)toast('已保存图片');
      },650);});
      ['pointerup','pointerleave','pointercancel'].forEach(function(ev){img.addEventListener(ev,function(){clearTimeout(timer);});});
      img.addEventListener('contextmenu',function(e){e.preventDefault();});
    });
  });
  /* 长按菜单改宫格容器 */
  document.querySelectorAll('.msg-menu48').forEach(function(menu){
    if(menu.dataset.grid1256)return;menu.dataset.grid1256='1';
    var items=[].slice.call(menu.querySelectorAll('.mm-item'));
    if(!items.length)return;
    var grid=document.createElement('div');grid.className='mm-grid1256';
    items[0].before(grid);items.forEach(function(it){grid.appendChild(it);});
  });
}
/* 群邀请：启动拉一次合并接口，有邀请弹同意/拒绝；socket 实时同处理 */
function showInvites(list){
  if(!list||!list.length||document.getElementById('xcGroupInvite1256'))return;
  var inv=list[0];
  if(typeof openModal!=='function')return;
  openModal('<div id="xcGroupInvite1256"></div><h3>群邀请</h3><p style="margin:10px 0;line-height:1.7">'+
    (inv.from_name?esc(inv.from_name)+' ':'')+'邀请你加入「'+esc(inv.group_name||'群聊')+'」（'+(inv.member_count||0)+' 人）'+
    (inv.message?'<br>'+esc(inv.message):'')+'</p>'+
    '<div class="m-row"><button class="ghost" id="xcInvNo">拒绝</button><button class="primary" id="xcInvYes">同意加入</button></div>');
  var handle=function(action){api('/api/groups/invites/'+inv.id+'/handle',{method:'POST',body:{action:action}})
    .then(function(d){closeModal();if(d.joined){toast('已加入群聊');if(window.loadGroups)loadGroups();if(window.openChat)openChat('group',d.groupId);}
      else toast('已拒绝邀请');})
    .catch(function(e){toast(e.message||'处理失败');});};
  document.getElementById('xcInvYes').onclick=function(){handle('accept');};
  document.getElementById('xcInvNo').onclick=function(){handle('reject');};
}
window.xcShowGroupInvites1256=showInvites;
function pullInvites(){
  if(!window.me||typeof api!=='function')return;
  api('/api/messages/bootstrap1256').then(function(d){showInvites(d.group_invites||[]);}).catch(function(){}); /* 首屏合并请求 */
}
/* 群详情增强：成员格子+邀请好友+群二维码验证入群（包装 showGroupInfo） */
function wrapGroupInfo(){
  if(window.__xcGroup1256||typeof window.showGroupInfo!=='function')return;
  var orig=window.showGroupInfo;window.__xcGroup1256=true;
  window.showGroupInfo=async function(gid){
    await orig(gid);
    try{
      var modal=document.querySelector('.modal');if(!modal||modal.querySelector('.xc-group1256'))return;
      var d=await api('/api/groups/'+gid+'/members').catch(function(){return null;});
      var members=(d&&d.members)||window.groupMembersCache||[];
      var box=document.createElement('div');box.className='xc-group1256';
      box.innerHTML='<h4 style="margin:14px 0 6px">群成员（'+members.length+'）</h4><div class="xc-members1256">'+
        members.map(function(m){return '<button type="button" class="xc-member1256" data-uid="'+m.user_id+'"><img src="'+avatarUrl(m.avatar,m.username)+'"><span>'+esc(m.username||'')+'</span><small>'+(m.role==='owner'?'群主':m.role==='admin'?'管理员':'')+'</small></button>';}).join('')+
        '</div><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="ghost small" id="xcInvite1256">邀请好友</button>'+
        '<button class="ghost small" id="xcGroupQr1256">群二维码</button></div>';
      modal.appendChild(box);
      box.querySelectorAll('.xc-member1256').forEach(function(b){b.onclick=function(){closeModal();if(window.showProfile)showProfile(Number(b.dataset.uid));};});
      box.querySelector('#xcInvite1256').onclick=async function(){
        if(window.loadFriends)await loadFriends().catch(function(){});
        var fl=(window.friendsData&&friendsData.friends)||[];
        var inIds=new Set(members.map(function(m){return m.user_id;}));
        var cand=fl.filter(function(f){return !inIds.has(f.friend_id);});
        openModal('<h3>邀请好友进群</h3><div class="search-result">'+
          (cand.map(function(f){return '<label class="check-row"><input type="checkbox" class="xc-inv-check" value="'+f.friend_id+'"> '+esc(f.username||'')+'</label>';}).join('')||'暂无可邀请的好友')+
          '</div><div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="xcInvSend">发送邀请</button></div>');
        document.getElementById('xcInvSend').onclick=async function(){
          var ids=[].slice.call(document.querySelectorAll('.xc-inv-check:checked')).map(function(c){return Number(c.value);});
          if(!ids.length)return toast('先勾选好友');
          var r=await api('/api/groups/'+gid+'/invite',{method:'POST',body:{userIds:ids}});
          closeModal();toast('已发送 '+r.sent+' 个邀请，对方同意后入群');
        };
      };
      box.querySelector('#xcGroupQr1256').onclick=async function(){
        try{
          var r=await api('/api/qrcode/generate-group',{method:'POST',body:{groupId:gid}});
          var payload=r.payload||r.code||r.token||'';
          openModal('<h3>群二维码</h3><div id="xcQr1256" style="display:flex;justify-content:center;margin:14px 0"></div>'+
            '<p style="text-align:center;color:var(--muted);font-size:13px;line-height:1.7">扫码后填写验证消息，群主同意后入群</p>'+
            '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
          var host=document.getElementById('xcQr1256');
          if(window.QRCode&&host)new QRCode(host,{text:String(payload),width:220,height:220});
          else if(host)host.textContent=String(payload);
        }catch(e){toast(e.message||'生成失败');}
      };
    }catch(e){}
  };
}
function start(){
  wrapToast();wrapGroupInfo();clean();
  setTimeout(pullInvites,2500);
  if(window.socket&&socket.on){socket.on('group:invite',function(){setTimeout(pullInvites,300);});
    socket.on('group:join-request',function(d){if(window.toast)toast('「'+(d.groupName||'群聊')+'」有新的入群验证消息，去群详情审批');});
    socket.on('group:added',function(){if(window.loadGroups)loadGroups();});}
  var queued=false;
  new MutationObserver(function(){
    if(queued)return;queued=true;
    requestAnimationFrame(function(){queued=false;wrapToast();wrapGroupInfo();clean();});
  }).observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xcFix1256={clean:clean,pullInvites:pullInvites};
})();
