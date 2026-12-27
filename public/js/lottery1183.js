/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* lottery1183 彩票一体化全屏页（仅娱乐模拟 · 非官方彩票）
 * 入口：window.openLottery1183()，并覆盖 window.openLottery29（旧入口全走新页；
 * bundle-features.js 懒加载后会重写 openLottery29，故用属性陷阱锁住赋值）。
 * 样式：/css/lottery1183.css（未引入时自动注入）
 * 鉴权：localStorage xc_token，每次请求现取，Bearer 头仿 trade118.js api()。
 * 接口契约（后端并行开发，字段容错读取，未就绪友好提示、不造假数据）：
 *   GET  /api/lottery1183/state|games|draws|orders|ledger|keep|hebuy|scratch|instant
 *   POST /api/lottery1183/buy {game_id,mode:single|compound|dantuo,reds,blues,
 *        dan_reds,tuo_reds,append,multiple,idem,pay_password}
 *   POST /quickpick {game_id,count} · /keep · /keep/:id/buy · /hebuy
 *        /hebuy/:id/join · /guess · /scratch/buy {scratch_id,count,pay_password,idem}
 *        /scratch/:id/reveal · /instant/draw {instant_id,pay_password,idem}
 * 金额字段容错：*_cents 按分读，裸 amount/price/balance 按元读（>10000 疑似分时仍按字段名）。 */
(() => {
  'use strict';
  if (window.__xcLottery1183) return;
  window.__xcLottery1183 = true;

  const B = '/api/lottery1183';
  const DISCLAIMER = '仅娱乐模拟 · 非官方彩票 · 奖金为站内虚拟金额';
  const VIEWS = [['home', '首页'], ['pick', '选号投注'], ['draws', '开奖'], ['orders', '我的订单'],
    ['ledger', '奖金流水'], ['scratch', '刮刮乐'], ['instant', '即开抽奖']];
  /* 接口未下发彩种规格时的标准规格兜底（仅作选号形状，投注仍以服务端校验为准） */
  const FALLBACK_GAMES = [
    { id: 'ssq', name: '双色球式', red_max: 33, red_count: 6, blue_max: 16, blue_count: 1, price_cents: 200, appendable: false },
    { id: 'dlt', name: '大乐透式', red_max: 35, red_count: 5, blue_max: 12, blue_count: 2, price_cents: 200, appendable: true, append_price_cents: 100 },
  ];

  const S = {
    root: null, view: 'home', busy: false, seq: 0,
    state: null, games: [], draws: [], orders: [], ledger: [],
    keep: [], hebuy: [], scratchTypes: [], scratchMine: [], scratchHistory: [], scratchQueue: [], instantTypes: [], lotAccountCents: 0, theme: (function(){try{return localStorage.getItem('xc_lot_theme')||'deepblue'}catch(e){return 'deepblue'}})(),
    orderFilter: 'all', pickTab: 'keep',
    gameId: '', mode: 'single', reds: new Set(), blues: new Set(),
    dan: new Set(), tuo: new Set(), append: false, multiple: 1, cart: [],
    guess: { reds: new Set(), blues: new Set(), amount: '10' }, guessSel: {},
    scratchCard: null, instantLast: null, timers: [], cdDueFired: {},
  };

  /* ---------- 工具 ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const pick = (o, keys, dflt) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return dflt; };
  const asList = d => Array.isArray(d) ? d
    : (d && (d.items || d.list || d.rows || d.games || d.draws || d.orders || d.ledger ||
      d.keep || d.hebuy || d.scratch || d.instant || d.types || d.data)) || [];
  const idem = () => 'l83-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const pad2 = n => String(n).padStart(2, '0');
  function fmtMoney(cents){var v=num(cents)/100,a=Math.abs(v),s=v<0?'-':'';if(a>=1e12)return s+'¥'+(a/1e12).toFixed(2)+'万亿';if(a>=1e8)return s+'¥'+(a/1e8).toFixed(2)+'亿';if(a>=1e6)return s+'¥'+(a/1e4).toFixed(1)+'万';return s+'¥'+a.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});}
  /* 容错取金额（返回分）：优先 *_cents，其次裸字段按元 */
  function centsOf(o, base) {
    if (!o || typeof o !== 'object') return null;
    if (o[base + '_cents'] != null) return num(o[base + '_cents']);
    if (o[base] != null) return Math.round(num(o[base]) * 100);
    return null;
  }
  function moneyOf(o, bases) {
    for (const b of bases) { const c = centsOf(o, b); if (c != null) return c; }
    return null;
  }
  const fmtCents = c => c == null ? '--' : fmtMoney(c);
  function parseTime(t) {
    if (t == null || t === '') return 0;
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
    const d = new Date(t).getTime();
    return Number.isFinite(d) ? d : 0;
  }
  function fmtTime(t) {
    const ms = parseTime(t); if (!ms) return t ? String(t) : '';
    const d = new Date(ms);
    return `${d.getMonth() + 1}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function fmtCd(ms) {
    if (ms <= 0) return '开奖中';
    const s = Math.ceil(ms / 1000);
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    if (d > 0) return `${d}天 ${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
    return `${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
  }
  const comb = (n, k) => {
    if (k < 0 || n < k) return 0;
    k = Math.min(k, n - k); let r = 1;
    for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
    return Math.round(r);
  };
  const sorted = set => [...set].sort((a, b) => a - b);
  const sample = (max, k, exclude) => {
    const p = new Set(exclude || []);
    while (p.size < k + (exclude ? exclude.size : 0)) p.add(1 + Math.floor(Math.random() * max));
    return new Set([...p].filter(x => !(exclude && exclude.has(x))));
  };
  const ICONS = {
    ticket: '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.2a2.8 2.8 0 0 0 0 5.6V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.2a2.8 2.8 0 0 0 0-5.6V8Z"/><path d="M13.5 7.5v2M13.5 11v2M13.5 15v1.5" stroke-dasharray="0.1 3.4"/>',
    bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
    dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.2" cy="8.2" r="1.15" fill="currentColor" stroke="none"/><circle cx="15.8" cy="8.2" r="1.15" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="8.2" cy="15.8" r="1.15" fill="currentColor" stroke="none"/><circle cx="15.8" cy="15.8" r="1.15" fill="currentColor" stroke="none"/>',
    keep: '<path d="M6 3.5h12V21l-6-4.2L6 21z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.8"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    scratch: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M3 10h18M7 15h4"/>',
    zap: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>',
    list: '<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
    wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    award: '<circle cx="12" cy="9" r="5.5"/><path d="M8.8 13.5 7 21l5-2.6L17 21l-1.8-7.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13.5h9L17.5 7M10 11v6M14 11v6"/>',
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="M10.3 8.8 15.5 12l-5.2 3.2z"/>',
  };
  const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  let toastTimer = 0;
  function toast(msg) {
    if (!S.root) { try { window.toast && window.toast(msg); } catch {} return; }
    let el = S.root.querySelector('.l83-toast');
    if (!el) { el = document.createElement('div'); el.className = 'l83-toast'; S.root.appendChild(el); }
    el.textContent = msg; el.style.display = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2600);
  }

  /* ---------- API（仿 trade118.js） ---------- */
  const _lotIdem = {};
  async function api(path, opts = {}) {
    const token = localStorage.getItem('xc_token') || '';
    /* v1.23.57 彩票动钱接口自动带稳定幂等键（同参重试复用、成功/明确失败清键） */
    const isMoney = (opts.method || 'GET').toUpperCase() !== 'GET' && /\/lottery1183\/(buy|guess|keep\/\d+\/buy|hebuy(\/\d+\/join)?|scratch\/buy|instant\/draw|account\/(recharge|withdraw))(\?|$)/.test(path);
    let idemKey = '', idemSig = '';
    if (isMoney) {
      /* v1.23.63 单键统一：签名不含各业务现生成的幂等字段（否则每次重试签名都变、缓存永不命中），
         请求头与请求体改写为同一把稳定键，杜绝「幂等键不一致」400 与结果未知重试重复扣款。 */
      const b = { ...(opts.body || {}) };
      delete b.pay_password; delete b.pay_pin; delete b.face_proof;
      delete b.idem; delete b.idem_key; delete b.idempotency_key;
      idemSig = path + '|' + JSON.stringify(b);
      const hit = _lotIdem[idemSig];
      if (hit && Date.now() - hit.at < 10 * 60000) idemKey = hit.key;
      else { idemKey = 'lot' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); _lotIdem[idemSig] = { key: idemKey, at: Date.now() }; }
      if (opts.body && typeof opts.body === 'object') {
        opts = { ...opts, body: { ...opts.body, idem_key: idemKey } };
        if (opts.body.idempotency_key) opts.body.idempotency_key = idemKey;
        if (opts.body.idem) opts.body.idem = idemKey;
      }
    }
    const r = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(idemKey ? { 'Idempotency-Key': idemKey } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    /* fix1302 409 pending/408/5xx 均结果未知不清键（旧版 5xx 清键重试换新键双扣）；
       成功或明确 4xx 业务拒绝才清键。断网 fetch 抛错不走到这里，键天然保留。 */
    if (idemSig && r.status !== 409 && r.status !== 408 && r.status < 500) delete _lotIdem[idemSig];
    if (!r.ok || (d && d.code !== undefined && d.code !== 0 && d.code !== '0')) {
      const e = new Error(d.msg || d.message || (r.status === 401 ? '请先登录' : '请求失败（' + r.status + '）'));
      e.status = r.status; e.data = d; throw e;
    }
    if (d && d.code !== undefined && d.data !== undefined) {
      return Array.isArray(d.data) ? d.data
        : (d.data && typeof d.data === 'object' ? { ...d.data, msg: d.data.msg || d.msg } : d.data);
    }
    return d;
  }
  const friendlyErr = (e, what) => (e && (e.status === 404 || e.status === 405))
    ? what + '接口尚未就绪，请稍后再试（后端上线后自动可用）'
    : ((e && e.message) || what + '失败');

  /* ---------- 彩种规格归一 ---------- */
  function normGame(g, idx) {
    if (!g || typeof g !== 'object') return null;
    const name = String(pick(g, ['name', 'title', 'game_name'], '彩种' + (idx + 1)));
    const isDlt = /大乐透|dlt|daletou/i.test(name + ' ' + pick(g, ['code', 'type'], ''));
    const dflt = isDlt ? FALLBACK_GAMES[1] : FALLBACK_GAMES[0];
    const cd = (g.current_draw && typeof g.current_draw === 'object') ? g.current_draw : {};
    const blueCountRaw = pick(g, ['blue_count', 'back_count', 'back_pick'], null);
    return {
      raw: g,
      id: pick(g, ['id', 'game_id', 'code', 'type'], dflt.id),
      code: pick(g, ['code'], ''),
      kind: pick(g, ['kind'], 'numbers'),
      name,
      redMax: num(pick(g, ['red_max', 'front_max', 'front_pool', 'red_range'], dflt.red_max)) || dflt.red_max,
      redCount: num(pick(g, ['red_count', 'front_count', 'front_pick', 'red_pick'], dflt.red_count)) || dflt.red_count,
      blueMax: num(pick(g, ['blue_max', 'back_max', 'back_pool', 'blue_range'], dflt.blue_max)) || dflt.blue_max,
      blueCount: blueCountRaw == null ? dflt.blue_count : num(blueCountRaw),
      priceCents: moneyOf(g, ['price', 'ticket_price', 'bet_price']) ?? 200,
      appendable: pick(g, ['appendable', 'allow_append'], isDlt) !== false && pick(g, ['appendable', 'allow_append'], isDlt) !== 0,
      appendPriceCents: moneyOf(g, ['append_price', 'append_fee']) ?? 100,
      poolCents: moneyOf(g, ['pool', 'prize_pool', 'jackpot']),
      period: pick(cd, ['issue', 'period'], pick(g, ['period', 'issue', 'current_period', 'next_period'], '')),
      nextDrawAt: parseTime(pick(cd, ['close_at', 'draw_at'], pick(g, ['next_draw_at', 'draw_at', 'next_at', 'deadline_at', 'close_at'], ''))),
      enabled: pick(g, ['enabled', 'on'], true) !== false && pick(g, ['enabled', 'on'], true) !== 0,
      desc: pick(g, ['desc', 'description', 'rule'], ''),
      matches: Array.isArray(g.matches) ? g.matches : [],
    };
  }
  const pickGames = () => S.games.filter(g => g.kind !== 'guess');
  const curGame = () => pickGames().find(g => String(g.id) === String(S.gameId)) || pickGames()[0] || normGame(FALLBACK_GAMES[0], 0);
  const gameById = id => S.games.find(g => String(g.id) === String(id));
  function extractNumbers(o) {
    if (!o || typeof o !== 'object') return { reds: [], blues: [] };
    if (Array.isArray(o.winning_front) || Array.isArray(o.winning_back)) {
      const toA = v => (Array.isArray(v) ? v.map(Number).filter(x => x > 0) : []);
      return { reds: toA(o.winning_front), blues: toA(o.winning_back), dan: [], tuo: [] };
    }
    if (Array.isArray(o)) return { reds: o.map(Number).filter(x => x > 0), blues: [], dan: [], tuo: [] };
    if (Array.isArray(o.picks)) return { reds: o.picks.map(Number).filter(x => x > 0), blues: [], dan: [], tuo: [] };
    const n = (o.picks && typeof o.picks === 'object') ? o.picks
      : (o.numbers && typeof o.numbers === 'object') ? o.numbers : o;
    const toArr = v => Array.isArray(v) ? v.map(Number).filter(x => x > 0)
      : (typeof v === 'string' ? v.split(/[,\s|/]+/).map(Number).filter(x => x > 0) : []);
    return {
      reds: toArr(pick(n, ['reds', 'red', 'front', 'dan_reds'], [])),
      blues: toArr(pick(n, ['blues', 'blue', 'back'], [])),
      dan: toArr(pick(n, ['dan_reds', 'dan', 'bankers'], [])),
      tuo: toArr(pick(n, ['tuo_reds', 'tuo', 'drags'], [])),
    };
  }
  function ballsHtml(reds, blues, opts = {}) {
    const hitR = new Set(opts.hitReds || []), hitB = new Set(opts.hitBlues || []);
    const dan = new Set(opts.dan || []);
    const r = (reds || []).map(n =>
      `<span class="l83-ball mini win${dan.has(n) ? ' dan' : ''}${hitR.has(n) ? ' hit' : ''}">${n}</span>`).join('');
    const b = (blues || []).map(n =>
      `<span class="l83-ball mini win blue${hitB.has(n) ? ' hit' : ''}">${n}</span>`).join('');
    return `<span class="l83-ballrow">${r}${b ? '<span class="sep">|</span>' + b : ''}</span>`;
  }
  function taxHtml(o) {
    const gross = moneyOf(o, ['prize_gross', 'gross_prize', 'gross', 'prize', 'win_amount', 'amount_gross']);
    const tax = moneyOf(o, ['tax', 'tax_amount']);
    const net = moneyOf(o, ['prize_net', 'net_prize', 'net_amount', 'net', 'prize_after_tax']);
    if (gross == null && net == null) return '';
    const g = gross != null ? gross : (net || 0) + (tax || 0);
    const t = tax != null ? tax : Math.max(0, g - (net || 0));
    const n = net != null ? net : g - t;
    return `<div class="l83-tax"><span>税前 <b>${fmtMoney(g)}</b></span><span>税额 <b>${fmtMoney(t)}</b></span>` +
      `<span>税后到账 <span class="net">${fmtMoney(n)}</span></span></div>`;
  }

  /* ---------- 骨架 ---------- */
  function ensureCss() {
    if (document.querySelector('link[href*="lottery1183.css"]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = '/css/lottery1183.css?v=1349';
    document.head.appendChild(l);
  }
  function openLottery1183() {
    ensureCss();
    if (S.root) { S.root.style.display = ''; loadState(true); return; }
    const root = document.createElement('div');
    root.id = 'lottery1183Root';
    root.className = 'l83-layer l83-theme-' + S.theme;
    root.innerHTML = `
      <div class="l83-head">
        <button class="l83-back" data-act="back" aria-label="返回彩票上一级">${icon('back', 20)}</button>
        <div class="l83-title">${icon('ticket', 20)}<span data-role="title">彩票</span><span class="l83-sim-badge">娱乐模拟</span></div>
        <div class="l83-head-right"><div class="l83-head-bal"><small>站内余额</small><span data-role="bal">--</span></div></div>
      </div>
      <div class="l83-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}</span></div>
      <nav class="l83-tabs">${VIEWS.map(([v, t]) =>
        `<button class="l83-tab${v === S.view ? ' on' : ''}" data-view="${v}">${t}</button>`).join('')}</nav>
      <div class="l83-themebar" aria-label="彩票主题">${[['deepblue','深蓝科技'],['green','墨绿'],['purple','紫蓝'],['white','白色经典'],['gold','暖金']].map(([k,t])=>`<button data-act="lotTheme" data-id="${k}" class="${S.theme===k?'on':''}">${t}</button>`).join('')}</div>
      <div class="l83-body" data-role="body"></div>`;
    document.body.appendChild(root);
    S.root = root;
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    document.addEventListener('visibilitychange', onVis);
    document.body.classList.add('tabs-scroll-hide17'); /* 打开期间藏底栏（同旧彩票层口径，关闭复位） */
    switchView(S.view);
  }
  function closeLottery1183() {
    stopTimers(); S.seq++;
    document.removeEventListener('visibilitychange', onVis);
    if (S.root) S.root.remove();
    S.root = null;
    document.body.classList.remove('tabs-scroll-hide17');
    if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
  }
  function onVis() { if (!document.hidden && S.root) loadState(true); }
  function stopTimers() { S.timers.forEach(clearInterval); S.timers = []; }
  const body = () => S.root && S.root.querySelector('[data-role="body"]');
  const loadingHtml = '<div class="l83-wrap"><div class="l83-loading"><span class="l83-spin"></span>加载中…</div></div>';
  const emptyHtml = (msg, retry) => `<div class="l83-empty">${icon('ticket', 30)}<br>${esc(msg)}` +
    `${retry ? '<br><button data-act="retry">重新加载</button>' : ''}</div>`;
  function paintBal() {
    const el = S.root && S.root.querySelector('[data-role="bal"]');
    if (!el) return;
    const st = S.state || {};
    const c = moneyOf(st, ['wallet', 'balance', 'wallet_balance', 'margin_balance', 'available']) ??
      moneyOf(st.wallet || {}, ['balance']) ?? moneyOf(st.margin || {}, ['balance']);
    el.textContent = fmtCents(c);
  }
  function switchView(v) {
    S.view = v;
    stopTimers();
    if (!S.root) return;
    S.root.querySelectorAll('.l83-tab').forEach(t => t.classList.toggle('on', t.dataset.view === v));
    ({ home: viewHome, pick: viewPick, draws: viewDraws, orders: viewOrders,
       ledger: viewLedger, scratch: viewScratch, instant: viewInstant }[v] || viewHome)();
    startTicker();
  }
  /* 倒计时本地走字；到点只刷新一次数据（服务端结算后出结果） */
  function startTicker() {
    const tick = () => {
      if (!S.root || document.hidden) return;
      let due = false;
      S.root.querySelectorAll('[data-l83-cd]').forEach(el => {
        const at = Number(el.dataset.l83Cd) || 0;
        if (!at) return;
        const left = at - Date.now();
        const txt = fmtCd(left);
        if (el.textContent !== txt) el.textContent = txt;
        if (left <= 0 && !S.cdDueFired[at]) { S.cdDueFired[at] = 1; due = true; }
      });
      if (due) setTimeout(() => { if (S.root) loadState(true).then(() => switchView(S.view)); }, 1200);
    };
    tick();
    S.timers.push(setInterval(tick, 1000));
  }

  /* ---------- 数据加载 ---------- */
  async function loadState(silent) {
    const my = ++S.seq;
    try {
      const st = await api(B + '/state');
      if (my !== S.seq || !S.root) return st;
      S.state = st || {}; if(st.lot_account) S.lotAccountCents = num(st.lot_account.balance_cents);
      const games = asList(pick(st, ['games', 'game_list'], [])).length
        ? asList(st.games) : [];
      if (games.length) S.games = games.map(normGame).filter(Boolean);
      if (Array.isArray(st.draws) || st.recent_draws) S.draws = asList(st.draws || st.recent_draws);
      if (!S.gameId && S.games[0]) S.gameId = S.games[0].id;
      paintBal();
      return st;
    } catch (e) {
      if (!silent && my === S.seq) toast(friendlyErr(e, '彩票'));
      return null;
    }
  }
  async function loadGames() {
    if (S.games.length) return S.games;
    try {
      const d = await api(B + '/games');
      const list = asList(d).length ? asList(d) : asList(pick(d, ['games'], []));
      if (list.length) S.games = list.map(normGame).filter(Boolean);
    } catch { /* state 已兜底 */ }
    if (!S.games.length) S.games = FALLBACK_GAMES.map(normGame);
    if (!S.gameId && S.games[0]) S.gameId = S.games[0].id;
    return S.games;
  }
  async function ensureBase() {
    if (!S.state) await loadState(true);
    await loadGames();
  }

  /* ---------- 首页 ---------- */
  async function viewHome() {
    body().innerHTML = loadingHtml;
    const my = S.seq;
    await ensureBase();
    if (!S.root || S.view !== 'home') return;
    if (!S.draws.length) {
      try { S.draws = asList(await api(B + '/draws')); } catch { /* 首页开奖区容错 */ }
    }
    if (!S.root || S.view !== 'home') return;
    renderHome();
  }
  function announceHtml() {
    const st = S.state || {};
    const ann = pick(st, ['announce', 'announcement', 'notice'], '') ||
      (st.config && st.config.announce) || '';
    const annList = asList(pick(st, ['announcements', 'notices'], []));
    const blessing = pick(st, ['blessing', 'blessing_text', 'wish'], '');
    let h = '';
    const annText = typeof ann === 'string' ? ann
      : (ann && (ann.title || ann.content || ann.body) ? [ann.title, ann.content || ann.body].filter(Boolean).join('\n') : '');
    const first = annList[0];
    const listText = first ? [first.title, first.content || first.text].filter(Boolean).join('\n') : '';
    const text = annText || listText;
    if (text) h += `<div class="l83-card"><div class="l83-announce">${icon('bell', 18)}<div class="t"><b>公告</b>\n${esc(text)}</div></div></div>`;
    const blessingText = typeof blessing === 'string' ? blessing
      : (blessing && (blessing.body || blessing.title) ? [blessing.title, blessing.body].filter(Boolean).join(' · ') : '');
    if (blessingText) h += `<div class="l83-card"><h3>${icon('award', 17)}今日祝福</h3><div class="l83-blessing" style="margin-top:0">${esc(blessingText)}</div></div>`;
    return h;
  }
  function gameCardHtml(g, idx) {
    const pool = g.poolCents ?? moneyOf(S.state || {}, ['pool', 'prize_pool']);
    return `<button class="l83-game${idx % 2 ? ' alt' : ''}${g.enabled ? '' : ' off'}" data-act="goPick" data-id="${esc(g.id)}">
      <span class="go">${g.enabled ? '去选号 ›' : '已停售'}</span>
      <span class="nm">${icon('ticket', 19)}${esc(g.name)}</span>
      <span class="spec" style="display:block">${g.kind === 'guess' ? '胜平负串关竞猜 · 赔率公示' :
        `红球 ${g.redMax} 选 ${g.redCount}${g.blueCount ? ` · 蓝球 ${g.blueMax} 选 ${g.blueCount}` : ''}${g.appendable ? ' · 可追加' : ''}`} · ${fmtMoney(g.priceCents)}/注</span>
      <span class="pool" style="display:block">模拟奖池<b>${fmtCents(pool)}</b></span>
      <span class="meta">
        ${g.period ? `<span>第 ${esc(g.period)} 期</span>` : ''}
        ${g.nextDrawAt ? `<span>距开奖 <span class="cd" data-l83-cd="${g.nextDrawAt}">${fmtCd(g.nextDrawAt - Date.now())}</span></span>`
          : '<span>开奖时间以公告为准</span>'}
      </span>
      ${g.desc ? `<span class="spec" style="display:block;margin-top:7px">${esc(g.desc)}</span>` : ''}
    </button>`;
  }
  function drawItemHtml(d, withWatch) {
    const g = gameById(pick(d, ['game_id', 'gameId'], '')) ||
      S.games.find(x => x.name === pick(d, ['game_name', 'name'], ''));
    const n = extractNumbers(pick(d, ['win_numbers', 'winning_numbers', 'result_numbers'], d));
    const period = pick(d, ['period', 'issue', 'draw_no'], '');
    const drawStatus = String(pick(d, ['status'], ''));
    const at = pick(d, ['drawn_at', 'draw_at', 'created_at', 'time'], '');
    return `<div class="l83-item">
      <div class="l83-item-head"><span class="grow"><b style="color:#3c4257">${esc(g ? g.name : pick(d, ['game_name', 'name'], '彩种'))}</b>${period ? ` · 第 ${esc(period)} 期` : ''}</span>
      <span>${drawStatus === 'open' ? '待开奖' : esc(fmtTime(at))}</span></div>
      <div class="l83-row"><div class="grow">${(n.reds.length || n.blues.length) ? ballsHtml(n.reds, n.blues)
        : `<span class="l83-sub">${d.close_at ? '距开奖 <span data-l83-cd="' + d.close_at + '">' + fmtCd(d.close_at - Date.now()) + '</span>' : '尚未开奖'}</span>`}</div>
      ${withWatch && (n.reds.length || n.blues.length)
        ? `<button class="l83-btn small gray" data-act="watchDraw" data-id="${esc(pick(d, ['id', 'draw_id'], ''))}">${icon('play', 14)} 回看开奖</button>` : ''}</div>
      ${moneyOf(d, ['pool', 'prize_pool', 'pool_before']) != null ? `<div class="l83-sub" style="margin-top:6px">本期模拟奖池 ${fmtMoney(moneyOf(d, ['pool', 'prize_pool', 'pool_before']))}</div>` : ''}
    </div>`;
  }
  function accountCardHtml(){
    return `<div class="l83-card l83-account"><h3>${icon('wallet',17)}彩票账户</h3>
      <div class="l83-row"><div class="grow"><div class="l83-sub">先充值、后秒扣：余额内买彩票/刮刮乐/即开不再每笔输支付密码；提取回钱包验支付密码。</div>
      <div style="font-size:22px;font-weight:850;margin-top:6px">${fmtMoney(S.lotAccountCents)}</div></div>
      <button class="l83-btn solid small" data-act="acctRecharge">充值</button>
      <button class="l83-btn small" data-act="acctWithdraw">提取</button></div></div>`;
  }
  async function acctMove(kind){
    const isR=kind==='recharge';
    const f=await confirmSheet(isR?'充值彩票账户':'提取回钱包',[['彩票账户余额',fmtMoney(S.lotAccountCents)]],
      {okText:isR?'确认充值':'确认提取',forcePw:true,desc:(isR?'充值验支付密码（平台键盘），之后买彩秒扣免密。':'提取验支付密码（平台键盘），金额回钱包。'),
       extraHtml:`<div class="l83-field"><label>金额（元）</label><div class="l83-input"><input data-f="acctAmt" inputmode="decimal" placeholder="如 100"><span class="unit">元</span></div></div>`});
    if(!f)return; const cents=Math.round(num(f.acctAmt)*100);
    if(!(cents>0)){toast('请输入金额');return;}
    try{const key=idem();const r=await api(B+'/account/'+kind,{method:'POST',body:{amount_cents:cents,pay_password:f.payPwd,idem_key:key}});
      if(r.lot_account)S.lotAccountCents=num(r.lot_account.balance_cents);
      toast((isR?'充值成功':'提取成功')+' · 订单 '+(r.order_no||''));loadState(true).then(()=>switchView(S.view));
    }catch(e){toast(friendlyErr(e,isR?'充值':'提取'));}
  }
  function renderHome() {
    const st = S.state || {};
    const bal = moneyOf(st, ['wallet', 'balance', 'wallet_balance', 'available']);
    const margin = moneyOf(st, ['margin_balance']) ?? moneyOf(st.margin || {}, ['balance']) ??
      (S.games.length ? S.games.reduce((sum, g) => sum + (g.poolCents || 0), 0) : null);
    const won = moneyOf(st, ['total_prize', 'won_total', 'prize_total']);
    body().innerHTML = `<div class="l83-wrap">
      ${announceHtml()}${accountCardHtml()}
      <div class="l83-games">${S.games.map(gameCardHtml).join('')}</div>
      <div class="l83-card"><h3>${icon('zap', 17)}快捷入口</h3>
        <div class="l83-quick">
          ${[['quickOne', 'dice', '机选一注'], ['goPickTab:keep', 'keep', '守号'], ['goPickTab:hebuy', 'users', '合买'],
             ['goPickTab:guess', 'target', '竞猜'], ['goScratch', 'scratch', '刮刮乐'], ['goInstant', 'zap', '即开抽奖'],
             ['goOrders', 'list', '我的订单'], ['goLedger', 'wallet', '奖金流水']]
            .map(([act, ic, t]) => `<button data-act="${act}">${icon(ic, 21)}${t}</button>`).join('')}
        </div>
        <div class="l83-kv">
          <div><label>站内余额</label><span>${fmtCents(bal)}</span></div>
          <div><label>模拟奖池合计</label><span>${fmtCents(margin)}</span></div>
          <div><label>待开奖订单</label><span>${st.pending_orders != null ? st.pending_orders + ' 笔' : fmtCents(won)}</span></div>
        </div>
        <p class="l83-note">彩票账户余额内秒扣免密（充值/提取验支付密码）；中奖奖金按站内规则扣税后到账，税前 / 税额 / 税后均在奖金流水明示。${DISCLAIMER}，请理性参与。</p>
      </div>
      <div class="l83-card"><h3>${icon('award', 17)}最近开奖<button class="l83-more" data-act="goDraws">开奖历史 ›</button></h3>
        ${S.draws.length ? S.draws.slice(0, 3).map(d => drawItemHtml(d, true)).join('')
          : '<div class="l83-sub">暂无开奖记录，首期开奖后在此公示。</div>'}
      </div>
    </div>`;
    paintBal();
  }

  /* ---------- 选号投注 ---------- */
  function betCount(sel) {
    const g = curGame();
    sel = sel || { mode: S.mode, reds: S.reds, blues: S.blues, dan: S.dan, tuo: S.tuo };
    const rn = sel.reds.size ?? sel.reds.length, bn = sel.blues.size ?? sel.blues.length;
    if (sel.mode === 'dantuo') {
      const dn = sel.dan.size ?? sel.dan.length, tn = sel.tuo.size ?? sel.tuo.length;
      if (!dn || dn >= g.redCount) return 0;
      return comb(tn, g.redCount - dn) * comb(bn, g.blueCount);
    }
    return comb(rn, g.redCount) * comb(bn, g.blueCount);
  }
  function selValid(sel) {
    const g = curGame();
    sel = sel || { mode: S.mode, reds: S.reds, blues: S.blues, dan: S.dan, tuo: S.tuo };
    const rn = sel.reds.size ?? sel.reds.length, bn = sel.blues.size ?? sel.blues.length;
    if (g.blueCount > 0 && bn < g.blueCount) return `蓝球至少选 ${g.blueCount} 个`;
    if (sel.mode === 'single' && (rn !== g.redCount || bn !== g.blueCount))
      return `单式需红球 ${g.redCount} 个、蓝球 ${g.blueCount} 个`;
    if (sel.mode === 'compound' && rn < g.redCount) return `复式红球至少选 ${g.redCount} 个`;
    if (sel.mode === 'dantuo') {
      const dn = sel.dan.size ?? sel.dan.length, tn = sel.tuo.size ?? sel.tuo.length;
      if (!dn) return '胆拖需至少选 1 个胆码';
      if (dn >= g.redCount) return `胆码须少于 ${g.redCount} 个`;
      if (tn < g.redCount - dn) return `拖码至少选 ${g.redCount - dn} 个`;
    }
    return '';
  }
  function ticketCostCents(t) {
    const g = gameById(t.game_id) || curGame();
    const bets = t.bets != null ? t.bets : betCount({
      mode: t.mode, reds: t.reds, blues: t.blues, dan: t.dan_reds || [], tuo: t.tuo_reds || [],
    });
    const unit = g.priceCents + (t.append && g.appendable ? g.appendPriceCents : 0);
    return bets * unit * (t.multiple || 1);
  }
  function currentTicket() {
    const g = curGame();
    const t = {
      game_id: g.id, mode: S.mode, multiple: S.multiple,
      append: !!(S.append && g.appendable),
      reds: S.mode === 'dantuo' ? sorted(S.tuo) : sorted(S.reds),
      blues: sorted(S.blues),
      dan_reds: S.mode === 'dantuo' ? sorted(S.dan) : [],
      tuo_reds: S.mode === 'dantuo' ? sorted(S.tuo) : [],
    };
    t.bets = betCount();
    return t;
  }
  function ballGrid(kind, max, set, blue, danStyle) {
    let h = '<div class="l83-balls">';
    for (let n = 1; n <= max; n++) {
      h += `<button class="l83-ball${blue ? ' blue' : ''}${danStyle ? ' dan' : ''}${set.has(n) ? ' sel' : ''}" data-ball="${kind}" data-n="${n}" aria-pressed="${set.has(n)}">${n}</button>`;
    }
    return h + '</div>';
  }
  async function viewPick() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    if (!S.root || S.view !== 'pick') return;
    renderPick();
    loadPickTabData();
  }
  function renderPick() {
    const g = curGame();
    const modeName = { single: '单式', compound: '复式', dantuo: '胆拖' }[S.mode];
    let picker = '';
    if (S.mode === 'dantuo') {
      picker = `
        <div class="l83-sec-t"><b>胆码</b><span>每注必含，1–${g.redCount - 1} 个</span><span class="cnt">已选 ${S.dan.size}</span></div>
        ${ballGrid('dan', g.redMax, S.dan, false, true)}
        <div class="l83-sec-t"><b>拖码</b><span>与胆码组合成注</span><span class="cnt">已选 ${S.tuo.size}</span></div>
        ${ballGrid('tuo', g.redMax, S.tuo, false, false)}`;
    } else {
      picker = `
        <div class="l83-sec-t"><b>红球</b><span>${S.mode === 'single' ? `选 ${g.redCount} 个` : `至少选 ${g.redCount} 个（复式）`} · 1–${g.redMax}</span><span class="cnt">已选 ${S.reds.size}/${S.mode === 'single' ? g.redCount : '∞'}</span></div>
        ${ballGrid('reds', g.redMax, S.reds, false, false)}`;
    }
    if (g.blueCount > 0) picker += `
      <div class="l83-sec-t"><b>蓝球</b><span>${S.mode === 'single' ? `选 ${g.blueCount} 个` : `至少选 ${g.blueCount} 个`} · 1–${g.blueMax}</span><span class="cnt">已选 ${S.blues.size}/${S.mode === 'single' ? g.blueCount : '∞'}</span></div>
      ${ballGrid('blues', g.blueMax, S.blues, true, false)}`;
    const bets = betCount();
    const cost = ticketCostCents(currentTicket());
    const cartCost = S.cart.reduce((s, t) => s + ticketCostCents(t), 0);
    body().innerHTML = `<div class="l83-wrap">
      <div class="l83-card">
        <div class="l83-chips" style="margin-bottom:12px">
          ${pickGames().map(x => `<button class="l83-chipbtn${String(x.id) === String(g.id) ? ' on' : ''}" data-act="pickGame" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}
        </div>
        <div class="l83-row" style="margin-bottom:4px">
          <span class="l83-sub">${g.period ? `第 ${esc(g.period)} 期 · ` : ''}${fmtMoney(g.priceCents)}/注${g.appendable ? ` · 追加 +${fmtMoney(g.appendPriceCents)}/注` : ''}</span>
          <span class="grow"></span>
          ${g.nextDrawAt ? `<span class="l83-tag pend">距开奖 <span data-l83-cd="${g.nextDrawAt}">${fmtCd(g.nextDrawAt - Date.now())}</span></span>` : ''}
        </div>
        <div class="l83-seg">
          ${[['single', '单式'], ['compound', '复式'], ['dantuo', '胆拖']]
            .map(([m, t]) => `<button class="${S.mode === m ? 'on' : ''}" data-act="pickMode" data-id="${m}">${t}</button>`).join('')}
        </div>
        ${picker}
        <div class="l83-row" style="margin-top:13px">
          <button class="l83-btn small" data-act="quickPick">${icon('dice', 15)} 机选</button>
          <button class="l83-btn small gray" data-act="clearPick">清空</button>
          <button class="l83-btn small gray" data-act="saveKeep">${icon('keep', 15)} 存为守号</button>
          <span class="grow"></span>
          <span class="l83-sub">${modeName} · <b style="color:#3c4257">${bets}</b> 注</span>
        </div>
        <div class="l83-row" style="margin-top:13px">
          ${g.appendable ? `<span class="l83-sub" style="font-size:13.5px;color:#3c4257">追加投注</span>
            <input type="checkbox" class="l83-switch" data-f="append" aria-label="追加投注" ${S.append ? 'checked' : ''}>` : ''}
          <span class="grow"></span>
          <span class="l83-sub">倍数</span>
          <span class="l83-stepper"><button data-act="mult" data-id="-1" aria-label="减少倍数">−</button><b>${S.multiple} 倍</b><button data-act="mult" data-id="1" aria-label="增加倍数">＋</button></span>
        </div>
        <div class="l83-row" style="margin-top:13px">
          <button class="l83-btn" data-act="addCart">加入投注清单</button>
          <span class="grow"></span>
          <span class="l83-sub">本票 <b style="color:#b83a48;font-size:16px">${fmtMoney(cost)}</b></span>
        </div>
      </div>
      <div class="l83-card"><h3>${icon('list', 17)}投注清单<span class="l83-sub" style="margin-left:auto">${S.cart.length} 张 · 合计 ${fmtMoney(cartCost)}</span></h3>
        ${S.cart.length ? S.cart.map((t, i) => {
          const tg = gameById(t.game_id) || g;
          return `<div class="l83-cart-item"><div class="grow">
            ${ballsHtml(t.mode === 'dantuo' ? [...t.dan_reds, ...t.tuo_reds] : t.reds, t.blues, { dan: t.dan_reds })}
            <div class="meta">${esc(tg.name)} · ${{ single: '单式', compound: '复式', dantuo: '胆拖' }[t.mode]} · ${t.bets} 注 × ${t.multiple} 倍${t.append ? ' · 追加' : ''} · ${fmtMoney(ticketCostCents(t))}</div>
          </div><button class="l83-del" data-act="delCart" data-id="${i}" aria-label="删除此票">${icon('trash', 17)}</button></div>`;
        }).join('') : '<div class="l83-sub">清单为空时点「确认投注」将直接投注当前选号；也可先加入清单多张一起提交。</div>'}
      </div>
      <div class="l83-card">
        <div class="l83-seg" style="margin-bottom:6px">
          ${[['keep', '守号'], ['hebuy', '合买'], ['guess', '竞猜']]
            .map(([m, t]) => `<button class="${S.pickTab === m ? 'on' : ''}" data-act="pickTab" data-id="${m}">${t}</button>`).join('')}
        </div>
        <div data-role="pickTabBody">${pickTabHtml()}</div>
      </div>
      <p class="l83-note">${DISCLAIMER}。复式 / 胆拖注数与金额为前端估算，最终以服务端出票结果为准。</p>
      <div class="l83-buybar">
        <div class="sum">${S.cart.length ? `清单 ${S.cart.length} 张` : `${esc(g.name)} ${modeName} ${bets} 注 × ${S.multiple} 倍`}<br>合计 <b>${fmtMoney(S.cart.length ? cartCost : cost)}</b></div>
        <button class="l83-btn solid" data-act="confirmBuy" style="padding:13px 30px;font-size:15.5px">确认投注</button>
      </div>
    </div>`;
  }
  function pickTabHtml() {
    if (S.pickTab === 'keep') {
      return `<p class="l83-sub" style="margin:8px 0">把常用号码存为守号，每期一键续投。点上方「存为守号」保存当前选号。</p>` +
        (S.keep.length ? S.keep.map(k => {
          const n = extractNumbers(k);
          const g = gameById(pick(k, ['game_id'], ''));
          return `<div class="l83-item"><div class="l83-item-head"><span class="grow"><b style="color:#3c4257">${esc(pick(k, ['name', 'title'], '守号'))}</b> · ${esc(g ? g.name : pick(k, ['game_name'], ''))}</span>
            <span>${esc(fmtTime(pick(k, ['created_at'], '')))}</span></div>
            <div class="l83-row"><div class="grow">${ballsHtml([...n.dan, ...(n.tuo.length ? n.tuo : n.reds)], n.blues, { dan: n.dan })}</div>
            <button class="l83-btn small solid" data-act="buyKeep" data-id="${esc(pick(k, ['id', 'keep_id'], ''))}">续投本期</button></div></div>`;
        }).join('') : '<div class="l83-sub">暂无守号。</div>');
    }
    if (S.pickTab === 'hebuy') {
      return `<p class="l83-sub" style="margin:8px 0">多人合买同一注方案，按份额分摊与分奖（税后按份额到账）。</p>
        <div class="l83-row" style="margin-bottom:11px">
          <button class="l83-btn small" data-act="createHebuy">用当前选号发起合买</button>
          <button class="l83-btn small gray" data-act="refreshHebuy">刷新列表</button>
        </div>` +
        (S.hebuy.length ? S.hebuy.map(h => {
          const n = extractNumbers(h);
          const total = num(pick(h, ['total_shares', 'shares_total', 'total'], 0));
          const sold = num(pick(h, ['sold_shares', 'shares_sold', 'joined_shares'], 0));
          const sharePrice = moneyOf(h, ['share_price', 'per_share']);
          const pct = total > 0 ? Math.min(100, Math.round(sold / total * 100)) : 0;
          const closed = !/open|full/i.test(String(pick(h, ['status'], 'open'))) || (total && sold >= total);
          return `<div class="l83-item"><div class="l83-item-head"><span class="grow"><b style="color:#3c4257">${esc(pick(h, ['title', 'name'], '合买方案'))}</b> · ${esc(pick(h, ['game_name'], (gameById(pick(h, ['game_id'], '')) || {}).name || ''))}${pick(h, ['period', 'issue'], '') ? ` · 第 ${esc(pick(h, ['period', 'issue'], ''))} 期` : ''}</span>
            <span class="l83-tag ${closed ? 'lost' : 'won'}">${closed ? '已满员/截止' : '认购中'}</span></div>
            ${ballsHtml([...n.dan, ...(n.tuo.length ? n.tuo : n.reds)], n.blues, { dan: n.dan })}
            <div class="l83-progress"><i style="width:${pct}%"></i></div>
            <div class="l83-row" style="margin-top:9px"><span class="l83-sub">已认购 ${sold}/${total || '--'} 份${sharePrice != null ? ` · ${fmtMoney(sharePrice)}/份` : ''} · 发起人 ${esc(pick(h, ['owner_name', 'nickname', 'creator'], '站内用户'))}</span>
            <span class="grow"></span>
            <button class="l83-btn small solid" data-act="joinHebuy" data-id="${esc(pick(h, ['id', 'hebuy_id'], ''))}" ${closed ? 'disabled' : ''}>认购份额</button></div></div>`;
        }).join('') : '<div class="l83-sub">暂无合买方案，可用当前选号发起。</div>');
    }
    const gg = S.games.find(x => x.kind === 'guess');
    const matches = (gg && gg.matches && gg.matches.length) ? gg.matches : [];
    if (!matches.length) {
      return '<p class="l83-sub" style="margin:8px 0">竞猜赛事加载中或暂未开放，请稍后刷新。</p>' +
        '<button class="l83-btn small gray" data-act="retry">刷新</button>';
    }
    const selCount = Object.keys(S.guessSel).length;
    let odds = 1;
    matches.forEach(m => { const pk = S.guessSel[m.id]; if (pk && m.odds && m.odds[pk]) odds *= Number(m.odds[pk]); });
    return `<p class="l83-sub" style="margin:8px 0">胜平负串关竞猜：每场选一个结果，多场串关赔率连乘；全中按赔率返奖（税后到账）。已选 ${selCount} 场${selCount ? ` · 串关赔率 <b style="color:#b83a48">${odds.toFixed(2)}</b>` : ''}。</p>` +
      matches.map(m => `<div class="l83-item">
        <div class="l83-item-head"><span class="grow"><b style="color:#3c4257">${esc(m.home)} vs ${esc(m.away)}</b></span><span>${esc(m.league || '')}</span></div>
        <div class="l83-seg">
          ${[['home', '主胜'], ['draw', '平局'], ['away', '客胜']].map(([pk, t]) =>
            `<button class="${S.guessSel[m.id] === pk ? 'on' : ''}" data-act="guessPick" data-id="${esc(m.id)}:${pk}">${t} ${m.odds && m.odds[pk] ? Number(m.odds[pk]).toFixed(2) : ''}</button>`).join('')}
        </div></div>`).join('') +
      `<div class="l83-field"><label>竞猜金额（元）</label>
        <div class="l83-input"><input data-f="guessAmount" inputmode="decimal" value="${esc(S.guess.amount)}"><span class="unit">元</span></div></div>
      <button class="l83-btn solid block" data-act="submitGuess" style="margin-top:13px">提交竞猜${selCount ? `（${selCount}串1）` : ''}</button>`;
  }
  async function loadPickTabData() {
    try {
      if (S.pickTab === 'keep') S.keep = asList(await api(B + '/keep'));
      else if (S.pickTab === 'hebuy') S.hebuy = asList(await api(B + '/hebuy'));
      else return;
    } catch { /* 子页容错，保留空态 */ }
    if (!S.root || S.view !== 'pick') return;
    const el = S.root.querySelector('[data-role="pickTabBody"]');
    if (el) el.innerHTML = pickTabHtml();
  }
  function toggleBall(kind, n) {
    const g = curGame();
    const map = { reds: S.reds, blues: S.blues, dan: S.dan, tuo: S.tuo, guessReds: S.guess.reds, guessBlues: S.guess.blues };
    const set = map[kind]; if (!set) return;
    if (set.has(n)) set.delete(n);
    else {
      if (kind === 'dan' && S.tuo.has(n)) { toast('该号码已在拖码中'); return; }
      if (kind === 'tuo' && S.dan.has(n)) { toast('该号码已在胆码中'); return; }
      if (S.mode === 'single' && kind === 'reds' && set.size >= g.redCount) { toast(`单式红球最多选 ${g.redCount} 个`); return; }
      if (S.mode === 'single' && kind === 'blues' && set.size >= g.blueCount) { toast(`单式蓝球最多选 ${g.blueCount} 个`); return; }
      if (kind === 'dan' && set.size >= g.redCount - 1) { toast(`胆码最多选 ${g.redCount - 1} 个`); return; }
      set.add(n);
    }
    renderPick();
  }
  async function quickPick() {
    const g = curGame();
    let reds = null, blues = null;
    try {
      const d = await api(B + '/quickpick', { method: 'POST', body: { game_id: g.id, count: 1 } });
      const first = asList(d)[0] || d;
      const n = extractNumbers(first);
      if (n.reds.length) { reds = n.reds; blues = n.blues; }
    } catch { /* 接口未就绪时本地机选，投注仍走服务端 */ }
    if (!reds) {
      reds = sorted(sample(g.redMax, g.redCount));
      blues = sorted(sample(g.blueMax, g.blueCount));
    }
    if (S.mode === 'dantuo') {
      S.dan = new Set(reds.slice(0, Math.max(1, g.redCount - 2)));
      S.tuo = new Set([...reds.slice(S.dan.size), ...sorted(sample(g.redMax, 2, new Set(reds)))]);
    } else {
      S.reds = new Set(reds);
      if (S.mode === 'compound') sorted(sample(g.redMax, 2, S.reds)).forEach(x => S.reds.add(x));
    }
    S.blues = new Set(blues.length ? blues : sorted(sample(g.blueMax, g.blueCount)));
    renderPick();
    toast('已机选一注，可直接投注或加入清单');
  }

  /* ---------- 确认弹窗（验支付密码） ---------- */
  function confirmSheet(title, rows, opts = {}) {
    return new Promise(resolve => {
      const amt = opts.amountCents != null ? num(opts.amountCents) : null;
      const useAcct = opts.needPay !== false && !opts.forcePw && amt != null && amt > 0 && S.lotAccountCents >= amt;
      const mask = document.createElement('div');
      mask.className = 'l83-mask';
      mask.innerHTML = `<div class="l83-sheet" role="dialog" aria-label="${esc(title)}">
        <h3>${esc(title)}</h3>
        <div class="desc">${esc(opts.desc || (useAcct ? DISCLAIMER + '。彩票账户余额内秒扣，不再输支付密码。' : DISCLAIMER + '，请确认后用平台键盘输入支付密码。'))}</div>
        <div class="l83-confirm-kv">${rows.map(([k, v, cls]) =>
          `<div class="${cls || ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
          ${opts.needPay === false ? '' : `<div><span>付款方式</span><b>${useAcct ? '彩票账户秒扣（余额 ' + fmtMoney(S.lotAccountCents) + '）' : '钱包支付（平台键盘）'}</b></div>`}
        </div>
        ${opts.extraHtml || ''}
        ${opts.needPay === false || useAcct ? '' : `<div class="l83-field"><label>支付密码（点此用平台键盘）</label>
          <div class="l83-input"><input type="password" data-f="payPwd" readonly inputmode="none" autocomplete="off" placeholder="点此输入支付密码"></div></div>
          ${amt != null && amt > 0 && S.lotAccountCents < amt ? '<p class="l83-note">彩票账户余额不足，可先充值后秒扣免密；本次走钱包支付。</p>' : ''}`}
        <div class="l83-sheet-actions">
          <button class="l83-btn gray" data-x="cancel">取消</button>
          <button class="l83-btn solid" data-x="ok">${esc(opts.okText || '确认支付')}</button>
        </div></div>`;
      S.root.appendChild(mask);
      const done = v => { mask.remove(); resolve(v); };
      mask.addEventListener('click', e => {
        const x = e.target.closest('[data-x]');
        if (e.target === mask) return done(null);
        if (!x) return;
        if (x.dataset.x === 'cancel') return done(null);
        const fields = {};
        mask.querySelectorAll('[data-f]').forEach(el => { fields[el.dataset.f] = el.value; });
        fields.pay_source = useAcct ? 'lot_account' : 'wallet';
        fields.payPwd = fields.payPwd || '';
        if (opts.needPay !== false && !useAcct && !fields.payPwd) { toast('点支付密码框，用平台键盘输入'); return; }
        done(fields);
      });
      /* v1.23.7 不自动聚焦密码框，禁止调起系统输入法 */
    });
  }
  /* 双发字段：任务契约（reds/blues/mode/idem）+ 后端实际（front/back/banker/idem_key） */
  function ticketBody(t, payPwd, paySource) {
    const key = idem();
    return {
      game_id: t.game_id, mode: t.mode,
      play_type: t.mode === 'dantuo' ? 'banker' : t.mode,
      reds: t.reds, red: t.reds, front: t.mode === 'dantuo' ? [...t.dan_reds, ...t.tuo_reds] : t.reds,
      blues: t.blues, blue: t.blues, back: t.blues,
      dan_reds: t.dan_reds, dan: t.dan_reds, bankers: t.dan_reds,
      tuo_reds: t.tuo_reds, tuo: t.tuo_reds, drags: t.tuo_reds,
      append: t.append, multiple: t.multiple,
      idem: key, idem_key: key, pay_password: payPwd, pay_source: paySource || (payPwd ? 'wallet' : 'lot_account'),
    };
  }
  async function doBuy() {
    if (S.busy) return;
    const tickets = S.cart.length ? S.cart.slice() : [currentTicket()];
    if (!S.cart.length) {
      const err = selValid();
      if (err) { toast(err + '，或点机选'); return; }
    }
    const total = tickets.reduce((s, t) => s + ticketCostCents(t), 0);
    const rows = tickets.map((t, i) => {
      const g = gameById(t.game_id) || curGame();
      const nums = (t.mode === 'dantuo' ? `胆 ${t.dan_reds.join(' ')} 拖 ${t.tuo_reds.join(' ')}` : t.reds.join(' ')) +
        ' | ' + t.blues.join(' ');
      return [`第 ${i + 1} 张 · ${g.name}`, `${nums} · ${t.bets}注×${t.multiple}倍${t.append ? '·追加' : ''} · ${fmtMoney(ticketCostCents(t))}`];
    });
    rows.push(['合计', fmtMoney(total), 'total']);
    const f = await confirmSheet('确认投注', rows, { okText: '确认投注', amountCents: total });
    if (!f) return;
    S.busy = true;
    let okCount = 0, lastResp = null, firstErr = null;
    for (let ti = 0; ti < tickets.length; ti++) {
      const t = tickets[ti];
      if (ti > 0) await new Promise(res => setTimeout(res, 1100)); /* 服务端限流 1 秒 1 次 */
      try {
        lastResp = await api(B + '/buy', { method: 'POST', body: ticketBody(t, f.payPwd, f.pay_source) });
        okCount++;
      } catch (e) { firstErr = firstErr || e; break; }
    }
    S.busy = false;
    if (okCount) {
      S.cart = S.cart.slice(okCount);
      toast(`投注成功 ${okCount} 张，祝好运`);
      loadState(true);
      const ord = lastResp && (lastResp.order || lastResp);
      const win = ord && extractNumbers(ord);
      if (win && (win.reds.length || win.blues.length)) {
        showDrawAnim({ gameName: (gameById(tickets[0].game_id) || {}).name, numbers: win, resp: ord });
      } else if (ord && ord.id && lastResp.draw && lastResp.draw.close_at &&
                 lastResp.draw.close_at - Date.now() < 20000) {
        toast('已投注，10 秒后开奖，正在等待结果…');
        switchView('orders');
        pollOrderAnim(ord.id, tickets[0].game_id);
      } else switchView('orders');
    }
    if (firstErr) toast(friendlyErr(firstErr, '投注') + (okCount ? `（已成功 ${okCount} 张）` : ''));
    else if (!okCount) toast('投注未完成，请重试');
  }

  /* ---------- 开奖历史 + 10 秒开奖动画 ---------- */
  async function viewDraws() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    try { S.draws = asList(await api(B + '/draws')); }
    catch (e) {
      if (S.root && S.view === 'draws')
        body().innerHTML = `<div class="l83-wrap"><div class="l83-card">${emptyHtml(friendlyErr(e, '开奖历史'), true)}</div></div>`;
      return;
    }
    if (!S.root || S.view !== 'draws') return;
    body().innerHTML = `<div class="l83-wrap">
      <div class="l83-card"><h3>${icon('award', 17)}开奖历史</h3>
        <p class="l83-sub" style="margin-bottom:11px">开奖号码按期公示；点「回看开奖」可重播 10 秒逐球开奖动画。${DISCLAIMER}。</p>
        ${S.draws.length ? S.draws.map(d => drawItemHtml(d, true)).join('') : emptyHtml('暂无开奖记录')}
      </div></div>`;
  }
  /* 10 秒逐球开出：每球先滚动随机数再落定，进度条同步；可跳过 */
  function showDrawAnim(opts) {
    const n = opts.numbers || { reds: [], blues: [] };
    const balls = [...(n.reds || []).map(x => ({ v: x, blue: false })),
                   ...(n.blues || []).map(x => ({ v: x, blue: true }))];
    if (!balls.length || !S.root) return;
    const mask = document.createElement('div');
    mask.className = 'l83-draw-mask';
    mask.innerHTML = `<div class="l83-draw-card" role="dialog" aria-label="开奖动画">
      <span class="l83-draw-cap">${icon('award', 14)} 开奖进行中</span>
      <div class="l83-draw-game">${esc(opts.gameName || '彩票')}${opts.period ? ` · 第 ${esc(opts.period)} 期` : ''}</div>
      <div class="l83-draw-balls">${balls.map((b, i) =>
        `<span class="l83-dball wait${b.blue ? ' blue' : ''}" data-i="${i}">?</span>`).join('')}</div>
      <div class="l83-progress" style="background:rgba(255,255,255,.16)"><i data-role="bar"></i></div>
      <div class="l83-draw-status" data-role="status">摇奖机启动，号码依次开出…</div>
      <div class="l83-draw-result" data-role="result"></div>
      <div class="l83-draw-btns">
        <button data-x="skip">跳过动画</button>
        <button class="pri" data-x="close" style="display:none">查看我的订单</button>
      </div>
      <div class="l83-draw-fine">${DISCLAIMER}，开奖结果以服务端结算为准。</div>
    </div>`;
    S.root.appendChild(mask);
    const els = [...mask.querySelectorAll('.l83-dball')];
    const bar = mask.querySelector('[data-role="bar"]');
    const status = mask.querySelector('[data-role="status"]');
    const result = mask.querySelector('[data-role="result"]');
    const totalMs = 4200, step = totalMs / 5; /* 5节拍揭晓约4.2秒，球一个一个落 */ if(window.xcSound1246)xcSound1246('roll');
    const t0 = Date.now();
    let idx = 0, rollTimer = 0, stepTimer = 0, barTimer = 0, finished = false;
    const finish = () => {
      if (finished) return; finished = true;
      clearInterval(rollTimer); clearTimeout(stepTimer); clearInterval(barTimer);
      els.forEach((el, i) => {
        el.className = 'l83-dball settle' + (balls[i].blue ? ' blue' : '');
        el.textContent = balls[i].v;
      });
      bar.style.width = '100%';
      status.textContent = '本期号码已全部开出';
      const resp = opts.resp || {};
      const prize = moneyOf(resp, ['prize_net', 'net_prize', 'prize', 'win_amount']);
      const tier = pick(resp, ['tier_name', 'tier'], '');
      result.innerHTML = prize != null && prize > 0
        ? `恭喜中奖${tier ? ` · ${esc(tier)}` : ''}<br><span class="amt">${fmtMoney(prize)}</span>${taxHtml(resp)}`
        : (opts.resp ? (() => { const mine = extractNumbers(opts.resp); const wn=[...(n.reds||[]),...(n.blues||[])]; const mm=[...mine.reds,...mine.blues]; const hit=mm.filter(x=>wn.includes(x)).length; return `命中 ${hit} / ${mm.length || wn.length} · 差 ${Math.max(1,(mm.length||3)-hit)} 个可得 ¥20`; })() : '');
      mask.querySelector('[data-x="skip"]').style.display = 'none';
      mask.querySelector('[data-x="close"]').style.display = '';
      if (prize != null && prize > 0) { if(window.xcSound1246)xcSound1246('win'); if(window.xcVibrate1246)xcVibrate1246('win');
        if (prize >= 10000) { const gp=document.createElement('div'); gp.className='gold-particle1246'; document.body.appendChild(gp); setTimeout(()=>gp.remove(),2500); }
        result.innerHTML += '<br><button class="l83-btn small" onclick="window.xcShareWin1246&&xcShareWin1246(this.parentNode.textContent)">晒到动态</button>'; }
      else if (opts.resp) { if(window.xcSound1246)xcSound1246('fail'); }
      setTimeout(() => { if (mask.isConnected) { mask.style.transition='opacity .4s'; mask.style.opacity='0'; setTimeout(()=>mask.remove(),450); } }, 6000);
    };
    const nextBall = () => {
      if (finished) return;
      if (idx >= balls.length) { stepTimer = setTimeout(finish, step); return; }
      const el = els[idx], b = balls[idx];
      el.className = 'l83-dball rolling' + (b.blue ? ' blue' : '');
      status.textContent = `第 ${idx + 1} 个${b.blue ? '蓝球' : '红球'}开出中…`;
      const max = b.blue ? 16 : 35;
      rollTimer = setInterval(() => { el.textContent = 1 + Math.floor(Math.random() * max); }, 70);
      stepTimer = setTimeout(() => {
        clearInterval(rollTimer);
        el.className = 'l83-dball settle' + (b.blue ? ' blue' : '');
        el.textContent = b.v; if(window.xcSound1246)xcSound1246('stop'); if(window.xcVibrate1246)xcVibrate1246('click');
        idx++;
        nextBall();
      }, step);
    };
    barTimer = setInterval(() => {
      const p = Math.min(100, (Date.now() - t0) / totalMs * 100);
      bar.style.width = p + '%';
      if (p >= 100) clearInterval(barTimer);
    }, 100);
    nextBall();
    mask.addEventListener('click', e => { if (e.target === mask) { mask.remove(); return; }
      const x = e.target.closest('[data-x]');
      if (!x) return;
      if (x.dataset.x === 'skip') finish();
      if (x.dataset.x === 'close') { mask.remove(); switchView('orders'); }
    });
  }

  /* 快速彩：投注后轮询订单，结算即播 10 秒逐球开奖动画 */
  async function pollOrderAnim(orderId, gameId) {
    for (let i = 0; i < 14; i++) {
      await new Promise(res => setTimeout(res, 2000));
      if (!S.root) return;
      try {
        const list = asList(await api(B + '/orders'));
        const o = list.find(x => String(x.id) === String(orderId));
        if (o && o.status && o.status !== 'pending') {
          const win = extractNumbers(o);
          if (win.reds.length || win.blues.length) {
            showDrawAnim({ gameName: o.game_name || (gameById(gameId) || {}).name,
              period: o.issue, numbers: win, resp: o });
          }
          if (S.view === 'orders') viewOrders();
          loadState(true);
          return;
        }
      } catch { /* 继续轮询 */ }
    }
  }

  /* ---------- 我的订单 ---------- */
  const orderStatus = o => {
    const s = String(pick(o, ['status', 'state'], '')).toLowerCase();
    const prize = moneyOf(o, ['prize_net', 'net_prize', 'net', 'prize', 'win_amount']);
    if (/won|win|中奖|claimed|paid/.test(s) || (prize != null && prize > 0 && !/pending|待/.test(s))) return 'won';
    if (/pending|waiting|待开|未开/.test(s)) return 'pending';
    if (/lost|lose|未中|drawn|settled|已开|refunded|退款/.test(s)) return 'drawn';
    const win = extractNumbers(pick(o, ['win_numbers', 'winning_numbers'], {}));
    return (win.reds.length || win.blues.length) ? 'drawn' : 'pending';
  };
  async function viewOrders() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    try { S.orders = asList(await api(B + '/orders')); }
    catch (e) {
      if (S.root && S.view === 'orders')
        body().innerHTML = `<div class="l83-wrap"><div class="l83-card">${emptyHtml(friendlyErr(e, '我的订单'), true)}</div></div>`;
      return;
    }
    if (!S.root || S.view !== 'orders') return;
    renderOrders();
  }
  function renderOrders() {
    const counts = { all: S.orders.length, pending: 0, drawn: 0, won: 0 };
    S.orders.forEach(o => { counts[orderStatus(o)]++; });
    const list = S.orders.filter(o => S.orderFilter === 'all' || orderStatus(o) === S.orderFilter);
    body().innerHTML = `<div class="l83-wrap">
      <div class="l83-filter">
        ${[['all', '全部'], ['pending', '待开奖'], ['drawn', '已开奖'], ['won', '中奖']]
          .map(([f, t]) => `<button class="l83-chipbtn${S.orderFilter === f ? ' on' : ''}" data-act="orderFilter" data-id="${f}">${t} ${counts[f]}</button>`).join('')}
        <span class="grow" style="flex:1"></span>
        <button class="l83-chipbtn" data-act="retry">刷新</button>
      </div>
      ${list.length ? list.map(o => {
        const st = orderStatus(o);
        const g = gameById(pick(o, ['game_id'], ''));
        const n = extractNumbers(o); /* 我的号码=picks */
        const win = extractNumbers(o.win_numbers || o.winning_numbers || o.winning || {}); /* 开奖号码=winning，不再与我的号码同源 */
        const cost = moneyOf(o, ['cost', 'amount', 'total', 'pay_amount']);
        const drawAt = parseTime(pick(o, ['draw_at', 'next_draw_at'], ''));
        const tag = st === 'won' ? `<span class="l83-tag won">中奖${pick(o, ['prize_level', 'tier_name', 'tier'], '') ? ' · ' + esc(pick(o, ['prize_level', 'tier_name', 'tier'], '')) + '等奖' : ''}</span>`
          : st === 'pending' ? `<span class="l83-tag pend">待开奖${drawAt ? ` · <span data-l83-cd="${drawAt}">${fmtCd(drawAt - Date.now())}</span>` : ''}</span>`
          : (() => { const mine=[...n.reds,...n.blues], wn=[...win.reds,...win.blues]; const hit=mine.filter(x=>wn.includes(x)).length;
            return `<span class="l83-tag lost">命中 ${hit} / ${mine.length || wn.length} · 差 ${Math.max(1,(mine.length||3)-hit)} 个可得更高奖</span>`; })();
        return `<div class="l83-item ${st === 'pending' ? 'pend' : st === 'won' ? 'won' : ''}">
          <div class="l83-item-head"><span class="grow"><b style="color:#3c4257">${esc(g ? g.name : pick(o, ['game_name', 'name'], '彩票'))}</b>${pick(o, ['period', 'issue'], '') ? ` · 第 ${esc(pick(o, ['period', 'issue'], ''))} 期` : ''} · ${esc(fmtTime(pick(o, ['created_at', 'time'], '')))}</span>${tag}</div>
          ${o.play_type === 'guess' && o.picks && o.picks.selections
            ? `<div class="l83-sub" style="color:#3c4257">${o.picks.selections.map(sel =>
                esc(sel.home) + ' vs ' + esc(sel.away) + ' · ' + ({ home: '主胜', draw: '平局', away: '客胜' }[sel.pick] || sel.pick)).join('；')}</div>`
            : `<div class="l83-winrow"><span class="wt">我的号码</span>${ballsHtml([...n.dan, ...(n.tuo.length ? n.tuo : n.reds)], n.blues, { dan: n.dan, hitReds: win.reds, hitBlues: win.blues })}</div>`}
          <div class="l83-sub" style="margin-top:6px">${{ single: '单式', compound: '复式', dantuo: '胆拖', banker: '胆拖', guess: '竞猜串关', instant: '即开抽奖', hebuy: '合买' }[pick(o, ['play_type', 'mode'], 'single')] || esc(pick(o, ['play_type', 'mode'], ''))} · ${num(pick(o, ['notes', 'bets', 'bet_count'], 1)) || 1} 注 × ${num(pick(o, ['multiple'], 1)) || 1} 倍${pick(o, ['append'], false) ? ' · 追加' : ''}${cost != null ? ` · 投注 ${fmtMoney(cost)}` : ''} · 订单 ${esc(pick(o, ['order_no', 'id', 'order_id'], '--'))}</div>
          ${(win.reds.length || win.blues.length) ? `<div class="l83-winrow"><span class="wt">开奖号码</span>${ballsHtml(win.reds, win.blues)}
            <span class="grow" style="flex:1"></span>
            <button class="l83-btn small gray" data-act="watchOrder" data-id="${esc(pick(o, ['id', 'order_id'], ''))}">${icon('play', 14)} 回看</button></div>` : ''}
          ${st === 'won' ? taxHtml(o) : ''}
        </div>`;
      }).join('') : `<div class="l83-card">${emptyHtml(S.orderFilter === 'all' ? '暂无订单，去选号投注吧' : '该分类下暂无订单')}</div>`}
      <p class="l83-note">${DISCLAIMER}。中奖金额税前 / 税额 / 税后以奖金流水为准。</p>
    </div>`;
  }

  /* ---------- 奖金流水 ---------- */
  async function viewLedger() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    try { S.ledger = asList(await api(B + '/ledger')); }
    catch (e) {
      if (S.root && S.view === 'ledger')
        body().innerHTML = `<div class="l83-wrap"><div class="l83-card">${emptyHtml(friendlyErr(e, '奖金流水'), true)}</div></div>`;
      return;
    }
    if (!S.root || S.view !== 'ledger') return;
    const typeName = t => ({ buy: '投注扣款', prize: '中奖奖金', win: '中奖奖金', refund: '退款', tax: '奖金税额',
      scratch_buy: '刮刮乐购买', scratch_prize: '刮刮乐中奖', scratch_lost: '刮刮乐未中奖',
      instant_buy: '即开抽奖', instant_prize: '即开中奖', hebuy_create: '发起合买', hebuy_join: '合买认购',
      hebuy_prize: '合买派奖', pool_inject: '奖池注入' }[t] || t || '流水');
    body().innerHTML = `<div class="l83-wrap"><div class="l83-card">
      <h3>${icon('wallet', 17)}奖金流水<button class="l83-more" data-act="retry">刷新</button></h3>
      ${S.ledger.length ? S.ledger.map(r => {
        const amt = moneyOf(r, ['amount', 'change']);
        const gross = moneyOf(r, ['gross', 'prize_gross', 'gross_amount', 'amount_gross']);
        const tax = moneyOf(r, ['tax', 'tax_amount']);
        const isIn = amt != null && amt > 0;
        return `<div class="l83-ledger-row"><div class="grow">
          <div class="t">${esc(pick(r, ['note', 'title', 'remark', 'desc'], '') || typeName(String(pick(r, ['type', 'kind'], ''))))}</div>
          <div class="d">${esc(fmtTime(pick(r, ['created_at', 'time'], '')))}${pick(r, ['period'], '') ? ` · 第 ${esc(r.period)} 期` : ''}${pick(r, ['order_id'], '') ? ` · 单号 ${esc(r.order_id)}` : ''}
          ${gross > 0 ? `<br>税前 ${fmtMoney(gross)} · 税额 ${fmtMoney(tax || 0)} · 税后 <b style="color:#177245">${fmtMoney(moneyOf(r, ['net']) != null ? moneyOf(r, ['net']) : gross - (tax || 0))}</b>` : ''}</div>
        </div><div class="amt ${isIn ? 'in' : 'out'}">${amt == null ? '--' : (isIn ? '+' : amt < 0 ? '−' : '') + fmtMoney(Math.abs(amt))}</div></div>`;
      }).join('') : emptyHtml('暂无流水，投注与中奖记录将显示在这里')}
      <p class="l83-note">奖金统一按全站税率扣税（默认 20%，小额也扣），税前 / 税额 / 税后逐笔明示。${DISCLAIMER}。</p>
    </div></div>`;
  }

  /* ---------- 刮刮乐 ---------- */
  async function viewScratch() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    try {
      const d = await api(B + '/scratch');
      S.scratchTypes = asList(pick(d, ['types', 'items', 'list'], []));
      if (!S.scratchTypes.length && Array.isArray(d)) S.scratchTypes = d;
      S.scratchMine = asList(pick(d, ['my_cards', 'mine', 'my_tickets', 'tickets'], [])).filter(t=>!/revealed/i.test(String(t.status||'')));
      S.scratchHistory = asList(pick(d, ['history'], []));
      if(d.lot_account) S.lotAccountCents=num(d.lot_account.balance_cents);
    } catch (e) {
      if (S.root && S.view === 'scratch')
        body().innerHTML = `<div class="l83-wrap"><div class="l83-card">${emptyHtml(friendlyErr(e, '刮刮乐'), true)}</div></div>`;
      return;
    }
    if (!S.root || S.view !== 'scratch') return;
    renderScratch();
  }
  function renderScratch() {
    body().innerHTML = `<div class="l83-wrap">${accountCardHtml()}
      <div class="l83-card"><h3>${icon('scratch', 17)}刮刮乐</h3>
        <p class="l83-sub" style="margin-bottom:12px">手指涂抹刮开（大笔刷跟手）、一键刮开、全部批量刮开；每张独立票号+防伪码，中奖税后自动到账钱包。${DISCLAIMER}。</p>
        ${S.scratchTypes.length ? `<div class="l83-scratch-types">${S.scratchTypes.map((t, i) => {
          const price = moneyOf(t, ['price', 'ticket_price']);
          const top = moneyOf(t, ['top_prize', 'max_prize', 'prize_max']) ??
            (Array.isArray(t.prize_tiers) && t.prize_tiers.length
              ? Math.max(...t.prize_tiers.map(x => num(x.prize_cents))) : null);
          return `<div class="l83-item" style="margin:0">
            <div class="l83-item-head"><span class="grow"><b style="color:#3c4257;font-size:15px">${esc(pick(t, ['name', 'title'], '刮刮乐'))}</b></span>
            <span class="l83-tag">${price != null ? fmtMoney(price) + '/张' : ''}</span></div>
            <div class="l83-sub">${esc(pick(t, ['desc', 'description', 'rule'], '刮开涂层，图符对应即中奖'))}${top != null ? `<br>最高奖（税前）<b style="color:#b83a48">${fmtMoney(top)}</b>` : ''}${t.stock != null ? ` · 库存 ${t.stock} 张` : ''}</div>
            <div class="l83-row" style="margin-top:11px">
              <span class="l83-stepper"><button data-act="scratchCnt" data-id="${i}:-1" aria-label="减少张数">−</button><b data-role="scratchCnt${i}">1 张</b><button data-act="scratchCnt" data-id="${i}:1" aria-label="增加张数">＋</button></span>
              <span class="grow"></span>
              <button class="l83-btn small solid" data-act="buyScratch" data-id="${i}">购买刮开</button>
            </div></div>`;
        }).join('')}</div>` : emptyHtml('暂无在售刮刮乐')}
        <div data-role="scratchStage"></div>
      </div>
      <div class="l83-card"><h3>${icon('list', 17)}我的刮刮乐（未刮 ${S.scratchMine.length} 张）
        ${S.scratchMine.length ? '<button class="l83-more" data-act="batchReveal">全部刮开</button>' : ''}</h3>
        ${S.scratchMine.length ? S.scratchMine.slice(0, 50).map(t => `
          <div class="l83-ledger-row"><div class="grow">
            <div class="t">${esc(pick(t, ['scratch_name','name'], '刮刮乐'))} · 票号 ${esc(pick(t, ['ticket_no'], t.id))}</div>
            <div class="d">${esc(fmtTime(pick(t, ['created_at'], '')))} · 未刮开 · 防伪码 ${esc(pick(t,['anti_code'],'--'))} · 订单 ${esc(pick(t,['order_no'],'--'))}</div>
          </div><button class="l83-btn small" data-act="openScratch" data-id="${esc(pick(t, ['id'], ''))}">刮开</button></div>`).join('')
          : '<div class="l83-sub">暂无未刮开的刮刮乐，刮完的票会移到下方历史，不会再显示在这里。</div>'}
      </div>
      ${S.scratchHistory.length ? `<div class="l83-card"><h3>${icon('list',17)}已刮开历史</h3>
        ${S.scratchHistory.slice(0,30).map(t=>{const prize=moneyOf(t,['net','prize_net','prize']);return `
          <div class="l83-ledger-row"><div class="grow">
            <div class="t">${esc(pick(t,['scratch_name','name'],'刮刮乐'))} · 票号 ${esc(pick(t,['ticket_no'],t.id))}</div>
            <div class="d">${esc(fmtTime(pick(t,['revealed_at','created_at'],'')))} · 已刮开 · 防伪码 ${esc(pick(t,['anti_code'],'--'))} · ${prize>0?'税后已到账钱包':'未中奖'}</div>
          </div><div class="amt ${prize>0?'in':'out'}">${prize>0?'+'+fmtMoney(prize):'未中奖'}</div></div>`;}).join('')}</div>` : ''}
    </div>`;
    if (S.scratchCard) mountScratchCard();
  }
  function mountScratchCard() {
    const stage = S.root && S.root.querySelector('[data-role="scratchStage"]');
    if (!stage || !S.scratchCard) return;
    const c = S.scratchCard;
    stage.innerHTML = `
      <div class="l83-scratch-wrap" data-role="scratchWrap">
        <div class="l83-scratch-result" data-role="scratchResult">
          <div class="sm">${esc(c.name || '刮刮乐')} · 票号 ${esc(c.ticket_no || c.id)}${c.anti_code ? ' · 防伪码 ' + esc(c.anti_code) : ''}</div>
          <div class="big" data-role="scratchBig">刮开涂层查看结果</div>
          <div class="sm" data-role="scratchSub"></div>
        </div>
        <canvas data-role="scratchCanvas"></canvas>
      </div>
      <div class="l83-progress" style="max-width:340px;margin:0 auto"><i data-role="scratchBar"></i></div>
      <div class="l83-row" style="justify-content:center;margin-top:12px">
        <button class="l83-btn" data-act="revealAll">一键刮开</button>
        <button class="l83-btn gray" data-act="closeScratch">收起</button>
      </div>
      <p class="l83-note" style="text-align:center">手指涂抹刮开，进度 <b data-role="scratchPct">0%</b>，刮开约一半自动揭晓。</p>`;
    const wrap = stage.querySelector('[data-role="scratchWrap"]');
    const canvas = stage.querySelector('[data-role="scratchCanvas"]');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = wrap.clientWidth, h = wrap.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#9aa3bd'); grad.addColorStop(.5, '#c3c9dc'); grad.addColorStop(1, '#8b93ad');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.font = '700 17px -apple-system,"PingFang SC",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('刮 开 有 奖', w / 2, h / 2 - 4);
    ctx.font = '12px -apple-system,"PingFang SC",sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.fillText(DISCLAIMER, w / 2, h / 2 + 20);
    c.ctx = ctx; c.w = w; c.h = h; c.dpr = dpr; c.cleared = 0; c.revealed = false;
    let down = false, last = null, moves = 0;
    const pos = e => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const erase = (x, y, x2, y2) => {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 56;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2 == null ? x + .1 : x2, y2 == null ? y + .1 : y2); ctx.stroke();
    };
    const clearedRatio = () => {
      try {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let clear = 0, total = 0;
        for (let i = 3; i < img.length; i += 4 * 37) { total++; if (img[i] === 0) clear++; }
        return total ? clear / total : 0;
      } catch { return 0; }
    };
    canvas.addEventListener('pointerdown', e => {
      down = true; last = pos(e); erase(last.x, last.y);
      canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    let lastCheck = 0;
    canvas.addEventListener('pointermove', e => {
      if (!down) return;
      const p = pos(e);
      erase(last.x, last.y, p.x, p.y);
      last = p;
      const tnow = Date.now();
      if (tnow - lastCheck > 110) {
        lastCheck = tnow;
        const ratio = clearedRatio();
        const bar = stage.querySelector('[data-role="scratchBar"]');
        if (bar) bar.style.width = Math.round(ratio * 100) + '%';
        const pct = stage.querySelector('[data-role="scratchPct"]');
        if (pct) pct.textContent = Math.round(ratio * 100) + '%';
        if (ratio > 0.45 && !c.revealed) revealScratch(false);
      }
      e.preventDefault();
    });
    const up = () => { down = false; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }
  async function revealScratch(clearAll) {
    const c = S.scratchCard;
    if (!c || c.revealed) return;
    c.revealed = true;
    if (c.ctx && clearAll) {
      c.ctx.globalCompositeOperation = 'destination-out';
      c.ctx.fillRect(0, 0, c.w, c.h);
    }
    const stage = S.root && S.root.querySelector('[data-role="scratchStage"]');
    const bar = stage && stage.querySelector('[data-role="scratchBar"]');
    if (bar) bar.style.width = '100%';
    let resp = c.resp || {};
    try {
      resp = await api(B + '/scratch/' + encodeURIComponent(c.id) + '/reveal', { method: 'POST', body: {} }) || resp;
    } catch (e) {
      if (!c.resp) toast(friendlyErr(e, '刮刮乐揭晓'));
    }
    const prizeNet = moneyOf(resp, ['prize_net', 'net_prize', 'net', 'prize', 'win_amount']) ??
      (resp.card ? moneyOf(resp.card, ['net', 'prize']) : null);
    const big = stage && stage.querySelector('[data-role="scratchBig"]');
    const sub = stage && stage.querySelector('[data-role="scratchSub"]');
    if (big) big.textContent = prizeNet != null && prizeNet > 0 ? '中奖 ' + fmtMoney(prizeNet) : '未中奖';
    if (sub) sub.innerHTML = prizeNet > 0 ? '税后到账金额如上，明细见奖金流水' : '感谢参与，祝下次好运';
    if (prizeNet > 0) toast('刮刮乐中奖，税后 ' + fmtMoney(prizeNet) + ' 已到账钱包');
    /* v1.23.7 刮完立即从未刮列表消失，进历史；多张自动下一张 */
    const doneCard = (resp && resp.card) || { id: c.id, ticket_no: c.ticket_no, anti_code: c.anti_code, status: 'revealed', net_cents: prizeNet, revealed_at: Date.now() };
    S.scratchMine = S.scratchMine.filter(t => String(t.id) !== String(c.id));
    S.scratchHistory = [doneCard, ...S.scratchHistory.filter(t => String(t.id) !== String(c.id))];
    loadState(true);
    const next = S.scratchQueue.shift();
    setTimeout(() => {
      if (!S.root || S.view !== 'scratch') return;
      if (next) { S.scratchCard = next; renderScratch(); toast('下一张 · 票号 ' + (next.ticket_no || next.id)); }
      else { S.scratchCard = null; renderScratch(); }
    }, 1400);
  }

  /* ---------- 即开抽奖 ---------- */
  async function viewInstant() {
    body().innerHTML = loadingHtml;
    await ensureBase();
    try {
      const d = await api(B + '/instant');
      S.instantTypes = asList(pick(d, ['types', 'items', 'list'], []));
      if (!S.instantTypes.length && Array.isArray(d)) S.instantTypes = d;
    } catch (e) {
      if (S.root && S.view === 'instant')
        body().innerHTML = `<div class="l83-wrap"><div class="l83-card">${emptyHtml(friendlyErr(e, '即开抽奖'), true)}</div></div>`;
      return;
    }
    if (!S.root || S.view !== 'instant') return;
    renderInstant();
  }
  function renderInstant() {
    const last = S.instantLast;
    body().innerHTML = `<div class="l83-wrap">${accountCardHtml()}
      <div class="l83-card"><h3>${icon('zap', 17)}即开抽奖</h3>
        <div class="l83-instant-stage">
          <div class="l83-instant-ball${last && last.rolling ? ' rolling' : ''}" data-role="instantBall">${last && !last.rolling ? esc(last.label) : '?'}</div>
          <div class="l83-sub" data-role="instantStatus">${last && !last.rolling
            ? (last.prizeNet > 0 ? `恭喜中奖，税后到账 <b style="color:#177245">${fmtMoney(last.prizeNet)}</b>` : '本次未中奖，感谢参与')
            : '选择下方抽奖档位，点击立即抽奖，结果即时揭晓'}</div>
          ${last && !last.rolling && last.resp ? taxHtml(last.resp) : ''}
        </div>
      </div>
      ${S.instantTypes.length ? S.instantTypes.map((t, i) => {
        const price = moneyOf(t, ['price', 'ticket_price', 'cost']);
        const top = moneyOf(t, ['top_prize', 'max_prize', 'prize_max']) ??
          (Array.isArray(t.prize_tiers) && t.prize_tiers.length
            ? Math.max(...t.prize_tiers.map(x => num(x.prize_cents))) : null);
        return `<div class="l83-card"><div class="l83-row">
          <div class="grow"><b style="font-size:15.5px">${esc(pick(t, ['name', 'title'], '即开抽奖'))}</b>
            <div class="l83-sub">${esc(pick(t, ['desc', 'description', 'rule'], '即买即开，中奖税后到账'))}${top != null ? ` · 最高奖（税前）${fmtMoney(top)}` : ''}</div></div>
          <button class="l83-btn solid" data-act="drawInstant" data-id="${i}">${price != null ? fmtMoney(price) + ' 立即抽奖' : '立即抽奖'}</button>
        </div></div>`;
      }).join('') : `<div class="l83-card">${emptyHtml('暂无即开抽奖活动')}</div>`}
      <p class="l83-note">${DISCLAIMER}。彩票账户余额内秒扣免密，中奖税前 / 税额 / 税后在奖金流水明示。</p>
    </div>`;
  }

  /* ---------- 守号 / 合买 / 竞猜动作 ---------- */
  async function saveKeep() {
    const err = selValid();
    if (err) { toast(err + '后再存守号'); return; }
    const t = currentTicket();
    const f = await confirmSheet('存为守号', [
      ['彩种', (gameById(t.game_id) || {}).name || ''],
      ['号码', (t.mode === 'dantuo' ? `胆 ${t.dan_reds.join(' ')} 拖 ${t.tuo_reds.join(' ')}` : t.reds.join(' ')) + ' | ' + t.blues.join(' ')],
    ], { needPay: false, okText: '保存守号', desc: '守号仅保存号码组合，续投时再校验支付密码。',
         extraHtml: `<div class="l83-field"><label>守号名称（可选）</label><div class="l83-input"><input data-f="keepName" maxlength="20" placeholder="如：生日号"></div></div>` });
    if (!f) return;
    try {
      await api(B + '/keep', { method: 'POST', body: { ...ticketBody(t, ''), name: f.keepName || undefined } });
      toast('守号已保存');
      S.pickTab = 'keep'; renderPick(); loadPickTabData();
    } catch (e) { toast(friendlyErr(e, '守号')); }
  }
  async function buyKeep(id) {
    const k = S.keep.find(x => String(pick(x, ['id', 'keep_id'], '')) === String(id));
    const n = k ? extractNumbers(k) : { reds: [], blues: [], dan: [], tuo: [] };
    const f = await confirmSheet('守号续投', [
      ['守号', k ? pick(k, ['name', 'title'], '守号') : id],
      ['号码', [...n.dan, ...(n.tuo.length ? n.tuo : n.reds)].join(' ') + ' | ' + n.blues.join(' ')],
      ['倍数', '1 倍'],
    ], { okText: '确认续投' });
    if (!f || S.busy) return;
    S.busy = true;
    try {
      const key = idem();
      const r = await api(B + '/keep/' + encodeURIComponent(id) + '/buy',
        { method: 'POST', body: { multiple: 1, idem: key, idem_key: key, pay_password: f.payPwd, pay_source: f.pay_source } });
      toast((r && r.msg) || '续投成功，祝好运');
      loadState(true); switchView('orders');
    } catch (e) { toast(friendlyErr(e, '守号续投')); }
    S.busy = false;
  }
  async function createHebuy() {
    const err = selValid();
    if (err) { toast(err + '后再发起合买'); return; }
    const t = currentTicket();
    const totalCost = ticketCostCents(t);
    const f = await confirmSheet('发起合买', [
      ['方案金额', fmtMoney(totalCost)],
      ['号码', (t.mode === 'dantuo' ? `胆 ${t.dan_reds.join(' ')} 拖 ${t.tuo_reds.join(' ')}` : t.reds.join(' ')) + ' | ' + t.blues.join(' ')],
    ], { okText: '发起并认购', desc: '发起人先认购自己填写的份额，其余份额开放站内用户认购；未满员按站内规则处理。',
         extraHtml: `
          <div class="l83-field"><label>合买标题（可选）</label><div class="l83-input"><input data-f="hbTitle" maxlength="24" placeholder="如：周末合买冲大奖"></div></div>
          <div class="l83-field"><label>总份额</label><div class="l83-input"><input data-f="hbTotal" inputmode="numeric" value="10"><span class="unit">份</span></div></div>
          <div class="l83-field"><label>我认购份额</label><div class="l83-input"><input data-f="hbMine" inputmode="numeric" value="1"><span class="unit">份</span></div></div>
`,
         amountCents: totalCost });
    if (!f) return;
    const totalShares = Math.max(1, Math.floor(num(f.hbTotal)) || 10);
    const myShares = Math.min(totalShares, Math.max(1, Math.floor(num(f.hbMine)) || 1));
    if (S.busy) return;
    S.busy = true;
    try {
      if (totalCost % totalShares !== 0) {
        toast('方案金额 ' + fmtMoney(totalCost) + ' 不能被 ' + totalShares + ' 份整除，请调整份数');
        S.busy = false; return;
      }
      await api(B + '/hebuy', { method: 'POST', body: {
        ...ticketBody(t, f.payPwd, f.pay_source), title: f.hbTitle || undefined, total_shares: totalShares,
        my_shares: myShares, own_shares: myShares,
      } });
      toast('合买已发起');
      loadState(true); loadPickTabData();
    } catch (e) { toast(friendlyErr(e, '合买')); }
    S.busy = false;
  }
  async function joinHebuy(id) {
    const h = S.hebuy.find(x => String(pick(x, ['id', 'hebuy_id'], '')) === String(id));
    const sharePrice = h ? moneyOf(h, ['share_price', 'per_share']) : null;
    const f = await confirmSheet('认购合买份额', [
      ['方案', h ? pick(h, ['title', 'name'], '合买方案') : id],
      ['每份金额', sharePrice != null ? fmtMoney(sharePrice) : '以服务端为准'],
    ], { okText: '确认认购', amountCents: sharePrice,
         extraHtml: `
          <div class="l83-field"><label>认购份额</label><div class="l83-input"><input data-f="shares" inputmode="numeric" value="1"><span class="unit">份</span></div></div>
` });
    if (!f) return;
    const shares = Math.max(1, Math.floor(num(f.shares)) || 1);
    if (S.busy) return;
    S.busy = true;
    try {
      const key = idem();
      await api(B + '/hebuy/' + encodeURIComponent(id) + '/join',
        { method: 'POST', body: { shares, idem: key, idem_key: key, pay_password: f.payPwd, pay_source: f.pay_source } });
      toast('认购成功 ' + shares + ' 份');
      loadState(true); loadPickTabData();
    } catch (e) { toast(friendlyErr(e, '合买认购')); }
    S.busy = false;
  }
  async function submitGuess() {
    const gg = S.games.find(x => x.kind === 'guess');
    const matches = (gg && gg.matches) || [];
    const selections = matches.filter(m => S.guessSel[m.id])
      .map(m => ({ match_id: m.id, pick: S.guessSel[m.id] }));
    if (!selections.length) { toast('请至少选择一场比赛的胜平负'); return; }
    const amountCents = Math.round(num(S.guess.amount) * 100);
    if (!(amountCents > 0)) { toast('请输入竞猜金额'); return; }
    let odds = 1;
    selections.forEach(sel => {
      const m = matches.find(x => x.id === sel.match_id);
      if (m && m.odds && m.odds[sel.pick]) odds *= Number(m.odds[sel.pick]);
    });
    const f = await confirmSheet('确认竞猜', [
      ['串关', selections.length + '串1 · 赔率 ' + odds.toFixed(2)],
      ['预计返奖（税前）', fmtMoney(Math.floor(amountCents * odds))],
      ['竞猜金额', fmtMoney(amountCents), 'total'],
    ] , { okText: '确认竞猜', amountCents });
    if (!f || S.busy) return;
    S.busy = true;
    try {
      const key = idem();
      const r = await api(B + '/guess', { method: 'POST', body: {
        game_id: gg ? gg.id : undefined, game_code: 'guess', selections,
        amount_cents: amountCents, idem: key, idem_key: key, pay_password: f.payPwd, pay_source: f.pay_source,
      } });
      toast((r && r.msg) || '竞猜已提交，开奖后结算');
      S.guessSel = {};
      loadState(true); switchView('orders');
    } catch (e) { toast(friendlyErr(e, '竞猜')); }
    S.busy = false;
  }

  /* ---------- 刮刮乐 / 即开动作 ---------- */
  const scratchCounts = {};
  async function buyScratch(idx) {
    const t = S.scratchTypes[idx]; if (!t || S.busy) return;
    const count = scratchCounts[idx] || 1;
    const price = moneyOf(t, ['price', 'ticket_price']);
    const f = await confirmSheet('购买刮刮乐', [
      ['票种', pick(t, ['name', 'title'], '刮刮乐')],
      ['张数', count + ' 张'],
      ['合计', price != null ? fmtMoney(price * count) : '以服务端为准', 'total'],
    ] , { okText: '确认购买', amountCents: price != null ? price * count : null });
    if (!f) return;
    S.busy = true;
    try {
      const key = idem();
      const r = await api(B + '/scratch/buy', { method: 'POST', body: {
        scratch_id: pick(t, ['id', 'scratch_id'], ''), code: pick(t, ['code'], ''), count,
        idem: key, idem_key: key, pay_password: f.payPwd, pay_source: f.pay_source,
      } });
      const tickets = asList(pick(r, ['cards', 'tickets', 'items', 'list'], []));
      const first = tickets[0] || r;
      const tid = pick(first, ['id', 'ticket_id'], '');
      if (r.lot_account) S.lotAccountCents = num(r.lot_account.balance_cents);
      if (!tid) { toast('购买成功，请在「我的刮刮乐」中刮开'); viewScratch(); }
      else {
        const mk = x => ({ id: pick(x,['id'],''), ticket_no: pick(x,['ticket_no'],''), anti_code: pick(x,['anti_code'],''),
          name: pick(t, ['name', 'title'], '刮刮乐'), resp: x });
        S.scratchMine = [...tickets, ...S.scratchMine];
        S.scratchCard = mk(first);
        S.scratchQueue = tickets.slice(1).map(mk);
        renderScratch();
        toast(count > 1 ? `已购买 ${count} 张，刮完自动下一张，也可点全部刮开` : '购买成功，刮开涂层吧');
      }
      loadState(true);
    } catch (e) { toast(friendlyErr(e, '刮刮乐购买')); }
    S.busy = false;
  }
  async function batchReveal() {
    if (S.busy || !S.scratchMine.length) return;
    S.busy = true;
    try {
      const r = await api(B + '/scratch/batch/reveal', { method: 'POST', body: { all: true } });
      toast(`已刮开 ${r.count || 0} 张，中奖 ${r.won_count || 0} 张，税后到账 ${fmtMoney(r.net_cents || 0)}`);
      S.scratchCard = null; S.scratchQueue = [];
      await viewScratch(); loadState(true);
    } catch (e) { toast(friendlyErr(e, '批量刮开')); }
    S.busy = false;
  }
  async function drawInstant(idx) {
    const t = S.instantTypes[idx]; if (!t || S.busy) return;
    const price = moneyOf(t, ['price', 'ticket_price', 'cost']);
    const f = await confirmSheet('即开抽奖', [
      ['活动', pick(t, ['name', 'title'], '即开抽奖')],
      ['抽奖金额', price != null ? fmtMoney(price) : '以服务端为准', 'total'],
    ], { okText: '确认抽奖', needPay: price !== 0, amountCents: price });
    if (!f) return;
    S.busy = true;
    S.instantLast = { rolling: true };
    renderInstant();
    const ball = S.root.querySelector('[data-role="instantBall"]');
    const roll = setInterval(() => {
      if (ball) ball.textContent = 1 + Math.floor(Math.random() * 99);
    }, 80);
    try {
      const key = idem();
      const r = await api(B + '/instant/draw', { method: 'POST', body: {
        instant_id: pick(t, ['id', 'instant_id'], ''), code: pick(t, ['code'], ''),
        idem: key, idem_key: key, pay_password: f.payPwd || '', pay_source: f.pay_source,
      } });
      await new Promise(res => setTimeout(res, 900));
      clearInterval(roll);
      if (r.lot_account) S.lotAccountCents = num(r.lot_account.balance_cents);
      const prizeNet = moneyOf(r, ['prize_net', 'net_prize', 'net', 'prize', 'win_amount']) || 0;
      const label = pick(r, ['label', 'result_label', 'tier_name', 'number'], prizeNet > 0 ? '奖' : '谢');
      S.instantLast = { rolling: false, label: String(label).slice(0, 4), prizeNet, resp: r };
      renderInstant();
      toast(prizeNet > 0 ? '中奖，税后 ' + fmtMoney(prizeNet) + ' 已到账' : '本次未中奖');
      loadState(true);
    } catch (e) {
      clearInterval(roll);
      S.instantLast = null;
      renderInstant();
      toast(friendlyErr(e, '即开抽奖'));
    }
    S.busy = false;
  }

  /* ---------- 事件分发 ---------- */
  function onInput(e) {
    const f = e.target.dataset && e.target.dataset.f;
    if (f === 'guessAmount') S.guess.amount = e.target.value;
  }
  function onChange(e) {
    const f = e.target.dataset && e.target.dataset.f;
    if (f === 'append') { S.append = e.target.checked; renderPick(); }
  }
  async function onClick(e) {
    const tab = e.target.closest('.l83-tab');
    if (tab) return switchView(tab.dataset.view);
    const ball = e.target.closest('[data-ball]');
    if (ball) return toggleBall(ball.dataset.ball, Number(ball.dataset.n));
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const act = t.dataset.act, id = t.dataset.id;
    if (act === 'back') return closeLottery1183();
    if (act === 'lotTheme') { S.theme = id; try { localStorage.setItem('xc_lot_theme', id); } catch {}
      S.root.className = 'l83-layer l83-theme-' + id;
      S.root.querySelectorAll('.l83-themebar button').forEach(b => b.classList.toggle('on', b.dataset.id === id)); return; }
    if (act === 'acctRecharge') return acctMove('recharge');
    if (act === 'acctWithdraw') return acctMove('withdraw');
    if (act === 'batchReveal') return batchReveal();
    if (act === 'retry') { await loadState(true); return switchView(S.view); }
    if (act === 'goPick') {
      const g = S.games.find(x => String(x.id) === String(id));
      if (g && g.kind === 'guess') { S.pickTab = 'guess'; return switchView('pick'); }
      if (g) S.gameId = g.id;
      return switchView('pick');
    }
    if (act.startsWith('goPickTab:')) { S.pickTab = act.split(':')[1]; return switchView('pick'); }
    if (act === 'goScratch') return switchView('scratch');
    if (act === 'goInstant') return switchView('instant');
    if (act === 'goOrders') return switchView('orders');
    if (act === 'goLedger') return switchView('ledger');
    if (act === 'goDraws') return switchView('draws');
    if (act === 'quickOne') { switchView('pick'); setTimeout(quickPick, 30); return; }
    if (act === 'pickGame') {
      const g = S.games.find(x => String(x.id) === String(id));
      if (g) { S.gameId = g.id; S.reds.clear(); S.blues.clear(); S.dan.clear(); S.tuo.clear(); renderPick(); }
      return;
    }
    if (act === 'pickMode') { S.mode = id; renderPick(); return; }
    if (act === 'pickTab') { S.pickTab = id; renderPick(); loadPickTabData(); return; }
    if (act === 'quickPick') return quickPick();
    if (act === 'clearPick') { S.reds.clear(); S.blues.clear(); S.dan.clear(); S.tuo.clear(); renderPick(); return; }
    if (act === 'mult') { S.multiple = Math.min(99, Math.max(1, S.multiple + Number(id))); renderPick(); return; }
    if (act === 'addCart') {
      const err = selValid();
      if (err) { toast(err); return; }
      S.cart.push(currentTicket());
      toast('已加入投注清单（共 ' + S.cart.length + ' 张）');
      renderPick(); return;
    }
    if (act === 'delCart') { S.cart.splice(Number(id), 1); renderPick(); return; }
    if (act === 'confirmBuy') return doBuy();
    if (act === 'saveKeep') return saveKeep();
    if (act === 'buyKeep') return buyKeep(id);
    if (act === 'createHebuy') return createHebuy();
    if (act === 'joinHebuy') return joinHebuy(id);
    if (act === 'refreshHebuy') return loadPickTabData();
    if (act === 'submitGuess') return submitGuess();
    if (act === 'guessPick') {
      const [mid, pk] = id.split(':');
      if (S.guessSel[mid] === pk) delete S.guessSel[mid]; else S.guessSel[mid] = pk;
      renderPick(); return;
    }
    if (act === 'orderFilter') { S.orderFilter = id; renderOrders(); return; }
    if (act === 'watchDraw') {
      const d = S.draws.find(x => String(pick(x, ['id', 'draw_id'], '')) === String(id));
      if (d) showDrawAnim({
        gameName: pick(d, ['game_name', 'name'], (gameById(pick(d, ['game_id'], '')) || {}).name),
        period: pick(d, ['period', 'issue'], ''),
        numbers: extractNumbers(pick(d, ['win_numbers', 'winning_numbers'], d)),
      });
      return;
    }
    if (act === 'watchOrder') {
      const o = S.orders.find(x => String(pick(x, ['id', 'order_id'], '')) === String(id));
      if (o) showDrawAnim({
        gameName: pick(o, ['game_name', 'name'], (gameById(pick(o, ['game_id'], '')) || {}).name),
        period: pick(o, ['period', 'issue'], ''),
        numbers: extractNumbers(o),
        resp: o,
      });
      return;
    }
    if (act === 'scratchCnt') {
      const [i, d] = id.split(':');
      scratchCounts[i] = Math.min(20, Math.max(1, (scratchCounts[i] || 1) + Number(d)));
      const el = S.root.querySelector('[data-role="scratchCnt' + i + '"]');
      if (el) el.textContent = scratchCounts[i] + ' 张';
      return;
    }
    if (act === 'buyScratch') return buyScratch(Number(id));
    if (act === 'openScratch') {
      const t = S.scratchMine.find(x => String(x.id) === String(id)) || {};
      S.scratchCard = { id, ticket_no: t.ticket_no, anti_code: t.anti_code, name: t.scratch_name || t.name || '刮刮乐', resp: null };
      renderScratch();
      const wrap = S.root.querySelector('[data-role="scratchWrap"]');
      if (wrap) wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (act === 'revealAll') return revealScratch(true);
    if (act === 'closeScratch') { S.scratchCard = null; renderScratch(); return; }
    if (act === 'drawInstant') return drawInstant(Number(id));
  }

  /* ---------- 入口覆盖：旧入口全走新页 ----------
   * bundle-features.js 懒加载后执行 window.openLottery29 = 旧实现，
   * 用不可写属性陷阱锁住，后续赋值被忽略，任何旧按钮都进新页。 */
  window.openLottery1183 = openLottery1183;
  window.closeLottery1183 = closeLottery1183;
  const lockEntry = (name, fn) => {
    try {
      Object.defineProperty(window, name, {
        configurable: true, enumerable: true,
        get: () => fn,
        set: () => { /* 忽略旧实现覆盖 */ },
      });
    } catch { window[name] = fn; }
  };
  lockEntry('openLottery29', openLottery1183);
  lockEntry('closeLottery29', closeLottery1183);
})();
