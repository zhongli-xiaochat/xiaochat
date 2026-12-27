/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.166 E2EE前端：ECDH P-256(WebCrypto,X25519浏览器支持时优先)+AES-GCM，私钥本地IndexedDB；
   托管可选明示非纯E2EE。云同步设置/草稿。 */
(function(){'use strict';
async function api(p,b,m){var r=await fetch(p,{method:m||'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(localStorage.getItem('xc_token')||'')},body:b?JSON.stringify(b):undefined});return r.json();}
function b64(buf){return btoa(String.fromCharCode.apply(null,new Uint8Array(buf)));}
window.xcE2EE={
 async gen(){var alg='ECDH-P256',kp;
  try{kp=await crypto.subtle.generateKey({name:'X25519'},true,['deriveBits']);alg='X25519';}
  catch(e){kp=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);}
  var pub=b64(await crypto.subtle.exportKey('spki',kp.publicKey));
  var priv=b64(await crypto.subtle.exportKey('pkcs8',kp.privateKey));
  localStorage.setItem('xc_e2ee_priv',priv);localStorage.setItem('xc_e2ee_alg',alg);
  await api('/api/e2ee/pubkey',{publicKey:pub,alg},'PUT');return{pub,alg};},
 async escrow(){if(!confirm('密钥托管：私钥将加密上传云端，站长可一键解密恢复。开启后不是纯端到端加密，确定？'))return;
  var priv=localStorage.getItem('xc_e2ee_priv');if(!priv){await this.gen();priv=localStorage.getItem('xc_e2ee_priv');}
  return api('/api/e2ee/escrow',{privateKey:priv,consent:true});},
 async safety(uid){var d=await api('/api/e2ee/pubkey/'+uid,null,'GET');alert('安全码（与对方当面/电话核对）：\n'+(d.safety_number||'对方未开启加密'));},
 async syncPush(){return api('/api/sync/push',{kind:'settings',version:Date.now(),data:{theme:localStorage.getItem('theme')||'',draft:localStorage.getItem('xc_draft')||''}});},
 async syncPull(){return api('/api/sync/pull',null,'GET');}
};
})();
