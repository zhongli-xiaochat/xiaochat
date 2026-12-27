/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 个性装扮商城（重做）：深色底一线商城形态——顶栏/品类横滑 tab/风格 chips/瀑布流卡片/SVIP 横幅。
   内容全部原创款（/api/dressup），购买走支付密码盘（服务端强制验密），SVIP/活动款免费领。
   生效层在本文件后半：主题/气泡/挂件/字体/名片/进群/输入/背景/头像/铃声/浮屏逐品类接聊天界面。
   入口：覆盖 openDress30（发现页/我的页/设置既有入口直达新商城），旧等级报告/存储清理不受影响。 */
(function () {
  'use strict';
  const $id = id => document.getElementById(id);
  const yuan = c => '¥' + (Number(c || 0) / 100).toFixed(Number(c || 0) % 100 ? 2 : 0);
  const TABS = [
    ['recommend', '推荐'], ['inspiration', '搭配灵感'], ['theme', '主题'], ['bubble', '聊天气泡'],
    ['pendant', '头像挂件'], ['font', '字体'], ['card', '名片'], ['entrance', '进群特效'],
    ['typing', '输入状态'], ['chatbg', '聊天背景'], ['avatar', '个性头像'], ['ringtone', '来电铃声'],
    ['float', '浮屏'], ['diy', 'DIY装扮'],
  ];
  const CAT_NAME = Object.fromEntries(TABS);
  const CHIPS = [['', '更多推荐'], ['bamboo', '竹绿'], ['vermilion', '朱红'], ['cute', '软萌可爱'],
    ['couple', '情侣'], ['guofeng', '国风'], ['sakura', '樱粉']];
  const S = { tab: 'recommend', style: '', q: '', items: [], combos: null, mine: null, isSvip: false, vipUntil: 0, loaded: false };

  const style = document.createElement('style');
  style.textContent = `
  .dm-layer{position:fixed;inset:0;z-index:295;background:#141414;color:#f2f3f7;overflow-y:auto;overscroll-behavior:contain}
  .dm-layer.hidden{display:none}
  .dm-head{position:sticky;top:0;z-index:8;background:#141414;padding:calc(10px + env(safe-area-inset-top)) 12px 0}
  .dm-head-row{display:flex;align-items:center;gap:8px;min-height:44px}
  .dm-back{width:38px;height:38px;flex:0 0 38px;border:none;border-radius:50%;background:#23242d;color:#fff;font-size:22px;cursor:pointer}
  .dm-title{flex:1;font-size:19px;font-weight:800;text-align:center;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dm-icon-btn{width:38px;height:38px;flex:0 0 38px;border:none;border-radius:50%;background:transparent;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}
  .dm-mine{flex:0 0 auto;border:none;background:transparent;color:#f5c86b;font-size:14px;font-weight:700;cursor:pointer;padding:10px 2px;white-space:nowrap}
  .dm-search{display:none;padding:4px 2px 10px}
  .dm-search.on{display:block}
  .dm-search input{width:100%;box-sizing:border-box;background:#23242d;border:1px solid #33343f;border-radius:99px;color:#fff;padding:11px 16px;font-size:15px;outline:none}
  .dm-search input::placeholder{color:#8b8e9c}
  .dm-tabs{display:flex;gap:20px;overflow-x:auto;padding:8px 4px 0;scrollbar-width:none}
  .dm-tabs::-webkit-scrollbar,.dm-chips::-webkit-scrollbar{display:none}
  .dm-tabs button{flex:0 0 auto;background:none;border:none;color:#a7aab8;font-size:15.5px;font-weight:600;padding:8px 1px 10px;cursor:pointer;position:relative}
  .dm-tabs button.on{color:#fff;font-weight:800}
  .dm-tabs button.on::after{content:'';position:absolute;left:18%;right:18%;bottom:2px;height:3px;border-radius:99px;background:#f5c86b}
  .dm-chips{display:flex;gap:9px;overflow-x:auto;padding:10px 12px 2px;scrollbar-width:none}
  .dm-chips button{flex:0 0 auto;background:#2b2b2b;border:1px solid #333;color:#fff;border-radius:9px;padding:7px 15px;font-size:13.5px;cursor:pointer}
  .dm-chips button.on{background:#fff;border-color:#fff;color:#111;font-weight:700}
  .dm-body{padding:12px 12px calc(96px + env(safe-area-inset-bottom));max-width:760px;margin:0 auto;box-sizing:border-box}
  .dm-water{columns:2;column-gap:11px}
  @media(min-width:640px){.dm-water{columns:3}}
  .dm-card{content-visibility:auto;contain-intrinsic-size:auto 220px;break-inside:avoid;margin:0 0 11px;background:#1f1f1f;border:1px solid #2c2c2c;border-radius:16px;overflow:hidden;cursor:pointer;position:relative}
  .dm-card.is-on{border-color:#f5c86b;box-shadow:0 0 0 1px #f5c86b inset}
  .dm-prev{position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#242424;border-radius:14px;margin:7px 7px 0}
  .dm-prev img.main{width:100%;height:100%;object-fit:cover;display:block}
  .dm-prev.tall{aspect-ratio:3/4}.dm-prev.mid{aspect-ratio:1/1}.dm-prev.wide{aspect-ratio:4/3}
  .dm-state{position:absolute;top:8px;right:8px;z-index:3;font-size:10.5px;font-weight:700;padding:3px 9px;border-radius:99px;background:rgba(18,19,24,.72);color:#e8eaf2}
  .dm-state.on{background:#f5c86b;color:#3a2a05}
  .dm-info{padding:10px 11px 11px}
  .dm-name{font-size:14.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dm-sub{font-size:11.5px;color:#8b8e9c;margin-top:2px}
  .dm-price-row{display:flex;align-items:center;gap:6px;margin-top:7px;flex-wrap:wrap}
  .dm-price{color:#fff;font-weight:800;font-size:15px}
  .dm-price.free{color:#4ade80}
  .dm-tag{font-size:11.5px;font-weight:700;color:#ff8a1e}
  .dm-tag.act{color:#9a9a9a;font-weight:500}
  .dm-act{margin-left:auto;border:none;border-radius:99px;padding:6px 14px;font-size:12.5px;font-weight:700;cursor:pointer;background:#f5c86b;color:#3a2a05}
  .dm-act.ghost{background:#2c2e3a;color:#e8eaf2}
  .dm-act.done{background:#2c2e3a;color:#8b8e9c}
  .dm-bub-demo{max-width:82%;padding:9px 13px;font-size:13.5px;line-height:1.45;position:relative;word-break:break-all}
  .dm-pendant-stage{position:relative;width:78px;height:78px}
  .dm-pendant-stage img.av{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
  .dm-pendant-stage img.frame{position:absolute;inset:-7%;width:114%;height:114%;pointer-events:none}
  .dm-font-demo{font-size:19px;text-align:center;padding:8px}
  .dm-enter-demo{max-width:92%;border-radius:99px;padding:8px 16px;font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:dmEnter 2.6s ease-in-out infinite}
  @keyframes dmEnter{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-3px) scale(1.03)}}
  .dm-typing-demo{font-size:14px;color:#e8eaf2;text-align:center;padding:8px}
  .dm-dots i{display:inline-block;width:5px;height:5px;border-radius:50%;background:#f5c86b;margin-left:3px;animation:dmDot 1.2s infinite}
  .dm-dots i:nth-child(2){animation-delay:.18s}.dm-dots i:nth-child(3){animation-delay:.36s}
  @keyframes dmDot{0%,60%,100%{transform:translateY(0);opacity:.45}30%{transform:translateY(-4px);opacity:1}}
  .dm-ring-demo{text-align:center;padding:10px}
  .dm-ring-demo .note{font-size:34px;color:#f5c86b;line-height:1}
  .dm-try{margin-top:8px;border:1px solid #3a3c4a;background:#23242d;color:#f5c86b;border-radius:99px;padding:6px 16px;font-size:12.5px;font-weight:700;cursor:pointer}
  .dm-svip-bar{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9;max-width:736px;margin:0 auto;
    background:linear-gradient(90deg,#3a2f14,#6b5316 55%,#3a2f14);border:1px solid rgba(245,200,107,.55);border-radius:16px;
    padding:12px 16px;display:flex;align-items:center;gap:12px;cursor:pointer;box-shadow:0 10px 30px rgba(0,0,0,.45);box-sizing:border-box}
  .dm-svip-bar .t{flex:1;min-width:0}
  .dm-svip-bar .t b{color:#ffe9b8;font-size:15px;display:block}
  .dm-svip-bar .t span{color:#e6d5a8;font-size:12px}
  .dm-svip-bar .go{flex:0 0 auto;background:#f5c86b;color:#3a2a05;font-weight:800;border-radius:99px;padding:9px 18px;font-size:13.5px}
  .dm-cat-badge{position:absolute;top:8px;left:8px;z-index:3;font-size:10px;padding:3px 8px;border-radius:6px;background:rgba(70,70,70,.88);color:#eee}
  .dm-row-sec{margin:4px 0 16px}
  .dm-row-title{font-size:16.5px;font-weight:800;margin:14px 2px 10px;cursor:pointer}
  .dm-row-title span{color:#9a9a9a;font-weight:600}
  .dm-hrow{display:flex;gap:10px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
  .dm-hrow::-webkit-scrollbar{display:none}
  .dm-hrow .dm-card{flex:0 0 132px;margin:0}
  .dm-empty{text-align:center;color:#8b8e9c;padding:52px 20px;font-size:14px;line-height:1.8}
  .dm-sec{font-size:16px;font-weight:800;margin:18px 2px 10px}
  .dm-sec:first-child{margin-top:2px}
  .dm-combo{background:#1d1f27;border:1px solid #2a2c37;border-radius:18px;padding:13px;margin-bottom:12px}
  .dm-combo-imgs{display:grid;grid-template-columns:1.5fr 1fr 1fr;gap:8px}
  .dm-combo-imgs .cell{border-radius:12px;overflow:hidden;background:#262833;aspect-ratio:1/1;display:flex;align-items:center;justify-content:center}
  .dm-combo-imgs .cell:first-child{aspect-ratio:auto}
  .dm-combo-imgs img{width:100%;height:100%;object-fit:cover;display:block}
  .dm-diy-grid{display:grid;grid-template-columns:1fr 1fr;gap:11px}
  .dm-diy-card{background:#1d1f27;border:1.5px dashed #3a3c4a;border-radius:16px;padding:22px 14px;text-align:center;cursor:pointer}
  .dm-diy-card b{display:block;font-size:15px;margin:8px 0 4px}
  .dm-diy-card span{font-size:12px;color:#8b8e9c;line-height:1.6}
  .dm-sheet-mask{position:fixed;inset:0;z-index:320;background:rgba(0,0,0,.62);display:flex;align-items:flex-end;justify-content:center}
  .dm-sheet{background:#1b1c24;color:#f2f3f7;width:100%;max-width:560px;max-height:92vh;overflow-y:auto;border-radius:22px 22px 0 0;padding:16px 16px calc(20px + env(safe-area-inset-bottom));box-sizing:border-box}
  @media(min-width:640px){.dm-sheet-mask{align-items:center}.dm-sheet{border-radius:22px}}
  .dm-sheet h3{margin:2px 0 4px;font-size:19px}
  .dm-mock{border-radius:16px;overflow:hidden;background:#262833;background-size:cover;background-position:center;padding:16px 14px;margin:12px 0;position:relative;min-height:150px;box-sizing:border-box}
  .dm-mock-row{display:flex;align-items:flex-end;gap:8px;margin-top:10px;position:relative;z-index:2}
  .dm-mock-row.me{flex-direction:row-reverse}
  .dm-mock-av{position:relative;width:34px;height:34px;flex:0 0 34px}
  .dm-mock-av img.av{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
  .dm-mock-av img.frame{position:absolute;inset:-8%;width:116%;height:116%;pointer-events:none}
  .dm-mock-bub{max-width:72%;padding:8px 12px;border-radius:15px 15px 15px 5px;background:#fff;color:#222;font-size:13.5px;line-height:1.5}
  .dm-mock-row.me .dm-mock-bub{border-radius:15px 15px 5px 15px;background:#95ec69}
  .dm-sheet-btns{display:flex;gap:10px;margin-top:14px}
  .dm-sheet-btns button{flex:1;border:none;border-radius:13px;padding:14px;font-size:15px;font-weight:800;cursor:pointer}
  .dm-sheet-btns .primary{background:#f5c86b;color:#3a2a05}
  .dm-sheet-btns .ghost{background:#2c2e3a;color:#e8eaf2}
  .dm-big-img{width:100%;border-radius:16px;display:block;max-height:46vh;object-fit:cover;background:#262833}
  /* ---- 生效层 ---- */
  .dm-float-sticker{position:absolute;right:10px;bottom:86px;width:74px;height:74px;object-fit:contain;z-index:3;pointer-events:none;animation:dmFloat 3.4s ease-in-out infinite;filter:drop-shadow(0 6px 14px rgba(0,0,0,.25))}
  .dm-float-sticker.left{right:auto;left:10px}
  @keyframes dmFloat{0%,100%{transform:translateY(0) rotate(-2deg)}50%{transform:translateY(-9px) rotate(2deg)}}
  .dm-enter-banner{margin:10px auto;width:fit-content;max-width:90%;text-align:center;border-radius:99px;padding:8px 20px;font-size:13.5px;font-weight:700;animation:dmEnterIn .5s cubic-bezier(.2,1.4,.4,1);transition:opacity .55s;position:relative;z-index:2}
  .dm-enter-banner.fade{opacity:0}
  @keyframes dmEnterIn{from{transform:translateY(-14px) scale(.88);opacity:0}to{transform:none;opacity:1}}
  .dm-av-wrap{position:relative;display:inline-block;flex:0 0 auto;line-height:0}
  .dm-av-wrap img.frame{position:absolute;inset:-9%;width:118%;height:118%;pointer-events:none}
  `;
  document.head.appendChild(style);

  function layer() {
    let el = $id('dressupMall');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dressupMall';
      el.className = 'dm-layer hidden';
      el.innerHTML = `
        <div class="dm-head">
          <div class="dm-head-row">
            <button class="dm-back" aria-label="返回" onclick="closeDressupMall()">‹</button>
            <div class="dm-title">个性装扮</div>
            <button class="dm-icon-btn" aria-label="搜索" onclick="dmToggleSearch()">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6"/></svg>
            </button>
            <button class="dm-mine" onclick="dmTab('mine')">我的装扮</button>
          </div>
          <div class="dm-search" id="dmSearch"><input id="dmSearchInput" placeholder="搜装扮名称，如：樱花 / 主题" oninput="dmSearch(this.value)"></div>
          <div class="dm-tabs" id="dmTabs"></div>
        </div>
        <div class="dm-chips" id="dmChips"></div>
        <div class="dm-body" id="dmBody"></div>
        <div class="dm-svip-bar" id="dmSvipBar" onclick="dmGoSvip()"></div>`;
      document.body.appendChild(el);
    }
    return el;
  }
  window.closeDressupMall = () => layer().classList.add('hidden');
  window.dmToggleSearch = () => {
    const s = $id('dmSearch');
    s.classList.toggle('on');
    if (s.classList.contains('on')) $id('dmSearchInput').focus();
    else if (S.q) { S.q = ''; $id('dmSearchInput').value = ''; renderBody(); }
  };
  window.dmSearch = v => { S.q = String(v || '').trim(); renderBody(); };
  window.dmGoSvip = () => {
    closeDressupMall();
    if (typeof openMembership === 'function') openMembership();
    else if (typeof openSvipF14 === 'function') openSvipF14();
  };

  async function loadAll(force) {
    if (S.loaded && !force) return;
    const d = await api('/api/dressup/items');
    S.items = d.items || [];
    S.isSvip = !!d.is_svip;
    S.vipUntil = d.vip_until || 0;
    S.loaded = true;
  }
  window.openDressupMall = async tab => {
    S.tab = tab || 'recommend';
    layer().classList.remove('hidden');
    renderChrome();
    if (!S.loaded && $id('dmBody')) $id('dmBody').innerHTML = '<div class="dm-empty">装扮加载中…</div>';
    try {
      await loadAll(false);
      if (S.tab === 'inspiration') await loadCombos();
      if (S.tab === 'mine') await loadMine();
    } catch (e) { toast(e.message || '加载失败'); }
    renderChrome();
    renderBody();
  };
  /* 既有入口（发现页/我的页/设置/工具箱）统一进新商城 */
  window.openDress30 = window.openDressupMall;

  function renderChrome() {
    if (!$id('dmTabs') || !$id('dmChips') || !$id('dmSvipBar')) return; /* 层已退出时异步回写不报错 */
    $id('dmTabs').innerHTML = TABS.map(([k, n]) =>
      `<button class="${S.tab === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="dmTab(this.dataset.xcarg1)">${n}</button>`).join('');
    const showChips = !['inspiration', 'diy', 'mine'].includes(S.tab);
    $id('dmChips').style.display = showChips ? '' : 'none';
    $id('dmChips').innerHTML = CHIPS.map(([k, n]) =>
      `<button class="${S.style === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="dmStyle(this.dataset.xcarg1)">${n}</button>`).join('');
    const until = S.vipUntil ? new Date(S.vipUntil).toLocaleDateString() : '';
    const crown = '<svg width="26" height="26" viewBox="0 0 24 24" fill="#ffe9b8" aria-hidden="true"><path d="m3 7 4.2 4L12 5l4.8 6L21 7l-1.6 10H4.6L3 7Z"/><rect x="4.6" y="18.4" width="14.8" height="1.8" rx=".9"/></svg>';
    const expired = !S.isSvip && S.vipUntil && S.vipUntil <= Date.now();
    $id('dmSvipBar').innerHTML = S.isSvip
      ? `${crown}<div class="t"><b>SVIP全场装扮免费用</b><span>已开通${until ? ' · 有效期至 ' + until : ''}，喜欢的直接领</span></div><span class="go">续费</span>`
      : expired
        ? `${crown}<div class="t"><b>续费SVIP恢复全场免费权益</b><span>主题 / 气泡 / 挂件 / 字体等 100+ 款任意领</span></div><span class="go">立即续费</span>`
        : `${crown}<div class="t"><b>开通SVIP全场装扮免费用</b><span>主题 / 气泡 / 挂件 / 字体等 100+ 款任意领</span></div><span class="go">立即开通</span>`;
  }
  window.dmTab = async tab => {
    S.tab = tab;
    renderChrome();
    try {
      if (tab === 'inspiration' && !S.combos) { if ($id('dmBody')) $id('dmBody').innerHTML = '<div class="dm-empty">搭配加载中…</div>'; await loadCombos(); }
      if (tab === 'mine') { if ($id('dmBody')) $id('dmBody').innerHTML = '<div class="dm-empty">加载中…</div>'; await loadMine(); }
    } catch (e) { toast(e.message || '加载失败'); }
    renderBody();
    if (layer()) layer().scrollTop = 0;
  };
  window.dmStyle = k => { S.style = k; renderChrome(); renderBody(); };
  window.dmSectionGo = (tab, style) => { S.tab = tab; S.style = style || ''; renderChrome(); renderBody(); layer().scrollTop = 0; };
  async function loadCombos() {
    const d = await api('/api/dressup/inspiration');
    S.combos = d.combos || [];
    S.isSvip = !!d.is_svip;
  }
  async function loadMine() {
    S.mine = await api('/api/dressup/mine');
    S.isSvip = !!S.mine.is_svip;
  }

  /* ---------- 卡片预览（逐品类） ---------- */
  function myAvatar() { return (typeof me !== 'undefined' && me) ? avatarUrl(me.avatar, me.username) : avatarUrl('', '我'); }
  function previewHtml(it, big) {
    const m = it.meta || {};
    const p = m.palette || {};
    switch (it.category) {
      case 'bubble':
        return `<div class="dm-bub-demo" style="background:linear-gradient(135deg,${esc(m.bg2 || '#fff')},${esc(m.bg || '#eee')});color:${esc(m.text || '#222')};border:1.5px solid ${esc(m.border || '#ccc')};border-radius:${Number(m.radius) || 16}px ${Math.max(4, (Number(m.radius) || 16) / 3)}px ${Number(m.radius) || 16}px ${Number(m.radius) || 16}px">大家好！</div>`;
      case 'pendant':
        return `<div class="dm-pendant-stage"><img class="av" src="${esc(myAvatar())}" alt=""><img class="frame" src="${esc(it.image)}" alt=""></div>`;
      case 'font': {
        const c = m.css || {};
        const st = c.gradient
          ? `background-image:${esc(c.gradient)};-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:${c.weight || 700}`
          : `color:${esc(c.color || '#fff')};font-weight:${c.weight || 600};${c.family ? 'font-family:' + esc(c.family) + ';' : ''}`;
        return `<div class="dm-font-demo" style="${st}">小聊字体 Aa<br><span style="font-size:13px">你好呀，今天也要开心</span></div>`;
      }
      case 'entrance':
        return `<div class="dm-enter-demo" style="background:${esc(m.bg || '#333')};color:${esc(m.color || '#fff')};border:1px solid ${esc(m.border || '#555')}">✦ ${esc((typeof me !== 'undefined' && me && me.username) || '我')} ${esc(m.text || '闪亮登场')}</div>`;
      case 'typing':
        return `<div class="dm-typing-demo">${esc(m.text || '正在输入…')}<span class="dm-dots"><i></i><i></i><i></i></span></div>`;
      case 'ringtone':
        return `<div class="dm-ring-demo"><div class="note">♪</div><button class="dm-try" onclick="event.stopPropagation();dmTryRing(${it.id})">▶ 试听铃声</button></div>`;
      case 'float':
        return `<img class="main" style="object-fit:contain;padding:14px;box-sizing:border-box;background:linear-gradient(160deg,${esc(p.bg || '#2a2c37')},#262833)" src="${esc(it.image)}" alt="${esc(it.name)}" loading="lazy" decoding="async" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.outerHTML='<span style=\'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;color:#9aa3b2;font-size:12px;background:linear-gradient(160deg,#2a2c37,#1d1f27)\'>图片加载失败</span>'}">`;
      case 'avatar':
        return `<img src="${esc(it.image)}" alt="${esc(it.name)}" loading="lazy" style="width:96px;height:96px;border-radius:50%;object-fit:cover;display:block" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.outerHTML='<span style=\'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;color:#9aa3b2;font-size:12px;background:linear-gradient(160deg,#2a2c37,#1d1f27)\'>图片加载失败</span>'}">`;
      default:
        return `<img class="main" src="${esc(it.image)}" alt="${esc(it.name)}" loading="lazy" decoding="async" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.outerHTML='<span style=\'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;color:#9aa3b2;font-size:12px;background:linear-gradient(160deg,#2a2c37,#1d1f27)\'>图片加载失败</span>'}">`;
    }
  }
  function prevClass(it, idx) {
    if (['theme', 'chatbg', 'card'].includes(it.category)) return 'tall';
    if (it.category === 'avatar' || it.category === 'pendant') return 'mid';
    return 'wide';
  }
  function priceHtml(it) {
    if (it.is_activity) return `<span class="dm-price">${yuan(it.price)}</span><span class="dm-tag act">活动</span>`;
    if (S.isSvip && it.svip_free) return `<span class="dm-price">${yuan(it.price)}</span><span class="dm-tag">SVIP免费</span>`;
    return `<span class="dm-price">${yuan(it.price)}</span>${it.svip_free ? '<span class="dm-tag">SVIP免费</span>' : ''}`;
  }
  function actBtn(it) {
    if (it.equipped) return `<button class="dm-act done" onclick="event.stopPropagation();dmUnequip(${it.id})">已装备</button>`;
    if (it.owned) return `<button class="dm-act ghost" onclick="event.stopPropagation();dmEquip(${it.id})">装备</button>`;
    const free = it.effective_price === 0 || it.is_activity || (S.isSvip && it.svip_free);
    return `<button class="dm-act" onclick="event.stopPropagation();dmBuy(${it.id})">${free ? '免费领' : '购买'}</button>`;
  }
  function cardHtml(it, idx) {
    const showBadge = S.tab === 'recommend' && !S.q;
    return `<div class="dm-card${it.equipped ? ' is-on' : ''}" onclick="dmDetail(${it.id})">
      ${showBadge ? `<span class="dm-cat-badge">${esc(it.category_name || CAT_NAME[it.category] || '')}</span>` : ''}
      ${it.equipped ? '<span class="dm-state on">已装备</span>' : it.owned ? '<span class="dm-state">已拥有</span>' : ''}
      <div class="dm-prev ${prevClass(it, idx)}">${previewHtml(it)}</div>
      <div class="dm-info">
        <div class="dm-name">${esc(it.name)}</div>
        <div class="dm-sub">${esc(it.category_name || CAT_NAME[it.category] || '')}${it.style_name ? ' · ' + esc(it.style_name) : ''}</div>
        <div class="dm-price-row">${priceHtml(it)}${actBtn(it)}</div>
      </div>
    </div>`;
  }
  function filteredItems() {
    let list = S.items.slice();
    if (S.tab !== 'recommend') list = list.filter(i => i.category === S.tab);
    if (S.style) list = list.filter(i => i.style === S.style);
    if (S.q) list = list.filter(i => i.name.includes(S.q) || (i.category_name || '').includes(S.q));
    return list;
  }
  /* (v1.10) 瀑布流分块：首块 36 张，其余滚动接近底部逐块追加（推荐页原一次 ~150 张全量 DOM） */
  const DM_CHUNK = 36;
  let dmRest = [];
  function waterHtml(list) {
    dmRest = list.slice(DM_CHUNK);
    return `<div class="dm-water">${list.slice(0, DM_CHUNK).map(cardHtml).join('')}</div>`
      + (dmRest.length ? '<div class="xc-list-sentinel" id="dmSentinel" aria-hidden="true"></div>' : '');
  }
  function bindDmSentinel() {
    const sentinel = $id('dmSentinel');
    if (!sentinel) return;
    const more = () => {
      const water = sentinel.previousElementSibling;
      if (water) water.insertAdjacentHTML('beforeend', dmRest.splice(0, DM_CHUNK).map(cardHtml).join(''));
      if (!dmRest.length) sentinel.remove();
    };
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); },
        { root: layer(), rootMargin: '800px' });
      io.observe(sentinel);
    } else { sentinel.textContent = '继续下拉加载更多'; sentinel.onclick = more; }
  }
  function renderBody() {
    const body = $id('dmBody');
    if (!body) return;
    if (S.tab === 'inspiration') return renderCombos(body);
    if (S.tab === 'diy') return renderDiy(body);
    if (S.tab === 'mine') return renderMine(body);
    const list = filteredItems();
    if (!list.length) {
      body.innerHTML = `<div class="dm-empty">没有找到符合条件的装扮<br>换个风格或关键词试试</div>`;
      return;
    }
    if (S.tab === 'recommend' && !S.style && !S.q) {
      const sections = [];
      const styleNames = { cute: '软萌可爱', sakura: '樱粉', guofeng: '国风', bamboo: '竹绿', vermilion: '朱红', couple: '情侣' };
      for (const [sk, sn] of Object.entries(styleNames)) {
        const rows = S.items.filter(i => i.style === sk);
        if (rows.length >= 4) sections.push({ title: sn + '装扮', tab: 'recommend', style: sk, rows: rows.slice(0, 10) });
      }
      for (const [ck, cn] of [['bubble', '聊天气泡'], ['theme', '主题'], ['pendant', '头像挂件'], ['card', '名片']]) {
        const rows = S.items.filter(i => i.category === ck);
        if (rows.length >= 4) sections.push({ title: cn, tab: ck, style: '', rows: rows.slice(0, 10) });
      }
      const secHtml = sections.slice(0, 5).map(sec => `
        <div class="dm-row-sec">
          <div class="dm-row-title" data-xcarg1="${esc(sec.tab)}" data-xcarg2="${esc(sec.style)}" onclick="dmSectionGo(this.dataset.xcarg1,this.dataset.xcarg2)">${esc(sec.title)} <span>&gt;</span></div>
          <div class="dm-hrow">${sec.rows.map(cardHtml).join('')}</div>
        </div>`).join('');
      body.innerHTML = secHtml + `<div class="dm-row-title">全部推荐</div>` + waterHtml(list);
      bindDmSentinel();
      return;
    }
    body.innerHTML = waterHtml(list);
    bindDmSentinel();
  }
  function renderCombos(body) {
    const combos = (S.combos || []).filter(c => !S.q || c.name.includes(S.q));
    body.innerHTML = combos.length ? combos.map((c, ci) => `
      <div class="dm-combo">
        <div class="dm-combo-imgs">
          <div class="cell"><img src="${esc(c.items[0].image)}" alt="" loading="lazy" decoding="async" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.outerHTML='<span style=\'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;color:#9aa3b2;font-size:12px;background:linear-gradient(160deg,#2a2c37,#1d1f27)\'>图片加载失败</span>'}"></div>
          <div class="cell">${previewHtml(c.items[1])}</div>
          <div class="cell">${previewHtml(c.items[2])}</div>
        </div>
        <div class="dm-info" style="padding:11px 2px 0">
          <div class="dm-name">${esc(c.name)}</div>
          <div class="dm-sub">主题「${esc(c.items[0].name)}」+ 气泡「${esc(c.items[1].name)}」+ 挂件「${esc(c.items[2].name)}」${c.style_name ? ' · ' + esc(c.style_name) : ''}</div>
          <div class="dm-price-row">
            ${c.all_owned ? '<span class="dm-price free">整套已拥有</span>'
              : c.effective_total === 0 ? '<span class="dm-price free">SVIP / 活动免费整套领</span>'
              : `<span class="dm-price">${yuan(c.effective_total)}</span><span class="dm-tag">整套价</span>`}
            <button class="dm-act" onclick="dmBuyCombo(${ci})">${c.all_owned ? '一键装备整套' : '一键整套' + (c.effective_total === 0 ? '领取' : '购买')}</button>
          </div>
        </div>
      </div>`).join('')
      : '<div class="dm-empty">搭配灵感加载中…</div>';
  }
  function renderMine(body) {
    const groups = (S.mine && S.mine.groups) || {};
    const cats = Object.keys(groups);
    if (!cats.length) {
      body.innerHTML = '<div class="dm-empty">还没有装扮<br>去推荐页挑一套喜欢的，SVIP 全场免费领</div>';
      return;
    }
    body.innerHTML = cats.map(cat => `
      <div class="dm-sec">${esc(CAT_NAME[cat] || cat)}</div>
      <div class="dm-water">${groups[cat].map(cardHtml).join('')}</div>`).join('');
  }
  function renderDiy(body) {
    body.innerHTML = `
      <div class="dm-sec">DIY装扮</div>
      <p style="color:#a7aab8;font-size:13.5px;line-height:1.8;margin:0 2px 14px">上传你自己的图片做聊天背景或头像，装备后换设备也会同步。图片只对你自己生效。</p>
      <div class="dm-diy-grid">
        <div class="dm-diy-card" onclick="dmDiyPick('chatbg')">
          <div style="font-size:34px;color:#f5c86b">▦</div><b>DIY 聊天背景</b><span>上传图片<br>设为聊天页底图</span>
        </div>
        <div class="dm-diy-card" onclick="dmDiyPick('avatar')">
          <div style="font-size:34px;color:#f5c86b">◎</div><b>DIY 头像</b><span>上传图片<br>一键换成头像</span>
        </div>
      </div>
      <input type="file" id="dmDiyFile" accept="image/*" hidden>
      <div class="dm-sec">我做过的 DIY</div>
      <div id="dmDiyMine"><div class="dm-empty" style="padding:24px">加载中…</div></div>`;
    loadMine().then(() => {
      const box = $id('dmDiyMine');
      if (!box) return;
      const diy = [];
      const groups = (S.mine && S.mine.groups) || {};
      for (const cat of ['chatbg', 'avatar']) (groups[cat] || []).filter(i => i.meta && i.meta.diy).forEach(i => diy.push(i));
      box.innerHTML = diy.length
        ? `<div class="dm-water">${diy.map(cardHtml).join('')}</div>`
        : '<div class="dm-empty" style="padding:24px">还没有 DIY 装扮，上传一张试试</div>';
    }).catch(() => {});
  }
  window.dmDiyPick = kind => {
    const input = $id('dmDiyFile');
    input.onchange = async () => {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      try {
        toast('上传中…');
        const c = typeof compressImage === 'function' ? await compressImage(f, 1080) : f;
        const up = await upload(kind === 'avatar' ? 'avatar' : 'image', c);
        const r = await api('/api/dressup/diy', { method: 'POST', body: { kind, image: up.url, equip: true } });
        toast(kind === 'avatar' ? 'DIY 头像已换上' : 'DIY 背景已装备');
        await refreshAfterChange();
        renderBody();
      } catch (e) { toast(e.message || '上传失败'); }
    };
    input.click();
  };

  /* ---------- 详情 / 效果预览 ---------- */
  function findItem(id) {
    return S.items.find(i => i.id === id)
      || Object.values((S.mine && S.mine.groups) || {}).flat().find(i => i.id === id)
      || (S.combos || []).flatMap(c => c.items).find(i => i.id === id);
  }
  function mockChatHtml(it) {
    const m = it.meta || {};
    const eq = window._dmEquipped || {};
    const theme = it.category === 'theme' ? it : eq.theme;
    const bubble = it.category === 'bubble' ? it : eq.bubble;
    const pendant = it.category === 'pendant' ? it : eq.pendant;
    const font = it.category === 'font' ? it : eq.font;
    const bgImg = it.category === 'chatbg' ? it.image : (eq.chatbg ? eq.chatbg.image : (theme ? theme.image : ''));
    const bubStyle = bubble
      ? `background:linear-gradient(135deg,${esc(bubble.meta.bg2 || '#fff')},${esc(bubble.meta.bg || '#eee')});color:${esc(bubble.meta.text || '#222')};border:1.5px solid ${esc(bubble.meta.border || '#ccc')};border-radius:${Number(bubble.meta.radius) || 16}px 5px ${Number(bubble.meta.radius) || 16}px ${Number(bubble.meta.radius) || 16}px`
      : theme ? `background:${esc(theme.meta.bubble_bg || '#95ec69')};color:${esc(theme.meta.bubble_text || '#222')}` : '';
    const fc = (font && font.meta && font.meta.css) || {};
    const fontStyle = fc.gradient
      ? `background-image:${esc(fc.gradient)};-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:${fc.weight || 700}`
      : fc.color ? `color:${esc(fc.color)};font-weight:${fc.weight || 600};${fc.family ? 'font-family:' + esc(fc.family) : ''}` : '';
    const avHtml = `<span class="dm-mock-av"><img class="av" src="${esc(myAvatar())}" alt="">${pendant ? `<img class="frame" src="${esc(pendant.image)}" alt="">` : ''}</span>`;
    const floatImg = it.category === 'float' ? it : eq.float;
    return `<div class="dm-mock" ${bgImg ? `style="background-image:linear-gradient(rgba(18,19,24,.18),rgba(18,19,24,.18)),url('${esc(bgImg)}')"` : ''}>
      ${it.category === 'entrance' ? `<div class="dm-enter-banner" style="background:${esc(m.bg || '#333')};color:${esc(m.color || '#fff')};border:1px solid ${esc(m.border || '#555')}">✦ ${esc((typeof me !== 'undefined' && me && me.username) || '我')} ${esc(m.text || '闪亮登场')}</div>` : ''}
      <div class="dm-mock-row"><span class="dm-mock-av"><img class="av" src="${avatarUrl('', '友')}" alt=""></span><span class="dm-mock-bub">这套装扮穿上就是这个感觉</span></div>
      <div class="dm-mock-row me">${avHtml}<span class="dm-mock-bub" style="${bubStyle}"><span style="${fontStyle}">你好呀，今天也要开心</span></span></div>
      ${it.category === 'typing' ? `<div style="position:relative;z-index:2;color:#fff;text-shadow:0 1px 6px rgba(0,0,0,.6);font-size:12.5px;margin-top:12px">${esc(m.text || '')}<span class="dm-dots"><i></i><i></i><i></i></span></div>` : ''}
      ${floatImg ? `<img class="dm-float-sticker" style="bottom:12px;width:60px;height:60px" src="${esc(floatImg.image)}" alt="">` : ''}
    </div>`;
  }
  window.dmDetail = id => {
    const it = findItem(id);
    if (!it) return;
    const bigImg = ['theme', 'chatbg', 'avatar', 'card'].includes(it.category)
      ? `<img class="dm-big-img" src="${esc(it.image)}" alt="${esc(it.name)}" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.outerHTML='<span style=\'display:flex;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;color:#9aa3b2;font-size:12px;background:linear-gradient(160deg,#2a2c37,#1d1f27)\'>图片加载失败</span>'}">` : '';
    const mask = document.createElement('div');
    mask.className = 'dm-sheet-mask';
    mask.id = 'dmSheet';
    mask.innerHTML = `<div class="dm-sheet">
      ${bigImg}
      <h3>${esc(it.name)}</h3>
      <div style="color:#8b8e9c;font-size:12.5px">${esc(it.category_name || CAT_NAME[it.category] || '')}${it.style_name ? ' · ' + esc(it.style_name) : ''} · 效果预览</div>
      ${mockChatHtml(it)}
      ${it.category === 'ringtone' ? `<button class="dm-try" onclick="dmTryRing(${it.id})">▶ 试听铃声</button>` : ''}
      <div class="dm-price-row" style="margin-top:12px">${priceHtml(it)}${it.owned ? '<span class="dm-tag" style="background:#2c2e3a;color:#c9cbd6">已拥有</span>' : ''}</div>
      <div class="dm-sheet-btns">
        <button class="ghost" onclick="dmCloseSheet()">关闭</button>
        ${it.equipped
          ? `<button class="primary" onclick="dmUnequip(${it.id});dmCloseSheet()">卸下装扮</button>`
          : it.owned
            ? `<button class="primary" onclick="dmEquip(${it.id});dmCloseSheet()">立即装备</button>`
            : `<button class="primary" onclick="dmBuy(${it.id},true)">${(it.effective_price === 0 || it.is_activity || (S.isSvip && it.svip_free)) ? '免费领取并装备' : '购买并装备 ' + yuan(it.price)}</button>`}
      </div>
    </div>`;
    mask.addEventListener('click', e => { if (e.target === mask) dmCloseSheet(); });
    document.body.appendChild(mask);
  };
  window.dmCloseSheet = () => { const s = $id('dmSheet'); if (s) s.remove(); };

  /* ---------- 购买 / 装备 ---------- */
  async function refreshAfterChange() {
    await loadAll(true);
    S.combos = null;
    if (S.tab === 'inspiration') await loadCombos();
    if (S.tab === 'mine' || S.tab === 'diy') await loadMine();
    renderChrome();
    await refreshMyEquipped();
  }
  async function doBuy(id, equipAfter, pw) {
    const r = await api('/api/dressup/buy', { method: 'POST', body: { item_id: id, ...(pw ? { payPassword: pw } : {}) } });
    if (equipAfter) await api('/api/dressup/equip', { method: 'POST', body: { item_id: id } });
    return r;
  }
  window.dmBuy = async (id, equipAfter) => {
    const it = findItem(id);
    if (!it) return;
    const free = it.effective_price === 0 || it.is_activity || (S.isSvip && it.svip_free);
    if (free) {
      try {
        await doBuy(id, equipAfter);
        toast(equipAfter ? '已领取并装备' : '领取成功，已放入我的装扮');
        dmCloseSheet();
        await refreshAfterChange();
        renderBody();
      } catch (e) { toast(e.message || '领取失败'); }
      return;
    }
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try {
        await doBuy(id, equipAfter, pw);
        toast(equipAfter ? '购买成功，已装备' : '购买成功，已放入我的装扮');
        dmCloseSheet();
        await refreshAfterChange();
        renderBody();
      } catch (e) { err(e.message || '购买失败'); }
    }, { title: '购买装扮', sub: it.name + ' · ' + yuan(it.price), amount_cents: it.price });
  };
  window.dmBuyCombo = async ci => {
    const c = (S.combos || [])[ci];
    if (!c) return;
    const equipAll = async () => {
      for (const it of c.items) await api('/api/dressup/equip', { method: 'POST', body: { item_id: it.id } });
    };
    if (c.all_owned) {
      try { await equipAll(); toast('整套已装备'); await refreshAfterChange(); renderBody(); }
      catch (e) { toast(e.message || '装备失败'); }
      return;
    }
    const buy = async pw => {
      await api('/api/dressup/buy-bundle', { method: 'POST', body: { item_ids: c.items.map(i => i.id), ...(pw ? { payPassword: pw } : {}) } });
      await equipAll();
    };
    if (c.effective_total === 0) {
      try { await buy(); toast('整套已领取并装备'); await refreshAfterChange(); renderBody(); }
      catch (e) { toast(e.message || '领取失败'); }
      return;
    }
    if (typeof payPasswordModal !== 'function') { toast('支付组件未就绪'); return; }
    payPasswordModal(async (pw, err) => {
      try { await buy(pw); toast('整套购买成功，已装备'); await refreshAfterChange(); renderBody(); }
      catch (e) { err(e.message || '购买失败'); }
    }, { title: '购买整套搭配', sub: c.name + ' · ' + yuan(c.effective_total), amount_cents: c.effective_total });
  };
  window.dmEquip = async id => {
    try {
      await api('/api/dressup/equip', { method: 'POST', body: { item_id: id } });
      toast('已装备');
      await refreshAfterChange();
      renderBody();
    } catch (e) { toast(e.message || '装备失败'); }
  };
  window.dmUnequip = async id => {
    try {
      await api('/api/dressup/unequip', { method: 'POST', body: { item_id: id } });
      toast('已卸下');
      await refreshAfterChange();
      renderBody();
    } catch (e) { toast(e.message || '卸下失败'); }
  };

  /* ---------- 生效层 ---------- */
  window._dmEquipped = {};
  const equipCache = {};
  async function equipOf(uid) {
    if (typeof me !== 'undefined' && me && uid === me.id) return window._dmEquipped || {};
    if (equipCache[uid]) return equipCache[uid];
    try {
      const cached = (typeof userCache !== 'undefined' && userCache[uid] && userCache[uid].dressup) || null;
      if (cached) { equipCache[uid] = cached; return cached; }
      const d = await api('/api/dressup/equip-of/' + uid);
      equipCache[uid] = d.equipped || {};
    } catch { equipCache[uid] = {}; }
    return equipCache[uid];
  }
  async function refreshMyEquipped() {
    try {
      const d = await api('/api/dressup/equipped');
      window._dmEquipped = d.equipped || {};
      if (typeof me !== 'undefined' && me) {
        delete equipCache[me.id];
        if (window._dmEquipped.avatar) {
          me.avatar = window._dmEquipped.avatar.image;
          if (typeof renderMe === 'function') renderMe();
        }
      }
      applyChatDressup();
      reapplyMyMsgStyles();
    } catch {}
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  function applyChatDressup() {
    const panel = $id('chatPanel');
    if (!panel) return;
    const eq = window._dmEquipped || {};
    /* 聊天背景：chatbg 槽优先于主题图；都没有则不干预既有背景层（f36 本地/群背景） */
    const bgItem = eq.chatbg || eq.theme;
    let layer = $id('chatBgLayer16');
    if (bgItem && bgItem.image) {
      if (!layer) {
        layer = document.createElement('div');
        layer.id = 'chatBgLayer16';
        panel.insertBefore(layer, panel.firstChild);
      }
      layer.innerHTML = `<div class="bg-img" style="position:absolute;inset:0;background-image:url('${esc(bgItem.image)}');background-size:cover;background-position:center"></div><div class="bg-scrim" style="position:absolute;inset:0;background:rgba(255,255,255,.14)"></div>`;
      layer.dataset.dmApplied = '1';
      const list = $id('msgList');
      if (list) list.style.backgroundImage = '';
    } else if (layer && layer.dataset.dmApplied) {
      layer.innerHTML = '';
      delete layer.dataset.dmApplied;
      if (typeof applyChatBg === 'function') { try { applyChatBg(); } catch {} }
    }
    /* 浮屏贴纸：聊天页角落漂浮 */
    let sticker = $id('dmFloatSticker');
    if (eq.float && eq.float.image) {
      if (!sticker) {
        sticker = document.createElement('img');
        sticker.id = 'dmFloatSticker';
        panel.appendChild(sticker);
      }
      sticker.className = 'dm-float-sticker' + ((eq.float.meta && eq.float.meta.pos) === 'left' ? ' left' : '');
      if (sticker.getAttribute('src') !== eq.float.image) sticker.src = eq.float.image;
      sticker.style.display = '';
    } else if (sticker) sticker.style.display = 'none';
  }
  function bubbleStyleOf(eq) {
    if (eq.bubble) {
      const m = eq.bubble.meta || {};
      const r = Number(m.radius) || 16;
      return {
        background: `linear-gradient(135deg,${m.bg2 || '#fff'},${m.bg || '#eee'})`,
        color: m.text || '#222', border: `1.5px solid ${m.border || '#ccc'}`,
        borderRadius: `${r}px 5px ${r}px ${r}px`,
      };
    }
    if (eq.theme) {
      const m = eq.theme.meta || {};
      return { background: m.bubble_bg || '', color: m.bubble_text || '', border: '', borderRadius: '' };
    }
    return null;
  }
  function applyFontTo(el, fontItem) {
    if (!el || !fontItem) return;
    const c = (fontItem.meta && fontItem.meta.css) || {};
    if (c.family) el.style.fontFamily = c.family;
    if (c.weight) el.style.fontWeight = c.weight;
    if (c.gradient) {
      el.style.backgroundImage = c.gradient;
      el.style.webkitBackgroundClip = 'text';
      el.style.backgroundClip = 'text';
      el.style.color = 'transparent';
    } else if (c.color) el.style.color = c.color;
  }
  function wrapPendant(img, pendantItem) {
    if (!img || !pendantItem || img.dataset.dmPendant) return;
    img.dataset.dmPendant = '1';
    const wrap = document.createElement('span');
    wrap.className = 'dm-av-wrap';
    img.parentNode.insertBefore(wrap, img);
    wrap.appendChild(img);
    const frame = document.createElement('img');
    frame.className = 'frame';
    frame.src = pendantItem.image;
    frame.alt = '';
    wrap.appendChild(frame);
  }
  function styleRow(row, eq, isMe) {
    if (!row || !row.querySelector || !eq) return;
    const bub = row.querySelector('.bubble');
    const bs = bubbleStyleOf(eq);
    if (bub && bs && row._msg && row._msg.type === 'text') {
      if (bs.background) bub.style.background = bs.background;
      if (bs.color) bub.style.color = bs.color;
      if (bs.border) bub.style.border = bs.border;
      if (bs.borderRadius) bub.style.borderRadius = bs.borderRadius;
    }
    if (bub && eq.font && row._msg && row._msg.type === 'text') applyFontTo(bub, eq.font);
    if (eq.pendant) wrapPendant(row.querySelector('img.avatar'), eq.pendant);
  }
  function reapplyMyMsgStyles() {
    document.querySelectorAll('#msgList .msg-row.me').forEach(row => styleRow(row, window._dmEquipped, true));
  }
  if (typeof renderMsg === 'function') {
    const _renderMsgDm = renderMsg;
    renderMsg = async function (m) {
      const row = await _renderMsgDm(m);
      try {
        if (m && m.from_id && row && row.querySelector) {
          const isMe = typeof me !== 'undefined' && me && m.from_id === me.id;
          const eq = isMe ? window._dmEquipped : await equipOf(m.from_id);
          styleRow(row, eq, isMe);
        }
      } catch {}
      return row;
    };
  }
  if (typeof showProfile === 'function') {
    const _showProfileDm = showProfile;
    showProfile = async function (uid) {
      await _showProfileDm(uid);
      try {
        const card = $id('profileCard');
        if (!card) return;
        const eq = (typeof me !== 'undefined' && me && uid === me.id) ? window._dmEquipped : await equipOf(uid);
        if (eq.card && eq.card.image) {
          card.style.backgroundImage = `linear-gradient(rgba(255,255,255,.25),rgba(255,255,255,.25)),url('${eq.card.image}')`;
          card.style.backgroundSize = 'cover';
          card.style.backgroundPosition = 'center';
          if (eq.card.meta && eq.card.meta.dark) card.style.color = '#fff';
        }
        if (eq.pendant) wrapPendant(card.querySelector('.p-head img.avatar'), eq.pendant);
        if (eq.font) applyFontTo(card.querySelector('.p-name span'), eq.font);
      } catch {}
    };
  }
  function showEntranceBanner(item, username) {
    const list = $id('msgList');
    if (!list || !item) return;
    const m = item.meta || {};
    const b = document.createElement('div');
    b.className = 'dm-enter-banner';
    b.style.background = m.bg || '#333';
    b.style.color = m.color || '#fff';
    b.style.border = '1px solid ' + (m.border || '#555');
    b.innerHTML = `✦ <b>${esc(username || '')}</b> ${esc(m.text || '闪亮登场')} · ${esc(item.name)}`;
    list.appendChild(b);
    list.scrollTop = list.scrollHeight;
    setTimeout(() => { b.classList.add('fade'); setTimeout(() => b.remove(), 600); }, 3400);
  }
  if (typeof openChat === 'function') {
    const _openChatDm = openChat;
    openChat = async function (kind, id) {
      const r = await _openChatDm(kind, id);
      try {
        applyChatDressup();
        reapplyMyMsgStyles();
        if (kind === 'group' && window._dmEquipped.entrance) {
          showEntranceBanner(window._dmEquipped.entrance, (typeof me !== 'undefined' && me && me.username) || '我');
          if (typeof socket !== 'undefined' && socket) socket.emit('group:enter-fx', { groupId: id });
        }
      } catch {}
      return r;
    };
  }

  /* ---------- 来电铃声（WebAudio 合成） ---------- */
  let ringCtx = null, ringTimer = null, ringNodes = [], ringStopAt = 0;
  function playNotes(notes, loop) {
    stopRingDm();
    if (loop && window.__xcRingClaim1253 && !window.__xcRingClaim1253('dm')) return;
    try {
      ringCtx = ringCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (ringCtx.state === 'suspended') ringCtx.resume();
    } catch { return; }
    const seq = (notes && notes.length) ? notes : [{ f: 440, t: 400 }, { f: 480, t: 400 }];
    ringStopAt = Date.now() + 30000;
    const once = () => {
      let at = ringCtx.currentTime + 0.03;
      let total = 0;
      for (const n of seq) {
        const dur = (Number(n.t) || 200) / 1000;
        if (n.f > 0) {
          const o = ringCtx.createOscillator();
          const g = ringCtx.createGain();
          o.type = 'sine';
          o.frequency.value = Number(n.f);
          g.gain.setValueAtTime(0.0001, at);
          g.gain.exponentialRampToValueAtTime(0.16, at + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
          o.connect(g).connect(ringCtx.destination);
          o.start(at); o.stop(at + dur + 0.05);
          ringNodes.push(o);
        }
        at += dur; total += dur;
      }
      if (loop) {
        ringTimer = setTimeout(() => {
          if (Date.now() > ringStopAt) { stopRingDm(); return; }
          once();
        }, total * 1000 + 420);
      }
    };
    once();
  }
  function stopRingDm() {
    if (window.__xcRingRelease1253) window.__xcRingRelease1253('dm');
    if (ringTimer) { clearTimeout(ringTimer); ringTimer = null; }
    ringNodes.forEach(o => { try { o.stop(); } catch {} });
    ringNodes = [];
  }
  window.dmTryRing = id => {
    const it = findItem(id);
    if (it && it.meta) playNotes(it.meta.notes, false);
  };

  /* ---------- socket：输入状态 / 进群特效 / 来电铃声 ---------- */
  if (typeof connectSocket === 'function') {
    const _connectDm = connectSocket;
    connectSocket = function () {
      _connectDm();
      if (typeof socket === 'undefined' || !socket) return;
      if (socket.__xcRingDm) return; socket.__xcRingDm = true; /* 重连不重复注册防叠响 */
      const typing = (from, statusText) => {
        if (!statusText) return;
        const el = $id('chatSub');
        if (el) el.textContent = statusText;
      };
      socket.on('typing:private', d => {
        if (d && typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private' && currentChat.id === d.from) typing(d.from, d.statusText);
      });
      socket.on('typing:group', d => {
        if (d && typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'group' && currentChat.id === d.groupId) typing(d.from, d.statusText);
      });
      socket.on('group:enter-fx', d => {
        if (!d || !d.dressup) return;
        if (typeof currentChat === 'undefined' || !currentChat || currentChat.kind !== 'group' || currentChat.id !== d.groupId) return;
        document.querySelectorAll('#msgList .enterfx30').forEach(el => el.remove());
        showEntranceBanner(d.dressup, d.username);
      });
      socket.on('call:invite', () => {
        const ring = window._dmEquipped.ringtone;
        if (ring && ring.meta && ring.meta.notes) {
          if (typeof stopRing30 === 'function') stopRing30();
          playNotes(ring.meta.notes, true);
        }
      });
      ['call:accept', 'call:reject', 'call:hangup'].forEach(ev => socket.on(ev, stopRingDm));
    };
  }
  ['acceptCallF13', 'rejectCallF13', 'hangupCallF13'].forEach(fn => {
    if (typeof window[fn] === 'function') {
      const orig = window[fn];
      window[fn] = function () { stopRingDm(); return orig.apply(this, arguments); };
    }
  });

  /* 登录后拉一次我的装备（换设备同步），装备变更时 refreshAfterChange 已刷新 */
  let dmBootLoaded = false;
  setInterval(() => {
    if (typeof me !== 'undefined' && me && !dmBootLoaded) {
      dmBootLoaded = true;
      refreshMyEquipped();
    }
    if ((typeof me === 'undefined' || !me) && dmBootLoaded) {
      dmBootLoaded = false;
      window._dmEquipped = {};
    }
  }, 1200);
})();
