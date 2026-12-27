/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (17) 轮前端 A/B/C/F/G：
   A. 浮层生命周期统一管理（表情面板卡死根治 + 同类浮层「离开即关、关后不复活」排查）
   B. 聊天页顶栏三段式（标题居中 / 搜索右置 / 火花徽章归位 / 注入按钮清扫）
   C. 底部 Tab 沉浸式显隐控制器（下滑隐藏、上滑/回顶显示；与 f32 的 tabs-off/kb-open 并行不打架）
   F. 作者深藏彩蛋（三步手势链 → 揭晓页）
   G. 交互自查修复（草稿按会话隔离、Tapback 残留清理等） */
(function () {
  const $id = id => document.getElementById(id);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ================= A. 表情面板生命周期 =================
     (16) 前的旧实现：emojiPanel 只有 btnEmoji 一个开关，没有点外关闭、没有离开页面关闭、
     没有与加号面板互斥 —— 状态留在 DOM 里，退出聊天再回来面板还在（用户实测「卡死」），
     且能与加号面板同屏叠罗汉。本轮接管 btnEmoji 并统一生命周期：
     toggle / 点外关 / 切会话关 / 离开聊天页关 / 打开加号面板关 / 键盘弹起（聚焦输入框）关。 */
  function emojiPanel() { return $id('emojiPanel'); }
  function closeEmoji17() { const p = emojiPanel(); if (p && !p.classList.contains('hidden')) p.classList.add('hidden'); }
  function openEmoji17() {
    closeAttach17();
    closeMoreMenu17();
    const p = emojiPanel(); if (!p) return;
    p.classList.remove('hidden');
    if (typeof renderStickerPanel === 'function') renderStickerPanel();
  }
  function closeAttach17() { if (typeof window.closeAttachPanel36 === 'function') window.closeAttachPanel36(); }
  function closeMoreMenu17() { const m = $id('chatMoreMenu16'); if (m) m.classList.remove('open'); }
  function closeTapbacks17() { document.querySelectorAll('.tapback-pop').forEach(el => el.remove()); }
  /* 统一收口：离开聊天上下文时调用 —— 表情/加号/更多菜单/Tapback 浮层全关，关后不复活 */
  window.closeChatOverlays17 = function () { closeEmoji17(); closeAttach17(); closeMoreMenu17(); closeTapbacks17(); };

  function setupEmojiLifecycle() {
    const btn = $id('btnEmoji');
    if (btn && !btn._life17) {
      btn._life17 = true;
      btn.onclick = null; // 接管 app.js 的旧 toggle（旧版无点外/离开关闭）
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const p = emojiPanel(); if (!p) return;
        if (p.classList.contains('hidden')) openEmoji17(); else closeEmoji17();
      });
    }
    // 点面板外关闭（面板内、表情钮除外）；同时记下面板内操作时间，供 focusin 豁免
    let lastPanelPointer17 = 0;
    document.addEventListener('pointerdown', e => {
      const p = emojiPanel();
      if (p && p.contains(e.target)) { lastPanelPointer17 = Date.now(); return; }
      if (!p || p.classList.contains('hidden')) return;
      if (e.target.closest('#btnEmoji')) return;
      closeEmoji17();
    });
    // 聚焦消息输入框 = 要打字了，关表情面板；但点选面板内 emoji/颜文字会回焦输入框，那是面板内操作不关（600ms 豁免）
    document.addEventListener('focusin', e => {
      if (e.target && e.target.id === 'msgInput' && Date.now() - lastPanelPointer17 > 600) closeEmoji17();
    });
    // 打开加号面板时关表情（互斥）；反向已由 openEmoji17 处理
    const tg = $id('btnAttachToggle');
    if (tg && !tg._life17) {
      tg._life17 = true;
      tg.addEventListener('click', () => closeEmoji17(), true);
    }
    // 聊天页被隐藏（返回列表/切页）→ 全关（与 f36 给加号面板用的同一手法，补到表情面板上）
    const cp = $id('chatPanel');
    if (cp && !cp._obs17) {
      cp._obs17 = true;
      new MutationObserver(() => { if (cp.classList.contains('hidden')) window.closeChatOverlays17(); })
        .observe(cp, { attributes: true, attributeFilter: ['class'] });
    }
    const back = $id('btnChatBack');
    if (back && !back._life17) { back._life17 = true; back.addEventListener('click', () => window.closeChatOverlays17()); }
  }

  /* switchNav / openChat 覆写：离开即关 + (G) 草稿按会话隔离 */
  const draftByChat17 = new Map();
  function stashDraft17() {
    const inp = $id('msgInput');
    if (!inp || typeof currentChat === 'undefined' || !currentChat) return;
    draftByChat17.set(currentChat.kind + ':' + currentChat.id, inp.value);
  }
  function restoreDraft17() {
    const inp = $id('msgInput');
    if (!inp || typeof currentChat === 'undefined' || !currentChat) return;
    const key = currentChat.kind + ':' + currentChat.id;
    if (draftByChat17.has(key)) inp.value = draftByChat17.get(key);
    // 无本地草稿时不干预：f22 的云端草稿恢复（仅在输入框为空时填充）照常工作
  }
  if (typeof window.switchNav === 'function' && !window._sn17) {
    const _sn = window.switchNav;
    window.switchNav = function (nav) { stashDraft17(); window.closeChatOverlays17(); return _sn(nav); };
    window._sn17 = true;
  }
  if (typeof window.openChat === 'function' && !window._oc17) {
    const _oc = window.openChat;
    window.openChat = async function (kind, id) {
      stashDraft17();
      window.closeChatOverlays17();
      const r = await _oc(kind, id);
      restoreDraft17();
      return r;
    };
    window._oc17 = true;
  }

  /* ================= B. 聊天头三段式清扫 =================
     火花徽章 #sparkBadge 被 f7 直接 append 到 .chat-head（flex 行）当第四个元素，
     与 .chat-head-btns{flex-wrap:wrap} 一起把标题挤压错位。本轮：
     - sparkBadge 迁进 .chat-head-main（标题区第二行，与 chatSub 并排居中）；
     - .chat-head-btns 只许留搜索/更多两个图标钮，其余动态注入按钮一律移进 #legacyChatBtns 隐藏区保绑定。 */
  function sweepChatHead17() {
    const main = document.querySelector('.chat-head-main');
    const badge = $id('sparkBadge');
    if (main && badge && badge.parentNode !== main) {
      badge.classList.add('in-main17');
      main.appendChild(badge);
    }
    const btns = document.querySelector('.chat-head-btns');
    const legacy = $id('legacyChatBtns');
    if (btns && legacy) {
      [...btns.children].forEach(el => {
        if (el.id !== 'btnChatSearch16' && el.id !== 'btnChatMore16') legacy.appendChild(el);
      });
    }
  }
  function setupHeadSweep() {
    sweepChatHead17();
    const head = document.querySelector('.chat-head');
    if (head && !head._obs17) {
      head._obs17 = true;
      let t = null;
      new MutationObserver(() => { clearTimeout(t); t = setTimeout(sweepChatHead17, 60); })
        .observe(head, { childList: true, subtree: true });
    }
  }

  /* ================= C. Tab 沉浸式显隐控制器（37 轮重写） =================
     旧版失效证据链（第 37 轮逐项坐实）：
     ① 方向判定用相邻两事件差值且 lastTop 每事件都更新——真机惯性/慢速上滑单事件位移常 <6px，
        永远跨不过 -6 恢复阈值（用户原话「向上滑也不回来」）；
     ② 判定被共享 rafPending 门控：帧忙时后续事件只更新 lastTop 不再评估，
        停在顶部（top<=6）的最终事件可能被吞掉 → 回顶不恢复；
     ③ 监听白名单只有 5 个容器 id / .wx-scroll——设置详情页 #pageSettingsDetail 等子页的
        滚动完全不被感知，隐藏态带进子页后无任何恢复路径（用户在设置页找不到退出按钮）；
     ④ 切页恢复只靠一层 switchNav 包装，任一层被其它包装覆盖即失效；
     ⑤ 无兜底：隐藏类因浮层/键盘等残留后永久消失。
     新版规则：累计位移判定（跨事件累加 dy，rAF 统一评估累计值，阈值 ±6）；任意 .page 内
     滚动容器与 window 滚动都感知；顶部 <=8 必恢复并清零；切页必恢复；浮层关闭后复位；
     1s 看门狗——隐藏超过 8000ms 且期间无持续下滑动作自动恢复；顺带清理 f32 的 kb-open
     黏滞（焦点元素已被移除时 focusout 不触发，kb-open 会永久压住 tab 栏）。 */
  const TAB37 = { acc: 0, lastTopByEl: new WeakMap(), hiddenSince: 0, lastDownAt: 0 };
  function tab37Show() {
    if (document.body.classList.contains('tabs-scroll-hide17')) document.body.classList.remove('tabs-scroll-hide17');
    TAB37.acc = 0; TAB37.hiddenSince = 0;
  }
  function tab37Hide() {
    if (!document.body.classList.contains('tabs-scroll-hide17')) { document.body.classList.add('tabs-scroll-hide17'); TAB37.hiddenSince = Date.now(); }
  }
  let tab37Raf = false;
  function tab37Eval() {
    tab37Raf = false;
    const acc = TAB37.acc; TAB37.acc = 0;
    if (acc > 6) { tab37Hide(); TAB37.lastDownAt = Date.now(); }
    else if (acc < -6) tab37Show();
  }
  function tab37OnScroll(el) {
    const top = (el === document || el === window)
      ? (window.scrollY || document.documentElement.scrollTop || 0)
      : (el.scrollTop || 0);
    const prev = TAB37.lastTopByEl.get(el);
    TAB37.lastTopByEl.set(el, top);
    if (prev === undefined) return;
    /* (37·A 走查抓到) 子容器滚动会冒泡触发 window 的 scroll 监听，此时 document 自身
       滚动位置根本没变（多为 0）：若按「top<=8 必恢复」处理，会把元素滚动刚累计的
       位移清零 → 隐藏永远不触发。该滚动源自身没动时不干预。 */
    if (top === prev) return;
    if (top <= 8) { tab37Show(); return; }
    TAB37.acc += top - prev;
    if (!tab37Raf) { tab37Raf = true; requestAnimationFrame(tab37Eval); }
  }
  function setupTabScroll() {
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (t === document || t === window) { tab37OnScroll(document); return; }
      if (!t || !t.closest) return;
      if (t.id === 'sideList' || t.closest('.page')) tab37OnScroll(t);
    }, { capture: true, passive: true });
    window.addEventListener('scroll', () => tab37OnScroll(document), { passive: true });
    // ③ 切页必恢复
    if (typeof window.switchNav === 'function' && !window._snScroll37) {
      const _sn37 = window.switchNav;
      window.switchNav = function (nav) { tab37Show(); return _sn37(nav); };
      window._snScroll37 = true;
    }
    // ④ 补：全局 modal 是常驻容器（#modalBox），开关不产生 body 子节点增减，
    // MutationObserver 观察不到——直接钩 closeModal，关闭即恢复 tab 栏。
    if (typeof window.closeModal === 'function' && !window._cmScroll37) {
      const _cm37 = window.closeModal;
      window.closeModal = function () { const r = _cm37.apply(this, arguments); tab37Show(); return r; };
      window._cmScroll37 = true;
    }
    // ④ 浮层关闭（body 直接子节点被移除）后不残留隐藏态
    try {
      const mo = new MutationObserver(muts => {
        if (muts.some(m => m.removedNodes && m.removedNodes.length)) tab37Show();
      });
      mo.observe(document.body, { childList: true });
    } catch {}
    // ⑤ 看门狗（1s）：隐藏 >8000ms 且无持续下滑 → 恢复；kb-open 黏滞清理
    setInterval(() => {
      if (document.body.classList.contains('tabs-scroll-hide17')
        && TAB37.hiddenSince && Date.now() - TAB37.hiddenSince > 8000
        && Date.now() - TAB37.lastDownAt > 8000) tab37Show();
      if (document.body.classList.contains('kb-open')) {
        const ae = document.activeElement;
        if (!ae || ae === document.body || !/INPUT|TEXTAREA|SELECT/.test(ae.tagName)) document.body.classList.remove('kb-open');
      }
    }, 1000);
    window.__tabBar37 = {
      show: tab37Show,
      isHidden: () => document.body.classList.contains('tabs-scroll-hide17'),
      debugSetLastDown: (t) => { TAB37.hiddenSince = t; TAB37.lastDownAt = t; },
    };
  }

  /* ================= F. 作者深藏彩蛋 =================
     三步手势链（任何菜单/文案里都没有入口与提示）：
     1) 设置详情页「关于小聊」行连点 5 次（2.5 秒内）→ 武装（无任何文字反馈）；
     2) 回「我的」页长按自己头像 1.6 秒 → 出现只有吉祥物的中间页（无文字）；
     3) 在中间页连点吉祥物 3 次 → 揭晓页。关掉/超时（30 秒）需从头再来。 */
  const EGG_KEY = 'xc_egg_author17';
  function eggArmed() {
    try { const t = Number(sessionStorage.getItem(EGG_KEY) || 0); return t && Date.now() - t < 30000; } catch { return false; }
  }
  function armEgg() { try { sessionStorage.setItem(EGG_KEY, String(Date.now())); } catch {} }
  function disarmEgg() { try { sessionStorage.removeItem(EGG_KEY); } catch {} }

  function setupEggStep1() {
    const detail = $id('pageSettingsDetail');
    if (!detail || detail._egg17) return;
    detail._egg17 = true;
    let taps = [];
    detail.addEventListener('click', e => {
      const row = e.target.closest && e.target.closest('.wx-entry2.set-line');
      if (!row || !/关于小聊/.test(row.textContent || '')) return;
      const t = Date.now();
      taps = taps.filter(x => t - x < 2500); taps.push(t);
      if (taps.length >= 5) {
        taps = [];
        armEgg();
        e.stopPropagation(); e.preventDefault(); // 第 5 下不再弹版本 toast
      }
    }, true);
  }
  function setupEggStep2() {
    const card = document.querySelector('.me-card');
    const av = $id('meCardAvatar');
    if (!card || !av || av._egg17) return;
    av._egg17 = true;
    let timer = null, fired = false;
    av.addEventListener('pointerdown', () => {
      fired = false;
      timer = setTimeout(() => {
        if (!eggArmed()) return;
        fired = true;
        openEggMid17();
      }, 1600);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => av.addEventListener(ev, () => { if (timer) clearTimeout(timer); }));
    // 长按已触发时吞掉随后的 click（me-card 的 click 会跳设置详情）
    card.addEventListener('click', e => { if (fired) { e.stopPropagation(); e.preventDefault(); fired = false; } }, true);
  }
  function openEggMid17() {
    closeEgg17();
    const layer = document.createElement('div');
    layer.id = 'eggMid17';
    layer.innerHTML = `<img src="${(window.__xcMascotBoot&&window.__xcMascotBoot.icon)||'/img/mascot/icon-naimiao.svg'}" alt="" id="eggMidImg17">`;
    document.body.appendChild(layer);
    let taps = [];
    layer.querySelector('#eggMidImg17').addEventListener('click', e => {
      e.stopPropagation();
      const t = Date.now();
      taps = taps.filter(x => t - x < 2000); taps.push(t);
      if (taps.length >= 3) { taps = []; openEggReveal17(); }
    });
    layer.addEventListener('click', e => { if (e.target === layer) { closeEgg17(); disarmEgg(); } });
  }
  function closeEgg17() { const l = $id('eggMid17'); if (l) l.remove(); const r = $id('eggReveal17'); if (r) r.remove(); }
  function openEggReveal17() {
    closeEgg17();
    disarmEgg();
    const layer = document.createElement('div');
    layer.id = 'eggReveal17';
    layer.innerHTML = `
      <div class="egg-card17">
        <img src="${(window.__xcMascotBoot&&window.__xcMascotBoot.icon)||'/img/mascot/icon-naimiao.svg'}" alt="" class="egg-mascot17">
        <div class="egg-author17">小聊</div>
        <div class="egg-quotes17">
          <p>千言万语，不如打开小聊，说一句「在吗」。</p>
          <p>每一次「正在输入…」，都是有人在认真想你。</p>
          <p>消息可以撤回，心意不会；字可以删，陪伴删不掉。</p>
          <p>天涯海角，隔着一块屏幕也能抵达——这就是聊天的意义。</p>
          <p>愿你的每一条消息，都有人秒回。</p>
        </div>
        <div class="egg-thanks17">感谢吴麟提供的宝贵意见</div>
        <button type="button" class="egg-back17">返回</button>
      </div>`;
    document.body.appendChild(layer);
    layer.querySelector('.egg-back17').addEventListener('click', closeEgg17);
    layer.addEventListener('click', e => { if (e.target === layer) closeEgg17(); });
  }
  window.openEggReveal17 = openEggReveal17; // 仅供自测/调试，界面上无任何入口

  /* ================= 启动 ================= */
  function tick() { setupEmojiLifecycle(); setupHeadSweep(); setupEggStep1(); setupEggStep2(); }
  setupTabScroll();
  tick();
  setInterval(tick, 1500);
})();
