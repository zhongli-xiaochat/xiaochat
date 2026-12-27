/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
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
      s.src = '/js/storage-backup.js?v=1348';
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
