/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.21 人脸自适应与难例授权 / MOSS 辅助 / 开源声明 全屏页 */
(function () {
'use strict';
if (window.__xcV121) return; window.__xcV121 = true;
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function api(path,opt){opt=opt||{};var t='';try{t=localStorage.getItem('xc_token')||'';}catch(e){}
 return fetch(path,{method:opt.method||'GET',headers:{'Content-Type':'application/json','Authorization':'Bearer '+t},body:opt.body?JSON.stringify(opt.body):undefined})
 .then(function(r){return r.json().then(function(j){if(!r.ok||(j.code&&j.code!==0))throw new Error(j.msg||'请求失败');return j.data!=null?j.data:j;});});}
var root=null;
function sw(id,on,label,sub){return '<label class="v21-row"><span><b>'+label+'</b><small>'+sub+'</small></span><input type="checkbox" class="v21-sw" id="'+id+'" '+(on?'checked':'')+'></label>';}
function render(face,moss,oss){
 var aiOn=moss.global_on&&moss.my_on&&moss.moss_enabled;
 root.querySelector('.v21-body').innerHTML=
 '<section class="v21-card"><h3>人脸与安全</h3><p class="v21-note">录入人脸、场景开关（登录/支付/大额）与指纹设置都在人脸设置页；本页是识别优化与授权管理。</p>'
 +'<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="v21-btn" id="v21Enroll">录入人脸</button>'
 +'<button class="v21-btn ghost" id="v21SceneSw" style="color:#0b6e4f;border-color:#9fd8c3">场景开关 · 指纹</button></div></section>'
 +'<section class="v21-card"><h3>人脸识别优化</h3>'+
 '<p class="v21-note">多帧采集筛选、三阈值判定（放行/可疑二次验证/拒绝）、活体容错与失败分类已启用。光线过暗或过强会提示换环境；识别失败可用密码兜底，不锁账号。</p>'+
 sw('v21Adapt',face.adapt_on,'自动更新我的人脸模板','连续成功且质量达标时小权重融合，适应眼镜/发型变化；可随时关闭')+
 sw('v21Hard',face.hard_optin,'同意收集人脸难例样本','单独授权、默认关；仅存距离/质量/光线等元数据，不存原图与特征；撤回即删除全部难例')+
 '<div class="v21-meta">已自适应更新 '+face.adapt_count+' 次 · 我的难例 '+(face.hard_samples||0)+' 条 · 采集帧数 '+face.frames+' · 活体 '+(face.liveness_on?'开':'关')+'</div>'+
 '<button class="v21-btn ghost" id="v21HardClear">删除我的全部难例</button></section>'+
 (aiOn?'<section class="v21-card"><h3>MOSS 辅助</h3><p class="v21-note">模型 '+(esc(moss.model)||'备用模型')+' · AI 辅助内容，仅供参考</p>'+
 '<select id="v21Scene"><option value="war">战报/局势解读</option><option value="chat">聊天辅助</option><option value="stock">行情解读</option><option value="review">内容审核建议</option><option value="tts">语音播报稿</option><option value="poster">海报/公告文案</option></select>'+
 '<textarea id="v21Text" rows="4" placeholder="输入要解读/生成的内容"></textarea>'+
 '<button class="v21-btn" id="v21Call">生成</button><div class="v21-out" id="v21Out"></div></section>'
 :'<section class="v21-card"><h3>AI 辅助</h3><p class="v21-note">当前未开启（后台总开关、个人开关、MOSS 开关任一关闭时不展示 AI 功能）。个人开关在「通胀与全球局势」页设置。</p></section>')+
 '<section class="v21-card"><h3>开源声明</h3>'+oss.items.map(function(o){
   var _st={active:'真运行',reference:'仅参考未打包',optional:'可选配置位'}[o.status]||o.status||'';
   return '<div class="v21-oss"><b>'+esc(o.name)+'</b>'+(_st?' <span class="v21-off" style="color:#666">'+esc(_st)+'</span>':'')+(o.enabled?'':' <span class="v21-off">已关闭</span>')+'<small>'+esc(o.license)+' · '+esc(o.use)+'</small></div>';}).join('')+'</section>';
 var _en=root.querySelector('#v21Enroll'); if(_en)_en.onclick=function(){root.style.display='none'; if(window.openFaceWizard1244)openFaceWizard1244(); else if(window.openFaceSettings52)openFaceSettings52(); else if(window.toast)toast('人脸功能加载中，请稍后再点');};
 var _sc=root.querySelector('#v21SceneSw'); if(_sc)_sc.onclick=function(){root.style.display='none'; if(window.openFaceSettings52)openFaceSettings52(); else if(window.openFacePaySettings47)openFacePaySettings47(); else if(window.toast)toast('人脸设置加载中，请稍后再点');};
 root.querySelector('#v21Adapt').onchange=function(e){api('/api/v121/face/prefs',{method:'POST',body:{adapt_on:e.target.checked}}).catch(function(err){(window.toast?toast(err.message):alert(err.message));e.target.checked=!e.target.checked;});};
 root.querySelector('#v21Hard').onchange=async function(e){
   if(e.target.checked&&!(await window.confirm('同意平台收集你的人脸难例元数据（不存原图/特征）用于优化识别？可随时撤回删除。'))){e.target.checked=false;return;}
   api('/api/v121/face/prefs',{method:'POST',body:{hard_optin:e.target.checked,agree:e.target.checked}}).then(load).catch(function(err){(window.toast?toast(err.message):alert(err.message));e.target.checked=!e.target.checked;});};
 root.querySelector('#v21HardClear').onclick=async function(){if(await window.confirm('删除我的全部难例？'))api('/api/v121/face/hard/clear',{method:'POST',body:{}}).then(load).catch(function(err){if(window.toast)toast(err.message);});};
 var call=root.querySelector('#v21Call');
 if(call)call.onclick=function(){var out=root.querySelector('#v21Out');out.textContent='生成中…';
   api('/api/v121/moss/call',{method:'POST',body:{scene:root.querySelector('#v21Scene').value,text:root.querySelector('#v21Text').value}})
   .then(function(d){out.innerHTML='<div>'+esc(d.text)+'</div><small>'+esc(d.provider)+' · '+esc(d.note||'')+'</small>';})
   .catch(function(e){out.textContent=e.message;});};
}
function load(){Promise.allSettled([api('/api/v121/face/state'),api('/api/v121/moss/state'),api('/api/v121/oss')])
 .then(function(a){var v=function(i,d){return a[i].status==='fulfilled'?a[i].value:d;};
  render(v(0,{adapt_on:false,hard_optin:false,adapt_count:0,hard_samples:0,frames:5,liveness_on:true}),
         v(1,{global_on:false,my_on:false,moss_enabled:false}),v(2,{items:[]}));});}
window.openV121=function(){
 if(root){root.style.display='flex';load();return;}
 root=document.createElement('div');root.className='v21-root';
 root.innerHTML='<style>.v21-root{position:fixed;inset:0;z-index:71000;background:#f4f5f7;display:flex;flex-direction:column;font-family:system-ui}'
 +'.v21-head{display:flex;align-items:center;gap:12px;padding:14px 16px;background:#fff;border-bottom:1px solid #e5e7eb}.v21-head b{font-size:17px}'
 +'.v21-back{border:0;background:none;font-size:22px;cursor:pointer}.v21-body{overflow:auto;padding:14px;max-width:720px;width:100%;margin:0 auto;box-sizing:border-box}'
 +'.v21-card{background:#fff;border-radius:16px;padding:16px;margin-bottom:14px;box-shadow:0 1px 4px rgba(0,0,0,.05)}.v21-card h3{margin:0 0 10px}'
 +'.v21-note{color:#666;font-size:13px;line-height:1.6}.v21-row{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:12px 0;border-top:1px solid #f0f0f0}'
 +'.v21-row small{display:block;color:#888;margin-top:3px;line-height:1.5}.v21-sw{width:50px;height:30px;accent-color:#10a37f;flex:none}'
 +'.v21-meta{color:#888;font-size:12px;margin:10px 0}.v21-btn{background:#10a37f;color:#fff;border:0;border-radius:10px;padding:10px 18px;cursor:pointer}'
 +'.v21-btn.ghost{background:#fff;color:#c0392b;border:1px solid #e5b4ae}.v21-card select,.v21-card textarea{width:100%;box-sizing:border-box;margin:8px 0;padding:10px;border:1px solid #ddd;border-radius:10px}'
 +'.v21-out{white-space:pre-wrap;line-height:1.7;margin-top:12px;font-size:14px}.v21-out small{color:#999}'
 +'.v21-oss{padding:9px 0;border-top:1px solid #f0f0f0}.v21-oss small{display:block;color:#888;margin-top:2px;line-height:1.5}.v21-off{color:#c0392b;font-size:12px}</style>'
 +'<div class="v21-head"><button class="v21-back" aria-label="返回">‹</button><b>人脸优化 · AI 辅助 · 开源声明</b></div><div class="v21-body">加载中…</div>';
 root.querySelector('.v21-back').onclick=function(){root.style.display='none';};
 document.body.appendChild(root);load();
};
window.closeV121=function(){if(root)root.style.display='none';};
})();
