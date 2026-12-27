/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f29 前端：彩票（大乐透式/双色球式/刮刮乐 + 大奖悬浮广播 + 未中奖祝福烟花）
   / 成长 100 级（吉祥物徽章 + 好友对比 + 加速包）/ 速度与存储（速度包 + 配额用量） */
(function () {
  const $ = id => document.getElementById(id);
  const A = async (p, o) => { try { return await api(p, o); } catch (e) { toast(e.message || '操作失败'); return null; } };
  const yuan = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const fmtBytes = b => {
    b = Number(b || 0);
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
    return b + ' B';
  };
  const style = document.createElement('style');
  style.textContent = `
  /* (21) 体彩风重设计：去粉底与高饱和红圈——中性灰底 + 液态玻璃卡 + 主色 #0071e3，
     号码球未选浅灰细边、选中主色填充（前/后区靠未选态深浅与描边区分），金额等宽数字，鎏金仅大奖点缀 */
  .lz-layer{position:fixed; inset:0; background:#f4f5f7; z-index:280; overflow-y:auto; color:var(--text,#111); font-variant-numeric:tabular-nums;}
  html[data-theme="dark"] .lz-layer{background:#101318;}
  .lz-layer.hidden{display:none;}
  .lz-head{position:sticky; top:0; z-index:5; background:color-mix(in srgb, var(--panel,#fff) 82%, transparent); -webkit-backdrop-filter:blur(var(--glass-blur,18px)) saturate(1.5); backdrop-filter:blur(var(--glass-blur,18px)) saturate(1.5); color:var(--text,#111); padding:calc(10px + env(safe-area-inset-top)) 14px 10px; border-bottom:1px solid var(--border,#e8e8ec); box-shadow:0 1px 8px rgba(20,30,60,.05);}
  .lz-head .lz-title{font-size:18px; font-weight:800; display:flex; align-items:center; gap:8px;}
  .lz-head .lz-title .lz-sub{font-size:12px; font-weight:500; color:var(--accent,#0071e3); background:var(--accent-soft,#e9f2fd); border:1px solid color-mix(in srgb, var(--accent,#0071e3) 25%, transparent); padding:2px 9px; border-radius:99px;}
  .lz-head .lz-back{background:var(--panel2,#eef0f4); border:1px solid var(--border,#e8e8ec); color:var(--text,#111); border-radius:50%; width:32px; height:32px; font-size:17px; cursor:pointer; flex:none;}
  .lz-x{margin-left:auto; width:40px; height:40px; border-radius:50%; border:none; background:var(--panel2,#eef0f4); color:var(--muted,#888); font-size:16px; cursor:pointer; flex:none;}
  .lz-x:active{background:var(--border,#e8e8ec);}
  .lz-pool{font-size:13px; color:var(--muted,#666); margin-top:6px; display:flex; flex-wrap:wrap; gap:4px 14px; align-items:center;}
  .lz-pool svg{color:var(--gold,#d4af37); vertical-align:-3px;}
  .lz-pool b{font-size:19px; color:var(--text,#111); letter-spacing:.2px;}
  .lz-pool .lz-cd{color:var(--accent,#0071e3); background:var(--accent-soft,#e9f2fd); border-radius:99px; padding:1px 10px; font-weight:700; font-size:12.5px;}
  .lz-body{padding:12px 14px calc(26px + env(safe-area-inset-bottom)); max-width:680px; margin:0 auto;}
  .lz-card{background:color-mix(in srgb, var(--panel,#fff) 88%, transparent); -webkit-backdrop-filter:blur(var(--glass-blur,18px)) saturate(1.4); backdrop-filter:blur(var(--glass-blur,18px)) saturate(1.4); border:1px solid var(--border,#eee); border-radius:16px; padding:13px 14px; margin-bottom:12px; box-shadow:var(--sh-1,0 1px 3px rgba(16,24,40,.06));}
  .lz-tabs{display:flex; gap:8px; margin-bottom:12px; background:color-mix(in srgb, var(--panel,#fff) 88%, transparent); border:1px solid var(--border,#eee); border-radius:14px; padding:5px;}
  .lz-tabs button{flex:1; padding:9px 4px; border-radius:10px; border:none; background:transparent; font-size:15px; font-weight:700; cursor:pointer; color:var(--muted,#666); transition:background .18s,color .18s;}
  .lz-tabs button.on{background:var(--accent,#0071e3); color:#fff; box-shadow:0 3px 9px rgba(0,113,227,.28);}
  .lz-balls{display:flex; flex-wrap:wrap; gap:7px; margin:7px 0 3px;}
  .lz-ball{width:34px; height:34px; border-radius:50%; border:1.5px solid var(--border2,#d9dce4); background:var(--panel,#fff); color:var(--text2,#4b5162); font-weight:700; font-size:14px; cursor:pointer; padding:0; transition:background .15s,color .15s,border-color .15s,transform .15s var(--spring,cubic-bezier(.34,1.4,.64,1));}
  .lz-ball:active{transform:scale(.94);}
  .lz-ball.blue{border-color:#b7c9dd; border-style:dashed; background:#eef2f6; color:#46607a;}
  .lz-ball.sel{background:var(--accent,#0071e3); color:#fff; border-color:var(--accent,#0071e3); border-style:solid; box-shadow:0 3px 9px rgba(0,113,227,.3);}
  .lz-ball.blue.sel{background:var(--accent,#0071e3); border-color:var(--accent,#0071e3); box-shadow:0 3px 9px rgba(0,113,227,.3);}
  .lz-ball.win{background:var(--accent,#0071e3); color:#fff; border-color:var(--accent,#0071e3);}
  .lz-ball.win.blue{background:#54708f; border-color:#54708f; border-style:solid;}
  .lz-ball.mini{width:25px; height:25px; font-size:12px; cursor:default;}
  .lz-sec-t{font-size:13px; color:var(--muted,#888); margin-top:8px;}
  .lz-ticket{border:1px solid var(--border,#eee); border-radius:16px; padding:10px 12px; margin-bottom:9px; background:color-mix(in srgb, var(--panel,#fff) 88%, transparent); box-shadow:var(--sh-1,0 1px 3px rgba(16,24,40,.06));}
  .lz-ticket.pend{border-color:color-mix(in srgb, var(--accent,#0071e3) 45%, transparent);}
  .lz-ticket .lz-t-head{display:flex; justify-content:space-between; font-size:12.5px; color:var(--muted,#888); margin-bottom:6px;}
  .lz-chip{font-size:11px; padding:1.5px 8px; border-radius:99px; background:#eef0f4; color:#5b6472;}
  .lz-chip.won{background:#e7f6ec; color:#177245; font-weight:700;}
  .lz-chip.lost{background:#eef0f4; color:#8b91a1;}
  .lz-chip.claimed{background:#e9f2fd; color:#0071e3;}
  .lz-chip.cd{background:#e9f2fd; color:#0071e3; font-weight:700; font-variant-numeric:tabular-nums;}
  .lz-winnums{display:flex; align-items:center; gap:5px; flex-wrap:wrap; margin-top:7px; padding-top:7px; border-top:1px dashed var(--border,#e8e8ec);}
  .lz-winnums .lz-wn-t{font-size:12px; color:var(--muted,#888); margin-right:2px;}
  .lz-ball.hit{outline:2px solid var(--gold,#d4af37); outline-offset:1px;}
  @keyframes lzBallPop{0%{transform:scale(.3); opacity:0;}60%{transform:scale(1.18);}100%{transform:scale(1); opacity:1;}}
  @keyframes lzRevealGlow{0%{box-shadow:0 0 0 0 rgba(212,175,55,.5);}100%{box-shadow:0 0 0 14px rgba(212,175,55,0);}}
  .lz-ticket.reveal{animation:lzRevealGlow .8s ease-out 2;}
  .lz-ticket.reveal .lz-ball.mini{animation:lzBallPop .45s cubic-bezier(.2,1.4,.4,1) both;}
  .lz-ticket.reveal .lz-ball.mini:nth-child(2){animation-delay:.05s} .lz-ticket.reveal .lz-ball.mini:nth-child(3){animation-delay:.1s}
  .lz-ticket.reveal .lz-ball.mini:nth-child(4){animation-delay:.15s} .lz-ticket.reveal .lz-ball.mini:nth-child(5){animation-delay:.2s}
  .lz-ticket.reveal .lz-ball.mini:nth-child(6){animation-delay:.25s} .lz-ticket.reveal .lz-ball.mini:nth-child(7){animation-delay:.3s}
  .lz-ticket.reveal .lz-ball.mini:nth-child(8){animation-delay:.35s}
  .lz-bigwin{position:fixed; top:calc(10px + env(safe-area-inset-top)); left:50%; transform:translate(-50%,-130%); z-index:600; background:linear-gradient(135deg,#0a2a52,#0071e3); color:#fff; border:1px solid rgba(212,175,55,.65); border-radius:16px; padding:11px 18px 11px 12px; display:flex; align-items:center; gap:11px; box-shadow:0 12px 34px rgba(10,42,82,.4); transition:transform .55s cubic-bezier(.2,1.4,.4,1); max-width:92vw;}
  .lz-bigwin.show{transform:translate(-50%,0);}
  .lz-bigwin img{width:42px; height:42px; border-radius:50%; border:2px solid var(--gold,#d4af37); object-fit:cover;}
  .lz-bigwin .bw-t{font-size:14.5px; font-weight:800;}
  .lz-bigwin .bw-s{font-size:12px; opacity:.92;}
  .lz-scratch-wrap{position:relative; width:290px; height:150px; margin:10px auto; border-radius:14px; overflow:hidden; background:linear-gradient(135deg,#eef2f6,#dbe4ee);}
  .lz-scratch-result{position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; font-weight:800; font-size:19px; color:#33506e; text-align:center; padding:8px;}
  .lz-scratch-wrap canvas{position:absolute; inset:0; touch-action:none;}
  /* 购票点不动根因修复：全局弹窗/提示层 z-index（modal-mask 80 / pin-mask 90 / ui-mask 96 / toast 99）
     全部低于彩票层 280，购票成功后的刮刮乐弹窗、领奖弹窗、成功 toast 都被压在彩票页下面看不见。
     彩票页打开期间把这些层抬到彩票层之上（与 style.css 里 body.kq-open 同款做法）。 */
  body.lz-open .modal-mask, body.lz-open .ui-mask, body.lz-open .pin-mask{z-index:560 !important;}
  body.lz-open .toast{z-index:570 !important;}
  /* 奖池卡分行 */
  .lz-pool{display:block; font-size:13px; color:var(--muted,#666); margin-top:7px;}
  .lz-pool .lz-pool-row{display:flex; align-items:center; gap:7px; flex-wrap:wrap; padding:2.5px 0;}
  .lz-pool .lz-pool-row + .lz-pool-row{border-top:1px dashed color-mix(in srgb, var(--border,#e8e8ec) 80%, transparent);}
  /* 号码球玻璃渐变 + 柔和光晕（去纯蓝实心） */
  .lz-ball.sel{background:linear-gradient(145deg,#5ea9ff,#0071e3); border-color:rgba(0,113,227,.55); box-shadow:0 4px 14px rgba(0,113,227,.35), inset 0 1px 2px rgba(255,255,255,.45);}
  .lz-ball.blue.sel{background:linear-gradient(145deg,#7db4e8,#3d6f9e); border-color:rgba(61,111,158,.55); box-shadow:0 4px 14px rgba(61,111,158,.32), inset 0 1px 2px rgba(255,255,255,.45);}
  .lz-ball.win{background:linear-gradient(145deg,#6db1ff,#2b7de0); border-color:rgba(43,125,224,.5); box-shadow:0 3px 10px rgba(43,125,224,.3), inset 0 1px 2px rgba(255,255,255,.5);}
  .lz-ball.win.blue{background:linear-gradient(145deg,#8fb6dd,#54708f); border-color:rgba(84,112,143,.5); box-shadow:0 3px 10px rgba(84,112,143,.3), inset 0 1px 2px rgba(255,255,255,.5);}
  /* Tab 磨砂 */
  .lz-tabs{-webkit-backdrop-filter:blur(16px) saturate(1.5); backdrop-filter:blur(16px) saturate(1.5); background:color-mix(in srgb, var(--panel,#fff) 72%, transparent); box-shadow:0 2px 10px rgba(20,30,60,.05);}
  /* 刮刮乐涂层提示 */
  .lz-scratch-hint{text-align:center; font-size:12.5px; color:var(--muted,#888); margin-top:6px;}
  /* 开奖结果弹窗：深色磨砂遮罩 + 圆角 24 玻璃卡 */
  .lz-draw-mask{position:fixed; inset:0; z-index:590; background:rgba(7,11,20,.55); -webkit-backdrop-filter:blur(10px) saturate(1.3); backdrop-filter:blur(10px) saturate(1.3); display:flex; align-items:center; justify-content:center; padding:20px; animation:lzMaskIn .25s ease both;}
  @keyframes lzMaskIn{from{opacity:0;} to{opacity:1;}}
  .lz-draw-card{width:min(400px,94vw); border-radius:24px; padding:22px 20px 16px; background:linear-gradient(160deg, rgba(28,38,58,.92), rgba(14,20,34,.94)); border:1px solid rgba(147,197,253,.28); box-shadow:0 24px 60px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.14); color:#eef4fc; text-align:center; animation:lzCardIn .38s cubic-bezier(.2,1.25,.4,1) both; position:relative;}
  @keyframes lzCardIn{from{opacity:0; transform:translateY(16px) scale(.96);} to{opacity:1; transform:none;}}
  .lz-draw-card.lost{background:linear-gradient(160deg, rgba(52,58,70,.94), rgba(30,34,44,.95)); border-color:rgba(203,213,225,.25);}
  .lz-draw-cap{display:inline-flex; align-items:center; gap:6px; font-size:12.5px; font-weight:700; letter-spacing:1.5px; color:#bcd8fb; background:rgba(96,165,250,.16); border:1px solid rgba(147,197,253,.35); border-radius:99px; padding:4px 13px;}
  .lz-draw-cap svg{color:#f5c86e;}
  .lz-draw-game{margin-top:11px; font-size:16.5px; font-weight:800;}
  .lz-draw-balls{display:flex; justify-content:center; gap:6px; flex-wrap:wrap; margin:15px 0 4px;}
  .lz-dball{width:37px; height:37px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:15px; color:#fff; background:linear-gradient(145deg, rgba(125,211,252,.85), rgba(37,99,235,.85)); border:1px solid rgba(191,219,254,.65); box-shadow:0 5px 16px rgba(56,150,255,.35), inset 0 1.5px 3px rgba(255,255,255,.55); opacity:0; animation:lzBallPop .5s cubic-bezier(.2,1.4,.4,1) forwards;}
  .lz-dball.blue{background:linear-gradient(145deg, rgba(165,200,235,.85), rgba(84,112,143,.88)); box-shadow:0 5px 16px rgba(100,140,180,.3), inset 0 1.5px 3px rgba(255,255,255,.5);}
  .lz-dball.mine-hit{outline:2px solid rgba(245,200,110,.9); outline-offset:1.5px;}
  .lz-draw-mine{font-size:12.5px; color:#a9bcd4; margin-top:7px;}
  .lz-draw-result{margin-top:13px; font-size:15px; font-weight:700;}
  .lz-draw-amt{font-size:33px; font-weight:900; letter-spacing:.3px; color:#ffd97a; margin-top:2px; font-variant-numeric:tabular-nums;}
  .lz-draw-ring{position:absolute; inset:-1px; border-radius:24px; pointer-events:none; box-shadow:0 0 0 1.5px rgba(245,200,110,.55), 0 0 34px rgba(245,200,110,.28); animation:lzRingPulse 1.6s ease-in-out infinite;}
  @keyframes lzRingPulse{0%,100%{opacity:.65;} 50%{opacity:1;}}
  .lz-draw-rows{margin:14px 0 4px; text-align:left; font-size:14px; line-height:2.05; background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.1); border-radius:14px; padding:9px 14px;}
  .lz-draw-rows .r{display:flex; justify-content:space-between;}
  .lz-draw-rows .r span{color:#a9bcd4;}
  .lz-draw-btns{display:flex; gap:9px; margin-top:15px;}
  .lz-draw-btns button{flex:1; padding:11px; border-radius:13px; font-size:15px; font-weight:700; cursor:pointer; border:1px solid rgba(255,255,255,.22); background:rgba(255,255,255,.09); color:#eef4fc;}
  .lz-draw-btns button.pri{background:linear-gradient(145deg,#5ea9ff,#0071e3); border-color:rgba(147,197,253,.5); color:#fff;}
  .lz-draw-fine{margin-top:11px; font-size:11px; line-height:1.6; color:#8298b3;}
  /* (27) 开奖弹窗迁底部半屏抽屉：浅色卡面（号码揭晓/金额滚动动画保持不变） */
  .lz-draw-card.in-sheet{width:100%; background:linear-gradient(160deg,#ffffff,#eef3fa); border-color:rgba(0,113,227,.22); box-shadow:none; color:#16233c; animation:none;}
  .lz-draw-card.in-sheet.lost{background:linear-gradient(160deg,#ffffff,#f1f3f6); border-color:rgba(100,116,139,.22);}
  .lz-draw-card.in-sheet .lz-draw-mine{color:#5a6c85;}
  .lz-draw-card.in-sheet .lz-draw-rows{background:rgba(0,113,227,.05); border-color:rgba(0,113,227,.12);}
  .lz-draw-card.in-sheet .lz-draw-rows .r span{color:#5a6c85;}
  .lz-draw-card.in-sheet .lz-draw-btns button{background:#fff; color:#16233c; border-color:rgba(0,0,0,.13);}
  .lz-draw-card.in-sheet .lz-draw-btns button.pri{background:linear-gradient(145deg,#5ea9ff,#0071e3); color:#fff; border-color:rgba(147,197,253,.5);}
  .lz-draw-card.in-sheet .lz-draw-amt{color:#b8860b;}
  .lz-draw-card.in-sheet .lz-draw-fine{color:#8494ab;}
  .lz-draw-card.in-sheet .lz-draw-result{color:#33415c!important;}
  .lz-draw-card.in-sheet .lz-draw-cap{color:#005bb5; background:rgba(0,113,227,.08); border-color:rgba(0,113,227,.25);}
  /* (v1.16) 石墨黑主题：彩票页强调色统一 #2F3440 深灰线条风（覆盖旧蓝），
     图标走 ic20 线条图标、不用廉价 emoji；深色模式用浅灰保证对比度 */
  .lz-layer{--accent:#2F3440; --accent-soft:#eceef2;}
  html[data-theme="dark"] .lz-layer{--accent:#d4d8e0; --accent-soft:#262a33;}
  .lz-tabs{scroll-snap-type:x proximity;}
  .lz-tabs button.on{background:#2F3440; color:#fff; box-shadow:none;}
  html[data-theme="dark"] .lz-tabs button.on{background:#e8eaef; color:#171a20;}
  .lz-ball.sel{background:#2F3440; border-color:#2F3440; box-shadow:none; color:#fff;}
  .lz-ball.blue.sel{background:#5b6472; border-color:#5b6472; box-shadow:none; color:#fff;}
  .lz-ball.win{background:#2F3440; border-color:#2F3440; box-shadow:none; color:#fff;}
  .lz-ball.win.blue{background:#7a828f; border-color:#7a828f; box-shadow:none; color:#fff;}
  .lz-layer .primary{background:#2F3440; border-color:#2F3440; color:#fff;}
  html[data-theme="dark"] .lz-layer .primary{background:#e8eaef; border-color:#e8eaef; color:#171a20;}
  .lz-chip.cd,.lz-chip.claimed{background:#eceef2; color:#2F3440;}
  html[data-theme="dark"] .lz-chip.cd,html[data-theme="dark"] .lz-chip.claimed{background:#262a33; color:#d4d8e0;}
  .lz-filter{display:flex; gap:6px; overflow-x:auto; padding:2px 0 9px; scrollbar-width:none; -webkit-overflow-scrolling:touch;}
  .lz-filter::-webkit-scrollbar{display:none;}
  .lz-filter button{flex:none; padding:6px 14px; border-radius:99px; border:1px solid var(--border,#e2e4ea); background:transparent; color:var(--muted,#666); font-size:13px; font-weight:600; cursor:pointer;}
  .lz-filter button.on{background:#2F3440; border-color:#2F3440; color:#fff;}
  html[data-theme="dark"] .lz-filter button.on{background:#e8eaef; border-color:#e8eaef; color:#171a20;}
  .lz-empty{text-align:center; padding:26px 12px; color:var(--muted,#8b91a1); font-size:13.5px; line-height:1.9;}
  .lz-empty svg{color:#9aa1ad;}
  .lvl-badge29{display:inline-flex; align-items:center; gap:3px; background:linear-gradient(90deg,#f59e0b,#f43f5e); color:#fff; font-size:11.5px; font-weight:700; border-radius:99px; padding:1.5px 9px; margin-left:8px; vertical-align:2px;}
  .lvl-strip{display:flex; align-items:center; gap:9px; background:linear-gradient(90deg,#fff7ed,#fdf2f8); border:1px solid #fde68a; border-radius:12px; padding:8px 12px; margin:10px 0; font-size:13.5px;}
  .spd-grid{display:grid; grid-template-columns:1fr 1fr; gap:9px;}
  .spd-pack{border:1.5px solid var(--border,#e5e5e5); border-radius:13px; padding:11px; text-align:center;}
  .spd-bar{height:10px; background:var(--border,#eee); border-radius:99px; overflow:hidden; margin:6px 0;}
  .spd-bar i{display:block; height:100%; background:linear-gradient(90deg,#0F8FE0,#38bdf8); border-radius:99px;}
  `;
  document.head.appendChild(style);

  const GAME_NAMES = { daletou: '大乐透', shuangseqiu: '双色球', guaguale: '刮刮乐' };
  const TIER_NAMES = { 1: '一等奖', 2: '二等奖', 3: '三等奖', 4: '四等奖', 5: '五等奖' };
  const LZ = { state: null, game: 'daletou', picks: { front: new Set(), back: new Set(), red: new Set(), blue: new Set() }, count: 1, cdTimer: null, nowOffset: 0, pendingIds: new Set(), revealIds: new Set(),
    /* (v1.16) filter 我的彩票筛选 / seq 请求序号 / busy 防多点 / stateAt 数据新鲜度 / showDraws 历史展开 */
    filter: 'all', seq: 0, busy: false, stateAt: 0, showDraws: false, ticketSize: 10 };

  /* ================= 大奖全站悬浮广播（只含昵称/头像，无 ID） ================= */
  const bwQueue = [];
  let bwShowing = false;
  function showBigwin29(bw) { bwQueue.push(bw); pumpBw(); }
  window.showBigwin29 = showBigwin29;
  function pumpBw() {
    if (bwShowing || !bwQueue.length) return;
    const bw = bwQueue.shift();
    bwShowing = true;
    const el = document.createElement('div');
    el.className = 'lz-bigwin';
    el.innerHTML = `<img src="${avatarUrl(bw.avatar, bw.nickname)}" alt="">
      <div><div class="bw-t">恭喜 ${esc(bw.nickname)} 喜中${TIER_NAMES[bw.tier] || ''}！</div>
      <div class="bw-s">${GAME_NAMES[bw.type] || '彩票'} · 奖金 ${yuan(bw.prize_cents)}</div></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    /* (v1.16) 大奖广播只用线条图标+卡片，不再叠 emoji 特效 */
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.remove(); bwShowing = false; pumpBw(); }, 600); }, 5200);
  }
  let lzSockBound = null;
  setInterval(() => {
    try {
      if (typeof socket === 'undefined' || !socket || lzSockBound === socket) return;
      lzSockBound = socket;
      socket.on('lottery:bigwin', bw => showBigwin29(bw));
    } catch {}
  }, 2500);

  /* ================= 彩票页 ================= */
  function ensureLayer() {
    if ($('lotteryLayer29')) return;
    const d = document.createElement('div');
    d.id = 'lotteryLayer29';
    d.className = 'lz-layer hidden';
    d.innerHTML = `
      <div class="lz-head">
        <div class="lz-title"><button class="lz-back" onclick="closeLottery29()">‹</button>${ic20('ticket', 17)} 小聊彩票 <span class="lz-sub">1 分钟后开奖</span><button class="lz-x" title="关闭" onclick="closeLottery29()">✕</button></div>
        <div class="lz-pool" id="lzPool">奖池加载中…</div>
      </div>
      <div class="lz-body" id="lzBody"></div>`;
    document.body.appendChild(d);
  }
  window.closeLottery29 = () => {
    LZ.seq++; // (v1.16) 退出即作废在途请求，迟到响应不再渲染/弹窗
    const l = $('lotteryLayer29'); if (l) l.classList.add('hidden');
    document.body.classList.remove('lz-open');
    /* (v1.16.2) 彩票内滚动会触发底栏沉浸隐藏（tabs-scroll-hide17），
       关闭彩票不走 switchNav/closeModal，隐藏态残留 → 回发现页底栏
       沉到屏外最长 8 秒看门狗才恢复。关闭时主动复位底栏。 */
    document.body.classList.remove('tabs-scroll-hide17');
    if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
    if (LZ.cdTimer) { clearInterval(LZ.cdTimer); LZ.cdTimer = null; }
  };
  window.openLottery29 = async () => {
    ensureLayer();
    $('lotteryLayer29').classList.remove('hidden');
    document.body.classList.add('lz-open'); // 抬升 modal/toast 层级（购票点不动根因修复，见样式注释）
    await loadLzState();
    checkUnseenDraws29(); // 离线期间已开奖的结果：进页补弹
  };
  window.lzRetry116 = () => loadLzState();
  const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  async function loadLzState(opts) {
    /* (v1.16) 首页只拉最近 10 张票（旧版 30）；历史开奖默认只显最新一期、
       点「查看历史」展开已拉到的其余期。序号防快速进出/连点刷新串话；
       弱网失败时保留已渲染的缓存页并提示，不白屏。 */
    const my = ++LZ.seq;
    const size = (opts && opts.size) || LZ.ticketSize;
    const s = await A('/api/f29/state?size=' + size);
    if (my !== LZ.seq) return;
    if (!s) {
      if (LZ.state && $('lzBody') && $('lzBody').innerHTML) toast('网络异常，显示上次数据，下拉重试或稍后再进');
      else if ($('lzBody')) $('lzBody').innerHTML = '<div class="lz-card lz-empty">' + ic20('ticket', 26) + '<br>彩票加载失败（网络异常）<br><button class="primary small" onclick="lzRetry116()">重试</button></div>';
      return;
    }
    LZ.stateAt = Date.now();
    // 揭晓动画：上次还是待开奖、这次已出结果的票，渲染时加 reveal 动效
    const prevPending = LZ.pendingIds || new Set();
    LZ.revealIds = new Set((s.my_tickets.list || []).filter(t => prevPending.has(t.id) && t.status !== 'pending').map(t => t.id));
    LZ.pendingIds = new Set((s.my_tickets.list || []).filter(t => t.status === 'pending').map(t => t.id));
    LZ.state = s;
    LZ.nowOffset = (s.server_now || Date.now()) - Date.now();
    const poolEl = $('lzPool'); if (!poolEl) return;
    const pend = (s.my_tickets.list || []).filter(t => t.status === 'pending' && t.draw_at);
    const soon = pend.length ? Math.min(...pend.map(t => t.draw_at)) : 0;
    poolEl.innerHTML = `<div class="lz-pool-row">${ic20('award', 15)}<span>奖池</span><b>${yuan(s.pool_cents)}</b></div>
      <div class="lz-pool-row"><span>最高奖封顶 ${yuan(s.config.max_prize_cents)}</span><span>·</span><span>今日已购 ${s.today_bought}/${s.config.daily_limit || '∞'} 张</span></div>
      ${soon ? `<div class="lz-pool-row"><span class="lz-cd">最近一票 <span id="lzHeadCd">${mmss(soon - (Date.now() + LZ.nowOffset))}</span> 后开奖</span></div>` : ''}`;
    // 在页时到点开奖：本轮由待开奖变已开奖的票 → 弹开奖结果弹窗（逐张，看过即标记已看）
    (s.my_tickets.list || []).filter(t => prevPending.has(t.id) && t.status !== 'pending').forEach(t => queueDrawPopup29(t));
    renderLzBody();
    startCdTicker();
  }
  function startCdTicker() {
    if (LZ.cdTimer) clearInterval(LZ.cdTimer);
    /* (v1.16) 倒计时本地走字 1 秒一跳（旧版 500ms 全页 querySelectorAll）；
       元素列表渲染时缓存、页面隐藏直接跳过（仅前台更新），到点只刷新一次 */
    const cdEls = Array.from(document.querySelectorAll('[data-lz-cd]'));
    LZ.cdTimer = setInterval(() => {
      const layer = $('lotteryLayer29');
      if (!layer || layer.classList.contains('hidden')) { clearInterval(LZ.cdTimer); LZ.cdTimer = null; return; }
      if (document.hidden) return;
      const nowS = Date.now() + (LZ.nowOffset || 0);
      let anyDue = false;
      cdEls.forEach(el => {
        if (!el.isConnected) return;
        const left = Number(el.dataset.lzCd) - nowS;
        const txt = mmss(left);
        if (el.textContent !== txt) el.textContent = txt;
        if (left <= 0) anyDue = true;
      });
      const head = $('lzHeadCd');
      if (head) {
        const pend = (LZ.state.my_tickets.list || []).filter(t => t.status === 'pending' && t.draw_at);
        if (pend.length) head.textContent = mmss(Math.min(...pend.map(t => t.draw_at)) - nowS);
      }
      if (anyDue) { clearInterval(LZ.cdTimer); LZ.cdTimer = null; loadLzState(); } // 到点自动刷新出结果（服务端同时结算）
    }, 1000);
  }
  function ballRow(kind, max, picked, blue) {
    let h = `<div class="lz-balls">`;
    for (let n = 1; n <= max; n++) h += `<button class="lz-ball ${blue ? 'blue' : ''} ${picked.has(n) ? 'sel' : ''}" data-lz-kind="${esc(kind)}" data-lz-n="${n}" data-xcarg1="${esc(kind)}" onclick="lzPick29(this.dataset.xcarg1,${n})">${n}</button>`;
    return h + '</div>';
  }
  /* (v1.16) 选号局部更新：点球只切本球样式 + 同步购票栏（旧版每点一次
     整页 innerHTML 重建 47 个球+票面+规则，低端机明显掉帧且滚动位置丢失） */
  function syncPickUi116() {
    document.querySelectorAll('[data-lz-kind]').forEach(el => {
      const set = LZ.picks[el.dataset.lzKind];
      if (set) el.classList.toggle('sel', set.has(Number(el.dataset.lzN)));
    });
    syncBuyBar116();
  }
  function syncBuyBar116() {
    const s = LZ.state; if (!s) return;
    const cfg = s.config, g = LZ.game;
    const need = cfg.price_cents * (g === 'guaguale' ? 1 : LZ.count);
    const bal = (s.margin && s.margin.balance_cents) || 0;
    const short = Math.max(0, need - bal);
    const needEl = $('lzNeed116'); if (needEl) needEl.textContent = yuan(need);
    const cntEl = $('lzCount116'); if (cntEl) cntEl.textContent = LZ.count + ' 注';
    const btn = $('lzBuyBtn116');
    if (btn) btn.textContent = short > 0 ? '保证金不足 · 先充值' : (g === 'guaguale' ? '保证金秒购刮刮乐' : '保证金秒购');
    const hint = $('lzPickedHint116');
    if (hint) {
      const enough = g === 'daletou' ? (LZ.picks.front.size === 5 && LZ.picks.back.size === 2)
        : g === 'shuangseqiu' ? (LZ.picks.red.size === 6 && LZ.picks.blue.size === 1) : true;
      const picked = g === 'daletou' ? `已选前区 ${LZ.picks.front.size}/5 · 后区 ${LZ.picks.back.size}/2`
        : g === 'shuangseqiu' ? `已选红球 ${LZ.picks.red.size}/6 · 蓝球 ${LZ.picks.blue.size}/1` : '';
      hint.textContent = enough ? picked + '，选号已满，可直接购票' : picked + '；未选满时购票会自动机选补齐';
    }
  }
  window.lzPick29 = (kind, n) => {
    const limits = { front: 5, back: 2, red: 6, blue: 1 };
    const set = LZ.picks[kind];
    if (set.has(n)) set.delete(n);
    else { if (set.size >= limits[kind]) { toast(`最多选 ${limits[kind]} 个`); return; } set.add(n); }
    const el = document.querySelector(`[data-lz-kind="${kind}"][data-lz-n="${n}"]`);
    if (el) el.classList.toggle('sel', set.has(n));
    syncBuyBar116();
  };
  window.lzAuto29 = () => {
    const sample = (max, k) => { const p = new Set(); while (p.size < k) p.add(1 + Math.floor(Math.random() * max)); return p; };
    if (LZ.game === 'daletou') { LZ.picks.front = sample(35, 5); LZ.picks.back = sample(12, 2); }
    if (LZ.game === 'shuangseqiu') { LZ.picks.red = sample(33, 6); LZ.picks.blue = sample(16, 1); }
    if (document.querySelector('[data-lz-kind]')) syncPickUi116(); else renderLzBody();
  };
  window.lzClear29 = () => { Object.values(LZ.picks).forEach(s => s.clear()); syncPickUi116(); };
  window.lzGame29 = g => { if (LZ.game === g) return; LZ.game = g; renderLzBody(); };
  window.lzCount29 = d => { LZ.count = Math.min(10, Math.max(1, LZ.count + d)); syncBuyBar116(); };

  /* (v1.16) 单张票面渲染（筛选/列表共用） */
  function ticketHtml116(t) {
    const n = t.numbers || {};
    const balls = t.type === 'daletou'
      ? (n.front || []).map(x => `<span class="lz-ball mini">${x}</span>`).join('') + (n.back || []).map(x => `<span class="lz-ball mini blue">${x}</span>`).join('')
      : t.type === 'shuangseqiu'
        ? (n.red || []).map(x => `<span class="lz-ball mini">${x}</span>`).join('') + (n.blue || []).map(x => `<span class="lz-ball mini blue">${x}</span>`).join('')
        : '<span class="b-meta">即开型</span>';
    const chip = t.status === 'pending' ? `<span class="lz-chip cd">待开奖 · <span data-lz-cd="${t.draw_at || 0}">${mmss((t.draw_at || 0) - (Date.now() + (LZ.nowOffset || 0)))}</span></span>`
      : t.status === 'won' ? `<span class="lz-chip won">${TIER_NAMES[t.tier] || '中奖'} ${yuan(t.prize_cents)}${t.capped ? '（普通用户按三等奖发放）' : ''}${t.reduced ? '（奖池折算）' : ''}</span>`
      : t.status === 'claimed' ? `<span class="lz-chip claimed">已领 ${TIER_NAMES[t.tier] || ''} · 实发 ${yuan(t.prize_cents - (t.tax_cents || 0))}</span>`
      : '<span class="lz-chip lost">未中奖</span>';
    const act = t.status === 'won' ? `<button class="primary small" onclick="lzClaim29(${t.id})">领奖</button>`
      : t.status === 'lost' ? `<button class="ghost small" onclick="lzBless29()">领祝福</button>` : '';
    let winRow = '';
    if (t.win_numbers && t.type !== 'guaguale') {
      const w = t.win_numbers;
      const hit = (arr, mine) => (arr || []).map(x => `<span class="lz-ball mini win ${(mine || []).includes(x) ? 'hit' : ''}">${x}</span>`).join('');
      const hitB = (arr, mine) => (arr || []).map(x => `<span class="lz-ball mini win blue ${(mine || []).includes(x) ? 'hit' : ''}">${x}</span>`).join('');
      winRow = `<div class="lz-winnums"><span class="lz-wn-t">开奖号码</span>${t.type === 'daletou' ? hit(w.front, n.front) + hitB(w.back, n.back) : hit(w.red, n.red) + hitB(w.blue, n.blue)}</div>`;
    }
    const when = t.type === 'guaguale' ? new Date(t.created_at).toLocaleString() : `${esc(t.period)} 期 · ${new Date(t.created_at).toLocaleString()}`;
    return `<div class="lz-ticket ${t.status === 'pending' ? 'pend' : ''} ${LZ.revealIds && LZ.revealIds.has(t.id) ? 'reveal' : ''}"><div class="lz-t-head"><span>${GAME_NAMES[t.type]} · ${when}</span>${chip}</div>
      <div style="display:flex; align-items:center; gap:8px;"><div class="lz-balls" style="margin:0; flex:1;">${balls}</div>${act}</div>${winRow}</div>`;
  }
  function renderLzBody() {
    const s = LZ.state; if (!s) return;
    const cfg = s.config, g = LZ.game;
    const prizeRows = t => [1, 2, 3, 4, 5].map(i => `<tr><td>${TIER_NAMES[i]}</td><td style="text-align:right;">${yuan(cfg.games[t].prizes[i])}</td></tr>`).join('');
    let picker = '';
    if (g === 'daletou') {
      picker = `<div class="lz-sec-t">前区（选 5 个 · 1–35）</div>${ballRow('front', 35, LZ.picks.front, false)}
        <div class="lz-sec-t">后区（选 2 个 · 1–12）</div>${ballRow('back', 12, LZ.picks.back, true)}`;
    } else if (g === 'shuangseqiu') {
      picker = `<div class="lz-sec-t">红球（选 6 个 · 1–33）</div>${ballRow('red', 33, LZ.picks.red, false)}
        <div class="lz-sec-t">蓝球（选 1 个 · 1–16）</div>${ballRow('blue', 16, LZ.picks.blue, true)}`;
    } else {
      picker = `<p class="b-meta" style="margin:8px 0;">刮刮乐：即买即开，刮开涂层看结果。中奖概率公示：${s.scratch_probs.map(p => `${TIER_NAMES[p.tier]} ${p.pct}%`).join(' · ')}，其余未中奖。</p>`;
    }
    const pickedEnough = g === 'daletou' ? (LZ.picks.front.size === 5 && LZ.picks.back.size === 2)
      : g === 'shuangseqiu' ? (LZ.picks.red.size === 6 && LZ.picks.blue.size === 1) : true;
    const draws = (s.recent_draws || []).slice(0, LZ.showDraws ? 6 : 1).map(d => {
      const n = d.numbers || {};
      const balls = d.type === 'daletou'
        ? (n.front || []).map(x => `<span class="lz-ball mini win">${x}</span>`).join('') + (n.back || []).map(x => `<span class="lz-ball mini win blue">${x}</span>`).join('')
        : (n.red || []).map(x => `<span class="lz-ball mini win">${x}</span>`).join('') + (n.blue || []).map(x => `<span class="lz-ball mini win blue">${x}</span>`).join('');
      return `<div class="lz-ticket"><div class="lz-t-head"><span>${GAME_NAMES[d.type]} · ${esc(d.period)} 期</span><span>${new Date(d.drawn_at).toLocaleString()}</span></div><div class="lz-balls" style="margin:0;">${balls}</div></div>`;
    }).join('');
    const bwWall = (s.bigwins || []).map(b => `<div style="display:flex; align-items:center; gap:8px; padding:5px 0; border-bottom:1px solid rgba(127,127,127,.12);">
      <img src="${avatarUrl(b.avatar, b.nickname)}" style="width:28px; height:28px; border-radius:50%; object-fit:cover;">
      <span style="flex:1; font-size:13.5px;">${esc(b.nickname)} 中${TIER_NAMES[b.tier] || ''}</span><b style="color:#8a6d1f;">${yuan(b.prize_cents)}</b></div>`).join('');
    const mg = s.margin || { balance_cents: 0 };
    const needCents = cfg.price_cents * (g === 'guaguale' ? 1 : LZ.count);
    const mgShort = Math.max(0, needCents - (mg.balance_cents || 0));
    $('lzBody').innerHTML = `
      <div class="lz-card" id="lzMarginCard">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <b>彩票保证金</b><b style="font-size:19px; color:var(--accent,#0071e3);">${yuan(mg.balance_cents)}</b>
          <span class="b-meta">钱包 ${yuan(mg.wallet_balance_cents)}</span>
          <span style="flex:1;"></span>
          <button class="primary small" onclick="lzMarginDeposit29()">从钱包转入保证金</button>
          <button class="ghost small" onclick="lzMarginWithdraw29()">提回钱包</button>
          <button class="ghost small" onclick="lzMarginLedger29()">流水</button>
        </div>
        <p class="b-meta" style="margin-top:6px; line-height:1.7;">独立科目账户，与股票保证金分开、互不挪用。充值时验一次支付密码，之后购票从保证金<b>秒扣、不再输密码</b>；中奖税后净额默认入保证金，可提回钱包。${mgShort > 0 ? `<b style="color:#b91c1c;">本次购票还差 ${yuan(mgShort)}，请先从钱包转入保证金。</b>` : ''}</p>
      </div>
      <div class="lz-tabs">
        ${['daletou', 'shuangseqiu', 'guaguale'].map(x => `<button class="${g === x ? 'on' : ''}" ${cfg.games[x].on ? '' : 'disabled style="opacity:.45;"'} data-xcarg1="${esc(x)}" onclick="lzGame29(this.dataset.xcarg1)">${GAME_NAMES[x]}</button>`).join('')}
      </div>
      <div class="lz-card">
        ${picker}
        ${g !== 'guaguale' ? `<div class="row" style="gap:8px; margin-top:9px;">
          <button class="ghost" onclick="lzAuto29()">机选</button>
          <button class="ghost" onclick="lzClear29()">清空</button>
          <span style="flex:1;"></span>
          <button class="ghost" onclick="lzCount29(-1)">－</button><b id="lzCount116">${LZ.count} 注</b><button class="ghost" onclick="lzCount29(1)">＋</button>
        </div>` : ''}
        <div class="m-row" style="margin-top:11px;">
          <span class="b-meta">票价 ${yuan(cfg.price_cents)}/张 · 合计 <b id="lzNeed116" style="color:var(--accent,#2F3440);">${yuan(needCents)}</b> · 从彩票保证金秒扣（余额 ${yuan(mg.balance_cents)}）</span>
          <span style="flex:1;"></span>
          <button class="primary" id="lzBuyBtn116" onclick="lzBuy29()">${mgShort > 0 ? '保证金不足 · 从钱包转入保证金' : (g === 'guaguale' ? '保证金秒购刮刮乐' : '保证金秒购')}</button>
        </div>
        ${g !== 'guaguale' ? '<p class="b-meta" id="lzPickedHint116"></p>' : ''}
      </div>
      <div class="lz-card">
        <details><summary style="font-weight:700;cursor:pointer;padding:2px 0;">规则与奖金（全站统一 · 公示）</summary>
        <p class="b-meta" style="line-height:2.0;">
          抽彩票时间：<b style="color:var(--accent,#0071e3);">买票后 1 分钟开奖</b>，每张票单独倒计时，服务器到点自动揭晓，票面会实时刷新结果。<br>
          中奖率已整体提升 10%：各奖级中奖概率按真实组合概率 ×1.1 计算（下方公示），对所有人同一套参数，后台不能指定任何人中奖。<br>
          最高奖封顶 <b>${yuan(cfg.max_prize_cents)}</b>：单张票奖金与奖池总额都不超过这个数。<br>
          领奖时按全站统一税率扣 ${cfg.tax_bp / 100}% 个人偶然所得税，税前/税额/税后明示，税后净额默认入彩票保证金（可提回钱包）。<br>
          购票从彩票保证金秒扣、不再输支付密码；保证金充值/提回时验支付密码。彩票保证金与股票保证金是两个独立科目，互不挪用。<br>
          会员优待（明规则）：VIP 中奖奖金 +5%、SVIP +10%（由奖池支付）；普通用户最高中三等奖（一/二等奖按三等奖金额发放）。<br>
          票款的 50% 进入奖池；奖池不足时按余额封顶发放，奖金税后入彩票保证金。
        </p>
        ${g !== 'guaguale' ? `<p class="b-meta" style="line-height:2.0; margin-top:8px;">${GAME_NAMES[g]}中奖概率公示（已含 +10%）：${(cfg.odds[g] || []).map(o => `${TIER_NAMES[o.tier]} ${o.pct < 0.01 ? o.pct.toFixed(5) : o.pct.toFixed(3)}%`).join(' · ')}；任意奖级合计约 ${cfg.win_chance[g].toFixed(2)}%。</p>` : ''}
        <table style="width:100%; font-size:13.5px; border-collapse:collapse;">
          <tr><th style="text-align:left;">${GAME_NAMES[g]}奖金表</th><th style="text-align:right;">奖金</th></tr>${prizeRows(g)}
        </table></details>
      </div>
      ${bwWall ? `<div class="lz-card"><h3 style="margin-bottom:5px;">大奖播报墙</h3>${bwWall}</div>` : ''}
      ${draws ? `<div class="lz-card"><h3 style="margin-bottom:8px;">${LZ.showDraws ? '最近开奖' : '最新开奖'}</h3>${draws}${(s.recent_draws || []).length > 1 ? `<button class="ghost small" style="width:100%;" onclick="lzToggleDraws116()">${LZ.showDraws ? '收起历史' : '查看历史开奖'}</button>` : ''}</div>` : ''}
      <div class="lz-card"><h3 style="margin-bottom:8px;">我的彩票</h3>
        <div class="lz-filter">${[['all', '全部'], ['pending', '待开奖'], ['won', '已中奖'], ['lost', '未中奖'], ['claimed', '已领取']].map(f => `<button class="${LZ.filter === f[0] ? 'on' : ''}" data-xcarg1="${f[0]}" onclick="lzFilter116(this.dataset.xcarg1)">${f[1]}</button>`).join('')}</div>
        <div id="lzTickets116">${ticketsHtml116()}</div>
        ${(s.my_tickets.total || 0) > (s.my_tickets.list || []).length ? `<button class="ghost small" style="width:100%;margin-top:4px;" onclick="lzMoreTickets116()">加载更多（共 ${s.my_tickets.total} 张）</button>` : ''}
      </div>`;
    syncBuyBar116();
  }
  /* (v1.16) 我的彩票筛选：只重渲染票面区，不动选号/保证金卡 */
  function ticketsHtml116() {
    const s = LZ.state; if (!s) return '';
    const list = (s.my_tickets.list || []).filter(t =>
      LZ.filter === 'all' ? true
      : LZ.filter === 'won' ? (t.status === 'won' || t.status === 'claimed')
      : t.status === LZ.filter);
    if (!list.length) {
      const label = { all: '还没有买过彩票，选好号码点购票试试', pending: '没有待开奖的票', won: '还没有中奖记录', lost: '没有未中奖的票', claimed: '没有已领取的票' }[LZ.filter] || '暂无记录';
      return `<div class="lz-empty">${ic20('ticket', 24)}<br>${label}</div>`;
    }
    return list.map(t => ticketHtml116(t)).join('');
  }
  window.lzFilter116 = f => {
    LZ.filter = f;
    document.querySelectorAll('.lz-filter button').forEach(b => b.classList.toggle('on', b.dataset.xcarg1 === f));
    const box = $('lzTickets116'); if (box) box.innerHTML = ticketsHtml116();
  };
  window.lzMoreTickets116 = () => { LZ.ticketSize = Math.min(50, LZ.ticketSize + 20); loadLzState(); };
  window.lzToggleDraws116 = () => { LZ.showDraws = !LZ.showDraws; renderLzBody(); };

  const lzIdem29 = () => 'lz' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  window.lzMarginDeposit29 = async (presetCents) => {
    let cents = presetCents || 0;
    if (!cents) {
      const v = await uiPrompt('充值彩票保证金金额（元，从钱包转入；充值时验一次支付密码，之后购票秒扣不再输密码）', { numeric: true });
      if (v === null) return;
      cents = Math.round(Number(v) * 100);
    }
    if (!cents || cents <= 0) return toast('金额不正确');
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f29/margin/deposit', { method: 'POST', body: { amount_cents: cents, payPassword: pw, idempotency_key: lzIdem29() } });
        toast(`保证金充值成功，余额 ${yuan(r.margin_balance_cents)}，购票可秒扣`);
        await loadLzState();
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '充值彩票保证金', amount_cents: cents });
  };
  window.lzMarginWithdraw29 = async () => {
    const bal = (LZ.state && LZ.state.margin && LZ.state.margin.balance_cents) || 0;
    const v = await uiPrompt(`提回钱包金额（元，保证金可用 ${yuan(bal)}；提回时验支付密码）`, { numeric: true });
    if (v === null) return;
    const cents = Math.round(Number(v) * 100);
    if (!cents || cents <= 0) return toast('金额不正确');
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f29/margin/withdraw', { method: 'POST', body: { amount_cents: cents, payPassword: pw, idempotency_key: lzIdem29() } });
        toast(`已提回钱包，保证金余额 ${yuan(r.margin_balance_cents)}`);
        await loadLzState();
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '保证金提回钱包', amount_cents: cents });
  };
  window.lzMarginLedger29 = async () => {
    const r = await A('/api/f29/margin/ledger?size=30');
    if (!r) return;
    const names = { deposit: '充值保证金', withdraw: '提回钱包', buy: '保证金秒购', buy_wallet: '钱包直付购票', prize: '中奖入保证金' };
    const rows = (r.list || []).map(x => `<div style="display:flex; gap:8px; padding:6px 0; border-bottom:1px solid rgba(127,127,127,.12); font-size:13.5px;">
      <span style="flex:1;">${names[x.type] || esc(x.type)}<br><span class="b-meta">${new Date(x.created_at).toLocaleString()} · ${esc(x.note || '')}</span></span>
      <span style="text-align:right;"><b style="color:${x.amount_cents >= 0 ? '#177245' : 'var(--text2)'};">${x.amount_cents >= 0 ? '+' : '－'}${yuan(Math.abs(x.amount_cents))}</b><br><span class="b-meta">余额 ${yuan(x.balance_after_cents)}</span></span></div>`).join('');
    openModal(`<h3>彩票保证金流水</h3>
      <p class="b-meta">当前保证金余额 <b>${yuan(r.margin.balance_cents)}</b> · 独立科目，与股票保证金互不挪用</p>
      <div style="max-height:52vh; overflow-y:auto;">${rows || '<p class="b-meta">暂无流水，先充值保证金再秒购。</p>'}</div>
      <div class="m-row"><button class="primary" onclick="lzMarginDeposit29()">从钱包转入保证金</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  window.lzBuy29 = async () => {
    /* (v1.16) 防多点：购票在途时连点直接忽略（旧版每次生成新幂等键，
       连点可能真买两单）；数据超过 60 秒先刷新再确认（期号/余额以最新为准，
       服务端仍做最终截止与余额校验）。 */
    if (LZ.busy) return;
    if (LZ.state && Date.now() - LZ.stateAt > 60000) { await loadLzState(); }
    const g = LZ.game;
    if (g === 'daletou' && (LZ.picks.front.size !== 5 || LZ.picks.back.size !== 2)) lzAuto29();
    if (g === 'shuangseqiu' && (LZ.picks.red.size !== 6 || LZ.picks.blue.size !== 1)) lzAuto29();
    const cfg = (LZ.state && LZ.state.config) || { price_cents: 200 };
    const need = cfg.price_cents * (g === 'guaguale' ? 1 : LZ.count);
    const bal = (LZ.state && LZ.state.margin && LZ.state.margin.balance_cents) || 0;
    if (bal < need) {
      toast(`彩票保证金不足：可用 ${yuan(bal)}，需 ${yuan(need)}，还差 ${yuan(need - bal)}，请先充值保证金`);
      return lzMarginDeposit29(need - bal);
    }
    const body = { type: g, count: g === 'guaguale' ? 1 : LZ.count, pay_source: 'margin', idempotency_key: lzIdem29() };
    if (g === 'daletou') body.numbers = { front: [...LZ.picks.front].sort((a, b) => a - b), back: [...LZ.picks.back].sort((a, b) => a - b) };
    if (g === 'shuangseqiu') body.numbers = { red: [...LZ.picks.red].sort((a, b) => a - b), blue: [...LZ.picks.blue].sort((a, b) => a - b) };
    /* (v1.16) 购买确认：玩法/号码/注数/合计/保证金余额/开奖时间一屏核对，
       确认后才扣款；同一次确认共用一个幂等键，网络重试不重复扣。 */
    const numText = g === 'daletou' ? `前区 ${body.numbers.front.join(' ')} · 后区 ${body.numbers.back.join(' ')}`
      : g === 'shuangseqiu' ? `红球 ${body.numbers.red.join(' ')} · 蓝球 ${body.numbers.blue.join(' ')}` : '即买即开，刮开涂层看结果';
    const period = (LZ.state && LZ.state.next_period) ? `第 ${esc(LZ.state.next_period)} 期 · ` : '';
    const ok = await uiConfirm(
      `${GAME_NAMES[g]} · ${period}${body.count} 注\n号码：${numText}\n合计 ${yuan(need)}，从彩票保证金秒扣（余额 ${yuan(bal)}，扣后 ${yuan(bal - need)}）\n${g === 'guaguale' ? '购票后立即刮开' : '买票后 1 分钟开奖，到点自动揭晓并提醒'}`,
      { title: '确认购票', okText: '确认支付' }).catch(() => false);
    if (!ok) return;
    if (LZ.busy) return;
    LZ.busy = true;
    const buyBtn = $('lzBuyBtn116');
    if (buyBtn) { buyBtn.disabled = true; buyBtn.textContent = '购票中…'; }
    try {
      const r = await api('/api/f29/buy', { method: 'POST', body });
      if (g === 'guaguale') { openScratch29(r.tickets[0]); }
      else toast(`秒购成功！保证金扣 ${yuan(r.total_cents)}，余额 ${yuan(r.margin_balance_cents)} · 1 分钟后开奖`);
      LZ.picks.front.clear(); LZ.picks.back.clear(); LZ.picks.red.clear(); LZ.picks.blue.clear();
      await loadLzState();
    } catch (e) {
      const msg = uiErrText38(e);
      toast(msg);
      if (/保证金不足/.test(msg)) lzMarginDeposit29();
    } finally {
      LZ.busy = false;
      if (buyBtn && buyBtn.isConnected) { buyBtn.disabled = false; syncBuyBar116(); }
    }
  };

  function openScratch29(t) {
    if (!t) return;
    const won = t.status === 'won';
    openModal(`<h3>${ic20('ticket', 18)} 刮刮乐</h3>
      <p class="b-meta" style="text-align:center;">用手指/鼠标刮开银色涂层</p>
      <div class="lz-scratch-wrap">
        <div class="lz-scratch-result">${won ? `${TIER_NAMES[t.tier] || '中奖'}<br>${yuan(t.prize_cents)}` : '谢谢参与<br><span style="font-size:13px;">好运在路上</span>'}</div>
        <canvas id="lzScratchCv" width="290" height="150"></canvas>
      </div>
      <div class="lz-scratch-hint">按住涂层来回刮，刮开面积够大后自动全开</div>
      <div class="m-row">
        ${won ? `<button class="primary" onclick="lzClaim29(${t.id})">领取奖金</button>` : `<button class="ghost" onclick="lzBless29()">领祝福</button>`}
        <button class="ghost" onclick="closeModal()">关闭</button>
      </div>`);
    const cv = $('lzScratchCv'); if (!cv) return;
    const ctx = cv.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 290, 150);
    grad.addColorStop(0, '#c0c6ce'); grad.addColorStop(.5, '#9aa3ad'); grad.addColorStop(1, '#c0c6ce');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 290, 150);
    ctx.fillStyle = '#5b6470'; ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('刮 开 涂 层', 145, 82);
    let down = false, cleared = 0;
    const scratch = e => {
      const r = cv.getBoundingClientRect();
      const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      const y = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(x * 290 / r.width, y * 150 / r.height, 17, 0, 7); ctx.fill();
      if (++cleared % 25 === 0) { /* 刮一阵后自动全开，防刮不到 */ if (cleared > 130) { ctx.clearRect(0, 0, 290, 150); } }
    };
    cv.addEventListener('pointerdown', e => { down = true; scratch(e); });
    cv.addEventListener('pointermove', e => { if (down) scratch(e); });
    window.addEventListener('pointerup', () => { down = false; });
  }

  window.lzClaim29 = async id => {
    if (LZ.busy) return; // (v1.16) 领奖防多点
    LZ.busy = true;
    let r;
    try { r = await A('/api/f29/claim', { method: 'POST', body: { ticket_id: id } }); }
    finally { LZ.busy = false; }
    if (!r) return;
    /* 原地更新（用户点名修复）：领奖成功的第一时间就把本地状态与该票按钮翻成「已领取」，
       不再依赖关掉成功弹窗后的异步重拉——旧实现重拉一旦慢/失败，列表按钮就一直停在「领奖」，必须退出重进 */
    const t = (LZ.state && LZ.state.my_tickets && LZ.state.my_tickets.list || []).find(x => x.id === id);
    if (t) { t.status = 'claimed'; t.tax_cents = r.tax_cents; }
    document.querySelectorAll(`[onclick="lzClaim29(${id})"]`).forEach(b => {
      b.textContent = '已领取'; b.disabled = true; b.classList.remove('primary'); b.classList.add('ghost'); b.removeAttribute('onclick');
    });
    if ($('lzBody') && LZ.state) renderLzBody();
    openModal(`<h3>${ic20('award', 18)} 领奖成功</h3>
      <div style="font-size:15px; line-height:2; font-variant-numeric:tabular-nums;">
        税前奖金：<b>${yuan(r.prize_cents)}</b><br>
        扣款项：${esc(r.tax_name)}（全站统一税率 ${r.tax_bp / 100}%）：<b style="color:var(--text2);">－${yuan(r.tax_cents)}</b><br>
        税后到账：<b style="color:#177245; font-size:19px;">${yuan(r.net_cents)}</b><br>
        <span class="b-meta">已入彩票保证金（余额 ${yuan(r.margin_balance_cents)}），可在彩票页提回钱包；保证金流水里可查这笔明细。这张票已标记为「已领取」。</span>
      </div>
      <div class="m-row"><button class="primary" onclick="closeModal()">好的</button></div>`);
    /* (v1.16) 领奖成功只用线条图标弹窗，不叠 emoji 特效 */
    loadLzState(); /* 后台静默同步奖池/余额，不阻塞、失败也不影响已翻好的票面状态 */
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  /* ================= 开奖结果弹窗 =================
     触发机制（用既有链路，无新推送通道）：服务端每 5 秒 settleDueTickets 结算到期票；
     ① 用户在彩票页时，倒计时 ticker 到点自动 loadLzState，检出「上轮待开奖→本轮已开奖」的票即弹；
     ② 用户离线/不在页时，下次进彩票页调 /results/unseen 补弹未看结果；
     弹窗关闭即 POST /results/seen 回写已看，同票不重复弹。 */
  const drawQueue29 = [];
  let drawShowing29 = false;
  function queueDrawPopup29(t) {
    if (!t || t.type === 'guaguale') return;
    if (drawQueue29.some(x => x.id === t.id)) return;
    drawQueue29.push(t);
    pumpDrawPopup29();
  }
  window.queueDrawPopup29 = queueDrawPopup29;
  async function checkUnseenDraws29() {
    const r = await A('/api/f29/results/unseen');
    if (r && Array.isArray(r.list)) r.list.forEach(t => queueDrawPopup29(t));
  }
  window.checkUnseenDraws29 = checkUnseenDraws29;
  function drawBallsHtml29(t) {
    const w = t.win_numbers || {}, n = t.numbers || {};
    let i = 0;
    const ball = (x, blue, mine) => `<span class="lz-dball ${blue ? 'blue' : ''} ${(mine || []).includes(x) ? 'mine-hit' : ''}" style="animation-delay:${(i++) * 0.16}s">${x}</span>`;
    if (t.type === 'daletou') return [...(w.front || []).map(x => ball(x, false, n.front)), ...(w.back || []).map(x => ball(x, true, n.back))].join('');
    return [...(w.red || []).map(x => ball(x, false, n.red)), ...(w.blue || []).map(x => ball(x, true, n.blue))].join('');
  }
  function pumpDrawPopup29() {
    if (drawShowing29 || !drawQueue29.length) return;
    const layer = $('lotteryLayer29');
    if (!layer || layer.classList.contains('hidden')) { drawQueue29.length = 0; return; } // 不在彩票页不弹，靠 unseen 补弹
    const t = drawQueue29.shift();
    drawShowing29 = true;
    const won = t.status === 'won' || t.status === 'claimed';
    const cfg = (LZ.state && LZ.state.config) || { tax_bp: 2000 };
    const tax = t.status === 'claimed' ? (t.tax_cents || 0) : Math.floor((t.prize_cents || 0) * (cfg.tax_bp || 0) / 10000);
    const net = (t.prize_cents || 0) - tax;
    const mineNums = t.type === 'daletou'
      ? [...(t.numbers.front || []), ...(t.numbers.back || [])].join(' ')
      : [...(t.numbers.red || []), ...(t.numbers.blue || [])].join(' ');
    const cardInner = `
      ${won ? '<div class="lz-draw-ring"></div>' : ''}
      <span class="lz-draw-cap">${ic20('award', 14)} 开奖结果</span>
      <div class="lz-draw-game">${GAME_NAMES[t.type] || '彩票'} · ${esc(t.period || '')} 期</div>
      <div class="lz-draw-balls">${drawBallsHtml29(t)}</div>
      <div class="lz-draw-mine">你的号码：${esc(mineNums)}（金圈 = 命中）</div>
      ${won ? `<div class="lz-draw-result">恭喜中${TIER_NAMES[t.tier] || '奖'}！</div>
        <div class="lz-draw-amt" id="lzDrawAmt">¥0.00</div>
        <div class="lz-draw-rows">
          <div class="r"><span>中奖金额</span><b>${yuan(t.prize_cents)}</b></div>
          <div class="r"><span>扣税（个人偶然所得税 · 全站统一税率 ${(cfg.tax_bp || 0) / 100}%）</span><b>－${yuan(tax)}</b></div>
          <div class="r"><span>${t.status === 'claimed' ? '已入彩票保证金' : '税后可领'}</span><b>${yuan(net)}${t.status === 'claimed' ? '' : '（在下方票面点「领奖」）'}</b></div>
        </div>`
      : `<div class="lz-draw-result" style="color:#c3ccd9;">很遗憾，本票未中奖</div>
        <div class="lz-draw-rows"><div class="r"><span>本票结果</span><b>未中奖</b></div><div class="r"><span>票价</span><b>${yuan(cfg.price_cents || 200)}</b></div></div>`}
      <div class="lz-draw-btns">
        <button type="button" onclick="closeDrawPopup29()">关闭</button>
        <button type="button" class="pri" onclick="closeDrawPopup29(true)">查看明细</button>
      </div>
      <div class="lz-draw-fine">开奖说明：购票后 60 秒逐票开奖 · 中奖概率按真实组合概率 ×1.1 全站统一公示 · 最高奖封顶 ${yuan(cfg.max_prize_cents || 100000000)} · 后台不能指定任何人中奖</div>`;
    /* (27) 优先底部半屏抽屉呈现（openSheet51），无抽屉时回退原居中弹窗 */
    let host = null;
    if (typeof window.openSheet51 === 'function') {
      const sheet = window.openSheet51(`<div class="lz-draw-card in-sheet ${won ? '' : 'lost'}">${cardInner}</div>`);
      sheet.id = 'lzDrawSheet'; sheet._ticketId = t.id; host = sheet;
    } else {
      const mask = document.createElement('div');
      mask.className = 'lz-draw-mask';
      mask.id = 'lzDrawMask';
      mask.innerHTML = `<div class="lz-draw-card ${won ? '' : 'lost'}">${cardInner}</div>`;
      document.body.appendChild(mask);
      mask._ticketId = t.id; host = mask;
    }
    if (won && t.prize_cents > 0) {
      const amtEl = host.querySelector('#lzDrawAmt');
      const target = t.prize_cents; const t0 = performance.now(); const dur = 1100;
      const step = (ts) => {
        const p = Math.min(1, (ts - t0) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        if (amtEl) amtEl.textContent = yuan(Math.round(target * eased));
        if (p < 1 && document.body.contains(host)) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }
  window.closeDrawPopup29 = (toDetail) => {
    const mask = $('lzDrawMask');
    const sheet = $('lzDrawSheet');
    const id = (mask && mask._ticketId) || (sheet && sheet._ticketId);
    if (mask) mask.remove();
    if (sheet && typeof window.closeSheet51 === 'function') window.closeSheet51();
    if (id) A('/api/f29/results/seen', { method: 'POST', body: { ids: [id] } });
    drawShowing29 = false;
    if (toDetail) { const el = $('lzBody'); if (el) el.scrollTop = el.scrollHeight; }
    setTimeout(pumpDrawPopup29, 250);
  };
  window.lzBless29 = async () => {
    const b = await A('/api/f29/blessing');
    openModal(`<h3>送你一句祝福</h3>
      <p style="font-size:16.5px; line-height:1.8; text-align:center; padding:8px 2px;">${esc(b ? b.text : '愿你好运常伴！')}</p>
      <div class="m-row"><button class="primary" onclick="closeModal()">收下祝福</button></div>`);
    try { if (window.playFxF7) playFxF7({ icon: '🍀', name: '祝福' }); } catch {}
  };

  /* ================= 成长 100 级 ================= */
  window.openLevel29 = async () => {
    const meInfo = await A('/api/f29/level/me');
    const fr = await A('/api/f29/level/friends');
    if (!meInfo) return;
    const pct = Math.round((meInfo.progress || 0) * 100);
    const rows = (fr && fr.list || []).map((f, i) => `<div style="display:flex; align-items:center; gap:9px; padding:6px 0; border-bottom:1px solid rgba(127,127,127,.12);">
      <span style="width:22px; text-align:center; font-weight:700; color:${i < 3 ? '#d97706' : 'var(--muted,#888)'};">${i + 1}</span>
      <img src="${avatarUrl(f.avatar, f.username)}" style="width:30px; height:30px; border-radius:50%; object-fit:cover;">
      <span style="flex:1;">${esc(f.username)}${f.is_me ? '（我）' : ''}</span>
      <span>${mascotIc20(f.mascot.emoji, 13)} Lv.${f.level}</span><span class="b-meta">${f.growth} 成长值</span></div>`).join('');
    openModal(`<h3>🏅 成长等级</h3>
      <div style="text-align:center; padding:6px 0;">
        <div style="color:var(--gold,#b8860b); line-height:1;">${mascotIc20(meInfo.mascot.emoji, 52)}</div>
        <div style="font-size:21px; font-weight:800;">Lv.${meInfo.level} · ${esc(meInfo.mascot.name)}</div>
        <div class="b-meta">成长值 ${meInfo.growth}${meInfo.level >= 100 ? ' · 已满级 🔥' : ` · 距 Lv.${meInfo.level + 1} 还差 ${meInfo.next_need}`}</div>
        <div class="spd-bar" style="max-width:340px; margin:9px auto;"><i style="width:${pct}%; background:linear-gradient(90deg,#f59e0b,#f43f5e);"></i></div>
        <div class="b-meta">等级路线：⭐星星→🌙月亮→☀️太阳→👑皇冠→🐧企鹅→🐱猫咪→🎀Hello Kitty→💎钻石→🏆王者→🔥传说（共 100 级，真实成长值计算）</div>
        ${meInfo.boost && meInfo.boost.active ? `<div class="lz-chip won" style="margin-top:7px;">⚡ 成长加速 ×${meInfo.boost.mult} 生效中（至 ${new Date(meInfo.boost.until).toLocaleDateString()}）</div>` : ''}
      </div>
      <div class="lz-sec-t" style="font-weight:700;">🚀 成长加速包（加速期内所有成长值 ×2）</div>
      <div class="row" style="gap:8px; margin:7px 0 4px;">
        <button class="ghost" onclick="lzBuyGrowthPack29(7)">7 天 · ¥15</button>
        <button class="ghost" onclick="lzBuyGrowthPack29(30)">30 天 · ¥50</button>
        <button class="ghost" onclick="lzBuyGrowthPack29(90)">90 天 · ¥128</button>
      </div>
      <div class="lz-sec-t" style="font-weight:700;">👥 好友等级对比</div>
      <div>${rows || '<p class="b-meta">暂无好友数据。</p>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.lzBuyGrowthPack29 = async days => {
    // (38·AC1) 加速包须验密
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f29/growth-pack/buy', { method: 'POST', body: { days, payPassword: pw } });
        toast(`加速包生效：成长 ×2 至 ${new Date(r.until).toLocaleDateString()}`);
        openLevel29();
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '购买成长加速包' });
  };

  /* ================= 速度与存储 ================= */
  window.openSpeed29 = async () => {
    const s = await A('/api/f29/speed/me');
    const pk = await A('/api/f29/speed/packs');
    if (!s) return;
    const st = s.storage || {};
    const pct = st.quota ? Math.min(100, Math.round(st.used / st.quota * 100)) : 0;
    const packs = (pk && pk.catalog || []).map(p => `<div class="spd-pack">
      <div style="font-size:22px;">${p.kind === 'perf30' ? '🚀' : p.kind === 'jiasu30' ? '⚡' : '⏩'}</div>
      <div style="font-weight:700;">${esc(p.label)}</div>
      <div class="b-meta">${(p.rate_kbps / 1024).toFixed(p.rate_kbps % 1024 ? 1 : 0)} MB/s 下载${p.perf ? ' · 附性能标记' : ''}</div>
      <div style="margin:6px 0; color:#b91c1c; font-weight:800;">${yuan(p.price_cents)}</div>
      <button class="primary small" data-xcarg1="${esc(p.kind)}" onclick="lzBuySpeedPack29(this.dataset.xcarg1)">购买</button></div>`).join('');
    const mine = (pk && pk.mine || []).map(p => `<div class="b-meta">✔ ${esc(p.kind)} · ${(p.rate_kbps / 1024)} MB/s · 至 ${new Date(p.until).toLocaleString()}</div>`).join('');
    openModal(`<h3>⚡ 速度与存储</h3>
      <div class="lz-card" style="margin-bottom:10px;">
        <div style="font-size:15px;">当前下载速度：<b style="font-size:19px; color:#0F8FE0;">${(s.rate_kbps / 1024).toFixed(s.rate_kbps % 1024 ? 1 : 0)} MB/s</b>
        <span class="lz-chip ${s.source === '速度包' ? 'won' : ''}">${esc(s.source)}</span></div>
        <div class="b-meta" style="margin-top:4px;">基础档：普通 0.5 MB/s · VIP 2 MB/s · SVIP 5 MB/s；速度包有效期内取更高档。限速只影响文件下载通道，聊天与浏览不受影响、保证可用。</div>
        ${mine}
      </div>
      <div class="lz-sec-t" style="font-weight:700;">🎁 速度包</div>
      <div class="spd-grid" style="margin:8px 0;">${packs}</div>
      <div class="lz-sec-t" style="font-weight:700;">💾 我的存储</div>
      <div class="spd-bar"><i style="width:${pct}%;"></i></div>
      <div class="b-meta">已用 ${fmtBytes(st.used)} / 配额 ${fmtBytes(st.quota)}（${pct}%）${st.override != null ? ' · 管理员单独设置' : (st.tiers ? ' · 普通 ' + fmtBytes(st.tiers.normal) + ' / VIP ' + fmtBytes(st.tiers.vip) + ' / SVIP ' + fmtBytes(st.tiers.svip) : '')}。超出配额将无法继续上传。</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.lzBuySpeedPack29 = async kind => {
    // (38·AC1) 速度包须验密
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f29/speed-pack/buy', { method: 'POST', body: { kind, payPassword: pw } });
        toast(`已生效：下载提速至 ${(r.rate_kbps / 1024)} MB/s`);
        openSpeed29();
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '购买速度包' });
  };

  /* ================= 等级徽章注入（资料卡 / 我的页） ================= */
  const _sp29 = showProfile;
  showProfile = async function (uid) {
    await _sp29(uid);
    try {
      const lv = await api('/api/f29/level/user/' + uid).catch(() => null);
      const card = $('profileCard');
      if (!card || !lv) return;
      const old = card.querySelector('.lvl-strip'); if (old) old.remove();
      const d = document.createElement('div');
      d.className = 'lvl-strip';
      d.innerHTML = `<span style="display:inline-flex; color:var(--gold,#b8860b);">${mascotIc20(lv.mascot.emoji, 21)}</span><span>成长 <b>Lv.${lv.level}</b> · ${esc(lv.mascot.name)}</span><span class="b-meta">${lv.growth} 成长值</span>`;
      card.appendChild(d);
    } catch {}
  };
  const _rm29 = renderMe;
  renderMe = function () {
    _rm29();
    try {
      const nameEl = $('meCardName');
      if (!nameEl) return;
      let badge = $('meLvlBadge29');
      if (!badge) {
        badge = document.createElement('span');
        badge.id = 'meLvlBadge29';
        badge.className = 'lvl-badge29';
        badge.style.display = 'none';
        nameEl.after(badge);
      }
      api('/api/f29/level/me').then(lv => { if (lv) { badge.innerHTML = mascotIc20(lv.mascot.emoji, 12) + ' Lv.' + lv.level; badge.style.display = ''; } }).catch(() => {});
    } catch {}
  };

  /* ================= 入口：工具箱 + 发现页宫格 ================= */
  const _ot29 = openTools;
  openTools = function () {
    _ot29();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const mk = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    mk('彩票', () => { closeModal(); openLottery29(); });
    mk('🏅 成长等级', () => { closeModal(); openLevel29(); });
    mk('⚡ 速度与存储', () => { closeModal(); openSpeed29(); });
  };
  /* (38·AF) 删彩票 emoji 重复格注入：彩票已有 AG 全宽横幅 + 辅助区正式入口；该注入每 1.2s 往网格追加一格，清扫器又删。 */
})();
