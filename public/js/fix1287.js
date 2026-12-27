/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.54 苹果式自定义弹窗（不露网址）+ 全站原生单选下拉改自定义选择器 */
(function(){'use strict';if(window.__fix1287)return;window.__fix1287=1;
var isAdmin=location.pathname.indexOf('/admin')===0;
var css=document.createElement('style');css.textContent=[
'.xc1287-mask{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.38);display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
'.xc1287-card{width:min(320px,100%);background:rgba(248,248,250,.97);border-radius:16px;overflow:hidden;text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.28);animation:xc1287in .18s ease-out}',
'@keyframes xc1287in{from{transform:scale(1.06);opacity:.5}to{transform:scale(1);opacity:1}}',
'.xc1287-body{padding:20px 18px 16px;color:#111}.xc1287-title{font-size:17px;font-weight:700;margin-bottom:7px}.xc1287-msg{font-size:14px;line-height:1.55;color:#333;white-space:pre-wrap;word-break:break-word;max-height:46vh;overflow:auto}',
'.xc1287-input{width:100%;box-sizing:border-box;margin-top:13px;padding:10px 12px;border:1px solid #c9c9cf;border-radius:9px;font-size:16px;background:#fff;color:#111}',
'.xc1287-btns{display:flex;border-top:1px solid #d8d8de}.xc1287-btn{flex:1;border:0;background:transparent;padding:14px 8px;font-size:17px;color:#007aff;cursor:pointer}.xc1287-btn+.xc1287-btn{border-left:1px solid #d8d8de}.xc1287-btn.strong{font-weight:700}.xc1287-btn.danger{color:#ff3b30}.xc1287-btn:active{background:#e9e9ee}',
'.xc1287-sel-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:8px;min-height:38px;padding:8px 12px;border:1px solid #d2d2d8;border-radius:10px;background:#fff;color:#111;font-size:15px;cursor:pointer;max-width:100%;box-sizing:border-box;text-align:left}',
'.xc1287-sel-btn:after{content:"";flex:none;width:8px;height:8px;border-right:2px solid #8e8e93;border-bottom:2px solid #8e8e93;transform:rotate(45deg) translateY(-2px)}',
'.xc1287-sel-btn:disabled{opacity:.45}.xc1287-sel-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
'.xc1287-sheet-mask{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.38);display:flex;align-items:flex-end;justify-content:center;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
'.xc1287-sheet{width:min(560px,100%);max-height:78vh;display:flex;flex-direction:column;background:#f2f2f7;border-radius:18px 18px 0 0;padding:10px 12px calc(12px + env(safe-area-inset-bottom));box-sizing:border-box;animation:xc1287up .22s ease-out}',
'@keyframes xc1287up{from{transform:translateY(36px);opacity:.6}to{transform:none;opacity:1}}',
'.xc1287-sheet-h{text-align:center;font-size:14px;color:#6e6e73;padding:6px 8px 10px;font-weight:600}',
'.xc1287-search{margin:0 2px 10px;padding:10px 12px;border:0;border-radius:10px;background:#e3e3e8;font-size:16px;color:#111}',
'.xc1287-opts{overflow:auto;border-radius:14px;background:#fff}',
'.xc1287-opt{display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;border:0;border-bottom:1px solid #ececf0;background:#fff;padding:14px 16px;font-size:16px;color:#111;text-align:left;cursor:pointer}',
'.xc1287-opt:last-child{border-bottom:0}.xc1287-opt .ck{margin-left:auto;color:#007aff;font-weight:800;visibility:hidden}.xc1287-opt.on{color:#007aff;font-weight:600}.xc1287-opt.on .ck{visibility:visible}.xc1287-opt:disabled{color:#aeaeb2}',
'.xc1287-group{padding:12px 16px 5px;font-size:13px;color:#8e8e93;background:#fff}',
'.xc1287-cancel{margin-top:10px;border:0;border-radius:14px;background:#fff;padding:15px;font-size:17px;font-weight:700;color:#007aff;cursor:pointer}',
'@media(prefers-color-scheme:dark){.xc1287-card{background:rgba(44,44,48,.98)}.xc1287-body{color:#fff}.xc1287-msg{color:#e5e5ea}.xc1287-btns{border-color:#48484a}.xc1287-btn+.xc1287-btn{border-color:#48484a}.xc1287-input{background:#1c1c1e;color:#fff;border-color:#48484a}.xc1287-sel-btn{background:#1c1c1e;color:#fff;border-color:#48484a}.xc1287-sheet{background:#1c1c1e}.xc1287-opts,.xc1287-opt,.xc1287-group,.xc1287-cancel{background:#2c2c2e;color:#fff}.xc1287-opt{border-color:#3a3a3c}.xc1287-search{background:#3a3a3c;color:#fff}}'
].join('\n');document.head.appendChild(css);
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
var queue=Promise.resolve();
function dialog(kind,msg,def){
  var run=function(){return new Promise(function(resolve){
    var danger=/删除|拒绝|冻结|退款|清空|封禁|注销/.test(String(msg||''));
    var title=kind==='alert'?'提示':kind==='prompt'?'请输入':'请确认';
    var mask=document.createElement('div');mask.className='xc1287-mask';
    mask.innerHTML='<div class="xc1287-card" role="dialog" aria-modal="true"><div class="xc1287-body"><div class="xc1287-title">'+title+'</div><div class="xc1287-msg">'+esc(msg)+'</div>'
      +(kind==='prompt'?'<input class="xc1287-input" value="'+esc(def==null?'':def)+'">':'')
      +'</div><div class="xc1287-btns">'
      +(kind==='alert'?'':'<button class="xc1287-btn" data-x="0">取消</button>')
      +'<button class="xc1287-btn strong'+(danger?' danger':'')+'" data-x="1">确定</button></div></div>';
    document.body.appendChild(mask);
    var input=mask.querySelector('.xc1287-input');if(input)setTimeout(function(){input.focus();input.select();},50);
    function done(ok){document.removeEventListener('keydown',onKey,true);mask.remove();resolve(kind==='prompt'?(ok?input.value:null):kind==='confirm'?!!ok:undefined);}
    function onKey(e){if(e.key==='Escape'){e.preventDefault();done(false);}else if(e.key==='Enter'){var a=document.activeElement;if(a&&a.dataset&&a.dataset.x==='0'){e.preventDefault();done(false);}else if(kind==='prompt'||(a&&a.dataset&&a.dataset.x==='1')){e.preventDefault();done(true);}}} /* fix1288 Enter 不误触确定 */
    document.addEventListener('keydown',onKey,true);
    mask.addEventListener('mousedown',function(e){if(e.target===mask)done(false);});
    mask.querySelectorAll('.xc1287-btn').forEach(function(b){b.onclick=function(){done(b.dataset.x==='1');};});
  });};
  queue=queue.then(run,run);return queue;
}
window.xcAppleAlert=function(m){return dialog('alert',m);};
window.xcAppleConfirm=function(m){return dialog('confirm',m);};
window.xcApplePrompt=function(m,d){return dialog('prompt',m,d);};
window.alert=function(m){return dialog('alert',m);};
window.confirm=function(m){return dialog('confirm',m);};window.prompt=function(m,d){return dialog('prompt',m,d);}; /* fix1288 前台后台全站苹果式弹窗，不露网址 */
/* ---- 自定义单选选择器 ---- */
function labelOf(sel){if(sel.multiple){var t=Array.prototype.filter.call(sel.options,function(o){return o.selected;}).map(function(o){return o.textContent.trim();});return t.length?t.join('、'):'请选择（可多选）';}var o=sel.options[sel.selectedIndex];return o?o.textContent.trim():'请选择';}
function syncBtn(sel){var b=sel.__xc1287btn;if(!b)return;var t=labelOf(sel),el=b.querySelector('.xc1287-sel-txt');if(el.textContent!==t)el.textContent=t;if(b.disabled!==!!sel.disabled)b.disabled=!!sel.disabled;if(b.title!==t)b.title=t;} /* v1.23.59 同值守卫：1.5s 扫描不再产生 mutation 惊动全站观察器 */
function openSheet(sel){
  if(sel.disabled)return;
  var mask=document.createElement('div');mask.className='xc1287-sheet-mask';
  var title=sel.getAttribute('aria-label')||sel.title||sel.name||'请选择';
  var items=[];
  Array.prototype.forEach.call(sel.children,function(ch){
    if(ch.tagName==='OPTGROUP'){items.push({group:ch.label});Array.prototype.forEach.call(ch.children,function(o){items.push({o:o});});}
    else if(ch.tagName==='OPTION')items.push({o:ch});
  });
  var searchable=items.filter(function(x){return x.o;}).length>12;
  mask.innerHTML='<div class="xc1287-sheet" role="dialog" aria-modal="true"><div class="xc1287-sheet-h">'+esc(title)+'</div>'
    +(searchable?'<input class="xc1287-search" placeholder="搜索选项">':'')
    +'<div class="xc1287-opts"></div><button class="xc1287-cancel">'+(sel.multiple?'完成':'取消')+'</button></div>';
  var box=mask.querySelector('.xc1287-opts');
  function render(q){
    box.innerHTML='';
    items.forEach(function(it){
      if(it.group){if(!q){var g=document.createElement('div');g.className='xc1287-group';g.textContent=it.group;box.appendChild(g);}return;}
      var o=it.o;if(q&&o.textContent.toLowerCase().indexOf(q)<0)return;
      var b=document.createElement('button');b.type='button';b.className='xc1287-opt'+(o.selected?' on':'');b.disabled=!!o.disabled;
      b.innerHTML='<span>'+esc(o.textContent.trim())+'</span><span class="ck">✓</span>';
      b.onclick=function(){if(sel.multiple){o.selected=!o.selected;b.classList.toggle('on',o.selected);syncBtn(sel);sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));return;}sel.value=o.value;syncBtn(sel);sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));mask.remove();};
      box.appendChild(b);
    });
    if(!box.children.length)box.innerHTML='<div class="xc1287-group">没有匹配的选项</div>';
  }
  render('');
  var search=mask.querySelector('.xc1287-search');if(search)search.oninput=function(){render(search.value.trim().toLowerCase());};
  mask.querySelector('.xc1287-cancel').onclick=function(){mask.remove();};
  mask.addEventListener('mousedown',function(e){if(e.target===mask)mask.remove();});
  mask.addEventListener('keydown',function(e){if(e.key==='Escape')mask.remove();}); /* fix1288 下拉 Esc 关闭 */
  document.body.appendChild(mask);
  var on=box.querySelector('.xc1287-opt.on');if(on)on.scrollIntoView({block:'center'});
}
function enhance(sel){
  if(sel.__xc1287btn||sel.dataset.xcNative==='1'||sel.dataset.pick32==='1'||sel.classList.contains('pick32-native')||sel.hasAttribute('data-pick37done'))return; /* 多选也增强；与 pick32 去重 */
  var b=document.createElement('button');b.type='button';b.className='xc1287-sel-btn '+(sel.className||'');
  if(sel.style&&sel.style.cssText)b.style.cssText=sel.style.cssText;
  b.innerHTML='<span class="xc1287-sel-txt"></span>';
  sel.__xc1287btn=b;sel.style.display='none';sel.setAttribute('aria-hidden','true');sel.tabIndex=-1;
  sel.parentNode.insertBefore(b,sel.nextSibling);
  b.onclick=function(e){e.preventDefault();e.stopPropagation();openSheet(sel);};
  sel.addEventListener('change',function(){syncBtn(sel);});
  syncBtn(sel);
}
function scan(root){(root||document).querySelectorAll('select').forEach(enhance);}
function init(){scan(document);
  new MutationObserver(function(muts){muts.forEach(function(m){m.addedNodes.forEach(function(n){if(n.nodeType!==1)return;if(n.tagName==='SELECT')enhance(n);else if(n.querySelectorAll)scan(n);});});}).observe(document.body,{childList:true,subtree:true});
  setInterval(function(){document.querySelectorAll('.xc1287-sel-btn').forEach(function(b){if(!b.isConnected)b.remove();});document.querySelectorAll('select').forEach(function(s){if(s.__xc1287btn&&!s.__xc1287btn.isConnected){s.__xc1287btn=null;s.style.display='';}if(s.__xc1287btn)syncBtn(s);else enhance(s);});},1500);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.xc1287ScanSelects=scan;
})();
