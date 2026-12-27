/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* trade118 交易大厅（游戏模拟 · 非真实金融）全屏页
 * 入口：window.openTrade118() / window.closeTrade118()
 * 样式：/css/trade118.css（未引入时本脚本自动注入）
 * 鉴权：localStorage xc_token，每次请求现取（令牌轮换不失效），Bearer 头同 app.js 约定
 * 红涨绿跌 · 无外部 CDN · 品牌色文字徽标（不嵌商标图）
 * 接口契约（新接口字段容错读取，未就绪时友好提示、不造假数据）：
 *   GET  /api/trade118/quote/:code?period=1m|5m|15m|30m|60m|1d|1w|1M&indicator=ma|macd|kdj|boll|rsi|obv
 *        兼容旧返回 {inst,bids,asks,trades,klines}；新字段可选：
 *        bids/asks 十档、funding{rate|funding_rate,next_settle_at,mark_price,index_price}、
 *        indicator_data{macd:{dif,dea,hist}|kdj:{k,d,j}|boll:{upper,mid,lower}|rsi:[..]|obv:[..]}
 *        （指标序列缺失时前端按 K 线本地计算；klines 支持对象或 [t,o,h,l,c,v] 数组）
 *   POST /api/trade118/order  另带 margin_mode:isolated|cross、trailing_tp{activation_price,pct}、
 *        iceberg{display_qty,slices}、auction{session:open|close}（未启用不带）
 *   POST /api/trade118/option/combo {code,strategy:straddle|spread|covered,option_type,direction,
 *        qty,strike,strike2,expiry_days,legs:[{side,option_type,strike,qty}]}
 *   GET  /api/trade118/amm/pools（或 /amm）· POST /amm/swap · POST /amm/liquidity
 *   GET  /api/trade118/ieo（或 /ieo/projects）· POST /ieo/subscribe {project_id,code,amount,amount_cents}
 *   GET  /api/trade118/funding/:code（quote 未带资金费率时补拉，失败静默）
 *   POST /api/trade118/stream/subscribe {codes} · GET /api/trade118/stream/poll?since=
 *        增量行情：打开行情/标的订阅、1 秒 poll 只 patch 价格节点不全量重渲染，退出取消订阅；
 *        订阅/poll 失败静默降级回原定时全量刷新
 *   GET  /api/trade118/stabilizer 稳市状态公告（失败静默隐藏标识条）
 *   GET  /api/trade118/credit 信用账户/券源/空头统计 · POST /credit/open 开通
 *        POST /credit/short {code,qty} 融券做空 · POST /credit/cover {position_id} 回补
 *        （字段容错读取；后台拉取失败静默降级，用户主动操作失败才提示）
 * 晒单分享走现有接口：聊天 GET /api/messages/conversations + socket private:send/group:send，
 *   广场 POST /api/moments，晒单图 POST /api/upload/image；任一步失败降级为复制文本。 */
(() => {
  'use strict';
  if (window.__xcTrade118) return;
  window.__xcTrade118 = true;

  const MARKETS = [
    ['all', '全部'], ['stock', '股票'], ['etf', 'ETF'],
    ['future', '期货'], ['fx', '外汇'], ['crypto', '加密'],
  ];
  const MARKET_CN = { stock: '股票', etf: 'ETF', future: '期货', fx: '外汇', crypto: '加密' };
  const PALETTE = ['#c92a37', '#0f6fde', '#7c4dff', '#0d7a3e', '#e07b00', '#00838f', '#ad1457', '#3949ab', '#5d4037', '#455a64'];
  const RISK_KEY = 'xc_trade118_risk_ack';
  const DISCLAIMER = '【仅游戏模拟，非真实金融市场，不构成任何投资建议】';
  const PERIODS = [['1m', '1分'], ['5m', '5分'], ['15m', '15分'], ['30m', '30分'], ['60m', '60分'], ['1d', '日K'], ['1w', '周K'], ['1M', '月K']];
  const INDICATORS = [['ma', 'MA'], ['macd', 'MACD'], ['kdj', 'KDJ'], ['boll', 'BOLL'], ['rsi', 'RSI'], ['obv', 'OBV']];
  const newOrder = () => ({
    side: 'long', type: 'market', price: '', qty: '', lev: 1, tp: '', sl: '',
    marginMode: 'isolated',
    trailingOn: false, trailingAct: '', trailingPct: '',
    icebergOn: false, icebergQty: '', icebergSlices: '',
    auctionOn: false, auctionSession: 'open',
  });
  const newCombo = () => ({ strategy: 'straddle', optionType: 'call', direction: 'long', qty: '', offsetPct: '5', expiryDays: '7' });

  const S = {
    root: null, view: 'market', market: 'all', q: '',
    items: [], detail: null, quote: null, chartMode: 'k',
    period: '1m', indicator: 'ma', funding: null, fundingTriedFor: '',
    account: null, rank: null, announce: null, positions: [],
    amm: null, ieo: null, share: null,
    stabilizer: null, credit: undefined, creditQty: '',
    timers: [], searchTimer: 0, busy: false,
    order: newOrder(), combo: newCombo(),
  };

  /* ---------- 工具 ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const pick = (o, keys, dflt) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return dflt; };
  const cls = v => (num(v) > 0 ? 't118-up' : num(v) < 0 ? 't118-down' : 't118-flat');
  const sign = v => (num(v) > 0 ? '+' : '');
  function fmtPrice(v) {
    const n = num(v), a = Math.abs(n);
    if (!a) return '0.00';
    const d = a >= 1000 ? 2 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6;
    return n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const fmtMoney = cents => { const v=num(cents)/100,a=Math.abs(v),sg=v<0?'-':''; if(a>=1e12)return sg+'¥'+(a/1e12).toFixed(2)+'万亿'; if(a>=1e8)return sg+'¥'+(a/1e8).toFixed(2)+'亿'; if(a>=1e6)return sg+'¥'+(a/1e4).toFixed(1)+'万'; return sg+'¥'+a.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}); };
  const fmtSignedMoney = cents => (num(cents) > 0 ? '+' : num(cents) < 0 ? '-' : '') + fmtMoney(Math.abs(num(cents)));
  function fmtQty(v) {
    const n = num(v), a = Math.abs(n);
    if (a >= 1e8) return (n / 1e8).toFixed(2) + '亿';
    if (a >= 1e4) return (n / 1e4).toFixed(2) + '万';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
  }
  function fmtTime(t) {
    if (t == null || t === '') return '';
    const n = Number(t);
    const d = Number.isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(t);
    if (isNaN(d)) return String(t);
    const p = x => String(x).padStart(2, '0');
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function badgeHtml(it, size) {
    const name = String(pick(it, ['name', 'code'], '?'));
    let color = pick(it, ['color'], '');
    if (!/^#[0-9a-fA-F]{3,8}$/.test(color)) {
      let h = 0; const s = String(pick(it, ['code', 'name'], ''));
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      color = PALETTE[h % PALETTE.length];
    }
    const ch = /[\u4e00-\u9fff]/.test(name[0]) ? name[0] : name.slice(0, 2).toUpperCase();
    return `<span class="t118-badge" style="background:#EEF0F3;color:#5A6272${size ? `;width:${size}px;height:${size}px` : ''}">${esc(ch)}</span>`;
  }
  let toastTimer = 0;
  function toast(msg) {
    if (!S.root) { try { window.toast && window.toast(msg); } catch {} return; }
    let el = S.root.querySelector('.t118-toast');
    if (!el) { el = document.createElement('div'); el.className = 't118-toast'; S.root.appendChild(el); }
    el.textContent = msg; el.style.display = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2400);
  }

  /* ---------- API ---------- */
  async function api(path, opts = {}) {
    const token = localStorage.getItem('xc_token') || '';
    const r = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || (d && d.code !== undefined && d.code !== 0 && d.code !== '0')) {
      const e = new Error(d.msg || d.message || (r.status === 401 ? '请先登录' : '请求失败（' + r.status + '）'));
      e.status = r.status; e.data = d; throw e;
    }
    /* 兼容 {code:0,msg,data:{...}} 包装与旧版裸返回 */
    if (d && d.code !== undefined && d.data !== undefined) {
      return Array.isArray(d.data) ? d.data
        : (d.data && typeof d.data === 'object' ? { ...d.data, msg: d.data.msg || d.msg } : d.data);
    }
    return d;
  }
  /* 主接口 404/未就绪时试备选路径（仅 GET 或未执行的请求，防重复下单类副作用） */
  async function apiFallback(paths, opts) {
    let lastErr = null;
    for (const p of paths) {
      try { return await api(p, opts); } catch (e) {
        lastErr = e;
        if (e.status !== 404 && e.status !== 405) throw e;
      }
    }
    throw lastErr || new Error('接口未就绪');
  }
  const asList = d => Array.isArray(d) ? d
    : (d && (d.items || d.list || d.rows || d.pools || d.projects || d.data)) || [];
  const friendlyErr = (e, what) => (e && (e.status === 404 || e.status === 405))
    ? what + '接口尚未就绪，请稍后再试（后端上线后自动可用）'
    : ((e && e.message) || what + '失败');

  /* ---------- 骨架 ---------- */
  function ensureCss() {
    if (document.querySelector('link[href*="trade118.css"]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = '/css/trade118.css';
    document.head.appendChild(l);
  }
  function openTrade118() {
    ensureCss();
    if (S.root) { S.root.style.display = ''; loadAccount(true).then(acc => maybeMarginGate(acc)); return; }
    const root = document.createElement('div');
    root.id = 'trade118Root';
    root.className = 'trade118-layer';
    root.innerHTML = `
      <div class="t118-head">
        <button class="t118-back" data-act="back" aria-label="返回">‹</button>
        <div class="t118-title"><span data-role="title">交易大厅</span><span class="t118-sim-badge">模拟盘</span></div>
        <div class="t118-head-right"><div class="t118-head-equity"><small>模拟总资产</small><span data-role="equity">--</span></div></div>
      </div>
      <div class="t118-riskbar">${DISCLAIMER}</div>
      <nav class="t118-tabs">
        ${[['market', '行情'], ['positions', '持仓'], ['orders', '委托'], ['assets', '资产'], ['rank', '排行榜']]
          .map(([v, t]) => `<button class="t118-tab${v === S.view ? ' on' : ''}" data-view="${v}">${t}</button>`).join('')}
        <button class="t118-tab" data-act="moreTabs">更多 ▾</button>
      </nav>
      <div class="t118-body" data-role="body"></div>`;
    document.body.appendChild(root);
    S.root = root;
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onChange);
    document.addEventListener('visibilitychange', onVis);
    if (!localStorage.getItem(RISK_KEY)) showRiskModal();
    switchView(S.view);
    loadAccount(true).then(acc => maybeMarginGate(acc));
  }
  function closeTrade118() {
    stopTimers();
    document.removeEventListener('visibilitychange', onVis);
    if (S.root) S.root.remove();
    S.root = null; S.detail = null; S.quote = null;
  }
  function onVis() { if (!document.hidden && S.root) refreshCurrent(); }
  function stopTimers() { S.timers.forEach(clearInterval); S.timers = []; clearTimeout(S.searchTimer); cancelStream(); }
  function every(ms, fn) { S.timers.push(setInterval(() => { if (!document.hidden && S.root) fn(); }, ms)); }
  const body = () => S.root && S.root.querySelector('[data-role="body"]');
  function setTitle(t) { const el = S.root && S.root.querySelector('[data-role="title"]'); if (el) el.textContent = t; }
  function paintEquity() {
    const el = S.root && S.root.querySelector('[data-role="equity"]');
    if (el) el.textContent = S.account ? fmtMoney(S.account.equity_cents) : '--';
  }
  const loadingHtml = '<div class="t118-loading"><span class="t118-spin"></span>加载中…</div>';
  const emptyHtml = (msg, retry) => `<div class="t118-empty">${esc(msg)}${retry ? '<br><button data-act="retry">重新加载</button>' : ''}</div>`;

  function switchView(v) {
    S.view = v; S.detail = null; S.quote = null;
    stopTimers();
    S.root.querySelectorAll('.t118-tab').forEach(t => t.classList.toggle('on', t.dataset.view === v));
    setTitle('交易大厅');
    ({ market: viewMarket, positions: viewPositions, orders: viewOrders, assets: viewAssets, amm: viewAmm, ieo: viewIeo, rank: viewRank, announce: viewAnnounce }[v] || viewMarket)();
  }
  function refreshCurrent() {
    if (S.detail) loadQuote(true);
    else if (S.view === 'market') loadMarkets(true);
    else if (['positions', 'orders', 'assets'].includes(S.view)) loadAccount().then(() => switchView(S.view));
    else if (S.view === 'amm') loadAmm(true);
    else if (S.view === 'ieo') loadIeo(true);
  }


  /* ---------- 增量行情流：订阅 + 1 秒 poll，只 patch 价格节点 ----------
   * 失败静默降级：订阅失败记 deadSig 本页不再重试，poll 连败 3 次停流，
   * 原有 5 秒行情 / 3 秒详情全量刷新始终保留作兜底。退出（切页/关页）取消订阅。 */
  const stream = { timer: 0, codes: [], sig: '', since: '', seq: 0, busy: false, fails: 0, deadSig: '' };
  function cancelStream(notify = true) {
    stream.seq++;
    if (stream.timer) { clearInterval(stream.timer); stream.timer = 0; }
    const had = stream.codes.length > 0;
    stream.codes = []; stream.sig = ''; stream.since = ''; stream.busy = false; stream.fails = 0;
    if (notify) stream.deadSig = ''; /* 退出后下次进入可重新订阅 */
    if (notify && had) api('/api/trade118/stream/subscribe', { method: 'POST', body: { codes: [] } }).catch(() => {});
  }
  function extractTicks(d) {
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    for (const k of ['snapshot', 'ticks', 'quotes', 'updates', 'items', 'list', 'rows']) if (Array.isArray(d[k])) return d[k];
    if (Array.isArray(d.data)) return d.data;
    if (d.data && typeof d.data === 'object') return Object.entries(d.data).map(([code, v]) => ({ code, ...(v || {}) }));
    if (d.code && (d.price != null || d.last_price != null)) return [d];
    return [];
  }
  const streamCursor = d => (d && typeof d === 'object' && !Array.isArray(d))
    ? pick(d, ['since', 'next_since', 'cursor', 'seq', 'ts', 'server_time'], '') : '';
  async function subscribeStream(codes) {
    codes = [...new Set((codes || []).map(c => String(c || '')).filter(Boolean))].slice(0, 300); // 与服务端 stream_max_codes 默认 300 对齐，覆盖全市场列表
    if (!codes.length || !S.root) return;
    const sig = codes.join(',');
    if ((sig === stream.sig && stream.timer) || sig === stream.deadSig) return;
    cancelStream(false);
    const seq = ++stream.seq;
    stream.codes = codes; stream.sig = sig; stream.since = ''; stream.fails = 0;
    try {
      const d = await api('/api/trade118/stream/subscribe', { method: 'POST', body: { codes } });
      if (seq !== stream.seq || !S.root) return;
      const cur = streamCursor(d); if (cur !== '') stream.since = cur;
      applyTicks(extractTicks(d));
      stream.timer = setInterval(() => { if (!document.hidden && S.root) pollStream(seq); }, 5000); /* v1.21.6 静默5秒 */
      pollStream(seq);
    } catch {
      if (seq === stream.seq) { stream.deadSig = sig; stream.codes = []; stream.sig = ''; }
    }
  }
  async function pollStream(seq) {
    if (stream.busy || seq !== stream.seq || !stream.codes.length) return;
    stream.busy = true;
    try {
      const qs = stream.since !== '' && stream.since != null ? '?since=' + encodeURIComponent(stream.since) : '';
      const d = await api('/api/trade118/stream/poll' + qs);
      if (seq !== stream.seq) return;
      stream.fails = 0;
      const cur = streamCursor(d); if (cur !== '') stream.since = cur;
      applyTicks(extractTicks(d));
    } catch {
      if (seq === stream.seq && ++stream.fails >= 3) cancelStream(false);
    } finally { if (seq === stream.seq) stream.busy = false; }
  }
  function flashTick(el, up) { /* v1.21.6 消闪：价格变化只改数字，不闪底色不动画 */ }
  function applyTicks(ticks) {
    if (!S.root || !ticks || !ticks.length) return;
    for (const t of ticks) {
      if (!t || typeof t !== 'object') continue;
      const code = String(pick(t, ['code', 'symbol'], ''));
      const price = num(pick(t, ['price', 'last_price', 'last', 'close'], 0));
      if (!code || !(price > 0)) continue;
      let chg = pick(t, ['change_pct', 'changePercent', 'pct_change'], null);
      const prev = num(pick(t, ['prev_close', 'pre_close', 'open'], 0));
      if (chg == null && prev > 0) chg = (price - prev) / prev * 100;
      const vol = pick(t, ['volume', 'vol'], null);
      const item = S.items.find(i => String(i.code) === code);
      const oldPrice = item ? num(item.price) : (S.detail && String(S.detail.code) === code ? num(S.detail.price) : 0);
      if (item) { item.price = price; if (chg != null) item.change_pct = num(chg); if (vol != null) item.volume = vol; }
      /* 行情列表行：只改价格/涨跌/量三个节点（行映射建一次，400 行不逐 tick 全表扫） */
      if (!applyTicks._rows || !applyTicks._rows.size || ![...applyTicks._rows.values()][0].isConnected) {
        applyTicks._rows = new Map([...S.root.querySelectorAll('.t118-row')].map(r => [r.dataset.code, r]));
      }
      const row = applyTicks._rows.get(code);
      if (row) {
        const pv = row.querySelector('[data-role="rowPriceVal"]');
        const pw = row.querySelector('[data-role="rowPrice"]');
        const vv = row.querySelector('[data-role="rowVol"]');
        const cv = row.querySelector('[data-role="rowChg"]');
        if (pv) pv.textContent = fmtPrice(price);
        if (pw && chg != null) pw.className = 't118-price ' + cls(chg);
        if (vv && vol != null) vv.textContent = '量 ' + fmtQty(vol);
        if (cv && chg != null) {
          cv.className = num(chg) > 0 ? 'up' : num(chg) < 0 ? 'down' : '';
          cv.textContent = sign(chg) + num(chg).toFixed(2) + '%';
        }
        if (oldPrice && price !== oldPrice) flashTick(row, price > oldPrice);
      }
      /* 标的详情：只改现价/涨跌/盘口中价与预估，不重渲染图表盘口下单区 */
      if (S.detail && String(S.detail.code) === code) {
        S.detail.price = price;
        if (chg != null) S.detail.change_pct = num(chg);
        if (vol != null) S.detail.volume = vol;
        const c = num(S.detail.change_pct);
        const prevClose = c !== -100 && price ? price / (1 + c / 100) : price;
        const amt = price - prevClose;
        const dp = S.root.querySelector('[data-role="dPrice"]');
        const dc = S.root.querySelector('[data-role="dChg"]');
        const bm = S.root.querySelector('[data-role="bookMidPrice"]');
        if (dp) { dp.textContent = fmtPrice(price); dp.className = 't118-d-price ' + cls(c); }
        if (dc) { dc.textContent = `${sign(amt)}${fmtPrice(amt)} ${sign(c)}${c.toFixed(2)}%`; dc.className = 't118-d-chg ' + cls(c); }
        if (bm) { bm.textContent = fmtPrice(price); bm.className = cls(c); }
        const priceInput = S.root.querySelector('[data-f="price"]');
        if (priceInput && priceInput.disabled) priceInput.placeholder = fmtPrice(price);
        if (oldPrice && price !== oldPrice) flashTick(dp, price > oldPrice);
        paintEstimate();
      }
    }
  }

  /* ---------- 稳市状态 / 风险标识条（纯虚拟，失败静默隐藏） ---------- */
  async function loadStabilizer() {
    try {
      const d = await api('/api/trade118/stabilizer');
      S.stabilizer = d && typeof d === 'object' ? d : null;
    } catch { S.stabilizer = null; }
    paintStabilizer();
  }
  function stabilizerHtml() {
    /* 服务端 GET /api/trade118/stabilizer 真实形状：
       {index:{avg_change_pct,stocks,up,down},tier,auto_on,halt_all,thresholds,
        totals,institutions:[{id,name,fund_cap_cents,balance_cents,used_cents,enabled,paused,holdings}],
        announcements:[{title,body,created_at}],notice} */
    const raw = S.stabilizer;
    if (!raw || typeof raw !== 'object') return '';
    const tier = Math.max(0, Math.min(3, Math.floor(num(raw.tier))));
    const idx = raw.index && typeof raw.index === 'object' ? raw.index : {};
    const avgPct = idx.avg_change_pct != null ? num(idx.avg_change_pct) : null;
    const insts = Array.isArray(raw.institutions) ? raw.institutions : [];
    const ready = insts.filter(x => x && x.enabled !== false && !x.paused);
    const paused = raw.auto_on === false || (insts.length > 0 && ready.length === 0);
    const tierCn = ['', '一级', '二级', '三级'][tier];
    const stateCn = raw.halt_all ? '市场熔断 · 已暂停'
      : paused ? '已暂停'
      : tier > 0 ? tierCn + '协同承接中' : '待命监测';
    /* 分级参与口径与服务端 stabAuto 一致：L1 一家、L2 两家、L3 四家 */
    const participants = tier > 0 ? ready.slice(0, tier === 1 ? 1 : tier === 2 ? 2 : 4) : ready;
    const names = participants.map(x => x.name).filter(Boolean);
    const ann = Array.isArray(raw.announcements) && raw.announcements.length ? raw.announcements[0] : null;
    const annText = ann ? [ann.title, ann.body].filter(Boolean).join('：') : '';
    const totals = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
    const clsName = tier >= 3 ? 'danger' : (tier > 0 || paused || raw.halt_all) ? 'warn' : 'idle';
    const stabPct = Math.min(100, Math.abs(avgPct || 0) / 8 * 100);
    const detail = insts.map(x => `<div class="stab1247-inst"><b>${esc(x.name || '')}</b><div>状态：${x.paused || x.enabled === false ? '已暂停' : tier > 0 ? '协同承接中' : '待命监测'}</div><div>资金：可用 ${fmtMoney(x.balance_cents)} / 上限 ${fmtMoney(x.fund_cap_cents)} · 已用 ${fmtMoney(x.used_cents)}</div><div>动作：${(x.holdings && x.holdings.length) ? '持有 ' + x.holdings.map(h => esc(h.name || h.code) + ' ' + h.qty + '股').join('、') : '暂无持仓，待命承接'}</div></div>`).join('');
    return `<div class="stab1246 stab1247-wrap" role="status"><button type="button" class="stab1247-btn" data-act="stabToggle" aria-expanded="false"><span class="t118-stab-dot"></span><span>稳市机构 · ${esc(stateCn)}${avgPct != null ? ` · 指数 ${sign(avgPct)}${avgPct.toFixed(2)}%` : ''}</span><span class="stab-bar1246"><i style="width:${stabPct.toFixed(0)}%"></i></span><span>距触发 ${Math.max(0, 8 - Math.abs(avgPct || 0)).toFixed(2)}%</span><span data-stab-arrow>展开四家明细 ▾</span></button><div class="stab1247-detail" data-stab-detail hidden>${detail || '<div class="stab1247-inst">暂无机构数据</div>'}</div></div>`;
  }
  function paintStabilizer() {
    if (!S.root) return;
    const html = stabilizerHtml();
    S.root.querySelectorAll('[data-role="stabilizerBar"]').forEach(el => {
      el.innerHTML = html; el.style.display = html ? '' : 'none';
    });
  }

  /* ---------- 信用账户 / 融券做空（纯虚拟，字段容错） ---------- */
  const normPct = v => { const n = num(v); return n > 10 ? n : n * 100; };
  function creditInfo() {
    const c = S.credit;
    if (!c || typeof c !== 'object') return null;
    const acc = { ...c, ...(c.account || c.credit_account || {}) };
    const st = String(pick(acc, ['status', 'state'], '')).toLowerCase();
    let opened = pick(acc, ['opened', 'is_open', 'has_credit', 'credit_opened', 'enabled'], null);
    if (opened == null) opened = ['open', 'opened', 'active', 'normal'].includes(st) ? true
      : ['none', 'not_opened', 'closed', 'unopened'].includes(st) ? false
      : pick(acc, ['guarantee_ratio', 'credit_limit_cents', 'quota_cents', 'available_cents'], null) != null;
    const list = (...keys) => { for (const k of keys) { if (Array.isArray(c[k])) return c[k]; if (Array.isArray(acc[k])) return acc[k]; } return []; };
    return {
      raw: c, acc, opened: !!opened,
      positions: list('positions', 'shorts', 'short_positions', 'credit_positions'),
      sources: list('borrow_sources', 'sources', 'pool', 'borrowable', 'source_list', 'instruments', 'securities'),
      stats: c.pressure || c.short_stats || c.stats || c.statistics || acc.short_stats || {},
      cfg: c.cfg && typeof c.cfg === 'object' ? c.cfg : {},
      topShorts: list('top_shorts', 'short_ranking', 'by_code'),
    };
  }
  function creditMoney(acc, centsKeys, yuanKeys) {
    const cents = pick(acc, centsKeys, null);
    if (cents != null) return fmtMoney(cents);
    const yuan = pick(acc, yuanKeys, null);
    return yuan != null ? fmtMoney(num(yuan) * 100) : '--';
  }
  function guaranteeHtml(info) {
    /* 服务端：每笔空单 positions[].maintenance.ratio（倍数），预警/强平线在 cfg.warn_ratio_bp/liq_ratio_bp */
    const ratios = info.positions.map(p => p.maintenance && p.maintenance.ratio).filter(v => v != null);
    const rawRatio = ratios.length ? Math.min(...ratios.map(num))
      : pick(info.acc, ['guarantee_ratio', 'maintenance_ratio', 'margin_ratio', 'ratio', 'guarantee_rate'], null);
    if (rawRatio == null) return `<div class="t118-credit-ratio"><span>维持担保比例</span><b>--</b><small>暂无空单，开仓后按最低一笔实时展示</small></div>`;
    const ratio = normPct(rawRatio);
    const warnAt = info.cfg.warn_ratio_bp != null ? num(info.cfg.warn_ratio_bp) / 100
      : normPct(pick(info.acc, ['warning_ratio', 'warn_ratio'], 1.3));
    const liqAt = info.cfg.liq_ratio_bp != null ? num(info.cfg.liq_ratio_bp) / 100
      : normPct(pick(info.acc, ['liquidation_ratio', 'close_ratio', 'force_ratio'], 1.1));
    const danger = ratio < liqAt, warn = !danger && ratio < warnAt;
    const backendWarn = pick(info.acc, ['warning_level', 'warning', 'risk_level', 'alert'], '');
    const width = Math.max(0, Math.min(100, ratio / 3));
    return `<div class="t118-credit-ratio ${danger ? 'danger' : warn ? 'warn' : 'ok'}">
      <span>维持担保比例</span><b>${ratio.toFixed(1)}%</b>
      <small>${danger ? `低于强平线 ${liqAt.toFixed(0)}%，请立即回补或追加担保（模拟）`
        : warn ? `低于预警线 ${warnAt.toFixed(0)}%，注意回补风险（模拟）`
        : `预警线 ${warnAt.toFixed(0)}% · 强平线 ${liqAt.toFixed(0)}%`}${backendWarn ? ' · ' + esc(backendWarn) : ''}</small>
      <div class="t118-ratio-bar"><i style="width:${width.toFixed(1)}%"></i></div>
    </div>`;
  }
  function shortStatsHtml(info) {
    /* 服务端 pressure：{total_notional_cents,by_code:[{code,qty,notional_cents,users}],top_users,top_share,concentrated} */
    const st = info.stats || {};
    const byCode = Array.isArray(st.by_code) ? st.by_code : [];
    const totalQty = pick(st, ['total_short_qty', 'short_qty', 'total_qty', 'qty'], null)
      ?? (byCode.length ? byCode.reduce((a, x) => a + num(x.qty), 0) : null);
    const totalVal = pick(st, ['total_notional_cents', 'total_short_value_cents', 'short_value_cents', 'value_cents'], null);
    const ratio = pick(st, ['short_ratio', 'ratio', 'short_pct'], null)
      ?? (st.top_share != null ? num(st.top_share) : null);
    const users = pick(st, ['short_users', 'users', 'accounts', 'short_accounts'], null)
      ?? (byCode.length ? byCode.reduce((a, x) => a + num(x.users), 0) : null);
    const posCount = pick(st, ['positions', 'position_count', 'short_positions'], null);
    const top = (Array.isArray(st.top) ? st.top : byCode.length ? byCode : info.topShorts).slice(0, 5);
    if (totalQty == null && totalVal == null && ratio == null && !top.length) {
      return `<div class="t118-note">空头统计暂无数据（接口返回后自动展示）· 纯虚拟模拟</div>`;
    }
    return `<div class="t118-short-stats">
      <div><label>全市场空单量</label><b>${totalQty != null ? fmtQty(totalQty) : '--'}</b></div>
      <div><label>空单市值</label><b>${totalVal != null ? fmtMoney(totalVal) : '--'}</b></div>
      <div><label>第一大户占比</label><b>${ratio != null ? normPct(ratio).toFixed(2) + '%' : '--'}</b></div>
      <div><label>空头账户 / 持仓</label><b>${users != null ? fmtQty(users) : '--'} / ${posCount != null ? fmtQty(posCount) : '--'}</b></div>
    </div>${top.length ? `<div class="t118-short-top">${top.map(x => {
      const q = pick(x, ['short_qty', 'qty', 'total_qty', 'amount'], null);
      const r = pick(x, ['short_ratio', 'ratio'], null)
        ?? (x.notional_cents != null && num(totalVal) > 0 ? num(x.notional_cents) / num(totalVal) : null);
      return `<div><span>${esc(pick(x, ['name', 'code'], '--'))} <small>${esc(pick(x, ['code'], ''))}</small></span>
        <b>${q != null ? fmtQty(q) : '--'}${r != null ? ' · ' + normPct(r).toFixed(1) + '%' : ''}</b></div>`;
    }).join('')}</div>` : ''}`;
  }
  function creditPositionsHtml(info, onlyCode) {
    const list = info.positions.filter(p => !onlyCode || String(p.code) === String(onlyCode));
    if (!list.length) return onlyCode ? '' : `<div class="t118-note">暂无融券空单</div>`;
    return `<div class="t118-credit-positions">${list.map(p => {
      const id = pick(p, ['id', 'position_id'], '');
      const pnl = pick(p, ['pnl_cents', 'upl_cents', 'unrealized_pnl_cents'], null);
      return `<div class="t118-credit-pos">
        <div class="grow"><b>${esc(p.name || p.code || '--')}</b> <span class="t118-side-tag short">融券做空</span>
          <small>${esc(p.code || '')} · 数量 ${fmtQty(p.qty)} · 借入价 ${fmtPrice(pick(p, ['entry', 'entry_price', 'borrow_price', 'open_price'], 0))}
          · 现价 ${fmtPrice(pick(p, ['price', 'mark_price', 'current_price', 'last_price'], 0))}${pnl != null ? ` · 浮盈 <span class="${cls(pnl)}">${fmtSignedMoney(pnl)}</span>` : ''}</small></div>
        ${id !== '' ? `<button class="t118-btn green" data-cover-pos="${esc(id)}">回补</button>` : ''}
      </div>`;
    }).join('')}</div>`;
  }
  function creditUnavailableHtml(title) {
    return `<div class="t118-order t118-credit"><h3>${title}</h3>
      <div class="t118-note" style="margin-top:0">${S.credit === undefined ? '信用账户加载中…' : '信用账户暂不可用，接口就绪后自动恢复（已静默降级，不影响其它功能）'} · 纯虚拟模拟</div>
      ${S.credit === null ? '<button class="t118-btn gray" data-act="creditRetry" style="width:100%;margin-top:12px">重新加载信用账户</button>' : ''}
    </div>`;
  }
  function creditPanelHtml() {
    const info = creditInfo();
    if (!info) return creditUnavailableHtml('信用账户 · 融券做空（模拟）');
    const code = S.detail && S.detail.code;
    const src = info.sources.find(x => String(x.code) === String(code));
    const availQty = src ? pick(src, ['available_qty', 'borrowable_qty', 'remaining_qty', 'qty', 'available'], null) : null;
    const fee = src ? pick(src, ['fee_rate', 'rate', 'interest_rate', 'borrow_rate'], null) : null;
    const feeText = fee != null ? normPct(fee).toFixed(3) + '%'
      : info.cfg.interest_bp_day != null ? '日息 ' + (num(info.cfg.interest_bp_day) / 100).toFixed(3) + '%' : null;
    if (!info.opened) {
      return `<div class="t118-order t118-credit"><h3>信用账户 · 融券做空（模拟）</h3>
        <div class="t118-note" style="margin-top:0">开通后可借入模拟券源做空，担保比例过低将预警/强平回补。全部为游戏积分，纯虚拟。</div>
        ${availQty != null ? `<div class="t118-est"><span>本标的可借券源 <b>${fmtQty(availQty)}</b></span>${feeText ? `<span>融券费率 <b>${feeText}</b></span>` : ''}</div>` : ''}
        <button class="t118-submit short" data-act="creditOpen">开通信用账户（模拟）</button>
        <div class="t118-section-title" style="margin:16px 0 8px;font-size:14px">空头统计</div>${shortStatsHtml(info)}
      </div>`;
    }
    return `<div class="t118-order t118-credit"><h3>信用账户 · 融券做空（模拟）</h3>
      ${guaranteeHtml(info)}
      <div class="t118-kv" style="margin-top:12px">
        <div><label>授信额度</label><span>${creditMoney(info.acc, ['credit_limit_cents', 'quota_cents', 'limit_cents'], ['credit_limit', 'quota', 'limit'])}</span></div>
        <div><label>已用额度</label><span>${creditMoney(info.acc, ['used_cents', 'used_quota_cents', 'debt_cents'], ['used', 'used_quota', 'debt'])}</span></div>
        <div><label>可用额度</label><span>${creditMoney(info.acc, ['available_cents', 'available_quota_cents', 'remaining_cents'], ['available', 'available_quota', 'remaining'])}</span></div>
        <div><label>本标的可借券源</label><span>${availQty != null ? fmtQty(availQty) : '--'}</span></div>
        <div><label>融券费率</label><span>${feeText || '--'}</span></div>
        <div><label>现价（模拟）</label><span>${S.detail ? fmtPrice(S.detail.price) : '--'}</span></div>
      </div>
      <div class="t118-field"><label>融券数量</label>
        <div class="t118-input"><input data-f="creditQty" type="number" inputmode="decimal" step="any" min="0" placeholder="输入借入数量" value="${esc(S.creditQty)}"><span class="unit">借券卖出</span></div></div>
      <button class="t118-submit short" data-act="creditShort">融券做空（模拟）</button>
      ${creditPositionsHtml(info, code)}
      <div class="t118-section-title" style="margin:16px 0 8px;font-size:14px">空头统计</div>${shortStatsHtml(info)}
      <div class="t118-note">${DISCLAIMER}</div>
    </div>`;
  }
  function creditAssetsHtml() {
    const info = creditInfo();
    if (!info) return creditUnavailableHtml('信用账户（模拟）');
    if (!info.opened) {
      return `<div class="t118-order t118-credit"><h3>信用账户（模拟）</h3>
        <div class="t118-note" style="margin-top:0">尚未开通。开通后可在标的详情页融券做空，担保比例实时预警。纯虚拟游戏积分。</div>
        <button class="t118-submit short" data-act="creditOpen">开通信用账户（模拟）</button>
        <div class="t118-section-title" style="margin:16px 0 8px;font-size:14px">空头统计</div>${shortStatsHtml(info)}
      </div>`;
    }
    const srcRows = info.sources.slice(0, 10);
    return `<div class="t118-order t118-credit"><h3>信用账户（模拟）</h3>
      ${guaranteeHtml(info)}
      <div class="t118-kv" style="margin-top:12px">
        <div><label>授信额度</label><span>${creditMoney(info.acc, ['credit_limit_cents', 'quota_cents', 'limit_cents'], ['credit_limit', 'quota', 'limit'])}</span></div>
        <div><label>已用额度</label><span>${creditMoney(info.acc, ['used_cents', 'used_quota_cents', 'debt_cents'], ['used', 'used_quota', 'debt'])}</span></div>
        <div><label>可用额度</label><span>${creditMoney(info.acc, ['available_cents', 'available_quota_cents', 'remaining_cents'], ['available', 'available_quota', 'remaining'])}</span></div>
        <div><label>信用资产</label><span>${creditMoney(info.acc, ['equity_cents', 'assets_cents', 'net_assets_cents'], ['equity', 'assets', 'net_assets'])}</span></div>
        <div><label>融券负债</label><span>${creditMoney(info.acc, ['short_debt_cents', 'liability_cents', 'debt_value_cents'], ['short_debt', 'liability'])}</span></div>
        <div><label>空单笔数</label><span>${info.positions.length}</span></div>
      </div>
      <div class="t118-section-title" style="margin:16px 0 4px;font-size:14px">我的融券空单</div>
      ${creditPositionsHtml(info)}
      ${srcRows.length ? `<div class="t118-section-title" style="margin:16px 0 4px;font-size:14px">可借券源</div>
      <div class="t118-short-top">${srcRows.map(x => {
        const q = pick(x, ['available_qty', 'borrowable_qty', 'remaining_qty', 'qty', 'available'], null);
        const f = pick(x, ['fee_rate', 'rate', 'interest_rate', 'borrow_rate'], null);
        return `<div><span>${esc(pick(x, ['name', 'code'], '--'))} <small>${esc(pick(x, ['code'], ''))}</small></span>
          <b>${q != null ? fmtQty(q) : '--'}${f != null ? ' · 费率 ' + normPct(f).toFixed(3) + '%' : ''}</b></div>`;
      }).join('')}</div>` : ''}
      <div class="t118-section-title" style="margin:16px 0 8px;font-size:14px">空头统计</div>${shortStatsHtml(info)}
      <div class="t118-note">${DISCLAIMER}</div>
    </div>`;
  }
  function paintCredit() {
    if (!S.root) return;
    S.root.querySelectorAll('[data-role="creditPanel"]').forEach(el => { el.innerHTML = creditPanelHtml(); });
    S.root.querySelectorAll('[data-role="creditAssets"]').forEach(el => { el.innerHTML = creditAssetsHtml(); });
  }
  async function loadCredit() {
    try { S.credit = await api('/api/trade118/credit'); }
    catch { S.credit = null; }
    paintCredit();
  }
  async function creditOpen() {
    if (S.busy) return;
    const ok = await confirmSheet('开通信用账户（模拟）', [
      ['账户类型', '模拟信用账户（纯虚拟）'],
      ['用途', '借入模拟券源融券做空'],
      ['风险', '担保比例过低预警 / 强平回补'],
    ], '确认开通', 'green');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/credit/open', { method: 'POST', body: {} });
      toast(d.msg || d.message || '信用账户已开通（模拟）');
      await loadCredit();
    } catch (e) { toast(friendlyErr(e, '信用账户开通')); }
    S.busy = false;
  }
  async function creditShort() {
    if (S.busy || !S.detail) return;
    const qty = num(S.creditQty);
    if (!(qty > 0)) return toast('请输入融券数量');
    const price = num(S.detail.price);
    const ok = await confirmSheet('确认融券做空（模拟）', [
      ['标的', `${S.detail.name || S.detail.code}（${S.detail.code}）`],
      ['借入数量', String(qty)],
      ['现价（模拟）', fmtPrice(price)],
      ['预估市值', fmtMoney(price * qty * 100)],
    ], '确认融券做空', 'green');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/credit/short', { method: 'POST', body: { code: S.detail.code, qty } });
      toast(d.msg || d.message || '融券做空成功（模拟）');
      S.creditQty = '';
      await Promise.all([loadCredit(), loadAccount(true)]);
    } catch (e) { toast(friendlyErr(e, '融券做空')); }
    S.busy = false;
  }
  async function creditCover(id) {
    if (S.busy || id === '') return;
    const ok = await confirmSheet('确认回补空单（模拟）', [
      ['方式', '买入还券回补（模拟）'],
      ['空单编号', String(id)],
    ], '确认回补', 'green');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/credit/cover', {
        method: 'POST',
        body: { position_id: isNaN(+id) ? id : +id },
      });
      toast(d.msg || d.message || '回补成功（模拟）');
      await Promise.all([loadCredit(), loadAccount(true)]);
    } catch (e) { toast(friendlyErr(e, '回补')); }
    S.busy = false;
  }

  /* ---------- 行情列表 ---------- */
  function viewMarket() {
    body().innerHTML = `
      <div data-role="stabilizerBar" style="display:none"></div>
      <div class="t118-cats">${MARKETS.map(([k, t]) => `<button class="t118-cat${k === S.market ? ' on' : ''}" data-market="${k}">${t}</button>`).join('')}</div>
      <div class="t118-search"><span style="color:#5d6579">⌕</span><input data-role="search" type="search" placeholder="搜索代码 / 名称" value="${esc(S.q)}" autocomplete="off"></div>
      <div class="t118-listhead"><span>名称 / 代码</span><span>最新价</span><span>涨跌幅</span></div>
      <div data-role="list">${loadingHtml}</div>`;
    paintStabilizer();
    loadStabilizer();
    loadMarkets();
    every(5000, () => loadMarkets(true));
    every(30000, () => loadStabilizer());
  }
  let marketsSeq = 0;
  async function loadMarkets(silent) {
    const listEl = S.root && S.root.querySelector('[data-role="list"]');
    if (!listEl) return;
    const seq = ++marketsSeq;
    try {
      const qs = new URLSearchParams();
      if (S.market !== 'all') qs.set('market', S.market);
      if (S.q) qs.set('q', S.q);
      const d = await api('/api/trade118/markets' + (qs.toString() ? '?' + qs : ''));
      if (seq !== marketsSeq) return; /* 慢回包不覆盖更新的搜索/分类结果 */
      const items = asList(d);
      if (!S.root || S.detail || S.view !== 'market') { S.items = items; return; }
      const el = S.root.querySelector('[data-role="list"]'); if (!el) { S.items = items; return; }
      /* (优化9) 静默刷新 diff：行集与顺序未变时只 patch 价格/涨跌/量文本与
         涨跌色，不再每 5 秒 innerHTML 重建约 400 行（滚动位置/点击态/布局全保）。
         行集变化（搜索/分类/新标的）才全量重建。 */
      if (silent && items.length) {
        const rows = el.querySelectorAll('.t118-row');
        if (rows.length === items.length && items.every((it, i) => rows[i].dataset.code === String(it.code))) {
          const oldByCode = new Map(S.items.map(i => [String(i.code), i]));
          S.items = items;
          items.forEach((it, i) => {
            const row = rows[i], chg = num(it.change_pct);
            const old = oldByCode.get(String(it.code));
            const pv = row.querySelector('[data-role="rowPriceVal"]');
            const pw = row.querySelector('[data-role="rowPrice"]');
            const vv = row.querySelector('[data-role="rowVol"]');
            const cv = row.querySelector('[data-role="rowChg"]');
            const priceTxt = fmtPrice(it.price);
            if (pv && pv.textContent !== priceTxt) pv.textContent = priceTxt;
            if (pw) { const c = 't118-price ' + cls(chg); if (pw.className !== c) pw.className = c; }
            if (vv) { const v = '量 ' + fmtQty(it.volume); if (vv.textContent !== v) vv.textContent = v; }
            if (cv) {
              const c = 'pct1246 ' + (chg > 0 ? 'up' : chg < 0 ? 'down' : '') + (it.limit_bp && Math.abs(chg) >= it.limit_bp/100 - 0.01 ? (chg>0?' limit-up':' limit-down') : '');
              const txt = sign(chg) + chg.toFixed(2) + '%';
              if (cv.className !== c) cv.className = c;
              if (cv.textContent !== txt) cv.textContent = txt;
            }
            if (old && num(old.price) && num(it.price) !== num(old.price)) flashTick(row, num(it.price) > num(old.price));
          });
          subscribeStream(S.items.map(i => i.code));
          return;
        }
      }
      S.items = items;
      el.innerHTML = S.items.length ? S.items.map(it => {
        const chg = num(it.change_pct);
        const spark = Array.isArray(it.spark) && it.spark.length > 1 ? (()=>{const mn=Math.min(...it.spark),mx=Math.max(...it.spark),rg=(mx-mn)||1;
          const pts=it.spark.map((v,i)=>`${(i/(it.spark.length-1)*48).toFixed(1)},${(14-(v-mn)/rg*12).toFixed(1)}`).join(' ');
          return `<svg class="spark1246" width="48" height="16" viewBox="0 0 48 16"><polyline points="${pts}" fill="none" stroke="${chg>=0?'#E0245E':'#0E9F6E'}" stroke-width="1.5"/></svg>`;})() : '';
        const limitCls = it.limit_bp && Math.abs(chg) >= it.limit_bp/100 - 0.01 ? (chg>0?' limit-up':' limit-down') : '';
        return `<button class="t118-row" data-code="${esc(it.code)}">
          <span class="t118-inst">${badgeHtml(it)}<span style="min-width:0">
            <span class="t118-inst-name">${esc(it.name || it.code)}</span>
            <span class="t118-inst-sub" style="display:block">${esc(MARKET_CN[it.market] || it.market || '')} · 量 ${fmtQty(it.volume)}${it.badge ? `<span class="t118-tag">${esc(it.badge)}</span>` : ''}</span>
          </span></span>
          ${spark}
          <span class="t118-price ${cls(chg)}" data-role="rowPrice"><span data-role="rowPriceVal">${fmtPrice(it.price)}</span></span>
          <span class="t118-chg"><span data-role="rowChg" class="pct1246 ${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}${limitCls}">${sign(chg)}${chg.toFixed(2)}%</span></span>
          <span class="buy-btn1246" data-act="quickBuy">买</span>
        </button>`;
      }).join('') : emptyHtml(S.q ? '没有匹配的标的，换个关键词试试' : '暂无行情数据');
      subscribeStream(S.items.map(i => i.code));
    } catch (e) {
      if (!silent && listEl.isConnected) listEl.innerHTML = emptyHtml(e.message || '行情加载失败', true);
    }
  }

  /* ---------- 详情 ---------- */
  async function openDetail(code) {
    stopTimers();
    S.detail = S.items.find(i => String(i.code) === String(code)) || { code };
    S.quote = null; S.chartMode = 'k'; S.period = '1m'; S.indicator = 'ma';
    S.funding = null; S.fundingTriedFor = '';
    S.order = newOrder(); S.combo = newCombo();
    setTitle(S.detail.name || code);
    body().innerHTML = loadingHtml;
    body().scrollTop = 0;
    loadStabilizer();
    loadCredit();
    await loadQuote();
    subscribeStream([code]);
    every(5000, () => loadQuote(true)); /* v1.21.6 */
    every(30000, () => loadStabilizer());
  }
  /* K线归一：对象 {t|time,o|open,h|high,l|low,c|close,v|volume} 或数组 [t,o,h,l,c,v] */
  function normKlines(raw) {
    return (Array.isArray(raw) ? raw : []).map(k => Array.isArray(k)
      ? { t: k[0], o: num(k[1]), h: num(k[2]), l: num(k[3]), c: num(k[4]), v: num(k[5]) }
      : {
          t: pick(k, ['t', 'time', 'ts', 'timestamp', 'date'], ''),
          o: num(pick(k, ['o', 'open'], 0)), h: num(pick(k, ['h', 'high'], 0)),
          l: num(pick(k, ['l', 'low'], 0)), c: num(pick(k, ['c', 'close', 'price'], 0)),
          v: num(pick(k, ['v', 'volume', 'vol', 'qty'], 0)),
        }).filter(k => k.c > 0);
  }
  function normBook(raw) {
    return (Array.isArray(raw) ? raw : []).map(x => Array.isArray(x)
      ? { price: num(x[0]), qty: num(x[1]) }
      : { price: num(pick(x, ['price', 'p'], 0)), qty: num(pick(x, ['qty', 'amount', 'volume', 'q'], 0)) })
      .filter(x => x.price > 0);
  }
  function normFunding(q) {
    const f = (q && (q.funding || q.funding_rate_info)) || null;
    const inst = (q && q.inst) || {};
    const rate = pick(f || {}, ['rate', 'funding_rate', 'fundingRate'], pick(q || {}, ['funding_rate', 'fundingRate'], pick(inst, ['funding_rate', 'fundingRate'], null)));
    if (rate == null && !f) return null;
    return {
      rate: rate == null ? null : num(rate),
      nextAt: pick(f || {}, ['next_settle_at', 'next_funding_time', 'settle_at', 'next_at'], pick(q || {}, ['next_funding_time'], null)),
      mark: pick(f || {}, ['mark_price', 'markPrice'], pick(q || {}, ['mark_price'], null)),
      index: pick(f || {}, ['index_price', 'indexPrice'], pick(q || {}, ['index_price'], null)),
      intervalH: pick(f || {}, ['interval_hours', 'interval_h'], null),
    };
  }
  async function loadQuote(silent) {
    if (!S.detail) return;
    const code = S.detail.code;
    try {
      const qs = new URLSearchParams({ period: S.period, indicator: S.indicator });
      const d = await api('/api/trade118/quote/' + encodeURIComponent(code) + '?' + qs);
      if (!S.root || !S.detail || String(S.detail.code) !== String(code)) return;
      const q = (d && d.data && typeof d.data === 'object' && !Array.isArray(d.data)) ? d.data : (d || {});
      q.klines = normKlines(q.klines || q.kline || q.candles || q.bars);
      const book = q.orderbook || q.depth || {};
      q.asks = normBook(q.asks || book.asks || book.sell).sort((a, b) => a.price - b.price);
      q.bids = normBook(q.bids || book.bids || book.buy).sort((a, b) => b.price - a.price);
      q.trades = Array.isArray(q.trades) ? q.trades : (q.recent_trades || []);
      S.quote = q;
      if (q.inst) S.detail = { ...S.detail, ...q.inst };
      const f = normFunding(q);
      if (f) S.funding = f;
      /* v1.21.6 消闪：静默刷新只原地更新价/涨跌/盘口中价+重绘K线画布，
         不再整页 innerHTML 重绘（旧版每3秒整页闪一次、输入框也被重置） */
      if (silent && S.root.querySelector('[data-role="dPrice"]')) {
        const it2 = S.detail, chg2 = num(it2.change_pct), px2 = num(it2.price);
        const pc2 = chg2 !== -100 && px2 ? px2 / (1 + chg2 / 100) : px2;
        const dp = S.root.querySelector('[data-role="dPrice"]');
        const dc = S.root.querySelector('[data-role="dChg"]');
        const bm = S.root.querySelector('[data-role="bookMidPrice"]');
        if (dp && dp.textContent !== fmtPrice(px2)) dp.textContent = fmtPrice(px2);
        if (dp) dp.className = 't118-d-price ' + cls(chg2);
        if (dc) { dc.textContent = sign(px2-pc2)+fmtPrice(px2-pc2)+'\u2002'+sign(chg2)+chg2.toFixed(2)+'%'; dc.className = 't118-d-chg ' + cls(chg2); }
        if (bm) { bm.textContent = fmtPrice(px2); bm.className = cls(chg2); }
        drawKline(); paintEstimate();
      } else renderDetail(silent);
      subscribeStream([code]);
      if (!f && S.fundingTriedFor !== String(code)) { S.fundingTriedFor = String(code); loadFunding(code); }
    } catch (e) {
      if (!silent && S.root && S.detail) body().innerHTML = emptyHtml(e.message || '行情加载失败', true);
    }
  }
  async function loadFunding(code) {
    try {
      const d = await api('/api/trade118/funding/' + encodeURIComponent(code));
      const f = normFunding(d && d.rate !== undefined || d && d.funding_rate !== undefined ? { funding: d } : d);
      if (f && S.detail && String(S.detail.code) === String(code)) { S.funding = f; renderDetail(true); }
    } catch { /* 资金费率接口未就绪：展示区显示 --，不报错打扰 */ }
  }
  function fundingHtml() {
    const f = S.funding;
    if (!f || f.rate == null) {
      return `<div class="t118-funding"><span>资金费率 <b>--</b></span><span>下次结算 <b>--</b></span><span class="dim">永续合约模拟 · 接口返回后自动展示</span></div>`;
    }
    /* rate 兼容小数(0.0001)与百分数(0.01)两种口径：绝对值>=0.5 视为已是百分数 */
    const pct = Math.abs(f.rate) >= 0.5 ? f.rate : f.rate * 100;
    const next = f.nextAt ? fmtTime(f.nextAt) : '--';
    return `<div class="t118-funding">
      <span>资金费率 <b class="${cls(pct)}">${sign(pct)}${pct.toFixed(4)}%</b></span>
      <span>下次结算 <b>${esc(next)}</b>${f.intervalH ? `<small>（每${esc(f.intervalH)}小时）</small>` : ''}</span>
      ${f.mark != null ? `<span>标记价 <b>${fmtPrice(f.mark)}</b></span>` : ''}
      ${f.index != null ? `<span>指数价 <b>${fmtPrice(f.index)}</b></span>` : ''}
      <span class="dim">${pct > 0 ? '多头付费给空头' : pct < 0 ? '空头付费给多头' : '多空平衡'} · 模拟结算</span>
    </div>`;
  }
  /* 期权组合腿部预览：行权价以现价为基准、按偏移%推算，实际成交以服务端为准 */
  function comboLegs(price) {
    const c = S.combo, qty = num(c.qty) || 0;
    const off = Math.max(0, num(c.offsetPct)) / 100;
    const k0 = price, kUp = price * (1 + off), kDn = price * (1 - off);
    const leg = (side, optionType, strike) => ({ side, option_type: optionType, strike: +strike.toFixed(6), qty });
    if (c.strategy === 'straddle') {
      const s = c.direction === 'short' ? 'short' : 'long';
      return { strike: k0, strike2: k0, legs: [leg(s, 'call', k0), leg(s, 'put', k0)],
        desc: (s === 'long' ? '买入' : '卖出') + '同一行权价的认购与认沽，押注大幅波动（方向不限）。' };
    }
    if (c.strategy === 'spread') {
      const bull = c.direction !== 'short';
      const legs = c.optionType === 'put'
        ? [leg(bull ? 'short' : 'long', 'put', k0), leg(bull ? 'long' : 'short', 'put', kDn)] // 牛市put卖高买低/熊市put买高卖低
        : [leg(bull ? 'long' : 'short', 'call', k0), leg(bull ? 'short' : 'long', 'call', kUp)];
      return { strike: legs[0].strike, strike2: legs[1].strike, legs,
        desc: (bull ? '牛市' : '熊市') + (c.optionType === 'put' ? '认沽' : '认购') + '价差：收益与亏损均封顶，权利金净支出较低。' };
    }
    return { strike: kUp, strike2: kUp,
      legs: [leg('long', 'underlying', price), leg('short', 'call', kUp)],
      desc: '备兑开仓：持有标的同时卖出虚值认购，以权利金增厚收益，上行收益封顶。' };
  }
  function comboPanelHtml(price) {
    const c = S.combo, { legs, desc } = comboLegs(price);
    const legCn = l => `${l.side === 'long' ? '买入' : '卖出'}${l.option_type === 'call' ? '认购' : l.option_type === 'put' ? '认沽' : '标的'}`
      + (l.option_type === 'underlying' ? ` @现价 ${fmtPrice(price)}` : ` 行权价 ${fmtPrice(l.strike)}`);
    return `<div class="t118-order">
        <h3>期权组合下单（模拟）</h3>
        <div class="t118-seg small">
          ${[['straddle', '跨式'], ['spread', '价差'], ['covered', '备兑']].map(([v, t]) => `<button data-combo-strategy="${v}" class="${c.strategy === v ? 'on' : ''}">${t}</button>`).join('')}
        </div>
        <div class="t118-note" style="margin-top:8px">${esc(desc)}</div>
        ${c.strategy !== 'covered' ? `<div class="t118-adv-fields">
          <div class="t118-field"><label>方向</label><div class="t118-seg small">
            <button data-combo-dir="long" class="${c.direction === 'long' ? 'on' : ''}">${c.strategy === 'spread' ? '牛市' : '买入'}</button>
            <button data-combo-dir="short" class="${c.direction === 'short' ? 'on' : ''}">${c.strategy === 'spread' ? '熊市' : '卖出'}</button>
          </div></div>
          ${c.strategy === 'spread' ? `<div class="t118-field"><label>期权类型</label><div class="t118-seg small">
            <button data-combo-type="call" class="${c.optionType === 'call' ? 'on' : ''}">认购</button>
            <button data-combo-type="put" class="${c.optionType === 'put' ? 'on' : ''}">认沽</button>
          </div></div>` : '<div></div>'}
        </div>` : ''}
        <div class="t118-adv-fields">
          <div class="t118-field"><label>每腿数量</label><div class="t118-input"><input data-cf="qty" type="number" inputmode="decimal" step="any" min="0" placeholder="输入数量" value="${esc(c.qty)}"></div></div>
          <div class="t118-field"><label>${c.strategy === 'covered' ? '认购行权价偏移 %' : '行权价间距 %'}</label><div class="t118-input"><input data-cf="offsetPct" type="number" inputmode="decimal" step="any" min="0" value="${esc(c.offsetPct)}"><span class="unit">%</span></div></div>
        </div>
        <div class="t118-field"><label>到期期限</label>
          <div class="t118-seg small">
            ${[['7', '7天'], ['14', '14天'], ['30', '30天'], ['90', '90天']].map(([v, t]) => `<button data-combo-expiry="${v}" class="${c.expiryDays === v ? 'on' : ''}">${t}</button>`).join('')}
          </div></div>
        <div class="t118-legs">${legs.map((l, i) => `<div><span>腿${i + 1}</span><b class="${l.side === 'long' ? 't118-up' : 't118-down'}">${esc(legCn(l))}</b><span>× ${num(c.qty) ? fmtQty(c.qty) : '--'}</span></div>`).join('')}</div>
        <button class="t118-submit" data-act="submitCombo">组合下单（模拟）</button>
        <div class="t118-note">组合保证金与权利金由服务端统一计算；卖出期权存在模拟保证金占用与强平风险。${DISCLAIMER}</div>
      </div>`;
  }
  function renderDetail(keepScroll) {
    const it = S.detail, q = S.quote || {};
    const scroll = keepScroll ? body().scrollTop : 0;
    const chg = num(it.change_pct), price = num(it.price);
    const prevClose = chg !== -100 && price ? price / (1 + chg / 100) : price;
    const chgAmt = price - prevClose;
    const levMax = Math.max(1, Math.floor(num(it.lev_max) || 1));
    if (S.order.lev > levMax) S.order.lev = levMax;
    const asks = (q.asks || []).slice(0, 10), bids = (q.bids || []).slice(0, 10);
    const maxQ = Math.max(1, ...asks.concat(bids).map(x => num(x.qty)));
    const cum = arr => { let s = 0; return arr.map(x => (s += num(x.qty))); };
    const askCum = cum(asks), bidCum = cum(bids);
    const bookRow = (x, label, up, cumQty) => x
      ? `<div class="t118-book-row"><span style="color:#5d6579">${label}</span>
      <span class="${up ? 't118-up' : 't118-down'}">${fmtPrice(x.price)}</span><span class="q">${fmtQty(x.qty)}</span><span class="cum">${fmtQty(cumQty)}</span>
      <i class="bar" style="width:${(num(x.qty) / maxQ * 100).toFixed(1)}%;background:${up ? '#f23645' : '#12a150'}"></i></div>`
      : `<div class="t118-book-row dim"><span style="color:#5d6579">${label}</span><span>--</span><span class="q">--</span><span class="cum">--</span></div>`;
    const bookHead = '<div class="t118-book-row head"><span>档位</span><span>价格</span><span class="q">数量</span><span class="cum">累计</span></div>';
    const trades = (q.trades || []).slice(0, 20);
    const o = S.order;
    body().innerHTML = `
      <div data-role="stabilizerBar" style="display:none"></div>
      <div class="t118-detail-head">
        <div style="display:flex;align-items:center;gap:10px">${badgeHtml(it, 40)}
          <div style="min-width:0"><div style="font-size:17px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.name || it.code)}${it.badge ? ` <span class="t118-tag" style="color:#f5b544;border:1px solid rgba(245,181,68,.4);border-radius:3px;padding:0 4px;font-size:10px;vertical-align:2px">${esc(it.badge)}</span>` : ''}</div>
          <div style="font-size:12px;color:#8b93a7">${esc(it.code)} · ${esc(MARKET_CN[it.market] || it.market || '')} · 模拟行情</div></div>
        </div>
        <div class="t118-d-price ${cls(chg)}" data-role="dPrice">${fmtPrice(price)}</div>
        <div class="t118-d-chg ${cls(chg)}" data-role="dChg">${sign(chgAmt)}${fmtPrice(chgAmt)}&ensp;${sign(chg)}${chg.toFixed(2)}%</div>
      </div>
      <div class="t118-stats">
        <div class="t118-stat"><label>成交量</label><b>${fmtQty(it.volume)}</b></div>
        <div class="t118-stat"><label>流通量</label><b>${it.supply != null ? fmtQty(it.supply) : '--'}</b></div>
        <div class="t118-stat"><label>最大杠杆</label><b>${levMax}x</b></div>
        <div class="t118-stat"><label>昨收（推算）</label><b>${fmtPrice(prevClose)}</b></div>
      </div>
      ${fundingHtml()}
      <div class="t118-chart-wrap">
        <div class="t118-chart-tools">
          <button data-chart="line" class="${S.chartMode === 'line' ? 'on' : ''}">分时</button>
          <button data-chart="k" class="${S.chartMode === 'k' ? 'on' : ''}">K线</button>
          <span class="t118-ma">${S.indicator === 'boll'
            ? '<i style="color:#c792ea">— BOLL上</i><i style="color:#f5b544">— 中轨</i><i style="color:#c792ea">— 下</i>'
            : '<i style="color:#f5b544">— MA5</i><i style="color:#4da3ff">— MA10</i>'}</span>
        </div>
        <div class="t118-periods" role="tablist" aria-label="K线周期">
          ${PERIODS.map(([v, t]) => `<button data-period="${v}" class="${S.period === v ? 'on' : ''}">${t}</button>`).join('')}
        </div>
        <canvas class="t118-canvas" data-role="kline"></canvas>
        <div class="t118-cross" data-role="cross"></div>
        <div class="t118-indicators" role="tablist" aria-label="技术指标">
          ${INDICATORS.map(([v, t]) => `<button data-indicator="${v}" class="${S.indicator === v ? 'on' : ''}">${t}</button>`).join('')}
        </div>
        ${['macd', 'kdj', 'rsi', 'obv'].includes(S.indicator)
          ? '<div class="t118-subchart"><div class="t118-sub-legend" data-role="subLegend"></div><canvas class="t118-canvas sub" data-role="subchart"></canvas></div>' : ''}
      </div>
      <div class="t118-order">
        <h3>模拟下单</h3>
        <div class="t118-seg">
          <button data-side="long" class="${o.side === 'long' ? 'on-long' : ''}">做多 / 买入</button>
          <button data-side="short" class="${o.side === 'short' ? 'on-short' : ''}">做空 / 卖出</button>
        </div>
        <div class="t118-field"><label>保证金模式</label>
          <div class="t118-seg small">
            <button data-margin-mode="isolated" class="${o.marginMode === 'isolated' ? 'on' : ''}">逐仓</button>
            <button data-margin-mode="cross" class="${o.marginMode === 'cross' ? 'on' : ''}">全仓</button>
          </div>
          <div class="t118-note" style="margin-top:6px">${o.marginMode === 'cross'
            ? '全仓：模拟账户全部可用资金共同承担该仓位风险，强平影响全部保证金。'
            : '逐仓：仅该仓位保证金承担风险，亏损上限为该仓保证金。'}</div></div>
        <div class="t118-field"><label>委托类型</label>
          <div class="t118-seg small">
            ${[['market', '市价'], ['limit', '限价'], ['stop', '止损触发']].map(([v, t]) => `<button data-otype="${v}" class="${o.type === v ? 'on' : ''}">${t}</button>`).join('')}
          </div></div>
        <div class="t118-field"><label>${o.type === 'stop' ? '触发价' : '委托价'}${o.type === 'market' ? '（市价成交）' : ''}</label>
          <div class="t118-input"><input data-f="price" type="number" inputmode="decimal" step="any" min="0"
            placeholder="${o.type === 'market' ? fmtPrice(price) : '输入价格'}" value="${esc(o.price)}" ${o.type === 'market' ? 'disabled' : ''}><span class="unit">模拟价</span></div></div>
        <div class="t118-field"><label>数量</label>
          <div class="t118-input"><button class="t118-step" data-step="-1">−</button>
            <input data-f="qty" type="number" inputmode="decimal" step="any" min="0" placeholder="输入数量" value="${esc(o.qty)}" style="text-align:center">
            <button class="t118-step" data-step="1">＋</button></div>
          <div class="t118-quick">${[10, 50, 100, 500].map(n => `<button data-qty="${n}">${n}</button>`).join('')}<button data-qty="max">全仓估算</button></div></div>
        <div class="t118-field"><label>杠杆（最高 ${levMax}x）</label>
          <div class="t118-lev"><input data-f="lev" type="range" min="1" max="${levMax}" step="1" value="${o.lev}"><b data-role="levVal">${o.lev}x</b></div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="t118-field"><label>止盈价（可选）</label><div class="t118-input"><input data-f="tp" type="number" inputmode="decimal" step="any" min="0" placeholder="不设" value="${esc(o.tp)}"></div></div>
          <div class="t118-field"><label>止损价（可选）</label><div class="t118-input"><input data-f="sl" type="number" inputmode="decimal" step="any" min="0" placeholder="不设" value="${esc(o.sl)}"></div></div>
        </div>
        <div class="t118-adv">
          <div class="t118-adv-row">
            <div class="grow"><b>追踪止盈</b><small>盈利达激活价后按回撤比例自动止盈</small></div>
            <input type="checkbox" class="t118-switch" data-adv="trailingOn" aria-label="追踪止盈" ${o.trailingOn ? 'checked' : ''}>
          </div>
          ${o.trailingOn ? `<div class="t118-adv-fields">
            <div class="t118-field"><label>激活价（可选，默认现价）</label><div class="t118-input"><input data-f="trailingAct" type="number" inputmode="decimal" step="any" min="0" placeholder="${fmtPrice(price)}" value="${esc(o.trailingAct)}"></div></div>
            <div class="t118-field"><label>回撤比例 %（必填）</label><div class="t118-input"><input data-f="trailingPct" type="number" inputmode="decimal" step="any" min="0" max="100" placeholder="如 2" value="${esc(o.trailingPct)}"><span class="unit">%</span></div></div>
          </div>` : ''}
          <div class="t118-adv-row">
            <div class="grow"><b>冰山委托</b><small>盘口仅显示一部分数量，分片逐步成交</small></div>
            <input type="checkbox" class="t118-switch" data-adv="icebergOn" aria-label="冰山委托" ${o.icebergOn ? 'checked' : ''}>
          </div>
          ${o.icebergOn ? `<div class="t118-adv-fields">
            <div class="t118-field"><label>单片显示数量（必填）</label><div class="t118-input"><input data-f="icebergQty" type="number" inputmode="decimal" step="any" min="0" placeholder="每片数量" value="${esc(o.icebergQty)}"></div></div>
            <div class="t118-field"><label>切片数（可选）</label><div class="t118-input"><input data-f="icebergSlices" type="number" inputmode="numeric" step="1" min="1" placeholder="自动" value="${esc(o.icebergSlices)}"></div></div>
          </div>` : ''}
          <div class="t118-adv-row">
            <div class="grow"><b>集合竞价预埋单</b><small>预埋至集合竞价时段统一撮合</small></div>
            <input type="checkbox" class="t118-switch" data-adv="auctionOn" aria-label="集合竞价预埋单" ${o.auctionOn ? 'checked' : ''}>
          </div>
          ${o.auctionOn ? `<div class="t118-field"><label>竞价时段</label>
            <div class="t118-seg small">
              <button data-auction-session="open" class="${o.auctionSession === 'open' ? 'on' : ''}">开盘集合竞价</button>
              <button data-auction-session="close" class="${o.auctionSession === 'close' ? 'on' : ''}">收盘集合竞价</button>
            </div>
            <div class="t118-note" style="margin-top:6px">预埋单在竞价时段按最大成交量原则统一撮合，未成交部分按系统规则处理；建议配合限价委托填写委托价。</div></div>` : ''}
        </div>
        <div class="t118-est"><span>名义价值 <b data-role="estNotional">--</b></span><span>预估保证金 <b data-role="estMargin">--</b></span><span>可用 <b>${S.account ? fmtMoney(S.account.cash_cents) : '--'}</b></span></div>
        <button class="t118-submit ${o.side === 'short' ? 'short' : ''}" data-act="submitOrder">${o.side === 'long' ? '做多买入' : '做空卖出'}（模拟）</button>
        <div class="t118-note">模拟盘资金为游戏积分，无真实价值；杠杆会放大模拟盈亏，强平规则以系统结算为准。</div>
      </div>
      <div data-role="creditPanel">${creditPanelHtml()}</div>
      <div class="t118-cols">
        <div class="t118-panel"><h3>十档盘口</h3>
          ${bookHead}
          ${Array.from({ length: 10 }, (_, i) => { const idx = 9 - i; return bookRow(asks[idx], '卖' + (idx + 1), false, askCum[idx]); }).join('')}
          <div class="t118-book-mid"><span class="${cls(chg)}" data-role="bookMidPrice">${fmtPrice(price)}</span><small>价差 ${asks.length && bids.length ? fmtPrice(num(asks[0].price) - num(bids[0].price)) : '--'} · 买盘累计 ${fmtQty(bidCum[bidCum.length - 1] || 0)} / 卖盘累计 ${fmtQty(askCum[askCum.length - 1] || 0)}</small></div>
          ${Array.from({ length: 10 }, (_, i) => bookRow(bids[i], '买' + (i + 1), true, bidCum[i])).join('')}
        </div>
        <div class="t118-panel"><h3>逐笔成交</h3>
          ${trades.length ? trades.map(t => {
            const buy = /buy|long|b/i.test(String(t.side || '')) && !/sell|short/i.test(String(t.side || ''));
            return `<div class="t118-trade-row"><span>${esc(fmtTime(t.time).slice(-8))}</span>
              <span class="p ${buy ? 't118-up' : 't118-down'}">${fmtPrice(t.price)}</span><span class="q">${fmtQty(t.qty)}</span>
              <span class="s ${buy ? 't118-up' : 't118-down'}">${buy ? '买' : '卖'}</span></div>`;
          }).join('') : '<div style="color:#5d6579;font-size:12px;padding:4px 6px">暂无成交</div>'}
        </div>
      </div>
      ${comboPanelHtml(price)}
      <div class="t118-order">
        <h3>质押生息（模拟）</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="t118-field" style="margin-top:0"><label>质押数量</label><div class="t118-input"><input data-f="stakeQty" type="number" inputmode="decimal" step="any" min="0" placeholder="数量"></div></div>
          <div class="t118-field" style="margin-top:0"><label>锁定期（天）</label><div class="t118-input"><input data-f="stakeDays" type="number" inputmode="numeric" step="1" min="1" value="30"></div></div>
        </div>
        <button class="t118-btn gray" data-act="stake" style="width:100%;margin-top:14px">确认质押（模拟）</button>
        <div class="t118-note">质押收益为游戏积分模拟发放，非真实理财产品。</div>
      </div>
      <div style="text-align:center;color:#5d6579;font-size:11px;padding:18px 12px 4px">${DISCLAIMER}</div>`;
    body().scrollTop = scroll;
    paintStabilizer();
    drawKline();
    paintEstimate();
  }
  function paintEstimate() {
    if (!S.root || !S.detail) return;
    const px = S.order.type === 'market' ? num(S.detail.price) : (num(S.order.price) || num(S.detail.price));
    const notional = px * num(S.order.qty);
    const nEl = S.root.querySelector('[data-role="estNotional"]');
    const mEl = S.root.querySelector('[data-role="estMargin"]');
    if (nEl) nEl.textContent = notional ? fmtMoney(notional * 100) : '--';
    if (mEl) mEl.textContent = notional ? fmtMoney(notional * 100 / Math.max(1, S.order.lev)) : '--';
    const lv = S.root.querySelector('[data-role="levVal"]');
    if (lv) lv.textContent = S.order.lev + 'x';
  }
  /* ---------- 技术指标：优先服务端 indicator_data，缺失时按K线本地计算 ---------- */
  const emaSeries = (vals, n) => {
    const k = 2 / (n + 1), out = []; let prev = vals[0] || 0;
    vals.forEach((v, i) => { prev = i ? v * k + prev * (1 - k) : v; out.push(prev); });
    return out;
  };
  function computeIndicator(name, ks) {
    const closes = ks.map(k => num(k.c));
    if (name === 'macd') {
      const dif = emaSeries(closes, 12).map((v, i) => v - emaSeries(closes, 26)[i]);
      const dea = emaSeries(dif, 9);
      return { lines: [{ label: 'DIF', color: '#f5b544', data: dif }, { label: 'DEA', color: '#4da3ff', data: dea }],
        bars: { label: 'MACD', data: dif.map((v, i) => (v - dea[i]) * 2) }, zero: true };
    }
    if (name === 'kdj') {
      const K = [], D = [], J = []; let pk = 50, pd = 50;
      ks.forEach((k, i) => {
        const win = ks.slice(Math.max(0, i - 8), i + 1);
        const hh = Math.max(...win.map(x => num(x.h) || num(x.c)));
        const ll = Math.min(...win.map(x => num(x.l) || num(x.c)));
        const rsv = hh === ll ? 50 : (num(k.c) - ll) / (hh - ll) * 100;
        pk = pk * 2 / 3 + rsv / 3; pd = pd * 2 / 3 + pk / 3;
        K.push(pk); D.push(pd); J.push(3 * pk - 2 * pd);
      });
      return { lines: [{ label: 'K', color: '#f5b544', data: K }, { label: 'D', color: '#4da3ff', data: D }, { label: 'J', color: '#c792ea', data: J }],
        guides: [20, 80] };
    }
    if (name === 'rsi') {
      const n = 14, out = closes.map(() => null); let gain = 0, loss = 0;
      for (let i = 1; i < closes.length; i++) {
        const d = closes[i] - closes[i - 1];
        if (i <= n) { gain += Math.max(d, 0) / n; loss += Math.max(-d, 0) / n; }
        else { gain = (gain * (n - 1) + Math.max(d, 0)) / n; loss = (loss * (n - 1) + Math.max(-d, 0)) / n; }
        if (i >= n) out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
      return { lines: [{ label: 'RSI14', color: '#c792ea', data: out }], guides: [30, 70], range: [0, 100] };
    }
    if (name === 'obv') {
      let s = 0;
      const data = ks.map((k, i) => {
        if (i) s += (num(k.c) > num(ks[i - 1].c) ? 1 : num(k.c) < num(ks[i - 1].c) ? -1 : 0) * num(k.v);
        return s;
      });
      return { lines: [{ label: 'OBV', color: '#4da3ff', data }], fmt: fmtQty };
    }
    if (name === 'boll') {
      const n = 20, upper = [], mid = [], lower = [];
      closes.forEach((_, i) => {
        if (i < n - 1) { upper.push(null); mid.push(null); lower.push(null); return; }
        const win = closes.slice(i - n + 1, i + 1);
        const m = win.reduce((a, b) => a + b, 0) / n;
        const sd = Math.sqrt(win.reduce((a, b) => a + (b - m) ** 2, 0) / n);
        mid.push(m); upper.push(m + 2 * sd); lower.push(m - 2 * sd);
      });
      return { upper, mid, lower };
    }
    return null;
  }
  function serverIndicator(name, len) {
    const raw = S.quote && (S.quote.indicator_data || S.quote.indicators || S.quote.indicator);
    if (!raw || typeof raw !== 'object') return null;
    const node = raw[name] !== undefined ? raw[name] : (raw.type === name ? raw : null);
    if (node == null) return null;
    const seq = v => (Array.isArray(v) ? v.map(x => (x == null ? null : num(x && typeof x === 'object' ? pick(x, ['value', 'v'], null) : x))) : null);
    const align = a => (a && a.length ? (a.length >= len ? a.slice(a.length - len) : Array(len - a.length).fill(null).concat(a)) : null);
    if (Array.isArray(node)) {
      const data = align(seq(node));
      return data ? { lines: [{ label: name.toUpperCase(), color: '#c792ea', data }] } : null;
    }
    const pickSeq = keys => { for (const k of keys) { const s = align(seq(node[k])); if (s) return s; } return null; };
    if (name === 'macd') {
      const dif = pickSeq(['dif', 'DIF']), dea = pickSeq(['dea', 'DEA']), hist = pickSeq(['hist', 'macd', 'bar', 'MACD']);
      if (!dif && !dea && !hist) return null;
      return { lines: [{ label: 'DIF', color: '#f5b544', data: dif }, { label: 'DEA', color: '#4da3ff', data: dea }].filter(l => l.data),
        bars: hist ? { label: 'MACD', data: hist } : null, zero: true };
    }
    if (name === 'kdj') {
      const lines = [['K', '#f5b544', ['k', 'K']], ['D', '#4da3ff', ['d', 'D']], ['J', '#c792ea', ['j', 'J']]]
        .map(([label, color, keys]) => ({ label, color, data: pickSeq(keys) })).filter(l => l.data);
      return lines.length ? { lines, guides: [20, 80] } : null;
    }
    if (name === 'boll') {
      const upper = pickSeq(['upper', 'up', 'ub']), mid = pickSeq(['mid', 'middle', 'mb']), lower = pickSeq(['lower', 'down', 'lb']);
      return upper || mid || lower ? { upper, mid, lower } : null;
    }
    const data = pickSeq(['values', 'data', name, 'value']);
    return data ? { lines: [{ label: name.toUpperCase(), color: '#c792ea', data }],
      guides: name === 'rsi' ? [30, 70] : undefined, range: name === 'rsi' ? [0, 100] : undefined,
      fmt: name === 'obv' ? fmtQty : undefined } : null;
  }
  function getIndicator(name, ks) {
    return serverIndicator(name, ks.length) || computeIndicator(name, ks);
  }
  function drawSubchart(ks) {
    const cv = S.root && S.root.querySelector('[data-role="subchart"]');
    if (!cv || !ks.length) return;
    const ind = getIndicator(S.indicator, ks);
    if (!ind || !ind.lines) return;
    const legend = S.root.querySelector('[data-role="subLegend"]');
    const fmtV = ind.fmt || (v => num(v).toFixed(2));
    if (legend) {
      const parts = ind.lines.map(l => {
        const last = [...l.data].reverse().find(v => v != null);
        return `<i style="color:${esc(l.color)}">— ${esc(l.label)} ${last == null ? '--' : esc(fmtV(last))}</i>`;
      });
      if (ind.bars) {
        const last = [...ind.bars.data].reverse().find(v => v != null);
        parts.push(`<i class="${cls(last)}">${esc(ind.bars.label)} ${last == null ? '--' : esc(fmtV(last))}</i>`);
      }
      legend.innerHTML = parts.join('');
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = cv.clientWidth || 340, H = 92;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr); ctx.font = '10px sans-serif';
    const padR = 52, padL = 4, padT = 6, padB = 6;
    const pw = W - padL - padR, ph = H - padT - padB;
    let hi = -Infinity, lo = Infinity;
    const scan = a => (a || []).forEach(v => { if (v != null && Number.isFinite(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); } });
    ind.lines.forEach(l => scan(l.data));
    if (ind.bars) scan(ind.bars.data);
    (ind.guides || []).forEach(g => { hi = Math.max(hi, g); lo = Math.min(lo, g); });
    if (ind.range) { [lo, hi] = ind.range; }
    if (!Number.isFinite(hi) || hi === lo) { hi = (hi || 0) + 1; lo = (lo || 0) - 1; }
    const pad = (hi - lo) * 0.08; if (!ind.range) { hi += pad; lo -= pad; }
    const X = i => padL + (ks.length === 1 ? pw / 2 : i / (ks.length - 1) * pw);
    const Y = v => padT + (hi - v) / (hi - lo) * ph;
    ctx.strokeStyle = '#1c2233'; ctx.fillStyle = '#5d6579'; ctx.lineWidth = 1;
    [hi, (hi + lo) / 2, lo].forEach(v => {
      ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(padL + pw, Y(v)); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillText(fmtV(v), padL + pw + 5, Y(v) + 3);
    });
    ctx.setLineDash([4, 4]); ctx.strokeStyle = '#333d5c';
    (ind.guides || []).concat(ind.zero && lo < 0 && hi > 0 ? [0] : []).forEach(g => {
      ctx.beginPath(); ctx.moveTo(padL, Y(g)); ctx.lineTo(padL + pw, Y(g)); ctx.stroke();
    });
    ctx.setLineDash([]);
    if (ind.bars) {
      const bw = Math.max(1.5, Math.min(9, pw / ks.length * 0.62));
      ind.bars.data.forEach((v, i) => {
        if (v == null) return;
        ctx.fillStyle = v >= 0 ? 'rgba(242,54,69,.75)' : 'rgba(18,161,80,.75)';
        const y0 = Y(0), y1 = Y(v);
        ctx.fillRect(X(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
      });
    }
    ind.lines.forEach(l => {
      ctx.beginPath(); ctx.strokeStyle = l.color; ctx.lineWidth = 1.2; let started = false;
      l.data.forEach((v, i) => {
        if (v == null || !Number.isFinite(v)) { started = false; return; }
        started ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)); started = true;
      });
      ctx.stroke();
    });
  }
  function drawKline() {
    const cv = S.root && S.root.querySelector('[data-role="kline"]');
    if (!cv) return;
    const ks = ((S.quote && S.quote.klines) || []).filter(k => num(k.c) > 0);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = cv.clientWidth || 340, H = 240;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.font = '10px sans-serif';
    if (!ks.length) {
      ctx.fillStyle = '#5d6579'; ctx.textAlign = 'center';
      ctx.fillText('暂无K线数据', W / 2, H / 2);
      return;
    }
    const padR = 52, padL = 4, padT = 8, volH = 34, padB = 16;
    const pw = W - padL - padR, ph = H - padT - padB - volH - 6;
    let hi = -Infinity, lo = Infinity, vmax = 0;
    ks.forEach(k => { hi = Math.max(hi, num(k.h) || num(k.c)); lo = Math.min(lo, num(k.l) || num(k.c)); vmax = Math.max(vmax, num(k.v)); });
    if (hi === lo) { hi *= 1.01; lo *= 0.99; }
    const pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
    const X = i => padL + (ks.length === 1 ? pw / 2 : i / (ks.length - 1) * pw);
    const Y = v => padT + (hi - v) / (hi - lo) * ph;
    ctx.strokeStyle = '#1c2233'; ctx.fillStyle = '#5d6579'; ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const v = lo + (hi - lo) * g / 4, y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + pw, y); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillText(fmtPrice(v), padL + pw + 5, y + 3);
    }
    const bw = Math.max(1.5, Math.min(9, pw / ks.length * 0.62));
    ks.forEach((k, i) => {
      const o = num(k.o) || num(k.c), c = num(k.c), up = c >= o;
      const col = up ? '#f23645' : '#12a150';
      if (S.chartMode === 'k') {
        ctx.strokeStyle = col; ctx.fillStyle = col;
        ctx.beginPath(); ctx.moveTo(X(i), Y(num(k.h) || Math.max(o, c))); ctx.lineTo(X(i), Y(num(k.l) || Math.min(o, c))); ctx.stroke();
        const y1 = Y(Math.max(o, c)), y2 = Y(Math.min(o, c));
        ctx.fillRect(X(i) - bw / 2, y1, bw, Math.max(1, y2 - y1));
      }
      if (vmax > 0) {
        ctx.fillStyle = up ? 'rgba(242,54,69,.55)' : 'rgba(18,161,80,.55)';
        const vh = num(k.v) / vmax * volH;
        ctx.fillRect(X(i) - bw / 2, H - padB - vh, bw, vh);
      }
    });
    if (S.chartMode === 'line') {
      const grad = ctx.createLinearGradient(0, padT, 0, padT + ph);
      grad.addColorStop(0, 'rgba(77,163,255,.32)'); grad.addColorStop(1, 'rgba(77,163,255,0)');
      ctx.beginPath();
      ks.forEach((k, i) => i ? ctx.lineTo(X(i), Y(num(k.c))) : ctx.moveTo(X(i), Y(num(k.c))));
      ctx.strokeStyle = '#4da3ff'; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.lineTo(X(ks.length - 1), padT + ph); ctx.lineTo(X(0), padT + ph); ctx.closePath();
      ctx.fillStyle = grad; ctx.fill();
    }
    const ma = (n, col) => {
      ctx.beginPath(); ctx.strokeStyle = col; ctx.lineWidth = 1; let started = false;
      ks.forEach((k, i) => {
        if (i < n - 1) return;
        let s = 0; for (let j = i - n + 1; j <= i; j++) s += num(ks[j].c);
        const x = X(i), y = Y(s / n);
        started ? ctx.lineTo(x, y) : ctx.moveTo(x, y); started = true;
      });
      ctx.stroke();
    };
    if (S.chartMode === 'k' && S.indicator === 'boll') {
      const boll = getIndicator('boll', ks);
      const drawSeq = (data, col) => {
        if (!data) return;
        ctx.beginPath(); ctx.strokeStyle = col; ctx.lineWidth = 1; let started = false;
        data.forEach((v, i) => {
          if (v == null || !Number.isFinite(v)) { started = false; return; }
          const y = Math.max(padT, Math.min(padT + ph, Y(v)));
          started ? ctx.lineTo(X(i), y) : ctx.moveTo(X(i), y); started = true;
        });
        ctx.stroke();
      };
      if (boll) { drawSeq(boll.upper, '#c792ea'); drawSeq(boll.mid, '#f5b544'); drawSeq(boll.lower, '#c792ea'); }
    } else if (S.chartMode === 'k') { ma(5, '#f5b544'); ma(10, '#4da3ff'); }
    drawSubchart(ks);
    ctx.fillStyle = '#5d6579';
    ctx.textAlign = 'left'; ctx.fillText(fmtTime(ks[0].t).slice(0, 11), padL, H - 4);
    ctx.textAlign = 'right'; ctx.fillText(fmtTime(ks[ks.length - 1].t).slice(0, 11), padL + pw, H - 4);
    /* 十字光标：触摸/悬停显示 OHLC */
    const cross = S.root.querySelector('[data-role="cross"]');
    const showAt = clientX => {
      const r = cv.getBoundingClientRect();
      const i = Math.max(0, Math.min(ks.length - 1, Math.round((clientX - r.left - padL) / pw * (ks.length - 1))));
      const k = ks[i];
      if (cross) {
        cross.style.display = 'block';
        cross.innerHTML = `${esc(fmtTime(k.t))}&ensp;开 ${fmtPrice(k.o)} 高 ${fmtPrice(k.h)} 低 ${fmtPrice(k.l)} 收 <b class="${cls(num(k.c) - num(k.o))}">${fmtPrice(k.c)}</b> 量 ${fmtQty(k.v)}`;
      }
    };
    cv.ontouchmove = e => showAt(e.touches[0].clientX);
    cv.ontouchend = () => { if (cross) cross.style.display = 'none'; };
    cv.onmousemove = e => showAt(e.clientX);
    cv.onmouseleave = () => { if (cross) cross.style.display = 'none'; };
  }

  /* ---------- 账户 / 持仓 / 委托 / 资产 ---------- */
  /* v1.23.43 保证金门槛：未充值保证金进交易先显眼充值，充完自动解锁全部功能 */
  function maybeMarginGate(acc) {
    if (!S.root || !acc) return;
    const g = acc.margin_gate || { unlocked: num(acc.cash_cents) > 0, balance_cents: acc.cash_cents };
    const old = S.root.querySelector('.margin-gate1274');
    if (g.unlocked) { if (old) old.remove(); return; }
    if (old) return;
    const m = document.createElement('div'); m.className = 'margin-gate1274';
    m.style.cssText = 'position:absolute;inset:0;z-index:60;background:rgba(10,12,20,.72);display:flex;align-items:center;justify-content:center;padding:20px';
    m.innerHTML = `<div style="background:#fff;color:#161a26;border-radius:20px;padding:24px 20px;width:100%;max-width:400px;box-shadow:0 18px 50px rgba(0,0,0,.35)">
      <div style="font-size:21px;font-weight:800">先充值保证金</div>
      <p style="font-size:14px;line-height:1.7;color:#4a5165;margin:10px 0">交易与全球货币共用保证金账户。未充值前不能使用里面功能，充值到账后立即自动解锁。保证金可随时转回钱包。</p>
      <label style="font-size:13px;color:#4a5165">充值金额（元）</label>
      <input data-gate-amt type="text" inputmode="decimal" placeholder="例如 10000" style="width:100%;box-sizing:border-box;padding:13px;border:1px solid #d8dce6;border-radius:12px;font-size:17px;margin:6px 0 10px">
      <div style="display:flex;gap:8px;margin-bottom:12px">${[1000,10000,100000].map(n=>`<button data-gate-quick="${n}" style="flex:1;padding:9px;border:1px solid #d8dce6;border-radius:10px;background:#f5f6fa">¥${n.toLocaleString()}</button>`).join('')}</div>
      <label style="font-size:13px;color:#4a5165">支付密码</label>
      <input data-gate-pw type="password" inputmode="numeric" placeholder="请输入支付密码" autocomplete="off" style="width:100%;box-sizing:border-box;padding:13px;border:1px solid #d8dce6;border-radius:12px;font-size:17px;margin:6px 0 14px">
      <button data-act="marginRecharge" style="width:100%;padding:15px;border:0;border-radius:13px;background:#2456a6;color:#fff;font-size:16px;font-weight:700">充值保证金并解锁</button>
      <button data-act="marginBack" style="width:100%;padding:12px;border:0;background:none;color:#4a5165;font-size:14px">先不充，返回</button>
    </div>`;
    S.root.appendChild(m);
  }
  const yuanToCents1274 = s => { const m = String(s||'').trim().match(/^(\d+)(?:\.(\d{1,2}))?$/); if (!m) return null;
    return (BigInt(m[1]) * 100n + BigInt((m[2]||'').padEnd(2,'0') || '0')).toString(); };
  async function doMarginRecharge() {
    const amtEl = S.root.querySelector('[data-gate-amt]'), pwEl = S.root.querySelector('[data-gate-pw]');
    const cents = yuanToCents1274(amtEl && amtEl.value);
    if (!cents || cents === '0') return toast('请输入充值金额');
    if (!pwEl || !pwEl.value) return toast('请输入支付密码');
    try {
      const d = await api('/api/trade118/transfer', { method: 'POST',
        body: { dir: 'in', amount_cents: cents, pay_password: pwEl.value } });
      toast(d.msg && d.msg !== 'ok' ? d.msg : '充值成功：保证金已到账，功能已解锁');
      const acc = await loadAccount(true); maybeMarginGate(acc); switchView(S.view);
    } catch (e) { toast(e.message || '充值失败，请重试'); }
  }
  async function loadAccount(silent) {
    try {
      S.account = await api('/api/trade118/account');
      paintEquity();
      return S.account;
    } catch (e) {
      if (!silent) toast(e.message || '账户加载失败');
      return null;
    }
  }
  const posPnl = p => num(pick(p, ['pnl_cents', 'upl_cents', 'unrealized_pnl_cents', 'profit_cents'], 0));
  function viewPositions(silent) {
    if (!silent) body().innerHTML = loadingHtml; /* v1.21.6 消闪：静默刷新不闪加载页 */
    loadAccount(true).then(acc => {
      if (!S.root || S.view !== 'positions' || S.detail) return;
      if (!acc) { body().innerHTML = emptyHtml('持仓加载失败，请确认已登录', true); return; }
      const list = acc.positions || [];
      S.positions = list;
      const _posHtml = list.length ? list.map((p, pi) => {
        const pnl = posPnl(p), margin = num(pick(p, ['margin_cents'], 0));
        const pct = margin ? pnl / margin * 100 : num(pick(p, ['pnl_pct'], 0));
        const side = String(p.side || 'long');
        return `<div class="t118-card">
          <div class="t118-card-top">${badgeHtml(p)}
            <div class="grow"><div style="font-size:15px;font-weight:700">${esc(p.name || p.code)} <span class="t118-side-tag ${side === 'short' ? 'short' : 'long'}">${side === 'short' ? '做空' : '做多'} ${num(p.lev) || 1}x</span></div>
            <div style="font-size:11px;color:#8b93a7;margin-top:2px">${esc(p.code)} · 开仓 ${esc(fmtTime(pick(p, ['opened_at', 'created_at', 'time'], '')))}</div></div>
            <div class="t118-pnl"><b class="${cls(pnl)}">${fmtSignedMoney(pnl)}</b><small class="${cls(pnl)}">${sign(pct)}${pct.toFixed(2)}%</small></div>
          </div>
          <div class="t118-kv">
            <div><label>持仓数量</label><span>${fmtQty(p.qty)}</span></div>
            <div><label>开仓价</label><span>${fmtPrice(pick(p, ['entry_price', 'avg_price', 'open_price', 'entry', 'price'], 0))}</span></div>
            <div><label>标记价</label><span>${fmtPrice(pick(p, ['mark_price', 'current_price', 'last_price', 'price'], 0))}</span></div>
            <div><label>保证金</label><span>${margin ? fmtMoney(margin) : '--'}</span></div>
            <div><label>止盈 / 止损</label><span>${p.tp ? fmtPrice(p.tp) : '--'} / ${p.sl ? fmtPrice(p.sl) : '--'}</span></div>
            <div><label>强平价</label><span>${pick(p, ['liq_price', 'liquidation_price'], null) != null ? fmtPrice(pick(p, ['liq_price', 'liquidation_price'])) : '--'}</span></div>
            <div><label>保证金模式</label><span>${pick(p, ['margin_mode', 'marginMode'], '') === 'cross' ? '全仓' : pick(p, ['margin_mode', 'marginMode'], '') === 'isolated' ? '逐仓' : '--'}</span></div>
            <div><label>累计资金费</label><span>${pick(p, ['funding_cents', 'funding_fee_cents'], null) != null ? fmtSignedMoney(pick(p, ['funding_cents', 'funding_fee_cents'])) : '--'}</span></div>
            <div><label>类型</label><span>${esc({ spot: '现货/合约', option: '期权', warrant: '牛熊证' }[p.kind] || p.kind || '模拟持仓')}</span></div>
          </div>
          <div class="t118-card-actions"><button class="t118-btn gray" data-share-pos="${pi}">晒单分享</button><button class="t118-btn" data-close-pos="${esc(pick(p, ['id', 'position_id'], ''))}" ${p.close_label && p.close_label !== '平仓' ? 'disabled' : ''}>${esc(p.close_label || '市价平仓（模拟）')}${p.close_countdown_ms ? ` · 还差 ${Math.ceil(p.close_countdown_ms/3600000)} 小时` : ''}</button></div>
        </div>`;
      }).join('') : emptyHtml('暂无持仓，去行情页选一个标的模拟交易吧');
      if (body()._posHtml !== _posHtml) { body()._posHtml = _posHtml; const _st = body().scrollTop; body().innerHTML = _posHtml; body().scrollTop = _st; }
    });
    every(5000, () => { if (S.view === 'positions' && !S.detail) viewPositions(true); });
  }
  const ORDER_STATUS = { pending: '待成交', open: '待成交', partial: '部分成交', filled: '已成交', cancelled: '已撤销', canceled: '已撤销', rejected: '已拒绝', triggered: '已触发' };
  function viewOrders() {
    body().innerHTML = loadingHtml;
    loadAccount(true).then(acc => {
      if (!S.root || S.view !== 'orders' || S.detail) return;
      if (!acc) { body().innerHTML = emptyHtml('委托加载失败，请确认已登录', true); return; }
      const list = acc.orders || [];
      body().innerHTML = list.length ? list.map(o => {
        const st = String(o.status || 'pending').toLowerCase();
        const active = ['pending', 'open', 'partial'].includes(st);
        const side = String(o.side || 'long');
        const typeCn = { market: '市价', limit: '限价', stop: '止损触发' }[o.type] || o.type || '';
        return `<div class="t118-card">
          <div class="t118-card-top">${badgeHtml(o)}
            <div class="grow"><div style="font-size:15px;font-weight:700">${esc(o.name || o.code)} <span class="t118-side-tag ${side === 'short' ? 'short' : 'long'}">${side === 'short' ? '做空' : '做多'}</span></div>
            <div style="font-size:11px;color:#8b93a7;margin-top:2px">${esc(o.code)} · ${esc(typeCn)} · ${esc(fmtTime(pick(o, ['created_at', 'time'], '')))}</div></div>
            <span class="t118-status ${active ? '' : 'done'}">${esc(ORDER_STATUS[st] || st)}</span>
          </div>
          <div class="t118-kv">
            <div><label>委托价</label><span>${o.price ? fmtPrice(o.price) : '市价'}</span></div>
            <div><label>委托数量</label><span>${fmtQty(o.qty)}</span></div>
            <div><label>已成交</label><span>${fmtQty(pick(o, ['filled_qty', 'filled'], 0))}</span></div>
            <div><label>杠杆</label><span>${num(o.lev) || 1}x</span></div>
            <div><label>止盈 / 止损</label><span>${o.tp ? fmtPrice(o.tp) : '--'} / ${o.sl ? fmtPrice(o.sl) : '--'}</span></div>
            <div><label>成交均价</label><span>${pick(o, ['avg_fill_price', 'fill_price'], null) != null ? fmtPrice(pick(o, ['avg_fill_price', 'fill_price'])) : '--'}</span></div>
          </div>
          ${(() => {
            const tags = [];
            const mm = pick(o, ['margin_mode', 'marginMode'], '');
            if (mm) tags.push(mm === 'cross' ? '全仓' : '逐仓');
            if (o.trailing_tp || o.trailing_pct || o.trailing_tp_pct) tags.push('追踪止盈');
            if (o.iceberg || o.iceberg_display_qty || o.display_qty) tags.push('冰山委托');
            if (o.auction || o.auction_session || o.is_auction) tags.push('集合竞价预埋' + (o.auction_session === 'close' ? '（收盘）' : o.auction_session === 'open' ? '（开盘）' : ''));
            if (o.combo_strategy || o.strategy) tags.push('期权组合');
            return tags.length ? `<div class="t118-order-tags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : '';
          })()}
          ${active ? `<div class="t118-card-actions"><button class="t118-btn gray" data-cancel-order="${esc(pick(o, ['id', 'order_id'], ''))}">撤销委托</button></div>` : ''}
        </div>`;
      }).join('') : emptyHtml('暂无委托记录');
    });
  }
  function viewAssets() {
    body().innerHTML = loadingHtml;
    loadAccount(true).then(acc => {
      if (!S.root || S.view !== 'assets' || S.detail) return;
      if (!acc) { body().innerHTML = emptyHtml('资产加载失败，请确认已登录', true); return; }
      const cash = num(acc.cash_cents), equity = num(acc.equity_cents);
      const marginUsed = num(pick(acc, ['margin_used_cents', 'frozen_cents'], Math.max(0, equity - cash)));
      const pnl = num(pick(acc, ['pnl_cents', 'upl_cents'], 0));
      const ledger = acc.ledger || [];
      body().innerHTML = `
        <div class="t118-assets">
          <label>模拟总资产（游戏积分）</label>
          <div class="big">${fmtMoney(equity)}</div>
          <div class="row">
            <span>可用资金<b>${fmtMoney(cash)}</b></span>
            <span>占用保证金<b>${fmtMoney(marginUsed)}</b></span>
            <span>浮动盈亏<b class="${cls(pnl)}">${fmtSignedMoney(pnl)}</b></span>
          </div>
          <button class="t118-btn gray" data-act="shareAssets" style="width:100%;margin-top:14px">晒单分享</button>
          <div class="t118-note">${DISCLAIMER}</div>
        </div>
        <div data-role="creditAssets">${creditAssetsHtml()}</div>
        <div class="t118-order">
          <h3>资金划转（钱包 ⇄ 模拟账户）</h3>
          <div class="t118-seg small">
            <button data-tdir="in" class="on">转入模拟账户</button>
            <button data-tdir="out">转回钱包</button>
          </div>
          <div class="t118-field"><label>金额（元）</label>
            <div class="t118-input"><input data-f="transferAmt" type="number" inputmode="decimal" step="any" min="0" placeholder="输入金额"><span class="unit">¥</span></div>
            <div class="t118-quick">${[100, 1000, 10000].map(n => `<button data-tamt="${n}">¥${n.toLocaleString()}</button>`).join('')}</div></div>
          <div class="t118-field"><label>支付密码</label>
            <div class="t118-input"><input data-f="payPw" type="password" inputmode="numeric" placeholder="请输入支付密码" autocomplete="off"></div></div>
          <button class="t118-submit" data-act="transfer">确认划转</button>
          <div class="t118-note">划转涉及钱包余额校验支付密码；模拟账户资金仅为游戏积分，不可提现为真实货币。</div>
        </div>
        <div class="t118-order">
          <h3>空投奖励（模拟）</h3>
          <div style="font-size:13.5px;color:#aab2c5;line-height:1.7">平台不定期发放模拟空投积分，领取后进入模拟账户。</div>
          <button class="t118-btn" data-act="airdrop" style="width:100%;margin-top:12px">领取空投</button>
        </div>
        <div class="t118-section-title">资金流水</div>
        ${ledger.length ? ledger.map(l => {
          const amt = num(pick(l, ['amount_cents', 'change_cents', 'delta_cents'], 0));
          return `<div class="t118-ledger-row"><div class="grow">
            <div class="t">${esc(pick(l, ['title', 'type_cn', 'type', 'remark', 'note'], '资金变动'))}</div>
            <div class="d">${esc(fmtTime(pick(l, ['created_at', 'time'], '')))}${l.balance_after_cents != null ? ' · 余额 ' + fmtMoney(l.balance_after_cents) : ''}</div></div>
            <div class="amt ${cls(amt)}">${fmtSignedMoney(amt)}</div></div>`;
        }).join('') : emptyHtml('暂无资金流水')}`;
      S.transferDir = 'in';
      loadCredit();
    });
  }

  /* ---------- AMM 流动池 ---------- */
  function viewAmm() {
    body().innerHTML = `<div class="t118-page-head"><h3>AMM 流动池（模拟）</h3>
      <p>恒定乘积自动做市：兑换价格由池内储备决定，添加流动性获得 LP 份额与手续费分成（游戏积分）。</p>
      <div class="t118-note">${DISCLAIMER}</div></div><div data-role="ammList">${loadingHtml}</div>`;
    loadAmm();
  }
  async function loadAmm(silent) {
    const host = S.root && S.root.querySelector('[data-role="ammList"]');
    if (!host) return;
    try {
      const d = await apiFallback(['/api/trade118/amm/pools']);
      if (!S.root || S.view !== 'amm' || S.detail) return;
      S.amm = asList(d);
      S.ammMy = (d && Array.isArray(d.my)) ? d.my : [];
      S.ammDir = S.ammDir || {};
      const el = S.root.querySelector('[data-role="ammList"]'); if (!el) return;
      el.innerHTML = S.amm.length ? S.amm.map((p, i) => {
        /* 后端 poolView 字段：code/reserve_x/reserve_y_cents/price/total_lp/tvl_cents；
           我的 LP 在 /amm/pools 的 my[]（lp_qty/share/fee_claimable_cents），按 code 匹配 */
        const t0 = pick(p, ['token0', 'code', 'base', 'base_token', 'symbol0'], 'TOKEN0');
        const t1 = pick(p, ['token1', 'quote', 'quote_token', 'symbol1'], '现金');
        const r0 = num(pick(p, ['reserve_x', 'reserve0', 'reserve_base', 'liquidity0'], 0));
        const r1 = p.reserve_y_cents != null ? num(p.reserve_y_cents) / 100
          : num(pick(p, ['reserve1', 'reserve_quote', 'liquidity1'], 0));
        const myLp = (S.ammMy || []).find(x => x.code === p.code) || {};
        const price = pick(p, ['price', 'spot_price'], r0 ? r1 / r0 : null);
        const apy = pick(p, ['apy', 'apy_pct'], p.apy_bp != null ? num(p.apy_bp) / 100 : null);
        const tvl = pick(p, ['tvl_cents'], null) != null ? fmtMoney(p.tvl_cents)
          : pick(p, ['tvl', 'total_liquidity'], null) != null ? fmtMoney(num(pick(p, ['tvl', 'total_liquidity'])) * 100) : '--';
        const dir = S.ammDir[i] || '0to1';
        return `<div class="t118-card">
          <div class="t118-card-top">${badgeHtml({ name: String(t0), code: String(t0) })}
            <div class="grow"><div style="font-size:15px;font-weight:700">${esc(pick(p, ['name', 'pair'], t0 + ' / ' + t1))}</div>
            <div style="font-size:11px;color:#8b93a7;margin-top:2px">手续费 ${p.fee_bp != null ? (num(p.fee_bp) / 100).toFixed(2) + '%' : '--'} · 模拟池</div></div>
            <div class="t118-pnl"><b>${price != null ? fmtPrice(price) : '--'}</b><small>${esc(t1)} / ${esc(t0)}</small></div>
          </div>
          <div class="t118-kv">
            <div><label>${esc(t0)} 储备</label><span>${r0 ? fmtQty(r0) : '--'}</span></div>
            <div><label>${esc(t1)} 储备</label><span>${r1 ? fmtQty(r1) : '--'}</span></div>
            <div><label>总锁仓 TVL</label><span>${tvl}</span></div>
            <div><label>年化（模拟）</label><span class="${apy != null ? cls(apy) : ''}">${apy != null ? num(apy).toFixed(2) + '%' : '--'}</span></div>
            <div><label>我的 LP</label><span>${myLp.lp_qty != null ? fmtQty(myLp.lp_qty) : '--'}</span></div>
            <div><label>我的份额</label><span>${myLp.share != null ? (num(myLp.share) * 100).toFixed(2) + '%' : '--'}</span></div>
            <div><label>可领手续费</label><span>${myLp.fee_claimable_cents != null ? fmtMoney(myLp.fee_claimable_cents) : '--'}</span></div>
            <div><label>无常损失</label><span>${myLp.il_pct != null ? num(myLp.il_pct).toFixed(2) + '%' : '--'}</span></div>
          </div>
          <div class="t118-field"><label>兑换方向</label>
            <div class="t118-seg small">
              <button data-amm-dir="${i}:0to1" class="${dir === '0to1' ? 'on' : ''}">${esc(t0)} → ${esc(t1)}</button>
              <button data-amm-dir="${i}:1to0" class="${dir === '1to0' ? 'on' : ''}">${esc(t1)} → ${esc(t0)}</button>
            </div></div>
          <div class="t118-adv-fields">
            <div class="t118-field"><label>付出数量</label><div class="t118-input"><input data-amm-amt="${i}" type="number" inputmode="decimal" step="any" min="0" placeholder="输入数量"></div></div>
            <div class="t118-field"><label>预估收到（恒定乘积）</label><div class="t118-input"><input data-amm-est="${i}" type="text" placeholder="--" disabled></div></div>
          </div>
          <div class="t118-card-actions"><button class="t118-btn solid" data-amm-swap="${i}">兑换（模拟）</button></div>
          <div class="t118-adv-fields">
            <div class="t118-field"><label>添加 ${esc(t0)} 数量</label><div class="t118-input"><input data-amm-add0="${i}" type="number" inputmode="decimal" step="any" min="0" placeholder="数量"></div></div>
            <div class="t118-field"><label>添加现金数量（元）</label><div class="t118-input"><input data-amm-add1="${i}" type="number" inputmode="decimal" step="any" min="0" placeholder="元"></div></div>
          </div>
          <div class="t118-card-actions">
            <button class="t118-btn gray" data-amm-add="${i}">添加流动性</button>
            <button class="t118-btn gray" data-amm-remove="${i}">移除流动性</button>
          </div>
          <div class="t118-note">添加流动性按「标的数量×池价+现金」折算总投入（一半现金一半标的价值）；移除留空赎回全部 LP，填标的数量则按该 LP 份额赎回。卖出须有可卖持仓（服务端验扣）。兑换存在滑点与价格影响，到账以服务端为准。</div>
        </div>`;
      }).join('') : emptyHtml('暂无流动池，站长在后台开通后这里会展示');
    } catch (e) {
      if (!silent && host.isConnected) host.innerHTML = emptyHtml(friendlyErr(e, '流动池'), true);
    }
  }
  function ammEstimate(i) {
    const p = (S.amm || [])[i]; if (!p) return;
    const amtEl = S.root.querySelector(`[data-amm-amt="${i}"]`);
    const estEl = S.root.querySelector(`[data-amm-est="${i}"]`);
    if (!amtEl || !estEl) return;
    const amt = num(amtEl.value);
    const r0 = num(pick(p, ['reserve_x', 'reserve0', 'reserve_base', 'liquidity0'], 0));
    const r1 = p.reserve_y_cents != null ? num(p.reserve_y_cents) / 100
      : num(pick(p, ['reserve1', 'reserve_quote', 'liquidity1'], 0));
    if (!(amt > 0) || !r0 || !r1) { estEl.value = ''; estEl.placeholder = '--'; return; }
    const fee = num(p.fee_bp) / 10000;
    const dir = (S.ammDir || {})[i] || '0to1';
    const rIn = dir === '0to1' ? r0 : r1, rOut = dir === '0to1' ? r1 : r0;
    const eff = amt * (1 - fee);
    const out = rOut * eff / (rIn + eff);
    const spot = rOut / rIn;
    const impact = spot ? Math.max(0, (1 - (out / amt) / spot) * 100) : 0;
    estEl.value = fmtQty(out) + '（影响 ' + impact.toFixed(2) + '%）';
  }
  async function ammAction(kind, i) {
    const p = (S.amm || [])[i];
    if (!p || S.busy) return;
    const poolId = pick(p, ['id', 'pool_id', 'code'], '');
    const val = sel => num((S.root.querySelector(sel) || {}).value);
    let path, payload, title, rows;
    if (kind === 'swap') {
      const amt = val(`[data-amm-amt="${i}"]`);
      if (!(amt > 0)) return toast('请输入兑换数量');
      const dir = (S.ammDir || {})[i] || '0to1';
      const t0 = pick(p, ['token0', 'code', 'base', 'symbol0'], 'TOKEN0');
      const t1 = pick(p, ['token1', 'quote', 'symbol1'], '现金');
      path = '/api/trade118/amm/swap';
      /* 后端契约：买 side=buy+amount_cents(分)；卖 side=sell+qty(标的数量，服务端验扣持仓) */
      payload = dir === '0to1'
        ? { code: p.code || poolId, side: 'sell', qty: amt, direction: dir }
        : { code: p.code || poolId, side: 'buy', amount_cents: Math.round(amt * 100), direction: dir };
      title = '确认兑换（模拟）';
      rows = [['流动池', String(pick(p, ['name', 'pair'], t0 + ' / ' + t1))],
        ['方向', (dir === '0to1' ? t0 + ' → ' + t1 : t1 + ' → ' + t0)], ['付出数量', String(amt)]];
    } else {
      const a0 = val(`[data-amm-add0="${i}"]`), a1 = val(`[data-amm-add1="${i}"]`);
      if (kind === 'add' && !(a0 > 0 || a1 > 0)) return toast('添加流动性需填写标的数量或现金数量');
      if (kind === 'add') {
        /* 后端 /amm/add 契约：amount_cents 总投入(分)=(标的数量×池价+现金元)×100 */
        const price = num(p.price);
        path = '/api/trade118/amm/add';
        payload = { code: p.code || poolId, amount_cents: Math.round((a0 * price + a1) * 100) };
        if (!(payload.amount_cents > 0)) return toast('添加流动性金额不合法');
      } else {
        /* 后端 /amm/remove 契约：lp_qty 或 fraction；留空 fraction=1 全部赎回 */
        path = '/api/trade118/amm/remove';
        payload = a0 > 0 ? { code: p.code || poolId, lp_qty: a0 } : { code: p.code || poolId, fraction: 1 };
      }
      title = kind === 'add' ? '确认添加流动性（模拟）' : '确认移除流动性（模拟）';
      rows = [['流动池', String(pick(p, ['name', 'pair'], poolId))],
        ['数量', a0 || a1 ? `${a0 || 0} / ${a1 || 0}` : '全部 LP']];
    }
    if (!await confirmSheet(title, rows, '确认')) return;
    S.busy = true;
    try {
      const d = await api(path, { method: 'POST', body: payload });
      toast(d.msg || d.message || '操作成功（模拟）');
      loadAccount(true); loadAmm(true);
    } catch (e) { toast(friendlyErr(e, '流动池')); }
    S.busy = false;
  }

  /* ---------- IEO 申购 ---------- */
  const IEO_STATUS = { upcoming: '即将开始', pending: '即将开始', open: '申购中', ongoing: '申购中', active: '申购中', closed: '已结束', ended: '已结束', settled: '已分配', allocated: '已分配', cancelled: '已取消' };
  function viewIeo() {
    body().innerHTML = `<div class="t118-page-head"><h3>IEO 申购（模拟打新）</h3>
      <p>以模拟资金申购新发行标的，超募按比例配售，未中签部分退回模拟账户。</p>
      <div class="t118-note">${DISCLAIMER}</div></div><div data-role="ieoList">${loadingHtml}</div>`;
    loadIeo();
  }
  async function loadIeo(silent) {
    const host = S.root && S.root.querySelector('[data-role="ieoList"]');
    if (!host) return;
    try {
      const d = await apiFallback(['/api/trade118/ieo']);
      if (!S.root || S.view !== 'ieo' || S.detail) return;
      S.ieo = asList(d);
      const mine = (d && (d.my_subscriptions || d.mine)) || [];
      const el = S.root.querySelector('[data-role="ieoList"]'); if (!el) return;
      el.innerHTML = (S.ieo.length ? S.ieo.map((p, i) => {
        const total = num(pick(p, ['total_qty', 'total', 'supply', 'issue_qty'], 0));
        const sub = num(pick(p, ['subscribed_qty', 'subscribed', 'raised_qty'], 0));
        let pct = pick(p, ['progress_pct', 'progress'], null);
        pct = pct != null ? num(pct) : (total ? Math.min(100, sub / total * 100) : 0);
        if (pct > 0 && pct <= 1 && pick(p, ['progress_pct'], null) == null) pct *= 100;
        const st = String(p.status || 'open').toLowerCase();
        const canSub = ['open', 'ongoing', 'active'].includes(st);
        const price = pick(p, ['price', 'issue_price', 'subscribe_price'], null);
        const minC = pick(p, ['min_amount_cents'], null), maxC = pick(p, ['max_amount_cents'], null);
        return `<div class="t118-card">
          <div class="t118-card-top">${badgeHtml(p)}
            <div class="grow"><div style="font-size:15px;font-weight:700">${esc(p.name || p.code || 'IEO项目')}</div>
            <div style="font-size:11px;color:#8b93a7;margin-top:2px">${esc(p.code || '')}${p.market ? ' · ' + esc(MARKET_CN[p.market] || p.market) : ''} · 模拟发行</div></div>
            <span class="t118-status ${canSub ? '' : 'done'}">${esc(IEO_STATUS[st] || st)}</span>
          </div>
          ${p.intro || p.description ? `<div class="t118-note" style="margin-top:10px">${esc(p.intro || p.description)}</div>` : ''}
          <div class="t118-progress"><i style="width:${Math.max(0, Math.min(100, pct)).toFixed(1)}%"></i></div>
          <div class="t118-kv">
            <div><label>发行价</label><span>${price != null ? fmtPrice(price) : '--'}</span></div>
            <div><label>发行总量</label><span>${total ? fmtQty(total) : '--'}</span></div>
            <div><label>已申购</label><span>${sub ? fmtQty(sub) : '--'}（${pct.toFixed(1)}%）</span></div>
            <div><label>开始时间</label><span>${esc(fmtTime(pick(p, ['start_at', 'starts_at', 'begin_at'], '')) || '--')}</span></div>
            <div><label>结束时间</label><span>${esc(fmtTime(pick(p, ['end_at', 'ends_at', 'deadline'], '')) || '--')}</span></div>
            <div><label>申购限额</label><span>${minC != null || maxC != null ? fmtMoney(minC || 0) + ' ~ ' + (maxC != null ? fmtMoney(maxC) : '不限') : '--'}</span></div>
            <div><label>我的申购</label><span>${pick(p, ['my_amount_cents'], null) != null ? fmtMoney(p.my_amount_cents) : pick(p, ['my_qty', 'my_subscribed_qty'], null) != null ? fmtQty(pick(p, ['my_qty', 'my_subscribed_qty'])) : '--'}</span></div>
            <div><label>我的配售</label><span>${pick(p, ['my_allocation', 'allocation_qty', 'my_allocated_qty'], null) != null ? fmtQty(pick(p, ['my_allocation', 'allocation_qty', 'my_allocated_qty'])) : '--'}</span></div>
            <div><label>上市时间</label><span>${esc(fmtTime(pick(p, ['list_at', 'listing_at'], '')) || '--')}</span></div>
          </div>
          ${canSub ? `<div class="t118-adv-fields">
            <div class="t118-field"><label>申购金额（元，模拟资金）</label><div class="t118-input"><input data-ieo-amt="${i}" type="number" inputmode="decimal" step="any" min="0" placeholder="输入金额"><span class="unit">¥</span></div></div>
            <div class="t118-field"><label>预估可申购数量</label><div class="t118-input"><input data-ieo-est="${i}" type="text" placeholder="--" disabled></div></div>
          </div>
          <div class="t118-card-actions"><button class="t118-btn solid" data-ieo-sub="${i}">立即申购（模拟）</button></div>`
          : '<div class="t118-note" style="margin-top:12px">当前不在申购期，配售结果以系统结算为准。</div>'}
        </div>`;
      }).join('') : emptyHtml('暂无 IEO 项目，站长在后台发布后这里会展示'))
        + (Array.isArray(mine) && mine.length ? `<div class="t118-section-title">我的申购记录</div>` + mine.map(m => `
          <div class="t118-ledger-row"><div class="grow">
            <div class="t">${esc(pick(m, ['name', 'code', 'project_name'], 'IEO项目'))}</div>
            <div class="d">${esc(fmtTime(pick(m, ['created_at', 'time'], '')))} · ${esc(IEO_STATUS[String(m.status || '').toLowerCase()] || m.status || '已申购')}</div></div>
            <div class="amt">${pick(m, ['amount_cents'], null) != null ? fmtMoney(m.amount_cents) : fmtQty(pick(m, ['qty', 'amount'], 0))}</div></div>`).join('') : '');
    } catch (e) {
      if (!silent && host.isConnected) host.innerHTML = emptyHtml(friendlyErr(e, 'IEO申购'), true);
    }
  }
  async function ieoSubscribe(i) {
    const p = (S.ieo || [])[i];
    if (!p || S.busy) return;
    const amt = num((S.root.querySelector(`[data-ieo-amt="${i}"]`) || {}).value);
    if (!(amt > 0)) return toast('请输入申购金额');
    const price = num(pick(p, ['price', 'issue_price', 'subscribe_price'], 0));
    const ok = await confirmSheet('确认 IEO 申购（模拟）', [
      ['项目', `${p.name || p.code || ''}（${p.code || ''}）`],
      ['申购金额', fmtMoney(Math.round(amt * 100))],
      ...(price ? [['预估数量', fmtQty(amt / price)]] : []),
      ['可用资金', S.account ? fmtMoney(S.account.cash_cents) : '--'],
    ], '确认申购');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/ieo/subscribe', {
        method: 'POST',
        body: { project_id: pick(p, ['id', 'project_id'], ''), id: pick(p, ['id', 'project_id'], ''),
          code: p.code || '', amount: amt, amount_cents: Math.round(amt * 100),
          qty: price ? amt / price : undefined },
      });
      toast(d.msg || d.message || '申购成功，等待配售（模拟）');
      loadAccount(true); loadIeo(true);
    } catch (e) { toast(friendlyErr(e, 'IEO申购')); }
    S.busy = false;
  }

  /* ---------- 晒单分享 ---------- */
  function shareDataFromPosition(p) {
    const pnl = posPnl(p), margin = num(pick(p, ['margin_cents'], 0));
    const pct = margin ? pnl / margin * 100 : num(pick(p, ['pnl_pct'], 0));
    const side = String(p.side || 'long');
    return {
      name: p.name || p.code, code: p.code, pnlCents: pnl, pct,
      headline: `${side === 'short' ? '做空' : side === 'call' ? '认购' : side === 'put' ? '认沽' : '做多'} ${num(p.lev) || 1}x`,
      rows: [
        ['持仓数量', fmtQty(p.qty)],
        ['开仓价', fmtPrice(pick(p, ['entry_price', 'avg_price', 'open_price', 'entry', 'price'], 0))],
        ['标记价', fmtPrice(pick(p, ['mark_price', 'current_price', 'last_price', 'price'], 0))],
        ['保证金', margin ? fmtMoney(margin) : '--'],
        ['保证金模式', pick(p, ['margin_mode'], '') === 'cross' ? '全仓' : pick(p, ['margin_mode'], '') === 'isolated' ? '逐仓' : '--'],
      ],
    };
  }
  function shareDataFromAssets() {
    const acc = S.account || {};
    const pnl = num(pick(acc, ['pnl_cents', 'upl_cents'],
      (acc.positions || []).reduce((s, p) => s + posPnl(p), 0)));
    const equity = num(acc.equity_cents);
    const base = equity - pnl;
    return {
      name: '模拟账户', code: 'TRADE118', pnlCents: pnl, pct: base ? pnl / base * 100 : 0,
      headline: '模拟总资产 ' + fmtMoney(equity),
      rows: [
        ['可用资金', fmtMoney(acc.cash_cents)],
        ['持仓数量', String((acc.positions || []).length) + ' 个'],
        ['浮动盈亏', fmtSignedMoney(pnl)],
      ],
    };
  }
  function shareTextOf(d) {
    return [`【小聊模拟交易晒单】${d.name}（${d.code}）${d.headline}`,
      `模拟盈亏 ${fmtSignedMoney(d.pnlCents)}（${sign(d.pct)}${d.pct.toFixed(2)}%）`,
      ...d.rows.map(([k, v]) => `${k}：${v}`),
      DISCLAIMER].join('\n');
  }
  function drawShareCard(cv, d) {
    const W = 720, H = 960;
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const up = d.pnlCents >= 0;
    const main = up ? '#f23645' : '#12a150';
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#141927'); grad.addColorStop(1, '#0b0e14');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = main; ctx.fillRect(0, 0, W, 10);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#8b93a7'; ctx.font = '28px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('小聊 · 模拟交易晒单', 48, 84);
    ctx.textAlign = 'right'; ctx.fillStyle = '#f5b544'; ctx.font = '600 24px sans-serif';
    ctx.fillText('模拟盘', W - 48, 84);
    ctx.textAlign = 'left'; ctx.fillStyle = '#e6e9f0'; ctx.font = '700 52px sans-serif';
    ctx.fillText(String(d.name || '').slice(0, 12), 48, 176);
    ctx.fillStyle = '#8b93a7'; ctx.font = '28px sans-serif';
    ctx.fillText(`${d.code || ''} · ${d.headline}`, 48, 226);
    ctx.fillStyle = '#5d6579'; ctx.font = '26px sans-serif';
    ctx.fillText('模拟盈亏', 48, 330);
    ctx.fillStyle = main; ctx.font = '800 92px sans-serif';
    ctx.fillText(fmtSignedMoney(d.pnlCents), 48, 432);
    ctx.font = '700 44px sans-serif';
    ctx.fillText(`${sign(d.pct)}${d.pct.toFixed(2)}%`, 48, 500);
    ctx.strokeStyle = '#262e45'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(48, 552); ctx.lineTo(W - 48, 552); ctx.stroke();
    let y = 622;
    ctx.font = '30px sans-serif';
    d.rows.forEach(([k, v]) => {
      ctx.textAlign = 'left'; ctx.fillStyle = '#8b93a7'; ctx.fillText(k, 48, y);
      ctx.textAlign = 'right'; ctx.fillStyle = '#e6e9f0'; ctx.fillText(String(v), W - 48, y);
      y += 62;
    });
    ctx.textAlign = 'left'; ctx.fillStyle = '#5d6579'; ctx.font = '24px sans-serif';
    ctx.fillText(fmtTime(Date.now()), 48, H - 96);
    ctx.fillStyle = '#f5b544'; ctx.font = '600 25px sans-serif';
    ctx.fillText(DISCLAIMER, 48, H - 48);
  }
  function openShareSheet(d) {
    const text = shareTextOf(d);
    const mask = sheet(`
      <h3>晒单分享</h3>
      <canvas class="t118-share-canvas" data-role="shareCanvas"></canvas>
      <textarea class="t118-share-text" data-role="shareText" readonly rows="6">${esc(text)}</textarea>
      <div class="t118-share-actions">
        <button class="t118-btn solid" data-share-act="chat">分享到聊天</button>
        <button class="t118-btn solid" data-share-act="moment">分享到广场动态</button>
        <button class="t118-btn gray" data-share-act="copy">复制文本</button>
        <button class="t118-btn gray" data-share-act="save">保存图片</button>
      </div>
      <div class="t118-note">${DISCLAIMER}晒单内容为游戏模拟盈亏，不代表真实收益。</div>`);
    const cv = mask.querySelector('[data-role="shareCanvas"]');
    drawShareCard(cv, d);
    S.share = { data: d, text, canvas: cv, url: '' };
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove(); return ok;
    } catch { return false; }
  }
  async function uploadShareImage() {
    if (!S.share) return '';
    if (S.share.url) return S.share.url;
    const blob = await new Promise(r => S.share.canvas.toBlob(r, 'image/png'));
    if (!blob) return '';
    const fd = new FormData();
    fd.append('file', blob, 'trade118-share.png');
    const token = localStorage.getItem('xc_token') || '';
    const r = await fetch('/api/upload/image', {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.url) throw new Error(d.msg || '晒单图上传失败');
    S.share.url = d.url;
    return d.url;
  }
  async function shareDegradeCopy(reason) {
    const ok = S.share && await copyText(S.share.text);
    toast(ok ? reason + '，晒单文本已复制，可粘贴分享' : reason + '，请手动复制晒单文本');
  }
  async function shareToMoment() {
    if (!S.share || S.busy) return;
    S.busy = true;
    try {
      let url = '';
      try { url = await uploadShareImage(); } catch { /* 图片失败只发文本 */ }
      await api('/api/moments', {
        method: 'POST',
        body: { content: S.share.text, title: '模拟交易晒单', tags: ['模拟交易', '晒单'],
          visibility: 'public', images: url ? [url] : [] },
      });
      closeSheet();
      toast('已分享到广场动态');
    } catch (e) { await shareDegradeCopy(e.message || '分享到广场失败'); }
    S.busy = false;
  }
  async function sharePickChat() {
    if (!S.share) return;
    let convs = [];
    try {
      const d = await api('/api/messages/conversations');
      convs = Array.isArray(d) ? d : asList(d);
    } catch (e) { return shareDegradeCopy(e.message || '会话列表加载失败'); }
    if (!convs.length) return shareDegradeCopy('暂无可分享的会话');
    const mask = sheet(`
      <h3>分享到聊天</h3>
      <div class="t118-conv-list">
        ${convs.slice(0, 50).map(c => `<button data-share-conv="${esc(c.kind)}:${esc(c.id)}">
          ${badgeHtml({ name: c.name || '?', code: String(c.id) }, 34)}
          <span class="grow">${esc(c.name || '会话')}</span>
          <small>${c.kind === 'group' ? '群聊' : '私聊'}</small></button>`).join('')}
      </div>
      <div class="t118-note">${DISCLAIMER}</div>`);
    mask.querySelectorAll('[data-share-conv]').forEach(b => {
      b.onclick = () => shareSendChat(b.dataset.shareConv);
    });
  }
  async function shareSendChat(target) {
    if (!S.share || S.busy) return;
    const [kind, id] = String(target).split(':');
    const sock = window.socket;
    if (!sock || !sock.connected) return shareDegradeCopy('聊天连接未就绪');
    S.busy = true;
    try {
      let url = '';
      try { url = await uploadShareImage(); } catch { /* 图片失败只发文本 */ }
      const emit = payload => new Promise(resolve => {
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; resolve({ ok: true, timeout: true }); } }, 5000);
        const ev = kind === 'group' ? 'group:send' : 'private:send';
        const body = kind === 'group' ? { groupId: Number(id), ...payload } : { to: Number(id), ...payload };
        try {
          sock.emit(ev, body, r => { if (!done) { done = true; clearTimeout(timer); resolve(r || { ok: true }); } });
        } catch (e) { clearTimeout(timer); resolve({ ok: false, msg: e.message }); }
      });
      if (url) await emit({ type: 'image', content: url });
      const r = await emit({ type: 'text', content: S.share.text });
      if (r && r.ok === false) throw new Error(r.msg || '发送失败');
      closeSheet();
      toast('晒单已发送到聊天');
    } catch (e) { await shareDegradeCopy(e.message || '发送到聊天失败'); }
    S.busy = false;
  }

  /* ---------- 排行榜 / 公告 ---------- */
  function viewRank() {
    body().innerHTML = loadingHtml;
    api('/api/trade118/rank').then(d => {
      if (!S.root || S.view !== 'rank' || S.detail) return;
      const list = asList(d);
      const myPublic = !!(d && d.my_rank_public);
      S.rankPublic = myPublic;
      body().innerHTML = `<div style="padding:14px 14px 2px;font-size:12px;color:#8b93a7;display:flex;justify-content:space-between;align-items:center;gap:8px"><span>按模拟现金排名 · 游戏积分无真实价值 · 默认不公开现金精确值</span><button data-act="rankPrivacy" style="flex:none;border:1px solid #d7dce6;background:#fff;border-radius:999px;padding:5px 12px;font-size:12px;cursor:pointer">${myPublic ? '已公开我的现金 · 点击隐藏' : '公开我的现金'}</button></div>` +
        (list.length ? list.map((r, i) => {
          const rank = num(pick(r, ['rank'], i + 1));
          const val = pick(r, ['equity_cents', 'assets_cents', 'balance_cents'], null);
          const pnl = pick(r, ['pnl_cents', 'profit_cents'], null);
          const pct = pick(r, ['change_pct', 'pnl_pct', 'return_pct'], null);
          return `<div class="t118-rank-row">
            <span class="t118-rank-no ${rank <= 3 ? 'r' + rank : ''}">${rank}</span>
            ${badgeHtml({ name: pick(r, ['name', 'nickname', 'username'], '?'), code: pick(r, ['uid', 'user_id', 'name'], i), color: r.color }, 34)}
            <div class="grow"><div class="nm">${esc(pick(r, ['name', 'nickname', 'username'], '玩家'))}${r.is_me ? ' <span style="color:#f23645;font-size:11px">我</span>' : ''}</div>
            <div class="sub">${r.level ? 'Lv.' + esc(r.level) + ' · ' : ''}${pnl != null ? '累计盈亏 ' + fmtSignedMoney(pnl) : '模拟玩家'}</div></div>
            <div class="val"><b>${val != null ? fmtMoney(val) : esc(r.cash_range || '--')}</b>${pct != null ? `<small class="${cls(pct)}">${sign(pct)}${num(pct).toFixed(2)}%</small>` : (val == null ? '<small>现金未公开</small>' : '')}</div>
          </div>`;
        }).join('') : emptyHtml('暂无排行数据'));
    }).catch(e => { if (S.root && S.view === 'rank') body().innerHTML = emptyHtml(e.message || '排行榜加载失败', true); });
  }
  function viewAnnounce() {
    body().innerHTML = loadingHtml;
    api('/api/trade118/announce').then(d => {
      if (!S.root || S.view !== 'announce' || S.detail) return;
      const list = asList(d);
      body().innerHTML = list.length ? list.map(a => `
        <div class="t118-announce"><h4>${esc(pick(a, ['title'], '公告'))}</h4>
        <p>${esc(pick(a, ['content', 'body', 'text'], ''))}</p>
        <time>${esc(fmtTime(pick(a, ['created_at', 'time', 'published_at'], '')))}</time></div>`).join('')
        : emptyHtml('暂无公告');
    }).catch(e => { if (S.root && S.view === 'announce') body().innerHTML = emptyHtml(e.message || '公告加载失败', true); });
  }

  /* ---------- 弹窗 ---------- */
  function sheet(html) {
    closeSheet();
    const mask = document.createElement('div');
    mask.className = 't118-mask';
    mask.innerHTML = `<div class="t118-sheet">${html}</div>`;
    mask.addEventListener('click', e => { if (e.target === mask && !mask.dataset.lock) closeSheet(); });
    S.root.appendChild(mask);
    return mask;
  }
  function closeSheet() { const m = S.root && S.root.querySelector('.t118-mask'); if (m) m.remove(); }
  function showRiskModal() {
    const mask = sheet(`
      <h3>风险提示 · 模拟交易</h3>
      <div class="body">
        <p>本页面为<b>游戏模拟交易</b>，所有行情、资金、持仓与收益均为虚拟游戏积分，<b>不涉及任何真实金融产品、真实资金或真实证券/期货/外汇/加密资产交易</b>，不构成投资建议。</p>
        <p>模拟杠杆、强平、质押与空投均为游戏玩法演示，模拟盈亏不代表真实市场结果，请勿据此进行任何真实投资决策。</p>
        <p><b>${DISCLAIMER}</b></p>
        <label class="t118-check"><input type="checkbox" data-role="riskCheck"><span>我已阅读并理解：这是仅供娱乐的游戏模拟，非真实金融</span></label>
      </div>
      <div class="t118-sheet-actions">
        <button class="t118-btn gray" data-act="riskDecline">暂不进入</button>
        <button class="t118-btn solid" data-act="riskAccept" disabled>确认进入</button>
      </div>`);
    mask.dataset.lock = '1';
    mask.querySelector('[data-role="riskCheck"]').addEventListener('change', e => {
      mask.querySelector('[data-act="riskAccept"]').disabled = !e.target.checked;
    });
  }
  function confirmSheet(title, rows, btnText, danger) {
    return new Promise(resolve => {
      const mask = sheet(`
        <h3>${esc(title)}</h3>
        <div class="t118-confirm-kv">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
        <div class="t118-note">${DISCLAIMER}确认后按模拟盘规则结算。</div>
        <div class="t118-sheet-actions">
          <button class="t118-btn gray" data-act="cfCancel">取消</button>
          <button class="t118-btn solid ${danger === 'green' ? 'green' : ''}" data-act="cfOk">${esc(btnText)}</button>
        </div>`);
      mask.querySelector('[data-act="cfCancel"]').onclick = () => { closeSheet(); resolve(false); };
      mask.querySelector('[data-act="cfOk"]').onclick = () => { closeSheet(); resolve(true); };
    });
  }

  /* ---------- 动作 ---------- */
  /* v1.23.17 列表每行「买」直接弹下单面板：数量/金额/支付密码平台键盘/二次确认防误触 */
  async function quickBuyPanel(code) {
    const it = (S.items || []).find(x => x.code === code) || { code, name: code, price: 0 };
    const price = num(it.price);
    const mask = sheet(`<div class="quick-buy1247"><h3>买入 ${esc(it.name || code)}（${esc(code)}）</h3>
      <div class="b-meta">现价 ${fmtPrice(price)} · 模拟盘，确认后按市价结算</div>
      <div class="qb-row"><label>数量</label><input data-qb="qty" type="number" min="1" step="1" value="100" inputmode="numeric"></div>
      <div class="qb-row"><label>金额</label><input data-qb="amt" type="text" readonly value="${fmtMoney(price * 100 * 100)}"></div>
      <div class="qb-row"><label>支付密码</label><input data-qb="pw" type="password" placeholder="6 位支付密码" autocomplete="off"></div>
      <div class="t118-sheet-actions"><button class="t118-btn gray" data-qb="cancel">取消</button>
      <button class="t118-btn solid" data-qb="ok">确认买入</button></div></div>`);
    const qtyEl = mask.querySelector('[data-qb="qty"]'), amtEl = mask.querySelector('[data-qb="amt"]'), pwEl = mask.querySelector('[data-qb="pw"]');
    qtyEl.addEventListener('input', () => { amtEl.value = fmtMoney(price * Math.max(0, num(qtyEl.value)) * 100); });
    mask.querySelector('[data-qb="cancel"]').onclick = closeSheet;
    mask.querySelector('[data-qb="ok"]').onclick = async () => {
      const qty = num(qtyEl.value);
      if (!(qty > 0) || !Number.isInteger(qty)) return toast('数量须为正整数，差什么：整数股数；怎么补：改成 100 这类整数');
      if (!pwEl.value) return toast('请点支付密码框，用平台键盘输入 6 位支付密码');
      const ok = await confirmSheet('再次确认买入（防误触）', [['标的', `${it.name || code}（${code}）`], ['数量', String(qty)], ['预估金额', fmtMoney(price * qty * 100)]], '确认买入');
      if (!ok) return;
      try {
        const v = await api('/api/f22/security/verify-paypass', { method: 'POST', body: { payPassword: pwEl.value } });
        if (v && v.ok === false) throw new Error(v.msg || '支付密码不正确');
        const d = await api('/api/trade118/order', { method: 'POST', body: { code, side: 'long', type: 'market', qty, lev: 1, margin_mode: 'isolated', idem_key: 'qb1247-' + code + '-' + qty + '-' + Math.floor(Date.now() / 5000) } });
        toast(d.msg || d.message || '买入成功，持仓与流水已更新');
        await loadAccount(true); loadMarkets(true);
      } catch (e) { toast(e.message || '买入失败，差什么见提示，改完再试'); }
    };
  }
  async function submitOrder() {
    if (S.busy || !S.detail) return;
    const o = S.order, it = S.detail;
    const qty = num(o.qty);
    if (!(qty > 0)) return toast('请输入下单数量');
    if (o.type !== 'market' && !(num(o.price) > 0)) return toast(o.type === 'stop' ? '请输入触发价' : '请输入委托价');
    if (o.tp && !(num(o.tp) > 0)) return toast('止盈价不正确');
    if (o.sl && !(num(o.sl) > 0)) return toast('止损价不正确');
    if (o.trailingOn && !(num(o.trailingPct) > 0 && num(o.trailingPct) < 100)) return toast('追踪止盈回撤比例需在 0~100% 之间');
    if (o.trailingOn && o.trailingAct && !(num(o.trailingAct) > 0)) return toast('追踪止盈激活价不正确');
    if (o.icebergOn && !(num(o.icebergQty) > 0)) return toast('请输入冰山委托单片显示数量');
    if (o.icebergOn && num(o.icebergQty) >= qty) return toast('冰山单片数量须小于委托总数量');
    const px = o.type === 'market' ? num(it.price) : num(o.price);
    const ok = await confirmSheet('确认模拟下单', [
      ['标的', `${it.name || it.code}（${it.code}）`],
      ['方向', o.side === 'long' ? '做多 / 买入' : '做空 / 卖出'],
      ['类型', { market: '市价', limit: '限价', stop: '止损触发' }[o.type]],
      ['保证金模式', o.marginMode === 'cross' ? '全仓' : '逐仓'],
      ['价格', o.type === 'market' ? '市价（约 ' + fmtPrice(px) + '）' : fmtPrice(px)],
      ['数量', String(qty)],
      ['杠杆', o.lev + 'x'],
      ['预估保证金', fmtMoney(px * qty * 100 / o.lev)],
      ...(o.tp ? [['止盈价', fmtPrice(o.tp)]] : []),
      ...(o.sl ? [['止损价', fmtPrice(o.sl)]] : []),
      ...(o.trailingOn ? [['追踪止盈', `激活 ${o.trailingAct ? fmtPrice(o.trailingAct) : '现价'} · 回撤 ${num(o.trailingPct)}%`]] : []),
      ...(o.icebergOn ? [['冰山委托', `单片 ${num(o.icebergQty)}${o.icebergSlices ? ' · ' + Math.floor(num(o.icebergSlices)) + ' 片' : ''}`]] : []),
      ...(o.auctionOn ? [['集合竞价预埋', o.auctionSession === 'close' ? '收盘集合竞价' : '开盘集合竞价']] : []),
    ], '确认下单', o.side === 'short' ? 'green' : '');
    if (!ok) return;
    S.busy = true;
    try {
      const payload = { code: it.code, side: o.side, type: o.type, qty, lev: o.lev, margin_mode: o.marginMode };
      if (o.type !== 'market') payload.price = num(o.price);
      if (o.tp) payload.tp = num(o.tp);
      if (o.sl) payload.sl = num(o.sl);
      if (o.trailingOn) {
        payload.trailing_tp = { activation_price: num(o.trailingAct) || px, pct: num(o.trailingPct) };
        payload.trailing_tp_pct = num(o.trailingPct);
        payload.trailing_activation_price = num(o.trailingAct) || px;
        payload.trail_pct = num(o.trailingPct);
        payload.trail_activation = num(o.trailingAct) || px;
      }
      if (o.icebergOn) {
        payload.iceberg = { display_qty: num(o.icebergQty), slices: Math.floor(num(o.icebergSlices)) || undefined };
        payload.iceberg_display_qty = num(o.icebergQty);
        payload.display_qty = num(o.icebergQty);
      }
      if (o.auctionOn) {
        payload.auction = { session: o.auctionSession };
        payload.auction_session = o.auctionSession;
        payload.is_auction = true;
      }
      const d = await api('/api/trade118/order', { method: 'POST', body: payload });
      toast(d.msg || d.message || '模拟下单成功');
      await loadAccount(true);
      loadQuote(true);
    } catch (e) { toast(e.message || '下单失败'); }
    S.busy = false;
  }
  async function submitCombo() {
    if (S.busy || !S.detail) return;
    const c = S.combo, it = S.detail, price = num(it.price);
    if (!(num(c.qty) > 0)) return toast('请输入期权组合每腿数量');
    if (!(price > 0)) return toast('现价异常，稍后再试');
    if (c.strategy !== 'straddle' && !(num(c.offsetPct) > 0)) return toast('行权价间距须大于 0');
    const { strike, strike2, legs } = comboLegs(price);
    const strategyCn = { straddle: '跨式', spread: '价差', covered: '备兑' }[c.strategy];
    const legCn = l => `${l.side === 'long' ? '买入' : '卖出'}${l.option_type === 'call' ? '认购' : l.option_type === 'put' ? '认沽' : '标的'}`
      + (l.option_type === 'underlying' ? ' @现价' : ' 行权价 ' + fmtPrice(l.strike)) + ' × ' + num(c.qty);
    const ok = await confirmSheet('确认期权组合下单（模拟）', [
      ['标的', `${it.name || it.code}（${it.code}）`],
      ['策略', strategyCn],
      ...legs.map((l, i) => ['腿' + (i + 1), legCn(l)]),
      ['到期期限', c.expiryDays + ' 天'],
      ['现价', fmtPrice(price)],
    ], '确认组合下单');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/option/combo', {
        method: 'POST',
        body: {
          code: it.code, strategy: c.strategy,
          option_type: c.strategy === 'spread' ? c.optionType : undefined,
          direction: c.strategy === 'covered' ? undefined : c.direction,
          qty: num(c.qty), strike: +strike.toFixed(6), strike2: +strike2.toFixed(6),
          offset_pct: num(c.offsetPct), expiry_days: Math.floor(num(c.expiryDays)),
          margin_mode: S.order.marginMode, legs,
        },
      });
      toast(d.msg || d.message || '期权组合下单成功（模拟）');
      await loadAccount(true);
      loadQuote(true);
    } catch (e) { toast(friendlyErr(e, '期权组合')); }
    S.busy = false;
  }
  async function doTransfer() {
    if (S.busy) return;
    const amtEl = S.root.querySelector('[data-f="transferAmt"]');
    const pwEl = S.root.querySelector('[data-f="payPw"]');
    const cents = yuanToCents1274(amtEl && amtEl.value);
    if (!cents || cents === '0') return toast('请输入划转金额');
    const amt = Number(cents) / 100;
    if (!pwEl || !pwEl.value) return toast('请输入支付密码');
    const dir = S.transferDir || 'in';
    const ok = await confirmSheet('确认划转', [
      ['方向', dir === 'in' ? '钱包 → 模拟账户' : '模拟账户 → 钱包'],
      ['金额', fmtMoney(Math.round(amt * 100))],
    ], '确认划转');
    if (!ok) return;
    S.busy = true;
    try {
      const d = await api('/api/trade118/transfer', {
        method: 'POST',
        body: { dir, amount_cents: cents, pay_password: pwEl.value }, /* 字符串 BigInt，大额不溢出 */
      });
      toast(d.msg && d.msg !== 'ok' ? d.msg : (dir === 'in' ? '充值成功：保证金已到账，功能已解锁' : '划转成功：已转回钱包'));
      viewAssets();
    } catch (e) { toast(e.message || '划转失败'); }
    S.busy = false;
  }

  function onInput(e) {
    const f = e.target.dataset && e.target.dataset.f;
    if (e.target.dataset && e.target.dataset.role === 'search') {
      S.q = e.target.value.trim();
      clearTimeout(S.searchTimer);
      S.searchTimer = setTimeout(() => loadMarkets(), 320);
      return;
    }
    if (f === 'creditQty') { S.creditQty = e.target.value; return; }
    if (e.target.dataset && e.target.dataset.cf) { S.combo[e.target.dataset.cf] = e.target.value; return; }
    if (e.target.dataset && e.target.dataset.ammAmt !== undefined) { ammEstimate(Number(e.target.dataset.ammAmt)); return; }
    if (e.target.dataset && e.target.dataset.ieoAmt !== undefined) {
      const i = Number(e.target.dataset.ieoAmt), p = (S.ieo || [])[i];
      const est = S.root.querySelector(`[data-ieo-est="${i}"]`);
      const price = p ? num(pick(p, ['price', 'issue_price', 'subscribe_price'], 0)) : 0;
      if (est) est.value = price && num(e.target.value) > 0 ? fmtQty(num(e.target.value) / price) : '';
      return;
    }
    if (!f) return;
    if (f === 'lev') { S.order.lev = Math.max(1, Math.floor(num(e.target.value)) || 1); paintEstimate(); return; }
    if (['price', 'qty', 'tp', 'sl', 'trailingAct', 'trailingPct', 'icebergQty', 'icebergSlices'].includes(f)) {
      S.order[f] = e.target.value; paintEstimate();
    }
  }
  function onChange(e) {
    const adv = e.target.dataset && e.target.dataset.adv;
    if (adv) { S.order[adv] = !!e.target.checked; renderDetail(true); }
  }
  async function onClick(e) {
    const qb = e.target.closest && e.target.closest('[data-act="quickBuy"]');
    if (qb && S.root.contains(qb)) { e.preventDefault(); e.stopPropagation(); const row = qb.closest('[data-code]'); return quickBuyPanel(row && row.dataset.code); }
    const st = e.target.closest && e.target.closest('[data-act="stabToggle"]');
    if (st && S.root.contains(st)) { const wrap = st.closest('.stab1247-wrap'); const det = wrap && wrap.querySelector('[data-stab-detail]');
      if (det) { det.hidden = !det.hidden; st.setAttribute('aria-expanded', String(!det.hidden));
        const ar = st.querySelector('[data-stab-arrow]'); if (ar) ar.textContent = det.hidden ? '展开四家明细 ▾' : '收起明细 ▴'; } return; }
    const t = e.target.closest('button');
    if (!t || !S.root.contains(t)) return;
    const act = t.dataset.act;
    if (act === 'marginRecharge') return doMarginRecharge();
    if (act === 'marginBack') return closeTrade118();
    if (t.dataset.gateQuick) { const i = S.root.querySelector('[data-gate-amt]'); if (i) i.value = t.dataset.gateQuick; return; }
    if (act === 'back') {
      if (S.root.querySelector('.t118-mask')) return closeSheet();
      if (S.detail) return switchView('market');
      return closeTrade118();
    }
    if (act === 'retry') return S.detail ? loadQuote() : switchView(S.view);
    if (act === 'rankPrivacy') {
      const next = !S.rankPublic;
      return api('/api/trade118/rank/privacy', { method: 'POST', body: { rank_public: next } })
        .then(() => { S.rankPublic = next; toast(next ? '已公开你的现金精确值' : '已隐藏你的现金精确值（他人只见脱敏区间）'); viewRank(); })
        .catch(e => toast(e.message || '设置失败，请重试'));
    }
    if (act === 'riskAccept') { localStorage.setItem(RISK_KEY, String(Date.now())); return closeSheet(); }
    if (act === 'riskDecline') return closeTrade118();
    if (act === 'moreTabs') { const m = document.createElement('div'); m.className='more-menu1246'; m.style.cssText='position:fixed;inset:auto 12px auto auto;top:120px;z-index:1200;background:var(--surface,#fff);border:1px solid var(--line,#ddd);border-radius:14px;padding:8px;box-shadow:0 12px 32px rgba(0,0,0,.18)';
      m.innerHTML = [['amm','流动池'],['ieo','IEO申购'],['announce','公告']].map(([v,n])=>`<button data-view="${v}" style="display:block;width:100%;padding:10px 18px;text-align:left;background:none;border:0">${n}</button>`).join('');
      m.onclick = ev => { const b=ev.target.closest('[data-view]'); m.remove(); if(b) switchView(b.dataset.view); };
      document.body.appendChild(m); setTimeout(()=>document.addEventListener('click',()=>m.remove(),{once:true}),0); return; }
    if (t.dataset.view) return switchView(t.dataset.view);
    if (t.dataset.market) {
      S.market = t.dataset.market;
      S.root.querySelectorAll('.t118-cat').forEach(c => c.classList.toggle('on', c === t));
      return loadMarkets();
    }
    if (t.dataset.code) return openDetail(t.dataset.code);
    if (t.dataset.chart) { S.chartMode = t.dataset.chart; return renderDetail(true); }
    if (t.dataset.period) {
      if (S.period !== t.dataset.period) { S.period = t.dataset.period; S.chartMode = 'k'; loadQuote(); }
      return;
    }
    if (t.dataset.indicator) {
      if (S.indicator !== t.dataset.indicator) { S.indicator = t.dataset.indicator; loadQuote(true); }
      return;
    }
    if (t.dataset.side) { S.order.side = t.dataset.side; return renderDetail(true); }
    if (t.dataset.otype) { S.order.type = t.dataset.otype; return renderDetail(true); }
    if (t.dataset.marginMode) { S.order.marginMode = t.dataset.marginMode; return renderDetail(true); }
    if (t.dataset.auctionSession) { S.order.auctionSession = t.dataset.auctionSession; return renderDetail(true); }
    if (t.dataset.comboStrategy) { S.combo.strategy = t.dataset.comboStrategy; return renderDetail(true); }
    if (t.dataset.comboDir) { S.combo.direction = t.dataset.comboDir; return renderDetail(true); }
    if (t.dataset.comboType) { S.combo.optionType = t.dataset.comboType; return renderDetail(true); }
    if (t.dataset.comboExpiry) { S.combo.expiryDays = t.dataset.comboExpiry; return renderDetail(true); }
    if (act === 'creditOpen') return creditOpen();
    if (act === 'creditShort') return creditShort();
    if (act === 'creditRetry') return loadCredit();
    if (t.dataset.coverPos !== undefined && t.dataset.coverPos !== '') return creditCover(t.dataset.coverPos);
    if (act === 'submitCombo') return submitCombo();
    if (t.dataset.ammDir) {
      const [i, dir] = t.dataset.ammDir.split(':');
      S.ammDir = S.ammDir || {}; S.ammDir[i] = dir;
      S.root.querySelectorAll(`[data-amm-dir^="${i}:"]`).forEach(b => b.classList.toggle('on', b === t));
      ammEstimate(Number(i));
      return;
    }
    if (t.dataset.ammSwap !== undefined) return ammAction('swap', Number(t.dataset.ammSwap));
    if (t.dataset.ammAdd !== undefined) return ammAction('add', Number(t.dataset.ammAdd));
    if (t.dataset.ammRemove !== undefined) return ammAction('remove', Number(t.dataset.ammRemove));
    if (t.dataset.ieoSub !== undefined) return ieoSubscribe(Number(t.dataset.ieoSub));
    if (t.dataset.sharePos !== undefined) {
      const p = (S.positions || [])[Number(t.dataset.sharePos)];
      if (p) openShareSheet(shareDataFromPosition(p));
      return;
    }
    if (act === 'shareAssets') return openShareSheet(shareDataFromAssets());
    if (t.dataset.shareAct) {
      const a = t.dataset.shareAct;
      if (a === 'chat') return sharePickChat();
      if (a === 'moment') return shareToMoment();
      if (a === 'copy') {
        const ok = S.share && await copyText(S.share.text);
        toast(ok ? '晒单文本已复制' : '复制失败，请长按文本手动复制');
        return;
      }
      if (a === 'save' && S.share) {
        const aEl = document.createElement('a');
        aEl.href = S.share.canvas.toDataURL('image/png');
        aEl.download = 'trade118-share.png';
        aEl.click();
        toast('晒单图片已保存');
        return;
      }
      return;
    }
    if (t.dataset.step) {
      const cur = num(S.order.qty);
      const step = cur >= 100 ? 10 : cur >= 10 ? 1 : 0.1;
      S.order.qty = String(Math.max(0, +(cur + step * num(t.dataset.step)).toFixed(4)));
      return renderDetail(true);
    }
    if (t.dataset.qty) {
      if (t.dataset.qty === 'max') {
        const cash = S.account ? num(S.account.cash_cents) / 100 : 0;
        const px = num(S.detail && S.detail.price);
        if (!cash || !px) return toast('可用资金或价格不足，无法估算');
        S.order.qty = String(Math.floor(cash * S.order.lev / px * 10000) / 10000);
      } else S.order.qty = t.dataset.qty;
      return renderDetail(true);
    }
    if (act === 'submitOrder') return submitOrder();
    if (act === 'stake') {
      if (S.busy || !S.detail) return;
      const qty = num(S.root.querySelector('[data-f="stakeQty"]').value);
      const days = Math.floor(num(S.root.querySelector('[data-f="stakeDays"]').value));
      if (!(qty > 0)) return toast('请输入质押数量');
      if (!(days >= 1)) return toast('锁定期至少 1 天');
      const ok = await confirmSheet('确认模拟质押', [
        ['标的', `${S.detail.name || S.detail.code}（${S.detail.code}）`],
        ['数量', String(qty)], ['锁定期', days + ' 天'],
      ], '确认质押');
      if (!ok) return;
      S.busy = true;
      try {
        const d = await api('/api/trade118/stake', { method: 'POST', body: { code: S.detail.code, qty, days } });
        toast(d.msg || d.message || '质押成功（模拟）');
        loadAccount(true);
      } catch (err) { toast(err.message || '质押失败'); }
      S.busy = false;
      return;
    }
    if (t.dataset.closePos !== undefined && t.dataset.closePos !== '') {
      if (S.busy) return;
      const ok = await confirmSheet('确认平仓', [['方式', '市价平仓（模拟）']], '确认平仓');
      if (!ok) return;
      S.busy = true;
      try {
        const d = await api('/api/trade118/close', { method: 'POST', body: { position_id: isNaN(+t.dataset.closePos) ? t.dataset.closePos : +t.dataset.closePos } });
        toast(d.msg || d.message || '平仓成功');
        viewPositions();
      } catch (err) { toast(err.message || '平仓失败'); }
      S.busy = false;
      return;
    }
    if (t.dataset.cancelOrder !== undefined && t.dataset.cancelOrder !== '') {
      if (S.busy) return;
      S.busy = true;
      try {
        const d = await api('/api/trade118/cancel', { method: 'POST', body: { order_id: isNaN(+t.dataset.cancelOrder) ? t.dataset.cancelOrder : +t.dataset.cancelOrder } });
        toast(d.msg || d.message || '已撤销委托');
        viewOrders();
      } catch (err) { toast(err.message || '撤单失败'); }
      S.busy = false;
      return;
    }
    if (t.dataset.tdir) {
      S.transferDir = t.dataset.tdir;
      S.root.querySelectorAll('[data-tdir]').forEach(b => b.classList.toggle('on', b === t));
      return;
    }
    if (t.dataset.tamt) {
      const el = S.root.querySelector('[data-f="transferAmt"]');
      if (el) el.value = t.dataset.tamt;
      return;
    }
    if (act === 'transfer') return doTransfer();
    if (act === 'airdrop') {
      if (S.busy) return;
      S.busy = true; t.disabled = true;
      try {
        const d = await api('/api/trade118/airdrop/claim', { method: 'POST', body: {} });
        toast(d.msg || d.message || '空投领取成功（模拟）');
        viewAssets();
      } catch (err) { toast(err.message || '暂无可领取的空投'); t.disabled = false; }
      S.busy = false;
    }
  }

  window.openTrade118 = openTrade118;
  window.closeTrade118 = closeTrade118;
})();
