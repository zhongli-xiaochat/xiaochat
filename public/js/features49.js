/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (25) 定位许可制前端：资格门（发位置）+ 安全定位（用户 opt-in，默认关）+ 本人定位历史。
   红线：安全定位只在用户本人打开开关且浏览器授予定位权限后，才在登录/大额支付两个安全时刻记录一次；
   管理员开通的只是「资格」，资格开了也不等于在采集——开关在用户自己手里，随时可关。 */
(function () {
  const BIG_PAY_CENTS = 100000; // 大额支付阈值：¥1000
  let state25 = null;

  async function refreshLocState25() {
    try {
      const d = await api('/api/location/my-state');
      if (d && d.ok) { state25 = d; window.__locState25 = d; paintLocGate25(); }
    } catch {}
    return state25;
  }
  window.refreshLocState25 = refreshLocState25;

  function paintLocGate25() {
    const btn = $('btnLocation');
    if (btn && state25) {
      btn.style.opacity = state25.can_chat ? '' : '0.4';
      btn.title = state25.can_chat ? '发送位置' : (state25.perm === 2 ? '定位权限已被管理员禁用' : '未开通定位权限');
    }
    const sw = $('setSecLoc25');
    if (sw && state25) {
      sw.checked = !!state25.sec_on;
      const hint = $('secLocHint25');
      if (!state25.global_on) { sw.disabled = true; if (hint) hint.textContent = '定位功能已被管理员全局关闭'; }
      else if (state25.perm === 2) { sw.disabled = true; if (hint) hint.textContent = '你的定位权限已被管理员禁用，安全定位不可用'; }
      else if (state25.perm !== 1) { sw.disabled = true; if (hint) hint.textContent = '未开通定位权限：请联系管理员为你开通后，才能使用聊天发位置与安全定位'; }
      else { sw.disabled = false; if (hint) hint.textContent = '仅在你开启后、仅在登录与大额支付时记录一次位置，用于账号安全风控；默认关闭，随时可关'; }
    }
  }

  /* 发位置资格门：document 捕获阶段拦截，先于 features26 的按钮 handler 执行 */
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('#btnLocation');
    if (!b) return;
    if (state25 && !state25.can_chat) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      toast(state25.perm === 2 ? '你的定位权限已被管理员禁用' : (!state25.global_on ? '定位功能已被管理员全局关闭' : '未开通定位权限，请联系管理员开通'));
    }
  }, true);

  /* ---------- 安全定位上报（仅双开关齐备时才会真正发出） ---------- */
  function geoOnce25() {
    return new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(new Error('浏览器不支持定位'));
      navigator.geolocation.getCurrentPosition(
        p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }),
        () => rej(new Error('未授予定位权限')),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
    });
  }
  async function reportSecurityLocation25(source) {
    try {
      const st = state25 || await refreshLocState25();
      if (!st || !st.can_security) return false;
      const work = (async () => {
        const p = await geoOnce25();
        let address = '', city = '';
        try { const r = await api(`/api/f26/geocode/reverse?lat=${p.lat}&lng=${p.lng}`); address = r.address || ''; city = r.city || ''; } catch {}
        await api('/api/location/upload-auto', { method: 'POST', body: { lat: p.lat, lng: p.lng, address, city, source } });
        return true;
      })();
      // 最多等 6 秒，绝不拖住登录/支付主流程
      return await Promise.race([work, new Promise(r => setTimeout(() => r(false), 6000))]);
    } catch { return false; }
  }
  window.reportSecurityLocation25 = reportSecurityLocation25;

  /* 登录成功后记录一次（每页会话一次） */
  if (typeof window.enterApp === 'function' && !window.__loc25EnterWrapped) {
    window.__loc25EnterWrapped = true;
    const _enterApp25 = window.enterApp;
    window.enterApp = async function (...args) {
      const r = await _enterApp25.apply(this, args);
      try {
        if (!sessionStorage.getItem('xc_loc25_login')) {
          sessionStorage.setItem('xc_loc25_login', '1');
          refreshLocState25().then(() => reportSecurityLocation25('security_login'));
        } else refreshLocState25();
      } catch {}
      return r;
    };
  }

  /* 大额支付确认前记录一次：包住全局 api()，只钩转账与扫码支付两个入口，超时不阻塞付款 */
  if (typeof window.api === 'function' && !window.__loc25ApiWrapped) {
    window.__loc25ApiWrapped = true;
    const _api25 = window.api;
    window.api = async function (path, opts = {}) {
      try {
        const p = String(path || '');
        const amt = opts && opts.body && Number(opts.body.amount_cents);
        if ((p === '/api/wallet/transfer' || p === '/api/qrcode/pay-submit') && Number.isFinite(amt) && amt >= BIG_PAY_CENTS) {
          await reportSecurityLocation25('security_pay');
        }
      } catch {}
      return _api25.apply(this, arguments);
    };
  }

  /* ---------- 设置页接线 ---------- */
  function consentModal25() {
    return new Promise(resolve => {
      openModal(`<h3>开启安全定位</h3>
        <div style="font-size:13.5px; line-height:1.8; color:var(--text);">
          开启后，小聊仅会在<b>你登录成功时</b>和<b>大额支付确认前</b>记录一次你的位置，用于账号安全风控（识别异地登录与异常支付）。<br>
          · 位置只在你开启后才记录，关闭立即停止；<br>
          · 需要浏览器授予定位权限，没授权就不会记录；<br>
          · 你可以在「我的定位历史」里随时查看并一键清空全部记录。
        </div>
        <div class="m-row"><button class="ghost" id="locConsentNo25" type="button">取消</button><button class="primary" id="locConsentYes25" type="button">同意并开启</button></div>`);
      $('locConsentNo25').onclick = () => { closeModal(); resolve(false); };
      $('locConsentYes25').onclick = () => { closeModal(); resolve(true); };
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    refreshLocState25();
    const sw = $('setSecLoc25');
    if (sw) sw.onchange = async () => {
      if (sw.checked) {
        const ok = await consentModal25();
        if (!ok) { sw.checked = false; return; }
        try {
          const d = await api('/api/privacy/set-auto-location', { method: 'POST', body: { on: true } });
          state25 = d.state || state25; window.__locState25 = state25; paintLocGate25();
          toast('安全定位已开启（仅登录与大额支付时记录）');
          reportSecurityLocation25('security_login');
        } catch (e) { sw.checked = false; toast(uiErrText38(e)); }
      } else {
        try {
          const d = await api('/api/privacy/set-auto-location', { method: 'POST', body: { on: false } });
          state25 = d.state || state25; window.__locState25 = state25; paintLocGate25();
          toast('安全定位已关闭，立即停止记录');
        } catch (e) { sw.checked = true; toast(uiErrText38(e)); }
      }
    };
    const hb = $('btnLocHistory25');
    if (hb) hb.onclick = async () => {
      try {
        const d = await api('/api/location/history');
        const list = (d && d.list) || [];
        openModal(`<h3>我的定位历史</h3>
          <div class="b-meta" style="margin-bottom:8px;">共 ${list.length} 条 · 只有你本人能看这里；管理员只能在后台看到你主动分享与安全时刻的记录</div>
          ${list.map(r => `<div class="board-item"><div><b>${esc(r.source_label || r.source)}</b> · ${esc(r.city || '')}</div><div class="b-meta">${esc(r.address || (r.lat + ', ' + r.lng))}<br>${new Date(r.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无记录</div>'}
          <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
      } catch (e) { toast(uiErrText38(e)); }
    };
    const cb = $('btnLocClear25');
    if (cb) cb.onclick = async () => {
      if (!await uiConfirm('确定清空你的全部定位历史吗？（聊天分享与安全定位记录都会删除，不可恢复）')) return;
      try { const d = await api('/api/location/history', { method: 'DELETE' }); toast('已清空 ' + d.deleted + ' 条定位记录'); }
      catch (e) { toast(uiErrText38(e)); }
    };
    // 设置页每次打开时刷新一次状态（MutationObserver 盯 pageSettings 显隐）
    const ps = $('pageSettings');
    if (ps && window.MutationObserver) {
      let wasHidden = ps.classList.contains('hidden');
      new MutationObserver(() => {
        const h = ps.classList.contains('hidden');
        if (wasHidden && !h) refreshLocState25();
        wasHidden = h;
      }).observe(ps, { attributes: true, attributeFilter: ['class'] });
    }
  });
})();
