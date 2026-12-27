/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* features52 — (28) 服务端人脸平台前端
 * 口径：特征提取/活体判定/1:1 与 1:N 比对全部在服务端完成（同机独立进程 face-svc，主服务签名调用）；
 * 本文件只负责：用户明确点选后才打开摄像头采帧 → 把帧交给服务端 → 展示服务端结论。
 * 红线：支付盘打开不预热摄像头（预热已在 features48 移除）；getUserMedia 只出现在用户点选扫脸的调用链里。
 * 本文件覆写 window.openFacePayPanel47（旧本机比对流程由 features48/50 提供，自本轮起运行时以本文件为准）。 */
(() => {
  'use strict';
  const $52 = id => document.getElementById(id);
  const esc52 = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait52 = ms => new Promise(r => setTimeout(r, ms));
  const ACTION_TXT = { blink: '请眨一下眼', turn: '请轻轻转一下头', nod: '请轻轻点一下头', mouth: '请张一下嘴' };
  const NOTE52 = '人脸特征在服务端独立进程内提取，模板以 AES-256-GCM 加密存储于云端。日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。活体为动作挑战式（2D），强度低于持牌机构人脸核验，支付密码仍是最终凭证。';

  const st = document.createElement('style');
  st.textContent = `
  .f52-mask{position:fixed;inset:0;background:rgba(15,18,26,.55);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);z-index:190000;display:flex;align-items:flex-end;justify-content:center}
  .f52-sheet{background:rgba(250,251,253,.94);width:100%;max-width:560px;border-radius:24px 24px 0 0;padding:20px 20px calc(18px + env(safe-area-inset-bottom));text-align:center;animation:f52up .26s cubic-bezier(.2,.9,.3,1.1)}
  @keyframes f52up{from{transform:translateY(30px);opacity:.4}to{transform:none;opacity:1}}
  .f52-title{font-size:17px;font-weight:700;color:#1d1d1f}
  .f52-ring{width:min(72vw,248px);aspect-ratio:1;border-radius:50%;overflow:hidden;margin:16px auto 10px;border:3px solid rgba(0,113,227,.35);background:linear-gradient(160deg,#fff7f9,#eef6f8);position:relative}
  .f52-ring video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1);opacity:0;transition:opacity .25s ease}
  .f52-ring.live video{opacity:1}
  .f52-wait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:#8a7f86;font-size:13px;transition:opacity .25s ease;pointer-events:none}
  .f52-ring.live .f52-wait{opacity:0}
  .f52-status{font-size:15px;font-weight:600;color:#0071e3;min-height:22px}
  .f52-sub{font-size:13px;color:#6e6e73;margin-top:6px;min-height:18px}
  .f52-btn{display:block;width:100%;margin-top:14px;padding:13px 0;border:none;border-radius:14px;background:#0071e3;color:#fff;font-size:15.5px;font-weight:600;cursor:pointer}
  .f52-btn.ghost{background:rgba(120,130,150,.12);color:#1d1d1f}
  .f52-note{font-size:11.5px;color:#9aa0a8;line-height:1.55;margin-top:12px;text-align:left}
  .f52-page{position:fixed;inset:0;background:#f4f5f7;z-index:149000;/* (v1.23.2) 必须低于确认框150100/弹窗150000/PIN195000，旧值189000把删除确认与登录密码弹窗整页盖住，点删除看似无反应 */overflow-y:auto;padding:calc(12px + env(safe-area-inset-top)) 14px calc(30px + env(safe-area-inset-bottom))}
  .f52-card{background:#fff;border:1px solid rgba(0,0,0,.05);border-radius:16px;padding:16px;margin-bottom:12px;box-shadow:0 1px 4px rgba(20,30,60,.05)}
  .f52-row{display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid rgba(0,0,0,.05)}
  .f52-row:last-child{border-bottom:none}
  .f52-row .t{flex:1;font-size:15px;color:#1d1d1f}.f52-row .d{font-size:12px;color:#9aa0a8;margin-top:2px}
  .f52-sw{position:relative;width:50px;height:30px;flex:none;cursor:pointer}
  .f52-sw input{opacity:0;width:0;height:0;position:absolute}
  .f52-sw i{position:absolute;inset:0;background:#d9dce2;border-radius:999px;transition:.2s}
  .f52-sw i:before{content:'';position:absolute;left:2px;top:2px;width:26px;height:26px;background:#fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.25);transition:.2s}
  .f52-sw input:checked + i{background:#34c759}.f52-sw input:checked + i:before{transform:translateX(20px)}
  .f52-danger{color:#e60012!important}
  .f52-consent{text-align:left;font-size:13.5px;line-height:1.7;color:#3a3a3c;max-height:38vh;overflow-y:auto}
  .f52-check{display:flex;gap:9px;align-items:flex-start;margin-top:14px;font-size:13.5px;color:#1d1d1f;text-align:left;cursor:pointer}
  .f52-check input{width:19px;height:19px;margin-top:1px;accent-color:#0071e3}
  /* (31) 支付设置弹窗：屏幕垂直居中（不再底部弹层），大圆角玻璃，层级 1200 远高于底部 tab 栏（.wx-tabs z-index 60）与普通 modal（80） */
  .ps-mask31{position:fixed;inset:0;z-index:149500;/* (v1.23.2) 同理低于确认/弹窗层 */background:rgba(15,18,26,.45);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:20px;opacity:0;transition:opacity .18s ease}
  .ps-mask31.show{opacity:1}
  .ps-sheet31{position:relative;width:min(400px,92vw);background:var(--panel,#fff);color:var(--text,#1d1d1f);border:1px solid var(--border,rgba(0,0,0,.06));border-radius:22px;box-shadow:var(--sh-1,0 18px 50px rgba(20,30,60,.22));padding:26px 20px 18px;transform:scale(.95) translateY(8px);transition:transform .18s ease}
  .ps-mask31.show .ps-sheet31{transform:none}
  .ps-x31{position:absolute;top:10px;right:10px;width:34px;height:34px;border:none;border-radius:50%;background:rgba(120,130,150,.12);color:var(--muted,#6e6e73);font-size:14px;cursor:pointer}
  .ps-x31:active{transform:scale(.92)}
  .ps-title31{text-align:center;font-size:17.5px;font-weight:800;margin-bottom:20px}
  .ps-row31{display:flex;align-items:center;gap:10px;width:100%;padding:16px 14px;border:1px solid var(--border,rgba(0,0,0,.06));border-radius:18px;background:var(--panel2,#f5f6f8);color:var(--text,#1d1d1f);font-size:15.5px;cursor:pointer;text-align:left;transition:transform .12s}
  .ps-row31:active{transform:scale(.97)}
  .ps-row31 + .ps-row31{margin-top:14px}
  .ps-row-sub31{margin-left:auto;color:var(--muted,#6e6e73);font-size:13px}
  .ps-face31{border-color:rgba(0,113,227,.45);background:rgba(0,113,227,.07);box-shadow:0 4px 18px rgba(0,113,227,.13)}
  .ps-face-tx31{font-weight:800;color:#0071e3}
  .ps-face-ic31{display:inline-flex;color:#0071e3}
  .ps-cancel31{display:block;margin:20px auto 2px;border:none;background:none;color:var(--muted,#6e6e73);font-size:15px;padding:8px 26px;cursor:pointer}
  .ps-cancel31:active{transform:scale(.95)}`;
  document.head.appendChild(st);

  async function rawPost52(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(window.token ? { Authorization: 'Bearer ' + window.token } : {}), ...(typeof token !== 'undefined' && token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.msg || '请求失败'); e.code = d.code; e.status = r.status; throw e; }
    return d;
  }
  async function faceStatus52() { try { return await api('/api/face/status'); } catch { return null; } }
  async function refreshFace52() { const s = await faceStatus52(); if (s) window.__facePayEnabled47 = !!(s.has_template && s.enable_pay); return s; }
  window.refreshFace52 = refreshFace52;

  /* ---------- 采集浮层：唯一的 getUserMedia 调用点，只由用户点选扫脸的动作链进入 ---------- */
  function openCapture52(title) {
    const old = $52('f52CapMask'); if (old) old.remove();
    const mask = document.createElement('div');
    mask.className = 'f52-mask'; mask.id = 'f52CapMask';
    mask.innerHTML = `<div class="f52-sheet">
      <div class="f52-title">${esc52(title || '人脸核验')}</div>
      <div class="f52-ring"><video id="f52Video" playsinline muted></video><div class="f52-wait"><span data-mascot-slot="wave" data-mascot-size="96"></span><span>摄像头准备中…</span></div></div>
      <div class="f52-status" id="f52CapStatus">正在打开摄像头…</div>
      <div class="f52-sub" id="f52CapSub">请将面部对准取景框，保持光线充足</div>
      <button class="f52-btn ghost" id="f52CapCancel" type="button">取消</button>
      <div class="f52-note">${NOTE52}</div></div>`;
    document.body.appendChild(mask);
    const ctl = { cancelled: false, stream: null };
    ctl.setStatus = t => { const el = $52('f52CapStatus'); if (el) el.textContent = t; };
    ctl.setSub = t => { const el = $52('f52CapSub'); if (el) el.textContent = t; };
    ctl.close = () => {
      if (ctl.stream) { try { ctl.stream.getTracks().forEach(t => t.stop()); } catch {} ctl.stream = null; }
      const m = $52('f52CapMask'); if (m) m.remove();
    };
    $52('f52CapCancel').onclick = () => { ctl.cancelled = true; ctl.close(); };
    ctl.start = async () => {
      /* (1.10.1) 与 features53 同口径：低约束兜底+8 秒超时+人话错误；
         空 video 先隐藏，安卓 WebView 不再显示默认播放三角占位。 */
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('这台设备没有可用的摄像头，可改用密码验证');
      const tries = [
        { video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] }, audio: false },
        { video: { facingMode: { ideal: 'user' }, width: { ideal: 480 }, height: { ideal: 640 }, advanced: [{ zoom: 1 }] }, audio: false },
        { video: { facingMode: { ideal: 'user' }, width: { ideal: 320 }, height: { ideal: 480 }, advanced: [{ zoom: 1 }] }, audio: false },
        { video: true, audio: false },
      ];
      let lastErr = null;
      for (const c of tries) {
        try {
          ctl.stream = await Promise.race([
            navigator.mediaDevices.getUserMedia(c),
            wait52(8000).then(() => { const e = new Error('摄像头打开超时，请重试'); e.name = 'CamTimeout'; throw e; }),
          ]);
          break;
        } catch (e) {
          lastErr = e;
          if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw new Error('摄像头权限还没打开，请在系统设置里允许小聊使用摄像头后重试');
          if (e && (e.name === 'NotReadableError' || e.name === 'AbortError')) throw new Error('摄像头正被别的 App 占用，关掉相机/视频通话后再试');
          if (e && e.name === 'CamTimeout') throw e;
        }
      }
      if (window.xcCam) await window.xcCam.resetZoom(ctl.stream); /* (v1.16.1) 人脸默认 1 倍，防逻辑多摄默认倍率裁切 */
      if (!ctl.stream) throw new Error('没找到可用的前置摄像头，可改用密码验证');
      const v = $52('f52Video'); if (!v) throw new Error('采集界面异常');
      v.srcObject = ctl.stream;
      await Promise.race([new Promise(res => { v.addEventListener('playing', res, { once: true }); v.play().then(res).catch(res); if (v.readyState >= 2) res(); }), wait52(3000)]);
      const ring = v.parentElement; if (ring) ring.classList.add('live');
      return v;
    };
    ctl.snap = v => {
      /* (38·M) 降采样：最长边 ≤480px 保比例（与 f53 snap53 同口径） */
      /* (1.12.4) 与 features53 同口径中心方裁 560：录入/验证同一管线，人脸像素占比更高 */
      const vw = v.videoWidth || 480, vh = v.videoHeight || 640;
      const side = Math.min(vw, vh), sx = (vw - side) / 2, sy = (vh - side) / 2;
      const out = Math.min(560, side);
      const c = document.createElement('canvas');
      c.width = out; c.height = out;
      c.getContext('2d').drawImage(v, sx, sy, side, side, 0, 0, out, out);
      return c.toDataURL('image/jpeg', 0.88); // (1.11.4) JPEG 0.82→0.88 减少压缩伪影污染特征
    };
    return ctl;
  }

  /* 活体挑战采帧：基线帧 → 动作提示 → 中段帧 → 末帧（判定全在服务端） */
  async function captureChallenge52({ purpose, account, publicMode, title }) {
    /* (39·速度) 挑战请求与开摄像头并发（旧版串行：先等挑战回来才开摄像头）；
       采帧间隔 1150→900ms、稳定等待 650→450ms：整条采集约 3.1s → 约 2.3s。
       活体判定仍在服务端按同一组度量阈值判定，缩短的只是无效等待。 */
    const chP = publicMode ? rawPost52('/api/face/challenge/public', { purpose, account })
                           : api('/api/face/challenge', { method: 'POST', body: { purpose } });
    const ctl = openCapture52(title || '人脸核验');
    try {
      const [ch, v] = await Promise.all([chP, ctl.start()]);
      ctl.setStatus('请正视镜头');
      await wait52(350); if (ctl.cancelled) return null;
      const f0 = ctl.snap(v);
      /* (39) 光线即时提示：首帧抽样平均亮度过低时立刻提醒，不等服务端判 TOO_DARK 白跑一趟 */
      try {
        const c = document.createElement('canvas'); c.width = 32; c.height = 32;
        const cx = c.getContext('2d'); cx.drawImage(v, 0, 0, 32, 32);
        const px = cx.getImageData(0, 0, 32, 32).data; let lum = 0;
        for (let i = 0; i < px.length; i += 16) lum += (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114);
        if (lum / (px.length / 16) < 45) ctl.setSub('光线偏暗：请面向光源或到明亮处，识别会更快更准');
      } catch {}
      ctl.setStatus(ACTION_TXT[ch.action] || '请按提示做动作');
      /* (1.11.3) 3 帧→5 帧、窗口拉长：动作峰值更容易采到；判定等待文案实时更新 */
      const frames = [f0];
      for (let i = 0; i < 5; i++) { // (1.12.4) 6 帧探针多帧投票
        await wait52(340); if (ctl.cancelled) return null;
        frames.push(ctl.snap(v));
        if (i === 1) ctl.setSub('动作做完保持正视镜头，马上就好');
      }
      ctl.setStatus('正在核验…'); ctl.setSub('正在与云端模板比对');
      await wait52(60);
      ctl.close();
      return { challenge_id: ch.challenge_id, frames };
    } catch (e) { ctl.close(); throw e; }
  }

  /* 通用核验（已登录场景）：成功返回 {ticket}，失败/取消返回 null 并已 toast 明示原因 */
  window.faceVerify52 = async function (purpose) {
    const s = await faceStatus52();
    if (!s || !s.svc_available) { toast('人脸服务暂不可用，请改用其他验证方式'); return null; }
    if (!s.has_template) { toast('尚未录入人脸，请先到「人脸设置」录入'); return null; }
    for (let attempt = 0; attempt < 2; attempt++) { // (1.11.3) 质量/动作没看清自动重试一轮，不让用户手动重来
    let cap;
    try { cap = await captureChallenge52({ purpose }); } catch (e) { toast(e.message || '摄像头打开失败'); return null; }
    if (!cap) return null;
    try {
      /* (39) 核验请求网络抖动自动重试一次（挑战未消费前重试安全；服务端判失败不会走到这里） */
      let vr;
      try { vr = await api('/api/face/verify', { method: 'POST', body: { purpose, ...cap } }); }
      catch (e1) {
        if (!/failed to fetch|network|load failed/i.test(String(e1 && e1.message || ''))) throw e1;
        vr = await api('/api/face/verify', { method: 'POST', body: { purpose, ...cap } });
      }
      /* (37·D) 后台高危核验票据暂存（一次性、3 分钟过期）：后台管家确认时凭此票据放行 */
      if (purpose === 'admin' && vr && vr.ticket) { try { localStorage.setItem('xc_face_ticket37', JSON.stringify({ ticket: vr.ticket, exp: Date.now() + 170000 })); } catch {} }
      return vr;
    }
    catch (e) {
      const retryable = /动作没看清|未检测到人脸|光线过暗|采集帧不足|采集数据不完整/.test(String(e && e.message || ''));
      if (retryable && attempt === 0) { toast('没看清，再试一次：自然做动作即可'); continue; }
      toast(e.message || '核验失败'); return null;
    }
    }
    return null;
  };

  /* ---------- ③ 扫脸支付：覆写支付面板入口（PIN 盘选择器调用） ---------- */
  window.openFacePayPanel47 = function (onProof, onCancel) {
    (async () => {
      const s = await faceStatus52();
      if (!s) return onCancel && onCancel('人脸状态加载失败，请检查网络后重试');
      if (!s.svc_available) return onCancel && onCancel(s.svc_error === 'unreachable' ? '人脸服务不可达（face-svc 未运行），请改用密码支付' : '人脸模型未就绪' + (s.svc_error ? '：' + s.svc_error : '') + '，请改用密码支付');
      if (!s.has_template) return onCancel && onCancel('尚未录入人脸：请先到「人脸设置」录入后再用扫脸支付');
      if (!s.enable_pay) return onCancel && onCancel('扫脸支付开关未开启：请到「人脸设置」打开');
      let cap;
      try { cap = await captureChallenge52({ purpose: 'pay', title: '扫脸支付' }); }
      catch (e) { return onCancel && onCancel(e.message || '摄像头打开失败'); }
      if (!cap) return onCancel && onCancel('');
      let v;
      try { v = await api('/api/face/verify', { method: 'POST', body: { purpose: 'pay', ...cap } }); }
      catch (e) { return onCancel && onCancel(e.message || '核验失败'); }
      /* 人脸通过 ≠ 直接扣款：先弹订单确认，用户点「确认支付」才换凭证并回交业务扣款 */
      const ok = await new Promise(resolve => {
        const m = document.createElement('div');
        m.className = 'f52-mask'; m.style.zIndex = 190000;
        m.innerHTML = `<div class="f52-sheet"><div class="f52-title">人脸核验通过</div>
          <div class="f52-sub" style="margin-top:8px">确认后将按你正在进行的这笔订单扣款。</div>
          <button class="f52-btn" id="f52PayOk" type="button">确认支付</button>
          <button class="f52-btn ghost" id="f52PayNo" type="button">取消</button></div>`;
        document.body.appendChild(m);
        let decided52 = false; // 确认/取消只认第一次点击，防连点重复提交
        $52('f52PayOk').onclick = () => { if (decided52) return; decided52 = true; $52('f52PayOk').disabled = true; m.remove(); resolve(true); };
        $52('f52PayNo').onclick = () => { if (decided52) return; decided52 = true; m.remove(); resolve(false); };
      });
      if (!ok) return onCancel && onCancel('已取消支付');
      try {
        const a = await api('/api/f46/facepay/authorize', { method: 'POST', body: { face_ticket: v.ticket } });
        onProof(a.proof);
      } catch (e) { onCancel && onCancel(e.message || '凭证签发失败'); }
    })();
  };

  /* ---------- 授权弹窗（首次使用，手动勾选，不默认同意） ---------- */
  function consent52() {
    return new Promise(resolve => {
      const m = document.createElement('div');
      m.className = 'f52-mask'; m.style.zIndex = 190000;
      m.innerHTML = `<div class="f52-sheet"><div class="f52-title">人脸功能授权</div>
        <div class="f52-consent">
          <p>使用扫脸登录、扫脸支付等功能，需要采集你的人脸图像并提取特征用于身份核验：</p>
          <p>1. 日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。</p>
          <p>2. 人脸特征模板经 AES-256 加密后存储于服务器，仅用于你本人发起的核验；</p>
          <p>3. 特征提取与比对由本站服务器上的独立进程完成，不发送给任何第三方；</p>
          <p>4. 你可以随时在「人脸设置」中一键删除人脸照片、备份与特征模板，删除后全部人脸功能立即失效；</p>
          <p>5. 本站活体检测为动作挑战式，强度低于持牌机构人脸核验，支付密码仍是最终凭证。</p>
        </div>
        <label class="f52-check"><input type="checkbox" id="f52Agree">我已阅读并同意采集与使用我的人脸特征用于上述核验</label>
        <button class="f52-btn" id="f52ConsentOk" type="button" disabled style="opacity:.45">同意并继续</button>
        <button class="f52-btn ghost" id="f52ConsentNo" type="button">不同意</button></div>`;
      document.body.appendChild(m);
      $52('f52Agree').onchange = e => { const b = $52('f52ConsentOk'); b.disabled = !e.target.checked; b.style.opacity = e.target.checked ? '1' : '.45'; };
      $52('f52ConsentOk').onclick = () => { m.remove(); resolve(true); };
      $52('f52ConsentNo').onclick = () => { m.remove(); resolve(false); };
    });
  }

  /* ---------- 录入：授权 → 验支付密码 → 三角度采集 → 服务端建模 ---------- */
  async function enroll52(anchorEl) { // (v1.11·I) 状态/同意校验决定顺序保留，anchor 防页面退出后迟到弹窗
    const s = await faceStatus52();
    if (!s || !s.svc_available) return toast('人脸服务暂不可用，稍后再试');
    if (!s.consented) {
      const ok = await consent52(); if (!ok) return;
      await api('/api/face/consent', { method: 'POST', body: { agree: true } }).catch(e => toast(uiErrText38(e)));
    }
    let pw = await pinPadAsk({ title: '验证支付密码', sub: '录入人脸前先验证支付密码', anchor: anchorEl || null });
    if (!pw) return;
    if (String(pw).length !== 6) { toast('录入人脸需输入支付密码（不能用扫脸代替）'); pw = await pinPadAsk({ title: '输入支付密码', sub: '请输入 6 位支付密码' }); if (!pw || String(pw).length !== 6) return; }
    let ch;
    try { ch = await api('/api/face/challenge', { method: 'POST', body: { purpose: 'enroll' } }); } catch (e) { return toast(uiErrText38(e)); }
    const ctl = openCapture52('录入人脸');
    try {
      const v = await ctl.start();
      ctl.setStatus('第一步：正视镜头'); await wait52(650); if (ctl.cancelled) return;
      const a0f0 = ctl.snap(v);
      ctl.setStatus(ACTION_TXT[ch.action] || '请按提示做动作'); await wait52(1150); if (ctl.cancelled) return;
      const a0f1 = ctl.snap(v); await wait52(1150); if (ctl.cancelled) return;
      const a0f2 = ctl.snap(v);
      ctl.setStatus('第二步：缓慢向左转头'); await wait52(1300); if (ctl.cancelled) return;
      const a1 = ctl.snap(v);
      ctl.setStatus('第三步：缓慢向右转头'); await wait52(1600); if (ctl.cancelled) return;
      const a2 = ctl.snap(v);
      ctl.setStatus('正在建模…');
      const r = await api('/api/face/enroll', { method: 'POST', body: { challenge_id: ch.challenge_id, pay_password: pw, frames: [a0f0, a0f1, a0f2], angles: [a0f0, a1, a2] } });
      ctl.close();
      window.__facePayEnabled47 = !!r.enable_pay;
      toast('人脸录入成功');
      renderFaceSettings52();
    } catch (e) { ctl.close(); toast(e.message || '录入失败'); }
  }

  /* ---------- 人脸设置页 ---------- */
  function ensureFacePage52() {
    let pg = $52('pageFace52');
    if (pg) return pg;
    pg = document.createElement('div');
    pg.className = 'f52-page'; pg.id = 'pageFace52'; pg.style.display = 'none';
    pg.innerHTML = `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
      <button type="button" id="f52Back" style="border:none;background:#fff;width:40px;height:40px;border-radius:50%;font-size:18px;box-shadow:0 1px 4px rgba(20,30,60,.08)">‹</button>
      <div style="font-size:18px;font-weight:700">人脸设置</div></div><div id="f52Body"></div>`;
    document.body.appendChild(pg);
    $52('f52Back').onclick = () => { pg.style.display = 'none'; };
    return pg;
  }
  /* (38·N2) 敏感验证窗口（服务端票据，5 分钟、同设备同账号）：录入流程验过密后，
     开通人脸支付不再重复输支付密码；窗口外/换设备才重新验。与 features53 共用本地票据键。 */
  async function ensurePwWindow52() {
    let dev = '';
    try {
      dev = localStorage.getItem('xc_device_id') || '';
      if (!dev) { dev = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('xc_device_id', dev); }
      const tok = localStorage.getItem('xc_pw_window') || '';
      if (tok) {
        const st = await api('/api/face/pw-window/status?t=' + encodeURIComponent(tok) + '&d=' + encodeURIComponent(dev)).catch(() => null);
        if (st && st.valid) return true;
      }
    } catch {}
    const pw = await pinPadAsk({ title: '开启人脸支付', sub: '先验证一次支付密码（5 分钟内同流程不再重复验证）' });
    if (!pw) return false;
    const r = await api('/api/face/pw-window', { method: 'POST', body: { pay_password: pw, device_id: dev } }).catch(e => { toast(e.message || '验证失败'); return null; });
    if (!r || !r.window_token) return false;
    try { localStorage.setItem('xc_pw_window', r.window_token); } catch {}
    return true;
  }
  async function renderFaceSettings52() {
    const pg = ensureFacePage52(); pg.style.display = 'block';
    const body = $52('f52Body'); body.innerHTML = '<div class="f52-card">加载中…</div>';
    const s = await faceStatus52();
    if (!s) { body.innerHTML = '<div class="f52-card">加载失败，请检查网络后重试</div>'; return; }
    window.__facePayEnabled47 = !!(s.has_template && s.enable_pay);
    const sw = (key, on) => `<label class="f52-sw"><input type="checkbox" data-f52sw="${key}" ${on ? 'checked' : ''}><i></i></label>`;
    body.innerHTML = `
      ${s.template_key_mismatch ? `<div class="f52-card" style="color:#e60012">人脸模板加密密钥已变更，旧模板无法解密，扫脸暂时不可用。点下方「删除人脸信息（照片 + 特征）」删净旧模板后，再点「录入人脸」重新录入即可恢复（删除不解密旧模板，密钥不匹配也能删）。</div>` : ''}
      ${!s.svc_available ? `<div class="f52-card" style="color:#e60012">${s.svc_error === 'unreachable' ? '人脸服务不可达（face-svc 进程未运行或已崩溃），已回落到密码验证；站长可在后台「人脸管控中心 → 服务自检」看原因码。' : '人脸模型未就绪' + (s.svc_error ? '：' + s.svc_error : '') + '，已回落到密码验证，其余功能不受影响。'}</div>` : ''}
      <div class="f52-card">
        <div style="font-size:15.5px;font-weight:700">我的脸</div>
        <div style="font-size:13px;color:#6e6e73;margin-top:4px">${s.has_template ? '最近录入 · ' + new Date(s.created_at).toLocaleString('zh-CN') + ' · 模板加密存储于服务器' : '尚未录入。录入后可使用扫脸登录、扫脸支付与敏感操作核验。'}</div>
        <button class="f52-btn" id="f52EnrollBtn" type="button">${s.has_template ? '重新录入' : '录入人脸'}</button>
        ${s.has_template ? '<button class="f52-btn ghost" id="f52AdminVerifyBtn" type="button">为后台高危操作核验（生成一次性票据）</button>' : ''}
        <button class="f52-btn ghost f52-danger" id="f52DelBtn" type="button" style="border:1.5px solid #e60012;font-weight:700">删除人脸信息（照片 + 特征）</button>
        <div style="font-size:12px;color:#9aa0a8;margin-top:8px;text-align:left">删除后服务器上的四姿态照片、备份照片与人脸特征一并删净，不留副本；扫脸登录/扫脸支付立即失效，需重新录入才能再用。</div>
      </div>
      ${s.has_template ? `<div class="f52-card">
        <div class="f52-row"><div class="t">扫脸登录<div class="d">登录页可直接扫脸进入</div></div>${sw('enable_login', s.enable_login)}</div>
        <div class="f52-row"><div class="t">扫脸支付<div class="d">支付时可选用扫脸代替支付密码，核验通过即付款</div></div>${sw('enable_pay', s.enable_pay)}</div>
        <div class="f52-row"><div class="t">敏感操作人脸核验<div class="d">换绑/解绑邮箱、注销账号、查看定位历史与导出数据前核验</div></div>${sw('enable_guard', s.enable_guard)}</div>
      </div>
      <div class="f52-card">
        <div class="f52-row"><div class="t">转账人脸验证<div class="d">单笔转账达到门槛金额时，必须先刷脸（凭证绑定收款人与金额，改额/换人/重放无效），支付密码可作备用</div></div><label class="f52-sw"><input type="checkbox" id="f52TfFaceSw"><i></i></label></div>
        <div class="f52-row"><div class="t">触发门槛（元）<div class="d">达到此金额的转账触发人脸验证，默认 ¥200</div></div><span><input id="f52TfFaceAmt" type="number" min="1" step="1" style="width:90px;padding:6px 8px;border:1px solid #d8dce3;border-radius:8px"> <button class="f52-btn ghost" id="f52TfFaceSave" type="button" style="width:auto;padding:6px 14px;display:inline-block">保存</button></span></div>
      </div>` : ''}
      <div class="f52-card">
        <div class="f52-row"><div class="t">大额交易人脸验证<div class="d">开启时大额转账、买股票、高倍杠杆可能提示扫脸；关闭后直接输支付密码交易，不再弹人脸。站长后台关闭时全站都不弹。</div></div><label class="f52-sw"><input type="checkbox" id="f52TradeFaceSw"><i></i></label></div>
        <div id="f52TradeFaceNote" style="font-size:12px;color:#9aa0a8"></div>
      </div>
      <div class="f52-card"><div class="f52-note" style="margin:0">${NOTE52}<br>处理方式：同机隔离进程（非独立物理服务器），仅本机内网通信。</div></div>`;
    /* (39) 转账人脸验证设置（钱包域配置，服务端强制执行） */
    (async () => {
      const swEl = $52('f52TfFaceSw'), amtEl = $52('f52TfFaceAmt'), saveEl = $52('f52TfFaceSave');
      const tradeEl = $52('f52TradeFaceSw'), tradeNote = $52('f52TradeFaceNote');
      const cfg = await api('/api/wallet/face-settings').catch(() => null);
      if (cfg) {
        window.__tradeFaceOn1233 = cfg.trade_face_effective !== false;
        if (tradeEl) tradeEl.checked = cfg.trade_face_on !== false;
        if (tradeNote) tradeNote.textContent = cfg.admin_trade_face_on === false ? '站长已在后台关闭全站大额交易人脸，当前直接输支付密码即可。' : (cfg.trade_face_on === false ? '已关闭：大额交易直接输支付密码，不弹人脸。' : '已开启：大额交易可能提示扫脸，也可改用支付密码。');
        if (swEl) { swEl.checked = !!cfg.transfer_face_on; amtEl.value = Math.round((cfg.threshold_cents || 20000) / 100); }
      }
      if (tradeEl) tradeEl.onchange = async () => {
        const r = await api('/api/wallet/face-settings', { method: 'POST', body: { trade_face_on: tradeEl.checked } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { window.__tradeFaceOn1233 = r.trade_face_effective !== false; toast(tradeEl.checked ? '大额交易人脸验证已开启' : '已关闭，大额交易直接输支付密码'); if (tradeNote) tradeNote.textContent = tradeEl.checked ? '已开启：大额交易可能提示扫脸，也可改用支付密码。' : '已关闭：大额交易直接输支付密码，不弹人脸。'; }
        else tradeEl.checked = !tradeEl.checked;
      };
      if (!swEl) return;
      const save = async () => {
        const cents = Math.round(parseFloat(amtEl.value || '200') * 100);
        const r = await api('/api/wallet/face-settings', { method: 'POST', body: { transfer_face_on: swEl.checked, threshold_cents: cents } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) toast(swEl.checked ? '转账人脸验证已开启' : '已保存');
        else swEl.checked = !swEl.checked;
      };
      swEl.onchange = save;
      if (saveEl) saveEl.onclick = save;
    })();
    $52('f52EnrollBtn').onclick = () => enroll52($52('f52EnrollBtn'));
    const avb = $52('f52AdminVerifyBtn');
    if (avb) avb.onclick = async () => { const vr = await window.faceVerify52('admin'); if (vr && vr.ticket) toast('核验通过：一次性票据已生成，3 分钟内回后台管家确认高危操作即可放行'); };
    const del = $52('f52DelBtn');
    if (del) del.onclick = async () => {
      if (del.disabled) return;
      del.disabled = true; const delTxt = del.textContent; del.textContent = '正在打开删除确认…';
      try {
      const ok = await uiConfirm('删除人脸信息？四姿态照片、备份照片与人脸特征将一并删净，不留副本。删除后扫脸登录、扫脸支付立即失效，需要时可重新录入。', { title: '删除人脸信息', okText: '确认删除', danger: true });
      if (!ok) return;
      const st = await api('/api/v113/face/photos/status').catch(() => null);
      let body = {};
      if (st && st.has_pay_password) {
        const pw = await pinPadAsk({ title: '删除人脸信息', sub: '验证支付密码后删除，防他人拿机误删' });
        if (!pw) return;
        body = { pay_password: pw };
      } else {
        const pw = await new Promise(resolve => {
          openModal(`<h3>删除人脸信息</h3>
            <p style="color:var(--muted);font-size:13px">输入登录密码确认删除，防他人拿机误删。</p>
            <div class="field"><label>登录密码</label><input id="f52DelPw" type="password" autocomplete="current-password"></div>
            <div class="m-row"><button class="ghost" id="f52DelPwNo">取消</button><button class="primary" id="f52DelPwOk">确认删除</button></div>`);
          $52('f52DelPwNo').onclick = () => { closeModal(); resolve(null); };
          $52('f52DelPwOk').onclick = () => { const v = $52('f52DelPw').value; closeModal(); resolve(v || null); };
        });
        if (!pw) return;
        body = { password: pw };
      }
      del.textContent = '正在删除…';
      const r = await api('/api/v113/face/delete-all', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
      if (!r) return;
      window.__facePayEnabled47 = false;
      toast('人脸信息已删除（照片与特征均已删净），现在可重新录入');
      renderFaceSettings52();
      } catch (e) { toast((e && e.message) || '删除失败，请重试'); }
      finally { if (document.body.contains(del)) { del.disabled = false; if (del.textContent !== '正在删除…') del.textContent = delTxt; } }
    };
    body.querySelectorAll('[data-f52sw]').forEach(el => {
      el.onchange = async () => {
        /* (1.11.3) 开通人脸支付：已有模板 + 验支付密码即可开启，不再刷脸绑定确认。
           旧流程录入的用户绑定确认常失败被拦死、无自助恢复；支付时仍要活体核验+凭证绑定金额收款人，安全不降。 */
        if (el.dataset.f52sw === 'enable_pay' && el.checked) {
          el.checked = false; // 验密通过后才落到开启态，失败不假装已开通
          const okWin = await ensurePwWindow52();
          if (!okWin) { toast('未完成支付密码验证，人脸支付未开启'); return; }
          const r = await api('/api/face/settings', { method: 'POST', body: { enable_pay: true } }).catch(e => { toast(uiErrText38(e)); return null; });
          if (r) { el.checked = true; window.__facePayEnabled47 = true; toast('人脸支付已开通'); }
          return;
        }
        const body2 = {}; body2[el.dataset.f52sw] = el.checked;
        const r = await api('/api/face/settings', { method: 'POST', body: body2 }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { window.__facePayEnabled47 = !!(r.enable_pay && r.has_template); toast('已保存'); }
        else el.checked = !el.checked;
      };
    });
  }
  window.openFaceSettings52 = renderFaceSettings52;
  /* 设置页旧入口（features47 的「扫脸支付」）改走新平台设置页 */
  window.openFacePaySettings47 = renderFaceSettings52;

  /* ---------- ① 扫脸登录 / ⑩ 人脸解锁 / ② 人脸找回 ---------- */
  async function faceLoginFlow52(purpose, account) {
    account = String(account || '').trim();
    if (!account) { toast('请先填写账号'); const a = $52('authAccount'); if (a) a.focus(); return; }
    for (let attempt = 0; attempt < 2; attempt++) { // (1.11.3) 没看清自动重试一轮
    let cap;
    try { cap = await captureChallenge52({ purpose, account, publicMode: true, title: purpose === 'unlock' ? '人脸解锁' : '扫脸登录' }); }
    catch (e) { toast(e.message || '摄像头打开失败'); return; }
    if (!cap) return;
    try {
      const d = await rawPost52(purpose === 'unlock' ? '/api/face/unlock-login' : '/api/face/login', { account, ...cap });
      token = d.token; me = d.user;
      localStorage.setItem('xc_token', token);
      /* (39) 人脸登录与密码登录同规格：refresh 令牌一并落盘，走轮换/自动续期体系 */
      if (d.refreshToken) localStorage.setItem('xc_refresh', d.refreshToken); else localStorage.removeItem('xc_refresh');
      toast('扫脸登录成功');
      enterApp();
      return;
    } catch (e) {
      const retryable = /动作没看清|未检测到人脸|光线过暗|采集帧不足|采集数据不完整/.test(String(e && e.message || ''));
      if (retryable && attempt === 0) { toast('没看清，再试一次：自然做动作即可'); continue; }
      toast(e.message || '扫脸登录失败'); return;
    }
    }
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  async function recoverFlow52() {
    const account = ($52('authAccount') && $52('authAccount').value || '').trim();
    if (!account) { toast('请先填写要找回的账号'); const a = $52('authAccount'); if (a) a.focus(); return; }
    let cap;
    try { cap = await captureChallenge52({ purpose: 'recover', account, publicMode: true, title: '人脸找回' }); }
    catch (e) { toast(e.message || '摄像头打开失败'); return; }
    if (!cap) return;
    try {
      const d = await rawPost52('/api/face/recover', { account, ...cap });
      toast('身份确认成功，确认码已发送到绑定邮箱 ' + (d.email_masked || ''));
      openModal(`<h3>人脸找回 · 设置新密码</h3>
        <p style="color:var(--muted);font-size:13px">确认码已发送到绑定邮箱 ${esc52(d.email_masked || '')}（10 分钟内有效）。填写完整邮箱与确认码完成重置。</p>
        <div class="field"><label>绑定邮箱</label><input id="f52RcEmail" type="email" placeholder="完整邮箱地址"></div>
        <div class="field"><label>邮箱确认码</label><input id="f52RcCode" placeholder="6 位确认码"></div>
        <div class="field"><label>新密码</label><input id="f52RcPw" type="password" placeholder="至少 8 位，含字母和数字"></div>
        <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="f52RcGo">完成重置</button></div>`);
      $52('f52RcGo').onclick = async () => {
        try {
          await rawPost52('/api/account/email/reset', { email: $52('f52RcEmail').value.trim(), code: $52('f52RcCode').value.trim(), newPassword: $52('f52RcPw').value });
          closeModal(); toast('密码已重置，请用新密码登录');
        } catch (e) { toast(uiErrText38(e)); }
      };
    } catch (e) { toast(e.message || '人脸找回失败'); }
  }
  function injectAuth52() {
    const view = $52('authView'); if (!view) return;
    const links = view.querySelector('.auth-links48');
    if (links && !$52('lnkFaceLogin52')) {
      const a = document.createElement('a'); a.id = 'lnkFaceLogin52'; a.href = 'javascript:void 0'; a.textContent = '扫脸登录';
      const dot = document.createElement('span'); dot.className = 'auth-dot'; dot.textContent = '·';
      links.appendChild(dot); links.appendChild(a);
      a.onclick = () => faceLoginFlow52('login', ($52('authAccount') || {}).value);
      const b = document.createElement('a'); b.id = 'lnkFaceRecover52'; b.href = 'javascript:void 0'; b.textContent = '人脸找回';
      const dot2 = document.createElement('span'); dot2.className = 'auth-dot'; dot2.textContent = '·';
      links.appendChild(dot2); links.appendChild(b);
      b.onclick = recoverFlow52;
    }
  }

  /* ---------- ⑧ 趣味相似度小游戏（加号面板入口；临时比对，绝不写入模板） ---------- */
  async function gameSimilarity52() {
    const s = await faceStatus52();
    if (!s || !s.svc_available) return toast('人脸服务暂不可用');
    if (!s.game_on) return toast('该玩法已被管理员关闭');
    const ctl = openCapture52('人脸相似度');
    try {
      const v = await ctl.start();
      ctl.setStatus('第一位：请看镜头'); await wait52(1400); if (ctl.cancelled) return;
      const fa = ctl.snap(v);
      ctl.setStatus('第二位：换一个人看镜头'); ctl.setSub('两张照片处理完即销毁，不保存、不写入人脸模板');
      await wait52(2200); if (ctl.cancelled) return;
      const fb = ctl.snap(v);
      ctl.setStatus('正在比对…');
      const r = await api('/api/face/game/similarity', { method: 'POST', body: { frame_a: fa, frame_b: fb } });
      ctl.close();
      toast('相似度 ' + r.score + ' 分：' + r.comment);
    } catch (e) { ctl.close(); toast(e.message || '比对失败'); }
  }
  function injectPlusGame52() {
    const p = $52('attachPanel36'); if (!p || $52('apGame52')) return;
    const row = document.createElement('div');
    row.id = 'apGame52';
    row.innerHTML = '<button type="button" style="width:100%;margin:4px 10px 10px;width:calc(100% - 20px);padding:11px 0;border:1px solid rgba(0,0,0,.06);background:#fff;border-radius:14px;font-size:14px;font-weight:600;color:#0071e3">人脸相似度小游戏</button>';
    row.querySelector('button').onclick = () => gameSimilarity52();
    p.appendChild(row);
  }

  /* ---------- ⑥⑦ 守卫辅助：给带人脸门的接口自动补 ticket 重试 ---------- */
  window.faceGuardedCall52 = async function (fn) {
    try { return await fn(null); }
    catch (e) {
      if (e.code !== 'FACE_REQUIRED') throw e;
      const v = await window.faceVerify52(e.data && e.data.purpose === 'privacy' ? 'privacy' : 'guard');
      if (!v) throw new Error('人脸核验未完成');
      return fn(v.ticket);
    }
  };

  /* ---------- 钱包 → 支付设置：(31) 改为屏幕居中弹窗，人脸设置行加粗高亮突出 ---------- */
  const _openPaySettings = window.openPaySettings;
  if (typeof _openPaySettings === 'function') {
    window.openPaySettings = async function () {
      const pick = await new Promise(resolve => {
        const oldM = $52('psMask31'); if (oldM) oldM.remove();
        const mask = document.createElement('div');
        mask.className = 'ps-mask31'; mask.id = 'psMask31';
        mask.innerHTML = `<div class="ps-sheet31">
          <button type="button" class="ps-x31" id="psX31" aria-label="关闭">✕</button>
          <div class="ps-title31">支付设置</div>
          <button type="button" class="ps-row31" id="psPw52"><span>支付密码</span><span class="ps-row-sub31">修改 / 设置</span><i class="wp-arr">›</i></button>
          <button type="button" class="ps-row31 ps-face31" id="psFace52"><span class="ps-face-ic31">${window.ic20 ? window.ic20('scan', 21) : ''}</span><span class="ps-face-tx31">人脸设置（扫脸支付）</span><i class="wp-arr">›</i></button>
          <button type="button" class="ps-cancel31" id="psCancel31">取消</button>
        </div>`;
        document.body.appendChild(mask);
        requestAnimationFrame(() => mask.classList.add('show'));
        const done = v => { mask.classList.remove('show'); setTimeout(() => mask.remove(), 190); resolve(v); };
        $52('psPw52').onclick = () => done('pw');
        $52('psFace52').onclick = () => done('face');
        $52('psX31').onclick = () => done(null);
        $52('psCancel31').onclick = () => done(null);
        mask.addEventListener('click', e => { if (e.target === mask) done(null); });
      });
      if (pick === 'face') { renderFaceSettings52(); return true; }
      if (pick === 'pw') return _openPaySettings();
      return false;
    };
  }

  /* ---------- 设置页注入「人脸设置」入口 ---------- */
  function injectSettings52() {
    const page = $52('pageSettingsDetail');
    if (!page || $52('f52SetCell')) return;
    const sec = document.createElement('div');
    sec.className = 'set-section'; sec.id = 'f52SetCell'; sec.setAttribute('data-set-group', '');
    sec.innerHTML = `<div class="set-sec-title">人脸</div>
      <div class="wx-cell" onclick="openFaceSettings52()"><span class="wx-cell-label">人脸设置</span><span class="wx-arrow">›</span></div>`;
    page.appendChild(sec);
  }
  window.openFaceSettings52 = renderFaceSettings52;

  /* (v1.14.3) bundle 是懒加载的（perf120 空闲才载入），执行时 DOMContentLoaded
     早已触发——只挂 DOMContentLoaded 的 boot 永不执行，refreshFace52 从不跑，
     __facePayEnabled47 恒为 undefined，已录入用户也被支付盘误判「尚未开通」。
     改为 readyState 已就绪立即 boot，并回前台/登录态变化时复核状态。 */
  function boot52() { injectAuth52(); setTimeout(() => { injectSettings52(); refreshFace52(); }, 300); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot52);
  else boot52();
  setTimeout(() => { injectAuth52(); injectSettings52(); refreshFace52(); }, 2600);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshFace52(); });
  window.addEventListener('focus', () => refreshFace52());
  setInterval(injectPlusGame52, 1500);
})();
