/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f31：悬浮窗系统 + 灵动岛（应用内顶部药丸岛）。
   口径：岛是应用内实现——顶部居中黑药丸围绕挖孔区展开（safe-area 适配 + 设置微调偏移），
   不是系统级真岛；网页/普通应用做不到压在其他应用之上，这里不装。
   红线：任一模态框（含支付密码键盘）打开时，球/窗/岛全部自动隐藏，绝不遮挡；
   钱包窗只读展示；不采集任何数据。设置全部存云端（/api/f31），跨设备同步。 */
(function () {
  'use strict';
  const css = `
  .f31-ball{position:fixed;z-index:610;width:52px;height:52px;border-radius:50%;background:linear-gradient(135deg,#07c160,#06ad56);
    color:#fff;font-size:24px;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.28);
    cursor:pointer;user-select:none;touch-action:none;transition:opacity .25s}
  .f31-ball:active{transform:scale(.94)}
  .f31-menu{position:fixed;z-index:615;width:196px;max-height:62vh;overflow:auto;background:var(--panel,#fff);color:var(--text,#111);
    border-radius:16px;box-shadow:0 12px 34px rgba(0,0,0,.25);padding:8px}
  .f31-menu button{display:flex;width:100%;align-items:center;gap:8px;padding:9px 10px;border:0;background:transparent;color:inherit;
    font-size:14px;border-radius:10px;cursor:pointer;text-align:left}
  .f31-menu button:hover{background:rgba(127,127,127,.12)}
  .f31-menu button:disabled{opacity:.45;cursor:not-allowed}
  .f31-menu .f31-mh{font-size:12px;opacity:.6;padding:4px 10px}
  .f31-win{position:fixed;z-index:600;width:300px;max-width:92vw;background:var(--panel,#fff);color:var(--text,#111);
    border-radius:16px;box-shadow:0 14px 38px rgba(0,0,0,.28);overflow:hidden;display:flex;flex-direction:column}
  .f31-win.focused{box-shadow:0 18px 44px rgba(0,0,0,.36)}
  .f31-win-h{display:flex;align-items:center;gap:6px;padding:9px 12px;background:linear-gradient(135deg,#07c160,#06ad56);color:#fff;
    font-size:14px;font-weight:600;cursor:move;touch-action:none;user-select:none}
  .f31-win-h .f31-t{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .f31-win-h button{border:0;background:rgba(255,255,255,.18);color:#fff;width:24px;height:24px;border-radius:8px;cursor:pointer;font-size:13px;line-height:1}
  .f31-win-b{padding:10px 12px;font-size:13.5px;max-height:46vh;overflow:auto}
  .f31-win-b input[type=text],.f31-win-b textarea,.f31-win-b input[type=number]{width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid rgba(127,127,127,.35);border-radius:9px;background:transparent;color:inherit;font-size:13.5px}
  .f31-win-b button.act{background:#07c160;color:#fff;border:0;padding:7px 12px;border-radius:9px;cursor:pointer;font-size:13px}
  .f31-win-b button.ghost2{background:transparent;color:inherit;border:1px solid rgba(127,127,127,.4);padding:6px 10px;border-radius:9px;cursor:pointer;font-size:13px}
  .f31-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 0;border-bottom:1px dashed rgba(127,127,127,.18)}
  .f31-row:last-child{border-bottom:0}
  .f31-muted{opacity:.62;font-size:12px}
  body.f31-modal-open .f31-ball,body.f31-modal-open .f31-win,body.f31-modal-open .f31-island,body.f31-modal-open .f31-menu{visibility:hidden!important;opacity:0!important;pointer-events:none!important}
  .f31-island{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 8px);transform:translateX(-50%) translateY(-8px) scale(.92);
    z-index:620;background:#000;color:#fff;border-radius:999px;padding:7px 14px;display:flex;align-items:center;gap:9px;
    max-width:min(92vw,430px);box-shadow:0 10px 28px rgba(0,0,0,.4);opacity:0;pointer-events:none;cursor:pointer;
    transition:all .38s cubic-bezier(.34,1.4,.44,1);font-size:13.5px}
  .f31-island.show{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0) scale(1)}
  .f31-island.expanded{border-radius:26px;padding:12px 16px}.f31-island{max-width:min(92vw,420px);max-height:96px;overflow:hidden}.f31-island svg{flex:none;vertical-align:middle}
  .f31-island img{width:26px;height:26px;border-radius:50%;object-fit:cover;flex:none}
  .f31-island .f31-i-t{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .f31-island .f31-i-s{opacity:.75;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:230px}
  .f31-island button{border:0;border-radius:999px;padding:5px 12px;font-size:12.5px;cursor:pointer;flex:none}
  .f31-island .ok{background:#07c160;color:#fff}.f31-island .no{background:#3a3a3c;color:#fff}
  .f31-island.msgtip35{background:rgba(28,28,32,.82);-webkit-backdrop-filter:blur(18px) saturate(1.5);backdrop-filter:blur(18px) saturate(1.5);border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:8px 14px 8px 10px;min-width:min(78vw,340px)}
  @supports not ((backdrop-filter:blur(4px)) or (-webkit-backdrop-filter:blur(4px))){.f31-island.msgtip35{background:rgba(28,28,32,.96)}}
  .f31-tip-ic{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;flex:none}
  .f31-ring35{flex:none;transform:rotate(-90deg)}
  .f31-ring35 circle{fill:none;stroke-width:2.6}
  .f31-ring35 .bg{stroke:rgba(255,255,255,.22)}
  .f31-ring35 .fg{stroke:#fff;stroke-linecap:round;stroke-dasharray:56.5;stroke-dashoffset:0}
  .f31-island.show .f31-ring35 .fg{animation:f31ring35 3s linear forwards}
  @keyframes f31ring35{to{stroke-dashoffset:56.5}}
  .f31-calc{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:8px}
  .f31-calc button{padding:10px 0;border:0;border-radius:10px;background:rgba(127,127,127,.14);color:inherit;font-size:15px;cursor:pointer}
  .f31-calc button.op{background:#07c160;color:#fff}
  .f31-todo-done{text-decoration:line-through;opacity:.55}
  #callLayer.f31-mini, #lv27Layer.f31-mini{inset:auto!important;right:10px;bottom:86px;width:196px;height:auto;border-radius:16px;overflow:hidden;box-shadow:0 14px 34px rgba(0,0,0,.4)}
  #callLayer.f31-mini .call-box{width:100%;padding:10px;border-radius:16px}
  #callLayer.f31-mini .call-btns button{padding:7px 12px;font-size:12.5px}
  #lv27Layer.f31-mini{height:300px}
  #lv27Layer.f31-mini .lv27-side{display:none}
  .f31-mini-btn{position:absolute;top:8px;right:8px;z-index:50;background:rgba(0,0,0,.55);color:#fff;border:0;border-radius:999px;padding:5px 11px;font-size:12px;cursor:pointer}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const Y = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const PC = p => { const v = Number(p || 0); return `<span style="color:${v >= 0 ? '#e60012' : '#00a651'};font-weight:600;">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</span>`; };
  let inited = false, CFG = null, S = {};       // CFG=云端配置；S=个人设置（字符串）
  const wins = new Map();                        // id -> {el, render}
  let zTop = 600;
  const FEATURES = [
    ['ball_menu', '🧭 快捷菜单', '悬浮球菜单本体'],
    ['call_mini', '📞 通话小窗', '通话中切页面不断线'],
    ['live_mini', '📺 直播小窗', '退房小窗续看'],
    ['feed_pip', '🎬 视频画中画', '快刷视频小窗续播'],
    ['voice_bar', '🎧 语音播放条', '长语音切页不断播'],
    ['msg_preview', '💬 消息预览', '新消息顶部胶囊轻提示（点开直达会话）'],
    ['redpacket_tip', '🧧 红包提醒窗', '红包来了点直达'],
    ['memo', '📝 悬浮备忘', '随手记 · 云端保存'],
    ['todo', '✅ 悬浮待办', '清单勾选 · 云端保存'],
    ['calculator', '🧮 计算器', '转账前随手算'],
    ['timer', '⏱ 计时器/秒表', '到点震动+岛提醒'],
    ['lottery_cd', '🎟 彩票倒计时', '距开奖 + 我的票'],
    ['stock_watch', '📈 自选股行情', '30 秒刷新'],
    ['wallet_mini', '👛 钱包窗', '余额+今日收支（只读）'],
    ['my_qrcode', '🔳 我的二维码', '随时调出给人扫'],
    ['loc_status', '📍 定位共享状态', '共享中状态+一键停'],
    ['transfer_progress', '📤 传输进度窗', '上下传统一进度'],
    ['group_game', '🎮 群游戏窗', '成语接龙进度'],
    ['owner_contact', '🛎 站长直达', '一键给站长发消息'],
    ['dnd', '🌙 勿扰窗', '一键静音 1 小时'],
  ];
  const ISLANDS = [
    ['call', '来电'], ['message', '新私聊消息'], ['call_timer', '通话计时常驻'],
    ['voice', '语音播放中'], ['live_start', '关注的人开播'], ['redpacket', '红包来了'],
    ['lottery_win', '彩票中奖'], ['timer_done', '计时器到点'], ['transfer_done', '传输完成'],
    ['stock_alert', '自选股涨跌超 5%'],
  ];
  const featOn = k => !CFG || !CFG.site || CFG.site.features[k] !== false;
  const islandOn = k => S.island_enabled !== '0' && featIslandCfg(k);
  function featIslandCfg(k) {
    if (CFG && CFG.site && CFG.site.island[k] === false) return false;
    try { const m = JSON.parse(S.island_events || '{}'); if (m[k] === false) return false; } catch {}
    return true;
  }
  const dndActive = () => Number(S.dnd_until || 0) > Date.now();
  function saveSetting(key, value) {
    S[key] = String(value);
    try { localStorage.setItem('xc_f31_' + key, String(value)); } catch {}
    api('/api/f31/settings', { method: 'PUT', body: { key, value: String(value) } }).catch(() => {});
  }

  /* ---------------- 悬浮窗管理器 ---------------- */
  function persistOpen() {
    const arr = [...wins.entries()].map(([id, w]) => ({ id, x: w.el.offsetLeft, y: w.el.offsetTop }));
    saveSetting('float_open', JSON.stringify(arr));
  }
  function makeDraggable(handle, el, onEnd) {
    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button,input,textarea,select,a')) return;
      const sx = e.clientX - el.offsetLeft, sy = e.clientY - el.offsetTop;
      const mv = ev => {
        el.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - sx)) + 'px';
        el.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - sy)) + 'px';
        el.style.right = 'auto'; el.style.bottom = 'auto';
      };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (onEnd) onEnd(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
  }
  function openWin(id, title, render) {
    if (!featOn(id) && id !== 'ball_menu') { toast('该悬浮玩法已被站长关闭'); return null; }
    if (S.float_enabled === '0') { toast('悬浮窗总开关是关的，去设置里打开'); return null; }
    if (wins.has(id)) { focusWin(id); const w = wins.get(id); if (render) render(w.body); return w; }
    const el = document.createElement('div'); el.className = 'f31-win'; el.dataset.wid = id;
    el.style.opacity = String((Number(S.float_opacity || 100)) / 100);
    const idx = wins.size % 6;
    el.style.left = Math.max(6, innerWidth - 330 - idx * 18) + 'px';
    el.style.top = (90 + idx * 26) + 'px';
    el.innerHTML = `<div class="f31-win-h"><span class="f31-t">${esc(title)}</span>
      <button data-a="col" title="收起全部">▽</button><button data-a="x" title="关闭">✕</button></div><div class="f31-win-b"></div>`;
    document.body.appendChild(el);
    const body = el.querySelector('.f31-win-b');
    const w = { el, body };
    wins.set(id, w);
    makeDraggable(el.querySelector('.f31-win-h'), el, persistOpen);
    el.addEventListener('pointerdown', () => focusWin(id), true);
    el.querySelector('[data-a=x]').onclick = () => closeWin(id);
    el.querySelector('[data-a=col]').onclick = collapseAll;
    if (render) render(body);
    focusWin(id); persistOpen();
    return w;
  }
  function focusWin(id) {
    wins.forEach((w, k) => w.el.classList.toggle('focused', k === id));
    const w = wins.get(id); if (w) w.el.style.zIndex = ++zTop;
  }
  function closeWin(id) { const w = wins.get(id); if (w) { w.el.remove(); wins.delete(id); persistOpen(); } }
  function collapseAll() { [...wins.keys()].forEach(closeWin); toast('悬浮窗已全部收起'); }
  window.F31 = { openWin, closeWin, collapseAll, island: null, featOn };

  /* ---------------- 灵动岛 ---------------- */
  const islandEl = document.createElement('div');
  islandEl.className = 'f31-island'; islandEl.id = 'f31Island';
  document.body.appendChild(islandEl);
  const islandQueue = [];
  let islandBusy = false, islandTimer = null, stickyIsland = null; // sticky: {key, html, onClick}
  function islandPos() {
    islandEl.style.top = `calc(env(safe-area-inset-top, 0px) + ${8 + Number(S.island_offset_y || 0)}px)`;
    islandEl.style.marginLeft = Number(S.island_offset_x || 0) + 'px';
  }
  function renderIsland(item) {
    islandEl.dataset.sticky = item.sticky ? item.key : '';
    islandEl.classList.toggle('msgtip35', !!item.msgTip);
    if (item.msgTip) {
      // (35·D) 消息预览 = 顶部胶囊玻璃轻提示：左线性图标 / 中「消息预览」+摘要 / 右 3 秒倒计时环；上滑提前关；点按直达会话
      islandEl.innerHTML = `<span class="f31-tip-ic">${ic20('chat', 18)}</span>
        <span style="min-width:0; flex:1;"><div class="f31-i-t">消息预览 · ${esc(item.title || '')}</div><div class="f31-i-s">${esc(item.sub || '')}</div></span>
        <svg class="f31-ring35" viewBox="0 0 24 24" width="22" height="22"><circle class="bg" cx="12" cy="12" r="9"/><circle class="fg" cx="12" cy="12" r="9"/></svg>`;
    } else {
      islandEl.innerHTML = `${item.avatar ? `<img src="${esc(item.avatar)}" alt="">` : `<span style="font-size:17px;">${item.icon ? (window.iconHtml20 ? iconHtml20(item.icon) : esc(item.icon)) : ic20('bell', 17)}</span>`}
        <span style="min-width:0;"><div class="f31-i-t">${esc(item.title || '')}</div>${item.sub ? `<div class="f31-i-s">${esc(item.sub)}</div>` : ''}</span>
        ${item.actions || ''}`;
    }
    islandEl.classList.toggle('expanded', !!item.expanded);
    islandPos();
    islandEl.classList.add('show');
    islandEl.onclick = e => {
      if (e.target.closest('button')) return;
      hideIsland(); if (item.onClick) item.onClick();
    };
    if (item.msgTip) {
      let sy = null;
      islandEl.onpointerdown = e => { sy = e.clientY; };
      islandEl.onpointerup = e => { if (sy != null && sy - e.clientY > 24) hideIsland(); sy = null; };
    } else islandEl.onpointerdown = islandEl.onpointerup = null;
    if (item.bind) item.bind(islandEl);
  }
  function hideIsland() {
    islandEl.classList.remove('show');
    clearTimeout(islandTimer); islandBusy = false;
    setTimeout(nextIsland, 260);
  }
  function nextIsland() {
    if (islandBusy) return;
    const item = islandQueue.shift();
    if (item) {
      islandBusy = true; renderIsland(item);
      islandTimer = setTimeout(hideIsland, item.duration || Number(S.island_stay_ms || 3600));
    } else if (stickyIsland && !dndActive()) {
      islandBusy = false; renderIsland(stickyIsland); islandEl.classList.add('show');
    }
  }
  function island(item) {
    if (!islandOn(item.key || 'message')) return;
    if (dndActive() && item.key !== 'call') return;
    islandQueue.push(item); nextIsland();
  }
  function setSticky(key, item) {
    if (item && S.island_enabled === '0') return;
    if (item) { stickyIsland = { ...item, key, sticky: true }; if (!islandBusy && !islandQueue.length) nextIsland(); }
    else if (stickyIsland && stickyIsland.key === key) { stickyIsland = null; if (!islandBusy) { islandEl.classList.remove('show'); setTimeout(nextIsland, 200); } }
  }
  window.F31.island = island; window.F31.setSticky = setSticky;

  /* ---------------- 悬浮球 + 菜单 ---------------- */
  let ball = null, menuEl = null;
  function ballPosRestore() {
    try {
      const p = JSON.parse(S.float_ball_pos || 'null');
      if (p && typeof p.y === 'number') { ball.style.top = Math.min(innerHeight - 70, Math.max(8, p.y)) + 'px'; ball.style[p.side === 'left' ? 'left' : 'right'] = '10px'; if (p.side === 'left') ball.style.right = 'auto'; return; }
    } catch {}
    ball.style.right = '10px'; ball.style.top = '46%';
  }
  function buildBall() {
    if (ball) return;
    ball = document.createElement('div'); ball.className = 'f31-ball'; ball.textContent = '🧭'; ball.title = '悬浮窗';
    document.body.appendChild(ball); ballPosRestore();
    let moved = false;
    ball.addEventListener('pointerdown', e => {
      moved = false;
      const sx = e.clientX, sy = e.clientY, ox = ball.offsetLeft, oy = ball.offsetTop;
      const mv = ev => {
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 6) moved = true;
        ball.style.left = Math.max(0, Math.min(innerWidth - 52, ox + ev.clientX - sx)) + 'px';
        ball.style.top = Math.max(0, Math.min(innerHeight - 52, oy + ev.clientY - sy)) + 'px';
        ball.style.right = 'auto';
      };
      const up = () => {
        removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
        const side = ball.offsetLeft + 26 < innerWidth / 2 ? 'left' : 'right';
        ball.style.left = side === 'left' ? '10px' : 'auto'; ball.style.right = side === 'right' ? '10px' : 'auto';
        saveSetting('float_ball_pos', JSON.stringify({ side, y: ball.offsetTop }));
        if (!moved) toggleMenu();
      };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
  }
  function toggleMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; return; }
    if (!featOn('ball_menu')) { toast('悬浮球菜单已被站长关闭'); return; }
    menuEl = document.createElement('div'); menuEl.className = 'f31-menu';
    const r = ball.getBoundingClientRect();
    menuEl.style.top = Math.min(innerHeight - 320, r.bottom + 6) + 'px';
    if (r.left > innerWidth / 2) menuEl.style.right = '10px'; else menuEl.style.left = '10px';
    menuEl.innerHTML = `<div class="f31-mh">悬浮窗 · 点开即用</div>` + FEATURES.filter(([k]) => k !== 'ball_menu').map(([k, name, desc]) =>
      `<button data-f="${k}" ${featOn(k) ? '' : 'disabled'}><span>${name}</span><span class="f31-muted" style="margin-left:auto;">${featOn(k) ? desc : '站长已关'}</span></button>`).join('')
      + `<button data-f="__settings"><span>悬浮与岛设置</span></button><button data-f="__collapse"><span>▽ 收起全部小窗</span></button>`;
    document.body.appendChild(menuEl);
    menuEl.querySelectorAll('button[data-f]').forEach(b => b.onclick = () => {
      const k = b.dataset.f; toggleMenu();
      if (k === '__collapse') return collapseAll();
      if (k === '__settings') return openFloatSettings();
      openFeature(k);
    });
    setTimeout(() => document.addEventListener('pointerdown', function h(e) {
      if (menuEl && !menuEl.contains(e.target) && e.target !== ball) { toggleMenu(); document.removeEventListener('pointerdown', h); }
    }), 0);
  }

  /* ================= 20 个玩法 ================= */
  function openFeature(k) {
    const R = RENDER[k];
    if (!R) { toast('功能不存在'); return; }
    if (['call_mini', 'live_mini', 'feed_pip', 'voice_bar', 'msg_preview', 'redpacket_tip', 'loc_status', 'transfer_progress', 'group_game'].includes(k)) { R(); return; }
    const meta = FEATURES.find(f => f[0] === k);
    openWin(k, meta ? meta[1] : k, R);
  }
  const RENDER = {};

  /* 1 ball_menu：菜单本体在 toggleMenu；这里给一个说明窗 */
  RENDER.ball_menu = body => { body.innerHTML = '<div class="f31-muted">点悬浮球即可打开快捷菜单：扫码、发动态、转账、红包、签到都在里面直达。</div>'; };

  /* 2 通话小窗：把既有 #callLayer 切成小窗（同一 DOM，通话不断） */
  RENDER.call_mini = () => {
    const el = $('callLayer');
    if (!el || el.style.display === 'none') { toast('当前没有进行中的通话'); return; }
    el.classList.toggle('f31-mini');
    if (el.classList.contains('f31-mini')) {
      addMiniBtn(el, () => el.classList.remove('f31-mini'));
      island({ key: 'call_timer', icon: ic20('phone', 16), title: '通话已切小窗', sub: '点小窗可回全屏' });
    }
  };
  function addMiniBtn(layer, restore) {
    if (layer.querySelector('.f31-mini-btn')) return;
    const b = document.createElement('button'); b.className = 'f31-mini-btn'; b.textContent = '⤢ 全屏';
    b.onclick = e => { e.stopPropagation(); restore(); b.remove(); };
    layer.appendChild(b);
  }

  /* 3 直播小窗：既有 #lv27Layer 切小窗 */
  RENDER.live_mini = () => {
    const el = $('lv27Layer');
    if (!el) { toast('当前不在直播间里'); return; }
    el.classList.toggle('f31-mini');
    if (el.classList.contains('f31-mini')) addMiniBtn(el, () => el.classList.remove('f31-mini'));
  };

  /* 4 快刷画中画：优先用浏览器原生 PiP，其次站内小窗（移动视频元素到悬浮窗） */
  RENDER.feed_pip = async () => {
    const v = document.querySelector('#vf27Layer video:not([paused])') || document.querySelector('video:not([paused])');
    if (!v) { toast('先在快刷里播放一个视频'); return; }
    if (document.pictureInPictureEnabled && v.requestPictureInPicture) {
      try { await v.requestPictureInPicture(); toast('🎬 已进入画中画，刷别的页面也能看'); return; } catch {}
    }
    toast('当前浏览器不支持画中画');
  };

  /* 5 语音播放条：控制 app.js 的 curAudio */
  RENDER.voice_bar = () => {
    if (typeof curAudio === 'undefined' || !curAudio) { toast('先点一条语音开始播放'); return; }
    const meta = FEATURES.find(f => f[0] === 'voice_bar');
    const w = openWin('voice_bar', meta[1], body => {
      body.innerHTML = `<div class="f31-row"><span>🎧 正在播放语音</span><b class="f31-vp">0%</b></div>
        <div style="height:6px;background:rgba(127,127,127,.2);border-radius:3px;margin:8px 0;"><div class="f31-vbar" style="height:100%;width:0%;background:#07c160;border-radius:3px;"></div></div>
        <div style="display:flex;gap:8px;"><button class="act f31-vtoggle">⏸ 暂停</button><button class="ghost2 f31-vstop">⏹ 停播关窗</button></div>`;
      const bar = body.querySelector('.f31-vbar'), pct = body.querySelector('.f31-vp'), tg = body.querySelector('.f31-vtoggle');
      const iv = setInterval(() => {
        if (!wins.has('voice_bar')) { clearInterval(iv); return; }
        if (typeof curAudio === 'undefined' || !curAudio) { clearInterval(iv); return; }
        const p = curAudio.duration ? Math.round(curAudio.currentTime / curAudio.duration * 100) : 0;
        bar.style.width = p + '%'; pct.textContent = p + '%';
        tg.textContent = curAudio.paused ? '▶ 继续' : '⏸ 暂停';
        if (curAudio.ended) { clearInterval(iv); closeWin('voice_bar'); setSticky('voice', null); }
      }, 300);
      tg.onclick = () => { if (curAudio) curAudio.paused ? curAudio.play() : curAudio.pause(); };
      body.querySelector('.f31-vstop').onclick = () => { if (curAudio) { curAudio.pause(); } closeWin('voice_bar'); setSticky('voice', null); };
    });
    return w;
  };

  /* 6 (35·D) 消息预览：绿色大窗已废除，统一走顶部胶囊轻提示（与灵动岛同一套实现，不再另开窗口）；
     原窗的快捷回复收进「点提示条直达会话」，不在大窗里回复。手动从悬浮菜单点开时重播最近一条提示。 */
  let lastPreview = null;
  function showMsgTip35(m) {
    island({ key: 'message', msgTip: true, title: m.name, sub: m.text, duration: 3000, onClick: () => openChat(m.kind, m.chatId) });
  }
  RENDER.msg_preview = () => {
    if (!lastPreview) { toast('暂无新消息预览'); return; }
    showMsgTip35(lastPreview);
  };

  /* 7 红包提醒窗 */
  let lastPacket = null;
  RENDER.redpacket_tip = () => {
    const meta = FEATURES.find(f => f[0] === 'redpacket_tip');
    openWin('redpacket_tip', meta[1], body => {
      if (!lastPacket) { body.innerHTML = '<div class="f31-muted">暂无红包。群里/私聊来红包时这里会第一时间提醒。</div>'; return; }
      body.innerHTML = `<div style="text-align:center;padding:6px 0;">
        <div style="font-size:40px;">🧧</div><div><b>${esc(lastPacket.name)}</b> 发来红包</div>
        <div class="f31-muted">${esc(lastPacket.blessing || '恭喜发财，大吉大利')}</div>
        <button class="act" style="margin-top:10px;">去抢红包 →</button></div>`;
      body.querySelector('button').onclick = () => { closeWin('redpacket_tip'); openChat(lastPacket.kind, lastPacket.chatId); };
    });
  };

  /* 8 备忘（云端） */
  RENDER.memo = body => {
    body.innerHTML = `<textarea class="f31-memo" rows="7" maxlength="5000" placeholder="随手记，自动存云端，换设备也在…"></textarea>
      <div class="f31-muted f31-memo-st" style="margin-top:6px;">加载中…</div>`;
    const ta = body.querySelector('.f31-memo'), stEl = body.querySelector('.f31-memo-st');
    api('/api/f31/memo').then(d => { ta.value = d.content || ''; stEl.textContent = '已同步云端 ☁️'; }).catch(() => { stEl.textContent = '加载失败'; });
    let deb = null;
    ta.addEventListener('input', () => {
      stEl.textContent = '输入中…';
      clearTimeout(deb);
      deb = setTimeout(() => api('/api/f31/memo', { method: 'PUT', body: { content: ta.value } })
        .then(() => { stEl.textContent = '已存云端 ☁️ ' + new Date().toLocaleTimeString(); })
        .catch(() => { stEl.textContent = '保存失败，检查网络'; }), 600);
    });
  };

  /* 9 待办（云端） */
  RENDER.todo = body => {
    body.innerHTML = `<div style="display:flex;gap:6px;"><input type="text" class="f31-tin" placeholder="加一条待办，回车添加" maxlength="200"><button class="act f31-tadd">加</button></div>
      <div class="f31-tlist" style="margin-top:6px;"></div>`;
    const list = body.querySelector('.f31-tlist'), inp = body.querySelector('.f31-tin');
    const draw = async () => {
      const rows = await api('/api/f31/todos').catch(() => []);
      list.innerHTML = rows.map(t => `<div class="f31-row"><label style="display:flex;gap:7px;align-items:center;flex:1;cursor:pointer;">
        <input type="checkbox" data-id="${t.id}" ${t.done ? 'checked' : ''}><span class="${t.done ? 'f31-todo-done' : ''}">${esc(t.text)}</span></label>
        <button class="ghost2" data-del="${t.id}">删</button></div>`).join('') || '<div class="f31-muted">还没有待办</div>';
      list.querySelectorAll('input[type=checkbox]').forEach(c => c.onchange = async () => { await api('/api/f31/todos/' + c.dataset.id, { method: 'PUT', body: { done: c.checked } }).catch(() => {}); draw(); });
      list.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await api('/api/f31/todos/' + b.dataset.del, { method: 'DELETE' }).catch(() => {}); draw(); });
    };
    const add = async () => { const v = inp.value.trim(); if (!v) return; await api('/api/f31/todos', { method: 'POST', body: { text: v } }).catch(e => toast(uiErrText38(e))); inp.value = ''; draw(); };
    body.querySelector('.f31-tadd').onclick = add;
    inp.onkeydown = e => { if (e.key === 'Enter') add(); };
    draw();
  };

  /* 10 计算器 */
  RENDER.calculator = body => {
    body.innerHTML = `<input type="text" class="f31-cdisp" readonly value="0" style="text-align:right;font-size:19px;font-weight:700;">
      <div class="f31-calc">${['C', '←', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '-', '1', '2', '3', '+', '0', '.', '=', ''].map(k =>
        k ? `<button data-k="${k}" class="${['÷', '×', '-', '+', '=', 'C'].includes(k) ? 'op' : ''}">${k}</button>` : '<span></span>').join('')}</div>`;
    const disp = body.querySelector('.f31-cdisp');
    let expr = '';
    body.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (k === 'C') expr = '';
      else if (k === '←') expr = expr.slice(0, -1);
      else if (k === '=') {
        try { const v = Function('return (' + expr.replace(/×/g, '*').replace(/÷/g, '/').replace(/%/g, '/100') + ')')(); expr = String(Math.round(Number(v) * 100) / 100); }
        catch { expr = ''; toast('算式不对'); }
      } else expr += k;
      disp.value = expr || '0';
    });
  };

  /* 11 计时器/秒表 */
  const timer31 = { iv: null, endAt: 0, swStart: 0, swElapsed: 0, mode: '' };
  RENDER.timer = body => {
    body.innerHTML = `<div style="display:flex;gap:6px;align-items:center;"><input type="number" class="f31-tmin" min="1" max="999" value="5" style="width:76px;"><span>分钟倒计时</span>
      <button class="act f31-tgo">开始</button><button class="ghost2 f31-tstop">停</button></div>
      <div class="f31-tdisp" style="font-size:26px;font-weight:700;text-align:center;padding:8px 0;">00:00</div>
      <div style="display:flex;gap:6px;"><button class="ghost2 f31-sw" style="flex:1;">⏱ 秒表开始</button><button class="ghost2 f31-swlap" style="flex:1;">秒表归零</button></div>`;
    const disp = body.querySelector('.f31-tdisp');
    const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
    const stop = () => { clearInterval(timer31.iv); timer31.iv = null; timer31.mode = ''; };
    body.querySelector('.f31-tgo').onclick = () => {
      stop();
      const min = Math.max(1, Math.min(999, Number(body.querySelector('.f31-tmin').value) || 5));
      timer31.endAt = Date.now() + min * 60000; timer31.mode = 'cd';
      saveSetting('timer_state', JSON.stringify({ endAt: timer31.endAt }));
      timer31.iv = setInterval(() => {
        const left = timer31.endAt - Date.now();
        if (wins.has('timer')) disp.textContent = fmt(left);
        if (left <= 0) { stop(); saveSetting('timer_state', ''); timerDone(); }
      }, 250);
      toast('⏱ 倒计时开始：' + min + ' 分钟');
    };
    body.querySelector('.f31-tstop').onclick = () => { stop(); disp.textContent = '00:00'; saveSetting('timer_state', ''); };
    body.querySelector('.f31-sw').onclick = e => {
      if (timer31.mode === 'sw') { stop(); e.target.textContent = '⏱ 秒表开始'; return; }
      stop(); timer31.mode = 'sw'; timer31.swStart = Date.now(); e.target.textContent = '⏸ 秒表暂停';
      timer31.iv = setInterval(() => { if (wins.has('timer')) disp.textContent = fmt(Date.now() - timer31.swStart); }, 200);
    };
    body.querySelector('.f31-swlap').onclick = () => { if (timer31.mode === 'sw') { stop(); timer31.mode = ''; } if (wins.has('timer')) disp.textContent = '00:00'; };
    // 恢复云端未完成的倒计时
    try {
      const saved = JSON.parse(S.timer_state || 'null');
      if (saved && saved.endAt > Date.now()) { body.querySelector('.f31-tmin').value = Math.ceil((saved.endAt - Date.now()) / 60000); body.querySelector('.f31-tgo').click(); }
    } catch {}
  };
  function timerDone() {
    try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
    island({ key: 'timer_done', icon: ic20('clock', 16), title: '计时到点啦', sub: '悬浮计时器已结束', expanded: true, duration: 6000 });
    toast('⏰ 计时到点！');
  }

  /* 12 彩票倒计时 */
  RENDER.lottery_cd = body => {
    const draw = async () => {
      const d = await api('/api/f31/lottery-mini').catch(() => null);
      if (!d) { body.innerHTML = '<div class="f31-muted">加载失败</div>'; return; }
      const left = Math.max(0, d.next_draw_at - Date.now());
      const h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000), s = Math.floor(left % 60000 / 1000);
      body.innerHTML = `<div class="f31-row"><span>🎟 距今日 12:00 开奖</span><b>${h}时${m}分${s}秒</b></div>
        <div class="f31-row"><span>我未开奖的票</span><b>${d.my_pending} 张</b></div>
        <div class="f31-row"><span>待领奖</span><b>${d.unclaimed_count} 张${d.unclaimed_count ? ' · ' + Y(d.unclaimed_cents) : ''}</b></div>
        <div class="f31-muted" style="margin-top:6px;">每 10 秒自动刷新</div>`;
    };
    draw();
    const iv = setInterval(() => { if (!wins.has('lottery_cd')) { clearInterval(iv); return; } draw(); }, 10000);
  };

  /* 13 自选股行情（30 秒刷新；涨红跌绿 = 站内既有口径） */
  RENDER.stock_watch = body => {
    const draw = async () => {
      const rows = await api('/api/f31/watch').catch(() => []);
      body.innerHTML = `<div class="f31-slist">${rows.map(r => r.missing
        ? `<div class="f31-row"><span>${esc(r.key)}</span><span class="f31-muted">已下市</span></div>`
        : `<div class="f31-row"><span><b>${esc(r.name)}</b> <span class="f31-muted">${esc(r.code)}</span></span><span>${Y(r.price_cents)} ${PC(r.change_pct)}</span>
           <button class="ghost2" data-rm="${esc(r.key)}">删</button></div>`).join('') || '<div class="f31-muted">还没有自选股，下面加一只</div>'}</div>
        <div style="display:flex;gap:6px;margin-top:8px;"><input type="text" class="f31-sadd" placeholder="代码如 600519 / GOLD"><button class="act f31-sbtn">加自选</button></div>
        <div class="f31-muted" style="margin-top:6px;">每 30 秒刷新 · 行情为站内统一价</div>`;
      body.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await api('/api/f31/watch/' + encodeURIComponent(b.dataset.rm), { method: 'DELETE' }).catch(() => {}); draw(); });
      body.querySelector('.f31-sbtn').onclick = async () => {
        const v = body.querySelector('.f31-sadd').value.trim(); if (!v) return;
        const r = await api('/api/f31/watch', { method: 'POST', body: { key: v } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) draw();
      };
    };
    draw();
    const iv = setInterval(() => { if (!wins.has('stock_watch')) { clearInterval(iv); return; } draw(); }, 30000);
  };

  /* 14 钱包窗（只读） */
  RENDER.wallet_mini = body => {
    const draw = async () => {
      const d = await api('/api/f31/wallet-mini').catch(() => null);
      if (!d) { body.innerHTML = '<div class="f31-muted">钱包未开通或加载失败</div>'; return; }
      body.innerHTML = `<div style="text-align:center;padding:4px 0;"><div class="f31-muted">余额</div>
        <div style="font-size:26px;font-weight:800;">${Y(d.balance_cents)}</div></div>
        <div class="f31-row"><span>今日收入</span><b style="color:#e60012;">+${Y(d.today_in_cents)}</b></div>
        <div class="f31-row"><span>今日支出</span><b style="color:#00a651;">-${Y(d.today_out_cents)}</b></div>
        <div class="f31-row"><span>转账优惠</span><b>${d.discount_bp >= 10000 ? '无优惠' : (d.discount_bp / 100) + ' 折 · 今日已省 ' + Y(d.discount_today_cents) + '（' + d.discount_today_count + ' 笔）'}</b></div>
        <div style="margin-top:8px;display:flex;gap:6px;"><button class="act" style="flex:1;" onclick="openWalletFromDiscover()">打开钱包</button>
        <button class="ghost2 f31-wref">刷新</button></div>
        <div class="f31-muted" style="margin-top:6px;">本窗只读展示，任何动钱操作都回钱包页输支付密码。</div>`;
      body.querySelector('.f31-wref').onclick = draw;
    };
    draw();
  };

  /* 15 我的二维码 */
  RENDER.my_qrcode = body => {
    body.innerHTML = `<div style="text-align:center;">
      <canvas class="xc-local-qr" data-qr-text="${'XIAOCHAT-USER:' + me.id}" width="190" height="190" style="border-radius:12px;"></canvas>
      <div style="margin-top:6px;"><b>${esc(me.username)}</b> · 小聊号 ${esc(me.custom_id || String(me.id))}</div>
      <div class="f31-muted">让对方用小聊扫码加你好友</div></div>`;
  };

  /* 16 定位共享状态 */
  RENDER.loc_status = () => {
    const meta = FEATURES.find(f => f[0] === 'loc_status');
    openWin('loc_status', meta[1], async body => {
      const d = await api('/api/f26/share/active').catch(() => null);
      const list = (d && (d.shares || d.active || [])) || [];
      if (!list.length) { body.innerHTML = '<div class="f31-muted">当前没有进行中的定位共享。在聊天里发起限时共享后，这里能看状态并一键停止。</div>'; return; }
      body.innerHTML = list.map(s => `<div class="f31-row"><span>📍 与 ${esc(s.peer_name || ('用户 ' + (s.peer_id || '')))} 共享中<br>
        <span class="f31-muted">截止 ${s.ends_at ? new Date(s.ends_at).toLocaleTimeString() : '—'}</span></span>
        <button class="act" data-stop="${s.id}">停止</button></div>`).join('');
      body.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => {
        if (typeof window.stopShare26 === 'function') await window.stopShare26(Number(b.dataset.stop));
        else await api('/api/f26/share/stop', { method: 'POST', body: { shareId: Number(b.dataset.stop) } }).catch(() => {});
        closeWin('loc_status'); RENDER.loc_status();
      });
    });
  };

  /* 17 传输进度窗（由 upload 钩子驱动） */
  const transfers31 = new Map();
  RENDER.transfer_progress = () => {
    const meta = FEATURES.find(f => f[0] === 'transfer_progress');
    openWin('transfer_progress', meta[1], body => {
      if (!transfers31.size) { body.innerHTML = '<div class="f31-muted">暂无传输。发图片/视频/文件时这里汇总进度，点条目进文件中心。</div>'; return; }
      body.innerHTML = [...transfers31.values()].map(t => `<div class="f31-row"><span>${t.done ? '✅' : '⏳'} ${esc(t.name)}</span><b>${t.done ? '完成' : t.pct + '%'}</b></div>`).join('')
        + `<div style="margin-top:8px;"><button class="ghost2 f31-topen">打开文件中心 →</button></div>`;
      const b = body.querySelector('.f31-topen'); if (b) b.onclick = () => { if (typeof openFileCenter === 'function') openFileCenter(); else toast('在发现页打开文件中心'); };
    });
  };
  function refreshTransferWin() { if (wins.has('transfer_progress')) { const w = wins.get('transfer_progress'); RENDER.transfer_progress(); } }

  /* 18 群游戏窗（成语接龙） */
  RENDER.group_game = () => {
    const meta = FEATURES.find(f => f[0] === 'group_game');
    openWin('group_game', meta[1], async body => {
      let gid = currentChat && currentChat.kind === 'group' ? currentChat.id : null;
      if (!gid) {
        const gs = await api('/api/groups/mine').catch(() => []); // (v1.15) 旧版 /api/groups 无 GET 路由恒 404，群游戏窗永远选不到群
        const list = Array.isArray(gs) ? gs : (gs.groups || []);
        if (list.length) gid = list[0].id;
      }
      if (!gid) { body.innerHTML = '<div class="f31-muted">你还没有群聊</div>'; return; }
      const g = await api('/api/f12/games/idiom/' + gid).catch(() => null);
      if (!g || !g.game) { body.innerHTML = '<div class="f31-muted">这个群暂时没有进行中的成语接龙。进群点游戏按钮开一局，这里就能看进度。</div>'; return; }
      let state = {}; try { state = JSON.parse(g.game.state || '{}'); } catch {}
      const chain = state.chain || [];
      body.innerHTML = `<div class="f31-row"><span>🎮 成语接龙进行中</span><b>${chain.length} 棒</b></div>
        <div style="padding:6px 0;">${chain.slice(-8).map(w => `<span style="display:inline-block;background:rgba(7,193,96,.14);border-radius:8px;padding:3px 8px;margin:2px;">${esc(w)}</span>`).join(' → ') || '<span class="f31-muted">暂无</span>'}</div>
        <div class="f31-muted">下一棒要接「${esc((chain[chain.length - 1] || '').slice(-1) || '—')}」开头</div>
        <div style="margin-top:8px;"><button class="ghost2 f31-gopen">进群接着玩 →</button></div>`;
      body.querySelector('.f31-gopen').onclick = () => openChat('group', gid);
    });
  };

  /* 19 站长直达 */
  RENDER.owner_contact = body => {
    body.innerHTML = '<div class="f31-muted">加载站长信息…</div>';
    api('/api/f31/owner-contact').then(o => {
      body.innerHTML = `<div class="f31-row"><span>${o.avatar ? `<img src="${esc(o.avatar)}" style="width:30px;height:30px;border-radius:50%;vertical-align:middle;">` : '🛎'} <b>${esc(o.username)}</b> <span class="f31-muted">站长</span></span>
        <button class="act f31-oc">发消息 →</button></div>
        <div class="f31-muted" style="margin-top:6px;">反馈问题、申诉、建议都找他。</div>`;
      body.querySelector('.f31-oc').onclick = () => { closeWin('owner_contact'); openChat('private', o.id); };
    }).catch(() => { body.innerHTML = '<div class="f31-muted">暂无站长账号</div>'; });
  };

  /* 20 勿扰窗 */
  RENDER.dnd = body => {
    const left = Math.max(0, Number(S.dnd_until || 0) - Date.now());
    body.innerHTML = left > 0
      ? `<div>🌙 勿扰中，还剩 <b>${Math.ceil(left / 60000)} 分钟</b><br><span class="f31-muted">期间小窗与岛提醒（除来电）全部暂停。</span></div>
         <div style="margin-top:8px;"><button class="act f31-doff">立即关闭勿扰</button></div>`
      : `<div>🌙 开会/休息时一键暂停所有悬浮小窗与岛提醒 1 小时（来电除外），状态云同步，换设备也生效。</div>
         <div style="margin-top:8px;"><button class="act f31-don">开启勿扰 1 小时</button></div>`;
    const on = body.querySelector('.f31-don'); if (on) on.onclick = () => { saveSetting('dnd_until', String(Date.now() + 3600000)); toast('🌙 勿扰已开 1 小时'); RENDER.dnd(body); };
    const off = body.querySelector('.f31-doff'); if (off) off.onclick = () => { saveSetting('dnd_until', '0'); toast('勿扰已关'); RENDER.dnd(body); };
  };

  /* ================= 钩子：socket / 通话 / 语音 / 传输 / 轮询 ================= */
  function previewText(m) {
    if (m.type === 'text') return (m.content || '').startsWith('E2EE1:') ? '🔒 加密消息' : (m.content || '').slice(0, 60);
    return { image: '[图片]', video: '[视频]', file: '[文件]', audio: '[语音]', redpacket: '🧧 红包', transfer: '💸 转账', location: '[位置]' }[m.type] || '[消息]';
  }
  function onNewMsg(m, kind) {
    const fromId = kind === 'private' ? m.from_id : m.from_id;
    if (!m || fromId === (me && me.id)) return;
    const chatId = kind === 'private' ? m.from_id : m.group_id;
    const viewing = currentChat && currentChat.kind === kind && Number(currentChat.id) === Number(chatId);
    const name = m.username || m.sender_name || (kind === 'group' ? '群聊' : '好友');
    if (m.type === 'redpacket') {
      let p = {}; try { p = JSON.parse(m.content); } catch {}
      lastPacket = { kind, chatId, name, blessing: p.blessing };
      if (!viewing) {
        island({ key: 'redpacket', icon: ic20('envelope', 16), title: '红包来了！', sub: name + '：' + (p.blessing || '恭喜发财'), expanded: true, duration: 5200, onClick: () => openFeature('redpacket_tip') });
        if (featOn('redpacket_tip') && !dndActive()) openFeature('redpacket_tip');
      }
      return;
    }
    lastPreview = { kind, chatId, fromId: m.from_id, name, text: previewText(m) };
    if (viewing) return;
    // (35·D) 只走胶囊轻提示一条链（原绿色大预览窗已合并废除）
    if (featOn('msg_preview') && !dndActive() && S.float_enabled !== '0') showMsgTip35(lastPreview);
  }
  function attachSocket31() {
    if (typeof socket === 'undefined' || !socket || socket.__f31) return;
    socket.__f31 = true;
    socket.on('private:new', m => onNewMsg(m, 'private'));
    socket.on('group:new', m => onNewMsg(m, 'group'));
    socket.on('wallet:notify', d => {
      if (d && d.text && /中奖|彩票/.test(d.text)) island({ key: 'lottery_win', icon: ic20('ticket', 16), title: '彩票中奖！', sub: d.text, expanded: true, duration: 6000, onClick: () => openFeature('lottery_cd') });
    });
    socket.on('call:invite', d => {
      island({
        key: 'call', avatar: d.avatar || '', icon: '📞', title: (d.name || '好友') + ' 来电', sub: d.video ? '视频通话邀请' : '语音通话邀请',
        expanded: true, duration: 12000,
        actions: '<button class="ok" data-ia="a">接听</button><button class="no" data-ia="r">拒接</button>',
        bind: el => {
          el.querySelector('[data-ia=a]').onclick = () => { hideIsland(); if (window.acceptCallF13) acceptCallF13(!!d.video); };
          el.querySelector('[data-ia=r]').onclick = () => { hideIsland(); if (window.rejectCallF13) rejectCallF13(); };
        },
        onClick: () => { const el = $('callLayer'); if (el) { el.classList.remove('f31-mini'); el.style.display = 'flex'; } },
      });
    });
  }
  const _cs31 = connectSocket;
  connectSocket = function () { _cs31(); attachSocket31(); };

  /* 通话计时常驻岛 + 通话小窗按钮注入 */
  setInterval(() => {
    const el = $('callLayer');
    if (!el) return;
    const visible = el.style.display !== 'none' && el.style.display !== '';
    if (visible && featOn('call_mini') && !el.querySelector('.f31-mini-btn') && !el.classList.contains('f31-mini')) {
      const box = el.querySelector('.call-box');
      if (box && !box.querySelector('.f31-callmini')) {
        const b = document.createElement('button'); b.className = 'f31-callmini ghost'; b.textContent = '🗗 小窗';
        b.style.cssText = 'margin-top:10px;';
        b.onclick = () => RENDER.call_mini();
        box.appendChild(b);
      }
    }
    const nameEl = el.querySelector('.call-name');
    const inCall = visible && nameEl && /^通话中/.test(nameEl.textContent || '');
    if (inCall && islandOn('call_timer')) {
      const txt = nameEl.textContent.trim();
      if (islandEl.dataset.sticky === 'call_timer' && islandEl.classList.contains('show')) {
        const t = islandEl.querySelector('.f31-i-t'); if (t && t.textContent !== txt) t.textContent = txt;
      } else {
        setSticky('call_timer', { icon: '📞', title: txt, sub: '通话进行中 · 点我回通话', onClick: () => { el.classList.remove('f31-mini'); el.style.display = 'flex'; } });
      }
    } else if (!visible) setSticky('call_timer', null);
  }, 1000);

  /* 语音播放：包裹 playVoice，播放时常驻岛 */
  if (typeof playVoice === 'function') {
    const _pv = playVoice;
    playVoice = function (el, url, id) {
      _pv(el, url, id);
      setTimeout(() => {
        try {
          if (typeof curAudio !== 'undefined' && curAudio) {
            setSticky('voice', { icon: '🎧', title: '语音播放中', sub: '点我打开播放条', onClick: () => openFeature('voice_bar') });
            curAudio.addEventListener('ended', () => setSticky('voice', null), { once: true });
          }
        } catch {}
      }, 60);
    };
  }

  /* 传输进度：包裹 upload 与 _upBar */
  let upSeq = 0, curUpId = 0;
  if (typeof upload === 'function') {
    const _up = upload;
    upload = async function (kind, file) {
      const id = ++upSeq; curUpId = id;
      transfers31.set(id, { name: (file && file.name) || (kind + ' 文件'), pct: 0, done: false });
      refreshTransferWin();
      try {
        const r = await _up(kind, file);
        const t = transfers31.get(id); if (t) { t.done = true; t.pct = 100; }
        refreshTransferWin();
        island({ key: 'transfer_done', icon: ic20('upload', 16), title: '上传完成', sub: (file && file.name) || '', onClick: () => openFeature('transfer_progress') });
        return r;
      } catch (e) { transfers31.delete(id); refreshTransferWin(); throw e; }
    };
  }
  if (typeof _upBar === 'function') {
    const _ub = _upBar;
    _upBar = function (pct, done) {
      _ub(pct, done);
      const t = transfers31.get(curUpId);
      if (t && !t.done) { t.pct = Math.round(pct); if (done) t.pct = 100; refreshTransferWin(); }
    };
  }
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href*="/uploads/"]');
    if (a) island({ key: 'transfer_done', icon: ic20('download', 16), title: '开始下载', sub: decodeURIComponent((a.getAttribute('href') || '').split('/').pop() || ''), onClick: () => openFeature('transfer_progress') });
  }, true);

  /* 轮询：开播提醒 / 中奖 / 自选异动 */
  let seenRooms = null, prevUnclaimed = -1, friendIds = new Set();
  async function poll31() {
    try {
      const rooms = await api('/api/f27/rooms/live').catch(() => []);
      const ids = new Set((rooms || []).map(r => r.id));
      if (seenRooms) {
        (rooms || []).forEach(r => {
          if (!seenRooms.has(r.id) && friendIds.has(r.host_id)) {
            island({ key: 'live_start', avatar: r.host_avatar || '', icon: ic20('tv', 16), title: (r.host_name || '好友') + ' 开播啦', sub: r.title || '', expanded: true, onClick: () => { if (window.enterLive27) enterLive27(r.id); } });
          }
        });
      }
      seenRooms = ids;
    } catch {}
    try {
      const lm = await api('/api/f31/lottery-mini').catch(() => null);
      if (lm) {
        if (prevUnclaimed >= 0 && lm.unclaimed_count > prevUnclaimed) {
          island({ key: 'lottery_win', icon: ic20('ticket', 16), title: '彩票中奖！', sub: '有 ' + lm.unclaimed_count + ' 张待领奖 · ' + Y(lm.unclaimed_cents), expanded: true, duration: 6000, onClick: () => openFeature('lottery_cd') });
        }
        prevUnclaimed = lm.unclaimed_count;
      }
    } catch {}
    try {
      if (islandOn('stock_alert')) {
        const rows = await api('/api/f31/watch').catch(() => []);
        const day = new Date().toDateString();
        const alerted = JSON.parse(localStorage.getItem('xc_f31_alerted') || '{}');
        (rows || []).forEach(r => {
          if (r.missing || Math.abs(Number(r.change_pct) || 0) < 5) return;
          const k = day + ':' + r.key;
          if (alerted[k]) return;
          alerted[k] = 1; localStorage.setItem('xc_f31_alerted', JSON.stringify(alerted));
          island({ key: 'stock_alert', icon: ic20('chart', 16), title: r.name + ' 异动', sub: '今日涨跌 ' + r.change_pct + '%', onClick: () => openFeature('stock_watch') });
        });
      }
    } catch {}
  }

  /* 模态框（含支付密码键盘）打开时，球/窗/岛全部隐藏 */
  setInterval(() => {
    const mm = $('modalMask');
    const fx = document.getElementById('fxLayer');
    const pm = document.getElementById('pinPadMask');
    const open = (mm && !mm.classList.contains('hidden')) || (fx && getComputedStyle(fx).display !== 'none') || (pm && !pm.classList.contains('hidden'));
    document.body.classList.toggle('f31-modal-open', !!open);
  }, 400);

  /* ================= 设置页 ================= */
  function openFloatSettings() {
    const evMap = (() => { try { return JSON.parse(S.island_events || '{}'); } catch { return {}; } })();
    openModal(`<h3>🛸 悬浮窗与灵动岛</h3>
      <div class="field"><label><input type="checkbox" id="f31sFloat" class="ios-sw" ${S.float_enabled !== '0' ? 'checked' : ''}> 悬浮窗总开关（关了球和所有小窗消失）</label></div>
      <div class="field"><label>小窗透明度 <span id="f31sOpV">${S.float_opacity || 100}%</span></label>
        <input type="range" id="f31sOp" min="40" max="100" value="${S.float_opacity || 100}" style="width:100%;"></div>
      <div class="field"><label><input type="checkbox" id="f31sIsland" class="ios-sw" ${S.island_enabled !== '0' ? 'checked' : ''}> 灵动岛总开关（顶部药丸提醒）</label></div>
      <div class="field"><label>岛出现位置微调：上下偏移 <span id="f31sYV">${S.island_offset_y || 0}px</span></label>
        <input type="range" id="f31sY" min="0" max="24" value="${S.island_offset_y || 0}" style="width:100%;"></div>
      <div class="field"><label>左右偏移 <span id="f31sXV">${S.island_offset_x || 0}px</span></label>
        <input type="range" id="f31sX" min="-40" max="40" value="${S.island_offset_x || 0}" style="width:100%;"></div>
      <div class="field"><label>岛展开停留时长</label>
        <select id="f31sStay">${[[2400, '短（2.4 秒）'], [3600, '中（3.6 秒）'], [5000, '长（5 秒）']].map(([v, t]) => `<option value="${v}" ${Number(S.island_stay_ms || 3600) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>岛事件分开关</label>
        ${ISLANDS.map(([k, name]) => `<label style="display:inline-block;margin:3px 8px 3px 0;"><input type="checkbox" class="f31sEv ios-sw" data-k="${k}" ${evMap[k] === false ? '' : 'checked'} ${CFG && CFG.site && CFG.site.island[k] === false ? 'disabled' : ''}> ${name}${CFG && CFG.site && CFG.site.island[k] === false ? '（站长已关）' : ''}</label>`).join('')}
      </div>
      <div class="field"><label>悬浮玩法（站长全局开关）</label>
        <div class="b-meta">${FEATURES.map(([k, name]) => `${featOn(k) ? '✅' : '🚫'} ${name}`).join(' · ')}</div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('f31sFloat').onchange = e => { saveSetting('float_enabled', e.target.checked ? '1' : '0'); if (e.target.checked) buildBall(); else { if (ball) { ball.remove(); ball = null; } collapseAll(); } };
    $('f31sOp').oninput = e => { $('f31sOpV').textContent = e.target.value + '%'; wins.forEach(w => w.el.style.opacity = String(e.target.value / 100)); };
    $('f31sOp').onchange = e => saveSetting('float_opacity', e.target.value);
    $('f31sIsland').onchange = e => { saveSetting('island_enabled', e.target.checked ? '1' : '0'); if (!e.target.checked) { islandQueue.length = 0; islandEl.classList.remove('show'); } };
    $('f31sY').oninput = e => { $('f31sYV').textContent = e.target.value + 'px'; S.island_offset_y = e.target.value; islandPos(); };
    $('f31sY').onchange = e => saveSetting('island_offset_y', e.target.value);
    $('f31sX').oninput = e => { $('f31sXV').textContent = e.target.value + 'px'; S.island_offset_x = e.target.value; islandPos(); };
    $('f31sX').onchange = e => saveSetting('island_offset_x', e.target.value);
    $('f31sStay').onchange = e => saveSetting('island_stay_ms', e.target.value);
    document.querySelectorAll('.f31sEv').forEach(c => c.onchange = () => {
      const m = {}; document.querySelectorAll('.f31sEv').forEach(x => { m[x.dataset.k] = x.checked; });
      saveSetting('island_events', JSON.stringify(m));
    });
  }
  window.openFloatSettings = openFloatSettings;

  /* ================= 初始化 ================= */
  const WIN_IDS = ['memo', 'todo', 'calculator', 'timer', 'lottery_cd', 'stock_watch', 'wallet_mini', 'my_qrcode', 'dnd', 'voice_bar', 'msg_preview', 'redpacket_tip', 'loc_status', 'transfer_progress', 'group_game', 'owner_contact'];
  async function init31() {
    if (inited || !window.me || !localStorage.getItem('xc_token')) return;
    inited = true;
    CFG = await api('/api/f31/config').catch(() => null);
    if (CFG && CFG.settings) Object.entries(CFG.settings).forEach(([k, v]) => { S[k] = v; });
    SETTING_KEYS_LOCAL.forEach(k => { if (S[k] === undefined) { const lv = localStorage.getItem('xc_f31_' + k); if (lv !== null) S[k] = lv; } });
    islandPos();
    if (S.float_enabled !== '0') buildBall();
    try {
      const saved = JSON.parse(S.float_open || '[]');
      saved.filter(w => WIN_IDS.includes(w.id) && featOn(w.id)).slice(0, 6).forEach(w => {
        openFeature(w.id);
        const win = wins.get(w.id);
        if (win && typeof w.x === 'number') { win.el.style.left = Math.min(innerWidth - 80, Math.max(0, w.x)) + 'px'; win.el.style.top = Math.min(innerHeight - 80, Math.max(0, w.y)) + 'px'; }
      });
    } catch {}
    attachSocket31();
    try { const fl = await api('/api/friends/list').catch(() => null); (fl && fl.friends || []).forEach(f => friendIds.add(f.id || f.user_id)); } catch {}
    poll31(); setInterval(poll31, 45000);
    // 计时器在离开期间到点：补一次岛提醒
    try {
      const t = JSON.parse(S.timer_state || 'null');
      if (t && t.endAt && t.endAt <= Date.now() && Date.now() - t.endAt < 600000) { saveSetting('timer_state', ''); setTimeout(timerDone, 1500); }
    } catch {}
    // 设置页入口
    const anchor = $('setTheme');
    if (anchor && !$('f31SetEntry')) {
      const row = document.createElement('div'); row.className = 'field'; row.id = 'f31SetEntry';
      row.innerHTML = '<label>悬浮窗与灵动岛</label><button class="ghost" style="width:100%;" onclick="openFloatSettings()">🛸 打开悬浮与岛设置</button>';
      const host = anchor.closest('.field') || anchor.parentElement;
      if (host && host.parentElement) host.parentElement.insertBefore(row, host.nextSibling);
    }
  }
  const SETTING_KEYS_LOCAL = ['float_enabled', 'float_ball_pos', 'float_opacity', 'float_open', 'island_enabled', 'island_events', 'island_offset_y', 'island_offset_x', 'island_stay_ms', 'dnd_until', 'timer_state'];
  const _ea31 = enterApp;
  enterApp = async function () { await _ea31(); init31(); };
  setInterval(init31, 1200);
})();
