/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* ================= (v1.16.1·聊天) 会话列表 / 单聊 / 语音 / 图片 =================
   本地优先、云配置按需、禁后台无意义轮询。只接管聊天相关全局函数，
   不动扫码/通话/长连接（socket 建连与事件注册原样保留）。
   现状已有（不重复造）：会话 localStorage 秒开缓存、60 行分块懒渲染、乐观发送+
   outbox 持久化+clientMsgId 服务端幂等、历史 30/页、缩略图 480、语音单例播放。
   本模块补/修：
   1) 会话列表 keyed 局部刷新（节点复用、只改变动条）+ 头像缩略图采样 + 节点池上限；
      loadConversations 合并并发+ETag 304 轻量同步；在线状态/角标节流。
   2) 单聊消息本地缓存（离线可看、秒开后增量对齐）、游标分页（防翻页重复/漏条）、
      历史并行渲染、content-visibility 虚拟化-lite + DOM 上限回收、切会话取消在途请求。
   3) 发送失败保留气泡可重发（原：服务端拒绝直接删气泡）；回声收编按会话匹配
      （原：只按类型+内容，两个会话发同文会收编错条）；重复气泡去重。
   4) 图片三档画质用户可设（原图/高清/普通）、Worker 压缩（采样解码防 OOM）、
      本地预览气泡+分片断点续传+进度+取消+失败重试、捕获目标会话（原：上传期间
      切会话会把图发到新会话）；接收缩略图占位、弱网只缩略、WiFi/快网空闲升原图、
      Cache Storage 本地缓存（上限回收）。
   5) 语音播放本地缓存、暂停续播、切会话/返回/退出停播释放、多条互斥；
      录音预览/删除/重录在 features36（松开不再直接发）。
   6) 云配置（解锁/画质档位依据）10 分钟缓存 + 过期后台刷新，不每次进聊天拉取。 */
(function () {
  if (window.__xcChat1161) return; window.__xcChat1161 = true;
  const $id = id => document.getElementById(id);
  const now = () => Date.now();
  const idle = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));

  /* ---------- 通用：Cache Storage 媒体缓存（图片缩略/原图、语音），上限回收 ---------- */
  const MEDIA_CACHE = 'xc-media-v1', MEDIA_MAX = 220;
  let mediaCacheP = null;
  function mediaCache() {
    if (!('caches' in window)) return Promise.resolve(null);
    if (!mediaCacheP) mediaCacheP = caches.open(MEDIA_CACHE).catch(() => null);
    return mediaCacheP;
  }
  async function mediaCacheGet(url) {
    try { const c = await mediaCache(); if (!c) return null; const r = await c.match(url); return r ? await r.blob() : null; } catch { return null; }
  }
  async function mediaCachePut(url) {
    try {
      const c = await mediaCache(); if (!c) return;
      if (await c.match(url)) return;
      const r = await fetch(url, { credentials: 'same-origin' }); // 多为 HTTP 缓存命中，不重复走网
      if (!r.ok) return;
      await c.put(url, r);
      const keys = await c.keys();
      for (let i = 0; i < keys.length - MEDIA_MAX; i++) await c.delete(keys[i]); // FIFO 上限防膨胀
    } catch {}
  }

  /* ================= 一、会话列表：keyed 局部刷新 ================= */
  function xcPinSet235(){try{var v=JSON.parse(localStorage.getItem('xc_pinned')||'[]');return new Set(Array.isArray(v)?v:[]);}catch(e){return new Set();}}
  function xcMuteSet235(){try{var v=JSON.parse(localStorage.getItem('xc_muted')||'[]');return new Set(Array.isArray(v)?v:[]);}catch(e){return new Set();}}
  const origRenderSideList = renderSideList;
  const rowPool = new Map(); // key -> {node, sig}，上限回收防 OOM
  const POOL_MAX = 320, CHUNK = 60;
  let showCount = CHUNK, listIO = null, poolAdopted = false;

  function avatarThumb(url, name) {
    const raw = avatarUrlRaw(url, name);
    return typeof thumbUrlOf === 'function' ? thumbUrlOf(raw) : raw;
  }
  function convModels() {
    const sorted = [...conversations].sort((a, b) => {
      const pa = xcPinSet235().has(convKey(a)) ? 1 : 0, pb = xcPinSet235().has(convKey(b)) ? 1 : 0;
      return pb - pa || (b.last_time || 0) - (a.last_time || 0);
    });
    const models = sorted.map(c => ({ key: 'c:' + c.kind + ':' + c.id, kind: c.kind, id: c.id, conv: c }));
    const chattedF = new Set(conversations.filter(c => c.kind === 'private').map(c => c.id));
    /* (v1.16.4·C) 已注销好友不进「未聊天」区，删会话后不冒僵尸行 */
    const nf = (friendsData.friends || []).filter(f => !chattedF.has(f.friend_id) && !f.deleted && f.username);
    if (nf.length) {
      models.push({ key: 'head:f', head: '好友（未聊天）' });
      nf.forEach(f => models.push({ key: 'c:private:' + f.friend_id, kind: 'private', id: f.friend_id, friend: f }));
    }
    const chattedG = new Set(conversations.filter(c => c.kind === 'group').map(c => c.id));
    const ng = myGroups.filter(g => !chattedG.has(g.id));
    if (ng.length) {
      models.push({ key: 'head:g', head: '群聊（未聊天）' });
      ng.forEach(g => models.push({ key: 'c:group:' + g.id, kind: 'group', id: g.id, group: g }));
    }
    return models;
  }
  function modelHtml(m) {
    if (m.head) return { sig: 'h:' + m.head, html: esc(m.head), cls: 'group-head' };
    if (m.conv) {
      const c = m.conv, muted = xcMuteSet235().has(convKey(c));
      const sig = JSON.stringify([c.name, c.avatar, c.unread || 0, c.mention_unread || 0, previewOf(c),
        c.last_time ? fmtTime(c.last_time) : '', c.role || '', xcPinSet235().has(convKey(c)), muted]);
      const html = `<span class="av-wrap"><img class="avatar" loading="lazy" decoding="async" src="${esc(avatarThumb(c.avatar, c.name || '?'))}" data-orig="${esc(avatarUrlRaw(c.avatar, c.name || '?'))}" onerror="this.onerror=null;this.src=this.dataset.orig">${c.unread ? (muted ? '<i class="av-dot"></i>' : `<i class="av-badge">${c.unread > 99 ? '99+' : c.unread}</i>`) : ''}</span>
      <div class="grow"><div class="name">${esc(c.name || (c.id===0?'系统通知':'(已注销)'))}${c.kind === 'private' ? roleBadge(c.role) : ''} ${xcPinSet235().has(convKey(c)) ? '<span class="pin-mark">' + WX_PIN_SVG + '</span>' : ''}</div>
      <div class="preview">${c.mention_unread ? '<b style="color:var(--badge)">[有人@你] </b>' : ''}${c.unread ? `<span class="wx-ncnt">[${c.unread}条] </span>` : ''}${esc(previewOf(c))}</div></div>
      <span class="time-col"><span class="time">${c.last_time ? fmtTime(c.last_time) : ''}</span>${muted ? `<span class="mute-ico" title="消息免打扰">${WX_BELLOFF_SVG}</span>` : ''}</span>`;
      return { sig, html, cls: 'list-item' };
    }
    if (m.friend) {
      const f = m.friend;
      const sig = JSON.stringify(['f', f.username, f.remark || '', f.avatar, f.signature || '', !!f.online, !!f.starred, f.role || '']);
      const html = `<img class="avatar" loading="lazy" decoding="async" src="${esc(avatarThumb(f.avatar, f.username))}" data-orig="${esc(avatarUrlRaw(f.avatar, f.username))}" onerror="this.onerror=null;this.src=this.dataset.orig">
        <div class="grow"><div class="name">${f.starred ? ic20('starFill', 11) + ' ' : ''}${esc(f.remark || f.username)}${roleBadge(f.role)}${f.remark ? ' <span class="preview">(' + esc(f.username) + ')</span>' : ''}</div><div class="preview">${esc(f.signature || '')}</div></div>
        <span class="dot ${f.online ? 'on' : ''}"></span>`;
      return { sig, html, cls: 'list-item' };
    }
    const g = m.group;
    const sig = JSON.stringify(['g', g.name, g.avatar, g.member_count]);
    const html = `<img class="avatar" loading="lazy" decoding="async" src="${esc(avatarThumb(g.avatar, g.name))}" data-orig="${esc(avatarUrlRaw(g.avatar, g.name))}" onerror="this.onerror=null;this.src=this.dataset.orig">
        <div class="grow"><div class="name">${esc(g.name)}</div><div class="preview">${g.member_count} 人</div></div>`;
    return { sig, html, cls: 'list-item' };
  }
  function renderSideList1161() {
    const el = $id('sideList');
    if (!el || currentNav === 'friends') return origRenderSideList();
    if (typeof xcBindSideListOnce === 'function') xcBindSideListOnce(el);
    if (typeof setAzRailWx === 'function') setAzRailWx(null);
    if (!poolAdopted) { // 收编首帧缓存渲染/旧渲染的节点，首帧不闪、不重解码头像
      poolAdopted = true;
      el.querySelectorAll('.list-item[data-kind][data-id]').forEach(n => {
        const k = 'c:' + n.dataset.kind + ':' + n.dataset.id;
        n.dataset.xcKey = k;
        rowPool.set(k, { node: n, sig: null });
      });
      el.querySelectorAll('.group-head').forEach(n => n.remove()); // 旧渲染分组头由模型重建
    }
    const models = convModels();
    if (!models.length) {
      if (el.dataset.xcEmpty !== '1') { el.innerHTML = '<div class="empty-tip">暂无会话，去加好友聊天吧</div>'; el.dataset.xcEmpty = '1'; }
      return;
    }
    delete el.dataset.xcEmpty;
    const visible = models.slice(0, showCount);
    const wantKeys = new Set(visible.map(m => m.key));
    // 移出不再可见的节点（保留在池中复用，不销毁已解码头像）
    [...el.children].forEach(n => { if (n.dataset && n.dataset.xcKey && !wantKeys.has(n.dataset.xcKey)) n.remove(); });
    const emptyTip = el.querySelector('.empty-tip'); if (emptyTip) emptyTip.remove();
    visible.forEach((m, i) => {
      let ent = rowPool.get(m.key);
      if (!ent) { ent = { node: document.createElement('div'), sig: null }; rowPool.set(m.key, ent); }
      else { rowPool.delete(m.key); rowPool.set(m.key, ent); } // LRU 触碰
      const { sig, html, cls } = modelHtml(m);
      const node = ent.node;
      if (ent.sig !== sig) { node.innerHTML = html; ent.sig = sig; } // 只更新变动条
      if (node.className.replace(/\s*active\s*/, ' ').trim() !== cls) node.className = cls;
      node.dataset.xcKey = m.key;
      if (m.kind) { node.dataset.kind = m.kind; node.dataset.id = m.id; }
      const active = !!(currentChat && m.kind && currentChat.kind === m.kind && currentChat.id === m.id);
      node.classList.toggle('active', active);
      const cur = el.children[i];
      if (cur !== node) el.insertBefore(node, cur || null); // 仅位置变化时移动
    });
    // 懒加载哨兵：滚动接近底部逐块追加（视图回收=池复用，不全量进 DOM）
    let sentinel = el.querySelector('.xc-list-sentinel');
    if (models.length > showCount) {
      if (!sentinel) { sentinel = document.createElement('div'); sentinel.className = 'xc-list-sentinel'; sentinel.setAttribute('aria-hidden', 'true'); }
      el.appendChild(sentinel);
      if ('IntersectionObserver' in window) {
        if (listIO) listIO.disconnect();
        listIO = new IntersectionObserver(es => {
          if (es.some(e => e.isIntersecting)) { showCount += CHUNK; renderSideList1161(); }
        }, { root: el, rootMargin: '600px' });
        listIO.observe(sentinel);
      } else sentinel.onclick = () => { showCount += CHUNK; renderSideList1161(); };
    } else if (sentinel) sentinel.remove();
    // 节点池上限：淘汰最久未用的离屏节点（头像位图随节点释放，防 OOM）
    if (rowPool.size > POOL_MAX) {
      for (const [k, ent] of rowPool) {
        if (rowPool.size <= POOL_MAX) break;
        if (!ent.node.isConnected) rowPool.delete(k);
      }
    }
    window.__xcCachedListRendered = true;
  }
  renderSideList = renderSideList1161;

  /* 角标节流：同值不写 DOM；突发合并到下一帧 */
  const origUpdateBadges = updateBadges;
  let badgeRaf = 0, lastBadge = -1;
  updateBadges = function () {
    if (badgeRaf) return;
    badgeRaf = requestAnimationFrame(() => {
      badgeRaf = 0;
      const n = typeof totalUnread === 'function' ? totalUnread() : -1;
      if (n === lastBadge) return;
      lastBadge = n; origUpdateBadges();
    });
  };

  /* loadConversations：并发合并 + 最小间隔尾随 + ETag 304；离线保留本地缓存不抛错 */
  const origLoadConversations = loadConversations;
  let convEtag = '', convInflight = null, convTrailing = false, convLastAt = 0;
  async function fetchConversations() {
    convLastAt = now();
    let r;
    try {
      r = await fetch('/api/messages/conversations', {
        headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(convEtag ? { 'If-None-Match': convEtag } : {}) },
      });
    } catch { return; } // 离线：本地缓存继续可用，后台不轮询重试
    if (r.status === 304) { updateBadges(); return; }
    if (!r.ok) { convEtag = ''; return origLoadConversations().catch(() => {}); } // 401 等走原刷新/登出逻辑
    convEtag = r.headers.get('ETag') || '';
    const list = await r.json().catch(() => null);
    if (!Array.isArray(list)) return;
    const sig = JSON.stringify(list);
    const changed = sig !== _xcConvSig;
    conversations = list; _xcConvSig = sig;
    xcCacheSet('xc_cache_convs_v1', conversations.slice(0, 200).map(c => ({
      kind: c.kind, id: c.id, name: c.name, avatar: c.avatar, unread: c.unread || 0,
      mention_unread: c.mention_unread || 0, last_content: c.last_content, last_type: c.last_type,
      last_time: c.last_time, role: c.role, peer_deleted: c.peer_deleted || 0,
    })));
    updateBadges();
    if (changed && currentNav === 'chats') renderSideList();
  }
  loadConversations = function () {
    if (convInflight) { convTrailing = true; return convInflight; }
    const wait = Math.max(0, 700 - (now() - convLastAt));
    convInflight = (async () => {
      if (wait && convLastAt) await new Promise(res => setTimeout(res, wait));
      try { await fetchConversations(); } finally {
        convInflight = null;
        if (convTrailing) { convTrailing = false; loadConversations(); }
      }
    })();
    return convInflight;
  };

  /* 在线状态节流：presence:update 高频触发 loadFriends，合并为 2.5s 一次（首发即时） */
  const origLoadFriends = loadFriends;
  let friendsLastAt = 0, friendsTimer = 0, friendsInflight = null;
  loadFriends = function () {
    const run = () => { friendsLastAt = now(); friendsInflight = origLoadFriends().catch(() => {}).finally(() => { friendsInflight = null; }); return friendsInflight; };
    if (friendsInflight) return friendsInflight;
    const wait = 2500 - (now() - friendsLastAt);
    if (wait <= 0 || !friendsLastAt) return run();
    if (!friendsTimer) friendsTimer = setTimeout(() => { friendsTimer = 0; run(); }, wait);
    return Promise.resolve();
  };

  /* ================= 二、单聊：本地缓存 + 游标分页 + 虚拟回收 ================= */
  const MSG_TTL = 7 * 24 * 3600 * 1000, MSG_PER_CONV = 60, MSG_CONVS = 24, DOM_MAX = 320;
  const msgKey = (kind, id) => 'xc_msgc1_' + (me && me.id || 0) + '_' + kind + ':' + id;
  function slimMsg(m) {
    if (!m || !m.id || m.burn || m.type === 'flash' || m.type === 'capsule') return null;
    let content = m.content;
    if (typeof content === 'string' && content.startsWith('E2EE1:')) content = '[加密消息]'; // 密文不落本地缓存
    if (typeof content === 'string' && content.length > 4000) return null;
    return { id: m.id, from_id: m.from_id, to_id: m.to_id, group_id: m.group_id, type: m.type, content,
      file_name: m.file_name, file_size: m.file_size, created_at: m.created_at, recalled: m.recalled || 0,
      quote_snapshot: m.quote_snapshot || null, extra: m.extra || '', mentions: m.mentions || null,
      username: m.username, avatar: m.avatar, role: m.role, from_role: m.from_role, status: m.status, seq: m.seq };
  }
  function saveMsgCache(kind, id, msgs) {
    try {
      const slim = msgs.map(slimMsg).filter(Boolean).slice(-MSG_PER_CONV);
      if (!slim.length) return;
      const k = msgKey(kind, id);
      const t = JSON.stringify({ t: now(), msgs: slim });
      if (t.length > 350000) return;
      localStorage.setItem(k, t);
      const idxKey = 'xc_msgc1_idx_' + (me && me.id || 0);
      let idx = []; try { idx = JSON.parse(localStorage.getItem(idxKey) || '[]'); } catch {}
      idx = idx.filter(x => x !== k); idx.push(k);
      while (idx.length > MSG_CONVS) localStorage.removeItem(idx.shift()); // 会话数上限回收
      localStorage.setItem(idxKey, JSON.stringify(idx));
    } catch {}
  }
  function readMsgCache(kind, id) {
    try {
      const v = JSON.parse(localStorage.getItem(msgKey(kind, id)) || 'null');
      if (!v || !Array.isArray(v.msgs) || now() - v.t > MSG_TTL) return [];
      return v.msgs;
    } catch { return []; }
  }
  let cacheSaveTimer = 0;
  function scheduleCacheSave() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(() => {
      if (!currentChat) return;
      const msgs = [...$id('msgList').querySelectorAll('.msg-row')].map(r => r._msg).filter(m => m && m.id);
      if (msgs.length) saveMsgCache(currentChat.kind, currentChat.id, msgs);
    }, 800);
  }

  /* decorate 增量版：不删光重建时间分隔，只补缺失/删多余；分组 class 同值不写 */
  const origDecorate = decorateMsgList;
  decorateMsgList = function () {
    const box = $id('msgList'); if (!box) return;
    const rows = [...box.querySelectorAll('.msg-row')];
    const wantSep = new Map(); // mid -> ts
    let prev = null;
    rows.forEach((row, i) => {
      const ts = Number(row.dataset.ts || 0), fromId = row.dataset.from;
      if (prev && ts && prev.ts && ts - prev.ts > 3600000) { wantSep.set(row.dataset.mid || ('i' + i), ts); prev = null; }
      row.classList.toggle('grp', !!(prev && prev.fromId === fromId));
      const next = rows[i + 1];
      row.classList.toggle('grp-mid', !!(next && next.dataset.from === fromId && ts && Number(next.dataset.ts || 0) - ts <= 3600000));
      prev = { fromId, ts };
    });
    box.querySelectorAll('.msg-time-sep').forEach(sep => {
      if (!wantSep.has(sep.dataset.sepFor)) sep.remove(); else wantSep.delete(sep.dataset.sepFor);
    });
    wantSep.forEach((ts, mid) => {
      const row = box.querySelector(`.msg-row[data-mid="${CSS.escape(String(mid))}"]`);
      if (!row) return;
      const sep = document.createElement('div');
      sep.className = 'msg-time-sep'; sep.dataset.sepFor = mid;
      sep.textContent = typeof fmtSepTime === 'function' ? fmtSepTime(ts) : '';
      box.insertBefore(sep, row);
    });
  };

  /* 历史请求：可取消（切会话取消排队/在途无效请求）、游标分页、并行渲染 */
  const origLoadHistory = loadHistory;
  let histCtl = null, histSeq = 0, firstDoneAt = 0, userScrollAt = 0;
  /* v1.21.6 微信式滚动：记住每会话阅读锚点（消息id+偏移），进入停在上次位置；
     自己发送平滑滚到新消息；对方消息底部附近平滑跟随，看历史只出新消息按钮。 */
  const READ_KEY = 'xc_read_pos1216';
  function readPosMap() { try { return JSON.parse(localStorage.getItem(READ_KEY) || '{}'); } catch { return {}; } }
  function saveReadPos() {
    if (!currentChat) return;
    const box = $id('msgList'); if (!box) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const map = readPosMap(); const key = currentChat.kind + ':' + currentChat.id;
    if (atBottom) { delete map[key]; }
    else {
      const boxTop = box.getBoundingClientRect().top;
      for (const row of box.querySelectorAll('.msg-row[data-mid]')) {
        const r = row.getBoundingClientRect();
        if (r.bottom > boxTop + 4) { map[key] = { mid: row.dataset.mid, off: Math.round(r.top - boxTop), at: now() }; break; }
      }
    }
    try { localStorage.setItem(READ_KEY, JSON.stringify(map)); } catch {}
  }
  let savePosTimer = 0;
  window.xcSmoothBottom1216 = function () {
    const box = $id('msgList'); if (!box) return;
    hideNewMsgBtn();
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  };
  function newMsgBtn() {
    let b = $id('xcNewMsgBtn1216');
    if (!b) {
      b = document.createElement('button'); b.id = 'xcNewMsgBtn1216'; b.type = 'button';
      b.textContent = '↓ 新消息';
      b.style.cssText = 'position:absolute;right:14px;bottom:96px;z-index:60;border:0;border-radius:99px;padding:7px 14px;background:#07c160;color:#fff;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.25);display:none';
      b.onclick = () => window.xcSmoothBottom1216();
      const panel = $id('chatPanel'); if (panel) { panel.style.position = panel.style.position || 'relative'; panel.appendChild(b); }
    }
    return b;
  }
  function hideNewMsgBtn() { const b = $id('xcNewMsgBtn1216'); if (b) b.style.display = 'none'; }
  window.xcShowNewMsgBtn1216 = function () { const b = newMsgBtn(); if (b) b.style.display = ''; };
  window.xcHideNewMsgBtn1216 = hideNewMsgBtn;
  async function fetchHistory(chat, beforeId, signal) {
    const path = (chat.kind === 'private' ? '/api/messages/private/' : '/api/messages/group/') + chat.id
      + '?limit=30' + (beforeId ? '&beforeId=' + beforeId : '');
    const doFetch = () => fetch(path, { headers: token ? { Authorization: 'Bearer ' + token } : {}, signal });
    let r = await doFetch();
    if (r.status === 401 && typeof refreshAccess === 'function' && await refreshAccess()) r = await doFetch();
    if (!r.ok) throw new Error('history ' + r.status);
    return r.json();
  }
  function oldestRowId(box) {
    for (const row of box.querySelectorAll('.msg-row')) { const id = Number(row.dataset.mid || 0); if (id > 0) return id; }
    return 0;
  }
  function trimDomTop(box) {
    const rows = box.querySelectorAll('.msg-row');
    if (rows.length <= DOM_MAX) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 400;
    if (!nearBottom) return; // 正在翻历史不抽走顶部；屏外行由 content-visibility 跳过渲染
    let removedH = 0, toRemove = rows.length - DOM_MAX;
    for (const row of rows) {
      if (toRemove-- <= 0) break;
      if (row.dataset.cid && outbox.has(row.dataset.cid)) continue; // 待发送不回收
      removedH += row.offsetHeight;
      const sep = row.previousElementSibling;
      if (sep && sep.classList.contains('msg-time-sep')) { removedH += sep.offsetHeight; sep.remove(); }
      row.remove();
    }
    if (removedH) box.scrollTop = Math.max(0, box.scrollTop - removedH);
  }
  loadHistory = async function (first) {
    if (!currentChat) return;
    /* 兼容旧调用语义：滚动加载会先 currentPage++ 再调 loadHistory()；
       红包/位置等功能无参调用期望刷新最新一页。currentPage<=1 时按刷新处理，
       否则会被误当成加载更早（打开会话多出旧消息）。 */
    if (!first && currentPage <= 1) first = true;
    if (first) currentPage = 1;
    /* 打开会话的程序化滚动（清空/定位底部）会误触发上翻加载，自动多拉一页旧消息；
       首屏完成 800ms 内、且无用户滚动手势的更早加载直接忽略并回滚页码。 */
    if (!first && now() - firstDoneAt < 800 && userScrollAt < firstDoneAt) { currentPage = Math.max(1, currentPage - 1); return; }
    const chat = { kind: currentChat.kind, id: currentChat.id };
    const box = $id('msgList');
    const mySeq = ++histSeq;
    if (histCtl) histCtl.abort(); // 切会话/重复拉取：取消上一在途请求
    histCtl = ('AbortController' in window) ? new AbortController() : null;
    const signal = histCtl ? histCtl.signal : undefined;
    const beforeId = first ? 0 : oldestRowId(box);
    if (first && !box.querySelector('.msg-row')) {
      const cached = readMsgCache(chat.kind, chat.id);
      if (cached.length) { // 本地秒开：先画缓存，云端回来再对齐（离线也能看）
        const frag = document.createDocumentFragment();
        const rendered = await Promise.all(cached.map(m => renderMsg(m).catch(() => null)));
        if (mySeq !== histSeq || !currentChat || currentChat.kind !== chat.kind || currentChat.id !== chat.id) return;
        rendered.forEach(r => r && frag.appendChild(r));
        box.appendChild(frag);
        if (!readPosMap()[chat.kind + ':' + chat.id]) box.scrollTop = box.scrollHeight;
        decorateMsgList();
      }
    }
    let data;
    try { data = await fetchHistory(chat, beforeId, signal); }
    catch (e) {
      if (e && e.name === 'AbortError') return;
      if (first) { hasMore = true; return; } // 离线/失败：保留本地缓存画面，不白屏不抛错
      throw e;
    }
    if (mySeq !== histSeq || !currentChat || currentChat.kind !== chat.kind || currentChat.id !== chat.id) return;
    const list = Array.isArray(data) ? data : (data.messages || []);
    if (data && data.peerLastReadId !== undefined) window._peerLastReadId = data.peerLastReadId;
    /* (v1.16.4·C) 历史接口回的已注销标记：当前会话置只读（本地标记缺失时兜底） */
    window._peerDeletedHist = !!(data && data.peer_deleted);
    if (window._peerDeletedHist && currentChat && currentChat.kind === chat.kind && currentChat.id === chat.id) {
      currentChat.peerDeleted = true;
      if (typeof applyPeerDeletedUI === 'function') applyPeerDeletedUI(true);
    }
    if (window.noteMsgSeq) list.forEach(m => window.noteMsgSeq(chat.kind, chat.id, m.seq));
    hasMore = data && data.hasMore !== undefined ? !!data.hasMore : list.length >= 30;
    const rendered = await Promise.all(list.map(m => renderMsg(m).catch(() => null))); // 并行，不再逐条串行等解密/资料
    if (mySeq !== histSeq || !currentChat || currentChat.kind !== chat.kind || currentChat.id !== chat.id) return;
    const frag = document.createDocumentFragment();
    rendered.forEach(r => r && frag.appendChild(r));
    if (first) {
      const optimistic = [...box.querySelectorAll('.msg-row[data-cid]')].filter(r => outbox.has(r.dataset.cid));
      box.innerHTML = '';
      box.appendChild(frag);
      const seen = new Set(list.map(m => String(m.id)));
      optimistic.forEach(r => { if (!seen.has(r.dataset.mid)) box.appendChild(r); });
      /* v1.21.6 微信式：进入停在上次阅读锚点（无锚点=上次在底部，定位最新）；
         定位在渲染同帧完成不跳动；图片晚加载只校准锚点位置不抢滚。 */
      userScrollAt = 0; firstDoneAt = now(); hideNewMsgBtn();
      const saved = readPosMap()[chat.kind + ':' + chat.id];
      const anchorRow = saved && saved.mid ? box.querySelector('.msg-row[data-mid="' + CSS.escape(String(saved.mid)) + '"]') : null;
      const place = () => {
        if (!currentChat || currentChat.kind !== chat.kind || currentChat.id !== chat.id) return;
        if (anchorRow && anchorRow.isConnected) {
          const delta = anchorRow.getBoundingClientRect().top - box.getBoundingClientRect().top - (saved.off || 0);
          if (Math.abs(delta) > 1) box.scrollTop += delta;
        } else if (!saved) box.scrollTop = box.scrollHeight;
        else box.scrollTop = 0; /* 锚点比本页更旧：停在本页最早处，可上翻继续 */
      };
      place(); requestAnimationFrame(place);
      box.querySelectorAll('img').forEach(im => { if (!im.complete) im.addEventListener('load', place, { once: true }); });
      saveMsgCache(chat.kind, chat.id, list);
    } else {
      const oldH = box.scrollHeight, oldTop = box.scrollTop;
      const existing = new Set([...box.querySelectorAll('.msg-row')].map(r => r.dataset.mid));
      [...frag.children].forEach(r => { if (existing.has(r.dataset.mid)) r.remove(); }); // 游标页与现有去重
      box.prepend(frag);
      box.scrollTop = oldTop + (box.scrollHeight - oldH);
    }
    decorateMsgList();
    trimDomTop(box);
    if (first) firstDoneAt = now();
  };

  /* 重复气泡去重 + 缓存落盘：socket 回声/增量同步/历史重叠时同一 mid 只留一条 */
  const msgListEl = $id('msgList');
  if (msgListEl) ['wheel', 'touchstart', 'pointerdown'].forEach(evName =>
    msgListEl.addEventListener(evName, () => { userScrollAt = now(); }, { passive: true }));
  if (msgListEl) msgListEl.addEventListener('scroll', () => {
    if (msgListEl.scrollHeight - msgListEl.scrollTop - msgListEl.clientHeight < 80) hideNewMsgBtn();
    clearTimeout(savePosTimer); savePosTimer = setTimeout(saveReadPos, 250);
  }, { passive: true });
  if (msgListEl && 'MutationObserver' in window) {
    let dedupQueued = false;
    new MutationObserver(muts => {
      if (!muts.some(m => m.addedNodes.length)) return;
      if (dedupQueued) return; dedupQueued = true;
      requestAnimationFrame(() => {
        dedupQueued = false;
        const seen = new Map();
        msgListEl.querySelectorAll('.msg-row').forEach(row => {
          const mid = row.dataset.mid;
          if (!mid || mid === '0') return;
          const prev = seen.get(mid);
          if (!prev) { seen.set(mid, row); return; }
          // 保留带 outbox 的乐观行（状态机在它身上），删后到重复行
          if (row.dataset.cid && outbox.has(row.dataset.cid) && !(prev.dataset.cid && outbox.has(prev.dataset.cid))) { prev.remove(); seen.set(mid, row); }
          else row.remove();
        });
        trimDomTop(msgListEl);
        scheduleCacheSave();
      });
    }).observe(msgListEl, { childList: true });
  }

  /* ================= 三、发送：失败可重发 + 回声按会话收编 ================= */
  adoptEcho = function (m, kind) {
    const box = $id('msgList');
    if (!box) return false;
    if (m.id && box.querySelector(`[data-mid="${m.id}"]`)) return true;
    const targetId = kind === 'private' ? m.to_id : m.group_id;
    for (const entry of outbox.values()) { // Map 插入序=FIFO，同文多条按序收编
      if (entry.kind !== kind) continue;
      if (targetId != null && Number(entry.targetId) !== Number(targetId)) continue; // 原版漏查会话：同文发两人会收编错条
      if (entry.payload.type !== m.type || entry.payload.content !== m.content) continue;
      clearTimeout(entry.timer);
      outbox.delete(entry.clientMsgId);
      if (entry.plainText && window.clearSentDraft38) window.clearSentDraft38(entry.kind, entry.targetId, entry.plainText);
      entry.localMsg.id = m.id; entry.localMsg.created_at = m.created_at;
      entry.row.dataset.mid = m.id; entry.row.dataset.ts = m.created_at;
      setRowStatus(entry.row, entry.localMsg, m.status || 'sent');
      persistOutbox(); decorateMsgList(); scheduleCacheSave();
      return true;
    }
    return false;
  };
  settleSend = function (entry, r) {
    clearTimeout(entry.timer);
    if (!outbox.has(entry.clientMsgId)) return;
    if (r && r.ok && r.msg) {
      outbox.delete(entry.clientMsgId);
      if (entry.plainText && window.clearSentDraft38) window.clearSentDraft38(entry.kind, entry.targetId, entry.plainText);
      entry.localMsg.id = r.msg.id; entry.localMsg.created_at = r.msg.created_at;
      if (r.msg.quote_snapshot) entry.localMsg.quote_snapshot = r.msg.quote_snapshot;
      entry.row.dataset.mid = r.msg.id; entry.row.dataset.ts = r.msg.created_at;
      setRowStatus(entry.row, entry.localMsg, r.msg.status || 'sent');
      persistOutbox(); decorateMsgList(); scheduleCacheSave(); loadConversations();
    } else {
      /* 原版：服务端拒绝直接删气泡+原文塞回输入框，用户以为消息丢了且无法原地重发。
         改：气泡保留标失败，点红叹号用同一 clientMsgId 重发（服务端幂等，不重复落库）。 */
      if (r && r.code === 'CLIENT_MSG_ID_CONFLICT') { // ID 已绑另一条：换新 ID 再重发才有意义
        outbox.delete(entry.clientMsgId);
        entry.clientMsgId = newClientId();
        entry.payload = { ...entry.payload, clientMsgId: entry.clientMsgId };
        entry.row.dataset.cid = entry.clientMsgId;
        outbox.set(entry.clientMsgId, entry);
      }
      setRowStatus(entry.row, entry.localMsg, 'failed');
      persistOutbox(); decorateMsgList();
      toast(((r && r.msg) || '发送失败') + '，点气泡旁叹号可重发');
    }
  };

  /* 按捕获的目标会话发送（媒体上传期间切会话不发错人）；row 可复用本地预览气泡 */
  async function sendPayloadTo(kind, targetId, payload, existingRow, localMsgIn) {
    const clientMsgId = newClientId();
    const full = { ...payload, clientMsgId, mentions: [] };
    const localMsg = localMsgIn || { id: 0, from_id: me.id, type: payload.type, content: payload.content,
      file_name: payload.fileName, file_size: payload.fileSize, extra: payload.extra || '',
      created_at: now(), status: 'sending', quote_snapshot: null };
    localMsg.content = payload.content; localMsg.status = 'sending';
    const row = existingRow || await renderMsg(localMsg);
    row._msg = localMsg; row.dataset.cid = clientMsgId;
    if (!existingRow && currentChat && currentChat.kind === kind && currentChat.id === targetId) {
      $id('msgList').appendChild(row);
      window.xcSmoothBottom1216();
    }
    const entry = { clientMsgId, uid: me.id, kind, targetId, payload: full, plainText: '', row, localMsg, timer: null };
    outbox.set(clientMsgId, entry);
    persistOutbox(); decorateMsgList(); emitOutbox(entry);
    return entry;
  }
  window.__xcSendPayloadTo = sendPayloadTo;

  /* ================= 四、图片：三档画质 / Worker 压缩 / 分片续传 ================= */
  const QUALITY_KEY = 'xc_img_quality1161';
  function imgQuality() {
    const v = localStorage.getItem(QUALITY_KEY);
    if (['orig', 'hd', 'normal'].includes(v)) return v;
    return (typeof myUnlocks !== 'undefined' && myUnlocks.includes('hd')) || (me && me.vip) ? 'hd' : 'normal';
  }
  window.__xcImgQuality = imgQuality;
  const QUALITY_TIER = { orig: null, hd: { max: 2560, q: 0.92 }, normal: { max: 1280, q: 0.72 } };

  /* Worker 压缩：解码/缩放/编码在子线程，主线程不卡；采样解码避免大图全尺寸位图 OOM。
     不支持 OffscreenCanvas 时回退主线程采样解码（createImageBitmap resize）。 */
  let compressWorker = null, workerSeq = 0;
  const workerPending = new Map();
  function getCompressWorker() {
    if (compressWorker !== null) return compressWorker;
    try {
      const src = `onmessage=async e=>{const{id,file,max,q}=e.data;try{
        let bmp=await createImageBitmap(file);
        const scale=Math.min(1,max/Math.max(bmp.width,bmp.height));
        const w=Math.max(1,Math.round(bmp.width*scale)),h=Math.max(1,Math.round(bmp.height*scale));
        if(scale<1){const b2=await createImageBitmap(file,{resizeWidth:w,resizeHeight:h,resizeQuality:'high'});bmp.close&&bmp.close();bmp=b2;}
        const cv=new OffscreenCanvas(w,h);cv.getContext('2d').drawImage(bmp,0,0,w,h);bmp.close&&bmp.close();
        const blob=await cv.convertToBlob({type:'image/jpeg',quality:q});
        postMessage({id,blob});}catch(err){postMessage({id,error:String(err&&err.message||err)});}}`;
      compressWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      compressWorker.onmessage = e => {
        const p = workerPending.get(e.data.id); if (!p) return;
        workerPending.delete(e.data.id);
        e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.blob);
      };
      compressWorker.onerror = () => { compressWorker = false; workerPending.forEach(p => p.reject(new Error('worker'))); workerPending.clear(); };
    } catch { compressWorker = false; }
    return compressWorker;
  }
  async function compressSampled(file, maxSide, quality) {
    if (file && (file.type === 'image/gif' || file.type === 'image/webp' || /\.gif$/i.test(file.name || ''))) return file;
    const w = getCompressWorker();
    if (w) {
      try {
        const blob = await new Promise((resolve, reject) => {
          const id = ++workerSeq;
          workerPending.set(id, { resolve, reject });
          w.postMessage({ id, file, max: maxSide, q: quality });
          setTimeout(() => { if (workerPending.delete(id)) reject(new Error('compress timeout')); }, 30000);
        });
        if (blob && blob.size) return new File([blob], 'img.jpg', { type: 'image/jpeg' });
      } catch {}
    }
    // 主线程回退：采样解码（旧版 Image 全尺寸解码 + objectURL 从不回收）
    try {
      let bmp = await createImageBitmap(file);
      const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size < 1.8 * 1024 * 1024 && quality >= 0.95) { bmp.close && bmp.close(); return file; }
      const cw = Math.max(1, Math.round(bmp.width * scale)), ch = Math.max(1, Math.round(bmp.height * scale));
      if (scale < 1) { const b2 = await createImageBitmap(file, { resizeWidth: cw, resizeHeight: ch, resizeQuality: 'high' }); bmp.close && bmp.close(); bmp = b2; }
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      c.getContext('2d').drawImage(bmp, 0, 0, cw, ch); bmp.close && bmp.close();
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
      if (blob) return new File([blob], 'img.jpg', { type: 'image/jpeg' });
    } catch {}
    return file;
  }
  compressImage = compressSampled; // 全站图片压缩统一走采样/Worker 版
  async function compressByQuality(file) {
    if (file && (file.type === 'image/gif' || file.type === 'image/webp')) return file;
    const tier = QUALITY_TIER[imgQuality()];
    if (!tier) return file; // 原图档不压缩
    return compressSampled(file, tier.max, tier.q);
  }

  /* 上传：小文件单发 XHR 进度；大文件分片（512KB）断点续传，state 保留 uploadId 供重试续传 */
  function xhrUpload(url, formData, onProgress, ctl) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      if (ctl) ctl.xhr = xhr;
      /* 停滞超时：30 秒无进度（分片传完等响应放宽 120 秒）abort+reject，
         气泡走既有「重试」路径（分片续传不丢已传部分），不再永久转圈。 */
      let stallT = null, timedOut = false;
      const armStall = ms => { clearTimeout(stallT); stallT = setTimeout(() => { timedOut = true; try { xhr.abort(); } catch {} }, ms); };
      armStall(30000);
      xhr.upload.onprogress = e => { if (e.lengthComputable) { armStall(e.loaded >= e.total ? 120000 : 30000); if (onProgress) onProgress(e.loaded, e.total); } };
      xhr.onload = () => {
        clearTimeout(stallT);
        let d = {}; try { d = JSON.parse(xhr.responseText || '{}'); } catch {}
        (xhr.status >= 200 && xhr.status < 300) ? resolve(d) : reject(new Error(d.msg || '上传失败'));
      };
      xhr.onerror = () => { clearTimeout(stallT); reject(new Error('上传失败，请检查网络')); };
      xhr.onabort = () => { clearTimeout(stallT); const e = new Error(timedOut ? '上传超时，网络停滞，请点重试' : '上传已取消'); e.timeout = timedOut; e.cancelled = !timedOut; reject(e); };
      xhr.send(formData);
    });
  }
  async function uploadMedia(kind, file, state, onProgress) {
    state = state || {};
    const CHUNK = 512 * 1024;
    if (file.size <= 1200 * 1024 && !state.uploadId) {
      const fd = new FormData(); fd.append('file', file);
      return xhrUpload('/api/upload/' + kind, fd, (l, t) => onProgress && onProgress(l / t), state);
    }
    if (!state.uploadId) {
      const init = await api('/api/upload/chunk/init', { method: 'POST',
        body: { name: file.name || 'file', size: file.size, kind, chunkSize: CHUNK } });
      state.uploadId = init.uploadId; state.chunkSize = init.chunkSize || CHUNK;
    }
    const cs = state.chunkSize || CHUNK;
    const total = Math.ceil(file.size / cs);
    let received = [];
    try { const st = await api('/api/upload/chunk/' + state.uploadId); received = st.received || []; } catch { state.uploadId = null; return uploadMedia(kind, file, state, onProgress); }
    const have = new Set(received);
    let doneBytes = received.reduce((s, i) => s + Math.min(cs, file.size - i * cs), 0);
    if (onProgress) onProgress(doneBytes / file.size);
    for (let i = 0; i < total; i++) {
      if (have.has(i)) continue;
      if (state.cancelled) { const e = new Error('上传已取消'); e.cancelled = true; throw e; }
      const part = file.slice(i * cs, Math.min(file.size, (i + 1) * cs));
      const fd = new FormData(); fd.append('chunk', part, 'part');
      const base = doneBytes;
      await xhrUpload('/api/upload/chunk/' + state.uploadId + '/' + i, fd,
        l => onProgress && onProgress(Math.min(1, (base + l) / file.size)), state);
      doneBytes += part.size;
      if (onProgress) onProgress(doneBytes / file.size);
    }
    const d = await api('/api/upload/chunk/' + state.uploadId + '/complete', { method: 'POST', body: {} });
    state.uploadId = null;
    return d;
  }
  window.__xcUploadMedia = uploadMedia;

  const SVG_X = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const SVG_RETRY = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.3"/><path d="M21 3v6h-6"/></svg>';
  /* 本地先显媒体气泡：预览+进度+取消，失败原地重试（分片续传），成功转正式发送 */
  async function sendMediaLocal(opts) {
    const { kind, targetId, type, file, uploadKind, fileName, localUrl } = opts;
    const localMsg = { id: 0, from_id: me.id, type, content: localUrl,
      file_name: fileName || file.name, file_size: file.size, created_at: now(), status: 'sending', quote_snapshot: null };
    const row = await renderMsg(localMsg);
    row._msg = localMsg;
    const inChat = currentChat && currentChat.kind === kind && currentChat.id === targetId;
    if (inChat) { $id('msgList').appendChild(row); window.xcSmoothBottom1216(); decorateMsgList(); }
    const bubble = row.querySelector('.bubble');
    const ov = document.createElement('div');
    ov.className = 'xc-media-ov';
    ov.innerHTML = `<span class="xc-media-txt">准备中</span><span class="xc-media-bar"><i></i></span>
      <span class="xc-media-btns"><button type="button" class="xc-media-cancel">${SVG_X}取消</button></span>`;
    if (bubble) bubble.appendChild(ov);
    const state = {};
    let cancelled = false;
    ov.querySelector('.xc-media-cancel').onclick = () => {
      cancelled = true; state.cancelled = true;
      if (state.xhr) try { state.xhr.abort(); } catch {}
      if (state.uploadId) api('/api/upload/chunk/' + state.uploadId, { method: 'DELETE' }).catch(() => {});
      if (localUrl && localUrl.startsWith('blob:')) URL.revokeObjectURL(localUrl);
      row.remove(); decorateMsgList();
    };
    const setPct = p => {
      const bar = ov.querySelector('.xc-media-bar i'), txt = ov.querySelector('.xc-media-txt');
      if (bar) bar.style.width = Math.round(p * 100) + '%';
      if (txt) txt.textContent = '上传中 ' + Math.round(p * 100) + '%';
    };
    const attempt = async () => {
      try {
        const d = await uploadMedia(uploadKind, file, state, setPct);
        if (cancelled) return;
        ov.remove();
        const img = row.querySelector('img.chat-img');
        if (img) { img.src = typeof thumbUrlOf === 'function' ? thumbUrlOf(d.url) : d.url; img.dataset.xcarg1 = d.url; img.dataset.xcarg2 = d.url; img.classList.add('xc-img-loaded'); }
        if (localUrl && localUrl.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(localUrl), 4000);
        await sendPayloadTo(kind, targetId,
          { type, content: d.url, fileName: fileName || d.name, fileSize: d.size }, row, localMsg);
      } catch (e) {
        if (cancelled || (e && e.cancelled)) return;
        const txt = ov.querySelector('.xc-media-txt');
        if (txt) txt.textContent = (e && e.message) || '上传失败';
        const btns = ov.querySelector('.xc-media-btns');
        if (btns && !btns.querySelector('.xc-media-retry')) {
          const rb = document.createElement('button');
          rb.type = 'button'; rb.className = 'xc-media-retry'; rb.innerHTML = SVG_RETRY + '重试';
          rb.onclick = () => { rb.remove(); state.cancelled = false; attempt(); };
          btns.prepend(rb);
        }
      }
    };
    attempt();
    return row;
  }
  window.__xcSendMediaLocal = sendMediaLocal;

  sendImageFile = async function (f) {
    if (!currentChat) { toast('先打开一个聊天'); return; }
    const kind = currentChat.kind, targetId = currentChat.id; // 同步捕获，上传期间切会话不发错人
    const c = await compressByQuality(f);
    await sendMediaLocal({ kind, targetId, type: 'image', file: c, uploadKind: 'image',
      localUrl: URL.createObjectURL(c) });
  };
  window.__xcSendVoiceBlob = async function (blob, secs, target) {
    const ext = /mp4|m4a/.test(blob.type || '') ? 'm4a' : 'webm';
    const file = new File([blob], 'voice.' + ext, { type: blob.type || 'audio/webm' });
    await sendMediaLocal({ kind: target.kind, targetId: target.id, type: 'audio', file,
      uploadKind: 'file', fileName: String(secs), localUrl: URL.createObjectURL(blob) });
  };
  sendVideoFile = async function (f) {
    if (!currentChat) { toast('先打开一个聊天'); return; }
    const limit = me && me.vip ? 100 : 30;
    if (f.size > limit * 1024 * 1024) throw new Error(`视频超过 ${limit}MB${me && me.vip ? '' : '（VIP 可传 100MB）'}`);
    const kind = currentChat.kind, targetId = currentChat.id;
    await sendMediaLocal({ kind, targetId, type: 'video', file: f, uploadKind: 'video',
      localUrl: URL.createObjectURL(f) });
  };
  const fileFileEl = $id('fileFile');
  if (fileFileEl) fileFileEl.onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !currentChat) return;
    try {
      await sendMediaLocal({ kind: currentChat.kind, targetId: currentChat.id, type: 'file', file: f,
        uploadKind: 'file', fileName: f.name, localUrl: '#' });
    } catch (err) { toast(err.message); }
  };

  /* 接收图片：缩略图占位先显；弱网/省流量只用缩略图，WiFi/快网空闲时升原图并入本地缓存 */
  function netFast() {
    const c = navigator.connection;
    if (!c) return true;
    if (c.saveData) return false;
    if (c.type === 'wifi' || c.type === 'ethernet') return true;
    return c.effectiveType === '4g' && (c.downlink || 0) >= 5;
  }
  let imgIO = null;
  function enhanceImg(img) {
    if (!img || img.dataset.xcEnh) return; img.dataset.xcEnh = '1';
    img.decoding = 'async';
    const orig = img.dataset.xcarg2 || img.dataset.xcarg1 || '';
    img.addEventListener('load', () => {
      img.classList.add('xc-img-loaded');
      idle(() => mediaCachePut(img.currentSrc || img.src));
    }, { once: true });
    if (orig && orig.startsWith('/uploads/')) {
      mediaCacheGet(orig).then(blob => { // 本地已有原图：离线/弱网也直接清晰显示
        if (blob && img.isConnected) { img.src = URL.createObjectURL(blob); img.classList.add('xc-img-loaded'); }
      });
      if (netFast() && 'IntersectionObserver' in window) {
        if (!imgIO) imgIO = new IntersectionObserver(es => {
          es.forEach(en => {
            if (!en.isIntersecting) return;
            imgIO.unobserve(en.target);
            const o = en.target.dataset.xcarg2;
            if (o && en.target.src !== o) idle(() => { if (en.target.isConnected) { en.target.src = o; mediaCachePut(o); } });
          });
        }, { root: $id('msgList'), rootMargin: '300px' });
        imgIO.observe(img);
      }
    }
  }
  const origRenderMsg = renderMsg;
  renderMsg = async function (m) {
    const row = await origRenderMsg(m);
    try {
      const av = row.querySelector('.avatar');
      if (av && av.getAttribute('src') && av.getAttribute('src').includes('/uploads/avatar/')) {
        const orig = av.getAttribute('src');
        av.src = thumbUrlOf(orig); // 头像采样缩略图，不解码原图
        av.onerror = () => { av.onerror = null; av.src = orig; };
      }
      const img = row.querySelector('img.chat-img');
      if (img) enhanceImg(img);
    } catch {}
    return row;
  };

  /* ================= 五、语音播放：本地缓存 / 互斥 / 停播释放 ================= */
  let curVoice = null; // {audio, el, url, objUrl}
  const voiceMem = new Map(); // url -> objUrl，LRU 上限
  function stopVoice(release) {
    if (!curVoice) return;
    try { curVoice.audio.pause(); } catch {}
    if (curVoice.el) curVoice.el.classList.remove('playing');
    if (release) { try { curVoice.audio.removeAttribute('src'); curVoice.audio.load(); } catch {} }
    curVoice = null;
  }
  window.__xcStopVoice = () => stopVoice(true);
  playVoice = function (el, url, mid) {
    try { localStorage.setItem('xc_vplayed_' + mid, '1'); } catch {}
    const dot = el.querySelector('.v-dot'); if (dot) dot.remove();
    if (curVoice && curVoice.el === el) { // 同条：暂停/续播（原版暂停后重播从头）
      if (curVoice.audio.paused) { curVoice.audio.play().catch(() => toast('音频播放失败')); el.classList.add('playing'); }
      else { curVoice.audio.pause(); el.classList.remove('playing'); }
      return;
    }
    stopVoice(true); // 多条互斥：只播一条
    const audio = new Audio();
    audio.playbackRate = (typeof voiceSpeed !== 'undefined' && voiceSpeed) || 1;
    curVoice = { audio, el, url };
    el.classList.add('playing');
    audio.onended = () => { el.classList.remove('playing'); if (curVoice && curVoice.audio === audio) curVoice = null; };
    audio.onerror = () => { el.classList.remove('playing'); toast('音频播放失败'); };
    const start = src => { if (curVoice && curVoice.audio === audio) { audio.src = src; audio.play().catch(() => toast('音频播放失败')); } };
    if (url.startsWith('blob:')) start(url);
    else if (voiceMem.has(url)) { const o = voiceMem.get(url); voiceMem.delete(url); voiceMem.set(url, o); start(o); }
    else mediaCacheGet(url).then(blob => {
      if (blob) { const o = URL.createObjectURL(blob); voiceMem.set(url, o); start(o); }
      else { start(url); idle(() => mediaCachePut(url)); } // 首次走网，之后本地缓存
      while (voiceMem.size > 12) { const [k, o] = voiceMem.entries().next().value; voiceMem.delete(k); URL.revokeObjectURL(o); }
    });
  };

  /* 切会话/返回/退出：停播释放 + 取消在途历史请求 */
  const origOpenChat = openChat;
  openChat = async function (kind, id) {
    stopVoice(true);
    if (histCtl) histCtl.abort();
    histSeq++;
    return origOpenChat(kind, id);
  };
  const backBtn = $id('btnChatBack');
  if (backBtn) backBtn.addEventListener('click', () => stopVoice(true), true);
  window.addEventListener('pagehide', () => stopVoice(true));

  /* ================= 六、云配置缓存有效期（解锁状态决定画质档位） ================= */
  const origRefreshUnlocks = (typeof refreshUnlocks === 'function') ? refreshUnlocks : null;
  if (origRefreshUnlocks) {
    let unlockInflight = null;
    refreshUnlocks = function () {
      const key = 'xc_unlocks1161_' + (me && me.id || 0);
      let cached = null;
      try { cached = JSON.parse(localStorage.getItem(key) || 'null'); } catch {}
      if (cached && Array.isArray(cached.v)) {
        myUnlocks = cached.v; // 本地先用，不等云端
        const badge = $id('vaultLockBadge');
        if (badge) badge.innerHTML = myUnlocks.includes('vault') ? '' : ic20('lock', 12);
        if (now() - cached.t < 10 * 60 * 1000) return Promise.resolve(); // 10 分钟有效期内不拉云端
      }
      if (unlockInflight) return unlockInflight;
      unlockInflight = origRefreshUnlocks().then(() => {
        try { localStorage.setItem(key, JSON.stringify({ t: now(), v: myUnlocks })); } catch {}
      }).catch(() => {}).finally(() => { unlockInflight = null; });
      return unlockInflight;
    };
  }

  /* 设置页注入图片画质三档（普通/高清/原图，用户可设，本地持久化） */
  function injectQualitySetting() {
    if ($id('setImgQuality1161')) return;
    const anchor = $id('setBubbleStyle');
    if (!anchor) return;
    const row = anchor.closest('.wx-row') || anchor.parentElement;
    if (!row || !row.parentElement) return;
    const div = document.createElement('div');
    div.className = 'wx-row set-line';
    div.innerHTML = `<span class="wx-row-label">聊天图片画质</span><select id="setImgQuality1161" class="wx-row-ctl">
      <option value="normal">普通（省流量）</option><option value="hd">高清</option><option value="orig">原图</option></select>`;
    row.parentElement.insertBefore(div, row.nextSibling);
    const sel = div.querySelector('select');
    sel.value = imgQuality();
    sel.onchange = () => { localStorage.setItem(QUALITY_KEY, sel.value); toast('图片画质已设为' + sel.options[sel.selectedIndex].text); };
  }
  injectQualitySetting();
  document.addEventListener('DOMContentLoaded', injectQualitySetting);

  /* 退出登录：停播 + 清消息缓存（防共用设备串看） */
  if (typeof logout === 'function') {
    const origLogout = logout;
    logout = function () {
      stopVoice(true);
      try {
        Object.keys(localStorage).filter(k => k.startsWith('xc_msgc1_') || k.startsWith('xc_unlocks1161_'))
          .forEach(k => localStorage.removeItem(k));
      } catch {}
      convEtag = ''; rowPool.clear(); poolAdopted = false; showCount = CHUNK;
      return origLogout();
    };
  }
})();
