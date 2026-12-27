/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (34) 第 34 轮前端总装：
   B. DissolveFX 全局粒子消散服务（顶层 Canvas + playDissolve；颜色取控件主色，禁止固定蓝；队列串行；fps<50 自动降档）
   D. 座驾商城重做（玻璃顶栏/功能入口/分类胶囊/主题横幅/写实图卡片/详情弹窗；emoji 全换 IC20）
   F/G/H/I/K/L. AI 全套前端（设置大卡、AI 好友、长按工具箱、管家确认卡、代付、画像标签、快刷 AI、象棋/股票入口、AI 客服）
   O. 注销挽留 + 冷静期（挽留弹窗/说明页/欢迎回来卡/已注销提示）
   P. 骨架屏
   全部 AI 入口先查 /api/ai/status：无资格显示 SVIP 专属引导，未配 Key 显示「管理员尚未配置 AI 服务」。 */
(function () {
  'use strict';
  const A = (p, o) => api(p, o).catch(e => { e._handled = true; throw e; });
  const Aq = (p, o) => api(p, o).catch(() => null);
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, s) => (window.ic20 ? ic20(n, s || 20) : '');

  /* ================= B. DissolveFX ================= */
  const FX_STORE = 'xc_dissolve34';
  let fxCfg = { on: true, level: 2 };
  try { Object.assign(fxCfg, JSON.parse(localStorage.getItem(FX_STORE) || '{}')); } catch {}
  const fxSave = () => { try { localStorage.setItem(FX_STORE, JSON.stringify(fxCfg)); } catch {} };
  const FX_COUNTS = { 1: [8, 15], 2: [18, 32], 3: [35, 55] };
  let fxCanvas = null, fxCtx = null, fxParts = [], fxRunning = false, fxQueue = [], fxDegraded = false;
  function fxEnsureCanvas() {
    if (fxCanvas) return fxCanvas;
    fxCanvas = document.createElement('canvas');
    fxCanvas.id = 'dissolveFxCanvas';
    document.body.appendChild(fxCanvas);
    const fit = () => { fxCanvas.width = innerWidth; fxCanvas.height = innerHeight; };
    fit(); addEventListener('resize', fit);
    fxCtx = fxCanvas.getContext('2d');
    return fxCanvas;
  }
  function fxColorOf(el) {
    try {
      const cs = getComputedStyle(el);
      const parse = v => { const m = String(v || '').match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); if (p.length >= 4 && p[3] === 0) return null; return { r: p[0], g: p[1], b: p[2] }; };
      const bg = parse(cs.backgroundColor); if (bg) return bg;
      const img = el.querySelector && el.querySelector('img');
      if (img && img.complete && img.naturalWidth) {
        const c = document.createElement('canvas'); c.width = 8; c.height = 8;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 8, 8);
        const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        if (n) return { r: r / n | 0, g: g / n | 0, b: b / n | 0 };
      }
      return parse(cs.color) || { r: 120, g: 130, b: 145 };
    } catch { return { r: 120, g: 130, b: 145 }; }
  }
  function fxSpawn(el, level, countOverride) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const col = fxColorOf(el);
    const dark = document.documentElement.dataset.theme === 'dark' || document.body.classList.contains('dark');
    const dim = dark ? 0.72 : 1;
    const [lo, hi] = FX_COUNTS[level] || FX_COUNTS[2];
    let n = countOverride || Math.round(lo + Math.random() * (hi - lo));
    if (fxDegraded) n = Math.min(n, 12);
    if ((navigator.hardwareConcurrency || 8) <= 4) n = Math.ceil(n * 0.7);
    for (let i = 0; i < n; i++) {
      fxParts.push({
        x: rect.left + Math.random() * rect.width, y: rect.top + Math.random() * rect.height,
        vx: (Math.random() - 0.5) * 0.5, vy: -(0.25 + Math.random() * 0.55),
        r: 2 + Math.random() * 4, spin: (Math.random() - 0.5) * 0.06, a: 0.95,
        cr: Math.min(255, (col.r + (Math.random() * 36 - 18)) * dim), cg: Math.min(255, (col.g + (Math.random() * 36 - 18)) * dim), cb: Math.min(255, (col.b + (Math.random() * 36 - 18)) * dim),
        life: 0, ttl: 300 + Math.random() * 120,
      });
    }
  }
  function fxLoop() {
    if (fxRunning) return;
    fxRunning = true;
    let last = performance.now(), frames = 0, slowSince = 0;
    const step = t => {
      const dt = Math.min(50, t - last); last = t; frames++;
      if (frames % 20 === 0) {
        const fps = 1000 / Math.max(1, dt || 16.7);
        if (fps < 50) { if (!slowSince) slowSince = t; else if (t - slowSince > 900) fxDegraded = true; } else slowSince = 0;
      }
      if (!fxCtx) { fxParts = []; fxRunning = false; fxNext(); return; } // 无 Canvas 2D 环境（如内嵌 WebView 降级）：跳过粒子，元素淡出与回调照常
      fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
      fxParts = fxParts.filter(p => (p.life += dt) < p.ttl);
      for (const p of fxParts) {
        p.vx *= 0.94; p.vy = p.vy * 0.94 - 0.008; // 高阻力 + 微弱上浮风力
        p.x += p.vx * dt / 16; p.y += p.vy * dt / 16;
        const k = 1 - p.life / p.ttl;
        fxCtx.beginPath();
        fxCtx.arc(p.x, p.y, Math.max(0.4, p.r * k), 0, Math.PI * 2);
        fxCtx.fillStyle = `rgba(${p.cr | 0},${p.cg | 0},${p.cb | 0},${(p.a * k).toFixed(3)})`;
        fxCtx.shadowColor = `rgba(${p.cr | 0},${p.cg | 0},${p.cb | 0},.8)`;
        fxCtx.shadowBlur = 6;
        fxCtx.fill();
      }
      fxCtx.shadowBlur = 0;
      if (fxParts.length) requestAnimationFrame(step);
      else { fxRunning = false; fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height); fxParts = []; fxNext(); }
    };
    requestAnimationFrame(step);
  }
  function fxNext() { const job = fxQueue.shift(); if (job) runFxJob(job); }
  function runFxJob(job) {
    const { el, opts, resolve } = job;
    fxEnsureCanvas();
    fxSpawn(el, opts.level || fxCfg.level, opts.count);
    try {
      el.style.transition = 'transform .36s ease, opacity .36s ease';
      el.style.transform = (el.style.transform || '') + ' scale(.92)';
      el.style.opacity = '0';
    } catch {}
    fxLoop();
    setTimeout(() => { if (opts.onDone) { try { opts.onDone(); } catch {} } resolve(true); fxNext(); }, opts.duration || 360);
  }
  async function fxGateOn() {
    if (!fxCfg.on) return false;
    if (document.body.classList.contains('dress-fx-off')) return false;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (window.ptState21) { const st = await ptState21().catch(() => null); if (st) return !!st.on; }
    return false;
  }
  window.DissolveFX = {
    cfg: fxCfg,
    setCfg(patch, syncServer) {
      Object.assign(fxCfg, patch || {}); fxSave();
      if (syncServer) Aq('/api/f14/svip/particle', { method: 'POST', body: { on: fxCfg.on, level: fxCfg.level } }).then(() => { if (window.refreshParticleState) refreshParticleState(); });
      return fxCfg;
    },
    countsFor: lv => FX_COUNTS[lv] || FX_COUNTS[2],
    colorOf: fxColorOf,
    async play(el, opts = {}) {
      if (!el || !el.getBoundingClientRect) return false;
      if (!(await fxGateOn())) return false;
      return new Promise(resolve => { fxQueue.push({ el, opts, resolve }); if (!fxRunning && fxQueue.length === 1) fxNext(); else if (!fxRunning) fxNext(); });
    },
    async burstAt(el, count) { // 预览用：在元素位置迸发一簇（不缩放/不移除元素）
      if (!el || !(await fxGateOn())) return false;
      fxEnsureCanvas(); fxSpawn(el, fxCfg.level, count); fxLoop(); return true;
    },
  };
  /* 接管既有 dissolveEl：删除/撤回消息、删动态、关弹窗等既有调用点全部走新引擎（同色粒子、队列、360ms 后回调移除语义不变） */
  const installDissolve = () => {
    window.dissolveEl = async function (el, dirX) {
      if (!el) return false;
      const played = await window.DissolveFX.play(el, {});
      return played;
    };
  };
  installDissolve();
  /* 顶部公告窄条关闭 → 粒子消散 */
  document.addEventListener('click', e => {
    if (e.target && e.target.id === 'announceClose') { const b = document.getElementById('announceBanner'); if (b) window.DissolveFX.play(b, {}); }
    const railBtn = e.target && e.target.closest && e.target.closest('.swipe-rail32 button');
    if (railBtn) { const rail = railBtn.closest('.swipe-rail32'); if (rail) window.DissolveFX.play(rail, {}); }
  }, true);

  /* ================= AI 状态（全站共用一份缓存） ================= */
  let aiStatus = null, aiStatusAt = 0;
  async function getAiStatus(force) {
    if (!force && aiStatus && Date.now() - aiStatusAt < 30000) return aiStatus;
    aiStatus = await Aq('/api/ai/status');
    aiStatusAt = Date.now();
    return aiStatus;
  }
  window.refreshAiEntries34 = () => { aiStatusAt = 0; getAiStatus(true).then(applyAiVisibility); };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.patchAiStatus34 = patch => { if (aiStatus && patch) Object.assign(aiStatus, patch); };
  function aiGateMsg(st) {
    if (!st) return 'AI 服务暂时不可用';
    if (!st.global_on) return 'AI 功能已被管理员关闭';
    if (!st.eligible) return 'AI 功能已被管理员为你的账号关闭';
    if (!st.ai_enabled) return '请先在设置中开启「智能 AI 模式」';
    if (!st.configured) return '管理员尚未配置 AI 服务';
    return '';
  }
  async function ensureAiReady(feature) {
    const st = await getAiStatus();
    const msg = aiGateMsg(st);
    if (msg) {
      toast(msg);
      return null;
    }
    if (feature && st.features && st.features[feature] === false) { toast('该 AI 功能已被管理员关闭'); return null; }
    return st;
  }
  window.openAiSvipGuide = () => {
    openModal(`<h3>${ic('sparkles', 20)} AI 功能 · SVIP 专属</h3>
      <p class="b-meta" style="line-height:1.7;">AI 好友、AI 私人管家、AI 识图、AI 写作、象棋复盘、股票简报等 AI 功能为 SVIP 专属。开通 SVIP 后，在「设置 → 智能 AI 模式」打开开关即可使用；管理员也可以为个别用户单独开通。</p>
      <div class="m-row"><button class="primary" onclick="closeModal(); openMembership()">开通 SVIP</button><button class="ghost" onclick="closeModal()">再想想</button></div>`, { keepCenter: true });
  };
  function applyAiVisibility() {
    getAiStatus().then(st => {
      const show = !!(st && st.eligible && st.ai_enabled && st.global_on);
      document.querySelectorAll('.ai-entry34').forEach(el => { el.style.display = show ? '' : 'none'; });
    });
  }

  /* 通用流式读取（SSE data: {t} … {done,text}） */
  async function aiStream(url, body, onDelta) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('xc_token') || '') }, body: JSON.stringify(body || {}) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(j.msg || 'AI 调用失败'); e.code = j.code; throw e; }
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '', full = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop() || '';
      for (const ln of lines) {
        const s = ln.trim(); if (!s.startsWith('data:')) continue;
        try { const j = JSON.parse(s.slice(5)); if (j.t) { full += j.t; onDelta && onDelta(j.t, full); } if (j.done && j.text) full = j.text; } catch {}
      }
    }
    /* (38·F) 流结束仍无正文 → 给明确原因，绝不让气泡停在「…」 */
    if (!full.trim()) full = '（模型没有返回正文，请稍后再试）';
    return full;
  }
  async function aiTool(tool, text, extra = {}) {
    const r = await A('/api/ai/tool', { method: 'POST', body: { tool, text, ...extra } });
    return r;
  }
  function aiCandidateSheet(title, candidates, onPick) {
    openModal(`<h3>${ic('sparkles', 18)} ${escH(title)}</h3>
      <div>${candidates.map((c, i) => `<div class="board-item" style="cursor:pointer; white-space:pre-wrap;" data-ai-cand="${i}">${escH(c)}</div>`).join('')}</div>
      <p class="b-meta">点任意一条即可回填，最终发送由你决定，AI 不会自动发送。</p>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`, { keepCenter: true });
    document.querySelectorAll('[data-ai-cand]').forEach(el => el.onclick = () => { closeModal(); onPick(candidates[Number(el.dataset.aiCand)]); });
  }
  function aiResultCard(title, text, onAdopt) {
    openModal(`<h3>${ic('sparkles', 18)} ${escH(title)}</h3>
      <div class="ai34-card" style="white-space:pre-wrap; line-height:1.65;">${escH(text)}</div>
      <div class="m-row">${onAdopt ? '<button class="primary" id="aiAdopt34">采纳并回填</button>' : ''}<button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
    if (onAdopt) { const b = $('aiAdopt34'); if (b) b.onclick = () => { closeModal(); onAdopt(text); }; }
  }

  /* ================= D. 座驾商城 ================= */
  const VEH_CATS34 = [
    ['car', '豪华座驾', 'bolt'], ['badge', '荣誉勋章', 'award'], ['frame', '头像框', 'image'], ['bubble', '聊天气泡', 'chat'],
    ['title', '专属称号', 'idcard'], ['entrance', '入场特效', 'sparkles'], ['growth', '成长加速包', 'chart'], ['rename', '改名道具', 'pencil'],
    ['sticker', '表情专辑', 'smile'], ['cover', '空间装扮', 'palette'],
  ];
  const VEH_PILLS34 = [['all', '全部'], ['hot', '热门'], ['car', '座驾'], ['fx', '特效'], ['paint', '涂装'], ['ltd', '限定']];
  let shopState34 = { cat: 'car', pill: 'all', items: [], owned: new Set(), fxLevel: 2 };
  function pillMatch34(it) {
    const p = shopState34.pill;
    if (p === 'all') return true;
    if (p === 'hot') return (it.price_cents || 0) >= 80000 || it.rarity === '典藏' || it.rarity === '至尊';
    if (p === 'car') return it.category === 'car';
    if (p === 'fx') return ['entrance', 'bubble'].includes(it.category) || (it.vtag === '座驾' && !!it.img);
    if (p === 'paint') return it.vtag === '涂装' || it.category === 'bubble';
    if (p === 'ltd') return it.vtag === '限定' || it.rarity === '至尊';
    return true;
  }
  window.openShop = async function () {
    openModal(`<h3>${ic('bag', 19)} 装扮商城</h3><div id="shopBody34"><p class="b-meta">加载中…</p></div>`, { keepCenter: true });
    const data = await Aq('/api/shop/items');
    if (!data) { const b = $('shopBody34'); if (b) b.innerHTML = '<p class="b-meta">加载失败，请稍后再试</p>'; return; }
    shopState34.items = data.items || [];
    shopState34.owned = new Set((data.owned || []).map(String));
    renderShop34();
  };
  function renderShop34() {
    const body = $('shopBody34'); if (!body) return;
    const list = shopState34.items.filter(it => (shopState34.cat === 'all' || it.category === shopState34.cat) && pillMatch34(it));
    body.innerHTML = `
      <div class="shop34-top">${VEH_CATS34.map(([k, n, icn]) => `<button class="shop34-chip" data-shop-cat="${k}"><span class="hub34-ic">${ic(icn, 20)}</span>${n}</button>`).join('')}</div>
      <div class="shop34-pills">${VEH_PILLS34.map(([k, n]) => `<button class="shop34-pill ${shopState34.pill === k ? 'on' : ''}" data-shop-pill="${k}">${n}</button>`).join('')}</div>
      ${shopState34.cat === 'car' ? `<div class="shop34-banner"><img src="/img/shop-vehicles/gt-collectors-sm.webp" alt="烈焰GT 典藏"><span class="shop34-banner-t">烈焰GT · 典藏幻境</span></div>` : ''}
      <div class="shop34-grid">${list.map(it => shopCard34(it)).join('') || '<p class="b-meta">这个分类暂时没有商品</p>'}</div>
      <div class="m-row"><button class="ghost" onclick="openInventory()">我的背包</button><button class="ghost" onclick="closeModal()">关闭</button></div>`;
    body.querySelectorAll('[data-shop-cat]').forEach(b => b.onclick = () => { shopState34.cat = b.dataset.shopCat; renderShop34(); });
    body.querySelectorAll('[data-shop-pill]').forEach(b => b.onclick = () => { shopState34.pill = b.dataset.shopPill; renderShop34(); });
    body.querySelectorAll('[data-shop-item]').forEach(c => c.onclick = e => { if (e.target.closest('button')) return; openShopDetail34(c.dataset.shopItem); });
    body.querySelectorAll('[data-shop-buy]').forEach(b => b.onclick = () => buyShopItem34(b.dataset.shopBuy, false));
    body.querySelectorAll('[data-shop-later]').forEach(b => b.onclick = () => buyShopItem34(b.dataset.shopLater, true));
  }
  function shopCard34(it) {
    const owned = shopState34.owned.has(String(it.id));
    const price = it.price_cents || 0;
    const orig = it.orig_cents && it.orig_cents > price ? it.orig_cents : 0;
    return `<div class="shop34-card" data-shop-item="${escH(it.id)}">
      <div class="shop34-img" style="background:linear-gradient(160deg,#2a2c37,#1d1f27);display:flex;align-items:center;justify-content:center;color:#9aa3b2;font-size:12px">${it.img ? `<img src="${escH(it.img_sm || it.img)}" alt="${escH(it.name)}" loading="lazy" decoding="async" data-shop-img="1">` : ic('gem', 40)}<span class="shop34-fx">特效预览</span></div>
      <div class="shop34-body">
        <div class="shop34-name">${escH(it.name)}<span class="rar34 rar34-${escH(it.rarity || '普通')}">${escH(it.rarity || '普通')}</span></div>
        <div class="shop34-desc">${escH(it.desc || '')}</div>
        <div class="shop34-price"><b>¥${(price / 100).toFixed(2)}</b>${orig ? `<s>¥${(orig / 100).toFixed(2)}</s>` : ''}</div>
        <div class="shop34-buy">${owned ? '<span class="et-done">已拥有</span>' : `<button class="primary small" data-shop-buy="${escH(it.id)}">购买</button><span class="shop34-later" data-shop-later="${escH(it.id)}">先享后付</span>`}</div>
      </div></div>`;
  }
  window.openShopDetail34 = function (id) {
    const it = shopState34.items.find(x => String(x.id) === String(id));
    if (!it) return;
    const price = it.price_cents || 0;
    const orig = it.orig_cents && it.orig_cents > price ? it.orig_cents : 0;
    openModal(`<div style="border-radius:16px; overflow:hidden; margin:-6px -6px 10px;">${it.img ? `<img src="${escH(it.img)}" style="width:100%; height:190px; object-fit:cover; display:block; background:linear-gradient(160deg,#2a2c37,#1d1f27)" alt="" onerror="if(!this.dataset.r){this.dataset.r=1;this.src=this.src.split('?')[0]+'?r=1'}else{this.style.display='none'}">` : `<div style="height:120px; display:flex; align-items:center; justify-content:center;">${ic('gem', 54)}</div>`}</div>
      <h3 style="margin:2px 0;">${escH(it.name)} <span class="rar34 rar34-${escH(it.rarity || '普通')}">${escH(it.rarity || '普通')}</span></h3>
      <div class="shop34-price"><b>¥${(price / 100).toFixed(2)}</b>${orig ? `<s>¥${(orig / 100).toFixed(2)}</s>` : ''}</div>
      <p class="b-meta" style="line-height:1.65;">${escH(it.desc || '')}${it.vtag ? '<br>版本说明：' + (it.id.includes('veh-gt') ? '烈焰GT 四个版本车体一致，区别在涂装与特效等级，价格随版本递增。' : '购买后在背包装备，展示在个人主页，入场带座驾光效。') : ''}</p>
      <div class="field"><label>特效强度（实时预览粒子量）</label>
        <div class="ai-chiprow34" id="fxLv34">${[['低', 1], ['中', 2], ['高', 3]].map(([n, lv]) => `<button class="ai-chip34 ${shopState34.fxLevel === lv ? 'on' : ''}" data-fx-lv="${lv}">${n}</button>`).join('')}</div>
        <div id="fxPrev34" style="height:64px; border-radius:12px; border:1px dashed var(--line); display:flex; align-items:center; justify-content:center; color:var(--muted); font-size:12px;">点任意档位，这里会迸发对应强度的粒子预览</div>
      </div>
      <div class="m-row"><button class="ghost" id="shopDetailCancel34">取消</button><button class="primary" id="shopDetailBuy34">确认购买</button></div>`, { keepCenter: true });
    document.querySelectorAll('[data-fx-lv]').forEach(b => b.onclick = async () => {
      shopState34.fxLevel = Number(b.dataset.fxLv);
      document.querySelectorAll('[data-fx-lv]').forEach(x => x.classList.toggle('on', x === b));
      const prev = $('fxPrev34');
      if (prev) { const counts = { 1: 10, 2: 24, 3: 46 }; await window.DissolveFX.burstAt(prev, counts[shopState34.fxLevel]); prev.textContent = '粒子强度：' + ['','低','中','高'][shopState34.fxLevel]; }
    });
    const cancel = $('shopDetailCancel34');
    if (cancel) cancel.onclick = () => { const box = document.getElementById('modalBox'); if (box) window.DissolveFX.play(box, {}); closeModal(); openShop(); };
    const buy = $('shopDetailBuy34');
    if (buy) buy.onclick = () => buyShopItem34(id, false);
  };
  async function buyShopItem34(id, later) {
    const it = shopState34.items.find(x => String(x.id) === String(id));
    if (!it) return;
    if (later) { if (typeof window.buyLaterF7 === 'function') { closeModal(); window.buyLaterF7(id); } else toast('先享后付入口暂时不可用'); return; }
    if (typeof window.payPasswordModal === 'function') {
      // (38·Z1) 统一调用契约：payPasswordModal(回调, {title, amount_cents})；第一参是 PIN 或扫脸 proof，
      // 均走 payPassword 字段（服务端 pwOrFace 识别）；旧对象式 {onOk} 调用是「onOk is not a function」的根因，已废止。
      window.payPasswordModal(async (pw, err) => {
        try {
          const r = await Aq('/api/shop/buy', { method: 'POST', body: { itemId: id, payPassword: pw } });
          if (r && r.ok !== false && !r.msg) { toast('购买成功，已放入背包'); shopState34.owned.add(String(id)); closeModal(); openShop(); }
          else if (r && r.msg) err(r.msg);
        } catch (e) { err(typeof window.uiErrText38 === 'function' ? window.uiErrText38(e) : (e && e.message) || '购买失败，请重试'); }
      }, { title: '购买 ' + it.name, amount_cents: it.price_cents });
    } else toast('支付组件暂时不可用');
  }

  /* ================= F1. AI 好友 ================= */
  let aiChatOpen = false;
  window.openAiFriend34 = async function () {
    const st = await ensureAiReady('butler'); if (!st) return;
    aiChatOpen = true;
    openModal(`<h3>${ic('sparkles', 19)} AI 助手 <span class="ai-badge34">AI</span></h3>
      <div class="ai-chiprow34" id="aiPersonaRow34">${['', '树洞', '导师', '搭子', '小说角色'].map(p => `<button class="ai-chip34" data-persona="${p}">${p || '默认伙伴'}</button>`).join('')}
      <button class="ai-chip34" id="aiGame34">文字小游戏</button><button class="ai-chip34" id="aiName34">AI 起名</button><button class="ai-chip34" id="aiClear34">清空会话</button></div>
      <div id="aiChatList34" style="max-height:46vh; overflow-y:auto; padding:2px;"></div>
      <div class="field" style="margin-top:8px;"><div style="display:flex; gap:8px;">
        <button class="ghost" id="aiAgentBtn34" title="管家指令">${ic('wand', 18) || ic('sparkles', 18)}管家</button>
        <input id="aiChatInput34" placeholder="和 AI 助手聊聊，或输入管家指令…" style="flex:1;">
        <button class="primary" id="aiChatSend34">发送</button></div>
      <p class="ai-note34">AI 生成，仅供参考。管家指令示例：「给小明发消息：晚上好」「提醒我喝水」「发动态：今天很开心」；发送类操作会先出确认卡。</p></div>`, { keepCenter: true });
    const list = $('aiChatList34');
    const render = rows => { list.innerHTML = rows.map(r => `<div class="ai-msg34 ${r.role === 'user' ? 'me' : 'ai'}">${escH(r.content)}${r.role !== 'user' ? '<div class="ai-note34">AI 生成，仅供参考</div>' : ''}</div>`).join('') || '<p class="b-meta">还没有对话，先打个招呼吧。</p>'; list.scrollTop = list.scrollHeight; };
    const hist = await Aq('/api/ai/friend/history');
    if (hist) render(hist.rows || []);
    const syncPersona = async () => { const s = await getAiStatus(true); document.querySelectorAll('[data-persona]').forEach(b => b.classList.toggle('on', (s && s.persona || '') === b.dataset.persona)); };
    syncPersona();
    document.querySelectorAll('[data-persona]').forEach(b => b.onclick = async () => {
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { ai_persona: b.dataset.persona } });
      if (r) { toast(b.dataset.persona ? '已切换人设：' + b.dataset.persona : '已切换为默认伙伴'); syncPersona(); }
    });
    $('aiClear34').onclick = async () => { await Aq('/api/ai/friend/clear', { method: 'POST', body: {} }); render([]); toast('会话已清空'); };
    $('aiGame34').onclick = () => { $('aiChatInput34').value = '我们玩一局海龟汤吧，你先出题'; $('aiChatInput34').focus(); };
    $('aiName34').onclick = async () => {
      const kw = await uiPrompt('输入起名关键词（网名/群名都可以）：');
      if (!kw) return;
      try { const r = await aiTool('name_gen', kw); const cands = r.candidates || [r.text]; aiCandidateSheet('AI 起名', cands, t => { $('aiChatInput34').value = t; }); }
      catch (e) { toast(uiErrText38(e)); }
    };
    $('aiAgentBtn34').onclick = () => { $('aiChatInput34').focus(); toast('直接输入指令即可，如「给小明发消息：你好」'); };
    const send = async () => {
      const inp = $('aiChatInput34'); const text = inp.value.trim(); if (!text) return;
      inp.value = '';
      list.insertAdjacentHTML('beforeend', `<div class="ai-msg34 me">${escH(text)}</div>`);
      list.scrollTop = list.scrollHeight;
      // 先按管家指令解析（规则命中才走管家，否则普通对话）
      const cmd = await Aq('/api/ai/agent/command', { method: 'POST', body: { text } });
      if (cmd && cmd.ok && cmd.steps) { renderAgentPlan34(cmd, list); return; }
      const aiDiv = document.createElement('div'); aiDiv.className = 'ai-msg34 ai'; aiDiv.textContent = '…';
      list.appendChild(aiDiv); list.scrollTop = list.scrollHeight;
      try {
        const full = await aiStream('/api/ai/friend/send', { content: text }, (d, f) => { aiDiv.textContent = f; list.scrollTop = list.scrollHeight; });
        aiDiv.innerHTML = escH(full) + '<div class="ai-note34">AI 生成，仅供参考</div>';
      } catch (e) { aiDiv.textContent = uiErrText38(e); }
    };
    $('aiChatSend34').onclick = send;
    $('aiChatInput34').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
  };
  function renderAgentPlan34(cmd, list) {
    const wrap = document.createElement('div');
    wrap.className = 'ai-confirm34' + (cmd.steps.some(s => s.risk === 'high') ? ' high' : '');
    wrap.innerHTML = `<div style="font-weight:700; margin-bottom:6px;">管家任务卡 ${cmd.steps.some(s => s.risk === 'high') ? '<span style="color:#e64340;">· 含高风险步骤，请仔细核对</span>' : ''}</div>` +
      cmd.steps.map((s, i) => `<div style="display:flex; align-items:center; gap:8px; padding:5px 0;">
        <span style="flex:1; font-size:13.5px;">${i + 1}. ${escH(s.label)} <span class="b-meta">${s.status === 'done' ? '· 已完成' : s.status === 'failed' ? '· 失败' : s.needs_confirm ? '· 待确认' : ''}</span></span>
        ${s.needs_confirm && s.status === 'pending' ? `<button class="primary small" data-agent-confirm="${i}">确认执行</button>` : ''}
      </div>`).join('') +
      `<div style="margin-top:6px;"><button class="ghost small" data-agent-cancel="1">取消任务</button></div>`;
    list.appendChild(wrap); list.scrollTop = list.scrollHeight;
    wrap.querySelectorAll('[data-agent-confirm]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      const r = await Aq('/api/ai/agent/confirm', { method: 'POST', body: { plan_id: cmd.plan_id, step: Number(b.dataset.agentConfirm) } });
      if (r && r.step) {
        b.outerHTML = `<span class="b-meta">${r.step.status === 'done' ? '已完成' : '失败：' + escH((r.step.result || {}).msg || '')}</span>`;
        if (r.client_action && r.client_action.type === 'set_theme') { const th = r.client_action.value; if (window.applyTheme2) applyTheme2(th === 'dark' ? 'dark' : ''); toast('主题已切换'); }
      } else { b.disabled = false; toast('执行失败'); }
    });
    const cancel = wrap.querySelector('[data-agent-cancel]');
    if (cancel) cancel.onclick = async () => { await Aq('/api/ai/agent/cancel', { method: 'POST', body: { plan_id: cmd.plan_id } }); wrap.style.opacity = '.55'; cancel.remove(); toast('任务已取消'); };
  }

  /* ================= F3. 长按消息 AI 工具箱 ================= */
  function fillComposer(text) {
    const inp = document.getElementById('msgInput');
    if (inp) { inp.value = text; inp.dispatchEvent(new Event('input')); inp.focus(); }
    else toast('已生成，请在聊天输入框查看');
  }
  function openAiToolbox34(text) {
    ensureAiReady('writing').then(st => {
      if (!st) return;
      const tools = [['polish', '润色回复'], ['translate', '翻译'], ['summarize', '总结'], ['expand', '扩写'], ['shrink', '缩写'], ['emotion', '情绪分析'], ['correct', '纠错']];
      const styles = [['style_funny', '搞笑'], ['style_gentle', '温柔'], ['style_formal', '正式'], ['style_literary', '文艺']];
      openModal(`<h3>${ic('sparkles', 18)} AI 工具箱</h3>
        <div class="ai34-card" style="white-space:pre-wrap;">${escH(text)}</div>
        <div class="ai-chiprow34">${tools.map(([k, n]) => `<button class="ai-chip34" data-ai-tool="${k}">${n}</button>`).join('')}</div>
        <div class="b-meta" style="margin:6px 0 2px;">改写风格</div>
        <div class="ai-chiprow34">${styles.map(([k, n]) => `<button class="ai-chip34" data-ai-tool="${k}">${n}</button>`).join('')}</div>
        <div id="aiToolResult34"></div>
        <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
      document.querySelectorAll('[data-ai-tool]').forEach(b => b.onclick = async () => {
        const box = $('aiToolResult34'); if (box) box.innerHTML = '<p class="b-meta">生成中…</p>';
        try {
          const r = await aiTool(b.dataset.aiTool, text);
          if (box) box.innerHTML = `<div class="ai34-card" style="white-space:pre-wrap; line-height:1.6;">${escH(r.text)}</div>
            <div class="m-row"><button class="primary" id="aiToolAdopt34">采纳并回填输入框</button></div>
            <p class="ai-note34">AI 生成，仅供参考；采纳后由你手动发送。</p>`;
          const ad = $('aiToolAdopt34'); if (ad) ad.onclick = () => { closeModal(); fillComposer(r.text); };
        } catch (e) { if (box) box.innerHTML = '<p class="b-meta">' + escH(e.message) + '</p>'; }
      });
    });
  }
  window.openAiToolbox34 = openAiToolbox34;
  const installMsgActions = () => {
    if (!window.__msgActions48 || window.__msgActions48.__ai34) return;
    const orig = window.__msgActions48;
    const wrapped = function (m, row) {
      const items = orig(m, row) || [];
      if (m && m.type === 'text' && m.content) {
        items.push({ t: 'AI 工具箱', ic: '✦', fn: () => openAiToolbox34(String(m.content)) });
      }
      if (m && m.type === 'image') {
        items.push({ t: 'AI 识图', ic: '✦', fn: async () => {
          const st = await ensureAiReady('vision'); if (!st) return;
          toast('AI 识图中…');
          try {
            const r = await A('/api/ai/vision', { method: 'POST', body: { image_url: m.content, question: '描述这张图片的内容，并回答图片中文字或物体是什么' } });
            aiResultCard('AI 识图', r.text, null);
          } catch (e) { toast(uiErrText38(e)); }
        } });
      }
      return items;
    };
    wrapped.__ai34 = true;
    window.__msgActions48 = wrapped;
  };
  setInterval(installMsgActions, 1500);

  /* ================= F2. 群聊 @AI ================= */
  document.addEventListener('click', e => {
    if (!e.target || e.target.id !== 'btnSend') return;
    try {
      if (typeof currentChat === 'undefined' || !currentChat || currentChat.kind !== 'group') return;
      const inp = document.getElementById('msgInput');
      const v = inp ? inp.value : '';
      const m = v.match(/@AI\s*(.+)/s);
      if (!m) return;
      const q = m[1].trim(); if (!q) return;
      setTimeout(async () => {
        const st = await getAiStatus();
        if (!st || !st.eligible || !st.ai_enabled) return;
        const r = await Aq('/api/ai/group-ask', { method: 'POST', body: { group_id: currentChat.id, content: q } });
        if (r && !r.ok && r.msg) toast(r.msg);
      }, 500);
    } catch {}
  }, true);

  /* ================= F5/F6. 动态帮写 / 留言帮写 / 签名生成 ================= */
  setInterval(() => {
    const mi = document.getElementById('momentInput');
    if (mi && !$('aiMomentBtn34')) {
      const b = document.createElement('button');
      b.id = 'aiMomentBtn34'; b.className = 'ghost small ai-entry34'; b.innerHTML = ic('sparkles', 14) + ' AI 帮写';
      b.onclick = async () => {
        const st = await ensureAiReady('writing'); if (!st) return;
        const kw = await uiPrompt('想发点什么？输入主题或关键词：', { def: mi.value || '' });
        if (kw === null) return;
        const styles = ['伤感', '阳光', '搞笑', '文艺'];
        const style = styles[Math.floor(Math.random() * styles.length)];
        try { const r = await aiTool('moment_write', kw, { style }); aiCandidateSheet('AI 帮写（' + style + '风）', r.candidates || [r.text], t => { mi.value = t; mi.dispatchEvent(new Event('input')); }); }
        catch (e) { toast(uiErrText38(e)); }
      };
      mi.parentElement && mi.parentElement.appendChild(b);
    }
    const wi = document.getElementById('wallInput17');
    if (wi && !$('aiWallBtn34')) {
      const b = document.createElement('button');
      b.id = 'aiWallBtn34'; b.className = 'ghost small ai-entry34'; b.textContent = 'AI 帮写留言';
      b.onclick = async () => {
        const st = await ensureAiReady('writing'); if (!st) return;
        try { const r = await aiTool('gb_write', wi.value || ''); aiCandidateSheet('AI 帮写留言', r.candidates || [r.text], t => { wi.value = t; wi.dispatchEvent(new Event('input')); wi.focus(); }); }
        catch (e) { toast(uiErrText38(e)); }
      };
      wi.parentElement && wi.parentElement.appendChild(b);
    }
    const sig = document.getElementById('setSignature');
    if (sig && !$('aiSigBtn34')) {
      const b = document.createElement('button');
      b.id = 'aiSigBtn34'; b.className = 'ghost small ai-entry34'; b.textContent = 'AI 生成';
      b.onclick = async () => {
        const st = await ensureAiReady('writing'); if (!st) return;
        try { const r = await aiTool('sign_write', ''); aiCandidateSheet('AI 签名', r.candidates || [r.text], t => { sig.value = t; }); }
        catch (e) { toast(uiErrText38(e)); }
      };
      sig.parentElement && sig.parentElement.appendChild(b);
    }
  }, 1800);

  /* ================= H. 象棋复盘 / 股票简报入口 ================= */
  setInterval(() => {
    const cxBody = document.getElementById('cxBody45');
    if (cxBody && !$('aiChessBtn34')) {
      const bar = cxBody.closest('.cx-layer') || cxBody.parentElement;
      const b = document.createElement('button');
      b.id = 'aiChessBtn34'; b.className = 'ghost small ai-entry34'; b.style.margin = '8px';
      b.innerHTML = ic('sparkles', 14) + ' AI 复盘讲解';
      b.onclick = async () => {
        const st = await ensureAiReady('chess'); if (!st) return;
        let moves = [];
        try { for (const k of Object.keys(localStorage)) { if (/cx|chess/i.test(k)) { const v = JSON.parse(localStorage.getItem(k)); const arr = Array.isArray(v) ? v : (v && v.moves); if (Array.isArray(arr) && arr.length) { moves = arr.map(x => typeof x === 'string' ? x : (x.text || x.notation || JSON.stringify(x))); break; } } } } catch {}
        const txt = await uiPrompt('粘贴棋谱（每步一行或用分号隔开），AI 只做讲解、不会替你走棋：', { def: moves.join('；') });
        if (!txt) return;
        toast('AI 复盘生成中…');
        try { const r = await A('/api/ai/chess-review', { method: 'POST', body: { moves: txt.split(/[；;\n]/).map(s => s.trim()).filter(Boolean), result: '' } }); aiResultCard('AI 复盘讲解', r.text, null); }
        catch (e) { if (window.chessReview1244) aiResultCard('本地规则复盘（AI 不可用时兜底）', chessReview1244(txt.split(/[；;\n]/).map(s => s.trim()).filter(Boolean)), null); else toast(uiErrText38(e)); }
      };
      bar && bar.appendChild(b);
    }
    const ps = document.getElementById('pageStock');
    if (ps && !ps.classList.contains('hidden') && !$('aiStockBtn34')) {
      const b = document.createElement('button');
      b.id = 'aiStockBtn34'; b.className = 'ghost small ai-entry34'; b.style.margin = '8px';
      b.innerHTML = ic('sparkles', 14) + ' AI 简报（站内模拟数据）';
      b.onclick = openAiStock34;
      const top = ps.querySelector('.wx-topbar') || ps.firstElementChild;
      if (top && top.nextSibling) ps.insertBefore(b, top.nextSibling); else ps.prepend(b);
    }
  }, 2000);
  window.openAiStock34 = async function () {
    const st = await ensureAiReady('stock'); if (!st) return;
    openModal(`<h3>${ic('sparkles', 18)} AI 股票简报</h3>
      <p class="b-meta">站内模拟数据 · AI 分析仅供参考，不构成投资建议。AI 不会预测涨跌、不会荐股。</p>
      <div id="aiStockBody34"><p class="b-meta">读取站内行情与持仓中…</p></div>
      <div class="field"><label>问 AI（基于上面这份站内数据）</label><input id="aiStockQ34" placeholder="如：我的持仓结构有什么特点？"></div>
      <div class="m-row"><button class="primary" id="aiStockAsk34">生成简报</button><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
    const ask = async () => {
      const body = $('aiStockBody34'); if (body) body.innerHTML = '<p class="b-meta">生成中…</p>';
      try {
        const r = await A('/api/ai/stock-brief', { method: 'POST', body: { question: ($('aiStockQ34') || {}).value || '' } });
        if (body) body.innerHTML = `<div class="ai34-card" style="white-space:pre-wrap; line-height:1.65;">${escH(r.text)}</div>
          <p class="ai-note34">${escH(r.disclaimer || '')} · 自选管理请在股票页长按股票操作（加/删自选均有确认）。</p>`;
      } catch (e) { if (body) body.innerHTML = '<p class="b-meta">' + escH(e.message) + '</p>'; }
    };
    $('aiStockAsk34').onclick = ask;
    ask();
  };

  /* ================= L. 快刷 AI ================= */
  setInterval(() => {
    const layer = document.getElementById('kuaishuaiLayer');
    if (layer && !layer.classList.contains('hidden') && !$('aiKqBtn34')) {
      const b = document.createElement('button');
      b.id = 'aiKqBtn34'; b.className = 'ghost small ai-entry34';
      b.style.cssText = 'position:absolute; right:10px; bottom:120px; z-index:5;';
      b.innerHTML = ic('sparkles', 14) + ' AI';
      b.onclick = openAiKqSheet34;
      layer.appendChild(b);
    }
  }, 2000);
  window.openAiKqSheet34 = async function () {
    const st = await ensureAiReady('writing'); if (!st) return;
    openModal(`<h3>${ic('sparkles', 18)} 快刷 AI 助手</h3>
      <div class="ai-chiprow34">
        <button class="ai-chip34" data-kq-ai="ks_comment">AI 生成评论</button>
        <button class="ai-chip34" data-kq-ai="ks_danmaku">弹幕助手</button>
        <button class="ai-chip34" data-kq-ai="ks_title">AI 写标题/简介/话题</button>
        <button class="ai-chip34" data-kq-ai="summary">AI 总结当前视频</button>
        <button class="ai-chip34" data-kq-ai="organize">收藏整理建议</button>
      </div>
      <div id="aiKqBody34"><p class="b-meta">选择一个功能。生成的评论/弹幕只回填，发送由你手动完成。</p></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
    const curTitle = () => { const el = document.querySelector('#kuaishuaiLayer .kq-title, #kuaishuaiLayer [class*=title]'); return el ? el.textContent.trim() : ''; };
    document.querySelectorAll('[data-kq-ai]').forEach(b => b.onclick = async () => {
      const box = $('aiKqBody34'); const kind = b.dataset.kqAi;
      if (box) box.innerHTML = '<p class="b-meta">生成中…</p>';
      try {
        if (kind === 'organize') {
          const r = await A('/api/ai/collection-organize', { method: 'POST', body: {} });
          const groups = Object.entries(r.groups || {});
          if (box) box.innerHTML = groups.length ? groups.map(([g, ids]) => `<div class="board-item">${escH(g)}：${ids.length} 条收藏</div>`).join('') + '<p class="ai-note34">' + escH(r.note || '') + '</p>' : '<p class="b-meta">暂无可整理的快刷收藏</p>';
          return;
        }
        if (kind === 'summary') {
          const title = curTitle() || '当前视频';
          const r = await aiTool('summarize', '视频标题/简介：' + title + '。说明：无视觉模型配置时，本总结仅基于标题、简介与评论等文本信息，未观看视频画面。');
          if (box) box.innerHTML = `<div class="ai34-card" style="white-space:pre-wrap;">${escH(r.text)}</div><p class="ai-note34">来源范围：标题/简介/评论文本（未调用视觉模型时不会假装看过画面）。</p>`;
          return;
        }
        const kw = await uiPrompt('输入视频内容或关键词：', { def: curTitle() });
        if (kw === null) { if (box) box.innerHTML = ''; return; }
        const r = await aiTool(kind, kw);
        const cands = r.candidates || [r.text];
        if (box) box.innerHTML = cands.map((c, i) => `<div class="board-item" style="cursor:pointer; white-space:pre-wrap;" data-kq-pick="${i}">${escH(c)}</div>`).join('') + '<p class="ai-note34">点选一条回填到评论/弹幕输入框，发送由你手动完成。</p>';
        box.querySelectorAll('[data-kq-pick]').forEach(el => el.onclick = () => {
          const inp = document.querySelector('#kuaishuaiLayer input[type=text], #kuaishuaiLayer textarea');
          if (inp) { inp.value = cands[Number(el.dataset.kqPick)]; inp.dispatchEvent(new Event('input')); inp.focus(); toast('已回填，请手动发送'); }
          else toast('先打开评论区再回填');
        });
      } catch (e) { if (box) box.innerHTML = '<p class="b-meta">' + escH(e.message) + '</p>'; }
    });
  };

  /* ================= I/K/G. 设置页 AI 大卡 + 画像 + 代付 + 管家记录 ================= */
  let aiCardBuilt = false;
  setInterval(async () => {
    if (aiCardBuilt || typeof me === 'undefined' || !me) return;
    const page = document.getElementById('pageSettings');
    if (!page) return;
    const anchor = page.querySelector('.me-status-card19') || page.querySelector('.me-card');
    if (!anchor) return;
    aiCardBuilt = true;
    const card = document.createElement('div');
    card.className = 'ai34-card';
    card.id = 'aiSettingsCard34';
    card.innerHTML = `
      <div class="ai34-row"><span class="hub34-ic">${ic('sparkles', 22)}</span>
        <div class="grow"><div style="font-weight:700; font-size:15.5px;">智能 AI 模式 <span class="ai-badge34">默认开启</span></div>
        <div class="b-meta" id="aiCardState34">加载中…</div></div>
        <input type="checkbox" class="ios-sw" id="aiModeSw34">
      </div>
      <div id="aiCardBody34" style="margin-top:10px;">
        <div class="ai-chiprow34">
          <button class="ai-chip34" id="aiOpenFriend34">AI 好友 / 管家</button>
          <button class="ai-chip34" id="aiOpenSupport34">AI 客服</button>
          <button class="ai-chip34" id="aiOpenTags34">我的 AI 标签</button>
          <button class="ai-chip34" id="aiOpenLogs34">管家执行记录</button>
        </div>
        <div class="ai34-row" style="margin-top:6px;"><div class="grow"><div style="font-weight:600;">允许 AI 收集偏好生成标签</div>
        <div class="b-meta">默认开，可随时关闭。仅按功能使用计数与 AI 工具类型生成标签，绝不采集私聊原文。</div></div>
        <input type="checkbox" class="ios-sw" id="aiOptinSw34"></div>
        <div class="ai34-row" style="margin-top:10px;"><div class="grow"><div style="font-weight:600;">AI 代付授权</div>
        <div class="b-meta">涉及钱，默认关闭。开启须支付密码确认，AI 才可在额度内代你购买商城商品、买卖站内模拟股票；转账与红包永远需你确认，AI 绝不经手支付密码。</div></div>
        <input type="checkbox" class="ios-sw" id="aiPaySw34"></div>
        <div class="ai34-row" style="margin-top:6px; gap:8px;">
          <label class="b-meta">单笔上限 ¥<input id="aiPaySingle34" type="number" min="0" style="width:76px;"></label>
          <label class="b-meta">每日上限 ¥<input id="aiPayDaily34" type="number" min="0" style="width:76px;"></label>
          <button class="ghost small" id="aiPaySave34">保存额度</button>
        </div>
        <div class="ai34-row" style="margin-top:12px;"><div class="grow"><div style="font-weight:600;">粒子消散动效</div>
        <div class="b-meta">删除/撤回/销毁时元素化作同色粒子消散（与 SVIP 中心同一设置）。</div></div>
        <input type="checkbox" class="ios-sw" id="fxModeSw34"></div>
        <div class="ai-chiprow34" id="fxLevelRow34">${[['弱', 1], ['均衡', 2], ['强', 3]].map(([n, lv]) => `<button class="ai-chip34" data-fx-level="${lv}">${n}</button>`).join('')}</div>
        <div class="ai34-row" style="margin-top:12px;"><div class="grow"><div style="font-weight:600; color:#e64340;">注销账号</div>
        <div class="b-meta">提交后进入 15 天冷静期，期间登录即可取消注销。</div></div>
        <button class="ghost small" id="aiDeleteEntry34">去注销</button></div>
      </div>`;
    anchor.after(card);
    const syncCard = async () => {
      const st = await getAiStatus(true);
      const state = $('aiCardState34'), sw = $('aiModeSw34');
      if (!st || !state) return;
      if (!st.eligible) { state.textContent = '管理员已为你的账号关闭 AI 功能'; sw.disabled = true; sw.checked = false; }
      else if (!st.global_on) { state.textContent = '管理员已关闭全站 AI'; sw.disabled = true; }
      else { state.textContent = st.configured ? `已用今日额度 ${st.used}/${st.quota}` : '管理员尚未配置 AI 服务（开关与额度照常可用）'; sw.disabled = false; sw.checked = !!st.ai_enabled; }
      const op = $('aiOptinSw34'); if (op) op.checked = !!st.profile_optin;
      const pay = $('aiPaySw34'); if (pay) pay.checked = !!(st.pay && st.pay.on);
      const ps = $('aiPaySingle34'); if (ps && document.activeElement !== ps) ps.value = st.pay ? (st.pay.single_cents / 100 || '') : '';
      const pd = $('aiPayDaily34'); if (pd && document.activeElement !== pd) pd.value = st.pay ? (st.pay.daily_cents / 100 || '') : '';
      const fx = $('fxModeSw34'); if (fx) fx.checked = !!window.DissolveFX.cfg.on;
      document.querySelectorAll('[data-fx-level]').forEach(b => b.classList.toggle('on', Number(b.dataset.fxLevel) === window.DissolveFX.cfg.level));
      applyAiVisibility();
    };
    syncCard();
    $('aiModeSw34').addEventListener('change', async e => {
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { ai_enabled: e.target.checked } });
      if (!r) { e.target.checked = !e.target.checked; return; }
      patchAiStatus34({ ai_enabled: e.target.checked }); applyAiVisibility();
      toast('智能 AI 模式已' + (e.target.checked ? '开启' : '关闭')); syncCard();
    });
    $('aiOptinSw34').addEventListener('change', async e => {
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { ai_profile_optin: e.target.checked } });
      if (!r) { e.target.checked = !e.target.checked; return; }
      toast(e.target.checked ? '已开启偏好收集（可随时在「我的 AI 标签」清空）' : '已停止收集（已有标签保留，可一键清空）');
    });
    $('aiPaySw34').addEventListener('change', async e => {
      let pw = null;
      if (e.target.checked) { pw = await pinPadAsk({ title: '开启 AI 代付确认', sub: '输入支付密码确认预授权' }); if (pw === null) { e.target.checked = false; return; } }
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { pay: { on: e.target.checked }, ...(pw ? { pay_password: pw } : {}) } });
      if (!r) { e.target.checked = !e.target.checked; return; }
      toast('AI 代付授权已' + (e.target.checked ? '开启（请设定额度）' : '关闭'));
    });
    $('aiPaySave34').onclick = async () => {
      const pw = await pinPadAsk({ title: '代付额度确认', sub: '输入支付密码确认额度' }); if (pw === null) return;
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { pay: { single_yuan: Number($('aiPaySingle34').value || 0), daily_yuan: Number($('aiPayDaily34').value || 0) }, pay_password: pw } });
      toast(r ? '代付额度已保存' : '保存失败');
    };
    $('fxModeSw34').addEventListener('change', e => { window.DissolveFX.setCfg({ on: e.target.checked }, true); toast('粒子消散已' + (e.target.checked ? '开启' : '关闭')); });
    document.querySelectorAll('[data-fx-level]').forEach(b => b.onclick = () => { window.DissolveFX.setCfg({ level: Number(b.dataset.fxLevel) }, true); syncCard(); });
    /* (37·G3) 设置卡入口与消息列表共用同一个管家会话（openAiContact36('butler')，同一 contact/同一历史） */
    $('aiOpenFriend34').onclick = () => { if (typeof window.openAiContact36 === 'function') window.openAiContact36('butler'); else window.openAiFriend34(); };
    $('aiOpenSupport34').onclick = () => window.openAiSupport34();
    $('aiOpenTags34').onclick = () => window.openAiTags34();
    $('aiOpenLogs34').onclick = () => window.openAiLogs34();
    $('aiDeleteEntry34').onclick = () => window.openDeleteFlow34();
  }, 1600);

  window.openAiSupport34 = async function () {
    openModal(`<h3>${ic('chat', 18)} AI 客服</h3>
      <div id="aiSupportList34" style="max-height:44vh; overflow-y:auto;"><div class="ai-msg34 ai">你好，我是小聊的 AI 客服。发名片、闪照、SVIP、找回密码、注销账号等问题都可以问我。<div class="ai-note34">常见问题由知识库直接回答；复杂问题由 AI 生成，仅供参考；答不了会引导你找站长。</div></div></div>
      <div class="field" style="margin-top:8px;"><div style="display:flex; gap:8px;"><input id="aiSupportInput34" placeholder="输入你的问题…" style="flex:1;"><button class="primary" id="aiSupportSend34">发送</button></div></div>`, { keepCenter: true });
    const send = async () => {
      const inp = $('aiSupportInput34'); const q = inp.value.trim(); if (!q) return;
      inp.value = '';
      const list = $('aiSupportList34');
      list.insertAdjacentHTML('beforeend', `<div class="ai-msg34 me">${escH(q)}</div>`);
      const r = await Aq('/api/ai/support', { method: 'POST', body: { question: q } });
      list.insertAdjacentHTML('beforeend', `<div class="ai-msg34 ai">${escH(r ? r.answer : '服务暂时不可用，请联系站长')}<div class="ai-note34">${r && r.source === 'faq' ? '来自官方知识库' : 'AI 生成，仅供参考'}</div></div>`);
      list.scrollTop = list.scrollHeight;
    };
    $('aiSupportSend34').onclick = send;
    $('aiSupportInput34').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
  };
  window.openAiTags34 = async function () {
    const r = await Aq('/api/ai/profile');
    if (!r) { toast('画像服务暂时不可用'); return; }
    openModal(`<h3>${ic('tag', 18)} 我的 AI 标签</h3>
      ${r.optin ? '' : '<p class="b-meta">你还没有开启「允许 AI 收集偏好生成标签」，开启后才会开始生成（绝不采集私聊原文）。</p>'}
      ${r.tags && r.tags.length ? `<div class="ai-chiprow34">${r.tags.map(t => `<span class="ai-chip34">${escH(t.category)} · ${escH(t.tag)}（${t.weight}）</span>`).join('')}</div>` : '<p class="b-meta">暂时还没有标签。</p>'}
      ${r.summary ? `<div class="ai34-card" style="white-space:pre-wrap; line-height:1.65;">${escH(r.summary)}</div>` : '<p class="b-meta">数据较少，暂时无法生成总结。</p>'}
      <div class="m-row"><button class="ghost" id="aiTagsRegen34">重新生成</button><button class="ghost" id="aiTagsClear34" style="color:#e64340;">一键清空标签与小结</button><button class="primary" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
    const rg = $('aiTagsRegen34'); if (rg) rg.onclick = async () => { const x = await Aq('/api/ai/profile/regen', { method: 'POST', body: {} }); toast(x ? (x.msg || '已重新生成') : '生成失败'); closeModal(); window.openAiTags34(); };
    const cl = $('aiTagsClear34'); if (cl) cl.onclick = async () => { await Aq('/api/ai/profile/clear', { method: 'POST', body: {} }); toast('标签与小结已清空'); closeModal(); };
  };
  window.openAiLogs34 = async function () {
    const r = await Aq('/api/ai/agent/logs');
    const rows = (r && r.rows) || [];
    openModal(`<h3>${ic('list', 18)} 管家执行记录</h3>
      <div style="max-height:50vh; overflow-y:auto;">${rows.map(x => `<div class="board-item"><div style="font-size:13.5px;">${escH(x.summary || x.tool)}</div><div class="b-meta">${new Date(x.created_at).toLocaleString('zh-CN')} · ${escH(x.tool)}${x.risk === 'banned' ? ' · 已拦截（永久禁止）' : ''}</div></div>`).join('') || '<p class="b-meta">暂无记录</p>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
  };

  /* ================= O. 注销挽留 + 冷静期 ================= */
  window.openDeleteFlow34 = function () {
    const reasons = ['消息太多打扰频繁', '功能不好用', '不想继续使用社交软件', '账号安全隐私顾虑', '其他原因'];
    openModal(`<h3>真的要离开小聊吗？</h3>
      <p class="b-meta" style="line-height:1.7;">注销后，你的动态、装扮、钱包余额与云端数据会被清除；好友那边的聊天记录会保留（显示为已注销账号）。提交后有 15 天冷静期，期间登录即可取消。</p>
      <div class="field"><label>离开的原因（单选）</label>
      ${reasons.map((r, i) => `<label style="display:flex; gap:8px; align-items:center; padding:7px 0;"><input type="radio" name="delReason34" value="${r}" ${i === 0 ? 'checked' : ''}> ${r}</label>`).join('')}</div>
      <div class="m-row"><button class="primary" id="delStay34">再想想，我不注销了</button></div>
      <div style="text-align:center; margin-top:4px;"><button class="ghost" id="delGo34" style="color:#e64340;">继续注销，进入 15 天冷静期</button></div>`, { keepCenter: true });
    $('delStay34').onclick = () => { const box = document.getElementById('modalBox'); if (box) window.DissolveFX.play(box, {}); closeModal(); };
    $('delGo34').onclick = async () => {
      const reason = (document.querySelector('input[name=delReason34]:checked') || {}).value || '其他原因';
      const pw = await uiPrompt('请输入登录密码确认注销：', { password: true });
      if (!pw) return;
      const r = await Aq('/api/del34/request', { method: 'POST', body: { reason, password: pw } });
      if (!r || !r.ok) { toast('注销提交失败（密码可能不正确）'); return; }
      showCoolingInfo34(r.pending_delete_at);
    };
  };
  function showCoolingInfo34(at) {
    const remain = Math.max(0, at - Date.now());
    const d = Math.floor(remain / 86400000), h = Math.floor((remain % 86400000) / 3600000);
    openModal(`<h3>已进入注销冷静期</h3>
      <div class="ai34-card" style="line-height:1.8; font-size:13.5px;">
        1. 冷静期共 15 天，期间你的账号处于冻结状态，旧登录凭证已失效。<br>
        2. 冷静期内<b>任意一次成功登录</b>都会自动取消注销，全部数据完整保留。<br>
        3. 我们会在第 1、7、13 天通过站内推送与绑定邮箱提醒你。<br>
        4. 15 天内未登录，账号云端数据将被清除，好友侧聊天记录保留并显示「已注销账号」。
      </div>
      <div class="del34-count">距离自动注销还剩 ${d} 天 ${h} 小时</div>
      <div class="m-row"><button class="primary" id="delCoolOk34">我知道了</button></div>`, { keepCenter: true });
    $('delCoolOk34').onclick = () => { try { localStorage.removeItem('xc_token'); } catch {} location.reload(); };
  }
  /* 欢迎回来卡（登录挽回后） */
  setInterval(() => {
    if (typeof me !== 'undefined' && me && sessionStorage.getItem('xc_restored34')) {
      sessionStorage.removeItem('xc_restored34');
      openModal(`<h3>欢迎回来！</h3><p class="b-meta" style="line-height:1.7;">你的注销申请已在登录时自动取消，聊天记录、装扮与资产全部完整保留。很高兴你回来。</p>
        <div class="m-row"><button class="primary" onclick="closeModal()">继续使用小聊</button></div>`, { keepCenter: true });
    }
  }, 2000);
  /* 已注销好友的聊天窗顶部提示 */
  const installDeletedHint = () => {
    if (!window.openChat || window.openChat.__del34) return;
    const orig = window.openChat;
    const wrapped = async function (...args) {
      const r = await orig.apply(this, args);
      try {
        if (typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private') {
          const st = await Aq('/api/del34/peer-status/' + currentChat.id);
          const list = document.getElementById('msgList');
          /* (v1.16.4·C) 切到正常会话清掉残留提示（旧版只加不删） */
          if (!(st && st.status === 'deleted')) { const h = document.getElementById('deletedHint34'); if (h) h.remove(); }
          if (st && st.status === 'deleted' && list && !document.getElementById('deletedHint34')) {
            const div = document.createElement('div');
            div.id = 'deletedHint34'; div.className = 'deleted-hint34';
            div.textContent = '该账号已注销，以下为历史聊天记录';
            list.parentElement && list.parentElement.insertBefore(div, list);
          }
        }
      } catch {}
      return r;
    };
    wrapped.__del34 = true;
    window.openChat = wrapped;
  };
  setInterval(installDeletedHint, 1500);

  /* ================= P. 骨架屏 + 行为埋点 ================= */
  setInterval(() => {
    const sl = document.getElementById('sideList');
    if (sl && !sl.children.length && typeof me !== 'undefined' && me && !$('skel34')) {
      const sk = document.createElement('div');
      sk.id = 'skel34'; sk.className = 'skel34';
      sk.innerHTML = '<div class="skel34-row"></div>'.repeat(6);
      sl.appendChild(sk);
    }
    if (sl && sl.children.length > 1) { const sk = $('skel34'); if (sk) sk.remove(); }
  }, 900);
  const NAV_BEACON = { stock: 'stock', music: 'music', moments: 'moments', wallet: 'wallet' };
  const installBeacon = () => {
    if (!window.switchNav || window.switchNav.__b34) return;
    const orig = window.switchNav;
    const wrapped = function (nav, ...rest) {
      const r = orig.call(this, nav, ...rest);
      const kind = NAV_BEACON[nav];
      if (kind) Aq('/api/ai/behavior', { method: 'POST', body: { kind: 'feature_use', detail: kind } });
      return r;
    };
    wrapped.__b34 = true;
    window.switchNav = wrapped;
  };
  setInterval(installBeacon, 1500);
  const installKqBeacon = () => {
    if (!window.openKuaishuai || window.openKuaishuai.__b34) return;
    const orig = window.openKuaishuai;
    const wrapped = function (...args) { Aq('/api/ai/behavior', { method: 'POST', body: { kind: 'feature_use', detail: 'kuaishuai' } }); return orig.apply(this, args); };
    wrapped.__b34 = true;
    window.openKuaishuai = wrapped;
  };
  setInterval(installKqBeacon, 1500);

  /* 启动后同步一次 AI 入口可见性 */
  setTimeout(applyAiVisibility, 2500);

  /* (34) C 补漏：旧轮次模块（24/25/27/28/29/30）仍会往 #featureHub 注入 emoji 重复格
     （🎬直播/📺快刷/➕添加好友/📁文件中心/🎟彩票/🎨个性装扮）——这些功能在 hub34 分区里
     都已有 IC20 正式入口，注入格一律清除（只删重复入口，功能本身不删）。 */
  setInterval(() => {
    const hub = document.getElementById('featureHub');
    if (!hub) return;
    hub.querySelectorAll('#hubKq, #hubAddFriend24, #hubLottery29, #hubDress30, #fc25HubBtn, [data-f27], .hub-tile').forEach(n => n.remove());
  }, 1200);
})();
