/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.21.2 后台：相册隐私管控与审计 */
(function () {
'use strict';
if (window.__xcAlbumPrivAdmin) return; window.__xcAlbumPrivAdmin = true;
var TAB = 'albumPriv';
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function req(path,opt){opt=opt||{};var tok='';try{tok=localStorage.getItem('xc_admin_token')||'';}catch(e){}
 return fetch('/admin/api/album-privacy'+path,{method:opt.method||'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
var VIS={public:'公开',friends:'好友可见',private:'仅自己',selected:'指定人',exclude:'好友(黑名单除外)'};
function openPage(){
 document.querySelectorAll('.side button[data-tab]').forEach(function(b){b.classList.toggle('active',b.dataset.tab===TAB);});
 var host=$('tabContent'); if(!host)return;
 host.innerHTML='<h2>相册隐私</h2><div class="card">加载中…</div>';
 req('/state').then(function(s){
  var rows=s.albums.map(function(a){
   var opts=Object.keys(VIS).map(function(v){return '<option value="'+v+'"'+(a.visibility===v?' selected':'')+'>'+VIS[v]+'</option>';}).join('');
   return '<tr><td>'+a.id+'</td><td>'+esc(a.name)+'</td><td>'+esc(a.owner_name||'')+' (#'+a.owner_id+')</td><td>'+a.photo_count+'</td>'
    +'<td>指定 '+a.allow_count+' / 黑名单 '+a.deny_count+'</td>'
    +'<td><select data-alb="'+a.id+'">'+opts+'</select> <button data-save="'+a.id+'">保存</button></td></tr>';}).join('');
  var audit=s.audit.map(function(x){return '<tr><td>'+new Date(x.created_at).toLocaleString()+'</td><td>'+esc(x.actor_kind)+' #'+x.actor_id+'</td><td>相册 #'+x.album_id+'</td><td>'+esc(x.action)+'</td><td>'+esc(x.detail)+'</td></tr>';}).join('');
  host.innerHTML='<h2>相册隐私</h2>'
   +'<div class="card"><p>新相册默认好友可见；存量公开相册已收紧为好友可见，主人可自行改回。媒体直链按相册可见性服务端鉴权。</p>'
   +'<p>分布：'+Object.keys(VIS).map(function(v){return VIS[v]+' '+(s.counts[v]||0);}).join(' · ')+'</p>'
   +'<div style="overflow:auto"><table><thead><tr><th>ID</th><th>相册</th><th>主人</th><th>照片</th><th>名单</th><th>可见性（强制修改留审计）</th></tr></thead><tbody>'
   +(rows||'<tr><td colspan="6">暂无个人相册</td></tr>')+'</tbody></table></div></div>'
   +'<div class="card"><h3>隐私变更审计（最近100条）</h3><div style="overflow:auto"><table><thead><tr><th>时间</th><th>操作者</th><th>对象</th><th>动作</th><th>详情</th></tr></thead><tbody>'
   +(audit||'<tr><td colspan="5">暂无记录</td></tr>')+'</tbody></table></div></div>';
  host.querySelectorAll('[data-save]').forEach(function(b){b.onclick=function(){
   var sel=host.querySelector('select[data-alb="'+b.dataset.save+'"]');
   req('/albums/'+b.dataset.save+'/visibility',{method:'PUT',body:{visibility:sel.value}})
    .then(function(){openPage();}).catch(function(e){alert(e.message);});};});
 }).catch(function(e){host.innerHTML='<h2>相册隐私</h2><div class="card">'+esc(e.message)+'</div>';});
}
window.tabAlbumPriv=openPage;
function inject(){var nav=document.querySelector('.side');if(!nav)return false;
 if(!nav.querySelector('button[data-tab="'+TAB+'"]')){var b=document.createElement('button');b.dataset.tab=TAB;b.id='nav-'+TAB;
  b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>相册隐私';
  b.onclick=openPage;var who=nav.querySelector('.who');if(who)nav.insertBefore(b,who);else nav.appendChild(b);}
 if(window.TAB_PERM)window.TAB_PERM[TAB]='security';
 return true;}
function wrap(){if(window.__xcAlbumPrivWrapped)return true;var raw=window.switchTab;if(typeof raw!=='function')return false;
 window.__xcAlbumPrivWrapped=true;window.switchTab=function(tab){if(tab===TAB)return openPage();return raw(tab);};return true;}
var tries=0;(function boot(){if((!inject()||!wrap())&&tries++<40)setTimeout(boot,250);})();
})();
