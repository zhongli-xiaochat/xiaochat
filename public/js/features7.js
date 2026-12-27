/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 礼物特效引擎（Canvas 粒子，非贴图）+ 续火花展示 + 关系绑定 + 贷款新规 + 先享后付 */
(function () {
  const F7 = '/api/f7';
  async function f7(path, opts) { try { return await api(F7 + path, opts); } catch (e) { toast(uiErrText38(e)); return null; } }
  const Y = c => '¥' + (c / 100).toFixed(2);
  /* ================= 全屏特效引擎 ================= */
  const EMOJI = { hearts: ['❤️', '💖', '💗'], petals: ['🌸', '💮', '🌺'], stars: ['⭐', '✨', '🌟'], bubbles: ['🫧', '💜', '🩷'], lanterns: ['🏮', '🧧', '🎐'], confetti: [], fireworks: [], halo: ['✨', '💫', '⭐'] };
  function playFx(p) {
    const old = document.getElementById('fxLayer'); if (old) old.remove();
    const layer = document.createElement('div');
    layer.id = 'fxLayer';
    layer.innerHTML = `<canvas id="fxCanvas"></canvas>
      <div class="fx-card"><div class="fx-name">${esc(p.name || '特效')}</div><div class="fx-bless">${esc(p.blessing || '')}</div>
      <div class="fx-from">${p.from_name ? '来自 ' + esc(p.from_name) + ' 的心意' : ''}</div></div>
      <button class="fx-close" onclick="document.getElementById('fxLayer').remove()">✕</button>`;
    document.body.appendChild(layer);
    const cv = layer.querySelector('#fxCanvas'), ctx = cv.getContext('2d');
    cv.width = innerWidth; cv.height = innerHeight;
    const W = cv.width, H = cv.height, parts = [];
    const anim = p.anim || 'hearts';
    const emojis = EMOJI[anim] || EMOJI.hearts;
    const COLORS = ['#ff5e8a', '#ffb84d', '#7ee2a8', '#6fc3ff', '#c39bff', '#ff8fb2', '#ffd93d'];
    function spawn(n, kind) {
      for (let i = 0; i < n; i++) {
        if (kind === 'emoji') parts.push({ k: 'e', t: emojis[i % emojis.length], x: Math.random() * W, y: H + 30 + Math.random() * 80, vy: -(1.2 + Math.random() * 2.2), vx: (Math.random() - 0.5) * 0.8, s: 18 + Math.random() * 22, ph: Math.random() * 6.28, life: 1 });
        if (kind === 'spark') { const a = Math.random() * 6.28, sp = 2 + Math.random() * 5; parts.push({ k: 's', x: W / 2 + (Math.random() - 0.5) * W * 0.5, y: H * 0.32, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1, c: COLORS[i % COLORS.length], life: 1, dec: 0.008 + Math.random() * 0.01 }); }
        if (kind === 'confetti') parts.push({ k: 'c', x: Math.random() * W, y: -20 - Math.random() * 100, vy: 2 + Math.random() * 3, vx: (Math.random() - 0.5) * 1.5, w: 6 + Math.random() * 7, h: 4 + Math.random() * 5, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.2, c: COLORS[i % COLORS.length], life: 1 });
        if (kind === 'fall') parts.push({ k: 'e', t: emojis[i % emojis.length], x: Math.random() * W, y: -30 - Math.random() * 120, vy: 0.8 + Math.random() * 1.4, vx: (Math.random() - 0.5) * 0.7, s: 16 + Math.random() * 20, ph: Math.random() * 6.28, life: 1 });
      }
    }
    if (anim === 'fireworks') { spawn(90, 'spark'); setTimeout(() => spawn(90, 'spark'), 500); setTimeout(() => spawn(90, 'spark'), 1000); }
    else if (anim === 'confetti') spawn(130, 'confetti');
    else if (anim === 'petals' || anim === 'lanterns') spawn(46, 'fall');
    else if (anim === 'stars' || anim === 'halo') { spawn(40, 'emoji'); spawn(60, 'spark'); }
    else spawn(42, 'emoji');
    const t0 = performance.now();
    (function frame(t) {
      if (!document.body.contains(layer)) return;
      ctx.clearRect(0, 0, W, H);
      parts.forEach(pt => {
        if (pt.k === 'e') { pt.y += pt.vy; pt.x += pt.vx + Math.sin(t / 500 + pt.ph) * 0.6; ctx.font = pt.s + 'px serif'; ctx.fillText(pt.t, pt.x, pt.y); }
        else if (pt.k === 's') { pt.x += pt.vx; pt.y += pt.vy; pt.vy += 0.05; pt.life -= pt.dec; ctx.globalAlpha = Math.max(0, pt.life); ctx.fillStyle = pt.c; ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.6, 0, 6.29); ctx.fill(); ctx.globalAlpha = 1; }
        else { pt.y += pt.vy; pt.x += pt.vx; pt.rot += pt.vr; ctx.save(); ctx.translate(pt.x, pt.y); ctx.rotate(pt.rot); ctx.fillStyle = pt.c; ctx.fillRect(-pt.w / 2, -pt.h / 2, pt.w, pt.h); ctx.restore(); }
      });
      if (t - t0 < 5200) requestAnimationFrame(frame);
      else { layer.classList.add('fx-out'); setTimeout(() => layer.remove(), 600); }
    })(t0);
    layer.addEventListener('click', e => { if (e.target === layer || e.target === cv) layer.remove(); });
  }
  window.playFxF7 = playFx;
  const _cs = connectSocket;
  connectSocket = function () {
    _cs();
    if (socket && !socket._f7) {
      socket._f7 = true;
      /* (37·O) 礼物特效不再自动全屏播放：进会话/在线时收到特效只轻提示，
         全屏效果保留在消息卡片的「再看一次特效」按钮上手动点播（防「打开聊天突然冒烟花」）。 */
      socket.on('giftfx:play', p => { if (!p.self_echo) toast('🎁 收到一个礼物特效，点消息卡片上的按钮可观看'); });
      socket.on('spark:reward', d => toast(d.text));
      socket.on('spark:update', d => { if (currentChat.kind === 'private' && currentChat.id === d.peer) refreshSparkBadge(); });
    }
  };
  /* giftfx 消息卡片 */
  const _rm = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm(m);
    if (m.type === 'giftfx') {
      try {
        const p = JSON.parse(m.content);
        const b = row.querySelector('.bubble');
        if (b) { b.classList.add('giftfx-card'); b.innerHTML = `🎁 <b>${esc(p.name)}</b><br><span style="font-size:12px;">${esc(p.blessing)}</span><br><button class="ghost small" data-xcjson="${esc(JSON.stringify(p))}" onclick="playFxF7(JSON.parse(this.dataset.xcjson))">▶ 再看一次特效</button>`; }
      } catch {}
    }
    return row;
  };
  /* ================= 礼物特效面板 ================= */
  const SCENE_NAME = { friend: '送朋友', lover: '送爱人', couple: '送情侣', bestie: '送闺蜜', bro: '送兄弟', classmate: '送同学', parents: '送父母', self: '自己用' };
  let fxCache111 = null; // (v1.11·I) 特效列表缓存：赠送点击即弹键盘，不再重拉列表等网络
  window.openGiftFx = async (toId, toName) => {
    const d = await f7('/gift-effects'); if (!d) return;
    fxCache111 = d;
    const groups = {};
    d.effects.forEach(e => { (groups[e.scene] = groups[e.scene] || []).push(e); });
    openModal(`<h3>🎁 礼物特效${toName ? ' · 送给 ' + esc(toName) : ''}</h3>
      ${d.svip_free ? '<div class="vip-note">👑 你是 SVIP，全部特效免费使用</div>' : ''}
      ${Object.keys(groups).map(sc => `<div class="fx-scene">${SCENE_NAME[sc] || sc}</div><div class="fx-grid">${groups[sc].map(e => `
        <div class="fx-item"><div class="fx-item-name">${esc(e.name)}</div><div class="fx-item-bless">${esc(e.blessing)}</div>
        <button class="primary small" onclick="sendFxF7(${e.id}, ${toId || 0}, this)">${d.svip_free ? '免费赠送' : Y(e.final_cents) + ' 赠送'}</button></div>`).join('')}</div>`).join('')}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.sendFxF7 = async (fxId, toId, anchorEl) => {
    /* (v1.11·I) 缓存命中即弹键盘、列表后台刷新；未命中才等网络且带 anchor 防迟到弹窗。价格以服务端扣款为准。 */
    let fx = fxCache111 && (fxCache111.effects || []).find(e => e.id === fxId);
    f7('/gift-effects').then(d => { if (d) fxCache111 = d; }).catch(() => {});
    if (!fx) { const d = await f7('/gift-effects'); fx = d && (d.effects || []).find(e => e.id === fxId); }
    let pw = '';
    if (fx && fx.final_cents > 0) { pw = await pinPadAsk({ title: '赠送特效', sub: '确认赠送 · ' + Y(fx.final_cents), anchor: anchorEl || null }); if (pw === null) return; }
    const r = await f7('/gift-effects/send', { method: 'POST', body: { effectId: fxId, toId: toId || undefined, pay_password: pw } });
    if (r && r.played) { closeModal(); playFx(r.played); toast('🎁 特效已送出'); }
  };
  /* ================= 续火花徽章 + 关系 ================= */
  async function refreshSparkBadge() {
    const el = document.getElementById('sparkBadge'); if (!el || currentChat.kind !== 'private') return;
    const d = await f7('/spark/' + currentChat.id); if (!d) return;
    const days = d.spark.days || 0;
    el.innerHTML = `<span class="flame ${days > 0 ? 'on' : ''}">🔥</span><span>${days} 天</span>${d.relationship ? `<span class="rel-tag">${esc(d.relationship)}</span>` : ''}`;
    el.title = days > 0 ? `已连续聊天 ${days} 天，每天双方都发消息就能续上；满 10 天双方各得 1 天 VIP` : '今天双方都发条消息，点亮火花';
  }
  window.refreshSparkBadge = refreshSparkBadge;
  const _oc = openChat;
  openChat = async function (kind, id, name) {
    await _oc(kind, id, name);
    /* (38·S) 聊天页头部不再展示「火花 X 天」胶囊：天数展示下沉到资料页/主页浮层
       （showProfile 资料卡已有火花行，本轮再补相识天数）。数据与里程碑逻辑不动。
       存量 sparkBadge 节点一并移除，防旧版本残留。 */
    const oldBadge = $('sparkBadge'); if (oldBadge) oldBadge.remove();
    /* 聊天工具行加礼物特效 */
    const bar = document.querySelector('.composer-tools');
    if (bar && !$('btnGiftFx')) {
      const b = document.createElement('button'); b.id = 'btnGiftFx'; b.className = 'ghost small'; b.textContent = '特效';
      b.onclick = () => openGiftFx(kind === 'private' ? id : 0, name);
      bar.appendChild(b);
    }
  };
  /* 资料卡：绑定关系 */
  const _sp = showProfile;
  showProfile = async function (uid) {
    await _sp(uid);
    const card = $('profileCard'); if (!card || uid === me.id || card.querySelector('.rel-btn')) return;
    const d = await f7('/spark/' + uid);
    const b = document.createElement('button'); b.className = 'ghost small rel-btn';
    // (38·AE1) 互相关系须对方确认：按钮按状态显示；单边类型仍即时生效
    const pend = d && d.pending;
    b.textContent = d && d.relationship ? '💞 关系：' + d.relationship + '（点击修改）'
      : pend && pend.from_me ? '💞 等待对方确认「' + pend.type + '」…（点击取消）'
      : pend ? '💞 对方想与你绑定为「' + pend.type + '」（点击查看）' : '💞 绑定关系';
    b.onclick = async () => {
      if (pend && !pend.from_me) { toast('对方发来的关系邀请在你们的聊天里，点同意即可绑定'); closeModal(); openChat('private', uid); return; }
      if (pend && pend.from_me) { if (!await uiConfirm('撤回这张关系邀请？对方将不再看到它。', { okText: '撤回' })) return; await f7('/relationship/' + uid, { method: 'DELETE' }); toast('已撤回邀请'); showProfile(uid); return; }
      const types = (d && d.types) || ['情侣', '爱人', '闺蜜', '兄弟', '姐妹', '同学', '父母', '亲子', '男同', '女同', '朋友'];
      const mutual = new Set(d && d.mutual_types || ['情侣', '爱人', '闺蜜', '兄弟', '姐妹', '男同', '女同']);
      const t = await uiPick({ title: '选择关系', def: d.relationship || '朋友', options: [
        ...types.map(x => ({ value: x, label: x, sub: mutual.has(x) ? '互相关系，需对方确认' : '单边关系，立即生效' })),
        { value: '无', label: '解除绑定', sub: '不再与对方绑定关系', danger: true }] });
      if (t === null) return;
      if (t === '无') { if (!await uiConfirm('确定解除与对方的关系绑定？对方会收到通知。', { danger: true, okText: '解绑' })) return; await f7('/relationship/' + uid, { method: 'DELETE' }); toast('已解绑'); }
      else {
        const r = await f7('/relationship', { method: 'POST', body: { peerId: uid, type: t } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) toast(r.pending ? '💞 邀请已发出，等对方确认后正式生效' : '💞 已绑定：' + t);
      }
      showProfile(uid);
    };
    card.appendChild(b);
    if (d && d.spark) {
      const s = document.createElement('div'); s.className = 'p-line';
      s.textContent = `🔥 续火花 ${d.spark.days} 天${d.spark.days >= 10 ? '（已领过里程碑奖励）' : '，满 10 天双方各得 1 天 VIP'}`;
      card.appendChild(s);
    }
    /* (38·S) 相识天数在资料卡展示（聊天页已移除） */
    try {
      const fd = await api('/api/f8/frienday/' + uid).catch(() => null);
      if (fd && fd.days) {
        const s2 = document.createElement('div'); s2.className = 'p-line';
        s2.textContent = `💞 相识 ${fd.days} 天`;
        card.appendChild(s2);
      }
    } catch {}
  };
  /* ================= 贷款页升级（邀请码/利率/期限） ================= */
  /* 贷款额度码改走统一「兑换邀请码」页（与会员码/余额码同一个输入框、同一套反馈），不再用单独输入框 */
  window.redeemLoanCodeF7 = () => { closeModal(); switchNav('redeem'); };
  /* 钱包订单（先享后付） */
  window.openOrdersF7 = async () => {
    const list = await api('/api/shop/orders').catch(() => []);
    openModal(`<h3>🧾 先享后付订单</h3>
      ${(list || []).map(o => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;"><span>${esc(o.item_name)}<div class="b-meta">${o.status === 'pending' ? '⏰ 待付款，剩余 ' + Math.max(0, Math.ceil((o.due_at - Date.now()) / 1000)) + ' 秒' : o.status === 'paid' ? '✅ 已付款' : '⛔ 已逾期收回'}</div></span>
      ${o.status === 'pending' ? `<button class="primary small" onclick="payOrderF7(${o.id}, ${o.price_cents})">付款 ${Y(o.price_cents)}</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无订单</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.payOrderF7 = async (id, cents) => {
    const pw = await pinPadAsk({ title: '订单付款', sub: '先享后付 · ' + Y(cents) }); if (pw === null) return;
    const r = await api('/api/shop/orders/' + id + '/pay', { method: 'POST', body: { payPassword: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('✅ 已付款'); openOrdersF7(); }
  };
  /* 商城卡片加「先享后付」按钮：拦截渲染后的商城列表 */
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('[data-buynow]');
    if (!btn) return;
  });
  window.buyLaterF7 = async (itemId, name, cents) => {
    if (!await uiConfirm(`先享后付「${name}」？物品立即到账，必须在 10 分钟内付款 ${Y(cents)}，超时自动收回并扣信誉分`)) return;
    const pw = await pinPadAsk({ title: '先享后付确认', sub: '输入支付密码确认' }); if (pw === null) return;
    const r = await api('/api/shop/buy-later', { method: 'POST', body: { itemId, payPassword: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🎉 已到账！请在 10 分钟内到「钱包/工具箱 → 先享后付订单」付款'); }
  };
})();
