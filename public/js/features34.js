/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 快刷创作链（I）：拍摄页（getUserMedia/相册兜底）+ 发布页 + 草稿箱 + 作品管理 + 加热购买 + 官方页 */
(function () {
  const Y = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const SHOOT = { stream: null, recorder: null, chunks: [], segments: [], mode: 'video', filter: '', music: null, duetOf: 0, facing: 'user', blob: null, blobUrl: '', photoUrl: '' };
  const FILTERS = [['', '原图'], ['beauty', '美颜'], ['warm', '暖阳'], ['film', '胶片'], ['mono', '黑白'], ['vivid', '鲜艳']];
  const FILTER_CSS = { '': '', beauty: 'brightness(1.08) saturate(1.15) contrast(.96)', warm: 'sepia(.35) saturate(1.2)', film: 'contrast(1.08) saturate(.82) sepia(.18)', mono: 'grayscale(1)', vivid: 'saturate(1.55) contrast(1.05)' };

  /* 创作者中心增强：注入创作工具条 */
  const _oc = window.openCreator28;
  if (_oc) window.openCreator28 = async function () {
    await _oc();
    setTimeout(() => {
      const layer = document.getElementById('kqCreatorLayer');
      if (!layer || layer.querySelector('.creator-plus-bar')) return;
      const head = layer.querySelector('.kq-sheet-head');
      if (!head) return;
      const bar = document.createElement('div');
      bar.className = 'creator-plus-bar';
      bar.innerHTML = `<button class="primary" onclick="openShoot34()">发布视频</button>
        <button class="ghost" onclick="openDrafts34()">草稿箱</button>
        <button class="ghost" onclick="openWorkManage34()">作品管理</button>
        <button class="ghost" onclick="openBoostCenter()">加热/投放</button>`;
      head.after(bar);
    }, 400);
  };

  /* ================= 拍摄页 ================= */
  window.openShoot34 = async (draft) => {
    closeKuaishuai();
    let layer = document.getElementById('shootLayer');
    if (!layer) { layer = document.createElement('div'); layer.id = 'shootLayer'; layer.className = 'shoot-layer hidden'; document.body.appendChild(layer); }
    layer.classList.remove('hidden');
    document.body.classList.add('shoot-open');
    layer.innerHTML = `
      <video id="shPreview" autoplay playsinline muted></video>
      <img id="shPhoto" class="hidden" alt="">
      <div class="sh-top">
        <button class="sh-x" onclick="closeShoot34()">✕</button>
        <button class="sh-music" id="shMusicBtn" onclick="pickShootMusic()">${SHOOT.music ? esc(SHOOT.music.name) : '选择音乐'}</button>
        <span style="width:40px;"></span>
      </div>
      <div class="sh-tools">
        <button onclick="flipCamera()">🔄<span>翻转</span></button>
        <button onclick="toggleTorch()">🔦<span>闪光灯</span></button>
        <button onclick="shootSettings()">⚙️<span>设置</span></button>
        <button onclick="shootDuet()">🎬<span>跟拍</span></button>
        <button onclick="shootCountdown()">⏱<span>倒计时</span></button>
        <button onclick="cycleBeauty()">✨<span>美颜</span></button>
      </div>
      <div class="sh-filters">${FILTERS.map(([k, n]) => `<button class="${SHOOT.filter === k ? 'on' : ''}" data-f="${k}" data-xcarg1="${esc(k)}" onclick="setShootFilter(this.dataset.xcarg1)">${n}</button>`).join('')}</div>
      <div class="sh-bottom">
        <button class="sh-side" onclick="shootAlbum()">🖼<span>相册</span></button>
        <button class="sh-rec" id="shRecBtn" onclick="toggleRecord()"><span></span></button>
        <button class="sh-side" id="shDoneBtn" onclick="finishShoot()">✔<span>完成</span></button>
      </div>
      <div class="sh-modes">
        <button class="${SHOOT.mode === 'segment' ? 'on' : ''}" onclick="setShootMode('segment')">分段拍</button>
        <button class="${SHOOT.mode === 'photo' ? 'on' : ''}" onclick="setShootMode('photo')">照片</button>
        <button class="${SHOOT.mode === 'video' ? 'on' : ''}" onclick="setShootMode('video')">视频</button>
      </div>
      <div class="sh-segs" id="shSegs"></div>
      <div class="sh-foot"><span onclick="closeShoot34();openPublish34()">文字</span><span class="on">相机</span><span onclick="toast('创作灵感：试试带上 #话题 讲讲今天的故事')">创作灵感</span><span onclick="closeShoot34();openLiveList27()">开直播</span></div>`;
    startCameraWithExplain();
    renderSegs();
    if (draft) setTimeout(() => openPublish34(draft), 300);
  };
  window.closeShoot34 = () => {
    stopCamera();
    document.body.classList.remove('shoot-open');
    const l = document.getElementById('shootLayer'); if (l) l.classList.add('hidden');
  };
  /* 调摄像头前先过我们自己的玻璃说明页（系统权限弹窗是浏览器自己的，样式改不了，只能先把用途讲清） */
  function startCameraWithExplain() {
    if (sessionStorage.getItem('xc_cam_perm_ok')) { startCamera(); return; }
    const layer = document.getElementById('shootLayer'); if (!layer) { startCamera(); return; }
    const d = document.createElement('div');
    d.className = 'sh-perm';
    d.innerHTML = `<div class="sh-perm-card">
      <div style="font-size:42px;">📷</div>
      <h3>拍摄需要摄像头和麦克风</h3>
      <p>接下来手机会弹出系统询问，点「允许」就能拍摄。录制的画面只保存在你手机上、由你决定是否发布，不会自动上传。</p>
      <p style="font-size:12px; color:#999;">（系统弹窗的样子由手机浏览器决定，所有网站都一样。）</p>
      <button class="go" id="shPermGo">开启摄像头</button>
      <button class="no" id="shPermNo">先用相册选视频</button>
    </div>`;
    layer.appendChild(d);
    d.querySelector('#shPermGo').onclick = () => { d.remove(); startCamera(); };
    d.querySelector('#shPermNo').onclick = () => { d.remove(); if (typeof shootAlbum === 'function') shootAlbum(); };
  }
  async function startCamera() {
    const v = $('shPreview'); if (!v) return;
    try {
      SHOOT.stream = (window.xcCam ? await window.xcCam.open({ facing: SHOOT.facing, audio: true, width: 1280, height: 720 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: SHOOT.facing }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: true }));
      try { sessionStorage.setItem('xc_cam_perm_ok', '1'); } catch {}
      v.srcObject = SHOOT.stream;
      /* (v1.16.1) 拍摄预览双指捏合变焦，默认 1x 主摄 */
      if (window.xcCam) window.xcCam.attachPinch(v, () => SHOOT.stream, { video: v, badgeHost: v.parentElement || v, mirror: SHOOT.facing === 'user' });
      v.style.filter = FILTER_CSS[SHOOT.filter] || '';
    } catch (e) {
      v.style.display = 'none';
      toast('摄像头不可用（权限或浏览器限制），可以用「相册」选视频上传');
    }
  }
  function stopCamera() { if (SHOOT.stream) { SHOOT.stream.getTracks().forEach(t => t.stop()); SHOOT.stream = null; } if (SHOOT.recorder && SHOOT.recorder.state !== 'inactive') { try { SHOOT.recorder.stop(); } catch {} } }
  window.flipCamera = () => { SHOOT.facing = SHOOT.facing === 'user' ? 'environment' : 'user'; stopCamera(); startCamera(); };
  window.toggleTorch = async () => {
    try {
      const track = SHOOT.stream && SHOOT.stream.getVideoTracks()[0];
      if (!track) return toast('摄像头未启动');
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (!caps.torch) return toast('这台设备不支持手电筒常亮');
      await track.applyConstraints({ advanced: [{ torch: !track._torchOn }] });
      track._torchOn = !track._torchOn;
      toast(track._torchOn ? '闪光灯已开' : '闪光灯已关');
    } catch { toast('闪光灯不可用'); }
  };
  window.shootSettings = () => { /* fix1298 真设置页:画质/默认倒计时存本地,录制与倒计时按钮读取 */
    const q = localStorage.getItem('xc_shoot_quality') || 'hd';
    const cd = localStorage.getItem('xc_shoot_countdown') || '3';
    openModal(`<h3>拍摄设置</h3>
      <div class="board-item"><b>录制画质</b><div class="m-row">
        <button class="ghost" onclick="localStorage.setItem('xc_shoot_quality','hd');toast('已设为高清画质');shootSettings()">${q === 'hd' ? '✓ ' : ''}高清</button>
        <button class="ghost" onclick="localStorage.setItem('xc_shoot_quality','smooth');toast('已设为流畅画质（文件更小）');shootSettings()">${q === 'smooth' ? '✓ ' : ''}流畅</button></div></div>
      <div class="board-item"><b>倒计时秒数</b><div class="m-row">
        ${[0, 3, 5, 10].map(n => `<button class="ghost" onclick="localStorage.setItem('xc_shoot_countdown','${n}');toast('倒计时已设为 ${n} 秒');shootSettings()">${String(cd) === String(n) ? '✓ ' : ''}${n} 秒</button>`).join('')}</div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.shootDuet = async () => {
    const id = await uiPrompt('跟拍：输入要跟拍的作品 ID（在作品分享里能看到）');
    if (id) { SHOOT.duetOf = Number(id) || 0; toast('🎬 已设为跟拍作品 #' + SHOOT.duetOf); }
  };
  window.shootCountdown = () => { const n = Math.max(0, Math.min(10, Number(localStorage.getItem('xc_shoot_countdown')) || 3)); SHOOT.countdown = n; if (!n) { toggleRecord(); return; } toast('⏱ 倒计时 ' + n + ' 秒后开始录制'); setTimeout(() => { if (!SHOOT.recorder || SHOOT.recorder.state === 'inactive') toggleRecord(); }, n * 1000); };
  window.cycleBeauty = () => {
    const idx = FILTERS.findIndex(f => f[0] === SHOOT.filter);
    setShootFilter(FILTERS[(idx + 1) % FILTERS.length][0]);
  };
  window.setShootFilter = (k) => {
    SHOOT.filter = k;
    const v = $('shPreview'); if (v) v.style.filter = FILTER_CSS[k] || '';
    document.querySelectorAll('.sh-filters button').forEach(b => b.classList.toggle('on', b.dataset.f === k));
  };
  window.setShootMode = (m) => {
    SHOOT.mode = m;
    document.querySelectorAll('.sh-modes button').forEach(b => b.classList.toggle('on', b.textContent === ({ segment: '分段拍', photo: '照片', video: '视频' })[m]));
    toast(m === 'photo' ? '照片模式：点拍摄钮拍照' : m === 'segment' ? '分段拍：可录多段，发布时自动拼接' : '视频模式');
  };
  window.shootAlbum = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'video/*,image/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const up = await upload(f.type.startsWith('image') ? 'image' : 'video', f);
        if (f.type.startsWith('image')) openPublish34({ imageUrl: up.url });
        else openPublish34({ videoUrl: up.url });
      } catch (e) { toast(uiErrText38(e)); }
    };
    inp.click();
  };
  function renderSegs() {
    const box = $('shSegs'); if (!box) return;
    box.innerHTML = SHOOT.segments.map((s, i) => `<span class="sh-seg">段 ${i + 1} · ${(s.size / 1024).toFixed(0)}KB <a href="#" onclick="delSeg(${i}); return false;">✕</a></span>`).join('');
  }
  window.delSeg = (i) => { SHOOT.segments.splice(i, 1); renderSegs(); };
  window.toggleRecord = () => {
    if (SHOOT.mode === 'photo') return takePhoto();
    if (!SHOOT.stream) return toast('摄像头未启动，可用相册上传');
    if (SHOOT.recorder && SHOOT.recorder.state === 'recording') { SHOOT.recorder.stop(); return; }
    SHOOT.chunks = [];
    try { SHOOT.recorder = new MediaRecorder(SHOOT.stream, { mimeType: 'video/webm', videoBitsPerSecond: localStorage.getItem('xc_shoot_quality') === 'smooth' ? 1200000 : 5000000 }); } /* fix1298 画质设置真生效 */
    catch { try { SHOOT.recorder = new MediaRecorder(SHOOT.stream); } catch { return toast('这个浏览器不支持录制，请用相册上传'); } }
    SHOOT.recorder.ondataavailable = e => { if (e.data.size) SHOOT.chunks.push(e.data); };
    SHOOT.recorder.onstop = () => {
      const blob = new Blob(SHOOT.chunks, { type: 'video/webm' });
      $('shRecBtn').classList.remove('rec');
      if (SHOOT.mode === 'segment') { SHOOT.segments.push(blob); renderSegs(); toast('已录一段，共 ' + SHOOT.segments.length + ' 段，点「完成」拼接发布'); }
      else { SHOOT.blob = blob; SHOOT.blobUrl = URL.createObjectURL(blob); toast('录制完成，点「完成」去发布'); }
    };
    SHOOT.recorder.start();
    $('shRecBtn').classList.add('rec');
    setTimeout(() => { if (SHOOT.recorder && SHOOT.recorder.state === 'recording') SHOOT.recorder.stop(); }, 60000);
  };
  function takePhoto() {
    const v = $('shPreview'); if (!v || !SHOOT.stream) return toast('摄像头未启动');
    const cv = document.createElement('canvas');
    cv.width = v.videoWidth || 720; cv.height = v.videoHeight || 1280;
    const ctx = cv.getContext('2d');
    ctx.filter = FILTER_CSS[SHOOT.filter] || '';
    ctx.drawImage(v, 0, 0);
    cv.toBlob(async (blob) => {
      try { const up = await upload('image', new File([blob], 'photo.jpg', { type: 'image/jpeg' })); openPublish34({ imageUrl: up.url }); }
      catch (e) { toast(uiErrText38(e)); }
    }, 'image/jpeg', 0.9);
  }
  window.finishShoot = async () => {
    if (SHOOT.mode === 'segment' && SHOOT.segments.length) {
      if (SHOOT.segments.length === 1) { SHOOT.blob = SHOOT.segments[0]; SHOOT.blobUrl = URL.createObjectURL(SHOOT.blob); }
      else {
        toast('正在拼接片段…');
        const merged = await stitchSegments(SHOOT.segments).catch(() => null);
        if (!merged) { toast('拼接失败，改用第一段发布'); SHOOT.blob = SHOOT.segments[0]; }
        else SHOOT.blob = merged;
        SHOOT.blobUrl = URL.createObjectURL(SHOOT.blob);
      }
      SHOOT.segments = []; renderSegs();
    }
    if (!SHOOT.blob) return toast('先录一段视频，或用相册选择');
    openPublish34({ videoBlob: SHOOT.blob, videoUrl: SHOOT.blobUrl });
  };
  /* 分段拼接：依次播放各段并 captureStream 录制成一条（浏览器支持时） */
  function stitchSegments(blobs) {
    return new Promise((resolve, reject) => {
      const v = document.createElement('video');
      v.muted = false; v.playsInline = true;
      const stream = v.captureStream ? v.captureStream() : (v.mozCaptureStream ? v.mozCaptureStream() : null);
      if (!stream) return reject(new Error('no captureStream'));
      const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks = [];
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      let i = 0;
      const next = () => {
        if (i >= blobs.length) { rec.stop(); return; }
        v.src = URL.createObjectURL(blobs[i++]);
        v.onended = next;
        v.play().catch(reject);
      };
      rec.start();
      next();
    });
  }
  window.pickShootMusic = async () => {
    const songs = await api('/api/f32/songs').catch(() => []);
    openModal(`<h3>🎵 选择音乐</h3>
      <div class="board-item" onclick="setShootMusic(null)"><b>不用音乐</b></div>
      ${(songs || []).map(s => `<div class="board-item" data-xcjson="${esc(JSON.stringify({ id: s.id, name: s.title + ' · ' + (s.artist || ''), url: s.url }))}" onclick="setShootMusic(JSON.parse(this.dataset.xcjson))"><b>${esc(s.title)}</b> <span class="b-meta">${esc(s.artist || '')} · ${esc(s.uploader_name || '')} 上传</span></div>`).join('') || '<div class="empty-tip">曲库还没有歌，去音乐页上传一首</div>'}`);
  };
  window.setShootMusic = (m) => {
    SHOOT.music = m;
    closeModal();
    const b = $('shMusicBtn'); if (b) b.textContent = '🎵 ' + (m ? m.name : '选择音乐');
  };

  /* ================= 发布页 ================= */
  const PUB = { videoBlob: null, videoUrl: '', imageUrl: '', coverUrl: '', draftId: 0, product: null };
  window.openPublish34 = async (data) => {
    Object.assign(PUB, { videoBlob: null, videoUrl: '', imageUrl: '', coverUrl: '', draftId: 0, product: null }, data || {});
    if (data && data.payload) { // 从草稿恢复
      const p = data.payload;
      PUB.draftId = data.id || 0; PUB.videoUrl = p.videoUrl || ''; PUB.imageUrl = p.imageUrl || ''; PUB.coverUrl = p.cover || '';
      setTimeout(() => fillPublishForm(p), 60);
    }
    let layer = document.getElementById('publishLayer');
    if (!layer) { layer = document.createElement('div'); layer.id = 'publishLayer'; layer.className = 'publish-layer hidden'; document.body.appendChild(layer); }
    layer.classList.remove('hidden');
    const series = await api('/api/f28/series/mine').catch(() => []);
    const myRegion = (window.me && me.region) || '';
    layer.innerHTML = `
      <div class="pub-head"><button class="pl-x" onclick="closePublish34()">‹</button><b>发布作品</b><span style="width:40px;"></span></div>
      <div class="pub-body">
        <div class="pub-cover-row">
          ${PUB.videoUrl ? `<video src="${esc(PUB.videoUrl)}" controls playsinline id="pubVideo"></video>` : PUB.imageUrl ? `<img src="${esc(PUB.imageUrl)}">` : '<div class="pub-nomedia">没有媒体</div>'}
          <div class="pub-cover-actions">
            <button class="ghost small" onclick="editCover34()">🖼 编辑封面</button>
            ${SHOOT.music || (data && data.music) ? `<div class="b-meta">🎵 ${esc((SHOOT.music || data.music).name)}</div>` : '<div class="b-meta">无配乐（拍摄页可换）</div>'}
          </div>
        </div>
        <div class="field"><label>添加标题</label><input id="pubTitle" maxlength="60" placeholder="给作品起个标题"></div>
        <div class="field"><label>作品描述</label><textarea id="pubContent" rows="3" placeholder="说说这个作品…"></textarea></div>
        <div class="field"><label>#话题（逗号分隔，点话题能聚合）</label><input id="pubTags" placeholder="如：美食,日常"></div>
        <div class="field"><label>@朋友</label><div id="pubMentions" class="pub-chips"><span class="b-meta">加载好友中…</span></div></div>
        <div class="field"><label>选择地点</label><input id="pubLoc" placeholder="作品拍摄地">
          <div class="pub-chips">${[myRegion, myRegion ? myRegion + ' · 市中心' : '', myRegion ? myRegion + ' · 大学城' : '', '附近 · 商圈'].filter(Boolean).map(x => `<button type="button" class="chip" data-xcarg1="${esc(x)}" onclick="document.getElementById('pubLoc').value=this.dataset.xcarg1">${esc(x)}</button>`).join('')}</div></div>
        <div class="field"><label>添加标签（作品分类）</label><div class="pub-chips" id="pubLabels">${['生活', '美食', '旅行', '音乐', '运动', '宠物', '搞笑', '知识'].map(t => `<button type="button" class="chip" data-label="${t}" onclick="this.classList.toggle('on')">${t}</button>`).join('')}</div></div>
        <div class="field"><label>加入合集</label><select id="pubSeries"><option value="0">不加入合集</option>${(series || []).map(s => `<option value="${s.id}">📚 ${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label>挂商品（带货，可选）</label>
          <div class="row"><input id="pubProdQ" placeholder="搜菜品/商品名" style="flex:1;"><button type="button" class="ghost small" onclick="searchPubProduct()">搜索</button></div>
          <div id="pubProdResult"></div>
          <div id="pubProdPicked" class="b-meta"></div></div>
        <div class="field"><label>发布形式</label><div class="pub-chips">
          <button type="button" class="chip on" id="pubKindWork" onclick="setPubKind('work')">发作品</button>
          <button type="button" class="chip" id="pubKindStory" onclick="setPubKind('story')">限时日常（24 小时）</button></div></div>
        <div class="field"><label>谁可以看</label><select id="pubVis"><option value="public">🌍 公开</option><option value="friends">👥 仅好友</option><option value="private">🔒 仅自己</option></select></div>
        <div class="pub-actions">
          <button class="ghost" onclick="saveDraft34()">存草稿</button>
          <button class="primary" id="pubGo" onclick="doPublish34()">发布</button>
        </div>
      </div>`;
    PUB.kind = 'work';
    api('/api/friends/list').then(d => { // (v1.15) 旧版 /api/friends 无此路由恒 404，@好友永远空；正确接口返回 {groups,friends}
      const box = $('pubMentions'); if (!box) return;
      const list = Array.isArray(d) ? d : ((d && d.friends) || []);
      box.innerHTML = list.slice(0, 30).map(f => `<button type="button" class="chip" data-mid="${f.friend_id || f.id}" onclick="this.classList.toggle('on')">@${esc(f.username)}</button>`).join('') || '<span class="b-meta">暂无好友</span>';
    }).catch(() => {});
  };
  function fillPublishForm(p) {
    if ($('pubTitle')) $('pubTitle').value = p.title || '';
    if ($('pubContent')) $('pubContent').value = p.content || '';
    if ($('pubTags')) $('pubTags').value = (p.tags || []).join(',');
    if ($('pubLoc')) $('pubLoc').value = p.loc_city || '';
  }
  window.closePublish34 = () => { const l = document.getElementById('publishLayer'); if (l) l.classList.add('hidden'); };
  window.setPubKind = (k) => {
    PUB.kind = k;
    $('pubKindWork').classList.toggle('on', k === 'work');
    $('pubKindStory').classList.toggle('on', k === 'story');
  };
  window.editCover34 = async () => {
    const v = $('pubVideo');
    if (v) {
      const cv = document.createElement('canvas');
      cv.width = v.videoWidth || 720; cv.height = v.videoHeight || 1280;
      cv.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
      try { const up = await upload('image', new File([blob], 'cover.jpg', { type: 'image/jpeg' })); PUB.coverUrl = up.url; toast('🖼 已用当前帧做封面'); return; }
      catch (e) { toast(uiErrText38(e)); return; }
    }
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { PUB.coverUrl = (await upload('image', f)).url; toast('🖼 封面已更新'); } catch (e) { toast(uiErrText38(e)); } };
    inp.click();
  };
  window.searchPubProduct = async () => {
    const kw = $('pubProdQ').value.trim(); if (!kw) return;
    const d = await api('/api/merchant/dishes?q=' + encodeURIComponent(kw) + '&size=10').catch(() => null);
    $('pubProdResult').innerHTML = (d && d.items || []).map(x => `<div class="board-item" data-xcjson="${esc(JSON.stringify({ dish_key: x.dish_key, shop_key: x.shop_key, name: x.name }))}" onclick="pickPubProduct(JSON.parse(this.dataset.xcjson))"><b>${esc(x.name)}</b> <span class="b-meta">${Y(x.flash ? x.flash.price_cents : x.price_cents)}</span></div>`).join('') || '<div class="b-meta">没找到</div>';
  };
  window.pickPubProduct = (p) => { PUB.product = p; $('pubProdPicked').textContent = '已挂商品：' + p.name + '（刷流页会显示商品卡）'; $('pubProdResult').innerHTML = ''; };
  function collectPublish() {
    const tags = $('pubTags').value.split(/[,，]/).map(t => t.trim()).filter(Boolean);
    document.querySelectorAll('#pubLabels .chip.on').forEach(c => tags.push(c.dataset.label));
    const mentions = [...document.querySelectorAll('#pubMentions .chip.on')].map(c => Number(c.dataset.mid)).filter(Boolean);
    return {
      title: $('pubTitle').value.trim(), content: $('pubContent').value.trim(), tags: [...new Set(tags)].slice(0, 6),
      mentions, loc_city: $('pubLoc').value.trim(), seriesId: Number($('pubSeries').value) || 0,
      visibility: $('pubVis').value, kind: PUB.kind,
      videoUrl: PUB.videoUrl, imageUrl: PUB.imageUrl, cover: PUB.coverUrl,
      music: SHOOT.music || null, duetOf: SHOOT.duetOf || 0,
      product: PUB.product,
    };
  }
  window.saveDraft34 = async () => {
    const p = collectPublish();
    const r = await api('/api/f33/drafts', { method: 'POST', body: { id: PUB.draftId || undefined, payload: p } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('📝 草稿已保存'); closePublish34(); closeShoot34(); }
  };
  window.doPublish34 = async () => {
    const p = collectPublish();
    if (!p.videoUrl && !p.imageUrl && PUB.videoBlob) {
      try { const up = await upload('video', new File([PUB.videoBlob], 'video.webm', { type: 'video/webm' })); PUB.videoUrl = up.url; }
      catch (e) { return toast('视频上传失败：' + e.message); }
    }
    if (!PUB.videoUrl && !PUB.imageUrl) return toast('没有可发布的视频/照片');
    const body = {
      title: p.title, content: p.content || p.title, tags: p.tags, mentions: p.mentions,
      videos: PUB.videoUrl ? [PUB.videoUrl] : [], images: PUB.imageUrl ? [PUB.imageUrl] : [],
      cover: p.cover || undefined, music: p.music || undefined, seriesId: p.seriesId || undefined,
      duetOf: p.duetOf || undefined, visibility: p.visibility, channel: 'kuaishuai',
      storyHours: p.kind === 'story' ? 24 : undefined,
    };
    const r = await api('/api/moments', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    const mid = r.id || (r.moment && r.moment.id);
    if (mid && (p.product || p.loc_city)) {
      await api('/api/f33/work/' + mid + '/extras', { method: 'POST', body: { product_dish_key: p.product ? p.product.dish_key : '', product_shop_key: p.product ? p.product.shop_key : '', loc_city: p.loc_city } }).catch(() => {});
    }
    if (PUB.draftId) await api('/api/f33/drafts/' + PUB.draftId, { method: 'DELETE' }).catch(() => {});
    SHOOT.blob = null; SHOOT.duetOf = 0;
    toast('🎉 发布成功');
    closePublish34(); closeShoot34();
    openKuaishuai();
  };

  /* ================= 草稿箱 ================= */
  window.openDrafts34 = async () => {
    const rows = await api('/api/f33/drafts').catch(() => []);
    openModal(`<h3>📝 草稿箱</h3>
      ${(rows || []).map(d => `<div class="board-item"><b>${esc(d.payload.title || d.payload.content || '未命名草稿')}</b>
        <div class="b-meta">${new Date(d.updated_at).toLocaleString('zh-CN')} · ${d.payload.videoUrl ? '视频' : d.payload.imageUrl ? '照片' : '无媒体'}</div>
        <div class="row"><button class="primary small" data-xcjson="${esc(JSON.stringify({ id: d.id, payload: d.payload }))}" onclick="closeModal(); openPublish34(JSON.parse(this.dataset.xcjson))">继续编辑</button>
        <button class="ghost small" onclick="delDraft34(${d.id})">删除</button></div></div>`).join('') || '<div class="empty-tip">草稿箱是空的</div>'}`);
  };
  window.delDraft34 = async (id) => { if (!await uiConfirm('删除这篇草稿？', { danger: true, okText: '删除' })) return; await api('/api/f33/drafts/' + id, { method: 'DELETE' }).catch(() => {}); openDrafts34(); };

  /* ================= 作品管理 + 加热 ================= */
  window.openWorkManage34 = async () => {
    const r = await api('/api/f28/creator/me').catch(() => null);
    if (!r) return;
    openModal(`<h3>🛠 作品管理</h3>
      <div class="b-meta">播放/点赞/评论/收藏均为真实数据；加热只提升推荐权重，不改计数。</div>
      ${(r.works || []).map(w => `<div class="board-item"><b>${esc(String(w.content || '').slice(0, 36)) || '（无文案）'}</b>${w.pinned ? ' 📌' : ''}
        <div class="b-meta">▶ ${w.plays} · ❤ ${w.likes} · 💬 ${w.comments} · 可见：${w.visibility}</div>
        <div class="row">
          <button class="ghost small" data-xcarg1="${esc(w.pinned ? 'unpin' : 'pin')}" onclick="manageWork34(${w.id}, this.dataset.xcarg1)">${w.pinned ? '取消置顶' : '置顶'}</button>
          <button class="ghost small" data-xcarg1="${esc(w.visibility === 'private' ? 'public' : 'private')}" onclick="manageWork34(${w.id}, this.dataset.xcarg1)">${w.visibility === 'private' ? '设公开' : '设私密'}</button>
          <button class="ghost small" onclick="buyBoost34(${w.id})">🚀 加热</button>
          <button class="ghost small" onclick="delWork34(${w.id})">删除</button>
        </div></div>`).join('') || '<div class="empty-tip">还没有作品</div>'}`);
  };
  window.manageWork34 = async (id, action) => {
    const r = await api('/api/f33/work/' + id + '/manage', { method: 'POST', body: { action } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已更新'); openWorkManage34(); }
  };
  window.delWork34 = async (id) => {
    if (!await uiConfirm('删除这条作品？')) return;
    await api('/api/moments/' + id, { method: 'DELETE' }).catch(e => toast(uiErrText38(e)));
    openWorkManage34();
  };
  window.buyBoost34 = (mid) => {
    openModal(`<h3>🚀 视频加热（DOU+ 式）</h3>
      <div class="b-meta">¥5/小时，买的是推荐权重与曝光机会；点赞、播放、评论计数只来自真实用户行为，不会因此改变。</div>
      <div class="field"><label>加热时长（小时）</label><select id="boostHours"><option value="1">1 小时 · ¥5</option><option value="6">6 小时 · ¥30</option><option value="24">24 小时 · ¥120</option><option value="72">72 小时 · ¥360</option></select></div>
      <div class="row"><button class="primary" onclick="submitBoost34(${mid})">付款加热</button></div>`);
  };
  window.submitBoost34 = async (mid) => {
    const hours = Number($('boostHours').value);
    const pw = await pinPadAsk({ title: '视频加热', sub: hours + ' 小时 · ' + Y(hours * 500) }); if (pw === null) return;
    const r = await api('/api/f33/boost', { method: 'POST', body: { moment_id: mid, hours, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🚀 已加热，推荐权重提升至 ' + new Date(r.ends_at).toLocaleString('zh-CN')); closeModal(); }
  };

  /* ================= 官方页（J）：官方账号/话题/客服/公告 ================= */
  window.openOfficials34 = async () => {
    const [officials, topics] = await Promise.all([api('/api/certify/officials').catch(() => []), api('/api/certify/topics').catch(() => [])]);
    const iAmOfficial = (officials || []).some(o => me && o.id === me.id);
    openModal(`<h3>🏅 官方认证</h3>
      <div class="b-meta">官方账号由站长授予认证标，享有公告推送、官方话题、旗舰店等特权。</div>
      ${(officials || []).map(o => `<div class="board-item" style="display:flex; gap:10px; align-items:center;">
        <img class="avatar" src="${avatarUrl(o.avatar, o.username)}">
        <span class="grow"><b>${esc(o.username)}</b> <span class="cert-badge official sm">官方</span>
        <div class="b-meta">${esc(o.signature || '')} · 粉丝 ${o.followers} · 作品 ${o.works}</div></span>
        <button class="ghost small" onclick="closeModal(); showProfile(${o.id})">主页/私信</button></div>`).join('') || '<div class="empty-tip">暂无官方账号</div>'}
      <h4 style="margin:12px 0 6px;"># 官方话题</h4>
      ${(topics || []).map(t => `<div class="board-item" data-xcarg1="${esc(t.name)}" onclick="closeModal(); openTag28(this.dataset.xcarg1)"><b>#${esc(t.name)}</b> <span class="b-meta">官方话题 · ${t.moments} 条作品 · by ${esc(t.username || '')}</span></div>`).join('') || '<div class="empty-tip">暂无官方话题</div>'}
      ${iAmOfficial ? `<h4 style="margin:12px 0 6px;">🏅 官方发布（全站推送）</h4>
        <div class="field"><label>类型</label><select id="ofKind"><option value="官方公告">官方公告</option><option value="官方活动">官方活动</option></select></div>
        <div class="field"><label>标题</label><input id="ofTitle"></div>
        <div class="field"><label>正文</label><textarea id="ofBody" rows="2"></textarea></div>
        <div class="row"><button class="primary small" onclick="officialAnnounce34()">发布并推送</button></div>
        <div class="field" style="margin-top:10px;"><label>新建官方话题</label><div class="row"><input id="ofTopic" placeholder="话题名" style="flex:1;"><button class="ghost small" onclick="officialTopic34()">创建</button></div></div>` : ''}
      <div class="b-meta" style="margin-top:10px;">需要帮助？点任意官方账号「主页/私信」就是官方客服入口。</div>`);
  };
  window.officialAnnounce34 = async () => {
    const r = await api('/api/certify/official/announce', { method: 'POST', body: { kind: $('ofKind').value, title: $('ofTitle').value.trim(), body: $('ofBody').value } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('📢 已发布并推送全站'); closeModal(); }
  };
  window.officialTopic34 = async () => {
    const r = await api('/api/certify/official/topics', { method: 'POST', body: { name: $('ofTopic').value.trim() } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('# 话题已创建'); openOfficials34(); }
  };
})();
