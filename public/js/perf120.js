/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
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
    { src: '/js/bundle-features.js?v=1348', key: 'bundle', chunked: true },
    { src: '/js/dressup-mall.js?v=1348', key: 'dressup' },
    { src: '/js/qrcode-gen.js?v=1348', key: 'qrcode' }
  ];
  /* (优化1) 第二梯队：非首屏 defer 脚本（约 898KB）移出启动链，enterApp 后
     空闲按原相对顺序加载；对应 CSS 随脚本异步注入（先 CSS 后 JS，防无样式
     闪现）。必须在 bundle 之后执行：frog/music/lottery 要覆盖 bundle 的
     openWheel/openMusicF11/openLottery29 旧入口，顺序反了会被旧版盖回。
     入口未就绪时内联 onclick 点击排队重放（见下方 click 拦截），程序化
     调用走入口桩（stub）触发紧急加载后补调，逐入口不死按钮。 */
  var TIER2 = [
    { src: '/js/v113-frog.js?v=1348', key: 'frog', css: '/css/v113-frog.css?v=1348',
      entries: ['openWheel', 'v113Wheel', 'openWarehouse1142', 'v113Warehouse', 'v113SpeedShop', 'v113FrogSet', 'v113EggClaim', 'v113OptimizeLatency'] },
    { src: '/js/music113.js?v=1348', key: 'music113', css: '/css/music113.css?v=1348',
      entries: ['openMusic113', 'openMusicF11', 'openMusicPlayer113', 'music113Toggle', 'closeMusic113'] },
    { src: '/js/v114.js?v=1348', key: 'v114', css: '/css/v114.css?v=1348',
      entries: ['openNfc114', 'openBt114', 'matchContacts1142'] },
    { src: '/js/virus115.js?v=1348', key: 'virus115',
      entries: ['openVirus115', 'closeVirus115'] },
    { src: '/js/trade118.js?v=1348', key: 'trade118', css: '/css/trade118.css?v=1348',
      entries: ['openTrade118', 'closeTrade118'] },
    { src: '/js/lottery1183.js?v=1348', key: 'lottery1183', css: '/css/lottery1183.css?v=1348',
      entries: ['openLottery1183', 'openLottery29', 'closeLottery1183'] },
    { src: '/js/wealth1186.js?v=1348', key: 'wealth1186', css: '/css/wealth1186.css?v=1348',
      entries: ['openWealth1186', 'closeWealth1186'] },
    { src: '/js/arena1186.js?v=1348', key: 'arena1186', css: '/css/arena1186.css?v=1348',
      entries: ['openArena1186', 'closeArena1186'] },
    { src: '/js/fx1187.js?v=1348', key: 'fx1187', css: '/css/fx1187.css?v=1348',
      entries: ['openFx1187', 'closeFx1187'] },
    { src: '/js/econ120.js?v=1348', key: 'econ120', css: '/css/econ120.css?v=1348',
      entries: ['openEcon120', 'closeEcon120'] },
    { src: '/js/equity.js?v=1348', key: 'equity', css: '/css/equity.css?v=1348',
      entries: ['openEquity', 'closeEquity'] },
    { src: '/js/v121.js?v=1348', key: 'v121', entries: ['openV121','closeV121'] },
    { src: '/js/oss122.js?v=1348', key: 'oss122', entries: ['openOss122','closeOss122'] },
    { src: '/js/vpay.js?v=1348', key: 'vpay',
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
