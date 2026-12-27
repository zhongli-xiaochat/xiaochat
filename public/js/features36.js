/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (13) 前端总成：密码眼睛 / 好友角标对齐 / 共同好友开关 / 微信式语音。
   (16) 聊天页改版：顶部工具行删除→功能全量收进加号分页面板（2 行×4 列、左滑翻页、
   分页圆点）；顶部只留 返回/标题/搜索/更多（会话级操作）；聊天背景重做（预设/自定义
   上传适配/群公共背景）；气泡数字胶囊化。旧按钮元素保留在 #legacyChatBtns 隐藏区，
   面板通过 click() 复用各功能模块的既有绑定，一项功能不丢。 */
(function () {
  const I = (p) => `<svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  const IC = {
    image: I('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5.5-5.5 3 3L17 11l3 3"/>'),
    video: I('<rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10.5 5-2.5v8l-5-2.5"/>'),
    camera: I('<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="12" cy="12.5" r="3.2"/>'),
    camcorder: I('<rect x="3" y="7" width="12" height="10" rx="2.5"/><path d="m15 10.8 6-3v8.4l-6-3"/><circle cx="7.5" cy="10" r=".4" fill="currentColor"/>'),
    album: I('<rect x="3" y="6" width="15" height="13" rx="2.5"/><path d="M6 6V5a2.5 2.5 0 0 1 2.5-2.5H18A2.5 2.5 0 0 1 20.5 5v10"/><circle cx="8.6" cy="11" r="1.3"/><path d="m5 17.5 4-4 2.6 2.6 3-3 2.4 2.4"/>'),
    live: I('<path d="M12 3.5 13.8 9l5.7.4-4.3 3.8 1.3 5.6L12 15.7l-4.5 3.1 1.3-5.6L4.5 9.4 10.2 9Z"/>'),
    flash: I('<path d="M13 2.5 4.5 13.5H11L9.8 21.5l8.7-11H12Z"/>'),
    edit: I('<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17Z"/><path d="m13.5 6.5 3 3"/>'),
    file: I('<path d="M12 3v11m0 0 4-4m-4 4L8 10"/><path d="M4.5 17.5V19A2.5 2.5 0 0 0 7 21.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5"/>'),
    folder: I('<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z"/>'),
    pin: I('<path d="M12 21.5S5 15.8 5 10a7 7 0 0 1 14 0c0 5.8-7 11.5-7 11.5Z"/><circle cx="12" cy="10" r="2.6"/>'),
    card: I('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.6" cy="11" r="2"/><path d="M5.8 16.6c.6-1.4 1.6-2 2.8-2s2.2.6 2.8 2M14.5 9.5H18M14.5 13H18"/>'),
    mic: I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
    keyboard: I('<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M11 10h.01M15 10h.01M17.5 10h.01M7 14h.01M17 14h.01M10 14h4"/>'),
    record: I('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.4" fill="currentColor" stroke="none"/>'),
    redpacket: I('<rect x="4" y="3.5" width="16" height="17" rx="3"/><path d="M4 8.5c2.8 2.2 5.4 3.3 8 3.3s5.2-1.1 8-3.3"/><circle cx="12" cy="10.6" r="1.7"/>'),
    transfer: I('<path d="M4 8.5h13m0 0-3.5-3.5M17 8.5 13.5 12M20 15.5H7m0 0 3.5 3.5M7 15.5l3.5-3.5"/>'),
    phone: I('<path d="M6.6 3.2c.5-.5 1.3-.5 1.8 0l1.9 2c.4.5.5 1.2.1 1.7l-1 1.5a12.5 12.5 0 0 0 5.2 5.2l1.5-1c.5-.4 1.2-.3 1.7.1l2 1.9c.5.5.5 1.3 0 1.8l-1.1 1.1c-.6.6-1.4.8-2.2.6C10.6 17.3 6.7 13.4 5.9 7.6c-.1-.8 0-1.6.6-2.2Z"/>'),
    game: I('<rect x="3" y="8" width="18" height="9" rx="4.5"/><path d="M8 11v3M6.5 12.5h3"/><circle cx="15.5" cy="11.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="14" r=".5" fill="currentColor"/>'),
    capsule: I('<rect x="4" y="9" width="16" height="7" rx="3.5"/><path d="M12 9v7"/>'),
    voicefx: I('<path d="M4 10v4M8 7.5v9M12 5v14M16 8.5v7M20 10.5v3"/>'),
    solitaire: I('<path d="M8 12h8M10.5 8.5 7 12l3.5 3.5M13.5 8.5 17 12l-3.5 3.5"/>'),
    full: I('<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>'),
    gift: I('<rect x="4" y="10" width="16" height="4"/><path d="M6 14v6.5h12V14M12 10v10.5M12 10s-4.5.3-4.5-2A1.9 1.9 0 0 1 11 6.3C12 7 12 10 12 10Zm0 0s4.5.3 4.5-2A1.9 1.9 0 0 0 13 6.3C12 7 12 10 12 10Z"/>'),
    dice: I('<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.15" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.15" fill="currentColor" stroke="none"/>'),
    rps: I('<path d="M8 12.5V6.8a1.7 1.7 0 0 1 3.4 0V5.5a1.7 1.7 0 0 1 3.4 0v1.3a1.7 1.7 0 0 1 3.4 0v6.2c0 4-2.6 7-6.4 7S6 17.6 5 14.6l-1-3a1.7 1.7 0 0 1 3.2-1.1l.8 2Z"/>'),
    clock: I('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    flame: I('<path d="M12 3.5c.8 3-1.2 4.6-2.4 6.2A5.2 5.2 0 0 0 12 20.5a5.4 5.4 0 0 0 5.4-5.4c0-2-1.2-3.4-2.2-4.9-.4 1-1 1.7-2 2.2.6-2.8.3-6.3-1.2-8.9Z"/>'),
    bg: I('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5.5-5.5 3 3L17 11l3 3"/><path d="M3 3.5h18" stroke-width="1.2" opacity=".45"/>'),
    search: I('<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6"/>'),
    info: I('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".6" fill="currentColor"/>'),
    lockIc: I('<rect x="5.5" y="10.5" width="13" height="9" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
    share: I('<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>'),
    group: I('<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/><path d="M15.5 5.9a3.2 3.2 0 0 1 0 5.7M17.8 15.3c1.6.7 2.5 2 2.8 4.2"/>'),
    board: I('<rect x="3.5" y="4" width="17" height="13" rx="2.5"/><path d="M7 8.5h7M7 12h10"/><path d="M8 20.5 8 17h4v3.5"/>'),
    lock: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M9.9 5.9A9.8 9.8 0 0 1 12 5.5c6.5 0 10 6.5 10 6.5a17.6 17.6 0 0 1-3.2 3.5M6.1 8A16.9 16.9 0 0 0 2 12s3.5 6.5 10 6.5c1.5 0 2.9-.3 4.1-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  };
  const style = document.createElement('style');
  style.textContent = `
  /* 旧加号面板永久下线（分页新面板 panel36 接管） */
  #attachPanel { display:none !important; }
  .pw-eye { background:none; border:none; color:#9aa3b2; padding:6px; display:flex; align-items:center; cursor:pointer; flex:none; }
  .pw-eye:active { transform: scale(.92); }
  .auth-field2 .pw-eye { margin-right:2px; }
  .pw-eye-inline { background:none; border:none; color:#9aa3b2; padding:4px; display:inline-flex; align-items:center; cursor:pointer; vertical-align:middle; }
  .chat-head { position:relative; }
  #e2eeLock36 { display:none; color:#07a05a; margin-left:6px; vertical-align:-2px; }
  #e2eeLock36.on { display:inline-flex; }
  /* (16) 加号分页面板：2 行 × 4 列一页，左滑翻页，圆点指示 */
  /* (32·A) 面板层级高于一切聊天浮层（灵动岛 z<130/浮条），内容区底部留安全 padding，任何一行不被遮 */
  #attachPanel36 { margin:8px 10px 4px; border-radius:22px; overflow:hidden; position:relative; z-index:130;
    background:rgba(255,255,255,.8); backdrop-filter: blur(22px) saturate(170%); -webkit-backdrop-filter: blur(22px) saturate(170%);
    border:1px solid rgba(255,255,255,.85); box-shadow:0 14px 36px rgba(30,30,60,.13);
    transform-origin: bottom center; transition: transform .28s cubic-bezier(.34,1.3,.64,1), opacity .24s, max-height .28s cubic-bezier(.34,1.3,.64,1);
    /* (37·L) 面板最大高度按 dvh 与安全区计算（不再写死 336px）：小屏/浏览器底栏下第二排也完整可见，超高时内部滚动兜底 */
    max-height: min(336px, calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 230px));
    padding-bottom: env(safe-area-inset-bottom, 0px); overflow-y: auto; }
  .ap36-head { display:flex; align-items:center; justify-content:space-between; padding:10px 14px 0; }
  .ap36-gtitle { font-size:12.5px; font-weight:700; color:var(--text2); letter-spacing:.5px; }
  .ap36-headbtns { display:flex; gap:6px; }
  .ap36-hbtn { border:1px solid rgba(20,20,40,.1); background:rgba(255,255,255,.75); color:#0071e3; font-size:12px; font-weight:600; padding:4px 12px; border-radius:999px; cursor:pointer; }
  .ap36-hbtn.gray { color:var(--text2); }
  .ap36-item { position:relative; }
  .ap36-item.editing .ap36-ic { animation: ap36wig .28s ease-in-out infinite alternate; }
  @keyframes ap36wig { from { transform: rotate(-1.6deg); } to { transform: rotate(1.6deg); } }
  .ap36-item .ap36-badge { position:absolute; top:0; right:calc(50% - 34px); width:20px; height:20px; border-radius:50%; border:none;
    background:#e33e12; color:#fff; font-size:13px; line-height:1; display:none; align-items:center; justify-content:center; cursor:pointer; z-index:2; padding:0; }
  .ap36-item .ap36-badge.show { display:flex; }
  .ap36-item .ap36-badge.plus { background:#0aa64f; }
  .ap36-item.is-hidden32 { opacity:.38; }
  .ap36-item.dragging32 { opacity:.55; z-index:5; }
  .ap36-page { padding-bottom:12px; }
  #attachPanel36.hidden36 { max-height:0; opacity:0; transform: translateY(16px) scale(.985); pointer-events:none; border-color:transparent; box-shadow:none; margin-top:0; margin-bottom:0; }
  .ap36-view { overflow:hidden; touch-action: pan-y; }
  .ap36-track { display:flex; transition: transform .38s cubic-bezier(.3,1.15,.4,1); will-change: transform; }
  .ap36-page { flex:0 0 100%; padding:12px 10px 2px; }
  .ap36-pname { font-size:11.5px; color:var(--muted); letter-spacing:1px; padding:0 8px 6px; }
  .ap36-grid { display:grid; grid-template-columns: repeat(4, 1fr); gap:2px 0; }
  .ap36-item { display:flex; flex-direction:column; align-items:center; gap:6px; padding:8px 2px 7px; border:none; background:none; cursor:pointer; border-radius:14px; color:var(--text); }
  .ap36-item .ap36-ic { width:52px; height:52px; border-radius:17px; display:flex; align-items:center; justify-content:center;
    background:rgba(255,255,255,.92); border:1px solid rgba(20,20,40,.06); box-shadow:0 3px 10px rgba(30,30,60,.07); color:#4a445f;
    transition: transform .18s cubic-bezier(.34,1.56,.64,1); }
  .ap36-item span.lbl { font-size:11px; color:var(--text2); white-space:nowrap; line-height:1.2; }
  .ap36-item:active .ap36-ic { transform: scale(.93); }
  .ap36-dots { display:flex; justify-content:center; gap:6px; padding:8px 0 10px; }
  .ap36-dots i { width:6px; height:6px; border-radius:50%; background:rgba(60,60,90,.22); transition: all .25s; }
  .ap36-dots i.on { width:16px; border-radius:3px; background:#0071e3; }
  #holdTalk36 { flex:1; border:none; background:var(--panel2); color:var(--text);
    font-size:15.5px; font-weight:600; text-align:center; touch-action:none; user-select:none; -webkit-user-select:none; }
  #holdTalk36.rec { background:#ffe7e2; color:#c22e0e; } /* (32·G) 录音中状态改中性红提示，不再用绿色方块 */
  #holdTalk36.rec.cancel { background:#e8e8ec; color:#8a8a92; }
  #btnVoice { display:flex; align-items:center; justify-content:center; background:none; border:none; color:var(--text2); cursor:pointer; }
  #btnSend.send-off { opacity:.45; }
  #msgInput { max-height:120px; }
  .voice-rec-bar .v-cancel-hint { color:#ffb3c0; }`;
  document.head.appendChild(style);

  const islandPush = (title, sub) => {
    try { if (window.F31 && F31.island) F31.island({ key: 'task36', icon: ic20('clock', 16), title, sub: sub || '' }); } catch {}
  };

  /* ================= B. 密码可见切换 ================= */
  function bindEye(btn, input) {
    if (!btn || !input || btn._eyeBound) return;
    btn._eyeBound = true;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      const on = btn.querySelector('.eye-open'), off = btn.querySelector('.eye-off');
      if (on && off) { on.classList.toggle('hidden', show); off.classList.toggle('hidden', !show); }
      else btn.innerHTML = show ? IC.eyeOff : IC.eye;
      input.focus();
    });
  }
  function setupEyes() {
    bindEye($('authPwEye'), $('authPassword'));
    ['setOldPw', 'setNewPw', 'oldPwd', 'newPwd'].forEach(id => {
      const inp = $(id);
      if (inp && !inp.dataset.eye36) {
        inp.dataset.eye36 = '1';
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'pw-eye-inline'; b.title = '显示/隐藏密码'; b.innerHTML = IC.eye;
        inp.after(b);
        bindEye(b, inp);
      }
    });
  }

  /* ================= E. 共同好友可见开关接线 ================= */
  let mutualSynced = false;
  function setupMutual() {
    const sw = $('setMutualVisible');
    if (!sw) return;
    if (!sw._bound36) {
      sw._bound36 = true;
      sw.addEventListener('change', async () => {
        try {
          const r = await api('/api/friends/mutual-setting', { method: 'PUT', body: { visible: sw.checked } });
          toast(r && r.mutual_visible ? '共同好友已设为可见' : '共同好友已隐藏');
        } catch (e) { toast(uiErrText38(e)); }
      });
    }
    if (!mutualSynced && typeof me !== 'undefined' && me) {
      mutualSynced = true;
      api('/api/friends/mutual-setting').then(r => { if (r) sw.checked = r.mutual_visible !== false; }).catch(() => { mutualSynced = false; });
    }
  }

  /* ================= D. 通讯录重渲染后角标对齐 ================= */
  if (typeof renderFriendsList === 'function') {
    const _rfl36 = renderFriendsList;
    renderFriendsList = function (el) {
      const r = _rfl36(el);
      if (typeof setReqCount === 'function' && window._reqCount) setReqCount(window._reqCount);
      return r;
    };
  }

  /* ================= (16) B. 聊天头收敛：旧按钮归位隐藏区 + 搜索/更多 ================= */
  const LEGACY_HEAD_BTNS = ['btnE2EE', 'btnChatBg', 'btnSearchHistory', 'btnChatInfo', 'btnFlashChat', 'btnLocShare26'];
  function setupChatHead() {
    const head = document.querySelector('.chat-head');
    const legacy = $('legacyChatBtns');
    if (!head || !legacy) return;
    /* 各 features 动态注入到 .chat-head-btns 的旧按钮（闪聊/共享等）一律归位隐藏区，功能改走加号面板 */
    LEGACY_HEAD_BTNS.forEach(id => {
      const b = $(id);
      if (b && b.parentNode !== legacy) legacy.appendChild(b);
    });
    const oldMore = $('btnChatMore36'); if (oldMore) oldMore.remove();
    const oldMenu = $('chatMoreMenu36'); if (oldMenu) oldMenu.remove();
    /* 加密小锁：标题旁常驻 */
    const main = document.querySelector('.chat-head-main');
    if (main && !$('e2eeLock36')) {
      const lock = document.createElement('span');
      lock.id = 'e2eeLock36'; lock.title = '端到端加密已开启'; lock.innerHTML = IC.lock;
      const title = $('chatTitle');
      if (title && title.parentNode === main) title.appendChild(lock); else main.appendChild(lock);
    }
    const lock = $('e2eeLock36');
    if (lock) {
      let on = false;
      try { on = !!(typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private' && typeof e2eeEnabledFor === 'function' && e2eeEnabledFor(currentChat)); } catch {}
      lock.classList.toggle('on', on);
    }
    /* 顶部「搜索」= 搜索聊天记录（原 btnSearchHistory 的功能） */
    const sb = $('btnChatSearch16');
    if (sb && !sb._bound16) {
      sb._bound16 = true;
      sb.addEventListener('click', () => { const b = $('btnSearchHistory'); if (b) b.click(); });
    }
    /* 顶部「更多」= 只放会话级操作 */
    const mb = $('btnChatMore16');
    if (mb && !mb._bound16) {
      mb._bound16 = true;
      mb.addEventListener('click', (e) => { e.stopPropagation(); toggleMoreMenu16(); });
    }
    if (!$('chatMoreMenu16')) {
      const menu = document.createElement('div');
      menu.id = 'chatMoreMenu16';
      menu.innerHTML = `
        <button type="button" data-act="info">${IC.info}<span>会话详情</span></button>
        <button type="button" data-act="search">${IC.search}<span>搜索聊天记录</span></button>
        <button type="button" data-act="clear" class="danger"><span style="width:25px;text-align:center;display:inline-flex;justify-content:center">${ic20('trash', 25)}</span><span>清空聊天记录</span></button>
        <button type="button" data-act="delconv" class="danger"><span style="width:25px;text-align:center;display:inline-flex;justify-content:center">${ic20('trash', 25)}</span><span>删除会话</span></button>
        <button type="button" data-act="delfriend" class="danger"><span style="width:25px;text-align:center;display:inline-flex;justify-content:center">${ic20('trash', 25)}</span><span>删除好友</span></button>`;
      head.appendChild(menu);
      menu.addEventListener('click', async (e) => {
        const btn = e.target.closest('button'); if (!btn) return;
        menu.classList.remove('open');
        const act = btn.dataset.act;
        if (act === 'info') { const b = $('btnChatInfo'); if (b) b.click(); }
        if (act === 'search') { const b = $('btnSearchHistory'); if (b) b.click(); }
        if (act === 'clear') {
          if (typeof currentChat === 'undefined' || !currentChat) return;
          if (typeof uiConfirm === 'function' && !await uiConfirm('清空本会话的聊天记录？只是你这边看不到，云端保留 30 天。')) return;
          try {
            await api('/api/f28/chat/clear', { method: 'POST', body: { kind: currentChat.kind, id: currentChat.id } });
            const list = $('msgList'); if (list) list.innerHTML = '';
            toast('已清空本会话记录');
          } catch (err) { toast(err.message); }
        }
        /* (v1.16.4·C) 会话内删会话/删好友（含已注销对方；函数在 app.js） */
        if (act === 'delconv') {
          if (typeof currentChat === 'undefined' || !currentChat) return;
          if (typeof deleteConversation === 'function') deleteConversation(currentChat.kind, currentChat.id);
        }
        if (act === 'delfriend') {
          if (typeof currentChat === 'undefined' || !currentChat || currentChat.kind !== 'private') { toast('群聊没有删除好友'); return; }
          if (typeof deleteFriendFromConv === 'function') deleteFriendFromConv(currentChat.id);
        }
      });
      document.addEventListener('click', (e) => {
        if (!menu.contains(e.target) && e.target.id !== 'btnChatMore16' && !e.target.closest('#btnChatMore16')) menu.classList.remove('open');
      });
    }
  }
  function toggleMoreMenu16() {
    const menu = $('chatMoreMenu16');
    if (menu) menu.classList.toggle('open');
  }
  /* 群聊副标题：群名下方小字成员数 */
  function setupGroupSub() {
    if (typeof currentChat === 'undefined' || !currentChat || currentChat.kind !== 'group') return;
    const sub = $('chatSub'); if (!sub) return;
    const g = (typeof myGroups !== 'undefined' ? myGroups : []).find(x => x.id === currentChat.id);
    if (g && g.member_count != null && sub.dataset.gsub !== String(g.id)) {
      sub.dataset.gsub = String(g.id);
      sub.textContent = g.member_count + ' 位成员';
    }
  }

  /* ================= (16) C. 加号分页面板 =================
     对账基线 = (13) 盘点的全部入口 + (16) 顶部收编功能，逐项不丢：
     媒体：图片/视频/拍照/录像/相册/实况/闪照/图片编辑（8）
     文件工具：文件/聊天文件/定位/名片（4）
     通话互动：语音消息/录视频/红包/转账/通话/群游戏（6）
     特色：闪聊/共享位置/变声/时光胶囊/特效/全屏输入/接龙/群待办/玩一把/骰子/猜拳/定时发送/定时发文本/阅后即焚（14）
     更多设置：聊天背景/聊天记录/会话详情/加密会话/群资料（5，顶部收编） */
  const clickEl = (id) => { const el = $(id); if (el) { el.click(); return true; } return false; };
  const callFn = (name, arg) => { if (typeof window[name] === 'function') { window[name](arg); return true; } return false; };
  /* (32·A) 分组重构：第1页「聊天基础」固定首页；其余按社交/娱乐/工具归类。
     原则：现有功能一个不丢（改名/归类而已）；新增入口全部接既有真实功能；
     规格点名但站内确无对应的功能不造假入口（见交付报告未落项）。 */
  const PANEL_GROUPS32 = ['聊天基础', '社交玩法', '娱乐&积分', '更多工具'];
  function panelItems() {
    const kind = (typeof currentChat !== 'undefined' && currentChat) ? currentChat.kind : null;
    const has = (id) => !!$(id);
    const items = [];
    const add = (cat, icon, label, run, cond) => { if (cond !== false) items.push({ cat, icon, label, run, key: cat + '|' + (typeof label === 'function' ? '' : label) }); };
    /* 第1页 聊天基础（固定顺序，不参与频次排序） */
    add('聊天基础', 'image', '相册', () => { if (window.openAlbumMixed32) openAlbumMixed32(); else clickEl('fileImage'); });
    add('聊天基础', 'camera', '拍照', () => { if (window.openCamera32) openCamera32(); else clickEl('fileCamera'); });
    add('聊天基础', 'file', '文件', () => clickEl('fileFile'));
    add('聊天基础', 'mic', '语音消息', () => setVoiceMode(true));
    add('聊天基础', 'record', '录视频', () => clickEl('btnRecordVideo'));
    add('聊天基础', 'pin', '定位', () => { if (window.openLocationPanel32) openLocationPanel32(); else clickEl('btnLocation'); });
    add('聊天基础', 'card', '名片', () => clickEl('btnCard'));
    add('聊天基础', 'phone', '加密通话', () => clickEl('btnCallF13'), kind === 'private' && has('btnCallF13'));
    /* 第2页 社交玩法 */
    add('社交玩法', 'redpacket', '红包', () => { if (window.openRpSend32) openRpSend32(); else clickEl('btnRedpacket'); });
    add('社交玩法', 'transfer', '转账', () => clickEl('btnTransfer'));
    add('社交玩法', 'group', '发起群聊', () => clickEl('btnNewGroup'));
    add('社交玩法', 'share', '邀请好友', () => { if (window.inviteFriend32) inviteFriend32(); });
    add('社交玩法', 'info', '匿名提问', () => { if (window.openAnonAsk38) openAnonAsk38(); else toast('匿名提问未就绪'); }, kind === 'private');
    add('社交玩法', 'board', '投票', () => { if (typeof createPoll === 'function' && typeof currentChat !== 'undefined' && currentChat) createPoll(currentChat.id); else toast('投票功能未就绪'); }, kind === 'group');
    add('社交玩法', 'solitaire', '接龙', () => clickEl('btnSolitaireF5'), kind === 'group' && has('btnSolitaireF5'));
    add('社交玩法', 'share', '共享位置', () => clickEl('btnLocShare26'), kind === 'private' && has('btnLocShare26'));
    add('社交玩法', 'clock', '群待办', () => clickEl('btnTodosF6'), kind === 'group' && has('btnTodosF6'));
    add('社交玩法', 'game', '群游戏', () => clickEl('btnGameF13'), kind === 'group' && has('btnGameF13'));
    add('社交玩法', 'board', '群留言墙', () => { if (typeof window.openWall17 === 'function' && typeof currentChat !== 'undefined' && currentChat) window.openWall17('group', currentChat.id); }, kind === 'group');
    /* 第3页 娱乐&积分 */
    /* (37·G3) 加号面板管家入口：与消息列表/设置卡共用同一管家会话 */
    add('娱乐&积分', 'sparkles', 'AI 管家', () => { if (typeof window.openAiContact36 === 'function') window.openAiContact36('butler'); else if (window.openAiFriend34) window.openAiFriend34(); });
    add('娱乐&积分', 'live', '实况', () => clickEl('btnLive24'), has('btnLive24'));
    add('娱乐&积分', 'flash', '闪照', () => callFn('sendFlashPhoto'));
    add('娱乐&积分', 'edit', '图片编辑', () => callFn('editImageBeforeSend'));
    add('娱乐&积分', 'live', '闪聊', () => clickEl('btnFlashChat'), kind === 'private' && has('btnFlashChat'));
    add('娱乐&积分', 'voicefx', '变声', () => clickEl('btnFxF4'), has('btnFxF4'));
    add('娱乐&积分', 'capsule', '时光胶囊', () => clickEl('btnCapsuleF4'), has('btnCapsuleF4'));
    add('娱乐&积分', 'gift', '特效', () => clickEl('btnGiftFx'), has('btnGiftFx'));
    add('娱乐&积分', 'game', '玩一把', () => clickEl('btnPlayF8'), kind === 'private' && has('btnPlayF8'));
    add('娱乐&积分', 'dice', '骰子', () => callFn('sendDice'));
    add('娱乐&积分', 'rps', '猜拳', () => callFn('sendRps'));
    /* 第4页 更多工具（v1.16.3 扫一扫正式入面板分页，不再由 f59 往第一页硬塞第9格被截断） */
    add('更多工具', 'full', '扫一扫', () => { if (window.openScan37) openScan37(); else if (window.openScanF13) openScanF13(); });
    add('更多工具', 'image', '图片', () => clickEl('fileImage'));
    add('更多工具', 'video', '视频', () => clickEl('fileVideo'));
    add('更多工具', 'camcorder', '录像', () => clickEl('fileCamVideo'));
    add('更多工具', 'album', '站内相册', () => callFn('openAlbumPicker'));
    add('更多工具', 'folder', '聊天文件', () => clickEl('btnChatFiles'), has('btnChatFiles'));
    add('更多工具', 'full', '全屏输入', () => clickEl('btnFullInput'), has('btnFullInput'));
    add('更多工具', 'clock', '定时发送', () => { islandPush('定时发送', '在面板里设置发送时间'); clickEl('btnSchedF8'); }, kind === 'private' && has('btnSchedF8'));
    add('更多工具', 'clock', '定时发文本', () => callFn('scheduleSend'));
    add('更多工具', 'flame', '阅后即焚', () => clickEl('btnBurn'));
    add('更多工具', 'bg', '聊天背景', () => window.openChatBg16 && window.openChatBg16());
    add('更多工具', 'search', '聊天记录', () => clickEl('btnSearchHistory'));
    add('更多工具', 'info', '会话详情', () => clickEl('btnChatInfo'), kind !== 'group');
    add('更多工具', 'group', '群资料', () => clickEl('btnChatInfo'), kind === 'group');
    add('更多工具', 'lockIc', '加密会话', () => clickEl('btnE2EE'), kind === 'private');
    return items;
  }
  /* (32·A) 面板本地配置：频次（仅本地统计不上报）/ 自定义排序 / 隐藏，全部存 localStorage */
  function panelCfg36() {
    try { return JSON.parse(localStorage.getItem('xc_panel36_cfg') || '{}') || {}; } catch { return {}; }
  }
  function savePanelCfg36(cfg) { try { localStorage.setItem('xc_panel36_cfg', JSON.stringify(cfg)); } catch {} }
  function panelBumpFreq36(key) {
    const cfg = panelCfg36(); cfg.freq = cfg.freq || {}; cfg.freq[key] = (cfg.freq[key] || 0) + 1; savePanelCfg36(cfg);
  }
  /* 组内排序：聊天基础固定；其余组 = 自定义顺序（编辑模式保存）优先，其次本地频次，最后默认顺序；隐藏项过滤（编辑模式下保留显示） */
  function panelGroupedItems36(editMode) {
    const cfg = panelCfg36();
    const hidden = new Set(cfg.hidden || []);
    const all = panelItems();
    return PANEL_GROUPS32.map(gname => {
      let gitems = all.filter(it => it.cat === gname);
      if (gname !== '聊天基础') {
        const ord = (cfg.order && cfg.order[gname]) || null;
        const freq = cfg.freq || {};
        gitems = gitems.map((it, i) => ({ it, i })).sort((a, b) => {
          if (ord) { const ia = ord.indexOf(a.it.key), ib = ord.indexOf(b.it.key); if (ia >= 0 || ib >= 0) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); }
          const fa = freq[a.it.key] || 0, fb = freq[b.it.key] || 0;
          if (fb !== fa) return fb - fa;
          return a.i - b.i;
        }).map(x => x.it);
      }
      return { name: gname, items: editMode ? gitems : gitems.filter(it => !hidden.has(it.key)) };
    }).filter(g => g.items.length);
  }
  let panelEdit36 = false;
  window.__panelEdit36 = () => panelEdit36;
  let panel36Open = false, panelPage = 0, panelPages = [];
  function buildPanel36() {
    let p = $('attachPanel36');
    if (p) return p;
    const composer = document.querySelector('.composer');
    if (!composer) return null;
    p = document.createElement('div');
    p.id = 'attachPanel36';
    p.className = 'hidden36';
    p.innerHTML = '<div class="ap36-head"><span class="ap36-gtitle"></span><span class="ap36-headbtns"></span></div><div class="ap36-view"><div class="ap36-track"></div></div><div class="ap36-dots"></div>';
    composer.appendChild(p);
    /* 下滑关闭 */
    let ty = null;
    p.addEventListener('pointerdown', e => { if (panelEdit36) return; ty = e.clientY; });
    p.addEventListener('pointermove', e => { if (ty !== null && e.clientY - ty > 64) { closePanel36(); ty = null; } });
    p.addEventListener('pointerup', () => { ty = null; });
    /* 横向翻页：左滑下一页 / 右滑上一页（书页式柔和过渡由 CSS transition 承担） */
    const view = p.querySelector('.ap36-view');
    let sx = null, dx = 0, dragging = false;
    view.addEventListener('pointerdown', e => { if (panelEdit36) return; sx = e.clientX; dx = 0; dragging = true; });
    view.addEventListener('pointermove', e => {
      if (!dragging || sx === null) return;
      dx = e.clientX - sx;
      const track = p.querySelector('.ap36-track');
      const w = view.clientWidth || 1;
      const base = -panelPage * 100;
      let pct = base + (dx / w) * 100;
      pct = Math.max(-(panelPages.length - 1) * 100 - 8, Math.min(8, pct)); // 两端轻阻尼
      track.style.transition = 'none';
      track.style.transform = `translateX(${pct}%)`;
    });
    const endSwipe = () => {
      if (!dragging) return;
      dragging = false;
      const track = p.querySelector('.ap36-track');
      track.style.transition = '';
      if (dx < -48 && panelPage < panelPages.length - 1) panelPage++;
      else if (dx > 48 && panelPage > 0) panelPage--;
      dx = 0; sx = null;
      applyPanelPage();
    };
    view.addEventListener('pointerup', endSwipe);
    view.addEventListener('pointercancel', endSwipe);
    return p;
  }
  function applyPanelPage() {
    const p = $('attachPanel36'); if (!p) return;
    const track = p.querySelector('.ap36-track');
    if (track) track.style.transform = `translateX(${-panelPage * 100}%)`;
    p.querySelectorAll('.ap36-dots i').forEach((d, i) => d.classList.toggle('on', i === panelPage));
    const gt = p.querySelector('.ap36-gtitle');
    if (gt && panelPages[panelPage]) gt.textContent = panelPages[panelPage].name || '';
  }
  function renderPanel36() {
    const p = buildPanel36(); if (!p) return;
    const cfg = panelCfg36();
    const hidden = new Set(cfg.hidden || []);
    const groups = panelGroupedItems36(panelEdit36);
    panelPages = [];
    groups.forEach(g => {
      const gitems = g.items;
      for (let i = 0; i < gitems.length; i += 8) panelPages.push({ name: g.name, items: gitems.slice(i, i + 8) });
    });
    if (!panelPages.length) panelPages = [{ name: '', items: [] }];
    if (panelPage >= panelPages.length) panelPage = 0;
    const track = p.querySelector('.ap36-track');
    track.innerHTML = panelPages.map(pg => `
      <div class="ap36-page"><div class="ap36-pname">${esc(pg.name)}</div>
      <div class="ap36-grid">${pg.items.map(it => `<button type="button" class="ap36-item${panelEdit36 ? ' editing' : ''}${hidden.has(it.key) ? ' is-hidden32' : ''}" data-k="${esc(it.key)}" data-g="${esc(pg.name)}"><span class="ap36-badge${hidden.has(it.key) ? ' plus' : ''}" data-badge="1">${hidden.has(it.key) ? '+' : '−'}</span><span class="ap36-ic">${IC[it.icon] || ''}</span><span class="lbl">${esc(typeof it.label === 'function' ? it.label() : it.label)}</span></button>`).join('')}</div></div>`).join('');
    p.querySelector('.ap36-dots').innerHTML = panelPages.map(() => '<i></i>').join('');
    /* 头部：分组标题 + 编辑/恢复默认/完成 */
    const hb = p.querySelector('.ap36-headbtns');
    if (hb) {
      hb.innerHTML = panelEdit36
        ? '<button type="button" class="ap36-hbtn gray" data-act="reset">恢复默认</button><button type="button" class="ap36-hbtn" data-act="done">完成</button>'
        : '<button type="button" class="ap36-hbtn" data-act="edit">编辑</button>';
      hb.querySelectorAll('button').forEach(b => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = b.dataset.act;
        if (act === 'edit') { panelEdit36 = true; renderPanel36(); }
        else if (act === 'done') { panelEdit36 = false; renderPanel36(); }
        else if (act === 'reset') { localStorage.removeItem('xc_panel36_cfg'); panelEdit36 = false; renderPanel36(); toast('已恢复默认'); }
      }));
    }
    track.querySelectorAll('.ap36-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        if (!panelEdit36) {
          const key = btn.dataset.k;
          const it = findPanelItem36(key);
          panelBumpFreq36(key);
          closePanel36();
          if (it) setTimeout(() => it.run(), 30);
        }
      });
      const badge = btn.querySelector('[data-badge]');
      if (badge) badge.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!panelEdit36) return;
        const key = btn.dataset.k;
        const c = panelCfg36(); const hs = new Set(c.hidden || []);
        if (hs.has(key)) hs.delete(key); else hs.add(key);
        c.hidden = [...hs]; savePanelCfg36(c);
        renderPanel36();
      });
      if (panelEdit36) bindPanelDrag36(btn);
    });
    applyPanelPage();
  }
  function findPanelItem36(key) { return panelItems().find(it => it.key === key) || null; }
  /* 编辑模式拖拽排序：组内重排，松手后按整组键序持久化并重渲染 */
  function bindPanelDrag36(btn) {
    btn.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-badge]')) return;
      const sx = e.clientX, sy = e.clientY; let moved = false;
      btn.setPointerCapture && btn.setPointerCapture(e.pointerId);
      const mv = (ev) => {
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 8) { moved = true; btn.classList.add('dragging32'); }
        if (moved) btn.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px)`;
        btn._dragTarget = moved ? ev : null;
      };
      const up = (ev) => {
        btn.removeEventListener('pointermove', mv); btn.removeEventListener('pointerup', up); btn.removeEventListener('pointercancel', up);
        btn.classList.remove('dragging32'); btn.style.transform = '';
        if (!moved) return;
        const gname = btn.dataset.g, key = btn.dataset.k;
        const grid = btn.closest('.ap36-grid');
        const siblings = grid ? [...grid.querySelectorAll('.ap36-item')] : [];
        let targetKey = null;
        for (const sib of siblings) {
          if (sib === btn) continue;
          const r = sib.getBoundingClientRect();
          if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) { targetKey = sib.dataset.k; break; }
        }
        if (!targetKey || targetKey === key) return;
        /* 整组当前有效顺序（跨页拼接）→ 移动 key 到 targetKey 位置 → 保存 */
        const groups = panelGroupedItems36(true);
        const g = groups.find(x => x.name === gname); if (!g) return;
        const keys = g.items.map(it => it.key);
        const from = keys.indexOf(key), to = keys.indexOf(targetKey);
        if (from < 0 || to < 0) return;
        keys.splice(from, 1); keys.splice(to, 0, key);
        const c = panelCfg36(); c.order = c.order || {}; c.order[gname] = keys; savePanelCfg36(c);
        renderPanel36();
      };
      btn.addEventListener('pointermove', mv);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
    });
  }
  /* 设置-聊天设置入口：与面板编辑模式同一份本地配置（排序/隐藏/恢复默认） */
  window.openPanelManager36 = function () {
    const groups = panelGroupedItems36(true);
    const cfg = panelCfg36(); const hidden = new Set(cfg.hidden || []);
    const rows = groups.map(g => `<div style="margin:12px 0 4px; font-weight:700; font-size:13.5px;">${esc(g.name)}${g.name === '聊天基础' ? '（固定首页，不可调整）' : ''}</div>` + g.items.map((it, idx) => `
      <div style="display:flex; align-items:center; gap:8px; padding:7px 2px; border-bottom:1px solid rgba(20,20,40,.06);">
        <span style="flex:1; font-size:14px; ${hidden.has(it.key) ? 'opacity:.4;' : ''}">${typeof it.label === 'function' ? it.label() : it.label}</span>
        ${g.name === '聊天基础' ? '' : `<button type="button" class="ap36-hbtn gray" data-mv="-1" data-g="${esc(g.name)}" data-k="${esc(it.key)}" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>上移</button>
        <button type="button" class="ap36-hbtn gray" data-mv="1" data-g="${esc(g.name)}" data-k="${esc(it.key)}" ${idx === g.items.length - 1 ? 'disabled style="opacity:.35"' : ''}>下移</button>
        <button type="button" class="ap36-hbtn" data-tg="1" data-k="${it.key}">${hidden.has(it.key) ? '显示' : '隐藏'}</button>`}
      </div>`).join('')).join('');
    openModal(`<h3 style="margin:2px 0 4px;">加号功能面板管理</h3>
      <div style="font-size:12.5px; color:var(--muted); margin-bottom:6px;">排序与隐藏只保存在本机，不上传；「聊天基础」为固定首页不可调整。</div>
      <div style="max-height:52vh; overflow-y:auto;">${rows}</div>
      <div style="display:flex; gap:8px; margin-top:14px;"><button type="button" class="btn ghost" id="pmReset36" style="flex:1;">恢复默认</button><button type="button" class="btn primary" onclick="closeModal()" style="flex:1;">完成</button></div>`, { keepCenter: true });
    document.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => {
      const gname = b.dataset.g, key = b.dataset.k, mv = Number(b.dataset.mv);
      const gs = panelGroupedItems36(true); const g = gs.find(x => x.name === gname); if (!g) return;
      const keys = g.items.map(it => it.key); const i = keys.indexOf(key); const j = i + mv;
      if (i < 0 || j < 0 || j >= keys.length) return;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      const c = panelCfg36(); c.order = c.order || {}; c.order[gname] = keys; savePanelCfg36(c);
      window.openPanelManager36();
    });
    document.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => {
      const key = b.dataset.k; const c = panelCfg36(); const hs = new Set(c.hidden || []);
      if (hs.has(key)) hs.delete(key); else hs.add(key);
      c.hidden = [...hs]; savePanelCfg36(c);
      window.openPanelManager36();
    });
    const rst = $('pmReset36'); if (rst) rst.onclick = () => { localStorage.removeItem('xc_panel36_cfg'); window.openPanelManager36(); toast('已恢复默认'); };
  };
  function openPanel36() { panelPage = 0; panelEdit36 = false; renderPanel36(); const p = buildPanel36(); if (!p) return; p.classList.remove('hidden36'); panel36Open = true; }
  function closePanel36() { const p = $('attachPanel36'); if (p) p.classList.add('hidden36'); panel36Open = false; }
  window.closeAttachPanel36 = closePanel36; // (17) 浮层生命周期统一管理调用
  function setupPanel36() {
    const tg = $('btnAttachToggle');
    if (tg && !tg._bound36) {
      tg._bound36 = true;
      tg.addEventListener('click', (e) => {
        e.stopImmediatePropagation(); e.preventDefault();
        if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
        panel36Open ? closePanel36() : openPanel36();
      }, true);
    }
    document.addEventListener('pointerdown', (e) => {
      if (!panel36Open) return;
      const p = $('attachPanel36');
      if (p && !p.contains(e.target) && e.target.id !== 'btnAttachToggle') closePanel36();
    });
    const cp = $('chatPanel');
    if (cp && !cp._obs36) {
      cp._obs36 = true;
      new MutationObserver(() => { if (cp.classList.contains('hidden')) closePanel36(); }).observe(cp, { attributes: true, attributeFilter: ['class'] });
    }
    ['fileImage', 'fileVideo', 'fileFile', 'fileCamera', 'fileCamVideo'].forEach(id => {
      const inp = $(id);
      if (inp && !inp._island36) { inp._island36 = true; inp.addEventListener('change', () => { if (inp.files && inp.files.length) islandPush('正在上传', inp.files[0].name || ''); }); }
    });
  }

  /* ================= G3. 微信式语音：模式切换 + 按住说话（(13) 原样保留） ================= */
  let voiceMode = false;
  function setVoiceMode(on) {
    voiceMode = on;
    const inp = $('msgInput'), hold = $('holdTalk36'), send = $('btnSend'), vb = $('btnVoice');
    if (hold) hold.classList.toggle('hidden', !on);
    if (inp) inp.classList.toggle('hidden', on);
    if (send) send.classList.toggle('hidden', on);
    if (vb) vb.innerHTML = on ? IC.keyboard : IC.mic;
    if (!on && inp) inp.focus();
  }
  function setupVoice() {
    const vb = $('btnVoice');
    const main = document.querySelector('.composer-main');
    if (!vb || !main) return;
    if (vb.parentNode !== main) {
      const tg = $('btnAttachToggle');
      main.insertBefore(vb, tg || null);
    }
    if (!$('holdTalk36')) {
      const hold = document.createElement('button');
      hold.id = 'holdTalk36'; hold.type = 'button'; hold.className = 'hidden'; hold.textContent = '按 住 说 话';
      const send = $('btnSend');
      main.insertBefore(hold, send || null);
      bindHoldTalk(hold);
    }
    if (!vb._bound36) {
      vb._bound36 = true;
      vb.title = '语音 / 键盘切换';
      vb.innerHTML = IC.mic;
      vb.addEventListener('click', () => {
        if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
        setVoiceMode(!voiceMode);
      });
    }
  }
  function bindHoldTalk(hold) {
    /* (32·G) 按住说话状态机重写。
       原 bug 根因：旧实现 pointerdown 后先 await getUserMedia，真正的松手监听（up/move）
       要等录音开始后才注册；仅靠一个 4 秒后自动摘除的「提前松手」兜底监听。
       首次授权时用户要抬手去点浏览器权限框（页面收不到这次 pointerup），或授权耗时 >4s，
       松手事件就被漏掉 → 权限一通过 rec.start() 在无按压状态下自行开始录音，只能等 60s 上限。
       新实现：按下瞬间同步置 pressing 并捕获指针；up/cancel 监听在绑定时一次性注册、按状态生效；
       getUserMedia 返回时若 pressing 已为 false，直接释放流、绝不启动录音。 */
    let rec = null, chunks = [], stream = null, startAt = 0, cancel = false, raf = 0, bar = null;
    let pressing = false, starting = false, startY = 0;
    let recTarget = null, recMime = 'audio/webm', audioCtx36 = null, lastCancelUi = null; // (v1.16.1·聊天)
    const cleanupStream = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
    hold.addEventListener('contextmenu', e => e.preventDefault());
    function showVoicePreview(blob, secs, target) {
      document.querySelectorAll('.xc-voice-prev').forEach(n => n.remove());
      const url = URL.createObjectURL(blob);
      const prev = document.createElement('div');
      prev.className = 'xc-voice-prev';
      const playSvg = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4.5v15l13-7.5-13-7.5z"/></svg>';
      const pauseSvg = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 5v14M16 5v14"/></svg>';
      prev.innerHTML = '<button type="button" class="xc-vp-play" aria-label="试听">' + playSvg + '</button>'
        + '<div class="xc-vp-main"><div class="xc-vp-title">语音 ' + secs + ' 秒</div><div class="xc-vp-sub">试听确认后发送</div></div>'
        + '<div class="xc-vp-btns"><button type="button" class="xc-vp-del">删除</button>'
        + '<button type="button" class="xc-vp-re">重录</button>'
        + '<button type="button" class="xc-vp-send">发送</button></div>';
      document.body.appendChild(prev);
      let audio = null;
      const cleanup = () => { if (audio) { try { audio.pause(); } catch {} audio = null; } URL.revokeObjectURL(url); prev.remove(); };
      prev.querySelector('.xc-vp-play').onclick = (e) => {
        if (!audio) { audio = new Audio(url); audio.onended = () => { e.currentTarget.innerHTML = playSvg; }; }
        if (audio.paused) { audio.play().catch(() => toast('试听失败')); e.currentTarget.innerHTML = pauseSvg; }
        else { audio.pause(); e.currentTarget.innerHTML = playSvg; }
      };
      prev.querySelector('.xc-vp-del').onclick = () => { cleanup(); toast('已删除这条语音'); };
      prev.querySelector('.xc-vp-re').onclick = () => { cleanup(); toast('按住说话重新录制'); };
      prev.querySelector('.xc-vp-send').onclick = async () => {
        const tgt = target || (typeof currentChat !== 'undefined' && currentChat ? { kind: currentChat.kind, id: currentChat.id } : null);
        cleanup();
        if (!tgt) { toast('先打开一个聊天'); return; }
        try {
          if (window.__xcSendVoiceBlob) await window.__xcSendVoiceBlob(blob, secs, tgt); // 本地气泡+进度+取消（chat1161）
          else {
            const ext = /mp4|m4a/.test(blob.type) ? 'm4a' : 'webm';
            const d = await upload('file', new File([blob], 'voice.' + ext, { type: blob.type }));
            sendPayload({ type: 'audio', content: d.url, fileName: String(secs) });
          }
        } catch (err) { toast(err.message); }
      };
    }
    async function startRec() {
      if (rec || starting) return;
      starting = true;
      let st = null;
      try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch { starting = false; toast('需要麦克风权限'); return; }
      starting = false;
      if (!pressing) { st.getTracks().forEach(t => t.stop()); return; } // 等权限期间已松手：绝不开始录音
      stream = st; chunks = []; cancel = false;
      try { rec = new MediaRecorder(stream, { audioBitsPerSecond: 64000 }); } catch { try { rec = new MediaRecorder(stream); } catch { cleanupStream(); return; } }
      rec.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      recMime = rec.mimeType || 'audio/webm'; // Safari 为 audio/mp4，不再硬编码 webm
      rec.onstop = async () => {
        cancelAnimationFrame(raf);
        cleanupStream();
        if (audioCtx36) { try { audioCtx36.close(); } catch {} audioCtx36 = null; } // 原版每录一条漏一个 AudioContext，录几次后浏览器上限导致音量动画失效
        if (bar) { bar.remove(); bar = null; }
        hold.classList.remove('rec', 'cancel'); hold.textContent = '按 住 说 话';
        const durMs = Date.now() - startAt;
        const secs = Math.max(1, Math.round(durMs / 1000));
        const wasCancel = cancel; rec = null;
        if (wasCancel) { toast('已取消发送'); return; }
        if (durMs < 800) { toast('录音时间太短'); return; }
        /* (v1.16.1·聊天) 松开先本地预览：试听/删除/重录/发送，不再松手即发无法反悔；
           目标会话在录音开始时捕获，预览期间切会话不发错人。 */
        showVoicePreview(new Blob(chunks, { type: recMime }), secs, recTarget);
      };
      rec.start(); startAt = Date.now();
      hold.classList.add('rec'); hold.textContent = '松 开 预 览';
      bar = document.createElement('div');
      bar.className = 'voice-rec-bar'; bar.id = 'voiceRecBar36';
      bar.innerHTML = '<canvas width="360" height="44"></canvas><div id="vRecHint36">录音中 <span id="vRecSec36">0</span>s · 上滑取消，松开预览</div>';
      document.body.appendChild(bar);
      try {
        const ac = new (window.AudioContext || window.webkitAudioContext)(); audioCtx36 = ac;
        const srcNode = ac.createMediaStreamSource(stream);
        const an = ac.createAnalyser(); an.fftSize = 128; srcNode.connect(an);
        const data = new Uint8Array(an.frequencyBinCount);
        const ctx = bar.querySelector('canvas').getContext('2d');
        let lastDraw = 0, lastSec = -1;
        const draw = (ts) => {
          if (!ctx) return;
          raf = requestAnimationFrame(draw);
          if (ts - lastDraw < 66) return; // (v1.16.1) 音量动画约 15fps，录音不抢主线程（原版 60fps 全画布+每帧查 DOM）
          lastDraw = ts;
          an.getByteFrequencyData(data);
          ctx.clearRect(0, 0, 360, 44); ctx.fillStyle = cancel ? '#ff8fa3' : '#0071e3';
          for (let i = 0; i < 36; i++) { const h = Math.max(3, data[i * 2] / 255 * 40); ctx.fillRect(i * 10 + 2, (44 - h) / 2, 6, h); }
          const secNow = Math.floor((Date.now() - startAt) / 1000);
          if (secNow !== lastSec) { lastSec = secNow; const s = $('vRecSec36'); if (s) s.textContent = secNow; }
          if (Date.now() - startAt > 60000 && rec && rec.state === 'recording') rec.stop();
        };
        draw();
      } catch {}
    }
    hold.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
      pressing = true; cancel = false; startY = e.clientY; lastCancelUi = null;
      recTarget = { kind: currentChat.kind, id: currentChat.id };
      try { hold.setPointerCapture(e.pointerId); } catch {}
      startRec();
    });
    hold.addEventListener('pointermove', (e) => {
      if (!pressing || !rec) return;
      cancel = (startY - e.clientY) > 70;
      if (cancel === lastCancelUi) return; // 状态没变不碰 DOM
      lastCancelUi = cancel;
      hold.classList.toggle('cancel', cancel);
      if (bar) {
        bar.classList.toggle('cancel', cancel);
        const h = $('vRecHint36');
        if (h) h.innerHTML = cancel ? '<span class="v-cancel-hint">松开取消发送</span>' : `录音中 <span id="vRecSec36">${Math.floor((Date.now() - startAt) / 1000)}</span>s · 上滑取消，松开预览`;
      }
      hold.textContent = cancel ? '松 开 取 消' : '松 开 预 览';
    });
    const endPress = () => {
      pressing = false;
      if (rec && rec.state === 'recording') rec.stop();
    };
    hold.addEventListener('pointerup', endPress);
    hold.addEventListener('pointercancel', endPress);
    hold.addEventListener('lostpointercapture', () => { if (pressing) endPress(); });
  }

  /* ================= G4. 输入框自适应 + 发送钮置灰 ================= */
  function setupComposer() {
    const inp = $('msgInput'), send = $('btnSend');
    if (!inp || inp._bound36) return;
    inp._bound36 = true;
    const sync = () => {
      inp.style.height = 'auto';
      inp.style.height = Math.min(inp.scrollHeight, 120) + 'px';
      if (send) send.classList.toggle('send-off', !inp.value.trim());
    };
    inp.addEventListener('input', sync);
    sync();
    setInterval(() => { if (inp.value === '' && inp.style.height && inp.style.height !== 'auto' && !inp.matches(':focus')) { inp.style.height = 'auto'; if (send) send.classList.add('send-off'); } }, 900);
  }

  /* ================= D. 短数字气泡紧凑胶囊化 ================= */
  function decorateNumBubbles() {
    const list = $('msgList'); if (!list) return;
    list.querySelectorAll('.bubble:not(.bubble-num)').forEach(b => {
      const t = (b.textContent || '').trim();
      if (/^\d{1,5}$/.test(t) && !b.querySelector('img,video,audio')) b.classList.add('bubble-num');
    });
  }

  /* ================= (16) E. 聊天背景重做 =================
     生效优先级：群聊个人侧背景 > 群公共背景（群主设置） > 私聊本会话背景 > 全局默认。
     本地设置对象键 xc_bg16_<kind>:<id> = {type:'preset'|'custom'|'none', preset, url, blur, opacity, px, py, scope} */
  const BG_PRESETS = [
    { id: 'clear', name: '清透液态玻璃', cls: 'bgpreset-clear' },
    { id: 'forest', name: '森系静谧', cls: 'bgpreset-forest' },
    { id: 'star', name: '星空静谧', cls: 'bgpreset-star', svip: true },
    { id: 'group', name: '群聊素磨砂', cls: 'bgpreset-group' },
    { id: 'gold', name: '群聊鎏金', cls: 'bgpreset-gold', svip: true },
  ];
  const bgKey16 = () => (typeof currentChat !== 'undefined' && currentChat) ? 'xc_bg16_' + currentChat.kind + ':' + currentChat.id : null;
  function bgGet16() {
    const k = bgKey16(); if (!k) return null;
    try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; }
  }
  function bgSet16(v) {
    const k = bgKey16(); if (!k) return;
    if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k);
    applyChatBg16();
  }
  let groupBgCache16 = {}; // gid -> {url, blur, opacity} | null
  async function fetchGroupBg16(gid) {
    if (gid in groupBgCache16) return groupBgCache16[gid];
    try {
      const d = await api('/api/groups/' + gid);
      const g = d && d.group;
      groupBgCache16[gid] = g && g.bg_url ? { url: g.bg_url, blur: g.bg_blur != null ? g.bg_blur : 8, opacity: g.bg_opacity != null ? g.bg_opacity : 0.85 } : null;
    } catch { groupBgCache16[gid] = null; }
    return groupBgCache16[gid];
  }
  function paintBgLayer16(layer, cfg) {
    layer.innerHTML = '';
    if (!cfg || cfg.type === 'none') return;
    if (cfg.type === 'preset') {
      const p = BG_PRESETS.find(x => x.id === cfg.preset);
      if (p) { const d = document.createElement('div'); d.className = 'bg-img ' + p.cls; d.style.inset = '0'; layer.appendChild(d); }
      return;
    }
    if (cfg.type === 'custom' && cfg.url) {
      const d = document.createElement('div');
      d.className = 'bg-img';
      d.style.backgroundImage = `url(${cfg.url})`;
      d.style.filter = `blur(${cfg.blur || 0}px)`;
      d.style.opacity = cfg.opacity != null ? cfg.opacity : 0.9;
      d.style.backgroundPosition = `${cfg.px != null ? cfg.px : 50}% ${cfg.py != null ? cfg.py : 50}%`;
      layer.appendChild(d);
      const s = document.createElement('div');
      s.className = 'bg-scrim';
      s.style.background = 'rgba(255,255,255,.42)'; /* v1.16.3 自定义背景遮罩加强，气泡可读 */
      layer.appendChild(s);
    }
  }
  function applyChatBg16() {
    const panel = $('chatPanel'); if (!panel) return;
    let layer = $('chatBgLayer16');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'chatBgLayer16';
      panel.insertBefore(layer, panel.firstChild);
    }
    const list = $('msgList');
    if (list) list.style.backgroundImage = ''; // 旧版行内背景图让位给背景层
    const local = bgGet16();
    if (local) { paintBgLayer16(layer, local); return; }
    if (typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'group') {
      const gid = currentChat.id;
      const cached = groupBgCache16[gid];
      if (cached) { paintBgLayer16(layer, { type: 'custom', ...cached }); return; }
      if (cached === null) { paintBgLayer16(layer, null); return; }
      fetchGroupBg16(gid).then(() => { if (currentChat && currentChat.kind === 'group' && currentChat.id === gid) applyChatBg16(); });
      return;
    }
    /* 私聊回退：旧的本会话/全局背景（localStorage URL） */
    try {
      const per = currentChat ? localStorage.getItem('xc_bg_' + convKey(currentChat)) : null;
      const bg = per || localStorage.getItem('xc_bg_global') || '';
      paintBgLayer16(layer, bg ? { type: 'custom', url: bg, blur: 0, opacity: 1 } : null);
    } catch { paintBgLayer16(layer, null); }
  }
  /* 覆盖 app.js 的 applyChatBg（它在 openChat 包装里被调用） */
  if (typeof applyChatBg === 'function') { applyChatBg = function () { applyChatBg16(); }; }
  const _openChat36 = openChat;
  openChat = async function (kind, id) {
    const r = await _openChat36(kind, id);
    applyChatBg16();
    setupGroupSub();
    return r;
  };

  window.openChatBg16 = function () {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天'); return; }
    const isGroup = currentChat.kind === 'group';
    const myRole = isGroup ? ((typeof myGroupRole !== 'undefined' && myGroupRole) || 'member') : 'owner';
    const canGroupWide = isGroup && myRole === 'owner';
    const myLv = (typeof me !== 'undefined' && me && me.vip_level) || 0;
    let cur = bgGet16() || { type: 'none', blur: 6, opacity: 0.88, px: 50, py: 50, scope: 'me' };
    let draft = { ...cur };
    openModal(`<h3>聊天背景</h3>
      <div class="bg16-preview" id="bg16Preview">
        <div class="bg16-pv-layer" style="position:absolute;inset:0;overflow:hidden;"></div>
        <div class="pv-b pv-l">这条消息在背景上要清晰可读</div>
        <div class="pv-b pv-r">没问题，气泡照样清楚 ✅</div>
      </div>
      <div class="bg16-slider"><span>模糊</span><input type="range" id="bg16Blur" min="0" max="20" value="${draft.blur || 0}"><span id="bg16BlurV">${draft.blur || 0}px</span></div>
      <div class="bg16-slider"><span>透明</span><input type="range" id="bg16Opacity" min="30" max="100" value="${Math.round((draft.opacity != null ? draft.opacity : 0.9) * 100)}"><span id="bg16OpacityV">${Math.round((draft.opacity != null ? draft.opacity : 0.9) * 100)}%</span></div>
      <p style="font-size:12px;color:var(--muted);margin-top:6px;">小提示：在预览图上拖动可调整自定义图片的位置。</p>
      <h4 style="margin:14px 0 8px;">自定义图片</h4>
      <label class="primary" style="display:block;text-align:center;padding:12px;border-radius:12px;cursor:pointer;">⬆ 上传图片作背景<input type="file" id="bg16File" accept="image/*" hidden></label>
      <h4 style="margin:16px 0 8px;">预设背景</h4>
      <div class="bg16-grid">${BG_PRESETS.map(p => `
        <div class="bg16-thumb ${p.cls}" data-preset="${p.id}"><span class="bg16-tname">${esc(p.name)}</span>${p.svip ? '<span class="bg16-lock">SVIP</span>' : ''}</div>`).join('')}
        <div class="bg16-thumb" data-preset="__none" style="background:var(--panel2);"><span class="bg16-tname" style="color:var(--text2);background:none;">默认（无背景）</span></div>
      </div>
      ${isGroup ? `<h4 style="margin:16px 0 8px;">生效范围</h4>
      <div class="row" style="display:flex;gap:8px;">
        <button type="button" class="ghost" id="bg16ScopeMe" style="flex:1">仅自己可见</button>
        <button type="button" class="ghost" id="bg16ScopeAll" style="flex:1">群全员生效${canGroupWide ? '' : '（仅群主）'}</button>
      </div>` : ''}
      <div class="m-row">
        <button class="ghost" id="bg16Reset">恢复默认</button>
        <button class="ghost" onclick="closeModal()">取消</button>
        <button class="primary" id="bg16Apply">应用背景</button>
      </div>`);
    const pvLayer = document.querySelector('#bg16Preview .bg16-pv-layer');
    const paintPreview = () => paintBgLayer16(pvLayer, draft.type === 'none' ? null : draft);
    paintPreview();
    document.querySelectorAll('.bg16-thumb').forEach(t => {
      if (draft.type === 'preset' && draft.preset === t.dataset.preset) t.classList.add('sel');
      t.addEventListener('click', () => {
        const pid = t.dataset.preset;
        const p = BG_PRESETS.find(x => x.id === pid);
        if (p && p.svip && myLv < 2) { toast('这是 SVIP 专属背景，开通 SVIP 后可用'); return; }
        document.querySelectorAll('.bg16-thumb').forEach(x => x.classList.remove('sel'));
        t.classList.add('sel');
        draft = pid === '__none' ? { ...draft, type: 'none' } : { ...draft, type: 'preset', preset: pid };
        paintPreview();
      });
    });
    $('bg16File').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const c = await compressImage(f, 1080);
        const d = await upload('image', c);
        draft = { ...draft, type: 'custom', url: d.url, blur: draft.blur || 6, opacity: draft.opacity != null ? draft.opacity : 0.88 };
        document.querySelectorAll('.bg16-thumb').forEach(x => x.classList.remove('sel'));
        paintPreview();
        toast('图片已上传，调好模糊/透明度后点「应用背景」');
      } catch (err) { toast(err.message); }
    });
    $('bg16Blur').addEventListener('input', e => { draft.blur = Number(e.target.value); $('bg16BlurV').textContent = draft.blur + 'px'; paintPreview(); });
    $('bg16Opacity').addEventListener('input', e => { draft.opacity = Number(e.target.value) / 100; $('bg16OpacityV').textContent = e.target.value + '%'; paintPreview(); });
    /* 预览拖动调位置（仅自定义图） */
    const pv = $('bg16Preview');
    let drag = null;
    pv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, px: draft.px || 50, py: draft.py || 50 }; pv.setPointerCapture(e.pointerId); });
    pv.addEventListener('pointermove', e => {
      if (!drag || draft.type !== 'custom') return;
      const r = pv.getBoundingClientRect();
      draft.px = Math.max(0, Math.min(100, drag.px - (e.clientX - drag.x) / r.width * 100));
      draft.py = Math.max(0, Math.min(100, drag.py - (e.clientY - drag.y) / r.height * 100));
      paintPreview();
    });
    pv.addEventListener('pointerup', () => { drag = null; });
    let scope = draft.scope || 'me';
    const paintScope = () => {
      const m = $('bg16ScopeMe'), a = $('bg16ScopeAll');
      if (m) { m.classList.toggle('primary', scope === 'me'); m.classList.toggle('ghost', scope !== 'me'); }
      if (a) { a.classList.toggle('primary', scope === 'group'); a.classList.toggle('ghost', scope !== 'group'); }
    };
    if (isGroup) {
      paintScope();
      $('bg16ScopeMe').addEventListener('click', () => { scope = 'me'; paintScope(); });
      $('bg16ScopeAll').addEventListener('click', () => {
        if (!canGroupWide) { toast('只有群主可以设置全员群背景；你上传的背景可以选「仅自己可见」'); return; }
        scope = 'group'; paintScope();
      });
    }
    $('bg16Reset').addEventListener('click', async () => {
      bgSet16(null);
      if (isGroup && canGroupWide) {
        try { await api('/api/f38/groups/' + currentChat.id + '/bg', { method: 'PUT', body: { url: '', blur: 8, opacity: 0.85 } }); delete groupBgCache16[currentChat.id]; } catch {}
      }
      closeModal(); toast('已恢复默认背景');
    });
    $('bg16Apply').addEventListener('click', async () => {
      if (isGroup && scope === 'group') {
        if (!canGroupWide) { toast('只有群主可以设置全员群背景'); return; }
        if (draft.type !== 'custom' || !draft.url) { toast('全员群背景请选择「自定义图片」（预设背景只作用于自己这边）'); return; }
        try {
          await api('/api/f38/groups/' + currentChat.id + '/bg', { method: 'PUT', body: { url: draft.url, blur: draft.blur || 0, opacity: draft.opacity != null ? draft.opacity : 0.9 } });
          groupBgCache16[currentChat.id] = { url: draft.url, blur: draft.blur || 0, opacity: draft.opacity != null ? draft.opacity : 0.9 };
          bgSet16(null); // 群公共背景生效，个人侧不再覆盖
          closeModal(); toast('已设为全员群背景');
        } catch (err) { toast(err.message); }
        return;
      }
      draft.scope = 'me';
      bgSet16(draft.type === 'none' ? null : draft);
      closeModal(); toast('背景已应用');
    });
  };
  /* 旧「背景」按钮的程序化入口（features30 等会 click 它）改走新面板：直接接管其 onclick */
  function setupBgReroute() {
    const b = $('btnChatBg');
    if (b && !b._reroute16) { b._reroute16 = true; b.onclick = () => window.openChatBg16(); }
  }

  /* ================= 总装 ================= */
  function tick() { setupEyes(); setupMutual(); setupChatHead(); setupPanel36(); setupVoice(); setupComposer(); setupGroupSub(); decorateNumBubbles(); setupBgReroute(); }
  document.addEventListener('DOMContentLoaded', tick);
  tick();
  setInterval(tick, 1200);
})();
