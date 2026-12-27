/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-update / v1.10.2) App 检查更新（前台与后台共用一份逻辑）
 * - 当前版本单一事实源：APK 内 = 原生桥读到的真实包版本（app-bootstrap 注入
 *   window.__XC_VERSION__，source=native）；网页版/桥不可用 = 服务端
 *   /api/version/current。任何地方不得写死版本号。
 * - 启动每日静默检查一次：有更新 → 关于入口红点；强制更新 → 直接弹窗且不可关闭。
 * - 下载：App 内走原生下载通道（MainActivity 拦截 /api/app/download/ 走代理下载到系统下载目录）；
 *   浏览器走普通附件下载。 */
(function () {
  'use strict';
  var isAdminPage = (location.pathname || '').indexOf('/admin') === 0;
  var appType = isAdminPage ? 'admin' : 'user';
  function curVer() { return window.__XC_VERSION__ || { code: 0, name: '', app: appType, inApp: false }; }
  function curCode() { var v = curVer(); return v.inApp && v.source === 'native' ? (v.code || 0) : 0; }
  function verLabel() { var v = curVer(); return v.name ? ('v' + v.name) : '—'; }

  function $(s, r) { return (r || document).querySelector(s); }
  function $all(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function toastMsg(msg) {
    if (typeof window.toast === 'function') { window.toast(msg); return; }
    var t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);z-index:2147483647;background:rgba(20,22,28,.92);color:#fff;font-size:13.5px;padding:10px 18px;border-radius:10px;max-width:82vw;text-align:center';
    document.body.appendChild(t);
    setTimeout(function () { try { t.remove(); } catch (e) {} }, 2400);
  }
  function fmtSize(n) {
    if (!n) return '';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }
  function todayKey() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

  /* ---------- 版本号展示 ---------- */
  function paintVersionLabels() {
    var v = curVer(), label = verLabel();
    $all('[data-xc-version-label]').forEach(function (el) { el.textContent = label; });
    var sub = $('[data-xc-version-sub]');
    if (sub) sub.textContent = v.name ? ('小聊 ' + label) : '小聊';
    var map = $('[data-xc-version-map]');
    if (map) map.textContent = v.inApp
      ? ('小聊 App ' + label + '（内置版）· 服务器 example.com')
      : ('小聊 Web 版 ' + label + ' · 服务器 example.com');
    var rowCur = document.querySelector('#xcUpdateRow [data-xc-cur]');
    if (rowCur) rowCur.textContent = '当前 ' + label;
  }
  /* 网页版/桥不可用：向服务端要当前版本（单一事实源 src/version.js） */
  function ensureServerVersion() {
    var v = curVer();
    if (v.name && v.source === 'native') return Promise.resolve(v);
    return fetch('/api/version/current', { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var data = (d && d.data) || {};
        if (data.name) {
          window.__XC_VERSION__ = { code: Number(data.code) || 0, name: String(data.name),
            app: appType, inApp: !!v.inApp, source: 'server' };
          paintVersionLabels();
          if (typeof window.renderAbout38 === 'function') window.renderAbout38();
        }
        return curVer();
      }).catch(function () { return curVer(); });
  }
  window.xcEnsureVersion = ensureServerVersion;

  /* ---------- 红点 ---------- */
  function setDot(on) {
    try {
      if (on) localStorage.setItem('xc_update_dot', '1'); else localStorage.removeItem('xc_update_dot');
    } catch (e) {}
    $all('[onclick="openAbout38()"], #xcUpdateRow').forEach(function (row) {
      var dot = row.querySelector('.xc-up-dot');
      if (on && !dot) {
        dot = document.createElement('i');
        dot.className = 'xc-up-dot';
        dot.style.cssText = 'display:inline-block;width:8px;height:8px;border-radius:50%;background:#E54D42;margin-left:6px;vertical-align:middle';
        row.appendChild(dot);
      } else if (!on && dot) dot.remove();
    });
    var adm = $('#xcAdminUpdateDot');
    if (adm) adm.style.display = on ? 'inline-block' : 'none';
  }

  /* ---------- 更新弹窗 ---------- */
  var modalEl = null;
  function closeModal(force) {
    if (force) return;
    if (modalEl) { modalEl.remove(); modalEl = null; }
  }
  function showUpdateModal(data) {
    closeModal(false);
    var latest = data.latest || {};
    modalEl = document.createElement('div'); modalEl.className = 'xc-modal-mask'; /* v1.23.60 纳入fix1270层级栈，防被业务全屏页盖住 */
    modalEl.style.cssText = 'position:fixed;inset:0;z-index:185000;background:rgba(10,12,16,.55);display:flex;align-items:center;justify-content:center;padding:22px';
    var card = document.createElement('div');
    card.style.cssText = 'background:#fff;color:#1F2329;border-radius:16px;max-width:420px;width:100%;padding:22px 20px 18px;box-shadow:0 18px 50px rgba(0,0,0,.3);max-height:84vh;overflow:auto';
    var title = document.createElement('div');
    title.style.cssText = 'font-size:17px;font-weight:700;margin-bottom:6px';
    title.textContent = latest.title || (latest.force_update ? '需要更新到新版本' : '发现新版本');
    var meta = document.createElement('div');
    meta.style.cssText = 'font-size:13px;color:#6B7280;margin-bottom:10px';
    meta.textContent = '小聊 ' + (isAdminPage ? '后台 ' : '') + 'v' + latest.version_name + (latest.size ? ' · ' + fmtSize(latest.size) : '') + (latest.published_at ? ' · ' + new Date(latest.published_at).toLocaleDateString() : '');
    var log = document.createElement('div');
    log.style.cssText = 'font-size:13.5px;line-height:1.75;white-space:pre-wrap;word-break:break-word;background:#F5F6F7;border-radius:10px;padding:12px 14px;margin-bottom:16px;max-height:38vh;overflow:auto';
    log.textContent = latest.changelog || '优化体验，修复已知问题。';
    var btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:10px';
    var okBtn = document.createElement('button');
    okBtn.textContent = '立即更新';
    okBtn.style.cssText = 'flex:1;padding:12px 0;border:0;border-radius:10px;background:#2F3440;color:#fff;font-size:15px;font-weight:600;cursor:pointer';
    okBtn.onclick = function () {
      toastMsg('开始下载更新包，下载完成后请点击安装');
      try { window.location.href = data.download_url; } catch (e) {}
      if (!latest.force_update) closeModal(false);
    };
    btnRow.appendChild(okBtn);
    if (!latest.force_update) {
      var laterBtn = document.createElement('button');
      laterBtn.textContent = '稍后再说';
      laterBtn.style.cssText = 'flex:0 0 104px;padding:12px 0;border:1px solid #E5E7EB;border-radius:10px;background:#fff;color:#1F2329;font-size:14px;cursor:pointer';
      laterBtn.onclick = function () {
        // (R17) 普通更新可稍后提醒：明天之前静默检查不再弹窗（手动检查不受影响）
        try { localStorage.setItem('xc_update_snooze', latest.version_code + ':' + (Date.now() + 86400000)); } catch (e) {}
        closeModal(false);
      };
      btnRow.appendChild(laterBtn);
    }
    var detailBtn = document.createElement('button');
    detailBtn.textContent = '查看详情';
    detailBtn.style.cssText = 'width:100%;margin-top:10px;padding:10px 0;border:0;background:none;color:#2F3440;font-size:13.5px;cursor:pointer';
    detailBtn.onclick = function () {
      if (!latest.force_update) closeModal(false);
      if (typeof window.xcOpenChangelog === 'function') window.xcOpenChangelog();
    };
    card.appendChild(title); card.appendChild(meta); card.appendChild(log); card.appendChild(btnRow); card.appendChild(detailBtn);
    modalEl.appendChild(card);
    if (!latest.force_update) modalEl.addEventListener('click', function (e) { if (e.target === modalEl) closeModal(false); });
    document.body.appendChild(modalEl);
  }

  /* ---------- 检查更新 ---------- */
  var checking = false;
  window.xcCheckUpdate = function (manual) {
    if (checking) return Promise.resolve(null);
    checking = true;
    var url = '/api/version/latest?app=' + appType + '&version_code=' + curCode();
    var hdrs = { 'Accept': 'application/json' };
    try { var tk = localStorage.getItem(isAdminPage ? 'xc_admin_token' : 'xc_token'); if (tk) hdrs.Authorization = 'Bearer ' + tk; } catch (e) {}
    return fetch(url, { headers: hdrs })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        checking = false;
        var data = (d && d.data) || {};
        try { localStorage.setItem('xc_update_check_day', todayKey()); } catch (e) {}
        if (data.has_update) {
          setDot(true);
          var snoozed = false;
          try {
            var sn = (localStorage.getItem('xc_update_snooze') || '').split(':');
            snoozed = Number(sn[0]) === (data.latest && data.latest.version_code) && Date.now() < Number(sn[1]);
          } catch (e) {}
          if (manual || ((data.latest && data.latest.force_update) && !snoozed)) showUpdateModal(data);
        } else {
          setDot(false);
          if (manual) toastMsg('已是最新版本（' + verLabel() + '）');
        }
        return data;
      })
      .catch(function () {
        checking = false;
        if (manual) toastMsg('检查更新失败，请检查网络后重试');
        return null;
      });
  };

  /* ---------- 关于页注入「检查更新」行（前台） ---------- */
  function injectAboutRow() {
    if (isAdminPage) return;
    var wrap = $('.about38-wrap');
    if (!wrap || document.getElementById('xcUpdateRow')) return;
    var row = document.createElement('div');
    row.id = 'xcUpdateRow';
    row.style.cssText = 'margin:14px 16px 0;padding:13px 16px;background:#fff;border:1px solid #E5E7EB;border-radius:12px;display:flex;align-items:center;gap:8px;font-size:14.5px;cursor:pointer;color:#1F2329';
    var label = document.createElement('span');
    label.textContent = '检查更新';
    var cur = document.createElement('span');
    cur.style.cssText = 'margin-left:auto;color:#6B7280;font-size:13px';
    cur.setAttribute('data-xc-cur','1'); cur.textContent = '当前 ' + verLabel();
    var arr = document.createElement('span');
    arr.textContent = '›';
    arr.style.cssText = 'color:#9AA1AB;font-size:17px';
    row.appendChild(label); row.appendChild(cur); row.appendChild(arr);
    row.onclick = function () { window.xcCheckUpdate(true); };
    var hero = $('.about38-hero');
    if (hero && hero.parentNode === wrap) wrap.insertBefore(row, hero.nextSibling);
    else wrap.appendChild(row);
    try { if (localStorage.getItem('xc_update_dot') === '1') setDot(true); } catch (e) {}
  }

  function init() {
    paintVersionLabels();
    ensureServerVersion();
    injectAboutRow();
    try { if (localStorage.getItem('xc_update_dot') === '1') setDot(true); } catch (e) {}
    // 每日静默检查一次（强制更新会弹窗，其余只挂红点）
    var need = true;
    try { need = localStorage.getItem('xc_update_check_day') !== todayKey(); } catch (e) {}
    if (need) setTimeout(function () { window.xcCheckUpdate(false); }, 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  // 关于页是 SPA 内页面，打开时再刷一次版本号与红点
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('[onclick="openAbout38()"]')) setTimeout(function () { paintVersionLabels(); injectAboutRow(); }, 60);
  }, true);
})();
/* 源流有记：版本可升，源头不改。 */
