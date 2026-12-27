/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.17.0 UI 六页：聊天高级主题层 / 礼物商城 / 头像装扮中心 / VIP·SVIP 权益中心 /
   聊天礼物发送面板 / AI 助手面板。自包含 IIFE，只暴露 window.XC1170。
   集成：<link href="/css/v1170.css">（style.css 之后）+
         <script src="/js/v1170-ui.js"></script>（app.js / bundle-features.js / dressup-mall.js 之后）
         入口调用 XC1170.open('gift-shop'|'dressup'|'vip'|'gift-send'|'ai'|'chat')。
   数据全部走现有接口（见各页注释），失败显示真实空状态 + 重试，不造假数据。
   主题默认开；localStorage xc1170_theme='off' 切回旧版（设置页注入开关 + XC1170.setTheme）。 */
(function () {
  'use strict';
  if (window.XC1170) return;

  /* ---------- 基础工具 ---------- */
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const yuan = c => '¥' + (Number(c || 0) / 100).toFixed(Number(c || 0) % 100 ? 2 : 0);
  const yuan2 = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  function toast2(t) {
    if (typeof window.toast === 'function') { try { window.toast(t); return; } catch (e) {} }
    let el = $('xc1170Toast');
    if (!el) {
      el = document.createElement('div'); el.id = 'xc1170Toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:500;background:rgba(24,22,52,.94);color:#eef0ff;border:1px solid rgba(167,139,250,.5);border-radius:99px;padding:10px 20px;font-size:13.5px;max-width:86vw;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.45)';
      document.body.appendChild(el);
    }
    el.textContent = t; el.style.display = 'block';
    clearTimeout(el._t); el._t = setTimeout(() => { el.style.display = 'none'; }, 2400);
  }
  /* 现有全局 api()（带刷新令牌/超时）；缺席时直连 fetch + xc_token 兜底 */
  async function apiCall(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts);
    const r = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('xc_token') || '') },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.msg || d.message || ('请求失败（' + r.status + '）')); e.data = d; e.status = r.status; throw e; }
    return d;
  }
  /* app.js 的词法全局（let currentChat / let me）跨脚本可读，typeof 守卫防未加载 */
  function curChat() { try { return (typeof currentChat !== 'undefined') ? currentChat : null; } catch (e) { return null; } }
  function myMe() { try { return (typeof me !== 'undefined') ? me : null; } catch (e) { return null; } }
  function myAvatar() {
    const m = myMe();
    if (m && typeof window.avatarUrlRaw === 'function') return window.avatarUrlRaw(m.avatar, m.username);
    return (m && m.avatar) || '';
  }
  function clickEl(id) { const el = $(id); if (el) { el.click(); return true; } return false; }
  function callGlobal(names, args) {
    for (const n of names) {
      if (typeof window[n] === 'function') { try { window[n].apply(null, args || []); return true; } catch (e) { return false; } }
    }
    return false;
  }
  function emit(name, detail) {
    try { document.dispatchEvent(new CustomEvent('xc1170:' + name, { detail: detail || {} })); } catch (e) {}
  }
  /* 付费统一走现有支付密码盘 payPasswordModal（服务端强制验密）；免费直接执行 */
  function withPay(title, sub, cents, fn) {
    if (!cents || cents <= 0) {
      Promise.resolve().then(() => fn('')).catch(e => toast2((e && e.message) || '操作失败'));
      return;
    }
    if (typeof window.payPasswordModal !== 'function') { toast2('支付组件未就绪，请刷新页面后重试'); return; }
    window.payPasswordModal(async (pw, err) => {
      try { await fn(pw); } catch (e) { err((e && e.message) || '支付失败'); }
    }, { title: title, sub: sub, amount_cents: cents });
  }
  /* 稀有度：普通=蓝 / 稀有=紫 / 传说（史诗·典藏·至尊）=金紫 */
  function rarityOf(priceCents, rarityStr) {
    const s = String(rarityStr || '');
    if (/传说|史诗|典藏|至尊/.test(s)) return { k: 'legend', label: s || '传说' };
    if (/稀有/.test(s)) return { k: 'rare', label: '稀有' };
    if (/普通/.test(s)) return { k: 'common', label: '普通' };
    const p = Number(priceCents || 0);
    if (p >= 50000) return { k: 'legend', label: '传说' };
    if (p >= 8000) return { k: 'rare', label: '稀有' };
    return { k: 'common', label: '普通' };
  }
  const SVG = (inner) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  const ICONS = {
    image: SVG('<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="m21 15-5-5L5 21"/>'),
    video: SVG('<rect x="2" y="5" width="15" height="14" rx="3"/><path d="m17 10 5-3v10l-5-3"/>'),
    voice: SVG('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/>'),
    redpacket: SVG('<rect x="5" y="3" width="14" height="18" rx="3"/><circle cx="12" cy="10" r="2.6"/><path d="M9 17h6"/>'),
    transfer: SVG('<path d="M17 3l4 4-4 4M21 7H9a5 5 0 0 0-5 5M7 21l-4-4 4-4M3 17h12a5 5 0 0 0 5-5"/>'),
    file: SVG('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
    location: SVG('<path d="M21 10c0 7-9 12-9 12S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/>'),
    nfc: SVG('<path d="M6 8.5a5 5 0 0 1 0 7M9.5 6a9 9 0 0 1 0 12M13 3.5a13 13 0 0 1 0 17"/>'),
    bluetooth: SVG('<path d="m7 8 10 8-5 4V4l5 4L7 16"/>'),
    gift: SVG('<rect x="3" y="8" width="18" height="4"/><path d="M5 12v9h14v-9M12 8v13M12 8a3 3 0 1 1 3-3c0 2-3 3-3 3ZM12 8a3 3 0 1 0-3-3c0 2 3 3 3 3Z"/>'),
    ai: SVG('<path d="M12 3l1.8 4.6L18 9.5l-4.2 1.9L12 16l-1.8-4.6L6 9.5l4.2-1.9Z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9Z"/>'),
    crown: SVG('<path d="m3 18 1.5-9L9 13l3-7 3 7 4.5-4L21 18Z"/><path d="M4 21h16"/>'),
    sparkles: SVG('<path d="M12 3l1.7 4.3L18 9l-4.3 1.7L12 15l-1.7-4.3L6 9l4.3-1.7Z"/><path d="M19 16l.8 2L22 19l-2.2 1L19 22l-.8-2L16 19l2.2-1Z"/>'),
    shield: SVG('<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6Z"/><path d="m9 12 2 2 4-4"/>'),
    bolt: SVG('<path d="M13 2 4 14h6l-1 8 9-12h-6Z"/>'),
    users: SVG('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.3c2 .6 3.3 2.1 3.7 4.7"/>'),
    eye: SVG('<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
    chat: SVG('<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5Z"/>'),
    tag: SVG('<path d="M3 3h8l10 10-8 8L3 11Z"/><circle cx="7.5" cy="7.5" r="1.6"/>'),
    summary: SVG('<path d="M5 4h14M5 9h14M5 14h9M5 19h6"/>'),
    translate: SVG('<path d="M4 5h9M8.5 3v2c0 4-2.5 7.5-5.5 9.5M6 9c1.2 2.6 3.4 4.8 6 6M13 21l4.5-10L22 21M14.8 17h5.4"/>'),
    recommend: SVG('<path d="M12 21s-7.5-4.6-9.3-9A5.2 5.2 0 0 1 12 6.4 5.2 5.2 0 0 1 21.3 12C19.5 16.4 12 21 12 21Z"/>'),
  };

  /* ---------- 主题开关（默认新高级主题，可切回旧版） ---------- */
  const THEME_KEY = 'xc1170_theme';
  function isThemeOn() { try { return localStorage.getItem(THEME_KEY) !== 'off'; } catch (e) { return true; } }
  function setTheme(on) {
    try { localStorage.setItem(THEME_KEY, on ? 'on' : 'off'); } catch (e) {}
    document.documentElement.classList.toggle('xc1170-on', !!on);
    if (!on) { closePlus(); stripTicks(); }
    else { decorateTicks(); updateOrb(true); }
    document.querySelectorAll('.xc1170-theme-sw').forEach(sw => { sw.checked = !!on; });
    emit('theme', { on: !!on });
    return !!on;
  }

  /* ---------- 1. 聊天页：状态光环 ---------- */
  let orbState = { key: '', at: 0 };
  function ensureOrb() {
    let orb = $('xc1170Orb');
    if (orb) return orb;
    const title = $('chatTitle');
    if (!title || !title.parentNode) return null;
    orb = document.createElement('span');
    orb.id = 'xc1170Orb'; orb.className = 'st-offline';
    orb.innerHTML = '<i></i><span>离线</span>';
    title.parentNode.insertBefore(orb, title.nextSibling);
    return orb;
  }
  function setOrb(cls, label) {
    const orb = ensureOrb(); if (!orb) return;
    orb.className = 'st-' + cls;
    const t = orb.querySelector('span'); if (t) t.textContent = label;
  }
  async function updateOrb(force) {
    if (!isThemeOn()) return;
    const panel = $('chatPanel');
    if (!panel || panel.classList.contains('hidden')) return;
    const chat = curChat();
    if (!chat) { setOrb('offline', '未打开会话'); return; }
    if (chat.kind === 'group') { setOrb('online', '群聊'); return; }
    if (chat.peerDeleted) { setOrb('offline', '已注销'); return; }
    const key = 'p' + chat.id;
    if (!force && orbState.key === key && Date.now() - orbState.at < 15000) return;
    orbState = { key: key, at: Date.now() };
    try {
      const u = await apiCall('/api/auth/users/' + chat.id);
      if (!curChat() || curChat().id !== chat.id) return; /* 已切会话，旧结果不串 */
      const mode = u.presence_mode || u.presence || 'online';
      if (!u.online || mode === 'invisible') setOrb('offline', '离线');
      else if (mode === 'busy') setOrb('busy', '忙碌');
      else if (mode === 'dnd') setOrb('busy', '勿扰');
      else if (mode === 'away') setOrb('away', '离开');
      else setOrb('online', '在线');
    } catch (e) { setOrb('offline', '状态未知'); }
  }

  /* ---------- 1. 聊天页：已读双对勾 ---------- */
  const TICK2 = '<svg class="xc1170-tick" width="16" height="12" viewBox="0 0 18 12" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 6.5 3.5 3.5L11 3.5"/><path d="m7.5 9.5 1.5 1.5L15.5 4.5" transform="translate(1.5,-1)"/></svg>';
  const TICK1 = '<svg class="xc1170-tick" width="13" height="12" viewBox="0 0 13 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1.5 6.5 3.5 3.5L11 3.5"/></svg>';
  function decorateTicks() {
    if (!isThemeOn()) return;
    document.querySelectorAll('#msgList .msg-status').forEach(sp => {
      const txt = (sp.textContent || '').trim();
      const isRead = txt.indexOf('已读') >= 0;
      const isSent = txt.indexOf('已发送') >= 0 || txt.indexOf('已送达') >= 0;
      if (!isRead && !isSent) { sp.classList.remove('is-read'); return; }
      if (sp.querySelector('.xc1170-tick')) { sp.classList.toggle('is-read', isRead); return; }
      sp.innerHTML = (isRead ? TICK2 : TICK1) + '<span>' + esc(txt) + '</span>';
      sp.classList.toggle('is-read', isRead);
    });
  }
  function stripTicks() {
    document.querySelectorAll('#msgList .msg-status .xc1170-tick').forEach(svg => {
      const sp = svg.parentNode;
      if (sp) { sp.textContent = (sp.textContent || '').trim(); sp.classList.remove('is-read'); }
    });
  }
  let tickTimer = null;
  function watchMsgList() {
    const list = $('msgList');
    if (!list || list._xc1170Obs) return;
    list._xc1170Obs = true;
    new MutationObserver(() => {
      clearTimeout(tickTimer);
      tickTimer = setTimeout(() => { decorateTicks(); }, 120);
    }).observe(list, { childList: true, subtree: true, characterData: true });
    const title = $('chatTitle');
    if (title && !title._xc1170Obs) {
      title._xc1170Obs = true;
      new MutationObserver(() => updateOrb(true)).observe(title, { childList: true, characterData: true, subtree: true });
    }
    setInterval(() => updateOrb(false), 20000);
  }

  /* ---------- 1. 聊天页：加号菜单 11 入口 ---------- */
  const PLUS_ITEMS = [
    { k: 'image', label: '图片', run: () => callGlobal(['openAlbumMixed32']) || clickEl('fileImage') },
    { k: 'video', label: '视频', run: () => clickEl('fileVideo') },
    { k: 'voice', label: '语音', run: () => clickEl('btnVoice') },
    { k: 'redpacket', label: '红包', run: () => callGlobal(['openRpSend32']) || clickEl('btnRedpacket') },
    { k: 'transfer', label: '转账', run: () => clickEl('btnTransfer') },
    { k: 'file', label: '文件', run: () => clickEl('fileFile') },
    { k: 'location', label: '位置', run: () => callGlobal(['openLocationPanel32']) || clickEl('btnLocation') },
    { k: 'nfc', label: 'NFC', run: () => callGlobal(['openNfc114', 'openNfcPage']) },
    { k: 'bluetooth', label: '蓝牙', run: () => callGlobal(['openBt114', 'openBtPage']) },
    { k: 'gift', label: '礼物', run: () => { const c = curChat(); open(c && c.kind === 'private' ? 'gift-send' : 'gift-shop'); return true; } },
    { k: 'ai', label: 'AI助手', run: () => { open('ai'); return true; } },
  ];
  let plusBypass = false;
  function ensurePlus() {
    let p = $('xc1170Plus');
    if (p) return p;
    const composer = document.querySelector('#chatPanel .composer') || document.querySelector('.composer');
    if (!composer) return null;
    p = document.createElement('div');
    p.id = 'xc1170Plus';
    p.innerHTML = '<div class="xc1170-plus-grid">' + PLUS_ITEMS.map(it =>
      '<button type="button" class="xc1170-plus-item" data-k="' + it.k + '"><span class="ic">' + ICONS[it.k] + '</span>' + it.label + '</button>'
    ).join('') + '</div>';
    composer.appendChild(p);
    p.addEventListener('click', e => {
      const all = e.target.closest('[data-all]');
      if (all) { /* 回旧加号面板：放行一次原按钮点击 */
        closePlus();
        plusBypass = true;
        const tg = $('btnAttachToggle'); if (tg) tg.click();
        setTimeout(() => { plusBypass = false; }, 60);
        return;
      }
      const btn = e.target.closest('.xc1170-plus-item');
      if (!btn) return;
      const it = PLUS_ITEMS.find(x => x.k === btn.dataset.k);
      closePlus();
      if (!it) return;
      emit('plus', { key: it.k });
      let ok = false;
      try { ok = it.run() !== false; } catch (err) { ok = false; }
      if (!ok) toast2(it.label + '功能未就绪，请刷新页面后重试');
    });
    return p;
  }
  function closePlus() {
    const p = $('xc1170Plus'); if (p) p.classList.remove('open');
    const tg = $('btnAttachToggle');
    if (tg) { tg.classList.remove('xc1170-plus-open'); tg.setAttribute('aria-expanded', 'false'); }
  }
  function togglePlus() {
    const p = ensurePlus(); if (!p) return;
    const willOpen = !p.classList.contains('open');
    if (willOpen && typeof window.closeAttachPanel36 === 'function') { try { window.closeAttachPanel36(); } catch (e) {} }
    p.classList.toggle('open', willOpen);
    const tg = $('btnAttachToggle');
    if (tg) { tg.classList.toggle('xc1170-plus-open', willOpen); tg.setAttribute('aria-expanded', willOpen ? 'true' : 'false'); }
  }
  function bindPlus() {
    /* document 捕获先于 bundle 的按钮捕获绑定：主题开时新面板接管，关时完全放行旧面板 */
    document.addEventListener('click', e => {
      if (!isThemeOn() || plusBypass) return;
      const tg = e.target.closest && e.target.closest('#btnAttachToggle');
      if (!tg) return;
      e.preventDefault(); e.stopPropagation();
      if (!curChat()) { toast2('先打开一个聊天'); return; }
      togglePlus();
    }, true);
    document.addEventListener('pointerdown', e => {
      const p = $('xc1170Plus');
      if (!p || !p.classList.contains('open')) return;
      if (p.contains(e.target) || (e.target.closest && e.target.closest('#btnAttachToggle'))) return;
      closePlus();
    }, true);
  }

  /* ---------- 六页浮层外壳 ---------- */
  let navStack = [], renderToken = 0;
  function ensureRoot() {
    let root = $('xc1170Root');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'xc1170Root';
    root.innerHTML = '<div class="xc1170-mask"></div><div id="xc1170Stage"></div>';
    document.body.appendChild(root);
    root.querySelector('.xc1170-mask').addEventListener('click', () => close());
    return root;
  }
  function stage(html, sheet) {
    const root = ensureRoot();
    root.classList.add('open');
    $('xc1170Stage').innerHTML = '<div class="' + (sheet ? 'xc1170-sheet' : 'xc1170-page') + '">' + html + '</div>';
    const pg = $('xc1170Stage').firstElementChild;
    if (pg) pg.scrollTop = 0;
    return pg;
  }
  function headHtml(title, sub) {
    return '<div class="xc1170-head"><button type="button" class="xc1170-back" data-xc-back aria-label="返回">‹</button>' +
      '<div class="xc1170-title">' + esc(title) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div></div>';
  }
  function bindBack(pg) {
    const b = pg && pg.querySelector('[data-xc-back]');
    if (b) b.addEventListener('click', () => back());
  }
  function emptyHtml(title, msg, retryAttr) {
    return '<div class="xc1170-empty"><div class="big">' + esc(title) + '</div>' + esc(msg || '') +
      (retryAttr ? '<div style="margin-top:16px"><button type="button" class="xc1170-btn" ' + retryAttr + '>重试</button></div>' : '') + '</div>';
  }
  function close() {
    const root = $('xc1170Root');
    if (root) root.classList.remove('open');
    navStack = [];
    emit('close', {});
  }
  function back() {
    navStack.pop();
    const prev = navStack[navStack.length - 1];
    if (!prev) { close(); return; }
    navStack.pop();
    open(prev.page, prev.opts);
  }

  /* ---------- 2. 礼物商城 ----------
     接口：GET /api/f7/gift-effects（特效礼物，SVIP 免费 final_cents=0）
           GET /api/shop/items?category=vipday（VIP/SVIP 一日卡，final_cents 含会员折扣）
           GET /api/dressup/items[?category=bubble]（装扮/气泡，effective_price）
           GET /api/wallet/me（余额）；购买 POST /api/shop/buy、/api/dressup/buy、
           送特效 POST /api/f7/gift-effects/send（pay_password） */
  const SHOP_CATS = [
    { k: 'hot', label: '热门' }, { k: 'vip', label: 'VIP' }, { k: 'svip', label: 'SVIP' },
    { k: 'fx', label: '特效' }, { k: 'dress', label: '装扮' }, { k: 'bubble', label: '气泡' },
  ];
  const shopS = { cat: 'hot', items: [], balance: null, svip: false, err: '' };
  function normFx(e) {
    return { kind: 'fx', id: e.id, name: e.name, sub: e.blessing || '', price: e.price_cents, final: e.final_cents,
      rarity: rarityOf(e.price_cents), icon: '✦', act: '送出' };
  }
  function normShop(i) {
    return { kind: 'shop', id: i.id, name: i.name, sub: i.desc || i.categoryName || '', price: i.price_cents,
      final: i.final_cents, rarity: rarityOf(i.price_cents, i.rarity), icon: i.icon || '◆', image: i.img || '',
      act: i.owned ? '再买' : '购买' };
  }
  function normDress(i) {
    return { kind: 'dress', id: i.id, name: i.name, sub: (i.category_name || '') + (i.style_name ? ' · ' + i.style_name : ''),
      price: i.price, final: i.effective_price, rarity: rarityOf(i.price), image: i.image || '',
      owned: !!i.owned, equipped: !!i.equipped,
      act: i.equipped ? '已装备' : i.owned ? '装备' : (i.effective_price === 0 ? '免费领' : '购买') };
  }
  async function loadShopCat() {
    shopS.err = ''; shopS.items = [];
    const walletP = apiCall('/api/wallet/me').then(w => { shopS.balance = w.balance_cents; })
      .catch(() => { shopS.balance = null; });
    try {
      if (shopS.cat === 'hot') {
        const [fx, dress] = await Promise.all([
          apiCall('/api/f7/gift-effects'),
          apiCall('/api/dressup/items'),
        ]);
        shopS.svip = !!fx.svip_free || !!dress.is_svip;
        shopS.items = (fx.effects || []).map(normFx)
          .concat((dress.items || []).slice(0, 14).map(normDress));
      } else if (shopS.cat === 'vip' || shopS.cat === 'svip') {
        const level = shopS.cat === 'vip' ? 1 : 2;
        const [shop, dress] = await Promise.all([
          apiCall('/api/shop/items?category=vipday'),
          shopS.cat === 'svip' ? apiCall('/api/dressup/items') : Promise.resolve(null),
        ]);
        shopS.items = (shop.items || []).filter(i => i.level === level).map(normShop);
        if (dress) {
          shopS.svip = !!dress.is_svip;
          shopS.items = shopS.items.concat((dress.items || [])
            .filter(i => i.svip_free).slice(0, 12).map(normDress));
        }
      } else if (shopS.cat === 'fx') {
        const fx = await apiCall('/api/f7/gift-effects');
        shopS.svip = !!fx.svip_free;
        shopS.items = (fx.effects || []).map(normFx);
      } else if (shopS.cat === 'bubble') {
        const dress = await apiCall('/api/dressup/items?category=bubble');
        shopS.svip = !!dress.is_svip;
        shopS.items = (dress.items || []).map(normDress);
      } else {
        const dress = await apiCall('/api/dressup/items');
        shopS.svip = !!dress.is_svip;
        shopS.items = (dress.items || []).map(normDress);
      }
    } catch (e) {
      shopS.err = (e && e.message) || '加载失败';
      shopS.items = [];
    }
    await walletP;
  }
  function shopCardHtml(it, idx) {
    const free = it.final === 0;
    const thumb = it.image
      ? '<img src="' + esc(it.image) + '" alt="" loading="lazy" onerror="this.style.opacity=.25">'
      : esc(it.icon || '✦');
    return '<div class="xc1170-card r-' + it.rarity.k + '" data-idx="' + idx + '">' +
      '<span class="xc1170-rarity">' + esc(it.rarity.label) + '</span>' +
      '<div class="thumb">' + thumb + '</div>' +
      '<div class="nm">' + esc(it.name) + '</div>' +
      '<div class="sub">' + esc(it.sub) + '</div>' +
      '<div class="row"><span class="xc1170-price' + (free ? ' free' : '') + '">' +
        (free ? '免费' : yuan(it.final)) +
        (!free && it.price > it.final ? '<s>' + yuan(it.price) + '</s>' : '') + '</span>' +
      '<button type="button" class="act' + (it.act === '已装备' ? ' done' : it.act === '装备' ? ' ghost' : '') +
        '" data-act="' + idx + '">' + esc(it.act) + '</button></div></div>';
  }
  function renderGiftShop(pg) {
    const body = pg.querySelector('.xc1170-body');
    const balTxt = shopS.balance == null ? '余额暂不可用' : yuan2(shopS.balance);
    let html = '<div class="xc1170-walletbar"><div class="bal"><small>钱包余额' +
      (shopS.svip ? ' · SVIP 特效/装扮免费' : '') + '</small><b>' + esc(balTxt) + '</b></div>' +
      '<button type="button" class="xc1170-btn ghost" data-recharge>充值</button>' +
      '<button type="button" class="xc1170-btn gold" data-gosvip>SVIP</button></div>';
    html += '<div class="xc1170-tabs">' + SHOP_CATS.map(c =>
      '<button type="button" class="xc1170-tab' + (shopS.cat === c.k ? ' on' : '') + '" data-cat="' + c.k + '">' + c.label + '</button>'
    ).join('') + '</div>';
    if (shopS.err) html += emptyHtml('加载失败', shopS.err + '，请检查网络后重试。', 'data-retry');
    else if (!shopS.items.length) html += emptyHtml('暂无商品', '该分类下还没有上架商品。', 'data-retry');
    else html += '<div class="xc1170-grid2">' + shopS.items.map(shopCardHtml).join('') + '</div>';
    body.innerHTML = html;
    body.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', async () => {
      shopS.cat = b.dataset.cat;
      body.innerHTML = '<div class="xc1170-spin"></div>';
      await loadShopCat(); renderGiftShop(pg);
    }));
    const retry = body.querySelector('[data-retry]');
    if (retry) retry.addEventListener('click', async () => {
      body.innerHTML = '<div class="xc1170-spin"></div>';
      await loadShopCat(); renderGiftShop(pg);
    });
    body.querySelector('[data-recharge]').addEventListener('click', () => {
      close();
      if (!clickEl('btnWallet')) toast2('请到「我 → 钱包」充值');
    });
    body.querySelector('[data-gosvip]').addEventListener('click', () => open('vip'));
    body.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      shopAct(shopS.items[Number(b.dataset.act)], pg);
    }));
    body.querySelectorAll('.xc1170-card').forEach(card => card.addEventListener('click', () => {
      shopAct(shopS.items[Number(card.dataset.idx)], pg);
    }));
  }
  function shopAct(it, pg) {
    if (!it) return;
    const reload = async () => { await loadShopCat(); renderGiftShop(pg); };
    if (it.kind === 'fx') {
      const chat = curChat();
      const toId = chat && chat.kind === 'private' ? chat.id : undefined;
      withPay('送出特效礼物', it.name + (toId ? ' · 送给 ' + (chat.name || '对方') : ' · 送给自己'), it.final, async pw => {
        await apiCall('/api/f7/gift-effects/send', { method: 'POST', body: { effectId: it.id, toId: toId, pay_password: pw } });
        toast2('特效已送出');
        burst();
        await reload();
      });
    } else if (it.kind === 'shop') {
      withPay('购买商品', it.name + ' · ' + yuan(it.final), it.final, async pw => {
        const r = await apiCall('/api/shop/buy', { method: 'POST', body: { itemId: it.id, payPassword: pw } });
        if (r && r.balance_cents != null) shopS.balance = r.balance_cents;
        toast2(r && r.vip_day ? '会员一日卡已生效' : '购买成功，已放入背包');
        await reload();
      });
    } else if (it.equipped) {
      toast2('这件装扮正在装备中');
    } else if (it.owned) {
      apiCall('/api/dressup/equip', { method: 'POST', body: { item_id: it.id } })
        .then(async () => { toast2('已装备'); await reload(); })
        .catch(e => toast2(e.message || '装备失败'));
    } else {
      withPay(it.final === 0 ? '免费领取装扮' : '购买装扮', it.name + (it.final ? ' · ' + yuan(it.final) : ''), it.final, async pw => {
        await apiCall('/api/dressup/buy', { method: 'POST', body: { item_id: it.id, payPassword: pw } });
        await apiCall('/api/dressup/equip', { method: 'POST', body: { item_id: it.id } }).catch(() => {});
        toast2('已领取并装备');
        await reload();
      });
    }
  }
  async function openGiftShop(opts) {
    if (opts && opts.cat && SHOP_CATS.some(c => c.k === opts.cat)) shopS.cat = opts.cat;
    const pg = stage(headHtml('礼物商城', '特效 · 装扮 · 会员卡，SVIP 大量免费') + '<div class="xc1170-body"><div class="xc1170-spin"></div></div>');
    bindBack(pg);
    const token = ++renderToken;
    await loadShopCat();
    if (token !== renderToken) return;
    renderGiftShop(pg);
  }

  /* ---------- 3. 头像装扮中心 ----------
     接口：GET /api/dressup/items?category=pendant|bubble|theme|font|entrance|typing|avatar
           POST /api/dressup/buy、/equip、/unequip（购买服务端验支付密码）
     注：现有品类无独立「光标」，光标页签映射输入状态 typing（对方看到的输入光标文案）。 */
  const DRESS_CATS = [
    { k: 'pendant', label: '头像框' }, { k: 'bubble', label: '气泡' }, { k: 'theme', label: '主题' },
    { k: 'font', label: '字体' }, { k: 'entrance', label: '进场' }, { k: 'typing', label: '光标·输入' },
    { k: 'avatar', label: '头像' },
  ];
  const dressS = { cat: 'pendant', items: [], sel: null, mineOnly: false, svip: false, err: '' };
  async function loadDress() {
    dressS.err = '';
    try {
      const d = await apiCall('/api/dressup/items?category=' + encodeURIComponent(dressS.cat));
      dressS.items = d.items || [];
      dressS.svip = !!d.is_svip;
      dressS.sel = dressS.items.find(i => i.equipped) || dressS.items[0] || null;
    } catch (e) {
      dressS.err = (e && e.message) || '加载失败';
      dressS.items = []; dressS.sel = null;
    }
  }
  function dressPreviewHtml() {
    const it = dressS.sel;
    const m = myMe();
    const frame = it && (dressS.cat === 'pendant') && it.image
      ? '<img class="frame" src="' + esc(it.image) + '" alt="">' : '';
    const avSrc = it && dressS.cat === 'avatar' && it.image ? it.image : myAvatar();
    let extra = '';
    if (it && dressS.cat === 'bubble') {
      const meta = it.meta || {};
      const bg = /^#[0-9a-fA-F]{3,8}$/.test(meta.bg || '') ? meta.bg : '';
      extra = '<div><span class="xc1170-stage pv-bubble" style="' +
        (bg ? 'background:' + bg + ';' : '') + '">这是气泡预览，好看吗？</span></div>';
      extra = extra.replace('xc1170-stage pv-bubble', 'pv-bubble');
    } else if (it && dressS.cat === 'entrance') {
      extra = '<div><span class="pv-enter">' + esc((m && m.username) || '我') + ' 闪亮登场</span></div>';
    } else if (it && dressS.cat === 'font') {
      extra = '<div class="pv-sub" style="font-size:17px;color:#eef0ff;margin-top:10px">字体预览 AaBb 你好小聊</div>';
    } else if (it && dressS.cat === 'typing') {
      const t = (it.meta && it.meta.text) || '对方正在输入…';
      extra = '<div class="pv-sub" style="margin-top:10px">' + esc(t) + '</div>';
    }
    return '<div class="xc1170-stage"><div class="xc1170-halo">' +
      '<img class="av" src="' + esc(avSrc) + '" alt="">' + frame + '</div>' +
      '<div class="pv-name">' + esc(it ? it.name : '暂无装扮') + '</div>' +
      '<div class="pv-sub">' + (it
        ? esc((it.category_name || '') + (it.style_name ? ' · ' + it.style_name : '') +
            (it.equipped ? ' · 装备中' : it.owned ? ' · 已拥有' : it.effective_price === 0 ? ' · 免费领取' : ' · ' + yuan(it.price)))
        : '该分类暂无上架装扮') + '</div>' + extra + '</div>';
  }
  function renderDress(pg) {
    const body = pg.querySelector('.xc1170-body');
    const list = dressS.mineOnly ? dressS.items.filter(i => i.owned) : dressS.items;
    let html = dressPreviewHtml();
    html += '<div class="xc1170-tabs">' + DRESS_CATS.map(c =>
      '<button type="button" class="xc1170-tab' + (dressS.cat === c.k ? ' on' : '') + '" data-cat="' + c.k + '">' + c.label + '</button>'
    ).join('') +
      '<button type="button" class="xc1170-tab' + (dressS.mineOnly ? ' on' : '') + '" data-mine="1">我的已拥有</button></div>';
    if (dressS.err) html += emptyHtml('加载失败', dressS.err + '，请检查网络后重试。', 'data-retry');
    else if (!list.length) html += emptyHtml(dressS.mineOnly ? '还没有已拥有的装扮' : '暂无装扮',
      dressS.mineOnly ? '关掉「我的已拥有」看看商城里的款式。' : '该分类暂无上架装扮。', 'data-retry');
    else html += '<div class="xc1170-grid2">' + list.map(it => {
      const n = normDress(it);
      const idx = dressS.items.indexOf(it);
      const thumb = dressS.cat === 'pendant'
        ? '<img class="av" src="' + esc(myAvatar()) + '" alt="">' +
          (it.image ? '<img class="frame" src="' + esc(it.image) + '" alt="" loading="lazy">' : '')
        : it.image ? '<img src="' + esc(it.image) + '" alt="" loading="lazy" onerror="this.style.opacity=.25">' : '✦';
      return '<div class="xc1170-card r-' + n.rarity.k + (dressS.sel && dressS.sel.id === it.id ? ' sel' : '') + '" data-idx="' + idx + '">' +
        '<span class="xc1170-rarity">' + esc(n.rarity.label) + '</span>' +
        '<div class="thumb">' + thumb + '</div>' +
        '<div class="nm">' + esc(it.name) + '</div><div class="sub">' + esc(n.sub) + '</div>' +
        '<div class="row"><span class="xc1170-price' + (n.final === 0 ? ' free' : '') + '">' +
          (it.owned ? '已拥有' : n.final === 0 ? '免费' : yuan(n.final)) + '</span>' +
        '<button type="button" class="act' + (it.equipped ? ' done' : it.owned ? ' ghost' : '') + '" data-act="' + idx + '">' +
          esc(it.equipped ? '卸下' : n.act) + '</button></div></div>';
    }).join('') + '</div>';
    body.innerHTML = html;
    body.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', async () => {
      dressS.cat = b.dataset.cat;
      body.innerHTML = '<div class="xc1170-spin"></div>';
      await loadDress(); renderDress(pg);
    }));
    const mineBtn = body.querySelector('[data-mine]');
    if (mineBtn) mineBtn.addEventListener('click', () => { dressS.mineOnly = !dressS.mineOnly; renderDress(pg); });
    const retry = body.querySelector('[data-retry]');
    if (retry) retry.addEventListener('click', async () => {
      body.innerHTML = '<div class="xc1170-spin"></div>';
      await loadDress(); renderDress(pg);
    });
    body.querySelectorAll('.xc1170-card').forEach(card => card.addEventListener('click', () => {
      dressS.sel = dressS.items[Number(card.dataset.idx)] || null;
      renderDress(pg);
    }));
    body.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      dressAct(dressS.items[Number(b.dataset.act)], pg);
    }));
  }
  function dressAct(it, pg) {
    if (!it) return;
    dressS.sel = it;
    const reload = async () => { await loadDress(); renderDress(pg); };
    if (it.equipped) {
      apiCall('/api/dressup/unequip', { method: 'POST', body: { item_id: it.id } })
        .then(async () => { toast2('已卸下'); await reload(); })
        .catch(e => toast2(e.message || '卸下失败'));
    } else if (it.owned) {
      apiCall('/api/dressup/equip', { method: 'POST', body: { item_id: it.id } })
        .then(async () => { toast2('已装备'); await reload(); })
        .catch(e => toast2(e.message || '装备失败'));
    } else {
      withPay(it.effective_price === 0 ? '免费领取装扮' : '购买装扮',
        it.name + (it.effective_price ? ' · ' + yuan(it.effective_price) : ''), it.effective_price, async pw => {
          await apiCall('/api/dressup/buy', { method: 'POST', body: { item_id: it.id, payPassword: pw } });
          await apiCall('/api/dressup/equip', { method: 'POST', body: { item_id: it.id } }).catch(() => {});
          toast2('已领取并装备');
          await reload();
        });
    }
  }
  async function openDressup(opts) {
    /* 装扮双实现合并：统一进 dressup-mall（openDress30，品类/我的装扮/搭配/DIY 全在那）；
       本页旧实现仅作 dressup-mall 未加载时的兜底，不再作为独立入口出现。 */
    if (typeof window.openDress30 === 'function' && !(opts && opts.legacy)) {
      close();
      return window.openDress30(opts && opts.cat === 'mine' ? 'mine' : undefined);
    }
    if (opts && opts.cat && DRESS_CATS.some(c => c.k === opts.cat)) dressS.cat = opts.cat;
    const pg = stage(headHtml('头像装扮中心', '头像框 · 气泡 · 主题 · 字体 · 进场 · 光标') +
      '<div class="xc1170-body"><div class="xc1170-spin"></div></div>');
    bindBack(pg);
    const token = ++renderToken;
    await loadDress();
    if (token !== renderToken) return;
    renderDress(pg);
  }

  /* ---------- 4. VIP / SVIP 权益中心 ----------
     接口：GET /api/membership/plans（plans/vip/balance_cents/autoRenew/growth）
           POST /api/membership/buy {level,months,payPassword,autoRenew}
           POST /api/membership/auto-renew {level,months}（开启验密，level=0 关闭）
           POST /api/membership/gift {to,level,months,payPassword}（赠送好友） */
  const BENEFITS = [
    { ic: 'crown', label: '专属标识', lv: 1 }, { ic: 'bolt', label: '成长加速', lv: 1 },
    { ic: 'image', label: '原画质', lv: 1 }, { ic: 'users', label: '好友扩容', lv: 1 },
    { ic: 'chat', label: '大群扩容', lv: 1 }, { ic: 'gift', label: '商城折扣', lv: 1 },
    { ic: 'sparkles', label: '入场特效', lv: 2 }, { ic: 'eye', label: '隐身访问', lv: 2 },
    { ic: 'shield', label: '撤回24小时', lv: 2 }, { ic: 'ai', label: 'AI助手', lv: 2 },
    { ic: 'image', label: '主页封面', lv: 2 }, { ic: 'crown', label: '炫彩昵称', lv: 2 },
  ];
  /* 权益对比读后台配置接口真生效：/api/membership/plans 只下发 plans{level:{name,months{月:分}}}/
     vip/growth/balance/autoRenew，无 benefits/compare 字段（缺字段见交付报告）。
     故价格类行全部由 plans 现算（后台改价即变）；折扣行读 /api/shop/items 的 discount
     （当前用户实际折扣）并按等级标注；其余权益行若接口将来下发 d.benefits/d.compare
     （[{label,vip,svip}]）优先用接口值，未下发时用下方与服务端实现一致的固定权益说明。 */
  const COMPARE_FALLBACK = [
    ['昵称标识', '红名', '炫彩渐变名'], ['成长加速', '×2', '×3'],
    ['好友上限', '1000', '不限'], ['建群 / 大群', '20 群 · 500 人', '不限'],
    ['撤回时限', '常规', '24 小时'],
    ['特效礼物 / 装扮', '付费', '大量免费'], ['AI 助手', '—', '专属可用'],
    ['隐身访问', '—', '支持'], ['主页封面', '—', '支持'],
  ];
  function compareRows(d) {
    const apiRows = (d && (d.compare || d.benefits));
    if (Array.isArray(apiRows) && apiRows.length) {
      return apiRows.map(r => Array.isArray(r) ? r : [r.label || r.name || '', r.vip == null ? '—' : r.vip, r.svip == null ? '—' : r.svip]);
    }
    const plans = (d && d.plans) || {};
    const priceRow = (label, mo) => {
      const v = plans[1] && plans[1].months && plans[1].months[mo];
      const sv = plans[2] && plans[2].months && plans[2].months[mo];
      if (v == null && sv == null) return null;
      const cell = p => p == null ? '—' : yuan(p) + (mo > 1 ? '（' + yuan(Math.round(p / mo)) + '/月）' : '');
      return [label, cell(v), cell(sv)];
    };
    const disc = vipS.shopDiscount;
    const discTxt = lv => {
      /* shop discount 是当前用户折扣：只在与该等级一致时标「当前生效」，避免误导 */
      const base = lv >= 2 ? '8 折' : '9 折';
      const curLv = d && d.vip ? d.vip.level : 0;
      return disc != null && curLv === lv ? base + ' · 当前生效' : base;
    };
    return [
      priceRow('开通价格 · 1 个月', 1), priceRow('开通价格 · 12 个月', 12),
      ['商城折扣', discTxt(1), discTxt(2)],
      ...COMPARE_FALLBACK,
    ].filter(Boolean);
  }
  const vipS = { data: null, level: 1, months: 1, err: '', shopDiscount: null };
  function renderVip(pg) {
    const body = pg.querySelector('.xc1170-body');
    if (vipS.err) {
      body.innerHTML = emptyHtml('加载失败', vipS.err + '，请检查网络后重试。', 'data-retry');
      body.querySelector('[data-retry]').addEventListener('click', () => openVip());
      return;
    }
    const d = vipS.data;
    const m = myMe() || {};
    const curLv = d.vip ? d.vip.level : 0;
    const curName = curLv >= 2 ? 'SVIP' : curLv >= 1 ? 'VIP' : '普通用户';
    const plans = (d.plans && d.plans[vipS.level] && d.plans[vipS.level].months) || {};
    const price = plans[vipS.months] || 0;
    const isRenew = curLv >= vipS.level && d.vip.until > Date.now();
    let html = '<div class="xc1170-member-card' + (curLv >= 2 ? ' svip' : '') + '"><div class="mc-top">' +
      '<img class="av" src="' + esc(myAvatar()) + '" alt="">' +
      '<div><div class="mc-name">' + esc(m.username || '我') + '</div>' +
      '<div class="mc-sub">' + curName +
        (d.vip && d.vip.until ? ' · 到期 ' + new Date(d.vip.until).toLocaleDateString('zh-CN') : ' · 尚未开通') +
        '<br>成长值 ' + ((d.growth && d.growth.value) || 0) + ' · 余额 ' + yuan2(d.balance_cents) + '</div></div>' +
      '<div class="mc-level">' + (curLv >= 2 ? 'SVIP' : curLv >= 1 ? 'VIP' : 'VIP') + '</div></div></div>';
    html += '<div class="xc1170-seg">' +
      '<button type="button" data-lv="1" class="' + (vipS.level === 1 ? 'on' : '') + '">VIP 会员</button>' +
      '<button type="button" data-lv="2" class="svip' + (vipS.level === 2 ? ' on' : '') + '">SVIP 超级会员</button></div>';
    html += '<div class="xc1170-plans">' + Object.entries(plans).map(([mo, p]) =>
      '<div class="xc1170-plan' + (Number(mo) === vipS.months ? ' on' : '') + '" data-mo="' + mo + '">' +
      '<div class="m">' + mo + ' 个月' + (Number(mo) === 12 ? ' · 包年' : '') + '</div>' +
      '<div class="p">' + yuan(p) + '</div><div class="pm">' + yuan(Math.round(p / Number(mo))) + '/月</div></div>'
    ).join('') + '</div>';
    html += '<div class="xc1170-switch-row"><div>自动续费<small>到期前自动扣钱包余额续上，可随时关闭' +
      (d.autoRenew && d.autoRenew.level ? ' · 当前已开启' : '') + '</small></div>' +
      '<label class="xc1170-ios-sw"><input type="checkbox" data-autorenew' +
      (d.autoRenew && d.autoRenew.level ? ' checked' : '') + '><i></i></label></div>';
    html += '<div class="xc1170-cta-row"><button type="button" class="xc1170-btn' + (vipS.level === 2 ? ' gold' : '') +
      '" data-buy>' + (isRenew ? '立即续费' : '立即开通') + ' · ' + yuan(price) + '</button>' +
      (typeof window.uiPickFriend === 'function'
        ? '<button type="button" class="xc1170-btn ghost" data-giftfriend>赠送好友</button>' : '') + '</div>';
    if (!d.walletUnlocked) html += '<div class="xc1170-ai-status" style="margin-top:10px">你的钱包已被管理员禁用，暂时无法购买会员。</div>';
    /* 会员三套合并：SVIP 专属开关/月度礼包（features14）与兑换邀请码（app 旧会员页）收进本页子入口，不再各占一个一级入口 */
    html += '<div class="xc1170-cta-row" style="margin-top:10px">' +
      '<button type="button" class="xc1170-btn ghost" data-svip-center>SVIP 专属中心</button>' +
      '<button type="button" class="xc1170-btn ghost" data-redeem>兑换邀请码</button></div>';
    html += '<div class="xc1170-sec-t">' + (vipS.level === 2 ? 'SVIP' : 'VIP') + ' 权益</div>' +
      '<div class="xc1170-benefits">' + BENEFITS.map(b =>
        '<div class="xc1170-benefit' + (b.lv > vipS.level ? ' locked' : '') + '"><span class="ic">' +
        ICONS[b.ic] + '</span><span>' + b.label + (b.lv > vipS.level ? '<br>SVIP 专属' : '') + '</span></div>'
      ).join('') + '</div>';
    html += '<div class="xc1170-sec-t">VIP / SVIP 对比</div><table class="xc1170-compare">' +
      '<tr><th>权益</th><th>VIP</th><th>SVIP</th></tr>' +
      compareRows(d).map(r => '<tr><td>' + esc(r[0]) + '</td><td class="' + (r[1] === '—' ? 'no' : '') + '">' + esc(r[1]) +
        '</td><td class="' + (r[2] === '—' ? 'no' : 'yes') + '">' + esc(r[2]) + '</td></tr>').join('') + '</table>';
    body.innerHTML = html;
    body.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => {
      vipS.level = Number(b.dataset.lv); renderVip(pg);
    }));
    body.querySelectorAll('[data-mo]').forEach(el => el.addEventListener('click', () => {
      vipS.months = Number(el.dataset.mo); renderVip(pg);
    }));
    const autoSw = body.querySelector('[data-autorenew]');
    if (autoSw) autoSw.addEventListener('change', () => {
      if (!autoSw.checked) {
        apiCall('/api/membership/auto-renew', { method: 'POST', body: { level: 0, months: 0 } })
          .then(() => { toast2('自动续费已关闭'); if (vipS.data) vipS.data.autoRenew = { level: 0, months: 0 }; })
          .catch(e => { autoSw.checked = true; toast2(e.message || '关闭失败'); });
      } else {
        withPay('开启自动续费', (vipS.level === 2 ? 'SVIP' : 'VIP') + ' · ' + vipS.months + ' 个月/期', price, async pw => {
          await apiCall('/api/membership/auto-renew', { method: 'POST', body: { level: vipS.level, months: vipS.months, payPassword: pw } });
          toast2('自动续费已开启');
          if (vipS.data) vipS.data.autoRenew = { level: vipS.level, months: vipS.months };
        });
        /* 支付盘取消时开关状态以服务端为准，下次进页刷新；此处先回弹防误导 */
        setTimeout(() => { if (!(vipS.data.autoRenew && vipS.data.autoRenew.level)) autoSw.checked = false; }, 400);
      }
    });
    body.querySelector('[data-buy]').addEventListener('click', () => {
      if (!d.walletUnlocked) { toast2('你的钱包已被管理员禁用，无法购买'); return; }
      withPay((isRenew ? '续费' : '开通') + (vipS.level === 2 ? ' SVIP' : ' VIP'),
        vipS.months + ' 个月 · ' + yuan(price), price, async pw => {
        const r = await apiCall('/api/membership/buy', { method: 'POST', body: {
          level: vipS.level, months: vipS.months, payPassword: pw,
          autoRenew: !!(autoSw && autoSw.checked),
        } });
        toast2('开通成功，有效期到 ' + new Date(r.until).toLocaleDateString('zh-CN'));
        burst();
        emit('vip-bought', { level: vipS.level, until: r.until });
        await openVip();
      });
    });
    const svipBtn = body.querySelector('[data-svip-center]');
    if (svipBtn) svipBtn.addEventListener('click', () => {
      if (typeof window.openSvipF14 === 'function') window.openSvipF14();
      else toast2('SVIP 专属中心加载中，稍后再试');
    });
    const redeemBtn = body.querySelector('[data-redeem]');
    if (redeemBtn) redeemBtn.addEventListener('click', () => {
      close();
      if (typeof window.switchNav === 'function') window.switchNav('redeem');
    });
    const giftBtn = body.querySelector('[data-giftfriend]');
    if (giftBtn) giftBtn.addEventListener('click', async () => {
      const fid = await window.uiPickFriend('赠送给哪位好友？').catch(() => null);
      if (!fid) return;
      withPay('赠送会员卡', (vipS.level === 2 ? 'SVIP' : 'VIP') + ' · ' + vipS.months + ' 个月 · ' + yuan(price), price, async pw => {
        await apiCall('/api/membership/gift', { method: 'POST', body: { to: Number(fid), level: vipS.level, months: vipS.months, payPassword: pw } });
        toast2('会员卡已发送到你们的聊天里');
        close();
      });
    });
  }
  async function openVip() {
    const pg = stage(headHtml('VIP / SVIP 权益中心', '钱包余额开通 · 云端结算 · 支付密码确认') +
      '<div class="xc1170-body"><div class="xc1170-spin"></div></div>');
    bindBack(pg);
    const token = ++renderToken;
    vipS.err = '';
    try {
      vipS.data = await apiCall('/api/membership/plans');
      /* 商城折扣真值：/api/shop/items 下发当前用户 discount（0.9/0.8/1），失败不挡会员页 */
      apiCall('/api/shop/items?category=vipday').then(sd => {
        vipS.shopDiscount = sd && sd.discount != null ? Number(sd.discount) : null;
        if (vipS.data && token === renderToken) renderVip(pg);
      }).catch(() => {});
      if (vipS.data.vip && vipS.data.vip.level >= 2) vipS.level = 2;
    } catch (e) {
      vipS.err = (e && e.message) || '加载失败';
      vipS.data = null;
    }
    if (token !== renderToken) return;
    renderVip(pg);
  }

  /* ---------- 5. 聊天礼物发送面板 ----------
     接口：GET /api/f7/gift-effects；POST /api/f7/gift-effects/send {effectId,toId,pay_password}
     （SVIP final_cents=0 免费；无私聊对象时送给自己，服务端同口径） */
  const giftS = { effects: [], sel: null, svip: false, err: '', toId: 0, toName: '' };
  function burst() {
    const box = document.createElement('div');
    box.className = 'xc1170-particles';
    const colors = ['#a78bfa', '#38bdf8', '#e879f9', '#f5c542', '#4ade80', '#fb7185'];
    for (let i = 0; i < 42; i++) {
      const p = document.createElement('i');
      p.style.left = (38 + Math.random() * 24) + '%';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', (Math.random() * 340 - 170) + 'px');
      p.style.setProperty('--dy', (-(140 + Math.random() * 320)) + 'px');
      p.style.animationDelay = (Math.random() * 0.18) + 's';
      box.appendChild(p);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 1900);
  }
  function renderGiftSend(pg) {
    const body = pg.querySelector('.xc1170-body');
    if (giftS.err) {
      body.innerHTML = emptyHtml('礼物加载失败', giftS.err + '，请检查网络后重试。', 'data-retry');
      body.querySelector('[data-retry]').addEventListener('click', () => openGiftSend({ toId: giftS.toId, toName: giftS.toName }));
      return;
    }
    if (!giftS.effects.length) {
      body.innerHTML = emptyHtml('暂无礼物', '后台还没有上架特效礼物。', 'data-retry');
      body.querySelector('[data-retry]').addEventListener('click', () => openGiftSend({ toId: giftS.toId, toName: giftS.toName }));
      return;
    }
    const sel = giftS.sel;
    let html = '<div class="xc1170-ai-status">送给 <b>' + esc(giftS.toName || '自己') + '</b>' +
      (giftS.svip ? ' · SVIP 免费送' : '') + '</div>';
    html += '<div class="xc1170-hrow">' + giftS.effects.map(e => {
      const r = rarityOf(e.price_cents);
      return '<button type="button" class="xc1170-gift-chip r-' + r.k + (sel && sel.id === e.id ? ' sel' : '') +
        '" data-id="' + e.id + '"><span class="gi">✦</span><div class="gn">' + esc(e.name) + '</div>' +
        '<div class="gp' + (e.final_cents === 0 ? ' free' : '') + '">' +
        (e.final_cents === 0 ? '免费' : yuan(e.final_cents)) + '</div></button>';
    }).join('') + '</div>';
    if (sel) html += '<div class="xc1170-blessing">' + esc(sel.blessing || sel.name) + '</div>';
    html += '<div class="xc1170-cta-row"><button type="button" class="xc1170-btn" data-send' +
      (sel ? '' : ' disabled') + '>发送礼物' + (sel && sel.final_cents ? ' · ' + yuan(sel.final_cents) : '') + '</button>' +
      '<button type="button" class="xc1170-btn ghost" data-mall>礼物商城</button></div>';
    body.innerHTML = html;
    body.querySelectorAll('.xc1170-gift-chip').forEach(chip => chip.addEventListener('click', () => {
      giftS.sel = giftS.effects.find(e => e.id === Number(chip.dataset.id)) || null;
      renderGiftSend(pg);
    }));
    body.querySelector('[data-mall]').addEventListener('click', () => open('gift-shop', { cat: 'fx' }));
    const sendBtn = body.querySelector('[data-send]');
    if (sendBtn) sendBtn.addEventListener('click', () => {
      const e = giftS.sel;
      if (!e) return;
      withPay('发送礼物', e.name + ' · 送给 ' + (giftS.toName || '自己'), e.final_cents, async pw => {
        await apiCall('/api/f7/gift-effects/send', { method: 'POST', body: {
          effectId: e.id, toId: giftS.toId || undefined, pay_password: pw,
        } });
        burst();
        toast2('礼物已送出');
        emit('gift-sent', { effectId: e.id, toId: giftS.toId || null });
        setTimeout(() => close(), 850);
      });
    });
  }
  async function openGiftSend(opts) {
    opts = opts || {};
    const chat = curChat();
    giftS.toId = Number(opts.toId || (chat && chat.kind === 'private' ? chat.id : 0)) || 0;
    giftS.toName = opts.toName || (giftS.toId && chat ? (chat.name || '对方') : '');
    const pg = stage(headHtml('发送礼物', giftS.toId ? '送给 ' + giftS.toName : '送给自己') +
      '<div class="xc1170-body"><div class="xc1170-spin"></div></div>', true);
    bindBack(pg);
    const token = ++renderToken;
    giftS.err = '';
    try {
      const d = await apiCall('/api/f7/gift-effects');
      giftS.effects = d.effects || [];
      giftS.svip = !!d.svip_free;
      giftS.sel = giftS.effects[0] || null;
    } catch (e) {
      giftS.err = (e && e.message) || '加载失败';
      giftS.effects = []; giftS.sel = null;
    }
    if (token !== renderToken) return;
    renderGiftSend(pg);
  }

  /* ---------- 6. AI 助手面板 ----------
     接口：GET /api/ai/status；POST /api/ai/tool {tool:summarize|translate,text}
           POST /api/ai/friend/send {content,stream:false}
           GET /api/ai/profile、POST /api/ai/profile/regen、PUT /api/ai/prefs
           审核/推荐走 POST /api/ai/chat {feature:'chat',stream:false,messages,system}
           （无独立审核接口，AI 文本审核为建议口径，结果明示） */
  const AI_MODES = [
    { k: 'summarize', label: '总结', sub: '聊天记录提炼', ic: 'summary' },
    { k: 'translate', label: '翻译', sub: '中英互译', ic: 'translate' },
    { k: 'chat', label: '聊天', sub: 'AI 伙伴对话', ic: 'chat' },
    { k: 'tags', label: '聊天标签', sub: '偏好画像', ic: 'tag' },
    { k: 'audit', label: '内容审核', sub: '文本风险建议', ic: 'shield' },
    { k: 'recommend', label: '智能推荐', sub: '按兴趣推荐', ic: 'recommend' },
  ];
  const aiS = { mode: 'summarize', status: null, out: '', busy: false, profile: null };
  function recentChatText() {
    const rows = document.querySelectorAll('#msgList .msg-row .bubble');
    const texts = [];
    rows.forEach(b => { const t = (b.textContent || '').trim(); if (t) texts.push(t); });
    return texts.slice(-30).join('\n').slice(0, 3500);
  }
  function aiStatusHtml() {
    const s = aiS.status;
    if (!s) return '<div class="xc1170-ai-status">AI 状态加载中…</div>';
    if (!s.configured) return '<div class="xc1170-ai-status">AI 服务尚未配置（管理员需在后台配置模型）。' +
      '下方功能会如实返回服务端提示。</div>';
    return '<div class="xc1170-ai-status">AI <b>' + (s.eligible ? '可用' : 'SVIP 专属') + '</b>' +
      (s.quota ? ' · 今日额度 ' + (s.used || 0) + '/' + s.quota : '') +
      (s.eligible ? '' : ' · <a href="#" data-govip style="color:#f5c542">开通 SVIP</a>') + '</div>';
  }
  function renderAi(pg) {
    const body = pg.querySelector('.xc1170-body');
    const mode = aiS.mode;
    let html = aiStatusHtml();
    html += '<div class="xc1170-ai-grid">' + AI_MODES.map(mo =>
      '<button type="button" class="xc1170-ai-entry' + (mode === mo.k ? ' on' : '') + '" data-mode="' + mo.k + '">' +
      '<span class="ic">' + ICONS[mo.ic] + '</span><b>' + mo.label + '</b><span>' + mo.sub + '</span></button>'
    ).join('') + '</div>';
    if (mode === 'tags') {
      const p = aiS.profile;
      html += '<div class="xc1170-switch-row"><div>允许 AI 生成偏好标签<small>只用于贴合推荐，可随时关闭并清除</small></div>' +
        '<label class="xc1170-ios-sw"><input type="checkbox" data-optin' + (p && p.optin ? ' checked' : '') + '><i></i></label></div>';
      if (!p) html += '<div class="xc1170-spin"></div>';
      else if (p.empty || !(p.tags || []).length) {
        html += emptyHtml('暂无聊天标签', p.optin ? '数据较少，多聊聊再点重新生成。' : '开启上方开关后，AI 会根据你的偏好生成标签。');
      } else {
        html += '<div class="xc1170-tagchips">' + p.tags.map(t =>
          '<span class="xc1170-tagchip">' + esc(t.tag) + '<small>' + esc(t.category || '') + '</small></span>'
        ).join('') + '</div>';
        if (p.summary) html += '<div class="xc1170-blessing">' + esc(p.summary) + '</div>';
      }
      html += '<div class="xc1170-ai-actions"><button type="button" class="xc1170-btn" data-regen>重新生成标签</button>' +
        '<button type="button" class="xc1170-btn ghost" data-clear>清除标签</button></div>';
    } else {
      const placeholders = {
        summarize: '粘贴要总结的内容，或点下方按钮带入当前聊天记录',
        translate: '输入要翻译的文字（中文译英文，英文译中文）',
        chat: '和 AI 助手说点什么…',
        audit: '粘贴要审核的文本，AI 给出风险判断与修改建议',
        recommend: '说说你最近感兴趣的（可空，AI 会结合你的标签推荐）',
      };
      html += '<textarea class="xc1170-textarea" data-ai-input placeholder="' + esc(placeholders[mode]) + '"></textarea>';
      html += '<div class="xc1170-ai-actions"><button type="button" class="xc1170-btn" data-run' +
        (aiS.busy ? ' disabled' : '') + '>' + (aiS.busy ? 'AI 思考中…' : '开始') + '</button>';
      if (mode === 'summarize') html += '<button type="button" class="xc1170-btn ghost" data-fillchat>带入聊天记录</button>';
      if (mode === 'chat' && typeof window.openAiContact36 === 'function') {
        html += '<button type="button" class="xc1170-btn ghost" data-fullchat>打开完整 AI 对话</button>';
      }
      html += '</div>';
      if (aiS.out) {
        html += '<div class="xc1170-ai-out">' + esc(aiS.out) + '</div>' +
          '<div class="xc1170-ai-actions"><button type="button" class="xc1170-btn ghost" data-copy>复制结果</button>' +
          '<button type="button" class="xc1170-btn ghost" data-toinput>填入聊天输入框</button></div>';
      }
    }
    body.innerHTML = html;
    const govip = body.querySelector('[data-govip]');
    if (govip) govip.addEventListener('click', e => { e.preventDefault(); open('vip'); });
    body.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', async () => {
      aiS.mode = b.dataset.mode; aiS.out = '';
      renderAi(pg);
      if (aiS.mode === 'tags') await loadAiProfile(pg);
    }));
    const input = body.querySelector('[data-ai-input]');
    const fill = body.querySelector('[data-fillchat]');
    if (fill) fill.addEventListener('click', () => {
      const t = recentChatText();
      if (!t) { toast2('当前聊天还没有可带入的文字消息'); return; }
      input.value = t; input.focus();
    });
    const full = body.querySelector('[data-fullchat]');
    if (full) full.addEventListener('click', () => { close(); window.openAiContact36('butler'); });
    const run = body.querySelector('[data-run]');
    if (run) run.addEventListener('click', () => runAi(pg, input ? input.value.trim() : ''));
    const copy = body.querySelector('[data-copy]');
    if (copy) copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(aiS.out); toast2('已复制'); }
      catch (e) { toast2('复制失败，请长按结果手动复制'); }
    });
    const toInput = body.querySelector('[data-toinput]');
    if (toInput) toInput.addEventListener('click', () => {
      const mi = $('msgInput');
      if (!mi) { toast2('请先打开一个聊天'); return; }
      mi.value = aiS.out;
      mi.dispatchEvent(new Event('input', { bubbles: true }));
      close(); mi.focus();
    });
    const optin = body.querySelector('[data-optin]');
    if (optin) optin.addEventListener('change', async () => {
      try {
        await apiCall('/api/ai/prefs', { method: 'PUT', body: { ai_profile_optin: optin.checked } });
        toast2(optin.checked ? '已开启偏好标签' : '已关闭偏好标签');
        await loadAiProfile(pg);
      } catch (e) { optin.checked = !optin.checked; toast2(e.message || '设置失败'); }
    });
    const regen = body.querySelector('[data-regen]');
    if (regen) regen.addEventListener('click', async () => {
      regen.disabled = true; regen.textContent = '生成中…';
      try {
        const r = await apiCall('/api/ai/profile/regen', { method: 'POST', body: {} });
        toast2(r.msg || '标签已更新');
      } catch (e) { toast2(e.message || '生成失败'); }
      await loadAiProfile(pg);
    });
    const clear = body.querySelector('[data-clear]');
    if (clear) clear.addEventListener('click', async () => {
      try {
        await apiCall('/api/ai/profile/clear', { method: 'POST', body: {} });
        toast2('标签已清除');
      } catch (e) { toast2(e.message || '清除失败'); }
      await loadAiProfile(pg);
    });
  }
  async function loadAiProfile(pg) {
    try { aiS.profile = await apiCall('/api/ai/profile'); }
    catch (e) { aiS.profile = { optin: false, tags: [], empty: true }; toast2(e.message || '标签加载失败'); }
    if (aiS.mode === 'tags') renderAi(pg);
  }
  async function runAi(pg, text) {
    if (aiS.busy) return;
    if (!text && aiS.mode !== 'recommend') { toast2('先输入内容'); return; }
    aiS.busy = true; aiS.out = '';
    renderAi(pg);
    try {
      let out = '';
      if (aiS.mode === 'summarize' || aiS.mode === 'translate') {
        const r = await apiCall('/api/ai/tool', { method: 'POST', body: { tool: aiS.mode, text: text } });
        out = r.text || '';
      } else if (aiS.mode === 'chat') {
        const r = await apiCall('/api/ai/friend/send', { method: 'POST', body: { content: text, stream: false } });
        out = r.text || '';
      } else if (aiS.mode === 'audit') {
        const r = await apiCall('/api/ai/chat', { method: 'POST', body: {
          feature: 'chat', stream: false,
          system: '你是内容审核助手。判断用户文本是否存在违规风险（违法、色情、辱骂、诈骗、广告引流等），' +
            '输出：风险等级（低/中/高）、依据、修改建议。只做建议，不做最终处置。',
          messages: [{ role: 'user', content: text }],
        } });
        out = (r.text || '') + '\n\n（AI 审核建议，仅供参考）';
      } else if (aiS.mode === 'recommend') {
        let tagText = '';
        try {
          const p = aiS.profile || await apiCall('/api/ai/profile');
          aiS.profile = p;
          tagText = (p.tags || []).map(t => t.tag).join('、');
        } catch (e) {}
        const r = await apiCall('/api/ai/chat', { method: 'POST', body: {
          feature: 'chat', stream: false,
          system: '你是小聊站内推荐助手。根据用户兴趣与标签，推荐站内可玩的功能或话题方向，给 5 条简短建议，不要编造不存在的功能。',
          messages: [{ role: 'user', content: '我的兴趣：' + (text || '未填写') + (tagText ? '；我的标签：' + tagText : '') }],
        } });
        out = r.text || '';
      }
      aiS.out = out || 'AI 没有返回内容，请稍后再试。';
    } catch (e) {
      aiS.out = '';
      toast2((e && e.message) || 'AI 请求失败');
      if (e && e.data && e.data.need_svip) aiS.out = '该功能为 SVIP 专属，可在权益中心开通后使用。';
    }
    aiS.busy = false;
    renderAi(pg);
    const input = pg.querySelector('[data-ai-input]');
    if (input && text) input.value = text;
  }
  async function openAi(opts) {
    if (opts && opts.mode && AI_MODES.some(mo => mo.k === opts.mode)) aiS.mode = opts.mode;
    aiS.out = '';
    const pg = stage(headHtml('AI 助手', '总结 · 翻译 · 聊天 · 标签 · 审核 · 推荐') +
      '<div class="xc1170-body"><div class="xc1170-spin"></div></div>', true);
    bindBack(pg);
    const token = ++renderToken;
    try { aiS.status = await apiCall('/api/ai/status'); }
    catch (e) { aiS.status = { configured: false, eligible: false }; }
    if (token !== renderToken) return;
    renderAi(pg);
    if (aiS.mode === 'tags') loadAiProfile(pg);
  }

  /* ---------- 设置入口（注入设置页 + 可手动挂载） ---------- */
  function settingsHtml() {
    return '<div class="xc1170-set-row"><span style="flex:1">高级主题（v1.17 紫蓝玻璃）' +
      '<small style="display:block;opacity:.65;font-size:11.5px;margin-top:2px">关掉即切回旧版聊天界面</small></span>' +
      '<label class="xc1170-ios-sw"><input type="checkbox" class="xc1170-theme-sw"' +
      (isThemeOn() ? ' checked' : '') + '><i></i></label></div>' +
      '<div class="xc1170-set-links">' +
      '<button type="button" data-xc-open="gift-shop">礼物商城</button>' +
      '<button type="button" data-xc-open="dressup">装扮中心</button>' +
      '<button type="button" data-xc-open="vip">会员中心</button>' +
      '<button type="button" data-xc-open="gift-send">送礼物</button>' +
      '<button type="button" data-xc-open="ai">AI助手</button></div>';
  }
  function bindSettingsBox(box) {
    const sw = box.querySelector('.xc1170-theme-sw');
    if (sw) sw.addEventListener('change', () => {
      setTheme(sw.checked);
      toast2(sw.checked ? '高级主题已开启' : '已切回旧版界面');
    });
    box.querySelectorAll('[data-xc-open]').forEach(b =>
      b.addEventListener('click', () => open(b.dataset.xcOpen)));
  }
  function mountSettings(container) {
    if (!container) return null;
    const box = document.createElement('div');
    box.className = 'xc1170-settings-box';
    box.innerHTML = settingsHtml();
    container.appendChild(box);
    bindSettingsBox(box);
    return box;
  }
  function injectSettings() {
    if ($('xc1170SetRow')) return true;
    const anchor = $('setGlass');
    if (!anchor) return false;
    const row = anchor.closest('.wx-row') || anchor.parentNode;
    if (!row || !row.parentNode) return false;
    const box = document.createElement('div');
    box.id = 'xc1170SetRow';
    box.className = 'wx-row set-line';
    box.style.display = 'block';
    box.innerHTML = settingsHtml();
    row.parentNode.insertBefore(box, row.nextSibling);
    bindSettingsBox(box);
    return true;
  }
  function openSettings() {
    if (!injectSettings()) { toast2('设置页未就绪'); return; }
    if (typeof window.switchNav === 'function') { try { window.switchNav('settings'); } catch (e) {} }
    const row = $('xc1170SetRow');
    if (row) setTimeout(() => row.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  }

  /* ---------- 路由 / 初始化 / 导出 ---------- */
  const PAGES = {
    'chat': null, 'gift-shop': openGiftShop, 'gift': openGiftShop, 'mall': openGiftShop,
    'dressup': openDressup, 'avatar': openDressup, 'dress': openDressup,
    'vip': openVip, 'svip': openVip, 'membership': openVip,
    'gift-send': openGiftSend, 'send-gift': openGiftSend,
    'ai': openAi, 'ai-assistant': openAi,
  };
  function open(page, opts) {
    page = String(page || 'gift-shop');
    opts = opts || {};
    if (page === 'chat') {
      setTheme(true);
      close();
      if (typeof window.switchNav === 'function') { try { window.switchNav('chats'); } catch (e) {} }
      updateOrb(true); decorateTicks();
      emit('open', { page: page });
      return Promise.resolve(true);
    }
    const fn = PAGES[page];
    if (!fn) { toast2('页面不存在：' + page); return Promise.resolve(false); }
    navStack.push({ page: page, opts: opts });
    emit('open', { page: page });
    return Promise.resolve(fn(opts)).then(() => true);
  }
  function init() {
    document.documentElement.classList.toggle('xc1170-on', isThemeOn());
    bindPlus();
    watchMsgList();
    ensurePlus();
    ensureOrb();
    decorateTicks();
    updateOrb(true);
    if (!injectSettings()) {
      let tries = 0;
      const t = setInterval(() => { if (injectSettings() || ++tries > 20) clearInterval(t); }, 600);
    }
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const root = $('xc1170Root');
      if (root && root.classList.contains('open')) back();
      else closePlus();
    });
  }
  window.XC1170 = {
    version: '1.17.4', /* (v1.17.4) 与包版本同步 */
    open: open,
    close: close,
    back: back,
    setTheme: setTheme,
    toggleTheme: () => setTheme(!isThemeOn()),
    isThemeOn: isThemeOn,
    openSettings: openSettings,
    mountSettings: mountSettings,
    openPlus: togglePlus,
    closePlus: closePlus,
    pages: ['chat', 'gift-shop', 'dressup', 'vip', 'gift-send', 'ai'],
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
