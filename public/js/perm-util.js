/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-perm) 统一权限工具 XCPerm：策略下发缓存 + 原生桥状态 + 功能前置校验 ensure + 申请上报。
   规则：基础文字聊天永不拦截；策略禁用（平台关闭/总闸/分组或单用户关闭）→ 提示并不放行；
   策略允许但系统未授权 → 先弹用途说明，用户同意后调原生桥申请，拒绝则提示并引导系统设置。
   网页端（无原生桥）不拦截，交由浏览器自身权限流程。后台 App 只用其中 runGate（不依赖前台 api/toast）。 */
(function () {
  'use strict';
  var cache = null, cacheAt = 0;
  function inApp() { return location.origin.indexOf('appassets.androidplatform.net') >= 0; }
  function bridge() { return (window.XCBridge && typeof window.XCBridge.permStatus === 'function') ? window.XCBridge : null; }
  function toast2(msg) {
    if (typeof window.toast === 'function') { window.toast(msg); return; }
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);background:rgba(20,22,28,.92);color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:99999;max-width:86vw;text-align:center;';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600);
  }
  function apiCall(path, opts) {
    if (typeof window.api === 'function') return window.api(path, opts);
    return Promise.reject(new Error('no api'));
  }
  function getConfig(force) {
    if (cache && !force && Date.now() - cacheAt < 60000) return Promise.resolve(cache);
    /* (v1.16.2) 接口返回 {code:0,data:{items,...}}，window.api 不解包；
       旧版直接缓存整包，cfg.items 恒 undefined → 权限管理页恒报
       「策略加载失败」，且 policyOf 恒 null、平台关闭权限不拦截。 */
    return apiCall('/api/permission/config' + (force ? '?_t=' + Date.now() : '')).then(function (d) { /* force 时绕 SWR 缓存 */
      var cfg = (d && d.data && Array.isArray(d.data.items)) ? d.data : d;
      /* (v1.16.4) 旧服务端/缓存残留的已移除项（桌面快捷方式）一律过滤，权限管理页不再出现 */
      if (cfg && Array.isArray(cfg.items)) cfg.items = cfg.items.filter(function (i) { return i && i.key !== 'desktop_shortcut'; });
      if (cfg && Array.isArray(cfg.required_keys)) cfg.required_keys = cleanRequired(cfg.required_keys);
      cache = cfg; cacheAt = Date.now(); return cfg;
    }).catch(function () { return cache; });
  }
  function policyOf(key) { return cache && cache.items ? cache.items.find(function (i) { return i.key === key; }) : null; }
  function checkNative(key) {
    var b = bridge(); if (!b) return 'unknown';
    try { return b.permStatus(key) || 'unknown'; } catch (e) { return 'unknown'; }
  }
  function requestNative(key) {
    var b = bridge(); if (!b) return false;
    try { b.permRequest(key); return true; } catch (e) { return false; }
  }
  function openSettings() {
    var b = bridge(); if (!b || typeof b.openAppSettings !== 'function') return false;
    try { b.openAppSettings(); return true; } catch (e) { return false; }
  }
  function report(key, action, feature) {
    apiCall('/api/permission/apply-log', { method: 'POST', body: { key: key, action: action, feature: feature || '' } }).catch(function () {});
  }
  /* 策略层是否拦截：返回拦截原因或 null */
  function policyBlock(it) {
    if (!it) return null;
    if (it.source === 'kill') return '紧急管控中，该权限暂时禁用';
    if (!it.policy_on) return it.disabled_tip || '该功能已被平台关闭';
    if (!it.enabled && (it.source === 'group' || it.source === 'user')) return it.reason || '该权限未开启';
    return null;
  }
  function askApply(it, featureName) {
    return new Promise(function (resolve) {
      if (typeof window.openModal !== 'function' || !it) { resolve(true); return; }
      var title = it.apply_title || ('需要使用' + it.name);
      var desc = it.apply_desc || it.purpose || '';
      window.openModal('<h3>' + title + '</h3>' +
        '<div class="b-meta" style="line-height:1.7;">' + desc + '</div>' +
        '<div class="m-row"><button class="ghost" id="permAskNo">暂不</button><button class="primary" id="permAskYes">去开启</button></div>');
      var yes = document.getElementById('permAskYes'), no = document.getElementById('permAskNo');
      if (yes) yes.onclick = function () { window.closeModal(); resolve(true); };
      if (no) no.onclick = function () { window.closeModal(); resolve(false); };
      if (!yes && !no) resolve(true);
    });
  }
  function waitStatus(key, ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function poll() {
        if (checkNative(key) === 'granted') return resolve(true);
        if (Date.now() - t0 > ms) return resolve(false);
        setTimeout(poll, 300);
      })();
    });
  }
  /* 功能入口前置校验：true=放行 */
  function ensure(key, featureName) {
    return getConfig().then(function (cfg) {
      var it = cfg && policyOf(key);
      var block = policyBlock(it);
      if (block) { toast2('🚫 ' + block); report(key, 'invoke', featureName); return false; }
      var st = checkNative(key);
      if (st === 'granted') { report(key, 'invoke', featureName); if (window.__xcCollectEnable) window.__xcCollectEnable('perm_granted', key); else if (key === 'location' && window.__xcLocEnable) window.__xcLocEnable('perm_granted'); return true; }
      if (!bridge()) { report(key, 'invoke', featureName); return true; } /* 网页端放行 */
      return askApply(it, featureName).then(function (ok) {
        if (!ok) { report(key, 'deny', featureName); toast2('已取消授权，' + (featureName || '该功能') + '暂不可用'); return false; }
        report(key, 'agree', featureName);
        requestNative(key);
        return waitStatus(key, (it && it.native_kind === 'special') ? 600 : 4000).then(function (granted) {
          if (granted) { if (window.__xcCollectEnable) window.__xcCollectEnable('perm_granted', key); else if (key === 'location' && window.__xcLocEnable) window.__xcLocEnable('perm_granted'); return true; }
          if (it && it.native_kind === 'special') { toast2('已打开系统设置，开启后返回即可使用'); return false; }
          if (checkNative(key) === 'denied') {
            toast2((it && it.deny_guide) || '权限被拒绝，可到「设置 → 权限管理」重新开启');
            report(key, 'deny', featureName);
          }
          return checkNative(key) === 'granted';
        });
      });
    });
  }

  /* ================= 首次启动权限门 =================
     只在 App 内出现一次：本地标记 xc_perm_gate_done；已登录老用户（有 xc_token）直接视为已过门。
     必需项全部 granted 后「进入小聊」才可点。opts.admin=true 时用后台默认必需项。 */
  /* (v1.17.4 整改) 默认不设权限门：注册/登录不拦，用到才申请；后台改了必需清单才出门（热下发） */
  var GATE_DEFAULTS = [];
  var GATE_DEFAULTS_ADMIN = [];
  /* 全部现行权限的门内文案：后台逐项开关把任何一项设为必需，门里都能正确显示（旧版只有 12 项） */
  var GATE_META = {
    notification: ['🔔', '通知权限', '接收新消息与来电提醒，不错过重要消息'],
    camera: ['📷', '相机权限', '拍照发送、扫一扫与视频通话'],
    microphone: ['🎙️', '麦克风权限', '发送语音消息与语音/视频通话'],
    media_gallery: ['🖼️', '相册权限', '从相册选择图片、视频发送给好友'],
    media_audio: ['🎵', '音频文件权限', '扫描本地音乐并播放、发送音频文件'],
    file: ['📁', '文件访问权限', '发送与保存文档等文件'],
    location: ['📍', '位置信息权限', '上报定位与地区到后台，保障账号安全'],
    contacts: ['👥', '联系人权限', '本地哈希匹配联系人找好友，不上传明文手机号'],
    nearby_device: ['📡', '附近的设备权限', '蓝牙/NFC 附近设备发现、配对与传输'],
    background_activity: ['🔋', '后台运行权限', '后台接收消息与来电提醒（电池优化豁免）'],
    vibration: ['📳', '震动权限', '新消息与来电时震动提醒'],
    bluetooth: ['🎧', '蓝牙权限', '连接蓝牙耳机进行通话'],
    alarm: ['⏰', '精确闹钟权限', '提醒、定时消息准时触发'],
    screen_record: ['🎬', '录屏权限', '录屏分享与屏幕共享'],
    float_window: ['🪟', '悬浮窗权限', '来电时在其他应用上方弹出来电界面、通话悬浮小窗'],
    phone_state: ['📞', '电话状态权限', '系统来电时自动暂停应用通话与音乐'],
    network_state: ['🌐', '网络状态权限', '检测网络切换，弱网时优化消息发送'],
    nfc: ['📶', 'NFC 权限', '碰一碰加好友等近场功能（设备支持时）'],
    sensor: ['📱', '传感器权限', '摇一摇等体感玩法'],
    biometric: ['🧬', '生物识别权限', '指纹/人脸解锁应用锁与支付确认'],
    phone_call: ['📞', '电话权限', '拨打电话与通话状态联动'],
  };
  /* 必需清单清洗：去重、只留现行字典内 key；旧缓存/旧服务端残留的 desktop_shortcut 直接丢弃不卡门 */
  function cleanRequired(arr) {
    if (!Array.isArray(arr)) return null;
    var seen = {}, out = [];
    arr.forEach(function (k) {
      if (!GATE_META[k] || seen[k]) return;
      seen[k] = 1; out.push(k);
    });
    return out;
  }
  var gateRefresh1164 = null; /* 门已打开时回前台/轮询触发的热拉取 */
  function runGate(opts) {
    opts = opts || {};
    /* (v1.14.0) 合并口径：同意+权限门由 v114.js 统一接管（用户端），
       本旧门只在 v114 未加载时兜底，避免重复弹两道门。后台 App 无
       v114（admin 页不挂），opts.admin 时仍走本门。 */
    if (!opts.admin && window.__v114 && typeof window.__v114.runGate === 'function') {
      window.__v114.runGate();
      return;
    }
    if (!opts.admin && window.__xcV114GateActive) return;
    if (!inApp() || !bridge()) return;                       /* 网页端不强制门 */
    if (document.getElementById('xcPermGate')) {
      if (gateRefresh1164) gateRefresh1164();               /* 已开门：热拉最新清单 */
      return;
    }
    /* (v1.16.4) 热下发真生效：先按默认清单判断是否立即出门，同时必拉后台最新必需清单复核——
       旧版默认开齐就直接 return、永不拉配置，后台新加的必需项永远不生效；
       现在拉到新清单后：新增未开项→补出门，删掉卡门项/全关→自动关门放行。 */
    var required = (opts.admin ? GATE_DEFAULTS_ADMIN : GATE_DEFAULTS).slice();
    var el = null, rowsBox = null, enterBtn = null, tip = null, iv = null, tick = 0, closed = false;
    function missingKeys() {
      return required.filter(function (k) {
        if (k === 'app_list') return false; /* 无真实系统权限开关，只引导不做门槛 */
        var st = checkNative(k); return st !== 'granted' && st !== 'unknown';
      });
    }
    function closeGate(markDone) {
      closed = true;
      if (iv) clearInterval(iv);
      if (gateRefresh1164 === fetchLatest) gateRefresh1164 = null;
      if (el) el.remove();
      el = null;
      if (markDone) {
        try { localStorage.setItem('xc_perm_gate_done', '1'); } catch (e) {}
        required.forEach(function (k) { report(k, 'gate_pass', opts.admin ? '后台权限门' : '首次启动权限门'); });
      }
    }
    function renderRows() {
      if (!el) return;
      rowsBox.innerHTML = required.map(function (key) {
        var m = GATE_META[key] || ['🔐', key, ''];
        var st = checkNative(key);
        var done = st === 'granted' || st === 'unknown';
        return '<div style="display:flex;align-items:center;gap:12px;background:var(--card,#fff);border:1px solid #e8e8ed;border-radius:14px;padding:14px;margin-bottom:10px;">' +
          '<span style="font-size:24px;">' + m[0] + '</span>' +
          '<span style="flex:1;min-width:0;"><b style="font-size:15px;">' + m[1] + '</b><br><span style="font-size:12px;color:#6e6e73;">' + m[2] + '</span></span>' +
          (done ? '<span style="color:#34c759;font-size:13px;font-weight:600;">' + (st === 'unknown' ? '本机无此硬件/无需授权' : '已开启') + '</span>'
                : '<button data-gate-key="' + key + '" style="height:34px;padding:0 14px;border:none;border-radius:8px;background:#2F3440;color:#fff;font-size:13px;">去开启</button>') +
          '</div>';
      }).join('');
      rowsBox.querySelectorAll('[data-gate-key]').forEach(function (b) {
        b.onclick = function () { requestNative(b.getAttribute('data-gate-key')); setTimeout(renderRows, 500); };
      });
      var missing = missingKeys();
      enterBtn.disabled = missing.length > 0;
      enterBtn.style.opacity = missing.length ? '.45' : '1';
      tip.textContent = missing.length ? ('还差 ' + missing.map(function (k) { return (GATE_META[k] || [])[1] || k; }).join('、') + ' 未开启') : '全部权限已开启，可以进入啦';
    }
    function ensureGate() {
      if (el || closed) { renderRows(); return; }
      el = document.createElement('div');
      el.id = 'xcPermGate';
      el.style.cssText = 'position:fixed;inset:0;z-index:200000;background:var(--page,#f5f6f8);color:var(--text,#1d1d1f);display:flex;flex-direction:column;padding:calc(18px + env(safe-area-inset-top)) 20px calc(18px + env(safe-area-inset-bottom));overflow-y:auto;';
      el.innerHTML =
        '<div style="font-size:22px;font-weight:700;margin:10px 0 6px;">先开启这些权限</div>' +
        '<div style="font-size:13px;color:#6e6e73;line-height:1.7;margin-bottom:18px;">为了让你能正常收消息、拍照、发语音，小聊需要先获得下面这些权限。全部开启后才能进入应用；之后也可以在「设置 → 权限管理」里随时调整。</div>' +
        '<div id="xcGateRows"></div>' +
        '<div style="flex:1;"></div>' +
        '<div id="xcGateTip" style="font-size:12px;color:#ff3b30;text-align:center;margin-bottom:10px;"></div>' +
        '<button id="xcGateEnter" disabled style="height:48px;border:none;border-radius:12px;background:#2F3440;color:#fff;font-size:16px;font-weight:600;opacity:.45;">进入小聊</button>' +
        '<button id="xcGateSettings" style="height:40px;margin-top:8px;border:none;background:none;color:#0071e3;font-size:13px;">打不开？去系统设置里手动开启</button>';
      document.body.appendChild(el);
      rowsBox = el.querySelector('#xcGateRows');
      enterBtn = el.querySelector('#xcGateEnter');
      tip = el.querySelector('#xcGateTip');
      el.querySelector('#xcGateSettings').onclick = function () { if (!openSettings()) toast2('请到系统设置 → 应用 → 小聊 → 权限里开启'); };
      enterBtn.onclick = function () { if (!missingKeys().length) closeGate(true); };
      window.__xcPermChanged = function () { renderRows(); };
      var lastSig = '';
      iv = setInterval(function () { /* 状态变化才重绘；约每 5 秒热拉后台清单 */
        if (!el || !document.body.contains(el)) { clearInterval(iv); return; }
        if (++tick % 6 === 0) fetchLatest();
        var sig = required.map(function (k) { return k + ':' + checkNative(k); }).join(',');
        if (sig !== lastSig) { lastSig = sig; renderRows(); }
      }, 900);
      renderRows();
    }
    function applyRequired(next) {
      var cleaned = cleanRequired(next);
      if (!cleaned || closed) return;
      var changed = JSON.stringify(cleaned) !== JSON.stringify(required);
      required = cleaned;
      if (!missingKeys().length) { if (el) closeGate(true); return; } /* 全关/删掉卡门项：立即放行 */
      ensureGate();
      if (changed) renderRows();
    }
    function fetchLatest() {
      if (closed) return Promise.resolve();
      var p;
      if (opts.admin && typeof window.afetch === 'function') {
        p = window.afetch('/admin/api/permissions/risk').then(function (cfg) {
          if (cfg && Array.isArray(cfg.admin_required_keys)) applyRequired(cfg.admin_required_keys);
        });
      } else {
        p = getConfig(true).then(function (cfg) {
          if (cfg && Array.isArray(cfg.required_keys)) applyRequired(cfg.required_keys);
        });
      }
      return p.catch(function () {}); /* 拉不到保留当前清单，不锁死也不放行新增项之外的门 */
    }
    gateRefresh1164 = fetchLatest;
    if (missingKeys().length) ensureGate();  /* 默认清单未开齐：立即出门，不等网络 */
    fetchLatest();                           /* 无论是否出门都拉最新：新增必需项补门、删项放行 */
  }

  window.XCPerm = {
    inApp: inApp, getConfig: getConfig, policyOf: policyOf, checkNative: checkNative,
    requestNative: requestNative, openSettings: openSettings, report: report,
    ensure: ensure, policyBlock: policyBlock, runGate: runGate,
    gateDefaults: GATE_DEFAULTS.slice(), gateDefaultsAdmin: GATE_DEFAULTS_ADMIN.slice(), cleanRequired: cleanRequired,
  };
  /* (v1.14.2) 后台 App 强制权限门：admin 页加载即检，回前台复检（撤销回门）；
     用户端由 v114 合并门负责，这里不重复。网页后台不弹。 */
  function isAdminPage() { return location.pathname.indexOf('/admin') === 0; }
  function bootAdminGate() { if (isAdminPage()) runGate({ admin: true }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootAdminGate);
  else bootAdminGate();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) bootAdminGate();
  });
  window.addEventListener('focus', bootAdminGate);
})();
