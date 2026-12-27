/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.13.0 前端（独立文件，父级在 index.html 挂载 v113.css + 本文件）
 * 1) 人脸四姿态录入 v113FaceEnroll4：隐私告知 → 正面/抬头/左转/右转，
 *    本地质量校验（亮度/清晰度/人脸完整度）+ 静默活体（微动检测），
 *    本地裁剪压缩后 POST /api/v113/face/photos，成功清本地临时图。
 * 2) 设备/IP/定位上报 v113ReportDevice：登录/注册后自动（轮询 token 变化，
 *    不侵入 app.js），首次上报先弹隐私告知；POST /api/v113/device/report。
 *    公网 IP 由服务端从请求头取，前端不调第三方查 IP。
 * 3) 加速引擎四档：注入现有加速面板，拉 /api/v113/accel/config 热生效，
 *    档位映射到 accel-engine 现有开关（__xcAccel.setSettings）。
 * 4) 保活状态检测页 v113KeepaliveStatus：入口注入设置详情页。
 * 5) 30 秒冷却前端提示：拦截 fetch 响应（429 / 冷却文案）显示倒计时。
 * 风格：线条 SVG 图标、无 emoji、小白文案、跟随主题变量（见 v113.css）。
 * ============================================================ */
(function () {
  'use strict';
  if (window.__v113) return;

  /* ---------- 基础工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function toast2(msg) {
    if (typeof window.toast === 'function') { window.toast(msg); return; }
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);background:rgba(20,22,28,.92);color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:99999;max-width:86vw;text-align:center;';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600);
  }
  function token() {
    try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; }
  }
  function uid() {
    try {
      var me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null');
      if (me && me.id) return String(me.id);
    } catch (e) {}
    return 'anon';
  }
  /* 优先走 app.js 的 api()（带令牌刷新/超时）；没有时用 fetch 兜底 */
  function apiCall(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts);
    var headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.msg || d.message || '请求失败'); e.code = d.code; e.status = r.status; e.data = d; throw e; }
        return d;
      });
    });
  }
  function bridge() { return window.XCBridge || window.AndroidBridge || window.XiaoChatNative || null; }
  function inApp() {
    return location.hostname === 'appassets.androidplatform.net' || !!bridge()
      || !!((window.__XC_VERSION__ && window.__XC_VERSION__.inApp));
  }
  /* 原生桥方法名未定版处：按候选名逐个试，拿到就用；都没有返回 undefined（标未知，不编数） */
  function bridgeTry(names, arg) {
    var b = bridge(); if (!b) return undefined;
    for (var i = 0; i < names.length; i++) {
      if (typeof b[names[i]] === 'function') {
        try {
          var v = arg === undefined ? b[names[i]]() : b[names[i]](arg);
          if (v !== undefined && v !== null && v !== '') return v;
        } catch (e) {}
      }
    }
    return undefined;
  }
  function parseMaybeJson(v) {
    if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return v; } }
    return v;
  }
  function permStatus(key) {
    var b = bridge();
    if (b && typeof b.permStatus === 'function') {
      try { return b.permStatus(key) || 'unknown'; } catch (e) { return 'unknown'; }
    }
    return null; /* 无桥（网页版） */
  }

  /* 线条 SVG 图标（stroke=currentColor，跟随主题） */
  var ICONS = {
    face: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 10h.01M15.5 10h.01"/><path d="M8.8 15.2a4.4 4.4 0 0 0 6.4 0"/>',
    up: '<circle cx="12" cy="13.5" r="6.5"/><path d="M12 2.5v4M9.5 4.5 12 2l2.5 2.5"/>',
    left: '<circle cx="13.5" cy="12" r="6.5"/><path d="M2.5 12h4M4.5 9.5 2 12l2.5 2.5"/>',
    right: '<circle cx="10.5" cy="12" r="6.5"/><path d="M21.5 12h-4M19.5 9.5 22 12l-2.5 2.5"/>',
    shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
    bolt: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>',
    leaf: '<path d="M5 19C5 10 12 4 20 4c0 8-5 15-13 15"/><path d="M5 19c2-5 5-8 9-10"/>',
    gauge: '<path d="M4 14a8 8 0 1 1 16 0"/><path d="M12 14l4-4"/><path d="M3 18h18"/>',
    rocket: '<path d="M5 15c-1.5 1.2-2 5-2 5s3.8-.5 5-2"/><path d="M14 4c3-2 7-2 7-2s0 4-2 7l-7 7-5-5z"/><circle cx="15" cy="9" r="1.8"/>',
    bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
    layers: '<path d="M12 3 3 8l9 5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    battery: '<rect x="2.5" y="8" width="17" height="9" rx="2.5"/><path d="M22 11v3M6 11v3M10 11v3"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3v4h-4"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    check: '<path d="M4.5 12.5 10 18 19.5 6.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    wifi: '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10 10 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><path d="M12 19.5h.01"/>',
  };
  function icon(name, size) {
    size = size || 22;
    return '<span class="v113-ic"><svg viewBox="0 0 24 24" width="' + size + '" height="' + size
      + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + (ICONS[name] || ICONS.face) + '</svg></span>';
  }

  /* ---------- 5) 30 秒冷却前端提示 ---------- */
  var cooldownTimer = null;
  function v113Cooldown(seconds, msg) {
    seconds = Math.max(1, Math.round(seconds || 30));
    var el = $('v113Cooldown');
    if (!el) {
      el = document.createElement('div');
      el.id = 'v113Cooldown'; el.className = 'v113-cooldown';
      document.body.appendChild(el);
    }
    var left = seconds;
    function draw() {
      el.textContent = (msg || '操作太频繁') + '，请 ' + left + ' 秒后再试';
    }
    draw();
    clearInterval(cooldownTimer);
    cooldownTimer = setInterval(function () {
      left--;
      if (left <= 0) { clearInterval(cooldownTimer); el.remove(); return; }
      draw();
    }, 1000);
    return el;
  }
  function cooldownSecondsFrom(status, d) {
    /* (v1.14.2) 只认服务端明确的冷静期标记（cooldown:true + retry_after），
       普通 429（抽奖次数用完/上传上限/业务限额等）绝不套 30 秒倒计时——
       旧版把所有 429 都当冷静期，抽奖抽完被误锁 30 秒就是这个根因。
       冷静期只用于登录/注册/人脸/验证码/找回密码等高频失败场景，服务端都会带标记。 */
    if (!d || typeof d !== 'object') return 0;
    var sec = Number(d.retry_after || d.retryAfter || d.cooldown_seconds || d.cooldownSeconds || 0);
    var explicit = d.cooldown === true || sec > 0;
    if (!explicit) return 0;
    if (!sec) sec = 30;
    return Math.min(3600, Math.max(1, sec));
  }
  /* 轻量拦截：只看失败响应（>=400）的克隆体，不影响原请求链；
     perf111 已包装过 fetch 时本层套在外层，互不干扰。 */
  function wrapFetchCooldown() {
    if (!window.fetch || window.fetch.__v113Cooldown) return;
    var orig = window.fetch;
    var wrapped = function () {
      var p = orig.apply(this, arguments);
      try {
        p.then(function (r) {
          if (!r || r.status < 400) return;
          var ct = '';
          try { ct = r.headers.get('content-type') || ''; } catch (e) {}
          if (r.status !== 429 && ct.indexOf('json') < 0) return;
          r.clone().json().then(function (d) {
            var sec = cooldownSecondsFrom(r.status, d);
            if (sec) v113Cooldown(sec, (d && (d.msg || d.message)) || '');
          }).catch(function () { /* 解析不了就不弹倒计时，业务错误走各自提示 */ });
        }).catch(function () {});
      } catch (e) {}
      return p;
    };
    wrapped.__v113Cooldown = true;
    window.fetch = wrapped;
  }
  wrapFetchCooldown();
  /* 启动期 fetch 可能被原生桥代理替换，短时复查补挂（最多约 10 秒） */
  var fetchWrapTries = 0;
  var fetchWrapIv = setInterval(function () {
    wrapFetchCooldown();
    if (++fetchWrapTries > 20) clearInterval(fetchWrapIv);
  }, 500);

  /* ---------- 2) 设备 / IP / 定位上报 ---------- */
  function parseUA(ua) {
    var out = { brand: '未知', model: '未知', os: '未知', osVersion: '', browser: '' };
    var m;
    if (/Android/i.test(ua)) {
      out.os = 'Android';
      m = ua.match(/Android\s+([\d.]+)/i); if (m) out.osVersion = m[1];
      m = ua.match(/;\s*([^;)]+?)\s+Build\//i) || ua.match(/;\s*([^;)]+?)\s*\)/);
      if (m) out.model = m[1].trim();
    } else if (/iPhone|iPad|iPod/i.test(ua)) {
      out.os = 'iOS'; out.brand = 'Apple';
      out.model = /iPad/i.test(ua) ? 'iPad' : 'iPhone';
      m = ua.match(/OS\s+([\d_]+)/i); if (m) out.osVersion = m[1].replace(/_/g, '.');
    } else if (/Windows/i.test(ua)) { out.os = 'Windows'; out.model = 'PC'; }
    else if (/Macintosh/i.test(ua)) { out.os = 'macOS'; out.brand = 'Apple'; out.model = 'Mac'; }
    else if (/Linux/i.test(ua)) { out.os = 'Linux'; out.model = 'PC'; }
    var brands = [
      [/Xiaomi|Redmi|POCO|MI\s|M2\d|2[23]\d{3}/i, '小米'], [/HUAWEI|HONOR|HW-/i, '华为/荣耀'],
      [/OPPO|CPH|P[A-Z]{3}\d/i, 'OPPO'], [/vivo|V2\d{3}/i, 'vivo'],
      [/SM-|Samsung/i, '三星'], [/Pixel/i, 'Google'], [/OnePlus|ONEPLUS/i, '一加'],
      [/realme|RMX/i, '真我'], [/iQOO/i, 'iQOO'], [/Meizu|MEIZU/i, '魅族'],
      [/ZTE|nubia/i, '中兴/努比亚'], [/Lenovo|motorola|moto/i, '联想/摩托罗拉'],
    ];
    if (out.brand === '未知') {
      for (var i = 0; i < brands.length; i++) {
        if (brands[i][0].test(ua) || brands[i][0].test(out.model)) { out.brand = brands[i][1]; break; }
      }
    }
    m = ua.match(/(Chrome|CriOS)\/([\d.]+)/i);
    if (m) out.browser = 'Chrome ' + m[2];
    else if (/Safari/i.test(ua)) out.browser = 'Safari';
    return out;
  }
  function refreshRateEstimate() {
    return new Promise(function (resolve) {
      var stamps = [], done = false;
      function finish() {
        if (done) return; done = true;
        if (stamps.length < 8) return resolve(null);
        var diffs = [];
        for (var i = 1; i < stamps.length; i++) diffs.push(stamps[i] - stamps[i - 1]);
        diffs.sort(function (a, b) { return a - b; });
        var med = diffs[Math.floor(diffs.length / 2)];
        resolve(med > 0 ? Math.round(1000 / med) : null);
      }
      function frame(t) {
        stamps.push(t);
        if (stamps.length >= 32) return finish();
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
      setTimeout(finish, 900);
    });
  }
  function webglInfo() {
    try {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return {};
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        gpuVendor: ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '') : '',
        gpuRenderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '',
      };
    } catch (e) { return {}; }
  }
  function geolocate() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) return resolve({ status: 'unavailable' });
      var ask = function () {
        navigator.geolocation.getCurrentPosition(function (pos) {
          resolve({
            status: 'granted',
            latitude: pos.coords.latitude, longitude: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 0),
            altitude: pos.coords.altitude == null ? null : Math.round(pos.coords.altitude),
            at: pos.timestamp || Date.now(),
          });
        }, function (err) {
          resolve({ status: err && err.code === 1 ? 'denied' : err && err.code === 3 ? 'timeout' : 'unavailable' });
        }, { timeout: 6000, maximumAge: 60000, enableHighAccuracy: false });
      };
      /* 已明确拒绝过就不再弹窗打扰，直接标未授权 */
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function (st) {
          if (st.state === 'denied') resolve({ status: 'denied' });
          else ask();
        }).catch(ask);
      } else ask();
    });
  }
  function collectDevice(scene) {
    var ua = navigator.userAgent || '';
    var parsed = parseUA(ua);
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    var ver = window.__XC_VERSION__ || {};
    var bridgeInfo = parseMaybeJson(bridgeTry(['getDeviceInfo', 'deviceInfo', 'getDeviceProfile']));
    if (!bridgeInfo || typeof bridgeInfo !== 'object') bridgeInfo = {};
    var appInfo = parseMaybeJson(bridgeTry(['getAppInfo', 'appInfo']));
    if (!appInfo || typeof appInfo !== 'object') appInfo = {};
    var info = {
      scene: scene || 'manual',
      reportedAt: new Date().toISOString(),
      inApp: inApp(),
      userAgent: ua,
      brand: bridgeInfo.brand || parsed.brand,
      model: bridgeInfo.model || parsed.model,
      os: bridgeInfo.os || parsed.os,
      osVersion: bridgeInfo.osVersion || bridgeInfo.androidVersion || parsed.osVersion,
      browser: parsed.browser,
      platform: navigator.platform || '',
      cpuArch: bridgeInfo.cpuArch || bridgeInfo.abi || '',
      cpuCores: navigator.hardwareConcurrency || null,
      deviceMemoryGB: navigator.deviceMemory || null,
      screen: {
        width: screen.width, height: screen.height,
        availWidth: screen.availWidth, availHeight: screen.availHeight,
        dpr: window.devicePixelRatio || 1,
        colorDepth: screen.colorDepth || null,
        orientation: (screen.orientation && screen.orientation.type) || '',
        refreshRateHz: null, /* 异步估算后回填 */
      },
      touchPoints: navigator.maxTouchPoints || 0,
      language: navigator.language || '',
      languages: navigator.languages ? Array.prototype.slice.call(navigator.languages) : [],
      timezone: '',
      online: navigator.onLine !== false,
      network: conn ? {
        type: conn.type || '', effectiveType: conn.effectiveType || '',
        downlinkMbps: conn.downlink || null, rttMs: conn.rtt || null,
        saveData: !!conn.saveData,
      } : { type: '', effectiveType: '' },
      wifiSsid: bridgeInfo.wifiSsid || bridgeTry(['getWifiSSID', 'getWifiSsid', 'wifiSsid']) || '',
      androidId: bridgeInfo.androidId || bridgeTry(['getAndroidId', 'androidId']) || '',
      oaid: bridgeInfo.oaid || bridgeTry(['getOAID', 'getOaid', 'oaid']) || '',
      isEmulator: bridgeInfo.isEmulator != null ? !!bridgeInfo.isEmulator
        : (function () { var v = bridgeTry(['isEmulator']); return v === undefined ? null : (v === true || v === 'true' || v === 1); })(),
      isRooted: bridgeInfo.isRooted != null ? !!bridgeInfo.isRooted
        : (function () { var v = bridgeTry(['isRooted', 'isRoot']); return v === undefined ? null : (v === true || v === 'true' || v === 1); })(),
      sensors: {
        orientation: typeof window.DeviceOrientationEvent !== 'undefined',
        motion: typeof window.DeviceMotionEvent !== 'undefined',
        accelerometer: typeof window.Accelerometer !== 'undefined',
        gyroscope: typeof window.Gyroscope !== 'undefined',
        ambientLight: typeof window.AmbientLightSensor !== 'undefined',
        magnetometer: typeof window.Magnetometer !== 'undefined',
      },
      bluetooth: { supported: !!navigator.bluetooth, available: null },
      battery: { level: null, charging: null },
      storage: { quotaBytes: null, usageBytes: null },
      app: {
        versionName: appInfo.versionName || ver.name || '',
        versionCode: appInfo.versionCode || ver.code || 0,
        packageName: appInfo.packageName || bridgeInfo.packageName || bridgeTry(['getPackageName']) || '',
        installSource: appInfo.installSource || bridgeInfo.installSource || bridgeTry(['getInstallSource', 'installSource']) || '',
      },
      permissions: {
        notification: permStatus('notification')
          || (typeof Notification !== 'undefined' ? Notification.permission : 'unknown'),
        floatWindow: permStatus('float_window') || 'unknown',
        backgroundActivity: permStatus('background_activity') || 'unknown',
        location: permStatus('location') || 'unknown',
        batteryOptimizationIgnored: (function () {
          var v = bridgeTry(['isIgnoringBatteryOptimizations', 'isBatteryOptimizationIgnored']);
          return v === undefined ? null : (v === true || v === 'true' || v === 1);
        })(),
      },
      location: { status: 'pending' },
      ip: null, /* 公网 IP 由服务端取，前端不编造 */
    };
    try { info.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var gl = webglInfo();
    info.gpuVendor = gl.gpuVendor || ''; info.gpuRenderer = gl.gpuRenderer || '';
    if (!info.cpuArch && /arm64|aarch64/i.test(ua)) info.cpuArch = 'arm64';
    else if (!info.cpuArch && /arm/i.test(ua)) info.cpuArch = 'arm';
    else if (!info.cpuArch && /x86_64|Win64/i.test(ua)) info.cpuArch = 'x86_64';

    var jobs = [refreshRateEstimate().then(function (hz) { info.screen.refreshRateHz = hz; })];
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      jobs.push(navigator.userAgentData.getHighEntropyValues(
        ['model', 'platform', 'platformVersion', 'architecture', 'bitness', 'fullVersionList']
      ).then(function (h) {
        if (h.model) info.model = h.model;
        if (h.platform) info.os = h.platform;
        if (h.platformVersion) info.osVersion = h.platformVersion;
        if (h.architecture) info.cpuArch = h.architecture + (h.bitness ? ' (' + h.bitness + ' 位)' : '');
      }).catch(function () {}));
    }
    if (navigator.storage && navigator.storage.estimate) {
      jobs.push(navigator.storage.estimate().then(function (e) {
        info.storage.quotaBytes = e.quota || null;
        info.storage.usageBytes = e.usage || null;
      }).catch(function () {}));
    }
    if (navigator.getBattery) {
      jobs.push(navigator.getBattery().then(function (b) {
        info.battery.level = Math.round((b.level || 0) * 100);
        info.battery.charging = !!b.charging;
      }).catch(function () {}));
    }
    if (navigator.bluetooth && navigator.bluetooth.getAvailability) {
      jobs.push(navigator.bluetooth.getAvailability().then(function (v) {
        info.bluetooth.available = !!v;
      }).catch(function () {}));
    }
    jobs.push(geolocate().then(function (loc) { info.location = loc; }));
    return Promise.all(jobs).then(function () { return info; });
  }

  /* 通用底部弹窗：resolve(true)=同意/确认，resolve(false)=取消 */
  function sheetConfirm(titleHtml, bodyHtml, okText, cancelText) {
    return new Promise(function (resolve) {
      var mask = document.createElement('div');
      mask.className = 'v113-mask';
      mask.innerHTML = '<div class="v113-sheet"><h3>' + titleHtml + '</h3>' + bodyHtml
        + '<button type="button" class="v113-btn" data-v113-ok>' + esc(okText || '同意并继续') + '</button>'
        + '<button type="button" class="v113-btn ghost" data-v113-no>' + esc(cancelText || '暂不') + '</button></div>';
      document.body.appendChild(mask);
      function done(v) { mask.remove(); resolve(v); }
      mask.querySelector('[data-v113-ok]').onclick = function () { done(true); };
      mask.querySelector('[data-v113-no]').onclick = function () { done(false); };
      mask.addEventListener('click', function (e) { if (e.target === mask) done(false); });
    });
  }
  function waitNoModal(maxMs) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function check() {
        var m = $('modalMask');
        var busy = m && !m.classList.contains('hidden');
        if (!busy || Date.now() - t0 > (maxMs || 30000)) return resolve();
        setTimeout(check, 600);
      })();
    });
  }

  var PRIVACY_KEY = 'xc_v113_device_privacy_v1';
  function privacyState() {
    try {
      var v = localStorage.getItem(PRIVACY_KEY + '_' + uid()) || '';
      /* (v1.14.0) 已同意隐私政策+用户协议（含设备上报告知）视为已告知，
         不再二次弹设备隐私说明 */
      if (v !== 'ok' && localStorage.getItem('xc_v114_consent')) return 'ok';
      return v;
    } catch (e) { return ''; }
  }
  function setPrivacyState(v) {
    try { localStorage.setItem(PRIVACY_KEY + '_' + uid(), v); } catch (e) {}
  }
  function askDevicePrivacy() {
    return waitNoModal(30000).then(function () {
      return sheetConfirm(
        icon('shield', 22) + '设备与定位信息说明',
        '<p>为了保障账号安全（识别异常登录、找回账号），小聊会在你<b>登录或注册后</b>上报一次本机信息到服务器，包括：</p>'
        + '<p>手机型号与系统、屏幕与网络类型、App 版本、通知等权限状态，以及你授权时的<b>大致定位</b>（拒绝定位不影响使用，只会标记为未授权）。</p>'
        + '<p>这些信息只用于账号安全与问题排查，<b>不会出售给第三方</b>。你可以在「设置 → 设备管理」查看登录设备记录。</p>',
        '同意并上报', '暂不同意');
    });
  }
  var reporting = false;
  function v113ReportDevice(scene, opts) {
    opts = opts || {};
    if (!token()) return Promise.resolve({ skipped: 'no-token' });
    if (reporting && !opts.force) return Promise.resolve({ skipped: 'busy' });
    var consentP = Promise.resolve(true);
    var st = privacyState();
    if (st !== 'ok') {
      if (st === 'no' && !opts.force) return Promise.resolve({ skipped: 'declined' });
      consentP = askDevicePrivacy().then(function (ok) {
        setPrivacyState(ok ? 'ok' : 'no');
        return ok;
      });
    }
    reporting = true;
    return consentP.then(function (ok) {
      if (!ok) return { skipped: 'declined' };
      return collectDevice(scene || 'manual').then(function (info) {
        info.consent = true;
        info.consentVersion = 'v113-1';
        return apiCall('/api/v113/device/report', { method: 'POST', body: info })
          .then(function (r) {
            try { localStorage.setItem('xc_v113_device_last_' + uid(), String(Date.now())); } catch (e) {}
            return { ok: true, info: info, resp: r };
          });
      });
    }).catch(function (e) {
      return { ok: false, error: (e && e.message) || '上报失败' };
    }).then(function (r) { reporting = false; return r; });
  }
  /* 登录成功/注册后自动上报：轮询 token 变化（不侵入 app.js 登录逻辑）。
     首次见到 token（冷启动恢复登录）也上报一次；同账号 10 分钟内不重复。 */
  var lastSeenToken = null;
  function autoReportTick() {
    /* (v1.14.0) 静默上报统一走 v114（全量字段+本地队列退避补报），
       本模块不再重复上报；v114 未加载时保留旧逻辑兜底 */
    if (window.__v114 && typeof window.__v114.reportDevice === 'function') return;
    if (window.__xcV114GateActive) return;
    var t = token();
    if (t === lastSeenToken) return;
    var first = lastSeenToken === null;
    lastSeenToken = t;
    if (!t) return;
    var scene = window.__regLanding35 ? 'register' : first ? 'restore' : 'login';
    var last = 0;
    try { last = Number(localStorage.getItem('xc_v113_device_last_' + uid()) || 0); } catch (e) {}
    if (scene === 'restore' && Date.now() - last < 10 * 60 * 1000 && privacyState() === 'ok') return;
    setTimeout(function () { v113ReportDevice(scene); }, scene === 'register' ? 2500 : 1200);
  }
  setInterval(function () { if (!document.hidden) autoReportTick(); }, 1500);
  setTimeout(autoReportTick, 800);

  /* ---------- 3) 加速引擎四档 + 开关 ---------- */
  var TIERS = {
    eco: {
      name: '稳定省电', icon: 'leaf', desc: '少预取、省流量，老手机和弱网更稳',
      set: { prefetch: 0, localCache: 1, saveData: 1, smoothAnim: 1, autoClean: 1 }, imgPreload: 0,
    },
    balanced: {
      name: '均衡', icon: 'gauge', desc: '速度和耗电平衡，适合大多数人',
      set: { prefetch: 1, localCache: 1, saveData: 0, smoothAnim: 0, autoClean: 1 }, imgPreload: 0,
    },
    smooth: {
      name: '流畅优先', icon: 'bolt', desc: '减少动画特效，滑动切页更跟手',
      set: { prefetch: 1, localCache: 1, saveData: 0, smoothAnim: 1, autoClean: 1 }, imgPreload: 1,
    },
    performance: {
      name: '性能激进', icon: 'rocket', desc: '预取拉满、图片提前加载，费电费流量',
      set: { prefetch: 1, localCache: 1, saveData: 0, smoothAnim: 1, autoClean: 0 }, imgPreload: 1,
    },
  };
  var TIER_ORDER = ['eco', 'balanced', 'smooth', 'performance'];
  var accelState = { tier: 'balanced', imgPreload: 0, fromServer: false };
  function accelKey() { return 'xc_v113_accel_' + uid(); }
  function loadAccelLocal() {
    try {
      var v = JSON.parse(localStorage.getItem(accelKey()) || 'null');
      if (v && TIERS[v.tier]) { accelState.tier = v.tier; accelState.imgPreload = v.imgPreload ? 1 : 0; return true; }
    } catch (e) {}
    return false;
  }
  function saveAccelLocal() {
    try { localStorage.setItem(accelKey(), JSON.stringify({ tier: accelState.tier, imgPreload: accelState.imgPreload })); } catch (e) {}
  }
  var hasLocalAccel = loadAccelLocal();

  function applyImgPreload() {
    var saveData = window.__xcAccel && window.__xcAccel.settings.saveData;
    document.documentElement.classList.toggle('v113-save-data', !!saveData);
    var imgs = document.querySelectorAll('img');
    imgs.forEach(function (img) {
      if (saveData) { img.loading = 'lazy'; return; }
      if (accelState.imgPreload && img.loading === 'lazy') img.loading = 'eager';
    });
    if (accelState.imgPreload && !saveData && window.requestIdleCallback) {
      requestIdleCallback(function () {
        document.querySelectorAll('img[loading="lazy"]').forEach(function (img) {
          if (img.dataset && img.dataset.src) { var i = new Image(); i.src = img.dataset.src; }
        });
      }, { timeout: 2000 });
    }
  }
  function applyTier(tierId, opts) {
    opts = opts || {};
    var tier = TIERS[tierId] || TIERS.balanced;
    accelState.tier = TIERS[tierId] ? tierId : 'balanced';
    if (opts.imgPreload != null) accelState.imgPreload = opts.imgPreload ? 1 : 0;
    else if (!opts.keepImgPreload) accelState.imgPreload = tier.imgPreload;
    if (window.__xcAccel && window.__xcAccel.setSettings) {
      window.__xcAccel.setSettings(Object.assign({}, tier.set, opts.set || {}));
    }
    TIER_ORDER.forEach(function (id) {
      document.documentElement.classList.toggle('v113-tier-' + id, id === accelState.tier);
    });
    /* 性能激进：空闲时预载功能包，点开二级页不用等（perf120 既有能力） */
    if (accelState.tier === 'performance' && typeof window.__xcMarkFeatures === 'function') {
      if (window.requestIdleCallback) requestIdleCallback(function () { window.__xcMarkFeatures(); }, { timeout: 3000 });
      else setTimeout(function () { window.__xcMarkFeatures(); }, 800);
    }
    applyImgPreload();
    if (!opts.noSave) saveAccelLocal();
    syncAccelPanel();
    return accelState;
  }
  /* 拉服务端配置热生效：{tier, switches:{...}, imgPreload, tiers:{id:{set,imgPreload,name,desc}}}
     本机选过档位时只更新档位定义不覆盖选择；没选过时采用服务端默认档。 */
  function v113AccelConfig() {
    if (!token()) return Promise.resolve(null);
    return apiCall('/api/v113/accel/config').then(function (d) {
      var cfg = (d && d.data && typeof d.data === 'object') ? d.data : d;
      if (!cfg || typeof cfg !== 'object') return null;
      if (cfg.tiers && typeof cfg.tiers === 'object') {
        Object.keys(cfg.tiers).forEach(function (id) {
          if (!TIERS[id]) return;
          var t = cfg.tiers[id] || {};
          if (t.name) TIERS[id].name = String(t.name);
          if (t.desc) TIERS[id].desc = String(t.desc);
          if (t.set && typeof t.set === 'object') Object.assign(TIERS[id].set, t.set);
          if (t.imgPreload != null) TIERS[id].imgPreload = t.imgPreload ? 1 : 0;
        });
      }
      accelState.fromServer = true;
      if (!hasLocalAccel && cfg.tier && TIERS[cfg.tier]) {
        applyTier(cfg.tier, { set: cfg.switches || cfg.settings || {}, imgPreload: cfg.imgPreload, noSave: true });
      } else if (cfg.switches || cfg.settings) {
        if (!hasLocalAccel && window.__xcAccel && window.__xcAccel.setSettings) {
          window.__xcAccel.setSettings(cfg.switches || cfg.settings);
        }
        syncAccelPanel();
      } else {
        syncAccelPanel();
      }
      return cfg;
    }).catch(function () { return null; });
  }
  function tierCardHtml() {
    var canImgPreload = 'loading' in HTMLImageElement.prototype;
    return '<div class="v113-card" id="v113AccelCard" style="margin-bottom:12px">'
      + '<h4>加速档位</h4>'
      + '<div class="v113-note" style="margin-bottom:10px">选一档，下面的开关会自动配好，改完马上生效。</div>'
      + '<div class="v113-seg" id="v113TierSeg">'
      + TIER_ORDER.map(function (id) {
        var t = TIERS[id];
        return '<button type="button" data-v113-tier="' + id + '"' + (accelState.tier === id ? ' class="on"' : '') + '>'
          + '<b>' + icon(t.icon, 18) + esc(t.name) + '</b><span>' + esc(t.desc) + '</span></button>';
      }).join('')
      + '</div>'
      + (canImgPreload
        ? '<div class="v113-row"><div class="v113-row-t"><b>图片提前加载</b>'
          + '<span>空闲时先把图片备好，刷到时不用等；省流量模式下自动停</span></div>'
          + '<label class="v113-sw"><input type="checkbox" id="v113ImgPreload"' + (accelState.imgPreload ? ' checked' : '') + '><i></i></label></div>'
        : '')
      + '<div class="v113-note">预取、本地缓存、省流量、减少动画、自动清理等开关在下方，'
      + '和档位是同一套设置，改哪边都算数。</div></div>';
  }
  function bindTierCard(card) {
    card.querySelectorAll('[data-v113-tier]').forEach(function (btn) {
      btn.onclick = function () {
        hasLocalAccel = true;
        applyTier(btn.dataset.v113Tier);
        toast2('已切换到「' + TIERS[accelState.tier].name + '」');
      };
    });
    var sw = card.querySelector('#v113ImgPreload');
    if (sw) sw.onchange = function () {
      hasLocalAccel = true;
      accelState.imgPreload = sw.checked ? 1 : 0;
      saveAccelLocal(); applyImgPreload();
      toast2(sw.checked ? '图片提前加载已开启' : '图片提前加载已关闭');
    };
  }
  /* 把档位卡注入现有加速面板，并同步面板原有开关的勾选状态 */
  function syncAccelPanel() {
    var panel = $('xcAccelPanel');
    if (!panel) return;
    var wrap = panel.querySelector('.xc-accel-wrap');
    if (wrap && !$('v113AccelCard')) {
      var holder = document.createElement('div');
      holder.innerHTML = tierCardHtml();
      var card = holder.firstChild;
      var sub = wrap.querySelector('.xc-accel-sub');
      if (sub && sub.nextSibling) wrap.insertBefore(card, sub.nextSibling);
      else wrap.appendChild(card);
      bindTierCard(card);
      v113AccelConfig();
    } else if ($('v113AccelCard')) {
      var seg = $('v113TierSeg');
      if (seg) seg.querySelectorAll('[data-v113-tier]').forEach(function (b) {
        b.classList.toggle('on', b.dataset.v113Tier === accelState.tier);
      });
      var sw = $('v113ImgPreload');
      if (sw) sw.checked = !!accelState.imgPreload;
    }
    if (window.__xcAccel) {
      panel.querySelectorAll('[data-accel-set]').forEach(function (inp) {
        inp.checked = !!window.__xcAccel.settings[inp.dataset.accelSet];
      });
    }
  }
  function v113OpenAccel() {
    if (typeof window.openAccelEngine === 'function') { window.openAccelEngine(); return true; }
    toast2('加速引擎还没加载好，稍后再试');
    return false;
  }

  /* ---------- 1) 人脸四姿态录入 ---------- */
  var POSES = [
    { id: 'front', name: '正面', icon: 'face', tip: '正对手机，看着镜头', hint: '把脸放进椭圆框里' },
    { id: 'up', name: '抬头', icon: 'up', tip: '慢慢抬头约 20 度', hint: '抬起下巴，露出脖子' },
    { id: 'left', name: '左转', icon: 'left', tip: '向左转头约 25 度', hint: '转到能看到右耳根附近' },
    { id: 'right', name: '右转', icon: 'right', tip: '向右转头约 25 度', hint: '转到能看到左耳根附近' },
  ];
  function facePrivacyAsk() {
    /* 一次同意合并全部协议：已同意则不再逐个弹窗 */
    try { if (localStorage.getItem('xc_v114_consent') || localStorage.getItem('xc_face_privacy_agreed')) return Promise.resolve(true); } catch (e) {}
    return sheetConfirm(
      icon('shield', 22) + '四姿态录入说明',
      '<p>接下来会依次拍 <b>4 张照片</b>：正面、抬头、左转、右转，用来让扫脸登录和扫脸支付认得更准。</p>'
      + '<p>这 4 张照片会<b>保存在小聊服务器上</b>。经授权的管理员可以在后台查看、删除这些照片；你也可以随时在「人脸设置」里<b>自己删除</b>，删除后立即失效。</p>'
      + '<p>拍照前会在本机先检查光线和清晰度，并做一个简单的活体检测（防止用照片冒充）。不合格的照片不会上传。上传成功后，本机临时照片会立即清掉。</p>',
      '同意，开始录入', '取消');
  }
  /* 本地质量校验：亮度 / 清晰度（拉普拉斯方差近似）/ 曝光 / 居中启发式。
     有系统 FaceDetector 或已加载的 faceapi 时再查人脸完整度；没有就不假装查过。 */
  function frameQuality(video, sampleCanvas, prevGray) {
    var W = 192, H = Math.max(2, Math.round(W * (video.videoHeight || 4) / (video.videoWidth || 3)));
    sampleCanvas.width = W; sampleCanvas.height = H;
    var ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, W, H);
    var data;
    try { data = ctx.getImageData(0, 0, W, H).data; } catch (e) { return null; }
    var gray = new Float32Array(W * H);
    var sum = 0, dark = 0, bright = 0, centerSum = 0, centerN = 0, edgeSum = 0, edgeN = 0;
    var cx0 = W * 0.28, cx1 = W * 0.72, cy0 = H * 0.18, cy1 = H * 0.82;
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var i = (y * W + x) * 4;
        var g = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        gray[y * W + x] = g; sum += g;
        if (g < 35) dark++; else if (g > 238) bright++;
        if (x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1) { centerSum += g; centerN++; }
        else { edgeSum += g; edgeN++; }
      }
    }
    var n = W * H, mean = sum / n;
    var lapSum = 0, lapSq = 0, lapN = 0;
    for (var y2 = 1; y2 < H - 1; y2 += 2) {
      for (var x2 = 1; x2 < W - 1; x2 += 2) {
        var idx = y2 * W + x2;
        var lap = 4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - W] - gray[idx + W];
        lapSum += lap; lapSq += lap * lap; lapN++;
      }
    }
    var lapMean = lapN ? lapSum / lapN : 0;
    var sharpness = lapN ? Math.round(lapSq / lapN - lapMean * lapMean) : 0;
    var diff = null;
    if (prevGray && prevGray.length === gray.length) {
      var dSum = 0;
      for (var k = 0; k < gray.length; k += 4) dSum += Math.abs(gray[k] - prevGray[k]);
      diff = dSum / (gray.length / 4);
    }
    return {
      brightness: Math.round(mean),
      sharpness: sharpness,
      darkRatio: dark / n, brightRatio: bright / n,
      centerBrightness: centerN ? centerSum / centerN : mean,
      edgeBrightness: edgeN ? edgeSum / edgeN : mean,
      diff: diff, gray: gray,
    };
  }
  function qualityVerdict(q, faceBox) {
    if (!q) return { ok: false, hint: '正在打开摄像头…' };
    if (q.brightness < 55 || q.darkRatio > 0.55) return { ok: false, hint: '太暗了，找个亮一点的地方' };
    if (q.brightness > 218 || q.brightRatio > 0.4) return { ok: false, hint: '太亮了，别正对强光' };
    if (faceBox === 'none') return { ok: false, hint: '没看到完整的脸，把脸放进框里' };
    if (faceBox && faceBox !== 'unknown') {
      if (faceBox.wRatio < 0.28) return { ok: false, hint: '离近一点，脸再大一点' };
      if (faceBox.wRatio > 0.92) return { ok: false, hint: '离远一点，脸别超出框' };
      if (Math.abs(faceBox.cx - 0.5) > 0.22 || Math.abs(faceBox.cy - 0.46) > 0.26) {
        return { ok: false, hint: '把脸移到椭圆框中间' };
      }
    }
    if (q.sharpness < 45) return { ok: false, hint: '有点糊，拿稳手机别晃' };
    return { ok: true, hint: '很好，保持住' };
  }
  var faceDetector = null, faceDetectorTried = false;
  function detectFaceBox(video) {
    /* 优先系统 FaceDetector；其次已加载模型的 faceapi；都没有返回 'unknown' 走启发式 */
    if (!faceDetectorTried) {
      faceDetectorTried = true;
      try { if ('FaceDetector' in window) faceDetector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }); } catch (e) {}
    }
    var vw = video.videoWidth || 1, vh = video.videoHeight || 1;
    if (faceDetector) {
      return faceDetector.detect(video).then(function (faces) {
        if (!faces || !faces.length) return 'none';
        var b = faces[0].boundingBox;
        return { wRatio: b.width / vw, cx: (b.x + b.width / 2) / vw, cy: (b.y + b.height / 2) / vh };
      }).catch(function () { return 'unknown'; });
    }
    var fa = window.faceapi;
    if (fa && fa.nets && fa.nets.tinyFaceDetector && fa.nets.tinyFaceDetector.isLoaded) {
      return fa.detectSingleFace(video, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
        .then(function (d) {
          if (!d) return 'none';
          var b = d.box;
          return { wRatio: b.width / vw, cx: (b.x + b.width / 2) / vw, cy: (b.y + b.height / 2) / vh };
        }).catch(function () { return 'unknown'; });
    }
    return Promise.resolve('unknown');
  }
  function captureSquare(video) {
    var vw = video.videoWidth, vh = video.videoHeight;
    var side = Math.min(vw, vh) * 0.94;
    var sx = (vw - side) / 2, sy = Math.max(0, (vh - side) / 2 - vh * 0.04);
    var c = document.createElement('canvas');
    c.width = 560; c.height = 560;
    c.getContext('2d').drawImage(video, sx, sy, side, side, 0, 0, 560, 560);
    return c.toDataURL('image/jpeg', 0.85);
  }

  var faceSession = null;
  function v113FaceEnroll4() {
    if (!token()) { toast2('请先登录再录入人脸'); return Promise.resolve(false); }
    if (faceSession) return Promise.resolve(false);
    return facePrivacyAsk().then(function (ok) {
      if (!ok) return false;
      return runFaceEnroll();
    });
  }
  function runFaceEnroll() {
    return new Promise(function (resolve) {
      var photos = [null, null, null, null]; /* 只存内存，绝不落 localStorage */
      var step = 0, stream = null, timer = null, closed = false;
      var prevGray = null, goodSince = 0, motionSeen = 0, stepStart = Date.now();
      var lastFaceBox = 'unknown', detecting = false, lastDetectAt = 0;
      var uploading = false;
      var sampleCanvas = document.createElement('canvas');

      var page = document.createElement('div');
      page.className = 'v113-page'; page.id = 'v113FacePage';
      page.innerHTML = '<div class="v113-wrap">'
        + '<div class="v113-top"><button type="button" class="v113-back" id="v113FaceBack" aria-label="返回">' + icon('back', 20) + '</button>'
        + '<div class="v113-title">四姿态录入</div></div>'
        + '<div class="v113-sub">依次拍 4 张，认脸会更准。照片保存在服务器，可随时自删。</div>'
        + '<div class="v113-dots" id="v113FaceDots">' + POSES.map(function () { return '<i></i>'; }).join('') + '</div>'
        + '<div class="v113-pose-row"><div class="v113-pose-ic" id="v113PoseIc"></div>'
        + '<div class="v113-pose-tx"><b id="v113PoseName"></b><span id="v113PoseTip"></span></div></div>'
        + '<div class="v113-face-stage"><video id="v113FaceVideo" autoplay playsinline muted></video>'
        + '<div class="v113-face-ellipse" id="v113FaceEllipse"></div>'
        + '<div class="v113-face-hint" id="v113FaceHint">正在打开摄像头…</div></div>'
        + '<div class="v113-thumbs" id="v113FaceThumbs"></div>'
        + '<button type="button" class="v113-shutter" id="v113FaceShutter" disabled>拍照</button>'
        + '<div class="v113-note" style="text-align:center;margin-top:12px" id="v113FaceNote">'
        + '光线和清晰度合格后会自动拍，也可以点圆圈手动拍。不合格不会拍、不会上传。</div>'
        + '<div id="v113FaceActions" style="margin-top:14px"></div>'
        + '</div>';
      document.body.appendChild(page);
      var video = page.querySelector('#v113FaceVideo');
      var hint = page.querySelector('#v113FaceHint');
      var ellipse = page.querySelector('#v113FaceEllipse');
      var shutter = page.querySelector('#v113FaceShutter');

      function clearPhotos() {
        for (var i = 0; i < photos.length; i++) photos[i] = null;
      }
      function cleanup(result) {
        if (closed) return; closed = true;
        clearInterval(timer);
        if (stream) stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        video.srcObject = null;
        clearPhotos();
        page.remove();
        faceSession = null;
        resolve(result);
      }
      faceSession = { close: function () { cleanup(false); } };
      page.querySelector('#v113FaceBack').onclick = function () { cleanup(false); };

      function renderStep() {
        var pose = POSES[step];
        page.querySelector('#v113PoseIc').innerHTML = icon(pose.icon, 30);
        page.querySelector('#v113PoseName').textContent = '第 ' + (step + 1) + ' 张 · ' + pose.name;
        page.querySelector('#v113PoseTip').textContent = pose.tip;
        page.querySelectorAll('#v113FaceDots i').forEach(function (d, i) {
          d.className = photos[i] ? 'done' : i === step ? 'on' : '';
        });
        page.querySelector('#v113FaceThumbs').innerHTML = POSES.map(function (p, i) {
          return '<button type="button" class="v113-thumb' + (i === step ? ' cur' : '') + '" data-v113-thumb="' + i + '">'
            + (photos[i] ? '<img src="' + photos[i].image + '" alt="">'
              : '<span class="v113-thumb-empty">' + icon(p.icon, 24) + '</span>')
            + esc(p.name) + (photos[i] ? ' · 点重拍' : '') + '</button>';
        }).join('');
        page.querySelectorAll('[data-v113-thumb]').forEach(function (b) {
          b.onclick = function () {
            if (uploading) return;
            var i = Number(b.dataset.v113Thumb);
            photos[i] = null; step = i; resetStepWatch();
            page.querySelector('#v113FaceActions').innerHTML = '';
            renderStep();
          };
        });
        shutter.disabled = true;
        hint.textContent = pose.hint;
        hint.className = 'v113-face-hint';
        ellipse.className = 'v113-face-ellipse';
      }
      function resetStepWatch() {
        prevGray = null; goodSince = 0; motionSeen = 0; stepStart = Date.now();
        lastFaceBox = 'unknown';
      }
      function takePhoto(q) {
        if (uploading || closed) return;
        /* 静默活体：本步内须出现自然微动（眨眼/轻微晃动），静态照片画面纹丝不动会被拒 */
        if (motionSeen < 2) {
          hint.textContent = '眨眨眼、轻轻动一下，确认是真人';
          hint.className = 'v113-face-hint';
          return;
        }
        photos[step] = {
          pose: POSES[step].id,
          image: captureSquare(video),
          quality: { brightness: q.brightness, sharpness: q.sharpness },
          capturedAt: new Date().toISOString(),
        };
        var next = photos.findIndex(function (p) { return !p; });
        if (next === -1) { renderStep(); upload(); return; }
        step = next; resetStepWatch(); renderStep();
      }
      function upload() {
        uploading = true;
        shutter.disabled = true;
        hint.textContent = '正在上传 4 张照片…';
        var actions = page.querySelector('#v113FaceActions');
        actions.innerHTML = '';
        var payload = {
          consent: true, consentVersion: 'v113-1',
          photos: photos.map(function (p) {
            return { pose: p.pose, image: p.image, quality: p.quality, captured_at: p.capturedAt };
          }),
        };
        apiCall('/api/v113/face/photos', { method: 'POST', body: payload, timeout: 90000 })
          .then(function () {
            clearPhotos(); /* 成功立即清本地临时图 */
            toast2('四姿态录入成功，扫脸会更准');
            cleanup(true);
            if (typeof window.openFaceSettings52 === 'function' && $('pageFace52')) {
              try { window.openFaceSettings52(); } catch (e) {}
            }
          })
          .catch(function (e) {
            uploading = false;
            hint.textContent = '上传失败，照片还留在这页';
            actions.innerHTML = '<div class="v113-card"><h4>上传失败</h4>'
              + '<div class="v113-note">' + esc((e && e.message) || '网络不通') + '。照片只留在这页内存里，退出就会清掉。</div>'
              + '<button type="button" class="v113-btn" id="v113FaceRetry" style="margin-top:12px">重新上传</button>'
              + '<button type="button" class="v113-btn ghost" id="v113FaceGiveUp" style="margin-top:9px">放弃并清掉照片</button></div>';
            actions.querySelector('#v113FaceRetry').onclick = upload;
            actions.querySelector('#v113FaceGiveUp').onclick = function () { cleanup(false); };
          });
      }
      shutter.onclick = function () {
        var q = frameQuality(video, sampleCanvas, prevGray);
        var v = qualityVerdict(q, lastFaceBox);
        if (!v.ok) { hint.textContent = v.hint; return; }
        takePhoto(q);
      };

      function watchLoop() {
        if (closed || uploading || !video.videoWidth) return;
        var q = frameQuality(video, sampleCanvas, prevGray);
        if (q) {
          if (q.diff != null && q.diff > 0.55 && q.diff < 14) motionSeen++;
          prevGray = q.gray;
        }
        var now = Date.now();
        if (!detecting && now - lastDetectAt > 650) {
          detecting = true; lastDetectAt = now;
          detectFaceBox(video).then(function (b) { lastFaceBox = b; detecting = false; });
        }
        var v = qualityVerdict(q, lastFaceBox);
        if (!v.ok) {
          goodSince = 0;
          shutter.disabled = true;
          hint.textContent = v.hint;
          hint.className = 'v113-face-hint';
          ellipse.className = 'v113-face-ellipse bad';
          return;
        }
        shutter.disabled = false;
        ellipse.className = 'v113-face-ellipse ok';
        if (motionSeen < 2) {
          hint.textContent = now - stepStart > 5000 ? '眨眨眼、轻轻动一下，确认是真人' : v.hint;
          hint.className = 'v113-face-hint ok';
          goodSince = 0;
          return;
        }
        hint.textContent = v.hint + '，马上自动拍';
        hint.className = 'v113-face-hint ok';
        if (!goodSince) goodSince = now;
        else if (now - goodSince >= 750) takePhoto(q);
      }

      renderStep();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        hint.textContent = '这台设备打不开摄像头';
        page.querySelector('#v113FaceNote').textContent = '当前环境不支持摄像头（网页版请用 https 打开，或在 App 内录入）。';
        return;
      }
      (window.xcCam ? window.xcCam.open({ facing: 'user', audio: false, width: 1280, height: 960 })
        : navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] },
          audio: false,
        })) /* (v1.16.1) 四姿态录入默认 1 倍前摄 */.then(function (s) {
        if (closed) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s; video.srcObject = s;
        resetStepWatch();
        timer = setInterval(watchLoop, 260);
      }).catch(function (e) {
        hint.textContent = '摄像头没打开';
        var denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        page.querySelector('#v113FaceNote').textContent = denied
          ? '相机权限被拒绝了。到手机「设置 → 应用 → 小聊 → 权限」打开相机，再回来录入。'
          : '摄像头打开失败（' + ((e && e.name) || '未知原因') + '），关掉占用摄像头的应用后重试。';
        if (denied && bridge() && typeof bridge().openAppSettings === 'function') {
          var actions = page.querySelector('#v113FaceActions');
          actions.innerHTML = '<button type="button" class="v113-btn" id="v113FaceGoSettings">去系统设置打开相机</button>';
          actions.querySelector('#v113FaceGoSettings').onclick = function () {
            try { bridge().openAppSettings(); } catch (err) {}
          };
        }
      });
    });
  }
  function v113FacePhotosDelete() {
    return sheetConfirm(
      icon('shield', 22) + '删除四姿态照片？',
      '<p>删除后，服务器上保存的正面、抬头、左转、右转 4 张照片会立即删掉，扫脸识别可能变回原来的准确度。需要时可以重新录入。</p>',
      '确认删除', '取消'
    ).then(function (ok) {
      if (!ok) return false;
      /* (v1.16.2) 旧版此处见 openFaceSettings52 存在就只重开设置页返回，
         该函数恒存在 → 删除按钮点了没反应、照片永远删不掉。直接删。 */
      return apiCall('/api/v113/face/photos', { method: 'DELETE' })
        .then(function () { toast2('四姿态照片已删除'); return true; })
        .catch(function (e) { toast2((e && e.message) || '删除失败，请稍后再试'); return false; });
    });
  }

  /* ---------- 4) 保活状态检测页 ---------- */
  function statusPill(state) {
    /* state: ok / warn / bad / unknown / na */
    var map = {
      ok: ['ok', '已开启'], warn: ['warn', '建议开启'], bad: ['bad', '未开启'],
      unknown: ['', '看不到'], na: ['', '网页版不用'],
    };
    var m = map[state] || map.unknown;
    return '<span class="v113-pill ' + m[0] + '">' + m[1] + '</span>';
  }
  function permState(key) {
    var st = permStatus(key);
    if (st === null) return inApp() ? 'unknown' : 'na';
    if (st === 'granted') return 'ok';
    if (st === 'denied') return 'bad';
    return 'unknown';
  }
  function openSysSettings(kind) {
    var b = bridge();
    var names = {
      keepalive: ['openKeepAliveSettings'],
      autostart: ['openAutoStartSettings', 'openKeepAliveSettings'],
      battery: ['openBatterySettings', 'openKeepAliveSettings'],
      app: ['openAppSettings'],
    }[kind] || ['openAppSettings'];
    if (b) {
      for (var i = 0; i < names.length; i++) {
        if (typeof b[names[i]] === 'function') {
          try { b[names[i]](); return true; } catch (e) {}
        }
      }
    }
    return false;
  }
  function keepaliveRows() {
    var native = inApp();
    var notif = permState('notification');
    if (notif === 'na' && typeof Notification !== 'undefined') {
      notif = Notification.permission === 'granted' ? 'ok'
        : Notification.permission === 'denied' ? 'bad' : 'warn';
    }
    var pushEnabled = window.xcNativePush ? window.xcNativePush.isEnabled() : null;
    var pushState = !native ? (typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'ok' : 'warn')
      : pushEnabled === true ? 'ok' : pushEnabled === false ? 'bad' : 'unknown';
    var battIgnored = bridgeTry(['isIgnoringBatteryOptimizations', 'isBatteryOptimizationIgnored']);
    var battState = battIgnored === undefined ? (native ? 'unknown' : 'na')
      : (battIgnored === true || battIgnored === 'true' || battIgnored === 1) ? 'ok' : 'warn';
    var socketOk = !!(window.socket && window.socket.connected);
    return [
      { icon: 'bell', name: '通知权限', desc: '关掉就收不到新消息和来电提醒', state: notif, go: 'app', goText: '去设置' },
      { icon: 'layers', name: '悬浮窗（来电唤醒）', desc: '息屏时来电能点亮屏幕弹出接听', state: permState('float_window'), go: 'app', goText: '去设置' },
      { icon: 'refresh', name: '后台活动', desc: '允许小聊在后台保持连接收消息', state: permState('background_activity'), go: 'keepalive', goText: '去设置' },
      { icon: 'battery', name: '电池不限制', desc: '把小聊加入电池白名单，系统不会睡着时杀掉它', state: battState, go: 'battery', goText: '去设置' },
      { icon: 'bolt', name: '自启动', desc: '开机或被清理后能自己回来收消息', state: native ? 'unknown' : 'na', go: 'autostart', goText: '去设置' },
      { icon: 'wifi', name: '长连接', desc: socketOk ? '实时连接正常，消息秒到' : '实时连接状态看不到，下面测一下网络',
        state: socketOk ? 'ok' : 'unknown', go: '', goText: '' },
      { icon: 'bell', name: '离线推送', desc: native ? '退出 App 后靠推送提醒你' : '网页版靠浏览器通知提醒你',
        state: pushState, go: native ? 'keepalive' : '', goText: '去设置' },
    ];
  }
  var keepalivePage = null;
  function v113KeepaliveStatus() {
    if (keepalivePage) keepalivePage.remove();
    var page = document.createElement('div');
    page.className = 'v113-page'; page.id = 'v113KeepalivePage';
    keepalivePage = page;
    function render(extra) {
      var rows = keepaliveRows();
      page.innerHTML = '<div class="v113-wrap">'
        + '<div class="v113-top"><button type="button" class="v113-back" id="v113KaBack" aria-label="返回">' + icon('back', 20) + '</button>'
        + '<div class="v113-title">保活状态检测</div></div>'
        + '<div class="v113-sub">下面是这台手机的真实状态。哪项没开，点右边按钮跳到系统设置打开，回来会自动刷新。</div>'
        + '<div class="v113-card" style="padding-top:6px;padding-bottom:6px">'
        + rows.map(function (r, i) {
          return '<div class="v113-row">' + icon(r.icon, 22)
            + '<div class="v113-row-t"><b>' + esc(r.name) + '</b><span>' + esc(r.desc) + '</span></div>'
            + statusPill(r.state)
            + (r.go && r.state !== 'ok' && r.state !== 'na'
              ? '<button type="button" class="v113-go" data-v113-go="' + r.go + '">' + esc(r.goText) + '</button>' : '')
            + '</div>';
        }).join('')
        + '</div>'
        + '<div class="v113-card"><h4>网络与电池</h4><div class="v113-note" id="v113KaExtra">'
        + esc(extra || '正在检测…') + '</div></div>'
        + '<button type="button" class="v113-btn" id="v113KaAll">一键去系统设置开启保活</button>'
        + '<button type="button" class="v113-btn ghost" id="v113KaRefresh" style="margin-top:9px">重新检测</button>'
        + '<div class="v113-note" style="margin-top:14px">说明：「看不到」表示这台手机的系统不让 App 读取该状态，'
        + '不代表没开。点「去设置」照着打开自启动、后台运行、电池不限制、通知这四项即可，只需设置一次。</div>'
        + '</div>';
      page.querySelector('#v113KaBack').onclick = function () { page.remove(); keepalivePage = null; };
      page.querySelector('#v113KaRefresh').onclick = function () { render(); probe(); };
      page.querySelector('#v113KaAll').onclick = function () {
        if (openSysSettings('keepalive')) toast2('已打开系统设置，照上面几项打开即可');
        else toast2('请到手机「设置 → 应用 → 小聊」里手动打开自启动、后台运行和电池不限制');
      };
      page.querySelectorAll('[data-v113-go]').forEach(function (btn) {
        btn.onclick = function () {
          if (!openSysSettings(btn.dataset.v113Go)) {
            toast2('请到手机「设置 → 应用 → 小聊」里手动开启');
          }
        };
      });
    }
    function probe() {
      var parts = [];
      var t0 = performance.now();
      var ping = fetch('/api/perf/ping?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) {
          parts.push(r.ok ? '到服务器往返 ' + Math.round(performance.now() - t0) + ' 毫秒，连接正常'
            : '服务器响应异常（' + r.status + '）');
        })
        .catch(function () { parts.push('当前连不上服务器，请检查网络'); });
      var batt = navigator.getBattery
        ? navigator.getBattery().then(function (b) {
          parts.push('电池 ' + Math.round((b.level || 0) * 100) + '%' + (b.charging ? '，充电中' : '，未充电'));
        }).catch(function () {})
        : Promise.resolve();
      Promise.all([ping, batt]).then(function () {
        var el = page.querySelector('#v113KaExtra');
        if (el && document.body.contains(page)) el.textContent = parts.join('；') + '。';
      });
    }
    render();
    document.body.appendChild(page);
    probe();
    return page;
  }
  /* 从系统设置返回时自动刷新保活页状态 */
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && keepalivePage && document.body.contains(keepalivePage)) {
      v113KeepaliveStatus();
    }
  });

  /* ---------- 入口注入（MutationObserver 防重复，与指纹卡同款方式） ---------- */
  function injectFaceEntry() {
    var body = $('f52Body');
    if (!body || $('v113FaceEntry')) return;
    var enrollBtn = $('f52EnrollBtn');
    if (!enrollBtn) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'v113FaceEntry'; btn.className = 'v113-entry-btn';
    btn.innerHTML = icon('face', 26)
      + '<span style="flex:1"><b>四姿态录入（推荐）</b>'
      + '<span>正面、抬头、左转、右转各一张，扫脸认得更准。照片存服务器，可自删。</span></span>'
      + '<span class="v113-arr">›</span>';
    btn.onclick = function () { v113FaceEnroll4(); };
    enrollBtn.insertAdjacentElement('afterend', btn);
    var del = document.createElement('button');
    del.type = 'button'; del.id = 'v113FaceDel'; del.className = 'v113-del-link';
    /* (v1.16.2) 与下方「删除人脸信息（照片 + 特征）」区分：本按钮只删
       四姿态照片、保留人脸特征，旧文案与全删按钮几乎同名易误点。 */
    del.textContent = '只删四姿态照片（保留人脸特征）';
    del.onclick = function () { v113FacePhotosDelete(); };
    btn.insertAdjacentElement('afterend', del);
  }
  function injectKeepaliveEntry() {
    var page = $('pageSettingsDetail');
    if (!page || $('v113KeepaliveEntry')) return;
    var sec = document.createElement('div');
    sec.className = 'set-section';
    sec.setAttribute('data-set-group', '');
    sec.innerHTML = '<div class="set-group-title">消息保活</div><div class="set-group">'
      + '<div class="wx-entry2 set-line" id="v113KeepaliveEntry" style="cursor:pointer">'
      + '<span class="wx-row-label">保活状态检测</span>'
      + '<span class="me-set-hint">通知 · 悬浮窗 · 电池 · 长连接，一键去设置</span>'
      + '<span class="wx-flex"></span><span class="wx-arr">›</span></div></div>';
    /* 放在既有「保活与推送」区块之后；没有就放搜索框之后 */
    var keep = $('xcKeepAliveEntry');
    var anchor = keep ? keep.closest('.set-section') : page.querySelector('.set-search');
    if (anchor && anchor.nextSibling) page.insertBefore(sec, anchor.nextSibling);
    else if (anchor) page.appendChild(sec);
    else page.insertBefore(sec, page.firstChild);
    sec.querySelector('#v113KeepaliveEntry').onclick = function () { v113KeepaliveStatus(); };
  }
  var injectTimer = null;
  function scheduleInject() {
    if (injectTimer) return;
    injectTimer = setTimeout(function () {
      injectTimer = null;
      try { injectFaceEntry(); } catch (e) {}
      try { injectKeepaliveEntry(); } catch (e) {}
      try { syncAccelPanel(); } catch (e) {}
    }, 140);
  }
  function armObserver() {
    if (!document.body) return;
    new MutationObserver(scheduleInject).observe(document.body, { childList: true, subtree: true });
    scheduleInject();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armObserver);
  else armObserver();

  /* ---------- 初始化：应用本地档位 + 拉服务端配置 ---------- */
  applyTier(accelState.tier, { keepImgPreload: true, noSave: true });
  /* 若挂载顺序使 v113 先于 accel-engine 执行，等它就绪后补应用一次档位开关 */
  var accelApplied = !!(window.__xcAccel && window.__xcAccel.setSettings);
  var accelWaitIv = setInterval(function () {
    if (accelApplied) { clearInterval(accelWaitIv); return; }
    if (window.__xcAccel && window.__xcAccel.setSettings) {
      accelApplied = true;
      applyTier(accelState.tier, { keepImgPreload: true, noSave: true });
      clearInterval(accelWaitIv);
    }
  }, 500);
  setTimeout(function () { clearInterval(accelWaitIv); }, 15000);
  var accelCfgTriedFor = '';
  setInterval(function () {
    var t = token();
    if (t && t !== accelCfgTriedFor) { accelCfgTriedFor = t; v113AccelConfig(); }
  }, 3000);
  setTimeout(function () { if (token()) { accelCfgTriedFor = token(); v113AccelConfig(); } }, 1500);

  /* ---------- 全局导出 ---------- */
  window.v113FaceEnroll4 = v113FaceEnroll4;
  window.v113FacePhotosDelete = v113FacePhotosDelete;
  window.v113ReportDevice = v113ReportDevice;
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.v113KeepaliveStatus = v113KeepaliveStatus;
  window.v113OpenAccel = v113OpenAccel;
  window.v113AccelSetTier = function (tierId) { hasLocalAccel = true; return applyTier(tierId); };
  window.v113AccelConfig = v113AccelConfig;
  window.v113Cooldown = v113Cooldown;
  window.__v113 = {
    version: '1.13.0',
    faceEnroll4: v113FaceEnroll4,
    facePhotosDelete: v113FacePhotosDelete,
    reportDevice: v113ReportDevice,
    collectDevice: collectDevice,
    keepaliveStatus: v113KeepaliveStatus,
    openAccel: v113OpenAccel,
    setTier: window.v113AccelSetTier,
    accelConfig: v113AccelConfig,
    accelState: accelState,
    cooldown: v113Cooldown,
  };
})();
