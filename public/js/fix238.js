/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* fix238 前端体验覆盖层：5.0.236 视觉实测 20 项。只做覆盖/小改，不删功能，
   弹窗当前页立即弹，不用动态执行。MutationObserver 节流且不观察 style 属性防死循环。 */
(function () {
'use strict';
if (window.__xcFix238) return;
window.__xcFix238 = true;

function $(id) { return document.getElementById(id); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function hasToken() { return !!(ls('xc_token') || ls('xc_refresh')); }
function hasHint() { return !!ls('xc_session_hint'); }
function entered() { return !!window.__xcEntered; }
function isShown(el) {
  if (!el || el.classList.contains('hidden')) return false;
  try { return getComputedStyle(el).display !== 'none'; } catch (e) { return true; }
}
function toastMsg(m) { if (typeof window.toast === 'function') window.toast(m); }
var lastUserAt = 0;
function markUserNav(e) {
  var t = e.target;
  if (t && t.closest && t.closest('#wxTabs,#wxRail,[data-wx],.wx-entry,.wx-entry2,.disc-hot-cell1292,.disc-hero-card1307,.guest-card')) {
    lastUserAt = Date.now();
  }
}
document.addEventListener('pointerdown', markUserNav, true);
document.addEventListener('click', markUserNav, true);

/* ---------- 1 首屏：未登录隐藏 app 骨架、落地页优先 ---------- */
var bootPendingUntil = 0;
function bootGuard() {
  var auth = $('authView'), guest = $('guestView'), app = $('appView'), skel = $('xcSkeleton');
  if (entered() || hasToken()) {
    document.documentElement.classList.remove('xc238-boot-pending');
    return;
  }
  if (isShown(auth)) { /* 用户已主动进登录页，不抢 */
    document.documentElement.classList.remove('xc238-boot-pending');
    if (app) app.classList.add('hidden');
    if (skel) skel.classList.add('hidden');
    return;
  }
  if (!hasHint()) {
    document.documentElement.dataset.xcBoot = 'guest';
    document.documentElement.classList.remove('xc238-boot-pending');
    if (app) app.classList.add('hidden');
    if (skel) { skel.classList.add('hidden'); skel.style.display = 'none'; }
    if (guest) guest.classList.remove('hidden');
    return;
  }
  /* 只有会话提示、无令牌：先落地页优先，登录校验通过 enterApp 会自行切回 */
  if (!bootPendingUntil) bootPendingUntil = Date.now() + 8000;
  if (Date.now() < bootPendingUntil && !guestBrowsing) {
    document.documentElement.classList.add('xc238-boot-pending');
    if (guest && !isShown(auth)) guest.classList.remove('hidden');
  } else {
    document.documentElement.classList.remove('xc238-boot-pending');
  }
}

/* ---------- 5 游客底导能逛发现 ---------- */
var guestBrowsing = false;
function isGuestMode() {
  return !entered() && !hasToken() && (isShown($('guestView')) || guestBrowsing);
}
function guestShowLanding() {
  guestBrowsing = false;
  document.body.classList.remove('xc238-guest-browsing');
  var g = $('guestView'), app = $('appView'), a = $('authView');
  if (a) a.classList.add('hidden');
  if (app) app.classList.add('hidden');
  if (g) g.classList.remove('hidden');
  document.documentElement.dataset.xcBoot = 'guest';
  syncChrome();
}
function guestOpenDiscover() {
  guestBrowsing = true;
  document.body.classList.add('xc238-guest-browsing');
  var g = $('guestView'), app = $('appView'), a = $('authView');
  if (a) a.classList.add('hidden');
  if (g) g.classList.add('hidden');
  if (app) app.classList.remove('hidden');
  if (typeof window.switchNav === 'function') window.switchNav('wxdiscover');
  else {
    $$('.page').forEach(function (p) { p.classList.add('hidden'); });
    var d = $('pageWxdiscover'); if (d) d.classList.remove('hidden');
  }
  var page = $('pageWxdiscover'); if (page) page.scrollTop = 0;
  syncChrome();
}
function guestRequireLogin(msg) {
  guestBrowsing = false;
  document.body.classList.remove('xc238-guest-browsing');
  if (typeof window.xcGuestRequireLogin === 'function') {
    window.xcGuestRequireLogin({ type: 'discover', mode: 'login' }, msg || '登录后就能用这一项，登录完自动回到发现页。');
  } else if (typeof window.xcShowAuth === 'function') window.xcShowAuth('login');
  syncChrome();
}
/* 游客点底导：发现可逛，其余先登录（捕获阶段拦，不让原 switchNav 把人带进空页） */
document.addEventListener('click', function (e) {
  var btn = e.target && e.target.closest ? e.target.closest('#wxTabs button[data-wx]') : null;
  if (!btn || entered() || hasToken()) return;
  var nav = btn.dataset.wx;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (nav === 'wxdiscover') { guestOpenDiscover(); return; }
  if (guestBrowsing && nav === 'chats') { guestShowLanding(); return; }
  guestRequireLogin(nav === 'settings' ? '登录后就能看我的钱包、收藏和设置。'
    : nav === 'friends' ? '登录后就能加好友、看通讯录。' : '登录后就能收发消息。');
}, true);

/* ---------- 3 登录页返回按钮 + 打开滚到顶 Logo 可见 ---------- */
var authWasShown = false;
function ensureAuthBack() {
  var auth = $('authView'); if (!auth) return;
  if (!$('xc238AuthBack')) {
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'xc238AuthBack'; b.textContent = '‹';
    b.setAttribute('aria-label', '返回');
    b.onclick = function () {
      if (typeof window.xcShowGuest === 'function' && !hasToken()) { window.xcShowGuest(); guestShowLanding(); }
      else guestShowLanding();
    };
    var shell = auth.querySelector('.auth-shell2') || auth;
    shell.insertBefore(b, shell.firstChild);
  }
  var shown = isShown(auth);
  if (shown && !authWasShown) {
    auth.scrollTop = 0;
    var shell2 = auth.querySelector('.auth-shell2'); if (shell2) shell2.scrollTop = 0;
    var logo = auth.querySelector('.auth-logo166');
    if (logo && logo.scrollIntoView) logo.scrollIntoView({ block: 'start' });
    auth.scrollTop = 0; if (shell2) shell2.scrollTop = 0;
  }
  authWasShown = shown;
}

/* ---------- 4 空表单先报账号为空（拦截校验顺序） ---------- */
function authEmptyCheck(targetId) {
  var emailHost = $('xc163Host');
  var emailMode = emailHost && isShown(emailHost) && $('xc163Email') &&
    ($('xc166TabEmail') && $('xc166TabEmail').classList.contains('on'));
  if (targetId === 'xc163Go' || targetId === 'xc163Send' || (emailMode && targetId === 'authSubmit')) {
    var em = $('xc163Email');
    if (em && !em.value.trim()) {
      var m = $('xc163Msg'); if (m) m.textContent = '邮箱不能为空';
      toastMsg('邮箱不能为空'); em.focus(); return true;
    }
    if (targetId === 'xc163Go') {
      var pw = $('xc163Pw') || $('xc163RegPw');
      var codes = $$('.xc163-codes input').map(function (i) { return i.value; }).join('');
      if (pw && isShown(pw) && !pw.value) { toastMsg('请输入密码'); pw.focus(); return true; }
      if (!pw && codes.length < 6) { toastMsg('请输入完整的 6 位验证码'); return true; }
    }
    return false;
  }
  var acc = $('authAccount'), pwd = $('authPassword');
  if (acc && !acc.value.trim()) {
    var msg = $('authMsg'); if (msg) msg.textContent = '账号不能为空';
    toastMsg('账号不能为空'); acc.focus(); return true;
  }
  if (pwd && !pwd.value) {
    var msg2 = $('authMsg'); if (msg2) msg2.textContent = '请输入密码';
    toastMsg('请输入密码'); pwd.focus(); return true;
  }
  return false;
}
document.addEventListener('click', function (e) {
  var t = e.target && e.target.closest ? e.target.closest('#authSubmit,#xc163Go,#xc163Send') : null;
  if (!t) return;
  if (authEmptyCheck(t.id)) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }
}, true);
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  var id = e.target && e.target.id;
  if (['authAccount', 'authPassword', 'xc163Email', 'xc163Pw', 'xc163RegPw'].indexOf(id) < 0) return;
  if (authEmptyCheck(id.indexOf('xc163') === 0 ? 'xc163Go' : 'authSubmit')) {
    e.preventDefault(); e.stopPropagation();
  }
}, true);

/* ---------- 8 留言墙过滤测试垃圾词（前端隐藏，不删数据） ---------- */
var WALL_JUNK = /窗口探测|频控|script|onerror|onload|javascript:|<\s*\/?\s*(script|img|svg|iframe)|alert\s*\(|document\.cookie|测试垃圾|probe|rate.?limit/i;
function filterWall() {
  $$('#xtWallList .xt-msg').forEach(function (el) {
    var body = el.querySelector('.xt-mbody');
    var text = body ? body.textContent : el.textContent;
    el.classList.toggle('xc238-wall-hidden', WALL_JUNK.test(text || ''));
  });
}

/* ---------- 9 免登录进房间：点到立即弹（不等功能包慢慢加载） ---------- */
function ensureLanImmediate() {
  ['guestBtnLan', 'guestCardLan'].forEach(function (id) {
    var el = $(id);
    if (!el || el.dataset.xc238Lan) return;
    el.dataset.xc238Lan = '1';
    el.addEventListener('click', function () {
      /* 原逻辑会点 btnLanEntry / 紧急加载功能包；这里只兜底：1.2 秒还没弹窗就再点一次入口 */
      setTimeout(function () {
        var open = document.querySelector('.lan-layer.open,#modalMask:not(.hidden),#uiMask:not(.hidden),[class*="lan-"].open');
        if (open) return;
        var btn = $('btnLanEntry');
        if (btn) btn.click();
      }, 1200);
    });
  });
  /* 弹窗取消按钮补边框类（CSS 已覆盖 ghost，这里给无类按钮兜底） */
  $$('#modalBox button,#uiMask button').forEach(function (b) {
    if (/^(取消|关闭)$/.test((b.textContent || '').trim()) && !b.classList.contains('primary')) {
      b.classList.add('ghost');
    }
  });
}

/* ---------- 10 推送弹层：游客不弹 ---------- */
function guardPushForGuest() {
  if (entered() || hasToken()) return;
  $$('[class*="keepalive"],[class*="push-sheet"],[class*="notify-sheet"]').forEach(function (el) {
    var t = el.textContent || '';
    if (/离线推送|开启推送|通知权限|保活/.test(t) && isShown(el)) el.classList.add('hidden');
  });
  var modal = $('modalBox');
  if (modal && isShown($('modalMask')) && /开启离线推送|打开通知权限/.test(modal.textContent || '')) {
    var mask = $('modalMask'); if (mask) mask.classList.add('hidden');
  }
}

/* ---------- 11/12/13/14 切页：落消息页、高亮一致、回顶、标题、搜索收起 ---------- */
var enteredAt = entered() ? Date.now() : 0;
var landingGuardUsed = false;
var currentNav238 = 'chats';
function syncTabs(nav) {
  var map = { chats: 'chats', friends: 'friends', wxdiscover: 'wxdiscover', settings: 'settings',
    discover: 'wxdiscover', moments: 'wxdiscover', settingsdetail: 'settings', addfriend: 'friends', newfriends: 'friends' };
  var want = map[nav] || null;
  $$('#wxTabs button[data-wx]').forEach(function (b) {
    b.classList.toggle('active', !!want && b.dataset.wx === want);
  });
  $$('#wxRail [data-wx]').forEach(function (b) {
    b.classList.toggle('active', !!want && b.dataset.wx === want);
  });
}
function applyNavChrome(nav) {
  currentNav238 = nav;
  syncTabs(nav);
  var title = $('listTitle');
  if (title && nav === 'chats') title.textContent = '消息';
  if (title && nav === 'friends') title.textContent = '通讯录';
  var pageChats = $('pageChats');
  if (pageChats && nav === 'chats') pageChats.classList.add('xc238-search-closed');
  if (['wxdiscover', 'settings', 'moments', 'discover', 'settingsdetail'].indexOf(nav) >= 0) {
    var page = document.querySelector('.page:not(.hidden)');
    if (page) page.scrollTop = 0;
    window.scrollTo(0, 0);
  }
  schedule();
}
function wrapSwitchNav() {
  if (typeof window.switchNav !== 'function' || window.switchNav.__xc238) return;
  var orig = window.switchNav;
  var wrapped = function (nav) {
    if (nav === 'chat') nav = 'chats';
    /* 登录后落消息页：刚进 App 的自动恢复导航（无用户点击）不抢页 */
    var intent = '';
    try { intent = sessionStorage.getItem('xc_guest_intent') || ''; } catch (e) {}
    if (entered() && enteredAt && Date.now() - enteredAt < 3500 && !landingGuardUsed &&
        nav !== 'chats' && Date.now() - lastUserAt > 900 && !intent &&
        !window.__xcPendingChat && !guestBrowsing &&
        ['settings', 'settingsdetail', 'wxdiscover', 'discover', 'moments', 'friends'].indexOf(nav) >= 0) {
      landingGuardUsed = true;
      var r0 = orig.call(this, 'chats');
      applyNavChrome('chats');
      return r0;
    }
    var r = orig.apply(this, arguments);
    applyNavChrome(nav);
    return r;
  };
  wrapped.__xc238 = true;
  window.switchNav = wrapped;
  try { switchNav = wrapped; } catch (e) {}
}
function ensureSearchToggle() {
  var page = $('pageChats'); if (!page) return;
  page.classList.add('xc238-search-closed');
  if ($('xc238SearchToggle')) return;
  var row = page.querySelector('.side-tools .tool-row');
  if (!row) return;
  var b = document.createElement('button');
  b.type = 'button'; b.id = 'xc238SearchToggle'; b.textContent = '搜索';
  b.onclick = function () {
    var closed = page.classList.toggle('xc238-search-closed');
    b.textContent = closed ? '搜索' : '收起搜索';
    if (!closed) { var inp = $('globalSearch'); if (inp) inp.focus(); }
  };
  row.insertBefore(b, row.firstChild);
}

/* ---------- 12 钱包未加载不显假余额 + AI 开关文案状态一致 ---------- */
function fixWalletAi() {
  var bal = $('meWalletBal');
  if (bal) {
    var t = (bal.textContent || '').trim();
    if (/万亿/.test(t) && !bal.dataset.xc238Real) {
      /* 万亿封顶值与「余额没加载」同时出现是矛盾口径：未确认真实加载前不显假数 */
      var aux = $('meAux20');
      var auxT = aux ? (aux.textContent || '') : '';
      if (!auxT || /加载|—/.test(auxT)) {
        bal.textContent = '加载中…';
        bal.title = '余额加载中，稍后自动刷新';
      }
    }
    if (/^¥[\d,]+\.\d{2}$/.test(t)) bal.dataset.xc238Real = '1';
    if (/^[—-]$/.test(t)) { bal.textContent = '加载中…'; bal.title = '余额加载中，稍后自动刷新'; }
  }
  /* AI 开关：找带开关的 AI 行，文案跟随 checked 状态 */
  $$('#pageSettings .wx-row,#pageSettingsDetail .wx-row,#pageSettings .set-line,#pageSettingsDetail .set-line').forEach(function (row) {
    var txt = row.textContent || '';
    if (!/AI|智能回复|智能助手/.test(txt)) return;
    var sw = row.querySelector('input[type="checkbox"]');
    if (!sw) return;
    var state = row.querySelector('.xc238-ai-state');
    if (!state) {
      state = document.createElement('span');
      state.className = 'xc238-ai-state';
      row.appendChild(state);
    }
    var want = sw.checked ? '已开启' : '已关闭';
    if (state.textContent !== want) state.textContent = want;
    if (!sw.dataset.xc238Bound) {
      sw.dataset.xc238Bound = '1';
      sw.addEventListener('change', function () { schedule(); });
    }
  });
}

/* ---------- 14 头像破图隐藏 alt 换默认头像 ---------- */
var DEFAULT_AVATAR = '/img/mascot/icon-naimiao.svg';
function fixAvatars(root) {
  $$('img', root).forEach(function (img) {
    if (img.dataset.xc238Av) return;
    var inContacts = img.closest && img.closest('#sideList,#pageChats,.list-item');
    if (!inContacts && !/avatar/i.test(img.className || '')) return;
    img.dataset.xc238Av = '1';
    img.addEventListener('error', function () {
      if (img.src.indexOf(DEFAULT_AVATAR) >= 0) { img.style.visibility = 'hidden'; return; }
      img.alt = '';
      img.classList.add('xc238-avatar-fallback');
      img.src = DEFAULT_AVATAR;
    });
    if (img.complete && img.naturalWidth === 0 && img.src) {
      img.alt = ''; img.classList.add('xc238-avatar-fallback'); img.src = DEFAULT_AVATAR;
    }
  });
}

/* ---------- 15 发现页入口去重（同名只留第一个显眼的）+ 分组标题 ---------- */
function entryName(el) {
  var b = el.querySelector('b');
  var raw = '';
  if (b) raw = b.textContent;
  else {
    Array.prototype.forEach.call(el.childNodes, function (n) {
      if (n.nodeType === 3) raw += n.textContent;
    });
    if (!raw.trim()) raw = el.textContent;
  }
  return (raw || '').replace(/[›»\s]/g, '').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '')
    .replace(/^(免登录|注册后)/, '').trim();
}
function dedupeDiscover() {
  var page = $('pageWxdiscover'); if (!page) return;
  var seen = {};
  $$('.disc-hot-cell1292,.disc-hero-card1307,.wx-entry,.wx-entry2', page).forEach(function (el) {
    if (el.classList.contains('xc238-dup-hidden')) return;
    var name = entryName(el);
    if (!name || name.length > 14) return;
    if (seen[name]) el.classList.add('xc238-dup-hidden');
    else seen[name] = el;
  });
  /* 顶部宫格/大卡若没有分组标题，补一个 */
  var hot = $('discHot1292');
  if (hot && !$('xc238DiscGroupHot')) {
    var prev = hot.previousElementSibling;
    if (!prev || !prev.classList.contains('wx-glabel')) {
      var h = document.createElement('div');
      h.id = 'xc238DiscGroupHot'; h.className = 'xc238-group-title'; h.textContent = '常用';
      hot.parentNode.insertBefore(h, hot);
    }
  }
}

/* ---------- 16 商城件数统一取实际数 ---------- */
function fixShopCount() {
  var grid = $('shopGrid'); if (!grid) return;
  var actual = grid.querySelectorAll('.shop-card').length;
  if (!actual) return;
  var kw = $('shopKw');
  if (kw) kw.placeholder = '搜商品（共 ' + actual + ' 件）';
  $$('#shopCats span').forEach(function (s) {
    if (/共\s*\d+\s*件/.test(s.textContent || '')) {
      s.textContent = s.textContent.replace(/共\s*\d+\s*件/, '共 ' + actual + ' 件');
    }
  });
}

/* ---------- 19 股票/彩票子站先提示 + 返回小聊；后台悬浮按钮隐藏 ---------- */
function isAdminUser() {
  try {
    var me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null');
    return !!(me && (me.is_admin || me.role === 'admin' || me.role === 'owner'));
  } catch (e) { return false; }
}
function showSubsiteBar(name, url) {
  var old = $('xc238SubsiteBar'); if (old) old.remove();
  var bar = document.createElement('div');
  bar.id = 'xc238SubsiteBar';
  bar.innerHTML = '<b>即将打开' + name + '（子站）</b>' +
    '<p>这是小聊的独立子站，会在新窗口打开；小聊主站还留在这里，随时能回来。</p>' +
    '<div class="xc238-sub-btns"><button type="button" id="xc238SubsiteBack">返回小聊</button>' +
    '<button type="button" id="xc238SubsiteGo">打开子站</button></div>';
  document.body.appendChild(bar);
  $('xc238SubsiteBack').onclick = function () { bar.remove(); };
  $('xc238SubsiteGo').onclick = function () {
    bar.remove();
    window.open(url, '_blank', 'noopener');
  };
}
document.addEventListener('click', function (e) {
  var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!a) return;
  var href = a.getAttribute('href') || '';
  var m = /^https:\/\/(stock|lottery)\.zhongli\.lol/.exec(href);
  if (!m) return;
  e.preventDefault(); e.stopPropagation();
  showSubsiteBar(m[1] === 'stock' ? '股票站' : '彩票抽奖站', href);
}, true);

/* ---------- 20 圣诞树子导航「我的」改名「树主页」防迷路 ---------- */
function renameTreeNav() {
  $$('.xt-nav button[data-nav="mine"]').forEach(function (b) {
    if (b.dataset.xc238Renamed) return;
    b.dataset.xc238Renamed = '1';
    Array.prototype.forEach.call(b.childNodes, function (n) {
      if (n.nodeType === 3 && /我的/.test(n.textContent)) n.textContent = n.textContent.replace('我的', '树主页');
    });
    b.setAttribute('aria-label', '树主页');
  });
  var topMine = $('xtTopMine');
  if (topMine && /我的/.test(topMine.textContent)) topMine.textContent = topMine.textContent.replace('我的', '树主页');
  var back = $('xtBack');
  if (back && !(back.textContent || '').trim()) back.textContent = '‹';
}

/* ---------- 汇总扫描（节流） ---------- */
function syncChrome() {
  var authShown = isShown($('authView'));
  document.body.classList.toggle('xc238-auth', authShown);
  document.body.classList.toggle('xc238-guest', !authShown && isGuestMode());
  document.body.classList.toggle('xc238-admin', isAdminUser());
  var tabs = $('wxTabs');
  if (tabs && !authShown && isGuestMode()) {
    tabs.classList.remove('hidden');
    document.body.classList.add('has-wx-tabs');
    if (guestBrowsing) syncTabs('wxdiscover');
    else syncTabs('__none__');
  }
  if (tabs && authShown) tabs.classList.add('hidden');
}
var scanTimer = 0, scanning = false;
function scan() {
  if (scanning) return;
  scanning = true;
  try {
    if (entered() && !enteredAt) enteredAt = Date.now();
    if (entered() && guestBrowsing) {
      guestBrowsing = false;
      document.body.classList.remove('xc238-guest-browsing');
    }
    bootGuard();
    wrapSwitchNav();
    ensureAuthBack();
    ensureLanImmediate();
    ensureSearchToggle();
    guardPushForGuest();
    filterWall();
    fixWalletAi();
    fixAvatars($('sideList') || document);
    dedupeDiscover();
    fixShopCount();
    renameTreeNav();
    syncChrome();
    /* 通讯录标题兜底：好友页可见且标题不是通讯录/消息时纠正 */
    var title = $('listTitle');
    if (title && currentNav238 === 'friends' && title.textContent !== '通讯录') title.textContent = '通讯录';
    if (title && currentNav238 === 'chats' && title.textContent === '通讯录') title.textContent = '消息';
  } catch (e) { /* 覆盖层异常不挡主功能 */ }
  scanning = false;
}
function schedule() {
  if (scanTimer) return;
  scanTimer = setTimeout(function () { scanTimer = 0; scan(); }, 220);
}
var mo = new MutationObserver(function () { schedule(); });
function start() {
  scan();
  if (document.body) {
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  }
  /* 登录态翻转兜底轮询（低频， entered 后停） */
  var tries = 0;
  var iv = setInterval(function () {
    tries++;
    if (entered() && !enteredAt) enteredAt = Date.now();
    scan();
    if ((entered() && tries > 30) || tries > 120) clearInterval(iv);
  }, 500);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
})();
