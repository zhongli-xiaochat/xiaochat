/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.18 后台「模拟交易市场」页（动态注入，仿 admin/latency1172.js：
   侧栏 .side 插按钮（炒股后台之后）+ 包装 switchTab 分发 + 面包屑/激活态自理，
   不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
   接口契约（后端并行开发，前端按此对接，字段做容错读取）：
     GET  /admin/api/trade118/overview
       → { instruments|instrument_count, markets, users|traders, orders|trades_today,
           volume|turnover, market_cap, halted, config:{key:value,...} }
     GET  /admin/api/trade118/instruments?market=&q=
       → [{code,name,market,price,change_pct,supply,vol_bp,lev_max,fee_bp,
           enabled,halted,holders,volume}]（或 {list|items|instruments:[...]}）
     POST /admin/api/trade118/instrument {code,name,market,price,supply,vol_bp,lev_max,fee_bp,enabled}
     POST /admin/api/trade118/price      {code,price}
     POST /admin/api/trade118/event      {code|market,kind:good|bad|pin_up|pin_down|black_swan,pct,title}
     POST /admin/api/trade118/airdrop    {code,qty,mode:all|random|holders}
     POST /admin/api/trade118/config     {key,value}
     POST /admin/api/trade118/halt       {code,halted}
     GET  /admin/api/trade118/users
       → [{uid,nickname,cash,equity,pnl,positions,margin}]（或 {list|users:[...]}）
     GET  /admin/api/trade118/ieo → [{id,code,name,price,total_qty,subscribed_qty,
           start_at,end_at,status,min_amount_cents,max_amount_cents}]（或 {list|projects:[...]}）
     POST /admin/api/trade118/ieo        {code,name,price,total_qty,start_at,end_at,
           min_amount_cents,max_amount_cents,status}
     POST /admin/api/trade118/ieo/update {id,code,status:open|paused|closed}
     POST /admin/api/trade118/ieo/settle {id,code}（配售分配/退款结算）
     POST /admin/api/trade118/funding/settle {code?,rate_bp?}（404 时试 /funding/trigger）
     POST /admin/api/trade118/auction/match  {code?}（404 时试 /auction/trigger）
     GET  /admin/api/trade118/stabilizer 稳市机构总览
     POST /admin/api/trade118/stabilizer/action {action:coordinate(tier)|inject/single(stab_id,amount_cents,code)|pause/resume(stab_id|global)}
     GET  /admin/api/trade118/credit/monitor 空单监控/监管状态
     POST /admin/api/trade118/credit/regulate {global_off,naked_on,margin_ratio_bp,daily_limit_cents,code+code_paused/borrow_total_qty,freeze_user+frozen}
     GET  /admin/api/trade118/perf/dashboard 性能看板
   上述新卡片各自容错：接口未就绪只在卡内提示，不影响本页其它功能。
   新接口未就绪时友好提示「接口尚未就绪」，不影响本页其它功能。
   熔断等全局开关走 config：优先渲染 overview.config 里的布尔项，
   并恒有「熔断开关」一行（key=circuit_breaker，config 里已有同义键时用已有键）。
   接口未就绪时显示真实错误 + 重试，不造假数据。开关统一苹果式 input.sw。 */
(function () {
  'use strict';
  if (window.__xcTrade118) return;
  window.__xcTrade118 = true;
  var TAB = 'trade118';
  var B = '/admin/api/trade118';
  var state = { market: '', q: '', list: [], markets: [], config: {}, userQ: '' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function pick(o, keys) {
    if (!o || typeof o !== 'object') return null;
    for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null) return o[keys[i]];
    return null;
  }
  function arr(d, keys) {
    if (Array.isArray(d)) return d;
    if (d && typeof d === 'object') {
      for (var i = 0; i < keys.length; i++) if (Array.isArray(d[keys[i]])) return d[keys[i]];
    }
    return [];
  }
  function fmt(v, digits) {
    var n = num(v); if (n == null) return '暂无数据';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: digits == null ? 2 : digits });
  }
  function money(v) { var n = num(v); return n == null ? '暂无数据' : '¥' + fmt(n); }
  function toast2(t) {
    if (typeof window.toast === 'function') { try { window.toast(t); return; } catch (e) {} }
    if (typeof window.aAlert === 'function') window.aAlert(t);
  }
  function confirm2(msg, opts) {
    if (typeof window.aConfirm === 'function') return window.aConfirm(msg, opts || {});
    return Promise.resolve(window.confirm(msg));
  }
  function afetch2(path, opts) {
    opts = opts || {};
    if (typeof window.afetch === 'function') return window.afetch(path, opts);
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    return fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || (d && d.code !== undefined && d.code !== 0)) {
          throw new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）'));
        }
        return (d && d.data !== undefined) ? d.data : d;
      });
    });
  }
  function post(path, body) { return afetch2(B + path, { method: 'POST', body: body }); }

  var MKT_LABEL = { stock: '股票', crypto: '加密货币', fx: '外汇', forex: '外汇',
    futures: '期货', commodity: '大宗商品', index: '指数', bond: '债券', fund: '基金' };
  function mktLabel(m) { return MKT_LABEL[m] ? MKT_LABEL[m] + '（' + m + '）' : String(m || '-'); }
  var DISCLAIMER = '【仅游戏模拟，非真实金融市场，不构成任何投资建议】';
  function friendly(e, what) {
    var msg = (e && e.message) || '';
    if ((e && (e.status === 404 || e.status === 405)) || /404|not found/i.test(msg)) {
      return what + '接口尚未就绪（/admin/api/trade118 新接口上线后自动可用），其余功能不受影响';
    }
    return msg || (what + '失败');
  }
  /* 主路径 404/405（未执行）时试备选路径，防重复结算 */
  function postFallback(paths, body) {
    var i = 0;
    function next() {
      return post(paths[i], body).catch(function (e) {
        i++;
        var notReady = (e && (e.status === 404 || e.status === 405)) || /404|not found/i.test((e && e.message) || '');
        if (notReady && i < paths.length) return next();
        throw e;
      });
    }
    return next();
  }
  var TH = 'style="padding:6px;text-align:left;color:var(--sub);white-space:nowrap"';
  var TD = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);white-space:nowrap"';
  var TDR = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);text-align:right;white-space:nowrap"';
  var INP = 'style="width:92px"';
  var ROW = 'style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec)"';
  var SUB = 'style="color:var(--sub);font-size:12.5px;margin-top:2px"';

  function metric(lbl, val, sub) {
    return '<div class="metric"><div class="m-lbl"><span>' + esc(lbl) + '</span></div>' +
      '<div class="m-num">' + esc(val) + '</div><div class="m-sub">' + esc(sub || '') + '</div></div>';
  }
  function sw(id, on, label, dataAttrs) {
    return '<input type="checkbox" class="sw"' + (id ? ' id="' + id + '"' : '') + ' aria-label="' + esc(label) + '"' +
      (dataAttrs || '') + (on ? ' checked' : '') + '>';
  }

  /* ---------- 统计卡 + 全局开关（熔断等） ---------- */
  function renderOverview(ov) {
    ov = ov || {};
    /* 服务端 admin GET /overview 真实形状：{instruments,by_market:[{market,c}],
       accounts:{c,cash},open_positions,liquidations,halt_all,mood_bp,session_closed,
       amm_pools,ieo_open,auction_queued,book_open,funding_rate_bp} */
    state.overview = ov;
    var stats = $('t118Stats');
    if (stats) {
      var byMarket = Array.isArray(ov.by_market) ? ov.by_market : [];
      state.markets = byMarket.map(function (m) { return String(m.market); });
      var acc = ov.accounts || {};
      stats.innerHTML = '<div class="metrics">' +
        metric('标的总数', fmt(ov.instruments, 0),
               byMarket.length ? byMarket.map(function (m) { return mktLabel(m.market) + ' ' + m.c; }).join(' · ') : '') +
        metric('交易账户', fmt(acc.c, 0), '账户现金合计 ' + centsMoney(acc, ['cash'], [])) +
        metric('在仓持仓', fmt(ov.open_positions, 0), '笔') +
        metric('累计强平', fmt(ov.liquidations, 0), '笔') +
        '</div><div class="metrics">' +
        metric('市场状态', ov.halt_all ? '熔断中' : '正常交易',
               ov.session_closed ? '非交易时段（委托进集合竞价预埋）' : '交易时段') +
        metric('氛围 mood', fmt(ov.mood_bp, 0) + ' bp', '正=偏多氛围，负=偏空') +
        metric('AMM 池 / IEO', fmt(ov.amm_pools, 0) + ' / ' + fmt(ov.ieo_open, 0), '流动池数 / 申购中项目') +
        metric('待撮合委托', fmt((num(ov.auction_queued) || 0) + (num(ov.book_open) || 0), 0),
               '集合竞价 ' + fmt(ov.auction_queued, 0) + ' · 对手盘 ' + fmt(ov.book_open, 0) +
               ' · 资金费率 ' + fmt(ov.funding_rate_bp, 0) + 'bp') +
        '</div>';
    }
    renderConfig();
    renderMarketOptions();
  }

  function renderConfig() {
    var host = $('t118Config');
    if (!host) return;
    /* 只渲染服务端真读的 cfg 键：halt_all 全市场熔断、session_closed 非交易时段、
       mood_bp 氛围。POST /config 必须发 1/0 数字（发布尔会被存成 "true" 读不出）。 */
    var ov = state.overview || {};
    var switches = [
      ['halt_all', '全市场熔断', '开启后全市场暂停交易（下单被拒），关闭恢复', !!num(ov.halt_all)],
      ['session_closed', '非交易时段', '开启后委托进集合竞价预埋队列，关闭为正常交易时段', !!num(ov.session_closed)]
    ];
    var html = '<h3>全局开关（熔断等，改完立即生效）</h3>';
    html += switches.map(function (x) {
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(x[1]) + '</b>' +
        '<div ' + SUB + '>' + esc(x[2]) + '</div>' +
        '<div ' + SUB + '>key：' + esc(x[0]) + '</div></div>' +
        sw('t118Cfg_' + esc(x[0]), x[3], x[1], ' data-t118-cfg="' + esc(x[0]) + '"') + '</div>';
    }).join('');
    html += '<div ' + ROW + '><div style="flex:1"><b>氛围 mood（bp）</b>' +
      '<div ' + SUB + '>行情游走的牛熊氛围，正偏多、负偏空，100bp = 1%</div>' +
      '<div ' + SUB + '>key：mood_bp</div></div>' +
      '<input type="number" step="1" ' + INP + ' id="t118CfgNum_mood_bp" value="' + esc(ov.mood_bp == null ? 0 : ov.mood_bp) + '">' +
      '<button data-t118-cfg-save="mood_bp">保存</button></div>';
    host.innerHTML = html;
    host.querySelectorAll('[data-t118-cfg]').forEach(function (el) {
      el.onchange = async function () {
        var key = el.dataset.t118Cfg;
        var lbl = key === 'halt_all' ? '全市场熔断' : '非交易时段';
        el.disabled = true;
        try {
          var r = await post('/config', { key: key, value: el.checked ? 1 : 0 });
          if (!r || String(r.value) !== (el.checked ? '1' : '0')) throw new Error('服务端未生效（value=' + (r && r.value) + '）');
          if (state.overview) state.overview[key] = el.checked ? 1 : 0;
          toast2(lbl + '已' + (el.checked ? '开启' : '关闭') + '（已生效）');
        } catch (e) {
          el.checked = !el.checked;
          toast2((e && e.message) || '保存失败');
        }
        el.disabled = false;
      };
    });
    host.querySelectorAll('[data-t118-cfg-save]').forEach(function (b) {
      b.onclick = async function () {
        var key = b.dataset.t118CfgSave;
        var v = num(($('t118CfgNum_' + key) || {}).value);
        if (v == null) { toast2('请输入数字'); return; }
        b.disabled = true;
        try {
          var r = await post('/config', { key: key, value: v });
          if (!r || String(r.value) !== String(v)) throw new Error('服务端未生效（value=' + (r && r.value) + '）');
          if (state.overview) state.overview[key] = v;
          toast2('已保存 ' + key + ' = ' + v + '（已生效）');
        } catch (e) { toast2((e && e.message) || '保存失败'); }
        b.disabled = false;
      };
    });
  }

  /* ---------- 标的表 ---------- */
  function renderMarketOptions() {
    var sel = $('t118Market');
    if (!sel) return;
    var seen = {};
    state.markets.concat(state.list.map(function (x) { return x.market; }))
      .forEach(function (m) { if (m) seen[m] = true; });
    var cur = state.market;
    sel.innerHTML = '<option value="">全部市场</option>' + Object.keys(seen).sort().map(function (m) {
      return '<option value="' + esc(m) + '"' + (m === cur ? ' selected' : '') + '>' + esc(mktLabel(m)) + '</option>';
    }).join('');
    var dl = $('t118MarketList');
    if (dl) {
      dl.innerHTML = Object.keys(seen).concat(Object.keys(MKT_LABEL)).filter(function (m, i, a) {
        return a.indexOf(m) === i;
      }).map(function (m) { return '<option value="' + esc(m) + '">' + esc(mktLabel(m)) + '</option>'; }).join('');
    }
    renderCodeOptions();
  }
  function renderCodeOptions() {
    var codes = state.list.map(function (x) { return x.code; }).filter(Boolean);
    ['t118EvCode', 't118AirCode'].forEach(function (id) {
      var el = $(id); if (!el) return;
      var cur = el.value;
      el.innerHTML = codes.map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === cur ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') || '<option value="">（先加载标的）</option>';
    });
    ['t118FundCode', 't118AuctionCode'].forEach(function (id) {
      var el = $(id); if (!el) return;
      var cur = el.value;
      el.innerHTML = '<option value="">全部标的</option>' + codes.map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === cur ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('');
      el.value = cur;
    });
    var em = $('t118EvMarket');
    if (em) {
      var seen = {};
      state.list.forEach(function (x) { if (x.market) seen[x.market] = true; });
      var curM = em.value;
      em.innerHTML = Object.keys(seen).sort().map(function (m) {
        return '<option value="' + esc(m) + '"' + (m === curM ? ' selected' : '') + '>' + esc(mktLabel(m)) + '</option>';
      }).join('') || '<option value="">（暂无市场）</option>';
    }
  }

  function instRow(x) {
    var code = String(x.code || '');
    var pct = num(pick(x, ['change_pct', 'pct', 'changePct', 'chg_pct']));
    var pctHtml = pct == null ? '-' :
      '<span style="color:' + (pct > 0 ? 'var(--red,#ff3b30)' : pct < 0 ? 'var(--green,#34c759)' : 'var(--sub)') +
      ';font-weight:600">' + (pct > 0 ? '+' : '') + pct.toFixed(2) + '%</span>';
    var f = function (field, val, step) {
      return '<input type="number" step="' + (step || 'any') + '" min="0" ' + INP +
        ' data-t118-f="' + field + '" value="' + esc(val == null ? '' : val) + '">';
    };
    return '<tr data-t118-row="' + esc(code) + '">' +
      '<td ' + TD + '><b>' + esc(code) + '</b><div ' + SUB + '>' + esc(x.name || '') + '</div></td>' +
      '<td ' + TD + '>' + esc(mktLabel(x.market)) + '</td>' +
      '<td ' + TDR + '>' + f('price', pick(x, ['price', 'last_price'])) +
        '<div ' + SUB + '>涨跌 ' + pctHtml + '</div></td>' +
      '<td ' + TDR + '>' + f('supply', pick(x, ['supply', 'total_supply'])) + '</td>' +
      '<td ' + TDR + '>' + f('vol_bp', pick(x, ['vol_bp', 'volBp']), '1') +
        '<div ' + SUB + '>' + (num(x.vol_bp) == null ? '' : (x.vol_bp / 100).toFixed(2) + '%') + '</div></td>' +
      '<td ' + TDR + '>' + f('lev_max', pick(x, ['lev_max', 'levMax', 'max_lev']), '1') + '</td>' +
      '<td ' + TDR + '>' + f('fee_bp', pick(x, ['fee_bp', 'feeBp']), '1') +
        '<div ' + SUB + '>' + (num(x.fee_bp) == null ? '' : (x.fee_bp / 100).toFixed(2) + '%') + '</div></td>' +
      '<td ' + TDR + '>' + fmt(pick(x, ['holders', 'holder_count']), 0) + '</td>' +
      '<td ' + TD + '>' + sw('', x.enabled !== false && x.enabled !== 0, code + ' 上架',
          ' data-t118-enabled="' + esc(code) + '"') +
        '<div ' + SUB + '>上架</div></td>' +
      '<td ' + TD + '>' + sw('', !!(x.halted === true || x.halted === 1), code + ' 停牌',
          ' data-t118-halt="' + esc(code) + '"') +
        '<div ' + SUB + '>停牌</div></td>' +
      '<td ' + TD + '><div style="display:flex;gap:6px">' +
        '<button class="primary" data-t118-save="' + esc(code) + '">保存</button>' +
        '<button data-t118-price="' + esc(code) + '">只改价</button>' +
      '</div></td></tr>';
  }

  function rowValues(code) {
    var tr = document.querySelector('tr[data-t118-row="' + CSS.escape(code) + '"]');
    var out = { code: code };
    if (!tr) return out;
    tr.querySelectorAll('[data-t118-f]').forEach(function (el) {
      var v = num(el.value);
      if (v != null) out[el.dataset.t118F] = v;
    });
    var en = tr.querySelector('[data-t118-enabled]');
    if (en) out.enabled = en.checked;
    var x = state.list.filter(function (i) { return String(i.code) === code; })[0] || {};
    if (x.name != null) out.name = x.name;
    if (x.market != null) out.market = x.market;
    return out;
  }

  async function loadInstruments() {
    var host = $('t118Inst');
    if (!host) return;
    var qs = '?market=' + encodeURIComponent(state.market) + '&q=' + encodeURIComponent(state.q);
    var d = await afetch2(B + '/instruments' + qs);
    state.list = arr(d, ['list', 'items', 'instruments', 'rows']);
    renderMarketOptions();
    host.innerHTML = state.list.length
      ? '<div style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse;min-width:1080px">' +
        '<tr><th ' + TH + '>代码 / 名称</th><th ' + TH + '>市场</th><th ' + TH + '>价格</th>' +
        '<th ' + TH + '>发行量 supply</th><th ' + TH + '>波动 vol_bp</th><th ' + TH + '>杠杆上限 lev_max</th>' +
        '<th ' + TH + '>手续费 fee_bp</th><th ' + TH + '>持有人</th><th ' + TH + '>上下架</th>' +
        '<th ' + TH + '>停牌</th><th ' + TH + '>操作</th></tr>' +
        state.list.map(instRow).join('') + '</table></div>' +
        '<p ' + SUB + '>共 ' + state.list.length + ' 个标的。vol_bp / fee_bp 为基点（100bp = 1%）；' +
        '「保存」整行提交 /instrument，「只改价」走 /price 立即改价；上下架、停牌拨动即生效。</p>'
      : '<div class="empty-tip">没有符合条件的标的（换个市场或关键词，或在下方新建标的）</div>';
    bindInstActions(host);
  }

  function bindInstActions(host) {
    host.querySelectorAll('[data-t118-save]').forEach(function (b) {
      b.onclick = async function () {
        var body = rowValues(b.dataset.t118Save);
        if (body.price != null && body.price <= 0) { toast2('价格必须大于 0'); return; }
        b.disabled = true;
        try {
          await post('/instrument', body);
          toast2('标的 ' + body.code + ' 已保存');
          await refresh(false);
        } catch (e) { toast2((e && e.message) || '保存失败'); b.disabled = false; }
      };
    });
    host.querySelectorAll('[data-t118-price]').forEach(function (b) {
      b.onclick = async function () {
        var body = rowValues(b.dataset.t118Price);
        if (body.price == null || body.price <= 0) { toast2('先填大于 0 的价格'); return; }
        if (!await confirm2('把 ' + body.code + ' 价格直接改为 ' + body.price + '？持仓市值随即变化。',
            { okText: '改价' })) return;
        b.disabled = true;
        try {
          await post('/price', { code: body.code, price: body.price });
          toast2(body.code + ' 已改价为 ' + body.price);
          await refresh(false);
        } catch (e) { toast2((e && e.message) || '改价失败'); b.disabled = false; }
      };
    });
    host.querySelectorAll('[data-t118-enabled]').forEach(function (el) {
      el.onchange = async function () {
        var body = rowValues(el.dataset.t118Enabled);
        el.disabled = true;
        try {
          await post('/instrument', body);
          toast2(body.code + ' 已' + (el.checked ? '上架' : '下架'));
        } catch (e) {
          el.checked = !el.checked;
          toast2((e && e.message) || '操作失败');
        }
        el.disabled = false;
      };
    });
    host.querySelectorAll('[data-t118-halt]').forEach(function (el) {
      el.onchange = async function () {
        var code = el.dataset.t118Halt;
        el.disabled = true;
        try {
          await post('/halt', { code: code, halted: el.checked });
          toast2(code + (el.checked ? ' 已停牌' : ' 已复牌'));
          loadOverview().catch(function () {});
        } catch (e) {
          el.checked = !el.checked;
          toast2((e && e.message) || '操作失败');
        }
        el.disabled = false;
      };
    });
  }

  /* ---------- 用户资产表 ---------- */
  async function loadUsers() {
    var host = $('t118Users');
    if (!host) return;
    var d = await afetch2(B + '/users');
    var users = arr(d, ['list', 'users', 'items', 'rows']);
    var q = state.userQ.trim().toLowerCase();
    var shown = q ? users.filter(function (u) {
      return [u.uid, u.id, u.nickname, u.name, u.username].join(' ').toLowerCase().indexOf(q) >= 0;
    }) : users;
    host.innerHTML = shown.length
      ? '<div style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse;min-width:760px">' +
        '<tr><th ' + TH + '>用户</th><th ' + TH + '>现金</th><th ' + TH + '>保证金</th>' +
        '<th ' + TH + '>持仓市值</th><th ' + TH + '>总资产</th><th ' + TH + '>盈亏</th><th ' + TH + '>持仓数</th></tr>' +
        shown.slice(0, 200).map(function (u) {
          var pnl = num(pick(u, ['pnl', 'profit', 'total_pnl', 'unrealized_pnl']));
          return '<tr><td ' + TD + '><b>' + esc(pick(u, ['nickname', 'name', 'username']) || '-') + '</b>' +
            '<div ' + SUB + '>uid ' + esc(pick(u, ['uid', 'id', 'user_id']) == null ? '-' : pick(u, ['uid', 'id', 'user_id'])) + '</div></td>' +
            '<td ' + TDR + '>' + money(pick(u, ['cash', 'balance', 'available'])) + '</td>' +
            '<td ' + TDR + '>' + money(pick(u, ['margin', 'margin_used', 'frozen'])) + '</td>' +
            '<td ' + TDR + '>' + money(pick(u, ['position_value', 'holdings_value', 'market_value'])) + '</td>' +
            '<td ' + TDR + '><b>' + money(pick(u, ['equity', 'total_assets', 'assets', 'total'])) + '</b></td>' +
            '<td ' + TDR + '>' + (pnl == null ? '-' :
              '<span style="color:' + (pnl > 0 ? 'var(--red,#ff3b30)' : pnl < 0 ? 'var(--green,#34c759)' : 'var(--sub)') +
              ';font-weight:600">' + (pnl > 0 ? '+' : '') + money(pnl).replace('¥-', '-¥') + '</span>') + '</td>' +
            '<td ' + TDR + '>' + fmt(pick(u, ['positions', 'position_count', 'holdings']), 0) + '</td></tr>';
        }).join('') + '</table></div>' +
        '<p ' + SUB + '>共 ' + users.length + ' 个用户' + (q ? '，筛选后 ' + shown.length + ' 个' : '') +
        (shown.length > 200 ? '，仅显示前 200 个' : '') + '。红涨绿跌。</p>'
      : '<div class="empty-tip">' + (users.length ? '没有符合筛选的用户' : '暂无用户资产数据') + '</div>';
  }

  /* ---------- IEO 项目管理 ---------- */
  var IEO_STATUS = { upcoming: '即将开始', pending: '即将开始', open: '申购中', ongoing: '申购中',
    active: '申购中', paused: '已暂停', closed: '已结束', ended: '已结束',
    settled: '已分配', allocated: '已分配', cancelled: '已取消' };
  function fmtTime2(t) {
    if (t == null || t === '') return '-';
    var n = Number(t);
    var d = isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(t);
    return isNaN(d) ? String(t) : d.toLocaleString('zh-CN', { hour12: false });
  }
  async function loadIeo() {
    var host = $('t118IeoList');
    if (!host) return;
    try {
      var d = await afetch2(B + '/ieo');
      var list = arr(d, ['list', 'projects', 'items', 'rows']);
      state.ieo = list;
      host.innerHTML = list.length
        ? '<div style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse;min-width:860px">' +
          '<tr><th ' + TH + '>项目</th><th ' + TH + '>发行价</th><th ' + TH + '>发行总量</th>' +
          '<th ' + TH + '>已申购</th><th ' + TH + '>申购窗口</th><th ' + TH + '>状态</th><th ' + TH + '>操作</th></tr>' +
          list.map(function (p, i) {
            var st = String(p.status || 'upcoming').toLowerCase();
            return '<tr><td ' + TD + '><b>' + esc(p.code || '-') + '</b><div ' + SUB + '>' + esc(p.name || '') + '</div></td>' +
              '<td ' + TDR + '>' + fmt(pick(p, ['price', 'issue_price', 'subscribe_price'])) + '</td>' +
              '<td ' + TDR + '>' + fmt(pick(p, ['total_qty', 'total', 'supply']), 0) + '</td>' +
              '<td ' + TDR + '>' + fmt(pick(p, ['subscribed_qty', 'subscribed', 'raised_qty']), 0) + '</td>' +
              '<td ' + TD + '>' + esc(fmtTime2(pick(p, ['start_at', 'starts_at']))) +
                '<div ' + SUB + '>至 ' + esc(fmtTime2(pick(p, ['end_at', 'ends_at']))) + '</div></td>' +
              '<td ' + TD + '>' + esc(IEO_STATUS[st] || st) + '</td>' +
              '<td ' + TD + '><div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button data-t118-ieo-status="' + i + ':open">上线申购</button>' +
                '<button data-t118-ieo-status="' + i + ':paused">暂停</button>' +
                '<button data-t118-ieo-status="' + i + ':closed">结束</button>' +
                '<button class="primary" data-t118-ieo-settle="' + i + '">配售结算</button>' +
              '</div></td></tr>';
          }).join('') + '</table></div>' +
          '<p ' + SUB + '>共 ' + list.length + ' 个 IEO 项目。配售结算按申购比例分配、未中签退回模拟账户，结算后不可重复执行（以服务端幂等为准）。</p>'
        : '<div class="empty-tip">暂无 IEO 项目，在下方新建</div>';
      host.querySelectorAll('[data-t118-ieo-status]').forEach(function (b) {
        b.onclick = async function () {
          var parts = b.dataset.t118IeoStatus.split(':');
          var p = (state.ieo || [])[Number(parts[0])] || {};
          var status = parts[1];
          b.disabled = true;
          try {
            await post('/ieo/update', { id: pick(p, ['id', 'project_id']), code: p.code || '', status: status });
            toast2('IEO 项目 ' + (p.code || '') + ' 状态已改为「' + (IEO_STATUS[status] || status) + '」');
            await loadIeo();
          } catch (e) { toast2(friendly(e, 'IEO项目管理')); b.disabled = false; }
        };
      });
      host.querySelectorAll('[data-t118-ieo-settle]').forEach(function (b) {
        b.onclick = async function () {
          var p = (state.ieo || [])[Number(b.dataset.t118IeoSettle)] || {};
          if (!await confirm2('对 IEO 项目 ' + (p.code || '') + ' 执行配售结算？将按申购比例分配并退回未中签模拟资金。',
              { okText: '结算' })) return;
          b.disabled = true;
          try {
            var r = await post('/ieo/settle', { id: pick(p, ['id', 'project_id']), code: p.code || '' });
            var n = r && pick(r, ['allocated', 'allocations', 'users', 'count']);
            toast2('IEO 项目 ' + (p.code || '') + ' 配售结算完成' + (n == null ? '' : '，共 ' + n + ' 人获配'));
            await loadIeo();
          } catch (e) { toast2(friendly(e, 'IEO配售结算')); b.disabled = false; }
        };
      });
    } catch (e) {
      /* 新接口未就绪只影响本卡片，不拖垮整页 */
      host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, 'IEO项目管理')) + '</div>';
    }
  }


  /* ---------- 稳市机构 / 空单监控 / 性能看板（纯虚拟，单卡容错） ---------- */
  function centsMoney(o, centsKeys, yuanKeys) {
    var c = pick(o, centsKeys);
    if (c != null) return '¥' + fmt(num(c) / 100);
    var y = pick(o, yuanKeys);
    return y == null ? '暂无数据' : '¥' + fmt(y);
  }
  function ratioPct(v) {
    var n = num(v); if (n == null) return null;
    return n > 10 ? n : n * 100;
  }
  function cardErr(host, e, what, retryFn) {
    if (!host) return;
    host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, what)) + '</div>' +
      '<div style="margin-top:10px"><button data-t118-card-retry="1">重试</button></div>';
    var b = host.querySelector('[data-t118-card-retry]');
    if (b) b.onclick = function () { retryFn(); };
  }
  function kvRows(pairs) {
    return pairs.filter(function (x) { return x[1] != null && x[1] !== ''; }).map(function (x) {
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(x[0]) + '</b>' +
        (x[2] ? '<div ' + SUB + '>' + esc(x[2]) + '</div>' : '') + '</div><span>' + esc(x[1]) + '</span></div>';
    }).join('');
  }

  async function loadStabilizerAdmin() {
    var host = $('t118Stab');
    if (!host) return;
    try {
      var d = await afetch2(B + '/stabilizer');
      renderStabilizerAdmin(d || {});
    } catch (e) { cardErr(host, e, '稳市机构', loadStabilizerAdmin); }
  }
  function renderStabilizerAdmin(d) {
    var host = $('t118Stab');
    if (!host) return;
    /* 服务端 admin GET /stabilizer 真实形状：overview 本体
       {index:{avg_change_pct,up,down,stocks},tier,auto_on,halt_all,thresholds,totals,
        institutions:[{id,name,fund_cap_cents,balance_cents,used_cents,enabled,paused,
          holdings:[{code,name,qty,price,value_cents,pnl_cents}]}],
        announcements:[{title,body,created_at}],recent_ledger:[{name,type,amount_cents,
          balance_after,code,qty,price,note,created_at}],audit,notice} */
    var tier = Math.max(0, Math.min(3, Math.floor(num(d.tier) || 0)));
    var idx = d.index || {};
    var totals = d.totals || {};
    var insts = Array.isArray(d.institutions) ? d.institutions : [];
    var ready = insts.filter(function (x) { return x.enabled !== false && !x.paused; });
    var pausedAll = d.auto_on === false || (insts.length > 0 && ready.length === 0);
    var tierCn = ['', '一级', '二级', '三级'][tier];
    var stateCn = d.halt_all ? '市场熔断 · 已暂停' : pausedAll ? '已暂停'
      : tier > 0 ? tierCn + '协同承接中' : '待命监测';
    var th = d.thresholds || {};
    var avg = num(idx.avg_change_pct);
    var html = '<div class="metrics">' +
      metric('稳市状态', stateCn, '自动承接 ' + (d.auto_on === false ? '关' : '开') + ' · 纯虚拟模拟机构') +
      metric('模拟指数均值', avg == null ? '暂无数据' : (avg > 0 ? '+' : '') + fmt(avg) + '%',
             '股票 ' + fmt(idx.stocks, 0) + ' 只 · 涨 ' + fmt(idx.up, 0) + ' / 跌 ' + fmt(idx.down, 0)) +
      metric('可用资金池', centsMoney(totals, ['balance_cents'], []), '四家余额合计') +
      metric('资金上限', centsMoney(totals, ['fund_cap_cents'], []),
             '已用 ' + centsMoney({ v: (num(totals.fund_cap_cents) || 0) - (num(totals.balance_cents) || 0) }, ['v'], [])) +
      '</div><div class="metrics">' +
      metric('启用机构', fmt(totals.enabled, 0) + ' / ' + fmt(totals.institutions, 0), '家（未暂停）') +
      metric('持仓市值', centsMoney(totals, ['holdings_value_cents'], []), '四家持仓合计') +
      metric('分级阈值', 'L1 ' + fmt(th.level_one_pct) + '% · L2 ' + fmt(th.level_two_pct) + '% · L3 ' + fmt(th.level_three_pct) + '%',
             '指数均值跌破即分级承接') +
      metric('回暖/熔断线', '回暖 ' + fmt(th.recover_pct) + '% · 熔断 ' + fmt(th.circuit_pct) + '%',
             '回暖减仓 ' + (th.sell_on_recover ? '开' : '关') + ' · 熔断联动 ' + (th.circuit_on ? '开' : '关')) +
      '</div>';
    if (insts.length) {
      html += '<h4 style="margin:16px 0 4px">四家稳市机构（逐家）</h4>' +
        '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr>' +
        '<th ' + TH + '>机构</th><th ' + TH + '>余额</th><th ' + TH + '>上限</th><th ' + TH + '>已用</th>' +
        '<th ' + TH + '>持仓</th><th ' + TH + '>状态</th></tr></thead><tbody>' +
        insts.map(function (x) {
          var hs = Array.isArray(x.holdings) ? x.holdings : [];
          var hv = hs.reduce(function (a, h) { return a + (num(h.value_cents) || 0); }, 0);
          var htxt = hs.length ? hs.length + ' 个 · ' + centsMoney({ v: hv }, ['v'], []) +
            '（' + hs.slice(0, 3).map(function (h) { return h.name || h.code; }).join('、') + (hs.length > 3 ? '…' : '') + '）' : '无持仓';
          var st = x.enabled === false ? '已禁用' : x.paused ? '已暂停' : '正常待命';
          return '<tr><td ' + TD + '><b>' + esc(x.name) + '</b></td>' +
            '<td ' + TDR + '>' + centsMoney(x, ['balance_cents'], []) + '</td>' +
            '<td ' + TDR + '>' + centsMoney(x, ['fund_cap_cents'], []) + '</td>' +
            '<td ' + TDR + '>' + centsMoney(x, ['used_cents'], []) + '</td>' +
            '<td ' + TD + '>' + esc(htxt) + '</td>' +
            '<td ' + TD + '>' + esc(st) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    var anns = Array.isArray(d.announcements) ? d.announcements : [];
    if (anns.length) {
      html += '<h4 style="margin:16px 0 4px">最新稳市公告</h4>' + anns.slice(0, 5).map(function (a) {
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(a.title || '稳市公告') + '</b>' +
          '<div ' + SUB + '>' + esc(a.body || '') + '</div></div>' +
          '<span ' + SUB + '>' + esc(fmtTime2(a.created_at)) + '</span></div>';
      }).join('');
    }
    /* 操作区：机构可选单家/全部（默认汇鑫稳投），协同可选等级（默认当前等级或三级） */
    var defTier = tier > 0 ? tier : 3;
    html += field('t118StabSel', '选择机构', '注入/单增持/暂停恢复作用对象；选「全部四家」时注入与单增持为每家各执行该金额',
        '<select id="t118StabSel" style="width:200px">' +
        insts.map(function (x, i) {
          return '<option value="' + esc(x.id) + '"' + (i === 0 ? ' selected' : '') + '>' + esc(x.name) + '</option>';
        }).join('') + '<option value="all">全部四家</option></select>') +
      field('t118StabTier', '手动协同等级', '一级一家、二级两家、三级四家协同承接（不看当前指数，强制执行）',
        '<select id="t118StabTier" style="width:200px">' +
        [1, 2, 3].map(function (t) {
          return '<option value="' + t + '"' + (t === defTier ? ' selected' : '') + '>' +
            ['', '一级', '二级', '三级'][t] + '协同</option>';
        }).join('') + '</select>') +
      field('t118StabAmt', '金额（元）', '注入资金 / 单增持预算，模拟资金',
        '<input id="t118StabAmt" type="number" step="any" min="0" style="width:160px" placeholder="如 100000">') +
      field('t118StabCode', '单增持标的 code', '仅「单增持」时使用，如某只股票代码',
        '<input id="t118StabCode" style="width:160px" placeholder="股票代码">') +
      '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="primary" data-t118-stab-act="coordinate">手动协同</button>' +
      '<button data-t118-stab-act="inject">注入资金</button>' +
      '<button data-t118-stab-act="single">单增持</button>' +
      '<button data-t118-stab-act="pause">暂停</button>' +
      '<button data-t118-stab-act="resume">恢复</button>' +
      '<button data-t118-stab-refresh="1">刷新总览</button></div>' +
      '<div id="t118StabResult" ' + SUB + ' style="margin-top:10px"></div>';
    var ledger = Array.isArray(d.recent_ledger) ? d.recent_ledger : [];
    if (ledger.length) {
      var typeCn = { buy: '承接买入', sell: '减仓卖出', inject: '资金注入' };
      html += '<h4 style="margin:16px 0 4px">最近机构流水</h4>' + ledger.slice(0, 15).map(function (l) {
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(l.name || '-') + ' · ' +
          esc(typeCn[l.type] || l.type || '-') + '</b>' +
          '<div ' + SUB + '>' + esc([l.code, l.qty ? '数量 ' + l.qty : '', l.note].filter(Boolean).join(' · ')) + '</div></div>' +
          '<span>' + esc(centsMoney(l, ['amount_cents'], [])) + '</span>' +
          '<span ' + SUB + '>余 ' + esc(centsMoney(l, ['balance_after'], [])) + '</span>' +
          '<span ' + SUB + '>' + esc(fmtTime2(l.created_at)) + '</span></div>';
      }).join('');
    }
    host.innerHTML = html;
    var rf = host.querySelector('[data-t118-stab-refresh]');
    if (rf) rf.onclick = function () { loadStabilizerAdmin(); };
    host.querySelectorAll('[data-t118-stab-act]').forEach(function (b) {
      b.onclick = async function () {
        var action = b.dataset.t118StabAct;
        var sel = ($('t118StabSel') || {}).value || '';
        var selName = sel === 'all' ? '全部四家'
          : ((insts.filter(function (x) { return String(x.id) === String(sel); })[0] || {}).name || sel);
        var yuan = num(($('t118StabAmt') || {}).value);
        var code = (($('t118StabCode') || {}).value || '').trim();
        var tierSel = Math.floor(num(($('t118StabTier') || {}).value) || 3);
        if ((action === 'inject' || action === 'single') && (yuan == null || yuan <= 0)) { toast2('金额必须大于 0'); return; }
        if (action === 'single' && !code) { toast2('单增持请填标的代码'); return; }
        var lbl = { coordinate: ['', '一级', '二级', '三级'][tierSel] + '手动协同',
          inject: '给' + selName + '注入 ¥' + fmt(yuan) + (sel === 'all' ? '（每家各注入）' : ''),
          single: selName + '单增持 ' + code + ' ¥' + fmt(yuan) + (sel === 'all' ? '（每家各增持）' : ''),
          pause: '暂停' + selName, resume: '恢复' + selName }[action];
        if (!await confirm2('确认执行「' + lbl + '」？稳市机构为纯虚拟模拟，动作将记录审计。',
            { danger: action === 'pause', okText: '执行' })) return;
        b.disabled = true;
        var resultEl = $('t118StabResult');
        try {
          var msg;
          if (action === 'coordinate') {
            var r = await post('/stabilizer/action', { action: 'coordinate', tier: tierSel });
            msg = r && r.acted
              ? '已执行' + ['', '一级', '二级', '三级'][r.tier || tierSel] + '协同：' +
                (r.participants || []).join('、') + ' 承接买入 ' + ((r.buys || []).length) + ' 笔，合计 ' +
                centsMoney({ v: r.total_cost_cents }, ['v'], []) +
                ((r.exhausted || []).length ? '；资金耗尽：' + r.exhausted.join('、') : '')
              : '未执行：' + ((r && r.reason) || '服务端未承接（acted=false）');
          } else if (action === 'pause' || action === 'resume') {
            var body = { action: action };
            if (sel === 'all') body.global = true; else body.stab_id = Number(sel);
            var r2 = await post('/stabilizer/action', body);
            msg = (r2 && r2.scope ? r2.scope : selName) + (action === 'pause' ? '已暂停' : '已恢复') +
              '；自动承接当前' + (r2 && r2.auto_on ? '开' : '关');
          } else {
            /* inject / single：服务端要求 stab_id，选全部时逐家执行并如实汇总 */
            var targets = sel === 'all' ? insts : insts.filter(function (x) { return String(x.id) === String(sel); });
            var done = [], failed = [];
            for (var i = 0; i < targets.length; i++) {
              try {
                var bb = { action: action, stab_id: targets[i].id, amount_cents: Math.round(yuan * 100) };
                if (action === 'single') bb.code = code;
                var rr = await post('/stabilizer/action', bb);
                done.push(action === 'inject'
                  ? targets[i].name + ' 注入后余额 ' + centsMoney(rr, ['balance_cents'], [])
                  : targets[i].name + ' 增持 ' + (rr.name || code) + ' ' + fmt(rr.qty, 0) + ' 股');
              } catch (e2) { failed.push(targets[i].name + '：' + friendly(e2, '稳市动作')); }
            }
            msg = (done.length ? '已执行：' + done.join('；') : '未执行') +
              (failed.length ? '。失败：' + failed.join('；') : '');
          }
          toast2(msg);
          if (resultEl) resultEl.textContent = msg;
          await loadStabilizerAdmin();
          var re2 = $('t118StabResult');
          if (re2) re2.textContent = msg;
        } catch (e) {
          toast2(friendly(e, '稳市动作'));
          if (resultEl) resultEl.textContent = '未执行：' + friendly(e, '稳市动作');
          b.disabled = false;
        }
      };
    });
  }

  /* 监管开关只保留服务端 creditRegulate 真认的键，绝不留假开关：
     global_off=暂停新增卖空（开=暂停，语义取反已标注）、naked_on=裸卖空；
     保证金比例/单日限额/单标的暂停与券源量/冻结账户走下方真接口。 */
  var REGULATE_LABEL = {
    global_off: ['暂停新增卖空', '开启=暂停新增融券卖空（存量可回补）；关闭=正常开放'],
    naked_on: ['裸卖空', '开启=允许无券源裸卖空；关闭=必须有券源才可融券']
  };
  async function loadCreditMonitor() {
    var host = $('t118CreditMon');
    if (!host) return;
    try {
      var d = await afetch2(B + '/credit/monitor');
      renderCreditMonitor(d || {});
    } catch (e) { cardErr(host, e, '空单监控', loadCreditMonitor); }
  }
  function renderCreditMonitor(d) {
    var host = $('t118CreditMon');
    if (!host) return;
    /* 服务端 creditMonitor 真实形状：{totals,pressure,at_risk,positions,borrow_sources,accounts,cfg} */
    var totals = d.totals || {};
    var pressure = d.pressure || {};
    var cfg = d.cfg || {};
    var atRisk = Array.isArray(d.at_risk) ? d.at_risk : [];
    var positions = Array.isArray(d.positions) ? d.positions : [];
    var byCode = Array.isArray(pressure.by_code) ? pressure.by_code : [];
    var accounts = Array.isArray(d.accounts) ? d.accounts : [];
    var sources = Array.isArray(d.borrow_sources) ? d.borrow_sources : [];
    var topShare = num(pressure.top_share);
    var html = '<div class="metrics">' +
      metric('空单持仓', fmt(totals.open_shorts, 0), '笔（未回补）') +
      metric('空单市值', centsMoney(totals, ['short_notional_cents'], []), '模拟市值') +
      metric('信用账户', fmt(totals.credit_accounts, 0), '冻结 ' + fmt(totals.frozen_accounts, 0) + ' 个') +
      metric('担保预警', fmt(atRisk.length, 0), '笔低于预警线 ' + fmt((num(cfg.warn_ratio_bp) || 13000) / 100, 0) + '%') +
      '</div><div class="metrics">' +
      metric('第一大户占比', topShare == null ? '暂无数据' : fmt(topShare * 100) + '%',
             pressure.concentrated ? '已集中（≥50%），抛压权重更高' : '未集中') +
      metric('空头抛压', pressure.mood_on ? fmt(pressure.mood_delta_bp, 0) + ' bp' : '未开启',
             'mood 联动' + (pressure.mood_on ? '开' : '关')) +
      metric('券源标的', fmt(totals.borrow_codes, 0), '个已建券源') +
      metric('业务状态', cfg.global_off ? '已暂停新增' : (cfg.on === false ? '已关闭' : '正常开放'),
             '裸卖空 ' + (cfg.naked_on ? '开' : '关')) +
      '</div>';
    html += '<h4 style="margin:16px 0 4px">监管开关（改完立即生效，服务端真接口）</h4>' +
      Object.keys(REGULATE_LABEL).map(function (k) {
        var meta = REGULATE_LABEL[k];
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
          '<div ' + SUB + '>' + esc(meta[1]) + '</div>' +
          '<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
          sw('', !!cfg[k], meta[0], ' data-t118-regulate="' + esc(k) + '"') + '</div>';
      }).join('');
    html += kvRows([
      ['保证金比例', cfg.margin_ratio_bp == null ? null : fmt(num(cfg.margin_ratio_bp) / 100) + '%', '融券需冻结的保证金占市值比例'],
      ['单日限额', cfg.daily_limit_cents == null ? null : (num(cfg.daily_limit_cents) > 0 ? centsMoney(cfg, ['daily_limit_cents'], []) : '不限'), '单账户单日融券市值上限，0=不限（默认不限）'],
      ['开通门槛', cfg.min_cash_cents == null ? null : centsMoney(cfg, ['min_cash_cents'], []), '交易账户现金门槛'],
      ['融券日息', cfg.interest_bp_day == null ? null : fmt(num(cfg.interest_bp_day) / 100, 3) + '%', '按日计息'],
      ['预警 / 强平线', (cfg.warn_ratio_bp == null ? '-' : fmt(num(cfg.warn_ratio_bp) / 100, 0) + '%') +
        ' / ' + (cfg.liq_ratio_bp == null ? '-' : fmt(num(cfg.liq_ratio_bp) / 100, 0) + '%'), '维持担保比例']
    ]);
    html += field('t118MarginPct', '调整保证金比例（%）', '如 50 表示 50%，保存后立即生效',
        '<input id="t118MarginPct" type="number" step="any" min="0" style="width:120px" value="' +
        esc(cfg.margin_ratio_bp == null ? '' : num(cfg.margin_ratio_bp) / 100) + '">' +
        '<button data-t118-reg-save="margin" style="margin-left:8px">保存</button>') +
      field('t118DailyLimit', '调整单日限额（元）', '单账户单日融券市值上限，填 0=不限（默认不限）',
        '<input id="t118DailyLimit" type="number" step="any" min="0" style="width:140px" value="' +
        esc(cfg.daily_limit_cents == null ? '' : num(cfg.daily_limit_cents) / 100) + '">' +
        '<button data-t118-reg-save="daily" style="margin-left:8px">保存</button>') +
      field('t118BorrowCode', '单标的监管 code', '暂停/恢复该标的融券，或设置券源总量',
        '<input id="t118BorrowCode" style="width:120px" placeholder="股票代码">' +
        '<input id="t118BorrowQty" type="number" step="any" min="0" style="width:120px;margin-left:8px" placeholder="券源总量">' +
        '<button data-t118-reg-save="codePause" style="margin-left:8px">暂停该标的</button>' +
        '<button data-t118-reg-save="codeResume" style="margin-left:8px">恢复</button>' +
        '<button data-t118-reg-save="borrowQty" style="margin-left:8px">设券源量</button>');
    if (byCode.length) {
      var totalNotional = num(pressure.total_notional_cents) || 0;
      html += '<h4 style="margin:16px 0 4px">空单集中度（按标的）</h4>' +
        '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr>' +
        '<th ' + TH + '>标的</th><th ' + TH + '>空单量</th><th ' + TH + '>市值</th>' +
        '<th ' + TH + '>账户数</th><th ' + TH + '>占比</th></tr></thead><tbody>' +
        byCode.slice(0, 20).map(function (x) {
          return '<tr><td ' + TD + '>' + esc(x.code || '-') + '</td>' +
            '<td ' + TDR + '>' + fmt(x.qty) + '</td>' +
            '<td ' + TDR + '>' + centsMoney(x, ['notional_cents'], []) + '</td>' +
            '<td ' + TDR + '>' + fmt(x.users, 0) + '</td>' +
            '<td ' + TDR + '>' + (totalNotional > 0 ? fmt(num(x.notional_cents) / totalNotional * 100) + '%' : '暂无数据') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (atRisk.length) {
      html += '<h4 style="margin:16px 0 4px">担保比例预警空单</h4>' + atRisk.slice(0, 20).map(function (u) {
        var m = u.maintenance || {};
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(u.name || u.code || '-') +
          '（' + esc(u.code || '') + '）</b>' +
          '<div ' + SUB + '>uid：' + esc(u.user_id) + ' · 数量 ' + fmt(u.qty) +
          (m.liquidate ? ' · 已触强平线' : ' · 低于预警线') + '</div></div>' +
          '<span style="color:#c92a37;font-weight:700">' +
          (m.ratio == null ? '暂无数据' : fmt(num(m.ratio) * 100) + '%') + '</span></div>';
      }).join('');
    }
    if (positions.length) {
      html += '<h4 style="margin:16px 0 4px">在仓空单（最近 ' + Math.min(positions.length, 15) + ' 笔）</h4>' +
        positions.slice(0, 15).map(function (u) {
          var m = u.maintenance || {};
          return '<div ' + ROW + '><div style="flex:1"><b>' + esc(u.name || u.code || '-') + '</b>' +
            '<div ' + SUB + '>uid：' + esc(u.user_id) + ' · 数量 ' + fmt(u.qty) + ' · 借入价 ' + fmt(u.entry) +
            ' · 现价 ' + fmt(u.price) + (u.naked ? ' · 裸卖空' : '') + '</div></div>' +
            '<span>' + esc(centsMoney(u, ['pnl_cents'], [])) + '</span>' +
            '<span ' + SUB + '>担保 ' + (m.ratio == null ? '-' : fmt(num(m.ratio) * 100) + '%') + '</span></div>';
        }).join('');
    }
    if (accounts.length) {
      html += '<h4 style="margin:16px 0 4px">信用账户</h4>' + accounts.slice(0, 20).map(function (a) {
        var frozen = a.status === 'frozen';
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(a.username || a.account || ('uid ' + a.user_id)) + '</b>' +
          '<div ' + SUB + '>uid：' + esc(a.user_id) + ' · ' + (frozen ? '已冻结' : '正常') +
          ' · 欠款 ' + centsMoney(a, ['debt_cents'], []) +
          ' · 累计利息 ' + centsMoney(a, ['total_interest_cents'], []) + '</div></div>' +
          '<button data-t118-freeze="' + esc(a.user_id) + '" data-frozen="' + (frozen ? '0' : '1') + '">' +
          (frozen ? '解冻' : '冻结') + '</button></div>';
      }).join('');
    }
    if (sources.length) {
      html += '<h4 style="margin:16px 0 4px">券源（前 ' + Math.min(sources.length, 20) + '）</h4>' +
        '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%"><thead><tr>' +
        '<th ' + TH + '>标的</th><th ' + TH + '>总量</th><th ' + TH + '>已借</th><th ' + TH + '>可用</th>' +
        '<th ' + TH + '>保证金</th><th ' + TH + '>状态</th></tr></thead><tbody>' +
        sources.slice(0, 20).map(function (x) {
          return '<tr><td ' + TD + '>' + esc(x.name || x.code) + '（' + esc(x.code) + '）</td>' +
            '<td ' + TDR + '>' + fmt(x.total_qty, 0) + '</td>' +
            '<td ' + TDR + '>' + fmt(x.borrowed_qty, 0) + '</td>' +
            '<td ' + TDR + '>' + fmt(x.available_qty, 0) + '</td>' +
            '<td ' + TDR + '>' + (x.margin_ratio_bp == null ? '-' : fmt(num(x.margin_ratio_bp) / 100) + '%') + '</td>' +
            '<td ' + TD + '>' + (x.paused ? '已暂停' : '正常') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '<div style="margin-top:14px"><button data-t118-credit-refresh="1">刷新空单监控</button></div>';
    host.innerHTML = html;
    var rf = host.querySelector('[data-t118-credit-refresh]');
    if (rf) rf.onclick = function () { loadCreditMonitor(); };
    async function regulate(body, okMsg) {
      var r = await post('/credit/regulate', body);
      var applied = (r && r.applied) || {};
      if (!Object.keys(applied).length) throw new Error('服务端未应用任何监管项（applied 为空），未生效');
      toast2(okMsg + '（已生效：' + Object.keys(applied).map(function (k) {
        return k + '=' + applied[k];
      }).join('，') + '）');
      if (r && r.monitor) renderCreditMonitor(r.monitor); else await loadCreditMonitor();
      return applied;
    }
    host.querySelectorAll('[data-t118-regulate]').forEach(function (el) {
      el.onchange = async function () {
        var key = el.dataset.t118Regulate;
        var lbl = REGULATE_LABEL[key] ? REGULATE_LABEL[key][0] : key;
        el.disabled = true;
        try {
          var body = {}; body[key] = el.checked;
          var applied = await regulate(body, lbl + '已' + (el.checked ? '开启' : '关闭'));
          if (applied[key] !== el.checked) { el.checked = !el.checked; toast2(lbl + '未生效，已还原开关'); }
        } catch (e) {
          el.checked = !el.checked;
          el.disabled = false;
          toast2(friendly(e, '监管开关'));
        }
      };
    });
    host.querySelectorAll('[data-t118-reg-save]').forEach(function (b) {
      b.onclick = async function () {
        var kind = b.dataset.t118RegSave;
        var code = (($('t118BorrowCode') || {}).value || '').trim();
        b.disabled = true;
        try {
          if (kind === 'margin') {
            var pct = num(($('t118MarginPct') || {}).value);
            if (pct == null || pct < 0) throw new Error('保证金比例不合法');
            await regulate({ margin_ratio_bp: Math.round(pct * 100) }, '保证金比例已保存');
          } else if (kind === 'daily') {
            var yuan = num(($('t118DailyLimit') || {}).value);
            if (yuan == null || yuan < 0) throw new Error('单日限额不合法');
            await regulate({ daily_limit_cents: Math.round(yuan * 100) }, '单日限额已保存');
          } else if (kind === 'codePause' || kind === 'codeResume') {
            if (!code) throw new Error('请先填标的代码');
            await regulate({ code: code, code_paused: kind === 'codePause' },
              code + (kind === 'codePause' ? ' 融券已暂停' : ' 融券已恢复'));
          } else if (kind === 'borrowQty') {
            var qty = num(($('t118BorrowQty') || {}).value);
            if (!code) throw new Error('请先填标的代码');
            if (qty == null || qty < 0) throw new Error('券源总量不合法');
            await regulate({ code: code, borrow_total_qty: qty }, code + ' 券源总量已保存');
          }
        } catch (e) { toast2(friendly(e, '监管设置')); b.disabled = false; }
      };
    });
    host.querySelectorAll('[data-t118-freeze]').forEach(function (b) {
      b.onclick = async function () {
        var uid = Number(b.dataset.t118Freeze);
        var frozen = b.dataset.frozen === '1';
        if (!await confirm2('确认' + (frozen ? '冻结' : '解冻') + ' uid ' + uid + ' 的融券账户？',
            { danger: frozen, okText: frozen ? '冻结' : '解冻' })) return;
        b.disabled = true;
        try {
          await regulate({ freeze_user: uid, frozen: frozen },
            'uid ' + uid + ' 融券账户已' + (frozen ? '冻结' : '解冻'));
        } catch (e) { toast2(friendly(e, '账户冻结')); b.disabled = false; }
      };
    });
  }

  async function loadPerf(force) {
    var host = $('t118Perf');
    if (!host) return;
    try {
      var d = await afetch2(B + '/perf/dashboard' + (force ? '?refresh=1' : ''));
      renderPerf(d || {});
    } catch (e) { cardErr(host, e, '性能看板', function () { loadPerf(force); }); }
  }
  function renderPerf(d) {
    var host = $('t118Perf');
    if (!host) return;
    /* 服务端 perfDashboard 真实形状：{instruments,by_market,index,top_up,top_down,
       accounts:{c,cash_cents,frozen_cents},open_positions,pending_orders,ledger_day,
       fills_day,liquidations_day,stabilizer,credit,stream,halt_all,mood_bp,computed_at,
       cache_age_ms,cache_ttl_ms,computes,served_from_cache}（预计算缓存，非 QPS/P95） */
    var p = d;
    var idx = p.index || {};
    var acc = p.accounts || {};
    var stream = p.stream || {};
    var stab = p.stabilizer || {};
    var credit = p.credit || {};
    var avg = num(idx.avg_change_pct);
    var html = '<div class="metrics">' +
      metric('上架标的', fmt(p.instruments, 0), '个') +
      metric('模拟指数均值', avg == null ? '暂无数据' : (avg > 0 ? '+' : '') + fmt(avg) + '%',
             '涨 ' + fmt(idx.up, 0) + ' / 跌 ' + fmt(idx.down, 0)) +
      metric('在仓持仓', fmt(p.open_positions, 0), '笔') +
      metric('待撮合委托', fmt(p.pending_orders, 0), '笔') +
      '</div><div class="metrics">' +
      metric('交易账户', fmt(acc.c, 0), '个') +
      metric('账户现金', centsMoney(acc, ['cash_cents'], []), '冻结 ' + centsMoney(acc, ['frozen_cents'], [])) +
      metric('今日成交', fmt(p.fills_day, 0), '笔') +
      metric('今日强平', fmt(p.liquidations_day, 0), '笔') +
      '</div>';
    var byMarket = Array.isArray(p.by_market) ? p.by_market : [];
    html += kvRows([
      ['各市场标的', byMarket.length ? byMarket.map(function (m) {
        return mktLabel(m.market) + ' ' + m.c + ' 个（均值 ' +
          (m.avg_change_pct == null ? '-' : (num(m.avg_change_pct) > 0 ? '+' : '') + fmt(m.avg_change_pct) + '%') + '）';
      }).join('；') : null],
      ['今日流水', p.ledger_day ? fmt(p.ledger_day.c, 0) + ' 笔 · ' + centsMoney(p.ledger_day, ['amount_cents'], []) : null],
      ['稳市机构', stab.institutions == null ? null : '启用 ' + fmt(stab.enabled, 0) + '/' + fmt(stab.institutions, 0) +
        ' 家 · 可用 ' + centsMoney(stab, ['balance_cents'], []) + ' · 持仓市值 ' + centsMoney(stab, ['holdings_value_cents'], [])],
      ['融券空单', credit.open_shorts == null ? null : fmt(credit.open_shorts, 0) + ' 笔 · ' +
        centsMoney(credit, ['short_notional_cents'], []) + ' · 信用账户 ' + fmt(credit.credit_accounts, 0) + ' 个'],
      ['行情增量流', stream.seq == null ? null : (stream.enabled === false ? '已关闭' : '运行中') +
        ' · 订阅 ' + fmt(stream.subscribers, 0) + ' · 队列 ' + fmt(stream.queue_depth, 0) +
        ' · 周期 ' + fmt(stream.interval_ms, 0) + 'ms · 上轮耗时 ' + fmt(stream.last_cycle_ms, 0) + 'ms' +
        ' · 累计 ' + fmt(stream.cycles, 0) + ' 轮 / 错误 ' + fmt(stream.errors, 0)],
      ['增量缓存', stream.cached == null ? null : '缓存标的 ' + fmt(stream.cached, 0) + ' · 环形缓冲 ' + fmt(stream.ring, 0) + ' · seq ' + fmt(stream.seq, 0)],
      ['最近流错误', stream.last_error || null],
      ['市场状态', p.halt_all ? '熔断中（halt_all）' : '正常', '氛围 mood ' + fmt(p.mood_bp, 0) + ' bp'],
      ['看板缓存', p.cache_age_ms == null ? null : (p.served_from_cache ? '命中预计算缓存' : '刚重算') +
        ' · 缓存年龄 ' + fmt(p.cache_age_ms, 0) + 'ms / TTL ' + fmt(p.cache_ttl_ms, 0) + 'ms · 累计计算 ' + fmt(p.computes, 0) + ' 次'],
      ['计算时间', p.computed_at ? fmtTime2(p.computed_at) : null]
    ]);
    [['今日涨幅前列', p.top_up], ['今日跌幅前列', p.top_down]].forEach(function (pair) {
      var list = Array.isArray(pair[1]) ? pair[1] : [];
      if (!list.length) return;
      html += '<h4 style="margin:16px 0 4px">' + esc(pair[0]) + '</h4>' + list.slice(0, 5).map(function (x) {
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(x.name || x.code) + '</b>' +
          '<div ' + SUB + '>' + esc(x.code) + ' · 现价 ' + fmt(x.price) + '</div></div>' +
          '<span>' + (x.change_pct == null ? '-' : (num(x.change_pct) > 0 ? '+' : '') + fmt(x.change_pct) + '%') + '</span></div>';
      }).join('');
    });
    html += '<div style="margin-top:14px"><button data-t118-perf-refresh="1">强制刷新性能看板</button></div>';
    host.innerHTML = html;
    var rf = host.querySelector('[data-t118-perf-refresh]');
    if (rf) rf.onclick = function () { loadPerf(true); };
  }

  /* ---------- 页面骨架与各操作面板 ---------- */
  function field(id, lbl, sub, inputHtml) {
    return '<div ' + ROW + '><div style="flex:1"><b>' + esc(lbl) + '</b>' +
      (sub ? '<div ' + SUB + '>' + esc(sub) + '</div>' : '') + '</div>' + inputHtml + '</div>';
  }
  function skeleton() {
    return '<h2 style="margin-bottom:6px;">模拟交易市场</h2>' +
      '<p style="color:var(--sub);font-size:13px;margin:0 0 8px">标的发行与改价、波动/杠杆/手续费、上下架与停牌、' +
      '事件插针、空投、熔断开关、IEO 项目、资金费率与集合竞价触发、用户资产，一页管完。所有操作走服务端并审计。</p>' +
      '<p style="color:#b7791f;font-size:12.5px;font-weight:600;margin:0 0 14px">' + DISCLAIMER + '</p>' +
      '<div style="margin-bottom:16px"><button id="t118Refresh">立即刷新</button></div>' +
      '<div id="t118Stats"><div class="card">加载中…</div></div>' +
      '<div class="chart-card" id="t118Config"><h3>全局开关（熔断等）</h3><div class="empty-tip">加载中…</div></div>' +

      '<div class="chart-card"><h3>稳市机构总览（模拟）</h3>' +
      '<p ' + SUB + '>稳市资金池、干预标的与风险等级；手动协同 / 注入资金 / 暂停恢复均走服务端并审计。' + DISCLAIMER + '</p>' +
      '<div id="t118Stab"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card"><h3>融券空单监控与监管（模拟）</h3>' +
      '<p ' + SUB + '>全市场空单规模、集中度与担保比例预警账户；监管开关苹果式、改完立即生效。' + DISCLAIMER + '</p>' +
      '<div id="t118CreditMon"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card"><h3>性能看板</h3>' +
      '<p ' + SUB + '>接口延迟、错误率、缓存命中与增量行情订阅连接；数据以后端实时统计为准，不造假。</p>' +
      '<div id="t118Perf"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card"><h3>标的列表</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
      '<select id="t118Market" aria-label="按市场筛选"><option value="">全部市场</option></select>' +
      '<input id="t118Q" type="search" placeholder="搜代码 / 名称" style="flex:1;min-width:160px" value="' + esc(state.q) + '">' +
      '<button class="primary" id="t118Search">搜索</button></div>' +
      '<div id="t118Inst"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card"><h3>新建 / 发行标的</h3>' +
      field('t118NewCode', '代码 code', '唯一，如 BTC、AAPL、XAU', '<input id="t118NewCode" style="width:160px" placeholder="BTC">') +
      field('t118NewName', '名称 name', '', '<input id="t118NewName" style="width:160px" placeholder="比特币">') +
      field('t118NewMarket', '市场 market', '可从已有市场选，也可填新市场', '<input id="t118NewMarket" list="t118MarketList" style="width:160px" placeholder="crypto"><datalist id="t118MarketList"></datalist>') +
      field('t118NewPrice', '初始价 price', '', '<input id="t118NewPrice" type="number" step="any" min="0" style="width:160px">') +
      field('t118NewSupply', '发行量 supply', '', '<input id="t118NewSupply" type="number" step="any" min="0" style="width:160px">') +
      field('t118NewVol', '波动 vol_bp', '基点，100bp = 1%', '<input id="t118NewVol" type="number" step="1" min="0" style="width:160px">') +
      field('t118NewLev', '杠杆上限 lev_max', '倍数，1 = 不许杠杆', '<input id="t118NewLev" type="number" step="1" min="1" style="width:160px">') +
      field('t118NewFee', '手续费 fee_bp', '基点，100bp = 1%', '<input id="t118NewFee" type="number" step="1" min="0" style="width:160px">') +
      '<div ' + ROW + '><div style="flex:1"><b>立即上架 enabled</b><div ' + SUB + '>关则先建好、暂不对外交易</div></div>' +
      sw('t118NewEnabled', true, '立即上架') + '</div>' +
      '<div style="margin-top:14px"><button class="primary" id="t118Create">发行标的</button></div></div>' +

      '<div class="chart-card"><h3>事件 / 插针</h3>' +
      '<p ' + SUB + '>利好/利空按 pct 推动价格；插针 pin_up/pin_down 瞬时拉/砸后回落；黑天鹅 black_swan 全面冲击。' +
      '作用范围二选一：单个标的 code，或整个市场 market。</p>' +
      field('t118EvScope', '作用范围', '', '<select id="t118EvScope" style="width:160px">' +
        '<option value="code">单个标的</option><option value="market">整个市场</option></select>') +
      field('t118EvCode', '标的 code', '', '<select id="t118EvCode" style="width:160px"></select>') +
      field('t118EvMarket', '市场 market', '范围选「整个市场」时生效', '<select id="t118EvMarket" style="width:160px"></select>') +
      field('t118EvKind', '事件类型 kind', '', '<select id="t118EvKind" style="width:160px">' +
        '<option value="good">利好 good</option><option value="bad">利空 bad</option>' +
        '<option value="pin_up">向上插针 pin_up</option><option value="pin_down">向下插针 pin_down</option>' +
        '<option value="black_swan">黑天鹅 black_swan</option></select>') +
      field('t118EvPct', '幅度 pct（%）', '如 5 表示 5%，方向由类型决定', '<input id="t118EvPct" type="number" step="any" min="0" style="width:160px">') +
      field('t118EvTitle', '事件标题 title', '展示给用户，如「重大利好：获批上市」', '<input id="t118EvTitle" style="width:220px">') +
      '<div style="margin-top:14px"><button class="primary" id="t118Event">发布事件</button></div></div>' +

      '<div class="chart-card"><h3>空投</h3>' +
      field('t118AirCode', '标的 code', '', '<select id="t118AirCode" style="width:160px"></select>') +
      field('t118AirQty', '每人数量 qty', '', '<input id="t118AirQty" type="number" step="any" min="0" style="width:160px">') +
      field('t118AirMode', '发放方式 mode', 'all 全体用户 / random 随机抽取 / holders 现有持有人',
        '<select id="t118AirMode" style="width:160px"><option value="all">全体 all</option>' +
        '<option value="random">随机 random</option><option value="holders">持有人 holders</option></select>') +
      '<div style="margin-top:14px"><button class="primary" id="t118Airdrop">发放空投</button></div></div>' +

      '<div class="chart-card"><h3>IEO 项目管理（模拟打新）</h3>' +
      '<p ' + SUB + '>新建发行项目、上线/暂停/结束申购、申购结束后触发配售分配结算。' + DISCLAIMER + '</p>' +
      '<div id="t118IeoList"><div class="empty-tip">加载中…</div></div>' +
      field('t118IeoCode', '项目代码 code', '与标的代码一致，如 NEWCOIN', '<input id="t118IeoCode" style="width:160px" placeholder="NEWCOIN">') +
      field('t118IeoName', '项目名称 name', '', '<input id="t118IeoName" style="width:160px" placeholder="新币发行">') +
      field('t118IeoPrice', '发行价 price', '', '<input id="t118IeoPrice" type="number" step="any" min="0" style="width:160px">') +
      field('t118IeoTotal', '发行总量 total_qty', '', '<input id="t118IeoTotal" type="number" step="any" min="0" style="width:160px">') +
      field('t118IeoStart', '申购开始 start_at', '留空为立即', '<input id="t118IeoStart" type="datetime-local" style="width:200px">') +
      field('t118IeoEnd', '申购结束 end_at', '', '<input id="t118IeoEnd" type="datetime-local" style="width:200px">') +
      field('t118IeoStatus', '初始状态 status', '', '<select id="t118IeoStatus" style="width:160px">' +
        '<option value="upcoming">即将开始 upcoming</option><option value="open">申购中 open</option>' +
        '<option value="paused">暂停 paused</option></select>') +
      '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="primary" id="t118IeoCreate">创建 IEO 项目</button>' +
      '<button id="t118IeoRefresh">刷新项目列表</button></div></div>' +

      '<div class="chart-card"><h3>资金费率 / 集合竞价触发</h3>' +
      '<p ' + SUB + '>手动触发永续合约资金费率结算（多空互付）与集合竞价预埋单统一撮合；' +
      '通常由服务端定时执行，这里用于运营干预与验收。' + DISCLAIMER + '</p>' +
      field('t118FundCode', '资金费率标的 code', '选「全部标的」则全市场结算', '<select id="t118FundCode" style="width:160px"><option value="">全部标的</option></select>') +
      field('t118FundRate', '费率 rate_bp（可选）', '基点，1bp = 0.01%；留空按系统计算费率结算，正数为多头付费', '<input id="t118FundRate" type="number" step="any" style="width:160px" placeholder="系统计算">') +
      '<div style="margin-top:12px"><button class="primary" id="t118FundSettle">立即结算资金费率</button></div>' +
      field('t118AuctionCode', '集合竞价标的 code', '选「全部标的」则全市场撮合', '<select id="t118AuctionCode" style="width:160px"><option value="">全部标的</option></select>') +
      field('t118AuctionSession', '竞价时段 session', '', '<select id="t118AuctionSession" style="width:160px">' +
        '<option value="open">开盘集合竞价 open</option><option value="close">收盘集合竞价 close</option></select>') +
      '<div style="margin-top:12px"><button class="primary" id="t118AuctionMatch">触发集合竞价撮合</button></div>' +
      '<div id="t118TriggerResult" ' + SUB + ' style="margin-top:12px"></div></div>' +

      '<div class="chart-card"><h3>用户资产</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
      '<input id="t118UserQ" type="search" placeholder="按昵称 / uid 筛选（本地）" style="flex:1;min-width:160px" value="' + esc(state.userQ) + '">' +
      '<button id="t118UserSearch">筛选</button></div>' +
      '<div id="t118Users"><div class="empty-tip">加载中…</div></div></div>';
  }

  function bindPanels() {
    var rf = $('t118Refresh'); if (rf) rf.onclick = function () { refresh(true); };
    var mk = $('t118Market');
    if (mk) mk.onchange = function () { state.market = mk.value; loadInstruments().catch(errToast); };
    var doSearch = function () {
      state.q = ($('t118Q') || {}).value || '';
      loadInstruments().catch(errToast);
    };
    var sb = $('t118Search'); if (sb) sb.onclick = doSearch;
    var qi = $('t118Q');
    if (qi) qi.onkeydown = function (e) { if (e.key === 'Enter') doSearch(); };

    var create = $('t118Create');
    if (create) create.onclick = async function () {
      var body = {
        code: (($('t118NewCode') || {}).value || '').trim(),
        name: (($('t118NewName') || {}).value || '').trim(),
        market: (($('t118NewMarket') || {}).value || '').trim(),
        price: num(($('t118NewPrice') || {}).value),
        supply: num(($('t118NewSupply') || {}).value),
        vol_bp: num(($('t118NewVol') || {}).value),
        lev_max: num(($('t118NewLev') || {}).value),
        fee_bp: num(($('t118NewFee') || {}).value),
        enabled: !!($('t118NewEnabled') && $('t118NewEnabled').checked)
      };
      if (!body.code || !body.name || !body.market) { toast2('代码、名称、市场必填'); return; }
      if (body.price == null || body.price <= 0) { toast2('初始价必须大于 0'); return; }
      Object.keys(body).forEach(function (k) { if (body[k] == null) delete body[k]; });
      create.disabled = true;
      try {
        await post('/instrument', body);
        toast2('标的 ' + body.code + ' 已发行');
        await refresh(false);
      } catch (e) { toast2((e && e.message) || '发行失败'); }
      create.disabled = false;
    };

    var ev = $('t118Event');
    if (ev) ev.onclick = async function () {
      var scope = ($('t118EvScope') || {}).value || 'code';
      var kind = ($('t118EvKind') || {}).value || 'good';
      var pct = num(($('t118EvPct') || {}).value);
      var title = (($('t118EvTitle') || {}).value || '').trim();
      var body = { kind: kind, pct: pct, title: title };
      if (scope === 'market') body.market = ($('t118EvMarket') || {}).value || '';
      else body.code = ($('t118EvCode') || {}).value || '';
      if (!(body.code || body.market)) { toast2('先选标的或市场'); return; }
      if (pct == null || pct <= 0) { toast2('幅度 pct 必须大于 0'); return; }
      var target = body.code || ('整个 ' + mktLabel(body.market) + ' 市场');
      var kindLbl = { good: '利好', bad: '利空', pin_up: '向上插针', pin_down: '向下插针', black_swan: '黑天鹅' }[kind];
      if (!await confirm2('对 ' + target + ' 发布「' + kindLbl + '」' + pct + '%？价格立即受影响，持仓盈亏随之变化。',
          { danger: kind === 'black_swan' || kind.indexOf('pin') === 0, okText: '发布' })) return;
      ev.disabled = true;
      try {
        await post('/event', body);
        toast2('事件已发布：' + target + ' ' + kindLbl + ' ' + pct + '%');
        await refresh(false);
      } catch (e) { toast2((e && e.message) || '发布失败'); }
      ev.disabled = false;
    };

    var air = $('t118Airdrop');
    if (air) air.onclick = async function () {
      var body = {
        code: ($('t118AirCode') || {}).value || '',
        qty: num(($('t118AirQty') || {}).value),
        mode: ($('t118AirMode') || {}).value || 'all'
      };
      if (!body.code) { toast2('先选标的'); return; }
      if (body.qty == null || body.qty <= 0) { toast2('每人数量必须大于 0'); return; }
      var modeLbl = { all: '全体用户', random: '随机抽取的用户', holders: '现有持有人' }[body.mode];
      if (!await confirm2('给' + modeLbl + '每人空投 ' + body.qty + ' 个 ' + body.code + '？发放后不可撤回。',
          { okText: '发放' })) return;
      air.disabled = true;
      try {
        var r = await post('/airdrop', body);
        var n = r && pick(r, ['recipients', 'count', 'users', 'sent']);
        toast2('空投已发放' + (n == null ? '' : '，共 ' + n + ' 人收到'));
        await refresh(false);
      } catch (e) { toast2((e && e.message) || '空投失败'); }
      air.disabled = false;
    };

    var ieoCreate = $('t118IeoCreate');
    if (ieoCreate) ieoCreate.onclick = async function () {
      var startVal = ($('t118IeoStart') || {}).value || '';
      var endVal = ($('t118IeoEnd') || {}).value || '';
      var body = {
        code: (($('t118IeoCode') || {}).value || '').trim(),
        name: (($('t118IeoName') || {}).value || '').trim(),
        price: num(($('t118IeoPrice') || {}).value),
        total_qty: num(($('t118IeoTotal') || {}).value),
        start_at: startVal ? new Date(startVal).getTime() : undefined,
        end_at: endVal ? new Date(endVal).getTime() : undefined,
        status: ($('t118IeoStatus') || {}).value || 'upcoming'
      };
      if (!body.code || !body.name) { toast2('IEO 项目代码、名称必填'); return; }
      if (body.price == null || body.price <= 0) { toast2('发行价必须大于 0'); return; }
      if (body.total_qty == null || body.total_qty <= 0) { toast2('发行总量必须大于 0'); return; }
      if (body.start_at && body.end_at && body.end_at <= body.start_at) { toast2('申购结束时间须晚于开始时间'); return; }
      ieoCreate.disabled = true;
      try {
        await post('/ieo', body);
        toast2('IEO 项目 ' + body.code + ' 已创建');
        await loadIeo();
      } catch (e) { toast2(friendly(e, 'IEO项目管理')); }
      ieoCreate.disabled = false;
    };
    var ieoRefresh = $('t118IeoRefresh');
    if (ieoRefresh) ieoRefresh.onclick = function () { loadIeo(); };

    var triggerResult = function (text) {
      var el = $('t118TriggerResult');
      if (el) el.textContent = text;
    };
    var fundBtn = $('t118FundSettle');
    if (fundBtn) fundBtn.onclick = async function () {
      var code = ($('t118FundCode') || {}).value || '';
      var rateBp = num(($('t118FundRate') || {}).value);
      var target = code || '全部标的';
      if (!await confirm2('立即对' + target + '结算资金费率？持仓多空将按' +
          (rateBp == null ? '系统计算费率' : rateBp + 'bp') + '互付模拟资金。', { okText: '结算' })) return;
      fundBtn.disabled = true;
      try {
        var body = {};
        if (code) body.code = code;
        if (rateBp != null) body.rate_bp = rateBp;
        var r = await postFallback(['/funding/settle', '/funding/trigger'], body);
        var n = r && pick(r, ['settled', 'positions', 'count', 'users']);
        var msg = target + ' 资金费率结算完成' + (n == null ? '' : '，涉及 ' + n + ' 个持仓/账户');
        toast2(msg); triggerResult(msg + '（' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '）');
      } catch (e) {
        var m = friendly(e, '资金费率结算');
        toast2(m); triggerResult(m);
      }
      fundBtn.disabled = false;
    };
    var auctionBtn = $('t118AuctionMatch');
    if (auctionBtn) auctionBtn.onclick = async function () {
      var code = ($('t118AuctionCode') || {}).value || '';
      var session = ($('t118AuctionSession') || {}).value || 'open';
      var target = code || '全部标的';
      var sessionLbl = session === 'close' ? '收盘集合竞价' : '开盘集合竞价';
      if (!await confirm2('立即对' + target + '触发' + sessionLbl + '撮合？预埋单将按竞价规则统一成交。',
          { okText: '撮合' })) return;
      auctionBtn.disabled = true;
      try {
        var body = { session: session };
        if (code) body.code = code;
        var r = await postFallback(['/auction/match', '/auction/trigger'], body);
        var n = r && pick(r, ['matched', 'filled', 'orders', 'count']);
        var msg = target + ' ' + sessionLbl + '撮合完成' + (n == null ? '' : '，成交 ' + n + ' 笔');
        toast2(msg); triggerResult(msg + '（' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '）');
      } catch (e) {
        var m = friendly(e, '集合竞价撮合');
        toast2(m); triggerResult(m);
      }
      auctionBtn.disabled = false;
    };

    var uq = $('t118UserQ');
    var doUserSearch = function () {
      state.userQ = (uq || {}).value || '';
      loadUsers().catch(errToast);
    };
    var ub = $('t118UserSearch'); if (ub) ub.onclick = doUserSearch;
    if (uq) uq.onkeydown = function (e) { if (e.key === 'Enter') doUserSearch(); };
  }

  function errToast(e) { toast2((e && e.message) || '加载失败'); }
  function loadOverview() {
    return afetch2(B + '/overview').then(renderOverview);
  }
  function refresh(announce) {
    return Promise.all([
      loadOverview(),
      loadInstruments(),
      loadUsers(),
      loadIeo(),
      loadStabilizerAdmin(),
      loadCreditMonitor(),
      loadPerf()
    ]).then(function () { if (announce) toast2('已刷新'); });
  }

  function openPage() {
    document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === TAB);
    });
    var crumb = $('crumb');
    if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>模拟交易市场</b>';
    try { curTab = TAB; } catch (e) { /* admin.js 未加载时忽略 */ }
    window.scrollTo(0, 0);
    var host = $('tabContent');
    if (!host) return Promise.resolve();
    host.innerHTML = skeleton();
    bindPanels();
    return refresh(false).catch(function (e) {
      host.innerHTML = '<h2 style="margin-bottom:12px">模拟交易市场</h2>' +
        '<div class="err-card"><div style="font-weight:600;font-size:14px;margin-bottom:6px">模拟交易市场加载失败</div>' +
        '<div style="color:var(--sub);font-size:13px;margin-bottom:14px">' + esc((e && e.message) || String(e)) +
        '（接口 /admin/api/trade118/overview 等）</div>' +
        '<button class="primary" id="t118Retry">重试</button></div>';
      var r = $('t118Retry'); if (r) r.onclick = function () { openPage(); };
    });
  }
  window.tabTrade118 = openPage;

  function injectNav() {
    var nav = document.querySelector('.side');
    if (!nav) return false;
    if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
      var b = document.createElement('button');
      b.dataset.tab = TAB;
      b.id = 'nav-' + TAB;
      b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v15.5H20"/><path d="M7 15l3.5-4.5L14 14l4-6"/><path d="M14.5 8H18v3.5"/></svg>模拟交易市场';
      b.onclick = function () { openPage(); };
      var anchor = nav.querySelector('button[data-tab="stockadm"]');
      if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
      else if (anchor) nav.appendChild(b);
      else {
        var who = nav.querySelector('.who');
        if (who) nav.insertBefore(b, who); else nav.appendChild(b);
      }
    }
    if (window.TAB_PERM) window.TAB_PERM[TAB] = 'stock';
    if (typeof window.applyPermVisibility === 'function') {
      try { window.applyPermVisibility(); } catch (e) {}
    }
    return true;
  }
  function wrapSwitchTab() {
    if (window.__xcTrade118Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__xcTrade118Wrapped = true;
    window.switchTab = function (tab) {
      if (tab === TAB) return openPage();
      return raw(tab);
    };
    return true;
  }
  var tries = 0;
  (function boot() {
    var navOk = injectNav();
    var wrapOk = wrapSwitchTab();
    if ((!navOk || !wrapOk) && tries++ < 40) setTimeout(boot, 250);
  })();
})();
