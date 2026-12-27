/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.2 后台站长消息中心：申请/权限/意见/bug 实时推送红点列表处理 */
(function () {
'use strict';
if (window.__xcOwnerInbox) return; window.__xcOwnerInbox = true;
var TAB = 'ownerInbox';
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function tok(){try{return localStorage.getItem('xc_admin_token')||'';}catch(e){return '';}}
function req(path,opt){opt=opt||{};
 return fetch('/admin/api/owner-inbox'+path,{method:opt.method||'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok()},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
var curCat='';
function badge(n){var b=$('nav-'+TAB);if(!b)return;var dot=b.querySelector('.oi-dot');
 if(n>0){if(!dot){dot=document.createElement('span');dot.className='oi-dot';dot.style.cssText='background:#e60012;color:#fff;border-radius:999px;font-size:11px;padding:1px 7px;margin-left:6px';b.appendChild(dot);}dot.textContent=n>99?'99+':n;}
 else if(dot)dot.remove();}
function openPage(){
 document.querySelectorAll('.side button[data-tab]').forEach(function(b){b.classList.toggle('active',b.dataset.tab===TAB);});
 var host=$('tabContent'); if(!host)return;
 host.innerHTML='<h2>站长消息中心</h2><div class="card">加载中…</div>';
 req('/state'+(curCat?'?category='+curCat:'')).then(function(s){
  badge(s.unread);
  var cats=Object.keys(s.categories).map(function(k){
   return '<button data-cat="'+k+'" style="margin-right:6px;'+(curCat===k?'font-weight:800':'')+'">'+s.categories[k]+(s.by_category[k]?' ('+s.by_category[k]+')':'')+'</button>';}).join('');
  var rows=s.items.map(function(f){
   var st=f.status==='resolved'?'已处理':(f.status==='replied'?'已回复':'待处理');
   return '<tr><td>'+f.id+'</td><td>'+esc(s.categories[f.category]||f.category||'意见')+'</td><td>'+esc(f.username||f.account||'')+' (#'+f.user_id+')</td>'
    +'<td><b>'+esc(f.title||'')+'</b><br>'+esc(f.content)+'</td><td>'+st+(f.read_at?'':' · <span style="color:#e60012">未读</span>')+'</td>'
    +'<td>'+new Date(f.created_at).toLocaleString()+'</td>'
    +'<td><button data-read="'+f.id+'">已读</button> <button data-reply="'+f.id+'">回复</button> <button data-resolve="'+f.id+'">处理完成</button></td></tr>';}).join('');
  host.innerHTML='<h2>站长消息中心</h2><div class="card"><p>用户申请 / 权限 / 意见 / Bug 实时推送到这里，未读 <b>'+s.unread+'</b> 条。</p>'
   +'<div style="margin-bottom:10px"><button data-cat="" style="margin-right:6px;'+(!curCat?'font-weight:800':'')+'">全部</button>'+cats+'</div>'
   +'<div style="overflow:auto"><table><thead><tr><th>ID</th><th>类型</th><th>用户</th><th>内容</th><th>状态</th><th>时间</th><th>处理</th></tr></thead><tbody>'
   +(rows||'<tr><td colspan="7">暂无消息</td></tr>')+'</tbody></table></div></div>';
  host.querySelectorAll('[data-cat]').forEach(function(b){b.onclick=function(){curCat=b.dataset.cat;openPage();};});
  function handle(id,action,reply){req('/'+id+'/handle',{method:'POST',body:{action:action,reply:reply}}).then(openPage).catch(function(e){alert(e.message);});}
  host.querySelectorAll('[data-read]').forEach(function(b){b.onclick=function(){handle(b.dataset.read,'read');};});
  host.querySelectorAll('[data-resolve]').forEach(function(b){b.onclick=function(){handle(b.dataset.resolve,'resolve');};});
  host.querySelectorAll('[data-reply]').forEach(function(b){b.onclick=async function(){var r=await prompt('回复用户：');if(r)handle(b.dataset.reply,'reply',r);};});
 }).catch(function(e){host.innerHTML='<h2>站长消息中心</h2><div class="card">'+esc(e.message)+'</div>';});
}
window.tabOwnerInbox=openPage;
function inject(){var nav=document.querySelector('.side');if(!nav)return false;
 if(!nav.querySelector('button[data-tab="'+TAB+'"]')){var b=document.createElement('button');b.dataset.tab=TAB;b.id='nav-'+TAB;
  b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4h16v12H8l-4 4z"/></svg>站长消息中心';
  b.onclick=openPage;var who=nav.querySelector('.who');if(who)nav.insertBefore(b,who);else nav.appendChild(b);}
 return true;}
function wrap(){if(window.__xcOiWrapped)return true;var raw=window.switchTab;if(typeof raw!=='function')return false;
 window.__xcOiWrapped=true;window.switchTab=function(tab){if(tab===TAB)return openPage();return raw(tab);};return true;}
function connect(){
 if(!tok()||window.__xcOiEs)return;
 try{var es=new EventSource('/admin/api/owner-inbox/stream?token='+encodeURIComponent(tok()));window.__xcOiEs=es;
  es.onmessage=function(ev){try{var d=JSON.parse(ev.data);badge(d.unread||0);
   if(d.type==='new'){if(window.toast)toast('站长消息中心新消息：'+(d.title||''));var host=$('tabContent');if(host&&document.querySelector('.side button[data-tab="'+TAB+'"].active'))openPage();}
  }catch(e){}};
  es.onerror=function(){try{es.close();}catch(e){}window.__xcOiEs=null;setTimeout(connect,15000);};
 }catch(e){}
}
var tries=0;(function boot(){inject();wrap();connect();
 req('/state').then(function(s){badge(s.unread);}).catch(function(){});
 if(tries++<3)setTimeout(boot,3000);})();
})();
