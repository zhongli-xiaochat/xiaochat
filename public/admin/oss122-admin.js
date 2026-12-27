/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.22 后台：开源声明与50模块总开关/配置/审计 */
(function(){'use strict';if(window.__xcOss122Admin)return;window.__xcOss122Admin=true;var TAB='oss122';
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function req(path,opt){opt=opt||{};var tok='';try{tok=localStorage.getItem('xc_admin_token')||'';}catch(e){}
 return fetch('/admin/api/oss122'+path,{method:opt.method||'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
function openPage(){document.querySelectorAll('.side button[data-tab]').forEach(function(b){b.classList.toggle('active',b.dataset.tab===TAB);});
 var host=document.getElementById('tabContent');if(!host)return;host.innerHTML='<h2>开源工坊</h2><div class="card">加载中…</div>';
 req('/modules').then(function(s){
  var rows=s.modules.map(function(m){return '<tr><td><b>'+esc(m.name)+'</b><br><small>'+esc(m.key)+' · '+esc(m.license)+' · '+(m.status==='vendored'?'源码已打包':'适配层')+(m.ai?' · AI双层开关':'')+'</small></td>'
   +'<td>'+esc(m.cat)+'<br><small>'+esc(m.use)+'</small></td>'
   +'<td><label><input type="checkbox" data-key="'+m.key+'" '+(m.admin_on?'checked':'')+'> 总开关</label></td>'
   +'<td>'+(m.status==='adapter'?'<input placeholder="服务地址(可选)" data-url="'+m.key+'" style="width:150px"> <button data-cfg="'+m.key+'">保存</button>':'')+'</td></tr>';}).join('');
  var audit=s.audit.map(function(x){return '<tr><td>'+new Date(x.created_at).toLocaleString()+'</td><td>'+esc(x.actor)+' #'+x.user_id+'</td><td>'+esc(x.key)+'</td><td>'+esc(x.action)+'</td><td>'+(x.ok?'成功':'失败')+'</td><td>'+esc(x.detail)+'</td></tr>';}).join('');
  host.innerHTML='<h2>开源工坊（开源声明）</h2><div class="card"><p>共 '+s.count+' 个模块。vendored=上游源码与LICENSE已打包进 third_party/；adapter=原生/外部服务适配层（未打包上游本体），填服务地址后启用。关闭总开关后用户端不加载不执行；AI模块另服从双层AI开关。</p>'
   +'<div style="overflow:auto"><table><thead><tr><th>模块</th><th>用途</th><th>开关</th><th>外部服务配置</th></tr></thead><tbody>'+rows+'</tbody></table></div></div>'
   +'<div class="card"><h3>审计日志（最近100条）</h3><div style="overflow:auto"><table><thead><tr><th>时间</th><th>操作者</th><th>模块</th><th>动作</th><th>结果</th><th>详情</th></tr></thead><tbody>'+(audit||'<tr><td colspan="6">暂无</td></tr>')+'</tbody></table></div></div>';
  host.querySelectorAll('input[data-key]').forEach(function(cb){cb.onchange=function(){
   req('/toggle',{method:'POST',body:{key:cb.dataset.key,on:cb.checked}}).catch(function(e){alert(e.message);cb.checked=!cb.checked;});};});
  fetch('/admin/api/oss123/catalog',{headers:{Authorization:'Bearer '+(localStorage.getItem('xc_admin_token')||'')}}).then(function(r){return r.json();}).then(function(j){
   if(!j.data)return;var d=j.data;
   var rows2=d.modules.map(function(m){return '<tr><td><b>'+esc(m.name)+'</b><br><small>'+esc(m.key)+' · '+esc(m.license)+'</small></td><td>'+esc(m.cat)+' · '+esc(m.mode)+'<br><small>'+esc(m.use)+'；放：'+esc(m.place)+'</small></td>'
    +'<td><label><input type="checkbox" data-key123="'+m.key+'" '+(m.admin_on?'checked':'')+'> 总开关</label></td>'
    +'<td><input placeholder="服务地址(可选)" data-url123="'+m.key+'" style="width:150px"> <button data-cfg123="'+m.key+'">保存</button></td></tr>';}).join('');
   var card=document.createElement('div');card.className='card';
   card.innerHTML='<h3>v1.23 分类接入（'+d.count+'项：本地真实现/独立服务/安卓桥接/AI双层）</h3><div style="overflow:auto"><table><thead><tr><th>模块</th><th>分类/方式/位置</th><th>开关</th><th>服务配置</th></tr></thead><tbody>'+rows2+'</tbody></table></div>';
   host.appendChild(card);
   card.querySelectorAll('input[data-key123]').forEach(function(cb){cb.onchange=function(){
     fetch('/admin/api/oss123/toggle',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(localStorage.getItem('xc_admin_token')||'')},body:JSON.stringify({key:cb.dataset.key123,on:cb.checked})}).catch(function(e){alert(e.message);});};});
   card.querySelectorAll('[data-cfg123]').forEach(function(b){b.onclick=function(){
     var url=card.querySelector('[data-url123="'+b.dataset.cfg123+'"]').value;
     fetch('/admin/api/oss123/config',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(localStorage.getItem('xc_admin_token')||'')},body:JSON.stringify({key:b.dataset.cfg123,url:url,enabled:!!url})}).then(function(){alert('已保存');});};});
  }).catch(function(){});
  host.querySelectorAll('[data-cfg]').forEach(function(b){b.onclick=function(){
   var inp=host.querySelector('input[data-url="'+b.dataset.cfg+'"]');
   req('/config',{method:'POST',body:{key:b.dataset.cfg,url:inp.value,enabled:!!inp.value}}).then(function(){alert('已保存');}).catch(function(e){alert(e.message);});};});
 }).catch(function(e){host.innerHTML='<h2>开源工坊</h2><div class="card">'+esc(e.message)+'</div>';});}
window.tabOss122=openPage;
function inject(){var nav=document.querySelector('.side');if(!nav)return false;
 if(!nav.querySelector('button[data-tab="'+TAB+'"]')){var b=document.createElement('button');b.dataset.tab=TAB;b.id='nav-'+TAB;
  b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>开源工坊';
  b.onclick=openPage;var who=nav.querySelector('.who');if(who)nav.insertBefore(b,who);else nav.appendChild(b);}
 if(window.TAB_PERM)window.TAB_PERM[TAB]='security';return true;}
function wrap(){if(window.__xcOss122Wrapped)return true;var raw=window.switchTab;if(typeof raw!=='function')return false;
 window.__xcOss122Wrapped=true;window.switchTab=function(tab){if(tab===TAB)return openPage();return raw(tab);};return true;}
var tries=0;(function boot(){if((!inject()||!wrap())&&tries++<40)setTimeout(boot,250);})();
})();
