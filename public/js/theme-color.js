/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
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
