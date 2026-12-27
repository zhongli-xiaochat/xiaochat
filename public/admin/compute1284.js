/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.51 后台算力调度台：设备池/白名单编排/策略/积分/审计，真实接口。 */
(function(){
'use strict';
function token(){try{return localStorage.getItem('xc_admin_token')||localStorage.getItem('admin_token')||sessionStorage.getItem('xc_admin_token')||'';}catch(e){return '';}}
function api(method,path,body){return fetch(path,{method:method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token()},body:body?JSON.stringify(body):undefined,credentials:'same-origin'}).then(function(r){return r.json().catch(function(){return{};}).then(function(d){if(!r.ok)throw new Error(d.msg||'请求失败');return d;});});}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function cnActor(a){a=String(a||'');if(a==='system')return '系统自动';if(a==='hub')return '算力接口';var m=a.match(/^admin:(.+)$/);if(m)return '管理员 '+m[1];m=a.match(/^user:(.+)$/);if(m)return '用户 '+m[1];return a||'未知来源';}
function cnAction(a){return {compute_create_task:'创建算力任务',compute_consent_on:'用户同意开启算力共享',compute_consent_off:'用户关闭算力共享',compute_shard_accepted:'分片结果一致，已采纳发积分',compute_shard_conflict:'分片结果不一致，已记录冲突',compute_shard_wrong:'分片结果校验未通过，已拦截',compute_shard_giveup:'分片多次拒单/掉线，已判失败',compute_task_timeout:'任务长时间无设备，已超时结束',compute_redeem:'积分兑换权益',compute_policy:'管理员修改算力策略',compute_device_pause:'管理员暂停设备',compute_device_resume:'管理员恢复设备',compute_device_ban:'管理员封禁设备'}[a]||'算力操作';}
function cnStatus(s){return {pending:'等待计算',running:'计算中',done:'已完成',failed:'失败',conflict:'结果冲突待复核',cancelled:'已取消'}[s]||'处理中';}
function cnDetail(a,algoTitle){try{var d=typeof a.detail==='string'?JSON.parse(a.detail||'{}'):(a.detail||{});var parts=[];if(d.algo)parts.push('算法：'+(algoTitle[d.algo]||'白名单算法'));if(d.shards!=null)parts.push('共 '+d.shards+' 个分片');if(d.redundancy!=null)parts.push(d.redundancy+' 台设备互相校验');if(d.source)parts.push('数据来源：'+({platform:'平台自有',synthetic:'合成',desensitized:'已脱敏'}[d.source]||'合规数据'));if(d.cost!=null)parts.push('花费 '+d.cost+' 积分');if(d.newcomer)parts.push('含新人奖励');if(d.enabled!=null&&a.action==='compute_policy')parts.push(d.enabled?'总开关已开启':'总开关已关闭');return parts.join('，');}catch(e){return '';}}
function openPanel(){
 var old=document.getElementById('xc1284Admin');if(old)old.remove();
 var layer=document.createElement('div');layer.id='xc1284Admin';layer.className='xc1284-admin';
 layer.innerHTML='<div class="xc1284-admin-card"><button class="xc1284-x" aria-label="关闭">×</button><h2>算力调度台</h2><p>只派白名单算法；用户默认关闭、闸门在手机，后台只能收紧不能强制运行。</p><div id="xc1284AdminBody">加载中…</div></div>';
 document.body.appendChild(layer);layer.querySelector('.xc1284-x').onclick=function(){layer.remove();};
 api('GET','/admin/api/compute1284/overview').then(function(d){
  var k=d.kpi,p=d.policy;var algoTitle={};(d.algos||[]).forEach(function(a){algoTitle[a.id]=a.title;});
  document.getElementById('xc1284AdminBody').innerHTML=
   '<div class="xc1284-grid"><div><b>'+(k.schedulable!=null?k.schedulable:k.online)+'</b><span>在线且可派</span></div><div><b>'+(k.shardsRunning||0)+'</b><span>分片运行中</span></div><div><b>'+k.consented+'</b><span>已同意开启</span></div><div><b>'+k.shardsDone+'</b><span>完成分片</span></div><div><b>'+k.shardsPending+'</b><span>待算分片</span></div><div><b>'+k.points+'</b><span>已发积分</span></div><div><b>'+k.devices+'</b><span>登记设备</span></div></div>'
   +'<h3>全局策略（只能收紧）</h3><div class="xc1284-form">'
   +'<label>总开关 <input type="checkbox" id="cpEnabled" '+(p.enabled?'checked':'')+'></label><label>紧急熔断 <input type="checkbox" id="cpPause" '+(p.pauseAll?'checked':'')+'></label>'
   +'<label>仅WiFi <input type="checkbox" id="cpWifi" '+(p.wifiOnly?'checked':'')+'></label><label>仅充电 <input type="checkbox" id="cpCharge" '+(p.requireCharging?'checked':'')+'></label><label>仅息屏 <input type="checkbox" id="cpScreen" '+(p.requireScreenOff?'checked':'')+'></label>'
   +'<label>最低电量% <input type="number" id="cpBattery" value="'+p.minBattery+'"></label><label>最高温度℃ <input type="number" id="cpTemp" value="'+p.maxTemp+'"></label>'
   +'<label>每日分钟 <input type="number" id="cpDaily" value="'+p.dailyMinutes+'"></label><label>强度% <input type="number" id="cpCpu" value="'+p.cpuPercent+'"></label>'
   +'<button id="cpSave" class="xc1284-primary">保存策略</button></div>'
   +'<h3>新建任务（白名单编排）</h3><div class="xc1284-form"><select id="ctAlgo">'+d.algos.map(function(a){return '<option value="'+a.id+'">'+esc(a.title)+'（'+a.id+'）</option>';}).join('')+'</select>'
   +'<select id="ctSource"><option value="platform">平台自有数据</option><option value="synthetic">合成数据</option><option value="desensitized">已脱敏数据</option></select>'
   +'<select id="ctRedundancy"><option value="2">双台互校（推荐，需2台）</option><option value="1">单台校验（只有1台时选）</option><option value="3">三台互校</option></select>'
   +'<textarea id="ctInputs" rows="4" placeholder="每行一个分片输入；禁止填用户隐私数据"></textarea><button id="ctCreate" class="xc1284-primary">派发任务</button></div>'
   +'<h3>设备池</h3><div class="xc1284-tablewrap"><table><tr><th>设备</th><th>用户</th><th>状态</th><th>完成/失败</th><th>积分</th><th>操作</th></tr>'
   +((d.devices||[]).map(function(x){return '<tr><td>'+esc(x.model||'未命名设备')+'</td><td>用户 '+x.user_id+'</td><td>'+(x.banned?'已封禁':x.paused?'已暂停':x.busy?'计算中':x.enabled?'已开启':'未开启')+'</td><td>'+x.done+'/'+x.fail+'</td><td>'+x.points+'</td><td><button data-act="pause" data-id="'+esc(x.device_id)+'">暂停</button> <button data-act="resume" data-id="'+esc(x.device_id)+'">恢复</button> <button data-act="ban" data-id="'+esc(x.device_id)+'">封禁</button></td></tr>';}).join('')||'<tr><td colspan="6">暂无设备，用户同意加入后显示</td></tr>')+'</table></div>'
   +'<h3>任务</h3>'+((d.tasks||[]).map(function(t){return '<p>'+esc(t.title)+' · '+esc(algoTitle[t.algo]||'白名单算法')+' · 已完成 '+t.done+'/'+t.total+' 个分片 · '+cnStatus(t.status)+'</p>';}).join('')||'<p>暂无任务</p>')
   +'<h3>审计</h3>'+((d.audit||[]).slice(0,15).map(function(a){var det=cnDetail(a,algoTitle);return '<p>'+esc(cnActor(a.actor))+'：'+esc(cnAction(a.action))+(det?'（'+esc(det)+'）':'')+' · '+new Date(a.created_at).toLocaleString()+'</p>';}).join('')||'<p>暂无审计</p>');
  document.getElementById('cpSave').onclick=function(){api('PUT','/admin/api/compute1284/policy',{enabled:cpEnabled.checked,pauseAll:cpPause.checked,wifiOnly:cpWifi.checked,requireCharging:cpCharge.checked,requireScreenOff:cpScreen.checked,minBattery:+cpBattery.value,maxTemp:+cpTemp.value,dailyMinutes:+cpDaily.value,cpuPercent:+cpCpu.value}).then(function(r){alert(r.msg);openPanel();}).catch(function(e){alert(e.message);});};
  document.getElementById('ctCreate').onclick=function(){var inputs=ctInputs.value.split('\n').map(function(s){return s.trim();}).filter(Boolean);api('POST','/admin/api/compute1284/tasks',{algo:ctAlgo.value,source:ctSource.value,inputs:inputs,redundancy:+ctRedundancy.value}).then(function(r){alert(r.msg);openPanel();}).catch(function(e){alert(e.message);});};
  layer.querySelectorAll('[data-act]').forEach(function(b){b.onclick=function(){api('POST','/admin/api/compute1284/devices/'+encodeURIComponent(b.dataset.id)+'/'+b.dataset.act,{}).then(openPanel).catch(function(e){alert(e.message);});};});
 }).catch(function(e){document.getElementById('xc1284AdminBody').textContent='加载失败：'+e.message+'（请确认后台已登录）';});
}
function inject(){var e=document.getElementById('xc1284AdminEntry');if(e)e.remove();} /* v1.23.54 入口只在全部功能宫格 */
window.openCompute1284Admin=openPanel;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',inject);else inject();
setInterval(inject,4000);
})();
