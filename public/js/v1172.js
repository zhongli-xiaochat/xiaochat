/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.17.2 前端延迟专项层（自包含 IIFE，只新增全局 XCReq / XCSWR /
   XCSkeleton / XC1172，不改任何现有页面逻辑，全部失败静默降级）：
   1) 请求优先级队列 XCReq：通话信令 > 聊天 > 行情 > 图片 > 上报，
      包装 window.fetch 分级并发（高优先直通、低优先排队），
      另暴露 XCReq.enqueue(fn, priority) 供各页主动入队；
   2) SWR 缓存 XCSWR：localStorage 缓存 BFF home/stock/lottery，
      先渲染缓存、后静默更新再渲染；
   3) 骨架屏 XCSkeleton：消息/发现/股票入口点击先出骨架，内容到即撤；
   4) 首屏 BFF：启动空闲预取 /api/bff/home 并缓存，股票/彩票页打开
      预取 /api/bff/stock、/api/bff/lottery（事件 xc1172:bff 广播）；
   5) 页面请求数统计：切页节流上报 POST /api/perf/page-report；
   6) 图片自适应：聊天/动态图 loading=lazy，/uploads 图改写
      /api/img?src=...&w=按容器宽&q=70&f=webp，失败回退原图；
   7) 快刷 ABR：读 /api/video/abr 档位，按 navigator.connection
      下行选档，写 video[data-abr] + 角标提示，不动播放源。
   回退开关：localStorage xc1172_off=1 刷新即整体停用。 */
(function () {
  'use strict';
  if (window.XC1172) return;
  var OFF = false;
  try { OFF = localStorage.getItem('xc1172_off') === '1'; } catch (e) {}
  if (OFF) { window.XC1172 = { off: true }; return; }

  var rawFetch = (typeof window.fetch === 'function') ? window.fetch.bind(window) : null;
  function idle(fn, timeout) {
    if ('requestIdleCallback' in window) requestIdleCallback(function () { try { fn(); } catch (e) {} }, { timeout: timeout || 2000 });
    else setTimeout(function () { try { fn(); } catch (e) {} }, 300);
  }
  function token() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ================= 1) 请求优先级队列 XCReq =================
     优先级数值越小越优先：call(0) 通话信令 / chat(1) 聊天 /
     normal(2) 其余业务（钱包/设置等，不排在行情后面）/
     market(3) 行情·彩票·BFF / image(4) 图片 / report(5) 上报。
     call/chat 直通不排队（只计数）；normal/market/image/report
     共用一个并发池（上限 6）并各有分级上限，排队时高优先先行、
     同级 FIFO，等待超 8 秒自动提级防饿死。 */
  var PRI = { call: 0, chat: 1, normal: 2, market: 3, image: 4, report: 5 };
  var CAP = { normal: 6, market: 4, image: 3, report: 2 };
  var POOL_CAP = 6;
  var running = { call: 0, chat: 0, normal: 0, market: 0, image: 0, report: 0 };
  var poolRunning = 0;
  var queue = []; /* {fn, pri, name, at, resolve, reject} */
  var stats = { total: 0, queued: 0, byPri: {} };

  function priName(p) {
    if (typeof p === 'string' && PRI[p] != null) return p;
    var n = Number(p);
    if (isFinite(n)) {
      for (var k in PRI) if (PRI[k] === n) return k;
      return n <= 0 ? 'call' : n === 1 ? 'chat' : n === 2 ? 'normal' : n === 3 ? 'market' : n === 4 ? 'image' : 'report';
    }
    return 'normal';
  }
  function effPri(item, now) {
    /* 老化提级：每等 8 秒提一级（最低提到 normal，不抢聊天/通话） */
    var waited = now - item.at;
    if (waited < 8000) return item.pri;
    return Math.max(PRI.normal, item.pri - Math.floor(waited / 8000));
  }
  function pump() {
    while (poolRunning < POOL_CAP && queue.length) {
      var now = Date.now(), best = -1, bestPri = Infinity;
      for (var i = 0; i < queue.length; i++) {
        var it = queue[i];
        if (running[it.name] >= (CAP[it.name] || POOL_CAP)) continue;
        var ep = effPri(it, now);
        if (ep < bestPri) { bestPri = ep; best = i; }
      }
      if (best < 0) return;
      runItem(queue.splice(best, 1)[0]);
    }
  }
  function runItem(item) {
    running[item.name]++; poolRunning++;
    var done = function () { running[item.name]--; poolRunning--; pump(); };
    var p;
    try { p = Promise.resolve(item.fn()); } catch (e) { done(); item.reject(e); return; }
    p.then(function (v) { done(); item.resolve(v); }, function (e) { done(); item.reject(e); });
  }
  function enqueue(fn, priority) {
    var name = priName(priority == null ? 'normal' : priority);
    stats.total++; stats.byPri[name] = (stats.byPri[name] || 0) + 1;
    if (name === 'call' || name === 'chat') {
      /* 高优先直通：不进池、不等待，只计数 */
      running[name]++;
      var p;
      try { p = Promise.resolve(fn()); } catch (e) { running[name]--; return Promise.reject(e); }
      return p.then(function (v) { running[name]--; return v; },
                    function (e) { running[name]--; throw e; });
    }
    stats.queued++;
    return new Promise(function (resolve, reject) {
      queue.push({ fn: fn, pri: PRI[name], name: name, at: Date.now(), resolve: resolve, reject: reject });
      pump();
    });
  }

  /* URL → 优先级分类（只认同源 /api/ 与 /uploads/，其余不接管） */
  function classify(url, method) {
    var u = String(url || '');
    var path = u;
    try { path = new URL(u, location.href).pathname; } catch (e) { path = u.split('?')[0]; }
    if (path.indexOf('/api/perf/page-report') === 0) return null; /* 自身上报不计数不排队 */
    if (path.indexOf('/uploads/') === 0 || path.indexOf('/api/img') === 0) return 'image';
    if (path.indexOf('/api/') !== 0) return null;
    /* 通话信令：HTTP 兜底信令/ICE/TURN 凭证，永不排队 */
    if (/^\/api\/(call|calls|rtc|webrtc|turn|ice)(\/|$)/.test(path)) return 'call';
    /* 聊天：消息收发/会话/已读/好友群组列表 + 鉴权刷新（排队会连环卡） */
    if (/^\/api\/(messages|conversations|friends|groups|auth\/refresh|auth\/login|auth\/register)(\/|$)/.test(path)) return 'chat';
    /* 上报：性能/遥测/定位/设备/错误上报，最低优先 */
    if (/^\/api\/(perf|telemetry|accel|heartbeat|ping)(\/|$)/.test(path) ||
        /^\/api\/(location|device)\/(report|upload|track|heartbeat)(\/|$)/.test(path) ||
        /\/(telemetry|heartbeat|sample|samples)(\/|$)/.test(path)) return 'report';
    /* 行情：股票/彩票/行情 BFF/快刷档位 */
    if (/^\/api\/(stock|stock2|lottery|market|quote|quotes|bff\/stock|bff\/lottery|video\/abr)(\/|$)/.test(path)) return 'market';
    /* 上传/流/导出不进队列（长连接与大文件，排队只会误伤） */
    if (/^\/api\/(upload|stream|export|download)(\/|$)/.test(path) || /\/stream(\/|$)/.test(path)) return null;
    return 'normal';
  }

  /* 页面请求计数（第 5 项的数据源，fetch 包装里顺带统计） */
  var curPage = 'chats';
  var pageStat = null; /* {page, since, total, byPri:{}, byPath:{}} */
  function newPageStat(page) {
    return { page: page || 'chats', since: Date.now(), total: 0, byPri: {}, byPath: {} };
  }
  pageStat = newPageStat(curPage);
  function countRequest(url, name) {
    try {
      pageStat.total++;
      pageStat.byPri[name] = (pageStat.byPri[name] || 0) + 1;
      var path = String(url || '').split('?')[0];
      try { path = new URL(url, location.href).pathname; } catch (e) {}
      /* 路径归一：数字段折叠，避免 byPath 爆炸 */
      path = path.replace(/\/\d+(?=\/|$)/g, '/:id');
      if (Object.keys(pageStat.byPath).length < 60 || pageStat.byPath[path]) {
        pageStat.byPath[path] = (pageStat.byPath[path] || 0) + 1;
      }
    } catch (e) {}
  }

  if (rawFetch && !window.__xc1172FetchWrapped) {
    window.__xc1172FetchWrapped = true;
    window.fetch = function (input, init) {
      var url = (typeof input === 'string') ? input : (input && input.url) || '';
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var name = null;
      try { name = classify(url, method); } catch (e) { name = null; }
      if (!name) return rawFetch(input, init);
      countRequest(url, name);
      /* 写操作（聊天发送/下单等）不排队防时序错乱，只给读请求分级；
         例外：上报类 POST 本就该让路，照常进最低优先队列 */
      if (method !== 'GET' && method !== 'HEAD' && name !== 'report') {
        return enqueue(function () { return rawFetch(input, init); },
                       (name === 'call' || name === 'chat') ? name : 'chat');
      }
      /* 给浏览器原生优先级提示（支持的引擎会据此调度连接） */
      var init2 = init;
      try {
        if (init && typeof init === 'object' && !('priority' in init)) {
          init2 = Object.assign({}, init, {
            priority: (name === 'call' || name === 'chat') ? 'high' : (name === 'report' || name === 'image') ? 'low' : 'auto'
          });
        }
      } catch (e) { init2 = init; }
      return enqueue(function () { return rawFetch(input, init2); }, name);
    };
  }

  window.XCReq = {
    enqueue: enqueue,
    PRIORITY: PRI,
    classify: classify,
    stats: function () {
      return { total: stats.total, queued: stats.queued, byPri: Object.assign({}, stats.byPri),
               running: Object.assign({}, running), waiting: queue.length };
    }
  };

  /* ================= 2) SWR 缓存 XCSWR =================
     键：bff:home / bff:stock / bff:lottery（也可传任意键+url）。
     按账号隔离（与 app.js xcSwrAccount 同口径读 xc_cache_me_v1），
     单条上限 300KB 防撑爆 localStorage。 */
  var BFF_URL = { 'bff:home': '/api/bff/home', 'bff:stock': '/api/bff/stock', 'bff:lottery': '/api/bff/lottery' };
  function acct() {
    try {
      var me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null');
      if (me && me.id) return String(me.id);
    } catch (e) {}
    return 'anon';
  }
  function swrKey(key) { return 'xc1172_swr_' + acct() + '_' + key; }
  function swrGet(key) {
    try {
      var v = JSON.parse(localStorage.getItem(swrKey(key)) || 'null');
      return (v && v.data !== undefined) ? v : null; /* {t, data} */
    } catch (e) { return null; }
  }
  function swrSet(key, data) {
    try {
      var s = JSON.stringify({ t: Date.now(), data: data });
      if (s.length < 300000) localStorage.setItem(swrKey(key), s);
    } catch (e) {}
  }
  function apiCall(path) {
    /* 优先走现有 api()（带令牌刷新/超时）；缺席时直连 fetch 兜底。
       注意 api() 内部 fetch 已被 XCReq 包装分级，这里不再重复入队。 */
    if (typeof window.api === 'function') return window.api(path, {});
    return rawFetch(path, { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() } })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok) { var e = new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）')); e.status = r.status; throw e; }
          return d;
        });
      });
  }
  var swrInflight = {};
  /* fetch(key, render, opts)：有缓存先 render(cached,{stale,ageMs})，
     后台静默拉新再 render(fresh,{stale:false})；无缓存等网络。
     opts: {url, maxAgeMs（缓存新鲜到此龄内跳过网络）, priority}。
     返回 Promise<{data, fromCache, error?}>，永不 reject。 */
  function swrFetch(key, render, opts) {
    opts = opts || {};
    var url = opts.url || BFF_URL[key] || key;
    var hit = swrGet(key);
    if (hit && typeof render === 'function') {
      try { render(hit.data, { stale: true, ageMs: Date.now() - hit.t, key: key }); } catch (e) {}
    }
    if (hit && opts.maxAgeMs && (Date.now() - hit.t) < opts.maxAgeMs) {
      return Promise.resolve({ data: hit.data, fromCache: true });
    }
    if (swrInflight[key]) {
      /* 在途去重但不吞回调：预取在途时页面再调 fetch，新鲜数据到后
         所有登记的 render 都要收到，否则页面永远停在旧缓存 */
      if (typeof render === 'function') swrInflight[key].renders.push(render);
      return swrInflight[key].promise;
    }
    var job = function () { return apiCall(url); };
    var p = (typeof window.api === 'function')
      ? job() /* api() 内 fetch 已分级 */
      : enqueue(job, opts.priority || (key === 'bff:home' ? 'normal' : 'market'));
    var entry = { renders: (typeof render === 'function') ? [render] : [], promise: null };
    swrInflight[key] = entry;
    entry.promise = p.then(function (data) {
      delete swrInflight[key];
      swrSet(key, data);
      entry.renders.forEach(function (fn) {
        try { fn(data, { stale: false, ageMs: 0, key: key }); } catch (e) {}
      });
      try {
        document.dispatchEvent(new CustomEvent('xc1172:bff', { detail: { key: key, url: url, data: data } }));
      } catch (e) {}
      return { data: data, fromCache: false };
    }).catch(function (err) {
      delete swrInflight[key];
      return { data: hit ? hit.data : null, fromCache: !!hit, error: err };
    });
    return entry.promise;
  }
  window.XCSWR = {
    get: function (key) { var h = swrGet(key); return h ? h.data : null; },
    peek: swrGet, /* {t, data} | null */
    set: swrSet,
    fetch: swrFetch,
    clear: function () {
      try {
        var pre = 'xc1172_swr_' + acct() + '_';
        Object.keys(localStorage).filter(function (k) { return k.indexOf(pre) === 0; })
          .forEach(function (k) { localStorage.removeItem(k); });
      } catch (e) {}
    },
    BFF_URL: BFF_URL
  };
  window.__xcBff = window.__xcBff || {};
  document.addEventListener('xc1172:bff', function (e) {
    try { if (e.detail && e.detail.key) window.__xcBff[e.detail.key.replace('bff:', '')] = e.detail.data; } catch (err) {}
  });

  /* ================= 3) 骨架屏 XCSkeleton ================= */
  var skelCssDone = false;
  function ensureSkelCss() {
    if (skelCssDone) return; skelCssDone = true;
    try {
      var st = document.createElement('style');
      st.id = 'xc1172SkelCss';
      st.textContent =
        '.xc1172-skel{padding:12px 14px;display:flex;flex-direction:column;gap:12px}' +
        '.xc1172-skel .r{display:flex;gap:12px;align-items:center}' +
        '.xc1172-skel .b{border-radius:10px;background:linear-gradient(100deg,rgba(128,128,128,.14) 40%,rgba(128,128,128,.28) 50%,rgba(128,128,128,.14) 60%);background-size:200% 100%;animation:xc1172sh 1.2s infinite}' +
        '.xc1172-skel .av{width:46px;height:46px;border-radius:50%;flex:none}' +
        '.xc1172-skel .ln{height:13px}' +
        '.xc1172-skel .card{height:120px}' +
        '@keyframes xc1172sh{from{background-position:180% 0}to{background-position:-20% 0}}' +
        '@media (prefers-reduced-motion:reduce){.xc1172-skel .b{animation:none}}';
      document.head.appendChild(st);
    } catch (e) {}
  }
  function skelHtml(rows, kind) {
    var h = '';
    if (kind === 'cards') {
      for (var i = 0; i < rows; i++) h += '<div class="b card"></div>';
    } else {
      for (var j = 0; j < rows; j++) {
        h += '<div class="r"><div class="b av"></div><div style="flex:1">' +
             '<div class="b ln" style="width:' + (52 + (j * 13) % 34) + '%;margin-bottom:8px"></div>' +
             '<div class="b ln" style="width:' + (34 + (j * 17) % 30) + '%"></div></div></div>';
      }
    }
    return h;
  }
  /* show(containerOrId, {rows, kind, onlyIfEmpty, timeoutMs})：
     容器已有真实内容时默认不盖（onlyIfEmpty）；内容一到（子节点
     变化且出现非骨架节点）或超时自动撤，绝不长期遮挡。 */
  function skelShow(target, opts) {
    opts = opts || {};
    var el = (typeof target === 'string') ? document.getElementById(target) : target;
    if (!el) return null;
    ensureSkelCss();
    if (el.querySelector(':scope > .xc1172-skel')) return el.querySelector(':scope > .xc1172-skel');
    if (opts.onlyIfEmpty !== false) {
      var hasContent = false;
      for (var i = 0; i < el.children.length; i++) {
        if (!el.children[i].classList.contains('xc1172-skel')) { hasContent = true; break; }
      }
      if (hasContent || (el.textContent || '').trim()) return null;
    }
    var box = document.createElement('div');
    box.className = 'xc1172-skel';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = skelHtml(opts.rows || 6, opts.kind || 'list');
    el.appendChild(box);
    var kill = function () { try { box.remove(); } catch (e) {} if (mo) mo.disconnect(); };
    var mo = null;
    try {
      mo = new MutationObserver(function () {
        for (var k = 0; k < el.children.length; k++) {
          if (el.children[k] !== box) { kill(); return; }
        }
        if (!box.isConnected) { if (mo) mo.disconnect(); }
      });
      mo.observe(el, { childList: true });
    } catch (e) {}
    setTimeout(kill, opts.timeoutMs || 6000);
    return box;
  }
  function skelHide(target) {
    var el = (typeof target === 'string') ? document.getElementById(target) : target;
    if (!el) return;
    el.querySelectorAll(':scope > .xc1172-skel').forEach(function (n) { n.remove(); });
  }
  window.XCSkeleton = { show: skelShow, hide: skelHide };

  /* ================= 4) BFF 预取 + 5) 切页上报（共用 switchNav 包装） ================= */
  var bffLastAt = {};
  function prefetchBff(key, force) {
    if (!token()) return Promise.resolve(null); /* 未登录不打 BFF */
    var now = Date.now();
    if (!force && bffLastAt[key] && now - bffLastAt[key] < 60000) return Promise.resolve(null);
    bffLastAt[key] = now;
    return swrFetch(key, null, { maxAgeMs: force ? 0 : 30000 }).catch(function () { return null; });
  }

  var lastReportAt = 0, pendingReport = null, reportTimer = null;
  function sendPageReport(stat, keepalive) {
    if (!stat || !stat.total || !token() || !rawFetch) return;
    var payload = {
      page: stat.page,
      request_count: stat.total,
      count: stat.total,
      total: stat.total,
      by_priority: stat.byPri,
      by_path: stat.byPath,
      duration_ms: Math.max(0, Date.now() - stat.since),
      ts: Date.now(),
      version: '1.17.2'
    };
    lastReportAt = Date.now();
    try {
      /* 用 rawFetch 绕开队列与计数，keepalive 保证切后台/关页也能送达；
         失败静默（统计数据不值得重试打扰用户） */
      rawFetch('/api/perf/page-report', {
        method: 'POST', keepalive: !!keepalive,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
        body: JSON.stringify(payload)
      }).catch(function () {});
    } catch (e) {}
  }
  function flushPageReport(force) {
    var stat = pageStat;
    pageStat = newPageStat(curPage);
    if (!stat.total) return;
    var wait = 10000 - (Date.now() - lastReportAt); /* 节流：最快 10 秒一条 */
    if (force || wait <= 0) { sendPageReport(stat, force); return; }
    /* 节流窗内合并：同页累加、异页保留最新一段，窗到再发 */
    if (pendingReport && pendingReport.page === stat.page) {
      pendingReport.total += stat.total;
      for (var k in stat.byPri) pendingReport.byPri[k] = (pendingReport.byPri[k] || 0) + stat.byPri[k];
      for (var p in stat.byPath) pendingReport.byPath[p] = (pendingReport.byPath[p] || 0) + stat.byPath[p];
    } else pendingReport = stat;
    if (!reportTimer) {
      reportTimer = setTimeout(function () {
        reportTimer = null;
        var s = pendingReport; pendingReport = null;
        if (s) sendPageReport(s, false);
      }, wait);
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushPageReport(true);
  });
  window.addEventListener('pagehide', function () { flushPageReport(true); });

  var NAV_SKEL = {
    chats: ['sideList', 'list'], friends: ['sideList', 'list'],
    wxdiscover: ['pageWxdiscover', 'cards'], discover: ['pageDiscover', 'cards'],
    moments: ['momentFeed', 'cards'], stock: ['stockMain', 'cards']
  };
  function onNav(nav) {
    try {
      if (nav && nav !== curPage) { flushPageReport(false); curPage = nav; pageStat.page = nav; pageStat.since = Date.now(); }
      var sk = NAV_SKEL[nav];
      if (sk) {
        /* 点击先骨架：等原 switchNav 把页面切出来后下一帧再判空注入，
           容器已有缓存内容时 onlyIfEmpty 自动跳过，不闪盖 */
        requestAnimationFrame(function () { skelShow(sk[0], { kind: sk[1], rows: sk[1] === 'cards' ? 3 : 7 }); });
      }
      if (nav === 'stock') idle(function () { prefetchBff('bff:stock'); }, 800);
      if (nav === 'wxdiscover' || nav === 'discover') idle(function () { prefetchBff('bff:home'); }, 1500);
    } catch (e) {}
  }
  function wrapSwitchNav() {
    if (window.__xc1172NavWrapped) return true;
    var raw = window.switchNav;
    if (typeof raw !== 'function') return false;
    window.__xc1172NavWrapped = true;
    window.switchNav = function (nav) {
      var r = raw.apply(this, arguments);
      onNav(nav);
      return r;
    };
    return true;
  }
  /* 彩票是弹窗层（openLottery29 懒加载），用点击捕获兜底预取；
     股票入口同理双保险（switchNav 包装被后加载模块再包也不丢） */
  document.addEventListener('click', function (e) {
    try {
      var el = e.target && e.target.closest ? e.target.closest('[onclick]') : null;
      var oc = el ? (el.getAttribute('onclick') || '') : '';
      if (oc.indexOf('openLottery29') >= 0) idle(function () { prefetchBff('bff:lottery'); }, 500);
      else if (oc.indexOf("switchNav('stock')") >= 0 || oc.indexOf('switchNav("stock")') >= 0) {
        requestAnimationFrame(function () { skelShow('stockMain', { kind: 'cards', rows: 3 }); });
        idle(function () { prefetchBff('bff:stock'); }, 800);
      }
    } catch (err) {}
  }, true);

  /* 启动后空闲预取 home BFF（登录态才打；缓存新鲜 30 秒内跳过） */
  function bootPrefetch() {
    idle(function () { prefetchBff('bff:home'); }, 2500);
  }
  if (document.readyState === 'complete') bootPrefetch();
  else window.addEventListener('load', bootPrefetch);

  /* ================= 6) 图片自适应 =================
     范围：聊天面板/动态/发现容器内的 /uploads/ 图片（头像等小图
     不动）；按容器显示宽×DPR 选档 w，q=70&f=webp；原图存
     data-xc-orig，加载失败自动回退原图且不再重试改写。 */
  var IMG_SCOPE = '#chatPanel, #chatListView, #momentFeed, #pageMoments, #pageDiscover, #pageWxdiscover, #pageAlbums';
  var IMG_W_STEPS = [240, 360, 480, 640, 800, 1080];
  function imgTargetW(img) {
    var w = 0;
    try {
      w = img.clientWidth || (img.parentElement && img.parentElement.clientWidth) || 0;
    } catch (e) {}
    var need = Math.round((w || 320) * Math.min(window.devicePixelRatio || 1, 2));
    for (var i = 0; i < IMG_W_STEPS.length; i++) if (need <= IMG_W_STEPS[i]) return IMG_W_STEPS[i];
    return 1080;
  }
  function adaptImg(img) {
    try {
      if (!img || img.dataset.xc1172Img) return;
      if (!img.closest || !img.closest(IMG_SCOPE)) return;
      var src = img.getAttribute('src') || '';
      if (!src) return;
      var path = src;
      try { path = new URL(src, location.href).pathname; } catch (e) { path = src.split('?')[0]; }
      if (path.indexOf('/uploads/') !== 0) return;
      if (/\.(gif|svg)$/i.test(path)) return;      /* 动图/矢量不转码 */
      if (path.indexOf('/thumb/') >= 0) return;    /* 已是缩略图 */
      img.dataset.xc1172Img = '1';
      img.dataset.xcOrig = src;
      if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
      if (!img.getAttribute('decoding')) img.setAttribute('decoding', 'async');
      img.addEventListener('error', function onErr() {
        img.removeEventListener('error', onErr);
        img.dataset.xc1172Img = 'fallback';
        if (img.dataset.xcOrig && img.getAttribute('src') !== img.dataset.xcOrig) {
          img.setAttribute('src', img.dataset.xcOrig);
        }
      });
      var w = imgTargetW(img);
      img.setAttribute('src', '/api/img?src=' + encodeURIComponent(path) + '&w=' + w + '&q=70&f=webp');
    } catch (e) {}
  }
  var imgPending = new Set(), imgScheduled = false;
  function queueImgs(root) {
    try {
      if (root && root.tagName === 'IMG') imgPending.add(root);
      if (root && root.querySelectorAll) {
        root.querySelectorAll('img').forEach(function (im) { imgPending.add(im); });
      }
    } catch (e) {}
    if (imgScheduled || !imgPending.size) return;
    imgScheduled = true;
    /* 节流：攒一帧批量处理，长列表滚动不逐图触发重排 */
    requestAnimationFrame(function () {
      imgScheduled = false;
      var batch = Array.from(imgPending); imgPending.clear();
      batch.forEach(adaptImg);
    });
  }

  /* ================= 7) 快刷 ABR =================
     GET /api/video/abr 档位（形状容错：levels/tiers/renditions，
     每档 {name|label, bitrate_kbps|bitrate, width, height}）；
     按 connection.downlink（Mbps）×0.7 选不超速的最高档，
     无 downlink 时按 effectiveType 估。只写 data-abr + 角标提示，
     不改 video src，不破坏现有播放/预加载逻辑。 */
  var abrLevels = null, abrChosen = null, abrFetchedAt = 0;
  function normLevels(d) {
    var list = null;
    if (Array.isArray(d)) list = d;
    else if (d && typeof d === 'object') {
      list = d.levels || d.tiers || d.renditions || d.rates ||
             (d.data && (d.data.levels || d.data.tiers || d.data.renditions)) || null;
    }
    if (!Array.isArray(list)) return null;
    var out = list.map(function (lv) {
      if (!lv || typeof lv !== 'object') return null;
      var kbps = Number(lv.bitrate_kbps || lv.bitrateKbps || lv.kbps ||
                        (lv.bitrate ? (lv.bitrate > 10000 ? lv.bitrate / 1000 : lv.bitrate) : 0)) || 0;
      var name = String(lv.name || lv.label || (lv.height ? lv.height + 'p' : '') || (kbps ? Math.round(kbps) + 'kbps' : ''));
      if (!name) return null;
      return { name: name, kbps: kbps, width: Number(lv.width) || 0, height: Number(lv.height) || 0 };
    }).filter(Boolean);
    out.sort(function (a, b) { return a.kbps - b.kbps; });
    return out.length ? out : null;
  }
  function pickLevel() {
    if (!abrLevels || !abrLevels.length) return null;
    var conn = navigator.connection || {};
    if (conn.saveData) return abrLevels[0];
    var downMbps = Number(conn.downlink) || 0;
    if (!downMbps) {
      var et = String(conn.effectiveType || '');
      downMbps = et === '4g' ? 8 : et === '3g' ? 1.2 : et === '2g' ? 0.25 : et === 'slow-2g' ? 0.08 : 0;
    }
    if (!downMbps) return abrLevels[Math.min(1, abrLevels.length - 1)]; /* 未知网速取次低档稳妥 */
    var budgetKbps = downMbps * 1000 * 0.7;
    var chosen = abrLevels[0];
    for (var i = 0; i < abrLevels.length; i++) {
      if (!abrLevels[i].kbps || abrLevels[i].kbps <= budgetKbps) chosen = abrLevels[i];
    }
    return chosen;
  }
  function applyAbrTo(video) {
    try {
      if (!video || !abrChosen) return;
      if (video.dataset.abr === abrChosen.name) return;
      video.dataset.abr = abrChosen.name;
      if (abrChosen.kbps) video.dataset.abrBitrate = String(Math.round(abrChosen.kbps));
      var tip = '画质 ' + abrChosen.name + '（按网速自动）';
      if (!video.title) video.title = tip;
      /* 角标：仅快刷/动态视频且父容器可定位时加，纯提示不拦截点击 */
      var parent = video.parentElement;
      if (parent && parent !== document.body &&
          (video.classList.contains('feed-video') || video.hasAttribute('data-full') || video.closest('#momentFeed, #pageMoments'))) {
        var badge = parent.querySelector(':scope > .xc1172-abr-badge');
        if (!badge) {
          if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
          badge = document.createElement('span');
          badge.className = 'xc1172-abr-badge';
          badge.style.cssText = 'position:absolute;top:8px;right:8px;z-index:3;pointer-events:none;' +
            'background:rgba(0,0,0,.45);color:#fff;font-size:11px;line-height:1;padding:4px 8px;border-radius:99px';
          parent.appendChild(badge);
        }
        badge.textContent = abrChosen.name;
        badge.title = tip;
      }
    } catch (e) {}
  }
  function scanVideos(root) {
    if (!abrChosen) return;
    try {
      if (root && root.tagName === 'VIDEO') applyAbrTo(root);
      if (root && root.querySelectorAll) root.querySelectorAll('video').forEach(applyAbrTo);
    } catch (e) {}
  }
  function loadAbr(force) {
    if (!token()) return;
    if (!force && abrLevels && Date.now() - abrFetchedAt < 10 * 60 * 1000) { abrChosen = pickLevel(); scanVideos(document); return; }
    apiCall('/api/video/abr') /* 内层 fetch 已按 market 分级，不重复入队防占池 */
      .then(function (d) {
        abrLevels = normLevels(d);
        abrFetchedAt = Date.now();
        abrChosen = pickLevel();
        if (abrChosen) scanVideos(document);
      })
      .catch(function () { /* 接口未就绪/失败：不标档、不打扰播放 */ });
  }
  try {
    if (navigator.connection && navigator.connection.addEventListener) {
      navigator.connection.addEventListener('change', function () {
        if (!abrLevels) return;
        abrChosen = pickLevel();
        scanVideos(document);
      });
    }
  } catch (e) {}

  /* DOM 观察：图片改写 + 视频标档共用一个节流 MutationObserver */
  function startObserver() {
    if (!document.body) return;
    queueImgs(document.body);
    idle(function () { loadAbr(false); }, 3000);
    try {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (n.nodeType !== 1) continue;
            queueImgs(n);
            if (abrChosen) scanVideos(n);
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startObserver);
  else startObserver();

  /* switchNav 在 app.js（defer 在前）已定义；若时序异常则重试包装 */
  if (!wrapSwitchNav()) {
    var tries = 0;
    var iv = setInterval(function () {
      if (wrapSwitchNav() || ++tries > 40) clearInterval(iv);
    }, 250);
  }

  window.XC1172 = {
    version: '1.17.2',
    req: window.XCReq,
    swr: window.XCSWR,
    skeleton: window.XCSkeleton,
    prefetchBff: prefetchBff,
    pageReport: function () { flushPageReport(true); },
    abr: {
      levels: function () { return abrLevels; },
      chosen: function () { return abrChosen; },
      refresh: function () { loadAbr(true); }
    },
    esc: esc
  };
})();
