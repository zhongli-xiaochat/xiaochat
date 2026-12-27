/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 炒股页（真实炒股软件式排版：自选/行情/个股三层，红涨绿跌）+ 聊天新功能入口 + 金融玩法入口
   K 线口径：服务端引擎 candlesTF —— OHLC 由行情引擎同一 priceAt 函数采样聚合，与实时价严格同源；
   量柱为引擎派生量（前端标注「引擎量」）。后台可控口径不变：stock_bias 参数只对整只股/全板块生效，绝不针对个人。 */
(function () {
  const Y = c => { const v = Number(c || 0) / 100, a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e12) return s + '¥' + (a / 1e12).toFixed(2) + '万亿';
    if (a >= 1e8) return s + '¥' + (a / 1e8).toFixed(2) + '亿';
    if (a >= 1e6) return s + '¥' + (a / 1e4).toFixed(1) + '万';
    return s + '¥' + a.toFixed(2); }; /* v1.21.3 大额万/亿/万亿格式化防溢出，股价小额保持精确 */
  const PC = p => `<span style="color:${p >= 0 ? '#e60012' : '#00a651'}; font-weight:700;">${p >= 0 ? '▲ +' : '▼ '}${p.toFixed(2)}%</span>`;
  let stockTab = { market: '', sector: '', q: '', page: 1, sort: '', multi: false, selected: new Set(), loading: false, done: false };
  let curStockKey = '', curTf = 'day';
  /* (v1.16 股票性能) 请求序号防串话（快速切页/切周期旧响应丢弃）+ 分层缓存：
     自选 15s、榜单 20s、K线按周期 TTL（见 KLINE_TTL116）、上限封顶防内存涨。
     详情/交易取价永不走缓存；列表实时更新只 patch 价格文本不重建 DOM。 */
  const P116 = window.XCPerf116 || null;
  let stkHomeSeq = 0, stkListSeq = 0, stkDetailSeq = 0, klineSeq = 0, stkTradesSeq = 0;
  let watchCache116 = { at: 0, list: null };
  let stkBootList = null, stkBootPnl = null; // bootstrap 首屏种子（list 第一页/pnl 摘要），用后即清
  async function watchCached116(force) {
    if (!force && watchCache116.list && Date.now() - watchCache116.at < 15000) return watchCache116.list;
    const w = await api('/api/stock/watch').catch(() => null);
    if (w) watchCache116 = { at: Date.now(), list: w };
    return w || watchCache116.list || [];
  }
  const klineCache116 = P116 ? P116.lru(40) : null;
  const KLINE_TTL116 = { min: 15000, '5m': 30000, '15m': 60000, '60m': 120000, day: 600000, week: 600000, month: 600000 };
  let boardsCache116 = { at: 0, market: null, html: '' };
  let stkListPoll116 = null, stkDetailPoll116 = null;
  function stopStkPolls116() {
    if (stkListPoll116) { stkListPoll116.stop(); stkListPoll116 = null; }
    if (stkDetailPoll116) { stkDetailPoll116.stop(); stkDetailPoll116 = null; }
  }
  window.__xcBundleReady1297 = true; window.loadStockHome = loadStockHome;
  const _sn = switchNav;
  switchNav = function (nav) {
    _sn(nav);
    const sp = $('pageStock');
    if (nav === 'stock') { sp.classList.remove('hidden'); loadStockHome(); }
    else { sp.classList.add('hidden'); stopStkPolls116(); stkHomeSeq++; stkDetailSeq++; } // (v1.16) 离开股票页停订阅/作废在途渲染
    document.querySelectorAll('#wxTabs button').forEach(b => { if (b.dataset.wx === 'stock') b.classList.toggle('active', nav === 'stock'); });
  };
  if (typeof currentNav !== 'undefined' && currentNav === 'stock') { try { loadStockHome(); } catch (e) {} } /* fix1297 bundle后到自愈 */
  function poolBannerHtml(ov) {
    if (sessionStorage.getItem('xc_pool_closed') === '1') return '';
    /* 金池/种子是信息横幅：它的 ✕ 只关横幅本身（本轮定死：✕ 只关它所在的那一层，不再误关整页） */
    return `<div class="pool-banner" id="poolBanner"><span>${ic20('chart', 14)} 金池 ${Y(ov.pool_cents)} · 本周算法种子 ${ov.week_seed} · 行情由服务器统一生成，全站同价</span><button type="button" class="pool-x" title="关闭这条提示" onclick="closePoolBanner()">✕</button></div>`;
  }
  window.closePoolBanner = () => { sessionStorage.setItem('xc_pool_closed', '1'); const b = $('poolBanner'); if (b) b.remove(); };
  /* (21) 同花顺风重设计：大盘概览（站内模拟指数）+ 自选/行情 + 持仓/成交分视图，玻璃行、等宽数字、红涨绿跌 */
  let stockView = 'market';
  window.stockFocusSearch = () => { stockView = 'market'; const q = $('stockQ'); if (q) { q.scrollIntoView({ behavior: 'smooth', block: 'center' }); q.focus(); } else { const pg = $('pageStock'); if (pg) pg.scrollTop = 0; } };
  window.setStockView = v => {
    stockView = v;
    document.querySelectorAll('.stk-vtabs button').forEach(b => b.classList.toggle('on', b.dataset.sv === v));
    const m = $('stkViewMarket'), h = $('stkViewHold'), t = $('stkViewTrades');
    if (m) m.classList.toggle('hidden', v !== 'market');
    if (h) h.classList.toggle('hidden', v !== 'hold');
    if (t) t.classList.toggle('hidden', v !== 'trades');
    if (v === 'trades') loadStockTrades21();
  };
  async function loadStockTrades21() {
    const box = $('stkViewTrades'); if (!box) return;
    const my = ++stkTradesSeq;
    const list = await api('/api/stock/trades').catch(() => []);
    if (my !== stkTradesSeq || !$('stkViewTrades')) return;
    box.innerHTML = `<div class="stk-sec"><div class="stk-sec-t">成交记录</div>
      ${(list || []).map(t => `<div class="board-item stk-row"><span><b style="color:${t.side === 'buy' ? '#e60012' : t.side === 'sell' ? '#00a651' : '#b45309'};">${t.side === 'buy' ? '买入' : t.side === 'sell' ? '卖出' : '强平'}</b> <b>${esc(t.code_key)}</b> <span class="b-meta">${t.shares}股 @ ${Y(t.price_cents)}${t.leverage > 1 ? ' · ' + t.leverage + '倍' : ''}</span><div class="b-meta">${new Date(t.created_at).toLocaleString('zh-CN')}${t.note ? ' · ' + esc(t.note) : ''}</div></span><span style="text-align:right;" class="stk-num">${Y((t.amount_cents || 0))}${t.pnl_cents ? `<div class="b-meta">盈亏 <b style="color:${t.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${t.pnl_cents >= 0 ? '+' : ''}${Y(t.pnl_cents)}</b></div>` : ''}</span></div>`).join('') || '<div class="empty-tip">暂无成交记录</div>'}</div>`;
  }
  async function indicesHtml21() {
    const d = await api('/api/stock/indices').catch(() => null);
    return indicesHtmlFrom21(d);
  }
  function indicesHtmlFrom21(d) {
    if (!d || !d.indices) return '';
    return `<div class="stk-idx21">${d.indices.map(ix => `<div class="stk-idx-card21">
      <div class="stk-idx-name21">${esc(ix.name)}</div>
      <div class="stk-idx-level21 stk-num" style="color:${ix.change_pct >= 0 ? '#e60012' : '#00a651'};">${ix.level.toFixed(2)}</div>
      <div class="stk-idx-chg21 stk-num" style="color:${ix.change_pct >= 0 ? '#e60012' : '#00a651'};">${ix.change_pct >= 0 ? '+' : ''}${ix.change_pts.toFixed(2)} ${ix.change_pct >= 0 ? '+' : ''}${ix.change_pct.toFixed(2)}%</div>
      </div>`).join('')}</div><div class="b-meta" style="margin:2px 2px 8px;">${esc(d.note || '站内模拟指数')}</div>`;
  }
  async function loadStockHome() {
    /* 首屏单请求 bootstrap（overview+watch+indices+pnl摘要+list第一页）：
       旧版首屏十余请求并行撞账号限流 429 白屏刷屏。bootstrap 失败（旧服务端/
       网络异常）回退旧并行拉法。序号防快速切页串话；进 App 不预加载股票。 */
    const my = ++stkHomeSeq;
    stkBootList = null; stkBootPnl = null;
    const boot = await api(`/api/stock/bootstrap?market=${stockTab.market === 'WATCH' ? '' : stockTab.market}&sector=${encodeURIComponent(stockTab.sector)}&q=${encodeURIComponent(stockTab.q)}&sort=${stockTab.sort}&size=20`).catch(() => null);
    if (my !== stkHomeSeq) return;
    let ov, watch, idxHtml;
    if (boot && boot.overview) {
      ov = boot.overview; watch = boot.watch || [];
      idxHtml = indicesHtmlFrom21(boot.indices);
      stkBootList = stockTab.market === 'WATCH' ? null : (boot.list || null);
      stkBootPnl = boot.pnl || null;
      watchCache116 = { at: Date.now(), list: watch };
    } else {
      [ov, watch, idxHtml] = await Promise.all([
        api('/api/stock/overview').catch(() => null),
        watchCached116(),
        indicesHtml21(),
      ]);
    }
    if (my !== stkHomeSeq) return;
    if (!ov) { const el0 = $('stockMain'); if (el0 && !el0.innerHTML) el0.innerHTML = '<div class="empty-tip">行情加载失败（网络异常）<br><button type="button" class="ghost small" style="margin-top:8px;" onclick="loadStockHome116()">重试</button></div>'; return; }
    if (stkDetailPoll116) { stkDetailPoll116.stop(); stkDetailPoll116 = null; }
    $('stockDetail').classList.add('hidden');
    $('stockMain').classList.remove('hidden');
    const el = $('stockMain');
    const watchHtml = `<div class="stk-sec"><div class="stk-sec-t">我的自选</div>
      ${(watch || []).map(q => `<div class="board-item stk-row" data-xcarg1="${esc(q.key)}" onclick="openStockDetail(this.dataset.xcarg1)"><div class="stk-main"><div class="stk-name-line"><b class="stk-name">${esc(q.name)}</b><span class="b-meta stk-code">${q.code}</span></div></div><div class="stk-side stk-num"><div class="stk-px116">${Y(q.price_cents)}</div><div class="stk-pc116">${PC(q.change_pct)}</div></div></div>`).join('') || '<div class="empty-tip">还没有自选，去行情里点开个股加自选</div>'}</div>`;
    const holdHtml = `<div class="stk-sec"><div class="stk-sec-t">我的持仓</div>
      ${(ov.holdings || []).map(h => { const _cost38 = h.avg_cost_cents * h.shares; const _pct38 = _cost38 > 0 ? h.pnl_cents / _cost38 * 100 : 0; return `<div class="board-item stk-row" data-xcarg1="${esc(h.code_key)}" onclick="openStockDetail(this.dataset.xcarg1)"><div class="stk-main"><div class="stk-name-line"><b class="stk-name">${esc(h.name)}</b></div><div class="b-meta stk-meta-line">${h.shares}股${h.leverage > 1 ? ' · ' + h.leverage + '倍杠杆' : ''} · 成本 <span class="stk-num">${Y(h.avg_cost_cents)}</span> · 现价 <span class="stk-num">${Y(h.price_cents)}</span> · 市值 <span class="stk-num">${Y(h.value_cents)}</span>${h.sellable != null && h.sellable < h.shares ? ` · 今日可卖 <span class="stk-num">${h.sellable}</span> · 今日买入 ${h.today_bought != null ? h.today_bought : h.shares - h.sellable} 股次日可卖（T+1）` : (h.t_plus ? ' · T+1 当日买入次日可卖' : ' · T+0 当日可卖')}</div></div><div class="stk-side">${PC(h.change_pct)}<div class="b-meta">盈亏 <b class="stk-num" style="color:${h.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${h.pnl_cents >= 0 ? '+' : ''}${Y(h.pnl_cents)}（${_pct38 >= 0 ? '+' : ''}${_pct38.toFixed(2)}%）</b></div><button class="ghost small" data-xcarg1="${esc(h.code_key)}" onclick="event.stopPropagation();setTpSl27(this.dataset.xcarg1)">止盈止损</button></div></div>`; }).join('') || '<div class="empty-tip">暂无持仓，去行情里挑一只</div>'}</div>`;
    const tabsHtml = ov.account ? `<div class="stk-vtabs">${[['market', '行情'], ['hold', '持仓'], ['trades', '成交记录']].map(([v, lb]) => `<button data-sv="${v}" class="${stockView === v ? 'on' : ''}" data-xcarg1="${esc(v)}" onclick="setStockView(this.dataset.xcarg1)">${lb}</button>`).join('')}</div>` : '';
    if (!ov.account) {
      el.innerHTML = idxHtml + poolBannerHtml(ov) + `<div class="board-item stk-open92"><h3>开通交易账户</h3><div class="sub">首存 ≥ ¥1000 · 杠杆 1–10 倍 · 浮亏 80% 强平</div>
        <div class="grid"><div class="field"><label>首存金额（元）</label><input id="soAmt" type="number" value="1000"></div>
        <div class="field"><label>支付密码</label><input id="soPw" type="password" maxlength="6"></div></div>
        <div class="acts"><button class="primary" id="soGo">开户并入金</button><button class="ghost" onclick="openLoanF5()">申请贷款</button></div>
        <details><summary>交易规则</summary><div>${esc(ov.rule)}</div></details></div>
        ${watchHtml}<div id="stockListBox"></div>`;
      bindPinField($('soPw'), '炒股开户 · 支付密码');
      $('soGo').onclick = async () => {
        const r = await api('/api/stock/open', { method: 'POST', body: { amount_cents: Math.round(Number($('soAmt').value) * 100), pay_password: $('soPw').value, idem_key: 'open-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10) } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { toast('开户成功'); loadStockHome(); }
      };
    } else {
      const a = ov.account;
      const mg = ov.margin || {};
      el.innerHTML = idxHtml + poolBannerHtml(ov) + `<div class="board-item stk-acct">
        <span>总资产 <b class="stk-num" style="font-size:17px;">${Y(ov.equity_cents)}</b></span><span>可用保证金现金 <span class="stk-num">${Y(a.cash_cents)}</span></span>
        <span class="b-meta">保证金占用 <span class="stk-num">${Y(mg.occupied_cents || 0)}</span> · 浮盈亏 <span class="stk-num">${(mg.floating_pnl_cents || 0) >= 0 ? '+' : ''}${Y(mg.floating_pnl_cents || 0)}</span> · 强平线 浮亏达保证金 ${((mg.maint_bp || 8000) / 100).toFixed(0)}%（50%/70% 预警）</span>
        <span class="b-meta">${esc(ov.rule || '')}</span>
        ${a.debt_cents > 0 ? `<span style="color:#e60012;">负余额 ${Y(a.debt_cents)}（已冻结）<button class="ghost small" onclick="repayStockDebt()">还款解冻</button></span>` : ''}
        <span><button class="ghost small" onclick="stockCash(1)">入金</button> <button class="ghost small" onclick="stockCash(-1)">出金</button></span>
        <span><button class="ghost small" onclick="openStockOrders27()">我的委托</button> <button class="ghost small" onclick="openShorts27()">做空</button> <button class="ghost small" onclick="openIpos27()">打新</button> <button class="ghost small" onclick="openBots27()">AI 机器人</button></span></div>
      <div id="stkPnlCard38"></div>
      ${tabsHtml}
      <div id="stkViewMarket" class="${stockView === 'market' ? '' : 'hidden'}">${watchHtml}<div id="stockListBox"></div></div>
      <div id="stkViewHold" class="${stockView === 'hold' ? '' : 'hidden'}">${holdHtml}</div>
      <div id="stkViewTrades" class="${stockView === 'trades' ? '' : 'hidden'}"></div>`;
      if (stockView === 'trades') loadStockTrades21();
      if (P116) P116.idle(() => { if (my === stkHomeSeq) loadPnlCard38(); }, 1500); else loadPnlCard38();
    }
    const seedList = stkBootList; stkBootList = null;
    loadStockList(watch, seedList);
    startStkListPoll116();
  }
  /* 行情列表轻量实时更新：仅前台+股票页可见+行情视图时，每 5 秒
     拉当前筛选第一页，只 patch 已渲染行的价格/涨跌文本（不重建列表、
     不打断滚动/多选）；离开页面/切后台自动停（visiblePoll + switchNav）。 */
  function startStkListPoll116() {
    if (!P116 || stkListPoll116) return;
    stkListPoll116 = P116.visiblePoll(async () => {
      const pg = $('pageStock');
      if (!pg || pg.classList.contains('hidden') || stockView !== 'market') return;
      if (!$('stockMain') || $('stockMain').classList.contains('hidden')) return;
      if (stockTab.market === 'WATCH') return;
      const d = await api(`/api/stock/list?market=${stockTab.market}&sector=${encodeURIComponent(stockTab.sector)}&q=${encodeURIComponent(stockTab.q)}&page=1&size=20&sort=${stockTab.sort}`).catch(() => null);
      if (!d || !d.items) return;
      if (d.gold && $('stkGold27')) $('stkGold27').innerHTML = `${Y(d.gold.price_cents)}/克 ${PC(d.gold.change_pct)}`;
      const rows = {};
      document.querySelectorAll('#stkRows27 .stk-row27').forEach(r => { rows[r.dataset.skey] = r; });
      d.items.forEach(q => {
        const row = rows[q.market + ':' + q.code]; if (!row) return;
        const px = row.querySelector('.stk-px116'), pc = row.querySelector('.stk-pc116'), vv = row.querySelector('.stk-vol116');
        if (px) px.textContent = Y(q.price_cents);
        if (pc) pc.innerHTML = PC(q.change_pct);
        if (vv) vv.textContent = stkVolText27(q);
      });
    }, 5000);
  }
  window.loadStockHome116 = () => loadStockHome();
  /* (38·AB) 盈亏总览卡 + 盈亏分析视图：全部取自 /api/stock/pnl 真实账本；涨红 #e60012、跌绿 #00a651；数字 stk-num 等宽对齐 */
  const pnlCol38 = v => v >= 0 ? '#e60012' : '#00a651';
  const pnlSign38 = v => (v >= 0 ? '+' : '') + Y(v);
  async function loadPnlCard38() {
    const box = $('stkPnlCard38'); if (!box) return;
    const seed = stkBootPnl; stkBootPnl = null; // bootstrap 带的 pnl 摘要直接渲染，不再单独请求
    const d = seed || await api('/api/stock/pnl').catch(() => null);
    if (!d) { box.innerHTML = ''; return; }
    const wr = d.win_rate;
    box.innerHTML = `<div class="board-item pnl38-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
        <span><div class="b-meta">总盈亏（浮动 + 已实现）</div>
        <div class="stk-num pnl38-big" style="color:${pnlCol38(d.total_cents)};">${pnlSign38(d.total_cents)}</div>
        <div class="b-meta stk-num">浮动 ${pnlSign38(d.floating_cents)} · 已实现 ${pnlSign38(d.realized_cents)}</div></span>
        <span style="text-align:right;"><div class="b-meta">今日盈亏</div>
        <div class="stk-num" style="font-size:17px;font-weight:800;color:${pnlCol38(d.today_cents)};">${pnlSign38(d.today_cents)}</div>
        <div class="b-meta stk-num">胜率 ${wr.total ? wr.pct.toFixed(2) + '%（' + wr.wins + '/' + wr.total + ' 笔）' : '暂无卖出'}</div></span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px;">
        <span class="b-meta">${d.dividends_cents ? '累计分红 ' + Y(d.dividends_cents) + '（已入现金，不计入总盈亏）' : ''}${d.interest_accrued_cents ? ' · 杠杆应计利息 ' + Y(d.interest_accrued_cents) + '（卖出时扣）' : ''}</span>
        <button class="ghost small" onclick="openPnlAnalysis38()">盈亏分析</button>
      </div></div>`;
  }
  function pnlLineSvg38(curve) {
    const W = 360, H = 150, PL = 46, PR = 46, PT = 8, PB = 18;
    const pts = (curve || []).slice(-30);
    if (!pts.length) return '<div class="empty-tip">暂无曲线数据</div>';
    const aVals = pts.map(p => p.total_assets_cents), pVals = pts.map(p => p.cum_pnl_cents);
    const aMin = Math.min(...aVals), aMax = Math.max(...aVals), pMin = Math.min(...pVals), pMax = Math.max(...pVals);
    const yA = v => PT + (aMax === aMin ? 0.5 : (aMax - v) / (aMax - aMin)) * (H - PT - PB);
    const yP = v => PT + (pMax === pMin ? 0.5 : (pMax - v) / (pMax - pMin)) * (H - PT - PB);
    const x = i => PL + (pts.length === 1 ? 0.5 : i / (pts.length - 1)) * (W - PL - PR);
    const line = (vals, yf) => vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + yf(v).toFixed(1)).join(' ');
    const yk = v => '¥' + (v / 100).toFixed(0);
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" aria-label="近30天总资产与累计盈亏走势">
      <line x1="${PL}" y1="${PT}" x2="${PL}" y2="${H - PB}" stroke="var(--border)" stroke-width="1"/>
      <line x1="${PL}" y1="${H - PB}" x2="${W - PR}" y2="${H - PB}" stroke="var(--border)" stroke-width="1"/>
      <text x="4" y="${yA(aMax) + 3}" font-size="9" fill="#888">${yk(aMax)}</text>
      <text x="4" y="${yA(aMin) + 3}" font-size="9" fill="#888">${yk(aMin)}</text>
      <text x="${W - 4}" y="${yP(pMax) + 3}" font-size="9" fill="#888" text-anchor="end">${yk(pMax)}</text>
      <text x="${W - 4}" y="${yP(pMin) + 3}" font-size="9" fill="#888" text-anchor="end">${yk(pMin)}</text>
      <text x="${PL}" y="${H - 4}" font-size="9" fill="#888">${esc(pts[0].date.slice(5))}</text>
      <text x="${W - PR}" y="${H - 4}" font-size="9" fill="#888" text-anchor="end">${esc(pts[pts.length - 1].date.slice(5))}</text>
      <path d="${line(aVals, yA)}" fill="none" stroke="#0071e3" stroke-width="2"/>
      <path d="${line(pVals, yP)}" fill="none" stroke="${pnlCol38(pVals[pVals.length - 1])}" stroke-width="2"/>
      <circle cx="${x(pts.length - 1)}" cy="${yA(aVals[aVals.length - 1])}" r="3" fill="#0071e3"/>
      <circle cx="${x(pts.length - 1)}" cy="${yP(pVals[pVals.length - 1])}" r="3" fill="${pnlCol38(pVals[pVals.length - 1])}"/>
    </svg>
    <div class="b-meta" style="display:flex;gap:14px;"><span><i style="display:inline-block;width:14px;height:3px;background:#0071e3;vertical-align:middle;"></i> 总资产（左轴）</span><span><i style="display:inline-block;width:14px;height:3px;background:${pnlCol38(pVals[pVals.length - 1])};vertical-align:middle;"></i> 累计盈亏（右轴）</span></div>`;
  }
  function pnlBarsSvg38(perStock) {
    const rows = (perStock || []).slice(0, 12);
    if (!rows.length) return '<div class="empty-tip">暂无单股盈亏</div>';
    const max = Math.max(...rows.map(r => Math.abs(r.total_cents)), 1);
    return rows.map(r => `<div style="display:grid;grid-template-columns:74px 1fr 76px;gap:8px;align-items:center;padding:3px 0;font-size:13px;">
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.name)}</span>
      <span style="height:14px;background:var(--panel2);border-radius:4px;overflow:hidden;"><span style="display:block;height:100%;width:${Math.max(2, Math.abs(r.total_cents) / max * 100).toFixed(1)}%;background:${pnlCol38(r.total_cents)};"></span></span>
      <span class="stk-num" style="text-align:right;color:${pnlCol38(r.total_cents)};font-weight:700;">${pnlSign38(r.total_cents)}</span></div>`).join('');
  }
  function pnlMonthSvg38(monthly) {
    const rows = (monthly || []).filter(m => m.trades > 0 || m.realized_cents !== 0);
    const show = (monthly || []).slice(-6);
    const data = rows.length ? show : show;
    if (!data.length) return '<div class="empty-tip">近 6 个月暂无已实现盈亏</div>';
    const max = Math.max(...data.map(m => Math.abs(m.realized_cents)), 1);
    return `<div style="display:flex;align-items:flex-end;gap:10px;height:110px;padding-top:6px;">${data.map(m => {
      const h = Math.max(3, Math.abs(m.realized_cents) / max * 78);
      return `<div style="flex:1;text-align:center;"><div class="stk-num" style="font-size:11px;color:${pnlCol38(m.realized_cents)};">${m.realized_cents ? (m.realized_cents >= 0 ? '+' : '') + (m.realized_cents / 100).toFixed(0) : '0'}</div>
      <div style="height:${h.toFixed(0)}px;background:${pnlCol38(m.realized_cents)};border-radius:4px 4px 0 0;"></div>
      <div class="b-meta" style="margin-top:2px;">${esc(m.month.slice(5))}月</div></div>`; }).join('')}</div>`;
  }
  window.openPnlAnalysis38 = async () => {
    const d = await api('/api/stock/pnl').catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    const wr = d.win_rate;
    openModal(`<h3>盈亏分析</h3>
      <div class="board-item pnl38-card"><div class="b-meta">总盈亏</div>
      <div class="stk-num pnl38-big" style="color:${pnlCol38(d.total_cents)};">${pnlSign38(d.total_cents)}</div>
      <div class="stk-num" style="font-size:13px;">今日 ${pnlSign38(d.today_cents)}（持仓变动 ${pnlSign38(d.today_float_cents)} + 今日已实现 ${pnlSign38(d.today_realized_cents)}）· 累计已实现 ${pnlSign38(d.realized_cents)} · 胜率 ${wr.total ? wr.pct.toFixed(2) + '%（' + wr.wins + '/' + wr.total + ' 笔）' : '暂无卖出'}</div></div>
      <div class="stk-sec-t">盈亏走势（近 30 天）</div>${pnlLineSvg38(d.curve)}
      <div class="stk-sec-t" style="margin-top:10px;">单股盈亏榜</div>${pnlBarsSvg38(d.per_stock)}
      <div class="stk-sec-t" style="margin-top:10px;">月度已实现盈亏（近 6 个月）</div>${pnlMonthSvg38(d.monthly)}
      <div class="b-meta" style="margin-top:10px;">${esc(d.note || '')}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.repayStockDebt = async () => {
    /* v1.23.59 股票负余额进统一还款中心，与全部欠款同一界面还清不跳转 */
    if (typeof window.openCreditF5 === 'function') return window.openCreditF5();
    const pw = await pinPadAsk({ title: '还款解冻', sub: '从钱包还款，解冻炒股账户' }); if (pw === null) return;
    const r = await api('/api/stock/repay-debt', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('✅ 已还清，账户解冻'); loadStockHome(); }
  };
  let stockCashBusy = false;
  window.stockCash = async (dir) => {
    if (stockCashBusy) return; // 防连点双花（服务端另有幂等键+条件扣款）
    const amt = await uiPrompt(dir > 0 ? '入金金额（元，从钱包转入保证金现金）' : '出金金额（元，转回钱包；可用保证金现金含已实现盈利，超额会报错不会自动截断）'); if (!amt) return;
    const pw = await pinPadAsk({ title: dir > 0 ? '炒股入金' : '炒股出金', sub: '输入支付密码确认' }); if (pw === null) return;
    stockCashBusy = true;
    try {
      const r = await api(dir > 0 ? '/api/stock/deposit' : '/api/stock/withdraw', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), pay_password: pw, idem_key: (dir > 0 ? 'dep-' : 'wd-') + Date.now() + '-' + Math.random().toString(36).slice(2, 10) } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('✅ 成功'); loadStockHome(); }
    } finally { stockCashBusy = false; }
  };
  /* (21) 成交记录改为股票页内分视图（setStockView('trades')），本入口保留兼容旧调用点 */
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  /* (27) 行情列表重构：市场标签（A股/美股/港股/自选）+ 板块内联 chips 即时过滤 + 排序玻璃小面板 +
     搜索边输边过滤 + 无限滚动（首批 20，触底加载）+ 三栏行（名称/现价涨跌/买入+星标）+ 长按玻璃菜单 + 多选批量买入 */
  let stkCfg27 = null;
  async function stkConfig27() {
    if (!stkCfg27) stkCfg27 = await api('/api/stock2/config').catch(() => null);
    /* 形状容错：新服务端 {settings:{sw}}、旧形状 {sw} 都归一，缺字段不抛错打不开弹窗 */
    if (stkCfg27 && !(stkCfg27.settings && stkCfg27.settings.sw)) {
      stkCfg27 = { ...stkCfg27, settings: { ...(stkCfg27.settings || {}), sw: stkCfg27.sw || {} } };
    }
    return stkCfg27;
  }
  function stkSw27(cfg) { return (cfg && cfg.settings && cfg.settings.sw) || (cfg && cfg.sw) || {}; }
  /* T 模式文案与后台配置一致（T0/T1 可切）：预览/成交提示读 config，禁止写死 T+1 */
  function stkTNote27(cfg) {
    const s = (cfg && cfg.settings) || {};
    if (s.t_note) return s.t_note;
    return s.t_mode === 'T1' ? 'T+1：同股当日买入不可当日卖出，次日可卖（可转债/加密在交易大厅仍 T+0）' : 'T+0：当日买入当日可卖（后台可切 T+1）';
  }
  function stkTPlus27(cfg) { const s = (cfg && cfg.settings) || {}; return s.t_plus != null ? Number(s.t_plus) : (s.t_mode === 'T1' ? 1 : 0); }
  /* 做空/打新/机器人打开失败的友好提示：接口未就绪/功能未开启绝不显示「股票不存在」 */
  function stkFeatureErr27(e, what) {
    const msg = (e && e.message) || '';
    if ((e && e.status === 404) || /股票不存在|接口不存在|不存在/.test(msg)) toast(what + '功能暂未开启或服务未就绪，请稍后再试');
    else toast(uiErrText38(e));
  }
  const STK_SECTORS27 = ['科技', '医疗', '新能源', '消费', '金融', '制造', '能源', '传媒', '农业', '科学'];
  const STK_SORTS27 = [['', '默认排序'], ['chg_desc', '涨幅'], ['chg_asc', '跌幅'], ['price_desc', '价格'], ['amount_desc', '成交额']];
  function stkVolText27(q) {
    const v = Number(q.vol_shares || 0), u = Number(q.user_vol_shares || 0);
    return '量 ' + (v >= 10000 ? (v / 10000).toFixed(1) + '万' : v) + (u > 0 ? ' · 站内成交 ' + u + '股' : '');
  }
  function stkRowHtml27(q, opts) {
    opts = opts || {};
    const key = q.market + ':' + q.code;
    const inMulti = stockTab.multi;
    const checked = stockTab.selected.has(key);
    return `<div class="board-item stk-row stk-row27" data-skey="${key}">
      ${inMulti ? `<span class="stk-check27" style="width:22px;height:22px;border-radius:50%;border:2px solid ${checked ? '#0071e3' : '#c7ccd4'};background:${checked ? '#0071e3' : '#fff'};color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;flex:none;">${checked ? '✓' : ''}</span>` : ''}
      <div class="stk-main"><div class="stk-name-line"><b class="stk-name">${esc(q.name)}</b>${q.limit_up ? '<span class="stk-flag" style="color:#e60012;">涨停</span>' : q.limit_down ? '<span class="stk-flag" style="color:#00a651;">跌停</span>' : ''}${q.suspended ? '<span class="stk-flag" style="color:#b45309;">停牌</span>' : ''}</div><div class="b-meta stk-meta-line">${esc(q.code)} · ${q.market === 'A' ? 'A股' : q.market === 'US' ? '美股' : '港股'} · ${esc(q.sector)} · <span class="stk-vol116">${stkVolText27(q)}</span></div></div>
      <div class="stk-side stk-num"><div class="stk-px116">${Y(q.price_cents)}</div><div class="stk-pc116">${PC(q.change_pct)}</div></div>
      <div class="stk-acts"><button class="ghost small" data-buy27="${key}">买入</button><button class="ghost small" data-star27="${key}" title="自选">${(window.__watchKeys27 || []).includes(key) ? '★' : '☆'}</button></div>
    </div>`;
  }
  async function stkBoards27() {
    /* (v1.16) 榜单 20 秒本地缓存：切市场/板块来回点不再重复拉 3 个排序接口 */
    if (boardsCache116.html && boardsCache116.market === stockTab.market && Date.now() - boardsCache116.at < 20000) return boardsCache116.html;
    const mk = stockTab.market && stockTab.market !== 'WATCH' ? `&market=${stockTab.market}` : '';
    const [up, dn, amt] = await Promise.all([
      api(`/api/stock/list?sort=chg_desc&size=5${mk}`).catch(() => null),
      api(`/api/stock/list?sort=chg_asc&size=5${mk}`).catch(() => null),
      api(`/api/stock/list?sort=amount_desc&size=5${mk}`).catch(() => null),
    ]);
    const col = (title, d) => `<div style="flex:1;min-width:0;"><div class="b-meta" style="font-weight:700;margin-bottom:4px;">${title}</div>${(d && d.items || []).map(q => `<div class="stk-board-row27" data-skey="${q.market}:${q.code}" style="display:flex;justify-content:space-between;padding:3px 0;cursor:pointer;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(q.name)}</span><span class="stk-num" style="color:${q.change_pct >= 0 ? '#e60012' : '#00a651'};">${q.change_pct >= 0 ? '+' : ''}${q.change_pct.toFixed(2)}%</span></div>`).join('')}</div>`;
    const html = `<div style="display:flex;gap:14px;background:rgba(255,255,255,.65);border:1px solid rgba(0,0,0,.05);border-radius:14px;padding:10px 12px;margin-bottom:8px;">${col('涨幅榜', up)}${col('跌幅榜', dn)}${col('成交额榜', amt)}</div>`;
    if (up || dn || amt) boardsCache116 = { at: Date.now(), market: stockTab.market, html };
    return html;
  }
  async function loadStockList(watchHint, seedList) {
    const box = $('stockListBox'); if (!box) return;
    const my = ++stkListSeq;
    stockTab.page = 1; stockTab.done = false; stockTab.loading = false;
    const watch = watchHint || await watchCached116();
    if (my !== stkListSeq) return;
    window.__watchKeys27 = (watch || []).map(w => w.key);
    const sortLabel = (STK_SORTS27.find(s => s[0] === stockTab.sort) || STK_SORTS27[0])[1];
    box.innerHTML = `<div class="stk-sec"><div class="stk-sec-t">行情 <span class="b-meta" style="font-weight:400;">美股/港股按固定演示汇率折算钱包币结算</span></div>
      <div style="display:flex;gap:6px;align-items:center;margin:6px 0;">
        <input id="stockQ" placeholder="搜索股票 / 代码（边输边过滤）" value="${esc(stockTab.q)}" style="flex:1;">
        <span style="position:relative;">
          <button class="ghost small" id="stkSortBtn27">排序：${sortLabel} ▾</button>
          <span id="stkSortPanel27" class="hidden" style="position:absolute;right:0;top:34px;z-index:60;background:rgba(255,255,255,.92);backdrop-filter:blur(16px);border:1px solid rgba(0,0,0,.08);border-radius:14px;box-shadow:0 14px 34px rgba(15,23,42,.16);padding:6px;min-width:132px;">
            ${STK_SORTS27.map(s => `<button class="ghost small" style="display:block;width:100%;text-align:left;${stockTab.sort === s[0] ? 'color:#0071e3;font-weight:700;' : ''}" data-xcarg1="${esc(s[0])}" onclick="stockSort27(this.dataset.xcarg1)">${s[1]}</button>`).join('')}
          </span>
        </span>
        <button class="ghost small ${stockTab.multi ? 'active-chip' : ''}" onclick="stockMulti27()">${stockTab.multi ? '退出多选' : '多选'}</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
        ${[['', '全部'], ['A', 'A股'], ['US', '美股'], ['HK', '港股'], ['WATCH', '自选']].map(m => `<button class="ghost small ${stockTab.market === m[0] ? 'active-chip' : ''}" data-xcarg1="${esc(m[0])}" onclick="stockMarket(this.dataset.xcarg1)">${m[1]}</button>`).join('')}
      </div>
      <div class="stk-chips27" style="display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;-webkit-overflow-scrolling:touch;">
        ${['', ...STK_SECTORS27].map(s => `<button data-xcarg1="${esc(s)}" onclick="stockSectorFn(this.dataset.xcarg1)" style="flex:none;padding:6px 13px;border-radius:99px;border:1px solid ${stockTab.sector === s ? '#0071e3' : 'rgba(0,0,0,.1)'};background:${stockTab.sector === s ? '#0071e3' : 'rgba(255,255,255,.75)'};color:${stockTab.sector === s ? '#fff' : '#333'};font-size:13px;cursor:pointer;">${s || '全部板块'}</button>`).join('')}
      </div>
      <div id="stkBoards27"></div>
      <div class="board-item stk-row" onclick="openStockDetail('GOLD')"><span><b>黄金</b> <span class="b-meta">贵金属</span></span><span class="stk-num" id="stkGold27">…</span></div>
      <div id="stkRows27"></div>
      <div id="stkMore27" class="empty-tip">加载中…</div>
      ${stockTab.multi ? `<div style="position:sticky;bottom:10px;display:flex;gap:8px;align-items:center;background:rgba(255,255,255,.92);backdrop-filter:blur(14px);border:1px solid rgba(0,0,0,.07);border-radius:14px;padding:10px 12px;box-shadow:0 10px 26px rgba(15,23,42,.13);"><span style="flex:1;">已选 <b id="stkSelCount116">${stockTab.selected.size}</b> 只</span><button class="primary" onclick="openBatchBuy27()">批量买入</button></div>` : ''}
      </div>`;
    /* (v1.16) 黄金价随列表接口的 gold 字段回来（旧版单独拉 size=1 一趟）；
       榜单与列表并行填充，互不阻塞；document 点击监听只挂一次（旧版每次
       进列表都叠加一个，越用越卡）。 */
    if (!stockTab.q && !stockTab.sector) {
      const mkAt = stockTab.market;
      const fillBoards = () => stkBoards27().then(b => { if (stockTab.market === mkAt && !stockTab.q && !stockTab.sector) { const el = $('stkBoards27'); if (el) { el.innerHTML = b; bindStkRows27(el); } } }).catch(() => {});
      if (P116) P116.idle(fillBoards, 1200); else fillBoards(); // 榜单 3 请求空闲再拉，不与首屏抢限流额度
    }
    const sb = $('stkSortBtn27');
    if (sb) sb.onclick = e => { e.stopPropagation(); $('stkSortPanel27').classList.toggle('hidden'); };
    if (!window.__stkSortDoc116) {
      window.__stkSortDoc116 = true;
      document.addEventListener('click', () => { const p = $('stkSortPanel27'); if (p) p.classList.add('hidden'); });
    }
    const qi = $('stockQ');
    if (qi) { let deb = null; qi.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { stockTab.q = qi.value.trim(); loadStockListPage27(true); const b2 = $('stkBoards27'); if (b2) b2.innerHTML = ''; }, 260); }); }
    bindStkRows27(box);
    if (seedList && stockTab.market !== 'WATCH') renderStockListPage27(seedList, true); // bootstrap 第一页直接渲染，不再重复请求
    else loadStockListPage27(true);
  }
  function renderStockListPage27(d, reset) {
    const rowsBox = $('stkRows27'), more = $('stkMore27');
    if (!rowsBox || !d) return;
    if (d.gold && $('stkGold27')) $('stkGold27').innerHTML = `${Y(d.gold.price_cents)}/克 ${PC(d.gold.change_pct)}`;
    const html = (d.items || []).map(q => stkRowHtml27(q)).join('');
    if (reset) rowsBox.innerHTML = html; else rowsBox.insertAdjacentHTML('beforeend', html);
    bindStkRows27(rowsBox);
    if (!d.items || d.items.length < 20 || stockTab.page * 20 >= d.total) { stockTab.done = true; if (more) more.textContent = '— 共 ' + d.total + ' 只 —'; }
    else { stockTab.page++; if (more) more.textContent = '上滑加载更多…'; }
  }
  async function loadStockListPage27(reset) {
    const rowsBox = $('stkRows27'), more = $('stkMore27');
    if (!rowsBox) return;
    if (reset) { stockTab.done = false; stockTab.loading = false; stockTab.page = 1; stkListSeq++; }
    if (stockTab.loading || stockTab.done) return;
    const my = stkListSeq;
    stockTab.loading = true;
    if (more) more.textContent = '加载中…';
    try {
      if (stockTab.market === 'WATCH') {
        const watch = await watchCached116();
        if (my !== stkListSeq) return;
        rowsBox.innerHTML = (watch || []).map(q => stkRowHtml27({ ...q, market: (q.key || '').split(':')[0] || 'A', code: q.code || (q.key || '').split(':')[1] })).join('') || '<div class="empty-tip">还没有自选</div>';
        stockTab.done = true; if (more) more.textContent = '— 自选共 ' + (watch || []).length + ' 只 —';
        bindStkRows27(rowsBox);
        return;
      }
      const d = await api(`/api/stock/list?market=${stockTab.market}&sector=${encodeURIComponent(stockTab.sector)}&q=${encodeURIComponent(stockTab.q)}&page=${stockTab.page}&size=20&sort=${stockTab.sort}`).catch(() => null);
      if (my !== stkListSeq) return; // 快速切换筛选：旧页响应丢弃
      if (!d) { if (more) more.innerHTML = '加载失败（网络异常）<button type="button" class="ghost small" style="margin-left:8px;" onclick="stockRetryList116()">重试</button>'; return; }
      renderStockListPage27(d, reset);
    } finally { if (my === stkListSeq) stockTab.loading = false; }
  }
  window.stockRetryList116 = () => { stockTab.done = false; loadStockListPage27(true); };
  function bindStkRows27(scope) {
    scope.querySelectorAll('.stk-row27').forEach(row => {
      if (row._b27) return; row._b27 = true;
      const key = row.dataset.skey;
      row.addEventListener('click', e => {
        if (e.target.closest('[data-buy27],[data-star27]')) return;
        if (stockTab.multi) {
          /* (v1.16) 多选勾选只改本行勾选态+计数（旧版每点一次整表重拉重渲染） */
          const on = !stockTab.selected.has(key);
          if (on) stockTab.selected.add(key); else stockTab.selected.delete(key);
          const chk = row.querySelector('.stk-check27');
          if (chk) { chk.textContent = on ? '✓' : ''; chk.style.background = on ? '#0071e3' : '#fff'; chk.style.borderColor = on ? '#0071e3' : '#c7ccd4'; }
          const cnt = $('stkSelCount116'); if (cnt) cnt.textContent = stockTab.selected.size;
          return;
        }
        openStockDetail(key);
      });
      const buy = row.querySelector('[data-buy27]');
      if (buy) buy.addEventListener('click', e => { e.stopPropagation(); openStockDetail(key); });
      const star = row.querySelector('[data-star27]');
      if (star) star.addEventListener('click', async e => {
        e.stopPropagation();
        const on = await toggleWatch(key); // (v1.16) 只更新星标本身，不整表重拉
        if (on != null) star.textContent = on ? '★' : '☆';
      });
      let lpTimer = null;
      row.addEventListener('pointerdown', () => { lpTimer = setTimeout(() => stkLongMenu27(key, row), 480); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => row.addEventListener(ev, () => clearTimeout(lpTimer)));
    });
    scope.querySelectorAll('.stk-board-row27').forEach(row => { if (!row._b27) { row._b27 = true; row.addEventListener('click', () => openStockDetail(row.dataset.skey)); } });
  }
  function stkLongMenu27(key, anchor) {
    document.querySelectorAll('.stk-menu27').forEach(el => el.remove());
    const menu = document.createElement('div');
    menu.className = 'stk-menu27';
    const r = anchor.getBoundingClientRect();
    menu.style.cssText = `position:fixed;left:${Math.min(innerWidth - 170, Math.max(8, r.left))}px;top:${Math.min(innerHeight - 190, r.bottom + 6)}px;z-index:900;background:rgba(255,255,255,.94);backdrop-filter:blur(18px);border:1px solid rgba(0,0,0,.08);border-radius:16px;box-shadow:0 16px 40px rgba(15,23,42,.2);padding:6px;min-width:150px;`;
    const inWatch = (window.__watchKeys27 || []).includes(key);
    menu.innerHTML = [['自选' + (inWatch ? '（取消）' : ''), async () => { await toggleWatch(key); loadStockList(); }], ['详情', () => openStockDetail(key)], ['买入', () => openStockDetail(key)]].map((it, i) => `<button data-mi="${i}" style="display:block;width:100%;text-align:left;padding:10px 12px;border:0;background:transparent;font-size:14.5px;border-radius:10px;cursor:pointer;">${it[0]}</button>`).join('');
    document.body.appendChild(menu);
    const fns = [async () => { const on = await toggleWatch(key); const st = document.querySelector(`[data-star27="${CSS.escape(key)}"]`); if (st && on != null) st.textContent = on ? '★' : '☆'; }, () => openStockDetail(key), () => openStockDetail(key)];
    menu.querySelectorAll('[data-mi]').forEach(b => b.onclick = () => { menu.remove(); fns[Number(b.dataset.mi)](); });
    setTimeout(() => document.addEventListener('pointerdown', function h(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', h); } }), 10);
  }
  window.stockMarket = m => { stockTab.market = m; stockTab.page = 1; loadStockList(); };
  window.stockSectorFn = v => { stockTab.sector = v; stockTab.page = 1; loadStockList(); };
  window.stockSort27 = s => { stockTab.sort = s; loadStockList(); };
  window.stockMulti27 = () => { stockTab.multi = !stockTab.multi; if (!stockTab.multi) stockTab.selected.clear(); loadStockList(); };
  /* 触底加载：pageStock 滚动监听（只挂一次） */
  (function () {
    const pg = $('pageStock'); if (!pg || pg._stkScroll27) return; pg._stkScroll27 = true;
    let ticking = false;
    pg.addEventListener('scroll', () => {
      if (ticking) return; ticking = true;
      requestAnimationFrame(() => { ticking = false; if (pg.scrollTop + pg.clientHeight >= pg.scrollHeight - 320) loadStockListPage27(false); });
    }, { passive: true });
  })();

  /* ---------- (27) 批量买入页：统一股数/金额，分片提交，逐只回执 ---------- */
  window.openBatchBuy27 = async () => {
    const keys = [...stockTab.selected];
    if (!keys.length) return toast('先勾选股票');
    /* (v1.16) 逐只报价并行限流 6（旧版串行，选 20 只等 20 趟往返）；candles=0 瘦身 */
    const quoteFn = k => api('/api/stock/quote/' + encodeURIComponent(k) + '?candles=0').then(d => d && d.quote).catch(() => null);
    const quotes = (P116 ? await P116.mapLimit(keys, 6, quoteFn) : await Promise.all(keys.map(quoteFn))).filter(Boolean);
    openModal(`<h3>批量买入（${quotes.length} 只）</h3>
      <div class="field"><label>统一方式</label><select id="bbMode27"><option value="shares">每只买固定股数</option><option value="amount">每只买固定金额（元）</option></select></div>
      <div class="field"><label>股数 / 金额</label><input id="bbVal27" type="number" value="100"></div>
      <div class="b-meta">将按每 20 只一片提交；单只失败只回执该只，不回滚已成交订单。</div>
      <div id="bbResult27" style="margin-top:8px;"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button><button class="primary" id="bbGo27">确认批量买入</button></div>`);
    $('bbGo27').onclick = async () => {
      const mode = $('bbMode27').value, val = Number($('bbVal27').value) || 0;
      if (val <= 0) return toast('填写股数或金额');
      const batchId = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
      const items = quotes.map(q => { const key = q.market + ':' + q.code; return mode === 'shares' ? { code_key: key, shares: val } : { code_key: key, amount_cents: Math.round(val * 100) }; });
      const pw = await pinPadAsk({ title: '批量买入确认', sub: '输入支付密码确认批量买入' }); if (pw === null) return;
      const receipts = [];
      for (let i = 0; i < items.length; i += 20) {
        const chunk = items.slice(i, i + 20);
        const r = await api('/api/stock2/batch-buy', { method: 'POST', body: { items: chunk, batch_id: batchId, pay_password: pw } }).catch(e => ({ results: chunk.map(c => ({ code_key: c.code_key, ok: false, msg: e.message })) }));
        receipts.push(...(r.results || []));
      }
      $('bbResult27').innerHTML = receipts.map(r => `<div class="board-item"><span>${r.ok ? '✅' : '❌'} <b>${esc(r.code_key)}</b> ${r.ok ? (r.shares ? r.shares + ' 股 @ ' + Y(r.price_cents) : r.msg || '已成交') : esc(r.msg || '失败')}</span></div>`).join('');
      toast(`批量完成：成功 ${receipts.filter(r => r.ok).length}/${receipts.length}`);
      stockTab.selected.clear();
    };
  };

  /* ---------- (27) 挂单 / 做空 / 打新 ---------- */
  window.openStockOrders27 = async () => {
    const list = await api('/api/stock2/orders').catch(() => []);
    openModal(`<h3>我的委托（限价 / 止盈 / 止损）</h3>
      ${(list || []).map(o => `<div class="board-item"><span><b>${esc(o.code_key)}</b> ${o.kind === 'limit' ? (o.side === 'buy' ? '限价买入' : '限价卖出') : o.kind === 'tp' ? '止盈卖出' : '止损卖出'} ${o.shares} 股 @ 触发价 ${Y(o.trigger_cents)}<div class="b-meta">${o.status === 'open' ? '等待触发' : o.status === 'filled' ? '已成交 @ ' + Y(o.fill_price_cents) : '已撤销/结束'}${o.note ? ' · ' + esc(o.note) : ''} · ${new Date(o.created_at).toLocaleString('zh-CN')}</div></span>${o.status === 'open' ? `<button class="ghost small" onclick="cancelOrder27(${o.id})">撤单</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无委托，在个股页可用限价买入，或在持仓上设置止盈止损</div>'}
      <div class="m-row"><button class="primary" onclick="closeModal()">关闭</button></div>`);
  };
  window.cancelOrder27 = async id => { await api('/api/stock2/orders/' + id + '/cancel', { method: 'POST', body: {} }).catch(e => toast(uiErrText38(e))); openStockOrders27(); };
  window.setTpSl27 = async (key) => {
    const kind = await uiPick({ title: '设置止盈还是止损？', def: 'tp', options: [
      { value: 'tp', label: '📈 止盈卖出', sub: '涨到触发价自动卖出' }, { value: 'sl', label: '📉 止损卖出', sub: '跌到触发价自动卖出' }] });
    if (!kind) return;
    const price = await uiPrompt((kind === 'tp' ? '止盈' : '止损') + '触发价（元）'); if (!price) return;
    const shares = await uiPrompt('卖出股数'); if (!shares) return;
    const r = await api('/api/stock2/orders', { method: 'POST', body: { code_key: key, kind, trigger_cents: Math.round(Number(price) * 100), shares: Number(shares) } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('已设置，触发后自动卖出（' + (r.t_note || r.t1_note || '') + '）');
  };
  window.openShorts27 = async () => {
    const cfg = await stkConfig27();
    let listErr = null;
    const list = await api('/api/stock2/shorts').catch(e => { listErr = e; return null; });
    if (!list && stkSw27(cfg).short !== false) return stkFeatureErr27(listErr, '做空');
    openModal(`<h3>做空仓位（借券卖出）</h3>
      <div class="b-meta" style="margin-bottom:8px;">${stkSw27(cfg).short ? '做空已开启：在个股页点「做空卖出」开仓，跌了买回平仓赚钱。' + (stkTPlus27(cfg) ? 'T+1：当日开仓次日才可平。' : 'T+0：当日开仓当日可平。') : '做空功能当前未开启（后台股票管控中心可开）。'}</div>
      ${(list || []).map(s => `<div class="board-item"><span><b>${esc(s.name || s.code_key)}</b> ${s.shares} 股<div class="b-meta">借券价 ${Y(s.avg_price_cents)} · 现价 ${Y(s.price_cents)} · 保证金 ${Y(s.margin_cents)}</div></span><span style="text-align:right;"><b style="color:${s.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${s.pnl_cents >= 0 ? '+' : ''}${Y(s.pnl_cents)}</b><div><button class="ghost small" onclick="closeShort27(${s.id})">${esc(s.close_label || '买回平仓')}</button></div></span></div>`).join('') || '<div class="empty-tip">暂无做空仓位</div>'}
      <div class="m-row"><button class="primary" onclick="closeModal()">关闭</button></div>`);
  };
  window.closeShort27 = async id => { const r = await api('/api/stock2/short/close', { method: 'POST', body: { id } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('平仓完成，盈亏 ' + Y(r.pnl_cents)); openShorts27(); } };
  window.openIpos27 = async () => {
    let err = null;
    const d = await api('/api/stock2/ipos').catch(e => { err = e; return null; });
    if (!d) return stkFeatureErr27(err, '打新');
    openModal(`<h3>打新（新股申购）</h3>
      ${d.enabled === false ? `<div class="b-meta" style="margin-bottom:8px;">${esc(d.note || '打新功能当前未开启（后台股票管控中心可开）')}</div>` : ''}
      ${(d.list || []).map(i => `<div class="board-item"><span><b>${esc(i.name)}</b> <span class="b-meta">${esc(i.code_key)}</span><div class="b-meta">发行价 ${Y(i.issue_cents)} · 中签率 ${(i.allot_bp / 100).toFixed(1)}% · ${i.status === 'open' ? '申购中' : '已结算'}</div></span>${i.status === 'open' ? `<button class="ghost small" onclick="subscribeIpo27(${i.id})">申购</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无新股发行</div>'}
      ${(d.mine || []).length ? '<div class="stk-sec-t" style="margin-top:10px;">我的申购</div>' + d.mine.map(s => `<div class="board-item"><span>申购 ${s.shares} 股 · 冻结 ${Y(s.frozen_cents)}<div class="b-meta">${s.status === 'settled' ? '已结算 · 中签 ' + s.won_shares + ' 股' : '等待结算'}</div></span></div>`).join('') : ''}
      <div class="m-row"><button class="primary" onclick="closeModal()">关闭</button></div>`);
  };
  window.subscribeIpo27 = async id => {
    const shares = await uiPrompt('申购股数（资金将冻结至结算）'); if (!shares) return;
    const pw = await pinPadAsk({ title: '打新申购确认', sub: '输入支付密码确认申购' }); if (pw === null) return;
    const r = await api('/api/stock2/ipos/' + id + '/subscribe', { method: 'POST', body: { shares: Number(shares), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('申购成功，冻结 ' + Y(r.frozen_cents)); openIpos27(); }
  };

  /* ---------- (27) AI 炒股机器人 ---------- */
  window.openBots27 = async () => {
    let err = null;
    const cfg = await api('/api/stock2/bots/config').catch(e => { err = e; return null; });
    const bots = await api('/api/stock2/bots').catch(e => { err = err || e; return null; });
    if (!cfg && !bots) return stkFeatureErr27(err, 'AI 机器人');
    openModal(`<h3>AI 炒股机器人</h3>
      <div class="b-meta" style="margin-bottom:8px;">模拟演示，不代表真实投资收益。机器人只使用你委托的资金池，与手动仓、杠杆仓完全隔离；盈亏只由策略规则与行情决定。机器人买卖与清仓赎回同后台 T 模式口径。${cfg && cfg.enabled === false ? ' ' + esc(cfg.note || 'AI 机器人功能当前未开启（后台股票管控中心可开）') : ''}</div>
      ${(bots || []).map(b => `<div class="board-item" onclick="openBotDetail27(${b.id})" style="cursor:pointer;"><span><b>${esc(b.strategy_name)}</b> <span class="b-meta">${b.status === 'running' ? '运行中' : b.status === 'paused' ? '已暂停' : '已结算'}</span><div class="b-meta">委托 ${Y(b.capital_cents)} · 持仓 ${b.positions} 只</div></span><span style="text-align:right;"><b style="color:${b.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${b.pnl_cents >= 0 ? '+' : ''}${Y(b.pnl_cents)}</b><div class="b-meta">当前权益 ${Y(b.equity_cents)}</div></span></div>`).join('') || '<div class="empty-tip">还没有机器人，选一个策略开始委托</div>'}
      <div class="field"><label>策略</label><select id="botStrategy27">${(cfg && cfg.strategies ? cfg.strategies : []).map(s => `<option value="${esc(s.key)}" ${s.enabled ? '' : 'disabled'}>${esc(s.name)}（止盈 ${s.def_tp}% / 止损 ${s.def_sl}%${s.enabled ? '' : ' · 已关闭'}）</option>`).join('')}</select></div>
      <div class="field"><label>委托金额（元）</label><input id="botCapital27" type="number" value="1000"></div>
      <div class="field"><label>标的范围</label><select id="botScope27"><option value="all">全市场</option><option value="watchlist">我的自选</option><option value="industry">指定行业（下方填）</option><option value="stock">指定股票（下方填代码键）</option></select></div>
      <div class="field"><label>范围值（行业名或 A:600519）</label><input id="botScopeVal27" type="text"></div>
      <div class="field"><label>止盈 % / 止损 %</label><div style="display:flex;gap:8px;"><input id="botTp27" type="number" value="20"><input id="botSl27" type="number" value="10"></div></div>
      <div class="field"><label>运行周期（天，0=长期）</label><input id="botDays27" type="number" value="0"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button><button class="primary" id="botCreate27">确认风险并启动</button></div>`);
    $('botCreate27').onclick = async () => {
      const ok = await uiConfirm('风险确认：机器人按策略自动交易，盈亏由策略与行情决定，可能亏损。委托资金从钱包划入独立资金池，可随时暂停或清仓赎回。确认启动？');
      if (!ok) return;
      const pw = await pinPadAsk({ title: '委托资金划转 · 支付密码' }); if (pw === null) return;
      const r = await api('/api/stock2/bots', { method: 'POST', body: { strategy: $('botStrategy27').value, capital_cents: Math.round(Number($('botCapital27').value) * 100), scope_type: $('botScope27').value, scope_value: $('botScopeVal27').value.trim(), tp_pct: Number($('botTp27').value), sl_pct: Number($('botSl27').value), days: Number($('botDays27').value), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('机器人已启动并开始巡检决策'); openBots27(); }
    };
  };
  window.openBotDetail27 = async id => {
    const d = await api('/api/stock2/bots/' + id).catch(() => null);
    if (!d) return;
    const b = d.bot;
    const pts = (d.curve || []).map(p => p.equity_cents);
    const spark = pts.length > 1 ? `<svg width="100%" height="54" viewBox="0 0 300 54" preserveAspectRatio="none" style="background:rgba(0,113,227,.04);border-radius:10px;">${(() => { const mx = Math.max(...pts), mn = Math.min(...pts); const rg = (mx - mn) || 1; return '<polyline fill="none" stroke="#0071e3" stroke-width="2" points="' + pts.map((v, i) => `${(i / (pts.length - 1)) * 300},${50 - (v - mn) / rg * 46}`).join(' ') + '"/>'; })()}</svg>` : '<div class="empty-tip">权益曲线数据积累中（每次巡检记录一点）</div>';
    openModal(`<h3>${esc(b.strategy_name)} · 机器人 #${b.id}</h3>
      <div class="b-meta">状态 ${esc(b.status)} · 委托 ${Y(b.capital_cents)} · 当前权益 <b>${Y(b.equity_cents)}</b> · 累计盈亏 <b style="color:${b.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${b.pnl_cents >= 0 ? '+' : ''}${Y(b.pnl_cents)}</b> · 池内现金 ${Y(b.cash_cents)} · 止盈 ${b.tp_pct}% / 止损 ${b.sl_pct}%</div>
      <div style="margin:10px 0;">${spark}</div>
      <div class="stk-sec-t">机器人持仓</div>
      ${(d.positions || []).map(p => `<div class="board-item"><span><b>${esc(p.name || p.code_key)}</b> ${p.shares} 股<div class="b-meta">成本 ${Y(p.avg_cost_cents)} · 现价 ${Y(p.price_cents)}${p.leverage > 1 ? ' · ' + p.leverage + '倍' : ''}${p.sellable != null && p.sellable < p.shares ? ' · 今日可卖 ' + p.sellable + '（T+1）' : ''}</div></span><b style="color:${p.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${p.pnl_cents >= 0 ? '+' : ''}${Y(p.pnl_cents)}</b></div>`).join('') || '<div class="empty-tip">暂无持仓</div>'}
      <div class="stk-sec-t" style="margin-top:10px;">自动交易流水（带决策原因）</div>
      ${(d.trades || []).map(t => `<div class="board-item"><span><b style="color:${t.side === 'buy' ? '#e60012' : '#00a651'};">${t.side === 'buy' ? '买入' : '卖出'}</b> ${esc(t.code_key)} ${t.shares} 股 @ ${Y(t.price_cents)}<div class="b-meta">${esc(t.reason || '')} · ${new Date(t.created_at).toLocaleString('zh-CN')}</div></span>${t.pnl_cents ? `<b style="color:${t.pnl_cents >= 0 ? '#e60012' : '#00a651'};">${t.pnl_cents >= 0 ? '+' : ''}${Y(t.pnl_cents)}</b>` : ''}</div>`).join('') || '<div class="empty-tip">暂无自动成交</div>'}
      <div class="b-meta" style="margin-top:8px;">模拟演示，不代表真实投资收益。</div>
      <div class="m-row">${b.status === 'running' ? `<button class="ghost" onclick="botAction27(${b.id},'pause')">暂停</button>` : ''}${b.status === 'paused' ? `<button class="ghost" onclick="botAction27(${b.id},'resume')">继续</button>` : ''}${['running', 'paused'].includes(b.status) ? `<button class="primary" onclick="botAction27(${b.id},'close')">清仓赎回</button>` : ''}<button class="ghost" onclick="openBots27()">返回列表</button></div>`);
  };
  window.botAction27 = async (id, act) => {
    if (act === 'close') { const ok = await uiConfirm('确认清仓并赎回？机器人将按现价卖出可卖持仓（T 模式以后台配置为准，未解锁部分保留次日再结算），剩余资金结算回钱包。'); if (!ok) return; }
    const r = await api('/api/stock2/bots/' + id + '/' + act, { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(act === 'close' ? '已结算赎回 ' + Y(r.settled_cents || 0) : '操作成功'); openBotDetail27(id); }
  };

  /* ---------- 个股页（整页）：报价头 + 周期切换 + 真 K 线（蜡烛/MA/量柱） + 交易 ---------- */
  window.openStockDetail = async (key) => {
    curStockKey = key;
    const my = ++stkDetailSeq;
    stkConfig27().catch(() => {}); // (v1.11·I) 预取交易配置：买入/做空点击时零网络等待
    if (window.trackHot) trackHot('stock', key, 'view');
    /* (v1.16) 报价（candles=0 瘦身）与自选并行；快速连点两只股旧响应丢弃 */
    const [d, watch] = await Promise.all([
      api('/api/stock/quote/' + encodeURIComponent(key) + '?candles=0').catch(e => { toast(uiErrText38(e)); return null; }),
      watchCached116(),
    ]);
    if (my !== stkDetailSeq) return;
    if (!d) return;
    const q = d.quote;
    const inWatch = (watch || []).some(w => w.key === key);
    $('stockMain').classList.add('hidden');
    const el = $('stockDetail');
    el.classList.remove('hidden');
    const up = q.change_pct >= 0, chgColor = up ? '#e60012' : '#00a651';
    const chgAbs = Math.abs(Math.round(q.price_cents - q.prev_close_cents));
    el.innerHTML = `
      <div class="stk-d-head">
        <button class="ghost small" onclick="closeStockDetail()">‹ 行情</button>
        <span class="wx-flex"></span>
        <button class="ghost small" id="stkWatchBtn" data-xcarg1="${esc(key)}" onclick="toggleWatch(this.dataset.xcarg1)">${inWatch ? '★ 已自选' : '☆ 加自选'}</button>
      </div>
      <div class="stk-d-name"><b>${esc(q.name)}</b> <span class="b-meta">${esc(q.code)} · ${esc(q.market)} · ${esc(q.sector)}</span></div>
      <div class="stk-d-price"><span class="stk-num" id="stkDPx116" style="font-size:27px; font-weight:800; color:${chgColor};">${Y(q.price_cents)}</span>
        <span class="stk-num" id="stkDChg116" style="color:${chgColor}; font-weight:700;">${up ? '+' : '-'}${Y(chgAbs)} ${PC(q.change_pct)}</span>
        <span class="b-meta" id="stkDAt116"></span></div>
      <div class="stk-d-stats" id="stkDayStats"></div>
      <div class="tf-tabs">${[['min', '分时'], ['5m', '5分'], ['15m', '15分'], ['60m', '60分'], ['day', '日K'], ['week', '周K'], ['month', '月K']].map(([tf, lb]) => `<button data-tf="${tf}" class="${curTf === tf ? 'active' : ''}" data-xcarg1="${esc(tf)}" onclick="setStockTf(this.dataset.xcarg1)">${lb}</button>`).join('')}</div>
      <div class="k-wrap" id="kWrap"><canvas id="kCanvas"></canvas>
        <div class="k-legend"><span style="color:#f5a623;">— MA5</span><span style="color:#7c6cf0;">— MA10</span><span style="color:#e06cb0;">— MA20</span><span class="b-meta">量柱为引擎派生量 · 左右滑动切换周期</span></div>
      </div>
      <div class="stk-book21" id="stkBook21"><div class="empty-tip">盘口加载中…</div></div>
      <div class="row" style="margin-bottom:6px;"><button class="ghost small tr-type27 active-chip" data-tt="market">市价单</button><button class="ghost small tr-type27" data-tt="limit">限价单</button></div>
      <div class="field hidden" id="trLimitWrap27"><label>限价（元，跌到此价自动买入）</label><input id="trLimit27" type="number" step="0.01"></div>
      <div class="field"><label>数量（股）</label><input id="trShares" type="number" value="100"></div>
      <div class="field"><label>杠杆</label><select id="trLev27"><option value="1">1 倍（不加杠杆）</option><option value="2">2 倍</option><option value="3">3 倍</option><option value="5">5 倍</option><option value="10">10 倍</option></select></div>
      <div class="b-meta" id="trCalc27" style="background:rgba(0,113,227,.05);border:1px solid rgba(0,113,227,.1);border-radius:10px;padding:8px 10px;line-height:1.7;"></div>
      <div class="row" style="margin-top:8px;"><button class="primary" id="trBuyBtn27" style="background:#e60012; border-color:#e60012; flex:1;" data-xcarg1="${esc(key)}" onclick="doTrade27(this.dataset.xcarg1,'buy')">买入</button>
      <button class="primary" style="background:#00a651; border-color:#00a651; flex:1;" data-xcarg1="${esc(key)}" onclick="doTrade27(this.dataset.xcarg1,'sell')">卖出</button>
      <button class="ghost" data-xcarg1="${esc(key)}" onclick="doShort27(this.dataset.xcarg1)">做空卖出</button></div>
      <div class="b-meta" style="margin-top:6px;">昨收 <span class="stk-num">${Y(q.prev_close_cents)}</span> · <span id="stkDVol116">${stkVolText27(q)}</span> · 涨跌停 ±${q.limit_pct}%${q.limit_up ? ' · <b style="color:#e60012;">已涨停封板，买不进</b>' : q.limit_down ? ' · <b style="color:#00a651;">已跌停封板，卖不出</b>' : ''} · 手续费：佣金/印花税（卖出）/过户费按后台费率成交时自动扣除并入流水 · 后台参数只对整只股/全板块生效，全站同价</div>
      <div class="stk-sec" style="margin-top:14px;"><div class="stk-sec-t">个股资讯</div><div id="stkNews21"><div class="empty-tip">加载中…</div></div></div>
      <div class="stk-sec" style="margin-top:14px;"><div class="stk-sec-t">同行业推荐</div><div id="stkPeers27"><div class="empty-tip">加载中…</div></div></div>`;
    loadKline();
    loadStockBook21(key);
    bindKSwipe21();
    bindTrade27(key, q);
    /* (v1.16) 资讯/同行业是次要内容：空闲时再拉，不与 K线/盘口抢带宽与主线程 */
    const lazyDetail = () => { if (my === stkDetailSeq) { loadStockNews21(key); loadStockPeers27(key, q.sector); } };
    if (P116) P116.idle(lazyDetail, 1200); else lazyDetail();
    startStkDetailPoll116(key, my);
    window.scrollTo(0, 0);
    const pg = $('pageStock'); if (pg) pg.scrollTop = 0;
  };
  /* (28) 带超时的请求：弱网下 fetch 可能永不返回，旧实现无超时 → K 线空白/盘口无限「加载中」。
     这里统一 8 秒超时，超时/失败一律落到错误态 + 重试按钮，绝不无限转圈。 */
  function apiT8(path, ms) {
    return Promise.race([
      api(path),
      new Promise((_, rej) => setTimeout(() => rej(new Error('请求超时')), ms || 8000)),
    ]);
  }
  let bookKey28 = '';
  window.retryStockBook28 = () => { if (bookKey28) loadStockBook21(bookKey28); };
  window.retryKline28 = () => { loadKline(); };
  function klineErr28(msg) {
    const w = $('kWrap'); if (!w) return;
    let ov = document.getElementById('kErr28');
    if (!ov) { ov = document.createElement('div'); ov.id = 'kErr28'; ov.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;background:rgba(255,255,255,.72);backdrop-filter:blur(3px);z-index:3;font-size:13.5px;color:#6e6e73'; w.appendChild(ov); }
    ov.innerHTML = '<div>' + msg + '</div><button type="button" onclick="retryKline28()" style="border:1px solid rgba(0,0,0,.1);background:#fff;color:#0071e3;border-radius:999px;padding:7px 20px;font-size:13.5px;font-weight:600">重试</button>';
    ov.style.display = 'flex';
  }
  function klineOk28() { const ov = document.getElementById('kErr28'); if (ov) ov.style.display = 'none'; }
  /* (21) 五档盘口（模拟盘口，引擎生成、全站一致，页面明示模拟） */
  async function loadStockBook21(key) {
    const box = $('stkBook21'); if (!box) return;
    bookKey28 = key;
    const my = stkDetailSeq;
    const d = await apiT8('/api/stock/book/' + encodeURIComponent(key)).catch(() => null);
    if (my !== stkDetailSeq || curStockKey !== key) return;
    if (!d || !d.book) { box.innerHTML = '<div class="empty-tip">盘口加载失败（网络异常或超时）<br><button type="button" onclick="retryStockBook28()" style="margin-top:8px;border:1px solid rgba(0,0,0,.1);background:#fff;color:#0071e3;border-radius:999px;padding:6px 18px;font-size:13px;font-weight:600">重试</button></div>'; return; }
    const b = d.book;
    const maxQ = Math.max(...b.asks.map(x => x.qty_shares), ...b.bids.map(x => x.qty_shares), 1);
    const row = (lb, it, color) => `<div class="stk-book-row21"><span class="stk-book-lb21">${lb}</span><span class="stk-num" style="color:${color}; font-weight:600;">${Y(it.price_cents)}</span><span class="stk-book-qty21"><i style="width:${Math.max(4, Math.round(it.qty_shares / maxQ * 100))}%"></i><em class="stk-num">${(it.qty_shares / 100).toFixed(0)}手</em></span></div>`;
    const names = ['一', '二', '三', '四', '五'];
    box.innerHTML = `<div class="stk-book-t21">五档盘口 <span class="b-meta">模拟盘口 · 引擎生成</span></div>
      ${b.asks.map((it, i) => row('卖' + names[4 - i], it, '#00a651')).join('')}
      <div class="stk-book-mid21"></div>
      ${b.bids.map((it, i) => row('买' + names[i], it, '#e60012')).join('')}`;
  }
  /* (21) 个股资讯：既有资讯流按 ref=stock:KEY 过滤（真实异动/公告数据，不编造） */
  async function loadStockNews21(key) {
    const box = $('stkNews21'); if (!box) return;
    const my = stkDetailSeq;
    const list = await api('/api/f10/news').catch(() => []);
    if (my !== stkDetailSeq || curStockKey !== key || !$('stkNews21')) return;
    const mine = (list || []).filter(n => n.ref === 'stock:' + key);
    box.innerHTML = mine.length ? mine.map(n => `<div class="board-item"><div><b>${esc(n.title)}</b></div>${n.body ? `<div class="b-meta">${esc(n.body)}</div>` : ''}<div class="b-meta">${new Date(n.at).toLocaleString('zh-CN')}</div></div>`).join('')
      : '<div class="empty-tip">暂无与该股相关的资讯（有大幅异动或官方公告时会出现在这里）</div>';
  }
  /* (21) K 线区左右滑动切换周期 */
  const TF_ORDER21 = ['min', '5m', '15m', '60m', 'day', 'week', 'month'];
  function bindKSwipe21() {
    const w = $('kWrap'); if (!w || w._swipe21) return;
    w._swipe21 = true;
    let sx = 0, sy = 0;
    w.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    w.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      const i = TF_ORDER21.indexOf(curTf);
      const n = dx < 0 ? Math.min(TF_ORDER21.length - 1, i + 1) : Math.max(0, i - 1);
      if (n !== i) setStockTf(TF_ORDER21[n]);
    }, { passive: true });
  }
  /* 个股轻量实时更新：仅前台+详情打开时每 5 秒拉一次报价 patch
     价格区 + 刷新盘口；关详情/离开股票页/切后台即停。交易下单仍实时取价。 */
  function startStkDetailPoll116(key, my) {
    if (stkDetailPoll116) { stkDetailPoll116.stop(); stkDetailPoll116 = null; }
    if (!P116) return;
    stkDetailPoll116 = P116.visiblePoll(async () => {
      if (my !== stkDetailSeq || curStockKey !== key) return;
      const pg = $('pageStock');
      if (!pg || pg.classList.contains('hidden') || $('stockDetail').classList.contains('hidden')) return;
      const d = await api('/api/stock/quote/' + encodeURIComponent(key) + '?candles=0').catch(() => null);
      if (!d || my !== stkDetailSeq) return;
      const q = d.quote, up = q.change_pct >= 0, col = up ? '#e60012' : '#00a651';
      const px = $('stkDPx116'), ch = $('stkDChg116'), at = $('stkDAt116');
      if (px) { px.textContent = Y(q.price_cents); px.style.color = col; }
      if (ch) { ch.style.color = col; ch.innerHTML = `${up ? '+' : '-'}${Y(Math.abs(Math.round(q.price_cents - q.prev_close_cents)))} ${PC(q.change_pct)}`; }
      if (at) at.textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
      const dv = $('stkDVol116'); if (dv) dv.textContent = stkVolText27(q);
      window.__stkQuote27 = q;
      loadStockBook21(key);
    }, 5000);
  }
  window.closeStockDetail = () => {
    stkDetailSeq++;
    if (stkDetailPoll116) { stkDetailPoll116.stop(); stkDetailPoll116 = null; }
    $('stockDetail').classList.add('hidden'); $('stockMain').classList.remove('hidden'); loadStockHome();
  };
  window.toggleWatch = async (key) => {
    const watch = await watchCached116();
    const on = !(watch || []).some(w => w.key === key);
    const r = await api('/api/stock/watch', { method: 'POST', body: { key, on } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return null;
    watchCache116 = { at: 0, list: null }; // 自选已变，缓存失效（下次读最新）
    window.__watchKeys27 = on
      ? [...new Set([...(window.__watchKeys27 || []), key])]
      : (window.__watchKeys27 || []).filter(k => k !== key);
    const b = $('stkWatchBtn'); if (b) b.textContent = on ? '★ 已自选' : '☆ 加自选';
    toast(on ? '已加自选' : '已取消自选');
    return on;
  };
  window.setStockTf = tf => { curTf = tf; document.querySelectorAll('.tf-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tf === tf)); loadKline(); };
  function renderKline116(d, tf, staleNote) {
    if (tf !== 'min' && (!d.candles || !d.candles.length)) { klineErr28('暂无 K 线数据'); return false; }
    if (tf === 'min' && (!d.intraday || !d.intraday.points || !d.intraday.points.length)) { klineErr28('暂无分时数据'); return false; }
    klineOk28();
    if (d.day_stats && $('stkDayStats')) {
      const s = d.day_stats, q = d.quote;
      const amt = s.vol * q.price_cents;
      $('stkDayStats').innerHTML = `
        <span>今开 <b class="stk-num">${Y(s.open)}</b></span><span>最高 <b class="stk-num" style="color:#e60012;">${Y(s.high)}</b></span>
        <span>最低 <b class="stk-num" style="color:#00a651;">${Y(s.low)}</b></span><span>昨收 <b class="stk-num">${Y(q.prev_close_cents)}</b></span>
        <span>成交量 <b class="stk-num">${(s.vol / 10000).toFixed(1)}万手</b></span><span>成交额 <b class="stk-num">¥${(amt / 100000000).toFixed(2)}亿</b></span>${staleNote ? `<span class="b-meta">${staleNote}</span>` : ''}`;
    }
    if (tf === 'min' && d.intraday) drawIntraday21(d.intraday, d.quote);
    else if (d.candles) drawK(d.candles, tf);
    return true;
  }
  async function loadKline() {
    /* (28) 超时 + 错误态；(v1.16) 按股+周期本地缓存：新鲜命中零请求直接画，
       过期命中先画旧图再后台刷新（弱网/超时保留旧图+标注，不白屏）；
       快速切周期旧响应按序号丢弃，绝不串图。 */
    const key = curStockKey, tf = curTf, my = ++klineSeq;
    const ck = key + '|' + tf;
    const ttl = KLINE_TTL116[tf] || 60000;
    const hit = klineCache116 ? klineCache116.get(ck, ttl) : null;
    if (hit && !hit.stale) { renderKline116(hit.value, tf, ''); return; }
    if (hit && hit.stale) renderKline116(hit.value, tf, '缓存数据，刷新中…');
    const d = await apiT8('/api/stock/kline/' + encodeURIComponent(key) + '?tf=' + tf + '&count=60').catch(() => null);
    if (my !== klineSeq || curStockKey !== key || curTf !== tf) return;
    if (!d) {
      if (hit) { renderKline116(hit.value, tf, '网络异常，显示缓存 K 线'); return; }
      klineErr28('K 线加载失败（网络异常或超时）'); return;
    }
    if (klineCache116) klineCache116.set(ck, d);
    renderKline116(d, tf, '');
    return;
  }
  /* (21) 分时图：价格折线 + 均价线 + 昨收基准虚线，红涨绿跌按相对昨收着色 */
  function drawIntraday21(intra, q) {
    const cv = $('kCanvas'); if (!cv || !intra.points.length) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth || 640, H = 300;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = '100%'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const dark = document.documentElement.dataset.theme === 'dark';
    const grid = dark ? '#2a2f3a' : '#e4e7ee', txt = dark ? '#9aa4b2' : '#8b91a1';
    const pts = intra.points, prev = intra.prev_close_cents || pts[0].price;
    let hi = Math.max(...pts.map(p => p.price), prev), lo = Math.min(...pts.map(p => p.price), prev);
    const pad = (hi - lo) * 0.08 || 10; hi += pad; lo -= pad;
    const X = i => 6 + i * ((W - 12) / Math.max(1, pts.length - 1));
    const Yv = v => 10 + (hi - v) / ((hi - lo) || 1) * (H - 44);
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i <= 3; i++) { const y = 10 + (H - 44) * i / 3; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    // 昨收基准
    ctx.strokeStyle = dark ? '#565f6e' : '#c3c9d4'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, Yv(prev)); ctx.lineTo(W, Yv(prev)); ctx.stroke(); ctx.setLineDash([]);
    const up = pts[pts.length - 1].price >= prev;
    const line = up ? '#e60012' : '#00a651';
    // 均价线
    ctx.strokeStyle = '#f5a623'; ctx.lineWidth = 1; ctx.beginPath();
    pts.forEach((p, i) => { const x = X(i), y = Yv(p.avg); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    // 价格线 + 面积
    ctx.beginPath();
    pts.forEach((p, i) => { const x = X(i), y = Yv(p.price); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = line; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.lineTo(X(pts.length - 1), H - 24); ctx.lineTo(X(0), H - 24); ctx.closePath();
    ctx.fillStyle = up ? 'rgba(230,0,18,.07)' : 'rgba(0,166,81,.07)'; ctx.fill();
    ctx.fillStyle = txt; ctx.font = '10px sans-serif';
    ctx.fillText((hi / 100).toFixed(2), 6, 12);
    ctx.fillText((lo / 100).toFixed(2), 6, H - 28);
    const f = new Date(pts[0].t), l = new Date(pts[pts.length - 1].t);
    const hm = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    ctx.fillText(hm(f), 6, H - 4);
    const lt = hm(l); ctx.fillText(lt, W - 6 - ctx.measureText(lt).width, H - 4);
  }
  function drawK(candles) {
    const cv = $('kCanvas'); if (!cv || !candles.length) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth || 640, H = 300;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = '100%'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const dark = document.documentElement.dataset.theme === 'dark';
    const grid = dark ? '#2a2f3a' : '#e4e7ee', txt = dark ? '#9aa4b2' : '#8b91a1';
    const volH = 52, priceH = H - volH - 18;
    const hi = Math.max(...candles.map(c => c.high)), lo = Math.min(...candles.map(c => c.low));
    const vmax = Math.max(...candles.map(c => c.vol));
    const X = i => 6 + i * ((W - 12) / candles.length);
    const Yv = v => 8 + (hi - v) / ((hi - lo) || 1) * (priceH - 16);
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i <= 3; i++) { const y = 8 + (priceH - 16) * i / 3; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    const w = Math.max(2.5, (W - 12) / candles.length * 0.62);
    candles.forEach((c, i) => {
      const up = c.close >= c.open, col = up ? '#e60012' : '#00a651';
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(X(i) + w / 2, Yv(c.high)); ctx.lineTo(X(i) + w / 2, Yv(c.low)); ctx.stroke();
      const y1 = Yv(Math.max(c.open, c.close)), y2 = Yv(Math.min(c.open, c.close));
      ctx.fillRect(X(i), y1, w, Math.max(1.2, y2 - y1));
      const vh = Math.max(1, c.vol / vmax * (volH - 8));
      ctx.globalAlpha = .75; ctx.fillRect(X(i), H - 14 - vh, w, vh); ctx.globalAlpha = 1;
    });
    const maLine = (key, col) => {
      ctx.strokeStyle = col; ctx.lineWidth = 1.1; ctx.beginPath(); let started = false;
      candles.forEach((c, i) => { if (c[key] == null) return; const x = X(i) + w / 2, y = Yv(c[key]); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); });
      ctx.stroke();
    };
    maLine('ma5', '#f5a623'); maLine('ma10', '#7c6cf0'); maLine('ma20', '#e06cb0');
    ctx.fillStyle = txt; ctx.font = '10px sans-serif';
    ctx.fillText((hi / 100).toFixed(2), 6, 12);
    ctx.fillText((lo / 100).toFixed(2), 6, priceH);
    const f = candles[0], l = candles[candles.length - 1];
    const fmtT = t => curTf === 'day' ? new Date(t).toISOString().slice(0, 10) : (new Date(t).getMonth() + 1) + '/' + new Date(t).getDate() + ' ' + String(new Date(t).getHours()).padStart(2, '0') + ':' + String(new Date(t).getMinutes()).padStart(2, '0');
    ctx.fillText(fmtT(f.t), 6, H - 2);
    const lt = fmtT(l.t); ctx.fillText(lt, W - 6 - ctx.measureText(lt).width, H - 2);
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  /* (27) 交易：市价走 stock2 通道（手续费/T+1/单位校验）；限价买入走委托；杠杆首次需风险确认 */
  function bindTrade27(key, q) {
    window.__trType27 = 'market'; window.__stkQuote27 = q;
    document.querySelectorAll('.tr-type27').forEach(b => b.onclick = () => {
      window.__trType27 = b.dataset.tt;
      document.querySelectorAll('.tr-type27').forEach(x => x.classList.toggle('active-chip', x === b));
      $('trLimitWrap27').classList.toggle('hidden', window.__trType27 !== 'limit');
      if (window.__trType27 === 'limit' && !$('trLimit27').value) $('trLimit27').value = (q.price_cents / 100).toFixed(2);
    });
    const upd = async () => {
      const el = $('trCalc27'); if (!el) return;
      const cfg = await stkConfig27();
      const shares = Number(($('trShares') || {}).value) || 0;
      const lev = Number(($('trLev27') || {}).value) || 1;
      const price = window.__trType27 === 'limit' && ($('trLimit27') || {}).value ? Math.round(Number($('trLimit27').value) * 100) : q.price_cents;
      const amount = price * shares;
      const margin = Math.ceil(amount / lev);
      const loan = amount - margin;
      const maint = 8000; /* v1.23.19 强平调参不下发前端，估算按默认80%并以服务端为准 */
      const liq = lev > 1 ? Math.max(0, Math.round(price * (1 - (maint / 10000) / lev))) : 0;
      const fee = Math.max(100, Math.round(amount * 3 / 10000)) + Math.round(amount * 1 / 10000); /* 费率调参不下发，默认口径估算 */
      // (38·AC2) 杠杆醒目提示：买入按钮上方红字标明倍数/保证金/强平价；按钮文案同步带倍数
      const buyBtn = $('trBuyBtn27');
      if (buyBtn) buyBtn.textContent = lev > 1 ? `买入（${lev} 倍杠杆）` : '买入';
      el.innerHTML = `${lev > 1 ? `<div style="color:#e60012; font-weight:700;">⚠️ ${lev} 倍杠杆：实扣保证金 ${Y(margin)}（名义 ${Y(amount)} 的 1/${lev}），借款 ${Y(loan)}，强平参考价 ${Y(liq)}；亏损按 ${lev} 倍放大</div>` : ''}名义金额 <b class="stk-num">${Y(amount)}</b> · 保证金占用 <b class="stk-num">${Y(margin)}</b>${lev > 1 ? ` · 借款 <b class="stk-num">${Y(loan)}</b> · 强平参考价 <b class="stk-num" style="color:#e60012;">${Y(liq)}</b>（浮亏达保证金 ${(maint / 100).toFixed(0)}% 强平，利息按日计提平仓扣除）` : ''} · 预估佣金+过户费 <b class="stk-num">${Y(fee)}</b> · <b>${esc(stkTNote27(cfg))}</b>`;
    };
    ['trShares', 'trLev27', 'trLimit27'].forEach(id => { const el = $(id); if (el) { el.addEventListener('input', upd); el.addEventListener('change', upd); } });
    /* (38·AC2) 杠杆默认 1 倍：每次新开交易面板都回到 1 倍（无杠杆），不跨会话沿用上次的高倍；
       用户每次需显式重选才生效，选高倍时买入按钮上方与确认环节均醒目提示。 */
    const levEl38 = $('trLev27'); if (levEl38) levEl38.value = '1';
    upd();
  }
  async function loadStockPeers27(key, sector) {
    const box = $('stkPeers27'); if (!box) return;
    const my = stkDetailSeq;
    const d = await api('/api/stock/list?sector=' + encodeURIComponent(sector || '') + '&size=7&sort=chg_desc').catch(() => null);
    if (my !== stkDetailSeq || curStockKey !== key || !$('stkPeers27')) return;
    const items = (d && d.items || []).filter(x => (x.market + ':' + x.code) !== key).slice(0, 6);
    box.innerHTML = items.length ? items.map(q => stkRowHtml27(q)).join('') : '<div class="empty-tip">暂无同行业标的</div>';
    bindStkRows27(box);
  }
  /* (38·AC2) 高倍杠杆买入确认：股数/价/名义/保证金/借款/强平价一次说清，用户点确认才下单 */
  async function confirmLevBuy27(key, shares, lev, priceCents) {
    if (lev <= 1) return true;
    const cfg = await stkConfig27();
    const amount = priceCents * shares;
    const margin = Math.ceil(amount / lev);
    const loan = amount - margin;
    const maint = 8000; /* v1.23.19 强平调参不下发前端，估算按默认80%并以服务端为准 */
    const liq = Math.max(0, Math.round(priceCents * (1 - (maint / 10000) / lev)));
    const fee = Math.max(100, Math.round(amount * 3 / 10000)) + Math.round(amount * 1 / 10000); /* 费率调参不下发，默认口径估算 */
    const nm = (window.__stkQuote27 && window.__stkQuote27.name) || key;
    return uiConfirm(`⚠️ ${lev} 倍杠杆买入确认\n\n${nm} ${shares} 股 @ ${Y(priceCents)}\n名义金额 ${Y(amount)} · 实扣保证金 ${Y(margin)} + 费用 ${Y(fee)} = ${Y(margin + fee)}\n借款 ${Y(loan)} · 强平参考价 ${Y(liq)}\n\n亏损按 ${lev} 倍放大，浮亏达保证金 ${(maint / 100).toFixed(0)}% 将被强平，利息按日计提。`, { danger: true, okText: `确认以 ${lev} 倍买入` });
  }
  window.doTrade27 = async (key, side) => {
    const shares = Number($('trShares').value);
    const lev = Number(($('trLev27') || {}).value) || 1;
    if (window.__trType27 === 'limit') {
      if (side === 'sell') return toast('限价卖出请在持仓上用止盈止损设置');
      const trig = Math.round(Number($('trLimit27').value) * 100);
      if (!trig || !shares) return toast('填写限价与股数');
      if (!await confirmLevBuy27(key, shares, lev, trig)) return;
      const pw = await pinPadAsk({ title: '限价买入确认', sub: '输入支付密码确认委托' }); if (pw === null) return;
      const r = await api('/api/stock2/orders', { method: 'POST', body: { code_key: key, kind: 'limit', side: 'buy', trigger_cents: trig, shares, leverage: lev, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) toast('限价委托已挂单，跌到 ' + Y(trig) + ' 自动成交（' + (r.t_note || r.t1_note || '') + '），可在「我的委托」撤销');
      return;
    }
    if (window.__tradeInflight1297) return toast('上一笔交易处理中，请勿重复点击');
    let pw = null;
    if (side === 'sell') {
      const q = window.__stkQuote27;
      if (!await uiConfirm('确认卖出 ' + shares + ' 股' + (q && q.name ? '「' + q.name + '」' : '') + '？')) return;
    }
    if (side === 'buy') {
      const q = window.__stkQuote27;
      if (!await confirmLevBuy27(key, shares, lev, q ? q.price_cents : 0)) return;
      pw = await pinPadAsk({ title: '买入确认', sub: '输入支付密码确认买入' }); if (pw === null) return;
    }
    const _idem1297 = 'stk' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const attempt = (faceTicket) => api('/api/stock2/trade', { method: 'POST', body: { code_key: key, side, shares, leverage: lev, idem_key: _idem1297, ...(pw ? { pay_password: pw } : {}), ...(faceTicket ? { face_ticket: faceTicket } : {}) } });
    window.__tradeInflight1297 = true;
    let r = await attempt().catch(async e => {
      /* (28) ⑤ 高倍杠杆人脸门：服务端要求核验 → 拉起扫脸（purpose=stock）拿 ticket 后原单重试一次 */
      if (e.code === 'FACE_REQUIRED' && typeof window.faceVerify52 === 'function') {
        toast('高倍杠杆开仓需先完成人脸核验');
        const v = await window.faceVerify52('stock').catch(() => null);
        if (v && v.ticket) return attempt(v.ticket).catch(e2 => { toast(e2.message); return null; });
        toast('人脸核验未完成，交易已取消'); return null;
      }
      if (/风险提示/.test(e.message)) {
        const ok = await uiConfirm('杠杆风险确认：杠杆会放大盈亏，浮亏达到保证金的设定比例将被强制平仓，借款利息按持仓时长计提。确认开通杠杆交易？');
        if (!ok) return null;
        await api('/api/stock2/lev-ack', { method: 'POST', body: {} }).catch(() => {});
        return attempt().catch(e2 => { toast(e2.message); return null; });
      }
      toast(uiErrText38(e)); return null;
    });
    window.__tradeInflight1297 = false;
    if (r) {
      const fee = r.fees ? r.fees.total : (r.fee_cents || 0);
      const nm = (window.__stkQuote27 && window.__stkQuote27.name) || key;
      // (38·AC2) 成交通知补全：股数/成交价/名义/实扣（保证金+费用）/杠杆一行说清，不再只写单价
      if (side === 'buy') {
        const nominal = r.amount_cents || (r.price_cents * shares);
        const margin = r.margin_cents != null ? r.margin_cents : Math.ceil(nominal / lev);
        toast(`买入成交：${nm} ${shares} 股 @ ${Y(r.price_cents)} · 名义 ${Y(nominal)} · ${lev} 倍杠杆 · 实扣保证金 ${Y(margin)}+费 ${Y(fee)}=${Y(margin + fee)} · ${r.t_note || r.t1_note || ''}`);
      } else toast(`卖出成交：${nm} ${shares} 股 @ ${Y(r.price_cents)} · 盈亏 ${Y(r.pnl_cents || 0)}（含费 ${Y(fee)}）`);
      openStockDetail(key);
    }
  };
  window.doShort27 = async (key) => {
    const cfgP111 = stkConfig27(); // (v1.11·I) 配置并行拉取，股数弹窗即时弹出；提交前仍校验开关
    const shares = await uiPrompt('做空股数（借券卖出，涨了会亏）'); if (!shares) return;
    const cfg = await cfgP111;
    if (cfg && !stkSw27(cfg).short) return toast('做空功能当前未开启（后台股票管控中心可开）');
    const levEl = $('trLev27'); const lev = levEl ? Number(levEl.value) || 1 : 1;
    const pw = await pinPadAsk({ title: '做空开仓确认', sub: '输入支付密码确认扣保证金' }); if (pw === null) return;
    const r = await api('/api/stock2/short/open', { method: 'POST', body: { code_key: key, shares: Number(shares), leverage: lev, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('做空开仓成功，保证金 ' + Y(r.margin_cents)); openShorts27(); }
  };
  /* ---------- 聊天新功能入口 ---------- */
  const _rm = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm(m);
    if ((m.type === 'dice' || m.type === 'rps') && row.querySelector('.bubble')) {
      try {
        const p = JSON.parse(m.content);
        const win = m.type === 'dice' ? (p.mine > p.theirs ? '发送者赢 🎉' : p.mine < p.theirs ? '对方赢' : '平局') : '';
        row.querySelector('.bubble').innerHTML = m.type === 'dice' ? `🎲 骰子对决：我掷出 <b>${p.mine}</b> 点 · 对方 <b>${p.theirs}</b> 点<div class="b-meta">${win}</div>` : `✊ 石头剪刀布：${esc(String(p.mine))} vs ${esc(String(p.theirs))}`;
      } catch {}
    }
    return row;
  };
  const _oc = openChat;
  openChat = async function (kind, id, name) {
    await _oc(kind, id, name);
    const bar = document.querySelector('.composer-tools');
    if (bar && kind === 'private') {
      if (!$('btnPlayF8')) {
        const b = document.createElement('button'); b.id = 'btnPlayF8'; b.className = 'ghost small'; b.textContent = '玩一把';
        b.onclick = async () => {
          const kind2 = await uiConfirm('想玩哪种小游戏？', { title: '群游戏', okText: '🎲 骰子对决', cancelText: '✊ 石头剪刀布' }) ? 'dice' : 'rps';
          await api('/api/f8/play', { method: 'POST', body: { peerId: id, kind: kind2 } }).catch(e => toast(uiErrText38(e)));
        };
        bar.appendChild(b);
      }
      if (!$('btnSchedF8')) {
        const b = document.createElement('button'); b.id = 'btnSchedF8'; b.className = 'ghost small'; b.textContent = '⏰ 定时发';
        b.onclick = async () => {
          const mins = Number(await uiPrompt('多少分钟后发送？', { def: '10' })); if (!mins) return;
          const content = await uiPrompt('发送内容'); if (!content) return;
          const r = await api('/api/f8/schedule-msg', { method: 'POST', body: { toId: id, content, send_at: Date.now() + mins * 60000 } }).catch(e => { toast(uiErrText38(e)); return null; });
          if (r) toast('⏰ 已预约，到点自动发出');
        };
        bar.appendChild(b);
      }
      // 置顶消息条 + 纪念日
      const pin = await api('/api/f8/pin/' + id).catch(() => null);
      const fd = await api('/api/f8/frienday/' + id).catch(() => null);
      const head = document.querySelector('.chat-head');
      if (head && !$('pinBarF8')) {
        const d = document.createElement('div'); d.id = 'pinBarF8'; d.className = 'b-meta'; d.style.cssText = 'padding:2px 10px; width:100%;';
        d.textContent = (pin && pin.message ? '📌 置顶：' + (pin.message.content || '').slice(0, 40) : ''); // (38·S) 相识天数下沉资料页，聊天头只留置顶
        head.appendChild(d);
      }
    }
  };
  /* 消息操作加「置顶」 */
  const _ma = msgAction;
  msgAction = function (act, m, row) {
    if (act === 'pin') {
      api('/api/f8/pin', { method: 'POST', body: { peerId: currentChat.id, msgId: m.id } }).then(() => toast('📌 已置顶到本会话')).catch(e => toast(uiErrText38(e)));
      return;
    }
    return _ma(act, m, row);
  };
  const _rm2 = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm2(m);
    const acts = row.querySelector && row.querySelector('.msg-actions');
    if (acts && currentChat.kind === 'private' && !acts.querySelector('[data-act="pin"]')) {
      const b = document.createElement('button'); b.dataset.act = 'pin'; b.textContent = '置顶';
      b.onclick = () => msgAction('pin', m, row);
      acts.appendChild(b);
    }
    return row;
  };
  /* 工具箱：金融玩法 */
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('🧾 借条', openIouF8);
    add('🐷 共同存钱罐', openSharedJarF8);
    add('📅 52周挑战', openChallengeF8);
  };
  window.openIouF8 = async () => {
    const d = await api('/api/f8/iou').catch(() => null); if (!d) return;
    openModal(`<h3>🧾 借条（有借有还，记信誉分）</h3>
      <h4>我借出的</h4>${d.lent.map(i => `<div class="board-item">${esc(i.peer_name)} · ${Y(i.amount_cents)} · ${i.status === 'active' ? '待还，到期 ' + new Date(i.due_at).toLocaleDateString('zh-CN') : '✅ 已还'}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <h4>我借入的</h4>${d.borrowed.map(i => `<div class="board-item">${esc(i.peer_name)} · ${Y(i.amount_cents)} · ${i.status === 'active' ? `<button class="ghost small" onclick="repayIouF8(${i.id})">还款</button>` : '✅ 已还清'}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="field"><label>借给好友 ID</label><input id="iouTo" type="number"></div>
      <div class="field"><label>金额（元）/ 天数</label><input id="iouAmt" type="number"><input id="iouDays" type="number" value="30"></div>
      <div class="field"><label>支付密码</label><input id="iouPw" type="password" maxlength="6"></div>
      <div class="row"><button class="primary" id="iouGo">打借条借出</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    bindPinField($('iouPw'), '借条借出 · 支付密码');
    $('iouGo').onclick = async () => {
      const r = await api('/api/f8/iou', { method: 'POST', body: { toId: Number($('iouTo').value), amount_cents: Math.round(Number($('iouAmt').value) * 100), days: Number($('iouDays').value), pay_password: $('iouPw').value } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('🧾 借条已生效'); openIouF8(); }
    };
  };
  window.repayIouF8 = async (id) => {
    const pw = await pinPadAsk({ title: '借条还款' }); if (pw === null) return;
    const r = await api('/api/f8/iou/' + id + '/repay', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('✅ 已还款，信誉分 +'); openIouF8(); }
  };
  window.openSharedJarF8 = async () => {
    const list = await api('/api/f8/shared-jar').catch(() => []);
    openModal(`<h3>🐷 共同存钱罐（和好友一起攒目标）</h3>
      ${(list || []).map(j => `<div class="board-item"><b>${esc(j.name)}</b> · 已存 ${Y(j.balance_cents)}${j.target_cents ? ' / 目标 ' + Y(j.target_cents) : ''}<div class="b-meta">${esc(j.a_name)} × ${esc(j.b_name)}</div><button class="ghost small" onclick="jarInF8(${j.id})">存入</button> <button class="ghost small" onclick="jarOutF8(${j.id})">取出</button></div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="field"><label>新罐子：名称 / 好友ID / 目标（元）</label><input id="sjName" placeholder="名称"><input id="sjPeer" type="number" placeholder="好友ID"><input id="sjTarget" type="number" placeholder="目标元"></div>
      <div class="row"><button class="primary" id="sjGo">建罐子</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('sjGo').onclick = async () => {
      const r = await api('/api/f8/shared-jar', { method: 'POST', body: { name: $('sjName').value, peerId: Number($('sjPeer').value), target_cents: Math.round(Number($('sjTarget').value || 0) * 100) } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('🐷 罐子建好了'); openSharedJarF8(); }
    };
  };
  window.jarInF8 = async (id) => {
    const amt = await uiPrompt('存入金额（元）'); if (!amt) return;
    const pw = await pinPadAsk({ title: '共同存钱罐存入' }); if (pw === null) return;
    const r = await api('/api/f8/shared-jar/' + id + '/in', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🐷 已存入，余额 ' + Y(r.balance_cents)); openSharedJarF8(); }
  };
  window.jarOutF8 = async (id) => {
    const amt = await uiPrompt('取出金额（元，取到你的钱包）'); if (!amt) return;
    const pw = await pinPadAsk({ title: '共同存钱罐取出' }); if (pw === null) return;
    const r = await api('/api/f8/shared-jar/' + id + '/out', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🐷 已取出到钱包，罐里还剩 ' + Y(r.balance_cents)); openSharedJarF8(); }
  };
  window.openChallengeF8 = async () => {
    const d = await api('/api/f8/challenge').catch(() => null); if (!d) return;
    openModal(`<h3>📅 52 周存钱挑战</h3>
      <div class="board-item">已完成 ${d.done.length} 周 · 累计 ${Y(d.total_cents)} · 可取回 ${Y(d.available_cents || 0)}<div class="b-meta">规则：第 N 周存 N 元，52 周存满 ¥1378；存的钱随时可取回钱包</div></div>
      ${d.next_week <= 52 ? `<div class="row"><button class="primary" id="chGo">完成第 ${d.next_week} 周（存 ${Y(d.next_amount_cents)}）</button></div>` : '<div class="empty-tip">🎉 挑战完成，封神！</div>'}
      ${(d.available_cents || 0) > 0 ? '<div class="row"><button class="ghost" id="chOut">取回全部已存到钱包（验支付密码）</button></div>' : ''}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const b = $('chGo');
    if (b) b.onclick = async () => {
      const pw = await pinPadAsk({ title: '52 周挑战存钱' }); if (pw === null) return;
      const r = await api('/api/f8/challenge/do', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('📅 第 ' + r.week_no + ' 周完成'); openChallengeF8(); }
    };
    const ob = $('chOut');
    if (ob) ob.onclick = async () => {
      const pw = await pinPadAsk({ title: '52 周挑战取回' }); if (pw === null) return;
      const r = await api('/api/f8/challenge/withdraw', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('已取回 ' + Y(r.amount_cents) + ' 到钱包'); openChallengeF8(); }
    };
  };
})();
