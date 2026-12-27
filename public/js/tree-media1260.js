/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/**
 * 圣诞树 · 多媒体挂件核心  tree-media-core.js
 * 依赖：无。纯浏览器 API（Canvas / WebP / XHR），不依赖任何库。
 *
 * 干什么：
 *   1) 图片自动压到 800px WebP（单张目标 <150KB）
 *   2) 视频抽首帧当封面、读出时长，超 15 秒直接拒
 *   3) 音乐读时长、读封面
 *   4) 选完文件立刻上传（XHR 带进度），不阻塞写祝福
 *   5) 树上挂件统一渲染成圆形，图片/视频首帧/音乐封面同一套框
 *   6) 支持「定时挂上」：revealAt 未到之前不上树
 *
 * 和后端约定（三个接口，见方案文档）：
 *   POST /api/tree1238/media/upload   multipart: file, kind
 *   POST /api/tree1238/by-code/:code/messages  多带 mediaId / revealAt
 *   GET  /api/tree1238/media/quota
 */
(function (root) {
  'use strict';

  var V = '1.0.0';

  /* ================= 限制 ================= */
  var LIMITS = {
    img:   { maxSide: 800, quality: 0.82, maxBytes: 10 * 1024 * 1024 },   // 原图最大 10MB
    video: { maxSec: 15, maxBytes: 10 * 1024 * 1024 },                     // 15 秒 / 10MB
    audio: { maxSec: Infinity, maxBytes: Infinity }                      // v1.23.40 音乐无限制
  };
  var QUOTA = { img: 20, video: 3, audio: Infinity };   // v1.23.40 音乐不限量

  var ICON = {
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
    music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="M15.5 10.5l6-3v9l-6-3z"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="10" r="1.6"/><path d="M3.5 17l5-5 4 4 3-3 4.5 4.5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    empty: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3.5 17l5-5 4 4 3-3 4.5 4.5"/></svg>'
  };

  function now() { return Date.now(); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function kb(n) { return Math.round(n / 1024) + 'KB'; }
  function mb(n) { return (n / 1024 / 1024).toFixed(1) + 'MB'; }

  /* ================= 1. 图片压缩 ================= */
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\//.test(file.type)) return reject(new Error('不是图片文件'));
      if (file.size > LIMITS.img.maxBytes) return reject(new Error('图片超过 ' + mb(LIMITS.img.maxBytes) + '，先压一下再传'));
      var url = URL.createObjectURL(file);
      var im = new Image();
      im.onload = function () {
        var w = im.naturalWidth, h = im.naturalHeight;
        var s = Math.min(1, LIMITS.img.maxSide / Math.max(w, h));
        var cw = Math.round(w * s), ch = Math.round(h * s);
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        var x = c.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(im, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        var done = function (blob) {
          if (!blob) return reject(new Error('压缩失败'));
          resolve({
            kind: 'img', blob: blob, width: cw, height: ch, size: blob.size,
            preview: URL.createObjectURL(blob), name: file.name || '图片'
          });
        };
        // WebP 压不动就退回 JPEG
        c.toBlob(function (b) {
          if (b && b.size > 0) return done(b);
          c.toBlob(done, 'image/jpeg', 0.86);
        }, 'image/webp', LIMITS.img.quality);
      };
      im.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读不出来')); };
      im.src = url;
    });
  }

  /* ================= 2. 视频：抽首帧 + 时长校验 ================= */
  function videoMeta(file) {
    return new Promise(function (resolve, reject) {
      if (!/^video\//.test(file.type)) return reject(new Error('不是视频文件'));
      if (file.size > LIMITS.video.maxBytes) return reject(new Error('视频超过 ' + mb(LIMITS.video.maxBytes)));
      var url = URL.createObjectURL(file);
      var v = document.createElement('video');
      v.preload = 'metadata'; v.muted = true; v.playsInline = true; v.crossOrigin = 'anonymous';
      var failed = function () { URL.revokeObjectURL(url); reject(new Error('视频读不出来，换 mp4 试试')); };
      v.onloadedmetadata = function () {
        var dur = v.duration || 0;
        if (dur > LIMITS.video.maxSec + 0.4) {
          URL.revokeObjectURL(url);
          return reject(new Error('视频 ' + dur.toFixed(1) + ' 秒，最多 ' + LIMITS.video.maxSec + ' 秒'));
        }
        // 跳到 0.3 秒抽帧，避开开头的黑场
        v.currentTime = Math.min(0.3, dur / 3);
        v.onseeked = function () {
          var w = v.videoWidth, h = v.videoHeight;
          var s = Math.min(1, 640 / Math.max(w, h));
          var c = document.createElement('canvas');
          c.width = Math.round(w * s); c.height = Math.round(h * s);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          var thumb = c.toDataURL('image/jpeg', 0.82);
          URL.revokeObjectURL(url);
          resolve({
            kind: 'video', file: file, blob: file, thumb: thumb, duration: +dur.toFixed(1),
            width: w, height: h, size: file.size, preview: thumb, name: file.name || '视频'
          });
        };
      };
      v.onerror = failed;
      setTimeout(function () { if (!v.duration) failed(); }, 8000);
      v.src = url;
    });
  }

  /* ================= 3. 音乐：读时长 + 封面 ================= */
  function audioMeta(file) {
    return new Promise(function (resolve, reject) {
      if (!/^audio\//.test(file.type)) return reject(new Error('不是音频文件'));
      if (file.size > LIMITS.audio.maxBytes) return reject(new Error('音频超过 ' + mb(LIMITS.audio.maxBytes)));
      var url = URL.createObjectURL(file);
      var a = document.createElement('audio');
      a.preload = 'metadata';
      a.onloadedmetadata = function () {
        var dur = a.duration || 0;
        if (dur > LIMITS.audio.maxSec + 1) {
          URL.revokeObjectURL(url);
          return reject(new Error('音频 ' + Math.round(dur) + ' 秒，最多 ' + LIMITS.audio.maxSec + ' 秒'));
        }
        URL.revokeObjectURL(url);
        resolve({
          kind: 'audio', file: file, blob: file, duration: +dur.toFixed(1),
          size: file.size, name: (file.name || '音乐').replace(/\.[^.]+$/, ''),
          preview: null, thumb: null, cover: null
        });
      };
      a.onerror = function () { URL.revokeObjectURL(url); reject(new Error('音频读不出来')); };
      setTimeout(function () { if (!a.duration) { URL.revokeObjectURL(url); reject(new Error('音频加载超时')); } }, 8000);
      a.src = url;
    });
  }

  /* 任意文件 → 自动判断类型 */
  function readFile(file) {
    if (/^image\//.test(file.type)) return compressImage(file);
    if (/^video\//.test(file.type)) return videoMeta(file);
    if (/^audio\//.test(file.type)) return audioMeta(file);
    return Promise.reject(new Error('只支持图片、视频、音乐'));
  }

  /* ================= 4. 上传（XHR，带进度） ================= */
  /**
   * opts: { kind, endpoint, token, onProgress(pct), mockMs }
   * endpoint 为空时走本地模拟（demo / 离线预览用）
   */
  function upload(item, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      if (!opts.endpoint) {
        // 本地模拟：匀速走进度，不真上传
        var total = opts.mockMs || 1400, t0 = now();
        var tk = setInterval(function () {
          var p = clamp((now() - t0) / total, 0, 1);
          opts.onProgress && opts.onProgress(Math.round(p * 100));
          if (p >= 1) {
            clearInterval(tk);
            resolve({
              ok: true, mediaId: 'local_' + Math.random().toString(36).slice(2, 10),
              url: item.preview, thumb: item.thumb || item.preview, mock: true
            });
          }
        }, 80);
        return;
      }

      var fd = new FormData();
      fd.append('kind', item.kind); if(item.duration)fd.append('duration',item.duration); if(item.width)fd.append('width',item.width); if(item.height)fd.append('height',item.height);
      fd.append('file', item.blob || item.file, item.name || 'file');
      if (item.thumb && item.kind === 'video') fd.append('thumb', item.thumb);

      var xhr = new XMLHttpRequest();
      xhr.open('POST', opts.endpoint, true);
      if (opts.token) xhr.setRequestHeader('Authorization', 'Bearer ' + opts.token);
      xhr.upload.onprogress = function (e) {
        if (e.lengthComputable) opts.onProgress && opts.onProgress(Math.round(e.loaded / e.total * 100));
      };
      xhr.onload = function () {
        var j = {};
        try { j = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status === 200 && (!j.code || j.code === 0)) {
          var d = j.data || j;
          resolve({ ok: true, mediaId: d.id || d.mediaId, id: d.id, kind: d.kind || item.kind, status: d.status || 'pending', url: d.url, thumb: d.thumb || item.thumb || d.url, quota: d.quota, review_note: d.review_note });
        } else {
          reject(new Error(j.msg || '上传失败(' + xhr.status + ')'));
        }
      };
      xhr.onerror = function () { reject(new Error('网络断了，重试一下')); };
      xhr.ontimeout = function () { reject(new Error('上传超时')); };
      xhr.timeout = 60000;
      xhr.send(fd);
    });
  }

  /* ================= 5. 配额 ================= */
  function makeQuota(used) {
    used = used || {};
    var out = {};
    ['img', 'video', 'audio'].forEach(function (k) {
      var u = used[k] || 0;
      out[k] = { used: u, max: QUOTA[k], left: Math.max(0, QUOTA[k] - u), full: u >= QUOTA[k] };
    });
    return out;
  }

  /* ================= 6. 渲染：树上的挂件 ================= */
  /**
   * item: { id, kind:'img'|'video'|'audio', url, thumb, name, revealAt }
   */
  function ornHtml(item, opt) {
    opt = opt || {};
    var pending = item.revealAt && item.revealAt > now();
    var inner;
    if (item.kind === 'video') {
      inner = '<img src="' + (item.thumb || '') + '" alt="">' +
        '<div class="pico" style="background:linear-gradient(180deg,rgba(0,0,0,.06),rgba(0,0,0,.4))">' + ICON.play + '</div>';
    } else if (item.kind === 'audio') {
      inner = '<div class="pico">' + ICON.music + '</div>';
    } else {
      inner = '<img src="' + (item.thumb || item.url) + '" alt="">';
    }
    var lbl = pending ? '待揭晓' : (item.name || '');
    return '<div class="tm-orn' + (pending ? ' pending' : '') + '" data-media-id="' + (item.id || '') + '" ' +
      'style="left:' + (item.x || 50) + '%;top:' + (item.y || 42) + '%">' +
      '<i class="ring"></i><div class="core">' + inner +
      (lbl ? '<span class="lbl">' + esc(lbl) + '</span>' : '') + '</div></div>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ================= 7. 播放器 ================= */
  var playerEl = null;
  function openPlayer(item) {
    closePlayer();
    var box;
    if (item.kind === 'video') {
      box = '<video src="' + (item.url || '') + '" controls autoplay preload="none" poster="' + (item.thumb || '') + '" playsinline webkit-playsinline></video>' +
        '<div class="abar">' + ICON.video + '<span class="t">' + esc(item.name || '视频') +
        '</span><button class="x">' + ICON.close + '</button></div>';
    } else if (item.kind === 'audio') {
      box = '<div class="abar" style="padding:18px 16px">' + ICON.music +
        '<span class="t">' + esc(item.name || '音乐') + '</span><button class="x">' + ICON.close + '</button></div>' +
        '<audio src="' + (item.url || '') + '" controls autoplay style="width:100%;padding:0 14px 16px;box-sizing:border-box"></audio>';
    } else {
      box = '<img src="' + (item.url || '') + '" style="width:100%;display:block">' +
        '<div class="abar">' + ICON.image + '<span class="t">' + esc(item.name || '图片') +
        '</span><button class="x">' + ICON.close + '</button></div>';
    }
    playerEl = document.createElement('div');
    playerEl.className = 'tm-player';
    playerEl.innerHTML = '<div class="box">' + box + '</div>';
    document.body.appendChild(playerEl);
    requestAnimationFrame(function () { playerEl.classList.add('on'); });
    playerEl.onclick = function (e) {
      if (e.target === playerEl || e.target.closest('.x')) closePlayer();
    };
  }
  function closePlayer() {
    if (!playerEl) return;
    var el = playerEl; playerEl = null;
    el.classList.remove('on');
    setTimeout(function () { el.remove(); }, 240);
  }

  /* ================= 8. 时间格式化 ================= */
  function fmtReveal(ts) {
    var d = new Date(ts), n = new Date();
    var pad = function (v) { return String(v).padStart(2, '0'); };
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === n.toDateString()) return '今天 ' + hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }
  function toLocalInput(ts) {
    var d = new Date(ts - new Date().getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16);
  }

  root.TreeMedia = {
    VERSION: V, LIMITS: LIMITS, QUOTA: QUOTA, ICON: ICON,
    compressImage: compressImage, videoMeta: videoMeta, audioMeta: audioMeta,
    readFile: readFile, upload: upload, makeQuota: makeQuota,
    ornHtml: ornHtml, openPlayer: openPlayer, closePlayer: closePlayer,
    fmtReveal: fmtReveal, toLocalInput: toLocalInput, esc: esc
  };
})(window);
