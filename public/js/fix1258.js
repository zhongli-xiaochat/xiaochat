/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.28 闪照拦截+照妖镜+工具箱6项+自研修图(不复制Snapseed代码/UI/商标) 本地计算不上传 */
(function(){'use strict';
const toast2=m=>{if(window.toast)toast(m)};
/* 闪照长按独立分支 capture 截住通用菜单 */
['contextmenu','touchstart'].forEach(ev=>document.addEventListener(ev,e=>{const c=e.target.closest&&e.target.closest('.flash-card33');if(c){e.preventDefault();e.stopImmediatePropagation();if(ev==='contextmenu')toast2('闪照长按查看，松开关闭；系统截图无法完全阻止，泄露可溯源');}},true));
let _q1258=false;const obs=new MutationObserver(muts=>{if(_q1258)return;let hit=false;
 for(const m of muts){for(const n of m.addedNodes){if(n.nodeType===1&&(n.matches&&n.matches('.flash-card33,.msg-row,.bubble,.xc1257-group,label,.check-row')||n.querySelector&&n.querySelector('.flash-card33,.msg-row img,.xc1257-group'))){hit=true;break}}if(hit)break}
 if(!hit)return;_q1258=true;requestAnimationFrame(()=>{_q1258=false;
 document.querySelectorAll('.flash-card33 .fc33-sub').forEach(el=>{if(/剩余 0 次/.test(el.textContent))el.textContent='已查看，无法再打开';});
 attachBadges();injectEntries();});});
function attachBadges(){document.querySelectorAll('.msg-row img,.bubble img').forEach(img=>{if(img.dataset.mirror1258||img.width<80)return;img.dataset.mirror1258='1';const b=document.createElement('button');b.className='mirror-badge1258';b.textContent='照妖镜';b.onclick=async e=>{e.stopPropagation();try{const r=await Mirror.analyzeUrl(img.currentSrc||img.src);toast2(r&&r.lowConfidence?'把握很低，分不清有没有磨皮':'磨皮参考分 '+(r.score??r)+'（本地计算）');}catch{toast2('把握很低，分不清有没有磨皮');}};img.parentElement&&img.parentElement.appendChild(b);});}
function injectEntries(){const groups=document.querySelectorAll('.xc1257-group');const tool=groups[3];if(!tool||tool.dataset.x1258)return;tool.dataset.x1258='1';const grid=tool.querySelector('.xc1257-grid');[['照妖镜工具箱',openToolbox],['修图',openEditor],['真容互换',trueFace],['隐身访问',invisible]].forEach(([label,fn])=>{const b=document.createElement('button');b.className='xc1257-item';b.innerHTML='<span class="xc1257-ic">✦</span><span class="xc1257-lb">'+label+'</span>';b.onclick=fn;grid.appendChild(b);});}
async function api1258(p,body){const r=await fetch(p,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(localStorage.getItem('xc_token')||'') /* fix1288 全站令牌键 xc_token */},body:JSON.stringify(body||{})});return r.json();}
async function trueFace(){const peer=await window.prompt('输入对方用户ID，双方同意后各看10秒即焚');if(!peer)return;const r=await api1258('/api/f22/trueface/start',{peerId:Number(peer),image:''});toast2(r.ok?'已邀请对方同意':'邀请失败');}
async function invisible(){const on=await window.confirm('开启隐身访问？明示：可随时关闭，每日限20次');const r=await api1258('/api/f22/invisible',{enabled:on});toast2(r.ok?(r.note||'已设置'):(r.msg||'设置失败，请重新登录再试')); /* fix1288 不假报成功 */}
function sheet(title,html){let d=document.getElementById('sheet1258');if(d)d.remove();d=document.createElement('div');d.id='sheet1258';d.className='sheet1258';d.innerHTML='<div class="sheet1258-card"><div class="sheet1258-head"><b>'+title+'</b><button onclick="document.getElementById(\'sheet1258\').remove()">✕</button></div>'+html+'</div>';document.body.appendChild(d);return d;}
window.openToolbox1258=openToolbox; /* fix1300 删 openEditor1258 死别名，修图入口在工具箱注入行 */
function openToolbox(src){const d=sheet('照妖镜工具箱（本地计算不上传）','<input type="file" id="tbFile" accept="image/*"><div class="tb1258-grid">'+['翻拍屏幕','压缩链','修复原貌','隐写LSB（仅PNG）','ELA热力图（只看图不给结论）','AI痕迹（只当参考，别当证据）'].map((x,i)=>'<button data-i="'+i+'">'+x+'</button>').join('')+'</div><div id="tbOut"></div><canvas id="tbCanvas"></canvas>');
 let file=null,url=src||'';d.querySelector('#tbFile').onchange=e=>{file=e.target.files[0];url=URL.createObjectURL(file);};
 d.querySelectorAll('.tb1258-grid button').forEach(b=>b.onclick=async()=>{const out=d.querySelector('#tbOut');if(!url){out.textContent='先选图片';return;}const i=+b.dataset.i;try{
  if(i===0)out.textContent='翻拍屏幕分：'+JSON.stringify(await Forensic.screenShot(url));
  else if(i===1)out.textContent='压缩链：'+JSON.stringify(await Forensic.compressHistory(url));
  else if(i===2){out.textContent='修复原貌：白平衡/对比/饱和/gamma可数学反解；毛孔只能合成颗粒（分开标，不合并称已还原）';if(window.Restore&&Restore.restore)await Restore.restore(url,d.querySelector('#tbCanvas'));}
  else if(i===3)out.textContent=(file&&!/png/i.test(file.type))?'隐写LSB仅对PNG有意义，JPEG不算数':JSON.stringify(await Forensic.lsb(url));
  else if(i===4){out.textContent='ELA热力图自己看，不给自动结论';if(Forensic.ela)await Forensic.ela(url,d.querySelector('#tbCanvas'));}
  else out.textContent='AI痕迹只当参考，别当证据：'+JSON.stringify(await Forensic.aiScore(url));
 }catch(e){out.textContent='把握很低，无法判断';}});}
function openEditor(){const d=sheet('修图（自研）','<input type="file" id="edFile" accept="image/*"><canvas id="edCanvas"></canvas><div class="ed1258-tools">'+[['亮度','brightness',50,150,100],['对比','contrast',50,150,100],['饱和','saturate',0,200,100],['模糊','blur',0,10,0],['曲线','gamma',50,150,100]].map(x=>'<label>'+x[0]+'<input type="range" data-k="'+x[1]+'" min="'+x[2]+'" max="'+x[3]+'" value="'+x[4]+'"></label>').join('')+'</div><div class="ed1258-btns"><button id="edRotate">旋转</button><button id="edCrop">裁剪方图</button><button id="edSharp">锐化</button><button id="edFilter">滤镜</button><button id="edText">文字</button><button id="edBorder">边框</button><button id="edSave">保存</button><button id="edSend">保存并发送</button></div>');
 const cv=d.querySelector('#edCanvas'),ctx=cv.getContext('2d');let img=new Image(),rot=0;
 const draw=()=>{if(!img.width)return;const v={};d.querySelectorAll('input[type=range]').forEach(r=>v[r.dataset.k]=r.value);cv.width=img.width;cv.height=img.height;ctx.filter=`brightness(${v.brightness}%) contrast(${v.contrast}%) saturate(${v.saturate}%) blur(${v.blur}px)`;ctx.save();ctx.translate(cv.width/2,cv.height/2);ctx.rotate(rot*Math.PI/180);ctx.drawImage(img,-img.width/2,-img.height/2);ctx.restore();ctx.filter='none';};
 d.querySelector('#edFile').onchange=e=>{img.onload=draw;img.src=URL.createObjectURL(e.target.files[0]);};
 d.querySelectorAll('input[type=range]').forEach(r=>r.oninput=draw);
 d.querySelector('#edRotate').onclick=()=>{rot=(rot+90)%360;draw();};
 d.querySelector('#edCrop').onclick=()=>{const s=Math.min(cv.width,cv.height);const t=document.createElement('canvas');t.width=t.height=s;t.getContext('2d').drawImage(cv,(cv.width-s)/2,(cv.height-s)/2,s,s,0,0,s,s);cv.width=cv.height=s;ctx.drawImage(t,0,0);};
 d.querySelector('#edSharp').onclick=()=>{ctx.filter='contrast(120%)';ctx.drawImage(cv,0,0);ctx.filter='none';toast2('已锐化');};
 d.querySelector('#edFilter').onclick=()=>{ctx.filter='sepia(40%) saturate(130%)';ctx.drawImage(cv,0,0);ctx.filter='none';};
 d.querySelector('#edText').onclick=async ()=>{const t=await window.prompt('输入文字');if(t){ctx.font='bold '+(cv.width/12)+'px sans-serif';ctx.fillStyle='#fff';ctx.strokeStyle='#000';ctx.strokeText(t,20,cv.height-30);ctx.fillText(t,20,cv.height-30);}};
 d.querySelector('#edBorder').onclick=()=>{ctx.lineWidth=Math.max(8,cv.width/50);ctx.strokeStyle='#fff';ctx.strokeRect(0,0,cv.width,cv.height);};
 const save=send=>cv.toBlob(async blob=>{localStorage.setItem('xc_editor_saved1258','1');if(send&&window.upload){try{const u=await upload('image',new File([blob],'edit.png',{type:'image/png'}));if(window.sendPayload)sendPayload({type:'image',content:u.url});toast2('已发送');return;}catch{}}const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='xiaochat-edit.png';a.click();toast2('已保存');});
 d.querySelector('#edSave').onclick=()=>save(false);d.querySelector('#edSend').onclick=()=>save(true);}
/* 长按图片调工具箱 */
let pressT;document.addEventListener('touchstart',e=>{const img=e.target.closest&&e.target.closest('.msg-row img');if(img)pressT=setTimeout(()=>openToolbox(img.currentSrc||img.src),700);},{passive:true});
document.addEventListener('touchend',()=>clearTimeout(pressT));
obs.observe(document.body,{childList:true,subtree:true});attachBadges();injectEntries();
})();
