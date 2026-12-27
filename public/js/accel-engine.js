/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.12.1) 加速引擎：可视化性能面板，全部真实数据、真实动作。
 * 指标来源（严禁编数）：
 *  - 网络延迟：真实 fetch /api/perf/ping 往返计时（3 次取中位），历史采样存本地画曲线
 *  - 启动耗时：performance 导航计时 + perf111 marks（本次冷启动实测）
 *  - 页面打开：包装 switchNav 实测切页到下一帧耗时
 *  - 缓存命中：perf111 __xcPerf.fetch 真实计数（hit/stale/persistHit/miss）
 *  - 已缓存量/存储占用：扫描 localStorage 真实字节 + navigator.storage.estimate
 *  - 节省流量：命中次数 × 已缓存条目平均大小，标注「估算」
 * 一键加速真动作：清过期缓存（>7 天持久化条目）/ 预取高频接口 / 压缩本地存储
 * （清重复与超限条目）/ 重新测速；前后数字真实回读对比。
 * 开关真实生效：智能预取（门控 app.js 预取）/ 本地缓存（perf111 缓存开关，刷新生效）
 * / 省流量（图片懒加载+停预取）/ 流畅优先（关动画与毛玻璃）/ 自动清理（启动清过期）。
 * 设置按账号持久化；无本地设置时用后台下发的默认值。 */
(function () {
  'use strict';
  if (window.__xcAccel) return;
  var LS_SET = 'xc_accel_set_v1_', LS_HIST = 'xc_accel_hist_v1_', LS_PAGE = 'xc_accel_pages_v1_';
  function uid() {
    try { var me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null'); if (me && me.id) return String(me.id); } catch (e) {}
    return 'anon';
  }
  var DEFAULTS = { prefetch: 1, localCache: 1, saveData: 0, smoothAnim: 0, autoClean: 1 };
  var settings = Object.assign({}, DEFAULTS);
  try { Object.assign(settings, JSON.parse(localStorage.getItem(LS_SET + uid()) || '{}')); } catch (e) {}
  var hasLocalSet = false;
  try { hasLocalSet = !!localStorage.getItem(LS_SET + uid()); } catch (e) {}

  function saveSettings() { try { localStorage.setItem(LS_SET + uid(), JSON.stringify(settings)); } catch (e) {} }
  function applySettings() {
    var h = document.documentElement;
    h.classList.toggle('xc-accel-smooth', !!settings.smoothAnim);
    h.classList.toggle('xc-accel-savedata', !!settings.saveData);
    try {
      if (settings.localCache) localStorage.removeItem('xc_perf111_off');
      else localStorage.setItem('xc_perf111_off', '1');
    } catch (e) {}
  }
  /* 后台默认值：本机没改过设置时采用 */
  if (!hasLocalSet) {
    fetch('/api/perf/defaults').then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.data) { Object.assign(settings, d.data); applySettings(); }
    }).catch(function () {});
  }

  /* ---------- 真实指标采集 ---------- */
  function hist() { try { return JSON.parse(localStorage.getItem(LS_HIST + uid()) || '[]'); } catch (e) { return []; } }
  function pushHist(ms) {
    var a = hist(); a.push({ t: Date.now(), ms: ms }); if (a.length > 30) a = a.slice(-30);
    try { localStorage.setItem(LS_HIST + uid(), JSON.stringify(a)); } catch (e) {}
    return a;
  }
  function wsSocket() {
    var s = window.socket || (typeof socket !== 'undefined' ? socket : null);
    return s && s.connected ? s : null;
  }
  function wsPingOnce() {
    return new Promise(function (resolve, reject) {
      var s = wsSocket(); if (!s) return reject(new Error('no ws'));
      var t0 = performance.now(), done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error('ws timeout')); } }, 3000);
      s.emit('perf:ping', { c: Date.now() }, function () {
        if (done) return; done = true; clearTimeout(timer);
        resolve(Math.round(performance.now() - t0));
      });
    });
  }
  function pingOnce() {
    var t0 = performance.now();
    return fetch('/api/perf/ping?t=' + Date.now(), { cache: 'no-store', keepalive: true })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function () { return Math.round(performance.now() - t0); });
  }
  /* v1.17.1 连接预热：空闲时先把 WS/HTTPS 通道焐热，测速和首个接口不吃冷连接 */
  function prewarm() {
    var run = function () {
      if (wsSocket()) wsPingOnce().catch(function () {});
      fetch('/api/perf/ping', { cache: 'no-store', keepalive: true }).catch(function () {});
    };
    if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 3000 }); else setTimeout(run, 800);
  }
  function measureLatency() {
    /* v1.17.1 优先走已建立 Socket.IO 量往返（不含 DNS/TLS/新建连接），无 WS 回退 HTTPS 并标注口径 */
    var useWs = !!wsSocket();
    var once = useWs ? wsPingOnce : pingOnce;
    var samples = [];
    var chain = Promise.resolve();
    [0, 1, 2].forEach(function () {
      chain = chain.then(function () { return once().then(function (ms) { samples.push(ms); }); });
    });
    return chain.then(function () {
      samples.sort(function (a, b) { return a - b; });
      var med = samples[Math.floor(samples.length / 2)];
      pushHist(med);
      return { ms: med, samples: samples, mode: useWs ? 'ws' : 'https' };
    }).catch(function (e) {
      if (!useWs) throw e;
      return pingOnce().then(function (ms) { pushHist(ms); return { ms: ms, samples: [ms], mode: 'https' }; });
    });
  }
  function startupMs() {
    try {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (nav && nav.domContentLoadedEventEnd > 0) return Math.round(nav.domContentLoadedEventEnd);
    } catch (e) {}
    var m = window.__xcPerf && window.__xcPerf.marks;
    if (m && m.domContentLoaded) return m.domContentLoaded;
    return null;
  }
  function cacheStats() {
    var f = (window.__xcPerf && window.__xcPerf.fetch) || {};
    var hits = (f.hit || 0) + (f.stale || 0) + (f.persistHit || 0) + (f.offlineFallback || 0);
    var miss = f.miss || 0;
    var total = hits + miss;
    var bytes = 0, entries = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && (k.indexOf('xc_pcache_v1_') === 0 || k.indexOf('xc_cache_') === 0)) {
          bytes += (localStorage.getItem(k) || '').length * 2; entries++;
        }
      }
    } catch (e) {}
    var avgEntry = entries ? bytes / entries : 0;
    return {
      hits: hits, miss: miss, rate: total ? hits / total : null,
      bytes: bytes, entries: entries,
      savedBytes: Math.round(hits * avgEntry), /* 估算口径：命中×平均条目大小 */
    };
  }
  function localBytes() {
    var b = 0;
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); b += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch (e) {}
    return b;
  }
  function pageStats() {
    try { return JSON.parse(localStorage.getItem(LS_PAGE + uid()) || '[]'); } catch (e) { return []; }
  }
  /* 切页耗时实测：包装 switchNav（app.js 加载后才存在，轮询挂载） */
  (function hookSwitchNav() {
    if (typeof window.switchNav !== 'function' || window.switchNav.__xcAccel) {
      if (!window.__xcAccelHookTries) window.__xcAccelHookTries = 0;
      if (window.__xcAccelHookTries++ < 50) setTimeout(hookSwitchNav, 200);
      return;
    }
    var orig = window.switchNav;
    window.switchNav = function (nav) {
      var t0 = performance.now();
      var r = orig.apply(this, arguments);
      requestAnimationFrame(function () {
        var ms = Math.round(performance.now() - t0);
        var a = pageStats(); a.push({ nav: nav, ms: ms, t: Date.now() });
        if (a.length > 20) a = a.slice(-20);
        try { localStorage.setItem(LS_PAGE + uid(), JSON.stringify(a)); } catch (e) {}
      });
      return r;
    };
    window.switchNav.__xcAccel = true;
  })();

  /* ---------- 一键加速真动作 ---------- */
  function cleanExpired() {
    var removed = 0, freed = 0, cutoff = Date.now() - 7 * 864e5;
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      keys.forEach(function (k) {
        if (!k || k.indexOf('xc_pcache_v1_') !== 0) return;
        try {
          var o = JSON.parse(localStorage.getItem(k) || '{}');
          if (o.t && o.t < cutoff) { freed += (localStorage.getItem(k) || '').length * 2; localStorage.removeItem(k); removed++; }
        } catch (e) { localStorage.removeItem(k); removed++; }
      });
    } catch (e) {}
    return { removed: removed, freed: freed };
  }
  function compactStorage() {
    /* 压缩本地存储：清掉超大单条持久化缓存（>128KB 本不该存在）与损坏条目 */
    var removed = 0, freed = 0;
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      keys.forEach(function (k) {
        if (!k || k.indexOf('xc_pcache_v1_') !== 0) return;
        var v = localStorage.getItem(k) || '';
        var bad = v.length > 160 * 1024;
        if (!bad) { try { JSON.parse(v); } catch (e) { bad = true; } }
        if (bad) { freed += v.length * 2; localStorage.removeItem(k); removed++; }
      });
    } catch (e) {}
    return { removed: removed, freed: freed };
  }
  function prefetchHot() {
    if (settings.saveData) return Promise.resolve({ skipped: '省流量模式已开，跳过预取' });
    var urls = ['/api/messages/conversations', '/api/friends/list', '/api/groups/mine'];
    var done = 0;
    return Promise.all(urls.map(function (u) {
      return fetch(u, { headers: authHeader() }).then(function (r) { if (r.ok) done++; }).catch(function () {});
    })).then(function () { return { done: done, total: urls.length }; });
  }
  function authHeader() {
    try {
      var t = localStorage.getItem('xc_token') || sessionStorage.getItem('xc_token') || '';
      return t ? { Authorization: 'Bearer ' + t } : {};
    } catch (e) { return {}; }
  }
  function reportSample(latencyMs, mode) {
    var cs = cacheStats();
    var body = {
      latencyMs: latencyMs, latencyMode: mode || '', startupMs: startupMs() || -1,
      cacheHitRate: cs.rate == null ? -1 : cs.rate,
      cacheHits: cs.hits, cacheMiss: cs.miss, savedBytes: cs.savedBytes,
      version: (document.querySelector('[data-xc-version-label]') || {}).textContent || '',
    };
    fetch('/api/perf/report', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, authHeader()), body: JSON.stringify(body) }).catch(function () {});
  }

  /* ---------- 面板 UI ---------- */
  var CSS = ''
    + '.xc-accel-ov{position:fixed;inset:0;z-index:1600;background:var(--bg,#f5f6f8);color:var(--text,#191c22);overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}'
    + '.xc-accel-wrap{max-width:560px;margin:0 auto;padding:18px 16px 40px}'
    + '.xc-accel-top{display:flex;align-items:center;gap:12px;margin-bottom:6px}'
    + '.xc-accel-back{width:36px;height:36px;border-radius:50%;border:1px solid var(--border,#e6e8ee);background:var(--panel,#fff);color:var(--text,#191c22);font-size:18px;cursor:pointer;flex:none}'
    + '.xc-accel-title{font-size:21px;font-weight:700;letter-spacing:.02em}'
    + '.xc-accel-sub{color:var(--muted,#8b91a1);font-size:13px;margin:2px 0 18px 48px}'
    + '.xc-accel-card{background:var(--panel,#fff);border:1px solid var(--border,#e6e8ee);border-radius:16px;padding:18px;margin-bottom:12px}'
    + '.xc-accel-gauge{display:flex;align-items:center;gap:20px}'
    + '.xc-accel-big{font-size:44px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums}'
    + '.xc-accel-unit{font-size:15px;color:var(--muted,#8b91a1);font-weight:500}'
    + '.xc-accel-lbl{color:var(--muted,#8b91a1);font-size:13px;margin-top:6px}'
    + '.xc-accel-grade{display:inline-block;padding:3px 10px;border-radius:20px;font-size:12px;font-weight:600;margin-top:10px}'
    + '.xc-accel-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px}'
    + '.xc-accel-cell{background:var(--panel,#fff);border:1px solid var(--border,#e6e8ee);border-radius:16px;padding:16px}'
    + '.xc-accel-num{font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}'
    + '.xc-accel-btn{width:100%;padding:16px;border:0;border-radius:14px;background:var(--accent,#2F3440);color:#fff;font-size:17px;font-weight:700;cursor:pointer}'
    + '.xc-accel-btn:disabled{opacity:.55}'
    + '.xc-accel-row{display:flex;align-items:center;gap:12px;padding:15px 2px;border-bottom:1px solid var(--border,#e6e8ee)}'
    + '.xc-accel-row:last-child{border-bottom:0}'
    + '.xc-accel-row-t{flex:1}.xc-accel-row-t b{font-size:16px;font-weight:600;display:block}'
    + '.xc-accel-row-t span{color:var(--muted,#8b91a1);font-size:12.5px;display:block;margin-top:2px;line-height:1.45}'
    + '.xc-ios-sw{position:relative;width:51px;height:31px;flex:none;cursor:pointer}'
    + '.xc-ios-sw input{opacity:0;width:0;height:0;position:absolute}'
    + '.xc-ios-sw i{position:absolute;inset:0;border-radius:31px;background:var(--panel3,#d9dce4);transition:background .22s}'
    + '.xc-ios-sw i:before{content:"";position:absolute;width:27px;height:27px;border-radius:50%;background:#fff;top:2px;left:2px;transition:transform .22s;box-shadow:0 2px 6px rgba(0,0,0,.35)}'
    + '.xc-ios-sw input:checked+i{background:var(--accent,#2F3440)}'
    + '.xc-ios-sw input:checked+i:before{transform:translateX(20px)}'
    + '.xc-accel-note{color:var(--muted,#8b91a1);font-size:12px;line-height:1.6;margin-top:14px}'
    + '.xc-accel-result{color:#1f9d55;font-size:13.5px;line-height:1.7;margin-top:12px;white-space:pre-line}'
    + 'html.xc-accel-smooth *,html.xc-accel-smooth *:before,html.xc-accel-smooth *:after{animation-duration:.01ms!important;transition-duration:.01ms!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}'
    + 'html.xc-accel-savedata img{content-visibility:auto}';
  function fmtBytes(b) {
    if (b == null) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function grade(ms) {
    if (ms == null) return { t: '还没测', c: 'var(--panel2,#eef0f4)', fg: 'var(--muted,#8b91a1)' };
    if (ms <= 120) return { t: '很顺畅', c: 'rgba(31,157,85,.13)', fg: '#1f9d55' };
    if (ms <= 300) return { t: '顺畅', c: 'rgba(31,157,85,.13)', fg: '#1f9d55' };
    if (ms <= 700) return { t: '有点慢', c: 'rgba(183,121,31,.14)', fg: '#b7791f' };
    return { t: '网络较差', c: 'rgba(217,45,32,.11)', fg: '#d92d20' };
  }
  function sparkline(a) {
    if (!a || a.length < 2) return '<div style="color:var(--muted,#8b91a1);font-size:12.5px">多测几次，这里会画出你的网络变化曲线</div>';
    var W = 520, H = 84, P = 8;
    var max = Math.max.apply(null, a.map(function (x) { return x.ms; }).concat([100]));
    var pts = a.map(function (x, i) {
      return (P + i * (W - 2 * P) / (a.length - 1)).toFixed(1) + ',' + (H - P - (x.ms / max) * (H - 2 * P)).toFixed(1);
    }).join(' ');
    var last = a[a.length - 1];
    var lx = (W - P).toFixed(1), ly = (H - P - (last.ms / max) * (H - 2 * P)).toFixed(1);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:84px;display:block" role="img" aria-label="延迟曲线">'
      + '<line x1="' + P + '" y1="' + (H - P) + '" x2="' + (W - P) + '" y2="' + (H - P) + '" stroke="var(--border,#e6e8ee)"/>'
      + '<polyline points="' + pts + '" fill="none" stroke="var(--accent,#2F3440)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'
      + '<circle cx="' + lx + '" cy="' + ly + '" r="4" fill="var(--panel,#fff)" stroke="var(--accent,#2F3440)" stroke-width="2"/></svg>'
      + '<div style="color:var(--muted,#8b91a1);font-size:12px">最近 ' + a.length + ' 次实测 · 最高 ' + max + ' ms</div>';
  }
  var SWITCHES = [
    ['prefetch', '智能预取', '空闲时提前把常用页面数据备好，点开不用等'],
    ['localCache', '本地缓存', '页面数据存手机里，打开先显示、后台悄悄更新（改完刷新 App 生效）'],
    ['saveData', '省流量模式', '停预取、图片按需加载，流量少花一点'],
    ['smoothAnim', '流畅优先', '关掉动画和毛玻璃特效，老手机滑动更跟手'],
    ['autoClean', '自动清理缓存', '打开 App 时清掉超过 7 天的过期缓存'],
  ];
  function render(ov, state) {
    var cs = cacheStats(), pages = pageStats(), h = hist();
    var lastMs = state.latency != null ? state.latency : (h.length ? h[h.length - 1].ms : null);
    var g = grade(state.latencyErr ? null : lastMs);
    var pageAvg = pages.length ? Math.round(pages.reduce(function (s, p) { return s + p.ms; }, 0) / pages.length) : null;
    var su = startupMs();
    ov.innerHTML = '<div class="xc-accel-wrap">'
      + '<div class="xc-accel-top"><button class="xc-accel-back" id="xcAccelBack" aria-label="返回">‹</button>'
      + '<div class="xc-accel-title">加速引擎</div></div>'
      + '<div class="xc-accel-sub">下面的数字都是这台手机刚刚实测的，不是演示数据</div>'
      + '<div class="xc-accel-card"><div class="xc-accel-gauge"><div style="flex:1">'
      +  '<div class="xc-accel-lbl" style="margin:0 0 6px">网络顺不顺（' + (state.latencyMode === 'https' ? 'HTTPS 往返，含建连' : '已建连接往返') + '）</div>'
      + '<div class="xc-accel-big">' + (state.latencyErr ? '测不到' : lastMs == null ? '—' : lastMs + '<span class="xc-accel-unit"> ms</span>') + '</div>'
      + '<span class="xc-accel-grade" style="background:' + g.c + ';color:' + g.fg + '">' + (state.latencyErr ? '当前连不上服务器' : g.t) + '</span>'
      + '</div><button class="xc-accel-btn" id="xcAccelPing" style="width:auto;padding:12px 20px;font-size:15px">' + (state.measuring ? '测速中…' : '测一下') + '</button></div>'
      + '<div style="margin-top:14px">' + sparkline(h) + '</div></div>'
      + '<div class="xc-accel-grid">'
      + cell(su == null ? '—' : (su / 1000).toFixed(2) + '<span class="xc-accel-unit"> 秒</span>', '这次打开 App 用时', '从点开到界面出来')
      + cell(pageAvg == null ? '—' : pageAvg + '<span class="xc-accel-unit"> ms</span>', '切换页面速度', pages.length ? '最近 ' + pages.length + ' 次平均' : '切几次页面后就有数据')
      + cell(cs.rate == null ? '—' : Math.round(cs.rate * 100) + '<span class="xc-accel-unit"> %</span>', '本地秒开占比', cs.hits + cs.miss ? '秒开 ' + cs.hits + ' 次 · 联网取 ' + cs.miss + ' 次' : '用一会儿后就有数据')
      + cell(fmtBytes(cs.savedBytes), '省下的流量（估算）', '按秒开次数×缓存平均大小估算')
      + cell(fmtBytes(cs.bytes), '已备好的本地数据', cs.entries + ' 条，断网也能看')
      + cell(fmtBytes(localBytes()), '本地存储占用', '含缓存与设置')
      + '</div>'
      + '<button class="xc-accel-btn" id="xcAccelBoost"' + (state.boosting ? ' disabled' : '') + '>' + (state.boosting ? '加速中…' : '一键加速') + '</button>'
      + (state.result ? '<div class="xc-accel-result">' + state.result + '</div>' : '')
      + '<div class="xc-accel-card" style="margin-top:14px;padding-top:6px;padding-bottom:6px">'
      + SWITCHES.map(function (s) {
        return '<div class="xc-accel-row"><div class="xc-accel-row-t"><b>' + s[1] + '</b><span>' + s[2] + '</span></div>'
          + '<label class="xc-ios-sw"><input type="checkbox" data-accel-set="' + s[0] + '"' + (settings[s[0]] ? ' checked' : '') + '><i></i></label></div>';
      }).join('')
      + '</div>'
      + '<div class="xc-accel-note">说明：延迟是手机到小聊服务器的真实往返时间，受你所在网络影响；'
      + '「本地秒开」指页面直接用手机里备好的数据显示、不用等网络。开关改完立即保存到你的账号下。</div>'
      + '</div>';
    ov.querySelector('#xcAccelBack').onclick = close;
    ov.querySelector('#xcAccelPing').onclick = function () { doMeasure(ov, state); };
    ov.querySelector('#xcAccelBoost').onclick = function () { doBoost(ov, state); };
    ov.querySelectorAll('[data-accel-set]').forEach(function (inp) {
      inp.onchange = function () {
        settings[inp.dataset.accelSet] = inp.checked ? 1 : 0;
        saveSettings(); applySettings();
        if (window.toast) toast(inp.checked ? '已开启' : '已关闭');
      };
    });
  }
  function cell(num, lbl, sub) {
    return '<div class="xc-accel-cell"><div class="xc-accel-num">' + num + '</div>'
      + '<div class="xc-accel-lbl">' + lbl + '</div>'
      + '<div style="color:var(--muted,#8b91a1);font-size:12px;margin-top:3px">' + sub + '</div></div>';
  }
  function doMeasure(ov, state) {
    state.measuring = true; state.latencyErr = false; render(ov, state);
    measureLatency().then(function (r) {
      state.measuring = false; state.latency = r.ms; state.latencyMode = r.mode; render(ov, state); reportSample(r.ms, r.mode);
    }).catch(function () {
      state.measuring = false; state.latencyErr = true; render(ov, state);
    });
  }
  function doBoost(ov, state) {
    state.boosting = true; state.result = ''; render(ov, state);
    var beforeBytes = localBytes(), beforeCs = cacheStats();
    var c1 = cleanExpired(), c2 = compactStorage();
    prefetchHot().then(function (pf) {
      return measureLatency().then(function (r) { return { pf: pf, ms: r.ms, mode: r.mode }; })
        .catch(function () { return { pf: pf, ms: null }; });
    }).then(function (r) {
      var afterBytes = localBytes(), afterCs = cacheStats();
      var lines = [];
      lines.push('清掉过期/损坏缓存 ' + (c1.removed + c2.removed) + ' 条，释放 ' + fmtBytes(c1.freed + c2.freed));
      if (r.pf.skipped) lines.push(r.pf.skipped);
      else lines.push('已预备常用数据 ' + r.pf.done + '/' + r.pf.total + ' 项，下次打开直接显示');
      lines.push('本地数据 ' + fmtBytes(beforeCs.bytes) + ' → ' + fmtBytes(afterCs.bytes));
      lines.push(r.ms == null ? '重新测速失败：当前连不上服务器' : '当前网络延迟 ' + r.ms + ' ms（' + (r.mode === 'https' ? 'HTTPS往返' : '已建连接往返') + '，' + grade(r.ms).t + '）');
      state.boosting = false; state.result = lines.join('\n');
      if (r.ms != null) { state.latency = r.ms; state.latencyMode = r.mode; state.latencyErr = false; reportSample(r.ms, r.mode); }
      render(ov, state);
    });
  }
  var overlay = null;
  function open() {
    if (!document.getElementById('xcAccelCss')) {
      var st = document.createElement('style'); st.id = 'xcAccelCss'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    if (overlay) overlay.remove();
    overlay = document.createElement('div');
    overlay.className = 'xc-accel-ov'; overlay.id = 'xcAccelPanel';
    document.body.appendChild(overlay);
    var state = { latency: null, measuring: false, boosting: false, result: '', latencyErr: false };
    render(overlay, state);
    doMeasure(overlay, state); /* 打开即真实测速 */
  }
  function close() { if (overlay) { overlay.remove(); overlay = null; } }

  applySettings(); prewarm();
  if (settings.autoClean) { try { cleanExpired(); } catch (e) {} }
  window.__xcAccel = { open: open, close: close, settings: settings, measureLatency: measureLatency, cacheStats: cacheStats, cleanExpired: cleanExpired,
    /* (v1.13) 供 v113.js 四档热生效：合并开关并立即保存+应用 */
    setSettings: function (patch) { Object.assign(settings, patch || {}); saveSettings(); applySettings(); return settings; },
    applySettings: applySettings, saveSettings: saveSettings };
  window.openAccelEngine = open;
})();
