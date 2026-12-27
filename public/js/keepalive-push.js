/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
   (v1.10) 保活与原生推送（前端 UI + 原生桥契约）
   背景：APK 内 Web Push 不可用（WebView 无 Notification/PushManager），
   离线提醒靠原生推送 + 保活（自启动/后台运行/电池白名单）。
   本文件只做前端：设置页显眼入口、保活引导页、桥方法调用与优雅降级。

   ★ 原生桥契约（供原生子任务对齐，方法名已定版）★
   优先 window.AndroidBridge，其次 window.XCBridge（已有桥对象）：
     openKeepAliveSettings()      打开保活设置（自启动/后台运行/电池白名单
                                  的系统设置页或原生引导页）；无返回值要求
     setNativePushEnabled(bool)   开/关原生离线推送；返回 true/'ok' 表示已受理
     isNativePushEnabled()        返回 bool（或 'true'/'1'）表示当前是否开启；
                                  无法判断时返回 null/undefined，前端按本地开关显示
   可选增强（有则前端会优先用，没有自动回退 openKeepAliveSettings）：
     openAutoStartSettings()      直达自启动设置
     openBatterySettings()        直达电池白名单/省电策略设置
   桥方法不存在时前端不报错：引导页展示手动设置步骤。
   ============================================================ */
(function () {
  'use strict';

  function isNative() {
    return !!((window.__XC_VERSION__ && window.__XC_VERSION__.inApp) || window.__XC_APP__
      || window.AndroidBridge || window.XCBridge
      || location.hostname === 'appassets.androidplatform.net');
  }
  function bridge() {
    if (window.AndroidBridge) return window.AndroidBridge;
    if (window.XCBridge) return window.XCBridge;
    return null;
  }
  function callBridge(name, arg) {
    var b = bridge();
    if (!b || typeof b[name] !== 'function') return { ok: false, value: undefined };
    try {
      var v = arg === undefined ? b[name]() : b[name](arg);
      return { ok: true, value: v };
    } catch (e) { return { ok: false, value: undefined }; }
  }

  window.xcNativePush = {
    isNative: isNative,
    /* true/false=桥已明确回答；null=桥未就绪或无法判断 */
    isEnabled: function () {
      var r = callBridge('isNativePushEnabled');
      if (!r.ok || r.value === null || r.value === undefined) return null;
      return r.value === true || r.value === 'true' || r.value === '1' || r.value === 1;
    },
    /* 返回 true=桥已受理；false=桥方法不存在（调用方走引导页） */
    setEnabled: function (on) {
      var r = callBridge('setNativePushEnabled', !!on);
      return r.ok && r.value !== false && r.value !== 'fail';
    },
    openKeepAlive: function () {
      return callBridge('openKeepAliveSettings').ok;
    },
  };

  function toastSafe(t) { if (window.toast) toast(t); }

  /* ---------- 保活引导页 ---------- */
  window.openKeepAliveGuide = function () {
    if (typeof window.openModal !== 'function') return;
    var native = isNative();
    var enabled = window.xcNativePush.isEnabled();
    var pushState = !native ? '网页版走浏览器推送，在「设置 → 通知推送」开关'
      : enabled === true ? '已开启'
      : enabled === false ? '已关闭'
      : (localStorage.getItem('xc_push_off') === '1' ? '已关闭' : '默认开启');
    var steps = [
      ['1. 允许自启动', '让小聊开机/被清理后能自己回来收消息。'],
      ['2. 允许后台运行', '在最近任务里给小聊加锁，或在应用管理里允许后台活动。'],
      ['3. 电池设为不限制', '把小聊加入电池白名单/省电策略设为「不限制」，系统就不会睡着时杀掉它。'],
      ['4. 允许通知', '系统设置里允许小聊发通知，锁屏也能看到提醒。'],
    ];
    openModal(
      '<h3>保活与推送</h3>' +
      '<div class="b-meta" style="line-height:1.7;">退出 App 也能及时收到消息，需要给小聊开保活。' +
      '点下面按钮会跳到系统设置，照着打开这几项即可，只需设置一次。</div>' +
      '<div style="margin:12px 0;">' + steps.map(function (st) {
        return '<div style="padding:9px 2px;border-bottom:1px solid var(--border,#e8e8ec);">' +
          '<b style="font-size:15px;">' + st[0] + '</b>' +
          '<div class="b-meta" style="margin-top:2px;line-height:1.6;">' + st[1] + '</div></div>';
      }).join('') + '</div>' +
      '<div class="wx-row set-line" style="padding:4px 2px;"><span class="wx-row-label">离线推送</span>' +
      '<span class="wx-row-hint-inline" id="xcKeepPushState">' + pushState + '</span><span class="wx-flex"></span>' +
      (native ? '<input type="checkbox" class="ios-sw" id="xcKeepPushSw"' +
        ((enabled === false || localStorage.getItem('xc_push_off') === '1') ? '' : ' checked') + '>' : '') +
      '</div>' +
      '<div class="row" style="margin-top:14px;">' +
      '<button class="primary grow" id="xcKeepAliveGo">一键开启保活（跳系统设置）</button></div>' +
      (native
        ? '<div class="row" style="margin-top:8px;">' +
          '<button class="ghost grow" id="xcKeepAutoStart">自启动设置</button>' +
          '<button class="ghost grow" id="xcKeepBattery">电池白名单</button></div>'
        : '<div class="b-meta" style="margin-top:10px;line-height:1.7;">你现在用的是网页版：保持浏览器通知开启即可；' +
          '装上小聊 App 后，这里可以一键跳系统保活设置。</div>') +
      '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>'
    );
    var go = document.getElementById('xcKeepAliveGo');
    if (go) go.onclick = function () {
      if (window.xcNativePush.openKeepAlive()) {
        toastSafe('已打开系统设置，照上面 4 项打开即可');
      } else {
        toastSafe('请到手机「设置 → 应用 → 小聊」里手动打开自启动、后台运行和电池不限制');
      }
    };
    var auto = document.getElementById('xcKeepAutoStart');
    if (auto) auto.onclick = function () {
      if (!callBridge('openAutoStartSettings').ok && !window.xcNativePush.openKeepAlive()) {
        toastSafe('请到手机「设置 → 应用 → 小聊 → 自启动」手动打开');
      }
    };
    var batt = document.getElementById('xcKeepBattery');
    if (batt) batt.onclick = function () {
      if (!callBridge('openBatterySettings').ok && !window.xcNativePush.openKeepAlive()) {
        toastSafe('请到手机「设置 → 电池」里把小聊设为不限制');
      }
    };
    var sw = document.getElementById('xcKeepPushSw');
    if (sw) sw.addEventListener('change', function () {
      var on = sw.checked;
      if (window.xcNativePush.setEnabled(on)) {
        if (on) localStorage.removeItem('xc_push_off'); else localStorage.setItem('xc_push_off', '1');
        toastSafe(on ? '离线推送已开启' : '离线推送已关闭');
      } else {
        /* 桥未就绪：只记本地开关，不报错 */
        if (on) localStorage.removeItem('xc_push_off'); else localStorage.setItem('xc_push_off', '1');
        toastSafe(on ? '已记下开启，保活设置好后即可收到提醒' : '离线推送已关闭');
      }
      var st = document.getElementById('xcKeepPushState');
      if (st) st.textContent = on ? '已开启' : '已关闭';
      var row = document.getElementById('setPushRow'); if (row) row.remove();
    });
  };

  /* ---------- 设置页显眼入口（设置详情页顶部） ---------- */
  function buildEntry() {
    var page = document.getElementById('pageSettingsDetail');
    if (!page || document.getElementById('xcKeepAliveEntry')) return false;
    var search = page.querySelector('.set-search');
    var sec = document.createElement('div');
    sec.className = 'set-section';
    sec.setAttribute('data-set-group', '');
    sec.innerHTML =
      '<div class="set-group-title">消息提醒</div><div class="set-group">' +
      '<div class="wx-entry2 set-line" id="xcKeepAliveEntry" style="cursor:pointer;">' +
      '<span class="wx-row-label">保活与推送</span>' +
      '<span class="me-set-hint">退出 App 也能收到消息 · 一键开启</span>' +
      '<span class="wx-flex"></span><span class="wx-arr">›</span></div></div>';
    if (search && search.nextSibling) page.insertBefore(sec, search.nextSibling);
    else page.insertBefore(sec, page.firstChild);
    sec.querySelector('#xcKeepAliveEntry').onclick = function () { window.openKeepAliveGuide(); };
    return true;
  }
  if (!buildEntry()) {
    var tries = 0;
    var iv = setInterval(function () {
      if (buildEntry() || ++tries > 20) clearInterval(iv);
    }, 500);
  }

  /* ---------- 原生通知点击直达会话（v1.10.0 原生桥回调） ---------- */
  window.__xcOpenConversation = function (kind, id, name) {
    var k = kind === 'group' ? 'group' : 'private';
    var cid = Number(id);
    if (!cid) return false;
    if (typeof window.openChat !== 'function') return false;
    try { window.openChat(k, cid); return true; } catch (e) { return false; }
  };
})();
