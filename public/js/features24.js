/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f24 前端：Live 实况照片（聊天/动态/头像/表情/漂流瓶/胶囊/情侣相册/群封面/精选/循环/连拍导出）
   + 彩蛋 ×10 + 搜索升级（聊天记录分区/最近好友/搜好友） + 添加好友显眼入口。
   live 资产 = 静图 + 短视频成对；发送/发布一律原图原视频，不压缩。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
  .live24 { position:relative; display:inline-block; max-width:230px; border-radius:14px; overflow:hidden; cursor:pointer; line-height:0; }
  .live24 img, .live24 video { width:100%; max-width:230px; border-radius:14px; display:block; }
  .live24 .live-badge { position:absolute; top:7px; right:7px; background:linear-gradient(135deg,#ff5c8a,#ff8a5c); color:#fff; font-size:10.5px; font-weight:700; letter-spacing:1.5px; padding:3px 8px; border-radius:99px; line-height:1.2; box-shadow:0 2px 8px rgba(255,92,138,.45); }
  .live24 .live-hint { position:absolute; left:7px; bottom:7px; background:rgba(10,14,22,.55); color:#eaf2fb; font-size:10.5px; padding:3px 8px; border-radius:99px; line-height:1.3; }
  .live-badge-abs { position:absolute; top:-4px; right:-8px; background:linear-gradient(135deg,#ff5c8a,#ff8a5c); color:#fff; font-size:9.5px; font-weight:700; letter-spacing:1px; padding:2px 6px; border-radius:99px; }
  #liveViewer24 { position:fixed; inset:0; z-index:260; background:rgba(8,12,20,.92); display:none; align-items:center; justify-content:center; flex-direction:column; padding:18px; }
  #liveViewer24.open { display:flex; }
  #liveViewer24 img, #liveViewer24 video { max-width:min(92vw,560px); max-height:66vh; border-radius:16px; }
  .egg-rain24 { position:fixed; inset:0; z-index:300; pointer-events:none; overflow:hidden; }
  .egg-rain24 span { position:absolute; top:-48px; animation:eggFall24 linear forwards; }
  @keyframes eggFall24 { to { transform:translateY(108vh) rotate(300deg); } }
  @keyframes dance24 { 0%,100%{transform:none} 20%{transform:translateY(-9px) rotate(-7deg)} 40%{transform:translateY(0) rotate(6deg)} 60%{transform:translateY(-6px) rotate(-4deg)} 80%{transform:translateY(0) rotate(3deg)} }
  .dance24 { animation:dance24 .55s ease-in-out 5; }
  .hl24 { background:#ffe58a; color:#5b4300; border-radius:3px; padding:0 2px; }
  .addfriend-big24 { display:block; width:100%; text-align:left; border:none; cursor:pointer; background:linear-gradient(135deg, var(--accent), #ff5c8a); color:#fff; font-size:16.5px; font-weight:700; letter-spacing:1px; padding:15px 16px; border-radius:16px; margin:4px 0 10px; box-shadow:0 6px 18px rgba(255,92,138,.28); }
  .recent-chip24 { display:inline-flex; flex-direction:column; align-items:center; gap:3px; margin:2px 7px 2px 0; cursor:pointer; font-size:11.5px; color:var(--muted); }
  .recent-chip24 img { width:42px; height:42px; border-radius:50%; }
  mark { background:#ffe58a; }`;
  document.head.appendChild(style);

  /* ================= Live 核心 ================= */
  window.liveVideoOf24 = extra => { try { const o = JSON.parse(extra || ''); return o && o.video ? o.video : ''; } catch { return ''; } };
  const loopOn = () => localStorage.getItem('xc_live_loop') === '1';
  window.livePlayerHtml24 = (img, video) => `
    <div class="live24" onpointerdown="pressLive24(event, this)" onpointerup="releaseLive24(this)" onpointerleave="releaseLive24(this)" onpointercancel="releaseLive24(this)" oncontextmenu="event.preventDefault()">
      <img loading="lazy" src="${esc(img || '')}">
      <video src="${esc(video || '')}" playsinline preload="metadata" muted style="display:none" ${loopOn() ? 'loop' : ''}></video>
      <span class="live-badge">● LIVE</span><span class="live-hint">长按播放 · 点按看大图</span>
    </div>`;
  /* round15 实况手势：长按（≥380ms）就地播放、松开即停回封面；短点按打开大图查看器 */
  window.pressLive24 = (e, el) => {
    e.stopPropagation();
    el._lpMoved = false;
    el._lpT = setTimeout(() => {
      el._lpOn = true;
      const v = el.querySelector('video'), img = el.querySelector('img');
      if (!v || !v.getAttribute('src')) return;
      v.loop = loopOn();
      img.style.display = 'none'; v.style.display = 'block';
      try { v.currentTime = 0; } catch {}
      v.play().catch(() => {});
    }, 380);
  };
  window.releaseLive24 = (el) => {
    clearTimeout(el._lpT);
    const v = el.querySelector('video'), img = el.querySelector('img');
    if (el._lpOn) {
      el._lpOn = false;
      if (v) { v.pause(); v.style.display = 'none'; }
      if (img) img.style.display = 'block';
      el._lpSuppressClick = true;
      setTimeout(() => { el._lpSuppressClick = false; }, 350);
    }
  };
  window.toggleLive24 = (e, el) => {
    e.stopPropagation();
    if (el._lpSuppressClick) return;
    const v = el.querySelector('video');
    openLiveViewer24(el.querySelector('img') ? el.querySelector('img').getAttribute('src') : '', v ? v.getAttribute('src') : '');
  };
  // 点按（未触发长按）→ 大图查看器：用 click 事件补上（长按后已被 suppress 拦截）
  document.addEventListener('click', (e) => {
    const el = e.target.closest && e.target.closest('.live24');
    if (el && !el._lpOn) toggleLive24(e, el);
  }, true);
  window.openLiveViewer24 = (img, video) => {
    let el = $('liveViewer24');
    if (!el) {
      el = document.createElement('div');
      el.id = 'liveViewer24';
      el.innerHTML = `<div id="lvStage24"></div>
        <div style="margin-top:14px; display:flex; gap:9px; flex-wrap:wrap; justify-content:center;">
          <button class="ghost" style="color:#dbe6f5; border-color:#3a4a61;" onclick="toggleLiveLoop24(this)">🔁 循环：<span id="lvLoopState24"></span></button>
          <button class="ghost" style="color:#dbe6f5; border-color:#3a4a61;" onclick="exportLiveFrames24()">🎞 连拍拼图导出</button>
          <button class="ghost" style="color:#dbe6f5; border-color:#3a4a61;" onclick="document.getElementById('liveViewer24').classList.remove('open')">关闭</button>
        </div>`;
      document.body.appendChild(el);
      el.addEventListener('click', e => { if (e.target === el) el.classList.remove('open'); });
    }
    window._lvPair24 = { img, video };
    $('lvStage24').innerHTML = `<video src="${esc(video)}" autoplay playsinline ${loopOn() ? 'loop' : ''} controls style="background:#000"></video>`;
    $('lvLoopState24').textContent = loopOn() ? '开' : '关';
    el.classList.add('open');
  };
  window.toggleLiveLoop24 = () => {
    localStorage.setItem('xc_live_loop', loopOn() ? '0' : '1');
    $('lvLoopState24').textContent = loopOn() ? '开' : '关';
    const v = document.querySelector('#lvStage24 video');
    if (v) v.loop = loopOn();
    toast(loopOn() ? '实况循环播放已开' : '实况循环播放已关');
  };
  /* ④ 连拍帧导出：每 0.5 秒抽一帧，共 6 帧拼图下载 */
  window.exportLiveFrames24 = async () => {
    const pair = window._lvPair24;
    if (!pair || !pair.video) return;
    toast('正在抽帧拼图…');
    try {
      const v = document.createElement('video');
      v.src = pair.video; v.muted = true; v.playsInline = true; v.preload = 'auto';
      await new Promise((r, j) => { v.onloadedmetadata = r; v.onerror = j; });
      const W = v.videoWidth || 480, H = v.videoHeight || 480;
      const cw = 320, ch = Math.round(cw * H / W);
      const c = document.createElement('canvas');
      c.width = cw * 3; c.height = ch * 2;
      const ctx = c.getContext('2d');
      const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 3;
      for (let i = 0; i < 6; i++) {
        const t = Math.min(dur - 0.05, 0.5 * (i + 1));
        await new Promise(r => { v.onseeked = r; v.currentTime = t; });
        ctx.drawImage(v, (i % 3) * cw, Math.floor(i / 3) * ch, cw, ch);
      }
      const a = document.createElement('a');
      a.download = 'live-frames.png';
      a.href = c.toDataURL('image/png');
      a.click();
      toast('连拍拼图已导出 🎞');
    } catch { toast('抽帧失败，这段视频可能不支持'); }
  };
  /* 选一对（静图+短视频）并原图上传 */
  window.pickLivePair24 = () => new Promise(resolve => {
    let imgF = null, vidF = null;
    openModal(`<h3>📸 选择实况照片</h3>
      <p class="b-meta">实况 = 一张静图 + 一段短视频（≤30 秒），原图原视频上传，不压缩。</p>
      <div class="m-row" style="justify-content:flex-start;">
        <label class="ghost">🖼 选静图<input type="file" id="lpImg24" accept="image/*" hidden></label><span id="lpImgName24" class="b-meta">未选</span>
      </div>
      <div class="m-row" style="justify-content:flex-start;">
        <label class="ghost">🎬 选短视频<input type="file" id="lpVid24" accept="video/*" hidden></label><span id="lpVidName24" class="b-meta">未选</span>
      </div>
      <div class="m-row"><button class="ghost" id="lpCancel24">取消</button><button class="primary" id="lpOk24">上传并使用</button></div>`);
    $('lpImg24').onchange = e => { imgF = e.target.files[0] || null; $('lpImgName24').textContent = imgF ? imgF.name : '未选'; };
    $('lpVid24').onchange = e => { vidF = e.target.files[0] || null; $('lpVidName24').textContent = vidF ? vidF.name : '未选'; };
    $('lpCancel24').onclick = () => { closeModal(); resolve(null); };
    $('lpOk24').onclick = async () => {
      if (!imgF || !vidF) { toast('静图和短视频都要选'); return; }
      try {
        toast('原图上传中…');
        const d1 = await upload('image', imgF);           // 原图：不走 compressByTier
        const d2 = await upload('video', vidF);
        closeModal();
        resolve({ image: d1.url, video: d2.url });
      } catch (err) { toast(err.message || '上传失败'); }
    };
  });

  /* 聊天里的 live 消息渲染（包装 renderMsg 链的最后一环） */
  const _rm24 = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm24(m);
    try {
      if (m && m.type === 'live' && row && row.querySelector) {
        const b = row.querySelector('.bubble');
        if (b) b.innerHTML = livePlayerHtml24(m.content, liveVideoOf24(m.extra));
      }
      if (m && m.type === 'capsule' && row && row.querySelector) {
        const b = row.querySelector('.bubble');
        if (b && !b.querySelector('.capsule-live-chip')) {
          const chip = document.createElement('button');
          chip.className = 'ghost small capsule-live-chip';
          chip.style.marginTop = '6px';
          chip.textContent = '📸 实况附件';
          chip.onclick = async () => {
            const d = await api('/api/f24/capsule-live/' + m.id).catch(err => { toast(err.message); return null; });
            if (!d) return;
            if (!d.has_live) { toast('这颗胶囊没有实况附件'); return; }
            if (d.locked) { toast('胶囊还没解锁，' + fmtTime(d.unlock_at) + ' 后可看'); return; }
            openLiveViewer24(d.image, d.video);
          };
          b.appendChild(document.createElement('br'));
          b.appendChild(chip);
        }
      }
    } catch {}
    return row;
  };

  /* 动态里的 live 渲染 */
  const _mh24 = momentHtml;
  momentHtml = function (m) {
    let h = _mh24(m);
    if (m && m.live_video) {
      const still = (m.images && m.images[0]) || m.cover || '';
      if (still) h = h.replace(`<img loading="lazy" src="${esc(still)}"`, `<img loading="lazy" style="display:none" src="${esc(still)}"`);
      const block = `<div style="margin-top:8px;">${livePlayerHtml24(still, m.live_video)}</div>`;
      const idx = h.indexOf('<div class="moment-actions">');
      if (idx > 0) h = h.slice(0, idx) + block + h.slice(idx);
    }
    return h;
  };

  /* 发布动态时把实况对并入 body（包装 api，仅拦截 POST /api/moments） */
  const _api24 = api;
  api = async function (path, opts = {}) {
    if (path === '/api/moments' && opts.method === 'POST' && window._momentLive24) {
      const pair = window._momentLive24;
      opts = { ...opts, body: { ...(opts.body || {}), liveVideo: pair.video, images: [pair.image, ...((opts.body && opts.body.images) || [])] } };
      const r = await _api24(path, opts);
      window._momentLive24 = null;
      return r;
    }
    return _api24(path, opts);
  };
  const _rmm24 = renderMomentMedia;
  renderMomentMedia = function () {
    _rmm24();
    if (window._momentLive24) {
      const pv = $('momentMediaPreview');
      if (pv) pv.innerHTML += `<span class="preview" style="margin-left:6px;">📸 已选实况（点发布生效）<a href="#" onclick="window._momentLive24=null; renderMomentMedia(); return false;">移除</a></span>`;
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    // 聊天工具栏：实况按钮
    const tools = document.querySelector('.composer-tools');
    if (tools && !$('btnLive24')) {
      const b = document.createElement('button');
      b.id = 'btnLive24'; b.title = '发实况照片（Live）'; b.innerHTML = ic20('camera', 16);
      b.onclick = async () => {
        if (!currentChat) { toast('先打开一个会话'); return; }
        const pair = await pickLivePair24();
        if (pair) sendPayload({ type: 'live', content: pair.image, extra: JSON.stringify({ video: pair.video }) });
      };
      tools.appendChild(b);
    }
    // 动态发布：实况按钮
    const prow = document.querySelector('.publish-row');
    if (prow && !$('btnMomentLive24')) {
      const b = document.createElement('button');
      b.id = 'btnMomentLive24'; b.className = 'ghost small'; b.innerHTML = ic20('camera', 13) + ' 实况';
      b.onclick = async () => { const pair = await pickLivePair24(); if (pair) { window._momentLive24 = pair; renderMomentMedia(); toast('实况已加入，点发布生效'); } };
      prow.insertBefore(b, prow.lastElementChild);
    }
    // 设置页：实况头像（独立一行 #liveAvatarRow，不再和更换头像挤同一行）
    const arow = $('liveAvatarRow') || document.querySelector('.avatar-row');
    if (arow && !$('btnLiveAvatar24')) {
      const b = document.createElement('button');
      b.id = 'btnLiveAvatar24'; b.className = 'ghost small'; b.innerHTML = ic20('camera', 13) + ' 设实况头像';
      b.onclick = async () => {
        const pair = await pickLivePair24();
        if (!pair) return;
        const d = await api('/api/f24/live/avatar', { method: 'PUT', body: pair }).catch(e => { toast(uiErrText38(e)); return null; });
        if (d) { me.avatar = d.avatar; const si = $('setAvatar'); if (si) si.src = avatarUrlRaw(d.avatar, me.username); toast('实况头像已设置，主页点头像可播放'); }
      };
      arow.appendChild(b);
    }
    // 设置页版本号（彩蛋 ④ 的落点）
    const ps = $('pageSettings');
    if (ps && !$('verFoot24')) {
      const f = document.createElement('div');
      f.id = 'verFoot24';
      f.style.cssText = 'text-align:center; color:var(--muted); font-size:12px; padding:16px 0 4px; cursor:pointer;';
      f.textContent = '小聊 ' + ((window.__XC_VERSION__ && window.__XC_VERSION__.name) ? 'v' + window.__XC_VERSION__.name : '正式版');
      ps.appendChild(f);
      let taps = [];
      f.addEventListener('click', () => {
        const t = Date.now();
        taps = taps.filter(x => t - x < 2500); taps.push(t);
        if (taps.length >= 7) { taps = []; openDevPanel24(); }
        else if (taps.length >= 4) toast('再点 ' + (7 - taps.length) + ' 次有惊喜');
      });
    }
    // 聊天列表右上角「＋」菜单（会话侧栏工具行）
    const trow = document.querySelector('.tool-row');
    if (trow && !$('btnPlus24')) {
      const b = document.createElement('button');
      b.id = 'btnPlus24'; b.className = 'ghost small'; b.textContent = '＋';
      b.onclick = () => openModal(`<h3>快捷操作</h3>
        <div class="m-row" style="justify-content:flex-start;"><button class="primary" onclick="closeModal(); openAddFriend24()">➕ 添加好友</button></div>
        <div class="m-row" style="justify-content:flex-start;"><button class="ghost" onclick="closeModal(); document.getElementById('btnNewGroup').click()">👥 创建群聊</button>
        <button class="ghost" onclick="closeModal(); ${window.openScanF13 ? 'openScanF13()' : "toast('扫一扫在工具箱里')"}">📷 扫一扫</button></div>
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
      trow.appendChild(b);
    }
  });

  /* ① 资料页实况头像：角标 + 点播 */
  const _sp24 = showProfile;
  showProfile = async function (uid) {
    await _sp24(uid);
    try {
      const u = await api('/api/auth/users/' + uid).catch(() => null);
      const card = $('profileCard');
      if (u && u.live_video && card) {
        const img = card.querySelector('.p-head img.avatar');
        if (img) {
          const holder = document.createElement('span');
          holder.style.cssText = 'position:relative; display:inline-block; flex:none;';
          img.replaceWith(holder);
          holder.appendChild(img);
          const badge = document.createElement('span');
          badge.className = 'live-badge-abs'; badge.textContent = '● LIVE';
          holder.appendChild(badge);
          img.style.cursor = 'pointer';
          img.title = '点我播放实况头像';
          img.onclick = () => openLiveViewer24(u.avatar, u.live_video);
        }
      }
      // 彩蛋 ⑧：主页背景连点 3 次 → 隐藏星空主题
      if (card && !card.dataset.eggBg24) {
        card.dataset.eggBg24 = '1';
        let hits = [];
        card.addEventListener('click', e => {
          if (!e.target.closest || !e.target.closest('.p-head')) return;
          const t = Date.now();
          hits = hits.filter(x => t - x < 1200); hits.push(t);
          if (hits.length >= 3) { hits = []; applyEggStar24(); }
        });
      }
    } catch {}
  };
  window.applyEggStar24 = () => {
    const vars = { '--bg': '#070d1f', '--panel': '#101a33', '--panel2': '#0b1428', '--text': '#e8efff', '--text2': '#93a7d4', '--muted': '#93a7d4', '--accent': '#8ab6ff', '--bubble-me': '#1d3465', '--bubble-me-text': '#e8efff', '--brand': '#8ab6ff' };
    Object.entries(vars).forEach(([k, v]) => document.documentElement.style.setProperty(k, v));
    localStorage.setItem('xc_theme2', 'egg-star');
    toast('🌌 隐藏主题「星空」已开启（主题中心可恢复默认）');
  };
  if (localStorage.getItem('xc_theme2') === 'egg-star') setTimeout(() => { if (localStorage.getItem('xc_theme2') === 'egg-star') applyEggStar24(); }, 900);

  /* ================= 玩法：表情 / 群封面 / 情侣相册 / 漂流瓶 / 胶囊 / 精选 ================= */
  // ② 实况表情包：表情面板「我的表情包」里 live 表情点发 live 消息，并加「＋实况」入口
  const _rsp24 = renderStickerPanel;
  renderStickerPanel = async function (kw) {
    await _rsp24(kw);
    try {
      if (typeof stkTab === 'undefined' || stkTab !== 'pack') return;
      const list = await api('/api/stickers').catch(() => []);
      const grid = document.querySelector('#emojiPanel .stk-grid-pack');
      if (!grid) return;
      list.filter(s => s.stype === 'live').forEach(s => {
        const img = grid.querySelector(`img[src="${esc(s.url)}"]`);
        const tile = img && img.closest('.stk-tile');
        if (tile) {
          tile.onclick = () => { sendPayload({ type: 'live', content: s.url, extra: JSON.stringify({ video: s.video }) }); $('emojiPanel').classList.add('hidden'); };
          tile.title = '实况表情';
          const bd = document.createElement('span');
          bd.className = 'live-badge-abs'; bd.textContent = 'LIVE';
          tile.style.position = 'relative'; tile.appendChild(bd);
        }
      });
      const add = document.createElement('label');
      add.className = 'stk-tile add'; add.textContent = '📸';
      add.title = '添加实况表情';
      add.onclick = async () => {
        const pair = await pickLivePair24();
        if (!pair) return;
        await api('/api/f24/live/sticker', { method: 'POST', body: { url: pair.image, video: pair.video } }).catch(e => toast(uiErrText38(e)));
        toast('实况表情已添加 📸');
        renderStickerPanel();
      };
      grid.appendChild(add);
    } catch {}
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  // ⑧ 群实况封面：群详情顶部展示 + 管理员设置入口
  const _sgi24 = showGroupInfo;
  showGroupInfo = async function (gid) {
    await _sgi24(gid);
    try {
      const d = await api('/api/f24/live/group/' + gid).catch(() => null);
      const box = $('modalBox');
      if (!box) return;
      const div = document.createElement('div');
      div.style.marginBottom = '10px';
      div.innerHTML = (d && d.live_video ? `<div style="margin-bottom:8px;">${livePlayerHtml24(d.avatar, d.live_video)}</div>` : '') +
        `<button class="ghost small" id="gLiveCover24">📸 设实况群封面（群主/管理员）</button>`;
      box.insertBefore(div, box.firstChild);
      $('gLiveCover24').onclick = async () => {
        const pair = await pickLivePair24();
        if (!pair) return;
        const r = await api('/api/f24/live/group/' + gid, { method: 'PUT', body: pair }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { toast('群实况封面已设置'); showGroupInfo(gid); loadGroups(); }
      };
    } catch {}
  };

  // ⑦ 情侣相册支持 live
  const _ocp24 = window.openCouplePhotos;
  window.openCouplePhotos = async function () {
    await _ocp24();
    try {
      const rows = await api('/api/couple/photos').catch(() => []);
      const box = $('modalBox');
      if (!box) return;
      (rows || []).filter(p => p.video).forEach(p => {
        const img = box.querySelector(`img[src="${esc(p.url)}"]`);
        if (img) {
          img.style.cursor = 'pointer';
          img.onclick = () => openLiveViewer24(p.url, p.video);
          const bd = document.createElement('span');
          bd.className = 'live-badge-abs'; bd.textContent = 'LIVE';
          img.parentElement.style.position = 'relative';
          img.parentElement.appendChild(bd);
        }
      });
      const file = $('couplePhotoFile');
      if (file && file.parentElement && !$('coupleLiveBtn24')) {
        const b = document.createElement('button');
        b.id = 'coupleLiveBtn24'; b.className = 'ghost'; b.textContent = '📸 传实况';
        b.onclick = async () => {
          const pair = await pickLivePair24();
          if (!pair) return;
          const r = await api('/api/couple/photo', { method: 'POST', body: { url: pair.image, video: pair.video } }).catch(e => { toast(uiErrText38(e)); return null; });
          if (r) { toast('实况已加入情侣相册 💑'); window.openCouplePhotos(); }
        };
        file.parentElement.appendChild(b);
      }
    } catch {}
  };

  // ⑤⑥ 工具箱：实况漂流瓶 / 实况时光胶囊
  const _ot24 = openTools;
  openTools = function () {
    _ot24();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b1 = document.createElement('button'); b1.className = 'ghost'; b1.textContent = '🍾 实况漂流瓶';
    b1.onclick = openLiveBottle24;
    const b2 = document.createElement('button'); b2.className = 'ghost'; b2.textContent = '⏳ 实况胶囊';
    b2.onclick = openLiveCapsule24;
    box.appendChild(b1); box.appendChild(b2);
  };
  window.openLiveBottle24 = () => {
    openModal(`<h3>🍾 实况漂流瓶</h3>
      <textarea id="lbTxt24" rows="3" placeholder="写点什么放进瓶子里…" style="width:100%;"></textarea>
      <div class="m-row" style="justify-content:flex-start;"><button class="ghost small" id="lbAttach24">📸 附实况（可选）</button><span id="lbPair24" class="b-meta"></span></div>
      <div class="m-row"><button class="ghost" onclick="pickLiveBottle24()">捞一个瓶子</button><button class="primary" id="lbThrow24">扔出去</button></div>
      <div id="lbResult24"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('lbAttach24').onclick = async () => {
      const pair = await pickLivePair24();
      openLiveBottle24._pair = pair;
      openLiveBottle24(); // 选图弹窗覆盖了本弹窗，重开并恢复状态
      if (pair) { const s = $('lbPair24'); if (s) s.textContent = '已附实况 📸'; }
    };
    $('lbThrow24').onclick = async () => {
      const content = $('lbTxt24').value.trim();
      if (!content) { toast('瓶子里得写点什么'); return; }
      const r = await api('/api/f4/bottles/throw', { method: 'POST', body: { content, live: openLiveBottle24._pair || undefined } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('瓶子漂走了 🍾'); openLiveBottle24._pair = null; closeModal(); }
    };
  };
  window.pickLiveBottle24 = async () => {
    const d = await api('/api/f4/bottles/pick', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    const box = $('lbResult24'); if (!box) return;
    if (!d || !d.bottle) { box.innerHTML = '<p class="b-meta">海里暂时没有瓶子</p>'; return; }
    box.innerHTML = `<div class="board-item" style="margin-top:10px;">${esc(d.bottle.content)}<div class="b-meta">${fmtTime(d.bottle.created_at)}</div></div>` +
      (d.bottle.live_video ? `<div style="margin-top:8px;">${livePlayerHtml24(d.bottle.live_image, d.bottle.live_video)}</div>` : '');
  };
  window.openLiveCapsule24 = () => {
    const opts = (friendsData.friends || []).map(f => `<option value="${f.friend_id}">${esc(f.remark || f.username)}</option>`).join('');
    openModal(`<h3>⏳ 实况时光胶囊</h3>
      <div class="field"><label>送给</label><select id="lcTo24" style="width:100%;">${opts}</select></div>
      <div class="field"><label>几小时后解锁</label><input id="lcHours24" type="number" value="24" min="1" max="8760"></div>
      <textarea id="lcTxt24" rows="3" placeholder="写给未来的一句话…" style="width:100%;"></textarea>
      <div class="m-row" style="justify-content:flex-start;"><button class="ghost small" id="lcAttach24">📸 附实况（可选）</button><span id="lcPair24" class="b-meta"></span></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="lcSend24">封存胶囊</button></div>`);
    $('lcAttach24').onclick = async () => {
      const pair = await pickLivePair24();
      openLiveCapsule24._pair = pair;
      openLiveCapsule24();
      if (pair) { const s = $('lcPair24'); if (s) s.textContent = '已附实况 📸'; }
    };
    $('lcSend24').onclick = async () => {
      const to = Number($('lcTo24').value), hours = Number($('lcHours24').value || 24), content = $('lcTxt24').value.trim();
      if (!to || !content) { toast('收件人和内容都要填'); return; }
      const r = await api('/api/f24/capsule-live/send', { method: 'POST', body: { to, content, unlockAt: Date.now() + hours * 3600000, live: openLiveCapsule24._pair || undefined } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('胶囊已封存 ⏳'); openLiveCapsule24._pair = null; closeModal(); }
    };
  };

  // ⑩ 实况精选入口（发现页 + 功能广场）—— round15 补齐发布链：选封面+短片 → 服务端截约 3 秒 → 配文发布，全程在本页完成
  window.openLiveTop24 = async () => {
    const rows = await api('/api/f24/live/top').catch(() => []);
    openModal('<h3>📸 实况精选</h3>' +
      '<div class="b-meta" style="margin-bottom:8px;">实况 = 一张封面图 + 约 3 秒短片，长按任意实况即可播放。站内实况为图+短片配对格式，与手机相册的原生实况格式不同。</div>' +
      ((rows && rows.length) ? rows.map(m => `
      <div class="board-item"><b>${esc(m.username || '')}</b> <span class="b-meta">❤️ ${m.likeCount || 0} · ${fmtTime(m.created_at)}</span>
      <div>${esc(m.content || '')}</div><div style="margin-top:6px;">${livePlayerHtml24((m.images && m.images[0]) || '', m.live_video)}</div></div>`).join('')
      : '<p class="b-meta">还没有实况动态，来发第一条吧</p>') +
      `<div class="field" style="margin-top:10px;"><label>发布实况：写一句文案</label><input id="ltTxt24" placeholder="这一刻，想说点什么"></div>
       <div id="ltPair24" class="b-meta" style="margin:4px 0;">还没选封面图和短片</div>
       <div class="row"><button class="ghost" id="ltPick24">选封面 + 短片</button><button class="primary" id="ltPub24">发布实况</button></div>
       <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    let pair = null;
    $('ltPick24').onclick = async () => {
      const p = await pickLivePair24();
      if (p) { pair = p; const s = $('ltPair24'); if (s) s.textContent = '已选好封面和短片，点「发布实况」即可'; openLiveTop24Keep(pair); }
    };
    // pickLivePair24 会用它自己的弹窗覆盖本弹窗：选完后重开精选并恢复已选状态
    function openLiveTop24Keep(p) {
      setTimeout(async () => {
        await openLiveTop24();
        const s = $('ltPair24'); if (s) s.textContent = '已选好封面和短片，点「发布实况」即可';
        const b = $('ltPub24'); if (b) b.onclick = () => publishLiveTop24(p);
        const pk = $('ltPick24'); if (pk) pk.onclick = async () => { const p2 = await pickLivePair24(); if (p2) openLiveTop24Keep(p2); };
      }, 60);
    }
    $('ltPub24').onclick = () => publishLiveTop24(pair);
  };
  window.publishLiveTop24 = async (pair) => {
    if (!pair) { toast('先点「选封面 + 短片」选好素材'); return; }
    const txtEl = $('ltTxt24');
    const content = txtEl ? txtEl.value.trim() : '';
    const btn = $('ltPub24'); if (btn) { btn.disabled = true; btn.textContent = '发布中…'; }
    try {
      const tr = await api('/api/f24/live/trim', { method: 'POST', body: { video: pair.video } }).catch(() => null);
      const video = (tr && tr.url) || pair.video;
      if (tr && tr.trimmed === false && tr.note) toast(tr.note);
      const r = await api('/api/moments', { method: 'POST', body: { content, images: [pair.image], liveVideo: video, visibility: 'public' } });
      if (r) { toast('📸 实况已发布，大家都能在实况精选看到'); openLiveTop24(); }
    } catch (e) { toast(e.message || '发布失败'); if (btn) { btn.disabled = false; btn.textContent = '发布实况'; } }
  };
  /* fix1298 旧轮询找不存在的 .wx-entries 永不注入空转,已删（实况精选静态入口在发现页） */

  /* ================= 彩蛋 ×10 ================= */
  window.emojiRain24 = (chars, n = 26) => {
    const box = document.createElement('div');
    box.className = 'egg-rain24';
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.textContent = chars[Math.floor(Math.random() * chars.length)];
      s.style.left = Math.random() * 96 + 'vw';
      s.style.fontSize = (20 + Math.random() * 22) + 'px';
      s.style.animationDuration = (2.4 + Math.random() * 2.2) + 's';
      s.style.animationDelay = (Math.random() * 0.7) + 's';
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 5600);
  };
  /* (37·O) 聊天场景庆祝粒子已按用户要求移除：原「发送 xiaochat/520/开饭了触发 emoji 雨」
     的 sendPayload 包装在此下线——聊天页不再因发送关键词冒出满屏粒子。
     emojiRain24 本身保留给非聊天场景（如彩蛋页手动触发）；彩票中奖庆祝（features29）不动。 */
  // ③ 摇一摇 → 时光机
  let lastShake24 = 0, lastAccel24 = 0;
  window.addEventListener('devicemotion', e => {
    if (!me) return;
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const mag = Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.z);
    const t = Date.now();
    if (mag > 55 && lastAccel24 > 40 && t - lastShake24 > 4000) { lastShake24 = t; openTimeMachine24(); }
    lastAccel24 = mag;
  });
  window.openTimeMachine24 = async () => {
    const list = await api('/api/moments/user/' + me.id).catch(() => []);
    const arr = Array.isArray(list) ? list : (list.list || []);
    const old = arr.filter(m => Date.now() - m.created_at > 90 * 86400000);
    if (old.length) {
      const m = old[Math.floor(Math.random() * old.length)];
      openModal(`<h3>🕰 时光机</h3><p class="b-meta">摇一摇把你带回了 ${fmtDay(m.created_at)}：</p><div class="board-item">${esc(m.content || '')}<div class="b-meta">${fmtDateTime(m.created_at)}</div></div><div class="m-row"><button class="ghost" onclick="closeModal()">回到现在</button></div>`);
    } else {
      const days = Math.max(1, Math.floor((Date.now() - (me.created_at || Date.now())) / 86400000));
      openModal(`<h3>🕰 时光机</h3><div class="board-item">你还没有三个月前的动态。<br>不过值得纪念：你于 <b>${fmtDay(me.created_at || Date.now())}</b> 来到小聊，已经陪伴小聊 <b>${days}</b> 天啦 🐧</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    }
  };
  // ④ 开发者小面板
  window.openDevPanel24 = () => {
    let bytes = 0;
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); bytes += k.length + (localStorage.getItem(k) || '').length; } } catch {}
    const sock = (typeof socket !== 'undefined' && socket) ? (socket.connected ? '🟢 已连接' : '🔴 未连接') : '未知';
    openModal(`<h3>🛠 开发者小面板</h3>
      <div class="board-item">版本：小聊 ${esc((window.__XC_VERSION__ && window.__XC_VERSION__.name) ? 'v' + window.__XC_VERSION__.name : '正式版')}<br>本地缓存：约 ${(bytes / 1024).toFixed(1)} KB（${localStorage.length} 项）<br>Socket：${sock}<br>当前主题：${esc(localStorage.getItem('xc_theme2') || '默认')}<br>UA：<span style="font-size:11px;">${esc(navigator.userAgent)}</span></div>
      <div class="m-row"><button class="ghost" onclick="localStorage.removeItem('xc_theme2'); location.reload();">重置主题并刷新</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  // ⑤ 搜索框输入 zhongli 直达彩蛋页
  document.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'globalSearch' && e.key === 'Enter' && e.target.value.trim() === 'zhongli' && window.openEgg) {
      setTimeout(() => { closeModal(); openEgg(); }, 60);
    }
  });
  // ⑥ 每日幸运签 + ⑩ 生日烟花（登录后各判定一次）
  let eggBoot24 = false;
  const eggBootTimer = setInterval(async () => {
    if (!me || eggBoot24) return;
    eggBoot24 = true;
    clearInterval(eggBootTimer);
    try {
      const d = await api('/api/f24/lucky-sign').catch(() => null);
      if (d && d.hit) {
        /* (34) 弹窗抢占修复：幸运签是单例 modal 的迟到覆盖者——用户刚点开 SVIP 中心等弹窗时
           它会把当前弹窗顶掉（真机慢网络下窗口长达数秒，表现为「点开就闪退」）。
           改为：当前已有弹窗打开时不抢占，延迟重试几次，仍有弹窗则本次会话不再弹。 */
        let tries24 = 0;
        const showSign24 = () => {
          const mask = document.getElementById('modalMask');
          const busy = mask && !mask.classList.contains('hidden');
          if (busy && tries24 < 3) { tries24++; setTimeout(showSign24, 4000); return; }
          if (busy) return;
          openModal(`<h3>🧧 今日幸运签</h3><div style="text-align:center; padding:8px 0;"><div style="font-size:52px;">🍀</div><p>出门见喜，宜聊天、宜发实况！</p><p class="b-meta">幸运奖励：成长值 +5 已到账</p></div><div class="m-row"><button class="primary" onclick="closeModal()">收下好运</button></div>`);
        };
        showSign24();
      }
    } catch {}
    try {
      const b = String(me.birthday || '');
      const md = b.length >= 10 ? b.slice(5) : '';
      const today = new Date();
      const tmd = String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
      if (md && md === tmd && localStorage.getItem('xc_bday24') !== tmd) {
        localStorage.setItem('xc_bday24', tmd);
        /* (37·O) 生日烟花雨移除（原 🎆🎇 emoji 雨会在登录后数秒落到用户正打开的聊天页上，
           表现为「打开聊天界面突然冒烟花」）：只保留生日祝福 toast，不再放粒子。 */
        setTimeout(() => toast('🎂 生日快乐，' + me.username + '！小聊祝你新的一岁闪闪发光'), 600);
      }
    } catch {}
  }, 1500);
  // ⑨ 企鹅长按 2 秒跳舞
  setInterval(() => {
    document.querySelectorAll('img[src*="mascot"]').forEach(img => {
      if (img.dataset.dance24) return;
      img.dataset.dance24 = '1';
      let timer = null;
      img.addEventListener('pointerdown', () => { timer = setTimeout(() => { img.classList.remove('dance24'); void img.offsetWidth; img.classList.add('dance24'); }, 2000); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => img.addEventListener(ev, () => { if (timer) clearTimeout(timer); }));
    });
  }, 2500);

 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  /* ================= 搜索升级 ================= */
  const hl24 = (text, kw) => {
    const s = esc(String(text || ''));
    if (!kw) return s;
    const k = esc(kw);
    return s.split(k).join(`<span class="hl24">${k}</span>`);
  };
  window.openSearch24 = async kw => {
    kw = String(kw || '').trim();
    if (!kw) return;
    const [msgs, users, groups, moments] = await Promise.all([
      api('/api/f24/search/messages?q=' + encodeURIComponent(kw)).catch(() => ({ list: [] })),
      api('/api/friends/search?keyword=' + encodeURIComponent(kw)).catch(() => []),
      api('/api/groups/search?keyword=' + encodeURIComponent(kw)).catch(() => []),
      api('/api/moments/discover?keyword=' + encodeURIComponent(kw)).catch(() => []),
    ]);
    const myFr = (friendsData.friends || []).filter(f => (f.username || '').includes(kw) || (f.remark || '').includes(kw));
    openModal(`<h3>搜索「${esc(kw)}」</h3>
      <div class="group-head">💬 聊天记录（${msgs.total || (msgs.list || []).length}）</div>
      <div class="search-result">${(msgs.list || []).map(r => `
        <div class="list-item" style="cursor:pointer;" data-xcarg1="${esc(r.kind)}" onclick="closeModal(); jumpToSearchMsg24(this.dataset.xcarg1, ${r.conv_id}, ${r.msg_id})">
          <div class="grow"><div class="name">${esc(r.conv_name || '')} <span class="preview">${r.kind === 'group' ? '群聊' : '私聊'}</span></div>
          <div class="preview">${esc(r.from_name || '')}：${hl24(r.snippet, kw)}</div></div>
          <div class="time">${fmtTime(r.created_at)}</div>
        </div>`).join('') || '<div class="preview">无</div>'}</div>
      <div class="group-head">👥 好友</div>
      <div class="search-result">${myFr.map(f => `
        <div class="list-item"><img class="avatar" src="${avatarUrl(f.avatar, f.username)}">
          <div class="grow"><div class="name">${hl24(f.remark || f.username, kw)}</div><div class="preview">${esc(f.signature || '')}</div></div>
          <button class="primary small" onclick="closeModal(); openChat('private', ${f.friend_id})">发消息</button></div>`).join('') || '<div class="preview">无</div>'}</div>
      <div class="group-head">🧑‍🤝‍🧑 用户（可加好友）</div>
      <div class="search-result">${(users || []).map(u => `
        <div class="list-item"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}">
          <div class="grow"><div class="name">${hl24(u.username, kw)}</div><div class="preview">${u.custom_id ? '小聊号 ' + esc(u.custom_id) + ' · ' : ''}数字ID ${u.id}</div></div>
          <button class="ghost small" onclick="showProfile(${u.id})">资料</button>
          <button class="primary small" data-af-add="${u.id}" onclick="addFriend(${u.id})">加好友</button></div>`).join('') || '<div class="preview">无</div>'}</div>
      <div class="group-head">👥 群组</div>
      <div class="search-result">${(groups || []).map(g => `
        <div class="list-item"><img class="avatar" src="${avatarUrl(g.avatar, g.name)}">
          <div class="grow"><div class="name">${hl24(g.name, kw)}</div><div class="preview">群号 ${g.id} · ${g.member_count} 人</div></div>
          <button class="primary small" onclick="joinGroup(${g.id})">加入</button></div>`).join('') || '<div class="preview">无</div>'}</div>
      <div class="group-head">🌍 动态</div>
      <div class="search-result">${(moments || []).slice(0, 8).map(m => `
        <div class="list-item"><img class="avatar" src="${avatarUrl(m.avatar, m.username)}">
          <div class="grow"><div class="name">${esc(m.username || '')}</div><div class="preview">${hl24(String(m.content || '').slice(0, 60), kw)}</div></div>
          <div class="time">${fmtTime(m.created_at)}</div></div>`).join('') || '<div class="preview">无</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.jumpToSearchMsg24 = async (kind, convId, msgId) => {
    await openChat(kind, convId);
    setTimeout(() => jumpToMsg(msgId), 500);
  };
  document.addEventListener('DOMContentLoaded', () => {
    const gs = $('globalSearch');
    if (gs) gs.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const kw = gs.value.trim();
      if (!kw || kw === 'zhongli') return;
      setTimeout(() => openSearch24(kw), 380); // 等 app 自带搜索先落定，再用分区版覆盖
    });
  });

  /* ================= 通讯录：添加好友大按钮 + 最近好友 + 搜好友 ================= */
  /* 添加好友统一走整页「添加朋友」（搜索/状态/验证消息全链路在 app.js 的新页里） */
  window.openAddFriend24 = () => { switchNav('addfriend'); };
  const _rfl24 = renderFriendsList;
  renderFriendsList = function (el) {
    const r = _rfl24(el);
    try {
      const top = document.createElement('div');
      top.innerHTML = `
        <div class="wx-centry-list">
          <div class="wx-centry" onclick="openAddFriend24()"><span class="wx-cico">${ic20('plus', 19)}</span>添加好友<i>›</i></div>
          <div class="wx-centry" onclick="document.getElementById('btnRequests').click()"><span class="wx-cico">${ic20('user', 19)}</span>新的朋友<span id="wxNewFriendBadge" class="badge wx-nf-badge hidden" style="margin-left:auto; margin-right:2px;"></span><i>›</i></div>
          <div class="wx-centry" onclick="openGroupListWx()"><span class="wx-cico">${ic20('users', 19)}</span>群聊<i>›</i></div>
          <div class="wx-centry" onclick="if(window.openClasses62)openClasses62();else toast('班级加载中，请稍后再试')"><span class="wx-cico"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-3.5"/><line x1="22" y1="10" x2="22" y2="16"/></svg></span>班级<i>›</i></div>
          <div class="wx-centry" onclick="openTagManagerWx()"><span class="wx-cico">${ic20('tag', 19)}</span>标签<i>›</i></div>
          <div class="wx-centry" onclick="document.getElementById('recentFriends24') && document.getElementById('recentFriends24').scrollIntoView({behavior:'smooth'})"><span class="wx-cico">${ic20('clock', 19)}</span>最近添加<i>›</i></div>
        </div>
        <div id="recentFriends24"></div>`;
      el.insertBefore(top, el.firstChild);
      /* 通讯录只保留顶部一条搜索框（本轮站长定）：原中部「搜索好友」框与顶部全局搜索重复，已下线；
         搜人统一走顶部搜索框或「添加好友」整页（搜索/状态/验证消息全链路在那边）。 */
      /* 最近添加 60 秒缓存+在途合并：通讯录每次渲染不再重复打接口（冷启动合并请求的一部分） */
      const renderRecent24 = rows => {
        const box = $('recentFriends24');
        if (!box || !rows || !rows.length) return;
        box.innerHTML = '<div class="group-head">最近添加</div><div style="padding:2px 0 8px;">' + rows.map(f => `
          <span class="recent-chip24" onclick="openChat('private', ${f.friend_id})"><img loading="lazy" decoding="async" src="${avatarUrl(f.avatar, f.username)}"><span>${esc(f.username)}</span></span>`).join('') + '</div>';
      };
      const rc24 = window.__xcRecentFriends24 || (window.__xcRecentFriends24 = { at: 0, rows: null, inFlight: null });
      if (rc24.rows && Date.now() - rc24.at < 60000) renderRecent24(rc24.rows);
      else {
        if (!rc24.inFlight) rc24.inFlight = api('/api/f24/friends/recent')
          .then(rows => { rc24.at = Date.now(); rc24.rows = Array.isArray(rows) ? rows : []; rc24.inFlight = null; return rc24.rows; })
          .catch(() => { rc24.inFlight = null; return []; });
        rc24.inFlight.then(renderRecent24);
      }
    } catch {}
    return r;
  };
  /* (38·AF) 删「添加好友」emoji 重复格注入：hub34 高频工具区已有 IC20 正式入口；
     该注入每 1.6s 往网格首位插一格，features56 的清扫器每 1.2s 又删掉——加删拉锯是广场闪烁的直接元凶。 */
})();
