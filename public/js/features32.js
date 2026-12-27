/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮前端：沉浸式外壳（标签硬规则）/ 热搜 / 音乐（上传+网易云式播放器）/ 真实资讯 */
(function () {
  const Y = c => '¥' + (c / 100).toFixed(2);

  /* ================= A. 底部四标签硬规则 =================
     只有四个一级页（消息列表/通讯录/发现/我的）才显示标签；任何子页面、功能层、发布器、聊天页打开一律隐藏；
     键盘弹起时同样隐藏（不再骑在键盘上方）。用 MutationObserver 监听页面显隐，不依赖各 switchNav 覆写的调用顺序。 */
  const PRIMARY = ['pageChats', 'pageWxdiscover', 'pageSettings'];
  function syncTabs() {
    /* (13) 登录门禁兜底：#appView 隐藏（未登录）时无条件收起标签。
       根因：.page 的 hidden 类不反映登录态（pageChats 初始无 hidden），旧逻辑在登录页误判「在主页」 */
    const appView = $('appView');
    const loggedIn = appView && !appView.classList.contains('hidden');
    let anyPrimary = false, anySub = false;
    document.querySelectorAll('.page').forEach(p => {
      if (p.classList.contains('hidden')) return;
      if (PRIMARY.includes(p.id)) anyPrimary = true; else anySub = true;
    });
    const cp = $('chatPanel');
    const chatOpen = cp && !cp.classList.contains('hidden');
    const pl = $('playerLayer');
    const playerOpen = pl && !pl.classList.contains('hidden');
    document.body.classList.toggle('tabs-off', !loggedIn || !(anyPrimary && !anySub && !chatOpen && !playerOpen));
  }
  const mo = new MutationObserver(syncTabs);
  document.querySelectorAll('.page, #chatPanel, #playerLayer, #appView, #authView').forEach(p => mo.observe(p, { attributes: true, attributeFilter: ['class'] }));
  /* (13) 键盘根因修复：旧监听用 window.innerHeight - vv.height 判定，在「键盘压缩布局」
     的机型（如 GT8）上 innerHeight 随键盘同步变小、差值≈0，反而把 focusin 刚加上的
     kb-open 抹掉 → 标签压住输入区。新规则：以 vv 历史最大高度为基线；输入聚焦期间只加不减。 */
  const vv = window.visualViewport;
  let vvBase = vv ? vv.height : 0;
  const inputFocused = () => { const a = document.activeElement; return !!a && /INPUT|TEXTAREA|SELECT/.test(a.tagName); };
  if (vv) vv.addEventListener('resize', () => {
    vvBase = Math.max(vvBase, vv.height);
    const kb = vvBase - vv.height > 120 || window.innerHeight - vv.height > 120;
    if (kb) document.body.classList.add('kb-open');
    else if (!inputFocused()) document.body.classList.remove('kb-open');
  });
  document.addEventListener('focusin', e => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) document.body.classList.add('kb-open'); });
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!inputFocused()) { document.body.classList.remove('kb-open'); if (vv) vvBase = vv.height; }
  }, 150));
  setInterval(syncTabs, 2000);
  syncTabs();

  /* ================= G. 热搜 ================= */
  window.trackHot = function (kind, key, action, title) {
    api('/api/f32/track', { method: 'POST', body: { kind, target_key: key, action, title: title || '' } }).catch(() => {});
  };
  function hotTag(r) {
    if (r.pinned) return '<span class="hot-tag pin">运营置顶</span>';
    if (r.is_new) return '<span class="hot-tag new">新</span>';
    if (r.trend === 'up') return '<span class="hot-tag up">↑ 升</span>';
    if (r.trend === 'down') return '<span class="hot-tag down">↓ 降</span>';
    if (r.rank <= 3) return '<span class="hot-tag hot">热</span>';
    return '';
  }
  function hotRow(r) {
    return `<div class="nz-row" style="animation-delay:${Math.min((r.rank || 1) * 40, 400)}ms" data-xcarg1="${esc(r.kind)}" data-xcarg2="${esc(r.target_key)}" data-xcarg3="${esc(r.title || '')}" onclick="goHot(this.dataset.xcarg1, this.dataset.xcarg2, this.dataset.xcarg3)">
      <span class="nz-rank r${Math.min(r.rank, 4)}">${r.rank}</span>
      <span class="nz-title">${esc(r.title || r.target_key)}</span>${hotTag(r)}
      <span class="nz-heat">🔥 ${r.heat >= 10000 ? (r.heat / 10000).toFixed(1) + '万' : r.heat}</span></div>`;
  }
  window.goHot = function (kind, key, title) {
    trackHot(kind, key, 'click', title);
    if (kind === 'stock') { closeModal(); switchNav('stock'); setTimeout(() => openStockDetail(key), 350); }
    else if (kind === 'moment') {
      const id = key.replace('moment:', '');
      api('/api/moments/detail/' + id).then(m => openModal('<h3>动态详情</h3>' + momentHtml(m))).catch(e => toast(uiErrText38(e)));
    } else if (kind === 'dish') {
      closeModal(); openDishDetail(key);
    } else if (kind === 'news') { closeModal(); openNewsF11(); }
    else if (kind === 'query') { const gs = $('globalSearch'); if (gs) { closeModal(); switchNav('chats'); gs.value = title; gs.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); } }
  };
  window.openHotSearch = async () => {
    const hot = await api('/api/f32/hot').catch(() => []);
    openModal(`<div class="nz-head"><span class="nz-head-ic">🔥</span><div><h3 style="margin:0;">小聊热搜</h3><div class="b-meta">站内真实行为实时计算 · 运营置顶会标注</div></div></div>
      <div class="af-search nz-search"><input id="hotKw" placeholder="搜股票 / 动态 / 菜品 / 用户"><button type="button" class="primary" onclick="doHotSearch()">搜索</button></div>
      <div id="hotResult"></div>
      <div class="nz-list">${(hot || []).map(hotRow).join('') || '<div class="empty-tip">暂无热搜数据，去逛逛就会有啦</div>'}</div>`);
    const inp = $('hotKw');
    if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') doHotSearch(); });
  };
  window.doHotSearch = async () => {
    const kw = $('hotKw').value.trim(); if (!kw) return;
    trackHot('query', 'q:' + kw, 'search', kw);
    const box = $('hotResult');
    box.innerHTML = '<div class="empty-tip">搜索中…</div>';
    const [stocks, dishes, users, moments] = await Promise.all([
      api('/api/stock/list?q=' + encodeURIComponent(kw) + '&page=1').catch(() => null),
      api('/api/merchant/dishes?q=' + encodeURIComponent(kw) + '&size=6').catch(() => null),
      api('/api/friends/search?keyword=' + encodeURIComponent(kw)).catch(() => []),
      api('/api/moments/discover?keyword=' + encodeURIComponent(kw)).catch(() => []),
    ]);
    const sec = (t, html) => html ? `<div class="group-head">${t}</div>${html}` : '';
    box.innerHTML =
      sec('📈 股票', (stocks && stocks.items || []).slice(0, 5).map(q => `<div class="board-item" style="display:flex; justify-content:space-between;" data-xcarg1="${esc(q.market)}" data-xcarg2="${esc(q.code)}" data-xcarg3="${esc(q.name)}" onclick="goHot('stock',this.dataset.xcarg1+':'+this.dataset.xcarg2,this.dataset.xcarg3)"><span><b>${esc(q.name)}</b> <span class="b-meta">${esc(q.code)}</span></span><span>${Y(q.price_cents)}</span></div>`).join('')) +
      sec('🍜 菜品', (dishes && dishes.items || []).map(d => `<div class="board-item" style="display:flex; justify-content:space-between;" data-xcarg1="${esc(d.dish_key)}" data-xcarg2="${esc(d.name)}" onclick="goHot('dish',this.dataset.xcarg1,this.dataset.xcarg2)"><span><b>${esc(d.name)}</b> <span class="b-meta">${esc(d.cuisine || d.category || '')}</span></span><span>${Y(d.flash ? d.flash.price_cents : d.price_cents)}</span></div>`).join('')) +
      sec('👥 用户', (users || []).slice(0, 5).map(u => `<div class="board-item" onclick="showProfile(${u.id})"><b>${esc(u.username)}</b> <span class="b-meta">数字ID ${u.id}</span></div>`).join('')) +
      sec('🌍 动态', (moments || []).slice(0, 4).map(m => `<div class="board-item" data-xcarg1="${esc(m.id)}" onclick="goHot('moment','moment:'+this.dataset.xcarg1,'')"><b>${esc(m.username || '')}</b>：${esc((m.content || '').slice(0, 50))}</div>`).join('')) ||
      '<div class="empty-tip">没搜到相关内容</div>';
  };

  /* ================= C3. 资讯（真实数据 + 实时推送） ================= */
  window.openNewsF11 = async () => {
    const [list, hot] = await Promise.all([api('/api/f10/news').catch(() => []), api('/api/f32/hot').catch(() => [])]);
    openModal(`<div class="nz-head"><span class="nz-head-ic">📰</span><div><h3 style="margin:0;">今日资讯</h3><div class="b-meta">行情真实异动 · 站内真实动态 · 官方发布，实时更新</div></div></div>
      ${(hot || []).length ? `<div class="nz-hotbox"><div class="nz-hotbox-t">🔥 正在热议</div>${hot.slice(0, 5).map(hotRow).join('')}</div>` : ''}
      <div class="nz-list">${(list || []).map((n, i) => `<div class="nz-news" style="animation-delay:${Math.min(i * 40, 400)}ms" ${n.ref ? `data-xcarg1="${esc(n.ref)}" data-xcarg2="${esc(n.title)}" onclick="goNewsRef(this.dataset.xcarg1, this.dataset.xcarg2)"` : ''}>
        <span class="nz-kind">${esc(n.kind)}</span>
        <div class="nz-news-main"><b>${esc(n.title)}</b>${n.body ? `<div class="b-meta">${esc(n.body)}</div>` : ''}<div class="b-meta">${new Date(n.at).toLocaleString('zh-CN')}</div></div>
        ${n.ref ? '<span class="nz-go">›</span>' : ''}</div>`).join('') || '<div class="empty-tip">暂无资讯</div>'}</div>`);
    window._newsOpen = true;
  };
  window.goNewsRef = function (ref, title) {
    const [kind, rest] = [ref.split(':')[0], ref.slice(ref.indexOf(':') + 1)];
    if (kind === 'stock') { trackHot('stock', rest, 'click', title); closeModal(); switchNav('stock'); setTimeout(() => openStockDetail(rest), 350); }
    else if (kind === 'moment') { trackHot('moment', ref, 'click', title); goHot('moment', ref, title); }
  };
  const _cm = closeModal;
  closeModal = function () { window._newsOpen = false; _cm(); };
  setInterval(() => {
    if (typeof socket !== 'undefined' && socket && !socket._newsBound32) {
      socket._newsBound32 = true;
      socket.on('news:new', n => { toast('📰 新资讯：' + (n.title || '')); if (window._newsOpen) openNewsF11(); });
    }
  }, 1500);

  /* ================= D. 音乐：曲库 + 上传 + 网易云式播放器 ================= */
  const MU = { list: [], idx: -1, mode: 'order', audio: null, lrcLines: [], song: null };
  function muAudio() {
    if (!MU.audio) {
      MU.audio = new Audio();
      MU.audio.preload = 'auto';
      MU.audio.addEventListener('ended', () => muNext(true));
      MU.audio.addEventListener('timeupdate', muTick);
      /* 播放稳定性：出错提示并自动下一首（连续失败 3 首停下防死循环）；缓冲时播放键转等待态 */
      MU.audio.addEventListener('error', () => {
        if (!MU.song) return;
        MU.errStreak = (MU.errStreak || 0) + 1;
        toast('⚠️ 这首歌播放失败' + (MU.errStreak < 3 ? '，自动切下一首' : ''));
        if (MU.errStreak < 3 && MU.list.length > 1) setTimeout(() => muNext(), 600);
      });
      MU.audio.addEventListener('playing', () => { MU.errStreak = 0; const b = $('plPlayBtn'); if (b && MU.audio && !MU.audio.paused) b.textContent = '⏸'; });
      MU.audio.addEventListener('waiting', () => { const b = $('plPlayBtn'); if (b) b.textContent = '⏳'; });
    }
    return MU.audio;
  }
  window.openMusicF11 = async () => {
    const songs = await api('/api/f32/songs').catch(() => []);
    MU.list = songs || [];
    openModal(`<h3>🎵 音乐</h3>
      <div class="b-meta">站内曲库：大家上传的歌都在这，点歌名播放；上传你自己的歌，让所有人听见</div>
      <div class="row" style="margin:8px 0;"><button class="primary small" onclick="openSongUpload()">⬆ 上传歌曲</button>
      ${MU.song ? '<button class="ghost small" onclick="openPlayer()">🎧 回到播放器</button>' : ''}</div>
      ${MU.list.map((s, i) => `<div class="board-item song-row ${MU.song && s.id === MU.song.id ? 'playing' : ''}" onclick="playSongAt(${i})">
        <span class="song-idx">${MU.song && s.id === MU.song.id ? '🎧' : i + 1}</span>
        <span class="grow"><b>${esc(s.title)}</b> <span class="b-meta">${esc(s.artist || '未知歌手')} · ${esc(s.uploader_name || '')} 上传</span>
        <div class="b-meta">▶ ${s.plays || 0} 次播放 · 💬 ${s.comment_count || 0}${s.has_lrc ? ' · 🎤 有歌词' : ''}</div></span>
        ${s.user_id === (me && me.id) ? `<button class="ghost small" onclick="event.stopPropagation(); delSong(${s.id})">删</button>` : ''}
        <button class="primary small">▶ 播放</button></div>`).join('') || '<div class="empty-tip">曲库还是空的，来上传第一首歌</div>'}`);
  };
  window.delSong = async (id) => {
    if (!await uiConfirm('删除这首歌？')) return;
    await api('/api/f32/songs/' + id, { method: 'DELETE' }).catch(e => toast(uiErrText38(e)));
    openMusicF11();
  };
  window.openSongUpload = () => {
    openModal(`<h3>⬆ 上传歌曲</h3>
      <div class="field"><label>音频文件（mp3 等，走文件上传通道，计入存储配额）</label><input type="file" id="suFile" accept="audio/*"></div>
      <div class="field"><label>歌名</label><input id="suTitle" placeholder="歌名"></div>
      <div class="field"><label>歌手</label><input id="suArtist" placeholder="歌手（可选）"></div>
      <div class="field"><label>歌词文件 .lrc（可选，选了自动读入；也可以直接粘贴 LRC 文本）</label><input type="file" id="suLrcFile" accept=".lrc,text/plain"></div>
      <div class="field"><label>LRC 同步歌词（可选）</label><textarea id="suLrc" rows="4" placeholder="[00:01.00]第一句歌词&#10;[00:05.00]第二句歌词"></textarea></div>
      <div class="row"><button class="primary" id="suGo">上传并加入曲库</button></div>
      <div class="b-meta">歌词会随播放逐行滚动高亮，就像网易云一样。</div>`);
    $('suFile').onchange = () => { const f = $('suFile').files[0]; if (f && !$('suTitle').value) $('suTitle').value = f.name.replace(/\.[^.]+$/, ''); };
    $('suLrcFile').onchange = async () => { const f = $('suLrcFile').files[0]; if (f) $('suLrc').value = await f.text(); };
    $('suGo').onclick = async () => {
      const f = $('suFile').files[0];
      if (!f) return toast('先选音频文件');
      if (!$('suTitle').value.trim()) return toast('填一下歌名');
      try {
        const up = await upload('file', f);
        const r = await api('/api/f32/songs', { method: 'POST', body: { title: $('suTitle').value.trim(), artist: $('suArtist').value.trim(), url: up.url, lrc: $('suLrc').value } });
        if (r && r.ok) { toast('🎵 已加入曲库'); openMusicF11(); }
      } catch (e) { toast(uiErrText38(e)); }
    };
  };
  function parseLrc(text) {
    const lines = [];
    (text || '').split('\n').forEach(ln => {
      const m = ln.match(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g);
      if (!m) return;
      const txt = ln.replace(/\[[^\]]+\]/g, '').trim();
      m.forEach(tag => {
        const g = /\[(\d+):(\d+)(?:[.:](\d+))?\]/.exec(tag);
        lines.push({ t: Number(g[1]) * 60 + Number(g[2]) + Number(g[3] || 0) / 100, txt });
      });
    });
    return lines.sort((a, b) => a.t - b.t);
  }
  window.playSongAt = async (i) => {
    const s = MU.list[i]; if (!s) return;
    MU.idx = i;
    const d = await api('/api/f32/songs/' + s.id + '/play', { method: 'POST', body: {} }).catch(() => null);
    if (!d) return;
    MU.song = { ...s, lrc: d.lrc };
    MU.lrcLines = parseLrc(d.lrc);
    const a = muAudio();
    a.src = d.url; a.play().catch(() => {});
    renderPlayer();
    closeModal();
  };
  window.openPlayer = () => { if (MU.song) renderPlayer(); };
  function renderPlayer() {
    const s = MU.song; if (!s) return;
    const layer = $('playerLayer');
    layer.classList.remove('hidden');
    document.body.classList.add('player-open');
    layer.innerHTML = `
      <div class="pl-top">
        <button class="pl-x" onclick="closePlayer()" title="收起播放器">‹</button>
        <div class="pl-title"><b>${esc(s.title)}</b><div class="b-meta">${esc(s.artist || '未知歌手')} · ${esc(s.uploader_name || '')} 上传</div></div>
        <button class="pl-x" onclick="closePlayer()" title="关闭">✕</button>
      </div>
      <div class="pl-disc-wrap"><div class="pl-disc ${muAudio().paused ? '' : 'spin'}" id="plDisc"><span>🎵</span></div></div>
      <div class="pl-lrc" id="plLrc">${MU.lrcLines.length ? MU.lrcLines.map((l, i) => `<div class="lrc-line" data-i="${i}">${esc(l.txt) || '···'}</div>`).join('') : '<div class="lrc-none">暂无歌词，上传时带上 .lrc 就能逐行滚动啦</div>'}</div>
      <div class="pl-prog">
        <span id="plCur">0:00</span>
        <input type="range" id="plSeek" min="0" max="1000" value="0">
        <span id="plDur">0:00</span>
      </div>
      <div class="pl-ctrl">
        <button class="pl-mode" id="plMode" onclick="cycleMuMode()" title="播放模式">${MU.mode === 'one' ? '🔂' : MU.mode === 'shuffle' ? '🔀' : '🔁'}</button>
        <button onclick="muPrev()">⏮</button>
        <button class="pl-play" id="plPlayBtn" onclick="muToggle()">${muAudio().paused ? '▶' : '⏸'}</button>
        <button onclick="muNext()">⏭</button>
        <button class="pl-mode" onclick="openMuList()" title="播放列表">☰</button>
      </div>
      <div class="pl-actions">
        <button class="ghost small" id="plCmtBtn" onclick="openSongComments(${s.id})">💬 评论（${s.comment_count || 0}）</button>
        <button class="ghost small" onclick="openMusicF11()">🎵 曲库</button>
      </div>
      <div id="plSheet"></div>`;
    $('plSeek').addEventListener('input', e => {
      const a = muAudio();
      if (a.duration) a.currentTime = a.duration * Number(e.target.value) / 1000;
    });
    muTick();
  }
  window.closePlayer = () => { $('playerLayer').classList.add('hidden'); document.body.classList.remove('player-open'); renderMiniPlayer(); syncTabs(); };
  function renderMiniPlayer() {
    let mp = $('miniPlayer');
    if (!MU.song) { if (mp) mp.remove(); return; }
    if (!mp) {
      mp = document.createElement('div'); mp.id = 'miniPlayer'; mp.className = 'mini-player';
      document.body.appendChild(mp);
    }
    mp.innerHTML = `<span class="mp-disc ${muAudio().paused ? '' : 'spin'}">🎵</span>
      <span class="grow" onclick="openPlayer()"><b>${esc(MU.song.title)}</b> <span class="b-meta">${esc(MU.song.artist || '')}</span></span>
      <button onclick="muToggle()">${muAudio().paused ? '▶' : '⏸'}</button>
      <button onclick="muNext()">⏭</button>
      <button onclick="stopMusic()">✕</button>`;
  }
  window.stopMusic = () => { const a = muAudio(); a.pause(); a.src = ''; MU.song = null; const mp = $('miniPlayer'); if (mp) mp.remove(); };
  window.muToggle = () => {
    const a = muAudio();
    if (a.paused) a.play().catch(() => {}); else a.pause();
    setTimeout(() => { const b = $('plPlayBtn'); if (b) b.textContent = a.paused ? '▶' : '⏸'; const d = $('plDisc'); if (d) d.classList.toggle('spin', !a.paused); renderMiniPlayer(); }, 60);
  };
  window.cycleMuMode = () => {
    MU.mode = MU.mode === 'order' ? 'one' : MU.mode === 'one' ? 'shuffle' : 'order';
    const b = $('plMode'); if (b) b.textContent = MU.mode === 'one' ? '🔂' : MU.mode === 'shuffle' ? '🔀' : '🔁';
    toast(MU.mode === 'one' ? '单曲循环' : MU.mode === 'shuffle' ? '随机播放' : '顺序播放');
  };
  window.muPrev = () => { if (MU.list.length) playSongAt((MU.idx - 1 + MU.list.length) % MU.list.length); };
  window.muNext = (auto) => {
    if (!MU.list.length) return;
    if (auto && MU.mode === 'one') { const a = muAudio(); a.currentTime = 0; a.play().catch(() => {}); return; }
    const n = MU.mode === 'shuffle' ? Math.floor(Math.random() * MU.list.length) : (MU.idx + 1) % MU.list.length;
    playSongAt(n);
  };
  window.openMuList = () => {
    openModal(`<h3>☰ 播放列表</h3>${MU.list.map((s, i) => `<div class="board-item song-row ${i === MU.idx ? 'playing' : ''}" onclick="closeModal(); playSongAt(${i})"><span class="grow"><b>${esc(s.title)}</b> <span class="b-meta">${esc(s.artist || '')}</span></span>${i === MU.idx ? '<span class="b-meta">正在播放</span>' : ''}</div>`).join('') || '<div class="empty-tip">暂无歌曲</div>'}`);
  };
  const songCmtHtml = (rows) => (rows || []).map(c => `<div class="pl-cmt"><b>${esc(c.username)}</b> <span class="b-meta">${new Date(c.created_at).toLocaleString('zh-CN')}</span><div>${esc(c.content)}</div></div>`).join('') || '<div class="empty-tip">还没有评论，来抢沙发</div>';
  window.openSongComments = async (id) => {
    const playerVisible = !$('playerLayer').classList.contains('hidden');
    if (playerVisible && $('plSheet')) {
      /* 播放器内原地评论：半屏层压在播放器上，评论不打断播放 */
      const rows = await api('/api/f32/songs/' + id + '/comments').catch(() => []);
      $('plSheet').innerHTML = `<div class="pl-sheet">
        <div class="pl-sheet-h"><b>💬 评论（${(rows || []).length}）</b><button class="pl-x" onclick="closePlSheet()">✕</button></div>
        <div class="pl-sheet-list">${songCmtHtml(rows)}</div>
        <div class="pl-sheet-bar"><input id="scText" placeholder="说说这首歌…" maxlength="300"><button class="primary" onclick="postSongComment(${id})">发表</button></div>
      </div>`;
      const inp = $('scText'); if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') postSongComment(id); });
      return;
    }
    const rows = await api('/api/f32/songs/' + id + '/comments').catch(() => []);
    openModal(`<h3>💬 歌曲评论</h3>
      ${songCmtHtml(rows)}
      <div class="field"><label>写评论</label><input id="scText" placeholder="说说这首歌"></div>
      <div class="row"><button class="primary" onclick="postSongComment(${id})">发表</button></div>`);
  };
  window.closePlSheet = () => { const sh = $('plSheet'); if (sh) sh.innerHTML = ''; };
  window.postSongComment = async (id) => {
    const inp = $('scText'); const v = inp ? inp.value.trim() : ''; if (!v) return;
    const r = await api('/api/f32/songs/' + id + '/comments', { method: 'POST', body: { content: v } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return; // 失败保留文本可重发
    if (MU.song && MU.song.id === id) MU.song.comment_count = (MU.song.comment_count || 0) + 1;
    const btn = $('plCmtBtn'); if (btn && MU.song) btn.textContent = `💬 评论（${MU.song.comment_count || 0}）`;
    openSongComments(id);
  };
  const fmtT = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function muTick() {
    const a = MU.audio; if (!a) return;
    const seek = $('plSeek');
    if (seek && a.duration) {
      seek.value = Math.round(a.currentTime / a.duration * 1000);
      $('plCur').textContent = fmtT(a.currentTime);
      $('plDur').textContent = fmtT(a.duration);
    }
    if (MU.lrcLines.length) {
      let cur = -1;
      MU.lrcLines.forEach((l, i) => { if (a.currentTime >= l.t) cur = i; });
      const box = $('plLrc');
      if (box && cur >= 0) {
        box.querySelectorAll('.lrc-line').forEach((el, i) => el.classList.toggle('active', i === cur));
        const act = box.querySelector('.lrc-line.active');
        if (act) box.scrollTo({ top: act.offsetTop - box.clientHeight / 2 + 14, behavior: 'smooth' });
      }
    }
  }
})();
