/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (26) 扫脸支付 v3：本机人脸识别引擎升级（覆盖 features47/48 的 openFacePayPanel47 与扫脸设置页）
   选型：face-api.js v0.22.2（MIT，离线 vendoring 于 /js/vendor/face-api.min.js）+
   tinyFaceDetector + faceLandmark68Net（完整版 68 点，对齐精度优于 tiny 版）+ faceRecognitionNet，
   模型在 /face-models/ 离线加载、懒加载（只在开通/扫脸时拉取，不进首屏）。
   口径（写死）：128 维人脸特征描述子只在本机提取与比对；模板经 AES-GCM 加密后只存本机
   localStorage（设备本地密钥），不出设备、不上服务器；服务端仍只存「已开通」标记与一次性凭证。
   引擎加载失败 = 明确降级：面板明示「人脸引擎加载失败，请用密码支付」，只给密码通道，
   绝不静默退回 (24) 的灰度弱校验、绝不调用 authorize 发凭证。
   阈值：欧氏距离 ≤ 0.6（face-api.js FaceMatcher 通行默认值）判定本人，取模板集合最小值。 */
(function () {
  const $50 = id => document.getElementById(id);
  const api50 = (u, o) => api(u, o);
  const FACE_LIB50 = '/js/vendor/face-api.min.js';
  const FACE_MODELS50 = '/face-models';
  const FACE_THRESHOLD50 = 0.6;
  const FACE_NOTE50 = '本机人脸识别校验：人脸特征比对在本机完成，模板只保存在本机、不上传服务器；仍非持牌支付机构的人脸核身服务，支付密码是最终凭证。换设备需重新录入。';
  const sleep50 = ms => new Promise(r => setTimeout(r, ms));

  const st = document.createElement('style');
  st.textContent = `.f50-warn{background:rgba(232,147,12,.10);border:1px solid rgba(232,147,12,.35);color:#8a5a00;border-radius:12px;padding:10px 12px;font-size:12.5px;line-height:1.6;margin-top:10px}`;
  document.head.appendChild(st);

  /* ---------------- 引擎懒加载 ---------------- */
  let enginePromise50 = null;
  function loadEngine50() {
    if (enginePromise50) return enginePromise50;
    enginePromise50 = (async () => {
      if (!window.faceapi) {
        await new Promise((resolve, reject) => {
          let done = false;
          const s = document.createElement('script');
          s.src = FACE_LIB50; s.async = true;
          s.onload = () => { if (!done) { done = true; resolve(); } };
          s.onerror = () => { if (!done) { done = true; reject(new Error('lib-load')); } };
          document.head.appendChild(s);
          setTimeout(() => { if (!done) { done = true; reject(new Error('lib-timeout')); } }, 25000);
        });
      }
      const fa = window.faceapi;
      if (!fa || !fa.nets) throw new Error('lib-invalid');
      const load = Promise.all([
        fa.nets.tinyFaceDetector.loadFromUri(FACE_MODELS50),
        fa.nets.faceLandmark68Net.loadFromUri(FACE_MODELS50),
        fa.nets.faceRecognitionNet.loadFromUri(FACE_MODELS50),
      ]);
      await Promise.race([load, sleep50(40000).then(() => { throw new Error('model-timeout'); })]);
      return fa;
    })();
    // 失败后允许下次重试（不缓存失败态）
    enginePromise50.catch(() => { enginePromise50 = null; });
    return enginePromise50;
  }

  /* ---------------- 本机加密模板 ---------------- */
  const B64 = {
    enc(bytes) { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); },
    dec(str) { const s = atob(str); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; },
  };
  function tplKey50() { return 'xc_face3_tpl_' + (typeof me !== 'undefined' && me && me.id ? me.id : '0'); }
  function legacyKey50() { return 'xc_face_tpl_' + (typeof me !== 'undefined' && me && me.id ? me.id : '0'); }
  function devKeyName50() { return 'xc_face3_devkey'; }
  function devKeyBytes50() {
    let b64 = null;
    try { b64 = localStorage.getItem(devKeyName50()); } catch {}
    if (!b64) {
      const raw = new Uint8Array(32);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(raw);
      else for (let i = 0; i < 32; i++) raw[i] = Math.floor(Math.random() * 256);
      b64 = B64.enc(raw);
      try { localStorage.setItem(devKeyName50(), b64); } catch {}
    }
    return B64.dec(b64);
  }
  function validTpl50(o) {
    return !!(o && o.v === 3 && Array.isArray(o.descriptors) && o.descriptors.length >= 1 &&
      o.descriptors.every(d => Array.isArray(d) && d.length === 128 && d.every(n => typeof n === 'number' && isFinite(n))));
  }
  async function sealTemplate50(obj) {
    const plain = new TextEncoder().encode(JSON.stringify(obj));
    const keyBytes = devKeyBytes50();
    if (window.crypto && crypto.subtle) {
      try {
        const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
        const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
        return 'gcm:' + B64.enc(out);
      } catch {}
    }
    // 无 WebCrypto（非安全上下文）时退化为设备密钥 XOR 混淆存储（强度弱于 AES-GCM，代码口径如实）
    const x = new Uint8Array(plain.length);
    for (let i = 0; i < plain.length; i++) x[i] = plain[i] ^ keyBytes[i % keyBytes.length];
    return 'xor:' + B64.enc(x);
  }
  async function openTemplate50() {
    try { localStorage.removeItem(legacyKey50()); } catch {} // (24) 灰度模板一律作废删除，不迁移不冒充
    let raw = null;
    try { raw = localStorage.getItem(tplKey50()); } catch {}
    if (!raw) return null;
    const keyBytes = devKeyBytes50();
    try {
      if (raw.startsWith('gcm:')) {
        if (!(window.crypto && crypto.subtle)) return null;
        const buf = B64.dec(raw.slice(4));
        const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
        const obj = JSON.parse(new TextDecoder().decode(pt));
        return validTpl50(obj) ? obj : null;
      }
      if (raw.startsWith('xor:')) {
        const buf = B64.dec(raw.slice(4));
        const pt = new Uint8Array(buf.length);
        for (let i = 0; i < buf.length; i++) pt[i] = buf[i] ^ keyBytes[i % keyBytes.length];
        const obj = JSON.parse(new TextDecoder().decode(pt));
        return validTpl50(obj) ? obj : null;
      }
    } catch { return null; }
    return null;
  }
  function deleteTemplate50() {
    try {
      localStorage.removeItem(tplKey50());
      localStorage.removeItem(devKeyName50()); // 同时轮换设备密钥，旧密文即使被找回也解不开
      localStorage.removeItem(legacyKey50());
    } catch {}
  }

  /* ---------------- 检测与度量 ---------------- */
  async function detect50(fa, video) {
    try {
      const d = await fa.detectSingleFace(video, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 }))
        .withFaceLandmarks(false).withFaceDescriptor();
      return d || null;
    } catch { return null; }
  }
  function euclid50(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
  function metrics50(det) {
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
    return { ear, mar, yaw, pitch, faceW: box.width };
  }

  /* ---------------- 主流程 ---------------- */
  async function runFaceFlow50(video, mode, tpl, cb) {
    const fa = window.faceapi;
    const state = { stopped: false };
    cb.setState(state);
    const t0 = Date.now();
    const over = () => Date.now() - t0 > 60000;

    /* 阶段 1：入框稳定 400ms */
    cb.onStep('寻找人脸'); cb.onMsg('请将面部对准取景框，保持不动');
    let stableSince = 0, base = null;
    while (!state.stopped) {
      if (over()) return cb.onFail('检测超时，请重试或改用密码支付');
      const det = await detect50(fa, video);
      if (state.stopped) return;
      const now = performance.now();
      if (det && det.detection.box.width >= (video.videoWidth || 0) * 0.16) {
        if (!stableSince) stableSince = now;
        base = metrics50(det);
        if (now - stableSince >= 400) break;
      } else stableSince = 0;
      cb.onRing(stableSince > 0);
      await sleep50(40);
    }
    if (state.stopped) return;

    /* 阶段 2：随机活体动作挑战（关键点判定） */
    const challenges = ['blink', 'turn', 'nod', 'mouth'];
    const ch = challenges[Math.floor(Math.random() * challenges.length)];
    const CH_LABEL = { blink: '请眨一下眼', turn: '请缓慢向左或向右转头', nod: '请轻轻点一下头', mouth: '请张一下嘴' };
    cb.onStep('活体挑战'); cb.onMsg(CH_LABEL[ch]);
    const liveBase = base, liveT0 = Date.now();
    let blinkClosed = false, liveOk = false;
    while (!state.stopped) {
      if (Date.now() - liveT0 > 12000 || over()) return cb.onFail('活体挑战未完成（动作不明显或光线不足），请重试');
      const det = await detect50(fa, video);
      if (state.stopped) return;
      if (!det) { await sleep50(40); continue; }
      const m = metrics50(det);
      if (ch === 'blink') {
        if (m.ear < liveBase.ear * 0.62) blinkClosed = true;
        if (blinkClosed && m.ear > liveBase.ear * 0.85) liveOk = true;
      } else if (ch === 'turn') { if (Math.abs(m.yaw - liveBase.yaw) >= 0.09) liveOk = true; }
      else if (ch === 'nod') { if (Math.abs(m.pitch - liveBase.pitch) >= 0.06) liveOk = true; }
      else if (ch === 'mouth') { if (m.mar >= Math.max(0.34, liveBase.mar * 2.1)) liveOk = true; }
      if (liveOk) break;
      await sleep50(40);
    }
    if (state.stopped) return;

    /* 阶段 3a：录入——正脸 + 两侧侧脸，每角度 3 帧描述子取平均 */
    if (mode === 'enroll') {
      cb.onStep('录入人脸');
      async function captureAngle(label, testFn) {
        cb.onMsg(label);
        const samples = [];
        let lastAt = 0;
        const aT0 = Date.now();
        while (!state.stopped) {
          if (Date.now() - aT0 > 25000 || over()) { cb.onFail('录入超时，请重试'); return null; }
          const det = await detect50(fa, video);
          if (state.stopped) return null;
          if (det) {
            const m = metrics50(det);
            const now = performance.now();
            if (testFn(m) && now - lastAt >= 150) { samples.push(Array.from(det.descriptor)); lastAt = now; if (samples.length >= 3) break; }
          }
          await sleep50(40);
        }
        if (state.stopped || samples.length < 3) return null;
        return samples[0].map((_, i) => samples.reduce((s, v) => s + v[i], 0) / samples.length);
      }
      const front = await captureAngle('请正对镜头，保持不动', m => Math.abs(m.yaw - 0.5) <= 0.06);
      if (!front || state.stopped) return;
      let sideSign = 0;
      const side1 = await captureAngle('请微微向一侧转头', m => { const d = m.yaw - 0.5; if (Math.abs(d) >= 0.085) { sideSign = Math.sign(d); return true; } return false; });
      if (!side1 || state.stopped) return;
      const side2 = await captureAngle('请向另一侧微微转头', m => Math.sign(m.yaw - 0.5) === -sideSign && Math.abs(m.yaw - 0.5) >= 0.085);
      if (!side2 || state.stopped) return;
      try { localStorage.setItem(tplKey50(), await sealTemplate50({ v: 3, at: Date.now(), descriptors: [front, side1, side2] })); }
      catch { return cb.onFail('本机模板保存失败（浏览器存储不可用），请改用密码支付'); }
      cb.onEnrolled();
      return;
    }

    /* 阶段 3b：支付校验——采样描述子与模板集合取最小距离 */
    cb.onStep('本人校验'); cb.onMsg('活体通过，正在校验本人…');
    const vT0 = Date.now();
    let best = Infinity;
    while (!state.stopped) {
      if (Date.now() - vT0 > 5000 || over()) break;
      const det = await detect50(fa, video);
      if (state.stopped) return;
      if (!det) { await sleep50(40); continue; }
      const desc = Array.from(det.descriptor);
      for (const t of tpl.descriptors) best = Math.min(best, euclid50(desc, t));
      if (best <= FACE_THRESHOLD50) { cb.onPass(best); return; }
      await sleep50(40);
    }
    if (!state.stopped) cb.onFail('人脸与本机模板不匹配，请改用密码支付或重新录入');
  }

  /* ---------------- 面板（覆盖 47/48 版） ---------------- */
  window.openFacePayPanel47 = function (onProof, onCancel, mode) {
    ['f47FaceMask', 'f48FaceMask', 'f50FaceMask'].forEach(id => { const e = $50(id); if (e) e.remove(); });
    const isEnroll = mode === 'enroll';
    const mask = document.createElement('div');
    mask.className = 'f47-mask'; mask.id = 'f50FaceMask'; mask.style.zIndex = 190000;
    mask.innerHTML = `<div class="f47-sheet">
      <div class="f47-title">${isEnroll ? '开通扫脸支付' : '扫脸支付'}</div>
      <div class="f47-sub" id="f50FaceStep">准备中…</div>
      <div class="f47-ring" id="f50Ring"><video id="f50Video" playsinline muted></video></div>
      <div class="f47-sub" id="f50FaceMsg">请稍候…</div>
      <button class="f47-btn ghost" id="f50FaceCancel">改用密码支付</button>
      <div class="f47-note">${FACE_NOTE50}</div></div>`;
    document.body.appendChild(mask);
    let stream = null, flowState = null, closed = false;
    const msg = t => { const el = $50('f50FaceMsg'); if (el) el.textContent = t; };
    const step = t => { const el = $50('f50FaceStep'); if (el) el.textContent = t; };
    const cleanup = () => { if (flowState) flowState.stopped = true; if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } };
    const close = () => { closed = true; cleanup(); mask.remove(); document.removeEventListener('visibilitychange', onVis); };
    const onVis = () => { if (document.hidden && !closed) { close(); onCancel && onCancel(); } };
    document.addEventListener('visibilitychange', onVis);
    $50('f50FaceCancel').onclick = () => { close(); onCancel && onCancel(); };
    mask.addEventListener('click', e => { if (e.target === mask) { close(); onCancel && onCancel(); } });
    (async () => {
      let tpl = null;
      if (!isEnroll) {
        tpl = await openTemplate50();
        if (closed) return;
        if (!tpl) { step('需要先录入人脸'); msg('本机没有人脸模板（引擎升级后需重新录入，或模板已被删除），请改用密码支付'); return; }
      }
      step('加载人脸引擎'); msg('正在加载本机人脸识别引擎，首次加载较慢，请稍候…');
      try { await loadEngine50(); }
      catch { if (!closed) { step('引擎不可用'); msg('人脸引擎加载失败，请用密码支付'); } return; }
      if (closed) return;
      step('打开摄像头'); msg('正在打开摄像头…');
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no-cam');
        try { stream = (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: false, width: 480, height: 480 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 480 }, advanced: [{ zoom: 1 }] }, audio: false })); }
        catch (e1) { await sleep50(600); stream = (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: false, width: 640, height: 480 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 }, advanced: [{ zoom: 1 }] }, audio: false })); }
        const v = $50('f50Video'); if (!v) { cleanup(); return; }
        v.srcObject = stream; await v.play().catch(() => {});
      } catch { if (!closed) msg('无法使用摄像头（未授权或设备不支持），请改用密码支付'); return; }
      if (closed) { cleanup(); return; }
      runFaceFlow50($50('f50Video'), isEnroll ? 'enroll' : 'pay', tpl, {
        onMsg: msg, onStep: step,
        onRing: ok => { const r = $50('f50Ring'); if (r) r.classList.toggle('ok', ok); },
        setState: s => { flowState = s; },
        onEnrolled: () => { close(); onProof && onProof('enroll-ok'); },
        onPass: async () => {
          try {
            const r = await api50('/api/f46/facepay/authorize', { method: 'POST', body: {} });
            close(); onProof && onProof(r.proof);
          } catch (e) { msg(e.message || '核验失败'); setTimeout(() => { close(); onCancel && onCancel(); }, 900); }
        },
        onFail: why => { if (closed) return; msg(why); setTimeout(() => { close(); onCancel && onCancel(); }, 1500); },
      });
    })();
  };

  /* ---------------- 扫脸设置页（覆盖 47 版） ---------------- */
  function openSheet50(id, title, bodyHtml) {
    let m = $50(id); if (m) m.remove();
    m = document.createElement('div');
    m.className = 'f47-mask'; m.id = id; m.style.alignItems = 'stretch'; m.style.zIndex = 189000;
    m.innerHTML = `<div class="f47-sheet" style="max-width:640px;border-radius:0;max-height:100vh;height:100%">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="f47-btn ghost" style="width:auto;margin:0;padding:8px 14px" data-xcarg1="${esc(id)}" onclick="document.getElementById(this.dataset.xcarg1).remove()">‹ 返回</button>
        <div class="f47-title" style="flex:1">${title}</div><span style="width:64px"></span>
      </div><div id="${id}Body">${bodyHtml}</div></div>`;
    document.body.appendChild(m);
    return m;
  }
  window.openFacePaySettings47 = async function () {
    openSheet50('f50FaceSet', '扫脸支付', '<div class="f47-sub" style="margin-top:16px">加载中…</div>');
    const enabled = typeof window.refreshFaceState47 === 'function' ? await window.refreshFaceState47() : false;
    const tpl = await openTemplate50();
    const body = $50('f50FaceSetBody');
    if (!body) return;
    const hasTpl = !!tpl;
    body.innerHTML = `
      <div class="f47-row"><div style="flex:1"><div style="font-size:15px;font-weight:600">扫脸支付</div><div class="f47-kv">支付时可用本机人脸识别代替输入支付密码</div></div>
      <b style="color:${enabled ? '#26b46e' : '#9aa0a8'}">${enabled ? '已开通' : '未开通'}</b></div>
      <div class="f47-row"><div style="flex:1">本机人脸模板</div><b>${hasTpl ? '已录入（加密保存在本机）' : '未录入'}</b></div>
      ${enabled && !hasTpl ? '<div class="f50-warn">扫脸引擎已升级：旧模板已作废，本机暂无可用人脸模板，扫脸支付当前不可用，请重新录入人脸。</div>' : ''}
      ${!enabled ? '<button class="f47-btn" id="f50FaceOn">开通扫脸支付</button>' : ''}
      ${enabled && !hasTpl ? '<button class="f47-btn" id="f50FaceEnroll">录入人脸</button>' : ''}
      ${enabled && hasTpl ? '<button class="f47-btn" id="f50FaceEnroll">重新录入人脸</button>' : ''}
      ${hasTpl ? '<button class="f47-btn ghost" id="f50FaceDelTpl">删除本机人脸模板</button>' : ''}
      ${enabled ? '<button class="f47-btn ghost" id="f50FaceOff">关闭扫脸支付</button>' : ''}
      <div class="f47-note">${FACE_NOTE50}<br>录入需先验证支付密码，再在本机摄像头前完成正脸与两侧侧脸采集（共 3 个角度）；模板经 AES-GCM 加密只存本机，删除后扫脸自动停用、需重新开通。</div>`;
    const enrollFlow = async () => {
      const pw = await pinPadAsk({ title: '验证支付密码', sub: '录入人脸前先验证支付密码' });
      if (!pw) return;
      if (!enabled) {
        try { await api50('/api/f46/facepay/enable', { method: 'POST', body: { payPassword: pw } }); }
        catch (e) { toast(e.message || '验证失败'); return; }
      } else {
        // 已开通状态下重新录入同样先验支付密码（走 enable 接口做密码校验，标记保持开通）
        try { await api50('/api/f46/facepay/enable', { method: 'POST', body: { payPassword: pw } }); }
        catch (e) { toast(e.message || '验证失败'); return; }
      }
      const sheet = $50('f50FaceSet'); if (sheet) sheet.remove();
      window.openFacePayPanel47(() => {
        window.__facePayEnabled47 = true;
        toast('扫脸支付已开通');
        window.openFacePaySettings47();
      }, async () => {
        if (!enabled) {
          try { await api50('/api/f46/facepay/disable', { method: 'POST', body: {} }); } catch {}
          window.__facePayEnabled47 = false;
          toast('已取消录入，扫脸支付未开通');
        } else { toast('已取消录入，原模板保持不变'); }
      }, 'enroll');
    };
    const on = $50('f50FaceOn'); if (on) on.onclick = enrollFlow;
    const en = $50('f50FaceEnroll'); if (en) en.onclick = enrollFlow;
    const del = $50('f50FaceDelTpl');
    if (del) del.onclick = async () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = '再点一次确认删除（删除后扫脸停用）'; return; }
      deleteTemplate50();
      try { await api50('/api/f46/facepay/disable', { method: 'POST', body: {} }); } catch {}
      window.__facePayEnabled47 = false;
      toast('本机人脸模板已删除，扫脸支付已停用');
      window.openFacePaySettings47();
    };
    const off = $50('f50FaceOff');
    if (off) off.onclick = async () => {
      if (off.dataset.armed !== '1') { off.dataset.armed = '1'; off.textContent = '再点一次确认关闭'; return; }
      await api50('/api/f46/facepay/disable', { method: 'POST', body: {} });
      window.__facePayEnabled47 = false;
      toast('扫脸支付已关闭');
      window.openFacePaySettings47();
    };
  };
})();
