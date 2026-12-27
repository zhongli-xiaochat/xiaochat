/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.21 后台：人脸优化与难例 / 开源组件 / MOSS 配置 */
(function () {
'use strict';
if (window.__xcV121Admin) return; window.__xcV121Admin = true;
var TAB = 'v121'; var B = '/admin/api/v121';
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function req(path,opt){opt=opt||{};var tok='';try{tok=localStorage.getItem('xc_admin_token')||'';}catch(e){}
 return fetch('/admin/api/v121'+path,{method:opt.method||'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
function sw(id,on,label){return '<label style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--border,#e3e6ec)"><span>'+label+'</span><input type="checkbox" class="sw" id="'+id+'" '+(on?'checked':'')+'></label>';}
function slider(id,label,val,min,max,step){return '<div style="padding:9px 0;border-bottom:1px solid var(--border,#e3e6ec)"><label>'+label+' <b id="'+id+'V">'+val+'</b></label><input type="range" id="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'" style="width:100%"></div>';}
function openPage(){
 document.querySelectorAll('.side button[data-tab]').forEach(function(b){b.classList.toggle('active',b.dataset.tab===TAB);});
 var host=$('tabContent'); if(!host)return;
 host.innerHTML='<h2>人脸优化 · 开源 · MOSS</h2><div class="card">加载中…</div>';
 req('/state').then(function(s){
  var f=s.face,m=s.moss;
  host.innerHTML='<h2>人脸优化 · 开源 · MOSS</h2>'
  +'<div class="card"><h3>人脸三阈值与活体（距离越小越像本人）</h3>'
  +slider('fPass','放行阈值',f.pass_dist,0.3,0.9,0.01)+slider('fStrong','强通过阈值',f.strong_dist,0.2,0.8,0.01)
  +slider('fSusp','可疑阈值（区间内二次验证）',f.suspicious_dist,0.61,1.2,0.01)
  +slider('fFrames','多帧采集数量',f.frames,3,6,1)
  +sw('fLive',f.liveness_on,'活体检测（眨眼/转头/张嘴）')
  +sw('fAdapt',f.adapt_global_on,'个人模板自适应总开关')
  +sw('fHard',f.hard_collect_on,'难例收集总开关（仍需用户单独授权）')
  +'<div style="padding:9px 0">原图保存策略 <select id="fImg"><option value="none">不保存</option><option value="temp">临时保存</option><option value="perm">永久保存</option></select></div>'
  +'<button class="primary" id="fSave">保存人脸配置</button>'
  +'<p style="color:var(--sub)">识别日志 '+s.report.total+' 条，通过率 '+s.report.pass_rate+'%，可疑 '+s.report.suspicious+' 条。难例仅元数据，不存原图/特征。</p></div>'
  +'<div class="card"><h3>难例池（授权用户 '+s.hard.opted_users+'，待审 '+s.hard.pending+'）</h3>'
  +(s.hard.rows.length?s.hard.rows.map(function(r){return '<div style="padding:7px 0;border-bottom:1px solid var(--border,#e3e6ec)"><label><input type="checkbox" class="hardId" value="'+r.id+'"> #'+r.id+' 用户'+r.user_id+' '+esc(r.reason)+' 距离'+r.dist+' 质量'+r.quality+' '+esc(r.light)+'/'+esc(r.pose)+' ['+esc(r.status)+(r.label?' '+esc(r.label):'')+']</label></div>';}).join(''):'<p>暂无难例</p>')
  +'<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><input id="hardLabel" placeholder="标签：光线差/眼镜/侧脸"><button class="primary" id="hardApprove">批准入训练集</button><button id="hardReject">驳回</button><button id="hardDelete">删除</button><button id="hardExport">导出清单</button></div><pre id="hardOut" style="white-space:pre-wrap"></pre></div>'
  +'<div class="card"><h3>人脸模型版本</h3>'
  +(s.models.length?s.models.map(function(r){return '<div style="padding:7px 0;border-bottom:1px solid var(--border,#e3e6ec)">'+esc(r.version)+' '+esc(r.name)+' ['+esc(r.status)+' 灰度'+r.gray_pct+'%] 误识'+r.far+' 拒识'+r.frr+' 样本'+r.samples
    +' <button data-model="gray" data-id="'+r.id+'">灰度10%</button> <button data-model="activate" data-id="'+r.id+'">全量上线</button> <button data-model="rollback" data-id="'+r.id+'">回滚到此版</button></div>';}).join(''):'<p>暂无版本记录（当前 face-svc 本地模型）</p>')
  +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><input id="mVer" placeholder="版本号"><input id="mName" placeholder="名称"><input id="mFar" placeholder="误识率0-1" style="width:110px"><input id="mFrr" placeholder="拒识率0-1" style="width:110px"><button class="primary" id="mCreate">新增候选模型</button></div></div>'
  +'<div class="card"><h3>MOSS 可选模型（默认关；AI 总开关 '+(s.ai_global_on?'开':'关')+'）</h3>'
  +sw('mossOn',m.enabled,'启用 MOSS 路由')+sw('mossTts',m.tts_on,'MOSS-TTS 子开关')+sw('mossImg',m.image_on,'MOSS-Image 子开关')
  +'<div style="display:grid;gap:8px;margin-top:10px"><label>模式 <select id="mossMode"><option value="remote">远程 API</option><option value="local">本地 vLLM</option></select></label>'
  +'<input id="mossUrl" placeholder="地址 如 http://127.0.0.1:8000/v1" value="'+esc(m.base_url)+'">'
  +'<input id="mossModel" placeholder="模型名 如 moss-moon-003-sft" value="'+esc(m.model)+'">'
  +'<input id="mossVl" placeholder="MOSS-VL 模型名（可选）" value="'+esc(m.vl_model)+'">'
  +'<input id="mossKey" type="password" placeholder="API Key '+(m.key_set?'（已设置 '+esc(m.key_mask)+'，留空不改）':'')+'">'
  +'<label>每日额度 <input id="mossLimit" type="number" value="'+m.daily_limit+'" style="width:90px"></label></div>'
  +'<p style="color:var(--sub)">协议：moss-moon-003 权重 AGPL-3.0，商用/公开部署按官方报备；新版多为 Apache-2.0，上线前核模型卡。2核2G 跑不了本地大模型，本地模式需自备 GPU 机器。失败自动熔断降级备用模型链。</p>'
  +'<button class="primary" id="mossSave">保存 MOSS 配置</button> <button id="mossTest">连通性测试</button> <span id="mossOut"></span></div>'
  +'<div class="card"><h3>开源组件开关与声明</h3>'+s.oss.map(function(o){
    return '<label style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--border,#e3e6ec)"><span><b>'+esc(o.name)+'</b><br><small style="color:var(--sub)">'+esc(o.license)+' · '+esc(o.use)+'</small></span><input type="checkbox" class="sw ossSw" data-key="'+o.key+'" '+(o.enabled?'checked':'')+'></label>';}).join('')+'</div>'
  +'<div class="card"><h3>最近识别日志</h3>'+(s.logs.length?s.logs.slice(0,30).map(function(r){return '<div style="padding:5px 0;border-bottom:1px solid var(--border,#e3e6ec)">用户'+r.user_id+' '+esc(r.purpose)+' '+esc(r.result)+' '+esc(r.fail_category)+' 距离'+r.dist+' 质量'+r.quality+'</div>';}).join(''):'<p>暂无</p>')+'</div>';
  $('fImg').value=f.image_policy; $('mossMode').value=m.mode;
  ['fPass','fStrong','fSusp','fFrames'].forEach(function(id){$(id).oninput=function(){$(id+'V').textContent=$(id).value;};});
  $('fSave').onclick=function(){req('/face/config',{method:'POST',body:{pass_dist:+$('fPass').value,strong_dist:+$('fStrong').value,suspicious_dist:+$('fSusp').value,frames:+$('fFrames').value,liveness_on:$('fLive').checked,adapt_global_on:$('fAdapt').checked,hard_collect_on:$('fHard').checked,image_policy:$('fImg').value}}).then(function(){alert('已保存');}).catch(function(e){alert(e.message);});};
  function hardIds(){return Array.prototype.map.call(document.querySelectorAll('.hardId:checked'),function(x){return +x.value;});}
  function hardAct(a){req('/face/hard/review',{method:'POST',body:{ids:hardIds(),action:a,label:$('hardLabel').value}}).then(openPage).catch(function(e){alert(e.message);});}
  $('hardApprove').onclick=function(){hardAct('approve');};$('hardReject').onclick=function(){hardAct('reject');};$('hardDelete').onclick=function(){hardAct('delete');};
  $('hardExport').onclick=function(){req('/face/hard/export').then(function(d){$('hardOut').textContent=d.note+'\n共 '+d.count+' 条\n'+JSON.stringify(d.rows.slice(0,20),null,1);});};
  $('mCreate').onclick=function(){req('/face/model',{method:'POST',body:{action:'create',version:$('mVer').value,name:$('mName').value,far:+$('mFar').value||-1,frr:+$('mFrr').value||-1}}).then(openPage).catch(function(e){alert(e.message);});};
  document.querySelectorAll('[data-model]').forEach(function(b){b.onclick=async function(){if(!(await confirm('确认执行？')))return;req('/face/model',{method:'POST',body:{action:b.dataset.model,id:+b.dataset.id,gray_pct:10}}).then(openPage).catch(function(e){alert(e.message);});};});
  $('mossSave').onclick=function(){req('/moss/config',{method:'POST',body:{enabled:$('mossOn').checked,tts_on:$('mossTts').checked,image_on:$('mossImg').checked,mode:$('mossMode').value,base_url:$('mossUrl').value,model:$('mossModel').value,vl_model:$('mossVl').value,api_key:$('mossKey').value,daily_limit:+$('mossLimit').value}}).then(function(){alert('已保存');}).catch(function(e){alert(e.message);});};
  $('mossTest').onclick=function(){$('mossOut').textContent='测试中…';req('/moss/test',{method:'POST',body:{}}).then(function(d){$('mossOut').textContent='通 '+d.ms+'ms '+d.model;}).catch(function(e){$('mossOut').textContent=e.message;});};
  document.querySelectorAll('.ossSw').forEach(function(x){x.onchange=function(){req('/oss/toggle',{method:'POST',body:{key:x.dataset.key,enabled:x.checked}}).catch(function(e){alert(e.message);x.checked=!x.checked;});};});
 }).catch(function(e){host.innerHTML='<h2>人脸优化 · 开源 · MOSS</h2><div class="card">'+esc(e.message)+'</div>';});
}
window.tabV121=openPage;
function inject(){var nav=document.querySelector('.side');if(!nav)return false;
 if(!nav.querySelector('button[data-tab="'+TAB+'"]')){var b=document.createElement('button');b.dataset.tab=TAB;b.id='nav-'+TAB;
  b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/></svg>人脸与MOSS';
  b.onclick=openPage;var who=nav.querySelector('.who');if(who)nav.insertBefore(b,who);else nav.appendChild(b);}
 if(window.TAB_PERM)window.TAB_PERM[TAB]='security';
 return true;}
function wrap(){if(window.__xcV121Wrapped)return true;var raw=window.switchTab;if(typeof raw!=='function')return false;
 window.__xcV121Wrapped=true;window.switchTab=function(tab){if(tab===TAB)return openPage();return raw(tab);};return true;}
var tries=0;(function boot(){if((!inject()||!wrap())&&tries++<40)setTimeout(boot,250);})();
})();
