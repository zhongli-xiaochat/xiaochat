/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (32) 第 32 轮前端总成：自定义选择器/全站 select 增强（J）、消息左滑快捷栏（E）、
   拍照页（B）、相册合并选取（A）、定位双 Tab 面板（F）、红包全套（H）、键盘布局适配（D）。
   全部接既有真实接口与既有动作实现，不另写业务逻辑。 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc32 = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const Y32 = (cents) => '¥' + (Number(cents || 0) / 100).toFixed(2);
  /* 带超时的 api（前端 api() 无超时是红包页「加载半天」观感的帮凶之一，新页面统一走 10s 超时+可重试） */
  function apiT32(path, opts = {}) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 10000);
    return api(path, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(to));
  }

  const style = document.createElement('style');
  style.textContent = `
  /* ---------- (32·J) 自定义选择器 pick32 ---------- */
  .pick32-mask { position:fixed; inset:0; z-index:1400; background:rgba(15,18,28,.34); display:flex; align-items:flex-end; justify-content:center; }
  .pick32-sheet { width:100%; max-width:520px; max-height:72vh; overflow-y:auto; border-radius:22px 22px 0 0; padding:10px 14px calc(14px + env(safe-area-inset-bottom));
    background:rgba(252,252,254,.92); backdrop-filter:blur(18px) saturate(170%); -webkit-backdrop-filter:blur(18px) saturate(170%); box-shadow:0 -12px 40px rgba(20,25,50,.18); animation:pick32up .26s cubic-bezier(.3,1.1,.4,1); }
  @keyframes pick32up { from { transform:translateY(26px); opacity:.4; } to { transform:none; opacity:1; } }
  .pick32-grab { width:38px; height:4.5px; border-radius:3px; background:rgba(60,60,80,.28); margin:2px auto 8px; }
  .pick32-title { font-size:13px; color:var(--muted); text-align:center; margin-bottom:6px; }
  .pick32-opt { display:flex; align-items:center; gap:11px; width:100%; padding:13px 8px; border:none; border-bottom:1px solid rgba(20,20,40,.06); background:none; font-size:15.5px; color:var(--text); cursor:pointer; text-align:left; }
  .pick32-opt .pick32-ic { display:inline-flex; color:var(--text2); flex:none; }
  .pick32-opt .pick32-lb { flex:1; }
  .pick32-radio { width:21px; height:21px; border-radius:50%; border:1.8px solid rgba(60,60,80,.3); flex:none; position:relative; }
  .pick32-opt.on .pick32-radio { border-color:#0071e3; }
  .pick32-opt.on .pick32-radio::after { content:''; position:absolute; inset:3.5px; border-radius:50%; background:#0071e3; }
  .pick32-opt.on .pick32-lb { color:#0071e3; font-weight:600; }
  .pick32-cancel { width:100%; margin-top:10px; padding:12px; border:none; border-radius:14px; background:rgba(120,125,140,.13); font-size:15px; color:var(--text); cursor:pointer; }
  /* 原生 select 增强：原控件保留在 DOM（.value/事件契约不变），视觉上隐藏，代之以同位触发钮 */
  select.pick32-native { position:absolute !important; width:1px !important; height:1px !important; opacity:0 !important; pointer-events:none !important; margin:0 !important; padding:0 !important; border:none !important; }
  .pick32-trigger { display:inline-flex; align-items:center; gap:6px; max-width:100%; padding:7px 11px; border-radius:10px; border:1px solid rgba(20,20,40,.13); background:rgba(255,255,255,.85); color:var(--text); font-size:13.5px; cursor:pointer; }
  .pick32-trigger .pick32-t-lb { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pick32-trigger .pick32-t-ar { color:var(--muted); font-size:11px; flex:none; }
  /* ---------- (32·E) 消息左滑快捷栏 ---------- */
  .msg-row { position:relative; }
  .msg-row .swipe-rail32 { position:absolute; top:50%; right:6px; transform:translateY(-50%); display:none; gap:6px; z-index:3; }
  .msg-row.sw-open32 .swipe-rail32 { display:flex; }
  .swipe-rail32 button { width:44px; height:44px; border-radius:50%; border:1px solid rgba(255,255,255,.7); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0;
    background:rgba(250,250,252,.82); backdrop-filter:blur(14px) saturate(160%); -webkit-backdrop-filter:blur(14px) saturate(160%); box-shadow:0 4px 14px rgba(25,30,55,.14); color:var(--text2); cursor:pointer; padding:0; }
  .swipe-rail32 button span { font-size:9px; line-height:1.1; }
  .swipe-rail32 button.danger { color:#d92d20; }
  .msg-row .swipe-inner32 { transition:transform .22s cubic-bezier(.3,1.2,.4,1); will-change:transform; }
  .msg-row.sw-drag32 .swipe-inner32 { transition:none; }
  /* ---------- (32·B/F/H) 全屏页层 ---------- */
  .page32 { position:fixed; inset:0; z-index:1350; background:var(--bg, #f4f5f7); display:flex; flex-direction:column; animation:pick32up .24s ease; }
  .page32-top { display:flex; align-items:center; gap:8px; padding:calc(10px + env(safe-area-inset-top)) 12px 10px; background:rgba(252,252,254,.86); backdrop-filter:blur(18px) saturate(170%); -webkit-backdrop-filter:blur(18px) saturate(170%); border-bottom:1px solid rgba(20,20,40,.07); }
  .page32-top .p32-title { flex:1; text-align:center; font-size:16.5px; font-weight:700; }
  .page32-top button { border:none; background:none; font-size:15px; color:#0071e3; cursor:pointer; padding:6px 4px; min-width:44px; }
  .page32-body { flex:1; overflow-y:auto; padding:14px; }
  /* ---------- (32·B) 拍照页 / (37·M) 改版 ---------- */
  /* (37·M) 根因：旧版 object-fit:cover 把传感器画面裁切填满屏幕，看起来像被自动放大；
     改 contain 完整视野（原生比例、黑边留白），所见即所拍（数字变焦时成片按同比例中心裁切）。 */
  .cam32-video { width:100%; flex:1; min-height:0; object-fit:contain; background:#000; }
  .cam32-zoom { display:flex; align-items:center; gap:8px; justify-content:center; padding:10px 14px 2px; background:rgba(10,10,14,.55); backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px); }
  .cam32-zbtn { border:1px solid rgba(255,255,255,.35); background:rgba(255,255,255,.10); color:#fff; font-size:13px; font-weight:600; border-radius:999px; padding:5px 13px; cursor:pointer; }
  .cam32-zbtn.on { background:#fff; color:#111; border-color:#fff; }
  .cam32-zslider { flex:1; max-width:170px; accent-color:#fff; }
  .cam32-zmode { color:rgba(255,255,255,.75); font-size:11.5px; min-width:52px; text-align:left; }
  .cam32-bar { display:flex; align-items:center; justify-content:space-around; padding:14px 20px calc(16px + env(safe-area-inset-bottom)); background:rgba(16,16,22,.55); backdrop-filter:blur(18px) saturate(150%); -webkit-backdrop-filter:blur(18px) saturate(150%); }
  .cam32-shutter { width:68px; height:68px; border-radius:50%; border:4px solid #fff; background:rgba(255,255,255,.25); cursor:pointer; flex:none; }
  .cam32-shutter:active { background:#fff; transform:scale(.94); }
  .cam32-side { width:64px; border:none; background:none; color:#fff; font-size:14.5px; cursor:pointer; }
  /* ---------- (32·F) 定位面板 ---------- */
  .loc32-tabs { display:flex; gap:8px; margin-bottom:12px; }
  .loc32-tabs button { flex:1; padding:9px; border-radius:999px; border:1px solid rgba(20,20,40,.1); background:#fff; font-size:14.5px; cursor:pointer; color:var(--text2); }
  .loc32-tabs button.on { background:#0071e3; border-color:#0071e3; color:#fff; font-weight:600; }
  .loc32-map { width:100%; height:300px; border-radius:16px; overflow:hidden; border:1px solid rgba(20,20,40,.08); background:#e8ebee; }
  .loc32-map iframe { width:100%; height:100%; border:0; display:block; }
  .loc32-place { padding:11px 4px; border-bottom:1px solid rgba(20,20,40,.06); cursor:pointer; }
  .loc32-place b { font-size:15px; }
  .loc32-place div { font-size:12.5px; color:var(--muted); margin-top:2px; }
  /* ---------- (32·H) 红包 ---------- */
  .rp-card32 { width:196px; border-radius:14px; overflow:hidden; cursor:pointer; color:#fff; box-shadow:0 6px 18px rgba(190,30,20,.25); }
  .rp-card32 .rp32-top { display:flex; gap:9px; align-items:center; padding:13px 13px 9px; background:linear-gradient(150deg,#e8423a,#c22318); }
  .rp-card32.rp32-cov-gold .rp32-top { background:linear-gradient(150deg,#d9a441,#a86f14); }
  .rp-card32.rp32-cov-pink .rp32-top { background:linear-gradient(150deg,#ef7d9b,#d14e74); }
  .rp-card32.rp32-cov-blue .rp32-top { background:linear-gradient(150deg,#4a6fa5,#2c4a73); }
  .rp-card32 .rp32-coin { width:34px; height:34px; border-radius:50%; background:rgba(255,215,120,.25); border:1px solid rgba(255,225,150,.65); display:flex; align-items:center; justify-content:center; color:#ffe9a8; flex:none; }
  .rp-card32 .rp-bless { font-size:14.5px; font-weight:600; line-height:1.35; }
  .rp-card32 .rp-sub { font-size:11px; opacity:.85; margin-top:2px; }
  .rp-card32 .rp32-status { padding:7px 13px; font-size:11.5px; background:rgba(255,255,255,.94); color:#b03a2e; }
  .rp32-cover { border-radius:18px; padding:22px 18px; color:#fff; text-align:center; background:linear-gradient(150deg,#e8423a,#c22318); cursor:pointer; box-shadow:0 10px 26px rgba(190,30,20,.22); }
  .rp32-cover.gold { background:linear-gradient(150deg,#d9a441,#a86f14); }
  .rp32-cover.pink { background:linear-gradient(150deg,#ef7d9b,#d14e74); }
  .rp32-cover.blue { background:linear-gradient(150deg,#4a6fa5,#2c4a73); }
  .rp32-seg { display:flex; background:rgba(120,125,140,.13); border-radius:999px; padding:3px; margin:14px 0 6px; }
  .rp32-seg button { flex:1; border:none; background:none; padding:9px; border-radius:999px; font-size:14.5px; cursor:pointer; color:var(--text2); }
  .rp32-seg button.on { background:#fff; color:#c22318; font-weight:700; box-shadow:0 2px 8px rgba(20,25,50,.12); }
  .rp32-amt { display:flex; align-items:baseline; gap:6px; background:#fff; border-radius:14px; padding:14px 16px; margin-top:12px; border:1px solid rgba(20,20,40,.06); }
  .rp32-amt span { font-size:20px; font-weight:700; }
  .rp32-amt input { flex:1; border:none; outline:none; font-size:30px; font-weight:800; min-width:0; background:none; color:var(--text); }
  .rp32-chips { display:flex; gap:8px; margin-top:10px; }
  .rp32-chips button { border:1px solid rgba(194,35,24,.3); color:#c22318; background:#fff; border-radius:999px; padding:6px 14px; font-size:13.5px; cursor:pointer; }
  .rp32-send { height:52px; border-radius:14px; border:none; background:linear-gradient(150deg,#e8423a,#c22318); color:#fff; font-size:16.5px; font-weight:700; cursor:pointer; width:100%; }
  .rp32-send:disabled { opacity:.45; }
  .rp32-open-mask { position:fixed; inset:0; z-index:1450; background:rgba(15,10,8,.45); display:flex; align-items:center; justify-content:center; padding:22px; }
  .rp32-packet { width:min(320px,88vw); border-radius:20px; overflow:hidden; background:linear-gradient(170deg,#e8423a,#b91f14); color:#fff; text-align:center; padding:26px 20px 22px; position:relative; box-shadow:0 24px 60px rgba(0,0,0,.35); }
  .rp32-packet.gold { background:linear-gradient(170deg,#d9a441,#a86f14); }
  .rp32-packet.pink { background:linear-gradient(170deg,#ef7d9b,#d14e74); }
  .rp32-packet.blue { background:linear-gradient(170deg,#4a6fa5,#2c4a73); }
  .rp32-openbtn { width:88px; height:88px; border-radius:50%; border:2px solid rgba(255,232,160,.8); background:radial-gradient(circle at 35% 30%, #ffd873, #e8a91c); color:#7a4a00; font-size:34px; font-weight:800; cursor:pointer; margin-top:16px; box-shadow:0 10px 24px rgba(0,0,0,.25); }
  .rp32-openbtn:active { transform:scale(.94); }
  .rp32-packet.opening .rp32-flap { animation:rp32flap .8s ease forwards; }
  .rp32-flap { height:64px; margin:-26px -20px 10px; background:rgba(0,0,0,.13); border-radius:0 0 50% 50%; transform-origin:top center; }
  @keyframes rp32flap { to { transform:rotateX(72deg); opacity:.25; } }
  .rp32-particle { position:absolute; width:7px; height:7px; border-radius:50%; background:#ffd873; pointer-events:none; animation:rp32fly .85s ease-out forwards; }
  @keyframes rp32fly { to { transform:translate(var(--dx), var(--dy)) scale(.3); opacity:0; } }
  .rp32-bigamt { font-size:44px; font-weight:800; color:#c22318; text-align:center; margin:10px 0 2px; }
  .rp32-detail-row { display:flex; align-items:center; gap:10px; padding:10px 2px; border-bottom:1px solid rgba(20,20,40,.06); }
  .rp32-detail-row img { width:36px; height:36px; border-radius:50%; object-fit:cover; }
  .rp32-rec-row { display:flex; align-items:center; gap:10px; padding:12px 4px; border-bottom:1px solid rgba(20,20,40,.06); cursor:pointer; }
  `;
  document.head.appendChild(style);

  /* ---------- 通用全屏页层 ---------- */
  function openPage32(cls) {
    closePage32();
    const el = document.createElement('div');
    el.className = 'page32' + (cls ? ' ' + cls : '');
    el.id = 'page32';
    document.body.appendChild(el);
    return el;
  }
  function closePage32() { const el = $('page32'); if (el) el.remove(); }
  window.closePage32 = closePage32;
  function pageTop32(el, title, rightHtml) {
    const top = document.createElement('div');
    top.className = 'page32-top';
    top.innerHTML = `<button type="button" data-back="1">‹ 返回</button><div class="p32-title">${esc32(title)}</div><div>${rightHtml || '<span style="display:inline-block;min-width:44px;"></span>'}</div>`;
    top.querySelector('[data-back]').onclick = () => closePage32();
    el.appendChild(top);
    const body = document.createElement('div');
    body.className = 'page32-body';
    el.appendChild(body);
    return body;
  }

  /* ================= (32·J) 自定义选择器 pick32 =================
     统一替代原生 <select> 弹层：底部玻璃 sheet + 线性图标 + 名称 + 右侧单选圈。
     options: [{ value, label, icon|iconHtml }]；返回 Promise<value|null>。 */
  window.pick32 = function (opts) {
    return new Promise((resolve) => {
      const mask = document.createElement('div');
      mask.className = 'pick32-mask';
      const options = opts.options || [];
      mask.innerHTML = `<div class="pick32-sheet"><div class="pick32-grab"></div>
        ${opts.title ? `<div class="pick32-title">${esc32(opts.title)}</div>` : ''}
        ${options.map((o, i) => `<button type="button" class="pick32-opt${String(o.value) === String(opts.value) ? ' on' : ''}" data-i="${i}">
          ${o.iconHtml ? `<span class="pick32-ic">${o.iconHtml}</span>` : (o.icon && typeof ic20 === 'function' ? `<span class="pick32-ic">${ic20(o.icon, 19)}</span>` : '')}
          <span class="pick32-lb">${esc32(o.label)}</span><span class="pick32-radio"></span></button>`).join('')}
        <button type="button" class="pick32-cancel">取消</button></div>`;
      document.body.appendChild(mask);
      const done = (v) => { mask.remove(); resolve(v); };
      mask.addEventListener('pointerdown', (e) => { if (e.target === mask) done(null); });
      mask.querySelector('.pick32-cancel').onclick = () => done(null);
      mask.querySelectorAll('.pick32-opt').forEach(b => b.onclick = () => done(options[Number(b.dataset.i)].value));
    });
  };

  /* 象棋难度三档图标（简单=一星 / 普通=二星 / 大师=皇冠） */
  function chessLevelIcon32(label) {
    if (/大师/.test(label)) return typeof ic20 === 'function' ? ic20('crown', 19) : '';
    if (/普通/.test(label)) return '<span style="display:inline-flex;gap:1px;">' + (typeof ic20 === 'function' ? ic20('star', 14) + ic20('star', 14) : '') + '</span>';
    if (/简单/.test(label)) return typeof ic20 === 'function' ? ic20('star', 16) : '';
    return '';
  }
  window.__chessLevelIcon32 = chessLevelIcon32;

  /* 全站原生 <select> 增强：原控件保留（.value 与 change/input 监听契约完全不变），
     视觉隐藏后在其后插入触发钮；点击走 pick32；options 变化时自动同步触发钮文案。 */
  function enhanceSelect32(sel) {
    if (!sel || sel.dataset.pick32 === '1' || sel.__xc1287btn) return;
    if (sel.multiple || sel.size > 1 || sel.classList.contains('no-pick32')) return;
    sel.dataset.pick32 = '1';
    sel.classList.add('pick32-native');
    const trig = document.createElement('button');
    trig.type = 'button';
    trig.className = 'pick32-trigger';
    sel.insertAdjacentElement('afterend', trig);
    const sync = () => {
      const o = sel.options[sel.selectedIndex];
      trig.innerHTML = `<span class="pick32-t-lb">${esc32(o ? o.textContent.trim() : '')}</span><span class="pick32-t-ar">▾</span>`;
    };
    sync();
    sel._pick32Sync = sync;
    trig.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      const isChessLevel = sel.id === 'cxAiLevel';
      const options = [...sel.options].map(o => ({
        value: o.value, label: o.textContent.trim(),
        iconHtml: isChessLevel ? chessLevelIcon32(o.textContent.trim()) : '',
      }));
      const v = await window.pick32({ title: sel.getAttribute('aria-label') || sel.title || '请选择', options, value: sel.value });
      if (v === null || String(v) === String(sel.value)) { sync(); return; }
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sync();
    });
    new MutationObserver(sync).observe(sel, { childList: true, attributes: true, attributeFilter: ['value'] });
  }
  window.enhanceSelect32 = enhanceSelect32;
  function scanSelects32(root) {
    (root || document).querySelectorAll('select').forEach(enhanceSelect32);
  }
  document.addEventListener('DOMContentLoaded', () => {
    scanSelects32(document);
    new MutationObserver((muts) => {
      muts.forEach(mu => mu.addedNodes.forEach(n => {
        if (n.nodeType !== 1) return;
        if (n.tagName === 'SELECT') enhanceSelect32(n);
        if (n.querySelectorAll) scanSelects32(n);
      }));
    }).observe(document.body, { childList: true, subtree: true });
  });

  /* ================= (32·E) 消息左滑快捷操作 =================
     手势：横向位移为主（|dx|>|dy|*1.4）才接管；位移达气泡宽 30% 或松手时已过 56px → 展开；不足回弹。
     单条互斥；点空白/列表滚动/再滑收起。动作清单直接取 features48 的 __msgActions48（与长按菜单同一实现）。 */
  (function swipeRail32() {
    let openRow = null;
    function closeRail32() {
      if (!openRow) return;
      const inner = openRow.querySelector('.swipe-inner32');
      if (inner) inner.style.transform = '';
      openRow.classList.remove('sw-open32');
      openRow = null;
    }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
    function railFor(row, m) {
      let rail = row.querySelector('.swipe-rail32');
      if (rail) return rail;
      rail = document.createElement('div');
      rail.className = 'swipe-rail32';
      const items = (window.__msgActions48 ? window.__msgActions48(m, row) : []).slice(0, 4);
      rail.innerHTML = items.map((it, i) => `<button type="button" class="${it.danger ? 'danger' : ''}" data-i="${i}"><b style="font-size:15px;line-height:1;">${it.ic}</b><span>${esc32(it.t)}</span></button>`).join('');
      rail.querySelectorAll('button').forEach(b => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const it = items[Number(b.dataset.i)];
        closeRail32();
        if (it) it.fn();
      }));
      row.appendChild(rail);
      return rail;
    }
    document.addEventListener('DOMContentLoaded', () => {
      const list = $('msgList');
      if (!list) return;
      list.addEventListener('scroll', closeRail32, { passive: true });
      document.addEventListener('pointerdown', (e) => {
        if (openRow && !openRow.contains(e.target)) closeRail32();
      }, true);
      let st = null;
      list.addEventListener('pointerdown', (e) => {
        const row = e.target.closest && e.target.closest('.msg-row');
        if (!row || !row._msg || row.classList.contains('system-line')) return;
        if (e.target.closest('.swipe-rail32')) return;
        st = { row, x: e.clientX, y: e.clientY, mode: null, inner: null };
      }, { passive: true });
      list.addEventListener('pointermove', (e) => {
        if (!st) return;
        const dx = e.clientX - st.x, dy = e.clientY - st.y;
        if (st.mode === null) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          st.mode = (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.4) ? 'h' : 'v';
          if (st.mode === 'h') {
            if (openRow && openRow !== st.row) closeRail32();
            const m = st.row._msg;
            const rail = railFor(st.row, m);
            if (!rail.children.length) { st.mode = 'v'; return; }
            let inner = st.row.querySelector('.swipe-inner32');
            if (!inner) {
              inner = document.createElement('div');
              inner.className = 'swipe-inner32';
              [...st.row.childNodes].forEach(n => { if (n !== rail) inner.appendChild(n); });
              st.row.appendChild(inner);
              st.row.appendChild(rail);
            }
            st.inner = inner;
            st.row.classList.add('sw-drag32');
          }
        }
        if (st.mode === 'h' && st.inner) {
          const w = Math.max(120, st.row.clientWidth * 0.3);
          const off = Math.max(-w - 26, Math.min(0, dx));
          st.inner.style.transform = `translateX(${off}px)`;
          st.dx = dx;
        }
      }, { passive: true });
      const end = () => {
        if (!st) return;
        if (st.mode === 'h' && st.inner) {
          const w = Math.max(120, st.row.clientWidth * 0.3);
          st.row.classList.remove('sw-drag32');
          if ((st.dx || 0) < -56) {
            st.inner.style.transform = `translateX(${-w}px)`;
            st.row.classList.add('sw-open32');
            openRow = st.row;
          } else {
            st.inner.style.transform = '';
            st.row.classList.remove('sw-open32');
            if (openRow === st.row) openRow = null;
          }
        }
        st = null;
      };
      list.addEventListener('pointerup', end);
      list.addEventListener('pointercancel', end);
    });
  })();

  /* ================= (32·B) 拍照：getUserMedia 拍照页 =================
     取舍：程序化 click 一个 capture 输入框在部分 WebView 里会被降级成相册选择（原 bug），
     故优先 getUserMedia 拍照页（取景→快门→canvas 成图→走既有 sendImageFile 发送路径回当前聊天）；
     无 getUserMedia/被拒绝时降级点 fileCamera(capture) 输入，再不行用普通文件选择并提示。 */
  window.openCamera32 = async function () {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
    const md = navigator.mediaDevices;
    if (md && md.getUserMedia) {
      let stream = null, gumErr = null;
      try { stream = window.xcCam ? await window.xcCam.open({ facing: 'environment', audio: false, width: 1920, height: 1080 }) : await md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ zoom: 1 }] }, audio: false }); }
      catch (e) { gumErr = e; stream = null; }
      if (stream) {
        const el = openPage32();
        el.style.background = '#000';
        el.innerHTML = `<video class="cam32-video" autoplay playsinline muted></video>
          <div class="cam32-zoom"><button type="button" class="cam32-zbtn on" data-z="1">1x</button><button type="button" class="cam32-zbtn" data-z="2">2x</button><button type="button" class="cam32-zbtn" data-z="3">3x</button><button type="button" class="cam32-zbtn" data-z="4">4x</button>
          <input type="range" class="cam32-zslider" data-zslider min="1" max="4" step="0.1" value="1"><span class="cam32-zmode" data-zmode></span></div>
          <div class="cam32-bar"><button type="button" class="cam32-side" data-x="1">取消</button>
          <button type="button" class="cam32-shutter" data-shot="1" aria-label="拍照"></button>
          <button type="button" class="cam32-side" data-flip="1">翻转</button></div>`;
        const video = el.querySelector('video');
        video.srcObject = stream;
        let facing = 'environment';
        /* (37·M) 变焦：默认 1x。优先 MediaStreamTrack zoom 能力（系统变焦）；无能力时数字变焦
           （预览 transform 放大 + 成片中心裁切同比例），并明示「数字变焦」。 */
        let zoom37 = 1, zoomCaps37 = null;
        const zmode = el.querySelector('[data-zmode]');
        const applyZoom37 = async z => {
          zoom37 = Math.min(4, Math.max(1, Number(z) || 1));
          el.querySelectorAll('[data-z]').forEach(b => b.classList.toggle('on', Math.abs(Number(b.dataset.z) - zoom37) < 0.05));
          const sl = el.querySelector('[data-zslider]'); if (sl && Math.abs(Number(sl.value) - zoom37) > 0.01) sl.value = zoom37;
          const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
          if (track && zoomCaps37 && typeof track.applyConstraints === 'function') {
            try { await track.applyConstraints({ advanced: [{ zoom: Math.min(zoomCaps37.max, Math.max(zoomCaps37.min, zoom37)) }] }); if (zmode) zmode.textContent = '系统变焦'; video.style.transform = ''; return; } catch {}
          }
          if (zmode) zmode.textContent = zoom37 > 1 ? '数字变焦' : '';
          video.style.transform = zoom37 > 1 ? `scale(${zoom37})` : '';
        };
        const detectZoomCaps37 = () => {
          try {
            const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
            zoomCaps37 = track && typeof track.getCapabilities === 'function' ? (track.getCapabilities() || {}).zoom || null : null;
          } catch { zoomCaps37 = null; }
          if (zmode) zmode.textContent = zoomCaps37 ? '系统变焦' : '';
          window.__camZoom37 = { get: () => zoom37, caps: !!zoomCaps37 };
        };
        detectZoomCaps37();
        /* (v1.16.1) 双指捏合/双击变焦与按钮滑杆共用 zoom37（成片裁切比例一致），默认 1x */
        if (window.xcCam) window.xcCam.attachPinch(video, () => stream, { video, badgeHost: el, max: 8, maxDigital: 4, onZoom: (z, digital) => { zoom37 = z; el.querySelectorAll('[data-z]').forEach(b => b.classList.toggle('on', Math.abs(Number(b.dataset.z) - z) < 0.05)); const sl = el.querySelector('[data-zslider]'); if (sl) sl.value = Math.min(4, Math.max(1, z)); if (zmode) zmode.textContent = digital ? (z > 1 ? '数字变焦' : '') : '系统变焦'; } });
        el.querySelectorAll('[data-z]').forEach(b => b.onclick = () => applyZoom37(Number(b.dataset.z)));
        el.querySelector('[data-zslider]').addEventListener('input', e => applyZoom37(Number(e.target.value)));
        const stop = () => { try { stream.getTracks().forEach(t => t.stop()); } catch {} };
        el.querySelector('[data-x]').onclick = () => { stop(); closePage32(); };
        el.querySelector('[data-flip]').onclick = async () => {
          facing = facing === 'environment' ? 'user' : 'environment';
          try {
            const ns = window.xcCam ? await window.xcCam.open({ facing, audio: false, width: 1920, height: 1080 }) : await md.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ zoom: 1 }] }, audio: false });
            stop(); stream = ns; video.srcObject = ns;
            detectZoomCaps37(); applyZoom37(zoom37);
          } catch { toast('无法切换摄像头'); }
        };
        el.querySelector('[data-shot]').onclick = async () => {
          try {
            const vw = video.videoWidth || 1280, vh = video.videoHeight || 960;
            const cv = document.createElement('canvas');
            const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
            const hwZoom = !!(track && zoomCaps37); // 系统变焦已在传感器生效：整帧即所见
            if (hwZoom || zoom37 <= 1) {
              cv.width = vw; cv.height = vh;
              cv.getContext('2d').drawImage(video, 0, 0, vw, vh);
            } else {
              // 数字变焦成片：按倍率中心裁切，与预览 transform 一致
              const sw = Math.round(vw / zoom37), sh = Math.round(vh / zoom37);
              cv.width = sw; cv.height = sh;
              cv.getContext('2d').drawImage(video, Math.round((vw - sw) / 2), Math.round((vh - sh) / 2), sw, sh, 0, 0, sw, sh);
            }
            const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
            stop(); closePage32();
            if (blob && typeof sendImageFile === 'function') await sendImageFile(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
          } catch (err) { toast(err.message || '拍照失败'); }
        };
        return;
      }
      /* (37·M) 权限拒绝给明确原因 + 开启指引，不再含糊带过 */
      if (gumErr && (gumErr.name === 'NotAllowedError' || gumErr.name === 'SecurityError')) {
        toast('相机权限被拒绝：请点浏览器地址栏的锁/相机图标，把相机设为「允许」后重试；也可以先用相册选图', 4200);
      } else if (gumErr && (gumErr.name === 'NotFoundError' || gumErr.name === 'OverconstrainedError')) {
        toast('没有可用摄像头，已改用文件选择');
      } else {
        toast('相机不可用，已改用文件选择');
      }
    }
    const inp = $('fileCamera') || $('fileImage');
    if (inp) inp.click();
  };

  /* (32·A) 相册：图片+视频合并选取（普通文件选择，无 capture） */
  window.openAlbumMixed32 = function () {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
    let inp = $('fileAlbumMixed32');
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file'; inp.id = 'fileAlbumMixed32';
      inp.accept = 'image/*,video/*'; inp.style.display = 'none';
      document.body.appendChild(inp);
      inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        try {
          if (f.type.startsWith('video/')) { if (typeof sendVideoFile === 'function') await sendVideoFile(f); }
          else if (typeof sendImageFile === 'function') await sendImageFile(f);
        } catch (err) { toast(err.message); }
      });
    }
    inp.click();
  };

  /* (32·A) 邀请好友：群聊→群资料（群二维码/邀请成员在里面）；私聊→我的二维码名片页（既有 F31 窗口），兜底打开我的资料 */
  window.inviteFriend32 = function () {
    if (typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'group') {
      const b = $('btnChatInfo');
      if (b) { b.click(); toast('在群资料里用群二维码或邀请成员拉好友进群'); return; }
    }
    try { if (window.F31 && F31.open) { F31.open('my_qrcode'); return; } } catch {}
    if (typeof showProfile === 'function' && typeof me !== 'undefined' && me) showProfile(me.id);
  };

  /* ================= (32·D) 键盘弹出：布局位移而非遮罩 =================
     玻璃只在 .composer 本行（CSS 约束见 style.css (32·D)）；键盘升起时把聊天面板高度收至
     visualViewport 高度（布局位移），消息列表随之变矮并保持贴底（在底部附近时），不盖全屏玻璃。 */
  (function keyboard32() {
    const vv = window.visualViewport;
    if (!vv) return;
    let raf = 0;
    /* (v1.16.3) 键盘收起后残留：旧逻辑只听 vv resize，WebView 收键盘时
       resize 偶发不触发/时序错位 → chatPanel 停在键盘期像素高，输入框下方
       留一截白色空白、顶栏被顶出状态栏下（真机截图）。现 resize/scroll/
       focusout 三路同步，关闭即清高+回滚文档滚动，输入栏恒贴底。 */
    const sync = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const cp = $('chatPanel');
        if (!cp || cp.classList.contains('hidden')) return;
        const kbOpen = vv.height < window.innerHeight * 0.85;
        cp.style.height = kbOpen ? vv.height + 'px' : '';
        if (kbOpen) { if (typeof followBottom32 === 'function') followBottom32(); }
        else {
          if (window.scrollY) window.scrollTo(0, 0);
          const se = document.scrollingElement;
          if (se && se.scrollTop) se.scrollTop = 0;
        }
      });
    };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    document.addEventListener('focusout', () => setTimeout(sync, 60));
    window.addEventListener('orientationchange', () => setTimeout(sync, 200));
  })();

  /* ================= (32·F) 定位面板：双 Tab「我的位置 / 搜索地点」 =================
     数据全部走站内既有真实地图栈：GPS=浏览器 Geolocation（geo26）、逆地理=/api/f26/geocode/reverse、
     POI 搜索=/api/location/search-place（Nominatim 降级）与高德（后台配 Key 时地图预览走高德 JS API）、
     发送=/api/f26/send-location（round25 资格门在该路径上，本面板不新增任何采集）。 */
  function locMapInto32(div, lat, lng) {
    (async () => {
      try {
        const cfg = window.loadMapCfg26 ? await window.loadMapCfg26() : null;
        if (cfg && cfg.key) {
          if (!window.AMap) {
            await new Promise((res, rej) => {
              const sc = document.createElement('script');
              sc.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(cfg.key);
              sc.onload = res; sc.onerror = rej;
              document.head.appendChild(sc);
            });
          }
          const map = new window.AMap.Map(div, { zoom: 15, center: [lng, lat] });
          new window.AMap.Marker({ position: [lng, lat], map });
          return;
        }
      } catch {}
      const d = 0.012;
      div.innerHTML = `<iframe title="地图" loading="lazy" src="https://www.openstreetmap.org/export/embed.html?bbox=${lng - d},${lat - d * 0.6},${lng + d},${lat + d * 0.6}&layer=mapnik&marker=${lat},${lng}"></iframe>`;
    })();
  }
  window.openLocationPanel32 = function () {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
    const el = openPage32();
    const body = pageTop32(el, '发送位置');
    body.innerHTML = `
      <div class="loc32-tabs"><button type="button" class="on" data-tab="mine">我的位置</button><button type="button" data-tab="search">搜索地点</button></div>
      <div data-pane="mine">
        <div class="loc32-map" id="locMap32"></div>
        <div style="margin-top:12px;"><b id="locName32" style="font-size:16px;">正在定位…</b><div id="locAddr32" style="color:var(--muted); font-size:13px; margin-top:3px;"></div></div>
        <div style="display:flex; gap:10px; margin-top:16px;">
          <button type="button" class="btn ghost" id="locRetry32" style="flex:1;">重新定位</button>
          <button type="button" class="btn primary" id="locSend32" style="flex:2;" disabled>发送位置</button>
        </div>
        <div style="color:var(--muted); font-size:12px; margin-top:10px;">定位只在你打开本面板时获取，发送后对方才能看到；不发送不会上传。</div>
      </div>
      <div data-pane="search" class="hidden">
        <div style="display:flex; gap:8px;">
          <input id="locQ32" placeholder="搜索地点，如：天安门" style="flex:1; padding:11px 12px; border-radius:12px; border:1px solid rgba(20,20,40,.12); font-size:15px;">
          <button type="button" class="btn primary" id="locGo32">搜索</button>
        </div>
        <div id="locResults32" style="margin-top:6px;"></div>
      </div>`;
    let sel = null;
    const sendBtn = body.querySelector('#locSend32');
    async function sendLoc(p) {
      try {
        await apiT32('/api/f26/send-location', { method: 'POST', body: { convKind: currentChat.kind, convId: currentChat.id, lat: p.lat, lng: p.lng, name: p.name || '所选位置', address: p.address || '' } });
        closePage32();
        toast('位置已发送');
        if (typeof loadHistory === 'function') loadHistory();
      } catch (e) { toast(uiErrText38(e)); }
    }
    async function locate() {
      const nameEl = body.querySelector('#locName32'), addrEl = body.querySelector('#locAddr32');
      nameEl.textContent = '正在定位…'; addrEl.textContent = ''; sendBtn.disabled = true;
      try {
        const p = await window.geo26();
        sel = { lat: p.lat, lng: p.lng, name: '我的位置', address: '' };
        locMapInto32(body.querySelector('#locMap32'), p.lat, p.lng);
        try {
          const r = await apiT32(`/api/f26/geocode/reverse?lat=${p.lat}&lng=${p.lng}`);
          if (r && (r.name || r.address)) { sel.name = r.name || '我的位置'; sel.address = r.address || ''; }
        } catch {}
        nameEl.textContent = sel.name;
        addrEl.textContent = sel.address || `${p.lat}, ${p.lng}`;
        sendBtn.disabled = false;
      } catch (e) {
        nameEl.textContent = '定位失败';
        addrEl.textContent = (e && e.message) || '请允许定位权限后重试（需 HTTPS 环境）';
      }
    }
    body.querySelector('#locRetry32').onclick = locate;
    sendBtn.onclick = () => { if (sel) sendLoc(sel); };
    const tabs = body.querySelectorAll('[data-tab]');
    tabs.forEach(t => t.onclick = () => {
      tabs.forEach(x => x.classList.toggle('on', x === t));
      body.querySelector('[data-pane="mine"]').classList.toggle('hidden', t.dataset.tab !== 'mine');
      body.querySelector('[data-pane="search"]').classList.toggle('hidden', t.dataset.tab !== 'search');
    });
    async function doSearch() {
      const q = body.querySelector('#locQ32').value.trim();
      const box = body.querySelector('#locResults32');
      if (!q) return;
      box.innerHTML = '<div style="color:var(--muted); padding:12px 2px;">搜索中…</div>';
      try {
        const d = await apiT32('/api/location/search-place?q=' + encodeURIComponent(q));
        const list = (d && d.list) || [];
        box.innerHTML = list.length ? list.map((p, i) => `<div class="loc32-place" data-i="${i}"><b>${esc32(String(p.name).split(',')[0])}</b><div>${esc32(p.name)}</div></div>`).join('') : '<div style="color:var(--muted); padding:12px 2px;">没搜到，换个关键词试试</div>';
        box.querySelectorAll('.loc32-place').forEach((node, i) => node.onclick = () => {
          const p = list[i];
          sendLoc({ lat: p.lat, lng: p.lng, name: String(p.name).split(',')[0], address: p.name });
        });
      } catch (e) { box.innerHTML = '<div style="color:var(--muted); padding:12px 2px;">' + esc32(e.message || '搜索失败') + '</div>'; }
    }
    body.querySelector('#locGo32').onclick = doSearch;
    body.querySelector('#locQ32').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
    locate();
  };
  /* 旧 btnLocation 入口也统一落到新面板（features26 的 openMapPicker 绑定在 DOMContentLoaded 先行注册，这里后覆盖） */
  document.addEventListener('DOMContentLoaded', () => {
    const btn = $('btnLocation');
    if (btn) btn.onclick = () => {
      if (typeof currentChat === 'undefined' || !currentChat) { toast('先进一个会话'); return; }
      window.openLocationPanel32();
    };
  });

  /* ================= (32·H) 红包全套 =================
     发送=整页（page32）；接收=居中拆红包弹窗→结果页；发送方点自己红包直达详情页；
     记录页走新接口 /api/wallet/redpacket/records/list；金额分配与过期退回全部在服务端（既有实现+巡检）。 */
  const RP_COVERS32 = [
    { key: 'classic', label: '经典红' }, { key: 'gold', label: '鎏金' },
    { key: 'pink', label: '粉樱' }, { key: 'blue', label: '黛蓝' },
  ];
  const rpDetailCache32 = new Map();
  function rpFetch32(pid, fresh) {
    if (!fresh && rpDetailCache32.has(pid)) return rpDetailCache32.get(pid);
    const pr = apiT32('/api/wallet/redpacket/' + pid).catch(e => { rpDetailCache32.delete(pid); throw e; });
    rpDetailCache32.set(pid, pr);
    return pr;
  }
  function rpStatusText32(d) {
    const claimed = (d.claims || []).length;
    if (d.sender_id === (typeof me !== 'undefined' && me ? me.id : -1)) {
      if (d.status === 'expired') return '已过期 · 余款已退回';
      return `已领 ${claimed}/共 ${d.count} 个` + (d.remaining_count === 0 ? ' · 已领完' : '');
    }
    if (d.my_claim != null) return '已领取';
    if (d.status === 'expired') return '已过期';
    if (d.status === 'finished' || d.remaining_count === 0) return '已抢完';
    return '点击拆开';
  }
  /* 气泡状态与封面：包一层 decorateMsgList（保留原实现），按真实详情回填 */
  (function rpDecorate32() {
    if (typeof window.decorateMsgList !== 'function' || window.__rpDecor32) return;
    window.__rpDecor32 = true;
    const orig = window.decorateMsgList;
    window.decorateMsgList = function () {
      const r = orig.apply(this, arguments);
      document.querySelectorAll('.rp-card32[data-pid]').forEach(card => {
        const row = card.closest('.msg-row');
        if (row && row._msg) {
          try {
            const p = JSON.parse(row._msg.content || '{}');
            if (p.cover && RP_COVERS32.some(c => c.key === p.cover)) card.classList.add('rp32-cov-' + p.cover);
          } catch {}
        }
        const pid = Number(card.dataset.pid);
        if (!pid || card.dataset.rpDone) return;
        card.dataset.rpDone = '1';
        rpFetch32(pid).then(d => {
          const st = card.querySelector('.rp32-status');
          if (st && d) st.textContent = rpStatusText32(d);
        }).catch(() => {});
      });
      return r;
    };
  })();

  window.openRpCard32 = async function (pid) {
    if (!pid) return;
    let d;
    try { d = await rpFetch32(pid, true); } catch (e) { toast(e.message || '红包加载失败'); return; }
    const mine = typeof me !== 'undefined' && me && d.sender_id === me.id;
    if (mine) { openRpDetail32(pid); return; }
    if (d.my_claim != null) { openRpResult32(d, d.my_claim); return; }
    openRpOpen32(d);
  };

  function openRpOpen32(d) {
    closeRpOpen32();
    const mask = document.createElement('div');
    mask.className = 'rp32-open-mask'; mask.id = 'rpOpenMask32';
    const covCls = RP_COVERS32.some(c => c.key === d.cover) ? ' ' + d.cover : '';
    const dead = d.status === 'expired' || d.status === 'finished' || d.remaining_count === 0;
    mask.innerHTML = `<div class="rp32-packet${covCls}">
      <div class="rp32-flap"></div>
      <img src="${typeof avatarUrl === 'function' ? avatarUrl(d.sender_avatar, d.sender_name) : ''}" alt="" style="width:46px;height:46px;border-radius:50%;object-fit:cover;border:2px solid rgba(255,255,255,.5);">
      <div style="font-size:16.5px;font-weight:700;margin-top:8px;">${esc32(d.sender_name || '')}</div>
      <div style="font-size:13px;opacity:.88;">发给你一个红包</div>
      <div style="font-size:15px;margin-top:12px;line-height:1.5;">${esc32(d.blessing || '恭喜发财，大吉大利')}</div>
      ${dead
        ? `<div style="margin-top:18px;font-size:14.5px;">${d.status === 'expired' ? '红包已过期，余款已退回发送方' : '红包已被领完啦'}</div>
           <button type="button" class="pick32-cancel" style="margin-top:16px;background:rgba(255,255,255,.92);" data-ok="1">知道了</button>`
        : `<button type="button" class="rp32-openbtn" data-open="1">开</button>
           <div style="margin-top:12px;font-size:12px;opacity:.8;">${d.mode === 'equal' ? '普通红包' : '拼手气红包'} · 共 ${d.count} 个</div>`}
      <button type="button" data-x="1" style="position:absolute;top:10px;right:12px;border:none;background:none;color:rgba(255,255,255,.85);font-size:19px;cursor:pointer;">✕</button>
    </div>`;
    document.body.appendChild(mask);
    mask.addEventListener('pointerdown', (e) => { if (e.target === mask) closeRpOpen32(); });
    mask.querySelector('[data-x]').onclick = closeRpOpen32;
    const ok = mask.querySelector('[data-ok]'); if (ok) ok.onclick = closeRpOpen32;
    const ob = mask.querySelector('[data-open]');
    if (ob) ob.onclick = async () => {
      ob.disabled = true; ob.textContent = '…';
      try {
        const r = await apiT32('/api/wallet/redpacket/' + d.id + '/claim', { method: 'POST' });
        const pkt = mask.querySelector('.rp32-packet');
        pkt.classList.add('opening');
        for (let i = 0; i < 14; i++) {
          const s = document.createElement('span');
          s.className = 'rp32-particle';
          s.style.left = '50%'; s.style.top = '55%';
          s.style.setProperty('--dx', (Math.random() * 220 - 110) + 'px');
          s.style.setProperty('--dy', (Math.random() * -190 - 30) + 'px');
          pkt.appendChild(s);
        }
        rpDetailCache32.delete(d.id);
        setTimeout(async () => {
          closeRpOpen32();
          let fresh = d;
          try { fresh = await rpFetch32(d.id, true); } catch {}
          openRpResult32(fresh, r.amount_cents);
          if (typeof decorateMsgList === 'function') decorateMsgList();
        }, 880);
      } catch (e) {
        toast(e.message || '领取失败');
        ob.disabled = false; ob.textContent = '开';
      }
    };
  }
  function closeRpOpen32() { const m = $('rpOpenMask32'); if (m) m.remove(); }
  window.closeRpOpen32 = closeRpOpen32;

  function openRpResult32(d, amtCents) {
    const el = openPage32();
    const body = pageTop32(el, '红包');
    body.innerHTML = `
      <div style="text-align:center; padding-top:16px;">
        <img src="${typeof avatarUrl === 'function' ? avatarUrl(d.sender_avatar, d.sender_name) : ''}" alt="" style="width:52px;height:52px;border-radius:50%;object-fit:cover;">
        <div style="font-size:15.5px;margin-top:8px;">${esc32(d.sender_name || '')} 的红包</div>
        <div style="color:var(--muted);font-size:13.5px;margin-top:4px;">${esc32(d.blessing || '')}</div>
        <div class="rp32-bigamt"><span id="rpAmtCount32">¥0.00</span></div>
        <div style="color:var(--muted);font-size:13.5px;">已存入零钱</div>
        <div style="display:flex; gap:10px; margin-top:26px;">
          <button type="button" class="btn ghost" id="rpResDetail32" style="flex:1;">查看红包详情</button>
          <button type="button" class="btn primary" id="rpResThanks32" style="flex:1;">回复谢谢</button>
        </div>
      </div>`;
    const target = Number(amtCents || 0);
    const amtEl = body.querySelector('#rpAmtCount32');
    const t0 = performance.now();
    (function countUp(now) {
      const k = Math.min(1, (now - t0) / 700);
      amtEl.textContent = Y32(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(countUp);
    })(t0);
    body.querySelector('#rpResDetail32').onclick = () => openRpDetail32(d.id);
    body.querySelector('#rpResThanks32').onclick = () => {
      closePage32();
      if (typeof sendPayload === 'function') sendPayload({ type: 'text', content: '谢谢老板' });
    };
  }
  window.openRpResult32 = openRpResult32;

  async function openRpDetail32(pid) {
    let d;
    try { d = await rpFetch32(pid, true); } catch (e) { toast(e.message || '详情加载失败'); return; }
    const el = openPage32();
    const body = pageTop32(el, '红包详情', `<button type="button" id="rpDetBills32">零钱明细</button>`);
    const claimed = (d.claims || []).length;
    const mine = typeof me !== 'undefined' && me && d.sender_id === me.id;
    body.innerHTML = `
      <div class="rp32-cover ${RP_COVERS32.some(c => c.key === d.cover) ? d.cover : ''}" style="cursor:default;">
        <div style="font-size:14px;opacity:.9;">${esc32(d.sender_name || '')} 发的${d.mode === 'equal' ? '普通红包' : '拼手气红包'}</div>
        <div style="font-size:19px;font-weight:700;margin-top:6px;line-height:1.45;">${esc32(d.blessing || '')}</div>
        <div style="font-size:13px;opacity:.88;margin-top:6px;">总金额 ${Y32(d.total_cents)} · 共 ${d.count} 个</div>
      </div>
      <div style="display:flex; gap:10px; margin-top:12px;">
        <div style="flex:1;background:#fff;border-radius:14px;padding:12px;text-align:center;"><div style="font-size:19px;font-weight:800;">${claimed}</div><div style="font-size:12px;color:var(--muted);">已领取</div></div>
        <div style="flex:1;background:#fff;border-radius:14px;padding:12px;text-align:center;"><div style="font-size:19px;font-weight:800;">${Y32(d.claimed_cents || 0)}</div><div style="font-size:12px;color:var(--muted);">已领金额</div></div>
        <div style="flex:1;background:#fff;border-radius:14px;padding:12px;text-align:center;"><div style="font-size:19px;font-weight:800;">${Math.max(0, d.count - claimed)}</div><div style="font-size:12px;color:var(--muted);">未领取</div></div>
      </div>
      <div style="font-weight:700;margin:16px 0 4px;">领取名单</div>
      ${(d.claims || []).map(c => `<div class="rp32-detail-row"><img src="${typeof avatarUrl === 'function' ? avatarUrl(c.avatar, c.username) : ''}" alt=""><span style="flex:1;">${esc32(c.username || '')}</span><b>${Y32(c.amount_cents)}</b></div>`).join('') || '<div style="color:var(--muted);padding:8px 2px;">还没有人领取</div>'}
      ${(d.unclaimed || []).map(u => `<div class="rp32-detail-row" style="opacity:.55;"><img src="${typeof avatarUrl === 'function' ? avatarUrl(u.avatar, u.username) : ''}" alt=""><span style="flex:1;">${esc32(u.username || '')}</span><span style="color:var(--muted);font-size:12.5px;">未领取</span></div>`).join('')}
      <div style="color:var(--muted);font-size:12.5px;margin-top:14px;line-height:1.6;">红包发出 24 小时后未领取的部分会自动退回发送方零钱${d.status === 'expired' ? '（本红包已过期，余款已退回）' : ''}。</div>`;
    el.querySelector('#rpDetBills32').onclick = () => {
      closePage32();
      const b = $('btnWallet'); if (b) b.click();
    };
    if (!mine && d.my_claim != null) {
      const tip = document.createElement('div');
      tip.style.cssText = 'text-align:center;color:#c22318;font-weight:700;margin-top:10px;';
      tip.textContent = '你领到了 ' + Y32(d.my_claim);
      body.prepend(tip);
    }
  }
  window.openRpDetail32 = openRpDetail32;

  /* ---------- 发送整页 ---------- */
  window.openRpSend32 = async function () {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
    /* (v1.11·I) 先开页、校验并行：旧版串行等钱包就绪+封面列表两次网络才开页，
       用户退出后异步回调回来还会迟到弹窗。现就绪/封面后台并行（填金额期间完成），
       塞钱点击即弹键盘、提交时拦截；页面已关闭则丢弃迟到弹窗（anchor 存活校验）。 */
    const readyP111 = (typeof ensurePayPassword === 'function') ? Promise.resolve().then(() => ensurePayPassword()).catch(() => false) : Promise.resolve(true);
    const isGroup = currentChat.kind === 'group';
    let blessings = ['恭喜发财，大吉大利', '生日快乐，岁岁平安', '好运连连，心想事成', '友谊长存，常来常往'];
    apiT32('/api/f18/redpacket/covers').then(c => { if (Array.isArray(c) && c.length) blessings = c; }).catch(() => {});
    const el = openPage32();
    const body = pageTop32(el, '发红包', `<button type="button" id="rpHist32">红包历史</button>`);
    let mode = 'lucky', cover = 'classic';
    body.innerHTML = `
      <div class="rp32-cover" id="rpCoverPrev32"><div style="font-size:13px;opacity:.88;">点击更换封面</div>
        <div style="font-size:20px;font-weight:800;margin-top:6px;" id="rpCoverBless32">恭喜发财，大吉大利</div>
        <div style="font-size:12.5px;opacity:.85;margin-top:4px;">${isGroup ? '发给群成员' : '发给好友'}</div></div>
      <div class="rp32-seg"><button type="button" class="on" data-mode="lucky">拼手气红包</button><button type="button" data-mode="equal">普通红包</button></div>
      <div id="rpModeTip32" style="font-size:12.5px;color:var(--muted);">拼手气：总金额随机分配，每人金额不同，看运气。</div>
      <div class="rp32-amt"><span>¥</span><input id="rpTotal32" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00"></div>
      <div class="rp32-chips">${[5.20, 8.88, 18.88].map(v => `<button type="button" data-chip="${v}">¥${v.toFixed(2)}</button>`).join('')}</div>
      ${isGroup
        ? `<div class="rp32-amt" style="margin-top:12px;"><span style="font-size:14.5px;">个数</span><input id="rpCount32" type="number" inputmode="numeric" min="1" step="1" value="5" style="font-size:20px;"></div>
           <div style="font-size:12.5px;color:var(--muted);margin-top:6px;">群红包：填写要发的红包个数，群成员先到先得。</div>`
        : `<div style="font-size:12.5px;color:var(--muted);margin-top:10px;">私聊红包：发给当前好友，共 1 个。</div>`}
      <div class="rp32-amt" style="margin-top:12px;"><span style="font-size:14.5px;">祝福</span><input id="rpBless32" value="恭喜发财，大吉大利" maxlength="30" style="font-size:15.5px;font-weight:600;"></div>
      <div style="margin-top:8px;"><button type="button" class="pick32-cancel" id="rpRandBless32" style="width:auto;padding:7px 14px;font-size:13px;">随机祝福</button></div>
      <div style="display:flex; gap:10px; margin-top:22px;">
        <button type="button" class="btn ghost" id="rpCancel32" style="flex:1;height:52px;">取消</button>
        <button type="button" class="rp32-send" id="rpGo32" style="flex:2;">塞钱进红包</button>
      </div>`;
    el.querySelector('#rpHist32').onclick = () => openRpRecords32();
    body.querySelector('#rpCancel32').onclick = () => closePage32();
    const prev = body.querySelector('#rpCoverPrev32');
    prev.onclick = async () => {
      const v = await window.pick32({ title: '选择封面', options: RP_COVERS32.map(c => ({ value: c.key, label: c.label })), value: cover });
      if (v) { cover = v; prev.className = 'rp32-cover' + (v === 'classic' ? '' : ' ' + v); }
    };
    body.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
      mode = b.dataset.mode;
      body.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('on', x === b));
      body.querySelector('#rpModeTip32').textContent = mode === 'lucky' ? '拼手气：总金额随机分配，每人金额不同，看运气。' : '普通红包：每个红包金额相同，均分总金额。';
    });
    body.querySelectorAll('[data-chip]').forEach(b => b.onclick = () => { body.querySelector('#rpTotal32').value = b.dataset.chip; });
    body.querySelector('#rpRandBless32').onclick = () => {
      const t = blessings[Math.floor(Math.random() * blessings.length)];
      body.querySelector('#rpBless32').value = t;
      body.querySelector('#rpCoverBless32').textContent = t;
    };
    body.querySelector('#rpBless32').addEventListener('input', (e) => { body.querySelector('#rpCoverBless32').textContent = e.target.value || '恭喜发财，大吉大利'; });
    body.querySelector('#rpGo32').onclick = async () => {
      const total = Math.round(Number(body.querySelector('#rpTotal32').value || 0) * 100);
      const count = isGroup ? Math.max(1, Math.floor(Number((body.querySelector('#rpCount32') || {}).value || 1))) : 1;
      const blessing = body.querySelector('#rpBless32').value.trim() || '恭喜发财，大吉大利';
      if (!(total > 0)) return toast('请填写红包总金额');
      if (total < count) return toast('总金额不能小于红包个数（每人至少 ¥0.01）');
      const go = body.querySelector('#rpGo32');
      if (typeof payPasswordModal !== 'function') return toast('支付组件未就绪');
      const onPw111 = async (pw, fail) => {
        go.disabled = true;
        try {
          const r = await apiT32('/api/wallet/redpacket/send', {
            method: 'POST', idem: true,
            body: { chatKind: currentChat.kind, targetId: currentChat.id, mode, total_cents: total, count, blessing, cover, payPassword: pw },
          });
          rpDetailCache32.delete(r.packetId);
          closePage32();
          toast('红包已发送');
          if (typeof loadHistory === 'function') loadHistory(true);
        } catch (e) { go.disabled = false; fail(e.message || '发送失败'); }
      };
      /* (v1.11·I) 点击即弹键盘（anchor=塞钱按钮，页面关闭后迟到回调丢弃、防连点）；
         钱包就绪后台并行、提交时拦截，服务端另验余额/风控/限额/青少年。 */
      if (typeof payInstant111 === 'function') {
        payInstant111({ anchor: go, title: '发红包', amount_cents: total, needWalletReady: true,
          precheck: () => readyP111.then(ok => (ok || (typeof walletState !== 'undefined' && walletState && walletState.has_pay_password)) ? true : '钱包还没准备好，请先设置支付密码') }, onPw111);
      } else {
        payPasswordModal(onPw111, { title: '发红包', amount_cents: total, anchor: go });
      }
    };
  };

  /* ---------- 记录页（钱包内入口 + 发送页历史入口共用） ---------- */
  window.openRpRecords32 = function () {
    const el = openPage32();
    const body = pageTop32(el, '红包记录');
    let dir = 'sent', range = '7d';
    body.innerHTML = `
      <div class="rp32-seg" style="margin-top:2px;"><button type="button" class="on" data-dir="sent">我发出的</button><button type="button" data-dir="got">我收到的</button></div>
      <div style="display:flex; gap:8px; margin:4px 0 8px;">
        ${[['today', '今天'], ['7d', '近7天'], ['month', '本月']].map(([k, lb]) => `<button type="button" class="pick32-cancel" data-range="${k}" style="width:auto;padding:6px 14px;font-size:13px;${k === range ? 'background:#0071e3;color:#fff;' : ''}">${lb}</button>`).join('')}
      </div>
      <div id="rpRecList32"><div style="color:var(--muted);padding:14px 2px;">加载中…</div></div>`;
    async function load() {
      const box = body.querySelector('#rpRecList32');
      box.innerHTML = '<div style="color:var(--muted);padding:14px 2px;">加载中…</div>';
      try {
        const resp = await apiT32(`/api/wallet/redpacket/records/list?dir=${dir}&range=${range}`);
        const rows = (resp && resp.list) || [];
        box.innerHTML = (rows && rows.length) ? rows.map(r => `
          <div class="rp32-rec-row" data-pid="${r.packet_id}">
            <span style="flex:1;"><b style="font-size:14.5px;">${esc32(r.blessing || '红包')}</b>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">${dir === 'sent' ? `已领 ${r.claimed_count}/${r.count} 个` : '来自 ' + esc32(r.sender_name || '')} · ${new Date(r.created_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></span>
            <b style="color:${dir === 'sent' ? '#c22318' : '#0aa64f'};">${dir === 'sent' ? '-' : '+'}${Y32(dir === 'sent' ? r.total_cents : r.amount_cents)}</b>
          </div>`).join('') : '<div style="color:var(--muted);padding:14px 2px;">这个时间段还没有红包记录</div>';
        box.querySelectorAll('[data-pid]').forEach(n => n.onclick = () => openRpDetail32(Number(n.dataset.pid)));
      } catch (e) {
        box.innerHTML = `<div style="color:var(--muted);padding:14px 2px;">${esc32(e.message || '加载失败')} <button type="button" class="pick32-cancel" style="width:auto;padding:5px 12px;font-size:13px;" id="rpRecRetry32">重试</button></div>`;
        const rt = box.querySelector('#rpRecRetry32'); if (rt) rt.onclick = load;
      }
    }
    body.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => {
      dir = b.dataset.dir;
      body.querySelectorAll('[data-dir]').forEach(x => x.classList.toggle('on', x === b));
      load();
    });
    body.querySelectorAll('[data-range]').forEach(b => b.onclick = () => {
      range = b.dataset.range;
      body.querySelectorAll('[data-range]').forEach(x => { x.style.background = x === b ? '#0071e3' : ''; x.style.color = x === b ? '#fff' : ''; });
      load();
    });
    load();
  };

  /* 钱包弹窗内注入「红包记录」入口（钱包以 openModal 呈现，观察其内容出现后补一行） */
  (function rpWalletEntry32() {
    const mo = new MutationObserver(() => {
      const hero = document.querySelector('#modalBox .wallet-hero');
      if (!hero || document.querySelector('.rp-rec-entry32')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wp-setrow rp-rec-entry32';
      btn.style.cssText = 'width:100%;margin-top:10px;';
      btn.innerHTML = `<span class="wp-setrow-ic">${typeof ic20 === 'function' ? ic20('redpacket', 17) : ''}</span><span class="wp-setrow-tx">红包记录</span><i class="wp-arr">›</i>`;
      btn.onclick = () => { if (typeof closeModal === 'function') closeModal(); openRpRecords32(); };
      hero.insertAdjacentElement('afterend', btn);
    });
    document.addEventListener('DOMContentLoaded', () => mo.observe(document.body, { childList: true, subtree: true }));
  })();
})();
