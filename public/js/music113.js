/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.13.0 独立音乐模块（music113.css 配套，父级在 index.html 挂载）
 * 石墨黑深灰 + 线条 SVG 图标 + 无 emoji。接管发现页旧「音乐」入口
 * （features32 弹窗式曲库），旧播放器开播时自动停掉，防双播。
 *
 * 接口基址 /api/music113（后端约定，字段名做了多别名归一化容错）：
 *   GET    /recommend                      -> {songs[], playlists[]}（或数组）
 *   GET    /rank?type=hot|new|plays        -> {songs[]}（或数组）
 *   GET    /search?q=&type=all             -> {songs[], artists[], albums[], playlists[]}
 *   GET    /songs?mine=1                   我的上传（兜底 /my/songs）
 *   GET    /favorites                      我喜欢（兜底 /like、/songs?liked=1）
 *   GET    /history | POST /history {song_id} | DELETE /history
 *   GET    /songs/:id                      详情（含 lrc/lyrics、liked）
 *   POST   /songs/:id/play                 记播放/历史，可回 {url|stream_url, lrc}
 *   GET    /songs/:id/stream?quality=standard|high|hd|lossless&token=
 *          （<audio> 不能带 Authorization 头，故流地址带 token 查询参；
 *            APK 内媒体元素不走原生桥代理，相对 /api、/uploads 自动补
 *            https://example.com 直连；直连失败再降级 fetch 整首 blob）
 *   POST   /songs  multipart: file(音频) cover(封面图,可选) title artist
 *          album lrc duration format    （XHR 进度 + 可取消）
 *   PUT    /songs/:id {title,artist,album,lrc} | DELETE /songs/:id
 *   POST   /songs/:id/like {like:bool}     （兜底 /favorite）
 *   GET|POST /songs/:id/comments {content}
 *   POST   /comments/:id/like {like:bool} | DELETE /comments/:id
 *   GET    /playlists?mine=1 | POST /playlists {name,description,cover_url,is_public}
 *   GET    /playlists/:id -> {playlist, songs[]} | PUT | DELETE
 *   POST   /playlists/:id/songs {song_id} | DELETE /playlists/:id/songs/:songId
 *   POST   /playlists/:id/like {like} | POST /playlists/:id/favorite {favorite}
 *   GET|POST /playlists/:id/comments（无此接口时人话提示）
 *   GET    /artists/:idOrName | GET /albums/:idOrName（失败降级站内搜索拼页）
 * 接口异常一律人话提示 + 重试，绝不白屏。
 *
 * 后台播放：MediaSession API（锁屏/通知栏封面歌名歌手+播放暂停切歌）；
 * 原生桥前台媒体服务按候选方法名探测调用（startMediaService /
 * startMusicService / startForegroundMediaService / showMediaNotification /
 * updateMediaNotification / setMediaSession 等，入参 JSON 字符串
 * {title,artist,album,cover,playing,duration,position}；stop* 同理；
 * requestAudioFocus/abandonAudioFocus、getMediaVolume/setMediaVolume）。
 * 原生侧可回调 window.__xcMusicBridgeEvent(json) 或派发
 * CustomEvent('xc-music-event'|'xc-audio-focus'|'xc-call-state', {detail})
 * 通知 play/pause/next/prev/stop、focus_loss(_transient)/focus_gain、
 * call_start/call_end，前端据此暂停/恢复。无桥时降级 MediaSession 并在
 * 播放页明示。熄屏不暂停（visibility 只存状态+同步桥）。
 * ============================================================ */
(function () {
  'use strict';
  if (window.__music113) return;

  var BASE = '/api/music113';
  var REMOTE = 'https://example.com'; /* 开源占位：打包 APK 前必须改成你自己的服务器地址（与 SITE_URL 一致） */
  var QUALITIES = [
    { id: 'standard', name: '标准', desc: '约 128kbps，省流量' },
    { id: 'high', name: '较高', desc: '约 192kbps' },
    { id: 'hd', name: '高清', desc: '约 320kbps' },
    { id: 'lossless', name: '无损', desc: 'FLAC 原文件，费流量' },
  ];
  var MODES = [
    { id: 'order', name: '顺序播放' },
    { id: 'loop', name: '列表循环' },
    { id: 'one', name: '单曲循环' },
    { id: 'shuffle', name: '随机播放' },
  ];
  var TABS = [
    { id: 'recommend', name: '推荐' },
    { id: 'rank', name: '排行榜' },
    { id: 'search', name: '搜索' },
    { id: 'liked', name: '我喜欢' },
    { id: 'recent', name: '最近播放' },
    { id: 'uploads', name: '我的上传' },
    { id: 'playlists', name: '我的歌单' },
  ];

  /* ---------- 基础工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function toast2(msg) {
    if (typeof window.toast === 'function') { window.toast(msg); return; }
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;top:calc(16px + env(safe-area-inset-top));transform:translateX(-50%);background:rgba(20,22,28,.94);color:#fff;padding:10px 17px;border-radius:999px;font-size:13px;z-index:99999;max-width:88vw;text-align:center;';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2400);
  }
  function token() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
  function meInfo() {
    try { if (typeof me !== 'undefined' && me && me.id) return me; } catch (e) {}
    try { return JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null') || {}; } catch (e) { return {}; }
  }
  function uid() { var m = meInfo(); return m && m.id ? String(m.id) : 'anon'; }
  function bridge() { return window.XCBridge || window.AndroidBridge || window.XiaoChatNative || null; }
  function inApp() {
    return location.hostname === 'appassets.androidplatform.net' || !!bridge()
      || !!((window.__XC_VERSION__ && window.__XC_VERSION__.inApp));
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }
  function fmtSize(bytes) {
    bytes = Number(bytes) || 0;
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  function fmtCount(n) {
    n = Number(n) || 0;
    return n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + '万' : String(n);
  }
  function fmtDate(v) {
    if (!v) return '';
    var d = new Date(typeof v === 'number' && v < 1e12 ? v * 1000 : v);
    if (isNaN(d.getTime())) return '';
    var diff = Date.now() - d.getTime();
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  }
  /* 封面/流地址安全化：只放行 http(s)/data/blob/站内相对路径 */
  function safeUrl(u) {
    u = String(u == null ? '' : u).trim();
    if (!u) return '';
    if (/^(https?:|data:image\/|blob:)/i.test(u)) return u;
    if (u.charAt(0) === '/' && u.charAt(1) !== '/') return u;
    return '';
  }
  /* 媒体元素直连地址：APK 本地源下 /api、/uploads 补线上域名（不走桥代理） */
  function mediaUrl(u) {
    u = safeUrl(u);
    if (!u) return '';
    if (u.charAt(0) === '/' && inApp()) return REMOTE + u;
    return u;
  }

  /* ---------- 线条 SVG 图标 ---------- */
  var ICONS = {
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    comment: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>',
    download: '<path d="M12 3v11"/><path d="m7 10 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    upload: '<path d="M12 15V4"/><path d="m7 8 5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    chevR: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
    down: '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    check: '<path d="M4.5 12.5 10 18 19.5 6.5"/>',
    trash: '<path d="M4 7h16M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/>',
    edit: '<path d="M17 3.5a2.8 2.8 0 1 1 4 4L8 20.5l-5 1.2 1.2-5z"/>',
    list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    queue: '<path d="M4 6h13M4 11h13M4 16h8"/><path d="m16.5 15.5 5 3-5 3z"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    shuffle: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="m4 4 5 5"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.8a4.6 4.6 0 0 1 0 6.4M18.3 6a8.4 8.4 0 0 1 0 12"/>',
    volumeLow: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 9.5a3.6 3.6 0 0 1 0 5"/>',
    clock: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/><path d="M12 7.5V12l3.2 2"/>',
    chart: '<path d="M5 20v-9M12 20V4M19 20v-6"/><path d="M3 20h18"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
    bookmark: '<path d="M6.5 3.5h11V21L12 16.8 6.5 21z"/>',
    sliders: '<path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="12" r="2.2"/><circle cx="18" cy="17" r="2.2"/>',
    database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
    lyrics: '<path d="M5 5h14M5 10h10M5 15h13M5 20h7"/>',
    gauge: '<path d="M4 14.5a8 8 0 1 1 16 0"/><path d="m12 14.5 4-4.5"/><path d="M3.5 18.5h17"/>',
    alert: '<path d="M12 3.5 2.8 20h18.4z"/><path d="M12 10v4.5M12 17.4h.01"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3v4h-4"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4.5 17.5 4.8-4.8 3.4 3.4 3-3 4.8 4.9"/>',
    file: '<path d="M6 2.5h8L19 7.5v14H6z"/><path d="M13.5 2.5v5.5H19"/>',
    thumb: '<path d="M7 21V10.5"/><path d="M7 10.5 11.6 3c1.6 0 2.7 1.2 2.6 2.8L13.6 10h6.2a2 2 0 0 1 2 2.5l-1.1 6A2.4 2.4 0 0 1 18.3 20H7"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  };
  var FILL_ICONS = {
    play: '<path d="M8 5.2v13.6c0 .9 1 1.5 1.8 1L20 13a1.15 1.15 0 0 0 0-2L9.8 4.2C9 3.7 8 4.3 8 5.2z"/>',
    pause: '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/>',
    next: '<path d="M5.5 6.2v11.6c0 .9 1 1.5 1.8 1l8.2-5.8a1.15 1.15 0 0 0 0-2L7.3 5.2c-.8-.5-1.8.1-1.8 1z"/><path d="M17.2 5h2.3v14h-2.3z"/>',
    prev: '<path d="M18.5 6.2v11.6c0 .9-1 1.5-1.8 1l-8.2-5.8a1.15 1.15 0 0 1 0-2l8.2-5.8c.8-.5 1.8.1 1.8 1z"/><path d="M4.5 5h2.3v14H4.5z"/>',
  };
  function icon(name, size) {
    size = size || 20;
    if (FILL_ICONS[name]) {
      return '<span class="m113-ic"><svg viewBox="0 0 24 24" width="' + size + '" height="' + size
        + '" fill="currentColor" aria-hidden="true">' + FILL_ICONS[name] + '</svg></span>';
    }
    return '<span class="m113-ic"><svg viewBox="0 0 24 24" width="' + size + '" height="' + size
      + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + (ICONS[name] || ICONS.music) + '</svg></span>';
  }

  /* ---------- 状态 ---------- */
  var prefs = { mode: 'loop', quality: 'high', volume: 1, speed: 1 }; /* v1.23.45 播放速度 */
  try {
    var savedPrefs = JSON.parse(localStorage.getItem('xc_m113_prefs') || 'null');
    if (savedPrefs) {
      if (MODES.some(function (m) { return m.id === savedPrefs.mode; })) prefs.mode = savedPrefs.mode;
      if (QUALITIES.some(function (q) { return q.id === savedPrefs.quality; })) prefs.quality = savedPrefs.quality;
      if (savedPrefs.volume != null) prefs.volume = Math.min(1, Math.max(0, Number(savedPrefs.volume)));
      if ([0.5,0.75,1,1.25,1.5,2].indexOf(Number(savedPrefs.speed)) >= 0) prefs.speed = Number(savedPrefs.speed);
    }
  } catch (e) {}
  function savePrefs() { try { localStorage.setItem('xc_m113_prefs', JSON.stringify(prefs)); } catch (e) {} }

  var S = {
    open: false, tab: 'recommend', stack: [], /* 子页栈 [{title, render}] */
    queue: [], qi: -1, shuffleHist: [], song: null,
    playing: false, waiting: false, mode: prefs.mode, quality: prefs.quality,
    lrc: [], lrcPlain: [], lrcIdx: -1, showLyrics: false, lyricHoldUntil: 0,
    rankType: 'hot', searchQ: '', searchType: 'all', searchTimer: 0,
    dataCache: {}, errStreak: 0, triedBlobFor: '', blobUrl: '',
    resumeOnGain: false, bridgeMedia: 'unknown', /* native | none */
    /* 5.0.4 播放意图与自愈：wantPlay=用户想听（显式暂停/停止/睡眠才清），
       意外暂停（系统抢焦点等）与卡死自动续播/重连，不再停住点不动 */
    wantPlay: false, autoResumeN: 0, recoverN: 0, lastPos: -1, lastPosAt: 0, watchdog: 0,
    cachedIds: {}, downloading: {}, /* id -> AbortController */
    playerOpen: false, seeking: false, triedSignFor: '', stallTimer: 0, loadSeq1293: 0, viewSeq: 0, searchSeq: 0, restorePos: 0, sleepAt: 0, sleepTimer: 0, sleepEndSong: false,
  };
  var songsById = {}, playlistsById = {};
  var audio = null, pageEl = null, playerEl = null, miniEl = null, sheetEl = null;

  /* ---------- 接口 ---------- */
  function apiCall(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts);
    var headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.msg || d.message || '请求失败'); e.code = d.code; e.status = r.status; e.data = d; throw e; }
        return d;
      });
    });
  }
  function mApi(path, opts) { return apiCall(BASE + path, opts); }
  /* 依次试候选路径（主约定 404 时走兜底），全部失败抛最后一个错 */
  function mApiTry(paths, opts) {
    var i = 0;
    function next(lastErr) {
      if (i >= paths.length) return Promise.reject(lastErr || new Error('请求失败'));
      return mApi(paths[i++], opts).catch(function (e) {
        if (e && (e.status === 404 || e.status === 405)) return next(e);
        throw e;
      });
    }
    return next(null);
  }
  function friendlyErr(e, what) {
    if (!e) return what + '失败，请稍后再试';
    if (e.status === 404 || e.status === 405) return '音乐服务暂时连不上，检查网络后点重试';
    if (e.status === 401) return '登录已过期，请重新登录后再听';
    if (e.status === 403) return e.message || '没有权限做这个操作';
    if (e.status === 413) return '文件太大了，换个小一点的再传';
    if (/timeout|超时/i.test(e.message || '')) return '网络超时，检查网络后重试';
    if (/failed to fetch|network|load failed/i.test(e.message || '')) return '连不上服务器，检查网络后重试';
    return e.message || (what + '失败，请稍后再试');
  }
  function unwrap(d) {
    if (d && typeof d === 'object' && !Array.isArray(d)
      && d.data && typeof d.data === 'object') return d.data;
    return d;
  }
  function pickList(d, keys) {
    d = unwrap(d);
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    for (var i = 0; i < keys.length; i++) {
      if (Array.isArray(d[keys[i]])) return d[keys[i]];
    }
    return [];
  }

  /* ---------- 数据归一化（后端字段多别名容错） ---------- */
  function normSong(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var s = {
      id: raw.id != null ? raw.id : raw.song_id,
      title: raw.title || raw.name || '未命名歌曲',
      artist: raw.artist || raw.artist_name || raw.singer || '未知歌手',
      artistId: raw.artist_id != null ? raw.artist_id : null,
      album: raw.album || raw.album_name || '',
      albumId: raw.album_id != null ? raw.album_id : null,
      cover: safeUrl(raw.cover || raw.cover_url || raw.artwork || raw.pic || raw.image || ''),
      duration: Number(raw.duration || raw.duration_sec || raw.length || 0) || 0,
      plays: Number(raw.plays || raw.play_count || raw.playCount || 0) || 0,
      likeCount: Number(raw.like_count || raw.likes || raw.favorite_count || 0) || 0,
      commentCount: Number(raw.comment_count || raw.comments_count || raw.comments || 0) || 0,
      liked: !!(raw.liked || raw.is_liked || raw.faved || raw.favorited || raw.is_favorite || raw.is_favorited), /* v1.23.45 faved也算我喜欢 */
      lrc: raw.lrc || raw.lyrics || raw.lyric || '',
      url: safeUrl(raw.stream_url || raw.url || raw.audio_url || raw.file_url || ''),
      ownerId: raw.owner_id != null ? raw.owner_id : (raw.user_id != null ? raw.user_id : raw.uploader_id),
      uploader: raw.uploader_name || raw.owner_name || raw.username || '',
      format: String(raw.format || raw.ext || '').toLowerCase(),
      size: Number(raw.size || raw.file_size || 0) || 0,
      isPublic: raw.is_public == null ? true : !!raw.is_public,
      createdAt: raw.created_at || raw.createdAt || '',
    };
    if (s.id == null) return null;
    var old = songsById[s.id];
    if (old) { /* 合并：新数据覆盖，旧的歌词/地址不丢 */
      if (!s.lrc && old.lrc) s.lrc = old.lrc;
      if (!s.url && old.url) s.url = old.url;
      if (!s.cover && old.cover) s.cover = old.cover;
      if (!s.duration && old.duration) s.duration = old.duration;
    }
    songsById[s.id] = s;
    return s;
  }
  function normSongs(list) {
    return (list || []).map(normSong).filter(Boolean);
  }
  function normPlaylist(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var p = {
      id: raw.id != null ? raw.id : raw.playlist_id,
      name: raw.name || raw.title || '未命名歌单',
      desc: raw.description || raw.desc || raw.intro || '',
      cover: safeUrl(raw.cover || raw.cover_url || raw.pic || raw.image || ''),
      count: Number(raw.song_count || raw.count || raw.total || (Array.isArray(raw.songs) ? raw.songs.length : 0)) || 0,
      ownerId: raw.owner_id != null ? raw.owner_id : (raw.user_id != null ? raw.user_id : raw.creator_id),
      owner: raw.owner_name || raw.creator_name || raw.username || '',
      isPublic: raw.is_public == null ? (raw.public == null ? true : !!raw.public) : !!raw.is_public,
      likeCount: Number(raw.like_count || raw.likes || 0) || 0,
      liked: !!(raw.liked || raw.is_liked),
      favorited: !!(raw.favorited || raw.is_favorited || raw.collected || raw.is_collected),
      playCount: Number(raw.play_count || raw.plays || 0) || 0,
      songs: Array.isArray(raw.songs) ? normSongs(raw.songs) : null,
    };
    if (p.id == null) return null;
    playlistsById[p.id] = p;
    return p;
  }
  function normPlaylists(list) { return (list || []).map(normPlaylist).filter(Boolean); }
  function normComment(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
      id: raw.id,
      userId: raw.user_id != null ? raw.user_id : raw.author_id,
      name: raw.username || raw.user_name || raw.nickname || raw.name || '小聊用户',
      avatar: safeUrl(raw.avatar || raw.avatar_url || ''),
      content: raw.content || raw.text || '',
      likeCount: Number(raw.like_count || raw.likes || 0) || 0,
      liked: !!(raw.liked || raw.is_liked),
      createdAt: raw.created_at || raw.createdAt || '',
    };
  }
  function isMine(ownerId) {
    return ownerId != null && String(ownerId) === String(uid());
  }

  /* ---------- 离线缓存（IndexedDB 存音频 Blob） ---------- */
  var idbPromise = null;
  function idb() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('这台设备不支持离线缓存'));
      var req = indexedDB.open('xc-music113', 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('songs')) {
          req.result.createObjectStore('songs', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('离线缓存打开失败')); };
    });
    return idbPromise;
  }
  function idbTx(mode, fn) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('songs', mode);
        var store = tx.objectStore('songs');
        var req = fn(store);
        tx.oncomplete = function () { resolve(req && req.result); };
        tx.onerror = function () { reject(tx.error || new Error('离线缓存操作失败')); };
        if (req) req.onerror = function () { reject(req.error); };
      });
    });
  }
  function cacheGet(id) {
    return idbTx('readonly', function (st) { return st.get(String(id)); })
      .catch(function () { return null; });
  }
  function cacheList() {
    return idbTx('readonly', function (st) { return st.getAll(); })
      .then(function (rows) { return rows || []; }).catch(function () { return []; });
  }
  function cachePut(song, blob, quality) {
    return idbTx('readwrite', function (st) {
      return st.put({
        id: String(song.id), title: song.title, artist: song.artist, album: song.album,
        cover: song.cover, duration: song.duration, blob: blob,
        size: blob.size, quality: quality || S.quality, at: Date.now(),
      });
    }).then(function () { S.cachedIds[song.id] = true; });
  }
  function cacheDelete(id) {
    return idbTx('readwrite', function (st) { return st.delete(String(id)); })
      .then(function () { delete S.cachedIds[id]; });
  }
  function refreshCachedIds() {
    return cacheList().then(function (rows) {
      S.cachedIds = {};
      rows.forEach(function (r) { S.cachedIds[r.id] = true; });
      return rows;
    });
  }

  /* ---------- 本地最近播放（接口失败时兜底展示） ---------- */
  function recentKey() { return 'xc_m113_recent_' + uid(); }
  function localRecent() {
    try { return JSON.parse(localStorage.getItem(recentKey()) || '[]'); } catch (e) { return []; }
  }
  function pushLocalRecent(song) {
    try {
      var list = localRecent().filter(function (s) { return String(s.id) !== String(song.id); });
      list.unshift({
        id: song.id, title: song.title, artist: song.artist, album: song.album,
        cover: song.cover, duration: song.duration, at: Date.now(),
      });
      localStorage.setItem(recentKey(), JSON.stringify(list.slice(0, 60)));
    } catch (e) {}
  }
  function saveSession() {
    try {
      if (!S.song) { localStorage.removeItem('xc_m113_session_' + uid()); return; }
      localStorage.setItem('xc_m113_session_' + uid(), JSON.stringify({
        queue: S.queue.slice(0, 100).map(function (s) {
          return { id: s.id, title: s.title, artist: s.artist, album: s.album, cover: s.cover, duration: s.duration, liked: s.liked };
        }),
        qi: S.qi, pos: audio ? Math.floor(audio.currentTime || 0) : 0, at: Date.now(),
      }));
    } catch (e) {}
  }

  /* ---------- 原生桥媒体服务（候选探测，无则降级） ---------- */
  function bridgePayload() {
    var s = S.song || {};
    return {
      title: s.title || '', artist: s.artist || '', album: s.album || '',
      cover: s.cover ? mediaUrl(s.cover) : '',
      playing: !!S.playing,
      duration: audio && isFinite(audio.duration) ? Math.floor(audio.duration) : (s.duration || 0),
      position: audio ? Math.floor(audio.currentTime || 0) : 0,
      songId: s.id != null ? String(s.id) : '',
    };
  }
  function bridgeTry(names, payload) {
    var b = bridge(); if (!b) return false;
    for (var i = 0; i < names.length; i++) {
      if (typeof b[names[i]] === 'function') {
        try {
          var v = payload === undefined ? b[names[i]]() : b[names[i]](JSON.stringify(payload));
          if (v === false || v === 'false') continue;
          return true;
        } catch (e) {}
      }
    }
    return false;
  }
  function bridgeMediaUpdate() {
    if (!S.song) return;
    var ok = bridgeTry([
      'startMediaService', 'startMusicService', 'startForegroundMediaService',
      'showMediaNotification', 'updateMediaNotification', 'setMediaSession',
      'mediaSessionUpdate', 'startMediaNotification', 'updateNowPlaying',
    ], bridgePayload());
    S.bridgeMedia = ok ? 'native' : 'none';
    updateBgNote();
  }
  function bridgeMediaStop() {
    bridgeTry([
      'stopMediaService', 'stopMusicService', 'stopForegroundMediaService',
      'hideMediaNotification', 'clearMediaSession', 'stopMediaNotification',
      'clearNowPlaying',
    ]);
    bridgeTry(['abandonAudioFocus', 'releaseAudioFocus']);
  }
  function bridgeVolumeGet() {
    var b = bridge(); if (!b) return null;
    var names = ['getMediaVolume', 'getVolume', 'getMusicVolume'];
    for (var i = 0; i < names.length; i++) {
      if (typeof b[names[i]] === 'function') {
        try {
          var v = Number(b[names[i]]());
          if (isFinite(v)) return v > 1 ? Math.min(1, v / 100) : Math.max(0, v);
        } catch (e) {}
      }
    }
    return null;
  }
  function bridgeVolumeSet(v) {
    var b = bridge(); if (!b) return false;
    var names = ['setMediaVolume', 'setVolume', 'setMusicVolume'];
    for (var i = 0; i < names.length; i++) {
      if (typeof b[names[i]] === 'function') {
        try { b[names[i]](Math.round(v * 100)); return true; } catch (e) {}
        try { b[names[i]](v); return true; } catch (e) {}
      }
    }
    return false;
  }
  function bgNoteText() {
    /* v1.23.44 人话提示：不显示技术话 */
    if (S.bridgeMedia === 'native') return '锁屏和通知栏可以暂停、切歌、拖进度，熄屏继续播放';
    if (inApp()) return '播放后锁屏和通知栏可以暂停、切歌，熄屏继续播放';
    return '网页版锁屏控制由浏览器决定，熄屏可能暂停；用小聊 App 可锁屏切歌、熄屏续播';
  }
  function updateBgNote() {
    var el = $('m113BgNote');
    if (el) el.textContent = bgNoteText();
  }

  /* ---------- MediaSession（锁屏/通知栏控件） ---------- */
  var msReady = false;
  function setupMediaSession() {
    if (msReady || !('mediaSession' in navigator)) return;
    msReady = true;
    var ms = navigator.mediaSession;
    function set(action, fn) { try { ms.setActionHandler(action, fn); } catch (e) {} }
    set('play', function () { resumePlay(); });
    set('pause', function () { pausePlay(); });
    set('previoustrack', function () { prevTrack(); });
    set('nexttrack', function () { nextTrack(false); });
    set('stop', function () { stopMusic113(); });
    set('seekto', function (d) { if (d && d.seekTime != null) seekTo(d.seekTime); });
    set('seekbackward', function (d) { seekBy(-((d && d.seekOffset) || 10)); });
    set('seekforward', function (d) { seekBy((d && d.seekOffset) || 10); });
  }
  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    setupMediaSession();
    var ms = navigator.mediaSession, s = S.song;
    try {
      if (!s) { ms.metadata = null; ms.playbackState = 'none'; return; }
      var artwork = s.cover ? [96, 192, 384, 512].map(function (sz) {
        return { src: mediaUrl(s.cover), sizes: sz + 'x' + sz, type: 'image/jpeg' };
      }) : [];
      ms.metadata = new window.MediaMetadata({
        title: s.title, artist: s.artist, album: s.album || '小聊音乐', artwork: artwork,
      });
      ms.playbackState = S.playing ? 'playing' : 'paused';
    } catch (e) {}
    updatePositionState();
  }
  var lastPosStateAt = 0;
  var lastBridgeSyncAt = 0; /* v1.23.44 锁屏进度校准节流 */
  function updatePositionState(force) {
    if (!('mediaSession' in navigator) || !audio) return;
    var now = Date.now();
    if (!force && now - lastPosStateAt < 1000) return;
    lastPosStateAt = now;
    try {
      if (isFinite(audio.duration) && audio.duration > 0) {
        navigator.mediaSession.setPositionState({
          duration: audio.duration,
          playbackRate: audio.playbackRate || 1,
          position: Math.min(audio.currentTime || 0, audio.duration),
        });
      }
    } catch (e) {}
  }

  /* ---------- 音频引擎 ---------- */
  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = 'auto';
    audio.muted = false;
    if (!(prefs.volume > 0.01)) prefs.volume = 0.85; /* v1.23.60 睡眠淡出/旧偏好把音量存成0时别永久无声 */
    audio.volume = prefs.volume;
    audio.playbackRate = prefs.speed || 1; /* v1.23.45 变速 */
    /* 不设 crossOrigin：服务端未必给 CORS，设了反而播不了 */
    audio.addEventListener('play', function () {
      S.playing = true; S.resumeOnGain = false; S.wantPlay = true;
      S.lastPos = audio.currentTime || 0; S.lastPosAt = Date.now();
      syncPlayUI(); updateMediaSession(); bridgeMediaUpdate();
      /* 5.0.4 不再经桥 requestAudioFocus：WebView 媒体自己持有音频焦点，
         桥再申请 AUDIOFOCUS_GAIN 会把焦点从 WebView 抢走，系统随即暂停
         <audio>（播一会儿自己停）；用户再点播放，WebView 抢回焦点又触发
         focus_loss 暂停，来回抢焦点导致怎么点都续不上。焦点丢失时
         WebView 本身会暂停元素，pause 事件同步 UI 即可。 */
      armWatchdog1305();
    });
    audio.addEventListener('playing', function () {
      S.waiting = false; S.errStreak = 0; clearTimeout(S.stallTimer); syncPlayUI();
      S.lastPos = audio.currentTime || 0; S.lastPosAt = Date.now();
    });
    audio.addEventListener('pause', function () {
      var wasWant = S.wantPlay;
      S.playing = false; S.waiting = false; clearTimeout(S.stallTimer); syncPlayUI(); updateMediaSession();
      if (S.song) bridgeMediaUpdate();
      saveSession();
      /* 5.0.4 意外暂停自愈：用户没点暂停（wantPlay 仍真）却被系统/焦点/
         切后台停掉，稍等自动续播；显式暂停走 pausePlay 会清 wantPlay。
         连续自愈上限防与系统打架，正常推进后计数清零（看门狗里）。 */
      if (wasWant && S.song && !audio.ended && S.autoResumeN < 6) {
        S.autoResumeN++;
        setTimeout(function () {
          if (S.wantPlay && S.song && audio.paused && !audio.ended) playAudio();
        }, 700);
      }
    });
    audio.addEventListener('waiting', function () { S.waiting = true; syncPlayUI(); });
    audio.addEventListener('canplay', function () { S.waiting = false; syncPlayUI(); });
    audio.addEventListener('loadedmetadata', function () {
      if (S.song && audio.duration && isFinite(audio.duration)) S.song.duration = Math.round(audio.duration);
      updateProgressUI(true); updatePositionState(true);
    });
    audio.addEventListener('timeupdate', function () {
      updateProgressUI(false); syncLyric(); updatePositionState(false);
      /* v1.23.44 锁屏进度定期校准（缓冲/切网后不漂移），15 秒一次不刷屏 */
      var now = Date.now();
      if (S.playing && S.song && now - lastBridgeSyncAt > 15000) {
        lastBridgeSyncAt = now; bridgeMediaUpdate();
      }
    });
    audio.addEventListener('ended', function () {
      if (S.sleepEndSong) { S.wantPlay = false; setSleep(0, true); toast2('睡眠定时：这首播完，已暂停'); syncPlayUI(); return; } /* v1.23.45 播完当前首停 */
      nextTrack(true);
    });
    audio.addEventListener('volumechange', function () {
      if (!S.sleepFading) { prefs.volume = audio.volume; savePrefs(); } /* v1.23.45 睡眠淡出不覆盖用户音量 */
      syncVolumeUI();
    });
    audio.addEventListener('error', function () { onAudioError(); });
    return audio;
  }
  function streamPath(song, quality) {
    return BASE + '/songs/' + encodeURIComponent(song.id) + '/stream?quality='
      + encodeURIComponent(quality || S.quality)
      + (token() ? '&token=' + encodeURIComponent(token()) : '');
  }
  function withQuality1293(u) {
    /* v1.23.60 签名直链也要带当前音质：旧版不带 quality，服务端按默认 high
       对 FLAC 整首转码完才回第一个字节，点播放像卡死无声；无损档必须直达原文件。 */
    u = String(u || '');
    if (!u || u.indexOf('/stream') < 0 || /[?&]quality=/.test(u)) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'quality=' + encodeURIComponent(S.quality);
  }
  function onlineSource1293(song) {
    if (song.url) return { url: mediaUrl(withQuality1293(song.url)), blob: false };
    return { url: mediaUrl(streamPath(song)), blob: false };
  }
  function resolveSource(song) {
    /* v1.23.60 未下载的歌绝不先等 IndexedDB：WebView 里 IDB 打开被堵时
       cacheGet 永不 settle，audio.src 一直为空、点播放无声卡死（真机实测）。
       只有明确已缓存才查 IDB，且 700ms 超时立刻走在线流。 */
    if (!S.cachedIds[song.id]) return Promise.resolve(onlineSource1293(song));
    return Promise.race([
      cacheGet(song.id),
      new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 700); }),
    ]).then(function (row) {
      if (row && row.blob) {
        return { url: URL.createObjectURL(row.blob), blob: true, cached: true };
      }
      return onlineSource1293(song);
    }).catch(function () { return onlineSource1293(song); });
  }
  function revokeBlob() {
    if (S.blobUrl) { try { URL.revokeObjectURL(S.blobUrl); } catch (e) {} S.blobUrl = ''; }
  }
  function loadSong(song, opts) {
    opts = opts || {};
    ensureAudio();
    /* 停掉旧版 features32 播放器，防双播 */
    try {
      if (typeof window.stopMusic === 'function' && $('miniPlayer')) window.stopMusic();
    } catch (e) {}
    S.song = song; S.lrcIdx = -1; S.triedBlobFor = ''; S.triedOrigFor = ''; S.triedSignFor = '';
    var loadSeq1293 = ++S.loadSeq1293;
    audio.muted = false;
    if (!(audio.volume > 0.01) && !S.sleepFading) audio.volume = prefs.volume > 0.01 ? prefs.volume : 0.85;
    if (opts.autoplay !== false) { S.waiting = true; S.wantPlay = true; } else S.wantPlay = false;
    audio.playbackRate = prefs.speed || 1; /* v1.23.45 切歌保持变速 */
    parseLyrics(song.lrc || '');
    renderMini(); renderPlayer(); syncRowsPlaying(); updateEntryNow();
    updateMediaSession();
    var startAt = opts.startAt || 0;
    /* fix1294 同步设源保手势：异步resolve后play被WebView自动播放策略拦无声 */
    if(!S.cachedIds[song.id]){var _o=onlineSource1293(song);audio.src=_o.url;audio.load();
      if(startAt>0){var _seek1297=function(){audio.removeEventListener('loadedmetadata',_seek1297);if(S.song===song&&loadSeq1293===S.loadSeq1293){try{audio.currentTime=startAt;}catch(e){}}};audio.addEventListener('loadedmetadata',_seek1297);} /* fix1297 在线切音质/恢复进度不再从头 */
      if(opts.autoplay!==false){armStallWatchdog1293(song,loadSeq1293);playAudio();}}
    return resolveSource(song).then(function (src) { if(!src.blob && audio.src) return;
      if (S.song !== song || loadSeq1293 !== S.loadSeq1293) return; /* 已切歌 */
      revokeBlob();
      if (src.blob) S.blobUrl = src.url;
      audio.src = src.url;
      audio.load();
      if (startAt > 0) {
        var seekOnce = function () {
          audio.removeEventListener('loadedmetadata', seekOnce);
          try { audio.currentTime = startAt; } catch (e) {}
        };
        audio.addEventListener('loadedmetadata', seekOnce);
      }
      if (opts.autoplay !== false) { armStallWatchdog1293(song, loadSeq1293); return playAudio(); }
    }).then(function () {
      if (opts.record !== false) recordPlay(song);
      saveSession();
    }).catch(function (e) {
      toast2(friendlyErr(e, '播放'));
    });
  }
  function armStallWatchdog1293(song, seq) {
    clearTimeout(S.stallTimer);
    S.stallTimer = setTimeout(function () {
      if (!S.song || S.song !== song || seq !== S.loadSeq1293 || !audio) return;
      if (S.playing && audio.readyState >= 2 && !audio.paused) return;
      if (audio.paused && audio.readyState >= 2) return; /* 用户自己暂停不抢 */
      /* 8 秒还没出声：多半签名过期/转码等待/直连被拦，自动换新签名重试一次，
         再不行走 blob 降级，绝不无限转圈无声。 */
      toast2('缓冲有点慢，正在换一条线路重试…');
      onAudioError(true);
    }, 8000);
  }
  function playAudio() {
    ensureAudio();
    audio.muted = false;
    if (!(audio.volume > 0.01) && !S.sleepFading) audio.volume = prefs.volume > 0.01 ? prefs.volume : 0.85;
    var p = audio.play();
    if (p && p.catch) {
      return p.catch(function (e) {
        if (e && e.name === 'NotAllowedError') { S.waiting = false; syncPlayUI(); toast2('点一下播放键开始听歌'); return; }
        /* 直连失败会走 error 事件降级（原直链/blob），别先误报 */
        var willFallback = S.song && !S.cachedIds[S.song.id]
          && (S.triedBlobFor !== String(S.song.id)
            || (S.song._origUrl && S.triedOrigFor !== String(S.song.id)));
        if (e && e.name !== 'AbortError' && !willFallback) toast2('播放失败，检查网络后重试');
      });
    }
    return Promise.resolve();
  }
  /* 5.0.4 源已坏（error/无源/签名过期后降级链耗尽）时整首重连：
     重置降级标记、换新签名从原进度续播。旧版 resumePlay 只对坏源
     反复 play()，永远播不出来（真机“暂停后没办法继续”）。 */
  function recoverSource1305() {
    if (!S.song || !audio) return;
    var pos = audio.currentTime || S.restorePos || 0;
    S.triedSignFor = ''; S.triedOrigFor = ''; S.triedBlobFor = ''; S.errStreak = 0;
    if (S.song.url) S.song._origUrl = S.song.url;
    S.song.url = ''; /* 强制走 stream 接口拿新签名 */
    loadSong(S.song, { record: false, startAt: pos });
  }
  /* 5.0.4 播放看门狗：播着但进度 12 秒不动（断流卡死）或源报错，
     自动重连续播；进度正常推进则清自愈计数。用户显式暂停不抢。 */
  function armWatchdog1305() {
    if (S.watchdog) return;
    S.watchdog = setInterval(function () {
      if (!S.wantPlay || !S.song || !audio || audio.ended) return;
      var now = Date.now(), pos = audio.currentTime || 0;
      if (!audio.paused && pos > S.lastPos + 0.5) {
        S.lastPos = pos; S.lastPosAt = now; S.autoResumeN = 0; S.recoverN = 0;
        return;
      }
      if (audio.error || audio.networkState === 3) {
        if (S.recoverN < 3) { S.recoverN++; toast2('连接断了，正在重新连接…'); recoverSource1305(); }
        return;
      }
      if (!audio.paused && S.lastPosAt && now - S.lastPosAt > 12000 && S.recoverN < 3) {
        S.recoverN++; S.lastPosAt = now;
        toast2('缓冲卡住了，正在重新连接…');
        recoverSource1305();
      }
    }, 3000);
  }
  function resumePlay() {
    if (!S.song) return;
    S.wantPlay = true; S.autoResumeN = 0;
    if (!audio || !audio.src) {
      var pos = S.restorePos || 0;
      S.restorePos = 0;
      loadSong(S.song, { record: false, startAt: pos });
      return;
    }
    if (audio.error || audio.networkState === 3) { recoverSource1305(); return; }
    playAudio();
  }
  function pausePlay() { S.wantPlay = false; if (audio) audio.pause(); }
  function togglePlay() {
    if (!S.song) return;
    if (S.playing) pausePlay(); else resumePlay();
  }
  function recordPlay(song) {
    pushLocalRecent(song);
    song.plays = (song.plays || 0) + 1;
    mApi('/songs/' + encodeURIComponent(song.id) + '/play', { method: 'POST', body: {} })
      .then(function (d) {
        d = unwrap(d) || {};
        var lrc = d.lrc || d.lyrics || '';
        if (lrc && S.song === song && !song.lrc) { song.lrc = lrc; parseLyrics(lrc); renderLyrics(); }
        if (d.url || d.stream_url) song.url = safeUrl(d.stream_url || d.url) || song.url;
      })
      .catch(function () { /* v1.23.60 不再重试同一/play，防服务端已计数时双计播放量 */ });
    if (!song.lrc) fetchLyrics(song);
  }
  function fetchLyrics(song) {
    mApiTry(['/songs/' + encodeURIComponent(song.id) + '/lyrics',
      '/songs/' + encodeURIComponent(song.id)])
      .then(function (d) {
        d = unwrap(d) || {};
        var lrc = d.lrc || d.lyrics || d.lyric || (d.song && (d.song.lrc || d.song.lyrics)) || '';
        if (lrc && S.song === song) { song.lrc = lrc; parseLyrics(lrc); renderLyrics(); }
      }).catch(function () {});
  }
  function onAudioError(fromStall1293) {
    if (!S.song || !audio) return;
    var song = S.song;
    /* v1.23.60 第一降级：签名直链可能已过期（列表缓存停留超1小时）或服务端
       转码等待超时，先换一条新签名直链重试，别直接整首下载 blob。 */
    if (S.triedSignFor !== String(song.id) && !S.cachedIds[song.id]) {
      S.triedSignFor = String(song.id);
      mApi('/songs/' + encodeURIComponent(song.id) + '/sign').then(function (d) {
        d = unwrap(d) || {};
        if (S.song !== song) return;
        if (d.stream_url) song.url = safeUrl(d.stream_url) || song.url;
        var pos1293 = audio.currentTime || 0;
        audio.src = mediaUrl(withQuality1293(song.url || streamPath(song)));
        audio.load();
        if (pos1293 > 1) {
          var seek1293 = function () { audio.removeEventListener('loadedmetadata', seek1293); try { audio.currentTime = pos1293; } catch (e) {} };
          audio.addEventListener('loadedmetadata', seek1293);
        }
        armStallWatchdog1293(song, S.loadSeq1293);
        playAudio();
      }).catch(function () { if (S.song === song) onAudioError(true); });
      return;
    }
    if (!audio.src && !fromStall1293) return;
    if (song._origUrl && S.triedOrigFor !== String(song.id)) {
      S.triedOrigFor = String(song.id);
      song.url = song._origUrl;
      audio.src = mediaUrl(withQuality1293(song._origUrl)); audio.load(); playAudio();
      return;
    }
    /* 直连失败降级：fetch（APK 内走桥代理）整首拉成 blob 再播 */
    if (S.triedBlobFor !== String(song.id) && !S.cachedIds[song.id]) {
      S.triedBlobFor = String(song.id);
      toast2('正在缓冲这首歌…');
      fetchBlob(streamPath(song).replace(/&token=[^&]*/, '')).then(function (blob) { /* v1.23.60 blob降级走Bearer头，不把JWT放URL */
        if (S.song !== song) return;
        revokeBlob();
        S.blobUrl = URL.createObjectURL(blob);
        audio.src = S.blobUrl; audio.load(); playAudio();
      }).catch(function () { audioFailNext(); });
      return;
    }
    audioFailNext();
  }
  function audioFailNext() {
    S.errStreak++;
    if (S.errStreak < 3 && S.queue.length > 1) {
      toast2('这首歌播放失败，自动切下一首');
      setTimeout(function () { nextTrack(false); }, 650);
    } else {
      toast2('播放失败，可能是网络或歌曲文件有问题');
      S.playing = false; syncPlayUI();
    }
  }
  /* 带鉴权拉音频 blob（下载离线 / 直连失败降级共用），可取消、报进度 */
  function fetchBlob(path, opts) {
    opts = opts || {};
    var headers = {};
    if (token()) headers.Authorization = 'Bearer ' + token();
    /* v1.23.60 blob降级加90秒超时，慢网整首FLAC不再无限挂着无声 */
    var _ac = null, _tm = null;
    if (!opts.signal && window.AbortController) { _ac = new AbortController(); _tm = setTimeout(function () { try { _ac.abort(); } catch (e) {} }, 90000); }
    return fetch(path, { headers: headers, signal: opts.signal || (_ac && _ac.signal) }).then(function (r) {
      if (_tm) clearTimeout(_tm);
      if (!r.ok) {
        var e = new Error(r.status === 404 ? '歌曲文件不存在' : '下载失败（' + r.status + '）');
        e.status = r.status; throw e;
      }
      var total = Number(r.headers.get('content-length')) || 0;
      if (!r.body || !r.body.getReader || !opts.onProgress) return r.blob();
      var reader = r.body.getReader(), chunks = [], loaded = 0;
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) return new Blob(chunks, { type: r.headers.get('content-type') || 'audio/mpeg' });
          chunks.push(res.value); loaded += res.value.length;
          opts.onProgress(loaded, total);
          return pump();
        });
      }
      return pump();
    });
  }

  /* ---------- 队列与切歌 ---------- */
  function playList(songs, index, opts) {
    opts = opts || {};
    songs = (songs || []).filter(Boolean);
    if (!songs.length) { toast2('这里还没有歌'); return; }
    S.queue = songs.slice();
    S.qi = Math.max(0, Math.min(index || 0, songs.length - 1));
    S.shuffleHist = [];
    S.errStreak = 0;
    loadSong(S.queue[S.qi], opts);
    if (opts.openPlayer) openPlayer();
  }
  function playSong(song, queue) {
    if (queue && queue.length) {
      var idx = queue.findIndex(function (s) { return String(s.id) === String(song.id); });
      playList(queue, idx >= 0 ? idx : 0);
    } else if (S.song && String(S.song.id) === String(song.id)) {
      togglePlay();
    } else {
      playList([song], 0);
    }
  }
  function nextTrack(auto) {
    if (!S.queue.length) return;
    if (auto && S.mode === 'one') {
      if (audio) { audio.currentTime = 0; playAudio(); recordPlay(S.song); }
      return;
    }
    var n;
    if (S.mode === 'shuffle' && S.queue.length > 1) {
      S.shuffleHist.push(S.qi);
      do { n = Math.floor(Math.random() * S.queue.length); } while (n === S.qi);
    } else {
      n = S.qi + 1;
      if (n >= S.queue.length) {
        if (auto && S.mode === 'order') {
          S.playing = false; S.wantPlay = false; syncPlayUI(); saveSession();
          toast2('已经播完这一列歌');
          return;
        }
        n = 0;
      }
    }
    S.qi = n;
    loadSong(S.queue[n]);
  }
  function prevTrack() {
    if (!S.queue.length) return;
    if (audio && audio.currentTime > 3) { seekTo(0); return; }
    var n;
    if (S.mode === 'shuffle' && S.shuffleHist.length) n = S.shuffleHist.pop();
    else n = (S.qi - 1 + S.queue.length) % S.queue.length;
    S.qi = n;
    loadSong(S.queue[n]);
  }
  function seekTo(sec) {
    if (!audio || !isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(sec, audio.duration || sec));
    updateProgressUI(true); syncLyric(true); updatePositionState(true);
    if (S.song) bridgeMediaUpdate();
  }
  function seekBy(delta) { if (audio) seekTo((audio.currentTime || 0) + delta); }
  function setMode(mode) {
    S.mode = mode; prefs.mode = mode; savePrefs();
    var m = MODES.filter(function (x) { return x.id === mode; })[0];
    toast2(m ? m.name : mode);
    syncModeUI();
  }
  function cycleMode() {
    var i = MODES.findIndex(function (m) { return m.id === S.mode; });
    setMode(MODES[(i + 1) % MODES.length].id);
  }
  function setQuality(q) {
    if (S.quality === q) return;
    S.quality = q; prefs.quality = q; savePrefs();
    var label = (QUALITIES.filter(function (x) { return x.id === q; })[0] || {}).name || q;
    if (S.song && S.cachedIds[S.song.id]) {
      toast2('已切到' + label + '音质（当前播的是离线缓存，下次在线播放生效）');
      syncQualityUI(); return;
    }
    toast2('已切到' + label + '音质');
    syncQualityUI();
    if (S.song && audio && audio.src) {
      var pos = audio.currentTime || 0, wasPlaying = S.playing;
      if (S.song.url) S.song._origUrl = S.song.url;
      S.song.url = ''; /* 强制走 stream 接口带新音质，失败回退原直链 */
      loadSong(S.song, { startAt: pos, autoplay: wasPlaying, record: false });
    }
  }
  function setVolume(v, silent) {
    v = Math.min(1, Math.max(0, Number(v) || 0));
    ensureAudio();
    audio.volume = v;
    prefs.volume = v; savePrefs();
    bridgeVolumeSet(v);
    if (!silent) syncVolumeUI();
  }
  /* 关闭音乐并释放：停播、清源、撤 MediaSession/原生通知、释放 blob */
  function stopMusic113() {
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    revokeBlob();
    S.song = null; S.queue = []; S.qi = -1; S.playing = false; S.waiting = false; S.wantPlay = false;
    S.lrc = []; S.lrcPlain = []; S.lrcIdx = -1;
    updateMediaSession(); bridgeMediaStop();
    if (miniEl) { miniEl.remove(); miniEl = null; }
    closePlayer(true);
    syncRowsPlaying(); updateEntryNow(); saveSession();
    toast2('音乐已关闭');
  }

  /* ---------- 歌词（LRC 解析/同步） ---------- */
  function parseLyrics(text) {
    S.lrc = []; S.lrcPlain = []; S.lrcIdx = -1;
    if (!text) return;
    var offset = 0;
    var om = String(text).match(/\[offset:\s*(-?\d+)\]/i);
    if (om) offset = Number(om[1]) / 1000;
    String(text).split(/\r?\n/).forEach(function (ln) {
      var tags = ln.match(/\[\d+:\d+(?:[.:]\d+)?\]/g);
      var txt = ln.replace(/\[[^\]]+\]/g, '').trim();
      if (tags && tags.length) {
        tags.forEach(function (tag) {
          var g = /\[(\d+):(\d+)(?:[.:](\d+))?\]/.exec(tag);
          if (!g) return;
          var frac = g[3] ? Number(g[3]) / Math.pow(10, g[3].length) : 0;
          S.lrc.push({ t: Number(g[1]) * 60 + Number(g[2]) + frac + offset, txt: txt });
        });
      } else if (txt && !/^\[(ti|ar|al|by|offset):/i.test(ln.trim())) {
        S.lrcPlain.push(txt);
      }
    });
    S.lrc.sort(function (a, b) { return a.t - b.t; });
    if (S.lrc.length) S.lrcPlain = [];
  }
  function lyricIndexAt(t) {
    var lo = 0, hi = S.lrc.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (S.lrc[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }
  function syncLyric(force) {
    if (!S.lrc.length || !audio) return;
    var idx = lyricIndexAt(audio.currentTime || 0);
    if (idx === S.lrcIdx && !force) return;
    S.lrcIdx = idx;
    var box = $('m113Lyrics');
    if (!box) return;
    var lines = box.querySelectorAll('.m113-lyric');
    lines.forEach(function (el, i) { el.classList.toggle('on', i === idx); });
    var act = lines[idx];
    if (act && Date.now() > S.lyricHoldUntil) {
      var top = act.offsetTop - box.clientHeight / 2 + act.clientHeight / 2;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }
  function lyricsHtml() {
    if (S.lrc.length) {
      return '<div class="m113-lyrics-in">' + S.lrc.map(function (l, i) {
        return '<div class="m113-lyric" data-act="lyric-seek" data-i="' + i + '">'
          + esc(l.txt || '···') + '</div>';
      }).join('') + '</div>';
    }
    if (S.lrcPlain.length) {
      return '<div class="m113-lyrics-in">' + S.lrcPlain.map(function (t) {
        return '<div class="m113-lyric">' + esc(t) + '</div>';
      }).join('') + '<div class="m113-lyric-none">这首歌的歌词没有时间轴，只能整段看</div></div>';
    }
    return '<div class="m113-lyric-none">暂无歌词<br>上传歌曲时带上 LRC 歌词，这里就能逐行滚动</div>';
  }
  function renderLyrics() {
    var box = $('m113Lyrics');
    if (box) { box.innerHTML = lyricsHtml(); S.lrcIdx = -1; syncLyric(true); }
  }

  /* ---------- 下载离线 ---------- */
  function downloadSong(song, btn) {
    if (!song) return;
    if (S.cachedIds[song.id]) { toast2('已经下载好了，断网也能听'); return; }
    if (S.downloading[song.id]) {
      S.downloading[song.id].abort();
      delete S.downloading[song.id];
      toast2('已取消下载');
      syncDownloadUI(song);
      return;
    }
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    if (ctrl) S.downloading[song.id] = ctrl;
    if (btn) btn.innerHTML = icon('x', 16) + '<span>取消</span>';
    toast2('开始下载《' + song.title + '》');
    fetchBlob(streamPath(song), {
      signal: ctrl ? ctrl.signal : undefined,
      onProgress: function (loaded, total) {
        if (btn && total) btn.innerHTML = icon('download', 16) + '<span>' + Math.floor(loaded / total * 100) + '%</span>';
      },
    }).then(function (blob) {
      delete S.downloading[song.id];
      return cachePut(song, blob, S.quality).then(function () {
        toast2('已下载，断网也能听（' + fmtSize(blob.size) + '）');
        syncDownloadUI(song); syncRowsPlaying();
      });
    }).catch(function (e) {
      delete S.downloading[song.id];
      if (e && e.name === 'AbortError') return;
      toast2(friendlyErr(e, '下载'));
      syncDownloadUI(song);
    });
  }
  function syncDownloadUI(song) {
    document.querySelectorAll('[data-act="download"][data-id="' + song.id + '"]').forEach(function (b) {
      var cached = !!S.cachedIds[song.id];
      b.classList.toggle('cached', cached);
      b.innerHTML = icon(cached ? 'check' : 'download', 16)
        + '<span>' + (cached ? '已缓存' : '下载') + '</span>';
    });
    var pb = $('m113PlayerDownload');
    if (pb && S.song && String(S.song.id) === String(song.id)) {
      var c2 = !!S.cachedIds[song.id];
      pb.classList.toggle('cached', c2);
      pb.innerHTML = icon(c2 ? 'check' : 'download', 21) + '<span>' + (c2 ? '已缓存' : '下载') + '</span>';
    }
  }

  /* ---------- 迷你播放条 ---------- */
  function renderMini() {
    if (!S.song) { if (miniEl) { miniEl.remove(); miniEl = null; } return; }
    if (!miniEl) {
      miniEl = document.createElement('div');
      miniEl.className = 'm113-mini'; miniEl.id = 'm113Mini';
      document.body.appendChild(miniEl);
      miniEl.addEventListener('click', dispatchClick);
    }
    var s = S.song;
    miniEl.innerHTML = '<div class="m113-mini-prog"><i id="m113MiniProg"></i></div>'
      + '<div class="m113-mini-in">'
      + '<div class="m113-mini-cover' + (S.playing ? ' spin' : '') + '" data-act="open-player">'
      + (s.cover ? '<img src="' + esc(mediaUrl(s.cover)) + '" alt="">' : icon('music', 19)) + '</div>'
      + '<button type="button" class="m113-mini-main" data-act="open-player"><b>' + esc(s.title)
      + '</b><span>' + esc(s.artist) + (S.cachedIds[s.id] ? ' · 离线缓存' : '') + '</span></button>'
      + '<button type="button" class="m113-mini-btn" data-act="toggle" aria-label="播放/暂停">'
      + icon(S.waiting ? 'clock' : S.playing ? 'pause' : 'play', 21) + '</button>'
      + '<button type="button" class="m113-mini-btn ghost" data-act="next" aria-label="下一首">' + icon('next', 21) + '</button>'
      + '<button type="button" class="m113-mini-btn ghost" data-act="stop-music" aria-label="关闭音乐">' + icon('x', 19) + '</button>'
      + '</div>';
    updateProgressUI(true);
    var bodyIn = pageEl && pageEl.querySelector('.m113-body-in');
    if (bodyIn) bodyIn.classList.remove('no-mini');
  }

  /* ---------- 全屏播放页 ---------- */
  function qualityLabel() {
    var q = QUALITIES.filter(function (x) { return x.id === S.quality; })[0];
    return q ? q.name : S.quality;
  }
  function modeIcon() { return S.mode === 'shuffle' ? 'shuffle' : 'repeat'; }
  function modeLabel() {
    var m = MODES.filter(function (x) { return x.id === S.mode; })[0];
    return m ? m.name : S.mode;
  }
  function renderPlayer() {
    if (!playerEl || !S.song) return;
    var s = S.song;
    var bg = playerEl.querySelector('.m113-player-bg');
    if (bg) bg.style.backgroundImage = s.cover ? 'url("' + mediaUrl(s.cover).replace(/"/g, '%22') + '")' : 'none';
    var set = function (id, html) { var el = $(id); if (el) el.innerHTML = html; };
    set('m113PlayerTitle', esc(s.title));
    set('m113PlayerArtist', esc(s.artist + (s.album ? ' · ' + s.album : '')));
    var discCover = $('m113DiscCover');
    if (discCover) {
      discCover.innerHTML = s.cover
        ? '<img src="' + esc(mediaUrl(s.cover)) + '" alt="">' : icon('music', 54);
    }
    var likeBtn = $('m113PlayerLike');
    if (likeBtn) {
      likeBtn.classList.toggle('liked', !!s.liked);
      likeBtn.innerHTML = icon('heart', 21) + '<span>' + (s.likeCount ? fmtCount(s.likeCount) : '喜欢') + '</span>';
    }
    var cmtBtn = $('m113PlayerComment');
    if (cmtBtn) cmtBtn.innerHTML = icon('comment', 21) + '<span>' + (s.commentCount ? fmtCount(s.commentCount) : '评论') + '</span>';
    syncDownloadUI(s);
    syncQualityUI(); syncModeUI(); syncPlayUI(); syncVolumeUI();
    renderLyrics();
    updateProgressUI(true);
    updateBgNote();
    /* 歌手/专辑可点进页 */
    var artistEl = $('m113PlayerArtist');
    if (artistEl) {
      artistEl.style.cursor = 'pointer';
      artistEl.onclick = function () { closePlayer(); openArtist(s.artist, s.artistId); };
    }
  }
  function buildPlayer() {
    if (playerEl) return playerEl;
    playerEl = document.createElement('div');
    playerEl.className = 'm113-player'; playerEl.id = 'm113Player';
    playerEl.style.display = 'none';
    playerEl.innerHTML = '<div class="m113-player-bg"></div><div class="m113-player-shade"></div>'
      + '<div class="m113-player-in">'
      + '<div class="m113-player-top">'
      + '<button type="button" class="m113-iconbtn plain" data-act="close-player" aria-label="收起播放器">' + icon('down', 23) + '</button>'
      + '<div class="m113-player-song"><b id="m113PlayerTitle"></b><span id="m113PlayerArtist"></span></div>'
      + '<button type="button" class="m113-iconbtn plain" data-act="share-current" aria-label="分享">' + icon('share', 21) + '</button>'
      + '</div>'
      + '<div class="m113-stage" id="m113Stage">'
      + '<div class="m113-disc-wrap" id="m113DiscWrap" data-act="toggle-lyrics">'
      + '<div class="m113-disc" id="m113Disc"><div class="m113-disc-cover" id="m113DiscCover"></div><div class="m113-disc-hole"></div></div>'
      + '</div>'
      + '<div class="m113-lyrics" id="m113Lyrics" style="display:none"></div>'
      + '<div class="m113-stage-hint" id="m113StageHint">点唱片看歌词</div>'
      + '</div>'
      + '<div class="m113-player-acts">'
      + '<button type="button" class="m113-pact" id="m113PlayerLike" data-act="like-current"></button>'
      + '<button type="button" class="m113-pact" id="m113PlayerComment" data-act="comment-current"></button>'
      + '<button type="button" class="m113-pact" id="m113PlayerDownload" data-act="download-current"></button>'
      + '<button type="button" class="m113-pact" data-act="add-current">' + icon('plus', 21) + '<span>加歌单</span></button>'
      + '<button type="button" class="m113-pact" data-act="quality">' + icon('gauge', 21) + '<span id="m113QualityLabel"></span></button>'
      + '</div>'
      + '<div class="m113-seek-row"><span id="m113CurTime">0:00</span>'
      + '<input type="range" class="m113-range" id="m113Seek" min="0" max="1000" value="0" aria-label="播放进度">'
      + '<span id="m113DurTime">0:00</span></div>'
      + '<div class="m113-ctrl">'
      + '<button type="button" class="m113-ctrl-btn" id="m113ModeBtn" data-act="cycle-mode"></button>'
      + '<button type="button" class="m113-ctrl-btn" data-act="prev" aria-label="上一首">' + icon('prev', 30) + '</button>'
      + '<button type="button" class="m113-play-btn" id="m113PlayBtn" data-act="toggle" aria-label="播放/暂停"></button>'
      + '<button type="button" class="m113-ctrl-btn" data-act="next" aria-label="下一首">' + icon('next', 30) + '</button>'
      + '<button type="button" class="m113-ctrl-btn" data-act="queue">' + icon('queue', 23) + '<span>队列</span></button>'
      + '</div>'
      + '<div class="m113-vol-row">' + icon('volumeLow', 18)
      + '<input type="range" class="m113-range" id="m113Volume" min="0" max="100" value="100" aria-label="音量">'
      + icon('volume', 20) + '</div>'
      + '<div class="m113-bg-note" id="m113BgNote"></div>'
      + '</div>';
    document.body.appendChild(playerEl);
    playerEl.addEventListener('click', dispatchClick);
    var seek = $('m113Seek');
    seek.addEventListener('pointerdown', function () { S.seeking = true; });
    seek.addEventListener('input', function () {
      if (audio && isFinite(audio.duration)) {
        $('m113CurTime').textContent = fmtTime(audio.duration * Number(seek.value) / 1000);
        seek.style.setProperty('--m113-fill', (Number(seek.value) / 10) + '%');
      }
    });
    seek.addEventListener('change', function () {
      S.seeking = false;
      if (audio && isFinite(audio.duration)) seekTo(audio.duration * Number(seek.value) / 1000);
    });
    seek.addEventListener('pointerup', function () { S.seeking = false; });
    var vol = $('m113Volume');
    vol.addEventListener('input', function () {
      setVolume(Number(vol.value) / 100, true);
      vol.style.setProperty('--m113-fill', vol.value + '%');
    });
    var lyrics = $('m113Lyrics');
    lyrics.addEventListener('touchmove', function () { S.lyricHoldUntil = Date.now() + 4000; }, { passive: true });
    lyrics.addEventListener('wheel', function () { S.lyricHoldUntil = Date.now() + 4000; }, { passive: true });
    return playerEl;
  }
  function openPlayer() {
    if (!S.song) { toast2('先选一首歌播放'); return; }
    buildPlayer();
    renderPlayer();
    /* v1.23.60 播放页必须当场盖住音乐列表：移到 body 末尾 + 内联最高业务层，
       不再出现点歌没跳转、退出音乐页才看到播放页（层级被列表页压住）。 */
    document.body.appendChild(playerEl);
    playerEl.classList.remove('hidden', 'm113-leaving');
    playerEl.style.display = 'block';
    playerEl.style.visibility = 'visible';
    playerEl.style.opacity = '1';
    playerEl.style.zIndex = '149800';
    playerEl.style.pointerEvents = 'auto';
    S.playerOpen = true;
    document.body.classList.add('m113-player-open');
    syncLyric(true);
    syncPlayUI();
  }
  function closePlayer(instant) {
    if (!playerEl) return;
    S.playerOpen = false;
    document.body.classList.remove('m113-player-open');
    if (instant) { playerEl.style.display = 'none'; return; }
    playerEl.classList.add('m113-leaving');
    setTimeout(function () {
      if (!S.playerOpen) playerEl.style.display = 'none';
      playerEl.classList.remove('m113-leaving');
    }, 260);
  }
  function toggleLyricsView() {
    S.showLyrics = !S.showLyrics;
    var disc = $('m113DiscWrap'), lyr = $('m113Lyrics'), hint = $('m113StageHint');
    if (disc) disc.style.display = S.showLyrics ? 'none' : '';
    if (lyr) lyr.style.display = S.showLyrics ? '' : 'none';
    if (hint) hint.textContent = S.showLyrics ? '点歌词行可跳到那一句 · 点空白回唱片' : '点唱片看歌词';
    if (S.showLyrics) { renderLyrics(); syncLyric(true); }
  }

  /* ---------- 播放 UI 同步 ---------- */
  function syncPlayUI() {
    var playBtn = $('m113PlayBtn');
    if (playBtn) {
      playBtn.innerHTML = icon(S.waiting ? 'clock' : S.playing ? 'pause' : 'play', 32);
      playBtn.classList.toggle('waiting', !!S.waiting);
    }
    var disc = $('m113Disc');
    if (disc) disc.classList.toggle('spin', !!S.playing);
    document.querySelectorAll('.m113-hero-disc,.m113-entry-disc').forEach(function (el) {
      el.classList.toggle('spin', !!S.playing); /* 专辑头像唱片：播放转、暂停停 */
    });
    if (miniEl && S.song) {
      var mb = miniEl.querySelector('[data-act="toggle"]');
      if (mb) mb.innerHTML = icon(S.waiting ? 'clock' : S.playing ? 'pause' : 'play', 21);
      var mc = miniEl.querySelector('.m113-mini-cover');
      if (mc) mc.classList.toggle('spin', !!S.playing);
    }
    syncRowsPlaying();
    updateEntryNow();
  }
  function syncRowsPlaying() {
    if (!pageEl) return;
    pageEl.querySelectorAll('.m113-song').forEach(function (row) {
      var cur = S.song && String(row.dataset.id) === String(S.song.id);
      row.classList.toggle('playing', !!cur);
      row.classList.toggle('is-playing', !!cur && S.playing);
    });
  }
  function syncModeUI() {
    var btn = $('m113ModeBtn');
    if (btn) {
      btn.innerHTML = icon(modeIcon(), 22) + '<span>' + modeLabel().replace('播放', '') + '</span>';
      btn.classList.toggle('on', S.mode !== 'order');
      btn.title = modeLabel();
    }
  }
  function syncQualityUI() {
    var el = $('m113QualityLabel');
    if (el) el.textContent = qualityLabel() + '音质';
  }
  function syncVolumeUI() {
    var vol = $('m113Volume');
    if (!vol) return;
    var v = bridgeVolumeGet();
    if (v == null) v = audio ? audio.volume : prefs.volume;
    vol.value = Math.round(v * 100);
    vol.style.setProperty('--m113-fill', vol.value + '%');
  }
  var progRaf = 0;
  function updateProgressUI(force) {
    if (!audio) return;
    var apply = function () {
      progRaf = 0;
      var dur = isFinite(audio.duration) ? audio.duration : (S.song ? S.song.duration : 0);
      var cur = audio.currentTime || 0;
      var pct = dur > 0 ? Math.min(100, cur / dur * 100) : 0;
      var miniProg = $('m113MiniProg');
      if (miniProg) miniProg.style.width = pct + '%';
      var seek = $('m113Seek');
      if (seek && !S.seeking) {
        seek.value = Math.round(pct * 10);
        seek.style.setProperty('--m113-fill', pct + '%');
      }
      var curEl = $('m113CurTime'), durEl = $('m113DurTime');
      if (curEl && !S.seeking) curEl.textContent = fmtTime(cur);
      if (durEl) durEl.textContent = fmtTime(dur);
    };
    if (force) { apply(); return; }
    if (!progRaf) progRaf = requestAnimationFrame(apply);
  }

  /* ---------- 歌曲行 / 卡片 HTML ---------- */
  function coverHtml(song, size) {
    return song.cover
      ? '<img src="' + esc(mediaUrl(song.cover)) + '" alt="" loading="lazy">'
      : icon('music', size || 21);
  }
  function songRowHtml(song, opts) {
    opts = opts || {};
    var cached = !!S.cachedIds[song.id];
    var badges = '';
    if (song.format === 'flac' || song.format === 'wav') badges += '<span class="m113-badge">无损</span>';
    if (cached) badges += '<span class="m113-badge cached">离线</span>';
    var meta = [song.artist, song.album].filter(Boolean).join(' · ');
    if (opts.showPlays && song.plays) meta += ' · 播放 ' + fmtCount(song.plays);
    if (opts.showUploader && song.uploader) meta += ' · ' + song.uploader + ' 上传';
    var acts = '<div class="m113-song-acts">'
      + '<button type="button" class="m113-act" data-act="play" data-id="' + esc(song.id) + '">' + icon('play', 15) + '<span>播放</span></button>'
      + '<button type="button" class="m113-act' + (song.liked ? ' liked' : '') + '" data-act="like" data-id="' + esc(song.id) + '">' + icon('heart', 15) + '<span>' + (song.likeCount ? fmtCount(song.likeCount) : '收藏') + '</span></button>'
      + '<button type="button" class="m113-act" data-act="comment" data-id="' + esc(song.id) + '">' + icon('comment', 15) + '<span>' + (song.commentCount ? fmtCount(song.commentCount) : '评论') + '</span></button>'
      + '<button type="button" class="m113-act' + (cached ? ' cached' : '') + '" data-act="download" data-id="' + esc(song.id) + '">' + icon(cached ? 'check' : 'download', 15) + '<span>' + (cached ? '已缓存' : '下载') + '</span></button>'
      + '<button type="button" class="m113-act" data-act="share" data-id="' + esc(song.id) + '">' + icon('share', 15) + '<span>分享</span></button>'
      + '<button type="button" class="m113-act" data-act="more" data-id="' + esc(song.id) + '">' + icon('more', 16) + '</button>'
      + (opts.removeFromPlaylist
        ? '<button type="button" class="m113-act" data-act="pl-remove-song" data-id="' + esc(song.id) + '" data-pl="' + esc(opts.removeFromPlaylist) + '">' + icon('x', 15) + '<span>移出</span></button>'
        : '')
      + '</div>';
    return '<div class="m113-song" data-act="row-play" data-id="' + esc(song.id) + '" role="button" tabindex="0" aria-label="播放《' + esc(song.title) + '》并打开播放页" title="点整行播放并打开播放页">' /* v1.23.45 整行可点 */
      + (opts.rank != null ? '<div class="m113-rank' + (opts.rank <= 3 ? ' top' : '') + '">' + opts.rank + '</div>' : '')
      + '<div class="m113-song-cover">' + coverHtml(song, 21) + '</div>'
      + '<div class="m113-song-main">'
      + '<div class="m113-song-t"><b>' + esc(song.title) + '</b>' + badges
      + '<span class="m113-eq"><i></i><i></i><i></i></span></div>'
      + '<div class="m113-song-s">' + esc(meta) + (song.duration ? ' · ' + fmtTime(song.duration) : '') + '</div>'
      + acts
      + '</div></div>';
  }
  function songListHtml(songs, opts) {
    opts = opts || {};
    return songs.map(function (s, i) {
      var o = Object.assign({}, opts);
      if (opts.ranked) o.rank = i + 1;
      return songRowHtml(s, o);
    }).join('');
  }
  function playlistCardHtml(p) {
    return '<button type="button" class="m113-pl-card" data-act="open-playlist" data-id="' + esc(p.id) + '">'
      + '<span class="m113-cover">' + (p.cover ? '<img src="' + esc(mediaUrl(p.cover)) + '" alt="" loading="lazy">' : icon('disc', 34))
      + '<span class="m113-cover-play">' + icon('play', 14) + '</span></span>'
      + '<b>' + esc(p.name) + '</b>'
      + '<span>' + (p.count ? p.count + ' 首' : '歌单') + (p.owner ? ' · ' + esc(p.owner) : '') + (p.isPublic ? '' : ' · 私密') + '</span>'
      + '</button>';
  }
  function emptyHtml(title, desc, btnHtml) {
    return '<div class="m113-empty">' + icon('disc', 46) + '<b>' + esc(title) + '</b><p>' + esc(desc) + '</p>'
      + (btnHtml || '') + '</div>';
  }
  function errorHtml(e, what) {
    return '<div class="m113-card m113-err"><div class="m113-empty" style="padding:26px 10px">'
      + icon('alert', 40) + '<b>' + esc(what) + '没加载出来</b><p>' + esc(friendlyErr(e, what)) + '</p>'
      + '<button type="button" class="m113-btn ghost sm" data-act="retry-view">' + icon('refresh', 15) + '重试</button>'
      + '</div></div>';
  }
  function skeletonHtml() {
    return '<div class="m113-skel m113-skel-row"></div><div class="m113-skel m113-skel-row"></div>'
      + '<div class="m113-skel m113-skel-row"></div><div class="m113-skel m113-skel-row"></div>';
  }
  function playAllBarHtml(label, count) {
    return '<div style="display:flex;gap:9px;margin:4px 0 10px">'
      + '<button type="button" class="m113-btn" style="flex:1" data-act="play-all">' + icon('play', 17)
      + esc(label || '播放全部') + (count ? '（' + count + ' 首）' : '') + '</button>'
      + '<button type="button" class="m113-btn ghost" data-act="shuffle-all">' + icon('shuffle', 16) + '随机</button>'
      + '</div>';
  }

  /* 当前视图歌曲队列（播放全部/行点击的队列来源） */
  var viewSongs = [];
  function setViewSongs(songs) { viewSongs = songs || []; return viewSongs; }

  /* ---------- 音乐主页骨架 ---------- */
  function buildPage() {
    if (pageEl) return pageEl;
    pageEl = document.createElement('div');
    pageEl.className = 'm113-page'; pageEl.id = 'm113Page';
    pageEl.style.display = 'none';
    pageEl.innerHTML = '<div class="m113-head"><div class="m113-head-in">'
      + '<div class="m113-top">'
      + '<button type="button" class="m113-iconbtn" data-act="page-back" aria-label="返回">' + icon('back', 20) + '</button>'
      + '<div class="m113-title" id="m113PageTitle">音乐<small>推荐 · 排行榜 · 歌单 · 离线听</small></div>'
      + '<button type="button" class="m113-iconbtn" data-act="goto-search" aria-label="搜索">' + icon('search', 20) + '</button>'
      + '<button type="button" class="m113-iconbtn" data-act="music-menu" aria-label="音乐设置">' + icon('sliders', 20) + '</button>'
      + '</div>'
      + '<div class="m113-tabs" id="m113Tabs">'
      + TABS.map(function (t) {
        return '<button type="button" class="m113-tab" data-act="tab" data-tab="' + t.id + '">' + t.name + '</button>';
      }).join('')
      + '</div></div></div>'
      + '<div class="m113-body" id="m113Body"><div class="m113-body-in" id="m113BodyIn"></div></div>';
    document.body.appendChild(pageEl);
    pageEl.addEventListener('click', dispatchClick);
    pageEl.addEventListener('input', dispatchInput);
    pageEl.addEventListener('change', dispatchChange);
    pageEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.id === 'm113SearchInput') {
        e.preventDefault(); doSearch(true); return;
      }
      var row = e.target && e.target.closest ? e.target.closest('.m113-song[data-act="row-play"]') : null;
      if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); dispatchClick({ target: row });
      }
    });
    return pageEl;
  }
  function bodyIn() { buildPage(); return $('m113BodyIn'); }
  function setBody(html) {
    var el = bodyIn();
    el.innerHTML = html;
    el.classList.toggle('no-mini', !S.song);
    syncRowsPlaying();
    return el;
  }
  function scrollBodyTop() {
    var b = $('m113Body');
    if (b) b.scrollTop = 0;
  }
  function syncTabsUI() {
    if (!pageEl) return;
    pageEl.querySelectorAll('.m113-tab').forEach(function (t) {
      t.classList.toggle('on', t.dataset.tab === S.tab && !S.stack.length);
    });
    var title = $('m113PageTitle');
    if (title) {
      if (S.stack.length) {
        title.innerHTML = esc(S.stack[S.stack.length - 1].title) + '<small>音乐</small>';
      } else {
        title.innerHTML = '音乐<small>推荐 · 排行榜 · 歌单 · 离线听</small>';
      }
    }
  }
  function openMusic113(tab) {
    buildPage();
    if (!token()) toast2('登录后才能收藏、上传和建歌单，先逛逛也可以');
    pageEl.style.display = ''; pageEl.classList.remove('hidden');
    pageEl.classList.remove('m113-leaving');
    S.open = true;
    document.body.classList.add('m113-open');
    refreshCachedIds().then(function () { syncRowsPlaying(); });
    if (tab && TABS.some(function (t) { return t.id === tab; })) S.tab = tab;
    S.stack = [];
    renderTab(S.tab);
    updateEntryNow();
  }
  function closeMusic113() {
    if (!pageEl) return;
    S.open = false;
    document.body.classList.remove('m113-open');
    pageEl.classList.add('m113-leaving');
    setTimeout(function () {
      if (!S.open) pageEl.style.display = 'none';
      pageEl.classList.remove('m113-leaving');
    }, 250);
  }
  function openSub(title, render) {
    S.viewSeq++;
    S.stack.push({ title: title, render: render });
    syncTabsUI(); scrollBodyTop();
    render();
  }
  function backSub() {
    S.viewSeq++;
    S.stack.pop();
    syncTabsUI(); scrollBodyTop();
    if (S.stack.length) S.stack[S.stack.length - 1].render();
    else renderTab(S.tab, true);
  }
  function rerenderCurrent() {
    if (S.stack.length) S.stack[S.stack.length - 1].render();
    else renderTab(S.tab, true);
  }

  /* ---------- 各 Tab 视图 ---------- */
  function renderTab(tab, keepScroll) {
    S.tab = tab;
    syncTabsUI();
    if (!keepScroll) scrollBodyTop();
    var fn = {
      recommend: viewRecommend, rank: viewRank, search: viewSearch,
      liked: viewLiked, recent: viewRecent, uploads: viewUploads, playlists: viewPlaylists,
    }[tab] || viewRecommend;
    fn();
  }
  /* 带缓存的列表加载：先渲染旧数据，后台刷新（流畅不白等） */
  function loadView(key, fetcher, render) {
    var seq = ++S.viewSeq;
    var cached = S.dataCache[key];
    if (cached) render(cached.data, true);
    else setBody(skeletonHtml());
    fetcher().then(function (data) {
      var changed = !cached || JSON.stringify(cached.data) !== JSON.stringify(data);
      S.dataCache[key] = { at: Date.now(), data: data };
      if (seq !== S.viewSeq) return; /* 已切走，别覆盖当前页 */
      if (changed || !cached) render(data, false);
    }).catch(function (e) {
      if (seq !== S.viewSeq) return;
      if (!cached) setBody(errorHtml(e, '内容'));
      else toast2(friendlyErr(e, '刷新'));
    });
  }

  function viewRecommend() {
    loadView('recommend', function () {
      return mApi('/recommend').then(function (d) {
        d = unwrap(d) || {};
        return {
          songs: normSongs(pickList(d, ['songs', 'list', 'items'])),
          playlists: normPlaylists(pickList(d, ['playlists', 'playlist_list'])),
        };
      }).catch(function (e) {
        if (e && e.status !== 404) throw e;
        return mApi('/rank?type=hot').then(function (d) {
          return { songs: normSongs(pickList(d, ['songs', 'list', 'items'])), playlists: [] };
        });
      });
    }, function (data) {
      setViewSongs(data.songs);
      var heroSong = S.song || data.songs[0];
      var html = '<div class="m113-hero" data-act="hero-play">'
        + '<div class="m113-hero-disc' + (S.playing ? ' spin' : '') + '">' + icon('music', 27) + '</div>'
        + '<div class="m113-hero-tag">DAILY · 今日推荐</div>'
        + '<b>' + esc(heroSong ? heroSong.title : '听点好听的') + '</b>'
        + '<p>' + esc(heroSong ? heroSong.artist + (heroSong.album ? ' · ' + heroSong.album : '') : '大家上传的歌都在这里，上传你的歌让所有人听见') + '</p>'
        + '<button type="button" class="m113-hero-play" data-act="hero-play">' + icon(S.playing ? 'pause' : 'play', 15)
        + (S.song ? (S.playing ? '正在播放' : '继续播放') : '播放推荐') + '</button></div>';
      if (data.playlists.length) {
        html += '<div class="m113-sec"><b>推荐歌单</b>'
          + '<button type="button" data-act="tab" data-tab="playlists">我的歌单' + icon('chevR', 14) + '</button></div>'
          + '<div class="m113-pl-row">' + data.playlists.map(playlistCardHtml).join('') + '</div>';
      }
      html += '<div class="m113-sec"><b>为你推荐</b>'
        + '<button type="button" data-act="tab" data-tab="rank">排行榜' + icon('chevR', 14) + '</button></div>';
      if (data.songs.length) {
        html += playAllBarHtml('播放全部', data.songs.length) + songListHtml(data.songs, { showPlays: true });
      } else {
        html += emptyHtml('曲库还是空的', '还没有人上传歌曲。上传第一首歌，让所有人听见你的声音。',
          '<button type="button" class="m113-btn" data-act="open-upload">' + icon('upload', 16) + '上传歌曲</button>');
      }
      setBody(html);
    });
  }

  function viewRank() {
    var types = [
      { id: 'hot', name: '热歌榜' }, { id: 'new', name: '新歌榜' }, { id: 'plays', name: '播放榜' },
    ];
    var head = '<div class="m113-chips">' + types.map(function (t) {
      return '<button type="button" class="m113-chip' + (S.rankType === t.id ? ' on' : '')
        + '" data-act="rank-type" data-type="' + t.id + '">' + t.name + '</button>';
    }).join('') + '</div>';
    loadView('rank:' + S.rankType, function () {
      return mApi('/rank?type=' + encodeURIComponent(S.rankType)).then(function (d) {
        return normSongs(pickList(d, ['songs', 'list', 'items', 'rank']));
      });
    }, function (songs) {
      setViewSongs(songs);
      var html = head;
      if (songs.length) html += playAllBarHtml('播放全部', songs.length) + songListHtml(songs, { ranked: true, showPlays: true });
      else html += emptyHtml('榜单还是空的', '有人上传并播放歌曲后，这里就会有排名。',
        '<button type="button" class="m113-btn" data-act="open-upload">' + icon('upload', 16) + '上传歌曲</button>');
      setBody(html);
    });
  }

  function viewSearch() {
    var types = [
      { id: 'all', name: '全部' }, { id: 'song', name: '歌曲' }, { id: 'artist', name: '歌手' },
      { id: 'album', name: '专辑' }, { id: 'playlist', name: '歌单' },
    ];
    setBody('<div class="m113-search">' + icon('search', 19)
      + '<input id="m113SearchInput" placeholder="搜歌名、歌手、专辑、歌单" value="' + esc(S.searchQ) + '" autocomplete="off">'
      + '<button type="button" class="m113-btn" data-act="do-search">搜索</button></div>'
      + '<div class="m113-chips" style="margin-top:12px">' + types.map(function (t) {
        return '<button type="button" class="m113-chip' + (S.searchType === t.id ? ' on' : '')
          + '" data-act="search-type" data-type="' + t.id + '">' + t.name + '</button>';
      }).join('') + '</div>'
      + '<div id="m113SearchResult"></div>');
    var input = $('m113SearchInput');
    if (input && !S.searchQ) setTimeout(function () { try { input.focus(); } catch (e) {} }, 80);
    if (S.searchQ) doSearch(false);
    else renderSearchIdle();
  }
  function renderSearchIdle() {
    var box = $('m113SearchResult');
    if (!box) return;
    var cached = S.dataCache['rank:hot'] || S.dataCache.recommend;
    var songs = cached ? (Array.isArray(cached.data) ? cached.data : cached.data.songs || []) : [];
    var words = [];
    songs.forEach(function (s) {
      if (s.artist && words.indexOf(s.artist) < 0) words.push(s.artist);
      if (words.length < 8 && s.title && words.indexOf(s.title) < 0) words.push(s.title);
    });
    box.innerHTML = words.length
      ? '<div class="m113-sec"><b>大家在搜</b></div><div class="m113-chips">'
        + words.slice(0, 10).map(function (w) {
          return '<button type="button" class="m113-chip" data-act="search-word" data-word="' + esc(w) + '">' + esc(w) + '</button>';
        }).join('') + '</div>'
      : '<div class="m113-note" style="padding:18px 2px">输入歌名、歌手、专辑或歌单名，点搜索或按回车。</div>';
  }
  function doSearch(fromEnter) {
    var input = $('m113SearchInput');
    if (input) S.searchQ = input.value.trim();
    var box = $('m113SearchResult');
    if (!box) return;
    if (!S.searchQ) { renderSearchIdle(); return; }
    var seq = ++S.searchSeq;
    box.innerHTML = skeletonHtml();
    mApi('/search?q=' + encodeURIComponent(S.searchQ) + '&type=' + encodeURIComponent(S.searchType))
      .then(function (d) {
        if (seq !== S.searchSeq || !$('m113SearchResult')) return;
        d = unwrap(d) || {};
        var songs = normSongs(pickList(d, ['songs', 'song_list']));
        var playlists = normPlaylists(pickList(d, ['playlists', 'playlist_list']));
        var artists = pickList(d, ['artists', 'artist_list']).map(function (a) {
          return typeof a === 'string'
            ? { name: a, id: null, cover: '', count: 0 }
            : { name: a.name || a.artist || '', id: a.id != null ? a.id : a.artist_id, cover: safeUrl(a.cover || a.avatar || ''), count: Number(a.song_count || a.count || 0) || 0 };
        }).filter(function (a) { return a.name; });
        var albums = pickList(d, ['albums', 'album_list']).map(function (a) {
          return typeof a === 'string'
            ? { name: a, id: null, artist: '', cover: '', count: 0 }
            : { name: a.name || a.album || a.title || '', id: a.id != null ? a.id : a.album_id, artist: a.artist || '', cover: safeUrl(a.cover || a.cover_url || ''), count: Number(a.song_count || a.count || 0) || 0 };
        }).filter(function (a) { return a.name; });
        /* 接口只回歌曲数组时，从歌曲里聚合歌手/专辑（真实数据，不编造） */
        if (!artists.length && (S.searchType === 'all' || S.searchType === 'artist')) {
          var seenA = {};
          songs.forEach(function (s) {
            if (s.artist && !seenA[s.artist]) { seenA[s.artist] = 1; artists.push({ name: s.artist, id: s.artistId, cover: s.cover, count: 0 }); }
          });
        }
        if (!albums.length && (S.searchType === 'all' || S.searchType === 'album')) {
          var seenB = {};
          songs.forEach(function (s) {
            if (s.album && !seenB[s.album]) { seenB[s.album] = 1; albums.push({ name: s.album, id: s.albumId, artist: s.artist, cover: s.cover, count: 0 }); }
          });
        }
        setViewSongs(songs);
        var html = '';
        var show = function (t) { return S.searchType === 'all' || S.searchType === t; };
        if (show('song') && songs.length) {
          html += '<div class="m113-sec"><b>歌曲</b></div>' + songListHtml(songs, { showPlays: true });
        }
        if (show('artist') && artists.length) {
          html += '<div class="m113-sec"><b>歌手</b></div>' + artists.map(function (a) {
            return '<button type="button" class="m113-artist-row" data-act="open-artist" data-name="' + esc(a.name)
              + '" data-id="' + esc(a.id == null ? '' : a.id) + '">'
              + '<span class="m113-avatar">' + (a.cover ? '<img src="' + esc(mediaUrl(a.cover)) + '" alt="">' : esc(a.name.slice(0, 1))) + '</span>'
              + '<span style="flex:1;min-width:0"><b>' + esc(a.name) + '</b>'
              + '<span style="display:block;color:var(--m113-muted);font-size:12.5px;margin-top:3px">'
              + (a.count ? a.count + ' 首歌' : '歌手主页') + '</span></span>' + icon('chevR', 17) + '</button>';
          }).join('');
        }
        if (show('album') && albums.length) {
          html += '<div class="m113-sec"><b>专辑</b></div>' + albums.map(function (a) {
            return '<button type="button" class="m113-album-row" data-act="open-album" data-name="' + esc(a.name)
              + '" data-id="' + esc(a.id == null ? '' : a.id) + '" data-artist="' + esc(a.artist) + '">'
              + '<span class="m113-song-cover">' + (a.cover ? '<img src="' + esc(mediaUrl(a.cover)) + '" alt="">' : icon('disc', 21)) + '</span>'
              + '<span style="flex:1;min-width:0"><b>' + esc(a.name) + '</b>'
              + '<span style="display:block;color:var(--m113-muted);font-size:12.5px;margin-top:3px">'
              + esc(a.artist || '专辑') + (a.count ? ' · ' + a.count + ' 首' : '') + '</span></span>' + icon('chevR', 17) + '</button>';
          }).join('');
        }
        if (show('playlist') && playlists.length) {
          html += '<div class="m113-sec"><b>歌单</b></div><div class="m113-pl-grid">'
            + playlists.map(playlistCardHtml).join('') + '</div>';
        }
        box.innerHTML = html || emptyHtml('没搜到「' + S.searchQ + '」', '换个关键词试试，或者上传这首歌让大家都能听。',
          '<button type="button" class="m113-btn" data-act="open-upload">' + icon('upload', 16) + '上传歌曲</button>');
        syncRowsPlaying();
      })
      .catch(function (e) { if (seq === S.searchSeq) box.innerHTML = errorHtml(e, '搜索结果'); });
  }

  function viewLiked() {
    loadView('liked', function () {
      /* v1.23.45 我喜欢云端同步：favorites 与 likes 两边合并去重，
         旧服务器点爱心只写 likes 时也能显示，刷新/换设备不丢 */
      return Promise.all([
        mApi('/me/favorites?size=100').catch(function () { return null; }),
        mApi('/me/likes?size=100').catch(function () { return null; }),
      ]).then(function (rs) {
        if (!rs[0] && !rs[1]) throw new Error('连不上服务器');
        var seen = {}, out = [];
        rs.forEach(function (d) {
          normSongs(pickList(d, ['songs', 'list', 'items', 'favorites'])).forEach(function (song) {
            if (!seen[song.id]) { seen[song.id] = 1; song.liked = true; out.push(song); }
          });
        });
        return out;
      });
    }, function (songs) {
      songs.forEach(function (s) { s.liked = true; });
      setViewSongs(songs);
      setBody(songs.length
        ? playAllBarHtml('播放全部', songs.length) + songListHtml(songs)
        : emptyHtml('还没有喜欢的歌', '在歌曲行点爱心收藏，就会收进这里，随时播放。',
          '<button type="button" class="m113-btn" data-act="tab" data-tab="recommend">去发现好歌</button>'));
    });
  }

  function viewRecent() {
    var local = localRecent().map(function (s) { return normSong(s); }).filter(Boolean);
    loadView('recent', function () {
      return mApi('/me/history').then(function (d) { // (v1.15.2)
        var songs = normSongs(pickList(d, ['songs', 'list', 'items', 'history']));
        return songs.length ? songs : local;
      }).catch(function (e) {
        if (local.length) return local;
        throw e;
      });
    }, function (songs) {
      setViewSongs(songs);
      var head = '<div style="display:flex;gap:9px;margin:4px 0 10px">'
        + '<button type="button" class="m113-btn" style="flex:1" data-act="play-all">' + icon('play', 17)
        + '播放全部' + (songs.length ? '（' + songs.length + ' 首）' : '') + '</button>'
        + '<button type="button" class="m113-btn ghost" data-act="clear-history">' + icon('trash', 16) + '清空</button></div>';
      setBody(songs.length ? head + songListHtml(songs)
        : emptyHtml('还没有播放记录', '听过的歌会出现在这里，方便接着听。',
          '<button type="button" class="m113-btn" data-act="tab" data-tab="recommend">去听推荐</button>'));
    });
  }

  function viewUploads() {
    loadView('uploads', function () {
      return mApiTry(['/songs?mine=1', '/my/songs', '/songs?owner=me']).then(function (d) {
        return normSongs(pickList(d, ['songs', 'list', 'items']));
      });
    }, function (songs) {
      setViewSongs(songs);
      var head = '<button type="button" class="m113-btn block" data-act="open-upload" style="margin-bottom:14px">'
        + icon('upload', 18) + '上传歌曲</button>'
        + '<button type="button" class="m113-btn block ghost" data-act="local-music" style="margin-bottom:14px">本地音乐（扫描手机音频）</button>'
        + '<div id="m113LocalMusic"></div>'
        + '<div class="m113-note" style="margin:-4px 2px 12px">支持 MP3 / FLAC / WAV / AAC / M4A，可带封面和 LRC 歌词。上传后所有人都能听，删歌在歌曲行右侧菜单里。</div>';
      setBody(head + (songs.length
        ? playAllBarHtml('播放全部', songs.length) + songListHtml(songs, { showPlays: true })
        : emptyHtml('你还没上传过歌', '把你喜欢的歌传上来，建自己的曲库。')));
    });
  }

  function viewPlaylists() {
    loadView('playlists', function () {
      return mApiTry(['/playlists?mine=1', '/my/playlists', '/playlists']).then(function (d) {
        d = unwrap(d) || {};
        var all = normPlaylists(pickList(d, ['playlists', 'list', 'items']));
        var fav = normPlaylists(pickList(d, ['favorites', 'collected', 'favorited_playlists']));
        return { all: all, fav: fav };
      });
    }, function (data) {
      var mine = data.all.filter(function (p) { return isMine(p.ownerId) || p.ownerId == null; });
      var collected = data.fav.length ? data.fav
        : data.all.filter(function (p) { return !isMine(p.ownerId) && p.ownerId != null && p.favorited; });
      var html = '<div class="m113-sec" style="margin-top:2px"><b>我创建的歌单</b>'
        + '<button type="button" data-act="create-playlist">' + icon('plus', 15) + '新建</button></div>'
        + '<div class="m113-pl-grid">'
        + '<button type="button" class="m113-pl-card m113-pl-new" data-act="create-playlist">'
        + '<span class="m113-cover">' + icon('plus', 32) + '</span><b>新建歌单</b><span>把喜欢的歌收在一起</span></button>'
        + mine.map(playlistCardHtml).join('') + '</div>';
      if (!mine.length) {
        html += '<div class="m113-note" style="margin-top:12px">还没有歌单。点「新建歌单」，或在歌曲菜单里把歌加进歌单。</div>';
      }
      if (collected.length) {
        html += '<div class="m113-sec"><b>我收藏的歌单</b></div><div class="m113-pl-grid">'
          + collected.map(playlistCardHtml).join('') + '</div>';
      }
      setBody(html);
    });
  }

  /* ---------- 详情页：歌单 / 专辑 / 歌手 ---------- */
  function detailHeadHtml(cover, title, subLines, round) {
    return '<div class="m113-detail-head">'
      + '<div class="m113-detail-cover' + (round ? ' round' : '') + '">'
      + (cover ? '<img src="' + esc(mediaUrl(cover)) + '" alt="">' : icon(round ? 'user' : 'disc', 44)) + '</div>'
      + '<div class="m113-detail-main"><h2>' + esc(title) + '</h2>'
      + subLines.map(function (l) { return '<p>' + l + '</p>'; }).join('')
      + '</div></div>';
  }
  function openPlaylist(id) {
    var known = playlistsById[id];
    openSub(known ? known.name : '歌单详情', function () {
      var seq = S.viewSeq;
      setBody(skeletonHtml());
      mApi('/playlists/' + encodeURIComponent(id)).then(function (d) {
        if (seq !== S.viewSeq) return;
        d = unwrap(d) || {};
        var p = normPlaylist(d.playlist || d) || known;
        var songs = normSongs(pickList(d, ['songs', 'list', 'items']))
          || (p && p.songs) || [];
        if (!p) { setBody(errorHtml(new Error('歌单不存在'), '歌单')); return; }
        if (!p.count) p.count = songs.length;
        setViewSongs(songs);
        var mine = isMine(p.ownerId);
        var html = detailHeadHtml(p.cover, p.name, [
          esc((p.owner ? p.owner + ' · ' : '') + songs.length + ' 首歌' + (p.isPublic ? ' · 公开' : ' · 私密')
            + (p.playCount ? ' · 播放 ' + fmtCount(p.playCount) : '')),
          p.desc ? esc(p.desc) : '',
        ].filter(Boolean))
          + '<div class="m113-detail-acts">'
          + '<button type="button" class="m113-btn" data-act="play-all">' + icon('play', 17) + '播放全部</button>'
          + '<button type="button" class="m113-btn ghost' + (p.favorited ? ' on' : '') + '" data-act="pl-favorite" data-id="' + esc(p.id) + '">'
          + icon('bookmark', 17) + (p.favorited ? '已收藏' : '收藏') + '</button>'
          + '<button type="button" class="m113-btn ghost' + (p.liked ? ' on' : '') + '" data-act="pl-like" data-id="' + esc(p.id) + '">'
          + icon('heart', 17) + (p.likeCount ? fmtCount(p.likeCount) : '点赞') + '</button>'
          + '<button type="button" class="m113-btn ghost" data-act="pl-share" data-id="' + esc(p.id) + '">' + icon('share', 17) + '分享</button>'
          + '<button type="button" class="m113-btn ghost" data-act="pl-comment" data-id="' + esc(p.id) + '">' + icon('comment', 17) + '评论</button>'
          + '</div>'
          + (mine
            ? '<div style="display:flex;gap:9px;margin-bottom:8px">'
              + '<button type="button" class="m113-btn ghost sm" data-act="edit-playlist" data-id="' + esc(p.id) + '">' + icon('edit', 15) + '编辑歌单</button>'
              + '<button type="button" class="m113-btn ghost sm" data-act="tab" data-tab="search">' + icon('plus', 15) + '去搜歌添加</button>'
              + '<button type="button" class="m113-btn danger sm" data-act="delete-playlist" data-id="' + esc(p.id) + '">' + icon('trash', 15) + '删除</button></div>'
            : '')
          + (songs.length
            ? songListHtml(songs, mine ? { removeFromPlaylist: p.id } : {})
            : emptyHtml('歌单里还没有歌', mine ? '去搜索歌曲，在歌曲菜单里选「加到歌单」。' : '这个歌单暂时是空的。',
              mine ? '<button type="button" class="m113-btn" data-act="tab" data-tab="search">去搜歌</button>' : ''));
        setBody(html);
      }).catch(function (e) { if (seq === S.viewSeq) setBody(errorHtml(e, '歌单')); });
    });
  }
  function openArtist(name, id) {
    if (!name && !id) return;
    openSub(name || '歌手', function () {
      var seq = S.viewSeq;
      setBody(skeletonHtml());
      var key = encodeURIComponent(id != null && id !== '' ? id : name);
      mApi('/artists/' + key).then(function (d) {
        d = unwrap(d) || {};
        return {
          name: (d.artist && d.artist.name) || d.name || name,
          cover: safeUrl((d.artist && (d.artist.cover || d.artist.avatar)) || d.cover || d.avatar || ''),
          desc: (d.artist && d.artist.desc) || d.desc || d.description || '',
          songs: normSongs(pickList(d, ['songs', 'list', 'items'])),
        };
      }).catch(function () {
        /* 无歌手接口时用站内搜索拼页（真实歌曲数据） */
        return mApi('/search?q=' + encodeURIComponent(name) + '&type=song').then(function (d) {
          d = unwrap(d) || {};
          var songs = normSongs(pickList(d, ['songs', 'list', 'items']))
            .filter(function (s) { return s.artist === name; });
          return { name: name, cover: songs.length ? songs[0].cover : '', desc: '', songs: songs };
        });
      }).then(function (data) {
        if (seq !== S.viewSeq) return;
        setViewSongs(data.songs);
        var albums = [];
        data.songs.forEach(function (s) {
          if (s.album && albums.indexOf(s.album) < 0) albums.push(s.album);
        });
        var html = detailHeadHtml(data.cover, data.name, [
          esc(data.songs.length + ' 首歌' + (albums.length ? ' · ' + albums.length + ' 张专辑' : '')),
          data.desc ? esc(data.desc) : '',
        ].filter(Boolean), true)
          + '<div class="m113-detail-acts"><button type="button" class="m113-btn" data-act="play-all">'
          + icon('play', 17) + '播放全部</button>'
          + '<button type="button" class="m113-btn ghost" data-act="shuffle-all">' + icon('shuffle', 16) + '随机播放</button></div>';
        if (albums.length) {
          html += '<div class="m113-sec"><b>专辑</b></div><div class="m113-chips">'
            + albums.map(function (a) {
              return '<button type="button" class="m113-chip" data-act="open-album" data-name="' + esc(a)
                + '" data-artist="' + esc(data.name) + '">' + esc(a) + '</button>';
            }).join('') + '</div>';
        }
        html += '<div class="m113-sec"><b>歌曲</b></div>'
          + (data.songs.length ? songListHtml(data.songs, { showPlays: true })
            : emptyHtml('还没有这位歌手的歌', '上传时把歌手填成「' + data.name + '」，就会出现在这里。'));
        setBody(html);
      }).catch(function (e) { if (seq === S.viewSeq) setBody(errorHtml(e, '歌手页')); });
    });
  }
  function openAlbum(name, id, artist) {
    if (!name && !id) return;
    openSub(name || '专辑', function () {
      var seq = S.viewSeq;
      setBody(skeletonHtml());
      var key = encodeURIComponent(id != null && id !== '' ? id : name);
      mApi('/albums/' + key).then(function (d) {
        d = unwrap(d) || {};
        var alb = d.album || d;
        return {
          name: alb.name || alb.title || name,
          artist: alb.artist || artist || '',
          cover: safeUrl(alb.cover || alb.cover_url || ''),
          desc: alb.desc || alb.description || '',
          songs: normSongs(pickList(d, ['songs', 'list', 'items'])),
        };
      }).catch(function () {
        return mApi('/search?q=' + encodeURIComponent(name) + '&type=song').then(function (d) {
          d = unwrap(d) || {};
          var songs = normSongs(pickList(d, ['songs', 'list', 'items']))
            .filter(function (s) { return s.album === name; });
          return {
            name: name, artist: artist || (songs.length ? songs[0].artist : ''),
            cover: songs.length ? songs[0].cover : '', desc: '', songs: songs,
          };
        });
      }).then(function (data) {
        if (seq !== S.viewSeq) return;
        setViewSongs(data.songs);
        var html = detailHeadHtml(data.cover, data.name, [
          esc((data.artist ? data.artist + ' · ' : '') + data.songs.length + ' 首歌'),
          data.desc ? esc(data.desc) : '',
        ].filter(Boolean))
          + '<div class="m113-detail-acts"><button type="button" class="m113-btn" data-act="play-all">'
          + icon('play', 17) + '播放全部</button>'
          + (data.artist
            ? '<button type="button" class="m113-btn ghost" data-act="open-artist" data-name="' + esc(data.artist) + '">'
              + icon('user', 16) + '歌手页</button>' : '')
          + '</div><div class="m113-sec"><b>歌曲</b></div>'
          + (data.songs.length ? songListHtml(data.songs)
            : emptyHtml('这张专辑还没有歌', '上传时把专辑填成「' + data.name + '」，就会收进这里。'));
        setBody(html);
      }).catch(function (e) { if (seq === S.viewSeq) setBody(errorHtml(e, '专辑页')); });
    });
  }

  /* ---------- 弹层 ---------- */
  function openSheet(html) {
    closeSheet();
    sheetEl = document.createElement('div');
    sheetEl.className = 'm113-mask'; sheetEl.id = 'm113Mask';
    sheetEl.innerHTML = '<div class="m113-sheet"><div class="m113-sheet-grab"></div>' + html + '</div>';
    document.body.appendChild(sheetEl);
    sheetEl.addEventListener('click', function (e) {
      if (e.target === sheetEl) { closeSheet(); return; }
      dispatchClick(e);
    });
    sheetEl.addEventListener('input', dispatchInput);
    sheetEl.addEventListener('change', dispatchChange);
    return sheetEl.querySelector('.m113-sheet');
  }
  function closeSheet() {
    if (sheetEl) { sheetEl.remove(); sheetEl = null; }
    S.commentCtx = null;
  }
  function confirmSheet(title, desc, okText, danger) {
    return new Promise(function (resolve) {
      var sheet = openSheet('<h3>' + esc(title) + '</h3>'
        + '<div class="m113-sheet-sub">' + esc(desc) + '</div>'
        + '<button type="button" class="m113-btn block' + (danger ? ' danger' : '') + '" id="m113ConfirmOk">' + esc(okText || '确认') + '</button>'
        + '<button type="button" class="m113-btn ghost block" id="m113ConfirmNo" style="margin-top:9px">取消</button>');
      sheet.querySelector('#m113ConfirmOk').onclick = function () { closeSheet(); resolve(true); };
      sheet.querySelector('#m113ConfirmNo').onclick = function () { closeSheet(); resolve(false); };
    });
  }
  function menuItemHtml(act, iconName, title, sub, extra) {
    return '<button type="button" class="m113-menu-item' + (extra && extra.danger ? ' danger' : '')
      + '" data-act="' + act + '"' + (extra && extra.attrs ? ' ' + extra.attrs : '') + '>'
      + icon(iconName, 21) + '<span class="grow">' + esc(title)
      + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>'
      + (extra && extra.check ? '<span class="check">' + icon('check', 19) + '</span>' : '')
      + '</button>';
  }

  /* ---------- 收藏 / 点赞 ---------- */
  function syncLikeUI(song) {
    document.querySelectorAll('[data-act="like"][data-id="' + song.id + '"]').forEach(function (b) {
      b.classList.toggle('liked', !!song.liked);
      b.innerHTML = icon('heart', 15) + '<span>' + (song.likeCount ? fmtCount(song.likeCount) : '收藏') + '</span>';
    });
    if (S.song && String(S.song.id) === String(song.id)) renderPlayer();
  }
  function toggleLike(song) {
    if (!token()) { toast2('登录后才能收藏'); return; }
    var next = !song.liked;
    song.liked = next;
    song.likeCount = Math.max(0, (song.likeCount || 0) + (next ? 1 : -1));
    syncLikeUI(song);
    mApiTry(['/songs/' + encodeURIComponent(song.id) + '/like',
      '/songs/' + encodeURIComponent(song.id) + '/favorite'],
      { method: 'POST', body: { like: next, favorite: next } })
      .then(function (d) {
        var r = unwrap(d) || {};
        if (typeof r.liked === 'boolean') song.liked = r.liked;
        if (typeof r.faved === 'boolean') song.liked = r.faved;
        if (r.like_count != null) song.likeCount = Number(r.like_count) || 0;
        syncLikeUI(song);
        toast2(song.liked ? '已加入我喜欢，云端已同步' : '已取消收藏');
        delete S.dataCache.liked; /* v1.23.45 下次进我喜欢重新拉云端 */
      })
      .catch(function (e) {
        song.liked = !next;
        song.likeCount = Math.max(0, (song.likeCount || 0) + (next ? -1 : 1));
        syncLikeUI(song);
        toast2(friendlyErr(e, '收藏'));
      });
  }
  function togglePlaylistFlag(p, kind, btn) {
    if (!token()) { toast2('登录后才能操作'); return; }
    var field = kind === 'like' ? 'liked' : 'favorited';
    var next = !p[field];
    p[field] = next;
    if (kind === 'like') p.likeCount = Math.max(0, (p.likeCount || 0) + (next ? 1 : -1));
    if (btn) {
      btn.classList.toggle('on', next);
      btn.innerHTML = icon(kind === 'like' ? 'heart' : 'bookmark', 17)
        + (kind === 'like' ? (p.likeCount ? fmtCount(p.likeCount) : '点赞') : (next ? '已收藏' : '收藏'));
    }
    var body = {}; body[kind] = next; body[kind === 'like' ? 'favorite' : 'like'] = next;
    mApi('/playlists/' + encodeURIComponent(p.id) + '/' + kind, { method: 'POST', body: body })
      .then(function () {
        toast2(kind === 'like' ? (next ? '已点赞' : '已取消点赞') : (next ? '已收藏歌单' : '已取消收藏'));
        delete S.dataCache.playlists;
      })
      .catch(function (e) {
        p[field] = !next;
        if (kind === 'like') p.likeCount = Math.max(0, (p.likeCount || 0) + (next ? -1 : 1));
        toast2(friendlyErr(e, '操作'));
        rerenderCurrent();
      });
  }

  /* ---------- 评论弹层（歌曲/歌单通用） ---------- */
  function openComments(kind, id, title) {
    var sheet = openSheet('<h3>' + icon('comment', 20) + esc(title || '评论') + '</h3>'
      + '<div class="m113-sheet-sub">说说这首歌，友善评论</div>'
      + '<div class="m113-sheet-body" id="m113CommentList">' + skeletonHtml() + '</div>'
      + '<div class="m113-comment-bar"><input class="m113-input" id="m113CommentInput" maxlength="300" placeholder="写下你的评论">'
      + '<button type="button" class="m113-btn" data-act="cmt-post">发表</button></div>');
    S.commentCtx = { kind: kind, id: id }; /* openSheet 内部 closeSheet 会清 ctx，须后置 */
    var input = sheet.querySelector('#m113CommentInput');
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') postComment(); });
    loadComments();
  }
  function commentPath() {
    var c = S.commentCtx;
    return (c.kind === 'playlist' ? '/playlists/' : '/songs/') + encodeURIComponent(c.id) + '/comments';
  }
  function loadComments() {
    var box = $('m113CommentList');
    if (!box || !S.commentCtx) return;
    mApi(commentPath()).then(function (d) {
      var rows = pickList(d, ['comments', 'list', 'items']).map(normComment).filter(Boolean);
      if (S.commentCtx.kind === 'song') {
        var song = songsById[S.commentCtx.id];
        if (song) { song.commentCount = rows.length; }
      }
      box.innerHTML = rows.length ? rows.map(function (c) {
        return '<div class="m113-comment">'
          + '<span class="m113-avatar">' + (c.avatar ? '<img src="' + esc(mediaUrl(c.avatar)) + '" alt="">' : esc(c.name.slice(0, 1))) + '</span>'
          + '<div class="m113-comment-main"><b>' + esc(c.name) + '</b><time>' + esc(fmtDate(c.createdAt)) + '</time>'
          + '<p>' + esc(c.content) + '</p>'
          + '<div class="m113-comment-acts">'
          + '<button type="button" class="m113-act' + (c.liked ? ' liked' : '') + '" data-act="cmt-like" data-id="' + esc(c.id) + '" data-liked="' + (c.liked ? 1 : 0) + '">'
          + icon('heart', 15) + '<span>' + (c.likeCount ? fmtCount(c.likeCount) : '点赞') + '</span></button>'
          + (isMine(c.userId)
            ? '<button type="button" class="m113-act" data-act="cmt-del" data-id="' + esc(c.id) + '">' + icon('trash', 15) + '<span>删除</span></button>'
            : '')
          + '</div></div></div>';
      }).join('')
        : emptyHtml('还没有评论', '来写第一条，说说你为什么喜欢这首歌。');
    }).catch(function (e) {
      box.innerHTML = '<div class="m113-note" style="padding:16px 2px">' + esc(friendlyErr(e, '评论')) + '</div>';
    });
  }
  function postComment() {
    var input = $('m113CommentInput');
    if (!input || !S.commentCtx) return;
    var text = input.value.trim();
    if (!text) { toast2('先写点什么'); return; }
    if (!token()) { toast2('登录后才能评论'); return; }
    input.disabled = true;
    mApi(commentPath(), { method: 'POST', body: { content: text } })
      .then(function () {
        input.value = ''; input.disabled = false;
        toast2('评论已发表');
        loadComments();
        if (S.song) renderPlayer();
      })
      .catch(function (e) {
        input.disabled = false;
        toast2(friendlyErr(e, '发表评论'));
      });
  }

  /* ---------- 分享到小聊聊天（现有 socket 发消息机制） ---------- */
  function getSocket() {
    try { if (typeof socket !== 'undefined' && socket) return socket; } catch (e) {}
    return window.socket || null;
  }
  function getConversations() {
    try { if (typeof conversations !== 'undefined' && Array.isArray(conversations)) return conversations; } catch (e) {}
    return [];
  }
  function shareTextForSong(song) {
    return '【小聊音乐】《' + song.title + '》- ' + song.artist
      + '\n打开小聊「发现 → 音乐」搜索歌名即可播放'
      + '\nxiaochat://music113/song/' + song.id;
  }
  function shareTextForPlaylist(p) {
    return '【小聊音乐】歌单《' + p.name + '》' + (p.count ? '（' + p.count + ' 首）' : '')
      + '\n打开小聊「发现 → 音乐」搜索歌单名即可播放'
      + '\nxiaochat://music113/playlist/' + p.id;
  }
  var shareTargets = [];
  function openShareSheet(text, title) {
    S.shareText = text;
    var sheet = openSheet('<h3>' + icon('share', 20) + '分享到聊天</h3>'
      + '<div class="m113-sheet-sub">' + esc(title) + '</div>'
      + '<div class="m113-search" style="margin-bottom:10px">' + icon('search', 17)
      + '<input id="m113ShareSearch" placeholder="搜索好友 / 群聊" autocomplete="off"></div>'
      + '<div class="m113-sheet-body" id="m113ShareList"><div class="m113-note">正在加载好友和群聊…</div></div>');
    var convs = getConversations().map(function (c) {
      return { kind: c.kind === 'group' ? 'group' : 'private', id: c.id, name: c.name || '', avatar: safeUrl(c.avatar || '') };
    });
    var renderTargets = function (list, q) {
      var box = $('m113ShareList');
      if (!box) return;
      var kw = (q || '').toLowerCase();
      var rows = list.filter(function (t) { return !kw || t.name.toLowerCase().indexOf(kw) >= 0; });
      box.innerHTML = rows.length ? rows.map(function (t) {
        return '<button type="button" class="m113-menu-item m113-share-row" data-act="share-target" data-kind="'
          + t.kind + '" data-id="' + esc(t.id) + '">'
          + '<span class="m113-avatar' + (t.kind === 'group' ? ' sq' : '') + '">'
          + (t.avatar ? '<img src="' + esc(mediaUrl(t.avatar)) + '" alt="">' : esc((t.name || '?').slice(0, 1))) + '</span>'
          + '<span class="grow">' + esc(t.name) + '<small>' + (t.kind === 'group' ? '群聊' : '好友') + '</small></span>'
          + icon('chevR', 16) + '</button>';
      }).join('')
        : '<div class="m113-note" style="padding:16px 2px">没有可分享的好友或群聊，先去加好友吧。</div>';
    };
    shareTargets = convs;
    renderTargets(convs, '');
    sheet.querySelector('#m113ShareSearch').addEventListener('input', function (e) {
      renderTargets(shareTargets, e.target.value.trim());
    });
    /* 会话列表为空时用好友接口兜底 */
    if (!convs.length && typeof window.api === 'function') {
      window.api('/api/friends/list').then(function (d) {
        var friends = ((d && d.friends) || []).map(function (f) {
          return { kind: 'private', id: f.friend_id || f.id, name: f.remark || f.username || '', avatar: safeUrl(f.avatar || '') };
        }).filter(function (f) { return f.id && f.name; });
        shareTargets = friends;
        renderTargets(friends, '');
      }).catch(function () {});
    }
  }
  function sendShareTo(kind, id) {
    var sk = getSocket();
    if (!sk || !sk.connected) { toast2('实时连接还没连上，稍后再分享'); return; }
    var payload = { type: 'text', content: S.shareText || '' };
    var ev = kind === 'group' ? 'group:send' : 'private:send';
    var arg = kind === 'group'
      ? Object.assign({ groupId: Number(id) }, payload)
      : Object.assign({ to: Number(id) }, payload);
    var done = false;
    var timer = setTimeout(function () {
      if (!done) { done = true; toast2('发送超时，请重试'); }
    }, 6000);
    sk.emit(ev, arg, function (r) {
      if (done) return;
      done = true; clearTimeout(timer);
      if (r && r.ok) { toast2('已分享到聊天'); closeSheet(); }
      else toast2((r && (r.msg || r.message)) || '分享失败，请重试');
    });
  }

  /* ---------- 加到歌单 ---------- */
  function openAddToPlaylist(song) {
    var sheet = openSheet('<h3>' + icon('list', 20) + '加到歌单</h3>'
      + '<div class="m113-sheet-sub">《' + esc(song.title) + '》- ' + esc(song.artist) + '</div>'
      + '<div class="m113-sheet-body" id="m113AddPlList"><div class="m113-note">正在加载你的歌单…</div></div>'
      + '<button type="button" class="m113-btn block" data-act="create-playlist-for" data-id="' + esc(song.id)
      + '" style="margin-top:12px">' + icon('plus', 16) + '新建歌单并加入</button>');
    mApiTry(['/playlists?mine=1', '/my/playlists', '/playlists']).then(function (d) {
      d = unwrap(d) || {};
      var mine = normPlaylists(pickList(d, ['playlists', 'list', 'items']))
        .filter(function (p) { return isMine(p.ownerId) || p.ownerId == null; });
      var box = $('m113AddPlList');
      if (!box) return;
      box.innerHTML = mine.length ? mine.map(function (p) {
        return '<button type="button" class="m113-menu-item" data-act="add-pl-target" data-pl="' + esc(p.id)
          + '" data-id="' + esc(song.id) + '">'
          + '<span class="m113-song-cover" style="width:44px;height:44px">'
          + (p.cover ? '<img src="' + esc(mediaUrl(p.cover)) + '" alt="">' : icon('disc', 19)) + '</span>'
          + '<span class="grow">' + esc(p.name) + '<small>' + (p.count || 0) + ' 首' + (p.isPublic ? ' · 公开' : ' · 私密') + '</small></span>'
          + icon('plus', 18) + '</button>';
      }).join('')
        : '<div class="m113-note" style="padding:14px 2px">你还没有歌单，点下面新建一个。</div>';
    }).catch(function (e) {
      var box = $('m113AddPlList');
      if (box) box.innerHTML = '<div class="m113-note" style="padding:14px 2px">' + esc(friendlyErr(e, '歌单')) + '</div>';
    });
    return sheet;
  }
  function addSongToPlaylist(playlistId, songId) {
    return mApi('/playlists/' + encodeURIComponent(playlistId) + '/songs',
      { method: 'POST', body: { song_id: isNaN(Number(songId)) ? songId : Number(songId) } })
      .then(function () {
        toast2('已加入歌单');
        delete S.dataCache.playlists;
        closeSheet();
      })
      .catch(function (e) { toast2(friendlyErr(e, '加入歌单')); });
  }

  /* ---------- 更多菜单 / 音质 / 队列 / 音乐设置 ---------- */
  function openSongMore(song) {
    var mine = isMine(song.ownerId);
    openSheet('<h3>' + icon('music', 20) + esc(song.title) + '</h3>'
      + '<div class="m113-sheet-sub">' + esc(song.artist + (song.album ? ' · ' + song.album : '')) + '</div>'
      + '<div class="m113-sheet-body">'
      + menuItemHtml('add-playlist', 'list', '加到歌单', '', { attrs: 'data-id="' + esc(song.id) + '"' })
      + menuItemHtml('open-artist', 'user', '歌手页', song.artist, { attrs: 'data-name="' + esc(song.artist) + '" data-id="' + esc(song.artistId == null ? '' : song.artistId) + '"' })
      + (song.album ? menuItemHtml('open-album', 'disc', '专辑页', song.album, { attrs: 'data-name="' + esc(song.album) + '" data-id="' + esc(song.albumId == null ? '' : song.albumId) + '" data-artist="' + esc(song.artist) + '"' }) : '')
      + menuItemHtml('download', S.cachedIds[song.id] ? 'check' : 'download',
        S.cachedIds[song.id] ? '已下载离线' : '下载离线', '断网也能听，在缓存管理里清理',
        { attrs: 'data-id="' + esc(song.id) + '"' })
      + menuItemHtml('share', 'share', '分享到聊天', '', { attrs: 'data-id="' + esc(song.id) + '"' })
      + (mine ? menuItemHtml('edit-song', 'edit', '编辑歌曲信息', '歌名 / 歌手 / 专辑 / 歌词', { attrs: 'data-id="' + esc(song.id) + '"' }) : '')
      + (mine ? menuItemHtml('delete-song', 'trash', '删除这首歌', '删掉后所有人都听不到了', { danger: true, attrs: 'data-id="' + esc(song.id) + '"' }) : '')
      + '</div>');
  }
  function openQualitySheet() {
    openSheet('<h3>' + icon('gauge', 20) + '音质与后台播放</h3>'
      + '<div class="m113-sheet-sub">音质越高越费流量；实际音质以歌曲文件本身为准，无损需要原文件是 FLAC/WAV。</div>'
      + '<div class="m113-sheet-body">'
      + QUALITIES.map(function (q) {
        return menuItemHtml('quality-set', 'music', q.name + '音质', q.desc,
          { attrs: 'data-q="' + q.id + '"', check: S.quality === q.id });
      }).join('')
      + '<div class="m113-card" style="margin-top:14px"><div class="m113-note" id="m113BgNoteSheet">'
      + esc(bgNoteText()) + '。音量条与系统音量叠加。</div></div>'
      + menuItemHtml('open-cache', 'database', '离线缓存管理', '查看占用、清理下载的歌')
      + menuItemHtml('stop-music', 'stop', '关闭音乐并释放', '停止播放，撤掉锁屏/通知栏控件', { danger: true })
      + '</div>');
  }

  /* ---------- v1.23.45 参考本地音乐播放器自研：睡眠定时 / 变速 / M3U 导入导出 ---------- */
  function setSleep(minutes, silent) {
    clearInterval(S.sleepTimer); S.sleepTimer = 0; S.sleepAt = 0; S.sleepEndSong = false;
    if (minutes === 'song') {
      S.sleepEndSong = true;
      if (!silent) toast2('睡眠定时：播完当前这首就停');
      return;
    }
    var mins = Number(minutes) || 0;
    if (!mins) { if (!silent) toast2('睡眠定时已关闭'); return; }
    S.sleepAt = Date.now() + mins * 60000;
    if (!silent) toast2('睡眠定时：' + mins + ' 分钟后暂停');
    S.sleepTimer = setInterval(function () {
      var left = S.sleepAt - Date.now();
      if (left <= 10000 && left > 0 && audio && S.playing) {
        S.sleepFading = true;
        audio.volume = Math.max(0, prefs.volume * left / 10000);
      }
      if (left <= 0) {
        clearInterval(S.sleepTimer); S.sleepTimer = 0; S.sleepAt = 0;
        S.wantPlay = false; if (audio) { audio.pause(); audio.volume = prefs.volume; }
        S.sleepFading = false;
        toast2('睡眠定时到，已暂停');
        syncPlayUI();
      }
    }, 1000);
  }
  function sleepLabel() {
    if (S.sleepEndSong) return '播完当前首';
    if (S.sleepAt) return '剩约 ' + Math.max(1, Math.ceil((S.sleepAt - Date.now()) / 60000)) + ' 分钟';
    return '未开启';
  }
  function setSpeed(v) {
    prefs.speed = Number(v) || 1; savePrefs();
    ensureAudio(); audio.playbackRate = prefs.speed;
    toast2('播放速度 ' + prefs.speed + '×');
    updatePositionState(true);
  }
  function openPlaybackSheet() {
    openSheet('<h3>' + icon('clock', 20) + '睡眠定时与播放速度</h3>'
      + '<div class="m113-sheet-sub">睡眠定时到点自动暂停（最后 10 秒渐弱）；变速会记住，下次打开还是这个速度。</div>'
      + '<div class="m113-sheet-body"><div class="m113-sec"><b>睡眠定时 · 当前' + esc(sleepLabel()) + '</b></div>'
      + [[0,'关闭'],[15,'15 分钟'],[30,'30 分钟'],[45,'45 分钟'],[60,'60 分钟'],['song','播完当前首']].map(function (o) {
          return menuItemHtml('sleep-set', 'clock', o[1], '', { attrs: 'data-min="' + o[0] + '"',
            check: (o[0] === 'song' && S.sleepEndSong) || (o[0] === 0 && !S.sleepAt && !S.sleepEndSong) });
        }).join('')
      + '<div class="m113-sec"><b>播放速度 · 当前 ' + prefs.speed + '×</b></div>'
      + [0.5,0.75,1,1.25,1.5,2].map(function (v) {
          return menuItemHtml('speed-set', 'gauge', v + '×' + (v === 1 ? '（正常）' : ''), '',
            { attrs: 'data-speed="' + v + '"', check: prefs.speed === v });
        }).join('')
      + '</div>');
  }
  function exportM3u() {
    var songs = (S.queue && S.queue.length) ? S.queue : viewSongs;
    if (!songs || !songs.length) { toast2('先打开一个歌单或播放几首歌，再导出'); return; }
    var lines = ['#EXTM3U'];
    songs.forEach(function (song) {
      lines.push('#EXTINF:' + (Math.round(song.duration) || -1) + ',' + song.artist + ' - ' + song.title);
      lines.push(mediaUrl(song.url || streamPath(song)));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'audio/x-mpegurl;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xiaochat-playlist-' + songs.length + '.m3u';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast2('已导出 ' + songs.length + ' 首为 M3U 歌单文件');
  }
  function importM3u() {
    if (!token()) { toast2('登录后才能导入歌单'); return; }
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.m3u,.m3u8,text/plain';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      f.text().then(function (text) {
        var entries = [], pending = '';
        String(text).split(/\r?\n/).forEach(function (ln) {
          ln = ln.trim();
          if (ln.indexOf('#EXTINF:') === 0) pending = ln.slice(ln.indexOf(',') + 1).trim();
          else if (ln && ln.charAt(0) !== '#') { entries.push(pending || ln); pending = ''; }
        });
        entries = entries.slice(0, 200);
        if (!entries.length) { toast2('这个文件里没读到歌曲'); return; }
        toast2('正在按歌名匹配曲库，共 ' + entries.length + ' 首…');
        var matched = [], seen = {};
        var chain = Promise.resolve();
        entries.forEach(function (entry) {
          chain = chain.then(function () {
            var q = entry.replace(/^.*?\s-\s/, '').trim() || entry;
            return mApi('/search?q=' + encodeURIComponent(q) + '&type=song').then(function (d) {
              var rows = normSongs(pickList(unwrap(d) || {}, ['songs', 'list', 'items']));
              var hit = rows.filter(function (r) { return r.title === q; })[0] || rows[0];
              if (hit && !seen[hit.id]) { seen[hit.id] = 1; matched.push(hit); }
            }).catch(function () {});
          });
        });
        return chain.then(function () {
          if (!matched.length) { toast2('曲库里没匹配到这些歌，先上传后再导入'); return; }
          return mApi('/playlists', { method: 'POST', body: {
            name: '导入歌单 ' + new Date().toLocaleDateString('zh-CN'), description: 'M3U 导入', is_public: false } })
            .then(function (d) {
              var pl = normPlaylist((unwrap(d) || {}).playlist || unwrap(d));
              var add = Promise.resolve();
              matched.forEach(function (song) {
                add = add.then(function () {
                  return mApi('/playlists/' + encodeURIComponent(pl.id) + '/songs',
                    { method: 'POST', body: { song_id: song.id } }).catch(function () {});
                });
              });
              return add.then(function () {
                delete S.dataCache.playlists;
                toast2('导入完成：匹配 ' + matched.length + ' / ' + entries.length + ' 首，已建歌单');
                closeSheet(); S.stack = []; renderTab('playlists');
              });
            });
        });
      }).catch(function (e) { toast2(friendlyErr(e, '导入歌单')); });
    };
    inp.click();
  }
  function openMusicMenu() {
    openSheet('<h3>' + icon('sliders', 20) + '音乐设置</h3>'
      + '<div class="m113-sheet-body">'
      + menuItemHtml('open-yesplaymusic', 'globe', 'YesPlayMusic', '站长配置的网易云音乐服务；未配置时用本地音乐')
      + menuItemHtml('quality', 'gauge', '音质与后台播放', '当前：' + qualityLabel() + '音质 · ' + modeLabel())
      + menuItemHtml('playback-settings', 'clock', '睡眠定时与播放速度', '睡眠：' + sleepLabel() + ' · 速度 ' + prefs.speed + '×')
      + menuItemHtml('export-m3u', 'download', '导出 M3U 歌单', '导出当前队列/列表，别的播放器也能打开')
      + menuItemHtml('import-m3u', 'upload', '导入 M3U 歌单', '按歌名匹配曲库，自动建歌单')
      + menuItemHtml('open-cache', 'database', '离线缓存管理', '下载的歌、占用空间、清理')
      + menuItemHtml('open-upload', 'upload', '上传歌曲', 'MP3 / FLAC / WAV / AAC / M4A')
      + menuItemHtml('create-playlist', 'plus', '新建歌单', '')
      + menuItemHtml('clear-history', 'clock', '清空播放历史', '最近播放列表会清空')
      + menuItemHtml('stop-music', 'stop', '关闭音乐并释放', '停止播放，撤掉锁屏/通知栏控件', { danger: true })
      + '</div>');
  }
  /* (v1.23.6) YesPlayMusic：后台配置服务地址后内嵌打开；未配置/关闭降级本地音乐 */
  function openYesPlayMusic() {
    openSheet('<h3>' + icon('globe', 20) + 'YesPlayMusic</h3><div class="m113-sheet-body"><div class="m113-note">正在读取服务配置…</div></div>');
    mApi('/config').then(function (d) {
      var cfg = (unwrap(d) || {}).yesplaymusic || {};
      if (!cfg.enabled || !cfg.configured || !cfg.url) {
        openSheet('<h3>' + icon('globe', 20) + 'YesPlayMusic</h3>'
          + '<div class="m113-sheet-sub">' + (cfg.enabled === false ? '站长已关闭 YesPlayMusic 入口。' : '站长还没配置 YesPlayMusic 服务地址。') + '</div>'
          + '<div class="m113-sheet-body"><div class="m113-card"><div class="m113-note">先用小聊本地音乐听歌；站长在后台「站点设置 → YesPlayMusic」填好服务地址后，这里会自动开通。</div></div>'
          + menuItemHtml('yesplaymusic-local', 'music', '回到本地音乐', '推荐 / 排行榜 / 我的歌单') + '</div>');
        return;
      }
      var url = safeUrl(cfg.url);
      if (!url) { toast2('YesPlayMusic 地址无效，请站长检查后台配置'); return; }
      openSheet('<h3>' + icon('globe', 20) + 'YesPlayMusic</h3>'
        + '<div class="m113-sheet-sub">若下方空白（服务禁止内嵌），点「浏览器打开」。</div>'
        + '<div class="m113-sheet-body"><iframe title="YesPlayMusic" src="' + esc(url) + '" style="width:100%;height:62vh;border:0;border-radius:14px;background:#fff" allow="autoplay; encrypted-media" referrerpolicy="no-referrer"></iframe>'
        + '<a class="m113-btn block" style="margin-top:12px;text-align:center;text-decoration:none" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">浏览器打开 YesPlayMusic</a></div>');
    }).catch(function (e) {
      openSheet('<h3>' + icon('globe', 20) + 'YesPlayMusic</h3><div class="m113-sheet-body"><div class="m113-card"><div class="m113-note">读取配置失败（' + esc(friendlyErr(e, '读取配置')) + '），先用本地音乐。</div></div>'
        + menuItemHtml('yesplaymusic-local', 'music', '回到本地音乐', '') + '</div>');
    });
  }
  function openQueueSheet() {
    if (!S.queue.length) { toast2('播放队列是空的'); return; }
    openSheet('<h3>' + icon('queue', 20) + '播放队列</h3>'
      + '<div class="m113-sheet-sub">' + S.queue.length + ' 首 · ' + esc(modeLabel()) + '</div>'
      + '<div class="m113-sheet-body">'
      + S.queue.map(function (s, i) {
        var cur = i === S.qi;
        return '<button type="button" class="m113-menu-item m113-queue-row' + (cur ? ' playing' : '')
          + '" data-act="queue-jump" data-i="' + i + '">'
          + icon(cur ? (S.playing ? 'pause' : 'play') : 'music', 18)
          + '<span class="grow">' + esc(s.title) + '<small>' + esc(s.artist) + (cur ? ' · 正在播放' : '') + '</small></span>'
          + '<span style="color:var(--m113-muted);font-size:12px">' + (s.duration ? fmtTime(s.duration) : '') + '</span></button>';
      }).join('')
      + menuItemHtml('cycle-mode', modeIcon(), '播放模式', modeLabel() + '，点一下切换')
      + menuItemHtml('stop-music', 'stop', '清空队列并关闭音乐', '', { danger: true })
      + '</div>');
  }

  /* ---------- 新建/编辑歌单、编辑歌曲 ---------- */
  var playlistCoverFile = null;
  function openPlaylistForm(existing, afterCreate) {
    playlistCoverFile = null;
    var p = existing || { name: '', desc: '', cover: '', isPublic: true };
    var sheet = openSheet('<h3>' + icon('list', 20) + (existing ? '编辑歌单' : '新建歌单') + '</h3>'
      + '<div class="m113-sheet-body">'
      + '<div class="m113-field"><label>歌单名</label>'
      + '<input class="m113-input" id="m113PlName" maxlength="40" placeholder="比如：深夜开车听" value="' + esc(p.name) + '"></div>'
      + '<div class="m113-field"><label>简介<small>可选</small></label>'
      + '<textarea class="m113-textarea" id="m113PlDesc" rows="3" maxlength="200" placeholder="这个歌单适合什么时候听">' + esc(p.desc) + '</textarea></div>'
      + '<div class="m113-field"><label>封面<small>可选</small></label>'
      + '<div class="m113-coverpick"><span class="m113-song-cover" id="m113PlCoverPrev">'
      + (p.cover ? '<img src="' + esc(mediaUrl(p.cover)) + '" alt="">' : icon('disc', 26)) + '</span>'
      + '<button type="button" class="m113-btn ghost sm" id="m113PlCoverBtn">' + icon('image', 15) + '选封面图</button>'
      + '<input type="file" id="m113PlCoverFile" accept="image/*" hidden></div></div>'
      + '<div class="m113-switch-row"><div class="grow"><b>公开歌单</b>'
      + '<span id="m113PlPublicHint">' + (p.isPublic ? '所有人都能搜到和播放' : '只有你自己能看到') + '</span></div>'
      + '<label class="m113-sw"><input type="checkbox" id="m113PlPublic"' + (p.isPublic ? ' checked' : '') + '><i></i></label></div>'
      + '<button type="button" class="m113-btn block" id="m113PlSave" style="margin-top:16px">'
      + (existing ? '保存修改' : '创建歌单') + '</button>'
      + '</div>');
    var fileInput = sheet.querySelector('#m113PlCoverFile');
    sheet.querySelector('#m113PlCoverBtn').onclick = function () { fileInput.click(); };
    fileInput.onchange = function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type)) { toast2('封面要选图片文件'); return; }
      playlistCoverFile = f;
      var prev = sheet.querySelector('#m113PlCoverPrev');
      prev.innerHTML = '<img src="' + URL.createObjectURL(f) + '" alt="">';
    };
    sheet.querySelector('#m113PlPublic').onchange = function (e) {
      sheet.querySelector('#m113PlPublicHint').textContent =
        e.target.checked ? '所有人都能搜到和播放' : '只有你自己能看到';
    };
    sheet.querySelector('#m113PlSave').onclick = function () {
      var name = sheet.querySelector('#m113PlName').value.trim();
      if (!name) { toast2('给歌单起个名字'); return; }
      if (!token()) { toast2('登录后才能建歌单'); return; }
      var btn = sheet.querySelector('#m113PlSave');
      btn.disabled = true; btn.textContent = '保存中…';
      var body = {
        name: name,
        description: sheet.querySelector('#m113PlDesc').value.trim(),
        is_public: sheet.querySelector('#m113PlPublic').checked,
      };
      var coverP = Promise.resolve(existing ? p.cover : '');
      if (playlistCoverFile) {
        if (typeof window.upload === 'function') {
          coverP = window.upload('image', playlistCoverFile).then(function (r) {
            return (r && (r.url || r.path)) || '';
          });
        } else {
          coverP = new Promise(function (resolve) {
            var rd = new FileReader();
            rd.onload = function () { resolve(String(rd.result || '')); };
            rd.onerror = function () { resolve(''); };
            rd.readAsDataURL(playlistCoverFile);
          });
        }
      }
      coverP.then(function (coverUrl) {
        if (coverUrl) body.cover_url = coverUrl;
        var req = existing
          ? mApi('/playlists/' + encodeURIComponent(existing.id), { method: 'PUT', body: body })
          : mApi('/playlists', { method: 'POST', body: body });
        return req;
      }).then(function (d) {
        d = unwrap(d) || {};
        var created = normPlaylist(d.playlist || d) || existing;
        delete S.dataCache.playlists;
        toast2(existing ? '歌单已更新' : '歌单已创建');
        closeSheet();
        if (afterCreate && created && created.id != null) afterCreate(created);
        else if (existing) rerenderCurrent();
        else if (S.open) { S.stack = []; renderTab('playlists'); }
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = existing ? '保存修改' : '创建歌单';
        toast2(friendlyErr(e, '保存歌单'));
      });
    };
  }
  function openEditSong(song) {
    var sheet = openSheet('<h3>' + icon('edit', 20) + '编辑歌曲</h3>'
      + '<div class="m113-sheet-body">'
      + '<div class="m113-field"><label>歌名</label><input class="m113-input" id="m113EditTitle" maxlength="80" value="' + esc(song.title) + '"></div>'
      + '<div class="m113-field"><label>歌手</label><input class="m113-input" id="m113EditArtist" maxlength="60" value="' + esc(song.artist) + '"></div>'
      + '<div class="m113-field"><label>专辑<small>可选</small></label><input class="m113-input" id="m113EditAlbum" maxlength="60" value="' + esc(song.album) + '"></div>'
      + '<div class="m113-field"><label>LRC 歌词<small>可选，[分:秒.百分秒]歌词</small></label>'
      + '<textarea class="m113-textarea" id="m113EditLrc" rows="6" placeholder="[00:01.00]第一句歌词">' + esc(song.lrc || '') + '</textarea></div>'
      + '<button type="button" class="m113-btn block" id="m113EditSave">保存修改</button>'
      + '</div>');
    sheet.querySelector('#m113EditSave').onclick = function () {
      var body = {
        title: sheet.querySelector('#m113EditTitle').value.trim(),
        artist: sheet.querySelector('#m113EditArtist').value.trim(),
        album: sheet.querySelector('#m113EditAlbum').value.trim(),
        lrc: sheet.querySelector('#m113EditLrc').value,
      };
      if (!body.title) { toast2('歌名不能为空'); return; }
      var btn = sheet.querySelector('#m113EditSave');
      btn.disabled = true; btn.textContent = '保存中…';
      mApi('/songs/' + encodeURIComponent(song.id), { method: 'PUT', body: body })
        .then(function () {
          Object.assign(song, body);
          if (S.song && String(S.song.id) === String(song.id)) {
            parseLyrics(song.lrc); renderPlayer(); renderMini();
          }
          S.dataCache = {};
          toast2('已保存');
          closeSheet(); rerenderCurrent();
        })
        .catch(function (e) {
          btn.disabled = false; btn.textContent = '保存修改';
          toast2(friendlyErr(e, '保存'));
        });
    };
  }

  /* ---------- 上传歌曲（格式校验/封面/LRC 编辑/进度可取消） ---------- */
  var AUDIO_EXTS = ['mp3','flac','wav','aac','m4a','ogg','opus','ape','aiff','aif','wma'];
  var upState = { file: null, cover: null, duration: 0, xhr: null, lrcMode: 'text' };
  function parseLrcTimeInput(v) {
    v = String(v || '').trim();
    var m = /^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/.exec(v);
    if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / Math.pow(10, m[3].length) : 0);
    var n = Number(v);
    return isFinite(n) && n >= 0 ? n : null;
  }
  function fmtLrcTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    var m = Math.floor(sec / 60), s = sec - m * 60;
    return String(m).padStart(2, '0') + ':' + s.toFixed(2).padStart(5, '0');
  }
  function lrcRowsHtml(rows) {
    if (!rows.length) rows = [{ t: 0, txt: '' }];
    return rows.map(function (r) {
      return '<div class="m113-lrc-row">'
        + '<input class="m113-input m113-lrc-time" value="' + fmtLrcTime(r.t) + '" aria-label="时间">'
        + '<input class="m113-input m113-lrc-text" value="' + esc(r.txt) + '" placeholder="这一句歌词">'
        + '<button type="button" class="m113-iconbtn stamp" data-act="lrc-stamp" title="设为试听当前时间">' + icon('clock', 16) + '</button>'
        + '<button type="button" class="m113-iconbtn" data-act="lrc-del" title="删这一行">' + icon('x', 15) + '</button>'
        + '</div>';
    }).join('');
  }
  function readLrcRows() {
    var rows = [];
    document.querySelectorAll('#m113LrcRows .m113-lrc-row').forEach(function (row) {
      var t = parseLrcTimeInput(row.querySelector('.m113-lrc-time').value);
      var txt = row.querySelector('.m113-lrc-text').value.trim();
      if (t != null && txt) rows.push({ t: t, txt: txt });
    });
    return rows.sort(function (a, b) { return a.t - b.t; });
  }
  function serializeLrc() {
    if (upState.lrcMode === 'rows') {
      return readLrcRows().map(function (r) {
        return '[' + fmtLrcTime(r.t) + ']' + r.txt;
      }).join('\n');
    }
    var ta = $('m113UpLrc');
    return ta ? ta.value.trim() : '';
  }
  function openUpload() {
    if (!S.open) openMusic113('uploads');
    upState = { file: null, cover: null, duration: 0, xhr: null, lrcMode: 'text' };
    openSub('上传歌曲', function () {
      setBody(
        '<div class="m113-field"><label>音频文件<small>MP3 / FLAC / WAV / AAC / M4A</small></label>'
        + '<button type="button" class="m113-filepick" id="m113UpFileBtn">' + icon('file', 26)
        + '<span style="flex:1"><b id="m113UpFileName">点这里选本地音频</b>'
        + '<span id="m113UpFileMeta">可多选批量上传，全格式原声、无大小限制；选完逐首改歌名/作者/专辑/封面/歌词</span>' + icon('chevR', 18) + '</button>'
        + '<input type="file" id="m113UpFile" multiple accept=".mp3,.flac,.wav,.aac,.m4a,.ogg,.opus,.ape,.aiff,.aif,.wma,.alac,audio/*" hidden>'
        + '<div id="m113Batch1274"></div>'
        + '<audio id="m113UpPreview" controls preload="metadata" style="width:100%;margin-top:11px;display:none"></audio></div>'
        + '<div class="m113-field"><label>歌名</label><input class="m113-input" id="m113UpTitle" maxlength="80" placeholder="歌名"></div>'
        + '<div class="m113-field"><label>歌手</label><input class="m113-input" id="m113UpArtist" maxlength="60" placeholder="歌手"></div>'
        + '<div class="m113-field"><label>专辑<small>可选</small></label><input class="m113-input" id="m113UpAlbum" maxlength="60" placeholder="专辑名"></div>'
        + '<div class="m113-field"><label>封面图<small>可选，正方形最好</small></label>'
        + '<div class="m113-coverpick"><span class="m113-song-cover" id="m113UpCoverPrev">' + icon('disc', 28) + '</span>'
        + '<button type="button" class="m113-btn ghost sm" id="m113UpCoverBtn">' + icon('image', 15) + '选封面图</button>'
        + '<input type="file" id="m113UpCover" accept="image/*" hidden></div></div>'
        + '<div class="m113-field"><label>LRC 同步歌词<small>可选，播放时逐行滚动高亮</small></label>'
        + '<div class="m113-lrc-tools">'
        + '<button type="button" class="m113-chip on" data-act="lrc-mode" data-mode="text">粘贴文本</button>'
        + '<button type="button" class="m113-chip" data-act="lrc-mode" data-mode="rows">逐行编辑时间轴</button>'
        + '<button type="button" class="m113-chip" data-act="lrc-import">导入 .lrc 文件</button>'
        + '<input type="file" id="m113UpLrcFile" accept=".lrc,text/plain" hidden></div>'
        + '<textarea class="m113-textarea" id="m113UpLrc" rows="6" placeholder="[00:01.00]第一句歌词&#10;[00:05.50]第二句歌词"></textarea>'
        + '<div id="m113LrcEditor" style="display:none">'
        + '<div class="m113-note" style="margin-bottom:10px">每行左边是出现时间（分:秒.百分秒）。先点上面试听播放，唱到哪句就点那行右边的时钟打点。</div>'
        + '<div id="m113LrcRows"></div>'
        + '<div class="m113-lrc-tools" style="margin-top:4px">'
        + '<button type="button" class="m113-chip" data-act="lrc-add">' + icon('plus', 14) + ' 加一行</button>'
        + '<button type="button" class="m113-chip" data-act="lrc-shift" data-d="-0.5">全部提前 0.5 秒</button>'
        + '<button type="button" class="m113-chip" data-act="lrc-shift" data-d="0.5">全部延后 0.5 秒</button>'
        + '</div></div></div>'
        + '<div id="m113UpProgressWrap" style="display:none;margin-bottom:14px">'
        + '<div class="m113-progress"><i id="m113UpProgressBar"></i></div>'
        + '<div class="m113-note" id="m113UpProgressText" style="margin-top:8px">准备上传…</div></div>'
        + '<button type="button" class="m113-btn block" id="m113UpGo" data-act="upload-go">' + icon('upload', 18) + '上传并加入曲库</button>'
        + '<button type="button" class="m113-btn ghost block" id="m113UpCancel" data-act="upload-cancel" style="display:none;margin-top:9px">取消上传</button>'
        + '<div class="m113-note" style="margin-top:13px">上传后所有人都能搜到和播放；你可以在「我的上传」里编辑或删除。请只上传你有权分享的音频。</div>'
      );
      $('m113UpFileBtn').onclick = function () { $('m113UpFile').click(); };
      $('m113UpCoverBtn').onclick = function () { $('m113UpCover').click(); };
      $('m113UpFile').onchange = onPickAudio;
      $('m113UpCover').onchange = onPickCover;
      $('m113UpLrcFile').onchange = function () {
        var f = this.files && this.files[0];
        if (!f) return;
        f.text().then(function (t) {
          $('m113UpLrc').value = t;
          toast2('歌词已读入，可切到逐行编辑微调时间');
        }).catch(function () { toast2('歌词文件读不出来'); });
      };
    });
  }
  function onPickAudio() {
    var files = this.files ? [...this.files] : [];
    if (files.length > 1) { renderBatch1274(files); return; }
    var f = files[0];
    if (!f) return;
    var ext = (f.name.split('.').pop() || '').toLowerCase();
    if (AUDIO_EXTS.indexOf(ext) < 0 && !/^audio\//.test(f.type)) {
      toast2('只支持 MP3 / FLAC / WAV / AAC / M4A 音频');
      this.value = '';
      return;
    }
    /* v1.23.43 无大小限制，大文件分片原声上传 */
    upState.file = f;
    var btn = $('m113UpFileBtn');
    btn.classList.add('has');
    $('m113UpFileName').textContent = f.name;
    $('m113UpFileMeta').textContent = ext.toUpperCase() + ' · ' + fmtSize(f.size) + '，点这里可换一首';
    /* 文件名「歌手 - 歌名」自动拆填 */
    var base = f.name.replace(/\.[^.]+$/, '');
    var parts = base.split(/\s+-\s+/);
    if (parts.length >= 2) {
      if (!$('m113UpArtist').value) $('m113UpArtist').value = parts[0].trim();
      if (!$('m113UpTitle').value) $('m113UpTitle').value = parts.slice(1).join(' - ').trim();
    } else if (!$('m113UpTitle').value) {
      $('m113UpTitle').value = base;
    }
    var preview = $('m113UpPreview');
    preview.src = URL.createObjectURL(f);
    preview.style.display = '';
    preview.onloadedmetadata = function () {
      upState.duration = Math.round(preview.duration || 0);
      if (upState.duration) {
        $('m113UpFileMeta').textContent = ext.toUpperCase() + ' · ' + fmtSize(f.size)
          + ' · 时长 ' + fmtTime(upState.duration);
      }
    };
  }
  function onPickCover() {
    var f = this.files && this.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type)) { toast2('封面要选图片文件'); return; }
    /* 封面无大小限制 */
    upState.cover = f;
    $('m113UpCoverPrev').innerHTML = '<img src="' + URL.createObjectURL(f) + '" alt="">';
  }
  function setLrcMode(mode) {
    if (mode === upState.lrcMode) return;
    if (mode === 'rows') {
      parseLyrics($('m113UpLrc').value);
      var rows = S.lrc.length ? S.lrc.slice()
        : S.lrcPlain.map(function (t, i) { return { t: i * 4, txt: t }; });
      $('m113LrcRows').innerHTML = lrcRowsHtml(rows);
      /* 解析会覆盖当前播放歌词状态，恢复 */
      if (S.song) { parseLyrics(S.song.lrc || ''); renderLyrics(); }
    } else {
      $('m113UpLrc').value = serializeLrc();
    }
    upState.lrcMode = mode;
    $('m113UpLrc').style.display = mode === 'text' ? '' : 'none';
    $('m113LrcEditor').style.display = mode === 'rows' ? '' : 'none';
    document.querySelectorAll('[data-act="lrc-mode"]').forEach(function (b) {
      b.classList.toggle('on', b.dataset.mode === mode);
    });
  }
  
  async function chunkUploadMusic(title){var f=upState.file,ext=(f.name.split('.').pop()||'').toLowerCase(),size=4*1024*1024,total=Math.ceil(f.size/size),id=Date.now().toString(36)+Math.random().toString(36).slice(2,8);var wrap=$('m113UpProgressWrap'),bar=$('m113UpProgressBar'),text=$('m113UpProgressText');wrap.style.display='';try{for(var i=0;i<total;i++){var fd=new FormData();fd.append('chunk',f.slice(i*size,(i+1)*size));fd.append('upload_id',id);fd.append('index',String(i));var r=await fetch(BASE+'/chunk',{method:'POST',headers:{Authorization:'Bearer '+token()},body:fd});if(!r.ok)throw new Error('分片 '+(i+1)+' 上传失败，请重试');bar.style.width=Math.floor((i+1)/total*100)+'%';text.textContent='原声分片上传中 '+(i+1)+'/'+total+' 片（不转码不压缩）';}var r2=await fetch(BASE+'/chunk-complete',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token()},body:JSON.stringify({upload_id:id,total:total,ext:ext,title:title,artist:$('m113UpArtist').value.trim()||'未知歌手',album:$('m113UpAlbum').value.trim(),duration:upState.duration||0})});var d=await r2.json();if(!r2.ok)throw new Error(d.msg||'上传失败');toast2('原声已加入曲库，未转码未压缩');S.dataCache={};S.stack=[];renderTab('uploads');}catch(e){toast2(e.message||'上传失败');resetUploadUI();}}
  /* v1.23.43 批量上传管理（像 QQ 音乐）：多选后逐首编辑歌名/作者/专辑/封面/歌词，
     全格式、无大小/数量限制，大文件分片原声，逐首上传进度与结果。 */
  function renderBatch1274(files) {
    upState.batch = files.map(function (f) {
      var base = f.name.replace(/\.[^.]+$/, '');
      var parts = base.split(/\s+-\s+/);
      return { file: f, cover: null,
        title: parts.length >= 2 ? parts.slice(1).join(' - ').trim() : base,
        artist: parts.length >= 2 ? parts[0].trim() : '', album: '', lrc: '', status: '待上传' };
    });
    var host = $('m113Batch1274'); if (!host) return;
    host.innerHTML = '<div class="m113-note" style="margin:10px 0">已选 ' + files.length +
      ' 首，逐首改好信息后点下面「批量上传全部」。封面和歌词可选。</div>' +
      upState.batch.map(function (it, i) {
        return '<div class="m113-card" style="margin-bottom:12px;padding:12px">' +
          '<b>' + (i + 1) + '. ' + esc(it.file.name) + '</b>' +
          '<div class="m113-note">' + fmtSize(it.file.size) + ' · <span data-batch-status="' + i + '">' + it.status + '</span></div>' +
          '<div class="m113-field"><label>歌名</label><input class="m113-input" data-batch="title" data-i="' + i + '" value="' + esc(it.title) + '"></div>' +
          '<div class="m113-field"><label>作者/歌手</label><input class="m113-input" data-batch="artist" data-i="' + i + '" value="' + esc(it.artist) + '"></div>' +
          '<div class="m113-field"><label>专辑</label><input class="m113-input" data-batch="album" data-i="' + i + '" value=""></div>' +
          '<div class="m113-field"><label>封面图片</label><input type="file" accept="image/*" data-batch-cover="' + i + '"></div>' +
          '<div class="m113-field"><label>歌词 LRC</label><textarea class="m113-textarea" rows="3" data-batch="lrc" data-i="' + i + '" placeholder="[00:01.00]第一句歌词"></textarea></div>' +
          '</div>';
      }).join('') +
      '<button type="button" class="m113-btn block" data-act="batch-upload">批量上传全部（' + files.length + ' 首）</button>';
    host.querySelectorAll('[data-batch]').forEach(function (el) {
      el.addEventListener('input', function () { upState.batch[+el.dataset.i][el.dataset.batch] = el.value; });
    });
    host.querySelectorAll('[data-batch-cover]').forEach(function (el) {
      el.addEventListener('change', function () { upState.batch[+el.dataset.batchCover].cover = el.files[0] || null; });
    });
    var btn = host.querySelector('[data-act="batch-upload"]');
    if (btn) btn.onclick = submitBatch1274;
    toast2('已选 ' + files.length + ' 首，改好信息后批量上传');
  }
  async function uploadOne1274(it, i) {
    var setSt = function (s) { var el = document.querySelector('[data-batch-status="' + i + '"]'); if (el) el.textContent = s; };
    var f = it.file, ext = (f.name.split('.').pop() || '').toLowerCase();
    var songId = null;
    if (f.size > 8 * 1024 * 1024) {
      var size = 4 * 1024 * 1024, total = Math.ceil(f.size / size);
      var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      for (var k = 0; k < total; k++) {
        var fd = new FormData();
        fd.append('chunk', f.slice(k * size, (k + 1) * size));
        fd.append('upload_id', id); fd.append('index', String(k));
        var r = await fetch(BASE + '/chunk', { method: 'POST', headers: { Authorization: 'Bearer ' + token() }, body: fd });
        if (!r.ok) throw new Error('分片上传失败');
        setSt('上传中 ' + Math.floor((k + 1) / total * 100) + '%');
      }
      var r2 = await fetch(BASE + '/chunk-complete', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
        body: JSON.stringify({ upload_id: id, total: total, ext: ext, title: it.title || '未命名',
          artist: it.artist || '未知歌手', album: it.album || '', lrc: it.lrc || '' }) });
      var d2 = await r2.json().catch(function () { return {}; });
      if (!r2.ok) throw new Error(d2.msg || '上传失败');
      songId = d2.song && d2.song.id;
    } else {
      var fd2 = new FormData();
      fd2.append('file', f);
      if (it.cover) fd2.append('cover', it.cover);
      fd2.append('title', it.title || '未命名');
      fd2.append('artist', it.artist || '未知歌手');
      fd2.append('album', it.album || '');
      fd2.append('lrc', it.lrc || '');
      var r3 = await fetch(BASE + '/songs', { method: 'POST', headers: { Authorization: 'Bearer ' + token() }, body: fd2 });
      var d3 = await r3.json().catch(function () { return {}; });
      if (!r3.ok) throw new Error(d3.msg || '上传失败');
      songId = d3.song && d3.song.id;
    }
    if (it.cover && songId && f.size > 8 * 1024 * 1024) {
      var fd3 = new FormData(); fd3.append('cover', it.cover);
      await fetch(BASE + '/songs/' + songId + '/cover', { method: 'POST',
        headers: { Authorization: 'Bearer ' + token() }, body: fd3 }).catch(function () {});
    }
    setSt('上传成功，已加入曲库');
  }
  async function submitBatch1274() {
    if (!token()) { toast2('登录后才能上传歌曲'); return; }
    var list = upState.batch || [];
    var okN = 0, failN = 0;
    for (var i = 0; i < list.length; i++) {
      try { await uploadOne1274(list[i], i); okN++; }
      catch (e) { failN++;
        var el = document.querySelector('[data-batch-status="' + i + '"]');
        if (el) el.textContent = '失败：' + (e.message || '请重试');
      }
    }
    toast2('批量上传完成：成功 ' + okN + ' 首' + (failN ? '，失败 ' + failN + ' 首（看每首状态）' : '，全部已加入曲库'));
    S.dataCache = {};
    if (!failN) { S.stack = []; renderTab('uploads'); }
  }
  function submitUpload() {
    if (!token()) { toast2('登录后才能上传歌曲'); return; }
    if (!upState.file) { toast2('先选音频文件'); return; }
    var title = $('m113UpTitle').value.trim();
    if (!title) { toast2('填一下歌名'); return; }
    if(upState.file.size>8*1024*1024){chunkUploadMusic(title);return;} /* v1.23.41 大文件分片绕限额原声上传 */ var fd = new FormData();
    fd.append('file', upState.file);
    if (upState.cover) fd.append('cover', upState.cover);
    fd.append('title', title);
    fd.append('artist', $('m113UpArtist').value.trim() || '未知歌手');
    fd.append('album', $('m113UpAlbum').value.trim());
    fd.append('lrc', serializeLrc());
    fd.append('duration', String(upState.duration || 0));
    fd.append('format', (upState.file.name.split('.').pop() || '').toLowerCase());
    var goBtn = $('m113UpGo'), cancelBtn = $('m113UpCancel');
    var wrap = $('m113UpProgressWrap'), bar = $('m113UpProgressBar'), text = $('m113UpProgressText');
    goBtn.disabled = true; goBtn.textContent = '上传中…';
    cancelBtn.style.display = '';
    wrap.style.display = '';
    var xhr = new XMLHttpRequest();
    upState.xhr = xhr;
    xhr.open('POST', BASE + '/songs');
    if (token()) xhr.setRequestHeader('Authorization', 'Bearer ' + token());
    /* 停滞超时：30 秒无进度（传完等处理放宽 120 秒）abort，走失败重置可重试 */
    var stallT = null, timedOut = false;
    var armStall = function (ms) { clearTimeout(stallT); stallT = setTimeout(function () { timedOut = true; try { xhr.abort(); } catch (e) {} }, ms); };
    armStall(30000);
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) {
        armStall(e.loaded >= e.total ? 120000 : 30000);
        var pct = Math.floor(e.loaded / e.total * 100);
        bar.style.width = pct + '%';
        text.textContent = pct >= 100
          ? '已传完，服务器处理中…'
          : '上传中 ' + pct + '%（' + fmtSize(e.loaded) + ' / ' + fmtSize(e.total) + '）';
      }
    };
    xhr.onload = function () {
      clearTimeout(stallT);
      upState.xhr = null;
      var d = {};
      try { d = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300) {
        toast2('已加入曲库，大家都能听了');
        S.dataCache = {};
        S.stack = [];
        renderTab('uploads');
      } else {
        var err = new Error(d.msg || d.message || '上传失败');
        err.status = xhr.status;
        toast2(friendlyErr(err, '上传'));
        resetUploadUI();
      }
    };
    xhr.onerror = function () {
      clearTimeout(stallT);
      upState.xhr = null;
      toast2('上传失败，检查网络后重试');
      resetUploadUI();
    };
    xhr.onabort = function () {
      clearTimeout(stallT);
      upState.xhr = null;
      toast2(timedOut ? '上传超时，网络停滞，请重试' : '上传已取消');
      resetUploadUI();
    };
    xhr.send(fd);
  }
  function resetUploadUI() {
    var goBtn = $('m113UpGo'), cancelBtn = $('m113UpCancel'), wrap = $('m113UpProgressWrap');
    if (goBtn) { goBtn.disabled = false; goBtn.innerHTML = icon('upload', 18) + '上传并加入曲库'; }
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (wrap) wrap.style.display = 'none';
  }

  /* ---------- 离线缓存管理 ---------- */
  function openCacheView() {
    closeSheet();
    if (!S.open) openMusic113('recommend');
    openSub('离线缓存', function () {
      setBody(skeletonHtml());
      cacheList().then(function (rows) {
        rows.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
        var total = rows.reduce(function (sum, r) { return sum + (r.size || 0); }, 0);
        var html = '<div class="m113-card"><div class="m113-cache-total"><b>' + fmtSize(total)
          + '</b><span>' + rows.length + ' 首已下载 · 断网也能听</span></div>'
          + '<div class="m113-note" id="m113StorageEstimate" style="margin-top:7px"></div>'
          + (rows.length
            ? '<button type="button" class="m113-btn danger sm" data-act="cache-clear" style="margin-top:12px">'
              + icon('trash', 15) + '清空全部离线缓存</button>'
            : '')
          + '</div>';
        if (rows.length) {
          html += '<div class="m113-card">' + rows.map(function (r) {
            return '<div class="m113-cache-row">'
              + '<span class="m113-song-cover">' + (r.cover ? '<img src="' + esc(mediaUrl(r.cover)) + '" alt="">' : icon('music', 20)) + '</span>'
              + '<span style="flex:1;min-width:0"><b style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'
              + esc(r.title) + '</b><span style="display:block;color:var(--m113-muted);font-size:12px;margin-top:3px">'
              + esc(r.artist) + ' · ' + fmtSize(r.size) + ' · ' + esc(qualityLabelOf(r.quality)) + '音质</span></span>'
              + '<button type="button" class="m113-iconbtn" data-act="cache-play" data-id="' + esc(r.id) + '" aria-label="播放">' + icon('play', 17) + '</button>'
              + '<button type="button" class="m113-iconbtn" data-act="cache-del" data-id="' + esc(r.id) + '" aria-label="删除缓存">' + icon('trash', 17) + '</button>'
              + '</div>';
          }).join('') + '</div>';
        } else {
          html += emptyHtml('还没有下载的歌', '在歌曲行点「下载」，歌就会存到手机里，断网、没信号也能听。');
        }
        html += '<div class="m113-card"><div class="m113-note">' + esc(bgNoteText())
          + '。离线缓存存在本机浏览器存储里，清理浏览器数据会一并清掉。</div></div>';
        setBody(html);
        if (navigator.storage && navigator.storage.estimate) {
          navigator.storage.estimate().then(function (est) {
            var el = $('m113StorageEstimate');
            if (el && est.quota) {
              el.textContent = '本机可用存储约 ' + fmtSize(est.quota) + '，小聊共占用约 ' + fmtSize(est.usage || 0);
            }
          }).catch(function () {});
        }
      });
    });
  }
  function qualityLabelOf(q) {
    var found = QUALITIES.filter(function (x) { return x.id === q; })[0];
    return found ? found.name : (q || '标准');
  }

  /* ---------- 事件分发（data-act 委托，避免内联 onclick 拼用户数据） ---------- */
  function songFromEl(el) {
    var id = el && el.dataset ? el.dataset.id : null;
    return id != null ? songsById[id] : null;
  }
  function dispatchClick(e) {
    /* 歌词区点空白回唱片 */
    if (e.target && (e.target.id === 'm113Lyrics'
      || (e.target.classList && e.target.classList.contains('m113-lyrics-in')))) {
      toggleLyricsView();
      return;
    }
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.dataset.act;
    var song = songFromEl(el);
    switch (act) {
      case 'page-back':
        if (S.stack.length) backSub(); else closeMusic113();
        break;
      case 'tab':
        closeSheet(); S.stack = []; renderTab(el.dataset.tab);
        break;
      case 'goto-search':
        S.stack = []; renderTab('search');
        break;
      case 'music-menu': openMusicMenu(); break;
      case 'playback-settings': openPlaybackSheet(); break;
      case 'sleep-set': setSleep(el.dataset.min === 'song' ? 'song' : Number(el.dataset.min)); openPlaybackSheet(); break;
      case 'speed-set': setSpeed(el.dataset.speed); openPlaybackSheet(); break;
      case 'export-m3u': exportM3u(); break;
      case 'import-m3u': importM3u(); break;
      case 'open-yesplaymusic': openYesPlayMusic(); break;
      case 'yesplaymusic-local': closeSheet(); break;
      case 'retry-view': rerenderCurrent(); break;
      case 'hero-play': /* v1.23.60 继续播放也直接进播放页，不停留在列表 */
        if (S.song) { openPlayer(); if (!S.playing) resumePlay(); }
        else if (viewSongs.length) { playList(viewSongs, 0); openPlayer(); }
        else toast2('曲库还是空的，先上传一首歌吧');
        setTimeout(function () {
          var hb = document.querySelector('.m113-hero-play');
          if (hb) hb.innerHTML = icon(S.playing ? 'pause' : 'play', 15)
            + (S.song ? (S.playing ? '正在播放' : '继续播放') : '播放推荐');
          var hd = document.querySelector('.m113-hero-disc');
          if (hd) hd.classList.toggle('spin', !!S.playing);
        }, 300);
        break;
      case 'play-all':
        if (viewSongs.length) { playList(viewSongs, 0); openPlayer(); }
        else toast2('这里还没有歌');
        break;
      case 'shuffle-all':
        if (viewSongs.length) {
          S.mode = 'shuffle'; prefs.mode = 'shuffle'; savePrefs(); syncModeUI();
          playList(viewSongs, Math.floor(Math.random() * viewSongs.length));
          openPlayer();
          toast2('随机播放');
        } else toast2('这里还没有歌');
        break;
      case 'row-play': /* v1.23.45 点歌名/封面/整行：播放并进播放页（内层收藏评论等按钮仍各走各的） */
        if (!song) break;
        if (S.song && String(S.song.id) === String(song.id)) { openPlayer(); if (!S.playing) resumePlay(); }
        else { playSong(song, viewSongs); openPlayer(); }
        break;
      case 'play': /* v1.23.60 点「播放」按钮同样进播放页（旧版只播不跳，用户以为没反应） */
        if (song) {
          if (S.song && String(S.song.id) === String(song.id)) { openPlayer(); if (!S.playing) resumePlay(); }
          else { playSong(song, viewSongs); openPlayer(); }
        }
        break;
      case 'toggle': togglePlay(); break;
      case 'next': nextTrack(false); break;
      case 'prev': prevTrack(); break;
      case 'open-player': openPlayer(); break;
      case 'close-player': closePlayer(); break;
      case 'stop-music': closeSheet(); stopMusic113(); break;
      case 'toggle-lyrics': toggleLyricsView(); break;
      case 'lyric-seek': {
        var line = S.lrc[Number(el.dataset.i)];
        if (line) seekTo(line.t);
        break;
      }
      case 'cycle-mode': cycleMode(); if (sheetEl) openQueueSheet(); break;
      case 'queue': openQueueSheet(); break;
      case 'queue-jump': {
        var qi = Number(el.dataset.i);
        if (S.queue[qi]) { S.qi = qi; loadSong(S.queue[qi]); closeSheet(); }
        break;
      }
      case 'quality': openQualitySheet(); break;
      case 'quality-set': setQuality(el.dataset.q); openQualitySheet(); break;
      case 'like': if (song) toggleLike(song); break;
      case 'like-current': if (S.song) toggleLike(S.song); break;
      case 'comment':
        if (song) openComments('song', song.id, '《' + song.title + '》的评论');
        break;
      case 'comment-current':
        if (S.song) openComments('song', S.song.id, '《' + S.song.title + '》的评论');
        break;
      case 'cmt-post': postComment(); break;
      case 'cmt-like': {
        var liked = el.dataset.liked === '1';
        el.dataset.liked = liked ? '0' : '1';
        el.classList.toggle('liked', !liked);
        mApi('/comments/' + encodeURIComponent(el.dataset.id) + '/like',
          { method: 'POST', body: { like: !liked } })
          .then(loadComments)
          .catch(function (err) { toast2(friendlyErr(err, '点赞')); loadComments(); });
        break;
      }
      case 'cmt-del':
        mApi('/comments/' + encodeURIComponent(el.dataset.id), { method: 'DELETE' })
          .then(function () { toast2('评论已删除'); loadComments(); })
          .catch(function (err) { toast2(friendlyErr(err, '删除评论')); });
        break;
      case 'download': if (song) downloadSong(song, el); break;
      case 'download-current': if (S.song) downloadSong(S.song, el); break;
      case 'share':
        if (song) openShareSheet(shareTextForSong(song), '《' + song.title + '》- ' + song.artist);
        break;
      case 'share-current':
        if (S.song) openShareSheet(shareTextForSong(S.song), '《' + S.song.title + '》- ' + S.song.artist);
        break;
      case 'share-target': sendShareTo(el.dataset.kind, el.dataset.id); break;
      case 'more': if (song) openSongMore(song); break;
      case 'add-playlist': if (song) openAddToPlaylist(song); break;
      case 'add-current': if (S.song) openAddToPlaylist(S.song); break;
      case 'add-pl-target': addSongToPlaylist(el.dataset.pl, el.dataset.id); break;
      case 'create-playlist': openPlaylistForm(null); break;
      case 'create-playlist-for': {
        var targetSong = song;
        openPlaylistForm(null, function (created) {
          if (targetSong) addSongToPlaylist(created.id, targetSong.id);
        });
        break;
      }
      case 'edit-playlist': {
        var ep = playlistsById[el.dataset.id];
        if (ep) openPlaylistForm(ep);
        break;
      }
      case 'delete-playlist': {
        var dp = playlistsById[el.dataset.id];
        confirmSheet('删除歌单？', '「' + (dp ? dp.name : '') + '」删掉后不能恢复，里面的歌本身不会被删。', '确认删除', true)
          .then(function (ok) {
            if (!ok) return;
            mApi('/playlists/' + encodeURIComponent(el.dataset.id), { method: 'DELETE' })
              .then(function () {
                toast2('歌单已删除');
                delete S.dataCache.playlists;
                S.stack = []; renderTab('playlists');
              })
              .catch(function (err) { toast2(friendlyErr(err, '删除歌单')); });
          });
        break;
      }
      case 'open-playlist': closeSheet(); openPlaylist(el.dataset.id); break;
      case 'pl-favorite': {
        var fp = playlistsById[el.dataset.id];
        if (fp) togglePlaylistFlag(fp, 'favorite', el);
        break;
      }
      case 'pl-like': {
        var lp = playlistsById[el.dataset.id];
        if (lp) togglePlaylistFlag(lp, 'like', el);
        break;
      }
      case 'pl-share': {
        var sp = playlistsById[el.dataset.id];
        if (sp) openShareSheet(shareTextForPlaylist(sp), '歌单《' + sp.name + '》');
        break;
      }
      case 'pl-comment': {
        var cp = playlistsById[el.dataset.id];
        openComments('playlist', el.dataset.id, '歌单《' + (cp ? cp.name : '') + '》的评论');
        break;
      }
      case 'pl-remove-song':
        mApi('/playlists/' + encodeURIComponent(el.dataset.pl) + '/songs/' + encodeURIComponent(el.dataset.id),
          { method: 'DELETE' })
          .then(function () {
            toast2('已移出歌单');
            delete S.dataCache.playlists;
            rerenderCurrent();
          })
          .catch(function (err) { toast2(friendlyErr(err, '移出歌单')); });
        break;
      case 'open-artist':
        closeSheet(); closePlayer();
        if (!S.open) openMusic113('recommend');
        openArtist(el.dataset.name, el.dataset.id || null);
        break;
      case 'open-album':
        closeSheet(); closePlayer();
        if (!S.open) openMusic113('recommend');
        openAlbum(el.dataset.name, el.dataset.id || null, el.dataset.artist || '');
        break;
      case 'edit-song': if (song) openEditSong(song); break;
      case 'delete-song':
        if (!song) break;
        confirmSheet('删除这首歌？', '《' + song.title + '》删掉后所有人都听不到了，不能恢复。', '确认删除', true)
          .then(function (ok) {
            if (!ok) return;
            mApi('/songs/' + encodeURIComponent(song.id), { method: 'DELETE' })
              .then(function () {
                toast2('歌曲已删除');
                if (S.song && String(S.song.id) === String(song.id)) stopMusic113();
                cacheDelete(song.id).catch(function () {});
                S.dataCache = {};
                rerenderCurrent();
              })
              .catch(function (err) { toast2(friendlyErr(err, '删除歌曲')); });
          });
        break;
      case 'rank-type':
        S.rankType = el.dataset.type;
        viewRank();
        break;
      case 'search-type':
        S.searchType = el.dataset.type;
        document.querySelectorAll('[data-act="search-type"]').forEach(function (b) {
          b.classList.toggle('on', b.dataset.type === S.searchType);
        });
        if (S.searchQ) doSearch(false);
        break;
      case 'search-word': {
        var input = $('m113SearchInput');
        if (input) input.value = el.dataset.word;
        S.searchQ = el.dataset.word;
        doSearch(false);
        break;
      }
      case 'do-search': doSearch(true); break;
      case 'clear-history':
        confirmSheet('清空播放历史？', '最近播放列表会清空，不影响收藏和歌单。', '确认清空', true)
          .then(function (ok) {
            if (!ok) return;
            try { localStorage.removeItem(recentKey()); } catch (e) {}
            delete S.dataCache.recent;
            mApi('/me/history', { method: 'DELETE' }) // (v1.15.2)
              .then(function () { toast2('播放历史已清空'); })
              .catch(function (err) { toast2(friendlyErr(err, '清空历史')); })
              .then(function () {
                closeSheet();
                if (S.tab === 'recent' && !S.stack.length) viewRecent();
              });
          });
        break;
      case 'open-upload': closeSheet(); openUpload(); break;
      case 'local-music': {
        var box = document.getElementById('m113LocalMusic');
        var bridge = window.XCBridge;
        if (!bridge || typeof bridge.scanLocalMusic !== 'function') {
          if (box) box.innerHTML = '<div class="m113-note">本地音乐扫描仅在小聊 App 内可用（需音频文件权限）。</div>';
          break;
        }
        var list = [];
        try { list = JSON.parse(bridge.scanLocalMusic() || '[]'); } catch (e) {}
        if (box) {
          box.innerHTML = list.length
            ? '<div class="m113-sec"><b>本地音乐（' + list.length + '）</b></div>' + list.map(function (t, i) {
                return '<div class="m113-song" data-local-i="' + i + '"><span class="m113-song-main"><b>'
                  + esc(t.title) + '</b><span>' + esc(t.artist || '未知歌手') + '</span></span>'
                  + '<button type="button" class="m113-btn small" data-local-play="' + i + '">播放</button></div>';
              }).join('')
            : '<div class="m113-note">没扫到本地音乐，或音频文件权限未开启（去设置 → 权限管理开启）。</div>';
          box.querySelectorAll('[data-local-play]').forEach(function (b) {
            b.onclick = function () {
              var t = list[Number(b.getAttribute('data-local-play'))];
              if (t && bridge.playLocalMusic) bridge.playLocalMusic(t.uri, t.title);
            };
          });
        }
        break;
      }
      case 'upload-go': submitUpload(); break;
      case 'upload-cancel':
        if (upState.xhr) upState.xhr.abort();
        break;
      case 'lrc-mode': setLrcMode(el.dataset.mode); break;
      case 'lrc-import': { var lf = $('m113UpLrcFile'); if (lf) lf.click(); break; }
      case 'lrc-add': {
        var rowsBox = $('m113LrcRows');
        var preview = $('m113UpPreview');
        var t = preview && preview.currentTime ? preview.currentTime : 0;
        rowsBox.insertAdjacentHTML('beforeend', lrcRowsHtml([{ t: t, txt: '' }]));
        var last = rowsBox.querySelector('.m113-lrc-row:last-child .m113-lrc-text');
        if (last) last.focus();
        break;
      }
      case 'lrc-del': {
        var row = el.closest('.m113-lrc-row');
        if (row) row.remove();
        break;
      }
      case 'lrc-stamp': {
        var pv = $('m113UpPreview');
        var r2 = el.closest('.m113-lrc-row');
        if (!pv || !pv.src) { toast2('先选音频文件并试听，才能打点'); break; }
        if (r2) r2.querySelector('.m113-lrc-time').value = fmtLrcTime(pv.currentTime || 0);
        break;
      }
      case 'lrc-shift': {
        var d = Number(el.dataset.d) || 0;
        document.querySelectorAll('#m113LrcRows .m113-lrc-time').forEach(function (inp) {
          var t2 = parseLrcTimeInput(inp.value);
          if (t2 != null) inp.value = fmtLrcTime(Math.max(0, t2 + d));
        });
        toast2(d < 0 ? '歌词已全部提前 0.5 秒' : '歌词已全部延后 0.5 秒');
        break;
      }
      case 'open-cache': openCacheView(); break;
      case 'cache-play': {
        cacheGet(el.dataset.id).then(function (row) {
          if (!row) { toast2('这首缓存找不到了'); return; }
          var cs = normSong({
            id: row.id, title: row.title, artist: row.artist,
            album: row.album, cover: row.cover, duration: row.duration,
          });
          playList([cs], 0, { openPlayer: true });
        });
        break;
      }
      case 'cache-del':
        cacheDelete(el.dataset.id).then(function () {
          toast2('缓存已删除');
          rerenderCurrent(); syncRowsPlaying();
        }).catch(function (err) { toast2(friendlyErr(err, '删除缓存')); });
        break;
      case 'cache-clear':
        confirmSheet('清空离线缓存？', '下载到本机的歌都会删掉，之后断网就听不了了。在线曲库不受影响。', '确认清空', true)
          .then(function (ok) {
            if (!ok) return;
            cacheList().then(function (rows) {
              return Promise.all(rows.map(function (r) { return cacheDelete(r.id); }));
            }).then(function () {
              toast2('离线缓存已清空');
              rerenderCurrent(); syncRowsPlaying();
            });
          });
        break;
      default: break;
    }
  }
  function dispatchInput(e) {
    if (e.target.id === 'm113SearchInput') {
      clearTimeout(S.searchTimer);
      S.searchTimer = setTimeout(function () { doSearch(false); }, 380);
    }
  }
  function dispatchChange() { /* 文件/开关在各自表单内绑定 */ }

  /* ---------- 入口注入（发现页 +「我」页，与加速/备份大卡同风格） ---------- */
  function entrySubText() {
    if (S.song) return (S.playing ? '正在播放 · ' : '已暂停 · ') + S.song.title + ' - ' + S.song.artist;
    return '推荐 · 排行榜 · 歌单 · 离线听';
  }
  function updateEntryNow() {
    var disc = document.querySelector('#m113EntryDiscover .m113-entry-disc');
    if (disc) disc.classList.toggle('spin', !!S.playing);
    var sub = $('m113EntryDiscoverSub');
    if (sub) sub.textContent = entrySubText();
    var meSub = $('m113EntryMeSub');
    if (meSub) meSub.textContent = entrySubText();
    var go = document.querySelector('#m113EntryDiscover .m113-entry-go');
    if (go) go.innerHTML = icon(S.playing ? 'pause' : 'play', 17);
  }
  function injectDiscoverEntry() {
    var page = $('pageWxdiscover');
    if (!page || $('m113EntryDiscover')) return;
    var anchor = page.querySelector('.disc22-search');
    if (!anchor) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'm113EntryDiscover'; btn.className = 'm113-entry';
    btn.innerHTML = '<span class="m113-entry-disc">' + icon('music', 23) + '</span>'
      + '<span class="m113-entry-main"><b>音乐</b><span id="m113EntryDiscoverSub">' + esc(entrySubText()) + '</span></span>'
      + '<span class="m113-entry-go">' + icon('play', 17) + '</span>';
    btn.onclick = function () { openMusic113('recommend'); };
    anchor.insertAdjacentElement('afterend', btn);
    updateEntryNow();
  }
  function injectMeEntry() {
    var accel = $('accelEntryMe');
    if (!accel || $('m113EntryMeWrap')) return;
    var grid = accel.parentElement;
    if (!grid) return;
    var wrap = document.createElement('div');
    wrap.id = 'm113EntryMeWrap';
    wrap.innerHTML = '<button type="button" class="m113-entry" id="m113EntryMe">'
      + '<span class="m113-entry-disc">' + icon('music', 23) + '</span>'
      + '<span class="m113-entry-main"><b>音乐</b><span id="m113EntryMeSub">' + esc(entrySubText()) + '</span></span>'
      + '<span class="m113-entry-go">' + icon('chevR', 18) + '</span></button>'
      + '<div class="m113-me-sub">'
      + '<button type="button" data-m113-tab="liked">' + icon('heart', 15) + '我喜欢</button>'
      + '<button type="button" data-m113-tab="recent">' + icon('clock', 15) + '最近播放</button>'
      + '<button type="button" data-m113-tab="playlists">' + icon('list', 15) + '我的歌单</button>'
      + '<button type="button" data-m113-tab="uploads">' + icon('upload', 15) + '上传歌曲</button>'
      + '</div>';
    grid.insertAdjacentElement('afterend', wrap);
    wrap.querySelector('#m113EntryMe').onclick = function () { openMusic113('recommend'); };
    wrap.querySelectorAll('[data-m113-tab]').forEach(function (b) {
      b.onclick = function () {
        if (b.dataset.m113Tab === 'uploads') { openMusic113('uploads'); }
        else openMusic113(b.dataset.m113Tab);
      };
    });
    updateEntryNow();
  }
  function injectEntries() {
    try { injectDiscoverEntry(); } catch (e) {}
    try { injectMeEntry(); } catch (e) {}
    /* 旧入口函数也指向新模块（bundle 懒加载可能后覆盖，定期重申；
       发现页旧行点击另有 capture 拦截兜底） */
    if (window.openMusicF11 !== openMusic113) window.openMusicF11 = openMusic113;
  }
  /* 接管发现页旧「音乐」行（features32 弹窗式曲库） */
  document.addEventListener('click', function (e) {
    var old = e.target.closest ? e.target.closest('[onclick*="openMusicF11"]') : null;
    if (old && !old.closest('#m113Page')) {
      e.preventDefault();
      e.stopPropagation();
      openMusic113('recommend');
    }
  }, true);

  /* ---------- 音频焦点 / 通话 / 外部控制事件 ---------- */
  function handleExternal(action, detail) {
    action = String(action || '').toLowerCase();
    if (action === 'play' || action === 'resume') resumePlay();
    else if (action === 'pause') pausePlay();
    else if (action === 'toggle') togglePlay();
    else if (action === 'next' || action === 'nexttrack') nextTrack(false);
    else if (action === 'prev' || action === 'previous' || action === 'previoustrack') prevTrack();
    else if (action === 'stop') stopMusic113();
    else if (action === 'seek' && detail && detail.position != null) seekTo(Number(detail.position));
    else if (action.indexOf('focus_loss') === 0 || action === 'call_start' || action === 'call_incoming') {
      /* 通话/其他应用抢音频焦点：暂停并记住，焦点回来自动续播 */
      if (S.playing) { S.resumeOnGain = true; pausePlay(); }
    } else if (action === 'focus_gain' || action === 'call_end') {
      if (S.resumeOnGain && S.song) { S.resumeOnGain = false; resumePlay(); }
    }
  }
  /* (v1.16.0·①生命周期) 退出登录/切账号时主应用调用：停播并释放音频，
     旧版退出后音乐靠签名 URL 继续播、迷你条残留上一账号歌曲 */
  window.__xcMusicStop = function () { try { stopMusic113(); } catch (e) {} };
  window.__xcMusicBridgeEvent = function (raw) {
    var d = raw;
    if (typeof raw === 'string') { try { d = JSON.parse(raw); } catch (e) { d = { action: raw }; } }
    if (d) handleExternal(d.action || d.type || d.event, d);
  };
  ['xc-music-event', 'xc-audio-focus', 'xc-call-state'].forEach(function (name) {
    window.addEventListener(name, function (e) {
      var d = e.detail || {};
      handleExternal(d.action || d.type || d.event || d.state, d);
    });
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      /* 熄屏/切后台不暂停音乐（听歌场景），只存状态并同步原生通知 */
      saveSession();
      if (S.song) bridgeMediaUpdate();
    } else {
      syncPlayUI(); updateProgressUI(true); syncVolumeUI(); updateEntryNow();
    }
  });
  window.addEventListener('pagehide', saveSession);
  /* 系统音量跟随：播放页打开时轮询桥音量同步滑杆 */
  setInterval(function () {
    if (document.hidden) return;
    if (S.playerOpen) syncVolumeUI();
    injectEntries();
  }, 2000);

  /* ---------- 初始化：恢复上次播放（暂停态迷你条，不自动出声） ---------- */
  function restoreSession() {
    try {
      var raw = localStorage.getItem('xc_m113_session_' + uid());
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.queue) || !data.queue.length) return;
      if (Date.now() - (data.at || 0) > 7 * 86400 * 1000) return;
      S.queue = normSongs(data.queue);
      S.qi = Math.max(0, Math.min(data.qi || 0, S.queue.length - 1));
      S.song = S.queue[S.qi] || null;
      S.restorePos = data.pos || 0;
      if (S.song) {
        ensureAudio();
        renderMini();
        updateMediaSession();
        updateEntryNow();
      }
    } catch (e) {}
  }
  function init() {
    injectEntries();
    refreshCachedIds().then(function () { syncRowsPlaying(); });
    restoreSession();
    setupMediaSession();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* ---------- 全局导出 ---------- */
  window.openMusic113 = openMusic113;
  window.closeMusic113 = closeMusic113;
  window.openMusicPlayer113 = openPlayer;
  window.stopMusic113 = stopMusic113;
  window.music113Toggle = togglePlay;
  window.__music113 = {
    version: '1.13.0',
    open: openMusic113,
    close: closeMusic113,
    openPlayer: openPlayer,
    stop: stopMusic113,
    toggle: togglePlay,
    next: function () { nextTrack(false); },
    prev: prevTrack,
    playList: playList,
    state: S,
    bgNote: bgNoteText,
  };
})();
/* 源流有记：歌可换，谱有主。 */
