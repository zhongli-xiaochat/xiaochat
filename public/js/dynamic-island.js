/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.11·G) 灵动岛优化：重要事件顶部胶囊（中奖/开奖/强平/保证金预警/保证金到账/转账到账等）。
 * 统一入口：window.xcIsland({ icon, title, sub, amount, detail, onClick })
 *   amount：数字=分（与全站 *_cents 口径一致），字符串=原样展示；另支持
 *   amount_cents / tax_cents（税额）/ gross_cents（税前）/ kind / duration / priority / key。
 * 挂接方式（二选一取「监听」路，业务文件零改动）：
 *   1) socket wallet:notify 结构化事件（amount_cents+note）→ 关键词分类+金额/税额解析；
 *   2) wallet_alerts 新条目轮询（/api/f5/bill-stats 的 alerts，强平/保证金预警只落库不推 socket）；
 *   3) 运行时接管 f31 岛的 lottery_win / toast_money 两类（f51 金额 toast 与 f31 中奖岛
 *      原本会与本胶囊重复弹，接管后重要事件只走本胶囊，其余 f31 岛事件原样放行）。
 * 前台胶囊、后台不弹：document.hidden 时直接丢弃（后台走已有原生通知/推送，不重复轰炸）；
 * 回前台后首轮 alerts 轮询只重建基线，不补弹后台期间的旧条目。
 * 不挡操作：外层容器 pointer-events:none，仅胶囊本体可点；模态框/支付键盘打开时自动隐藏。
 * 队列上限 5、去重 10 秒、约 4 秒自动收起（展开详情后延至 6 秒）、上滑/× 关闭、
 * 点胶囊展开详情、再点（或点「查看」）跳详情页；深浅色适配；prefers-reduced-motion
 * 或 localStorage xc_island_motion='off' 时无动画。样式内联注入，不动 css 文件。 */
(function () {
  'use strict';
  if (window.xcIsland) return;

  /* ---------------- 样式（内联注入） ---------------- */
  var css = [
    '.xc-island-wrap{position:fixed;left:0;right:0;top:calc(env(safe-area-inset-top,0px) + 58px);z-index:100050;display:flex;justify-content:center;pointer-events:none;padding:0 12px;box-sizing:border-box}',
    '.xc-island{pointer-events:auto;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent;max-width:min(92vw,420px);min-width:min(68vw,280px);box-sizing:border-box;border-radius:999px;padding:8px 14px 8px 8px;display:flex;align-items:center;gap:10px;',
    'background:rgba(255,255,255,.98);color:#111318;border:1px solid rgba(20,24,40,.08);box-shadow:0 14px 38px rgba(20,30,60,.2);backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6);',
    'opacity:0;transform:translateY(-14px) scale(.94);transform-origin:50% 0;transition:opacity .34s ease,transform .42s cubic-bezier(.34,1.45,.44,1),border-radius .3s ease;font-size:13.5px;line-height:1.35}',
    '.xc-island.show{opacity:1;transform:translateY(0) scale(1)}',
    '.xc-island.expanded{border-radius:26px;align-items:flex-start;padding:12px 16px 12px 12px}',
    '.xc-island .xc-i-mascot{width:38px;height:38px;flex:none;border-radius:50%;object-fit:contain;background:rgba(127,127,127,.1)}',
    '.xc-island .xc-i-icon{width:38px;height:38px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:18px;background:rgba(127,127,127,.12)}',
    '.xc-island .xc-i-main{min-width:0;flex:1}',
    '.xc-island .xc-i-title{color:#111318;font-weight:800;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.xc-island .xc-i-sub{color:#3d434f;opacity:1;font-weight:600;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.xc-island.expanded .xc-i-sub{white-space:normal}',
    '.xc-island .xc-i-amt{flex:none;text-align:right;color:#0a7a3d;font-weight:900;font-size:17px;min-width:64px;font-variant-numeric:tabular-nums}',
    '.xc-island .xc-i-amt.pos{color:#00a651}.xc-island .xc-i-amt.neg{color:#e60012}',
    '.xc-island .xc-i-tax{display:block;font-weight:500;font-size:11px;opacity:.66}',
    '.xc-island .xc-i-detail{display:none;margin-top:6px;font-size:12.5px;opacity:.85;white-space:pre-wrap;word-break:break-word}',
    '.xc-island.expanded .xc-i-detail{display:block}',
    '.xc-island .xc-i-go{display:none;margin-top:8px;border:0;border-radius:999px;padding:6px 14px;font-size:12.5px;font-weight:600;background:var(--accent,#2f3440);color:#fff;cursor:pointer}',
    '.xc-island.expanded .xc-i-go{display:inline-block}',
    '.xc-island .xc-i-x{flex:none;border:0;background:#2f3440!important;color:#fff!important;width:30px;height:30px;min-width:30px;min-height:30px;border-radius:50%;font-size:15px;font-weight:800;line-height:1;cursor:pointer;padding:0;display:flex;align-items:center;justify-content:center}',
    '.xc-island.urgent{border-color:rgba(230,0,18,.4)}',
    /* 深色：新主题 data-colormode / 旧皮肤 data-theme=dark / body.dark 三口径 */
    'html[data-colormode="dark"] .xc-island,html[data-theme="dark"]:not([data-colormode="light"]) .xc-island,body.dark .xc-island{background:rgba(32,34,42,.92);color:#f2f3f5;border-color:rgba(255,255,255,.14);box-shadow:0 14px 38px rgba(0,0,0,.5)}',
    'html[data-colormode="dark"] .xc-island .xc-i-amt.pos,html[data-theme="dark"]:not([data-colormode="light"]) .xc-island .xc-i-amt.pos,body.dark .xc-island .xc-i-amt.pos{color:#2ecc71}',
    'html[data-colormode="dark"] .xc-island .xc-i-amt.neg,html[data-theme="dark"]:not([data-colormode="light"]) .xc-island .xc-i-amt.neg,body.dark .xc-island .xc-i-amt.neg{color:#ff5a5a}',
    '@media (prefers-color-scheme:dark){html[data-colormode="system"] .xc-island{background:rgba(32,34,42,.92);color:#f2f3f5;border-color:rgba(255,255,255,.14)}}',
    '@media (prefers-reduced-motion:reduce){.xc-island{transition:none!important}}',
    '.xc-island.no-anim{transition:none!important}'
  ].join('\n');
  var styleEl = document.createElement('style');
  styleEl.id = 'xcIslandStyle';
  styleEl.textContent = css;
  (document.head || document.documentElement).appendChild(styleEl);

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function yuan(cents) {
    var v = Number(cents) / 100;
    return (v < 0 ? '-¥' : '¥') + Math.abs(v).toFixed(2);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function reducedMotion() {
    if (lsGet('xc_island_motion') === 'off' || lsGet('xc_reduce_motion') === '1') return true;
    try { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function islandOff() { return lsGet('xc_f31_island_enabled') === '0'; } /* 尊重 f31 灵动岛总开关 */
  function modalOpen() {
    var mm = document.getElementById('modalMask');
    var pm = document.getElementById('pinPadMask');
    return !!((mm && !mm.classList.contains('hidden')) || (pm && !pm.classList.contains('hidden')));
  }
  function mascotSrc(kind) {
    var pick = (document.documentElement.dataset && document.documentElement.dataset.mascot) || 'naimiao';
    if (pick === 'custom') {
      var boot = window.__xcMascotBoot;
      if (boot && boot.icon) return boot.icon;
      pick = 'naimiao';
    }
    if (pick !== 'landou') pick = 'naimiao';
    var pose = kind === 'lottery_win' || kind === 'draw_win' ? 'happy'
      : kind === 'liquidation' || kind === 'margin_warn' ? 'think' : 'wave';
    return '/img/mascot/sticker-' + pick + '-' + pose + '.svg';
  }

  /* ---------------- 队列 / 渲染 ---------------- */
  var MAX_QUEUE = 5, DEDUPE_MS = 10000;
  var queue = [], current = null, timer = null, hideTimer = null, modalWatch = null;
  var seen = {}; /* fingerprint -> ts */
  var wrap = null, el = null;

  function ensureDom() {
    if (el) return;
    wrap = document.createElement('div');
    wrap.className = 'xc-island-wrap';
    el = document.createElement('div');
    el.className = 'xc-island';
    el.id = 'xcIsland';
    el.setAttribute('role', 'status');
    wrap.appendChild(el);
    document.body.appendChild(wrap);
    el.addEventListener('click', onTap);
    var startY = null;
    el.addEventListener('pointerdown', function (e) { startY = e.clientY; });
    el.addEventListener('pointerup', function (e) {
      if (startY != null && startY - e.clientY > 24) dismiss(); /* 上滑提前收起 */
      startY = null;
    });
  }
  function fingerprint(item) {
    return item.key || [item.kind || '', item.title || '', item.amount_cents == null ? '' : item.amount_cents,
      String(item.sub || item.detail || '').slice(0, 40)].join('|');
  }
  function normalize(opts) {
    if (!opts || typeof opts !== 'object') return null;
    var item = {
      icon: opts.icon || '', title: String(opts.title || '提醒'), sub: String(opts.sub || ''),
      detail: String(opts.detail || ''), kind: opts.kind || '', onClick: opts.onClick || null,
      duration: Number(opts.duration) || 4000, priority: Number(opts.priority) || 0, key: opts.key || ''
    };
    if (opts.amount_cents != null) item.amount_cents = Math.round(Number(opts.amount_cents));
    else if (typeof opts.amount === 'number') item.amount_cents = Math.round(opts.amount); /* 数字=分 */
    else if (typeof opts.amount === 'string' && opts.amount) item.amount_text = opts.amount;
    if (opts.tax_cents != null) item.tax_cents = Math.round(Number(opts.tax_cents));
    if (opts.fee_cents != null) item.fee_cents = Math.round(Number(opts.fee_cents));
    if (opts.gross_cents != null) item.gross_cents = Math.round(Number(opts.gross_cents));
    if (item.tax_cents > 0 && item.gross_cents == null && item.amount_cents != null) {
      item.gross_cents = item.amount_cents + item.tax_cents;
    }
    return item;
  }
  function xcIsland(opts) {
    var item = normalize(opts);
    if (!item) return false;
    if (document.hidden) return false; /* 后台走原生通知，不补弹、不叠加 */
    if (islandOff() && item.priority < 2) return false;
    var fp = fingerprint(item), now = Date.now();
    if (seen[fp] && now - seen[fp] < DEDUPE_MS) return false;
    seen[fp] = now;
    /* 队列不叠爆：满了丢优先级最低的旧条目；紧急事件插队（不打断正在看的展开详情） */
    if (queue.length >= MAX_QUEUE) {
      var dropIdx = 0;
      queue.forEach(function (q, i) { if (q.priority <= queue[dropIdx].priority) dropIdx = i; });
      if (item.priority < queue[dropIdx].priority) return false;
      queue.splice(dropIdx, 1);
    }
    if (item.priority >= 2) queue.unshift(item); else queue.push(item);
    pump();
    return true;
  }
  function pump() {
    if (current || !queue.length) return;
    if (document.hidden) { queue.length = 0; return; }
    if (modalOpen()) { /* 支付键盘/弹窗期间不抢屏，关掉后再弹；最多等 15 秒，
                            过期丢弃（旧实现无限 600ms 轮询，弹窗久开就一直空转） */
      if (!pump._waitSince) pump._waitSince = Date.now();
      if (Date.now() - pump._waitSince > 15000) { queue.length = 0; pump._waitSince = 0; return; }
      clearTimeout(timer);
      timer = setTimeout(pump, 600);
      return;
    }
    pump._waitSince = 0;
    current = queue.shift();
    render(current);
  }
  function render(item) {
    ensureDom();
    var amtHtml = '';
    if (item.amount_cents != null && isFinite(item.amount_cents)) {
      var sign = item.amount_cents > 0 ? '+' : '';
      amtHtml = '<span class="xc-i-amt ' + (item.amount_cents < 0 ? 'neg' : 'pos') + '">' + sign + esc(yuan(item.amount_cents));
      if (item.tax_cents > 0) {
        amtHtml += '<span class="xc-i-tax">税后到账 · 已扣税 ' + esc(yuan(item.tax_cents)) +
          (item.gross_cents != null ? '（税前 ' + esc(yuan(item.gross_cents)) + '）' : '') + '</span>';
      } else if (item.fee_cents > 0) {
        amtHtml += '<span class="xc-i-tax">已扣手续费 ' + esc(yuan(item.fee_cents)) + '</span>';
      }
      amtHtml += '</span>';
    } else if (item.amount_text) {
      amtHtml = '<span class="xc-i-amt">' + esc(item.amount_text) + '</span>';
    }
    var iconHtml = item.icon
      ? '<span class="xc-i-icon">' + (window.iconHtml20 ? window.iconHtml20(item.icon) : esc(item.icon)) + '</span>' /* 只放行 ic20 站内 SVG，其余 esc，防源码漏出/XSS */
      : '<img class="xc-i-mascot" alt="" src="' + esc(mascotSrc(item.kind)) + '" onerror="this.onerror=null;this.src=\'/img/mascot/icon-naimiao.svg\'">';
    el.className = 'xc-island' + (item.priority >= 2 ? ' urgent' : '') + (reducedMotion() ? ' no-anim' : '');
    el.innerHTML = iconHtml +
      '<span class="xc-i-main"><div class="xc-i-title">' + esc(item.title) + '</div>' +
      (item.sub ? '<div class="xc-i-sub">' + esc(item.sub) + '</div>' : '') +
      (item.detail ? '<div class="xc-i-detail">' + esc(item.detail) + '</div>' : '') +
      (item.onClick ? '<button type="button" class="xc-i-go">查看 ›</button>' : '') +
      '</span>' + amtHtml +
      '<button type="button" class="xc-i-x" aria-label="关闭">✕</button>';
    var go = el.querySelector('.xc-i-go');
    if (go) go.addEventListener('click', function (e) { e.stopPropagation(); jump(); });
    var x = el.querySelector('.xc-i-x');
    if (x) x.addEventListener('click', function (e) { e.stopPropagation(); dismiss(); });
    /* 强制 reflow 后加 show，弹簧展开动画才播 */
    void el.offsetWidth;
    el.classList.add('show');
    armTimer(item.duration);
    watchModal();
  }
  function armTimer(ms) {
    clearTimeout(timer);
    timer = setTimeout(dismiss, ms);
  }
  function watchModal() {
    clearInterval(modalWatch);
    modalWatch = setInterval(function () {
      if (!current) { clearInterval(modalWatch); return; }
      if (modalOpen() && el) el.style.visibility = 'hidden'; /* 弹窗打开立刻让位，不遮支付键盘 */
      else if (el) el.style.visibility = '';
    }, 300);
  }
  function dismiss() {
    clearTimeout(timer);
    clearInterval(modalWatch);
    if (el) { el.classList.remove('show'); el.style.visibility = ''; }
    current = null;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(pump, reducedMotion() ? 30 : 280);
  }
  function jump() {
    var cb = current && current.onClick;
    dismiss();
    if (cb) { try { cb(); } catch (e) {} }
  }
  function onTap(e) {
    if (!current) return;
    if (e.target.closest && e.target.closest('button')) return;
    if (current.detail && !el.classList.contains('expanded')) {
      el.classList.add('expanded'); /* 第一下展开详情并延长停留 */
      armTimer(6000);
      return;
    }
    if (current.onClick) jump();
    else if (el.classList.contains('expanded')) dismiss();
  }
  xcIsland.dismiss = dismiss;
  xcIsland._state = function () { return { queued: queue.length, current: current ? current.title : null }; };
  window.xcIsland = xcIsland;

  /* ---------------- 事件分类：文本/结构化 → 胶囊 ---------------- */
  function parseYuan(text, re) {
    var m = re.exec(text || '');
    return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * 100) : null;
  }
  function goLottery() { if (typeof window.openLottery29 === 'function') window.openLottery29(); }
  function goStock() { try { if (typeof switchNav === 'function') switchNav('stock'); } catch (e) {} }
  function goWallet() {
    var b = document.getElementById('btnWallet');
    if (b) b.click();
  }
  /* 返回 xcIsland 入参或 null（不重要→不弹，交给原 toast/岛） */
  function classify(text, amountCents, note) {
    var t = String(text || ''), n = String(note || '');
    var hay = n + ' ' + t;
    if (amountCents == null) { /* 纯文本路径（toast 接管/alerts）：从「收入/支出 ¥x」补金额，支出走下方拦截 */
      var inc = parseYuan(t, /收入\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      var exp = parseYuan(t, /支出\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      amountCents = inc != null ? inc : (exp != null ? -Math.abs(exp) : null);
    }
    var tax = parseYuan(hay, /(?:扣(?:个人偶然)?所得税|已扣[^¥]{0,8}税|扣税)\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
    var fee = parseYuan(hay, /手续费\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
    if (/保证金预警|浮亏已达保证金/.test(hay)) {
      var loss = parseYuan(hay, /浮亏\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      return { kind: 'margin_warn', title: '⚠️ 保证金预警', sub: '浮亏接近强平线，请及时补保证金或减仓',
        amount_cents: loss, detail: t || n, priority: 2, duration: 6000, onClick: goStock };
    }
    if (/强平通知|强制平仓|已被强平/.test(hay)) {
      var pnl = parseYuan(hay, /盈亏\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      return { kind: 'liquidation', title: '⚠️ 股票强平', sub: '杠杆仓位已强制平仓，点开看详情',
        amount_cents: pnl, detail: t || n, priority: 2, duration: 6000, onClick: goStock };
    }
    if (/中奖/.test(hay)) {
      var gross = parseYuan(hay, /(?:税前|奖金)\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      var net = amountCents != null ? amountCents : parseYuan(hay, /收入\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      if (net == null && gross != null && tax != null) net = gross - tax;
      var tier = /(\S+\s*等奖)/.exec(hay);
      return { kind: 'lottery_win', title: '彩票中奖', sub: '',
        amount_cents: gross != null ? gross : net, detail: '', priority: 1, duration: 4200, onClick: goLottery };
    }
    if (/开奖/.test(hay)) {
      var won = !/未中奖|没中/.test(hay);
      return { kind: won ? 'draw_win' : 'draw', title: won ? '🎟 开奖啦' : '🎟 开奖结果',
        sub: '点开看你的票', amount_cents: amountCents, detail: t || n, onClick: goLottery };
    }
    if (amountCents != null && amountCents < 0) return { kind:'expense', title:'已扣除', sub:'', detail:'', amount_cents:amountCents, duration:2600, priority:1 }; /* 5.0.236 支出小岛只显扣除 */
    if (amountCents != null && amountCents === 0) return null;
    if (/保证金.*(到账|退回|退还|入账)|出金到钱包|股票账户出金|剩余保证金/.test(hay)) {
      return { kind: 'margin_in', title: '保证金到账', sub: n || '已退回，可出金到钱包',
        amount_cents: amountCents, detail: t, onClick: goStock };
    }
    if (/转账|收款|收到.*(红包|借款)|红包.*到账|代付到账|亲密付到账/.test(hay)) {
      var bal = parseYuan(hay, /余额\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      var from = (hay.match(/(?:来自|对方|付款人)[:：\s]*([^\s·，。]{1,20})/) || [])[1] || '';
      var amt2 = amountCents != null ? amountCents : parseYuan(hay, /(?:到账|收款|转账)\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      return { kind: 'transfer_in', title: '已到账',
        sub: '',
        amount_cents: amt2, fee_cents: fee,
        detail: '',
        onClick: goWallet };
    }
    if (/退款.*到账|到账|入账|结算到钱包|达标.*结算|分红|贷款到账|放款到账/.test(hay) &&
        !/模拟充值|存钱罐取出|理财赎回|存款.*支取|新人礼包/.test(hay)) {
      var amt3 = amountCents != null ? amountCents : parseYuan(hay, /(?:到账|收入|领取|金额)\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
      return { kind: 'income', title: '已到账', sub: '',
        amount_cents: amt3, detail: '', onClick: goWallet };
    }
    /* 无关键词的大额入账（转账自定义备注等）也算重要事件 */
    if (amountCents != null && amountCents >= 10000 && !/模拟充值|存钱罐取出|理财赎回|支取|新人礼包/.test(hay)) {
      return { kind: 'income', title: '已到账', sub: '', amount_cents: amountCents, detail: '', onClick: goWallet };
    }
    return null;
  }
  xcIsland._classify = classify;

  /* ---------------- 挂接 1：socket wallet:notify ---------------- */
  var attachedSocket = null;
  function attachSocket() {
    var s = null;
    try { s = (typeof socket !== 'undefined' && socket) || window.socket || null; } catch (e) {}
    if (!s || s === attachedSocket || typeof s.on !== 'function') return;
    attachedSocket = s;
    s.on('wallet:notify', function (d) {
      if (!d) return;
      var item = classify(d.text || '', d.amount_cents != null ? Number(d.amount_cents) : null, d.note || '');
      if (item) xcIsland(item);
    });
  }

  /* ---------------- 挂接 2：接管 f31 岛的中奖/金额类（防重复弹） ---------------- */
  var f31Wrapped = false;
  function wrapF31() {
    if (f31Wrapped || !window.F31 || typeof window.F31.island !== 'function') return;
    var orig = window.F31.island;
    window.F31.island = function (item) {
      try {
        if (item && (item.key === 'lottery_win' || item.key === 'toast_money')) {
          var text = String(item.sub || item.title || '');
          var amt = parseYuan(text, /收入\s*¥?\s*(-?[\d,]+(?:\.\d+)?)/);
          var classified = classify(text, amt, '');
          if (classified) { xcIsland(classified); return; } /* 重要事件只走新胶囊 */
          if (item.key === 'lottery_win') { /* 待领奖提示（无金额语义）也走新胶囊带吉祥物 */
            xcIsland({ kind: 'lottery_win', title: item.title || '🎉 彩票中奖', sub: text,
              amount_cents: parseYuan(text, /¥\s*(-?[\d,]+(?:\.\d+)?)/), priority: 1, duration: 5000, onClick: goLottery });
            return;
          }
        }
      } catch (e) {}
      return orig(item); /* 其余岛事件（来电/消息/红包/异动…）原样放行 */
    };
    f31Wrapped = true;
  }

  /* ---------------- 挂接 3：wallet_alerts 新条目轮询（强平/预警） ---------------- */
  var alertBaseline = null, suppressNextPoll = false, polling = false;
  function pollAlerts() {
    if (polling || document.hidden || !lsGet('xc_token')) return;
    if (typeof api !== 'function') return;
    polling = true;
    api('/api/f5/bill-stats').then(function (d) {
      var alerts = (d && d.alerts) || [];
      var maxId = alerts.reduce(function (m, a) { return Math.max(m, Number(a.id) || 0); }, 0);
      if (alertBaseline == null || suppressNextPoll) {
        alertBaseline = maxId; /* 首轮/回前台首轮只建基线，不补弹旧条目（后台已有原生通知） */
        suppressNextPoll = false;
        return;
      }
      alerts.filter(function (a) { return Number(a.id) > alertBaseline; })
        .sort(function (a, b) { return a.id - b.id; })
        .forEach(function (a) {
          var item = classify(a.text || '', null, '');
          if (item) { item.key = 'alert:' + a.id; xcIsland(item); }
        });
      if (maxId > alertBaseline) alertBaseline = maxId;
    }).catch(function () {}).then(function () { polling = false; });
  }
  var hiddenAt = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); queue.length = 0; if (current) dismiss(); }
    else if (hiddenAt && Date.now() - hiddenAt > 5000) suppressNextPoll = true;
  });

  /* 启动：socket/F31 可能晚于本脚本就绪，轻量重试挂接（4 秒一轮，两者都挂上后
     仍保留低频巡检以接住退出重登新建的 socket；perf111 会在后台暂停它）；
     alerts 45 秒一轮（前台才跑） */
  attachSocket(); wrapF31();
  setInterval(function () {
    attachSocket(); wrapF31();
    /* seen 去重表防无限增长 */
    var keys = Object.keys(seen);
    if (keys.length > 200) {
      var cutoff = Date.now() - DEDUPE_MS;
      keys.forEach(function (k) { if (seen[k] < cutoff) delete seen[k]; });
    }
  }, 4000);
  setTimeout(pollAlerts, 8000);
  setInterval(pollAlerts, 45000);
})();
