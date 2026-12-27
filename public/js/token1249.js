/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.19 令牌存储架构（报告唯一真实问题整改）
 * 网页版：access token 只存内存（本闭包），refresh token 只在服务端种的
 * HttpOnly+Secure+SameSite=Strict cookie 里，JS 读不到；刷新页面用 cookie 换新 access。
 * 实现方式：拦截 localStorage 对令牌键的读写，存量代码 localStorage.getItem('xc_token')
 * 读到的是内存值、setItem 只进内存不落盘——全站几十处调用点无需逐个改，也不会漏。
 * xc_refresh 的 setItem 直接丢弃（cookie 已持有）、getItem 恒 null。
 * xc_accounts 多账号列表落盘前剥掉 token/refreshToken 字段（网页版切号需重新登录，
 * 不再把令牌明文存浏览器；APK 内保持原口径，本地备份不掉登录）。
 * APK（appassets 原生源）：不拦截，沿用本地存储 + 原生 Keystore 备份。
 * 存量迁移：旧 localStorage 里的令牌启动即移入内存并删除落盘副本；
 * 旧 refresh 一次性调 /api/auth/refresh 轮换成 cookie 后丢弃。
 * 非敏感 hint 键只表示「可能有会话」，供首帧决定骨架/游客页，不含任何凭证。 */
(function () {
  'use strict';
  if (window.XCTokenVault) return;
  var native = location.hostname === 'appassets.androidplatform.net' || !!window.XCBridge || !!window.AndroidBridge || !!(window.__XC_VERSION__&&window.__XC_VERSION__.inApp); /* v1.23.42 APK多账号令牌本机保存一键切换 */
  var mem = { xc_token: '', xc_admin_token: '' };
  var HINT = { xc_token: 'xc_session_hint', xc_admin_token: 'xc_admin_session_hint' };
  var proto = window.Storage && window.Storage.prototype;
  var rawGet = proto && proto.getItem, rawSet = proto && proto.setItem, rawRemove = proto && proto.removeItem;
  function lsGet(k) { try { return rawGet.call(window.localStorage, k); } catch (e) { return null; } }
  function lsSet(k, v) { try { rawSet.call(window.localStorage, k, v); } catch (e) {} }
  function lsRemove(k) { try { rawRemove.call(window.localStorage, k); } catch (e) {} }
  function sanitizeAccounts(v) {
    try {
      var list = JSON.parse(v || '[]');
      if (!Array.isArray(list)) return '[]';
      return JSON.stringify(list.map(function (a) {
        if (!a || typeof a !== 'object') return a;
        var o = {}; Object.keys(a).forEach(function (k) { if (k !== 'token' && k !== 'refreshToken') o[k] = a[k]; });
        return o;
      }));
    } catch (e) { return '[]'; }
  }
  if (!native && proto && !proto.__xcVault1249) {
    /* 存量迁移：令牌移入内存、落盘副本删除 */
    ['xc_token', 'xc_admin_token'].forEach(function (k) {
      var old = lsGet(k);
      if (old) { mem[k] = old; lsSet(HINT[k], '1'); }
      lsRemove(k);
    });
    var oldRefresh = lsGet('xc_refresh');
    lsRemove('xc_refresh');
    if (oldRefresh) {
      lsSet(HINT.xc_token, '1');
      /* 一次性轮换：服务端种 HttpOnly cookie，旧 refresh 随即作废丢弃 */
      try {
        fetch('/api/auth/refresh', { method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: oldRefresh }) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (d) { if (d && d.token && !mem.xc_token) mem.xc_token = d.token; })
          .catch(function () {});
      } catch (e) {}
    }
    var oldAccounts = lsGet('xc_accounts');
    if (oldAccounts) lsSet('xc_accounts', sanitizeAccounts(oldAccounts));

    proto.getItem = function (k) {
      k = String(k);
      if (this === window.localStorage) {
        if (k === 'xc_token' || k === 'xc_admin_token') return mem[k] || null;
        if (k === 'xc_refresh') return null; /* refresh 只在 HttpOnly cookie，JS 不可见 */
      }
      return rawGet.apply(this, arguments);
    };
    proto.setItem = function (k, v) {
      k = String(k);
      if (this === window.localStorage) {
        if (k === 'xc_token' || k === 'xc_admin_token') {
          mem[k] = String(v || '');
          if (mem[k]) lsSet(HINT[k], '1'); else lsRemove(HINT[k]);
          lsRemove(k); /* 永不落盘 */
          return;
        }
        if (k === 'xc_refresh') { if (v) lsSet(HINT.xc_token, '1'); lsRemove(k); return; }
        if (k === 'xc_accounts') return rawSet.call(this, k, sanitizeAccounts(String(v || '[]')));
      }
      return rawSet.apply(this, arguments);
    };
    proto.removeItem = function (k) {
      k = String(k);
      if (this === window.localStorage) {
        if (k === 'xc_token' || k === 'xc_admin_token') { mem[k] = ''; lsRemove(HINT[k]); lsRemove(k); return; }
        if (k === 'xc_refresh') { lsRemove(k); return; }
      }
      return rawRemove.apply(this, arguments);
    };
    proto.__xcVault1249 = true;
  }
  window.XCTokenVault = {
    native: native,
    get: function (k) { return native ? (lsGet(k) || '') : (mem[k] || ''); },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} },
    clear: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} },
    hasHint: function (admin) {
      try { return !!(mem[admin ? 'xc_admin_token' : 'xc_token'] || lsGet(admin ? HINT.xc_admin_token : HINT.xc_token)); }
      catch (e) { return false; }
    }
  };
})();
