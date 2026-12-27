/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f28 前端：聊天记录恢复入口 / 快刷（独立视频板块）/ 作者主页 / 创作者中心 /
   评论升级（动图·Live·@·红包·抽奖·弹幕）/ 发布增强（封面·配乐·合拍·低码率版） */
(function () {
  const $ = id => document.getElementById(id);
  const A = async (p, o) => { try { return await api(p, o); } catch (e) { toast(e.message || '操作失败'); return null; } };
  const style = document.createElement('style');
  style.textContent = `
  .kq-layer{position:fixed; inset:0; background:#000; z-index:300; display:flex; flex-direction:column; color:#fff;}
  .kq-layer.hidden{display:none;}
  .kq-top{position:absolute; top:0; left:0; right:0; z-index:5; display:flex; align-items:center; gap:8px; padding:calc(10px + env(safe-area-inset-top)) 10px 8px; background:linear-gradient(rgba(0,0,0,.45),transparent);}
  .kq-top .kq-back{font-size:22px; background:none; border:none; color:#fff; cursor:pointer; min-width:40px; min-height:40px; flex:0 0 auto; display:flex; align-items:center; justify-content:center;}
  .kq-tabs{display:flex; gap:16px; margin:0 auto; flex:1 1 auto; min-width:0; overflow-x:auto; scrollbar-width:none; -webkit-overflow-scrolling:touch;}
  .kq-tabs::-webkit-scrollbar{display:none;}
  .kq-tabs button{background:none; border:none; color:rgba(255,255,255,.65); font-size:16px; cursor:pointer; padding:4px 2px; flex:0 0 auto; white-space:nowrap;}
  #kqWatchInfo:empty{display:none;}
  .kq-tabs button.on{color:#fff; font-weight:700; border-bottom:2.5px solid #fff;}
  /* (22) 分页器：feed 不再原生滚动，3 节点窗口 + transform 吸附，杜绝 scroll-snap 卡半格 */
  .kq-feed{flex:1; position:relative; overflow:hidden; touch-action:none; background:#000;}
  .kq-item{position:absolute; inset:0; background:#000; overflow:hidden; will-change:transform;}
  .kq-item video{width:100%; height:100%; object-fit:contain; background:#000;}
  .kq-item .kq-coverimg{width:100%; height:100%; object-fit:cover;}
  .kq-adbadge{position:absolute; top:64px; left:12px; background:rgba(0,0,0,.55); color:#ffd76a; font-size:11.5px; padding:2.5px 8px; border-radius:5px; z-index:4;}
  .kq-livebadge{position:absolute; top:64px; left:12px; background:#fe2c55; color:#fff; font-size:12px; padding:3px 9px; border-radius:5px; z-index:4; cursor:pointer;}
  .kq-rail{position:absolute; right:8px; bottom:150px; z-index:4; display:flex; flex-direction:column; align-items:center; gap:16px;}
  .kq-rail .kq-act{display:flex; flex-direction:column; align-items:center; gap:2px; background:none; border:none; color:#fff; font-size:12px; cursor:pointer; text-shadow:0 1px 3px rgba(0,0,0,.6);}
  .kq-rail .kq-act .ic{font-size:29px; line-height:1; filter:drop-shadow(0 1px 3px rgba(0,0,0,.5));}
  .kq-rail .kq-act.liked .ic{color:#fe2c55;}
  .kq-rail .kq-av{width:46px; height:46px; border-radius:50%; border:2px solid #fff; object-fit:cover; cursor:pointer;}
  .kq-rail .kq-follow{margin-top:-14px; background:#fe2c55; color:#fff; border:none; width:19px; height:19px; border-radius:50%; font-size:14px; line-height:1; cursor:pointer; z-index:2;}
  .kq-meta{position:absolute; left:12px; right:78px; bottom:calc(72px + env(safe-area-inset-bottom)); z-index:4; text-shadow:0 1px 3px rgba(0,0,0,.65);}
  .kq-meta .kq-author{font-size:16.5px; font-weight:700; margin-bottom:5px; cursor:pointer;}
  .kq-meta .kq-content{font-size:14px; line-height:1.5; white-space:pre-wrap; word-break:break-word;}
  .kq-meta .kq-tag{color:#ffd76a; cursor:pointer;}
  .kq-meta .kq-music{font-size:12.5px; margin-top:5px; opacity:.92;}
  .kq-meta .kq-duet{font-size:12.5px; margin-top:4px; color:#aee2ff; cursor:pointer;}
  .kq-dm{position:absolute; inset:0; overflow:hidden; pointer-events:none; z-index:3;}
  .kq-dm-item{position:absolute; left:0; white-space:nowrap; color:#fff; font-size:15px; text-shadow:0 1px 2px rgba(0,0,0,.8); will-change:transform;}
  .kq-fx{position:absolute; inset:0; overflow:hidden; pointer-events:none; z-index:6;}
  @keyframes kqheart{0%{transform:scale(.4) rotate(var(--tilt,0deg)); opacity:1;} 55%{transform:scale(1.22) rotate(var(--tilt,0deg));} 100%{transform:scale(1.55) translateY(-52px) rotate(var(--tilt,0deg)); opacity:0;}}
  .kq-heart{position:absolute; color:#fe2c55; pointer-events:none; animation:kqheart .8s ease-out forwards; line-height:1;}
  @keyframes kqpop{0%{transform:scale(1);} 40%{transform:scale(1.35);} 100%{transform:scale(1);}}
  .kq-act.kq-pop .ic{animation:kqpop .32s ease-out;}
  /* 清屏只作用于外围层（顶部频道栏/底部条）：右侧动作栏与作者文案常显（用户点名） */
  .kq-clean .kq-livebadge{opacity:0; pointer-events:none; transition:opacity .25s;}
  /* 底部栏：相关搜索细玻璃条 + 发布钮同一行分层排布，永不重叠 */
  .kq-bottombar{position:absolute; left:0; right:0; bottom:0; z-index:5; display:flex; align-items:center; gap:10px; padding:8px 14px calc(10px + env(safe-area-inset-bottom)); background:linear-gradient(transparent,rgba(0,0,0,.42)); transition:opacity .35s;}
  /* (22) feed 层去掉 backdrop-filter（滑动时逐帧重算模糊是掉帧元凶），只留静态半透明遮罩色 */
  .kq-relatedbar{flex:0 1 auto; max-width:62%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; background:rgba(30,32,38,.55); border:1px solid rgba(255,255,255,.25); color:#fff; font-size:12.5px; padding:7px 12px; border-radius:999px; cursor:pointer; min-height:36px;}
  .kq-relatedbar.hidden{display:none;}
  .kq-bb-spacer{flex:1;}
  .kq-plus{position:static; flex:none; width:46px; height:46px; border-radius:50%; border:2px solid rgba(255,255,255,.85); background:linear-gradient(135deg,#fe2c55,#ff7a45); color:#fff; font-size:26px; line-height:1; cursor:pointer; box-shadow:0 4px 14px rgba(254,44,85,.45);}
  /* 沉浸：3 秒无操作只淡出外围控件（顶部频道栏 + 底部搜索条）；右侧动作栏（头像/点赞+数/评论+数/收藏/分享）与作者文案常显 */
  .kq-top,.kq-rail,.kq-meta,.kq-livebadge{transition:opacity .35s;}
  .kq-layer.kq-idle .kq-top,.kq-layer.kq-idle .kq-bottombar,.kq-layer.kq-idle .kq-livebadge{opacity:0; pointer-events:none;}
  .kq-layer.kq-cleanmode .kq-top,.kq-layer.kq-cleanmode .kq-bottombar{opacity:0; pointer-events:none;}
  /* 长按设置面板 */
  .kq-sheet{position:absolute; inset:0; z-index:30;}
  .kq-sheet.hidden{display:none;}
  .kq-sheet-mask{position:absolute; inset:0; background:rgba(0,0,0,.35);}
  .kq-sheet-card{position:absolute; left:0; right:0; bottom:0; background:rgba(28,28,32,.92); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px); border-radius:20px 20px 0 0; padding:10px 18px calc(16px + env(safe-area-inset-bottom)); color:#fff; animation:kqsheetup .26s cubic-bezier(.32,.9,.35,1);}
  @keyframes kqsheetup{from{transform:translateY(40px); opacity:.4;} to{transform:none; opacity:1;}}
  .kq-sheet-grip{width:38px; height:4.5px; border-radius:3px; background:rgba(255,255,255,.35); margin:2px auto 12px;}
  .kq-set-row{display:flex; align-items:center; justify-content:space-between; gap:12px; padding:11px 0; border-bottom:1px solid rgba(255,255,255,.08); font-size:15px;}
  .kq-seg{display:flex; background:rgba(255,255,255,.12); border-radius:10px; padding:2px;}
  .kq-seg button{background:none; border:none; color:rgba(255,255,255,.75); font-size:13.5px; padding:6px 12px; border-radius:8px; cursor:pointer; min-height:34px;}
  .kq-seg button.on{background:#fff; color:#111; font-weight:600;}
  .kq-switch{width:47px; height:28px; border-radius:999px; border:none; background:rgba(255,255,255,.25); position:relative; cursor:pointer; flex:none; padding:0;}
  .kq-switch i{position:absolute; top:2px; left:2px; width:24px; height:24px; border-radius:50%; background:#fff; transition:left .2s;}
  .kq-switch.on{background:#34c759;}
  .kq-switch.on i{left:21px;}
  .kq-sheet-wide{display:block; width:100%; margin-top:12px; background:rgba(255,255,255,.1); color:#fff; border:none; border-radius:12px; padding:13px; font-size:15px; cursor:pointer; min-height:48px;}
  /* 搜索页 */
  .kq-search{position:absolute; inset:0; z-index:25; background:var(--bg,#f5f5f7); color:var(--text,#111); display:flex; flex-direction:column;}
  .kq-search.hidden{display:none;}
  .kq-s-head{display:flex; align-items:center; gap:9px; padding:calc(10px + env(safe-area-inset-top)) 12px 10px; background:var(--panel,#fff); border-bottom:1px solid var(--border,#eee);}
  .kq-s-head .kq-back{background:none; border:none; font-size:22px; color:var(--text,#111); width:40px; height:40px; cursor:pointer;}
  .kq-s-head input{flex:1; height:40px; border-radius:999px; border:1px solid var(--border,#ddd); padding:0 14px; font-size:15px; background:var(--bg,#f5f5f7); color:var(--text,#111);}
  .kq-s-go{background:#fe2c55; color:#fff; border:none; border-radius:999px; padding:0 16px; height:40px; font-size:14.5px; cursor:pointer;}
  .kq-s-body{flex:1; overflow-y:auto; padding:10px 12px;}
  .kq-s-tip{text-align:center; color:var(--muted,#888); padding:44px 0; font-size:14px;}
  .kq-s-sec{font-weight:700; font-size:15px; margin:12px 2px 8px;}
  .kq-s-author{display:flex; align-items:center; gap:10px; background:var(--panel,#fff); border-radius:12px; padding:10px 12px; margin-bottom:8px; cursor:pointer;}
  .kq-s-author img{width:44px; height:44px; border-radius:50%; object-fit:cover;}
  .kq-s-author .grow{flex:1;} .kq-s-author .grow div{font-size:12px; color:var(--muted,#888);}
  .kq-s-work{display:flex; gap:11px; background:var(--panel,#fff); border-radius:12px; padding:9px; margin-bottom:8px; cursor:pointer; align-items:center;}
  .kq-s-work img{width:62px; height:82px; border-radius:8px; object-fit:cover; background:#222; flex:none;}
  .kq-s-work-meta{display:flex; flex-direction:column; gap:4px; min-width:0;}
  .kq-s-work-meta b{font-size:14.5px; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;}
  .kq-s-work-meta span{font-size:12px; color:var(--muted,#888);}
  /* 评论区新件 */
  .kq-d-x{background:none; border:none; font-size:17px; width:44px; height:44px; cursor:pointer; color:var(--text,#111);}
  .kq-tool-btn{background:none; border:none; font-size:21px; width:40px; height:40px; cursor:pointer;}
  .kq-tool-chip{background:var(--bg,#f0f0f3); border:1px solid var(--border,#e4e4e8); color:var(--text,#111); border-radius:999px; padding:7px 12px; font-size:12.5px; cursor:pointer; min-height:34px;}
  .kq-tool-chip.on{background:#fe2c55; border-color:#fe2c55; color:#fff;}
  .kq-packet-form{display:flex; gap:6px; flex-wrap:wrap; margin-bottom:7px;}
  .kq-packet-form input{flex:1; min-width:96px;}
  .kq-packet-form.hidden{display:none;}
  .kq-reply-chip{display:inline-flex; align-items:center; gap:6px; background:#eef4ff; color:#1668dc; border-radius:999px; padding:4px 10px; font-size:12.5px; margin-bottom:6px;}
  .kq-reply-chip a{color:#1668dc; text-decoration:none;}
  .kq-emoji-panel{border-top:1px solid var(--border,#eee); margin-top:8px; padding-top:6px; max-height:238px; overflow-y:auto;}
  .kq-emoji-sec{font-size:12px; color:var(--muted,#888); margin:6px 2px 4px;}
  .kq-emoji-grid{display:grid; grid-template-columns:repeat(8,1fr); gap:2px;}
  .kq-emoji-cell{background:none; border:none; font-size:23px; height:42px; cursor:pointer; border-radius:9px;}
  .kq-emoji-cell:active{background:var(--bg,#eee);}
  .kq-aswork{display:flex; align-items:center; justify-content:space-between; padding:10px 2px 2px; font-size:14px; cursor:pointer;}
  .kq-cmt-side{display:flex; flex-direction:column; align-items:center; gap:7px; padding-top:2px;}
  .kq-like-btn,.kq-dislike-btn{background:none; border:none; cursor:pointer; display:flex; flex-direction:column; align-items:center; font-size:15px; color:var(--muted,#999); min-width:40px; min-height:40px; padding:2px;}
  .kq-like-btn span,.kq-dislike-btn span{font-size:11px;}
  .kq-like-btn.liked{color:#fe2c55;}
  .kq-dislike-btn{font-size:12px;}
  .kq-dislike-btn.on{color:#111; font-weight:700;}
  .kq-cmt-meta{display:flex; gap:12px; align-items:center; margin-top:4px; font-size:12px; color:var(--muted,#999);}
  .kq-cmt-meta a{color:var(--muted,#888); text-decoration:none;}
  .kq-author-badge{background:#fe2c55; color:#fff; font-size:10px; border-radius:4px; padding:1px 5px; margin-left:5px; vertical-align:1px;}
  .kq-at{color:#0F8FE0;}
  .kq-replies{margin-top:6px;}
  .kq-reply{border-bottom:none; padding:6px 0 2px;}
  .kq-reply img.av.sm{width:26px; height:26px;}
  .kq-expand{background:none; border:none; color:#0F8FE0; font-size:12.5px; cursor:pointer; padding:6px 0; min-height:32px;}
  .kq-live-wrap{position:relative; display:inline-block; margin-top:4px; cursor:pointer;}
  .kq-live-wrap .kq-live-vid{position:absolute; inset:0; width:100%; height:100%; object-fit:cover; border-radius:9px; opacity:0; pointer-events:none;}
  .kq-live-wrap.playing .kq-live-vid{opacity:1;}
  .kq-live-wrap.playing img.cmt-media{opacity:0;}
  .kq-live-tag{position:absolute; top:6px; left:6px; background:rgba(0,0,0,.55); color:#fff; font-size:10.5px; padding:1px 6px; border-radius:4px; z-index:2;}
  .kq-live-hint{position:absolute; bottom:6px; left:6px; background:rgba(0,0,0,.45); color:#fff; font-size:10.5px; padding:1px 6px; border-radius:4px;}
  .kq-packet{display:flex; align-items:center; gap:9px;}
  .kq-packet-ic{font-size:24px;}
  .kq-packet .grow{flex:1;} .kq-packet .grow b{font-size:14px;} .kq-packet .pkt-state{font-size:11.5px; opacity:.92;}
  .kq-packet-go{background:rgba(255,255,255,.25); border-radius:999px; padding:4px 12px; font-size:13px; font-weight:700;}
  .kq-drawer{position:absolute; left:0; right:0; bottom:0; max-height:72%; max-height:72dvh; background:var(--panel,#fff); color:var(--text,#111); z-index:8; border-radius:16px 16px 0 0; display:flex; flex-direction:column; transform:translateY(105%); transition:transform .34s cubic-bezier(.32,.9,.35,1); will-change:transform; }
  /* (37·I8) 评论行渲染跳过：长列表滚动不逐行布局/绘制，输入区用 dvh 与安全区避免被键盘顶飞 */
  .kq-drawer .kq-cmt{content-visibility:auto; contain-intrinsic-size:auto 68px;}
  .kq-drawer .kq-d-input{padding-bottom:env(safe-area-inset-bottom);}
  .kq-drawer.open{transform:translateY(0);}
  /* 正式版融合：顶部细条提示 / 播放进度条 / 旋转唱片 / 评论拖拽条与排序 / 乐观评论失败态 / 收藏填充 */
  .kq-tip{position:absolute; top:calc(52px + env(safe-area-inset-top, 0px)); left:50%; transform:translateX(-50%); z-index:30; background:rgba(20,22,28,.88); color:#fff; font-size:12.5px; padding:6px 14px; border-radius:999px; opacity:0; pointer-events:none; transition:opacity .25s; white-space:nowrap; max-width:92%; overflow:hidden; text-overflow:ellipsis;}
  .kq-tip.show{opacity:1;}
  .kq-tip.retry{pointer-events:auto; cursor:pointer;}
  .kq-progress{position:absolute; left:0; right:0; bottom:0; height:28px; z-index:9; touch-action:none; cursor:pointer; -webkit-tap-highlight-color:transparent;}
  .kq-progress::before{content:''; position:absolute; left:0; right:0; bottom:0; height:3px; background:rgba(255,255,255,.3);}
  .kq-progress i{display:block; position:absolute; left:0; bottom:0; height:3px; width:0; background:#fe2c55;}
  .kq-progress .kq-knob{position:absolute; bottom:-4.5px; width:12px; height:12px; margin-left:-6px; border-radius:50%; background:#fe2c55; box-shadow:0 1px 5px rgba(0,0,0,.45); opacity:0; transition:opacity .15s, transform .15s; pointer-events:none;}
  .kq-progress.seeking::before{height:5px;}
  .kq-progress.seeking i{height:5px;}
  .kq-progress.seeking .kq-knob{opacity:1; transform:scale(1.35);}
  .kq-seektime{position:absolute; bottom:44px; left:50%; transform:translateX(-50%); z-index:10; background:rgba(0,0,0,.68); color:#fff; font-size:15px; font-variant-numeric:tabular-nums; padding:6px 14px; border-radius:999px; opacity:0; pointer-events:none; transition:opacity .15s; white-space:nowrap;}
  .kq-seektime.show{opacity:1;}
  .kq-pauseic{position:absolute; left:50%; top:50%; transform:translate(-50%,-50%) scale(.85); z-index:8; width:72px; height:72px; border-radius:50%; background:rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; opacity:0; pointer-events:none; transition:opacity .18s, transform .18s;}
  .kq-pauseic.show{opacity:1; transform:translate(-50%,-50%) scale(1);}
  .kq-pauseic svg{width:34px; height:34px; fill:#fff;}
  .kq-disc{width:44px; height:44px; border-radius:50%; border:none; cursor:pointer; flex:none; background:radial-gradient(circle at 50% 50%, #444 0 18%, #181818 19% 68%, #333 69% 100%); color:#fff; font-size:17px; display:flex; align-items:center; justify-content:center; animation:kqspin 7s linear infinite; box-shadow:0 2px 8px rgba(0,0,0,.35);}
  .kq-disc.paused{animation-play-state:paused;}
  @keyframes kqspin{to{transform:rotate(360deg);}}
  .kq-act.faved .ic{color:#ffd166; text-shadow:0 0 10px rgba(255,209,102,.65);}
  .kq-act.fav-pop .ic{animation:kqpop .5s cubic-bezier(.34,1.56,.64,1);}
  @keyframes kqpop{0%{transform:scale(1);}40%{transform:scale(1.45);}100%{transform:scale(1);}}
  .kq-grip{width:38px; height:4.5px; border-radius:99px; background:var(--border2,#ccc); margin:7px auto 0; flex:none; touch-action:none; cursor:grab;}
  .kq-sort{display:flex; gap:6px; align-items:center;}
  .kq-sort button{background:var(--panel2,#f0f0f2); border:1px solid var(--border,#eee); color:var(--muted,#888); font-size:12px; border-radius:999px; padding:3px 11px; cursor:pointer; min-height:28px;}
  .kq-sort button.on{background:#111; color:#fff; border-color:#111; font-weight:600;}
  .kq-cmt.kq-opt{opacity:.75;}
  .kq-cmt.kq-fail .ct{color:#fa5151;}
  .kq-cmt .kq-fail-tag{color:#fa5151; font-size:11.5px; cursor:pointer;}
  .kq-drawer .kq-d-head{padding:11px 14px; font-weight:700; display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border,#eee);}
  .kq-drawer .kq-d-list{overflow-y:auto; padding:8px 14px; flex:1;}
  .kq-cmt{display:flex; gap:9px; padding:8px 0; border-bottom:1px solid rgba(127,127,127,.12);}
  .kq-cmt img.av{width:34px; height:34px; border-radius:50%; object-fit:cover;}
  .kq-cmt .nm{font-size:12.5px; color:var(--muted,#888);}
  .kq-cmt .ct{font-size:14px; line-height:1.5; word-break:break-word;}
  .kq-cmt .cmt-media{max-width:190px; border-radius:9px; margin-top:4px; display:block;}
  .kq-god{background:linear-gradient(90deg,#f59e0b,#f43f5e); color:#fff; font-size:10.5px; border-radius:4px; padding:1px 5px; margin-left:5px; vertical-align:1px;}
  .kq-packet{background:linear-gradient(135deg,#f43f5e,#f59e0b); color:#fff; border-radius:11px; padding:9px 12px; margin-top:5px; cursor:pointer; max-width:230px;}
  .kq-packet.done{filter:grayscale(.55); opacity:.75;}
  .kq-d-input{border-top:1px solid var(--border,#eee); padding:8px 10px calc(8px + env(safe-area-inset-bottom));}
  .kq-d-input .row1{display:flex; gap:7px; align-items:center;}
  .kq-d-input input[type=text]{flex:1;}
  .kq-d-input .tools{display:flex; gap:6px; margin-top:7px; flex-wrap:wrap;}
  .kq-d-input .tools button{font-size:12px;}
  .kq-sheet-layer{position:fixed; inset:0; background:var(--bg,#f5f5f7); z-index:290; overflow-y:auto; color:var(--text,#111);}
  .kq-sheet-layer.hidden{display:none;}
  .kq-sheet-head{position:sticky; top:0; background:var(--panel,#fff); z-index:2; display:flex; align-items:center; gap:10px; padding:calc(10px + env(safe-area-inset-top)) 14px 10px; border-bottom:1px solid var(--border,#eee);}
  .kq-sheet-head button{background:none; border:none; font-size:20px; cursor:pointer; color:var(--text,#111); min-width:40px; min-height:40px; margin:-8px 0 -8px -8px;}
  .kq-grid3{display:grid; grid-template-columns:repeat(3,1fr); gap:2px; padding:2px;}
  .kq-grid3 .cell{position:relative; aspect-ratio:3/4; background:#222; overflow:hidden; cursor:pointer;}
  .kq-grid3 .cell img{width:100%; height:100%; object-fit:cover;}
  .kq-grid3 .cell .pl{position:absolute; left:6px; bottom:5px; color:#fff; font-size:12px; text-shadow:0 1px 2px rgba(0,0,0,.7);}
  .kq-grid3 .cell .pin{position:absolute; top:5px; left:5px; background:#f59e0b; color:#fff; font-size:10.5px; padding:1px 5px; border-radius:4px;}
  .kq-rest{position:absolute; inset:0; background:rgba(0,0,0,.88); z-index:20; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; color:#fff; text-align:center; padding:24px;}
  .kq-rest.hidden{display:none;}
  .kq-chip{display:inline-block; border:1.5px solid var(--border,#ddd); border-radius:16px; padding:6px 14px; margin:4px; cursor:pointer; font-size:14px; background:var(--panel,#fff); color:#222;} /* (v1.15.2) 白底须深字，防白底白字 */
  .kq-chip.on{background:#fe2c55; color:#fff; border-color:#fe2c55;}
  .kq-batchbtn{flex:none; background:rgba(30,32,38,.55); border:1px solid rgba(255,255,255,.25); color:#fff; font-size:12.5px; padding:7px 12px; border-radius:999px; cursor:pointer; min-height:36px;}
  .bq-row{display:flex; gap:10px; align-items:flex-start; padding:10px 0; border-bottom:1px solid var(--border,#eee);}
  .bq-row video{width:54px; height:72px; object-fit:cover; border-radius:8px; background:#000; flex:none;}
  .bq-row .grow{flex:1; min-width:0;}
  .bq-row input{width:100%;}
  .bq-bar{height:5px; background:var(--bg,#eee); border-radius:99px; overflow:hidden; margin-top:6px;}
  .bq-bar i{display:block; height:100%; background:#fe2c55; width:0; transition:width .2s;}
  .bq-st{font-size:12px; color:var(--muted,#888); margin-top:4px;}
  .bq-st.err{color:#fa5151;} .bq-st.ok{color:#1d7a43;}
  `;
  document.head.appendChild(style);
  /* (35·G/H/J) 快刷整改样式覆盖：标准 flex/grid 布局、backdrop-filter 全部带 @supports 降级、竖栏尺寸规范、弹簧动效、作者磨砂胶囊 */
  const style35 = document.createElement('style');
  style35.textContent = `
  .kq-rail{gap:26px; bottom:172px;} /* (38·I) 间距恢复 26px（第 35 轮 J3 既定规范）：右轨不挡画面的调整靠 bottom 上移 + 画质钮另置，不靠压间距 */
  /* (38·P) 画质档位小钮：底部控制区右侧，不与右轨高频按钮抢位 */
  .kq-qbtn{position:absolute; right:10px; bottom:calc(96px + env(safe-area-inset-bottom)); z-index:5; border:1px solid rgba(255,255,255,.35); background:rgba(20,22,28,.42); color:#fff; font-size:11.5px; padding:4px 10px; border-radius:999px; backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); cursor:pointer;}
  .kq-qbtn:active{transform:scale(.96);}
  .kq-rail .kq-act{width:44px; min-height:44px; justify-content:center; gap:3px;}
  .kq-rail .kq-act .ic{display:inline-flex; font-size:27px;}
  .kq-rail .kq-act .ic svg{width:27px; height:27px;}
  .kq-rail .kq-act .n{font-size:12px; line-height:1; text-align:center;}
  .kq-rail .kq-act:active .ic{transform:scale(.88);}
  .kq-rail .kq-act .ic{transition:transform .12s ease;}
  .kq-rail .kq-act.faved .ic{color:#ffc107;}
  @keyframes kqLikeSpring35{0%{transform:scale(.88);} 45%{transform:scale(1.3);} 70%{transform:scale(.94);} 100%{transform:scale(1);}}
  .kq-act.kq-like-spring35 .ic{animation:kqLikeSpring35 .42s cubic-bezier(.175,.885,.32,1.4);}
  @keyframes kqLikeOff35{from{transform:scale(1.12);} to{transform:scale(1);}}
  .kq-act.kq-like-off35 .ic{animation:kqLikeOff35 .3s ease;}
  @keyframes kqFavSpring35{0%{transform:scale(.88);} 45%{transform:scale(1.28);} 70%{transform:scale(.95);} 100%{transform:scale(1);}}
  .kq-act.kq-fav-spring35 .ic{animation:kqFavSpring35 .38s cubic-bezier(.175,.885,.32,1.4);}
  .kq-particle35{position:absolute; width:6px; height:6px; border-radius:50%; pointer-events:none; z-index:8;}
  /* (38·I) 作者区去黑盒：无背景/无边框/无模糊胶囊，文字直接压视频，靠多层文字阴影保可读 */
  .kq-meta{left:12px; right:86px; bottom:calc(74px + env(safe-area-inset-bottom)); background:none; border:none; padding:0; max-width:520px; text-shadow:0 1px 3px rgba(0,0,0,.8), 0 0 14px rgba(0,0,0,.45);}
  @supports not ((backdrop-filter:blur(4px)) or (-webkit-backdrop-filter:blur(4px))){.kq-meta{background:rgba(0,0,0,.62);}}
  .kq-meta .kq-author{font-size:15.5px; font-weight:600;}
  .kq-meta .kq-content{color:rgba(255,255,255,.82); font-size:13px;}
  .kq-batchbtn{display:inline-flex; align-items:center; gap:6px; background:rgba(10,10,14,.5); -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px); border:1px solid rgba(255,255,255,.28); box-shadow:0 2px 10px rgba(0,0,0,.25); font-size:13px; padding:8px 14px;}
  @supports not ((backdrop-filter:blur(4px)) or (-webkit-backdrop-filter:blur(4px))){.kq-batchbtn{background:rgba(10,10,14,.78);}}
  .kq-batchbtn:active{transform:scale(.94);}
  .kq-plus{background:linear-gradient(135deg,#ff5f6d,#ff9a3d); border:2px solid rgba(255,255,255,.9); box-shadow:0 3px 10px rgba(255,95,109,.35); transition:transform .16s cubic-bezier(.34,1.56,.64,1);}
  .kq-plus:active{transform:scale(.86);}
  .kq-tabs button{position:relative; border-bottom:none!important;}
  .kq-tabs button.on::after{content:''; position:absolute; left:50%; transform:translateX(-50%); bottom:-1px; width:22px; height:3px; border-radius:2px; background:rgba(255,255,255,.92); box-shadow:0 0 6px rgba(255,255,255,.35);}
  .kq-labels35{position:absolute; inset:0; pointer-events:none; z-index:3; overflow:hidden;}
  .kq-label35{position:absolute; font-weight:700; text-shadow:0 1px 4px rgba(0,0,0,.45); white-space:nowrap;}
  .kq-dm-row35{display:flex; align-items:center; gap:9px; padding:8px 14px; border-bottom:1px solid var(--border,#eee); font-size:13.5px;}
  .kq-dmtag35{display:inline-block; background:#7c5cff; color:#fff; font-size:10px; line-height:1; border-radius:4px; padding:2px 4px; margin-left:5px; vertical-align:1px;}
  .kq-dm-send35{display:inline-flex; align-items:center; gap:5px; font-size:12.5px; color:var(--text,#111); cursor:pointer; padding:7px 4px;}
  .kq-send35{border-radius:999px!important; padding-left:16px!important; padding-right:16px!important;}
  .kq-voice35{display:inline-flex; align-items:center; gap:7px; margin-top:5px; background:var(--bg,#f0f0f3); border:1px solid var(--border,#e4e4e8); border-radius:999px; padding:6px 12px 6px 8px; cursor:pointer; max-width:230px;}
  .kq-voice35.playing{background:#e7f0ff;}
  .kq-voice-ic35{display:inline-flex; color:var(--muted,#888);}
  .kq-voice-bars35{display:inline-flex; align-items:center; gap:2px;}
  .kq-voice-bars35 i{display:block; width:2.5px; border-radius:2px; background:#9aa3af;}
  .kq-voice-t35{font-size:12px; color:var(--muted,#888);}
  .kq-voice-bar35{display:flex; align-items:center; gap:8px; background:var(--bg,#f0f0f3); border:1px solid var(--border,#e4e4e8); border-radius:12px; padding:7px 9px; margin-bottom:8px; font-size:13.5px;}
  .kq-voice-dot35{width:9px; height:9px; border-radius:50%; background:#fe2c55; animation:kqVoiceBlink35 1s infinite;}
  @keyframes kqVoiceBlink35{50%{opacity:.25;}}
  .kq-voice-bar35 .grow{flex:1;}
  `;
  document.head.appendChild(style35);

  /* ---------- 入口注入：发现页分组行 + 功能广场首格 + 设置页 ---------- */
  function injectEntries() {
    const disc = $('pageWxdiscover');
    if (disc && !$('kqEntryRow')) {
      const g = disc.querySelector('.wx-group');
      if (g) {
        const d = document.createElement('div');
        d.className = 'wx-entry'; d.id = 'kqEntryRow';
        d.innerHTML = '<span class="wx-ico">' + ic20('tv', 19) + '</span>快刷（短视频）<i>›</i>';
        d.onclick = () => openKuaishuai();
        /* (v1.14.3) g 的父节点未必是 disc 本身（发现页结构调整后 .wx-group
           嵌在子容器里），旧写法 disc.insertBefore(wrap,g) 抛 NotFoundError，
           而 bundle 是单脚本——这一抛，后面所有模块（含人脸 features52/53）
           全部没执行，扫脸/录入全线失效。按 g 的真实父节点插入。 */
        const wrap = document.createElement('div'); wrap.className = 'wx-group'; wrap.appendChild(d);
        if (g.parentNode) g.parentNode.insertBefore(wrap, g); else disc.appendChild(wrap);
      }
    }
    /* (38·AF) 删 hubKq 注入：第 34 轮去重口径规定快刷只以「推荐视频」大卡出现一次；该按钮以 emoji
       字体图标插到网格首位，既违规重复又在网格已渲染后顶开全部单元格，是广场跳版的直接元凶。 */
    const settings = $('pageSettingsDetail') || $('pageSettings');
    if (settings && !$('setKqRow')) {
      const anchorBtn = $('btnMediaTools') || $('btnWallet');
      const group = anchorBtn ? anchorBtn.closest('.set-group') : null;
      if (group) {
        const mk = (id, bg, label, fn) => {
          const d = document.createElement('div');
          d.className = 'wx-entry2'; d.id = id;
          d.innerHTML = `<span class="wx-ico" style="--ico-bg:${bg}"></span>${label}<span class="wx-arr">›</span>`;
          d.querySelector('.wx-ico').textContent = label.split(' ')[0];
          d.childNodes[1].textContent = ' ' + label.split(' ').slice(1).join(' ') + ' ';
          d.onclick = fn;
          return d;
        };
        group.appendChild(mk('setKqRow', '#fe2c55', '📺 快刷（短视频）', () => openKuaishuai()));
        group.appendChild(mk('setCreatorRow', '#f59e0b', '🎬 创作者中心', () => openCreator28()));
        group.appendChild(mk('setRestoreRow', '#0ea5e9', '🗂 聊天记录恢复', () => openRestore28()));
        group.appendChild(mk('setHistoryRow', '#8b5cf6', '🕘 播放历史', () => openHistory28()));
      }
    }
  }
  /* (38·AF) 入口只注入一次：脚本求值时同步执行（首绘前完成），不再每 1.2s 轮询插节点；
     旧轮询在页面出现后才把 kqEntryRow 插到首个 .wx-group 之前，顶开下方内容。 */
  try { injectEntries(); } catch (e) { console.error('[f28] 入口注入失败（不影响其余功能）', e); }

  /* ---------- A. 聊天清空（会话设置里注入）+ 恢复页 ---------- */
  const _convMenu = window.convMenu;
  if (typeof _convMenu === 'function') {
    window.convMenu = function (kind, id) {
      _convMenu(kind, id);
      setTimeout(() => {
        const box = $('modalBox');
        if (!box || $('kqClearBtn')) return;
        const b = document.createElement('button');
        b.id = 'kqClearBtn'; b.className = 'danger'; b.style.cssText = 'width:100%; margin-top:10px;';
        b.textContent = '🧹 清空聊天记录（云端保留 30 天，SVIP 可恢复）';
        b.onclick = async () => {
          if (!await uiConfirm('清空后只是你这边看不到，云端保留 30 天。SVIP 用户可在「设置 → 聊天记录恢复」里一键找回。确定清空？')) return;
          const r = await A('/api/f28/chat/clear', { method: 'POST', body: { kind, id } });
          if (r && r.ok) { closeModal(); toast('已清空 🧹'); if (typeof loadHistory === 'function' && currentChat && currentChat.kind === kind && currentChat.id === id) loadHistory(true); if (typeof loadConversations === 'function') loadConversations(); }
        };
        box.appendChild(b);
      }, 60);
    };
  }
  window.openRestore28 = async function () {
    const r = await A('/api/f28/chat/cleared');
    if (!r) return;
    const head = r.is_svip ? '' : '<div class="board-item" style="border-color:#f59e0b;">' + ic20('starFill', 13) + ' 一键恢复是 <b>SVIP 专属</b>功能。开通 SVIP 后，30 天内清空的聊天记录都能找回。<div class="row"><button class="primary small" onclick="closeModal(); document.getElementById(\'btnMembership\') && document.getElementById(\'btnMembership\').click();">去开通 SVIP</button></div></div>';
    openModal('<h3>🗂 聊天记录恢复</h3>' + head +
      ((r.list || []).length ? r.list.map(x => `<div class="board-item"><b>${esc(x.name)}</b>（${x.kind === 'group' ? '群聊' : '私聊'}）<div class="b-meta">清空于 ${fmtTime(x.cleared_at)} · ${x.expired ? '已过期，不可恢复' : '还可恢复 ' + x.days_left + ' 天'}</div>
        ${x.expired ? '' : `<div class="row"><button class="primary small" data-xcarg1="${esc(x.kind)}" onclick="restoreChat28(this.dataset.xcarg1, ${x.id})">一键恢复</button></div>`}</div>`).join('')
        : '<p class="b-meta">你还没有清空过任何会话。聊天记录都存在云端，删 App、换手机，重新登录就能拉回来。</p>') +
      '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.restoreChat28 = async function (kind, id) {
    const r = await A('/api/f28/chat/restore', { method: 'POST', body: { kind, id } });
    if (r && r.ok) { toast('✅ 已恢复，重新打开会话即可看到'); openRestore28(); if (typeof loadConversations === 'function') loadConversations(); }
  };

  /* ---------- B. 快刷 ---------- */
  const kq = { tab: 'recommend', items: [], meta: null, cur: null, sessionMs: 0, restShown: false, speed: 1, clean: false, dmOn: true, autoNext: true, sleepTimer: null, sleepMin: 0, quality: {} };
  let kqLayer = null, kqFeedEl = null, kqObserver = null;

  function buildKqLayer() {
    if (kqLayer) return;
    kqLayer = document.createElement('div');
    kqLayer.className = 'kq-layer hidden';
    kqLayer.id = 'kuaishuaiLayer';
    kqLayer.innerHTML = `
      <div class="kq-top">
        <button class="kq-back" onclick="closeKuaishuai()">‹</button>
        <div class="kq-tabs">
          <button data-tab="recommend" class="on" onclick="kqSwitchTab('recommend')">精选</button>
          <button data-tab="group" onclick="kqSwitchTab('group')">团购</button>
          <button data-tab="mall" onclick="kqSwitchTab('mall')">商城</button>
          <button data-tab="local" onclick="kqSwitchTab('local')">同城</button>
          <button data-tab="follow" onclick="kqSwitchTab('follow')">关注</button>
          <button data-tab="recommend" onclick="kqSwitchTab('recommend')">推荐</button>
          <button data-tab="live" onclick="openLivePlaza28()">直播</button>
        </div>
        <button class="kq-back" title="搜索" onclick="openKqSearch()"><span class="ic-search" style="filter:invert(1);"></span></button>
        <span id="kqWatchInfo" style="font-size:11.5px; opacity:.85; min-width:44px; text-align:right;"></span>
        <button class="kq-back" title="关闭" onclick="closeKuaishuai()">✕</button>
      </div>
      <div class="kq-feed" id="kqFeed"></div>
      <div class="kq-bottombar" id="kqBottomBar">
        <button class="kq-relatedbar hidden" id="kqRelatedBar"></button>
        <span class="kq-bb-spacer"></span>
        <button class="kq-batchbtn" title="批量发布多个视频" onclick="openBatchPub28()">${ic20('layers', 16)}<span>批量发布</span></button>
        <button class="kq-plus" title="发布作品" onclick="window.openPublisher35 ? openPublisher35() : (window.openShoot34 && openShoot34())">+</button>
      </div>
      <div class="kq-search hidden" id="kqSearch"></div>
      <div class="kq-sheet hidden" id="kqSheet"></div>
      <div class="kq-drawer" id="kqDrawer"></div>
      <div class="kq-rest hidden" id="kqRest">
        <div style="font-size:44px;">🌙</div>
        <div style="font-size:17px; font-weight:700;">今天已经刷了很久啦</div>
        <div style="opacity:.85; font-size:14px;" id="kqRestText"></div>
        <button class="primary" onclick="document.getElementById('kqRest').classList.add('hidden'); window.__kqRestOk=true;">休息好了，继续刷</button>
        <button class="ghost" style="color:#fff; border-color:#fff;" onclick="closeKuaishuai()">退出快刷</button>
      </div>`;
    document.body.appendChild(kqLayer);
    kqFeedEl = $('kqFeed');
    kqLayer.addEventListener('pointerdown', () => kqWake(), true);
    kqBindPager();
    /* (22) 页面切到后台/离开：暂停全部视频、清掉沉浸与提示定时器，不让任何动画在后台空转 */
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) kqSuspend();
      else if (kqLayer && !kqLayer.classList.contains('hidden')) { const cur = kqPager.slots.get(kqPager.index); if (cur) activateItem(cur); }
    });
    setInterval(() => { // 会话观看计时（给每日上限用，本地累计+服务器已报数为准）
      if (!kqLayer.classList.contains('hidden') && !document.hidden && kq.cur) { kq.sessionMs += 1000; checkWatchLimit(); }
    }, 1000);
  }
  /* (Bug1) 视频资源释放：pause 不会中止已发起的下载（浏览器会继续把整条缓冲完，
     是「刷一条网速飙到 50Mbps」的直接来源）。统一摘 src + load() 中止请求，
     源地址存 dataset.kqSrc，重新激活时恢复；封面 poster 保留占位不黑屏。 */
  function kqStripVideo(v) {
    if (!v) return;
    try { v.pause(); } catch {}
    const src = v.getAttribute('src');
    if (src) { v.dataset.kqSrc = src; v.removeAttribute('src'); }
    v.preload = 'none';
    try { v.load(); } catch {}
  }
  function kqRestoreVideo(v) {
    if (!v) return;
    if (!v.getAttribute('src') && v.dataset.kqSrc) v.src = v.dataset.kqSrc;
  }
  function kqSuspend() {
    if (kqFeedEl) kqFeedEl.querySelectorAll('video').forEach(kqStripVideo);
    try { kqPreloadAhead32(); } catch {} // 清掉旧版隐藏预载元素（若有残留）
    clearTimeout(kq._idleT);
    if (typeof kqTipTimer !== 'undefined' && kqTipTimer) clearTimeout(kqTipTimer);
  }
  function checkWatchLimit() {
    if (!kq.meta || !kq.meta.daily_limit_min || window.__kqRestOk) return;
    const totalMin = (kq.meta.watched_today_ms + kq.sessionMs) / 60000;
    const info = $('kqWatchInfo');
    if (info) info.textContent = '今日已刷 ' + Math.floor(totalMin) + '/' + kq.meta.daily_limit_min + ' 分钟';
    if (totalMin >= kq.meta.daily_limit_min && !kq.restShown) {
      kq.restShown = true;
      $('kqRestText').textContent = '已达到站长设置的每日上限（' + kq.meta.daily_limit_min + ' 分钟），眼睛休息一下吧。';
      $('kqRest').classList.remove('hidden');
      document.querySelectorAll('#kqFeed video').forEach(v => v.pause());
    }
  }
  window.openKuaishuai = async function (opts) {
    buildKqLayer();
    kq._warmed35 = Date.now();
    /* round15：记录进入来源页，退出时回来源（旧版退出后底层残留作者主页层，用户被「跳」到主页） */
    if (kqLayer.classList.contains('hidden')) {
      const vis = [...document.querySelectorAll('.page')].find(p => !p.classList.contains('hidden'));
      kq.fromPageId = vis ? vis.id : null;
    }
    /* (Bug1) 打开快刷先停掉底层动态/发现页视频，避免两处同时播同时下载 */
    try { if (window.__fvStopActive33) window.__fvStopActive33(); } catch {}
    try { if (window.__stopVideoFeed44) window.__stopVideoFeed44(); } catch {}
    document.body.classList.add('kq-open');
    kqLayer.classList.remove('hidden');
    kqWake();
    if (!localStorage.getItem('xc_kq_interests')) showInterestChips();
    await loadKqFeed((opts && opts.tab) || kq.tab, opts && opts.startId, { reuse: !(opts && opts.startId) });
  };
  /* (Bug1) 发现页预热只拉 feed 列表 JSON，绝不建层/渲染/播放/下载任何视频。
     旧版在此 buildKqLayer()+loadKqFeed()，隐藏层里 activateItem 直接 play 当前条，
     再加隐藏预载元素 preload=auto 拉前 2 条：一打开发现页就 3 条视频并发下载、
     隐藏自动播放，用户感知为「自动播放+卡顿+流量爆炸」。列表缓存 5 分钟，
     真正打开快刷时复用列表、只播当前可见的一条。 */
  window.kqWarm35 = async function () {
    if (kq._warmed35 && Date.now() - kq._warmed35 < 5 * 60 * 1000 && kq.items.length) return;
    kq._warmed35 = Date.now();
    try { if (!kq.items.length) await loadKqFeed('recommend', null, { warm: true }); } catch {}
  };
  window.closeKuaishuai = function () {
    if (!kqLayer) return;
    kqSuspend(); // (Bug1) 退出立即摘源中止全部下载，不再保留 5 分钟继续缓冲（列表 JSON 缓存保留，重进仍快）
    kqLayer.classList.add('hidden');
    document.body.classList.remove('kq-open');
    try { if (window.__fvResume33) window.__fvResume33(); } catch {} // (Bug1) 回到底层后按可见度恢复单条播放
    clearTimeout(kq._idleT);
    if (kq.sleepTimer) { clearTimeout(kq.sleepTimer); kq.sleepTimer = null; }
    const curEl = kqPager.slots.get(kqPager.index);
    if (curEl) deactivateItem(curEl);
    closeKqDrawer();
    closeKqSearch();
    closeKqSheet();
    /* 子层（作者主页/创作者中心/历史等）一并关掉，绝不残留把用户「送」到某个主页 */
    ['kqAuthorLayer', 'kqCreatorLayer', 'kqHistoryLayer'].forEach(id => { const el = $(id); if (el) el.classList.add('hidden'); });
    /* 回来源页：来源页被其它导航切走且当前无任何主页面可见时才恢复，避免与双导航体系打架 */
    if (kq.fromPageId) {
      const from = $(kq.fromPageId);
      const anyVisible = [...document.querySelectorAll('.page')].some(p => !p.classList.contains('hidden'));
      if (from && from.classList.contains('hidden') && !anyVisible) from.classList.remove('hidden');
      kq.fromPageId = null;
    }
  };
  /* ================= (22) 快刷分页器 =================
     根因：旧版靠原生 overflow 滚动 + scroll-snap，部分机型（GT8 等）snap 动画被打断后
     停在半格、画面只剩上半截，要横滑才拽回。改为自管手势分页：
     ① DOM 只保留 3 个节点（上一条/当前/下一条），全部 transform: translate3d 定位，不动 top/left；
     ② 松手吸附：位移 > 屏高 20% 或速度 > 0.45px/ms 翻页，否则回弹到 0，动画后回收远端节点、transform 复位；
     ③ 播放器池：池容量 3，节点回收时 pause + 摘 src + load() 释放解码器，复用时 cloneNode 丢旧监听再装新源；
     ④ 封面懒加载：窗口外作品根本不建 DOM（poster/视频源只随 3 节点加载，等于可视 ±1 屏懒加载）；
     ⑤ 边界阻尼：首条下拉/末条上拉位移 ×0.35，不许拖出空白。 */
  const kqPager = { index: 0, slots: new Map(), pool: [] };
  function kqH() { return (kqFeedEl && kqFeedEl.clientHeight) || window.innerHeight; }
  function kqLayout(anim, dy) {
    const H = kqH();
    kqPager.slots.forEach((el, idx) => {
      el.style.transition = anim ? 'transform .32s cubic-bezier(.22,.9,.3,1)' : 'none';
      el.style.transform = 'translate3d(0, ' + ((idx - kqPager.index) * H + (dy || 0)) + 'px, 0)';
    });
  }
  function kqPoolTake(div) {
    if (div._pooled || !kqPager.pool.length) return;
    const v = div.querySelector('video');
    if (!v) return;
    const pv = kqPager.pool.pop();
    ['src', 'poster', 'data-orig', 'data-low'].forEach(a => { const val = v.getAttribute(a); if (val != null) pv.setAttribute(a, val); else pv.removeAttribute(a); });
    /* (37·I5) 旧版此处写死 pv.muted=true：池元素顶替当前条 video 后再无人改回，
       刷几条后必然没声音。改为不带静音状态进池，静音只由 activateItem 按本条重置。 */
    pv.loop = v.loop; pv.muted = false; pv.removeAttribute('muted'); pv.preload = 'none'; pv.setAttribute('playsinline', ''); delete pv.dataset.kqSrc; // (Bug1) 邻条不预下载，激活时才加载
    v.replaceWith(pv);
    div._pooled = true;
  }
  function kqPoolRelease(div) {
    const v = div.querySelector('video');
    if (!v) return;
    try { v.pause(); } catch {}
    if (v._weakTimer) { clearInterval(v._weakTimer); v._weakTimer = null; }
    v.removeAttribute('src');
    try { v.load(); } catch {} // 摘源后 load() 让解码器真正释放
    if (kqPager.pool.length < 3) kqPager.pool.push(v.cloneNode(false)); // clone 丢弃全部旧监听，池中常备干净元素
  }
  function kqFill(idx) {
    if (idx < 0 || idx >= kq.items.length) return null;
    if (kqPager.slots.has(idx)) return kqPager.slots.get(idx);
    const el = renderKqItem(kq.items[idx]);
    kqPoolTake(el); // 广告分支在 render 内提前 return，这里补一次池装配（主分支已在 render 内装配）
    el.style.transition = 'none';
    el.style.transform = 'translate3d(0, ' + ((idx - kqPager.index) * kqH()) + 'px, 0)';
    kqFeedEl.appendChild(el);
    kqPager.slots.set(idx, el);
    return el;
  }
  function kqRecycle() {
    for (const [idx, el] of [...kqPager.slots]) {
      if (Math.abs(idx - kqPager.index) > 1) {
        deactivateItem(el);
        kqPoolRelease(el);
        el.remove();
        kqPager.slots.delete(idx);
      }
    }
    kqFill(kqPager.index - 1); kqFill(kqPager.index); kqFill(kqPager.index + 1);
    kqLayout(false, 0);
  }
  function kqGoTo(n) {
    const N = kq.items.length;
    if (!N) return;
    n = Math.max(0, Math.min(N - 1, n));
    if (n === kqPager.index) { kqLayout(true, 0); return; } // 回弹吸附到当前格
    const old = kqPager.slots.get(kqPager.index);
    kqPager.index = n;
    kqFill(n - 1); kqFill(n); kqFill(n + 1);
    kqLayout(true, 0);
    if (old) deactivateItem(old);
    const cur = kqPager.slots.get(n);
    if (cur) activateItem(cur);
    setTimeout(kqRecycle, 360); // 动画结束再回收远端节点
    kqWake();
  }
  function kqPagerReset() {
    for (const [, el] of [...kqPager.slots]) { deactivateItem(el); kqPoolRelease(el); el.remove(); }
    kqPager.slots.clear();
    kqPager.index = 0;
    if (kqFeedEl) kqFeedEl.querySelectorAll('.kq-item').forEach(el => el.remove());
    kqFill(0); kqFill(1);
    kqLayout(false, 0);
    const cur = kqPager.slots.get(0);
    if (cur) activateItem(cur);
  }
  function kqPagerClear() { // 空状态/失败态写 innerHTML 前先把三节点回收干净
    for (const [, el] of [...kqPager.slots]) { deactivateItem(el); kqPoolRelease(el); el.remove(); }
    kqPager.slots.clear();
    kqPager.index = 0;
  }
  function kqBindPager() {
    let startY = 0, startT = 0, dy = 0, active = false, pid = null;
    kqFeedEl.addEventListener('pointerdown', e => {
      if (e.target.closest('button, a, input, select, textarea, .kq-rail')) return;
      active = true; pid = e.pointerId; startY = e.clientY; startT = performance.now(); dy = 0;
      window.__kqDragMoved = false;
      kqPager.slots.forEach(el => { el.style.transition = 'none'; });
    });
    kqFeedEl.addEventListener('pointermove', e => {
      if (!active || e.pointerId !== pid) return;
      dy = e.clientY - startY;
      if (Math.abs(dy) > 10) window.__kqDragMoved = true;
      let d = dy;
      const i = kqPager.index, N = kq.items.length;
      if ((i === 0 && d > 0) || (i === N - 1 && d < 0)) d = d * 0.35; // 边界阻尼回弹，不拖出空白
      kqLayout(false, d);
    });
    const end = e => {
      if (!active || (e && e.pointerId !== pid)) return;
      active = false;
      const dt = Math.max(1, performance.now() - startT);
      const vel = dy / dt, H = kqH();
      let target = kqPager.index;
      if (dy < -H * 0.2 || vel < -0.45) target = kqPager.index + 1;
      else if (dy > H * 0.2 || vel > 0.45) target = kqPager.index - 1;
      dy = 0;
      kqGoTo(target);
      setTimeout(() => { window.__kqDragMoved = false; }, 60);
    };
    kqFeedEl.addEventListener('pointerup', end);
    kqFeedEl.addEventListener('pointercancel', end);
    let wheelLock = 0;
    kqFeedEl.addEventListener('wheel', e => {
      e.preventDefault();
      const now = Date.now();
      if (now - wheelLock < 450 || Math.abs(e.deltaY) < 24) return;
      wheelLock = now;
      kqGoTo(kqPager.index + (e.deltaY > 0 ? 1 : -1));
    }, { passive: false });
  }

  /* 沉浸模式：3 秒无操作后所有控件淡出（含 + 发布钮），点按/滑动唤醒 */
  window.kqWake = function () {
    if (!kqLayer) return;
    kqLayer.classList.remove('kq-idle');
    clearTimeout(kq._idleT);
    kq._idleT = setTimeout(() => { if (kqLayer && !kqLayer.classList.contains('hidden')) kqLayer.classList.add('kq-idle'); }, 3000);
  };
  function updateRelatedBar(it) {
    const bar = $('kqRelatedBar');
    if (!bar) return;
    const tag = it && it.tags && it.tags[0];
    if (tag) {
      bar.classList.remove('hidden');
      bar.innerHTML = '相关搜索 · ' + esc(tag);
      bar.onclick = () => openTag28(tag);
    } else bar.classList.add('hidden');
  }
  window.kqSwitchTab = async function (tab) {
    kq.tab = tab;
    document.querySelectorAll('.kq-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    await loadKqFeed(tab);
  };
  /* 正式版融合：顶部细条提示（1.8 秒自动消失；带重试时可点）——状态真实可见、失败零成本 */
  let kqTipTimer = null;
  function kqTip(msg, onRetry) {
    if (!kqLayer) return;
    let tip = kqLayer.querySelector('.kq-tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'kq-tip'; kqLayer.appendChild(tip); }
    tip.textContent = msg + (onRetry ? ' · 点此重试' : '');
    tip.classList.toggle('retry', !!onRetry);
    tip.onclick = onRetry ? () => { tip.classList.remove('show'); onRetry(); } : null;
    tip.classList.add('show');
    clearTimeout(kqTipTimer);
    kqTipTimer = setTimeout(() => tip.classList.remove('show'), onRetry ? 4000 : 1800);
  }
  window.kqTip = kqTip;
  window.loadKqFeed = loadKqFeed; /* v1.23.60 发布成功后刷新信息流靠它，此前未导出恒为假 */
  async function loadKqFeed(tab, startId, opts) {
    const warm = !!(opts && opts.warm);
    /* (Bug1) 预热模式：只拉列表 JSON 存缓存，不碰 DOM、不渲染、不播放、不下载视频 */
    if (warm) {
      const r = await A('/api/f28/feed?tab=' + tab + '&size=30');
      if (r && Array.isArray(r.items)) { kq.meta = r.meta || kq.meta; kq.items = r.items; kq._warmTab = tab; kq._warmAt = Date.now(); }
      return;
    }
    const hadItems = !!kqFeedEl.querySelector('.kq-item');
    /* (Bug1) 重进快刷复用已加载列表与位置，只恢复当前条，不整表重拉重下 */
    if (opts && opts.reuse && hadItems && !startId && kq._loadedTab === tab) {
      const cur = kqPager.slots.get(kqPager.index); if (cur) activateItem(cur);
      return;
    }
    /* (Bug1) 5 分钟内预热过的列表直接复用，不重复拉取、更不重复下载视频 */
    const useWarm = !startId && !hadItems && kq.items.length && kq._warmTab === tab && (Date.now() - (kq._warmAt || 0) < 5 * 60 * 1000);
    if (useWarm) kq._warmAt = 0;
    if (!hadItems && !useWarm) { kqPagerClear(); kqFeedEl.innerHTML = '<div style="color:#fff; text-align:center; padding:120px 0; opacity:.7;">加载中…</div>'; }
    const r = useWarm ? { items: kq.items, meta: kq.meta } : ((tab === 'group' || tab === 'mall') ? await A('/api/f33/feed?tab=' + tab + '&size=30') : await A('/api/f28/feed?tab=' + tab + '&size=30'));
    if (!r) {
      // 失败原地重试：已有内容不清空、不整屏报错，细条提示 + 点按重试
      if (hadItems) { kqTip('加载失败，已保留当前内容', () => loadKqFeed(tab, startId)); return; }
      kqPagerClear();
      kqFeedEl.innerHTML = '<div style="color:#fff; text-align:center; padding:120px 0;">加载失败<br><button class="primary small" style="margin-top:12px;">重试</button></div>';
      const rb = kqFeedEl.querySelector('button'); if (rb) rb.onclick = () => loadKqFeed(tab, startId);
      return;
    }
    kq.meta = r.meta || null;
    let items = r.items || [];
    if (r.needRegion) { kqPagerClear(); kqFeedEl.innerHTML = '<div class="kq-empty"><div class="kq-empty-card"><div style="font-size:34px;">📍</div><b>同城流还没有定位</b><p>先在「设置 → 地区」填写你的地区，就能刷到同城的作品啦。</p><button class="primary" onclick="closeKuaishuai(); switchNav(\'settings\')">去设置地区</button></div></div>'; return; }
    if (startId) {
      const idx = items.findIndex(x => x.id === startId);
      if (idx > 0) { const [it] = items.splice(idx, 1); items.unshift(it); }
      else if (idx < 0) {
        const d = await A('/api/moments/detail/' + startId);
        if (d && d.id) items.unshift({ ...d, videos: d.videos || [], likeCount: d.likeCount || 0, commentCount: d.commentCount || 0, liked: d.liked });
      }
    }
    kq.items = items;
    if (!items.length) { kqPagerClear(); /* fix1302 团购/商城空态文案对齐频道 */
      kqFeedEl.innerHTML = (tab === 'group' || tab === 'mall')
        ? '<div class="kq-empty"><div class="kq-empty-card"><div style="font-size:34px;">🛍️</div><b>' + (tab === 'group' ? '团购频道还没有商品' : '商城频道还没有商品') + '</b><p>商家上架后会出现在这里，先去刷刷其他频道。</p><button class="primary" onclick="kqSwitchTab(\'rec\')">去刷推荐</button></div></div>'
        : '<div class="kq-empty"><div class="kq-empty-card"><div style="font-size:34px;">🎬</div><b>这里还没有视频</b><p>来发第一条作品，或者换个频道看看。</p><button class="primary" onclick="openShoot34()">＋ 发布视频</button></div></div>';
      return; }
    kqFeedEl.querySelectorAll('.kq-empty, .kq-tip').forEach(el => { if (!el.classList.contains('kq-tip')) el.remove(); });
    kq._loadedTab = tab;
    kqPagerReset(); // (22) 三节点分页器接管渲染：只建当前 ±1 条，其余滑动时按需建/回收
    checkWatchLimit();
  }
  function showInterestChips() {
    const pool = (window.INTEREST_POOL || ['摄影', '旅行', '音乐', '电影', '游戏', '运动', '美食', '宠物']);
    const sel = new Set();
    const d = document.createElement('div');
    d.className = 'kq-rest'; d.id = 'kqInterestBox';
    d.innerHTML = `<div style="font-size:18px; font-weight:700;">选你感兴趣的，刷得更准 🎯</div>
      <div>${pool.map(t => `<span class="kq-chip" data-t="${esc(t)}">${esc(t)}</span>`).join('')}</div>
      <button class="primary" id="kqInterestOk">开始刷</button>
      <button class="ghost" id="kqInterestSkip" style="color:#fff;">跳过</button>`; // (v1.15.2) 可跳过不困住
    d.querySelectorAll('.kq-chip').forEach(c => c.onclick = () => { c.classList.toggle('on'); c.classList.contains('on') ? sel.add(c.dataset.t) : sel.delete(c.dataset.t); });
    d.querySelector('#kqInterestOk').onclick = async () => {
      localStorage.setItem('xc_kq_interests', '1');
      if (sel.size) { await A('/api/f28/interests', { method: 'POST', body: { tags: [...sel] } }); loadKqFeed(kq.tab); }
      d.remove();
    };
    d.querySelector('#kqInterestSkip').onclick = () => { localStorage.setItem('xc_kq_interests', '1'); d.remove(); }; // (v1.15.2)
    kqLayer.appendChild(d);
  }
  function tagsHtml(content, tags) {
    let h = esc(content || '');
    const all = new Set(tags || []);
    h = h.replace(/#([^\s#]{1,20})/g, (m, t) => { all.add(t); return `<span class="kq-tag" data-xcarg1="${esc(t)}" onclick="openTag28(this.dataset.xcarg1)">#${esc(t)}</span>`; });
    return h;
  }
  /* ===== (35) 快刷整改 helpers：计数容错 / 滤镜与透明标签渲染 / J 丝滑动效 / 统计刷新 ===== */
  window.KQ_FILTERS35 = { none: '', warm: 'sepia(.32) saturate(1.25) hue-rotate(-8deg)', cool: 'saturate(1.1) hue-rotate(14deg) brightness(1.03)', mono: 'grayscale(1)', vivid: 'saturate(1.65) contrast(1.06)', soft: 'brightness(1.07) saturate(.88) contrast(.96)', retro: 'sepia(.5) contrast(1.02) brightness(.98)' };
  function kqFilterCss35(it) { const f = it && (it.filter35 || it.filter); return f && window.KQ_FILTERS35[f] ? window.KQ_FILTERS35[f] : ''; }
  function kqLabelsOf35(it) {
    let l = it && (it.labels35 != null ? it.labels35 : it.labels);
    if (typeof l === 'string') { try { l = JSON.parse(l); } catch { l = []; } }
    return Array.isArray(l) ? l : [];
  }
  function kqLabelsHtml35(it) {
    const ls = kqLabelsOf35(it);
    if (!ls.length) return '';
    return '<div class="kq-labels35">' + ls.map(l => `<span class="kq-label35" style="left:${(Number(l.x) || .5) * 100}%; top:${(Number(l.y) || .5) * 100}%; color:${esc(l.color || '#fff')}; font-size:${Math.round(17 * (Number(l.scale) || 1))}px; transform:translate(-50%,-50%) rotate(${Number(l.rot) || 0}deg);">${esc(l.text || '')}</span>`).join('') + '</div>';
  }
  /* 计数容错（G）：接口慢/字段缺失时先用上次缓存值，缓存也没有才显示 0，节点永不消失 */
  const kqStatCache35 = new Map();
  function kqCnt35(it, k) {
    if (it && typeof it[k] === 'number') { const c = kqStatCache35.get(it.id) || {}; c[k] = it[k]; kqStatCache35.set(it.id, c); return it[k]; }
    const c = it && kqStatCache35.get(it.id);
    return c && typeof c[k] === 'number' ? c[k] : 0;
  }
  /* 滑入每条时向云端刷新该条统计（失败/超时保留上次值，不清空） */
  async function refreshKqStats35(div, it) {
    try {
      const r = await A('/api/moments/' + it.id);
      const m = r && (r.moment || r);
      if (!m || typeof m.likeCount !== 'number') return;
      it.likeCount = m.likeCount; it.commentCount = m.commentCount;
      /* (38·I) 此前只刷点赞/评论两处，收藏/分享节点永不刷新（用户实测计数全 0 的一环） */
      if (typeof m.favCount === 'number') it.favCount = m.favCount;
      if (typeof m.shareCount === 'number') it.shareCount = m.shareCount;
      if (typeof m.faved === 'boolean') it.faved = m.faved;
      const lk = div.querySelector('[data-act=like] .n'); if (lk) lk.textContent = kqCnt35(it, 'likeCount');
      const cm = div.querySelector('[data-act=comment] .n'); if (cm) cm.textContent = kqCnt35(it, 'commentCount');
      const fv = div.querySelector('[data-favcnt]'); if (fv) fv.textContent = kqCnt35(it, 'favCount');
      const sh = div.querySelector('[data-sharecnt]'); if (sh) sh.textContent = kqCnt35(it, 'shareCount');
    } catch {}
  }
  window.kqOpenProfile35 = function (uid) { if (typeof window.openProfile35 === 'function') openProfile35(uid); else openAuthor28(uid); };
  /* J：粒子对象池 + 低帧率自动关粒子 */
  const kqFxPool35 = [];
  let kqFpsLow35 = false;
  (function kqFpsWatch35() { let frames = 0, t0 = 0; const loop = t => { if (!t0) t0 = t; frames++; if (t - t0 >= 1200) { kqFpsLow35 = frames * 1000 / (t - t0) < 45; frames = 0; t0 = t; } if (kqLayer && !kqLayer.classList.contains('hidden')) requestAnimationFrame(loop); else setTimeout(() => requestAnimationFrame(loop), 900); }; requestAnimationFrame(loop); })();
  function kqBurst35(anchor, color, n) {
    if (kqFpsLow35 || !anchor || typeof anchor.animate !== 'function') return;
    const host = anchor.closest('.kq-item'); if (!host) return;
    const hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    const cx = ar.left - hr.left + ar.width / 2, cy = ar.top - hr.top + ar.height / 2;
    for (let i = 0; i < n; i++) {
      let p = kqFxPool35.pop();
      if (!p) { p = document.createElement('span'); p.className = 'kq-particle35'; }
      p.style.background = color; p.style.boxShadow = '0 0 6px ' + color;
      p.style.left = cx + 'px'; p.style.top = cy + 'px';
      host.appendChild(p);
      const ang = (Math.PI * 2 * i) / n + Math.random() * 0.6, dist = 26 + Math.random() * 22;
      const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist - 8;
      const anim = p.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.3)`, opacity: 0 }], { duration: 480, easing: 'cubic-bezier(.17,.67,.35,1)' });
      anim.onfinish = () => { p.remove(); if (kqFxPool35.length < 24) kqFxPool35.push(p); };
    }
  }
  function renderKqItem(it) {
    const div = document.createElement('div');
    div.className = 'kq-item';
    div._item = it;
    const vid = (it.videos || [])[0] || '';
    const q = kq.quality[it.id] || defaultQuality(it);
    const src = kqSrcFor(it, q); // (38·P) 三档选源
    if (it.is_ad) {
      div.innerHTML = `
        ${vid ? `<video src="${esc(src)}" loop playsinline muted preload="none" poster="${esc(it.cover_url || '')}"></video>` : `<img class="kq-coverimg" src="${esc(it.cover_url || '')}">`}
        <span class="kq-adbadge">广告</span>
        <div class="kq-meta"><div class="kq-author">📢 ${esc(it.title || '推荐')}</div>
        <div class="kq-content">${esc(it.title || '')}</div>
        <button class="primary small" style="margin-top:8px;" data-xcarg1="${esc(it.link_type)}" data-xcarg2="${esc(it.link_target || '')}" onclick="kqAdGo(${it.ad_id}, this.dataset.xcarg1, this.dataset.xcarg2)">去看看 ›</button></div>`;
      return div;
    }
    div.innerHTML = `
      <video src="${esc(src)}" loop playsinline preload="none" poster="${esc(it.cover || '')}" data-orig="${esc(kqSrcFor(it, 'original'))}" data-normal="${esc(kqSrcFor(it, 'normal'))}" data-low="${esc(kqSrcFor(it, 'smooth'))}"${kqFilterCss35(it) ? ` style="filter:${kqFilterCss35(it)}"` : ''}></video>
      <button class="kq-qbtn" data-qbtn="${it.id}" onclick="event.stopPropagation(); openKqSettings(this.closest('.kq-item'), this.closest('.kq-item')._item)">${(KQ_TIERS38.find(t => t.v === q) || KQ_TIERS38[0]).label}</button>
      <div class="kq-dm"></div>
      ${kqLabelsHtml35(it)}
      <div class="kq-fx"></div>
      ${'' /* 直播横幅已按用户要求从快刷流移除：直播入口在发现页与直播广场，频道栏保留「直播」入口 */}
      <div class="kq-rail">
        <div style="position:relative; display:flex; flex-direction:column; align-items:center;">
          <img class="kq-av" src="${avatarUrl(it.avatar, it.username)}" onclick="kqOpenProfile35(${it.user_id})">
          ${it.user_id !== (me && me.id) ? `<button class="kq-follow" onclick="kqFollowAuthor(this, ${it.user_id})">+</button>` : ''}
        </div>
        <button class="kq-act ${it.liked ? 'liked' : ''}" data-act="like"><span class="ic">${ic20('heartFill', 24)}</span><span class="n">${kqCnt35(it, 'likeCount')}</span></button>
        <button class="kq-act" data-act="comment"><span class="ic">${ic20('chat', 24)}</span><span class="n">${kqCnt35(it, 'commentCount')}</span></button>
        <button class="kq-act ${it.faved ? 'faved' : ''}" data-act="fav"><span class="ic">${ic20(it.faved ? 'starFill' : 'star', 24)}</span><span class="n" data-favcnt="${it.id}">${kqCnt35(it, 'favCount')}</span></button>
        <button class="kq-act" data-act="share"><span class="ic">${ic20('share', 24)}</span><span class="n" data-sharecnt="${it.id}">${kqCnt35(it, 'shareCount')}</span></button>
        ${it.music ? `<button class="kq-disc paused" data-disc title="配乐：${esc(it.music.name || '原声')}" onclick="event.stopPropagation(); if (window.openMusicF11) openMusicF11();">♪</button>` : ''}
      </div>
      <div class="kq-pauseic"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></div>
      <div class="kq-seektime"></div>
      <div class="kq-progress"><i></i><span class="kq-knob"></span></div>
      <div class="kq-meta">
        <div class="kq-author" onclick="kqOpenProfile35(${it.user_id})">@${esc(it.username)}${it.author_official ? ' <span class="cert-badge official sm">官方</span>' : ''}</div>
        <div class="kq-content" onclick="this.classList.toggle('open')">${tagsHtml(it.content, it.tags)}</div>
        ${it.music ? `<div class="kq-music">🎵 ${esc(it.music.name || '配乐')}</div>` : ''}
        ${it.duet ? `<div class="kq-duet" onclick="openKuaishuai({startId:${it.duet.id}})">🎬 与 @${esc(it.duet.username)} 合拍 ›</div>` : ''}
        ${it.product_dish_key ? '<div class="kq-product-slot"></div>' : ''}
      </div>`;
    kqPoolTake(div); // (22) 池装配：innerHTML 刚落、手势监听未绑之前，把 video 换成池中干净元素（绑监听的永远是池元素）
    if (it.product_dish_key) {
      api('/api/f33/video/' + it.id + '/product').then(pr => {
        const slot = div.querySelector('.kq-product-slot');
        if (!slot || !pr) return;
        slot.innerHTML = `<div class="kq-product" data-xcarg1="${esc(pr.dish_key)}" data-xcarg2="${esc(pr.shop_key || '')}" onclick="kqBuyProduct(this.dataset.xcarg1, this.dataset.xcarg2)">
          <span class="kq-product-ic">🛍</span>
          <span class="grow"><b>${esc(pr.name)}</b><div class="b-meta" style="color:rgba(255,255,255,.75);">${pr.flash ? '⚡秒杀 ' : ''}已售 ${pr.sales || 0}</div></span>
          <span class="kq-product-price">${pr.flash ? `<s>¥${(pr.orig_price_cents / 100).toFixed(2)}</s> ` : ''}¥${(pr.price_cents / 100).toFixed(2)}</span>
          <span class="kq-product-buy">购买</span></div>`;
      }).catch(() => {});
    }
    const video = div.querySelector('video');
    /* 手势（根治点赞卡顿）：单击=暂停/播放（延迟 260ms 等双击判定）、双击=点赞、长按 550ms=设置面板。
       旧版长按 450ms 把 playbackRate 改成 2 倍速、click 又切暂停，双击点赞时必然顿挫，已全部移除。 */
    let lastTap = 0, pressT = null, tapT = null, downX = 0, downY = 0, longPressed = false;
    video.addEventListener('pointerdown', e => {
      kqWake();
      downX = e.clientX; downY = e.clientY; longPressed = false;
      clearTimeout(pressT);
      pressT = setTimeout(() => { longPressed = true; openKqSettings(div, it); }, 550);
    });
    video.addEventListener('pointermove', e => {
      if (Math.abs(e.clientX - downX) > 12 || Math.abs(e.clientY - downY) > 12) clearTimeout(pressT);
    });
    video.addEventListener('pointerup', e => {
      clearTimeout(pressT);
      if (window.__kqDragMoved) return; // (22) 这次手势是分页滑动，不是点按：不许误触暂停/点赞
      if (longPressed) { longPressed = false; return; }
      if (div.classList.contains('kq-clean')) { // 清屏中点一下先恢复控件
        div.classList.remove('kq-clean');
        if (kqLayer) kqLayer.classList.remove('kq-cleanmode');
        kqWake();
        return;
      }
      const tnow = Date.now();
      if (tnow - lastTap < 280) {
        clearTimeout(tapT);
        kqDoubleTap(div, it, e);
        lastTap = 0;
      } else {
        lastTap = tnow;
        clearTimeout(tapT);
        tapT = setTimeout(() => { if (video.paused) video.play().catch(() => {}); else video.pause(); }, 260);
      }
    });
    ['pointerleave', 'pointercancel'].forEach(ev => video.addEventListener(ev, () => clearTimeout(pressT)));
    video.addEventListener('contextmenu', e => { e.preventDefault(); openKqSettings(div, it); });
    /* (v1.23.5) 可拖动进度条 + 暂停图标：拖动/点按进度条跳转，拖动时显示时间，
       松手恢复原播放状态；暂停时中央显示播放图标，点画面继续播放（单击暂停原有手势保留） */
    const prog = div.querySelector('.kq-progress');
    const progI = div.querySelector('.kq-progress i');
    const knob = div.querySelector('.kq-knob');
    const seekTip = div.querySelector('.kq-seektime');
    const pauseIc = div.querySelector('.kq-pauseic');
    const fmtT = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    const paintProg = ratio => {
      const pct = Math.min(100, Math.max(0, ratio * 100));
      if (progI) progI.style.width = pct + '%';
      if (knob) knob.style.left = pct + '%';
    };
    let seeking = false, wasPlayingSeek = false;
    video.addEventListener('timeupdate', () => { if (!seeking && video.duration) paintProg(video.currentTime / video.duration); });
    video.addEventListener('loadedmetadata', () => { if (video.duration) paintProg(video.currentTime / video.duration); });
    if (pauseIc) {
      video.addEventListener('pause', () => { if (!seeking) pauseIc.classList.add('show'); });
      video.addEventListener('play', () => pauseIc.classList.remove('show'));
    }
    if (prog) {
      const ratioAt = e => { const r = prog.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))); };
      const seekPaint = e => {
        const ratio = ratioAt(e);
        paintProg(ratio);
        if (seekTip && video.duration) { seekTip.textContent = fmtT(ratio * video.duration) + ' / ' + fmtT(video.duration); seekTip.classList.add('show'); }
        return ratio;
      };
      prog.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        if (!video.duration) return;
        seeking = true; wasPlayingSeek = !video.paused;
        prog.classList.add('seeking');
        try { prog.setPointerCapture(e.pointerId); } catch {}
        seekPaint(e);
      });
      prog.addEventListener('pointermove', e => { if (seeking) { e.preventDefault(); e.stopPropagation(); const ratio = seekPaint(e); if (video.duration) { try { video.currentTime = ratio * video.duration; } catch {} } } });
      const endSeek = e => {
        if (!seeking) return;
        seeking = false;
        prog.classList.remove('seeking');
        if (seekTip) seekTip.classList.remove('show');
        if (video.duration) { try { video.currentTime = ratioAt(e) * video.duration; } catch {} }
        if (wasPlayingSeek) video.play().catch(() => {});
        else if (pauseIc) pauseIc.classList.add('show');
      };
      prog.addEventListener('pointerup', endSeek);
      prog.addEventListener('pointercancel', endSeek);
      prog.addEventListener('click', e => e.stopPropagation());
    }
    const disc = div.querySelector('[data-disc]');
    if (disc) {
      video.addEventListener('play', () => disc.classList.remove('paused'));
      video.addEventListener('pause', () => disc.classList.add('paused'));
    }
    div.querySelector('[data-act=like]').onclick = () => toggleKqLike(div, it);
    div.querySelector('[data-act=comment]').onclick = () => openKqComments(it);
    div.querySelector('[data-act=fav]').onclick = async (ev) => {
      const btn = ev.currentTarget;
      /* (35·J/I) 收藏：乐观更新 + 380ms 弹簧 + 金粒子；失败回滚到操作前状态 */
      const prevFaved = !!it.faved, prevCnt = kqCnt35(it, 'favCount');
      it.faved = !prevFaved; it.favCount = Math.max(0, prevCnt + (it.faved ? 1 : -1));
      const paint = () => {
        btn.classList.toggle('faved', it.faved);
        const ic = btn.querySelector('.ic'); if (ic) ic.innerHTML = ic20(it.faved ? 'starFill' : 'star', 24);
        const n = btn.querySelector('[data-favcnt]'); if (n) n.textContent = kqCnt35(it, 'favCount');
      };
      paint();
      if (it.faved) { btn.classList.remove('kq-fav-spring35'); void btn.offsetWidth; btn.classList.add('kq-fav-spring35'); kqBurst35(btn, '#ffc107', 5); }
      const r = await A('/api/favorites/toggle', { method: 'POST', body: { kind: 'moment', targetId: it.id } });
      if (!r || !r.ok) { it.faved = prevFaved; it.favCount = prevCnt; paint(); kqTip('收藏失败，已恢复'); return; }
      it.faved = r.faved; it.favCount = r.favCount; paint();
      if (navigator.vibrate) navigator.vibrate(12);
      kqTip(r.faved ? '已加入收藏' : '已取消收藏');
    };
    div.querySelector('[data-act=share]').onclick = () => kqShareSheet(it);
    return div;
  }
  /* (38·P) 三档画质：流畅 smooth=480P 低码率（约 800kbps）/ 普通 normal=720P 均衡（约 1300–2600kbps）/ 原画 original=源文件或最高档。
     选择优先级：本条已选 > 账号记住的档位（quality_pref）> 网络自动（省流量模式开时：WiFi→普通、移动/未知→流畅）；
     会员上限 quality_max='low' 时恒流畅（既有口径）。手动切档即按账号记住，跨视频保持。 */
  const KQ_TIERS38 = [
    { v: 'smooth', label: '流畅', desc: '480P · 约 800kbps · 省流量' },
    { v: 'normal', label: '普通画质', desc: '720P · 约 1300–2600kbps · 日常推荐' },
    { v: 'original', label: '原画质', desc: '源文件/最高档 · 流量较大' },
  ];
  function kqNetClass38() {
    const conn = navigator.connection || {};
    if (conn.saveData) return 'cellular';
    if (conn.type === 'wifi' || conn.type === 'ethernet') return 'wifi';
    if (conn.type === 'cellular') return 'cellular';
    const et = conn.effectiveType || '';
    if (/2g|3g/.test(et)) return 'cellular';
    return 'unknown';
  }
  window.kqNetClass38 = kqNetClass38;
  function kqTierOf(it) {
    if (kq.meta && kq.meta.quality_max === 'low') return 'smooth';
    if (kq.meta && kq.meta.quality_pref) return kq.meta.quality_pref;
    if (kq.meta && kq.meta.saver_auto === false) return (kq.meta.quality_default === 'low') ? 'smooth' : 'normal';
    return kqNetClass38() === 'wifi' ? 'normal' : 'smooth';
  }
  function kqSrcFor(it, tier) {
    const vid = (it.videos || [])[0] || '';
    if (tier === 'smooth') return it.video_480 || it.video_low || vid;
    if (tier === 'normal') return it.video_720 || it.video_480 || it.video_low || vid;
    return it.video_1080 || vid;
  }
  function defaultQuality(it) { return kqTierOf(it); }
  function kqDoubleTap(div, it, e) {
    const rect = div.getBoundingClientRect();
    const x = (e.clientX || rect.left + rect.width / 2) - rect.left;
    const y = (e.clientY || rect.top + rect.height / 2) - rect.top;
    div._tapStreak = (div._tapStreak || 0) + 1;
    /* 爱心只进独立特效层 .kq-fx（pointer-events:none、只跑 transform/opacity），绝不碰 video 节点 */
    const fx = div.querySelector('.kq-fx') || div;
    const spawn = (cx, cy, size, delay) => {
      const heart = document.createElement('div');
      heart.className = 'kq-heart';
      heart.innerHTML = ic20('heartFill', size);
      heart.style.left = (cx - size / 2) + 'px';
      heart.style.top = (cy - size / 2) + 'px';
      heart.style.setProperty('--tilt', (Math.random() * 36 - 18).toFixed(0) + 'deg');
      heart.style.animationDelay = delay + 'ms';
      fx.appendChild(heart);
      setTimeout(() => heart.remove(), 900 + delay);
    };
    spawn(x, y, 92, 0);
    /* 连击越快，周围小爱心越多（抖音式连爆） */
    const extra = Math.min(4, div._tapStreak - 1);
    for (let i = 0; i < extra; i++) spawn(x + (Math.random() * 130 - 65), y + (Math.random() * 90 - 45), 34 + Math.random() * 26, 40 + i * 45);
    clearTimeout(div._streakT);
    div._streakT = setTimeout(() => { div._tapStreak = 0; }, 900);
    /* (35·J) 双击爱心只做视觉效果，按规格不改变点赞状态（旧版双击会自动点赞，已改） */
  }
  window.kqBuyProduct = function (dishKey, shopKey) {
    closeKuaishuai();
    switchNav('food');
    setTimeout(() => openDishDetail(dishKey), 300);
  };
  /* 点赞：乐观更新——先改 UI 再发请求，失败回滚；不再等接口往返才动画面 */
  async function toggleKqLike(div, it) {
    const btn = div.querySelector('[data-act=like]');
    const prevLiked = !!it.liked, prevCount = it.likeCount || 0;
    it.liked = !prevLiked;
    it.likeCount = Math.max(0, prevCount + (it.liked ? 1 : -1));
    if (btn) {
      btn.classList.toggle('liked', it.liked);
      const n = btn.querySelector('.n'); if (n) n.textContent = it.likeCount;
      btn.classList.remove('kq-pop'); void btn.offsetWidth; btn.classList.add('kq-pop');
      /* (35·J) 按压 scale .88 即时反馈 → 420ms 弹簧（过冲 1.3 由 CSS 关键帧承担）+ 放大瞬间红粒子迸发；取消点赞无粒子平滑回空心 */
      if (it.liked) { btn.classList.remove('kq-like-spring35'); void btn.offsetWidth; btn.classList.add('kq-like-spring35'); kqBurst35(btn, '#fe2c55', 7); }
      else { btn.classList.remove('kq-like-off35'); void btn.offsetWidth; btn.classList.add('kq-like-off35'); }
    }
    const r = await A('/api/moments/' + it.id + '/like', { method: 'POST', body: {} });
    if (!r || typeof r.liked !== 'boolean') {
      it.liked = prevLiked; it.likeCount = prevCount;
      if (btn) { btn.classList.toggle('liked', prevLiked); const n = btn.querySelector('.n'); if (n) n.textContent = prevCount; }
      return;
    }
    if (r.liked !== it.liked) { // 与服务端不一致时以服务端为准
      it.liked = r.liked;
      it.likeCount = Math.max(0, prevCount + (r.liked ? 1 : 0) - (prevLiked ? 1 : 0));
      if (btn) { btn.classList.toggle('liked', it.liked); const n = btn.querySelector('.n'); if (n) n.textContent = it.likeCount; }
    }
    if (it.liked) api('/api/f27/video/event', { method: 'POST', body: { moment_id: it.id, kind: 'like' } }).catch(() => {});
  }
  window.kqFollowAuthor = async function (btn, uid) {
    const r = await A('/api/follows/' + uid, { method: 'POST', body: {} });
    if (r) { toast(r.following ? '已关注 ✅' : '已取消关注'); if (r.following) btn.style.display = 'none'; }
  };
  window.kqAdGo = function (adId, type, target) {
    if (type === 'dish' && target) { closeKuaishuai(); switchNav('food'); setTimeout(() => openDishDetail(target), 300); }
    else if (type === 'shop' && target && /^[pm]/.test(target)) { closeKuaishuai(); switchNav('food'); setTimeout(() => openShopPage(target), 300); }
    else if (type === 'shop') { closeKuaishuai(); const b = $('btnShop'); if (b) b.click(); }
    else if (type === 'membership') { closeKuaishuai(); const b = $('btnMembership'); if (b) b.click(); }
    else if (type === 'loan') { closeKuaishuai(); if (typeof openLoanF5 === 'function') openLoanF5(); else toast('贷款入口在钱包里'); }
    else if (type === 'moment' && target) { openKuaishuai({ startId: Number(target) }); }
    else if (type === 'url' && target) { window.open(target, '_blank'); }
  };
  /* ---------- 长按设置面板（替代旧版左下竖排控件：默认全隐藏，不挡画面） ---------- */
  window.openKqSettings = function (div, it) {
    const sheet = $('kqSheet'); if (!sheet) return;
    const q = kq.quality[it.id] || defaultQuality(it);
    const speeds = [0.5, 1, 1.5, 2, 3];
    sheet.innerHTML = `
      <div class="kq-sheet-mask" onclick="closeKqSheet()"></div>
      <div class="kq-sheet-card">
        <div class="kq-sheet-grip"></div>
        <div class="kq-set-row"><span>倍速播放</span><div class="kq-seg">${speeds.map(s => `<button class="${kq.speed === s ? 'on' : ''}" onclick="kqSetSpeed(${s})">${s}×</button>`).join('')}</div></div>
        <div class="kq-set-row"><span>清晰度</span><div class="kq-seg">${KQ_TIERS38.map(t => `<button class="${q === t.v ? 'on' : ''}" title="${t.desc}" data-xcarg1="${esc(t.v)}" onclick="kqSetQuality(this.dataset.xcarg1)">${t.label}</button>`).join('')}</div></div>
        <div class="kq-set-row"><span style="font-size:12px; color:var(--muted);">${(KQ_TIERS38.find(t => t.v === q) || {}).desc || ''} · 当前网络：${kqNetClass38() === 'wifi' ? 'WiFi' : kqNetClass38() === 'cellular' ? '移动网络' : '未知（按省流处理）'}</span></div>
        <div class="kq-set-row"><span>省流量模式（自动跟随网络）</span><input type="checkbox" class="ios-sw" ${!kq.meta || kq.meta.saver_auto !== false ? 'checked' : ''} onchange="kqSetSaverAuto38(this)"></div>
        ${(it && me && it.user_id === me.id) ? `<button class="kq-sheet-wide" onclick="closeKqSheet(); if (window.openWorkEditor38) openWorkEditor38(${it.id})">✎ 编辑视频（改文案/可见权限）</button><button class="kq-sheet-wide" style="color:#e60012;" onclick="closeKqSheet(); if (window.deleteWork38) deleteWork38(${it.id})">删除这条作品</button>` : ''}
        <div class="kq-set-row"><span>弹幕</span><input type="checkbox" class="ios-sw" ${kq.dmOn ? 'checked' : ''} onchange="kqSetDmSw(this)"></div>
        <div class="kq-set-row"><span>自动连播</span><input type="checkbox" class="ios-sw" ${kq.autoNext ? 'checked' : ''} onchange="kqSetAutoNextSw(this)"></div>
        <div class="kq-set-row"><span>定时关闭</span><div class="kq-seg">${[0, 10, 20, 30].map(m => `<button class="${kq.sleepMin === m ? 'on' : ''}" onclick="kqSetSleep(${m})">${m ? m + '分' : '关'}</button>`).join('')}</div></div>
        <button class="kq-sheet-wide" onclick="closeKqSheet(); kqToggleClean()">🧹 清屏模式（点视频恢复）</button>
        <button class="kq-sheet-wide" onclick="closeKqSheet(); kqLongMenu(window.__kqSetItem)">⋯ 更多操作（合拍/分享/不感兴趣/举报）</button>
      </div>`;
    window.__kqSetItem = it;
    sheet.classList.remove('hidden');
    kqWake();
  };
  window.closeKqSheet = function () { const s = $('kqSheet'); if (s) { s.classList.add('hidden'); s.innerHTML = ''; } };
  window.kqSetSpeed = function (s) {
    kq.speed = s;
    document.querySelectorAll('#kqFeed video').forEach(v => { v.playbackRate = s; });
    if (kq.cur) openKqSettings(kq.cur, kq.cur._item);
    toast('倍速 ' + s + '×');
  };
  window.kqSetQuality = function (next) {
    const div = kq.cur; if (!div) return;
    const it = div._item; const v = div.querySelector('video');
    const cur = kq.quality[it.id] || defaultQuality(it);
    if (next === cur) return;
    if (next === 'smooth' && !(it.video_480 || it.video_low)) return toast('这条作品没有流畅版');
    if (kq.meta && kq.meta.quality_max === 'low' && next !== 'smooth') return toast(kq.meta.viewer_tier ? '你的会员等级可看高清，站长另设了上限' : '普通用户看 480p 流畅档，开通 VIP 可看 720p 高清');
    kq.quality[it.id] = next;
    /* (38·P) 手动选档按账号记住（跨视频保持），即时切换当前视频到近似进度 */
    if (kq.meta) kq.meta.quality_pref = next;
    A('/api/f28/kq-prefs', { method: 'POST', body: { quality_pref: next } }).catch(() => {});
    const t = v.currentTime, wasPlaying = !v.paused;
    v.src = kqSrcFor(it, next);
    const qb = div.querySelector('[data-qbtn]'); if (qb) qb.textContent = (KQ_TIERS38.find(x => x.v === next) || {}).label || next;
    try { v.currentTime = t; } catch {}
    if (wasPlaying) v.play().catch(() => {});
    openKqSettings(div, it);
  };
  window.kqSetSaverAuto38 = function (el) {
    if (kq.meta) kq.meta.saver_auto = el.checked;
    A('/api/f28/kq-prefs', { method: 'POST', body: { saver_auto: el.checked } }).catch(() => {});
    toast(el.checked ? '省流量模式已开：按网络自动选档' : '省流量模式已关');
  };
  window.kqSetDmSw = function (el) {
    kq.dmOn = el.checked;
    document.querySelectorAll('#kqFeed .kq-dm').forEach(dm => { dm.style.display = kq.dmOn ? '' : 'none'; });
    if (kq.dmOn && kq.cur) loadDanmaku(kq.cur, kq.cur._item);
  };
  window.kqSetAutoNextSw = function (el) {
    kq.autoNext = el.checked;
    document.querySelectorAll('#kqFeed video').forEach(v => { v.loop = !kq.autoNext; });
  };
  window.kqSetSleep = function (min) {
    kq.sleepMin = min;
    if (kq.sleepTimer) { clearTimeout(kq.sleepTimer); kq.sleepTimer = null; }
    if (min > 0) {
      kq.sleepTimer = setTimeout(() => { document.querySelectorAll('#kqFeed video').forEach(v => v.pause()); toast('🌙 定时关闭到，已暂停播放'); }, min * 60000);
      toast('已设 ' + min + ' 分钟后自动停播');
    } else toast('已取消定时关闭');
    if (kq.cur) openKqSettings(kq.cur, kq.cur._item);
  };
  window.kqToggleClean = function () {
    if (!kq.cur) return;
    kq.cur.classList.toggle('kq-clean');
    kqLayer.classList.toggle('kq-cleanmode', kq.cur.classList.contains('kq-clean'));
  };
  /* 直播横幅只进广场，绝不直达开播（开播入口在广场里且有独立确认） */
  window.openLivePlaza28 = function () {
    if (typeof openLiveList27 === 'function') { closeKuaishuai(); openLiveList27(); }
    else toast('直播广场马上就来');
  };
  /* ---------- 快刷搜索（真搜作品与作者） ---------- */
  window.openKqSearch = function () {
    const box = $('kqSearch'); if (!box) return;
    box.innerHTML = `
      <div class="kq-s-head">
        <button class="kq-back" onclick="closeKqSearch()">‹</button>
        <input id="kqSearchInput" placeholder="搜作品、话题、作者" autocomplete="off">
        <button class="kq-s-go" onclick="kqDoSearch()">搜索</button>
      </div>
      <div class="kq-s-body" id="kqSearchBody"><div class="kq-s-tip">输入关键词，搜全站视频作品与作者</div></div>`;
    box.classList.remove('hidden');
    const inp = $('kqSearchInput');
    inp.focus();
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') kqDoSearch(); });
    kqWake();
  };
  window.closeKqSearch = function () { const b = $('kqSearch'); if (b) { b.classList.add('hidden'); b.innerHTML = ''; } };
  window.kqDoSearch = async function () {
    const q = ($('kqSearchInput').value || '').trim();
    const body = $('kqSearchBody');
    if (!q) { body.innerHTML = '<div class="kq-s-tip">先输入关键词</div>'; return; }
    body.innerHTML = '<div class="kq-s-tip">搜索中…</div>';
    const r = await A('/api/f28/search?q=' + encodeURIComponent(q));
    if (!r) { body.innerHTML = '<div class="kq-s-tip">搜索失败，检查网络后重试</div>'; return; }
    const authors = (r.authors || []).map(a => `<div class="kq-s-author" onclick="closeKqSearch(); openAuthor28(${a.id})">
      <img src="${avatarUrl(a.avatar, a.username)}"><span class="grow"><b>${esc(a.username)}</b><div>${a.works || 0} 个作品 · ${a.followers || 0} 粉丝</div></span><span>主页 ›</span></div>`).join('');
    const works = (r.items || []).map(w => `<div class="kq-s-work" onclick="kqPlaySearchResult(${w.id})">
      <img src="${esc(w.cover || (w.images || [])[0] || '')}" onerror="this.style.visibility='hidden'">
      <div class="kq-s-work-meta"><b>${esc(w.title || w.content || '视频作品')}</b><span>@${esc(w.username)} · ❤ ${w.likeCount || 0} · ▶ ${w.plays || 0}</span></div></div>`).join('');
    body.innerHTML = (authors ? '<div class="kq-s-sec">作者</div>' + authors : '') +
      (works ? '<div class="kq-s-sec">作品</div>' + works : '') ||
      '<div class="kq-s-tip">没有找到相关作品或作者</div>';
    if (!authors && !works) body.innerHTML = '<div class="kq-s-tip">没有找到相关作品或作者</div>';
  };
  window.kqPlaySearchResult = async function (id) {
    closeKqSearch();
    await loadKqFeed('recommend', id);
  };
  window.kqLongMenu = kqLongMenu;
  function kqLongMenu(it) {
    openModal(`<h3>作品操作</h3>
      <div class="row" style="flex-direction:column; align-items:stretch; gap:8px;">
        <button class="ghost" onclick="closeModal(); kqStartDuet(${it.id})">🎬 合拍这个作品</button>
        <button class="ghost" onclick="closeModal(); kqShareSheet(window.__kqCur)">↗ 分享（好友/群/动态）</button>
        <button class="ghost" onclick="closeModal(); kqNotInterested(${it.id})">🚫 不感兴趣</button>
        <button class="ghost" onclick="closeModal(); kqReportWork(${it.id})">⚠️ 举报</button>
        <button class="ghost" onclick="closeModal(); kqBlockAuthor(${it.user_id})">⛔ 屏蔽该作者</button>
      </div><div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
    window.__kqCur = it;
  }
  window.kqStartDuet = function (id) { window.__kqDuetOf = id; toast('已设为合拍：去发一条新视频，发布时会自动带上合拍标记'); switchNav('moments'); };
  window.kqNotInterested = async function (id) {
    await api('/api/f27/video/event', { method: 'POST', body: { moment_id: id, kind: 'not_interested' } }).catch(() => {});
    toast('已减少这类推荐'); loadKqFeed(kq.tab);
  };
  window.kqReportWork = async function (id) {
    const reason = await uiPrompt('举报理由（选填）') || '';
    const r = await A('/api/reports', { method: 'POST', body: { target_type: 'moment', target_id: id, reason } });
    if (r) toast('已举报，管理员会处理');
  };
  window.kqBlockAuthor = async function (uid) {
    const r = await A('/api/friends/block', { method: 'POST', body: { userId: uid } });
    if (r) { toast('已屏蔽该作者'); loadKqFeed(kq.tab); }
  };
  /* (35·I) 分享弹窗重设计：居中玻璃弹窗 + 好友搜索 + 最近聊天/全部好友分区 + 发送胶囊钮 + 底部快捷行；
     发送的是标准视频分享卡片消息（/api/r35/share-video，带 video_id/封面/标题/作者，好友点卡片站内播放） */
  window.kqShareSheet = function (it) {
    window.__kqShareItem = it;
    openModal(`<div class="share35">
      <div class="share35-head"><b>分享视频</b><button class="share35-x" onclick="closeModalDissolve35()" aria-label="关闭">✕</button></div>
      <div class="share35-sub">分享给好友后，对方在私聊里点开卡片即可直接播放</div>
      <input class="share35-search" id="shareSearch35" placeholder="搜索好友" autocomplete="off" oninput="kqShareFilter35(this.value)">
      <div class="share35-list" id="shareList35"><div class="b-meta" style="padding:14px; text-align:center;">加载中…</div></div>
      <button class="share35-group" onclick="closeModal(); kqShareToGroup()">发到群里</button>
      <div class="share35-quick">
        <button onclick="kqShareCopyLink35()">${ic20('link', 20)}<span>复制视频链接</span></button>
        <button onclick="kqShareSave35()">${ic20('download', 20)}<span>保存视频</span></button>
        <button onclick="closeModal(); kqForwardMoment()">${ic20('send', 20)}<span>转发到动态</span></button>
        <button onclick="closeModalDissolve35()"><span>取消</span></button>
      </div></div>`);
    kqShareLoadFriends35();
  };
  let kqShareFriends35 = [];
  async function kqShareLoadFriends35() {
    const box = $('shareList35'); if (!box) return;
    const fl = await A('/api/friends/list');
    kqShareFriends35 = (fl && fl.friends) || [];
    const byId = {}; kqShareFriends35.forEach(f => { byId[f.friend_id] = f; });
    const recent = [];
    (window.conversations || []).filter(c => c.kind === 'private' && byId[c.id]).slice(0, 5).forEach(c => { if (!recent.includes(c.id)) recent.push(c.id); });
    const row = f => `<div class="share35-row" data-name="${esc(f.username)}">
        <span class="share35-av"><img class="avatar" src="${avatarUrl(f.avatar, f.username)}"><i class="share35-dot ${f.online ? 'on' : ''}"></i></span>
        <span class="grow"><span class="share35-nm">${esc(f.username)}</span><span class="share35-st">${f.online ? '在线' : '离线'}</span></span>
        <button class="share35-send" onclick="kqDoShareFriend(${f.friend_id}, this)">发送</button></div>`;
    box.innerHTML =
      (recent.length ? '<div class="share35-sec">最近聊天</div>' + recent.map(id => row(byId[id])).join('') : '') +
      '<div class="share35-sec">全部好友</div>' +
      (kqShareFriends35.length ? kqShareFriends35.map(row).join('') : '<div class="b-meta" style="padding:12px; text-align:center;">还没有好友</div>');
  }
  window.kqShareFilter35 = function (q) {
    q = String(q || '').trim();
    document.querySelectorAll('.share35-row').forEach(r => { r.style.display = !q || (r.dataset.name || '').includes(q) ? '' : 'none'; });
  };
  window.kqShareCopyLink35 = async function () {
    const it = window.__kqShareItem;
    const link = location.origin + '/?kq=' + it.id;
    try { await navigator.clipboard.writeText(link); toast('视频链接已复制'); }
    catch { const ta = document.createElement('textarea'); ta.value = link; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('视频链接已复制'); } catch { toast(link); } ta.remove(); }
  };
  window.kqShareSave35 = function () {
    const it = window.__kqShareItem;
    const url = (it.videos || [])[0] || '';
    if (!url) return toast('该作品没有可保存的视频');
    const a = document.createElement('a'); a.href = url; a.download = 'xiaochat-video-' + it.id + '.mp4'; document.body.appendChild(a); a.click(); a.remove();
  };
  window.kqDoShareFriend = async function (uid, btn) {
    const it = window.__kqShareItem;
    if (btn) { btn.disabled = true; btn.textContent = '发送中…'; }
    const r = await A('/api/r35/share-video', { method: 'POST', body: { momentId: it.id, toId: uid } });
    if (r && r.ok) {
      toast('已发送给好友');
      api('/api/f27/video/event', { method: 'POST', body: { moment_id: it.id, kind: 'share' } }).catch(() => {});
      bumpShareCount(it);
      if (btn) btn.textContent = '已发送';
    } else {
      if (btn) { btn.disabled = false; btn.textContent = '发送'; }
      toast((r && r.msg) || '发送失败，请重试');
    }
  };
  window.kqShareToGroup = async function () {
    const fromConv = (window.conversations || []).filter(c => c.kind === 'group').map(c => ({ id: c.id, name: c.name }));
    const list = (window.myGroups && myGroups.length) ? myGroups : fromConv;
    if (!list.length) return toast('你还没有加入任何群');
    openModal('<h3>发到哪个群？</h3>' + list.map(g => `<div class="board-item" onclick="kqDoShareGroup(${g.id})">👥 ${esc(g.name)}</div>`).join('') + '<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>');
  };
  window.kqDoShareGroup = async function (gid) {
    const it = window.__kqShareItem;
    const r = await A('/api/f28/share-to-group', { method: 'POST', body: { moment_id: it.id, group_id: gid } });
    if (r && r.ok) { toast('已分享到群 ✅'); api('/api/f27/video/event', { method: 'POST', body: { moment_id: it.id, kind: 'share' } }).catch(() => {}); bumpShareCount(it); }
    closeModal();
  };
  function bumpShareCount(it) {
    it.shareCount = (it.shareCount || 0) + 1;
    document.querySelectorAll(`[data-sharecnt="${it.id}"]`).forEach(s => { s.textContent = it.shareCount; });
  }
  window.kqForwardMoment = async function () {
    const it = window.__kqShareItem;
    const r = await A('/api/moments/' + it.id + '/forward', { method: 'POST', body: {} });
    if (r && r.ok) toast('已转发到动态 ✅');
  };

  /* (32·L) 预加载缓存：在 3 节点播放池之外，用隐藏 video 元素预热下 1–2 条（数据源 kq.items 全量列表），
     滑动切换时池内播放器命中浏览器 HTTP 缓存直接起播。预算：好网 2 条 / 3g 1 条 / 2g 与省流 0 条；
     缓存元素上限 2 个（1px 不可见、不进解码），滑出预热窗口立即摘源释放，内存占用可控。 */
  const kqPreCache32 = new Map(); // (Bug1) 仅保留兼容旧引用，恒为空：不再用隐藏 video 预下载
  function kqPreloadAhead32() {
    /* (Bug1) 禁止多条同时下载：旧版用隐藏 video preload=auto 预热下 1–3 条整段视频，
       与当前条抢带宽且费流量。现邻条只留封面 poster + preload=none（零视频字节），
       滑到哪条才加载哪条；Range 206 分段加载保证起播不需整文件下载完。 */
    for (const [id, pv] of [...kqPreCache32]) { kqStripVideo(pv); pv.remove(); kqPreCache32.delete(id); }
    const box = document.getElementById('kqPreloadBox32'); if (box) box.remove();
  }

  /* 播放激活/停用：上报观看时长与完播 */
  function activateItem(div) {
    const it = div._item;
    const v = div.querySelector('video');
    /* (Bug1) 层不可见时绝不播放/下载（防预热等路径误触发隐藏自动播放） */
    if (!kqLayer || kqLayer.classList.contains('hidden')) { kqStripVideo(v); return; }
    kq.cur = div;
    kqRestoreVideo(v);
    /* (Bug1) 只播当前条：上一条/下一条立即摘源，只留封面，禁止并发下载 */
    [kqPager.index - 1, kqPager.index + 1].forEach(i => { const s2 = kqPager.slots.get(i); if (s2 && s2 !== div) kqStripVideo(s2.querySelector('video')); });
    updateRelatedBar(it);
    if (v) {
      v.playbackRate = kq.speed;
      v.loop = !kq.autoNext;
      /* (37·I5) 每条进入时按本条状态重置静音：普通作品默认有声（用户未静音必须出声），广告条保持静音 */
      v.muted = !!(it && it.is_ad);
      if (!v._endBound) {
        v._endBound = true;
        v.addEventListener('ended', () => {
          if (!kq.autoNext) return;
          if (div === kqPager.slots.get(kqPager.index)) kqGoTo(kqPager.index + 1); // (22) 连播走分页器吸附，不再 scrollIntoView
        });
      }
      /* v1.23.43 视频没播放根治：有声自动播放被 WebView 拦截时自动静音重试播放，
         点画面任意处恢复声音；源缺失时从作品数据补源再播，绝不静默黑屏。 */
      if (!v.getAttribute('src') && it && (it.video_url || it.video || it.url)) v.src = it.video_url || it.video || it.url;
      v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
      const tryPlay = () => v.play().catch(() => {
        if (!v.muted) { v.muted = true; v.play().then(() => toast('已静音播放，点画面开声音')).catch(() => {}); }
      });
      if (v.readyState >= 2) tryPlay();
      else { v.addEventListener('canplay', tryPlay, { once: true }); tryPlay(); }
      if (!div._tapPlayBound) { div._tapPlayBound = true;
        div.addEventListener('click', e => {
          if (e.target.closest('button,a,input,.kq-rail')) return;
          if (window.__kqDragMoved) return;
          if (v.muted && !v.paused) { v.muted = false; toast('声音已开'); return; }
          if (v.paused) { v.muted = false; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); }
          else v.pause();
        });
      }
      div._watchStart = Date.now();
      div._reported = false;
      if (it && !it.is_ad) { loadDanmaku(div, it); refreshKqStats35(div, it); } // (35·G) 滑入刷新该条云端统计
      /* (Bug1) 不预下载下一条本体（只留封面），弱网卡顿 >2.5s 自动降到 480p 档（每条只降一次） */
      kqPreloadAhead32();
      if (!v._weakBound) {
        v._weakBound = true;
        let waitSince = 0;
        v.addEventListener('waiting', () => { waitSince = Date.now(); });
        v.addEventListener('playing', () => { waitSince = 0; });
        v._weakTimer = setInterval(() => {
          if (!waitSince || Date.now() - waitSince < 2500 || div !== kq.cur || v._weakDropped) return;
          const item = div._item; const low = item && (item.video_480 || item.video_low);
          if (!low || v.src.includes(low)) return;
          v._weakDropped = true;
          const t = v.currentTime;
          v.src = low; v.currentTime = t; v.play().catch(() => {});
          kq.quality[item.id] = 'smooth';
          toast('📶 网络较慢，已自动切到流畅画质');
        }, 1000);
      }
    }
  }
  function deactivateItem(div) {
    const v = div.querySelector('video');
    /* (44) 离开条目即停弹幕动画（WAAPI）——旧版弹幕只在下一次 loadDanmaku 时取消，
       已滑走的条目动画仍在合成器上空转；弱网定时器同理在此清掉并允许下次激活重绑。 */
    (div._dmAnim || []).forEach(a => { try { a.cancel(); } catch {} });
    div._dmAnim = [];
    if (!v) return;
    kqStripVideo(v); // (Bug1) 滑出立即摘源中止下载，不只 pause
    if (v._weakTimer) { clearInterval(v._weakTimer); v._weakTimer = null; v._weakBound = false; }
    const it = div._item;
    if (it && !it.is_ad && div._watchStart) {
      const ms = Date.now() - div._watchStart;
      if (ms > 800) {
        api('/api/f27/video/event', { method: 'POST', body: { moment_id: it.id, kind: 'watch', watch_ms: ms } }).catch(() => {});
        if (v.duration && v.currentTime / v.duration > 0.92) api('/api/f27/video/event', { method: 'POST', body: { moment_id: it.id, kind: 'complete', watch_ms: ms } }).catch(() => {});
      }
      div._watchStart = 0;
    }
  }
  /* 弹幕引擎：6 条固定轨道 + 按视频时间轴调度，轨道占用按弹幕宽度推算，同轨不追尾、跨轨不重叠；
     旧版是随机 top% + animationDelay，弹幕互相压字，已重写。 */
  async function loadDanmaku(div, it) {
    const dm = div.querySelector('.kq-dm'); if (!dm) return;
    dm.innerHTML = '';
    (div._dmAnim || []).forEach(a => { try { a.cancel(); } catch {} });
    div._dmAnim = [];
    /* (35·L) 弹幕不再飘在视频画面上：统一收进评论弹窗列表（带「弹」标签混排，按云端弹幕设置过滤）。
       本函数保留签名（activateItem 仍调用）但只清空画面弹幕层，弹幕数据走评论列表渲染。 */
    return;
    if (!kq.dmOn) return;
    const rows = await A('/api/f28/danmaku/' + it.id);
    if (!Array.isArray(rows) || !rows.length) return;
    const v = div.querySelector('video'); if (!v) return;
    const sorted = rows.slice().sort((a, b) => (a.at_sec || 0) - (b.at_sec || 0));
    const LANES = 6, SPEED = 0.13; // px/ms ≈ 130px/s
    const laneFree = new Array(LANES).fill(0);
    let idx = 0, lastT = -1;
    const spawn = (text) => {
      const nowMs = performance.now();
      let lane = 0;
      for (let i = 1; i < LANES; i++) if (laneFree[i] < laneFree[lane]) lane = i;
      const el = document.createElement('span');
      el.className = 'kq-dm-item';
      el.textContent = text;
      el.style.top = (5 + lane * 8.5) + '%';
      dm.appendChild(el);
      const w = el.offsetWidth || 120;
      const width = dm.clientWidth || 360;
      laneFree[lane] = nowMs + (w + 36) / SPEED;
      const anim = el.animate(
        [{ transform: 'translateX(' + (width + 12) + 'px)' }, { transform: 'translateX(' + (-w - 12) + 'px)' }],
        { duration: Math.max(4500, (width + w + 24) / SPEED), easing: 'linear' });
      div._dmAnim.push(anim);
      anim.onfinish = () => el.remove();
      if (v.paused) anim.pause();
    };
    div._dmSpawn = spawn;
    if (div._dmTick) v.removeEventListener('timeupdate', div._dmTick);
    div._dmTick = () => {
      const t = v.currentTime;
      if (lastT >= 0 && t < lastT - 0.4) { // 循环重播/回拖：清屏重排
        dm.innerHTML = '';
        (div._dmAnim || []).forEach(a => { try { a.cancel(); } catch {} });
        div._dmAnim = [];
        laneFree.fill(0);
        idx = sorted.findIndex(r => (r.at_sec || 0) >= t);
        if (idx < 0) idx = sorted.length;
      } else if (lastT >= 0 && t - lastT > 2.5) { // 快进：跳过中间弹幕
        while (idx < sorted.length && (sorted[idx].at_sec || 0) < t) idx++;
      }
      lastT = t;
      while (idx < sorted.length && (sorted[idx].at_sec || 0) <= t) { spawn(sorted[idx].content); idx++; }
    };
    v.addEventListener('timeupdate', div._dmTick);
    if (!div._dmSyncBound) {
      div._dmSyncBound = true;
      v.addEventListener('pause', () => (div._dmAnim || []).forEach(a => { try { a.pause(); } catch {} }));
      v.addEventListener('play', () => (div._dmAnim || []).forEach(a => { try { a.play(); } catch {} }));
    }
  }
  window.kqSpawnDmLocal = function (text) {
    const div = kq.cur;
    if (div && div._dmSpawn && kq.dmOn) div._dmSpawn(text);
  };

  /* ---------- D. 评论区（仿抖音半屏面板：表情/图片/Live/@/红包/弹幕/同时发布为作品） ---------- */
  const kqC = { item: null, mentions: [], media: null, packet: false, dm: false, replyTo: 0, replyName: '', asWork: false, panel: '', sending: false };
  const EMOJI28 = ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '🥰', '😎', '🤩', '😏', '😌', '😴', '🤤', '😋', '😛', '🤪', '😜', '🙃', '😉', '😇', '🥳', '😺', '🙂', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤯', '😳', '🥵', '🥶', '😱', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😐', '😑', '🙄', '😬', '🤐', '😷', '🤒', '🤕', '🤢', '🤮', '🥴', '😵', '🤠', '🥱', '😈', '👻', '💀', '👽', '🤖', '💩', '👍', '👎', '👏', '🙏', '💪', '👀', '👂', '👃', '🧠', '👄', '💋', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '🔥', '✨', '⭐', '🌟', '💥', '💢', '💦', '💨', '🎉', '🎊', '🎁', '🧧', '🍻', '🥂', '🍾', '🌹', '🌸', '🍀', '🐶', '🐱', '🐼', '🦄', '🚀', '💰', '💎', '👑', '🏆', '⚽', '🎮', '🎵', '📸', '💯', '🆗', '🆒', '🆙', '🆓', '🈶', '🈚'];
  function emojiRecent28() { try { return JSON.parse(localStorage.getItem('xc_emoji_recent') || '[]'); } catch { return []; } }
  window.openKqComments = async function (it) {
    Object.assign(kqC, { item: it, mentions: [], media: null, packet: false, dm: false, replyTo: 0, replyName: '', asWork: false, panel: '', sending: false, sort: 'hot' });
    const drawer = $('kqDrawer');
    drawer.innerHTML = `
      <div class="kq-grip" id="kqGrip"></div>
      <div class="kq-d-head"><span id="kqCTitle">评论</span><span class="kq-sort"><button data-sort="hot" class="on" onclick="kqSetSort('hot')">热度</button><button data-sort="new" onclick="kqSetSort('new')">最新</button></span><button class="kq-d-x" onclick="kqDmSettings35()" aria-label="弹幕设置">${ic20('gear', 20)}</button><button class="kq-d-x" onclick="closeKqDrawer()" aria-label="关闭评论">✕</button></div>
      <div id="kqDmRow35"></div>
      <div class="kq-d-list" id="kqCList">加载中…</div>
      <div class="kq-d-input">
        <div id="kqReplyChip"></div>
        <div id="kqCMediaPreview"></div>
        <div id="kqPacketBox" class="hidden kq-packet-form">
          <input type="number" id="kqPacketTotal" placeholder="红包总额（元）" inputmode="decimal">
          <input type="number" id="kqPacketCount" placeholder="个数" inputmode="numeric">
          <input type="password" id="kqPacketPw" placeholder="支付密码">
        </div>
        <div id="kqVoiceBar35"></div>
        <div class="row1">
          <button class="kq-tool-btn" onclick="kqVoiceComment35()" aria-label="语音评论">${ic20('mic', 21)}</button>
          <input type="text" id="kqCInput" placeholder="写评论…" maxlength="500" autocomplete="off">
          <button class="kq-tool-btn" onclick="kqTogglePanel('emoji')" aria-label="表情">${ic20('smile', 21)}</button>
          <button class="primary small kq-send35" id="kqSendBtn" onclick="sendKqComment()">发送</button>
        </div>
        <div class="tools">
          <button class="kq-tool-chip" onclick="document.getElementById('kqCGif').click()">🖼 图片</button>
          <button class="kq-tool-chip" onclick="document.getElementById('kqCLiveImg').click()">🎬 Live 实况</button>
          <button class="kq-tool-chip" onclick="kqPickMentions()">＠ 好友</button>
          <button class="kq-tool-chip" id="kqPacketBtn" onclick="kqTogglePacket()">🧧 红包</button>
          <label class="kq-dm-send35"><input type="checkbox" id="kqDmSend35" onchange="kqToggleDmSend35(this)"> 发送为弹幕</label>
          ${it.user_id === (me && me.id) ? '<button class="kq-tool-chip" onclick="kqLotteryForm()">🎁 抽奖</button>' : ''}
          <span id="kqMentionInfo" class="b-meta"></span>
        </div>
        <input type="file" id="kqCGif" accept="image/*" hidden>
        <input type="file" id="kqCLiveImg" accept="image/*" hidden>
        <input type="file" id="kqCLiveVid" accept="video/*" hidden>
        <div id="kqPanel"></div>
        <div id="kqLotteryBox"></div>
      </div>`;
    drawer.classList.add('open');
    // 拖拽条跟手下拉：只动 transform，下拉超过 110px 松手关闭，否则回弹
    const grip = $('kqGrip');
    if (grip) {
      let startY = 0, dy = 0, dragging = false;
      grip.addEventListener('pointerdown', e => { dragging = true; startY = e.clientY; dy = 0; drawer.style.transition = 'none'; try { grip.setPointerCapture(e.pointerId); } catch {} });
      grip.addEventListener('pointermove', e => { if (!dragging) return; dy = Math.max(0, e.clientY - startY); drawer.style.transform = `translateY(${dy}px)`; });
      const endDrag = () => { if (!dragging) return; dragging = false; drawer.style.transition = ''; drawer.style.transform = ''; if (dy > 110) closeKqDrawer(); };
      grip.addEventListener('pointerup', endDrag);
      grip.addEventListener('pointercancel', endDrag);
    }
    bindPinField($('kqPacketPw'), '评论红包 · 支付密码');
    $('kqCInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendKqComment(); });
    $('kqCGif').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = await upload('image', f); kqC.media = { media_type: f.type === 'image/gif' ? 'gif' : 'image', media_url: d.url, live_video: '' }; renderKqCMedia(); }
      catch (err) { toast(err.message); }
      e.target.value = '';
    };
    $('kqCLiveImg').onchange = e => { if (e.target.files[0]) { toast('已选封面图，再选一段短视频组成 Live 实况'); $('kqCLiveVid').click(); } };
    $('kqCLiveVid').onchange = async e => {
      const imgF = $('kqCLiveImg').files[0], vidF = e.target.files[0];
      if (!imgF || !vidF) return;
      try {
        const d1 = await upload('image', imgF);
        const d2 = await upload('video', vidF);
        kqC.media = { media_type: 'live', media_url: d1.url, live_video: d2.url };
        renderKqCMedia();
      } catch (err) { toast(err.message); }
      e.target.value = '';
    };
    try { const ds = await A('/api/r35/dm-settings'); if (ds && ds.settings) window.__kqDmSettings35 = ds.settings; } catch {}
    renderKqDmRow35();
    await reloadKqComments();
    loadKqLotteries(it.id);
  };
  /* ===== (35·L) 弹幕设置（云端按账号保存）+ 列表过滤 + 语音评论 ===== */
  function renderKqDmRow35() {
    const row = $('kqDmRow35'); if (!row) return;
    const s = window.__kqDmSettings35;
    if (!s || !s.enabled) { row.innerHTML = ''; return; }
    row.innerHTML = `<div class="kq-dm-row35"><span class="kq-dm-row35-t">弹幕展示</span><input type="checkbox" class="ios-sw" ${s.receiveOthers ? 'checked' : ''} onchange="kqDmReceive35(this)"><span class="b-meta">弹幕将展示在评论列表内</span></div>`;
  }
  window.kqDmReceive35 = async function (el) {
    const s = { ...(window.__kqDmSettings35 || {}), receiveOthers: !!el.checked };
    const r = await A('/api/r35/dm-settings', { method: 'POST', body: s });
    if (r && r.settings) window.__kqDmSettings35 = r.settings;
    reloadKqComments();
  };
  window.kqDmSettings35 = function () {
    const s = window.__kqDmSettings35 || { enabled: true, onlyMe: false, density: 2, blockWords: [], receiveOthers: true };
    openModal(`<h3>弹幕设置</h3>
      <div class="kq-set-row" style="color:var(--text); border-color:var(--border);"><span>弹幕总开关</span><input type="checkbox" class="ios-sw" id="dmSetOn35" ${s.enabled ? 'checked' : ''}></div>
      <div class="kq-set-row" style="color:var(--text); border-color:var(--border);"><span>接收他人弹幕</span><input type="checkbox" class="ios-sw" id="dmSetRecv35" ${s.receiveOthers ? 'checked' : ''}></div>
      <div class="kq-set-row" style="color:var(--text); border-color:var(--border);"><span>仅看我自己的弹幕</span><input type="checkbox" class="ios-sw" id="dmSetOnlyMe35" ${s.onlyMe ? 'checked' : ''}></div>
      <div class="kq-set-row" style="color:var(--text); border-color:var(--border);"><span>弹幕密度</span><input type="range" id="dmSetDensity35" min="1" max="3" step="1" value="${s.density || 2}" style="width:130px;"><span class="b-meta" id="dmDensityLbl35">${['', '低', '中', '高'][s.density || 2]}</span></div>
      <div style="margin-top:10px;"><div class="b-meta" style="margin-bottom:5px;">屏蔽关键词（逗号分隔，命中的弹幕不展示）</div>
      <input type="text" id="dmSetWords35" value="${esc((s.blockWords || []).join(','))}" placeholder="如：广告,刷屏" style="width:100%;"></div>
      <div class="m-row"><button class="primary" onclick="kqDmSettingsSave35()">保存</button><button class="ghost" onclick="closeModal()">取消</button></div>
      <p class="b-meta">设置保存在云端账号里，换设备也生效；保存后立即按新设置过滤当前列表。</p>`);
    const rg = $('dmSetDensity35');
    if (rg) rg.oninput = () => { const l = $('dmDensityLbl35'); if (l) l.textContent = ['', '低', '中', '高'][Number(rg.value)]; };
  };
  window.kqDmSettingsSave35 = async function () {
    const s = {
      enabled: $('dmSetOn35').checked, receiveOthers: $('dmSetRecv35').checked, onlyMe: $('dmSetOnlyMe35').checked,
      density: Number($('dmSetDensity35').value) || 2, blockWords: $('dmSetWords35').value,
    };
    const r = await A('/api/r35/dm-settings', { method: 'POST', body: s });
    if (r && r.settings) { window.__kqDmSettings35 = r.settings; toast('弹幕设置已保存'); }
    closeModal(); renderKqDmRow35(); reloadKqComments();
  };
  function filterDmComments35(list) {
    const s = window.__kqDmSettings35 || { enabled: true, onlyMe: false, density: 2, blockWords: [], receiveOthers: true };
    const isDm = c => c.ctype === 'danmaku' || (c.at_sec != null && c.at_sec !== undefined);
    if (!s.enabled || !s.receiveOthers) return list.filter(c => !isDm(c));
    let dmSeen = 0;
    return list.filter(c => {
      if (!isDm(c)) return true;
      if (s.onlyMe && c.from_id !== (me && me.id)) return false;
      if ((s.blockWords || []).some(w => w && String(c.content || '').includes(w))) return false;
      dmSeen++;
      if (s.density === 1) return dmSeen % 3 === 1;
      if (s.density === 2) return dmSeen % 3 !== 0;
      return true;
    });
  }
  window.kqToggleDmSend35 = function (el) {
    kqC.dm = !!el.checked;
    const inp = $('kqCInput');
    if (inp) inp.placeholder = kqC.dm ? '这条评论会作为弹幕出现在评论列表（带「弹」标签）…' : '写评论…';
  };
  /* 语音评论：录制浮条（录制/预览/重录/发送），上传后以 voice 类型评论落库 */
  let kqRec35 = null;
  window.kqVoiceComment35 = async function () {
    const bar = $('kqVoiceBar35'); if (!bar) return;
    if (kqRec35 && kqRec35.recording) return;
    if (!navigator.mediaDevices || !window.MediaRecorder) return toast('当前浏览器不支持录音');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return toast('需要麦克风权限才能录语音评论'); }
    const rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const t0 = Date.now();
    kqRec35 = { stream, rec, chunks, recording: true, t0 };
    bar.innerHTML = `<div class="kq-voice-bar35"><span class="kq-voice-dot35"></span><span id="kqVoiceT35">录音中 0″</span><span class="grow"></span><button class="ghost small" onclick="kqVoiceCancel35()">取消</button><button class="primary small" onclick="kqVoiceStop35()">停止</button></div>`;
    kqRec35.timer = setInterval(() => { const el = $('kqVoiceT35'); if (el) el.textContent = '录音中 ' + Math.floor((Date.now() - t0) / 1000) + '″'; if (Date.now() - t0 > 60000) kqVoiceStop35(); }, 300);
    rec.start();
  };
  function kqVoiceCleanup35() { if (!kqRec35) return; clearInterval(kqRec35.timer); try { kqRec35.stream.getTracks().forEach(t => t.stop()); } catch {} }
  window.kqVoiceCancel35 = function () { if (kqRec35 && kqRec35.recording) { try { kqRec35.rec.stop(); } catch {} } kqVoiceCleanup35(); kqRec35 = null; const bar = $('kqVoiceBar35'); if (bar) bar.innerHTML = ''; };
  window.kqVoiceStop35 = function () {
    if (!kqRec35 || !kqRec35.recording) return;
    const st = kqRec35; st.recording = false;
    st.rec.onstop = () => {
      kqVoiceCleanup35();
      st.blob = new Blob(st.chunks, { type: st.rec.mimeType || 'audio/webm' });
      st.secs = Math.max(1, Math.round((Date.now() - st.t0) / 1000));
      st.url = URL.createObjectURL(st.blob);
      const bar = $('kqVoiceBar35');
      if (bar) bar.innerHTML = `<div class="kq-voice-bar35"><span>语音 ${st.secs}″</span><audio src="${esc(st.url)}" controls style="height:32px; flex:1;"></audio><button class="ghost small" onclick="kqVoiceCancel35()">重录</button><button class="primary small" onclick="kqVoiceSend35()">发送</button></div>`;
    };
    try { st.rec.stop(); } catch {}
  };
  window.kqVoiceSend35 = async function () {
    if (!kqRec35 || !kqRec35.blob || !kqC.item) return;
    const st = kqRec35;
    try {
      const f = new File([st.blob], 'voice-comment.webm', { type: st.blob.type || 'audio/webm' });
      const d = await upload('audio', f);
      const r = await A('/api/moments/' + kqC.item.id + '/comments', { method: 'POST', body: { content: String(st.secs), media_type: 'voice', media_url: d.url } });
      if (!r || !r.id) throw new Error('发送失败');
      try { URL.revokeObjectURL(st.url); } catch {}
      kqRec35 = null;
      const bar = $('kqVoiceBar35'); if (bar) bar.innerHTML = '';
      reloadKqComments();
    } catch (e) { toast('语音评论发送失败，可点发送重试'); }
  };
  window.kqPlayVoice35 = function (el, url) {
    if (!window.__kqVoiceAudio35) window.__kqVoiceAudio35 = new Audio();
    const a = window.__kqVoiceAudio35;
    if (a.dataset.cur === url && !a.paused) { a.pause(); el.classList.remove('playing'); return; }
    a.src = url; a.dataset.cur = url;
    a.play().then(() => el.classList.add('playing')).catch(() => toast('播放失败'));
    a.onended = () => el.classList.remove('playing');
  };
  window.kqTogglePanel = function (name) {
    kqC.panel = kqC.panel === name ? '' : name;
    const box = $('kqPanel');
    if (!box) return;
    if (kqC.panel !== 'emoji') { box.innerHTML = ''; return; }
    const recent = emojiRecent28();
    const cell = e => `<button class="kq-emoji-cell" data-xcarg1="${esc(e)}" onclick="kqInsertEmoji(this.dataset.xcarg1)">${e}</button>`;
    box.innerHTML = `<div class="kq-emoji-panel">
      ${recent.length ? '<div class="kq-emoji-sec">最常使用</div><div class="kq-emoji-grid">' + recent.map(cell).join('') + '</div>' : ''}
      <div class="kq-emoji-sec">全部表情</div><div class="kq-emoji-grid">${EMOJI28.map(cell).join('')}</div>
      <label class="kq-aswork"><span>同时发布为作品</span><input type="checkbox" class="ios-sw" ${kqC.asWork ? 'checked' : ''} onchange="kqToggleAsWorkSw(this)"></label>
    </div>`;
  };
  window.kqToggleAsWorkSw = function (el) { kqC.asWork = el.checked; };
  window.kqInsertEmoji = function (e) {
    const inp = $('kqCInput'); if (!inp) return;
    const pos = inp.selectionStart != null ? inp.selectionStart : inp.value.length;
    inp.value = inp.value.slice(0, pos) + e + inp.value.slice(pos);
    inp.focus();
    try { inp.setSelectionRange(pos + e.length, pos + e.length); } catch {}
    const rec = [e, ...emojiRecent28().filter(x => x !== e)].slice(0, 12);
    try { localStorage.setItem('xc_emoji_recent', JSON.stringify(rec)); } catch {}
  };
  function renderKqCMedia() {
    const box = $('kqCMediaPreview');
    if (!box) return;
    if (!kqC.media) { box.innerHTML = ''; return; }
    box.innerHTML = `<span class="b-meta">已附${kqC.media.media_type === 'live' ? ' Live 实况' : '图片/动图'}：</span><img src="${esc(kqC.media.media_url)}" style="height:44px; border-radius:7px; vertical-align:middle;"> <a href="#" onclick="window.__kqClearMedia(); return false;">移除</a>`;
  }
  window.__kqClearMedia = () => { kqC.media = null; renderKqCMedia(); };
  window.closeKqDrawer = function () { const d = $('kqDrawer'); if (d) { if (window.DissolveFX) { try { window.DissolveFX.play(d, {}); } catch {} } d.classList.remove('open'); } };
  window.kqTogglePacket = function () {
    kqC.packet = !kqC.packet;
    $('kqPacketBox').classList.toggle('hidden', !kqC.packet);
    $('kqPacketBtn').classList.toggle('on', kqC.packet);
    $('kqPacketBtn').textContent = kqC.packet ? '🧧 红包已塞（发送时扣款）' : '🧧 红包';
    if (kqC.packet) $('kqPacketTotal').focus();
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.kqPickMentions = async function () {
    const fl = await A('/api/friends/list');
    const friends = (fl && fl.friends) || [];
    if (!friends.length) return toast('还没有好友可 @');
    openModal('<h3>@ 哪位好友？（可多选）</h3>' + friends.map(f => `<label class="board-item" style="display:flex; gap:8px; align-items:center;"><input type="checkbox" class="kq-mention-ck" value="${f.friend_id}" ${kqC.mentions.includes(f.friend_id) ? 'checked' : ''}> <img class="avatar" src="${avatarUrl(f.avatar, f.username)}"> ${esc(f.username)}</label>`).join('') +
      '<div class="m-row"><button class="primary" onclick="kqSaveMentions()">确定</button><button class="ghost" onclick="closeModal()">取消</button></div>');
  };
  window.kqSaveMentions = function () {
    kqC.mentions = [...document.querySelectorAll('.kq-mention-ck:checked')].map(x => Number(x.value));
    const info = $('kqMentionInfo');
    if (info) info.textContent = kqC.mentions.length ? '已 @ ' + kqC.mentions.length + ' 位好友' : '';
    closeModal();
  };
  window.kqSetSort = function (s) {
    kqC.sort = s;
    document.querySelectorAll('.kq-sort button').forEach(b => b.classList.toggle('on', b.dataset.sort === s));
    reloadKqComments();
  };
  async function reloadKqComments() {
    const list = $('kqCList');
    if (!list || !kqC.item) return;
    const d = await A('/api/f28/comments/' + kqC.item.id + (kqC.sort ? '?sort=' + kqC.sort : ''));
    const allComments = (d && d.comments) || [];
    const comments = filterDmComments35(allComments); // (35·L) 弹幕按云端设置过滤（密度/屏蔽词/仅我可见/接收开关）
    kqC.item.commentCount = allComments.length;
    const title = $('kqCTitle'); if (title) title.textContent = '评论 ' + allComments.length;
    const div = kq.items && document.querySelector('.kq-item');
    const railBtn = [...document.querySelectorAll('.kq-item')].find(x => x._item === kqC.item);
    if (railBtn) { const n = railBtn.querySelector('[data-act=comment] .n'); if (n) n.textContent = allComments.length; }
    if (!comments.length) { list.innerHTML = '<p class="b-meta" style="text-align:center; padding:18px;">还没有评论，来抢沙发 🛋</p>'; return; }
    // 回复归组：沿 reply_to 链找到根评论，回复平铺挂在根评论下（抖音式）
    const byId = {}; comments.forEach(c => { byId[c.id] = c; });
    const rootOf = c => { let cur = c, guard = 0; while (cur && cur.reply_to && byId[cur.reply_to] && guard++ < 10) cur = byId[cur.reply_to]; return cur || c; };
    const roots = [], repliesOf = {};
    comments.forEach(c => {
      const root = rootOf(c);
      if (root.id === c.id) roots.push(c);
      else (repliesOf[root.id] = repliesOf[root.id] || []).push(c);
    });
    list.innerHTML = roots.map(c => commentHtml28(c, kqC.item, repliesOf[c.id] || [])).join('');
    bindLivePress(list);
  }
  function commentHtml28(c, item, replies) {
    let media = '';
    if (c.media_type === 'live' && c.media_url) {
      media = `<span class="kq-live-wrap"><img class="cmt-media" src="${esc(c.media_url)}" alt="Live 实况">
        <span class="kq-live-tag">● LIVE</span>
        ${c.live_video ? `<video class="cmt-media kq-live-vid" src="${esc(c.live_video)}" playsinline loop muted preload="metadata"></video>
        <span class="kq-live-hint">长按播放实况</span>` : ''}</span>`;
    } else if (c.media_url) media = `<img class="cmt-media" src="${esc(c.media_url)}" data-xcarg1="${esc(c.media_url)}" onclick="window.openViewer51 ? openViewer51({type:'image',url:this.dataset.xcarg1}) : window.open(this.dataset.xcarg1,'_blank')">`;
    let packet = '';
    if (c.packet) {
      const p = c.packet;
      packet = `<div class="kq-packet ${p.finished ? 'done' : ''}" onclick="kqClaimPacket(${p.id}, this)">
        <span class="kq-packet-ic">🧧</span>
        <span class="grow"><b>评论红包</b><div class="pkt-state">${p.finished ? '已抢完' : '已抢 ' + p.claimed_count + '/' + p.count + ' · 剩 ¥' + ((p.total_cents - p.claimed_cents) / 100).toFixed(2)}</div></span>
        <span class="kq-packet-go">${p.finished ? '抢光了' : '抢'}</span></div>`;
    }
    const mentions = (() => { try { return JSON.parse(c.mentions || '[]'); } catch { return []; } })();
    const role = typeof roleBadge === 'function' ? roleBadge(c.author_role) : '';
    /* (35·L) 弹幕评论带「弹」小标签混排；语音评论渲染为线条波形+时长，点按播放 */
    const dmTag35 = (c.ctype === 'danmaku' || (c.at_sec != null && c.at_sec !== undefined)) ? '<span class="kq-dmtag35">弹</span>' : '';
    let voice35 = '';
    if (c.media_type === 'voice' && c.media_url) {
      const secs = parseInt(c.content) || 0;
      const bars = Array.from({ length: 14 }, (_, i) => `<i style="height:${5 + ((c.id * 7 + i * 11) % 11)}px"></i>`).join('');
      voice35 = `<div class="kq-voice35" data-xcarg1="${esc(c.media_url)}" onclick="kqPlayVoice35(this, this.dataset.xcarg1)"><span class="kq-voice-ic35">${ic20('mic', 13)}</span><span class="kq-voice-bars35">${bars}</span><span class="kq-voice-t35">${secs}″</span></div>`;
    }
    const replyHtml = (replies || []).map((r, i) => `<div class="kq-cmt kq-reply ${i >= 2 ? 'kq-reply-extra hidden' : ''}">
        <img class="av sm" src="${avatarUrl(r.avatar, r.username)}" onclick="kqOpenProfile35(${r.from_id})">
        <div style="flex:1;">
          <div class="nm">${esc(r.username)}${r.is_author ? '<span class="kq-author-badge">作者</span>' : ''}${typeof roleBadge === 'function' ? roleBadge(r.author_role) : ''}</div>
          <div class="ct">${r.reply_to_name && r.reply_to_name !== c.username ? '<span class="kq-at">回复 @' + esc(r.reply_to_name) + '：</span>' : ''}${esc(r.content || '')}</div>
          ${r.media_url && r.media_type !== 'live' ? `<img class="cmt-media" src="${esc(r.media_url)}">` : ''}
          <div class="kq-cmt-meta"><span>${fmtTime(r.created_at)}${r.region ? ' · ' + esc(r.region) : ''}</span>
            <a href="#" data-xcarg1="${esc(r.username)}" onclick="kqReplyTo(${r.id}, this.dataset.xcarg1); return false;">回复</a></div>
        </div>
        <div class="kq-cmt-side">
          <button class="kq-like-btn ${r.liked ? 'liked' : ''}" onclick="kqLikeComment(${r.id}, this)">❤<span>${r.like_count || ''}</span></button>
          <button class="kq-dislike-btn ${r.disliked ? 'on' : ''}" onclick="kqDislikeComment(${r.id}, this)">踩<span>${r.dislike_count || ''}</span></button>
        </div>
      </div>`).join('');
    return `<div class="kq-cmt">
      <img class="av" src="${avatarUrl(c.avatar, c.username)}" onclick="kqOpenProfile35(${c.from_id})">
      <div style="flex:1; min-width:0;">
        <div class="nm">${esc(c.username)}${c.is_author ? '<span class="kq-author-badge">作者</span>' : ''}${role}${dmTag35}${c.pinned ? ' 📌' : ''}${c.is_god ? '<span class="kq-god">神评论</span>' : ''}</div>
        <div class="ct">${c.reply_to_name ? '<span class="kq-at">回复 @' + esc(c.reply_to_name) + '：</span>' : ''}${voice35 ? '' : esc(c.content || '')}${mentions.length ? ' <span style="color:#0F8FE0;">@了 ' + mentions.length + ' 位好友</span>' : ''}</div>
        ${voice35}${media}${packet}
        <div class="kq-cmt-meta"><span>${fmtTime(c.created_at)}${c.region ? ' · ' + esc(c.region) : ''}</span>
          <a href="#" data-xcarg1="${esc(c.username)}" onclick="kqReplyTo(${c.id}, this.dataset.xcarg1); return false;">回复</a>
          <a href="#" onclick="kqVideoReply(${c.id}); return false;">🎬 视频回复</a>
          ${item.user_id === (me && me.id) ? `<a href="#" onclick="kqPinComment(${c.id}); return false;">置顶</a>` : ''}
        </div>
        ${(replies || []).length ? `<div class="kq-replies">${replyHtml}${replies.length > 2 ? `<button class="kq-expand" onclick="kqToggleReplies(this)">展开 ${replies.length} 条回复 ▾</button>` : ''}</div>` : ''}
      </div>
      <div class="kq-cmt-side">
        <button class="kq-like-btn ${c.liked ? 'liked' : ''}" onclick="kqLikeComment(${c.id}, this)">❤<span>${c.like_count || ''}</span></button>
        <button class="kq-dislike-btn ${c.disliked ? 'on' : ''}" onclick="kqDislikeComment(${c.id}, this)">踩<span>${c.dislike_count || ''}</span></button>
      </div></div>`;
  }
  window.kqToggleReplies = function (btn) {
    const box = btn.closest('.kq-replies');
    const extras = box.querySelectorAll('.kq-reply-extra');
    const opening = extras.length && extras[0].classList.contains('hidden');
    extras.forEach(x => x.classList.toggle('hidden', !opening));
    btn.textContent = opening ? '收起回复 ▴' : '展开 ' + box.querySelectorAll('.kq-reply').length + ' 条回复 ▾';
  };
  /* Live 实况：长按才播（按住显示动图层，松手回封面），不再内嵌一个带控制条的播放器 */
  function bindLivePress(list) {
    list.querySelectorAll('.kq-live-wrap').forEach(wrap => {
      const vid = wrap.querySelector('.kq-live-vid');
      if (!vid) return;
      const start = e => { e.preventDefault(); wrap.classList.add('playing'); vid.currentTime = 0; vid.play().catch(() => {}); };
      const stop = () => { wrap.classList.remove('playing'); vid.pause(); };
      wrap.addEventListener('pointerdown', start);
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => wrap.addEventListener(ev, stop));
      wrap.addEventListener('contextmenu', e => e.preventDefault());
    });
  }
  window.kqReplyTo = function (cid, name) {
    kqC.replyTo = cid; kqC.replyName = name;
    const chip = $('kqReplyChip');
    if (chip) chip.innerHTML = `<span class="kq-reply-chip">回复 @${esc(name)} <a href="#" onclick="kqCancelReply(); return false;">✕</a></span>`;
    const inp = $('kqCInput'); if (inp) inp.focus();
  };
  window.kqCancelReply = function () { kqC.replyTo = 0; kqC.replyName = ''; const chip = $('kqReplyChip'); if (chip) chip.innerHTML = ''; };
  window.kqLikeComment = async function (cid, el) {
    const r = await A('/api/f28/comments/' + cid + '/like', { method: 'POST', body: {} });
    if (r && el) { el.classList.toggle('liked', !!r.liked); const s = el.querySelector('span'); if (s) s.textContent = r.like_count || ''; }
  };
  window.kqDislikeComment = async function (cid, el) {
    const r = await A('/api/f28/comments/' + cid + '/dislike', { method: 'POST', body: {} });
    if (r && el) { el.classList.toggle('on', !!r.disliked); const s = el.querySelector('span'); if (s) s.textContent = r.dislike_count || ''; }
  };
  window.kqPinComment = async function (cid) {
    const r = await A('/api/moments/comments/' + cid + '/pin', { method: 'POST', body: {} });
    if (r) { toast('已置顶 📌'); reloadKqComments(); }
  };
  window.kqClaimPacket = async function (pid, el) {
    if (el.classList.contains('done')) return toast('这个红包已经抢完了');
    const r = await A('/api/f28/packet/claim', { method: 'POST', body: { packet_id: pid } });
    if (r && r.ok) { toast('🎉 抢到 ¥' + (r.amount_cents / 100).toFixed(2)); reloadKqComments(); }
  };
  window.kqVideoReply = async function (cid) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'video/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const d = await upload('video', f);
        const r = await A('/api/f28/comments/' + cid + '/video-reply', { method: 'POST', body: { video_url: d.url } });
        if (r && r.ok) { toast('🎬 视频回复已发布'); reloadKqComments(); }
      } catch (err) { toast(err.message); }
    };
    inp.click();
  };
  /* 发送链路：发送中禁用按钮防重复；失败时文本/附件/回复目标全部保留，可直接重发 */
  window.sendKqComment = async function () {
    if (kqC.sending) return;
    const input = $('kqCInput');
    const content = input.value.trim();
    if (!content && !kqC.media) return toast('写点什么或附张图吧');
    const body = { content, mentions: kqC.mentions };
    if (kqC.media) Object.assign(body, kqC.media);
    if (kqC.replyTo) body.replyTo = kqC.replyTo;
    if (kqC.dm) {
      const div = kq.cur, v = div && div.querySelector('video');
      body.at_sec = v ? Math.floor(v.currentTime || 0) : 0;
    }
    if (kqC.packet) {
      const total = Math.round(Number($('kqPacketTotal').value || 0) * 100);
      const count = Number($('kqPacketCount').value || 0);
      const pw = $('kqPacketPw').value;
      if (!total || !count || !pw) return toast('红包要填总额、个数和支付密码');
      body.packet = { total_cents: total, count, pay_password: pw };
    }
    // 正式版融合：乐观插入——评论先上屏（发送中态），成功后 reload 换服务端真数据；失败变红、点击把原文放回输入框重发
    const listEl = $('kqCList');
    let optNode = null;
    if (listEl && (content || (kqC.media && kqC.media.media_url))) {
      if (listEl.querySelector('p.b-meta')) listEl.innerHTML = '';
      optNode = document.createElement('div');
      optNode.className = 'kq-cmt kq-opt';
      optNode.innerHTML = `<img class="av" src="${avatarUrl(me.avatar, me.username)}"><div style="flex:1; min-width:0;"><div class="nm">${esc(me.username)}</div><div class="ct">${kqC.replyTo && kqC.replyName ? '<span class="kq-at">回复 @' + esc(kqC.replyName) + '：</span>' : ''}${esc(content)}${kqC.media && kqC.media.media_url ? `<img class="cmt-media" src="${esc(kqC.media.media_url)}">` : ''}</div><div class="kq-cmt-meta"><span>发送中…</span></div></div>`;
      if (kqC.sort === 'new') listEl.prepend(optNode); else listEl.appendChild(optNode);
      listEl.scrollTop = kqC.sort === 'new' ? 0 : listEl.scrollHeight;
      input.value = '';
    }
    const sendBtn = $('kqSendBtn');
    kqC.sending = true;
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '发送中…'; }
    let r = null;
    try { r = await A('/api/moments/' + kqC.item.id + '/comments', { method: 'POST', body }); } catch { r = null; }
    kqC.sending = false;
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = '发送'; }
    if (!r || !r.id) {
      if (optNode) {
        optNode.classList.remove('kq-opt');
        optNode.classList.add('kq-fail');
        const meta = optNode.querySelector('.kq-cmt-meta');
        if (meta) meta.innerHTML = '<span class="kq-fail-tag">发送失败，点击把原文放回输入框重发</span>';
        optNode.onclick = () => { optNode.remove(); const inp2 = $('kqCInput'); if (inp2) { if (!inp2.value) inp2.value = content; inp2.focus(); } };
      } else if (!input.value) input.value = content;
      toast('发送失败，内容已保留，可点失败评论或直接改后重发');
      return;
    }
    if (kqC.dm && content) kqSpawnDmLocal(content);
    if (kqC.asWork) {
      const wb = { content: content || '分享一张图片', images: [], videos: [] };
      if (kqC.media && kqC.media.media_url) wb.images = [kqC.media.media_url];
      if (kqC.media && kqC.media.live_video) wb.videos = [kqC.media.live_video];
      A('/api/moments', { method: 'POST', body: wb }).then(x => toast(x ? '评论已发送，并同步发布为作品 ✅' : '评论已发送（发布为作品失败）'));
    }
    input.value = ''; kqC.media = null; kqC.mentions = []; kqC.asWork = false; kqC.panel = '';
    const panel = $('kqPanel'); if (panel) panel.innerHTML = '';
    const mi = $('kqMentionInfo'); if (mi) mi.textContent = '';
    kqCancelReply();
    renderKqCMedia();
    if (kqC.packet) kqTogglePacket();
    api('/api/f27/video/event', { method: 'POST', body: { moment_id: kqC.item.id, kind: 'comment' } }).catch(() => {});
    reloadKqComments();
  };
  window.kqLotteryForm = function () {
    $('kqLotteryBox').innerHTML = `<div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:7px;">
      <input type="text" id="kqLotKw" placeholder="抽奖关键词" style="width:110px;">
      <input type="number" id="kqLotPrize" placeholder="奖金（元）" style="width:100px;">
      <input type="password" id="kqLotPw" placeholder="支付密码" style="width:110px;">
      <button class="primary small" onclick="kqCreateLottery()">发起抽奖（托管奖金）</button></div>`;
    bindPinField($('kqLotPw'), '评论抽奖 · 支付密码');
  };
  window.kqCreateLottery = async function () {
    const r = await A('/api/f28/lottery', { method: 'POST', body: { moment_id: kqC.item.id, keyword: $('kqLotKw').value.trim(), prize_cents: Math.round(Number($('kqLotPrize').value || 0) * 100), pay_password: $('kqLotPw').value } });
    if (r && r.ok) { toast('🎁 抽奖已发起'); $('kqLotteryBox').innerHTML = ''; reloadKqComments(); loadKqLotteries(kqC.item.id); }
  };
  async function loadKqLotteries(mid) {
    const rows = await A('/api/f28/lottery/by-moment/' + mid);
    if (!Array.isArray(rows) || !rows.length) return;
    const drawer = $('kqDrawer');
    const head = drawer.querySelector('.kq-d-head');
    const bar = document.createElement('div');
    bar.style.cssText = 'padding:7px 14px; background:#fff7e6; color:#7c4a03; font-size:13px;';
    bar.innerHTML = rows.map(l => `🎁 抽奖「${esc(l.keyword)}」奖金 ¥${(l.prize_cents / 100).toFixed(2)} · ${l.status === 'open' ? '进行中' : l.status === 'drawn' ? '已开奖（赢家 ID ' + l.winner_id + '）' : '已退款'} ${l.status === 'open' && l.from_id === (me && me.id) ? `<button class="primary small" onclick="kqDrawLottery(${l.id})">立即开奖</button>` : ''}`).join('<br>');
    head.after(bar);
  }
  window.kqDrawLottery = async function (id) {
    const r = await A('/api/f28/lottery/' + id + '/draw', { method: 'POST', body: {} });
    if (r) { toast(r.refunded ? '无人参与，奖金已退回' : '🎉 中奖者：' + (r.winner_name || r.winner_id)); closeKqDrawer(); }
  };

  /* ---------- 作者主页 ---------- */
  function sheetLayer(id) {
    let el = $(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'kq-sheet-layer hidden'; el.id = id;
      document.body.appendChild(el);
    }
    return el;
  }
  window.openAuthor28 = async function (uid) {
    const layer = sheetLayer('kqAuthorLayer');
    layer.classList.remove('hidden');
    layer.innerHTML = '<div style="padding:100px; text-align:center;">加载中…</div>';
    const r = await A('/api/f28/author/' + uid);
    if (!r) { layer.classList.add('hidden'); return; }
    const u = r.user, s = r.stats;
    layer.innerHTML = `
      <div style="height:150px; background:${u.cover ? `url(${esc(u.cover)}) center/cover` : 'linear-gradient(120deg,#fe2c55,#f59e0b)'}; position:relative;">
        <button onclick="document.getElementById('kqAuthorLayer').classList.add('hidden')" style="position:absolute; top:calc(8px + env(safe-area-inset-top)); left:8px; background:rgba(0,0,0,.4); color:#fff; border:none; width:44px; height:44px; border-radius:50%; font-size:20px;">‹</button>
      </div>
      <div style="padding:0 16px;">
        <img src="${avatarUrl(u.avatar, u.username)}" style="width:80px; height:80px; border-radius:50%; border:3px solid var(--panel,#fff); margin-top:-40px; object-fit:cover; background:#fff;">
        <div style="font-size:21px; font-weight:800; margin-top:8px; line-height:1.3;">${esc(u.username)}</div>
        <div class="b-meta" style="margin-top:4px; font-size:13px;">小聊号：${esc(u.custom_id || String(u.id))}${u.region ? ' · ' + esc(u.region) : ''}</div>
        <div style="margin:8px 0; font-size:14px; line-height:1.55;">${esc(u.signature || '')}</div>
        ${r.live_room && !r.is_self ? `<div class="board-item" style="border-color:#fe2c55; cursor:pointer; margin:8px 0;" onclick="document.getElementById('kqAuthorLayer').classList.add('hidden'); typeof enterLive27 === 'function' && enterLive27(${r.live_room.id})">🔴 正在直播：${esc(r.live_room.title || '')} · 点此进入直播间</div>` : ''}
        <div style="display:flex; gap:24px; margin:16px 0; font-size:14.5px;">
          <span><b>${s.likes_total}</b> 获赞</span><span><b>${s.following}</b> 关注</span><span><b>${s.followers}</b> 粉丝</span>
          <span style="margin-left:auto;"><a href="#" onclick="openFansRank28(${u.id}); return false;">粉丝榜 ›</a></span>
        </div>
        ${r.is_self ? '<div class="b-meta">这是你自己的主页</div>' : `<div style="display:flex; gap:9px; margin-bottom:12px;">
          <button class="primary" style="flex:1;" id="kqAuthorFollowBtn" onclick="kqAuthorToggleFollow(${u.id}, this)">${r.following ? '已关注' : '＋ 关注'}</button>
          <button class="ghost" style="flex:1;" onclick="document.getElementById('kqAuthorLayer').classList.add('hidden'); closeKuaishuai(); openChat('private', ${u.id});">发私信</button>
        </div>`}
        ${(r.series || []).length ? `<div style="display:flex; gap:7px; flex-wrap:wrap; margin-bottom:9px;">${r.series.map(s2 => `<span class="kq-chip" data-xcarg1="${esc(s2.name)}" onclick="openSeriesWorks28(${s2.id}, this.dataset.xcarg1)">📚 ${esc(s2.name)}（${s2.works_count}）</span>`).join('')}</div>` : ''}
        <h3 class="sec-title">作品（${r.works.length}）</h3>
      </div>
      <div class="kq-grid3">${r.works.map(w => `<div class="cell" onclick="document.getElementById('kqAuthorLayer').classList.add('hidden'); openKuaishuai({startId:${w.id}})">
        ${w.cover ? `<img src="${esc(w.cover)}">` : ''}${w.pinned ? '<span class="pin">置顶</span>' : ''}<span class="pl">▶ ${w.plays}</span></div>`).join('') || '<p class="b-meta" style="padding:14px;">还没有视频作品</p>'}</div>
      <div style="height:30px;"></div>`;
  };
  window.kqAuthorToggleFollow = async function (uid, btn) {
    const r = await A('/api/follows/' + uid, { method: 'POST', body: {} });
    if (r) btn.textContent = r.following ? '已关注' : '＋ 关注';
  };
  window.openFansRank28 = async function (uid) {
    const rows = await A('/api/f28/author/' + uid + '/fans-rank');
    if (!Array.isArray(rows)) return;
    openModal('<h3>🏆 粉丝贡献榜（送礼+点赞）</h3>' + (rows.length ? rows.map((x, i) => `<div class="board-item">${['🥇', '🥈', '🥉'][i] || (i + 1) + '.'} <img class="avatar" src="${avatarUrl(x.avatar, x.username)}"> ${esc(x.username)} <span class="b-meta">送礼 ¥${(x.gift_cents / 100).toFixed(2)} · 点赞 ${x.likes}</span></div>`).join('') : '<p class="b-meta">暂无贡献记录</p>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.openSeriesWorks28 = async function (sid, name) {
    toast('合集「' + name + '」的作品在作者主页作品墙里按合集归类展示');
  };

  /* ---------- 创作者中心 / 播放历史 / 话题页 ---------- */
  window.openCreator28 = async function () {
    const layer = sheetLayer('kqCreatorLayer');
    layer.classList.remove('hidden');
    layer.innerHTML = '<div style="padding:100px; text-align:center;">加载中…</div>';
    const r = await A('/api/f28/creator/me');
    if (!r) { layer.classList.add('hidden'); return; }
    const q = await A('/api/f28/quality/me');
    layer.innerHTML = `
      <div class="kq-sheet-head"><button onclick="document.getElementById('kqCreatorLayer').classList.add('hidden')">‹</button><b>🎬 创作者中心</b></div>
      <div style="padding:14px;">
        <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; text-align:center;">
          <div class="board-item"><b style="font-size:19px;">${r.likes_total}</b><div class="b-meta">获赞</div></div>
          <div class="board-item"><b style="font-size:19px;">${r.followers}</b><div class="b-meta">粉丝</div></div>
          <div class="board-item"><b style="font-size:19px;">${r.following}</b><div class="b-meta">关注</div></div>
          <div class="board-item"><b style="font-size:19px;">${r.total_plays}</b><div class="b-meta">总播放</div></div>
        </div>
        <p class="b-meta" style="margin:10px 0;">作品 ${r.works_count} 个 · 今日已刷 ${q ? Math.floor((q.watched_today_ms || 0) / 60000) : 0} 分钟${q && q.daily_limit_min ? ' / 上限 ' + q.daily_limit_min + ' 分钟' : ''} · 默认画质 ${q && q.quality_default === 'low' ? '流畅' : '原画'}${q && q.quality_max ? ' · 我的上限：' + (q.quality_max === 'low' ? '仅流畅' : '可原画') : ''}（全部为真实数据）</p>
        <h3 class="sec-title">📚 我的合集</h3>
        <div id="kqMySeries"></div>
        <div style="display:flex; gap:7px; margin:8px 0 14px;"><input type="text" id="kqSeriesName" placeholder="新建合集名" style="flex:1;"><button class="primary small" onclick="kqCreateSeries()">新建合集</button></div>
        <h3 class="sec-title">我的作品（点数据看漏斗）</h3>
        ${(r.works || []).map(w => `<div class="board-item" style="display:flex; gap:10px; align-items:center;">
          ${w.cover ? `<img src="${esc(w.cover)}" style="width:52px; height:66px; object-fit:cover; border-radius:7px;">` : '<div style="width:52px; height:66px; background:#222; border-radius:7px;"></div>'}
          <div style="flex:1;"><div>${esc(String(w.content || '').slice(0, 42)) || '（无文案）'}${w.pinned ? ' 📌' : ''}</div>
          <div class="b-meta">▶ ${w.plays} · ❤ ${w.likes} · 💬 ${w.comments} · ${fmtTime(w.created_at)}</div></div>
          <button class="ghost small" onclick="kqWorkFunnel(${w.id})">数据</button>
          <button class="ghost small" onclick="kqAddToSeries(${w.id})">入合集</button>
        </div>`).join('') || '<p class="b-meta">还没有视频作品，去发一条吧。</p>'}
      </div>`;
    loadKqMySeries();
  };
  async function loadKqMySeries() {
    const box = $('kqMySeries'); if (!box) return;
    const rows = await A('/api/f28/series/mine');
    box.innerHTML = Array.isArray(rows) && rows.length ? rows.map(s => `<span class="kq-chip">📚 ${esc(s.name)}（${s.works_count}） <a href="#" onclick="kqDelSeries(${s.id}); return false;">删</a></span>`).join('') : '<span class="b-meta">暂无合集</span>';
  }
  window.kqCreateSeries = async function () {
    const name = $('kqSeriesName').value.trim();
    if (!name) return toast('先给合集起个名');
    const r = await A('/api/f28/series', { method: 'POST', body: { name } });
    if (r && r.ok) { toast('合集已建'); loadKqMySeries(); }
  };
  window.kqDelSeries = async function (id) { if (!await uiConfirm('删除这个合集？（作品本身不会被删）', { danger: true, okText: '删除' })) return; const r = await A('/api/f28/series/' + id, { method: 'DELETE' }); if (r) loadKqMySeries(); };
  window.kqAddToSeries = async function (mid) {
    const rows = await A('/api/f28/series/mine');
    if (!Array.isArray(rows) || !rows.length) return toast('先新建一个合集');
    openModal('<h3>加入哪个合集？</h3>' + rows.map(s => `<div class="board-item" onclick="kqDoAddSeries(${s.id}, ${mid})">📚 ${esc(s.name)}</div>`).join('') + '<div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>');
  };
  window.kqDoAddSeries = async function (sid, mid) {
    const r = await A('/api/f28/series/' + sid + '/add', { method: 'POST', body: { moment_id: mid } });
    if (r && r.ok) toast('已加入合集 📚');
    closeModal();
  };
  window.kqWorkFunnel = async function (mid) {
    const s = await A('/api/f28/work-stats/' + mid);
    if (!s) return;
    openModal(`<h3>📊 作品数据（真实统计）</h3>
      <div class="board-item">▶ 播放 <b>${s.plays}</b> · 独立观众 <b>${s.viewers}</b></div>
      <div class="board-item">完播 <b>${s.completes}</b> · 完播率 <b>${s.complete_rate}%</b></div>
      <div class="board-item">❤ 点赞 <b>${s.likes}</b> · 点赞率 <b>${s.like_rate}%</b></div>
      <div class="board-item">💬 评论 <b>${s.comments}</b> · 评论率 <b>${s.comment_rate}%</b></div>
      <div class="board-item">↗ 转发 <b>${s.shares}</b> · 转发率 <b>${s.share_rate}%</b></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.openHistory28 = async function () {
    const layer = sheetLayer('kqHistoryLayer');
    layer.classList.remove('hidden');
    const rows = await A('/api/f28/history');
    layer.innerHTML = `
      <div class="kq-sheet-head"><button onclick="document.getElementById('kqHistoryLayer').classList.add('hidden')">‹</button><b>🕘 播放历史</b>
      <button class="ghost small" style="margin-left:auto; font-size:13px;" onclick="kqClearHistory()">清空历史</button></div>
      <div class="kq-grid3">${(rows || []).map(w => `<div class="cell" onclick="document.getElementById('kqHistoryLayer').classList.add('hidden'); openKuaishuai({startId:${w.id}})">${w.cover ? `<img src="${esc(w.cover)}">` : ''}<span class="pl">@${esc(w.username || '')}</span></div>`).join('') || '<p class="b-meta" style="padding:16px;">还没有观看记录</p>'}</div>`;
  };
  window.kqClearHistory = async function () {
    if (!await uiConfirm('清空全部播放历史？', { danger: true, okText: '清空' })) return;
    const r = await A('/api/f28/history', { method: 'DELETE' });
    if (r && r.ok) { toast('播放历史已清空'); openHistory28(); }
  };
  window.openTag28 = async function (tag) {
    const layer = sheetLayer('kqTagLayer');
    layer.classList.remove('hidden');
    layer.innerHTML = '<div style="padding:100px; text-align:center;">加载中…</div>';
    const r = await A('/api/f28/tag/' + encodeURIComponent(tag));
    if (!r) { layer.classList.add('hidden'); return; }
    layer.innerHTML = `
      <div class="kq-sheet-head"><button onclick="document.getElementById('kqTagLayer').classList.add('hidden')">‹</button><b>#${esc(r.tag)} 话题挑战</b></div>
      <div style="padding:14px;">
        <p>共 <b>${r.works_count}</b> 个作品 · 总播放 <b>${r.total_plays}</b></p>
        <button class="primary" data-xcarg1="${esc(r.tag)}" onclick="document.getElementById('kqTagLayer').classList.add('hidden'); closeKuaishuai(); switchNav('moments'); var t=document.getElementById('momentTags'); if(t) t.value=this.dataset.xcarg1;">🎬 参与挑战（发作品带上 #${esc(r.tag)}）</button>
        <h3 class="sec-title">🏆 播放排行榜</h3>
        ${(r.list || []).map((w, i) => `<div class="board-item" onclick="document.getElementById('kqTagLayer').classList.add('hidden'); openKuaishuai({startId:${w.id}})">${i + 1}. ${w.cover ? `<img src="${esc(w.cover)}" style="width:40px; height:50px; object-fit:cover; border-radius:6px; vertical-align:middle;">` : ''} @${esc(w.username)} · ▶ ${w.plays} · ❤ ${w.likeCount}</div>`).join('') || '<p class="b-meta">暂无作品</p>'}
      </div>`;
  };

  /* ---------- 发布增强：封面 / 配乐 / 合拍 / 低码率版 ---------- */
  const pend = { cover: '', music: null, lowByUrl: {} };
  /* 示例配乐（SoundHelix 示例音频，非站内曲库）：仅供发布配乐，名称明示「示例」 */
  const MUSIC_LIB = [
    { name: '示例配乐 · 轻快日常（SoundHelix 示例）', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3' },
    { name: '示例配乐 · 城市夜行（SoundHelix 示例）', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3' },
    { name: '示例配乐 · 山野清风（SoundHelix 示例）', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3' },
    { name: '示例配乐 · 热血节奏（SoundHelix 示例）', url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3' },
  ];
  function injectPublishTools() {
    const mv = $('momentVideo');
    if (!mv || $('kqPubTools')) return;
    const host = mv.closest('label') ? mv.closest('label').parentNode : mv.parentNode;
    if (!host) return;
    const box = document.createElement('div');
    box.id = 'kqPubTools';
    box.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; align-items:center;';
    box.innerHTML = `
      <label class="ghost small">🖼 选封面<input type="file" id="kqPubCover" accept="image/*" hidden></label>
      <span id="kqCoverInfo" class="b-meta"></span>
      <select id="kqPubMusic" style="max-width:170px;"><option value="">🎵 不配乐</option>${MUSIC_LIB.map((m, i) => `<option value="${i}">${esc(m.name)}</option>`).join('')}</select>
      <span id="kqDuetInfo" class="b-meta"></span>
      <span id="kqLowInfo" class="b-meta"></span>`;
    host.appendChild(box);
    $('kqPubCover').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const c = await compressImage(f); const d = await upload('image', c); pend.cover = d.url; $('kqCoverInfo').textContent = '封面已选 ✓（不选则自动抽帧）'; }
      catch (err) { toast(err.message); }
    };
    $('kqPubMusic').onchange = e => { const i = e.target.value; pend.music = i === '' ? null : MUSIC_LIB[Number(i)]; };
    mv.addEventListener('change', () => {
      // 等 app.js 上传完原视频后，请服务端生成低码率版（ffmpeg），发布时一并带上
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const url = (window.momentMedia && momentMedia.videos && momentMedia.videos[0]) || '';
        if (url && !pend.lowByUrl[url]) {
          clearInterval(timer);
          const info = $('kqLowInfo'); if (info) info.textContent = '正在生成流畅版…';
          const r = await A('/api/f28/video/low', { method: 'POST', body: { url } });
          if (r && r.low_url) { pend.lowByUrl[url] = r.low_url; if (info) info.textContent = '流畅版已生成 ✓'; }
          else if (info) info.textContent = '流畅版生成失败，仅原画';
        }
        if (tries > 40) clearInterval(timer);
      }, 500);
    });
    setInterval(() => {
      const info = $('kqDuetInfo');
      if (info) info.textContent = window.__kqDuetOf ? '🎬 本条将与作品 #' + window.__kqDuetOf + ' 合拍（发布后自动清除）' : '';
    }, 800);
  }
  setInterval(injectPublishTools, 1200);
  // 拦截发布请求，把封面/配乐/合拍/低码率版并入 body
  const _api28 = window.api;
  if (typeof _api28 === 'function') {
    window.api = async function (path, opts) {
      if (path === '/api/moments' && opts && opts.method === 'POST' && opts.body) {
        const b = opts.body;
        if (Array.isArray(b.videos) && b.videos[0]) {
          if (pend.lowByUrl[b.videos[0]]) b.videoLow = pend.lowByUrl[b.videos[0]];
          if (window.__kqDuetOf) { b.duetOf = window.__kqDuetOf; }
        }
        if (pend.cover) b.cover = pend.cover;
        if (pend.music) b.music = pend.music;
        const r = await _api28(path, opts);
        pend.cover = ''; pend.music = null; window.__kqDuetOf = 0;
        const ci = $('kqCoverInfo'); if (ci) ci.textContent = '';
        const ms = $('kqPubMusic'); if (ms) ms.value = '';
        return r;
      }
      return _api28(path, opts);
    };
  }

  /* ================= (44) 批量发布：多选视频 → 逐个配文案 → 串行上传+发布 =================
     串行（并发 1）是刻意的：2 核服务器转码队列经不起并发轰炸；单个失败只标红可单独重试，
     单个上传中可取消（XHR abort），已完成的不受影响。上传走 /api/upload/video（XHR 带进度），
     发布走既有 POST /api/moments（channel=kuaishuai，与单条发布同一接口）。 */
  const BQ = { items: [], running: false, seq: 0 };
  function bqRender() {
    const box = $('bqList'); if (!box) return;
    const stTxt = { wait: '待上传', uploading: '上传中', publishing: '发布中', done: '已发布', error: '失败', cancelled: '已取消' };
    box.innerHTML = BQ.items.map(it => `<div class="bq-row">
      <video src="${esc(it.objUrl)}" preload="metadata" muted playsinline></video>
      <div class="grow"><b style="font-size:13.5px;">${esc(it.file.name)}</b> <span class="b-meta">${(it.file.size / 1048576).toFixed(1)} MB</span>
        <input data-bq-cap="${it.id}" placeholder="给这个视频配一句文案…" value="${esc(it.caption)}" ${it.status === 'done' ? 'disabled' : ''}>
        <div class="bq-bar"><i style="width:${it.progress || 0}%"></i></div>
        <div class="bq-st ${it.status === 'error' ? 'err' : it.status === 'done' ? 'ok' : ''}">${stTxt[it.status] || it.status}${it.status === 'uploading' ? ' ' + Math.floor(it.progress || 0) + '%' : ''}${it.error ? '：' + esc(it.error) : ''}${it.momentId ? ' · 作品 #' + it.momentId : ''}</div>
      </div>
      ${it.status === 'uploading' || it.status === 'publishing' ? `<button class="ghost small" onclick="bqCancel28(${it.id})">取消</button>`
        : it.status === 'error' || it.status === 'cancelled' ? `<button class="ghost small" onclick="bqRetry28(${it.id})">重试</button>`
        : it.status === 'wait' ? `<button class="ghost small" onclick="bqRemove28(${it.id})">移除</button>` : ''}
    </div>`).join('') || '<div class="empty-tip">还没选视频</div>';
    box.querySelectorAll('[data-bq-cap]').forEach(inp => inp.oninput = () => { const it = BQ.items.find(x => x.id === Number(inp.dataset.bqCap)); if (it) it.caption = inp.value; });
    const done = BQ.items.filter(x => x.status === 'done').length;
    const head = $('bqHead'); if (head) head.textContent = BQ.items.length ? `共 ${BQ.items.length} 个 · 已发布 ${done} 个` : '';
    const go = $('bqGo'); if (go) { go.disabled = BQ.running || !BQ.items.some(x => x.status === 'wait' || x.status === 'error'); go.textContent = BQ.running ? '发布中…' : '开始逐个发布'; }
  }
  window.openBatchPub28 = function () {
    openModal(`<h3>批量发布快刷</h3>
      <div class="b-meta">一次选多个视频，每个单独配文案；逐个串行上传发布（不打爆服务器），单个失败可单独重试。</div>
      <div class="row" style="margin:10px 0;"><button class="ghost" onclick="bqPick28()">＋ 选择视频（可多选）</button><span class="b-meta" id="bqHead"></span></div>
      <div id="bqList"></div>
      <div class="row" style="margin-top:12px;"><button class="primary" id="bqGo" onclick="bqRun28()">开始逐个发布</button></div>`);
    bqRender();
  };
  window.bqPick28 = function () {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'video/*'; inp.multiple = true;
    inp.onchange = () => {
      [...inp.files].slice(0, 20 - BQ.items.length).forEach(f => BQ.items.push({ id: ++BQ.seq, file: f, objUrl: URL.createObjectURL(f), caption: f.name.replace(/\.[^.]+$/, ''), status: 'wait', progress: 0, error: '', momentId: 0, xhr: null }));
      bqRender();
    };
    inp.click();
  };
  window.bqRemove28 = function (id) { const i = BQ.items.findIndex(x => x.id === id); if (i >= 0) { URL.revokeObjectURL(BQ.items[i].objUrl); BQ.items.splice(i, 1); } bqRender(); };
  window.bqCancel28 = function (id) { const it = BQ.items.find(x => x.id === id); if (!it) return; it._cancelled = true; if (it.xhr) { try { it.xhr.abort(); } catch {} } if (it.status !== 'done') { it.status = 'cancelled'; bqRender(); } };
  window.bqRetry28 = function (id) { const it = BQ.items.find(x => x.id === id); if (!it) return; it.status = 'wait'; it.error = ''; it.progress = 0; it._cancelled = false; bqRender(); bqRun28(); };
  function bqUpload(it) {
    return new Promise((resolve, reject) => {
      const fd = new FormData(); fd.append('file', it.file);
      const xhr = new XMLHttpRequest(); it.xhr = xhr;
      xhr.open('POST', '/api/upload/video');
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      let stallT = null, timedOut = false;
      const armStall = ms => { clearTimeout(stallT); stallT = setTimeout(() => { timedOut = true; try { xhr.abort(); } catch {} }, ms); };
      armStall(30000);
      xhr.upload.onprogress = e => { if (e.lengthComputable) { armStall(e.loaded >= e.total ? 120000 : 30000); it.progress = e.loaded / e.total * 100; bqRender(); } };
      xhr.onload = () => { clearTimeout(stallT); let d = {}; try { d = JSON.parse(xhr.responseText || '{}'); } catch {} if (xhr.status >= 200 && xhr.status < 300 && d.url) resolve(d); else reject(new Error(d.msg || '上传失败')); };
      xhr.onerror = () => { clearTimeout(stallT); reject(new Error('上传失败，请检查网络')); };
      xhr.onabort = () => { clearTimeout(stallT); const e = new Error(timedOut ? '上传超时，网络停滞，可点重试' : '已取消'); e.timeout = timedOut; reject(e); };
      xhr.send(fd);
    });
  }
  window.bqRun28 = async function () {
    if (BQ.running) return;
    BQ.running = true; bqRender();
    for (const it of BQ.items) {
      if (it.status === 'done' || it.status === 'cancelled') continue;
      if (it.status !== 'wait' && it.status !== 'error') continue;
      it._cancelled = false; it.error = '';
      try {
        it.status = 'uploading'; it.progress = 0; bqRender();
        const up = await bqUpload(it);
        if (it._cancelled) { it.status = 'cancelled'; bqRender(); continue; }
        it.status = 'publishing'; it.progress = 100; bqRender();
        const capEl = document.querySelector('[data-bq-cap="' + it.id + '"]'); if (capEl) it.caption = capEl.value;
        const r = await api('/api/moments', { method: 'POST', body: { content: it.caption.trim() || it.file.name, videos: [up.url], visibility: 'public', channel: 'kuaishuai' } });
        it.momentId = r && (r.id || (r.moment && r.moment.id)) || 0;
        it.status = 'done';
      } catch (e) {
        it.status = it._cancelled || e.message === '已取消' ? 'cancelled' : 'error';
        if (it.status === 'error') it.error = e.message || '失败';
      }
      bqRender();
    }
    BQ.running = false; bqRender();
    const done = BQ.items.filter(x => x.status === 'done').length;
    if (done) toast('🎉 批量发布完成 ' + done + ' 条');
  };
})();

