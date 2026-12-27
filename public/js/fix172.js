/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/*5.0.172 CSP清零委托转换+登录自动识别+按钮结构+敏感确认*/
(function(){'use strict';
/* 5.0.177 冻结根修：旧版观察 style 属性，convert 删 style 后 CSSOM setProperty
   又生成 style 属性 -> MutationObserver 再 convert -> 无限自循环，后台看板
   内联样式密集直接冻死。现：不观察 style、转换期间断开观察并丢弃记录、
   已转换元素 WeakSet 去重、新增节点 rAF 分批（每帧上限）不阻塞主线程。 */
var queue=[],queued=new WeakSet(),done172=new WeakSet(),scheduled=false,observer=null;
function convertOne(el){
 if(!el||el.nodeType!==1||done172.has(el))return;
 done172.add(el);
 if(el.tagName==='BUTTON'&&el.querySelector('button,a,input,select,textarea')){
  var d=document.createElement('div');d.className=el.className;d.id=el.id;d.setAttribute('role','button');d.tabIndex=0;
  [].slice.call(el.attributes).forEach(function(a){if(a.name!=='class'&&a.name!=='id')d.setAttribute(a.name,a.value);});
  d.innerHTML=el.innerHTML;el.replaceWith(d);done172.add(d);el=d;
  [].slice.call(el.querySelectorAll('*')).forEach(enqueue);return;
 }
 [].slice.call(el.attributes||[]).forEach(function(a){
  if(/^on/.test(a.name)){/* 5.0.181 保留原生onclick,CSP已放行attr;eval转换被拦致功能点不了 */}
  if(a.name==='style'){var css=a.value;el.removeAttribute('style');
   css.split(';').forEach(function(part){var i=part.indexOf(':');if(i>0){var k=part.slice(0,i).trim(),v=part.slice(i+1).trim();var imp=/!important$/.test(v);v=v.replace(/!important$/,'').trim();try{el.style.setProperty(k,v,imp?'important':'');}catch(e){}}});}
 });
}
function enqueue(el){if(el&&el.nodeType===1&&!done172.has(el)&&!queued.has(el)){queued.add(el);queue.push(el);schedule();}}
function convert(root){if(!root||root.nodeType!==1)return;enqueue(root);[].slice.call(root.querySelectorAll('*')).forEach(enqueue);}
function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(flush);}
function flush(){
 scheduled=false;
 if(observer)observer.disconnect();
 var n=0;
 while(queue.length&&n<600){var el=queue.shift();queued.delete(el);convertOne(el);n++;}
 if(observer){observer.takeRecords();observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['onclick','onchange','onsubmit','oninput']});}
 if(queue.length)schedule();
}
convert(document.documentElement);
observer=new MutationObserver(function(ms){ms.forEach(function(m){
 m.addedNodes.forEach(convert);
 if(m.type==='attributes'&&m.target){done172.delete(m.target);enqueue(m.target);}
});});
observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['onclick','onchange','onsubmit','oninput']});
// 登录自动识别：账号框填邮箱自动切邮箱，保留手动切换
document.addEventListener('input',function(e){
 var v=(e.target.value||'').trim();
 if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&/账号|手机号|小聊号/.test(e.target.placeholder||'')){
  var b=document.getElementById('xc166TabEmail');if(b)b.click();
  setTimeout(function(){var em=document.getElementById('xc163Email');if(em){em.value=v;em.dispatchEvent(new Event('input',{bubbles:true}));}},50);
 }
 var em=document.getElementById('xc163Email');
 if(e.target===em&&v&&!v.includes('@')&&/^\d{5,6}$|^[A-Za-z0-9_]+$/.test(v)){
  var a=document.getElementById('xc166TabAccount');/*不强制切回，避免打扰*/
 }
},true);
// 敏感操作接线：改密/提现/注销先邮箱确认（已绑邮箱时）
var verified={};
document.addEventListener('click',async function(e){
 var el=e.target.closest('button,a,[role=button]');if(!el)return;
 var t=(el.textContent||'').trim(),id=el.id||'';
 var action=/注销/.test(t)||id==='btnCloseAccount'?'delete_account':/提现/.test(t)?'withdraw':/修改密码|改密码|重置密码/.test(t)?'change_password':null;
 if(!action||verified[action]>Date.now())return;
 if(el.dataset.xc172Pass)return;
 // 只拦最终确认按钮，避免拦入口导致进不去设置
 if(!/确认|确定|提交|立即|注销（|提现到|保存/.test(t)&&id!=='btnCloseAccount')return;
 e.preventDefault();e.stopPropagation();
 try{
  var tk=localStorage.getItem('xc_token')||'';
  var r=await fetch('/api/auth/email/sensitive-request',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tk},body:JSON.stringify({action:action})});
  var d=await r.json();if(!r.ok)throw new Error(d.msg||'发送失败');
  var code=prompt('敏感操作确认：验证码已发送到绑定邮箱，请输入6位验证码');if(!code)return;
  var r2=await fetch('/api/auth/email/sensitive-verify',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+tk},body:JSON.stringify({action:action,code:code})});
  var d2=await r2.json();if(!r2.ok)throw new Error(d2.msg||'验证失败');
  verified[action]=Date.now()+5*60*1000;el.dataset.xc172Pass='1';el.click();delete el.dataset.xc172Pass;
 }catch(err){alert(err.message||err);}
},true);
window.__xc172={convert:convert};
})();
