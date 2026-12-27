/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.27 +面板两刀：首屏8格+更多抽屉；群资料双显眼入口；六问题整改 */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const clickEl=id=>{const e=$(id);if(e){e.click();return true}return false};
const call=(n,a)=>{if(typeof window[n]==='function'){window[n](a);return true}return false};
const toast2=m=>{if(typeof window.toast==='function')window.toast(m)};
const isGroup=()=>{try{return typeof currentChat!=='undefined'&&currentChat&&currentChat.kind==='group'}catch(e){return false}};
const nativeApp=()=>!!(window.XiaoChatNative||window.Capacitor||/XiaoChat/i.test(navigator.userAgent||''));
const IC={image:'🖼',album:'▦',camera:'◎',file:'▤',voice:'🎙',pin:'⌖',red:'🧧',transfer:'⇄',more:'•••',video:'▶',card:'▭',phone:'☎',scan:'⌗',folder:'▦',full:'⛶',clock:'◷',flame:'♨',bg:'▧',search:'⌕',info:'ⓘ',group:'👥',share:'↗',board:'▦',solitaire:'⛓',wall:'▤',anon:'?',ai:'✦',live:'◉',flash:'⚡',edit:'✎',fx:'♫',capsule:'◔',gift:'🎁',game:'♟',dice:'⚄',rps:'✌',nfc:'≋',bt:'ᛒ',lock:'🔒',record:'●'};
const FIRST8=[
 ['image','图片',()=>clickEl('fileImage')],
 ['album','相册',()=>call('openAlbumMixed32')||clickEl('fileImage')],
 ['camera','拍照',()=>call('openCamera32')||clickEl('fileCamera')],
 ['file','文件',()=>clickEl('fileFile')],
 ['voice','语音',()=>clickEl('btnVoice')||call('setVoiceMode',true)],
 ['pin','位置',()=>call('openLocationPanel32')||clickEl('btnLocation')],
 ['red','红包',()=>call('openRpSend32')||clickEl('btnRedpacket')],
 ['transfer','转账',()=>clickEl('btnTransfer')],
];
const MORE=[
 ['聊天',[['video','视频',()=>clickEl('fileVideo')],['record','录视频',()=>clickEl('btnRecordVideo')],['card','名片',()=>clickEl('btnCard')],['phone','加密通话',()=>clickEl('btnCallF13')],['scan','扫一扫',()=>call('openScan37')||call('openScanF13')],['folder','聊天文件',()=>clickEl('btnChatFiles')],['full','全屏输入',()=>clickEl('btnFullInput')],['clock','定时发送',()=>clickEl('btnSchedF8')||call('scheduleSend')],['flame','阅后即焚',()=>clickEl('btnBurn')],['bg','聊天背景',()=>call('openChatBg16')],['search','聊天记录',()=>clickEl('btnSearchHistory')],['info','群资料',()=>openGroupInfo1257()]]],
 ['群社交',[['group','发起群聊',()=>clickEl('btnNewGroup')],['share','邀请好友',()=>call('inviteFriend32')||openGroupInfo1257()],['board','投票',()=>{try{if(typeof createPoll==='function'&&currentChat)createPoll(currentChat.id)}catch(e){}}],['solitaire','接龙',()=>clickEl('btnSolitaireF5')],['clock','群待办',()=>clickEl('btnTodosF6')],['wall','群留言墙',()=>{try{window.openWall17&&window.openWall17('group',currentChat.id)}catch(e){}}],['pin','共享位置',()=>clickEl('btnLocShare26')],['anon','匿名提问',()=>call('openAnonAsk38')]]],
 ['娱乐',[['ai','AI管家',()=>call('openAiContact36','butler')||call('openAiFriend34')],['live','实况',()=>clickEl('btnLive24')],['flash','闪照',()=>call('sendFlashPhoto')],['edit','图片编辑',()=>call('editImageBeforeSend')],['live','闪聊',()=>clickEl('btnFlashChat')],['fx','变声',()=>clickEl('btnFxF4')],['capsule','时光胶囊',()=>clickEl('btnCapsuleF4')],['gift','特效礼物',()=>clickEl('btnGiftFx')],['game','群游戏',()=>clickEl('btnGameF13')],['game','玩一把',()=>clickEl('btnPlayF8')],['dice','骰子',()=>call('sendDice')],['rps','猜拳',()=>call('sendRps')]]],
 ['工具',[['album','站内相册',()=>call('openAlbumPicker')],['video','录像',()=>clickEl('fileCamVideo')],['lock','加密会话',()=>clickEl('btnE2EE')],['nfc','NFC',()=>nfcBt('NFC')],['bt','蓝牙',()=>nfcBt('蓝牙')]]],
];
function nfcBt(name){
  if(!nativeApp()){toast2(name+'在网页版不可用，请在小聊 App 里使用');return}
  if(name==='NFC'){if(!call('openNfc114')&&!call('openNfcPage'))toast2('NFC 需要手机支持并开启 NFC 后在 App 内使用')}
  else{if(!call('openBt114')&&!call('openBtPage'))toast2('蓝牙需要手机开启蓝牙后在 App 内使用')}
}
function openGroupInfo1257(){ if(isGroup()){clickEl('btnChatInfo')} else clickEl('btnChatInfo'); }
window.openGroupInfo1257=openGroupInfo1257;
let open=false,moreOpen=false;
function itemHtml(it){const web=(it[1]==='NFC'||it[1]==='蓝牙')&&!nativeApp();return '<button type="button" class="xc1257-item'+(web?' is-disabled':'')+'" data-label="'+it[1]+'"><span class="xc1257-ic">'+(IC[it[0]]||'•')+'</span><span class="xc1257-lb">'+it[1]+'</span>'+(web?'<span class="xc1257-sub">网页不可用</span>':'')+'</button>'}
function ensurePanel(){
  let p=$('xc1257Panel'); if(p)return p;
  const composer=document.querySelector('#chatPanel .composer')||document.querySelector('.composer'); if(!composer)return null;
  p=document.createElement('div');p.id='xc1257Panel';p.className='xc1257-panel';
  p.innerHTML='<div class="xc1257-grid">'+FIRST8.map(itemHtml).join('')+'<button type="button" class="xc1257-item xc1257-morebtn"><span class="xc1257-ic">'+IC.more+'</span><span class="xc1257-lb">更多</span></button></div>'
   +'<div class="xc1257-drawer" hidden><div class="xc1257-tabs">'+MORE.map((g,i)=>'<button type="button" class="xc1257-tab'+(i===0?' on':'')+'" data-g="'+i+'">'+g[0]+'</button>').join('')+'</div>'
   +MORE.map((g,i)=>'<div class="xc1257-group" data-g="'+i+'"'+(i?' hidden':'')+'><div class="xc1257-grid">'+g[1].map(itemHtml).join('')+'</div></div>').join('')
   +'<div class="xc1257-dots">'+MORE.map((g,i)=>'<button type="button" class="xc1257-dot'+(i===0?' on':'')+'" data-g="'+i+'" aria-label="'+g[0]+'"></button>').join('')+'</div></div>';
  composer.appendChild(p);
  const all={};FIRST8.concat(...MORE.map(g=>g[1])).forEach(it=>{if(!all[it[1]])all[it[1]]=it});
  p.addEventListener('click',e=>{
    const tab=e.target.closest('.xc1257-tab,.xc1257-dot');
    if(tab){const gi=tab.dataset.g;p.querySelectorAll('.xc1257-tab,.xc1257-dot').forEach(x=>x.classList.toggle('on',x.dataset.g===gi));p.querySelectorAll('.xc1257-group').forEach(x=>x.hidden=x.dataset.g!==gi);return}
    if(e.target.closest('.xc1257-morebtn')){moreOpen=!moreOpen;p.querySelector('.xc1257-drawer').hidden=!moreOpen;return}
    const btn=e.target.closest('.xc1257-item');if(!btn)return;
    const it=all[btn.dataset.label];closePanel();
    if(it){try{it[2]()}catch(err){toast2(it[1]+'暂时打不开，请重试')}}
  });
  return p;
}
function closePanel(){open=false;moreOpen=false;const p=$('xc1257Panel');if(p){p.classList.remove('open');const d=p.querySelector('.xc1257-drawer');if(d)d.hidden=true}
  ['attachPanel36','xc1170Plus'].forEach(id=>{const e=$(id);if(e){e.classList.remove('open');e.classList.add('hidden36')}});}
function togglePanel(){const p=ensurePanel();if(!p)return;open=!open;p.classList.toggle('open',open);if(!open)closePanel()}
/* window 捕获最先接管 +，两套旧面板永不打开（合一去重） */
window.addEventListener('click',e=>{
  const tg=e.target.closest&&e.target.closest('#btnAttachToggle');if(!tg)return;
  e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
  try{if(typeof currentChat==='undefined'||!currentChat){toast2('先打开一个聊天');return}}catch(err){}
  togglePanel();
},true);
document.addEventListener('pointerdown',e=>{const p=$('xc1257Panel');if(!p||!open)return;if(p.contains(e.target)||(e.target.closest&&e.target.closest('#btnAttachToggle')))return;closePanel()},true);
/* 旧面板分页圆点可点（兜底）+ 人脸小游戏入口移除 + 图标补文字 */
function sweep(){
  document.querySelectorAll('#attachPanel36 .ap36-dots i,#xc1170Plus .ap36-dots i').forEach((d,i)=>{if(!d._c1257){d._c1257=1;d.style.cursor='pointer';d.addEventListener('click',()=>{const track=document.querySelector('#attachPanel36 .ap36-track');if(track)track.style.transform='translateX('+(-i*100)+'%)';document.querySelectorAll('#attachPanel36 .ap36-dots i').forEach((x,j)=>x.classList.toggle('on',j===i))})}});
  document.querySelectorAll('#attachPanel36 button,#xc1170Plus button,#attachPanel button').forEach(b=>{
    if(/人脸小游戏|全部功能（旧面板）/.test(b.textContent||''))b.remove();
  });
  /* 群资料双入口：成员数可点 */
  const sub=$('chatSub');
  if(sub&&isGroup()){sub.classList.add('xc1257-members-link');sub.title='群资料';if(!sub._c1257){sub._c1257=1;sub.addEventListener('click',openGroupInfo1257)}}
  /* ··· 菜单第一项群资料 */
  const menu=$('chatMoreMenu16');
  if(menu&&isGroup()&&!menu.querySelector('[data-act="groupinfo1257"]')){
    const b=document.createElement('button');b.type='button';b.dataset.act='groupinfo1257';b.innerHTML='<span style="width:25px;text-align:center">👥</span><span>群资料</span>';
    b.addEventListener('click',()=>{menu.classList.remove('open');openGroupInfo1257()});
    menu.insertBefore(b,menu.firstChild);
  }
  paintQrs();
}
/* 群二维码真绘制：canvas 空白时用本地 qrcode 库重绘（重新生成后 observer 触发） */
function paintQrs(){
  document.querySelectorAll('canvas.xc-local-qr').forEach(cv=>{
    if(cv._painted1257===cv.dataset.qrText)return;
    const txt=cv.dataset.qrText||'';if(!txt||typeof window.qrcode!=='function')return;
    try{
      const qr=window.qrcode(0,'M');qr.addData(txt);qr.make();
      const n=qr.getModuleCount(),size=cv.width||210,cell=size/n,ctx=cv.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,size,size);ctx.fillStyle='#111';
      for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(qr.isDark(r,c))ctx.fillRect(Math.floor(c*cell),Math.floor(r*cell),Math.ceil(cell),Math.ceil(cell));
      cv._painted1257=txt;cv.style.display='block';cv.style.margin='0 auto';cv.style.background='#fff';
    }catch(e){}
  });
}
let t=null;const obs=new MutationObserver(()=>{clearTimeout(t);t=setTimeout(sweep,80)});
function start(){sweep();obs.observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
window.__xc1257={FIRST8,MORE,ensurePanel,paintQrs};
})();
