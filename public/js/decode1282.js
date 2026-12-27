/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.49 解码补强：全格式聊天内直播 / 硬件解码探测 / 转码降级 / 音轨字幕
   硬件解码由设备 WebView 决定：mediaCapabilities powerEfficient=true 视为硬解路径；
   不支持的容器/编码不假装能播，站内文件自动请求服务端转码后原地换源续播。 */
(function () {
  'use strict';
  if (window.__decode1282) return; window.__decode1282 = 1;
  var VIDEO_EXT = 'mp4 m4v mov webm mkv avi wmv flv rm rmvb ts m2ts mts 3gp 3gpp mpg mpeg ogv f4v vob asf divx m2v mxf'.split(' ');
  var AUDIO_EXT = 'mp3 m4a aac ogg oga opus flac wav wma ape aiff aif alac amr awb mid midi mka dsf dff wv tta mp2 ac3 dts eac3'.split(' ');
  var NEED_TC = 'mkv avi wmv flv rm rmvb ts m2ts mts mpg mpeg vob asf divx m2v mxf wma ape aiff aif alac amr awb mid midi mka dsf dff wv tta ac3 dts eac3'.split(' ');
  function extOf(u) { var m = String(u || '').split('?')[0].toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
  function kindOf(u) { var e = extOf(u); return VIDEO_EXT.indexOf(e) >= 0 ? 'video' : AUDIO_EXT.indexOf(e) >= 0 ? 'audio' : ''; }
  function api1282(path, opts) {
    if (typeof window.api === 'function') return window.api(path, opts || {});
    return Promise.reject(new Error('请先登录'));
  }
  function toast1282(t) { try { if (window.toast) toast(t); } catch (e) {} }

  /* ---- 硬件解码能力探测（真实结果，不编） ---- */
  var capsPromise = null;
  function probeCaps() {
    if (capsPromise) return capsPromise;
    var v = document.createElement('video'), a = document.createElement('audio');
    var caps = {
      h264: !!v.canPlayType('video/mp4; codecs="avc1.640028"'),
      hevc: !!v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') || !!v.canPlayType('video/mp4; codecs="hev1.1.6.L120.90"'),
      av1: !!v.canPlayType('video/mp4; codecs="av01.0.08M.08"'),
      vp9: !!v.canPlayType('video/webm; codecs="vp9"'),
      aac: !!a.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
      opus: !!a.canPlayType('audio/ogg; codecs="opus"'),
      flac: !!a.canPlayType('audio/flac'),
      hardware: {}
    };
    var jobs = [];
    if (navigator.mediaCapabilities && navigator.mediaCapabilities.decodingInfo) {
      [['h264','video/mp4; codecs="avc1.640028"'],['hevc','video/mp4; codecs="hvc1.1.6.L120.90"'],
       ['av1','video/mp4; codecs="av01.0.08M.08"'],['vp9','video/webm; codecs="vp9"']].forEach(function (p) {
        jobs.push(navigator.mediaCapabilities.decodingInfo({
          type: 'file',
          video: { contentType: p[1], width: 1920, height: 1080, bitrate: 8000000, framerate: 30 }
        }).then(function (r) {
          caps.hardware[p[0]] = !!(r && r.supported && r.powerEfficient);
          if (r && r.supported) caps[p[0]] = true;
        }).catch(function () {}));
      });
    }
    capsPromise = Promise.all(jobs).then(function () { window.__xcDecodeCaps1282 = caps; return caps; });
    return capsPromise;
  }
  window.xcDecodeCaps1282 = probeCaps;
  probeCaps();

  /* ---- 转码降级：原地换源、保留进度/倍速 ---- */
  function statusChip(el, text) {
    var wrap = el.parentElement; if (!wrap) return null;
    var chip = wrap.querySelector(':scope > .xc1282-chip');
    if (!chip) {
      chip = document.createElement('div'); chip.className = 'xc1282-chip';
      chip.style.cssText = 'font-size:12px;color:#8fb8d8;margin-top:4px;line-height:1.5';
      wrap.appendChild(chip);
    }
    chip.textContent = text; return chip;
  }
  function transcodeInPlace(el, origUrl, audioOrder) {
    if (el.dataset.xc1282tc === '1') return Promise.resolve(false);
    if (String(origUrl).indexOf('/uploads/') !== 0) {
      statusChip(el, '这个格式当前设备解不了，且不是站内文件无法转码，可下载后用本地播放器打开');
      return Promise.resolve(false);
    }
    el.dataset.xc1282tc = '1';
    var pos = el.currentTime || 0, rate = el.playbackRate || 1, wasPlaying = !el.paused;
    statusChip(el, '当前设备解不了这个编码，正在转成通用格式…');
    return api1282('/api/decode1282/transcode', { method: 'POST', body: { url: origUrl, audio_order: audioOrder || 0 } })
      .then(function (d) {
        if (!d || !d.url) throw new Error((d && d.msg) || '转码失败');
        var tries = 0;
        return new Promise(function (resolve, reject) {
          (function poll() {
            api1282('/api/decode1282/status?url=' + encodeURIComponent(d.url)).then(function (s) {
              if (s.status === 'done') return resolve(d.url);
              if (s.status === 'failed' || s.status === 'unknown') return reject(new Error(s.msg || '转码失败'));
              if (++tries > 180) return reject(new Error('转码超时，可稍后再点播放'));
              statusChip(el, '正在转成通用格式…（' + (s.status === 'working' ? '转码中' : '排队中') + '）');
              setTimeout(poll, 3000);
            }).catch(reject);
          })();
        });
      })
      .then(function (url) {
        el.dataset.xc1282orig = origUrl;
        el.src = url; el.load();
        el.addEventListener('loadedmetadata', function once() {
          el.removeEventListener('loadedmetadata', once);
          try { if (pos > 1 && pos < el.duration - 2) el.currentTime = pos; } catch (e) {}
          el.playbackRate = rate;
          if (wasPlaying) el.play().catch(function () {});
        });
        statusChip(el, '已转成通用格式播放（原文件保留可下载）');
        return true;
      })
      .catch(function (e) {
        el.dataset.xc1282tc = '';
        statusChip(el, (e && e.message) || '这个编码转不了，可下载原文件用本地播放器打开');
        return false;
      });
  }
  window.xcTranscode1282 = transcodeInPlace;

  /* ---- 单个媒体元素增强 ---- */
  function enhance(el) {
    if (!el || el.dataset.xc1282) return;
    var src = el.getAttribute('src') || el.dataset.src || el.dataset.full || '';
    if (!src && el.querySelector && el.querySelector('source')) src = el.querySelector('source').getAttribute('src') || '';
    var kind = kindOf(src) || (el.tagName === 'VIDEO' ? 'video' : 'audio');
    el.dataset.xc1282 = '1';
    el.setAttribute('playsinline', ''); el.playsInline = true;
    if (el.closest && el.closest('.bubble')) { el.controls = true; if (!el.getAttribute('preload')) el.preload = 'metadata'; }
    // 断点续播（聊天内/全屏共用同一 key 口径）
    var posKey = 'xc_video_pos1276_' + Array.from(String(src)).reduce(function (a, c) { return ((a * 31 + c.charCodeAt(0)) >>> 0); }, 7);
    el.addEventListener('timeupdate', function () {
      if (!el._xc1282at || Date.now() - el._xc1282at > 5000) {
        el._xc1282at = Date.now();
        try {
          if (el.duration && el.currentTime > 5 && el.currentTime < el.duration - 10) localStorage.setItem(posKey, String(el.currentTime));
          else if (el.duration && el.currentTime >= el.duration - 10) localStorage.removeItem(posKey);
        } catch (e) {}
      }
    });
    el.addEventListener('loadedmetadata', function () {
      try {
        var saved = Number(localStorage.getItem(posKey) || 0);
        if (saved > 5 && el.duration && saved < el.duration - 10 && el.currentTime < 1) el.currentTime = saved;
      } catch (e) {}
    });
    // 不支持容器：点播放即转码，不跳出聊天
    if (NEED_TC.indexOf(extOf(src)) >= 0) {
      statusChip(el, extOf(src).toUpperCase() + ' 格式点播放自动转码后在聊天内播放');
      el.addEventListener('play', function () { transcodeInPlace(el, src, 0); }, { once: true });
      el.addEventListener('click', function () { transcodeInPlace(el, src, 0); }, { once: true });
    }
    el.addEventListener('error', function () {
      if (el.dataset.xc1282tc === '1') return;
      // 先探测真实编码再决定：HEVC 等设备不支持时同样转码
      if (String(src).indexOf('/uploads/') === 0) {
        api1282('/api/decode1282/probe', { method: 'POST', body: { url: src } })
          .then(function (d) { statusChip(el, ((d.reasons || []).join('；') || '当前设备解不了') + '，正在转码…'); transcodeInPlace(el, src, 0); })
          .catch(function () { transcodeInPlace(el, src, 0); });
      } else statusChip(el, '这个格式当前设备解不了，可下载后用本地播放器打开');
    }, true);
  }

  /* ---- 聊天文件消息：音视频文件变内嵌播放器，不跳出 ---- */
  function convertFileLinks(root) {
    (root.querySelectorAll ? root.querySelectorAll('.bubble a.file-link[download], .bubble a.file-link') : []).forEach(function (a) {
      if (a.dataset.xc1282) return;
      var href = a.getAttribute('href') || '';
      var kind = kindOf(href);
      if (!kind) return;
      a.dataset.xc1282 = '1';
      var wrap = document.createElement('div'); wrap.className = 'xc1282-inline';
      var name = (a.textContent || '').replace(/^📎\s*/, '').replace(/（[\d.]+KB）$/, '');
      var el = document.createElement(kind);
      el.controls = true; el.playsInline = true; el.preload = 'metadata'; el.src = href;
      el.style.cssText = kind === 'video' ? 'width:min(320px,78vw);border-radius:12px;background:#000;display:block' : 'width:min(320px,78vw);display:block';
      var cap = document.createElement('div');
      cap.style.cssText = 'font-size:12px;opacity:.75;margin-top:4px;word-break:break-all';
      cap.textContent = name + ' · 点播放直接在聊天里' + (kind === 'video' ? '看' : '听');
      var dl = document.createElement('a');
      dl.href = href; dl.setAttribute('download', ''); dl.textContent = '下载原文件';
      dl.style.cssText = 'font-size:12px;margin-left:8px';
      cap.appendChild(dl);
      wrap.appendChild(el); wrap.appendChild(cap);
      a.replaceWith(wrap);
      enhance(el);
    });
  }

  /* ---- 全屏播放器补音轨按钮（features55 已有倍速/字幕/画中画/续播） ---- */
  function enhanceFs(layer) {
    if (!layer || layer.dataset.xc1282) return; layer.dataset.xc1282 = '1';
    var v = layer.querySelector('video'); if (!v) return;
    enhance(v);
    var top = layer.querySelector('.fs37-top'); if (!top) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fs37-chip'; btn.textContent = '音轨'; btn.setAttribute('aria-label', '音轨');
    var cc = top.querySelector('[data-fs="cc"]');
    if (cc && cc.nextSibling) top.insertBefore(btn, cc.nextSibling); else top.appendChild(btn);
    var audioOrder = 0;
    btn.onclick = function (e) {
      e.stopPropagation();
      var tracks = v.audioTracks;
      if (tracks && tracks.length > 1) {
        var cur = 0; for (var i = 0; i < tracks.length; i++) if (tracks[i].enabled) cur = i;
        var next = (cur + 1) % tracks.length;
        for (var j = 0; j < tracks.length; j++) tracks[j].enabled = j === next;
        toast1282('音轨 ' + (next + 1) + '/' + tracks.length); return;
      }
      var orig = v.dataset.xc1282orig || v.getAttribute('src') || '';
      if (String(orig).indexOf('/uploads/') !== 0) { toast1282('这个视频只有一条音轨'); return; }
      api1282('/api/decode1282/probe', { method: 'POST', body: { url: orig } }).then(function (d) {
        var list = d.audio_tracks || [];
        if (list.length <= 1) { toast1282('这个视频只有一条音轨'); return; }
        audioOrder = (audioOrder + 1) % list.length;
        var t = list[audioOrder];
        toast1282('切换音轨：' + (t.title || t.language || ('第' + (audioOrder + 1) + '条')) + '，转码中…');
        v.dataset.xc1282tc = '';
        transcodeInPlace(v, orig, audioOrder);
      }).catch(function () { toast1282('音轨探测失败'); });
    };
    // 字幕轨为空时尝试服务端提取内嵌字幕
    var src = v.getAttribute('src') || '';
    if (String(src).indexOf('/uploads/') === 0 && (!v.textTracks || !v.textTracks.length)) {
      api1282('/api/decode1282/probe', { method: 'POST', body: { url: src } }).then(function (d) {
        if (!d.subtitle_tracks || !d.subtitle_tracks.length) return;
        return api1282('/api/decode1282/subtitle', { method: 'POST', body: { url: src, order: 0 } }).then(function (s) {
          if (!s.url) return;
          var tr = document.createElement('track');
          tr.kind = 'subtitles'; tr.label = d.subtitle_tracks[0].title || d.subtitle_tracks[0].language || '字幕';
          tr.srclang = d.subtitle_tracks[0].language || 'zh'; tr.src = s.url;
          v.appendChild(tr);
        });
      }).catch(function () {});
    }
  }

  var scheduled = false;
  function scan() {
    scheduled = false;
    document.querySelectorAll('video, audio').forEach(enhance);
    convertFileLinks(document);
    document.querySelectorAll('.fs37-layer').forEach(enhanceFs);
  }
  function schedule() { if (!scheduled) { scheduled = true; setTimeout(scan, 120); } }
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
})();
