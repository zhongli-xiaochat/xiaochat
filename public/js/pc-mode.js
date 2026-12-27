/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.12.2) 网页版电脑（PC）模式：自动检测 + 一键切换 + 手动选择记忆。
 * 规则：
 *  - APK 内（appassets 本地源 / 原生桥）永不进 PC 模式、不显示切换按钮；
 *  - 手动选择（localStorage xc_view_mode = pc|mobile）优先，自动检测不覆盖；
 *  - 无手动选择时综合 UA + 屏幕宽度 + 指针类型判定，窗口缩放跨界自动切换；
 *  - 样式全部作用域隔离在 html.pc-mode / html.mobile-mode（css/pc-mode.css），
 *    手机版与 APK 不受污染。须在首帧前同步加载，避免先手机版后跳电脑版。 */
(function () {
  'use strict';
  var LS_KEY = 'xc_view_mode';
  function isNative() {
    try {
      return !!(location.hostname === 'appassets.androidplatform.net'
        || window.XCBridge || window.AndroidBridge
        || (window.__XC_VERSION__ && window.__XC_VERSION__.inApp));
    } catch (e) { return false; }
  }
  function manualPref() {
    try {
      var v = localStorage.getItem(LS_KEY);
      return (v === 'pc' || v === 'mobile') ? v : '';
    } catch (e) { return ''; }
  }
  function detectPC() {
    var ua = navigator.userAgent || '';
    var mobileUA = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
    var w = window.innerWidth || document.documentElement.clientWidth || 0;
    var finePointer = false;
    try { finePointer = !!(window.matchMedia && matchMedia('(pointer: fine)').matches); } catch (e) {}
    var touch = (navigator.maxTouchPoints || 0) > 0;
    /* 电脑浏览器：宽屏 + 非移动 UA；或中宽 + 鼠标指针。触屏笔记本宽屏仍算电脑。 */
    if (!mobileUA && w >= 1024) return true;
    if (!mobileUA && w >= 768 && finePointer) return true;
    if (mobileUA && w >= 1280 && finePointer && !touch) return true; /* 桌面 UA 伪装兜底 */
    return false;
  }
  var mode = 'mobile';
  function apply(next, source) {
    mode = next === 'pc' ? 'pc' : 'mobile';
    var h = document.documentElement;
    h.classList.toggle('pc-mode', mode === 'pc');
    h.classList.toggle('mobile-mode', mode === 'mobile');
    h.dataset.viewMode = mode;
    if (document.body) {
      document.body.classList.toggle('pc-mode', mode === 'pc');
      document.body.classList.toggle('mobile-mode', mode === 'mobile');
    }
    updateButtons();
    try {
      document.dispatchEvent(new CustomEvent('xc-view-mode', { detail: { mode: mode, source: source || 'auto' } }));
    } catch (e) {}
    return mode;
  }
  function resolve() {
    if (isNative()) return 'mobile';
    var pref = manualPref();
    if (pref) return pref;
    return detectPC() ? 'pc' : 'mobile';
  }
  function setMode(next, remember) {
    if (isNative()) return 'mobile';
    if (remember !== false) {
      try { localStorage.setItem(LS_KEY, next === 'pc' ? 'pc' : 'mobile'); } catch (e) {}
    }
    apply(next, 'manual');
    try {
      if (typeof window.toast === 'function') {
        window.toast(mode === 'pc' ? '已切换到电脑版' : '已切换到手机版');
      }
    } catch (e) {}
    return mode;
  }
  function toggle() { return setMode(mode === 'pc' ? 'mobile' : 'pc', true); }

  /* 首帧前先定版（html 类），body 出现后再镜像到 body */
  apply(resolve(), manualPref() ? 'manual' : 'auto');

  var ICON_PC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8.5 21h7M12 17v4"/></svg>';
  var ICON_PHONE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg>';
  function btnHTML() {
    return mode === 'pc'
      ? ICON_PHONE + '<span>手机版</span>'
      : ICON_PC + '<span>电脑版</span>';
  }
  function updateButtons() {
    var btns = document.querySelectorAll('.xc-viewmode-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].innerHTML = btnHTML();
      btns[i].title = mode === 'pc' ? '切换到手机版' : '切换到电脑版';
      btns[i].setAttribute('aria-label', btns[i].title);
    }
  }
  function makeButton(extraClass) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'xc-viewmode-btn' + (extraClass ? ' ' + extraClass : '');
    b.innerHTML = btnHTML();
    b.title = mode === 'pc' ? '切换到手机版' : '切换到电脑版';
    b.setAttribute('aria-label', b.title);
    b.addEventListener('click', function () { toggle(); });
    return b;
  }
  function injectButtons() {
    if (isNative()) return; /* APK 内不显示 */
    /* 消息页顶栏显眼位置：标题右侧操作区第一个按钮 */
    var actions = document.querySelector('#chatListView .wx-topbar-actions');
    if (actions && !actions.querySelector('.xc-viewmode-btn')) {
      actions.insertBefore(makeButton('xc-viewmode-top'), actions.firstChild);
    }
    /* 左侧导航栏底部（电脑模式下随时切回手机版） */
    var foot = document.querySelector('#wxRail .wx-rail-foot');
    if (foot && !foot.querySelector('.xc-viewmode-btn')) {
      var rb = makeButton('wx-rail-btn xc-viewmode-rail');
      foot.insertBefore(rb, foot.firstChild);
    }
    /* 登录页右上角（电脑打开网页版未登录也能切换） */
    var auth = document.getElementById('authView');
    if (auth && !auth.querySelector('.xc-viewmode-btn')) {
      auth.appendChild(makeButton('xc-viewmode-auth'));
    }
    updateButtons();
  }

  /* 窗口缩放：无手动选择时自动跟随；手动选择永不被覆盖 */
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (isNative() || manualPref()) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var next = detectPC() ? 'pc' : 'mobile';
      if (next !== mode) apply(next, 'auto');
    }, 180);
  });

  /* PC 键盘：Esc 关闭最上层弹窗/面板（Enter 发送 app.js 已有） */
  document.addEventListener('keydown', function (e) {
    if (mode !== 'pc' || e.key !== 'Escape') return;
    var ui = document.querySelector('.ui-mask:not(.hidden)');
    if (ui) { if (typeof window.closeUiSheet === 'function') window.closeUiSheet(); else ui.classList.add('hidden'); return; }
    var modal = document.getElementById('modalMask');
    if (modal && !modal.classList.contains('hidden')) {
      if (typeof window.closeModal === 'function') window.closeModal(); else modal.classList.add('hidden');
      return;
    }
    var emoji = document.getElementById('emojiPanel');
    if (emoji && !emoji.classList.contains('hidden')) { emoji.classList.add('hidden'); return; }
    var attach = document.getElementById('attachPanel');
    if (attach && !attach.classList.contains('hidden')) {
      attach.classList.add('hidden');
      var t = document.getElementById('btnAttachToggle');
      if (t) t.setAttribute('aria-expanded', 'false');
    }
  });

  /* PC 拖拽上传 + 粘贴图片：复用既有文件输入与发送管线，不另起上传逻辑 */
  function sendFiles(files) {
    if (!files || !files.length) return false;
    var panel = document.getElementById('chatPanel');
    if (!panel || panel.classList.contains('hidden')) return false;
    var sent = false;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var inputId = /^image\//.test(f.type) ? 'fileImage'
        : /^video\//.test(f.type) ? 'fileVideo' : 'fileFile';
      var input = document.getElementById(inputId);
      if (!input) continue;
      try {
        var dt = new DataTransfer();
        dt.items.add(f);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        sent = true;
      } catch (e) { /* 老浏览器不支持 DataTransfer 赋值时静默跳过 */ }
    }
    return sent;
  }
  function bindDropPaste() {
    var panel = document.getElementById('chatPanel');
    if (!panel || panel.__xcPcDropBound) return;
    panel.__xcPcDropBound = true;
    var overlay = document.createElement('div');
    overlay.className = 'xc-drop-overlay hidden';
    overlay.textContent = '松开鼠标，发送到当前会话';
    panel.appendChild(overlay);
    var depth = 0;
    panel.addEventListener('dragenter', function (e) {
      if (mode !== 'pc') return;
      e.preventDefault(); depth++;
      overlay.classList.remove('hidden');
    });
    panel.addEventListener('dragover', function (e) { if (mode === 'pc') e.preventDefault(); });
    panel.addEventListener('dragleave', function () {
      depth = Math.max(0, depth - 1);
      if (!depth) overlay.classList.add('hidden');
    });
    panel.addEventListener('drop', function (e) {
      if (mode !== 'pc') return;
      e.preventDefault(); depth = 0;
      overlay.classList.add('hidden');
      if (e.dataTransfer && !sendFiles(e.dataTransfer.files)) {
        try { if (typeof window.toast === 'function') window.toast('先打开一个会话，再拖文件进来发送'); } catch (err) {}
      }
    });
    document.addEventListener('paste', function (e) {
      if (mode !== 'pc' || !e.clipboardData) return;
      var files = [];
      var items = e.clipboardData.items || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file') { var f = items[i].getAsFile(); if (f) files.push(f); }
      }
      if (files.length && sendFiles(files)) e.preventDefault();
    });
  }

  function init() {
    if (document.body) {
      document.body.classList.toggle('pc-mode', mode === 'pc');
      document.body.classList.toggle('mobile-mode', mode === 'mobile');
    }
    injectButtons();
    bindDropPaste();
    /* 顶栏/导航栏可能被后加载模块重渲染，轻量补注入（只查按钮存在与否） */
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      injectButtons();
      if (tries >= 10 || document.querySelector('#chatListView .xc-viewmode-btn')) clearInterval(iv);
    }, 600);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.xcViewMode = {
    get: function () { return mode; },
    isPC: function () { return mode === 'pc'; },
    isNative: isNative,
    detectPC: detectPC,
    set: setMode,
    toggle: toggle,
    manualPref: manualPref
  };
})();
