/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.11 游客先看先玩：未登录先看内容/挂祝福/进局域网房，
 * 登录墙后置到关键动作（建树/私信/钱包/发言保存身份），登录后意图续接。
 * 协议默认不勾、非必要权限不强制、应用列表采集停用（见 v114/perm116）。 */
(function () {
  'use strict';
  if (window.__xcGuest1241) return;
  window.__xcGuest1241 = true;
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function hasToken() {
    try { return !!(localStorage.getItem('xc_token') || localStorage.getItem('xc_refresh') || localStorage.getItem('xc_session_hint')); }
    catch (e) { return false; }
  }
  function inApp() {
    return location.hostname === 'appassets.androidplatform.net' || !!window.XCBridge;
  }

  /* ---------- 意图续接：关键动作先记下，登录成功后自动回到那件事 ---------- */
  var INTENT_KEY = 'xc_guest_intent';
  function setIntent(it) {
    try { sessionStorage.setItem(INTENT_KEY, JSON.stringify(it)); } catch (e) {}
  }
  function takeIntent() {
    try {
      var raw = sessionStorage.getItem(INTENT_KEY);
      sessionStorage.removeItem(INTENT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  window.xcGuestRequireLogin = function (intent, msg) {
    if (hasToken()) return false;
    if (intent) setIntent(intent);
    showAuth(intent && intent.mode === 'register' ? 'register' : 'login');
    var hint = $('authHint34');
    if (hint) {
      hint.textContent = msg || '先登录一下，登录后自动回到刚才那一步，不用重来。';
      hint.classList.remove('hidden');
    }
    return true;
  };
  function runIntent(it) {
    if (!it) return;
    setTimeout(function () {
      try {
        if (it.type === 'tree-mine' && window.XTree1238) window.XTree1238.openHall();
        else if (it.type === 'tree' && it.code && window.XTree1238) window.XTree1238.openTree(it.code);
        else if (it.type === 'lan') openLan();
        else if (it.type === 'discover' && typeof window.switchNav === 'function') window.switchNav('discover');
      } catch (e) {}
    }, 600);
  }
  /* 登录成功（enterApp 后 __xcEntered 置位）自动续接意图 */
  var intentTimer = setInterval(function () {
    if (window.__xcEntered && hasToken()) {
      var it = takeIntent();
      if (it) runIntent(it);
    }
  }, 1200);
  setTimeout(function () { clearInterval(intentTimer); }, 10 * 60 * 1000);

  /* ---------- 视图切换 ---------- */
  function showGuest() {
    if (hasToken()) return;
    document.documentElement.dataset.xcBoot = 'guest';
    var g = $('guestView'), a = $('authView'), app = $('appView');
    if (g) g.classList.remove('hidden');
    if (a) a.classList.add('hidden');
    if (app) app.classList.add('hidden');
    loadGuestData();
  }
  function showAuth(mode) {
    document.documentElement.dataset.xcBoot = 'auth';
    var g = $('guestView'), a = $('authView');
    if (g) g.classList.add('hidden');
    if (a) a.classList.remove('hidden');
    /* 协议默认不勾：每次进登录/注册都须用户主动勾选 */
    var box = $('agreeBox');
    if (box) box.checked = false;
    var tab = $(mode === 'register' ? 'tabRegister' : 'tabLogin');
    if (tab) tab.click();
  }
  window.xcShowGuest = showGuest;
  window.xcShowAuth = showAuth;

  /* ---------- 游客可直接玩的入口 ---------- */
  function openLan() {
    var btn = $('btnLanEntry');
    var go = function () { if (btn) btn.click(); };
    /* 局域网在 bundle 里：点到才紧急加载，不拖首屏 */
    if (window.__xcMarkFeatures && !window.__xcFeaturesReady) {
      window.__xcMarkFeatures(true).then(go).catch(go);
    } else go();
    /* 进房聊过之后自然提示保存身份（不拦） */
    setTimeout(function () {
      if (!hasToken() && window.toast) {
        toast('聊得开心的话，注册个账号就能保存身份、加好友、建自己的圣诞树');
      }
    }, 45000);
  }
  function openTreeHall() {
    if (window.XTree1238) window.XTree1238.openHall();
    else if (window.openTree1238) window.openTree1238();
  }

  /* ---------- 落地页真实数据：热门树（公开接口，未登录可看） ---------- */
  var dataLoaded = false;
  function loadGuestData() {
    if (dataLoaded) return;
    dataLoaded = true;
    fetch('/api/tree1238/hall',{signal:(window.AbortSignal&&AbortSignal.timeout)?AbortSignal.timeout(6000):undefined}).then(function (r) { return r.json(); }).then(function (d) {
      var data = (d && d.data) || d || {};
      var hot = data.hot || data.trees || data.list || [];
      var box = $('guestHotTrees');
      if (!box) return;
      if (!hot.length) {
        box.innerHTML = '<div class="guest-empty">还没有公开的圣诞树，来种第一棵，朋友点链接就能给你挂祝福。</div>';
        return;
      }
      box.innerHTML = hot.slice(0, 10).map(function (t) {
        return '<button type="button" class="guest-tree-card" data-tree-code="' + esc(t.code) + '">'
          + '<b>' + esc(t.title || '一棵圣诞树') + '</b>'
          + '<span>收到 ' + (t.msg_count || 0) + ' 个祝福 · 点开看看，也能挂一个</span></button>';
      }).join('');
      box.querySelectorAll('[data-tree-code]').forEach(function (el) {
        el.onclick = function () {
          if (window.XTree1238) window.XTree1238.openTree(el.dataset.treeCode);
        };
      });
    }).catch(function () {
      var box = $('guestHotTrees');
      if (box) box.innerHTML = '<div class="guest-empty">圣诞树大厅点上方大卡就能进，未登录也能给朋友挂祝福。</div>';
    });
  }

  function bind() {
    var map = {
      guestBtnLogin: function () { showAuth('login'); },
      guestBtnRegister: function () { showAuth('register'); },
      guestBtnTree: openTreeHall,
      guestBtnLan: openLan,
      guestCardTree: openTreeHall,
      guestCardLan: openLan,
      guestCardMine: function () {
        window.xcGuestRequireLogin({ type: 'tree-mine', mode: 'register' },
          '注册后就能种自己的圣诞树，生成邀请链接让朋友来挂祝福，还能拿邀请奖励。');
      },
      guestCardDiscover: function () {
        window.xcGuestRequireLogin({ type: 'discover', mode: 'register' },
          '注册后进发现页看动态、玩游戏、加好友，先逛逛圣诞树和局域网聊天也可以。');
      },
      guestBtnShare: function () {
        var url = location.origin + '/';
        var text = '来小聊种棵圣诞树，朋友点链接就能挂祝福，还能免登录进房间聊天：' + url;
        if (navigator.share) navigator.share({ title: '小聊', text: text, url: url }).catch(function () {});
        else if (navigator.clipboard) {
          navigator.clipboard.writeText(text).then(function () {
            if (window.toast) toast('分享文案已复制，发给朋友吧');
          }).catch(function () {});
        }
      },
      guestBack: showGuest,
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.onclick = map[id];
    });
    /* 登录瘦身：更多方式展开/收起 */
    var moreBtn = $('authMoreBtn'), morePanel = $('authMorePanel');
    if (moreBtn && morePanel) {
      moreBtn.onclick = function () {
        var open = morePanel.classList.toggle('hidden') === false;
        moreBtn.textContent = open ? '收起更多方式' : '更多方式（扫码 / 扫脸 / 指纹 / 忘记密码）';
        /* 点开更多方式才加载功能包（扫脸库随之按需加载，不拖登录首屏） */
        if (open && window.__xcMarkFeatures) window.__xcMarkFeatures(true).catch(function () {});
      };
    }
    /* 挂完祝福后的转化提示由 tree 模块负责；这里兜底监听建树入口 */
    if (!hasToken() && !inApp()) showGuest();
    else if (!hasToken() && inApp()) showGuest();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
