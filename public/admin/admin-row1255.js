/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.25 后台92页统一列表骨架增强层：筛选→表格→分页→批量条，行内操作收···
   通用覆盖全部页签（tabContent MutationObserver），不逐页手改遗漏；手机卡片化不退化。 */
(function(){'use strict';
var DANGER=/删除|封禁|冻结|清空|重置|拒绝|下架|注销|强退|解绑|撤销|禁用/;
var HIGH=/详情|查看|编辑|处理|回复|通过|审核/;
function css(){if(document.getElementById('admRow1255Css'))return;var s=document.createElement('style');s.id='admRow1255Css';s.textContent=
'#tabContent table{width:100%}#tabContent .adm1255-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px}'+
'#tabContent .adm1255-head .adm1255-primary{margin-left:auto}'+
'.adm1255-menu{position:relative;display:inline-block;margin-left:8px}.adm1255-menu>button{min-width:36px;min-height:36px;border-radius:10px}'+
'.adm1255-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:999;background:var(--surface,#fff);border:1px solid var(--border,#e7e9ee);border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.16);padding:6px;min-width:150px;display:none}'+
'.adm1255-pop.open{display:block}.adm1255-pop button{display:block;width:100%;text-align:left;margin:2px 0;padding:9px 10px;border-radius:8px;background:none;border:0;cursor:pointer}'+
'.adm1255-pop button.adm1255-danger{color:#e5484d;margin-top:24px;border-top:1px solid var(--border,#e7e9ee)}'+
'#adm1255Batch{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));z-index:1000;background:#14161a;color:#fff;border-radius:14px;padding:10px 14px;display:none;gap:12px;align-items:center;box-shadow:0 10px 30px rgba(0,0,0,.25)}'+
'#adm1255Batch.show{display:flex}#adm1255Batch button{border-radius:8px;padding:6px 10px}'+
'@media(max-width:720px){#tabContent table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch}.adm1255-pop{position:fixed;right:12px;left:12px;top:auto;bottom:calc(70px + env(safe-area-inset-bottom))}}';
document.head.appendChild(s);}
function enhanceRow(tr){
 if(tr.dataset.adm1255)return; 
 var cells=tr.querySelectorAll(':scope > td'); if(!cells.length)return;
 var cell=cells[cells.length-1];
 var btns=[].slice.call(cell.querySelectorAll(':scope > button,:scope > a.btn,:scope > a[class*="btn"]'));
 if(btns.length<=2){tr.dataset.adm1255='1';return;}
 tr.dataset.adm1255='1';
 var keep=btns.find(function(b){return HIGH.test(b.textContent)&&!DANGER.test(b.textContent);})||btns.find(function(b){return !DANGER.test(b.textContent);})||btns[0];
 var rest=btns.filter(function(b){return b!==keep;});
 rest.sort(function(a,b){return (DANGER.test(a.textContent)?1:0)-(DANGER.test(b.textContent)?1:0);}); /* 危险最右/菜单最末 */
 var wrap=document.createElement('span');wrap.className='adm1255-menu';
 var toggle=document.createElement('button');toggle.type='button';toggle.textContent='···';toggle.setAttribute('aria-label','更多操作');
 var pop=document.createElement('span');pop.className='adm1255-pop';
 rest.forEach(function(b){if(DANGER.test(b.textContent))b.classList.add('adm1255-danger');pop.appendChild(b);});
 toggle.addEventListener('click',function(e){e.stopPropagation();document.querySelectorAll('.adm1255-pop.open').forEach(function(x){if(x!==pop)x.classList.remove('open');});pop.classList.toggle('open');});
 pop.addEventListener('click',function(){setTimeout(function(){pop.classList.remove('open');},50);});
 wrap.appendChild(toggle);wrap.appendChild(pop);cell.appendChild(wrap);
}
function skeleton(root){
 root.querySelectorAll('table').forEach(function(t){t.classList.add('adm1255-table');t.querySelectorAll('tbody tr').forEach(enhanceRow);});
 /* 页头主按钮右上：首个新建/添加/导出类按钮标记 */
 var primary=[].slice.call(root.querySelectorAll('button')).find(function(b){return /新建|添加|新增|导出|上传/.test(b.textContent);});
 if(primary)primary.classList.add('adm1255-primary');
}
function batch(){
 var bar=document.getElementById('adm1255Batch');
 if(!bar){bar=document.createElement('div');bar.id='adm1255Batch';bar.innerHTML='<span></span><button type="button">取消选择</button>';
  bar.querySelector('button').addEventListener('click',function(){document.querySelectorAll('#tabContent table tbody input[type=checkbox]:checked:not(.sw):not([data-key]):not([data-key123]):not([onchange])').forEach(function(c){c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}));});batch();});
  document.body.appendChild(bar);}
 var n=document.querySelectorAll('#tabContent table tbody input[type=checkbox]:checked:not(.sw):not([data-key]):not([data-key123]):not([onchange])').length; /* fix1288 设置开关不算批量选择：排除 .sw/data-key/onchange 开关，取消选择不再关停规则 */
 bar.querySelector('span').textContent='已选 '+n+' 项';bar.classList.toggle('show',n>0);
}
function run(){css();var root=document.getElementById('tabContent');if(root)skeleton(root);batch();}
var timer=null;
function schedule(){clearTimeout(timer);timer=setTimeout(run,120);}
function start(){run();var root=document.getElementById('tabContent')||document.body;
 new MutationObserver(schedule).observe(root,{childList:true,subtree:true});
 document.addEventListener('change',function(e){if(e.target&&e.target.type==='checkbox')batch();});
 document.addEventListener('click',function(){document.querySelectorAll('.adm1255-pop.open').forEach(function(x){x.classList.remove('open');});});
 /* 92页签覆盖标记：侧栏全部 data-tab 均走同一增强层 */
 window.__adm1255Tabs=[].slice.call(document.querySelectorAll('[data-tab]')).map(function(e){return e.dataset.tab;}).filter(function(v,i,a){return a.indexOf(v)===i;});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__adm1255Enhance=run;
})();
