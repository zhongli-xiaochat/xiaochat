/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* fix182 后台全局 $/esc 兜底：admin 子模块（ops/backup/mascot 等）裸用 $('id')，
   admin.js 的 const $ 只在它加载后才是词法全局，子模块抢先/独立加载即崩。先挂兜底。 */
if (typeof window.$ !== 'function') window.$ = function (sel, root) {
  if (!sel || typeof sel !== 'string') return sel || null;
  var r = root || document;
  if (/^[#.\[]/.test(sel) || /[\s>:+~]/.test(sel)) return r.querySelector(sel);
  return r.getElementById ? (r.getElementById(sel) || r.querySelector('#' + sel)) : r.querySelector('#' + sel);
};
if (typeof window.$id !== 'function') window.$id = function (id) { return document.getElementById(id); };
if (typeof window.esc !== 'function') window.esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
};
/* v1.23.21 后台内联脚本外置（CSP script-src-elem 收紧） */
(function () {
  var has = false;
  try { has = !!(localStorage.getItem('xc_admin_token') || localStorage.getItem('xc_admin_session_hint')); } catch (e) {}
  document.documentElement.dataset.xcBoot = has ? 'app' : 'auth';
  window.__xcBootTokenState = has ? 'present' : 'none';
  window.__xcBootLog = [{ e: 'boot:' + document.documentElement.dataset.xcBoot, at: 0 }];
  var done = false;
  window.__xcBootDone = function (state) {
    document.documentElement.dataset.xcBoot = state === 'app' ? 'app' : 'auth';
    var auth = document.getElementById('loginView'), app = document.getElementById('adminView');
    if (state === 'app') { if (auth) auth.classList.add('hidden'); if (app) app.classList.remove('hidden'); }
    else { if (app) app.classList.add('hidden'); if (auth) auth.classList.remove('hidden'); }
    if (done) return; done = true;
    try { if (window.XCBridge && XCBridge.appReady) XCBridge.appReady(state); } catch (e) {}
  };
  if (window.XCBridge && XCBridge.appReady) window.__xcBootDone(has ? 'app' : 'auth');
  else document.addEventListener('DOMContentLoaded', function () { window.__xcBootDone(has ? 'app' : 'auth'); });
})();
document.addEventListener('DOMContentLoaded',function(){if(window.XCPerm)XCPerm.runGate({admin:true});});
window.__xcOpenAdminTab=function(tab){try{if(typeof switchTab==='function'&&tab){switchTab(String(tab));return true;}}catch(e){}return false;};
/* v1.23.21 Trusted Types default 策略：innerHTML 赋值前剥离 script/iframe/object/embed
   与 javascript: 链接（存储型 XSS 纵深防御）；业务 onclick 属性保留待事件委托改造。 */
try {
  if (window.trustedTypes && trustedTypes.createPolicy && !trustedTypes.defaultPolicy) {
    trustedTypes.createPolicy('default', {
      createHTML: function (s) {
        return String(s)
          .replace(/<\s*(script|iframe|object|embed|form|base|meta|link)\b[^>]*>/gi, '')
          .replace(/<\s*\/\s*(script|iframe|object|embed|form)\s*>/gi, '')
          .replace(/(href|src|xlink:href)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
      },
      createScript: function (s) { return s; },
      createScriptURL: function (s) { return s; }
    });
  }
} catch (e) {}
