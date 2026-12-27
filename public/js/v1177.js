/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
   v1.17.7 前端性能层（defer 引入，自包含 IIFE，失败静默不拖垮业务）：
   1) 图片懒加载兜底：首扫 + MutationObserver 监听新增节点，给 <img>
      补 loading="lazy" / decoding="async"；已有属性绝不改写，
      显式 fetchpriority="high" 或 data-xc-eager 的首屏图不降级。
   2) 长任务监测：PerformanceObserver('longtask') 计数 + 采样 FPS，
      暴露 window.__xc1177Perf { longTasks, fps, ... } 供排查/上报读。
   3) 死按钮排查辅助：点击后 800ms 内无任何 DOM 响应（结构/显隐/
      aria-expanded/输入类型变化）且无内联 onclick 的按钮，判定为
      「疑似死按钮」console.warn；全局 5 秒节流、同一按钮只报一次，
      只做排查提示，绝不拦截或改写点击行为。
   列表 content-visibility 与动画 transform/opacity 约束在 v1177.css。
   ============================================================ */
(function () {
  'use strict';
  if (window.__xc1177Perf) return;

  var perf = {
    longTasks: 0,        /* >50ms 长任务次数 */
    longTaskMs: 0,       /* 长任务累计时长(ms) */
    maxLongTaskMs: 0,    /* 单次最长(ms) */
    fps: 0,              /* 最近一次 1 秒采样窗口的帧率 */
    fpsSampledAt: 0,     /* fps 采样完成时刻(Date.now) */
    imgsLazy: 0,         /* 本层补上 loading/decoding 的图片数 */
    deadButtons: 0,      /* 疑似死按钮告警次数 */
    deadSuppressed: 0,   /* 被节流/去重压下的告警次数 */
    lastDeadButton: '',  /* 最近一次告警的按钮签名 */
    startedAt: Date.now(),
    reset: function () {
      perf.longTasks = 0; perf.longTaskMs = 0; perf.maxLongTaskMs = 0;
      perf.deadButtons = 0; perf.deadSuppressed = 0; perf.lastDeadButton = '';
    },
    stop: function () { stopAll(); }
  };
  window.__xc1177Perf = perf;

  var stopped = false;
  var timers = [];
  function later(fn, ms) { var t = setTimeout(fn, ms); timers.push(t); return t; }

  /* ================= 1) 图片懒加载兜底 ================= */
  function tuneImg(img) {
    if (!img || img.tagName !== 'IMG') return;
    var eager = false;
    try {
      eager = img.hasAttribute('data-xc-eager') ||
        (img.getAttribute('fetchpriority') || '').toLowerCase() === 'high';
    } catch (e) {}
    var touched = false;
    try {
      if (!eager && !img.hasAttribute('loading')) {
        img.setAttribute('loading', 'lazy'); touched = true;
      }
      if (!img.hasAttribute('decoding')) {
        img.setAttribute('decoding', 'async'); touched = true;
      }
    } catch (e) {}
    if (touched) perf.imgsLazy++;
  }
  function tuneTree(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'IMG') { tuneImg(node); return; }
    if (node.querySelectorAll) {
      var imgs = node.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) tuneImg(imgs[i]);
    }
  }

  /* 新增节点先入队、微任务合并处理：一批 innerHTML 只扫一轮 */
  var pendingNodes = [];
  var flushQueued = false;
  function flushNodes() {
    flushQueued = false;
    var nodes = pendingNodes; pendingNodes = [];
    for (var i = 0; i < nodes.length; i++) tuneTree(nodes[i]);
  }
  function queueNode(node) {
    pendingNodes.push(node);
    if (flushQueued) return;
    flushQueued = true;
    if (window.queueMicrotask) queueMicrotask(flushNodes);
    else later(flushNodes, 0);
  }

  var imgObserver = null;
  try {
    tuneTree(document.documentElement);
    if (window.MutationObserver && document.documentElement) {
      imgObserver = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) queueNode(added[j]);
        }
      });
      imgObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
  } catch (e) {}

  /* ================= 2) 长任务 + FPS 采样 ================= */
  var longTaskObserver = null;
  try {
    if (window.PerformanceObserver) {
      longTaskObserver = new PerformanceObserver(function (list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) {
          var d = entries[i].duration || 0;
          perf.longTasks++;
          perf.longTaskMs += Math.round(d);
          if (d > perf.maxLongTaskMs) perf.maxLongTaskMs = Math.round(d);
        }
      });
      /* buffered: 把本脚本执行前的长任务也补进来（启动期最值得看） */
      longTaskObserver.observe({ type: 'longtask', buffered: true });
    }
  } catch (e) { longTaskObserver = null; }

  /* FPS 采样：采 1 秒、歇 4 秒循环，不常驻 rAF 唤醒合成器；
     页面隐藏时不采（rAF 本就停摆，采出来是假数）。 */
  var fpsRaf = 0;
  function sampleFps() {
    if (stopped) return;
    if (document.hidden || !window.requestAnimationFrame) {
      later(sampleFps, 4000);
      return;
    }
    var frames = 0;
    var start = 0;
    function tick(ts) {
      if (stopped) return;
      if (!start) start = ts;
      frames++;
      if (ts - start < 1000) { fpsRaf = requestAnimationFrame(tick); return; }
      perf.fps = Math.round(frames * 1000 / Math.max(1, ts - start));
      perf.fpsSampledAt = Date.now();
      later(sampleFps, 4000);
    }
    fpsRaf = requestAnimationFrame(tick);
  }
  try { sampleFps(); } catch (e) {}

  /* ================= 3) 死按钮排查辅助 =================
     点击后开一个 800ms 观察窗：期间出现结构变化、class/hidden/
     aria-expanded/type 属性变化（排除 perf111 的 xc-pressed 按下态），
     或 hash 变化，即视为有响应。无响应 + 无内联 onclick + 非
     submit/reset/链接/文件 label，才告警。纯静默副作用（复制、播放、
     纯网络请求）的按钮可能误报，故文案写「疑似」，且强节流去重。 */
  var DEAD_WINDOW_MS = 800;
  var WARN_INTERVAL_MS = 5000;
  var lastWarnAt = 0;
  var warnedSigs = Object.create(null);
  var pendingChecks = [];   /* {sig, el, responded, hash} */
  var deadObserver = null;

  function buttonSig(el) {
    var text = '';
    try { text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24); } catch (e) {}
    var cls = '';
    try { cls = String(el.className || '').trim().split(/\s+/).slice(0, 3).join('.'); } catch (e) {}
    return (el.tagName || 'BUTTON').toLowerCase() +
      (el.id ? '#' + el.id : '') +
      (cls ? '.' + cls : '') +
      (text ? ' "' + text + '"' : '');
  }
  function isPressedOnly(m) {
    /* class 变化若只是增删 xc-pressed 按下态，不算业务响应 */
    if (m.type !== 'attributes' || m.attributeName !== 'class') return false;
    var before = String(m.oldValue || '').split(/\s+/);
    var after = String(m.target.className || '').split(/\s+/);
    var diff = before.filter(function (c) { return c && after.indexOf(c) < 0; })
      .concat(after.filter(function (c) { return c && before.indexOf(c) < 0; }));
    return diff.length > 0 && diff.every(function (c) { return c === 'xc-pressed'; });
  }
  function ensureDeadObserver() {
    if (deadObserver || !window.MutationObserver || !document.documentElement) return;
    deadObserver = new MutationObserver(function (muts) {
      var responded = false;
      for (var i = 0; i < muts.length; i++) {
        if (!isPressedOnly(muts[i])) { responded = true; break; }
      }
      if (!responded) return;
      for (var j = 0; j < pendingChecks.length; j++) pendingChecks[j].responded = true;
    });
  }
  function startDeadObserver() {
    ensureDeadObserver();
    if (!deadObserver) return;
    try {
      deadObserver.observe(document.documentElement, {
        childList: true, subtree: true,
        attributes: true, attributeOldValue: true,
        attributeFilter: ['class', 'hidden', 'aria-expanded', 'type', 'style']
      });
    } catch (e) {}
  }
  function maybeStopDeadObserver() {
    if (!pendingChecks.length && deadObserver) {
      try { deadObserver.disconnect(); } catch (e) {}
    }
  }
  function finishCheck(check) {
    var idx = pendingChecks.indexOf(check);
    if (idx >= 0) pendingChecks.splice(idx, 1);
    maybeStopDeadObserver();
    if (stopped || check.responded) return;
    try { if (location.hash !== check.hash) return; } catch (e) {}
    /* 按钮已被移出文档：多半是点击后整页重绘，算有响应 */
    try { if (check.el && !document.contains(check.el)) return; } catch (e) {}
    var now = Date.now();
    if (warnedSigs[check.sig] || now - lastWarnAt < WARN_INTERVAL_MS) {
      perf.deadSuppressed++;
      return;
    }
    warnedSigs[check.sig] = 1;
    lastWarnAt = now;
    perf.deadButtons++;
    perf.lastDeadButton = check.sig;
    try {
      console.warn('[v1177] 疑似死按钮：点击后 ' + DEAD_WINDOW_MS +
        'ms 内无 DOM 响应 ' + check.sig);
    } catch (e) {}
  }
  function onClick(e) {
    if (stopped || !e || !e.target || !e.target.closest) return;
    var el = e.target.closest('button, [role="button"]');
    if (!el || el.disabled) return;
    /* 明确有原生/内联行为的不查：submit/reset、内联 onclick、
       链接内按钮、文件选择 label 内的按钮 */
    var type = (el.getAttribute && (el.getAttribute('type') || '')).toLowerCase();
    if (type === 'submit' || type === 'reset') return;
    if (el.hasAttribute && el.hasAttribute('onclick')) return;
    if (el.closest('a[href], label')) return;
    var check = { sig: buttonSig(el), el: el, responded: false, hash: '' };
    try { check.hash = location.hash; } catch (err) {}
    pendingChecks.push(check);
    startDeadObserver();
    later(function () { finishCheck(check); }, DEAD_WINDOW_MS);
  }
  try { document.addEventListener('click', onClick, false); } catch (e) {}

  function stopAll() {
    stopped = true;
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
    if (fpsRaf && window.cancelAnimationFrame) cancelAnimationFrame(fpsRaf);
    try { if (imgObserver) imgObserver.disconnect(); } catch (e) {}
    try { if (deadObserver) deadObserver.disconnect(); } catch (e) {}
    try { if (longTaskObserver) longTaskObserver.disconnect(); } catch (e) {}
    try { document.removeEventListener('click', onClick, false); } catch (e) {}
    pendingChecks = [];
  }
})();
