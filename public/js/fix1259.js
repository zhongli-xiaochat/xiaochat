/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.29 照妖镜离线工具箱三入口：长按菜单 / 发送图片编辑页 / +面板更多工具组。
   工具箱整套 JS 在 toolbox/（APK assets/toolbox），本地离线运行不请求外网不上传图片。 */
(function () {
  'use strict';
  function openOfflineToolbox(src) {
    var old = document.getElementById('xcToolbox1259'); if (old) old.remove();
    var wrap = document.createElement('div');
    wrap.id = 'xcToolbox1259'; wrap.className = 'xc-toolbox1259';
    var frame = document.createElement('iframe');
    frame.title = '照妖镜 · 图像检测（离线）';
    frame.src = 'toolbox/index.html';
    frame.onload = function () {
      if (src) frame.contentWindow.postMessage({ type: 'xc-toolbox-open', src: src }, '*');
    };
    wrap.appendChild(frame);
    document.body.appendChild(wrap);
  }
  window.openOfflineToolbox1259 = openOfflineToolbox;
  window.openToolbox1258 = openOfflineToolbox; // 旧工具箱入口统一走离线版
  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'xc-toolbox-close') {
      var w = document.getElementById('xcToolbox1259'); if (w) w.remove();
    }
  });

  /* 入口1：聊天图片长按菜单 → 照妖镜 · 图像检测 */
  (function hookLongPress() {
    if (typeof window.__msgActions48 !== 'function') { setTimeout(hookLongPress, 800); return; }
    if (window.__msgActions48._tb1259) return;
    var orig = window.__msgActions48;
    var wrapped = function (m, row) {
      var items = orig(m, row) || [];
      if (m && m.type === 'image' && m.content) {
        items.splice(1, 0, { t: '照妖镜 · 图像检测', ic: '◎', fn: function () { openOfflineToolbox(m.content); } });
      }
      return items;
    };
    wrapped._tb1259 = 1;
    window.__msgActions48 = wrapped;
  })();

  /* 入口2：发送图片编辑页按钮；入口3：+面板更多工具组「图片照妖镜」 */
  function dedupeEntries1259() {
    document.querySelectorAll('.wx-group').forEach(function (g) {
      var seen = {};
      g.querySelectorAll(':scope > .wx-entry').forEach(function (el) {
        var key = (el.dataset.entryKey || el.id || el.textContent.replace(/[›\s]/g, ''));
        if (!key) return;
        if (seen[key]) el.remove(); else seen[key] = 1;
      });
    });
  }
  function sweep() { dedupeEntries1259();
    var cv = document.getElementById('editCanvas');
    if (cv && !document.getElementById('edToolbox1259')) {
      var row = cv.parentElement && cv.parentElement.querySelector('.row');
      if (row) {
        var b = document.createElement('button');
        b.className = 'ghost'; b.id = 'edToolbox1259'; b.textContent = '照妖镜检测（离线）';
        b.onclick = function () { try { openOfflineToolbox(cv.toDataURL('image/png')); } catch (e) { openOfflineToolbox(); } };
        row.appendChild(b);
      }
    }
    var groups = document.querySelectorAll('.xc1257-group');
    var tool = groups[3];
    if (tool && !tool.dataset.tb1259) {
      var grid = tool.querySelector('.xc1257-grid');
      if (grid) {
        tool.dataset.tb1259 = '1';
        var item = document.createElement('button');
        item.className = 'xc1257-item';
        item.innerHTML = '<span class="xc1257-ic">◎</span><span class="xc1257-lb">图片照妖镜</span>';
        item.onclick = function () { openOfflineToolbox(); };
        grid.appendChild(item);
      }
    }
  }
  var queued = false;
  var obs = new MutationObserver(function (muts) {
    if (queued) return;
    var hit = false;
    for (var i = 0; i < muts.length && !hit; i++) {
      var nodes = muts[i].addedNodes;
      for (var j = 0; j < nodes.length; j++) {
        var n = nodes[j];
        if (n.nodeType === 1 && ((n.id === 'editCanvas') || (n.querySelector && n.querySelector('#editCanvas,.xc1257-group,.wx-group')) || (n.classList && (n.classList.contains('xc1257-group') || n.classList.contains('wx-group'))))) { hit = true; break; }
      }
    }
    if (!hit) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; sweep(); });
  });
  /* 滚动期降级：passive 监听 + 状态变化才切 class，停滚 140ms 恢复毛玻璃/阴影/动画 */
  var scrollT = 0, scrolling = false;
  document.addEventListener('scroll', function () {
    if (!scrolling) { scrolling = true; document.body.classList.add('xc-scrolling1259'); }
    clearTimeout(scrollT);
    scrollT = setTimeout(function () { scrolling = false; document.body.classList.remove('xc-scrolling1259'); }, 140);
  }, { capture: true, passive: true });
  if (document.body) { obs.observe(document.body, { childList: true, subtree: true }); sweep(); }
  else document.addEventListener('DOMContentLoaded', function () { obs.observe(document.body, { childList: true, subtree: true }); sweep(); });
})();
