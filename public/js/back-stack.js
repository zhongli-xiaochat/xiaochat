/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.13.1) 全站界面栈统一接管：侧滑返回/返回键逐级返回，不误退 App。
 * 根因：SPA 二级页/弹窗不产生浏览器 history，原生 onBackPressed 只看
 * webView.canGoBack()（恒 false）→ 直接 finish 退出。
 * 修法：原生把返回转发给 window.__xcHandleBack()，本模块按层级处理：
 *   最上层弹窗/抽屉 → 聊天页 → 二级页面（导航栈）→ 返回 false（主界面，
 *   原生双击返回才退出）。同时：点遮罩可关、关闭按钮热区保障、同类弹窗去重。
 * 用户端与后台共用（后台走 switchTab 栈）。 */
(() => {
  'use strict';
  if (window.__xcBackStack1131) return;
  window.__xcBackStack1131 = true;

  const style = document.createElement('style');
  style.textContent = `
    .modal-x,.pg-x{min-width:40px;min-height:40px;pointer-events:auto!important;position:relative;z-index:5}
    [class*="-mask"] button,[class*="-layer"] button{pointer-events:auto}
  `;
  document.head.appendChild(style);

  const visible = el => {
    if (!el || el.classList.contains('hidden')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const SKIP_IDS = new Set(['toast', 'wxTabs', 'authView', 'appView', 'xcSkeleton', 'app', 'main', 'splash', 'dynamicIsland', 'upBar', 'announceBanner', 'xcV114Gate', 'xcPermGate']);
  function overlayCandidates() {
    const sel = 'body > *, #modalMask, #uiMask, #pinPadMask, [class*="-mask"], [class*="-layer"], [id$="Mask"], [id$="mask"]';
    const seen = new Set(); const out = [];
    document.querySelectorAll(sel).forEach((el, idx) => {
      if (seen.has(el) || SKIP_IDS.has(el.id) || (el.dataset && el.dataset.xcNoBack==='1')) return;
      seen.add(el);
      if (!visible(el)) return;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') return;
      const r = el.getBoundingClientRect();
      if (r.width < innerWidth * 0.5 || r.height < innerHeight * 0.35) return;
      const z = parseInt(cs.zIndex, 10) || 0;
      if (z < 40) return;
      /* 排除根容器：含底部导航/主页面且本身不是弹窗语义 */
      if (el.querySelector && el.querySelector('#wxTabs') && !/mask|layer|sheet|drawer|modal/i.test(el.className + ' ' + el.id)) return;
      out.push({ el, z, idx });
    });
    return out.sort((a, b) => (b.z - a.z) || (b.idx - a.idx)).map(x => x.el);
  }
  function findCloseBtn(root) {
    const btns = [...root.querySelectorAll('button, [role="button"], a')].filter(visible);
    const score = b => {
      const t = (b.textContent || '').trim();
      const key = ((b.id || '') + ' ' + (b.className || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.title || '')).toLowerCase();
      if (/^(✕|×|✖|x)$/i.test(t)) return 100;
      if (/close|cancel|back/.test(key) || b.dataset.act==='page-back' || /返回|关闭|取消/.test(b.getAttribute('aria-label')||'')) return 90;
      if (t === '取消' || t === '关闭' || t === '不同意') return 85;
      if (/改用密码支付/.test(t)) return 80;
      if (/返回/.test(t) || t === '‹') return 75;
      return 0;
    };
    return btns.map(b => ({ b, s: score(b) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s)[0]?.b || null;
  }
  function closeOverlay(el) {
    const btn = findCloseBtn(el);
    if (btn) { btn.click(); return true; }
    if (/mask/i.test(el.className + ' ' + el.id)) { el.click(); if (!visible(el)) return true; }
    /* 无关闭按钮的动态层：隐藏/移除兜底，绝不卡死在屏上 */
    el.classList.add('hidden'); el.style.display = 'none';
    return true;
  }

  /* 导航栈（用户 switchNav / 后台 switchTab） */
  const navStack = [];
  let navBacking = false, curNav = null;
  const ROOT_NAVS = new Set(['chats', 'friends', 'wxdiscover', 'settings', 'dashboard']);
  function wrapNav(name) {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__xcBackWrapped) return;
    const wrapped = function (nav) {
      if (!navBacking && nav && nav !== curNav) {
        if (ROOT_NAVS.has(nav)) navStack.length = 0;
        else if (curNav) navStack.push(curNav);
      }
      curNav = nav;
      return orig.apply(this, arguments);
    };
    wrapped.__xcBackWrapped = true;
    window[name] = wrapped;
    /* fix1288 去 eval（CSP 拦截），window 赋值已足够 */
  }
  /* switchNav/switchTab 可能被后续模块再包装（它们捕获的仍是本层，栈记录不断）；
     延迟再包一次兜底后加载模块 */
  wrapNav('switchNav'); wrapNav('switchTab');
  setTimeout(() => { wrapNav('switchNav'); wrapNav('switchTab'); }, 1500);

  function handleBack() {
    /* 1) 最上层弹窗/抽屉/全屏层 */
    const overlays = overlayCandidates();
    if (overlays.length) return closeOverlay(overlays[0]);
    /* 2) 聊天页（手机单列）→ 返回会话列表 */
    const chat = document.getElementById('chatPanel');
    if (chat && visible(chat) && innerWidth <= 900) {
      const b = document.getElementById('btnChatBack');
      if (b) { b.click(); return true; }
      chat.classList.add('hidden'); return true;
    }
    /* 3) 二级页面：优先导航栈逐级返回 */
    if (navStack.length) {
      const prev = navStack.pop();
      navBacking = true;
      try {
        if (typeof window.switchNav === 'function' && document.getElementById('pageChats')) window.switchNav(prev);
        else if (typeof window.switchTab === 'function') window.switchTab(prev);
        else return false;
      } finally { navBacking = false; curNav = prev; }
      return true;
    }
    /* 4) 栈为空但有二级页可见（深链/旧入口）：点它自己的返回/关闭 */
    const ROOT_PAGES = new Set(['pageChats', 'pageWxdiscover', 'pageSettings']);
    const pages = [...document.querySelectorAll('.page')].filter(p => visible(p) && !ROOT_PAGES.has(p.id));
    if (pages.length) {
      const btn = findCloseBtn(pages[pages.length - 1]);
      if (btn) { btn.click(); return true; }
      if (typeof window.switchNav === 'function') { window.switchNav('wxdiscover'); return true; }
    }
    /* 5) 后台非首页 tab → 回首页 */
    if (typeof window.switchTab === 'function' && typeof curTab !== 'undefined' && curTab && curTab !== 'dashboard' && !document.getElementById('pageChats')) {
      window.switchTab('dashboard'); return true;
    }
    return false; /* 主界面：交给原生双击退出 */
  }
  window.__xcHandleBack = handleBack;
  window.XCBack = { handleBack, overlayCandidates, navStack };

  /* 点遮罩可关：目标是遮罩本身且其自有 handler 没关掉 → 兜底关 */
  document.addEventListener('click', e => {
    const t = e.target;
    if (!t || t === document.body) return;
    if (!/mask/i.test((t.className || '') + ' ' + (t.id || ''))) return;
    setTimeout(() => { if (visible(t) && overlayCandidates()[0] === t) closeOverlay(t); }, 60);
  }, true);

  /* 同类弹窗去重：新层打开自动关旧的同 id/同 mask 类层，不叠加 */
  const mo = new MutationObserver(muts => {
    for (const m of muts) for (const node of m.addedNodes) {
      if (!node || node.nodeType !== 1 || !node.id) continue;
      document.querySelectorAll('#' + CSS.escape(node.id)).forEach(el => { if (el !== node) el.remove(); });
    }
  });
  if (document.body) mo.observe(document.body, { childList: true });

  /* 网页版浏览器返回同样逐级（哨兵 history） */
  try {
    history.pushState({ xcBack: 1 }, '');
    window.addEventListener('popstate', () => {
      if (handleBack()) history.pushState({ xcBack: 1 }, '');
    });
  } catch {}
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && handleBack()) e.preventDefault(); });
})();
