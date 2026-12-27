/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台手机版结构层（<768px 生效，桌面仅注入隐藏节点不改变布局）
   - 底部导航：看板 / 用户 / 内容 / 更多；更多抽屉按侧栏分组列出全部功能，
     点击直接触发原侧栏按钮，保证权限显隐与原有逻辑完全一致，一个功能不落。
   - 表格卡片化：给 td 打 data-label（取表头），CSS 在窄屏渲染为卡片行；
     无表头的表包一层横滑容器，仍可操作。 */
(function () {
  'use strict';
  var ICONS = {
    dashboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 20v-6M12 20V5M19 20v-9"/><path d="M3 20h18"/></svg>',
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/></svg>',
    moments: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.6 4 5.6 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.6-4-9s1.3-6.4 4-9z"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg>'
  };
  var MAIN_TABS = [
    { tab: 'dashboard', label: '看板' },
    { tab: 'users', label: '用户' },
    { tab: 'moments', label: '内容' }
  ];

  function sideBtn(tab) { return document.querySelector('.side button[data-tab="' + tab + '"]'); }
  function goTab(tab) {
    var b = sideBtn(tab);
    if (b) b.click();
    else if (typeof window.switchTab === 'function') window.switchTab(tab);
    syncActive();
  }

  var nav, mask, sheet;
  function build() {
    if (document.querySelector('.mnav')) return;
    nav = document.createElement('nav');
    nav.className = 'mnav';
    nav.innerHTML = MAIN_TABS.map(function (t) {
      return '<button data-mtab="' + t.tab + '">' + ICONS[t.tab] + '<span>' + t.label + '</span></button>';
    }).join('') + '<button data-mtab="__more">' + ICONS.more + '<span>更多</span></button>';
    document.body.appendChild(nav);
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-mtab]');
      if (!b) return;
      if (b.dataset.mtab === '__more') openMore();
      else { closeMore(); goTab(b.dataset.mtab); }
    });

    mask = document.createElement('div'); mask.className = 'mmore-mask';
    sheet = document.createElement('div'); sheet.className = 'mmore-sheet';
    sheet.innerHTML = '<div class="mmore-h">全部功能<div class="sp"></div>' +
      '<button class="xbtn" data-mclose aria-label="关闭"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>' +
      '<div class="mmore-b"></div>';
    document.body.appendChild(mask);
    document.body.appendChild(sheet);
    mask.addEventListener('click', closeMore);
    sheet.querySelector('[data-mclose]').addEventListener('click', closeMore);

    // 顶栏搜索折叠按钮
    var topbar = document.querySelector('.topbar');
    var bell = document.getElementById('bellBtn');
    if (topbar && bell && !document.querySelector('.msearch-btn')) {
      var sb = document.createElement('button');
      sb.className = 'icon-btn msearch-btn'; sb.title = '搜索用户'; sb.innerHTML = ICONS.search;
      topbar.insertBefore(sb, bell);
      sb.addEventListener('click', function () {
        document.body.classList.toggle('msearch-open');
        if (document.body.classList.contains('msearch-open')) {
          var inp = document.getElementById('topSearch');
          if (inp) inp.focus();
        }
      });
      var inp2 = document.getElementById('topSearch');
      if (inp2) inp2.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') document.body.classList.remove('msearch-open');
      });
    }
    syncActive();
  }

  function renderMore() {
    /* v1.23.23 根因修复:按钮已被 admin-nav1251 移入 .adm-group1251 分组容器,
       旧版只读 #sideNav 直属子节点 -> 各组全空、只剩动态注入的系统项。
       现按分组容器全量读取(92静态+动态注入一个不少),常用置顶,无空组。 */
    var body = sheet.querySelector('.mmore-b');
    var COMMON = ['dashboard','users','accounts','stockadm','lottery','appversions','siteset','backupadm','security','exceptions','announce','pushcenter','giftloan']; /* fix1298 与侧栏常用对齐 */
    function esc(t){return String(t||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
    function btnHtml(el){
      var svg = el.querySelector('svg');
      var label = (el.dataset.label1251 || el.textContent || '').replace('★','').trim();
      return '<button data-gotab="' + el.dataset.tab + '" data-label="' + esc(label) + '"' +
        (el.classList.contains('active') ? ' class="active"' : '') + '>' +
        (svg ? svg.outerHTML : '') + '<span>' + esc(label) + '</span></button>';
    }
    function visible(el){ return el.style.display !== 'none'; }
    var seen = {}, html = '<input class="mmore-search" type="search" placeholder="搜索全部功能" autocomplete="off">';
    var commonBtns = COMMON.map(function(t){return document.querySelector('#sideNav button[data-tab="'+t+'"]');}).filter(function(el){return el&&visible(el);});
    commonBtns.forEach(function(el){ seen[el.dataset.tab]=1; }); /* fix1298 常用已展示的分组里不再重复 */
    if (commonBtns.length) html += '<div class="mmore-g">常用</div><div class="mmore-grid">' + commonBtns.map(btnHtml).join('') + '</div>';
    document.querySelectorAll('#sideNav .adm-group1251').forEach(function(box){
      var btns = Array.prototype.slice.call(box.querySelectorAll('button[data-tab]')).filter(function(el){
        if (!visible(el) || seen[el.dataset.tab]) return false; seen[el.dataset.tab]=1; return true;
      });
      if (!btns.length) return; /* 无空组 */
      html += '<div class="mmore-g">' + esc(box.dataset.group || '功能') + '</div><div class="mmore-grid">' + btns.map(btnHtml).join('') + '</div>';
    });
    var left = Array.prototype.slice.call(document.querySelectorAll('#sideNav button[data-tab]')).filter(function(el){
      return visible(el) && !seen[el.dataset.tab];
    });
    if (left.length) html += '<div class="mmore-g">更多功能</div><div class="mmore-grid">' + left.map(btnHtml).join('') + '</div>';
    var who = document.getElementById('whoami');
    html += '<div class="mmore-who">' + (who ? esc(who.textContent) : '') +
      '<button data-mlogout>退出后台</button></div>';
    body.innerHTML = html;
    body.querySelectorAll('button[data-gotab]').forEach(function (b) {
      b.addEventListener('click', function () { closeMore(); goTab(b.dataset.gotab); });
    });
    var search = body.querySelector('.mmore-search');
    if (search) search.addEventListener('input', function(){
      var q = search.value.trim();
      body.querySelectorAll('.mmore-grid').forEach(function(grid){
        var any=false;
        grid.querySelectorAll('button[data-gotab]').forEach(function(b){
          var hit = !q || (b.dataset.label||'').indexOf(q)>=0 || b.dataset.gotab.indexOf(q.toLowerCase())>=0;
          b.style.display = hit?'':'none'; if(hit)any=true;
        });
        grid.style.display = any?'':'none';
        var h = grid.previousElementSibling;
        if (h && h.classList.contains('mmore-g')) h.style.display = any?'':'none';
      });
    });
    var lo = body.querySelector('[data-mlogout]');
    if (lo) lo.addEventListener('click', function () {
      var orig = document.getElementById('admLogout');
      if (orig) orig.click();
    });
  }
  function openMore() { renderMore(); mask.classList.add('on'); sheet.classList.add('on'); }
  function closeMore() {
    if (mask) mask.classList.remove('on');
    if (sheet) sheet.classList.remove('on');
  }

  function syncActive() {
    if (!nav) return;
    var active = document.querySelector('.side button[data-tab].active');
    var tab = active ? active.dataset.tab : '';
    var isMain = MAIN_TABS.some(function (t) { return t.tab === tab; });
    nav.querySelectorAll('button[data-mtab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.mtab === tab || (b.dataset.mtab === '__more' && tab && !isMain));
    });
    // 登录前不显示底部导航
    var view = document.getElementById('adminView');
    nav.style.display = (view && !view.classList.contains('hidden')) ? '' : 'none';
  }

  /* 表格卡片化标注 */
  function labelTables(root) {
    (root || document).querySelectorAll('.content table, .drawer-b table').forEach(function (table) {
      if (table.dataset.mDone) return;
      var rows = table.querySelectorAll('tr');
      if (!rows.length) return;
      var headCells = rows[0].querySelectorAll('th');
      if (headCells.length) {
        var labels = Array.prototype.map.call(headCells, function (th) { return th.textContent.trim(); });
        rows[0].classList.add('m-headrow');
        for (var i = 1; i < rows.length; i++) {
          var tds = rows[i].querySelectorAll(':scope > td');
          tds.forEach(function (td, idx) {
            if (!td.hasAttribute('data-label')) td.setAttribute('data-label', labels[idx] || '');
          });
        }
        table.classList.add('m-card');
      } else if (!table.closest('.m-scrollwrap')) {
        var wrap = document.createElement('div');
        wrap.className = 'm-scrollwrap';
        table.parentNode.insertBefore(wrap, table);
        wrap.appendChild(table);
      }
      table.dataset.mDone = '1';
    });
  }

  function init() {
    build();
    labelTables(document);
    var content = document.getElementById('tabContent');
    if (content && window.MutationObserver) {
      var pending = false;
      new MutationObserver(function () {
        if (pending) return; pending = true;
        requestAnimationFrame(function () { pending = false; labelTables(document); syncActive(); });
      }).observe(content, { childList: true, subtree: true });
    }
    var drawerBody = document.getElementById('drawerBody');
    if (drawerBody && window.MutationObserver) {
      new MutationObserver(function () { labelTables(document); })
        .observe(drawerBody, { childList: true, subtree: true });
    }
    // 登录状态变化时同步底栏显隐
    var view = document.getElementById('adminView');
    if (view && window.MutationObserver) {
      new MutationObserver(syncActive).observe(view, { attributes: true, attributeFilter: ['class'] });
    }
    document.addEventListener('click', function () { setTimeout(syncActive, 60); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  window.XCAdminMobile = { openMore: openMore, closeMore: closeMore, labelTables: labelTables };
})();
