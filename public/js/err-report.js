/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.5.0) 客户端错误上报 + 设备登记：全局异常捕获上报后台「错误日志中心」，
   登录态下登记设备指纹到「设备风控台账」。同错 1 分钟只报一次，不打扰用户。 */
(function () {
  'use strict';
  var seen = {};
  function meta() {
    var v = window.__XC_VERSION__ || {};
    var ua = navigator.userAgent || '';
    var model = '';
    var m = ua.match(/;\s*([^;)]+)\s+Build\//) || ua.match(/\((?:Linux; Android [^;]+;\s*)([^;)]+)\)/);
    if (m) model = m[1].trim();
    else if (/iPhone/.test(ua)) model = 'iPhone';
    else if (/iPad/.test(ua)) model = 'iPad';
    var os = (ua.match(/Android ([\d.]+)/) || ua.match(/OS ([\d_]+)/) || [])[1] || '';
    return {
      platform: v.inApp ? 'android' : (/Android/i.test(ua) ? 'android' : /iPhone|iPad/i.test(ua) ? 'ios' : 'web'),
      app_version: v.name || 'web',
      device_model: model,
      os_version: String(os).replace(/_/g, '.'),
      page: location.pathname + location.hash.slice(0, 60),
    };
  }
  function report(type, message, stack) {
    try {
      message = String(message || '').slice(0, 500);
      if (!message) return;
      var key = type + '|' + message;
      var t = Date.now();
      if (seen[key] && t - seen[key] < 60000) return;
      seen[key] = t;
      var body = JSON.stringify(Object.assign(meta(), {
        error_type: type, message: message, stack: String(stack || '').slice(0, 4000),
      }));
      var tok = '';
      try { tok = localStorage.getItem('xc_token') || ''; } catch (e) {}
      fetch('/api/client-errors', {
        method: 'POST', keepalive: true,
        headers: Object.assign({ 'Content-Type': 'application/json' }, tok ? { Authorization: 'Bearer ' + tok } : {}),
        body: body,
      }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    report('error', e.message || '未知错误', e.error && e.error.stack);
  });
  /* v1.23.41 前端错误去重：同指纹只报一次，防99条重复 */ var __seen1272={}; var __origReport=report; report=function(t,m,st){var k=t+'|'+String(m).slice(0,120);if(__seen1272[k])return;__seen1272[k]=1;return __origReport(t,m,st);};
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    report('unhandledrejection', (r && r.message) || String(r || '未处理异常'), r && r.stack);
  });
  window.__xcReportError = report;

  /* 设备指纹登记（登录后一次）：UA+屏幕+时区+语言+硬件并发哈希，不采集敏感标识 */
  function deviceFp() {
    var raw = [navigator.userAgent, screen.width + 'x' + screen.height, screen.colorDepth,
      Intl.DateTimeFormat().resolvedOptions().timeZone || '', navigator.language || '',
      navigator.hardwareConcurrency || '', navigator.platform || ''].join('|');
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < raw.length; i++) {
      h1 = Math.imul(h1 ^ raw.charCodeAt(i), 0x01000193);
      h2 = Math.imul(h2 ^ raw.charCodeAt(raw.length - 1 - i), 0x85ebca6b);
    }
    return 'fp' + (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16);
  }
  window.__xcDeviceFp = deviceFp;
  function reportDevice() {
    try {
      var tok = localStorage.getItem('xc_token') || '';
      if (!tok) return;
      var flags = [];
      if (navigator.webdriver) flags.push('疑似自动化环境');
      fetch('/api/device/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
        body: JSON.stringify(Object.assign(meta(), { device_fp: deviceFp(), flags: flags.join(',') })),
      }).catch(function () {});
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(reportDevice, 3000); });
  else setTimeout(reportDevice, 3000);
})();
