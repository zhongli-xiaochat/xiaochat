/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.11.3) 指纹功能：指纹登录 / 指纹支付 / 指纹核验。
 * 口径：指纹原始数据不离开设备。本机 Keystore EC 私钥绑定生物识别签名，
 * 服务端存公钥验签（见 src/routes/face.js 指纹段），前端伪造无效。
 * 入口：人脸设置页「指纹」卡片（开关组）、登录页「指纹登录」、支付盘「指纹支付」页签。 */
(function () {
  'use strict';
  const bridge = () => window.XCBridge || window.AndroidBridge || null;
  const $68 = id => document.getElementById(id);
  let cbSeq = 0;
  function bridgeCall(method, args) {
    return new Promise(resolve => {
      const b = bridge();
      if (!b || typeof b[method] !== 'function') return resolve('unavailable');
      const name = '__xcFpCb' + (++cbSeq);
      const timer = setTimeout(() => { try { delete window[name]; } catch {} resolve('fail'); }, 60000);
      window[name] = r => { clearTimeout(timer); try { delete window[name]; } catch {} resolve(String(r == null ? '' : r)); };
      try { b[method](...(args || []), name); }
      catch { clearTimeout(timer); resolve('unavailable'); }
    });
  }
  function fpStatus() {
    const b = bridge();
    if (!b || typeof b.biometricStatus !== 'function') return 'unavailable';
    try { return b.biometricStatus(); } catch { return 'unavailable'; }
  }
  function fpKeyExists() {
    const b = bridge();
    if (!b || typeof b.biometricKeyExists !== 'function') return false;
    try { return b.biometricKeyExists() === '1'; } catch { return false; }
  }
  const ERR_TXT = {
    cancel: '已取消指纹验证',
    fail: '指纹验证未通过，可重试或改用密码',
    unavailable: '这台设备不支持指纹，或指纹暂不可用',
    no_enrolled: '手机还没录入指纹，请先到系统设置里录入指纹',
    key_invalid: '指纹已变更，旧授权失效，请重新开通指纹',
  };
  async function signNonce(nonce) {
    const dataB64 = btoa(unescape(encodeURIComponent(nonce)));
    const sig = await bridgeCall('biometricSign', [dataB64]);
    if (ERR_TXT[sig]) throw new Error(ERR_TXT[sig]);
    return sig;
  }

  /* ---------- 开通 / 设置卡片（注入人脸设置页） ---------- */
  async function enrollFingerprint() {
    const st = fpStatus();
    if (st !== 'available') { toast(ERR_TXT[st] || ERR_TXT.unavailable); return false; }
    const pw = await pinPadAsk({ title: '开通指纹', sub: '先验证一次支付密码，再验证指纹绑定本机' });
    if (!pw) return false;
    const pub = await bridgeCall('biometricKeyGen', []);
    if (ERR_TXT[pub] || !pub || pub.length < 40) { toast(ERR_TXT[pub] || '指纹开通失败，请重试'); return false; }
    try {
      await api('/api/face/fingerprint/enroll', { method: 'POST', body: { public_key: pub, pay_password: pw } });
      window.__fpPayEnabled68 = true;
      toast('指纹已开通：可用于登录、支付与敏感操作核验');
      return true;
    } catch (e) { toast(e.message || '指纹开通失败'); return false; }
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  async function renderFpCard(body) {
    if (!body || $68('fpCard68')) return;
    const card = document.createElement('div');
    card.className = 'f52-card'; card.id = 'fpCard68';
    body.appendChild(card);
    const st = fpStatus();
    let s = null;
    try { s = await api('/api/face/fingerprint/status'); } catch {}
    const enrolled = !!(s && s.enrolled && fpKeyExists());
    window.__fpPayEnabled68 = !!(s && s.enrolled && s.enable_pay);
    if (st === 'unavailable') {
      card.innerHTML = '<div class="f52-row"><div class="t">指纹<div class="d">这台设备不支持指纹或当前在网页端，指纹登录/支付不可用</div></div></div>';
      return;
    }
    if (st === 'no_enrolled') {
      card.innerHTML = '<div class="f52-row"><div class="t">指纹<div class="d">手机还没录入指纹，请先到系统设置里录入，再回来开通</div></div></div>';
      return;
    }
    if (!enrolled) {
      card.innerHTML = '<div class="f52-row"><div class="t">指纹<div class="d">开通后可指纹登录、指纹支付、敏感操作指纹核验。指纹信息只在本机校验，不上传</div></div></div>' +
        '<button class="f52-btn" id="fpEnroll68" type="button">开通指纹</button>';
      $68('fpEnroll68').onclick = async () => { if (await enrollFingerprint()) { card.remove(); renderFpCard(body); } };
      return;
    }
    const sw = (key, on) => `<label class="f52-sw"><input type="checkbox" data-fp68sw="${key}" ${on ? 'checked' : ''}><i></i></label>`;
    card.innerHTML =
      '<div class="f52-row"><div class="t">指纹登录<div class="d">登录页可直接指纹进入</div></div>' + sw('enable_login', s.enable_login) + '</div>' +
      '<div class="f52-row"><div class="t">指纹支付<div class="d">支付时可选用指纹代替支付密码</div></div>' + sw('enable_pay', s.enable_pay) + '</div>' +
      '<div class="f52-row"><div class="t">敏感操作指纹核验<div class="d">敏感操作前可用指纹核验</div></div>' + sw('enable_guard', s.enable_guard) + '</div>' +
      '<button class="f52-btn ghost f52-danger" id="fpDelete68" type="button">关闭并删除指纹授权</button>';
    card.querySelectorAll('[data-fp68sw]').forEach(el => {
      el.onchange = async () => {
        const body2 = {}; body2[el.dataset.fp68sw] = el.checked;
        try {
          const r = await api('/api/face/fingerprint/settings', { method: 'POST', body: body2 });
          window.__fpPayEnabled68 = !!r.enable_pay;
          toast('已保存');
        } catch (e) { el.checked = !el.checked; toast(e.message || '保存失败'); }
      };
    });
    $68('fpDelete68').onclick = async () => {
      const ok = await uiConfirm('删除指纹授权？删除后指纹登录、指纹支付立即失效，需要时可重新开通。');
      if (!ok) return;
      try { await api('/api/face/fingerprint/delete', { method: 'POST', body: {} }); } catch {}
      await bridgeCall('biometricKeyDelete', []);
      window.__fpPayEnabled68 = false;
      toast('指纹授权已删除');
      card.remove(); renderFpCard(body);
    };
  }
  /* 人脸设置页每次渲染后注入指纹卡（观察 body 子节点变化，防重复注入） */
  const mo = new MutationObserver(() => {
    const body = $68('f52Body');
    if (body && body.children.length && !$68('fpCard68')) renderFpCard(body);
  });
  function armObserver() { if (document.body) mo.observe(document.body, { childList: true, subtree: true }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armObserver);
  else armObserver();

  /* ---------- 指纹登录（登录页入口） ---------- */
  async function fingerprintLogin() {
    const account = (($68('authAccount') || {}).value || '').trim();
    if (!account) { toast('请先填写账号'); const a = $68('authAccount'); if (a) a.focus(); return; }
    if (fpStatus() !== 'available') { toast(ERR_TXT[fpStatus()] || ERR_TXT.unavailable); return; }
    try {
      const ch = await rawPost68('/api/face/fingerprint/login-challenge', { account });
      const sig = await signNonce(ch.nonce);
      const d = await rawPost68('/api/face/fingerprint/login', { account, challenge_id: ch.challenge_id, signature: sig });
      const tk = d.token || (d.data && d.data.token);
      if (!tk) throw new Error('指纹登录失败，请用密码登录');
      toast('指纹登录成功');
      if (window.__xcFinishLogin) await window.__xcFinishLogin(d);
    } catch (e) { toast(e.message || '指纹登录失败，请用密码登录'); }
  }
  async function rawPost68(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.msg || '请求失败');
    return j.data && typeof j.data === 'object' && !j.token ? j.data : j;
  }
  function injectAuth68() {
    const view = $68('authView'); if (!view) return;
    const links = view.querySelector('.auth-links48');
    if (links && !$68('lnkFpLogin68')) {
      const dot = document.createElement('span'); dot.className = 'auth-dot'; dot.textContent = '·';
      const a = document.createElement('a'); a.id = 'lnkFpLogin68'; a.href = 'javascript:void 0'; a.textContent = '指纹登录';
      links.appendChild(dot); links.appendChild(a);
      a.onclick = fingerprintLogin;
    }
  }
  const moAuth = new MutationObserver(injectAuth68);
  function armAuth() { injectAuth68(); if (document.body) moAuth.observe(document.body, { childList: true, subtree: true }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armAuth);
  else armAuth();

  /* ---------- 指纹支付（供支付盘调用，proof 与扫脸同口径） ---------- */
  window.fingerprintPay68 = async function () {
    const ch = await api('/api/face/fingerprint/challenge', { method: 'POST', body: { purpose: 'fp_pay' } });
    const sig = await signNonce(ch.nonce);
    const r = await api('/api/face/fingerprint/authorize', { method: 'POST', body: { challenge_id: ch.challenge_id, signature: sig } });
    if (!r || !r.proof) throw new Error('指纹核验未通过');
    return r.proof;
  };
  /* 敏感操作指纹核验（与人脸核验并列，返回 guard ticket） */
  window.fingerprintGuard68 = async function () {
    const ch = await api('/api/face/fingerprint/challenge', { method: 'POST', body: { purpose: 'fp_guard' } });
    const sig = await signNonce(ch.nonce);
    const r = await api('/api/face/fingerprint/guard-verify', { method: 'POST', body: { challenge_id: ch.challenge_id, signature: sig } });
    return r && r.ticket;
  };
  /* 启动时同步指纹支付开关状态（支付盘据此显示页签） */
  (async () => {
    try {
      if (!localStorage.getItem('xc_token')) return;
      const s = await api('/api/face/fingerprint/status');
      window.__fpPayEnabled68 = !!(s && s.enrolled && s.enable_pay && fpKeyExists());
    } catch {}
  })();
})();
