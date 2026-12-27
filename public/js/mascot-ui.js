/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
   (v1.8.0) 奶喵双吉祥物 · 全场景落位层
   依赖 mascot.js 的 window.XCMascot。只做装饰与入口注入，
   不改业务逻辑；所有注入内容均为自有静态 SVG/文案。
   场景：登录/注册、启动层、空状态、设置入口+吉祥物页、
   「我的」角落、聊天贴纸入口、Toast、签到卡、关于页。
   ============================================================ */
(function () {
  'use strict';
  function M() { return window.XCMascot; }
  function slot(pose, size, cls) {
    var s = document.createElement('span');
    s.className = 'xc-mascot-slot ' + (cls || '');
    s.setAttribute('data-mascot-slot', pose);
    if (size) { s.style.width = size + 'px'; s.style.height = size + 'px'; }
    if (M()) M().mount(s, pose);
    return s;
  }

  /* ---------- 登录 / 注册页：企鹅图换吉祥物 ---------- */
  function authMascot() {
    var img = document.querySelector('.auth-penguin');
    if (!img || img.dataset.xcMascotDone) return;
    img.dataset.xcMascotDone = '1';
    var wrap = document.createElement('div');
    wrap.className = 'xc-auth-mascot';
    wrap.appendChild(slot('wave', 112));
    img.parentNode.insertBefore(wrap, img);
    img.style.display = 'none';
  }

  /* ---------- 图标跟随吉祥物（favicon/触摸图标/登录/关于） ----------
     (v1.10) 首帧已由 index.html 内联脚本按本地选择定版，这里只负责切换后同步；
     自定义形象用本地 dataURL（旧代码拼 icon-custom.svg 是不存在的路径）。 */
  /* (v1.17.4) 奶蛙开启时图标以奶蛙为准：mascot.js 的 id 仍是奶喵/蓝豆，
     旧版 change 监听无条件按 M().get() 切图标，会把奶蛙桌面图标切回去造成脱节。 */
  function frogOn() {
    try {
      if (document.documentElement.dataset.mascot === 'naiwa') return true;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (/^xc_v113_mascot_/.test(k) && localStorage.getItem(k) === 'naiwa') return true;
      }
    } catch (e) {}
    return false;
  }
  function iconUrl() {
    if (frogOn()) return '/img/mascot/icon-naiwa.webp'; // (性能优化7) 同图 WebP 编码
    if (!M()) return '/img/mascot/icon-naimiao.svg';
    if (M().get() === 'custom') {
      try {
        var uid = (window.__xcMascotBoot && window.__xcMascotBoot.uid) || 'guest';
        var v = localStorage.getItem('xc_mascot_custom_' + uid) || '';
        if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
      } catch (e) {}
      return '/img/mascot/icon-naimiao.svg';
    }
    return '/img/mascot/icon-' + M().get() + '.svg';
  }
  var lastBootIcon = '';
  function bootIcon() {
    var url = iconUrl();
    if (url === lastBootIcon) return; /* (v1.17.4) diff 守卫：图标没变绝不重复写 DOM/切 alias */
    lastBootIcon = url;
    ['xcFavicon', 'xcTouchIcon'].forEach(function (id) {
      var el = document.getElementById(id); if (el && el.getAttribute('href') !== url) el.href = url;
    });
    document.querySelectorAll('.auth-penguin, .about38-mascot').forEach(function (img) {
      if (img.getAttribute('src') !== url) img.src = url;
    });
    if (window.__xcMascotBoot) { window.__xcMascotBoot.icon = url; window.__xcMascotBoot.id = frogOn() ? 'naiwa' : (M() ? M().get() : 'naimiao'); }
  }

  /* ---------- 空状态增强：.empty-tip 前置吉祥物 ---------- */
  var POSE_BY_TEXT = [
    [/会话|消息/, 'empty'], [/好友|联系人/, 'wave'], [/动态|笔记|作品/, 'think'],
    [/收藏/, 'happy'], [/通知/, 'wave'], [/搜索|没有找到/, 'think'],
    [/留言/, 'cute'], [/相册|照片/, 'melon'], [/群聊/, 'happy']
  ];
  function enhanceEmpty(root) {
    (root || document).querySelectorAll('.empty-tip:not([data-xc-mascot])').forEach(function (el) {
      el.dataset.xcMascot = '1';
      var pose = 'empty', t = el.textContent || '';
      for (var i = 0; i < POSE_BY_TEXT.length; i++) if (POSE_BY_TEXT[i][0].test(t)) { pose = POSE_BY_TEXT[i][1]; break; }
      el.classList.add('xc-empty-tip');
      el.insertBefore(slot(pose, 84, 'xc-empty-mascot'), el.firstChild);
    });
  }

  /* ---------- Toast 小图标 ---------- */
  function toastIcon() {
    var el = document.getElementById('toast');
    if (!el || el.dataset.xcMascot) return;
    el.dataset.xcMascot = '1';
    el.classList.add('xc-toast');
    el.insertBefore(slot('happy', 22, 'xc-toast-mascot'), el.firstChild);
    /* toast() 用 textContent 赋值会清掉子节点，监听后补回 */
    new MutationObserver(function () {
      if (!el.querySelector('.xc-toast-mascot')) el.insertBefore(slot('happy', 22, 'xc-toast-mascot'), el.firstChild);
    }).observe(el, { childList: true });
  }

  /* ---------- 设置入口 + 吉祥物选择页 ---------- */
  function buildEntry() {
    var anchor = document.getElementById('xcThemeEntry') || document.getElementById('accentRow');
    if (!anchor || document.getElementById('xcMascotEntry')) return;
    var host = anchor.closest('.wx-row') || anchor;
    var entry = document.createElement('div');
    entry.id = 'xcMascotEntry';
    entry.className = 'wx-row set-line';
    entry.style.cursor = 'pointer';
    var label = document.createElement('span'); label.className = 'wx-row-label'; label.textContent = '吉祥物';
    var flex = document.createElement('span'); flex.className = 'wx-flex';
    var thumb = slot('wave', 26, 'xc-entry-thumb');
    var name = document.createElement('span');
    name.id = 'xcMascotEntryName';
    name.style.cssText = 'color:var(--muted); font-size:13px; margin-left:4px;';
    var arr = document.createElement('span'); arr.className = 'wx-arr'; arr.textContent = '›';
    entry.append(label, flex, thumb, name, arr);
    entry.onclick = function () { if (window.switchNav) window.switchNav('mascot'); };
    host.parentNode.insertBefore(entry, host.nextSibling);
    refreshEntryName();
  }
  function refreshEntryName() {
    var n = document.getElementById('xcMascotEntryName');
    if (n && M()) n.textContent = M().get() === 'landou' ? '蓝豆' : (M().get() === 'custom' ? '自定义' : '奶喵');
  }

  function buildPage() {
    if (document.getElementById('pageMascot')) return;
    var anchor = document.getElementById('pageSettingsDetail');
    if (!anchor || !anchor.parentNode) return;
    var page = document.createElement('div');
    page.id = 'pageMascot';
    page.className = 'page hidden scroll-page';
    page.innerHTML =
      '<div class="wx-topbar"><button type="button" class="pg-back xc-m-back" aria-label="返回">‹</button>' +
      '<span class="wx-topbar-title">吉祥物</span><span class="wx-flex"></span>' +
      '<button type="button" class="pg-x xc-m-back" title="关闭">✕</button></div>' +
      '<p class="xc-theme-desc">选一只小伙伴陪你聊天。它会出现在登录页、空状态、签到和聊天贴纸里，桌面图标也会跟着换。选择保存在本机当前账号下，切换立即生效。</p>' +
      '<div class="xc-mascot-pick"></div>' +
      '<div class="set-group-title">装饰</div><div class="set-group">' +
      '<div class="wx-row set-line"><span class="wx-row-label">显示吉祥物装饰</span><span class="wx-flex"></span>' +
      '<button type="button" class="ghost small" id="xcDecorToggle">开</button></div></div>' +
      '<p class="xc-theme-desc" style="margin-top:14px;">关掉装饰后，角落小图和空状态插画会隐藏，聊天与功能不受影响。</p>';
    anchor.parentNode.insertBefore(page, anchor.nextSibling);
    page.querySelectorAll('.xc-m-back').forEach(function (b) {
      b.onclick = function () { if (window.switchNav) window.switchNav('settingsdetail'); };
    });
    var pick = page.querySelector('.xc-mascot-pick');
    [['naimiao', '奶喵', '粉蝴蝶结白猫，甜系陪伴'], ['landou', '蓝豆', '蓝耳圆脸小猫，夏日西瓜']].forEach(function (it) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'xc-mascot-card';
      card.setAttribute('data-xc-mascot-pick', it[0]);
      var pic = document.createElement('span'); pic.className = 'xc-mascot-card-pic';
      if (M()) pic.innerHTML = M().svgFor(it[0], 'wave', 96);
      var nm = document.createElement('span'); nm.className = 'xc-mascot-card-name'; nm.textContent = it[1];
      var ds = document.createElement('span'); ds.className = 'xc-mascot-card-desc'; ds.textContent = it[2];
      var ck = document.createElement('span'); ck.className = 'xc-mascot-card-check'; ck.textContent = '✓';
      card.append(pic, nm, ds, ck);
      card.onclick = function () {
        if (!M()) return;
        if (M().set(it[0]) === false) { if (window.toast) toast('站长已关闭吉祥物切换'); return; }
        if (window.toast) toast('吉祥物已换为' + it[1]);
        markPick();
      };
      pick.appendChild(card);
    });
    /* 自定义形象：上传自己手机里的图片（本地存储，按账号隔离） */
    var customCard = document.createElement('button');
    customCard.type = 'button';
    customCard.className = 'xc-mascot-card xc-mascot-card-custom';
    customCard.setAttribute('data-xc-mascot-pick', 'custom');
    var cpic = document.createElement('span'); cpic.className = 'xc-mascot-card-pic'; cpic.id = 'xcCustomPic';
    var cnm = document.createElement('span'); cnm.className = 'xc-mascot-card-name'; cnm.textContent = '自定义形象';
    var cds = document.createElement('span'); cds.className = 'xc-mascot-card-desc'; cds.textContent = '上传你手机里的图片当吉祥物';
    var cck = document.createElement('span'); cck.className = 'xc-mascot-card-check'; cck.textContent = '✓';
    customCard.append(cpic, cnm, cds, cck);
    pick.appendChild(customCard);
    var fileIn = document.createElement('input');
    fileIn.type = 'file'; fileIn.accept = 'image/png,image/jpeg,image/webp'; fileIn.hidden = true;
    page.appendChild(fileIn);
    function refreshCustomPic() {
      cpic.innerHTML = (M() && M().hasCustom && M().hasCustom())
        ? M().svgFor('custom', 'wave', 96)
        : '<span class="xc-custom-plus">＋</span>';
    }
    refreshCustomPic();
    customCard.onclick = function () {
      if (M() && M().hasCustom && M().hasCustom() && M().get() !== 'custom') {
        if (M().set('custom') === false) { if (window.toast) toast('站长已关闭吉祥物切换'); return; }
        if (window.toast) toast('吉祥物已换为自定义形象'); markPick(); return;
      }
      fileIn.click();
    };
    fileIn.onchange = function () {
      var f = fileIn.files && fileIn.files[0]; fileIn.value = '';
      if (!f) return;
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { if (window.toast) toast('只支持 PNG / JPG / WebP 图片'); return; }
      if (f.size > 8 * 1024 * 1024) { if (window.toast) toast('图片太大了，换一张 8MB 以内的'); return; }
      var img = new Image();
      img.onload = function () {
        /* 居中裁方 + 压缩到 512，本地存储不占空间 */
        var side = Math.min(img.naturalWidth, img.naturalHeight);
        var cv = document.createElement('canvas'); cv.width = cv.height = 512;
        cv.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 512, 512);
        URL.revokeObjectURL(img.src);
        var url = cv.toDataURL('image/webp', 0.85);
        if (url.indexOf('data:image/webp') !== 0) url = cv.toDataURL('image/jpeg', 0.85);
        if (M() && M().setCustom(url)) {
          refreshCustomPic(); markPick();
          if (window.toast) toast('自定义形象已生效，全场景都换好啦');
        } else if (window.toast) toast('这张图没存下，换一张试试');
      };
      img.onerror = function () { if (window.toast) toast('图片读不出来，换一张试试'); };
      img.src = URL.createObjectURL(f);
    };
    var restoreRow = document.createElement('div');
    restoreRow.className = 'xc-custom-restore';
    var restoreBtn = document.createElement('button');
    restoreBtn.type = 'button'; restoreBtn.className = 'ghost small'; restoreBtn.textContent = '删除自定义图，恢复奶喵';
    restoreBtn.onclick = function () {
      if (M() && M().clearCustom) M().clearCustom();
      refreshCustomPic(); markPick();
      if (window.toast) toast('已恢复奶喵');
    };
    var pinBtn = document.createElement('button');
    pinBtn.type = 'button'; pinBtn.className = 'ghost small'; pinBtn.textContent = '把自定义图钉到桌面当图标';
    pinBtn.onclick = function () {
      var url = '';
      try { url = localStorage.getItem('xc_mascot_custom_' + (window.me && me.id ? me.id : 'guest')) || ''; } catch (e) {}
      if (!url) { if (window.toast) toast('先上传一张自定义图'); return; }
      var ok = false;
      try { ok = !!(window.XCBridge && XCBridge.pinCustomIconShortcut && XCBridge.pinCustomIconShortcut(url) === 'ok'); } catch (e) {}
      if (window.toast) toast(ok ? '已请求添加桌面图标，在弹窗里确认' : '这个启动器不支持钉图标，App 内形象已生效');
    };
    restoreRow.append(restoreBtn, pinBtn);
    pick.parentNode.insertBefore(restoreRow, pick.nextSibling);

    /* 图标库 + 主题包（后台上架，用户选用/下载） */
    var libBox = document.createElement('div');
    libBox.innerHTML = '<div class="set-group-title">图标库</div><div class="xc-lib-grid" id="xcIconLib"><p class="xc-theme-desc">加载中…</p></div>' +
      '<div class="set-group-title">主题包</div><div id="xcThemeLib"><p class="xc-theme-desc">加载中…</p></div>' +
      '<div class="set-group-title">已下载主题</div><div id="xcThemeMine"></div>';
    pick.parentNode.insertBefore(libBox, pick.nextSibling.nextSibling);
    function myThemes() {
      try { return JSON.parse(localStorage.getItem('xc_theme_packs') || '[]'); } catch (e) { return []; }
    }
    function saveMyThemes(list) { try { localStorage.setItem('xc_theme_packs', JSON.stringify(list)); } catch (e) {} }
    function applyThemePack(t) {
      var root = document.documentElement;
      if (/^#[0-9a-fA-F]{6}$/.test(t.accent || '')) root.style.setProperty('--xc-mascot-accent', t.accent);
      if (/^#[0-9a-fA-F]{6}$/.test(t.bg_tint || '')) root.style.setProperty('--xc-theme-bg-tint', t.bg_tint);
      root.dataset.mascotDecorStyle = t.decor || 'paw';
      if (M() && (t.mascot === 'naimiao' || t.mascot === 'landou')) M().set(t.mascot);
      try { localStorage.setItem('xc_theme_pack_active', JSON.stringify(t)); } catch (e) {}
    }
    window.__xcApplyThemePack = applyThemePack;
    try { var __at2 = JSON.parse(localStorage.getItem('xc_theme_pack_active') || 'null'); if (__at2) applyThemePack(__at2); } catch (e) {}
    function renderMine() {
      var box = libBox.querySelector('#xcThemeMine');
      var list = myThemes();
      box.innerHTML = list.length ? '' : '<p class="xc-theme-desc">还没有下载主题，在上面挑一个吧。</p>';
      list.forEach(function (t) {
        var row = document.createElement('div'); row.className = 'xc-theme-row';
        var dot = document.createElement('span'); dot.className = 'xc-theme-dot';
        dot.style.background = /^#[0-9a-fA-F]{6}$/.test(t.accent || '') ? t.accent : '#ccc';
        var nm = document.createElement('span'); nm.className = 'xc-theme-name'; nm.textContent = t.name;
        var use = document.createElement('button'); use.type = 'button'; use.className = 'primary small'; use.textContent = '应用';
        use.onclick = function () { applyThemePack(t); markPick(); if (window.toast) toast('主题「' + t.name + '」已应用'); };
        var del = document.createElement('button'); del.type = 'button'; del.className = 'ghost small'; del.textContent = '删除';
        del.onclick = function () {
          saveMyThemes(myThemes().filter(function (x) { return x.id !== t.id; }));
          renderMine(); if (window.toast) toast('已删除主题「' + t.name + '」');
        };
        row.append(dot, nm, use, del); box.appendChild(row);
      });
      var reset = document.createElement('button');
      reset.type = 'button'; reset.className = 'ghost small'; reset.textContent = '恢复默认主题';
      reset.onclick = function () {
        document.documentElement.style.removeProperty('--xc-mascot-accent');
        document.documentElement.style.removeProperty('--xc-theme-bg-tint');
        try { localStorage.removeItem('xc_theme_pack_active'); } catch (e) {}
        if (window.toast) toast('已恢复默认主题');
      };
      box.appendChild(reset);
    }
    renderMine();
    fetch('/api/mascot/library').then(function (r) { return r.json(); }).then(function (d) {
      var data = (d && d.data) || d || {};
      var ig = libBox.querySelector('#xcIconLib');
      ig.innerHTML = (data.icons && data.icons.length) ? '' : '<p class="xc-theme-desc">站长还没上架图标，先用奶喵和蓝豆吧。</p>';
      (data.icons || []).forEach(function (ic) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'xc-lib-icon'; b.title = ic.name;
        var img = document.createElement('img'); img.src = ic.image; img.alt = ic.name;
        var nm = document.createElement('span'); nm.textContent = ic.name;
        b.append(img, nm);
        b.onclick = function () {
          if (M() && M().setCustom(ic.image)) {
            refreshCustomPic(); markPick();
            if (window.toast) toast('图标已换为「' + ic.name + '」');
          } else if (window.toast) toast('这个图标没换上，再试一次');
        };
        ig.appendChild(b);
      });
      var tg = libBox.querySelector('#xcThemeLib');
      tg.innerHTML = (data.themes && data.themes.length) ? '' : '<p class="xc-theme-desc">站长还没上架主题包。</p>';
      (data.themes || []).forEach(function (t) {
        var row = document.createElement('div'); row.className = 'xc-theme-row';
        if (t.preview) { var img = document.createElement('img'); img.src = t.preview; img.className = 'xc-theme-prev'; row.appendChild(img); }
        var dot = document.createElement('span'); dot.className = 'xc-theme-dot';
        dot.style.background = /^#[0-9a-fA-F]{6}$/.test(t.accent || '') ? t.accent : '#ccc';
        var nm = document.createElement('span'); nm.className = 'xc-theme-name';
        nm.textContent = t.name + ' · 下载 ' + (t.downloads || 0);
        var dl = document.createElement('button'); dl.type = 'button'; dl.className = 'primary small'; dl.textContent = '下载并应用';
        dl.onclick = function () {
          dl.disabled = true; dl.textContent = '下载中…';
          fetch('/api/mascot/themes/' + t.id + '/download', { method: 'POST' })
            .then(function (r) { return r.json(); })
            .then(function (res) {
              var theme = (res && res.data && res.data.theme) || t;
              var list = myThemes().filter(function (x) { return x.id !== theme.id; });
              list.push(theme); saveMyThemes(list);
              applyThemePack(theme); renderMine(); markPick();
              dl.textContent = '已应用 ✓';
              if (window.toast) toast('主题「' + theme.name + '」下载完成，已应用');
            })
            .catch(function () { dl.disabled = false; dl.textContent = '下载并应用'; if (window.toast) toast('下载失败，检查网络再试'); });
        };
        row.append(dot, nm, dl); tg.appendChild(row);
      });
    }).catch(function () {
      libBox.querySelector('#xcIconLib').innerHTML = '<p class="xc-theme-desc">图标库加载失败，稍后再来。</p>';
      libBox.querySelector('#xcThemeLib').innerHTML = '<p class="xc-theme-desc">主题包加载失败，稍后再来。</p>';
    });

    var tgl = page.querySelector('#xcDecorToggle');
    function refreshToggle() {
      var off = document.documentElement.dataset.mascotDecor === 'off';
      tgl.textContent = off ? '关' : '开';
    }
    tgl.onclick = function () {
      if (M() && M().setDecor) M().setDecor(document.documentElement.dataset.mascotDecor === 'off');
      refreshToggle();
    };
    refreshToggle();
    markPick();
  }
  function markPick() {
    var page = document.getElementById('pageMascot');
    if (!page || !M()) return;
    page.querySelectorAll('[data-xc-mascot-pick]').forEach(function (c) {
      c.classList.toggle('on', c.getAttribute('data-xc-mascot-pick') === M().get());
    });
  }

  /* ---------- 「我的」页角落 + 签到卡 + 关于页 ---------- */
  function corners() {
    var me = document.querySelector('#pageSettings .me-head, .me-head37, #meHead');
    if (me && !me.querySelector('.xc-mascot-corner')) {
      me.style.position = me.style.position || 'relative';
      me.appendChild(slot('cute', 54, 'xc-mascot-corner'));
    }
    var card = document.querySelector('.checkin-card');
    if (card && !card.querySelector('.xc-checkin-mascot')) {
      card.style.position = card.style.position || 'relative';
      card.appendChild(slot('melon', 64, 'xc-checkin-mascot'));
    }
  }

  /* ---------- 聊天贴纸入口：表情面板顶部吉祥物贴纸条 ---------- */
  function stickerBar() {
    var panel = document.getElementById('emojiPanel');
    if (!panel || panel.querySelector('.xc-sticker-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'xc-sticker-bar';
    ['wave', 'happy', 'cute', 'melon', 'sleep', 'think'].forEach(function (pose) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'xc-sticker-btn'; b.title = '发送吉祥物贴纸';
      b.appendChild(slot(pose, 44));
      b.onclick = function () { sendSticker(pose); };
      bar.appendChild(b);
    });
    panel.insertBefore(bar, panel.firstChild);
  }
  function sendSticker(pose) {
    if (!M()) return;
    /* 静态贴纸文件（构建时由 mascot.js 导出），走现有 sticker 消息通道 */
    var url = M().get() === 'custom' ? '/img/mascot/sticker-naimiao-' + pose + '.svg' : '/img/mascot/sticker-' + M().get() + '-' + pose + '.svg';
    if (typeof window.sendSticker === 'function') { window.sendSticker(url); return; }
    if (window.toast) toast('先打开一个会话，再发贴纸吧');
  }

  /* ---------- 导航注册：switchNav('mascot') ---------- */
  function hookNav() {
    if (typeof window.switchNav !== 'function' || window.switchNav.__xcMascot) return;
    var orig = window.switchNav;
    var wrapped = function (name) {
      if (name === 'mascot') {
        buildPage();
        document.querySelectorAll('.page').forEach(function (p) { p.classList.add('hidden'); });
        var page = document.getElementById('pageMascot');
        if (page) { page.classList.remove('hidden'); page.scrollTop = 0; markPick(); }
        return;
      }
      /* (v1.14.4) 离开吉祥物页去任何页面先隐藏它，绝不与设置页叠层 */
      var mp = document.getElementById('pageMascot');
      if (mp) mp.classList.add('hidden');
      return orig.apply(this, arguments);
    };
    wrapped.__xcMascot = true;
    window.switchNav = wrapped;
  }

  function aboutMascot() {
    document.querySelectorAll('.about38-mascot').forEach(function (img) {
      if (img.dataset.xcMascotDone) return;
      img.dataset.xcMascotDone = '1';
      var wrap = document.createElement('span');
      wrap.className = 'xc-about-mascot';
      wrap.appendChild(slot('wave', 88));
      img.parentNode.insertBefore(wrap, img);
      img.style.display = 'none';
    });
    bootIcon();
  }

  function init() {
    if (!M()) return;
    M().init();
    try { var __at = JSON.parse(localStorage.getItem('xc_theme_pack_active') || 'null'); if (__at && window.__xcApplyThemePack) window.__xcApplyThemePack(__at); } catch (e) {}
    bootIcon(); authMascot(); aboutMascot(); toastIcon(); buildEntry(); corners(); stickerBar(); hookNav();
    /* (v1.16.4) 吉祥物页构建（含 /api/mascot/library 请求）不在启动期
     * 做：hookNav 在用户进吉祥物页时本就会 buildPage，这里只空闲预建。 */
    setTimeout(function () {
      if (window.requestIdleCallback) requestIdleCallback(buildPage, { timeout: 5000 });
      else buildPage();
    }, 6000);
    enhanceEmpty(document);
    /* (v1.10) 只在新增节点可能含吉祥物落位点时才扫描，避免列表追加/消息渲染时全页 querySelectorAll */
    var scheduled = false;
    new MutationObserver(function (muts) {
      if (scheduled) return;
      var relevant = false;
      for (var i = 0; i < muts.length && !relevant; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if ((n.matches && n.matches('.empty-tip, .auth-penguin, .about38-mascot, #emojiPanel, .me-head, .checkin-card'))
            || (n.querySelector && n.querySelector('.empty-tip, .auth-penguin, .about38-mascot, #emojiPanel, .checkin-card'))) {
            relevant = true; break;
          }
        }
      }
      if (!relevant) return;
      scheduled = true;
      setTimeout(function () {
        scheduled = false;
        enhanceEmpty(document); authMascot(); aboutMascot(); buildEntry(); corners(); stickerBar(); hookNav();
      }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('xc-mascot-change', function () {
      refreshEntryName(); markPick(); bootIcon();
      /* 桌面图标跟随（APK 原生桥）：奶蛙开启时不切回底层吉祥物；已是目标图标绝不重复切 alias */
      try {
        var want = frogOn() ? 'naiwa' : (M() ? M().get() : 'naimiao');
        var cur = (window.XCBridge && XCBridge.getMascotIcon) ? XCBridge.getMascotIcon() : '';
        if (window.XCBridge && XCBridge.setMascotIcon && cur !== want) XCBridge.setMascotIcon(want);
      } catch (e) {}
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
