/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (24) 用户端：长按菜单(QQ式) / PIN 盘玻璃重做 / 扫脸支付 v2（本机模板+活体挑战） /
   二维码与扫码支付中心 / 邮箱绑定·找回·邮箱注册 / 人机验证 / 安全管家 Web 防护行
   口径如实：
   - 扫脸 v2：特征模板只存本机 localStorage（不出设备、不上服务器），活体为「随机动作挑战」
     （转头/点头/张嘴/眨眼，本地检测），属便捷级校验，强度低于持牌机构人脸识别；PIN 仍是最终凭证。
   - 二维码渲染用 vendored qrcode-generator（离线），解码优先 BarcodeDetector、否则 vendored jsQR。 */
(function () {
  const $48 = id => document.getElementById(id);
  const esc48 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))); // (R1) 兜底也真转义
  const api48 = (u, o) => api(u, o);

  const st = document.createElement('style');
  st.textContent = `
  /* ---- PIN 盘样式已迁至 css/style.css 末尾「支付密码键盘修复层」（Bug3）----
     旧版在此写死浅色玻璃底 rgba(250,251,253,.86)+三层 backdrop-filter blur，
     深色模式白字白底、#pinFaceBtn 绝对定位与分段控件重叠、按键重绘卡顿；
     勿在此再加 .pin-* 覆盖，改键盘样式只改 style.css 那一层。 */
  /* ---- 长按菜单（模块9） ---- */
  .msg-menu48{position:fixed;z-index:1300;min-width:172px;background:rgba(252,252,254,.82);backdrop-filter:blur(20px) saturate(1.6);-webkit-backdrop-filter:blur(20px) saturate(1.6);
    border-radius:18px;box-shadow:0 14px 44px rgba(8,15,30,.28), inset 0 0 0 1px rgba(255,255,255,.55);padding:6px;animation:m48in .16s cubic-bezier(.3,1.3,.4,1)}
  @keyframes m48in{from{transform:scale(.92);opacity:.3}to{transform:none;opacity:1}}
  .msg-menu48 .mm-rx{display:flex;justify-content:space-around;padding:6px 4px 8px;border-bottom:1px solid rgba(0,0,0,.06);margin-bottom:4px}
  .msg-menu48 .mm-rx button{border:none;background:none;font-size:21px;padding:2px 4px;transition:transform .1s}
  .msg-menu48 .mm-rx button:active{transform:scale(1.35)}
  .msg-menu48 .mm-item{display:flex;align-items:center;gap:10px;width:100%;border:none;background:none;padding:10px 12px;font-size:14.5px;color:#16181d;border-radius:12px;text-align:left}
  .msg-menu48 .mm-item:active{background:rgba(0,113,227,.10)}
  .msg-menu48 .mm-item.danger{color:#e5484d}
  .msg-menu48 .mm-ic{width:20px;text-align:center;font-size:15px;color:#5b6470}
  /* 气泡排版：间距统一、视频最大宽 72% */
  .msg-row{margin-top:10px}
  .msg-row .bubble video{max-width:72vw;width:260px;height:auto;border-radius:12px;display:block}
  .msg-row .bubble .chat-img{max-width:72vw}
  #multiBar.quick-bar{background:rgba(250,251,253,.85);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-top:1px solid rgba(0,0,0,.06)}
  /* ---- 通用 f48 层（沿用 f47 玻璃 sheet 视觉） ---- */
  .f48-tabs{display:flex;gap:6px;margin:12px 0 4px;flex-wrap:wrap}
  .f48-tabs button{border:none;background:rgba(0,0,0,.05);color:#333;border-radius:999px;padding:7px 13px;font-size:13.5px;font-weight:600}
  .f48-tabs button.on{background:#0071e3;color:#fff}
  .f48-qrbox{display:flex;flex-direction:column;align-items:center;padding:16px 8px 6px}
  .f48-qrbox canvas{border-radius:14px;box-shadow:0 4px 18px rgba(0,0,0,.12)}
  .f48-input{width:100%;padding:12px;border:1px solid rgba(0,0,0,.12);border-radius:12px;font-size:15px;margin-top:10px;background:#fff;box-sizing:border-box}
  .f48-scanwrap{position:relative;width:100%;max-width:340px;margin:12px auto;border-radius:18px;overflow:hidden;background:#101318;aspect-ratio:1}
  .f48-scanwrap video{width:100%;height:100%;object-fit:contain;background:#101318} /* (v1.16.1) contain 全视野，cover 裁边显放大 */
  .f48-scanframe{position:absolute;inset:16%;border:2px solid rgba(255,255,255,.85);border-radius:14px;box-shadow:0 0 0 999px rgba(0,0,0,.25)}
  .auth-links48{margin-top:12px;font-size:13.5px;text-align:center}
  .auth-links48 a{color:#0071e3;text-decoration:none;font-weight:600}
  .auth-links48 .auth-dot{color:#b7bcc4;margin:0 8px}
  .f48-code-row{display:flex;gap:8px}
  .f48-code-row input{flex:1}
  .f48-code-row button{white-space:nowrap;border:none;background:rgba(0,113,227,.1);color:#0071e3;border-radius:12px;padding:0 14px;font-weight:600;font-size:13.5px}
  .f48-cap{display:flex;gap:10px;align-items:center;margin-top:12px}
  .f48-cap .cap-svg{border-radius:10px;overflow:hidden;flex:none;cursor:pointer}
  `;
  document.head.appendChild(st);

  /* ================= 人机验证（模块3）：api 拦截 NEED_CAPTCHA 后弹图形验证码，通过后自动重试 ================= */
  function openCaptcha48() {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'f47-mask'; mask.style.zIndex = 190000;
      mask.innerHTML = `<div class="f47-sheet" style="max-width:420px">
        <div class="f47-title">人机验证</div>
        <div class="f47-sub">操作过于频繁，请输入图形验证码继续（点图片可刷新）</div>
        <div class="f48-cap"><div class="cap-svg" id="capSvg48"></div>
        <input class="f48-input" id="capIn48" placeholder="输入验证码" style="margin:0;text-transform:uppercase" maxlength="6"></div>
        <button class="f47-btn" id="capOk48">验证</button>
        <button class="f47-btn ghost" id="capCancel48">取消</button></div>`;
      document.body.appendChild(mask);
      let capId = 0;
      const load = async () => {
        try { const r = await fetch('/api/sec24/captcha').then(x => x.json()); capId = r.id; $48('capSvg48').innerHTML = r.svg; }
        catch { $48('capSvg48').textContent = '加载失败'; }
      };
      load();
      $48('capSvg48').onclick = load;
      const close = v => { mask.remove(); resolve(v); };
      $48('capCancel48').onclick = () => close(false);
      $48('capOk48').onclick = async () => {
        const code = $48('capIn48').value.trim();
        if (!code) return;
        try {
          const r = await fetch('/api/sec24/captcha/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: capId, code }) }).then(x => x.json());
          if (r.ok) { toast('验证通过'); close(true); } else { toast(r.msg || '验证码不正确'); load(); }
        } catch { toast('验证失败，请重试'); load(); }
      };
    });
  }
  window.__openCaptcha48 = openCaptcha48;
  if (typeof window.api === 'function') {
    const _apiOrig = window.api;
    window.api = async function (path, opts = {}) {
      try { return await _apiOrig(path, opts); }
      catch (e) {
        if (/人机验证/.test(e.message || '') && !opts.__capRetried) {
          const ok = await openCaptcha48();
          if (ok) return _apiOrig(path, { ...opts, __capRetried: 1 });
        }
        throw e;
      }
    };
  }

  /* ================= 长按菜单（模块9） =================
     交互定版：单击视频=播放/预览（原有行为不动）；长按 300ms（app.js 触发，带轻震）= 本菜单；
     菜单顶部一排 Tapback 表情（与双击 Tapback 同一能力，两个入口不打架：长按出「表情+操作」合一菜单，
     双击仍直接出纯表情气泡）；点空白/滚动关闭。菜单项全部复用既有接口与 app.js 既有函数。 */
  let menuEl = null;
  function closeMsgMenu48() { if (menuEl) { menuEl.remove(); menuEl = null; document.removeEventListener('pointerdown', menuOutside48, true); document.removeEventListener('scroll', closeMsgMenu48, true); } }
  function menuOutside48(e) { if (menuEl && !menuEl.contains(e.target)) closeMsgMenu48(); }
  function saveMedia48(url, name) {
    const a = document.createElement('a'); a.href = url; a.download = name || ''; a.target = '_blank'; document.body.appendChild(a); a.click(); a.remove();
  }
  /* (32·E) 动作清单抽出为共享实现：长按菜单与左滑快捷栏共用同一批动作，业务逻辑只有一份 */
  window.__msgActions48 = function (m, row) {
    if (!m || !currentChat) return [];
    const isMe = m.from_id === me.id || m.from === me.id;
    const isSystem = m.type === 'system' || m.from_id === 0;
    const items = [];
    const text = m.type === 'text' ? String(m.content || '') : '';
    if (!isSystem) {
      if (m.type === 'location') {
        let ex = {}; try { ex = JSON.parse(m.extra || '{}'); } catch {}
        if (!isFinite(Number(ex.lat))) { try { const c = JSON.parse(m.content || '{}'); if (isFinite(Number(c.lat))) ex = c; } catch {} }
        if (isFinite(Number(ex.lat)) && isFinite(Number(ex.lng))) items.push({ t: '在地图打开', ic: '◎', fn: () => { if (window.showMapView) showMapView([{ lat: Number(ex.lat), lng: Number(ex.lng), name: ex.name, address: ex.address }], { title: '📍 位置' }); else toast('地图组件未就绪'); } });
      }
      if (m.type === 'text') items.push({ t: '复制', ic: '⧉', fn: async () => { try { await navigator.clipboard.writeText(text); toast('已复制'); } catch { toast('复制失败'); } } });
      if (m.type === 'image') items.push({ t: '保存图片', ic: '⬇', fn: () => saveMedia48(m.content, 'xiaochat-img-' + m.id + '.jpg') });
      if (m.type === 'video') items.push({ t: '下载视频', ic: '⬇', fn: () => saveMedia48(m.content, 'xiaochat-video-' + m.id + '.mp4') });
      /* (27) 翻译入口移入长按菜单：翻译媒体消息附带的文字（文件名/附言/图片说明），无文字时如实提示 */
      if (m.type === 'image' || m.type === 'video') items.push({
        t: '翻译这条', ic: '◎', fn: async () => {
          const src = (row && row.dataset && row.dataset.translateText) || m.extra || m.file_name || '';
          const plain = String(src || '').replace(/^https?:\/\/\S+$/, '').trim();
          if (!plain || /^[\w.-]+\.(jpg|jpeg|png|gif|webp|mp4|mov)$/i.test(plain)) { toast('这条消息没有可翻译的文字'); return; }
          toast('翻译中…');
          try {
            const r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(plain) + '&langpair=autodetect|zh-CN');
            const j = await r.json();
            const out = (j && j.responseData && j.responseData.translatedText) || '翻译失败';
            if (window.openSheet51) openSheet51('<div style="padding:6px 2px"><div style="color:#888;font-size:12.5px;margin-bottom:6px">原文</div><div style="margin-bottom:14px">' + plain.replace(/</g, '&lt;') + '</div><div style="color:#888;font-size:12.5px;margin-bottom:6px">译文</div><div style="font-size:16px;line-height:1.55">' + String(out).replace(/</g, '&lt;') + '</div></div>', { title: '翻译' });
            else toast(out);
          } catch { toast('翻译服务暂时不可用'); }
        }
      });
      items.push({ t: '转发', ic: '↪', fn: () => forwardMsg(m) });
      items.push({ t: '引用', ic: '❝', fn: () => msgAction('quote', m, row) });
      items.push({ t: '收藏', ic: '☆', fn: () => msgAction('fav', m, row) });
    }
    items.push({ t: '多选', ic: '☑', fn: () => enterMulti(m, row) });
    if (!isSystem && isMe && !m.recalled) items.push({ t: '撤回', ic: '↩', danger: true, fn: () => msgAction('recall', m, row) });
    if (!isSystem && m.type === 'text') items.push({
      t: '提醒我', ic: '◷', fn: async () => {
        const mins = await uiPrompt('多少分钟后提醒你看这条消息？', { def: '30' });
        if (mins === null) return;
        const n = Math.max(1, Math.min(10080, Number(mins) || 30));
        try { await api48('/api/f3/reminders', { method: 'POST', body: { title: '消息提醒：' + text.slice(0, 60), at: Date.now() + n * 60000 } }); toast(n + ' 分钟后提醒你'); }
        catch (e) { toast(uiErrText38(e)); }
      }
    });
    if (!isSystem) items.push({
      t: '存笔记', ic: '✎', fn: async () => {
        const content = m.type === 'text' ? text : ('[' + m.type + '] ' + (m.content || ''));
        try { await api48('/api/f6/notes/from-message', { method: 'POST', body: { content, title: '聊天收藏' } }); toast('已存入笔记'); }
        catch (e) { toast(uiErrText38(e)); }
      }
    });
    items.push({ t: '删除', ic: '🗑', danger: true, fn: async () => {
      if (currentChat.kind === 'private' && isMe && m.id) { try { await api48('/api/messages/private/' + m.id, { method: 'DELETE' }); } catch {} }
      if (row) row.remove(); toast('已删除');
    } });
    if (!isMe) items.push({ t: '举报', ic: '⚑', danger: true, fn: () => msgAction('report', m, row) });
    return items;
  };
  window.__msgLongPress48 = function (m, row, x, y) {
    if (!m || !currentChat) return;
    closeMsgMenu48();
    if (navigator.vibrate) try { navigator.vibrate(12); } catch {}
    const isSystem = m.type === 'system' || m.from_id === 0;
    const items = window.__msgActions48(m, row);
    menuEl = document.createElement('div');
    menuEl.className = 'msg-menu48';
    const rx = (typeof TAPBACKS !== 'undefined' && !isSystem) ? `<div class="mm-rx">${TAPBACKS.map(e => `<button type="button">${e}</button>`).join('')}</div>` : '';
    menuEl.innerHTML = rx + items.map((it, i) => `<button type="button" class="mm-item${it.danger ? ' danger' : ''}" data-i="${i}"><span class="mm-ic">${it.ic}</span>${it.t}</button>`).join('');
    document.body.appendChild(menuEl);
    menuEl.querySelectorAll('.mm-rx button').forEach(b => b.onclick = () => { closeMsgMenu48(); openTapback(m, row); });
    menuEl.querySelectorAll('.mm-item').forEach(b => b.onclick = () => { const it = items[Number(b.dataset.i)]; closeMsgMenu48(); it && it.fn(); });
    // 定位：跟随长按点，自动避让屏幕边缘与底部输入栏
    const mw = menuEl.offsetWidth, mh = menuEl.offsetHeight;
    let left = Math.min(x, window.innerWidth - mw - 10); left = Math.max(10, left);
    let top = y + 8; if (top + mh > window.innerHeight - 90) top = Math.max(10, y - mh - 8);
    menuEl.style.left = left + 'px'; menuEl.style.top = top + 'px';
    setTimeout(() => { document.addEventListener('pointerdown', menuOutside48, true); document.addEventListener('scroll', closeMsgMenu48, true); }, 0);
  };
  /* 批量转发 / 批量删除（顶部玻璃批量栏的新按钮调用） */
  window.multiForward48 = function () {
    const list = [...multiSet.values()];
    if (!list.length) return toast('先勾选消息');
    forwardMsg(list[0]);
    if (list.length > 1) toast('已打开转发面板（首条），其余 ' + (list.length - 1) + ' 条请逐条转发或使用合并转发');
    exitMulti();
  };
  window.multiDelete48 = async function () {
    const list = [...multiSet.values()];
    if (!list.length) return toast('先勾选消息');
    let done = 0, hid = 0;
    for (const m of list) {
      const row = document.querySelector(`.msg-row[data-mid="${m.id}"]`) || [...document.querySelectorAll('.msg-row')].find(r => r._msg && r._msg.id === m.id);
      if (currentChat.kind === 'private' && (m.from_id === me.id)) {
        try { await api48('/api/messages/private/' + m.id, { method: 'DELETE' }); done++; continue; } catch {}
      }
      if (row) { row.style.display = 'none'; hid++; } // 对方消息/群消息：本机隐藏（后端无单条删除契约，不动对方数据）
    }
    toast('已删除 ' + done + ' 条' + (hid ? '，本机隐藏 ' + hid + ' 条' : ''));
    exitMulti();
  };
  /* 群聊昵称只显示一次：连续同一发送者的后续消息隐藏 sender-name（观察渲染结果，不改 app.js 渲染函数） */
  (function dedupSenderNames() {
    const list = () => $48('msgList');
    const run = () => {
      const el = list(); if (!el) return;
      let prevKey = null;
      el.querySelectorAll('.msg-row').forEach(r => {
        const name = r.querySelector('.sender-name');
        if (!name) { return; }
        const m = r._msg; const key = m ? (m.from_id + ':' + (currentChat ? currentChat.id : '')) : null;
        name.style.display = (key && key === prevKey) ? 'none' : '';
        if (key) prevKey = key;
      });
    };
    const obs = new MutationObserver(() => { clearTimeout(window.__ddT48); window.__ddT48 = setTimeout(run, 60); });
    const boot = () => { const el = list(); if (el) { obs.observe(el, { childList: true }); run(); } else setTimeout(boot, 800); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  })();

  /* ================= 扫脸支付 v2（模块6）【(28) 起流程由 features52 服务端平台接管，本段仅保留历史函数兼容】 ================= */
  const FACE_NOTE48 = '（28 起）扫脸支付已升级为服务端人脸平台：特征提取、活体与比对在服务端独立进程内完成，模板加密存储；支付密码仍是最终凭证。';
  /* (28) 摄像头预热已彻底移除——历史 bug：PIN 盘一打开就预热摄像头，用户只想输密码也被授权弹窗拦截。
     口径写死：getUserMedia 只在用户明确点选「扫脸支付」之后调用，支付盘打开零摄像头动作。 */
  let warmStream = null, warmVideo = null;
  function tplKey() { return 'xc_face_tpl_' + (me && me.id ? me.id : '0'); }
  function stopWarm48() { if (warmStream) { warmStream.getTracks().forEach(t => t.stop()); warmStream = null; } if (warmVideo) { warmVideo.srcObject = null; warmVideo = null; } }
  // 本机特征模板：16×16 灰度网格（人脸区域中心裁剪，亮度归一化）——粗粒度便捷比对，非身份识别级
  function faceVector(video, box) {
    const c = document.createElement('canvas'); c.width = 16; c.height = 16;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    let sx = video.videoWidth * 0.25, sy = video.videoHeight * 0.15, sw = video.videoWidth * 0.5, sh = video.videoHeight * 0.55;
    if (box) { sx = Math.max(0, box.x - box.width * 0.15); sy = Math.max(0, box.y - box.height * 0.1); sw = box.width * 1.3; sh = box.height * 1.25; }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data; const v = [];
    let sum = 0; for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; v.push(y); sum += y; }
    const mean = sum / v.length; let sd = 0; v.forEach(y => { sd += (y - mean) * (y - mean); }); sd = Math.sqrt(sd / v.length) || 1;
    return v.map(y => Math.round(((y - mean) / sd) * 40 + 128));
  }
  function cosine(a, b) { let dot = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return dot / (Math.sqrt(na * nb) || 1); }
  function regionMean(video, rx, ry, rw, rh) {
    const c = document.createElement('canvas'); c.width = 24; c.height = 24;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, video.videoWidth * rx, video.videoHeight * ry, video.videoWidth * rw, video.videoHeight * rh, 0, 0, 24, 24);
    const d = ctx.getImageData(0, 0, 24, 24).data; let s = 0, n = 0;
    for (let i = 0; i < d.length; i += 8) { s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
    return s / n;
  }
  window.openFacePayPanel47 = function (onProof, onCancel, mode) {
    const old = $48('f48FaceMask'); if (old) old.remove(); stopWarm48();
    const isEnroll = mode === 'enroll';
    const mask = document.createElement('div');
    mask.className = 'f47-mask'; mask.id = 'f48FaceMask'; mask.style.zIndex = 190000;
    mask.innerHTML = `<div class="f47-sheet">
      <div class="f47-title">${isEnroll ? '开通扫脸支付' : '扫脸支付'}</div>
      <div class="f47-sub" id="f48FaceStep">正在打开摄像头…</div>
      <div class="f47-ring" id="f48Ring"><video id="f48Video" playsinline muted></video></div>
      <div class="f47-sub" id="f48FaceMsg">请将面部对准取景框</div>
      <button class="f47-btn ghost" id="f48FaceCancel">改用密码支付</button>
      <div class="f47-note">${FACE_NOTE48}</div></div>`;
    document.body.appendChild(mask);
    let stream = null, raf = 0, closed = false;
    const msg = t => { const el = $48('f48FaceMsg'); if (el) el.textContent = t; };
    const step = t => { const el = $48('f48FaceStep'); if (el) el.textContent = t; };
    const cleanup = () => { closed = true; cancelAnimationFrame(raf); if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } };
    const close = () => { cleanup(); mask.remove(); };
    $48('f48FaceCancel').onclick = () => { close(); onCancel && onCancel(); };
    mask.addEventListener('click', e => { if (e.target === mask) { close(); onCancel && onCancel(); } });
    (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no-cam');
        // 复用预热流（PIN 盘打开时已预热）；没有就现开
        if (warmStream && warmVideo) { stream = warmStream; const v = $48('f48Video'); v.srcObject = stream; warmStream = null; warmVideo = null; await v.play().catch(() => {}); }
        else { stream = (window.xcCam ? await window.xcCam.open({ facing: 'user', audio: false, width: 720, height: 960 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'user' }, width: { ideal: 720 }, height: { ideal: 960 }, advanced: [{ zoom: 1 }] }, audio: false })); const v = $48('f48Video'); if (!v) { cleanup(); return; } v.srcObject = stream; await v.play().catch(() => {}); }
        const video = $48('f48Video');
        runFaceFlow48(video, isEnroll, {
          onMsg: msg, onStep: step,
          onRing: ok => { const r = $48('f48Ring'); if (r) r.classList.toggle('ok', ok); },
          onPass: async vec => {
            if (isEnroll) {
              try { localStorage.setItem(tplKey(), JSON.stringify(vec)); } catch {}
              close(); onProof && onProof('enroll-ok'); return;
            }
            try {
              const r = await api48('/api/f46/facepay/authorize', { method: 'POST', body: {} });
              close(); onProof && onProof(r.proof);
            } catch (e) { msg(e.message || '核验失败'); setTimeout(() => { close(); onCancel && onCancel(); }, 900); }
          },
          onFail: why => { msg(why); setTimeout(() => { close(); onCancel && onCancel(); }, 1400); },
          isClosed: () => closed,
          setRaf: id => { raf = id; },
        });
      } catch { msg('无法使用摄像头（未授权或设备不支持），请改用密码支付'); }
    })();
  };
  // 检测主循环：rAF 节流（隔帧采样）→ 入框稳定 400ms 立即进活体挑战 → 模板比对，全程无固定等待
  function runFaceFlow48(video, isEnroll, cb) {
    const t0 = Date.now();
    let detector = null;
    try { if ('FaceDetector' in window) detector = new window.FaceDetector({ fastMode: true }); } catch {}
    let stableMs = 0, last = performance.now(), frameNo = 0;
    let phase = 'presence'; // presence → liveness → verify
    const challenges = ['turn', 'nod', 'mouth'];
    const challenge = challenges[Math.floor(Math.random() * challenges.length)];
    const CH_LABEL = { turn: '请缓慢向左或向右转头', nod: '请轻轻点一下头', mouth: '请张一下嘴' };
    let baseBox = null, baseMouth = null, liveDone = false, liveStart = 0;
    const vecSamples = [];
    async function detectFace() {
      if (detector) { try { const f = await detector.detect(video); return (f && f[0]) ? f[0].boundingBox : null; } catch { return null; } }
      // 降级：中心区域亮度方差启发式（与 (23) 同口径，仅判断「有脸状物入框」）
      if (video.readyState < 2 || !video.videoWidth) return null;
      const sd = (() => { const c = document.createElement('canvas'); c.width = 32; c.height = 32; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(video, video.videoWidth * 0.25, video.videoHeight * 0.12, video.videoWidth * 0.5, video.videoHeight * 0.55, 0, 0, 32, 32); const d = x.getImageData(0, 0, 32, 32).data; let s = 0, q = 0, n = 0; for (let i = 0; i < d.length; i += 8) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; s += y; q += y * y; n++; } const m = s / n; return Math.sqrt(Math.max(0, q / n - m * m)); })();
      return sd > 14 && sd < 115 ? { x: video.videoWidth * 0.3, y: video.videoHeight * 0.18, width: video.videoWidth * 0.4, height: video.videoHeight * 0.45 } : null;
    }
    async function frame() {
      if (cb.isClosed()) return;
      if (Date.now() - t0 > 30000) { cb.onFail('检测超时，请重试或改用密码支付'); return; }
      frameNo++;
      if (frameNo % 2 === 0) { // 隔帧采样，降 CPU
        const box = await detectFace();
        const now = performance.now();
        if (phase === 'presence') {
          if (box) { stableMs += now - last; vecSamples.push(faceVector(video, box)); if (vecSamples.length > 12) vecSamples.shift(); } else stableMs = 0;
          cb.onRing(stableMs > 120);
          if (stableMs >= 400) { phase = 'liveness'; liveStart = Date.now(); baseBox = box; baseMouth = regionMean(video, 0.38, 0.52, 0.24, 0.16); cb.onStep('活体挑战'); cb.onMsg(CH_LABEL[challenge]); }
        } else if (phase === 'liveness') {
          if (box && baseBox) {
            const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
            const bx = baseBox.x + baseBox.width / 2, by = baseBox.y + baseBox.height / 2;
            if (challenge === 'turn' && Math.abs(cx - bx) > baseBox.width * 0.20) liveDone = true;
            if (challenge === 'nod' && Math.abs(cy - by) > baseBox.height * 0.16) liveDone = true;
            if (challenge === 'mouth') { const mm = regionMean(video, 0.38, 0.52, 0.24, 0.16); if (baseMouth && Math.abs(mm - baseMouth) > 13) liveDone = true; }
          } else if (challenge === 'mouth') { const mm = regionMean(video, 0.38, 0.52, 0.24, 0.16); if (baseMouth && Math.abs(mm - baseMouth) > 13) liveDone = true; }
          if (Date.now() - liveStart > 12000) { cb.onFail('活体挑战未完成（动作不明显或光线不足），请重试'); return; }
          if (liveDone) {
            phase = 'verify'; cb.onStep('本人校验'); cb.onMsg('活体通过，正在校验本人…');
            const avg = vecSamples.length ? vecSamples[0].map((_, i) => Math.round(vecSamples.reduce((s, v) => s + v[i], 0) / vecSamples.length)) : faceVector(video, box);
            if (isEnroll) { cb.onPass(avg); return; }
            let tpl = null; try { tpl = JSON.parse(localStorage.getItem(tplKey()) || 'null'); } catch {}
            if (!tpl) { cb.onFail('本机没有人脸模板（换设备或清除数据后需重新开通），请改用密码支付'); return; }
            const sim = cosine(avg, tpl);
            if (sim >= 0.90) { cb.onPass(avg); return; }
            cb.onFail('人脸与本机模板不匹配（相似度不足），请改用密码支付或重新开通'); return;
          }
        }
        last = now;
      }
      cb.setRaf(requestAnimationFrame(frame));
    }
    cb.setRaf(requestAnimationFrame(frame));
  }

  /* ================= 二维码 + 扫码支付中心（模块5） ================= */
  function openSheet48(id, title, bodyHtml) {
    let m = $48(id); if (m) m.remove();
    m = document.createElement('div'); m.className = 'f47-mask'; m.id = id; m.style.alignItems = 'stretch'; m.style.zIndex = 189000;
    m.innerHTML = `<div class="f47-sheet" style="max-width:640px;border-radius:0;max-height:100vh;height:100%">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="f47-btn ghost" style="width:auto;margin:0;padding:8px 14px" data-xcarg1="${esc(id)}" onclick="document.getElementById(this.dataset.xcarg1).remove()">‹ 返回</button>
        <div class="f47-title" style="flex:1">${title}</div><span style="width:64px"></span>
      </div><div id="${id}Body">${bodyHtml}</div></div>`;
    document.body.appendChild(m);
    return m;
  }
  function drawQr48(canvas, text, size) {
    size = size || 220;
    const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(); const cell = Math.floor(size / n); const real = cell * n;
    canvas.width = real; canvas.height = real;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, real, real);
    ctx.fillStyle = '#111';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
  }
  let scanCtl = null; // {stop()}
  function stopScan48() { if (scanCtl) { try { scanCtl.stop(); } catch {} scanCtl = null; } }
  async function startScan48(video, onResult) {
    if (window.ensureJsQR) window.ensureJsQR(); // (R2) jsQR 按需加载，扫码帧循环里 window.jsQR 就绪后自动接管
    stopScan48();
    let stream = null, raf = 0, stopped = false;
    const stop = () => { stopped = true; cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(t => t.stop()); };
    scanCtl = { stop };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no-cam');
    stream = (window.xcCam ? await window.xcCam.open({ facing: 'environment', audio: false, width: 1920, height: 1080 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ zoom: 1 }] }, audio: false }));
    video.srcObject = stream; await video.play().catch(() => {});
    /* (v1.16.1) 扫码支付取景双指捏合变焦，默认 1x 主摄 */
    if (window.xcCam) window.xcCam.attachPinch(video, () => stream, { video, badgeHost: video.parentElement || video });
    let detector = null;
    try { if ('BarcodeDetector' in window) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch {}
    const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
    async function frame() {
      if (stopped) return;
      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes && codes[0] && codes[0].rawValue) { stop(); onResult(codes[0].rawValue); return; }
        } else if (video.readyState >= 2 && window.jsQR) {
          canvas.width = video.videoWidth; canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const r = window.jsQR(img.data, img.width, img.height);
          if (r && r.data) { stop(); onResult(r.data); return; }
        }
      } catch {}
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return stop;
  }
  function scanAlbum48(onResult) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const bmp = await createImageBitmap(f);
        const canvas = document.createElement('canvas'); canvas.width = bmp.width; canvas.height = bmp.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
        if ('BarcodeDetector' in window) {
          try { const d = new window.BarcodeDetector({ formats: ['qr_code'] }); const codes = await d.detect(bmp); if (codes && codes[0]) { onResult(codes[0].rawValue); return; } } catch {}
        }
        if (window.jsQR) { const img = ctx.getImageData(0, 0, canvas.width, canvas.height); const r = window.jsQR(img.data, img.width, img.height); if (r && r.data) { onResult(r.data); return; } }
        toast('图片里没识别到二维码');
      } catch { toast('图片识别失败'); }
    };
    inp.click();
  }
  async function handleScanResult48(raw) {
    let info;
    try { info = await api48('/api/qrcode/info?key=' + encodeURIComponent(raw)); }
    catch (e) { toast(e.message || '二维码无效'); return; }
    if (info.type === 'user_card') { if (typeof showProfile === 'function') showProfile(info.user.id); return; }
    if (info.type === 'group_invite') {
      const ok = await uiConfirm('要加入「' + (info.group.name || '') + '」吗？（验证消息发给群主，同意后入群）');
      if (!ok) return;
      let message = '';
      { const v = await uiPrompt('入群验证消息（发给群主）：'); if (v === null) return; message = v; }
      try { const r = await api48('/api/qrcode/group-join', { method: 'POST', body: { key: info.key, message } }); toast(r.msg || (r.joined ? '已加入群聊' : '已提交申请')); }
      catch (e) { toast(uiErrText38(e)); }
      return;
    }
    if (info.type === 'scan_login') {
      const ok = await uiConfirm('确认登录电脑端小聊吗？登录后电脑端将以你的账号进入。');
      if (!ok) return;
      try { await api48('/api/qrcode/login-confirm', { method: 'POST', body: { key: info.key } }); toast('已确认，电脑端即将登录'); }
      catch (e) { toast(uiErrText38(e)); }
      return;
    }
    if (info.type === 'pay_receive') { openPaySheet48(info); return; }
    if (info.type === 'pay_paycode') {
      // 付款码：仅认证商户可扫码扣款；普通用户看到的是防骗提示
      const amt = await uiPrompt('你是商户扫码收款：输入应收金额（元）', { def: '' });
      if (amt === null) return;
      const cents = Math.round(Number(amt) * 100);
      if (!cents || cents <= 0) return toast('金额不正确');
      try { const r = await api48('/api/pay/paycode-charge', { method: 'POST', body: { key: info.key, amount_cents: cents } }); toast('收款成功 ¥' + (r.amount_cents / 100).toFixed(2)); }
      catch (e) { toast(uiErrText38(e)); }
      return;
    }
    if (info.type === 'custom_link') {
      const ok = await uiConfirm('二维码指向链接：' + info.url + '，确认打开吗？');
      if (ok) window.open(info.url, '_blank', 'noopener,noreferrer');
      return;
    }
    toast('未知的二维码类型');
  }
  function openPaySheet48(info) {
    openSheet48('f48Pay', '扫码付款', '');
    const b = $48('f48PayBody');
    const fixed = info.fixed_amount_cents > 0;
    b.innerHTML = `
      <div class="f47-row" style="margin-top:14px"><div style="flex:1"><div class="f47-kv">收款方</div><b>${esc48(info.receiver ? info.receiver.username : '')}</b>${info.merchant ? '<div class="f47-kv">商户：' + esc48(info.shop_name || '') + '</div>' : ''}</div></div>
      ${fixed ? `<div class="f47-row"><div style="flex:1"><div class="f47-kv">固定金额</div><b style="font-size:19px">¥${(info.fixed_amount_cents / 100).toFixed(2)}</b></div></div>`
        : '<input class="f48-input" id="f48PayAmt" type="number" inputmode="decimal" placeholder="输入付款金额（元）">'}
      <input class="f48-input" id="f48PayRemark" placeholder="备注（可选）" maxlength="100">
      <button class="f47-btn" id="f48PayGo">付款</button>
      <div class="f47-note">付款走钱包账本，提交前需验证支付密码或扫脸；大额与异常扫码会触发风控二次核验。</div>`;
    $48('f48PayGo').onclick = () => {
      const amount_cents = fixed ? info.fixed_amount_cents : Math.round(Number($48('f48PayAmt').value) * 100);
      if (!amount_cents || amount_cents <= 0) return toast('请输入正确的金额');
      const remark = $48('f48PayRemark').value.trim();
      payPasswordModal(async (pin, fail) => {
        try {
          const r = await api48('/api/qrcode/pay-submit', { method: 'POST', body: { key: info.key, amount_cents, remark, payPassword: pin } });
          toast('支付成功 ¥' + (r.amount_cents / 100).toFixed(2));
          const sh = $48('f48Pay'); if (sh) sh.remove();
        } catch (e) { fail(e.message); }
      }, { title: '扫码付款', sub: '向 ' + (info.receiver ? info.receiver.username : '') + ' 付款 ¥' + (amount_cents / 100).toFixed(2), amount_cents }); // (29) 金额上下文：扫脸分档
    };
  }
  window.handleScanResult48 = handleScanResult48; // (37·R) 新扫码器对旧 XCQR 码复用同一解析/业务链
  window.openQrCenter48 = function () {
    openSheet48('f48Qr', '二维码与扫码支付', `
      <div class="f48-tabs" id="f48QrTabs">
        <button data-t="mine" class="on">我的二维码</button><button data-t="scan">扫一扫</button>
        <button data-t="paycode">付款码</button><button data-t="records">收付款记录</button><button data-t="manage">码管理</button>
      </div><div id="f48QrBody"></div>`);
    const body = $48('f48QrBody');
    $48('f48QrTabs').querySelectorAll('button').forEach(btn => btn.onclick = () => {
      $48('f48QrTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn));
      stopScan48(); tabQr48(btn.dataset.t, body);
    });
    tabQr48('mine', body);
  };
  async function tabQr48(tab, body) { if (!body || !body.isConnected) return;
    if (tab === 'mine') {
      body.innerHTML = `<div class="f48-tabs"><button id="f48GenUser" class="on">个人名片码</button><button id="f48GenRecv">收款码</button><button id="f48GenGroup">群邀请码</button></div><div id="f48GenBody"></div>`;
      const gb = $48('f48GenBody');
      const setOn = id => ['f48GenUser', 'f48GenRecv', 'f48GenGroup'].forEach(x => { const e = $48(x); if (e) e.classList.toggle('on', x === id); });
      $48('f48GenUser').onclick = async () => { setOn('f48GenUser'); try { const r = await api48('/api/qrcode/generate-user', { method: 'POST', body: {} }); if (!gb.isConnected) return; gb.innerHTML = '<div class="f48-qrbox"><canvas id="f48QrCv"></canvas><div class="f47-sub">个人名片码 · 永久有效 · 重新生成即作废旧码</div></div>'; drawQr48($48('f48QrCv'), r.payload); } catch (e) { toast(uiErrText38(e)); } };
      $48('f48GenRecv').onclick = async () => {
        setOn('f48GenRecv');
        gb.innerHTML = `<input class="f48-input" id="f48RecvAmt" type="number" inputmode="decimal" placeholder="固定金额（元，可空=任意金额）">
          <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="f48RecvMer"> 商户收款码（需已通过审核的店铺）</label>
          <button class="f47-btn" id="f48RecvGo">生成收款码</button><div id="f48RecvOut"></div>`;
        $48('f48RecvGo').onclick = async () => {
          try {
            const amt = Math.round(Number($48('f48RecvAmt').value || 0) * 100);
            const r = await api48('/api/qrcode/generate-receive', { method: 'POST', body: { fixed_amount_cents: amt, merchant: $48('f48RecvMer').checked } });
            $48('f48RecvOut').innerHTML = '<div class="f48-qrbox"><canvas id="f48QrCv2"></canvas><div class="f47-sub">' + (r.merchant ? '商户收款码' : '个人收款码') + (r.fixed_amount_cents ? ' · 固定 ¥' + (r.fixed_amount_cents / 100).toFixed(2) : ' · 任意金额') + ' · 长期有效</div></div>';
            drawQr48($48('f48QrCv2'), r.payload);
          } catch (e) { toast(uiErrText38(e)); }
        };
      };
      $48('f48GenGroup').onclick = async () => {
        setOn('f48GenGroup');
        const groups = (typeof conversations !== 'undefined' ? conversations : []).filter(c => c.kind === 'group');
        gb.innerHTML = groups.length ? `<div class="f47-sub" style="text-align:left">选一个你管理的群（与群设置里的二维码是同一张码、同一有效期）：</div>` +
          groups.map(g => `<div class="f47-row"><div style="flex:1"><b>${esc48(g.name || '')}</b></div>
            <select id="f48GrpExp${g.id}" style="padding:7px;border-radius:9px;border:1px solid rgba(0,0,0,.12)"><option value="7d">7 天</option><option value="24h">24 小时</option><option value="permanent">永久</option><option value="once">单次</option></select>
            <button class="f47-btn" style="width:auto;margin:0;padding:8px 14px" onclick="genGroupQr48(${g.id})">生成</button></div>`).join('') + '<div id="f48GrpOut"></div>'
          : '<div class="f47-sub" style="margin-top:14px">你还没有群聊</div>';
      };
      $48('f48GenUser').click();
      return;
    }
    if (tab === 'scan') {
      body.innerHTML = `<div class="f48-scanwrap"><video id="f48ScanVideo" playsinline muted></video><div class="f48-scanframe"></div></div>
        <div class="f47-sub" id="f48ScanTip">正在打开摄像头…（浏览器支持时优先系统级解码，否则用内置解码库）</div>
        <div style="display:flex;gap:8px"><button class="f47-btn ghost" id="f48ScanAlbum" style="flex:1">从相册选图</button>
        <button class="f47-btn ghost" id="f48ScanManual" style="flex:1">手动输入</button></div>`;
      try {
        await startScan48($48('f48ScanVideo'), raw => { stopScan48(); handleScanResult48(raw); });
        $48('f48ScanTip').textContent = '将二维码放入框内即可自动识别';
      } catch { $48('f48ScanTip').textContent = '无法使用摄像头（未授权或设备不支持），可用相册选图或手动输入'; }
      $48('f48ScanAlbum').onclick = () => scanAlbum48(raw => { stopScan48(); handleScanResult48(raw); });
      $48('f48ScanManual').onclick = async () => { const v = await uiPrompt('粘贴二维码内容或 key：'); if (v) { stopScan48(); handleScanResult48(v.trim()); } };
      return;
    }
    if (tab === 'paycode') {
      body.innerHTML = '<div class="f47-sub" style="margin-top:14px">加载中…</div>';
      try {
        const r = await api48('/api/qrcode/generate-paycode', { method: 'POST', body: {} });
        let left = r.expires_in;
        body.innerHTML = `<div class="f48-qrbox"><canvas id="f48PayCv"></canvas>
          <div class="f47-sub">动态付款码 · <b id="f48PayLeft">${left}</b> 秒后刷新 · 仅供认证商户扫码扣款<br>请勿截图发送给他人（截图同样有效且只能用一次）</div></div>`;
        drawQr48($48('f48PayCv'), r.payload);
        const iv = setInterval(() => {
          if (!$48('f48PayCv')) { clearInterval(iv); return; }
          left--; const el = $48('f48PayLeft'); if (el) el.textContent = Math.max(0, left);
          if (left <= 0) { clearInterval(iv); if ($48('f48QrBody')) tabQr48('paycode', $48('f48QrBody')); }
        }, 1000);
      } catch (e) { body.innerHTML = '<div class="f47-sub" style="margin-top:14px">' + esc48(e.message) + '</div>'; }
      return;
    }
    if (tab === 'records') {
      body.innerHTML = '<div class="f47-sub" style="margin-top:14px">加载中…</div>';
      try {
        const [pay, recv] = await Promise.all([api48('/api/pay/order-list?type=pay'), api48('/api/pay/order-list?type=receive')]);
        const row = (o, dir) => `<div class="f47-row"><div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600">${dir} ¥${(o.amount_cents / 100).toFixed(2)} <span class="f47-kv">${esc48(o.other_name || '')}</span></div>
          <div class="f47-kv">${new Date(o.created_at).toLocaleString()} · ${ { success: '成功', pending: '待支付', failed: '失败', refunded: '已退款', closed_timeout: '超时关闭' }[o.status] || o.status}${o.fee_cents ? ' · 手续费 ¥' + (o.fee_cents / 100).toFixed(2) : ''}</div></div>
          ${o.status === 'success' ? `<button class="f47-btn ghost" style="width:auto;margin:0;padding:7px 12px" onclick="applyRefund48(${o.id})">申请退款</button>` : ''}</div>`;
        body.innerHTML = '<div style="font-weight:700;margin-top:12px">我付出的</div>' + (pay.map(o => row(o, '−')).join('') || '<div class="f47-sub">暂无</div>')
          + '<div style="font-weight:700;margin-top:16px">我收到的</div>' + (recv.map(o => row(o, '+')).join('') || '<div class="f47-sub">暂无</div>')
          + '<div class="f47-note">退款需管理员审核，通过后原路退回付款方钱包。</div>';
      } catch (e) { body.innerHTML = '<div class="f47-sub" style="margin-top:14px">' + esc48(e.message) + '</div>'; }
      return;
    }
    if (tab === 'manage') {
      body.innerHTML = '<div class="f47-sub" style="margin-top:14px">加载中…</div>';
      try {
        const list = await api48('/api/qrcode/mine');
        const TN = { user_card: '个人名片', group_invite: '群邀请', scan_login: '登录码', pay_receive: '收款码', pay_paycode: '付款码', custom_link: '链接码' };
        body.innerHTML = list.map(q => `<div class="f47-row"><div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600">${TN[q.type] || q.type}</div>
          <div class="f47-kv">${new Date(q.created_at).toLocaleString()} · ${q.status === 'active' ? (q.expire_at && q.expire_at < Date.now() ? '已过期' : '有效') : '已作废'}${q.expire_at ? ' · 到期 ' + new Date(q.expire_at).toLocaleString() : ' · 长期'}</div></div>
          ${q.status === 'active' ? `<button class="f47-btn ghost" style="width:auto;margin:0;padding:7px 12px" data-xcarg1="${esc(q.code_key)}" onclick="revokeQr48(this.dataset.xcarg1)">作废</button>` : ''}</div>`).join('') || '<div class="f47-sub">还没有生成过二维码</div>';
      } catch (e) { body.innerHTML = '<div class="f47-sub" style="margin-top:14px">' + esc48(e.message) + '</div>'; }
      return;
    }
  }
  window.genGroupQr48 = async function (gid) {
    try {
      const exp = ($48('f48GrpExp' + gid) || {}).value || '7d';
      const r = await api48('/api/qrcode/generate-group', { method: 'POST', body: { groupId: gid, expire: exp } });
      $48('f48GrpOut').innerHTML = '<div class="f48-qrbox"><canvas id="f48GrpCv"></canvas><div class="f47-sub">群邀请码 · ' + (r.expire_at ? '到期 ' + new Date(r.expire_at).toLocaleString() : '永久') + (r.once_only ? ' · 单次有效' : '') + '</div></div>';
      drawQr48($48('f48GrpCv'), r.payload);
    } catch (e) { toast(uiErrText38(e)); }
  };
  window.applyRefund48 = async function (orderId) {
    const reason = await uiPrompt('退款原因（可选）：');
    if (reason === null) return;
    try { const r = await api48('/api/pay/refund-apply', { method: 'POST', body: { orderId, reason } }); toast(r.msg || '已提交'); }
    catch (e) { toast(uiErrText38(e)); }
  };
  window.revokeQr48 = async function (key) {
    const ok = await uiConfirm('作废后这个码立即失效，确认吗？');
    if (!ok) return;
    try { await api48('/api/qrcode/revoke', { method: 'POST', body: { key } }); toast('已作废'); if ($48('f48QrBody')) tabQr48('manage', $48('f48QrBody')); }
    catch (e) { toast(uiErrText38(e)); }
  };

  /* ================= 邮箱（模块8） ================= */
  window.openEmailSettings48 = async function () {
    openSheet48('f48Email', '邮箱绑定与安全通知', '<div class="f47-sub" style="margin-top:16px">加载中…</div>');
    const body = $48('f48EmailBody');
    let info;
    try { info = await api48('/api/account/email-info'); } catch (e) { if(body) body.innerHTML = '<div class="f47-sub" style="margin-top:16px">' + esc48(e.message) + '</div>'; return; }
    const render = () => {
      if (!body || !body.isConnected) return;
      body.innerHTML = `
        <div class="f47-row" style="margin-top:14px"><div style="flex:1"><div class="f47-kv">绑定邮箱</div><b>${info.email ? esc48(info.email) : '未绑定'}</b></div><b style="color:${info.verified ? '#26b46e' : '#9aa0a8'}">${info.email ? (info.verified ? '已验证' : '未验证') : ''}</b></div>
        ${info.email ? '' : `<input class="f48-input" id="f48EmAddr" type="email" placeholder="输入邮箱地址">
        <div class="f48-code-row"><input class="f48-input" id="f48EmCode" placeholder="6 位验证码" maxlength="6" inputmode="numeric"><button id="f48EmSend">发送验证码</button></div>
        <button class="f47-btn" id="f48EmBind">绑定邮箱</button>`}
        ${info.email ? `<button class="f47-btn ghost" id="f48EmChange">更换邮箱</button>
        <button class="f47-btn ghost" id="f48EmUnbind">解绑邮箱</button>
        <div id="f48EmChangeBox"></div>` : ''}
        <div class="f47-row"><div style="flex:1"><div style="font-size:14.5px;font-weight:600">安全通知邮件</div><div class="f47-kv">异地登录 / 改密 / 换绑等通知（支付风险通知强制发送，不受此开关影响）</div></div>
        <input type="checkbox" class="ios-sw" id="f48EmNotice" ${info.notice ? 'checked' : ''}></div>
        ${info.smtp_configured ? '' : '<div class="f47-note">站点邮件服务未配置：验证码会进入后台待发送队列，由站长转达（不会假装已发送）。</div>'}
        <div class="f47-note">绑定后可用邮箱+密码登录，也可在登录页用邮箱找回密码。临时/一次性邮箱域名会被拒绝。</div>`;
      const send = $48('f48EmSend');
      if (send) send.onclick = async () => {
        const email = $48('f48EmAddr').value.trim();
        send.disabled = true;
        try { const r = await api48('/api/account/email/send-code', { method: 'POST', body: { email, purpose: info.email ? 'change' : 'bind' } }); toast(r.msg); }
        catch (e) { toast(uiErrText38(e)); }
        setTimeout(() => { send.disabled = false; }, 3000);
      };
      const bind = $48('f48EmBind');
      if (bind) bind.onclick = async () => {
        try { const r = await api48('/api/account/email/bind', { method: 'POST', body: { email: $48('f48EmAddr').value.trim(), code: $48('f48EmCode').value.trim() } }); toast('绑定成功：' + r.email); if(window.xc168RefreshBindCard)window.xc168RefreshBindCard(true); info = await api48('/api/account/email-info'); render(); }
        catch (e) { toast(uiErrText38(e)); }
      };
      const notice = $48('f48EmNotice');
      if (notice) notice.onchange = async () => { try { await api48('/api/account/email/notice', { method: 'POST', body: { on: notice.checked } }); toast(notice.checked ? '通知已开启' : '通知已关闭（支付风险通知仍会发送）'); } catch (e) { toast(uiErrText38(e)); notice.checked = !notice.checked; } };
      const chg = $48('f48EmChange');
      if (chg) chg.onclick = () => {
        $48('f48EmChangeBox').innerHTML = `<input class="f48-input" id="f48EmPw" type="password" placeholder="先验证登录密码">
          <input class="f48-input" id="f48EmNew" type="email" placeholder="新邮箱地址">
          <div class="f48-code-row"><input class="f48-input" id="f48EmNewCode" placeholder="新邮箱验证码" maxlength="6" inputmode="numeric"><button id="f48EmNewSend">发送验证码</button></div>
          <button class="f47-btn" id="f48EmNewGo">确认换绑</button>`;
        $48('f48EmNewSend').onclick = async () => {
          try { const r = await api48('/api/account/email/send-code', { method: 'POST', body: { email: $48('f48EmNew').value.trim(), purpose: 'change' } }); toast(r.msg); }
          catch (e) { toast(uiErrText38(e)); }
        };
        $48('f48EmNewGo').onclick = async () => {
          try { await api48('/api/account/email/change', { method: 'POST', body: { password: $48('f48EmPw').value, email: $48('f48EmNew').value.trim(), code: $48('f48EmNewCode').value.trim() } }); toast('换绑成功'); if(window.xc168RefreshBindCard)window.xc168RefreshBindCard(true); info = await api48('/api/account/email-info'); render(); }
          catch (e) { toast(uiErrText38(e)); }
        };
      };
      const unb = $48('f48EmUnbind');
      if (unb) unb.onclick = async () => {
        const pw = await pinPadAskSafe48();
        if (pw === null) return;
        try { const r = await api48('/api/account/email/unbind', { method: 'POST', body: { password: pw } }); toast('已解绑'); if(window.xc168RefreshBindCard)window.xc168RefreshBindCard(true); info = await api48('/api/account/email-info'); render(); }
        catch (e) { toast(uiErrText38(e)); }
      };
    };
    render();
  };
  // 解绑要的是登录密码（不是支付密码盘）——用统一输入弹窗收，避免误用 PIN 盘
  function pinPadAskSafe48() { return uiPrompt('输入登录密码以确认解绑：', {}); }

  /* ---- 登录页：忘记密码（邮箱找回） ---- */
  function openForgot48() {
    openSheet48('f48Forgot', '忘记密码', `
      <div class="f47-sub" style="text-align:left;margin-top:12px">用绑定邮箱找回：发送重置验证码（10 分钟有效、用后作废），重置成功后所有设备的旧登录全部失效。</div>
      <input class="f48-input" id="f48FgEmail" type="email" placeholder="绑定的邮箱">
      <div class="f48-code-row"><input class="f48-input" id="f48FgCode" placeholder="重置验证码" maxlength="6" inputmode="numeric"><button id="f48FgSend">发送验证码</button></div>
      <input class="f48-input" id="f48FgPw" type="password" placeholder="新密码（至少 8 位，含字母和数字）">
      <button class="f47-btn" id="f48FgGo">重置密码</button>
      <div id="f48FgMsg" class="f47-sub"></div>`);
    $48('f48FgSend').onclick = async () => {
      try { const r = await api48('/api/account/email/send-code', { method: 'POST', body: { email: $48('f48FgEmail').value.trim(), purpose: 'reset' } }); $48('f48FgMsg').textContent = r.msg; }
      catch (e) { $48('f48FgMsg').textContent = uiErrText38(e); }
    };
    $48('f48FgGo').onclick = async () => {
      try {
        const r = await api48('/api/account/email/reset', { method: 'POST', body: { email: $48('f48FgEmail').value.trim(), code: $48('f48FgCode').value.trim(), newPassword: $48('f48FgPw').value } });
        toast(r.msg); const sh = $48('f48Forgot'); if (sh) sh.remove();
      } catch (e) { $48('f48FgMsg').textContent = uiErrText38(e); }
    };
  }
  /* ---- 登录页：扫码登录（本页出码，手机端确认，轮询拿令牌） ---- */
  function openScanLogin48() {
    openSheet48('f48ScanLogin', '扫码登录', '<div class="f47-sub" style="margin-top:16px">正在生成登录码…</div>');
    const body = $48('f48ScanLoginBody');
    let timer = null;
    const stop = () => { if (timer) clearInterval(timer); };
    new MutationObserver(() => { if (!$48('f48ScanLogin')) stop(); }).observe(document.body, { childList: true });
    (async () => {
      try {
        const r = await fetch('/api/qrcode/generate-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(x => x.json());
        if (!r.ok) throw new Error(r.msg || '生成失败');
        body.innerHTML = `<div class="f48-qrbox"><canvas id="f48SlCv"></canvas>
          <div class="f47-sub">用已登录小聊的手机扫一扫确认登录<br>登录码 ${r.expires_in} 秒内有效且只能用一次</div></div>`;
        drawQr48($48('f48SlCv'), r.payload);
        timer = setInterval(async () => {
          try {
            const s = await fetch('/api/qrcode/login-status?key=' + encodeURIComponent(r.key) + '&poll_secret=' + encodeURIComponent(r.poll_secret || '')).then(x => x.json());
            if (s.status === 'confirmed' && s.token) {
              stop();
              toast('登录成功');
              const sh = $48('f48ScanLogin'); if (sh) sh.remove();
              if (window.__xcFinishLogin) await window.__xcFinishLogin(s);
            } else if (s.status === 'expired') { stop(); body.innerHTML = '<div class="f47-sub" style="margin-top:16px">登录码已过期，请重新打开本页</div>'; }
          } catch {}
        }, 2000);
      } catch (e) { body.innerHTML = '<div class="f47-sub" style="margin-top:16px">' + esc48(e.message) + '</div>'; }
    })();
  }
  /* ---- 注册页：邮箱注册（可选） ---- */
  let emailRegOn = false;
  function injectAuthExtras48() {
    const forgot = $48('lnkForgot48'); if (forgot) forgot.onclick = openForgot48;
    const scan = $48('lnkScanLogin48'); if (scan) scan.onclick = openScanLogin48;
    const shell = document.querySelector('.auth-shell2');
    if (shell && !$48('f48EmailRegBox')) {
      const box = document.createElement('div');
      box.id = 'f48EmailRegBox'; box.style.display = 'none';
      box.innerHTML = `<label style="display:flex;gap:8px;align-items:center;font-size:13.5px;color:#555;margin:10px 0 2px"><input type="checkbox" id="f48UseEmailReg"> 使用邮箱注册（账号名可留空，自动生成）</label>
        <div id="f48EmailRegFields" style="display:none">
          <input class="f48-input" id="f48RegEmail" type="email" placeholder="邮箱地址" style="margin-top:6px">
          <div class="f48-code-row"><input class="f48-input" id="f48RegCode" placeholder="邮箱验证码" maxlength="6" inputmode="numeric"><button id="f48RegSend" type="button">发送验证码</button></div>
        </div>`;
      const foot = shell.querySelector('.auth-foot');
      shell.insertBefore(box, foot || null);
      $48('f48UseEmailReg').onchange = e => { emailRegOn = e.target.checked; $48('f48EmailRegFields').style.display = emailRegOn ? '' : 'none'; };
      $48('f48RegSend').onclick = async () => {
        try { const r = await api48('/api/account/email/send-code', { method: 'POST', body: { email: $48('f48RegEmail').value.trim(), purpose: 'register' } }); toast(r.msg); }
        catch (e) { toast(uiErrText38(e)); }
      };
      // 包装提交：邮箱注册模式走带邮箱的注册请求，其余情况交还原有处理器
      const btn = $48('authSubmit');
      const orig = btn.onclick;
      btn.onclick = async ev => {
        if (!(emailRegOn && typeof authMode !== 'undefined' && authMode === 'register')) return orig && orig(ev);
        const account = $48('authAccount').value.trim(), password = $48('authPassword').value;
        btn.disabled = true;
        try {
          const d = await api48('/api/auth/register', { method: 'POST', body: { account, password, channel: (window.__XC_VERSION__ && window.__XC_VERSION__.inApp) ? 'apk' : 'email', device_fp: window.__xcDeviceFp ? window.__xcDeviceFp() : '', email: $48('f48RegEmail').value.trim(), emailCode: $48('f48RegCode').value.trim() } });
          if (window.__xcFinishLogin) await window.__xcFinishLogin(d, true);
        } catch (e) { $48('authMsg').textContent = uiErrText38(e); }
        finally { btn.disabled = false; }
      };
    }
    // 注册/登录切换时控制邮箱注册框显隐
    const syncMode = () => { const box = $48('f48EmailRegBox'); if (box) box.style.display = (typeof authMode !== 'undefined' && authMode === 'register') ? '' : 'none'; };
    const tl = $48('tabLogin'), tr = $48('tabRegister');
    if (tl) tl.addEventListener('click', () => setTimeout(syncMode, 0));
    if (tr) tr.addEventListener('click', () => setTimeout(syncMode, 0));
    syncMode();
  }

  /* ---- 安全管家加「Web 脚本防护状态」行（真实数据 /api/sec24/webshield） ---- */
  if (typeof window.openSecurityGuard47 === 'function') {
    const _guard = window.openSecurityGuard47;
    window.openSecurityGuard47 = async function () {
      await _guard();
      const t0 = Date.now();
      const iv = setInterval(async () => {
        const body = $48('f47GuardBody');
        if (!body || Date.now() - t0 > 4000) { clearInterval(iv); return; }
        if ($48('f48ShieldRow')) { clearInterval(iv); return; }
        if (!body.querySelector('.f47-row')) return;
        clearInterval(iv);
        try {
          const w = await api48('/api/sec24/webshield');
          const div = document.createElement('div');
          div.id = 'f48ShieldRow';
          div.innerHTML = `<div style="font-weight:700;margin-top:16px">Web 脚本防护</div>
            <div class="f47-row"><div style="flex:1"><div class="f47-kv">XSS 内容筛查</div><b style="color:${w.xss_filter ? '#26b46e' : '#e8930c'}">${w.xss_filter ? '已开启（消息/动态/留言/资料全覆盖）' : '已由管理员关闭'}</b></div><div class="f47-kv">处置：${ { alert: '仅告警', block: '拦截', block_mute: '拦截+禁言' }[w.xss_action] || w.xss_action}</div></div>
            <div class="f47-row"><div style="flex:1"><div class="f47-kv">蠕虫行为风控</div><b style="color:${w.worm_guard ? '#26b46e' : '#e8930c'}">${w.worm_guard ? '已开启' : '已关闭'}</b></div><div class="f47-kv">CSRF 同源校验：常开</div></div>
            <div class="f47-row"><div style="flex:1"><div class="f47-kv">我今天被拦截的危险内容</div><b>${w.my_blocked_today} 条</b></div>${w.muted ? '<b style="color:#e5484d">当前被禁言中</b>' : ''}</div>
            <div class="f47-note">${esc48(w.note || '')}</div>`;
          body.appendChild(div);
        } catch {}
      }, 250);
    };
  }

  /* ---- 设置页注入：二维码中心 + 邮箱 ---- */
  function injectSettings48() {
    const page = $48('pageSettingsDetail');
    if (!page || $48('f48SetSection')) return;
    const sec = document.createElement('div');
    sec.className = 'set-section'; sec.id = 'f48SetSection'; sec.setAttribute('data-set-group', '');
    sec.innerHTML = `<div class="set-sec-title">扫码与邮箱</div>
      <div class="wx-cell" onclick="openQrCenter48()"><span class="wx-cell-label">二维码与扫码支付</span><span class="wx-arrow">›</span></div>
      <div class="wx-cell" onclick="openEmailSettings48()"><span class="wx-cell-label">邮箱绑定与安全通知</span><span class="wx-arrow">›</span></div>`;
    page.appendChild(sec);
  }
  document.addEventListener('DOMContentLoaded', () => { setTimeout(injectSettings48, 1200); setTimeout(injectAuthExtras48, 300); });
  setTimeout(injectSettings48, 3000);
  setTimeout(injectAuthExtras48, 600);
})();
