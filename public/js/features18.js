/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 新功能 +10（第二批）前端入口 */
(function () {
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('👀 动态访客', openMomentViewersF18);
    add('🛡 安全分', openSecScoreF18);
    add('🩹 补签卡', makeupCheckinF18);
    add('⭐ 我的收藏', openMsgFavsF18);
  };
  window.openMomentViewersF18 = async () => {
    const rows = await api('/api/f18/moments/my-viewers').catch(() => []);
    openModal('<h3>谁看过我的动态</h3>' + ((rows && rows.length) ? rows.map(r => `<div class="board-item"><img class="avatar-sm" src="${avatarUrl(r)}"> ${esc(r.username)}<span class="b-meta"> 看了动态 #${r.moment_id} · ${fmtTime(r.created_at)}</span></div>`).join('') : '<p class="b-meta">还没有访客，去发条动态吧</p>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.openSecScoreF18 = async () => {
    const d = await api('/api/f18/security-score').catch(() => null);
    if (!d) return;
    openModal(`<h3>🛡 账号安全分</h3><div style="text-align:center; font-size:44px; font-weight:800; color:${d.score >= 80 ? '#1a9e54' : d.score >= 60 ? '#e6a23c' : '#e5484d'};">${d.score}</div>
      ${(d.tips || []).map(t => `<div class="board-item">💡 ${esc(t)}</div>`).join('') || '<p class="b-meta">满分状态，继续保持！</p>'}<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.makeupCheckinF18 = async () => {
    if (!await uiConfirm('花 30 成长值补签昨天？')) return;
    const r = await api('/api/f18/checkin/makeup', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('🩹 补签成功：' + r.day);
  };
  window.openMsgFavsF18 = async () => {
    const rows = await api('/api/f18/msg-favs').catch(() => []);
    openModal('<h3>我收藏的消息</h3>' + ((rows && rows.length) ? rows.map(r => `<div class="board-item">${esc(r.content || '[' + r.type + ']')}<span class="b-meta"> ${fmtTime(r.created_at)}</span></div>`).join('') : '<p class="b-meta">还没有收藏。在聊天里长按消息可以收藏（接口已就绪）</p>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  /* 动态浏览自动上报（发现页渲染后给每张卡片打点） */
  const viewQueue = new Set(); let viewTimer = 0;
  const flushViews = () => { viewTimer = 0; const ids = [...viewQueue].slice(0, 50); ids.forEach(id => viewQueue.delete(id)); if (ids.length && me) api('/api/f18/moments/views', { method: 'POST', body: { ids } }).catch(() => {}); if (viewQueue.size) viewTimer = setTimeout(flushViews, 800); };
  setInterval(() => {
    document.querySelectorAll('[data-moment-id]:not([data-viewed])').forEach(el => {
      el.dataset.viewed = '1';
      const mid = Number(el.dataset.momentId);
      if (mid && me) viewQueue.add(mid);
    });
    if (viewQueue.size && !viewTimer) viewTimer = setTimeout(flushViews, 800);
  }, 2500);
})();
