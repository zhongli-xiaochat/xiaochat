/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 小聊夜间层 1346 前台（5.0.185→5.0.224 前台部分）
   走查来源：2026-12-27 浏览器走查（10086 站长视角）。
   防御式自愈：选择器不中则不动作；不编造数据；文案用 textContent。 */
(function () {
  'use strict';
  if (window.__nightly1346) return; window.__nightly1346 = 1;
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var txt = function (el) { return (el && el.textContent || '').trim(); };
  function toast46(t) { try { if (window.toast) toast(t); } catch (e) {} }

  /* v186 通讯录等切页后顶栏标题同步当前页（走查：通讯录标题仍显示“消息”） */
  var PAGE_TITLES = { '消息': '消息', '通讯录': '通讯录', '发现': '发现', '我': '我', '我的': '我' };
  function syncTitle() {
    var active = document.querySelector('.tabbar .active,.bottom-nav .active,.tab-bar .active,[aria-selected="true"]');
    var name = txt(active).replace(/[^一-龥]/g, '');
    var want = PAGE_TITLES[name]; if (!want) return;
    $$('header .title,.topbar .title,.page-title,#pageTitle,.nav-title').forEach(function (el) {
      var cur = txt(el);
      if (PAGE_TITLES[cur] && cur !== want) el.textContent = want;
    });
  }

  /* v187 AI 横条死入口：无可达功能时可关闭、不再误导可点（走查） */
  function aiBanner() {
    $$('[class*="ai-banner"],[class*="aiBanner"],.ai-bar,.smart-bar').forEach(function (el) {
      if (el.dataset.xc46) return; el.dataset.xc46 = 1;
      if (localStorage.getItem('xc46_ai_banner_off') === '1') { el.style.display = 'none'; return; }
      var btn = document.createElement('button');
      btn.className = 'xc-ai-banner-close'; btn.type = 'button';
      btn.setAttribute('aria-label', '关闭这条提示'); btn.textContent = '×';
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        el.style.display = 'none';
        try { localStorage.setItem('xc46_ai_banner_off', '1'); } catch (e) {}
      });
      el.appendChild(btn);
    });
  }

  /* v188 切页回顶 + 底导高亮与当前页一致（走查：继承滚动/刷新高亮停消息） */
  function tabSync() {
    $$('.tabbar a,.tabbar button,.bottom-nav a,.bottom-nav button').forEach(function (el) {
      if (el.dataset.xc46tab) return; el.dataset.xc46tab = 1;
      el.addEventListener('click', function () {
        setTimeout(function () {
          syncTitle();
          var name = txt(el).replace(/[^一-龥]/g, '');
          if (name !== '消息') { window.scrollTo(0, 0); $$('main,.page,.content').forEach(function (m) { m.scrollTop = 0; }); }
        }, 60);
      });
    });
    syncTitle();
  }

  /* v189 钱包弹窗：标题补齐、刷新不关弹窗、大额缩写+完整 title（走查） */
  function fmtBig(n) {
    var abs = Math.abs(n);
    if (abs >= 1e12) return '¥' + (n / 1e12).toFixed(2) + '万亿';
    if (abs >= 1e8) return '¥' + (n / 1e8).toFixed(2) + '亿';
    if (abs >= 1e4) return '¥' + (n / 1e4).toFixed(2) + '万';
    return null;
  }
  function walletFix() {
    $$('.wallet-modal,.wallet-sheet,.wallet-popup,[class*="wallet"] .modal-box').forEach(function (box) {
      if (!box.querySelector('h1,h2,h3,.modal-title,.sheet-title') && !box.querySelector('.xc-wallet-title')) {
        var h = document.createElement('div'); h.className = 'xc-wallet-title';
        h.textContent = '我的钱包';
        h.style.cssText = 'font-size:17px;font-weight:700;padding:16px 18px 4px';
        box.insertBefore(h, box.firstChild);
      }
      $$('button', box).forEach(function (b) {
        if (/刷新/.test(txt(b)) && !b.dataset.xc46) {
          b.dataset.xc46 = 1;
          b.addEventListener('click', function (ev) { ev.stopPropagation(); }, true);
        }
      });
    });
    $$('.wallet-balance,.balance-amount,.balance,[class*="balance"]').forEach(function (el) {
      var t = txt(el); var m = t.match(/¥?\s*([\d,]+\.\d{2}|[\d,]{7,})/);
      if (!m || el.dataset.xc46big === t) return;
      var n = parseFloat(m[1].replace(/,/g, ''));
      var short = fmtBig(n);
      if (short && t.length > 14) { el.dataset.xc46big = t; el.title = t; el.textContent = short; }
    });
  }

  /* v190 账单英文码中文映射（走查五码 + 二轮补全） */
  var BILL = { redpacket_claim: '领取红包', lottery_prize: '彩票中奖', stock_sell: '股票卖出',
    pay_shop: '商城消费', group_redpacket: '群红包', redpacket_send: '发红包', transfer_in: '转账收入',
    transfer_out: '转账支出', deposit_in: '存入', deposit_out: '取出', loan_borrow: '借款到账',
    loan_repay: '还款', interest: '利息', tax: '税费', fee: '手续费', refund: '退款',
    freeze: '冻结', unfreeze: '解冻', checkin: '签到奖励', shop_buy: '商城购买', stock_buy: '股票买入',
    lottery_buy: '彩票购买', scratch_prize: '刮刮乐中奖', wheel_prize: '转盘中奖', salary: '工资',
    recharge: '充值', withdraw: '提现', gift: '礼物', reward: '奖励', penalty: '扣款' };
  function billFix() {
    $$('td,li,.bill-item,.record-item,.wallet-record *').forEach(function (el) {
      if (el.children.length) return;
      var t = txt(el);
      if (BILL[t]) el.textContent = BILL[t];
      else { var m = t.match(/^([a-z]+_[a-z_]+)(\s.*)?$/); if (m && BILL[m[1]]) el.textContent = BILL[m[1]] + (m[2] || ''); }
    });
  }

  /* v191 我的页余额长期“加载中”超时人话（走查；不编造金额） */
  var balanceSeen = {};
  function balanceTimeout() {
    $$('*').forEach(function (el) {
      if (el.children.length) return;
      var t = txt(el);
      if (!/余额加载中|加载中…$/.test(t) || t.length > 20) return;
      var key = t;
      if (!balanceSeen[key]) balanceSeen[key] = Date.now();
      else if (Date.now() - balanceSeen[key] > 12000 && !el.dataset.xc46) {
        el.dataset.xc46 = 1;
        el.textContent = '余额暂时没加载出来，点钱包重试';
        el.title = '网络或服务暂时没返回，金额以钱包页为准';
      }
    });
  }

  /* v192 圣诞返回空圆补箭头（走查加强） */
  function christmasFix() {
    $$('.christmas-page .back-btn,.tree-page .back-btn,[class*="christmas"] [class*="back"],[class*="tree"] [class*="back"]').forEach(function (b) {
      if (!txt(b) && !b.querySelector('svg,img')) { b.textContent = '‹'; b.setAttribute('aria-label', '返回'); }
    });
  }

  /* v193 象棋进厅双错误：大厅已打开时抑制“操作失败”类重复 toast（走查） */
  var lastToast = { t: '', at: 0 };
  function toastGuard() {
    if (!window.toast || window.toast.__xc46) return;
    var orig = window.toast;
    var wrapped = function (msg) {
      var s = String(msg || ''); var now = Date.now();
      var hallOpen = !!document.querySelector('.chess-hall:not(.hidden),#chessHall:not(.hidden),[class*="chess"] .hall');
      if (hallOpen && /操作失败|数据加载失败/.test(s) && now - lastToast.at < 4000 && /操作失败|数据加载失败/.test(lastToast.t)) return;
      if (s === lastToast.t && now - lastToast.at < 2500) return;
      lastToast = { t: s, at: now };
      return orig.apply(this, arguments);
    };
    wrapped.__xc46 = 1; window.toast = wrapped;
  }

  /* v194 商城总数双显只留一处（走查 500 vs 513；保留列表区计数，藏页头重复计数） */
  function shopCount() {
    var hits = [];
    $$('*').forEach(function (el) {
      if (el.children.length) return;
      var m = txt(el).match(/^共\s*(\d+)\s*(件|个|款)?商品?$/);
      if (m) hits.push(el);
    });
    if (hits.length > 1) hits.slice(0, hits.length - 1).forEach(function (el) { el.style.display = 'none'; });
  }

  /* v195 云盘容量加载超时 + 文件区空状态（走查） */
  var driveSeen = 0;
  function driveFix() {
    var page = document.querySelector('.drive-page,.cloud-page,[class*="drive"],[class*="cloud-disk"]');
    if (!page) return;
    $$('*', page).forEach(function (el) {
      if (!el.children.length && /容量.*加载|加载.*容量/.test(txt(el))) {
        if (!driveSeen) driveSeen = Date.now();
        else if (Date.now() - driveSeen > 10000 && !el.dataset.xc46) {
          el.dataset.xc46 = 1; el.textContent = '容量暂时没加载出来，下拉或稍后再看，文件不受影响';
        }
      }
    });
    var list = page.querySelector('.file-list,.drive-list,ul');
    if (list && !list.children.length && !page.querySelector('.xc-state')) {
      var d = document.createElement('div'); d.className = 'xc-state'; d.dataset.kind = 'empty';
      var t = document.createElement('div'); t.className = 'xc-state-t'; t.textContent = '云盘还是空的';
      var s = document.createElement('div'); s.className = 'xc-state-d'; s.textContent = '点上传把文件放进来，手机电脑都能打开。';
      d.appendChild(t); d.appendChild(s); list.parentNode.insertBefore(d, list.nextSibling);
    }
  }

  /* v197 发现重复入口二轮去重 + 笔记缓存提示自动消失 + 开奖不可用人话（走查） */
  function discoverFix() {
    var seen = {};
    $$('.discover-item,.grid-item,.entry-item').forEach(function (el) {
      var name = txt(el).replace(/\s+/g, '').slice(0, 12);
      if (!name) return;
      var zone = el.closest('section,.card,.page') || document.body;
      var key = (zone.className || '') + '|' + name;
      if (seen[key]) el.style.display = 'none'; else seen[key] = 1;
    });
    $$('*').forEach(function (el) {
      if (el.children.length || el.dataset.xc46) return;
      var t = txt(el);
      if (/缓存数据|显示缓存/.test(t) && t.length < 40) {
        el.dataset.xc46 = 1;
        setTimeout(function () { el.style.transition = 'opacity .4s'; el.style.opacity = '0';
          setTimeout(function () { el.style.display = 'none'; }, 450); }, 3500);
      }
      if (/历史开奖.*(不可用|失败)|开奖记录.*(不可用|失败)/.test(t)) {
        el.dataset.xc46 = 1;
        el.textContent = '历史开奖暂时没加载出来，稍后下拉重试，不影响买新一期';
      }
    });
  }

  /* v198 头像破图首字占位（走查） */
  function avatarFix() {
    $$('img.avatar,img.avatar-img,.avatar img').forEach(function (img) {
      if (img.dataset.xc46) return; img.dataset.xc46 = 1;
      img.addEventListener('error', function () {
        img.classList.add('xc-img-broken');
        var name = (img.alt || '').trim();
        var host = img.parentNode;
        if (host && name && !host.querySelector('.xc-avatar-letter')) {
          var s = document.createElement('span'); s.className = 'xc-avatar-letter';
          s.textContent = name.slice(0, 1);
          s.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:100%;height:100%;font-weight:700';
          host.appendChild(s);
        }
      });
      if (img.complete && img.naturalWidth === 0 && img.src) img.dispatchEvent(new Event('error'));
    });
  }

  /* v199 关于页版本号走版本接口同步（走查：关于 v5.0.175 与线上不一致） */
  function versionSync() {
    if (window.__xc46ver) return; window.__xc46ver = 1;
    fetch('/api/version/current', { credentials: 'same-origin' }).then(function (r) { return r.json(); })
      .then(function (d) {
        var v = (d && (d.version || d.name || (d.data && (d.data.version || d.data.name)))) || '';
        if (!/^\d+\.\d+\.\d+$/.test(v)) return;
        $$('*').forEach(function (el) {
          if (el.children.length) return;
          var t = txt(el);
          if (/^v?\d+\.\d+\.\d+$/.test(t) && t.replace(/^v/, '') !== v && el.closest('[class*="about"],[class*="version"],.my-page,.profile')) {
            el.textContent = (t[0] === 'v' ? 'v' : '') + v;
          }
        });
      }).catch(function () {});
  }

  /* v200 三态：loading 超时转错误卡+重试（Rocket.Chat 五态） */
  var loadSeen = new WeakMap();
  function loadingTimeout() {
    $$('.loading,.spinner-wrap,[class*="loading"]').forEach(function (el) {
      if (el.offsetParent === null) return;
      if (!loadSeen.has(el)) { loadSeen.set(el, Date.now()); return; }
      if (Date.now() - loadSeen.get(el) > 15000 && !el.dataset.xc46) {
        el.dataset.xc46 = 1;
        var card = document.createElement('div'); card.className = 'xc-state'; card.dataset.kind = 'error';
        var t = document.createElement('div'); t.className = 'xc-state-t'; t.textContent = '这里没加载出来';
        var s = document.createElement('div'); s.className = 'xc-state-d';
        s.textContent = '可能是网络慢或服务忙。点下面重新加载，其他页面不受影响。';
        var b = document.createElement('button'); b.type = 'button'; b.textContent = '重新加载';
        b.addEventListener('click', function () { location.reload(); });
        card.appendChild(t); card.appendChild(s); card.appendChild(b);
        el.parentNode && el.parentNode.insertBefore(card, el.nextSibling);
        el.style.display = 'none';
      }
    });
  }

  /* v201 顶栏滚动边缘 */
  function scrollEdge() {
    var on = window.scrollY > 8;
    document.documentElement.classList.toggle('xc-scrolled', on);
  }
  window.addEventListener('scroll', scrollEdge, { passive: true });

  /* v202/v203 弹窗 aria + 焦点陷阱 + 关闭回退 */
  var lastFocus = null;
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button,a,[role="button"]');
    if (b) lastFocus = b;
  }, true);
  function modalFix() {
    $$('.modal:not(.hidden),.dialog:not(.hidden),.sheet:not(.hidden)').forEach(function (m) {
      if (m.dataset.xc46) return; m.dataset.xc46 = 1;
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      var first = m.querySelector('button,input,textarea,select,a[href]');
      if (first && !m.contains(document.activeElement)) { try { first.focus({ preventScroll: true }); } catch (e) {} }
    });
  }
  document.addEventListener('keydown', function (ev) {
    var open = $$('.modal:not(.hidden),.dialog:not(.hidden),.sheet:not(.hidden)').filter(function (m) { return m.offsetParent !== null; });
    var top = open[open.length - 1];
    if (ev.key === 'Escape' && top) {
      var close = top.querySelector('.close,.xbtn,[aria-label="关闭"]');
      if (close) close.click();
      if (lastFocus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
    }
    if (ev.key === 'Tab' && top) {
      var f = $$('button,input,textarea,select,a[href],[tabindex]', top).filter(function (e) { return e.offsetParent !== null && !e.disabled; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    }
  });

  /* v204 底导量高写变量 */
  function tabbarHeight() {
    var bar = document.querySelector('.tabbar,.bottom-nav,.tab-bar');
    if (bar && bar.offsetParent !== null) {
      document.body.classList.add('xc-has-tabbar');
      document.documentElement.style.setProperty('--xc-tabbar-h', bar.offsetHeight + 'px');
    } else document.body.classList.remove('xc-has-tabbar');
  }

  /* v205 行情原地改数只变字色 */
  var priceSeen = new WeakMap();
  function priceFlash() {
    $$('.price,.quote,.stock-price,.market-num').forEach(function (el) {
      var n = parseFloat(txt(el).replace(/[^0-9.\-]/g, ''));
      if (isNaN(n)) return;
      var prev = priceSeen.get(el);
      if (prev !== undefined && n !== prev) {
        el.classList.remove('xc-num-up', 'xc-num-down');
        el.classList.add(n > prev ? 'xc-num-up' : 'xc-num-down');
      }
      priceSeen.set(el, n);
    });
  }

  /* v206 聊天看历史新消息胶囊，不拽底 */
  function chatPill() {
    var box = document.querySelector('.chat-messages,.msg-list,#msgList,.messages');
    if (!box || box.dataset.xc46) return; box.dataset.xc46 = 1;
    var count = box.children.length;
    new MutationObserver(function () {
      var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
      if (box.children.length > count && !nearBottom && !document.querySelector('.xc-newmsg')) {
        var b = document.createElement('button'); b.className = 'xc-newmsg'; b.type = 'button';
        b.textContent = '有新消息，点这里看';
        b.addEventListener('click', function () { box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); b.remove(); });
        document.body.appendChild(b);
        setTimeout(function () { b.remove(); }, 8000);
      }
      count = box.children.length;
    }).observe(box, { childList: true });
  }

  /* v207 钱包余额更新时间 */
  var balSeen = new WeakMap();
  function balanceTime() {
    $$('.wallet-balance,.balance-amount').forEach(function (el) {
      var t = txt(el);
      if (balSeen.get(el) === t) return;
      balSeen.set(el, t);
      if (!el.parentNode || el.parentNode.querySelector('.xc-balance-time')) return;
      var s = document.createElement('span'); s.className = 'xc-balance-time'; s.textContent = '刚刚更新';
      el.parentNode.appendChild(s);
    });
  }

  /* v208 搜索清空钮 + Esc */
  function searchClear() {
    $$('input[type="search"],input[placeholder*="搜索"]').forEach(function (inp) {
      if (inp.dataset.xc46) return; inp.dataset.xc46 = 1;
      var wrap = inp.parentNode;
      if (wrap && getComputedStyle(wrap).position === 'static') wrap.classList.add('xc-search-wrap');
      var b = document.createElement('button'); b.className = 'xc-search-clear'; b.type = 'button';
      b.setAttribute('aria-label', '清空搜索'); b.textContent = '×'; b.style.display = 'none';
      inp.addEventListener('input', function () { b.style.display = inp.value ? '' : 'none'; });
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && inp.value) { inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      });
      b.addEventListener('click', function () {
        inp.value = ''; b.style.display = 'none';
        inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus();
      });
      wrap && wrap.appendChild(b);
    });
  }

  /* v209 空卡隐藏（去冗余） */
  function emptyCards() {
    $$('.card,.list-card,.panel-card').forEach(function (c) {
      if (!txt(c) && !c.querySelector('img,button,input,svg,video')) c.classList.add('xc-empty-card');
    });
  }

  /* v210 toast 上限 3 条 */
  function toastCap() {
    var wrap = document.querySelector('.toast-wrap,.toast-container');
    if (!wrap) return;
    var items = $$('.toast', wrap);
    items.slice(0, Math.max(0, items.length - 3)).forEach(function (t) { t.remove(); });
  }

  /* v211 重复返回钮只留一个（去冗余） */
  function dupBack() {
    $$('header,.topbar,.page-head').forEach(function (head) {
      var backs = $$('button,a', head).filter(function (b) {
        return /返回/.test(b.getAttribute('aria-label') || '') || txt(b) === '‹';
      });
      backs.slice(1).forEach(function (b) { b.classList.add('xc-dup-back'); });
    });
  }

  /* v212 图片 lazy + 长文 title */
  function mediaFix() {
    $$('img:not([loading])').forEach(function (img) {
      if (!img.closest('header,.topbar')) { img.loading = 'lazy'; img.decoding = 'async'; }
    });
    $$('.title,.name,.nickname,.file-name,.goods-title').forEach(function (el) {
      var t = txt(el);
      if (t.length > 18 && !el.title) el.title = t;
    });
  }

  function run() {
    try { toastGuard(); } catch (e) {}
    [syncTitle, aiBanner, tabSync, walletFix, billFix, balanceTimeout, christmasFix,
     shopCount, driveFix, discoverFix, avatarFix, versionSync, loadingTimeout,
     modalFix, tabbarHeight, priceFlash, chatPill, balanceTime, searchClear,
     emptyCards, toastCap, dupBack, mediaFix].forEach(function (fn) {
      try { fn(); } catch (e) {}
    });
  }
  var timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(run, 350); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(run, 4000);
})();
