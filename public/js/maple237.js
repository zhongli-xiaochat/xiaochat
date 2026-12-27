/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.237 枫叶对战前端：10 只 A 股对战房（玩法借鉴 MapleStock，自研实现）。
 * 原生 JS 无外部依赖，K 线 Canvas 自绘（红涨绿跌），SSE fetch 流式订阅带
 * Authorization 头，失败降级 1s 轮询。纯站内虚拟模拟。 */
(function () {
'use strict';
if (window.__xcMaple237) return;
window.__xcMaple237 = true;

var RED = '#f6465d', GREEN = '#2ebd85', GOLD = '#f0b90b';
var st = {
  open: false, tab: 'market', data: null, me: null, joined: false,
  code: '600519', days: 30, klines: [], rank: null, trades: [],
  offset: 0, abort: null, pollTimer: null, cdTimer: null, crashedRound: 0,
  root: null, els: {},
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function yuan(cents) {
  var v = (Number(cents) || 0) / 100;
  return '¥' + v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function price(cents) { return ((Number(cents) || 0) / 100).toFixed(2); }
function pct(v) { v = Number(v) || 0; return (v > 0 ? '+' : '') + v.toFixed(2) + '%'; }
function token() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
function api(path, opts) {
  opts = opts || {};
  return fetch('/api/maple' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(function (r) { return r.json(); }).then(function (j) {
    if (j.code !== 0) throw new Error(j.msg || '请求失败');
    return j.data;
  });
}
function island(amountCents, isExpense) {
  try {
    if (typeof window.xcIsland === 'function') {
      window.xcIsland({
        kind: isExpense ? 'expense' : 'income',
        title: isExpense ? '已扣除' : '已到账', sub: '', detail: '',
        amount_cents: isExpense ? -Math.abs(amountCents) : Math.abs(amountCents),
        duration: 2600, priority: 1,
      });
      return;
    }
  } catch (e) {}
  if (typeof window.toast === 'function') window.toast((isExpense ? '已扣除 ' : '已到账 ') + yuan(amountCents));
}
function toastMsg(m) { if (typeof window.toast === 'function') window.toast(m); }

/* ---------- 样式（液态玻璃 + 深色交易风） ---------- */
function injectCss() {
  if (document.getElementById('xcMaple237Css')) return;
  var css = [
    '#xcMaple237{position:fixed;inset:0;z-index:2147482000;background:radial-gradient(120% 90% at 50% 0%,#1c2436 0%,#0b0e14 55%);color:#eaecef;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;display:flex;flex-direction:column}',
    '#xcMaple237 .mp-head{padding:calc(env(safe-area-inset-top,0px) + 12px) 16px 8px;display:flex;align-items:center;gap:10px}',
    '#xcMaple237 .mp-title{font-size:19px;font-weight:800}',
    '#xcMaple237 .mp-sub{font-size:11px;color:#848e9c}',
    '#xcMaple237 .mp-close{margin-left:auto;width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;font-size:16px;cursor:pointer;backdrop-filter:blur(12px)}',
    '#xcMaple237 .mp-cd{margin:4px 16px 10px;padding:14px;border-radius:18px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);backdrop-filter:blur(16px);text-align:center}',
    '#xcMaple237 .mp-cd-num{font-size:40px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:1px;line-height:1.1}',
    '#xcMaple237 .mp-cd-num.warn{color:' + GOLD + '}',
    '#xcMaple237 .mp-cd-num.danger{color:' + RED + ';animation:mpPulse .6s ease-in-out infinite alternate}',
    '@keyframes mpPulse{from{transform:scale(1);opacity:1}to{transform:scale(1.06);opacity:.75}}',
    '#xcMaple237 .mp-crash{display:none;margin:0 16px 10px;padding:12px;border-radius:14px;background:linear-gradient(90deg,rgba(246,70,93,.28),rgba(246,70,93,.12));border:1px solid rgba(246,70,93,.55);color:#ffb3bc;font-weight:700;text-align:center}',
    '#xcMaple237 .mp-tabs{display:flex;gap:6px;margin:0 16px 10px;padding:4px;border-radius:14px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08)}',
    '#xcMaple237 .mp-tab{flex:1;padding:9px 0;border:0;border-radius:10px;background:transparent;color:#848e9c;font-size:15px;font-weight:600;cursor:pointer}',
    '#xcMaple237 .mp-tab.on{background:rgba(255,255,255,.14);color:#fff}',
    '#xcMaple237 .mp-body{flex:1;overflow-y:auto;padding:0 16px calc(env(safe-area-inset-bottom,0px) + 20px);-webkit-overflow-scrolling:touch}',
    '#xcMaple237 .mp-card{border-radius:18px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);backdrop-filter:blur(16px);padding:14px;margin-bottom:12px}',
    '#xcMaple237 .mp-row{display:flex;align-items:center;gap:10px;padding:12px 4px;border-bottom:1px solid rgba(255,255,255,.06);cursor:pointer}',
    '#xcMaple237 .mp-row:last-child{border-bottom:0}',
    '#xcMaple237 .mp-name{font-weight:700;font-size:16px}',
    '#xcMaple237 .mp-code{font-size:12px;color:#848e9c}',
    '#xcMaple237 .mp-price{margin-left:auto;text-align:right;font-variant-numeric:tabular-nums}',
    '#xcMaple237 .mp-price b{font-size:17px}',
    '#xcMaple237 .up{color:' + RED + '}#xcMaple237 .down{color:' + GREEN + '}#xcMaple237 .flat{color:#848e9c}',
    '#xcMaple237 .mp-chip{padding:7px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);color:#eaecef;font-size:13px;cursor:pointer;white-space:nowrap}',
    '#xcMaple237 .mp-chip.on{background:' + GOLD + ';color:#111;border-color:' + GOLD + ';font-weight:700}',
    '#xcMaple237 .mp-scrollx{display:flex;gap:8px;overflow-x:auto;padding-bottom:8px;scrollbar-width:none}',
    '#xcMaple237 .mp-input{width:100%;box-sizing:border-box;padding:13px;border-radius:12px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.35);color:#fff;font-size:18px;text-align:center;font-variant-numeric:tabular-nums}',
    '#xcMaple237 .mp-buy{flex:1;padding:15px;border:0;border-radius:14px;background:' + RED + ';color:#fff;font-size:17px;font-weight:800;cursor:pointer}',
    '#xcMaple237 .mp-sell{flex:1;padding:15px;border:0;border-radius:14px;background:' + GREEN + ';color:#fff;font-size:17px;font-weight:800;cursor:pointer}',
    '#xcMaple237 .mp-join{width:100%;padding:15px;border:0;border-radius:14px;background:' + GOLD + ';color:#111;font-size:17px;font-weight:800;cursor:pointer}',
    '#xcMaple237 .mp-kv{display:flex;justify-content:space-between;padding:7px 0;font-size:14px}',
    '#xcMaple237 .mp-kv span:first-child{color:#848e9c}',
    '#xcMaple237 .mp-rank-me{background:rgba(240,185,11,.14);border-radius:12px}',
    '#xcMaple237 canvas{width:100%;display:block}',
  ].join('\n');
  var el = document.createElement('style');
  el.id = 'xcMaple237Css'; el.textContent = css;
  document.head.appendChild(el);
}

/* ---------- 骨架 ---------- */
function build() {
  injectCss();
  var root = document.createElement('div');
  root.id = 'xcMaple237';
  root.innerHTML =
    '<div class="mp-head"><div><div class="mp-title">🍁 枫叶对战</div>' +
    '<div class="mp-sub" id="mpRound">10 只 A 股 · 90 万模拟资金 · 到期砸盘 99%</div></div>' +
    '<button type="button" class="mp-close" id="mpClose" aria-label="关闭">✕</button></div>' +
    '<div class="mp-cd"><div class="mp-sub" id="mpCdLabel">距庄家砸盘</div>' +
    '<div class="mp-cd-num" id="mpCd">--</div>' +
    '<div class="mp-sub">买入拉升股价 · 卖出压价 · 现金不怕砸，持仓怕砸</div></div>' +
    '<div class="mp-crash" id="mpCrash">💥 庄家砸盘！本轮已崩盘，持仓市值暴跌，等庄家重置开新轮</div>' +
    '<div class="mp-tabs">' +
    ['market:行情', 'trade:交易', 'hold:持仓', 'rank:排行'].map(function (t) {
      var p = t.split(':');
      return '<button type="button" class="mp-tab" data-tab="' + p[0] + '">' + p[1] + '</button>';
    }).join('') + '</div>' +
    '<div class="mp-body" id="mpBody"></div>';
  document.body.appendChild(root);
  st.root = root;
  st.els = {
    body: root.querySelector('#mpBody'), cd: root.querySelector('#mpCd'),
    cdLabel: root.querySelector('#mpCdLabel'), crash: root.querySelector('#mpCrash'),
    round: root.querySelector('#mpRound'),
  };
  root.querySelector('#mpClose').onclick = close;
  root.querySelectorAll('.mp-tab').forEach(function (b) {
    b.onclick = function () { switchTab(b.dataset.tab); };
  });
}
function switchTab(tab) {
  st.tab = tab;
  st.root.querySelectorAll('.mp-tab').forEach(function (b) {
    b.classList.toggle('on', b.dataset.tab === tab);
  });
  render();
  if (tab === 'trade') loadKlines();
  if (tab === 'rank') loadRank();
}
function joinCard() {
  if (st.joined) return '';
  return '<div class="mp-card" style="text-align:center">' +
    '<div style="font-size:34px">🍁</div>' +
    '<div style="font-size:18px;font-weight:800;margin:6px 0">领取 90 万模拟资金</div>' +
    '<div class="mp-sub" style="margin-bottom:12px">纯站内虚拟模拟，不涉及真实资金。倒计时结束庄家砸盘 99%，' +
    '现金安全、持仓暴跌；买入会拉升股价，卖出会压价。按总资产上富豪排行榜。</div>' +
    '<button type="button" class="mp-join" id="mpJoin">开户参战</button></div>';
}
function bindJoin() {
  var b = st.els.body.querySelector('#mpJoin');
  if (b) b.onclick = function () {
    b.disabled = true;
    api('/join', { method: 'POST', body: {} }).then(function (d) {
      applyState(d); toastMsg('已开户，90 万模拟资金到账'); render();
    }).catch(function (e) { b.disabled = false; toastMsg(e.message); });
  };
}

/* ---------- 渲染 ---------- */
function stockOf(code) {
  if (!st.data) return null;
  return st.data.stocks.filter(function (s) { return s.code === code; })[0] || null;
}
function render() {
  if (!st.open || !st.data) return;
  if (st.tab === 'market') renderMarket();
  else if (st.tab === 'trade') renderTrade();
  else if (st.tab === 'hold') renderHold();
  else renderRank();
}
function renderMarket() {
  var body = st.els.body;
  if (!body.querySelector('#mpMarketList')) {
    body.innerHTML = joinCard() + '<div class="mp-card" id="mpMarketList">' +
      st.data.stocks.map(function (s) {
        return '<div class="mp-row" data-code="' + esc(s.code) + '">' +
          '<div><div class="mp-name">' + esc(s.name) + '</div><div class="mp-code">' + esc(s.code) + '</div></div>' +
          '<div class="mp-price"><b data-p></b><div data-c style="font-size:13px"></div></div></div>';
      }).join('') + '</div>' +
      '<div class="mp-sub" style="text-align:center">点任意一只去交易 · 价格每秒更新</div>';
    body.querySelectorAll('.mp-row').forEach(function (r) {
      r.onclick = function () { st.code = r.dataset.code; switchTab('trade'); };
    });
    bindJoin();
  }
  updateMarketRows();
}
function updateMarketRows() {
  var list = st.els.body.querySelector('#mpMarketList');
  if (!list || !st.data) return;
  st.data.stocks.forEach(function (s) {
    var row = list.querySelector('[data-code="' + s.code + '"]');
    if (!row) return;
    var cls = s.change_pct > 0 ? 'up' : s.change_pct < 0 ? 'down' : 'flat';
    var p = row.querySelector('[data-p]'), c = row.querySelector('[data-c]');
    p.textContent = price(s.price_cents); p.className = cls;
    c.textContent = pct(s.change_pct); c.className = cls;
  });
}
function renderTrade() {
  var s = stockOf(st.code) || st.data.stocks[0];
  st.code = s.code;
  var hold = st.me ? st.me.holdings.filter(function (h) { return h.code === s.code; })[0] : null;
  var cls = s.change_pct > 0 ? 'up' : s.change_pct < 0 ? 'down' : 'flat';
  st.els.body.innerHTML = joinCard() +
    '<div class="mp-scrollx">' + st.data.stocks.map(function (x) {
      return '<button type="button" class="mp-chip' + (x.code === st.code ? ' on' : '') + '" data-pick="' + esc(x.code) + '">' +
        esc(x.name) + ' ' + price(x.price_cents) + '</button>';
    }).join('') + '</div>' +
    '<div class="mp-card"><div style="display:flex;align-items:baseline;gap:10px">' +
    '<span class="mp-name" style="font-size:19px">' + esc(s.name) + '</span><span class="mp-code">' + esc(s.code) + '</span>' +
    '<span style="margin-left:auto" class="' + cls + '"><b style="font-size:22px" id="mpTradePrice">' + price(s.price_cents) + '</b> ' +
    '<span id="mpTradePct">' + pct(s.change_pct) + '</span></span></div>' +
    '<canvas id="mpKline" height="220"></canvas>' +
    '<div style="display:flex;gap:8px;margin-top:8px">' +
    [30, 60, 90, 200].map(function (d) {
      return '<button type="button" class="mp-chip' + (st.days === d ? ' on' : '') + '" data-days="' + d + '">' +
        (d === 200 ? '全部' : d + '天') + '</button>';
    }).join('') + '</div></div>' +
    '<div class="mp-card">' +
    '<div class="mp-kv"><span>可用现金</span><b>' + (st.me ? yuan(st.me.balance_cents) : '未开户') + '</b></div>' +
    '<div class="mp-kv"><span>持有 ' + esc(s.name) + '</span><b>' + (hold ? hold.shares + ' 股 · 成本 ' + price(hold.avg_cost_cents) : '0 股') + '</b></div>' +
    '<input class="mp-input" id="mpShares" type="number" inputmode="numeric" min="1" value="100">' +
    '<div style="display:flex;gap:8px;margin:10px 0">' +
    [1, 10, 100].map(function (n) {
      return '<button type="button" class="mp-chip" data-quick="' + n + '" style="flex:1">' + n + ' 股</button>';
    }).join('') +
    '<button type="button" class="mp-chip" id="mpMax" style="flex:1">最大</button></div>' +
    '<div class="mp-sub" id="mpBoostHint" style="text-align:center;margin-bottom:10px"></div>' +
    '<div style="display:flex;gap:10px"><button type="button" class="mp-buy" id="mpBuy">买入拉升</button>' +
    '<button type="button" class="mp-sell" id="mpSell">卖出</button></div>' +
    '<div class="mp-sub" style="text-align:center;margin-top:10px">1 股起 · 无手续费 · 当日可卖 · 成交含一半滑点防套利</div></div>';
  bindJoin();
  var body = st.els.body;
  body.querySelectorAll('[data-pick]').forEach(function (b) {
    b.onclick = function () { st.code = b.dataset.pick; renderTrade(); loadKlines(); };
  });
  body.querySelectorAll('[data-days]').forEach(function (b) {
    b.onclick = function () { st.days = Number(b.dataset.days); renderTrade(); loadKlines(); };
  });
  var input = body.querySelector('#mpShares');
  body.querySelectorAll('[data-quick]').forEach(function (b) {
    b.onclick = function () { input.value = b.dataset.quick; boostHint(); };
  });
  body.querySelector('#mpMax').onclick = function () {
    var cur = stockOf(st.code);
    if (st.me && cur && cur.price_cents > 0) {
      // 预留滑点：按现价*1.5 估最大可买
      input.value = Math.max(1, Math.floor(st.me.balance_cents / (cur.price_cents * 1.5)));
      boostHint();
    }
  };
  input.oninput = boostHint;
  boostHint();
  body.querySelector('#mpBuy').onclick = function () { doTrade('buy'); };
  body.querySelector('#mpSell').onclick = function () { doTrade('sell'); };
  drawKline();
}
function boostHint() {
  var el = st.els.body.querySelector('#mpBoostHint');
  var input = st.els.body.querySelector('#mpShares');
  if (!el || !input) return;
  var shares = Math.max(0, Math.floor(Number(input.value) || 0));
  var boost = Math.min(1, 0.02 * (1 + shares / 100));
  var s = stockOf(st.code);
  el.textContent = shares > 0 && s
    ? '买入将拉升约 ' + (boost * 100).toFixed(1) + '%，预估支出约 ' + yuan(Math.round(s.price_cents * (1 + boost / 2)) * shares)
    : '输入股数看拉升幅度';
}
function renderHold() {
  if (!st.me) {
    st.els.body.innerHTML = joinCard();
    bindJoin();
    return;
  }
  var me = st.me;
  var pCls = me.profit_cents > 0 ? 'up' : me.profit_cents < 0 ? 'down' : 'flat';
  st.els.body.innerHTML =
    '<div class="mp-card" style="text-align:center"><div class="mp-sub">总资产（现金 + 持仓市值）</div>' +
    '<div style="font-size:32px;font-weight:800">' + yuan(me.total_cents) + '</div>' +
    '<div class="' + pCls + '">' + (me.profit_cents >= 0 ? '+' : '') + yuan(me.profit_cents).replace('¥', '¥') +
    ' (' + pct(me.profit_pct) + ')</div></div>' +
    '<div class="mp-card">' +
    '<div class="mp-kv"><span>现金（砸盘也安全）</span><b>' + yuan(me.balance_cents) + '</b></div>' +
    '<div class="mp-kv"><span>持仓市值</span><b>' + yuan(me.market_value_cents) + '</b></div></div>' +
    '<div class="mp-card">' + (me.holdings.length ? me.holdings.map(function (h) {
      var c = h.profit_cents > 0 ? 'up' : h.profit_cents < 0 ? 'down' : 'flat';
      return '<div class="mp-row" data-code="' + esc(h.code) + '"><div><div class="mp-name">' + esc(h.name) + '</div>' +
        '<div class="mp-code">' + h.shares + ' 股 · 成本 ' + price(h.avg_cost_cents) + ' · 现价 ' + price(h.price_cents) + '</div></div>' +
        '<div class="mp-price"><b>' + yuan(h.value_cents) + '</b><div class="' + c + '" style="font-size:13px">' +
        (h.profit_cents >= 0 ? '+' : '−') + yuan(Math.abs(h.profit_cents)) + ' (' + pct(h.profit_pct) + ')</div></div></div>';
    }).join('') : '<div class="mp-sub" style="text-align:center;padding:14px">暂无持仓，去行情里挑一只买入拉升</div>') + '</div>';
  st.els.body.querySelectorAll('.mp-row[data-code]').forEach(function (r) {
    r.onclick = function () { st.code = r.dataset.code; switchTab('trade'); };
  });
}
function renderRank() {
  var r = st.rank;
  if (!r) { st.els.body.innerHTML = '<div class="mp-card mp-sub" style="text-align:center">排行榜加载中…</div>'; return; }
  var medals = ['🥇', '🥈', '🥉'];
  st.els.body.innerHTML = joinCard() +
    '<div class="mp-card"><div class="mp-sub" style="margin-bottom:8px">富豪排行榜 · 按总资产 · 共 ' + r.participants + ' 人参战' +
    (r.me ? ' · 你第 ' + r.me.rank + ' 名' : '') + '</div>' +
    (r.list.length ? r.list.map(function (x) {
      var c = x.profit_cents > 0 ? 'up' : x.profit_cents < 0 ? 'down' : 'flat';
      return '<div class="mp-row' + (x.is_me ? ' mp-rank-me' : '') + '" style="cursor:default;padding-left:8px;padding-right:8px">' +
        '<span style="width:38px;font-weight:800">' + (medals[x.rank - 1] || x.rank) + '</span>' +
        '<span class="mp-name" style="font-size:15px">' + esc(x.username) + (x.is_me ? '（我）' : '') + '</span>' +
        '<span class="mp-price"><b>' + yuan(x.total_cents) + '</b>' +
        '<div class="' + c + '" style="font-size:12px">' + (x.profit_cents >= 0 ? '+' : '−') + yuan(Math.abs(x.profit_cents)) + '</div></span></div>';
    }).join('') : '<div class="mp-sub" style="text-align:center;padding:14px">还没有人参战，你来当第一个富豪</div>') + '</div>';
  bindJoin();
}

/* ---------- K 线 Canvas（蜡烛 + 量柱，红涨绿跌） ---------- */
function loadKlines() {
  api('/klines/' + st.code + '?days=' + st.days).then(function (d) {
    st.klines = d.klines || [];
    drawKline();
  }).catch(function () {});
}
function drawKline() {
  var cv = st.els.body.querySelector('#mpKline');
  if (!cv || !st.klines.length) return;
  var W = cv.clientWidth || (st.root.clientWidth - 60), H = 220;
  var dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  cv.style.height = H + 'px';
  var ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  var data = st.klines;
  var priceH = H * 0.78, volTop = H * 0.82, volH = H * 0.16;
  var hi = -Infinity, lo = Infinity, vmax = 0;
  data.forEach(function (k) {
    hi = Math.max(hi, k.high_cents); lo = Math.min(lo, k.low_cents);
    vmax = Math.max(vmax, k.volume);
  });
  if (hi === lo) { hi += 1; lo -= 1; }
  var pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
  var y = function (v) { return priceH - (v - lo) / (hi - lo) * priceH; };
  ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.fillStyle = '#848e9c';
  ctx.font = '10px sans-serif'; ctx.lineWidth = 1;
  for (var i = 0; i <= 3; i++) {
    var v = lo + (hi - lo) * i / 3, yy = y(v);
    ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke();
    ctx.fillText(price(v), 2, yy - 2);
  }
  var step = W / data.length, bw = Math.max(1, step * 0.62);
  data.forEach(function (k, idx) {
    var x = idx * step + step / 2;
    var upDay = k.close_cents >= k.open_cents;
    var color = upDay ? RED : GREEN;
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x, y(k.high_cents)); ctx.lineTo(x, y(k.low_cents)); ctx.stroke();
    var top = y(Math.max(k.open_cents, k.close_cents));
    var hgt = Math.max(1, Math.abs(y(k.open_cents) - y(k.close_cents)));
    ctx.fillRect(x - bw / 2, top, bw, hgt);
    if (vmax > 0) {
      var vh = k.volume / vmax * volH;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(x - bw / 2, volTop + volH - vh, bw, vh);
      ctx.globalAlpha = 1;
    }
  });
  ctx.fillStyle = '#848e9c';
  if (data.length) {
    ctx.fillText(data[0].day, 2, H - 2);
    var last = data[data.length - 1].day;
    ctx.fillText(last, W - ctx.measureText(last).width - 2, H - 2);
  }
}

/* ---------- 交易 / 排行 ---------- */
function doTrade(side) {
  if (!st.joined) { toastMsg('先开户领取 90 万模拟资金'); return; }
  var input = st.els.body.querySelector('#mpShares');
  var shares = Math.floor(Number(input && input.value) || 0);
  if (shares < 1) { toastMsg('股数至少 1 股'); return; }
  api('/trade', { method: 'POST', body: { code: st.code, side: side, shares: shares } })
    .then(function (d) {
      st.me = d.me;
      applyMarket(d);
      island(d.amount_cents, side === 'buy');
      render();
      loadKlines();
    })
    .catch(function (e) { toastMsg(e.message); refreshState(); });
}
function loadRank() {
  api('/rank').then(function (d) {
    st.rank = d;
    if (st.tab === 'rank') renderRank();
  }).catch(function (e) { toastMsg(e.message); });
}

/* ---------- 状态应用 / 倒计时 ---------- */
function applyMarket(d) {
  st.data = d;
  st.offset = (d.server_now || Date.now()) - Date.now();
  st.els.round.textContent = '第 ' + d.round_id + ' 轮 · 10 只 A 股 · 90 万模拟资金 · 到期砸盘 99%';
  st.els.crash.style.display = d.status === 'crashed' ? 'block' : 'none';
  updateCountdown();
  if (st.tab === 'market') updateMarketRows();
  if (st.tab === 'trade') {
    var s = stockOf(st.code);
    var p = st.els.body.querySelector('#mpTradePrice');
    var c = st.els.body.querySelector('#mpTradePct');
    if (s && p) {
      p.textContent = price(s.price_cents);
      p.parentNode.className = s.change_pct > 0 ? 'up' : s.change_pct < 0 ? 'down' : 'flat';
      if (c) c.textContent = pct(s.change_pct);
      boostHint();
    }
  }
}
function applyState(d) {
  st.joined = !!d.joined;
  st.me = d.me || null;
  applyMarket(d);
}
function refreshState() {
  return api('/state').then(function (d) {
    var wasCrashed = st.data && st.data.status === 'crashed';
    applyState(d);
    if (st.tab === 'hold' || st.tab === 'market') render();
    if (!wasCrashed && d.status === 'crashed') onCrash();
    return d;
  });
}
function updateCountdown() {
  if (!st.data) return;
  var el = st.els.cd;
  if (st.data.status === 'crashed') {
    el.textContent = '已砸盘';
    el.className = 'mp-cd-num danger';
    st.els.cdLabel.textContent = '本轮结束';
    return;
  }
  var remain = Math.max(0, Math.ceil((st.data.ends_at - (Date.now() + st.offset)) / 1000));
  var mm = String(Math.floor(remain / 60)).padStart(2, '0');
  var ss = String(remain % 60).padStart(2, '0');
  el.textContent = mm + ':' + ss;
  el.className = 'mp-cd-num' + (remain <= 10 ? ' danger' : remain <= 20 ? ' warn' : '');
  st.els.cdLabel.textContent = '距庄家砸盘';
}
function onCrash() {
  if (st.data && st.crashedRound === st.data.round_id) return;
  if (st.data) st.crashedRound = st.data.round_id;
  try { if (navigator.vibrate) navigator.vibrate([120, 60, 200]); } catch (e) {}
  toastMsg('💥 庄家砸盘！持仓市值暴跌');
  refreshState().catch(function () {});
  if (st.tab === 'rank') loadRank();
}

/* ---------- SSE（fetch 流式带 Authorization）/ 轮询降级 ---------- */
function startStream() {
  stopStream();
  if (typeof AbortController === 'undefined' || !window.ReadableStream) { startPoll(); return; }
  var ctl = new AbortController();
  st.abort = ctl;
  fetch('/api/maple/stream', {
    headers: { Authorization: 'Bearer ' + token() },
    signal: ctl.signal,
  }).then(function (r) {
    if (!r.ok || !r.body) throw new Error('stream ' + r.status);
    var reader = r.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    function pump() {
      return reader.read().then(function (res) {
        if (res.done) throw new Error('stream closed');
        buf += decoder.decode(res.value, { stream: true });
        var idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          var frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
          handleFrame(frame);
        }
        return pump();
      });
    }
    return pump();
  }).catch(function () {
    if (st.open && st.abort === ctl) startPoll();
  });
}
function handleFrame(frame) {
  var event = 'message', data = '';
  frame.split('\n').forEach(function (line) {
    if (line.indexOf('event:') === 0) event = line.slice(6).trim();
    else if (line.indexOf('data:') === 0) data += line.slice(5).trim();
  });
  if (!data) return;
  var d;
  try { d = JSON.parse(data); } catch (e) { return; }
  if (event === 'crash') {
    applyMarket(d);
    if (d.stage === 1) onCrash();
    if (d.stage === 3) refreshState().catch(function () {});
  } else if (event === 'reset') {
    st.crashedRound = 0;
    applyMarket(d);
    toastMsg('🍁 新一轮开始，全员恢复 90 万');
    refreshState().then(function () { render(); }).catch(function () {});
    if (st.tab === 'rank') loadRank();
    if (st.tab === 'trade') loadKlines();
  } else {
    applyMarket(d);
  }
}
function startPoll() {
  if (st.pollTimer) return;
  st.pollTimer = setInterval(function () {
    if (st.open) refreshState().catch(function () {});
  }, 1000);
}
function stopStream() {
  if (st.abort) { try { st.abort.abort(); } catch (e) {} st.abort = null; }
  if (st.pollTimer) { clearInterval(st.pollTimer); st.pollTimer = null; }
}

/* ---------- 打开 / 关闭 ---------- */
function open() {
  if (!token()) { toastMsg('请先登录再进枫叶对战'); return; }
  if (st.open) return;
  build();
  st.open = true;
  st.tab = 'market';
  st.root.querySelectorAll('.mp-tab').forEach(function (b) {
    b.classList.toggle('on', b.dataset.tab === 'market');
  });
  st.els.body.innerHTML = '<div class="mp-card mp-sub" style="text-align:center">对战房加载中…</div>';
  refreshState().then(function () { render(); }).catch(function (e) {
    st.els.body.innerHTML = '<div class="mp-card" style="text-align:center;color:#ffb3bc">' + esc(e.message) + '</div>';
  });
  startStream();
  st.cdTimer = setInterval(updateCountdown, 250);
}
function close() {
  st.open = false;
  stopStream();
  if (st.cdTimer) { clearInterval(st.cdTimer); st.cdTimer = null; }
  if (st.root) { st.root.remove(); st.root = null; }
}
window.openMaple237 = open;
window.closeMaple237 = close;
})();
