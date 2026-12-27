/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.9.0 存储空间与备份（前端）
 * 四个页签：存储空间 / 清理聊天 / 设备传输 / 云备份
 *
 * 加密口径（与 E2EE 同栈：WebCrypto）：
 *  - 云备份：备份密码 → PBKDF2-SHA256(210000 次, 16B 盐) 派生
 *    AES-GCM-256 密钥，12B IV 加密整包 JSON；服务器只存密文，
 *    忘记备份密码无法恢复（界面明示）。
 *  - 设备传输：两端各生成一次性 ECDH P-256 密钥对，经配对接口
 *    交换公钥（join 带接收方公钥、confirm 带发送方公钥），
 *    deriveKey 出 AES-GCM-256；明文按 64KB 分块逐块加密，
 *    AAD 绑定 pairId:序号:总块数，防串块/截断。
 *  - 优先 WebRTC DataChannel 直连（无 STUN，仅局域网 host 候选，
 *    信令走 /api/transfer/:pairId/signal），8 秒未连通降级
 *    服务端中转密文块（/chunk），界面明确提示「已切换中转」。
 *  - 附件：消息里的附件 URL 打包成清单随包传输，附件本体仍在
 *    本服务器以链接形式保留（同账号同服务器可直接打开），
 *    不假装已把附件文件拷走；界面明示。
 *
 * 安全：用户字符串一律 esc() 后拼 HTML 或 textContent 赋值；
 * 无内联 onclick，事件全部 addEventListener + data-* 传参；
 * 令牌只进 Authorization 头，绝不进 URL。
 * 纯函数（加密/分块/去重/分类/配对解析）可被 Node 直接
 * require 自检：scripts/test-storage-ui.js。
 * ============================================================ */
(function (root) {
  'use strict';

  /* ================= 纯函数区（Node 可测） ================= */
  var CHUNK_SIZE = 64 * 1024;
  var PBKDF2_ITER = 210000;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtBytes(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) return '—';
    if (n < 1024) return Math.round(n) + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(n < 10485760 ? 2 : 1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtCount(n) { n = Number(n) || 0; return n.toLocaleString('zh-CN'); }
  function fmtDateTime(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  /* 分块计划：返回 [{index, offset, length}]，空数据也给 1 块（保证有完整性校验块） */
  function planChunks(totalBytes, chunkSize) {
    var size = chunkSize || CHUNK_SIZE;
    var total = Math.max(1, Math.ceil((Number(totalBytes) || 0) / size));
    var out = [];
    for (var i = 0; i < total; i++) {
      var offset = i * size;
      out.push({ index: i, offset: offset, length: Math.max(0, Math.min(size, totalBytes - offset)) });
    }
    return out;
  }
  function bytesToB64(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var s = '';
    var STEP = 0x8000;
    for (var i = 0; i < u8.length; i += STEP) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + STEP));
    }
    return btoa(s);
  }
  function b64ToBytes(b64) {
    var bin = atob(String(b64 || ''));
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function subtle() {
    var c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    return c && c.subtle ? c : null;
  }
  function randomBytes(n) {
    var c = subtle();
    if (!c) throw new Error('当前环境不支持 WebCrypto（需 HTTPS 或 localhost）');
    return c.getRandomValues(new Uint8Array(n));
  }
  function sha256Hex(data) {
    var c = subtle();
    if (!c) return Promise.reject(new Error('当前环境不支持 WebCrypto（需 HTTPS 或 localhost）'));
    var bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    return c.subtle.digest('SHA-256', bytes).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) {
        return (b < 16 ? '0' : '') + b.toString(16);
      }).join('');
    });
  }
  /* 消息规范化指纹：字段顺序固定，两端算出的 sha256 可对账 */
  function canonicalMessages(messages) {
    var list = (Array.isArray(messages) ? messages : []).map(function (m) {
      m = m || {};
      return [
        String(m.client_msg_id || m.clientMsgId || (m.id != null ? m.id : '')),
        String(m.conversationId != null ? m.conversationId : (m.conversation_id != null ? m.conversation_id : '')),
        String(m.kind || m.conversationKind || ''),
        String(m.fromId != null ? m.fromId : (m.from_id != null ? m.from_id : (m.senderId != null ? m.senderId : ''))),
        String(m.type || 'text'),
        String(m.content == null ? '' : m.content),
        String(m.createdAt != null ? m.createdAt : (m.created_at != null ? m.created_at : ''))
      ].join('\u0001');
    });
    list.sort();
    return list.join('\u0002');
  }
  /* 本地去重：优先消息 id，其次 会话+发送者+时间+内容 指纹；返回 {unique, skipped} */
  function dedupeMessages(messages) {
    var seen = {};
    var unique = [];
    var skipped = 0;
    (Array.isArray(messages) ? messages : []).forEach(function (m) {
      if (!m || typeof m !== 'object') { skipped++; return; }
      var cid = m.client_msg_id || m.clientMsgId;
      var key = cid ? 'cid:' + cid
        : m.id != null && m.id !== '' ? 'id:' + m.id
        : 'fp:' + [m.conversationId != null ? m.conversationId : m.conversation_id,
            m.fromId != null ? m.fromId : m.from_id, m.createdAt != null ? m.createdAt : m.created_at,
            m.type || 'text', m.content || ''].join('|');
      if (seen[key]) { skipped++; return; }
      seen[key] = 1;
      unique.push(m);
    });
    return { unique: unique, skipped: skipped };
  }
  /* 附件清单：从消息里抽附件 URL（图片/视频/文件/语音），去重 */
  var ATTACH_TYPES = { image: 1, video: 1, file: 1, audio: 1, flash: 1 };
  function attachmentManifest(messages) {
    var seen = {};
    var out = [];
    (Array.isArray(messages) ? messages : []).forEach(function (m) {
      if (!m) return;
      var url = '';
      if (typeof m.attachmentUrl === 'string' && m.attachmentUrl) url = m.attachmentUrl;
      else if (typeof m.url === 'string') url = m.url;
      else if (typeof m.file_url === 'string') url = m.file_url;
      else if (ATTACH_TYPES[m.type] && typeof m.content === 'string' && /^(https?:\/\/|\/uploads\/)/.test(m.content.trim())) url = m.content.trim();
      if (!url || seen[url]) return;
      seen[url] = 1;
      out.push({ url: url, type: m.type || 'file', msgId: m.client_msg_id || (m.id != null ? m.id : null) });
    });
    return out;
  }
  /* 配对二维码解析：兼容 JSON / URL 参数 / 纯 6 位码 */
  function parsePairPayload(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    try {
      var j = JSON.parse(s);
      if (j && typeof j === 'object') {
        var pairId = j.pairId || j.pair_id || j.id || '';
        var code = j.code || j.pairCode || '';
        if (pairId || code) return { pairId: String(pairId), code: String(code) };
      }
    } catch (e) { /* 非 JSON 继续 */ }
    var mPair = s.match(/[?&#]pairId=([^&#]+)/) || s.match(/pairId[:=]([A-Za-z0-9_-]+)/);
    var mCode = s.match(/[?&#]code=([^&#]+)/) || s.match(/code[:=](\d{4,8})/);
    if (mPair || mCode) {
      return {
        pairId: mPair ? decodeURIComponent(mPair[1]) : '',
        code: mCode ? decodeURIComponent(mCode[1]) : ''
      };
    }
    if (/^\d{6}$/.test(s)) return { pairId: '', code: s };
    return null;
  }
  /* (排查 H3) localStorage 键分类改白名单制：只有明确列出的缓存键可清理，
     未知键一律默认 protected（账号/设置/密钥/新功能数据绝不误删）。 */
  function classifyStorageKey(key) {
    var k = String(key || '');
    if (/^xc_(recent_stk|emoji_recent|sticker_cache)/.test(k)) return 'sticker';
    if (/^xc_(dressup_cache|theme_pack|diy_|bg_|bg$|mascot_custom|bubble_cache|font_cache)/.test(k)) return 'dressup';
    if (/^xc_(draft_|moment_draft|pub_draft|outbox|pending_|queue_)/.test(k)) return 'offline';
    if (/^xc_(log_|err_|diag_|boot_|crash_)/.test(k)) return 'log';
    if (/^xc_(image_cache|img_cache|avatar_cache|photo_cache|thumb_cache)/.test(k)) return 'image';
    if (/^xc_(video_cache|vplayed_)/.test(k)) return 'video';
    if (/^xc_(file_cache)/.test(k)) return 'file';
    return 'protected';
  }
  /* 一键清理只包含这几类；offline/dressup 只能单独清理并强警告，other/protected 不可清理 */
  var ONE_CLICK_CATS = ['image', 'video', 'file', 'sticker', 'log'];
  /* Cache Storage 条目按 URL 分类 */
  function classifyCacheUrl(url) {
    var u = String(url || '').toLowerCase();
    if (/sticker|mascot|emoji/.test(u)) return 'sticker';
    if (/dressup|\/assets\//.test(u)) return 'dressup';
    if (/\.(mp4|webm|mov|m4v)(\?|$)/.test(u) || /\/uploads\/video\//.test(u)) return 'video';
    if (/\.(png|jpe?g|gif|webp|svg|avif|bmp)(\?|$)/.test(u) || /\/uploads\/(image|avatar)\//.test(u) || /\/img\//.test(u)) return 'image';
    if (/\/uploads\//.test(u) || /\.(pdf|zip|docx?|xlsx?|pptx?|txt|mp3|wav|ogg|m4a)(\?|$)/.test(u)) return 'file';
    if (/\.log(\?|$)/.test(u)) return 'log';
    return 'other';
  }
  var CATEGORIES = [
    { id: 'image', name: '图片缓存', color: '#E87A9A', icon: 'image' },
    { id: 'video', name: '视频缓存', color: '#4E9BB5', icon: 'video' },
    { id: 'file', name: '文件缓存', color: '#B56A3C', icon: 'folder' },
    { id: 'sticker', name: '贴纸与表情', color: '#E8A13C', icon: 'smile' },
    { id: 'dressup', name: '装扮与主题', color: '#8C5F64', icon: 'palette' },
    { id: 'offline', name: '离线消息与草稿（单独清理）', color: '#5F7E73', icon: 'envelope' },
    { id: 'log', name: '日志', color: '#8B91A1', icon: 'list' },
    { id: 'other', name: '其他本地数据（默认保护）', color: '#C3C9D4', icon: 'layers', locked: true },
    { id: 'protected', name: '账号、设置与密钥（不可清理）', color: '#2F3440', icon: 'lock', locked: true }
  ];
  /* 环形图分段：输入 [{id,bytes}] 输出带 dash/offset 的分段（周长归一为 100） */
  function ringSegments(items) {
    var total = items.reduce(function (s, x) { return s + Math.max(0, Number(x.bytes) || 0); }, 0);
    var acc = 0;
    return items.filter(function (x) { return (Number(x.bytes) || 0) > 0; }).map(function (x) {
      var frac = total > 0 ? (Number(x.bytes) || 0) / total : 0;
      var seg = { id: x.id, color: x.color, frac: frac, dash: frac * 100, offset: -acc * 100 };
      acc += frac;
      return seg;
    });
  }
  /* 自动备份是否到期：开关开 + 距上次 >24h + 在线 + 非蜂窝（type 已知时） */
  function autoBackupDue(cfg, now, net) {
    if (!cfg || !cfg.on) return false;
    if (net && net.online === false) return false;
    if (net && net.type && /cellular|2g|3g/.test(net.type)) return false;
    var last = Number(cfg.lastAt) || 0;
    return (now - last) > 24 * 3600 * 1000;
  }
  function transferEta(doneBytes, totalBytes, bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0 || doneBytes >= totalBytes) return 0;
    return Math.ceil((totalBytes - doneBytes) / bytesPerSec);
  }
  function fmtEta(sec) {
    if (!sec || sec <= 0) return '即将完成';
    if (sec < 60) return '约 ' + sec + ' 秒';
    return '约 ' + Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒';
  }

  /* ---------- 备份加密：PBKDF2 + AES-GCM ---------- */
  function deriveBackupKey(password, saltBytes) {
    var c = subtle();
    if (!c) return Promise.reject(new Error('当前环境不支持 WebCrypto（需 HTTPS 或 localhost）'));
    return c.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return c.subtle.deriveKey(
          { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITER, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  /* 返回 {kdfSalt, iv, data}（均为 base64），与 POST /api/backup 契约一致 */
  function encryptBackup(plainText, password) {
    var salt = randomBytes(16);
    var iv = randomBytes(12);
    return deriveBackupKey(password, salt).then(function (key) {
      return subtle().subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(plainText));
    }).then(function (ct) {
      return { kdfSalt: bytesToB64(salt), iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(ct)), cipherBytes: ct.byteLength };
    });
  }
  function decryptBackup(payload, password) {
    return deriveBackupKey(password, b64ToBytes(payload.kdfSalt)).then(function (key) {
      return subtle().subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(payload.iv) }, key, b64ToBytes(payload.data));
    }).then(function (pt) { return new TextDecoder().decode(pt); });
  }

  /* ---------- 传输加密：一次性 ECDH + AES-GCM 分块 ---------- */
  function genEcdhKeyPair() {
    var c = subtle();
    if (!c) return Promise.reject(new Error('当前环境不支持 WebCrypto（需 HTTPS 或 localhost）'));
    return c.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey'])
      .then(function (kp) {
        return c.subtle.exportKey('jwk', kp.publicKey).then(function (jwk) {
          return { privateKey: kp.privateKey, publicKey: kp.publicKey, pubJwk: jwk };
        });
      });
  }
  function deriveTransferKey(myPrivateKey, peerPubJwk) {
    var c = subtle();
    var jwk = typeof peerPubJwk === 'string' ? JSON.parse(peerPubJwk) : peerPubJwk;
    return c.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, [])
      .then(function (peerPub) {
        return c.subtle.deriveKey({ name: 'ECDH', public: peerPub }, myPrivateKey,
          { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  function chunkAad(pairId, index, total) {
    return new TextEncoder().encode('xc-transfer:' + pairId + ':' + index + ':' + total);
  }
  function encryptChunk(key, pairId, index, total, plainBytes) {
    var iv = randomBytes(12);
    return subtle().subtle.encrypt(
      { name: 'AES-GCM', iv: iv, additionalData: chunkAad(pairId, index, total) }, key, plainBytes)
      .then(function (ct) {
        return { index: index, total: total, iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(ct)) };
      });
  }
  function decryptChunk(key, pairId, chunk) {
    return subtle().subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(chunk.iv), additionalData: chunkAad(pairId, chunk.index, chunk.total) },
      key, b64ToBytes(chunk.data))
      .then(function (pt) { return new Uint8Array(pt); });
  }

  /* (排查 H1) 会话归一：服务端同时返 id(数值) 与 conversationId('private:2')，
     id 只取数值，key 只拼一次前缀，绝不出现 private:private:2 */
  function normalizeConversations(d) {
    var list = Array.isArray(d) ? d : (d && (d.conversations || d.list || d.items)) || [];
    return list.map(function (c) {
      c = c || {};
      var kind = c.kind || c.type || c.conversationKind || null;
      var id = null;
      if (typeof c.conversationId === 'string') {
        var m = /^(private|group):(\d+)$/.exec(c.conversationId.trim());
        if (m) { kind = kind || m[1]; id = Number(m[2]); }
      }
      if (id == null && c.id != null) {
        if (typeof c.id === 'string' && /^(private|group):(\d+)$/.test(c.id.trim())) {
          var m2 = /^(private|group):(\d+)$/.exec(c.id.trim());
          kind = kind || m2[1]; id = Number(m2[2]);
        } else id = Number(c.id);
      }
      if ((id == null || isNaN(id)) && c.peerId != null) id = Number(c.peerId);
      kind = kind === 'group' ? 'group' : 'private';
      return {
        id: id, kind: kind, key: kind + ':' + id,
        name: c.name || c.title || c.peerName || c.username || c.groupName || ('会话 ' + id),
        avatar: c.avatar || c.peerAvatar || '',
        count: Number(c.messageCount != null ? c.messageCount : (c.count != null ? c.count : c.msgCount)) || 0,
        bytes: Number(c.bytes != null ? c.bytes : (c.size != null ? c.size : c.totalBytes)) || 0,
        unread: Number(c.unread) || 0,
        lastAt: c.lastAt || c.lastTime || c.last_time || c.lastMessageAt || c.updatedAt || null
      };
    }).filter(function (c) { return c.id != null && !isNaN(c.id) && c.id > 0; });
  }
  /* (排查 M3) 传输校验码 SAS：双方 ECDH 公钥规范化排序后哈希派生同一 4 位码 */
  function sasCodeForPubkeys(pubA, pubB) {
    function canon(pub) {
      var j = pub;
      if (typeof pub === 'string') { try { j = JSON.parse(pub); } catch (e) { j = null; } }
      if (j && typeof j === 'object') return String(j.x || '') + '.' + String(j.y || '');
      return String(pub || '');
    }
    var pair = [canon(pubA), canon(pubB)].sort().join('|');
    return sha256Hex('xc-transfer-sas:' + pair).then(function (hex) {
      var n = parseInt(hex.slice(0, 8), 16) % 10000;
      return ('000' + n).slice(-4);
    });
  }
  /* (排查 M1) 备份密码强度：新设密码至少 8 位 */
  function backupPasswordStrength(pw) {
    pw = String(pw || '');
    var classes = (/[a-z]/.test(pw) ? 1 : 0) + (/[A-Z]/.test(pw) ? 1 : 0) +
      (/\d/.test(pw) ? 1 : 0) + (/[^A-Za-z0-9]/.test(pw) ? 1 : 0);
    var score = 0;
    if (pw.length >= 8) score++;
    if (pw.length >= 12) score++;
    if (classes >= 2) score++;
    if (classes >= 3) score++;
    return { ok: pw.length >= 8, score: score,
      label: pw.length < 8 ? '太短（至少 8 位）' : score <= 1 ? '弱' : score === 2 ? '中' : '强' };
  }
  /* (排查 H8) 异账号判定统一口径：accountId/sourceUserId/sourceAccount 任一与当前不一致即异账号 */
  function isCrossAccount(src, me) {
    if (!src || !me) return false;
    var myId = me.id != null ? String(me.id) : '';
    var myAccount = me.account != null ? String(me.account) : '';
    var sid = src.sourceUserId != null ? src.sourceUserId : src.accountId;
    if (sid != null && sid !== '' && myId && String(sid) !== myId) return true;
    if (src.sourceAccount != null && String(src.sourceAccount) !== '') {
      var sa = String(src.sourceAccount);
      if (sa !== myId && (!myAccount || sa !== myAccount)) return true;
    }
    return false;
  }
  /* (排查 H9) 导出加密选择三态：encrypt/plain/null(中止)，取消/遮罩绝不落明文 */
  function resolveEncryptChoice(choice, forceEncryption) {
    if (forceEncryption) return 'encrypt';
    return choice === 'encrypt' || choice === 'plain' ? choice : null;
  }

  var Pure = {
    esc: esc, fmtBytes: fmtBytes, fmtCount: fmtCount, fmtDateTime: fmtDateTime,
    planChunks: planChunks, bytesToB64: bytesToB64, b64ToBytes: b64ToBytes,
    sha256Hex: sha256Hex, canonicalMessages: canonicalMessages,
    dedupeMessages: dedupeMessages, attachmentManifest: attachmentManifest,
    parsePairPayload: parsePairPayload, classifyStorageKey: classifyStorageKey,
    classifyCacheUrl: classifyCacheUrl, CATEGORIES: CATEGORIES,
    ringSegments: ringSegments, autoBackupDue: autoBackupDue,
    transferEta: transferEta, fmtEta: fmtEta,
    encryptBackup: encryptBackup, decryptBackup: decryptBackup,
    genEcdhKeyPair: genEcdhKeyPair, deriveTransferKey: deriveTransferKey,
    normalizeConversations: normalizeConversations, sasCodeForPubkeys: sasCodeForPubkeys,
    backupPasswordStrength: backupPasswordStrength, isCrossAccount: isCrossAccount,
    resolveEncryptChoice: resolveEncryptChoice, ONE_CLICK_CATS: ONE_CLICK_CATS,
    encryptChunk: encryptChunk, decryptChunk: decryptChunk,
    CHUNK_SIZE: CHUNK_SIZE, PBKDF2_ITER: PBKDF2_ITER
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
  root.XCStorageBackupPure = Pure;
  if (typeof document === 'undefined') return; /* Node 自检到此为止 */

  /* ================= 浏览器 UI 区 ================= */
  function $(id) { return document.getElementById(id); }
  function toastMsg(t) { if (typeof root.toast === 'function') root.toast(t); }
  function icon(name, size) {
    if (typeof root.ic20 === 'function') return root.ic20(name, size || 19);
    return '';
  }
  function mascotSvg(pose, size) {
    if (root.XCMascot && typeof root.XCMascot.svg === 'function') return root.XCMascot.svg(pose, size || 84);
    return '<span data-mascot-slot="' + esc(pose) + '" data-mascot-size="' + (size || 84) + '"></span>';
  }
  function mascotName() {
    try {
      var id = root.XCMascot && root.XCMascot.get();
      if (id === 'landou') return '蓝豆';
      if (id === 'custom') return '你的吉祥物';
    } catch (e) {}
    return '奶喵';
  }
  function currentUid() {
    try { var m = (typeof me !== 'undefined' && me) || root.me; if (m && m.id != null) return String(m.id); } catch (e) {}
    try {
      var tk = localStorage.getItem('xc_token') || '';
      var p = tk.split('.');
      if (p.length >= 2) {
        var b64 = p[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        var j = JSON.parse(decodeURIComponent(escape(atob(b64))));
        var id = j.id != null ? j.id : (j.userId != null ? j.userId : (j.uid != null ? j.uid : j.sub));
        if (id != null) return String(id);
      }
    } catch (e) {}
    return 'guest';
  }
  function currentAccountId() {
    var uid = currentUid();
    if (uid && uid !== 'guest') return Number(uid) || uid;
    try { var raw = localStorage.getItem('xc_user') || localStorage.getItem('user') || '';
      var j = raw ? JSON.parse(raw) : null; return j && (j.id != null ? j.id : (j.userId != null ? j.userId : null)); } catch (e) { return null; }
  }
  function currentAccountName() {
    try { var m = (typeof me !== 'undefined' && me) || root.me; if (m && m.account) return String(m.account); } catch (e) {}
    try { var j = JSON.parse(localStorage.getItem('xc_user') || 'null'); if (j && j.account) return String(j.account); } catch (e) {}
    return '';
  }
  function meIdentity() { return { id: currentAccountId(), account: currentAccountName() }; }
  function deviceName() {
    var ua = navigator.userAgent || '';
    var model = '';
    var m = ua.match(/;\s*([^;)]+?)\s+Build\//) || ua.match(/\(([^;)]+);/);
    if (m) model = m[1].trim();
    if (/iPhone/.test(ua)) model = 'iPhone';
    else if (/iPad/.test(ua)) model = 'iPad';
    else if (!model && /Android/.test(ua)) model = '安卓设备';
    else if (!model) model = '电脑浏览器';
    var inApp = !!(root.__XC_VERSION__ && root.__XC_VERSION__.inApp);
    return (model + (inApp ? '（小聊 App）' : '（网页版）')).slice(0, 40);
  }
  /* API：优先复用 app.js 的 api()（含 401 静默刷新），否则自带 fetch */
  function api(path, opts) {
    opts = opts || {};
    /* 带自定义头（如 X-Transfer-Device-Token）时走自带 fetch，app.js 的 api 不支持透传头 */
    if (!opts.headers && typeof root.api === 'function') return root.api(path, opts);
    var tk = '';
    try { tk = localStorage.getItem('xc_token') || ''; } catch (e) {}
    return fetch(path, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'Content-Type': 'application/json' }, tk ? { Authorization: 'Bearer ' + tk } : {}, opts.headers || {}),
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var err = new Error(d.msg || d.message || '请求失败'); err.status = r.status; err.code = d.code; err.data = d; throw err; }
        return d;
      });
    });
  }
  function errText(e) {
    var s = (e && (e.message || e.msg)) || '操作失败，请稍后重试';
    if (e && e.status === 404) s = '该功能接口尚未就绪（服务器版本较旧），请先部署最新版源码';
    return s;
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function refreshConversations() {
    try { if (typeof root.loadConversations === 'function') return root.loadConversations(); } catch (e) {}
    return Promise.resolve();
  }

  /* ---------- 通用弹层（自有 .sb-mask，不走 innerHTML 内联事件） ---------- */
  var sheetCleanup = null;
  function closeSheet() {
    var mask = $('sbMask');
    if (mask) mask.classList.add('hidden');
    if (sheetCleanup) { var f = sheetCleanup; sheetCleanup = null; f(); }
  }
  function openSheet(build) {
    var mask = $('sbMask');
    if (!mask) {
      mask = document.createElement('div');
      mask.id = 'sbMask';
      mask.className = 'sb-mask hidden';
      mask.innerHTML = '<div class="sb-sheet" role="dialog" aria-modal="true"></div>';
      document.body.appendChild(mask);
      mask.addEventListener('click', function (e) { if (e.target === mask) closeSheet(); });
    }
    var sheet = mask.querySelector('.sb-sheet');
    sheet.innerHTML = '';
    mask.classList.remove('hidden');
    build(sheet);
    return sheet;
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function sheetHead(sheet, pose, title, sub) {
    var m = el('div', 'sb-sheet-mascot');
    m.innerHTML = mascotSvg(pose, 76); /* 仅吉祥物自有 SVG 常量 */
    sheet.appendChild(m);
    sheet.appendChild(el('div', 'sb-sheet-title', title));
    if (sub) sheet.appendChild(el('div', 'sb-sheet-sub', sub));
  }
  function pwField(placeholder) {
    var wrap = el('div', 'sb-pw-wrap');
    var input = el('input', 'sb-input');
    input.type = 'password';
    input.placeholder = placeholder || '请输入密码';
    input.autocomplete = 'current-password';
    var eye = el('button', 'sb-pw-eye');
    eye.type = 'button';
    eye.setAttribute('aria-label', '显示或隐藏密码');
    eye.innerHTML = icon('eye', 19);
    eye.addEventListener('click', function () {
      input.type = input.type === 'password' ? 'text' : 'password';
      input.focus();
    });
    wrap.appendChild(input);
    wrap.appendChild(eye);
    return { wrap: wrap, input: input };
  }
  /* 确认弹层 → Promise<boolean> */
  function confirmSheet(opts) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(false); } };
      openSheet(function (sheet) {
        sheetHead(sheet, opts.pose || 'think', opts.title, opts.sub);
        if (opts.bodyHtml) {
          var b = el('div');
          b.style.marginTop = '12px';
          b.innerHTML = opts.bodyHtml; /* 调用方已 esc 用户字符串 */
          sheet.appendChild(b);
        }
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', opts.cancelText || '取消');
        var ok = el('button', 'sb-btn ' + (opts.danger ? 'danger' : 'primary'), opts.okText || '确定');
        cancel.type = ok.type = 'button';
        cancel.addEventListener('click', function () { finish(false); });
        ok.addEventListener('click', function () { finish(true); });
        btns.appendChild(cancel);
        btns.appendChild(ok);
        sheet.appendChild(btns);
      });
    });
  }

  /* (排查 H9) 导出加密三态选择：加密 / 明文 / 取消（含点遮罩）=中止，绝不把取消当明文 */
  function chooseEncryptSheet(sub) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
      openSheet(function (sheet) {
        sheetHead(sheet, 'think', '加密导出？', sub ||
          '加密导出需要备份密码，文件丢了别人也看不到。明文导出任何人拿到文件都能看，请谨慎。点取消或遮罩将中止导出。');
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消导出');
        var plain = el('button', 'sb-btn', '明文导出');
        var enc = el('button', 'sb-btn primary', '加密导出');
        cancel.type = plain.type = enc.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        plain.addEventListener('click', function () { finish('plain'); });
        enc.addEventListener('click', function () { finish('encrypt'); });
        btns.appendChild(cancel); btns.appendChild(plain); btns.appendChild(enc);
        sheet.appendChild(btns);
      });
    });
  }

  /* 列表选择弹层（U 盘多账号/多份备份时让用户选）→ value 或 null */
  function chooseFromListSheet(title, sub, items) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
      openSheet(function (sheet) {
        sheetHead(sheet, 'think', title, sub);
        var list = el('div', 'sb-conv-list');
        list.style.marginTop = '12px';
        items.forEach(function (it) {
          var row = el('div', 'sb-conv');
          row.appendChild(el('span', 'sb-conv-main', it.label));
          row.addEventListener('click', function () { finish(it.value); });
          list.appendChild(row);
        });
        sheet.appendChild(list);
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消');
        cancel.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        btns.appendChild(cancel);
        sheet.appendChild(btns);
      });
    });
  }

  /* ---------- 二次验证：指纹只是本机门，服务器验证仍需登录密码换 verifyToken，绝不假装通过 ---------- */
  var verifyCache = null; /* {at, result} 120 秒内同流程复用，避免连环弹 */
  function callBiometric(reason) {
    return new Promise(function (resolve) {
      var bridge = root.XCBridge || root.XiaoChatNative;
      if (!bridge || typeof bridge.biometric !== 'function') return resolve('unavailable');
      if (typeof bridge.biometricStatus === 'function') {
        try { var st = bridge.biometricStatus(); if (st && st !== 'available') return resolve('unavailable'); } catch (e) {}
      }
      var settled = false;
      function done(v) {
        if (settled) return;
        settled = true;
        var r = v && typeof v === 'object' ? (v.result || v.status || v) : v;
        if (r === true || r === 'success' || r === 'ok') resolve('success');
        else if (r === 'unavailable' || r === 'unsupported' || r === 'not_available') resolve('unavailable');
        else resolve('fail');
      }
      try {
        root.__xcBiometricCb = done;
        var ret = bridge.biometric(reason || '验证身份', '__xcBiometricCb');
        if (ret && typeof ret.then === 'function') ret.then(done, function () { done('fail'); });
        else if (typeof ret === 'string' || typeof ret === 'boolean') done(ret);
      } catch (e) { resolve('unavailable'); }
      setTimeout(function () { done('fail'); }, 60000);
    });
  }
  /* opts: {reason, forcePassword} → {method:'biometric'} | {method:'password', password, verifyToken} | null */
  function verifyIdentity(opts) {
    opts = opts || {};
    if (!opts.forcePassword && verifyCache && Date.now() - verifyCache.at < 120000) {
      return Promise.resolve(verifyCache.result);
    }
    var hasBio = !!((root.XCBridge || root.XiaoChatNative) && typeof (root.XCBridge || root.XiaoChatNative).biometric === 'function');
    function passwordFlow(bioNote) {
      return new Promise(function (resolve) {
        var done = false;
        function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
        sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
        openSheet(function (sheet) {
          sheetHead(sheet, 'think', '验证身份', (opts.reason || '敏感操作需要验证') +
            (bioNote ? '。' + bioNote : '。请输入登录密码验证。'));
          var field = el('div', 'sb-field');
          field.style.marginTop = '14px';
          var pw = pwField('登录密码');
          field.appendChild(pw.wrap);
          sheet.appendChild(field);
          var err = el('div', 'sb-verify-err');
          sheet.appendChild(err);
          var btns = el('div', 'sb-sheet-btns');
          var cancel = el('button', 'sb-btn', '取消');
          var ok = el('button', 'sb-btn primary', '验证');
          cancel.type = ok.type = 'button';
          cancel.addEventListener('click', function () { finish(null); });
          function submit() {
            var password = pw.input.value;
            if (!password) { err.textContent = '请输入登录密码'; return; }
            ok.disabled = true;
            ok.textContent = '验证中…';
            api('/api/storage/verify', { method: 'POST', body: { password: password } })
              .then(function (d) {
                var result = { method: 'password', password: password, verifyToken: (d && d.verifyToken) || '' };
                verifyCache = { at: Date.now(), result: result };
                finish(result);
              })
              .catch(function (e) {
                ok.disabled = false;
                ok.textContent = '验证';
                err.textContent = (e && e.status === 404)
                  ? '验证接口尚未就绪（服务器版本较旧），无法完成验证'
                  : '密码不正确或验证失败，请重试';
              });
          }
          ok.addEventListener('click', submit);
          pw.input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
          btns.appendChild(cancel);
          btns.appendChild(ok);
          sheet.appendChild(btns);
          setTimeout(function () { pw.input.focus(); }, 60);
        });
      });
    }
    if (opts.forcePassword || !hasBio) return passwordFlow(hasBio ? '' : '');
    /* 有原生指纹桥：先弹指纹引导层，再调桥；unavailable/fail 都可降级密码 */
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
      openSheet(function (sheet) {
        sheetHead(sheet, 'cute', '验证身份', opts.reason || '敏感操作需要验证');
        var finger = el('div', 'sb-finger');
        var ring = el('div', 'sb-finger-ring');
        ring.innerHTML = '<svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M12 11a3 3 0 0 1 3 3c0 2.5-.5 4.5-1 6"/><path d="M9 14c0 3-.3 5-1 7"/><path d="M5.5 10.5A8 8 0 0 1 20 12c0 2-.2 4-.6 6"/><path d="M4 12a8 8 0 0 1 2.5-5.9"/><path d="M12 8a4 4 0 0 1 4 4c0 1.5-.1 3-.4 4.5"/></svg>';
        finger.appendChild(ring);
        finger.appendChild(el('div', 'sb-note', '请用指纹验证'));
        sheet.appendChild(finger);
        var err = el('div', 'sb-verify-err');
        sheet.appendChild(err);
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消');
        var usePw = el('button', 'sb-btn', '改用密码验证');
        cancel.type = usePw.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        usePw.addEventListener('click', function () {
          sheetCleanup = null;
          passwordFlow('').then(function (v) { if (!done) { done = true; resolve(v); } });
        });
        btns.appendChild(cancel);
        btns.appendChild(usePw);
        sheet.appendChild(btns);
        callBiometric(opts.reason).then(function (r) {
          if (done) return;
          if (r === 'success') {
            /* (排查 H4) 指纹通过只是本机验证；站长开启二次验证时，服务器仍要求
               登录密码换 verifyToken，明示后走密码流程，不假装指纹已完成服务器验证 */
            api('/api/storage/config').then(function (d) {
              return (d && (d.verifyStrength || (d.config && d.config.verifyStrength))) || 'password';
            }).catch(function () { return 'password'; }).then(function (strength) {
              if (done) return;
              if (strength === 'off') {
                var result = { method: 'biometric' };
                verifyCache = { at: Date.now(), result: result };
                finish(result);
                return;
              }
              sheetCleanup = null;
              passwordFlow('指纹已通过（本机验证）。为了确认是本人操作，服务器还需要你再输一次登录密码。').then(function (v) {
                if (!done) { done = true; resolve(v); }
              });
            });
          } else if (r === 'unavailable') {
            sheetCleanup = null;
            passwordFlow('此设备指纹不可用，改用密码验证').then(function (v) {
              if (!done) { done = true; resolve(v); }
            });
          } else {
            err.textContent = '指纹验证未通过，可重试或改用密码验证';
          }
        });
      });
    });
  }

  /* ---------- 页面骨架 ---------- */
  var state = {
    tab: 'storage',
    localStats: null,      /* {cats:{id:{bytes,items:[...]}}, total, cacheCount, capped} */
    cloudStats: null,
    conversations: null,
    clearMode: 'local',    /* local | cloud */
    clearScope: 'selected',/* selected | before | all */
    clearBeforeDays: 30,
    selectedConvs: {},
    transferMode: 'send',  /* send | receive */
    transferSelected: {},
    transferAll: true,
    backups: null,
    busy: false
  };
  var TAB_ORDER = ['storage', 'clear', 'transfer', 'backup'];
  var TAB_NAMES = { storage: '存储空间', clear: '清理聊天', transfer: '设备传输', backup: '云备份' };

  function buildPage() {
    if ($('pageStorageBackup')) return $('pageStorageBackup');
    var anchor = $('pageSettingsDetail');
    if (!anchor || !anchor.parentNode) return null;
    var page = document.createElement('div');
    page.id = 'pageStorageBackup';
    page.className = 'page hidden scroll-page';
    page.innerHTML =
      '<div class="wx-topbar"><button type="button" class="pg-back" data-sb-back aria-label="返回">‹</button>' +
      '<span class="wx-topbar-title">存储空间与备份</span><span class="wx-flex"></span>' +
      '<button type="button" class="pg-x" data-sb-back title="关闭">✕</button></div>' +
      '<div class="sb-wrap">' +
        '<div class="sb-hero"><div class="sb-hero-mascot" data-sb-hero-mascot></div>' +
        '<div class="sb-hero-txt"><div class="sb-hero-title" data-sb-hero-title></div>' +
        '<div class="sb-hero-desc">看看空间被谁占了、清理聊天、把记录搬到另一台设备，或加密备份到云端。备份与传输都在本机加密，服务器只存密文。</div></div></div>' +
        '<div class="sb-tabs" role="tablist"><div class="sb-tab-ink" data-sb-ink></div>' +
        TAB_ORDER.map(function (t) {
          return '<button type="button" class="sb-tab" role="tab" data-sb-tab="' + t + '">' + TAB_NAMES[t] + '</button>';
        }).join('') + '</div>' +
        TAB_ORDER.map(function (t) {
          return '<div class="sb-pane hidden" data-sb-pane="' + t + '"></div>';
        }).join('') +
      '</div>';
    anchor.parentNode.insertBefore(page, anchor.nextSibling);
    page.querySelectorAll('[data-sb-back]').forEach(function (b) {
      b.addEventListener('click', function () {
        stopTransfer();
        if (typeof root.switchNav === 'function') root.switchNav('settingsdetail');
      });
    });
    page.querySelectorAll('[data-sb-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-sb-tab')); });
    });
    refreshHero();
    return page;
  }
  function refreshHero() {
    var page = $('pageStorageBackup');
    if (!page) return;
    var m = page.querySelector('[data-sb-hero-mascot]');
    if (m) m.innerHTML = mascotSvg('wave', 72);
    var t = page.querySelector('[data-sb-hero-title]');
    if (t) t.textContent = mascotName() + '陪你整理小聊';
  }
  function switchTab(tab) {
    if (TAB_ORDER.indexOf(tab) < 0) tab = 'storage';
    state.tab = tab;
    var page = $('pageStorageBackup');
    if (!page) return;
    page.querySelectorAll('[data-sb-tab]').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-sb-tab') === tab);
    });
    var ink = page.querySelector('[data-sb-ink]');
    if (ink) ink.style.transform = 'translateX(' + (TAB_ORDER.indexOf(tab) * 100) + '%)';
    page.querySelectorAll('[data-sb-pane]').forEach(function (p) {
      p.classList.toggle('hidden', p.getAttribute('data-sb-pane') !== tab);
    });
    if (tab === 'storage') renderStoragePane();
    else if (tab === 'clear') renderClearPane();
    else if (tab === 'transfer') renderTransferPane();
    else if (tab === 'backup') renderBackupPane();
  }
  function paneEl(name) {
    var page = $('pageStorageBackup');
    return page ? page.querySelector('[data-sb-pane="' + name + '"]') : null;
  }
  function skeletonHtml(n) {
    var s = '<div class="sb-card">';
    for (var i = 0; i < (n || 4); i++) s += '<div class="sb-skel" style="width:' + (92 - i * 13) + '%"></div>';
    return s + '</div>';
  }
  function countUp(node, targetBytes) {
    if (!node) return;
    var reduced = document.documentElement.classList.contains('sb-no-motion');
    if (reduced || targetBytes <= 0) { node.textContent = fmtBytes(targetBytes); return; }
    var t0 = performance.now();
    var dur = 800;
    function step(t) {
      var k = Math.min(1, (t - t0) / dur);
      var eased = 1 - Math.pow(1 - k, 3);
      node.textContent = fmtBytes(targetBytes * eased);
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
    setTimeout(function () { node.textContent = fmtBytes(targetBytes); }, dur + 120);
  }

  /* ================= 页签一：存储空间 ================= */
  /* 如实统计：Cache Storage 逐条读 blob 大小 + localStorage 逐键估算；
     IndexedDB 分库大小浏览器不提供，只展示 estimate 总量参考，不编数。 */
  function measureLocal() {
    var cats = {};
    CATEGORIES.forEach(function (c) { cats[c.id] = { bytes: 0, count: 0, cacheUrls: [], lsKeys: [] }; });
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        var v = localStorage.getItem(k) || '';
        var bytes = (k.length + v.length) * 2; /* UTF-16 估算，与既有 storageInfo 同口径 */
        var cat = classifyStorageKey(k);
        cats[cat].bytes += bytes;
        cats[cat].count++;
        cats[cat].lsKeys.push(k);
      }
    } catch (e) {}
    var capped = false;
    var cachePromise = Promise.resolve();
    if (root.caches && typeof caches.keys === 'function') {
      cachePromise = caches.keys().then(function (names) {
        /* (排查 M6) 并发限流 8 路读 blob，避免上千条缓存串行慢/并发爆内存 */
        var jobs = [];
        var seen = 0;
        var collect = Promise.resolve();
        names.forEach(function (name) {
          collect = collect.then(function () {
            return caches.open(name).then(function (cache) {
              return cache.keys().then(function (reqs) {
                reqs.forEach(function (req) {
                  if (seen >= 1500) { capped = true; return; }
                  seen++;
                  jobs.push({ cache: cache, name: name, req: req });
                });
              });
            }).catch(function () {});
          });
        });
        return collect.then(function () {
          var idx = 0;
          function worker() {
            if (idx >= jobs.length) return Promise.resolve();
            var job = jobs[idx++];
            return job.cache.match(job.req).then(function (res) {
              if (!res) return;
              return res.clone().blob().then(function (blob) {
                var cat = classifyCacheUrl(job.req.url);
                cats[cat].bytes += blob.size;
                cats[cat].count++;
                cats[cat].cacheUrls.push({ cache: job.name, url: job.req.url });
              }).catch(function () {});
            }).catch(function () {}).then(worker);
          }
          var workers = [];
          for (var w = 0; w < Math.min(8, jobs.length); w++) workers.push(worker());
          return Promise.all(workers);
        });
      }).catch(function () {});
    }
    var estimatePromise = Promise.resolve(null);
    try {
      if (navigator.storage && navigator.storage.estimate) {
        estimatePromise = navigator.storage.estimate().catch(function () { return null; });
      }
    } catch (e) {}
    return Promise.all([cachePromise, estimatePromise]).then(function (r) {
      var total = 0;
      Object.keys(cats).forEach(function (id) { total += cats[id].bytes; });
      return { cats: cats, total: total, capped: capped, estimate: r[1] };
    });
  }
  function normalizeCloudStats(d) {
    if (!d || typeof d !== 'object') return null;
    var src = d.data && typeof d.data === 'object' ? d.data : d;
    if (src.cloud && typeof src.cloud === 'object') src = Object.assign({}, src, src.cloud);
    /* 后端实际形状：{messages:{count,bytes}, media:{count,bytes}, backups:{count,bytes}, conversations:n} */
    if (src.messages && typeof src.messages === 'object') {
      var cells0 = [];
      cells0.push({ label: '云端消息', value: fmtCount(src.messages.count) + ' 条' });
      cells0.push({ label: '消息占用（估算）', value: fmtBytes(src.messages.bytes) });
      if (src.media) cells0.push({ label: '我上传的附件', value: fmtBytes(src.media.bytes) });
      if (src.backups) cells0.push({ label: '云备份 ' + fmtCount(src.backups.count) + ' 份', value: fmtBytes(src.backups.bytes) });
      if (src.conversations != null) cells0.push({ label: '会话', value: fmtCount(src.conversations) + ' 个' });
      if (src.limits && src.limits.perUserCapacityBytes) cells0.push({ label: '备份容量上限', value: fmtBytes(src.limits.perUserCapacityBytes) });
      return cells0;
    }
    function pick(keys) {
      for (var i = 0; i < keys.length; i++) {
        if (src[keys[i]] != null && isFinite(Number(src[keys[i]]))) return Number(src[keys[i]]);
      }
      return null;
    }
    var cells = [];
    var total = pick(['totalBytes', 'total_bytes', 'totalSize', 'size', 'bytes', 'usedBytes', 'used']);
    if (total != null) cells.push({ label: '云端总占用', value: fmtBytes(total) });
    var msgs = pick(['messageCount', 'messages', 'msgCount', 'message_count']);
    if (msgs != null) cells.push({ label: '云端消息', value: fmtCount(msgs) + ' 条' });
    var convs = pick(['conversationCount', 'conversations', 'conversation_count']);
    if (convs != null) cells.push({ label: '会话', value: fmtCount(convs) + ' 个' });
    var img = pick(['imageBytes', 'image_bytes', 'imagesBytes']);
    if (img != null) cells.push({ label: '图片附件', value: fmtBytes(img) });
    var vid = pick(['videoBytes', 'video_bytes', 'videosBytes']);
    if (vid != null) cells.push({ label: '视频附件', value: fmtBytes(vid) });
    var file = pick(['fileBytes', 'file_bytes', 'filesBytes', 'attachmentBytes', 'attachmentsBytes']);
    if (file != null) cells.push({ label: '文件附件', value: fmtBytes(file) });
    var backup = pick(['backupBytes', 'backup_bytes', 'backupsBytes']);
    if (backup != null) cells.push({ label: '云备份', value: fmtBytes(backup) });
    var quota = pick(['quotaBytes', 'quota', 'limitBytes', 'capacityBytes']);
    if (quota != null) cells.push({ label: '云端配额', value: fmtBytes(quota) });
    return cells.length ? cells : null;
  }
  function renderStoragePane(force) {
    var pane = paneEl('storage');
    if (!pane) return;
    if (!force && state.localStats) { paintStorage(pane); return; }
    pane.innerHTML = skeletonHtml(5);
    Promise.all([
      measureLocal(),
      api('/api/storage/stats').then(function (d) {
        state.storageLimits = (d && d.limits) || null;
        return normalizeCloudStats(d);
      }).catch(function () { return 'error'; })
    ]).then(function (r) {
      state.localStats = r[0];
      state.cloudStats = r[1];
      if (state.tab === 'storage') paintStorage(pane);
    });
  }
  function paintStorage(pane) {
    var stats = state.localStats;
    var items = CATEGORIES.map(function (c) {
      return { id: c.id, name: c.name, color: c.color, icon: c.icon, locked: !!c.locked,
        bytes: stats.cats[c.id].bytes, count: stats.cats[c.id].count };
    }).filter(function (x) { return x.bytes > 0 || !x.locked; });
    var segs = ringSegments(items);
    var R = 62, CIRC = 2 * Math.PI * R;
    var ringSvg = '<svg width="148" height="148" viewBox="0 0 148 148" aria-hidden="true">' +
      '<circle cx="74" cy="74" r="' + R + '" fill="none" stroke="var(--panel2)" stroke-width="17"/>' +
      segs.map(function (s) {
        return '<circle class="sb-ring-seg" cx="74" cy="74" r="' + R + '" fill="none" stroke="' + s.color +
          '" stroke-width="17" stroke-linecap="butt" stroke-dasharray="0 ' + CIRC.toFixed(1) +
          '" data-sb-dash="' + (s.frac * CIRC).toFixed(1) + '" data-sb-offset="' + (s.offset / 100 * CIRC).toFixed(1) + '"/>';
      }).join('') + '</svg>';
    var legend = items.filter(function (x) { return x.bytes > 0; }).map(function (x) {
      return '<div class="sb-legend-item"><span class="sb-legend-dot" style="background:' + x.color + '"></span>' +
        '<span class="sb-legend-name">' + esc(x.name) + '</span>' +
        '<span class="sb-legend-size">' + fmtBytes(x.bytes) + '</span></div>';
    }).join('') || '<div class="sb-note">本机几乎没有缓存占用，干干净净。</div>';
    var maxBytes = Math.max.apply(null, items.map(function (x) { return x.bytes; }).concat([1]));
    var catRows = items.map(function (x, idx) {
      var pct = Math.round(x.bytes / maxBytes * 100);
      return '<div class="sb-cat" style="animation-delay:' + (idx * 45) + 'ms">' +
        '<div class="sb-cat-head">' +
          '<span class="sb-cat-ic" style="background:' + x.color + '22;color:' + x.color + '">' + icon(x.icon, 18) + '</span>' +
          '<span><div class="sb-cat-name">' + esc(x.name) + '</div>' +
          '<div class="sb-cat-sub">' + (x.locked ? '登录令牌与加密密钥，清理不会动它' : fmtCount(x.count) + ' 项') + '</div></span>' +
          '<span class="sb-cat-size">' + fmtBytes(x.bytes) + '</span>' +
          (x.locked || x.bytes <= 0 ? '' :
            '<button type="button" class="sb-btn small sb-cat-clean" data-sb-clean-cat="' + x.id + '">清理</button>') +
        '</div>' +
        '<div class="sb-cat-bar"><div class="sb-cat-fill" data-sb-fill="' + pct + '" style="background:' + x.color + '"></div></div>' +
      '</div>';
    }).join('');
    var cloudHtml;
    if (state.cloudStats === 'error') {
      cloudHtml = '<div class="sb-note" style="margin-top:10px">云端占用暂时拿不到（服务器版本较旧或网络问题），不影响本机清理。</div>';
    } else if (state.cloudStats && state.cloudStats.length) {
      cloudHtml = '<div class="sb-cloud-grid">' + state.cloudStats.map(function (c) {
        return '<div class="sb-cloud-cell"><div class="sb-cloud-num">' + esc(c.value) + '</div>' +
          '<div class="sb-cloud-lab">' + esc(c.label) + '</div></div>';
      }).join('') + '</div>';
    } else {
      cloudHtml = '<div class="sb-note" style="margin-top:10px">服务器未返回云端占用明细。</div>';
    }
    var est = stats.estimate;
    var estNote = '';
    if (est && est.usage != null) {
      estNote = '浏览器报告本站总占用约 ' + fmtBytes(est.usage) +
        (est.quota ? '（可用配额约 ' + fmtBytes(est.quota) + '）' : '') +
        '；IndexedDB 分库大小浏览器不提供，上图为可逐项统计的部分。';
    }
    pane.innerHTML =
      '<div class="sb-card">' +
        '<div class="sb-ring-row"><div class="sb-ring-box">' + ringSvg +
          '<div class="sb-ring-center"><div class="sb-ring-total" data-sb-total>0 B</div>' +
          '<div class="sb-ring-label">本机占用</div></div>' +
          '<div class="sb-ring-mascot">' + mascotSvg('cute', 52) + '</div>' +
        '</div><div class="sb-legend">' + legend + '</div></div>' +
        (stats.capped ? '<div class="sb-note" style="margin-top:10px">缓存条目较多，已统计前 1500 项，实际占用可能略高。</div>' : '') +
        (estNote ? '<div class="sb-note" style="margin-top:10px">' + esc(estNote) + '</div>' : '') +
        '<div data-sb-clean-zone></div>' +
        '<button type="button" class="sb-btn mascot block" data-sb-clean-all style="margin-top:14px">一键清理缓存</button>' +
        '<div class="sb-note" style="margin-top:9px;text-align:center">一键只清图片/视频/文件/贴纸/日志缓存；草稿与离线消息不在一键范围内（需单独清理），不删聊天记录、不退账号、不动账号设置、主题与吉祥物选择。认不出的本地数据默认保护、不会被清。</div>' +
        (state.storageLimits && state.storageLimits.cacheLimitBytes
          ? '<div class="sb-note" style="margin-top:6px;text-align:center">站长设置的缓存上限 ' +
            fmtBytes(state.storageLimits.cacheLimitBytes) + '、清理提示阈值 ' +
            fmtBytes(state.storageLimits.cacheAutoCleanThresholdBytes || 0) +
            '：超过阈值时这里会提示你清理，<b>不会自动删除</b>任何东西。' +
            (stats.total > (state.storageLimits.cacheAutoCleanThresholdBytes || Infinity)
              ? '<b>当前已超过提示阈值，建议点上方一键清理。</b>' : '') + '</div>' : '') +
      '</div>' +
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('layers', 18) + '</span>分类占用</div>' +
        '<div class="sb-cat-list">' + catRows + '</div></div>' +
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('globe', 18) + '</span>云端占用</div>' +
        cloudHtml +
        '<div class="sb-note" style="margin-top:10px">云端聊天记录在「清理聊天」页签里管理；附件本体在服务器上，清本机缓存不会删云端文件。</div></div>';
    countUp(pane.querySelector('[data-sb-total]'), stats.total);
    requestAnimationFrame(function () {
      pane.querySelectorAll('.sb-ring-seg').forEach(function (c) {
        var dash = Number(c.getAttribute('data-sb-dash')) || 0;
        var gap = Math.max(0, CIRC - dash);
        c.setAttribute('stroke-dasharray', dash.toFixed(1) + ' ' + gap.toFixed(1));
        c.setAttribute('stroke-dashoffset', c.getAttribute('data-sb-offset'));
      });
      pane.querySelectorAll('[data-sb-fill]').forEach(function (f) {
        f.style.width = (Number(f.getAttribute('data-sb-fill')) || 0) + '%';
      });
    });
    var allBtn = pane.querySelector('[data-sb-clean-all]');
    if (allBtn) allBtn.addEventListener('click', function () { cleanCategories(null); });
    pane.querySelectorAll('[data-sb-clean-cat]').forEach(function (b) {
      b.addEventListener('click', function () { cleanCategories([b.getAttribute('data-sb-clean-cat')]); });
    });
  }
  function broomSvg() {
    return '<svg width="34" height="52" viewBox="0 0 34 52" aria-hidden="true">' +
      '<rect x="15" y="0" width="5" height="26" rx="2.5" fill="#B56A3C" transform="rotate(14 17 13)"/>' +
      '<path d="M10 24 L26 24 L31 48 Q17 54 3 48 Z" fill="#E8C47C" stroke="#C99A3C" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M12 30 L9 47 M17 30 L17 49 M22 30 L25 47" stroke="#C99A3C" stroke-width="2" stroke-linecap="round"/></svg>';
  }
  function cleanCategories(catIds) {
    if (state.busy) return;
    var stats = state.localStats;
    if (!stats) return;
    /* (排查 H3) 一键只清白名单缓存类；offline/dressup 只能单独清理 */
    var targets = (catIds || ONE_CLICK_CATS.slice())
      .filter(function (id) { return stats.cats[id] && stats.cats[id].bytes > 0; });
    if (!targets.length) { toastMsg('已经很干净啦，没有可清理的缓存'); return; }
    var names = targets.map(function (id) {
      var c = CATEGORIES.filter(function (x) { return x.id === id; })[0];
      return c ? c.name : id;
    });
    var estBytes = targets.reduce(function (s, id) { return s + stats.cats[id].bytes; }, 0);
    var isOffline = targets.indexOf('offline') >= 0;
    var isDressup = targets.indexOf('dressup') >= 0;
    confirmSheet({
      pose: isOffline ? 'empty' : 'wave',
      danger: isOffline,
      title: catIds ? '清理「' + names[0] + '」？' : '一键清理缓存？',
      sub: isOffline
        ? '警告：将删除草稿、未发送的离线消息等，约 ' + fmtBytes(estBytes) + '，删了无法恢复，未发出的消息会直接丢失。确定要清吗？'
        : '将清理 ' + names.join('、') + '，约 ' + fmtBytes(estBytes) + '。' +
          (isDressup ? '装扮/背景等缓存清掉后需要重新下载，个别本地选择可能重置。' : '') +
          '聊天记录、账号登录、账号设置、主题与吉祥物选择都不会受影响；图片等缓存下次打开会重新加载。',
      okText: isOffline ? '确定删除草稿' : '开始清理'
    }).then(function (ok) {
      if (!ok) return;
      runClean(targets);
    });
  }
  function runClean(targets) {
    var pane = paneEl('storage');
    var zone = pane && pane.querySelector('[data-sb-clean-zone]');
    if (!zone) return;
    state.busy = true;
    var before = state.localStats.total;
    var jobs = [];
    targets.forEach(function (id) {
      var cat = state.localStats.cats[id];
      cat.cacheUrls.forEach(function (item) { jobs.push({ type: 'cache', cache: item.cache, url: item.url }); });
      cat.lsKeys.forEach(function (k) { jobs.push({ type: 'ls', key: k }); });
    });
    var bubbles = '';
    for (var i = 0; i < 7; i++) {
      bubbles += '<span class="sb-bubble" style="left:' + (8 + i * 13) + '%;bottom:26px;width:' +
        (9 + (i % 3) * 5) + 'px;height:' + (9 + (i % 3) * 5) + 'px;animation-delay:' + (i * 0.22) + 's"></span>';
    }
    zone.innerHTML =
      '<div class="sb-clean-stage">' + bubbles +
        '<div class="sb-runner" data-sb-runner><div class="sb-runner-inner">' + mascotSvg('loading', 62) +
        '<span class="sb-broom">' + broomSvg() + '</span></div></div>' +
        '<div class="sb-clean-track"><div class="sb-clean-fill" data-sb-clean-fill></div></div>' +
      '</div>' +
      '<div class="sb-progress-meta"><span data-sb-clean-txt>' + esc(mascotName()) + '正在打扫…</span><span data-sb-clean-pct>0%</span></div>';
    var runner = zone.querySelector('[data-sb-runner]');
    var fill = zone.querySelector('[data-sb-clean-fill]');
    var pctNode = zone.querySelector('[data-sb-clean-pct]');
    var txtNode = zone.querySelector('[data-sb-clean-txt]');
    var total = Math.max(1, jobs.length);
    var doneCount = 0;
    function progress() {
      var pct = Math.round(doneCount / total * 100);
      if (fill) fill.style.width = pct + '%';
      if (pctNode) pctNode.textContent = pct + '%';
      if (runner && zone.clientWidth) {
        runner.style.left = Math.max(0, (zone.clientWidth - 92) * pct / 100) + 'px';
      }
    }
    progress();
    var chain = Promise.resolve();
    jobs.forEach(function (job, idx) {
      chain = chain.then(function () {
        var p;
        if (job.type === 'cache' && root.caches) {
          p = caches.open(job.cache).then(function (c) { return c.delete(job.url); }).catch(function () {});
        } else if (job.type === 'ls') {
          lsDel(job.key);
          p = Promise.resolve();
        } else p = Promise.resolve();
        return p.then(function () {
          doneCount++;
          if (idx % 6 === 0 || doneCount === total) progress();
          if (jobs.length < 24) return sleep(36); /* 条目少时也让陪跑动画走完 */
        });
      });
    });
    chain.then(function () { return sleep(320); }).then(function () {
      return measureLocal();
    }).then(function (after) {
      state.busy = false;
      state.localStats = after;
      var freed = Math.max(0, before - after.total);
      paintStorage(pane);
      var zone2 = pane.querySelector('[data-sb-clean-zone]');
      if (zone2) {
        zone2.innerHTML = '<div class="sb-done-banner">' + mascotSvg('happy', 54) +
          '<div class="sb-done-txt">打扫完成！本次释放 <b>' + fmtBytes(freed) + '</b>，本机占用从 ' +
          fmtBytes(before) + ' 降到 <b>' + fmtBytes(after.total) + '</b>。</div></div>';
      }
      toastMsg('清理完成，释放 ' + fmtBytes(freed));
      try { if (typeof root.refreshStorageInfo === 'function') root.refreshStorageInfo(); } catch (e) {}
    }).catch(function () {
      state.busy = false;
      if (txtNode) txtNode.textContent = '清理时出了点小问题，请重试';
    });
  }

  /* ================= 页签二：清理聊天 ================= */
  function loadConversationsSummary(force) {
    if (!force && state.conversations) return Promise.resolve(state.conversations);
    return api('/api/storage/conversations-summary').then(function (d) {
      state.conversations = normalizeConversations(d);
      return state.conversations;
    });
  }
  function localClearedMap() {
    try { return JSON.parse(lsGet('xc_local_cleared_' + currentUid()) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveLocalCleared(map) { lsSet('xc_local_cleared_' + currentUid(), JSON.stringify(map)); }
  /* (排查 H5) 导入恢复后，本机清理标记同步失效，否则预览仍被本机标记挡住 */
  function clearLocalClearedFor(messages) {
    var map = localClearedMap();
    var changed = false;
    (messages || []).forEach(function (m) {
      var key = m && m.conversationId;
      if (key && map[key] != null) { delete map[key]; changed = true; }
    });
    if (changed) saveLocalCleared(map);
  }
  /* 本机清理标记生效：会话列表预览清空、未读清零（打开会话仍从服务器拉历史，
     界面已明示；彻底删除请用同步云端）。包裹 loadConversations 后处理。 */
  function applyLocalCleared() {
    var map = localClearedMap();
    if (!Object.keys(map).length) return;
    try {
      var list = (typeof conversations !== 'undefined' && conversations) || null;
      if (!Array.isArray(list)) return;
      list.forEach(function (c) {
        var before = map[c.kind + ':' + c.id];
        if (before && (!c.last_time || c.last_time <= before)) {
          c.last_content = '';
          c.last_type = '';
          c.unread = 0;
          c.mention_unread = 0;
        }
      });
      if (typeof root.updateBadges === 'function') root.updateBadges();
      if (typeof root.renderSideList === 'function') root.renderSideList();
    } catch (e) {}
  }
  function renderClearPane() {
    var pane = paneEl('clear');
    if (!pane) return;
    pane.innerHTML = skeletonHtml(4);
    loadConversationsSummary().then(function () {
      if (state.tab === 'clear') paintClear(pane);
    }).catch(function (e) {
      pane.innerHTML = '<div class="sb-card"><div class="sb-empty">' +
        '<div class="sb-empty-mascot">' + mascotSvg('empty', 96) + '</div>' +
        esc(errText(e)) + '<br><button type="button" class="sb-btn small" data-sb-retry style="margin-top:12px">重试</button></div></div>';
      var b = pane.querySelector('[data-sb-retry]');
      if (b) b.addEventListener('click', function () { state.conversations = null; renderClearPane(); });
    });
  }
  function paintClear(pane) {
    var convs = state.conversations || [];
    var selectedCount = convs.filter(function (c) { return state.selectedConvs[c.key]; }).length;
    var modeSeg =
      '<div class="sb-seg" data-sb-clear-mode>' +
        '<button type="button" data-mode="local" class="' + (state.clearMode === 'local' ? 'on' : '') + '">仅本机</button>' +
        '<button type="button" data-mode="cloud" class="' + (state.clearMode === 'cloud' ? 'on' : '') + '">同步云端</button>' +
      '</div>' +
      '<div class="sb-note" style="margin-top:9px">' + (state.clearMode === 'local'
        ? '<b>仅本机：</b>只在这台设备上标记隐藏，会话预览与未读清零；服务器上的记录还在，打开会话仍能看到历史，换设备也不受影响，对方更不受影响。'
        : '<b>同步云端：</b>只清<b>你自己</b>的视图（你所有设备同步看不到），<b>对方和群成员仍能看到</b>，消息本体不会从服务器删除。清理后 30 天内，SVIP 可在「设置 → 聊天记录恢复」找回；也可以先云备份、之后导入恢复可见。') +
      '</div>';
    var scopeChips =
      '<div class="sb-chips" data-sb-clear-scope>' +
        [['selected', '选中的会话'], ['before', '按时间清理'], ['all', '全部清空']].map(function (s) {
          return '<button type="button" class="sb-chip' + (state.clearScope === s[0] ? ' on' : '') +
            '" data-scope="' + s[0] + '">' + s[1] + '</button>';
        }).join('') + '</div>';
    var body = '';
    if (state.clearScope === 'selected') {
      body = '<div class="sb-toolbar"><span class="sb-note">已选 ' + selectedCount + ' / ' + convs.length + ' 个会话</span>' +
        '<button type="button" class="sb-btn small" data-sb-sel-all>全选</button>' +
        '<button type="button" class="sb-btn small" data-sb-sel-none>清空选择</button></div>' +
        (convs.length ? '<div class="sb-conv-list">' + convs.map(function (c) {
          var av = '';
          try { if (typeof root.avatarUrl === 'function') av = root.avatarUrl(c.avatar, c.name); } catch (e) {}
          return '<div class="sb-conv' + (state.selectedConvs[c.key] ? ' on' : '') + '" data-sb-conv="' + esc(c.key) + '" role="checkbox" aria-checked="' + !!state.selectedConvs[c.key] + '">' +
            '<span class="sb-check"></span>' +
            (av ? '<img class="sb-conv-av" alt="" src="' + av + '">' : '<span class="sb-conv-av"></span>') +
            '<span class="sb-conv-main"><div class="sb-conv-name">' + esc(c.name) +
              (c.kind === 'group' ? ' <span class="sb-auto-tag">群聊</span>' : '') + '</div>' +
            '<div class="sb-conv-sub">' + fmtCount(c.count) + ' 条消息' +
              (c.unread ? ' · ' + c.unread + ' 条未读' : '') +
              (c.lastAt ? ' · 最近 ' + esc(fmtDateTime(c.lastAt)) : '') + '</div></span>' +
            (c.bytes ? '<span class="sb-conv-size">' + fmtBytes(c.bytes) + '</span>' : '') +
          '</div>';
        }).join('') + '</div>'
        : '<div class="sb-empty"><div class="sb-empty-mascot">' + mascotSvg('empty', 96) + '</div>还没有会话记录。</div>');
    } else if (state.clearScope === 'before') {
      body = '<div class="sb-note" style="margin-bottom:10px">清理所有会话中指定时间之前的消息，之后的保留。</div>' +
        '<div class="sb-chips" data-sb-before-days>' +
        [30, 90, 180, 365].map(function (d) {
          return '<button type="button" class="sb-chip' + (state.clearBeforeDays === d ? ' on' : '') +
            '" data-days="' + d + '">' + (d === 365 ? '1 年前' : d + ' 天前') + '</button>';
        }).join('') + '</div>';
    } else {
      body = '<div class="sb-done-banner" style="background:rgba(229,77,66,.1)">' + mascotSvg('empty', 54) +
        '<div class="sb-done-txt"><b>全部清空</b>会清掉全部 ' + convs.length + ' 个会话在你这边的记录' +
        (state.clearMode === 'cloud' ? '（只清你的视图，对方仍可见；SVIP 30 天内可恢复）' : '（仅本机标记隐藏）') +
        '。执行时需要点红色按钮确认并验证登录密码。</div></div>';
    }
    var actionText = state.clearScope === 'all' ? '全部清空'
      : state.clearScope === 'before' ? '清理 ' + state.clearBeforeDays + ' 天前的消息'
      : '清理选中的 ' + selectedCount + ' 个会话';
    pane.innerHTML =
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('trash', 18) + '</span>清理方式</div>' +
        '<div style="margin-top:12px">' + modeSeg + '</div></div>' +
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('list', 18) + '</span>清理范围</div>' +
        '<div style="margin:12px 0">' + scopeChips + '</div>' + body +
        '<button type="button" class="sb-btn ' + (state.clearMode === 'cloud' ? 'danger' : 'primary') +
          ' block" data-sb-clear-go style="margin-top:16px"' +
          (state.clearScope === 'selected' && !selectedCount ? ' disabled' : '') + '>' + esc(actionText) + '</button>' +
      '</div>';
    pane.querySelectorAll('[data-sb-clear-mode] button').forEach(function (b) {
      b.addEventListener('click', function () { state.clearMode = b.getAttribute('data-mode'); paintClear(pane); });
    });
    pane.querySelectorAll('[data-sb-clear-scope] button').forEach(function (b) {
      b.addEventListener('click', function () { state.clearScope = b.getAttribute('data-scope'); paintClear(pane); });
    });
    pane.querySelectorAll('[data-sb-before-days] button').forEach(function (b) {
      b.addEventListener('click', function () { state.clearBeforeDays = Number(b.getAttribute('data-days')); paintClear(pane); });
    });
    pane.querySelectorAll('[data-sb-conv]').forEach(function (row) {
      row.addEventListener('click', function () {
        var key = row.getAttribute('data-sb-conv');
        state.selectedConvs[key] = !state.selectedConvs[key];
        paintClear(pane);
      });
    });
    var selAll = pane.querySelector('[data-sb-sel-all]');
    if (selAll) selAll.addEventListener('click', function () {
      convs.forEach(function (c) { state.selectedConvs[c.key] = true; });
      paintClear(pane);
    });
    var selNone = pane.querySelector('[data-sb-sel-none]');
    if (selNone) selNone.addEventListener('click', function () { state.selectedConvs = {}; paintClear(pane); });
    var go = pane.querySelector('[data-sb-clear-go]');
    if (go) go.addEventListener('click', doClearChats);
  }
  function selectedConvList() {
    return (state.conversations || []).filter(function (c) { return state.selectedConvs[c.key]; });
  }
  /* 全部清空强确认：红色按钮 + 登录密码验证（不再手打确认词），返回 verify 结果或 null */
  function strongConfirmAll(needPassword) {
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
      openSheet(function (sheet) {
        sheetHead(sheet, 'empty', '全部清空聊天记录？',
          needPassword ? '将清空你自己视图里的全部会话（对方仍能看到，消息本体不删；SVIP 30 天内可在「聊天记录恢复」找回）。输入登录密码后，点红色按钮确认。'
                       : '本机全部会话将标记隐藏（服务器与对方不受影响）。输入登录密码后，点红色按钮确认。');
        var f2 = el('div', 'sb-field');
        var pw = pwField('登录密码');
        f2.appendChild(pw.wrap);
        sheet.appendChild(f2);
        var err = el('div', 'sb-verify-err');
        sheet.appendChild(err);
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消');
        var ok = el('button', 'sb-btn danger', '确认全部清空');
        cancel.type = ok.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        ok.addEventListener('click', function () {
          var password = pw.input.value;
          if (!password) { err.textContent = '请输入登录密码'; return; }
          ok.disabled = true;
          ok.textContent = '验证中…';
          api('/api/storage/verify', { method: 'POST', body: { password: password } })
            .then(function (d) {
              finish({ method: 'password', password: password, verifyToken: (d && d.verifyToken) || '' });
            })
            .catch(function (e) {
              ok.disabled = false;
              ok.textContent = '确认全部清空';
              err.textContent = (e && e.status === 404)
                ? '验证接口尚未就绪（服务器版本较旧），无法执行云端全清'
                : '密码不正确或验证失败，请重试';
            });
        });
        btns.appendChild(cancel);
        btns.appendChild(ok);
        sheet.appendChild(btns);
        setTimeout(function () { pw.input.focus(); }, 60);
      });
    });
  }
  function doClearChats() {
    if (state.busy) return;
    var scope = state.clearScope;
    var mode = state.clearMode;
    var selected = selectedConvList();
    if (scope === 'selected' && !selected.length) { toastMsg('先选要清理的会话'); return; }
    var beforeTs = scope === 'before' ? Date.now() - state.clearBeforeDays * 86400000 : null;
    var confirmPromise;
    if (scope === 'all') {
      confirmPromise = strongConfirmAll(mode === 'cloud');
    } else if (mode === 'cloud') {
      confirmPromise = confirmSheet({
        pose: 'think', danger: true, okText: '继续验证',
        title: scope === 'before' ? '清理云端旧消息？' : '清理云端聊天记录？',
        sub: (scope === 'before'
          ? '将清理全部会话中 ' + state.clearBeforeDays + ' 天前的消息（只清你的视图）。'
          : '将清理选中 ' + selected.length + ' 个会话（只清你的视图）。') +
          '对方和群成员仍能看到，消息本体不会删除；SVIP 30 天内可在「设置 → 聊天记录恢复」找回。'
      }).then(function (ok) {
        if (!ok) return null;
        return verifyIdentity({ reason: '云端清理聊天记录需要验证身份' });
      });
    } else {
      confirmPromise = confirmSheet({
        pose: 'wave', okText: '开始清理',
        title: '在本机清理？',
        sub: (scope === 'before'
          ? '本机将标记隐藏 ' + state.clearBeforeDays + ' 天前的消息预览。'
          : scope === 'all' ? '本机全部会话将标记隐藏。'
          : '选中 ' + selected.length + ' 个会话将在本机标记隐藏，草稿一并清除。') +
          '服务器记录不受影响。'
      }).then(function (ok) { return ok ? { method: 'local' } : null; });
    }
    confirmPromise.then(function (verify) {
      if (!verify) return;
      state.busy = true;
      var finish = function (msg) {
        state.busy = false;
        state.selectedConvs = {};
        state.conversations = null;
        toastMsg(msg);
        refreshConversations().then(applyLocalCleared);
        renderClearPane();
        state.localStats = null;
      };
      if (mode === 'local') {
        var map = localClearedMap();
        var cutoff = scope === 'before' ? beforeTs : Date.now();
        var targets = scope === 'selected' ? selected : (state.conversations || []);
        targets.forEach(function (c) {
          map[c.key] = Math.max(map[c.key] || 0, cutoff);
          lsDel('xc_draft_' + c.key);
        });
        saveLocalCleared(map);
        finish('本机已清理，会话预览与未读已清零');
        return;
      }
      var body = {
        mode: 'cloud',
        scope: scope === 'selected' ? 'conversations' : scope,
        conversationIds: scope === 'selected' ? selected.map(function (c) { return c.key; }) : [],
        before: beforeTs
      };
      if (verify.password) body.verifyPassword = verify.password;
      if (verify.verifyToken) body.verifyToken = verify.verifyToken;
      if (verify.method === 'biometric') body.biometricVerified = true;
      api('/api/storage/clear-chats', { method: 'POST', body: body })
        .then(function (d) {
          var n = d && (d.clearedMessages != null ? d.clearedMessages : (d.deleted != null ? d.deleted : d.count));
          finish(n != null ? '已清理你视图里的 ' + fmtCount(n) + ' 条消息（对方仍可见）' : '清理完成（只清你的视图）');
        })
        .catch(function (e) {
          state.busy = false;
          toastMsg(errText(e));
        });
    });
  }

  /* ================= 页签三：设备传输 ================= */
  var T = null; /* 当前传输会话 */
  function verifyFields(verify) {
    var f = {};
    if (!verify) return f;
    if (verify.verifyToken) f.verifyToken = verify.verifyToken;
    else if (verify.password) f.verifyPassword = verify.password;
    return f;
  }
  /* 指纹通过但服务端仍要求密码（verifyStrength=password）时，降级密码重试一次 */
  function withVerifyRetry(verify, fn) {
    return fn(verify).catch(function (e) {
      if (!verify) throw e; /* 自动备份等无验证上下文不静默弹密码框 */
      var code = e && (e.code || (e.data && e.data.code));
      if (code !== 'NEED_VERIFY' && !(e && e.status === 401 && verify && verify.method === 'biometric')) throw e;
      verifyCache = null;
      return verifyIdentity({ reason: '服务器要求再用登录密码确认一次', forcePassword: true })
        .then(function (v2) {
          if (!v2) throw e;
          return fn(v2);
        });
    });
  }
  /* (排查 H4/H10/M7) 导出走 POST 带二次验证字段；单页 2000 条，
     避免 App 桥单次响应约 32MB 上限被大页撑爆；E2EE 跳过数记入 state 供提示 */
  function fetchExport(convKeys, onProgress, verify) {
    var messages = [];
    var offset = 0;
    state.lastExportE2eeSkipped = 0;
    function next() {
      var body = Object.assign({ offset: offset, limit: 2000 }, verifyFields(verify));
      if (convKeys && convKeys.length) body.conversationIds = convKeys;
      return api('/api/backup/export', { method: 'POST', body: body }).then(function (d) {
        var list = (d && d.messages) || [];
        messages = messages.concat(list);
        if (d && d.e2eeSkipped != null) state.lastExportE2eeSkipped = Number(d.e2eeSkipped) || 0;
        if (onProgress) onProgress(messages.length, (d && d.total) || messages.length);
        if (d && d.hasMore && d.nextOffset != null) { offset = d.nextOffset; return next(); }
        return messages;
      });
    }
    return withVerifyRetry(verify, function (v) { verify = v; return next(); });
  }
  function e2eeNote() {
    return state.lastExportE2eeSkipped
      ? '另有 ' + fmtCount(state.lastExportE2eeSkipped) + ' 条端到端加密消息未包含（加密密钥只在本机，备份里解不开）'
      : '';
  }
  function buildPayload(messages, extra) {
    var attachments = attachmentManifest(messages);
    return sha256Hex(canonicalMessages(messages)).then(function (sha) {
      return Object.assign({
        v: 1, app: 'xiaochat', exportedAt: Date.now(), deviceName: deviceName(),
        /* (排查 H8) payload 写账号标识，三通道统一异账号判定 */
        accountId: currentAccountId(), sourceUserId: currentAccountId(),
        sourceAccount: currentAccountName() || String(currentAccountId() || ''),
        e2eeSkipped: state.lastExportE2eeSkipped || 0,
        msgCount: messages.length, sha256: sha, messages: messages, attachments: attachments
      }, extra || {});
    });
  }
  function renderTransferPane() {
    var pane = paneEl('transfer');
    if (!pane) return;
    if (T && T.active) { paintTransferProgress(pane); return; }
    pane.innerHTML =
      '<div class="sb-mode-cards">' +
        '<button type="button" class="sb-mode-card' + (state.transferMode === 'send' ? ' on' : '') + '" data-sb-tmode="send">' +
          '<span class="sb-mode-mascot">' + mascotSvg('wave', 72) + '</span>' +
          '<div class="sb-mode-name">发送到另一台设备</div>' +
          '<div class="sb-mode-desc">在这台设备上选聊天记录，生成二维码给另一台扫</div></button>' +
        '<button type="button" class="sb-mode-card' + (state.transferMode === 'receive' ? ' on' : '') + '" data-sb-tmode="receive">' +
          '<span class="sb-mode-mascot">' + mascotSvg('cute', 72) + '</span>' +
          '<div class="sb-mode-name">从另一台设备接收</div>' +
          '<div class="sb-mode-desc">扫另一台设备上的二维码，把记录搬过来</div></button>' +
      '</div><div data-sb-transfer-body></div>';
    pane.querySelectorAll('[data-sb-tmode]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.transferMode = b.getAttribute('data-sb-tmode');
        renderTransferPane();
      });
    });
    if (state.transferMode === 'send') paintSendSelect(pane);
    else paintReceive(pane);
  }
  function transferBody(pane) { return pane.querySelector('[data-sb-transfer-body]'); }
  function paintSendSelect(pane) {
    var body = transferBody(pane);
    body.innerHTML = skeletonHtml(3);
    loadConversationsSummary().then(function (convs) {
      if (state.tab !== 'transfer' || state.transferMode !== 'send') return;
      var selCount = convs.filter(function (c) { return state.transferSelected[c.key]; }).length;
      body.innerHTML =
        '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('chat', 18) + '</span>选择要传输的聊天</div>' +
        '<div class="sb-toolbar" style="margin-top:12px">' +
          '<button type="button" class="sb-chip' + (state.transferAll ? ' on' : '') + '" data-sb-tall>全部聊天</button>' +
          '<button type="button" class="sb-chip' + (!state.transferAll ? ' on' : '') + '" data-sb-tpick>只选部分会话</button>' +
          '<span class="sb-note">' + (state.transferAll ? '共 ' + convs.length + ' 个会话' : '已选 ' + selCount + ' 个') + '</span></div>' +
        (state.transferAll ? '' :
          '<div class="sb-conv-list">' + convs.map(function (c) {
            var av = '';
            try { if (typeof root.avatarUrl === 'function') av = root.avatarUrl(c.avatar, c.name); } catch (e) {}
            return '<div class="sb-conv' + (state.transferSelected[c.key] ? ' on' : '') + '" data-sb-tconv="' + esc(c.key) + '">' +
              '<span class="sb-check"></span>' + (av ? '<img class="sb-conv-av" alt="" src="' + av + '">' : '<span class="sb-conv-av"></span>') +
              '<span class="sb-conv-main"><div class="sb-conv-name">' + esc(c.name) + '</div>' +
              '<div class="sb-conv-sub">' + fmtCount(c.count) + ' 条消息</div></span></div>';
          }).join('') + '</div>') +
        '<div class="sb-note" style="margin-top:12px">传输全程端到端加密：两台设备协商一次性密钥，服务器只转发密文。' +
        '图片/视频/文件等附件以<b>链接清单</b>随包传输，附件本体仍在本服务器，同账号在新设备可直接打开；' +
        '优先局域网直连（两台连同一 Wi-Fi 最快），连不上会自动切换服务器中转并提示。</div>' +
        '<button type="button" class="sb-btn mascot block" data-sb-tsend style="margin-top:14px"' +
          (!state.transferAll && !selCount ? ' disabled' : '') + '>生成配对二维码</button></div>';
      var all = body.querySelector('[data-sb-tall]');
      var pick = body.querySelector('[data-sb-tpick]');
      if (all) all.addEventListener('click', function () { state.transferAll = true; paintSendSelect(pane); });
      if (pick) pick.addEventListener('click', function () { state.transferAll = false; paintSendSelect(pane); });
      body.querySelectorAll('[data-sb-tconv]').forEach(function (row) {
        row.addEventListener('click', function () {
          var k = row.getAttribute('data-sb-tconv');
          state.transferSelected[k] = !state.transferSelected[k];
          paintSendSelect(pane);
        });
      });
      var send = body.querySelector('[data-sb-tsend]');
      if (send) send.addEventListener('click', startSend);
    }).catch(function (e) {
      body.innerHTML = '<div class="sb-card"><div class="sb-empty">' + esc(errText(e)) + '</div></div>';
    });
  }
  function paintReceive(pane) {
    var body = transferBody(pane);
    body.innerHTML =
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('scan', 18) + '</span>扫码接收</div>' +
      '<div class="sb-note" style="margin:10px 0 14px">在另一台设备打开「存储空间与备份 → 设备传输 → 发送」，' +
      '生成二维码后用这里扫一扫。只能接收<b>自己账号</b>另一台设备的数据，接收后自动去重导入。</div>' +
      '<button type="button" class="sb-btn mascot block" data-sb-scan>扫一扫配对二维码</button>' +
      '<div class="sb-field" style="margin-top:18px"><label>或手动输入 6 位配对码</label>' +
        '<input class="sb-input" data-sb-code inputmode="numeric" maxlength="6" placeholder="6 位数字" autocomplete="off"></div>' +
      '<div class="sb-field"><label>配对 ID（手动加入必填，在对方发送页二维码下方）</label>' +
        '<input class="sb-input" data-sb-pairid placeholder="手动加入必须填配对 ID，只输 6 位码无法定位配对" autocomplete="off"></div>' +
      '<div class="sb-note" style="margin:8px 0">手动加入必须<b>扫码</b>，或同时填 6 位配对码 + 配对 ID；只填 6 位码无法加入。</div>' +
      '<button type="button" class="sb-btn primary block" data-sb-join>加入配对</button></div>';
    body.querySelector('[data-sb-scan]').addEventListener('click', function () {
      openScanner(function (raw) {
        var parsed = parsePairPayload(raw);
        if (!parsed || (!parsed.pairId && !parsed.code)) { toastMsg('这不是小聊传输配对码'); return; }
        joinPair(parsed.pairId, parsed.code);
      });
    });
    body.querySelector('[data-sb-join]').addEventListener('click', function () {
      var code = body.querySelector('[data-sb-code]').value.trim();
      var pairId = body.querySelector('[data-sb-pairid]').value.trim();
      if (!/^\d{6}$/.test(code)) { toastMsg('请输入 6 位配对码'); return; }
      if (!pairId) { toastMsg('手动加入必须同时填写配对 ID（在对方发送页二维码下方），或直接扫码'); return; }
      joinPair(pairId, code);
    });
  }
  /* 扫码器：与现有扫一扫同栈（BarcodeDetector 优先，jsQR 兜底），带回调 */
  function openScanner(onCode) {
    /* (排查 M5) 扫码接收走权限系统相机策略（平台关闭/未授权时先拦截/申请） */
    if (root.XCPerm && typeof root.XCPerm.ensure === 'function') {
      root.XCPerm.ensure('camera', '扫码接收').then(function (ok) {
        if (ok) openScannerInner(onCode);
      });
      return;
    }
    openScannerInner(onCode);
  }
  function openScannerInner(onCode) {
    if (root.ensureJsQR) root.ensureJsQR();
    var md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { toastMsg('当前设备不支持摄像头扫码，可手动输入配对码'); return; }
    (root.xcCam ? root.xcCam.open({ facing: 'environment', audio: false, width: 1920, height: 1080 })
      : md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ zoom: 1 }] }, audio: false })).then(function (stream) {
      var closed = false;
      sheetCleanup = function () { closed = true; stream.getTracks().forEach(function (t) { t.stop(); }); };
      openSheet(function (sheet) {
        sheetHead(sheet, 'cute', '扫配对二维码', '将另一台设备上的二维码放入框内');
        var view = el('div', 'sb-scan-view');
        view.style.marginTop = '14px';
        var video = document.createElement('video');
        video.autoplay = true; video.playsInline = true; video.muted = true;
        video.srcObject = stream;
        view.appendChild(video);
        var frame = el('div', 'sb-scan-frame');
        if (root.xcCam) root.xcCam.attachPinch(view, function () { return stream; }, { video: video }); /* (v1.16.1) 捏合变焦，默认 1x */
        view.appendChild(frame);
        var line = el('div', 'sb-scan-line');
        view.appendChild(line);
        sheet.appendChild(view);
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消');
        cancel.type = 'button';
        cancel.addEventListener('click', closeSheet);
        btns.appendChild(cancel);
        sheet.appendChild(btns);
        var canvas = document.createElement('canvas');
        var detector = null;
        try { if ('BarcodeDetector' in root) detector = new root.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) {}
        function loop() {
          if (closed) return;
          var found = null;
          var step = detector
            ? detector.detect(video).then(function (codes) { if (codes && codes[0]) found = codes[0].rawValue; }).catch(function () {})
            : Promise.resolve().then(function () {
                if (root.jsQR && video.readyState >= 2 && video.videoWidth) {
                  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
                  var ctx = canvas.getContext('2d', { willReadFrequently: true });
                  ctx.drawImage(video, 0, 0);
                  var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                  var r = root.jsQR(img.data, img.width, img.height);
                  if (r && r.data) found = r.data;
                }
              });
          step.then(function () {
            if (closed) return;
            if (found) {
              try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
              closeSheet();
              onCode(found);
              return;
            }
            setTimeout(loop, 320);
          });
        }
        video.addEventListener('playing', function () { loop(); }, { once: true });
        setTimeout(loop, 700);
      });
    }).catch(function (e) {
      toastMsg(e && e.name === 'NotAllowedError' ? '相机权限被拒绝，请允许相机后重试' : '无法打开摄像头，可手动输入配对码和配对 ID');
    });
  }

  function newTransfer(role) {
    stopTransfer();
    T = {
      active: true, role: role, pairId: '', code: '', expiresAt: 0,
      keyPair: null, aesKey: null, pc: null, dc: null,
      pollTimer: null, signalAfter: 0, relay: false, cancelled: false,
      totalBytes: 0, doneBytes: 0, startedAt: 0, lastAt: 0, lastBytes: 0, speed: 0,
      statusText: '准备中…', msgCount: 0, sha256: '', peerName: '', deviceToken: '', sas: '', verify: null
    };
    return T;
  }
  function stopTransfer() {
    if (!T) return;
    T.cancelled = true;
    T.active = false;
    if (T.pollTimer) clearInterval(T.pollTimer);
    try { if (T.dc) T.dc.close(); } catch (e) {}
    try { if (T.pc) T.pc.close(); } catch (e) {}
    T = null;
  }
  function transferProgressUpdate() {
    var pane = paneEl('transfer');
    if (!pane || !T) return;
    var pct = T.totalBytes > 0 ? Math.min(100, Math.round(T.doneBytes / T.totalBytes * 100)) : 0;
    var pctNode = pane.querySelector('[data-sb-tpct]');
    if (pctNode) pctNode.textContent = pct + '%';
    var fill = pane.querySelector('[data-sb-tfill]');
    if (fill) fill.style.width = pct + '%';
    var carrier = pane.querySelector('[data-sb-carrier]');
    var stage = pane.querySelector('[data-sb-carry-stage]');
    if (carrier && stage && stage.clientWidth) {
      carrier.style.left = Math.max(0, (stage.clientWidth - 150) * pct / 100) + 'px';
    }
    var nowTs = Date.now();
    if (T.lastAt && nowTs > T.lastAt) {
      var inst = (T.doneBytes - T.lastBytes) * 1000 / (nowTs - T.lastAt);
      T.speed = T.speed ? T.speed * 0.7 + inst * 0.3 : inst;
    }
    T.lastAt = nowTs;
    T.lastBytes = T.doneBytes;
    var meta = pane.querySelector('[data-sb-tmeta]');
    if (meta) {
      meta.innerHTML = '<span>' + fmtBytes(T.doneBytes) + ' / ' + fmtBytes(T.totalBytes) + '</span>' +
        '<span>' + (T.speed > 0 ? fmtBytes(T.speed) + '/s' : '—') + '</span>' +
        '<span>剩余 ' + fmtBytes(Math.max(0, T.totalBytes - T.doneBytes)) + ' · ' +
        esc(fmtEta(transferEta(T.doneBytes, T.totalBytes, T.speed))) + '</span>';
    }
    var st = pane.querySelector('[data-sb-tstatus]');
    if (st) st.innerHTML = esc(T.statusText) +
      (T.relay ? ' <span class="sb-relay-tag">已切换中转</span>'
        : T.dcOpen ? ' <span class="sb-direct-tag">局域网直连</span>' : '');
  }
  function paintTransferProgress(pane) {
    pane.innerHTML =
      '<div class="sb-card">' +
        '<div class="sb-big-pct" data-sb-tpct>0%</div>' +
        '<div class="sb-status-line" data-sb-tstatus></div>' +
        '<div class="sb-carry-stage" data-sb-carry-stage>' +
          '<span class="sb-carry-cloud" style="left:12%">' + icon('globe', 30) + '</span>' +
          '<span class="sb-carry-cloud" style="right:16%;animation-delay:1.4s">' + icon('globe', 22) + '</span>' +
          '<span class="sb-msg-fly" style="left:70px">' + icon('envelope', 20) + '</span>' +
          '<span class="sb-msg-fly" style="left:110px;animation-delay:.8s">' + icon('envelope', 16) + '</span>' +
          '<div class="sb-carrier" data-sb-carrier><div class="sb-carrier-inner">' + mascotSvg('loading', 76) +
            '<span class="sb-envelope">' + icon('envelope', 30) + '</span></div></div>' +
          '<div class="sb-carry-dest">' + mascotSvg('wave', 56) + '</div>' +
          '<div class="sb-carry-track"><div class="sb-carry-fill" data-sb-tfill></div></div>' +
        '</div>' +
        '<div class="sb-progress-meta" data-sb-tmeta></div>' +
        '<div class="sb-note" style="text-align:center;margin-top:10px">' + esc(mascotName()) +
          '正在搬运消息，传输期间请保持两台设备亮屏、不要退出小聊。</div>' +
        '<button type="button" class="sb-btn block" data-sb-tcancel style="margin-top:14px">取消传输</button>' +
      '</div>';
    pane.querySelector('[data-sb-tcancel]').addEventListener('click', function () {
      stopTransfer();
      toastMsg('已取消传输');
      renderTransferPane();
    });
    transferProgressUpdate();
  }
  function paintTransferDone(title, lines) {
    stopTransfer();
    var pane = paneEl('transfer');
    if (!pane) return;
    pane.innerHTML =
      '<div class="sb-card"><div class="sb-empty">' +
        '<div class="sb-empty-mascot">' + mascotSvg('happy', 110) + '</div>' +
        '<div style="font-size:17px;font-weight:700;color:var(--text)">' + esc(title) + '</div>' +
        '<div style="margin-top:8px;line-height:1.8">' + lines.map(esc).join('<br>') + '</div>' +
        '<button type="button" class="sb-btn primary" data-sb-tagain style="margin-top:16px">完成</button>' +
      '</div></div>';
    pane.querySelector('[data-sb-tagain]').addEventListener('click', renderTransferPane);
  }
  function transferFail(e) {
    var msg = errText(e);
    stopTransfer();
    toastMsg(msg);
    renderTransferPane();
  }

  /* (排查 H7) 配对后续请求一律回传 X-Transfer-Device-Token */
  function transferOpts(opts) {
    opts = opts || {};
    opts.headers = Object.assign({}, opts.headers || {},
      T && T.deviceToken ? { 'X-Transfer-Device-Token': T.deviceToken } : {});
    return opts;
  }
  function pollStatus(role) {
    return api('/api/transfer/pair/' + encodeURIComponent(T.pairId) + '/status?role=' + role, transferOpts());
  }
  function postSignal(type, fields) {
    var body = Object.assign({ type: type, role: T.role }, fields || {});
    return api('/api/transfer/' + encodeURIComponent(T.pairId) + '/signal', transferOpts({ method: 'POST', body: body }))
      .catch(function () {});
  }
  function pollSignals(handler) {
    return api('/api/transfer/' + encodeURIComponent(T.pairId) + '/signal?role=' + T.role + '&after=' + T.signalAfter, transferOpts())
      .then(function (d) {
        var list = (d && d.signals) || [];
        list.forEach(function (sig) {
          if (sig.id > T.signalAfter) T.signalAfter = sig.id;
          handler(sig);
        });
        return list;
      }).catch(function () { return []; });
  }
  function startSend() {
    if (state.busy) return;
    verifyIdentity({ reason: '发起设备传输需要验证身份' }).then(function (verify) {
      if (!verify) return;
      var convKeys = state.transferAll ? null
        : Object.keys(state.transferSelected).filter(function (k) { return state.transferSelected[k]; });
      var t = newTransfer('creator');
      t.statusText = '正在整理聊天记录…';
      paintTransferProgress(paneEl('transfer'));
      var payload = null;
      t.verify = verify;
      fetchExport(convKeys, function (got, total) {
        t.statusText = '正在整理聊天记录 ' + fmtCount(got) + ' / ' + fmtCount(total) + ' 条…';
        transferProgressUpdate();
      }, verify).then(function (messages) {
        if (t.cancelled) throw new Error('已取消');
        if (!messages.length) throw new Error('没有可传输的聊天记录');
        return buildPayload(messages);
      }).then(function (p) {
        payload = p;
        t.msgCount = p.msgCount;
        t.sha256 = p.sha256;
        t.payloadText = JSON.stringify(p);
        t.totalBytes = new TextEncoder().encode(t.payloadText).length;
        return genEcdhKeyPair();
      }).then(function (kp) {
        t.keyPair = kp;
        return withVerifyRetry(verify, function (v) {
          return api('/api/transfer/pair/create', {
            method: 'POST',
            body: Object.assign({ deviceName: deviceName(), pubkey: JSON.stringify(kp.pubJwk) }, verifyFields(v))
          });
        });
      }).then(function (d) {
        if (t.cancelled) return;
        t.pairId = d.pairId;
        t.deviceToken = d.creatorToken || d.deviceToken || '';
        t.code = d.code;
        t.expiresAt = d.expiresAt;
        t.qrPayload = typeof d.qrPayload === 'string' ? d.qrPayload
          : JSON.stringify(d.qrPayload || { type: 'xc-transfer', pairId: d.pairId, code: d.code });
        paintSendWaiting();
        waitForJoiner(payload);
      }).catch(function (e) { if (!t.cancelled) transferFail(e); });
    });
  }
  function paintSendWaiting() {
    var pane = paneEl('transfer');
    if (!pane || !T) return;
    var digits = String(T.code || '').split('').map(function (ch, i) {
      return '<span class="sb-pair-digit" style="animation-delay:' + (i * 70) + 'ms">' + esc(ch) + '</span>';
    }).join('');
    pane.innerHTML =
      '<div class="sb-card"><div class="sb-qr-box">' +
        '<div class="sb-card-title">用另一台设备扫一扫</div>' +
        '<div class="sb-qr-frame"><canvas data-sb-qr width="220" height="220"></canvas>' +
          '<span class="sb-qr-mascot">' + mascotSvg('wave', 56) + '</span></div>' +
        '<div class="sb-note">或在另一台设备手动输入 6 位配对码 + 下面的配对 ID（只输配对码无法加入）</div>' +
        '<div class="sb-pair-code">' + digits + '</div>' +
        '<div class="sb-note" style="word-break:break-all">配对 ID：' + esc(T.pairId) + '</div>' +
        '<div class="sb-status-line" data-sb-wait-status>等待另一台设备加入<span class="sb-wait-dots"><i></i><i></i><i></i></span></div>' +
        '<div class="sb-note" data-sb-expire></div>' +
        '<div class="sb-note">将传输 ' + fmtCount(T.msgCount) + ' 条消息（' + fmtBytes(T.totalBytes) +
          '），附件以链接清单随包传输。配对码 5 分钟内有效、只能用一次。</div>' +
        '<button type="button" class="sb-btn block" data-sb-tcancel>取消</button>' +
      '</div></div>';
    var canvas = pane.querySelector('[data-sb-qr]');
    if (canvas && typeof root.drawQrLocal === 'function') root.drawQrLocal(canvas, T.qrPayload, 220);
    else if (canvas && typeof root.qrcode === 'function') {
      var qr = root.qrcode(0, 'M'); qr.addData(T.qrPayload); qr.make();
      var n = qr.getModuleCount(), cell = Math.max(1, Math.floor(220 / n));
      canvas.width = canvas.height = cell * n;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#111';
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
    }
    pane.querySelector('[data-sb-tcancel]').addEventListener('click', function () {
      stopTransfer(); renderTransferPane();
    });
    var expireNode = pane.querySelector('[data-sb-expire]');
    function tickExpire() {
      if (!T || !expireNode.isConnected) return;
      var left = Math.max(0, Math.round((T.expiresAt - Date.now()) / 1000));
      expireNode.textContent = left > 0 ? '配对码还剩 ' + Math.floor(left / 60) + ' 分 ' + (left % 60) + ' 秒' : '配对码已过期';
      if (left > 0) setTimeout(tickExpire, 1000);
    }
    tickExpire();
  }
  function waitForJoiner(payload) {
    var t = T;
    t.pollTimer = setInterval(function () {
      if (!T || t.cancelled) return;
      pollStatus('creator').then(function (d) {
        if (!T || t.cancelled) return;
        if (d.status === 'joined') {
          clearInterval(t.pollTimer);
          t.peerName = d.peerDeviceName || '另一台设备';
          t.peerPubkey = d.peerPubkey;
          sasCodeForPubkeys(t.keyPair.pubJwk, t.peerPubkey).then(function (sas) {
            t.sas = sas;
            return confirmSheet({
              pose: 'cute', okText: '确认发送', cancelText: '拒绝',
              title: '确认发送到这台设备？',
              sub: '「' + t.peerName + '」请求接收 ' + fmtCount(t.msgCount) +
                ' 条聊天记录。校验码 ' + sas + '：请与对方屏幕上显示的校验码核对，一致再点发送；不一致请拒绝。'
            });
          }).then(function (accept) {
            if (!T || t.cancelled) return;
            api('/api/transfer/pair/confirm', transferOpts({
              method: 'POST',
              body: { pairId: t.pairId, accept: accept, pubkey: JSON.stringify(t.keyPair.pubJwk), role: 'creator' }
            })).then(function () {
              if (!accept) { stopTransfer(); toastMsg('已拒绝该设备'); renderTransferPane(); return; }
              return deriveTransferKey(t.keyPair.privateKey, t.peerPubkey).then(function (key) {
                t.aesKey = key;
                return sendPayload(payload);
              });
            }).catch(function (e) { if (!t.cancelled) transferFail(e); });
          });
        } else if (d.status === 'expired' || d.status === 'void' || d.status === 'rejected') {
          clearInterval(t.pollTimer);
          transferFail(new Error('配对已过期或被拒绝，请重新生成二维码'));
        }
      }).catch(function () {});
    }, 1500);
  }
  function encryptPayloadChunks() {
    var bytes = new TextEncoder().encode(T.payloadText);
    var plan = planChunks(bytes.length);
    var envelopes = [];
    var chain = Promise.resolve();
    plan.forEach(function (p) {
      chain = chain.then(function () {
        return encryptChunk(T.aesKey, T.pairId, p.index, plan.length, bytes.subarray(p.offset, p.offset + p.length))
          .then(function (env) { envelopes.push(env); });
      });
    });
    return chain.then(function () { return envelopes; });
  }
  function sendPayload(payload) {
    var t = T;
    t.statusText = '正在加密打包…';
    t.doneBytes = 0;
    t.startedAt = Date.now();
    paintTransferProgress(paneEl('transfer'));
    return encryptPayloadChunks().then(function (envelopes) {
      if (t.cancelled) return;
      t.envelopes = envelopes;
      t.statusText = '正在尝试局域网直连…';
      transferProgressUpdate();
      return tryRtcSend(envelopes).then(function (directOk) {
        if (t.cancelled) return;
        if (directOk) return waitSenderAck();
        t.relay = true;
        t.dcOpen = false;
        t.statusText = '直连未连通，改走服务器中转密文…';
        t.doneBytes = 0;
        transferProgressUpdate();
        toastMsg('局域网直连未连通，已切换中转');
        return relaySend(envelopes).then(waitSenderAck);
      });
    });
  }
  function waitSenderAck() {
    var t = T;
    if (t.ack) {
      paintTransferDone('传输完成', [
        '共发送 ' + fmtCount(t.msgCount) + ' 条消息',
        '对方已导入 ' + fmtCount(t.ack.imported || 0) + ' 条，跳过重复 ' + fmtCount(t.ack.skipped || 0) + ' 条',
        '完整性校验 sha256 已对账通过'
      ]);
      return Promise.resolve();
    }
    t.statusText = '已发送，等待对方导入确认…';
    transferProgressUpdate();
    return new Promise(function (resolve) {
      var deadline = Date.now() + 10 * 60 * 1000;
      t.pollTimer = setInterval(function () {
        if (!T || t.cancelled) { clearInterval(t.pollTimer); resolve(); return; }
        if (t.ack) { clearInterval(t.pollTimer); waitSenderAck(); resolve(); return; }
        pollStatus('creator').then(function (d) {
          if (!T || t.cancelled) return;
          if (d.status === 'completed') {
            clearInterval(t.pollTimer);
            paintTransferDone('传输完成', [
              '共发送 ' + fmtCount(t.msgCount) + ' 条消息',
              '对方已确认接收并完成导入对账'
            ]);
            resolve();
          } else if (Date.now() > deadline) {
            clearInterval(t.pollTimer);
            paintTransferDone('已发送完成', [
              '共发送 ' + fmtCount(t.msgCount) + ' 条消息',
              '对方尚未回确认，请在另一台设备查看导入结果'
            ]);
            resolve();
          }
        }).catch(function () {});
      }, 2000);
    });
  }
  function relaySend(envelopes) {
    var t = T;
    var chain = Promise.resolve();
    envelopes.forEach(function (env) {
      chain = chain.then(function () {
        if (t.cancelled) throw new Error('已取消');
        var data = bytesToB64(new TextEncoder().encode(JSON.stringify(env)));
        return api('/api/transfer/' + encodeURIComponent(t.pairId) + '/chunk', transferOpts({
          method: 'POST', body: { seq: env.index, total: env.total, data: data, role: 'creator' }
        })).then(function () {
          t.doneBytes = Math.min(t.totalBytes, t.doneBytes + CHUNK_SIZE);
          if (env.index === envelopes.length - 1) t.doneBytes = t.totalBytes;
          transferProgressUpdate();
        });
      });
    });
    return chain.then(function () {
      return api('/api/transfer/' + encodeURIComponent(t.pairId) + '/complete', transferOpts({
        method: 'POST',
        body: { role: 'creator', totalChunks: envelopes.length, msgCount: t.msgCount, sha256: t.sha256 }
      }));
    });
  }
  function tryRtcSend(envelopes) {
    var t = T;
    if (typeof RTCPeerConnection === 'undefined') return Promise.resolve(false);
    return new Promise(function (resolve) {
      var settled = false;
      function done(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (t.pollTimer) clearInterval(t.pollTimer);
        resolve(ok);
      }
      var pc;
      try { pc = new RTCPeerConnection({ iceServers: [] }); } catch (e) { return resolve(false); }
      t.pc = pc;
      var dc = pc.createDataChannel('xc-transfer', { ordered: true });
      t.dc = dc;
      dc.binaryType = 'arraybuffer';
      pc.onicecandidate = function (e) {
        if (e.candidate) postSignal('candidate', { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate });
      };
      dc.onmessage = function (e) {
        try {
          var msg = JSON.parse(e.data);
          if (msg.kind === 'ack') t.ack = msg;
        } catch (err) {}
      };
      var timer = setTimeout(function () { if (!t.dcOpen) done(false); }, 8000);
      dc.onopen = function () {
        t.dcOpen = true;
        t.statusText = '局域网直连已建立，正在传输…';
        transferProgressUpdate();
        sendViaDc(envelopes).then(function () { done(true); }).catch(function () { done(false); });
      };
      dc.onerror = function () { if (!t.dcOpen) done(false); };
      pc.createOffer().then(function (offer) {
        return pc.setLocalDescription(offer).then(function () {
          return postSignal('offer', { sdp: offer.sdp });
        });
      }).catch(function () { done(false); });
      t.pollTimer = setInterval(function () {
        if (!T || t.cancelled) { done(false); return; }
        pollSignals(function (sig) {
          if (sig.type === 'answer' && sig.sdp && !pc.remoteDescription) {
            pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp }).catch(function () {});
          } else if (sig.type === 'candidate' && sig.candidate) {
            pc.addIceCandidate(sig.candidate).catch(function () {});
          }
        });
      }, 900);
    });
  }
  function sendViaDc(envelopes) {
    var t = T;
    var dc = t.dc;
    dc.send(JSON.stringify({ kind: 'meta', total: envelopes.length, totalBytes: t.totalBytes, msgCount: t.msgCount, sha256: t.sha256 }));
    var chain = Promise.resolve();
    envelopes.forEach(function (env) {
      chain = chain.then(function () {
        if (t.cancelled) throw new Error('已取消');
        function waitBuffer() {
          if (dc.bufferedAmount < 1024 * 1024) return Promise.resolve();
          return sleep(60).then(waitBuffer);
        }
        return waitBuffer().then(function () {
          dc.send(JSON.stringify({ kind: 'chunk', env: env }));
          t.doneBytes = Math.min(t.totalBytes, t.doneBytes + CHUNK_SIZE);
          if (env.index === envelopes.length - 1) t.doneBytes = t.totalBytes;
          transferProgressUpdate();
        });
      });
    });
    return chain.then(function () {
      dc.send(JSON.stringify({ kind: 'fin', total: envelopes.length }));
      return api('/api/transfer/' + encodeURIComponent(t.pairId) + '/complete', transferOpts({
        method: 'POST',
        body: { role: 'creator', totalChunks: envelopes.length, msgCount: t.msgCount, sha256: t.sha256 }
      })).catch(function () {});
    });
  }

  function joinPair(pairId, code) {
    if (state.busy) return;
    verifyIdentity({ reason: '接收并导入聊天记录需要验证身份' }).then(function (verify) {
      if (!verify) return;
      if (!pairId) { toastMsg('必须扫码，或同时填写配对 ID 和 6 位配对码'); return; }
      var t = newTransfer('joiner');
      t.verify = verify;
      t.pairId = pairId || '';
      t.code = code;
      t.statusText = '正在加入配对…';
      paintTransferProgress(paneEl('transfer'));
      genEcdhKeyPair().then(function (kp) {
        t.keyPair = kp;
        return api('/api/transfer/pair/join', {
          method: 'POST',
          body: { pairId: t.pairId, code: code, deviceName: deviceName(), pubkey: JSON.stringify(kp.pubJwk) }
        });
      }).then(function (d) {
        if (d.pairId) t.pairId = d.pairId;
        t.deviceToken = d.joinerToken || d.deviceToken || '';
        t.peerName = d.peerDeviceName || '另一台设备';
        t.peerPubkey = d.peerPubkey || '';
        var showSas = t.peerPubkey
          ? sasCodeForPubkeys(t.keyPair.pubJwk, t.peerPubkey).then(function (sas) { t.sas = sas; return sas; })
          : Promise.resolve('');
        return showSas.then(function (sas) {
          t.statusText = '已加入，等待「' + t.peerName + '」确认…' +
            (sas ? ' 校验码 ' + sas + '，请与对方屏幕核对一致。' : '');
          transferProgressUpdate();
          waitForConfirm();
        });
      }).catch(function (e) { if (!t.cancelled) transferFail(e); });
    });
  }
  function waitForConfirm() {
    var t = T;
    var deadline = Date.now() + 5 * 60 * 1000;
    t.pollTimer = setInterval(function () {
      if (!T || t.cancelled) return;
      pollStatus('joiner').then(function (d) {
        if (!T || t.cancelled) return;
        if (d.status === 'confirmed') {
          clearInterval(t.pollTimer);
          t.peerName = d.peerDeviceName || t.peerName;
          deriveTransferKey(t.keyPair.privateKey, d.peerPubkey).then(function (key) {
            t.aesKey = key;
            return receivePayload();
          }).catch(function (e) { transferFail(e); });
        } else if (d.status === 'rejected') {
          clearInterval(t.pollTimer);
          transferFail(new Error('对方拒绝了这次传输'));
        } else if (d.status === 'expired' || Date.now() > deadline) {
          clearInterval(t.pollTimer);
          transferFail(new Error('配对已过期，请让对方重新生成二维码'));
        }
      }).catch(function () {});
    }, 1500);
  }
  function receivePayload() {
    var t = T;
    t.statusText = '对方已确认，正在尝试局域网直连…';
    t.startedAt = Date.now();
    transferProgressUpdate();
    return tryRtcReceive().then(function (envelopes) {
      if (t.cancelled) return null;
      if (envelopes) return envelopes;
      t.relay = true;
      t.dcOpen = false;
      t.statusText = '直连未连通，改从服务器中转接收密文…';
      transferProgressUpdate();
      toastMsg('局域网直连未连通，已切换中转');
      return relayReceive();
    }).then(function (envelopes) {
      if (!envelopes || t.cancelled) return;
      return decryptAndImport(envelopes);
    }).catch(function (e) { if (!t.cancelled) transferFail(e); });
  }
  function tryRtcReceive() {
    var t = T;
    if (typeof RTCPeerConnection === 'undefined') return Promise.resolve(null);
    return new Promise(function (resolve) {
      var settled = false;
      var envelopes = [];
      var total = 0;
      function done(v) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (t.pollTimer) clearInterval(t.pollTimer);
        resolve(v);
      }
      var pc = null;
      var timer = setTimeout(function () { if (!t.dcOpen) done(null); }, 8000);
      t.pollTimer = setInterval(function () {
        if (!T || t.cancelled) { done(null); return; }
        pollSignals(function (sig) {
          if (sig.type === 'offer' && sig.sdp && !pc) {
            try { pc = new RTCPeerConnection({ iceServers: [] }); } catch (e) { done(null); return; }
            t.pc = pc;
            pc.onicecandidate = function (e) {
              if (e.candidate) postSignal('candidate', { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate });
            };
            pc.ondatachannel = function (e) {
              var dc = e.channel;
              t.dc = dc;
              dc.onopen = function () {
                t.dcOpen = true;
                t.statusText = '局域网直连已建立，正在接收…';
                transferProgressUpdate();
              };
              dc.onmessage = function (ev) {
                var msg;
                try { msg = JSON.parse(ev.data); } catch (err) { return; }
                if (msg.kind === 'meta') {
                  total = msg.total;
                  t.totalBytes = msg.totalBytes || 0;
                  t.msgCount = msg.msgCount || 0;
                  t.sha256 = msg.sha256 || '';
                } else if (msg.kind === 'chunk' && msg.env) {
                  envelopes[msg.env.index] = msg.env;
                  t.doneBytes = Math.min(t.totalBytes || Infinity, t.doneBytes + CHUNK_SIZE);
                  transferProgressUpdate();
                } else if (msg.kind === 'fin') {
                  total = msg.total || total;
                  t.doneBytes = t.totalBytes;
                  transferProgressUpdate();
                  var list = [];
                  for (var i = 0; i < total; i++) {
                    if (!envelopes[i]) { done(null); return; }
                    list.push(envelopes[i]);
                  }
                  done(list);
                }
              };
              dc.onerror = function () { if (!t.dcOpen) done(null); };
            };
            pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp })
              .then(function () { return pc.createAnswer(); })
              .then(function (answer) {
                return pc.setLocalDescription(answer).then(function () {
                  return postSignal('answer', { sdp: answer.sdp });
                });
              }).catch(function () { done(null); });
          } else if (sig.type === 'candidate' && sig.candidate && pc) {
            pc.addIceCandidate(sig.candidate).catch(function () {});
          }
        });
      }, 900);
    });
  }
  function relayReceive() {
    var t = T;
    var envelopes = [];
    var total = 0;
    var contiguous = -1;
    var deadline = Date.now() + 15 * 60 * 1000;
    function next() {
      if (t.cancelled) return Promise.reject(new Error('已取消'));
      if (total && contiguous >= total - 1) {
        var list = [];
        for (var i = 0; i < total; i++) list.push(envelopes[i]);
        return Promise.resolve(list);
      }
      if (Date.now() > deadline) return Promise.reject(new Error('接收超时，请重新配对传输'));
      return api('/api/transfer/' + encodeURIComponent(t.pairId) + '/chunks?role=joiner&after=' + contiguous, transferOpts())
        .then(function (d) {
          var chunks = (d && d.chunks) || [];
          if (d && d.totalChunks) total = d.totalChunks;
          chunks.forEach(function (ch) {
            try {
              var env = JSON.parse(new TextDecoder().decode(b64ToBytes(ch.data)));
              envelopes[env.index] = env;
              if (env.total) total = env.total;
            } catch (e) {}
          });
          while (envelopes[contiguous + 1]) contiguous++;
          if (total) {
            t.totalBytes = total * CHUNK_SIZE;
            t.doneBytes = Math.min(t.totalBytes, (contiguous + 1) * CHUNK_SIZE);
            t.statusText = '中转接收中 ' + (contiguous + 1) + ' / ' + total + ' 块…';
            transferProgressUpdate();
          }
          if (!chunks.length) return sleep(1200).then(next);
          return next();
        });
    }
    return next();
  }
  function decryptAndImport(envelopes) {
    var t = T;
    t.statusText = '正在解密并校验完整性…';
    transferProgressUpdate();
    var parts = [];
    var chain = Promise.resolve();
    envelopes.forEach(function (env) {
      chain = chain.then(function () {
        return decryptChunk(t.aesKey, t.pairId, env).then(function (pt) { parts[env.index] = pt; });
      });
    });
    return chain.then(function () {
      var totalLen = parts.reduce(function (s, p) { return s + p.length; }, 0);
      var all = new Uint8Array(totalLen);
      var off = 0;
      parts.forEach(function (p) { all.set(p, off); off += p.length; });
      var payload = JSON.parse(new TextDecoder().decode(all));
      var messages = payload.messages || [];
      return sha256Hex(canonicalMessages(messages)).then(function (sha) {
        if (!payload.sha256) throw new Error('传输数据缺少完整性校验信息，已中止导入，请重新传输');
        if (sha !== payload.sha256) {
          throw new Error('完整性校验失败（sha256 不一致），已中止导入，请重新传输');
        }
        var deduped = dedupeMessages(messages);
        t.statusText = '校验通过，正在导入 ' + fmtCount(deduped.unique.length) + ' 条…';
        transferProgressUpdate();
        return importMessages(deduped.unique, {
          sourceAccount: payload.sourceAccount != null ? String(payload.sourceAccount) : '',
          sourceUserId: payload.sourceUserId != null ? payload.sourceUserId : payload.accountId
        }, t.verify).then(function (r) {
          var imported = r.imported;
          var skipped = r.skipped + deduped.skipped;
          var ack = { kind: 'ack', imported: imported, skipped: skipped };
          try { if (t.dc && t.dc.readyState === 'open') t.dc.send(JSON.stringify(ack)); } catch (e) {}
          return api('/api/transfer/' + encodeURIComponent(t.pairId) + '/complete', transferOpts({
            method: 'POST',
            body: { role: 'joiner', totalChunks: envelopes.length, msgCount: messages.length, sha256: payload.sha256 || sha }
          })).catch(function () {}).then(function () {
            refreshConversations().then(applyLocalCleared);
            paintTransferDone('接收完成', [
              '收到 ' + fmtCount(messages.length) + ' 条消息，导入 ' + fmtCount(imported) +
                ' 条，跳过重复 ' + fmtCount(skipped) + ' 条',
              '完整性校验 sha256 已对账通过',
              (payload.attachments && payload.attachments.length)
                ? '附件 ' + payload.attachments.length + ' 个以链接形式保留，可直接打开'
                : '无附件'
            ]);
          });
        });
      });
    });
  }
  function importMessages(messages, extra, verify) {
    var imported = 0, skipped = 0, downgraded = 0;
    var chain = Promise.resolve();
    for (var i = 0; i < messages.length; i += 5000) {
      (function (batch) {
        chain = chain.then(function () {
          return withVerifyRetry(verify, function (v) {
            return api('/api/backup/import', { method: 'POST',
              body: Object.assign({ messages: batch }, extra || {}, verifyFields(v)) });
          }).then(function (d) {
            imported += Number(d && d.imported) || 0;
            skipped += Number(d && d.skipped) || 0;
            downgraded += Number(d && d.downgraded) || 0;
          });
        });
      })(messages.slice(i, i + 5000));
    }
    return chain.then(function () {
      clearLocalClearedFor(messages);
      return { imported: imported, skipped: skipped, downgraded: downgraded, visibleImported: imported };
    });
  }

  /* ================= 页签四：云备份 / 文件导出导入 ================= */
  var SETTING_KEYS = ['xc_theme_color_id', 'xc_color_mode', 'xc_anim', 'xc_density', 'xc_font', 'xc_bubble'];
  function collectSettings() {
    var out = {};
    SETTING_KEYS.forEach(function (k) { var v = lsGet(k); if (v != null) out[k] = v; });
    try {
      if (root.XCMascot) {
        out.mascot = root.XCMascot.get();
        out.mascotDecor = root.XCMascot.getDecor();
      }
    } catch (e) {}
    return out;
  }
  function applySettings(s) {
    if (!s || typeof s !== 'object') return;
    SETTING_KEYS.forEach(function (k) {
      if (typeof s[k] === 'string' && s[k].length < 64) lsSet(k, s[k]);
    });
    try {
      if (root.XCTheme) {
        if (s.xc_theme_color_id && root.XCTheme.colors[s.xc_theme_color_id]) root.XCTheme.setColor(s.xc_theme_color_id);
        if (['light', 'dark', 'system'].indexOf(s.xc_color_mode) >= 0) root.XCTheme.setMode(s.xc_color_mode);
      }
      if (root.XCMascot) {
        if (['naimiao', 'landou'].indexOf(s.mascot) >= 0) root.XCMascot.set(s.mascot);
        if (typeof s.mascotDecor === 'boolean') root.XCMascot.setDecor(s.mascotDecor);
      }
    } catch (e) {}
    refreshHero();
  }
  function autoCfgKey() { return 'xc_auto_backup_' + currentUid(); }
  function readAutoCfg() {
    try { return JSON.parse(lsGet(autoCfgKey()) || '{}') || {}; } catch (e) { return {}; }
  }
  function saveAutoCfg(cfg) { lsSet(autoCfgKey(), JSON.stringify(cfg)); }
  /* (排查 M1) 自动备份密码不再明文存 localStorage：用本机 IndexedDB 里的
     不可导出设备密钥（WebCrypto AES-GCM）加密后存。仍属本机保管，
     共用设备/清浏览器数据后需重设，界面明示风险。 */
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!root.indexedDB) return reject(new Error('no-idb'));
      var req = root.indexedDB.open('xc_secure_store', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('keys'); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('keys', 'readonly').objectStore('keys').get(key);
        tx.onsuccess = function () { resolve(tx.result || null); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbPut(key, val) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('keys', 'readwrite').objectStore('keys').put(val, key);
        tx.onsuccess = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function deviceKey() {
    var id = 'auto_backup_key_' + currentUid();
    return idbGet(id).then(function (k) {
      if (k) return k;
      return subtle().subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        .then(function (k2) { return idbPut(id, k2).then(function () { return k2; }); });
    });
  }
  function encryptAutoPw(password) {
    return deviceKey().then(function (key) {
      var iv = randomBytes(12);
      return subtle().subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(password))
        .then(function (ct) { return { iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(ct)) }; });
    });
  }
  function decryptAutoPw(enc) {
    if (!enc || !enc.iv || !enc.data) return Promise.resolve(null);
    return deviceKey().then(function (key) {
      return subtle().subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(enc.iv) }, key, b64ToBytes(enc.data));
    }).then(function (pt) { return new TextDecoder().decode(pt); }).catch(function () { return null; });
  }
  function cloudSvg() {
    return '<svg width="168" height="92" viewBox="0 0 168 92" aria-hidden="true">' +
      '<path d="M46 78 a24 24 0 0 1 -2-47.8 A34 34 0 0 1 110 22 a26 26 0 0 1 14 50.6 A20 20 0 0 1 118 78 Z" ' +
      'fill="var(--panel2)" stroke="var(--border2)" stroke-width="3" stroke-linejoin="round"/>' +
      '<g class="sb-upload-arrow" stroke="var(--xc-mascot-accent,#E87A9A)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
      '<path d="M84 66 L84 40"/><path d="M72 50 L84 38 L96 50"/></g></svg>';
  }
  function renderBackupPane() {
    var pane = paneEl('backup');
    if (!pane) return;
    pane.innerHTML = skeletonHtml(4);
    Promise.all([
      api('/api/backup').catch(function (e) { return { error: e }; }),
      api('/api/storage/export-policy').catch(function () { return null; })
    ]).then(function (r) {
      if (state.tab !== 'backup') return;
      state.backups = r[0];
      state.exportPolicy = r[1] && (r[1].policy || r[1]);
      paintBackup(pane);
    });
  }
  function paintBackup(pane) {
    var data = state.backups || {};
    var list = data.backups || data.list || [];
    var policy = state.exportPolicy || { allowExport: true, forceEncryption: true, maxExportMb: 100 };
    var auto = readAutoCfg();
    var timeline = list.length
      ? '<div class="sb-timeline">' + list.map(function (b, idx) {
          var isAuto = /自动备份/.test(b.name || '');
          var isSnap = /恢复前快照/.test(b.name || '');
          return '<div class="sb-backup-item" style="animation-delay:' + (idx * 55) + 'ms">' +
            '<div class="sb-backup-head"><span class="sb-backup-name">' + esc(b.name || '未命名备份') + '</span>' +
            (isAuto ? '<span class="sb-auto-tag">自动</span>' : '') +
            (isSnap ? '<span class="sb-auto-tag">快照</span>' : '') +
            '<span class="sb-backup-time">' + esc(fmtDateTime(b.createdAt)) + '</span></div>' +
            '<div class="sb-backup-meta">' + fmtBytes(b.size) + ' · ' + fmtCount(b.msgCount) + ' 条消息' +
              (b.restoredAt ? ' · 上次恢复 ' + esc(fmtDateTime(b.restoredAt)) : '') + '</div>' +
            '<div class="sb-backup-actions">' +
              '<button type="button" class="sb-btn small primary" data-sb-restore="' + esc(b.id) + '">恢复</button>' +
              '<button type="button" class="sb-btn small ghost-danger" data-sb-del-backup="' + esc(b.id) + '">删除</button>' +
            '</div></div>';
        }).join('') + '</div>'
      : '<div class="sb-empty"><div class="sb-empty-mascot">' + mascotSvg('sleep', 96) + '</div>' +
        '还没有云备份。点上方按钮，' + esc(mascotName()) + '帮你把聊天记录加密存到云端。</div>';
    pane.innerHTML =
      '<div class="sb-card"><div class="sb-cloud-hero">' +
        '<div class="sb-cloud-svg">' + cloudSvg() + '</div>' +
        '<div class="sb-cloud-mascot"><span>' + mascotSvg('happy', 84) + '</span></div>' +
      '</div>' +
      '<div data-sb-backup-progress></div>' +
      '<button type="button" class="sb-btn mascot block" data-sb-backup-now>一键备份到云端</button>' +
      '<div class="sb-note" style="margin-top:10px;text-align:center">备份在本机用你的备份密码加密（PBKDF2 + AES-GCM），' +
      '服务器只存密文、看不到内容。<b>忘记备份密码将无法恢复</b>，请记牢。主题与吉祥物选择会一并打包。</div>' +
      (data.usedBytes != null ? '<div class="sb-note" style="margin-top:6px;text-align:center">已用 ' +
        fmtBytes(data.usedBytes) + (data.limits ? ' / 上限 ' + fmtBytes(data.limits.perUserCapacityBytes) +
        '，最多 ' + data.limits.maxBackupsPerUser + ' 份' : '') + '</div>' : '') +
      '</div>' +
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('clock', 18) + '</span>备份记录</div>' +
        '<div style="margin-top:6px">' + timeline + '</div></div>' +
      '<div class="sb-card"><div class="sb-switch-row"><div class="sb-switch-txt">' +
          '<div class="sb-switch-name">自动备份</div>' +
          '<div class="sb-note">打开小聊时检查：距上次备份超过 24 小时、在线且非蜂窝网络时自动备份。' +
          '备份密码会用本机设备密钥加密后存在本机（不是明文），但共用设备仍请勿开启；' +
          '站长开启二次验证或关闭自动备份时，自动备份不会静默执行。自动备份满额时自动淘汰最旧的自动份，手动备份不会被淘汰。</div></div>' +
        '<input type="checkbox" class="ios-sw" data-sb-auto ' + (auto.on ? 'checked' : '') + '></div>' +
        (auto.lastAt ? '<div class="sb-note" style="margin-top:8px">上次备份：' + esc(fmtDateTime(auto.lastAt)) + '</div>' : '') +
      '</div>' +
      '<div class="sb-card"><div class="sb-card-title"><span class="sb-title-ic">' + icon('download', 18) + '</span>U 盘 / 文件导出导入</div>' +
        '<div class="sb-note" style="margin:10px 0 12px">' + (policy.allowExport
          ? '把聊天记录导出为文件存到 U 盘或电脑，或从文件导入回来。' +
            (policy.forceEncryption ? '站长已开启<b>强制加密</b>，导出文件必须用备份密码加密。' : '建议加密导出，防文件丢失泄露。') +
            '站长关闭导出时，云备份/传输/文件导出都不能导出新记录。' +
            '单包上限 ' + policy.maxExportMb + ' MB。导出导入只记审计（类型/条数/大小），不记内容。'
          : '站长已关闭文件导出功能，如需导出请联系站长。云备份与设备传输不受影响。') + '</div>' +
        '<div class="sb-btn-row">' +
          '<button type="button" class="sb-btn" data-sb-export-file ' + (policy.allowExport ? '' : 'disabled') + '>导出到文件</button>' +
          '<button type="button" class="sb-btn" data-sb-export-usb ' + (policy.allowExport ? '' : 'disabled') + '>导出到 U 盘</button>' +
        '</div><div class="sb-btn-row" style="margin-top:10px">' +
          '<button type="button" class="sb-btn" data-sb-import-file>从文件导入</button>' +
          '<button type="button" class="sb-btn" data-sb-import-usb>从 U 盘导入</button>' +
        '</div>' +
        '<input type="file" data-sb-file-input accept=".xcbak,.json,application/json" hidden>' +
      '</div>';
    pane.querySelector('[data-sb-backup-now]').addEventListener('click', function () { startCloudBackup(false); });
    pane.querySelectorAll('[data-sb-restore]').forEach(function (b) {
      b.addEventListener('click', function () {
        var item = list.filter(function (x) { return String(x.id) === b.getAttribute('data-sb-restore'); })[0];
        startRestore(item);
      });
    });
    pane.querySelectorAll('[data-sb-del-backup]').forEach(function (b) {
      b.addEventListener('click', function () {
        var item = list.filter(function (x) { return String(x.id) === b.getAttribute('data-sb-del-backup'); })[0];
        deleteBackup(item);
      });
    });
    var autoSw = pane.querySelector('[data-sb-auto]');
    autoSw.addEventListener('change', function () { toggleAutoBackup(autoSw.checked, pane); });
    var fileInput = pane.querySelector('[data-sb-file-input]');
    var importType = 'file-import';
    pane.querySelector('[data-sb-export-file]').addEventListener('click', function () { exportToFile('file-export'); });
    pane.querySelector('[data-sb-export-usb]').addEventListener('click', function () { if (safBridge()) exportToUsbFolder(); else exportToFile('usb-export'); });
    pane.querySelector('[data-sb-import-file]').addEventListener('click', function () { importType = 'file-import'; fileInput.click(); });
    pane.querySelector('[data-sb-import-usb]').addEventListener('click', function () { if (safBridge()) importFromUsbFolder(); else { importType = 'usb-import'; fileInput.click(); } });
    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (f) importFromFile(f, importType);
    });
  }
  function backupProgress(text, pct) {
    var pane = paneEl('backup');
    var zone = pane && pane.querySelector('[data-sb-backup-progress]');
    if (!zone) return;
    if (text == null) { zone.innerHTML = ''; return; }
    zone.innerHTML =
      '<div class="sb-clean-stage" style="height:84px">' +
        '<div class="sb-runner" data-sb-brunner><div class="sb-runner-inner">' + mascotSvg('loading', 58) + '</div></div>' +
        '<div class="sb-clean-track"><div class="sb-clean-fill" style="width:' + (pct || 0) + '%"></div></div>' +
      '</div><div class="sb-progress-meta"><span>' + esc(text) + '</span><span>' + (pct || 0) + '%</span></div>';
    var runner = zone.querySelector('[data-sb-brunner]');
    if (runner && zone.clientWidth) runner.style.left = Math.max(0, (zone.clientWidth - 84) * (pct || 0) / 100) + 'px';
  }
  /* 备份密码弹层：confirm=true 时两次输入；返回密码或 null */
  function askBackupPassword(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var done = false;
      function finish(v) { if (done) return; done = true; sheetCleanup = null; closeSheet(); resolve(v); }
      sheetCleanup = function () { if (!done) { done = true; resolve(null); } };
      openSheet(function (sheet) {
        sheetHead(sheet, 'cute', opts.title || '备份密码', opts.sub ||
          '用这个密码加密备份。忘记密码将无法恢复，服务器也帮不了你。');
        var f1 = el('div', 'sb-field');
        f1.style.marginTop = '14px';
        var pw1 = pwField(opts.confirm ? '备份密码（至少 8 位）' : '备份密码');
        f1.appendChild(pw1.wrap);
        sheet.appendChild(f1);
        var pw2 = null;
        if (opts.confirm) {
          var f2 = el('div', 'sb-field');
          pw2 = pwField('再输一次确认');
          f2.appendChild(pw2.wrap);
          sheet.appendChild(f2);
        }
        var err = el('div', 'sb-verify-err');
        sheet.appendChild(err);
        if (opts.confirm) {
          pw1.input.addEventListener('input', function () {
            var st = backupPasswordStrength(pw1.input.value);
            err.textContent = pw1.input.value ? '密码强度：' + st.label + '（建议 12 位以上、字母+数字+符号混合）' : '';
          });
        }
        var btns = el('div', 'sb-sheet-btns');
        var cancel = el('button', 'sb-btn', '取消');
        var ok = el('button', 'sb-btn primary', opts.okText || '确定');
        cancel.type = ok.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        ok.addEventListener('click', function () {
          var v = pw1.input.value;
          if (opts.confirm && !backupPasswordStrength(v).ok) { err.textContent = '备份密码至少 8 位，请加长后再试'; return; }
          if (!v) { err.textContent = '请输入备份密码'; return; }
          if (pw2 && pw2.input.value !== v) { err.textContent = '两次输入的密码不一致'; return; }
          finish(v);
        });
        btns.appendChild(cancel);
        btns.appendChild(ok);
        sheet.appendChild(btns);
        setTimeout(function () { pw1.input.focus(); }, 60);
      });
    });
  }
  function doCloudBackup(password, name, verify, isAuto) {
    backupProgress('正在整理聊天记录…', 8);
    return fetchExport(null, function (got, total) {
      backupProgress('正在整理聊天记录 ' + fmtCount(got) + ' / ' + fmtCount(total) + ' 条…',
        total ? Math.round(8 + got / total * 32) : 20);
    }, verify).then(function (messages) {
      return buildPayload(messages, { settings: collectSettings() }).then(function (payload) {
        backupProgress('正在本机加密…', 55);
        return encryptBackup(JSON.stringify(payload), password).then(function (enc) {
          backupProgress('正在上传密文到云端…', 78);
          /* (排查 H10) App 桥单次约 32MB：超限明确提示，不静默失败/截断 */
          if (safBridge() && enc.cipherBytes > 30 * 1024 * 1024) {
            throw new Error('这份备份约 ' + fmtBytes(enc.cipherBytes) + '，超过 App 单次上传上限（约 30MB）。请先清理旧聊天分批备份，或改用网页版备份，或联系站长调高上限。');
          }
          return sha256Hex(b64ToBytes(enc.data)).then(function (cipherSha) {
            return withVerifyRetry(verify, function (v) {
              return api('/api/backup', {
                method: 'POST',
                body: Object.assign({
                  name: name, size: enc.cipherBytes, msgCount: payload.msgCount, auto: !!isAuto,
                  sha256: cipherSha, kdfSalt: enc.kdfSalt, iv: enc.iv, data: enc.data
                }, verifyFields(v))
              });
            }).then(function (d) {
              backupProgress('备份完成', 100);
              var cfg = readAutoCfg();
              cfg.lastAt = Date.now();
              saveAutoCfg(cfg);
              return d;
            });
          });
        });
      });
    });
  }
  function startCloudBackup(isAuto, savedPassword) {
    if (state.busy) return Promise.resolve(false);
    var verifyPromise = isAuto ? Promise.resolve(null)
      : verifyIdentity({ reason: '备份聊天记录到云端需要验证身份' });
    return verifyPromise.then(function (verify) {
      if (!isAuto && !verify) return false;
      var pwPromise = savedPassword ? Promise.resolve(savedPassword)
        : askBackupPassword({ confirm: true, title: '设置备份密码', okText: '开始备份' });
      return pwPromise.then(function (password) {
      if (!password) return false;
      state.busy = true;
      var name = (isAuto ? '自动备份 ' : '手动备份 ') + fmtDateTime(Date.now());
      return doCloudBackup(password, name, verify, isAuto).then(function () {
        state.busy = false;
        toastMsg('云备份完成');
        setTimeout(function () { backupProgress(null); renderBackupPane(); }, 700);
        return true;
      }).catch(function (e) {
        state.busy = false;
        backupProgress(null);
        toastMsg(errText(e));
        return false;
      });
      });
    });
  }
  function toggleAutoBackup(on, pane) {
    var cfg = readAutoCfg();
    if (!on) {
      cfg.on = false;
      delete cfg.pw;
      delete cfg.pwEnc;
      saveAutoCfg(cfg);
      toastMsg('自动备份已关闭，本机记住的备份密码已清除');
      return;
    }
    confirmSheet({
      pose: 'think', okText: '同意并开启',
      title: '开启自动备份？',
      sub: '自动备份需要把备份密码记在本机：会用本机设备密钥加密后存储，不是明文。' +
        '但共用设备或借给别人用时，对方仍可能恢复你的备份；清浏览器数据后需要重新设置。确认开启？'
    }).then(function (ok) {
      if (!ok) { renderBackupPane(); return; }
      return askBackupPassword({ confirm: true, title: '自动备份密码', okText: '开启自动备份',
        sub: '之后自动与手动备份建议用同一个密码。这个密码只记在本机。' });
    }).then(function (password) {
      if (!password) { renderBackupPane(); return; }
      return encryptAutoPw(password).then(function (enc) {
        cfg.on = true;
        cfg.pwEnc = enc;
        delete cfg.pw;
        saveAutoCfg(cfg);
        toastMsg('自动备份已开启（密码已加密存本机）');
        renderBackupPane();
        maybeAutoBackup();
      }).catch(function () {
        toastMsg('本机不支持安全存储备份密码，自动备份未开启');
        renderBackupPane();
      });
    });
  }
  function maybeAutoBackup() {
    var cfg = readAutoCfg();
    var conn = navigator.connection || {};
    var net = { online: navigator.onLine !== false, type: conn.type || '' };
    if (!autoBackupDue(cfg, Date.now(), net)) return;
    if (!lsGet('xc_token')) return;
    /* (排查 M2/H4) 先读站长策略：关闭自动备份、关闭导出、或开启二次验证时不静默自动备份 */
    api('/api/storage/config').then(function (d) {
      var c = (d && d.config) || d || {};
      if (c.autoBackupEnabled === false) return null;
      if (c.allowExport === false) return null;
      if (c.verifyStrength && c.verifyStrength !== 'off') return null;
      if (cfg.pw && !cfg.pwEnc) {
        /* 旧版明文密码迁移为设备加密存储后立即抹掉明文 */
        return encryptAutoPw(cfg.pw).then(function (enc) {
          cfg.pwEnc = enc; delete cfg.pw; saveAutoCfg(cfg);
          return decryptAutoPw(enc);
        }).catch(function () { return null; });
      }
      return decryptAutoPw(cfg.pwEnc);
    }).then(function (password) {
      if (!password) return; /* 没记住密码无法静默加密，不假装自动备份 */
      return startCloudBackup(true, password).then(function (ok) {
        if (ok) toastMsg('已自动备份到云端');
      });
    }).catch(function () {});
  }
  function startRestore(item) {
    if (!item || state.busy) return;
    if (safBridge() && item.size > 24 * 1024 * 1024) {
      toastMsg('这份备份约 ' + fmtBytes(item.size) + '，超过 App 单次下载上限（约 24MB 密文）。请改用网页版恢复，或分批备份后再恢复。');
      return;
    }
    confirmSheet({
      pose: 'think', okText: '继续恢复',
      title: '恢复这份备份？',
      sub: '将把「' + (item.name || '备份') + '」（' + fmtCount(item.msgCount) +
        ' 条）导入当前账号，重复消息自动跳过。恢复前会自动先给当前记录做一份快照备份。'
    }).then(function (ok) {
      if (!ok) return null;
      return verifyIdentity({ reason: '恢复云备份需要验证身份' });
    }).then(function (verify) {
      if (!verify) return;
      return askBackupPassword({ title: '输入备份密码', okText: '解密恢复',
        sub: '输入当初备份时设置的密码。密码不对将无法解密。' }).then(function (password) {
        if (!password) return;
        state.busy = true;
        backupProgress('正在下载并解密备份…', 15);
        return withVerifyRetry(verify, function (v) {
          return api('/api/backup/' + encodeURIComponent(item.id) + '/download', {
            method: 'POST', body: verifyFields(v)
          });
        }).then(function (d) {
          return decryptBackup(d, password).catch(function () {
            throw new Error('备份密码不正确，无法解密');
          });
        }).then(function (plain) {
          var payload = JSON.parse(plain);
          var messages = payload.messages || [];
          return sha256Hex(canonicalMessages(messages)).then(function (sha) {
            if (!payload.sha256) throw new Error('备份缺少完整性校验信息，已中止恢复');
            if (sha !== payload.sha256) throw new Error('备份完整性校验失败，已中止恢复');
            var cross = isCrossAccount(payload, meIdentity());
            var crossGate = cross ? confirmSheet({
              pose: 'think', danger: true, okText: '仍要导入', cancelText: '中止恢复',
              title: '这份备份属于另一个账号',
              sub: '警告：备份的来源账号与当前账号不一致，导入后消息只会进入当前账号视图。请确认不是串号，再继续。'
            }).then(function (go) { if (!go) throw new Error('已中止恢复'); }) : Promise.resolve();
            return crossGate.then(function () {
            backupProgress('正在给当前记录做恢复前快照…', 42);
            return doCloudBackup(password, '恢复前快照 ' + fmtDateTime(Date.now()), verify, false)
              .catch(function (e) {
                return confirmSheet({
                  pose: 'empty', danger: true, okText: '仍要恢复', cancelText: '中止恢复',
                  title: '快照备份失败',
                  sub: errText(e) + '。没有快照直接恢复，万一导入有问题将无法回滚。仍要继续？'
                }).then(function (go) { if (!go) throw new Error('已中止恢复'); });
              })
              .then(function () {
                backupProgress('正在导入 ' + fmtCount(messages.length) + ' 条消息…', 70);
                var deduped = dedupeMessages(messages);
                return importMessages(deduped.unique, {
                  sourceAccount: payload.sourceAccount != null ? String(payload.sourceAccount) : '',
                  sourceUserId: payload.sourceUserId != null ? payload.sourceUserId : payload.accountId
                }, verify).then(function (r) {
                  applySettings(payload.settings);
                  return api('/api/backup/' + encodeURIComponent(item.id) + '/restored', { method: 'POST', body: {} })
                    .catch(function () {}).then(function () {
                      state.busy = false;
                      backupProgress('恢复完成', 100);
                      refreshConversations().then(applyLocalCleared);
                      toastMsg('恢复完成：' + fmtCount(r.visibleImported) + ' 条已恢复可见，跳过重复 ' +
                        fmtCount(r.skipped + deduped.skipped) + ' 条' +
                        (payload.e2eeSkipped ? '；备份时另有 ' + fmtCount(payload.e2eeSkipped) + ' 条加密消息未包含' : ''));
                      setTimeout(function () { backupProgress(null); renderBackupPane(); }, 800);
                    });
                });
              });
            });
          });
        }).catch(function (e) {
          state.busy = false;
          backupProgress(null);
          toastMsg(errText(e));
        });
      });
    });
  }
  function deleteBackup(item) {
    if (!item || state.busy) return;
    confirmSheet({
      pose: 'empty', danger: true, okText: '删除备份',
      title: '删除这份备份？',
      sub: '「' + (item.name || '备份') + '」删除后云端密文一并清除，无法找回。'
    }).then(function (ok) {
      if (!ok) return null;
      return verifyIdentity({ reason: '删除云备份需要验证身份' });
    }).then(function (verify) {
      if (!verify) return;
      state.busy = true;
      return withVerifyRetry(verify, function (v) {
        return api('/api/backup/' + encodeURIComponent(item.id), {
          method: 'DELETE', body: verifyFields(v)
        });
      }).then(function () {
        state.busy = false;
        toastMsg('备份已删除');
        renderBackupPane();
      }).catch(function (e) {
        state.busy = false;
        toastMsg(errText(e));
      });
    });
  }
  function reportExportEvent(type, msgCount, bytes, encrypted) {
    return api('/api/storage/export-event', {
      method: 'POST', body: { type: type, msgCount: msgCount, bytes: bytes, encrypted: !!encrypted }
    }).catch(function () {});
  }
  function exportToFile(type) {
    if (state.busy) return;
    var policy = state.exportPolicy || { allowExport: true, forceEncryption: true, maxExportMb: 100 };
    if (!policy.allowExport) { toastMsg('站长已关闭文件导出'); return; }
    verifyIdentity({ reason: '导出聊天记录到文件需要验证身份' }).then(function (verify) {
      if (!verify) return;
      var choose = policy.forceEncryption ? Promise.resolve('encrypt') : chooseEncryptSheet();
      return choose.then(function (choice) {
        var resolved = resolveEncryptChoice(choice, !!policy.forceEncryption);
        if (!resolved) { toastMsg('已取消导出'); return; }
        var useEncrypt = resolved === 'encrypt';
        var pwPromise = useEncrypt
          ? askBackupPassword({ confirm: true, title: '导出加密密码', okText: '加密导出' })
          : Promise.resolve(null);
        return pwPromise.then(function (password) {
          if (useEncrypt && !password) return;
          state.busy = true;
          backupProgress('正在整理聊天记录…', 10);
          return fetchExport(null, null, verify).then(function (messages) {
            return buildPayload(messages, { settings: collectSettings() });
          }).then(function (payload) {
            var plain = JSON.stringify(payload);
            var packPromise = useEncrypt
              ? encryptBackup(plain, password).then(function (enc) {
                  return sha256Hex(b64ToBytes(enc.data)).then(function (sha) {
                    return { app: 'xiaochat-backup', v: 1, encrypted: true, exportedAt: Date.now(),
                      accountId: payload.accountId, sourceUserId: payload.sourceUserId, sourceAccount: payload.sourceAccount,
                      msgCount: payload.msgCount, sha256: sha, kdfSalt: enc.kdfSalt, iv: enc.iv, data: enc.data };
                  });
                })
              : Promise.resolve({ app: 'xiaochat-backup', v: 1, encrypted: false, exportedAt: Date.now(),
                  accountId: payload.accountId, sourceUserId: payload.sourceUserId, sourceAccount: payload.sourceAccount,
                  msgCount: payload.msgCount, sha256: payload.sha256, payload: payload });
            return packPromise.then(function (pack) {
              var text = JSON.stringify(pack);
              var bytes = new TextEncoder().encode(text).length;
              var maxBytes = (policy.maxExportMb || 100) * 1024 * 1024;
              if (bytes > maxBytes) {
                throw new Error('导出包 ' + fmtBytes(bytes) + ' 超过单包上限 ' + policy.maxExportMb +
                  ' MB，请先清理旧聊天分批导出，或联系站长调高上限');
              }
              var blob = new Blob([text], { type: 'application/json' });
              var a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'xiaochat-backup-' + new Date().toISOString().slice(0, 10) + '.xcbak';
              document.body.appendChild(a);
              a.click();
              setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
              return reportExportEvent(type, payload.msgCount, bytes, useEncrypt).then(function () {
                state.busy = false;
                backupProgress(null);
                toastMsg('已导出 ' + fmtCount(payload.msgCount) + ' 条（' + fmtBytes(bytes) + '）' +
                  (type === 'usb-export' ? '，请把文件存到 U 盘' : '') +
                  (e2eeNote() ? '；' + e2eeNote() : ''));
              });
            });
          }).catch(function (e) {
            state.busy = false;
            backupProgress(null);
            toastMsg(errText(e));
          });
        });
      });
    });
  }

  /* ---------- U盘 SAF 文件夹导出/导入（原生桥 XCBridge，网页版走文件兜底） ---------- */
  function safBridge() { return (root.XCBridge && typeof root.XCBridge.safPickDir === 'function') ? root.XCBridge : null; }
  var safSeq = 0;
  function safCall(method, args) {
    return new Promise(function (resolve, reject) {
      var bridge = safBridge(); if (!bridge) return reject(new Error('当前环境不支持选择 U 盘目录'));
      var cb = '__xcSafCb' + (++safSeq);
      var timer = setTimeout(function () { cleanup(); reject(new Error('U 盘操作超时，请确认 U 盘已插好')); }, 120000);
      function cleanup() { clearTimeout(timer); try { delete root[cb]; } catch (e) { root[cb] = null; } }
      root[cb] = function (v) { cleanup(); resolve(v); };
      try { bridge[method].apply(bridge, args.concat([cb])); } catch (e) { cleanup(); reject(e); }
    });
  }
  function bytesToB64(bytes) { var bin=''; for (var i=0;i<bytes.length;i+=32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i+32768)); return btoa(bin); }
  function safWriteText(uri, relPath, text, onProgress) {
    var bytes = new TextEncoder().encode(text); var CH = 512 * 1024; var off = 0;
    function step() {
      if (off >= bytes.length && bytes.length > 0) return Promise.resolve(bytes.length);
      var slice = bytes.subarray(off, Math.min(bytes.length, off + CH));
      return safCall('safWriteChunk', [uri, relPath, bytesToB64(slice), off === 0 ? 0 : 1]).then(function (r) {
        if (r !== 'ok') throw new Error('写入 U 盘失败：' + r);
        off += slice.length; if (onProgress) onProgress(off, bytes.length);
        return bytes.length === 0 ? bytes.length : step();
      });
    }
    return step();
  }
  function safReadText(uri, relPath) {
    var parts = []; var off = 0; var CH = 1024 * 1024;
    function step() {
      return safCall('safReadChunk', [uri, relPath, off, CH]).then(function (b64) {
        if (typeof b64 !== 'string' || b64.indexOf('error:') === 0) throw new Error('读取 U 盘失败：' + b64);
        if (!b64) return new TextDecoder().decode(concatBytes(parts));
        var b = b64ToBytes(b64); parts.push(b); off += b.length;
        return b.length < CH ? new TextDecoder().decode(concatBytes(parts)) : step();
      });
    }
    function concatBytes(arr) { var n = arr.reduce(function (a, b) { return a + b.length; }, 0); var out = new Uint8Array(n); var o = 0; arr.forEach(function (b) { out.set(b, o); o += b.length; }); return out; }
    return step();
  }
  function exportToUsbFolder() {
    if (state.busy) return;
    var policy = state.exportPolicy || { allowExport: true, forceEncryption: true, maxExportMb: 100 };
    if (!policy.allowExport) { toastMsg('站长已关闭文件导出'); return; }
    verifyIdentity({ reason: '导出聊天记录到 U 盘需要验证身份' }).then(function (verify) {
      if (!verify) return;
      var choose = policy.forceEncryption ? Promise.resolve('encrypt')
        : chooseEncryptSheet('加密导出需要备份密码，U 盘丢了别人也看不到。明文导出任何人拿到 U 盘都能看，请谨慎。点取消或遮罩将中止导出。');
      return choose.then(function (choice) {
        var resolved = resolveEncryptChoice(choice, !!policy.forceEncryption);
        if (!resolved) { toastMsg('已取消导出'); return; }
        var useEncrypt = resolved === 'encrypt';
        var pwPromise = useEncrypt ? askBackupPassword({ confirm: true, title: '导出加密密码', okText: '下一步选 U 盘' }) : Promise.resolve(null);
        return pwPromise.then(function (password) {
          if (useEncrypt && !password) return;
          toastMsg('请选择 U 盘或移动硬盘里的文件夹');
          return safCall('safPickDir', []).then(function (uri) {
            if (!uri || uri === 'cancel') { toastMsg('已取消选择'); return; }
            state.busy = true; backupProgress('正在整理聊天记录…', 8);
            return fetchExport(null, null, verify).then(function (messages) { return buildPayload(messages, { settings: collectSettings() }); })
            .then(function (payload) {
              var plain = JSON.stringify(payload);
              var packPromise = useEncrypt ? encryptBackup(plain, password).then(function (enc) {
                return sha256Hex(b64ToBytes(enc.data)).then(function (sha) {
                  return { app: 'xiaochat-backup', v: 1, encrypted: true, exportedAt: Date.now(), accountId: payload.accountId, sourceUserId: payload.sourceUserId, sourceAccount: payload.sourceAccount, msgCount: payload.msgCount, sha256: sha, kdfSalt: enc.kdfSalt, iv: enc.iv, data: enc.data };
                });
              }) : Promise.resolve({ app: 'xiaochat-backup', v: 1, encrypted: false, exportedAt: Date.now(), accountId: payload.accountId, sourceUserId: payload.sourceUserId, sourceAccount: payload.sourceAccount, msgCount: payload.msgCount, sha256: payload.sha256, payload: payload });
              return packPromise.then(function (pack) {
                var text = JSON.stringify(pack); var bytes = new TextEncoder().encode(text).length;
                var maxBytes = (policy.maxExportMb || 100) * 1024 * 1024;
                if (bytes > maxBytes) throw new Error('导出包 ' + fmtBytes(bytes) + ' 超过单包上限 ' + policy.maxExportMb + ' MB，请先清理旧聊天分批导出，或联系站长调高上限');
                var d = new Date(); var pad = function (n) { return (n < 10 ? '0' : '') + n; };
                var stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); /* (排查 M9) 秒级后缀防同名覆盖 */
                var acct = 'account-' + (currentAccountId() || 'me');
                var dir = '小聊备份/' + acct + '/' + stamp;
                var manifest = { app: '小聊 XiaoChat', appVersion: '1.9.0', format: 'xiaochat-usb-backup', v: 1,
                  accountId: currentAccountId(), sourceUserId: currentAccountId(),
                  sourceAccount: currentAccountName() || String(currentAccountId() || ''),
                  exportedAt: Date.now(), msgCount: payload.msgCount,
                  encrypted: !!useEncrypt, sha256: pack.sha256 || payload.sha256, attachments: (payload.attachments || []).length,
                  note: '附件本体保留在小聊服务器，清单见 chat 数据内 attachments；恢复请在小聊 App「存储空间与备份」里选此文件夹导入。' };
                backupProgress('正在写入 U 盘…', 30);
                return safWriteText(uri, dir + '/chat.enc.tmp', text, function (done, total) {
                    backupProgress('正在写入 U 盘 ' + fmtBytes(done) + ' / ' + fmtBytes(total), 30 + Math.round(done / total * 55));
                  })
                  .then(function () { return safCall('safRename', [uri, dir + '/chat.enc.tmp', 'chat.enc']); })
                  .then(function (r) { if (r !== 'ok') throw new Error('U 盘改名失败：' + r);
                    return safWriteText(uri, dir + '/manifest.json', JSON.stringify(manifest, null, 2)); })
                  .then(function () { return safWriteText(uri, dir + '/README.txt',
                    '小聊聊天记录备份\r\n导出时间：' + d.toLocaleString() + '\r\n消息条数：' + payload.msgCount +
                    '\r\n加密：' + (useEncrypt ? '是（导入时需输入导出密码）' : '否') +
                    '\r\n恢复方法：打开小聊 App → 我的 → 存储空间与备份 → 从 U 盘导入，选择本文件夹。\r\n请勿改名或删除 manifest.json 与 chat.enc。'); })
                  .then(function () { return safWriteText(uri, dir + '/COMPLETE', 'ok'); })
                  .then(function () { return reportExportEvent('usb-export', payload.msgCount, bytes, useEncrypt); })
                  .then(function () { state.busy = false; backupProgress(null);
                    toastMsg('已导出到 U 盘「' + dir + '」，共 ' + fmtCount(payload.msgCount) + ' 条' + (e2eeNote() ? '；' + e2eeNote() : '')); });
              });
            }).catch(function (e) { state.busy = false; backupProgress(null); toastMsg(errText(e)); });
          });
        });
      });
    });
  }
  function importFromUsbFolder() {
    if (state.busy) return;
    verifyIdentity({ reason: '从 U 盘导入聊天记录需要验证身份' }).then(function (verify) {
      if (!verify) return;
      toastMsg('请选择 U 盘里的备份文件夹（或「小聊备份」文件夹）');
      return safCall('safPickDir', []).then(function (uri) {
        if (!uri || uri === 'cancel') { toastMsg('已取消选择'); return; }
        state.busy = true; backupProgress('正在识别备份…', 10);
        function tryManifest(rel) { return safReadText(uri, rel + 'manifest.json').then(function (t) { return { rel: rel, manifest: JSON.parse(t) }; }); }
        return tryManifest('').catch(function () {
          return safCall('safList', [uri, '小聊备份']).then(function (json) {
            var accts = JSON.parse(json || '[]').filter(function (x) { return x.isDir; });
            if (!accts.length) throw new Error('没找到小聊备份，请选择备份文件夹或「小聊备份」文件夹');
            /* (排查 M9) 多账号目录让用户选，不默认拿第一个 */
            var pickAcct = accts.length === 1 ? Promise.resolve(accts[0].name)
              : (state.busy = false, backupProgress(null),
                 chooseFromListSheet('选择要导入的账号备份', 'U 盘里有多个账号的备份，请选一份。',
                   accts.map(function (a) { return { label: a.name, value: a.name }; })));
            return pickAcct.then(function (acctName) {
              if (!acctName) throw new Error('已取消选择');
              state.busy = true; backupProgress('正在识别备份…', 10);
              return safCall('safList', [uri, '小聊备份/' + acctName]).then(function (json2) {
                var dirs = JSON.parse(json2 || '[]').filter(function (x) { return x.isDir; }).sort(function (a, b) { return b.name < a.name ? -1 : 1; });
                if (!dirs.length) throw new Error('备份文件夹为空');
                var pickDir = dirs.length === 1 ? Promise.resolve(dirs[0].name)
                  : (state.busy = false, backupProgress(null),
                     chooseFromListSheet('选择一份备份', '按导出时间排列，最新在最上面。',
                       dirs.map(function (d) { return { label: d.name, value: d.name }; })));
                return pickDir.then(function (dirName) {
                  if (!dirName) throw new Error('已取消选择');
                  state.busy = true;
                  return tryManifest('小聊备份/' + acctName + '/' + dirName + '/');
                });
              });
            });
          });
        }).then(function (found) {
          var m = found.manifest;
          if (!m || m.format !== 'xiaochat-usb-backup') throw new Error('这不是小聊 U 盘备份（manifest 不匹配）');
          if (!m.sha256) throw new Error('备份缺少完整性校验信息（manifest），已中止导入');
          /* (排查 M4) COMPLETE 标记必填：没写完的备份不导入 */
          return safReadText(uri, found.rel + 'COMPLETE').then(function (mark) {
            if (String(mark).trim() !== 'ok') throw new Error('这份备份没有写完（完成标记异常），已中止导入，请重新导出');
            return found;
          }).catch(function (e) {
            if (e && /没有写完/.test(e.message || '')) throw e;
            throw new Error('这份备份没有写完（缺少完成标记），已中止导入，请重新导出');
          });
        }).then(function (found) {
          var m = found.manifest;
          var cross = isCrossAccount(m, meIdentity());
          state.busy = false; backupProgress(null);
          return confirmSheet({ pose: 'think', okText: '开始导入', cancelText: '取消', title: '导入这份备份？',
            sub: '导出时间 ' + new Date(m.exportedAt).toLocaleString() + '，共 ' + fmtCount(m.msgCount || 0) + ' 条' +
              (m.encrypted ? '，已加密（需输导出密码）' : '，未加密') +
              (cross ? '。警告：这份备份属于另一个账号，导入后消息只会进入当前账号视图，请确认不是串号。' : '。') })
          .then(function (ok) {
            if (!ok) return;
            state.busy = true; backupProgress('正在读取备份数据…', 25);
            return safReadText(uri, found.rel + 'chat.enc').then(function (text) {
              var pack = JSON.parse(text);
              if (!pack || pack.app !== 'xiaochat-backup') throw new Error('备份数据损坏（chat.enc 无法识别）');
              if (!pack.sha256) throw new Error('备份缺少完整性校验信息，已中止导入');
              var cipherCheck = pack.encrypted
                ? sha256Hex(b64ToBytes(pack.data || '')).then(function (sha) {
                    if (sha !== pack.sha256 || sha !== m.sha256) throw new Error('完整性校验失败，备份可能已损坏或被改动，已中止导入');
                  })
                : Promise.resolve().then(function () {
                    if (!pack.payload || pack.payload.sha256 !== m.sha256) throw new Error('完整性校验失败，备份可能已损坏或被改动，已中止导入');
                  });
              return cipherCheck.then(function () {
              if (pack.encrypted) {
                state.busy = false; backupProgress(null);
                return askBackupPassword({ title: '输入导出密码', okText: '解密导入' }).then(function (password) {
                  if (!password) return null;
                  state.busy = true;
                  return decryptBackup(pack, password).then(function (plain) { var p0 = JSON.parse(plain); p0.__wasEncrypted = true; return p0; })
                    .catch(function () { throw new Error('密码不正确，无法解密该备份'); });
                });
              }
              return pack.payload;
              });
            }).then(function (payload) {
              if (!payload) { state.busy = false; return; }
              var messages = payload.messages || [];
              return sha256Hex(canonicalMessages(messages)).then(function (sha) {
                if (!payload.sha256) throw new Error('备份缺少完整性校验信息，已中止导入');
                if (sha !== payload.sha256) throw new Error('完整性校验失败，备份可能已损坏，已中止导入');
                backupProgress('正在导入 ' + fmtCount(messages.length) + ' 条…', 65);
                var deduped = dedupeMessages(messages);
                return importMessages(deduped.unique, {
                  sourceAccount: m.sourceAccount != null ? String(m.sourceAccount) : String(m.accountId || ''),
                  sourceUserId: m.sourceUserId != null ? m.sourceUserId : m.accountId
                }, verify).then(function (r) {
                  applySettings(payload.settings);
                  return reportExportEvent('usb-import', messages.length, 0, !!payload.__wasEncrypted).then(function () {
                    state.busy = false; backupProgress(null);
                    refreshConversations().then(applyLocalCleared);
                    toastMsg('导入完成：' + fmtCount(r.visibleImported) + ' 条已恢复可见，跳过重复 ' + fmtCount(r.skipped + deduped.skipped) + ' 条');
                  });
                });
              });
            });
          });
        }).catch(function (e) { state.busy = false; backupProgress(null); toastMsg(errText(e)); });
      });
    });
  }
  function importFromFile(file, type) {
    if (state.busy) return;
    verifyIdentity({ reason: '从文件导入聊天记录需要验证身份' }).then(function (verify) {
      if (!verify) return;
      state.busy = true;
      backupProgress('正在读取文件…', 12);
      file.text().then(function (text) {
        var pack = JSON.parse(text);
        if (!pack || pack.app !== 'xiaochat-backup') throw new Error('这不是小聊备份文件（.xcbak）');
        if (!pack.sha256) throw new Error('备份文件缺少完整性校验信息，已中止导入');
        var packCross = isCrossAccount(pack, meIdentity());
        var crossGate = packCross ? (state.busy = false, backupProgress(null), confirmSheet({
          pose: 'think', danger: true, okText: '仍要导入', cancelText: '取消',
          title: '这份备份属于另一个账号',
          sub: '警告：备份的来源账号与当前账号不一致，导入后消息只会进入当前账号视图。请确认不是串号，再继续。'
        }).then(function (go) { if (!go) throw new Error('已取消导入'); state.busy = true; }))
          : Promise.resolve();
        return crossGate.then(function () {
        var cipherCheck = pack.encrypted
          ? sha256Hex(b64ToBytes(pack.data || '')).then(function (sha) {
              if (sha !== pack.sha256) throw new Error('文件完整性校验失败，已中止导入');
            })
          : Promise.resolve();
        return cipherCheck.then(function () {
        if (pack.encrypted) {
          state.busy = false;
          backupProgress(null);
          return askBackupPassword({ title: '输入导出密码', okText: '解密导入' }).then(function (password) {
            if (!password) return null;
            state.busy = true;
            return decryptBackup(pack, password).then(function (plain0) { return plain0; }).catch(function () {
              throw new Error('密码不正确，无法解密该文件');
            }).then(function (plain) { var p0 = JSON.parse(plain); p0.__wasEncrypted = true; return p0; });
          });
        }
        return pack.payload;
        });
        });
      }).then(function (payload) {
        if (!payload) { state.busy = false; return; }
        var messages = payload.messages || [];
        return sha256Hex(canonicalMessages(messages)).then(function (sha) {
          if (!payload.sha256) throw new Error('备份文件缺少完整性校验信息，已中止导入');
          if (sha !== payload.sha256) throw new Error('文件完整性校验失败，已中止导入');
          backupProgress('正在导入 ' + fmtCount(messages.length) + ' 条…', 65);
          var deduped = dedupeMessages(messages);
          return importMessages(deduped.unique, {
            sourceAccount: payload.sourceAccount != null ? String(payload.sourceAccount) : '',
            sourceUserId: payload.sourceUserId != null ? payload.sourceUserId : payload.accountId
          }, verify).then(function (r) {
            applySettings(payload.settings);
            return reportExportEvent(type, messages.length, file.size, !!payload.__wasEncrypted).then(function () {
              state.busy = false;
              backupProgress(null);
              refreshConversations().then(applyLocalCleared);
              toastMsg('导入完成：' + fmtCount(r.visibleImported) + ' 条已恢复可见，跳过重复 ' +
                fmtCount(r.skipped + deduped.skipped) + ' 条');
            });
          });
        });
      }).catch(function (e) {
        state.busy = false;
        backupProgress(null);
        toastMsg(errText(e));
      });
    });
  }

  /* ================= 入口 / 导航挂载 / 初始化 ================= */
  function openStorageBackup(tab) {
    buildPage();
    refreshHero();
    if (typeof root.switchNav === 'function') root.switchNav('storagebackup');
    else {
      var page = $('pageStorageBackup');
      if (page) page.classList.remove('hidden');
    }
    switchTab(tab || state.tab || 'storage');
  }
  function entryHtml(sub) {
    return '<span class="sb-entry-thumb">' + mascotSvg('wave', 34) + '</span>' +
      '存储空间与备份<span class="sb-entry-sub">' + esc(sub) + '</span><span class="wx-arr">›</span>';
  }
  function buildEntries() {
    /* 「我的」页：工具与服务组首行（显眼入口） */
    if (!$('sbEntryMe')) {
      var titles = document.querySelectorAll('#pageSettings .me-group-title37');
      var host = null;
      titles.forEach(function (t) {
        if (!host && t.textContent.trim() === '工具与服务') {
          var sec = t.nextElementSibling;
          host = sec && sec.querySelector('.set-group');
        }
      });
      if (host) {
        var entry = document.createElement('div');
        entry.id = 'sbEntryMe';
        entry.className = 'wx-entry2 sb-entry';
        entry.innerHTML = entryHtml('清理 · 传输 · 云备份');
        entry.addEventListener('click', function () { openStorageBackup('storage'); });
        host.insertBefore(entry, host.firstChild);
      }
    } else {
      var meEntry = $('sbEntryMe');
      if (!meEntry.dataset.sbBound) {
        meEntry.dataset.sbBound = '1'; meEntry.removeAttribute('onclick');
        meEntry.addEventListener('click', function () { openStorageBackup('storage'); });
      }
    }
    /* 「设置」详情页：存储空间小节 */
    if (!$('sbEntrySettings')) {
      var info = $('storageInfo');
      var row = info && info.closest('.wx-row');
      if (row && row.parentNode) {
        var entry2 = document.createElement('div');
        entry2.id = 'sbEntrySettings';
        entry2.className = 'wx-entry2 set-line sb-entry';
        entry2.innerHTML = entryHtml('占用 · 清理 · 备份');
        entry2.addEventListener('click', function () { openStorageBackup('storage'); });
        row.parentNode.insertBefore(entry2, row);
      }
    } else {
      var setEntry = $('sbEntrySettings');
      if (!setEntry.dataset.sbBound) {
        setEntry.dataset.sbBound = '1'; setEntry.removeAttribute('onclick');
        setEntry.addEventListener('click', function () { openStorageBackup('storage'); });
      }
    }
  }
  function wrapSwitchNav() {
    var f = root.switchNav;
    if (!f || f.__sbWrapped) return;
    var w = function (nav) {
      var r = f.apply(this, arguments);
      var page = $('pageStorageBackup');
      if (page) {
        if (nav === 'storagebackup') page.classList.remove('hidden');
        else page.classList.add('hidden');
      }
      if (nav === 'settings' || nav === 'settingsdetail') buildEntries();
      return r;
    };
    w.__sbWrapped = true;
    root.switchNav = w;
  }
  function wrapLoadConversations() {
    var f = root.loadConversations;
    if (!f || f.__sbWrapped) return;
    var w = function () {
      var r = f.apply(this, arguments);
      if (r && typeof r.then === 'function') return r.then(function (v) { applyLocalCleared(); return v; });
      applyLocalCleared();
      return r;
    };
    w.__sbWrapped = true;
    root.loadConversations = w;
  }
  function applyMotionPref() {
    try {
      document.documentElement.classList.toggle('sb-no-motion', lsGet('xc_anim') === 'none');
    } catch (e) {}
  }
  function init() {
    applyMotionPref();
    buildPage();
    buildEntries();
    wrapSwitchNav();
    wrapLoadConversations();
    document.addEventListener('xc-mascot-change', function () {
      refreshHero();
      var meEntry = $('sbEntryMe');
      if (meEntry) meEntry.innerHTML = entryHtml('清理 · 传输 · 云备份');
      var setEntry = $('sbEntrySettings');
      if (setEntry) setEntry.innerHTML = entryHtml('占用 · 清理 · 备份');
      if (state.tab && $('pageStorageBackup') && !$('pageStorageBackup').classList.contains('hidden')) {
        switchTab(state.tab);
      }
    });
    /* 打开 App 后延迟检查自动备份（等登录态就绪）；切回前台也检查 */
    setTimeout(maybeAutoBackup, 8000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) setTimeout(maybeAutoBackup, 1500);
    });
  }
  root.openStorageBackup = openStorageBackup;
  root.XCStorageBackup = {
    open: openStorageBackup,
    verifyIdentity: verifyIdentity,
    pure: Pure
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
