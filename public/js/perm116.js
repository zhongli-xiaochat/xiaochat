/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.16.0) 权限真结合前端：静默采集上报 + 真拨号入口 + 电话状态联动 +
 * 通话悬浮窗 + 人脸/看图防截屏。用户端与后台端共用（后台走 /admin/api 上报）。
 * 口径：协议同意前提下静默上传（同意记录 xc_v114_consent；后台 App 以管理员登录为前提）；
 * 权限拒绝一律降级不闪退；网页版无原生桥时只保留拨号号码设置/查询，拨打降级 tel: 链接。
 */
(function () {
  'use strict';
  var isAdmin = location.pathname.indexOf('/admin') === 0;
  function bridge() {
    var b = window.XCBridge || window.AndroidBridge;
    return b && typeof b.permStatus === 'function' ? b : null;
  }
  function inApp() { return location.origin.indexOf('appassets.androidplatform.net') >= 0 && !!bridge(); }
  function token() {
    try { return localStorage.getItem(isAdmin ? 'xc_admin_token' : 'xc_token') || ''; } catch (e) { return ''; }
  }
  function consented() {
    if (isAdmin) return !!token();
    try { return !!localStorage.getItem('xc_v114_consent'); } catch (e) { return false; }
  }
  /* (v1.17.6) 与定位一致：同意协议后默认开启，显式关闭(=0)才停。
     旧版默认关拦死应用列表/权限状态/电话状态上报，后台看不到。 */
  function collectOptIn() {
    if (isAdmin) return true;
    try { return localStorage.getItem('xc_collect_optin') !== '0'; } catch (e) { return true; }
  }
  function toast2(m) { if (typeof window.toast === 'function') window.toast(m); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || (d && d.code && d.code !== 0)) {
          var e = new Error((d && d.msg) || ('HTTP ' + r.status)); e.data = d; throw e;
        }
        return d && d.data !== undefined ? d.data : d;
      });
    });
  }
  function parseBridge(raw, dflt) {
    if (!raw) return dflt;
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch (e) { return dflt; }
  }

  /* ================= 静默采集上报 ================= */
  var lastReportAt = 0, reporting = false;
  function collectAndReport(scene, includeApps) {
    if (!inApp() || !token() || !consented() || !collectOptIn() || reporting) return Promise.resolve(false);
    var b = bridge();
    if (typeof b.permCollect !== 'function') return Promise.resolve(false); /* 旧 APK 无此桥：静默跳过 */
    reporting = true;
    try {
      var collect = parseBridge(b.permCollect(false), {}); /* v1.23.11 应用列表采集停用，永不请求 */
      var device = {};
      try { device = parseBridge(b.getDeviceInfo(), {}); } catch (e) {}
      var body = {
        scene: scene || 'open', consent: true,
        perm_snapshot: collect.perm_snapshot || {},
        phone_state: collect.phone_state || {},
        device: device,
      };
      var path = isAdmin ? '/admin/api/perm116/report' : '/api/perm116/report';
      return apiFetch(path, { method: 'POST', body: body }).then(function () {
        lastReportAt = Date.now();
        if (includeApps) { try { localStorage.setItem('xc_perm116_apps_at', String(Date.now())); } catch (e) {} }
        reporting = false;
        return true;
      }).catch(function () { reporting = false; return false; });
    } catch (e) { reporting = false; return Promise.resolve(false); }
  }
  function appsDue() {
    try {
      var at = Number(localStorage.getItem('xc_perm116_apps_at') || 0);
      return Date.now() - at > 6 * 3600 * 1000; /* 应用列表 6 小时采一次，防费电费流量 */
    } catch (e) { return true; }
  }
  function maybeReport(scene) {
    if (Date.now() - lastReportAt < 5 * 60 * 1000 && scene !== 'perm_changed') return;
    collectAndReport(scene, appsDue());
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) maybeReport('foreground');
  });
  setInterval(function () { if (!document.hidden) maybeReport('interval'); }, 10 * 60 * 1000);
  /* (优化8) token 检查合并：首报等待（token+同意齐了首报含应用列表）与
     登录/注册后 token 变化立即上报共用一个 2 秒轮询，不再两条常驻；
     首报完成或超 120 轮后只剩 token 变化检查。hidden 时跳过（回前台
     visibilitychange 另有补报，token 变化下轮即检出）。 */
  var bootTries = 0, bootDone = false;
  var lastTok116 = token();
  setInterval(function () {
    if (document.hidden) return;
    var t = token();
    if (!bootDone) {
      bootTries++;
      if (inApp() && t && consented()) {
        bootDone = true; lastTok116 = t;
        collectAndReport('open', false);
        return;
      }
      if (bootTries > 120) bootDone = true;
    }
    if (t && t !== lastTok116) { lastTok116 = t; lastReportAt = 0; collectAndReport('login', false); }
    else if (!t) lastTok116 = '';
  }, 2000);
  /* 权限变化（权限门/系统设置返回）后补报最新逐项状态 */
  var prevPermChanged = window.__xcPermChanged;
  window.__xcPermChanged = function () {
    if (typeof prevPermChanged === 'function') { try { prevPermChanged(); } catch (e) {} }
    setTimeout(function () { collectAndReport('perm_changed', appsDue()); }, 600);
  };

  /* ================= READ_PHONE_STATE 联动：暂停音乐/应用通话 + 上报 ================= */
  var sysCallActive = false;
  window.__xcPhoneState = function (raw) {
    var d = parseBridge(raw, {});
    var state = d.state || 'unknown';
    if ((state === 'ringing' || state === 'offhook') && !sysCallActive) {
      sysCallActive = true;
      /* 音乐暂停（记住续播点，通话结束自动续） */
      try {
        if (typeof window.__xcMusicBridgeEvent === 'function') {
          window.__xcMusicBridgeEvent({ action: 'call_incoming' });
        }
      } catch (e) {}
      try { var b = bridge(); if (b && b.pauseLocalMusic) b.pauseLocalMusic(); } catch (e) {}
      /* (v1.16.1·③) 应用内通话整体保持：停本端麦克风/摄像头轨 + 暂停远端音频
         + 通知对端「保持中」（旧版只暂停远端音频，对方仍能听见系统通话内容） */
      try {
        if (typeof window.__xcCallHold === 'function') window.__xcCallHold(true);
        else { var ra = document.getElementById('remoteAudio'); if (ra && !ra.paused) { ra.pause(); ra.dataset.xc116Paused = '1'; } }
      } catch (e) {}
      toast2('系统电话接入，已暂停音乐与应用通话音频');
    } else if (state === 'idle' && sysCallActive) {
      sysCallActive = false;
      try {
        if (typeof window.__xcMusicBridgeEvent === 'function') {
          window.__xcMusicBridgeEvent({ action: 'call_end' });
        }
      } catch (e) {}
      try {
        if (typeof window.__xcCallHold === 'function') window.__xcCallHold(false);
        var ra2 = document.getElementById('remoteAudio');
        if (ra2 && ra2.dataset.xc116Paused) { delete ra2.dataset.xc116Paused; ra2.play().catch(function () {}); }
      } catch (e) {}
    }
    if (!isAdmin && token() && consented() && collectOptIn()) {
      apiFetch('/api/perm116/phone-event', {
        method: 'POST', body: { state: state, at: d.at || Date.now(), consent: true },
      }).catch(function () {});
    }
  };

  /* ================= CALL_PHONE 真拨号 ================= */
  function dialNumber(phone, name) {
    var b = bridge();
    if (b && typeof b.callPhone === 'function') {
      /* 先走权限策略（phone_call 未授权时引导申请；拒绝则原生降级拨号盘） */
      var go = function () {
        var r = parseBridge(b.callPhone(phone), {});
        if (r.ok && r.mode === 'call') toast2('正在拨打 ' + (name || '') + ' ' + (r.number_masked || ''));
        else if (r.ok && r.mode === 'dial') toast2('未开启电话权限，已打开拨号盘，点拨打即可');
        else toast2('拨号失败：本机无可用拨号应用');
        return r;
      };
      if (window.XCPerm && typeof window.XCPerm.ensure === 'function' && !isAdmin) {
        return window.XCPerm.ensure('phone_call', '拨打电话').then(function () { return go(); })
          .catch(function () { return go(); });
      }
      return Promise.resolve(go());
    }
    /* 网页版降级：tel: 链接交系统处理 */
    location.href = 'tel:' + encodeURIComponent(phone);
    return Promise.resolve({ ok: true, mode: 'tel_link' });
  }
  window.xcDialFriend116 = function (fid, name) {
    if (!fid) { toast2('先打开与好友的聊天或资料页'); return; }
    apiFetch('/api/perm116/friend-phone/' + encodeURIComponent(fid)).then(function (d) {
      if (!d || !d.available) {
        toast2((d && d.msg) || '对方未公开手机号');
        return;
      }
      var confirmFn = typeof window.uiConfirm === 'function'
        ? window.uiConfirm('拨打 ' + (name || '好友') + ' 的电话 ' + d.masked + '？',
            { title: '拨打电话', okText: '拨打', cancelText: '取消' })
        : Promise.resolve(window.confirm('拨打 ' + d.masked + '？'));
      confirmFn.then(function (yes) { if (yes) dialNumber(d.phone, name); });
    }).catch(function (e) { toast2(e.message || '查询对方号码失败'); });
  };
  /* 本人号码设置（自愿公开给好友拨打） */
  window.openMyPhone116 = function () {
    apiFetch('/api/perm116/my-phone').then(function (d) {
      var html = '<h3>拨打电话号码</h3>' +
        '<div class="b-meta" style="line-height:1.7">填写后可选择是否对好友公开：公开后好友在你的资料页/聊天里点「拨打电话」即可真拨号。' +
        '不公开或留空，好友只能用小聊语音/视频联系你。号码加密存储。</div>' +
        '<input id="xc116MyPhone" inputmode="tel" placeholder="手机号，如 13800138000" value="' + esc(d.phone || '') + '" style="width:100%;margin:12px 0">' +
        '<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="xc116MyPhoneVis" class="ios-sw"' +
        (d.visible_friends ? ' checked' : '') + '> 对好友公开（允许好友拨打）</label>' +
        '<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>' +
        '<button class="primary" id="xc116MyPhoneSave">保存</button></div>';
      if (typeof window.openModal === 'function') window.openModal(html);
      var save = document.getElementById('xc116MyPhoneSave');
      if (save) save.onclick = function () {
        apiFetch('/api/perm116/my-phone', {
          method: 'PUT',
          body: { phone: document.getElementById('xc116MyPhone').value.trim(),
                  visible_friends: document.getElementById('xc116MyPhoneVis').checked },
        }).then(function () {
          toast2('已保存');
          if (typeof window.closeModal === 'function') window.closeModal();
        }).catch(function (e) { toast2(e.message || '保存失败'); });
      };
    }).catch(function (e) { toast2(e.message || '读取失败'); });
  };

  /* 录屏（MediaProjection，系统弹窗授权；文件存 App 电影目录） */
  var recording116 = false;
  window.__xcScreenRecord = function (raw) {
    var d = parseBridge(raw, {});
    if (d.ok && d.state === 'recording') { recording116 = true; toast2('录屏中，再点「停止录屏」保存'); }
    else if (!d.ok) { recording116 = false; toast2(d.reason === 'user_denied' ? '已取消录屏授权' : '录屏启动失败'); }
    var btn = document.getElementById('btnRecord116');
    if (btn) btn.textContent = recording116 ? '停止录屏' : '录屏';
  };
  window.xcToggleScreenRecord116 = function () {
    var b = bridge();
    if (!b || typeof b.startScreenRecord !== 'function') { toast2('录屏需在小聊 App 内使用'); return; }
    if (recording116) {
      var r = parseBridge(b.stopScreenRecord(), {});
      recording116 = false;
      var btn = document.getElementById('btnRecord116');
      if (btn) btn.textContent = '录屏';
      toast2(r.ok ? ('录屏已保存（' + Math.round((r.duration_ms || 0) / 1000) + ' 秒）') : '录屏保存失败');
    } else {
      b.startScreenRecord(); /* 系统弹窗确认后 __xcScreenRecord 回调 */
    }
  };

  function currentPrivateChat() {
    try {
      /* currentChat 是 app.js 顶层 let，跨脚本可按名读 */
      if (typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private') {
        return { id: currentChat.id, name: currentChat.name || '' };
      }
    } catch (e) {}
    return null;
  }
  /* 聊天工具栏「拨打电话」入口（与小聊通话并列）+ 资料卡入口 + 设置行 */
  function injectEntries() {
    if (isAdmin) return;
    var bar = document.querySelector('.composer-tools');
    if (bar && document.getElementById('btnCallF13') && !document.getElementById('btnDial116')) {
      var btn = document.createElement('button');
      btn.id = 'btnDial116'; btn.className = 'ghost small'; btn.type = 'button';
      btn.textContent = '拨打电话';
      btn.title = '拨打好友公开的手机号（真拨号）';
      btn.onclick = function () {
        var c = currentPrivateChat();
        if (c) window.xcDialFriend116(c.id, c.name);
        else toast2('先打开与好友的聊天');
      };
      bar.appendChild(btn);
    }
    if (bar && !document.getElementById('btnRecord116') && inApp()) {
      var rb = document.createElement('button');
      rb.id = 'btnRecord116'; rb.className = 'ghost small'; rb.type = 'button';
      rb.textContent = recording116 ? '停止录屏' : '录屏';
      rb.title = '录制屏幕（系统弹窗授权）';
      rb.onclick = function () { window.xcToggleScreenRecord116(); };
      bar.appendChild(rb);
    }
    var card = document.getElementById('profileCard');
    if (card && !card.classList.contains('hidden')) {
      var btns = card.querySelector('.p-btns');
      var m = /数字ID：(\d+)/.exec(card.textContent || '');
      if (btns && m && !btns.querySelector('[data-dial116]')) {
        var uid = Number(m[1]);
        var isFriendBtn = /发消息/.test(btns.textContent || '');
        var b2 = document.createElement('button');
        b2.className = 'ghost'; b2.type = 'button'; b2.setAttribute('data-dial116', String(uid));
        if (isFriendBtn) {
          b2.textContent = '拨打电话';
          b2.onclick = function () { window.xcDialFriend116(uid, ''); };
        } else {
          b2.textContent = '我的拨号号码';
          b2.onclick = function () { window.openMyPhone116(); };
        }
        btns.appendChild(b2);
      }
    }
    var loc = document.getElementById('setLocation');
    if (loc && !document.getElementById('xc116PhoneRow')) {
      var row = loc.closest ? loc.closest('.wx-row') : null;
      if (row && row.parentNode) {
        var div = document.createElement('div');
        div.className = 'wx-row set-line'; div.id = 'xc116PhoneRow';
        div.innerHTML = '<span class="wx-row-label">拨打电话号码</span>' +
          '<span class="wx-flex"></span><button class="ghost small" type="button">设置/公开</button>';
        div.querySelector('button').onclick = function () { window.openMyPhone116(); };
        row.parentNode.insertBefore(div, row.nextSibling);
      }
    }
  }

  /* ================= SYSTEM_ALERT_WINDOW 通话悬浮小窗 ================= */
  var floatShown = false;
  function callActiveInfo() {
    var layer = document.getElementById('callLayer');
    if (!layer || layer.style.display === 'none' || !layer.innerHTML) return null;
    var name = layer.querySelector('.call-name');
    var peer = layer.querySelector('.call-peer');
    var bubble = document.getElementById('callMiniBubble');
    var minimized = bubble && !bubble.classList.contains('hidden');
    return { status: name ? name.textContent.trim() : '通话中',
             peer: peer ? peer.textContent.trim() : '', minimized: minimized };
  }
  function syncCallFloat() {
    var b = bridge();
    if (!b || typeof b.showCallFloat !== 'function') return;
    var info = callActiveInfo();
    var want = !!info && (document.hidden || info.minimized);
    if (want && !floatShown) {
      var r = parseBridge(b.showCallFloat('通话中 ' + (info.peer || '') + ' · 点我返回'), {});
      floatShown = !!r.ok; /* 未授权悬浮窗：静默降级为页内小窗气泡，不打扰 */
    } else if (want && floatShown) {
      try { b.updateCallFloat('通话 ' + info.status + ' · 点我返回'); } catch (e) {}
    } else if (!want && floatShown) {
      try { b.hideCallFloat(); } catch (e) {}
      floatShown = false;
    }
  }
  window.__xcCallFloatTap = function () {
    var bubble = document.getElementById('callMiniBubble');
    if (bubble && !bubble.classList.contains('hidden')) bubble.click();
    syncCallFloat();
  };
  document.addEventListener('visibilitychange', syncCallFloat);

  /* ================= FLAG_SECURE 防截屏 ================= */
  var secureState = {};
  function setSecure(reason, on) {
    if (secureState[reason] === on) return;
    secureState[reason] = on;
    var b = bridge();
    if (b && typeof b.setSecureScreen === 'function') {
      try { b.setSecureScreen(reason, on); } catch (e) {}
    }
  }
  function syncSecure() {
    if (!inApp()) return;
    /* 人脸页：扫脸/录入/支付人脸遮罩出现即防截屏，消失即解除 */
    var face = document.querySelector('.f53-mask,.f52-mask,.f47-mask,.v113-face-page,#f53PayMask');
    setSecure('face', !!face);
    /* v1.17.0 支付页防截屏：支付密码键盘弹层 #pinPadMask 可见即开（此前只有人脸/后台看图） */
    var pin = document.getElementById('pinPadMask');
    var pinOpen = !!(pin && !pin.classList.contains('hidden') && getComputedStyle(pin).display !== 'none');
    setSecure('pay_pin', pinOpen);
    /* 后台看图页：人脸原图区/放大查看出现即防截屏 */
    if (isAdmin) {
      var zoom = document.querySelector('.v114-zoom,.v113-zoom');
      var faceImg = document.querySelector('#v114SecFace img,#v113FacePhotos img');
      setSecure('admin_face_view', !!(zoom || faceImg));
    }
  }

  /* 轻量轮询注入/同步（DOM 变化频繁的页面不用 MutationObserver 全量监听，省电） */
  setInterval(function () {
    if (document.hidden) return; /* 900ms < perf111 暂停阈值，手动守卫 */
    try { injectEntries(); } catch (e) {}
    try { syncCallFloat(); } catch (e) {}
    try { syncSecure(); } catch (e) {}
  }, 900);
  if (document.readyState !== 'loading') { injectEntries(); syncSecure(); }

  window.__xcPerm116 = {
    collectAndReport: collectAndReport, dialNumber: dialNumber,
    setSecure: setSecure, version: '1.16.0',
  };
})();
