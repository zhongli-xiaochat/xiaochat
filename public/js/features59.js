/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (37) features59：N 统一分享弹窗（双分支+收款标签） + R 二维码系统前端（扫码器/好友码/收款码/入口接线）
   N：转发走既有链（消息=socket 转发同 forwardMsg 载荷；视频动态=/api/r35/share-video + /api/f28/share-to-group；
      普通动态=/api/share-moment），不新造协议；邀请标签=个人名片+服务端签名二维码（R）。
   R：码一律后端生成+签名（xiaochat:// 协议），图片为服务端渲染的 SVG；扫码先 POST /api/qrcode/scan-verify
      校验再分流；扫码器复用 (37·M) 相机变焦逻辑（默认 1x，能力优先、无能力数字变焦明示）。 */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const apiJ = async (url, opts) => { const r = await api(url, opts); return r; };

  const css = document.createElement('style');
  css.textContent = `
  .sh37-tabs { display:flex; gap:6px; background:var(--surface2, #f2f2f7); border-radius:12px; padding:4px; margin-bottom:12px; }
  .sh37-tab { flex:1; border:none; background:none; font-size:14px; font-weight:600; color:var(--muted); padding:8px 0; border-radius:9px; cursor:pointer; }
  .sh37-tab.on { background:var(--panel, #fff); color:var(--text); box-shadow:0 1px 5px rgba(20,20,50,.10); }
  .sh37-search { width:100%; margin-bottom:8px; }
  .sh37-list { max-height:300px; overflow-y:auto; }
  .sh37-row { display:flex; align-items:center; gap:10px; width:100%; text-align:left; border:none; background:none; padding:9px 6px; border-radius:12px; cursor:pointer; font-size:14.5px; color:var(--text); }
  .sh37-row:hover { background:var(--surface2, #f5f5fa); }
  .sh37-row img { width:38px; height:38px; border-radius:50%; object-fit:cover; flex:none; background:#e8e8ef; }
  .sh37-row .gav { width:38px; height:38px; border-radius:12px; background:#e8f2fd; color:#0071e3; display:flex; align-items:center; justify-content:center; font-weight:700; flex:none; }
  .sh37-check { margin-left:auto; width:22px; height:22px; border-radius:50%; border:1.6px solid var(--border2, #c9ccd6); flex:none; display:flex; align-items:center; justify-content:center; color:#fff; font-size:13px; }
  .sh37-row.sel .sh37-check { background:#0071e3; border-color:#0071e3; }
  .sh37-send { width:100%; margin-top:12px; }
  .sh37-send:disabled { opacity:.45; }
  .qr37-box { text-align:center; padding:6px 2px 2px; }
  .qr37-img { width:212px; height:212px; margin:10px auto; border-radius:14px; overflow:hidden; border:1px solid var(--border, #e6e8ee); background:#fff; }
  .qr37-img svg { width:100%; height:100%; display:block; }
  .qr37-meta { color:var(--muted); font-size:12.5px; }
  .qr37-actions { display:flex; gap:8px; justify-content:center; margin-top:12px; flex-wrap:wrap; }
  /* (v1.16.1) 扫码页重做：石墨黑深灰 + SVG 线条图标 + 取景框扫描线动画，
     与全站石墨主题统一；视频 contain 全视野（cover 裁边=默认放大观感的根源之一）。 */
  .scan37-wrap { position:fixed; inset:0; z-index:1500; background:#14161c; display:flex; flex-direction:column; color:#f2f3f5;
    font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; animation:scan37in .22s ease; }
  @keyframes scan37in { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:none; } }
  .scan37-top { display:flex; align-items:center; gap:6px; padding:calc(8px + env(safe-area-inset-top)) 12px 8px; background:#1b1e26; border-bottom:1px solid rgba(255,255,255,.07); z-index:3; }
  .scan37-top .scan37-title { flex:1; text-align:center; font-size:16.5px; font-weight:650; letter-spacing:.02em; }
  .scan37-top button { width:40px; height:40px; border:none; border-radius:12px; background:rgba(255,255,255,.07); color:#f2f3f5;
    display:flex; align-items:center; justify-content:center; cursor:pointer; flex:none; }
  .scan37-top button:active { background:rgba(255,255,255,.16); }
  .scan37-top .scan37-top-spacer { width:40px; flex:none; }
  .scan37-view { position:relative; flex:1; min-height:0; overflow:hidden; background:#0b0c10; }
  .scan37-video { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; background:#0b0c10; }
  .scan37-video::-webkit-media-controls,.scan37-video::-webkit-media-controls-start-playback-button{display:none !important;-webkit-appearance:none;}
  .scan37-shade { position:absolute; inset:0; pointer-events:none;
    background:radial-gradient(ellipse 78% 52% at 50% 43%, transparent 58%, rgba(8,9,13,.55) 100%); }
  .scan37-frame { position:absolute; left:50%; top:43%; width:min(66vw, 300px); aspect-ratio:1; transform:translate(-50%,-50%);
    border-radius:20px; box-shadow:0 0 0 1px rgba(255,255,255,.14), 0 0 0 9999px rgba(8,9,13,.42); }
  .scan37-frame i { position:absolute; width:30px; height:30px; border:0 solid #fff; filter:drop-shadow(0 1px 4px rgba(0,0,0,.5)); }
  .scan37-frame i:nth-child(1){ left:-2px; top:-2px; border-left-width:3.5px; border-top-width:3.5px; border-top-left-radius:18px; }
  .scan37-frame i:nth-child(2){ right:-2px; top:-2px; border-right-width:3.5px; border-top-width:3.5px; border-top-right-radius:18px; }
  .scan37-frame i:nth-child(3){ left:-2px; bottom:-2px; border-left-width:3.5px; border-bottom-width:3.5px; border-bottom-left-radius:18px; }
  .scan37-frame i:nth-child(4){ right:-2px; bottom:-2px; border-right-width:3.5px; border-bottom-width:3.5px; border-bottom-right-radius:18px; }
  .scan37-line { position:absolute; left:7%; right:7%; top:6%; height:2px; border-radius:2px;
    background:linear-gradient(90deg, transparent, rgba(255,255,255,.95) 22%, #fff 50%, rgba(255,255,255,.95) 78%, transparent);
    box-shadow:0 0 14px 3px rgba(255,255,255,.45), 0 10px 22px 6px rgba(255,255,255,.13);
    animation:scan37sweep 2.4s ease-in-out infinite alternate; }
  @keyframes scan37sweep { from { top:6%; } to { top:calc(94% - 2px); } }
  @media (prefers-reduced-motion: reduce) { .scan37-line { animation:none; top:50%; } .scan37-wrap { animation:none; } }
  .scan37-hint { position:absolute; left:0; right:0; top:calc(43% + min(33vw, 150px) + 20px); text-align:center;
    color:rgba(242,243,245,.92); font-size:13.5px; letter-spacing:.02em; text-shadow:0 1px 8px rgba(0,0,0,.6); padding:0 24px; }
  .scan37-hint small { display:block; margin-top:5px; color:rgba(242,243,245,.55); font-size:12px; }
  .scan37-zoom { display:flex; gap:8px; justify-content:center; align-items:center; padding:12px 14px 2px; background:#1b1e26; }
  .scan37-zoom .cam32-zbtn { border:1px solid rgba(255,255,255,.18); background:rgba(255,255,255,.06); color:rgba(242,243,245,.85);
    font-size:13px; font-weight:600; border-radius:999px; padding:6px 15px; cursor:pointer; font-variant-numeric:tabular-nums; }
  .scan37-zoom .cam32-zbtn.on { background:#f2f3f5; color:#1b1e26; border-color:#f2f3f5; }
  .scan37-zoom .cam32-zmode { color:rgba(242,243,245,.5); font-size:11.5px; min-width:52px; }
  .scan37-bar { display:flex; align-items:flex-start; justify-content:space-around; padding:12px 18px calc(16px + env(safe-area-inset-bottom)); background:#1b1e26; }
  .scan37-bar button { border:none; background:none; color:#f2f3f5; font-size:12.5px; cursor:pointer; min-width:72px;
    display:flex; flex-direction:column; align-items:center; gap:6px; padding:2px 0; }
  .scan37-bar button .scan37-ic { width:50px; height:50px; border-radius:16px; background:#262a35; border:1px solid rgba(255,255,255,.08);
    display:flex; align-items:center; justify-content:center; color:#f2f3f5; }
  .scan37-bar button:active .scan37-ic { background:#313644; }
  .scan37-bar button.on .scan37-ic { background:#f2f3f5; color:#1b1e26; }
  .scan37-bar button.off { opacity:.42; }
  .prof35-more37 { position:absolute; right:12px; top:calc(10px + env(safe-area-inset-top, 0px)); z-index:5; border:none; border-radius:999px; padding:7px 13px; background:rgba(255,255,255,.82); color:#111; font-size:13px; font-weight:600; backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px); cursor:pointer; }`;
  document.head.appendChild(css);

  /* ================= N：统一分享弹窗 ================= */
  window.openShareSheet37 = function (payload) {
    payload = payload || {};
    const picked = new Map(); // key 'f<uid>' | 'g<gid>' -> {kind,id,name}
    openModal(`<h3>分享</h3>
      <div class="sh37-tabs">
        <button type="button" class="sh37-tab on" data-shtab="forward">转发给好友</button>
        <button type="button" class="sh37-tab" data-shtab="invite">邀请加好友</button>
        <button type="button" class="sh37-tab" data-shtab="receive">收款码</button>
      </div>
      <div data-shpane="forward">
        <input class="sh37-search" data-shsearch placeholder="搜索好友 / 群聊">
        <div class="sh37-list" data-shlist><p class="muted">加载中…</p></div>
        <button type="button" class="primary sh37-send" data-shsend disabled>发送</button>
      </div>
      <div data-shpane="invite" style="display:none;"><div data-shqr><p class="muted">加载中…</p></div></div>
      <div data-shpane="receive" style="display:none;"><div data-shrecv><p class="muted">加载中…</p></div></div>`);
    const box = document.querySelector('.modal-box') || document.body;
    const listEl = box.querySelector('[data-shlist]');
    const sendBtn = box.querySelector('[data-shsend]');
    const syncSend = () => { sendBtn.disabled = !picked.size; sendBtn.textContent = picked.size ? `发送给 ${picked.size} 个会话` : '发送'; };
    const renderList = (friends, groups, blockedIds, q) => {
      const kw = (q || '').toLowerCase();
      const fHtml = friends.filter(f => { const fid = Number(f.friend_id || f.id); return fid && !blockedIds.has(fid) && (!kw || String(f.remark || f.username || '').toLowerCase().includes(kw)); })
        .map(f => { const fid = Number(f.friend_id || f.id); return `<button type="button" class="sh37-row ${picked.has('f' + fid) ? 'sel' : ''}" data-pick="f${fid}"><img src="${esc(f.avatar || '')}" alt=""><span>${esc(f.remark || f.username || ('#' + fid))}</span><span class="sh37-check">${picked.has('f' + fid) ? '✓' : ''}</span></button>`; }).join('');
      const gHtml = groups.filter(g => !kw || String(g.name || '').toLowerCase().includes(kw))
        .map(g => `<button type="button" class="sh37-row ${picked.has('g' + g.id) ? 'sel' : ''}" data-pick="g${g.id}"><span class="gav">${esc(String(g.name || '群').slice(0, 1))}</span><span>${esc(g.name || '群聊')}</span><span class="sh37-check">${picked.has('g' + g.id) ? '✓' : ''}</span></button>`).join('');
      listEl.innerHTML = (fHtml || gHtml) ? fHtml + gHtml : '<p class="muted">没有可转发的对象（好友/群聊为空，或已被搜索过滤）</p>';
      listEl.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
        const key = b.dataset.pick, id = Number(key.slice(1));
        if (picked.has(key)) picked.delete(key);
        else picked.set(key, { kind: key[0] === 'f' ? 'friend' : 'group', id });
        renderList(friends, groups, blockedIds, box.querySelector('[data-shsearch]').value);
        syncSend();
      });
    };
    (async () => {
      try {
        const [fl, bl] = await Promise.all([apiJ('/api/friends/list').catch(() => null), apiJ('/api/friends/blocked').catch(() => null)]);
        const friends = (fl && fl.friends) || [];
        const blockedIds = new Set((((bl && bl.blocked) || bl || [])).map(x => Number(x.blocked_id || x.id)));
        const groups = (typeof myGroups !== 'undefined' && Array.isArray(myGroups) && myGroups.length) ? myGroups
          : (typeof conversations !== 'undefined' ? conversations.filter(c => c.kind === 'group').map(c => ({ id: c.id, name: c.name })) : []);
        renderList(friends, groups, blockedIds, '');
        box.querySelector('[data-shsearch]').addEventListener('input', e => renderList(friends, groups, blockedIds, e.target.value));
      } catch { listEl.innerHTML = '<p class="muted">列表加载失败，请重试</p>'; }
    })();
    sendBtn.onclick = async () => {
      const targets = [...picked.values()];
      if (!targets.length) return;
      sendBtn.disabled = true; sendBtn.textContent = '发送中…';
      let okCount = 0;
      for (const t of targets) {
        try { if (await shareOne37(payload, t)) okCount++; } catch {}
      }
      if (okCount) { toast(`已转发给 ${okCount} 个会话`); closeModal(); }
      else { toast('转发失败，请重试'); sendBtn.disabled = false; syncSend(); }
    };
    box.querySelectorAll('[data-shtab]').forEach(tab => tab.onclick = () => {
      box.querySelectorAll('[data-shtab]').forEach(x => x.classList.toggle('on', x === tab));
      box.querySelectorAll('[data-shpane]').forEach(p => p.style.display = p.dataset.shpane === tab.dataset.shtab ? '' : 'none');
      if (tab.dataset.shtab === 'invite') loadShareQr37(box.querySelector('[data-shqr]'), 'friend');
      if (tab.dataset.shtab === 'receive') loadShareQr37(box.querySelector('[data-shrecv]'), 'receive');
    });
  };
  async function shareOne37(payload, t) {
    if (payload.kind === 'video') {
      if (t.kind === 'friend') { await apiJ('/api/r35/share-video', { method: 'POST', body: { momentId: payload.momentId, toId: t.id } }); return true; }
      await apiJ('/api/f28/share-to-group', { method: 'POST', body: { moment_id: payload.momentId, group_id: t.id } }); return true;
    }
    if (payload.kind === 'moment') {
      if (t.kind !== 'friend') return false; // 动态转发到群无既有通道，不假装
      await apiJ('/api/share-moment', { method: 'POST', body: { momentId: payload.momentId, to: t.id } }); return true;
    }
    // 聊天消息转发：与 forwardMsg 完全一致的 socket 载荷
    const m = payload.msg || {};
    const body = { type: m.type, content: m.content, fileName: m.file_name || undefined, fileSize: m.file_size || undefined };
    return await new Promise(resolve => {
      if (typeof socket === 'undefined' || !socket) return resolve(false);
      const ev = t.kind === 'friend' ? 'private:send' : 'group:send';
      const arg = t.kind === 'friend' ? { to: t.id, ...body } : { groupId: t.id, ...body };
      let done = false;
      const to = setTimeout(() => { if (!done) { done = true; resolve(false); } }, 6000);
      socket.emit(ev, arg, r => { if (!done) { done = true; clearTimeout(to); resolve(!!(r && r.ok)); } });
    });
  }
  async function loadShareQr37(el, which) {
    if (!el || el.dataset.loaded) return;
    el.dataset.loaded = '1';
    try {
      if (which === 'friend') {
        const d = await apiJ('/api/qrcode/friend');
        const me37 = (typeof me !== 'undefined' && me) || {};
        el.innerHTML = `<div class="qr37-box">
          <img src="${esc(me37.avatar || '')}" alt="" style="width:54px;height:54px;border-radius:50%;object-fit:cover;background:#e8e8ef;">
          <div style="font-weight:700;font-size:16px;margin-top:6px;">${esc(me37.username || '')}</div>
          <div class="qr37-meta">小聊号 ${esc(me37.custom_id || me37.id || '')}</div>
          <div class="qr37-img">${d.svg || ''}</div>
          <div class="qr37-meta">${d.add_allowed === false ? '你已关闭「允许通过二维码添加」，对方扫码会被提示无法添加' : (d.expire_at ? '有效期至 ' + new Date(d.expire_at).toLocaleString('zh-CN') : '长期有效')}</div>
          <div class="qr37-actions">
            <button type="button" class="primary" data-copy-link>复制邀请链接</button>
            <button type="button" data-copy-id>复制小聊号</button>
            <button type="button" data-refresh-qr>刷新二维码</button>
          </div></div>`;
        el.querySelector('[data-copy-link]').onclick = () => copyText37(location.origin + ' · 加我小聊好友，我的小聊号：' + (me37.custom_id || me37.id || ''), '邀请信息已复制（链接+小聊号）');
        el.querySelector('[data-copy-id]').onclick = () => copyText37(String(me37.custom_id || me37.id || ''), '小聊号已复制');
        el.querySelector('[data-refresh-qr]').onclick = async () => { delete el.dataset.loaded; el.innerHTML = '<p class="muted">刷新中…</p>'; const r = await apiJ('/api/qrcode/refresh', { method: 'POST', body: { type: 'addfriend' } }).catch(e => ({ msg: e.message })); if (r && r.svg) { el.dataset.loaded = ''; loadShareQr37(el, 'friend'); toast('已刷新，旧码立即作废'); } else toast((r && r.msg) || '刷新失败'); };
      } else {
        const d = await apiJ('/api/qrcode/receivepay');
        el.innerHTML = `<div class="qr37-box">
          <div style="font-weight:700;font-size:16px;">我的收款码</div>
          <div class="qr37-img">${d.svg || ''}</div>
          <div class="qr37-meta">自由金额 · 有效期至 ${d.expire_at ? new Date(d.expire_at).toLocaleString('zh-CN') : '—'}</div>
          <div class="qr37-actions"><button type="button" data-recv-amt>设置固定金额</button><button type="button" data-refresh-recv>刷新</button></div>
        </div>`;
        el.querySelector('[data-recv-amt]').onclick = async () => {
          const v = await uiPrompt('输入固定金额（元），留空 = 自由金额', '');
          const cents = v ? Math.round(parseFloat(v) * 100) : 0;
          const r = await apiJ('/api/qrcode/receivepay?amount=' + (cents > 0 ? cents : 0)).catch(() => null);
          if (r && r.svg) { el.querySelector('.qr37-img').innerHTML = r.svg; el.querySelector('.qr37-meta').textContent = (cents > 0 ? '固定金额 ¥' + (cents / 100).toFixed(2) : '自由金额') + ' · 有效期至 ' + new Date(r.expire_at).toLocaleString('zh-CN'); }
        };
        el.querySelector('[data-refresh-recv]').onclick = async () => { const r = await apiJ('/api/qrcode/refresh', { method: 'POST', body: { type: 'payreceive' } }).catch(e => ({ msg: e.message })); if (r && r.svg) { el.querySelector('.qr37-img').innerHTML = r.svg; toast('收款码已刷新，旧码作废'); } else toast((r && r.msg) || '刷新失败'); };
      }
    } catch (e) { el.innerHTML = '<p class="muted">' + esc(e.message || '加载失败') + '</p>'; }
  }
  function copyText37(text, okMsg) {
    const done = () => toast(okMsg || '已复制');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy37(text, done));
    else fallbackCopy37(text, done);
  }
  function fallbackCopy37(text, done) {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch { toast('复制失败，请长按文本复制'); } ta.remove();
  }

  /* ================= R：好友码 / 收款码独立页 ================= */
  window.openMyQr37 = function () {
    openModal(`<h3>我的二维码</h3><div data-myqr><p class="muted">加载中…</p></div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:12px;font-size:14px;"><input type="checkbox" data-qr-privacy checked> 允许通过二维码添加我</label>`);
    const box = document.querySelector('.modal-box') || document.body;
    const host = box.querySelector('[data-myqr]');
    loadShareQr37(host, 'friend');
    apiJ('/api/qrcode/friend').then(d => { const cb = box.querySelector('[data-qr-privacy]'); if (cb) cb.checked = d.add_allowed !== false; }).catch(() => {});
    const cb = box.querySelector('[data-qr-privacy]');
    if (cb) cb.onchange = async () => { const r = await apiJ('/api/qrcode/privacy', { method: 'PUT', body: { allowed: cb.checked } }).catch(() => null); toast(r ? (cb.checked ? '已允许通过二维码添加' : '已关闭：别人扫你的码会被提示无法添加') : '设置失败'); };
  };
  window.openMyReceiveQr37 = function () {
    openModal(`<h3>收款码</h3><div data-myrecv><p class="muted">加载中…</p></div>`);
    const box = document.querySelector('.modal-box') || document.body;
    loadShareQr37(box.querySelector('[data-myrecv]'), 'receive');
  };

  /* ================= R：扫码器 ================= */
  let scanBusy37 = false, lastCode37 = '', lastCodeAt37 = 0;
  const SCAN_SVG37 = {
    close: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    album: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.6" cy="8.6" r="1.6"/><path d="m21 15.5-4.6-4.6L6 21.5"/></svg>',
    qr: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><path d="M14 14h3.4v3.4H14zM20.6 14v.01M14 20.6v.01M17.8 17.8h2.8v2.8h-2.8z"/></svg>',
    torch: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.5h6M10 2.5v3.2L8.2 8.4v11.1a1.8 1.8 0 0 0 1.8 1.8h4a1.8 1.8 0 0 0 1.8-1.8V8.4L14 5.7V2.5"/><path d="M12 12.2v3.4"/></svg>',
    id: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="8" cy="11" r="2"/><path d="M5.7 16.4c.5-1.2 1.3-1.8 2.3-1.8s1.8.6 2.3 1.8M14.5 9.8H18M14.5 13.2H18"/></svg>',
  };
  window.openScan37 = async function () {
    if (window.ensureJsQR) window.ensureJsQR(); // (R2) jsQR 按需加载
    /* (v1.16.1) 防叠层：已有扫码页先关掉再开，重复点入口不叠两层、不占两路摄像头 */
    const prev = document.querySelector('.scan37-wrap');
    if (prev) { if (window.__scan37 && window.__scan37.close) window.__scan37.close(); else prev.remove(); }
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { toast('当前浏览器不支持调用摄像头扫码'); return; }
    /* v1.21.5 一进去就能扫：先渲染扫码页、相机与 UI 并行启动（旧版先 await
       相机才建页面，1920 帧 + 选摄重开要等半天）；分辨率降 1280x720 出帧更快，
       扫码足够。video 必须显式 play()——只设 srcObject 时安卓 WebView 会先
       显示系统大播放按钮占位、过一会儿才出画面（真机反馈）。 */
    let stream = null, streamErr = null;
    const streamPromise = (window.xcCam
      ? window.xcCam.open({ facing: 'environment', audio: false, width: 1280, height: 720 })
      : md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: false })
    ).then(st => { stream = st; return st; }).catch(e => { streamErr = e; return null; });
    const wrap = document.createElement('div');
    wrap.className = 'scan37-wrap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', '扫一扫');
    wrap.innerHTML = `<div class="scan37-top">
        <button type="button" data-sclose aria-label="关闭扫码">${SCAN_SVG37.close}</button>
        <div class="scan37-title">扫一扫</div>
        <span class="scan37-top-spacer"></span>
      </div>
      <div class="scan37-view">
        <video class="scan37-video" autoplay playsinline muted disablepictureinpicture disableremoteplayback></video>
        <div class="scan37-shade"></div>
        <div class="scan37-frame"><i></i><i></i><i></i><i></i><div class="scan37-line"></div></div>
        <div class="scan37-hint">将二维码放入框内，即可自动扫描<small>双指捏合可放大，双击回到 1 倍</small></div>
      </div>
      <div class="scan37-zoom"><button type="button" class="cam32-zbtn on" data-sz="1">1x</button><button type="button" class="cam32-zbtn" data-sz="2">2x</button><button type="button" class="cam32-zbtn" data-sz="3">3x</button><button type="button" class="cam32-zbtn" data-sz="4">4x</button><span class="cam32-zmode" data-szmode></span></div>
      <div class="scan37-bar">
        <button type="button" data-salbum><span class="scan37-ic">${SCAN_SVG37.album}</span>相册识别</button>
        <button type="button" data-smyqr><span class="scan37-ic">${SCAN_SVG37.qr}</span>我的二维码</button>
        <button type="button" data-storch class="off"><span class="scan37-ic">${SCAN_SVG37.torch}</span>手电筒</button>
        <button type="button" data-smanual><span class="scan37-ic">${SCAN_SVG37.id}</span>输入小聊号</button>
      </div>
      <input type="file" accept="image/*" data-sfile style="display:none;">`;
    document.body.appendChild(wrap);
    const video = wrap.querySelector('.scan37-video');
    video.muted = true; video.playsInline = true; video.controls = false;
    let closed = false, torchOn = false;
    const close = () => { if (closed) return; closed = true; try { if (stream) stream.getTracks().forEach(t => t.stop()); } catch {} wrap.remove(); if (window.__scan37 && window.__scan37._wrap === wrap) window.__scan37 = null; };
    const attachStream = async () => {
      const st = await streamPromise;
      if (closed) { try { if (st) st.getTracks().forEach(t => t.stop()); } catch {} return; }
      if (!st) {
        if (streamErr && streamErr.name === 'NotAllowedError') toast('相机权限被拒绝：请在浏览器站点设置里允许相机后重试', 3600);
        else toast('无法打开摄像头扫码');
        close(); return;
      }
      video.srcObject = st;
      try { await video.play(); } catch { /* 个别 WebView 需手势：点取景区重试 play */ }
      if (typeof window.startScan37 === 'function') window.startScan37();
    };
    wrap.querySelector('[data-sclose]').onclick = close;
    /* 变焦：默认 1x；按钮与双指捏合/双击共用 xcCam 通道（真变焦优先，无能力数字变焦明示） */
    const zmode = wrap.querySelector('[data-szmode]');
    let caps = null;
    try { const tr = stream && stream.getVideoTracks()[0]; caps = tr && tr.getCapabilities ? (tr.getCapabilities() || {}).zoom : null; } catch {}
    if (zmode) zmode.textContent = caps ? '系统变焦' : '';
    const syncZBtn = z => wrap.querySelectorAll('[data-sz]').forEach(b => b.classList.toggle('on', Math.abs(Number(b.dataset.sz) - z) < 0.05));
    let pinch = null;
    if (window.xcCam) {
      pinch = window.xcCam.attachPinch(wrap.querySelector('.scan37-view'), () => stream, {
        video, max: 8, maxDigital: 4,
        onZoom: (z, digital) => { syncZBtn(z); if (zmode) zmode.textContent = digital ? (z > 1 ? '数字变焦' : '') : '系统变焦'; },
      });
    }
    const applyZ = async z => {
      if (pinch) { await pinch.apply(z); return; }
      /* 无 xcCam 兜底：原数字变焦逻辑 */
      const zz = Math.min(4, Math.max(1, z));
      syncZBtn(zz);
      const tr = stream && stream.getVideoTracks()[0];
      if (tr && caps && tr.applyConstraints) { try { await tr.applyConstraints({ advanced: [{ zoom: Math.min(caps.max, Math.max(caps.min, zz)) }] }); video.style.transform = ''; return; } catch {} }
      if (zmode) zmode.textContent = zz > 1 ? '数字变焦' : '';
      video.style.transform = zz > 1 ? `scale(${zz})` : '';
    };
    wrap.querySelectorAll('[data-sz]').forEach(b => b.onclick = () => applyZ(Number(b.dataset.sz)));
    /* 我的二维码：先关扫码层再开名片，不叠层、不占摄像头 */
    wrap.querySelector('[data-smyqr]').onclick = () => { close(); if (window.openMyQr37) window.openMyQr37(); };
    /* 手动输入小聊号加好友（摄像头不可用时的兜底，与旧扫码加好友同接口） */
    wrap.querySelector('[data-smanual]').onclick = async () => {
      const v = typeof uiPrompt === 'function' ? await uiPrompt('输入对方的小聊号（用户 ID）', '') : null;
      const id = Number(v);
      if (!id) return;
      const r = await apiJ('/api/friends/request', { method: 'POST', body: { toId: id } }).catch(e => { toast(e.message || '发送失败'); return null; });
      if (r) { toast('好友申请已发送'); close(); }
    };
    /* 手电筒（能力存在才可用） */
    const torchBtn = wrap.querySelector('[data-storch]');
    streamPromise.then(() => { try { const tr = stream && stream.getVideoTracks()[0]; if (tr && tr.getCapabilities && (tr.getCapabilities() || {}).torch) torchBtn.classList.remove('off'); } catch {} });
    torchBtn.onclick = async () => {
      const tr = stream && stream.getVideoTracks()[0];
      if (!tr || !tr.applyConstraints) return;
      torchOn = !torchOn;
      try { await tr.applyConstraints({ advanced: [{ torch: torchOn }] }); torchBtn.classList.toggle('off', !torchOn); torchBtn.classList.toggle('on', torchOn); }
      catch { toast('手电筒不可用'); torchOn = false; torchBtn.classList.remove('on'); }
    };
    const onCode = async raw => {
      if (closed || scanBusy37) return;
      const now = Date.now();
      if (raw === lastCode37 && now - lastCodeAt37 < 3000) return; // 同码 3 秒防重复弹窗
      lastCode37 = raw; lastCodeAt37 = now;
      scanBusy37 = true;
      try { if (navigator.vibrate) navigator.vibrate(60); } catch {}
      close();
      try { await handleScanResult37(raw); } finally { scanBusy37 = false; }
    };
    /* 识别：BarcodeDetector 优先，jsQR 兜底（与 (32/48) 扫码同一识别栈） */
    const canvas = document.createElement('canvas');
    const detectLoop = async () => {
      if (closed) return;
      try {
        if ('BarcodeDetector' in window) {
          const det = new window.BarcodeDetector({ formats: ['qr_code'] });
          const codes = await det.detect(video);
          if (codes && codes[0] && codes[0].rawValue) { onCode(codes[0].rawValue); return; }
        } else if (window.jsQR && video.readyState >= 2 && video.videoWidth) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = window.jsQR(img.data, img.width, img.height);
          if (code && code.data) { onCode(code.data); return; }
        }
      } catch {}
      if (!closed) setTimeout(detectLoop, 350);
    };
    let scanStarted37 = false;
    window.startScan37 = () => { if (scanStarted37 || closed) return; scanStarted37 = true; detectLoop(); };
    video.addEventListener('playing', () => window.startScan37(), { once: true });
    video.addEventListener('loadedmetadata', () => { video.play().catch(() => {}); window.startScan37(); }, { once: true });
    wrap.querySelector('.scan37-view').addEventListener('click', () => { if (video.paused) video.play().catch(() => {}); });
    attachStream();
    /* 相册选图识别 */
    const fileInp = wrap.querySelector('[data-sfile]');
    wrap.querySelector('[data-salbum]').onclick = () => fileInp.click();
    fileInp.onchange = async () => {
      const f = fileInp.files && fileInp.files[0]; if (!f) return;
      try {
        const url = URL.createObjectURL(f);
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        let text = '';
        if ('BarcodeDetector' in window) { const det = new window.BarcodeDetector({ formats: ['qr_code'] }); const cs = await det.detect(img); text = cs && cs[0] ? cs[0].rawValue : ''; }
        else if (window.jsQR) {
          canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = window.jsQR(d.data, d.width, d.height);
          text = code ? code.data : '';
        }
        URL.revokeObjectURL(url);
        if (text) onCode(text); else toast('这张图片里没有识别到二维码');
      } catch { toast('图片识别失败'); }
    };
    window.__scan37 = { close, isOpen: () => !closed, _wrap: wrap };
  };

  /* 扫码分流：先 scan-verify 校验，再按类型处理 */
  window.handleScanResult37 = async function (raw) {
    let v = null;
    try { v = await apiJ('/api/qrcode/scan-verify', { method: 'POST', body: { content: raw } }); }
    catch (e) { toast(e.message || '扫码校验失败'); return; }
    if (!v) { toast('无法识别该二维码'); return; }
    if (v.kind === 'invalid' || v.kind === 'friend_blocked') { toast(v.reason || '该二维码无效', 3600); return; }
    if (v.kind === 'friend') {
      const u = v.user;
      if (!u) { toast('用户不存在'); return; }
      if (typeof me !== 'undefined' && me && Number(me.id) === Number(u.id)) { toast('这是你自己的好友码'); return; }
      if (typeof openProfile35 === 'function') openProfile35(u.id);
      else if (typeof openUserCard === 'function') openUserCard(u.id);
      toast('已找到 ' + (u.username || '用户') + '，可在主页添加好友');
      return;
    }
    if (v.kind === 'pay') {
      const u = v.user;
      toast('已识别收款码：' + (u.username || '') + (v.amount_cents ? ' ¥' + (v.amount_cents / 100).toFixed(2) : ''));
      if (typeof openChat === 'function') {
        openChat('private', u.id, u.username);
        setTimeout(() => {
          const btn = $('btnTransfer'); if (btn) btn.click();
          setTimeout(() => { const amt = $('tfAmt'); if (amt && v.amount_cents) { amt.value = (v.amount_cents / 100).toFixed(2); amt.dispatchEvent(new Event('input', { bubbles: true })); } }, 350);
        }, 450);
      }
      return;
    }
    if (v.kind === 'legacy') {
      if (typeof window.handleScanResult48 === 'function') { window.handleScanResult48(v.payload); return; }
      toast('已识别站内码：' + v.payload);
      return;
    }
    if (v.kind === 'external') {
      openModal(`<h3>扫码内容</h3><p style="word-break:break-all;font-size:14px;">${esc(v.content)}</p>
        <div data-scanai style="margin-top:10px;"><p class="muted">正在请求 AI 解析…</p></div>
        <div class="qr37-actions"><button type="button" class="primary" data-scancopy>复制内容</button></div>`);
      const box = document.querySelector('.modal-box') || document.body;
      box.querySelector('[data-scancopy]').onclick = () => copyText37(v.content, '内容已复制');
      const aiBox = box.querySelector('[data-scanai]');
      apiJ('/api/qrcode/ai-analyze', { method: 'POST', body: { content: v.content } })
        .then(r => { aiBox.innerHTML = r && r.ok ? `<div style="background:var(--surface2,#f5f5fa);border-radius:12px;padding:10px 12px;font-size:13.5px;white-space:pre-wrap;">${esc(r.text)}</div><p class="muted" style="margin-top:6px;">AI 解析（${esc(r.model || '')}），仅供参考</p>` : `<p class="muted">${esc((r && r.msg) || 'AI 未配置，无法解析')}</p>`; })
        .catch(e => { aiBox.innerHTML = '<p class="muted">' + esc(e.message || 'AI 解析不可用') + '</p>'; });
      return;
    }
    toast('无法识别该二维码');
  };

  /* ================= R4 入口接线 ================= */
  window.openProfileMore37 = function () {
    const layer = document.getElementById('prof35Layer');
    const isSelf = !!(layer && layer.textContent.includes('这是你自己的主页'));
    openModal(`<h3>更多</h3>
      <div class="sh37-list">
        <button type="button" class="sh37-row" onclick="closeModal(); openScan37()"><span class="gav">扫</span><span>扫一扫</span></button>
        ${isSelf ? '<button type="button" class="sh37-row" onclick="closeModal(); openMyQr37()"><span class="gav">码</span><span>二维码名片</span></button>' : ''}
      </div>`);
  };
  function wireEntries37() {
    /* (37·N) 三个旧分享入口统一改走双分支分享弹窗（保留旧函数名，调用方无需改） */
    window.kqShareSheet = function (it) { window.openShareSheet37({ kind: 'video', momentId: it && it.id }); };
    window.shareMomentToChat = function (mid) { window.openShareSheet37({ kind: 'moment', momentId: mid }); };
    window.forwardMsg = function (m) { window.openShareSheet37({ kind: 'message', msg: m }); };
    /* 发现页既有扫码按钮仍叫 openScanF13：统一改到 (37·R) 扫码器 */
    window.openScanF13 = function () { window.openScan37(); };
    /* 设置页二维码隐私开关：进入设置详情时回读服务端状态，变更即落库 */
    const qrPrivacy = $('setQrAddAllowed37');
    if (qrPrivacy && !qrPrivacy.dataset.wired37) {
      qrPrivacy.dataset.wired37 = '1';
      qrPrivacy.onchange = async () => {
        const r = await apiJ('/api/qrcode/privacy', { method: 'PUT', body: { allowed: qrPrivacy.checked } }).catch(() => null);
        toast(r ? (qrPrivacy.checked ? '已允许通过二维码添加你' : '已关闭二维码添加') : '二维码隐私设置失败');
      };
      const loadQrPrivacy = () => {
        const page = $('pageSettingsDetail');
        if (!page || page.classList.contains('hidden') || qrPrivacy.dataset.loaded37) return;
        qrPrivacy.dataset.loaded37 = '1';
        apiJ('/api/qrcode/friend').then(d => { qrPrivacy.checked = d.add_allowed !== false; }).catch(() => { delete qrPrivacy.dataset.loaded37; });
      };
      setInterval(loadQrPrivacy, 1200);
    }
    // 聊天加号面板加「扫一扫」（features36 面板重渲时观察补入）
    const addScanToPlus = () => {
      /* (v1.16.3) 扫一扫已是 f36 面板「更多工具」正式分页项；
         旧逻辑往第一页 2×4 网格硬塞第 9 格且 class 无样式 → 底部截断遮挡（真机截图）。
         仅当面板里确实没有扫一扫时，才补到最后一页并套 ap36-item 样式。 */
      const panel = document.querySelector('#attachPanel36');
      if (!panel || panel.querySelector('[data-scan37]') ||
          panel.querySelector('[data-k="更多工具|扫一扫"]')) return;
      const grids = panel.querySelectorAll('.ap36-grid');
      const grid = grids[grids.length - 1];
      if (!grid || grid.children.length >= 8) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ap36-item'; b.dataset.scan37 = '1';
      b.innerHTML = '<span class="ap36-ic">' + (window.ic20 ? ic20('scan', 23) : '') + '</span><span class="lbl">扫一扫</span>';
      b.onclick = () => { panel.classList.remove('open'); panel.classList.add('hidden36'); window.openScan37(); };
      grid.appendChild(b);
    };

    // 发现页宫格加「扫一扫」
    const addScanToHub = () => {
      document.querySelectorAll('.hub-grid34, .discover-grid, #pageDiscover .grid').forEach(g => {
        if (!g.querySelector('[data-scan37]')) {
          const b = document.createElement('button');
          b.type = 'button'; b.dataset.scan37 = '1'; b.className = 'hub-cell34';
          b.innerHTML = '<span class="hub-ic34">' + (window.ic20 ? ic20('scan', 22) : '') + '</span><span>扫一扫</span>';
          b.onclick = () => window.openScan37();
          g.appendChild(b);
        }
      });
    };

    // 个人主页浮层「更多」菜单（扫一扫；本人主页另含二维码名片）
    const addProfileMore = () => {
      const cover = document.querySelector('#prof35Layer .prof35-cover');
      if (cover && !cover.querySelector('[data-profile-more37]')) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'prof35-more37'; b.dataset.profileMore37 = '1'; b.textContent = '更多';
        b.onclick = () => window.openProfileMore37();
        cover.appendChild(b);
      }
    };
    /* (v1.10) 三个 body 全量观察合并为一个 rAF 节流观察：列表追加/弹窗渲染不再逐次全页扫描 */
    let _scan37Raf = false;
    new MutationObserver(() => {
      if (_scan37Raf) return; _scan37Raf = true;
      requestAnimationFrame(() => { _scan37Raf = false; addScanToPlus(); addScanToHub(); addProfileMore(); });
    }).observe(document.body, { childList: true, subtree: true });
    // 钱包既有「收款码」格 → 新签名收款码页（拦截原打开函数之后重定向到新页）
    const oldOpenReceive = window.openReceiveCode;
    if (typeof oldOpenReceive === 'function' && !oldOpenReceive.__qr37) {
      const wrapped = function () { window.openMyReceiveQr37(); };
      wrapped.__qr37 = true;
      window.openReceiveCode = wrapped;
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireEntries37);
  else wireEntries37();
})();
