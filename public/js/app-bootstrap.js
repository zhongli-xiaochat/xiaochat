/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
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

  var REMOTE = 'https://example.com'; /* 开源占位：打包 APK 前必须改成你自己的服务器地址（与 SITE_URL 一致） */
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
