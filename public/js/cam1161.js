/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.16.1) xcCam：全站摄像头统一入口——默认 1 倍广角主摄 + 双指捏合变焦。
 * 根因（用户反馈「摄像头默认放大」）三类，逐个堵：
 *  1) facingMode:'environment' 在多摄机上可能选到长焦/超广角/微距等副摄
 *     （部分安卓 WebView 枚举顺序把副摄排前面）→ 授权后 enumerateDevices
 *     按标签打分选 1x 物理主摄，选错就换 deviceId 重开并缓存，下次直达；
 *  2) 逻辑多摄默认 zoom 不是 1（有的默认 2x 裁切、有的停在 0.6x 超广）
 *     → 约束里 advanced:[{zoom:1}]，开流后再 applyConstraints 归一到
 *     clamp(1, min, max)，用户手势之前恒为 1 倍；
 *  3) 不给分辨率时默认 640x480(4:3)，竖屏 object-fit:cover 大幅裁边
 *     看起来像放大 → 各入口给 16:9 理想分辨率，扫码页改 contain 全视野。
 * 用法：xcCam.open({facing:'environment'|'user', audio, width, height})
 *       xcCam.attachPinch(容器, ()=>stream, {video, onZoom}) 双指捏合+双击
 * 无 xcCam 时各调用点有原约束兜底，本文件加载失败不影响功能可用性。 */
(() => {
  'use strict';
  if (window.xcCam) return;

  const BAD = /telephoto|tele\b|长焦|潜望|ultra[\s-]?wide|超广|微距|macro|depth|景深|tof|红外|infrared|zoom\s?lens/i;
  const GOOD = /main|wide|主摄|主摄像头|后置摄像头|后置相机|rear camera|back camera/i;
  const FRONT = /front|user|前置|自拍/i;
  const BACK = /back|rear|environment|后置|后摄/i;

  /* 标签打分：越高越像 1x 主摄。camera2 N：安卓约定 0=后主摄、1=前摄、>=2 多为副摄。 */
  function scoreLabel(label, facing) {
    const s = String(label || '');
    let sc = 0;
    if (BAD.test(s)) sc -= 60;
    if (GOOD.test(s)) sc += 25;
    const isFront = FRONT.test(s), isBack = BACK.test(s);
    if (facing === 'user') { if (isFront) sc += 30; if (isBack) sc -= 80; }
    else { if (isBack) sc += 30; if (isFront) sc -= 80; }
    const m = s.match(/camera2?\s*(\d+)/i);
    if (m) {
      const n = Number(m[1]);
      if (facing === 'user') sc += n === 1 ? 20 : (n === 0 ? -40 : -15);
      else sc += n === 0 ? 20 : (n === 1 ? -40 : -15);
    }
    return sc;
  }
  function facingOfLabel(label) {
    const s = String(label || '');
    if (FRONT.test(s) && !BACK.test(s)) return 'user';
    if (BACK.test(s) && !FRONT.test(s)) return 'environment';
    const m = s.match(/camera2?\s*(\d+)/i);
    if (m) return Number(m[1]) === 1 ? 'user' : 'environment';
    return '';
  }

  async function pickMain(facing) {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const cams = devs.filter(d => d.kind === 'videoinput' && d.deviceId);
      if (!cams.length) return null;
      /* 标签为空（未授权）时不猜，返回 null 走 facingMode */
      if (!cams.some(c => c.label)) return null;
      const same = cams.filter(c => facingOfLabel(c.label) === facing);
      const pool = same.length ? same : cams;
      const ranked = pool.map(c => ({ c, sc: scoreLabel(c.label, facing) })).sort((a, b) => b.sc - a.sc);
      return ranked[0] && ranked[0].sc > -40 ? ranked[0] : null;
    } catch { return null; }
  }

  function buildVideo(o, deviceId) {
    const v = {};
    if (deviceId) v.deviceId = { exact: deviceId };
    else v.facingMode = { ideal: o.facing || 'environment' };
    if (o.width) v.width = { ideal: o.width };
    if (o.height) v.height = { ideal: o.height };
    if (o.aspect) v.aspectRatio = { ideal: o.aspect };
    if (o.frameRate) v.frameRate = { ideal: o.frameRate };
    /* advanced 集不满足会被整集忽略（不抛错）：zoom 能力含 1 时直接锁 1 倍 */
    v.advanced = [{ zoom: 1 }];
    return v;
  }

  function zoomCaps(track) {
    try { return (track && track.getCapabilities && (track.getCapabilities() || {}).zoom) || null; }
    catch { return null; }
  }
  /* 把倍率归一到 1（能力下限>1 时取下限=该镜头物理最小倍率） */
  async function resetZoom(stream) {
    try {
      const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
      const caps = zoomCaps(track);
      if (!track || !caps || !track.applyConstraints) return 1;
      const target = Math.min(caps.max, Math.max(caps.min, 1));
      const cur = track.getSettings ? (track.getSettings() || {}).zoom : null;
      if (cur == null || Math.abs(cur - target) > 0.01) {
        await track.applyConstraints({ advanced: [{ zoom: target }] });
      }
      return target;
    } catch { return 1; }
  }

  const cacheKey = facing => 'xc_cam_dev_' + facing;
  function cachedDev(facing) { try { return localStorage.getItem(cacheKey(facing)) || ''; } catch { return ''; } }
  function cacheDev(facing, id) { try { id ? localStorage.setItem(cacheKey(facing), id) : localStorage.removeItem(cacheKey(facing)); } catch {} }

  async function open(o) {
    o = o || {};
    const facing = o.facing || 'environment';
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { const e = new Error('no-cam'); e.name = 'NotFoundError'; throw e; }
    const audio = o.audio == null ? false : o.audio;
    let stream = null;
    const cached = o.reselect === false ? '' : cachedDev(facing);
    if (cached) {
      try { stream = await md.getUserMedia({ video: buildVideo(o, cached), audio }); }
      catch (e) {
        if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) cacheDev(facing, '');
        else throw e;
      }
    }
    if (!stream) stream = await md.getUserMedia({ video: buildVideo(o, ''), audio });

    /* 选摄校正：当前镜头不是打分最高的 1x 主摄时换摄重开（仅视频轨，音频轨保留合并）。
       前置一般只有一颗，同样校正但阈值更高，避免人脸/通话无谓重开闪烁。 */
    if (o.reselect !== false) {
      try {
        const track = stream.getVideoTracks()[0];
        const best = await pickMain(facing);
        if (track && best) {
          const curId = track.getSettings ? (track.getSettings() || {}).deviceId : '';
          const curSc = scoreLabel(track.label, facing);
          const needSwap = best.c.deviceId !== curId && (best.sc - curSc >= (facing === 'user' ? 40 : 20));
          if (needSwap) {
            const ns = await md.getUserMedia({ video: buildVideo(o, best.c.deviceId), audio: false });
            const merged = new MediaStream([...ns.getVideoTracks(), ...stream.getAudioTracks()]);
            try { track.stop(); } catch {}
            stream = merged;
            cacheDev(facing, best.c.deviceId);
          } else if (best.c.deviceId === curId || !curId) {
            cacheDev(facing, best.c.deviceId);
          }
        }
      } catch { /* 校正失败保持原流，不影响可用性 */ }
    }
    await resetZoom(stream);
    return stream;
  }

  /* 双指捏合变焦：track zoom 能力优先（真变焦，含 <1 超广段），无能力降级
     CSS 数字缩放并在倍率徽标上明示「数字」。默认 1x，手势才变倍；
     双击在 1x/2x 间切换。onZoom(z, isDigital) 供按钮/滑杆同步。 */
  function attachPinch(el, getStream, opts) {
    opts = opts || {};
    if (!el || el.dataset.xcPinch) return null;
    el.dataset.xcPinch = '1';
    el.style.touchAction = 'none';
    const badge = document.createElement('div');
    badge.className = 'xc-zoom-badge';
    badge.style.cssText = 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:6;' +
      'background:rgba(20,22,28,.72);color:#fff;font-size:12.5px;font-weight:600;letter-spacing:.02em;' +
      'padding:4px 12px;border-radius:999px;pointer-events:none;opacity:0;transition:opacity .25s;' +
      'backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);font-variant-numeric:tabular-nums;';
    const host = opts.badgeHost || el;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(badge);
    let zoom = 1, hideTimer = 0, applying = false, pending = null;
    const show = (z, digital) => {
      badge.textContent = (Math.round(z * 10) / 10).toFixed(1) + 'x' + (digital ? ' · 数字变焦' : '');
      badge.style.opacity = '1';
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { badge.style.opacity = '0'; }, 1400);
    };
    async function apply(z) {
      const stream = typeof getStream === 'function' ? getStream() : getStream;
      const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
      const caps = zoomCaps(track);
      const lo = caps ? Math.max(0.5, caps.min) : 1;
      const hi = caps ? Math.min(caps.max, opts.max || 8) : (opts.maxDigital || 4);
      zoom = Math.min(hi, Math.max(lo, z));
      let digital = false;
      if (track && caps && track.applyConstraints) {
        if (applying) { pending = zoom; }
        else {
          applying = true;
          try { await track.applyConstraints({ advanced: [{ zoom }] }); } catch { digital = true; }
          applying = false;
          if (pending != null && Math.abs(pending - zoom) > 0.01) { const p = pending; pending = null; return apply(p); }
          pending = null;
        }
        if (!digital && opts.video) opts.video.style.transform = opts.mirror ? 'scaleX(-1)' : '';
      } else digital = true;
      if (digital && opts.video) {
        opts.video.style.transform = (opts.mirror ? 'scaleX(-1) ' : '') + (zoom > 1 ? 'scale(' + zoom + ')' : '');
      }
      show(zoom, digital);
      if (opts.onZoom) opts.onZoom(zoom, digital);
      return zoom;
    }
    const pts = new Map();
    let startDist = 0, startZoom = 1, lastTap = 0;
    const dist = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
    el.addEventListener('pointerdown', e => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) { startDist = dist(); startZoom = zoom; }
      else if (pts.size === 1) {
        const now = Date.now();
        if (now - lastTap < 320) { apply(zoom > 1.05 ? 1 : 2); lastTap = 0; }
        else lastTap = now;
      }
    });
    el.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && startDist > 0) apply(startZoom * dist() / startDist);
    });
    const end = e => { pts.delete(e.pointerId); if (pts.size < 2) startDist = 0; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); apply(zoom * (e.deltaY < 0 ? 1.1 : 0.9)); } }, { passive: false });
    return { apply, get: () => zoom, badge };
  }

  window.xcCam = { open, resetZoom, attachPinch, scoreLabel, pickMain, buildVideo };
})();
