/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* features53 — (29) 扫脸支付体验收口：Face ID 式录入交互 + 小额扫脸直付 + 云端模板口径
 * 关系盘清（与 (26) 本机引擎、(28) 服务端平台的边界，写死）：
 * - 本文件确实加载本机 face-api，但只用它做「取景引导」：录入时用 68 关键点算 yaw/pitch，
 *   判断用户转头/抬头/低头是否达标并驱动圆环进度——这是纯 UI 引导，不产生任何授权结论；
 * - 本机不保存人脸模板、不做本机模板比对：本文件不读 localStorage 人脸模板、不调用 withFaceDescriptor、
 *   不加载 faceRecognitionNet；支付/录入的授权比对只认服务端 face-svc 的结果
 *   （/api/face/verify 出的一次性 ticket → /api/f46/facepay/authorize 换一次性 proof）；
 * - (26) features50 的本机比对面板入口已被 (28) features52 与本文件先后覆写，运行时不可达，不作为授权依据；
 * - 人脸特征模板只存云端服务端（AES-256-GCM 加密），本机不保存；四姿态录入同意后四张原图存服务器隔离目录+备份（见隐私政策口径）；
 * - getUserMedia 只出现在用户明确点选「开始扫脸」/「录入人脸」后的调用链里，支付盘打开零摄像头动作（(28) 红线不变）。
 * 扫脸直付（(29) 小额直付 → (30) 全额直付）：双重验证已关闭——已知金额时服务端 authorize 一律
 * 判 direct，核验通过即直付、不再按金额分档、不回落 PIN，盘内依次呈现「识别中 → 已识别 → 支付成功 ¥X」；
 * 金额未知（旧调用方）→ 核验通过 + 订单确认后凭 proof 扣款（(28) 口径，mode=confirm）。 */
(() => {
  'use strict';
  const $53 = id => document.getElementById(id);
  const esc53 = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait53 = ms => new Promise(r => setTimeout(r, ms));
  const YUAN53 = c => '¥' + ((Number(c) || 0) / 100).toFixed(2);
  const ACTION_TXT53 = { blink: '请眨一下眼', turn: '请轻轻转一下头', nod: '请轻轻点一下头', mouth: '请张一下嘴' };
  const NOTE53 = '云端保存 AES-256-GCM 加密人脸特征。日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。特征提取与比对由本站服务端独立进程完成。活体为动作挑战式（2D），强度低于持牌机构人脸核验。';

  /*__SEG29__*/
  /* 录入分段判定（纯函数，测试可直接抽取验证）：base 为正脸段测得的基准度量，m 为当前帧度量。
   * yaw 以 0.5 为正脸中心（镜像预览下「向左转头」对应 yaw 增大）；pitch 为鼻尖在人脸框内的相对高度，
   * 抬头时 pitch 减小、低头时 pitch 增大。progress 0→1 驱动圆环弧段填充，达标需持续 holdMs。 */
  const SEG29 = {
    holdMs: 250, stableMs: 400,
    segs: [
      { key: 'front', label: '正对镜头' },
      { key: 'left', label: '向左转头', axis: 'yaw', dir: 1, target: 0.11, doing: '继续慢慢向左转头' },
      { key: 'right', label: '向右转头', axis: 'yaw', dir: -1, target: 0.11, doing: '继续慢慢向右转头' },
      { key: 'up', label: '微微抬头', axis: 'pitch', dir: -1, target: 0.05, doing: '继续慢慢抬起头' },
      { key: 'down', label: '微微低头', axis: 'pitch', dir: 1, target: 0.05, doing: '继续慢慢低下头' },
    ],
  };
  function seg29Delta(seg, base, m) {
    if (!seg.axis) return 1;
    const cur = seg.axis === 'yaw' ? (m.yaw - 0.5) : m.pitch;
    const ref = seg.axis === 'yaw' ? (base.yaw - 0.5) : base.pitch;
    return (cur - ref) * seg.dir;
  }
  function seg29Progress(seg, base, m) {
    if (!seg.axis) return Math.max(0, Math.min(1, 1 - Math.abs(m.yaw - 0.5) / 0.06));
    return Math.max(0, Math.min(1, seg29Delta(seg, base, m) / seg.target));
  }
  function seg29Done(seg, base, m) {
    if (!seg.axis) return Math.abs(m.yaw - 0.5) <= 0.06 + 1e-9;
    return seg29Delta(seg, base, m) >= seg.target - 1e-6; // 1e-6 容差：临界角度不因浮点误差 flicker
  }
  /*__/SEG29__*/

  const st = document.createElement('style');
  st.textContent = `
  .f53-mask{position:fixed;inset:0;background:rgba(15,18,26,.55);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);z-index:190000; /* (v1.14.4) 扫脸面板统一高于一切业务全屏页，仅低于支付盘195000/权限门200000 */display:flex;align-items:flex-end;justify-content:center}
  .f53-sheet{background:rgba(250,251,253,.96);width:100%;max-width:560px;border-radius:24px 24px 0 0;padding:20px 20px calc(18px + env(safe-area-inset-bottom));text-align:center;animation:f53up .26s cubic-bezier(.2,.9,.3,1.1)}
  @keyframes f53up{from{transform:translateY(30px);opacity:.4}to{transform:none;opacity:1}}
  .f53-title{font-size:17px;font-weight:700;color:#1d1d1f}
  .f53-ringwrap{position:relative;width:min(78vw,280px);aspect-ratio:1;margin:18px auto 10px}
  .f53-ringwrap>svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
  .f53-video{position:absolute;inset:6.5%;border-radius:50%;overflow:hidden;background:linear-gradient(160deg,#fff7f9,#eef6f8)}
  .f53-video video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1);opacity:0;transition:opacity .25s ease}
  .f53-video.live video{opacity:1}
  .f53-wait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:#8a7f86;font-size:13px;transition:opacity .25s ease;pointer-events:none}
  .f53-video.live .f53-wait{opacity:0}
  .f53-wait .xc-mascot-slot{line-height:0}
  .f53-angles{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin:8px auto 2px;max-width:420px}
  .f53-angle{font-size:12px;padding:4px 10px;border-radius:999px;background:rgba(120,130,150,.12);color:#6e6e73}
  .f53-angle.done{background:rgba(38,180,110,.16);color:#178a52;font-weight:600}
  .f53-check{position:absolute;inset:6.5%;border-radius:50%;background:rgba(38,180,110,.92);color:#fff;display:none;align-items:center;justify-content:center;font-size:74px;font-weight:300}
  .f53-status{font-size:15.5px;font-weight:600;color:#0071e3;min-height:23px}
  .f53-status.ok{color:#26b46e}.f53-status.err{color:#e60012}
  .f53-sub{font-size:13px;color:#6e6e73;margin-top:6px;min-height:18px;line-height:1.5}
  .f53-btn{display:block;width:100%;margin-top:12px;padding:13px 0;border:none;border-radius:14px;background:#0071e3;color:#fff;font-size:15.5px;font-weight:600;cursor:pointer}
  .f53-btn.ghost{background:rgba(120,130,150,.12);color:#1d1d1f}
  .f53-note{font-size:11.5px;color:#9aa0a8;line-height:1.55;margin-top:12px;text-align:left}
  .f53-page{position:fixed;inset:0;background:#f4f5f7;z-index:189000;overflow-y:auto;padding:calc(14px + env(safe-area-inset-top)) 16px calc(30px + env(safe-area-inset-bottom));text-align:center}
  .f53-amt{font-size:30px;font-weight:800;color:#1d1d1f;margin:6px 0 2px}
  .f53-consent{text-align:left;font-size:13.5px;line-height:1.7;color:#3a3a3c;max-height:38vh;overflow-y:auto}
  .f53-check2{display:flex;gap:9px;align-items:flex-start;margin-top:14px;font-size:13.5px;color:#1d1d1f;text-align:left;cursor:pointer}
  .f53-check2 input{width:19px;height:19px;margin-top:1px;accent-color:#0071e3}`;
  document.head.appendChild(st);

  async function faceStatus53() { try { return await api('/api/face/status'); } catch { return null; } }
  function vibrate53() { try { if (navigator.vibrate) navigator.vibrate(12); } catch {} }

  /* ---------- 本机引导引擎（仅关键点，不提特征、不比对） ---------- */
  let enginePromise53 = null;
  function loadEngine53() {
    if (enginePromise53) return enginePromise53;
    enginePromise53 = (async () => {
      if (!window.faceapi) {
        await new Promise((resolve, reject) => {
          let done = false;
          const s = document.createElement('script');
          s.src = '/js/vendor/face-api.min.js'; s.async = true;
          s.onload = () => { if (!done) { done = true; resolve(); } };
          s.onerror = () => { if (!done) { done = true; reject(new Error('lib-load')); } };
          document.head.appendChild(s);
          setTimeout(() => { if (!done) { done = true; reject(new Error('lib-timeout')); } }, 25000);
        });
      }
      const fa = window.faceapi;
      if (!fa || !fa.nets) throw new Error('lib-invalid');
      const load = Promise.all([
        fa.nets.tinyFaceDetector.loadFromUri('/face-models'),
        fa.nets.faceLandmark68Net.loadFromUri('/face-models'),
      ]);
      await Promise.race([load, wait53(40000).then(() => { throw new Error('model-timeout'); })]);
      return fa;
    })();
    enginePromise53.catch(() => { enginePromise53 = null; });
    return enginePromise53;
  }
  function metrics53(det) {
    const pos = det.landmarks.positions;
    const P = i => pos[i];
    const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const ear = ((D(P(37), P(41)) + D(P(38), P(40))) / (2 * D(P(36), P(39))) +
                 (D(P(43), P(47)) + D(P(44), P(46))) / (2 * D(P(42), P(45)))) / 2;
    const mar = (D(P(62), P(66)) + D(P(63), P(65))) / (2 * D(P(48), P(54)));
    const cen = arr => arr.reduce((s, p) => ({ x: s.x + p.x / arr.length, y: s.y + p.y / arr.length }), { x: 0, y: 0 });
    const eL = cen(pos.slice(36, 42)), eR = cen(pos.slice(42, 48));
    const nose = P(30);
    const yaw = (nose.x - eL.x) / ((eR.x - eL.x) || 1);
    const box = det.detection.box;
    const pitch = (nose.y - box.y) / (box.height || 1);
    const roll = Math.atan2(eR.y - eL.y, (eR.x - eL.x) || 1) * 180 / Math.PI;
    return { ear, mar, yaw, pitch, roll, faceW: box.width, box: { x: box.x, y: box.y, width: box.width, height: box.height }, score: det.detection.score || 0 };
  }
  /*__QG1131__*/
  /* (v1.13.1) 采集质量门（纯函数）：不合格帧本地拦下、不送服务端、不计失败。
     m: metrics53 结果 + vw/vh；s: frameStats53 图像统计 {brightness,sharp,shadowDiff}。
     phase='neutral' 中性帧全项严查；'action' 动作帧放宽眼/嘴/转头（活体动作本身），
     但裁切/距离/光线/模糊仍拦。返回 {ok,code,tip}，tip 为具体人话原因。 */
  function qualityGate53(m, s, phase) {
    if (!m) return { ok: false, code: 'noface', tip: '还没看到脸：正对镜头，把脸完整放进圆框' };
    const vw = m.vw || 480, vh = m.vh || 640, b = m.box || {};
    const wRatio = (b.width || m.faceW || 0) / vw;
    if (wRatio > 0.80) return { ok: false, code: 'near', tip: '脸太近了，往后一点，让额头和下巴都进框' };
    if (wRatio < 0.26) return { ok: false, code: 'far', tip: '有点远，把手机拿近一点，脸占满圆框' };
    if (b.x < vw * 0.02 || b.y < vh * 0.02 || b.x + b.width > vw * 0.98 || b.y + b.height > vh * 0.98)
      return { ok: false, code: 'crop', tip: '脸被框裁掉了，往后一点并把脸移到圆框中央' };
    const cx = (b.x + b.width / 2) / vw, cy = (b.y + b.height / 2) / vh;
    if (Math.abs(cx - 0.5) > 0.20 || Math.abs(cy - 0.5) > 0.22)
      return { ok: false, code: 'center', tip: '把脸移到圆框中央' };
    if (Math.abs(m.roll || 0) > 20) return { ok: false, code: 'roll', tip: '头歪了（躺着容易歪）：坐正一点，头摆正对镜头' };
    if (s) {
      if (s.brightness < 50) return { ok: false, code: 'dark', tip: '光线太暗，面向光源或到明亮处' };
      if (s.brightness > 218) return { ok: false, code: 'bright', tip: '光线太强/逆光，换个角度别对着强光' };
      if (s.shadowDiff > 55) return { ok: false, code: 'shadow', tip: '脸上阴影太重（顶光/侧光），面向均匀光线' };
      if (s.sharp < 6) return { ok: false, code: 'blur', tip: '画面有点糊：拿稳手机，擦一下镜头' };
    }
    if (phase !== 'action') {
      if (Math.abs((m.yaw ?? 0.5) - 0.5) > 0.17) return { ok: false, code: 'yaw', tip: '脸转偏了，正对镜头' };
      if ((m.pitch ?? 0.55) < 0.32 || (m.pitch ?? 0.55) > 0.78) return { ok: false, code: 'pitch', tip: '头抬/低太多了，平视镜头（躺着请把手机举到脸正上方）' };
      if ((m.ear ?? 0.3) < 0.15) return { ok: false, code: 'eyes', tip: '眼睛睁开一点，正视镜头' };
    }
    return { ok: true, code: 'ok', tip: '' };
  }
  /*__/QG1131__*/
  /* 本地图像统计：64×64 灰度抽样算亮度/左右阴影差/拉普拉斯清晰度，不上传 */
  function frameStats53(video) {
    try {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const vw = video.videoWidth || 480, vh = video.videoHeight || 640;
      const side = Math.min(vw, vh);
      ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, 64, 64);
      const d = ctx.getImageData(0, 0, 64, 64).data;
      const g = new Float32Array(64 * 64);
      let sum = 0, left = 0, right = 0;
      for (let i = 0; i < 4096; i++) { const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; g[i] = v; sum += v; if (i % 64 < 32) left += v; else right += v; }
      let lap = 0, n = 0;
      for (let y = 1; y < 63; y++) for (let x = 1; x < 63; x++) { const i = y * 64 + x; lap += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - 64] - g[i + 64]); n++; }
      return { brightness: sum / 4096, shadowDiff: Math.abs(left - right) / 2048, sharp: lap / n };
    } catch { return null; }
  }
  async function detect53(fa, video, all) {
    try {
      const opts = new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 });
      if (all) return await fa.detectAllFaces(video, opts).withFaceLandmarks();
      return (await fa.detectSingleFace(video, opts).withFaceLandmarks()) || null;
    } catch { return all ? [] : null; }
  }

  /* ---------- 圆环取景框（支付/录入共用视觉） ---------- */
  const RING_C = 2 * Math.PI * 118;
  function ringSvg53(arcs) {
    // arcs: 弧段数（支付=1 整环，录入=5 段）；返回 svg 骨架，弧段以 data-arc 索引
    let s = '';
    if (arcs <= 1) {
      s = `<circle cx="124" cy="124" r="118" fill="none" stroke="rgba(0,113,227,.14)" stroke-width="5"/>
           <circle data-arc="0" cx="124" cy="124" r="118" fill="none" stroke="#0071e3" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 ${RING_C}"/>`;
    } else {
      const segLen = RING_C / arcs, gap = 10;
      for (let i = 0; i < arcs; i++) {
        s += `<circle cx="124" cy="124" r="118" fill="none" stroke="rgba(0,113,227,.14)" stroke-width="5" stroke-dasharray="${segLen - gap} ${RING_C - segLen + gap}" transform="rotate(${i * 360 / arcs} 124 124)"/>
              <circle data-arc="${i}" cx="124" cy="124" r="118" fill="none" stroke="#0071e3" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 ${RING_C}" transform="rotate(${i * 360 / arcs} 124 124)"/>`;
      }
    }
    return `<svg viewBox="0 0 248 248" width="248" height="248">${s}</svg>`;
  }
  function setArc53(root, idx, frac, arcs) {
    const el = root.querySelector(`[data-arc="${idx}"]`);
    if (!el) return;
    const segLen = arcs <= 1 ? RING_C : RING_C / arcs - 10;
    el.setAttribute('stroke-dasharray', `${Math.max(0, Math.min(1, frac)) * segLen} ${RING_C}`);
    if (frac >= 1) el.setAttribute('stroke', '#26b46e');
  }
  function snap53(video) {
    /* (38·M) 上传前降采样：最长边 ≤480px、保原始比例（旧版固定 480x640 拉框裁切）。
       服务端纯 JS 推理成本主要随检测边长走，大图原帧是 16~22 秒提取的主因之一。 */
    /* (1.12.4) 中心方裁：取景框在画面中央，裁掉上下无关区域后人脸在 224 检测
       输入里占更多像素，检测框/关键点/特征都更准；录入与验证同一管线同裁切。
       输出 560×560，推理成本不升反降。 */
    const vw = video.videoWidth || 480, vh = video.videoHeight || 640;
    const side = Math.min(vw, vh), sx = (vw - side) / 2, sy = (vh - side) / 2;
    const out = Math.min(560, side);
    const c = document.createElement('canvas');
    c.width = out; c.height = out;
    c.getContext('2d').drawImage(video, sx, sy, side, side, 0, 0, out, out);
    return c.toDataURL('image/jpeg', 0.88); // (1.11.4) JPEG 0.82→0.88 减少压缩伪影污染特征
  }
  const waitHtml53 = txt => `<div class="f53-wait"><span data-mascot-slot="wave" data-mascot-size="104"></span><span>${txt || '摄像头准备中…'}</span></div>`;
  function camErr53(e) {
    const n = (e && e.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return { msg: '摄像头权限还没打开', sub: '点「去设置打开权限」，允许小聊使用摄像头后回来重试。', settings: true };
    if (n === 'NotReadableError' || n === 'AbortError') return { msg: '摄像头正被别的 App 占用', sub: '关掉正在用摄像头的 App（比如相机、视频通话），再点重试。' };
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return { msg: '没找到可用的前置摄像头', sub: '这台设备可能没有前置摄像头，可改用支付密码验证。' };
    if (n === 'CamTimeout') return { msg: '摄像头打开超时', sub: '可能是系统忙或权限弹窗没处理，点重试再试一次。', settings: true };
    return { msg: '摄像头打开失败', sub: '请检查摄像头权限后重试，进度已保存。', settings: true };
  }
  function openCamSettings53() {
    try { if (window.XCBridge && XCBridge.openAppSettings) { XCBridge.openAppSettings(); return; } } catch {}
    try { if (window.XCPerm && XCPerm.openSettings) XCPerm.openSettings(); } catch {}
  }
  async function startCam53(video) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { const e = new Error('no-cam'); e.name = 'NotFoundError'; throw e; }
    /* (1.10.1) 约束从低到高兜底 + 8 秒超时：旧版单一 480x640 约束、无超时，
       个别机型协商卡住就一直转圈；识别只需 480 长边，低约束开流更快。 */
    const tries = [
      { video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] }, audio: false },
        { video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 640 }, advanced: [{ zoom: 1 }] }, audio: false },
      { video: { facingMode: { ideal: 'user' }, width: { ideal: 320 }, height: { ideal: 480 }, advanced: [{ zoom: 1 }] }, audio: false },
      { video: true, audio: false },
    ];
    let lastErr = null;
    for (const c of tries) {
      try {
        const stream = await Promise.race([
          navigator.mediaDevices.getUserMedia(c),
          wait53(8000).then(() => { const e = new Error('timeout'); e.name = 'CamTimeout'; throw e; }),
        ]);
        if (window.xcCam) await window.xcCam.resetZoom(stream); /* (v1.16.1) 人脸默认 1 倍 */
        video.srcObject = stream;
        await Promise.race([
          new Promise(res => {
            const done = () => res();
            video.addEventListener('playing', done, { once: true });
            video.play().then(done).catch(done);
            if (video.readyState >= 2) done();
          }),
          wait53(3000),
        ]);
        const wrap = video.parentElement; if (wrap) wrap.classList.add('live');
        return stream;
      } catch (e) {
        lastErr = e;
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'CamTimeout')) break;
      }
    }
    throw lastErr || new Error('cam-fail');
  }
  function stopStream53(stream) { if (stream) { try { stream.getTracks().forEach(t => t.stop()); } catch {} } }

  /* ================= 扫脸支付面板（覆写 features52 版） ================= */
  window.openFacePayPanel47 = function (onProof, onCancel, ctx) {
    /* (v1.14.4) 点击立即同步弹出骨架：旧版先 await 状态接口才建面板，网络慢时
       充值页里什么都不出现，用户退出页面后面板才迟到冒出。现面板先上屏，
       状态复核在面板内后台进行；核验失败在面板内明示并给改密码出口。 */
    (() => {
      const amount = ctx && typeof ctx.amount_cents === 'number' ? ctx.amount_cents : null;
      const old = $53('f53PayMask'); if (old) old.remove();
      const mask = document.createElement('div');
      mask.className = 'f53-mask'; mask.id = 'f53PayMask';
      mask.innerHTML = `<div class="f53-sheet">
        <div class="f53-title">扫脸支付</div>
        <div class="f53-ringwrap">${ringSvg53(1)}<div class="f53-video"><video id="f53PayVideo" playsinline muted></video>${waitHtml53()}</div><div class="f53-check" id="f53PayCheck">✓</div></div>
        <div class="f53-status" id="f53PayStatus">正在核对扫脸状态…</div>
        <div class="f53-sub" id="f53PaySub">请将面部对准取景框，保持光线充足</div>
        <div id="f53PayBtns"><button class="f53-btn ghost" id="f53PayCancel" type="button">取消</button></div>
        <div class="f53-note">${NOTE53}</div></div>`;
      document.body.appendChild(mask);
      const statusEl = $53('f53PayStatus'), subEl = $53('f53PaySub'), btnsEl = $53('f53PayBtns');
      let stream = null, closed = false, settleBound = false;
      /* 防重复提交：凭证只交一次（确认按钮连点/直付与确认双通道都只认第一次），
         交出后取消/失败重试入口全部作废，结算结果由支付盘确认态接管。 */
      let proofSent53 = false, running53 = false;
      const sendProof53 = proof => { if (proofSent53 || closed) return false; proofSent53 = true; btnsEl.innerHTML = ''; onProof(proof); return true; };
      const setStatus = (t, cls) => { if (statusEl) { statusEl.textContent = t; statusEl.className = 'f53-status' + (cls ? ' ' + cls : ''); } };
      const setSub = t => { if (subEl) subEl.textContent = t; };
      const close = () => { closed = true; stopStream53(stream); stream = null; const m = $53('f53PayMask'); if (m) m.remove(); };
      const cancelTo = reason => { if (proofSent53) return; close(); onCancel && onCancel(reason); };
      $53('f53PayCancel').onclick = () => cancelTo('');
      /* (v1.14.4) 面板被外部撤下（发起页离开时支付层清理）即自毁：停摄像头、
         标记 closed，后续状态/核验迟到回调全部丢弃，不再跨页继续流程。 */
      const deadWatch1144 = setInterval(() => {
        if (closed) { clearInterval(deadWatch1144); return; }
        if (!mask.isConnected || mask.classList.contains('hidden') || mask.style.display==='none') { closed = true; stopStream53(stream); stream = null; clearInterval(deadWatch1144); }
      }, 400);

      async function captureAndVerify() {
        /* (v1.13.1) 质量门前置：旧版盲采定时帧，躺姿/脸太近裁切/顶光暗光/半闭眼
           全送服务端比对，必然不准还计失败。现在本地实时检测：脸完整进框、
           距离/角度/光线/清晰/睁眼全合格才采中性帧；不合格只提示具体原因、
           不送服务端、不计失败。动作帧只供活体（服务端不参与身份比对）。
           本机引擎加载失败时降级图像统计门（亮度/阴影/模糊），不卡死。 */
        const v = $53('f53PayVideo');
        const [ch, fa] = await Promise.all([
          api('/api/face/challenge', { method: 'POST', body: { purpose: 'pay' }, timeout: 15000 }),
          loadEngine53().catch(() => null),
          (async () => { if (!stream) stream = await startCam53(v); })(),
        ]);
        const reasons = {};
        async function waitGoodFrame(phase, need, timeoutMs, label) {
          const got = []; const t0 = Date.now(); let lastTip = '';
          while (!closed && got.length < need && Date.now() - t0 < timeoutMs) {
            let m = null;
            if (fa) {
              const det = await Promise.race([detect53(fa, v, false), wait53(900).then(() => null)]);
              if (det) { m = metrics53(det); m.vw = v.videoWidth || 480; m.vh = v.videoHeight || 640; }
            }
            const s = frameStats53(v);
            const verdict = fa ? qualityGate53(m, s, phase)
              : (s && s.brightness < 50 ? { ok: false, code: 'dark', tip: '光线太暗，面向光源或到明亮处' }
                : s && s.brightness > 218 ? { ok: false, code: 'bright', tip: '光线太强/逆光，换个角度' }
                : { ok: true, code: 'ok', tip: '' });
            if (verdict.ok) {
              got.push(snap53(v));
              setArc53(mask, 0, 0.25 + 0.45 * (got.length / need), 1);
              if (got.length < need) await wait53(300);
            } else {
              reasons[verdict.code] = (reasons[verdict.code] || 0) + 1;
              if (verdict.tip !== lastTip) { lastTip = verdict.tip; setSub(verdict.tip); }
              await wait53(260);
            }
          }
          return got;
        }
        setStatus('请正视镜头'); setSub('把脸完整放进圆框，合格会自动采集');
        setArc53(mask, 0, 0.15, 1);
        const neutral1 = await waitGoodFrame('neutral', 2, 14000);
        if (closed) return null;
        if (neutral1.length < 2) {
          const top = Object.entries(reasons).sort((a, b) => b[1] - a[1])[0];
          const tipMap = { near: '脸太近被裁切', crop: '脸没完整进框', dark: '光线太暗', shadow: '脸上阴影太重', roll: '头歪了（躺姿）', pitch: '俯仰角太大', eyes: '眼睛没睁开', far: '距离太远', blur: '画面模糊', yaw: '脸转偏了', center: '脸不在框中央', bright: '光线太强', noface: '没检测到脸' };
          throw new Error('还没采到合格画面' + (top ? '（主要是' + (tipMap[top[0]] || top[0]) + '）' : '') + '，调整后重试——这次不计失败次数');
        }
        setStatus(ACTION_TXT53[ch.action] || '请按提示做动作'); setSub('活体检测中，请完成上面的动作');
        setArc53(mask, 0, 0.55, 1);
        const actionFrames = await waitGoodFrame('action', 2, 6000);
        if (closed) return null;
        setStatus('动作做完，请正视镜头'); setSub('马上就好');
        const neutral2 = await waitGoodFrame('neutral', 2, 6000);
        if (closed) return null;
        const frames = [...neutral1, ...actionFrames, ...neutral2].slice(0, 6);
        if (frames.length < 3) throw new Error('采集帧不足，请重试——这次不计失败次数');
        setStatus('识别中…'); setSub('正在与云端模板比对');
        setArc53(mask, 0, 0.85, 1);
        return api('/api/face/verify', { method: 'POST', body: { purpose: 'pay', challenge_id: ch.challenge_id, frames } });
      }

      function showFail(reason) {
        if (proofSent53) return; // 已提交扣款：不再给「重试扫脸」入口防重复支付
        setStatus(reason || '核验未通过', 'err');
        setSub('可以重试扫脸，或改用密码支付');
        setArc53(mask, 0, 0, 1);
        btnsEl.innerHTML = '<button class="f53-btn" id="f53Retry" type="button">重试扫脸</button><button class="f53-btn ghost" id="f53ToPw" type="button">改用密码支付</button>';
        $53('f53Retry').onclick = () => { btnsEl.innerHTML = '<button class="f53-btn ghost" id="f53Cancel2" type="button">取消</button>'; const c=$53('f53Cancel2'); if(c) c.onclick=()=>cancelTo(''); run(); };
        $53('f53ToPw').onclick = () => cancelTo(reason || '');
      }

      function bindSettle(amtText) {
        if (!ctx || typeof ctx.setNotify !== 'function') return false;
        ctx.setNotify((ok, msg) => {
          if (closed) return;
          if (ok) {
            setArc53(mask, 0, 1, 1);
            const chk = $53('f53PayCheck'); if (chk) chk.style.display = 'flex';
            setStatus(amtText ? ('支付成功 ' + amtText) : '支付成功', 'ok');
            setSub('扣款已完成，可在钱包账单中查看');
            vibrate53();
            btnsEl.innerHTML = '';
            setTimeout(() => { if (!closed) close(); }, 1000);
          } else {
            proofSent53 = false; // 明确失败（未扣款）才恢复重试入口；结果未知走支付盘确认态、不到这里
            showFail('支付未成功：' + (msg || '请重试'));
          }
        });
        return true;
      }

      async function run() {
        if (running53 || proofSent53 || closed) return; // 重试连点只跑一轮核验
        running53 = true;
        try { await runInner53(); } finally { running53 = false; }
      }
      async function runInner53() {
        const s1144 = await faceStatus53();
        if (closed) return; // (v1.14.4) 核对期间用户已取消：迟到结果直接丢弃
        if (!s1144 || !s1144.svc_available) { showFail('人脸服务暂不可用'); return; }
        if (!s1144.has_template || !s1144.enable_pay) { showFail('尚未开通扫脸支付'); return; }
        setStatus('正在打开摄像头…');
        let v;
        try { v = await captureAndVerify(); }
        catch (e) { if (!closed) showFail(e.message || '核验失败'); return; }
        if (closed || !v) return;
        setStatus('已识别', 'ok'); setSub('人脸核验通过');
        setArc53(mask, 0, 0.9, 1);
        vibrate53();
        let az;
        try { az = await api('/api/f46/facepay/authorize', { method: 'POST', body: { face_ticket: v.ticket, ...(amount != null ? { amount_cents: amount } : {}) } }); }
        catch (e) { showFail(e.message || '凭证签发失败'); return; }
        if (closed) return;
        if (az.mode === 'direct') {
          // (30) 直付（任何已知金额）：不再加确认点击、不要求 PIN，直接把一次性凭证交给业务扣款
          setStatus('正在支付…'); setSub('识别通过即付款，无需再输密码');
          const bound = bindSettle(YUAN53(amount));
          sendProof53(az.proof);
          if (!bound) setTimeout(() => { if (!closed) close(); }, 700);
          return;
        }
        // confirm（金额未知）：(28) 口径——确认后凭 proof 扣款
        setStatus('人脸核验通过', 'ok');
        btnsEl.innerHTML = `<div class="f53-sub">确认后将按你正在进行的这笔订单扣款。</div>
          <button class="f53-btn" id="f53CfOk" type="button">确认支付</button>
          <button class="f53-btn ghost" id="f53CfNo" type="button">取消</button>`;
        $53('f53CfOk').onclick = () => {
          if (proofSent53) return;
          const okBtn = $53('f53CfOk'), noBtn = $53('f53CfNo');
          if (okBtn) { okBtn.disabled = true; okBtn.textContent = '支付中…'; }
          if (noBtn) noBtn.disabled = true;
          setStatus('正在支付…');
          const bound = bindSettle(amount != null ? YUAN53(amount) : '');
          sendProof53(az.proof);
          if (!bound) setTimeout(() => { if (!closed) close(); }, 700);
        };
        $53('f53CfNo').onclick = () => cancelTo('已取消支付');
      }
      run();
    })();
  };

  /* ================= Face ID 式录入 ================= */
  function consent53() {
    return new Promise(resolve => {
      const m = document.createElement('div');
      m.className = 'f53-mask'; m.style.zIndex = 190000;
      m.innerHTML = `<div class="f53-sheet"><div class="f53-title">人脸功能授权</div>
        <div class="f53-consent">
          <p>使用扫脸登录、扫脸支付等功能，需要采集你的人脸图像并提取特征用于身份核验：</p>
          <p>1. 日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。</p>
          <p>2. 人脸特征模板经 AES-256-GCM 加密后存储于云端服务器，仅用于你本人发起的核验，本机不保存、无法在本机修改；</p>
          <p>3. 特征提取与比对由本站服务器上的独立进程完成，不发送给任何第三方；</p>
          <p>4. 你可以随时在「人脸设置」中一键删除人脸照片、备份与特征模板，删除后全部人脸功能立即失效；</p>
          <p>5. 本站活体检测为动作挑战式，强度低于持牌机构人脸核身，支付密码仍是最终凭证。</p>
        </div>
        <label class="f53-check2"><input type="checkbox" id="f53Agree">我已阅读并同意采集与使用我的人脸特征用于上述核验</label>
        <button class="f53-btn" id="f53ConsentOk" type="button" disabled style="opacity:.45">同意并继续</button>
        <button class="f53-btn ghost" id="f53ConsentNo" type="button">不同意</button></div>`;
      document.body.appendChild(m);
      $53('f53Agree').onchange = e => { const b = $53('f53ConsentOk'); b.disabled = !e.target.checked; b.style.opacity = e.target.checked ? '1' : '.45'; };
      $53('f53ConsentOk').onclick = () => { m.remove(); resolve(true); };
      $53('f53ConsentNo').onclick = () => { m.remove(); resolve(false); };
    });
  }

  /* ================= (38·M/N/O) 连续采集录入：一次扫脸完成 =================
   * 与旧 5 段逐段录的区别：页面打开零等待先渲染（骨架+开始按钮），摄像头/引擎只在点
   * 「开始录入」后初始化；验密走服务端 5 分钟窗口（录入与开通共用，同流程只输一次）；
   * 采集为连续抓帧分批直传服务端会话（边采边提取、按角度自动挑最佳帧），进度落服务端
   * 加密暂存，中断/失败不清零，重进页面可续；建模 finalize 幂等，成功立即给「立即使用」。 */
  const ENROLL_LS_KEY = 'xc_enroll_session53'; // 仅存录入会话 id（断点续录用），不是人脸模板
  const PW_WIN_LS_KEY = 'xc_pw_window';
  function deviceId53() {
    let d = localStorage.getItem('xc_device_id');
    if (!d) { d = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('xc_device_id', d); }
    return d;
  }
  function pwWindowGet53() { try { return JSON.parse(localStorage.getItem(PW_WIN_LS_KEY) || 'null'); } catch { return null; } }
  async function ensurePwWindow53(anchorEl) { // (v1.11·I) 窗口有效免输校验保留，anchor 防迟到弹窗
    const dev = deviceId53();
    const cur = pwWindowGet53();
    if (cur && cur.token) {
      try {
        const st = await api('/api/face/pw-window/status?t=' + encodeURIComponent(cur.token) + '&d=' + encodeURIComponent(dev), { timeout: 8000 });
        if (st && st.valid) return cur.token;
      } catch {}
      localStorage.removeItem(PW_WIN_LS_KEY);
    }
    const pw = await pinPadAsk({ title: '验证支付密码', sub: '录入人脸前先验证支付密码（5 分钟内开通人脸支付不再重复验证）', anchor: anchorEl || null });
    if (!pw || String(pw).length !== 6) { if (pw) toast('录入人脸需输入 6 位支付密码'); return null; }
    const r = await api('/api/face/pw-window', { method: 'POST', body: { pay_password: pw, device_id: dev }, timeout: 15000 });
    localStorage.setItem(PW_WIN_LS_KEY, JSON.stringify({ token: r.window_token, exp: Date.now() + (r.expires_in || 300) * 1000 }));
    return r.window_token;
  }
  /* 人脸链路错误分型（O3）：原始英文永不上屏 */
  function faceErrText53(e, fallback) {
    const raw = String((e && e.message) || '');
    if (/failed to fetch|networkerror|load failed|network request/i.test(raw)) return '网络连接失败，已录入的部分已保存，点重试继续';
    if (e && e.code === 'FACE_DOWN') return '人脸服务暂时不可用，已录入的部分已保存，请稍后再试';
    if (e && e.code === 'MODEL_UNAVAILABLE') return '人脸模型未就绪，已录入的部分已保存，请稍后再试';
    if (e && e.code === 'SESSION_EXPIRED') return '录入会话已过期，点重试重新开始（已保存的模板不受影响）';
    if (e && e.code === 'PAY_PW') return '支付密码验证已失效，请重新验证后继续';
    if (/[a-zA-Z]{12,}/.test(raw) && !/[一-鿿]/.test(raw)) return fallback || '操作失败，请重试';
    return raw || fallback || '操作失败，请重试';
  }

  async function enroll53() {
    /* (O5) 页面先行渲染：不 await 任何状态请求；状态异步到达后再更新提示区 */
    const old = $53('f53EnrollPage'); if (old) old.remove();
    const pg = document.createElement('div');
    pg.className = 'f53-page'; pg.id = 'f53EnrollPage';
    pg.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;text-align:left">
        <button type="button" id="f53EnBack" style="border:none;background:#fff;width:40px;height:40px;border-radius:50%;font-size:18px;box-shadow:0 1px 4px rgba(20,30,60,.08)">‹</button>
        <div style="font-size:18px;font-weight:700">录入人脸</div></div>
      <div class="f53-ringwrap">${ringSvg53(1)}<div class="f53-video"><video id="f53EnVideo" playsinline muted></video>${waitHtml53('点「开始录入」后打开摄像头')}</div><div class="f53-check" id="f53EnCheck">✓</div></div>
      <div class="f53-status" id="f53EnStatus">正对镜头，做一个小动作就好</div>
      <div class="f53-sub" id="f53EnSub">像支付宝刷脸一样：对准框、按提示眨眼或张嘴，自动识别完成，全程约 5 秒，不用点任何按钮。</div>
      <div id="f53EnBtns"><button class="f53-btn" id="f53EnStart" type="button">开始录入</button></div>
      <div class="f53-note" style="max-width:560px;margin:14px auto 0">${NOTE53}</div>`;
    document.body.appendChild(pg);
    const statusEl = $53('f53EnStatus'), subEl = $53('f53EnSub'), btnsEl = $53('f53EnBtns'), video = $53('f53EnVideo');
    let stream = null, aborted = false, sessionId = null;
    const setStatus = (t, cls) => { if (statusEl) { statusEl.textContent = t; statusEl.className = 'f53-status' + (cls ? ' ' + cls : ''); } };
    const setSub = t => { if (subEl) subEl.textContent = t; };
    const closePage = () => { aborted = true; stopStream53(stream); stream = null; const p = $53('f53EnrollPage'); if (p) p.remove(); };
    $53('f53EnBack').onclick = closePage;
    const ANGLE_LABEL = { front: '正脸', live: '活体动作' };
    let enrollAction = 'blink';
    const paintAngles = have => {
      const frac = ((have || []).includes('front') ? 0.5 : 0) + ((have || []).includes('live') ? 0.5 : 0);
      setArc53(pg, 0, frac, 1);
    };
    paintAngles([]);
    loadEngine53().catch(() => {}); // 页面打开即后台预热引导引擎（不开摄像头），点开始时不再等模型

    /* 异步状态与会话恢复（不阻塞页面可交互） */
    let consentDone = false;
    (async () => {
      const s = await faceStatus53();
      if (aborted) return;
      if (s) consentDone = !!s.consent_at;
      if (s && !s.svc_available) { setStatus('人脸服务暂时不可用', 'err'); setSub('已自动回落到密码验证；服务恢复后可再来录入（页面与已保存进度不受影响）。'); }
      try {
        const saved = JSON.parse(localStorage.getItem(ENROLL_LS_KEY) || 'null');
        if (saved && saved.session_id) {
          const st = await api('/api/face/enroll/session/' + saved.session_id).catch(() => null);
          if (st && st.status === 'collecting' && !st.expired) {
            sessionId = saved.session_id;
            paintAngles(st.have);
            if (st.action) enrollAction = st.action;
            setStatus('上次录入未完成，接着录就行');
            setSub('点「继续录入」，正对镜头做一个小动作即可完成，不用重头再来。');
            btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">继续录入</button><button class="f53-btn ghost" id="f53EnRestart" type="button">重新开始</button>';
            $53('f53EnRestart').onclick = () => { localStorage.removeItem(ENROLL_LS_KEY); sessionId = null; paintAngles([]); btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">开始录入</button>'; bindStart(); setStatus('正对镜头，做一个小动作就好'); setSub('对准框、按提示眨眼或张嘴，自动完成，约 5 秒。'); };
            bindStart();
            return;
          }
          if (st && st.status === 'done') localStorage.removeItem(ENROLL_LS_KEY);
        }
      } catch {}
      bindStart();
    })();

    function bindStart() { const b = $53('f53EnStart'); if (b) b.onclick = startCapture; }

    async function startCapture() {
      btnsEl.innerHTML = '';
      try {
        if (!consentDone) {
          const ok = await consent53(); if (!ok) { btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">开始录入</button>'; bindStart(); return; }
          await api('/api/face/consent', { method: 'POST', body: { agree: true } });
          consentDone = true;
        }
      } catch (e) {
        setStatus(faceErrText53(e), 'err'); setSub('已录入的部分已保存，点重试继续。');
        btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">重试</button>'; bindStart();
        return;
      }
      /* (1.10.1) 并行：开摄像头与验密/建会话同时进行；引导引擎后台加载、不挡采集
         （旧版串行：验密→建会话→下 649KB 引擎+模型→才开摄像头，真机等半天）。
         引擎没好时按节拍采帧直传，角度判定本就在服务端，不影响安全与建模。 */
      setStatus('正在打开摄像头…'); setSub('同时验证身份，请稍候');
      let stage53 = 'verify'; // (v1.11.1) 阶段标记：文案必须跟真实阶段走，预览出帧后不再谎报「正在打开摄像头」
      const camP = startCam53(video);
      camP.then(() => { if (stage53 === 'verify' && !aborted) { setStatus('摄像头已打开'); setSub('请在下方输入支付密码完成身份验证'); } }).catch(() => {});
      const watchdog53 = setTimeout(() => {
        if (aborted || stage53 !== 'verify') return;
        setSub('验证时间有点长：如果下方没有弹出密码键盘，或网络不通，点「取消重试」重新开始（已保存的角度不受影响）。');
        btnsEl.innerHTML = '<button class="f53-btn ghost" id="f53EnWatchRetry" type="button">取消重试</button>';
        const wb = $53('f53EnWatchRetry');
        if (wb) wb.onclick = () => { aborted = true; try { if (window.PinPad) PinPad.close(); } catch {} stopStream53(stream); camP.then(s2 => stopStream53(s2)).catch(() => {}); const pg2 = $53('f53EnrollPage'); if (pg2) pg2.remove(); enroll53(); };
      }, 25000);
      const engineP = loadEngine53().catch(() => null);
      try {
        const winToken = await ensurePwWindow53(video);
        if (!winToken) {
          stopStream53(await camP.catch(() => null));
          setStatus('已取消'); btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">开始录入</button>'; bindStart(); return;
        }
        if (!sessionId) {
          const r = await api('/api/face/enroll/session/start', { method: 'POST', body: { window_token: winToken, device_id: deviceId53() }, timeout: 15000 });
          sessionId = r.session_id;
          if (r.action) enrollAction = r.action;
          localStorage.setItem(ENROLL_LS_KEY, JSON.stringify({ session_id: sessionId, at: Date.now() }));
        }
      } catch (e) {
        stopStream53(await camP.catch(() => null));
        const wrap = video.parentElement; if (wrap) wrap.classList.remove('live');
        setStatus(faceErrText53(e), 'err'); setSub('已录入的部分已保存，点重试继续。');
        btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">重试</button>'; bindStart();
        return;
      }
      try {
        stream = await camP;
      } catch (e) {
        const ce = camErr53(e);
        setStatus(ce.msg, 'err'); setSub(ce.sub);
        btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">重试</button>' +
          (ce.settings ? '<button class="f53-btn ghost" id="f53EnCamSet" type="button">去设置打开权限</button>' : '');
        bindStart();
        const sb = $53('f53EnCamSet'); if (sb) sb.onclick = openCamSettings53;
        return;
      }
      stage53 = 'capture'; clearTimeout(watchdog53);
      const fa = await Promise.race([engineP, wait53(600)]);
      await captureLoop(fa);
    }

    async function captureLoop(fa) {
      /* (1.11.2) 支付宝式录入：正脸 + 一个随机动作，自动推进。
       * 旧版按固定时间轴提示五角度、且采帧被服务端提取阻塞（等一批回来才采下一帧），
       * 服务器慢时用户动作做完了帧还没采到——「转了头识别不了」的根源。
       * 现在采帧与上传解耦：每 350ms 采一帧、两帧一批异步上传，上传慢只丢弃过期批次，
       * 采集永不停；服务端按度量极值判动作，任一自然动作达标即自动完成。 */
      let have = [], missing = ['front', 'live'], batch = [], inflight = false, queued = null, errStreak = 0;
      const t0 = Date.now();
      setStatus('请正对镜头'); setSub('把脸放进圆框里，光线充足识别更快');
      const sendBatch = async frames => {
        inflight = true;
        try {
          const r = await api('/api/face/enroll/session/frames', { method: 'POST', body: { session_id: sessionId, frames }, timeout: 30000 });
          errStreak = 0;
          have = r.have || have; missing = r.missing || missing;
          paintAngles(have);
          if (missing.length === 1 && missing[0] === 'live') { setStatus(ACTION_TXT53[enrollAction] || '请眨一下眼'); setSub('自然做一次就好，识别到会自动完成'); }
          else if (r.guide === 'dark') setSub('光线偏暗：面向光源或到明亮处');
          else if (r.guide === 'blur') setSub('画面有点糊：拿稳手机、擦一下镜头');
          else if (r.guide === 'far') setSub('有点远：把手机拿近一点，脸占满圆框');
          else if (r.guide === 'lowq') setSub('保持正对镜头、光线充足，正在采清晰正脸（' + (r.front_count || 0) + '/' + (r.front_need || 3) + '）');
          else if (missing.includes('front')) setSub('保持正对镜头，正在采清晰正脸（' + (r.front_count || 0) + '/' + (r.front_need || 3) + '）');
          else if (r.guide === 'noface') setSub('还没看到脸：正对镜头、把脸放进圆框');
          else if (r.guide === 'multi') setSub('画面里有两张脸，请只露出一张');
        } catch (e) {
          errStreak++;
          if (errStreak >= 3) setSub('网络或人脸服务有点慢，正在自动重试…（进度已保存）');
        } finally {
          inflight = false;
          if (queued && missing.length && !aborted) { const q = queued; queued = null; sendBatch(q); }
        }
      };
      let lastGuide = 0;
      while (!aborted && missing.length && Date.now() - t0 < 30000) {
        batch.push(snap53(video));
        if (batch.length >= 2) {
          const frames = batch; batch = [];
          if (inflight) queued = frames; else sendBatch(frames);
        }
        // 本机引导（不阻塞采集）：太远/太近/太暗实时提示
        if (fa && Date.now() - lastGuide > 900) {
          lastGuide = Date.now();
          Promise.race([detect53(fa, video, false), wait53(1200).then(() => null)]).then(det => {
            if (aborted || !missing.length) return;
            if (!det) { if (!have.length) setSub('还没看到脸：正对镜头、把脸放进圆框'); return; }
            const w = det.detection.box.width / (video.videoWidth || 480);
            if (w < 0.32) setSub('有点远：把手机拿近一点，脸占满圆框');
            else if (w > 0.85) setSub('有点近：把手机稍微拿远一点');
          }).catch(() => {});
        }
        await wait53(350);
      }
      // 等最后一批回结果（最多再等 15 秒，服务端慢也给足）
      const waitUntil = Date.now() + 15000;
      while (!aborted && missing.length && (inflight || queued) && Date.now() < waitUntil) await wait53(300);
      if (aborted) return;
      if (missing.length) {
        setStatus(missing.includes('front') ? '还没采到清晰正脸' : '动作还没识别到', 'err');
        setSub('换个光线好的地方，正对镜头自然眨眼/张嘴/微转头，再试一次即可（进度已保存）。');
        btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">再试一次</button>'; bindStart();
        stopStream53(stream); stream = null;
        const wrap = video.parentElement; if (wrap) wrap.classList.remove('live');
        return;
      }
      stopStream53(stream); stream = null;
      await finalizeEnroll();
    }

    async function finalizeEnroll() {
      setStatus('正在保存人脸模板…'); setSub('加密保存中，请稍候');
      let r;
      try {
        r = await api('/api/face/enroll/session/finalize', { method: 'POST', body: { session_id: sessionId, idempotency_key: sessionId } });
      } catch (e) {
        if (e && e.code === 'ANGLE_MISSING') {
          setStatus('还差一点就完成', 'err');
          setSub('正对镜头自然眨眼/张嘴/微转头，接着做即可。');
          btnsEl.innerHTML = '<button class="f53-btn" id="f53EnStart" type="button">继续补录</button>'; bindStart();
          return;
        }
        /* (O2) 超时/断网不等于失败：先查会话状态确认结果，成功就走成功终态 */
        const st = await api('/api/face/enroll/session/' + sessionId).catch(() => null);
        if (st && st.status === 'done') { r = { ok: true }; }
        else {
          setStatus(faceErrText53(e), 'err'); setSub('模板还没有保存成功，进度都在，点重试只会补存这一步。');
          btnsEl.innerHTML = '<button class="f53-btn" id="f53EnFin" type="button">重试保存</button>';
          $53('f53EnFin').onclick = finalizeEnroll;
          return;
        }
      }
      /* (N1) 成功终态：立刻可点「立即使用」，不许停在中间态 */
      localStorage.removeItem(ENROLL_LS_KEY);
      setArc53(pg, 0, 1, 1);
      const chk = $53('f53EnCheck'); if (chk) chk.style.display = 'flex';
      vibrate53();
      setStatus('录入成功', 'ok');
      setSub('人脸模板已加密存储于云端。点「立即使用」开通扫脸支付，下次支付选扫脸即可。');
      btnsEl.innerHTML = '<button class="f53-btn" id="f53EnUse" type="button">立即使用</button><button class="f53-btn ghost" id="f53EnDone" type="button">稍后再说</button>';
      const enablePayNow = async () => {
        /* (1.11.2) 录入时已验支付密码 + 活体动作，点「立即使用」直接开通，
         * 不再二次刷脸绑定确认（旧版固定时序采帧常判活体失败，录入成功却开通不了）。 */
        const useBtn = $53('f53EnUse');
        if (useBtn) { useBtn.disabled = true; useBtn.textContent = '开通中…'; }
        try {
          await api('/api/face/settings', { method: 'POST', body: { enable_pay: true, enable_login: true } });
          window.__facePayEnabled47 = true;
          setStatus('录入成功，扫脸已开通', 'ok'); setSub('下次支付和登录都可以直接刷脸。');
          btnsEl.innerHTML = '<button class="f53-btn" id="f53EnDone2" type="button">完成</button>';
          $53('f53EnDone2').onclick = closePage;
          vibrate53();
          return;
        } catch (e) {
          setStatus('开通没成功，点下面重试', 'err'); setSub(faceErrText53(e) + '。人脸已录好，不用重新录。');
          btnsEl.innerHTML = '<button class="f53-btn" id="f53EnUse" type="button">重试开通</button><button class="f53-btn ghost" id="f53EnDone" type="button">稍后再说</button>';
          const nb = $53('f53EnUse'); if (nb) nb.onclick = enablePayNow;
          const db2 = $53('f53EnDone'); if (db2) db2.onclick = closePage;
        }
      };
      $53('f53EnUse').onclick = enablePayNow;
      $53('f53EnDone').onclick = closePage;
    }
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  /* ---------- (39) 引擎预热：模型只在「即将用人脸」的场景提前加载，不拖首屏 ----------
   * 触发点：登录页出现扫脸入口后用户首次触摸/点击页面、进入人脸设置页。
   * 预热只加载本机引导引擎（tiny detector + landmarks），不打开摄像头、不产生任何核验。 */
  window.__warmFaceEngine53 = () => loadEngine53().catch(() => {});
  let warmed53 = false;
  const warmOnce53 = () => { if (warmed53) return; warmed53 = true; window.__warmFaceEngine53(); };
  /* (v1.16.4 卡顿专项) 旧条件只判元素存在：扫脸入口常驻隐藏的登录页
   * DOM 里，于是已登录用户进消息页的第一次点按就触发 663KB face-api
   * + 模型加载解析，主线程冻结数百 ms——「点老半天没反应」元凶之一。
   * 改为入口/人脸页真可见（offsetParent 非空且不在 hidden 祖先内）才预热。 */
  const vis53 = el => !!el && el.offsetParent !== null && !el.closest('.hidden');
  document.addEventListener('pointerdown', () => { if (vis53($53('lnkFaceLogin52')) || vis53($53('pageFace52'))) warmOnce53(); }, { capture: true });

  /* ---------- 人脸设置页收口：录入按钮改走 Face ID 式录入 + 云端存储说明行 ---------- */
  /* (1.10.1) 录入入口事件委托即时拦截：旧版靠 1.2s 轮询改绑 onclick，
     设置页刚打开就点会走旧串行流程（等状态/授权/挑战才弹采集页）——「等半天」主因之一。 */
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('#f52EnrollBtn');
    if (b) { e.preventDefault(); e.stopPropagation(); warmOnce53(); enroll53(); }
  }, true);
  setInterval(() => {
    if ($53('pageFace52') && $53('pageFace52').style.display !== 'none') warmOnce53();
    const pg = $53('pageFace52');
    if (pg && pg.style.display !== 'none' && !$53('f53CloudNote')) {
      const card = pg.querySelector('.f52-card');
      if (card) {
        const d = document.createElement('div');
        d.id = 'f53CloudNote';
        d.style.cssText = 'font-size:12px;color:#6e6e73;margin-top:8px;line-height:1.6';
        d.textContent = '人脸特征模板 AES-256-GCM 加密存储于云端，本机不保存。日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。';
        card.appendChild(d);
      }
    }
  }, 1200);
})();
