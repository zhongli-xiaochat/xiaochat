/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (35) 本轮前端：A 搜索结果层重做 / F 聊天页公告窄条 / G 发现页快刷预热 / K 个人主页浮层+私信限制置灰 / I 分享卡片播放 / K 发布器
   与既有体系的关系：资料面板沿用第 33 轮 showProfile 组件（搜索「资料」钮）；头像浮层 openProfile35 为本轮新主页层，
   已接快刷竖栏/作者区/评论头像/搜索头像；聊天与动态头像仍走 showProfile（带装扮名片等既有能力，不丢功能）。 */
(() => {
  const A = async (p, o) => { try { return await api(p, o); } catch (e) { toast(e.message || '操作失败'); return null; } };

  /* ---------- G：进入发现页预热快刷列表（Bug1 后只拉 JSON，零视频下载/播放） ---------- */
  if (typeof window.switchNav === 'function' && !window.__snWrap35) {
    window.__snWrap35 = true;
    const _sn = window.switchNav;
    window.switchNav = function (nav) {
      const r = _sn.apply(this, arguments);
      if (nav === 'discover' && typeof window.kqWarm35 === 'function') { try { window.kqWarm35(); } catch {} }
      return r;
    };
  }
  /* 分享链接深链：/?kq=<id> 直接打开站内播放器 */
  try {
    const kqId = Number(new URLSearchParams(location.search).get('kq') || 0);
    if (kqId) setTimeout(() => { if (typeof window.playVideoCard35 === 'function') window.playVideoCard35(kqId); }, 1600);
  } catch {}

  /* ---------- K：私信限制 —— 打开私聊时查当日状态，受限则置灰输入框并提示 ---------- */
  async function refreshDmLimitBar35(uid) {
    try {
      const st = await A('/api/r35/dm-status/' + uid);
      const composer = document.querySelector('#chatPanel .composer');
      if (!composer) return;
      let tip = document.getElementById('dmLimitTip35');
      const input = document.getElementById('msgInput'), send = document.getElementById('btnSend');
      if (st && st.limited) {
        if (!tip) { tip = document.createElement('div'); tip.id = 'dmLimitTip35'; tip.className = 'dm-limit-tip35'; composer.parentElement.insertBefore(tip, composer); }
        tip.textContent = '今日已发送私信，对方回关后可继续聊天';
        if (input) { input.disabled = true; input.placeholder = '今日已发送私信，对方回关后可继续聊天'; }
        if (send) send.disabled = true;
      } else {
        if (tip) tip.remove();
        if (input && input.disabled && document.getElementById('chatPanel') && !document.getElementById('chatPanel').classList.contains('hidden')) { input.disabled = false; input.placeholder = '输入消息'; }
        if (send) send.disabled = false;
      }
    } catch {}
  }
  window.refreshDmLimitBar35 = refreshDmLimitBar35;
  if (typeof window.openChat === 'function' && !window.__ocWrap35) {
    window.__ocWrap35 = true;
    const _oc = window.openChat;
    window.openChat = async function (kind, id) {
      const r = await _oc.apply(this, arguments);
      if (kind === 'private') setTimeout(() => refreshDmLimitBar35(id), 60);
      return r;
    };
  }
  /* 我发出私信后（回声事件）刷新一次限制状态：首条发出后输入框即置灰 */
  (function bindDmEcho35() {
    if (window.socket && window.socket.on && !window.socket.__dm35) {
      window.socket.__dm35 = true;
      window.socket.on('private:echo', m => {
        if (m && m.to_id && typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private' && Number(currentChat.id) === Number(m.to_id)) setTimeout(() => refreshDmLimitBar35(m.to_id), 350);
      });
      return;
    }
    setTimeout(bindDmEcho35, 700);
  })();

  /* ---------- F：聊天页公告窄条（与全局公告条同步；聊天页内只以一行窄条出现） ---------- */
  function syncChatAnnounce35() {
    const strip = document.getElementById('chatAnnounce35');
    const banner = document.getElementById('announceBanner');
    if (!strip || !banner) return;
    const txt = (document.getElementById('announceText') || {}).textContent || '';
    const show = !banner.classList.contains('hidden') && txt && !strip.dataset.closed35;
    strip.classList.toggle('hidden', !show);
    if (show) strip.querySelector('span').textContent = txt;
  }
  window.syncChatAnnounce35 = syncChatAnnounce35;
  // (R9) 注入时机兜底：脚本若在 DOMContentLoaded 之后才执行（异步加载/测试环境），原监听永远等不到事件、窄条不注入；
  // 改为 readyState 已就绪时立即执行、否则等事件，行为与原来一致但不依赖加载顺序。
  const __ann35Init = () => {
    const panel = document.getElementById('chatPanel');
    if (panel && !document.getElementById('chatAnnounce35')) {
      const strip = document.createElement('div');
      strip.id = 'chatAnnounce35';
      strip.className = 'chat-announce35 hidden';
      strip.innerHTML = '<span></span><button type="button" aria-label="关闭公告">✕</button>';
      strip.querySelector('button').onclick = () => { strip.dataset.closed35 = '1'; strip.classList.add('hidden'); const b = document.getElementById('announceBanner'); if (b) b.classList.add('hidden'); };
      const head = panel.querySelector('.chat-head');
      if (head && head.nextSibling) panel.insertBefore(strip, head.nextSibling); else panel.prepend(strip);
    }
    const banner = document.getElementById('announceBanner');
    if (banner) new MutationObserver(syncChatAnnounce35).observe(banner, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true, characterData: true });
    /* 聊天打开时全局公告条让位给聊天内窄条（二者只出现一个，不叠罗汉） */
    if (panel) new MutationObserver(() => document.body.classList.toggle('chat-open35', !panel.classList.contains('hidden'))).observe(panel, { attributes: true, attributeFilter: ['class'] });
    syncChatAnnounce35();
    /* F：消息列表滚动时聊天头只变透明度不跳动 */
    const ml = document.getElementById('msgList');
    if (ml && panel) ml.addEventListener('scroll', () => panel.classList.toggle('scrolled35', ml.scrollTop > 12), { passive: true });
  };
  // 立即尝试一次（chatPanel 在脚本之前已解析时当场注入），未就绪再等 DOMContentLoaded；__ann35Init 幂等（有重复注入守卫）。
  __ann35Init();
  if (!document.getElementById('chatAnnounce35')) document.addEventListener('DOMContentLoaded', __ann35Init);

  /* ================= A：搜索结果层重做 ================= */
  const srch35 = { kw: '', data: null, shown: {}, sent: new Set(), timer: null };
  const hlId35 = (text, kw) => {
    const s = esc(String(text == null ? '' : text));
    if (!kw) return s;
    const k = esc(String(kw));
    const i = s.indexOf(k);
    if (i < 0) return s;
    return s.slice(0, i) + '<span class="hl35">' + k + '</span>' + s.slice(i + k.length);
  };
  function srchSkeleton35() {
    return '<div class="srch35-skel">' + Array.from({ length: 3 }, () => '<div class="srch35-sec"><div class="srch35-sk srch35-sk-h"></div>' + Array.from({ length: 2 }, () => '<div class="srch35-row"><span class="srch35-sk srch35-sk-av"></span><span class="srch35-skrow"><span class="srch35-sk srch35-sk-l"></span><span class="srch35-sk srch35-sk-l short"></span></span></div>').join('') + '</div>').join('') + '</div>';
  }
  window.openSearch35 = function (kw) {
    kw = String(kw || '').trim();
    srch35.kw = kw; srch35.shown = {};
    openModal(`<div class="srch35">
      <div class="srch35-head"><span class="srch35-ic">${ic20('search', 18)}</span>
        <input id="srchInput35" value="${esc(kw)}" placeholder="搜索用户 / 群组 / 动态 / 聊天记录" autocomplete="off">
        <button class="srch35-x" onclick="closeModalDissolve35()" aria-label="关闭">✕</button></div>
      <div class="srch35-body" id="srchBody35">${srchSkeleton35()}</div></div>`, { keepCenter: true });
    const inp = document.getElementById('srchInput35');
    if (inp) {
      inp.focus();
      inp.addEventListener('input', () => { // 防抖：停输 ~300ms 才请求，骨架先行
        clearTimeout(srch35.timer);
        srch35.timer = setTimeout(() => { srch35.kw = inp.value.trim(); srch35.shown = {}; const b = document.getElementById('srchBody35'); if (b) b.innerHTML = srchSkeleton35(); runSearch35(); }, 300);
      });
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(srch35.timer); srch35.kw = inp.value.trim(); srch35.shown = {}; runSearch35(); } });
    }
    if (kw) runSearch35();
    else { const b = document.getElementById('srchBody35'); if (b) b.innerHTML = '<div class="srch35-empty">未找到相关用户/群组/动态</div>'; }
  };
  async function runSearch35() {
    const kw = srch35.kw;
    const body = document.getElementById('srchBody35');
    if (!body) return;
    if (!kw) { body.innerHTML = '<div class="srch35-empty">未找到相关用户/群组/动态</div>'; return; }
    const [msgs, users, groups, moments] = await Promise.all([
      A('/api/f24/search/messages?q=' + encodeURIComponent(kw)).catch(() => ({ list: [] })),
      A('/api/friends/search?keyword=' + encodeURIComponent(kw)).catch(() => []),
      A('/api/groups/search?keyword=' + encodeURIComponent(kw)).catch(() => []),
      A('/api/moments/discover?keyword=' + encodeURIComponent(kw)).catch(() => []),
    ]);
    if (!document.getElementById('srchBody35')) return;
    const myFr = ((typeof friendsData !== 'undefined' && friendsData && friendsData.friends) || []).filter(f => (f.username || '').includes(kw) || (f.remark || '').includes(kw));
    srch35.data = { friends: myFr, users: users || [], groups: groups || [], moments: moments || [], msgs: (msgs && msgs.list) || [], msgTotal: (msgs && msgs.total) || ((msgs && msgs.list) || []).length };
    renderSearch35();
  }
  function srchSec35(key, icon, title, count, itemsHtml, total) {
    const empty = !total;
    return `<div class="srch35-sec ${empty ? 'empty' : ''}"><div class="srch35-sec-h"><span class="srch35-sec-ic">${ic20(icon, 16)}</span>${title}${count != null ? `<span class="srch35-cnt">${count}</span>` : ''}</div>
      ${empty ? '<div class="srch35-none">无</div>' : `<div class="srch35-items">${itemsHtml}</div>${total > 5 && (srch35.shown[key] || 5) < total ? `<button class="srch35-more" data-xcarg1="${esc(key)}" onclick="srchMore35(this.dataset.xcarg1)">展开更多（共 ${total} 条）</button>` : ''}`}</div>`;
  }
  function renderSearch35() {
    const body = document.getElementById('srchBody35');
    if (!body || !srch35.data) return;
    const kw = srch35.kw, d = srch35.data;
    const lim = k => srch35.shown[k] || 5;
    const friendHtml = d.friends.slice(0, lim('friends')).map(f => `<div class="srch35-row">
        <img class="avatar srch35-av" src="${avatarUrl(f.avatar, f.username)}" onclick="openProfile35(${f.friend_id})">
        <div class="grow"><div class="srch35-nm">${esc(f.remark || f.username)}</div><div class="srch35-sub">${esc(f.signature || '')}</div></div>
        <button class="primary small" onclick="closeModal(); openChat('private', ${f.friend_id})">发消息</button></div>`).join('');
    const userHtml = d.users.slice(0, lim('users')).map(u => `<div class="srch35-row">
        <img class="avatar srch35-av" src="${avatarUrl(u.avatar, u.username)}" onclick="openProfile35(${u.id})">
        <div class="grow"><div class="srch35-nm">${esc(u.username)}</div>
        <div class="srch35-sub">${u.custom_id ? '小聊号 ' + hlId35(u.custom_id, kw) + ' · ' : ''}数字ID：${hlId35(u.id, kw)}</div></div>
        <button class="ghost small srch35-outline" onclick="showProfile(${u.id})">资料</button>
        ${srch35.sent.has(u.id) ? '<button class="small srch35-sent" disabled>已发送申请</button>' : `<button class="primary small srch35-press" onclick="srchApply35(${u.id}, this)">加好友</button>`}</div>`).join('');
    const groupHtml = d.groups.slice(0, lim('groups')).map(g => `<div class="srch35-row">
        <img class="avatar srch35-av" src="${avatarUrl(g.avatar, g.name)}">
        <div class="grow"><div class="srch35-nm">${esc(g.name)}</div><div class="srch35-sub">群号 ${g.id} · ${g.member_count || 0} 人</div></div>
        <button class="primary small srch35-press" onclick="joinGroup(${g.id})">加入</button></div>`).join('');
    const momentHtml = d.moments.slice(0, lim('moments')).map(m => `<div class="srch35-row">
        <img class="avatar srch35-av" src="${avatarUrl(m.avatar, m.username)}" onclick="openProfile35(${m.user_id})">
        <div class="grow"><div class="srch35-nm">${esc(m.username || '')}</div><div class="srch35-sub">${esc(String(m.content || '').slice(0, 60))}</div></div>
        <div class="srch35-time">${fmtTime(m.created_at)}</div></div>`).join('');
    const msgHtml = d.msgs.slice(0, lim('msgs')).map(r => `<div class="srch35-row" style="cursor:pointer;" data-xcarg1="${esc(r.kind)}" onclick="closeModal(); jumpToSearchMsg24(this.dataset.xcarg1, ${r.conv_id}, ${r.msg_id})">
        <div class="grow"><div class="srch35-nm">${esc(r.conv_name || '')} <span class="srch35-sub">${r.kind === 'group' ? '群聊' : '私聊'}</span></div>
        <div class="srch35-sub">${esc(r.from_name || '')}：${esc(r.snippet || '')}</div></div>
        <div class="srch35-time">${fmtTime(r.created_at)}</div></div>`).join('');
    /* (37·G3) AI 联系人本地分区：搜「管家/AI/客服/支付/审核」直达同一个管家/客服会话（同一 contact/历史） */
    const AI_SEARCH37 = [
      { key: 'butler', name: '我的 AI 管家', keys: ['管家', 'ai', 'AI', '助手'] },
      { key: 'support', name: '小聊客服', keys: ['客服', 'ai', 'AI', '人工'] },
      { key: 'pay', name: '支付助手', keys: ['支付', 'ai', 'AI'] },
      { key: 'notify', name: '审核通知助手', keys: ['审核', '通知', 'ai', 'AI'] },
    ];
    const aiHits37 = AI_SEARCH37.filter(x => x.keys.some(k => kw && (kw.includes(k) || k.toLowerCase() === String(kw).toLowerCase())));
    const aiHtml37 = aiHits37.map(x => `<div class="srch35-row" style="cursor:pointer;" data-xcarg1="${esc(x.key)}" onclick="closeModal(); if (window.openAiContact36) openAiContact36(this.dataset.xcarg1)">
        <span class="srch35-sec-ic" style="width:40px; height:40px; border-radius:12px; background:rgba(0,113,227,.10); color:#0071e3; display:flex; align-items:center; justify-content:center;">${ic20('sparkles', 20)}</span>
        <div class="grow"><div class="srch35-nm">${esc(x.name)}</div><div class="srch35-sub">AI 助手 · 点开进入会话</div></div></div>`).join('');
    const aiSec37 = aiHits37.length ? srchSec35('ai37', 'sparkles', 'AI 助手', aiHits37.length, aiHtml37, aiHits37.length) : '';
    const totalAll = d.friends.length + d.users.length + d.groups.length + d.moments.length + d.msgs.length;
    if (!totalAll && !aiHits37.length) { body.innerHTML = '<div class="srch35-empty">未找到相关用户/群组/动态</div>'; return; }
    body.innerHTML = aiSec37 +
      srchSec35('friends', 'users', '好友', d.friends.length, friendHtml, d.friends.length) +
      srchSec35('users', 'user', '用户', d.users.length, userHtml, d.users.length) +
      srchSec35('groups', 'users', '群组', d.groups.length, groupHtml, d.groups.length) +
      srchSec35('moments', 'globe', '动态', d.moments.length, momentHtml, d.moments.length) +
      srchSec35('msgs', 'chat', '聊天记录', d.msgTotal, msgHtml, d.msgs.length);
  }
  window.srchMore35 = function (key) { srch35.shown[key] = (srch35.shown[key] || 5) + 10; renderSearch35(); };
  /* 加好友：轻量申请弹窗（验证消息）→ 发送后按钮变「已发送申请」置灰不可重复点 */
  window.srchApply35 = function (uid, btn) {
    const u = (srch35.data && srch35.data.users || []).find(x => x.id === uid) || {};
    const layer = document.createElement('div');
    layer.className = 'srch35-apply';
    layer.innerHTML = `<div class="srch35-apply-card">
      <div class="srch35-apply-h"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}"><b>${esc(u.username || '')}</b></div>
      <textarea id="srchApplyMsg35" rows="3" maxlength="100" placeholder="填写验证消息">你好，我是 ${esc((me && me.username) || '')}</textarea>
      <div class="m-row"><button class="ghost" onclick="this.closest('.srch35-apply').remove()">取消</button>
      <button class="primary" id="srchApplySend35">发送申请</button></div></div>`;
    document.body.appendChild(layer);
    layer.querySelector('#srchApplySend35').onclick = async ev => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = '发送中…';
      try {
        await api('/api/friends/request', { method: 'POST', body: { toId: uid, message: layer.querySelector('#srchApplyMsg35').value.trim() } });
        srch35.sent.add(uid);
        layer.remove();
        toast('申请已发送，等对方通过');
        renderSearch35();
      } catch (e) { b.disabled = false; b.textContent = '发送申请'; toast(e.message || '发送失败'); }
    };
  };
  /* 覆盖旧搜索入口（features24 的 Enter 处理与全局搜索按钮最终都落到 openSearch24） */
  window.openSearch24 = window.openSearch35;

  /* ================= I：分享卡片播放（站内播放器，服务端校验私密） ================= */
  window.playVideoCard35 = async function (mid) {
    if (!mid) return;
    const r = await A('/api/r35/video/' + mid).catch(() => null);
    if (!r) return toast('加载失败');
    if (!r.playable) return toast(r.msg || '该视频为私密，无法查看');
    let layer = document.getElementById('vplay35Layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'vplay35Layer';
      layer.className = 'vplay35-layer hidden';
      document.body.appendChild(layer);
    }
    const labels = (r.labels || []).map(l => `<span class="kq-label35" style="left:${(Number(l.x) || .5) * 100}%; top:${(Number(l.y) || .5) * 100}%; color:${esc(l.color || '#fff')}; font-size:${Math.round(17 * (Number(l.scale) || 1))}px; transform:translate(-50%,-50%) rotate(${Number(l.rot) || 0}deg);">${esc(l.text || '')}</span>`).join('');
    const filt = r.filter && window.KQ_FILTERS35 && window.KQ_FILTERS35[r.filter] ? ` style="filter:${window.KQ_FILTERS35[r.filter]}"` : '';
    layer.innerHTML = `<button class="vplay35-x" onclick="closeVideoCard35()">✕</button>
      <div class="vplay35-box">
        <video src="${esc(r.video || '')}" poster="${esc(r.cover || '')}" controls autoplay playsinline${filt}></video>
        <div class="kq-labels35">${labels}</div>
        <div class="vplay35-meta"><img class="avatar" src="${avatarUrl(r.author_avatar, r.author)}" onclick="openProfile35(${r.author_id})"><div class="grow"><div class="vplay35-t">${esc(r.title || '')}</div><div class="vplay35-s">@${esc(r.author || '')} · 点赞 ${r.likeCount || 0} · 评论 ${r.commentCount || 0}</div></div>
        <button class="ghost small" onclick="closeVideoCard35(); if (window.openKuaishuai) openKuaishuai({ startId: ${r.video_id} });">去快刷看</button></div>
      </div>`;
    layer.classList.remove('hidden');
  };
  window.closeVideoCard35 = function () {
    const layer = document.getElementById('vplay35Layer');
    if (!layer) return;
    const v = layer.querySelector('video'); if (v) { try { v.pause(); } catch {} }
    if (window.DissolveFX) { try { window.DissolveFX.play(layer, {}); } catch {} }
    layer.classList.add('hidden'); layer.innerHTML = '';
  };

  /* ================= K：个人主页浮层 ================= */
  let prof35 = { uid: 0, tab: 'works' };
  window.openProfile35 = async function (uid) {
    if (!uid) return;
    prof35 = { uid, tab: 'works' };
    let layer = document.getElementById('prof35Layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'prof35Layer';
      layer.className = 'prof35-layer hidden';
      document.body.appendChild(layer);
    }
    layer.classList.remove('hidden');
    layer.innerHTML = '<div class="prof35-load">加载中…</div>';
    const [base, extra] = await Promise.all([
      A('/api/f28/author/' + uid).catch(() => null),
      A('/api/r35/profile-extra/' + uid).catch(() => null),
    ]);
    if (!base || !base.user) { layer.classList.add('hidden'); return toast('用户不存在'); }
    const u = base.user, s = base.stats || {};
    const ex = extra || {};
    const eu = ex.user || {};
    const isSelf = !!base.is_self;
    layer.innerHTML = `
      <div class="prof35-cover" ${u.cover ? `style="background-image:url('${esc(u.cover)}')"` : ''}>
        <button class="prof35-back" onclick="closeProfile35()">‹</button>
      </div>
      <div class="prof35-main">
        <img class="prof35-av" src="${avatarUrl(u.avatar, u.username)}">
        <div class="prof35-nm">${esc(u.username)}${ex.is_svip ? '<span class="prof35-svip">SVIP</span>' : (ex.is_vip ? '<span class="prof35-vip">VIP</span>' : '')}${eu.role === 'owner' ? '<span class="prof35-owner">站长</span>' : ''}</div>
        <div class="prof35-id">数字ID：${u.id}${u.custom_id ? ' · 小聊号 ' + esc(u.custom_id) : ''}${u.region ? ' · ' + esc(u.region) : ''}</div>
        <div class="prof35-bio" id="profBio35">${esc(u.signature || '这个人很懒，什么都没写')}</div>
        ${(u.signature || '').length > 60 ? '<button class="prof35-bio-more" onclick="document.getElementById(\'profBio35\').classList.toggle(\'open\'); this.remove();">展开</button>' : ''}
        <div class="prof35-stats">
          <button onclick="prof35List35('following', ${u.id})"><b>${s.following || 0}</b><span>关注</span></button>
          <button onclick="prof35List35('followers', ${u.id})"><b>${s.followers || 0}</b><span>粉丝</span></button>
          <button onclick="prof35Tab35('works')"><b id="profWorksN35">…</b><span>作品</span></button>
        </div>
        ${isSelf ? '<div class="b-meta" style="text-align:center;">这是你自己的主页</div>' : `<div class="prof35-btns">
          <button class="primary" id="profFollowBtn35" onclick="prof35Follow35(${u.id}, this)">${base.following ? '已关注' : '关注'}</button>
          <button class="ghost" onclick="closeProfile35(); openChat('private', ${u.id});">发私信</button></div>
          ${ex.dm && ex.dm.limited ? '<div class="dm-limit-tip35" style="margin-top:8px;">今日已发送私信，对方回关后可继续聊天</div>' : ''}`}
        ${ex.eq_car ? `<div class="prof35-car" data-xcarg1="${esc(ex.eq_entrance || '')}" onclick="prof35CarPreview35(this.dataset.xcarg1)"><span class="prof35-car-ic">${ic20('car', 20)}</span><span class="grow">座驾装扮：${esc(ex.eq_car)}</span><span class="b-meta">点开预览入场特效 ›</span></div>` : ''}
        ${(ex.interests || []).length ? `<div class="prof35-tags">${ex.interests.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="prof35-tabs">
          <button data-pt="works" class="on" onclick="prof35Tab35('works')">作品</button>
          <button data-pt="liked" onclick="prof35Tab35('liked')">喜欢</button>
          <button data-pt="favorites" onclick="prof35Tab35('favorites')">收藏</button>
        </div>
        <div class="prof35-grid" id="profGrid35"><div class="prof35-empty">加载中…</div></div>
        <div style="height:26px;"></div>
      </div>`;
    prof35Tab35('works');
  };
  window.closeProfile35 = function () {
    const layer = document.getElementById('prof35Layer');
    if (!layer) return;
    if (window.DissolveFX) { try { window.DissolveFX.play(layer, {}); } catch {} }
    layer.classList.add('hidden');
  };
  window.prof35Tab35 = async function (tab) {
    prof35.tab = tab;
    document.querySelectorAll('#prof35Layer [data-pt]').forEach(b => b.classList.toggle('on', b.dataset.pt === tab));
    const grid = document.getElementById('profGrid35');
    if (!grid) return;
    grid.innerHTML = '<div class="prof35-empty">加载中…</div>';
    const r = await A('/api/r35/profile-tabs/' + prof35.uid + '?tab=' + tab).catch(() => null);
    const items = (r && r.items) || [];
    if (tab === 'works') { const n = document.getElementById('profWorksN35'); if (n) n.textContent = items.length; }
    if (!items.length) { grid.innerHTML = `<div class="prof35-empty">${r && r.private ? '收藏仅本人可见' : '暂无内容'}</div>`; return; }
    grid.innerHTML = items.map(w => `<div class="prof35-cell" onclick="closeProfile35(); if (window.playVideoCard35) playVideoCard35(${w.id});">
      ${w.cover ? `<img src="${esc(w.cover)}" loading="lazy">` : '<span class="prof35-cell-ph"></span>'}
      ${w.is_live ? '<span class="prof35-live">LIVE</span>' : ''}<span class="prof35-plays">${ic20('play', 11)} ${w.plays || 0}</span></div>`).join('');
  };
  window.prof35Follow35 = async function (uid, btn) {
    const r = await A('/api/follows/' + uid, { method: 'POST', body: {} });
    if (r) { btn.textContent = r.following ? '已关注' : '关注'; toast(r.following ? '已关注' : '已取消关注'); }
  };
  window.prof35List35 = async function (kind, uid) {
    const r = await A('/api/r35/follow-list/' + uid + '?kind=' + kind).catch(() => null);
    const list = (r && (r.list || r.users || r[kind])) || (Array.isArray(r) ? r : []);
    openModal('<h3>' + (kind === 'following' ? '关注' : '粉丝') + '</h3>' + (list.length ? list.map(x => `<div class="list-item"><img class="avatar" src="${avatarUrl(x.avatar, x.username)}" onclick="closeModal(); openProfile35(${x.id})"><div class="grow"><div class="name">${esc(x.username || '')}</div></div></div>`).join('') : '<div class="empty-tip">暂无</div>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.prof35CarPreview35 = function (entrance) {
    toast(entrance ? '入场特效：' + entrance : '该座驾暂无入场特效');
    if (window.DissolveFX && window.DissolveFX.burstAt) {
      const el = document.querySelector('.prof35-car');
      if (el) { try { window.DissolveFX.burstAt(el, 24); } catch {} }
    }
  };

  /* ================= K：快刷发布器 =================
     多选混选 图片/视频/Live（图+短片配对）；透明文字标签（拖动+滑杆缩放/旋转，元数据随作品上云）；
     滤镜预设（元数据保存，展示端同滤镜渲染）；封面（选素材图/视频截帧）；草稿本地保存；
     发布走 XHR 上传队列（待传/百分比/转码中（服务端队列回执）/成功/失败可重试）。 */
  const PUB = { items: [], sel: 0, labels: [], selLabel: -1, filter: 'none', cover: '', visibility: 'public', publishing: false };
  let pubSeq = 0;
  function pubSaveDraft35() {
    try {
      localStorage.setItem('xc_pub_draft35', JSON.stringify({
        caption: (document.getElementById('pubCaption35') || {}).value || '',
        labels: PUB.labels, filter: PUB.filter, visibility: PUB.visibility,
      }));
    } catch {}
  }
  window.openPublisher35 = function () {
    let layer = document.getElementById('pub35Layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'pub35Layer';
      layer.className = 'pub35-layer hidden';
      document.body.appendChild(layer);
    }
    layer.classList.remove('hidden');
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem('xc_pub_draft35') || 'null'); } catch {}
    if (draft && !PUB.items.length) { PUB.labels = draft.labels || []; PUB.filter = draft.filter || 'none'; PUB.visibility = draft.visibility || 'public'; }
    layer.innerHTML = `
      <div class="pub35-head"><button class="ghost small" onclick="closePublisher35()">取消</button><b>发布作品</b><button class="primary small" id="pubGo35" onclick="pubPublish35()" disabled>发布</button></div>
      <div class="pub35-strip" id="pubStrip35"></div>
      <div class="pub35-canvas" id="pubCanvas35"><div class="pub35-empty">点下方「图片 / 视频 / Live」添加素材</div><div class="pub35-labels" id="pubLabels35"></div></div>
      <div class="pub35-tools">
        <button onclick="document.getElementById('pubFileImg35').click()">${ic20('image', 19)}<span>图片</span></button>
        <button onclick="document.getElementById('pubFileVid35').click()">${ic20('video', 19)}<span>视频</span></button>
        <button onclick="pubPickLive35()">${ic20('record', 19)}<span>Live 实况</span></button>
        <button onclick="pubAddLabel35()">${ic20('tag', 19)}<span>透明标签</span></button>
        <button onclick="pubFilter35()">${ic20('palette', 19)}<span>滤镜</span></button>
        <button onclick="pubCover35()">${ic20('bookmark', 19)}<span>封面</span></button>
        <button onclick="pubRotate35()">${ic20('exchange', 19)}<span>旋转</span></button>
        <button onclick="pubAiCaption35()">${ic20('sparkles', 19)}<span>AI 文案</span></button>
        <button onclick="pubRemoveSel35()">${ic20('trash', 19)}<span>移除</span></button>
      </div>
      <div id="pubLabelEdit35"></div>
      <div id="pubFilterRow35"></div>
      <textarea id="pubCaption35" rows="3" maxlength="2000" placeholder="写文案…用 #话题 标记话题">${esc(draft && !PUB.items.length ? (draft.caption || '') : '')}</textarea>
      <div class="pub35-vis"><span>谁可以看</span>
        ${[['public', '公开'], ['followers', '仅粉丝'], ['private', '私密']].map(([v, n]) => `<button data-vis="${v}" class="${PUB.visibility === v ? 'on' : ''}" data-xcarg1="${esc(v)}" onclick="pubVis35(this.dataset.xcarg1, this)">${n}</button>`).join('')}
      </div>
      <div class="b-meta" style="padding:0 14px 14px;">草稿（文案/标签/滤镜/权限）自动存本机；素材文件请重新选择。发布后作品进入快刷。</div>
      <input type="file" id="pubFileImg35" accept="image/*" multiple hidden>
      <input type="file" id="pubFileVid35" accept="video/*" multiple hidden>
      <input type="file" id="pubFileLiveImg35" accept="image/*" hidden>
      <input type="file" id="pubFileLiveVid35" accept="video/*" hidden>`;
    const onFiles = (kind) => (e) => {
      [...e.target.files].forEach(f => PUB.items.push({ id: ++pubSeq, kind, file: f, objUrl: URL.createObjectURL(f), status: 'wait', progress: 0, url: '', rot: 0 }));
      e.target.value = '';
      pubRender35(); pubSaveDraft35();
    };
    document.getElementById('pubFileImg35').onchange = onFiles('image');
    document.getElementById('pubFileVid35').onchange = onFiles('video');
    document.getElementById('pubFileLiveImg35').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) { PUB._liveImg = f; toast('已选 Live 封面图，再选一段短视频'); document.getElementById('pubFileLiveVid35').click(); } };
    document.getElementById('pubFileLiveVid35').onchange = e => {
      const vf = e.target.files[0]; e.target.value = '';
      if (vf && PUB._liveImg) { PUB.items.push({ id: ++pubSeq, kind: 'live', file: PUB._liveImg, liveFile: vf, objUrl: URL.createObjectURL(PUB._liveImg), liveObjUrl: URL.createObjectURL(vf), status: 'wait', progress: 0, url: '', liveUrl: '' }); PUB._liveImg = null; pubRender35(); }
    };
    document.getElementById('pubCaption35').addEventListener('input', pubSaveDraft35);
    pubRender35();
  };
  window.closePublisher35 = function () { const l = document.getElementById('pub35Layer'); if (l) l.classList.add('hidden'); pubSaveDraft35(); };
  window.pubPickLive35 = function () { document.getElementById('pubFileLiveImg35').click(); };
  window.pubVis35 = function (v, btn) { PUB.visibility = v; document.querySelectorAll('.pub35-vis button').forEach(b => b.classList.toggle('on', b.dataset.vis === v)); pubSaveDraft35(); };
  function pubRender35() {
    const strip = document.getElementById('pubStrip35'); if (!strip) return;
    strip.innerHTML = PUB.items.map((it, i) => `<div class="pub35-thumb ${i === PUB.sel ? 'on' : ''}" onclick="pubSel35(${i})">
      ${it.kind === 'image' || it.kind === 'live' ? `<img src="${esc(it.objUrl)}">` : `<video src="${esc(it.objUrl)}" muted playsinline preload="metadata"></video>`}
      ${it.kind === 'live' ? '<span class="pub35-livebadge">LIVE</span>' : ''}
      <span class="pub35-st st-${it.status}">${it.status === 'wait' ? '待传' : it.status === 'uploading' ? Math.floor(it.progress) + '%' : it.status === 'transcoding' ? '转码中' : it.status === 'done' ? '成功' : '失败'}</span>
      ${it.status === 'error' ? `<button class="pub35-retry" onclick="event.stopPropagation(); pubRetry35(${i})">重试</button>` : ''}
      <button class="pub35-thx" onclick="event.stopPropagation(); pubRemoveAt35(${i})">✕</button></div>`).join('') || '<span class="b-meta">暂无素材</span>';
    const cv = document.getElementById('pubCanvas35');
    const it = PUB.items[PUB.sel];
    const filt = window.KQ_FILTERS35 && window.KQ_FILTERS35[PUB.filter] ? window.KQ_FILTERS35[PUB.filter] : '';
    if (cv && it) {
      const old = cv.querySelector('.pub35-media'); if (old) old.remove();
      const m = document.createElement('div');
      m.className = 'pub35-media';
      const rot = it.rot ? ` transform:rotate(${it.rot}deg);` : '';
      m.innerHTML = it.kind === 'video'
        ? `<video src="${esc(it.objUrl)}" controls playsinline style="filter:${filt};${rot}"></video>`
        : `<img src="${esc(it.objUrl)}" style="filter:${filt};${rot}">` + (it.kind === 'live' ? `<video class="pub35-livevid" src="${esc(it.liveObjUrl)}" loop muted playsinline preload="metadata"></video><span class="pub35-livehint">Live 实况（长按预览播放）</span>` : '');
      cv.insertBefore(m, cv.firstChild);
      const lv = m.querySelector('.pub35-livevid');
      if (lv) {
        m.addEventListener('pointerdown', () => { lv.style.opacity = '1'; lv.play().catch(() => {}); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => m.addEventListener(ev, () => { lv.style.opacity = '0'; try { lv.pause(); } catch {} }));
      }
    } else if (cv) { const old = cv.querySelector('.pub35-media'); if (old) old.remove(); }
    pubRenderLabels35();
    const go = document.getElementById('pubGo35');
    if (go) go.disabled = !PUB.items.length || PUB.publishing;
  }
  window.pubSel35 = function (i) { PUB.sel = i; PUB.selLabel = -1; pubRender35(); pubRenderLabelEdit35(); };
  window.pubRemoveAt35 = function (i) { const it = PUB.items[i]; if (it) { try { URL.revokeObjectURL(it.objUrl); } catch {} } PUB.items.splice(i, 1); PUB.sel = Math.max(0, Math.min(PUB.sel, PUB.items.length - 1)); pubRender35(); };
  window.pubRemoveSel35 = function () { if (PUB.items.length) pubRemoveAt35(PUB.sel); };
  window.pubRotate35 = function () { const it = PUB.items[PUB.sel]; if (!it) return toast('先选一个素材'); it.rot = ((it.rot || 0) + 90) % 360; pubRender35(); };
  window.pubRetry35 = function (i) { const it = PUB.items[i]; if (it) { it.status = 'wait'; it.progress = 0; pubRender35(); } };
  /* 透明文字标签：画布上可拖动，滑杆缩放/旋转，可改字与颜色，多条共存 */
  window.pubAddLabel35 = function () {
    PUB.labels.push({ text: '双击改字', x: 0.5, y: 0.42, scale: 1, rot: 0, color: '#ffffff' });
    PUB.selLabel = PUB.labels.length - 1;
    pubRenderLabels35(); pubRenderLabelEdit35(); pubSaveDraft35();
  };
  function pubRenderLabels35() {
    const box = document.getElementById('pubLabels35'); if (!box) return;
    box.innerHTML = PUB.labels.map((l, i) => `<span class="pub35-label ${i === PUB.selLabel ? 'sel' : ''}" data-li="${i}" style="left:${l.x * 100}%; top:${l.y * 100}%; color:${esc(l.color)}; font-size:${Math.round(18 * (l.scale || 1))}px; transform:translate(-50%,-50%) rotate(${l.rot || 0}deg);">${esc(l.text)}</span>`).join('');
    box.querySelectorAll('.pub35-label').forEach(el => {
      el.addEventListener('pointerdown', e => {
        e.preventDefault();
        const i = Number(el.dataset.li); PUB.selLabel = i; pubRenderLabelEdit35();
        const cv = document.getElementById('pubCanvas35').getBoundingClientRect();
        const mv = ev => { PUB.labels[i].x = Math.max(0.02, Math.min(0.98, (ev.clientX - cv.left) / cv.width)); PUB.labels[i].y = Math.max(0.02, Math.min(0.98, (ev.clientY - cv.top) / cv.height)); el.style.left = PUB.labels[i].x * 100 + '%'; el.style.top = PUB.labels[i].y * 100 + '%'; };
        const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); pubSaveDraft35(); };
        addEventListener('pointermove', mv); addEventListener('pointerup', up);
      });
      el.addEventListener('dblclick', () => { PUB.selLabel = Number(el.dataset.li); pubRenderLabelEdit35(); const inp = document.getElementById('pubLabelText35'); if (inp) inp.focus(); });
    });
  }
  function pubRenderLabelEdit35() {
    const box = document.getElementById('pubLabelEdit35'); if (!box) return;
    const l = PUB.labels[PUB.selLabel];
    if (!l) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="pub35-labeledit">
      <input type="text" id="pubLabelText35" value="${esc(l.text)}" maxlength="40" placeholder="标签文字">
      <input type="color" id="pubLabelColor35" value="${esc(l.color || '#ffffff')}">
      <label>大小 <input type="range" id="pubLabelScale35" min="0.5" max="3" step="0.1" value="${l.scale || 1}"></label>
      <label>旋转 <input type="range" id="pubLabelRot35" min="-180" max="180" step="1" value="${l.rot || 0}"></label>
      <button class="ghost small" onclick="pubDelLabel35()">删除标签</button></div>`;
    const upd = () => { l.text = document.getElementById('pubLabelText35').value; l.color = document.getElementById('pubLabelColor35').value; l.scale = Number(document.getElementById('pubLabelScale35').value); l.rot = Number(document.getElementById('pubLabelRot35').value); pubRenderLabels35(); pubSaveDraft35(); };
    ['pubLabelText35', 'pubLabelColor35', 'pubLabelScale35', 'pubLabelRot35'].forEach(id => { const n = document.getElementById(id); if (n) n.addEventListener('input', upd); });
  }
  window.pubDelLabel35 = function () { if (PUB.selLabel >= 0) { PUB.labels.splice(PUB.selLabel, 1); PUB.selLabel = -1; pubRenderLabels35(); pubRenderLabelEdit35(); pubSaveDraft35(); } };
  window.pubFilter35 = function () {
    const row = document.getElementById('pubFilterRow35'); if (!row) return;
    const names = { none: '原图', warm: '暖调', cool: '冷调', mono: '黑白', vivid: '鲜艳', soft: '柔和', retro: '复古' };
    row.innerHTML = '<div class="pub35-filters">' + Object.keys(names).map(k => `<button class="${PUB.filter === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="pubSetFilter35(this.dataset.xcarg1)">${names[k]}</button>`).join('') + '</div>';
  };
  window.pubSetFilter35 = function (k) { PUB.filter = k; pubRender35(); pubFilter35(); pubSaveDraft35(); };
  window.pubCover35 = async function () {
    const it = PUB.items[PUB.sel];
    if (!it) return toast('先选一个素材');
    if (it.kind === 'image' || it.kind === 'live') { PUB.cover = it.objUrl; PUB.coverItemId = it.id; toast('已把当前图片设为封面（发布时上传）'); return; }
    // 视频截帧：抓当前播放帧 → canvas → blob，发布时上传为封面
    const v = document.querySelector('#pubCanvas35 video');
    if (!v || !v.videoWidth) return toast('先播放视频并暂停在想用作封面的画面');
    try {
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      if (!blob) throw new Error('截帧失败');
      PUB.coverBlob = blob; PUB.coverItemId = 0;
      toast('已截取当前帧为封面（发布时上传）');
    } catch { toast('截帧失败（视频跨域或未加载）'); }
  };
  window.pubAiCaption35 = async function () {
    const ta = document.getElementById('pubCaption35');
    const seed = (ta && ta.value.trim()) || '快刷短视频作品';
    try {
      const r = await api('/api/ai/tool', { method: 'POST', body: { tool: 'ks_title', text: seed } });
      if (r && (r.candidates || r.text)) {
        const cands = r.candidates && r.candidates.length ? r.candidates : [r.text];
        openModal('<h3>AI 生成文案（点一条填入）</h3>' + cands.map((c, i) => `<div class="board-item" style="cursor:pointer;" onclick="pubFillCaption35(${i})">${esc(c)}</div>`).join('') + '<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>');
        window.__pubAiCands35 = cands;
      } else toast('AI 暂无返回');
    } catch (e) {
      if (e && (e.status === 503 || /未配置|NOT_CONFIGURED/.test(e.message || ''))) toast('AI 未配置：请先在后台 AI 模型页填写 API Key');
      else toast((e && e.message) || 'AI 生成失败');
    }
  };
  window.pubFillCaption35 = function (i) { const ta = document.getElementById('pubCaption35'); if (ta && window.__pubAiCands35) { ta.value = window.__pubAiCands35[i] || ''; pubSaveDraft35(); } closeModal(); };
  function pubUpload35(it, file, kind) {
    return new Promise((resolve, reject) => {
      const fd = new FormData(); fd.append('file', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload/' + kind);
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      let stallT = null, timedOut = false;
      const armStall = ms => { clearTimeout(stallT); stallT = setTimeout(() => { timedOut = true; try { xhr.abort(); } catch {} }, ms); };
      armStall(30000);
      xhr.upload.onprogress = e => { if (e.lengthComputable) { armStall(e.loaded >= e.total ? 120000 : 30000); it.progress = e.loaded / e.total * 100; pubRender35(); } };
      xhr.onload = () => { clearTimeout(stallT); let d = {}; try { d = JSON.parse(xhr.responseText || '{}'); } catch {} if (xhr.status >= 200 && xhr.status < 300 && d.url) resolve(d); else reject(new Error(d.msg || '上传失败')); };
      xhr.onerror = () => { clearTimeout(stallT); reject(new Error('上传失败，请检查网络')); };
      xhr.onabort = () => { clearTimeout(stallT); const e = new Error(timedOut ? '上传超时，网络停滞，可点重试' : '上传已取消'); e.timeout = timedOut; reject(e); };
      xhr.send(fd);
    });
  }
  window.pubPublish35 = async function () {
    if (PUB.publishing || !PUB.items.length) return;
    PUB.publishing = true; pubRender35();
    try {
      for (const it of PUB.items) {
        if (it.status === 'done' && it.url) continue;
        it.status = 'uploading'; it.progress = 0; pubRender35();
        try {
          const d = await pubUpload35(it, it.file, it.kind === 'video' ? 'video' : 'image');
          it.url = d.url;
          if (it.kind === 'live' && it.liveFile) { const d2 = await pubUpload35(it, it.liveFile, 'video'); it.liveUrl = d2.url; }
          if (it.kind === 'video' && d.transcode === 'queued') { it.status = 'transcoding'; pubRender35(); await new Promise(r => setTimeout(r, 600)); }
          it.status = 'done'; pubRender35();
        } catch (e) { it.status = 'error'; pubRender35(); toast('有素材上传失败，可在素材条上点重试'); PUB.publishing = false; pubRender35(); return; }
      }
      let cover = '';
      if (PUB.coverBlob) { const cd = await pubUpload35({ progress: 0 }, new File([PUB.coverBlob], 'cover.jpg', { type: 'image/jpeg' }), 'image'); cover = cd.url; }
      const images = [], videos = [];
      let liveVideo = '', extraVideos = 0;
      for (const it of PUB.items) {
        if (it.kind === 'image') images.push(it.url);
        else if (it.kind === 'video') { if (!videos.length) videos.push(it.url); else extraVideos++; }
        else if (it.kind === 'live') { images.push(it.url); liveVideo = it.liveUrl || liveVideo; if (PUB.coverItemId === it.id) cover = it.url; }
        if (PUB.coverItemId === it.id && it.kind === 'image') cover = it.url;
      }
      if (extraVideos) toast('提示：一个作品只能包含 1 个视频，其余 ' + extraVideos + ' 个视频未包含（可分开发布）');
      const caption = (document.getElementById('pubCaption35') || {}).value || '';
      const tags = [...new Set((caption.match(/#([^\s#]{1,16})/g) || []).map(t => t.slice(1)))].slice(0, 6);
      const r = await A('/api/moments', { method: 'POST', body: {
        channel: 'kuaishuai', content: caption, tags, images, videos, liveVideo,
        cover, labels: PUB.labels, filter: PUB.filter === 'none' ? '' : PUB.filter, visibility: PUB.visibility,
      } });
      if (!r || !r.id) throw new Error((r && r.msg) || '发布失败');
      toast('发布成功');
      try { localStorage.removeItem('xc_pub_draft35'); } catch {}
      PUB.items = []; PUB.labels = []; PUB.coverBlob = null; PUB.coverItemId = 0;
      closePublisher35();
      if (window.loadKqFeed) loadKqFeed('recommend');
    } catch (e) { toast(e.message || '发布失败'); }
    PUB.publishing = false;
    const go = document.getElementById('pubGo35'); if (go) go.disabled = !PUB.items.length;
  };
})();
