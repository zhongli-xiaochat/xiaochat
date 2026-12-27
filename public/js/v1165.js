/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.16.5 虚拟股票实时跳动 + 公司文字徽标 + 人脸算法优化授权（v1.17.0：100ms紧凑短键expand+126家品牌表对接 src/data/company-brands.json）
   纯虚拟娱乐不对接真实股市；公司图标为名称首字+品牌色块文字徽标（不嵌入商标原图）。 */
(function () {
  'use strict';
  var cache = {}; try { cache = JSON.parse(localStorage.getItem('xc_stock_live1165') || '{}'); } catch (e) {}
  var subscribed = '', lastSeq = 0, nameCache = {}, lastExtreme = 0, rafPending = false, pendingItems = null;
  var css = document.createElement('style');
  css.textContent = [
    '.xc-live-ic{display:inline-flex;vertical-align:-3px;margin-left:5px;width:18px;height:18px}',
    '.xc-live-ic svg{width:18px;height:18px;overflow:visible}',
    '.xc-st-up{color:#e60012}.xc-st-down{color:#5b4bc4}.xc-st-flat{color:#8a8f98}.xc-st-surge{color:#ff2d20}.xc-st-plunge{color:#3b2d8f}',
    '@keyframes xcPulse{0%{transform:scale(1)}50%{transform:scale(1.28)}100%{transform:scale(1)}}',
    '@keyframes xcSink{0%{transform:translateY(0)}50%{transform:translateY(2.5px)}100%{transform:translateY(0)}}',
    '@keyframes xcSway{0%,100%{transform:rotate(-9deg)}50%{transform:rotate(9deg)}}',
    '@keyframes xcFlash{0%,100%{opacity:1}50%{opacity:.25}}',
    '/* v1.21.6 消闪：状态图标静态不再跳动 */',
    '',
    '',
    '.xc-co-badge{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9px;color:#fff;font-weight:800;font-size:14px;flex:none;margin-right:8px;text-shadow:0 1px 2px rgba(0,0,0,.25)}',
    '.xc-live-aux{display:flex;gap:10px;align-items:center;font-size:11.5px;color:#6e6e73;margin-top:2px;flex-wrap:wrap}',
    '.xc-volbar{display:inline-block;width:26px;height:10px;vertical-align:-1px}.xc-volbar i{display:block;height:100%;background:currentColor;border-radius:2px;transition:width .25s}',
    '.xc-heat{display:inline-block;transition:transform .25s}',
    '.xc-ticker{display:flex;gap:8px;overflow-x:auto;padding:7px 2px;-webkit-overflow-scrolling:touch}',
    '.xc-ticker span{flex:none;background:rgba(127,127,127,.12);border-radius:99px;padding:4px 10px;font-size:12px;white-space:nowrap}',
    '.stk-row.xc-pulse-up{box-shadow:inset 3px 0 0 #e60012}.stk-row.xc-pulse-down{box-shadow:inset 3px 0 0 #5b4bc4}',
    '/* v1.21.6 消闪：暴涨暴跌行不再闪烁 */',
    '.xc-extreme{position:fixed;left:10px;right:10px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:190001;background:rgba(10,17,31,.96);color:#fff;border:1px solid rgba(45,212,191,.4);border-radius:14px;padding:10px 14px;font-size:14px;box-shadow:0 12px 32px rgba(0,0,0,.45);text-align:left}',
    '.xc-optin{border:1px solid rgba(127,127,127,.25);border-radius:14px;padding:13px;margin:12px 0;line-height:1.65;font-size:13.5px}'
  ].join('');
  document.head.appendChild(css);
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function Y(c) { return '¥' + (Number(c || 0) / 100).toFixed(2); }
  var PATHS = {
    up: '<path d="M12 20V6M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 3c1.8 2.6 4 4.3 4 7a4 4 0 1 1-8 0c0-1.6.8-2.8 1.8-4 .4 1 1 1.7 2.2 2.2C11.6 6.6 11.6 4.7 12 3z" fill="currentColor" opacity=".85"/>',
    down: '<path d="M12 4v14M6 13l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 4l4 5-3 1 5 5M19 4l-3 6 3 2" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".7"/>',
    flat: '<path d="M4 12h16M4 12l3-3M4 12l3 3M20 12l-3-3M20 12l-3 3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/>',
    surge: '<path d="M13 2L5 13h5l-2 9 9-12h-5l1-8z" fill="currentColor"/><path d="M12 22V8M8 12l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".65"/>',
    plunge: '<path d="M4 4l6 7-4 1 7 8M20 4l-5 6 4 2-6 8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 4v13M7 13l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" opacity=".7"/>'
  };
  function icon(state) { return '<span class="xc-live-ic xc-st-' + state + ' xc-anim-' + state + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + (PATHS[state] || PATHS.flat) + '</svg></span>'; }
  var BRAND = { '腾讯': '#1a9e54', '阿里': '#e65c00', '美团': '#c99300', '小米': '#e65100', '京东': '#c81623', '百度': '#315efb', '茅台': '#a31f34', '比亚迪': '#c8102e', '宁德': '#0057a8', '平安': '#e87722', '招商': '#c8102e', '美的': '#0093d6', '华为': '#c7000b', '苹果': '#555', '微软': '#2b7cd3', '英伟达': '#4c8c00', '特斯拉': '#cc0000', '谷歌': '#4285f4', '亚马逊': '#e47911', '网易': '#d43d2a', '拼多多': '#e02e24' };
  /* v1.17.0 品牌表：数据源 src/data/company-brands.json（126家真实公司名+品牌色+首字，无商标图/无外部URL），
     此处为其前端内嵌副本 [首字, 品牌色hex]；改 json 后须同步重生成本表。 */
  var BRAND_BY_KEY = {"US:AAPL":["苹","555555"],"US:MSFT":["微","2B7CD3"],"US:NVDA":["英","76B900"],"US:AMZN":["亚","FF9900"],"US:GOOGL":["谷","4285F4"],"US:META":["M","0866FF"],"US:TSLA":["特","E82127"],"US:AMD":["超","ED1C24"],"US:NFLX":["奈","E50914"],"US:JPM":["摩","117ACA"],"US:V":["维","1A1F71"],"US:LLY":["礼","D52B1E"],"US:WMT":["沃","0071CE"],"US:MA":["万","EB001B"],"US:COST":["开","E31837"],"US:UNH":["联","002677"],"US:XOM":["埃","D22630"],"US:BABA":["阿","FF6A00"],"US:PDD":["拼","E02E24"],"US:COIN":["C","0052FF"],"US:BRK/B":["伯","003DA5"],"US:AVGO":["博","CC092F"],"US:TSM":["台","C8102E"],"US:HD":["家","F96302"],"US:PG":["宝","003DA5"],"US:CRM":["赛","00A1E0"],"US:ORCL":["甲","C74634"],"US:ADBE":["奥","FA0F00"],"US:QCOM":["高","3253DC"],"US:INTC":["英","0068B5"],"US:TXN":["德","CC0000"],"US:AMAT":["应","E31837"],"US:MU":["美","0091DA"],"US:PLTR":["帕","101113"],"US:UBER":["优","000000"],"US:ABNB":["爱","FF5A5F"],"US:PYPL":["贝","003087"],"US:DIS":["迪","113CCF"],"US:NKE":["耐","111111"],"US:SBUX":["星","00704A"],"US:MCD":["麦","FFC72C"],"US:KO":["可","F40009"],"US:PEP":["百","004B93"],"US:BAC":["美","E31837"],"US:GS":["高","7399C6"],"US:MS":["摩","002D72"],"US:ASML":["阿","0F238C"],"US:ARM":["安","0091BD"],"US:CRWD":["C","E01F26"],"US:PANW":["派","FA582D"],"US:SNOW":["雪","29B5E8"],"US:DDOG":["数","632CA6"],"US:NET":["C","F38020"],"US:LI":["理","1A1A1A"],"US:XPEV":["小","FF6A00"],"US:BIDU":["百","2932E1"],"US:JD":["京","C9161D"],"US:NTES":["网","D43D2A"],"US:TCOM":["携","287DFA"],"US:NIO":["蔚","00BEBE"],"HK:00700":["腾","1A9E54"],"HK:09988":["阿","FF6A00"],"HK:03690":["美","C99300"],"HK:01810":["小","FF6900"],"HK:09618":["京","C9161D"],"HK:09888":["百","2932E1"],"HK:00941":["移","0085CA"],"HK:01299":["友","D31145"],"HK:02318":["平","E87722"],"HK:01211":["比","D71920"],"HK:02015":["理","1A1A1A"],"HK:09866":["蔚","00BEBE"],"HK:09868":["小","FF6A00"],"HK:02269":["药","005EB8"],"HK:06618":["京","C9161D"],"HK:01024":["快","FF4906"],"HK:09999":["网","D43D2A"],"HK:09626":["哔","00A1D6"],"HK:00883":["海","C8102E"],"HK:00939":["建","003B71"],"HK:01398":["工","C7000B"],"HK:00005":["汇","DB0011"],"HK:00388":["港","E31837"],"HK:02899":["紫","8C1D40"],"HK:02382":["舜","0057A8"],"HK:00285":["比","D71920"],"HK:09961":["携","287DFA"],"HK:02020":["安","E60012"],"HK:02331":["李","E60012"],"HK:06862":["海","E60012"],"HK:09633":["农","C8102E"],"HK:06160":["百","005EB8"],"HK:01093":["石","0057A8"],"HK:01772":["赣","0057A8"],"A:600519":["茅","A31F34"],"A:000858":["五","174B8C"],"A:600036":["招","C8102E"],"A:601318":["平","E87722"],"A:300750":["宁","0057A8"],"A:002594":["比","D71920"],"A:600900":["长","0066A4"],"A:601012":["隆","009944"],"A:000333":["美","0093D6"],"A:600276":["恒","00529B"],"A:300760":["迈","0057A8"],"A:603259":["药","005EB8"],"A:688981":["芯","00A5A8"],"A:002415":["海","E60012"],"A:000725":["京","0057A8"],"A:601899":["紫","8C1D40"],"A:600030":["信","B31B34"],"A:002475":["立","0057A8"],"A:300059":["东","E60012"],"A:688256":["寒","0057A8"],"A:002230":["科","0057A8"],"A:600887":["伊","009944"],"A:000001":["平","E87722"],"A:601166":["兴","003B71"],"A:600309":["万","0057A8"],"A:002714":["牧","009944"],"A:300124":["汇","0057A8"],"A:688111":["金","E60012"],"A:603501":["韦","0057A8"],"A:600585":["海","0057A8"],"HK:01888":["建","0057A8"],"HK:02162":["康","005EB8"]};
  function badge(name, key) {
    var n = String(name || '?'), color = null, ch = null;
    var hit = key && BRAND_BY_KEY[key];
    if (hit) { ch = hit[0]; color = '#' + hit[1]; }
    if (!color) { for (var k in BRAND) if (n.indexOf(k) >= 0) { color = BRAND[k]; break; } }
    if (!color) { var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360; color = 'hsl(' + h + ',52%,42%)'; }
    if (!ch) ch = /[A-Za-z]/.test(n[0]) ? n.slice(0, 2).toUpperCase() : n[0];
    return '<span class="xc-co-badge" style="background:' + color + '" title="公司文字徽标（非商标原图）">' + esc(ch) + '</span>';
  }
  window.xcCompanyBadge1165 = badge; window.xcLiveIcon1165 = icon;
  function rows() { return document.querySelectorAll('#pageStock .stk-row27[data-skey], #pageStock .stk-row[data-xcarg1]'); }
  function keyOf(row) { return row.dataset.skey || row.dataset.xcarg1 || ''; }
  function decorate() {
    var keys = [];
    rows().forEach(function (row) {
      var key = keyOf(row); if (!key || key === 'GOLD') return; keys.push(key);
      if (!row.querySelector('.xc-co-badge')) {
        var b = row.querySelector('b'); var name = b ? b.textContent : key;
        nameCache[key] = name; row.insertAdjacentHTML('afterbegin', badge(name, key));
      }
      /* v1.21.5 根治重叠：盘口小字只能挂主列第二行。旧版 querySelector('span')
         取到的是刚插入的公司徽标 span，量/热度/买一卖一全塞进徽标里与名称重叠。 */
      var mainCol = row.querySelector('.stk-main');
      var stray = row.querySelector('.xc-co-badge .xc-live-aux'); if (stray) stray.remove();
      if (mainCol && !mainCol.querySelector('.xc-live-aux')) {
        var aux = document.createElement('div'); aux.className = 'xc-live-aux'; aux.innerHTML = '<span>实时连接中…</span>';
        mainCol.appendChild(aux);
      }
      var t = cache[key]; if (t) paint(row, t);
    });
    // 详情页徽标+图标
    var dn = document.querySelector('#stockDetail .stk-d-name');
    if (dn && !dn.querySelector('.xc-co-badge')) { var b2 = dn.querySelector('b'); var dnName = b2 ? b2.textContent : ''; var wbEl = document.getElementById('stkWatchBtn'); var dnKey = wbEl && wbEl.dataset ? wbEl.dataset.xcarg1 : ''; if (dnKey && dnName) nameCache[dnKey] = dnName; dn.insertAdjacentHTML('afterbegin', badge(dnName, dnKey)); }
    var detailKey = null;
    var wb = document.getElementById('stkWatchBtn'); if (wb) detailKey = wb.dataset.xcarg1;
    if (detailKey) keys.push(detailKey);
    subscribe(keys);
    ensureTicker(keys);
  }
  function ensureTicker(keys) {
    var main = document.getElementById('stockMain'); if (!main || main.classList.contains('hidden')) return;
    var tk = document.getElementById('xcTicker1165');
    if (!tk) { tk = document.createElement('div'); tk.id = 'xcTicker1165'; tk.className = 'xc-ticker'; tk.innerHTML = '<span>实时行情连接中…</span>'; main.insertBefore(tk, main.firstChild); }
    var items = keys.slice(0, 12).map(function (k) { return cache[k]; }).filter(Boolean);
    var _tkHtml = items.length ? items.map(function (t) {
      return '<span class="xc-st-' + t.state + '">' + esc(t.name) + ' ' + Y(t.price_cents) + ' ' + (t.change_pct >= 0 ? '+' : '') + t.change_pct.toFixed(2) + '%' + icon(t.state) + '</span>';
    }).join('') : '';
    if (_tkHtml && tk._lastHtml !== _tkHtml) { tk._lastHtml = _tkHtml; tk.innerHTML = _tkHtml; }
  }
  function paint(row, t) {
    var limKey = t.limit_up ? 'lu' : t.limit_down ? 'ld' : '';
    if (row.dataset.xcPx === String(t.price_cents) && row.dataset.xcState === t.state && row.dataset.xcLim === limKey) return;
    row.dataset.xcPx = String(t.price_cents); row.dataset.xcLim = limKey;
    if (row.dataset.xcState !== t.state) { row.dataset.xcState = t.state;
      row.classList.remove('xc-pulse-up', 'xc-pulse-down', 'xc-pulse-surge', 'xc-pulse-plunge');
      row.classList.add('xc-pulse-' + t.state); } /* v1.21.3 去强制回流防卡顿闪现 */
    var px = row.querySelector('.stk-px116'); if (px) px.textContent = Y(t.price_cents);
    var pc = row.querySelector('.stk-pc116');
    if (pc) pc.innerHTML = '<span class="xc-st-' + t.state + '">' + (t.change_pct >= 0 ? '+' : '') + t.change_pct.toFixed(2) + '%</span>' + icon(t.state);
    var aux = row.querySelector('.xc-live-aux');
    if (aux) {
      var volPct = Math.min(100, Math.round(t.vol_shares / 12000));
      /* v1.21.5 盘口第二行纯文字：去掉量条/热度缩放图标（transform 缩放压字重叠的来源之一） */
      aux.innerHTML =
        '<span>量 ' + Math.round(t.vol_shares / 100) + '手</span>' +
        '<span>热度 ' + t.heat + '</span>' +
        '<span>买一 ' + Y(t.bid_cents) + '×' + Math.round(t.bid_qty / 100) + '</span><span>卖一 ' + Y(t.ask_cents) + '×' + Math.round(t.ask_qty / 100) + '</span>' +
        (t.limit_up ? '<b class="xc-st-surge">已涨停封板</b>' : t.limit_down ? '<b class="xc-st-plunge">已跌停封板</b>' : '') +
        (t.big ? '<b class="xc-st-' + (t.big === 'buy' ? 'surge' : 'plunge') + '">' + (t.big === 'buy' ? '大单扫货' : '大单砸盘') + '</b>' : '');
    }
  }
  function paintDetail(t) {
    var px = document.getElementById('stkDPx116'); if (!px) return;
    var wb = document.getElementById('stkWatchBtn'); if (!wb || wb.dataset.xcarg1 !== t.key) return;
    px.textContent = Y(t.price_cents);
    var chg = document.getElementById('stkDChg116');
    if (chg) chg.innerHTML = '<span class="xc-st-' + t.state + '">' + (t.change_pct >= 0 ? '+' : '') + t.change_pct.toFixed(2) + '%</span>' + icon(t.state) +
      ' <span style="font-size:12px;color:#6e6e73">量' + Math.round(t.vol_shares / 100) + '手 · 热度' + t.heat + ' · 买一' + Y(t.bid_cents) + ' 卖一' + Y(t.ask_cents) + (t.big ? ' · ' + (t.big === 'buy' ? '大单扫货' : '大单砸盘') : '') + '</span>';
    var at = document.getElementById('stkDAt116'); if (at) at.textContent = '实时 ' + new Date(t.at).toLocaleTimeString('zh-CN');
  }
  var extremeQueue = {};
  function extreme(t) { /* v1.21.3 只推极端(|涨跌|>=9.5%)、5分钟合并一条、可关、仅股票页可见时 */
    if ((t.state !== 'surge' && t.state !== 'plunge') || Math.abs(t.change_pct) < 9.5) return;
    extremeQueue[t.key] = t;
    var now = Date.now();
    if (now - lastExtreme < 300000 || document.hidden) return;
    try { if (localStorage.getItem('xc_extreme_off') === '1') return; } catch (e) {}
    var pg = document.getElementById('pageStock');
    if (!pg || pg.classList.contains('hidden')) return;
    var list = Object.values(extremeQueue); extremeQueue = {}; lastExtreme = now;
    list.sort(function (a, b) { return Math.abs(b.change_pct) - Math.abs(a.change_pct); });
    var t0 = list[0];
    var el = document.createElement('div'); el.className = 'xc-extreme';
    el.innerHTML = icon(t0.state) + '<b>' + esc(t0.name) + '</b> ' + (t0.state === 'surge' ? '暴涨' : '暴跌') + ' ' + (t0.change_pct >= 0 ? '+' : '') + t0.change_pct.toFixed(2) + '%' + (list.length > 1 ? ' 等 ' + list.length + ' 只异动' : '') + '<span style="margin-left:auto;opacity:.7">✕</span>';
    el.onclick = function () { el.remove(); };
    document.body.appendChild(el); setTimeout(function () { el.remove(); }, 3500);
  }
  function applyItems(items) {
    items.forEach(function (t) { cache[t.key] = t; });
    var _now = Date.now(); if (_now - (applyItems._lsAt || 0) > 5000) { applyItems._lsAt = _now;
      try { localStorage.setItem('xc_stock_live1165', JSON.stringify(cache)); } catch (e) {} }
    var byKey = {}; items.forEach(function (t) { byKey[t.key] = t; });
    rows().forEach(function (row) { var t = byKey[keyOf(row)]; if (t) paint(row, t); });
    items.forEach(function (t) { paintDetail(t); extreme(t); });
    ensureTicker(Object.keys(cache));
  }
  /* v1.17.0 紧凑短键还原（与服务端 stock-live.compact 同口径）；长字段旧包直接透传 */
  var CODE_STATE = { 1: 'up', '-1': 'down', 0: 'flat', 2: 'surge', '-2': 'plunge' };
  function expandItem(o, at) {
    if (!o || o.key) { if (o && o.key && o.name) nameCache[o.key] = o.name; return o; }
    return { key: o.k, code: String(o.k).split(':')[1] || '', name: nameCache[o.k] || (cache[o.k] && cache[o.k].name) || o.k,
      price_cents: o.p, base_cents: o.b, prev_close_cents: o.pc, change_pct: o.c, jump_pct: o.j,
      state: CODE_STATE[o.s] || 'flat', vol_shares: o.v, heat: o.h, bid_cents: o.bd, ask_cents: o.ak,
      bid_qty: o.bq, ask_qty: o.aq, big: o.g === 1 ? 'buy' : o.g === -1 ? 'sell' : '', suspended: !!o.u, limit_up: !!o.lu, limit_down: !!o.ld, at: at || Date.now() };
  }
  function onTick(d) {
    if (!d || !d.items) return;
    if (d.seq && d.seq < lastSeq) return; lastSeq = d.seq || lastSeq;
    var items = d.items.map(function (o) { return expandItem(o, d.at); });
    if (d.snapshot) { applyItems(items); return; }
    pendingItems = pendingItems || {};
    items.forEach(function (t) { pendingItems[t.key] = t; }); /* v1.21.6 合并 diff，5 秒静默刷一次 */
    if (rafPending) return; rafPending = true;
    setTimeout(function () { rafPending = false; var list = Object.values(pendingItems || {}); pendingItems = null;
      if (list.length && !document.hidden) applyItems(list); }, 5000);
  }
  function sock() { try { return (typeof socket !== 'undefined' && socket) || window.socket || null; } catch (e) { return window.socket || null; } }
  function subscribe(keys) {
    keys = Array.from(new Set(keys.filter(Boolean))).slice(0, 200);
    if (!keys.length) return;
    var sig = keys.slice().sort().join(',');
    var s = sock();
    if (sig === subscribed && s && s.connected) return;
    subscribed = sig;
    if (s) {
      if (!s.__xcLive1165) { s.__xcLive1165 = true; s.on('stock:tick', onTick); s.on('connect', function () { subscribed = ''; decorate(); syncCheck(); }); }
      s.emit('stock:subscribe', { keys: keys });
    }
  }
  function syncCheck() { // 回前台/重连状态比对：先渲染缓存，再向服务端校准
    applyItems(Object.values(cache));
    var keys = subscribed ? subscribed.split(',') : [];
    if (!keys.length || typeof api !== 'function') return;
    api('/api/stock/live?keys=' + encodeURIComponent(keys.join(','))).then(function (d) { if (d && d.items) onTick(d); }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) syncCheck(); });
  var deb = null;
  new MutationObserver(function () {
    var pg = document.getElementById('pageStock');
    if (!pg || pg.classList.contains('hidden')) return;
    clearTimeout(deb); deb = setTimeout(decorate, 180);
  }).observe(document.body, { childList: true, subtree: true });

  /* ---- 人脸算法优化授权（独立层，默认不参与） ---- */
  function optinHtml(st) {
    return st = (st && st.data) || st || {}; /* (v1.23.2) 接口返回 {code,ok,data}，旧版未解包导致条数 undefined、状态恒未参与 */
    return '<div class="xc-optin" id="xcFaceOptin"><b>人脸算法优化授权（默认开启，可关闭）</b>' +
      '<div>开启后，仅把<b>脱敏统计</b>（姿态/光线/质量分桶、识别成败与失败原因）用于提升通用识别能力（如暗光、侧脸、遮挡）。<b>不保存原图用于训练、不保存特征向量、不建立跨用户人脸库、不会拿你的人脸去识别别人。</b>关闭不影响人脸登录/支付。随时可关闭，并可清除已提交的脱敏样本；授权、关闭、清除均记录审计。</div>' +
      '<div style="margin:8px 0">当前状态：<b>' + (st.opted ? '已开启' : '已关闭') + '</b> · 已提交脱敏样本 ' + (Number(st.samples) || 0) + ' 条' + '</div>' +
      (st.opted
        ? '<button class="ghost small" onclick="xcFaceOptinWithdraw()">关闭授权</button> <button class="ghost small" onclick="xcFaceOptinClear()">清除已提交样本</button>'
        : '<button class="primary small" style="margin-top:8px" onclick="xcFaceOptinConsent()">开启授权</button> <button class="ghost small" onclick="xcFaceOptinClear()">清除已提交样本</button>') +
      '</div>';
  }
  function renderOptin() {
    var host = document.getElementById('f52Body'); if (!host || typeof api !== 'function') return;
    api('/api/v1165/face-optin').then(function (st) {
      var old = document.getElementById('xcFaceOptin'); if (old) old.remove();
      host.insertAdjacentHTML('beforeend', optinHtml(st));
    }).catch(function () {});
  }
  window.xcFaceOptinConsent = function () {
    api('/api/v1165/face-optin/consent', { method: 'POST', body: { agree: true, checked: true } })
      .then(function () { if (window.toast) toast('已开启算法优化授权'); renderOptin(); })
      .catch(function (e) { if (window.toast) toast(e.message || '开启失败'); });
  };
  window.xcFaceOptinWithdraw = function () {
    api('/api/v1165/face-optin/withdraw', { method: 'POST', body: {} })
      .then(function () { if (window.toast) toast('已关闭授权'); renderOptin(); }).catch(function () {});
  };
  window.xcFaceOptinClear = function () {
    api('/api/v1165/face-optin/clear', { method: 'POST', body: {} })
      .then(function (d) { if (window.toast) toast('已清除 ' + (((d && d.data) || d || {}).deleted || 0) + ' 条脱敏样本'); renderOptin(); }).catch(function () {});
  };
  // 人脸设置页渲染后注入（观察 f52Body 出现）
  var optDeb = null;
  new MutationObserver(function () {
    if (!document.getElementById('f52Body') || document.getElementById('xcFaceOptin')) return;
    clearTimeout(optDeb); optDeb = setTimeout(renderOptin, 250);
  }).observe(document.body, { childList: true, subtree: true });
  window.__xcLive1165 = { cache: function () { return cache; }, sync: syncCheck, decorate: decorate };
})();
