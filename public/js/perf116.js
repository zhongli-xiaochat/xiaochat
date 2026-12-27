/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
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
