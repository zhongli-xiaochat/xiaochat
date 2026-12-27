/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.16.1·③) 长连接 + 生命周期治理层（独立文件，挂钩既有全局函数，不改聊天列表/扫码）。
 *
 * 长连接：
 *  - 重连指数退避：前台 1s→15s 封顶、后台 5s→60s 封顶（降频省电、防疯狂重连
 *    撞服务端单账号连接上限互相踢线）；回前台/网络恢复立即试连一次。
 *  - 消息优先级（拦截 socket.emit 分类）：聊天/通话信令最高直发；typing/位置/
 *    画笔等媒体类合并节流；统计/日志类低优先级延迟批量、断线/后台/通话中暂缓，
 *    带宽优先保聊天与通话。带 ack 回调的一律直发不合并。
 *  - 批量合并：loadConversations 每条消息都全量拉取+渲染，合并为在途共享+
 *    700ms 尾随一次；decorateMsgList 合并到一帧一次，防批量消息卡 UI。
 *  - 网络恢复补发：online/回前台/socket connect 时 flushOutbox + 增量同步，
 *    幂等靠 clientMsgId（服务端 msg_nonces 去重），不轮询拉消息。
 * 生命周期/隐藏 bug：
 *  - 退出/切账号：挂断通话、停语音/音乐/媒体、取消在途上传、清内存 outbox 与
 *    seq 与当前会话 DOM；持久化 outbox 打 uid 标签，恢复时只认本账号
 *    （旧版无标签，换账号登录会把上一账号未发消息补发出去=串消息）。
 *  - 缓存串账号：enterApp 前核对秒开缓存归属，不符先清再进。
 *  - 权限运行时撤销：回前台复查 camera/microphone 与存储可用性，友好降级提示；
 *    通话中撤销由轨道 onended 降级（features13）。
 *  - 边界：文本剥控制符/超 2000 字拦截/空消息拦截；图片类型与 20MB 上限、
 *    损坏图片友好提示；损坏音频播放失败提示不卡死。
 *  - 并发：文本发送 220ms 节奏队列保序（防连发撞服务端 5 条/秒被整条回滚）；
 *    上传并发闸（平时 2、通话中 1，保通话带宽）；切会话停上一会话语音播放。
 */
(function () {
  'use strict';
  if (window.__xcConn1161) return;
  var stats = { coalesced: 0, droppedLow: 0, delayedLow: 0, reconnectNudges: 0, convMerged: 0 };
  var HIGH = /^(call:|private:send|group:send|msg:delivered|message:recall|sync:)/;
  var MEDIA = /^(typing:|loc:update|draw:stroke|group:enter-fx)/;
  var LOW = /(stat|log|report|analytics|heartbeat|presence:ping|perm.*report)/i;
  function classify(ev) {
    if (HIGH.test(ev)) return 'high';
    if (MEDIA.test(ev)) return 'media';
    if (LOW.test(ev)) return 'low';
    return 'normal';
  }
  function backoffFor(hidden) {
    return hidden
      ? { delay: 5000, max: 60000 }
      : { delay: 1000, max: 15000 };
  }
  window.__xcConn1161 = { stats: stats, classify: classify, backoffFor: backoffFor, version: '1.16.1' };

  function inCall() {
    try { return !!(window.__xcCallState && window.__xcCallState().state !== 'idle'); } catch (e) { return false; }
  }
  function toastSafe(msg) { try { if (typeof toast === 'function') toast(msg); } catch (e) {} }

  /* ---------- socket 优先级队列 + 退避调谐 ---------- */
  var mediaLast = {};   // ev+key -> {at, timer, args}
  var lowQueue = [];
  var lowTimer = null;
  function flushLow() {
    lowTimer = null;
    if (!window.socket || !socket.connected || document.hidden || inCall()) {
      if (lowQueue.length) lowTimer = setTimeout(flushLow, 5000);
      return;
    }
    var batch = lowQueue.splice(0, 20);
    batch.forEach(function (it) { try { it.rawEmit(it.ev, it.data); } catch (e) {} });
    if (lowQueue.length) lowTimer = setTimeout(flushLow, 1000);
  }
  function hookSocket() {
    var s = window.socket;
    if (!s || s.__xcConn1161Hooked) return;
    s.__xcConn1161Hooked = true;
    var rawEmit = s.emit.bind(s);
    s.emit = function (ev, data) {
      var args = Array.prototype.slice.call(arguments);
      var hasAck = typeof args[args.length - 1] === 'function';
      if (hasAck || typeof ev !== 'string') return rawEmit.apply(null, args);
      var prio = classify(ev);
      if (prio === 'high' || prio === 'normal') return rawEmit.apply(null, args);
      if (prio === 'media') {
        var key = ev + ':' + ((data && (data.to || data.groupId || data.shareId)) || '');
        var now = Date.now();
        var slot = mediaLast[key];
        var minGap = ev.indexOf('typing:') === 0 ? 2500 : ev === 'loc:update' ? 1000 : 50;
        if (slot && now - slot.at < minGap) {
          stats.coalesced++;
          slot.args = args; // 只保留最新一帧
          if (!slot.timer) {
            slot.timer = setTimeout(function () {
              slot.timer = null; slot.at = Date.now();
              try { rawEmit.apply(null, slot.args); } catch (e) {}
            }, minGap - (now - slot.at));
          }
          return s;
        }
        mediaLast[key] = { at: now, timer: null, args: args };
        return rawEmit.apply(null, args);
      }
      /* low：延迟批量；队列过长直接丢弃统计类，绝不挤占聊天/信令带宽 */
      if (lowQueue.length >= 50) { stats.droppedLow++; return s; }
      stats.delayedLow++;
      lowQueue.push({ ev: ev, data: data, rawEmit: rawEmit });
      if (!lowTimer) lowTimer = setTimeout(flushLow, document.hidden || inCall() ? 5000 : 1500);
      return s;
    };
    tuneBackoff();
    s.on('connect', function () {
      tuneBackoff();
      setTimeout(flushLow, 800);
    });
  }
  function tuneBackoff() {
    var s = window.socket;
    if (!s || !s.io) return;
    var cfg = backoffFor(document.hidden);
    try {
      if (typeof s.io.reconnectionDelay === 'function') s.io.reconnectionDelay(cfg.delay);
      if (typeof s.io.reconnectionDelayMax === 'function') s.io.reconnectionDelayMax(cfg.max);
      if (typeof s.io.randomizationFactor === 'function') s.io.randomizationFactor(0.5);
      if (s.io.opts) {
        s.io.opts.reconnectionDelay = cfg.delay;
        s.io.opts.reconnectionDelayMax = cfg.max;
        s.io.opts.randomizationFactor = 0.5;
      }
    } catch (e) {}
  }
  function nudgeReconnect() {
    var s = window.socket;
    if (!s || s.connected) return;
    if (!(localStorage.getItem('xc_token') || (typeof token !== 'undefined' && token))) return;
    stats.reconnectNudges++;
    tuneBackoff();
    try { s.connect(); } catch (e) {}
  }
  function resendAndSync() {
    try { if (typeof flushOutbox === 'function') flushOutbox(); } catch (e) {}
    try { if (typeof window.syncCurrentChat === 'function') window.syncCurrentChat(); } catch (e) {}
  }
  if (typeof connectSocket === 'function') {
    var _connectSocket = connectSocket;
    connectSocket = function () {
      _connectSocket();
      hookSocket();
    };
  }
  window.addEventListener('online', function () { nudgeReconnect(); setTimeout(resendAndSync, 600); });
  document.addEventListener('visibilitychange', function () {
    tuneBackoff();
    if (!document.hidden) {
      nudgeReconnect();
      setTimeout(resendAndSync, 600);
      checkPermsRevoked();
      checkStorage();
    }
  });

  /* ---------- 批量合并：会话列表拉取 + 气泡装饰 ---------- */
  if (typeof loadConversations === 'function') {
    var _loadConversations = loadConversations;
    var convInFlight = null, convTrailing = null, convLastAt = 0;
    loadConversations = function () {
      var now = Date.now();
      if (convInFlight) {
        stats.convMerged++;
        if (!convTrailing) {
          convTrailing = convInFlight.then(function () {
            convTrailing = null;
            return loadConversations();
          });
        }
        return convTrailing;
      }
      if (now - convLastAt < 700) {
        stats.convMerged++;
        if (!convTrailing) {
          convTrailing = new Promise(function (resolve) {
            setTimeout(function () {
              convTrailing = null; convLastAt = 0;
              resolve(loadConversations());
            }, 700 - (now - convLastAt));
          });
        }
        return convTrailing;
      }
      convLastAt = now;
      convInFlight = Promise.resolve()
        .then(function () { return _loadConversations(); })
        .catch(function () {})
        .then(function (r) { convInFlight = null; return r; });
      return convInFlight;
    };
  }
  if (typeof decorateMsgList === 'function') {
    var _decorate = decorateMsgList;
    var decorateScheduled = false;
    decorateMsgList = function () {
      if (decorateScheduled) return;
      decorateScheduled = true;
      var run = function () { decorateScheduled = false; try { _decorate(); } catch (e) {} };
      if (window.requestAnimationFrame) requestAnimationFrame(run);
      else setTimeout(run, 16);
    };
  }

  /* ---------- outbox 分账号已在 app.js 原生实现（条目带 uid、只替换本账号、
     恢复只认本账号且保留他人条目）。旧包装把无标签条目全打当前 uid（串发）
     且恢复时删掉其它账号条目（丢队列），已拆除，不再包装。 ---------- */
  function myUid() { try { return (typeof me !== 'undefined' && me && me.id) || null; } catch (e) { return null; } }

  /* ---------- 发送边界 + 节奏队列 ---------- */
  var CTL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
  if (typeof sendPayload === 'function') {
    var _sendPayload = sendPayload;
    var sendChain = Promise.resolve(), lastTextAt = 0;
    sendPayload = function (payload) {
      if (payload && typeof currentChat !== 'undefined' && currentChat && payload.__chatId == null) payload = Object.assign({}, payload, { __chatKind: currentChat.kind, __chatId: currentChat.id, __peerDeleted: !!currentChat.peerDeleted });
      if (payload && payload.type === 'text' && typeof payload.content === 'string') {
        var cleaned = payload.content.replace(CTL_RE, '');
        if (!cleaned.trim()) return Promise.resolve();
        if (cleaned.length > 2000) { toastSafe('消息太长了，最多 2000 字'); return Promise.resolve(); }
        payload = Object.assign({}, payload, { content: cleaned });
        /* 连发节奏：串行排队、间隔 220ms，保序且不撞服务端突发限流整条回滚 */
        sendChain = sendChain.then(function () {
          var wait = Math.max(0, 220 - (Date.now() - lastTextAt));
          return new Promise(function (r) { setTimeout(r, wait); }).then(function () {
            lastTextAt = Date.now();
            return _sendPayload(payload);
          });
        }).catch(function () {});
        return sendChain;
      }
      return _sendPayload(payload);
    };
  }
  if (typeof sendImageFile === 'function') {
    var _sendImageFile = sendImageFile;
    sendImageFile = function (f) {
      if (!f) return Promise.resolve();
      if (f.type && f.type.indexOf('image/') !== 0) { toastSafe('这不是图片文件'); return Promise.resolve(); }
      if (f.size > 20 * 1024 * 1024) { toastSafe('图片太大了（上限 20MB），换一张小一点的'); return Promise.resolve(); }
      return Promise.resolve(_sendImageFile(f)).catch(function () {
        toastSafe('图片损坏或上传失败，换一张试试');
      });
    };
  }

  /* ---------- 上传并发闸（通话中降到 1，保通话带宽） ---------- */
  var uploadGen = 0;
  if (typeof upload === 'function') {
    var _upload = upload;
    var upRunning = 0, upQueue = [];
    var pumpUploads = function () {
      var limit = inCall() ? 1 : 2;
      while (upRunning < limit && upQueue.length) {
        var job = upQueue.shift();
        if (job.gen !== uploadGen) { job.reject(new Error('上传已取消')); continue; }
        upRunning++;
        Promise.resolve()
          .then(function () { return _upload(job.kind, job.file); })
          .then(function (r) {
            upRunning--; pumpUploads();
            if (job.gen !== uploadGen) job.reject(new Error('上传已取消'));
            else job.resolve(r);
          }, function (e) { upRunning--; pumpUploads(); job.reject(e); });
      }
    };
    upload = function (kind, file) {
      var gen = uploadGen;
      return new Promise(function (resolve, reject) {
        upQueue.push({ kind: kind, file: file, gen: gen, resolve: resolve, reject: reject });
        pumpUploads();
      });
    };
  }
  function cancelUploads() {
    uploadGen++;
    try {
      if (window.__xcUploadXhrs) {
        window.__xcUploadXhrs.forEach(function (xhr) { try { xhr.abort(); } catch (e) {} });
        window.__xcUploadXhrs.clear();
      }
    } catch (e) {}
  }

  /* ---------- 切会话停播放 / 损坏媒体降级 ---------- */
  function stopChatPlayback() {
    try {
      if (typeof curAudio !== 'undefined' && curAudio) { curAudio.pause(); }
    } catch (e) {}
    try {
      document.querySelectorAll('#msgList audio, #msgList video').forEach(function (el) {
        try { el.pause(); } catch (e) {}
      });
      document.querySelectorAll('.voice-bubble.playing').forEach(function (el) { el.classList.remove('playing'); });
    } catch (e) {}
  }
  if (typeof openChat === 'function') {
    var _openChat = openChat;
    openChat = function () {
      stopChatPlayback();
      return _openChat.apply(null, arguments);
    };
  }
  var mediaErrAt = 0;
  document.addEventListener('error', function (e) {
    var t = e && e.target;
    if (!t || (t.tagName !== 'AUDIO' && t.tagName !== 'VIDEO')) return;
    if (t.id === 'remoteAudio' || t.id === 'remoteVideo' || t.id === 'localVideo') return;
    if (!t.closest || !t.closest('#msgList')) return;
    try { t.pause(); } catch (err) {}
    if (Date.now() - mediaErrAt > 3000) {
      mediaErrAt = Date.now();
      toastSafe('这条媒体已损坏或加载失败');
    }
  }, true);

  /* ---------- 权限运行时撤销 / 存储降级 ---------- */
  var permState = {};
  function checkPermsRevoked() {
    if (!navigator.permissions || !navigator.permissions.query) return;
    ['camera', 'microphone'].forEach(function (name) {
      navigator.permissions.query({ name: name }).then(function (st) {
        var prev = permState[name];
        permState[name] = st.state;
        if (prev === 'granted' && st.state === 'denied' && !inCall()) {
          toastSafe((name === 'camera' ? '摄像头' : '麦克风') + '权限已被关闭，相关功能暂不可用，可到「设置 → 权限管理」重新开启');
          try { if (window.__xcPermChanged) window.__xcPermChanged(); } catch (e) {}
        }
        st.onchange = function () {
          var p = permState[name];
          permState[name] = st.state;
          if (p === 'granted' && st.state === 'denied' && !inCall()) {
            toastSafe((name === 'camera' ? '摄像头' : '麦克风') + '权限已被关闭，相关功能暂不可用');
          }
          try { if (window.__xcPermChanged) window.__xcPermChanged(); } catch (e) {}
        };
      }).catch(function () {});
    });
  }
  var storageWarned = false;
  function checkStorage() {
    try {
      localStorage.setItem('__xc_probe__', '1');
      localStorage.removeItem('__xc_probe__');
    } catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        toastSafe('本地存储不可用（空间不足或无痕模式），草稿与离线队列可能无法保存');
      }
    }
  }

  /* ---------- 退出 / 切账号清理 ---------- */
  function clearAccountRuntime() {
    try { if (window.__xcHangupCall) window.__xcHangupCall(); } catch (e) {}
    try { if (window.__xcMusicStop) window.__xcMusicStop(); } catch (e) {}
    stopChatPlayback();
    cancelUploads();
    try {
      if (typeof outbox !== 'undefined' && outbox && outbox.forEach) {
        if (typeof persistOutbox === 'function') persistOutbox(); // 先落盘（带 uid），同账号重登可续发
        outbox.forEach(function (entry) { clearTimeout(entry.timer); });
        outbox.clear();
      }
    } catch (e) {}
    try { window.__xcSeq = {}; } catch (e) {}
    try { lowQueue.length = 0; mediaLast = {}; } catch (e) {}
    try {
      if (typeof currentChat !== 'undefined') currentChat = null;
      if (typeof quoteMsg !== 'undefined') quoteMsg = null;
      if (typeof conversations !== 'undefined') conversations = [];
      if (typeof myGroups !== 'undefined') myGroups = [];
      var ml = document.getElementById('msgList');
      if (ml) ml.innerHTML = '';
    } catch (e) {}
  }
  window.__xcClearAccountRuntime = clearAccountRuntime;
  if (typeof logout === 'function') {
    var _logout = logout;
    logout = function () {
      clearAccountRuntime();
      return _logout.apply(null, arguments);
    };
    var btn = document.getElementById('btnLogout');
    if (btn) btn.onclick = logout;
  }
  /* 未走 logout 直接换号（令牌失效后登录另一账号）：进应用前核对缓存归属 */
  if (typeof enterApp === 'function') {
    var _enterApp = enterApp;
    enterApp = function () {
      try {
        var uid = myUid();
        var cached = null;
        try { cached = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null'); } catch (e) {}
        if (uid && cached && cached.id && cached.id !== uid) {
          ['xc_cache_me_v1', 'xc_cache_convs_v1', 'xc_cache_friends_v1', 'xc_cache_groups_v1']
            .forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
          clearAccountRuntime();
        }
      } catch (e) {}
      return _enterApp.apply(null, arguments);
    };
  }
  window.addEventListener('pagehide', function () {
    try { if (typeof persistOutbox === 'function') persistOutbox(); } catch (e) {}
  });
  /* 旋转/分屏：通话小窗气泡位置钳制回屏内，防旋转后气泡飞出屏幕点不到 */
  window.addEventListener('resize', function () {
    var bub = document.getElementById('callMiniBubble');
    if (!bub || bub.classList.contains('hidden') || !bub.style.left) return;
    var x = Math.min(Math.max(0, parseFloat(bub.style.left) || 0), Math.max(0, window.innerWidth - 64));
    var y = Math.min(Math.max(0, parseFloat(bub.style.top) || 0), Math.max(0, window.innerHeight - 64));
    bub.style.left = x + 'px'; bub.style.top = y + 'px';
  });
})();
