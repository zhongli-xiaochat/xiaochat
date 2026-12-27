/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.170 小聊云盘：发现页顶部大卡 + 全格式分片断点续传 */
(function(){
'use strict';
var parent=0, crumbs=[], files=[], status=null, busy=false;
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function fmt(n){n=Number(n||0);if(n<1024)return n+' B';var u=['KB','MB','GB','TB'];for(var i=0;i<u.length;i++){n/=1024;if(n<1024||i===u.length-1)return n.toFixed(n>=100?0:1)+' '+u[i]}}
function icon(f){if(f.is_dir)return'📁';var e=(f.ext||'').toLowerCase();if(/^(jpg|jpeg|png|gif|webp|bmp|svg|heic|avif)$/.test(e))return'🖼️';if(/^(mp4|mov|mkv|avi|webm|flv|wmv|m4v|3gp)$/.test(e))return'🎬';if(/^(mp3|flac|wav|m4a|aac|ogg|opus|ape)$/.test(e))return'🎵';if(/^(zip|rar|7z|tar|gz|bz2|xz|iso)$/.test(e))return'🗜️';if(/^(apk|exe|msi|dmg|deb|rpm|ipa|appimage)$/.test(e))return'📦';if(/^(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|md)$/.test(e))return'📄';return'📎'}
function toast2(m){if(window.toast)toast(m);else alert(m)}
function authHeaders(){var t=window.token||localStorage.getItem('token')||'';try{t=t||(window.XcTokenVault&&XcTokenVault.get&&XcTokenVault.get())||''}catch(e){}return t?{Authorization:'Bearer '+t}:{}}
async function req(path,opts){opts=opts||{};if(window.api&&!opts.raw)return api(path,opts);var r=await fetch(path,{method:opts.method||'GET',headers:Object.assign({'Content-Type':'application/json'},authHeaders()),body:opts.body?JSON.stringify(opts.body):undefined});var d=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(d.msg||'请求失败');return d}
function ensureCard(){
 var page=document.getElementById('pageWxdiscover');if(!page||document.getElementById('cloud170Card'))return;
 var card=document.createElement('button');card.type='button';card.id='cloud170Card';card.className='cloud170-card';
 card.innerHTML='<span class="cloud170-card-ic">☁️</span><span class="cloud170-card-main"><b>小聊云盘</b><small>所有格式 · 文件夹批量 · 断点续传 · 登录下载</small></span><span class="cloud170-card-go">打开 ›</span>';
 card.onclick=openCloud170;
 var hot=document.getElementById('discHot1292');
 if(hot&&hot.parentNode)hot.parentNode.insertBefore(card,hot);else page.appendChild(card);
}
function ensureOverlay(){
 if(document.getElementById('cloud170Overlay'))return;
 var o=document.createElement('div');o.id='cloud170Overlay';o.className='cloud170-overlay hidden';
 o.innerHTML='<div class="cloud170-head"><button type="button" id="cloud170Back">‹ 返回</button><b>☁️ 小聊云盘</b><span></span></div>'
 +'<div class="cloud170-body"><div class="cloud170-cap" id="cloud170Cap">加载容量…</div>'
 +'<div class="cloud170-actions"><button type="button" id="cloud170UpFiles">⬆ 上传文件</button><button type="button" id="cloud170UpFolder">📁 上传文件夹</button><button type="button" id="cloud170NewFolder">＋ 新建文件夹</button></div>'
 +'<div class="cloud170-drop" id="cloud170Drop">把文件或文件夹拖到这里上传<br><small>视频、照片、文档、压缩包、APK/EXE 等软件包，所有格式都支持</small></div>'
 +'<div class="cloud170-progress hidden" id="cloud170Progress"><div id="cloud170ProgText"></div><div class="cloud170-bar"><i id="cloud170ProgBar"></i></div></div>'
 +'<input class="cloud170-search" id="cloud170Search" placeholder="搜索云盘文件">'
 +'<div class="cloud170-crumbs" id="cloud170Crumbs"></div><div id="cloud170List"></div>'
 +'<p class="cloud170-note">不做人为限速，实际上传下载速度取决于服务器带宽和你的网络。文件保存在云服务器，登录同一账号可在网页和 APK 里下载。</p></div>'
 +'<input type="file" id="cloud170FileInput" multiple hidden><input type="file" id="cloud170FolderInput" webkitdirectory directory multiple hidden>'
 +'<div class="cloud170-preview hidden" id="cloud170Preview"><button type="button" id="cloud170PreviewClose">✕</button><div id="cloud170PreviewBody"></div></div>';
 document.body.appendChild(o);
 o.querySelector('#cloud170Back').onclick=function(){o.classList.add('hidden')};
 o.querySelector('#cloud170UpFiles').onclick=function(){o.querySelector('#cloud170FileInput').click()};
 o.querySelector('#cloud170UpFolder').onclick=function(){o.querySelector('#cloud170FolderInput').click()};
 o.querySelector('#cloud170FileInput').onchange=function(e){uploadFiles([].slice.call(e.target.files));e.target.value=''};
 o.querySelector('#cloud170FolderInput').onchange=function(e){uploadFiles([].slice.call(e.target.files));e.target.value=''};
 o.querySelector('#cloud170NewFolder').onclick=async function(){var name=prompt('文件夹名称');if(!name)return;await req('/api/cloud170/folder',{method:'POST',body:{parent_id:parent,name:name}});load()};
 var drop=o.querySelector('#cloud170Drop');
 ['dragenter','dragover'].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.add('on')})});
 ['dragleave','drop'].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.remove('on')})});
 drop.addEventListener('drop',function(e){uploadFiles([].slice.call(e.dataTransfer.files||[]))});
 var st; o.querySelector('#cloud170Search').oninput=function(e){clearTimeout(st);st=setTimeout(function(){load(e.target.value.trim())},300)};
 o.querySelector('#cloud170PreviewClose').onclick=function(){o.querySelector('#cloud170Preview').classList.add('hidden');o.querySelector('#cloud170PreviewBody').innerHTML=''};
}
async function load(q){
 try{
  status=await req('/api/cloud170/status');
  var pct=status.quota?Math.min(100,status.used/status.quota*100):0;
  document.getElementById('cloud170Cap').innerHTML='已用 <b>'+fmt(status.used)+'</b> / '+fmt(status.quota)+' · '+status.file_count+' 个文件<div class="cloud170-bar"><i style="width:'+pct+'%"></i></div><small>单文件上限 '+status.max_file_mb+'MB · '+esc(status.speed_note||'')+'</small>';
  var d=await req('/api/cloud170/list?parent='+parent+(q?'&q='+encodeURIComponent(q):''));
  files=d.files||[];crumbs=d.crumbs||[];render(q);
 }catch(e){toast2(e.message||'云盘加载失败')}
}
function render(q){
 var c=document.getElementById('cloud170Crumbs');
 c.innerHTML=q?'搜索结果':'<button type="button" data-p="0">全部文件</button>'+crumbs.map(function(x){return' › <button type="button" data-p="'+x.id+'">'+esc(x.name)+'</button>'}).join('');
 c.querySelectorAll('button').forEach(function(b){b.onclick=function(){parent=Number(b.dataset.p);load()}});
 var list=document.getElementById('cloud170List');
 if(!files.length){list.innerHTML='<div class="cloud170-empty">这里还没有文件，点上方上传文件或文件夹</div>';return}
 list.innerHTML=files.map(function(f){
  return '<div class="cloud170-row" data-id="'+f.id+'"><span class="cloud170-ic">'+icon(f)+'</span><span class="cloud170-meta"><b>'+esc(f.name)+'</b><small>'+(f.is_dir?'文件夹':fmt(f.size)+(f.ext?' · '+esc(f.ext.toUpperCase()):''))+'</small></span>'
  +(f.is_dir?'<button type="button" data-act="open">打开</button><button type="button" data-act="download">下载zip</button>':'<button type="button" data-act="preview">预览</button><button type="button" data-act="download">下载</button><button type="button" data-act="share">分享</button>')
  +'<button type="button" data-act="rename">改名</button><button type="button" data-act="del">删除</button></div>'}).join('');
 list.querySelectorAll('.cloud170-row').forEach(function(row){
  var f=files.find(function(x){return x.id==row.dataset.id});
  row.querySelectorAll('button').forEach(function(b){b.onclick=function(){act(f,b.dataset.act)}});
  row.ondblclick=function(){if(f.is_dir)act(f,'open')};
 });
}
async function act(f,a){
 try{
  if(a==='open'){parent=f.id;load()}
  else if(a==='del'){if(confirm('确定删除「'+f.name+'」？'+(f.is_dir?'文件夹内文件会一起删除。':''))){await req('/api/cloud170/file/'+f.id,{method:'DELETE'});toast2('已删除');load()}}
  else if(a==='rename'){var n=prompt('新名称',f.name);if(n){await req('/api/cloud170/rename',{method:'POST',body:{id:f.id,name:n}});load()}}
  else if(a==='share'){var d=await req('/api/cloud170/share/'+f.id,{method:'POST',body:{days:7}});var url=location.origin+d.url;try{await navigator.clipboard.writeText(url);toast2('分享链接已复制，7天有效')}catch(e){prompt('分享链接（7天有效）',url)}}
  else if(a==='download'){var d2=await req('/api/cloud170/download-token/'+f.id,{method:'POST',body:{}});var aEl=document.createElement('a');aEl.href=d2.url;aEl.download=f.is_dir?f.name+'.zip':f.name;document.body.appendChild(aEl);aEl.click();aEl.remove();toast2('开始下载 '+f.name)}
  else if(a==='preview')preview(f);
 }catch(e){toast2(e.message||'操作失败')}
}
async function preview(f){
 var box=document.getElementById('cloud170Preview'),body=document.getElementById('cloud170PreviewBody');
 box.classList.remove('hidden');body.innerHTML='<div class="cloud170-empty">加载预览…</div>';
 try{
  var r=await fetch('/api/cloud170/preview/'+f.id,{headers:authHeaders()});
  if(!r.ok)throw new Error('预览失败');
  var blob=await r.blob();var url=URL.createObjectURL(blob);var e=(f.ext||'').toLowerCase();
  if(/^(jpg|jpeg|png|gif|webp|bmp|svg|avif)$/.test(e)||(f.mime||'').startsWith('image/'))body.innerHTML='<img src="'+url+'" alt="">';
  else if(/^(mp4|mov|webm|m4v)$/.test(e)||(f.mime||'').startsWith('video/'))body.innerHTML='<video src="'+url+'" controls autoplay playsinline></video>';
  else if(/^(mp3|wav|m4a|aac|ogg|opus|flac)$/.test(e)||(f.mime||'').startsWith('audio/'))body.innerHTML='<audio src="'+url+'" controls autoplay></audio>';
  else if(e==='pdf')body.innerHTML='<iframe src="'+url+'"></iframe>';
  else if(/^(txt|md|json|csv|log)$/.test(e)){var t=await blob.text();body.innerHTML='<pre>'+esc(t.slice(0,100000))+'</pre>'}
  else body.innerHTML='<div class="cloud170-empty">'+icon(f)+' '+esc(f.name)+'<br>这个格式不能在线预览，可以点下载保存</div>';
 }catch(err){body.innerHTML='<div class="cloud170-empty">'+esc(err.message||'预览失败')+'</div>'}
}
async function uploadOne(file,index,totalFiles){
 var rel=file.webkitRelativePath||file.name;
 var init=await req('/api/cloud170/upload/init',{method:'POST',body:{name:file.name,size:file.size,mime:file.type||'',parent_id:parent,relative_path:rel}});
 var chunk=init.chunk_size,chunks=init.chunks,received=new Set(init.received||[]);
 var doneBytes=0;received.forEach(function(i){doneBytes+=Math.min(chunk,file.size-i*chunk)});
 var started=Date.now();
 for(var i=0;i<chunks;i++){
  if(received.has(i))continue;
  var part=file.slice(i*chunk,Math.min(file.size,(i+1)*chunk));
  var ok=false,lastErr=null;
  for(var attempt=0;attempt<3&&!ok;attempt++){
   try{
    var r=await fetch('/api/cloud170/upload/'+init.upload_id+'/'+i,{method:'PUT',headers:Object.assign({'Content-Type':'application/octet-stream'},authHeaders()),body:part});
    var d=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(d.msg||'分片上传失败');ok=true;
   }catch(e){lastErr=e;await new Promise(function(r){setTimeout(r,800*(attempt+1))})}
  }
  if(!ok)throw lastErr||new Error('上传中断，可重新选择同一文件断点续传');
  doneBytes+=part.size;
  var sec=Math.max(1,(Date.now()-started)/1000),speed=doneBytes/sec;
  document.getElementById('cloud170ProgText').textContent='上传中 '+(index+1)+'/'+totalFiles+'：'+file.name+' · '+Math.round(doneBytes/Math.max(1,file.size)*100)+'% · '+fmt(speed)+'/s';
  document.getElementById('cloud170ProgBar').style.width=(file.size?doneBytes/file.size*100:100)+'%';
 }
 await req('/api/cloud170/upload/'+init.upload_id+'/complete',{method:'POST',body:{}});
}
async function uploadFiles(list){
 if(busy||!list.length)return;busy=true;
 var prog=document.getElementById('cloud170Progress');prog.classList.remove('hidden');
 var ok=0,fail=[];
 for(var i=0;i<list.length;i++){
  try{document.getElementById('cloud170ProgText').textContent='准备上传 '+(i+1)+'/'+list.length+'：'+list[i].name;await uploadOne(list[i],i,list.length);ok++}
  catch(e){fail.push(list[i].name+'：'+(e.message||'失败'))}
 }
 prog.classList.add('hidden');busy=false;
 toast2('上传完成 '+ok+' 个'+(fail.length?'，失败 '+fail.length+' 个：'+fail[0]:''));
 load();
}
window.openCloud170=function(){ensureOverlay();document.getElementById('cloud170Overlay').classList.remove('hidden');load()};
function boot(){ensureCard();var mo=new MutationObserver(function(){ensureCard()});mo.observe(document.body,{childList:true,subtree:true});setTimeout(function(){mo.disconnect()},30000)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
