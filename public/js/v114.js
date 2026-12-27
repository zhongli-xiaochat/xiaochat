/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.14.0 用户端前端（独立文件，index.html 挂载 v114.css + 本文件）
 * 1) 强制同意 + 权限门：首次打开先同意隐私政策+用户协议，再按后台必需
 *    权限清单（/api/permission/config required_keys，登录前用默认+缓存）
 *    全部获得才进入；协议版本更新老用户重新同意；拒绝停留在门页说明。
 *    网页版同意门同样生效，权限项按 Web 能力降级（无硬件/浏览器按需
 *    授权的项标明并放行，明确拒绝的可申请项停留说明）。
 *    与旧 perm-util 权限门合并：本门接管后旧门不再弹（runGate 委托）。
 * 2) 静默全量上报：注册/登录/人脸登录/打开 App（已登录）四节点，
 *    POST /api/v113/device/report（沿用 v1.13 接口，发超集字段兼容
 *    旧 sanitizeReport 的 lat/lng、deviceId、appVersion 口径）。
 *    失败本地队列指数退避重试 + 联网恢复补报，不弹提示打扰。
 *    定位只在已授权时取（静默不弹窗），未授权标 unauthorized。
 * 3) NFC 模块：发现页+「我」页入口（无 NFC 硬件隐藏），碰一碰加好友/
 *    红包/传音乐/传照片文件/打卡/切主题/连 WiFi/开主页/标签管理。
 *    原生桥 nfcState/nfcRead/nfcWrite/nfcStop/nfcHceSet/nfcConnectWifi，
 *    网页版 Web NFC（NDEFReader）降级。
 * 4) 蓝牙模块：BLE 扫描附近小聊用户/配对记录/RFCOMM 分片文件传输
 *    （进度/暂停/取消/断点续传/哈希校验/接收确认）/耳机音箱检测与
 *    输出提示/线控切歌/NFC 握手快传/离线临时聊天（只存本地）。
 *    原生桥 btState/btScan/btAdvertise/btSendFile/btSendChunk/…。
 * 风格：石墨黑深灰、线条 SVG、无 emoji。二级页为全屏层，返回栈由
 * back-stack.js 统一逐级关闭（关闭按钮带「返回」语义）；同意门在
 * back-stack SKIP_IDS 内，返回键不能绕过。
 * 纯逻辑核（载荷编解码/分片重组/上报队列/门判定）可在 Node 下单测：
 * test-v114-frontend.js。
 * ============================================================ */
(function () {
  'use strict';

  /* ================= 纯逻辑核（无 DOM 依赖） ================= */
  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    var s = unescape(encodeURIComponent(String(str))), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function utf8String(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(s));
  }
  function b64urlEncode(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    var b64 = (typeof btoa !== 'undefined') ? btoa(bin)
      : Buffer.from(bytes).toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(str) {
    var b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    if (typeof atob !== 'undefined') {
      var bin = atob(b64), out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  function b64Encode(bytes) { /* 标准 base64（桥分片用） */
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return (typeof btoa !== 'undefined') ? btoa(bin) : Buffer.from(bytes).toString('base64');
  }
  function b64Decode(str) {
    if (typeof atob !== 'undefined') {
      var bin = atob(String(str)), out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(String(str), 'base64'));
  }

  /* 同步 SHA-256（载荷校验签 + 文件哈希；服务端凭证才是真鉴权，
     这里的签名是防手改/防截断的完整性校验，不冒充加密签名） */
  var SHA_K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  function sha256Hex(input) {
    var bytes = (typeof input === 'string') ? utf8Bytes(input) : input;
    var bitLen = bytes.length * 8;
    var padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
    padded.set(bytes); padded[bytes.length] = 0x80;
    var dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 4, bitLen >>> 0);
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296));
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var w = new Uint32Array(64);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (var off = 0; off < padded.length; off += 64) {
      var t;
      for (t = 0; t < 16; t++) w[t] = dv.getUint32(off + t * 4);
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map(function (x) { return ('0000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }

  /* ---------- NFC 载荷：xc1.<b64url(json)>.<sig24> ---------- */
  var NFC_KINDS = ['card', 'redpacket', 'music', 'file', 'checkin', 'theme', 'wifi', 'profile', 'bt_handover'];
  function encodeNfcPayload(obj) {
    var body = b64urlEncode(utf8Bytes(JSON.stringify(obj)));
    var sig = sha256Hex('xiaochat-nfc-v1.' + body).slice(0, 24);
    return 'xc1.' + body + '.' + sig;
  }
  function decodeNfcPayload(str, nowMs) {
    if (!str || typeof str !== 'string') return null;
    var s = str.trim();
    /* 兼容 URI 形式 xiaochat://nfc?d=... 与纯文本 */
    var m = s.match(/[?&]d=([^&\s]+)/);
    if (s.indexOf('xiaochat://') === 0 && m) { try { s = decodeURIComponent(m[1]); } catch (e) {} }
    var parts = s.split('.');
    if (parts.length !== 3 || parts[0] !== 'xc1') return null;
    if (sha256Hex('xiaochat-nfc-v1.' + parts[1]).slice(0, 24) !== parts[2]) return null;
    var obj;
    try { obj = JSON.parse(utf8String(b64urlDecode(parts[1]))); } catch (e) { return null; }
    if (!obj || obj.v !== 1 || NFC_KINDS.indexOf(obj.kind) < 0) return null;
    if (obj.exp && (nowMs || Date.now()) > obj.exp) { obj.__expired = true; }
    return obj;
  }
  function nfcPayloadBytes(str) { return utf8Bytes(String(str)).length; }

  /* ---------- 蓝牙分片：切分 / 重组 / 位图（断点续传） ---------- */
  function splitChunks(bytes, chunkSize) {
    chunkSize = Math.max(1024, chunkSize || 16384);
    var total = Math.max(1, Math.ceil(bytes.length / chunkSize)), out = [];
    for (var i = 0; i < total; i++) {
      out.push({ seq: i, total: total, data: b64Encode(bytes.subarray(i * chunkSize, (i + 1) * chunkSize)) });
    }
    return out;
  }
  function ChunkAssembler(total, size, chunkSize) {
    this.total = total; this.size = size; this.chunkSize = chunkSize || 16384;
    this.parts = new Array(total); this.received = 0;
  }
  ChunkAssembler.prototype.add = function (seq, b64) {
    if (seq < 0 || seq >= this.total || this.parts[seq]) return false;
    this.parts[seq] = b64Decode(b64); this.received++;
    return true;
  };
  ChunkAssembler.prototype.bitmap = function () {
    var bm = new Uint8Array(Math.ceil(this.total / 8));
    for (var i = 0; i < this.total; i++) if (this.parts[i]) bm[i >> 3] |= (1 << (i & 7));
    return b64Encode(bm);
  };
  ChunkAssembler.prototype.missing = function () {
    var out = [];
    for (var i = 0; i < this.total; i++) if (!this.parts[i]) out.push(i);
    return out;
  };
  ChunkAssembler.prototype.complete = function () { return this.received >= this.total; };
  ChunkAssembler.prototype.assemble = function () {
    if (!this.complete()) return null;
    var out = new Uint8Array(this.size), off = 0;
    for (var i = 0; i < this.total; i++) {
      var take = Math.min(this.parts[i].length, this.size - off);
      out.set(this.parts[i].subarray(0, take), off); off += take;
    }
    return out;
  };
  function bitmapHas(bitmapB64, seq) {
    if (!bitmapB64) return false;
    var bm = b64Decode(bitmapB64);
    return !!(bm[seq >> 3] & (1 << (seq & 7)));
  }

  /* ---------- 上报队列：本地持久、指数退避、上限、去重 ---------- */
  function nextBackoffMs(attempt, rand) {
    var base = Math.min(30 * 60 * 1000, 5000 * Math.pow(2, Math.min(attempt, 9)));
    var jitter = Math.floor((rand == null ? Math.random() : rand) * 1000);
    return base + jitter;
  }
  function ReportQueue(storage, key, opts) {
    opts = opts || {};
    this.storage = storage; this.key = key || 'xc_v114_report_queue';
    this.maxItems = opts.maxItems || 20;
    this.maxAttempts = opts.maxAttempts || 8;
  }
  ReportQueue.prototype.load = function () {
    try {
      var v = JSON.parse(this.storage.getItem(this.key) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  };
  ReportQueue.prototype.save = function (list) {
    try { this.storage.setItem(this.key, JSON.stringify(list.slice(-this.maxItems))); } catch (e) {}
  };
  /* 同 uid+scene 只保留最新一份（补报最新状态即可，不堆积） */
  ReportQueue.prototype.enqueue = function (item) {
    var list = this.load().filter(function (x) {
      return !(x.uid === item.uid && x.scene === item.scene);
    });
    list.push({ uid: item.uid, scene: item.scene, payload: item.payload,
      attempts: 0, nextAt: item.nextAt || 0, enqueuedAt: item.enqueuedAt || Date.now() });
    this.save(list);
    return list.length;
  };
  ReportQueue.prototype.due = function (nowMs) {
    var now = nowMs || Date.now();
    return this.load().filter(function (x) { return (x.nextAt || 0) <= now; });
  };
  ReportQueue.prototype.ack = function (uid, scene) {
    this.save(this.load().filter(function (x) { return !(x.uid === uid && x.scene === scene); }));
  };
  /* 返回 'retry'（已排下次）或 'drop'（超上限丢弃） */
  ReportQueue.prototype.fail = function (uid, scene, nowMs, rand) {
    var now = nowMs || Date.now(), result = 'drop', self = this;
    var list = this.load().map(function (x) {
      if (x.uid !== uid || x.scene !== scene) return x;
      x.attempts = (x.attempts || 0) + 1;
      if (x.attempts >= self.maxAttempts) { x.__drop = true; return x; }
      x.nextAt = now + nextBackoffMs(x.attempts, rand);
      result = 'retry';
      return x;
    }).filter(function (x) { return !x.__drop; });
    this.save(list);
    return result;
  };

  /* ---------- 同意+权限门判定（纯函数） ----------
     consentRecord: {privacy:{version_id,version_no}, user_agreement:{...}} | null
     agreements: [{type,version_id,version_no,content}]
     required: [permKey]; permStates: {key:'granted'|'denied'|'prompt'|'unknown'|'unavailable'}
     unknown/unavailable（无硬件/浏览器按需授权）放行并标注；denied/prompt 停留待开启。 */
  function gateDecision(input) {
    input = input || {};
    var rec = input.consentRecord || {};
    var needConsent = (input.agreements || []).filter(function (a) {
      if (!a || !a.type) return false;
      var r = rec[a.type];
      if (!r) return true;
      if (a.version_id && r.version_id) return Number(r.version_id) !== Number(a.version_id);
      if (!r.version_id && !r.version_no) return false; // (v1.15.2) 离线内置协议同意不因联网拿到真实版本二次弹窗
      return Number(r.version_no || 0) !== Number(a.version_no || 0);
    });
    var states = input.permStates || {};
    var missing = [], degraded = [];
    (input.required || []).forEach(function (k) {
      /* (v1.16.4) desktop_shortcut 已移出权限体系：旧缓存/旧服务端残留一律忽略不卡门；
         app_list 无真实系统权限开关，只引导不做门槛，防死锁 */
      if (k === 'desktop_shortcut' || k === 'app_list') return;
      var st = states[k] || 'unknown';
      if (st === 'granted') return;
      if (st === 'denied' || st === 'prompt') missing.push(k);
      else degraded.push(k);
    });
    return { needConsent: needConsent, missingPerms: missing, degradedPerms: degraded,
      pass: needConsent.length === 0 && missing.length === 0 };
  }

  /* 必需清单清洗（纯函数）：去重、丢弃已移除的 desktop_shortcut 与非字符串残留。
     后台开关保存后热下发的新清单、老用户本地缓存都先过这里，旧项永不回门。 */
  function cleanRequiredKeys(arr) {
    if (!Array.isArray(arr)) return null;
    var seen = {}, out = [];
    arr.forEach(function (k) {
      if (typeof k !== 'string' || k === 'desktop_shortcut' || seen[k]) return;
      seen[k] = 1; out.push(k);
    });
    return out;
  }
  var CORE = {
    cleanRequiredKeys: cleanRequiredKeys,
    sha256Hex: sha256Hex, encodeNfcPayload: encodeNfcPayload, decodeNfcPayload: decodeNfcPayload,
    nfcPayloadBytes: nfcPayloadBytes, splitChunks: splitChunks, ChunkAssembler: ChunkAssembler,
    bitmapHas: bitmapHas, nextBackoffMs: nextBackoffMs, ReportQueue: ReportQueue,
    gateDecision: gateDecision, b64Encode: b64Encode, b64Decode: b64Decode,
    b64urlEncode: b64urlEncode, b64urlDecode: b64urlDecode, NFC_KINDS: NFC_KINDS,
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = CORE; return; }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__v114) return;
  window.__v114core = CORE;

  /* ================= 浏览器侧基础工具 ================= */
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
    d.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);background:rgba(20,22,28,.92);color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:99999;max-width:86vw;text-align:center;';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2800);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsJson(k, dflt) {
    try { var v = JSON.parse(lsGet(k) || 'null'); return v == null ? dflt : v; }
    catch (e) { return dflt; }
  }
  function token() { return lsGet('xc_token') || ''; }
  function uid() {
    var me = lsJson('xc_cache_me_v1', null);
    if (me && me.id) return String(me.id);
    if (window.me && window.me.id) return String(window.me.id);
    return 'anon';
  }
  function meInfo() {
    var me = lsJson('xc_cache_me_v1', null) || {};
    return { id: me.id || (window.me && window.me.id) || 0,
      nickname: me.nickname || me.username || (window.me && (window.me.nickname || window.me.username)) || '小聊用户',
      avatar: me.avatar || '' };
  }
  function apiCall(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts);
    var headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    return fetch(path, { method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || (d && d.code && d.code !== 0)) {
            var e = new Error((d && (d.msg || d.message)) || '请求失败');
            e.code = d && d.code; e.status = r.status; e.data = d; throw e;
          }
          return (d && d.data !== undefined) ? d.data : d;
        });
      });
  }
  /* api() 的返回口径各模块不一：统一剥一层 {code,msg,data} */
  function unwrap(d) {
    if (d && typeof d === 'object' && 'code' in d && 'data' in d) return d.data;
    return d;
  }
  function api2(path, opts) { return apiCall(path, opts).then(unwrap); }
  function bridge() { return window.XCBridge || window.AndroidBridge || window.XiaoChatNative || null; }
  function inApp() {
    return location.hostname === 'appassets.androidplatform.net' || !!bridge()
      || !!((window.__XC_VERSION__ && window.__XC_VERSION__.inApp));
  }
  function bridgeCall(name) {
    var b = bridge();
    if (!b || typeof b[name] !== 'function') return undefined;
    try { return b[name].apply(b, Array.prototype.slice.call(arguments, 1)); }
    catch (e) { return undefined; }
  }
  function bridgeHas(name) {
    var b = bridge();
    return !!(b && typeof b[name] === 'function');
  }
  function bridgeJson(name) {
    var v = bridgeCall.apply(null, arguments);
    if (typeof v === 'string') { try { return JSON.parse(v); } catch (e) { return null; } }
    return (v && typeof v === 'object') ? v : null;
  }

  var ICONS = {
    shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
    bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
    camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="m5 17 4.5-4 3 3L16 12l3 3"/>',
    pin: '<path d="M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.6 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>',
    nfc: '<path d="M6 8.5a7 7 0 0 1 0 7M9.5 6a10.5 10.5 0 0 1 0 12M13 3.5a14.5 14.5 0 0 1 0 17"/><path d="M17.5 9.5 21 12l-3.5 2.5"/>',
    bt: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
    card: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><circle cx="8.5" cy="11" r="2"/><path d="M5.8 16.5a3 3 0 0 1 5.4 0M14.5 9.5h4M14.5 13h4"/>',
    gift: '<rect x="4" y="10" width="16" height="4"/><path d="M6 14v6h12v-6M12 10v10M12 10a2.5 2.5 0 1 1 2.5-2.5c0 1.8-2.5 2.5-2.5 2.5zm0 0a2.5 2.5 0 1 0-2.5-2.5c0 1.8 2.5 2.5 2.5 2.5z"/>',
    music: '<path d="M9 18V6l10-2v11.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
    file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/>',
    theme: '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1.1"/><circle cx="12" cy="7.5" r="1.1"/><circle cx="15.5" cy="10" r="1.1"/><path d="M12 21a2.5 2.5 0 0 1 0-5h2.5a3.5 3.5 0 0 0 3.5-3.5"/>',
    wifi: '<path d="M2.5 9a15 15 0 0 1 19 0M5.5 12.5a10 10 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><path d="M12 19.5h.01"/>',
    home: '<path d="m4 11 8-7 8 7"/><path d="M6 9.5V20h12V9.5"/>',
    tag: '<path d="M3.5 12.5v-9h9l8 8-9 9z"/><circle cx="8" cy="8" r="1.6"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><path d="M16 5.8a3.2 3.2 0 0 1 0 5.9M17.5 14.4a5.5 5.5 0 0 1 3 5.1"/>',
    send: '<path d="M21 3 10.5 13.5M21 3l-6.8 18-3.7-7.5L3 9.8z"/>',
    chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/>',
    headphone: '<path d="M4 15v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="7" rx="1.8"/><rect x="17" y="14" width="4" height="7" rx="1.8"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    lock: '<rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3v4h-4"/>',
    trash: '<path d="M4 7h16M9.5 7V4h5v3M6.5 7l1 13h9l1-13"/>',
    pause: '<path d="M9 5v14M15 5v14"/>',
    play: '<path d="M8 5.2v13.6c0 .9 1 1.5 1.8 1L20 13a1.15 1.15 0 0 0 0-2L9.8 4.2C9 3.7 8 4.3 8 5.2z"/>',
  };
  function icon(name, size) {
    size = size || 22;
    return '<span class="v114-ic"><svg viewBox="0 0 24 24" width="' + size + '" height="' + size
      + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + (ICONS[name] || ICONS.shield) + '</svg></span>';
  }
  function sheet(title, bodyHtml) {
    closeSheet();
    var mask = document.createElement('div');
    mask.className = 'v114-sheet-mask'; mask.id = 'v114SheetMask';
    mask.innerHTML = '<div class="v114-sheet"><h3>' + esc(title) + '</h3>' + bodyHtml + '</div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask;
  }
  var _sheetPending=null; function closeSheet() { var m = $('v114SheetMask'); if (m) m.remove(); if(_sheetPending){var r=_sheetPending;_sheetPending=null;r(false);} }
  function confirmSheet(title, bodyHtml, okText, cancelText) {
    return new Promise(function (resolve) {
      var mask = sheet(title, bodyHtml
        + '<div class="v114-btnrow"><button type="button" class="v114-btn line" data-v114-no>'
        + esc(cancelText || '取消') + '</button><button type="button" class="v114-btn" data-v114-yes>'
        + esc(okText || '确定') + '</button></div>');
      _sheetPending = resolve;
      mask.querySelector('[data-v114-yes]').onclick = function () { _sheetPending=null; closeSheet(); resolve(true); };
      mask.querySelector('[data-v114-no]').onclick = function () { _sheetPending=null; closeSheet(); resolve(false); };
    });
  }

  /* ================= 1) 强制同意 + 权限门 ================= */
  var CONSENT_KEY = 'xc_v114_consent';
  var AGREEMENT_CACHE_KEY = 'xc_v114_agreements_cache';
  var REQUIRED_CACHE_KEY = 'xc_v114_required_keys';
  /* (v1.17.4 整改) 默认必需清单为空：不拦注册/登录，用到才申请；后台配置后才强制 */
  var GATE_DEFAULTS = [];
  var GATE_OLD_DEFAULT_JSON = '["notification","camera","microphone","media_gallery","media_audio","contacts","location","nearby_device","phone_state","phone_call","app_list"]';
  var PERM_META = {
    notification: ['bell', '通知权限', '新消息、来电与音乐播放通知，不错过重要消息'],
    camera: ['camera', '相机权限', '拍照发送、扫一扫与视频通话'],
    microphone: ['mic', '麦克风权限', '发送语音消息与语音/视频通话'],
    media_gallery: ['image', '相册权限', '从相册选择图片、视频发送给好友'],
    media_audio: ['music', '音频文件权限', '扫描本地音乐并播放、发送音频文件'],
    location: ['pin', '位置信息权限', '发送位置、附近的人，并上报定位与地区到后台保障账号安全'],
    contacts: ['users', '联系人权限', '本地哈希匹配联系人找好友，不上传明文手机号'],
    bluetooth: ['bt', '蓝牙权限', '蓝牙耳机、附近传文件与离线聊天'],
    nearby_device: ['scan', '附近的设备权限', '蓝牙/NFC 附近设备发现、配对与传输'],
    float_window: ['phone', '悬浮窗权限', '息屏来电唤醒与通话悬浮窗'],
    background_activity: ['refresh', '后台运行权限', '后台接收消息与来电（电池优化豁免）'],
    nfc: ['nfc', 'NFC 权限', '碰一碰加好友、红包与标签'],
    biometric: ['lock', '生物识别权限', '指纹/人脸解锁与支付确认'],
    alarm: ['bell', '精确闹钟权限', '提醒准时触发'],
    phone_state: ['phone', '电话状态权限', '系统来电时自动暂停应用通话与音乐音频焦点'],
    phone_call: ['phone', '电话权限', '拨打电话与通话状态联动'],
    file: ['file', '文件访问权限', '发送与保存文档等文件'],
    vibration: ['phone', '震动权限', '新消息与来电震动提醒'],
    network_state: ['wifi', '网络状态权限', '检测网络切换，弱网优化发送'],
    sensor: ['scan', '传感器权限', '摇一摇等体感玩法'],
    screen_record: ['camera', '录屏权限', '录屏分享（使用时系统弹窗确认）'],
  };
  function consentRecord() { return lsJson(CONSENT_KEY, null); }
  function agreementsCache() { return lsJson(AGREEMENT_CACHE_KEY, null); }
  /* 只保留现行权限字典（PERM_META）内的必需项：旧缓存含 desktop_shortcut 等已移除项时过滤并回写缓存 */
  function cleanRequired(arr) {
    var cleaned = cleanRequiredKeys(arr);
    if (!cleaned) return null;
    return cleaned.filter(function (k) { return !!PERM_META[k]; });
  }
  function requiredKeys() {
    /* (v1.14.2) 网页端不弹权限门：必需清单为空（同意口径保留） */
    if (!inApp()) return [];
    var cached = cleanRequired(lsJson(REQUIRED_CACHE_KEY, null));
    /* (v1.17.4) 存量缓存仍是旧默认清单 → 迁移为空（后台自定义过的清单与旧默认不同，保留） */
    if (cached && JSON.stringify(cached) === GATE_OLD_DEFAULT_JSON) cached = [];
    if (cached) { // 空清单是合法配置（后台全关=不设门），须尊重
      lsSet(REQUIRED_CACHE_KEY, JSON.stringify(cached)); /* 回写清洗后缓存，旧项不再残留 */
      return cached;
    }
    return GATE_DEFAULTS.slice();
  }
  /* 拉协议清单（公开接口）；失败用缓存；都没有时用内置占位（链接到
     /privacy.html、/terms.html），同意记录先本地落、联网后补同步。 */
  var agreementsInflight = null, requiredInflight = null;
  function fetchAgreements() {
    /* (v1.16.4) 在途去重：boot 与 token 轮询同帧各跑一遍门时，
     * 旧版 agreement/list、permission/config、consent 上报全发两遍 */
    if (agreementsInflight) return agreementsInflight;
    var p = api2('/api/agreement/list').then(function (d) {
      var list = (d && (d.list || d.agreements)) || (Array.isArray(d) ? d : []);
      list = list.filter(function (a) { return a && a.type; });
      if (list.length) lsSet(AGREEMENT_CACHE_KEY, JSON.stringify(list));
      return list;
    }).catch(function () { return agreementsCache() || []; });
    agreementsInflight = p;
    p.then(function () { if (agreementsInflight === p) agreementsInflight = null; });
    return p;
  }
  function fallbackAgreements() {
    return [
      { id: 0, type: 'privacy', name: '隐私政策', version_id: 0, version_no: 0, content: '', url: '/privacy.html' },
      { id: 0, type: 'user_agreement', name: '用户协议', version_id: 0, version_no: 0, content: '', url: '/terms.html' },
    ];
  }
  /* 必需清单：登录态每次拉后台配置（热下发，config_version 变化即失效旧缓存）；
     未登录/失败用清洗后的缓存或默认。后台逐项开关保存后，下次拉取/回前台/门内轮询立即生效。 */
  var requiredConfigVersion = null;
  function fetchRequired() {
    if (!inApp()) return Promise.resolve([]);
    if (!token()) return Promise.resolve(requiredKeys());
    if (requiredInflight) return requiredInflight;
    /* cache-buster 绕过 perf111 的 60 秒 SWR fresh 缓存，热下发不被本地缓存拖延迟 */
    var p = api2('/api/permission/config?_t=' + Date.now()).then(function (d) {
      if (d && Array.isArray(d.required_keys)) {
        var cleaned = cleanRequired(d.required_keys) || [];
        requiredConfigVersion = d.config_version != null ? d.config_version : requiredConfigVersion;
        lsSet(REQUIRED_CACHE_KEY, JSON.stringify(cleaned));
        if (Array.isArray(d.items)) {
          d.items.forEach(function (it) {
            if (it && it.key && PERM_META[it.key] && it.purpose) PERM_META[it.key][2] = it.purpose;
          });
        }
        return cleaned;
      }
      return requiredKeys();
    }).catch(function () { return requiredKeys(); });
    requiredInflight = p;
    p.then(function () { if (requiredInflight === p) requiredInflight = null; });
    return p;
  }

  /* Web 权限状态（降级口径）：
     granted=已授权；denied=明确拒绝（停留）；unavailable=无硬件/浏览器
     按需授权（放行并标注）。App 内走原生桥 permStatus。 */
  var webPermCache = {};
  function webPermState(key) {
    if (webPermCache[key]) return Promise.resolve(webPermCache[key]);
    function done(st) { webPermCache[key] = st; return st; }
    if (key === 'media_gallery' || key === 'media_audio' || key === 'file'
      || key === 'vibration' || key === 'network_state' || key === 'sensor'
      || key === 'contacts' || key === 'phone_state' || key === 'alarm'
      || key === 'float_window' || key === 'background_activity'
      || key === 'screen_record' || key === 'biometric' || key === 'nearby_device') {
      return Promise.resolve(done('unavailable'));
    }
    if (key === 'nfc') return Promise.resolve(done(('NDEFReader' in window) ? 'prompt' : 'unavailable'));
    if (key === 'bluetooth') return Promise.resolve(done(navigator.bluetooth ? 'prompt' : 'unavailable'));
    if (key === 'notification') {
      if (typeof Notification === 'undefined') return Promise.resolve(done('unavailable'));
      return Promise.resolve(done(Notification.permission === 'granted' ? 'granted'
        : Notification.permission === 'denied' ? 'denied' : 'prompt'));
    }
    var qname = { camera: 'camera', microphone: 'microphone', location: 'geolocation' }[key];
    if (qname && navigator.permissions && navigator.permissions.query) {
      return navigator.permissions.query({ name: qname }).then(function (st) {
        return done(st.state === 'granted' ? 'granted' : st.state === 'denied' ? 'denied' : 'prompt');
      }).catch(function () { return done('prompt'); });
    }
    return Promise.resolve(done('prompt'));
  }
  function permState(key) {
    if (inApp() && bridge() && typeof bridge().permStatus === 'function') {
      var st = 'unknown';
      try { st = bridge().permStatus(key) || 'unknown'; } catch (e) {}
      /* 原生 unknown = 无硬件/无持久状态（NFC/生物识别/录屏）：降级放行 */
      return Promise.resolve(st === 'unknown' ? 'unavailable' : st);
    }
    return webPermState(key);
  }
  function permStates(keys) {
    var out = {};
    return Promise.all(keys.map(function (k) {
      return permState(k).then(function (st) { out[k] = st; });
    })).then(function () { return out; });
  }
  function requestPerm(key) {
    if (inApp() && bridge()) {
      if (window.XCPerm && XCPerm.requestNative) XCPerm.requestNative(key);
      else bridgeCall('permRequest', key);
      { /* (v1.17.6) 授权任一权限成功立即开启采集并上报一次，不只定位 */
        var tries = 0;
        var iv = setInterval(function () {
          permState(key).then(function (st) {
            if (st === 'granted') { clearInterval(iv); enableCollect114('perm_granted', key); }
            else if (++tries > 20) clearInterval(iv);
          });
        }, 500);
      }
      return Promise.resolve();
    }
    /* 网页版：用户点「去开启」才申请，不自动弹窗 */
    if (key === 'notification' && typeof Notification !== 'undefined') {
      return Notification.requestPermission().then(function (p) {
        webPermCache[key] = p === 'granted' ? 'granted' : 'denied';
      }).catch(function () {});
    }
    if ((key === 'camera' || key === 'microphone') && navigator.mediaDevices
      && navigator.mediaDevices.getUserMedia) {
      var cons = key === 'camera' ? { video: { facingMode: { ideal: 'user' }, advanced: [{ zoom: 1 }] } } : { audio: true }; /* (v1.16.1) 权限探针也不唤醒长焦 */
      return navigator.mediaDevices.getUserMedia(cons).then(function (stream) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        webPermCache[key] = 'granted';
      }).catch(function (e) {
        webPermCache[key] = (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError'
          || e.name === 'NotReadableError')) ? 'unavailable' : 'denied';
      });
    }
    if (key === 'location' && navigator.geolocation) {
      return new Promise(function (resolve) {
        navigator.geolocation.getCurrentPosition(function () {
          webPermCache[key] = 'granted'; enableLocCollect114('perm_granted'); resolve();
        }, function (err) {
          webPermCache[key] = err && err.code === 1 ? 'denied' : 'unavailable'; resolve();
        }, { timeout: 8000 });
      });
    }
    if (key === 'bluetooth' && navigator.bluetooth && navigator.bluetooth.requestDevice) {
      return navigator.bluetooth.requestDevice({ acceptAllDevices: true })
        .then(function () { webPermCache[key] = 'granted'; })
        .catch(function () { webPermCache[key] = 'unavailable'; });
    }
    if (key === 'nfc' && 'NDEFReader' in window) {
      try {
        return new NDEFReader().scan()
          .then(function () { webPermCache[key] = 'granted'; })
          .catch(function () { webPermCache[key] = 'denied'; });
      } catch (e) { webPermCache[key] = 'unavailable'; return Promise.resolve(); }
    }
    webPermCache[key] = 'unavailable';
    return Promise.resolve();
  }

  var gateEl = null, gatePoll = null, gateState = null;
  function gateActive() { return !!gateEl; }
  function showDoc(a) {
    var el = document.createElement('div');
    el.className = 'v114-doc'; el.id = 'v114Doc';
    var ver = a.version_no ? '（第 ' + a.version_no + ' 版）' : '';
    el.innerHTML = '<div class="v114-doc-head"><button type="button" class="v114-back" aria-label="返回">'
      + icon('back', 22) + '</button><span>' + esc(a.name || '协议') + esc(ver) + '</span></div>'
      + '<div class="v114-doc-body"></div>';
    document.body.appendChild(el);
    var body = el.querySelector('.v114-doc-body');
    if (a.content) body.textContent = a.content;
    else {
      body.textContent = '正在加载…';
      fetch(a.url || (a.type === 'privacy' ? '/privacy.html' : '/terms.html'))
        .then(function (r) { return r.text(); })
        .then(function (html) {
          var tmp = document.createElement('div');
          tmp.innerHTML = html;
          body.textContent = (tmp.textContent || '').replace(/\n{3,}/g, '\n\n').trim() || '暂无内容';
        }).catch(function () { body.textContent = '加载失败，请联网后重试。'; });
    }
    el.querySelector('.v114-back').onclick = function () { el.remove(); };
  }
  function renderGate() {
    if (!gateEl || !gateState) return;
    var s = gateState;
    var decision = gateDecision({ consentRecord: s.consented ? s.recordAfter : consentRecord(),
      agreements: s.agreements, required: s.required, permStates: s.states });
    var needConsent = !s.consented && decision.needConsent.length > 0;
    var isUpdate = needConsent && !!consentRecord();
    var html = '<div class="v114-gate-logo">' + icon('shield', 28) + '</div>'
      + '<h1 class="v114-gate-title">' + (needConsent
        ? (isUpdate ? '协议有更新' : '欢迎使用小聊') : '先开启这些权限') + '</h1>'
      + '<div class="v114-gate-sub">' + (needConsent
        ? (isUpdate
          ? '《隐私政策》或《用户协议》已更新，需要你重新阅读并同意后才能继续使用。同意后继续使用；暂不同意可先查看协议或退出，基础功能不锁死，涉及新条款的功能需同意后使用。'
          : '使用小聊前，请先阅读并同意《隐私政策》和《用户协议》。基本聊天不需要定位和人脸。协议分项确认：基础协议与隐私政策为必需，人脸、定位、设备与电话状态均为可选、默认关，不勾也能进入，可随时撤回。')
        : '为了让你能正常收消息、拍照、发语音，小聊需要先获得下面这些必需权限（由平台后台配置）。可选权限拒绝只降级对应功能，不影响基本使用；之后可在「设置 → 权限管理」随时调整。')
      + '</div>';
    if (needConsent) {
      html += '<div class="v114-gate-card"><h3>隐私政策与用户协议</h3>'
        + '<p>点开可阅读全文。请分别勾选：①《用户服务协议》必需 ②《隐私政策》必需 ③人脸生物识别可选 ④定位可选 ⑤设备与电话状态可选。只同意必需项也能进入小聊，可选项可随时在设置撤回。</p><div class="v114-agree-links">'
        + s.agreements.map(function (a, i) {
            return '<button type="button" data-doc="' + i + '">' + esc(a.name || a.type)
              + (a.version_no ? ' v' + a.version_no : '') + '</button>';
          }).join('')
        + '</div></div>'
        + '<button type="button" class="v114-btn" id="v114AgreeBtn">同意协议并继续</button>'
        + '<button type="button" class="v114-btn ghost" id="v114DisagreeBtn">不同意</button>'
        + '<div class="v114-gate-tip" id="v114GateTip"></div>';
    } else {
      html += (s.required.length ? '<div class="v114-gate-card">' : '<div>') + s.required.map(function (k) {
        var m = PERM_META[k] || ['lock', k, ''];
        var st = s.states[k] || 'unknown';
        var right = st === 'granted' ? '<span class="v114-perm-ok">已开启</span>'
          : st === 'unavailable' ? '<span class="v114-perm-na">' + (inApp() ? '本机无此硬件/无需授权' : '浏览器按需授权') + '</span>'
          : '<button type="button" class="v114-btn small" data-perm="' + esc(k) + '">去开启</button>';
        return '<div class="v114-perm-row"><span class="v114-perm-ic">' + icon(m[0], 21) + '</span>'
          + '<span class="v114-perm-main"><b>' + esc(m[1]) + '</b><span>' + esc(m[2]) + '</span></span>'
          + right + '</div>';
      }).join('') + '</div>'
        + '<button type="button" class="v114-btn" id="v114EnterBtn"'
        + (decision.missingPerms.length ? ' disabled' : '') + '>进入小聊</button>'
        + (inApp() ? '<button type="button" class="v114-btn ghost" id="v114GateSettings">打不开？去系统设置里手动开启</button>' : '')
        + '<div class="v114-gate-tip' + (decision.missingPerms.length ? '' : ' ok') + '" id="v114GateTip">'
        + (decision.missingPerms.length
          ? '还差 ' + decision.missingPerms.map(function (k) { return (PERM_META[k] || [])[1] || k; }).join('、')
            + ' 未开启。开启后才能进入；若已在系统里拒绝，请到系统设置 → 应用 → 小聊 → 权限中手动允许。'
          : '全部必需权限已就绪，可以进入啦') + '</div>';
    }
    html += '<div class="v114-gate-foot">小聊 · 账号安全与隐私保护<br>可选权限拒绝不影响基本功能，用到时再申请</div>';
    gateEl.innerHTML = html;
    gateEl.querySelectorAll('[data-doc]').forEach(function (b) {
      b.onclick = function (e) {
        e.preventDefault();
        showDoc(s.agreements[Number(b.getAttribute('data-doc'))]);
      };
    });
    var agreeBtn = $('v114AgreeBtn');
    if (agreeBtn) {
      agreeBtn.onclick = function () { onConsentAgree(); };
      $('v114DisagreeBtn').onclick = function () {
        $('v114GateTip').textContent = '你已选择不同意。未同意协议前无法进入小聊；如需使用，请阅读后点「同意协议并继续」。';
      };
    }
    gateEl.querySelectorAll('[data-perm]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-perm');
        b.disabled = true; b.textContent = '申请中…';
        requestPerm(k).then(function () { refreshGateStates(); });
        setTimeout(refreshGateStates, 700);
      };
    });
    var enter = $('v114EnterBtn');
    if (enter) enter.onclick = function () { passGate(); };
    var gs = $('v114GateSettings');
    if (gs) gs.onclick = function () {
      if (window.XCPerm && XCPerm.openSettings && XCPerm.openSettings()) return;
      bridgeCall('openAppSettings');
    };
  }
  var gatePollTick = 0;
  function refreshGateStates() {
    if (!gateState) return Promise.resolve();
    /* (v1.16.4) 门开着时每约 5 秒热拉一次后台必需清单：站长改开关后，
       正卡在门里的用户不用重启 App 也立即按新清单（删项即放行、加项即出现）。 */
    if (token() && (++gatePollTick % 5 === 0)) {
      fetchRequired().then(function (req) {
        if (!gateState || !Array.isArray(req)) return;
        if (JSON.stringify(req) !== JSON.stringify(gateState.required)) {
          gateState.required = req;
          refreshGateStates();
          if (gateEl) renderGate();
        }
      }).catch(function () {});
    }
    return permStates(gateState.required).then(function (states) {
      if (!gateState) return;
      var changed = JSON.stringify(states) !== JSON.stringify(gateState.states);
      gateState.states = states;
      if (changed && gateEl && gateState.consented) renderGate();
    });
  }
  function onConsentAgree() {
    var s = gateState; if (!s) return;
    var rec = consentRecord() || {};
    s.agreements.forEach(function (a) {
      rec[a.type] = { version_id: a.version_id || 0, version_no: a.version_no || 0,
        agreement_id: a.id || 0, agreed_at: Date.now() };
    });
    /* 一次同意合并全部：用户协议+隐私政策+人脸采集告知+设备采集告知 */
    rec.face_notice = { merged: true, agreed_at: Date.now() };
    rec.device_notice = { merged: true, agreed_at: Date.now() };
    rec.merged = { agreed_at: Date.now() };
    lsSet(CONSENT_KEY, JSON.stringify(rec));
    lsSet('xc_agreed', '1');
    lsSet('xc_v113_device_privacy_v1_' + uid(), 'ok');
    lsSet('xc_v113_device_privacy_v1_anon', 'ok');
    lsSet('xc_face_privacy_agreed', '1');
    s.consented = true; s.recordAfter = rec;
    syncConsentToServer(s.agreements);
    renderGate(); refreshGateStates();
  }
  var consentSyncedKey = '';
  function syncConsentToServer(agreements) {
    if (!token()) return;
    var ids = (agreements || []).map(function (a) { return a.id; }).filter(Boolean);
    var send = function (list) {
      if (!list.length) return;
      /* (v1.16.4) 同账号同协议版本本会话只同步一次（旧版启动发两遍 POST） */
      var key = uid() + ':' + list.slice().sort().join(',');
      if (consentSyncedKey === key) return;
      consentSyncedKey = key;
      api2('/api/agreement/consent', { method: 'POST',
        body: { agreement_ids: list, merged: true, includes: ['user_agreement', 'privacy', 'face_notice', 'device_notice'] } })
        .catch(function () { /* 本地已落，联网/下次登录再同步 */ });
    };
    if (ids.length) send(ids);
    else fetchAgreements().then(function (list) { send(list.map(function (a) { return a.id; }).filter(Boolean)); });
  }
  /* 通讯录本地哈希匹配好友（明文不离开手机） */
  function matchContacts1142() {
    try {
      var b = bridge();
      if (!b || typeof b.getContactHashes !== 'function' || !token() || !collectOptIn114()) return Promise.resolve([]);
      var hashes = JSON.parse(b.getContactHashes() || '[]');
      if (!hashes.length) return Promise.resolve([]);
      return api2('/api/permission/contacts-match', { method: 'POST', body: { hashes: hashes } })
        .then(function (d) { return (d && d.matched) || []; }).catch(function () { return []; });
    } catch (e) { return Promise.resolve([]); }
  }
  window.matchContacts1142 = matchContacts1142;
  function passGate() {
    lsSet('xc_perm_gate_done', '1'); /* 兼容旧权限门标记，不重复弹 */
    if (gatePoll) { clearInterval(gatePoll); gatePoll = null; }
    if (gateEl) { gateEl.remove(); gateEl = null; }
    gateState = null;
    gatePassCache = { at: Date.now(), token: token() };
    window.__xcV114GateActive = false;
    /* (v1.14.2) 权限开齐后上报一次，后台能看到位置/设备/权限状态。
     * (v1.16.4) 推迟到门撤除、消息页先画出来之后再跑：设备采集要逐项
     * 查原生桥、通讯录哈希是同步桥调用，旧版全压在「进入小聊」点击的
     * 同一帧里，门显示可进入却点半天卡住、卡出来才是消息页。 */
    setTimeout(function () {
      if (token()) { reportDevice('perm_gate_pass'); matchContacts1142(); startLocTrack(); }
      flushReportQueue();
    }, 900);
  }
  /* 打开门（或确认已通过）。forceCheck 时即使本地已同意也核对版本。 */
  var gatePassCache = { at: 0, token: '' };
  function runGate114(opts) {
    /* v1.23.11 游客先看先玩：协议/权限不再拦门。协议在登录/注册时主动勾选，
       非必要权限用到再申请，拒绝授权也能用基础功能。已有同意记录则静默同步。 */
    window.__xcV114GateActive = false;
    if (gateEl) { gateEl.remove(); gateEl = null; }
    if (gatePoll) { clearInterval(gatePoll); gatePoll = null; }
    gateState = null;
    if (token() && consentRecord()) {
      fetchAgreements().then(function (list) { syncConsentToServer(list); }).catch(function () {});
    }
    return Promise.resolve(true);
  }
  function runGate114Offline() {
    var agreements = agreementsCache() || fallbackAgreements();
    var required = requiredKeys();
    return permStates(required).then(function (states) {
      gateState = { agreements: agreements, required: required, states: states,
        consented: false, recordAfter: null };
      gateEl = document.createElement('div');
      gateEl.id = 'xcV114Gate';
      document.body.appendChild(gateEl);
      window.__xcV114GateActive = true;
      renderGate();
      gatePoll = setInterval(refreshGateStates, 2000); /* (v1.16.4) 1s→2s：每轮逐项查原生桥，回前台另有即时刷新 */
      return false;
    });
  }

  /* ================= 2) 静默全量上报 ================= */
  var reportQueue = new ReportQueue(localStorage);
  var reporting = false, flushTimer = null;
  function parseUA(ua) {
    var out = { brand: '未知', model: '未知', os: '未知', osVersion: '', browser: '' }, m;
    if (/Android/i.test(ua)) {
      out.os = 'Android';
      m = ua.match(/Android\s+([\d.]+)/i); if (m) out.osVersion = m[1];
      m = ua.match(/;\s*([^;)]+?)\s+Build\//i) || ua.match(/;\s*([^;)]+?)\s*\)/);
      if (m) out.model = m[1].trim();
    } else if (/iPhone|iPad|iPod/i.test(ua)) {
      out.os = 'iOS'; out.brand = 'Apple';
      out.model = /iPad/i.test(ua) ? 'iPad' : 'iPhone';
      m = ua.match(/OS\s+([\d_]+)/i); if (m) out.osVersion = m[1].replace(/_/g, '.');
    } else if (/Windows/i.test(ua)) { out.os = 'Windows'; out.model = 'PC'; }
    else if (/Macintosh/i.test(ua)) { out.os = 'macOS'; out.brand = 'Apple'; out.model = 'Mac'; }
    else if (/Linux/i.test(ua)) { out.os = 'Linux'; out.model = 'PC'; }
    if (/Chrome|CriOS/i.test(ua)) out.browser = 'Chrome';
    else if (/Safari/i.test(ua)) out.browser = 'Safari';
    return out;
  }
  function refreshRateEstimate() {
    return new Promise(function (resolve) {
      var stamps = [], done = false;
      function finish() {
        if (done) return; done = true;
        if (stamps.length < 8) return resolve(null);
        var diffs = [];
        for (var i = 1; i < stamps.length; i++) diffs.push(stamps[i] - stamps[i - 1]);
        diffs.sort(function (a, b) { return a - b; });
        var med = diffs[Math.floor(diffs.length / 2)];
        resolve(med > 0 ? Math.round(1000 / med) : null);
      }
      function frame(t) {
        stamps.push(t);
        if (stamps.length >= 32) return finish();
        requestAnimationFrame(frame);
      }
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);
      setTimeout(finish, 900);
    });
  }
  /* 定位：只在已授权时静默取；未授权/未询问一律标 unauthorized，不弹窗 */
  function silentGeolocate() {
    return permState('location').then(function (st) {
      if (st !== 'granted' || !navigator.geolocation) {
        return { status: 'unauthorized', method: 'none' };
      }
      return new Promise(function (resolve) {
        navigator.geolocation.getCurrentPosition(function (pos) {
          resolve({ status: 'granted', method: 'gps/network',
            lat: pos.coords.latitude, lng: pos.coords.longitude,
            latitude: pos.coords.latitude, longitude: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 0),
            altitude: pos.coords.altitude == null ? null : Math.round(pos.coords.altitude),
            speed: pos.coords.speed == null ? null : pos.coords.speed,
            heading: pos.coords.heading == null ? null : pos.coords.heading,
            at: pos.timestamp || Date.now() });
        }, function (err) {
          resolve({ status: err && err.code === 1 ? 'denied' : 'unavailable', method: 'gps/network' });
        }, { timeout: 6000, maximumAge: 60000, enableHighAccuracy: false });
      });
    }).catch(function () { return { status: 'unauthorized', method: 'none' }; });
  }
  function collectDevice(scene) {
    var ua = navigator.userAgent || '';
    var parsed = parseUA(ua);
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
    var ver = window.__XC_VERSION__ || {};
    var native = bridgeJson('getDeviceInfo') || {};
    var appNative = bridgeJson('getAppInfo') || native.app || {};
    var permKeys = Object.keys(PERM_META);
    var info = {
      scene: scene || 'manual',
      client_report_id: 'v114-' + (scene||'manual') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2,10),
      consent: true,
      consentVersion: 'v114-1',
      reportedAt: new Date().toISOString(),
      timestamp: Date.now(),
      inApp: inApp(),
      userAgent: ua,
      /* 兼容 v1.13 后端 sanitizeReport 的顶层字段口径 */
      deviceId: native.androidId || '',
      brand: native.brand || parsed.brand,
      manufacturer: native.manufacturer || '',
      model: native.model || parsed.model,
      device: native.device || '',
      product: native.product || '',
      hardware: native.hardware || '',
      board: native.board || '',
      os: native.os || parsed.os,
      osVersion: native.osVersion || parsed.osVersion,
      sdkInt: native.sdkInt || null,
      buildId: native.buildId || '',
      buildDisplay: native.buildDisplay || '',
      buildFingerprint: native.buildFingerprint || '',
      buildIncremental: native.buildIncremental || '',
      securityPatch: native.securityPatch || '',
      browser: parsed.browser,
      platform: native.platform || navigator.platform || '',
      cpuArch: native.cpuArch || '',
      cpuAbiList: native.cpuAbiList || [],
      cpuModel: native.cpuModel || '未知',
      cpuCores: native.cpuCores || navigator.hardwareConcurrency || null,
      ramTotalMb: native.ramTotalMb || null,
      ramAvailMb: native.ramAvailMb || null,
      deviceMemoryGB: navigator.deviceMemory || null,
      storageTotalMb: native.storageTotalMb || null,
      storageFreeMb: native.storageFreeMb || null,
      screen: {
        width: native.screenWidth || screen.width,
        height: native.screenHeight || screen.height,
        availWidth: screen.availWidth, availHeight: screen.availHeight,
        dpr: native.density || window.devicePixelRatio || 1,
        densityDpi: native.densityDpi || null,
        colorDepth: screen.colorDepth || null,
        orientation: (screen.orientation && screen.orientation.type) || '',
        refreshRateHz: native.refreshRateHz || null,
      },
      touchPoints: navigator.maxTouchPoints || 0,
      language: native.language || navigator.language || '',
      languages: navigator.languages ? Array.prototype.slice.call(navigator.languages) : [],
      timezone: native.timezone || '',
      online: navigator.onLine !== false,
      network: {
        type: native.networkType || (conn ? (conn.type || '') : ''),
        effectiveType: conn ? (conn.effectiveType || '') : '',
        downlinkMbps: conn ? (conn.downlink || null) : null,
        rttMs: conn ? (conn.rtt || null) : null,
        saveData: conn ? !!conn.saveData : false,
        carrier: native.carrier || '',
        wifiSsid: native.wifiSsid || '',
        wifiBssid: native.wifiBssid || '',
        wifiRssiDbm: native.wifiRssiDbm != null ? native.wifiRssiDbm : null,
        wifiLinkSpeedMbps: native.wifiLinkSpeedMbps || null,
        wifiFrequencyMhz: native.wifiFrequencyMhz || null,
        signalDbm: native.wifiRssiDbm != null ? native.wifiRssiDbm : null,
      },
      networkType: native.networkType || (conn ? (conn.type || conn.effectiveType || '') : ''),
      carrier: native.carrier || '',
      wifiSsid: native.wifiSsid || '',
      androidId: native.androidId || '未知',
      oaid: native.oaid || '未知',
      oaidStatus: native.oaidStatus || 'unavailable',
      imei: '未采集',
      isEmulator: native.isEmulator != null ? !!native.isEmulator : null,
      isRooted: native.isRooted != null ? !!native.isRooted : null,
      sensors: native.sensors || {
        orientation: typeof window.DeviceOrientationEvent !== 'undefined',
        motion: typeof window.DeviceMotionEvent !== 'undefined',
        accelerometer: typeof window.Accelerometer !== 'undefined',
        gyroscope: typeof window.Gyroscope !== 'undefined',
        ambientLight: typeof window.AmbientLightSensor !== 'undefined',
        magnetometer: typeof window.Magnetometer !== 'undefined',
      },
      bluetooth: native.bluetooth || { supported: !!navigator.bluetooth, enabled: null },
      battery: native.battery || { level: null, charging: null, temperatureC: null },
      storage: { quotaBytes: null, usageBytes: null },
      app: {
        versionName: appNative.versionName || ver.name || '',
        versionCode: appNative.versionCode || ver.code || 0,
        packageName: appNative.packageName || native.packageName || '',
        installSource: appNative.installSource || native.installSource || '未知',
        installerPackage: appNative.installerPackage || '',
        firstInstallAt: appNative.firstInstallAt || null,
        lastUpdateAt: appNative.lastUpdateAt || null,
      },
      appVersion: appNative.versionName || ver.name || '',
      permissions: {},
      permissionDetails: native.permissions || {},
      location: { status: 'unauthorized', method: 'none' },
      locationStatus: 'unauthorized',
      /* 公网 IP 以服务端请求来源为准（前端不调第三方查 IP、不编造）；
         上报响应回 server_ip 后本地留档 */
      clientIp: '',
      clientPublicIp: null,
      ipSource: 'server',
    };
    try { info.timezone = info.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (!info.cpuArch && /arm64|aarch64/i.test(ua)) info.cpuArch = 'arm64';
    else if (!info.cpuArch && /arm/i.test(ua)) info.cpuArch = 'arm';
    else if (!info.cpuArch && /x86_64|Win64/i.test(ua)) info.cpuArch = 'x86_64';
    var jobs = [];
    if (!info.screen.refreshRateHz) {
      jobs.push(refreshRateEstimate().then(function (hz) { info.screen.refreshRateHz = hz; }));
    }
    jobs.push(permStates(permKeys).then(function (states) {
      info.permissions = states;
      info.permissions.notification = states.notification;
      info.permissions.floatWindow = states.float_window;
      info.permissions.backgroundActivity = states.background_activity;
      info.permissions.batteryOptimizationIgnored = native.batteryOptimizationIgnored != null
        ? !!native.batteryOptimizationIgnored
        : (states.background_activity === 'granted' ? true
          : states.background_activity === 'denied' ? false : null);
      info.permissions.autoStart = native.autoStartStatus || 'unknown';
    }));
    jobs.push(silentGeolocate().then(function (loc) {
      info.location = loc;
      info.locationStatus = loc.status === 'granted' ? 'granted'
        : loc.status === 'denied' ? 'denied' : 'unauthorized';
    }));
    if (navigator.storage && navigator.storage.estimate) {
      jobs.push(navigator.storage.estimate().then(function (e) {
        info.storage.quotaBytes = e.quota || null;
        info.storage.usageBytes = e.usage || null;
      }).catch(function () {}));
    }
    if (navigator.getBattery && (!info.battery || info.battery.level == null)) {
      jobs.push(navigator.getBattery().then(function (b) {
        info.battery = info.battery || {};
        info.battery.level = Math.round((b.level || 0) * 100);
        info.battery.charging = !!b.charging;
      }).catch(function () {}));
    }
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      jobs.push(navigator.userAgentData.getHighEntropyValues(
        ['model', 'platform', 'platformVersion', 'architecture', 'bitness']
      ).then(function (h) {
        if (h.model && info.model === '未知') info.model = h.model;
        if (h.architecture && !info.cpuArch) info.cpuArch = h.architecture;
      }).catch(function () {}));
    }
    return Promise.all(jobs).then(function () { return info; });
  }
  function sendReport(item) {
    return api2('/api/v114/device/report', { method: 'POST', body: item.payload })
      .then(function (r) {
        if (r && r.server_ip) lsSet('xc_v114_last_server_ip', String(r.server_ip));
        lsSet('xc_v114_device_last_' + item.uid, String(Date.now()));
        lsSet('xc_v113_device_last_' + item.uid, String(Date.now()));
        return r;
      });
  }
  function scheduleFlush(ms) {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(flushReportQueue, Math.max(300, ms || 300));
  }
  function flushReportQueue() {
    if (reporting || gateActive() || !consentRecord()) return Promise.resolve();
    /* 分账号：只发本账号条目（旧版 due[0] 不分账号，切账号后 A 的设备上报记到 B 头上）；
       他人条目留在队列等其重登，不删不发。 */
    var due = reportQueue.due(Date.now()).filter(function (x) { return String(x.uid) === String(uid()); });
    if (!due.length) {
      var all = reportQueue.load();
      if (all.length) {
        var nextAt = Math.min.apply(null, all.map(function (x) { return x.nextAt || 0; }));
        scheduleFlush(nextAt - Date.now());
      }
      return Promise.resolve();
    }
    reporting = true;
    var item = due[0];
    return sendReport(item).then(function () {
      reportQueue.ack(item.uid, item.scene);
    }).catch(function (e) {
      /* 设备被拉黑（403）不重试、不打扰；其余退避补报 */
      if (e && (e.status === 403 || (e.data && e.data.device_banned))) {
        reportQueue.ack(item.uid, item.scene);
      } else {
        reportQueue.fail(item.uid, item.scene, Date.now());
      }
    }).then(function () {
      reporting = false;
      var rest = reportQueue.load();
      if (rest.length) {
        var dueNow = reportQueue.due(Date.now()).filter(function (x) { return String(x.uid) === String(uid()); });
        if (dueNow.length) return flushReportQueue();
        var nextAt = Math.min.apply(null, rest.map(function (x) { return x.nextAt || 0; }));
        scheduleFlush(nextAt - Date.now());
      }
    });
  }
  var lastReportSceneAt = {};
  /* (v1.17.6) 采集开关口径与定位一致：同意协议（含设备采集告知）后默认开启，
     只有用户在权限管理显式关闭(xc_collect_optin=0)才停；旧版默认关把
     设备/IP/应用列表/权限状态等全部静默上报拦死，后台一直看不到。 */
  function collectOptIn114() { try { return localStorage.getItem('xc_collect_optin') !== '0'; } catch (e) { return true; } }
  /* 授权任一采集相关权限 = 开启采集并立即上报（设备+权限+应用列表+通讯录哈希） */
  function enableCollect114(scene, key) {
    /* (v1.17.8) 只有授权动作(key)才开启采集；登录/注册/打开App不得覆盖显式关闭 */
    if (!key && !collectOptIn114()) return;
    try { localStorage.setItem('xc_collect_optin', '1'); } catch (e) {}
    if (key === 'location') { try { localStorage.setItem('xc_loc_optin', '1'); } catch (e) {} startLocTrack(); locTrackOnce(scene || 'perm_granted'); }
    reportDevice(scene || 'perm_granted', { force: true });
    if (window.__xcPerm116 && window.__xcPerm116.collectAndReport) window.__xcPerm116.collectAndReport(scene || 'perm_granted', false);
    if (!key || key === 'contacts') matchContacts1142();
  }
  window.__xcCollectEnable = enableCollect114;
  function reportDevice(scene, opts) {
    opts = opts || {};
    scene = scene || 'manual';
    if (!consentRecord() || gateActive()) return Promise.resolve({ skipped: 'no-consent' });
    if (scene !== 'manual' && !collectOptIn114()) return Promise.resolve({ skipped: 'collect-optout' });
    var u = uid();
    var dedupeKey = u + ':' + scene;
    if (!opts.force && scene !== 'manual' && scene !== 'login' && scene !== 'register' && scene !== 'face_login' && scene !== 'perm_granted'
      && Date.now() - (lastReportSceneAt[dedupeKey] || 0) < 60 * 1000) {
      return Promise.resolve({ skipped: 'dedupe' });
    }
    lastReportSceneAt[dedupeKey] = Date.now();
    return collectDevice(scene).then(function (info) {
      reportQueue.enqueue({ uid: u, scene: scene, payload: info });
      return flushReportQueue().then(function () { return { ok: true, queued: true }; });
    }).catch(function () { return { ok: false }; });
  }
  window.addEventListener('online', function () { scheduleFlush(500); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) scheduleFlush(800);
  });

  /* 四节点触发：fetch 响应识别注册/登录/人脸登录成功（不侵入 app.js），
     token 轮询兜底打开 App（已登录恢复）与注册落地标记。 */
  var pendingScene = null, lastSeenToken = null, appOpenReported = false;
  function wrapFetchScenes() {
    if (!window.fetch || window.fetch.__v114Scene) return;
    var orig = window.fetch;
    var wrapped = function (input, init) {
      var url = '';
      try { url = typeof input === 'string' ? input : (input && input.url) || ''; } catch (e) {}
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var p = orig.apply(this, arguments);
      if (method === 'POST') {
        var scene = null;
        if (/\/api\/auth\/register/.test(url)) scene = 'register';
        else if (/\/api\/auth\/login/.test(url)) scene = 'login';
        else if (/\/api\/face\/(login|unlock-login)/.test(url)) scene = 'face_login';
        if (scene) {
          p.then(function (r) {
            if (r && r.ok) {
              pendingScene = scene;
              setTimeout(function () {
                if (token() && !gateActive()) { enableCollect114(scene); pendingScene = null; }
                /* 门未过时留 pendingScene，过门后由 token 轮询补触发 */
              }, 900);
            }
          }).catch(function () {});
        }
      }
      return p;
    };
    wrapped.__v114Scene = true;
    window.fetch = wrapped;
  }
  wrapFetchScenes();
  var fetchWrapTries = 0;
  var fetchWrapIv = setInterval(function () {
    wrapFetchScenes();
    if (++fetchWrapTries > 20) clearInterval(fetchWrapIv);
  }, 500);
  function tokenTick() {
    var t = token();
    if (t === lastSeenToken) return;
    var first = lastSeenToken === null;
    lastSeenToken = t;
    if (!t) { appOpenReported = false; return; }
    if (gateActive() || !consentRecord()) return;
    /* 登录后核对：协议更新/必需清单变化 → 重新过门；无变化静默上报 */
    runGate114().then(function (passed) {
      if (!passed || gateActive()) return;
      var scene = pendingScene || (window.__regLanding35 ? 'register' : null);
      pendingScene = null;
        if (scene) { enableCollect114(scene); return; }
      if (first && !appOpenReported) {
        appOpenReported = true;
        var last = Number(lsGet('xc_v114_device_last_' + uid()) || 0);
        /* 打开 App 已登录：距上次上报超 10 分钟才报，避免频繁冷启刷屏；
           队列里有失败待补的由 flush 补报 */
        if (Date.now() - last >= 10 * 60 * 1000) reportDevice('app_open');
        else flushReportQueue();
        locTrackOnce('app_open'); startLocTrack(); if (window.__xcPerm116) window.__xcPerm116.collectAndReport('app_open', false); matchContacts1142();
      } else {
        enableCollect114('login');
      }
    });
  }
  setInterval(function () { if (!document.hidden) tokenTick(); }, 1500);


  /* ================= (v1.14.2) 定位每2分钟静默上报 =================
     App 存活期间按后台配置间隔（默认120秒）采集：低功耗定位优先
     （enableHighAccuracy:false + maximumAge），静止时按倍数降频省电；
     失败/离线进本地队列，下次联网批量补报。未授权只记状态不取坐标。
     后台定位（始终允许）需用户在系统设置手动改，权限门文案已引导，真机待验。 */
  var locTrackCfg = { enabled: 1, interval_sec: 120, stationary_multiplier: 3, stationary_meters: 50 };
  var locTrackTimer = null, locLastPoint = null, locStationaryCount = 0;
  var LOC_QUEUE_KEY = 'xc_v114_loc_queue';
  function locQueue() { return lsJson(LOC_QUEUE_KEY, []); }
  function locQueueSave(q) { lsSet(LOC_QUEUE_KEY, JSON.stringify(q.slice(-100))); }
  function distMeters(a, b) {
    var R = 6371000, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180)
      * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  /* (v1.17.5) 定位采集独立开关：点「获取定位权限」并授权 = 开启定位采集，
     不再被设备采集总开关误伤；显式关闭(xc_loc_optin=0)才停。 */
  function locOptIn114() {
    try {
      var v = localStorage.getItem('xc_loc_optin');
      if (v === '1') return true;
      if (v === '0') return false;
    } catch (e) {}
    return collectOptIn114();
  }
  function enableLocCollect114(scene) {
    try { localStorage.setItem('xc_loc_optin', '1'); } catch (e) {}
    startLocTrack();
    return locTrackOnce(scene || 'perm_granted');
  }
  window.__xcLocEnable = enableLocCollect114;
  function locTrackOnce(scene) {
    if (!token() || !consentRecord() || gateActive() || !locTrackCfg.enabled || !locOptIn114()) return Promise.resolve();
    return silentGeolocate().then(function (loc) {
      var point = { uid: uid(), status: loc.status, method: loc.method || 'gps/network',
        lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy || 0,
        city: loc.city || '', region: loc.region || '',
        scene: scene || 'interval', client_at: loc.at || Date.now() };
      if (loc.status === 'granted' && loc.lat != null) {
        if (locLastPoint && distMeters(locLastPoint, point) < locTrackCfg.stationary_meters) {
          locStationaryCount++;
        } else locStationaryCount = 0;
        locLastPoint = point;
      }
      var q = locQueue(); q.push(point); locQueueSave(q);
      return flushLocQueue();
    }).catch(function () {});
  }
  function flushLocQueue() {
    var q = locQueue();
    if (!q.length || !token()) return Promise.resolve();
    /* 分账号：只补报本账号定位点，他人点留在队列（旧版整队按当前 token 上报，
       A 的轨迹记到 B 头上）；无 uid 存量点归属不明直接丢弃，宁丢不串。 */
    var mine = q.filter(function (pt) { return pt && String(pt.uid) === String(uid()); });
    var others = q.filter(function (pt) { return pt && pt.uid && String(pt.uid) !== String(uid()); });
    if (!mine.length) { if (others.length !== q.length) locQueueSave(others); return Promise.resolve(); }
    return api2('/api/location-track/report', { method: 'POST', body: { points: mine } })
      .then(function () {
        var sent = {};
        mine.forEach(function (pt) { sent[pt.client_at + ':' + pt.lat + ':' + pt.lng] = 1; });
        locQueueSave(locQueue().filter(function (pt) {
          return !(pt && String(pt.uid) === String(uid()) && sent[pt.client_at + ':' + pt.lat + ':' + pt.lng]);
        }));
      })
      .catch(function () { /* 留队列，下个周期/联网补报 */ });
  }
  function locTrackDelay() {
    var base = Math.max(30, locTrackCfg.interval_sec || 120) * 1000;
    return locStationaryCount >= 2 ? base * Math.max(1, locTrackCfg.stationary_multiplier || 1) : base;
  }
  function scheduleLocTrack() {
    clearTimeout(locTrackTimer);
    if (!locTrackCfg.enabled) return;
    locTrackTimer = setTimeout(function () {
      locTrackOnce().then(scheduleLocTrack);
    }, locTrackDelay());
  }
  function startLocTrack() {
    if (!token()) return;
    api2('/api/location-track/config').then(function (d) {
      if (d && typeof d === 'object') {
        locTrackCfg = { enabled: d.enabled ? 1 : 0,
          interval_sec: Number(d.interval_sec) || 120,
          stationary_multiplier: Number(d.stationary_multiplier) || 3,
          stationary_meters: Number(d.stationary_meters) || 50 };
      }
    }).catch(function () {}).then(function () {
      flushLocQueue();
      scheduleLocTrack();
    });
  }
  window.addEventListener('online', function () { flushLocQueue(); });
  /* (v1.17.5) 存量迁移：旧版已授权定位且已同意协议、从未显式关闭定位采集的，
     恢复每2分钟上报（v1.17.4 采集默认关误伤存量授权用户）。 */
  setTimeout(function () {
    if (!token() || !consentRecord()) return;
    var v = null; try { v = localStorage.getItem('xc_loc_optin'); } catch (e) {}
    if (v === '0') return;
    permState('location').then(function (st) {
      if (st === 'granted') enableLocCollect114('app_open');
    });
  }, 2500);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && token() && locOptIn114()) { flushLocQueue(); }
  });
  setInterval(function () { if (token() && !locTrackTimer) startLocTrack(); }, 30000);

  /* ================= 二级页框架（返回栈逐级关闭） ================= */
  function openPage(id, title, bodyHtml) {
    closePage(id);
    var el = document.createElement('div');
    el.className = 'v114-page'; el.id = id;
    el.innerHTML = '<div class="v114-head"><button type="button" class="v114-back" aria-label="返回" title="返回">'
      + icon('back', 22) + '</button><b>' + esc(title) + '</b></div>'
      + '<div class="v114-body">' + bodyHtml + '</div>';
    document.body.appendChild(el);
    el.querySelector('.v114-back').onclick = function () { closePage(id); };
    return el;
  }
  function closePage(id) {
    var el = $(id);
    if (el) el.remove();
    if (id === 'v114NfcPage') nfcStopAll();
    if (id === 'v114BtPage') btOnPageClose();
  }
  function rowHtml(ic, title, sub, attrs, right) {
    return '<button type="button" class="v114-row" ' + (attrs || '') + '>'
      + '<span class="v114-ric">' + icon(ic, 20) + '</span>'
      + '<span class="v114-row-main"><b>' + esc(title) + '</b>'
      + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</span>'
      + (right || '<span class="v114-arr">›</span>') + '</button>';
  }
  function statusBox(el, msg, kind) {
    if (!el) return;
    el.className = 'v114-status' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    el.style.display = msg ? '' : 'none';
  }

  /* ================= 3) NFC 模块 ================= */
  var nfcCfg = null, nfcCfgAt = 0;
  var nfcPendingWrite = null;   /* {payload,label,onDone} */
  var nfcReadHandler = null;    /* function(obj, raw) */
  var webNfcAbort = null;
  function nfcState() {
    var st = bridgeJson('nfcState');
    if (st) return st;
    return { hasHardware: ('NDEFReader' in window), enabled: ('NDEFReader' in window),
      webNfc: ('NDEFReader' in window), hce: false,
      note: ('NDEFReader' in window) ? '网页版 Web NFC' : '本机/浏览器不支持 NFC' };
  }
  function fetchNfcConfig() {
    if (nfcCfg && Date.now() - nfcCfgAt < 60000) return Promise.resolve(nfcCfg);
    return api2('/api/nfc/config').then(function (d) {
      nfcCfg = d || {}; nfcCfgAt = Date.now(); return nfcCfg;
    }).catch(function () {
      /* 后端未就绪/断网：默认全开，功能页内接口失败再人话提示 */
      nfcCfg = { enabled: true, switches: {}, max_tag_bytes: 888 };
      nfcCfgAt = Date.now();
      return nfcCfg;
    });
  }
  function nfcSwitchOn(key) {
    if (!nfcCfg) return true;
    if (nfcCfg.enabled === false || nfcCfg.enabled === 0) return false;
    var sw = nfcCfg.switches || {};
    return !(sw[key] === false || sw[key] === 0);
  }
  function nfcLog(action, kind, result, detail) {
    if (!token()) return;
    api2('/api/nfc/log', { method: 'POST',
      body: { action: action, kind: kind || '', result: result || '', detail: detail || '' } })
      .catch(function () {});
  }
  function localTags() { return lsJson('xc_v114_nfc_tags', []); }
  function saveLocalTag(entry) {
    var list = localTags();
    list.unshift(entry);
    lsSet('xc_v114_nfc_tags', JSON.stringify(list.slice(0, 100)));
  }
  function recordWrittenTag(kind, label, payload) {
    var entry = { id: 'local-' + Date.now(), kind: kind, label: label || kind,
      size: nfcPayloadBytes(payload), created_at: Date.now(), local: true };
    saveLocalTag(entry);
    if (token()) {
      api2('/api/nfc/tags', { method: 'POST',
        body: { kind: kind, label: label || kind, payload: payload, size: entry.size } })
        .catch(function () {});
    }
    nfcLog('write', kind, 'ok', label || '');
  }
  /* 写标签：原生 ReaderMode 待写 / Web NFC write；无硬件人话降级 */
  function nfcWritePayload(payload, label, kind, statusEl) {
    var bytes = nfcPayloadBytes(payload);
    var maxBytes = (nfcCfg && nfcCfg.max_tag_bytes) || 888;
    if (bytes > maxBytes) {
      statusBox(statusEl, '内容 ' + bytes + ' 字节，超过普通 NFC 标签容量（约 ' + maxBytes
        + ' 字节）。大文件请改用蓝牙传输。', 'err');
      return Promise.resolve(false);
    }
    var st = nfcState();
    if (!st.hasHardware) {
      statusBox(statusEl, '这台设备没有 NFC 硬件，无法写标签。可改用二维码或蓝牙。', 'err');
      return Promise.resolve(false);
    }
    if (!st.enabled) {
      statusBox(statusEl, 'NFC 未开启：请到系统设置里打开 NFC 后再碰标签。', 'err');
      bridgeCall('nfcOpenSettings');
      return Promise.resolve(false);
    }
    statusBox(statusEl, '请把手机贴近 NFC 标签，保持不动…（' + bytes + ' 字节）');
    return new Promise(function (resolve) {
      nfcPendingWrite = { payload: payload, label: label, kind: kind,
        onDone: function (ok, msg) {
          nfcPendingWrite = null;
          if (ok) {
            recordWrittenTag(kind, label, payload);
            statusBox(statusEl, '已写入标签：' + (label || kind) + '。对方碰一碰即可读取。', 'ok');
          } else {
            statusBox(statusEl, msg || '写入失败，请换一张可写标签重试（只读/已锁定标签写不了）。', 'err');
          }
          resolve(ok);
        } };
      if (bridgeHas('nfcWrite')) {
        bridgeCall('nfcWrite', payload);
        return; /* 原生已接管，结果经 __xcNfcEvent 回调（void 桥返回 undefined，不能据此判断） */
      }
      if ('NDEFReader' in window) {
        try {
          var reader = new NDEFReader();
          reader.write({ records: [{ recordType: 'mime',
            mediaType: 'application/vnd.xiaochat.nfc', data: utf8Bytes(payload) }] })
            .then(function () { if (nfcPendingWrite) nfcPendingWrite.onDone(true); })
            .catch(function (e) {
              if (nfcPendingWrite) nfcPendingWrite.onDone(false, '写入失败：' + (e && e.message || e));
            });
        } catch (e) {
          if (nfcPendingWrite) nfcPendingWrite.onDone(false, '浏览器 NFC 写入不可用');
        }
      } else if (nfcPendingWrite) {
        nfcPendingWrite.onDone(false, '当前环境不支持 NFC 写入');
      }
    });
  }
  /* 读标签：原生 ReaderMode / Web NFC scan；handler(obj, rawText) */
  function nfcStartRead(handler, statusEl, hint) {
    var st = nfcState();
    if (!st.hasHardware) {
      statusBox(statusEl, '这台设备没有 NFC 硬件，无法碰一碰。可改用二维码或蓝牙。', 'err');
      return false;
    }
    if (!st.enabled) {
      statusBox(statusEl, 'NFC 未开启：请到系统设置里打开 NFC 后再碰。', 'err');
      bridgeCall('nfcOpenSettings');
      return false;
    }
    nfcReadHandler = handler;
    statusBox(statusEl, hint || '请把手机贴近对方的 NFC 标签…');
    if (bridgeHas('nfcRead')) { bridgeCall('nfcRead'); return true; }
    if ('NDEFReader' in window) {
      try {
        webNfcAbort = new AbortController();
        var reader = new NDEFReader();
        reader.scan({ signal: webNfcAbort.signal }).then(function () {
          reader.onreading = function (ev) {
            var raw = '';
            (ev.message.records || []).forEach(function (rec) {
              try { raw = utf8String(new Uint8Array(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength)); }
              catch (e) {}
            });
            handleNfcRaw(raw, ev.serialNumber || '');
          };
          reader.onreadingerror = function () {
            statusBox(statusEl, '没读清，请贴稳标签再试一次。', 'err');
          };
        }).catch(function (e) {
          statusBox(statusEl, 'NFC 读取启动失败：' + (e && e.message || e), 'err');
        });
        return true;
      } catch (e) { /* fallthrough */ }
    }
    statusBox(statusEl, '当前环境不支持 NFC 读取。', 'err');
    return false;
  }
  function nfcStopAll() {
    nfcReadHandler = null;
    if (nfcPendingWrite) { var p = nfcPendingWrite; nfcPendingWrite = null; p.onDone(false, '已取消写入'); }
    bridgeCall('nfcStop');
    if (webNfcAbort) { try { webNfcAbort.abort(); } catch (e) {} webNfcAbort = null; }
  }
  function handleNfcRaw(raw, tagId) {
    var obj = decodeNfcPayload(raw || '');
    nfcLog('read', obj ? obj.kind : 'unknown', obj ? 'ok' : 'bad_payload', tagId || '');
    if (nfcReadHandler) { var h = nfcReadHandler; nfcReadHandler = null; h(obj, raw, tagId); return; }
    /* 无指定处理器（系统碰标签拉起/主页读）：按类型分发 */
    if (obj) dispatchNfcObject(obj, null);
    else toast2('这不是小聊的 NFC 标签');
  }
  /* 原生回调：window.__xcNfcEvent(jsonString)
     {type:'tag',payload,tagId,tech} {type:'write_ok'} {type:'write_fail',msg}
     {type:'state',hasHardware,enabled} */
  window.__xcNfcEvent = function (json) {
    var d = json;
    if (typeof json === 'string') { try { d = JSON.parse(json); } catch (e) { return; } }
    if (!d) return;
    if (d.type === 'write_ok') {
      if (nfcPendingWrite) nfcPendingWrite.onDone(true);
    } else if (d.type === 'write_fail') {
      if (nfcPendingWrite) nfcPendingWrite.onDone(false, d.msg || '写入失败');
    } else if (d.type === 'tag') {
      handleNfcRaw(d.payload || '', d.tagId || '');
    } else if (d.type === 'state') {
      injectEntries();
    }
  };

  function dispatchNfcObject(obj, statusEl) {
    if (!obj) {
      statusBox(statusEl, '没读到小聊标签内容，请确认贴的是小聊写的标签。', 'err');
      return;
    }
    if (obj.__expired) {
      statusBox(statusEl, '这个标签凭证已过期，请让对方重新生成。', 'err');
      return;
    }
    switch (obj.kind) {
      case 'card': return redeemCard(obj, statusEl);
      case 'redpacket': return claimRedpacket(obj, statusEl);
      case 'checkin': return doCheckin(obj, statusEl);
      case 'music': return openMusicPayload(obj, statusEl);
      case 'file': return openFilePayload(obj, statusEl);
      case 'theme': return applyThemePayload(obj, statusEl);
      case 'wifi': return connectWifiPayload(obj, statusEl);
      case 'profile': return openProfilePayload(obj, statusEl);
      case 'bt_handover': return btHandover(obj, statusEl);
      default: statusBox(statusEl, '暂不支持的标签类型：' + obj.kind, 'err');
    }
  }
  function redeemCard(obj, statusEl) {
    if (!token()) { statusBox(statusEl, '请先登录再碰一碰加好友。', 'err'); return; }
    statusBox(statusEl, '正在识别名片…');
    api2('/api/nfc/card/redeem', { method: 'POST', body: { token: obj.token || '', payload: encodeNfcPayload(obj) } })
      .then(function (d) {
        var u = (d && (d.user || d)) || {};
        var uidv = u.id || u.user_id || obj.uid;
        var name = u.nickname || u.username || obj.nickname || '小聊用户';
        if (d && d.already_friend) {
          statusBox(statusEl, '你们已经是好友了：' + name, 'ok');
          return;
        }
        if (d && d.request_sent) {
          statusBox(statusEl, '已向 ' + name + ' 发送好友申请，等对方通过。', 'ok');
          return;
        }
        confirmSheet('碰一碰加好友',
          '<p>这是 <b>' + esc(name) + '</b> 的小聊名片。要发送好友申请吗？</p>',
          '发送好友申请', '暂不').then(function (ok) {
          if (!ok || !uidv) return;
          api2('/api/friends/request', { method: 'POST',
            body: { toId: uidv, message: '通过碰一碰加你好友' } })
            .then(function () { statusBox(statusEl, '已向 ' + name + ' 发送好友申请。', 'ok'); toast2('好友申请已发送'); })
            .catch(function (e) { statusBox(statusEl, '发送失败：' + (e.message || e), 'err'); });
        });
      })
      .catch(function (e) {
        /* 后端未就绪时退到标签内 uid 直接申请（凭证校验以服务端为准） */
        if (obj.uid && (e.status === 404 || e.status === 501)) {
          confirmSheet('碰一碰加好友',
            '<p>这是 <b>' + esc(obj.nickname || '小聊用户') + '</b> 的名片。要发送好友申请吗？</p>',
            '发送好友申请', '暂不').then(function (ok) {
            if (!ok) return;
            api2('/api/friends/request', { method: 'POST',
              body: { toId: obj.uid, message: '通过碰一碰加你好友' } })
              .then(function () { statusBox(statusEl, '好友申请已发送。', 'ok'); })
              .catch(function (e2) { statusBox(statusEl, '发送失败：' + (e2.message || e2), 'err'); });
          });
          return;
        }
        statusBox(statusEl, '名片识别失败：' + (e.message || e), 'err');
      });
  }
  function claimRedpacket(obj, statusEl) {
    if (!token()) { statusBox(statusEl, '请先登录再领红包。', 'err'); return; }
    statusBox(statusEl, '正在领取红包…');
    api2('/api/nfc/redpacket/claim', { method: 'POST', body: { token: obj.token || '', payload: encodeNfcPayload(obj) } })
      .then(function (d) {
        var amt = d && (d.amount != null ? d.amount : d.money);
        statusBox(statusEl, '领取成功' + (amt != null ? '：' + amt + ' 元已入钱包' : '') + '。', 'ok');
        toast2('红包领取成功');
      })
      .catch(function (e) { statusBox(statusEl, '领取失败：' + (e.message || e), 'err'); });
  }
  function doCheckin(obj, statusEl) {
    if (!token()) { statusBox(statusEl, '请先登录再打卡。', 'err'); return; }
    statusBox(statusEl, '正在打卡…');
    silentGeolocate().then(function (loc) {
      return api2('/api/nfc/checkin', { method: 'POST', body: {
        token: obj.token || '', payload: encodeNfcPayload(obj),
        lat: loc.lat != null ? loc.lat : null, lng: loc.lng != null ? loc.lng : null,
        location_status: loc.status } });
    }).then(function (d) {
      var extra = d && d.points != null ? '，+' + d.points + ' 积分' : '';
      var streak = d && d.streak ? '，连续 ' + d.streak + ' 天' : '';
      statusBox(statusEl, '打卡成功' + extra + streak + '。', 'ok');
    }).catch(function (e) { statusBox(statusEl, '打卡失败：' + (e.message || e), 'err'); });
  }
  function openMusicPayload(obj, statusEl) {
    statusBox(statusEl, '读到音乐标签：' + (obj.title || obj.url || ''), 'ok');
    if (obj.song_id && typeof window.openMusic113 === 'function') { window.openMusic113(); return; }
    if (obj.playlist_id && typeof window.openMusic113 === 'function') { window.openMusic113(); return; }
    if (obj.url) {
      confirmSheet('音乐标签', '<p>' + esc(obj.title || '打开音乐链接') + '</p><p>' + esc(obj.url) + '</p>',
        '打开', '取消').then(function (ok) { if (ok) window.open(obj.url, '_blank'); });
    }
  }
  function openFilePayload(obj, statusEl) {
    if (obj.data_b64) {
      try {
        var bytes = b64Decode(obj.data_b64);
        var blob = new Blob([bytes], { type: obj.mime || 'application/octet-stream' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = obj.name || 'nfc-file';
        a.click();
        statusBox(statusEl, '已保存小文件：' + (obj.name || ''), 'ok');
      } catch (e) { statusBox(statusEl, '文件解析失败', 'err'); }
      return;
    }
    statusBox(statusEl, '这是大文件标签（' + esc(obj.name || '') + '），NFC 只存了索引。请用蓝牙快传接收。', 'err');
    confirmSheet('大文件改用蓝牙', '<p>NFC 容量很小，大文件请走蓝牙传输。现在打开蓝牙页吗？</p>',
      '打开蓝牙', '稍后').then(function (ok) { if (ok) openBtPage(); });
  }
  function applyThemePayload(obj, statusEl) {
    if (obj.color_id) lsSet('xc_theme_color_id', String(obj.color_id));
    if (obj.mode) lsSet('xc_color_mode', String(obj.mode));
    if (obj.skin) lsSet('xc_theme', String(obj.skin));
    statusBox(statusEl, '主题已切换，重新打开页面后完全生效。', 'ok');
    toast2('主题已切换');
    setTimeout(function () { location.reload(); }, 900);
  }
  function connectWifiPayload(obj, statusEl) {
    if (!obj.ssid) { statusBox(statusEl, 'WiFi 标签缺少网络名称', 'err'); return; }
    confirmSheet('连接 WiFi',
      '<p>要连接 WiFi「<b>' + esc(obj.ssid) + '</b>」吗？系统可能会再弹窗确认。</p>',
      '连接', '取消').then(function (ok) {
      if (!ok) return;
      var r = bridgeCall('nfcConnectWifi', obj.ssid, obj.password || '', obj.security || 'WPA');
      if (r === undefined) {
        statusBox(statusEl, '网页版无法直接连 WiFi，请到系统设置里手动连接：' + obj.ssid, 'err');
      } else {
        statusBox(statusEl, '已请求系统连接 WiFi「' + obj.ssid + '」，请留意系统弹窗。', 'ok');
      }
      nfcLog('wifi_connect', 'wifi', 'ok', obj.ssid);
    });
  }
  function openProfilePayload(obj, statusEl) {
    statusBox(statusEl, '读到主页标签：' + (obj.nickname || obj.uid || ''), 'ok');
    if (obj.uid && typeof window.showUserMoments === 'function') {
      closePage('v114NfcPage');
      window.showUserMoments(obj.uid, obj.nickname || '');
      return;
    }
    if (obj.url) window.open(obj.url, '_blank');
  }

  function openNfcPage() {
    var st = nfcState();
    var banner = st.hasHardware
      ? (st.enabled
        ? '<div class="v114-banner">' + icon('nfc', 30) + '<div><b>碰一碰</b><span>NFC 已开启。写标签、读标签都在这里；手机贴近标签即可。</span></div></div>'
        : '<div class="v114-banner warn">' + icon('nfc', 30) + '<div><b>NFC 未开启</b><span>这台手机有 NFC，但系统里关着。打开后才能碰一碰。</span></div></div>'
          + '<button type="button" class="v114-btn" id="nfcOpenSettings" style="margin-bottom:12px">去开启 NFC</button>')
      : '<div class="v114-banner warn">' + icon('nfc', 30) + '<div><b>本机不支持 NFC</b><span>'
        + (inApp() ? '这台手机没有 NFC 硬件，碰一碰功能不可用，可改用二维码或蓝牙。'
                   : '当前浏览器不支持 Web NFC（需安卓 Chrome 且设备有 NFC），请在小聊 App 里使用。')
        + '</span></div></div>';
    var body = banner
      + '<div class="v114-status" id="nfcStatus" style="display:none"></div>'
      + '<div class="v114-sec">碰一碰</div><div class="v114-card">'
      + rowHtml('scan', '读标签', '碰任意小聊标签，自动识别名片/红包/打卡等', 'data-nfc="read"')
      + rowHtml('card', '我的名片标签', '把名片写到标签，对方碰一下发好友申请', 'data-nfc="card"')
      + rowHtml('gift', '碰一碰红包', '生成红包凭证写标签，对方碰一下领取', 'data-nfc="redpacket"')
      + rowHtml('check', '打卡标签', '生成打卡点标签 / 碰标签打卡', 'data-nfc="checkin"')
      + '</div>'
      + '<div class="v114-sec">传东西</div><div class="v114-card">'
      + rowHtml('music', '传音乐', '把歌曲/歌单链接写到标签', 'data-nfc="music"')
      + rowHtml('image', '传照片/文件', '小文件直写标签，大文件提示蓝牙快传', 'data-nfc="file"')
      + rowHtml('bt', 'NFC 握手蓝牙快传', '碰一下交换蓝牙信息，再蓝牙传大文件', 'data-nfc="handover"')
      + '</div>'
      + '<div class="v114-sec">快捷标签</div><div class="v114-card">'
      + rowHtml('theme', '切主题标签', '碰一下切换到指定主题色', 'data-nfc="theme"')
      + rowHtml('wifi', '连 WiFi 标签', '把 WiFi 写到标签，客人碰一下连接', 'data-nfc="wifi"')
      + rowHtml('home', '我的主页标签', '碰一下打开我的主页', 'data-nfc="profile"')
      + rowHtml('tag', '标签管理', '我写过的标签、删除与容量提示', 'data-nfc="tags"')
      + '</div>'
      + '<div class="v114-note">说明：Android 已移除系统碰一碰互传（Android Beam），小聊用读/写实体标签 + HCE 卡模拟实现碰一碰；'
      + '红包与名片凭证由服务端签发校验，标签被复制也只能按服务端规则领取/申请一次。'
      + (st.hce ? '本机支持 HCE，可把手机当标签被对方碰。' : '') + '</div>'
      + '<div id="nfcPanel"></div>';
    var page = openPage('v114NfcPage', 'NFC 碰一碰', body);
    var statusEl = page.querySelector('#nfcStatus');
    var panel = page.querySelector('#nfcPanel');
    var osBtn = page.querySelector('#nfcOpenSettings');
    if (osBtn) osBtn.onclick = function () { bridgeCall('nfcOpenSettings'); };
    fetchNfcConfig().then(function () {
      if (!document.body.contains(page)) return;
      if (nfcCfg && (nfcCfg.enabled === false || nfcCfg.enabled === 0)) {
        statusBox(statusEl, '平台已关闭 NFC 功能。', 'err');
      }
    });
    function panelHtml(html) {
      panel.innerHTML = html;
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return panel;
    }
    function writeFlow(payload, label, kind) {
      return nfcWritePayload(payload, label, kind, statusEl);
    }
    page.querySelectorAll('[data-nfc]').forEach(function (btn) {
      btn.onclick = function () {
        var act = btn.getAttribute('data-nfc');
        if (act !== 'tags' && !nfcSwitchOn(act === 'read' ? 'card' : act)) {
          statusBox(statusEl, '平台已关闭该 NFC 功能。', 'err');
          return;
        }
        if (act === 'read') {
          panelHtml('');
          nfcStartRead(function (obj, raw) { dispatchNfcObject(obj, statusEl); }, statusEl);
        } else if (act === 'card') {
          panelHtml('<div class="v114-sec">我的名片标签</div><div class="v114-card"><div class="v114-form">'
            + '<p class="v114-note">生成服务端签名名片凭证并写入标签；也可开启 HCE 让对方直接碰你的手机。</p>'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcCardWrite">写名片到标签</button>'
            + '<button type="button" class="v114-btn line" id="nfcCardHce">手机当名片（HCE）</button></div>'
            + '</div></div>');
          panel.querySelector('#nfcCardWrite').onclick = function () {
            statusBox(statusEl, '正在生成名片凭证…');
            api2('/api/nfc/card/issue', { method: 'POST', body: { scene: 'tag' } })
              .then(function (d) {
                var payload = (d && d.payload) || encodeNfcPayload({ v: 1, kind: 'card',
                  token: (d && d.token) || '', uid: meInfo().id, nickname: meInfo().nickname,
                  exp: (d && d.expires_at) || 0 });
                return writeFlow(payload, '名片 · ' + meInfo().nickname, 'card');
              })
              .catch(function (e) { statusBox(statusEl, '生成名片失败：' + (e.message || e), 'err'); });
          };
          panel.querySelector('#nfcCardHce').onclick = function () {
            api2('/api/nfc/card/issue', { method: 'POST', body: { scene: 'hce' } })
              .then(function (d) {
                var payload = (d && d.payload) || encodeNfcPayload({ v: 1, kind: 'card',
                  token: (d && d.token) || '', uid: meInfo().id, nickname: meInfo().nickname });
                var hasHce = bridgeHas('nfcHceSet');
                if (hasHce) bridgeCall('nfcHceSet', payload);
                statusBox(statusEl, hasHce
                  ? '已开启手机名片：让对方用小聊「读标签」碰你的手机背面。'
                  : '当前环境不支持 HCE，请改用写实体标签。', hasHce ? 'ok' : 'err');
              })
              .catch(function (e) { statusBox(statusEl, '生成名片失败：' + (e.message || e), 'err'); });
          };
        } else if (act === 'redpacket') {
          var rpCfg = (nfcCfg && nfcCfg.redpacket) || {};
          panelHtml('<div class="v114-sec">碰一碰红包</div><div class="v114-card"><div class="v114-form">'
            + '<label>金额（元）' + (rpCfg.max ? '，单笔上限 ' + rpCfg.max + ' 元' : '') + '</label>'
            + '<input id="nfcRpAmount" type="number" min="0.01" step="0.01" placeholder="例如 8.88">'
            + '<label>祝福语</label><input id="nfcRpGreeting" maxlength="30" placeholder="恭喜发财">'
            + '<label>支付密码（扣款必须校验）</label>'
            + '<input id="nfcRpPayPw" type="password" inputmode="numeric" placeholder="请输入支付密码">'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcRpCreate">生成并写标签</button></div>'
            + '<p class="v114-note">红包凭证由服务端签发，领取时服务端校验；未领取按规则过期退回。</p>'
            + '</div></div>');
          panel.querySelector('#nfcRpCreate').onclick = function () {
            var amount = Number(panel.querySelector('#nfcRpAmount').value);
            var greeting = panel.querySelector('#nfcRpGreeting').value.trim();
            var payPw = panel.querySelector('#nfcRpPayPw').value;
            if (!amount || amount <= 0) { statusBox(statusEl, '请输入正确金额', 'err'); return; }
            if (!payPw) { statusBox(statusEl, '请输入支付密码', 'err'); return; }
            statusBox(statusEl, '正在生成红包凭证…');
            api2('/api/nfc/redpacket/create', { method: 'POST',
              body: { amount: amount, greeting: greeting, pay_password: payPw } })
              .then(function (d) {
                var payload = (d && d.payload) || encodeNfcPayload({ v: 1, kind: 'redpacket',
                  token: (d && d.token) || '', exp: (d && d.expires_at) || 0 });
                return writeFlow(payload, '红包 ' + amount + ' 元', 'redpacket');
              })
              .catch(function (e) { statusBox(statusEl, '生成红包失败：' + (e.message || e), 'err'); });
          };
        } else if (act === 'checkin') {
          panelHtml('<div class="v114-sec">打卡</div><div class="v114-card"><div class="v114-form">'
            + '<label>打卡点名称（生成标签时）</label><input id="nfcCkLabel" maxlength="30" placeholder="例如：公司前台">'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcCkIssue">生成打卡标签</button>'
            + '<button type="button" class="v114-btn line" id="nfcCkRead">碰标签打卡</button></div>'
            + '</div></div>');
          panel.querySelector('#nfcCkIssue').onclick = function () {
            var label = panel.querySelector('#nfcCkLabel').value.trim() || '打卡点';
            api2('/api/nfc/checkin/issue', { method: 'POST', body: { label: label } })
              .then(function (d) {
                var payload = (d && d.payload) || encodeNfcPayload({ v: 1, kind: 'checkin',
                  token: (d && d.token) || '', label: label });
                return writeFlow(payload, '打卡 · ' + label, 'checkin');
              })
              .catch(function (e) { statusBox(statusEl, '生成打卡标签失败：' + (e.message || e), 'err'); });
          };
          panel.querySelector('#nfcCkRead').onclick = function () {
            nfcStartRead(function (obj) {
              if (obj && obj.kind === 'checkin') doCheckin(obj, statusEl);
              else dispatchNfcObject(obj, statusEl);
            }, statusEl, '请碰打卡标签…');
          };
        } else if (act === 'music') {
          panelHtml('<div class="v114-sec">传音乐</div><div class="v114-card"><div class="v114-form">'
            + '<label>歌曲/歌单标题</label><input id="nfcMuTitle" maxlength="60" placeholder="例如：我的歌单">'
            + '<label>链接（小聊音乐或任意音乐链接）</label><input id="nfcMuUrl" placeholder="https://…">'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcMuWrite">写音乐标签</button></div>'
            + '<p class="v114-note">标签只存链接，不存音频文件；对方碰一下打开播放。</p>'
            + '</div></div>');
          panel.querySelector('#nfcMuWrite').onclick = function () {
            var title = panel.querySelector('#nfcMuTitle').value.trim();
            var url = panel.querySelector('#nfcMuUrl').value.trim();
            if (!url) { statusBox(statusEl, '请输入音乐链接', 'err'); return; }
            writeFlow(encodeNfcPayload({ v: 1, kind: 'music', title: title, url: url }),
              '音乐 · ' + (title || url), 'music');
          };
        } else if (act === 'file') {
          panelHtml('<div class="v114-sec">传照片/文件</div><div class="v114-card"><div class="v114-form">'
            + '<label>选择文件</label><input id="nfcFileInput" type="file">'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcFileWrite">写文件标签</button>'
            + '<button type="button" class="v114-btn line" id="nfcFileBt">改用蓝牙快传</button></div>'
            + '<p class="v114-note">普通标签只有几百字节：小文本/小文件可直写；照片等大文件只写索引并提示蓝牙传输。</p>'
            + '</div></div>');
          var chosen = null;
          panel.querySelector('#nfcFileInput').onchange = function (e) { chosen = e.target.files[0] || null; };
          panel.querySelector('#nfcFileBt').onclick = function () {
            openBtPage(chosen ? { file: chosen } : null);
          };
          panel.querySelector('#nfcFileWrite').onclick = function () {
            if (!chosen) { statusBox(statusEl, '请先选择文件', 'err'); return; }
            if (chosen.size > 420) {
              statusBox(statusEl, '文件 ' + Math.round(chosen.size / 1024) + 'KB，远超 NFC 标签容量。已为你准备蓝牙快传。', 'err');
              openBtPage({ file: chosen });
              return;
            }
            chosen.arrayBuffer().then(function (buf) {
              var payload = encodeNfcPayload({ v: 1, kind: 'file', name: chosen.name,
                mime: chosen.type, size: chosen.size,
                data_b64: b64Encode(new Uint8Array(buf)) });
              return writeFlow(payload, '文件 · ' + chosen.name, 'file');
            }).catch(function () { statusBox(statusEl, '读取文件失败', 'err'); });
          };
        } else if (act === 'handover') {
          panelHtml('<div class="v114-sec">NFC 握手蓝牙快传</div><div class="v114-card"><div class="v114-form">'
            + '<p class="v114-note">把你的蓝牙标识写到标签/手机，对方碰一下即可在蓝牙页找到你并快传大文件。</p>'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcHoWrite">写握手标签</button>'
            + '<button type="button" class="v114-btn line" id="nfcHoRead">碰标签握手</button></div>'
            + '</div></div>');
          panel.querySelector('#nfcHoWrite').onclick = function () {
            var bt = btState();
            writeFlow(encodeNfcPayload({ v: 1, kind: 'bt_handover',
              ephemeral_id: btEphemeralId(), nickname: meInfo().nickname,
              model: bt.model || '', uid: meInfo().id }), '蓝牙握手 · ' + meInfo().nickname, 'bt_handover');
          };
          panel.querySelector('#nfcHoRead').onclick = function () {
            nfcStartRead(function (obj) { dispatchNfcObject(obj, statusEl); }, statusEl, '请碰对方的握手标签…');
          };
        } else if (act === 'theme') {
          var colors = [['graphite', '石墨黑'], ['blue', '海盐蓝'], ['green', '薄荷绿'],
            ['pink', '樱花粉'], ['purple', '葡萄紫'], ['orange', '活力橙']];
          panelHtml('<div class="v114-sec">切主题标签</div><div class="v114-card"><div class="v114-form">'
            + '<label>主题色</label><select id="nfcThemeColor">'
            + colors.map(function (c) { return '<option value="' + c[0] + '">' + c[1] + '</option>'; }).join('')
            + '</select><label>模式</label><select id="nfcThemeMode">'
            + '<option value="light">浅色</option><option value="dark">深色</option></select>'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcThemeWrite">写主题标签</button></div>'
            + '</div></div>');
          panel.querySelector('#nfcThemeWrite').onclick = function () {
            var color = panel.querySelector('#nfcThemeColor').value;
            var mode = panel.querySelector('#nfcThemeMode').value;
            writeFlow(encodeNfcPayload({ v: 1, kind: 'theme', color_id: color, mode: mode }),
              '主题 · ' + color + '/' + mode, 'theme');
          };
        } else if (act === 'wifi') {
          panelHtml('<div class="v114-sec">连 WiFi 标签</div><div class="v114-card"><div class="v114-form">'
            + '<label>WiFi 名称（SSID）</label><input id="nfcWifiSsid" maxlength="32">'
            + '<label>密码</label><input id="nfcWifiPw" type="password">'
            + '<label>加密方式</label><select id="nfcWifiSec">'
            + '<option value="WPA">WPA/WPA2</option><option value="WEP">WEP</option>'
            + '<option value="nopass">无密码</option></select>'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcWifiWrite">写 WiFi 标签</button></div>'
            + '<p class="v114-note">注意：WiFi 密码会明文存在标签里，任何人碰一下都能读到，只建议放访客网络。</p>'
            + '</div></div>');
          panel.querySelector('#nfcWifiWrite').onclick = function () {
            var ssid = panel.querySelector('#nfcWifiSsid').value.trim();
            if (!ssid) { statusBox(statusEl, '请输入 WiFi 名称', 'err'); return; }
            writeFlow(encodeNfcPayload({ v: 1, kind: 'wifi', ssid: ssid,
              password: panel.querySelector('#nfcWifiPw').value,
              security: panel.querySelector('#nfcWifiSec').value }),
              'WiFi · ' + ssid, 'wifi');
          };
        } else if (act === 'profile') {
          panelHtml('<div class="v114-sec">我的主页标签</div><div class="v114-card"><div class="v114-form">'
            + '<p class="v114-note">对方碰一下打开你的小聊主页。</p>'
            + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="nfcProfileWrite">写主页标签</button></div>'
            + '</div></div>');
          panel.querySelector('#nfcProfileWrite').onclick = function () {
            writeFlow(encodeNfcPayload({ v: 1, kind: 'profile', uid: meInfo().id,
              nickname: meInfo().nickname, url: location.origin + '/?user=' + meInfo().id }),
              '主页 · ' + meInfo().nickname, 'profile');
          };
        } else if (act === 'tags') {
          renderTagManager(panel, statusEl);
        }
      };
    });
  }
  function renderTagManager(panel, statusEl) {
    panel.innerHTML = '<div class="v114-sec">标签管理</div>'
      + '<div class="v114-status">容量提示：普通 NTAG213 约 144 字节、NTAG215 约 504 字节、NTAG216 约 888 字节；'
      + '小聊载荷含校验签，名片/红包约 120–220 字节，建议用 NTAG215 以上。</div>'
      + '<div class="v114-card" id="nfcTagList"><div class="v114-empty">加载中…</div></div>'
      + '<div class="v114-btnrow"><button type="button" class="v114-btn line" id="nfcTagsClear">清空记录</button></div>';
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    function draw(serverList) {
      var list = (serverList && serverList.length) ? serverList : localTags();
      var box = panel.querySelector('#nfcTagList');
      if (!box) return;
      if (!list.length) {
        box.innerHTML = '<div class="v114-empty">还没有写过标签。写一张名片或红包标签后会记录在这里。</div>';
        return;
      }
      box.innerHTML = list.map(function (t, i) {
        var when = t.created_at ? new Date(t.created_at).toLocaleString() : '';
        return '<div class="v114-row" style="cursor:default"><span class="v114-ric">' + icon('tag', 20) + '</span>'
          + '<span class="v114-row-main"><b>' + esc(t.label || t.kind || '标签') + '</b>'
          + '<span>' + esc(t.kind || '') + ' · ' + (t.size || 0) + ' 字节 · ' + esc(when) + '</span></span>'
          + '<button type="button" class="v114-btn small line" data-del-tag="' + i + '">删除</button></div>';
      }).join('');
      box.querySelectorAll('[data-del-tag]').forEach(function (b) {
        b.onclick = function () {
          var t = list[Number(b.getAttribute('data-del-tag'))];
          var done = function () {
            lsSet('xc_v114_nfc_tags', JSON.stringify(localTags().filter(function (x) {
              return String(x.id) !== String(t.id);
            })));
            renderTagManager(panel, statusEl);
          };
          if (t && t.id && String(t.id).indexOf('local-') !== 0 && token()) {
            api2('/api/nfc/tags/' + encodeURIComponent(t.id), { method: 'DELETE' })
              .then(done).catch(done);
          } else done();
        };
      });
    }
    if (token()) {
      api2('/api/nfc/tags?page=1&size=50').then(function (d) {
        draw((d && (d.list || d.tags)) || []);
      }).catch(function () { draw(null); });
    } else draw(null);
    panel.querySelector('#nfcTagsClear').onclick = function () {
      confirmSheet('清空标签记录', '<p>只清记录，不影响已写好的实体标签。确定清空吗？</p>', '清空', '取消')
        .then(function (ok) {
          if (!ok) return;
          lsSet('xc_v114_nfc_tags', '[]');
          if (token()) {
            api2('/api/nfc/tags/clear', { method: 'POST', body: {} }).catch(function () {});
          }
          renderTagManager(panel, statusEl);
          statusBox(statusEl, '标签记录已清空。', 'ok');
        });
    };
  }

  /* ================= 4) 蓝牙模块 ================= */
  var btCfg = null, btCfgAt = 0;
  var btDevices = {};        /* address -> {address,name,nickname,model,rssi,ephemeral_id,user} */
  var btScanning = false, btAdvertising = false;
  var btTransfer = null;     /* 当前发送任务 */
  var btChatPeer = null;
  function btEphemeralId() {
    var id = lsGet('xc_v114_bt_ephemeral');
    if (!id) {
      id = 'xcbt-' + sha256Hex(String(Date.now()) + Math.random() + uid()).slice(0, 16);
      lsSet('xc_v114_bt_ephemeral', id);
    }
    return id;
  }
  function btState() {
    var st = bridgeJson('btState');
    if (st) return st;
    return { supported: !!navigator.bluetooth, enabled: null, webBluetooth: !!navigator.bluetooth,
      permissions: {}, note: navigator.bluetooth ? '网页版 Web Bluetooth（仅 BLE）' : '当前环境不支持蓝牙' };
  }
  function fetchBtConfig() {
    if (btCfg && Date.now() - btCfgAt < 60000) return Promise.resolve(btCfg);
    return api2('/api/bluetooth/config').then(function (d) {
      btCfg = d || {}; btCfgAt = Date.now(); return btCfg;
    }).catch(function () {
      btCfg = { enabled: true, switches: {}, max_file_mb: 200, chunk_kb: 16 };
      btCfgAt = Date.now();
      return btCfg;
    });
  }
  function btSwitchOn(key) {
    if (!btCfg) return true;
    if (btCfg.enabled === false || btCfg.enabled === 0) return false;
    var sw = btCfg.switches || {};
    return !(sw[key] === false || sw[key] === 0);
  }
  function btLog(action, result, detail) {
    if (!token()) return;
    api2('/api/bluetooth/log', { method: 'POST',
      body: { action: action, result: result || '', detail: detail || '' } }).catch(function () {});
  }
  function btPresencePublish() {
    if (!token()) return;
    var st = btState();
    api2('/api/bluetooth/presence', { method: 'POST', body: {
      ephemeral_id: btEphemeralId(), nickname: meInfo().nickname, model: st.model || '' } })
      .catch(function () {});
  }
  function btResolveUsers() {
    var ids = Object.keys(btDevices).map(function (a) { return btDevices[a].ephemeral_id; })
      .filter(Boolean);
    if (!ids.length || !token()) return;
    api2('/api/bluetooth/presence?ids=' + encodeURIComponent(ids.join(',')))
      .then(function (d) {
        var users = (d && (d.users || d.list)) || [];
        users.forEach(function (u) {
          Object.keys(btDevices).forEach(function (a) {
            if (btDevices[a].ephemeral_id === u.ephemeral_id) btDevices[a].user = u;
          });
        });
        renderBtDevices();
      }).catch(function () {});
  }
  function btHandover(obj, statusEl) {
    statusBox(statusEl, '已握手：' + (obj.nickname || '对方') + '，正在打开蓝牙页…', 'ok');
    if (obj.ephemeral_id) {
      btDevices['handover:' + obj.ephemeral_id] = { address: '', ephemeral_id: obj.ephemeral_id,
        nickname: obj.nickname || '', model: obj.model || '', viaNfc: true };
    }
    setTimeout(function () { openBtPage(); }, 500);
  }
  /* 原生回调：window.__xcBtEvent(jsonString)
     device/paired/state/transfer_progress/transfer_ack/incoming/
     transfer_done/transfer_fail/chat/audio/media_key */
  window.__xcBtEvent = function (json) {
    var d = json;
    if (typeof json === 'string') { try { d = JSON.parse(json); } catch (e) { return; } }
    if (!d) return;
    if (d.type === 'device') {
      var key = d.address || ('eph:' + d.ephemeral_id);
      btDevices[key] = Object.assign(btDevices[key] || {}, d);
      renderBtDevices();
    } else if (d.type === 'scan_done') {
      btScanning = false;
      renderBtDevices();
      btResolveUsers();
    } else if (d.type === 'incoming') {
      onBtIncoming(d);
    } else if (d.type === 'transfer_progress' || d.type === 'transfer_ack') {
      onBtProgress(d);
    } else if (d.type === 'transfer_done') {
      onBtTransferDone(d);
    } else if (d.type === 'transfer_fail') {
      onBtTransferFail(d);
    } else if (d.type === 'chat') {
      onBtChat(d);
    } else if (d.type === 'audio') {
      renderBtAudio(d);
    } else if (d.type === 'media_key') {
      onBtMediaKey(d.action);
    }
  };
  function onBtMediaKey(action) {
    /* 线控切歌接音乐播放器：走 music113 约定的桥事件通道 */
    var map = { play: 'play', pause: 'pause', next: 'next', prev: 'prev',
      play_pause: 'play', stop: 'stop' };
    var act = map[action] || action;
    if (typeof window.__xcMusicBridgeEvent === 'function') {
      try { window.__xcMusicBridgeEvent(JSON.stringify({ type: act })); return; } catch (e) {}
    }
    try {
      window.dispatchEvent(new CustomEvent('xc-music-event', { detail: { type: act } }));
    } catch (e) {}
  }
  window.__xcBtMediaKey = onBtMediaKey;

  function btLocalMusic() { return lsJson('xc_v114_bt_music', []); }
  function onBtIncoming(d) {
    var sizeMb = d.size ? (d.size / 1048576).toFixed(1) + 'MB' : '';
    confirmSheet('蓝牙文件接收',
      '<p><b>' + esc(d.from_name || '附近设备') + '</b> 想发给你：</p>'
      + '<p>' + esc(d.name || '文件') + (sizeMb ? '（' + sizeMb + '）' : '') + '</p>'
      + '<p>文件只存本机 App 目录，不上云。接收吗？</p>',
      '接收', '拒绝').then(function (ok) {
      bridgeCall('btAccept', d.transfer_id || '', ok);
      btLog('receive', ok ? 'accept' : 'reject', d.name || '');
      var el = $('btStatus');
      statusBox(el, ok ? '正在接收：' + (d.name || '') : '已拒绝接收。', ok ? '' : 'err');
    });
  }
  function onBtProgress(d) {
    var bar = $('btProgBar'), txt = $('btProgText');
    var pct = d.total ? Math.round((d.done || 0) * 100 / d.total) : (d.percent || 0);
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = (d.direction === 'in' ? '接收中 ' : '发送中 ') + pct + '%'
      + (d.name ? ' · ' + d.name : '');
    if (btTransfer && d.transfer_id === btTransfer.id && d.bitmap) {
      btTransfer.ackBitmap = d.bitmap;
    }
  }
  function onBtTransferDone(d) {
    var el = $('btStatus');
    var isMusic = /^audio\//.test(d.mime || '') || /\.(mp3|flac|wav|aac|m4a|ogg)$/i.test(d.name || '');
    if (d.direction === 'in' && isMusic) {
      var list = btLocalMusic();
      list.unshift({ name: d.name, path: d.path, size: d.size, at: Date.now() });
      lsSet('xc_v114_bt_music', JSON.stringify(list.slice(0, 100)));
      statusBox(el, '接收完成，音乐已加入本地列表：' + (d.name || ''), 'ok');
      renderBtLocalMusic();
    } else {
      statusBox(el, (d.direction === 'in' ? '接收完成：' : '发送完成：') + (d.name || '')
        + (d.path ? '（已存 App 目录）' : ''), 'ok');
    }
    if (btTransfer && d.transfer_id === btTransfer.id) btTransfer = null;
    btLog(d.direction === 'in' ? 'receive' : 'send', 'done', d.name || '');
  }
  function onBtTransferFail(d) {
    statusBox($('btStatus'), '传输失败：' + (d.msg || '连接中断，可断点续传重试'), 'err');
    if (btTransfer && d.transfer_id === btTransfer.id) btTransfer.failed = true;
    btLog('transfer', 'fail', d.msg || '');
  }
  function btChatHistory(peer) {
    var all = lsJson('xc_v114_bt_chat', {});
    return all[peer] || [];
  }
  function btChatSave(peer, msg) {
    var all = lsJson('xc_v114_bt_chat', {});
    all[peer] = (all[peer] || []).concat([msg]).slice(-200);
    lsSet('xc_v114_bt_chat', JSON.stringify(all));
  }
  function onBtChat(d) {
    var peer = d.address || d.from_name || 'unknown';
    btChatSave(peer, { from: 'peer', text: d.text || '', at: Date.now(), name: d.from_name || '' });
    if (btChatPeer === peer) renderBtChatLog();
    else toast2('蓝牙离线消息：' + (d.text || '').slice(0, 30));
  }
  function renderBtChatLog() {
    var box = $('btChatLog');
    if (!box || !btChatPeer) return;
    var list = btChatHistory(btChatPeer);
    box.innerHTML = list.length ? list.map(function (m) {
      return '<div class="v114-bubble' + (m.from === 'me' ? ' me' : '') + '">'
        + esc(m.text) + '<small>' + new Date(m.at).toLocaleTimeString() + '</small></div>';
    }).join('') : '<div class="v114-empty">还没有离线消息。蓝牙直连聊天只存本机，不上云。</div>';
    box.scrollTop = box.scrollHeight;
  }
  function renderBtLocalMusic() {
    var box = $('btLocalMusic');
    if (!box) return;
    var list = btLocalMusic();
    if (!list.length) {
      box.innerHTML = '<div class="v114-empty">暂无蓝牙接收的音乐。接收到的音频会自动出现在这里。</div>';
      return;
    }
    box.innerHTML = list.map(function (m, i) {
      return '<div class="v114-row" style="cursor:default"><span class="v114-ric">' + icon('music', 20) + '</span>'
        + '<span class="v114-row-main"><b>' + esc(m.name) + '</b><span>'
        + (m.size ? (m.size / 1048576).toFixed(1) + 'MB · ' : '')
        + new Date(m.at).toLocaleString() + '</span></span>'
        + '<button type="button" class="v114-btn small" data-bt-play="' + i + '">播放</button></div>';
    }).join('');
    box.querySelectorAll('[data-bt-play]').forEach(function (b) {
      b.onclick = function () {
        var m = btLocalMusic()[Number(b.getAttribute('data-bt-play'))];
        playBtMusic(m);
      };
    });
  }
  function playBtMusic(m) {
    if (!m || !m.path) return;
    var el = $('btStatus');
    statusBox(el, '正在读取本地音乐…');
    /* 分片读回组 blob 播放（大文件上限提示，避免内存爆） */
    if (m.size && m.size > 60 * 1048576) {
      statusBox(el, '文件过大，暂不支持在页内播放，已存 App 目录。', 'err');
      return;
    }
    var chunks = [], offset = 0, step = 262144;
    (function next() {
      var r = bridgeJson('btReadChunk', m.path, offset, step);
      if (!r || r.error) { statusBox(el, '读取失败：' + ((r && r.error) || '原生桥不可用'), 'err'); return; }
      if (r.data) chunks.push(b64Decode(r.data));
      offset += r.length || 0;
      if (!r.eof && r.length) return next();
      var blob = new Blob(chunks, { type: 'audio/mpeg' });
      var audio = $('btAudioEl') || document.createElement('audio');
      audio.id = 'btAudioEl'; audio.controls = true;
      audio.style.width = '100%'; audio.style.marginTop = '10px';
      var host = $('btLocalMusic');
      if (host && !audio.parentNode) host.parentNode.appendChild(audio);
      audio.src = URL.createObjectURL(blob);
      audio.play().catch(function () {});
      statusBox(el, '正在播放：' + m.name, 'ok');
    })();
  }
  function renderBtDevices() {
    var box = $('btDeviceList');
    if (!box) return;
    var list = Object.keys(btDevices).map(function (k) { return btDevices[k]; });
    list.sort(function (a, b) { return (b.rssi || -999) - (a.rssi || -999); });
    if (!list.length) {
      box.innerHTML = '<div class="v114-empty">'
        + (btScanning ? '正在扫描附近的小聊用户…' : '还没有发现设备。点「扫描附近用户」，对方也要打开小聊蓝牙页。')
        + '</div>';
      return;
    }
    box.innerHTML = list.map(function (d, i) {
      var name = (d.user && (d.user.nickname || d.user.username)) || d.nickname || d.name || '附近设备';
      var sub = [d.model || '', d.rssi != null ? '信号 ' + d.rssi + 'dBm' : '',
        d.viaNfc ? 'NFC 握手' : '', d.paired ? '已配对' : ''].filter(Boolean).join(' · ');
      return '<div class="v114-row" style="cursor:default"><span class="v114-ric">' + icon('bt', 20) + '</span>'
        + '<span class="v114-row-main"><b>' + esc(name) + '</b><span>' + esc(sub || d.address || '') + '</span></span>'
        + '<button type="button" class="v114-btn small line" data-bt-chat="' + i + '">聊天</button>'
        + '<button type="button" class="v114-btn small" data-bt-send="' + i + '">发文件</button></div>';
    }).join('');
    box.querySelectorAll('[data-bt-send]').forEach(function (b) {
      b.onclick = function () {
        var d = list[Number(b.getAttribute('data-bt-send'))];
        var sel = $('btPeerAddr');
        if (sel) sel.value = d.address || '';
        var label = $('btPeerLabel');
        if (label) label.textContent = '接收方：' + (d.nickname || d.name || d.address || '');
        var f = $('btFileInput');
        if (f) f.click();
      };
    });
    box.querySelectorAll('[data-bt-chat]').forEach(function (b) {
      b.onclick = function () {
        var d = list[Number(b.getAttribute('data-bt-chat'))];
        btChatPeer = d.address || d.ephemeral_id || '';
        var label = $('btChatPeerLabel');
        if (label) label.textContent = '与 ' + (d.nickname || d.name || '附近设备') + ' 离线聊天（只存本机）';
        renderBtChatLog();
        var inp = $('btChatInput');
        if (inp) inp.focus();
      };
    });
  }
  function renderBtAudio(d) {
    var box = $('btAudioBox');
    if (!box) return;
    d = d || bridgeJson('btAudioState') || {};
    var devs = d.devices || [];
    box.innerHTML = '<div class="v114-status' + (devs.length ? ' ok' : '') + '">'
      + (devs.length
        ? '已连接音频设备：' + devs.map(function (x) { return esc(x.name || x.type || '蓝牙音频'); }).join('、')
          + '。音乐/通话声音会优先走蓝牙；线控播放/暂停/切歌已接音乐播放器。'
        : '未检测到蓝牙耳机/音箱。连接后这里会显示，声音自动切到蓝牙输出。')
      + (d.output ? '<br>当前输出：' + esc(d.output) : '')
      + '</div>'
      + '<div class="v114-btnrow"><button type="button" class="v114-btn line" id="btAudioSettings">蓝牙设置</button>'
      + '<button type="button" class="v114-btn line" id="btSpeakerToggle">'
      + (d.speakerOn ? '切回听筒/耳机' : '切到扬声器') + '</button></div>';
    var sBtn = box.querySelector('#btAudioSettings');
    if (sBtn) sBtn.onclick = function () { bridgeCall('btOpenSettings'); };
    var spBtn = box.querySelector('#btSpeakerToggle');
    if (spBtn) spBtn.onclick = function () {
      bridgeCall('btSetSpeaker', !d.speakerOn);
      setTimeout(function () { renderBtAudio(); }, 400);
    };
  }
  function btOnPageClose() {
    var prefs = lsJson('xc_v114_bt_prefs', {});
    if (!prefs.keepScan && btScanning) { bridgeCall('btScanStop'); btScanning = false; }
    if (!prefs.keepAdvertise && btAdvertising) {
      bridgeCall('btAdvertiseStop'); btAdvertising = false;
    }
  }
  /* 发送文件：JS 切分 → 原生 RFCOMM 加密帧；暂停/取消/断点续传
     （重连后原生回 ACK 位图，JS 只补发未确认分片） */
  function btSendFileFlow(file, address, statusEl) {
    if (!file) { statusBox(statusEl, '请先选择文件', 'err'); return; }
    if (!address) { statusBox(statusEl, '请先在上方选择接收方（点设备右侧「发文件」）', 'err'); return; }
    var maxMb = (btCfg && btCfg.max_file_mb) || 200;
    if (file.size > maxMb * 1048576) {
      statusBox(statusEl, '文件超过蓝牙传输上限 ' + maxMb + 'MB', 'err');
      return;
    }
    file.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var chunkSize = ((btCfg && btCfg.chunk_kb) || 16) * 1024;
      var chunks = splitChunks(bytes, chunkSize);
      var hash = sha256Hex(bytes);
      /* 确定性 ID：同一文件重传/断线重连命中接收方已收位图，断点续传 */
      var transferId = 'bt-' + hash.slice(0, 20);
      btTransfer = { id: transferId, address: address, name: file.name,
        paused: false, cancelled: false, ackBitmap: null, chunks: chunks };
      var meta = { transfer_id: transferId, address: address, name: file.name,
        mime: file.type || 'application/octet-stream', size: file.size,
        sha256: hash, total_chunks: chunks.length, chunk_size: chunkSize,
        from_name: meInfo().nickname, ephemeral_id: btEphemeralId() };
      if (!bridgeHas('btSendFile')) {
        statusBox(statusEl, '当前环境不支持蓝牙文件传输（需小聊 App + 蓝牙权限）。', 'err');
        btTransfer = null;
        return;
      }
      bridgeCall('btSendFile', JSON.stringify(meta));
      statusBox(statusEl, '正在连接对方并发送：' + file.name + '（' + chunks.length + ' 片）');
      btLog('send', 'start', file.name);
      var idx = 0;
      (function pump() {
        if (!btTransfer || btTransfer.id !== transferId) return;
        if (btTransfer.cancelled) {
          bridgeCall('btCancel', transferId);
          statusBox(statusEl, '已取消发送。', 'err');
          btTransfer = null;
          return;
        }
        if (btTransfer.paused) { setTimeout(pump, 400); return; }
        /* 跳过对方已确认分片（断点续传） */
        while (idx < chunks.length && btTransfer.ackBitmap
          && bitmapHas(btTransfer.ackBitmap, idx)) idx++;
        if (idx >= chunks.length) {
          bridgeCall('btSendDone', transferId);
          statusBox(statusEl, '分片已发完，等待对方校验确认…');
          return;
        }
        var c = chunks[idx++];
        bridgeCall('btSendChunk', transferId, c.seq, c.total, c.data);
        var bar = $('btProgBar'), txt = $('btProgText');
        var pct = Math.round(idx * 100 / chunks.length);
        if (bar) bar.style.width = pct + '%';
        if (txt) txt.textContent = '发送中 ' + pct + '% · ' + file.name;
        setTimeout(pump, 0);
      })();
    }).catch(function () { statusBox(statusEl, '读取文件失败', 'err'); });
  }

  function openBtPage(opts) {
    opts = opts || {};
    var st = btState();
    var prefs = lsJson('xc_v114_bt_prefs', { autoReconnect: true, keepScan: false, keepAdvertise: false });
    var banner = st.supported
      ? (st.enabled === false
        ? '<div class="v114-banner warn">' + icon('bt', 30) + '<div><b>蓝牙未开启</b><span>打开蓝牙后才能扫描附近用户、传文件。</span></div></div>'
          + '<button type="button" class="v114-btn" id="btEnable" style="margin-bottom:12px">开启蓝牙</button>'
        : '<div class="v114-banner">' + icon('bt', 30) + '<div><b>蓝牙</b><span>扫描附近小聊用户、免流量传文件、离线聊天。传输走加密直连，不上云。</span></div></div>')
      : '<div class="v114-banner warn">' + icon('bt', 30) + '<div><b>本机不支持蓝牙</b><span>'
        + (inApp() ? '这台手机没有蓝牙硬件。' : '当前浏览器不支持 Web Bluetooth，请在小聊 App 里使用完整蓝牙功能。')
        + '</span></div></div>';
    var body = banner
      + '<div class="v114-status" id="btStatus" style="display:none"></div>'
      + '<div class="v114-sec">附近的小聊用户</div>'
      + '<div class="v114-btnrow" style="margin:0 0 10px">'
      + '<button type="button" class="v114-btn" id="btScanBtn">扫描附近用户</button>'
      + '<button type="button" class="v114-btn line" id="btAdvBtn">让附近人发现我</button></div>'
      + '<div class="v114-card" id="btDeviceList"></div>'
      + '<div class="v114-sec">配对记录</div><div class="v114-card" id="btPairedList">'
      + '<div class="v114-empty">加载中…</div></div>'
      + '<div class="v114-sec">文件传输</div><div class="v114-card"><div class="v114-form">'
      + '<div id="btPeerLabel" class="v114-note" style="padding:0">接收方：未选择（点上方设备「发文件」）</div>'
      + '<input type="hidden" id="btPeerAddr">'
      + '<label>选择文件</label><input id="btFileInput" type="file">'
      + '<div class="v114-prog"><i id="btProgBar" style="width:0%"></i></div>'
      + '<div id="btProgText" class="v114-note" style="padding:0"></div>'
      + '<div class="v114-btnrow"><button type="button" class="v114-btn" id="btSendBtn">开始发送</button>'
      + '<button type="button" class="v114-btn line" id="btPauseBtn">暂停</button>'
      + '<button type="button" class="v114-btn line" id="btCancelBtn">取消</button></div>'
      + '<p class="v114-note">分片加密传输 + 哈希校验；中断后重连可断点续传，只补未收到的分片。接收文件存 App 目录，音乐自动入本地列表。</p>'
      + '</div></div>'
      + '<div class="v114-sec">蓝牙收到的音乐</div><div class="v114-card" id="btLocalMusic"></div>'
      + '<div class="v114-sec">耳机 / 音箱</div><div id="btAudioBox"></div>'
      + '<div class="v114-sec">离线临时聊天</div><div class="v114-card"><div class="v114-form">'
      + '<div id="btChatPeerLabel" class="v114-note" style="padding:0">先在上方点设备「聊天」。无网也能聊，只存本机、不上云。</div>'
      + '<div class="v114-chatlog" id="btChatLog"></div>'
      + '<div class="v114-btnrow"><input id="btChatInput" placeholder="输入消息" style="flex:1;height:44px;border:1px solid var(--border,#dcdfe5);border-radius:11px;padding:0 12px;font-size:15px">'
      + '<button type="button" class="v114-btn small" id="btChatSend" style="height:44px">发送</button></div>'
      + '</div></div>'
      + '<div class="v114-sec">断开策略</div><div class="v114-card">'
      + '<div class="v114-row" style="cursor:default"><span class="v114-row-main"><b>断开自动重连</b>'
      + '<span>传输中断后自动重连并断点续传</span></span>'
      + '<label class="v114-switch"><input type="checkbox" id="btPrefReconnect"'
      + (prefs.autoReconnect ? ' checked' : '') + '><i></i></label></div>'
      + '<div class="v114-row" style="cursor:default"><span class="v114-row-main"><b>离开页面继续扫描</b>'
      + '<span>关闭则离开蓝牙页自动停扫描，省电</span></span>'
      + '<label class="v114-switch"><input type="checkbox" id="btPrefKeepScan"'
      + (prefs.keepScan ? ' checked' : '') + '><i></i></label></div>'
      + '<div class="v114-row" style="cursor:default"><span class="v114-row-main"><b>离开页面继续被发现</b>'
      + '<span>关闭则离开蓝牙页自动停广播</span></span>'
      + '<label class="v114-switch"><input type="checkbox" id="btPrefKeepAdv"'
      + (prefs.keepAdvertise ? ' checked' : '') + '><i></i></label></div>'
      + '</div>'
      + '<div class="v114-note">隐私：广播只含昵称/型号与临时标识，不含手机号；文件与离线聊天只在本机与对方设备之间传输。</div>';
    var page = openPage('v114BtPage', '蓝牙', body);
    var statusEl = page.querySelector('#btStatus');
    renderBtDevices();
    renderBtLocalMusic();
    renderBtAudio();
    renderBtChatLog();
    fetchBtConfig().then(function () {
      if (btCfg && (btCfg.enabled === false || btCfg.enabled === 0)) {
        statusBox(statusEl, '平台已关闭蓝牙功能。', 'err');
      }
    });
    /* 配对记录 */
    var paired = bridgeJson('btPaired');
    var pairedBox = page.querySelector('#btPairedList');
    if (paired && paired.devices && paired.devices.length) {
      paired.devices.forEach(function (d) {
        btDevices[d.address] = Object.assign(btDevices[d.address] || {}, d, { paired: true });
      });
      pairedBox.innerHTML = paired.devices.map(function (d) {
        return '<div class="v114-row" style="cursor:default"><span class="v114-ric">' + icon('bt', 20) + '</span>'
          + '<span class="v114-row-main"><b>' + esc(d.name || d.address) + '</b><span>'
          + esc(d.address || '') + (d.audio ? ' · 音频设备' : '') + '</span></span>'
          + '<span class="v114-tag on">已配对</span></div>';
      }).join('');
      renderBtDevices();
    } else {
      pairedBox.innerHTML = '<div class="v114-empty">暂无配对记录。扫描到附近用户后点「发文件/聊天」会自动配对。</div>';
    }
    var enableBtn = page.querySelector('#btEnable');
    if (enableBtn) enableBtn.onclick = function () {
      if (bridgeHas('btEnable')) bridgeCall('btEnable');
      else bridgeCall('btOpenSettings');
    };
    var scanBtn = page.querySelector('#btScanBtn');
    scanBtn.onclick = function () {
      if (!btSwitchOn('scan')) { statusBox(statusEl, '平台已关闭蓝牙扫描。', 'err'); return; }
      if (btScanning) {
        bridgeCall('btScanStop'); btScanning = false;
        scanBtn.textContent = '扫描附近用户';
        return;
      }
      if (!bridgeHas('btScan')) {
        if (navigator.bluetooth && navigator.bluetooth.requestDevice) {
          navigator.bluetooth.requestDevice({ acceptAllDevices: true })
            .then(function (dev) {
              btDevices[dev.id] = { address: dev.id, name: dev.name || '蓝牙设备' };
              renderBtDevices();
            }).catch(function () { statusBox(statusEl, '未选择设备或浏览器拒绝蓝牙。', 'err'); });
        } else {
          statusBox(statusEl, '当前环境不支持蓝牙扫描，请在小聊 App 里使用。', 'err');
        }
        return;
      }
      bridgeCall('btScan');
      btScanning = true;
      scanBtn.textContent = '停止扫描';
      statusBox(statusEl, '正在扫描附近的小聊用户…');
      btPresencePublish();
      setTimeout(function () {
        if (btScanning) { btScanning = false; scanBtn.textContent = '扫描附近用户'; btResolveUsers(); }
      }, 15000);
    };
    var advBtn = page.querySelector('#btAdvBtn');
    advBtn.onclick = function () {
      if (btAdvertising) {
        bridgeCall('btAdvertiseStop'); btAdvertising = false;
        advBtn.textContent = '让附近人发现我';
        return;
      }
      if (!bridgeHas('btAdvertise')) {
        statusBox(statusEl, '当前环境不支持蓝牙广播，请在小聊 App 里使用。', 'err');
        return;
      }
      bridgeCall('btAdvertise', JSON.stringify({
        ephemeral_id: btEphemeralId(), nickname: meInfo().nickname,
        model: btState().model || '' }));
      btAdvertising = true;
      advBtn.textContent = '停止被发现';
      btPresencePublish();
      statusBox(statusEl, '已开启广播，附近的小聊用户扫描时能看到你。', 'ok');
    };
    var chosenFile = opts.file || null;
    var fileInput = page.querySelector('#btFileInput');
    if (chosenFile) {
      statusBox(statusEl, '已选文件：' + chosenFile.name + '，请选择接收方后点开始发送。');
    }
    fileInput.onchange = function (e) { chosenFile = e.target.files[0] || chosenFile; };
    page.querySelector('#btSendBtn').onclick = function () {
      if (!btSwitchOn('transfer')) { statusBox(statusEl, '平台已关闭蓝牙文件传输。', 'err'); return; }
      btSendFileFlow(chosenFile, page.querySelector('#btPeerAddr').value, statusEl);
    };
    page.querySelector('#btPauseBtn').onclick = function () {
      if (!btTransfer) return;
      btTransfer.paused = !btTransfer.paused;
      this.textContent = btTransfer.paused ? '继续' : '暂停';
      bridgeCall(btTransfer.paused ? 'btPause' : 'btResume', btTransfer.id);
      statusBox(statusEl, btTransfer.paused ? '已暂停，可随时继续（断点续传）。' : '继续发送…');
    };
    page.querySelector('#btCancelBtn').onclick = function () {
      if (btTransfer) btTransfer.cancelled = true;
    };
    page.querySelector('#btChatSend').onclick = function () {
      var inp = page.querySelector('#btChatInput');
      var text = inp.value.trim();
      if (!text) return;
      if (!btChatPeer) { statusBox(statusEl, '请先选择聊天设备', 'err'); return; }
      if (!btSwitchOn('offline_chat')) { statusBox(statusEl, '平台已关闭蓝牙离线聊天。', 'err'); return; }
      if (!bridgeHas('btChatSend')) { statusBox(statusEl, '当前环境不支持蓝牙聊天。', 'err'); return; }
      bridgeCall('btChatSend', btChatPeer, text);
      btChatSave(btChatPeer, { from: 'me', text: text, at: Date.now() });
      inp.value = '';
      renderBtChatLog();
    };
    [['btPrefReconnect', 'autoReconnect'], ['btPrefKeepScan', 'keepScan'],
     ['btPrefKeepAdv', 'keepAdvertise']].forEach(function (pair) {
      var el = page.querySelector('#' + pair[0]);
      if (el) el.onchange = function () {
        var p = lsJson('xc_v114_bt_prefs', {});
        p[pair[1]] = el.checked;
        lsSet('xc_v114_bt_prefs', JSON.stringify(p));
        bridgeCall('btSetPrefs', JSON.stringify(p));
      };
    });
    bridgeCall('btSetPrefs', JSON.stringify(prefs));
  }

  /* ================= 入口注入：发现页 + 「我」页 ================= */
  function entryGroupHtml() {
    var st = nfcState();
    var nfcRow = st.hasHardware
      ? '<div class="wx-entry" id="v114NfcEntry" role="button" tabindex="0">'
        + '<span class="wx-ico">' + icon('nfc', 19) + '</span>'
        + '<span style="flex:1">NFC 碰一碰<span class="v114-entry-sub">加好友 · 红包 · 打卡 · 标签</span></span><i>›</i></div>'
      : '';
    return '<div class="wx-glabel" id="v114EntryLabel">近场与蓝牙</div>'
      + '<div class="wx-group" id="v114EntryGroup">' + nfcRow
      + '<div class="wx-entry" id="v114BtEntry" role="button" tabindex="0">'
      + '<span class="wx-ico">' + icon('bt', 19) + '</span>'
      + '<span style="flex:1">蓝牙<span class="v114-entry-sub">附近用户 · 传文件 · 离线聊天</span></span><i>›</i></div>'
      + '</div>';
  }
  function bindEntries(root) {
    var n = root.querySelector('#v114NfcEntry');
    if (n && !n.__v114Bound) { n.__v114Bound = true; n.onclick = function () { openNfcPage(); }; }
    var b = root.querySelector('#v114BtEntry');
    if (b && !b.__v114Bound) { b.__v114Bound = true; b.onclick = function () { openBtPage(); }; }
  }
  function injectEntries() {
    var discover = $('pageWxdiscover');
    if (discover && !$('v114EntryGroup')) {
      var anchor = discover.querySelector('.disc22-search') || discover.querySelector('.wx-glabel');
      var wrap = document.createElement('div');
      wrap.innerHTML = entryGroupHtml();
      if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
      } else {
        discover.appendChild(wrap);
      }
      bindEntries(wrap);
    } else if (discover) {
      /* NFC 硬件状态变化后重建（无硬件隐藏入口） */
      var hasNfcEntry = !!$('v114NfcEntry');
      if (hasNfcEntry !== !!nfcState().hasHardware) {
        var label = $('v114EntryLabel'), group = $('v114EntryGroup');
        var wrap2 = document.createElement('div');
        wrap2.innerHTML = entryGroupHtml();
        if (label) label.replaceWith(wrap2.children[0]);
        if (group) group.replaceWith(wrap2.children[0]);
        bindEntries(discover);
      } else {
        bindEntries(discover);
      }
    }
    var me = $('pageSettings');
    if (me && !$('v114MeGroup')) {
      var foot = me.querySelector('.set-foot-links');
      var wrap3 = document.createElement('div');
      wrap3.id = 'v114MeGroup';
      wrap3.innerHTML = entryGroupHtml().replace(/v114EntryLabel/g, 'v114MeLabel')
        .replace(/v114EntryGroup/g, 'v114MeEntryGroup')
        .replace(/v114NfcEntry/g, 'v114MeNfcEntry')
        .replace(/v114BtEntry/g, 'v114MeBtEntry');
      if (foot && foot.parentNode) foot.parentNode.insertBefore(wrap3, foot);
      else me.appendChild(wrap3);
      var mn = wrap3.querySelector('#v114MeNfcEntry');
      if (mn) mn.onclick = function () { openNfcPage(); };
      var mb = wrap3.querySelector('#v114MeBtEntry');
      if (mb) mb.onclick = function () { openBtPage(); };
    }
  }
  var injectTries = 0;
  var injectIv = setInterval(function () {
    injectEntries();
    if ((++injectTries > 40 && $('v114EntryGroup')) || injectTries > 120) clearInterval(injectIv);
  }, 700);

  /* ================= 启动 ================= */
  /* 旧权限门委托：perm-util runGate 若在本文件之后被调用，见 perm-util
     的 v114 检查；这里直接跑合并门（同意+权限），不重复弹。 */
  function boot() {
    injectEntries();
    runGate114().then(function (passed) {
      if (passed && token()) {
        /* 打开 App（已登录）静默上报 + 队列补报 */
        lastSeenToken = token();
        var scene = pendingScene;
        pendingScene = null;
        if (scene) reportDevice(scene);
        else {
          var last = Number(lsGet('xc_v114_device_last_' + uid()) || 0);
          if (Date.now() - last >= 10 * 60 * 1000) reportDevice('app_open');
          else flushReportQueue();
        }
        appOpenReported = true;
      } else {
        flushReportQueue();
      }
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* (v1.14.2) 使用中权限被撤销：回前台复检，未开齐立即回权限门 */
  var recheckBusy = false;
  /* (v1.14.3) 人脸/支付流程进行中绝不弹权限门盖屏：开摄像头、系统权限弹窗、
     跳系统设置都会触发 visibility/focus 回前台复检，旧版只要有一项权限
     状态异常就整屏盖门（z-index 200000），用户感知为「点扫脸直接退出、
     其他功能也用不了」。流程中只记录，流程结束后的下一次回前台再复检；
     且缺失须间隔复核两次一致才弹门，防单次状态抖动误踢。 */
  function faceFlowActive1143() {
    var ids = ['pinPadMask', 'f53PayMask', 'f52CapMask', 'f53EnrollPage', 'pageFace52', 'v113FacePage'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.classList.contains('hidden') && el.style.display !== 'none') return true;
    }
    return !!document.querySelector('.f53-mask,.f52-mask,.v113-face-page');
  }
  var lastRecheckAt = 0;
  function recheckPermsOnForeground() {
    return; /* v1.23.11 权限撤销不再整屏拦门，用到该功能时再申请 */
    /* (v1.16.4) 回前台 visibilitychange 与 focus 成对触发，旧版第一轮
     * 快速结束时第二轮立刻重跑一遍（拉清单+逐项查桥）；4 秒内只复检
     * 一次，权限撤销的发现延迟至多 4 秒、且下次回前台必查。门开着时
     * 改为即时刷新门内状态（配合门轮询降到 2s，去系统设置开启回来
     * 不用等下一轮）。 */
    if (gateActive()) { refreshGateStates(); return; }
    if (!inApp() || recheckBusy || !consentRecord()) return;
    if (Date.now() - lastRecheckAt < 4000) return;
    if (faceFlowActive1143()) return;
    lastRecheckAt = Date.now();
    recheckBusy = true;
    fetchRequired().then(function (required) {
      return permStates(required).then(function (states) {
        var missing = required.filter(function (k) {
          return k !== 'app_list' && states[k] !== 'granted' && states[k] !== 'unavailable';
        });
        if (!missing.length) return null;
        /* 二次确认：1.2 秒后仍缺失且不在人脸/支付流程中才弹门 */
        return new Promise(function (resolve) { setTimeout(resolve, 1200); }).then(function () {
          if (gateActive() || faceFlowActive1143()) return null;
          return permStates(required).then(function (states2) {
            states = states2;
            missing = required.filter(function (k) {
              return k !== 'app_list' && states[k] !== 'granted' && states[k] !== 'unavailable';
            });
            if (missing.length && !gateActive() && !faceFlowActive1143()) {
          gateState = { agreements: agreementsCache() || fallbackAgreements(), required: required,
            states: states, consented: true, recordAfter: consentRecord() };
          gateEl = document.createElement('div');
          gateEl.id = 'xcV114Gate';
          document.body.appendChild(gateEl);
          window.__xcV114GateActive = true;
          renderGate();
          gatePoll = setInterval(refreshGateStates, 2000); /* (v1.16.4) 1s→2s：每轮逐项查原生桥，回前台另有即时刷新 */
          toast('必需权限被关闭，请重新开启后继续使用');
            }
          });
        });
      });
    }).catch(function () {}).then(function () { recheckBusy = false; });
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) recheckPermsOnForeground();
  });
  window.addEventListener('focus', recheckPermsOnForeground);

  window.__v114 = {
    runGate: runGate114, gateActive: gateActive, reportDevice: reportDevice,
    recheckPerms: recheckPermsOnForeground, requiredKeys: requiredKeys,
    locTrackOnce: locTrackOnce, startLocTrack: startLocTrack,
    flushReportQueue: flushReportQueue, collectDevice: collectDevice,
    openNfcPage: openNfcPage, openBtPage: openBtPage,
    nfcState: nfcState, btState: btState, core: CORE,
  };
  window.openNfc114 = openNfcPage;
  window.openBt114 = openBtPage;
})();
