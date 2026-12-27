/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f26 地图与定位前端：高德地图 JS API 2.0（有 key）/ OSM+Nominatim 降级（无 key）。
   所有定位都由用户主动点击发起；浏览器定位需 HTTPS，失败给友好提示。 */
(function () {
  let MAP26 = { key: '', engine: 'osm', loaded: false };
  async function loadMapCfg26() {
    if (MAP26.loaded) return MAP26;
    try { const c = await api('/api/f26/map-config'); MAP26 = { key: c.amap_key || '', engine: c.engine || 'osm', loaded: true }; } catch { MAP26.loaded = true; }
    return MAP26;
  }
  window.loadMapCfg26 = loadMapCfg26;
  function loadAMap26() {
    return new Promise((res, rej) => {
      if (window.AMap) return res(window.AMap);
      const s = document.createElement('script');
      s.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(MAP26.key);
      s.onload = () => res(window.AMap); s.onerror = () => rej(new Error('高德地图加载失败'));
      document.head.appendChild(s);
    });
  }
  function geo26() {
    return new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(new Error('浏览器不支持定位'));
      navigator.geolocation.getCurrentPosition(
        p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }),
        () => rej(new Error('定位失败，请在浏览器里允许定位权限（需 HTTPS 环境）')),
        { enableHighAccuracy: true, timeout: 12000 });
    });
  }
  window.geo26 = geo26;
  async function reverse26(lat, lng) {
    try { const r = await api(`/api/f26/geocode/reverse?lat=${lat}&lng=${lng}`); return { name: r.name || '我的位置', address: r.address || '' }; }
    catch { return { name: '我的位置', address: '' }; }
  }
  function navUrl26(lat, lng, name) { return `https://uri.amap.com/navigation?to=${lng},${lat},${encodeURIComponent(name || '目的地')}&mode=car&policy=1&src=xiaochat&callnative=1`; }
  window.navUrl26 = navUrl26;
  function thumbUrl26(lat, lng) {
    if (MAP26.key) return `https://restapi.amap.com/v3/staticmap?location=${lng},${lat}&zoom=15&size=300*160&markers=mid,,A:${lng},${lat}&key=${encodeURIComponent(MAP26.key)}`;
    const z = 15, n = Math.pow(2, z);
    const x = Math.floor((lng + 180) / 360 * n);
    const latRad = lat * Math.PI / 180;
    const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
    return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  }

  /* ---------- 选点器 openMapPicker ---------- */
  async function openMapPicker(opts = {}) {
    await loadMapCfg26();
    return new Promise(resolve => {
      let sel = opts.initial || null;
      let amap = null, marker = null, geocoder = null, placeSearch = null;
      openModal(`<h3>${esc(opts.title || '选择位置')}</h3>
        <div class="row"><input id="pkQ26" placeholder="搜地点，如：北京 天安门" style="flex:1;"><button class="primary" id="pkSearch26" type="button">搜索</button></div>
        <div id="pkResults26" style="max-height:130px; overflow:auto;"></div>
        <div id="pkMap26" style="width:100%; height:290px; border:1px solid var(--border); border-radius:10px; margin-top:8px; overflow:hidden; background:var(--panel2); position:relative;"></div>
        <input id="pkName26" placeholder="地点名称" style="width:100%; margin-top:8px;">
        <input id="pkAddr26" placeholder="详细地址" style="width:100%; margin-top:6px;">
        <div class="row" style="margin-top:6px;"><button class="ghost small" id="pkMine26" type="button">📍 我的定位</button><button class="ghost small" id="pkFavs26" type="button">⭐ 常用地点</button><span id="pkCoord26" style="font-size:12px; color:var(--muted);"></span></div>
        <div class="m-row"><button class="ghost" id="pkCancel26" type="button">取消</button><button class="primary" id="pkOk26" type="button">${esc(opts.confirmText || '发送')}</button></div>`);
      const mapEl = $('pkMap26');
      function drawOsm() {
        if (!sel) { mapEl.innerHTML = '<div style="padding:16px; color:var(--muted); font-size:13px;">先搜索地点或点「我的定位」选点（当前为开源地图模式）</div>'; return; }
        mapEl.innerHTML = `<iframe style="width:100%; height:100%; border:0;" src="https://www.openstreetmap.org/export/embed.html?bbox=${sel.lng - 0.012}%2C${sel.lat - 0.006}%2C${sel.lng + 0.012}%2C${sel.lat + 0.006}&layer=mapnik&marker=${sel.lat}%2C${sel.lng}"></iframe>`;
      }
      function setSel(p, keepText) {
        sel = { lat: +(+p.lat).toFixed(6), lng: +(+p.lng).toFixed(6) };
        if (!keepText) { $('pkName26').value = p.name || ''; $('pkAddr26').value = p.address || ''; }
        $('pkCoord26').textContent = sel.lat + ', ' + sel.lng;
        if (amap) {
          if (!marker) { marker = new AMap.Marker({ draggable: true }); marker.on('dragend', e => { setSel({ lat: e.lnglat.lat, lng: e.lnglat.lng }, true); reverseFill(); }); amap.add(marker); }
          marker.setPosition([sel.lng, sel.lat]); amap.setCenter([sel.lng, sel.lat]);
        } else drawOsm();
      }
      async function reverseFill() {
        if (!sel) return;
        if (geocoder) {
          geocoder.getAddress([sel.lng, sel.lat], (st, r) => {
            if (st === 'complete' && r && r.regeocode) { $('pkAddr26').value = r.regeocode.formattedAddress || ''; if (!$('pkName26').value) $('pkName26').value = (r.regeocode.aois && r.regeocode.aois[0] && r.regeocode.aois[0].name) || '所选位置'; }
          });
        } else { const r = await reverse26(sel.lat, sel.lng); if (r.address) $('pkAddr26').value = r.address; if (!$('pkName26').value) $('pkName26').value = r.name; }
      }
      (async () => {
        if (MAP26.engine === 'amap') {
          try {
            const A = await loadAMap26();
            amap = new A.Map('pkMap26', { zoom: 14, center: [116.397428, 39.90923] });
            amap.on('click', e => { setSel({ lat: e.lnglat.lat, lng: e.lnglat.lng }, true); reverseFill(); });
            A.plugin(['AMap.Geocoder', 'AMap.PlaceSearch'], () => { geocoder = new A.Geocoder(); placeSearch = new A.PlaceSearch({ pageSize: 8 }); });
            if (sel) setSel(sel);
            else geo26().then(p => { setSel(p, true); reverseFill(); }).catch(() => {});
          } catch { drawOsm(); }
        } else drawOsm();
      })();
      $('pkSearch26').onclick = async () => {
        const q = $('pkQ26').value.trim(); if (!q) return;
        const box = $('pkResults26'); box.innerHTML = '<div class="b-meta">搜索中…</div>';
        if (placeSearch) {
          placeSearch.search(q, (st, r) => {
            const pois = (r && r.poiList && r.poiList.pois) || [];
            box.innerHTML = pois.length ? pois.map((p, i) => `<div class="board-item" style="cursor:pointer;" data-i="${i}"><b>${esc(p.name)}</b><div class="b-meta">${esc(p.address || '')} ${esc(p.pname || '')}${esc(p.cityname || '')}</div></div>`).join('') : '<div class="b-meta">没搜到，换个关键词试试</div>';
            box.querySelectorAll('.board-item').forEach(el => el.onclick = () => { const p = pois[+el.dataset.i]; setSel({ lat: p.location.lat, lng: p.location.lng, name: p.name, address: (p.pname || '') + (p.cityname || '') + (p.adname || '') + (p.address || '') }); });
          });
        } else {
          try {
            const arr = await api('/api/f26/geocode/search?q=' + encodeURIComponent(q));
            box.innerHTML = arr.length ? arr.map((p, i) => `<div class="board-item" style="cursor:pointer;" data-i="${i}"><b>${esc(p.name.split(',')[0])}</b><div class="b-meta">${esc(p.name)}</div></div>`).join('') : '<div class="b-meta">没搜到，换个关键词试试</div>';
            box.querySelectorAll('.board-item').forEach(el => el.onclick = () => { const p = arr[+el.dataset.i]; setSel({ lat: p.lat, lng: p.lng, name: p.name.split(',')[0], address: p.name }); });
          } catch (e) { box.innerHTML = '<div class="b-meta">' + esc(e.message) + '</div>'; }
        }
      };
      $('pkMine26').onclick = async () => { try { const p = await geo26(); setSel(p, true); reverseFill(); } catch (e) { toast(uiErrText38(e)); } };
      $('pkFavs26').onclick = async () => {
        try {
          const d = await api('/api/f26/place-favs');
          if (!d.list.length) return toast('还没有常用地点，去工具箱「常用地点」里加');
          $('pkResults26').innerHTML = d.list.map((f, i) => `<div class="board-item" style="cursor:pointer;" data-i="${i}">⭐ <b>${esc(f.label || f.name)}</b><div class="b-meta">${esc(f.name)} · ${esc(f.address || '')}</div></div>`).join('');
          $('pkResults26').querySelectorAll('.board-item').forEach(el => el.onclick = () => { const f = d.list[+el.dataset.i]; setSel({ lat: f.lat, lng: f.lng, name: f.name, address: f.address }); });
        } catch (e) { toast(uiErrText38(e)); }
      };
      $('pkCancel26').onclick = () => { closeModal(); resolve(null); };
      $('pkOk26').onclick = () => {
        if (!sel) return toast('先选一个地点');
        const out = { lat: sel.lat, lng: sel.lng, name: $('pkName26').value.trim() || '所选位置', address: $('pkAddr26').value.trim() };
        closeModal(); resolve(out);
      };
    });
  }
  window.openMapPicker = openMapPicker;

  /* ---------- 地图查看 showMapView ---------- */
  async function showMapView(points, opts = {}) {
    await loadMapCfg26();
    points = (points || []).filter(p => p && isFinite(p.lat) && isFinite(p.lng));
    if (!points.length) return toast('没有可显示的位置');
    const first = points[0];
    openModal(`<h3>${esc(opts.title || '地图')}</h3>
      <div id="svMap26" style="width:100%; height:320px; border:1px solid var(--border); border-radius:10px; overflow:hidden; background:var(--panel2);"></div>
      <div style="margin-top:8px; max-height:150px; overflow:auto;">${points.map(p => `<div class="board-item"><b>${p.sos ? '🆘 ' : '📍 '}${esc(p.name || '位置')}</b><div class="b-meta">${esc(p.address || '')}${p.at ? ' · ' + fmtTime(p.at) : ''}</div>
        <div class="row" style="margin-top:4px;"><button class="ghost small" data-xcarg1="${esc(navUrl26(p.lat, p.lng, p.name || ''))}" onclick="window.open(this.dataset.xcarg1, '_blank')">🧭 导航去这里</button>
        <button class="ghost small" data-xcarg1="${esc((p.name || '').replace(/'/g, ''))}" onclick="window.shareLocMoment26(${p.lat}, ${p.lng}, this.dataset.xcarg1)">📸 发位置名片动态</button></div></div>`).join('')}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const el = $('svMap26');
    if (MAP26.engine === 'amap') {
      try {
        const A = await loadAMap26();
        const map = new A.Map('svMap26', { zoom: 13, center: [first.lng, first.lat] });
        points.forEach(p => { const mk = new A.Marker({ position: [p.lng, p.lat], title: p.name || '' }); mk.setLabel({ content: esc(p.name || ''), direction: 'top' }); map.add(mk); });
        if (points.length > 1) map.setFitView();
        return;
      } catch {}
    }
    el.innerHTML = `<iframe style="width:100%; height:100%; border:0;" src="https://www.openstreetmap.org/export/embed.html?bbox=${first.lng - 0.02}%2C${first.lat - 0.01}%2C${first.lng + 0.02}%2C${first.lat + 0.01}&layer=mapnik&marker=${first.lat}%2C${first.lng}"></iframe>`;
  }
  window.showMapView = showMapView;
  window.shareLocMoment26 = async (lat, lng, name) => {
    const content = await uiPrompt('动态内容：', { def: '📍 ' + name });
    if (content === null) return;
    try { await api('/api/f26/moment-with-location', { method: 'POST', body: { lat, lng, name, content } }); toast('已发布带位置的动态 📸'); closeModal(); }
    catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 位置消息卡片渲染（包装 renderMsg） ---------- */
  function locExtraOf(m) {
    let ex = {};
    try { ex = JSON.parse(m.extra || '{}'); } catch {}
    if (!isFinite(Number(ex.lat))) { try { const c = JSON.parse(m.content || '{}'); if (isFinite(Number(c.lat))) ex = { lat: Number(c.lat), lng: Number(c.lng), name: c.name || '我的位置', address: '' }; } catch {} }
    return ex;
  }
  const _renderMsg26 = window.renderMsg;
  if (typeof _renderMsg26 === 'function') {
    window.renderMsg = async function (m) {
      const row = await _renderMsg26(m);
      if (m && m.type === 'location' && row && row.querySelector) {
        const ex = locExtraOf(m);
        if (isFinite(Number(ex.lat)) && isFinite(Number(ex.lng))) {
          const bubble = row.querySelector('.bubble');
          if (bubble) {
            const sos = !!ex.sos;
            bubble.innerHTML = `<div style="width:210px; cursor:pointer; ${sos ? 'border:2px solid #e33e12; border-radius:10px; padding:4px;' : ''}">
              <div style="position:relative; height:110px; border-radius:8px; overflow:hidden; background:var(--panel2);">
                <img src="${esc(thumbUrl26(Number(ex.lat), Number(ex.lng)))}" style="width:100%; height:100%; object-fit:cover;" onerror="this.style.display='none'">
                <span style="position:absolute; left:50%; top:42%; transform:translate(-50%,-50%); font-size:22px;">${sos ? '🆘' : '📍'}</span>
              </div>
              <div style="font-weight:600; margin-top:5px; font-size:13.5px;">${sos ? '🆘 紧急求助 · ' : ''}${esc(ex.name || '位置')}</div>
              <div style="font-size:12px; color:var(--muted); white-space:normal;">${esc(ex.address || m.content || '')}</div>
              ${m.created_at ? `<div style="font-size:11px; color:var(--muted); margin-top:2px;">${new Date(m.created_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>` : ''}
              <div style="font-size:12px; color:var(--accent, #0F8FE0); margin-top:2px;">点击查看地图 · 导航 ›</div></div>`;
            bubble.onclick = () => showMapView([{ lat: Number(ex.lat), lng: Number(ex.lng), name: ex.name, address: ex.address, sos: ex.sos }], { title: ex.sos ? '🆘 求助位置' : '📍 位置' });
          }
        }
      }
      return row;
    };
  }

  /* ---------- 聊天「📍 位置」按钮改走选点器 ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    const btn = $('btnLocation');
    if (btn) btn.onclick = async () => {
      if (!currentChat) return toast('先进一个会话');
      const p = await openMapPicker({ title: '发送位置' });
      if (!p) return;
      try {
        await api('/api/f26/send-location', { method: 'POST', body: { convKind: currentChat.kind, convId: currentChat.id, ...p } });
        if (typeof loadHistory === 'function') loadHistory();
      } catch (e) { toast(uiErrText38(e)); }
    };
  });

  /* ---------- 3. 实时位置共享 UI ---------- */
  let locWatch26 = null, locLastSent26 = 0, shareTimer26 = null;
  async function activeShares26() { try { return (await api('/api/f26/share/active')).list || []; } catch { return []; } }
  async function syncLocWatch26() {
    const list = await activeShares26();
    if (list.length && !locWatch26 && navigator.geolocation) {
      locWatch26 = navigator.geolocation.watchPosition(async pos => {
        if (Date.now() - locLastSent26 < 5000) return;
        locLastSent26 = Date.now();
        const p = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) };
        for (const s of await activeShares26()) api('/api/f26/share/update', { method: 'POST', body: { shareId: s.id, ...p } }).catch(() => {});
      }, () => {}, { enableHighAccuracy: true });
    } else if (!list.length && locWatch26 !== null) { navigator.geolocation.clearWatch(locWatch26); locWatch26 = null; }
    return list;
  }
  async function refreshShareBanner26() {
    const panel = $('chatPanel'); if (!panel) return;
    let banner = $('locShareBanner26');
    const list = currentChat && currentChat.kind === 'private' ? (await activeShares26()).filter(s => s.peer_id === currentChat.id) : [];
    if (!list.length) { if (banner) banner.remove(); return; }
    const s = list[0];
    const left = Math.max(0, Math.round((s.ends_at - Date.now()) / 1000));
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'locShareBanner26';
      banner.style.cssText = 'background:#e8f4ff; color:#0b5cad; padding:6px 12px; font-size:12.5px; display:flex; gap:8px; align-items:center; border-bottom:1px solid var(--border);';
      const ml = $('msgList'); if (ml && ml.parentNode) ml.parentNode.insertBefore(banner, ml);
    }
    banner.innerHTML = `<span>📡 正在与 ${esc(s.peer_name)} 共享实时位置 · 剩余 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>
      <button class="ghost small" onclick="window.openShareView26(${s.id})">查看地图</button>
      <button class="ghost small" onclick="window.stopShare26(${s.id})">结束共享</button>`;
  }
  window.stopShare26 = async id => { try { await api('/api/f26/share/stop', { method: 'POST', body: { shareId: id } }); toast('已结束共享'); syncLocWatch26(); refreshShareBanner26(); } catch (e) { toast(uiErrText38(e)); } };
  window.openShareView26 = async shareId => {
    const list = await activeShares26();
    const s = list.find(x => x.id === shareId) || list[0];
    if (!s) return toast('共享已结束');
    const pts = [];
    if (s.my_loc) pts.push({ ...s.my_loc, name: '我' });
    if (s.peer_loc) pts.push({ ...s.peer_loc, name: s.peer_name });
    if (!pts.length) { try { const p = await geo26(); await api('/api/f26/share/update', { method: 'POST', body: { shareId: s.id, ...p } }); pts.push({ ...p, name: '我' }); } catch (e) { return toast(uiErrText38(e)); } }
    await showMapView(pts, { title: '📡 实时位置共享' });
    const box = $('modalBox') || document.body;
    const row = document.createElement('div'); row.className = 'm-row';
    row.innerHTML = `<button class="ghost" onclick="window.openShareView26(${s.id})">🔄 刷新位置</button><button class="primary" onclick="window.stopShare26(${s.id}); closeModal();">结束共享</button>`;
    box.appendChild(row);
  };
  async function startShareFlow26() {
    if (!currentChat || currentChat.kind !== 'private') return toast('实时共享只能在私聊里用');
    const mins = await uiPick({ title: '共享位置多久？', def: 30, options: [
      { value: 15, label: '15 分钟' }, { value: 30, label: '30 分钟' }, { value: 60, label: '1 小时' }] });
    if (mins === null) return;
    try {
      const d = await api('/api/f26/share/start', { method: 'POST', body: { toId: currentChat.id, minutes: Number(mins) || 30 } });
      toast('已开始实时共享 📡');
      try { const p = await geo26(); await api('/api/f26/share/update', { method: 'POST', body: { shareId: d.shareId, ...p } }); } catch (e) { toast(uiErrText38(e)); }
      syncLocWatch26(); refreshShareBanner26();
      window.openShareView26(d.shareId);
    } catch (e) { toast(uiErrText38(e)); }
  }
  // 聊天头加「📡 共享」按钮（私聊）
  const _openChat26 = window.openChat;
  if (typeof _openChat26 === 'function') {
    window.openChat = async function (kind, id) {
      const r = await _openChat26(kind, id);
      const btns = document.querySelector('.chat-head-btns');
      if (btns && !$('btnLocShare26')) {
        const b = document.createElement('button');
        b.className = 'ghost small'; b.id = 'btnLocShare26'; b.title = '实时位置共享'; b.textContent = '📡 共享';
        b.onclick = startShareFlow26;
        btns.appendChild(b);
      }
      const b = $('btnLocShare26'); if (b) b.style.display = kind === 'private' ? '' : 'none';
      syncLocWatch26(); refreshShareBanner26();
      return r;
    };
  }
  setInterval(() => { if (typeof me !== 'undefined' && me) refreshShareBanner26(); }, 20000);
  // socket 实时事件：对方位置更新/开始/结束
  const sockTimer26 = setInterval(() => {
    try {
      if (typeof socket !== 'undefined' && socket && !socket._loc26Bound) {
        socket._loc26Bound = true;
        socket.on('loc:share-start', d => { toast('📡 对方开始和你共享实时位置'); syncLocWatch26(); refreshShareBanner26(); });
        socket.on('loc:update', d => { refreshShareBanner26(); });
        socket.on('loc:share-stop', d => { toast('📡 实时位置共享已结束'); syncLocWatch26(); refreshShareBanner26(); });
        clearInterval(sockTimer26);
      }
    } catch {}
  }, 2000);

  /* ---------- 4. 附近的人 ---------- */
  window.openNearby26 = async () => {
    openModal(`<h3>🧭 附近的人</h3><div id="nbBody26">加载中…</div>
      <div class="m-row"><button class="ghost" id="nbOff26">关闭并清除我的位置</button><button class="primary" onclick="closeModal()">完成</button></div>`);
    $('nbOff26').onclick = async () => { await api('/api/f26/nearby/off', { method: 'POST', body: {} }).catch(() => {}); const c = $('setNearby26'); if (c) c.checked = false; toast('已关闭附近的人，位置已清除'); closeModal(); };
    let d = await api('/api/f26/nearby/list').catch(() => ({ enabled: false, list: [] }));
    if (!d.enabled) {
      $('nbBody26').innerHTML = `<p style="color:var(--muted); font-size:13px;">开启后，你能看到附近也在用小聊的人（只显示约距，不显示精确位置；随时可关）。</p>
        <button class="primary" id="nbOn26" style="width:100%;">开启附近的人</button>`;
      $('nbOn26').onclick = async () => {
        try { const p = await geo26(); await api('/api/f26/nearby/on', { method: 'POST', body: p }); const c = $('setNearby26'); if (c) c.checked = true; toast('已开启（2 小时有效）'); window.openNearby26(); }
        catch (e) { toast(uiErrText38(e)); }
      };
      return;
    }
    $('nbBody26').innerHTML = d.list.length ? d.list.map(u => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;">
      <span><img class="avatar" src="${avatarUrl(u.avatar, u.username)}" style="vertical-align:middle;"> <b>${esc(u.username)}</b> <span class="b-meta">${esc(u.distance_label)}</span></span>
      <span><button class="ghost small" onclick="showProfile(${u.user_id})">资料</button> <button class="primary small" onclick="window.greetNearby26(${u.user_id})">👋 打招呼</button></span></div>`).join('')
      : '<div class="empty-tip">附近暂时没有其他人</div>';
  };
  window.greetNearby26 = async uid => { try { await api('/api/f26/nearby/greet', { method: 'POST', body: { toId: uid } }); toast('招呼已发出 👋'); } catch (e) { toast(uiErrText38(e)); } };

  /* ---------- 9/10/15. 签到 / 足迹 / 排行榜 ---------- */
  window.checkinLoc26 = async () => {
    const p = await openMapPicker({ title: '位置签到', confirmText: '签到' });
    if (!p) return;
    try { await api('/api/f26/checkin', { method: 'POST', body: p }); toast('签到成功，已生成签到动态 📍'); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.openFootprints26 = async () => {
    try {
      const d = await api('/api/f26/footprints');
      openModal(`<h3>🗺 我的足迹（仅自己可见）</h3>
        <div style="max-height:300px; overflow:auto;">${d.list.length ? d.list.map(r => `<div class="board-item" style="cursor:pointer;" data-xcarg1="${esc((r.poi_name || '位置').replace(/'/g, ''))}" data-xcarg2="${esc((r.address || '').replace(/'/g, ''))}" onclick="window.showMapView([{lat:${r.lat}, lng:${r.lng}, name:this.dataset.xcarg1, address:this.dataset.xcarg2, at:${r.created_at}}])">
          ${r.kind === 'checkin' ? '✅ 签到' : '📍 发送'} <b>${esc(r.poi_name || '位置')}</b><div class="b-meta">${esc(r.address || '')} · ${fmtTime(r.created_at)}</div></div>`).join('') : '<div class="empty-tip">还没有足迹，去签到或发个定位吧</div>'}</div>
        ${d.list.length ? '<button class="primary" style="width:100%; margin-top:8px;" onclick="window.footprintsMap26()">在地图上看全部足迹</button>' : ''}
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
      window._footprints26 = d.list;
    } catch (e) { toast(uiErrText38(e)); }
  };
  window.footprintsMap26 = () => { const l = window._footprints26 || []; showMapView(l.map(r => ({ lat: r.lat, lng: r.lng, name: r.poi_name || '位置', address: r.address, at: r.created_at })), { title: '🗺 我的足迹' }); };
  window.openCheckinRank26 = async () => {
    try {
      const d = await api('/api/f26/checkin/rank');
      openModal(`<h3>🏆 本周位置签到榜（好友圈）</h3>${d.list.length ? d.list.map((r, i) => `<div class="board-item">${['🥇', '🥈', '🥉'][i] || (i + 1) + '.'} <b>${esc(r.username)}</b>${r.is_me ? '（我）' : ''} · 签到 ${r.count} 次</div>`).join('') : '<div class="empty-tip">本周还没有人签到</div>'}
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    } catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 12. SOS ---------- */
  window.openSos26 = async () => {
    try {
      const fl = await api('/api/friends/list');
      const friends = (fl && fl.friends) || [];
      if (!friends.length) return toast('还没有好友，SOS 需要发给好友');
      openModal(`<h3>🆘 SOS 紧急求助</h3><p style="color:var(--muted); font-size:12.5px;">会把你的当前位置以醒目的求助卡片发给选中的好友。</p>
        ${friends.map(f => `<label class="check-row"><input type="checkbox" class="sosTo26" value="${f.friend_id || f.id}"> ${esc(f.username || '')}</label>`).join('')}
        <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="sosGo26" style="background:#e33e12;">发送求助</button></div>`);
      $('sosGo26').onclick = async () => {
        const ids = [...document.querySelectorAll('.sosTo26:checked')].map(x => Number(x.value));
        if (!ids.length) return toast('至少选一位好友');
        try {
          const p = await geo26(); const rev = await reverse26(p.lat, p.lng);
          await api('/api/f26/sos', { method: 'POST', body: { toIds: ids, ...p, name: rev.name, address: rev.address } });
          toast('求助已发出 🆘'); closeModal();
        } catch (e) { toast(uiErrText38(e)); }
      };
    } catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 13. 常用地点 ---------- */
  window.openPlaceFavs26 = async () => {
    const d = await api('/api/f26/place-favs').catch(() => ({ list: [] }));
    openModal(`<h3>⭐ 常用地点</h3>
      <div style="max-height:260px; overflow:auto;">${d.list.map(f => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;">
        <span>⭐ <b>${esc(f.label || f.name)}</b><div class="b-meta">${esc(f.name)} · ${esc(f.address || '')}</div></span>
        <span>${currentChat ? `<button class="primary small" onclick="window.sendFavLoc26(${f.id})">发送</button>` : ''} <button class="ghost small" onclick="window.delFavLoc26(${f.id})">删除</button></span></div>`).join('') || '<div class="empty-tip">暂无常用地点</div>'}</div>
      <button class="primary" style="width:100%; margin-top:8px;" onclick="window.addFavLoc26()">＋ 添加常用地点</button>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    window._favs26 = d.list;
  };
  window.addFavLoc26 = async () => {
    const p = await openMapPicker({ title: '添加常用地点', confirmText: '保存' });
    if (!p) return;
    const label = await uiPrompt('给它起个标签（如：家 / 公司 / 学校）：', { def: '家' });
    try { await api('/api/f26/place-favs', { method: 'POST', body: { ...p, label: label || '' } }); toast('已保存 ⭐'); window.openPlaceFavs26(); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.delFavLoc26 = async id => { if (!await uiConfirm('删除这个收藏地点？', { danger: true, okText: '删除' })) return; await api('/api/f26/place-favs/' + id, { method: 'DELETE' }).catch(e => toast(uiErrText38(e))); window.openPlaceFavs26(); };
  window.sendFavLoc26 = async id => {
    const f = (window._favs26 || []).find(x => x.id === id); if (!f || !currentChat) return;
    try { await api('/api/f26/send-location', { method: 'POST', body: { convKind: currentChat.kind, convId: currentChat.id, lat: f.lat, lng: f.lng, name: f.name, address: f.address } }); toast('已发送 📍'); closeModal(); if (typeof loadHistory === 'function') loadHistory(); }
    catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 7. 情侣位置 ---------- */
  window.openCoupleLoc26 = async () => {
    try {
      const d = await api('/api/f26/couple/location');
      if (!d.couple) return toast('还没有绑定情侣关系，先在资料里绑定情侣吧');
      if (!d.visible) {
        const why = d.reason === 'me_off' ? '你还没开启「附近的人」，开启后才能互相看位置' : d.reason === 'partner_off' ? `${d.partner_name} 还没开启「附近的人」` : `${d.partner_name} 还没有可用的位置（让 TA 开着附近的人并上报一次）`;
        openModal(`<h3>💑 情侣位置</h3><p style="color:var(--muted); font-size:13px;">${esc(why)}</p>
          <p style="color:var(--muted); font-size:12.5px;">规则：双方都开启「附近的人」才互相可见，任一方关闭立即不可见。</p>
          <div class="m-row"><button class="ghost" onclick="closeModal()">知道了</button><button class="primary" onclick="closeModal(); window.openNearby26()">去开启</button></div>`);
        return;
      }
      showMapView([{ lat: d.lat, lng: d.lng, name: d.partner_name + ' 的位置', address: d.address || d.poi_name || '', at: d.updated_at }], { title: `💑 ${d.partner_name} · ${d.distance_label || ''}` });
    } catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 8/18. 群集合点 / 群位置接龙 ---------- */
  window.openGroupLoc26 = async () => {
    if (!currentChat || currentChat.kind !== 'group') return toast('请在群聊里打开');
    const gid = currentChat.id;
    const d = await api('/api/f26/groups/' + gid + '/meet').catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    const sols = await api('/api/f26/group-solitaire/group/' + gid).catch(() => []);
    openModal(`<h3>📍 群位置</h3>
      <h4>集合点</h4>
      ${d.meet ? `<div class="board-item"><b>${esc(d.meet.name)}</b><div class="b-meta">${esc(d.meet.address || '')}</div>
        <div class="row" style="margin-top:4px;"><button class="ghost small" data-xcarg1="${esc((d.meet.name || '集合点').replace(/'/g, ''))}" onclick="window.showMapView([{lat:${d.meet.lat}, lng:${d.meet.lng}, name:this.dataset.xcarg1}])">看地图</button>
        <button class="ghost small" onclick="window.reportMeet26(${gid})">上报我的位置</button></div></div>
        ${d.members.filter(m => m.reported).map(m => `<div class="board-item">${esc(m.username)} · 距集合点 ${esc(m.distance_label)}</div>`).join('') || '<div class="b-meta">还没有成员上报位置</div>'}`
      : '<div class="empty-tip">群主/管理员还没设置集合点</div>'}
      <button class="ghost" style="width:100%; margin-top:6px;" onclick="window.setMeet26(${gid})">设置/更新集合点（群主·管理员）</button>
      <h4 style="margin-top:12px;">📍 位置接龙</h4>
      ${sols.map(s => `<div class="board-item"><b>${esc(s.title)}</b><div class="b-meta">${(s.entries || []).map(e => esc(e.username) + '：' + esc(e.name || '')).join('；') || '暂无成员'}</div>
        <button class="primary small" style="margin-top:4px;" onclick="window.joinLocSol26(${s.id})">我也报位置</button></div>`).join('') || '<div class="empty-tip">暂无接龙</div>'}
      <button class="ghost" style="width:100%; margin-top:6px;" onclick="window.createLocSol26(${gid})">发起位置接龙</button>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.setMeet26 = async gid => {
    const p = await openMapPicker({ title: '设置集合点', confirmText: '设置' });
    if (!p) return;
    try { await api('/api/f26/groups/' + gid + '/meet', { method: 'POST', body: p }); toast('集合点已设置 📍'); window.openGroupLoc26(); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.reportMeet26 = async gid => {
    try { const p = await geo26(); await api('/api/f26/groups/' + gid + '/meet/report', { method: 'POST', body: p }); toast('已上报（仅本次，不存档）'); window.openGroupLoc26(); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.createLocSol26 = async gid => {
    try { await api('/api/f26/group-solitaire', { method: 'POST', body: { groupId: gid, title: '📍 位置接龙' } }); toast('接龙已发起'); window.openGroupLoc26(); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.joinLocSol26 = async sid => {
    const p = await openMapPicker({ title: '接龙报位置', confirmText: '提交' });
    if (!p) return;
    try { await api('/api/f26/group-solitaire/' + sid + '/join', { method: 'POST', body: p }); toast('已接龙 📍'); if (currentChat) window.openGroupLoc26(); }
    catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 6/17. 同城动态 / 城市名片 ---------- */
  window.openCityFeed26 = async () => {
    let city = '';
    try { city = (await api('/api/f26/city-card')).city_card || ''; } catch {}
    if (!city) { city = await uiPrompt('输入城市名（如：广安市）：', { def: '' }) || ''; if (!city) return; }
    try {
      const rows = await api('/api/f26/city-feed?city=' + encodeURIComponent(city));
      openModal(`<h3>🏙 同城动态 · ${esc(city)}</h3>
        <div style="max-height:320px; overflow:auto;">${rows.length ? rows.map(m => `<div class="board-item"><b>${esc(m.username || '')}</b> <span class="b-meta">${esc(m.loc_name || '')} · ${fmtTime(m.created_at)}</span><div>${esc(m.content || '')}</div></div>`).join('') : '<div class="empty-tip">这个城市还没有带位置的公开动态</div>'}</div>
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    } catch (e) { toast(uiErrText38(e)); }
  };

  /* ---------- 11. 漂流瓶带距离 ---------- */
  window.openBottleLoc26 = async () => {
    openModal(`<h3>🍾 漂流瓶 · 距离版</h3>
      <textarea id="bottleTxt26" rows="3" placeholder="写点什么放进瓶子…" style="width:100%;"></textarea>
      <div class="row" style="margin-top:6px;"><button class="primary" id="bThrow26">带我的大致位置扔出</button><button class="ghost" id="bPick26">捡一个瓶子</button></div>
      <div id="bottleRes26" style="margin-top:8px;"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('bThrow26').onclick = async () => {
      const content = $('bottleTxt26').value.trim(); if (!content) return toast('先写点内容');
      try { const p = await geo26(); await api('/api/f26/bottles/throw-loc', { method: 'POST', body: { content, ...p } }); toast('瓶子已扔出 🍾（只带大致距离，不暴露坐标）'); $('bottleTxt26').value = ''; }
      catch (e) { toast(uiErrText38(e)); }
    };
    $('bPick26').onclick = async () => {
      try {
        let p = null; try { p = await geo26(); } catch {}
        const d = await api('/api/f26/bottles/pick-loc', { method: 'POST', body: p || {} });
        $('bottleRes26').innerHTML = d.bottle ? `<div class="board-item"><b>${esc(d.bottle.from_name)}</b> <span class="b-meta">${esc(d.bottle.distance_text)}</span><div>${esc(d.bottle.content)}</div></div>` : '<div class="empty-tip">海里暂时没有瓶子</div>';
      } catch (e) { toast(uiErrText38(e)); }
    };
  };

  /* ---------- 工具箱入口 ---------- */
  const _openTools26 = window.openTools;
  if (typeof _openTools26 === 'function') {
    window.openTools = function () {
      _openTools26();
      const box = document.querySelector('#modalBox .row') || document.querySelector('#modalBox');
      if (!box || $('toolsLoc26')) return;
      const wrap = document.createElement('span'); wrap.id = 'toolsLoc26'; wrap.style.display = 'contents';
      wrap.innerHTML = `
        <button class="ghost" onclick="window.openNearby26()">🧭 附近的人</button>
        <button class="ghost" onclick="window.checkinLoc26()">📍 位置签到</button>
        <button class="ghost" onclick="window.openFootprints26()">🗺 我的足迹</button>
        <button class="ghost" onclick="window.openCheckinRank26()">🏆 签到榜</button>
        <button class="ghost" onclick="window.openPlaceFavs26()">⭐ 常用地点</button>
        <button class="ghost" onclick="window.openCoupleLoc26()">💑 情侣位置</button>
        <button class="ghost" onclick="window.openCityFeed26()">🏙 同城动态</button>
        <button class="ghost" onclick="window.openBottleLoc26()">🍾 距离漂流瓶</button>
        <button class="ghost" onclick="window.openGroupLoc26()">📍 群集合点/接龙</button>
        <button class="ghost" onclick="window.openSos26()">🆘 SOS 求助</button>`;
      box.appendChild(wrap);
    };
  }

  /* ---------- 5/17. 资料卡：好友距离 + 城市名片 ---------- */
  const _showProfile26 = window.showProfile;
  if (typeof _showProfile26 === 'function') {
    window.showProfile = async function (uid) {
      const r = await _showProfile26(uid);
      try {
        const card = $('profileCard'); if (!card || card.classList.contains('hidden')) return r;
        const head = card.querySelector('.p-head'); if (!head || head.querySelector('.loc-line26')) return r;
        const [dist, city] = await Promise.all([
          uid === me.id ? Promise.resolve({ visible: false }) : api('/api/f26/distance/' + uid).catch(() => ({ visible: false })),
          api('/api/f26/city-card/' + uid).catch(() => ({ city_card: '' })),
        ]);
        const div = document.createElement('div'); div.className = 'p-line loc-line26';
        div.innerHTML = `${city.city_card ? '🏙 现居：' + esc(city.city_card) + ' ' : ''}${dist.visible ? '· 📍 距你 ' + esc(dist.distance_label) + '（双方都开了附近的人）' : ''}`;
        if (div.textContent.trim()) head.appendChild(div);
      } catch {}
      return r;
    };
  }

  /* ---------- 19. 位置红包封面 ---------- */
  /* 1346 根修: 此前无条件捕获 window.api,加载时 api 未挂载则 _api26=undefined
     且把坏包装装成 window.api,音乐等裸调用全报 _api26 is not a function。
     改为 api 就绪后才包装一次,未就绪轮询等待,绝不安装坏函数。 */
  (function wrapApi26(){
    if (window.__api26Wrapped) return;
    const _api26 = window.api;
    if (typeof _api26 !== 'function') { setTimeout(wrapApi26, 300); return; }
    window.__api26Wrapped = 1;
    window.api = function (path, opts = {}) {
      if (path === '/api/wallet/redpacket/send' && window._rpCover26) {
        opts = { ...opts, body: { ...(opts.body || {}), cover: window._rpCover26 } };
        window._rpCover26 = '';
      }
      return _api26(path, opts);
    };
  })();
  const _btnRp26 = $('btnRedpacket');
  if (_btnRp26) {
    const orig = _btnRp26.onclick;
    _btnRp26.onclick = function (ev) {
      if (orig) orig.call(this, ev);
      let tries = 0;
      const iv = setInterval(() => {
        tries++;
        const bless = $('rpBless');
        if (bless && !$('rpCoverRow26')) {
          const row = document.createElement('label');
          row.id = 'rpCoverRow26'; row.className = 'check-row'; row.style.marginTop = '8px';
          row.innerHTML = '<input type="checkbox" id="rpCoverChk26" class="ios-sw"> 📍 用当前位置名作红包封面';
          bless.parentNode.insertBefore(row, bless.nextSibling);
          $('rpCoverChk26').onchange = async e => {
            if (!e.target.checked) { window._rpCover26 = ''; return; }
            try { const p = await geo26(); const rev = await reverse26(p.lat, p.lng); window._rpCover26 = '📍 ' + (rev.name || '我的位置'); toast('封面将使用：' + window._rpCover26); }
            catch (err) { e.target.checked = false; toast(err.message); }
          };
          clearInterval(iv);
        }
        if (tries > 20) clearInterval(iv);
      }, 100);
    };
  }

  /* ---------- 设置页：位置管理接线 ---------- */
  document.addEventListener('DOMContentLoaded', async () => {
    const nb = $('setNearby26');
    if (nb) {
      try { const d = await api('/api/f26/nearby/list'); nb.checked = !!d.enabled; } catch {}
      nb.onchange = async () => {
        try {
          if (nb.checked) { const p = await geo26(); await api('/api/f26/nearby/on', { method: 'POST', body: p }); toast('附近的人已开启（2 小时有效，随时可关）'); }
          else { await api('/api/f26/nearby/off', { method: 'POST', body: {} }); toast('附近的人已关闭，位置已清除'); }
        } catch (e) { nb.checked = !nb.checked; toast(uiErrText38(e)); }
      };
    }
    const cc = $('setCityCard26');
    if (cc) { try { cc.value = (await api('/api/f26/city-card')).city_card || ''; } catch {} }
    const saveCc = $('btnCityCard26');
    if (saveCc) saveCc.onclick = async () => { try { await api('/api/f26/city-card', { method: 'PUT', body: { text: cc.value.trim() } }); toast('城市名片已保存'); } catch (e) { toast(uiErrText38(e)); } };
    const autoCc = $('btnCityAuto26');
    if (autoCc) autoCc.onclick = async () => { try { const d = await api('/api/f26/city-card/auto', { method: 'POST', body: {} }); cc.value = d.city_card; toast('已按最近位置填：' + d.city_card); } catch (e) { toast(uiErrText38(e)); } };
    const clr = $('btnClearLoc26');
    if (clr) clr.onclick = async () => {
      if (!await uiConfirm('确定清除你的全部位置记录吗？（发送/共享/签到/SOS 记录都会删除，附近的人也会关闭）')) return;
      try { const d = await api('/api/f26/my-locations', { method: 'DELETE' }); toast('已清除 ' + d.deleted + ' 条位置记录'); if (nb) nb.checked = false; }
      catch (e) { toast(uiErrText38(e)); }
    };
    loadMapCfg26();
  });
})();
