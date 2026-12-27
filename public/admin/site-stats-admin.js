/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.46 网站数据总览（整合进后台首页数据看板） */
(function(){
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const T=ts=>ts?new Date(ts).toLocaleString('zh-CN',{hour12:false}):'-';
const card=(l,n,s)=>`<div class="metric"><div class="m-lbl"><span>${l}</span></div><div class="m-num">${n}</div><div class="m-sub">${s||''}</div></div>`;
function bars(rows,key,label){const max=Math.max(1,...rows.map(r=>r[key]));return `<div style="display:flex;align-items:flex-end;gap:3px;height:110px;overflow-x:auto">${rows.map(r=>`<div style="flex:1;min-width:14px;text-align:center"><div style="font-size:11px">${r[key]}</div><div title="${E(r.date)} ${label}${r[key]}" style="background:#0071e3;height:${Math.max(2,r[key]/max*80)}px"></div><div style="font-size:10px;color:#888">${E(String(r.date).slice(5))}</div></div>`).join('')}</div>`}
let rendering177=false;
async function render(){
 const host=document.getElementById('siteStatsHost');if(!host||rendering177)return;rendering177=true;
 try{
  const r=await afetch('/admin/api/site-stats/overview');const d=r.data||r;
  const [vis,ret,trend]=await Promise.all([afetch('/admin/api/site-stats/visitors').catch(()=>({data:{rows:[]}})),afetch('/admin/api/site-stats/returning').catch(()=>({data:{}})),afetch('/admin/api/site-stats/trend?days='+(window._ssDays||7)).catch(()=>({data:{rows:[]}}))]);
  const vrows=(vis.data||vis).rows||[],rt=ret.data||ret,trows=(trend.data||trend).rows||[];
  host.innerHTML=`<h2 style="margin:18px 0 6px">网站数据总览</h2>
  <p style="color:#888;font-size:13px">统计更新时间：${T(d.updatedAt)} <button class="tbtn" onclick="window.ssRefresh()">手动刷新</button> · ${E(d.compliance||'')}</p>
  <div class="metrics">${card('网站已运行',d.runningDays+' 天','上线 '+(d.launchDate||'未设置')+'（'+E(d.launchDateSource)+'）')}${card('累计注册',d.totalUsers+' 人','今日 +'+d.todayNew+' · 本周 +'+d.weekNew+' · 本月 +'+d.monthNew)}${card('累计访客（估算）',d.totalVisitors+' 人','今日 UV '+d.todayUv+' · 平均每天 '+d.avgDailyVisitors+' 人')}${card('当前在线',d.online.total+' 人','登录 '+d.online.login+' · 匿名估算 '+d.online.anonymous+' · 阈值 '+d.online.thresholdMinutes+' 分钟')}</div>
  <div class="metrics">${card('今日访问 PV',d.todayPv,'累计 PV '+d.totalPv)}${card('今日活跃用户',d.todayActive+' 人','平均活跃天数 '+d.avgActiveDays+' 天')}${card('今日新访客 / 回访',(rt.firstToday||0)+' / '+(rt.returningToday||0),'平均回访间隔 '+(rt.avgReturnInterval||'暂无')+' · 近7天活跃访客 '+(rt.active7d||0))}${card('异常高频提醒',(rt.anomalyAlerts||[]).length+' 个',(rt.anomalyAlerts||[]).map(a=>E(a.visitor)+' 近1小时'+a.visitsLastHour+'次').join('；')||'无')}</div>
  <div class="chart-card"><h3>趋势（<button class="tbtn" onclick="window.ssDays(7)">7天</button><button class="tbtn" onclick="window.ssDays(30)">30天</button><button class="tbtn" onclick="window.ssDays(90)">90天</button>）</h3>
  <p>每日访客 UV</p>${bars(trows,'uv','UV ')}<p>每日访问 PV</p>${bars(trows,'pv','PV ')}<p>每日新增注册</p>${bars(trows,'newUsers','新增 ')}<p>每日活跃用户</p>${bars(trows,'activeUsers','活跃 ')}</div>
  <div class="chart-card"><h3>热门页面（近30天）</h3>${(d.hotPages||[]).map(h=>`<div>${E(h.page_url)} · ${h.views} 次</div>`).join('')||'暂无'}<h3>各地区访问</h3>${(rt.regions||[]).map(x=>`<div>${E(x.region)} · ${x.c} 次</div>`).join('')||'暂无'}</div>
  <div class="chart-card"><h3>最新注册用户</h3><div style="overflow-x:auto"><table><tr><th>账号</th><th>注册时间</th><th>注册时长</th><th>在线天数</th><th>最近活跃</th><th>登录次数</th><th>状态</th></tr>
  ${(d.latestUsers||[]).map(u=>`<tr><td>${E(u.username)}（${E(u.account)}）</td><td>${T(u.createdAt)}</td><td>${E(u.registeredFor)}</td><td>${u.activeDays} 天</td><td>${E(u.lastActiveAgo)}</td><td>${u.loginCount}</td><td>${E(u.presenceStatus)}</td></tr>`).join('')}</table></div>
  <h3>最新留言</h3>${(d.latestMessages||[]).map(m=>`<div>${E(m.name)}：${E(m.content)} <span style="color:#888">${T(m.createdAt)}</span></div>`).join('')||'暂无留言数据'}</div>
  <div class="chart-card"><h3>用户时间统计</h3><input id="ssUserQ" placeholder="搜索账号/昵称"> <button class="tbtn" onclick="window.ssUsers()">查询</button><div id="ssUsers" style="overflow-x:auto"></div></div>
  <div class="chart-card"><h3>访客管理（IP 脱敏，匿名估算）</h3>
  <button class="tbtn" onclick="return dlWithToken(event,'/admin/api/site-stats/export.csv')">导出访客 CSV</button>
  <button class="tbtn" onclick="window.ssCleanup()">按保留期清理旧记录</button>
  <div style="overflow-x:auto"><table><tr><th>编号</th><th>名称</th><th>脱敏IP</th><th>地区</th><th>首次访问</th><th>最近访问</th><th>距上次</th><th>次数</th><th>最近页面</th><th>注册</th><th>标记</th><th>操作</th></tr>
  ${vrows.map(v=>`<tr><td>${E(v.code)}</td><td>${E(v.displayName)}</td><td>${E(v.ipMasked)}</td><td>${E(v.location)}</td><td>${T(v.firstSeenAt)}</td><td>${T(v.lastSeenAt)}（${E(v.lastAgo)}）</td><td>${E(v.lastInterval)}</td><td>${v.visitCount}</td><td>${E(v.lastPage||'')}</td><td>${v.registered?'是（'+E(v.account||'')+'）':'否'}</td><td>${E(v.tag)}</td><td><button class="tbtn" onclick="window.ssVisitor(${v.id})">详情</button><button class="tbtn danger" onclick="window.ssDelVisitor(${v.id})">删除</button></td></tr>`).join('')||'<tr><td colspan="12">暂无访客记录</td></tr>'}</table></div><div id="ssVisitorDetail"></div></div>
  <div class="chart-card"><h3>总览设置</h3>
  <label>网站上线日期 <input type="date" id="ssLaunch" value="${E(d.settings.launchDate||'')}"></label>
  <label>在线阈值 <select id="ssThresh">${[3,5,10,15].map(n=>`<option ${n===d.settings.onlineThresholdMinutes?'selected':''}>${n}</option>`).join('')}</select> 分钟</label>
  <label>原始记录保留 <input type="number" id="ssRetain" value="${d.settings.dataRetentionDays}" style="width:70px"> 天</label>
  <div><label>隐私说明<br><textarea id="ssPrivacy" rows="3" style="width:100%">${E(d.settings.privacyNotice||'')}</textarea></label></div>
  <button class="primary" onclick="window.ssSave()">保存设置</button></div>`;
  window.ssUsers();
 }catch(e){host.innerHTML='<div class="err-card">网站数据总览加载失败：'+E(e.message||e)+'</div>'}finally{rendering177=false}
}
window.renderSiteStats=render;
window.ssRefresh=async()=>{await afetch('/admin/api/site-stats/refresh',{method:'POST'});render()};
window.ssDays=n=>{window._ssDays=n;render()};
window.ssSave=async()=>{const r=await afetch('/admin/api/site-stats/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({launchDate:document.getElementById('ssLaunch').value,onlineThresholdMinutes:+document.getElementById('ssThresh').value,dataRetentionDays:+document.getElementById('ssRetain').value,privacyNotice:document.getElementById('ssPrivacy').value})});toast(r.msg||'已保存');render()};
window.ssCleanup=async()=>{if(!confirm('按保留期清理旧访问记录？汇总统计保留。'))return;const r=await afetch('/admin/api/site-stats/cleanup',{method:'POST'});toast('已清理 '+((r.data||{}).deleted||0)+' 条');render()};
window.ssDelVisitor=async id=>{if(!confirm('删除该访客全部记录？'))return;await afetch('/admin/api/site-stats/visitors/'+id,{method:'DELETE'});render()};
window.ssVisitor=async id=>{const r=await afetch('/admin/api/site-stats/visitors/'+id);const d=r.data||r;
 document.getElementById('ssVisitorDetail').innerHTML=`<h4>${E(d.visitor.code)} 访问时间线</h4>`+(d.visits||[]).map(v=>`<div>${T(v.visited_at)} · ${E(v.page_url)} · ${E(v.ip_masked)} · ${E(v.device_type)}/${E(v.browser)}/${E(v.os)} · 距上次 ${E(v.intervalText)}</div>`).join('')+`<h4>主动登记身份</h4>`+((d.identities||[]).map(i=>`<div>${E(i.identity_type)}：${E(i.identity_value)}（${i.verified?'已验证':'未验证'}，来源 ${E(i.source)}）</div>`).join('')||'无');};
window.ssUsers=async()=>{const q=(document.getElementById('ssUserQ')||{}).value||'';const r=await afetch('/admin/api/site-stats/users?q='+encodeURIComponent(q));const rows=(r.data||r).rows||[];
 const el=document.getElementById('ssUsers');if(el)el.innerHTML=`<table><tr><th>账号</th><th>注册时间</th><th>注册时长</th><th>首次访问</th><th>最近活跃</th><th>登录次数</th><th>在线天数</th><th>状态</th><th>访问记录</th></tr>${rows.map(u=>`<tr><td>${E(u.username)}（${E(u.account)}）</td><td>${T(u.createdAt)}</td><td>${E(u.registeredFor)}</td><td>${T(u.firstSeenAt)}</td><td>${E(u.lastActiveAgo)}</td><td>${u.loginCount}</td><td>${u.activeDays} 天</td><td>${E(u.presenceStatus)}</td><td><button class="tbtn" onclick="window.ssUserAct(${u.id})">查看</button></td></tr>`).join('')}</table><div id="ssUserAct"></div>`;};
window.ssUserAct=async id=>{const r=await afetch('/admin/api/site-stats/users/'+id+'/activity');const rows=r.data||r;
 document.getElementById('ssUserAct').innerHTML=rows.map(a=>`<div>${E(a.activity_date)} · 请求 ${a.request_count} 次 · 首次 ${T(a.first_active_at)} · 最近 ${T(a.last_active_at)}</div>`).join('')||'暂无活跃记录';};
})();
