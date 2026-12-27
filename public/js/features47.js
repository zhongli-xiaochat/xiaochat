/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (23) 模块9/11/12 用户端：SVIP 云端同步区 · 安全中心 · 安全管家 · 扫脸支付面板
   扫脸口径（与后端 features46 一致）：人脸只在本机浏览器做「入框存在检测」，不上传、不存储任何
   人脸图像/特征；服务端只保存「已开通」标记。检测通过后向后端换一次性凭证完成支付校验。 */
(function () {
  const $47 = id => document.getElementById(id);
  const esc47 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))); // (R1) 兜底也真转义
  const api47 = (u, o) => api(u, o);
  const FACE_NOTE = '本面板只做本机入框检测；正式扫脸核验在服务端完成。日常扫脸核验图像只在服务器内存中短暂处理、不保存；只有你主动使用「四姿态录入」并明确同意时，正面/抬头/左转/右转四张照片才会保存在服务器隔离目录及备份目录（高权限管理员可查看/下载/删除且记录审计，站长可关闭保存原图），你可随时在「人脸设置」删除照片、备份与特征。不替代持牌支付机构人脸支付。';

  const st = document.createElement('style');
  st.textContent = `
  .f47-mask{position:fixed;inset:0;background:rgba(15,18,25,.45);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);z-index:190000;display:flex;align-items:flex-end;justify-content:center}
  .f47-sheet{background:rgba(255,255,255,.92);width:100%;max-width:520px;max-height:88vh;overflow:auto;border-radius:24px 24px 0 0;padding:18px 18px calc(20px + env(safe-area-inset-bottom));animation:f47up .38s cubic-bezier(.32,1.2,.36,1)}
  @keyframes f47up{from{transform:translateY(46px);opacity:.4}to{transform:none;opacity:1}}
  .f47-title{font-size:17px;font-weight:700;text-align:center;margin:2px 0 4px}
  .f47-sub{font-size:12.5px;color:#8a8f98;text-align:center;line-height:1.55}
  .f47-ring{width:216px;height:216px;margin:16px auto;border-radius:50%;position:relative;overflow:hidden;background:#101318;box-shadow:0 0 0 3px rgba(0,113,227,.25),0 0 0 8px rgba(0,113,227,.08)}
  .f47-ring video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
  .f47-ring.ok{box-shadow:0 0 0 3px rgba(38,180,110,.55),0 0 0 10px rgba(38,180,110,.14)}
  .f47-btn{display:block;width:100%;padding:13px;border:none;border-radius:14px;background:#0071e3;color:#fff;font-size:15.5px;font-weight:600;margin-top:12px}
  .f47-btn.ghost{background:rgba(0,0,0,.05);color:#222}
  .f47-btn[disabled]{opacity:.45}
  .f47-row{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid rgba(0,0,0,.05);border-radius:14px;padding:13px 14px;margin-top:10px}
  .f47-note{font-size:11.5px;color:#9aa0a8;line-height:1.6;margin-top:12px;text-align:center}
  .f47-kv{font-size:13px;color:#6b7280}.f47-kv b{color:#111;font-size:15px}
  `;
  document.head.appendChild(st);

  /* ---------------- 扫脸面板（支付/开通共用） ---------------- */
  let stream = null, raf = 0, detectTimer = 0;
  function stopCam() {
    cancelAnimationFrame(raf); clearTimeout(detectTimer);
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
  // 本地人脸存在检测：优先系统 FaceDetector；否则用中心区域亮度方差+帧间稳定性做存在性启发式。
  // 这只是「有人脸入框」的演示级判断，不是活体/身份识别——文案与实现都按此口径。
  async function runDetect(video, onStable, onFail) {
    const t0 = Date.now(); let stableMs = 0, last = performance.now();
    const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 96;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let detector = null;
    try { if ('FaceDetector' in window) detector = new window.FaceDetector({ fastMode: true }); } catch {}
    let prev = null;
    async function frame() {
      if (!stream) return;
      if (Date.now() - t0 > 25000) { onFail('检测超时，请重试或改用密码支付'); return; }
      let present = false;
      try {
        if (detector) { const faces = await detector.detect(video); present = faces && faces.length > 0; }
        else if (video.readyState >= 2) {
          ctx.drawImage(video, 0, 0, 96, 96);
          const d = ctx.getImageData(24, 18, 48, 60).data;
          let sum = 0, sq = 0, n = 0;
          for (let i = 0; i < d.length; i += 16) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += y; sq += y * y; n++; }
          const mean = sum / n, sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
          let diff = 0;
          if (prev) { let dd = 0; for (let i = 0; i < d.length; i += 64) dd += Math.abs(d[i] - prev[i]); diff = dd / (d.length / 64); }
          prev = d;
          present = sd > 16 && sd < 110 && mean > 35 && mean < 235 && (prev && diff < 26);
        }
      } catch {}
      const now = performance.now();
      if (present) { stableMs += now - last; } else { stableMs = 0; }
      last = now;
      if (stableMs >= 900) { onStable(); return; }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
  }
  // onProof(proof) 支付模式 / onDone() 开通模式（二选一）；onCancel()
  window.openFacePayPanel47 = function (onProof, onCancel, mode) {
    closeFace47();
    const mask = document.createElement('div');
    mask.className = 'f47-mask'; mask.id = 'f47FaceMask';
    mask.innerHTML = `<div class="f47-sheet">
      <div class="f47-title">${mode === 'enroll' ? '开通扫脸支付' : '扫脸支付'}</div>
      <div class="f47-sub">请将面部对准取景框，保持不动</div>
      <div class="f47-ring" id="f47Ring"><video id="f47Video" playsinline muted></video></div>
      <div class="f47-sub" id="f47FaceMsg">正在打开摄像头…</div>
      <button class="f47-btn ghost" id="f47FaceCancel">改用密码支付</button>
      <div class="f47-note">${FACE_NOTE}</div>
    </div>`;
    document.body.appendChild(mask);
    const msg = t => { const el = $47('f47FaceMsg'); if (el) el.textContent = t; };
    const done = () => { stopCam(); };
    $47('f47FaceCancel').onclick = () => { done(); closeFace47(); onCancel && onCancel(); };
    mask.addEventListener('click', e => { if (e.target === mask) { done(); closeFace47(); onCancel && onCancel(); } });
    const onVis = () => { if (document.hidden) { done(); closeFace47(); onCancel && onCancel(); document.removeEventListener('visibilitychange', onVis); } };
    document.addEventListener('visibilitychange', onVis);
    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no-cam');
        stream = (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: false, width: 720, height: 960 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] }, audio: false }));
        const v = $47('f47Video'); if (!v) { done(); return; }
        v.srcObject = stream; await v.play().catch(() => {});
        msg('已检测到摄像头，请将面部放入圆框');
        runDetect(v, async () => {
          const ring = $47('f47Ring'); if (ring) ring.classList.add('ok');
          msg('已检测到面部，正在核验…');
          done();
          try {
            if (mode === 'enroll') { closeFace47(); onProof && onProof('enroll-ok'); return; }
            const r = await api47('/api/f46/facepay/authorize', { method: 'POST', body: {} });
            closeFace47(); onProof && onProof(r.proof);
          } catch (e) { msg(e.message || '核验失败'); setTimeout(() => { closeFace47(); onCancel && onCancel(); }, 900); }
        }, errMsg => { msg(errMsg); setTimeout(() => { done(); closeFace47(); onCancel && onCancel(); }, 1200); });
      } catch {
        msg('无法使用摄像头（未授权或设备不支持），请改用密码支付');
      }
    })();
  };
  function closeFace47() { stopCam(); const m = $47('f47FaceMask'); if (m) m.remove(); }
  window.closeFace47 = closeFace47;

  /* ---------------- 刷脸开通状态 ---------------- */
  async function refreshFaceState() {
    try { const r = await api47('/api/f46/facepay/status'); window.__facePayEnabled47 = !!r.enabled; return r.enabled; }
    catch { window.__facePayEnabled47 = false; return false; }
  }
  window.refreshFaceState47 = refreshFaceState;

  /* ---------------- 通用整页层 ---------------- */
  function openSheet47(id, title, bodyHtml) {
    let m = $47(id);
    if (m) m.remove();
    m = document.createElement('div');
    m.className = 'f47-mask'; m.id = id; m.style.alignItems = 'stretch';
    m.innerHTML = `<div class="f47-sheet" style="max-width:640px;border-radius:0;max-height:100vh;height:100%">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="f47-btn ghost" style="width:auto;margin:0;padding:8px 14px" data-xcarg1="${esc(id)}" onclick="document.getElementById(this.dataset.xcarg1).remove()">‹ 返回</button>
        <div class="f47-title" style="flex:1">${title}</div><span style="width:64px"></span>
      </div><div id="${id}Body">${bodyHtml}</div></div>`;
    document.body.appendChild(m);
    return m;
  }

  /* ---------------- SVIP 云端同步 ---------------- */
  window.openCloudSync47 = async function () {
    openSheet47('f47Cloud', '云端同步', '<div class="f47-sub" style="margin-top:16px">加载中…</div>');
    try {
      const s = await api47('/api/f46/cloud/status');
      const body = $47('f47CloudBody'); if (!body) return;
      if (!s.svip) {
        body.innerHTML = `<div style="text-align:center;padding:34px 10px;color:#9aa0a8">
          <div style="font-size:15px;color:#555;margin-bottom:8px">云端同步为 SVIP 专属</div>
          开通 SVIP 后可一键从云端恢复全部聊天记录，删除也会多端实时同步。</div>
          <button class="f47-btn" onclick="document.getElementById('f47Cloud').remove();if(typeof openMembership==='function')openMembership()">去开通 SVIP</button>`;
        return;
      }
      body.innerHTML = `
        <div class="f47-row"><div style="flex:1"><div class="f47-kv">同步状态</div><b style="color:#26b46e">已同步 · 以云端为准</b></div><div class="f47-kv">${s.conversations} 个会话</div></div>
        <div class="f47-row"><div style="flex:1"><div class="f47-kv">云端聊天记录</div><b>${s.messages} 条</b></div><div class="f47-kv">上次恢复：${s.last_restore_at ? new Date(s.last_restore_at).toLocaleString() : '从未'}</div></div>
        <div class="f47-sub" style="text-align:left;margin-top:12px">全部聊天记录以服务端为准，任何设备登录都拉同一份历史。你删除自己发送的消息会物理删除并实时同步到对方与你的其他设备；清空会话会删除双方往来记录（不可恢复）。</div>
        <button class="f47-btn" id="f47RestoreBtn">一键恢复聊天记录</button>
        <div class="f47-note">恢复会清掉本机缓存并从云端重新拉取全部会话历史，未发送成功的本地队列消息会保留并继续补发。</div>`;
      $47('f47RestoreBtn').onclick = async () => {
        const btn = $47('f47RestoreBtn'); btn.disabled = true; btn.textContent = '恢复中…';
        try {
          const r = await api47('/api/f46/cloud/restore', { method: 'POST', body: {} });
          // 清本地展示缓存后全量重拉（outbox 队列不动，保证未送达消息不丢）
          try { Object.keys(localStorage).filter(k => k.startsWith('xc_draft') || k.startsWith('xc_conv_cache')).forEach(k => localStorage.removeItem(k)); } catch {}
          if (typeof loadConversations === 'function') await loadConversations();
          if (typeof currentChat !== 'undefined' && currentChat && typeof openChat === 'function') await openChat(currentChat.kind, currentChat.id);
          toast('已从云端恢复 ' + r.messages + ' 条聊天记录');
          btn.textContent = '恢复完成'; setTimeout(() => document.getElementById('f47Cloud') && document.getElementById('f47Cloud').remove(), 600);
        } catch (e) { toast(e.message || '恢复失败'); btn.disabled = false; btn.textContent = '一键恢复聊天记录'; }
      };
    } catch (e) { const b = $47('f47CloudBody'); if (b) b.innerHTML = '<div class="f47-sub" style="margin-top:16px">' + esc47(e.message || '加载失败') + '</div>'; }
  };

  /* ---------------- 安全中心 ---------------- */
  window.openSecurityCenter47 = async function () {
    openSheet47('f47Sec', '安全中心', '<div class="f47-sub" style="margin-top:16px">加载中…</div>');
    try {
      const [devs, hist, face] = await Promise.all([
        api47('/api/f22/devices').catch(() => []),
        api47('/api/f22/security/login-history').catch(() => []),
        api47('/api/f46/facepay/status').catch(() => ({ enabled: false })),
      ]);
      const body = $47('f47SecBody'); if (!body) return;
      const devHtml = (devs || []).map(d => `<div class="f47-row"><div style="flex:1;min-width:0">
        <div style="font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc47((d.ua || '未知设备').slice(0, 42))}</div>
        <div class="f47-kv">${esc47(d.ip || '')} · 最近 ${d.last_at ? new Date(d.last_at).toLocaleString() : ''} · 共 ${d.times || 1} 次</div></div>
        ${d.is_current ? '<span style="color:#26b46e;font-size:12px">本机</span>' : (d.is_trusted ? '<span class="f47-kv">已信任</span>' : '')}</div>`).join('') || '<div class="f47-sub">暂无设备记录</div>';
      const histHtml = (hist || []).slice(0, 10).map(h => `<div class="f47-row"><div style="flex:1"><div style="font-size:13.5px">${esc47(h.ip || '')}</div><div class="f47-kv">${h.created_at ? new Date(h.created_at).toLocaleString() : ''}</div></div></div>`).join('') || '<div class="f47-sub">暂无登录记录</div>';
      body.innerHTML = `
        <div style="font-weight:700;margin-top:14px">登录设备</div>${devHtml}
        <button class="f47-btn ghost" id="f47KickBtn">踢下线全部设备（含本机）</button>
        <div style="font-weight:700;margin-top:18px">最近登录记录</div>${histHtml}
        <div style="font-weight:700;margin-top:18px">账号安全</div>
        <div class="f47-row"><div style="flex:1">扫脸支付</div><b>${face.enabled ? '已开通' : '未开通'}</b></div>
        <div class="f47-row"><div style="flex:1">修改登录密码 / 支付密码</div><span class="f47-kv">在「设置 › 账号与安全」里操作</span></div>
        <div class="f47-note">踢下线会让全部设备（含本机）登录立即失效，完成后需重新登录。是敏感操作，需要先验证支付密码。</div>`;
      $47('f47KickBtn').onclick = async () => {
        try {
          let proof = null;
          /* (v1.11·I) 探针并行+已知已设置支付密码即弹键盘；未知等探针+anchor 防迟到弹窗 */
          const probeP111 = api47('/api/f22/devices/kick-all', { method: 'POST', body: {} }).catch(e => e);
          const knownPw111 = typeof walletState !== 'undefined' && walletState && walletState.has_pay_password;
          let pw111 = null;
          if (knownPw111) { pw111 = await pinPadAsk({ title: '二次验证', sub: '踢下线需验证支付密码', anchor: $47('f47KickBtn') }); if (!pw111) return; }
          const first = await probeP111;
          if (first && first.need_proof) {
            const pw = pw111 || await pinPadAsk({ title: '二次验证', sub: '踢下线需验证支付密码', anchor: $47('f47KickBtn') });
            if (!pw) return;
            const v = await api47('/api/f22/security/verify-paypass', { method: 'POST', body: { payPassword: pw, scope: 'kick' } });
            proof = v.proof;
            await api47('/api/f22/devices/kick-all', { method: 'POST', body: { proof } });
          } else if (first instanceof Error) throw first;
          toast('全部设备已踢下线，请重新登录'); setTimeout(() => { try { localStorage.removeItem('xc_token'); localStorage.removeItem('xc_refresh'); } catch {} location.reload(); }, 600); /* fix1297 服务端吊销全部令牌,本机同步退出不假承诺 */
        } catch (e) { toast(e.message || '操作失败'); }
      };
    } catch (e) { const b = $47('f47SecBody'); if (b) b.innerHTML = '<div class="f47-sub" style="margin-top:16px">' + esc47(e.message || '加载失败') + '</div>'; }
  };

  /* ---------------- 安全管家 ---------------- */
  window.openSecurityGuard47 = async function () {
    openSheet47('f47Guard', '安全管家', '<div class="f47-sub" style="margin-top:16px">加载中…</div>');
    try {
      const [stt, logs] = await Promise.all([api47('/api/security/status'), api47('/api/security/my-logs').catch(() => ({ quarantine: [], events: [] }))]);
      const body = $47('f47GuardBody'); if (!body) return;
      const qHtml = (logs.quarantine || []).map(q => `<div class="f47-row"><div style="flex:1;min-width:0"><div style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc47(q.file_name)}</div><div class="f47-kv">命中：${esc47(q.hit)} · ${q.status === 'quarantined' ? '隔离中' : q.status === 'released' ? '已放行' : '已删除'} · ${new Date(q.created_at).toLocaleString()}</div></div></div>`).join('');
      body.innerHTML = `
        <div class="f47-row"><div style="flex:1"><div class="f47-kv">防护状态</div><b style="color:${stt.upload_scan_on ? '#26b46e' : '#e8930c'}">${stt.upload_scan_on ? '防护中' : '上传扫描已由管理员关闭'}</b></div></div>
        <div class="f47-row"><div style="flex:1"><div class="f47-kv">扫描引擎</div><b>${esc47(stt.engine_label)}</b></div><div class="f47-kv">特征库 ${esc47(stt.signatures.version)} · ${stt.signatures.count} 条 · 更新于 ${stt.signatures.updated_at ? new Date(stt.signatures.updated_at).toLocaleDateString() : '-'}</div></div>
        <div style="font-weight:700;margin-top:16px">扫描我的文件</div>
        <div class="f47-sub" style="text-align:left">选一个文件即时检测（文件只在服务器内存中扫描，不保存）。</div>
        <input type="file" id="f47ScanFile" style="margin-top:10px">
        <div class="f47-sub" id="f47ScanResult" style="text-align:left"></div>
        <div style="font-weight:700;margin-top:16px">我的隔离记录</div>${qHtml || '<div class="f47-sub">没有被隔离的文件</div>'}
        <div style="font-weight:700;margin-top:16px">安全助手</div>
        <div style="display:flex;gap:8px;margin-top:8px"><input id="f47Ask" placeholder="问问安全问题（规则助手）" style="flex:1;padding:11px;border:1px solid rgba(0,0,0,.1);border-radius:12px"><button class="f47-btn" style="width:auto;margin:0;padding:0 16px" id="f47AskBtn">问</button></div>
        <div class="f47-sub" id="f47AskAns" style="text-align:left"></div>`;
      $47('f47ScanFile').onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        const fd = new FormData(); fd.append('file', f);
        const el = $47('f47ScanResult'); el.textContent = '扫描中…';
        try {
          const r = await fetch('/api/security/scan', { method: 'POST', headers: { Authorization: 'Bearer ' + (localStorage.getItem('xc_token') || '') }, body: fd }).then(x => x.json());
          el.innerHTML = r.safe ? '✅ 未发现风险（sha256：' + String(r.sha256 || '').slice(0, 16) + '…）' : '⛔ 命中特征：' + esc47(r.hit || '');
        } catch { el.textContent = '扫描失败，请重试'; }
      };
      $47('f47AskBtn').onclick = async () => {
        const q = $47('f47Ask').value.trim(); if (!q) return;
        const r = await api47('/api/security/assistant', { method: 'POST', body: { q } });
        $47('f47AskAns').textContent = r.answer;
      };
    } catch (e) { const b = $47('f47GuardBody'); if (b) b.innerHTML = '<div class="f47-sub" style="margin-top:16px">' + esc47(e.message || '加载失败') + '</div>'; }
  };

  /* ---------------- 刷脸支付管理（支付设置入口调用） ---------------- */
  window.openFacePaySettings47 = async function () {
    const enabled = await refreshFaceState();
    openSheet47('f47FaceSet', '扫脸支付', '');
    const body = $47('f47FaceSetBody'); if (!body) return;
    body.innerHTML = `
      <div class="f47-row"><div style="flex:1"><div style="font-size:15px;font-weight:600">扫脸支付</div><div class="f47-kv">支付时可用扫脸代替输入支付密码</div></div>
      <b style="color:${enabled ? '#26b46e' : '#9aa0a8'}">${enabled ? '已开通' : '未开通'}</b></div>
      ${enabled
        ? '<button class="f47-btn ghost" id="f47FaceOff">关闭扫脸支付</button>'
        : '<button class="f47-btn" id="f47FaceOn">开通扫脸支付</button>'}
      <div class="f47-note">${FACE_NOTE}<br>开通需先验证支付密码，再在本机摄像头前完成一次人脸入框检测（本面板检测不保存图像；四姿态录入保存口径见上方说明）。</div>`;
    const off = $47('f47FaceOff');
    if (off) off.onclick = async () => {
      if (off.dataset.armed !== '1') { off.dataset.armed = '1'; off.textContent = '再点一次确认关闭'; return; }
      await api47('/api/f46/facepay/disable', { method: 'POST', body: {} });
      window.__facePayEnabled47 = false; toast('扫脸支付已关闭');
      document.getElementById('f47FaceSet').remove();
    };
    const on = $47('f47FaceOn');
    if (on) on.onclick = async () => {
      const pw = await pinPadAsk({ title: '验证支付密码', sub: '开通扫脸支付前先验证支付密码' });
      if (!pw) return;
      try {
        await api47('/api/f46/facepay/enable', { method: 'POST', body: { payPassword: pw } });
      } catch (e) { toast(e.message || '验证失败'); return; }
      document.getElementById('f47FaceSet').remove();
      window.openFacePayPanel47(() => {
        window.__facePayEnabled47 = true;
        toast('扫脸支付已开通');
      }, async () => {
        // 检测未完成 → 回滚开通标记（开通=验密码+入框检测，两步都完成才算数）
        try { await api47('/api/f46/facepay/disable', { method: 'POST', body: {} }); } catch {}
        window.__facePayEnabled47 = false;
        toast('已取消人脸检测，扫脸支付未开通');
      }, 'enroll');
    };
  };

  /* ---------------- 设置页注入 ---------------- */
  function injectSettings() {
    const page = $47('pageSettingsDetail');
    if (!page || $47('f47SetSection')) return;
    const sec = document.createElement('div');
    sec.className = 'set-section'; sec.id = 'f47SetSection'; sec.setAttribute('data-set-group', '');
    sec.innerHTML = `<div class="set-sec-title">云同步与安全</div>
      <div class="wx-cell" onclick="openCloudSync47()"><span class="wx-cell-label">云端同步（SVIP）</span><span class="wx-arrow">›</span></div>
      <div class="wx-cell" onclick="openSecurityCenter47()"><span class="wx-cell-label">安全中心</span><span class="wx-arrow">›</span></div>
      <div class="wx-cell" onclick="openSecurityGuard47()"><span class="wx-cell-label">安全管家</span><span class="wx-arrow">›</span></div>`;
    /* (v1.15 设计) 不再注入重复的「扫脸支付」入口：features52 已注入「人脸设置」且
       openFacePaySettings47 被其覆写为同一页，设置页出现两个入口只会让用户困惑 */
    page.appendChild(sec);
    refreshFaceState();
  }
  document.addEventListener('DOMContentLoaded', () => setTimeout(injectSettings, 800));
  setTimeout(injectSettings, 2500);
})();
