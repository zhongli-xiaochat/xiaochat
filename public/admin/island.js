/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 灵动通知条（后台任务状态岛）—— 单一模块，业务代码只调用 Island.push/update/resolve/clear，不碰 DOM。
   四状态同容器形变：hidden / compact / expanded / minimal；SSE 订阅服务端活动表，断线自动重连并全量对齐。
   数据只来自真实后台任务（批量处理/备份/新举报/连接状态），本模块不造假任务。 */
(function () {
  'use strict';
  const API = '/admin/api/activities';
  const $ = id => document.getElementById(id);
  const ICONS = {
    upload: '<path d="M12 16V4m0 0l-4 4m4-4l4 4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20h16" stroke-linecap="round"/>',
    lottery: '<path d="M4 8a2 2 0 012-2h12a2 2 0 012 2v3a2 2 0 000 4v3a2 2 0 01-2 2H6a2 2 0 01-2-2v-3a2 2 0 000-4V8z"/>',
    batch: '<path d="M4 7h16M4 12h16M4 17h10" stroke-linecap="round"/>',
    message: '<path d="M4 6a2 2 0 012-2h12a2 2 0 012 2v8a2 2 0 01-2 2H9l-5 4V6z" stroke-linejoin="round"/>',
    sync: '<path d="M20 12a8 8 0 01-14.2 5M4 12a8 8 0 0114.2-5" stroke-linecap="round"/><path d="M18.5 2v4h-4M5.5 22v-4h4" stroke-linecap="round" stroke-linejoin="round"/>',
    report: '<path d="M5 21V4" stroke-linecap="round"/><path d="M5 5h12l-2.5 4L17 13H5" stroke-linejoin="round"/>',
    backup: '<path d="M12 3l8 4v5c0 5-3.5 7.8-8 9-4.5-1.2-8-4-8-9V7l8-4z" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/>',
    system: '<path d="M6 9a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6z" stroke-linejoin="round"/><path d="M10 20a2 2 0 004 0" stroke-linecap="round"/>',
    error: '<path d="M12 7v6" stroke-linecap="round"/><circle cx="12" cy="17" r="0.5" fill="currentColor"/><path d="M10.3 3.8L2.6 17a2 2 0 001.7 3h15.4a2 2 0 001.7-3L13.7 3.8a2 2 0 00-3.4 0z" stroke-linejoin="round"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  const CIRC = 2 * Math.PI * 15.5;

  let booted = false, enabled = true, es = null, reconnects = 0;
  /* (36·A) 断连修复状态：fails=连续 CLOSED 失败次数；connFailed=已进入静态失败态（点胶囊手动重试）；
     retryTimer=手动重连定时器（浏览器对 CLOSED 的 EventSource 永不自愈，必须自己关掉重建） */
  let fails = 0, retryTimer = null, connFailed = false;
  let items = new Map();       // id -> activity（含刚结束的，展示完对勾后移除）
  let view = 'hidden';         // hidden | compact | expanded | minimal
  let headId = null;           // 当前展示的活动 id
  let dismissTimers = {};
  let connItem = null;         // 连接状态（本地伪活动，只反映 SSE 本身，不落库）

  /* ---------- 样式（模块自带，注入一次） ---------- */
  function injectStyle() {
    if ($('islandStyle')) return;
    const st = document.createElement('style');
    st.id = 'islandStyle';
    st.textContent = `
#island{position:fixed; top:calc(10px + env(safe-area-inset-top,0px)); left:50%; transform:translateX(-50%); z-index:900;
  display:flex; align-items:center; gap:8px; padding:0 12px; overflow:hidden; cursor:pointer; user-select:none; -webkit-user-select:none;
  background:rgba(20,22,28,.82); color:#f5f5f7; border:1px solid rgba(255,255,255,.14);
  backdrop-filter:blur(28px) saturate(180%); -webkit-backdrop-filter:blur(28px) saturate(180%);
  box-shadow:0 12px 34px rgba(0,0,0,.28); font:13px/1.35 -apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif;
  transition:width .38s cubic-bezier(.34,1.4,.64,1), height .38s cubic-bezier(.34,1.4,.64,1), border-radius .38s cubic-bezier(.34,1.4,.64,1), opacity .2s ease, background .3s;}
#island.st-hidden{width:8px; height:8px; padding:0; border-radius:50%; opacity:0; pointer-events:none;}
#island.st-compact{height:36px; border-radius:999px; transition-duration:.22s,.22s,.22s,.2s,.3s;}
#island.st-expanded{height:92px; border-radius:24px; padding:10px 14px; align-items:flex-start;}
#island.st-minimal{width:36px; height:36px; padding:0; border-radius:50%; justify-content:center;}
#island:active{scale:.96;}
#island .isl-ic{flex:none; width:20px; height:20px; display:flex; align-items:center; justify-content:center; color:#fff;}
#island .isl-ic svg{width:20px; height:20px; fill:none; stroke:currentColor; stroke-width:1.7;}
#island.st-minimal .isl-main, #island.st-minimal .isl-ringwrap, #island.st-hidden .isl-main, #island.st-hidden .isl-ringwrap, #island.st-hidden .isl-ic{display:none;}
#island .isl-main{flex:1; min-width:0; opacity:1; transition:opacity .12s ease;}
#island.swap .isl-main{opacity:0;}
#island .isl-title{font-weight:600; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;}
#island .isl-sub{font-size:11.5px; opacity:.72; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;}
#island.st-expanded .isl-sub{white-space:normal;}
#island .isl-bar{display:none; height:4px; border-radius:99px; background:rgba(255,255,255,.18); margin-top:7px; overflow:hidden;}
#island.st-expanded .isl-bar{display:block;}
#island .isl-bar i{display:block; height:100%; width:0; background:#0a84ff; border-radius:99px; transition:width .25s ease;}
#island .isl-actions{display:none; gap:6px; margin-top:8px;}
#island.st-expanded .isl-actions{display:flex;}
#island .isl-actions button{border:1px solid rgba(255,255,255,.25); background:rgba(255,255,255,.10); color:#fff; font-size:12px; border-radius:999px; padding:4px 12px; cursor:pointer; min-height:28px;}
#island .isl-actions button:hover{background:rgba(255,255,255,.2);}
#island .isl-ringwrap{flex:none; width:22px; height:22px; position:relative;}
#island .isl-ring{width:22px; height:22px; transform:rotate(-90deg);}
#island .isl-ring .bgc{fill:none; stroke:rgba(255,255,255,.18); stroke-width:3;}
#island .isl-ring .fgc{fill:none; stroke:#0a84ff; stroke-width:3; stroke-linecap:round; transition:stroke-dashoffset .25s ease;}
#island .isl-ring.indet .fgc{animation:islspin 1.1s linear infinite; transform-origin:center;}
@keyframes islspin{to{transform:rotate(360deg);}}
#island .isl-check{position:absolute; inset:0; display:none; align-items:center; justify-content:center; color:#30d158;}
#island .isl-check svg{width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:2.4;}
#island.done .isl-ring{display:none;}
#island.done .isl-check{display:flex;}
#island.failed .isl-ic{color:#ff453a;}
#island .isl-count{flex:none; font-size:10.5px; background:rgba(255,255,255,.16); border-radius:999px; padding:1px 7px;}
#island.st-minimal .isl-count, #island.st-hidden .isl-count{display:none;}
body.isl-paused #island, body.isl-paused #island *{animation-play-state:paused !important;}
@media (prefers-color-scheme: dark){
  #island{background:rgba(245,246,250,.86); color:#1c1c1e; border-color:rgba(0,0,0,.08); box-shadow:0 12px 34px rgba(0,0,0,.35);}
  #island .isl-ic{color:#1c1c1e;}
  #island .isl-bar{background:rgba(0,0,0,.10);}
  #island .isl-actions button{border-color:rgba(0,0,0,.14); background:rgba(0,0,0,.05); color:#1c1c1e;}
  #island .isl-ring .bgc{stroke:rgba(0,0,0,.12);}
  #island .isl-count{background:rgba(0,0,0,.08);}
}
@media (prefers-reduced-motion: reduce){
  #island{transition:opacity .15s ease !important;}
  #island *{animation:none !important; transition:none !important;}
}`;
    document.head.appendChild(st);
  }

  /* ---------- DOM ---------- */
  function buildDom() {
    if ($('island')) return;
    const el = document.createElement('div');
    el.id = 'island';
    el.className = 'st-hidden';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.tabIndex = 0;
    el.innerHTML = `
      <span class="isl-ic"></span>
      <div class="isl-main">
        <div class="isl-title"></div>
        <div class="isl-sub"></div>
        <div class="isl-bar"><i></i></div>
        <div class="isl-actions">
          <button type="button" data-a="goto">查看</button>
          <button type="button" data-a="cancel">取消任务</button>
          <button type="button" data-a="dismiss">关闭</button>
        </div>
      </div>
      <span class="isl-count" style="display:none;"></span>
      <span class="isl-ringwrap">
        <svg class="isl-ring" viewBox="0 0 36 36"><circle class="bgc" cx="18" cy="18" r="15.5"></circle><circle class="fgc" cx="18" cy="18" r="15.5"></circle></svg>
        <span class="isl-check"><svg viewBox="0 0 24 24">${ICONS.check}</svg></span>
      </span>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => {
      const btn = e.target.closest('button[data-a]');
      if (btn) { e.stopPropagation(); onAction(btn.dataset.a); return; }
      const h = head();
      if (h && h.id === '__conn' && connFailed) { retryConn(); return; } // (36·A) 静态失败态：点胶囊 = 手动重试
      if (view === 'compact' || view === 'minimal') setView('expanded');
      else if (view === 'expanded') setView('compact');
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (view === 'compact' || view === 'minimal')) { e.preventDefault(); setView('expanded'); }
      if (e.key === 'Escape') { if (view === 'expanded') setView('compact'); else dismissHead(); }
    });
    // 下拖超过 40px 收成 minimal；minimal 上拖恢复 compact
    let dragY = null;
    el.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; dragY = e.clientY; });
    el.addEventListener('pointermove', e => {
      if (dragY === null) return;
      const dy = e.clientY - dragY;
      if (dy > 40 && view !== 'minimal') { setView('minimal'); dragY = null; }
      if (dy < -30 && view === 'minimal') { setView('compact'); dragY = null; }
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => el.addEventListener(ev, () => { dragY = null; }));
  }

  function onAction(a) {
    const act = head();
    if (a === 'dismiss') { dismissHead(); return; }
    if (!act) return;
    if (a === 'cancel') { resolveRemote(act.id, 'cancel'); return; }
    if (a === 'goto') {
      const tab = act.payload && act.payload.tab;
      if (tab && typeof window.switchTab === 'function') window.switchTab(tab);
      setView('compact');
    }
  }

  /* ---------- 队列与渲染 ---------- */
  function sortedItems() {
    const arr = [...items.values()].filter(a => a.state === 'pending' || a.state === 'running' || a._justDone);
    if (connItem) arr.push(connItem);
    return arr.sort((x, y) => (y.priority - x.priority) || (x.created_at - y.created_at));
  }
  function head() {
    const arr = sortedItems();
    if (!arr.length) return null;
    if (headId && arr.some(a => a.id === headId)) return arr.find(a => a.id === headId);
    return arr[0];
  }
  function setView(v) {
    view = v;
    const el = $('island');
    if (!el) return;
    el.className = 'st-' + v + (el.classList.contains('done') ? ' done' : '') + (el.classList.contains('failed') ? ' failed' : '');
    sizeIsland();
  }
  function sizeIsland() {
    const el = $('island');
    if (!el) return;
    if (view === 'expanded') el.style.width = Math.min(360, innerWidth * 0.92) + 'px';
    else if (view === 'minimal' || view === 'hidden') el.style.width = '';
    else {
      const main = el.querySelector('.isl-main');
      const w = main ? Math.min(200, Math.max(118, main.scrollWidth + 96)) : 168;
      el.style.width = w + 'px';
    }
  }
  function render() {
    const el = $('island');
    if (!el || !enabled) return;
    const act = head();
    if (!act) { headId = null; el.classList.remove('done', 'failed'); setView('hidden'); return; }
    const changed = headId !== act.id;
    headId = act.id;
    const fill = () => {
      el.querySelector('.isl-ic').innerHTML = `<svg viewBox="0 0 24 24">${ICONS[act.state === 'error' ? 'error' : (ICONS[act.type] ? act.type : 'system')] || ICONS.system}</svg>`;
      const sameType = sortedItems().filter(a => a.type === act.type).length;
      el.querySelector('.isl-title').textContent = act.title || '';
      el.querySelector('.isl-sub').textContent = (act.subtitle || '') + (sameType >= 3 ? ` · 同类共 ${sameType} 条` : '');
      const ring = el.querySelector('.isl-ring');
      const fg = el.querySelector('.fgc');
      const p = act.progress;
      if (p === -1 || p === null || p === undefined) { ring.classList.add('indet'); fg.style.strokeDasharray = `${CIRC * 0.25} ${CIRC}`; fg.style.strokeDashoffset = '0'; }
      else { ring.classList.remove('indet'); fg.style.strokeDasharray = `${CIRC} ${CIRC}`; fg.style.strokeDashoffset = String(CIRC * (1 - Math.max(0, Math.min(100, p)) / 100)); }
      el.querySelector('.isl-bar i').style.width = (p >= 0 ? Math.max(0, Math.min(100, p)) : 0) + '%';
      el.classList.toggle('done', act.state === 'success');
      el.classList.toggle('failed', act.state === 'error');
      const others = sortedItems().length - 1;
      const cnt = el.querySelector('.isl-count');
      cnt.style.display = others > 0 ? '' : 'none';
      cnt.textContent = others > 0 ? '+' + others : '';
      const gotoBtn = el.querySelector('[data-a=goto]');
      if (gotoBtn) gotoBtn.style.display = act.payload && act.payload.tab ? '' : 'none';
      const cancelBtn = el.querySelector('[data-a=cancel]');
      if (cancelBtn) cancelBtn.style.display = (act.state === 'running' || act.state === 'pending') && act.id !== '__conn' ? '' : 'none';
      sizeIsland();
    };
    if (changed && view !== 'hidden') {
      el.classList.add('swap');
      setTimeout(() => { fill(); el.classList.remove('swap'); }, 110);
    } else fill();
    if (view === 'hidden') setView('compact');
    else sizeIsland();
  }
  function dismissHead() {
    const act = head();
    if (!act) { setView('hidden'); return; }
    if (act.id === '__conn') { connItem = null; }
    else items.delete(act.id);
    headId = null;
    render();
  }
  function upsert(act) {
    if (!act || !act.id) return;
    const prev = items.get(act.id);
    items.set(act.id, act);
    if (['success', 'error', 'canceled'].includes(act.state)) {
      act._justDone = true;
      if (act.state === 'canceled') { items.delete(act.id); }
      else {
        clearTimeout(dismissTimers[act.id]);
        dismissTimers[act.id] = setTimeout(() => { items.delete(act.id); if (headId === act.id) headId = null; render(); }, act.state === 'error' ? 6000 : 1600);
      }
    }
    render();
  }

  /* ---------- 服务端接口 ---------- */
  function token() { return localStorage.getItem('xc_admin_token') || ''; }
  async function api(path, opts = {}) {
    if (!token()) { const e = new Error('未登录后台'); e.localUnauth = true; throw e; } /* (v1.17.4) 未登录不发 activities 请求 */
    const r = await fetch(API + path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token(), ...(opts.headers || {}) },
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.msg || '请求失败');
    return d.data;
  }
  async function resolveRemote(id, state) {
    try { const a = await api('/' + id + '/resolve', { method: 'POST', body: JSON.stringify({ state }) }); if (a) upsert(a); }
    catch { /* SSE 会补齐最终状态 */ }
  }
  async function syncActive() {
    try { const list = await api('?state=active'); if (Array.isArray(list)) { items.clear(); list.forEach(upsert); } }
    catch {}
  }

  /* ---------- SSE ---------- */
  /* (36·A) 根因修复（旧实现三处复合缺陷）：
     1) 旧 onerror 不看 readyState：EventSource 收到 HTTP 错误（如后台 token 12h 过期 → /stream 回 401）后
        readyState 变 CLOSED，浏览器永不重试；旧代码却只 increments 计数并摆出不定进度胶囊，从不关旧连接重建。
     2) connect() 有 `if (es) return` 守卫：死掉的 es 对象一直占位，任何后续 connect() 都被挡回，胶囊永远转圈。
     3) token 只在 connect 时读一次；管理员重新登录换了 token，旧流仍拿旧 token 撞 401。
     新实现：CLOSED → 关连接 + 有上限指数退避（1s→30s）手动重连、每次重读当前 token；
     CONNECTING（浏览器内部重连中）只提示不计数；连续失败 5 次 → 静态小字「实时通知连接失败，点此重试」，
     不再无限转圈；onopen 清零并全量对齐；无 token 不连接、不显示胶囊。 */
  function setConnItem(failed) {
    connItem = failed
      ? { id: '__conn', type: 'sync', title: '实时通知连接失败', subtitle: '点此重试', progress: 0, priority: 30, state: 'error', payload: {}, created_at: Date.now() }
      : { id: '__conn', type: 'sync', title: '连接已断开', subtitle: fails > 0 ? `正在自动重连（第 ${fails} 次）…` : '正在自动重连…', progress: -1, priority: 30, state: 'running', payload: {}, created_at: Date.now() };
    render();
  }
  /* (37·J6) 断开宽限期：断开后 8 秒内重连成功不显示胶囊（短暂抖动不打扰），
     持续断开超过 8 秒才显示；真失败静态化沿用第 36 轮逻辑（同样受宽限期门控）。 */
  let downSince = 0, graceTimer = null;
  function noteDown() {
    if (!downSince) downSince = Date.now();
    clearTimeout(graceTimer);
    graceTimer = setTimeout(() => { if (downSince) setConnItem(connFailed); }, 8000);
  }
  function noteUp() { downSince = 0; clearTimeout(graceTimer); }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    const delay = Math.min(1000 * Math.pow(2, Math.max(0, fails - 1)), 30000); // 退避封顶 30s
    retryTimer = setTimeout(() => {
      if (!token()) { connItem = null; render(); return; } // 已登出/无凭证：收起胶囊，不再重试
      connect();
    }, delay);
  }
  async function connect() {
    if (es || !enabled) return;
    if (!token()) { connItem = null; render(); return; }
    // (R1) 先换一次性 ticket，管理员 JWT 不再进 URL
    let streamUrl = null;
    try {
      const r = await fetch(API + '/stream-ticket', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      const ticket = d && d.data && d.data.ticket;
      if (ticket) streamUrl = API + '/stream?ticket=' + encodeURIComponent(ticket);
    } catch {}
    if (!streamUrl) streamUrl = API + '/stream?t=' + encodeURIComponent(token()); // 旧服务端兼容回退
    if (es || !enabled) return;
    es = new EventSource(streamUrl);
    es.onopen = () => {
      const wasDown = fails > 0 || connItem;
      fails = 0; connFailed = false; reconnects = 0; clearTimeout(retryTimer);
      noteUp();
      connItem = null; render();
      if (wasDown) syncActive(); // 断线恢复：全量对齐一次
    };
    es.onmessage = ev => {
      try {
        const d = JSON.parse(ev.data);
        if (d.op === 'remove') { items.delete(d.activity.id); if (headId === d.activity.id) headId = null; render(); }
        else if (d.activity) upsert(d.activity);
      } catch {}
    };
    es.onerror = () => {
      if (!es) return;
      if (es.readyState === 2) { // CLOSED：浏览器不会再重试，必须手动关掉重建
        try { es.close(); } catch {}
        es = null;
        fails++; reconnects = fails;
        if (fails >= 5) { connFailed = true; noteDown(); return; } // 静态失败态（宽限期后显示），不再转圈
        noteDown();
        scheduleRetry();
      } else {
        noteDown(); // CONNECTING：浏览器内部重连中，宽限期内不显示胶囊
      }
    };
  }
  function retryConn() {
    fails = 0; connFailed = false; reconnects = 0;
    clearTimeout(retryTimer);
    if (es) { try { es.close(); } catch {} es = null; }
    connItem = null; render();
    connect();
  }
  function disconnect() { clearTimeout(retryTimer); noteUp(); if (es) { es.close(); es = null; } }

  /* ---------- 对外 API ---------- */
  const Island = {
    async push(opts = {}) {
      const local = { id: opts.id || ('a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)), type: opts.type || 'batch', title: opts.title || '', subtitle: opts.subtitle || '', progress: opts.progress !== undefined ? opts.progress : -1, priority: opts.priority || 50, state: 'running', payload: opts.payload || {}, created_at: Date.now() };
      upsert(local); // 先本地上岛（即时反馈），服务端确认后以服务端版本为准
      try { const a = await api('', { method: 'POST', body: JSON.stringify({ ...opts, id: local.id }) }); if (a) { items.delete(local.id); upsert(a); return a; } }
      catch {}
      return local;
    },
    async update(id, patch = {}) {
      const cur = items.get(id);
      if (cur) upsert({ ...cur, ...patch });
      try { const a = await api('/' + id, { method: 'PATCH', body: JSON.stringify(patch) }); if (a) upsert(a); } catch {}
    },
    async resolve(id, state = 'success') {
      const cur = items.get(id);
      if (cur) upsert({ ...cur, state: state === 'cancel' ? 'canceled' : state });
      await resolveRemote(id, state);
    },
    clear() { dismissHead(); },
    /* (36·A) 登录成功/换 token 后调用：丢弃旧流，用当前 token 立即重连 */
    reconnect() { if (!booted) { boot(); return; } retryConn(); },
    disconnect() { disconnect(); connItem = null; render(); },
    async setEnabled(on) {
      enabled = !!on;
      try { await api('/settings', { method: 'POST', body: JSON.stringify({ enabled }) }); } catch {}
      applyEnabled();
    },
    isEnabled() { return enabled; },
    boot,
    _state() { return { view, headId, count: items.size, reconnects, enabled }; },
    /* (37·J6) 走查钩子：连接状态与胶囊可见性 */
    _conn37() { return { fails, connFailed, downSince, capsuleShown: !!connItem }; },
  };
  function applyEnabled() {
    const el = $('island');
    if (!enabled) { disconnect(); if (el) el.style.display = 'none'; }
    else { if (el) el.style.display = ''; connect(); render(); }
  }
  async function boot() {
    if (booted) return; // (36·A) 旧实现要求 boot 时已有 token：登录页后登录永不建流；改为先建 DOM，登录后由 Island.reconnect() 建流
    booted = true;
    injectStyle();
    buildDom();
    if (token()) { try { const s = await api('/settings'); enabled = !s || s.enabled !== false; } catch {} }
    // 弹窗/抽屉打开时自动降为 minimal，不挡操作
    // (36·F) 节流：旧实现对 body 子树每次 class 变化都全量 querySelector，后台频繁重渲染时是实打实的卡顿源；改为 rAF 合并
    let moQueued = false;
    new MutationObserver(() => {
      if (moQueued) return; moQueued = true;
      requestAnimationFrame(() => {
        moQueued = false;
        const modalOpen = document.querySelector('.adlg-mask:not(.hidden), .drawer.open, .drawer-mask:not(.hidden)');
        if (modalOpen && (view === 'compact' || view === 'expanded')) setView('minimal');
      });
    }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', () => document.body.classList.toggle('isl-paused', document.hidden));
    applyEnabled();
    if (enabled && token()) syncActive();
  }
  window.Island = Island;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
