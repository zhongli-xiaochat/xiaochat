/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.22 开源工坊：50个开源模块，独立开关（关=不加载不执行），AI服从双层开关 */
(function () {
'use strict';
if (window.__xcOss122) return; window.__xcOss122 = true;
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function api(path,opt){opt=opt||{};var t='';try{t=localStorage.getItem('xc_token')||'';}catch(e){}
 return fetch(path,{method:opt.method||'GET',headers:{'Content-Type':'application/json','Authorization':'Bearer '+t},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
var root=null, mods=[];
function loadScript(src){return new Promise(function(res,rej){var s=document.createElement('script');s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s);});}
function render(){
 var usable=mods.filter(function(m){return m.usable;}).length;
 root.querySelector('.o22-body').innerHTML=
 '<p class="o22-note">共 '+mods.length+' 个开源模块，当前可用 '+usable+' 个。每个模块独立开关：后台总开关或你的开关关闭后不加载、不执行。标 AI 的还需双层 AI 开关。vendored=上游源码已打包；adapter=原生/外部服务适配层。</p>'
 +'<section class="o22-card"><h3>试一试</h3><input id="o22Text" placeholder="输入文本（Markdown/二维码/搜索/密码强度…）" value="**小聊** 开源工坊">'
 +'<div class="o22-btns"><button data-run="marked">Markdown</button><button data-run="qrcode-generator">二维码</button><button data-run="fuse.js">模糊搜索</button><button data-run="zxcvbn">密码强度</button><button data-run="tweetnacl">签名验签</button><button data-run="canvas-confetti">撒花动效</button><button data-run="batch1-lottie">Lottie动效解析</button><button data-run="batch2-casbin">Casbin权限</button><button data-run="batch2-libphonenumber">号码校验</button><button data-run="batch3-jwt">JWT</button><button data-run="batch3-libsodium">libsodium签名</button><button data-run="batch3-zstd">zstd压缩</button><button data-run="batch3-numcpp">NumCpp数值</button><button data-run="batch3-valkey">Valkey缓存</button><button data-run="batch3-zxing-cpp">条码校验</button><button data-run="batch3-xid">xid</button><button data-run="batch3-eventbus">EventBus</button></div>'
 +'<div id="o22Out" class="o22-out"></div></section>'
 +'<section class="o22-card"><h3>手绘白板 / 战术图</h3><canvas id="o22Board" width="640" height="360"></canvas>'
 +'<div class="o22-btns"><button id="o22Clear">清空</button><button id="o22Save">保存图片</button></div></section>'
 +'<section class="o22-card"><h3>五子棋（人机）</h3><div id="o22Gomoku"></div><p class="o22-note" id="o22GMsg">你执黑先行，连成五子胜。</p>'
 +'<div class="o22-btns"><button id="o22GReset">重开</button></div></section>'
 +'<section class="o22-card"><h3>2048（第一批源码）</h3><div id="o22G2048" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;max-width:320px"></div><p class="o22-note" id="o22G2048Msg">点方向按钮合并相同数字。</p><div class="o22-btns"><button data-d2048="up">↑</button><button data-d2048="left">←</button><button data-d2048="down">↓</button><button data-d2048="right">→</button><button id="o22G2048Reset">重开</button></div></section>'
 +'<section class="o22-card"><h3>你画我猜</h3><p class="o22-note">题目：<b id="o22Word">苹果</b>，在上方白板画，点下面选项猜。</p>'
 +'<div class="o22-btns"><button data-guess="香蕉">香蕉</button><button data-guess="苹果">苹果</button><button data-guess="汽车">汽车</button><button id="o22NewWord">换题</button></div><div id="o22GuessOut" class="o22-out"></div></section>'
 +'<section class="o22-card"><h3>真编译运行（v1.23.58）</h3><p class="o22-note" id="o291Note">加载中…</p>'
 +'<div class="o22-btns"><button data-run291="echarts">ECharts出图</button><button data-run291="2048">2048逻辑</button><button data-run291="stb">stb解图(C)</button><button data-run291="numcpp">NumCpp统计(C++)</button><button data-run291="zstd">zstd压缩(C)</button><button data-run291="java-commons">commons+gson(Java)</button><button data-run291="libphonenumber">号码校验(Java)</button></div>'
 +'<div id="o291Out" class="o22-out"></div><div id="o291Cat"></div></section>'
 +'<section class="o22-card"><h3>分类接入（v1.23）</h3><div id="o23Cat">加载中…</div><div id="o23Out" class="o22-out"></div></section>'
 +mods.map(function(m){
   return '<div class="o22-row"><div><b>'+esc(m.name)+'</b> '+(m.ai?'<span class="o22-tag">AI</span>':'')
   +'<span class="o22-tag gray">'+(m.status==='vendored'?'源码已打包':'适配层')+'</span>'
   +'<small>'+esc(m.license)+' · '+esc(m.cat)+' · '+esc(m.use)+(m.admin_on?'':' · 后台已关闭')+'</small></div>'
   +'<label class="o22-sw"><input type="checkbox" data-key="'+m.key+'" '+(m.user_on?'checked':'')+'><span></span></label></div>';
 }).join('');
 root.querySelectorAll('input[data-key]').forEach(function(cb){cb.onchange=function(){
   api('/api/oss122/toggle',{method:'POST',body:{key:cb.dataset.key,on:cb.checked}}).then(load)
   .catch(function(e){alert(e.message);cb.checked=!cb.checked;});};});
 root.querySelectorAll('[data-run]').forEach(function(b){b.onclick=function(){
   var key=b.dataset.run,out=root.querySelector('#o22Out');out.textContent='运行中…';
   if(key==='canvas-confetti'){api('/api/oss122/run',{method:'POST',body:{key:key,input:{}}}).then(function(d){
     return loadScript(d.result.src);}).then(function(){window.confetti&&confetti({particleCount:120,spread:70});out.textContent='动效已加载（关闭开关后不再加载）';})
     .catch(function(e){out.textContent=e.message;});return;}
   api('/api/oss122/run',{method:'POST',body:{key:key,input:{text:root.querySelector('#o22Text').value}}})
   .then(function(d){out.innerHTML=d.result.html||d.result.svg||('<pre>'+esc(JSON.stringify(d.result,null,1))+'</pre>');})
   .catch(function(e){out.textContent=e.message;});};});
 /* 白板 */
 var cv=root.querySelector('#o22Board'),ctx=cv.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,640,360);ctx.lineWidth=3;ctx.lineCap='round';
 var drawing=false,last=null;
 function pos(e){var r=cv.getBoundingClientRect();var p=e.touches?e.touches[0]:e;return{x:(p.clientX-r.left)*640/r.width,y:(p.clientY-r.top)*360/r.height};}
 cv.addEventListener('pointerdown',function(e){drawing=true;last=pos(e);});
 cv.addEventListener('pointermove',function(e){if(!drawing)return;var p=pos(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(p.x,p.y);ctx.stroke();last=p;});
 ['pointerup','pointerleave'].forEach(function(ev){cv.addEventListener(ev,function(){drawing=false;});});
 root.querySelector('#o22Clear').onclick=function(){ctx.fillStyle='#fff';ctx.fillRect(0,0,640,360);};
 root.querySelector('#o22Save').onclick=function(){var a=document.createElement('a');a.href=cv.toDataURL('image/png');a.download='whiteboard.png';a.click();};
 /* 五子棋 9x9 人机 */
 var N=9,board=[],over=false;
 function gReset(){board=Array.from({length:N},function(){return Array(N).fill(0);});over=false;gDraw();root.querySelector('#o22GMsg').textContent='你执黑先行，连成五子胜。';}
 function win(x,y,v){var dirs=[[1,0],[0,1],[1,1],[1,-1]];
   return dirs.some(function(d){var c=1;for(var s=-1;s<=1;s+=2){var i=x+d[0]*s,j=y+d[1]*s;while(i>=0&&j>=0&&i<N&&j<N&&board[j][i]===v){c++;i+=d[0]*s;j+=d[1]*s;}}return c>=5;});}
 function gDraw(){var h='<div class="o22-grid">';
   for(var y=0;y<N;y++)for(var x=0;x<N;x++)h+='<button data-x="'+x+'" data-y="'+y+'">'+(board[y][x]===1?'●':board[y][x]===2?'○':'')+'</button>';
   root.querySelector('#o22Gomoku').innerHTML=h+'</div>';
   root.querySelectorAll('#o22Gomoku button').forEach(function(b){b.onclick=function(){
     var x=+b.dataset.x,y=+b.dataset.y;if(over||board[y][x])return;board[y][x]=1;
     if(win(x,y,1)){over=true;gDraw();root.querySelector('#o22GMsg').textContent='你赢了！';return;}
     var empty=[];for(var j=0;j<N;j++)for(var i=0;i<N;i++)if(!board[j][i])empty.push([i,j]);
     if(empty.length){var near=empty.filter(function(p){return Math.abs(p[0]-x)<=2&&Math.abs(p[1]-y)<=2;});
       var pick=(near.length?near:empty)[Math.floor(Math.random()*(near.length?near:empty).length)];
       board[pick[1]][pick[0]]=2;if(win(pick[0],pick[1],2)){over=true;root.querySelector('#o22GMsg').textContent='电脑赢了，再来一局。';}}
     gDraw();};});}
 root.querySelector('#o22GReset').onclick=gReset;gReset();

 /* 2048 第一批 */
 var b48=Array(16).fill(0);
 function add48(){var e=b48.map(function(v,i){return v?null:i}).filter(function(v){return v!==null});if(e.length)b48[e[Math.floor(Math.random()*e.length)]]=Math.random()<0.9?2:4;}
 function draw48(){root.querySelector('#o22G2048').innerHTML=b48.map(function(v){return '<div style="aspect-ratio:1;display:flex;align-items:center;justify-content:center;background:'+(v?'#f2b179':'#eee4da')+';border-radius:8px;font-weight:700">'+(v||'')+'</div>'}).join('');}
 function move48(dir){var idx=function(r,c){return dir==='left'?r*4+c:dir==='right'?r*4+3-c:dir==='up'?c*4+r:c*4+3-r};var moved=false;
  for(var r=0;r<4;r++){var line=[0,1,2,3].map(function(c){return b48[idx(r,c)]}).filter(Boolean);for(var i=0;i<line.length-1;i++)if(line[i]===line[i+1]){line[i]*=2;line.splice(i+1,1);}while(line.length<4)line.push(0);
   for(var c=0;c<4;c++){if(b48[idx(r,c)]!==line[c])moved=true;b48[idx(r,c)]=line[c];}}
  if(moved){add48();draw48();}}
 root.querySelectorAll('[data-d2048]').forEach(function(b){b.onclick=function(){move48(b.dataset.d2048);};});
 root.querySelector('#o22G2048Reset').onclick=function(){b48=Array(16).fill(0);add48();add48();draw48();};
 add48();add48();draw48();
 var words=['苹果','汽车','房子','太阳','小猫','飞机'];
 root.querySelector('#o22NewWord').onclick=function(){root.querySelector('#o22Word').textContent=words[Math.floor(Math.random()*words.length)];};
 root.querySelectorAll('[data-guess]').forEach(function(b){b.onclick=function(){
   root.querySelector('#o22GuessOut').textContent=b.dataset.guess===root.querySelector('#o22Word').textContent?'猜对了！':'不对，再看看画的。';};});
}
function load123(){api('/api/oss123/catalog').then(function(d){
 var el=root.querySelector('#o23Cat');if(!el)return;
 var cats={};d.modules.forEach(function(m){(cats[m.cat]=cats[m.cat]||[]).push(m);});
 el.innerHTML=Object.keys(cats).map(function(c){return '<h4>'+esc(c)+'（'+cats[c].length+'）</h4>'+cats[c].map(function(m){
  return '<div class="o22-row"><div><b>'+esc(m.name)+'</b> <span class="o22-tag gray">'+esc(m.mode)+'</span>'+(m.ai?'<span class="o22-tag">AI</span>':'')
  +'<small>'+esc(m.use)+' · 放：'+esc(m.place)+'</small></div>'
  +'<button data-run123="'+m.key+'">试运行</button>'
  +'<label class="o22-sw"><input type="checkbox" data-key123="'+m.key+'" '+(m.user_on?'checked':'')+'><span></span></label></div>';}).join('');}).join('');
 el.querySelectorAll('input[data-key123]').forEach(function(cb){cb.onchange=function(){
   api('/api/oss123/toggle',{method:'POST',body:{key:cb.dataset.key123,on:cb.checked}}).catch(function(e){alert(e.message);cb.checked=!cb.checked;});};});
 el.querySelectorAll('[data-run123]').forEach(function(b){b.onclick=function(){
   var out=root.querySelector('#o23Out');out.textContent='运行中…';
   api('/api/oss123/run',{method:'POST',body:{key:b.dataset.run123,input:{text:(root.querySelector('#o22Text')||{}).value||''}}})
   .then(function(d){out.innerHTML='<pre>'+esc(JSON.stringify(d.result,null,1))+'</pre>';})
   .catch(function(e){out.textContent=e.message;});};});
}).catch(function(e){var el=root.querySelector('#o23Cat');if(el)el.textContent=e.message;});}
function load291(){api('/api/oss1291/catalog').then(function(d){
 var note=root.querySelector('#o291Note');if(!note)return;
 var c=d.counts||{};note.textContent='开源项目共 '+d.total+' 个项目：真编译 '+(c.compiled||0)+'、上游JS真运行 '+(c.js||0)+'、独立服务 '+(c.service||0)+'、适配层 '+(c.adapter||0)+'、需安卓原生 '+(c.android||0)+'、GPL/AGPL服务器可选 '+(c.gpl||0)+'。下面按钮真调用编译产物，不是演示数据。';
 root.querySelector('#o291Cat').innerHTML=d.modules.map(function(m){return '<div class="o22-row"><div><b>'+esc(m.name)+'</b> <span class="o22-tag gray">'+esc(m.mode)+'</span><small>第'+m.batch+'批 · '+esc(m.lang)+' · '+esc(m.license)+' · '+esc(m.note)+'</small></div></div>';}).join('');
 root.querySelectorAll('[data-run291]').forEach(function(b){b.onclick=function(){
  var out=root.querySelector('#o291Out');out.textContent='运行中…';
  api('/api/oss1291/run',{method:'POST',body:{key:b.dataset.run291,input:{text:(root.querySelector('#o22Text')||{}).value||''}}})
  .then(function(r){out.innerHTML=r.svg?r.svg:('<pre>'+esc(JSON.stringify(r,null,1))+'</pre>');})
  .catch(function(e){out.textContent=e.message;});};});
}).catch(function(e){var n=root.querySelector('#o291Note');if(n)n.textContent=e.message;});}
function load(){api('/api/oss122/modules').then(function(d){mods=d.modules;render();load123();load291();})
 .catch(function(e){root.querySelector('.o22-body').textContent=e.message;});}
window.openOss122=function(){
 if(root){root.style.display='flex';load();return;}
 root=document.createElement('div');root.className='o22-root';
 root.innerHTML='<style>.o22-root{position:fixed;inset:0;z-index:71000;background:#f4f5f7;display:flex;flex-direction:column;font-family:system-ui}'
 +'.o22-head{display:flex;align-items:center;gap:12px;padding:14px 16px;background:#fff;border-bottom:1px solid #e5e7eb}.o22-head b{font-size:17px}'
 +'.o22-back{border:0;background:none;font-size:22px;cursor:pointer}.o22-body{overflow:auto;padding:14px;max-width:720px;width:100%;margin:0 auto;box-sizing:border-box}'
 +'.o22-note{color:#666;font-size:13px;line-height:1.6}.o22-card{background:#fff;border-radius:16px;padding:16px;margin-bottom:14px}'
 +'.o22-card h3{margin:0 0 10px}.o22-card input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #ddd;border-radius:10px}'
 +'.o22-btns{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.o22-btns button{border:1px solid #ddd;background:#fff;border-radius:999px;padding:7px 14px;cursor:pointer}'
 +'.o22-out{font-size:14px;line-height:1.6;overflow:auto}.o22-out svg{max-width:180px;height:auto}'
 +'#o22Board{width:100%;height:auto;border:1px solid #e5e7eb;border-radius:12px;touch-action:none;background:#fff}'
 +'.o22-grid{display:grid;grid-template-columns:repeat(9,1fr);gap:2px;max-width:360px}.o22-grid button{aspect-ratio:1;border:1px solid #e8dcc0;background:#f3e2b3;font-size:16px;cursor:pointer;padding:0}'
 +'.o22-row{display:flex;justify-content:space-between;align-items:center;gap:14px;background:#fff;border-radius:12px;padding:12px 14px;margin-bottom:8px}'
 +'.o22-row small{display:block;color:#888;margin-top:3px;line-height:1.5}.o22-tag{background:#10a37f;color:#fff;font-size:11px;border-radius:6px;padding:1px 6px}'
 +'.o22-tag.gray{background:#eef0f2;color:#666}.o22-sw{flex:none}.o22-sw input{display:none}.o22-sw span{display:block;width:50px;height:30px;border-radius:999px;background:#d1d5db;position:relative;transition:.2s}'
 +'.o22-sw span:after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;transition:.2s}'
 +'.o22-sw input:checked+span{background:#34c759}.o22-sw input:checked+span:after{left:23px}</style>'
 +'<div class="o22-head"><button class="o22-back" aria-label="返回">‹</button><b>开源工坊 · 分类接入</b></div><div class="o22-body">加载中…</div>';
 root.querySelector('.o22-back').onclick=function(){root.style.display='none';};
 document.body.appendChild(root);load();
};
window.closeOss122=function(){if(root)root.style.display='none';};
})();
