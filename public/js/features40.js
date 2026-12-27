/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (17) 轮前端 D/E：
   D. 留言墙前端（公共 / 个人 / 群 三形态共用一个墙页，数据走 /api/wall 真实存储与权限校验）
   E. 导航整理辅助：个人墙入口注入资料页、我的页「设备管理」简版、发现页「小游戏」合集弹窗 */
(function () {
  const $id = id => document.getElementById(id);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const apiJ = async (path, opts) => {
    const r = await fetch(path, { method: (opts && opts.method) || 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('xc_token') || '') }, body: opts && opts.body ? JSON.stringify(opts.body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.msg || '请求失败');
    return d;
  };
  const toastM = m => { if (typeof toast === 'function') toast(m); };
  const fmtT = ts => {
    const d = new Date(ts), p = n => String(n).padStart(2, '0');
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return (sameDay ? '今天 ' : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} `) + `${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  /* ================= D. 留言墙 ================= */
  let wallCtx = null; // {type, id, title}
  let wallSort = 'new';
  let wallImages = []; // 待发送配图（已上传的 /uploads/ 路径）
  let wallReplyTo = null;

  function wallLayer() {
    let l = $id('wallLayer17');
    if (l) return l;
    l = document.createElement('div');
    l.id = 'wallLayer17';
    l.className = 'wall-layer17 hidden';
    l.innerHTML = `
      <div class="wall-head17">
        <button type="button" class="wall-back17" id="wallBack17">‹</button>
        <div class="wall-title17" id="wallTitle17">留言墙</div>
        <div class="wall-head-btns17">
          <button type="button" class="wall-hbtn17" id="wallSort17">最新</button>
          <button type="button" class="wall-hbtn17 hidden" id="wallPending17">待审</button>
          <button type="button" class="wall-hbtn17 hidden" id="wallCfg17">设置</button>
        </div>
      </div>
      <div class="wall-feed17" id="wallFeed17"></div>
      <div class="wall-composer17" id="wallComposer17">
        <div class="wall-reply-hint17 hidden" id="wallReplyHint17"></div>
        <div class="wall-imgprev17 hidden" id="wallImgPrev17"></div>
        <div class="wall-composer-row17">
          <textarea id="wallInput17" rows="1" maxlength="500" placeholder="写下你的留言…"></textarea>
          <button type="button" class="wall-cbtn17" id="wallImgBtn17" title="配图"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5.5-5.5 3 3L17 11l3 3"/></svg></button>
          <button type="button" class="wall-cbtn17" id="wallEmojiBtn17" title="表情"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2"/><circle cx="9" cy="9.5" r=".4" fill="currentColor"/><circle cx="15" cy="9.5" r=".4" fill="currentColor"/></svg></button>
          <button type="button" class="wall-send17" id="wallSend17" disabled>发送</button>
        </div>
        <div class="wall-emoji-pop17 hidden" id="wallEmojiPop17"></div>
      </div>
      <input type="file" id="wallFile17" accept="image/*" multiple hidden>`;
    document.body.appendChild(l);
    $id('wallBack17').onclick = closeWall17;
    $id('wallSort17').onclick = () => { wallSort = wallSort === 'new' ? 'hot' : 'new'; $id('wallSort17').textContent = wallSort === 'new' ? '最新' : '最热'; loadWall17(); };
    $id('wallCfg17').onclick = openWallSettings17;
    $id('wallPending17').onclick = openWallPending17;
    const inp = $id('wallInput17');
    inp.addEventListener('input', () => {
      inp.style.height = 'auto'; inp.style.height = Math.min(96, inp.scrollHeight) + 'px';
      $id('wallSend17').disabled = !(inp.value.trim() || wallImages.length);
    });
    $id('wallSend17').onclick = sendWall17;
    $id('wallImgBtn17').onclick = () => $id('wallFile17').click();
    $id('wallFile17').addEventListener('change', async e => {
      const files = [...e.target.files].slice(0, 9 - wallImages.length);
      e.target.value = '';
      for (const f of files) {
        try { const cf = typeof compressImage === 'function' ? await compressImage(f) : f; const d = await upload('image', cf); if (d && d.url) wallImages.push(d.url); }
        catch (err) { toastM(err.message || '图片上传失败'); }
      }
      renderWallImgPrev17();
      $id('wallSend17').disabled = !(inp.value.trim() || wallImages.length);
    });
    $id('wallEmojiBtn17').onclick = () => {
      const pop = $id('wallEmojiPop17');
      if (!pop.classList.contains('hidden')) { pop.classList.add('hidden'); return; }
      const lib = (typeof EMOJI_LIB !== 'undefined' && EMOJI_LIB.length) ? EMOJI_LIB : ['😀', '😂', '🥰', '😎', '👍', '❤️', '🎉', '🌹', '☕', '🐱'];
      pop.innerHTML = lib.slice(0, 60).map(e => `<button type="button">${e}</button>`).join('');
      pop.querySelectorAll('button').forEach(b => b.onclick = () => {
        const ta = $id('wallInput17'); ta.value += b.textContent; ta.dispatchEvent(new Event('input')); ta.focus();
      });
      pop.classList.remove('hidden');
    };
    return l;
  }
  function renderWallImgPrev17() {
    const box = $id('wallImgPrev17');
    if (!wallImages.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = wallImages.map((u, i) => `<span class="wall-imgthumb17"><img src="${escH(u)}"><i data-i="${i}">×</i></span>`).join('');
    box.querySelectorAll('i').forEach(x => x.onclick = () => { wallImages.splice(Number(x.dataset.i), 1); renderWallImgPrev17(); $id('wallSend17').disabled = !($id('wallInput17').value.trim() || wallImages.length); });
  }
  function setReplyTo17(post) {
    wallReplyTo = post ? post.id : null;
    const hint = $id('wallReplyHint17');
    if (post) {
      hint.classList.remove('hidden');
      hint.innerHTML = `回复 <b>${escH(post.username)}</b>：${escH(String(post.content || '').slice(0, 30))} <i id="wallReplyCancel17">取消</i>`;
      $id('wallReplyCancel17').onclick = () => setReplyTo17(null);
      $id('wallInput17').focus();
    } else hint.classList.add('hidden');
  }

  window.openWall17 = async function (type, id, title) {
    if (!type || type === 'undefined') { type = 'public'; id = 0; title = title || '公共留言墙'; }
    wallCtx = { type, id: Number(id || 0), title: title || (type === 'public' ? '留言墙' : type === 'group' ? '群留言墙' : '留言墙') };
    wallSort = 'new'; wallImages = []; wallReplyTo = null;
    const l = wallLayer();
    l.classList.remove('hidden');
    // 墙页是子页面：底部 Tab 隐藏。用行内样式直控 #wxTabs（f32 只切 body 类、从不碰行内样式，不会打架）；关闭时清掉交还 f32/沉浸控制器。
    const tabs = $id('wxTabs');
    if (tabs) { tabs.style.transform = 'translate(-50%, 140%)'; tabs.style.pointerEvents = 'none'; }
    $id('wallTitle17').textContent = wallCtx.title;
    $id('wallSort17').textContent = '最新';
    $id('wallInput17').value = ''; $id('wallInput17').dispatchEvent(new Event('input'));
    renderWallImgPrev17(); setReplyTo17(null);
    $id('wallEmojiPop17').classList.add('hidden');
    await loadWall17();
    try {
      const d = await apiJ(`/api/wall/${type}/${wallCtx.id}/settings`);
      $id('wallCfg17').classList.toggle('hidden', !(d.caps && (d.caps.owner || (type === 'group' && d.caps.moderate))));
      $id('wallPending17').classList.toggle('hidden', !(d.caps && d.caps.moderate && d.settings && d.settings.review));
      if (type === 'group' && d.settings && !d.settings.enabled) $id('wallComposer17').style.display = 'none';
      else $id('wallComposer17').style.display = '';
    } catch { /* 设置钮拿不到就保持隐藏，墙本身仍可看 */ }
  };
  function closeWall17() {
    const l = $id('wallLayer17');
    if (l) l.classList.add('hidden');
    const tabs = $id('wxTabs');
    if (tabs) { tabs.style.transform = ''; tabs.style.pointerEvents = ''; }
    wallCtx = null;
  }
  window.closeWall17 = closeWall17;

  async function loadWall17() {
    if (!wallCtx) return;
    const feed = $id('wallFeed17');
    try {
      const d = await apiJ(`/api/wall/${wallCtx.type}/${wallCtx.id}/posts?sort=${wallSort}`);
      wallCtx.caps = d.caps; wallCtx.settings = d.settings;
      if (!d.posts.length) {
        feed.innerHTML = `<div class="wall-empty17"><div class="wall-empty-t17">这里还空空如也</div><div class="wall-empty-s17">来留下第一句想说的话吧</div><button type="button" class="wall-empty-btn17" onclick="document.getElementById('wallInput17').focus()">去留言</button></div>`;
        return;
      }
      feed.innerHTML = `<div class="wall-waterfall17">${d.posts.map(p => wallCard17(p)).join('')}</div>`;
      bindWallCards17(feed);
    } catch (e) {
      feed.innerHTML = `<div class="wall-empty17"><div class="wall-empty-t17">${escH(e.message)}</div></div>`;
    }
  }
  function wallCard17(p) {
    const imgs = (p.images || []).map(u => `<img class="wall-img17" src="${escH(u)}" loading="lazy" data-xcarg1="${esc(u)}" onclick="window.open(this.dataset.xcarg1,'_blank')">`).join('');
    const replies = (p.replies || []).map(r => `
      <div class="wall-reply17">
        <span class="wall-reply-name17">${escH(r.username)}${r.svip ? '<i class="wall-svip-tag17">SVIP</i>' : ''}</span>
        <span class="wall-reply-txt17">${escH(r.content)}</span>
        ${r.mine || (wallCtx.caps && wallCtx.caps.moderate) ? `<i class="wall-reply-del17" data-del="${r.id}">删除</i>` : ''}
      </div>`).join('');
    return `<article class="wall-card17 ${p.svip ? 'wall-svip17' : ''} ${p.pinned ? 'wall-pinned17' : ''}" data-pid="${p.id}" data-mine="${p.mine ? 1 : 0}">
      ${p.svip ? '<span class="wall-gold-dots17"></span>' : ''}
      <header class="wall-card-head17">
        <img class="wall-ava17" src="${escH(p.avatar || '/img/mascot/icon-naimiao.svg')}" onerror="this.src='/img/mascot/icon-naimiao.svg'">
        <span class="wall-name17">${escH(p.username)}</span>
        ${p.svip ? '<i class="wall-svip-tag17">SVIP</i>' : ''}
        ${p.pinned ? '<i class="wall-pin-tag17">置顶</i>' : ''}
        <span class="wall-time17">${fmtT(p.created_at)}</span>
        <button type="button" class="wall-more17" data-menu="${p.id}">···</button>
      </header>
      <div class="wall-body17">${escH(p.content)}</div>
      ${imgs ? `<div class="wall-imgs17 n${Math.min(3, (p.images || []).length)}">${imgs}</div>` : ''}
      <footer class="wall-foot17">
        <button type="button" class="wall-like17 ${p.liked ? 'on' : ''}" data-like="${p.id}">♥ <span>${p.like_count || ''}</span></button>
        <button type="button" class="wall-replybtn17" data-reply="${p.id}">回复</button>
      </footer>
      ${replies ? `<div class="wall-replies17">${replies}</div>` : ''}
    </article>`;
  }
  function bindWallCards17(feed) {
    feed.querySelectorAll('[data-like]').forEach(b => b.onclick = async () => {
      b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
      try {
        const d = await apiJ(`/api/wall/posts/${b.dataset.like}/like`, { method: 'POST' });
        b.classList.toggle('on', d.liked);
        b.querySelector('span').textContent = d.count || '';
      } catch (e) { toastM(e.message); }
    });
    feed.querySelectorAll('[data-reply]').forEach(b => b.onclick = () => {
      const card = b.closest('.wall-card17');
      const name = card.querySelector('.wall-name17').textContent;
      const txt = card.querySelector('.wall-body17').textContent;
      setReplyTo17({ id: Number(b.dataset.reply), username: name, content: txt });
    });
    feed.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!await uiConfirm('删除这条回复？', { title: '删除回复' })) return;
      try { await apiJ(`/api/wall/posts/${b.dataset.del}`, { method: 'DELETE' }); loadWall17(); } catch (e) { toastM(e.message); }
    });
    feed.querySelectorAll('[data-menu]').forEach(b => b.onclick = () => wallPostMenu17(Number(b.dataset.menu)));
  }
  function wallSheet17(items) {
    const old = $id('wallSheet17'); if (old) old.remove();
    const sheet = document.createElement('div');
    sheet.id = 'wallSheet17';
    sheet.innerHTML = `<div class="wall-sheet-mask17"></div><div class="wall-sheet-box17">
      ${items.map((it, i) => `<button type="button" class="wall-sheet-item17 ${it.danger ? 'danger' : ''}" data-i="${i}">${escH(it.label)}</button>`).join('')}
      <button type="button" class="wall-sheet-item17 wall-sheet-cancel17">取消</button></div>`;
    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelector('.wall-sheet-mask17').onclick = close;
    sheet.querySelector('.wall-sheet-cancel17').onclick = close;
    sheet.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const it = items[Number(b.dataset.i)]; close(); if (it) it.fn(); });
  }
  async function wallPostMenu17(pid) {
    const card = document.querySelector(`.wall-card17[data-pid="${pid}"]`);
    const caps = wallCtx.caps || {};
    const isMine = card ? card.dataset.mine === '1' : false;
    const items = [];
    // 本人判定：卡片渲染时把 mine 写进 dataset
    if (isMine) items.push({ label: '编辑', fn: () => wallEdit17(pid, card) });
    if (isMine || caps.moderate) items.push({ label: '删除', danger: true, fn: async () => { if (!await uiConfirm('删除这条留言？（连同回复一并删除）', { title: '删除留言' })) return; try { await apiJ(`/api/wall/posts/${pid}`, { method: 'DELETE' }); toastM('已删除'); loadWall17(); } catch (e) { toastM(e.message); } } });
    if (caps.moderate) items.push({ label: card && card.classList.contains('wall-pinned17') ? '取消置顶' : '置顶', fn: async () => { try { await apiJ(`/api/wall/posts/${pid}/pin`, { method: 'POST' }); loadWall17(); } catch (e) { toastM(e.message); } } });
    if (!isMine) items.push({ label: '举报', fn: async () => { const reason = await uiPrompt('举报留言', { placeholder: '举报原因（可选）' }); if (reason == null) return; try { await apiJ(`/api/wall/posts/${pid}/report`, { method: 'POST', body: { reason: reason || '' } }); toastM('已举报，我们会尽快处理'); } catch (e) { toastM(e.message); } } });
    if (!items.length) return;
    wallSheet17(items);
  }
  async function wallEdit17(pid, card) {
    const cur = card ? card.querySelector('.wall-body17').textContent : '';
    const v = await uiPrompt('编辑留言', { def: cur, multiline: true });
    if (v == null || !String(v).trim()) return;
    try { await apiJ(`/api/wall/posts/${pid}`, { method: 'PATCH', body: { content: String(v).trim() } }); toastM('已保存'); loadWall17(); }
    catch (e) { toastM(e.message); }
  }
  async function sendWall17() {
    if (!wallCtx) return;
    const content = $id('wallInput17').value.trim();
    if (!content && !wallImages.length) return;
    const btn = $id('wallSend17'); btn.disabled = true;
    try {
      const d = await apiJ(`/api/wall/${wallCtx.type}/${wallCtx.id}/posts`, { method: 'POST', body: { content, images: wallImages, replyTo: wallReplyTo } });
      $id('wallInput17').value = ''; $id('wallInput17').dispatchEvent(new Event('input'));
      wallImages = []; renderWallImgPrev17(); setReplyTo17(null);
      if (d.pending) toastM('已提交，审核通过后展示');
      else { toastM('已发布'); loadWall17(); }
    } catch (e) { toastM(e.message); btn.disabled = false; }
  }

  /* 墙设置（个人：墙主；群：群主/管理员） */
  async function openWallSettings17() {
    if (!wallCtx) return;
    let d;
    try { d = await apiJ(`/api/wall/${wallCtx.type}/${wallCtx.id}/settings`); }
    catch (e) { toastM(e.message); return; }
    const s = d.settings || {};
    const isGroup = wallCtx.type === 'group';
    const modeRow = !isGroup ? `
      <div class="wall-set-row17"><span>谁可以留言</span><div class="wall-seg17" id="wsMode17">
        <button type="button" data-v="all" class="${s.mode === 'all' ? 'on' : ''}">所有人</button>
        <button type="button" data-v="friends" class="${s.mode === 'friends' ? 'on' : ''}">仅好友</button>
        <button type="button" data-v="closed" class="${s.mode === 'closed' ? 'on' : ''}">关闭留言墙</button>
      </div></div>` : '';
    const whoRow = isGroup ? `
      <div class="wall-set-row17"><span>留言墙开关</span><button type="button" class="wall-switch17 ${s.enabled ? 'on' : ''}" id="wsEnabled17"></button></div>
      <div class="wall-set-row17"><span>谁可以留言</span><div class="wall-seg17" id="wsWho17">
        <button type="button" data-v="all" class="${s.who === 'all' ? 'on' : ''}">全员</button>
        <button type="button" data-v="admin" class="${s.who === 'admin' ? 'on' : ''}">仅管理员</button>
      </div></div>` : '';
    openModal(`
      <h3>留言墙设置</h3>
      ${modeRow}${whoRow}
      <div class="wall-set-row17"><span>留言需审核</span><button type="button" class="wall-switch17 ${s.review ? 'on' : ''}" id="wsReview17"></button></div>
      <div class="preview" style="margin:6px 0 10px;">开启审核后，留言先进入待审列表，通过后才展示。${isGroup ? '群墙置顶由群主/管理员操作，不占个人名额。' : '置顶名额：普通 1 条 / VIP 2 条 / SVIP 3 条。'}</div>
      <div class="m-row"><button class="primary" id="wsSave17">保存</button><button class="ghost" onclick="closeModal()">取消</button></div>`);
    const seg = id => { const el = $id(id); if (!el) return null; el.querySelectorAll('button').forEach(b => b.onclick = () => { el.querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); }); return () => { const on = el.querySelector('button.on'); return on ? on.dataset.v : undefined; }; };
    const getMode = seg('wsMode17'), getWho = seg('wsWho17');
    const sw = id => { const el = $id(id); if (el) el.onclick = () => el.classList.toggle('on'); return () => el ? el.classList.contains('on') : undefined; };
    const getReview = sw('wsReview17'), getEnabled = sw('wsEnabled17');
    $id('wsSave17').onclick = async () => {
      const body = { review: getReview() };
      if (getMode) body.mode = getMode();
      if (getWho) body.who = getWho();
      const en = getEnabled(); if (en !== undefined) body.enabled = en;
      try { await apiJ(`/api/wall/${wallCtx.type}/${wallCtx.id}/settings`, { method: 'PUT', body }); toastM('已保存'); closeModal(); window.openWall17(wallCtx.type, wallCtx.id, wallCtx.title); }
      catch (e) { toastM(e.message); }
    };
  }
  /* 待审列表 */
  async function openWallPending17() {
    if (!wallCtx) return;
    let rows;
    try { rows = await apiJ(`/api/wall/${wallCtx.type}/${wallCtx.id}/pending`); }
    catch (e) { toastM(e.message); return; }
    openModal(`<h3>待审留言（${rows.length}）</h3>
      <div class="wall-pending-list17">${rows.map(p => `
        <div class="wall-pending-item17" data-pp="${p.id}">
          <div class="wall-pending-meta17"><b>${escH(p.username)}</b><span>${fmtT(p.created_at)}</span></div>
          <div class="wall-pending-txt17">${escH(p.content)}${(p.images || []).length ? ` <span class="preview">[${p.images.length} 张图]</span>` : ''}</div>
          <div class="m-row"><button class="primary small" data-ok="${p.id}">通过</button><button class="ghost small" data-no="${p.id}">驳回</button></div>
        </div>`).join('') || '<div class="preview">暂无待审留言</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-ok],[data-no]').forEach(b => b.onclick = async () => {
      const pid = b.dataset.ok || b.dataset.no;
      try { await apiJ(`/api/wall/posts/${pid}/review`, { method: 'POST', body: { ok: !!b.dataset.ok } }); b.closest('.wall-pending-item17').remove(); loadWall17(); }
      catch (e) { toastM(e.message); }
    });
  }

  /* 个人墙入口：资料页（#profileCard）注入「留言墙」卡片 */
  function injectProfileWallEntry() {
    const pc = $id('profileCard');
    if (!pc || pc._wall17) return;
    const obs = new MutationObserver(() => {
      if (pc.classList.contains('hidden')) return;
      if (pc.querySelector('.wall-entry17')) return;
      const uid = pc.dataset.uid ? Number(pc.dataset.uid) : null;
      if (!uid) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wall-entry17';
      btn.innerHTML = `<span class="wall-entry-ic17"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="13" rx="2.5"/><path d="M7 8.5h7M7 12h10"/><path d="M8 20.5 8 17h4v3.5"/></svg></span><span class="wall-entry-tx17"><b>留言墙</b><i>去 TA 的墙上留句话</i></span><span class="wall-entry-arr17">›</span>`;
      btn.onclick = () => { const name = (pc.querySelector('.pc-name') || {}).textContent || 'TA'; window.openWall17('user', uid, name + ' 的留言墙'); };
      pc.appendChild(btn);
    });
    obs.observe(pc, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    pc._wall17 = true;
  }

  /* ================= E. 导航整理辅助 ================= */
  /* 发现页「小游戏」合集（站内真实小游戏入口汇总） */
  window.openGames17 = function () {
    openModal(`<h3>小游戏</h3>
      <div class="search-result">
        <div class="list-item" onclick="closeModal(); if(window.openChess45) openChess45(); else toast('象棋加载中，请稍后再试')"><span class="wx-ico">${ic20('crown', 19)}</span><div class="grow"><div class="name">中国象棋</div><div class="preview">人机三档 / 好友联机 / 残局闯关</div></div></div>
        <div class="list-item" onclick="closeModal(); openLottery29()"><span class="wx-ico">${ic20('ticket', 19)}</span><div class="grow"><div class="name">彩票</div><div class="preview">买后 60 秒开奖，赔率全站公示</div></div></div>
        <div class="list-item" onclick="closeModal(); openDecider()"><span class="wx-ico">${ic20('dice', 19)}</span><div class="grow"><div class="name">帮我决定</div><div class="preview">纠结时掷一下，马上出结果</div></div></div>
        <div class="list-item" onclick="closeModal(); openEgg()"><span class="wx-ico">${ic20('wheel', 19)}</span><div class="grow"><div class="name">幸运大转盘</div><div class="preview">每日好运，奖励真实到账</div></div></div>
      </div>
      <div class="preview" style="margin-top:8px;">聊天里还有骰子对决 / 石头剪刀布 / 群游戏，在聊天页点「＋」打开面板即可。</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  /* 我的页「设备管理」简版（列表 + 信任切换；完整管理含一键下线在工具箱里） */
  window.openDevices17 = async function () {
    let rows = [];
    try { rows = await apiJ('/api/f22/devices'); } catch (e) { toastM(e.message); return; }
    if (!Array.isArray(rows)) rows = (rows && rows.devices) || [];
    openModal(`<h3>设备管理</h3>
      <div class="search-result">${rows.map(d => `
        <div class="list-item"><div class="grow"><div class="name">${escH(d.name || d.device_id)} ${d.trusted ? '<span class="preview">· 已信任</span>' : ''}</div>
        <div class="preview">最近活跃 ${new Date(d.last_seen).toLocaleString('zh-CN')}</div></div>
        <button class="ghost small" data-xcarg1="${esc(d.device_id)}" onclick="toggleTrust17(this.dataset.xcarg1, ${d.trusted ? 0 : 1})">${d.trusted ? '取消信任' : '设为信任'}</button></div>`).join('') || '<div class="preview">暂无设备记录</div>'}</div>
      <div class="preview" style="margin-top:8px;">一键下线全部设备等完整管理在「工具箱 → 设备管理」里。</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.toggleTrust17 = async function (deviceId, trusted) {
    try { await apiJ('/api/f22/devices/trust', { method: 'POST', body: { deviceId, trusted: !!trusted } }); toastM('已更新'); openDevices17(); }
    catch (e) { toastM(e.message); }
  };

  function tick() { injectProfileWallEntry(); }
  tick();
  setInterval(tick, 2000);
})();
