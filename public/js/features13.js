/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* PWA + 离线推送 + 语音/视频通话 + 扫码加好友 + 群游戏 + 关怀模式 + 注销/导出 + 商家入驻 */
(function () {
  /* ---------- PWA & Push ---------- */
  /* (v1.10) APK 内绝不走 Web Push：WebView 里没有 Notification/PushManager，
     旧代码照走必抛「Notification is not defined」并弹「需要 HTTPS」吓人报错。
     APK 改走原生桥（window.AndroidBridge，契约见 keepalive-push.js）；
     网页版保留 Web Push，不支持/失败时静默降级、只给一句人话提示。 */
  const isNativeApp13 = () => !!(
    (window.__XC_VERSION__ && window.__XC_VERSION__.inApp) || window.__XC_APP__
    || window.XCBridge || window.AndroidBridge
    || location.hostname === 'appassets.androidplatform.net');
  window.__xcIsNativeApp = isNativeApp13;
  if (!isNativeApp13() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js?v=1348').catch(() => {}); /* v1.23.56 全站唯一注册入口 */
  }
  const webPushSupported = () => !isNativeApp13()
    && 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
  window.enablePushF13 = async () => {
    if (isNativeApp13()) {
      if (window.xcNativePush && window.xcNativePush.setEnabled(true)) {
        localStorage.removeItem('xc_push_off');
        toast('离线推送已开启，退出 App 也能收到消息提醒');
      } else if (window.openKeepAliveGuide) {
        window.openKeepAliveGuide(); // 桥方法未就绪：打开保活引导页，不报错
      } else {
        toast('在「设置 → 保活与推送」里开启，就能收到离线提醒');
      }
      return;
    }
    if (!webPushSupported()) { toast('这个浏览器不支持离线推送，不影响正常聊天'); return; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('通知权限没开，去浏览器设置里允许通知'); return; }
      const { key } = await api('/api/f12/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) });
      await api('/api/f12/push/subscribe', { method: 'POST', body: sub.toJSON() });
      localStorage.removeItem('xc_push_off');
      toast('🔔 离线推送已开启，关掉网页也能收到消息提醒');
    } catch (e) { toast('离线推送没开成，不影响正常聊天，稍后可在设置里重试'); }
  };
  window.disablePushF13 = async () => {
    if (isNativeApp13()) {
      if (window.xcNativePush) window.xcNativePush.setEnabled(false);
      localStorage.setItem('xc_push_off', '1');
      toast('🔕 离线推送已关闭（可在设置里随时重新开启）');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await api('/api/f12/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    } catch {}
    localStorage.setItem('xc_push_off', '1');
    toast('🔕 离线推送已关闭（可在设置里随时重新开启）');
  };
  /* 离线推送默认开启（仅网页版）：已授权静默订阅；未决定先出说明卡；被拒绝静默降级。
     APK 内由原生推送+保活负责，绝不弹 Web Push 引导。 */
  async function subscribePushSilently() {
    if (!webPushSupported()) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const { key } = await api('/api/f12/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key) });
      await api('/api/f12/push/subscribe', { method: 'POST', body: sub.toJSON() });
    } catch {}
  }
  function maybeAutoPush() {
    if (!webPushSupported()) return;
    if (localStorage.getItem('xc_push_off') === '1') return;
    if (Notification.permission === 'granted') { subscribePushSilently(); return; }
    if (Notification.permission === 'denied') return; // 浏览器已拒绝：静默降级
    if (localStorage.getItem('xc_push_asked') === '1') return;
    localStorage.setItem('xc_push_asked', '1');
    openModal(`<h3>🔔 开启消息推送？</h3>
      <div class="b-meta" style="line-height:1.7;">小聊的离线推送<b>默认开启</b>：关掉网页也能收到新消息、红包与重要提醒，不错过任何一条。<br>点「开启推送」后，浏览器会弹出系统授权框，允许即可；不开启也不影响正常使用，之后可在「设置 → 通知推送」里随时开关。</div>
      <div class="row" style="margin-top:12px;"><button class="primary grow" onclick="closeModal(); enablePushF13()">开启推送</button><button class="ghost" onclick="closeModal()">以后再说</button></div>`);
  }
  const _pushWait = setInterval(() => {
    if (window.me && me.id) { clearInterval(_pushWait); setTimeout(maybeAutoPush, 2500); }
  }, 1200);
  /* 设置页推送开关行（注入 #pageSettingsDetail 的「通知」分组） */
  setInterval(() => {
    const page = $('pageSettingsDetail');
    if (!page || page.classList.contains('hidden') || $('setPushRow')) return;
    const firstSection = page.querySelector('.set-section');
    if (!firstSection) return;
    const native = isNativeApp13();
    const off = native && window.xcNativePush && window.xcNativePush.isEnabled() != null
      ? !window.xcNativePush.isEnabled()
      : localStorage.getItem('xc_push_off') === '1';
    const state = native
      ? (off ? '已关闭 · App 原生推送' : '已开启 · App 原生推送，保活设置在下方')
      : (off ? '已关闭' : (('Notification' in window && Notification.permission === 'granted') ? '已开启' : '默认开启（待授权）'));
    const sec = document.createElement('div');
    sec.className = 'set-section'; sec.setAttribute('data-set-group', ''); sec.id = 'setPushRow';
    sec.innerHTML = `<div class="set-group-title">通知</div><div class="set-group">
      <div class="wx-row set-line"><span class="wx-row-label">🔔 通知推送</span><span class="wx-row-hint-inline">${state}</span><span class="wx-flex"></span><input type="checkbox" class="ios-sw" id="setPushSw" ${off ? '' : 'checked'}></div>
    </div>`;
    firstSection.after(sec);
    const sw = $('setPushSw');
    if (sw) sw.addEventListener('change', () => togglePushSetting());
  }, 1500);
  window.togglePushSetting = async () => {
    if (localStorage.getItem('xc_push_off') === '1'
      || (isNativeApp13() && window.xcNativePush && window.xcNativePush.isEnabled() === false)) {
      await enablePushF13();
    } else { await disablePushF13(); }
    const row = $('setPushRow'); if (row) row.remove();
  };
  function urlB64ToUint8(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }
  /* ---------- 关怀模式（大字体） ---------- */
  if (localStorage.getItem('xc_care') === '1') document.body.classList.add('care-mode');
  window.toggleCareF13 = () => {
    const on = document.body.classList.toggle('care-mode');
    localStorage.setItem('xc_care', on ? '1' : '0');
    toast(on ? '👴 关怀模式已开：字体放大' : '关怀模式已关');
  };
  /* ---------- 工具箱扩展 ---------- */
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add(isNativeApp13() ? '🔔 保活与推送设置' : '🔔 开启离线推送',
      () => { if (isNativeApp13() && window.openKeepAliveGuide) window.openKeepAliveGuide(); else enablePushF13(); });
    add('📷 扫码加好友', openScanF13);
    add('🏪 商家入驻', openShopApplyF13);
    add('👴 关怀模式', toggleCareF13);
    add('⬇️ 导出我的数据', async () => {
      const data = await api('/api/f12/me/export').catch(e => { toast(uiErrText38(e)); return null; });
      if (!data) return;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'xiaochat-my-data.json'; a.click();
      toast('⬇️ 数据已导出');
    });
  };
  /* ---------- 扫码加好友 ---------- */
  window.openScanF13 = async () => {
    /* (v1.16.1) 统一走新扫码页（石墨 UI/1x 主摄/捏合变焦）；bundle 未就绪时才用下方旧弹窗兜底 */
    if (window.openScan37) return window.openScan37();
    openModal(`<h3>扫码加好友</h3>
      <video id="scanVideo" autoplay playsinline style="width:100%; border-radius:12px; background:#000;"></video>
      <div class="b-meta" id="scanTip">把对方的个人二维码放进画面…（或手动输入对方 ID）</div>
      <div class="row"><input id="scanUid" type="number" placeholder="对方用户 ID" style="flex:1;"><button class="primary" id="scanAdd">加好友</button></div>
      <div class="field"><label>我的二维码（给别人扫）</label><div style="text-align:center;"><canvas class="xc-local-qr" data-qr-text="${'XIAOCHAT-USER:' + (me ? me.id : '')}" width="180" height="180" style="border-radius:10px;"></canvas></div>
      <div class="b-meta" style="text-align:center;">我的 ID：${me ? me.id : ''} · ${me ? esc(me.username) : ''}</div></div>
      <div class="m-row"><button class="ghost" onclick="stopScanF13()">关闭</button></div>`);
    $('scanAdd').onclick = async () => {
      const id = Number($('scanUid').value);
      if (!id) return;
      const r = await api('/api/friends/request', { method: 'POST', body: { toId: id } }) // (v1.15) 服务端是单数 /request，旧版复数恒 404，扫码手动加好友永远失败.catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('✅ 好友申请已发送'); stopScanF13(); }
    };
    try {
      const stream = (window.xcCam ? await window.xcCam.open({ facing: 'environment', audio: false, width: 1920, height: 1080 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ zoom: 1 }] }, audio: false }));
      const video = $('scanVideo');
      if (!video) { stream.getTracks().forEach(t => t.stop()); return; }
      video.srcObject = stream;
      window._scanStream = stream;
      if ('BarcodeDetector' in window) {
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        window._scanIv = setInterval(async () => {
          try {
            const codes = await det.detect(video);
            if (codes && codes[0]) {
              const m = String(codes[0].rawValue || '').match(/XIAOCHAT-USER:(\d+)/);
              if (m) { $('scanUid').value = m[1]; $('scanTip').textContent = '✅ 已识别 ID ' + m[1] + '，点「加好友」'; clearInterval(window._scanIv); }
            }
          } catch {}
        }, 600);
      } else $('scanTip').textContent = '当前浏览器不支持自动扫码，请手动输入对方 ID（对方在「我的二维码」里能看到）';
    } catch { const t = $('scanTip'); if (t) t.textContent = '摄像头打不开（需要 HTTPS），请手动输入对方 ID'; }
  };
  window.stopScanF13 = () => {
    clearInterval(window._scanIv);
    if (window._scanStream) window._scanStream.getTracks().forEach(t => t.stop());
    closeModal();
  };
  /* ---------- 商家入驻 ---------- */
  /* (22) 入驻表单重做：门店信息卡 + 资质材料卡（门头照/执照多图/门店视频）+ 固定提交钮 + 协议勾选；
     首道菜改为可选的「先加一道招牌菜」；传 shopId 时=被驳回申请的重新编辑（后端原地更新同一条记录）。 */
  window.openShopApplyF13 = async (reeditId) => {
    const mine = await api('/api/f12/shops/mine').catch(() => []);
    const re = reeditId ? (mine || []).find(s => s.id === reeditId) : null;
    const oldItems = re ? (() => { try { return JSON.parse(re.items || '[]'); } catch { return []; } })() : [];
    const oldMats = re ? (() => { try { return JSON.parse(re.materials || '[]'); } catch { return []; } })() : [];
    window._apply22 = { cover: re ? (re.cover || '') : '', materials: [...oldMats], video: re ? (re.video || '') : '' };
    const stTxt = s => s.status === 'approved' ? '已上架' : s.status === 'pending' ? '待审核' : '已驳回';
    openModal(`<div class="apply22">
      <h3>商家入驻</h3>
      <div class="b-meta" style="margin-bottom:10px;">${re ? '修改后重新提交，平台会重新审核；审核结果同步到商家中心「消息与申请」。' : '提交后由平台审核，结果会同步到商家中心「消息与申请」，订单收入直接进你的钱包。'}</div>
      ${!re ? (mine || []).map(s => `<div class="board-item"><b>${esc(s.name)}</b> · ${esc(s.kind)} · 状态：${stTxt(s)}${s.status === 'rejected' && s.reject_reason ? `<div style="color:#c0271a;">驳回原因：${esc(s.reject_reason)}</div>` : ''}</div>`).join('') : ''}
      <div class="board-item apply22-card"><b>门店信息</b>
        <div class="field"><label>店名</label><input id="ap22Name" placeholder="如：阿婆糖水铺" value="${re ? esc(re.name) : ''}"></div>
        <div class="field"><label>分类 / 类型</label><div class="row"><select id="ap22Cat" style="flex:1;"><option value="">选择分类</option>${['餐饮', '饮品', '甜品', '商超'].map(c => `<option ${re && re.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select><select id="ap22Kind" style="flex:1;"><option ${re && re.kind === '外卖' ? 'selected' : ''}>外卖</option><option ${re && re.kind === '团购' ? 'selected' : ''}>团购</option></select></div></div>
        <div class="field"><label>门店位置</label><input id="ap22Loc" placeholder="如：幸福路 12 号" value="${re ? esc(re.location || '') : ''}"></div>
        <div class="field"><label>营业时间</label><input id="ap22Hours" placeholder="如 09:00-22:00" value="${re ? esc(re.open_hours || '') : ''}"></div>
        <div class="field"><label>店铺公告</label><input id="ap22Notice" placeholder="如：新店开业，全场 9 折" value="${re ? esc(re.notice || '') : ''}"></div>
        <div class="field"><label>先加一道招牌菜（可选，之后在菜品管理里无限加）</label><div class="row"><input id="ap22Dish" placeholder="招牌菜名" style="flex:1;" value="${oldItems[0] ? esc(oldItems[0].name) : ''}"><input id="ap22DishPrice" type="number" placeholder="价格（元）" style="width:110px;" value="${oldItems[0] ? oldItems[0].price_cents / 100 : ''}"></div></div>
      </div>
      <div class="board-item apply22-card"><b>资质材料</b>
        <div class="field"><label>门头照片（作为店铺封面展示）</label>
          <div class="apply22-up" id="ap22CoverBox">${window._apply22.cover ? `<img src="${esc(window._apply22.cover)}" alt="">` : '<span>＋ 上传门头照</span>'}</div></div>
        <div class="field"><label>资质图片（营业执照等，可选，可多张）</label>
          <div class="apply22-up" id="ap22MatBox"><span>＋ 上传资质图片</span></div>
          <div id="ap22Mats" class="dish-thumbs22"></div></div>
        <div class="field"><label>门店视频（可选，一段）</label>
          <div class="apply22-up" id="ap22VideoBox"><span>＋ 上传门店视频</span></div>
          <div id="ap22VideoPrev">${window._apply22.video ? `<video src="${esc(window._apply22.video)}" controls playsinline style="width:180px; border-radius:10px;"></video>` : ''}</div></div>
      </div>
      <label class="apply22-agree"><input type="checkbox" id="ap22Agree" style="width:auto;"> 我已阅读并同意《商家入驻协议》：如实填写资料，审核结果以平台通知为准</label>
      <div class="apply22-foot"><button class="primary" id="ap22Go">${re ? '保存并重新提交' : '提交入驻申请'}</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>
    </div>`);
    const renderMats = () => { $('ap22Mats').innerHTML = window._apply22.materials.map((u, i) => `<span class="dish-thumb22"><img src="${esc(u)}" alt=""><button onclick="window._apply22.materials.splice(${i},1); document.querySelector('#ap22Mats').innerHTML=''; window._ap22RenderMats()">×</button></span>`).join(''); };
    window._ap22RenderMats = renderMats; renderMats();
    const pick = (kind, cb) => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = kind === 'video' ? 'video/*' : 'image/*';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { cb((await upload(kind, f)).url); } catch (e) { toast(uiErrText38(e)); } };
      inp.click();
    };
    $('ap22CoverBox').onclick = () => pick('image', url => { window._apply22.cover = url; $('ap22CoverBox').innerHTML = `<img src="${esc(url)}" alt="">`; });
    $('ap22MatBox').onclick = () => pick('image', url => { window._apply22.materials.push(url); renderMats(); });
    $('ap22VideoBox').onclick = () => pick('video', url => { window._apply22.video = url; $('ap22VideoPrev').innerHTML = `<video src="${esc(url)}" controls playsinline style="width:180px; border-radius:10px;"></video>`; });
    $('ap22Go').onclick = async () => {
      if (!$('ap22Agree').checked) return toast('请先勾选同意入驻协议');
      const name = $('ap22Name').value.trim(); if (!name) return toast('店名必填');
      const dn = $('ap22Dish').value.trim(), dp = Math.round(Number($('ap22DishPrice').value) * 100);
      const body = { name, kind: $('ap22Kind').value, category: $('ap22Cat').value, location: $('ap22Loc').value.trim(), open_hours: $('ap22Hours').value.trim(), notice: $('ap22Notice').value.trim(),
        cover: window._apply22.cover, materials: window._apply22.materials, video: window._apply22.video,
        items: dn && dp > 0 ? [{ name: dn, price_cents: dp }] : [] };
      if (re) body.shop_id = re.id;
      const r = await api('/api/f12/shops/apply', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('已提交，等平台审核，结果看商家中心「消息与申请」'); closeModal(); if (typeof foodRender === 'function' && window.FOOD && FOOD.view === 'center') foodRender(); }
    };
  };
  /* ---------- 语音/视频通话 (13) UI 重做：呼叫中/通话中两态、玻璃卡、真媒体控制、小窗气泡、PiP ----------
     WebRTC 信令与媒体链路沿用原实现，只重做 UI 层、状态呈现与小窗逻辑。 */
  /* (v1.16.1·③) 通话状态机统一管理：
     idle → calling/incoming → connecting → connected ⇄ reconnecting → idle。
     旧版无状态：通话中再来电覆盖 callPeer 孤儿化旧 pc/轨道、连点接听双开摄像头、
     getMedia 等待期挂断后摄像头照开、ICE candidate 早于 remoteDescription 被丢弃、
     断网/切网/对方异常退出界面永远停在「通话中」、无响铃/连接超时、无自适应码率。
     现：状态守卫 + 世代号(gen)作废迟到异步 + pending ICE 队列 + 完美协商防 glare
     + ICE restart 自愈(主叫发起/被叫请求) + getStats 自适应码率分档 + 全量释放。 */
  let pc = null, localStream = null, remoteStream = null, callPeer = null, callTimer = null;
  let callVideo = false, callMuted = false, callFacing = 'user', callSpeakerOn = false, callSec = 0;
  let callState = 'idle', callGen = 0, isCaller = false, makingOffer = false;
  let pendingIce = [], ringTimer = null, connectTimer = null, statsTimer = null;
  let iceRestartTries = 0, iceRestartTimer = null, disconnectGraceTimer = null;
  let holdLocal = false, holdRemote = false, switchingCam = false, bgVideoOff = false;
  let qualityTier = 1, goodSamples = 0, lastBytesSent = 0, lastStatsAt = 0;
  const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
  /* 自适应分档：弱网降码率/分辨率/帧率，WiFi 好网升回。scale=scaleResolutionDownBy */
  const QUALITY_TIERS = [
    { maxBitrate: 2500000, scale: 1, fps: 30, audio: 64000 },
    { maxBitrate: 1200000, scale: 1, fps: 24, audio: 48000 },
    { maxBitrate: 600000, scale: 1.5, fps: 20, audio: 32000 },
    { maxBitrate: 300000, scale: 2, fps: 15, audio: 24000 },
    { maxBitrate: 150000, scale: 3, fps: 10, audio: 16000 },
  ];
  window.__xcCallState = () => ({ state: callState, peer: callPeer, video: callVideo, held: holdLocal || holdRemote });
  function nativeBridge() { return window.XCBridge || window.AndroidBridge || null; }
  function setCallState(s) {
    callState = s;
    const active = s !== 'idle';
    try { const b = nativeBridge(); if (b && b.setCallActive) b.setCallActive(active); } catch {}
    try {
      window.dispatchEvent(new CustomEvent('xc-call-state', {
        detail: { action: active ? 'call_start' : 'call_end', state: s },
      }));
    } catch {}
    if (!active) {
      try { const b = nativeBridge(); if (b && b.hideCallFloat) b.hideCallFloat(); } catch {}
      try { const b = nativeBridge(); if (b && b.cancelIncomingCall) b.cancelIncomingCall(); } catch {}
    }
  }
  function callStatusText() {
    if (holdLocal) return '通话保持中（系统电话）';
    if (holdRemote) return '对方通话保持中…';
    if (callState === 'reconnecting') return '网络不稳定，正在重连…';
    if (callState === 'connecting') return '正在接通…';
    return '通话中 ' + fmtCallSec();
  }
  function refreshCallStatus() {
    const name = document.querySelector('.call-name');
    if (name && (callState === 'connected' || callState === 'reconnecting' || callState === 'connecting')) {
      name.textContent = callStatusText(); name.classList.remove('calling');
    }
    const bub = $('callMiniBubble');
    if (bub && !bub.classList.contains('hidden')) bub.textContent = fmtCallSec();
  }
  const CALL_SVG = {
    mic: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M9 9v2a3 3 0 0 0 5.1 2M15 10V6a3 3 0 0 0-5.9-.8"/><path d="M5 11a7 7 0 0 0 11.5 5.3M12 18v3"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l5 4V6l-5 4H4Z"/><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10"/></svg>',
    cam: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="12" cy="12.5" r="3.2"/></svg>',
    mini: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><rect x="12.5" y="12" width="6" height="4.5" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    pip: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M20 9.5 15 12l5 2.5Z" fill="currentColor" stroke="none"/></svg>',
    hang: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 13.5c-2.9 0-5.7-1.1-7.9-3.1-.5-.5-.6-1.3-.1-1.9l1.7-2c.4-.5 1.2-.6 1.8-.2l1.6 1.1c.5.4.7 1 .4 1.6l-.7 1.4a12.6 12.6 0 0 0 3.2 1.9l1.4-.7c.6-.3 1.2-.1 1.6.4l1.1 1.6c.4.6.3 1.4-.2 1.8l-2 1.7c-.6.5-1.4.4-1.9-.1-2-2.2-4.9-3.2-8-3.2Z" transform="rotate(135 12 12)"/></svg>',
    accept: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M6.6 3.2c.5-.5 1.3-.5 1.8 0l1.9 2c.4.5.5 1.2.1 1.7l-1 1.5a12.5 12.5 0 0 0 5.2 5.2l1.5-1c.5-.4 1.2-.3 1.7.1l2 1.9c.5.5.5 1.3 0 1.8l-1.1 1.1c-.6.6-1.4.8-2.2.6C10.6 17.3 6.7 13.4 5.9 7.6c-.1-.8 0-1.6.6-2.2Z"/></svg>',
  };
  function callLayerEl() {
    let el = $('callLayer');
    if (!el) { el = document.createElement('div'); el.id = 'callLayer'; document.body.appendChild(el); }
    el.onclick = e => { e.stopPropagation(); };
    return el;
  }
  function callPeerInfo() {
    const c = (typeof conversations !== 'undefined' ? conversations : []).find(x => x.kind === 'private' && x.id === callPeer);
    return { name: (c && c.name) || (currentChat && currentChat.id === callPeer ? currentChat.name : '') || '好友', avatar: c ? c.avatar : '' };
  }
  function callCardHTML(state, peerName, peerAvatar, incomingVideo) {
    const vid = state === 'incoming' ? incomingVideo : callVideo;
    const statusText = state === 'calling' ? '正在呼叫' : state === 'incoming' ? `邀请你${vid ? '视频' : '语音'}通话` : '通话中 00:00';
    let controls = '';
    if (state === 'incoming') {
      controls = `<button class="call-ctl accept" onclick="acceptCallF13(${vid ? 'true' : 'false'})" title="接听">${CALL_SVG.accept}</button>
        <button class="call-ctl hang" onclick="rejectCallF13()" title="拒绝">${CALL_SVG.hang}</button>`;
    } else if (state === 'calling') {
      controls = `<button class="call-ctl hang" onclick="hangupCallF13()" title="挂断">${CALL_SVG.hang}</button>`;
    } else {
      controls = `<button class="call-ctl" id="callMuteBtn" onclick="toggleCallMute()" title="静音">${CALL_SVG.mic}<span>静音</span></button>
        ${vid ? `<button class="call-ctl" onclick="switchCallCamera()" title="切换摄像头">${CALL_SVG.cam}<span>翻转</span></button>` : ''}
        <button class="call-ctl" id="callSpkBtn" onclick="toggleCallSpeaker()" title="免提">${CALL_SVG.speaker}<span>免提</span></button>
        <button class="call-ctl" onclick="minimizeCall()" title="小窗">${CALL_SVG.mini}<span>小窗</span></button>
        ${vid ? `<button class="call-ctl" id="callPipBtn" onclick="pipCall()" title="画中画">${CALL_SVG.pip}<span>画中画</span></button>` : ''}
        <button class="call-ctl hang" onclick="hangupCallF13()" title="挂断">${CALL_SVG.hang}</button>`;
    }
    return `<div class="call-card" id="callCard">
      <img class="call-ava" src="${avatarUrl(peerAvatar, peerName)}" alt="">
      <div class="call-peer">${esc(peerName)}</div>
      <div class="call-status call-name ${state === 'calling' ? 'calling' : ''}">${statusText}</div>
      <video id="remoteVideo" autoplay playsinline style="width:100%; border-radius:16px; ${vid ? '' : 'display:none;'}"></video>
      <video id="localVideo" autoplay playsinline muted style="${vid ? '' : 'display:none;'}"></video>
      <audio id="remoteAudio" autoplay></audio>
      <div class="call-btns call-controls">${controls}</div>
    </div>
    <button class="call-mini-bubble hidden" id="callMiniBubble" type="button" title="点开回到通话">00:00</button>`;
  }
  function callUI(html) {
    const el = callLayerEl();
    el.innerHTML = html; el.style.display = 'flex';
    el.classList.remove('call-leaving');
    bindMiniBubble();
    syncLocalPreview();
    attachRemote();
    const ra = $('remoteAudio');
    if (ra && typeof ra.setSinkId !== 'function') { const b = $('callSpkBtn'); if (b) b.style.display = 'none'; }
    const rv = $('remoteVideo');
    if (rv && !(document.pictureInPictureEnabled && rv.requestPictureInPicture)) { const b = $('callPipBtn'); if (b) b.style.display = 'none'; }
  }
  function syncLocalPreview() {
    const lv = $('localVideo');
    if (lv && localStream && callVideo) lv.srcObject = localStream;
  }
  function attachRemote() {
    if (!remoteStream) return;
    const v = $('remoteVideo'), a = $('remoteAudio');
    if (v && v.srcObject !== remoteStream) v.srcObject = remoteStream;
    if (a && a.srcObject !== remoteStream) a.srcObject = remoteStream;
    if (a && !holdLocal) a.play().catch(() => {});
    if (v) v.play().catch(() => {});
  }
  function callEndUI() {
    const el = $('callLayer'); if (!el) return;
    el.classList.add('call-leaving');
    setTimeout(() => {
      if (callState === 'idle') { el.style.display = 'none'; el.innerHTML = ''; }
      el.classList.remove('call-leaving');
    }, 200);
  }
  /* 按需申请权限：先走平台权限策略/原生申请（XCPerm.ensure），再 getUserMedia。
     视频被拒/无摄像头自动降级语音，不整通失败；麦克风被拒给出可操作提示。 */
  async function getMedia(video) {
    if (window.XCPerm && typeof window.XCPerm.ensure === 'function') {
      const okMic = await window.XCPerm.ensure('microphone', '语音通话').catch(() => true);
      if (!okMic) { const e = new Error('mic-denied'); e.name = 'NotAllowedError'; throw e; }
      if (video) await window.XCPerm.ensure('camera', '视频通话').catch(() => false);
    }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (!video) return navigator.mediaDevices.getUserMedia({ audio, video: false });
    try {
      /* (v1.16.1) 默认 1 倍主摄：xcCam 选 1x 物理主摄+倍率归一（音频处理约束原样透传） */
      return window.xcCam
        ? await window.xcCam.open({ facing: callFacing, audio, width: 1280, height: 720, frameRate: 30 })
        : await navigator.mediaDevices.getUserMedia({
          audio,
          video: { facingMode: { ideal: callFacing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 }, advanced: [{ zoom: 1 }] },
        });
    } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'OverconstrainedError' || e.name === 'NotReadableError')) {
        const s = await navigator.mediaDevices.getUserMedia({ audio, video: false });
        s._downgradedToAudio = true;
        return s;
      }
      throw e;
    }
  }
  function mediaErrText(e) {
    if (!e) return '通话启动失败，请重试';
    if (e.name === 'NotAllowedError') return '麦克风权限未开启：到「设置 → 权限管理」开启后重试';
    if (e.name === 'NotFoundError') return '没找到麦克风设备';
    if (e.name === 'NotReadableError') return '麦克风被其它应用占用，关掉后重试';
    return '通话启动失败（需 HTTPS 打开），请重试';
  }
  function watchLocalTracks(stream, gen) {
    stream.getTracks().forEach(t => {
      t.onended = () => {
        if (gen !== callGen || callState === 'idle') return;
        /* 运行时撤销权限/设备被抢：视频轨没了降级语音继续，音频轨没了尝试重取一次 */
        if (t.kind === 'video') {
          callVideo = false;
          const lv = $('localVideo'); if (lv) lv.style.display = 'none';
          toast('摄像头已断开，已切换为语音通话');
        } else {
          reacquireAudio(gen);
        }
      };
    });
  }
  async function reacquireAudio(gen) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (gen !== callGen || !pc) { s.getTracks().forEach(t => t.stop()); return; }
      const nt = s.getAudioTracks()[0];
      const sender = pc.getSenders().find(x => x.track && x.track.kind === 'audio');
      if (sender) await sender.replaceTrack(nt);
      if (localStream) {
        localStream.getAudioTracks().forEach(t => { localStream.removeTrack(t); t.stop(); });
        localStream.addTrack(nt);
      }
      nt.enabled = !callMuted && !holdLocal;
      watchLocalTracks(s, gen);
      toast('麦克风已恢复');
    } catch {
      toast('麦克风已断开，通话结束');
      hangupCallF13();
    }
  }
  function newPc(gen) {
    pc = new RTCPeerConnection(ICE);
    pc.onicecandidate = e => {
      if (gen !== callGen || !callPeer || typeof socket === 'undefined' || !socket) return;
      socket.emit('call:ice', { to: callPeer, candidate: e.candidate ? e.candidate.toJSON() : null });
    };
    pc.ontrack = e => {
      if (gen !== callGen) return;
      remoteStream = e.streams[0] || remoteStream || new MediaStream();
      if (!e.streams[0] && !remoteStream.getTracks().includes(e.track)) remoteStream.addTrack(e.track);
      attachRemote();
    };
    pc.oniceconnectionstatechange = () => {
      if (gen !== callGen || !pc) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        clearTimeout(disconnectGraceTimer); clearTimeout(connectTimer);
        iceRestartTries = 0;
        if (callState === 'connecting' || callState === 'reconnecting') {
          setCallState('connected'); showConnectedUI(); startStatsLoop(gen);
        }
        refreshCallStatus();
      } else if (st === 'disconnected') {
        if (callState === 'connected') { setCallState('reconnecting'); refreshCallStatus(); }
        clearTimeout(disconnectGraceTimer);
        disconnectGraceTimer = setTimeout(() => { if (gen === callGen) tryIceRestart(gen); }, 5000);
      } else if (st === 'failed') {
        if (callState === 'connected' || callState === 'connecting') { setCallState('reconnecting'); refreshCallStatus(); }
        tryIceRestart(gen);
      }
    };
    pc.onconnectionstatechange = () => {
      if (gen !== callGen || !pc) return;
      if (pc.connectionState === 'failed') tryIceRestart(gen);
    };
    return pc;
  }
  /* ICE restart 自愈：主叫直接发 restart offer；被叫请求主叫发起（防双端同时
     renegotiate 撞车）。最多 3 次指数退避，仍失败友好结束不无限挂着。 */
  function tryIceRestart(gen) {
    if (gen !== callGen || !pc || callState === 'idle') return;
    if (iceRestartTimer) return;
    if (iceRestartTries >= 3) {
      toast('网络不稳定，通话已结束，可重新拨打');
      hangupCallF13();
      return;
    }
    const delay = [0, 2000, 5000][iceRestartTries] || 5000;
    iceRestartTries++;
    iceRestartTimer = setTimeout(async () => {
      iceRestartTimer = null;
      if (gen !== callGen || !pc) return;
      try {
        if (isCaller) {
          makingOffer = true;
          const offer = await pc.createOffer({ iceRestart: true });
          if (gen !== callGen) return;
          await pc.setLocalDescription(offer);
          socket.emit('call:sdp', { to: callPeer, sdp: pc.localDescription });
        } else {
          socket.emit('call:restart', { to: callPeer });
        }
      } catch { tryIceRestart(gen); } finally { makingOffer = false; }
    }, delay);
  }
  async function flushPendingIce(gen) {
    const list = pendingIce; pendingIce = [];
    for (const c of list) {
      if (gen !== callGen || !pc) return;
      try { await pc.addIceCandidate(c ? new RTCIceCandidate(c) : null); } catch {}
    }
  }
  /* 自适应码率：每 3 秒看可用上行/丢包/RTT/网络类型，逐档升降（升档需连续
     2 次好样本防抖动）。弱网先保音频：视频降到最低档仍差也不断通话。 */
  function applyQualityTier(tier) {
    if (!pc) return;
    const q = QUALITY_TIERS[tier];
    pc.getSenders().forEach(async sender => {
      if (!sender.track) return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        if (sender.track.kind === 'video') {
          params.encodings[0].maxBitrate = q.maxBitrate;
          params.encodings[0].maxFramerate = q.fps;
          params.encodings[0].scaleResolutionDownBy = q.scale;
          params.degradationPreference = 'balanced';
        } else {
          params.encodings[0].maxBitrate = q.audio;
        }
        await sender.setParameters(params);
      } catch {}
    });
  }
  function startStatsLoop(gen) {
    clearInterval(statsTimer);
    qualityTier = 1; goodSamples = 0; lastBytesSent = 0; lastStatsAt = 0;
    applyQualityTier(qualityTier);
    statsTimer = setInterval(async () => {
      if (gen !== callGen || !pc || callState !== 'connected') return;
      try {
        const stats = await pc.getStats();
        let avail = 0, rtt = 0, lossRatio = 0;
        stats.forEach(r => {
          if (r.type === 'candidate-pair' && (r.state === 'succeeded' || r.nominated)) {
            if (r.availableOutgoingBitrate) avail = Math.max(avail, r.availableOutgoingBitrate);
            if (r.currentRoundTripTime) rtt = r.currentRoundTripTime;
          }
          if (r.type === 'remote-inbound-rtp' && r.kind === 'video') {
            if (typeof r.fractionLost === 'number') lossRatio = Math.max(lossRatio, r.fractionLost);
            if (r.roundTripTime) rtt = Math.max(rtt, r.roundTripTime);
          }
        });
        const conn = navigator.connection || {};
        let target = qualityTier;
        if (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g') target = 4;
        else if (conn.effectiveType === '3g') target = Math.max(target, 3);
        if (avail && avail < 250000) target = 4;
        else if (avail && avail < 500000) target = Math.max(target, 3);
        else if (avail && avail < 900000) target = Math.max(target, 2);
        else if (avail && avail > 3000000 && lossRatio < 0.02 && rtt < 0.3) target = 0;
        else if (avail && avail > 1600000 && lossRatio < 0.05) target = Math.min(target, 1);
        if (lossRatio > 0.15 || rtt > 0.8) target = Math.min(4, Math.max(target, qualityTier + 1));
        if (target > qualityTier) { qualityTier++; goodSamples = 0; applyQualityTier(qualityTier); }
        else if (target < qualityTier) {
          if (++goodSamples >= 2) { qualityTier--; goodSamples = 0; applyQualityTier(qualityTier); }
        } else goodSamples = 0;
      } catch {}
    }, 3000);
  }
  function armRingTimeout(gen, isOut) {
    clearTimeout(ringTimer);
    ringTimer = setTimeout(() => {
      if (gen !== callGen) return;
      if (isOut && callState === 'calling') { toast('对方暂时无人接听'); hangupCallF13(); }
      else if (!isOut && callState === 'incoming') { toast('未接来电'); rejectCallF13(); }
    }, 45000);
  }
  function armConnectTimeout(gen) {
    clearTimeout(connectTimer);
    connectTimer = setTimeout(() => {
      if (gen !== callGen) return;
      if (callState === 'connecting') { toast('连接超时，网络可能不稳定，请重新拨打'); hangupCallF13(); }
    }, 25000);
  }
  window.startCallF13 = async (video) => {
    if (callState !== 'idle') { toast('正在通话中，先结束当前通话'); return; }
    if (!currentChat || currentChat.kind !== 'private') { toast('只能和好友一对一通话'); return; }
    if (typeof socket === 'undefined' || !socket || !socket.connected) { toast('网络未连接，恢复后自动重连再拨打'); return; }
    const gen = ++callGen;
    callPeer = currentChat.id; callVideo = !!video; callMuted = false; callSpeakerOn = false; callFacing = 'user';
    isCaller = true; holdLocal = holdRemote = false; pendingIce = []; iceRestartTries = 0;
    setCallState('calling');
    let stream;
    try { stream = await getMedia(video); } catch (e) { if (gen === callGen) { toast(mediaErrText(e)); cleanupCall(); } return; }
    if (gen !== callGen) { stream.getTracks().forEach(t => t.stop()); return; } // 等待期已挂断/退出：立刻释放
    localStream = stream;
    if (stream._downgradedToAudio) { callVideo = false; toast('摄像头不可用，已改为语音通话'); }
    watchLocalTracks(stream, gen);
    newPc(gen);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    const p = callPeerInfo();
    callUI(callCardHTML('calling', p.name, p.avatar));
    socket.emit('call:invite', { to: callPeer, video: callVideo, name: me.username });
    armRingTimeout(gen, true);
  };
  window.hangupCallF13 = () => {
    if (callState === 'idle') { cleanupCall(); return; }
    if (callPeer && typeof socket !== 'undefined' && socket && socket.connected) {
      try { socket.emit('call:hangup', { to: callPeer }); } catch {}
    }
    cleanupCall();
  };
  window.__xcHangupCall = window.hangupCallF13;
  function cleanupCall() {
    callGen++; // 作废所有迟到异步（getMedia/stats/restart）
    clearInterval(callTimer); callTimer = null; callSec = 0;
    clearTimeout(ringTimer); clearTimeout(connectTimer);
    clearTimeout(iceRestartTimer); clearTimeout(disconnectGraceTimer);
    clearInterval(statsTimer);
    ringTimer = connectTimer = iceRestartTimer = disconnectGraceTimer = statsTimer = null;
    if (localStream) localStream.getTracks().forEach(t => { t.onended = null; try { t.stop(); } catch {} });
    if (remoteStream) remoteStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
    if (pc) {
      pc.onicecandidate = pc.ontrack = pc.oniceconnectionstatechange = pc.onconnectionstatechange = null;
      pc.getSenders().forEach(s => { try { if (s.track) s.track.stop(); } catch {} });
      try { pc.close(); } catch {}
    }
    ['remoteVideo', 'localVideo', 'remoteAudio'].forEach(id => {
      const el = $(id);
      if (el) { try { el.pause(); } catch {} el.srcObject = null; el.removeAttribute('src'); }
    });
    pc = null; localStream = null; remoteStream = null; callPeer = null;
    pendingIce = []; makingOffer = false; holdLocal = holdRemote = false; bgVideoOff = false;
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    setCallState('idle');
    callEndUI();
  }
  window.__xcCleanupCall = cleanupCall;
  /* 系统电话打入/音频焦点丢失：暂停本端收发并通知对端，结束后恢复（perm116 调用） */
  window.__xcCallHold = (on) => {
    if (callState === 'idle') return;
    const next = !!on;
    if (holdLocal === next) return;
    holdLocal = next;
    if (localStream) {
      localStream.getAudioTracks().forEach(t => { t.enabled = !next && !callMuted; });
      localStream.getVideoTracks().forEach(t => { t.enabled = !next && !bgVideoOff; });
    }
    const ra = $('remoteAudio');
    if (ra) { if (next) ra.pause(); else ra.play().catch(() => {}); }
    if (callPeer && typeof socket !== 'undefined' && socket && socket.connected) {
      try { socket.emit(next ? 'call:hold' : 'call:resume', { to: callPeer }); } catch {}
    }
    refreshCallStatus();
  };
  /* ---- 真媒体控制 ---- */
  window.toggleCallMute = () => {
    if (!localStream) return;
    callMuted = !callMuted;
    localStream.getAudioTracks().forEach(t => { t.enabled = !callMuted && !holdLocal; });
    const b = $('callMuteBtn');
    if (b) { b.innerHTML = (callMuted ? CALL_SVG.micOff : CALL_SVG.mic) + '<span>' + (callMuted ? '已静音' : '静音') + '</span>'; b.classList.toggle('off', callMuted); }
  };
  window.toggleCallSpeaker = async () => {
    const a = $('remoteAudio');
    if (!a || typeof a.setSinkId !== 'function') { toast('当前浏览器不支持免提切换'); return; }
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const outs = devs.filter(d => d.kind === 'audiooutput');
      if (outs.length < 2) { toast('没有可切换的音频输出设备'); return; }
      callSpeakerOn = !callSpeakerOn;
      const target = callSpeakerOn ? (outs.find(d => /speaker|扬声器|免提/i.test(d.label)) || outs[outs.length - 1]) : outs[0];
      await a.setSinkId(target.deviceId);
      const b = $('callSpkBtn'); if (b) b.classList.toggle('off', callSpeakerOn);
      toast(callSpeakerOn ? '免提已开' : '免提已关');
    } catch { toast('免提切换失败'); }
  };
  window.switchCallCamera = async () => {
    if (!localStream || !pc || switchingCam) return;
    switchingCam = true;
    const prevFacing = callFacing;
    callFacing = callFacing === 'user' ? 'environment' : 'user';
    let ns = null;
    try {
      ns = window.xcCam
        ? await window.xcCam.open({ facing: callFacing, audio: false, width: 1280, height: 720, frameRate: 30 })
        : await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: callFacing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 }, advanced: [{ zoom: 1 }] },
          audio: false,
        });
      const nt = ns.getVideoTracks()[0];
      const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender) await sender.replaceTrack(nt);
      const old = localStream.getVideoTracks()[0];
      if (old) { localStream.removeTrack(old); old.onended = null; old.stop(); }
      localStream.addTrack(nt);
      nt.enabled = !holdLocal && !bgVideoOff;
      watchLocalTracks(ns, callGen);
      syncLocalPreview();
    } catch {
      callFacing = prevFacing; // 失败恢复朝向标记，旧轨未动
      if (ns) ns.getTracks().forEach(t => t.stop());
      toast('摄像头切换失败');
    } finally { switchingCam = false; }
  };
  window.pipCall = async () => {
    const v = $('remoteVideo');
    if (v && document.pictureInPictureEnabled && v.requestPictureInPicture) {
      try { await v.requestPictureInPicture(); } catch { toast('画中画打开失败'); }
    } else toast('当前浏览器不支持画中画');
  };
  /* ---- 小窗：卡片收缩为可拖拽悬浮气泡，点气泡展开 ---- */
  window.minimizeCall = () => {
    const card = $('callCard'), bub = $('callMiniBubble');
    if (card) card.classList.add('hidden');
    if (bub) { bub.classList.remove('hidden'); bub.textContent = fmtCallSec(); }
  };
  function expandCall() {
    const card = $('callCard'), bub = $('callMiniBubble');
    if (card) card.classList.remove('hidden');
    if (bub) bub.classList.add('hidden');
  }
  function fmtCallSec() { return String(Math.floor(callSec / 60)).padStart(2, '0') + ':' + String(callSec % 60).padStart(2, '0'); }
  function bindMiniBubble() {
    const bub = $('callMiniBubble'); if (!bub || bub._bound) return;
    bub._bound = true;
    let sx = 0, sy = 0, ox = 0, oy = 0, moved = false;
    bub.addEventListener('pointerdown', e => {
      sx = e.clientX; sy = e.clientY;
      const r = bub.getBoundingClientRect(); ox = r.left; oy = r.top; moved = false;
      bub.setPointerCapture(e.pointerId);
      bub.style.left = ox + 'px'; bub.style.top = oy + 'px'; bub.style.right = 'auto'; bub.style.bottom = 'auto';
    });
    bub.addEventListener('pointermove', e => {
      if (!e.buttons) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (moved) { bub.style.left = (ox + dx) + 'px'; bub.style.top = (oy + dy) + 'px'; }
    });
    bub.addEventListener('pointerup', () => { if (!moved) expandCall(); });
  }
  function showConnectedUI() {
    const p = callPeerInfo();
    const nameEl = document.querySelector('.call-name');
    if (nameEl && $('callCard')) {
      const btns = document.querySelector('.call-controls');
      if (btns && !btns.querySelector('#callMuteBtn')) {
        const tmp = document.createElement('div');
        tmp.innerHTML = callCardHTML('connected', p.name, p.avatar);
        btns.innerHTML = tmp.querySelector('.call-controls').innerHTML;
        const ra = $('remoteAudio');
        if (ra && typeof ra.setSinkId !== 'function') { const b = $('callSpkBtn'); if (b) b.style.display = 'none'; }
        const rv = $('remoteVideo');
        if (rv && !(document.pictureInPictureEnabled && rv.requestPictureInPicture)) { const b = $('callPipBtn'); if (b) b.style.display = 'none'; }
      }
      startCallTimer();
    } else {
      callUI(callCardHTML('connected', p.name, p.avatar));
      startCallTimer();
    }
    attachRemote();
    refreshCallStatus();
  }
  const _cs = connectSocket;
  /* (v1.16.1·③) bundle 懒加载晚于冷启动 enterApp 时 socket 已连上，
     旧版只在 connectSocket 被再次调用时才注册通话 handler——冷启动后
     来电永远无反应（直到重新登录）。现抽出注册函数，加载时若 socket
     已存在立即挂钩。 */
  function hookCallSocket() {
    if (typeof socket === 'undefined' || !socket || socket.__xcCallHooked) return;
    socket.__xcCallHooked = true;
    socket.on('call:invite', (d) => {
      if (!d || !d.from) return;
      if (callState !== 'idle') {
        /* 通话中再来电：同人重复 invite 忽略；第三人直接回忙（服务端亦会拦） */
        if (d.from !== callPeer) { try { socket.emit('call:reject', { to: d.from }); } catch {} }
        return;
      }
      const gen = ++callGen;
      callPeer = d.from; callVideo = !!d.video; callMuted = false; callSpeakerOn = false; callFacing = 'user';
      isCaller = false; holdLocal = holdRemote = false; pendingIce = []; iceRestartTries = 0;
      setCallState('incoming');
      window._callVideo = !!d.video;
      callUI(callCardHTML('incoming', d.name || '好友', '', d.video));
      armRingTimeout(gen, false);
    });
    socket.on('call:accept', async (d) => {
      if (callState !== 'calling' || !pc || (d && d.from && d.from !== callPeer)) return; // 重复 accept/伪造 accept 忽略
      const gen = callGen;
      clearTimeout(ringTimer);
      if (d && d.video === false && callVideo) {
        callVideo = false;
        if (localStream) localStream.getVideoTracks().forEach(t => { t.enabled = false; });
        const lv = $('localVideo'); if (lv) lv.style.display = 'none';
        toast('对方摄像头不可用，已改为语音通话');
      }
      setCallState('connecting');
      armConnectTimeout(gen);
      try {
        makingOffer = true;
        const offer = await pc.createOffer();
        if (gen !== callGen) return;
        await pc.setLocalDescription(offer);
        socket.emit('call:sdp', { to: callPeer, sdp: pc.localDescription });
      } catch { toast('通话连接失败，请重试'); hangupCallF13(); }
      finally { makingOffer = false; }
      showConnectedUI();
    });
    socket.on('call:sdp', async (d) => {
      if (!pc || !d || !d.sdp || (d.from && d.from !== callPeer)) return;
      if (callState !== 'connecting' && callState !== 'connected' && callState !== 'reconnecting') return;
      const gen = callGen;
      try {
        const desc = new RTCSessionDescription(d.sdp);
        /* 完美协商：offer 撞车时被叫(polite)回滚本地 offer，主叫忽略对方 offer */
        const collision = desc.type === 'offer' && (makingOffer || pc.signalingState !== 'stable');
        if (collision && isCaller) return;
        if (collision) await pc.setLocalDescription({ type: 'rollback' });
        await pc.setRemoteDescription(desc);
        await flushPendingIce(gen);
        if (desc.type === 'offer') {
          const answer = await pc.createAnswer();
          if (gen !== callGen) return;
          await pc.setLocalDescription(answer);
          socket.emit('call:sdp', { to: callPeer, sdp: pc.localDescription });
          if (callState === 'connecting') showConnectedUI();
        }
      } catch { /* 畸形/过期 SDP 丢弃，不拖死通话 */ }
    });
    socket.on('call:ice', async (d) => {
      if (!d || (d.from && d.from !== callPeer)) return;
      if (!pc || !pc.remoteDescription) { if (pendingIce.length < 100) pendingIce.push(d.candidate); return; }
      try { await pc.addIceCandidate(d.candidate ? new RTCIceCandidate(d.candidate) : null); } catch {}
    });
    socket.on('call:hold', (d) => { if (d && d.from === callPeer) { holdRemote = true; refreshCallStatus(); } });
    socket.on('call:resume', (d) => { if (d && d.from === callPeer) { holdRemote = false; refreshCallStatus(); } });
    socket.on('call:restart', (d) => { if (d && d.from === callPeer && isCaller) tryIceRestart(callGen); });
    socket.on('call:busy', () => { if (callState === 'calling') { toast('对方正在通话中'); cleanupCall(); } });
    socket.on('call:unavailable', (d) => {
      if (callState === 'calling') { toast(d && d.reason === 'blocked' ? '无法呼叫对方' : '对方不在线，稍后再试'); cleanupCall(); }
    });
    socket.on('call:cancel', () => { if (callState === 'incoming') cleanupCall(); });
    socket.on('call:reject', (d) => {
      if (callState === 'idle' || (d && d.from && d.from !== callPeer)) return;
      toast('对方拒绝了通话'); cleanupCall();
    });
    socket.on('call:hangup', (d) => {
      if (callState === 'idle' || (d && d.from && d.from !== callPeer)) return;
      toast(d && d.reason === 'peer-disconnected' ? '对方已断开，通话结束'
        : d && d.reason === 'timeout' ? '对方暂时无人接听' : '通话已结束');
      cleanupCall();
    });
    socket.on('disconnect', () => {
      if (callState === 'connected') { setCallState('reconnecting'); refreshCallStatus(); }
    });
    socket.on('connect', () => {
      /* 信令重连后若媒体已断，立即走 ICE restart 自愈 */
      if ((callState === 'reconnecting' || callState === 'connecting') && pc
        && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
        setTimeout(() => tryIceRestart(callGen), 800);
      }
    });
    socket.on('draw:stroke', (d) => { if (window._drawRecv) window._drawRecv(d); });
    socket.on('draw:clear', () => { if (window._drawClear) window._drawClear(); });
  }
  connectSocket = function () {
    _cs();
    hookCallSocket();
  };
  hookCallSocket();
  window.acceptCallF13 = async (video) => {
    if (callState !== 'incoming') return; // 连点/原生重复回调只接一次
    const gen = callGen;
    setCallState('connecting'); // 同步占位，await 期间第二次点击被守卫挡下
    clearTimeout(ringTimer);
    callVideo = !!video;
    let stream;
    try { stream = await getMedia(video); } catch (e) {
      if (gen === callGen) {
        toast(mediaErrText(e));
        if (callPeer) { try { socket.emit('call:reject', { to: callPeer }); } catch {} }
        cleanupCall();
      }
      return;
    }
    if (gen !== callGen) { stream.getTracks().forEach(t => t.stop()); return; }
    localStream = stream;
    if (stream._downgradedToAudio) { callVideo = false; toast('摄像头不可用，已改为语音接听'); }
    watchLocalTracks(stream, gen);
    newPc(gen);
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    const rv = $('remoteVideo'); if (rv) rv.style.display = callVideo ? '' : 'none';
    const lv = $('localVideo'); if (lv) lv.style.display = callVideo ? '' : 'none';
    syncLocalPreview();
    armConnectTimeout(gen);
    socket.emit('call:accept', { to: callPeer, video: callVideo });
    showConnectedUI();
  };
  window.rejectCallF13 = () => {
    if (callState === 'idle') return;
    if (callPeer && typeof socket !== 'undefined' && socket && socket.connected) {
      try { socket.emit('call:reject', { to: callPeer }); } catch {}
    }
    cleanupCall();
  };
  function startCallTimer() {
    if (callTimer) return;
    callTimer = setInterval(() => {
      if (callState === 'connected' || callState === 'reconnecting') callSec++;
      refreshCallStatus();
    }, 1000);
  }
  /* 生命周期：页面销毁/退出账号强制释放；切后台关本地视频轨省电省流量
     （音频继续，悬浮窗/息屏唤醒由原生层负责），回前台恢复。 */
  window.addEventListener('pagehide', () => { if (callState !== 'idle') hangupCallF13(); });
  document.addEventListener('visibilitychange', () => {
    if (!localStream || callState === 'idle') return;
    if (document.hidden && callVideo) {
      bgVideoOff = true;
      localStream.getVideoTracks().forEach(t => { t.enabled = false; });
    } else if (!document.hidden && bgVideoOff) {
      bgVideoOff = false;
      if (!holdLocal) localStream.getVideoTracks().forEach(t => { t.enabled = true; });
    }
  });
  window.addEventListener('online', () => {
    if ((callState === 'reconnecting' || callState === 'connected') && pc
      && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
      setTimeout(() => tryIceRestart(callGen), 1000);
    }
  });
  /* 聊天头通话按钮 + 群游戏按钮 */
  const _oc = openChat;
  openChat = async function (kind, id, name) {
    await _oc(kind, id, name);
    const bar = document.querySelector('.composer-tools');
    if (!bar) return;
    if (kind === 'private') {
      if (!$('btnCallF13')) {
        const b = document.createElement('button'); b.id = 'btnCallF13'; b.className = 'ghost small'; b.innerHTML = ic20('phone', 13) + ' 通话';
        b.onclick = async () => { if (await uiConfirm('要和对方视频通话，还是语音通话？', { title: '发起通话', okText: '视频通话', cancelText: '语音通话' })) startCallF13(true); else startCallF13(false); };
        bar.appendChild(b);
      }
    }
    if (kind === 'group') {
      if (!$('btnGameF13')) {
        const b = document.createElement('button'); b.id = 'btnGameF13'; b.className = 'ghost small'; b.innerHTML = ic20('gamepad', 13) + ' 群游戏';
        b.onclick = () => openGroupGamesF13(id);
        bar.appendChild(b);
      }
    }
  };
  window.openGroupGamesF13 = async (gid) => {
    const idiom = await api('/api/f12/games/idiom/' + gid).catch(() => null);
    const draw = await api('/api/f12/games/draw/' + gid).catch(() => null);
    openModal(`<h3>🎮 群游戏</h3>
      <h4>🔤 成语接龙</h4>
      ${idiom ? `<div class="board-item">进行中：${idiom.chain.map(esc).join(' → ')}<div class="b-meta">接「${esc(idiom.chain[idiom.chain.length - 1].slice(-1))}」开头</div></div>
      <div class="row"><input id="gmIdiom" placeholder="输入成语" style="flex:1;"><button class="primary" onclick="answerIdiomF13(${gid})">接龙</button></div>`
      : `<div class="row"><button class="primary" onclick="startIdiomF13(${gid})">开一局接龙</button></div>`}
      <h4 style="margin-top:14px;">🎨 你画我猜</h4>
      ${draw ? `<div class="board-item">进行中（${esc(draw.hint)}）${draw.word ? ' · 你的题目：<b>' + esc(draw.word) + '</b>' : ''}</div>
      <canvas id="drawCv" width="600" height="340" style="width:100%; background:#fff; border:1px solid var(--border); border-radius:10px; touch-action:none;"></canvas>
      <div class="row"><button class="ghost" onclick="clearDrawF13(${gid})">清屏</button><input id="gmGuess" placeholder="猜词（画手不能猜）" style="flex:1;"><button class="primary" onclick="guessDrawF13(${gid})">猜!</button></div>`
      : `<div class="row"><button class="primary" onclick="startDrawF13(${gid})">我来画一局</button></div>`}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    if (draw) setupDrawCanvas(gid, draw);
  };
  window.startIdiomF13 = async (gid) => { const r = await api('/api/f12/games/idiom/start', { method: 'POST', body: { groupId: gid } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('🔤 接龙开始：' + r.first); openGroupGamesF13(gid); } };
  window.answerIdiomF13 = async (gid) => { const r = await api('/api/f12/games/idiom/answer', { method: 'POST', body: { groupId: gid, word: $('gmIdiom').value } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('✅ 接上了'); openGroupGamesF13(gid); } };
  window.startDrawF13 = async (gid) => { const r = await api('/api/f12/games/draw/start', { method: 'POST', body: { groupId: gid } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('🎨 你的题目：' + r.word); openGroupGamesF13(gid); } };
  window.guessDrawF13 = async (gid) => { const r = await api('/api/f12/games/draw/guess', { method: 'POST', body: { groupId: gid, guess: $('gmGuess').value } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) toast(r.win ? '🎉 猜中了！答案：' + r.word : '还没猜中，继续'); if (r && r.win) openGroupGamesF13(gid); };
  window.clearDrawF13 = (gid) => { const cv = $('drawCv'); if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); socket.emit('draw:clear', { groupId: gid }); };
  function setupDrawCanvas(gid, draw) {
    const cv = $('drawCv'); if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = '#222';
    const isDrawer = !!draw.word;
    let drawing = false, last = null;
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
    if (isDrawer) {
      cv.addEventListener('pointerdown', e => { drawing = true; last = pos(e); });
      cv.addEventListener('pointermove', e => {
        if (!drawing) return;
        const p = pos(e);
        ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        socket.emit('draw:stroke', { groupId: gid, x1: last.x, y1: last.y, x2: p.x, y2: p.y });
        last = p;
      });
      cv.addEventListener('pointerup', () => { drawing = false; });
    }
    window._drawRecv = d => { ctx.beginPath(); ctx.moveTo(d.x1, d.y1); ctx.lineTo(d.x2, d.y2); ctx.stroke(); };
    window._drawClear = () => ctx.clearRect(0, 0, cv.width, cv.height);
  }
  /* 设置页：注销入口 */
  document.addEventListener('DOMContentLoaded', () => {});
})();

/* 注销按钮绑定（脚本在 body 末尾，元素已存在） */
(function () {
  const b = document.getElementById('btnDeleteAccount');
  if (b) b.onclick = async () => {
    const pw = await uiPrompt('⚠️ 注销后账号不可恢复，好友关系与资料将被清空。输入登录密码确认注销：', { password: true });
    if (pw === null) return;
    if (!await uiConfirm('最后确认：真的要注销吗？')) return;
    const r = await api('/api/f12/me/delete', { method: 'POST', body: { password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('账号已注销'); logout(); }
  };
})();
