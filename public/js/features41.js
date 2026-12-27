/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (19) 轮前端 C：拍照打卡（透明版）
   透明口径（写死在本文件，不许改成隐藏拍摄）：
   - 页面顶部常驻明示：会拍照、会记录位置、会上传、管理员可在后台查看；
   - 相机预览 <video> 全程可见，没有任何后台/静默抓帧路径；
   - 抓帧只发生在用户点「拍照打卡」之后，且抓到的帧只留在本地预览里；
   - upload() 只在用户点「确认上传」的处理函数里调用——确认之前一个字节都不上传；
   - 点「重拍」/离开页面即丢弃本地帧并停相机，不留存。 */
(function () {
  const $id = id => document.getElementById(id);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let stream = null, shotBlob = null, shotUrl = '', loc = null, busy = false;

  window.openPhotoCheckin19 = () => switchNav('photock');

  const _sn41 = switchNav;
  switchNav = function (nav) {
    if (nav === 'photock') {
      document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
      $id('pagePhotoCheckin').classList.remove('hidden');
      document.querySelectorAll('#wxTabs button').forEach(b => b.classList.remove('active'));
      startPhotoCheckin19();
      return;
    }
    /* (21) 关不掉根因修复：pagePhotoCheckin 不在基础 switchNav 与 app 包装层的隐藏名单里，
       旧实现离开时只停相机、从不给本页加 hidden → 页面永远叠在目标页上、✕ 点了像没反应、
       回到发现页它还「自己冒出来」。与 (17) closeChatOverlays17 同口径：离开即彻底隐藏本页、
       停相机、丢弃未确认的本地帧、清空提示，状态清零不复活。 */
    closePhotoCheckin19();
    _sn41(nav);
  };
  /* 关闭拍照打卡页：隐藏 + 停相机 + 丢弃本地帧（未点确认上传的照片不留存） */
  function closePhotoCheckin19() {
    stopCam19();
    resetShot19();
    msg19('');
    const pg = $id('pagePhotoCheckin');
    if (pg) pg.classList.add('hidden');
  }
  window.closePhotoCheckin19 = closePhotoCheckin19;
  window.addEventListener('pagehide', stopCam19);

  function msg19(t) { const m = $id('pckMsg19'); if (m) m.textContent = t || ''; }

  function stopCam19() {
    if (stream) { stream.getTracks().forEach(t => { try { t.stop(); } catch {} }); stream = null; }
    const v = $id('pckVideo19'); if (v) v.srcObject = null;
  }

  function resetShot19() {
    shotBlob = null;
    if (shotUrl) { URL.revokeObjectURL(shotUrl); shotUrl = ''; }
    const img = $id('pckShot19'), video = $id('pckVideo19');
    if (img) { img.classList.add('hidden'); img.removeAttribute('src'); }
    if (video) video.classList.remove('hidden');
    $id('pckShoot19').classList.remove('hidden');
    $id('pckConfirm19').classList.add('hidden');
    $id('pckRetake19').classList.add('hidden');
  }

  async function startPhotoCheckin19() {
    resetShot19();
    msg19('');
    loadMine19();
    startLoc19();
    const video = $id('pckVideo19'), tip = $id('pckCamTip19');
    stopCam19();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      tip.textContent = '当前浏览器不支持相机，请换最新版浏览器打开本页';
      return;
    }
    tip.textContent = '正在打开相机…';
    try {
      stream = (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: false, width: 720, height: 960 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] }, audio: false }));
      video.srcObject = stream;
      tip.textContent = '相机预览中 · 画面只有你自己能看到，点「确认上传」前不会上传任何照片';
    } catch (e) {
      tip.textContent = '相机打开失败：请允许相机权限后，重新进入本页';
    }
  }

  /* 定位：走浏览器原生授权（用户主动进入本页才请求），地址解析走既有 /api/f26 反查 */
  function startLoc19() {
    loc = null;
    const el = $id('pckLocText19'); if (!el) return;
    el.textContent = '正在定位…';
    if (!navigator.geolocation) { el.textContent = '浏览器不支持定位（可继续拍照，本次记录不带位置）'; return; }
    navigator.geolocation.getCurrentPosition(async pos => {
      loc = { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6), address: '' };
      el.textContent = '已定位：' + loc.lat + ', ' + loc.lng + '（正在解析地址…）';
      try {
        const d = await api('/api/f26/geocode/reverse?lat=' + loc.lat + '&lng=' + loc.lng);
        if (d && d.address) { loc.address = d.address; el.textContent = '已定位：' + d.address; }
        else el.textContent = '已定位：' + loc.lat + ', ' + loc.lng;
      } catch { el.textContent = '已定位：' + loc.lat + ', ' + loc.lng; }
    }, () => { el.textContent = '定位未授权或失败（可继续拍照，本次记录不带位置）'; }, { enableHighAccuracy: true, timeout: 10000 });
  }

  /* 抓帧：只在用户点击「拍照打卡」后执行；帧只进本地预览，不上传 */
  function shoot19() {
    const video = $id('pckVideo19'), canvas = $id('pckCanvas19');
    if (!stream || !video.videoWidth) { msg19('相机还没准备好，请稍等或检查相机权限'); return; }
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(b => {
      if (!b) { msg19('拍摄失败，请重试'); return; }
      shotBlob = b;
      shotUrl = URL.createObjectURL(b);
      const img = $id('pckShot19');
      img.src = shotUrl;
      img.classList.remove('hidden');
      video.classList.add('hidden');
      $id('pckShoot19').classList.add('hidden');
      $id('pckConfirm19').classList.remove('hidden');
      $id('pckRetake19').classList.remove('hidden');
      $id('pckCamTip19').textContent = '这是将要上传的照片，确认无误点「确认上传」；点「重拍」这张会被丢弃、不上传';
      msg19('');
    }, 'image/jpeg', 0.85);
  }

  /* 确认上传：全页唯一调用 upload() 的地方——用户明确点了「确认上传」才执行 */
  async function confirm19() {
    if (!shotBlob || busy) return;
    busy = true; msg19('正在上传…');
    try {
      const file = new File([shotBlob], 'photo-checkin.jpg', { type: 'image/jpeg' });
      const up = await upload('image', file);
      const d = await api('/api/checkin/photo', {
        method: 'POST',
        body: { photo_url: up.url, lat: loc ? loc.lat : null, lng: loc ? loc.lng : null, address: loc ? loc.address : '' },
      });
      msg19(d.checkedNow ? '✅ 打卡成功！已连续 ' + d.streak + ' 天，成长值 +' + d.growthGain : '✅ 拍照打卡已记录（今天已打过卡，成长值不重复发放）');
      resetShot19();
      loadMine19();
      if (typeof loadCheckin === 'function') loadCheckin();
    } catch (e) { msg19(e.message || '上传失败，请重试'); }
    busy = false;
  }

  async function loadMine19() {
    const box = $id('pckMine19'); if (!box) return;
    try {
      const rows = await api('/api/checkin/photo/mine');
      box.innerHTML = (rows || []).length ? '<div class="pck-grid19">' + rows.map(r => `
        <div class="pck-item19">
          <img src="${escH(r.photo_url)}" alt="打卡照片" loading="lazy">
          <div class="pck-item-meta19">${new Date(r.created_at).toLocaleString()}<br>${escH(r.address || (r.lat != null ? r.lat.toFixed(5) + ', ' + r.lng.toFixed(5) : '未提供位置'))}</div>
        </div>`).join('') + '</div>' : '<div class="empty-tip">还没有拍照打卡记录</div>';
    } catch { box.innerHTML = '<div class="empty-tip">记录加载失败</div>'; }
  }

  const bShoot = $id('pckShoot19'), bConfirm = $id('pckConfirm19'), bRetake = $id('pckRetake19');
  if (bShoot) bShoot.onclick = shoot19;
  if (bConfirm) bConfirm.onclick = confirm19;
  if (bRetake) bRetake.onclick = () => { resetShot19(); msg19('已丢弃这张照片，未上传'); };
})();
