/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* f27 前端：直播间（WebRTC 星型 + 弹幕 + 礼物 + 房管 + 榜单）、点券经济、
   短视频推荐流（scroll-snap + 行为上报）、AI 智能 20 项（本地/规则型）。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
  .lv27-layer{position:fixed; inset:0; background:#0b0b10; z-index:300; display:flex; flex-direction:column; color:#fff;}
  .lv27-stage{position:relative; flex:1; overflow:hidden; background:#000;}
  .lv27-stage video{position:absolute; inset:0; width:100%; height:100%; object-fit:contain; background:#000;}
  .lv27-top{position:absolute; top:0; left:0; right:0; display:flex; align-items:center; gap:8px; padding:calc(8px + env(safe-area-inset-top)) 10px 8px; background:linear-gradient(rgba(0,0,0,.55),transparent); z-index:5;}
  .lv27-top img{width:38px; height:38px; border-radius:10px;}
  .lv27-viewers{display:flex; margin-left:auto; align-items:center; gap:4px;}
  .lv27-viewers img{width:26px; height:26px; border-radius:50%; border:2px solid rgba(255,255,255,.5);}
  .lv27-online{background:rgba(0,0,0,.45); padding:3px 9px; border-radius:20px; font-size:12px;}
  .lv27-pin{position:absolute; top:64px; left:10px; right:10px; z-index:4; background:rgba(255,180,0,.18); border:1px solid rgba(255,180,0,.5); color:#ffd76a; border-radius:10px; padding:6px 10px; font-size:13px;}
  .lv27-dms{position:absolute; left:10px; bottom:86px; width:min(74vw,420px); z-index:4; display:flex; flex-direction:column; gap:5px; pointer-events:none;}
  .lv27-dm{background:rgba(0,0,0,.42); border-radius:14px; padding:4px 10px; font-size:13px; line-height:1.45; width:fit-content; max-width:100%; pointer-events:auto; cursor:pointer;}
  .lv27-dm b{color:#7dd3fc;} .lv27-dm .mod{color:#fbbf24; font-size:11px; border:1px solid #fbbf24; border-radius:4px; padding:0 3px; margin-right:4px;}
  .lv27-dm.sys{color:#fda4af;} .lv27-dm.gift{color:#fde68a;}
  .lv27-float{position:absolute; z-index:3; font-size:15px; color:#fff; text-shadow:0 1px 4px rgba(0,0,0,.7); white-space:nowrap; animation:lv27float 7s linear forwards; pointer-events:none;}
  @keyframes lv27float{from{transform:translateX(0);} to{transform:translateX(-110vw);}}
  .lv27-bottom{display:flex; gap:8px; padding:10px; background:rgba(10,10,16,.92); align-items:center;}
  .lv27-bottom input{flex:1; background:rgba(255,255,255,.12); border:none; border-radius:20px; padding:10px 14px; color:#fff;}
  .lv27-rbtn{border:none; border-radius:50%; width:42px; height:42px; font-size:19px; background:rgba(255,255,255,.14); color:#fff; cursor:pointer; flex:none;}
  .lv27-rbtn.gift{background:linear-gradient(135deg,#f59e0b,#ef4444);}
  .lv27-banner{position:absolute; top:22%; left:50%; transform:translateX(-50%); z-index:8; background:linear-gradient(90deg,rgba(245,158,11,.0),rgba(245,158,11,.85),rgba(239,68,68,.85),rgba(239,68,68,0)); padding:10px 42px; border-radius:30px; font-size:17px; font-weight:700; white-space:nowrap; animation:lv27banner 3.2s ease forwards;}
  @keyframes lv27banner{0%{opacity:0; transform:translateX(-50%) scale(.7);}12%{opacity:1; transform:translateX(-50%) scale(1.05);}22%{transform:translateX(-50%) scale(1);}80%{opacity:1;}100%{opacity:0;}}
  .lv27-fx{position:fixed; inset:0; z-index:400; display:flex; flex-direction:column; align-items:center; justify-content:center; pointer-events:none; background:radial-gradient(ellipse at center, rgba(245,158,11,.25), transparent 65%);}
  .lv27-fx .ic{font-size:120px; animation:lv27fxic 2.6s ease forwards;}
  .lv27-fx .tx{font-size:22px; font-weight:800; color:#fde68a; text-shadow:0 2px 12px rgba(0,0,0,.6); animation:lv27fxic 2.6s ease forwards;}
  @keyframes lv27fxic{0%{opacity:0; transform:scale(.3);}15%{opacity:1; transform:scale(1.15);}25%{transform:scale(1);}80%{opacity:1;}100%{opacity:0; transform:scale(1.05) translateY(-16px);}}
  .lv27-heart{position:absolute; font-size:44px; z-index:6; pointer-events:none; animation:lv27heart .9s ease-out forwards;}
  @keyframes lv27heart{0%{opacity:0; transform:scale(.4);}25%{opacity:1; transform:scale(1.25) rotate(-8deg);}100%{opacity:0; transform:scale(1) translateY(-70px);}}
  .lv27-sheet{position:absolute; left:0; right:0; bottom:0; z-index:9; background:#17171f; border-radius:18px 18px 0 0; padding:12px; max-height:62%; display:flex; flex-direction:column; animation:lv27up .25s ease;}
  @keyframes lv27up{from{transform:translateY(40px); opacity:.4;} to{transform:none; opacity:1;}}
  .lv27-ggrid{display:grid; grid-template-columns:repeat(4,1fr); gap:8px; overflow-y:auto; padding:4px 0;}
  .lv27-gift{border:1px solid rgba(255,255,255,.12); border-radius:12px; padding:8px 4px; text-align:center; cursor:pointer; font-size:12px;}
  .lv27-gift.sel{border-color:#f59e0b; background:rgba(245,158,11,.15);}
  .lv27-gift .ic{font-size:26px;} .lv27-gift .pr{color:#fbbf24;}
  .lv27-cats{display:flex; gap:6px; overflow-x:auto; padding-bottom:8px;}
  .lv27-cats button{flex:none; border:1px solid rgba(255,255,255,.2); background:none; color:#fff; border-radius:16px; padding:5px 12px; cursor:pointer;}
  .lv27-cats button.on{background:#f59e0b; border-color:#f59e0b; color:#111;}
  .lv27-rankrow{display:flex; align-items:center; gap:10px; padding:9px 6px; border-bottom:1px solid rgba(255,255,255,.08);}
  .lv27-seat{width:30px; height:30px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:800; flex:none;}
  .seat1{background:linear-gradient(135deg,#fbbf24,#f59e0b); color:#451a03;} .seat2{background:linear-gradient(135deg,#e5e7eb,#9ca3af); color:#1f2937;} .seat3{background:linear-gradient(135deg,#fdba74,#b45309); color:#fff;}
  .vf27-layer{position:fixed; inset:0; background:#000; z-index:290;}
  .vf27-scroll{height:100%; overflow-y:auto; scroll-snap-type:y mandatory; scrollbar-width:none;}
  .vf27-scroll::-webkit-scrollbar{display:none;}
  .vf27-item{position:relative; height:100%; scroll-snap-align:start; scroll-snap-stop:always;}
  .vf27-item video{width:100%; height:100%; object-fit:contain; background:#000;}
  .vf27-rail{position:absolute; right:10px; bottom:110px; display:flex; flex-direction:column; gap:16px; align-items:center; z-index:5;}
  .vf27-rail button{background:none; border:none; color:#fff; font-size:26px; cursor:pointer; text-shadow:0 1px 6px rgba(0,0,0,.8); display:flex; flex-direction:column; align-items:center; gap:2px;}
  .vf27-rail button span{font-size:12px;}
  .vf27-rail button.liked{color:#fb7185;}
  .vf27-meta{position:absolute; left:12px; bottom:86px; right:76px; color:#fff; z-index:5; text-shadow:0 1px 6px rgba(0,0,0,.8);}
  .vf27-close{position:absolute; top:calc(10px + env(safe-area-inset-top)); left:12px; z-index:9; background:rgba(0,0,0,.45); color:#fff; border:none; border-radius:50%; width:38px; height:38px; font-size:18px; cursor:pointer;}
  .vf27-heart{position:absolute; font-size:74px; z-index:8; pointer-events:none; animation:lv27heart 1s ease-out forwards;}
  .ai27-chips{display:flex; gap:6px; flex-wrap:wrap; padding:4px 10px 0;}
  .ai27-chip{border:1px solid var(--border); background:var(--panel2); color:var(--text); border-radius:14px; padding:4px 10px; font-size:12.5px; cursor:pointer;}
  .ai27-warn{margin:4px 52px 2px 62px; background:#fef3c7; color:#92400e; border:1px solid #f59e0b; border-radius:10px; padding:6px 10px; font-size:12.5px; line-height:1.5;}
  .ai27-sub{margin:2px 52px 2px 62px; font-size:12.5px; color:var(--muted);}
  .ai27-tool{margin:4px 52px 2px 62px;}
  .gs27-drop{position:absolute; z-index:120; background:var(--panel); border:1px solid var(--border); border-radius:12px; box-shadow:var(--sh-2); overflow:hidden; min-width:220px;}
  .gs27-drop div{padding:9px 12px; cursor:pointer; font-size:14px;} .gs27-drop div:hover{background:var(--panel2);}
  .at27-pop{position:fixed; z-index:320; background:var(--panel); border:1px solid var(--border); border-radius:12px; box-shadow:var(--sh-2); max-height:240px; overflow-y:auto; min-width:180px;}
  .at27-pop div{padding:8px 12px; cursor:pointer; display:flex; gap:8px; align-items:center; font-size:14px;} .at27-pop div:hover{background:var(--panel2);}
  .at27-pop img{width:24px; height:24px; border-radius:50%;}
  /* ===== 本轮整改：布局/退出/特效/福袋/权限说明 ===== */
  .lv27-bottom{flex-wrap:nowrap; overflow:hidden;}
  .lv27-bottom input{min-width:0;}
  .lv27-rbtn{width:44px; height:44px; font-size:20px;}
  .lv27-x{margin-left:auto; background:rgba(0,0,0,.5); border:1px solid rgba(255,255,255,.35);}
  .lv27-followbtn{background:#fe2c55; color:#fff; border:none; border-radius:999px; padding:7px 14px; font-size:13px; font-weight:600; cursor:pointer; min-height:36px; flex:none;}
  .lv27-followbtn.on{background:rgba(255,255,255,.18);}
  .lv27-hostbox{display:flex; align-items:center; gap:8px; background:rgba(0,0,0,.38); border-radius:999px; padding:4px 10px 4px 4px; max-width:52vw;}
  .lv27-hostbox img{width:34px; height:34px; border-radius:50%;}
  .lv27-hostbox .nm{font-weight:700; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:26vw;}
  .lv27-hostbox .tt{font-size:11px; opacity:.85; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:26vw;}
  .lv27-side{position:absolute; right:10px; top:34%; z-index:5; display:flex; flex-direction:column; gap:10px;}
  .lv27-side button{width:46px; height:46px; border-radius:50%; border:none; background:rgba(0,0,0,.45); color:#fff; font-size:19px; cursor:pointer;}
  .lv27-side button span{display:block; font-size:9.5px; margin-top:1px;}
  .lv27-fxcanvas{position:absolute; inset:0; z-index:6; pointer-events:none;}
  .lv27-scene{position:absolute; inset:0; z-index:7; display:flex; flex-direction:column; align-items:center; justify-content:center; pointer-events:none;}
  .lv27-scene svg{width:min(72vw,340px); height:auto; filter:drop-shadow(0 10px 30px rgba(0,0,0,.45));}
  .lv27-scene .tx{margin-top:10px; font-size:19px; font-weight:800; color:#fff; text-shadow:0 2px 14px rgba(0,0,0,.65); text-align:center; padding:0 20px;}
  .lv27-scene.rocket svg{animation:lvrocket 3s ease-in forwards;}
  @keyframes lvrocket{0%{transform:translateY(46vh) scale(.7); opacity:0;}12%{opacity:1;}70%{transform:translateY(-6vh) scale(1);}100%{transform:translateY(-16vh) scale(1.04); opacity:0;}}
  .lv27-scene.castle svg,.lv27-scene.crown svg{animation:lvRise 3.2s ease forwards;}
  @keyframes lvRise{0%{transform:translateY(30px) scale(.8); opacity:0;}18%{opacity:1; transform:translateY(0) scale(1.03);}28%{transform:scale(1);}82%{opacity:1;}100%{opacity:0; transform:translateY(-8px);}}
  .lv27-scene.racer svg{animation:lvDrive 2.8s cubic-bezier(.3,.7,.4,1) forwards;}
  @keyframes lvDrive{0%{transform:translateX(-80vw) scale(.85);}55%{transform:translateX(0) scale(1);}75%{transform:translateX(2vw);}100%{transform:translateX(85vw); opacity:.9;}}
  .lv27-scene.gems svg,.lv27-scene.hearts svg,.lv27-scene.petals svg,.lv27-scene.paws svg,.lv27-scene.sweets svg{animation:lvPop 2.6s ease forwards;}
  @keyframes lvPop{0%{transform:scale(.4); opacity:0;}20%{opacity:1; transform:scale(1.12);}35%{transform:scale(1);}80%{opacity:1;}100%{opacity:0; transform:scale(1.02) translateY(-10px);}}
  .lv27-fall{position:absolute; top:-40px; z-index:6; pointer-events:none; animation-name:lvfall; animation-timing-function:linear; animation-fill-mode:forwards;}
  @keyframes lvfall{to{transform:translateY(108vh) rotate(320deg); opacity:.85;}}
  .lv27-combo{position:absolute; top:19%; left:50%; transform:translateX(-50%); z-index:8; font-size:30px; font-weight:900; color:#ffd76a; text-shadow:0 2px 16px rgba(0,0,0,.7),0 0 34px rgba(245,158,11,.65); animation:lvcombo 1.6s ease forwards; pointer-events:none; white-space:nowrap;}
  @keyframes lvcombo{0%{opacity:0; transform:translateX(-50%) scale(.5);}25%{opacity:1; transform:translateX(-50%) scale(1.18);}45%{transform:translateX(-50%) scale(1);}80%{opacity:1;}100%{opacity:0;}}
  .lv27-bagcard{position:absolute; right:10px; top:24%; z-index:6; width:86px; text-align:center; cursor:pointer; animation:lvbagdrop .6s cubic-bezier(.3,1.4,.5,1);}
  @keyframes lvbagdrop{from{transform:translateY(-46vh);} to{transform:none;}}
  .lv27-bagcard .bag{font-size:52px; line-height:1; filter:drop-shadow(0 6px 14px rgba(0,0,0,.5));}
  .lv27-bagcard .cd{margin-top:3px; background:rgba(0,0,0,.55); color:#ffd76a; border-radius:999px; font-size:12px; padding:2.5px 0; font-weight:700;}
  .lv27-bagcard .rm{font-size:11px; color:#fff; text-shadow:0 1px 3px rgba(0,0,0,.8); margin-top:2px;}
  .lv27-bagcard.done{filter:grayscale(.7); opacity:.65;}
  .lv27-sheet.glass{background:rgba(23,23,31,.94); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px);}
  .lv27-recharge{display:flex; gap:7px; flex-wrap:wrap; align-items:center; background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.12); border-radius:12px; padding:9px 10px; margin-bottom:9px;}
  .lv27-recharge .chip{background:rgba(255,255,255,.12); border:1px solid rgba(255,255,255,.2); color:#fff; border-radius:999px; padding:7px 13px; font-size:13px; cursor:pointer; min-height:36px;}
  .lv27-recharge .chip:active{background:#f59e0b; color:#111;}
  .lv27-recharge input{width:86px; background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.2); border-radius:9px; color:#fff; padding:7px 9px;}
  .lv27-perm{position:absolute; inset:0; z-index:40; display:flex; align-items:center; justify-content:center; padding:22px; background:rgba(5,5,10,.55);}
  .lv27-perm-card{background:rgba(255,255,255,.96); color:#111; border-radius:22px; padding:24px 20px; max-width:340px; width:100%; text-align:center; box-shadow:0 18px 50px rgba(0,0,0,.4);}
  .lv27-perm-card .ic{font-size:44px;}
  .lv27-perm-card h3{margin:10px 0 6px; font-size:18px;}
  .lv27-perm-card p{font-size:13.5px; color:#555; line-height:1.65; margin:0 0 8px;}
  .lv27-perm-card button{display:block; width:100%; margin-top:10px; padding:13px; border-radius:12px; border:none; font-size:15.5px; cursor:pointer; min-height:48px;}
  .lv27-perm-card .go{background:#fe2c55; color:#fff; font-weight:700;}
  .lv27-perm-card .no{background:#f0f0f3; color:#333;}
  .lv27-dm.host b{color:#fb7185;} .lv27-dm.mod2 b{color:#7dd3fc;} .lv27-dm.gold{color:#fde68a;} .lv27-dm.gold b{color:#fbbf24;}
  .lv27-dm.fan b{color:#c4b5fd;} .lv27-dm.bagc{background:rgba(190,18,60,.55); color:#fff;} .lv27-dm.bagc b{color:#fecdd3;}
  .lv27-exitrow{display:flex; flex-direction:column; gap:9px;}
  .lv27-exitrow button{padding:14px; border-radius:13px; border:none; font-size:16px; cursor:pointer; min-height:50px;}
  .lv27-exitrow .end{background:#fe2c55; color:#fff; font-weight:700;}
  .lv27-exitrow .away{background:rgba(255,255,255,.12); color:#fff;}
  .lv27-exitrow .cancel{background:transparent; color:rgba(255,255,255,.75);}
  .lv27-bagform label{display:block; font-size:13px; opacity:.85; margin:10px 0 5px;}
  .lv27-bagform input,.lv27-bagform select{width:100%; background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.22); border-radius:10px; color:#fff; padding:11px; font-size:15px;}
  .lv27-bagform select option{color:#111;}
  .lv27-claim-item{display:flex; justify-content:space-between; padding:7px 2px; border-bottom:1px solid rgba(127,127,127,.14); font-size:14px;}
  `;
  document.head.appendChild(style);

  const Y = c => '¥' + (c / 100).toFixed(2);
  let myPoints = null;
  async function refreshPoints27() {
    try { myPoints = await api('/api/f27/points/me'); } catch {}
    return myPoints;
  }
  window.refreshPoints27 = refreshPoints27;

  /* ================= 点券中心 ================= */
  window.openPoints27 = async () => {
    const p = await refreshPoints27();
    if (!p) return toast('点券信息加载失败');
    openModal(`<h3>🎫 直播点券 · 我的收益</h3>
      <div class="board-item"><div>🎫 点券余额：<b style="font-size:19px;">${p.points}</b> <span class="b-meta">（钱包 ${Y(p.wallet_cents)} · 兑换比 ¥1 = ${p.points_rate} 点券）</span></div>
      <div style="margin-top:6px;">💰 主播收益：<b>${Y(p.earnings_cents)}</b> <span class="b-meta">累计 ${Y(p.earnings_total_cents)} · 抽成 ${(p.cut_bp / 100).toFixed(0)}% · 提现手续费 ${(p.withdraw_bp / 100).toFixed(0)}%</span></div></div>
      <div class="field"><label>兑换点券（整元，扣钱包余额）</label><input id="ptAmt" type="number" min="1" placeholder="输入金额（元）"></div>
      <div class="row"><button class="primary" id="ptEx">兑换</button><button class="ghost" id="ptWd">💸 收益提现到钱包</button></div>
      <p style="color:var(--muted); font-size:12.5px; line-height:1.7;">点券用于直播间送礼；主播收到礼物按比例分成进收益，提现时扣手续费后回到钱包。</p>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('ptEx').onclick = async () => {
      const amt = Math.round(Number($('ptAmt').value) * 100);
      if (!amt) return toast('请输入金额');
      // (38·AC1) 兑换点券须验密
      if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
      payPasswordModal(async (pw, err) => {
        try {
          const r = await api('/api/f27/points/exchange', { method: 'POST', body: { amount_cents: amt, pay_password: pw } });
          toast(`🎫 兑换成功 +${r.gained} 点券`); openPoints27();
        } catch (e) { err(uiErrText38(e)); }
      }, { title: '兑换点券', sub: `¥${(amt / 100).toFixed(2)}`, amount_cents: amt });
    };
    $('ptWd').onclick = async () => {
      const amtY = await uiPrompt('提现金额（元，最低 ¥10，手续费 ' + (p.withdraw_bp / 100).toFixed(0) + '%）');
      if (!amtY) return;
      const pw = await pinPadAsk({ title: '收益提现确认' }); if (pw === null) return;
      const r = await api('/api/f27/withdraw', { method: 'POST', body: { amount_cents: Math.round(Number(amtY) * 100), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast(`💸 提现成功，实到 ${Y(r.net_cents)}（手续费 ${Y(r.fee_cents)}）`); openPoints27(); }
    };
  };

  /* ================= 直播间 ================= */
  const LV = { room: null, isHost: false, hostId: 0, pcs: new Map(), stream: null, lastMsg: 0, lastGift: 0, giftSel: null, giftCat: '', viewers: [], pollIv: null, dmSeen: new Set(), giftSeen: new Set(), perms: null, closed: false, facing: 'user', likeStreak: 0, sendingDm: false, fxCatalog: null, bags: new Map(), bagIv: null, comboSeen: new Map() };

  window.openLiveList27 = async () => {
    const rooms = await api('/api/f27/rooms/live').catch(() => []);
    await refreshPoints27();
    openModal(`<h3>🎬 直播（点券礼物版）</h3>
      <div class="row" style="margin-bottom:8px;"><button class="ghost small" onclick="openPoints27()">🎫 点券 ${myPoints ? myPoints.points : ''} · 收益 ${myPoints ? Y(myPoints.earnings_cents) : ''}</button>
      <button class="ghost small" onclick="openLiveRank27()">🏆 礼物榜</button>
      <button class="ghost small" onclick="openMyMods27()">🛡 我的房管</button>
      <button class="ghost small" onclick="if(window.openLiveF11)openLiveF11();else toast('文字直播加载中')">💬 文字直播间</button></div>
      ${(rooms || []).map(r => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;"><span><b>${esc(r.title)}</b><div class="b-meta">主播 ${esc(r.host_name || '')} · 在线 ${r.online} · 礼物 ${Y(r.gift_cents)}</div></span><button class="primary small" onclick="enterLive27(${r.id})">进房</button></div>`).join('') || '<div class="empty-tip">暂无直播，去开一个</div>'}
      <div class="field"><label>开播标题</label><input id="lvTitle27" placeholder="如：今晚一起唠唠嗑"></div>
      <div class="row"><button class="primary" id="lvGo27">🎬 开播（摄像头）</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('lvGo27').onclick = async () => {
      // 开播是独立明确入口 + 确认步骤：任何横幅/推荐位都不许直达开播（快刷直播横幅只进广场）
      if (!await uiConfirm('确认开播吗？点确认后会先看到摄像头用途说明，再由你决定是否开启摄像头。')) return;
      const r = await api('/api/f27/rooms/start', { method: 'POST', body: { title: $('lvTitle27').value } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) enterLive27(r.room.id);
    };
  };

  window.openLiveRank27 = async (roomId) => {
    const [day, week, room] = await Promise.all([
      api('/api/f27/rank/day').catch(() => []), api('/api/f27/rank/week').catch(() => []),
      roomId ? api('/api/f27/rooms/' + roomId + '/rank').catch(() => []) : Promise.resolve(null),
    ]);
    const rows = (list, t) => `<h4>${t}</h4>` + ((list || []).map((r, i) => `<div class="lv27-rankrow"><span class="lv27-seat ${i === 0 ? 'seat1' : i === 1 ? 'seat2' : i === 2 ? 'seat3' : ''}" style="${i > 2 ? 'background:var(--panel2);' : ''}">${i + 1}</span><img class="avatar" src="${avatarUrl(r.avatar, r.username)}" style="width:32px;height:32px;"><b>${esc(r.username)}</b><span style="margin-left:auto;">${Y(r.total_cents)}</span></div>`).join('') || '<div class="empty-tip">暂无送礼记录</div>');
    openModal(`<h3>🏆 礼物贡献榜</h3><div style="max-height:60vh; overflow-y:auto;">${room ? rows(room, '本场榜') : ''}${rows(day, '今日榜')}${rows(week, '本周榜')}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  window.openMyMods27 = async () => {
    const mods = await api('/api/f27/mods').catch(() => []);
    const P = { kick: '踢人', mute: '禁言', black: '拉黑', del: '删弹幕', pin: '置顶' };
    openModal(`<h3>🛡 我的房管（按频道任命，跨场次有效）</h3>
      ${(mods || []).map(m => `<div class="board-item" style="display:flex; justify-content:space-between; align-items:center;"><span><b>${esc(m.username)}</b><div class="b-meta">${Object.keys(P).filter(k => m.perms[k]).map(k => P[k]).join(' · ') || '无权限'}</div></span><span><button class="ghost small" onclick="appointMod27(${m.user_id})">改权</button> <button class="ghost small" onclick="revokeMod27(${m.user_id})">撤销</button></span></div>`).join('') || '<div class="empty-tip">还没有房管</div>'}
      <div class="row"><button class="primary" id="modAdd27">从好友中点选任命新房管</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('modAdd27').onclick = async () => { const v = await uiPickFriend('任命哪位好友为房管？'); if (v) appointMod27(v); };
  };
  window.appointMod27 = (uid) => {
    const P = { kick: '踢人', mute: '禁言', black: '拉黑', del: '删弹幕', pin: '置顶弹幕' };
    openModal(`<h3>🛡 设置房管权限（用户 ${uid}）</h3>
      ${Object.keys(P).map(k => `<label style="display:block; padding:7px 0;"><input type="checkbox" id="mp_${k}" class="ios-sw" checked> ${P[k]}</label>`).join('')}
      <div class="row"><button class="primary" id="mpGo">保存</button></div>
      <div class="m-row"><button class="ghost" onclick="openMyMods27()">返回</button></div>`);
    $('mpGo').onclick = async () => {
      const perms = {}; Object.keys(P).forEach(k => perms[k] = $('mp_' + k).checked ? 1 : 0);
      const r = await api('/api/f27/mods', { method: 'POST', body: { user_id: uid, perms } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('🛡 房管已任命'); openMyMods27(); }
    };
  };
  window.revokeMod27 = async (uid) => {
    if (!await uiConfirm('撤销这位房管的权限？', { danger: true, okText: '撤销' })) return;
    await api('/api/f27/mods/' + uid, { method: 'DELETE' }).catch(e => toast(uiErrText38(e)));
    toast('已撤销房管'); openMyMods27();
  };

  function lv27El(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function addDm27(m, floatIt) {
    const box = $('lv27Dms'); if (!box) return null;
    if (m.id && LV.dmSeen.has(m.id)) return null;
    if (m.id) LV.dmSeen.add(m.id);
    const cls = m.sys ? 'sys' : m.is_host ? 'host' : m.is_mod ? 'mod2' : m.is_fan ? 'fan' : '';
    const div = lv27El(`<div class="lv27-dm ${cls}">${m.is_host ? '<span class="mod" style="color:#fb7185;border-color:#fb7185;">主播</span>' : m.is_mod ? '<span class="mod">房管</span>' : ''}<b>${esc(m.username || '')}</b>：${esc(m.content || '')}</div>`);
    div.onclick = () => dmAction27(m);
    box.appendChild(div);
    while (box.children.length > 7) box.removeChild(box.firstChild);
    if (floatIt) {
      const stage = $('lv27Stage');
      if (stage) {
        const f = lv27El(`<div class="lv27-float">${esc(m.content || '')}</div>`);
        f.style.top = (15 + Math.random() * 55) + '%'; f.style.left = '100%';
        stage.appendChild(f); setTimeout(() => f.remove(), 7200);
      }
    }
    return div;
  }
  function sysDm27(text) { addDm27({ username: '系统', content: text, sys: true }, false); }
  /* 礼物特效：按家族（fx）×档位（effect）分发到原创 SVG 场景 / Canvas 粒子 / 飘屏，
     不再是清一色爱心 emoji。音效位：大礼物触发时调用全站音效钩子（有则响，无则静默）。 */
  function giftFx27(g) {
    const fam = g.fx || 'hearts';
    const tx = `${g.from_name} 送出 ${g.gift_name} ×${g.count}`;
    if (g.effect >= 3) {
      if (fam === 'fireworks') { lvParticles27('fireworks'); lvScene27('hearts', tx); }
      else if (fam === 'gems') { lvParticles27('rain', 70); lvScene27('gems', tx); }
      else if (fam === 'castle' || fam === 'crown' || fam === 'rocket' || fam === 'racer') { lvScene27(fam, tx); lvParticles27('burst', 46); }
      else if (fam === 'petals') { lvFall27('🌸', 16, 3000); lvScene27('hearts', tx); }
      else { lvScene27('hearts', tx); lvParticles27('stars', 60); }
      try { if (window.playFxF7) playFxF7({ icon: g.icon, name: g.gift_name }); } catch {}
    } else if (g.effect === 2) {
      bannerFx27(`${g.icon || '🎁'} ${tx}${g.combo >= 5 ? ' · 连击 ×' + g.combo : ''}`);
      if (fam === 'gems') lvParticles27('rain', 26);
      else if (fam === 'petals') lvFall27('🌸', 8, 2400);
      else if (fam === 'paws') lvFall27('🐾', 7, 2200);
      else if (fam === 'sweets') lvParticles27('confetti', 34);
      else lvParticles27('burst', 22);
    } else if (g.effect === 1) {
      const stage = $('lv27Stage'); if (stage) {
        const h = lv27El(`<div class="lv27-heart" style="right:${10 + Math.random() * 60}px; bottom:120px;">${esc(g.icon || '🎁')}</div>`);
        stage.appendChild(h); setTimeout(() => h.remove(), 950);
      }
    }
    if (g.combo) lvComboFx27(g.combo, g);
    const dmEl = addDm27({ username: g.from_name, content: `送出 ${g.gift_name} ×${g.count}${g.combo >= 5 ? '（连击 ×' + g.combo + '）' : ''}`, sys: false }, false);
    if (dmEl) dmEl.classList.add('gold');
  }
  function dmAction27(m) {
    if (!LV.room || !m.user_id) return;
    const p = LV.perms; if (!p) return;
    if (m.user_id === me.id || m.user_id === LV.hostId) return;
    const acts = [];
    if (p.kick) acts.push(['🚪 踢出', 'kick']); if (p.mute) acts.push(['🔇 禁言10分钟', 'mute']);
    if (p.black) acts.push(['🚫 拉黑', 'black']); if (p.del && m.id) acts.push(['🗑 删这条弹幕', 'del']);
    if (p.pin && m.id) acts.push(['📌 置顶这条', 'pin']);
    if (!acts.length) return;
    openModal(`<h3>对「${esc(m.username)}」的操作</h3>
      ${acts.map(a => `<div class="row"><button class="ghost" style="flex:1;" data-xcarg1="${esc(a[1])}" onclick="doModAction27(this.dataset.xcarg1, ${m.user_id}, ${m.id || 0})">${a[0]}</button></div>`).join('')}
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
  }
  window.doModAction27 = async (action, target, msgId) => {
    const r = await api('/api/f27/rooms/' + LV.room.id + '/mod-action', { method: 'POST', body: { action, target_id: target, msg_id: msgId, minutes: 10 } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已执行'); closeModal(); }
  };

  /* ---- WebRTC 星型：主播发布、观众订阅 ---- */
  const RTC_CFG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  function pcFor27(peerId) {
    if (LV.pcs.has(peerId)) return LV.pcs.get(peerId);
    const pc = new RTCPeerConnection(RTC_CFG);
    LV.pcs.set(peerId, pc);
    pc.onicecandidate = e => { if (e.candidate && typeof socket !== 'undefined' && socket) socket.emit('live:rtc', { roomId: LV.room.id, to: peerId, kind: 'ice', payload: e.candidate }); };
    pc.ontrack = e => { const v = $('lv27Remote'); if (v && e.streams[0]) v.srcObject = e.streams[0]; };
    if (LV.isHost && LV.stream) LV.stream.getTracks().forEach(t => pc.addTrack(t, LV.stream));
    return pc;
  }
  async function onRtc27(d) {
    if (!LV.room || d.roomId !== LV.room.id || LV.closed) return;
    try {
      if (d.kind === 'subscribe' && LV.isHost) {
        const pc = pcFor27(d.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('live:rtc', { roomId: LV.room.id, to: d.from, kind: 'offer', payload: pc.localDescription });
      } else if (d.kind === 'offer' && !LV.isHost) {
        const pc = pcFor27(d.from);
        await pc.setRemoteDescription(new RTCSessionDescription(d.payload));
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        socket.emit('live:rtc', { roomId: LV.room.id, to: d.from, kind: 'answer', payload: pc.localDescription });
      } else if (d.kind === 'answer') {
        const pc = LV.pcs.get(d.from); if (pc) await pc.setRemoteDescription(new RTCSessionDescription(d.payload));
      } else if (d.kind === 'ice') {
        const pc = LV.pcs.get(d.from); if (pc && d.payload) await pc.addIceCandidate(new RTCIceCandidate(d.payload)).catch(() => {});
      }
    } catch {}
  }

  window.enterLive27 = async (roomId) => {
    closeModal();
    const detail = await api('/api/f27/rooms/' + roomId).catch(e => { toast(uiErrText38(e)); return null; });
    if (!detail) return;
    if (detail.banned) return toast('你已被本房间拉黑');
    LV.room = detail.room; LV.isHost = detail.is_host; LV.hostId = detail.room.host_id;
    LV.perms = detail.my_perms; LV.lastMsg = 0; LV.lastGift = 0; LV.dmSeen = new Set(); LV.giftSeen = new Set(); LV.closed = false; LV.pcs = new Map();
    const layer = lv27El(`<div class="lv27-layer" id="lv27Layer">
      <div class="lv27-stage" id="lv27Stage">
        <video id="lv27Remote" autoplay playsinline ${LV.isHost ? 'muted' : ''}></video>
        <canvas class="lv27-fxcanvas" id="lv27FxCanvas"></canvas>
        <div id="lv27FxLayer"></div>
        <div class="lv27-top">
          <div class="lv27-hostbox">
            <img src="${avatarUrl(detail.room.host_avatar, detail.room.host_name)}">
            <div style="min-width:0;"><div class="nm">${esc(detail.room.host_name || '')}</div><div class="tt">${esc(detail.room.title)}</div></div>
            ${LV.isHost ? '' : `<button class="lv27-followbtn" id="lv27Follow">＋关注</button>`}
          </div>
          <span class="lv27-online" id="lv27Online" title="实时在线人数">👁 ${detail.online}</span>
          <button class="lv27-rbtn lv27-x" id="lv27ExitTop" title="退出直播间" aria-label="退出直播间">✕</button>
        </div>
        ${detail.pinned ? `<div class="lv27-pin" id="lv27Pin">📌 ${esc(detail.pinned)}</div>` : '<div id="lv27Pin"></div>'}
        ${LV.isHost ? `<div class="lv27-side">
          <button id="lv27Flip" title="切换摄像头">🔄<span>翻转</span></button>
          <button id="lv27BagBtn2" title="发福袋">🧧<span>福袋</span></button>
        </div>` : ''}
        <div id="lv27Bags"></div>
        <div class="lv27-dms" id="lv27Dms"></div>
      </div>
      <div class="lv27-bottom">
        <input id="lv27Input" placeholder="说点什么…" maxlength="200">
        <button class="lv27-rbtn" id="lv27Rank" title="榜单">🏆</button>
        ${LV.isHost ? '<button class="lv27-rbtn" id="lv27BagBtn" title="发福袋">🧧</button>' : ''}
        <button class="lv27-rbtn gift" id="lv27GiftBtn" title="送礼物">🎁</button>
        ${LV.perms ? '<button class="lv27-rbtn" id="lv27ModBtn" title="房管/日志">🛡</button>' : ''}
      </div>
    </div>`);
    document.body.appendChild(layer);
    document.body.classList.add('live-open');
    sizeFxCanvas27();
    sysDm27(LV.isHost ? '你开播了，观众进房后会自动拉流' : '欢迎来到直播间，文明发言哦');
    loadFxCatalog27();
    loadRoomBags27(roomId);
    // 媒体：主播先过我们自己的玻璃说明页，再调系统摄像头（系统弹窗样式是浏览器决定的）
    if (LV.isHost) startHostCamera27(false);
    // socket
    const joinSock = () => {
      if (typeof socket === 'undefined' || !socket) return setTimeout(joinSock, 600);
      socket.emit('live:join', { roomId });
      if (!LV.isHost) socket.emit('live:rtc', { roomId, to: LV.hostId, kind: 'subscribe' });
    };
    joinSock();
    // 兜底轮询（弹幕/礼物 REST + 福袋状态 + 在线人数校准）
    let pullN = 0;
    const pull = async () => {
      if (LV.closed) return;
      const [msgs, gfs] = await Promise.all([
        api('/api/f27/rooms/' + roomId + '/msgs?after=' + LV.lastMsg).catch(() => []),
        api('/api/f27/rooms/' + roomId + '/gifts?after=' + LV.lastGift).catch(() => []),
      ]);
      (msgs || []).forEach(m => { LV.lastMsg = Math.max(LV.lastMsg, m.id); addDm27(m, false); });
      (gfs || []).forEach(g => { LV.lastGift = Math.max(LV.lastGift, g.id); if (!LV.giftSeen.has(g.id)) { LV.giftSeen.add(g.id); if (Date.now() - g.created_at < 15000) giftFx27(g); } });
      if (++pullN % 4 === 0) loadRoomBags27(roomId);
      if (pullN % 8 === 0) {
        const s = await api('/api/f27/rooms/' + roomId + '/summary').catch(() => null);
        const el = $('lv27Online'); if (s && el) el.textContent = '👁 ' + s.online_now;
      }
    };
    pull(); LV.pollIv = setInterval(pull, 4000);
    // 弹幕发送：走 REST（服务端校验+落库+广播一条龙）。
    // 旧版走 socket 直发：未完成 join / 重连后 socket.liveRoom 对不上 / 5 秒内重复内容，
    // 服务端都是静默 return，前端又先清空了输入框——消息就这么「发不出去」还没提示。
    const sendDm = async () => {
      const inp = $('lv27Input'); const v = inp.value.trim(); if (!v || LV.sendingDm) return;
      LV.sendingDm = true;
      const r = await api('/api/f27/rooms/' + roomId + '/danmaku', { method: 'POST', body: { content: v } }).catch(e => { toast(uiErrText38(e)); return null; });
      LV.sendingDm = false;
      if (r && r.msg) { inp.value = ''; LV.lastMsg = Math.max(LV.lastMsg, r.msg.id); addDm27(r.msg, true); }
      // 失败时输入框内容原样保留，可改完重发
    };
    $('lv27Input').addEventListener('keydown', e => { if (e.key === 'Enter') sendDm(); });
    $('lv27GiftBtn').onclick = () => openGiftPanel27();
    $('lv27Rank').onclick = () => openLiveRank27(roomId);
    if ($('lv27BagBtn')) $('lv27BagBtn').onclick = () => openBagSheet27();
    if ($('lv27BagBtn2')) $('lv27BagBtn2').onclick = () => openBagSheet27();
    if ($('lv27Flip')) $('lv27Flip').onclick = () => flipCamera27();
    if ($('lv27Follow')) $('lv27Follow').onclick = async (e) => {
      const r = await api('/api/follows/' + LV.hostId, { method: 'POST', body: {} }).catch(() => null);
      if (r) { e.target.textContent = r.following ? '已关注' : '＋关注'; e.target.classList.toggle('on', !!r.following); toast(r.following ? '已关注主播' : '已取消关注'); }
    };
    if ($('lv27ModBtn')) $('lv27ModBtn').onclick = async () => {
      const logs = LV.isHost ? await api('/api/f27/rooms/' + roomId + '/mod-logs').catch(() => []) : [];
      openModal(`<h3>🛡 房间管理</h3>
        <div class="row"><button class="ghost" onclick="openMyMods27()">房管名单/任命</button></div>
        ${LV.isHost ? `<h4>房管操作日志</h4><div style="max-height:40vh; overflow-y:auto;">${(logs || []).map(l => `<div class="board-item">${esc(l.actor_name)} · ${esc(l.action)} · 对 ${esc(l.target_name || '-')} <span class="b-meta">${fmtTime(l.created_at)}</span></div>`).join('') || '<div class="empty-tip">暂无记录</div>'}</div>` : ''}
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    };
    $('lv27ExitTop').onclick = () => exitLive27();
    // 点画面出爱心（连点升级：心雨/绽放/光环/星星心）——只进特效层，不碰 video
    let lvTapT = 0;
    $('lv27Stage').addEventListener('pointerup', e => {
      if (e.target.closest('.lv27-top,.lv27-side,.lv27-bagcard,.lv27-sheet,.lv27-pin,button')) return;
      const nowT = Date.now();
      LV.likeStreak = (nowT - lvTapT < 450) ? (LV.likeStreak || 0) + 1 : 1;
      lvTapT = nowT;
      liveLikeFx27(e.clientX, e.clientY, LV.likeStreak);
    });
  };

  /* 退出/结束：先确认再拆（旧版先拆台再弹确认，取消等于重进房重连，已修） */
  function teardownLive27(stopMedia) {
    LV.closed = true;
    clearInterval(LV.pollIv);
    clearInterval(LV.bagIv);
    try { if (typeof socket !== 'undefined' && socket && LV.room) socket.emit('live:leave', { roomId: LV.room.id }); } catch {}
    LV.pcs.forEach(pc => { try { pc.close(); } catch {} });
    LV.pcs = new Map();
    if (stopMedia !== false && LV.stream) { LV.stream.getTracks().forEach(t => t.stop()); LV.stream = null; }
    const layer = $('lv27Layer'); if (layer) layer.remove();
    document.body.classList.remove('live-open');
  }
  window.exitLive27 = async () => {
    if (!LV.room) return;
    if (LV.isHost) { openHostExitSheet27(); return; }
    teardownLive27();
    LV.room = null;
    toast('已退出直播间');
  };
  function openHostExitSheet27() {
    const layer = $('lv27Layer'); if (!layer) return;
    const old = layer.querySelector('.lv27-sheet'); if (old) old.remove();
    const sheet = lv27El(`<div class="lv27-sheet glass">
      <b style="font-size:16px;">要离开直播间吗？</b>
      <p style="font-size:13px; opacity:.8; margin:7px 0 12px;">结束直播会关房并生成本场结算；暂离只是关掉摄像头离开，直播间保持开播，你随时能回来。</p>
      <div class="lv27-exitrow">
        <button class="end" id="lvEndBtn">结束直播</button>
        <button class="away" id="lvAwayBtn">暂离一下（保持开播）</button>
        <button class="cancel" id="lvCancelExit">再播一会儿</button>
      </div>
    </div>`);
    layer.querySelector('.lv27-stage').appendChild(sheet);
    $('lvCancelExit').onclick = () => sheet.remove();
    $('lvAwayBtn').onclick = () => { teardownLive27(); LV.room = null; toast('已暂离，直播间保持开播中；从直播广场点你的房间即可回来'); };
    $('lvEndBtn').onclick = async () => {
      const roomId = LV.room.id;
      teardownLive27();
      LV.room = null;
      const r = await api('/api/f27/rooms/' + roomId + '/end', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r && r.summary) showLiveSettlement27(r.summary, true);
    };
  }
  window.showLiveSettlement27 = function (s, isHost) {
    const dur = Math.floor(s.duration_sec / 60) + ' 分 ' + (s.duration_sec % 60) + ' 秒';
    openModal(`<h3>📊 本场直播结算</h3>
      <div class="board-item" style="line-height:2;">
        <div>⏱ 直播时长：<b>${dur}</b></div>
        <div>👁 独立观众：<b>${s.unique_viewers}</b> 人 · 峰值在线 <b>${s.peak_online}</b></div>
        <div>🎁 收到礼物：<b>${s.gift_count}</b> 件 · 价值 <b>${Y(s.gift_cents)}</b></div>
        <div>💬 弹幕：<b>${s.danmaku_count}</b> 条</div>
        ${isHost ? `<div>💰 本场主播收益：<b style="color:#d97706;">${Y(s.host_income_cents)}</b>（已进收益账户）</div>` : ''}
      </div>
      <div class="row">${isHost ? '<button class="primary" onclick="closeModal(); openPoints27()">🎫 点券/收益中心</button>' : ''}<button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  /* ================= 摄像头：权限说明页 + 前后切换 =================
     说明：点「允许」后弹出的系统权限框是手机浏览器自己的界面，任何网站都改不了它的样式；
     我们能做的是在调用前先讲清用途（下面这张玻璃说明页），以及保证自己的控件不被遮挡。 */
  function showPermExplainer27(onGo) {
    const stage = $('lv27Stage'); if (!stage) { onGo(); return; }
    const old = stage.querySelector('.lv27-perm'); if (old) old.remove();
    const d = lv27El(`<div class="lv27-perm"><div class="lv27-perm-card">
      <div class="ic">📹</div>
      <h3>开播需要摄像头和麦克风</h3>
      <p>接下来手机会弹出系统询问，点「允许」就能开播。画面只推给正在看你直播的观众，不录像、不保存；关播或离开页面立刻关闭摄像头。</p>
      <p style="font-size:12px; color:#999;">（系统弹窗的样子由手机浏览器决定，所有网站都一样，改不了——这张说明页才是我们的。）</p>
      <button class="go" id="lvPermGo">开启摄像头</button>
      <button class="no" id="lvPermNo">先不开，进房看弹幕</button>
    </div></div>`);
    stage.appendChild(d);
    $('lvPermGo').onclick = () => { d.remove(); onGo(); };
    $('lvPermNo').onclick = () => { d.remove(); sysDm27('已跳过摄像头：本场只有弹幕，点右上角 ✕ 可离开'); };
  }
  async function startHostCamera27(forceExplain) {
    const begin = async () => {
      try {
        LV.stream = (window.xcCam ? await window.xcCam.open({ facing: LV.facing, audio: true, width: 1280, height: 720 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: LV.facing }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: true }));
        try { sessionStorage.setItem('xc_lv_perm_ok', '1'); } catch {}
        const v = $('lv27Remote'); if (v) { v.srcObject = LV.stream; /* (v1.16.1) 直播预览双指捏合变焦，默认 1x */ if (window.xcCam && v.parentElement) window.xcCam.attachPinch(v.parentElement, () => LV.stream, { video: v, mirror: LV.facing === 'user' }); }
        sysDm27('📹 摄像头已开启');
      } catch { sysDm27('⚠️ 摄像头/麦克风打开失败（需 HTTPS 并在系统弹窗里点允许），本场只有弹幕'); }
    };
    if (forceExplain || !sessionStorage.getItem('xc_lv_perm_ok')) showPermExplainer27(begin);
    else begin();
  }
  window.flipCamera27 = async function () {
    if (!LV.isHost) return;
    LV.facing = LV.facing === 'user' ? 'environment' : 'user';
    let ns = null;
    try { ns = (window.xcCam ? await window.xcCam.open({ facing: LV.facing, audio: true, width: 1280, height: 720 }) : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: LV.facing }, width: { ideal: 1280 }, height: { ideal: 720 }, advanced: [{ zoom: 1 }] }, audio: true })); }
    catch { toast('切换摄像头失败（可能没有后置摄像头）'); LV.facing = LV.facing === 'user' ? 'environment' : 'user'; return; }
    const newTrack = ns.getVideoTracks()[0];
    let replaced = false;
    if (newTrack) {
      for (const pc of LV.pcs.values()) {
        const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) { try { await sender.replaceTrack(newTrack); replaced = true; } catch {} }
      }
    }
    const old = LV.stream;
    LV.stream = ns;
    const v = $('lv27Remote'); if (v) v.srcObject = ns;
    if (old) old.getTracks().forEach(t => { if (!ns.getTracks().includes(t)) t.stop(); });
    if (!replaced && LV.pcs.size) {
      // 兜底：replaceTrack 不可用时重协商——清掉旧发送轨道、挂新轨道重发 offer
      for (const [peerId, pc] of LV.pcs) {
        try {
          pc.getSenders().forEach(s => { try { pc.removeTrack(s); } catch {} });
          ns.getTracks().forEach(t => pc.addTrack(t, ns));
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (typeof socket !== 'undefined' && socket) socket.emit('live:rtc', { roomId: LV.room.id, to: peerId, kind: 'offer', payload: pc.localDescription });
        } catch {}
      }
    }
    toast(LV.facing === 'user' ? '已切到前置摄像头' : '已切到后置摄像头');
  };

  /* ================= 特效引擎（原创 SVG + Canvas 粒子，零外部图片） ================= */
  async function loadFxCatalog27() {
    if (LV.fxCatalog) return;
    LV.fxCatalog = await api('/api/f27/live/fx-catalog').catch(() => []);
  }
  function sizeFxCanvas27() {
    const c = $('lv27FxCanvas'); if (!c) return;
    const r = c.parentElement.getBoundingClientRect();
    c.width = Math.max(300, r.width); c.height = Math.max(300, r.height);
  }
  function lvParticles27(kind, n) {
    const c = $('lv27FxCanvas'); if (!c) return;
    sizeFxCanvas27();
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    const colors = ['#ffd76a', '#fe2c55', '#7dd3fc', '#a78bfa', '#34d399', '#fff'];
    const ps = [];
    for (let i = 0; i < (n || 60); i++) {
      if (kind === 'rain') ps.push({ x: Math.random() * W, y: -20 - Math.random() * H * 0.4, vx: (Math.random() - 0.5) * 0.6, vy: 2.4 + Math.random() * 2.6, r: 2 + Math.random() * 3.5, col: colors[i % colors.length], shape: 'coin' });
      else if (kind === 'confetti') ps.push({ x: Math.random() * W, y: -16, vx: (Math.random() - 0.5) * 1.6, vy: 1.6 + Math.random() * 2.2, r: 3 + Math.random() * 4, rot: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.25, col: colors[i % colors.length], shape: 'rect' });
      else if (kind === 'stars') ps.push({ x: W / 2, y: H / 2, a: Math.random() * 6.28, d: 0, sp: 0.6 + Math.random() * 1.6, r: 1 + Math.random() * 2.2, col: colors[i % colors.length], shape: 'star' });
      else ps.push({ x: W / 2 + (Math.random() - 0.5) * 60, y: H * 0.62, vx: (Math.random() - 0.5) * 7, vy: -3 - Math.random() * 5, g: 0.09, r: 2 + Math.random() * 3, col: colors[i % colors.length], shape: 'dot' });
    }
    const fireworks = kind === 'fireworks';
    const shells = fireworks ? Array.from({ length: 5 }, (_, i) => ({ x: W * (0.2 + 0.15 * i) + Math.random() * 40, y: H * (0.22 + Math.random() * 0.2), col: colors[i % colors.length], t: i * 260 })) : [];
    const start = performance.now();
    (function frame(t) {
      const el = t - start;
      ctx.clearRect(0, 0, W, H);
      let alive = false;
      ps.forEach(p => {
        if (p.shape === 'star') { p.d += p.sp; p.x = W / 2 + Math.cos(p.a) * p.d; p.y = H / 2 + Math.sin(p.a) * p.d * 0.7; if (p.d < W * 0.55) alive = true; }
        else { p.x += p.vx; p.y += p.vy; if (p.g) p.vy += p.g; if (p.rot != null) p.rot += p.vr; if (p.y < H + 24 && p.vy > -20) alive = true; }
        if (p.y > H + 30) return;
        ctx.save(); ctx.translate(p.x, p.y); if (p.rot != null) ctx.rotate(p.rot);
        ctx.fillStyle = p.col; ctx.globalAlpha = Math.max(0, 1 - el / 3400);
        if (p.shape === 'rect') ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
        else if (p.shape === 'coin') { ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 6.3); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.font = `${p.r + 2}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('¥', 0, p.r * 0.75); }
        else { ctx.beginPath(); ctx.arc(0, 0, p.r, 0, 6.3); ctx.fill(); }
        ctx.restore();
      });
      shells.forEach(s => {
        if (el < s.t) { alive = true; return; }
        const k = (el - s.t) / 1300; if (k > 1) return; alive = true;
        ctx.fillStyle = s.col;
        for (let j = 0; j < 26; j++) {
          const a = j / 26 * 6.283, r = k * 74;
          ctx.globalAlpha = 1 - k;
          ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * r, s.y + Math.sin(a) * r + k * k * 26, 2.2, 0, 6.3); ctx.fill();
        }
        ctx.globalAlpha = 1;
      });
      if (alive && el < 4200 && $('lv27FxCanvas')) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W, H);
    })(start);
  }
  const LV_SVG = {
    rocket: '<svg viewBox="0 0 200 260"><path d="M100 8 C128 44 140 92 136 148 L64 148 C60 92 72 44 100 8Z" fill="#f1f5f9"/><path d="M64 148 L38 196 L64 182Z" fill="#fe2c55"/><path d="M136 148 L162 196 L136 182Z" fill="#fe2c55"/><circle cx="100" cy="86" r="19" fill="#7dd3fc" stroke="#e2e8f0" stroke-width="5"/><path d="M84 148 h32 l-6 40 h-20Z" fill="#f59e0b"/><path d="M92 190 q8 34 8 52 q0-18 8-52Z" fill="#fb923c"/></svg>',
    castle: '<svg viewBox="0 0 260 200"><rect x="30" y="90" width="200" height="95" rx="6" fill="#a78bfa"/><rect x="52" y="52" width="34" height="133" rx="5" fill="#8b5cf6"/><rect x="174" y="52" width="34" height="133" rx="5" fill="#8b5cf6"/><rect x="108" y="30" width="44" height="155" rx="5" fill="#7c3aed"/><path d="M52 52 l17-24 17 24Z M174 52 l17-24 17 24Z M108 30 l22-26 22 26Z" fill="#f472b6"/><rect x="122" y="140" width="16" height="45" rx="8" fill="#312e81"/><circle cx="69" cy="86" r="6" fill="#fde68a"/><circle cx="191" cy="86" r="6" fill="#fde68a"/><circle cx="130" cy="70" r="7" fill="#fde68a"/></svg>',
    racer: '<svg viewBox="0 0 300 130"><path d="M14 92 C40 60 84 52 128 50 L176 28 C196 20 224 26 244 44 L272 66 C288 76 292 84 290 92 L282 100 L18 100Z" fill="#0ea5e9"/><path d="M140 50 L182 32 C198 27 214 31 228 42 L240 52 L146 54Z" fill="#bae6fd"/><rect x="30" y="86" width="238" height="9" rx="4" fill="#0369a1"/><circle cx="78" cy="100" r="17" fill="#111827"/><circle cx="78" cy="100" r="8" fill="#e5e7eb"/><circle cx="228" cy="100" r="17" fill="#111827"/><circle cx="228" cy="100" r="8" fill="#e5e7eb"/><path d="M14 84 l-8-14 22 2Z" fill="#f43f5e"/></svg>',
    crown: '<svg viewBox="0 0 240 160"><path d="M20 118 L34 44 L84 88 L120 30 L156 88 L206 44 L220 118Z" fill="#fbbf24" stroke="#f59e0b" stroke-width="4"/><rect x="20" y="118" width="200" height="20" rx="8" fill="#f59e0b"/><circle cx="120" cy="86" r="11" fill="#f43f5e"/><circle cx="62" cy="100" r="8" fill="#0ea5e9"/><circle cx="178" cy="100" r="8" fill="#10b981"/><circle cx="120" cy="30" r="7" fill="#fde68a"/><circle cx="34" cy="42" r="6" fill="#fde68a"/><circle cx="206" cy="42" r="6" fill="#fde68a"/></svg>',
    gems: '<svg viewBox="0 0 220 170"><path d="M60 20 h100 l34 44 -84 92 L26 64Z" fill="#7dd3fc"/><path d="M26 64 h168 M60 20 l28 44 22-44 22 44 28-44 M88 64 l22 92 22-92" stroke="#e0f2fe" stroke-width="4" fill="none"/></svg>',
    hearts: '<svg viewBox="0 0 200 170"><path d="M100 150 C40 108 22 76 22 48 C22 24 40 10 60 10 C78 10 94 20 100 36 C106 20 122 10 140 10 C160 10 178 24 178 48 C178 76 160 108 100 150Z" fill="#fe2c55"/><path d="M52 40 C46 52 48 66 58 76" stroke="#fda4af" stroke-width="7" fill="none" stroke-linecap="round"/></svg>',
  };
  function lvScene27(family, tx) {
    const host = $('lv27FxLayer'); if (!host) return;
    const svg = LV_SVG[family];
    if (!svg) { lvParticles27('burst', 50); return; }
    const d = lv27El(`<div class="lv27-scene ${family}">${svg}<div class="tx">${esc(tx || '')}</div></div>`);
    host.appendChild(d);
    setTimeout(() => d.remove(), 3400);
  }
  function lvFall27(emoji, n, dur) {
    const stage = $('lv27Stage'); if (!stage) return;
    for (let i = 0; i < (n || 8); i++) {
      const f = lv27El(`<div class="lv27-fall">${emoji}</div>`);
      f.style.left = (4 + Math.random() * 90) + '%';
      f.style.fontSize = (17 + Math.random() * 16) + 'px';
      f.style.animationDuration = (dur || 2600) + Math.random() * 900 + 'ms';
      f.style.animationDelay = (Math.random() * 500) + 'ms';
      stage.appendChild(f);
      setTimeout(() => f.remove(), (dur || 2600) + 1600);
    }
  }
  function lvComboFx27(combo, gift) {
    const hits = [5, 10, 20, 50, 66, 99, 188, 520];
    if (!hits.includes(combo)) return;
    const stage = $('lv27Stage'); if (!stage) return;
    const d = lv27El(`<div class="lv27-combo">${esc(gift.icon || '🎁')} 连击 ×${combo}</div>`);
    stage.appendChild(d); setTimeout(() => d.remove(), 1650);
    if (combo >= 50) lvParticles27('burst', 70);
    if (combo >= 188) lvScene27('hearts', '爱心风暴 ×' + combo);
  }
  window.liveLikeFx27 = function (x, y, streak) {
    const stage = $('lv27Stage'); if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const kind = streak >= 20 ? 'like_star' : streak >= 12 ? 'like_bloom' : streak >= 7 ? 'like_big' : streak >= 4 ? 'like_rain' : streak >= 2 ? 'like_ring' : 'like_single';
    const n = kind === 'like_rain' ? 5 : kind === 'like_star' ? 4 : 1;
    for (let i = 0; i < n; i++) {
      const h = lv27El(`<div class="lv27-heart">${kind === 'like_star' && i % 2 ? '⭐' : '❤️'}</div>`);
      h.style.left = (x - rect.left - 22 + (Math.random() * 60 - 30)) + 'px';
      h.style.top = (y - rect.top - 22 + (Math.random() * 30 - 15)) + 'px';
      if (kind === 'like_big' || kind === 'like_bloom') h.style.fontSize = '74px';
      stage.appendChild(h); setTimeout(() => h.remove(), 950);
    }
    if (kind === 'like_bloom') lvFall27('🌸', 6, 1800);
  };
  function entranceFx27(e) {
    const f = e.flags || {};
    const name = e.user ? e.user.username : '';
    if (f.is_host) { sysDm27('主播回来啦'); return; }
    if (f.is_topfan || e.vip) { bannerFx27('👑 本房榜一 ' + name + ' 驾到'); sysDm27('欢迎榜一 ' + name + ' 进入直播间'); return; }
    if (f.is_svip) { bannerFx27('🌟 SVIP ' + name + ' 来啦'); sysDm27('欢迎 SVIP ' + name); return; }
    if (f.is_vip_member) { bannerFx27('💎 ' + name + ' 驾到'); sysDm27('欢迎 ' + name + ' 进入直播间'); return; }
    if (f.is_mod) { sysDm27('🛡 房管 ' + name + ' 进入直播间'); return; }
    if (f.is_fan) { sysDm27('💜 粉丝 ' + name + ' 进入直播间'); return; }
    if (f.is_returning) { sysDm27('👋 老粉 ' + name + ' 回来了'); return; }
    sysDm27('欢迎 ' + name + ' 进入直播间');
  }
  function bannerFx27(text) {
    const stage = $('lv27Stage'); if (!stage) return;
    const b = lv27El(`<div class="lv27-banner">${esc(text)}</div>`);
    stage.appendChild(b); setTimeout(() => b.remove(), 3300);
  }

  function giftBalanceHtml27() {
    const p = myPoints || { points: 0, wallet_cents: 0, points_rate: 10 };
    return `<span style="color:#fbbf24;">🎫 <b id="gpPoints">${p.points}</b> 点券</span><span style="font-size:12px; opacity:.75;">钱包 ${Y(p.wallet_cents)} · ¥1=${p.points_rate} 点券</span>`;
  }
  async function rechargePoints27(yuan) {
    const amt = Math.round(Number(yuan) * 100);
    if (!amt || amt < 100) return toast('至少充值 ¥1');
    // (38·AC1) 点券充值须验密
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        const r = await api('/api/f27/points/exchange', { method: 'POST', body: { amount_cents: amt, pay_password: pw } });
        await refreshPoints27();
        const gp = $('gpPoints'); if (gp && myPoints) gp.textContent = myPoints.points;
        const bal = $('gpBalance'); if (bal) bal.innerHTML = giftBalanceHtml27();
        toast('🎫 充值成功 +' + r.gained + ' 点券，余额 ' + (myPoints ? myPoints.points : '') + ' 点券');
      } catch (e) { err(uiErrText38(e)); }
    }, { title: '充值点券', sub: `¥${(amt / 100).toFixed(2)}`, amount_cents: amt });
  }
  window.rechargePoints27 = rechargePoints27;
  async function openGiftPanel27() {
    await refreshPoints27();
    const d = await api('/api/f27/gifts?size=100&page=1').catch(() => null);
    if (!d) return toast('礼物加载失败');
    const layer = $('lv27Layer'); if (!layer) return;
    const old = layer.querySelector('.lv27-sheet'); if (old) old.remove();
    const rate = myPoints ? myPoints.points_rate : 10;
    const sheet = lv27El(`<div class="lv27-sheet glass">
      <div style="display:flex; align-items:center; gap:8px;"><b>🎁 送礼物</b>
      <select id="gpCount"><option>1</option><option>5</option><option>10</option><option>66</option><option>99</option><option>520</option></select>
      <button class="lv27-rbtn" id="gpClose" style="width:40px;height:40px;font-size:15px; margin-left:auto;">✕</button></div>
      <div id="gpBalance" style="display:flex; gap:10px; align-items:center; margin:7px 0 2px;">${giftBalanceHtml27()}</div>
      <div class="lv27-recharge">
        <span style="font-size:13px; opacity:.85;">充值点券：</span>
        ${[1, 6, 30, 68, 188].map(y => `<button class="chip" onclick="rechargePoints27(${y})">¥${y} → ${y * rate}</button>`).join('')}
        <input id="gpCustomAmt" type="number" min="1" placeholder="自定义元">
        <button class="chip" id="gpCustomGo">充值</button>
      </div>
      <div class="lv27-cats">${d.cats.map((c, i) => `<button data-cat="${esc(c.key)}" class="${i === 0 ? 'on' : ''}">${esc(c.icon)} ${esc(c.name)}</button>`).join('')}</div>
      <div class="lv27-ggrid" id="gpGrid"></div>
      <div class="row" style="margin-top:8px;"><button class="primary" id="gpSend" style="flex:1;">赠送</button></div>
    </div>`);
    layer.querySelector('.lv27-stage').appendChild(sheet);
    $('gpCustomGo').onclick = () => rechargePoints27($('gpCustomAmt').value);
    const renderCat = async (cat) => {
      LV.giftCat = cat; LV.giftSel = null;
      const dd = await api('/api/f27/gifts?size=100&cat=' + cat).catch(() => ({ items: [] }));
      $('gpGrid').innerHTML = (dd.items || []).map(g => `<div class="lv27-gift" data-id="${g.id}"><div class="ic">${esc(g.icon)}</div><div>${esc(g.name)}</div><div class="pr">${g.points} 点券${g.effect >= 2 ? ' · ✨特效' : ''}</div></div>`).join('');
      $('gpGrid').querySelectorAll('.lv27-gift').forEach(el => el.onclick = () => {
        $('gpGrid').querySelectorAll('.lv27-gift').forEach(x => x.classList.remove('sel'));
        el.classList.add('sel'); LV.giftSel = el.dataset.id;
      });
    };
    sheet.querySelectorAll('.lv27-cats button').forEach(b => b.onclick = () => {
      sheet.querySelectorAll('.lv27-cats button').forEach(x => x.classList.remove('on')); b.classList.add('on'); renderCat(b.dataset.cat);
    });
    renderCat(d.cats[0].key);
    $('gpClose').onclick = () => sheet.remove();
    $('gpSend').onclick = async () => {
      if (!LV.giftSel) return toast('先选一个礼物');
      const pw = await pinPadAsk({ title: '送礼确认', sub: '输入支付密码确认送出礼物' }); if (pw === null) return;
      const r = await api('/api/f27/gift/send', { method: 'POST', body: { room_id: LV.room.id, gift_id: LV.giftSel, count: Number($('gpCount').value), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) {
        LV.giftSeen.add(r.id); giftFx27(r);
        await refreshPoints27();
        const gp = $('gpPoints'); if (gp && myPoints) gp.textContent = myPoints.points;
        const bal = $('gpBalance'); if (bal) bal.innerHTML = giftBalanceHtml27();
      }
    };
  }

  /* ================= 主播福袋（前端） ================= */
  function bagPrizeText27(b) {
    if (b.kind === 'cash') return '🧧 ¥' + (b.total_cents / 100).toFixed(2) + ' 现金';
    if (b.kind === 'points') return '🎫 ' + b.total_points + ' 点券';
    return '📈 ' + esc(b.stock_name || b.stock_key) + ' ×' + b.total_shares + ' 股';
  }
  function renderBagCard27(bag) {
    const box = $('lv27Bags'); if (!box) return;
    LV.bags.set(bag.id, bag);
    let card = box.querySelector('[data-bag="' + bag.id + '"]');
    if (bag.status !== 'open') { if (card) card.remove(); return; }
    if (!card) {
      card = lv27El(`<div class="lv27-bagcard" data-bag="${bag.id}"><div class="bag">🧧</div><div class="cd"></div><div class="rm"></div></div>`);
      card.onclick = () => claimBag27(bag.id);
      box.appendChild(card);
      lvFall27('🧧', 5, 1600);
    }
    const left = Math.max(0, Math.ceil((bag.expires_at - Date.now()) / 1000));
    card.querySelector('.cd').textContent = left + 's';
    card.querySelector('.rm').textContent = '剩 ' + (bag.count - bag.claimed_count) + ' 份 · 点我抢';
    if (bag.mine) { card.querySelector('.rm').textContent = '已抢到 ✓'; card.classList.add('done'); }
  }
  async function loadRoomBags27(roomId) {
    const bags = await api('/api/f27/rooms/' + roomId + '/luckybags').catch(() => null);
    if (!Array.isArray(bags) || LV.closed) return;
    bags.forEach(renderBagCard27);
    clearInterval(LV.bagIv);
    LV.bagIv = setInterval(() => { LV.bags.forEach(b => { if (b.status === 'open') renderBagCard27(b); }); }, 1000);
  }
  window.claimBag27 = async function (bagId) {
    const bag = LV.bags.get(bagId);
    if (bag && bag.host_id === (typeof me !== 'undefined' && me ? me.id : 0)) return toast('这是你发的福袋，留给观众抢吧');
    const r = await api('/api/f27/luckybag/' + bagId + '/claim', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    if (r.kind === 'cash') lvParticles27('rain', 42);
    else lvParticles27('confetti', 42);
    const prize = r.kind === 'cash' ? '¥' + (r.amount_cents / 100).toFixed(2) : r.kind === 'points' ? r.points + ' 点券' : esc(r.stock_name || '') + ' ×' + r.shares + ' 股';
    const claims = (r.bag && r.bag.claims) || [];
    openModal(`<h3>🧧 抢到福袋啦</h3>
      <div style="text-align:center; font-size:26px; font-weight:800; color:#d97706; padding:8px 0;">${prize}</div>
      <p class="b-meta" style="text-align:center;">已存入你的${r.kind === 'stock' ? '股票持仓' : r.kind === 'points' ? '点券账户' : '钱包'}</p>
      ${claims.length ? '<h4>手气榜</h4>' + claims.map(c => `<div class="lv27-claim-item"><span>${esc(c.name_masked)}</span><b>${c.amount_cents ? '¥' + (c.amount_cents / 100).toFixed(2) : c.points ? c.points + ' 点券' : c.shares + ' 股'}</b></div>`).join('') : ''}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    if (r.bag) renderBagCard27(r.bag);
    refreshPoints27();
  };
  window.openBagSheet27 = async function () {
    if (!LV.isHost || !LV.room) return;
    const layer = $('lv27Layer'); if (!layer) return;
    const old = layer.querySelector('.lv27-sheet'); if (old) old.remove();
    const ov = await api('/api/stock/overview').catch(() => null);
    const holds = ((ov && ov.holdings) || []).filter(h => h.leverage === 1 && h.shares > 0);
    const sheet = lv27El(`<div class="lv27-sheet glass lv27-bagform">
      <div style="display:flex; align-items:center;"><b>🧧 发福袋给观众</b>
      <button class="lv27-rbtn" id="bagClose" style="width:40px;height:40px;font-size:15px; margin-left:auto;">✕</button></div>
      <label>福袋内容</label>
      <select id="bagKind"><option value="cash">💰 钱包现金</option><option value="points">🎫 点券</option><option value="stock">📈 股票份数</option></select>
      <div id="bagCashBox"><label>总金额（元）</label><input id="bagTotalYuan" type="number" min="0.01" placeholder="如 10"></div>
      <div id="bagPointsBox" class="hidden"><label>点券总数（我的点券 ${myPoints ? myPoints.points : 0}）</label><input id="bagTotalPoints" type="number" min="1" placeholder="如 100"></div>
      <div id="bagStockBox" class="hidden"><label>选一只持仓股（仅无杠杆持仓）</label>
        <select id="bagStockKey">${holds.map(h => `<option value="${esc(h.code_key)}">${esc(h.name || h.code_key)} · 持 ${h.shares} 股</option>`).join('') || '<option value="">（暂无可用持仓）</option>'}</select>
        <label>送出股数</label><input id="bagShares" type="number" min="1" placeholder="如 10"></div>
      <label>总份数（随机分，先到先得）</label><input id="bagCount" type="number" min="1" max="200" value="10">
      <label>开抢倒计时（秒，到期未抢完自动退回）</label>
      <select id="bagSecs"><option>30</option><option selected>60</option><option>120</option><option>300</option></select>
      <div class="row" style="margin-top:14px;"><button class="primary" id="bagGo" style="flex:1;">发福袋</button></div>
    </div>`);
    layer.querySelector('.lv27-stage').appendChild(sheet);
    const kindSel = $('bagKind');
    kindSel.onchange = () => {
      $('bagCashBox').classList.toggle('hidden', kindSel.value !== 'cash');
      $('bagPointsBox').classList.toggle('hidden', kindSel.value !== 'points');
      $('bagStockBox').classList.toggle('hidden', kindSel.value !== 'stock');
    };
    $('bagClose').onclick = () => sheet.remove();
    $('bagGo').onclick = async () => {
      const kind = kindSel.value;
      const body = { kind, count: Number($('bagCount').value || 0), countdown_sec: Number($('bagSecs').value || 60) };
      if (kind === 'cash') body.total_cents = Math.round(Number($('bagTotalYuan').value || 0) * 100);
      if (kind === 'points') body.total_points = Number($('bagTotalPoints').value || 0);
      if (kind === 'stock') { body.stock_key = $('bagStockKey').value; body.total_shares = Number($('bagShares').value || 0); if (!body.stock_key) return toast('暂无可用持仓'); }
      {
        const pw = await pinPadAsk({ title: '福袋托管确认' });
        if (pw === null) return;
        body.pay_password = pw;
      }
      const r = await api('/api/f27/rooms/' + LV.room.id + '/luckybag', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r && r.bag) { sheet.remove(); renderBagCard27(r.bag); toast('🧧 福袋已发出：' + bagPrizeText27(r.bag)); refreshPoints27(); }
    };
  };

  /* ---- 直播 socket 事件（跟随当前 socket 连接挂载） ---- */
  let lvSockBound = null;
  setInterval(() => {
    if (typeof socket === 'undefined' || !socket || lvSockBound === socket) return;
    lvSockBound = socket;
    socket.on('live:danmaku', m => { if (LV.room && m.room_id === LV.room.id) { LV.lastMsg = Math.max(LV.lastMsg, m.id || 0); addDm27(m, true); } });
    socket.on('live:gift', g => { if (LV.room && g.room_id === LV.room.id) { LV.lastGift = Math.max(LV.lastGift, g.id || 0); if (!LV.giftSeen.has(g.id)) { LV.giftSeen.add(g.id); giftFx27(g); } } });
    socket.on('live:viewers', v => { if (LV.room && v.roomId === LV.room.id) { const el = $('lv27Online'); if (el) el.textContent = '👁 ' + v.count; } });
    socket.on('live:enter', e => {
      if (!LV.room || e.roomId !== LV.room.id) return;
      entranceFx27(e);
    });
    socket.on('live:luckybag', p => {
      if (!LV.room || !p.bag || p.bag.room_id !== LV.room.id) return;
      renderBagCard27(p.bag);
      if (p.bag.status === 'open') { addDm27({ username: '福袋', content: '主播发了一个福袋，快点右边的福袋抢！', sys: true }, false); const d = $('lv27Dms'); if (d && d.lastChild) d.lastChild.classList.add('bagc'); }
      if (p.bag.status === 'expired') sysDm27('🧧 福袋已到期，未抢完的部分已退回主播');
    });
    socket.on('live:luckybag-claim', p => {
      if (!LV.room || !p.bag_id) return;
      const bag = LV.bags.get(p.bag_id);
      if (bag) { bag.claimed_count = bag.count - p.remain_count; bag.status = p.status; renderBagCard27(bag); }
      const prize = p.kind === 'cash' ? '¥' + (p.amount_cents / 100).toFixed(2) : p.kind === 'points' ? p.points + ' 点券' : (p.stock_name || '股票') + ' ×' + p.shares + ' 股';
      addDm27({ username: '福袋', content: `🎉 ${p.name_masked} 抢到 ${prize}`, sys: true }, false);
      const d = $('lv27Dms'); if (d && d.lastChild) d.lastChild.classList.add('bagc');
    });
    socket.on('live:pin', p => { if (LV.room && p.roomId === LV.room.id) { const el = $('lv27Pin'); if (el) { el.className = 'lv27-pin'; el.textContent = '📌 ' + p.content; } } });
    socket.on('live:danmaku-del', p => { if (LV.room && p.roomId === LV.room.id) sysDm27('一条弹幕已被房管删除'); });
    socket.on('live:mod', p => { if (LV.room && p.roomId === LV.room.id && p.action === 'mute') sysDm27('有观众被禁言 ' + p.minutes + ' 分钟'); });
    socket.on('live:kicked', p => { if (LV.room && p.roomId === LV.room.id) { toast(p.reason || '你已被移出直播间'); teardownLive27(); LV.room = null; } });
    socket.on('live:ended', async p => {
      if (!LV.room || p.roomId !== LV.room.id || LV.isHost) return;
      const roomId = LV.room.id;
      teardownLive27();
      LV.room = null;
      toast('主播已结束直播');
      const s = await api('/api/f27/rooms/' + roomId + '/summary').catch(() => null);
      if (s) showLiveSettlement27(s, false);
    });
    socket.on('live:error', p => toast(p.msg || '直播间错误'));
    socket.on('live:rtc', onRtc27);
  }, 1500);

  /* 工具箱/发现入口 */
  const _ot27 = window.openTools;
  if (typeof _ot27 === 'function') {
    window.openTools = function () {
      _ot27();
      const box = document.querySelector('#modalBox .row') || document.querySelector('#modalBox');
      if (!box || $('toolsLive27')) return;
      const wrap = document.createElement('span'); wrap.id = 'toolsLive27'; wrap.style.display = 'contents';
      wrap.innerHTML = `
        <button class="ghost" onclick="openLiveList27()">🎬 直播间</button>
        <button class="ghost" onclick="openPoints27()">🎫 点券/收益</button>
        <button class="ghost" onclick="openVideoFeed27()">📺 推荐视频</button>
        <button class="ghost" onclick="openAssistant27()">🤖 小聊助手</button>
        <button class="ghost" onclick="openMemory27()">🗓 本周回忆</button>
        <button class="ghost" onclick="openFriendSuggest27()">👥 可能认识的人</button>
        <button class="ghost" onclick="openChatSummary27()">📝 聊天摘要</button>
        <button class="ghost" onclick="openPhotoSort27()">🖼 图片智能整理</button>`;
      box.appendChild(wrap);
    };
  }
  /* (38·AF) 删直播/推荐视频 .hub-tile 注入：hub34 顶部已有两张 IC20 大卡（直播/推荐视频）；
     该注入每 1.6s 把两格插到广场第二、三位顶开大卡，清扫器又删——加删拉锯。 */
})();

/* ================= f27 短视频推荐流 ================= */
(function () {
  const Y = c => '¥' + (c / 100).toFixed(2);
  window.reportVideoEvent27 = (momentId, kind, watchMs) => {
    api('/api/f27/video/event', { method: 'POST', body: { moment_id: momentId, kind, watch_ms: Math.round(watchMs || 0) } }).catch(() => {});
  };
  const VF = { items: [], page: 1, total: 0, watch: new Map(), io: null, closed: true };

  window.openVideoFeed27 = async () => {
    closeModal();
    const old = $('vf27Layer'); if (old) old.remove();
    const layer = document.createElement('div');
    layer.className = 'vf27-layer'; layer.id = 'vf27Layer';
    layer.innerHTML = `<button class="vf27-close" id="vf27Close">✕</button>
      <div class="vf27-scroll" id="vf27Scroll"><div class="empty-tip" style="color:#fff; padding:40vh 0; text-align:center;">加载推荐中…</div></div>`;
    document.body.appendChild(layer);
    VF.closed = false; VF.page = 1; VF.items = []; VF.watch = new Map();
    $('vf27Close').onclick = () => closeVideoFeed27();
    await loadFeedPage27();
    setupObserver27();
    $('vf27Scroll').addEventListener('scroll', () => {
      const sc = $('vf27Scroll');
      if (sc.scrollTop + sc.clientHeight > sc.scrollHeight - sc.clientHeight * 1.5) loadFeedPage27();
    }, { passive: true });
  };
  window.closeVideoFeed27 = () => {
    VF.closed = true;
    VF.watch.forEach((w, mid) => { if (w.ms > 800) reportVideoEvent27(mid, 'watch', w.ms); });
    VF.watch.clear();
    if (VF.io) VF.io.disconnect();
    const l = $('vf27Layer'); if (l) l.remove();
  };
  async function loadFeedPage27() {
    if (VF.loading || (VF.total && VF.items.length >= VF.total)) return;
    VF.loading = true;
    try {
      const d = await api('/api/f27/feed?page=' + VF.page + '&size=10');
      VF.total = d.total;
      const sc = $('vf27Scroll'); if (!sc) return;
      if (VF.page === 1) sc.innerHTML = '';
      if (!d.items.length && VF.page === 1) { sc.innerHTML = '<div class="empty-tip" style="color:#fff; padding:40vh 0; text-align:center;">还没有公开视频作品，去发一条吧</div>'; return; }
      d.items.forEach(m => {
        VF.items.push(m);
        const div = document.createElement('div');
        div.className = 'vf27-item'; div.dataset.mid = m.id;
        div.innerHTML = `
          <video src="${esc(m.videos[0] || '')}" loop playsinline preload="metadata"></video>
          <div class="vf27-rail">
            <img class="avatar" src="${avatarUrl(m.avatar, m.username)}" style="width:46px; height:46px; border:2px solid #fff;" onclick="showProfile(${m.user_id})">
            <button class="vf-like ${m.liked ? 'liked' : ''}" data-act="like">❤<span>${m.likeCount}</span></button>
            <button data-act="comment">💬<span>${m.commentCount}</span></button>
            <button data-act="share">↗<span>分享</span></button>
            <button data-act="no">🚫<span>不感兴趣</span></button>
          </div>
          <div class="vf27-meta"><b>@${esc(m.username)}</b>${m.is_follow ? ' <span style="opacity:.8;">· 已关注</span>' : (m.user_id !== me.id ? ` <button class="ghost small" data-act="follow" style="padding:2px 10px;">关注</button>` : '')}
            <div style="margin-top:4px;">${esc(m.content || '')}</div>
            <div style="font-size:11.5px; opacity:.75; margin-top:3px;">🤖 推荐分 ${m.score}（新鲜 ${m.score_parts.fresh} · 热度 ${m.score_parts.hot} · 兴趣 ${m.score_parts.interest} · 完播率 ${Math.round(m.score_parts.comp_rate * 100)}%）</div>
          </div>`;
        const video = div.querySelector('video');
        div.querySelector('[data-act="like"]').onclick = ev => toggleLike27(ev.currentTarget, m, div);
        div.querySelector('[data-act="comment"]').onclick = () => openVideoComments27(m);
        div.querySelector('[data-act="share"]').onclick = async () => {
          reportVideoEvent27(m.id, 'share');
          const fid = await uiPickFriend('转发给哪位好友？');
          if (!fid) return;
          const r = await api('/api/share-moment', { method: 'POST', body: { momentId: m.id, to: Number(fid) } }).catch(e => { toast(uiErrText38(e)); return null; });
          if (r) toast('已转发给好友');
        };
        div.querySelector('[data-act="no"]').onclick = () => {
          reportVideoEvent27(m.id, 'not_interested');
          div.style.display = 'none';
          const v = div.querySelector('video'); if (v) v.pause();
          toast('已减少这类内容的推荐');
        };
        const fw = div.querySelector('[data-act="follow"]');
        if (fw) fw.onclick = async () => { await api('/api/follows/' + m.user_id, { method: 'POST', body: {} }).catch(() => {}); fw.remove(); toast('已关注'); };
        div.addEventListener('dblclick', e => {
          const h = document.createElement('div'); h.className = 'vf27-heart'; h.textContent = '❤️';
          const r = div.getBoundingClientRect();
          h.style.left = (e.clientX - r.left - 37) + 'px'; h.style.top = (e.clientY - r.top - 37) + 'px';
          div.appendChild(h); setTimeout(() => h.remove(), 1000);
          const btn = div.querySelector('[data-act="like"]');
          if (!btn.classList.contains('liked')) toggleLike27(btn, m, div);
        });
        video.addEventListener('ended', () => reportVideoEvent27(m.id, 'complete', video.duration ? video.duration * 1000 : 0));
        video.addEventListener('click', () => { if (video.paused) video.play().catch(() => {}); else video.pause(); });
        sc.appendChild(div);
        if (VF.io) VF.io.observe(div);
      });
      VF.page++;
    } catch (e) { toast(uiErrText38(e)); }
    VF.loading = false;
  }
  function setupObserver27() {
    VF.io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        const div = en.target, mid = Number(div.dataset.mid), v = div.querySelector('video');
        if (!v) return;
        if (en.intersectionRatio >= 0.6) {
          v.play().catch(() => {});
          VF.watch.set(mid, { t0: Date.now(), ms: (VF.watch.get(mid) || {}).ms || 0 });
        } else {
          v.pause();
          const w = VF.watch.get(mid);
          if (w && w.t0) {
            w.ms += Date.now() - w.t0; w.t0 = 0;
            if (w.ms > 800) { reportVideoEvent27(mid, 'watch', w.ms); }
            if (v.duration && w.ms > v.duration * 900) reportVideoEvent27(mid, 'complete', w.ms);
            w.ms = 0;
          }
        }
      });
    }, { root: $('vf27Scroll'), threshold: [0, 0.6, 1] });
    document.querySelectorAll('.vf27-item').forEach(el => VF.io.observe(el));
  }
  async function toggleLike27(btn, m, div) {
    const r = await api('/api/moments/' + m.id + '/like', { method: 'POST', body: {} }).catch(() => null);
    if (!r) return;
    const liked = r.liked !== undefined ? r.liked : !btn.classList.contains('liked');
    btn.classList.toggle('liked', liked);
    const span = btn.querySelector('span');
    span.textContent = Number(span.textContent || 0) + (liked ? 1 : -1);
    if (liked) reportVideoEvent27(m.id, 'like');
  }
  window.openVideoComments27 = async (m) => {
    const d = await api('/api/moments/detail/' + m.id).catch(() => null);
    if (!d) return toast('作品加载失败');
    openModal(`<h3>💬 评论</h3>
      <div style="max-height:45vh; overflow-y:auto;">${(d.comments || []).map(c => `<div class="board-item"><b>${esc(c.username)}</b>：${esc(c.content)}<div class="b-meta">${fmtTime(c.created_at)}</div></div>`).join('') || '<div class="empty-tip">暂无评论</div>'}</div>
      <div class="row" style="margin-top:8px;"><input id="vcText" placeholder="说点什么…" style="flex:1;"><button class="primary" id="vcSend">发送</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('vcSend').onclick = async () => {
      const v = $('vcText').value.trim(); if (!v) return;
      const r = await api('/api/moments/' + m.id + '/comments', { method: 'POST', body: { content: v } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { reportVideoEvent27(m.id, 'comment'); openVideoComments27(m); }
    };
  };
})();

/* ================= f27 AI 智能 20 项（本地/规则型） ================= */
(function () {
  const LS = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

  /* ---------- 通用：renderMsg 后处理（3 诈骗预警 / 8 日程提取 / 9 翻译 / 19 语音字幕） ---------- */
  const SCAM_PATTERNS = [
    [/转账|汇款|打款/, '转账'], [/验证码/, '验证码'], [/中奖|领奖|奖品/, '中奖领奖'], [/点(击)?链接|打开链接/, '不明链接'],
    [/银行卡|解冻|冻结账户/, '银行卡/解冻'], [/保证金|手续费先|先交.*费/, '先交费用'], [/刷单|兼职垫付|垫付/, '刷单垫付'], [/退款.*客服|客服.*退款/, '冒充客服退款'],
  ];
  function parseTime27(text) {
    let dayOffset = 0;
    if (/后天/.test(text)) dayOffset = 2; else if (/明天|明早|明晚/.test(text)) dayOffset = 1;
    let h = null, min = 0;
    let m = text.match(/(\d{1,2})[:：](\d{2})/) || text.match(/(\d{1,2})点(\d{1,2})?分?/);
    if (m) { h = Number(m[1]); min = Number(m[2] || 0); if (/下午|晚上|今晚|明晚/.test(text) && h < 12) h += 12; if (/中午/.test(text) && h < 11) h += 12; }
    if (h === null && /今晚|明晚|晚上/.test(text)) h = 20;
    if (h === null && /明早|早上|上午/.test(text)) h = 9;
    if (h === null) h = 9;
    const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(h, min, 0, 0);
    if (dayOffset === 0 && d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const TIME_RE = /(明天|后天|今天|今晚|明早|明晚|周[一二三四五六日天]|下周|下午|上午|晚上|\d{1,2}[:：]\d{2}|\d{1,2}点)/;
  const _renderMsg27 = window.renderMsg;
  if (typeof _renderMsg27 === 'function') {
    window.renderMsg = async function (m) {
      const row = await _renderMsg27(m);
      try {
        if (!m || m.recalled || m.type !== 'text' && m.type !== 'audio') return row;
        const extras = [];
        const isMe = m.from_id === (window.me && me.id);
        if (m.type === 'text' && m.content) {
          // 3 诈骗风险提示（仅陌生人）
          if (!isMe && currentChat && currentChat.kind === 'private') {
            const hit = SCAM_PATTERNS.find(([re]) => re.test(m.content));
            if (hit) {
              const isFriend = ((window.friendsData && window.friendsData.friends) || []).some(f => f.friend_id === m.from_id || f.id === m.from_id);
              if (!isFriend) {
                extras.push(`<div class="ai27-warn">⚠️ <b>防诈骗提醒</b>：这条消息命中「${hit[1]}」模式。陌生人让你转账、发验证码、点链接时务必先核实身份，不要直接操作。</div>`);
                api('/api/f27/ai/risk-report', { method: 'POST', body: { from_id: m.from_id, pattern: hit[1] } }).catch(() => {});
              }
            }
          }
          // 8 日程提取
          if (TIME_RE.test(m.content) && /(见|开会|出发|集合|交|截止|考试|面试|聚餐|生日|提醒|别忘|记得|要去|过来|接|送)/.test(m.content)) {
            extras.push(`<div class="ai27-tool"><button class="ai27-chip" data-remind="${m.id}">🗓 ＋ 建提醒（${new Date(parseTime27(m.content)).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）</button></div>`);
            row.dataset.remindText = m.content; row.dataset.remindAt = parseTime27(m.content);
          }
          // 9 翻译（32·G 移除）："翻译这条"浮条已按用户要求全站删除——翻译入口只保留在长按菜单/左滑栏（features48）。
          //    仍保留 row.dataset.translateText 供长按菜单翻译媒体附带文字使用。
          if (!isMe && m.content.length >= 4 && /[a-zA-Z]{4,}/.test(m.content)) {
            row.dataset.translateText = m.content;
          }
        }
        // 19 语音字幕：播放时自动展开转写为字幕条
        if (m.type === 'audio' && m.extra) {
          extras.push(`<div class="ai27-sub vsub27 hidden">🎬 字幕：${esc(m.extra)}</div>`);
        }
        if (extras.length) {
          setTimeout(() => {
            if (!row.isConnected) return;
            const holder = document.createElement('div');
            holder.innerHTML = extras.join('');
            holder.querySelectorAll('[data-remind]').forEach(b => b.onclick = async () => {
              const r = await api('/api/f3/reminders', { method: 'POST', body: { title: (row.dataset.remindText || '聊天提醒').slice(0, 60), at: Number(row.dataset.remindAt) } }).catch(e => { toast(uiErrText38(e)); return null; });
              if (r) { toast('🗓 提醒已创建'); b.remove(); }
            });
            holder.querySelectorAll('[data-translate]').forEach(b => b.onclick = async () => {
              const out = b.parentElement.querySelector('.tr-out');
              out.textContent = '翻译中…';
              try {
                const r = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(row.dataset.translateText) + '&langpair=autodetect|zh-CN');
                const j = await r.json();
                out.textContent = (j && j.responseData && j.responseData.translatedText) || '翻译失败';
              } catch { out.textContent = '翻译服务暂时不可用'; }
            });
            row.after(holder);
          }, 30);
        }
      } catch {}
      return row;
    };
  }
  // 19 播放语音时显示字幕
  const _playVoice27 = window.playVoice;
  if (typeof _playVoice27 === 'function') {
    window.playVoice = function (el, url, mid) {
      const r = _playVoice27(el, url, mid);
      try {
        document.querySelectorAll('.vsub27').forEach(s => s.classList.add('hidden'));
        const row = el.closest('.msg-row');
        let sib = row ? row.nextElementSibling : null;
        if (sib) { const sub = sib.querySelector('.vsub27'); if (sub) sub.classList.remove('hidden'); }
      } catch {}
      return r;
    };
  }

  /* ---------- 输入框智能（1 回复建议 / 4 表情推荐 / 12 高频短语 / 15 @建议 / 16 发送预警） ---------- */
  const EMOJI_MAP = [
    [/开心|高兴|哈哈|太好了|恭喜/, ['😄', '🎉', '👍']], [/难过|伤心|呜呜|哭/, ['😢', '🫂', '💪']],
    [/吃|饿|饭|火锅|奶茶/, ['🍜', '🍔', '🧋']], [/晚安|睡了|困/, ['🌙', '😴', '💤']],
    [/谢谢|感谢/, ['🙏', '❤️', '😊']], [/生日/, ['🎂', '🎁', '🎉']], [/爱|喜欢|想你/, ['❤️', '🥰', '😘']],
    [/累|加班|工作/, ['💪', '☕', '😮‍💨']], [/钱|红包|发财/, ['🧧', '💰', '🤑']], [/狗|猫|宠物/, ['🐶', '🐱', '🐾']],
  ];
  const REPLY_RULES = [
    [/在吗|在不在|忙吗/, ['在的，怎么啦？', '在呢，说吧', '刚忙完，你说']],
    [/谢谢|感谢/, ['不客气 😊', '小事一桩', '应该的，下次请我喝奶茶']],
    [/多少钱|什么价|价格/, ['我看下价格表回你', '大概什么预算？', '可以谈，先看你想要哪款']],
    [/什么时候|几点|哪天/, ['我都行，看你时间', '周末可以吗？', '你定，我配合']],
    [/好的|可以|行/, ['👌 收到', '好，就这么定了', '嗯嗯，没问题']],
    [/吃了吗|吃饭/, ['刚吃过，你呢？', '正准备去，一起？', '还没，饿扁了 😋']],
    [/晚安/, ['晚安 🌙', '晚安，做个好梦', '你也早点睡']],
    [/在哪|到哪了/, ['马上到，再等我几分钟', '在路上了', '刚出门，别急']],
    [/帮忙|帮我|能不能/, ['没问题，交给我', '说吧，什么事', '可以是可以，记得请客 😄']],
    [/\?|？|为什么|怎么|吗$/, ['我想想哈', '这个我查一下回你', '你先说说你的想法']],
  ];
  function ensureChipsBar27() {
    let bar = $('aiChips27');
    if (bar) return bar;
    const input = $('msgInput'); if (!input) return null;
    bar = document.createElement('div'); bar.id = 'aiChips27'; bar.className = 'ai27-chips';
    input.closest('.composer') ? input.closest('.composer').before(bar) : input.before(bar);
    return bar;
  }
  function phraseStats27() { return LS.get('xc_phrases27', {}); }
  function recordPhrase27(text) {
    const t = String(text || '').trim();
    if (t.length < 2 || t.length > 30) return;
    const s = phraseStats27(); s[t] = (s[t] || 0) + 1;
    const keys = Object.keys(s).sort((a, b) => s[b] - s[a]).slice(0, 30);
    const out = {}; keys.forEach(k => out[k] = s[k]); LS.set('xc_phrases27', out);
  }
  async function refreshReplyChips27() {
    const bar = ensureChipsBar27(); if (!bar || !window.currentChat || currentChat.kind !== 'private') { if (bar) bar.innerHTML = ''; return; }
    try {
      const h = await api('/api/messages/private/' + currentChat.id);
      const msgs = (h.messages || []).filter(m => m.type === 'text');
      const last = [...msgs].reverse().find(m => m.from_id !== me.id);
      let chips = [];
      if (last) {
        const rule = REPLY_RULES.find(([re]) => re.test(last.content));
        chips = rule ? rule[1] : ['好的 👌', '收到', '哈哈哈', '我看看'];
      }
      bar.innerHTML = chips.map(c => `<button class="ai27-chip">💬 ${esc(c)}</button>`).join('');
      bar.querySelectorAll('button').forEach(b => b.onclick = () => { const inp = $('msgInput'); inp.value = b.textContent.replace(/^💬 /, ''); inp.focus(); });
    } catch {}
  }
  function refreshInputChips27() {
    const bar = ensureChipsBar27(); if (!bar) return;
    const inp = $('msgInput'); const v = inp.value || '';
    let html = '';
    // 4 表情推荐
    const em = EMOJI_MAP.find(([re]) => re.test(v));
    if (em) html += em[1].map(e => `<button class="ai27-chip" data-emoji="${e}">${e}</button>`).join('');
    // 12 高频短语（输入为空时）
    if (!v) {
      const s = phraseStats27();
      const top = Object.keys(s).sort((a, b) => s[b] - s[a]).slice(0, 3);
      html += top.map(t => `<button class="ai27-chip" data-phrase="${esc(t)}">⚡ ${esc(t)}</button>`).join('');
    }
    if (html) { bar.innerHTML = html; bindChipClicks27(bar); }
    else if (!v) refreshReplyChips27();
  }
  function bindChipClicks27(bar) {
    bar.querySelectorAll('[data-emoji]').forEach(b => b.onclick = () => { const inp = $('msgInput'); inp.value += b.dataset.emoji; inp.focus(); refreshInputChips27(); });
    bar.querySelectorAll('[data-phrase]').forEach(b => b.onclick = () => { const inp = $('msgInput'); inp.value = b.dataset.phrase; inp.focus(); });
  }
  // 15 @ 建议（群聊）
  let atPop27 = null;
  async function handleAt27() {
    const inp = $('msgInput'); if (!inp || !window.currentChat || currentChat.kind !== 'group') { if (atPop27) atPop27.remove(), atPop27 = null; return; }
    const v = inp.value; const at = v.lastIndexOf('@');
    if (at < 0 || /\s/.test(v.slice(at + 1))) { if (atPop27) atPop27.remove(), atPop27 = null; return; }
    const q = v.slice(at + 1).toLowerCase();
    try {
      const d = await api('/api/groups/' + currentChat.id);
      const counts = LS.get('xc_at_counts27', {});
      const members = (d.members || []).filter(m => m.user_id !== me.id && (!q || (m.username || '').toLowerCase().includes(q)))
        .sort((a, b) => (counts[b.user_id] || 0) - (counts[a.user_id] || 0)).slice(0, 6);
      if (!members.length) return;
      if (atPop27) atPop27.remove();
      atPop27 = document.createElement('div'); atPop27.className = 'at27-pop';
      const r = inp.getBoundingClientRect();
      atPop27.style.left = r.left + 'px'; atPop27.style.bottom = (window.innerHeight - r.top + 6) + 'px';
      atPop27.innerHTML = members.map(m => `<div data-uid="${m.user_id}" data-name="${esc(m.username)}"><img src="${avatarUrl(m.avatar, m.username)}">${esc(m.username)}${counts[m.user_id] ? `<span style="color:var(--muted); font-size:12px;">互动 ${counts[m.user_id]}</span>` : ''}</div>`).join('');
      document.body.appendChild(atPop27);
      atPop27.querySelectorAll('div[data-uid]').forEach(el => el.onclick = () => {
        inp.value = v.slice(0, at + 1) + el.dataset.name + ' ';
        const c = LS.get('xc_at_counts27', {}); c[el.dataset.uid] = (c[el.dataset.uid] || 0) + 1; LS.set('xc_at_counts27', c);
        atPop27.remove(); atPop27 = null; inp.focus();
      });
    } catch {}
  }
  const SENSITIVE_OUT_RE = /(我的)?(密码|支付密码|验证码|身份证号?|银行卡号?|卡号)\s*[:：是]?\s*\d{4,}/;
  /* 敏感信息发送守卫（应用内确认版）：原生同步确认框已下线，改为先拦下发送、
     弹应用内确认，用户确认后置一次性放行标记并重发（回车/点发送两条路径都覆盖）。 */
  let guardPass27 = false;
  async function sendGuard27(e) {
    const inp = $('msgInput'); if (!inp) return;
    const v = inp.value || '';
    if (guardPass27) { guardPass27 = false; recordPhrase27(v); return; }
    if (SENSITIVE_OUT_RE.test(v)) {
      e.preventDefault(); e.stopImmediatePropagation();
      const ok = await uiConfirm('你这条消息里好像有密码 / 验证码 / 卡号等敏感信息，确定要发送吗？', { title: '⚠️ 发送提醒', okText: '仍然发送', cancelText: '取消发送', danger: true });
      if (!ok) return;
      guardPass27 = true;
      if (e.type === 'click') { const b = $('btnSend'); if (b) b.click(); }
      else inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      return;
    }
    recordPhrase27(v);
  }
  document.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'msgInput' && e.key === 'Enter' && !e.shiftKey) sendGuard27(e);
  }, true);
  document.addEventListener('click', e => {
    if (e.target && e.target.id === 'btnSend') sendGuard27(e);
  }, true);
  setInterval(() => {
    const inp = $('msgInput');
    if (inp && !inp.dataset.ai27) {
      inp.dataset.ai27 = '1';
      inp.addEventListener('input', () => { refreshInputChips27(); handleAt27(); });
      inp.addEventListener('focus', () => { if (!inp.value) refreshReplyChips27(); });
    }
  }, 1200);
  // 打开会话时刷新回复建议
  const _openChat27 = window.openChat;
  if (typeof _openChat27 === 'function') {
    window.openChat = async function (...args) { const r = await _openChat27(...args); setTimeout(refreshReplyChips27, 350); return r; };
  }

  /* ---------- 2 聊天摘要 ---------- */
  window.openChatSummary27 = async () => {
    if (!window.currentChat) return toast('先进一个会话再摘要');
    const path = currentChat.kind === 'group' ? '/api/messages/group/' + currentChat.id : '/api/messages/private/' + currentChat.id;
    const h = await api(path).catch(() => null);
    if (!h) return toast('记录加载失败');
    const msgs = (h.messages || []).slice(-50).filter(m => m.type === 'text' && m.content);
    const KEY = /(¥|元|钱|转账|红包|明天|今天|周|点|地址|在|会议|开会|截止|交|考试|电话|http|@|！|!)/;
    const scored = msgs.map(m => {
      let s = Math.min(3, m.content.length / 30);
      if (/¥|\d+\s*元|转账|红包/.test(m.content)) s += 3;
      if (TIME_RE.test(m.content)) s += 2;
      if (/http|地址|电话|1\d{10}/.test(m.content)) s += 2;
      if (KEY.test(m.content)) s += 1;
      return { m, s };
    }).sort((a, b) => b.s - a.s).slice(0, 8).sort((a, b) => a.m.id - b.m.id);
    const money = msgs.filter(m => /¥|\d+\s*元/.test(m.content)).length;
    openModal(`<h3>📝 聊天摘要（近 ${msgs.length} 条）</h3>
      <div class="b-meta" style="margin-bottom:8px;">本地规则提炼 · 涉及金钱的消息 ${money} 条</div>
      ${scored.map(({ m }) => `<div class="board-item"><b>${esc(m.username || (m.from_id === me.id ? '我' : '对方'))}</b>：${esc(m.content)}<div class="b-meta">${fmtTime(m.created_at)}</div></div>`).join('') || '<div class="empty-tip">没有可提炼的要点</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  /* ---------- 5 好友推荐 ---------- */
  window.openFriendSuggest27 = async () => {
    const list = await api('/api/f27/ai/friend-suggest').catch(() => []);
    openModal(`<h3>👥 可能认识的人（智能推荐）</h3>
      ${(list || []).map(u => `<div class="board-item" style="display:flex; align-items:center; gap:10px;"><img class="avatar" src="${avatarUrl(u.avatar, u.username)}"><div style="flex:1;"><b>${esc(u.username)}</b><div class="b-meta">${esc((u.reasons || []).join(' · '))} · 匹配分 ${u.score}</div></div><button class="primary small" onclick="suggestAdd27(${u.id})">加好友</button></div>`).join('') || '<div class="empty-tip">暂时没有推荐（多加些好友和群，推荐会更准）</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.suggestAdd27 = async (uid) => {
    const r = await api('/api/friends/request', { method: 'POST', body: { toId: uid, message: '通过智能推荐认识你' } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('好友申请已发送');
  };
  // 通讯录页注入推荐区（存在容器时）
  const fsIv = setInterval(() => {
    const page = $('pageFriends') || $('pageContacts') || document.getElementById('chatListView'); /* fix1300 同 app.js：原容器不存在，推荐区永不显示 */
    if (page && !page.querySelector('.fsug27') && window.me) {
      const div = document.createElement('div'); div.className = 'fsug27';
      div.dataset.xcContactsExtra = '1';
      div.classList.toggle('hidden', typeof currentNav !== 'undefined' && currentNav !== 'friends');
      div.innerHTML = '<div class="group-head">🤖 可能认识的人 <a href="#" onclick="openFriendSuggest27(); return false;" style="float:right;">查看</a></div>';
      const sl1300 = document.getElementById('sideList'); if (sl1300 && page.contains(sl1300)) page.insertBefore(div, sl1300); else page.insertBefore(div, page.firstChild);
    }
  }, 2500);
  setTimeout(() => clearInterval(fsIv), 90000);

  /* ---------- 6 搜索联想 ---------- */
  let gsDrop27 = null;
  setInterval(() => {
    const gs = $('globalSearch');
    if (!gs || gs.dataset.ai27) return;
    gs.dataset.ai27 = '1';
    gs.addEventListener('input', async () => {
      const q = gs.value.trim();
      const d = await api('/api/f27/ai/search-suggest?q=' + encodeURIComponent(q)).catch(() => null);
      if (!d) return;
      const items = [...(d.mine || []).map(x => ({ t: x, tag: '历史' })), ...(d.hot || []).map(x => ({ t: x.replace(/^#/, ''), tag: '热门' }))];
      if (!items.length) { if (gsDrop27) gsDrop27.remove(), gsDrop27 = null; return; }
      if (gsDrop27) gsDrop27.remove();
      gsDrop27 = document.createElement('div'); gsDrop27.className = 'gs27-drop';
      const r = gs.getBoundingClientRect();
      gsDrop27.style.left = r.left + 'px'; gsDrop27.style.top = (r.bottom + 4) + 'px'; gsDrop27.style.width = r.width + 'px';
      gsDrop27.innerHTML = items.map(i => `<div data-q="${esc(i.t)}">${i.tag === '热门' ? '🔥' : '🕘'} ${esc(i.t)} <span style="color:var(--muted); font-size:12px;">${esc(i.tag)}</span></div>`).join('');
      document.body.appendChild(gsDrop27);
      gsDrop27.querySelectorAll('div[data-q]').forEach(el => el.onclick = () => {
        gs.value = el.dataset.q; gsDrop27.remove(); gsDrop27 = null;
        gs.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
    });
    gs.addEventListener('keydown', e => {
      if (e.key === 'Enter' && gs.value.trim()) api('/api/f27/ai/search-log', { method: 'POST', body: { q: gs.value.trim() } }).catch(() => {});
      if (gsDrop27) gsDrop27.remove(), gsDrop27 = null;
    });
    document.addEventListener('click', e => { if (gsDrop27 && e.target !== gs && !gsDrop27.contains(e.target)) { gsDrop27.remove(); gsDrop27 = null; } });
  }, 1500);

  /* ---------- 7 文案助手 ---------- */
  const CAPTIONS = {
    美食: ['今日份快乐，是{kw}给的 🍜', '没有什么是一顿{kw}解决不了的', '干饭人干饭魂，{kw}走起！', '把生活调成自己喜欢的味道 · {kw}', '人间烟火气，最抚凡人心'],
    旅行: ['出发，永远是最有意义的事 ✈️', '把向往的地方，变成走过的路', '山高路远，看世界，也找自己', '今日份风景 · {kw}', '生活不是赶路，是感受路'],
    日常: ['平平淡淡也是甜 ☀️', '记录下这一刻的小确幸', '生活明朗，万物可爱', '慢慢来，好戏都在烟火里', '今天也是元气满满的一天'],
    夜晚: ['夜色温柔，晚安 🌙', '把烦恼留在今天，明天又是新的开始', '月亮慢慢变圆，事事慢慢如愿', '夜里有梦，心里有光', '晚安，这个世界'],
    工作: ['努力的日子，闪闪发光 💪', '把热爱变成事业，把事业做到极致', '今日打卡，稳步前进', '山再高，往上攀总能登顶', '认真生活，认真工作'],
  };
  setInterval(() => {
    const ta = $('momentInput');
    if (!ta || ta.dataset.ai27) return;
    ta.dataset.ai27 = '1';
    const btn = document.createElement('button');
    btn.className = 'ghost small'; btn.textContent = '🤖 文案助手'; btn.style.margin = '6px 0';
    btn.onclick = async () => {
      const kw = await uiPrompt('输入关键词（如：火锅 / 海边），留空随机来一组');
      const hour = new Date().getHours();
      let cat = '日常';
      if (kw && /吃|饭|火锅|奶茶|美食|面/.test(kw)) cat = '美食';
      else if (kw && /山|海|旅行|风景|出去玩/.test(kw)) cat = '旅行';
      else if (kw && /工作|加班|上班|项目/.test(kw)) cat = '工作';
      else if (hour >= 21 || hour < 5) cat = '夜晚';
      const list = CAPTIONS[cat].map(c => c.replace('{kw}', kw || cat));
      openModal(`<h3>🤖 文案助手（${cat}）</h3>
        ${list.map(c => `<div class="board-item" style="cursor:pointer;" onclick="document.querySelector('#momentInput').value=this.textContent; closeModal(); toast('已填入发布框');">${esc(c)}</div>`).join('')}
        <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
    };
    ta.parentElement.insertBefore(btn, ta);
  }, 1500);

  /* ---------- 11 智能省流 ---------- */
  setTimeout(() => {
    try {
      const c = navigator.connection;
      if (c && (c.saveData || /2g/.test(c.effectiveType || '')) && !localStorage.getItem('xc_lite')) {
        localStorage.setItem('xc_lite', '1');
        document.body.classList.add('lite');
        toast('📶 检测到网络较慢，已自动开启省流轻量模式');
      }
    } catch {}
  }, 4000);

  /* ---------- 13 图片智能整理 ---------- */
  window.openPhotoSort27 = async () => {
    const list = await api('/api/moments/user/' + me.id).catch(() => []);
    const imgs = [];
    (list || []).forEach(m => (m.images || []).forEach(src => imgs.push({ src, at: m.created_at })));
    if (!imgs.length) { openModal('<h3>🖼 图片智能整理</h3><div class="empty-tip">你还没有发过带图片的动态</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>'); return; }
    const groups = {};
    imgs.forEach(i => { const k = new Date(i.at).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' }); (groups[k] = groups[k] || []).push(i); });
    openModal(`<h3>🖼 图片智能整理（按月份 + 主色调）</h3>
      <div style="max-height:60vh; overflow-y:auto;">${Object.entries(groups).map(([k, arr]) => `<div class="group-head">${k} · ${arr.length} 张</div><div style="display:flex; flex-wrap:wrap; gap:8px;">${arr.map(i => `<span style="text-align:center;"><img src="${esc(i.src)}" data-color-img style="width:64px; height:64px; object-fit:cover; border-radius:10px;"><div class="icolor27" style="font-size:11px; color:var(--muted);">取色中</div></span>`).join('')}</div>`).join('')}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-color-img]').forEach(img => {
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const cv = document.createElement('canvas'); cv.width = cv.height = 8;
          cv.getContext('2d').drawImage(img, 0, 0, 8, 8);
          const d = cv.getContext('2d').getImageData(0, 0, 8, 8).data;
          let r = 0, g = 0, b = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
          const hex = '#' + [r / n, g / n, b / n].map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
          const label = img.parentElement.querySelector('.icolor27');
          if (label) label.innerHTML = `<span style="display:inline-block; width:10px; height:10px; border-radius:3px; background:${hex}; vertical-align:-1px;"></span> ${hex}`;
        } catch { const l = img.parentElement.querySelector('.icolor27'); if (l) l.textContent = '同源限制'; }
      };
    });
  };

  /* ---------- 14 智能红包建议（红包弹窗出现时注入） ---------- */
  const rpObs = new MutationObserver(async () => {
    const $ = (id) => document.getElementById(id); /* fix182 本作用域无局部 $，此前每次触发抛 $ is not a function */
    const total = $('rpTotal');
    if (!total || total.dataset.ai27) return;
    total.dataset.ai27 = '1';
    let chips = ['5.20', '8.88', '18.88'];
    if (window.currentChat && currentChat.kind === 'group') {
      try {
        const d = await api('/api/groups/' + currentChat.id);
        const n = Math.max(2, (d.members || []).length);
        chips = [(n * 1).toFixed(2), (n * 2).toFixed(2), (n * 5).toFixed(2)];
        const tip = document.createElement('div');
        tip.className = 'b-meta'; tip.textContent = `🤖 智能建议：本群 ${n} 人，按人均 ¥1/¥2/¥5 给你算好了`;
        total.closest('.field') ? total.closest('.field').before(tip) : total.before(tip);
      } catch {}
    }
    const row = document.createElement('div'); row.className = 'row'; row.style.margin = '6px 0';
    row.innerHTML = chips.map(c => `<button class="ghost small" data-rp="${c}">🧧 ¥${c}</button>`).join('');
    total.closest('.field') ? total.closest('.field').after(row) : total.after(row);
    row.querySelectorAll('[data-rp]').forEach(b => b.onclick = () => { total.value = b.dataset.rp; total.dispatchEvent(new Event('input', { bubbles: true })); });
  });
  rpObs.observe(document.body, { childList: true, subtree: true });

  /* ---------- 17 智能勿扰建议 ---------- */
  let nightCount27 = 0, dndSuggested27 = '';
  const dndIv = setInterval(() => {
    if (typeof socket === 'undefined' || !socket || socket._ai27dnd) return;
    socket._ai27dnd = true;
    socket.on('private:new', async () => {
      const h = new Date().getHours();
      if (h < 23 && h >= 7) return;
      const today = new Date().toDateString();
      if (dndSuggested27 === today) return;
      nightCount27++;
      if (nightCount27 >= 8) {
        dndSuggested27 = today;
        if (await uiConfirm('🌙 夜里消息有点多，要开启「勿扰时段（23:00–7:00）」吗？开启后夜间不推送提醒。')) {
          api('/api/f16/dnd', { method: 'POST', body: { on: true, from: 23, to: 7 } }).then(() => toast('🌙 勿扰已开启（23:00–7:00）')).catch(() => {});
        }
      }
    });
  }, 2000);
  setTimeout(() => clearInterval(dndIv), 120000);

  /* ---------- 18 智能回忆 ---------- */
  window.openMemory27 = async () => {
    const d = await api('/api/f27/ai/memory').catch(() => null);
    if (!d) return toast('回忆加载失败');
    openModal(`<h3>🗓 本周回忆</h3>
      <div class="board-item">本周你发了 <b>${d.week_messages}</b> 条消息、送出礼物 <b>¥${(d.week_gift_cents / 100).toFixed(2)}</b></div>
      <h4>本周动态</h4>
      ${(d.week_moments || []).map(m => `<div class="board-item">${esc(m.content || '（图片/视频）')}<div class="b-meta">${fmtTime(m.created_at)} · ❤️ ${m.like_count}</div></div>`).join('') || '<div class="empty-tip">本周还没有动态</div>'}
      <h4>去年同周</h4>
      ${(d.last_year || []).map(m => `<div class="board-item">${esc(m.content || '（图片/视频）')}<div class="b-meta">${fmtTime(m.created_at)}</div></div>`).join('') || '<div class="empty-tip">去年同周暂无动态</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };

  /* ---------- 20 智能小助手 ---------- */
  const FAQ27 = [
    { k: ['点券', '礼物', '直播'], a: '点券在「工具箱 → 点券/收益」里用钱包余额兑换（¥1=10 点券），直播间里点 🎁 就能送礼物。', go: 'openPoints27', t: '打开点券中心' },
    { k: ['开播', '主播'], a: '在「工具箱 → 直播间」输入标题点开播，需要摄像头权限（HTTPS）。主播收益在点券中心提现。', go: 'openLiveList27', t: '打开直播间' },
    { k: ['提现', '收益', '抽成'], a: '主播收益提现默认扣 20% 手续费（后台可调，非税款），在点券中心点「收益提现」，最低 ¥10，要输支付密码。', go: 'openPoints27', t: '去提现' },
    { k: ['视频', '推荐', '作品'], a: '发带视频的公开动态就是发作品；「推荐视频」按你的点赞和完播习惯智能排序，越刷越准。', go: 'openVideoFeed27', t: '刷推荐视频' },
    { k: ['房管', '管理员', '踢人'], a: '主播在「直播间 → 我的房管」任命房管并勾选权限（踢人/禁言/拉黑/删弹幕/置顶）；直播间里点弹幕也能快捷操作。', go: 'openMyMods27', t: '管理房管' },
    { k: ['钱包', '余额'], a: '钱包余额在「我的 → 钱包」查看，所有变动都有账本记录可查。', go: 'openPoints27', t: '看看点券' },
    { k: ['位置', '定位', '附近'], a: '聊天里点 + 可以发送定位；「工具箱 → 附近的人」开启后能看到附近好友（随时可关）。', go: 'openNearby26', t: '附近的人' },
    { k: ['密码', '忘了'], a: '登录密码忘了可以用密保问题找回（登录页入口）；支付密码在钱包设置里改。', go: '', t: '' },
  ];
  window.openAssistant27 = () => {
    openModal(`<h3>🤖 小聊助手（本地智能问答）</h3>
      <div class="row"><input id="asQ27" placeholder="问我功能怎么用，如：怎么开播？" style="flex:1;"><button class="primary" id="asGo27">问</button></div>
      <div id="asA27" style="margin-top:10px;"></div>
      <div class="group-head">大家都在问</div>
      ${FAQ27.slice(0, 6).map((f, i) => `<div class="board-item" style="cursor:pointer;" onclick="askFaq27(${i})">${esc(f.k.join(' / '))} 怎么用？</div>`).join('')}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const ask = (q) => {
      const hit = FAQ27.find(f => f.k.some(k => q.includes(k)));
      $('asA27').innerHTML = hit
        ? `<div class="board-item">${esc(hit.a)}${hit.go ? `<div style="margin-top:8px;"><button class="primary small" onclick="closeModal(); ${hit.go}();">${esc(hit.t)}</button></div>` : ''}</div>`
        : '<div class="empty-tip">这个问题我还在学习中，试试问：开播 / 点券 / 提现 / 房管 / 推荐视频</div>';
    };
    $('asGo27').onclick = () => ask($('asQ27').value.trim());
    window.askFaq27 = i => ask(FAQ27[i].k[0]);
  };
})();

/* ================= 赚钱中心 v2（玻璃重设计 + 提价任务，覆盖 f11 旧入口 openEarnF11） ================= */
(() => {
  const Y = c => '¥' + ((c || 0) / 100).toFixed(2);
  const st = document.createElement('style');
  st.textContent = `
  .earn2-head{border-radius:18px; padding:16px; color:#fff; background:linear-gradient(135deg,#0071e3,#5ea9ff 60%,#7db4e8); box-shadow:0 8px 24px rgba(0,113,227,.28); margin-bottom:12px;}
  .earn2-head .eh-t{font-size:19px; font-weight:800;}
  .earn2-head .eh-s{font-size:12.5px; opacity:.92; margin-top:4px; line-height:1.6;}
  .earn2-head .eh-bal{margin-top:9px; font-size:13px; background:rgba(255,255,255,.18); border:1px solid rgba(255,255,255,.3); display:inline-block; padding:3px 11px; border-radius:99px;}
  .earn2-task{display:flex; align-items:center; gap:11px; background:color-mix(in srgb, var(--panel,#fff) 86%, transparent); -webkit-backdrop-filter:blur(16px) saturate(1.4); backdrop-filter:blur(16px) saturate(1.4); border:1px solid var(--border,#e8e8ec); border-radius:16px; padding:12px 13px; margin-bottom:9px; box-shadow:0 1px 5px rgba(20,30,60,.05);}
  .earn2-task .et-ic{width:40px; height:40px; flex:none; border-radius:13px; display:flex; align-items:center; justify-content:center; background:var(--accent-soft,#e9f2fd); color:var(--accent,#0071e3);}
  .earn2-task .et-main{flex:1; min-width:0;}
  .earn2-task .et-name{font-weight:700; font-size:14.5px;}
  .earn2-task .et-name .et-rw{color:#d97706; font-weight:800; margin-left:5px;}
  .earn2-task .et-desc{font-size:12px; color:var(--muted,#888); margin-top:1px;}
  .earn2-task .et-prog{height:6px; border-radius:99px; background:var(--border,#e8e8ec); overflow:hidden; margin-top:6px;}
  .earn2-task .et-prog i{display:block; height:100%; border-radius:99px; background:linear-gradient(90deg,#5ea9ff,#0071e3); transition:width .4s;}
  .earn2-done{flex:none; display:inline-flex; align-items:center; gap:4px; font-size:12.5px; font-weight:700; color:#177245; background:rgba(23,114,69,.1); border-radius:99px; padding:5px 11px;}
  .earn2-claim{flex:none;}
  .earn2-methods{display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:13px;}
  .earn2-m{border:1px solid var(--border,#e8e8ec); background:color-mix(in srgb, var(--panel,#fff) 86%, transparent); border-radius:14px; padding:10px 2px; font-size:12.5px; font-weight:600; cursor:pointer; color:var(--text,#111); display:flex; flex-direction:column; align-items:center; gap:5px;}
  .earn2-m span{color:var(--accent,#0071e3); display:flex;}`;
  document.head.appendChild(st);
  const ET_ICON = { login: 'sun', checkin: 'calendar', msg3: 'chat', moment: 'image', v2_chat10: 'chat', v2_group5: 'users', v2_moment3: 'image', v2_video5: 'playrect', v2_video20: 'playrect', v2_gb1: 'pencil', v2_chess1: 'grid' };
  window.openEarnCenter27 = async () => {
    openModal(`<h3>赚钱中心</h3><div id="earn2Body"><div class="empty-tip">加载中…</div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    renderEarn2Body();
  };
  // 覆盖旧入口：工具箱/发现页的「赚钱中心」统一进 v2（bundle 顺序 f27 在 f11 之后，赋值生效）
  window.openEarnF11 = window.openEarnCenter27;
  async function renderEarn2Body() {
    const box = $('earn2Body'); if (!box) return;
    const d = await api('/api/f27/earn').catch(() => null);
    if (!d) { box.innerHTML = '<div class="empty-tip">加载失败，关掉重开试试</div>'; return; }
    const doneN = d.tasks.filter(t => t.claimed).length;
    const totalToday = d.tasks.reduce((s, t) => s + (t.claimed ? t.reward : 0), 0);
    const methodBtn = (icon, label, fn) => `<button class="earn2-m" onclick="${fn}"><span>${ic20(icon, 19)}</span>${label}</button>`;
    box.innerHTML = `
      <div class="earn2-head">
        <div class="eh-t">做任务，赚零钱</div>
        <div class="eh-s">奖励直接打进钱包余额 · 今日已完成 ${doneN}/${d.tasks.length} 个任务 · 已赚 ${Y(totalToday)} · 每天 0 点刷新</div>
        <span class="eh-bal">钱包余额 ${Y(d.wallet_cents)}</span>
      </div>
      <div class="earn2-methods">
        ${methodBtn('wrench', '任务市场', "typeof openJobsF11==='function'&&openJobsF11()")}
        ${methodBtn('bag', '二手闲置', "typeof openIdleF11==='function'&&openIdleF11()")}
        ${methodBtn('sparkles', '答题赚钱', "typeof openQuizF11==='function'&&openQuizF11()")}
        ${methodBtn('tv', '看广告', "typeof openAdF11==='function'&&openAdF11()")}
      </div>
      ${d.tasks.map(t => `<div class="earn2-task">
        <span class="et-ic">${ic20(ET_ICON[t.key] || 'star', 19)}</span>
        <div class="et-main">
          <div class="et-name">${esc(t.name)}<span class="et-rw">+${Y(t.reward)}</span></div>
          <div class="et-desc">${esc(t.desc)} · 进度 ${t.progress}/${t.need}</div>
          <div class="et-prog"><i style="width:${t.need ? Math.min(100, Math.round(t.progress / t.need * 100)) : 0}%"></i></div>
        </div>
        ${t.claimed ? '<span class="earn2-done">' + ic20('check', 12) + ' 已领取</span>'
          : `<button class="primary small earn2-claim" ${t.progress >= t.need ? '' : 'disabled style="opacity:.45;"'} data-xcarg1="${esc(t.key)}" onclick="claimTask27(this.dataset.xcarg1, this)">${t.progress >= t.need ? '领取' : '未完成'}</button>`}
      </div>`).join('')}
      <div class="b-meta" style="line-height:1.7;">答题（全对 +¥0.60）与看广告（+¥0.25）的奖励在完成时自动到账，不用回这里领；任务市场/二手闲置的赏金走托管结算。</div>`;
  }
  window.renderEarn2Body = renderEarn2Body;
  window.claimTask27 = async (key, btn) => {
    const r = await api('/api/f27/earn/claim', { method: 'POST', body: { task_key: key } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    toast('💰 +' + Y(r.reward_cents) + ' 已到账');
    // 本页即时翻牌：按钮当场变「已领取」，不重开弹窗、不刷新整页（全站领取口径）
    if (btn) { const s = document.createElement('span'); s.className = 'earn2-done'; s.innerHTML = ic20('check', 12) + ' 已领取'; btn.replaceWith(s); }
  };
})();
