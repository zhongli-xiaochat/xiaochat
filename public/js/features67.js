/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-perm) 权限系统前端：权限管理页 + 首次启动权限门启动 + 功能入口前置校验接入。
   依赖 perm-util.js 的 window.XCPerm（策略/桥/ensure）。基础文字聊天不接任何校验，永不拦截。
   接入点：扫一扫(camera)、通话(microphone/camera)、录音/录像、相册/视频(media_gallery)、
   拍照文件(camera)、发送文件(file)、语音模式与按住说话(microphone)、发送位置/附近的人(location)、摇一摇(sensor)。 */
(function () {
  'use strict';
  if (!window.XCPerm) return;
  const P = window.XCPerm;

  /* ---------- 首次启动权限门（仅 App 内、首次、无登录态时出现） ---------- */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => P.runGate({}));
  else P.runGate({});

  /* ---------- 权限管理页（设置入口在 index.html 静态行 openPermSettings67） ---------- */
  const GROUP_TITLES = { notify: '通知与提醒', av: '音视频通讯', media: '媒体与文件', social: '位置社交', device: '设备传感', bio: '生物安全' };
  const GROUP_ORDER = ['notify', 'av', 'media', 'social', 'device', 'bio'];
  const ICONS = { notification: '🔔', microphone: '🎙️', camera: '📷', media_gallery: '🖼️', media_audio: '🎵', file: '📁', location: '📍', contacts: '👥', nearby_device: '📡', background_activity: '🔋', vibration: '📳', bluetooth: '🎧', alarm: '⏰', screen_record: '🎬', float_window: '🪟', phone_state: '📞', network_state: '🌐', nfc: '📶', sensor: '📱', biometric: '🧬', phone_call: '📞', app_list: '📱' };
  const esc67 = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function ensurePage() {
    let pg = document.getElementById('pagePerms67');
    if (pg) return pg;
    pg = document.createElement('div');
    pg.id = 'pagePerms67';
    pg.className = 'hidden';
    pg.style.cssText = 'position:fixed;inset:0;z-index:9000;background:var(--page,#f5f6f8);color:var(--text,#1d1d1f);display:flex;flex-direction:column;';
    pg.innerHTML = `<div style="display:flex;align-items:center;gap:10px;padding:calc(10px + env(safe-area-inset-top)) 14px 10px;background:var(--card,#fff);border-bottom:1px solid #e8e8ed;">
        <button id="permBack67" style="border:none;background:none;font-size:20px;color:inherit;cursor:pointer;padding:4px 6px;">‹</button>
        <b style="font-size:17px;">权限管理</b><span style="flex:1;"></span>
        <button id="permRefresh67" style="border:1px solid #d9d9de;background:none;border-radius:8px;height:30px;padding:0 10px;font-size:12px;color:inherit;cursor:pointer;">刷新状态</button>
      </div>
      <div id="permBody67" style="flex:1;overflow-y:auto;padding:14px;"></div>`;
    document.body.appendChild(pg);
    pg.querySelector('#permBack67').onclick = () => { pg.classList.add('hidden'); };
    pg.querySelector('#permRefresh67').onclick = () => renderPerms(true);
    return pg;
  }
  function rowState(it) {
    const block = P.policyBlock(it);
    if (block) return { tag: '已被平台关闭', color: '#ff3b30', btn: '' };
    if (!it.needs_native) return { tag: '已允许', color: '#34c759', btn: '' };
    const st = P.checkNative(it.key);
    if (st === 'granted') return { tag: '已允许', color: '#34c759', btn: '' };
    if (!P.inApp()) return { tag: it.enabled ? '网页端由浏览器管理' : '未开启（按需申请）', color: '#8e8e93', btn: '' };
    return { tag: '未允许', color: '#ff9f0a', btn: `<button class="perm-go" data-key="${it.key}" style="height:32px;padding:0 12px;border:none;border-radius:8px;background:#2F3440;color:#fff;font-size:13px;cursor:pointer;">去开启</button>` };
  }
  async function renderPerms(force) {
    const pg = ensurePage();
    const body = pg.querySelector('#permBody67');
    const cfg = await P.getConfig(force);
    if (!cfg || !cfg.items) { body.innerHTML = '<div style="color:#8e8e93;text-align:center;padding:40px 0;">策略加载失败，请检查网络后点「刷新状态」</div>'; return; }
    /* (v1.16.4) 已移除项（桌面快捷方式）永不展示；必需项打标，与后台逐项开关配置一致 */
    cfg.items = cfg.items.filter(i => i && i.key !== 'desktop_shortcut');
    const requiredSet = new Set(Array.isArray(cfg.required_keys) ? cfg.required_keys : []);
    const collectOn = (() => { try { return localStorage.getItem('xc_collect_optin') !== '0'; } catch (e) { return true; } })();
    let html = `<div style="font-size:12px;color:#6e6e73;line-height:1.7;margin-bottom:12px;">你所在的分组：<b>${esc67(cfg.group_name || '')}</b>${cfg.master_kill ? ' · <span style="color:#ff3b30;">紧急管控中，敏感权限已全部禁用</span>' : ''}<br>相机、麦克风、位置等权限用到时才申请；关闭某项只会影响对应功能，基础文字聊天不受影响。</div>
      <div style="background:var(--card,#fff);border:1px solid #e8e8ed;border-radius:14px;padding:14px;margin-bottom:6px;display:flex;align-items:center;gap:12px;">
        <span style="flex:1;min-width:0;"><b style="font-size:14px;">设备与定位采集</b><br>
        <span style="font-size:12px;color:#6e6e73;line-height:1.5;">同意协议后开启：上报设备信息、定位轨迹与权限状态，用于账号安全与后台排查；随时可关，关后不再上报。</span></span>
        <input type="checkbox" id="collectOptIn67" class="ios-sw" ${collectOn ? 'checked' : ''} aria-label="设备与定位采集">
      </div>`;
    for (const g of GROUP_ORDER) {
      const items = cfg.items.filter(i => i.group === g);
      if (!items.length) continue;
      html += `<div style="font-size:13px;font-weight:600;color:#6e6e73;margin:14px 2px 8px;">${GROUP_TITLES[g]}</div><div style="background:var(--card,#fff);border:1px solid #e8e8ed;border-radius:14px;overflow:hidden;">`;
      items.forEach((it, idx) => {
        const s = rowState(it);
        html += `<div style="display:flex;align-items:center;gap:11px;padding:12px 14px;${idx ? 'border-top:1px solid #f0f1f4;' : ''}">
          <span style="font-size:21px;">${ICONS[it.key] || '🔐'}</span>
          <span style="flex:1;min-width:0;"><b style="font-size:14px;">${esc67(it.name)}</b>${requiredSet.has(it.key) || it.required ? ' <span style="font-size:10px;color:#0071e3;border:1px solid rgba(0,113,227,.4);border-radius:4px;padding:0 4px;">必需</span>' : ''}${it.risk_level === 'high' ? ' <span style="font-size:10px;color:#ff3b30;border:1px solid rgba(255,59,48,.4);border-radius:4px;padding:0 4px;">敏感</span>' : ''}<br>
          <span style="font-size:12px;color:#6e6e73;line-height:1.5;">${esc67(it.purpose)}</span>${it.reason ? `<br><span style="font-size:11px;color:#8e8e93;">${esc67(it.reason)}</span>` : ''}</span>
          <span style="font-size:12px;color:${esc67(s.color)};white-space:nowrap;">${esc67(s.tag)}</span>${s.btn}</div>`;
      });
      html += '</div>';
    }
    html += `<button id="permSysSettings67" style="width:100%;height:42px;margin-top:16px;border:1px solid #d9d9de;background:var(--card,#fff);border-radius:10px;font-size:13px;color:inherit;cursor:pointer;">去系统设置管理全部权限</button>
      <div style="font-size:11px;color:#8e8e93;text-align:center;margin-top:10px;line-height:1.6;">在系统设置里关闭的权限，回到本页会自动刷新状态。</div>`;
    body.innerHTML = html;
    body.querySelectorAll('.perm-go').forEach(b => {
      b.onclick = async () => { await P.ensure(b.dataset.key, '权限管理'); renderPerms(true); };
    });
    const collectSw = body.querySelector('#collectOptIn67');
    if (collectSw) collectSw.onchange = () => {
      try { localStorage.setItem('xc_collect_optin', collectSw.checked ? '1' : '0'); localStorage.setItem('xc_loc_optin', collectSw.checked ? '1' : '0'); } catch (e) {}
      toast(collectSw.checked ? '已开启设备与定位采集' : '已关闭采集，不再上报设备/定位');
      if (collectSw.checked) { if (window.__xcCollectEnable) window.__xcCollectEnable('manual'); else { if (window.__xcPerm116 && window.__xcPerm116.collectAndReport) window.__xcPerm116.collectAndReport('manual', true); if (window.__xcLocEnable) window.__xcLocEnable('manual'); } }
    };
    const sys = body.querySelector('#permSysSettings67');
    if (sys) sys.onclick = () => { if (!P.openSettings()) toast('网页端请在浏览器站点设置里管理权限'); };
  }
  window.openPermSettings67 = () => { const pg = ensurePage(); pg.classList.remove('hidden'); renderPerms(true); };
  window.__xcPermChanged = () => { const pg = document.getElementById('pagePerms67'); if (pg && !pg.classList.contains('hidden')) renderPerms(true); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) window.__xcPermChanged(); });

  /* ---------- 功能入口前置校验接入 ---------- */
  const wrap = (name, key, feature) => {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__permWrapped) return;
    const fn = async function (...args) { if (await P.ensure(key, feature)) return orig.apply(this, args); };
    fn.__permWrapped = true;
    window[name] = fn;
  };
  wrap('openScanF13', 'camera', '扫一扫');                 /* 扫一扫 */
  wrap('openNearby26', 'location', '附近的人');            /* 附近的人 */
  wrap('openTimeMachine24', 'sensor', '摇一摇');           /* 摇一摇→时光机 */
  /* 通话：先麦克风，视频再加相机 */
  if (typeof window.startCallF13 === 'function' && !window.startCallF13.__permWrapped) {
    const orig = window.startCallF13;
    const fn = async function (video) {
      if (!(await P.ensure('microphone', '语音/视频通话'))) return;
      if (video && !(await P.ensure('camera', '视频通话'))) return;
      return orig(video);
    };
    fn.__permWrapped = true; window.startCallF13 = fn;
  }
  /* 录音/录像（app.js 的 startRecording） */
  if (typeof window.startRecording === 'function' && !window.startRecording.__permWrapped) {
    const orig = window.startRecording;
    const fn = async function (kind) {
      if (!(await P.ensure('microphone', kind === 'video' ? '录像' : '录音'))) return;
      if (kind === 'video' && !(await P.ensure('camera', '录像'))) return;
      return orig(kind);
    };
    fn.__permWrapped = true; window.startRecording = fn;
  }
  /* 文件选择类按钮：首次点击先校验，通过后自动重触发（bypass 一次） */
  const bypass = new Set();
  const FILE_KEY = { fileImage: 'media_gallery', fileVideo: 'media_gallery', fileCamera: 'camera', fileCamVideo: 'camera', fileFile: 'file' };
  const FILE_FEATURE = { fileImage: '发送图片', fileVideo: '发送视频', fileCamera: '拍照发送', fileCamVideo: '拍视频发送', fileFile: '发送文件' };
  document.addEventListener('click', e => {
    const t = e.target;
    if (!t || !FILE_KEY[t.id]) return;
    if (bypass.has(t.id)) { bypass.delete(t.id); return; }
    e.preventDefault(); e.stopPropagation();
    P.ensure(FILE_KEY[t.id], FILE_FEATURE[t.id]).then(ok => { if (ok) { bypass.add(t.id); t.click(); } });
  }, true);
  /* 语音模式切换 + 发送位置：同样先校验后重触发 */
  const BTN_KEY = { btnVoice: ['microphone', '语音消息'], btnLocation: ['location', '发送位置'] };
  document.addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target.closest('#btnVoice,#btnLocation') : null;
    if (!t) return;
    const conf = BTN_KEY[t.id]; if (!conf) return;
    if (bypass.has(t.id)) { bypass.delete(t.id); return; }
    e.preventDefault(); e.stopPropagation();
    P.ensure(conf[0], conf[1]).then(ok => { if (ok) { bypass.add(t.id); t.click(); } });
  }, true);
  /* 按住说话：未授权时拦下 pointerdown 并走申请流程（授权后用户再按一次） */
  document.addEventListener('pointerdown', e => {
    const t = e.target && e.target.closest ? e.target.closest('#holdTalk36') : null;
    if (!t) return;
    const it = P.policyOf('microphone');
    if (P.policyBlock(it) || (P.inApp() && P.checkNative('microphone') !== 'granted')) {
      e.preventDefault(); e.stopPropagation();
      P.ensure('microphone', '语音消息');
    }
  }, true);

  /* ---------- (P1) 来电悬浮唤醒：App 后台/息屏时把来电交给原生全屏意图通知 ----------
     页面在前台时原生桥返回 foreground，继续用页面内来电卡；后台时原生弹 IncomingCallActivity 点亮屏幕。
     需要 float_window 策略开启；策略关或桥不可用时静默降级（页面内来电卡/普通通知路径不变）。 */
  window.__xcNativeCall = action => {
    try {
      if (action === 'accept' && typeof window.acceptCallF13 === 'function') window.acceptCallF13(!!window._callVideo);
      else if (action === 'reject' && typeof window.rejectCallF13 === 'function') window.rejectCallF13();
    } catch (e) {}
  };
  if (typeof window.connectSocket === 'function' && !window.connectSocket.__permCallWrapped) {
    const _cs = window.connectSocket;
    /* (v1.16.1·③) bundle 懒加载晚于冷启动连接时立即挂钩已有 socket，
       否则息屏来电唤醒 handler 永不注册 */
    const registerHook = function () {
      try {
        if (!window.socket || window.socket.__permCallHooked) return;
        window.socket.__permCallHooked = true;
        window.socket.on('call:invite', async d => {
          if (!P.inApp() || !window.XCBridge || typeof window.XCBridge.showIncomingCall !== 'function') return;
          const cfg = await P.getConfig();
          const it = cfg && P.policyOf('float_window');
          if (P.policyBlock(it)) return; /* 悬浮窗被平台关闭：降级，不唤醒 */
          try { window.XCBridge.showIncomingCall(JSON.stringify({ from: d.from, name: d.name || '好友', video: !!d.video })); } catch (e) {}
        });
        const cancel = () => { try { if (window.XCBridge && window.XCBridge.cancelIncomingCall) window.XCBridge.cancelIncomingCall(); } catch (e) {} };
        window.socket.on('call:hangup', cancel);
        window.socket.on('call:reject', cancel);
        window.socket.on('call:cancel', cancel);
      } catch (e) {}
    };
    const wrapped = function () { _cs(); registerHook(); };
    wrapped.__permCallWrapped = true;
    window.connectSocket = wrapped;
    registerHook();
  }
})();
