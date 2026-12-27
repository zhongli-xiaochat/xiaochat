/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.47 密码学前端助手：HMAC-SHA256请求签名(WebCrypto)、X25519 E2EE可选
   (浏览器支持才启用，不支持静默降级不报错)、SHA-256完整性。私钥/设备钥只存本机，
   判定全在服务端，客户端改判定无效。 */
(function () {
  if (window.__crypto1279) return; window.__crypto1279 = 1;
  const enc = new TextEncoder();
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function sha256hex(str) {
    const h = await crypto.subtle.digest('SHA-256', enc.encode(str));
    return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  async function signedFetch(path, bodyObj) {
    // 取设备钥（服务端派生下发）→ HMAC签名 method/path/ts/nonce/bodyHash → 服务端验签+nonce防重放
    let device = localStorage.getItem('xc_device_id');
    if (!device) { device = 'dev-' + [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, '0')).join(''); localStorage.setItem('xc_device_id', device); }
    const token = window.token || localStorage.getItem('xc_token') || '';
    const kr = await fetch('/api/crypto1279/device-key', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ device_id: device }) }).then(r => r.json());
    if (!kr.ok) throw new Error(kr.msg || '设备钥获取失败');
    const key = await crypto.subtle.importKey('raw', unb64(kr.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const bodyStr = JSON.stringify(bodyObj || {});
    const ts = Date.now(), nonce = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
    const canonical = ['POST', path, ts, nonce, await sha256hex(bodyStr)].join('\n');
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(canonical));
    const sigHex = [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, '0')).join('');
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
      'x-xc-device': device, 'x-xc-ts': String(ts), 'x-xc-nonce': nonce, 'x-xc-sig': sigHex }, body: bodyStr });
  }
  async function e2eeEnable() {
    // X25519 可选：WebCrypto支持才生成，私钥不可导出存IndexedDB由上层保管；此处只登记公钥
    try {
      const kp = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
      const token = window.token || localStorage.getItem('xc_token') || '';
      const r = await fetch('/api/crypto1279/e2ee/keys', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ pubkey: b64(spki) }) }).then(x => x.json());
      return { ok: !!r.ok, fingerprint: r.fingerprint || '', keyPair: kp };
    } catch { return { ok: false, unsupported: true }; } // 静默降级：不支持不阻断聊天
  }
  window.__crypto1279api = { sha256hex, signedFetch, e2eeEnable };
})();
