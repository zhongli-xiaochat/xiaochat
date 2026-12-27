/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (33) 第 33 轮前端总成：
   A 相册重构（玻璃卡片/更多菜单/详情网格/全屏预览/群权限/排序/上传进度）
   B 批量发布 v2（分片断点续传/并发 2 可配/逐条预设/文案批量填充/增量渲染）
   C 动态视频流畅（封面优先/离屏释放/多档自适应选档/卡顿自动降档/缓冲与错误层）
   D 闪照 v2（零图片占位卡/确认后一次性 token 拉取/倒计时/水印/失焦自关）
   E 名片 v2（好友选择器/微信式卡片/独立资料弹窗/好友申请弹窗）
   G 铃声与推送（4 提示音+2 铃声 WebAudio 合成/通知与铃声设置/推送深链）
   I 顶部窄条提示（36–56px 单条互斥/结果 3 秒/引导可关记状态/异常带操作）
   J 蓝框残留收敛（卡片类消息裸气泡、应用锁去蓝渐变、公告条瘦身） */
(function () {
  const $ = id => document.getElementById(id);
  const esc55 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))); // (R1) 兜底也真转义
  const apiJ = (p, o) => api(p, o);

  /* ================= 样式 ================= */
  const css = `
  /* ---- 通用玻璃按钮（33） ---- */
  .glass-btn33{display:inline-flex;align-items:center;gap:5px;padding:7px 14px;border-radius:999px;border:1px solid var(--border);
    background:rgba(255,255,255,.66);backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6);
    color:var(--text);font-size:13.5px;font-weight:600;cursor:pointer;box-shadow:var(--sh-1)}
  html[data-theme="dark"] .glass-btn33{background:rgba(40,42,52,.6)}
  .glass-btn33:active{transform:scale(.97)}
  .glass-btn33.primary33{background:var(--accent);border-color:transparent;color:#fff}
  .glass-btn33:disabled{opacity:.45;pointer-events:none}
  /* ---- 裸气泡：卡片类消息（名片/闪照）不再套蓝色气泡框（33·E/D/J） ---- */
  .msg-row.bare33 .bubble{background:transparent!important;padding:0!important;border:none!important;box-shadow:none!important;backdrop-filter:none!important}
  .msg-row.bare33 .bubble::before,.msg-row.bare33 .bubble::after{display:none!important}
  /* ---- I：顶部窄条 ---- */
  #bar33{position:fixed;left:50%;transform:translateX(-50%) translateY(-6px);top:calc(env(safe-area-inset-top,0px) + 54px);z-index:2600;
    max-width:min(92vw,430px);min-height:38px;display:none;align-items:center;gap:8px;padding:6px 8px 6px 13px;border-radius:12px;
    background:rgba(255,255,255,.82);backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6);
    border:1px solid var(--border);box-shadow:0 8px 28px rgba(15,23,42,.13);color:var(--text);font-size:13.5px;opacity:0;transition:opacity .22s,transform .22s}
  html[data-theme="dark"] #bar33{background:rgba(38,40,50,.85)}
  #bar33.show{display:flex;opacity:1;transform:translateX(-50%) translateY(0)}
  #bar33.err{background:rgba(253,242,242,.92);border-color:rgba(217,119,119,.45);color:#8c3a34}
  #bar33 .bar33-t{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #bar33 .bar33-act{flex:none;border:0;border-radius:8px;padding:5px 11px;font-size:12.5px;font-weight:600;background:var(--accent);color:#fff;cursor:pointer}
  #bar33 .bar33-x{flex:none;border:0;background:transparent;color:var(--muted);font-size:15px;cursor:pointer;padding:4px 6px}
  #msgList{padding-top:var(--bar33h,0px);transition:padding-top .25s ease}
  /* ---- A：相册 ---- */
  #pageAlbums .album-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:2px 0 6px}
  .alb-card33{position:relative;border-radius:16px;border:1px solid var(--border);background:var(--panel);box-shadow:var(--sh-1);overflow:hidden;cursor:pointer;padding:8px 8px 10px}
  .alb-card33 img,.alb-card33 .alb-ph33{width:100%;height:104px;object-fit:cover;border-radius:10px;display:block;background:var(--panel2)}
  .alb-ph33{display:flex;align-items:center;justify-content:center;color:var(--muted)}
  .alb-card33 .alb-nm33{font-size:14px;font-weight:600;margin:8px 2px 1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .alb-card33 .alb-ct33{font-size:12px;color:var(--muted);margin:0 2px}
  .alb-more33{position:absolute;top:12px;right:12px;width:28px;height:28px;border-radius:50%;border:1px solid rgba(255,255,255,.5);
    background:rgba(20,22,30,.38);backdrop-filter:blur(10px);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer}
  .alb-tools33{display:flex;align-items:center;gap:8px;margin:4px 0 10px;flex-wrap:wrap}
  .alb-seg33{display:inline-flex;background:var(--panel2);border-radius:999px;padding:2px}
  .alb-seg33 button{border:0;background:transparent;padding:5px 12px;border-radius:999px;font-size:12.5px;color:var(--muted);cursor:pointer}
  .alb-seg33 button.on{background:var(--panel);color:var(--text);font-weight:600;box-shadow:var(--sh-1)}
  #photoGrid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
  #photoGrid .ph33{position:relative;border-radius:12px;overflow:hidden;aspect-ratio:1;background:var(--panel2);cursor:pointer}
  #photoGrid .ph33 img{width:100%;height:100%;object-fit:cover;display:block}
  .alb-empty33{text-align:center;color:var(--muted);padding:44px 0 30px;font-size:13.5px}
  .alb-empty33 .big33{width:64px;height:64px;margin:0 auto 10px;border-radius:20px;background:var(--panel2);display:flex;align-items:center;justify-content:center;color:var(--muted)}
  #albProg33{position:sticky;bottom:12px;margin:10px 2px 0;border-radius:14px;padding:10px 14px;display:none;
    background:rgba(255,255,255,.85);backdrop-filter:blur(18px) saturate(1.6);border:1px solid var(--border);box-shadow:var(--sh-1);font-size:12.5px;color:var(--text)}
  html[data-theme="dark"] #albProg33{background:rgba(38,40,50,.88)}
  #albProg33 .alb-bar33{height:5px;border-radius:99px;background:var(--panel2);margin-top:6px;overflow:hidden}
  #albProg33 .alb-bar33 i{display:block;height:100%;width:0;background:var(--accent);border-radius:99px;transition:width .2s}
  .sheet-row33{display:flex;align-items:center;gap:10px;width:100%;padding:13px 6px;border:0;border-bottom:1px solid var(--border);background:transparent;font-size:15px;color:var(--text);cursor:pointer;text-align:left}
  .sheet-row33:last-child{border-bottom:0}
  .sheet-row33.danger33{color:#d9534f}
  .sheet-row33 .grow{flex:1}
  /* 全屏预览 viewer33（相册） */
  .viewer33{position:fixed;inset:0;z-index:2900;background:#0b0b0e;display:flex;flex-direction:column}
  .viewer33 .v33-stage{flex:1;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:none}
  .viewer33 .v33-stage img{max-width:100%;max-height:100%;user-select:none;-webkit-user-drag:none;will-change:transform}
  .viewer33 .v33-top{position:absolute;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:calc(env(safe-area-inset-top,0px) + 10px) 14px 8px;color:#fff;z-index:3}
  .viewer33 .v33-bot{position:absolute;left:0;right:0;bottom:0;display:flex;justify-content:space-around;padding:10px 20px calc(env(safe-area-inset-bottom,0px) + 14px);z-index:3}
  .v33-btn{width:42px;height:42px;border-radius:50%;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.13);backdrop-filter:blur(14px);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;font-size:9px;gap:1px}
  .v33-count{color:rgba(255,255,255,.85);font-size:13px;background:rgba(255,255,255,.12);padding:5px 12px;border-radius:99px}
  /* ---- B：批量发布 v2 ---- */
  .bq2-list{max-height:52vh;overflow-y:auto;-webkit-overflow-scrolling:touch;background:rgba(255,255,255,.66);border:1px solid var(--border);border-radius:18px;padding:4px 10px}
  .bq2-row{display:flex;gap:10px;padding:11px 2px;border-bottom:1px solid var(--border);content-visibility:auto}
  .bq2-row:last-child{border-bottom:none}
  .bq2-thumb{width:86px;height:56px;border-radius:10px;object-fit:cover;background:var(--panel2);flex:none}
  .bq2-thumbph{width:86px;height:56px;border-radius:10px;background:var(--panel2);flex:none;display:flex;align-items:center;justify-content:center;color:var(--muted)}
  .bq2-main{flex:1;min-width:0}
  .bq2-main textarea{width:100%;border:1px solid var(--border);border-radius:10px;padding:7px 9px;font-size:13px;background:var(--panel);color:var(--text);resize:vertical;min-height:34px;margin:5px 0}
  .bq2-bar{height:5px;border-radius:99px;background:var(--panel2);overflow:hidden;margin:5px 0 3px}
  .bq2-bar i{display:block;height:100%;width:0;background:var(--accent);border-radius:99px}
  .bq2-st{font-size:12px;color:var(--muted)} .bq2-st.err{color:#d9534f} .bq2-st.ok{color:#07c160}
  .bq2-preset{border:1px solid var(--border);background:var(--panel);color:var(--text);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
  /* ---- C：动态视频 ---- */
  .fv-q33{position:absolute;top:10px;right:10px;z-index:4;border:1px solid rgba(255,255,255,.35);background:rgba(20,22,30,.45);backdrop-filter:blur(10px);color:#fff;border-radius:999px;padding:4px 11px;font-size:12px;cursor:pointer}
  .fv-buf33{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;display:none;align-items:center;gap:7px;padding:7px 14px;border-radius:999px;background:rgba(20,22,30,.5);backdrop-filter:blur(12px);color:#fff;font-size:12.5px}
  .fv-buf33.on{display:flex}
  .fv-buf33 i{width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;animation:fvspin33 0.8s linear infinite}
  @keyframes fvspin33{to{transform:rotate(360deg)}}
  .fv-err33{position:absolute;inset:0;z-index:5;display:none;flex-direction:column;gap:8px;align-items:center;justify-content:center;background:rgba(15,16,22,.55);backdrop-filter:blur(8px);color:#fff;border-radius:10px;font-size:13px}
  .fv-err33.on{display:flex}
  /* ---- D：闪照占位卡 ---- */
  .flash-card33{width:196px;border-radius:16px;padding:15px 15px 11px;cursor:pointer;color:var(--text);
    background:rgba(255,255,255,.72);backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6);
    border:1px solid var(--border);box-shadow:var(--sh-1)}
  html[data-theme="dark"] .flash-card33{background:rgba(42,44,54,.72)}
  .flash-card33.dead{opacity:.55;cursor:default}
  .flash-card33 .fc33-top{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600}
  .flash-card33 .fc33-ic{width:32px;height:32px;border-radius:10px;background:rgba(245,158,11,.16);color:#d97706;display:flex;align-items:center;justify-content:center;flex:none}
  .flash-card33 .fc33-sub{font-size:12px;color:var(--muted);margin-top:7px}
  .flash-view33{position:fixed;inset:0;z-index:2950;background:#000;display:flex;align-items:center;justify-content:center}
  .flash-view33 img,.flash-view33 video{max-width:100vw;max-height:100vh;object-fit:contain}
  .flash-wm33{position:absolute;inset:0;pointer-events:none;overflow:hidden;opacity:.16;z-index:2}
  .flash-wm33 span{position:absolute;transform:rotate(-24deg);font-size:15px;white-space:nowrap;color:#fff}
  .flash-cd33{position:absolute;top:calc(env(safe-area-inset-top,0px) + 14px);right:16px;z-index:3;background:rgba(217,60,50,.92);color:#fff;min-width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;padding:0 6px}
  /* (38·T) 闪照发送弹窗：iOS 玻璃设置列表 + 双胶囊按钮；开关行左文右钮，永不压字 */
  .flash-send38{text-align:left}
  .flash-send38-title{text-align:center;font-size:17px;font-weight:700;margin:2px 34px 12px}
  .flash-send38-desc{background:rgba(120,130,150,.09);border-radius:14px;padding:11px 12px;color:var(--muted);font-size:13px;line-height:1.65;margin-bottom:12px}
  .flash-send38-list{background:rgba(255,255,255,.78);border:1px solid var(--border);border-radius:16px;padding:2px 12px;margin-bottom:12px}
  .flash-send38-list .wx-row{border-bottom:1px solid var(--border)}
  .flash-send38-list .wx-row:last-child{border-bottom:none}
  .flash-send38-list .check-row{border-bottom:1px solid var(--border);min-height:48px}
  .flash-send38-list .check-row:last-child{border-bottom:none}
  .flash-send38-actions{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:14px}
  .flash-send38-cancel{border:1px solid var(--border);background:rgba(255,255,255,.72);color:#6b7280;border-radius:999px;padding:10px 18px;font-size:14.5px;cursor:pointer}
  .flash-send38-pick{border:none;background:#0071e3;color:#fff;border-radius:999px;padding:10px 18px;font-size:14.5px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(0,113,227,.22)}
  .flash-send38-cancel:active,.flash-send38-pick:active{transform:scale(.96)}
  /* (38·V) 长按查看层：缩放弹入/淡出、剩余 3 秒警告、已消耗提示 */
  .flash-view33{animation:flashIn38 .22s cubic-bezier(.32,1.25,.4,1)}
  .flash-view33.closing{opacity:0;transition:opacity .18s ease}
  @keyframes flashIn38{from{transform:scale(.94);opacity:.35}to{transform:scale(1);opacity:1}}
  .flash-hint38{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 28px);transform:translateX(-50%);z-index:4;background:rgba(20,22,28,.72);color:#fff;border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(14px);border-radius:999px;padding:8px 14px;font-size:13px;white-space:nowrap}
  .flash-warn38{position:absolute;top:calc(env(safe-area-inset-top,0px) + 70px);left:50%;transform:translateX(-50%);z-index:4;background:rgba(217,60,50,.92);color:#fff;border-radius:999px;padding:7px 13px;font-size:13px;font-weight:600;white-space:nowrap}
  .flash-card33{touch-action:none;user-select:none;-webkit-user-select:none}
  /* ---- E：名片卡 + 资料弹窗 ---- */
  .contact-card33{width:218px;border-radius:14px;padding:12px 12px 8px;cursor:pointer;color:var(--text);
    background:var(--panel);border:1px solid var(--border);box-shadow:var(--sh-1)}
  .contact-card33 .cc33-top{display:flex;align-items:center;gap:10px}
  .contact-card33 img{width:44px;height:44px;border-radius:50%;object-fit:cover;flex:none}
  .contact-card33 .cc33-nm{font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .contact-card33 .cc33-id{font-size:12px;color:var(--muted)}
  .contact-card33 .cc33-add{flex:none;border:1px solid var(--border);background:rgba(255,255,255,.6);backdrop-filter:blur(12px);color:var(--accent);border-radius:999px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer}
  html[data-theme="dark"] .contact-card33 .cc33-add{background:rgba(50,52,62,.6)}
  .contact-card33 .cc33-ft{border-top:1px solid var(--border);margin-top:9px;padding-top:6px;font-size:11px;color:var(--muted)}
  .prof33-mask{position:fixed;inset:0;z-index:2800;background:rgba(15,17,24,.34);display:flex;align-items:flex-end;justify-content:center;opacity:0;transition:opacity .25s}
  .prof33-mask.open{opacity:1}
  .prof33{width:100%;max-width:430px;max-height:86vh;overflow-y:auto;background:var(--panel);border-radius:24px 24px 0 0;padding:20px 18px calc(18px + env(safe-area-inset-bottom,0px));
    transform:translateY(40px);transition:transform .28s cubic-bezier(.32,.72,.28,1)}
  .prof33-mask.open .prof33{transform:translateY(0)}
  .prof33 .pf33-head{text-align:center}
  .prof33 .pf33-head img{width:74px;height:74px;border-radius:50%;object-fit:cover}
  .prof33 .pf33-nm{font-size:19px;font-weight:700;margin-top:8px}
  .prof33 .pf33-id{font-size:12.5px;color:var(--muted);margin-top:2px}
  .prof33 .pf33-badges{display:flex;gap:5px;justify-content:center;margin-top:7px;flex-wrap:wrap}
  .pf33-chip{font-size:10.5px;padding:2.5px 8px;border-radius:99px;background:var(--panel2);color:var(--muted);display:inline-flex;align-items:center;gap:3px}
  .pf33-chip.svip{background:rgba(212,175,55,.16);color:#9a7b1e}
  .prof33 .pf33-bio{text-align:center;font-size:13.5px;margin-top:10px;color:var(--text)}
  .prof33 .pf33-meta{text-align:center;font-size:12px;color:var(--muted);margin-top:5px}
  .prof33 .pf33-btns{display:flex;gap:9px;margin-top:15px}
  .prof33 .pf33-btns .main33{flex:1;background:var(--accent);color:#fff;border:0;border-radius:12px;padding:11px;font-size:14.5px;font-weight:600;cursor:pointer}
  .prof33 .pf33-btns .sub33{flex:1;background:var(--panel2);color:var(--text);border:0;border-radius:12px;padding:11px;font-size:14px;cursor:pointer}
  .prof33 .pf33-board{margin-top:18px;border-top:1px solid var(--border);padding-top:12px}
  .prof33 .pf33-board h4{font-size:14.5px;margin:0 0 8px}
  .pick33-row{display:flex;align-items:center;gap:10px;width:100%;padding:11px 4px;border:0;border-bottom:1px solid var(--border);background:transparent;cursor:pointer;text-align:left;color:var(--text)}
  .pick33-row img{width:38px;height:38px;border-radius:50%;object-fit:cover}
  .pick33-dot{width:8px;height:8px;border-radius:50%;background:#c7cbd4;flex:none}
  .pick33-dot.on{background:#07c160}
  .pick33-radio{width:19px;height:19px;border-radius:50%;border:1.6px solid var(--border);flex:none;margin-left:auto}
  .pick33-row.sel .pick33-radio{border-color:var(--accent);background:var(--accent);box-shadow:inset 0 0 0 3.5px var(--panel)}
  /* ---- J：公告/应用锁瘦身 ---- */
  #appLockLayer{background:rgba(238,241,246,.94)!important;backdrop-filter:blur(20px) saturate(1.4)}
  .ga-banner,.announce-bar{padding-top:7px!important;padding-bottom:7px!important;font-size:12.5px!important}
  `;
  const st = document.createElement('style'); st.id = 'style33'; st.textContent = css; document.head.appendChild(st);

  /* ================= I：顶部窄条 ================= */
  let barEl = null, barTimer = null;
  function ensureBar() {
    if (barEl) return barEl;
    barEl = document.createElement('div'); barEl.id = 'bar33';
    document.body.appendChild(barEl);
    return barEl;
  }
  function hideBar() {
    if (!barEl) return;
    barEl.classList.remove('show');
    document.documentElement.style.setProperty('--bar33h', '0px');
    clearTimeout(barTimer);
  }
  /* type: result(3s 自动消失) / guide(带关闭、关过不再弹) / error(低饱和红 + 右侧操作按钮) */
  window.toast33 = function (msg, opts) {
    opts = opts || {};
    const type = opts.type || 'result';
    if (type === 'guide' && opts.key && localStorage.getItem('xc_guide_seen_' + opts.key) === '1') return;
    const el = ensureBar();
    el.className = type === 'error' ? 'err' : '';
    el.innerHTML = '';
    if (opts.icon) { const s = document.createElement('span'); s.innerHTML = opts.icon; el.appendChild(s); }
    const t = document.createElement('span'); t.className = 'bar33-t'; t.textContent = msg; el.appendChild(t);
    if (opts.action) {
      const b = document.createElement('button'); b.className = 'bar33-act'; b.textContent = opts.action.label;
      b.onclick = () => { hideBar(); opts.action.fn && opts.action.fn(); };
      el.appendChild(b);
    }
    if (type === 'guide') {
      const x = document.createElement('button'); x.className = 'bar33-x'; x.textContent = '✕';
      x.onclick = () => { if (opts.key) localStorage.setItem('xc_guide_seen_' + opts.key, '1'); hideBar(); };
      el.appendChild(x);
    }
    requestAnimationFrame(() => { el.classList.add('show'); document.documentElement.style.setProperty('--bar33h', (el.offsetHeight + 6) + 'px'); });
    clearTimeout(barTimer);
    if (type === 'result') barTimer = setTimeout(hideBar, 3000);
    else if (type === 'error') barTimer = setTimeout(hideBar, 6000);
  };
  /* 接管全局 toast：金额类仍走 features51 的灵动岛包装（在其之前注册的包装链），其余一律窄条。
     features55 在 bundle 最后加载，window.toast 此刻已是 f51 包装版——金额文案交给它，非金额走窄条。 */
  if (typeof window.toast === 'function' && !window.__toast33) {
    const prevToast = window.toast;
    const MONEY_RE = /¥|余额|到账|支出|收入|收款成功|付款成功|扣款|入账|提现|红包.*到账/;
    window.toast = function (msg) {
      const text = String(msg == null ? '' : msg);
      if (MONEY_RE.test(text)) { prevToast(text); return; }
      window.toast33(text.replace(/^[🎉⚡🔥💧📌📶🔒]\s*/u, ''), { type: /失败|错误|不足|无法|不能|已被|过期/.test(text) ? 'error' : 'result' });
    };
    window.__toast33 = true;
  }

  /* ================= G：铃声（WebAudio 合成，真实可播） ================= */
  let AC = null;
  const ac = () => { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch {} } if (AC && AC.state === 'suspended') AC.resume().catch(() => {}); return AC; };
  function tone(freq, t0, dur, type, vol) {
    const c = ac(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, c.currentTime + t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, c.currentTime + t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(c.currentTime + t0); o.stop(c.currentTime + t0 + dur + 0.05);
  }
  const MSG_TONES = {
    ding: { label: '叮咚', play() { tone(1318, 0, 0.16); tone(1760, 0.09, 0.22); } },
    drop: { label: '水滴', play() { tone(880, 0, 0.1, 'sine', 0.1); tone(1320, 0.05, 0.14, 'sine', 0.09); tone(1760, 0.1, 0.2, 'sine', 0.07); } },
    chime: { label: '风铃', play() { [1568, 1175, 1318, 1760].forEach((f, i) => tone(f, i * 0.07, 0.3, 'triangle', 0.08)); } },
    pop: { label: '泡泡', play() { tone(520, 0, 0.07, 'square', 0.05); tone(760, 0.06, 0.09, 'square', 0.05); } },
  };
  const CALL_TONES = {
    classic: { label: '经典铃声', seq: [[1046, 0], [1318, 0.16], [1568, 0.32], [1318, 0.48], [1046, 0.64]] },
    wave: { label: '海浪', seq: [[784, 0], [988, 0.22], [1175, 0.44], [988, 0.66]] },
  };
  window.playMsgTone33 = function (name) { const t = MSG_TONES[name || localStorage.getItem('xc_tone_msg') || 'ding'] || MSG_TONES.ding; t.play(); };
  let ringTimer = null, ringStopTimer = null;
  window.startRing33 = function () {
    if (ringTimer) return;
    if (window.__xcRingClaim1253 && !window.__xcRingClaim1253('f33')) return; /* 单铃主防叠响 */
    const def = CALL_TONES[localStorage.getItem('xc_tone_call') || 'classic'] || CALL_TONES.classic;
    const beat = () => def.seq.forEach(([f, dt]) => tone(f, dt, 0.34, 'triangle', 0.11));
    beat();
    ringTimer = setInterval(beat, 1600);
    ringStopTimer = setTimeout(window.stopRing33, 30000); // 30 秒无人接听自动停（与通话超时口径一致）
  };
  window.stopRing33 = function () { if (ringTimer) clearInterval(ringTimer); ringTimer = null; if (ringStopTimer) clearTimeout(ringStopTimer); ringStopTimer = null; if (window.__xcRingRelease1253) window.__xcRingRelease1253('f33'); };
  /* 旧 notifyNew 的单音 beep 由铃声系统接管（保留系统通知 + 震动行为） */
  if (typeof window.notifyNew === 'function' && !window.__notify33) {
    window.notifyNew = function (title, bodyText) {
      if (document.hidden && !(window.__xcIsNativeApp && window.__xcIsNativeApp()) && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification(title, { body: bodyText }); } catch {}
      }
      if (document.hidden && navigator.vibrate) navigator.vibrate(60);
    };
    window.__notify33 = true;
  }
  /* 触发接线：新消息（他人发来、不在该会话或页面隐藏时）响提示音；通话邀请响铃至接听/拒接/超时 */
  const sndBoot = setInterval(() => {
    if (!window.socket || !window.me) return;
    clearInterval(sndBoot);
    const mutedOf = key => { try { return typeof mutedConvs !== 'undefined' && mutedConvs.has(key); } catch { return false; } };
    const inConv = (kind, id) => { try { return typeof currentChat !== 'undefined' && currentChat && currentChat.kind === kind && Number(currentChat.id) === Number(id) && !document.hidden; } catch { return false; } };
    const seenMsg33 = new Set();
    const onMsg = (m, kind) => {
      if (!m || Number(m.from_id) === Number(me.id)) return;
      if (m.id != null) { const k = kind + ':' + m.id; if (seenMsg33.has(k)) return; seenMsg33.add(k); if (seenMsg33.size > 500) seenMsg33.clear(); }
      const ts = m.created_at ? new Date(String(m.created_at).replace(' ', 'T')).getTime() : 0;
      if (ts && Date.now() - ts > 15000) return; /* 重连补发的旧消息不响 */
      if (window.__xcToneGate1253 && !window.__xcToneGate1253()) return; /* 900ms去重 */
      const peer = kind === 'private' ? m.from_id : m.group_id;
      if (mutedOf(kind + ':' + peer)) return;
      if (inConv(kind, peer)) return; // 正在该会话里看 → 不响，避免吵
      if (localStorage.getItem('xc_snd_msg') === '0') return;
      if (localStorage.getItem('xc_quiet33') === '1') return;
      window.playMsgTone33();
    };
    socket.on('private:new', m => onMsg(m, 'private'));
    socket.on('group:new', m => onMsg(m, 'group'));
    socket.on('call:invite', () => { if (localStorage.getItem('xc_snd_call') !== '0') window.startRing33(); });
    ['call:accept', 'call:reject', 'call:hangup'].forEach(ev => socket.on(ev, () => window.stopRing33()));
  }, 800);
  /* 推送深链：/?chat=private:ID 打开即直达会话（sw.js 的 notificationclick 已把 url 带过来） */
  const dlBoot = setInterval(() => {
    if (!window.me) return;
    clearInterval(dlBoot);
    const m = /[?&]chat=(private|group):(\d+)/.exec(location.search || '');
    if (m) {
      try { history.replaceState(null, '', location.pathname); } catch {}
      setTimeout(() => { try { openChat(m[1], Number(m[2])); } catch {} }, 350);
    }
  }, 700);
  /* 设置页「通知与铃声」行注入（在既有「通知」分组内，紧跟新消息声音提醒行） */
  const setBoot = setInterval(() => {
    const snd = $('setSound');
    if (!snd || $('toneRow33')) return;
    clearInterval(setBoot);
    const host = snd.closest('.wx-row');
    if (!host || !host.parentElement) return;
    const frag = document.createElement('div');
    frag.innerHTML = `
      <div class="wx-row set-line"><span class="wx-row-label">通知显示消息详情</span><span class="wx-flex"></span><input type="checkbox" id="setPushDetail33" class="ios-sw" checked></div>
      <div class="wx-row set-line" id="toneRow33"><span class="wx-row-label">消息提示音</span><span class="wx-flex"></span><button type="button" class="ghost small" id="btnToneMsg33">叮咚 · 试听</button></div>
      <div class="wx-row set-line"><span class="wx-row-label">通话铃声</span><span class="wx-flex"></span><button type="button" class="ghost small" id="btnToneCall33">经典铃声 · 试听</button></div>
      <div class="wx-row set-line"><span class="wx-row-label">消息声音</span><span class="wx-flex"></span><input type="checkbox" id="setSndMsg33" class="ios-sw" checked></div>
      <div class="wx-row set-line"><span class="wx-row-label">通话铃声声音</span><span class="wx-flex"></span><input type="checkbox" id="setSndCall33" class="ios-sw" checked></div>
      <div class="wx-row set-line"><span class="wx-row-label" style="color:var(--muted); font-size:12px;">系统通知的声音由手机系统/浏览器决定，网页内可控的是应用内提示音与铃声。</span></div>`;
    [...frag.children].forEach(n => host.parentElement.insertBefore(n, host.nextSibling));
    const syncLabels = () => {
      const tm = MSG_TONES[localStorage.getItem('xc_tone_msg') || 'ding'];
      const tc = CALL_TONES[localStorage.getItem('xc_tone_call') || 'classic'];
      $('btnToneMsg33').textContent = (tm ? tm.label : '叮咚') + ' · 试听';
      $('btnToneCall33').textContent = (tc ? tc.label : '经典铃声') + ' · 试听';
      $('setSndMsg33').checked = localStorage.getItem('xc_snd_msg') !== '0';
      $('setSndCall33').checked = localStorage.getItem('xc_snd_call') !== '0';
    };
    syncLabels();
    apiJ('/api/f33/notify-prefs').then(d => { const sw = $('setPushDetail33'); if (sw) sw.checked = !d || d.showDetail !== false; }).catch(() => {});
    $('setPushDetail33').onchange = e => { apiJ('/api/f33/notify-prefs', { method: 'PUT', body: { showDetail: e.target.checked } }).then(() => window.toast33(e.target.checked ? '推送将显示消息预览' : '推送将只显示「你收到一条新消息」')).catch(err => window.toast33(err.message, { type: 'error' })); };
    $('setSndMsg33').onchange = e => { localStorage.setItem('xc_snd_msg', e.target.checked ? '1' : '0'); localStorage.setItem('xc_sound', e.target.checked ? '1' : '0'); const s = $('setSound'); if (s) s.checked = e.target.checked; };
    $('setSndCall33').onchange = e => { localStorage.setItem('xc_snd_call', e.target.checked ? '1' : '0'); if (!e.target.checked) window.stopRing33(); };
    $('btnToneMsg33').onclick = async () => {
      const cur = localStorage.getItem('xc_tone_msg') || 'ding';
      const v = await window.pick32({ title: '消息提示音', value: cur, options: Object.entries(MSG_TONES).map(([k, t]) => ({ value: k, label: t.label })) });
      if (v) { localStorage.setItem('xc_tone_msg', v); window.playMsgTone33(v); syncLabels(); }
    };
    $('btnToneCall33').onclick = async () => {
      const cur = localStorage.getItem('xc_tone_call') || 'classic';
      const v = await window.pick32({ title: '通话铃声', value: cur, options: Object.entries(CALL_TONES).map(([k, t]) => ({ value: k, label: t.label })) });
      if (v) { localStorage.setItem('xc_tone_call', v); syncLabels(); window.startRing33(); setTimeout(window.stopRing33, 3400); }
    };
  }, 900);

  /* ================= A：相册重构 ================= */
  const alb33 = { sort: 'new', curId: 0, curName: '', album: null, photos: [], canManage: false, mine: false };
  function albSortApply(list) { return [...list].sort((a, b) => alb33.sort === 'old' ? a.id - b.id : b.id - a.id); }
  function albCard33(a) {
    const d = document.createElement('div');
    d.className = 'alb-card33';
    d.innerHTML = `${a.cover ? `<img src="${esc55(a.cover)}" alt="">` : `<div class="alb-ph33">${ic20('image', 30)}</div>`}
      <div class="alb-nm33">${esc55(a.name)}${a.group_name ? ` <span style="color:var(--muted); font-weight:400; font-size:12px;">· ${esc55(a.group_name)}</span>` : ''}</div>
      <div class="alb-ct33">${a.photo_count} 张${a.is_group && a.upload_perm === 'admins' ? ' · 仅管理员上传' : ''}${!a.is_group ? ' · ' + ({public:'公开',friends:'好友可见',private:'仅自己可见',selected:'指定人可见',exclude:'好友可见(黑名单除外)'}[a.visibility] || '好友可见') : ''}</div>`;
    if (a.owner_id === (window.me && me.id)) {
      const more = document.createElement('button');
      more.type = 'button'; more.className = 'alb-more33'; more.title = '更多';
      more.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
      more.onclick = e => { e.stopPropagation(); albMenu33(a); };
      d.appendChild(more);
    }
    d.onclick = () => viewAlbum(a.id, a.name, true);
    return d;
  }
  function albMenu33(a) {
    const body = `
      <button class="sheet-row33" onclick="alb33Rename(${a.id})"><span class="grow">重命名</span></button>
      <button class="sheet-row33" onclick="alb33Perm(${a.id}, ${a.is_group ? 1 : 0})"><span class="grow">设置权限</span><span style="color:var(--muted); font-size:13px;">${a.is_group ? (a.upload_perm === 'admins' ? '仅管理员上传' : '全员可上传') : ({public:'公开',friends:'好友可见',private:'仅自己可见',selected:'指定人可见',exclude:'好友可见(黑名单除外)'}[a.visibility] || '好友可见')}</span></button>
      <button class="sheet-row33 danger33" onclick="alb33Delete(${a.id})"><span class="grow">删除相册</span></button>`;
    if (typeof openSheet51 === 'function') openSheet51(body, { title: a.name });
    else openModal('<h3>' + esc55(a.name) + '</h3>' + body);
  }
  window.alb33Rename = async id => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    const name = await uiPrompt('新的相册名：');
    if (!name || !name.trim()) return;
    try { await apiJ('/api/albums/' + id, { method: 'PATCH', body: { name: name.trim() } }); window.toast33('已重命名'); loadAlbums(); if (alb33.curId === id) { alb33.curName = name.trim(); const t = $('albumTitle'); if (t) t.textContent = name.trim(); } }
    catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  window.alb33Perm = async (id, isGroup) => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    if (isGroup) {
      const v = await window.pick32({ title: '群相册上传权限', options: [{ value: 'all', label: '全员可上传' }, { value: 'admins', label: '仅群主/管理员上传' }] });
      if (!v) return;
      try { await apiJ('/api/albums/' + id + '/permission', { method: 'PUT', body: { upload_perm: v } }); window.toast33('权限已更新'); loadAlbums(); }
      catch (e) { window.toast33(e.message, { type: 'error' }); }
    } else {
      const v = await window.pick32({ title: '相册可见性（默认好友可见）', options: [
        { value: 'friends', label: '好友可见' }, { value: 'private', label: '仅自己可见' },
        { value: 'selected', label: '指定人可见' }, { value: 'exclude', label: '好友可见，黑名单除外' },
        { value: 'public', label: '公开（所有登录用户）' }] });
      if (!v) return;
      if (v === 'selected' || v === 'exclude') return window.albPrivPick(id, v);
      try { await apiJ('/api/albums/' + id + '/permission', { method: 'PUT', body: { visibility: v } }); window.toast33('权限已更新'); loadAlbums(); }
      catch (e) { window.toast33(e.message, { type: 'error' }); }
    }
  };
  window.albPrivPick = async (id, vis) => {
    try {
      const [fd, cur] = await Promise.all([apiJ('/api/friends/list'), apiJ('/api/albums/' + id + '/privacy').catch(() => ({}))]);
      const friends = (fd && fd.friends) || [];
      const picked = new Set(((vis === 'selected' ? cur.allow : cur.deny) || []).map(x => x.user_id));
      window.__albPrivState = { id, vis, picked };
      const rows = friends.map(f => {
        const uid = f.id || f.friend_id;
        return `<label class="sheet-row33" style="display:flex;gap:10px;align-items:center"><input type="checkbox" ${picked.has(uid) ? 'checked' : ''} onchange="albPrivToggle(${uid},this.checked)"><span class="grow">${esc55(f.username || f.account || ('用户' + uid))}</span></label>`;
      }).join('');
      openModal(`<h3>${vis === 'selected' ? '指定谁能看' : '黑名单（这些好友不能看）'}</h3>`
        + (rows || '<p style="color:var(--muted)">暂无好友可选</p>')
        + `<button class="primary" style="width:100%;margin-top:12px" onclick="albPrivSave()">保存</button>`);
    } catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  window.albPrivToggle = (uid, on) => { const st = window.__albPrivState; if (!st) return; on ? st.picked.add(uid) : st.picked.delete(uid); };
  window.albPrivSave = async () => {
    const st = window.__albPrivState; if (!st) return;
    const ids = [...st.picked];
    if (st.vis === 'selected' && !ids.length) return window.toast33('至少选一人', { type: 'error' });
    try {
      await apiJ('/api/albums/' + st.id + '/permission', { method: 'PUT',
        body: { visibility: st.vis, allowIds: st.vis === 'selected' ? ids : [], denyIds: st.vis === 'exclude' ? ids : [] } });
      closeModal(); window.toast33('权限已更新'); loadAlbums();
    } catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  window.alb33Delete = async id => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    if (!await uiConfirm('删除这个相册？里面的照片会一并删除，无法恢复。', { danger: true, okText: '删除' })) return;
    try { await apiJ('/api/albums/' + id, { method: 'DELETE' }); window.toast33('相册已删除'); loadAlbums(); }
    catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  const _loadAlbumsOrig = loadAlbums;
  loadAlbums = async function () {
    let d;
    try { d = await apiJ('/api/albums'); } catch { return _loadAlbumsOrig(); }
    if (d.sortPref) alb33.sort = d.sortPref;
    const mine = $('myAlbums'), grp = $('groupAlbums');
    if (!mine || !grp) return;
    // 排序工具条（只注入一次）
    const page = $('pageAlbums');
    if (page && !$('albTools33')) {
      const tools = document.createElement('div');
      tools.className = 'alb-tools33'; tools.id = 'albTools33';
      tools.innerHTML = `<span style="font-size:12.5px; color:var(--muted);">排序</span>
        <span class="alb-seg33"><button type="button" data-s="new">最新在前</button><button type="button" data-s="old">最早在前</button></span>`;
      tools.querySelectorAll('button').forEach(b => b.onclick = async () => {
        alb33.sort = b.dataset.s;
        tools.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        try { await apiJ('/api/albums/sort-pref', { method: 'PUT', body: { sort: alb33.sort } }); } catch {}
        loadAlbums();
        if (alb33.curId) viewAlbum(alb33.curId, alb33.curName, true);
      });
      const firstTitle = page.querySelector('.sec-title');
      if (firstTitle) page.insertBefore(tools, firstTitle); else page.appendChild(tools);
    }
    const seg = $('albTools33');
    if (seg) seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.s === alb33.sort));
    mine.innerHTML = ''; grp.innerHTML = '';
    albSortApply(d.mine || []).forEach(a => mine.appendChild(albCard33(a)));
    if (!d.mine || !d.mine.length) mine.innerHTML = '<div class="alb-empty33" style="grid-column:1/-1;"><div class="big33">' + ic20('image', 28) + '</div>还没有相册，点右上角新建一个</div>';
    albSortApply(d.groupAlbums || []).forEach(a => grp.appendChild(albCard33(a)));
    if (!d.groupAlbums || !d.groupAlbums.length) grp.innerHTML = '<div class="alb-empty33" style="grid-column:1/-1;"><div class="big33">' + ic20('users', 28) + '</div>暂无群相册</div>';
    $('albumDetail').classList.add('hidden');
    // 上传进度条容器（只注入一次）
    if (page && !$('albProg33')) {
      const p = document.createElement('div'); p.id = 'albProg33';
      p.innerHTML = '<span class="alb-p-t"></span><div class="alb-bar33"><i></i></div>';
      page.appendChild(p);
    }
  };
  const _viewAlbumOrig = viewAlbum;
  viewAlbum = async function (id, name, inPage) {
    alb33.curId = id; alb33.curName = name || '';
    try { currentAlbum = id; } catch {}
    let d;
    try { d = await apiJ('/api/albums/' + id + '/photos'); } catch (e) { window.toast33(e.message, { type: 'error' }); return _viewAlbumOrig(id, name, inPage); }
    alb33.album = d.album; alb33.photos = d.photos || [];
    alb33.mine = d.album.owner_id === (window.me && me.id);
    const photos = albSortApply(alb33.photos);
    if (inPage === false) {
      // TA 的相册（资料页入口）：沿用弹窗形态，网格与预览用 33 口径
      openModal(`<h3>${esc55(d.album.name || name || '相册')}</h3><div id="photoGrid33m" style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;"></div>
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
      const mg = $('photoGrid33m');
      if (mg) fillPhotoGrid33(mg, photos);
      return;
    }
    const detail = $('albumDetail'), grid = $('photoGrid'), title = $('albumTitle');
    if (!detail || !grid) return _viewAlbumOrig(id, name, inPage);
    detail.classList.remove('hidden');
    if (title) title.textContent = d.album.name || name || '相册';
    fillPhotoGrid33(grid, photos);
    const pg = $('pageAlbums'); if (pg && pg.classList.contains('hidden')) switchNav('albums');
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  function fillPhotoGrid33(grid, photos) {
    grid.innerHTML = '';
    if (!photos.length) {
      grid.innerHTML = '<div class="alb-empty33" style="grid-column:1/-1;"><div class="big33">' + ic20('image', 28) + '</div>这个相册还没有照片</div>';
      return;
    }
    photos.forEach((p, i) => {
      const cell = document.createElement('div');
      cell.className = 'ph33';
      const img = document.createElement('img');
      img.src = p.url; img.loading = 'lazy'; img.alt = '';
      cell.appendChild(img);
      cell.onclick = () => openPhotoViewer33(photos, i);
      // 长按菜单（保存/转发/设为封面/删除）
      let lpTimer = null, lpFired = false;
      cell.addEventListener('pointerdown', () => { lpFired = false; lpTimer = setTimeout(() => { lpFired = true; photoMenu33(p); }, 550); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => cell.addEventListener(ev, () => { clearTimeout(lpTimer); if (lpFired) setTimeout(() => { lpFired = false; }, 50); }));
      cell.addEventListener('click', e => { if (lpFired) { e.stopPropagation(); e.preventDefault(); } }, true);
      grid.appendChild(cell);
    });
  }
  function photoMenu33(p) {
    const canDel = alb33.mine || p.uploader_id === (window.me && me.id);
    const body = `
      <button class="sheet-row33" onclick="alb33Save(${p.id})"><span class="grow">保存到本地</span></button>
      <button class="sheet-row33" onclick="alb33Forward(${p.id})"><span class="grow">转发到会话</span></button>
      ${alb33.mine ? `<button class="sheet-row33" onclick="alb33SetCover(${p.id})"><span class="grow">设为封面</span></button>` : ''}
      ${canDel ? `<button class="sheet-row33 danger33" onclick="alb33DelPhoto(${p.id})"><span class="grow">删除照片</span></button>` : ''}`;
    if (typeof openSheet51 === 'function') openSheet51(body, { title: '照片操作' });
    else openModal('<h3>照片操作</h3>' + body);
  }
  function photoById33(pid) { return alb33.photos.find(x => x.id === pid); }
  window.alb33Save = pid => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    const p = photoById33(pid); if (!p) return;
    const a = document.createElement('a'); a.href = p.url; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    window.toast33('已开始保存');
  };
  window.alb33Forward = pid => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    const p = photoById33(pid); if (!p) return;
    const targets = (typeof conversations !== 'undefined' ? conversations : []).slice(0, 30);
    openModal(`<h3>转发到</h3><div>${targets.map(c => `<button class="pick33-row" data-xcarg1="${esc(c.kind)}" onclick="alb33ForwardGo(this.dataset.xcarg1, ${c.id}, ${pid})"><img src="${typeof avatarUrl === 'function' ? avatarUrl(c.avatar, c.name || '?') : ''}"><span class="grow" style="flex:1;">${esc55(c.name || '')}</span></button>`).join('') || '<div class="empty-tip">暂无会话</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`, { keepCenter: true });
  };
  window.alb33ForwardGo = async (kind, id, pid) => {
    const p = photoById33(pid); closeModal(); if (!p) return;
    try { await openChat(kind, id); setTimeout(() => { try { sendPayload({ type: 'image', content: p.url }); } catch {} }, 400); window.toast33('已转发'); }
    catch (e) { window.toast33(e.message || '转发失败', { type: 'error' }); }
  };
  window.alb33SetCover = async pid => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    try { await apiJ('/api/albums/' + alb33.curId + '/cover', { method: 'POST', body: { photoId: pid } }); window.toast33('已设为封面'); loadAlbums(); }
    catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  window.alb33DelPhoto = async pid => {
    if (typeof closeSheet51 === 'function') closeSheet51(); else closeModal();
    if (!await uiConfirm('删除这张照片？', { danger: true, okText: '删除' })) return;
    try { await apiJ('/api/albums/photos/' + pid, { method: 'DELETE' }); window.toast33('已删除'); viewAlbum(alb33.curId, alb33.curName, true); loadAlbums(); }
    catch (e) { window.toast33(e.message, { type: 'error' }); }
  };
  /* 全屏预览：左右滑切换 / 双指缩放 / 下滑退出 / 底部点赞·分享·删除 */
  function openPhotoViewer33(photos, idx) {
    const layer = document.createElement('div');
    layer.className = 'viewer33';
    layer.innerHTML = `
      <div class="v33-stage"><img alt=""></div>
      <div class="v33-top"><span class="v33-count"></span><button type="button" class="v33-btn" data-x="1" style="width:36px;height:36px;font-size:15px;">✕</button></div>
      <div class="v33-bot">
        <button type="button" class="v33-btn" data-a="like">${ic20('heart', 19)}<span class="lk-n"></span></button>
        <button type="button" class="v33-btn" data-a="share">${ic20('send', 18)}<span>转发</span></button>
        <button type="button" class="v33-btn" data-a="save">${ic20('download', 18)}<span>保存</span></button>
        <button type="button" class="v33-btn" data-a="del">${ic20('trash', 18)}<span>删除</span></button>
      </div>`;
    document.body.appendChild(layer);
    const img = layer.querySelector('img'), cnt = layer.querySelector('.v33-count'), lkN = layer.querySelector('.lk-n');
    let i = idx, scale = 1, tx = 0, ty = 0;
    const cur = () => photos[i];
    function show() {
      const p = cur(); if (!p) return close();
      img.src = p.url; scale = 1; tx = 0; ty = 0; apply();
      cnt.textContent = (i + 1) + ' / ' + photos.length;
      lkN.textContent = p.like_count || '';
      layer.querySelector('[data-a="like"]').style.color = p.liked ? '#ff5c7a' : '#fff';
      const canDel = alb33.mine || p.uploader_id === (window.me && me.id);
      layer.querySelector('[data-a="del"]').style.display = canDel ? '' : 'none';
    }
    function apply() { img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; }
    function close() { layer.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight') nav(1); if (e.key === 'ArrowLeft') nav(-1); }
    document.addEventListener('keydown', onKey);
    function nav(d) { const n = i + d; if (n < 0 || n >= photos.length) return; i = n; show(); }
    layer.querySelector('[data-x]').onclick = close;
    layer.querySelector('[data-a="like"]').onclick = async () => {
      const p = cur();
      try { const r = await apiJ('/api/albums/photos/' + p.id + '/like', { method: 'POST' }); p.liked = r.liked; p.like_count = (p.like_count || 0) + (r.liked ? 1 : -1); show(); } catch (e) { window.toast33(e.message, { type: 'error' }); }
    };
    layer.querySelector('[data-a="share"]').onclick = () => { close(); photoMenu33(cur()); setTimeout(() => window.alb33Forward(cur().id), 60); };
    layer.querySelector('[data-a="save"]').onclick = () => window.alb33Save(cur().id);
    layer.querySelector('[data-a="del"]').onclick = async () => { const pid = cur().id; close(); window.alb33DelPhoto(pid); };
    /* 触摸：单指滑动（未缩放时左右切换/下滑退出）、双指捏合缩放 */
    const stage = layer.querySelector('.v33-stage');
    let t1 = null, pinchD = 0, moved = false;
    stage.addEventListener('touchstart', e => {
      if (e.touches.length === 1) { t1 = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx, ty }; moved = false; }
      else if (e.touches.length === 2) { pinchD = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); t1 = null; }
    }, { passive: true });
    stage.addEventListener('touchmove', e => {
      if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinchD) { scale = Math.min(3, Math.max(1, scale * d / pinchD)); apply(); }
        pinchD = d; moved = true;
      } else if (t1 && e.touches.length === 1) {
        const dx = e.touches[0].clientX - t1.x, dy = e.touches[0].clientY - t1.y;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
        if (scale > 1) { tx = t1.tx + dx; ty = t1.ty + dy; apply(); }
        else if (dy > 0) { ty = dy * 0.5; apply(); }
      }
    }, { passive: true });
    stage.addEventListener('touchend', e => {
      if (pinchD && e.touches.length < 2) { pinchD = 0; return; }
      if (!t1) return;
      const ch = e.changedTouches[0];
      const dx = ch.clientX - t1.x, dy = ch.clientY - t1.y;
      if (scale <= 1) {
        if (dy > 90) { close(); return; }
        if (Math.abs(dx) > 60) nav(dx < 0 ? 1 : -1);
        ty = 0; apply();
      }
      t1 = null;
    });
    stage.addEventListener('click', e => { if (e.target === stage) close(); });
    show();
  }
  /* 顶部按钮改玻璃 + 新建相册弹窗（群选择走 pick32 增强的原生 select 契约） + 上传接管（1080 压缩 + 真实进度条） */
  const albBoot = setInterval(() => {
    const btn = $('btnNewAlbum'), up = $('albumUpload');
    if (!btn || !up) return;
    clearInterval(albBoot);
    btn.className = 'glass-btn33';
    btn.innerHTML = ic20('plus', 14) + ' 新建相册';
    btn.onclick = () => {
      const grpOpts = (typeof myGroups !== 'undefined' ? myGroups : []).map(g => `<option value="${g.id}">${esc55(g.name)}</option>`).join('');
      openModal(`<h3>新建相册</h3>
        <input id="albName" placeholder="相册名" style="width:100%">
        <label class="check-row"><input type="checkbox" id="albIsGroup" class="ios-sw"> 群相册</label>
        <select id="albGroup" style="width:100%">${grpOpts || '<option value="">（暂无群）</option>'}</select>
        <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="albGo">创建</button></div>`, { keepCenter: true });
      $('albGo').onclick = async () => {
        const name = $('albName').value.trim(); if (!name) return window.toast33('请填写相册名', { type: 'error' });
        const isGroup = $('albIsGroup').checked;
        try {
          await apiJ('/api/albums', { method: 'POST', body: { name, isGroup, groupId: isGroup ? Number($('albGroup').value) : undefined } });
          closeModal(); window.toast33('相册已创建'); loadAlbums();
        } catch (e) { window.toast33(e.message, { type: 'error' }); }
      };
    };
    // 上传按钮标签改玻璃
    const upLabel = up.closest('label');
    if (upLabel) { upLabel.className = 'glass-btn33'; upLabel.childNodes[0].textContent = '上传照片 '; }
    up.onchange = async () => {
      const files = [...up.files]; up.value = '';
      if (!files.length || !alb33.curId) return;
      const a = alb33.album;
      if (a && a.is_group && a.upload_perm === 'admins' && !alb33.mine) {
        // 后端还会真校验，这里先给明确提示
        window.toast33('该群相册仅管理员上传', { type: 'error' });
      }
      const bar = $('albProg33'), barT = bar && bar.querySelector('.alb-p-t'), barI = bar && bar.querySelector('.alb-bar33 i');
      const urls = [];
      let doneBytes = 0;
      const totalBytes = files.reduce((s, f) => s + f.size, 0) || 1;
      if (bar) bar.style.display = 'block';
      try {
        for (const f of files) {
          const c = await compressImage(f, 1080, 0.82); // (33·A) 相册压缩规则：最长边 1080
          const d = await new Promise((resolve, reject) => {
            const fd = new FormData(); fd.append('file', c);
            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/upload/image');
            xhr.setRequestHeader('Authorization', 'Bearer ' + token);
            let stallT = null, timedOut = false;
            const armStall = ms => { clearTimeout(stallT); stallT = setTimeout(() => { timedOut = true; try { xhr.abort(); } catch {} }, ms); };
            armStall(30000);
            xhr.upload.onprogress = e => {
              if (e.lengthComputable) armStall(e.loaded >= e.total ? 120000 : 30000);
              if (!barT || !e.lengthComputable) return;
              const pct = Math.round((doneBytes + e.loaded) / totalBytes * 100);
              barT.textContent = `正在上传 ${urls.length + 1}/${files.length} · ${pct}%`;
              if (barI) barI.style.width = pct + '%';
            };
            xhr.onload = () => { clearTimeout(stallT); let j = {}; try { j = JSON.parse(xhr.responseText || '{}'); } catch {} if (xhr.status >= 200 && xhr.status < 300 && j.url) resolve(j); else reject(new Error(j.msg || '上传失败')); };
            xhr.onerror = () => { clearTimeout(stallT); reject(new Error('上传失败，请检查网络')); };
            xhr.onabort = () => { clearTimeout(stallT); const e = new Error(timedOut ? '上传超时，网络停滞，请重试' : '上传已取消'); e.timeout = timedOut; reject(e); };
            xhr.send(fd);
          });
          urls.push(d.url); doneBytes += f.size;
        }
        if (urls.length) {
          await apiJ('/api/albums/' + alb33.curId + '/photos', { method: 'POST', body: { urls } });
          window.toast33(`已上传 ${urls.length} 张`);
          viewAlbum(alb33.curId, alb33.curName, true); loadAlbums();
        }
      } catch (e) { window.toast33(e.message, { type: 'error' }); }
      if (bar) setTimeout(() => { bar.style.display = 'none'; if (barI) barI.style.width = '0'; }, 600);
    };
  }, 800);

  /* ================= B：批量发布 v2（分片断点续传 + 并发池 + 逐条预设） ================= */
  const BQ2 = { items: [], seq: 0, running: false, conc: 2, concLoaded: false };
  const PRESETS33 = [
    { value: 'eco', label: '省流量 720P' },
    { value: 'balanced', label: '均衡 1080P' },
    { value: 'orig', label: '高清原片' },
  ];
  function bq2Row(it) {
    const row = document.createElement('div');
    row.className = 'bq2-row'; row.id = 'bq2r-' + it.id;
    row.innerHTML = `
      <div class="bq2-thumbph">${ic20('video', 22)}</div>
      <div class="bq2-main">
        <div style="display:flex; align-items:center; gap:8px;"><b style="font-size:13.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc55(it.file.name)}</b><span class="bq2-st">${(it.file.size / 1048576).toFixed(1)} MB</span></div>
        <textarea placeholder="给这个视频配一句文案…" rows="2">${esc55(it.caption)}</textarea>
        <div style="display:flex; align-items:center; gap:8px;">
          <button type="button" class="bq2-preset">${(PRESETS33.find(p => p.value === it.preset) || PRESETS33[1]).label}</button>
          <span class="bq2-note" style="font-size:11.5px; color:var(--muted);"></span>
          <span style="flex:1;"></span>
          <button type="button" class="ghost small bq2-act"></button>
        </div>
        <div class="bq2-bar"><i></i></div>
        <div class="bq2-st tx"></div>
      </div>`;
    it.els = {
      row, thumb: row.querySelector('.bq2-thumbph'), cap: row.querySelector('textarea'),
      bar: row.querySelector('.bq2-bar i'), st: row.querySelector('.bq2-st.tx'),
      preset: row.querySelector('.bq2-preset'), act: row.querySelector('.bq2-act'), note: row.querySelector('.bq2-note'),
    };
    it.els.cap.oninput = () => { it.caption = it.els.cap.value; };
    it.els.preset.onclick = async () => {
      const v = await window.pick32({ title: '压缩预设', value: it.preset, options: PRESETS33 });
      if (v) { it.preset = v; it.els.preset.textContent = (PRESETS33.find(p => p.value === v) || {}).label || v; if (it.uploadId) { it.uploadId = null; it.els.note.textContent = '预设已改，重新发布时生效'; } }
    };
    it.els.act.onclick = () => {
      if (it.status === 'uploading' || it.status === 'publishing') bq2Cancel(it);
      else if (it.status === 'error' || it.status === 'cancelled') { it.status = 'wait'; it.error = ''; bq2Paint(it); bq2Run(); }
      else if (it.status === 'wait') bq2Remove(it);
    };
    bq2Paint(it);
    return row;
  }
  function bq2Paint(it) {
    if (!it.els) return;
    const stTxt = { wait: '待上传', uploading: '上传中', publishing: '发布中', done: '已发布', error: '失败', cancelled: '已取消' };
    it.els.bar.style.width = (it.progress || 0) + '%';
    it.els.st.textContent = (stTxt[it.status] || it.status) + (it.status === 'uploading' ? ' ' + Math.floor(it.progress || 0) + '%' + (it.resumed ? '（断点续传）' : '') : '') + (it.error ? '：' + it.error : '') + (it.momentId ? ' · 作品 #' + it.momentId : '');
    it.els.st.className = 'bq2-st tx' + (it.status === 'error' ? ' err' : it.status === 'done' ? ' ok' : '');
    it.els.act.textContent = it.status === 'uploading' || it.status === 'publishing' ? '取消' : it.status === 'error' || it.status === 'cancelled' ? '重试' : it.status === 'wait' ? '移除' : '';
    it.els.act.style.display = it.els.act.textContent ? '' : 'none';
    it.els.cap.disabled = it.status === 'done';
    const go = $('bq2Go');
    if (go) { const done = BQ2.items.filter(x => x.status === 'done').length; go.disabled = BQ2.running || !BQ2.items.some(x => x.status === 'wait' || x.status === 'error'); go.textContent = BQ2.running ? '发布中…' : `开始逐个发布（已完成 ${done}/${BQ2.items.length}）`; }
  }
  function bq2Remove(it) {
    const i = BQ2.items.indexOf(it);
    if (i >= 0) BQ2.items.splice(i, 1);
    if (it.objUrl) URL.revokeObjectURL(it.objUrl);
    if (it.els) it.els.row.remove();
    BQ2.items.forEach(bq2Paint);
  }
  function bq2Cancel(it) {
    it.cancelled = true;
    if (it.uploadId) apiJ('/api/upload/chunk/' + it.uploadId, { method: 'DELETE' }).catch(() => {});
    it.uploadId = null;
    if (it.status !== 'done') { it.status = 'cancelled'; bq2Paint(it); }
  }
  /* 缩略图：离屏 video 抽帧到 canvas，闲时队列逐个生成，不阻塞主线程 */
  const thumbQ33 = [];
  let thumbBusy33 = false;
  function bq2Thumb(it) { thumbQ33.push(it); pumpThumb33(); }
  function pumpThumb33() {
    if (thumbBusy33) return;
    const it = thumbQ33.shift(); if (!it) return;
    thumbBusy33 = true;
    const done = () => { thumbBusy33 = false; setTimeout(pumpThumb33, 30); };
    try {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = it.objUrl;
      const to = setTimeout(done, 4000);
      v.addEventListener('loadeddata', () => { try { v.currentTime = Math.min(0.4, (v.duration || 1) / 3); } catch { clearTimeout(to); done(); } });
      v.addEventListener('seeked', () => {
        try {
          const c = document.createElement('canvas'); c.width = 172; c.height = 112;
          c.getContext('2d').drawImage(v, 0, 0, 172, 112);
          const url = c.toDataURL('image/jpeg', 0.72);
          if (it.els && it.els.thumb) { const img = document.createElement('img'); img.className = 'bq2-thumb'; img.src = url; it.els.thumb.replaceWith(img); it.els.thumb = img; }
        } catch {}
        clearTimeout(to); done();
      });
      v.addEventListener('error', () => { clearTimeout(to); done(); });
    } catch { done(); }
  }
  /* 分片上传：init → 逐片（缺片才传 = 断点续传）→ complete 组装。单片失败自动重试 2 次。 */
  function bq2PickChunk38() {
    /* (38·K) 分片大小按实测吞吐自适应：首个文件 2MB 基线；之后按上一个文件的 MB/s 在 1/2/4/8MB 间选档。
       单个文件内分片大小固定（与服务端 init 协商值一致），断点续传沿用服务端记录的协商值，完整性校验不减。 */
    const mbps = BQ2.lastMbps || 0;
    if (!mbps) return 2 * 1024 * 1024;
    if (mbps >= 8) return 8 * 1024 * 1024;
    if (mbps >= 4) return 4 * 1024 * 1024;
    if (mbps >= 1.5) return 2 * 1024 * 1024;
    return 1 * 1024 * 1024;
  }
  async function bq2Upload(it, onprog) {
    let CH = it.chunkSize || 2 * 1024 * 1024;
    let received = [];
    const t0 = Date.now();
    let sentBytes = 0;
    if (!it.uploadId) {
      CH = bq2PickChunk38();
      it.chunkSize = CH;
      const init = await apiJ('/api/upload/chunk/init', { method: 'POST', body: { name: it.file.name, size: it.file.size, preset: it.preset, chunkSize: CH } });
      it.uploadId = init.uploadId;
      if (init.chunkSize) { CH = init.chunkSize; it.chunkSize = CH; }
    } else {
      const st = await apiJ('/api/upload/chunk/' + it.uploadId);
      received = st.received || [];
      if (st.chunkSize) { CH = st.chunkSize; it.chunkSize = CH; }
      if (received.length) it.resumed = true;
    }
    const total = Math.ceil(it.file.size / CH);
    const got = new Set(received);
    let doneBytes = received.reduce((s, idx) => s + Math.min(CH, it.file.size - idx * CH), 0);
    onprog(doneBytes / it.file.size * 100);
    for (let idx = 0; idx < total; idx++) {
      if (got.has(idx)) continue;
      if (it.cancelled) throw new Error('已取消');
      const blob = it.file.slice(idx * CH, Math.min(it.file.size, (idx + 1) * CH));
      let ok = false, lastErr = null;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const fd = new FormData(); fd.append('chunk', blob);
          const r = await fetch('/api/upload/chunk/' + it.uploadId + '/' + idx, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.msg || '分片上传失败');
          ok = true;
        } catch (e) { lastErr = e; await new Promise(rs => setTimeout(rs, 600 * (attempt + 1))); }
      }
      if (!ok) throw lastErr || new Error('分片上传失败');
      doneBytes += blob.size;
      sentBytes += blob.size;
      onprog(doneBytes / it.file.size * 100);
    }
    if (it.cancelled) throw new Error('已取消');
    const fin = await apiJ('/api/upload/chunk/' + it.uploadId + '/complete', { method: 'POST' });
    it.uploadId = null;
    const secs = Math.max(0.2, (Date.now() - t0) / 1000);
    if (sentBytes > 0) BQ2.lastMbps = sentBytes / secs / 1048576;
    return fin;
  }
  async function bq2Run() {
    if (BQ2.running) return;
    if (!BQ2.concLoaded) {
      try { const c = await apiJ('/api/f33/config33'); BQ2.conc = Math.min(4, Math.max(1, c.batchConcurrency || 2)); } catch {}
      BQ2.concLoaded = true;
    }
    BQ2.running = true;
    BQ2.items.forEach(bq2Paint);
    const queue = BQ2.items.filter(x => x.status === 'wait' || x.status === 'error');
    let cursor = 0;
    /* (38·K) 并发自适应：上限沿用后台可配 batchConcurrency（封顶 4）；运行中实测吞吐高且无失败时
       动态加开 worker，出现失败则本轮收敛、下轮降档。 */
    const concCap = Math.min(4, Math.max(1, BQ2.conc || 2));
    let activeWorkers = 0, hadError38 = false, spawned38 = 0;
    async function worker() {
      activeWorkers++;
      while (cursor < queue.length) {
        const it = queue[cursor++];
        if (it.status === 'done' || it.status === 'cancelled') continue;
        it.cancelled = false; it.error = '';
        try {
          it.status = 'uploading'; it.progress = 0; bq2Paint(it);
          let rafPend = false;
          const up = await bq2Upload(it, pct => {
            it.progress = pct;
            if (!rafPend) { rafPend = true; requestAnimationFrame(() => { rafPend = false; bq2Paint(it); }); } // 进度节流：每帧最多刷一次
          });
          if (it.cancelled) { it.status = 'cancelled'; bq2Paint(it); continue; }
          it.status = 'publishing'; it.progress = 100; bq2Paint(it);
          const r = await apiJ('/api/moments', { method: 'POST', body: { content: (it.caption || '').trim() || it.file.name, videos: [up.url], visibility: 'public', channel: 'kuaishuai' } });
          it.momentId = (r && (r.id || (r.moment && r.moment.id))) || 0;
          it.status = 'done';
          if (up.transcode === 'skipped_no_ffmpeg') it.els.note.textContent = '服务器无 ffmpeg，原文件直存';
        } catch (e) {
          it.status = it.cancelled || e.message === '已取消' ? 'cancelled' : 'error';
          if (it.status === 'error') { it.error = e.message || '失败'; hadError38 = true; }
        }
        bq2Paint(it);
      }
      activeWorkers--;
    }
    const initialWorkers = Math.min(BQ2.conc, queue.length || 1);
    const workerPromises = [];
    const spawnWorker38 = () => { spawned38++; const p = worker(); workerPromises.push(p); return p; };
    for (let i = 0; i < initialWorkers; i++) spawnWorker38();
    const adaptTimer38 = setInterval(() => {
      if (!BQ2.running) return;
      if (!hadError38 && (BQ2.lastMbps || 0) >= 6 && activeWorkers < concCap && cursor < queue.length) spawnWorker38();
    }, 1200);
    await Promise.all(workerPromises);
    /* 动态加开的 worker 可能晚于首批 Promise.all 快照完成，补等到队列清空 */
    while (activeWorkers > 0) await new Promise(rs => setTimeout(rs, 120));
    clearInterval(adaptTimer38);
    if (hadError38) BQ2.conc = Math.max(1, Math.min(concCap, BQ2.conc - 1));
    else if ((BQ2.lastMbps || 0) >= 6) BQ2.conc = Math.min(concCap, BQ2.conc + 1);
    BQ2.running = false;
    BQ2.items.forEach(bq2Paint);
    const done = BQ2.items.filter(x => x.status === 'done').length;
    if (done) window.toast33('批量发布完成 ' + done + ' 条');
  }
  window.openBatchPub28 = function () {
    openModal(`<h3>批量发布快刷</h3>
      <div class="b-meta">分片上传（断网/失败可断点续传），并发 ${BQ2.conc} 条；每条单独选压缩预设与文案，单条失败不影响其他条。</div>
      <div class="row" style="margin:10px 0; gap:8px; display:flex; flex-wrap:wrap;">
        <button class="glass-btn33" onclick="bq2Pick()">＋ 选择视频（可多选）</button>
        <button class="ghost small" onclick="bq2FillAll()">批量填充文案</button>
        <button class="ghost small" onclick="bq2ClearCaps()">清空全部文案</button>
      </div>
      <div class="bq2-list" id="bq2List"></div>
      <div class="row" style="margin-top:12px;"><button class="glass-btn33 primary33" id="bq2Go" onclick="bq2RunGo()">开始逐个发布</button></div>`, { keepCenter: true });
    const list = $('bq2List');
    BQ2.items.forEach(it => list.appendChild(bq2Row(it)));
    BQ2.items.forEach(bq2Paint);
  };
  window.bq2RunGo = () => bq2Run();
  window.bq2Pick = function () {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'video/*'; inp.multiple = true;
    inp.onchange = () => {
      const list = $('bq2List');
      [...inp.files].slice(0, 20 - BQ2.items.length).forEach(f => {
        const it = { id: ++BQ2.seq, file: f, objUrl: URL.createObjectURL(f), caption: f.name.replace(/\.[^.]+$/, ''), preset: 'balanced', status: 'wait', progress: 0, error: '', momentId: 0, uploadId: null, cancelled: false, resumed: false, els: null };
        BQ2.items.push(it);
        if (list) list.appendChild(bq2Row(it));
        bq2Thumb(it);
      });
      BQ2.items.forEach(bq2Paint);
    };
    inp.click();
  };
  window.bq2FillAll = async () => {
    const v = await uiPrompt('把所有未发布视频的文案统一设为：');
    if (v === null || v === undefined) return;
    BQ2.items.forEach(it => { if (it.status !== 'done') { it.caption = v; if (it.els) it.els.cap.value = v; } });
    window.toast33('已批量填充');
  };
  window.bq2ClearCaps = () => {
    BQ2.items.forEach(it => { if (it.status !== 'done') { it.caption = ''; if (it.els) it.els.cap.value = ''; } });
    window.toast33('已清空文案');
  };

  /* ================= C：动态视频流畅（多档自适应 + 离屏释放 + 缓冲/错误层） ================= */
  const rendCache33 = new Map();
  async function rendition33(src) {
    if (rendCache33.has(src)) return rendCache33.get(src);
    let r = null;
    try { r = await apiJ('/api/f28/rendition?src=' + encodeURIComponent(src)); } catch {}
    rendCache33.set(src, r);
    return r;
  }
  function levels33(orig, r) {
    const lv = [];
    if (r) {
      if (r.url_1080 && r.url_1080 !== orig) lv.push({ k: '1080', label: '高清 1080P', u: r.url_1080 });
      if (r.url_720) lv.push({ k: '720', label: '清晰 720P', u: r.url_720 });
      if (r.url_480) lv.push({ k: '480', label: '流畅 480P', u: r.url_480 });
    }
    lv.push({ k: 'orig', label: '原画质', u: orig });
    return lv.filter((x, i, a) => a.findIndex(y => y.u === x.u) === i);
  }
  function startLevel33(levels) {
    const conn = navigator.connection || {};
    const et = conn.effectiveType || '';
    const rank = { '1080': 3, orig: 3, '720': 2, '480': 1 };
    /* (Bug1) 旧版未知网络默认最高档（1080/原画），安卓 WebView 常报不出网络类型，
       等于默认原画整段下载。现：省流/2g/3g→480，WiFi→最高档，其余（含未知/4g）→720 封顶。 */
    let cap = 2;
    if (conn.saveData || /2g|3g/.test(et)) cap = 1;
    else if (conn.type === 'wifi' || conn.type === 'ethernet') cap = 3;
    const sorted = [...levels].sort((a, b) => rank[b.k] - rank[a.k]);
    return sorted.find(l => rank[l.k] <= cap) || sorted[sorted.length - 1];
  }
  /* (Bug1) 全站同时只播一条：旧版每条进视口 35% 就各自 play，屏幕里两条半露的视频
     同时下载同时播。现只激活可见度最高且 ≥60% 的一条，其余摘源中止下载；
     激活条跌破 35% 才停（迟滞防抖）。手动点播走 __fvActivate33 同样单活。 */
  let fvActive33 = null;
  const fvRatio33 = new Map();
  function fvStop33(v) {
    if (!v) return;
    v._fvGen33 = (v._fvGen33 || 0) + 1; // 作废进行中的 ensure，防滑走后又被 play 拉起
    try { v.pause(); } catch {}
    if (v.dataset.c33src && !v.dataset.c33keep) { v.removeAttribute('src'); try { v.load(); } catch {} v.dataset.c33loaded = ''; }
    if (fvActive33 === v) fvActive33 = null;
  }
  function fvActivate33(v) {
    if (!v || fvActive33 === v) { if (v && v.paused && v.getAttribute('src')) v.play().catch(() => {}); return; }
    if (fvActive33) fvStop33(fvActive33);
    fvActive33 = v;
    const gen = (v._fvGen33 = (v._fvGen33 || 0) + 1);
    fvEnsure33(v, gen).then(() => { if (fvActive33 === v && v._fvGen33 === gen) v.play().catch(() => {}); }).catch(() => {});
  }
  window.__fvActivate33 = fvActivate33;
  window.__fvStop33 = fvStop33;
  window.__fvStopActive33 = () => fvStop33(fvActive33);
  function fvEval33() {
    let best = null, bestR = 0.6;
    fvRatio33.forEach((r, v) => { if (r >= bestR && v.isConnected) { best = v; bestR = r; } });
    if (best) { if (best !== fvActive33) fvActivate33(best); }
    else if (fvActive33 && (fvRatio33.get(fvActive33) || 0) < 0.35) fvStop33(fvActive33);
  }
  window.__fvResume33 = fvEval33;
  const fvIO33 = new IntersectionObserver(entries => {
    entries.forEach(en => fvRatio33.set(en.target, en.isIntersecting ? en.intersectionRatio : 0));
    fvEval33();
  }, { threshold: [0, 0.35, 0.6, 0.85] });
  async function fvEnsure33(v, gen) {
    if (v.dataset.c33loaded) return;
    const orig = v.dataset.c33src;
    if (!orig) return;
    v.dataset.c33loaded = '1';
    const r = await rendition33(orig);
    if (gen !== undefined && v._fvGen33 !== gen) { v.dataset.c33loaded = ''; return; } // (Bug1) 已滑走：不装源、不下载
    const levels = levels33(orig, r);
    v._lv33 = levels;
    if (!v.dataset.c33level) {
      const start = startLevel33(levels);
      v.dataset.c33level = start.k;
      v.src = start.u;
      const qb = v.parentElement && v.parentElement.querySelector('.fv-q33');
      if (qb) qb.textContent = start.k === 'orig' ? '原画质' : start.label.replace(/^\S+\s/, '');
    } else {
      const cur = levels.find(l => l.k === v.dataset.c33level) || levels[0];
      v.src = cur.u;
    }
    // 起播缓冲：先攒约 2.5 秒可播量再 play（弱网 4 秒），超时兜底直接播
    await new Promise(resolve => {
      const need = /2g|3g/.test((navigator.connection || {}).effectiveType || '') ? 4 : 2.5;
      const t0 = Date.now();
      const chk = () => {
        try {
          if (v.buffered && v.buffered.length && v.currentTime >= 0) {
            const ahead = v.buffered.end(v.buffered.length - 1) - v.currentTime;
            if (ahead >= need || v.readyState >= 3) return resolve();
          }
        } catch {}
        if (gen !== undefined && v._fvGen33 !== gen) return resolve();
        if (Date.now() - t0 > 5000) return resolve();
        setTimeout(chk, 180);
      };
      chk();
    });
  }
  function fvEnhance33(v) {
    if (v.dataset.c33) return;
    const orig = v.dataset.full || v.getAttribute('src') || v.currentSrc;
    if (!orig || /^blob:/.test(orig)) return;
    v.dataset.c33 = '1';
    v.dataset.c33src = orig;
    v.preload = 'none';
    v.removeAttribute('src');
    try { v.load(); } catch {}
    // app.js 的控件包装（.fv-wrap）由它自己的 MutationObserver 完成，时序不保证：没有时稍后重试一次
    if (!v.closest('.fv-wrap') && !v._uiRetry33) { v._uiRetry33 = true; setTimeout(() => fvBuildUI33(v, orig), 400); }
    else fvBuildUI33(v, orig);
    fvIO33.observe(v);
  }
  function fvBuildUI33(v, orig) {
    if (v._ui33) return;
    const wrap = v.closest('.fv-wrap') || v.parentElement;
    if (wrap && !wrap.querySelector('.fv-q33')) {
      v._ui33 = true;
      const qb = document.createElement('button');
      qb.type = 'button'; qb.className = 'fv-q33'; qb.textContent = '清晰度';
      qb.onclick = async e => {
        e.stopPropagation();
        const levels = v._lv33 || levels33(orig, await rendition33(orig));
        v._lv33 = levels;
        const val = await window.pick32({ title: '清晰度', value: v.dataset.c33level || 'orig', options: levels.map(l => ({ value: l.k, label: l.label })) });
        if (!val) return;
        const t = levels.find(l => l.k === val); if (!t) return;
        const ct = v.currentTime, wasPaused = v.paused;
        v.dataset.c33level = val; v.dataset.c33loaded = '1';
        v.src = t.u;
        v.addEventListener('loadedmetadata', () => { try { v.currentTime = ct; } catch {} if (!wasPaused) v.play().catch(() => {}); }, { once: true });
        qb.textContent = val === 'orig' ? '原画质' : t.label.replace(/^\S+\s/, '');
      };
      wrap.appendChild(qb);
      const buf = document.createElement('div'); buf.className = 'fv-buf33'; buf.innerHTML = '<i></i>缓冲中';
      wrap.appendChild(buf);
      const err = document.createElement('div'); err.className = 'fv-err33';
      err.innerHTML = '<span>视频加载失败</span>';
      const rb = document.createElement('button'); rb.type = 'button'; rb.className = 'glass-btn33'; rb.textContent = '重试';
      rb.onclick = e => { e.stopPropagation(); err.classList.remove('on'); v.dataset.c33loaded = ''; fvEnsure33(v).then(() => v.play().catch(() => {})).catch(() => {}); };
      err.appendChild(rb); wrap.appendChild(err);
      let waits = [];
      v.addEventListener('waiting', () => {
        buf.classList.add('on');
        const now = Date.now();
        waits = waits.filter(t => now - t < 8000); waits.push(now);
        // 播放中 8 秒内卡顿 ≥2 次 → 自动降一档（有更低档时），轻提示一次
        if (waits.length >= 2 && v._lv33 && !v._dropLock33) {
          const rank = { '1080': 3, orig: 3, '720': 2, '480': 1 };
          const curRank = rank[v.dataset.c33level] || 3;
          const lower = v._lv33.filter(l => rank[l.k] < curRank).sort((a, b) => rank[b.k] - rank[a.k])[0];
          if (lower) {
            v._dropLock33 = true;
            const ct = v.currentTime;
            v.dataset.c33level = lower.k; v.src = lower.u;
            v.addEventListener('loadedmetadata', () => { try { v.currentTime = ct; } catch {} v.play().catch(() => {}); }, { once: true });
            qb.textContent = lower.k === 'orig' ? '原画质' : lower.label.replace(/^\S+\s/, '');
            window.toast33('网络较慢，已自动降低清晰度');
            waits = [];
            setTimeout(() => { v._dropLock33 = false; }, 15000);
          }
        }
      });
      v.addEventListener('playing', () => buf.classList.remove('on'));
      v.addEventListener('canplay', () => buf.classList.remove('on'));
      v.addEventListener('error', () => { if (v.dataset.c33loaded) err.classList.add('on'); });
    }
  }
  const fvMO33 = new MutationObserver(muts => {
    muts.forEach(mu => mu.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches('video.feed-video')) fvEnhance33(n);
      if (n.querySelectorAll) n.querySelectorAll('video.feed-video').forEach(fvEnhance33);
      // 聊天内视频不预下载整段（features51 查看器点击时才加载）
      if (n.querySelectorAll) n.querySelectorAll('.bubble video').forEach(v => { if (!v.dataset.c33) { v.preload = 'none'; } });
    }));
  });
  fvMO33.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll('video.feed-video').forEach(fvEnhance33);

  /* ================= (37·I2) 动态视频全屏纯净播放 =================
     旧版点动态流视频进不去全屏：只有流内圆钮与右上画质角标（还遮挡画面），无全屏观看态。
     新版：点视频 → 全屏纯净播放（默认零控件零角标）；单击呼出控件（播放暂停/静音/画质角标/
     关闭/进度），再单击或 3 秒无操作自动隐藏；双指捏合放大（沿用本文件 v33 相册查看器的
     pinch 模式：scale 1–3 + 缩放后平移，双击复位）。动态流内原有封面+按钮样式保持不变。 */
  const fsStyle37 = document.createElement('style');
  fsStyle37.textContent = `
  .fs37-layer{position:fixed; inset:0; background:#000; z-index:1400; display:flex; align-items:center; justify-content:center; overflow:hidden;}
  .fs37-video{width:100%; height:100%; object-fit:contain; background:#000; touch-action:none;}
  .fs37-ctl{position:absolute; left:0; right:0; display:flex; align-items:center; gap:10px; padding:10px 12px; color:#fff; opacity:0; pointer-events:none; transition:opacity .25s;}
  .fs37-ctl.show{opacity:1; pointer-events:auto;}
  .fs37-top{top:0; background:linear-gradient(rgba(0,0,0,.5),transparent); justify-content:space-between;}
  .fs37-bot{bottom:0; background:linear-gradient(transparent,rgba(0,0,0,.55)); padding-bottom:calc(10px + env(safe-area-inset-bottom));}
  .fs37-q{font-size:11px; border:1px solid rgba(255,255,255,.65); border-radius:6px; padding:2px 7px; letter-spacing:.4px;}
  .fs37-btn{background:rgba(20,20,24,.45); border:1px solid rgba(255,255,255,.25); color:#fff; border-radius:50%; width:40px; height:40px; display:flex; align-items:center; justify-content:center; cursor:pointer; flex:none; backdrop-filter:blur(8px);}
  .fs37-prog{flex:1; accent-color:#fff; height:4px}
  .fs37-chip{background:rgba(20,20,24,.45);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:999px;min-width:44px;height:34px;padding:0 10px;font-size:12.5px;cursor:pointer;flex:none}
  .fs37-time{color:#fff;font-size:12px;flex:none;font-variant-numeric:tabular-nums}
  .fs37-hint{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);background:rgba(0,0,0,.55);color:#fff;border-radius:12px;padding:9px 16px;font-size:15px;opacity:0;pointer-events:none;transition:opacity .18s;z-index:3}
  .fs37-hint.show{opacity:1}
  .fs37-unlock{position:absolute;right:14px;bottom:calc(18px + env(safe-area-inset-bottom));z-index:4;display:none}
  .fs37-layer.locked .fs37-unlock{display:flex}`;
  document.head.appendChild(fsStyle37);
  let fs37State = null;
  /* IC20 库无 play/pause/x 图标（未知键返回空 SVG），全屏播放器自带这两个字形 */
  const fs37Svg = (inner, size) => '<svg viewBox="0 0 24 24" width="' + (size || 19) + '" height="' + (size || 19) + '" fill="currentColor" aria-hidden="true">' + inner + '</svg>';
  const FS37_PLAY = fs37Svg('<polygon points="7 4 20 12 7 20"/>');
  const FS37_PAUSE = fs37Svg('<rect x="5.5" y="4" width="4.5" height="16" rx="1"/><rect x="14" y="4" width="4.5" height="16" rx="1"/>');
  window.openFsVideo37 = function (src, opts = {}) {
    if (!src) return;
    window.closeFsVideo37();
    const layer = document.createElement('div');
    layer.className = 'fs37-layer'; layer.id = 'fsVideo37Layer';
    layer.innerHTML = `
      <video class="fs37-video" src="${esc55(src)}" poster="${esc55(opts.poster || '')}" playsinline loop></video>
      <div class="fs37-ctl fs37-top"><span class="fs37-q">${esc55(opts.quality || '原画质')}</span><span style="flex:1"></span>
      <button type="button" class="fs37-chip" data-fs="speed" aria-label="播放速度">1×</button>
      <button type="button" class="fs37-chip" data-fs="aspect" aria-label="画面比例">适应</button>
      <button type="button" class="fs37-chip" data-fs="cc" aria-label="字幕">字幕</button>
      <button type="button" class="fs37-chip" data-fs="pip" aria-label="画中画">画中画</button>
      <button type="button" class="fs37-chip" data-fs="lock" aria-label="锁定控件">锁定</button>
      <button type="button" class="fs37-btn" data-fs="x" aria-label="关闭" style="font-size:15px;">✕</button></div>
      <div class="fs37-hint" data-fs="hint"></div>
      <button type="button" class="fs37-btn fs37-unlock" data-fs="unlock" aria-label="解锁控件">🔓</button>
      <div class="fs37-ctl fs37-bot"><button type="button" class="fs37-btn" data-fs="pp" aria-label="播放暂停">${FS37_PAUSE}</button><span class="fs37-time" data-fs="time">0:00 / 0:00</span><input type="range" class="fs37-prog" min="0" max="1000" value="0" aria-label="进度"><button type="button" class="fs37-btn" data-fs="mute" aria-label="静音">${ic20('volume', 19)}</button></div>`;
    document.body.appendChild(layer);
    const v = layer.querySelector('video');
    const ctls = layer.querySelectorAll('.fs37-ctl');
    const ppBtn = layer.querySelector('[data-fs="pp"]');
    const muteBtn = layer.querySelector('[data-fs="mute"]');
    const prog = layer.querySelector('.fs37-prog');
    let hideT = null, scale = 1, tx = 0, ty = 0;
    /* v1.23.45 播放器增强（自研，参考 Just Player 功能清单）：倍速/比例/字幕/画中画/锁定/断点续播/手势 */
    const hintEl = layer.querySelector('[data-fs="hint"]');
    const timeEl = layer.querySelector('[data-fs="time"]');
    let hintT = null, locked = false, brightness = 1;
    const showHint = txt => { hintEl.textContent = txt; hintEl.classList.add('show');
      clearTimeout(hintT); hintT = setTimeout(() => hintEl.classList.remove('show'), 900); };
    const fmtT = sec => { sec = Math.max(0, Math.floor(sec || 0));
      return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
    const posKey = 'xc_video_pos1276_' + Array.from(String(src)).reduce((a, c) => ((a * 31 + c.charCodeAt(0)) >>> 0), 7);
    const savePos = () => { try {
      if (v.duration && v.currentTime > 5 && v.currentTime < v.duration - 10) localStorage.setItem(posKey, String(v.currentTime));
      else if (v.duration && v.currentTime >= v.duration - 10) localStorage.removeItem(posKey);
    } catch {} };
    if (!opts.t) { try { const saved = Number(localStorage.getItem(posKey) || 0);
      if (saved > 5) v.addEventListener('loadedmetadata', () => {
        if (saved < v.duration - 10) { v.currentTime = saved; showHint('已续播到 ' + fmtT(saved)); } }, { once: true });
    } catch {} }
    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
    try { const sv = Number(localStorage.getItem('xc_video_speed1276') || 1);
      if (speeds.includes(sv)) v.playbackRate = sv; } catch {}
    layer.querySelector('[data-fs="speed"]').textContent = v.playbackRate + '×';
    const apply = () => { v.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
    const showCtls = () => { ctls.forEach(c => c.classList.add('show')); clearTimeout(hideT); hideT = setTimeout(() => ctls.forEach(c => c.classList.remove('show')), 3000); };
    const toggleCtls = () => { if (layer.querySelector('.fs37-ctl.show')) { ctls.forEach(c => c.classList.remove('show')); clearTimeout(hideT); } else showCtls(); };
    if (opts.t) { try { v.currentTime = opts.t; } catch {} }
    v.play().catch(() => {});
    v.addEventListener('timeupdate', () => { if (v.duration) prog.value = Math.round(v.currentTime / v.duration * 1000);
      timeEl.textContent = fmtT(v.currentTime) + ' / ' + fmtT(v.duration);
      if (!v._posSaveAt || Date.now() - v._posSaveAt > 5000) { v._posSaveAt = Date.now(); savePos(); } });
    v.addEventListener('pause', savePos);
    v.addEventListener('ended', () => { try { localStorage.removeItem(posKey); } catch {} });
    v.addEventListener('play', () => { ppBtn.innerHTML = FS37_PAUSE; });
    v.addEventListener('pause', () => { ppBtn.innerHTML = FS37_PLAY; });
    prog.addEventListener('input', () => { if (v.duration) { try { v.currentTime = v.duration * Number(prog.value) / 1000; } catch {} } showCtls(); });
    ppBtn.onclick = e => { e.stopPropagation(); if (v.paused) v.play().catch(() => {}); else v.pause(); showCtls(); };
    muteBtn.onclick = e => { e.stopPropagation(); v.muted = !v.muted; muteBtn.innerHTML = ic20(v.muted ? 'volumeX' : 'volume', 19); showCtls(); };
    layer.querySelector('[data-fs="x"]').onclick = e => { e.stopPropagation(); savePos(); window.closeFsVideo37(); };
    layer.querySelector('[data-fs="speed"]').onclick = e => { e.stopPropagation();
      const i = speeds.indexOf(v.playbackRate); v.playbackRate = speeds[(i + 1) % speeds.length];
      e.currentTarget.textContent = v.playbackRate + '×'; showHint('速度 ' + v.playbackRate + '×');
      try { localStorage.setItem('xc_video_speed1276', String(v.playbackRate)); } catch {} showCtls(); };
    layer.querySelector('[data-fs="aspect"]').onclick = e => { e.stopPropagation();
      const fill = v.style.objectFit !== 'cover'; v.style.objectFit = fill ? 'cover' : 'contain';
      e.currentTarget.textContent = fill ? '填满' : '适应'; showHint(fill ? '填满屏幕' : '适应屏幕'); showCtls(); };
    layer.querySelector('[data-fs="cc"]').onclick = e => { e.stopPropagation();
      const tracks = v.textTracks;
      if (!tracks || !tracks.length) { showHint('这个视频没有字幕轨'); return; }
      let cur = -1; for (let i = 0; i < tracks.length; i++) if (tracks[i].mode === 'showing') cur = i;
      const next = cur + 1 >= tracks.length ? -1 : cur + 1;
      for (let i = 0; i < tracks.length; i++) tracks[i].mode = i === next ? 'showing' : 'disabled';
      showHint(next < 0 ? '字幕关' : '字幕：' + (tracks[next].label || tracks[next].language || (next + 1))); showCtls(); };
    layer.querySelector('[data-fs="pip"]').onclick = async e => { e.stopPropagation();
      try { if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else if (document.pictureInPictureEnabled && v.requestPictureInPicture) await v.requestPictureInPicture();
        else showHint('当前环境不支持画中画');
      } catch { showHint('画中画打开失败'); } showCtls(); };
    layer.querySelector('[data-fs="lock"]').onclick = e => { e.stopPropagation();
      locked = true; layer.classList.add('locked');
      ctls.forEach(c => c.classList.remove('show')); showHint('控件已锁定，点右下角解锁'); };
    layer.querySelector('[data-fs="unlock"]').onclick = e => { e.stopPropagation();
      locked = false; layer.classList.remove('locked'); showCtls(); };
    /* 单击呼出/收起控件（缩放态下单击只收放控件，不复位） */
    let lastTap = 0;
    layer.addEventListener('click', e => {
      if (locked || e.target.closest('.fs37-btn, .fs37-chip, .fs37-prog')) return;
      const nowTap = Date.now();
      if (nowTap - lastTap < 300) { /* v1.23.45 双击左右快退快进10秒，中间复位缩放 */
        const x = e.clientX / Math.max(1, innerWidth);
        if (x < 0.35) { v.currentTime = Math.max(0, v.currentTime - 10); showHint('快退 10 秒'); }
        else if (x > 0.65) { v.currentTime = Math.min(v.duration || 1e9, v.currentTime + 10); showHint('快进 10 秒'); }
        else { scale = 1; tx = 0; ty = 0; apply(); }
        lastTap = 0; return;
      }
      lastTap = nowTap;
      toggleCtls();
    });
    /* 双指捏合（v33 模式）+ 缩放后单指平移 */
    let t1 = null, pinchD = 0;
    layer.addEventListener('touchstart', e => {
      if (e.touches.length === 1) { t1 = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx, ty }; }
      else if (e.touches.length === 2) { pinchD = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); t1 = null; }
    }, { passive: true });
    layer.addEventListener('touchmove', e => {
      if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinchD) { scale = Math.min(3, Math.max(1, scale * d / pinchD)); apply(); }
        pinchD = d;
      } else if (t1 && e.touches.length === 1 && scale > 1) {
        tx = t1.tx + (e.touches[0].clientX - t1.x); ty = t1.ty + (e.touches[0].clientY - t1.y); apply();
      } else if (t1 && e.touches.length === 1 && !locked) { /* v1.23.45 横滑进度/左竖滑亮度/右竖滑音量 */
        const dx = e.touches[0].clientX - t1.x, dy = e.touches[0].clientY - t1.y;
        if (!t1.mode && Math.max(Math.abs(dx), Math.abs(dy)) > 24) {
          t1.mode = Math.abs(dx) > Math.abs(dy) ? 'seek' : (t1.x < innerWidth / 2 ? 'bright' : 'vol');
          t1.startT = v.currentTime; t1.startV = v.volume; t1.startB = brightness;
        }
        if (t1.mode === 'seek' && v.duration) {
          t1.seekTo = Math.max(0, Math.min(v.duration, t1.startT + dx / Math.max(1, innerWidth) * 90));
          showHint(fmtT(t1.seekTo) + ' / ' + fmtT(v.duration));
        } else if (t1.mode === 'bright') {
          brightness = Math.max(0.3, Math.min(1.6, t1.startB - dy / 300));
          v.style.filter = 'brightness(' + brightness + ')';
          showHint('亮度 ' + Math.round(brightness * 100) + '%');
        } else if (t1.mode === 'vol') {
          v.volume = Math.max(0, Math.min(1, t1.startV - dy / 300)); v.muted = v.volume === 0;
          showHint('音量 ' + Math.round(v.volume * 100) + '%');
        }
      }
    }, { passive: true });
    layer.addEventListener('touchend', e => { if (pinchD && e.touches.length < 2) pinchD = 0;
      if (!e.touches.length) { if (t1 && t1.mode === 'seek' && t1.seekTo != null) v.currentTime = t1.seekTo; t1 = null; } });
    fs37State = { layer, video: v, get scale() { return scale; }, showCtls };
    showCtls();
    return layer;
  };
  window.closeFsVideo37 = function () {
    const layer = document.getElementById('fsVideo37Layer');
    if (layer) { const v = layer.querySelector('video'); if (v) { try { v.pause(); } catch {} } layer.remove(); }
    fs37State = null;
  };
  window.__fsVideo37 = { open: window.openFsVideo37, state: () => fs37State };
  /* 点动态流视频 → 全屏（流内圆钮/角标是独立元素，不走这里；流内设计不变） */
  document.addEventListener('click', e => {
    const v = e.target && e.target.closest ? e.target.closest('video.feed-video') : null;
    if (!v) return;
    const orig = v.dataset.c33src || v.dataset.full || '';
    const loaded = v.dataset.c33loaded && v.currentSrc ? v.currentSrc : '';
    const src = loaded || orig || v.getAttribute('src');
    if (!src) return;
    const lvl = v.dataset.c33level;
    const label = !lvl || lvl === 'orig' ? '原画质' : (lvl === '720' ? '720P' : lvl === '480' ? '480P' : lvl);
    try { v.pause(); } catch {}
    window.openFsVideo37(src, { poster: v.poster || '', quality: label, t: v.currentTime || 0 });
  }, true);

  /* ================= D：闪照 v2（零图片占位卡 + 一次性 token 查看） ================= */
  window.sendFlashPhoto = function () {
    if (!currentChat) return window.toast33('先打开一个会话', { type: 'error' });
    openModal(`<div class="flash-send38">
      <div class="flash-send38-title">发送闪照</div>
      <div class="flash-send38-desc">对方点开照片、确认后才能看，每查看一次消耗次数；聊天里不会出现任何预览图。</div>
      <div class="flash-send38-list">
        <div class="wx-row set-line"><span class="wx-row-label">可看次数</span><span class="wx-flex"></span><button type="button" class="bq2-preset" id="fsViews33">1 次 ›</button></div>
        <div class="wx-row set-line"><span class="wx-row-label">每次限时</span><span class="wx-flex"></span><button type="button" class="bq2-preset" id="fsSecs33">10 秒 ›</button></div>
        <label class="check-row"><input type="checkbox" id="fsConsume33" class="ios-sw" checked> 中途退出也消耗次数</label>
        <label class="check-row"><input type="checkbox" id="fsNf33" class="ios-sw" checked> 禁止转发</label>
        <label class="check-row"><input type="checkbox" id="fsNfv33" class="ios-sw" checked> 禁止收藏</label>
        <label class="check-row"><input type="checkbox" id="fsNs33" class="ios-sw" checked> 尽量防保存（系统截图拦不住，泄露可溯源）</label>
      </div>
      <div class="flash-send38-actions"><button type="button" class="flash-send38-cancel" onclick="closeModal()">取消</button><button type="button" class="flash-send38-pick" id="fsPick33">选择照片/视频</button></div>
      </div>`, { keepCenter: true });
    const cfg = { fv: 1, fs: 10 };
    $('fsViews33').onclick = async () => { const v = await window.pick32({ title: '可看次数', value: String(cfg.fv), options: [{ value: '1', label: '1 次' }, { value: '3', label: '3 次' }, { value: '5', label: '5 次' }, { value: '10', label: '10 次' }] }); if (v) { cfg.fv = Number(v); $('fsViews33').textContent = v + ' 次 ›'; } };
    $('fsSecs33').onclick = async () => { const v = await window.pick32({ title: '每次限时', value: String(cfg.fs), options: [{ value: '3', label: '3 秒' }, { value: '5', label: '5 秒' }, { value: '10', label: '10 秒' }, { value: '15', label: '15 秒' }, { value: '30', label: '30 秒' }] }); if (v) { cfg.fs = Number(v); $('fsSecs33').textContent = v + ' 秒 ›'; } };
    $('fsPick33').onclick = () => {
      const extra = JSON.stringify({ fv: cfg.fv, fs: cfg.fs, fx: $('fsConsume33').checked ? 1 : 0, nf: $('fsNf33').checked ? 1 : 0, nfv: $('fsNfv33').checked ? 1 : 0, ns: $('fsNs33').checked ? 1 : 0 });
      closeModal();
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*,video/*';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        try {
          let url;
          if (/^video\//.test(f.type)) { const d = await upload('video', f); url = d.url; }
          else { const c = await compressByTier(f); const d = await upload('image', c); url = d.url; }
          sendPayload({ type: 'flash', content: url, extra });
          window.toast33('闪照已发出');
        } catch (e) { window.toast33(e.message, { type: 'error' }); }
      };
      inp.click();
    };
  };
  function flashCardHtml33(m) {
    const meta = m.flash || {};
    const mine = Number(m.from_id) === Number(window.me && me.id);
    const dead = !!meta.destroyed;
    let sub;
    if (dead) sub = '闪照已销毁';
    else if (mine) sub = meta.total_views > 0 ? `对方已查看 ${meta.total_views}/${meta.views_max || 1} 次` : '等待对方查看';
    else sub = `剩余 ${meta.views_left != null ? meta.views_left : (meta.views_max || 1)} 次 · 每次 ${meta.seconds || 5} 秒`;
    return `<div class="flash-card33${dead ? ' dead' : ''}" data-flash33="${m.id}">
      <div class="fc33-top"><span class="fc33-ic">${ic20('flame', 18)}</span><span>${dead ? '闪照已销毁' : '闪照 · 长按查看'}</span></div>
      <div class="fc33-sub">${esc55(sub)}${meta.is_video ? ' · 视频' : ''}</div></div>`;
  }
  async function refreshFlashCard33(row, m) {
    try {
      const kind = (typeof currentChat !== 'undefined' && currentChat) ? currentChat.kind : 'private';
      const meta = await apiJ('/api/f22/flash/meta/' + kind + '/' + m.id);
      m.flash = meta;
      const card = row.querySelector('.flash-card33');
      if (card) { const tmp = document.createElement('div'); tmp.innerHTML = flashCardHtml33(m); card.replaceWith(tmp.firstChild); bindFlashCard33(row, m); }
    } catch {}
  }
  function bindFlashCard33(row, m) {
    const card = row.querySelector('.flash-card33');
    if (!card || card.dataset.bound) return;
    card.dataset.bound = '1';
    /* (38·V) QQ 闪照式交互：点按只给提示；持续长按才取图展示；松开立即关闭销毁 */
    let holdTimer = null, viewing = false, released = false;
    const isDead = () => !!((m.flash || {}).destroyed || card.classList.contains('dead'));
    card.addEventListener('pointerdown', () => {
      if (isDead()) return;
      released = false;
      holdTimer = setTimeout(async () => {
        viewing = true;
        await viewFlash33(m, row);
        if (released && window.__flashFinish38) window.__flashFinish38(false);
      }, 260);
    });
    const endHold = () => {
      released = true;
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (viewing && window.__flashFinish38) { window.__flashFinish38(false); viewing = false; }
    };
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => card.addEventListener(ev, endHold));
    card.oncontextmenu = e => e.preventDefault();
    card.onclick = () => {
      if (isDead()) return window.toast33('闪照已失效，无法查看', { type: 'error' });
      if (!viewing) window.toast33('长按查看，松开立即关闭');
    };
  }
  window.viewFlash33 = async function (m, row) {
    const meta = m.flash || {};
    if (meta.destroyed) return window.toast33('闪照已失效，无法查看', { type: 'error' });
    const mine = Number(m.from_id) === Number(me.id);
    const kind = (typeof currentChat !== 'undefined' && currentChat) ? currentChat.kind : 'private';
    let r;
    try { r = await apiJ('/api/f22/flash/view', { method: 'POST', body: { kind, id: m.id, preview: mine ? 1 : 0 } }); }
    catch (e) { window.toast33(e.message, { type: 'error' }); refreshFlashCard33(row, m); return; }
    apiJ('/api/f22/security/report-event', { method: 'POST', body: { type: 'flash_view', detail: '查看闪照 #' + m.id } }).catch(() => {});
    /* 凭一次性 token 拉取媒体（blob 内存对象，关闭即回收；不写任何持久缓存） */
    let objUrl = null;
    try {
      const resp = await fetch('/api/f22/flash/media?token=' + encodeURIComponent(r.token), { headers: { Authorization: 'Bearer ' + token } });
      if (!resp.ok) throw new Error('闪照拉取失败');
      const blob = await resp.blob();
      objUrl = URL.createObjectURL(blob);
    } catch (e) { window.toast33(e.message || '闪照拉取失败', { type: 'error' }); return; }
    const layer = document.createElement('div');
    layer.className = 'flash-view33';
    const wm = `<div class="flash-wm33">${Array.from({ length: 24 }, (_, i) => `<span style="left:${(i % 4) * 27}%; top:${Math.floor(i / 4) * 17}%;">${esc55(me.username)} · ID ${me.id}</span>`).join('')}</div>`;
    const consumeNow = mine || !r.cfg || r.cfg.consume_on_exit !== 0;
    layer.innerHTML = (r.is_video
      ? `<video src="${esc(objUrl)}" autoplay playsinline></video>`
      : `<img src="${esc(objUrl)}" draggable="false" alt="">`) + wm + `<div class="flash-cd33">${r.seconds}</div>` +
      `<div class="flash-hint38">${mine ? '预览中，松开关闭' : consumeNow ? '已消耗1次查看机会' : '按住查看，松开提前结束不消耗次数'}</div>`;
    layer.oncontextmenu = e => e.preventDefault();
    document.body.appendChild(layer);
    let left = r.seconds, closed = false;
    const finish = completed => {
      if (closed) return; closed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      if (window.__flashFinish38 === finish) window.__flashFinish38 = null;
      layer.classList.add('closing');
      setTimeout(() => {
        layer.remove();
        if (objUrl) URL.revokeObjectURL(objUrl);
      }, 130);
      if (completed && !mine) apiJ('/api/f22/flash/complete', { method: 'POST', body: { token: r.token } }).catch(() => {});
      refreshFlashCard33(row, m);
    };
    window.__flashFinish38 = finish;
    /* 网页端可行子集：页面隐藏/窗口失焦立即关闭（本次按配置口径处理消耗）；系统级截图检测网页做不到，不假装 */
    const onVis = () => { if (document.hidden) finish(false); };
    const onBlur = () => finish(false);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    const timer = setInterval(() => {
      left--;
      const c = layer.querySelector('.flash-cd33'); if (c) c.textContent = Math.max(0, left);
      if (left <= 3 && left > 0) {
        let w = layer.querySelector('.flash-warn38');
        if (!w) { w = document.createElement('div'); w.className = 'flash-warn38'; layer.appendChild(w); }
        w.textContent = `还有${left}秒，即将关闭`;
      }
      if (left <= 0) finish(true);
    }, 1000);
    layer.addEventListener('click', () => { /* 点画面不关闭，防误触；只能等倒计时或切后台 */ });
  };
  window.viewFlash = (m, row) => window.viewFlash33(m, row);
  /* 闪照禁转发/禁收藏在长按菜单动作层拦截（与服务端收藏拦截双保险） */
  if (typeof window.msgAction === 'function' && !window.__msgAction33) {
    const _ma = window.msgAction;
    window.msgAction = function (act, m, row) {
      if (m && m.type === 'flash') {
        const meta = m.flash || {};
        if (act === 'forward' && meta.no_forward !== 0) return window.toast33('闪照已设置禁止转发', { type: 'error' });
        if (act === 'fav' && meta.no_fav !== 0) return window.toast33('闪照已设置禁止收藏', { type: 'error' });
        if (act === 'copy') return window.toast33('闪照不可复制', { type: 'error' });
      }
      return _ma(act, m, row);
    };
    window.__msgAction33 = true;
  }

  /* ================= E：名片 v2 + 资料弹窗 + 好友申请 ================= */
  window.openAddFriend33 = function (uid, name) {
    openModal(`<h3>添加好友</h3>
      <div class="b-meta" style="margin-bottom:8px;">向 ${esc55(name || '对方')} 发送好友申请</div>
      <textarea id="afMsg33" rows="3" style="width:100%;" maxlength="100">你好，我想加你为好友</textarea>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="afGo33">发送申请</button></div>`, { keepCenter: true });
    $('afGo33').onclick = async () => {
      const msg = $('afMsg33').value.trim();
      try {
        await apiJ('/api/friends/request', { method: 'POST', body: { toId: uid, message: msg } });
        closeModal(); window.toast33('好友申请已发送');
      } catch (e) { window.toast33(e.message, { type: 'error' }); } // 含「对方已关闭好友申请」的后端真校验结果
    };
  };
  if (typeof window.sendFriendApply === 'function' && !window.__sfa33) {
    window.sendFriendApply = function (uid) { window.openAddFriend33(uid); };
    window.__sfa33 = true;
  }
  window.openProfile33 = async function (uid) {
    let u;
    try { u = await apiJ('/api/auth/users/' + uid); } catch (e) { window.toast33(e.message, { type: 'error' }); return; }
    const mask = document.createElement('div');
    mask.className = 'prof33-mask';
    const badges = [
      u.svip ? '<span class="pf33-chip svip">SVIP</span>' : u.vip ? '<span class="pf33-chip">VIP</span>' : '',
      `<span class="pf33-chip">${ic20('star', 10)} Lv.${u.level || 1}</span>`,
      u.role === 'owner' ? '<span class="pf33-chip">站长</span>' : u.role === 'admin' ? '<span class="pf33-chip">管理员</span>' : '',
    ].filter(Boolean).join('');
    const metaLine = [u.gender, u.birthday, u.location, u.interests].filter(x => x && String(x).trim()).join(' · ');
    mask.innerHTML = `<div class="prof33">
      <div class="pf33-head">
        <img src="${typeof avatarUrl === 'function' ? avatarUrl(u.avatar, u.username) : ''}" alt="">
        <div class="pf33-nm">${esc55(u.username)}</div>
        <div class="pf33-id">账号 ${esc55(u.account || '')}${u.custom_id ? ' · 小聊号 ' + esc55(u.custom_id) : ''} · ID ${u.id}</div>
        <div class="pf33-badges">${badges}<span class="pf33-chip"><span class="pick33-dot ${u.online ? 'on' : ''}" style="margin:0;"></span>${u.online ? '在线' : '离线'}</span></div>
        <div class="pf33-bio">${esc55(u.signature || '这个人很懒，什么都没写')}</div>
        ${metaLine ? `<div class="pf33-meta">${esc55(metaLine)}</div>` : ''}
      </div>
      <div class="pf33-btns">
        ${uid === me.id ? '' : (u.isFriend
          ? `<button type="button" class="main33" data-b="chat">发消息</button>`
          : `<button type="button" class="main33" data-b="add">添加到通讯录</button>`)}
        <button type="button" class="sub33" data-b="moments">查看动态</button>
        <button type="button" class="sub33" data-b="albums">查看相册</button>
      </div>
      <div class="pf33-board">
        <h4>留言板</h4>
        ${uid === me.id ? '' : `<div class="comment-input-row"><input class="bd-in33" maxlength="500" placeholder="给 TA 留言…" style="flex:1;"><button type="button" class="glass-btn33 primary33 bd-send33">留言</button></div>`}
        <div class="bd-list33" style="margin-top:8px;">加载中…</div>
      </div>
    </div>`;
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('open'));
    const close = () => { mask.classList.remove('open'); setTimeout(() => mask.remove(), 260); };
    mask.addEventListener('pointerdown', e => { if (e.target === mask) close(); });
    const q = s => mask.querySelector(s);
    const bChat = q('[data-b="chat"]'); if (bChat) bChat.onclick = () => { close(); openChat('private', uid); };
    const bAdd = q('[data-b="add"]'); if (bAdd) bAdd.onclick = () => { close(); window.openAddFriend33(uid, u.username); };
    q('[data-b="moments"]').onclick = () => { close(); showUserMoments(uid, u.username); };
    q('[data-b="albums"]').onclick = () => { close(); showUserAlbums(uid, u.username); };
    const listEl = q('.bd-list33');
    async function loadBoard33() {
      try {
        const list = await apiJ('/api/board/' + uid);
        listEl.innerHTML = list.length ? list.map(c => `<div class="board-item">
          <div>${c.pinned ? '<span style="color:var(--accent); font-size:11px;">置顶 · </span>' : ''}<b>${esc55(c.username)}</b>：${esc55(c.content)}</div>
          <div class="b-meta">${typeof fmtTime === 'function' ? fmtTime(c.created_at) : ''} · <a href="#" data-like="${c.id}" style="color:${c.liked ? '#ff5c7a' : 'var(--muted)'};">${c.liked ? '♥' : '♡'} ${c.like_count || 0}</a></div>
        </div>`).join('') : '<div class="empty-tip">还没有留言，来留下第一条吧</div>';
        listEl.querySelectorAll('[data-like]').forEach(a => a.onclick = async e => { e.preventDefault(); try { await apiJ('/api/board/' + a.dataset.like + '/like', { method: 'POST', body: {} }); loadBoard33(); } catch {} });
      } catch { listEl.innerHTML = '<div class="empty-tip">留言加载失败</div>'; }
    }
    loadBoard33();
    const sendBtn = q('.bd-send33');
    if (sendBtn) sendBtn.onclick = async () => {
      const inp = q('.bd-in33'); const v = inp.value.trim(); if (!v) return;
      try { await apiJ('/api/board/' + uid, { method: 'POST', body: { content: v } }); inp.value = ''; loadBoard33(); }
      catch (e) { window.toast33(e.message, { type: 'error' }); }
    };
  };
  /* 名片发送：加号里的「名片」按钮（btnCard）改走好友选择器 */
  const cardBoot = setInterval(() => {
    const b = $('btnCard');
    if (!b) return;
    clearInterval(cardBoot);
    b.onclick = () => window.openCardPicker33();
  }, 800);
  window.openCardPicker33 = async function () {
    let friends = [];
    try { const d = await apiJ('/api/friends/list'); friends = (d && d.friends) || []; } catch {}
    if (!Array.isArray(friends)) friends = [];
    if (!friends.length && typeof friendsData !== 'undefined' && friendsData && Array.isArray(friendsData.friends)) friends = friendsData.friends;
    let sel = null;
    openModal(`<h3>发送名片</h3>
      <input id="cpSearch33" placeholder="搜索好友" style="width:100%; margin-bottom:6px;">
      <div id="cpList33" style="max-height:46vh; overflow-y:auto;"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="cpGo33" disabled>发送名片</button></div>`, { keepCenter: true });
    const listEl = $('cpList33');
    function paint(filter) {
      const f = (filter || '').trim().toLowerCase();
      const rows = friends.filter(x => !f || String(x.username || '').toLowerCase().includes(f) || String(x.account || '').toLowerCase().includes(f));
      listEl.innerHTML = rows.map(x => `<button type="button" class="pick33-row${sel === x.friend_id ? ' sel' : ''}" data-uid="${x.friend_id}">
        <img src="${typeof avatarUrl === 'function' ? avatarUrl(x.avatar, x.username) : ''}">
        <span style="flex:1; min-width:0;"><span style="display:block; font-size:14.5px;">${esc55(x.username || '')}</span><span style="display:block; font-size:11.5px; color:var(--muted);">${esc55(x.custom_id || x.account || '')}</span></span>
        <span class="pick33-dot ${x.online ? 'on' : ''}"></span><span class="pick33-radio"></span></button>`).join('') || '<div class="empty-tip">没有匹配的好友</div>';
      listEl.querySelectorAll('.pick33-row').forEach(r => r.onclick = () => { sel = Number(r.dataset.uid); paint($('cpSearch33').value); $('cpGo33').disabled = false; });
    }
    paint('');
    $('cpSearch33').oninput = e => paint(e.target.value);
    $('cpGo33').onclick = () => {
      const x = friends.find(f => f.friend_id === sel);
      if (!x) return;
      closeModal();
      sendPayload({ type: 'contact', content: JSON.stringify({ userId: x.friend_id, username: x.username, avatar: x.avatar, account: x.custom_id || x.account || '' }) });
      window.toast33('名片已发送');
    };
  };
  function contactCardHtml33(p, mine) {
    const isFriend = (() => { try { return typeof friendsData !== 'undefined' && friendsData && Array.isArray(friendsData.friends) && friendsData.friends.some(f => f.friend_id === p.userId); } catch { return false; } })();
    const btn = mine ? '查看资料' : isFriend ? '发消息' : '添加到通讯录';
    return `<div class="contact-card33" data-contact33="${p.userId || 0}">
      <div class="cc33-top">
        <img src="${typeof avatarUrl === 'function' ? avatarUrl(p.avatar, p.username) : ''}" alt="">
        <div style="flex:1; min-width:0;"><div class="cc33-nm">${esc55(p.username || '名片')}</div><div class="cc33-id">${esc55(p.account || (p.userId ? 'ID ' + p.userId : ''))}</div></div>
        <button type="button" class="cc33-add">${btn}</button>
      </div>
      <div class="cc33-ft">个人名片</div></div>`;
  }

  /* ================= renderMsg 33 接管：闪照占位卡 / 名片卡（在 f22 等既有包装之后执行） ================= */
  if (typeof window.renderMsg === 'function' && !window.__render33) {
    const _rm = window.renderMsg;
    window.renderMsg = async function (m) {
      const row = await _rm(m);
      try {
        if (!row || !m) return row;
        if (m.type === 'flash') {
          row.classList.add('bare33');
          const bubble = row.querySelector('.bubble');
          if (bubble) { bubble.innerHTML = flashCardHtml33(m); bindFlashCard33(row, m); }
        } else if (m.type === 'contact') {
          let p = {}; try { p = JSON.parse(m.content || '{}'); } catch {}
          if (p.userId) {
            row.classList.add('bare33');
            const bubble = row.querySelector('.bubble');
            if (bubble) {
              const mine = Number(m.from_id) === Number(window.me && me.id);
              bubble.innerHTML = contactCardHtml33(p, mine);
              const card = bubble.querySelector('.contact-card33');
              const addBtn = bubble.querySelector('.cc33-add');
              if (addBtn) addBtn.onclick = e => {
                e.stopPropagation();
                const isFriend = (() => { try { return typeof friendsData !== 'undefined' && friendsData && Array.isArray(friendsData.friends) && friendsData.friends.some(f => f.friend_id === p.userId); } catch { return false; } })();
                if (mine || isFriend) { if (isFriend && !mine) openChat('private', p.userId); else window.openProfile33(p.userId); }
                else window.openAddFriend33(p.userId, p.username);
              };
              if (card) card.onclick = () => window.openProfile33(p.userId);
            }
          }
        }
      } catch {}
      return row;
    };
    window.__render33 = true;
  }
})();
