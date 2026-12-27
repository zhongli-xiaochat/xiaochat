/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f30 前端：个性装扮中心（商城三类货架 + 字体/名片/输入状态/来电铃声 + SVIP 免费领 + 搭配灵感）
   / 等级报告 / 存储清理（台账删文件 + 本地缓存清理）
   接线：renderMsg 包装渲染发送者字体、showProfile 包装渲染名片背景、typing 显示趣味状态、
   进群特效横幅、来电按装备铃声 WebAudio 振铃。 */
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
  .dress-layer30{position:fixed; inset:0; background:var(--bg,#f5f5f7); z-index:290; overflow-y:auto; color:var(--text,#111);}
  .dress-layer30.hidden{display:none;}
  .dress-head30{position:sticky; top:0; z-index:6; background:var(--panel,#fff); color:var(--text,#111); border-bottom:1px solid var(--border,#e5e5ea); padding:calc(12px + env(safe-area-inset-top)) 16px 12px; display:flex; align-items:center; gap:10px;}
  .dress-head30 .lz-back{background:rgba(127,127,127,.12); border:none; color:var(--text,#111); border-radius:50%; width:32px; height:32px; font-size:17px; cursor:pointer;}
  .dress-head30 .lz-x{background:transparent; border:none; color:var(--muted,#8e8e93); border-radius:50%; width:40px; height:40px; font-size:15px; cursor:pointer;}
  .dress-title30{font-size:19px; font-weight:800; flex:1 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;}
  .dress-svip30{font-size:11.5px; background:#fff4d6; color:#92600a; padding:3px 9px; border-radius:99px; font-weight:600;}
  .dress-tabs30{position:sticky; top:0; z-index:5; display:flex; gap:7px; overflow-x:auto; padding:10px 12px; background:var(--bg,#f5f5f7); scrollbar-width:none;}
  .dress-tabs30::-webkit-scrollbar{display:none;}
  .dress-tabs30 button{flex:0 0 auto; padding:8px 14px; border-radius:99px; border:1.5px solid var(--border,#e5e5e5); background:var(--panel,#fff); font-size:14px; font-weight:700; cursor:pointer; color:var(--text,#111);}
  .dress-tabs30 button.on{background:#12b7f5; color:#fff; border-color:transparent;}
  .dress-body30{padding:4px 14px calc(26px + env(safe-area-inset-bottom)); max-width:720px; margin:0 auto;}
  .dress-grid30{display:grid; grid-template-columns:1fr 1fr; gap:10px;}
  .dress-card30{background:var(--panel,#fff); border:1.5px solid var(--border,#eee); border-radius:16px; padding:12px; display:flex; flex-direction:column; gap:7px;}
  .dress-card30 .dc-nm{font-weight:700; font-size:14.5px;}
  .dress-card30 .dc-pr{color:#b91c1c; font-weight:800;}
  .dress-card30 .dc-free{display:inline-block; font-size:11px; background:#f59e0b; color:#fff; border-radius:99px; padding:1px 8px; margin-left:5px; vertical-align:1px;}
  .dress-card30{position:relative;}
  .dress-card30 .dc-state{position:absolute; top:9px; right:9px; font-size:10.5px; font-weight:700; padding:2px 8px; border-radius:99px; z-index:2;}
  .dress-card30 .dc-state.own{background:#eef2f7; color:#64748b;}
  .dress-card30 .dc-state.on{background:#12b7f5; color:#fff;}
  .dress-card30.is-on{border-color:#12b7f5; box-shadow:0 0 0 1px #12b7f5 inset;}
  .dress-prev30{border-radius:12px; min-height:56px; display:flex; align-items:center; justify-content:center; padding:8px; background:rgba(127,127,127,.07); text-align:center; overflow:hidden;}
  .dress-sec30{font-size:15px; font-weight:800; margin:14px 0 8px;}
  .bundle30{background:var(--panel,#fff); border:1.5px solid var(--border,#eee); border-radius:16px; padding:13px 14px; margin-bottom:11px;}
  .enterfx30{margin:10px auto; width:fit-content; max-width:88%; text-align:center; background:linear-gradient(90deg,rgba(245,158,11,.16),rgba(236,72,153,.2),rgba(139,92,246,.16)); border:1px solid rgba(236,72,153,.45); color:var(--text,#111); border-radius:99px; padding:7px 18px; font-size:13.5px; animation:enterfxIn30 .45s cubic-bezier(.2,1.4,.4,1); transition:opacity .55s; box-shadow:0 4px 18px rgba(236,72,153,.25);}
  .enterfx30.fade{opacity:0;}
  @keyframes enterfxIn30{from{transform:translateY(-12px) scale(.9); opacity:0;} to{transform:none; opacity:1;}}
  .podium30{display:flex; align-items:flex-end; justify-content:center; gap:14px; margin:12px 0 4px;}
  .podium30 .pd{text-align:center; width:96px;}
  .podium30 .pd img{width:56px; height:56px; border-radius:50%; object-fit:cover; border:3px solid #e5e7eb;}
  .podium30 .pd.first img{width:74px; height:74px; border-color:#f59e0b;}
  .podium30 .pd .pd-bar{border-radius:9px 9px 0 0; margin-top:6px; padding:3px 0; font-weight:800; color:#fff; background:#94a3b8;}
  .podium30 .pd.first .pd-bar{background:linear-gradient(180deg,#f59e0b,#d97706); padding:9px 0;}
  .podium30 .pd.second .pd-bar{background:#9ca3af; padding:6px 0;}
  .podium30 .pd.third .pd-bar{background:#b45309;}
  .rep-grid30{display:grid; grid-template-columns:1fr 1fr 1fr; gap:9px; margin:10px 0;}
  .rep-cell30{background:rgba(127,127,127,.07); border-radius:13px; padding:10px 6px; text-align:center;}
  .rep-cell30 b{display:block; font-size:19px;}
  .rep-cell30 span{font-size:11.5px; color:var(--muted,#888);}
  .stor-bar30{height:9px; background:var(--border,#eee); border-radius:99px; overflow:hidden; margin:4px 0 8px;}
  .stor-bar30 i{display:block; height:100%; border-radius:99px;}
  .stor-file30{display:flex; align-items:center; gap:9px; padding:8px 0; border-bottom:1px solid rgba(127,127,127,.12); font-size:13px;}
  `;
  document.head.appendChild(style);
  /* ===== 本轮重做样式：装扮中心浅色 QQ 风 + 气泡/入场特效/头像框真实预览 ===== */
  const style2 = document.createElement('style');
  style2.textContent = `
  .dress-layer30 .dress-head30{background:var(--panel) !important; background-image:none !important; box-shadow:0 1px 0 rgba(0,0,0,.03);}
  .dress-layer30 .dress-tabs30{background:var(--panel); border-bottom:1px solid var(--border,#e5e5ea); top:0; padding:9px 12px;}
  .dress-layer30 .dress-tabs30 button{border:1px solid transparent; background:var(--panel2,#f2f3f5); font-weight:600; padding:7px 13px;}
  .dress-layer30 .dress-tabs30 button.on{background:#12b7f5; color:#fff;}
  .dress-skel30{padding:16px 14px;}
  .dress-skel30 i{display:block; height:86px; border-radius:16px; margin-bottom:11px; background:linear-gradient(100deg,rgba(127,127,127,.09) 40%,rgba(127,127,127,.17) 50%,rgba(127,127,127,.09) 60%); background-size:200% 100%; animation:dressSkel30 1.1s infinite linear;}
  @keyframes dressSkel30{to{background-position:-200% 0;}}
  .dress-more30{width:100%; margin-top:12px; padding:12px; border-radius:12px; border:1px solid var(--border,#e5e5ea); background:var(--panel,#fff); color:#12b7f5; font-size:14px; font-weight:600; cursor:pointer;}
  /* ---- 气泡预览：与聊天里 .msg-row.me .bubble 共用同一套 finish 规则（见 style.css 的 body[data-bf]） ---- */
  .bub-stage{display:flex; width:100%; justify-content:flex-start; padding:2px 2px 0;}
  .bub-demo{position:relative; max-width:88%; padding:8px 12px; font-size:13.5px; line-height:1.45; border-radius:16px 4px 16px 16px; background:var(--bub); color:var(--bub-tx,#1f2a1a); overflow:hidden; text-align:left;}
  .bub-fin-soft{background:var(--bub); box-shadow:0 3px 10px rgba(0,0,0,.13);}
  .bub-fin-jelly{background:linear-gradient(180deg,color-mix(in srgb,var(--bub) 45%,#fff),var(--bub) 62%); box-shadow:inset 0 1.5px 0 rgba(255,255,255,.75), inset 0 -7px 12px rgba(0,0,0,.07), 0 3px 9px rgba(0,0,0,.10);}
  .bub-fin-irid{background:linear-gradient(120deg,var(--bub) 15%,color-mix(in srgb,var(--bub) 55%,#c4b5fd) 52%,color-mix(in srgb,var(--bub) 60%,#f9a8d4) 88%); box-shadow:inset 0 1px 0 rgba(255,255,255,.55), 0 3px 10px rgba(0,0,0,.12);}
  .bub-fin-cole{background:linear-gradient(180deg,color-mix(in srgb,var(--bub) 82%,#fff),var(--bub)); box-shadow:0 0 0 1.6px color-mix(in srgb,var(--bub) 55%,#8a6d1f), 0 0 0 3.4px color-mix(in srgb,var(--bub) 30%,#f6d67c), 0 4px 12px rgba(0,0,0,.14);}
  .bub-fin-legend{background:linear-gradient(115deg,var(--bub) 20%,color-mix(in srgb,var(--bub) 62%,#fff) 50%,var(--bub) 80%); box-shadow:0 0 0 1.6px color-mix(in srgb,var(--bub) 50%,#b8860b), 0 5px 16px rgba(0,0,0,.18);}
  /* ---- 头像框预览：我的头像 + 系列色光环 ---- */
  .frame-stage{display:flex; justify-content:center; width:100%; padding:4px 0 0;}
  .frame-demo{width:58px; height:58px; border-radius:50%; padding:3.5px; background:conic-gradient(from 210deg,var(--fr1),var(--fr2),var(--fr1)); display:inline-block;}
  .frame-demo img{width:100%; height:100%; border-radius:50%; object-fit:cover; display:block; background:#e5e7eb;}
  .frame-demo.fr-t2{background:conic-gradient(from 0deg,var(--fr1),var(--fr2),#fff3,var(--fr1)); animation:frSpin30 7s linear infinite;}
  .frame-demo.fr-t3{box-shadow:0 0 0 2px color-mix(in srgb,var(--fr1) 45%,#fff), 0 0 14px color-mix(in srgb,var(--fr1) 55%,transparent);}
  .frame-demo.fr-t4{box-shadow:0 0 0 2px #f6d67c, 0 0 16px color-mix(in srgb,var(--fr1) 60%,transparent); animation:frSpin30 9s linear infinite;}
  .frame-demo.fr-t5{box-shadow:0 0 0 2px #f6d67c, 0 0 22px color-mix(in srgb,var(--fr2) 75%,transparent); animation:frSpin30 5.5s linear infinite;}
  @keyframes frSpin30{to{filter:hue-rotate(40deg);}}
  /* ---- 入场特效：预览与聊天横幅共用 .fxb 家族规则 ---- */
  .fx-stage{display:flex; justify-content:center; width:100%; padding:2px 0;}
  .fxb{position:relative; overflow:hidden; display:inline-flex; align-items:center; gap:5px; max-width:100%; border-radius:99px; padding:6px 14px; font-size:12.5px; white-space:nowrap;
    background:linear-gradient(90deg,color-mix(in srgb,var(--fx1) 20%,var(--panel)),color-mix(in srgb,var(--fx2) 22%,var(--panel)),color-mix(in srgb,var(--fx1) 20%,var(--panel)));
    border:1px solid color-mix(in srgb,var(--fx1) 55%,transparent); color:var(--text,#111);}
  .fxb .fxp{position:absolute; border-radius:50%; background:var(--fx1); pointer-events:none;}
  .fxb .fxp.p2{background:var(--fx2);}
  .fx-petal .fxp{border-radius:70% 30% 65% 35%; animation:fxFall30 var(--fx-t,2.6s) linear infinite;}
  .fx-snow .fxp{background:#fff; box-shadow:0 0 4px rgba(160,200,255,.9); animation:fxFall30 var(--fx-t,3.4s) linear infinite;}
  @keyframes fxFall30{0%{transform:translate3d(0,-8px,0) rotate(0deg); opacity:0;} 12%{opacity:1;} 85%{opacity:1;} 100%{transform:translate3d(var(--fx-sw,6px),36px,0) rotate(300deg); opacity:0;}}
  .fx-twinkle .fxp{clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%); border-radius:0; animation:fxTwk30 var(--fx-t,1.5s) ease-in-out infinite;}
  @keyframes fxTwk30{0%,100%{transform:scale(.35) rotate(0deg); opacity:.25;} 50%{transform:scale(1.15) rotate(35deg); opacity:1;}}
  .fx-sweep::before,.fx-gold::before{content:''; position:absolute; top:-20%; bottom:-20%; width:36%; left:-50%; transform:skewX(-18deg); background:linear-gradient(90deg,transparent,rgba(255,255,255,.65),transparent); animation:fxSweep30 2.4s ease-in-out infinite;}
  .fx-gold::before{background:linear-gradient(90deg,transparent,rgba(255,215,110,.75),transparent); animation-duration:2s;}
  @keyframes fxSweep30{0%{left:-50%;} 60%,100%{left:125%;}}
  .fx-aurora{background:linear-gradient(110deg,color-mix(in srgb,var(--fx1) 34%,var(--panel)),color-mix(in srgb,var(--fx2) 34%,var(--panel)),color-mix(in srgb,#f9a8d4 30%,var(--panel)),color-mix(in srgb,var(--fx1) 34%,var(--panel))); background-size:260% 100%; animation:fxAur30 4.5s ease-in-out infinite alternate;}
  @keyframes fxAur30{from{background-position:0% 0;} to{background-position:100% 0;}}
  .fx-burst .fxp{left:50% !important; top:50% !important; animation:fxBurst30 var(--fx-t,1.7s) ease-out infinite;}
  @keyframes fxBurst30{0%{transform:translate(-50%,-50%) scale(1); opacity:1;} 70%{opacity:1;} 100%{transform:translate(calc(-50% + var(--fx-dx)),calc(-50% + var(--fx-dy))) scale(.3); opacity:0;}}
  .fx-neon{animation:fxNeon30 1.6s ease-in-out infinite;}
  @keyframes fxNeon30{0%,100%{box-shadow:0 0 5px color-mix(in srgb,var(--fx1) 65%,transparent), inset 0 0 4px color-mix(in srgb,var(--fx2) 40%,transparent);} 50%{box-shadow:0 0 15px color-mix(in srgb,var(--fx1) 85%,transparent), inset 0 0 8px color-mix(in srgb,var(--fx2) 60%,transparent);}}
  .fx-flutter .fxp{border-radius:85% 15% 85% 15%; animation:fxFlut30 var(--fx-t,2.8s) ease-in-out infinite;}
  @keyframes fxFlut30{0%{transform:translate(0,4px) rotate(-14deg) scaleX(1);} 30%{transform:translate(9px,-5px) rotate(10deg) scaleX(.55);} 55%{transform:translate(18px,3px) rotate(-8deg) scaleX(1);} 80%{transform:translate(7px,-4px) rotate(12deg) scaleX(.55);} 100%{transform:translate(0,4px) rotate(-14deg) scaleX(1);}}
  .fx-bolt{animation:fxBolt30 2.2s linear infinite;}
  @keyframes fxBolt30{0%,86%,100%{filter:brightness(1);} 88%{filter:brightness(1.65);} 91%{filter:brightness(1.05);} 94%{filter:brightness(1.5);}}
  .fx-bolt .fxp{clip-path:polygon(55% 0,20% 55%,42% 55%,30% 100%,78% 42%,54% 42%,72% 0); border-radius:0; animation:fxTwk30 1.1s steps(2,jump-none) infinite;}
  .enterfx30:has(.fxb){background:none; border:none; box-shadow:none; padding:0;}
  `;
  document.head.appendChild(style2);
  /* ===== 轮15 H 项：玻璃胶囊标签 / 液态玻璃淡金特权卡 / SVIP 臻藏 / 套装预览小窗 / 动态开关 ===== */
  const style3 = document.createElement('style');
  style3.textContent = `
  .dress-head30 .lz-back{width:44px; height:44px; flex:0 0 44px; font-size:22px;}
  .dress-mine30{flex:0 0 auto; white-space:nowrap; background:none; border:none; color:#0071e3; font-size:14.5px; font-weight:700; cursor:pointer; padding:10px 4px; min-height:44px;}
  .dress-layer30 .dress-tabs30{gap:8px; background:transparent; border-bottom:none;}
  .dress-layer30 .dress-tabs30 button{border:1px solid rgba(255,255,255,.55); background:rgba(255,255,255,.45); backdrop-filter:blur(14px) saturate(1.5); -webkit-backdrop-filter:blur(14px) saturate(1.5); border-radius:99px; box-shadow:0 2px 10px rgba(0,0,0,.05); color:var(--text,#111);}
  .dress-layer30 .dress-tabs30 button.on{background:#0071e3; color:#fff; border-color:transparent;}
  html[data-theme="dark"] .dress-layer30 .dress-tabs30 button{background:rgba(40,40,46,.5); border-color:rgba(255,255,255,.14);}
  /* 特权卡：液态玻璃淡金 */
  .priv-card30{position:relative; border-radius:20px; padding:16px; margin:6px 0 4px; background:linear-gradient(135deg,rgba(255,251,235,.72),rgba(250,238,205,.5)); border:1px solid rgba(201,162,75,.45); backdrop-filter:blur(16px) saturate(1.4); -webkit-backdrop-filter:blur(16px) saturate(1.4); box-shadow:0 8px 28px rgba(180,140,40,.12); color:#4a3a10;}
  html[data-theme="dark"] .priv-card30{background:linear-gradient(135deg,rgba(74,60,28,.5),rgba(52,44,22,.45)); color:#e6d193; border-color:rgba(178,148,74,.4);}
  .priv-card30 .priv-t{font-weight:800; font-size:16px; display:flex; align-items:center; gap:8px;}
  .priv-card30 .priv-b{font-size:13px; line-height:1.75; opacity:.85; margin-top:5px;}
  .priv-card30 .priv-anchor{position:absolute; right:14px; bottom:12px; background:none; border:none; color:#9a7b24; font-size:13.5px; font-weight:700; cursor:pointer; padding:6px 2px;}
  html[data-theme="dark"] .priv-card30 .priv-anchor{color:#cdb26a;}
  .priv-fx30{display:flex; align-items:center; gap:8px; margin-top:10px; font-size:13px;}
  .priv-fx30 .fxsw{position:relative; width:47px; height:28px; flex:0 0 47px; border-radius:99px; background:rgba(120,120,128,.32); border:none; cursor:pointer; transition:background .2s;}
  .priv-fx30 .fxsw::after{content:''; position:absolute; top:2px; left:2px; width:24px; height:24px; border-radius:50%; background:#fff; box-shadow:0 2px 6px rgba(0,0,0,.25); transition:left .2s;}
  .priv-fx30 .fxsw.on{background:#34c759;}
  .priv-fx30 .fxsw.on::after{left:21px;}
  /* 三档单品视觉 */
  .dress-card30 .dc-rar{font-size:10.5px; font-weight:700; padding:2px 8px; border-radius:99px; background:rgba(127,127,127,.16); color:var(--muted,#666); vertical-align:2px; margin-left:4px;}
  .zc-card30{border:1.5px solid rgba(201,162,75,.75) !important; box-shadow:0 0 0 1px rgba(230,201,115,.35), 0 6px 18px rgba(180,140,40,.10);}
  .zc-tag30{display:inline-block; font-size:10.5px; font-weight:800; padding:3px 9px; border-radius:99px; background:linear-gradient(90deg,rgba(243,223,160,.9),rgba(217,180,91,.9)); color:#5f4700;}
  html[data-theme="dark"] .zc-tag30{background:linear-gradient(90deg,rgba(160,128,58,.85),rgba(128,102,44,.85)); color:#f0dfae;}
  html[data-theme="dark"] .zc-card30{border-color:rgba(160,128,58,.7) !important;}
  /* 臻藏视觉（低亮度克制） */
  .zc-bub-demo{position:relative; border-radius:16px 4px 16px 16px; padding:8px 12px; font-size:13.5px; background:var(--bub); color:var(--bub-tx,#1f2a1a);}
  .zc-bub-demo::before{content:''; position:absolute; inset:0; border-radius:inherit; padding:1.6px; background:linear-gradient(110deg,#c9a24b,#f3dfa0,#c9a24b,#e8cf8a); background-size:220% 100%; -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); -webkit-mask-composite:xor; mask-composite:exclude; animation:zcFlow30 5s linear infinite; pointer-events:none;}
  @keyframes zcFlow30{to{background-position:220% 0;}}
  .zc-frame-demo{width:58px; height:58px; border-radius:50%; padding:3.5px; display:inline-block; background:conic-gradient(from 0deg,rgba(201,162,75,.85),rgba(243,223,160,.35),rgba(201,162,75,.85),rgba(243,223,160,.35),rgba(201,162,75,.85)); animation:zcRing30 14s linear infinite; box-shadow:0 0 10px rgba(201,162,75,.35);}
  @keyframes zcRing30{to{transform:rotate(360deg);}}
  .zc-frame-demo img{width:100%; height:100%; border-radius:50%; object-fit:cover; display:block; background:#e5e7eb;}
  .zc-font-demo{font-size:17px; font-weight:800; background:linear-gradient(90deg,#a97b1e,#d9b45b,#f3dfa0); -webkit-background-clip:text; background-clip:text; color:transparent; -webkit-text-stroke:.4px rgba(169,123,30,.45);}
  html[data-theme="dark"] .zc-font-demo{background:linear-gradient(90deg,#a8894a,#c9ae6d,#e2d096); -webkit-background-clip:text; background-clip:text;}
  .zc-card-demo{display:block; width:100%; height:56px; border-radius:10px; border:1px solid rgba(201,162,75,.5);}
  /* 聊天里臻藏气泡（body.zc-bub-on 时，我方气泡加鎏金流光边） */
  body.zc-bub-on .msg-row.me .bubble{box-shadow:0 0 0 1.6px rgba(201,162,75,.75), 0 0 12px rgba(217,180,91,.30);}
  /* 套装预览小窗 */
  .bundle-prev30{border-radius:13px; background:rgba(127,127,127,.07); padding:10px 11px; margin-bottom:9px; display:flex; flex-direction:column; gap:7px;}
  .bp-row{display:flex; align-items:flex-end; gap:7px;}
  .bp-row.me{flex-direction:row-reverse;}
  .bp-av{width:26px; height:26px; border-radius:50%; padding:2px; flex:0 0 26px;}
  .bp-av img{width:100%; height:100%; border-radius:50%; object-fit:cover; display:block; background:#e5e7eb;}
  .bp-bub{max-width:74%; padding:6px 10px; font-size:12.5px; line-height:1.45; border-radius:13px 13px 13px 4px; background:var(--panel,#fff); border:1px solid var(--border,#e5e5ea);}
  .bp-row.me .bp-bub{border-radius:13px 13px 4px 13px;}
  /* 动态效果总开关关：全部静态 */
  body.dress-fx-off .zc-bub-demo::before, body.dress-fx-off .zc-frame-demo, body.dress-fx-off .frame-demo,
  body.dress-fx-off .fxb::before, body.dress-fx-off .fxb .fxp, body.dress-fx-off .fx-aurora, body.dress-fx-off .fx-neon,
  body.dress-fx-off .enterfx30{animation:none !important;}
  /* 鎏金粒子反馈 */
  .zc-burst30{position:fixed; inset:0; pointer-events:none; z-index:400;}
  .zc-burst30 i{position:absolute; width:7px; height:7px; border-radius:50%; background:radial-gradient(circle,#f3dfa0,#c9a24b); animation:zcBurst30 .95s ease-out forwards;}
  @keyframes zcBurst30{to{transform:translate(var(--zx),var(--zy)) scale(.25); opacity:0;}}
  `;
  document.head.appendChild(style3);
  if (localStorage.getItem('xc_dress_fx') === '0') document.body.classList.add('dress-fx-off');
  window.zcBurst30 = () => {
    if (document.body.classList.contains('dress-fx-off')) return;
    const box = document.createElement('div'); box.className = 'zc-burst30';
    const cx = innerWidth / 2, cy = innerHeight / 2;
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('i');
      const a = (i / 14) * Math.PI * 2, d = 60 + Math.random() * 90;
      s.style.left = cx + 'px'; s.style.top = cy + 'px';
      s.style.setProperty('--zx', Math.cos(a) * d + 'px'); s.style.setProperty('--zy', Math.sin(a) * d + 'px');
      box.appendChild(s);
    }
    document.body.appendChild(box); setTimeout(() => box.remove(), 1000);
  };

  /* ================= 他人装备缓存（字体/名片渲染） ================= */
  const equipCache30 = {};
  async function equipOf30(uid) {
    if (equipCache30[uid]) return equipCache30[uid];
    const d = await api('/api/f30/equip-of/' + uid).catch(() => null);
    equipCache30[uid] = d;
    return d;
  }
  function applyFontCss30(el, css) {
    if (!el || !css) return;
    if (css.family) el.style.fontFamily = css.family;
    if (css.weight) el.style.fontWeight = css.weight;
    if (css.gradient) {
      el.style.backgroundImage = css.gradient;
      el.style.webkitBackgroundClip = 'text';
      el.style.backgroundClip = 'text';
      el.style.color = 'transparent';
    } else if (css.color) el.style.color = css.color;
  }
  // 我的装备样式（登录后拉一次，装扮变更时刷新）
  window._myFontCss30 = null; window._myCardCss30 = null; window._myRingTone30 = null;
  async function refreshMyDress30() {
    const c = await api('/api/f30/center').catch(() => null);
    if (!c) return;
    const eq = c.equipped || {};
    const catalogs = c.catalogs || {}; // (v1.15) 形状防御：旧版 catalogs 缺失时读 .font 直接抛错（真机 console 已见）
    const zcItems = (c.zc && c.zc.items) || [];
    const f = [...(catalogs.font || []), ...zcItems.filter(i => i.slot === 'font')].find(i => i.key === eq.font);
    const cd = [...(catalogs.card || []), ...zcItems.filter(i => i.slot === 'card')].find(i => i.key === eq.card);
    const rg = (catalogs.ringtone || []).find(i => i.key === eq.ringtone);
    document.body.classList.toggle('zc-bub-on', String(eq.bubble || '').startsWith('zc-'));
    window._myFontCss30 = f ? f.css : null;
    window._myCardCss30 = cd ? cd.css : null;
    window._myRingTone30 = rg ? rg.tone : null;
  }
  window.refreshMyDress30 = refreshMyDress30;

  /* ================= 个性装扮中心 ================= */
  const TABS30 = [['recommend', '推荐'], ['theme', '主题'], ['bubble', '聊天气泡'], ['frame', '头像框'], ['font', '字体'], ['card', '名片'], ['entrance', '进群特效'], ['typing', '输入状态'], ['chatbg', '聊天背景'], ['ringtone', '来电铃声']];
  const D30 = { tab: 'recommend', center: null, shelves: {}, inv: null, showN: {} };
  const DRESS_PAGE30 = 24;
  const FREE_RAR = ['普通', '稀有'];
  function dressLayer30() {
    let el = $('dressLayer30');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dressLayer30';
      el.className = 'dress-layer30 hidden';
      el.innerHTML = `<div class="dress-head30"><button class="lz-back" aria-label="返回" onclick="closeDress30()">‹</button><div class="dress-title30">个性装扮</div><button class="dress-mine30" onclick="dressTab30('mine')">我的装扮</button></div>
        <div class="dress-tabs30" id="dressTabs30"></div><div class="dress-body30" id="dressBody30"></div>`;
      document.body.appendChild(el);
    }
    return el;
  }
  window.closeDress30 = () => dressLayer30().classList.add('hidden');
  /* 性能重做：打开只拉 center（1 个请求）立即渲染；商城货架按页签懒加载+缓存；
     购买/装备后只刷新 center+背包并回填货架 owned，不再整页重拉 5 个请求。 */
  window.openDress30 = async (tab) => {
    D30.tab = tab || 'recommend';
    dressLayer30().classList.remove('hidden');
    if (!D30.center) {
      $('dressTabs30').innerHTML = TABS30.map(([k, n]) => `<button class="${D30.tab === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="dressTab30(this.dataset.xcarg1)">${n}</button>`).join('');
      $('dressBody30').innerHTML = '<div class="dress-skel30"><i></i><i></i><i></i></div>';
      D30.center = await A('/api/f30/center');
    }
    renderDress30();
    if (['bubble', 'frame', 'entrance'].includes(D30.tab)) loadShelf30(D30.tab).then(() => { if (D30.tab === tab || ['bubble', 'frame', 'entrance'].includes(D30.tab)) renderDress30(); });
    else if (D30.tab === 'recommend') prefetchShelves30();
  };
  function prefetchShelves30() {
    if (D30._prefetched) return; D30._prefetched = true;
    setTimeout(async () => {
      await Promise.allSettled(['bubble', 'frame', 'entrance'].map(c => loadShelf30(c)));
      if (D30.tab === 'recommend' && !$('dressLayer30').classList.contains('hidden')) renderDress30();
    }, 400);
  }
  function loadShelf30(cat) {
    if (D30.shelves[cat]) return Promise.resolve(D30.shelves[cat]);
    if (D30._shelfLoading && D30._shelfLoading[cat]) return D30._shelfLoading[cat];
    D30._shelfLoading = D30._shelfLoading || {};
    D30._shelfLoading[cat] = (async () => {
      const [items, inv] = await Promise.all([A('/api/shop/items?category=' + cat), A('/api/shop/inventory')]);
      if (items) D30.shelves[cat] = items;
      if (inv) D30.inv = inv;
      delete D30._shelfLoading[cat];
      return D30.shelves[cat];
    })();
    return D30._shelfLoading[cat];
  }
  async function reloadDress30() {
    const [c, inv] = await Promise.all([A('/api/f30/center'), A('/api/shop/inventory')]);
    if (c) D30.center = c;
    if (inv) {
      D30.inv = inv;
      const ownedIds = new Set((inv.items || []).filter(r => r.qty > 0).map(r => r.item_id));
      for (const cat of Object.keys(D30.shelves)) {
        const d = D30.shelves[cat];
        if (d && d.items) d.items.forEach(i => { i.owned = ownedIds.has(i.id); });
      }
    }
    renderDress30(); refreshMyDress30();
  }
  window.dressTab30 = t => {
    D30.tab = t; renderDress30();
    if (['bubble', 'frame', 'entrance'].includes(t) && !D30.shelves[t]) loadShelf30(t).then(() => { if (D30.tab === t) renderDress30(); });
    if (t === 'mine' && !D30.inv) A('/api/shop/inventory').then(inv => { if (inv) { D30.inv = inv; if (D30.tab === 'mine') renderDress30(); } });
  };
  window.dressMore30 = cat => { D30.showN[cat] = (D30.showN[cat] || DRESS_PAGE30) + DRESS_PAGE30; renderDress30(); };
  function renderDress30() {
    const c = D30.center; if (!c || !$('dressTabs30') || !$('dressBody30')) return;
    $('dressTabs30').innerHTML = TABS30.map(([k, n]) => `<button class="${D30.tab === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="dressTab30(this.dataset.xcarg1)">${n}</button>`).join('');
    const body = $('dressBody30');
    const t = D30.tab;
    if (t === 'mine') body.innerHTML = mineHtml30();
    else if (t === 'recommend') body.innerHTML = recommendHtml30();
    else if (t === 'theme') body.innerHTML = `<div class="lz-card"><div class="dress-sec30" style="margin-top:0;">🎨 主题中心</div><p class="b-meta" style="line-height:1.8;">44 套主题（游戏风/可爱风/女生风/男生风/场景风）都在主题中心里，点下面按钮直达，换主题全站界面立刻变色。</p><div class="m-row"><button class="primary" onclick="closeDress30(); openThemeCenter();">打开主题中心</button></div></div>`;
    else if (t === 'chatbg') body.innerHTML = `<div class="lz-card"><div class="dress-sec30" style="margin-top:0;">🌿 聊天背景</div><p class="b-meta" style="line-height:1.8;">两种背景：全局默认背景（所有聊天共用）和当前会话专属背景（在某个聊天里单独设置）。都支持上传你自己的图片。</p><div class="m-row" style="justify-content:flex-start;"><button class="primary" onclick="document.getElementById('globalBgUpload') && document.getElementById('globalBgUpload').click()">上传全局背景图</button><button class="ghost" onclick="dressCurChatBg30()">设置当前会话背景</button></div></div>`;
    else if (['bubble', 'frame', 'entrance'].includes(t)) body.innerHTML = shopShelfHtml30(t);
    else body.innerHTML = dressShelfHtml30(t);
    body.querySelectorAll('.dress-font-prev').forEach(el => { try { applyFontCss30(el, JSON.parse(el.dataset.css)); } catch {} });
  }
  window.dressCurChatBg30 = () => {
    if (typeof currentChat === 'undefined' || !currentChat) { toast('先打开一个聊天，再回来给它单独设背景'); return; }
    closeDress30();
    const b = $('btnChatBg'); if (b) b.click(); else toast('当前页面没有背景设置入口');
  };
  /* ---- 商城三类货架 ---- */
  function shopEquippedVal30(item) {
    const eq = (D30.inv && D30.inv.equipped) || {};
    return Object.values(eq).includes(item.icon + ' ' + item.name);
  }
  /* 气泡工艺：与 app.js 的 BUBBLE_FINISH 同表（款式名第 3 段 → finish），预览与聊天共用同一套 CSS */
  const BUBBLE_FINISH30 = { '柔光': 'soft', '果冻': 'jelly', '幻彩': 'irid', '典藏': 'cole', '传说': 'legend' };
  const bubFinishOf30 = name => BUBBLE_FINISH30[(String(name || '').split('·')[2] || '').trim()] || 'soft';
  function bubTextOf30(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return '#1f2a1a';
    const n = parseInt(m[1], 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150 ? '#1f2a1a' : '#ffffff';
  }
  function bubEquipped30(i) {
    if (!i.color || localStorage.getItem('xc_diy_bme') !== i.color) return false;
    return (localStorage.getItem('xc_diy_bme_finish') || 'soft') === bubFinishOf30(i.name);
  }
  function bubPrev30(i) {
    return `<div class="bub-stage"><span class="bub-demo bub-fin-${bubFinishOf30(i.name)}" style="--bub:${esc(i.color)}; --bub-tx:${esc(bubTextOf30(i.color))}">你好呀，这件气泡就是这个效果</span></div>`;
  }
  /* 头像框：系列色光环（款式档位 fr-t1..t5 控制光环层数/辉光/旋转） */
  const FRAME_PAL30 = { '蔷薇': ['#f43f5e', '#fda4af'], '星河': ['#6366f1', '#38bdf8'], '霓虹': ['#a855f7', '#22d3ee'], '冰晶': ['#38bdf8', '#a5f3fc'], '烈焰': ['#ef4444', '#f59e0b'], '樱花': ['#ec4899', '#fbcfe8'], '鎏金': ['#b45309', '#fbbf24'], '极光': ['#10b981', '#818cf8'], '猫耳': ['#f472b6', '#c084fc'], '皇冠': ['#d97706', '#fde68a'] };
  const FRAME_TIER30 = { '流光': 1, '幻彩': 2, '典藏': 3, '限定': 4, '传说': 5 };
  function framePrev30(i) {
    const seg = String(i.name || '').split('·');
    const pal = FRAME_PAL30[(seg[0] || '').trim()] || ['#94a3b8', '#cbd5e1'];
    const tier = FRAME_TIER30[(seg[2] || '').trim()] || 1;
    const av = (typeof me !== 'undefined' && me) ? avatarUrl(me.avatar, me.username) : '';
    return `<div class="frame-stage"><span class="frame-demo fr-t${tier}" style="--fr1:${pal[0]};--fr2:${pal[1]}"><img src="${esc(av)}" alt=""></span></div>`;
  }
  /* 入场特效家族：与聊天横幅 showEnterFx30 共用 fxBannerHtml30 + .fxb CSS */
  const FX_FAMILY30 = {
    '星尘': { kind: 'twinkle', c: ['#818cf8', '#fbbf24'] }, '花瓣': { kind: 'petal', c: ['#f9a8d4', '#f472b6'] },
    '流光': { kind: 'sweep', c: ['#22d3ee', '#fbbf24'] }, '极光': { kind: 'aurora', c: ['#34d399', '#818cf8'] },
    '焰火': { kind: 'burst', c: ['#f59e0b', '#ef4444'] }, '雪落': { kind: 'snow', c: ['#7dd3fc', '#e0f2fe'] },
    '霓虹': { kind: 'neon', c: ['#e879f9', '#22d3ee'] }, '鎏金': { kind: 'gold', c: ['#f59e0b', '#fde68a'] },
    '幻蝶': { kind: 'flutter', c: ['#c084fc', '#f9a8d4'] }, '雷霆': { kind: 'bolt', c: ['#facc15', '#93c5fd'] },
  };
  const FX_TIER30 = { '初现': 1, '绽放': 2, '华丽': 3, '典藏': 4, '传说': 5 };
  function fxParse30(name) {
    const seg = String(name || '').split('·');
    const fam = FX_FAMILY30[(seg[0] || '').trim()] || FX_FAMILY30['星尘'];
    return { fam, tier: FX_TIER30[(seg[2] || '').trim()] || 1 };
  }
  function fxParticles30(seedStr, kind, tier) {
    let h = 2166136261; const s = String(seedStr || 'fx');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return ((h >>> 0) % 1000) / 1000; };
    const n = kind === 'burst' ? 6 + tier * 2 : 3 + tier * 2;
    let out = '';
    for (let i = 0; i < n; i++) {
      const x = (4 + rnd() * 92).toFixed(1), sz = (kind === 'bolt' ? 9 + rnd() * 6 : 3.5 + rnd() * 4.5).toFixed(1);
      const dl = (rnd() * 1.8).toFixed(2), dur = (1.4 + rnd() * 1.6).toFixed(2);
      const dx = ((rnd() - 0.5) * 130).toFixed(0), dy = ((rnd() - 0.5) * 44).toFixed(0), sw = ((rnd() - 0.5) * 14).toFixed(0);
      out += `<span class="fxp${i % 2 ? ' p2' : ''}" style="left:${x}%; top:${(rnd() * 62).toFixed(0)}%; width:${sz}px; height:${sz}px; --fx-t:${dur}s; animation-delay:${dl}s; --fx-dx:${dx}px; --fx-dy:${dy}px; --fx-sw:${sw}px;"></span>`;
    }
    return out;
  }
  function fxBannerHtml30(name, labelHtml) {
    const { fam, tier } = fxParse30(name);
    return `<span class="fxb fx-${fam.kind} fx-t${tier}" style="--fx1:${fam.c[0]};--fx2:${fam.c[1]}">${labelHtml}${fxParticles30(name, fam.kind, tier)}</span>`;
  }
  function fxPrev30(i) {
    return `<div class="fx-stage">${fxBannerHtml30(i.name, '✨ 我的昵称')}</div>`;
  }
  function shopPrev30(i) {
    if (i.effect === 'bubble') return bubPrev30(i);
    if (i.effect === 'entrance') return fxPrev30(i);
    if (i.effect === 'frame') return framePrev30(i);
    return `<div style="font-size:34px;">${esc(i.icon)}</div>`;
  }
  function shopMeta30(i) {
    const seg = String(i.name || '').split('·');
    if (i.effect === 'bubble') return `基底色 ${i.color} · ${seg[2] || ''}工艺 · 装备后聊天里就是这个样子`;
    if (i.effect === 'entrance') return `${seg[0] || ''}家族 · ${seg[2] || ''}档 · 进群时横幅带专属动效`;
    if (i.effect === 'frame') return `${seg[0] || ''}光环 · ${seg[2] || ''}档 · 预览为你的头像戴上后的效果`;
    return i.desc;
  }
  function shopShelfHtml30(cat) {
    const d = D30.shelves[cat];
    if (!d) return '<p class="b-meta">加载中…</p>';
    const isSvip = D30.center && D30.center.is_svip;
    const all = d.items || [];
    const shown = all.slice(0, D30.showN[cat] || DRESS_PAGE30);
    const cards = shown.map(i => {
      const canFree = FREE_RAR.includes(i.rarity);
      const equipped = i.effect === 'bubble' ? bubEquipped30(i) : shopEquippedVal30(i);
      let btns = '';
      if (i.owned) btns = equipped ? '<button class="ghost small" disabled>✔ 已装备</button>'
        : `<button class="primary small" data-xcarg1="${esc(i.id)}" data-xcarg2="${esc(i.effect)}" onclick="dressShopEquip30(this.dataset.xcarg1,this.dataset.xcarg2)">装备</button>`;
      else btns = `<button class="primary small" data-xcarg1="${esc(i.id)}" onclick="dressShopBuy30(this.dataset.xcarg1)">购买 ${yuan(i.final_cents)}</button>`
        + (canFree ? (isSvip ? `<button class="ghost small" data-xcarg1="${esc(i.id)}" onclick="dressClaim30(this.dataset.xcarg1)">🎁 SVIP 免费领</button>` : '<div class="b-meta">👑 SVIP 可免费领</div>') : '');
      return `<div class="dress-card30${equipped ? ' is-on' : ''}">${i.owned ? `<span class="dc-state ${equipped ? 'on' : 'own'}">${equipped ? '已装备' : '已拥有'}</span>` : ''}<div class="dress-prev30">${shopPrev30(i)}</div>
        <div class="dc-nm">${esc(i.name)}${i.rarity === '稀有' ? '<span class="dc-rar">稀有</span>' : ` <span class="rar-${i.rarity}" style="font-size:11px;">${i.rarity}</span>`}${canFree && !i.owned ? '<span class="dc-free">SVIP免费</span>' : ''}</div>
        <div class="b-meta">${esc(shopMeta30(i))}</div><div class="dc-pr">${yuan(i.price_cents)}${i.final_cents !== i.price_cents ? ' <s style="color:var(--muted); font-weight:400; font-size:12px;">' + yuan(i.price_cents) + '</s>' : ''}</div>${btns}</div>`;
    }).join('');
    const more = all.length > shown.length ? `<button class="dress-more30" data-xcarg1="${esc(cat)}" onclick="dressMore30(this.dataset.xcarg1)">加载更多（还剩 ${all.length - shown.length} 件）</button>` : '';
    return `<p class="b-meta" style="margin:6px 0 10px;">来自虚拟商城 · 本类共 ${all.length} 件 · VIP 9 折 / SVIP 8 折 · 标「SVIP免费」的普通/稀有款 SVIP 可 0 元领取</p><div class="dress-grid30">${cards}</div>${more}`;
  }
  window.dressShopBuy30 = async id => { if (typeof buyItem === 'function') { buyItem(id); setTimeout(reloadDress30, 1600); } };
  window.dressShopEquip30 = async (id, effect) => {
    if (effect === 'bubble') { if (typeof equipBubble === 'function') await equipBubble(id); }
    else if (typeof equipItem === 'function') await equipItem(id);
    D30.inv = await A('/api/shop/inventory');
    renderDress30();
  };
  window.dressClaim30 = async id => {
    const r = await A('/api/f30/claim-free', { method: 'POST', body: { item_id: id } });
    if (!r) return;
    toast('🎁 免费领取成功：' + r.name);
    reloadDress30();
  };
  /* ---- f30 自管四类货架 ---- */
  function dressPrev30(slot, i) {
    if (slot === 'font') { const s = document.createElement('span'); return `<span class="dress-font-prev" data-css="${esc(JSON.stringify(i.css))}" style="font-size:17px;">小聊字体预览 Aa</span>`; }
    if (slot === 'card') return `<span style="display:block; width:100%; height:56px; border-radius:10px; background:${esc(i.css && i.css.background)};"></span>`;
    if (slot === 'typing') return `<span style="font-size:14.5px;">${esc(i.icon)} ${esc(i.text)}</span>`;
    if (slot === 'ringtone') return `<span style="font-size:15px;">🔔 ${esc(i.name)}<br><button class="ghost small" data-xcarg1="${esc(i.key)}" onclick="ringPreview30(this.dataset.xcarg1)">▶ 试听</button></span>`;
    return '';
  }
  function dressShelfHtml30(slot) {
    const c = D30.center; if (!c) return '';
    const items = (c.catalogs[slot] || []);
    const eqKey = (c.equipped || {})[slot];
    const cards = items.map(i => {
      const btns = i.owned
        ? (eqKey === i.key ? `<button class="ghost small" data-xcarg1="${esc(slot)}" onclick="dressEquip30(this.dataset.xcarg1,'')">✔ 已装备（点击卸下）</button>` : `<button class="primary small" data-xcarg1="${esc(slot)}" data-xcarg2="${esc(i.key)}" onclick="dressEquip30(this.dataset.xcarg1,this.dataset.xcarg2)">装备</button>`)
        : `<button class="primary small" data-xcarg1="${esc(i.key)}" onclick="dressBuy30(this.dataset.xcarg1, this)">${i.price_cents ? '购买 ' + yuan(i.price_cents) : '免费领取'}</button>`;
      return `<div class="dress-card30${eqKey === i.key ? ' is-on' : ''}">${i.owned ? `<span class="dc-state ${eqKey === i.key ? 'on' : 'own'}">${eqKey === i.key ? '已装备' : '已拥有'}</span>` : ''}<div class="dress-prev30">${dressPrev30(slot, i)}</div><div class="dc-nm">${esc(i.name)}${i.price_cents >= 900 ? '<span class="dc-rar">稀有</span>' : ''}</div>${btns}</div>`;
    }).join('');
    const hint = { font: '装备后，你发的消息文字和昵称会变成这个字体样式，好友也能看到。', card: '装备后，别人打开你的资料卡时看到的就是这个背景。', typing: '装备后，好友在和你聊天时看到的「正在输入」会变成这句趣味文案。', ringtone: '装备后，别人打电话给你时，你这边响起的是这个铃声。' }[slot] || '';
    return `<p class="b-meta" style="margin:6px 0 10px;">${hint}</p><div class="dress-grid30">${cards}</div>`;
  }
  window.dressBuy30 = async (key, anchorEl) => {
    /* (v1.11·I) 本地目录已知付费价→点击即弹键盘（旧版先静默试买等一趟网络才弹，退出后还会迟到弹窗）；
       免费件/本地未知才静默直调，失败后弹盘带 anchor 存活校验。服务端仍验密/余额。 */
    let localPrice = null;
    try { for (const slot of Object.keys((D30.center && D30.center.catalogs) || {})) { const it = (D30.center.catalogs[slot] || []).find(x => x.key === key); if (it) { localPrice = it.price_cents || 0; break; } } } catch {}
    if (!(localPrice > 0)) {
      const r = await api('/api/f30/buy', { method: 'POST', body: { item_key: key } }).catch(() => null);
      if (r) { toast('购买成功，已放入我的装扮'); reloadDress30(); return; }
    }
    if (typeof payPasswordModal !== 'function') return;
    payPasswordModal(async (pw, err) => {
      try {
        await api('/api/f30/buy', { method: 'POST', body: { item_key: key, payPassword: pw } });
        toast('购买成功，已放入我的装扮'); reloadDress30();
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '购买装扮', amount_cents: localPrice > 0 ? localPrice : undefined, anchor: anchorEl || null });
  };
  window.dressEquip30 = async (slot, key) => {
    const r = await A('/api/f30/equip', { method: 'POST', body: { slot, item_key: key } });
    if (!r) return;
    toast(key ? '已装备 ✔' : '已卸下');
    if (slot === 'typing') delete equipCache30[me.id];
    reloadDress30();
  };
  /* ---- 搭配灵感 ---- */
  const BUNDLES30 = [
    { name: '樱序', desc: '樱花气泡 + 猫耳框 + 樱花粉字 + 樱花名片', shop: ['樱花·气泡皮肤·柔光', '猫耳·头像框·流光'], dress: ['font-sakura', 'card-sakura'] },
    { name: '星烬', desc: '曜夜气泡 + 鎏金框 + 机甲粗体 + 霓虹名片', shop: ['曜夜·气泡皮肤·柔光', '鎏金·头像框·流光'], dress: ['font-mecha', 'card-neon'] },
    { name: '青屿', desc: '薄荷气泡 + 冰晶框 + 薄荷字 + 森系名片', shop: ['薄荷·气泡皮肤·柔光', '冰晶·头像框·流光'], dress: ['font-mint', 'card-forest'] },
    { name: '岚月', desc: '星空气泡 + 星河框 + 星空字 + 银河名片', shop: ['星空·气泡皮肤·幻彩', '星河·头像框·幻彩'], dress: ['font-star', 'card-galaxy'] },
  ];
  /* 套装聊天预览小窗：对方/自己气泡 + 头像框 + 字体色示意，全部 CSS 画 */
  function bundlePrev30(b) {
    const { shopParts } = bundleParts30(b);
    const bub = shopParts.find(i => i.effect === 'bubble');
    const frm = shopParts.find(i => i.effect === 'frame');
    const fontIt = (D30.center.catalogs.font || []).find(x => x.key === b.dress[0]);
    const fseg = frm ? String(frm.name).split('·') : [];
    const pal = FRAME_PAL30[(fseg[0] || '').trim()] || ['#c9a24b', '#f3dfa0'];
    const av = (typeof me !== 'undefined' && me) ? avatarUrl(me.avatar, me.username) : '';
    const bubCss = bub ? `background:${bub.color}; color:${bubTextOf30(bub.color)};` : '';
    const fontCss = fontIt && fontIt.css ? (fontIt.css.gradient ? `background-image:${fontIt.css.gradient}; -webkit-background-clip:text; background-clip:text; color:transparent; font-weight:${fontIt.css.weight || 700};` : `color:${fontIt.css.color || 'inherit'}; font-weight:${fontIt.css.weight || 600};`) : '';
    return `<div class="bundle-prev30">
      <div class="bp-row"><span class="bp-av" style="background:rgba(127,127,127,.25);"><img src="${esc(av)}" alt=""></span><span class="bp-bub">这套装扮穿上就是这个感觉</span></div>
      <div class="bp-row me"><span class="bp-av" style="background:conic-gradient(from 210deg,${pal[0]},${pal[1]},${pal[0]});"><img src="${esc(av)}" alt=""></span><span class="bp-bub" style="${bubCss}"><span style="${fontCss}">你好呀，今天也要开心</span></span></div>
    </div>`;
  }
  function bundleParts30(b) {
    const allShop = [...(D30.shelves.bubble && D30.shelves.bubble.items || []), ...(D30.shelves.frame && D30.shelves.frame.items || []), ...(D30.shelves.entrance && D30.shelves.entrance.items || [])];
    const shopParts = b.shop.map(nm => allShop.find(i => i.name === nm)).filter(Boolean);
    const ownedKeys = new Set((D30.center && D30.center.owned) || []);
    const dressParts = b.dress.map(k => ({ key: k, owned: ownedKeys.has(k) }));
    return { shopParts, dressParts };
  }
  const CROWN_SVG30 = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#b08a2e" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M3 17.5 4.6 8l4.9 4.4L12 6l2.5 6.4L19.4 8 21 17.5Z"/><path d="M4.5 20.5h15"/></svg>';
  function recommendHtml30() {
    const c = D30.center;
    const bundles = BUNDLES30.map((b, idx) => {
      const { shopParts, dressParts } = bundleParts30(b);
      const missingShop = shopParts.filter(i => !i.owned);
      const missingDress = dressParts.filter(p => !p.owned);
      const missPrice = missingShop.reduce((s, i) => s + i.final_cents, 0)
        + missingDress.reduce((s, p) => { const it = [...c.catalogs.font, ...c.catalogs.card].find(x => x.key === p.key); return s + (it ? it.price_cents : 0); }, 0);
      const shelvesReady = ['bubble', 'frame', 'entrance'].every(cn => D30.shelves[cn]);
      const allOwned = shelvesReady && missPrice === 0;
      return `<div class="bundle30">${bundlePrev30(b)}<div style="font-weight:800; font-size:15.5px;">${esc(b.name)}</div>
        <div class="b-meta" style="margin:3px 0 8px;">${esc(b.desc)}</div>
        <div class="row" style="gap:8px;">
          ${allOwned ? `<button class="primary small" onclick="bundleApply30(${idx})">一键应用</button>`
            : !shelvesReady ? '<button class="ghost small" disabled>缺件价格加载中…</button>'
            : `<button class="primary small" onclick="bundleBuy30(${idx})">补齐购买 · ${yuan(missPrice)}</button><button class="ghost small" onclick="bundleApply30(${idx})">先应用已拥有的</button>`}
        </div></div>`;
    }).join('');
    const fxOn = localStorage.getItem('xc_dress_fx') !== '0';
    return `<div class="priv-card30"><div class="priv-t">${CROWN_SVG30} SVIP 专属装扮特权</div>
      <p class="priv-b">普通 / 稀有装扮免费领取；臻藏限定套装仅 SVIP 可解锁。含动态气泡、流光头像框、动态字体、鎏金名片与进群特效，新款装扮提前体验，全站鎏金 SVIP 标识，套装预览无广告。</p>
      <div class="priv-fx30"><span>装扮动态效果</span><button class="fxsw ${fxOn ? 'on' : ''}" aria-label="装扮动态效果开关" onclick="dressFxToggle30()"></button><span style="opacity:.7;">${fxOn ? '开' : '关'}</span></div>
      <button class="priv-anchor" onclick="document.getElementById('zcZone30').scrollIntoView({behavior:'smooth'})">查看臻藏套装 ›</button></div>
      <div id="zcZone30">${zcZoneHtml30()}</div>
      <div class="dress-sec30">搭配灵感（成套搭配，一键上身）</div>${bundles}
      <div class="dress-sec30">快速前往</div>
      <div class="row" style="gap:8px; flex-wrap:wrap;">
        <button class="ghost" onclick="dressTab30('bubble')">聊天气泡</button>
        <button class="ghost" onclick="dressTab30('frame')">头像框</button>
        <button class="ghost" onclick="dressTab30('font')">字体</button>
        <button class="ghost" onclick="dressTab30('card')">名片</button>
        <button class="ghost" onclick="dressTab30('entrance')">进群特效</button>
      </div>`;
  }
  window.dressFxToggle30 = () => {
    const off = localStorage.getItem('xc_dress_fx') !== '0';
    localStorage.setItem('xc_dress_fx', off ? '0' : '1');
    document.body.classList.toggle('dress-fx-off', off);
    renderDress30();
  };
  /* ---- SVIP 臻藏专区 ---- */
  function zcPrev30(i) {
    const av = (typeof me !== 'undefined' && me) ? avatarUrl(me.avatar, me.username) : '';
    if (i.slot === 'bubble') return `<div class="bub-stage"><span class="zc-bub-demo" style="--bub:${esc(i.color)}; --bub-tx:${esc(bubTextOf30(i.color))}">鎏金流光，就是这个效果</span></div>`;
    if (i.slot === 'frame') return `<div class="frame-stage"><span class="zc-frame-demo"><img src="${esc(av)}" alt=""></span></div>`;
    if (i.slot === 'font') return `<span class="zc-font-demo">小聊字体预览 Aa</span>`;
    if (i.slot === 'card') return `<span class="zc-card-demo" style="background:${i.css.background};"></span>`;
    if (i.slot === 'entrance') return fxPrev30({ name: i.name });
    return '';
  }
  function zcZoneHtml30() {
    const c = D30.center; const zc = c.zc || { bundles: [] };
    const eq = c.equipped || {};
    const cards = zc.bundles.map(b => {
      const ownedN = b.items.filter(i => i.owned).length;
      const allOwned = ownedN === b.items.length;
      const items = b.items.map(i => {
        const equipped = eq[i.slot] === i.key;
        const btn = equipped ? '<button class="ghost small" disabled>已装备</button>'
          : i.owned ? `<button class="primary small" data-xcarg1="${esc(i.slot)}" data-xcarg2="${esc(i.key)}" onclick="zcEquip30(this.dataset.xcarg1,this.dataset.xcarg2)">装备</button>`
          : c.is_svip ? `<button class="primary small" data-xcarg1="${esc(i.key)}" onclick="zcClaim30(this.dataset.xcarg1)">免费领取</button>`
          : `<button class="ghost small" onclick="zcLocked30()">SVIP 专属</button>`;
        return `<div class="dress-card30 zc-card30">${i.owned ? `<span class="dc-state ${equipped ? 'on' : 'own'}">${equipped ? '已装备' : '已拥有'}</span>` : ''}<div class="dress-prev30">${zcPrev30(i)}</div><div class="dc-nm">${esc(i.name)}</div>${btn}</div>`;
      }).join('');
      return `<div class="dress-sec30" style="display:flex; align-items:center; gap:8px;">${esc(b.name)} <span class="zc-tag30">SVIP 臻藏 · 限定不上架售卖</span></div>
        <p class="b-meta" style="margin:0 0 8px;">已拥有 ${ownedN} / ${b.items.length} 件${allOwned ? ' · 已集齐' : ''}</p>
        <div class="dress-grid30">${items}</div>
        <div class="row" style="gap:8px; margin-top:9px;">${allOwned ? `<button class="primary small" data-xcarg1="${esc(b.key)}" onclick="zcApplyBundle30(this.dataset.xcarg1)">一键应用整套</button>` : c.is_svip ? `<button class="primary small" data-xcarg1="${esc(b.key)}" onclick="zcClaimBundle30(this.dataset.xcarg1)">领取整套</button>` : `<button class="ghost small" onclick="zcLocked30()">SVIP 专属 · 开通后整套解锁</button>`}</div>`;
    }).join('');
    return `<div class="dress-sec30">SVIP 臻藏专区</div>${cards || '<p class="b-meta">臻藏目录加载中…</p>'}`;
  }
  window.zcLocked30 = () => {
    const go = () => { closeModal(); closeDress30(); if (typeof openMembership === 'function') openMembership(); else if (typeof openSvipF14 === 'function') openSvipF14(); };
    if (typeof openModal === 'function') openModal(`<h3>SVIP 专属臻藏</h3><p style="line-height:1.8;">该装扮为 SVIP 专属臻藏内容，无法单独购买，开通 SVIP 即可全部解锁。</p><div class="m-row"><button class="ghost" onclick="closeModal()">再看看</button><button class="primary" id="zcGoSvip30">开通 SVIP</button></div>`);
    else { toast('该装扮为 SVIP 专属臻藏内容，开通 SVIP 即可全部解锁'); return; }
    const b = $('zcGoSvip30'); if (b) b.onclick = go;
  };
  window.zcClaim30 = async key => {
    const r = await A('/api/f30/claim-zc', { method: 'POST', body: { item_key: key } });
    if (!r) return;
    toast('臻藏装扮已领取'); zcBurst30(); reloadDress30();
  };
  window.zcClaimBundle30 = async bk => {
    const r = await A('/api/f30/claim-zc', { method: 'POST', body: { bundle: bk } });
    if (!r) return;
    toast('臻藏套装已整套领取'); zcBurst30(); await reloadDress30(); zcApplyBundle30(bk);
  };
  window.zcEquip30 = async (slot, key) => {
    const r = await A('/api/f30/equip', { method: 'POST', body: { slot, item_key: key } });
    if (!r) return;
    if (r.bubbleColor) { localStorage.setItem('xc_diy_bme', r.bubbleColor); localStorage.setItem('xc_diy_bme_finish', 'cole'); if (typeof applyDiy === 'function') applyDiy(); }
    if (!key && slot === 'bubble') { localStorage.removeItem('xc_diy_bme'); if (typeof applyDiy === 'function') applyDiy(); }
    toast(key ? '臻藏装扮已装备' : '已卸下'); if (key) zcBurst30(); reloadDress30();
  };
  window.zcApplyBundle30 = async bk => {
    const zc = (D30.center.zc && D30.center.zc.bundles || []).find(b => b.key === bk);
    if (!zc) return;
    for (const i of zc.items) if (i.owned) await zcEquip30Silent30(i);
    toast('臻藏套装已整套应用'); zcBurst30(); reloadDress30();
  };
  async function zcEquip30Silent30(i) {
    const r = await A('/api/f30/equip', { method: 'POST', body: { slot: i.slot, item_key: i.key } });
    if (r && r.bubbleColor) { localStorage.setItem('xc_diy_bme', r.bubbleColor); localStorage.setItem('xc_diy_bme_finish', 'cole'); if (typeof applyDiy === 'function') applyDiy(); }
  }
  /* ---- 我的装扮（头部入口）：含「我的臻藏装扮」分组 ---- */
  function mineHtml30() {
    const c = D30.center; if (!c) return '';
    const eq = c.equipped || {};
    const zcOwned = ((c.zc && c.zc.items) || []).filter(i => i.owned);
    const zcCards = zcOwned.map(i => `<div class="dress-card30 zc-card30">${eq[i.slot] === i.key ? '<span class="dc-state on">已装备</span>' : '<span class="dc-state own">已拥有</span>'}<div class="dress-prev30">${zcPrev30(i)}</div><div class="dc-nm">${esc(i.name)}</div>${eq[i.slot] === i.key ? `<button class="ghost small" data-xcarg1="${esc(i.slot)}" onclick="zcEquip30(this.dataset.xcarg1,'')">卸下</button>` : `<button class="primary small" data-xcarg1="${esc(i.slot)}" data-xcarg2="${esc(i.key)}" onclick="zcEquip30(this.dataset.xcarg1,this.dataset.xcarg2)">装备</button>`}</div>`).join('');
    const dressOwned = [];
    for (const slot of ['font', 'card', 'typing', 'ringtone']) for (const i of (c.catalogs[slot] || [])) if (i.owned) dressOwned.push({ slot, i });
    const dressCards = dressOwned.map(({ slot, i }) => `<div class="dress-card30">${eq[slot] === i.key ? '<span class="dc-state on">已装备</span>' : '<span class="dc-state own">已拥有</span>'}<div class="dress-prev30">${dressPrev30(slot, i)}</div><div class="dc-nm">${esc(i.name)}</div>${eq[slot] === i.key ? `<button class="ghost small" data-xcarg1="${esc(slot)}" onclick="dressEquip30(this.dataset.xcarg1,'')">卸下</button>` : `<button class="primary small" data-xcarg1="${esc(slot)}" data-xcarg2="${esc(i.key)}" onclick="dressEquip30(this.dataset.xcarg1,this.dataset.xcarg2)">装备</button>`}</div>`).join('');
    const shopOwned = ((D30.inv && D30.inv.items) || []).filter(r => r.qty > 0);
    const shopList = shopOwned.length ? `<div class="dress-sec30">商城背包（${shopOwned.length} 件）</div><p class="b-meta" style="line-height:1.9;">${shopOwned.map(r => esc(r.icon + ' ' + r.name)).join(' · ')}</p><p class="b-meta">商城件请到对应页签（聊天气泡 / 头像框 / 进群特效）装备。</p>` : '';
    return `<div class="dress-sec30" style="margin-top:2px;">我的臻藏装扮</div>${zcOwned.length ? `<div class="dress-grid30">${zcCards}</div>` : '<p class="b-meta">还没有臻藏装扮。SVIP 可在推荐页臻藏专区整套领取。</p>'}
      <div class="dress-sec30">我拥有的装扮</div>${dressOwned.length ? `<div class="dress-grid30">${dressCards}</div>` : '<p class="b-meta">还没有字体 / 名片 / 输入状态 / 铃声装扮。</p>'}${shopList}`;
  }
  async function shopEquipApi30(item) {
    const d = await api('/api/shop/equip', { method: 'POST', body: { itemId: item.id } }).catch(() => null);
    if (!d) return;
    if (d.bubbleColor) { localStorage.setItem('xc_diy_bme', d.bubbleColor); localStorage.setItem('xc_diy_bme_finish', bubFinishOf30(item.name)); if (typeof applyDiy === 'function') applyDiy(); }
    if (d.value) { const m = await api('/api/auth/me').catch(() => null); if (m) { me = m; renderMe(); } }
  }
  window.bundleApply30 = async idx => {
    const b = BUNDLES30[idx];
    const { shopParts, dressParts } = bundleParts30(b);
    let done = 0; const missing = [];
    for (const p of dressParts) {
      if (!p.owned) { missing.push(p.key); continue; }
      const it = [...D30.center.catalogs.font, ...D30.center.catalogs.card, ...D30.center.catalogs.typing, ...D30.center.catalogs.ringtone].find(x => x.key === p.key);
      const slot = D30.center.catalogs.font.some(x => x.key === p.key) ? 'font' : 'card';
      await A('/api/f30/equip', { method: 'POST', body: { slot, item_key: p.key } }); done++;
    }
    for (const i of shopParts) {
      if (!i.owned) { missing.push(i.name); continue; }
      await shopEquipApi30(i); done++;
    }
    toast(done ? `已搭配上身 ${done} 件${missing.length ? '，还差：' + missing.join('、') : ' 🎉'}` : '这套里还没有你拥有的部件，先一键全买吧');
    reloadDress30();
  };
  window.bundleBuy30 = async idx => {
    const b = BUNDLES30[idx];
    const { shopParts, dressParts } = bundleParts30(b);
    const missingDress = dressParts.filter(p => !p.owned);
    const missingShop = shopParts.filter(i => !i.owned);
    if (!missingDress.length && !missingShop.length) { toast('缺件已买齐，正在上身…'); await reloadDress30(); bundleApply30(idx); return; }
    // (38·AC1) 套装缺件一键买齐：验密一次，同一密码走全部缺件（装扮 /f30/buy 与商城 /shop/buy 均已服务端验密）
    if (typeof payPasswordModal !== 'function') { toast('请到商城逐个购买缺的部件'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        for (const p of missingDress) await api('/api/f30/buy', { method: 'POST', body: { item_key: p.key, payPassword: pw } });
        for (const i of missingShop) await api('/api/shop/buy', { method: 'POST', body: { itemId: i.id, payPassword: pw } });
        toast('缺件已全部买齐，正在上身…');
        await reloadDress30();
        bundleApply30(idx);
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '一键买齐套装缺件' });
  };

  /* ================= 来电铃声（WebAudio 按装备铃声振铃） ================= */
  let ringCtx30 = null, ringTimer30 = null, ringNodes30 = [], ringStopAt30 = 0;
  function playToneSeq30(tone) {
    if (!tone || !tone.length) return 0;
    try {
      ringCtx30 = ringCtx30 || new (window.AudioContext || window.webkitAudioContext)();
      if (ringCtx30.state === 'suspended') ringCtx30.resume();
      const ctx = ringCtx30;
      let at = ctx.currentTime + 0.05;
      for (const n of tone) {
        const dur = (n.t || 200) / 1000;
        if (n.f > 0) {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = n.f;
          g.gain.setValueAtTime(0.0001, at);
          g.gain.exponentialRampToValueAtTime(0.22, at + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
          o.connect(g); g.connect(ctx.destination);
          o.start(at); o.stop(at + dur + 0.05);
          ringNodes30.push(o);
        }
        at += dur;
      }
      return (at - ctx.currentTime) * 1000;
    } catch { return 0; }
  }
  function startRing30() {
    stopRing30();
    if (window.__xcRingClaim1253 && !window.__xcRingClaim1253('f30')) return;
    ringStopAt30 = Date.now() + 30000; // 最多响 30 秒自动停
    const tone = window._myRingTone30 || [{ f: 440, t: 400 }, { f: 480, t: 400 }];
    const loop = () => {
      if (Date.now() > ringStopAt30) { stopRing30(); return; }
      const ms = playToneSeq30(tone) || 900;
      ringTimer30 = setTimeout(loop, ms + 350);
    };
    loop();
  }
  function stopRing30() {
    if (window.__xcRingRelease1253) window.__xcRingRelease1253('f30');
    if (ringTimer30) { clearTimeout(ringTimer30); ringTimer30 = null; }
    ringNodes30.forEach(o => { try { o.stop(); } catch {} });
    ringNodes30 = [];
  }
  window.stopRing30 = stopRing30;
  window.ringPreview30 = async key => {
    stopRing30();
    const c = D30.center || await A('/api/f30/center');
    const it = c && (c.catalogs.ringtone || []).find(i => i.key === key);
    if (it) playToneSeq30(it.tone);
  };
  // 接听/拒接/挂断时停铃（包装 f13 的通话按钮函数）
  ['acceptCallF13', 'rejectCallF13', 'hangupCallF13'].forEach(fn => {
    if (typeof window[fn] === 'function') {
      const orig = window[fn];
      window[fn] = function () { stopRing30(); return orig.apply(this, arguments); };
    }
  });

  /* ================= 消息字体渲染 / 资料卡名片背景 ================= */
  const _renderMsg30 = renderMsg;
  renderMsg = async function (m) {
    const row = await _renderMsg30(m);
    try {
      if (m && m.type === 'text' && row && row.querySelector) {
        let css = null;
        if (m.from_id === me.id) css = window._myFontCss30;
        else if (m.from_id) { const eq = await equipOf30(m.from_id); css = eq && eq.font ? eq.font.css : null; }
        if (css) {
          const bub = row.querySelector('.bubble');
          if (bub) applyFontCss30(bub, css);
          const nm = row.querySelector('.sender-name');
          if (nm) applyFontCss30(nm, css);
        }
      }
    } catch {}
    return row;
  };
  const _sp30 = showProfile;
  showProfile = async function (uid) {
    await _sp30(uid);
    try {
      const card = $('profileCard');
      if (!card) return;
      card.style.background = '';
      card.style.color = '';
      let css = null;
      if (uid === me.id) css = window._myCardCss30;
      else { const eq = await equipOf30(uid); css = eq && eq.card ? eq.card.css : null; }
      if (css && css.background) {
        card.style.background = css.background;
        if (css.dark) card.style.color = '#fff';
      }
    } catch {}
  };

  /* ================= socket 接线：趣味输入状态 / 进群特效 / 来电铃声 ================= */
  let typingTimer30 = null;
  function showTypingText30(text) {
    const el = $('chatSub'); if (!el) return;
    el.textContent = text;
    clearTimeout(typingTimer30);
    typingTimer30 = setTimeout(() => { el.textContent = ''; }, 2600);
  }
  function showEnterFx30(d) {
    const list = $('msgList'); if (!list) return;
    const b = document.createElement('div');
    b.className = 'enterfx30';
    const raw = String(d.entrance || '');
    const fxName = raw.replace(/^\S+\s+/, ''); // 去掉开头的图标，剩款式名（如「星尘·入场特效·初现」）
    b.innerHTML = fxBannerHtml30(fxName, `✨ <b>${esc(d.username || '')}</b> · ${esc(raw)} 入场`);
    list.appendChild(b);
    list.scrollTop = list.scrollHeight;
    setTimeout(() => { b.classList.add('fade'); setTimeout(() => b.remove(), 650); }, 3400);
  }
  const _cs30 = connectSocket;
  connectSocket = function () {
    _cs30();
    if (socket && socket.__xcRing30) return; if (socket) socket.__xcRing30 = true; /* 重连不重复注册防叠响 */
    socket.on('typing:private', ({ from, statusText }) => {
      if (statusText && currentChat && currentChat.kind === 'private' && currentChat.id === from) showTypingText30(statusText);
    });
    socket.on('typing:group', ({ groupId, from, statusText }) => {
      if (statusText && currentChat && currentChat.kind === 'group' && currentChat.id === groupId && from !== me.id) showTypingText30(statusText);
    });
    socket.on('group:enter-fx', d => {
      if (d && currentChat && currentChat.kind === 'group' && currentChat.id === d.groupId) showEnterFx30(d);
    });
    socket.on('call:invite', () => startRing30());
    socket.on('call:accept', () => stopRing30());
    socket.on('call:reject', () => stopRing30());
    socket.on('call:hangup', () => stopRing30());
  };
  const _oc30 = openChat;
  openChat = async function () {
    const r = await _oc30.apply(this, arguments);
    try {
      if (arguments[0] === 'group' && socket) socket.emit('group:enter-fx', { groupId: arguments[1] });
    } catch {}
    return r;
  };

  /* ================= 等级报告 ================= */
  window.openLevelReport30 = async () => {
    const r = await A('/api/f30/level-report');
    if (!r) return;
    const pd = r.podium || [];
    const pdOrder = [pd[1], pd[0], pd[2]].filter(Boolean);
    const pdCls = p => p === pd[0] ? 'first' : p === pd[1] ? 'second' : 'third';
    const podium = pd.length ? `<div class="podium30">${pdOrder.map(p => `<div class="pd ${pdCls(p)}">
      <div style="font-size:19px;">${p === pd[0] ? '👑' : ''}</div>
      <img src="${avatarUrl(p.avatar, p.username)}"><div style="font-weight:700; margin-top:3px; font-size:13px;">${esc(p.username)}${p.is_me ? '（我）' : ''}</div>
      <div class="b-meta">${mascotIc20(p.mascot.emoji, 12)} Lv.${p.level}</div><div class="pd-bar">${pd.indexOf(p) + 1}</div></div>`).join('')}</div>` : '';
    const rows = (r.friends || []).map((f, i) => `<div style="display:flex; align-items:center; gap:9px; padding:6px 0; border-bottom:1px solid rgba(127,127,127,.12); ${f.is_me ? 'background:linear-gradient(90deg,rgba(245,158,11,.13),transparent); border-radius:8px; padding-left:6px;' : ''}">
      <span style="width:22px; text-align:center; font-weight:700; color:${i < 3 ? '#d97706' : 'var(--muted,#888)'};">${i + 1}</span>
      <img src="${avatarUrl(f.avatar, f.username)}" style="width:30px; height:30px; border-radius:50%; object-fit:cover;">
      <span style="flex:1;">${esc(f.username)}${f.is_me ? '（我）' : ''}</span>
      <span>${mascotIc20(f.mascot.emoji, 13)} Lv.${f.level}</span>
      ${f.is_me ? '<button class="ghost small" onclick="closeModal(); openLevel29();">去加速 ›</button>' : ''}</div>`).join('');
    openModal(`<h3>📊 等级报告</h3>
      <div style="text-align:center; padding:4px 0;">
        <div style="color:var(--gold,#b8860b); line-height:1;">${mascotIc20(r.mascot.emoji, 50)}</div>
        <div style="font-size:23px; font-weight:800;">Lv.${r.level} · ${esc(r.mascot.name)}</div>
        <div class="b-meta">成长值 ${r.growth}${r.level >= 100 ? ' · 已满级 🔥' : ` · 距 Lv.${r.level + 1} 还差 ${r.next_need}（按每日登录成长估约 ${r.growth_detail.est_days} 天）`}</div>
      </div>
      <div class="rep-grid30">
        <div class="rep-cell30"><b>${r.reg_days}</b><span>注册天数</span></div>
        <div class="rep-cell30"><b>${r.login_streak}</b><span>连续登录（天）</span></div>
        <div class="rep-cell30"><b>${r.login_days_total}</b><span>累计登录（天）</span></div>
        <div class="rep-cell30"><b>${r.friend_rank} / ${r.friend_total}</b><span>好友排名</span></div>
        <div class="rep-cell30"><b>×${r.accel.vip_daily_mult}</b><span>每日登录倍率</span></div>
        <div class="rep-cell30"><b>${r.accel.boost_active ? '×' + r.accel.boost_mult : '未生效'}</b><span>加速包倍增</span></div>
      </div>
      <p class="b-meta" style="line-height:1.7;">${esc(r.accel.note)}</p>
      <div class="lz-sec-t" style="font-weight:700;">🏆 等级排名（好友 + 我）</div>
      ${podium}<div>${rows || '<p class="b-meta">暂无好友数据。</p>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal(); openLevel29();">🏅 成长等级 / 买加速包</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  /* ================= 存储清理 ================= */
  const ST30 = { kind: '', sel: new Set() };
  window.openStorage30 = async () => {
    const s = await A('/api/f30/storage/me');
    if (!s) return;
    const pct = s.quota ? Math.min(100, Math.round(s.used / s.quota * 100)) : 0;
    const bars = Object.entries(s.by_kind).map(([k, v]) => {
      const p = s.used ? Math.round(v.bytes / s.used * 100) : 0;
      const color = { image: '#38bdf8', video: '#f43f5e', audio: '#f59e0b', file: '#8b5cf6' }[k];
      return `<div style="font-size:13px;">${s.labels[k]} · ${v.count} 个 · ${fmtBytes(v.bytes)}（${p}%）</div><div class="stor-bar30"><i style="width:${p}%; background:${color};"></i></div>`;
    }).join('');
    openModal(`<h3>💾 我的文件清理（旧版）</h3>
      <div style="font-size:15px;">已用 <b style="font-size:19px; color:#0F8FE0;">${fmtBytes(s.used)}</b> / 配额 ${fmtBytes(s.quota)}（${pct}%）</div>
      <div class="b-meta" style="margin:3px 0 9px;">剩余 ${fmtBytes(s.remaining)}${s.override != null ? ' · 管理员单独配额' : (s.tiers ? ' · 普通 ' + fmtBytes(s.tiers.normal) + ' / VIP ' + fmtBytes(s.tiers.vip) + ' / SVIP ' + fmtBytes(s.tiers.svip) : '')}。删除后不可恢复，聊天里引用着的文件不会被误删。</div>
      ${bars}
      <div class="lz-sec-t" style="font-weight:700;">🧹 清理我的上传文件</div>
      <div class="row" style="gap:7px; flex-wrap:wrap; margin:7px 0;">
        ${['', 'image', 'video', 'audio', 'file'].map(k => `<button class="ghost small" data-xcarg1="${esc(k)}" onclick="storageKind30(this.dataset.xcarg1)">${k === '' ? '全部' : s.labels[k]}</button>`).join('')}
        <button class="ghost small" onclick="storageDelSel30()">删除所选</button>
        <button class="ghost small" onclick="storageClearKind30()">按分类一键清</button>
      </div>
      <div id="storageFiles30" style="max-height:34vh; overflow-y:auto;"></div>
      <div class="lz-sec-t" style="font-weight:700;">📱 本地与聊天记录</div>
      <div class="row" style="gap:7px; flex-wrap:wrap; margin-top:7px;">
        <button class="ghost" onclick="clearLocalCache30()">清理本地缓存</button>
        <button class="ghost" onclick="closeModal(); openRestore28();">🗂 聊天记录清空 / 恢复</button>
      </div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    loadStorageFiles30();
  };
  async function loadStorageFiles30() {
    const box = $('storageFiles30'); if (!box) return;
    const d = await A('/api/f30/storage/files?size=60' + (ST30.kind ? '&kind=' + ST30.kind : ''));
    if (!d) return;
    box.innerHTML = (d.list || []).map(f => `<label class="stor-file30">
      <input type="checkbox" ${ST30.sel.has(f.id) ? 'checked' : ''} onchange="storageToggle30(${f.id}, this.checked)">
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${{ image: '🖼', video: '🎬', audio: '🎵', file: '📎' }[f.kind]} ${esc(f.name)}</span>
      <span class="b-meta">${fmtBytes(f.size)} · ${new Date(f.created_at).toLocaleDateString()}</span></label>`).join('')
      || '<div class="empty-tip">没有文件</div>';
  }
  window.storageKind30 = k => { ST30.kind = k; ST30.sel.clear(); loadStorageFiles30(); };
  window.storageToggle30 = (id, on) => { on ? ST30.sel.add(id) : ST30.sel.delete(id); };
  window.storageDelSel30 = async () => {
    if (!ST30.sel.size) { toast('先勾选要删除的文件'); return; }
    if (!await uiConfirm(`确定删除所选 ${ST30.sel.size} 个文件？删除后不可恢复。`)) return;
    const r = await A('/api/f30/storage/delete', { method: 'POST', body: { ledger_ids: [...ST30.sel] } });
    if (!r) return;
    ST30.sel.clear();
    toast(`已释放 ${fmtBytes(r.freed_bytes)} 空间 🧹`);
    openStorage30();
  };
  window.storageClearKind30 = async () => {
    if (!ST30.kind) { toast('先点上面一个分类（图片/视频/语音/文件），再一键清该类'); return; }
    if (!await uiConfirm('确定清空该分类下你的全部上传文件？删除后不可恢复。')) return;
    const r = await A('/api/f30/storage/delete', { method: 'POST', body: { all_kind: ST30.kind } });
    if (!r) return;
    ST30.sel.clear();
    toast(`已释放 ${fmtBytes(r.freed_bytes)} 空间 🧹`);
    openStorage30();
  };
  window.clearLocalCache30 = async () => {
    let cacheN = 0, lsN = 0;
    try { if (window.caches) { const ks = await caches.keys(); for (const k of ks) { await caches.delete(k); cacheN++; } } } catch {}
    try {
      const rm = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && !k.startsWith('xc_')) rm.push(k); }
      rm.forEach(k => { localStorage.removeItem(k); lsN++; });
    } catch {}
    toast(`本地缓存已清理（${cacheN} 个缓存仓 + ${lsN} 个临时键），登录与设置未受影响 ✔`);
  };

  /* ================= 入口：工具箱 + 发现宫格 + 我的页 ================= */
  const _ot30 = openTools;
  openTools = function () {
    _ot30();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const mk = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    mk('🎨 装扮中心', () => { closeModal(); openDress30(); });
    mk('📊 等级报告', () => { closeModal(); openLevelReport30(); });
    mk('💾 我的文件清理（旧版）', () => { closeModal(); openStorage30(); });
  };
  setInterval(() => {
    /* (38·AF) 删个性装扮 emoji 重复格注入：hub34 增值装扮区已有 IC20 正式入口；
       该注入每轮往网格追加一格，清扫器又删——与 f24/f25/f27/f29 同源的加删拉锯。 */
    /* 装扮去重：我的页静态「装扮中心」为唯一入口，不再注入第二行 */
    // 登录后拉一次我的装备（字体/名片/铃声渲染用）
    if (typeof me !== 'undefined' && me && !window._dressLoaded30) { window._dressLoaded30 = true; refreshMyDress30(); }
  }, 1200);
})();
