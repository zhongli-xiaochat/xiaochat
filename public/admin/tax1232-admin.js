/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.2 后台：税务累进税率配置 + 税单 + 审计 */
(function () {
'use strict';
if (window.__xcTaxAdmin) return; window.__xcTaxAdmin = true;
var TAB = 'tax1232';
function $(id){return document.getElementById(id);}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function Y(c){return '¥'+((+c||0)/100).toFixed(2);}
function req(path,opt){opt=opt||{};var tok='';try{tok=localStorage.getItem('xc_admin_token')||'';}catch(e){}
 return fetch('/admin/api/tax1232'+path,{method:opt.method||'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data;});});}
function openPage(){
 document.querySelectorAll('.side button[data-tab]').forEach(function(b){b.classList.toggle('active',b.dataset.tab===TAB);});
 var host=$('tabContent'); if(!host)return;
 host.innerHTML='<h2>税务系统</h2><div class="card">加载中…</div>';
 req('/state').then(function(s){
  var br=s.brackets.map(function(b,i){
   return '<tr><td>第'+(i+1)+'档</td><td><input data-up="'+i+'" type="number" min="0" value="'+(b.up_to_cents/100)+'" style="width:130px"> 元'+(b.up_to_cents?'':'（0=无上限）')+'</td>'
    +'<td><input data-rate="'+i+'" type="number" min="0" max="100" step="0.5" value="'+(b.rate_bp/100)+'" style="width:80px"> %</td></tr>';}).join('');
  var bills=s.bills.map(function(b){return '<tr><td>'+b.id+'</td><td>'+esc(b.username||b.account||'')+' (#'+b.user_id+')</td><td>'+esc(b.period)+'</td><td>'+Y(b.income_cents)+'</td><td>'+Y(b.tax_cents)+'</td><td>'+(b.status==='paid'?'已缴纳':'未缴纳')+'</td><td>'+new Date(b.created_at).toLocaleString()+'</td></tr>';}).join('');
  var audit=s.audit.map(function(x){return '<tr><td>'+new Date(x.created_at).toLocaleString()+'</td><td>'+esc(x.actor_kind)+' #'+x.actor_id+'</td><td>'+esc(x.action)+'</td><td>'+esc(x.detail)+'</td></tr>';}).join('');
  host.innerHTML='<h2>税务系统</h2>'
   +'<div class="card"><p>按月应税收入累进计税；税单合计 '+Y(s.agg.total)+' · 已缴 '+Y(s.agg.paid)+' · 未缴 '+Y(s.agg.unpaid)+' · '+s.agg.c+' 张</p>'
   +'<label><input type="checkbox" id="taxOn" '+(s.tax_enabled?'checked':'')+'> 税务总开关</label>'
   +' <label style="margin-left:16px">全站统一税率（彩票/拍卖/转账）<input id="taxFlat" type="number" min="0" max="100" step="0.5" value="'+(s.flat_rate_bp/100)+'" style="width:80px"> %</label>'
   +'<h3>最低税与逾期处罚（后台可配）</h3><p>最低税 <input id="taxMin" type="number" min="0" step="0.01" value="'+(((s.config||{}).min_tax_cents||0)/100)+'" style="width:90px"> 元 缴税截止次月 <input id="taxDue" type="number" min="1" max="28" value="'+((s.config||{}).due_day||15)+'" style="width:60px"> 日 滞纳金 <input id="taxLate" type="number" min="0" step="0.01" value="'+(((s.config||{}).late_bp_day||0)/100)+'" style="width:70px"> %/天 滞纳封顶 <input id="taxLateCap" type="number" min="0" value="'+(((s.config||{}).late_cap_bp||0)/100)+'" style="width:70px"> % 缴清恢复 <input id="taxRestore" type="number" min="0" max="100" value="'+(((s.config||{}).restore_ratio_bp||5000)/100)+'" style="width:70px"> %信誉分</p><p>逾期扣信誉分档：'+(((s.config||{}).penalty_tiers||[]).map(function(t){return '逾期'+t.days+'天起扣'+t.points+'分';}).join('，'))+'</p>'
   +'<h3>累进税率分档（月应税收入）</h3><table><thead><tr><th>档位</th><th>上限</th><th>税率</th></tr></thead><tbody>'+br+'</tbody></table>'
   +'<button id="taxSave" style="margin-top:10px">保存税率配置（留审计）</button></div>'
   +'<div class="card"><h3>税单（最近100张）</h3><div style="overflow:auto"><table><thead><tr><th>ID</th><th>用户</th><th>期间</th><th>应税收入</th><th>应交</th><th>状态</th><th>生成</th></tr></thead><tbody>'
   +(bills||'<tr><td colspan="7">暂无税单</td></tr>')+'</tbody></table></div></div>'
   +'<div class="card"><h3>税务审计（最近100条）</h3><div style="overflow:auto"><table><thead><tr><th>时间</th><th>操作者</th><th>动作</th><th>详情</th></tr></thead><tbody>'
   +(audit||'<tr><td colspan="4">暂无审计</td></tr>')+'</tbody></table></div></div>';
  $('taxSave').onclick=function(){
   var brackets=s.brackets.map(function(b,i){return{up_to_cents:Math.round((+$('tabContent').querySelector('[data-up="'+i+'"]').value||0)*100),rate_bp:Math.round((+$('tabContent').querySelector('[data-rate="'+i+'"]').value||0)*100)};});
   req('/config',{method:'POST',body:{brackets:brackets,tax_enabled:$('taxOn').checked,flat_rate_bp:Math.round((+$('taxFlat').value||0)*100),min_tax_cents:Math.round((+$('taxMin').value||0)*100),due_day:+$('taxDue').value||15,late_bp_day:Math.round((+$('taxLate').value||0)*100),late_cap_bp:Math.round((+$('taxLateCap').value||0)*100),restore_ratio_bp:Math.round((+$('taxRestore').value||0)*100)}})
    .then(function(){alert('已保存');openPage();}).catch(function(e){alert(e.message);});};
 }).catch(function(e){host.innerHTML='<h2>税务系统</h2><div class="card">'+esc(e.message)+'</div>';});
}
window.tabTax1232=openPage;
function inject(){var nav=document.querySelector('.side');if(!nav)return false;
 if(!nav.querySelector('button[data-tab="'+TAB+'"]')){var b=document.createElement('button');b.dataset.tab=TAB;b.id='nav-'+TAB;
  b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>税务系统';
  b.onclick=openPage;var who=nav.querySelector('.who');if(who)nav.insertBefore(b,who);else nav.appendChild(b);}
 if(window.TAB_PERM)window.TAB_PERM[TAB]='wallet';
 return true;}
function wrap(){if(window.__xcTaxWrapped)return true;var raw=window.switchTab;if(typeof raw!=='function')return false;
 window.__xcTaxWrapped=true;window.switchTab=function(tab){if(tab===TAB)return openPage();return raw(tab);};return true;}
var tries=0;(function boot(){if((!inject()||!wrap())&&tries++<40)setTimeout(boot,250);})();
})();
