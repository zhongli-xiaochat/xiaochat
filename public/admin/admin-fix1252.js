/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.22 后台体验层：命令面板 Cmd+K / 表格列自定义+导出CSV / 角色默认落地页 /
   CSRF 双提交头注入 / traceId 上报 / 移动端 PWA。 */
(function () {
  'use strict';
  if (window.__xcAdminFix1252) return; window.__xcAdminFix1252 = true;

  /* CSRF：登录后取 token 存内存，写操作自动带 X-CSRF-Token */
  var csrf = '';
  function loadCsrf() {
    fetch('/admin/api/auth/csrf', { credentials: 'include' }).then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.data && d.data.csrf) csrf = d.data.csrf; }).catch(function () {});
  }
  var rawFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    init = init || {};
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var method = String(init.method || (input && input.method) || 'GET').toUpperCase();
    if (url.indexOf('/admin/api/') >= 0 && method !== 'GET' && csrf) {
      init.headers = Object.assign({}, init.headers || {}, { 'X-CSRF-Token': csrf });
    }
    return rawFetch(input, init).then(function (r) {
      var tid = r.headers && r.headers.get && r.headers.get('X-Trace-Id');
      if (r.status >= 500 && tid) console.error('[traceId]', tid, url);
      if (url.indexOf('/admin/api/auth/login') >= 0 && r.ok) setTimeout(loadCsrf, 300);
      return r;
    });
  };
  setTimeout(loadCsrf, 1500);

  /* PWA：manifest + SW shell 缓存 */
  try {
    if (!document.querySelector('link[rel="manifest"]')) {
      var lk = document.createElement('link'); lk.rel = 'manifest'; lk.href = '/admin/manifest1252.json';
      document.head.appendChild(lk);
    }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/admin/sw1252.js').catch(function () {});
  } catch (e) {}

  /* 命令面板 Cmd+K / Ctrl+K / 双击顶栏 */
  var ALIAS = { tpl: 'lottery', cp: 'lottery', yhk: 'accounts', yh: 'users', dd: 'dashboard', bf: 'backupadm', aq: 'security', qb: 'accounts', gp: 'stockadm' };
  function tabs() {
    return Array.prototype.slice.call(document.querySelectorAll('#sideNav button[data-tab]')).map(function (b) {
      return { tab: b.dataset.tab, label: (b.dataset.label1251 || b.textContent || '').replace('★', '').trim() };
    }).filter(function (t, i, a) { return a.findIndex(function (x) { return x.tab === t.tab; }) === i; });
  }
  var pal = null;
  function openPalette() {
    if (pal) { pal.remove(); pal = null; return; }
    pal = document.createElement('div');
    pal.id = 'xcCmdPalette1252';
    pal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding-top:12vh';
    pal.innerHTML = '<div style="background:var(--card,#fff);color:inherit;width:min(560px,92vw);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.25);overflow:hidden">'
      + '<input id="xcCmdInput1252" placeholder="输入功能名或拼音首字母，如 tpl / yhk / 用户" autocomplete="off" style="width:100%;box-sizing:border-box;padding:14px 16px;border:0;outline:0;font-size:16px;background:transparent;color:inherit">'
      + '<div id="xcCmdList1252" style="max-height:46vh;overflow:auto;border-top:1px solid var(--line,#e8e8ed)"></div></div>';
    document.body.appendChild(pal);
    var input = pal.querySelector('#xcCmdInput1252'), list = pal.querySelector('#xcCmdList1252');
    function render(q) {
      q = String(q || '').trim().toLowerCase();
      var items = tabs().filter(function (t) {
        if (!q) return true;
        if (ALIAS[q] === t.tab) return true;
        return t.label.toLowerCase().indexOf(q) >= 0 || t.tab.toLowerCase().indexOf(q) >= 0;
      }).slice(0, 30);
      list.innerHTML = '';
      items.forEach(function (t, i) {
        var row = document.createElement('button');
        row.textContent = t.label + '  ·  ' + t.tab;
        row.style.cssText = 'display:block;width:100%;text-align:left;padding:11px 16px;border:0;background:' + (i === 0 ? 'rgba(91,91,214,.10)' : 'transparent') + ';cursor:pointer;color:inherit;font-size:14px';
        row.onclick = function () { close(); if (typeof window.switchTab === 'function') window.switchTab(t.tab); };
        list.appendChild(row);
      });
      if (!items.length) list.innerHTML = '<div style="padding:14px 16px;opacity:.6">没找到这个功能，换个关键词试试</div>';
    }
    function close() { if (pal) { pal.remove(); pal = null; } }
    input.addEventListener('input', function () { render(input.value); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { var first = list.querySelector('button'); if (first) first.click(); }
      if (e.key === 'Escape') close();
    });
    pal.addEventListener('click', function (e) { if (e.target === pal) close(); });
    render(''); input.focus();
  }
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  });
  document.addEventListener('dblclick', function (e) {
    if (e.target && e.target.closest && e.target.closest('.topbar,header')) openPalette();
  });
  window.xcOpenCmdPalette1252 = openPalette;

  /* 表格列自定义 + 导出当前筛选 CSV：给 tabContent 内表格注入工具条 */
  function enhanceTables() {
    var root = document.getElementById('tabContent'); if (!root) return;
    root.querySelectorAll('table').forEach(function (tb) {
      if (tb.dataset.xc1252 || !tb.querySelector('th')) return;
      tb.dataset.xc1252 = '1';
      var bar = document.createElement('div');
      bar.style.cssText = 'display:flex;gap:8px;margin:6px 0;flex-wrap:wrap';
      var colBtn = document.createElement('button'); colBtn.className = 'gh'; colBtn.textContent = '列自定义';
      var csvBtn = document.createElement('button'); csvBtn.className = 'gh'; csvBtn.textContent = '导出当前筛选 CSV';
      colBtn.onclick = function () {
        var heads = Array.prototype.slice.call(tb.querySelectorAll('tr:first-child th'));
        var menu = document.createElement('div');
        menu.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;padding:8px;border:1px solid var(--line,#e8e8ed);border-radius:9px;margin:4px 0';
        heads.forEach(function (th, i) {
          var lab = document.createElement('label');
          var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = th.style.display !== 'none';
          cb.onchange = function () {
            tb.querySelectorAll('tr').forEach(function (tr) {
              var cell = tr.children[i]; if (cell) cell.style.display = cb.checked ? '' : 'none';
            });
          };
          lab.appendChild(cb); lab.appendChild(document.createTextNode(' ' + (th.textContent || ('列' + (i + 1)))));
          menu.appendChild(lab);
        });
        bar.after(menu);
      };
      csvBtn.onclick = function () {
        var lines = Array.prototype.slice.call(tb.querySelectorAll('tr')).map(function (tr) {
          return Array.prototype.slice.call(tr.children).filter(function (c) { return c.style.display !== 'none'; })
            .map(function (c) { return '"' + String(c.textContent || '').trim().replace(/"/g, '""') + '"'; }).join(',');
        });
        var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
        a.download = 'xiaochat-export-' + Date.now() + '.csv'; a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      };
      bar.appendChild(colBtn); bar.appendChild(csvBtn);
      tb.before(bar);
    });
  }
  var tblTimer = 0;
  new MutationObserver(function () { clearTimeout(tblTimer); tblTimer = setTimeout(enhanceTables, 250); })
    .observe(document.getElementById('tabContent') || document.body, { childList: true, subtree: true });

  /* 角色默认落地页：首次进入按权限选页（站长看板/客服用户/审核内容） */
  var landed = false;
  var landTimer = setInterval(function () {
    if (landed) { clearInterval(landTimer); return; }
    var me = window.adminMe;
    if (!me) return;
    landed = true; clearInterval(landTimer);
    try {
      if (sessionStorage.getItem('xc_admin_landed1252')) return;
      sessionStorage.setItem('xc_admin_landed1252', '1');
      var perms = me.perms || me.permissions || [];
      var target = 'dashboard';
      if (!(me.role === 'owner' || me.is_owner)) {
        if (perms.indexOf('content') >= 0 && perms.indexOf('dashboard') < 0) target = 'reports';
        else if (perms.indexOf('users') >= 0 && perms.indexOf('dashboard') < 0) target = 'users';
      }
      if (target !== 'dashboard' && typeof window.switchTab === 'function') window.switchTab(target);
    } catch (e) {}
  }, 800);
  setTimeout(function () { clearInterval(landTimer); }, 30000);
})();

/* v1.23.22 UI规范补齐：快捷键/密度/侧栏折叠/批量条/三态/Toast撤销/头像/乐观更新 */
(function () {
  'use strict';
  if (window.__xcAdminDesign1252) return; window.__xcAdminDesign1252 = true;
  /* 快捷键 g u / g l / / / Esc / j k x */
  var pendingG = 0;
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) {
      if (e.key === 'Escape' && e.target.blur) e.target.blur();
      return;
    }
    var now = Date.now();
    if (e.key === 'g') { pendingG = now; return; }
    if (pendingG && now - pendingG < 800) {
      pendingG = 0;
      if (e.key === 'u' && window.switchTab) switchTab('users');
      if (e.key === 'l' && window.switchTab) switchTab('lottery');
      return;
    }
    if (e.key === '/') { var s = document.getElementById('admNavSearch'); if (s) { e.preventDefault(); s.focus(); } }
    if (e.key === 'Escape') document.body.classList.remove('xc-drawer-open');
    if (e.key === 'j' || e.key === 'k') window.scrollBy({ top: e.key === 'j' ? 240 : -240, behavior: 'smooth' });
    if (e.key === 'x') {
      var cb = document.querySelector('#tabContent table tbody input[type=checkbox]:not(:checked)');
      if (cb) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    }
  });
  /* 侧栏折叠 + 密度切换按钮注入顶栏 */
  function injectTools() {
    var bar = document.querySelector('.topbar');
    if (!bar || document.getElementById('xcDesignTools1252')) return;
    var wrap = document.createElement('span'); wrap.id = 'xcDesignTools1252';
    wrap.style.cssText = 'display:inline-flex;gap:6px;margin-left:8px;flex:none;white-space:nowrap';
    var b1 = document.createElement('button'); b1.className = 'gh'; b1.textContent = '折叠侧栏'; b1.title = '侧栏 240/64';
    b1.onclick = function () {
      if (window.innerWidth <= 820) document.body.classList.toggle('xc-drawer-open');
      else document.body.classList.toggle('xc-sidebar-collapsed');
    };
    var b2 = document.createElement('button'); b2.className = 'gh'; b2.textContent = '密度';
    b2.title = '表格行高 44/36';
    b2.onclick = function () { document.body.classList.toggle('xc-density-compact'); };
    var b3 = document.createElement('button'); b3.className = 'gh'; b3.textContent = '命令面板';
    b3.onclick = function () { if (window.xcOpenCmdPalette1252) xcOpenCmdPalette1252(); };
    [b1, b2, b3].forEach(function (b) { b.style.flex = 'none'; b.style.whiteSpace = 'nowrap'; b.style.wordBreak = 'keep-all'; });
    wrap.appendChild(b1); wrap.appendChild(b2); wrap.appendChild(b3);
    bar.appendChild(wrap);
  }
  injectTools(); var toolTimer = setInterval(injectTools, 3000); setTimeout(function(){clearInterval(toolTimer);}, 60000);
  /* 选中浮出批量条（危险最右） */
  var batchBar = null;
  document.addEventListener('change', function () {
    return; /* fix1269 批量条只留 admin-row1255 一条，设置开关不再误触发黑条 */
    var checked = document.querySelectorAll('#tabContent table tbody input[type=checkbox]:checked');
    if (!checked.length) { if (batchBar) batchBar.classList.remove('show'); return; }
    if (!batchBar) {
      batchBar = document.createElement('div'); batchBar.className = 'xc-batch-bar';
      document.body.appendChild(batchBar);
    }
    batchBar.innerHTML = '';
    var label = document.createElement('span'); label.textContent = '已选 ' + checked.length + ' 项';
    var cancel = document.createElement('button'); cancel.textContent = '取消选择';
    cancel.style.cssText = 'background:none;border:0;color:inherit;cursor:pointer';
    cancel.onclick = function () {
      document.querySelectorAll('#tabContent input[type=checkbox]:checked').forEach(function (c) { c.checked = false; });
      batchBar.classList.remove('show');
    };
    batchBar.appendChild(label); batchBar.appendChild(cancel);
    batchBar.classList.add('show');
  });
  /* 三态模板 + Toast撤销 + 头像哈希 + 乐观更新（供各页调用） */
  window.xcState1252 = function (kind, msg) {
    if (kind === 'loading') return '<div class="xc-skeleton" aria-label="加载中"></div>';
    if (kind === 'error') return '<div class="xc-state"><img src="/img/mascot/icon-naimiao.svg" alt=""><p>' +
      String(msg || '加载失败，检查网络后重试') + '</p></div>';
    return '<div class="xc-state"><img src="/img/mascot/icon-naimiao.svg" alt=""><p>' +
      String(msg || '这里还空空的') + '</p></div>';
  };
  window.xcToastUndo1252 = function (msg, onUndo) {
    var t = document.createElement('div'); t.className = 'xc-toast';
    var s = document.createElement('span'); s.textContent = msg; t.appendChild(s);
    if (onUndo) {
      var b = document.createElement('button'); b.textContent = '撤销';
      b.onclick = function () { onUndo(); t.remove(); };
      t.appendChild(b);
    }
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 5000);
  };
  var AV_COLORS = ['#5B5BD6', '#248A3D', '#B25000', '#D70015', '#0071E3', '#8A6D00'];
  window.xcAvatar1252 = function (name) {
    var n = String(name || '?'), h = 0;
    for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    var el = document.createElement('span'); el.className = 'xc-avatar32';
    el.style.background = AV_COLORS[h % 6]; el.textContent = n.slice(0, 1);
    return el;
  };
  window.xcOptimistic1252 = function (applyLocal, request, rollback) {
    applyLocal();
    return Promise.resolve().then(request).catch(function (e) { if (rollback) rollback(); throw e; });
  };
})();
