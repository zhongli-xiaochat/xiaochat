/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 局域网聊天（免登录·密钥房间·文字/图片/语音消息·语音视频通话） */
(function () {
  let lanSocket = null, lanName = '', lanGid = '', lanPc = null, lanStream = null, lanPeer = null, lanPeers = [];
  function layer() {
    let el = $('lanLayer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'lanLayer';
      el.innerHTML = `
        <div class="lan-head">
          <img src="${(window.__xcMascotBoot&&window.__xcMascotBoot.icon)||'/img/mascot/icon-naimiao.svg'}" style="width:38px; height:38px; border-radius:50%; object-fit:cover;">
          <div style="flex:1;"><b>📡 局域网聊天</b><div class="b-meta" id="lanStatus">未连接</div></div>
          <button class="ghost small" id="lanPeersBtn">房间成员</button>
          <button class="ghost small" id="lanClose">✕ 退出</button>
        </div>
        <div class="lan-msgs" id="lanMsgs"></div>
        <div class="lan-bar">
          <button id="lanImg" title="发图片">${ic20('image', 19)}</button>
          <button id="lanMic" title="按住说话">${ic20('mic', 19)}</button>
          <input id="lanInput" placeholder="输入消息，回车发送…">
          <button id="lanSend">发送</button>
        </div>
        <input type="file" id="lanFile" accept="image/*" style="display:none;">`;
      document.body.appendChild(el);
      $('lanClose').onclick = closeLan;
      $('lanSend').onclick = sendLanText;
      $('lanInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendLanText(); });
      $('lanImg').onclick = () => $('lanFile').click();
      $('lanFile').addEventListener('change', () => {
        const f = $('lanFile').files[0]; if (!f) return;
        const rd = new FileReader();
        rd.onload = () => lanSocket && lanSocket.emit('lan:send', { type: 'image', content: rd.result });
        rd.readAsDataURL(f);
      });
      setupLanMic();
      $('lanPeersBtn').onclick = () => { if (lanSocket) lanSocket.emit('lan:peers'); };
    }
    return el;
  }
  function sysMsg(text) {
    const box = $('lanMsgs'); if (!box) return;
    const d = document.createElement('div');
    d.style.cssText = 'align-self:center; font-size:12px; color:#8a97a5; background:rgba(255,255,255,.7); padding:4px 12px; border-radius:999px;';
    d.textContent = text;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
  }
  function addMsg(m) {
    const box = $('lanMsgs'); if (!box) return;
    const d = document.createElement('div');
    d.className = 'lan-msg' + (m.gid === lanGid ? ' mine' : '');
    let inner = `<div class="lan-name">${esc(m.name)} · ${new Date(m.at).toLocaleTimeString()}</div>`;
    if (m.type === 'image') inner += `<img src="${esc(m.content)}" style="max-width:100%; border-radius:12px;">`;
    else if (m.type === 'audio') inner += `<audio controls src="${esc(m.content)}" style="max-width:220px;"></audio><div class="b-meta">🎤 语音消息 ${esc(m.fileName || '')}</div>`;
    else inner += `<div>${esc(m.content)}</div>`;
    d.innerHTML = inner;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
  }
  function sendLanText() {
    const v = $('lanInput').value.trim();
    if (!v || !lanSocket) return;
    lanSocket.emit('lan:send', { type: 'text', content: v });
    $('lanInput').value = '';
  }
  function setupLanMic() {
    const btn = $('lanMic');
    let rec = null, chunks = [], stream = null;
    btn.addEventListener('pointerdown', async e => {
      e.preventDefault();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        rec = new MediaRecorder(stream); chunks = [];
        rec.ondataavailable = ev => chunks.push(ev.data);
        rec.onstop = () => {
          stream.getTracks().forEach(t => t.stop());
          const blob = new Blob(chunks, { type: 'audio/webm' });
          const rd = new FileReader();
          rd.onload = () => lanSocket && lanSocket.emit('lan:send', { type: 'audio', content: rd.result, fileName: '语音消息' });
          rd.readAsDataURL(blob);
        };
        rec.start(); btn.innerHTML = ic20('record', 19); btn.classList.add('rec');
      } catch { toast('麦克风打不开（需要 HTTPS）'); }
    });
    const stop = () => { if (rec && rec.state === 'recording') { rec.stop(); btn.innerHTML = ic20('mic', 19); btn.classList.remove('rec'); } };
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
  }
  window.openLan = async () => {
    const key = await uiPrompt('输入房间密钥（和朋友约定同一个密钥就能进同一个房间，密钥自己定）：', { def: localStorage.getItem('xc_lan_key') || '' });
    if (!key) return;
    const name = await uiPrompt('你在房间里的昵称：', { def: localStorage.getItem('xc_lan_name') || ('游客' + Math.floor(Math.random() * 900 + 100)) });
    if (!name) return;
    localStorage.setItem('xc_lan_key', key);
    localStorage.setItem('xc_lan_name', name);
    lanName = name;
    layer().classList.add('open');
    $('lanMsgs').innerHTML = '';
    /* v1.23.11 连接中提示连上即撤，不再挂在消息区 */
    const lanConnecting = document.createElement('div');
    lanConnecting.id = 'lanConnecting1241';
    lanConnecting.style.cssText = 'align-self:center; font-size:12px; color:#8a97a5; background:rgba(255,255,255,.7); padding:4px 12px; border-radius:999px;';
    lanConnecting.textContent = '正在连接房间…';
    $('lanMsgs').appendChild(lanConnecting);
    if (lanSocket) lanSocket.disconnect();
    /* (34) 登录后不可用根因修复：socket.io-client 会按命名空间缓存连接——主会话 socket 先以
       io({auth}) 连了 '/'，这里再 io('/', {auth:{lanKey}}) 拿到的是同一个已连接 socket，
       lanKey 认证根本不会发出去，服务端不认它是局域网访客。必须 forceNew 建独立连接。 */
    lanSocket = io('/', { query: { lanKey: key }, auth: { lanKey: key, lanName: name }, transports: ['websocket', 'polling'], forceNew: true });
    lanSocket.on('connect', () => { $('lanStatus').textContent = '已连接 · ' + name; const c = $('lanConnecting1241'); if (c) c.remove(); });
    lanSocket.on('lan:joined', d => { lanGid = d.gid; const c = $('lanConnecting1241'); if (c) c.remove(); $('lanStatus').textContent = '已连接 · ' + name + ' · 房间 ' + d.count + ' 人'; });
    lanSocket.on('lan:system', d => sysMsg(d.text));
    lanSocket.on('lan:msg', addMsg);
    lanSocket.on('lan:peers', async peers => {
      lanPeers = peers;
      if (!peers.length) { toast('房间里暂时只有你一个人'); return; }
      const gid = await uiPick({ title: '给谁打电话？', searchable: true,
        options: peers.map(p => ({ value: p.gid, label: p.name })) });
      const p = peers.find(x => x.gid === gid);
      if (p) { if (await uiConfirm('要视频通话还是语音通话？', { title: '给 ' + p.name + ' 打电话', okText: '📹 视频通话', cancelText: '📞 语音通话' })) lanCall(p.gid, true); else lanCall(p.gid, false); }
    });
    lanSocket.on('call:invite', async d => {
      if (await uiConfirm(`📞 ${d.name} 邀请你${d.video ? '视频' : '语音'}通话，接听吗？`)) lanAccept(d);
      else lanSocket.emit('call:reject', { to: d.from });
    });
    lanSocket.on('call:accept', async () => {
      if (!lanPc) return;
      const offer = await lanPc.createOffer();
      await lanPc.setLocalDescription(offer);
      lanSocket.emit('call:sdp', { to: lanPeer, sdp: lanPc.localDescription });
      sysMsg('通话已接通');
    });
    lanSocket.on('call:sdp', async d => {
      if (!lanPc) return;
      await lanPc.setRemoteDescription(new RTCSessionDescription(d.sdp));
      if (d.sdp.type === 'offer') {
        const ans = await lanPc.createAnswer();
        await lanPc.setLocalDescription(ans);
        lanSocket.emit('call:sdp', { to: lanPeer, sdp: lanPc.localDescription });
        sysMsg('通话已接通');
      }
    });
    lanSocket.on('call:ice', async d => { if (lanPc && d.candidate) { try { await lanPc.addIceCandidate(new RTCIceCandidate(d.candidate)); } catch {} } });
    lanSocket.on('call:reject', () => { sysMsg('对方拒绝了通话'); lanCleanup(); });
    lanSocket.on('call:hangup', () => { sysMsg('通话已结束'); lanCleanup(); });
    lanSocket.on('connect_error', e => sysMsg('❌ 连接失败：' + e.message));
  };
  function lanNewPc() {
    lanPc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    lanPc.onicecandidate = e => { if (e.candidate && lanPeer) lanSocket.emit('call:ice', { to: lanPeer, candidate: e.candidate }); };
    lanPc.ontrack = e => {
      let a = $('lanRemoteAudio');
      if (!a) { a = document.createElement('audio'); a.id = 'lanRemoteAudio'; a.autoplay = true; document.body.appendChild(a); }
      a.srcObject = e.streams[0];
      if (e.track.kind === 'video') {
        let v = $('lanRemoteVideo');
        if (!v) { v = document.createElement('video'); v.id = 'lanRemoteVideo'; v.autoplay = true; v.playsInline = true; v.style.cssText = 'position:fixed; right:14px; bottom:86px; width:180px; border-radius:14px; z-index:190; box-shadow:0 10px 30px rgba(0,0,0,.3);'; document.body.appendChild(v); }
        v.srcObject = e.streams[0];
      }
    };
    return lanPc;
  }
  async function lanCall(peerGid, video) {
    lanPeer = peerGid;
    try { lanStream = video ? (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: true, width: 1280, height: 720 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: true })) : await navigator.mediaDevices.getUserMedia({ audio: true, video: false }); }
    catch { toast('需要麦克风/摄像头权限（HTTPS）'); return; }
    lanNewPc();
    lanStream.getTracks().forEach(t => lanPc.addTrack(t, lanStream));
    lanSocket.emit('call:invite', { to: peerGid, video: !!video, name: lanName });
    sysMsg('正在呼叫…（通话中再点「房间成员」可挂断重拨）');
    showHangup();
  }
  async function lanAccept(d) {
    lanPeer = d.from;
    try { lanStream = d.video ? (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: true, width: 1280, height: 720 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: true })) : await navigator.mediaDevices.getUserMedia({ audio: true, video: false }); }
    catch { toast('需要麦克风/摄像头权限'); lanSocket.emit('call:reject', { to: d.from }); return; }
    lanNewPc();
    lanStream.getTracks().forEach(t => lanPc.addTrack(t, lanStream));
    lanSocket.emit('call:accept', { to: d.from });
    showHangup();
  }
  function showHangup() {
    sysMsg('📞 通话中… 输入 /hangup 发送可挂断');
    const input = $('lanInput');
    input.addEventListener('keydown', function h(e) {
      if (e.key === 'Enter' && input.value.trim() === '/hangup') {
        if (lanPeer) lanSocket.emit('call:hangup', { to: lanPeer });
        lanCleanup(); sysMsg('已挂断');
        input.removeEventListener('keydown', h);
      }
    });
  }
  function lanCleanup() {
    if (lanStream) lanStream.getTracks().forEach(t => t.stop());
    if (lanPc) { try { lanPc.close(); } catch {} }
    lanPc = null; lanStream = null; lanPeer = null;
    const v = $('lanRemoteVideo'); if (v) v.remove();
  }
  function closeLan() {
    if (lanSocket) lanSocket.disconnect();
    lanSocket = null;
    lanCleanup();
    layer().classList.remove('open');
  }
  document.addEventListener('DOMContentLoaded', () => {
    const b = $('btnLanEntry');
    if (b) b.onclick = openLan;
  });
  /* (34) 登录后入口：旧实现挂到 .sidebar .side-head / .topbar（现布局里不存在）→ 永远注入不进去；
     改为确保发现页功能广场里有「局域网聊天」格子（features21 的 hub 已含该入口，这里只做兜底校验，不重复注入）。 */
  setInterval(() => {
    if (!me || $('btnLanEntry2')) return;
    const hub = $('featureHub');
    if (hub && !hub.innerHTML.includes('openLan()')) {
      const b = document.createElement('button');
      b.id = 'btnLanEntry2'; b.className = 'hub34-cell'; b.innerHTML = '<span class="hub34-ic">' + (window.ic20 ? ic20('radio', 22) : '') + '</span><span>局域网聊天</span>';
      b.onclick = openLan;
      const grid = hub.querySelector('.hub34-grid');
      if (grid) grid.appendChild(b);
    }
  }, 3000);
})();

/* 新功能入口：每日一句 + 快捷回复（工具箱） */
(function () {
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const q = document.createElement('button'); q.className = 'ghost'; q.textContent = '🌅 每日一句';
    q.onclick = async () => { const d = await api('/api/f16/quote').catch(() => null); if (d) toast('🌅 ' + d.quote); };
    box.appendChild(q);
    const r = document.createElement('button'); r.className = 'ghost'; r.textContent = '⚡ 快捷回复';
    r.onclick = openQuickRepliesF16;
    box.appendChild(r);
  };
  window.openQuickRepliesF16 = async () => {
    const rows = await api('/api/f16/quick-replies').catch(() => []);
    openModal('<h3>⚡ 快捷回复（点一条直接填进输入框）</h3>' + (rows || []).map(x => `<div class="board-item" style="cursor:pointer;" onclick="useQuickF16(${x.id}, this)">${esc(x.text)} <button class="ghost small" onclick="event.stopPropagation(); delQuickF16(${x.id})">删</button></div>`).join('') +
      '<div class="row"><input id="qrTxt" placeholder="新的快捷回复" style="flex:1;"><button class="primary" onclick="addQuickF16()">添加</button></div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    window._quickMap = {}; (rows || []).forEach(x => window._quickMap[x.id] = x.text);
  };
  window.useQuickF16 = (id) => { const inp = $('msgInput'); if (inp) { inp.value = window._quickMap[id] || ''; inp.focus(); } closeModal(); };
  window.addQuickF16 = async () => { const r = await api('/api/f16/quick-replies', { method: 'POST', body: { text: $('qrTxt').value } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) openQuickRepliesF16(); };
  window.delQuickF16 = async (id) => { if (!await uiConfirm('删除这条快捷回复？', { danger: true, okText: '删除' })) return; await api('/api/f16/quick-replies/' + id, { method: 'DELETE' }).catch(() => {}); openQuickRepliesF16(); };
})();
