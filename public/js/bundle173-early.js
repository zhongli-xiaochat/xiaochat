/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */

/* app-bootstrap.js */
try{
/* fix182 全局 $/esc 兜底（须在所有业务脚本之前）：app.js/admin.js 的 const $/esc
   被 bundle 的 try{} 块包住后只是块级作用域，不再是跨脚本词法全局；features 与 admin
   子模块里数百处裸 $('id')/esc() 因此抛 "$ is not a function" 并连锁打断切页与渲染。
   这里先挂 window.$/$id/esc 兜底，app.js 加载后会以自身定义覆盖（语义一致）。 */
(function () {
  if (typeof window.$ !== 'function') {
    window.$ = function (sel, root) {
      if (typeof sel === 'function') { /* jQuery 式 $(fn)：DOM 就绪回调 */
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sel);
        else setTimeout(sel, 0);
        return null;
      }
      if (!sel || typeof sel !== 'string') return sel || null;
      var r = root || document;
      if (/^[#.\[]/.test(sel) || /[\s>:+~]/.test(sel)) return r.querySelector(sel);
      return r.getElementById ? (r.getElementById(sel) || r.querySelector('#' + sel)) : r.querySelector('#' + sel);
    };
  }
  if (typeof window.$id !== 'function') window.$id = function (id) { return document.getElementById(id); };
  if (typeof window.esc !== 'function') {
    window.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  }
})();
/* 小聊 App 本地包 bootstrap（真应用 APK 专用）
 * 仅当页面运行在 App 本地源 https://appassets.androidplatform.net 时生效：
 *   - /api/、/admin/api/、/uploads/、/socket.io/ 的 fetch/XHR 请求经 Android 原生桥
 *     (window.XCBridge) 由 Java HttpURLConnection 代理到 https://example.com，
 *     绕开线上无 CORS 的限制，请求体/文件上传完整透传；
 *   - window.io 被包一层：默认直连 https://example.com（websocket 升级已实测被线上接受），
 *     polling 回退同样走桥代理，不受 CORS 影响；
 *   - 禁用 Service Worker（本地包不需要，且 SW 会绕开代理拦截）；
 *   - 代理连续失败时显示断网提示条（界面在本地，断网不白屏）。
 * 在普通浏览器（example.com 或本地调试）打开时，本脚本直接返回，不改变任何行为。
 */
(function () {
  'use strict';
  var APP_HOST = 'appassets.androidplatform.net';
  if (typeof location === 'undefined') return;
  /* (v1.10.2) 版本单一事实源：APK 内以原生桥读到的真实包版本为准（getAppVersion，
     PackageManager 读取 versionName/versionCode），绝不写死——旧版写死导致升版漏改、
     关于页长期停在旧号。桥不可用（旧包/网页）时 code=0/name=''，由 app-update.js
     走服务端 /api/version/current 补齐网页版版本。 */
  try {
    var nativeVer = null;
    try {
      var bridge = window.XCBridge || window.AndroidBridge;
      if (bridge && typeof bridge.getAppVersion === 'function') {
        var rawVer = bridge.getAppVersion();
        nativeVer = typeof rawVer === 'string' ? JSON.parse(rawVer) : rawVer;
      }
    } catch (e) { nativeVer = null; }
    window.__XC_VERSION__ = {
      code: nativeVer && nativeVer.code ? Number(nativeVer.code) || 0 : 0,
      name: nativeVer && nativeVer.name ? String(nativeVer.name) : '',
      app: (location.pathname || '').indexOf('/admin') === 0 ? 'admin' : 'user',
      inApp: location.hostname === APP_HOST,
      source: nativeVer && nativeVer.name ? 'native' : 'pending'
    };
  } catch (e) { /* 忽略 */ }
  /* ============================================================
     (v1.11.0 白屏修复) 首帧兜底三件套：深浅色同步 / 全局错误不白屏 /
     上次页面·会话·滚动恢复。err-report.js 在页面尾部才加载，覆盖不到
     首屏脚本错误，故这里在最早脚本里先装捕获；本段网页版同样生效。
     ============================================================ */

  /* (v1.17.3) 主题/吉祥物脏值自愈：非法值启动即清理回退默认，永不因配置崩溃/白屏。
     只动外观键，绝不碰令牌/登录数据。 */
  (function sanitizeAppearance() {
    try {
      var ok = { xc_theme: ['light','dark','pink','kitty','system'], xc_color_mode: ['light','dark','system'], /* (v1.17.4) pink/kitty 是合法皮肤，勿误删；system 保留兼容旧值 */
        xc_auto_theme: ['0','1'], xc_design_theme: ['0','1'], xc_glass: ['0','1'] };
      Object.keys(ok).forEach(function (k) {
        var v = localStorage.getItem(k);
        if (v != null && ok[k].indexOf(v) < 0) localStorage.removeItem(k);
      });
      ['xc_theme2','xc_theme_color_id','xc_accent'].forEach(function (k) {
        var v = localStorage.getItem(k);
        if (v != null && !/^[A-Za-z0-9_-]{1,64}$/.test(v) && !/^#[0-9A-Fa-f]{3,8}$/.test(v)) localStorage.removeItem(k);
      });
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var key = localStorage.key(i) || '';
        if (/^xc_v113_mascot_/.test(key)) {
          var mv = localStorage.getItem(key);
          if (mv !== 'naiwa') localStorage.removeItem(key);
        } else if (/^xc_mascot_decor_/.test(key)) {
          var dv = localStorage.getItem(key); /* (v1.17.4) 装饰开关 0/1 合法，勿当吉祥物 id 误删 */
          if (dv !== '0' && dv !== '1') localStorage.removeItem(key);
        } else if (/^xc_mascot_(?!custom_)/.test(key)) {
          var iv = localStorage.getItem(key);
          if (['naimiao','landou','custom'].indexOf(iv) < 0) localStorage.removeItem(key);
        } else if (/^xc_mascot_custom_/.test(key)) {
          var cv = localStorage.getItem(key) || '';
          if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(cv) || cv.length >= 900000) localStorage.removeItem(key);
        } else if (/^xc_v113_frog_laugh_/.test(key)) {
          try { var lv = JSON.parse(localStorage.getItem(key) || 'null'); if (!lv || typeof lv !== 'object') localStorage.removeItem(key); }
          catch (e) { localStorage.removeItem(key); }
        }
      }
    } catch (e) {}
  })();

  /* ---- 深浅色同步原生：窗口/WebView/闪屏背景与主题一致，深色冷启动不闪白 ---- */
  (function themeSync() {
    function isDark() {
      try {
        if ((location.pathname || '').indexOf('/admin') === 0) return false; /* 后台恒浅色 */
        var m = localStorage.getItem('xc_color_mode');
        if (m === 'dark') return true;
        if (m === 'light') return false;
        if (m === 'system') return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
        return localStorage.getItem('xc_theme') === 'dark';
      } catch (e) { return false; }
    }
    var last = null;
    function sync() {
      var d = isDark();
      /* 防卡死：值没变绝不写 DOM。旧实现每 2 秒无条件写 dataset+style，
         同值赋值同样产生 mutation 记录，惊动全站盯 documentElement/body
         的观察器各自全页扫描——后台/前台都白白烧主线程。 */
      if (d === last) return;
      last = d;
      try {
        document.documentElement.dataset.xcDark = d ? '1' : '0';
        document.documentElement.style.background = d ? '#121418' : '#F7F8FA';
      } catch (e) {}
      try {
        var b = window.XCBridge || window.AndroidBridge;
        if (b && typeof b.setUiTheme === 'function') b.setUiTheme(d ? 'dark' : 'light');
      } catch (e) { /* 旧包无此桥方法：原生保持浅色底，不影响功能 */ }
    }
    window.__xcSyncUiTheme = sync;
    sync();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') sync();
    });
    /* 主题切换在 app.js 里改 localStorage、无事件可听：2 秒轮询只读两个键，开销可忽略 */
    setInterval(sync, 2000);
  })();

  /* ---- 全局 JS 错误兜底 + 首帧骨架撤除 + 空白看门狗（绝不白屏） ---- */
  (function bootGuard() {
    var earlyErrors = window.__xcEarlyErrors = [];
    window.addEventListener('error', function (e) {
      try {
        var t = e && e.target;
        if (t && t !== window && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) {
          earlyErrors.push({ type: 'resource', src: String(t.src || t.href || '').slice(0, 200), at: Date.now() });
        } else if (e && e.message) {
          earlyErrors.push({ type: 'error', message: String(e.message).slice(0, 300), at: Date.now() });
        }
        if (earlyErrors.length > 20) earlyErrors.shift();
      } catch (_) {}
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
      try {
        var r = e && e.reason;
        earlyErrors.push({ type: 'rejection', message: String((r && r.message) || r || '').slice(0, 300), at: Date.now() });
        if (earlyErrors.length > 20) earlyErrors.shift();
      } catch (_) {}
    });

    var skelHidden = false;
    function hideSkeleton() {
      if (skelHidden) return;
      try {
        var s = document.getElementById('xcSkeleton');
        if (!s) {
          /* body 尚未解析到骨架：不能误判已撤，继续等轮询/硬兜底 */
          if (document.readyState === 'loading') return;
          skelHidden = true; return;
        }
        skelHidden = true;
        s.classList.add('xc-skel-hide');
        setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 200);
      } catch (e) {}
    }
    window.__xcHideSkeleton = hideSkeleton;
    /* (v1.11.3 白屏修复) 骨架撤除时机：旧逻辑 DOMContentLoaded+双 rAF 就撤，
       但 defer 的 app.js+bundle(2.4MB) 在 DCL 前执行堵主线程，首帧可能根本
       没绘出骨架就被撤了；无缓存 me 时 enterApp 还要等网络校验，撤早了
       露出的是空 appView = 白屏数秒。改为等真实内容就绪才撤：
       __xcEntered（已进主界面）或 #sideList 已有缓存会话行或已定版登录页；
       骨架本身已渲染真实会话行（index.html 内联脚本），等待期间看到的
       就是自己的消息列表。最长 5 秒硬撤，绝不无限盖。 */
    function skeletonReady() {
      try {
        if (window.__xcEntered) return true;
        if (document.documentElement.dataset.xcBoot === 'auth') return true; /* 登录页即首帧 */
        var sl = document.getElementById('sideList');
        if (sl && sl.children.length) return true; /* 缓存会话列表已渲染 */
        var av = document.getElementById('appView');
        if (av && !av.classList.contains('hidden') && window.__xcCachedListRendered) return true;
      } catch (e) {}
      return false;
    }
    var skelStart = Date.now();
    (function pollHide() {
      if (skelHidden) return;
      if (skeletonReady() || Date.now() - skelStart > 5000) { hideSkeleton(); return; }
      /* rAF 在 defer 长任务期间停摆、隐藏页也不触发：50ms 定时轮询兜底，
         检查只是两个 DOM 读取，开销可忽略；就绪后双 rAF 确保真实帧已绘再撤 */
      setTimeout(function () {
        if (skelHidden) return;
        if (skeletonReady()) {
          requestAnimationFrame(function () { requestAnimationFrame(hideSkeleton); });
          setTimeout(hideSkeleton, 300); /* rAF 被节流时也不拖 */
        } else pollHide();
      }, 50);
    })();
    setTimeout(hideSkeleton, 5000); /* 硬兜底：骨架绝不无限盖 */

    function visible(id) {
      var el = document.getElementById(id);
      return !!(el && !el.classList.contains('hidden') && el.offsetHeight > 0);
    }
    function isBlank() {
      if (visible('appView') || visible('authView') || visible('adminView') || visible('loginView')) return false;
      var b = document.body;
      return !b || !(b.innerText && b.innerText.trim());
    }
    function showBootError() {
      try {
        hideSkeleton();
        if (document.getElementById('xcBootError')) return;
        var dark = document.documentElement.dataset.xcDark === '1';
        var box = document.createElement('div');
        box.id = 'xcBootError';
        box.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;flex-direction:column;' +
          'align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;' +
          'font-family:sans-serif;background:' + (dark ? '#121418' : '#F7F8FA') +
          ';color:' + (dark ? '#F2F3F5' : '#2F3440');
        box.innerHTML = '<img src="/img/mascot/icon-naimiao.svg" alt="" style="width:84px;height:84px">' +
          '<div style="font-size:17px;font-weight:700">界面没能打开</div>' +
          '<div style="font-size:13px;opacity:.65">可能是资源加载异常，重新加载即可恢复，登录状态不会丢。</div>' +
          '<button type="button" style="padding:11px 34px;font-size:15px;border:0;border-radius:10px;' +
          'background:#2F3440;color:#fff">重新加载</button>';
        box.querySelector('button').addEventListener('click', function () { location.reload(); });
        (document.body || document.documentElement).appendChild(box);
      } catch (e) {}
    }
    window.__xcShowBootError = showBootError;
    /* 看门狗：8 秒仍空白 -> 自动重载一次（60 秒内只自动一次防循环）；
       再次仍空白/有令牌却 12 秒未进主界面（首屏 JS 崩）-> 露错误兜底带手动重载。 */
    setTimeout(function () {
      if (!isBlank()) return;
      var last = 0;
      try { last = Number(sessionStorage.getItem('xc_boot_autoreload_at') || 0); } catch (e) {}
      if (Date.now() - last > 60000) {
        try { sessionStorage.setItem('xc_boot_autoreload_at', String(Date.now())); } catch (e) {}
        location.reload();
      } else {
        showBootError();
      }
    }, 8000);
    setTimeout(function () {
      var isAdmin = (location.pathname || '').indexOf('/admin') === 0;
      if (isBlank()) { showBootError(); return; }
      if (isAdmin || window.__xcEntered || visible('authView')) return;
      var hasToken = false;
      try { hasToken = !!(localStorage.getItem('xc_token') || localStorage.getItem('xc_refresh')); } catch (e) {}
      if (hasToken && earlyErrors.length) showBootError();
    }, 12000);
  })();

  /* ---- 上次页面/会话/滚动保存与恢复（进程被回收/划掉重进恢复原界面） ---- */
  (function uiState() {
    if (!/^\/(index\.html)?$/.test(location.pathname || '/')) return; /* 仅用户端主界面 */
    var KEY = 'xc_ui_state_v1'; /* xc_* 键自动纳入多账号隔离封存 */
    var NAVS = ['chats', 'friends', 'wxdiscover', 'discover', 'moments', 'settings',
      'settingsdetail', 'albums', 'checkin', 'favorites', 'vault', 'about38', 'newfriends'];
    function uidOf() {
      try {
        var p = (localStorage.getItem('xc_token') || '').split('.');
        if (p.length >= 2) {
          var j = JSON.parse(atob(p[1].replace(/-/g, '+').replace(/_/g, '/')));
          var id = j.id != null ? j.id : (j.userId != null ? j.userId : (j.uid != null ? j.uid : j.sub));
          if (id != null) return String(id);
        }
      } catch (e) {}
      return '';
    }
    function load() {
      try {
        var o = JSON.parse(localStorage.getItem(KEY) || 'null');
        return o && typeof o === 'object' ? o : null;
      } catch (e) { return null; }
    }
    function save(patch) {
      try {
        if (!localStorage.getItem('xc_token') && !localStorage.getItem('xc_refresh')) return;
        var o = load() || {};
        Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
        o.uid = uidOf();
        o.at = Date.now();
        localStorage.setItem(KEY, JSON.stringify(o));
      } catch (e) {}
    }
    window.__xcSaveUiState = save;
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var nb = t.closest('[data-wx],[data-nav]');
      if (nb) {
        var nav = nb.getAttribute('data-wx') || nb.getAttribute('data-nav');
        if (nav && NAVS.indexOf(nav) >= 0) save({ nav: nav, chat: null });
        return;
      }
      var item = t.closest('#sideList .list-item[data-kind][data-id]');
      if (item) {
        save({ nav: 'chats', chat: { kind: item.getAttribute('data-kind'), id: Number(item.getAttribute('data-id')) } });
        return;
      }
      if (t.closest('#btnChatBack')) save({ chat: null });
    }, true);
    var scrollTimer = null;
    document.addEventListener('scroll', function (e) {
      var el = e.target;
      if (!el || !el.id) return;
      if (el.id !== 'sideList' && !(el.classList && el.classList.contains('scroll-page'))) return;
      if (scrollTimer) return;
      scrollTimer = setTimeout(function () {
        scrollTimer = null;
        var cur = load();
        var sc = (cur && cur.scroll) || {};
        sc[el.id] = el.scrollTop;
        save({ scroll: sc });
      }, 300);
    }, true);
    function snapshot() {
      try {
        var patch = {};
        var active = document.querySelector('#wxTabs button.active, .wx-rail-btn.active, .nav-btn.active');
        if (active) {
          var nav = active.getAttribute('data-wx') || active.getAttribute('data-nav');
          if (nav && NAVS.indexOf(nav) >= 0) patch.nav = nav;
        }
        var panel = document.getElementById('chatPanel');
        if (panel && panel.classList.contains('hidden')) patch.chat = null;
        var cur = load();
        var sc = (cur && cur.scroll) || {};
        var sl = document.getElementById('sideList');
        if (sl) sc.sideList = sl.scrollTop;
        document.querySelectorAll('.scroll-page:not(.hidden)').forEach(function (p) {
          if (p.id) sc[p.id] = p.scrollTop;
        });
        patch.scroll = sc;
        save(patch);
      } catch (e) {}
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') snapshot();
    });
    window.addEventListener('pagehide', snapshot);

    /* 恢复：enterApp 完成后执行一次；通知直达/缓存点击（__xcPendingChat）优先不抢 */
    var tries = 0;
    var iv = setInterval(function () {
      if (++tries > 150) { clearInterval(iv); return; }
      if (!window.__xcEntered || typeof window.switchNav !== 'function') return;
      if (window.__xcPendingChat) return;
      clearInterval(iv);
      var st = load();
      if (!st || !st.at || Date.now() - st.at > 7 * 864e5) return;
      if (st.uid && uidOf() && st.uid !== uidOf()) return; /* 防串号恢复 */
      try {
        if (st.chat && st.chat.id && typeof window.openChat === 'function') {
          window.openChat(st.chat.kind === 'group' ? 'group' : 'private', Number(st.chat.id));
        } else if (st.nav && st.nav !== 'chats' && NAVS.indexOf(st.nav) >= 0) {
          window.switchNav(st.nav);
        }
        var sc = st.scroll || {};
        var applyScroll = function () {
          Object.keys(sc).forEach(function (id) {
            var el = document.getElementById(id);
            if (el && typeof sc[id] === 'number' && sc[id] > 0) el.scrollTop = sc[id];
          });
        };
        requestAnimationFrame(applyScroll);
        setTimeout(applyScroll, 600);
        setTimeout(applyScroll, 1800); /* 列表静默同步重绘后滚动仍在 */
      } catch (e) {}
    }, 100);
  })();

  if (location.hostname !== APP_HOST) return;
  if (window.__XC_BOOTSTRAP__) return;
  window.__XC_BOOTSTRAP__ = true;
  window.__XC_APP__ = true;

  /* (R-update) 登录态原生备份（更新不掉登录的双保险）：
     覆盖安装同包名同签名时 App 数据本就保留；万一 WebView 数据被系统清理，
     启动时若 localStorage 令牌丢失但原生备份（XCBridge，Keystore 加密存本机）还在，
     自动恢复 xc_token/xc_refresh/xc_accounts（后台为 xc_admin_token）。
     备份只存本机、不上传；令牌每次变化即同步，退出登录（主键被删）即清备份。 */
  (function tokenBackup() {
    try {
      if (typeof window.XCBridge === 'undefined' || !window.XCBridge) return;
      var isAdmin = window.__XC_VERSION__ && window.__XC_VERSION__.app === 'admin';
      var appKey = isAdmin ? 'admin' : 'user';
      var KEYS = isAdmin ? ['xc_admin_token'] : ['xc_token', 'xc_refresh', 'xc_accounts'];
      var PRIMARY = isAdmin ? 'xc_admin_token' : 'xc_token';
      var canSave = typeof window.XCBridge.saveBackup === 'function';
      var canLoad = typeof window.XCBridge.loadBackup === 'function';
      if (!canSave && !canLoad) return;
      // 1) 启动恢复：主键不在才尝试（不动正常登录态）
      try {
        if (canLoad && !localStorage.getItem(PRIMARY)) {
          var raw = window.XCBridge.loadBackup(appKey);
          if (raw) {
            var obj = JSON.parse(raw);
            KEYS.forEach(function (k) { if (obj && typeof obj[k] === 'string' && obj[k]) localStorage.setItem(k, obj[k]); });
          }
        }
      } catch (e) { /* 恢复失败不阻断启动 */ }
      // 2) 变化同步：包装 Storage 写删，仅盯本页 localStorage 的目标键
      var timer = null;
      function sync() {
        if (!canSave) return;
        try {
          if (!localStorage.getItem(PRIMARY)) {
            if (typeof window.XCBridge.clearBackup === 'function') window.XCBridge.clearBackup(appKey);
            return;
          }
          var out = {};
          KEYS.forEach(function (k) { var v = localStorage.getItem(k); if (v) out[k] = v; });
          window.XCBridge.saveBackup(appKey, JSON.stringify(out));
        } catch (e) { /* 同步失败下次再试 */ }
      }
      function schedule() { if (timer) return; timer = setTimeout(function () { timer = null; sync(); }, 250); }
      try {
        var proto = window.Storage && window.Storage.prototype;
        if (proto && !proto.__xcBackupHook) {
          var rawSet = proto.setItem, rawRemove = proto.removeItem;
          proto.setItem = function (k, v) { var r = rawSet.apply(this, arguments); try { if (this === window.localStorage && KEYS.indexOf(String(k)) >= 0) schedule(); } catch (e) {} return r; };
          proto.removeItem = function (k) { var r = rawRemove.apply(this, arguments); try { if (this === window.localStorage && KEYS.indexOf(String(k)) >= 0) schedule(); } catch (e) {} return r; };
          proto.__xcBackupHook = true;
        }
      } catch (e) { /* 包装失败则走定时同步兜底 */ }
      sync();
      setInterval(sync, 15000);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') sync(); });
      window.__xcTokenBackupSync = sync;
    } catch (e) { /* 备份逻辑绝不影响主流程 */ }
  })();

  var REMOTE = 'https://example.com';
  var PROXY_PREFIXES = ['/api/', '/admin/api/', '/uploads/', '/socket.io/'];

  /* ---------------- App 内视口锁定（真机反馈：页面可缩放、比例过大） ----------------
   * 与原生侧 setLoadWithOverviewMode(false)/禁缩放配套：把 viewport 改为
   * device-width + 禁止用户缩放，保证 R11 布局档位在手机上命中 lay-mob。 */
  try {
    var VC = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
    var vm = document.querySelector('meta[name="viewport"]');
    if (vm) vm.setAttribute('content', VC);
    else if (document.head) {
      vm = document.createElement('meta'); vm.name = 'viewport'; vm.content = VC;
      document.head.appendChild(vm);
    }
  } catch (e) { /* 视口改写失败不影响主流程 */ }

  function isProxyPath(pathname) {
    for (var i = 0; i < PROXY_PREFIXES.length; i++) {
      if (pathname.indexOf(PROXY_PREFIXES[i]) === 0) return true;
    }
    return false;
  }
  // 返回需要代理的绝对线上 URL；不需要代理返回 null
  function proxyTarget(rawUrl) {
    var u;
    try { u = new URL(rawUrl, location.href); } catch (e) { return null; }
    if (u.hostname !== APP_HOST && u.hostname !== 'example.com') return null;
    if (!isProxyPath(u.pathname)) return null;
    return REMOTE + u.pathname + u.search;
  }

  /* ---------------- 断网提示 ---------------- */
  var netBar = null, failStreak = 0;
  function showNetBar(show) {
    try {
      if (show && !netBar) {
        netBar = document.createElement('div');
        netBar.id = 'xcNetBar';
        netBar.textContent = '网络已断开，数据加载失败，请检查网络后重试';
        netBar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;' +
          'background:#b3261e;color:#fff;font-size:13px;line-height:1.4;text-align:center;' +
          'padding:calc(6px + env(safe-area-inset-top,0px)) 12px 6px;box-shadow:0 1px 6px rgba(0,0,0,.25);pointer-events:none';
        (document.body || document.documentElement).appendChild(netBar);
      } else if (!show && netBar) {
        netBar.parentNode && netBar.parentNode.removeChild(netBar);
        netBar = null;
      }
    } catch (e) { /* 提示条失败不影响主流程 */ }
  }
  /* v1.23.43 全场景黑条根治：offline 事件/onLine 在 WebView 常误报，
     绝不凭事件直接弹条；只认真实请求连续失败>=3 次，任一成功立即撤条，
     显示后每 10 秒自动复探恢复即撤，不常驻、不遮挡操作（pointer-events none）。 */
  function noteNet(ok) {
    if (ok) { failStreak = 0; showNetBar(false); }
    else { failStreak++; if (failStreak >= 3) showNetBar(true); }
  }
  window.addEventListener('offline', function () { /* 只记录不弹条，等真实请求判定 */ });
  window.addEventListener('online', function () { failStreak = 0; showNetBar(false); });
  setInterval(function () { if (netBar && !document.hidden) {
    fetch('/api/perf/ping?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (r.ok) noteNet(true); }).catch(function () {});
  } }, 10000);

  /* ---------------- 禁用 Service Worker ---------------- */
  try {
    if ('serviceWorker' in navigator) {
      var swc = navigator.serviceWorker;
      if (swc.getRegistrations) swc.getRegistrations().then(function (regs) {
        regs.forEach(function (r) { try { r.unregister(); } catch (e) {} });
      }).catch(function () {});
      var fakeReg = {
        scope: location.origin + '/', installing: null, waiting: null, active: null,
        pushManager: {
          subscribe: function () { return Promise.reject(new Error('push unsupported in app')); },
          getSubscription: function () { return Promise.resolve(null); }
        },
        addEventListener: function () {}, removeEventListener: function () {},
        update: function () { return Promise.resolve(); },
        unregister: function () { return Promise.resolve(true); },
        showNotification: function () { return Promise.resolve(); },
        getNotifications: function () { return Promise.resolve([]); }
      };
      swc.register = function () { return Promise.resolve(fakeReg); };
      try {
        Object.defineProperty(swc, 'ready', { configurable: true, get: function () { return Promise.resolve(fakeReg); } });
      } catch (e) { /* ready 保持原生：无注册时永不 resolve，相关通知流程静默挂起，可接受 */ }
    }
  } catch (e) { /* 忽略 */ }

  /* ---------------- 原生桥请求 ---------------- */
  var bridgeSeq = 0;
  var bridgePending = Object.create(null);
  window.__xcBridgeCb = function (id, payloadB64) {
    var entry = bridgePending[id];
    if (!entry) return;
    delete bridgePending[id];
    try {
      var json = JSON.parse(decodeURIComponent(escape(window.atob(payloadB64))));
      if (json && json.error) { entry.reject(new Error(json.error)); }
      else entry.resolve(json);
    } catch (e) { entry.reject(e); }
  };
  function bridgeAvailable() {
    return typeof window.XCBridge !== 'undefined' && window.XCBridge && typeof window.XCBridge.request === 'function';
  }
  // spec: {method,url,headers:[[k,v]..],bodyType,body,parts}
  function bridgeRequest(spec) {
    return new Promise(function (resolve, reject) {
      if (!bridgeAvailable()) { reject(new TypeError('Failed to fetch')); return; }
      var id = ++bridgeSeq;
      /* 防卡死硬超时：旧实现无超时，原生桥不回调（服务端挂起/Java 线程池
         耗尽）时 Promise 永不 settle，功能页无限转圈、点什么都没反应。
         GET 30 秒、写/上传 120 秒（大文件慢网留余量）；超时后迟到回调
         因 entry 已删被忽略，不会串话。 */
      var timeoutMs = (!spec.method || spec.method === 'GET' || spec.method === 'HEAD') ? 30000 : 120000;
      var timer = setTimeout(function () {
        if (bridgePending[id]) {
          delete bridgePending[id];
          noteNet(false);
          reject(new TypeError('请求超时，请检查网络后重试'));
        }
      }, timeoutMs);
      bridgePending[id] = {
        resolve: function (v) { clearTimeout(timer); resolve(v); },
        reject: function (e) { clearTimeout(timer); reject(e); }
      };
      try { window.XCBridge.request(id, JSON.stringify(spec)); }
      catch (e) { delete bridgePending[id]; clearTimeout(timer); reject(e); }
    });
  }

  function b64FromBuffer(buf) {
    var bytes = new Uint8Array(buf), out = '', CHUNK = 0x8000;
    for (var i = 0; i < bytes.length; i += CHUNK) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return window.btoa(out);
  }
  function bufferFromB64(b64) {
    var bin = window.atob(b64 || ''), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function headersToPairs(h) {
    var pairs = [];
    if (!h) return pairs;
    if (typeof Headers !== 'undefined' && h instanceof Headers) {
      h.forEach(function (v, k) { pairs.push([k, v]); });
    } else if (Array.isArray(h)) {
      h.forEach(function (p) { pairs.push([String(p[0]), String(p[1])]); });
    } else if (typeof h === 'object') {
      Object.keys(h).forEach(function (k) { pairs.push([k, String(h[k])]); });
    }
    return pairs;
  }

  // 把 fetch/XHR 的 body 统一转成桥 spec
  function encodeBody(body) {
    if (body == null) return Promise.resolve({ bodyType: 'none' });
    if (typeof body === 'string') return Promise.resolve({ bodyType: 'text', body: body });
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      var parts = [], jobs = [];
      body.forEach(function (value, name) {
        if (typeof Blob !== 'undefined' && value instanceof Blob) {
          var part = { name: name, type: 'file', filename: value.name || 'blob', contentType: value.type || 'application/octet-stream' };
          parts.push(part);
          jobs.push(value.arrayBuffer().then(function (buf) { part.dataB64 = b64FromBuffer(buf); }));
        } else {
          parts.push({ name: name, type: 'field', value: String(value) });
        }
      });
      return Promise.all(jobs).then(function () { return { bodyType: 'formdata', parts: parts }; });
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return Promise.resolve({ bodyType: 'text', body: body.toString() });
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return body.arrayBuffer().then(function (buf) {
        return { bodyType: 'base64', body: b64FromBuffer(buf), contentType: body.type || '' };
      });
    }
    if (body instanceof ArrayBuffer) return Promise.resolve({ bodyType: 'base64', body: b64FromBuffer(body) });
    if (ArrayBuffer.isView && ArrayBuffer.isView(body)) {
      return Promise.resolve({ bodyType: 'base64', body: b64FromBuffer(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)) });
    }
    return Promise.resolve({ bodyType: 'text', body: String(body) });
  }

  /* ---------------- fetch 覆写 ---------------- */
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch) {
    window.fetch = function (input, init) {
      var rawUrl, method = 'GET', headers = [], body = null, redirect = 'follow';
      try {
        if (typeof Request !== 'undefined' && input instanceof Request) {
          rawUrl = input.url; method = input.method || 'GET';
          headers = headersToPairs(input.headers); redirect = input.redirect || 'follow';
          if (init && init.body !== undefined) body = init.body;
          else if (method !== 'GET' && method !== 'HEAD') {
            // 克隆 Request 读取 body（原请求未被消费，可安全 clone）
            body = null; // 在下方异步读取
            var cloned = input.clone();
            return cloned.arrayBuffer().then(function (buf) {
              var b = buf.byteLength ? { bodyType: 'base64', body: b64FromBuffer(buf) } : { bodyType: 'none' };
              return doFetch(rawUrl, method, headers, b, redirect, init);
            }).catch(function () { return doFetch(rawUrl, method, headers, { bodyType: 'none' }, redirect, init); });
          }
        } else {
          rawUrl = String(input);
        }
        if (init) {
          if (init.method) method = String(init.method).toUpperCase();
          if (init.headers) headers = headersToPairs(init.headers);
          if (init.body !== undefined) body = init.body;
          if (init.redirect) redirect = init.redirect;
        }
      } catch (e) { return nativeFetch(input, init); }

      var target = proxyTarget(rawUrl);
      if (!target) return nativeFetch(input, init);
      return encodeBody(body).then(function (enc) {
        return doFetch(rawUrl, method, headers, enc, redirect, init);
      });
    };
  }
  function doFetch(rawUrl, method, headerPairs, encBody, redirect, init) {
    var target = proxyTarget(rawUrl);
    if (!target) return nativeFetch(rawUrl, init);
    var spec = { method: method, url: target, headers: headerPairs, followRedirects: redirect !== 'manual' };
    Object.keys(encBody).forEach(function (k) { spec[k] = encBody[k]; });
    return bridgeRequest(spec).then(function (res) {
      noteNet(true);
      var hdrs = new Headers();
      (res.headers || []).forEach(function (p) { try { hdrs.append(p[0], p[1]); } catch (e) {} });
      var buf = bufferFromB64(res.bodyB64);
      var body = (res.status === 204 || res.status === 304) ? null : buf;
      var resp = new Response(body, { status: res.status, statusText: res.statusText || '', headers: hdrs });
      try { Object.defineProperty(resp, 'url', { value: res.url || target }); } catch (e) {}
      return resp;
    }, function (err) {
      noteNet(false);
      throw new TypeError('Failed to fetch');
    });
  }

  /* ---------------- XMLHttpRequest 覆写（仅代理前缀） ---------------- */
  var NativeXHR = window.XMLHttpRequest;
  if (NativeXHR) {
    function XCAppXHR() {
      this.readyState = 0; this.status = 0; this.statusText = '';
      this.response = null; this.responseText = ''; this.responseXML = null;
      this.responseType = ''; this.timeout = 0; this.withCredentials = false;
      this.upload = { addEventListener: function () {}, removeEventListener: function () {} };
      this._headers = {}; this._respHeaders = [];
      this._listeners = {};
    }
    XCAppXHR.UNSENT = 0; XCAppXHR.OPENED = 1; XCAppXHR.HEADERS_RECEIVED = 2; XCAppXHR.LOADING = 3; XCAppXHR.DONE = 4;
    XCAppXHR.prototype.addEventListener = function (type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn);
    };
    XCAppXHR.prototype.removeEventListener = function (type, fn) {
      var l = this._listeners[type] || []; var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
    };
    XCAppXHR.prototype._fire = function (type, ev) {
      var handler = this['on' + type];
      if (typeof handler === 'function') { try { handler.call(this, ev || {}); } catch (e) {} }
      var l = (this._listeners[type] || []).slice();
      for (var i = 0; i < l.length; i++) { try { l[i].call(this, ev || {}); } catch (e) {} }
    };
    XCAppXHR.prototype.open = function (method, url, async) {
      this._method = String(method || 'GET').toUpperCase();
      this._url = String(url);
      this._target = proxyTarget(this._url);
      if (!this._target) {
        // 非代理请求：退回原生 XHR 实现
        var n = new NativeXHR();
        this._native = n;
        var self = this;
        n.onreadystatechange = function () {
          self.readyState = n.readyState; self.status = n.status; self.statusText = n.statusText;
          self.responseText = n.responseText; self.response = n.response; self.responseXML = n.responseXML;
          self._fire('readystatechange');
          if (n.readyState === 4) { self._fire(n.status >= 200 && n.status < 400 ? 'load' : 'load'); self._fire('loadend'); }
        };
        n.onload = function () { self._fire('load'); };
        n.onerror = function () { self._fire('error'); };
        n.open(method, url, async !== false);
        return;
      }
      this.readyState = 1; this._fire('readystatechange');
    };
    XCAppXHR.prototype.setRequestHeader = function (k, v) {
      if (this._native) { this._native.setRequestHeader(k, v); return; }
      this._headers[k] = v;
    };
    XCAppXHR.prototype.getResponseHeader = function (k) {
      if (this._native) return this._native.getResponseHeader(k);
      var lk = String(k).toLowerCase();
      for (var i = 0; i < this._respHeaders.length; i++) {
        if (this._respHeaders[i][0].toLowerCase() === lk) return this._respHeaders[i][1];
      }
      return null;
    };
    XCAppXHR.prototype.getAllResponseHeaders = function () {
      if (this._native) return this._native.getAllResponseHeaders();
      return this._respHeaders.map(function (p) { return p[0] + ': ' + p[1]; }).join('\r\n') + '\r\n';
    };
    XCAppXHR.prototype.abort = function () {
      if (this._native) { this._native.abort(); return; }
      this._aborted = true; this._fire('abort'); this._fire('loadend');
    };
    XCAppXHR.prototype.send = function (body) {
      if (this._native) {
        var self = this;
        this._native.responseType = this.responseType;
        if (this.upload) { /* 原生 upload 监听由调用方直接挂在真 XHR 上时不经过本类，属可接受降级 */ }
        this._native.send(body); return;
      }
      var self = this;
      this._fire('loadstart');
      var pairs = Object.keys(this._headers).map(function (k) { return [k, String(self._headers[k])]; });
      encodeBody(body == null ? null : body).then(function (enc) {
        var spec = { method: self._method, url: self._target, headers: pairs, followRedirects: true };
        Object.keys(enc).forEach(function (k) { spec[k] = enc[k]; });
        return bridgeRequest(spec);
      }).then(function (res) {
        if (self._aborted) return;
        noteNet(true);
        self.status = res.status; self.statusText = res.statusText || '';
        self._respHeaders = res.headers || [];
        self.readyState = 2; self._fire('readystatechange');
        var buf = bufferFromB64(res.bodyB64);
        var text = '';
        try { text = new TextDecoder('utf-8').decode(buf); } catch (e) { text = ''; }
        self.readyState = 3; self._fire('readystatechange');
        if (self.responseType === 'json') { try { self.response = JSON.parse(text); } catch (e) { self.response = null; } self.responseText = text; }
        else if (self.responseType === 'blob') { self.response = new Blob([buf], { type: self.getResponseHeader('content-type') || '' }); self.responseText = text; }
        else if (self.responseType === 'arraybuffer') { self.response = buf; self.responseText = text; }
        else { self.response = text; self.responseText = text; }
        self.readyState = 4; self._fire('readystatechange');
        self._fire('progress', { lengthComputable: true, loaded: buf.byteLength, total: buf.byteLength });
        self._fire('load'); self._fire('loadend');
      }, function (err) {
        if (self._aborted) return;
        noteNet(false);
        self.readyState = 4; self._fire('readystatechange');
        self._fire('error'); self._fire('loadend');
      });
    };
    window.XMLHttpRequest = XCAppXHR;
  }

  /* ---------------- Socket.IO 直连线上 ---------------- */
  var realIo = undefined;
  function wrapIo(orig) {
    if (!orig || orig.__xcWrapped) return orig;
    function wrapped(url, opts) {
      if (url != null && typeof url === 'object') { opts = url; url = null; }
      opts = opts || {};
      if (!url) url = REMOTE;
      if (!opts.transports) opts.transports = ['websocket', 'polling'];
      return orig.call(this, url, opts);
    }
    try {
      Object.keys(orig).forEach(function (k) { wrapped[k] = orig[k]; });
    } catch (e) {}
    wrapped.connect = wrapped;
    wrapped.__xcWrapped = true;
    return wrapped;
  }
  try {
    Object.defineProperty(window, 'io', {
      configurable: true, enumerable: true,
      get: function () { return realIo; },
      set: function (fn) { realIo = wrapIo(fn); }
    });
  } catch (e) {
    // 极少数环境 defineProperty 失败：退回轮询补丁
    var iv = setInterval(function () {
      if (window.io && !window.io.__xcWrapped) { var w = wrapIo(window.io); if (w) window.io = w; clearInterval(iv); }
    }, 50);
    setTimeout(function () { clearInterval(iv); }, 10000);
  }
})();

}catch(e){console.error('[bundle173] app-bootstrap.js',e)}

/* token1249.js */
try{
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

}catch(e){console.error('[bundle173] token1249.js',e)}

/* pc-mode.js */
try{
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

}catch(e){console.error('[bundle173] pc-mode.js',e)}

/* perf111.js */
try{
/* ============================================================
 * (v1.11) 全面流畅度引擎 perf111 —— 必须尽早加载：
 *   顺序 = app-bootstrap.js（APK fetch 代理）之后、theme-color.js 之前。
 *   这样 MutationObserver / fetch / setInterval 的包装赶在
 *   app.js + bundle-features.js（2.37MB）之前生效。
 *
 * 做五件事，全部可单独关停（回退见文末）：
 *  1) MutationObserver 回调合并到 rAF 批量执行。
 *     根因：全站 39 处观察器、其中 13 处盯 document.body/documentElement
 *     subtree，任何一次渲染都会惊动全部观察器各自全页 querySelectorAll；
 *     一次入口打开常伴随多轮 await+重渲染 = 一帧内多批微任务回调。
 *     合并后每观察器每帧至多回调一次，records 顺序与内容不变。
 *  2) fetch GET 合并去重 + 白名单分层 TTL 缓存（stale-while-revalidate）
 *     + localStorage 持久化（v1.11.3）：冷启动命中持久化缓存秒回、
 *     后台刷新对齐，断网回退 stale 不报错；写操作按域失效内存+持久化
 *     （发消息只清会话域，不再全清导致点什么都像重新加载）。
 *     根因：同一入口常被多个模块并发拉同一接口；发现页等入口每次
 *     打开都等网络，冷启动内存缓存全丢又全量重拉。只缓存安全只读
 *     展示接口；auth/钱包/支付/人脸/股票等敏感实时接口永不缓存
 *     （仅在途去重），操作永远以服务端为准。
 *  3) setInterval 后台暂停：≥1000ms 的轮询（全站 113 处、bundle 96 处）
 *     页面隐藏时暂停、回前台错峰重启，避免后台空转与回前台齐射。
 *     <1000ms（动画/通话计时类）不碰。
 *  4) 点击即时按下态 + 图片 lazy 全局兜底：点下去立刻有反应；
 *     动态插入的 <img> 默认 loading=lazy/decoding=async（首屏吉祥物除外）。
 *  5) 埋点 window.__xcPerf：长任务、点击→下一帧耗时、fetch/MO 计数，
 *     供真机验收（控制台执行 __xcPerf.summary()）。
 *  6) storage-backup.js（178KB）懒加载桩：首点入口或浏览器空闲时加载，
 *     不再进启动同步链（index.html 已移除其 script 标签）。
 *
 * 回退：localStorage.setItem('xc_perf111_off','1') 后刷新 = 本文件整体
 *   不生效（但 storage 懒加载桩也不装，存储入口将无响应——回退时须同时
 *   恢复 index.html 的 storage-backup script 标签，或改用分项开关：
 *   xc_perf111_off_mo / _fetch / _interval / _press 任一置 '1' 只关该项）。
 * ============================================================ */
(function () {
  'use strict';
  if (window.__xcPerf111) return;
  function lsOff(k) { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } }
  if (lsOff('xc_perf111_off')) return;
  window.__xcPerf111 = true;

  var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  var perf = window.__xcPerf = {
    v: '1.11',
    marks: {},            // name -> ms since perf111 load
    longtasks: [],        // {at, dur} 最近 50 条（>50ms 主线程长任务）
    clicks: [],           // {label, downToPaintMs, at} 最近 50 条
    mo: { created: 0, nativeBatches: 0, flushed: 0, records: 0, coalesced: 0 },
    fetch: { hit: 0, stale: 0, dedupe: 0, miss: 0, writeClear: 0, bypass: 0 },
    interval: { wrapped: 0, paused: 0, resumed: 0 },
    /* 防卡死护栏计数（真机验收看这里：stormThrottled>0 说明有观察器在自触发风暴） */
    guard: { moStormThrottled: 0, moDroppedRecords: 0, moDeferred: 0, moSlowCb: 0,
      fetchInflightEvicted: 0, fetchTimeout: 0, intervalThrowStopped: 0, wrapperFallback: 0 },
    mark: function (name) { perf.marks[name] = Math.round(now() - t0); },
    summary: function () {
      var lt = perf.longtasks;
      var ck = perf.clicks.map(function (c) { return c.downToPaintMs; }).sort(function (a, b) { return a - b; });
      return {
        marks: perf.marks,
        longtaskCount: lt.length,
        longtaskTotalMs: lt.reduce(function (s, x) { return s + x.dur; }, 0),
        longtaskMaxMs: lt.reduce(function (s, x) { return Math.max(s, x.dur); }, 0),
        clickMedianMs: ck.length ? ck[Math.floor(ck.length / 2)] : null,
        clickMaxMs: ck.length ? ck[ck.length - 1] : null,
        mo: perf.mo, fetch: perf.fetch, interval: perf.interval, guard: perf.guard,
        lastClicks: perf.clicks.slice(-10),
      };
    },
  };
  perf.mark('perf111');

  /* ---------- 5) 长任务 / 生命周期埋点 ---------- */
  try {
    if (window.PerformanceObserver) {
      var po = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          perf.longtasks.push({ at: Math.round(e.startTime), dur: Math.round(e.duration) });
          if (perf.longtasks.length > 50) perf.longtasks.shift();
        });
      });
      po.observe({ entryTypes: ['longtask'] });
    }
  } catch (e) {}
  document.addEventListener('DOMContentLoaded', function () { perf.mark('domContentLoaded'); });
  window.addEventListener('load', function () { perf.mark('windowLoad'); });

  /* ============================================================
   * 1) MutationObserver 合并到 rAF
   * 语义保持：回调收到 (records, observer)；records 为原生记录原样
   *   按序拼接；disconnect() 丢弃待发记录（同原生）；takeRecords()
   *   返回待发+原生未发记录并清空（同原生）；observe 可重复调用/
   *   disconnect 后再 observe（委托原生）。
   * 唯一可观察差异：回调时机从微任务推迟到下一帧（≤1 帧，隐藏页
   *   rAF 不触发时由 60ms 定时器兜底）。依赖「微任务内同步改 DOM
   *   再读」的代码本就不存在（原生回调也是异步的）。
   * ============================================================ */
  var NativeMO = window.MutationObserver;
  if (NativeMO && !lsOff('xc_perf111_off_mo')) {
    var pending = new Set();   // 有待发记录的包装观察器
    var rafId = 0, timerId = 0, flushing = false;
    /* 防卡死护栏参数：
       - FLUSH_BUDGET_MS：一帧内观察器回调总预算，超了把剩余观察器推迟到下一帧，
         先让输入/绘制/聊天发送跑（原实现一帧内同步跑完全部 ~44 个观察器，
         每个全页扫描时单帧可达数百 ms，表现为点什么都卡半天）。
       - 风暴熔断：同一观察器 1 秒内回调 >40 次（正常合并后上限约 60/秒，
         持续贴上限 = 回调里写 DOM 自触发）→ 限速到 250ms 一次，记录合并
         不丢弃（队列超上限才丢最旧并计数），风暴停后自动恢复。
       - 调度去重：rAF 与 60ms 兜底定时器二选一执行，执行方必须取消另一方；
         旧实现 rAF 先跑时不清定时器，孤儿定时器不断累积并反过来取消新 rAF，
         持续变更时回调被放大到约 1000 次/秒（无头复现 2090 次/2 秒）。 */
    var FLUSH_BUDGET_MS = 10, STORM_PER_SEC = 40, STORM_THROTTLE_MS = 250, QUEUE_CAP = 5000;
    function scheduleFlush() {
      if (rafId || timerId) return;
      var done = false;
      var run = function () {
        if (done) return;
        done = true;
        if (rafId && window.cancelAnimationFrame) cancelAnimationFrame(rafId);
        if (timerId) clearTimeout(timerId);
        rafId = 0; timerId = 0;
        flush();
      };
      if (window.requestAnimationFrame) rafId = requestAnimationFrame(run);
      /* 隐藏页/息屏 rAF 停摆：定时器兜底，保证回调最终送达 */
      timerId = setTimeout(run, 60);
    }
    function flush() {
      if (flushing) { scheduleFlush(); return; } // 防重入：回调内手动 flush 只排下一帧
      if (!pending.size) return;
      flushing = true;
      try {
        var batch = Array.from(pending);
        pending.clear();
        var deadline = now() + FLUSH_BUDGET_MS;
        for (var i = 0; i < batch.length; i++) {
          var w = batch[i];
          if (!w._queue.length) continue;
          /* 时间切片：已跑满预算且后面还有观察器 → 剩余推迟下一帧（不丢记录） */
          if (i > 0 && now() > deadline) {
            for (var j = i; j < batch.length; j++) {
              if (batch[j]._queue.length) { pending.add(batch[j]); perf.guard.moDeferred++; }
            }
            scheduleFlush();
            break;
          }
          /* 风暴限速中：本帧不回调，记录继续合并，250ms 后再发 */
          var tNow = now();
          if (w._throttleUntil && tNow < w._throttleUntil) {
            pending.add(w);
            setTimeout(scheduleFlush, Math.max(16, w._throttleUntil - tNow));
            continue;
          }
          var records = w._queue;
          w._queue = [];
          perf.mo.flushed++;
          perf.mo.records += records.length;
          /* 风暴检测：滚动 1 秒窗口回调次数 */
          w._flushTimes = (w._flushTimes || []).filter(function (t) { return tNow - t < 1000; });
          w._flushTimes.push(tNow);
          if (w._flushTimes.length > STORM_PER_SEC) {
            w._throttleUntil = tNow + STORM_THROTTLE_MS;
            w._flushTimes = [];
            perf.guard.moStormThrottled++;
          }
          var cbStart = now();
          try { w._cb(records, w); }
          catch (err) {
            /* 同原生：单个观察器抛错不影响其它观察器；异步重抛供 err-report 捕获 */
            setTimeout(function () { throw err; }, 0);
          }
          if (now() - cbStart > 80) perf.guard.moSlowCb++;
        }
      } finally { flushing = false; }
      /* 回调内产生的新变更已进 pending：确保下一帧送达（不靠新 mutation 再触发调度，
         因为 scheduleFlush 在 flushing 期间可能已被上面的防重入分支排好，这里兜底） */
      if (pending.size) {
        var tEnd = now(), anyReady = false;
        pending.forEach(function (w) { if (!w._throttleUntil || tEnd >= w._throttleUntil) anyReady = true; });
        if (anyReady) scheduleFlush(); // 全被限速时靠限速分支的定时器唤醒，不空转帧
      }
    }
    function PerfMO(callback) {
      if (!(this instanceof PerfMO)) throw new TypeError("Failed to construct 'MutationObserver': Please use the 'new' operator.");
      var self = this;
      this._cb = callback;
      this._queue = [];
      this._native = new NativeMO(function (records) {
        perf.mo.nativeBatches++;
        if (self._queue.length) perf.mo.coalesced++;
        for (var i = 0; i < records.length; i++) self._queue.push(records[i]);
        /* 队列上限：风暴/限速期间记录只合并不无限堆积（records 持有节点引用，
           无上限会把内存和单次回调成本一起拖爆）；超限丢最旧并计数留痕 */
        if (self._queue.length > QUEUE_CAP) {
          var drop = self._queue.length - QUEUE_CAP;
          self._queue.splice(0, drop);
          perf.guard.moDroppedRecords += drop;
        }
        pending.add(self);
        scheduleFlush();
      });
      perf.mo.created++;
    }
    PerfMO.prototype = Object.create(NativeMO.prototype);
    PerfMO.prototype.constructor = PerfMO;
    PerfMO.prototype.observe = function (target, options) { return this._native.observe(target, options); };
    PerfMO.prototype.disconnect = function () {
      this._queue = [];
      pending.delete(this);
      return this._native.disconnect();
    };
    PerfMO.prototype.takeRecords = function () {
      var queued = this._queue;
      this._queue = [];
      pending.delete(this);
      var rest = this._native.takeRecords();
      return queued.concat(rest);
    };
    window.MutationObserver = PerfMO;
    perf._flushMO = flush; // 验收/自测用：手动刷一帧
  }

  /* ============================================================
   * 2) fetch GET 去重 + 白名单 SWR 缓存 + localStorage 持久化 (v1.11.3)
   * - 在途去重：所有 GET /api/*（除导出/下载/流式与带 signal 的请求）
   *   同账号+同 URL 并发只发一次，各调用方拿到各自独立的 Response。
   * - TTL 缓存：仅 CACHE_TIERS 白名单（只读展示类，分层 fresh/stale）；
   *   fresh 直接返回，fresh–stale 返回缓存并后台刷新（SWR），超 stale
   *   走网络、失败回退 stale。敏感接口见 NEVER_CACHE，永不缓存。
   * - 持久化：cacheable 200 响应落 localStorage（单条≤128KB、总量
   *   ≤900KB、≤60 条最旧淘汰），冷启动载入秒回，不再全量重拉。
   * - 失效：非 GET /api/* 写前+写后按域清内存+持久化+在途（见
   *   writeDomains），杜绝「写后读到写前数据」，又不误伤无关入口；
   *   登录/注册/改密等账号级写全清，令牌刷新不失效。
   * - 账号隔离：key 含 JWT uid 哈希（不存明文令牌，刷新轮换仍命中）；
   *   切号后旧账号缓存永不命中。
   * - 只缓存 200 且 body ≤512KB（持久化 ≤128KB）；非 200 不缓存。
   * ============================================================ */
  /* (v1.11.3) 分层 TTL：[路径前缀, freshMs, staleMs]
   * fresh 内直接命中不发请求；fresh–stale 秒回缓存+后台刷新回填；
   * 超 stale 走网络，网络失败/超时回退 stale（断网不报错、不白屏）。
   * 会话/好友/群等易变列表 fresh 只给 4 秒（切页来回不重拉），
   * stale 放宽到天级只为冷启动秒开+断网兜底，后台刷新随即对齐；
   * 操作类接口永不走缓存、永远以服务端为准（见 NEVER_CACHE）。 */
  var DAY_MS = 864e5;
  var CACHE_TIERS = [
    /* 易变列表：冷启动/切页秒开，后台静默对齐 */
    ['/api/messages/conversations', 4000, 7 * DAY_MS],
    ['/api/friends/list', 4000, 7 * DAY_MS],
    ['/api/friends/groups', 15000, 7 * DAY_MS],
    ['/api/friends/requests/count', 4000, DAY_MS],
    ['/api/groups/mine', 4000, 7 * DAY_MS],
    ['/api/classes/mine', 15000, DAY_MS],
    /* 发现/动态入口 */
    ['/api/moments/discover', 15000, DAY_MS],
    ['/api/moments/feed', 15000, DAY_MS],
    ['/api/moments/following', 15000, DAY_MS],
    ['/api/moments/hot', 30000, DAY_MS],
    ['/api/moments/videos', 15000, DAY_MS],
    ['/api/moments/local', 15000, DAY_MS],
    ['/api/albums', 15000, DAY_MS],
    ['/api/favorites', 15000, DAY_MS],
    ['/api/checkin/status', 15000, DAY_MS],
    ['/api/checkin/calendar', 60000, DAY_MS],
    ['/api/announcements/latest', 60000, 7 * DAY_MS],
    ['/api/mascot/library', 60000, 7 * DAY_MS],
    /* 设置/配置/静态展示类 */
    ['/api/permission/config', 60000, 7 * DAY_MS],
    ['/api/agreement/list', 300000, 7 * DAY_MS],
    ['/api/agreement/pending', 15000, DAY_MS],
    ['/api/f31/config', 60000, 7 * DAY_MS],
    ['/api/f26/map-config', 300000, 7 * DAY_MS],
    ['/api/dressup/items', 60000, 7 * DAY_MS],
    ['/api/changelog', 300000, 7 * DAY_MS],
    ['/api/version/current', 60000, DAY_MS],
    ['/api/stickers', 60000, 7 * DAY_MS],
    ['/api/f10/news', 60000, DAY_MS],
    ['/api/deposit/products', 60000, 7 * DAY_MS],
    ['/api/shop/items', 60000, 7 * DAY_MS],
    ['/api/f14/svip/state', 30000, DAY_MS],
    ['/api/novels', 30000, DAY_MS],
    ['/api/board', 30000, DAY_MS],
    ['/api/follows', 15000, DAY_MS],
    ['/api/membership/plans', 60000, 7 * DAY_MS],
    ['/api/retention/tasks', 30000, DAY_MS],
    ['/api/retention/achievements', 60000, DAY_MS],
    ['/api/classes', 15000, DAY_MS],
    ['/api/moments', 15000, DAY_MS],
  ];
  /* 永不缓存（敏感/实时/操作前置校验）：钱包余额、支付、人脸、登录态、
   * 股票/彩票/贷款/税务、存款持有、票据、保险箱、位置、聊天记录本体。
   * 即使未来 CACHE_TIERS 误加了重叠前缀，这里也先行拦截。 */
  var NEVER_CACHE = [
    '/api/wallet', '/api/pay', '/api/face', '/api/auth', '/api/stock',
    '/api/lottery', '/api/loan', '/api/tax', '/api/deposit/mine',
    '/api/vault', '/api/location', '/api/tickets', '/api/f46',
    '/api/messages/private', '/api/messages/group', '/api/messages/sync',
    '/api/messages/search', '/api/merchant/orders', '/api/orders',
  ];
  /* 永不缓存（也不在途去重）：导出/下载/流/一次性票据类 */
  var NO_DEDUPE = ['/api/auth/export', '/api/app/download', '/api/export', '/download'];
  var MAX_ENTRIES = 80, MAX_BODY = 512 * 1024;
  /* (v1.11.3) 持久化层：cacheable 响应落 localStorage，冷启动载入秒回。
   * 单条 ≤128KB、总量 ≤900KB 字符、≤60 条，超限按最旧淘汰防爆配额；
   * 键 = 前缀+哈希(账号哈希|URL)，不存令牌明文；账号哈希取 JWT 载荷
   * uid 的哈希，令牌刷新轮换不失效、切号永不串号命中。 */
  var PERSIST_PREFIX = 'xc_pcache_v1_';
  var MAX_PERSIST_BODY = 128 * 1024, MAX_PERSIST_TOTAL = 900 * 1024;
  var MAX_PERSIST_ENTRIES = 60, FALLBACK_MAX_AGE = 30 * DAY_MS;
  var cache = new Map();     // key -> {t, status, statusText, headers, body}
  var inflight = new Map();  // key -> {p, at}
  var invalidAt = {};        // 失效域 -> 时间戳，防写前在途 GET 回填旧数据
  perf.fetch.persistHit = 0; perf.fetch.persistWrite = 0;
  perf.fetch.offlineFallback = 0; perf.fetch.persistEvict = 0;

  function hashStr(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  /* 账号隔离键：JWT 载荷 uid 哈希（刷新令牌轮换后仍命中同一账号缓存）；
   * 非 JWT/无令牌退回 Authorization 哈希/anon，绝不存明文。 */
  function acctHash(auth) {
    try {
      var tok = String(auth || '').replace(/^Bearer\s+/i, '');
      var p = tok.split('.');
      if (p.length >= 2 && p[1]) {
        var b64 = p[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        var j = JSON.parse(atob(b64));
        var id = j.id != null ? j.id : (j.userId != null ? j.userId : (j.uid != null ? j.uid : j.sub));
        if (id != null) return 'u' + hashStr('uid:' + id);
      }
    } catch (e) {}
    return auth ? 'a' + hashStr(auth) : 'anon';
  }
  function pathMatches(path, prefix) {
    return path === prefix || path.indexOf(prefix + '/') === 0;
  }
  /* (v1.16.4) 精确路径短缓存例外：人脸/指纹/刷脸付「状态」是只读展示，
   * 启动时多个模块各查一遍（无头实测 face/status 一次启动发 2 次）；
   * 15 秒 fresh 合并重复查询，人脸相关写操作按 /api/face 域失效照常
   * 清掉它，核验/支付本体仍在 NEVER_CACHE 永不缓存。 */
  var CACHE_EXACT = [
    ['/api/face/status', 15000, 60000],
    ['/api/face/fingerprint/status', 15000, 60000],
    ['/api/f46/facepay/status', 15000, 60000],
  ];
  function tierOf(path) {
    for (var e = 0; e < CACHE_EXACT.length; e++) {
      if (path === CACHE_EXACT[e][0]) return CACHE_EXACT[e];
    }
    for (var i = 0; i < NEVER_CACHE.length; i++) {
      if (pathMatches(path, NEVER_CACHE[i])) return null;
    }
    for (var j = 0; j < CACHE_TIERS.length; j++) {
      if (pathMatches(path, CACHE_TIERS[j][0])) return CACHE_TIERS[j];
    }
    return null;
  }
  function headerGet(headers, name) {
    if (!headers) return '';
    try {
      if (typeof Headers !== 'undefined' && headers instanceof Headers) return headers.get(name) || '';
      if (Array.isArray(headers)) {
        for (var i = 0; i < headers.length; i++) {
          if (String(headers[i][0]).toLowerCase() === name) return String(headers[i][1]);
        }
        return '';
      }
      for (var k in headers) if (k.toLowerCase() === name) return String(headers[k]);
    } catch (e) {}
    return '';
  }
  function payloadToResponse(p) {
    return new Response(p.body === '' ? null : p.body, {
      status: p.status, statusText: p.statusText || '', headers: p.headers,
    });
  }
  function readPayload(resp) {
    var headers = [];
    try { resp.headers.forEach(function (v, k) { headers.push([k, v]); }); } catch (e) {}
    return resp.text().then(function (body) {
      return { status: resp.status, statusText: resp.statusText, headers: headers, body: body };
    });
  }

  /* ---------- 持久化层读写 ---------- */
  function persistKey(key) { return PERSIST_PREFIX + hashStr(key); }
  var persistTotal = -1; // -1 未统计；首次写入时扫一遍长度（不解析 body）
  function persistScan() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PERSIST_PREFIX) === 0) {
          out.push({ k: k, len: (localStorage.getItem(k) || '').length });
        }
      }
    } catch (e) {}
    return out;
  }
  function persistLoad(key) {
    try {
      var raw = localStorage.getItem(persistKey(key));
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || o.k !== key || typeof o.body !== 'string' || !o.t) return null;
      if (Date.now() - o.t > FALLBACK_MAX_AGE) {
        localStorage.removeItem(persistKey(key)); return null;
      }
      return { t: o.t, status: o.status || 200, statusText: o.statusText || '',
        headers: o.headers || [], body: o.body };
    } catch (e) { return null; }
  }
  function persistPrune(keepKey) {
    /* 超总量/条数时按时间最旧淘汰（仅淘汰时解析条目取 t，平常零成本） */
    var entries = persistScan();
    var total = entries.reduce(function (s, e) { return s + e.len; }, 0);
    persistTotal = total;
    if (total <= MAX_PERSIST_TOTAL && entries.length <= MAX_PERSIST_ENTRIES) return;
    var dated = entries.map(function (e) {
      var t = 0;
      try { t = JSON.parse(localStorage.getItem(e.k) || '{}').t || 0; } catch (err) {}
      return { k: e.k, len: e.len, t: t };
    }).sort(function (a, b) { return a.t - b.t; });
    var count = entries.length;
    for (var i = 0; i < dated.length; i++) {
      if (total <= MAX_PERSIST_TOTAL && count <= MAX_PERSIST_ENTRIES) break;
      if (dated[i].k === keepKey) continue;
      try { localStorage.removeItem(dated[i].k); } catch (e) {}
      total -= dated[i].len; count--; perf.fetch.persistEvict++;
    }
    persistTotal = total;
  }
  function persistSave(key, entry) {
    if (entry.body.length > MAX_PERSIST_BODY) return;
    try {
      var raw = JSON.stringify({ k: key, t: entry.t, status: entry.status,
        statusText: entry.statusText, headers: entry.headers, body: entry.body });
      var pk = persistKey(key);
      var oldLen = 0;
      try { oldLen = (localStorage.getItem(pk) || '').length; } catch (e) {}
      localStorage.setItem(pk, raw);
      perf.fetch.persistWrite++;
      /* 记账增量维护；每 20 次写入重扫校准（防多标签页/外部写入漂移） */
      if (persistTotal < 0 || perf.fetch.persistWrite % 20 === 0) {
        persistTotal = persistScan().reduce(function (s, e) { return s + e.len; }, 0);
      } else {
        persistTotal += raw.length - oldLen;
      }
      if (persistTotal > MAX_PERSIST_TOTAL) persistPrune(pk);
    } catch (e) {
      /* 配额爆了：淘汰最旧后重试一次，仍失败就只用内存缓存，不影响功能 */
      try {
        persistPrune(persistKey(key));
        localStorage.setItem(persistKey(key), JSON.stringify({ k: key, t: entry.t,
          status: entry.status, statusText: entry.statusText,
          headers: entry.headers, body: entry.body }));
        perf.fetch.persistWrite++;
      } catch (e2) {}
    }
  }
  function persistRemove(key) {
    try {
      var pk = persistKey(key);
      if (persistTotal >= 0) {
        var len = (localStorage.getItem(pk) || '').length;
        if (len) persistTotal = Math.max(0, persistTotal - len);
      }
      localStorage.removeItem(pk);
    } catch (e) {}
  }
  function persistClearAll() {
    persistScan().forEach(function (e) {
      try { localStorage.removeItem(e.k); } catch (err) {}
    });
    persistTotal = 0;
  }

  /* ---------- 写操作按域失效（内存+持久化+在途） ----------
   * 旧逻辑任何写操作全清缓存：发一条消息/存一次草稿就把全部缓存打掉，
   * 下次点任何入口都像重新加载。改为按域失效：写哪个域清哪个域，
   * 跨域影响显式列出（如发消息清会话列表、删好友清会话+好友）；
   * 未知域只清同 /api/<段> 的条目；登录/注册/改密等账号级写全清；
   * 令牌刷新/在线状态/公钥上传不影响展示数据，不失效。 */
  var WRITE_CROSS = [
    [/^\/api\/(messages|pins|f23)\b/, ['/api/messages/conversations']],
    [/^\/api\/f2\/conversations\b/, ['/api/messages/conversations']],
    [/^\/api\/friends\b/, ['/api/messages/conversations', '/api/moments/following']],
    [/^\/api\/(groups|classes)\b/, ['/api/messages/conversations']],
    [/^\/api\/f2\/groups\b/, ['/api/groups/mine', '/api/messages/conversations']],
    [/^\/api\/(moments|share-moment|f3)\b/, ['/api/moments', '/api/favorites']],
    [/^\/api\/wallet\b/, ['/api/f14/svip/state', '/api/dressup/items', '/api/shop']],
    [/^\/api\/invite\b/, ['/api/f14/svip/state']],
  ];
  function writeDomains(path) {
    /* (v1.16.4) ws-ticket 是每次 socket 连接都发的票据 POST，不改任何展示
     * 数据；旧版落入下方 auth 全清分支——刚进消息页、socket 一连，全部
     * SWR 缓存被清光，会话/好友/公告随即重复请求（无头实测启动重复
     * 请求主因）。票据/上报类写一律不失效展示缓存。 */
    if (/^\/api\/auth\/(refresh|presence|public-key|ws-ticket)\b/.test(path)) return [];
    if (/^\/(api\/(v114\/device|device|perm116|location-track)\/report|api\/v113\/device\/report)\b/.test(path)) return [];
    if (/^\/api\/auth\b/.test(path)) return null; // null = 全清（账号级变更）
    var seg = path.split('/').slice(0, 3).join('/'); // /api/<段>
    var domains = [seg];
    WRITE_CROSS.forEach(function (rule) {
      if (rule[0].test(path)) {
        rule[1].forEach(function (d) { if (domains.indexOf(d) < 0) domains.push(d); });
      }
    });
    return domains;
  }
  function keyPath(key) {
    var url = key.slice(key.indexOf('|') + 1);
    try { return new URL(url, location.href).pathname; } catch (e) { return url; }
  }
  function invalidateForWrite(path) {
    var domains = writeDomains(path);
    if (domains && !domains.length) return;
    perf.fetch.writeClear++;
    var nowTs = Date.now();
    if (!domains) { // 全清
      invalidAt.__all = nowTs;
      cache.clear(); inflight.clear(); persistClearAll();
      return;
    }
    domains.forEach(function (d) { invalidAt[d] = nowTs; });
    var hit = function (p) {
      return domains.some(function (d) { return pathMatches(p, d); });
    };
    Array.from(cache.keys()).forEach(function (k) {
      if (hit(keyPath(k))) { cache.delete(k); persistRemove(k); }
    });
    Array.from(inflight.keys()).forEach(function (k) {
      if (hit(keyPath(k))) inflight.delete(k);
    });
    /* 持久化层可能有本会话未载入内存的同域条目（冷启动后先写后读）：
       扫一遍按存储的 k 判定，只在写操作时发生，条目 ≤60 成本可控 */
    persistScan().forEach(function (e) {
      try {
        var o = JSON.parse(localStorage.getItem(e.k) || 'null');
        if (o && o.k && hit(keyPath(o.k))) {
          localStorage.removeItem(e.k);
          if (persistTotal >= 0) persistTotal = Math.max(0, persistTotal - e.len);
          perf.fetch.persistEvict++;
        }
      } catch (err) {}
    });
  }
  /* GET 在途期间发生过同域写失效：其响应可能是写前数据，禁止回填缓存 */
  function invalidatedSince(path, since) {
    if (invalidAt.__all && invalidAt.__all > since) return true;
    for (var d in invalidAt) {
      if (d !== '__all' && invalidAt[d] > since && pathMatches(path, d)) return true;
    }
    return false;
  }
  perf.clearFetchCache = function () {
    cache.clear(); inflight.clear(); persistClearAll();
  };
  perf.fetchCacheDomains = function () {
    return CACHE_TIERS.map(function (t) { return t[0]; });
  };

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch && !lsOff('xc_perf111_off_fetch')) {
    window.fetch = function (input, init) {
      var url = '', method = 'GET', headers = null, signal = null, cacheMode = '';
      try {
        if (typeof Request !== 'undefined' && input instanceof Request) {
          url = input.url; method = (input.method || 'GET').toUpperCase();
          headers = input.headers; signal = input.signal; cacheMode = input.cache || '';
          if (init) {
            if (init.method) method = String(init.method).toUpperCase();
            if (init.headers) headers = init.headers;
            if (init.signal) signal = init.signal;
            if (init.cache) cacheMode = init.cache;
          }
        } else {
          url = String(input);
          if (init) {
            method = String(init.method || 'GET').toUpperCase();
            headers = init.headers; signal = init.signal; cacheMode = init.cache || '';
          }
        }
      } catch (e) { return nativeFetch(input, init); }

      var path = url;
      try { path = new URL(url, location.href).pathname; } catch (e) {}
      var isApi = path.indexOf('/api/') === 0;

      if (method !== 'GET') {
        if (isApi) {
          /* 写前先失效（防写进行中 GET 加入写前在途请求/读到写前缓存），
           * 写后再失效一次（防写期间新回填的条目漏清） */
          invalidateForWrite(path);
          var wp = nativeFetch(input, init);
          var again = function () { invalidateForWrite(path); };
          wp.then(again, again);
          return wp;
        }
        return nativeFetch(input, init);
      }
      if (!isApi || signal || cacheMode === 'no-store' || cacheMode === 'reload'
          || /no-cache|no-store/.test(headerGet(headers, 'cache-control'))
          || NO_DEDUPE.some(function (p) { return path.indexOf(p) >= 0; })) {
        perf.fetch.bypass++;
        return nativeFetch(input, init);
      }

      var auth = headerGet(headers, 'authorization');
      var key = acctHash(auth) + '|' + url;
      var tier = tierOf(path);

      function network() {
        var existing = inflight.get(key);
        var evicted = false;
        if (existing) {
          /* 防毒化：首请求挂起（服务端不回/桥不回调）时，后续同 URL 请求
             原实现永远加入这个永不 settle 的 Promise，服务端恢复了也打不开
             该功能（无头复现确认）。在途超 8 秒视为僵死，驱逐后发新请求；
             且必须带 cache:'no-store'——浏览器网络层也会合并同 URL 在途
             GET，不强制绕过的话新请求根本到不了服务器（隔离实测确认）。 */
          if (Date.now() - existing.at < 8000) { perf.fetch.dedupe++; return existing.p; }
          inflight.delete(key);
          perf.guard.fetchInflightEvicted++;
          evicted = true;
        }
        perf.fetch.miss++;
        var fetchInput = input, fetchInit = init;
        if (evicted) {
          try {
            if (typeof Request !== 'undefined' && input instanceof Request) {
              fetchInput = new Request(input, { cache: 'no-store' });
              fetchInit = undefined;
            } else {
              fetchInit = Object.assign({}, init, { cache: 'no-store' });
            }
          } catch (e) { fetchInput = input; fetchInit = init; }
        }
        var startedAt = Date.now();
        var p = nativeFetch(fetchInput, fetchInit).then(readPayload).then(function (payload) {
          var cur = inflight.get(key);
          if (cur && cur.p === p) inflight.delete(key); // 只删自己，别误删驱逐后新发的
          if (tier && payload.status === 200 && payload.body.length <= MAX_BODY
              && !invalidatedSince(path, startedAt)) {
            if (cache.size >= MAX_ENTRIES && !cache.has(key)) {
              cache.delete(cache.keys().next().value);
            }
            var entry = Object.assign({ t: Date.now() }, payload);
            cache.set(key, entry);
            persistSave(key, entry); // 落盘供冷启动秒开（单条/总量上限内）
          }
          return payload;
        }, function (err) {
          var cur = inflight.get(key);
          if (cur && cur.p === p) inflight.delete(key);
          throw err;
        });
        inflight.set(key, { p: p, at: Date.now() });
        return p;
      }

      var hit = null;
      if (tier) {
        hit = cache.get(key) || null;
        if (!hit) {
          /* 冷启动：内存未命中先查持久化层，命中即秒回（stale 后台刷新） */
          hit = persistLoad(key);
          if (hit) { cache.set(key, hit); perf.fetch.persistHit++; }
        }
        if (hit) {
          var age = Date.now() - hit.t;
          if (age < tier[1]) { perf.fetch.hit++; return Promise.resolve(payloadToResponse(hit)); }
          if (age < tier[2]) {
            perf.fetch.stale++;
            network().catch(function () {}); // 后台刷新回填，失败保留旧缓存
            return Promise.resolve(payloadToResponse(hit));
          }
          /* 超 stale：走网络对齐；hit 留作断网回退（不删，失败时秒回旧数据） */
        }
      }
      /* GET 硬超时：请求挂起时让调用方拿到明确失败（可重试/可切页），
         而不是功能页无限转圈、聊天被误以为卡死。底层请求不强杀（桥不支持
         abort），迟到结果仍可回填缓存；写操作不走这里、不受影响。
         有 stale 缓存时超时/断网直接回退旧数据，不向用户报错。
         (v1.16.4) 有缓存兜底的展示类接口 8 秒就回退旧数据（旧版白等
         20 秒才露缓存，弱网下消息页像卡死）；无兜底的保持 20 秒。 */
      var getTimeoutMs = hit ? 8000 : 20000;
      var fallback = function (err) {
        if (hit && Date.now() - hit.t <= FALLBACK_MAX_AGE) {
          perf.fetch.offlineFallback++;
          return payloadToResponse(hit);
        }
        throw err;
      };
      return Promise.race([
        network().then(payloadToResponse),
        new Promise(function (_, reject) {
          setTimeout(function () {
            perf.guard.fetchTimeout++;
            reject(new TypeError('请求超时，请检查网络后重试'));
          }, getTimeoutMs);
        }),
      ]).catch(fallback);
    };
  }

  /* ============================================================
   * 3) setInterval 后台暂停（≥1000ms）
   * 返回自有 id（数字，与原生同型）；clearInterval 兼容包装 id 与
   * 原生 id（<1000ms 直通原生）。隐藏时暂停、可见时以 0–300ms
   * 随机错峰重启，避免上百个轮询同帧齐射。回调参数原样透传。
   * ============================================================ */
  if (!lsOff('xc_perf111_off_interval')) {
    var nativeSetInterval = window.setInterval.bind(window);
    var nativeClearInterval = window.clearInterval.bind(window);
    var nextId = 1000000000; // 与原生 id 空间隔离，避免误清
    var timers = new Map();  // id -> {id, fn, period, args, nativeId, throws, resumeToken}
    function startTimer(rec) {
      if (rec.nativeId) return; // 去重：同一记录绝不双开（双开=轮询翻倍且 clear 不掉一份）
      rec.nativeId = nativeSetInterval(function () {
        try {
          rec.fn.apply(window, rec.args);
          rec.throws = 0;
        } catch (err) {
          /* 熔断：回调连续抛错 30 次自动停掉该定时器（坏轮询每秒抛错+全页
             扫描是卡死源之一）；前 3 次异步重抛供 err-report 捕获留痕 */
          rec.throws = (rec.throws || 0) + 1;
          if (rec.throws <= 3) setTimeout(function () { throw err; }, 0);
          if (rec.throws >= 30) {
            perf.guard.intervalThrowStopped++;
            window.clearInterval(rec.id);
          }
        }
      }, rec.period);
    }
    window.setInterval = function (fn, period) {
      var args = Array.prototype.slice.call(arguments, 2);
      period = Number(period) || 0;
      if (typeof fn !== 'function' || period < 1000) {
        return nativeSetInterval.apply(window, arguments);
      }
      var id = nextId++;
      var rec = { id: id, fn: fn, period: period, args: args, nativeId: 0, throws: 0, resumeToken: 0 };
      timers.set(id, rec);
      perf.interval.wrapped++;
      if (!document.hidden) startTimer(rec);
      return id;
    };
    window.clearInterval = function (id) {
      /* id 可能被业务存进 dataset/JSON 后以字符串回来：原生 clearInterval
         接受字符串数字，包装层必须同样兼容，否则该轮询永远清不掉、越开越多 */
      var rec = timers.get(id) || timers.get(Number(id));
      if (rec) {
        rec.resumeToken++; // 作废错峰重启的待执行回调，防 clear 后复活
        if (rec.nativeId) nativeClearInterval(rec.nativeId);
        rec.nativeId = 0;
        timers.delete(rec.id);
        return;
      }
      return nativeClearInterval(id);
    };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        timers.forEach(function (rec) {
          rec.resumeToken++;
          if (rec.nativeId) { nativeClearInterval(rec.nativeId); rec.nativeId = 0; perf.interval.paused++; }
        });
      } else {
        var i = 0;
        timers.forEach(function (rec) {
          if (!rec.nativeId) {
            perf.interval.resumed++;
            var delay = (i++ % 10) * 30; // 错峰 0–270ms
            var token = ++rec.resumeToken;
            setTimeout(function () {
              /* 错峰期间可能已被 clearInterval（记录已删/token 已变）或再次隐藏：
                 三重校验，旧实现只看 nativeId===0，clear 后仍会复活（已复现） */
              if (!document.hidden && rec.nativeId === 0
                  && timers.get(rec.id) === rec && rec.resumeToken === token) startTimer(rec);
            }, delay);
          }
        });
      }
    });
  }

  /* ============================================================
   * 4) 点击即时按下态 + 点击→绘制埋点 + 图片 lazy 兜底
   * ============================================================ */
  if (!lsOff('xc_perf111_off_press')) {
    var PRESS_SEL = 'button, a, [onclick], [role="button"], .wx-entry, .wx-entry2, .list-item, .af-row';
    var pressed = null;
    function unpress() { if (pressed) { pressed.classList.remove('xc-pressed'); pressed = null; } }
    document.addEventListener('pointerdown', function (e) {
      var el = e.target && e.target.closest ? e.target.closest(PRESS_SEL) : null;
      if (!el || el.disabled) return;
      unpress();
      pressed = el;
      el.classList.add('xc-pressed');
      var downAt = now();
      var label = (el.id || (el.textContent || '').trim().slice(0, 24) || el.className || '').toString().slice(0, 40);
      /* 双 rAF ≈ 下一帧已绘制：点下去到画面有反应的耗时 */
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          perf.clicks.push({ label: label, downToPaintMs: Math.round(now() - downAt), at: Math.round(downAt - t0) });
          if (perf.clicks.length > 50) perf.clicks.shift();
        });
      });
    }, { capture: true, passive: true });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
      document.addEventListener(ev, unpress, { capture: true, passive: true });
    });
    document.addEventListener('scroll', unpress, { capture: true, passive: true });
  }

  /* 图片 lazy：动态插入的 img 默认懒加载（已显式声明 loading 的不碰；
     登录/关于吉祥物与闪屏图是首屏内容，不懒）。用原生观察器避免
     与上面的合并层互相影响；只看 childList，单次回调只扫新增节点。 */
  if (NativeMO && document.documentElement) {
    var lazyOne = function (img) {
      if (img.getAttribute('loading')) return;
      if (img.classList.contains('auth-penguin') || img.classList.contains('about38-mascot')) return;
      img.loading = 'lazy';
      if (!img.getAttribute('decoding')) img.decoding = 'async';
    };
    /* 带宽排查：动态插入的 <video> 多数没写 preload，默认可能整段预下载；
       非 autoplay 且未声明 preload 的只拉元数据（时长/首帧），点播放再拉正文。
       通话/扫码等 autoplay 的是本地流，不碰。 */
    var lazyVideo = function (v) {
      if (v.getAttribute('preload') || v.hasAttribute('autoplay')) return;
      v.preload = 'metadata';
    };
    var imgMO = new NativeMO(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if (n.tagName === 'IMG') lazyOne(n);
          else if (n.tagName === 'VIDEO') lazyVideo(n);
          else if (n.querySelectorAll) {
            var imgs = n.querySelectorAll('img');
            for (var k = 0; k < imgs.length; k++) lazyOne(imgs[k]);
            var vids = n.querySelectorAll('video');
            for (var m = 0; m < vids.length; m++) lazyVideo(vids[m]);
          }
        }
      }
    });
    var startImgMO = function () {
      imgMO.observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.body) startImgMO();
    else document.addEventListener('DOMContentLoaded', startImgMO);
  }

  /* ============================================================
   * 6) storage-backup.js 懒加载（178KB 移出启动链）
   * - 入口桩：index.html 两处入口 onclick 为
   *   `window.openStorageBackup && openStorageBackup('storage')`，
   *   桩函数使首点即触发加载、加载完自动打开，不丢点击。
   * - 空闲预载：window load 后 requestIdleCallback（超时 4s 兜底）
   *   静默加载，保证自动备份检查/导航包装等初始化行为与旧版一致，
   *   只是从「启动同步」推迟到「首屏后空闲」。
   * - 真脚本加载后覆盖 window.openStorageBackup，桩自动退场。
   * ============================================================ */
  var sbLoading = null;
  function loadStorageBackup() {
    if (window.XCStorageBackup) return Promise.resolve();
    if (sbLoading) return sbLoading;
    sbLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '/js/storage-backup.js?v=1347';
      s.onload = function () { perf.mark('storageBackupLoaded'); resolve(); };
      s.onerror = function () { sbLoading = null; reject(new Error('storage-backup load failed')); };
      document.head.appendChild(s);
    });
    return sbLoading;
  }
  perf.loadStorageBackup = loadStorageBackup;
  if (typeof window.openStorageBackup !== 'function') {
    window.openStorageBackup = function (tab) {
      loadStorageBackup().then(function () {
        if (window.XCStorageBackup) window.XCStorageBackup.open(tab || 'storage');
      }).catch(function () {
        if (typeof window.toast === 'function') window.toast('存储空间加载失败，请检查网络后重试');
      });
    };
  }
  window.addEventListener('load', function () {
    /* (v1.16.4) 178KB 存储包预载推迟到 load 后至少 12 秒且真空闲：
     * 旧版 rIC timeout 4s 强制执行，与 bundle 分片/首屏同步叠在一起
     * 抢主线程；入口首点仍即时加载（上方桩），自动备份检查晚十几秒
     * 无感知。 */
    setTimeout(function () {
      var idle = window.requestIdleCallback
        ? function (fn) { requestIdleCallback(fn, { timeout: 20000 }); }
        : function (fn) { setTimeout(fn, 3000); };
      idle(function () {
        if (document.hidden) return;
        /* 省流量/慢网停空闲预载（178KB），入口首点仍即时加载 */
        try { if (typeof window.__xcSaveDataNet === 'function' && window.__xcSaveDataNet()) return; } catch (e) {}
        loadStorageBackup().catch(function () {});
      });
    }, 12000);
  });
})();

}catch(e){console.error('[bundle173] perf111.js',e)}

/* perf120.js */
try{
/* (v1.12) 流畅度二期 perf120 —— 大包懒加载 + 渲染优化层。
 * 1) bundle-features.js(2.1MB)/dressup-mall.js/qrcode-gen.js 不再进启动
 *    defer 链。加载完成前点到依赖功能包的内联 onclick 入口时拦截排队、
 *    加载后自动重放点击，绝不报未定义。app.js 本身不依赖功能包即可
 *    渲染四页与聊天（原顺序即 app 先行）。
 * 2) 长列表 content-visibility 兜底 + 图片 decoding async（perf111 已
 *    做 lazy，这里补 content-visibility 与 contain-intrinsic-size）。
 * (v1.16.4 卡顿专项) 真机「打开一直卡、点老半天、卡出来是消息页」根因
 * 之一就在这里：旧版任意 pointerdown 立即预载 + 空闲回调 timeout 仅
 * 1.2s 强制执行，2.1MB bundle 作为单个脚本一次解析执行 = 一条数百 ms
 * 到秒级长任务，正好压在用户刚进消息页点按的时刻，点什么都排队。
 * 改法：①取消 pointerdown 预载（只有点到未就绪功能入口才紧急加载）；
 * ②空闲预载推迟到 load 后至少 2.5s 且真空闲（rIC timeout 放宽 10s，
 * 页面隐藏不跑）；③bundle 按 features 模块标记分片（约 120KB/片）
 * 逐片内联执行、片间让出主线程——总完成时间略晚，但每一片都短，
 * 点按/滚动能插进片间先响应，不再整包冻结。分片失败回退整包 script。
 * 回退：localStorage xc_perf120_off=1 后刷新，本文件不生效且立即
 * 同步补载三个大包（等价旧行为）。 */
(function () {
  'use strict';
  if (window.__xcPerf120) return;
  window.__xcPerf120 = true;
  /* (v1.17.8) bundle 懒加载在 DOMContentLoaded 后执行，模块内只挂 DCL 的
     初始化永不跑（局域网/协议勾选/位置设置等整组死按钮）。垫片：DCL 已过
     时注册即异步补跑。 */
  if (!document.__xcDclShim) { document.__xcDclShim = true;
    var _add = document.addEventListener.bind(document);
    document.addEventListener = function (type, fn, opts) {
      if (type === 'DOMContentLoaded' && document.readyState !== 'loading' && typeof fn === 'function') {
        setTimeout(function () { try { fn.call(document, new Event('DOMContentLoaded')); } catch (e) {} }, 0);
        return;
      }
      return _add(type, fn, opts);
    };
  }
  var off = false;
  try { off = localStorage.getItem('xc_perf120_off') === '1'; } catch (e) {}
  /* 带宽排查：登录后空闲自动预载 bundle-features+第二梯队合计约 821KB(br)，
     只聊天不用这些功能也全额下载。省流量模式/慢网(2g/3g)时停自动预载，
     改为点到入口时紧急加载（下方 click 排队/入口桩不受影响）。 */
  function saveDataNet() {
    try {
      var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return false;
      if (c.saveData) return true;
      return /(^|-)2g$|^3g$/.test(String(c.effectiveType || ''));
    } catch (e) { return false; }
  }
  window.__xcSaveDataNet = saveDataNet;
  var QUEUE = [
    { src: '/js/bundle-features.js?v=1347', key: 'bundle', chunked: true },
    { src: '/js/dressup-mall.js?v=1347', key: 'dressup' },
    { src: '/js/qrcode-gen.js?v=1347', key: 'qrcode' }
  ];
  /* (优化1) 第二梯队：非首屏 defer 脚本（约 898KB）移出启动链，enterApp 后
     空闲按原相对顺序加载；对应 CSS 随脚本异步注入（先 CSS 后 JS，防无样式
     闪现）。必须在 bundle 之后执行：frog/music/lottery 要覆盖 bundle 的
     openWheel/openMusicF11/openLottery29 旧入口，顺序反了会被旧版盖回。
     入口未就绪时内联 onclick 点击排队重放（见下方 click 拦截），程序化
     调用走入口桩（stub）触发紧急加载后补调，逐入口不死按钮。 */
  var TIER2 = [
    { src: '/js/v113-frog.js?v=1347', key: 'frog', css: '/css/v113-frog.css?v=1347',
      entries: ['openWheel', 'v113Wheel', 'openWarehouse1142', 'v113Warehouse', 'v113SpeedShop', 'v113FrogSet', 'v113EggClaim', 'v113OptimizeLatency'] },
    { src: '/js/music113.js?v=1347', key: 'music113', css: '/css/music113.css?v=1347',
      entries: ['openMusic113', 'openMusicF11', 'openMusicPlayer113', 'music113Toggle', 'closeMusic113'] },
    { src: '/js/v114.js?v=1347', key: 'v114', css: '/css/v114.css?v=1347',
      entries: ['openNfc114', 'openBt114', 'matchContacts1142'] },
    { src: '/js/virus115.js?v=1347', key: 'virus115',
      entries: ['openVirus115', 'closeVirus115'] },
    { src: '/js/trade118.js?v=1347', key: 'trade118', css: '/css/trade118.css?v=1347',
      entries: ['openTrade118', 'closeTrade118'] },
    { src: '/js/lottery1183.js?v=1347', key: 'lottery1183', css: '/css/lottery1183.css?v=1347',
      entries: ['openLottery1183', 'openLottery29', 'closeLottery1183'] },
    { src: '/js/wealth1186.js?v=1347', key: 'wealth1186', css: '/css/wealth1186.css?v=1347',
      entries: ['openWealth1186', 'closeWealth1186'] },
    { src: '/js/arena1186.js?v=1347', key: 'arena1186', css: '/css/arena1186.css?v=1347',
      entries: ['openArena1186', 'closeArena1186'] },
    { src: '/js/fx1187.js?v=1347', key: 'fx1187', css: '/css/fx1187.css?v=1347',
      entries: ['openFx1187', 'closeFx1187'] },
    { src: '/js/econ120.js?v=1347', key: 'econ120', css: '/css/econ120.css?v=1347',
      entries: ['openEcon120', 'closeEcon120'] },
    { src: '/js/equity.js?v=1347', key: 'equity', css: '/css/equity.css?v=1347',
      entries: ['openEquity', 'closeEquity'] },
    { src: '/js/v121.js?v=1347', key: 'v121', entries: ['openV121','closeV121'] },
    { src: '/js/oss122.js?v=1347', key: 'oss122', entries: ['openOss122','closeOss122'] },
    { src: '/js/vpay.js?v=1347', key: 'vpay',
      entries: ['openVpay'] }
  ];
  var ENTRY2 = {}; /* 入口名 -> TIER2 下标 */
  TIER2.forEach(function (item, i) { item.entries.forEach(function (n) { ENTRY2[n] = i; }); });
  var tier2Done = {}; /* key -> true（已成功执行） */
  var stats = window.__xcPerf120Stats = { chunks: 0, maxChunkMs: 0, startedAt: 0, doneAt: 0, mode: '' };
  var urgent = false; /* 用户点到未就绪入口：片间只让一帧，不等空闲 */
  function yieldMain() {
    return new Promise(function (resolve) {
      if (urgent || !('requestIdleCallback' in window)) setTimeout(resolve, 0);
      else requestIdleCallback(resolve, { timeout: 600 });
    });
  }
  function loadCss(item) {
    if (!item.css) return Promise.resolve(true);
    var file = item.css.split('?')[0].split('/').pop();
    if (document.querySelector('link[href*="' + file + '"]')) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = item.css;
      var done = false;
      var finish = function () { if (!done) { done = true; resolve(true); } };
      l.onload = finish; l.onerror = finish; /* CSS 失败不挡脚本，页面自带 ensureCss 兜底 */
      setTimeout(finish, 3000);
      document.head.appendChild(l);
    });
  }
  function loadScriptTag(item) {
    return loadCss(item).then(function () {
      return new Promise(function (resolve) {
        var s = document.createElement('script');
        s.src = item.src; s.async = false;
        var done = false;
        var finish = function (ok) {
          if (done) return; done = true;
          clearTimeout(timer);
          if (!ok) s.remove(); /* 超时/失败清掉标签，清缓存后可重试 */
          resolve(ok);
        };
        /* (修复5) 懒加载超时：脚本挂起不再让排队点击永久等待 */
        var timer = setTimeout(function () { finish(false); }, 20000);
        s.onload = function () { finish(true); };
        s.onerror = function () { finish(false); };
        document.head.appendChild(s);
      });
    });
  }
  /* bundle 分片执行：fetch 文本（走 HTTP 缓存，APK 本地资产同样可读），
   * 按打包标记切回单个 features 模块再分组；每组一个内联 script，
   * 语义与整包一致（每模块本就被 try/catch 包裹、顺序不变），
   * 只是把一条长任务拆成多条短任务、片间让出主线程。 */
  function loadBundleChunked(item) {
    if (typeof fetch !== 'function') return loadScriptTag(item);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var fetchTimer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 30000) : null;
    return fetch(item.src, ctl ? { signal: ctl.signal } : undefined).then(function (r) {
      if (fetchTimer) clearTimeout(fetchTimer);
      if (!r.ok) throw new Error('bundle http ' + r.status);
      return r.text();
    }).then(function (text) {
      var parts = text.split(/\n\/\* ===== (features\d+\.js) ===== \*\/\n/);
      /* split 结果：[包头, 文件名, 代码, 文件名, 代码, ...] */
      if (parts.length < 21) throw new Error('bundle markers missing');
      var groups = [], cur = parts[0] || '', curNames = [];
      for (var i = 1; i + 1 < parts.length; i += 2) {
        cur += '\n/* ===== ' + parts[i] + ' ===== */\n' + parts[i + 1];
        curNames.push(parts[i]);
        if (cur.length >= 120000) { groups.push({ code: cur, names: curNames }); cur = ''; curNames = []; }
      }
      if (cur) groups.push({ code: cur, names: curNames });
      stats.chunks = groups.length; stats.mode = 'chunked';
      var chain = Promise.resolve();
      groups.forEach(function (g, idx) {
        chain = chain.then(function () {
          var t0 = performance.now();
          var s = document.createElement('script');
          s.textContent = g.code + '\n//# sourceURL=bundle-chunk-' + idx + '-' + g.names.join('+');
          document.head.appendChild(s);
          s.remove();
          var dur = performance.now() - t0;
          if (dur > stats.maxChunkMs) stats.maxChunkMs = Math.round(dur);
          return yieldMain();
        });
      });
      return chain.then(function () { return true; });
    }).catch(function () {
      if (fetchTimer) clearTimeout(fetchTimer);
      stats.mode = 'script-tag-fallback';
      return loadScriptTag(item);
    });
  }
  var state = {}; // key -> Promise
  function loadOne(item) {
    if (state[item.key]) return state[item.key];
    state[item.key] = loadScriptTag(item) /* fix1294 分片内联script被CSP script-src-elem拦死且静默报成功，改外置标签整包 */
      .then(function (ok) {
        if (!ok) delete state[item.key]; /* 失败清缓存，下次点击/调度可重试 */
        else if (ENTRY2[item.entries && item.entries[0]] !== undefined) tier2Done[item.key] = true;
        return ok;
      });
    return state[item.key];
  }
  /* 第二梯队顺序加载：upto 为下标（含），缺省全量；先等第一梯队（覆盖顺序），
     片间 yieldMain 让出主线程。失败清 tier2Promise 以便重试。 */
  var tier2Promise = null, tier2Upto = -1;
  function loadTier2(upto, isUrgent) {
    if (isUrgent) urgent = true;
    if (upto === undefined || upto === null) upto = TIER2.length - 1;
    if (tier2Promise && tier2Upto >= upto) return tier2Promise;
    tier2Upto = Math.max(tier2Upto, upto);
    var target = tier2Upto;
    tier2Promise = window.__xcMarkFeatures(isUrgent).then(function (ok1) {
      if (!ok1) throw new Error('features load failed');
      var chain = Promise.resolve(true);
      TIER2.slice(0, target + 1).forEach(function (item) {
        chain = chain.then(function (acc) {
          if (!acc) return false;
          return loadOne(item).then(function (ok) { return yieldMain().then(function () { return ok; }); });
        });
      });
      return chain;
    }).then(function (ok) {
      if (!ok) { tier2Promise = null; tier2Upto = -1; throw new Error('tier2 load failed'); }
      if (target >= TIER2.length - 1) tier2Ready = true;
      return true;
    }).catch(function (e) { tier2Promise = null; tier2Upto = -1; throw e; });
    return tier2Promise;
  }
  var tier2Ready = false;
  window.__xcLoadTier2 = loadTier2;
  Object.defineProperty(window, '__xcTier2Ready', { get: function () { return tier2Ready; } });
  var allLoaded = null;
  function loadAll(isUrgent) {
    if (isUrgent) urgent = true;
    if (!allLoaded) {
      stats.startedAt = Math.round(performance.now());
      allLoaded = QUEUE.reduce(function (p, item) {
        return p.then(function (acc) {
          return loadOne(item).then(function (ok) { acc.push(ok); return acc; })
            .then(function (acc) { return yieldMain().then(function () { return acc; }); });
        });
      }, Promise.resolve([])).then(function (rs) {
        stats.doneAt = Math.round(performance.now());
        if (rs.indexOf(false) >= 0) { allLoaded = null; throw new Error('load failed'); }
        return rs;
      });
    }
    return allLoaded;
  }
  window.__xcLoadFeatures = loadAll;

  /* 点击排队：功能包未就绪时，内联 onclick 引用的函数若未定义，
   * 拦截本次点击、紧急加载后重放；已定义（app.js 自带）不拦截。
   * (v1.16.4) 不再任意 pointerdown 预载：首点正是用户最在意跟手的
   * 时刻，旧版在这一刻启动整包解析等于亲手制造卡顿。 */
  var ready = false;
  loadAllReadyMark();
  function loadAllReadyMark() {
    var p = null;
    Object.defineProperty(window, '__xcFeaturesReady', { get: function () { return ready; } });
    window.__xcMarkFeatures = function (isUrgent) {
      if (!p) p = loadAll(isUrgent).then(function () { ready = true; return true; }).catch(function () { p = null; return false; });
      else if (isUrgent) urgent = true;
      return p;
    };
  }
  function isRealFn(n) { return typeof window[n] === 'function' && !window[n].__xcStub; }
  document.addEventListener('click', function (e) {
    if ((ready && tier2Ready) || off) return;
    var el = e.target && e.target.closest ? e.target.closest('[onclick]') : null;
    if (!el) return;
    var code = el.getAttribute('onclick') || '';
    var names = []; var re = /([A-Za-z_$][\w$]*)\s*\(/g, mm;
    while ((mm = re.exec(code))) { if (!/^(if|for|while|return|typeof|window|document|localStorage|sessionStorage)$/.test(mm[1])) names.push(mm[1]); } // v1.18.9 window.x&&x() 也排队
    if (!names.length) return;
    /* 第二梯队入口：所属脚本未执行完就排队（哪怕 bundle 已定义同名旧入口，
       也等新版覆盖后再放行，避免点出旧转盘/旧音乐/旧彩票）。 */
    var upto = -1;
    names.forEach(function (n) {
      if (ENTRY2[n] !== undefined && !tier2Done[TIER2[ENTRY2[n]].key]) upto = Math.max(upto, ENTRY2[n]);
    });
    var needTier1 = !ready && names.some(function (n) { return ENTRY2[n] === undefined && !isRealFn(n) && !(n in window); });
    if (upto < 0 && !needTier1) return;
    e.preventDefault(); e.stopPropagation();
    var job = upto >= 0 ? loadTier2(upto, true) : window.__xcMarkFeatures(true);
    Promise.resolve(job).then(function (ok) {
      /* 第二梯队入口须真函数就绪才重放；其余（XC1170.open 等对象方法式
         onclick）加载完成即重放，不误报失败 */
      if (ok !== false && (upto < 0 || names.some(isRealFn))) el.click();
      else if (window.toast) toast('功能加载失败，请检查网络后重试');
    }).catch(function () { if (window.toast) toast('功能加载失败，请检查网络后重试'); });
  }, true);

  /* 入口桩：程序化调用（灵动岛/加号菜单 callGlobal 等非 onclick 路径）在
     第二梯队就绪前不死按钮——触发紧急加载（至所属脚本为止）后补调真入口。
     真脚本执行时以 window.openX = 真函数覆盖桩。bundle 同名旧入口会覆盖
     openWheel/openMusicF11/openLottery29 的桩，那条路径退化为旧入口可用、
     非死按钮；内联点击仍由上方拦截等新版。 */
  if (!off) TIER2.forEach(function (item, idx) {
    item.entries.forEach(function (name) {
      if (typeof window[name] === 'function') return;
      var stub = function () {
        if (/^close/.test(name)) return; /* 未加载即无可关，不为关闭而加载 */
        var args = arguments, self = this;
        return loadTier2(idx, true).then(function () {
          var fn = window[name];
          if (typeof fn === 'function' && !fn.__xcStub) return fn.apply(self, args);
          if (window.toast) toast('功能加载失败，请检查网络后重试');
        }).catch(function () { if (window.toast) toast('功能加载失败，请检查网络后重试'); });
      };
      stub.__xcStub = true;
      window[name] = stub;
    });
  });

  var tier2Scheduled = false;
  function scheduleTier2() {
    if (tier2Scheduled) return;
    tier2Scheduled = true;
    if (off) { loadTier2(null, true).catch(function () {}); return; }
    /* enterApp 后空闲第二梯队：轮询 __xcEntered（成功即停）；未登录停在
       登录页时也要加载（v114 同意/权限门在登录前出现），以 authView 可见
       且无令牌为触发；48 秒兜底全量加载，绝不无限等。 */
    var tries = 0;
    var iv = setInterval(function () {
      if (document.hidden) return;
      tries++;
      var entered = !!window.__xcEntered;
      /* v1.23.11 游客/登录首屏不预载大包：bundle/第二梯队只在登录后空闲
         或用户点到功能入口（局域网/更多方式等）时紧急加载，首屏明显瘦身。 */
      if (!entered && tries < 120) return;
      if (!entered) return; /* 未登录一直不预载，等点功能时按需加载 */
      clearInterval(iv);
      if (saveDataNet()) return; /* 省流量/慢网：第二梯队改点入口时再加载 */
      var start = function () {
        if (document.hidden) {
          document.addEventListener('visibilitychange', function once() {
            if (!document.hidden) { document.removeEventListener('visibilitychange', once); start(); }
          });
          return;
        }
        loadTier2(null, false).catch(function () { /* 失败清缓存，点击入口时重试 */ });
      };
      setTimeout(function () {
        if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 10000 });
        else setTimeout(start, 1000);
      }, entered ? 800 : 400);
    }, 400);
  }
  function schedule() {
    if (off) { window.__xcMarkFeatures(true); scheduleTier2(); return; }
    /* (v1.16.4) 消息页先稳住：load 后至少 2.5s、且主线程真空闲才预载；
     * 页面隐藏时不跑（回前台再排），timeout 10s 兜底保证最终加载。 */
    scheduleTier2();
    var start = function () {
      if (document.hidden) {
        document.addEventListener('visibilitychange', function once() {
          if (!document.hidden) { document.removeEventListener('visibilitychange', once); schedule(); }
        });
        return;
      }
      window.__xcMarkFeatures(false);
    };
    /* v1.23.11 未登录不预载 bundle（2.1MB）：游客落地页/登录页只加载必需脚本 */
    var hasTok = false;
    try { hasTok = !!(localStorage.getItem('xc_token') || localStorage.getItem('xc_refresh')); } catch (e) {}
    if (!hasTok) return;
    if (saveDataNet()) return; /* 省流量/慢网：功能包改点入口时再加载，省约 475KB(br) */
    setTimeout(function () {
      if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 10000 });
      else setTimeout(start, 1000);
    }, 2500);
  }
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule);

  /* 渲染兜底样式：长列表项离屏跳过渲染，滚动帧率更稳 */
  try {
    var st = document.createElement('style');
    st.textContent = '.moment-card,.disc-card{content-visibility:auto;contain-intrinsic-size:auto 220px}' /* v1.23.59 入口/会话行可见即绘制 */
      + 'img{decoding:async}';
    document.head.appendChild(st);
  } catch (e) {}

  /* (v1.16.4) 删启动预取：旧版 1.5s 预取 conversations/friends/
   * announcements 与 enterApp 的首屏请求完全重叠，只多占带宽与主线程
   * 解析（perf111 去重也救不了已发出的重复解析与回填）；首屏数据由
   * enterApp 拉一次、perf111 SWR 缓存供切页秒开，不需要第二份预取。 */
})();

}catch(e){console.error('[bundle173] perf120.js',e)}

/* perf116.js */
try{
/* (v1.16) 性能基础层 perf116 —— 在 perf111/perf120 之后、app.js 之前加载。
 * 只提供可复用原语 + 三个全局兜底，不改业务语义：
 *  1) XCPerf116 工具集：防抖/节流/请求序号（快速切换丢弃旧响应）/LRU+TTL 缓存/
 *     前台轮询（隐藏或断网自动停、回前台/恢复网络立即补一轮）/并发限流/
 *     防多点守卫/弱网判定/空闲任务。股票、彩票模块共用同一套，避免各写一份。
 *  2) 弱网自适应画质：saveData 或 2G/3G 时给 compressImage 封顶（边长/质量），
 *     原画质（q>=1）与动图不碰——用户付费解锁的原图不被降级。
 *  3) 媒体释放：页面隐藏时暂停 <video> 解码（音乐 <audio> 不动，后台听歌
 *     是功能），回前台只恢复我们暂停的那批；不摘 src 防重播失效。
 *  4) 列表渲染兜底样式：股票行/彩票票面 content-visibility 离屏跳过渲染；
 *     按钮 touch-action:manipulation 去双击缩放延迟（移动触摸跟手）。
 * 回退：localStorage xc_perf116_off=1 后刷新，本文件整体不生效（股票/彩票
 * 模块对 XCPerf116 做了存在性兜底，回退后功能照常、只是少一层优化）。 */
(function () {
  'use strict';
  if (window.__xcPerf116) return;
  try { if (localStorage.getItem('xc_perf116_off') === '1') return; } catch (e) {}
  window.__xcPerf116 = true;

  function debounce(fn, ms) {
    var t = 0;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }
  function throttle(fn, ms) {
    var last = 0, t = 0, pending = null;
    return function () {
      var now = Date.now(), args = arguments, self = this;
      var wait = ms - (now - last);
      if (wait <= 0) { last = now; fn.apply(self, args); return; }
      pending = [self, args];
      if (!t) t = setTimeout(function () {
        t = 0; last = Date.now();
        if (pending) { var p = pending; pending = null; fn.apply(p[0], p[1]); }
      }, wait);
    };
  }
  /* 请求序号：快速切换（周期/分类/个股）时旧响应回来直接丢弃，防串话覆盖 */
  function seq() {
    var cur = 0;
    return {
      next: function () { return ++cur; },
      valid: function (n) { return n === cur; },
      bump: function () { cur++; },
    };
  }
  /* LRU + TTL 缓存（条目上限封顶，超了淘汰最旧；get 刷新热度） */
  function lru(cap) {
    var map = new Map();
    return {
      get: function (k, ttlMs) {
        var e = map.get(k);
        if (!e) return null;
        if (ttlMs && Date.now() - e.at > ttlMs) return { stale: true, value: e.value, at: e.at };
        map.delete(k); map.set(k, e);
        return { stale: false, value: e.value, at: e.at };
      },
      set: function (k, v) {
        if (map.has(k)) map.delete(k);
        map.set(k, { value: v, at: Date.now() });
        while (map.size > cap) map.delete(map.keys().next().value);
      },
      del: function (k) { map.delete(k); },
      clear: function () { map.clear(); },
      size: function () { return map.size; },
    };
  }
  /* 前台轮询：仅页面可见且在线时跑；隐藏/断网停表，回前台/online 立即补跑
   * 一轮再续表。fn 可返回 false 表示本轮跳过（如所在页已关闭）。stop() 彻底停。 */
  function visiblePoll(fn, ms) {
    var timer = 0, stopped = false;
    function run() {
      if (stopped) return;
      if (document.hidden || (navigator && navigator.onLine === false)) return;
      try { fn(); } catch (e) {}
    }
    function arm() {
      clearInterval(timer);
      timer = setInterval(run, ms);
    }
    function onVis() { if (!document.hidden && !stopped) { run(); arm(); } }
    function onOnline() { if (!stopped) { run(); arm(); } }
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onOnline);
    arm();
    return {
      stop: function () {
        stopped = true; clearInterval(timer);
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('online', onOnline);
      },
      kick: run,
    };
  }
  /* 并发限流 map：批量请求（如批量买入逐只报价）并行但封顶，不串行等、不齐射 */
  function mapLimit(items, limit, fn) {
    var out = new Array(items.length), i = 0, active = 0;
    return new Promise(function (resolve) {
      if (!items.length) return resolve(out);
      function pump() {
        while (active < limit && i < items.length) {
          (function (idx) {
            active++;
            Promise.resolve().then(function () { return fn(items[idx], idx); })
              .then(function (v) { out[idx] = v; }, function () { out[idx] = null; })
              .then(function () {
                active--;
                if (i >= items.length && active === 0) resolve(out);
                else pump();
              });
          })(i++);
        }
      }
      pump();
    });
  }
  /* 防多点：同一 key 的异步动作在途时重复调用直接忽略（购票/领奖/下单） */
  var busyKeys = {};
  function guard(key, fn) {
    if (busyKeys[key]) return Promise.resolve(null);
    busyKeys[key] = true;
    return Promise.resolve().then(fn).then(
      function (v) { delete busyKeys[key]; return v; },
      function (e) { delete busyKeys[key]; throw e; });
  }
  /* 弱网判定：saveData / effectiveType；无 Network Information API 时按正常网 */
  function netTier() {
    try {
      var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return 'normal';
      if (c.saveData) return 'slow';
      var t = c.effectiveType || '';
      if (t === 'slow-2g' || t === '2g') return 'slow';
      if (t === '3g') return 'medium';
      return 'normal';
    } catch (e) { return 'normal'; }
  }
  function idle(fn, timeout) {
    if ('requestIdleCallback' in window) requestIdleCallback(fn, { timeout: timeout || 2000 });
    else setTimeout(fn, 300);
  }

  window.XCPerf116 = {
    debounce: debounce, throttle: throttle, seq: seq, lru: lru,
    visiblePoll: visiblePoll, mapLimit: mapLimit, guard: guard,
    netTier: netTier, idle: idle,
    stats: { imgCapped: 0, videoPaused: 0 },
  };

  /* ---- 渲染兜底样式 ---- */
  try {
    var st = document.createElement('style');
    st.textContent =
      '.stk-row27,.lz-ticket,.stk-board-row27{content-visibility:auto;contain-intrinsic-size:auto 56px}' +
      'button,[onclick]{touch-action:manipulation;-webkit-tap-highlight-color:transparent}' +
      '.lz-tabs{overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}' +
      '.lz-tabs::-webkit-scrollbar{display:none}' +
      '.lz-tabs button{flex:1 0 auto;min-width:96px;scroll-snap-align:start}';
    document.head.appendChild(st);
  } catch (e) {}

  /* ---- 弱网自适应画质：app.js 的 compressImage 定义后包一层封顶 ---- */
  function wrapCompress() {
    if (typeof window.compressImage !== 'function' || window.compressImage.__xc116) return;
    var orig = window.compressImage;
    var wrapped = function (file, maxSide, quality) {
      var tier = netTier();
      var ms = maxSide == null ? 1280 : maxSide;
      var q = quality == null ? 0.8 : quality;
      if (q < 1 && tier === 'slow' && (ms > 960 || q > 0.62)) {
        ms = Math.min(ms, 960); q = Math.min(q, 0.62);
        window.XCPerf116.stats.imgCapped++;
      } else if (q < 1 && tier === 'medium' && (ms > 1280 || q > 0.72)) {
        ms = Math.min(ms, 1280); q = Math.min(q, 0.72);
        window.XCPerf116.stats.imgCapped++;
      }
      return orig(file, ms, q);
    };
    wrapped.__xc116 = true;
    try { window.compressImage = wrapped; } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrapCompress);
  else wrapCompress();

  /* ---- 媒体释放：隐藏时暂停视频解码（音乐音频不动），回前台只恢复
   * 我们暂停的那批；不摘 src——聊天/动态视频播完还要能点重播。 ---- */
  document.addEventListener('visibilitychange', function () {
    try {
      document.querySelectorAll('video').forEach(function (v) {
        if (document.hidden) {
          if (!v.paused && !v.ended) {
            v.dataset.xc116Paused = '1'; v.pause();
            window.XCPerf116.stats.videoPaused++;
          }
        } else if (v.dataset.xc116Paused === '1') {
          delete v.dataset.xc116Paused;
          if (v.isConnected) v.play().catch(function () {});
        }
      });
    } catch (e) {}
  });
})();

}catch(e){console.error('[bundle173] perf116.js',e)}

/* theme-color.js */
try{
/* ============================================================
   (R12) 主题色（强调色）+ 浅色/深色模式 · 统一主题提供者
   定位：只换强调色，不做全局换皮肤。
   - 影响：发送方气泡 / 主按钮 / 底部·侧边导航选中态 / 图标强调 / 链接 / 发送按钮 / 开关 / 成功态
   - 不影响：页面背景体系（仅深浅模式切换时换中性底色）、接收方气泡、字体层级、图标造型、布局
   数据结构（每色一条，pressed 为主色加深一档、soft 为主色浅色衬底，均为写死值）：
     { id, name, primary, onPrimary, press, soft(浅色衬底), softDark(深色衬底), bubble=primary, accent=primary }
   存储：localStorage 键 xc_theme_color_id / xc_color_mode（均为 xc_* 键，
         自动纳入 R1 多账号本地隔离的封存/解封范围，A 账号的选择不会串到 B）。
   生效方式：把颜色写为 documentElement 内联 CSS 变量（--xc-* 与既有 --accent 等映射），
         内联变量优先级最高，可压过皮肤主题（xc_theme / xc_theme2 / data-design）的同名变量；
         同时包裹 applyTheme2，皮肤切换后重新贴强调色，保证两个维度互不打架。
   ============================================================ */
(function () {
  'use strict';

  var THEME_COLORS = {
    graphite: { id: 'graphite', name: '石墨黑',   primary: '#2F3440', press: '#252932', soft: '#E7E8EA', softDark: '#262A31', primaryDark: '#AEB6C6' },
    navy:     { id: 'navy',     name: '深海蓝',   primary: '#254E70', press: '#1D3D57', soft: '#E4EAF0', softDark: '#1B2A3A', primaryDark: '#8FB8D8' },
    sage:     { id: 'sage',     name: '鼠尾草绿', primary: '#5F7E73', press: '#4A625A', soft: '#E9EFEC', softDark: '#24322D', primaryDark: '#A9C6BB' },
    lime:     { id: 'lime',     name: '暖石灰',   primary: '#6B7F42', press: '#536333', soft: '#EDF0E4', softDark: '#2A301E', primaryDark: '#B9CC8F' },
    amber:    { id: 'amber',    name: '琥珀橙',   primary: '#B56A3C', press: '#8D532F', soft: '#F6EDE6', softDark: '#37281C', primaryDark: '#E0A878' },
    rose:     { id: 'rose',     name: '玫瑰棕',   primary: '#8C5F64', press: '#6D4A4E', soft: '#F2EBEB', softDark: '#312426', primaryDark: '#D3A7AC' }
  }; // (v1.15.2) primaryDark 深色提亮档，修深色+石墨黑强调色看不见
  var ORDER = ['graphite', 'navy', 'sage', 'lime', 'amber', 'rose'];
  var ON_PRIMARY = '#FFFFFF';
  var BADGE_RED = '#E54D42';           /* 未读数 / 失败态：固定红，不跟随主题色 */
  var KEY_COLOR = 'xc_theme_color_id'; /* theme_color_id（xc_* 前缀 → 按账号隔离） */
  var KEY_CUSTOM = 'xc_theme_color_custom';
  var KEY_MODE = 'xc_color_mode';      /* color_mode：light | dark | system */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /* 自定义色（旧版「主题强调色」自由选色）派生 press / soft */
  function hexRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function toHex(r, g, b) {
    function h(x) { return ('0' + Math.max(0, Math.min(255, Math.round(x))).toString(16)).slice(-2); }
    return '#' + h(r) + h(g) + h(b);
  }
  function derive(hex) {
    var c = hexRgb(hex); if (!c) return null;
    return {
      primary: toHex(c[0], c[1], c[2]),
      press: toHex(c[0] * 0.78, c[1] * 0.78, c[2] * 0.78),
      soft: toHex(c[0] * 0.12 + 255 * 0.88, c[1] * 0.12 + 255 * 0.88, c[2] * 0.12 + 255 * 0.88),
      softDark: toHex(c[0] * 0.32 + 18 * 0.68, c[1] * 0.32 + 20 * 0.68, c[2] * 0.32 + 24 * 0.68)
    };
  }

  function currentColor() {
    var id = lsGet(KEY_COLOR);
    if (id === 'custom') {
      var d = derive(lsGet(KEY_CUSTOM) || lsGet('xc_accent'));
      if (d) return { id: 'custom', name: '自定义', primary: d.primary, press: d.press, soft: d.soft, softDark: d.softDark };
    }
    if (id && THEME_COLORS[id]) return THEME_COLORS[id];
    /* 兼容旧版自由强调色 xc_accent：未选过新主题色时沿用旧选择 */
    var legacy = lsGet('xc_accent');
    if (legacy && hexRgb(legacy)) {
      var d2 = derive(legacy);
      return { id: 'custom', name: '自定义', primary: d2.primary, press: d2.press, soft: d2.soft, softDark: d2.softDark };
    }
    return THEME_COLORS.graphite; /* 默认：石墨黑 */
  }

  function currentMode() {
    var m = lsGet(KEY_MODE);
    return (m === 'light' || m === 'dark' || m === 'system') ? m : 'light';
  }
  function systemDark() {
    try { return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }
  function resolvedDark() {
    var m = currentMode();
    if (m === 'dark') return true;
    if (m === 'system') return systemDark();
    return false;
  }

  function apply() {
    var root = document.documentElement;
    var t = currentColor();
    var dark = resolvedDark();
    var soft = dark ? t.softDark : t.soft;
    var accent1152 = dark ? (t.primaryDark || t.primary) : t.primary; // (v1.15.2) 深色链接/强调走提亮档，气泡/主按钮仍原色保白字对比
    root.setAttribute('data-accent', t.id);
    var vars = {
      '--xc-primary': t.primary,
      '--xc-primary-press': t.press,
      '--xc-on-primary': ON_PRIMARY,
      '--xc-soft': soft,
      '--xc-badge': BADGE_RED,
      /* 映射到既有变量体系：全站组件从这些变量取色 */
      '--accent': accent1152,
      '--accent-press': t.press,
      '--accent-soft': soft,
      '--brand': t.primary,
      '--brand-blue': t.primary,
      '--pb1': t.primary,             /* 主按钮/发送按钮渐变两端（.primary/.send 走 --brand-grad） */
      '--pb2': t.press,
      '--link': accent1152,
      '--bubble-me': t.primary,       /* 发送方气泡跟随主题色 */
      '--bubble-me-text': ON_PRIMARY
    };
    Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
    /* 深浅模式：仅当用户在新页面里明确选过模式才写 data-colormode，
       未选过时不干预旧皮肤（xc_theme 的 light/dark/pink/kitty）——改动最小。 */
    if (lsGet(KEY_MODE)) root.setAttribute('data-colormode', dark ? 'dark' : 'light');
    else root.removeAttribute('data-colormode');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#121418' : '#F7F8FA');
    refreshEntry();
    markPageSelection();
    return t;
  }

  function setColor(id) {
    if (id === 'custom') return;
    if (!THEME_COLORS[id]) return;
    lsSet(KEY_COLOR, id);
    lsDel('xc_accent'); /* 预置色接管后清掉旧自由色，避免 applyAppearance2 回写 --accent */
    apply();
  }
  function setCustomColor(hex) {
    if (!hexRgb(hex)) return;
    lsSet(KEY_COLOR, 'custom');
    lsSet(KEY_CUSTOM, hex);
    lsSet('xc_accent', hex); /* 与旧逻辑保持同值，互不打架 */
    apply();
  }
  function setMode(mode) {
    if (mode !== 'light' && mode !== 'dark' && mode !== 'system') return;
    lsSet(KEY_MODE, mode);
    /* 选「浅色」时若旧皮肤停在黑夜，一并切回浅色皮肤，保持单一事实来源 */
    if (mode === 'light' && lsGet('xc_theme') === 'dark') {
      lsSet('xc_theme', 'light');
      if (typeof window.applyTheme === 'function') { try { window.applyTheme(); } catch (e) {} }
    }
    apply();
  }

  window.XCTheme = {
    colors: THEME_COLORS,
    order: ORDER,
    badge: BADGE_RED,
    getColor: currentColor,
    getMode: currentMode,
    isDark: resolvedDark,
    setColor: setColor,
    setCustomColor: setCustomColor,
    setMode: setMode,
    apply: apply
  };

  /* 启动即应用（本脚本在 <head> 引入，documentElement 已存在，避免首屏闪色） */
  apply();
  try {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', function () { if (currentMode() === 'system') apply(); });
    else if (mq.addListener) mq.addListener(function () { if (currentMode() === 'system') apply(); });
  } catch (e) {}

  /* 皮肤（xc_theme2）切换后重新贴强调色：包住 applyTheme2（bundle 加载后于 DCL 挂载） */
  function wrapTheme2() {
    var f = window.applyTheme2;
    if (f && !f.__xcWrapped) {
      var w = function () { var r = f.apply(this, arguments); apply(); return r; };
      w.__xcWrapped = true;
      window.applyTheme2 = w;
    }
  }

  /* ---------- 设置入口与主题色页面（DOM 就绪后注入） ---------- */
  function refreshEntry() {
    var dot = document.getElementById('xcEntryDot');
    var name = document.getElementById('xcEntryName');
    if (!dot || !name) return;
    var t = currentColor();
    dot.style.background = t.primary;
    name.textContent = t.name;
  }
  function markPageSelection() {
    var page = document.getElementById('pageThemeColor');
    if (!page) return;
    var t = currentColor();
    page.querySelectorAll('.xc-swatch').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-xc-color') === t.id);
    });
    var m = currentMode();
    page.querySelectorAll('.xc-mode-row').forEach(function (r) {
      r.classList.toggle('on', r.getAttribute('data-xc-mode') === m);
    });
    var cur = document.getElementById('xcPrevName');
    if (cur) cur.textContent = t.name + ' ' + t.primary.toUpperCase();
  }

  function buildPage() {
    if (document.getElementById('pageThemeColor')) return;
    var anchor = document.getElementById('pageSettingsDetail');
    if (!anchor || !anchor.parentNode) return;
    var page = document.createElement('div');
    page.id = 'pageThemeColor';
    page.className = 'page hidden scroll-page';
    var swatches = ORDER.map(function (id) {
      var t = THEME_COLORS[id];
      return '<button type="button" class="xc-swatch" data-xc-color="' + id + '">' +
        '<span class="xc-swatch-dot" style="background:' + t.primary + '"><span class="xc-swatch-check">✓</span></span>' +
        '<span class="xc-swatch-name">' + t.name + '</span></button>';
    }).join('');
    page.innerHTML =
      '<div class="wx-topbar"><button type="button" class="pg-back xc-back" aria-label="返回">‹</button>' +
      '<span class="wx-topbar-title">主题色</span><span class="wx-flex"></span>' +
      '<button type="button" class="pg-x xc-back" title="关闭">✕</button></div>' +
      '<p class="xc-theme-desc">选择你喜欢的界面强调色，发送方聊天气泡、按钮和导航选中态会随之变化。页面背景、对方气泡和文字层级保持不变。</p>' +
      '<div class="set-group-title">外观模式</div><div class="set-group">' +
      '<div class="wx-row set-line xc-mode-row" data-xc-mode="light"><span class="wx-row-label">浅色</span><span class="wx-flex"></span><span class="xc-mode-check">✓</span></div>' +
      '<div class="wx-row set-line xc-mode-row" data-xc-mode="dark"><span class="wx-row-label">深色</span><span class="wx-flex"></span><span class="xc-mode-check">✓</span></div>' +
      '<div class="wx-row set-line xc-mode-row" data-xc-mode="system"><span class="wx-row-label">跟随系统</span><span class="wx-row-hint-inline">随系统深浅自动切换</span><span class="wx-flex"></span><span class="xc-mode-check">✓</span></div>' +
      '</div>' +
      '<div class="set-group-title">主题色</div><div class="set-group"><div class="xc-swatch-grid">' + swatches + '</div>' +
      '<div class="wx-row set-line"><span class="wx-row-label">当前</span><span class="wx-flex"></span><span id="xcPrevName" style="color:var(--muted); font-size:13px;"></span></div></div>' +
      '<div class="set-group-title">预览</div><div class="set-group xc-preview">' +
      '<div class="msg-row me"><div class="bubble-wrap"><div class="bubble">这条是发送方气泡，颜色会跟随主题色</div></div></div>' +
      '<div class="msg-row"><div class="bubble-wrap"><div class="bubble">对方气泡保持原样，不受影响</div></div></div>' +
      '<div class="xc-prev-row"><button type="button" class="primary small">主按钮</button>' +
      '<span class="xc-prev-tab"><span class="xc-prev-tab-item on">消息</span><span class="xc-prev-tab-item">通讯录</span><span class="xc-prev-tab-item">我</span></span>' +
      '<span class="xc-prev-unread"><span class="badge">3</span><span style="color:var(--muted); font-size:12px;">未读数固定红色</span></span></div>' +
      '</div>' +
      '<p class="xc-theme-desc" style="margin-top:14px;">未读数与发送失败提示固定为红色，不随主题色变化；选择保存在本机当前账号下，切换立即生效。</p>';
    anchor.parentNode.insertBefore(page, anchor.nextSibling);
    page.querySelectorAll('.xc-back').forEach(function (b) { b.onclick = function () { window.switchNav('settingsdetail'); }; }); /* (v1.14.4) 返回与关闭 X 都绑，旧版只绑第一个、X 点了没反应 */
    page.querySelectorAll('.xc-swatch').forEach(function (b) {
      b.onclick = function () { setColor(b.getAttribute('data-xc-color')); if (window.toast) toast('主题色已换为' + currentColor().name); };
    });
    page.querySelectorAll('.xc-mode-row').forEach(function (r) {
      r.onclick = function () { setMode(r.getAttribute('data-xc-mode')); };
    });
    markPageSelection();
  }

  function buildEntry() {
    var row = document.getElementById('accentRow');
    if (!row || document.getElementById('xcThemeEntry')) return;
    var host = row.closest('.wx-row') || row.parentNode;
    var entry = document.createElement('div');
    entry.id = 'xcThemeEntry';
    entry.className = 'wx-row set-line';
    entry.style.cursor = 'pointer';
    entry.innerHTML = '<span class="wx-row-label">主题色</span><span class="wx-flex"></span>' +
      '<span id="xcEntryDot" style="width:16px; height:16px; border-radius:50%; display:inline-block; margin-right:6px; border:1px solid var(--border2);"></span>' +
      '<span id="xcEntryName" style="color:var(--muted); font-size:13px;"></span><span class="wx-arr">›</span>';
    entry.onclick = function () { window.switchNav('themecolor'); };
    host.parentNode.insertBefore(entry, host.nextSibling);
    refreshEntry();
  }

  function wrapSwitchNav() {
    var f = window.switchNav;
    if (!f || f.__xcThemeWrapped) return;
    var w = function (nav) {
      if (nav !== 'themecolor') { var tp = document.getElementById('pageThemeColor'); if (tp) tp.classList.add('hidden'); }
      var r = f.apply(this, arguments);
      if (nav === 'themecolor') {
        ['pageMascot', 'pageStorageBackup', 'pageSettingsDetail'].forEach(function (id) {
          var el = document.getElementById(id); if (el) el.classList.add('hidden');
        });
        var p = document.getElementById('pageThemeColor');
        if (p) { p.classList.remove('hidden'); p.scrollTop = 0; markPageSelection(); }
      }
      if (nav === 'settingsdetail') refreshEntry();
      return r;
    };
    w.__xcThemeWrapped = true;
    window.switchNav = w;
  }

  function rebindLegacyAccentRow() {
    /* 旧「主题强调色」自由选色行并入新体系：写为 custom 主题色（派生 press/soft 一起生效） */
    document.querySelectorAll('#accentRow .accent-dot').forEach(function (b) {
      b.onclick = function () {
        setCustomColor(b.getAttribute('data-c'));
        if (window.toast) toast('强调色已换');
      };
    });
  }

  function init() {
    wrapTheme2();
    buildPage();
    buildEntry();
    wrapSwitchNav();
    rebindLegacyAccentRow();
    apply();
    setTimeout(wrapTheme2, 600); /* 兜底：bundle 的主题恢复（300ms）之后再确认包裹与贴色 */
    setTimeout(apply, 700);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

}catch(e){console.error('[bundle173] theme-color.js',e)}
