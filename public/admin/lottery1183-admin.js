/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.18.3 后台「彩票一体化」页（动态注入，仿 admin/trade118-admin.js：
   侧栏 .side 插按钮（彩票开奖之后）+ 包装 switchTab 分发 + 面包屑/激活态自理，
   不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
   接口契约（后端并行开发，前端按此对接，字段容错读取，未就绪友好提示、不造假）：
     GET  /admin/api/lottery1183/overview|orders|audit|report
     POST /admin/api/lottery1183/game /prize-config /config /draw/manual
          /draw/settle /draw/refund /order/force {order_id,tier} /user-limit
          /pool /scratch /instant /blessing /announce
   开关统一苹果式 input.sw；指定中奖 / 整期退款等破坏性操作先二次确认并审计（服务端）。 */
(function () {
  'use strict';
  if (window.__xcLottery1183Admin) return;
  window.__xcLottery1183Admin = true;
  var TAB = 'lottery1183';
  var B = '/admin/api/lottery1183';
  var DISCLAIMER = '【仅娱乐模拟 · 非官方彩票 · 奖金为站内虚拟金额】';
  var state = { ov: null, games: [], config: {}, orders: [], q: '', status: '', gameFilter: '' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function pick(o, keys) {
    if (!o || typeof o !== 'object') return null;
    for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null && o[keys[i]] !== '') return o[keys[i]];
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
  /* 金额容错：*_cents 按分，裸字段按元；返回分或 null */
  function centsOf(o, base) {
    if (!o || typeof o !== 'object') return null;
    if (o[base + '_cents'] != null) return num(o[base + '_cents']);
    if (o[base] != null) { var n = num(o[base]); return n == null ? null : Math.round(n * 100); }
    return null;
  }
  function moneyOf(o, bases) {
    for (var i = 0; i < bases.length; i++) { var c = centsOf(o, bases[i]); if (c != null) return c; }
    return null;
  }
  function money(cents) { return cents == null ? '暂无数据' : '¥' + fmt(cents / 100); }
  function yuanInput(id) {
    var v = num(($(id) || {}).value);
    return v == null ? null : Math.round(v * 100);
  }
  function fmtTime(t) {
    if (t == null || t === '') return '-';
    var n = Number(t);
    var d = isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(t);
    if (isNaN(d)) return String(t);
    var p = function (x) { return String(x).padStart(2, '0'); };
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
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
          var e = new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）'));
          e.status = r.status; throw e;
        }
        return (d && d.data !== undefined) ? d.data : d;
      });
    });
  }
  function post(path, body) { return afetch2(B + path, { method: 'POST', body: body }); }
  function friendly(e, what) {
    var msg = (e && e.message) || '';
    if ((e && (e.status === 404 || e.status === 405)) || /404|not found/i.test(msg)) {
      return what + '接口尚未就绪（/admin/api/lottery1183 新接口上线后自动可用），其余功能不受影响';
    }
    return msg || (what + '失败');
  }
  var TH = 'style="padding:6px;text-align:left;color:var(--sub);white-space:nowrap"';
  var TD = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);white-space:nowrap"';
  var TDR = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);text-align:right;white-space:nowrap"';
  var ROW = 'style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec);flex-wrap:wrap"';
  var SUB = 'style="color:var(--sub);font-size:12.5px;margin-top:2px;line-height:1.6"';
  var INP = 'style="width:130px"';
  function metric(lbl, val, sub) {
    return '<div class="metric"><div class="m-lbl"><span>' + esc(lbl) + '</span></div>' +
      '<div class="m-num">' + esc(val) + '</div><div class="m-sub">' + esc(sub || '') + '</div></div>';
  }
  function sw(id, on, label, dataAttrs) {
    return '<input type="checkbox" class="sw"' + (id ? ' id="' + id + '"' : '') + ' aria-label="' + esc(label) + '"' +
      (dataAttrs || '') + (on ? ' checked' : '') + '>';
  }
  function field(label, sub, control) {
    return '<div ' + ROW + '><div style="flex:1;min-width:180px"><b>' + esc(label) + '</b>' +
      (sub ? '<div ' + SUB + '>' + esc(sub) + '</div>' : '') + '</div>' + control + '</div>';
  }
  function tableWrap(head, rowsHtml) {
    return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">' +
      '<thead><tr>' + head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
  }
  function gameOptions(selId, includeAll) {
    var el = $(selId); if (!el) return;
    var cur = el.value;
    el.innerHTML = (includeAll ? '<option value="">全部彩种</option>' : '') +
      state.games.map(function (g) {
        var id = pick(g, ['id', 'game_id', 'code']);
        return '<option value="' + esc(id) + '"' + (String(id) === cur ? ' selected' : '') + '>' +
          esc(pick(g, ['name', 'title'], id)) + '</option>';
      }).join('') || '<option value="">（先加载彩种）</option>';
    if (cur) el.value = cur;
  }
  function refreshGameSelects() {
    ['l83aPrizeGame', 'l83aDrawGame', 'l83aPoolGame'].forEach(function (id) { gameOptions(id, false); });
    gameOptions('l83aOrderGame', true);
  }
  function gameById(id) {
    return state.games.filter(function (g) {
      return String(pick(g, ['id', 'game_id', 'code'])) === String(id);
    })[0] || null;
  }
  function numbersText(o) {
    if (!o || typeof o !== 'object') return '-';
    var n = (o.picks && typeof o.picks === 'object') ? o.picks
      : (o.numbers && typeof o.numbers === 'object') ? o.numbers : o;
    if (n.selections) return n.selections.map(function (x) {
      return x.home + 'vs' + x.away + ':' + x.pick;
    }).join('；');
    var toArr = function (v) {
      return Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[,\s|/]+/).filter(Boolean) : []);
    };
    var dan = toArr(pick(n, ['dan_reds', 'dan', 'bankers']));
    var tuo = toArr(pick(n, ['tuo_reds', 'tuo', 'drags']));
    var reds = tuo.length ? dan.concat(tuo) : toArr(pick(n, ['reds', 'red', 'front']));
    var blues = toArr(pick(n, ['blues', 'blue', 'back']));
    if (!reds.length && !blues.length) return '-';
    return (dan.length ? '胆' + dan.join(' ') + ' 拖' + tuo.join(' ') : reds.join(' ')) +
      (blues.length ? ' | ' + blues.join(' ') : '');
  }
  function parseNums(text) {
    return String(text || '').split(/[,\s|/，、]+/).map(Number).filter(function (x) { return x > 0; });
  }

  /* ---------- 总览 + 全局配置 ---------- */
  var CFG_LABEL = {
    enabled: ['彩票总开关', '关闭后用户端不可投注（1 开 / 0 关）'],
    tax_rate_bp: ['奖金税率（bp）', '2000 = 20%'],
    tax_threshold_cents: ['起税门槛（分）', '税前奖金达到该值才扣税'],
    small_tax_exempt: ['小奖免税', '1 开 / 0 关'],
    daily_limit_cents: ['单用户日限额（分）', '0 = 不限'],
    period_limit_cents: ['单用户单期限额（分）', '0 = 不限'],
    global_daily_limit_cents: ['全站日限额（分）', '0 = 不限'],
    rate_limit_ms: ['投注限流间隔（毫秒）', ''],
    max_notes: ['单票注数上限', ''],
    max_multiple: ['单票倍数上限', ''],
    user_big_cap_count: ['用户大奖频次上限', '周期内大奖次数，0 = 不限'],
    big_cap_days: ['大奖统计周期（天）', ''],
    big_level_max: ['大奖奖级门槛', '奖级 ≤ 该值计为大奖'],
    guess_return_bp: ['竞猜返奖率（bp）', ''],
    guess_max_odds: ['竞猜赔率上限', ''],
    pool_rate_bp: ['销售额注入奖池比例（bp）', '5000 = 50%'],
    auto_settle_regular: ['常规彩自动结算', '1 开 / 0 关'],
    settle_batch: ['结算批大小', ''],
    lottery_enabled: ['彩票总开关', '关闭后用户端不可投注'],
    buy_enabled: ['投注开关', '关闭后暂停售票'],
    scratch_enabled: ['刮刮乐开关', ''],
    instant_enabled: ['即开抽奖开关', ''],
    hebuy_enabled: ['合买开关', ''],
    guess_enabled: ['竞猜开关', ''],
    keep_enabled: ['守号开关', ''],
    tax_rate: ['奖金税率', '0–1 小数，如 0.2 = 20%'],
    tax_pct: ['奖金税率（%）', '如 20 = 20%'],
    daily_limit: ['单用户日投注上限（张）', '0 = 不限'],
    max_multiple: ['单票倍数上限', ''],
    draw_interval_sec: ['开奖间隔（秒）', ''],
    blessing_enabled: ['祝福语开关', '未中奖时展示祝福语']
  };
  function renderOverview(ov) {
    ov = ov || {};
    state.ov = ov;
    state.config = (ov.config && typeof ov.config === 'object') ? ov.config : {};
    var games = arr(ov, ['games', 'game_list']);
    if (games.length) state.games = games;
    var stats = $('l83aStats');
    if (stats) {
      var totals = ov.totals || {}, today = ov.today || {};
      var poolSum = state.games.reduce(function (sum, g) {
        var c = moneyOf(g, ['pool', 'prize_pool']); return sum + (c || 0);
      }, 0);
      stats.innerHTML = '<div class="metrics">' +
        metric('今日投注', fmt(pick(today, ['orders']) != null ? today.orders : pick(ov, ['orders_today', 'today_orders']), 0), '笔') +
        metric('今日投注额', money(moneyOf(today, ['sales']) != null ? moneyOf(today, ['sales']) : moneyOf(ov, ['sales_today', 'today_sales'])), '') +
        metric('累计派奖（税后）', money(moneyOf(totals, ['net']) != null ? moneyOf(totals, ['net']) : moneyOf(ov, ['payout'])), '') +
        metric('模拟奖池', money(state.games.length ? poolSum : moneyOf(ov, ['pool', 'prize_pool'])), '全部彩种合计') +
        '</div><div class="metrics">' +
        metric('待开奖订单', fmt(pick(ov, ['pending_orders', 'pending']), 0), '笔') +
        metric('中奖订单', fmt(pick(totals, ['won']) != null ? totals.won : pick(ov, ['won_orders', 'won']), 0), '累计') +
        metric('进行中合买', fmt(pick(ov, ['open_hebuy']), 0), '个') +
        metric('累计税额', money(moneyOf(totals, ['tax']) != null ? moneyOf(totals, ['tax']) : moneyOf(ov, ['tax_total'])), '奖金扣税合计') +
        '</div>';
    }
    renderConfig();
    renderGames();
    renderPrizeEditor();
    renderScratchInstantLists();
    renderUserLimits();
    refreshGameSelects();
  }
  function renderConfig() {
    var host = $('l83aConfig');
    if (!host) return;
    var cfg = state.config || {};
    var SWITCH_KEYS = ['enabled', 'lottery_enabled', 'small_tax_exempt', 'auto_settle_regular'];
    var keys = Object.keys(cfg).filter(function (k) {
      return num(cfg[k]) != null && ['virtual', 'notice'].indexOf(k) < 0;
    });
    var boolKeys = keys.filter(function (k) { return SWITCH_KEYS.indexOf(k) >= 0; });
    var numKeys = keys.filter(function (k) { return boolKeys.indexOf(k) < 0; });
    if (!boolKeys.some(function (k) { return k === 'enabled' || k === 'lottery_enabled'; })) boolKeys.unshift('enabled');
    var html = '<h3>全局开关与参数（改完立即生效）</h3>';
    html += boolKeys.map(function (k) {
      var meta = CFG_LABEL[k] || [k, ''];
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
        (meta[1] ? '<div ' + SUB + '>' + esc(meta[1]) + '</div>' : '') +
        '<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
        sw('', cfg[k] === true || cfg[k] === 1, meta[0], ' data-l83a-cfg="' + esc(k) + '"') + '</div>';
    }).join('');
    html += numKeys.map(function (k) {
      var meta = CFG_LABEL[k] || [k, ''];
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
        (meta[1] ? '<div ' + SUB + '>' + esc(meta[1]) + '</div>' : '') +
        '<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
        '<input type="number" step="any" ' + INP + ' id="l83aCfgNum_' + esc(k) + '" value="' + esc(cfg[k]) + '">' +
        '<button data-l83a-cfg-save="' + esc(k) + '">保存</button></div>';
    }).join('');
    if (!keys.length) html += '<p ' + SUB + '>overview 未返回 config，其余开关待后端下发后自动出现；总开关可直接操作。</p>';
    host.innerHTML = html;
    host.querySelectorAll('[data-l83a-cfg]').forEach(function (el) {
      el.onchange = async function () {
        var key = el.dataset.l83aCfg;
        el.disabled = true;
        try {
          var body = {}; body[key] = el.checked ? 1 : 0;
          await post('/config', body);
          state.config[key] = el.checked ? 1 : 0;
          toast2((CFG_LABEL[key] ? CFG_LABEL[key][0] : key) + '已' + (el.checked ? '开启' : '关闭'));
        } catch (e) { el.checked = !el.checked; toast2(friendly(e, '配置保存')); }
        el.disabled = false;
      };
    });
    host.querySelectorAll('[data-l83a-cfg-save]').forEach(function (b) {
      b.onclick = async function () {
        var key = b.dataset.l83aCfgSave;
        var v = num(($('l83aCfgNum_' + key) || {}).value);
        if (v == null) { toast2('请输入数字'); return; }
        b.disabled = true;
        try {
          var body = {}; body[key] = v;
          await post('/config', body);
          state.config[key] = v;
          toast2('已保存 ' + key + ' = ' + v);
        } catch (e) { toast2(friendly(e, '配置保存')); }
        b.disabled = false;
      };
    });
  }

  /* ---------- 彩种与奖级（概率权重） ---------- */
  function tiersOf(g) {
    var prizes = (g && g.prizes_cents) || (state.config && state.config.prizes_cents) || {};
    var weights = (state.ov && state.ov.weights) || {};
    return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (i) {
      return { tier: i, prize_cents: prizes[i], weight: weights[i],
        name: i === 0 ? '未中奖（权重）' : '第' + i + '等奖' };
    });
  }
  function renderGames() {
    var host = $('l83aGames');
    if (!host) return;
    if (!state.games.length) {
      host.innerHTML = '<div class="empty-tip">overview 未返回彩种列表，可在下方新建彩种。</div>';
      return;
    }
    host.innerHTML = tableWrap(['彩种', '规格', '票价', '奖池', '当前期', '下期开奖', '状态', '操作'],
      state.games.map(function (g, i) {
        var id = pick(g, ['id', 'game_id', 'code']);
        var on = pick(g, ['enabled', 'on'], true) !== false && pick(g, ['enabled', 'on'], true) !== 0;
        return '<tr><td ' + TD + '><b>' + esc(pick(g, ['name', 'title'], id)) + '</b><div ' + SUB + '>id：' + esc(id) + '</div></td>' +
          '<td ' + TD + '>红 ' + esc(pick(g, ['front_pool', 'red_max'], '-')) + '选' + esc(pick(g, ['front_pick', 'red_count'], '-')) +
          ' · 蓝 ' + esc(pick(g, ['back_pool', 'blue_max'], '-')) + '选' + esc(pick(g, ['back_pick', 'blue_count'], '-')) +
          '<div ' + SUB + '>code：' + esc(pick(g, ['code'], '-')) + ' · ' + esc(pick(g, ['kind'], '')) + '</div></td>' +
          '<td ' + TDR + '>' + money(moneyOf(g, ['price', 'ticket_price'])) + '</td>' +
          '<td ' + TDR + '>' + money(moneyOf(g, ['pool', 'prize_pool'])) + '</td>' +
          '<td ' + TD + '>' + esc((g.current_draw && g.current_draw.issue) || pick(g, ['period', 'issue'], '-')) + '</td>' +
          '<td ' + TD + '>' + esc(fmtTime(g.current_draw ? g.current_draw.close_at : pick(g, ['next_draw_at', 'draw_at'], ''))) + '</td>' +
          '<td ' + TD + '>' + sw('', on, '启用彩种', ' data-l83a-game-on="' + esc(pick(g, ['code'], id)) + '"') + '</td>' +
          '<td ' + TD + '><button data-l83a-edit-game="' + i + '">编辑奖级</button></td></tr>';
      }).join(''));
    host.querySelectorAll('[data-l83a-game-on]').forEach(function (el) {
      el.onchange = async function () {
        el.disabled = true;
        try {
          await post('/game', { code: el.dataset.l83aGameOn, enabled: el.checked });
          toast2('彩种已' + (el.checked ? '启用' : '停售'));
        } catch (e) { el.checked = !el.checked; toast2(friendly(e, '彩种保存')); }
        el.disabled = false;
      };
    });
    host.querySelectorAll('[data-l83a-edit-game]').forEach(function (b) {
      b.onclick = function () {
        var g = state.games[Number(b.dataset.l83aEditGame)];
        var sel = $('l83aPrizeGame');
        if (sel && g) { sel.value = String(pick(g, ['id', 'game_id', 'code'])); renderPrizeEditor(); }
        var card = $('l83aPrizeCard');
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });
  }
  function renderPrizeEditor() {
    var host = $('l83aPrizeTiers');
    if (!host) return;
    var sel = $('l83aPrizeGame');
    var g = gameById(sel ? sel.value : '') || state.games[0] || {};
    var tiers = tiersOf(g);
    host.innerHTML = tableWrap(['奖级 tier', '奖金（元，税前）', '概率权重 weight', '中奖概率 probability'],
      tiers.map(function (t, i) {
        var tier = pick(t, ['tier', 'level', 'rank'], i + 1);
        var prize = moneyOf(t, ['prize', 'amount', 'bonus']);
        var weight = pick(t, ['weight', 'prob_weight', 'odds_weight'], '');
        var prob = pick(t, ['probability', 'prob', 'rate', 'pct'], '');
        return '<tr><td ' + TD + '><b>' + esc(pick(t, ['name', 'tier_name'], '第' + tier + '等奖')) + '</b>' +
          '<div ' + SUB + '>tier：' + esc(tier) + '</div></td>' +
          '<td ' + TD + '><input type="number" step="any" min="0" ' + INP + ' data-l83a-tier-prize="' + esc(tier) +
          '" value="' + (prize == null ? '' : prize / 100) + '"></td>' +
          '<td ' + TD + '><input type="number" step="any" min="0" ' + INP + ' data-l83a-tier-weight="' + esc(tier) +
          '" value="' + esc(weight) + '" placeholder="权重"></td>' +
          '<td ' + TD + '><input type="number" step="any" min="0" ' + INP + ' data-l83a-tier-prob="' + esc(tier) +
          '" value="' + esc(prob) + '" placeholder="0–1 或 %"></td></tr>';
      }).join('')) +
      '<p ' + SUB + '>奖级表按彩种保存（保存走 /prize-config {game_code, prizes_cents}，返奖率护栏 30%–85%，保存时服务端回算、超界拒绝保存）；权重为真实组合概率公示，结算按全期统一开奖号、不再按权重逐单抽奖级。奖金为税前，派奖时按税率扣税。</p>';
  }

  /* ---------- 订单查询 + 指定中奖 ---------- */
  function renderOrders() {
    var host = $('l83aOrders');
    if (!host) return;
    if (!state.orders.length) {
      host.innerHTML = '<div class="empty-tip">暂无订单（或筛选无结果）。</div>';
      return;
    }
    host.innerHTML = tableWrap(['单号 / 用户', '彩种 / 期号', '号码', '注数×倍数', '投注额', '状态', '奖金（税前/税/税后）', '指定中奖'],
      state.orders.map(function (o) {
        var oid = pick(o, ['id', 'order_id']); var ono = pick(o, ['order_no'], oid);
        var gross = moneyOf(o, ['prize_gross', 'gross', 'prize', 'win_amount']);
        var tax = moneyOf(o, ['tax', 'tax_amount']);
        var net = moneyOf(o, ['prize_net', 'net', 'net_amount']);
        var tier = pick(o, ['prize_level', 'tier', 'tier_name'], '');
        return '<tr><td ' + TD + '><b>' + esc(ono) + '</b><div ' + SUB + '>内部ID ' + esc(oid) + ' · ' + esc(pick(o,['pay_source'],'wallet')==='lot_account'?'彩票账户秒扣':'钱包支付') + '<br>' +
          esc(pick(o, ['nickname', 'user_name', 'username'], '')) + ' uid ' + esc(pick(o, ['uid', 'user_id'], '-')) +
          ' · ' + esc(fmtTime(pick(o, ['created_at'], ''))) + '</div></td>' +
          '<td ' + TD + '>' + esc(pick(o, ['game_name', 'name'], pick(o, ['game_id'], '-'))) +
          '<div ' + SUB + '>第 ' + esc(pick(o, ['period', 'issue'], '-')) + ' 期 · ' + esc(pick(o, ['play_type'], '')) + '</div></td>' +
          '<td ' + TD + '>' + esc(numbersText(o)) + '</td>' +
          '<td ' + TD + '>' + esc(pick(o, ['notes', 'bets', 'bet_count'], 1)) + '×' + esc(pick(o, ['multiple'], 1)) +
          (pick(o, ['append'], false) ? ' 追加' : '') + '</td>' +
          '<td ' + TDR + '>' + money(moneyOf(o, ['cost', 'amount', 'total'])) + '</td>' +
          '<td ' + TD + '>' + esc(pick(o, ['status'], '-')) + (tier !== '' ? '<div ' + SUB + '>tier ' + esc(tier) + '</div>' : '') + '</td>' +
          '<td ' + TDR + '>' + (gross == null ? '-' :
            money(gross) + ' / ' + money(tax || 0) + ' / <b>' + money(net != null ? net : gross - (tax || 0)) + '</b>') + '</td>' +
          '<td ' + TD + '><select data-l83a-force-tier="' + esc(oid) + '" aria-label="指定奖级">' +
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (i) {
              return '<option value="' + i + '">' + (i === 0 ? '不中奖' : i + '等奖') + '</option>';
            }).join('') +
            '</select> <button data-l83a-force="' + esc(oid) + '">指定中奖</button></td></tr>';
      }).join(''));
    host.querySelectorAll('[data-l83a-force]').forEach(function (b) {
      b.onclick = async function () {
        var oid = b.dataset.l83aForce;
        var sel = host.querySelector('[data-l83a-force-tier="' + oid + '"]');
        var tier = num(sel ? sel.value : 1);
        if (!await confirm2('将待开奖订单 ' + oid + ' 指定为 ' + (tier === 0 ? '不中奖' : tier + ' 等奖') +
            '？开奖结算时按指定奖级派奖扣税并审计（已结算订单不可指定）。',
            { okText: '指定中奖' })) return;
        b.disabled = true;
        try {
          await post('/order/force', { order_id: isNaN(+oid) ? oid : +oid, tier: tier, level: tier });
          toast2('订单 ' + oid + ' 已指定 ' + tier + ' 等奖');
          loadOrders();
        } catch (e) { toast2(friendly(e, '指定中奖')); }
        b.disabled = false;
      };
    });
  }
  function loadOrders() {
    var qs = [];
    if (state.q) {
      qs.push('q=' + encodeURIComponent(state.q));
      if (/^\d+$/.test(state.q.trim())) qs.push('user_id=' + encodeURIComponent(state.q.trim()));
    }
    if (state.status) qs.push('status=' + encodeURIComponent(state.status));
    if (state.gameFilter) {
      qs.push('game_id=' + encodeURIComponent(state.gameFilter));
      var g = gameById(state.gameFilter);
      if (g && g.code) qs.push('game_code=' + encodeURIComponent(g.code));
    }
    return afetch2(B + '/orders' + (qs.length ? '?' + qs.join('&') : '')).then(function (d) {
      state.orders = arr(d, ['orders', 'items', 'list', 'rows']);
      renderOrders();
    }).catch(function (e) {
      var host = $('l83aOrders');
      if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '订单查询')) + '</div>';
    });
  }

  /* ---------- 用户大奖频次 / 刮刮乐与即开配置列表 ---------- */
  function renderUserLimits() {
    var host = $('l83aUserLimitList');
    if (!host) return;
    var list = arr(state.ov || {}, ['user_limits', 'limits', 'bigwin_users']);
    if (!list.length) {
      host.innerHTML = '<p ' + SUB + '>overview 未返回已设限用户；在下方按 uid 设置大奖频次上限。</p>';
      return;
    }
    host.innerHTML = tableWrap(['用户', '大奖次数上限', '统计周期', '已中大奖', '备注'],
      list.map(function (u) {
        return '<tr><td ' + TD + '><b>' + esc(pick(u, ['nickname', 'user_name'], '')) + '</b> uid ' +
          esc(pick(u, ['uid', 'user_id'], '-')) + '</td>' +
          '<td ' + TD + '>' + esc(pick(u, ['max_bigwin', 'limit', 'max_count'], '-')) + '</td>' +
          '<td ' + TD + '>' + esc(pick(u, ['period_days', 'days'], '-')) + ' 天</td>' +
          '<td ' + TD + '>' + esc(pick(u, ['bigwin_count', 'count'], '-')) + '</td>' +
          '<td ' + TD + '>' + esc(pick(u, ['note', 'remark'], '')) + '</td></tr>';
      }).join(''));
  }
  function renderScratchInstantLists() {
    var ov = state.ov || {};
    var sHost = $('l83aScratchList');
    if (sHost) {
      var scratch = arr(ov, ['scratch', 'scratch_types', 'scratch_list']);
      sHost.innerHTML = scratch.length ? tableWrap(['刮刮乐', '票价', '最高奖（税前）', '状态'],
        scratch.map(function (t) {
          return '<tr><td ' + TD + '><b>' + esc(pick(t, ['name', 'title'], '-')) + '</b><div ' + SUB + '>id：' +
            esc(pick(t, ['id', 'scratch_id'], '-')) + '</div></td>' +
            '<td ' + TDR + '>' + money(moneyOf(t, ['price', 'ticket_price'])) + '</td>' +
            '<td ' + TDR + '>' + money(moneyOf(t, ['top_prize', 'max_prize']) != null
              ? moneyOf(t, ['top_prize', 'max_prize'])
              : (Array.isArray(t.prize_tiers) && t.prize_tiers.length
                ? Math.max.apply(null, t.prize_tiers.map(function (x) { return num(x.prize_cents) || 0; })) : null)) + '</td>' +
            '<td ' + TD + '>' + (pick(t, ['enabled', 'on'], true) === false ? '停售' : '在售') +
            (t.stock != null ? '<div ' + SUB + '>库存 ' + esc(t.stock) + '</div>' : '') + '</td></tr>';
        }).join('')) : '<p ' + SUB + '>overview 未返回刮刮乐列表，可在下方新建。</p>';
    }
    var iHost = $('l83aInstantList');
    if (iHost) {
      var instant = arr(ov, ['instant', 'instant_types', 'instant_list']);
      iHost.innerHTML = instant.length ? tableWrap(['即开抽奖', '抽奖金额', '最高奖（税前）', '状态'],
        instant.map(function (t) {
          return '<tr><td ' + TD + '><b>' + esc(pick(t, ['name', 'title'], '-')) + '</b><div ' + SUB + '>id：' +
            esc(pick(t, ['id', 'instant_id'], '-')) + '</div></td>' +
            '<td ' + TDR + '>' + money(moneyOf(t, ['price', 'ticket_price', 'cost'])) + '</td>' +
            '<td ' + TDR + '>' + money(moneyOf(t, ['top_prize', 'max_prize']) != null
              ? moneyOf(t, ['top_prize', 'max_prize'])
              : (Array.isArray(t.prize_tiers) && t.prize_tiers.length
                ? Math.max.apply(null, t.prize_tiers.map(function (x) { return num(x.prize_cents) || 0; })) : null)) + '</td>' +
            '<td ' + TD + '>' + (pick(t, ['enabled', 'on'], true) === false ? '停用' : '启用') + '</td></tr>';
        }).join('')) : '<p ' + SUB + '>overview 未返回即开抽奖列表，可在下方新建。</p>';
    }
  }

  /* ---------- 报表与审计（容错通用渲染） ---------- */
  function kvHtml(obj) {
    if (!obj || typeof obj !== 'object') return '<div class="empty-tip">暂无数据</div>';
    var rows = Object.keys(obj).filter(function (k) {
      return obj[k] == null || typeof obj[k] !== 'object';
    }).map(function (k) {
      var v = obj[k];
      var shown = /cents$/.test(k) && num(v) != null ? money(num(v)) : String(v == null ? '-' : v);
      return '<tr><td ' + TD + '>' + esc(k) + '</td><td ' + TDR + '>' + esc(shown) + '</td></tr>';
    }).join('');
    var nested = Object.keys(obj).filter(function (k) { return Array.isArray(obj[k]) && obj[k].length; })
      .map(function (k) {
        var list = obj[k];
        var cols = [];
        list.slice(0, 20).forEach(function (row) {
          if (row && typeof row === 'object') Object.keys(row).forEach(function (c) {
            if (cols.indexOf(c) < 0 && cols.length < 8) cols.push(c);
          });
        });
        if (!cols.length) return '';
        return '<h4 style="margin:14px 0 6px">' + esc(k) + '</h4>' + tableWrap(cols,
          list.slice(0, 50).map(function (row) {
            return '<tr>' + cols.map(function (c) {
              var v = row ? row[c] : null;
              var shown = /cents$/.test(c) && num(v) != null ? money(num(v))
                : (v != null && typeof v === 'object' ? JSON.stringify(v) : String(v == null ? '-' : v));
              return '<td ' + TD + '>' + esc(shown) + '</td>';
            }).join('') + '</tr>';
          }).join(''));
      }).join('');
    return (rows ? tableWrap(['指标', '值'], rows) : '') + nested ||
      '<div class="empty-tip">暂无数据</div>';
  }
  function loadReport() {
    return afetch2(B + '/report').then(function (d) {
      var host = $('l83aReport');
      if (host) host.innerHTML = kvHtml(d);
    }).catch(function (e) {
      var host = $('l83aReport');
      if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '报表')) + '</div>';
    });
  }
  function loadAudit() {
    return afetch2(B + '/audit').then(function (d) {
      var host = $('l83aAudit');
      if (!host) return;
      var list = arr(d, ['audit', 'logs', 'items', 'list', 'rows']);
      host.innerHTML = list.length ? tableWrap(['时间', '操作人', '动作', '详情'],
        list.slice(0, 100).map(function (r) {
          return '<tr><td ' + TD + '>' + esc(fmtTime(pick(r, ['created_at', 'time', 'at'], ''))) + '</td>' +
            '<td ' + TD + '>' + esc(pick(r, ['actor', 'admin', 'operator', 'nickname'], '-')) + '</td>' +
            '<td ' + TD + '><b>' + esc(pick(r, ['action', 'type', 'event'], '-')) + '</b></td>' +
            '<td ' + TD + ' style="white-space:normal;word-break:break-all">' +
            esc(typeof r.detail === 'object' && r.detail !== null ? JSON.stringify(r.detail)
              : (pick(r, ['detail', 'desc', 'remark', 'message'], '') ||
              (r.payload ? JSON.stringify(r.payload) : ''))) + '</td></tr>';
        }).join('')) : '<div class="empty-tip">暂无审计记录</div>';
    }).catch(function (e) {
      var host = $('l83aAudit');
      if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '审计日志')) + '</div>';
    });
  }

  /* ---------- 页面骨架 ---------- */
  function skeleton() {
    return '<h2 style="margin-bottom:6px;">彩票一体化</h2>' +
      '<p style="color:var(--sub);font-size:13px;margin:0 0 8px">彩种与奖级概率权重、开奖录入与结算、整期退款、订单查询（订单号/用户）与指定中奖 · 刮刮乐票号防伪可查、' +
      '用户大奖频次、奖池、刮刮乐与即开抽奖配置、公告与祝福语、报表与审计，一页管完。所有操作走服务端并审计。</p>' +
      '<p style="color:#5546b8;font-size:12.5px;font-weight:600;margin:0 0 14px">' + DISCLAIMER + '</p>' +
      '<div style="margin-bottom:16px"><button id="l83aRefresh">立即刷新</button></div>' +
      '<div id="l83aStats"><div class="card">加载中…</div></div>' +
      '<div class="chart-card" id="l83aConfig"><h3>全局开关与参数</h3><div class="empty-tip">加载中…</div></div>' +

      '<div class="chart-card"><h3>彩种列表</h3><div id="l83aGames"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card" id="l83aPrizeCard"><h3>奖级与概率权重</h3>' +
      field('选择彩种', '', '<select id="l83aPrizeGame" style="width:200px" aria-label="选择彩种"></select>') +
      '<div id="l83aPrizeTiers" style="margin-top:10px"><div class="empty-tip">加载中…</div></div>' +
      '<div style="margin-top:14px"><button class="primary" id="l83aSavePrize">保存奖级配置</button></div></div>' +

      '<div class="chart-card"><h3>新建 / 编辑彩种</h3>' +
      field('彩种 code', '必填，如 ssq / dlt；填已有 code 为编辑', '<input id="l83aGameId" ' + INP + ' placeholder="如 ssq">') +
      field('名称 name', '', '<input id="l83aGameName" style="width:200px" placeholder="如 双色球式">') +
      field('红球规格', 'red_max / red_count', '<span><input id="l83aRedMax" type="number" min="1" style="width:76px" placeholder="33"> 选 ' +
        '<input id="l83aRedCount" type="number" min="1" style="width:66px" placeholder="6"></span>') +
      field('蓝球规格', 'blue_max / blue_count', '<span><input id="l83aBlueMax" type="number" min="1" style="width:76px" placeholder="16"> 选 ' +
        '<input id="l83aBlueCount" type="number" min="1" style="width:66px" placeholder="1"></span>') +
      field('票价（元/注）', '', '<input id="l83aGamePrice" type="number" step="any" min="0" ' + INP + ' placeholder="2">') +
      field('可追加投注', '大乐透式追加', sw('l83aGameAppend', false, '可追加投注')) +
      field('立即启用', '', sw('l83aGameEnabled', true, '立即启用')) +
      '<div style="margin-top:14px"><button class="primary" id="l83aSaveGame">保存彩种</button></div></div>' +

      '<div class="chart-card"><h3>开奖录入 / 结算 / 整期退款</h3>' +
      '<p ' + SUB + '>手动录入开奖号码后点「结算本期」派奖扣税；整期退款将退还本期全部投注并作废订单，不可恢复。</p>' +
      field('彩种', '', '<select id="l83aDrawGame" style="width:200px" aria-label="开奖彩种"></select>') +
      field('期号 period', '留空为当前期', '<input id="l83aDrawPeriod" ' + INP + ' placeholder="如 20261216001">') +
      field('红球号码', '空格或逗号分隔，如 3 7 12 18 25 31', '<input id="l83aDrawReds" style="width:260px" placeholder="红球号码">') +
      field('蓝球号码', '空格或逗号分隔', '<input id="l83aDrawBlues" style="width:260px" placeholder="蓝球号码">') +
      '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="primary" id="l83aDrawManual">录入开奖号码</button>' +
      '<button id="l83aDrawSettle">结算本期</button>' +
      '<button id="l83aDrawRefund" style="color:var(--red,#d94848)">整期退款</button></div></div>' +

      '<div class="chart-card"><h3>订单查询（订单号/用户）与指定中奖 · 刮刮乐票号防伪可查</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
      '<input id="l83aOrderQ" type="search" placeholder="搜单号 / uid / 昵称" style="flex:1;min-width:160px">' +
      '<select id="l83aOrderGame" aria-label="按彩种筛选"><option value="">全部彩种</option></select>' +
      '<select id="l83aOrderStatus" aria-label="按状态筛选"><option value="">全部状态</option>' +
      '<option value="pending">待开奖</option><option value="drawn">已开奖</option>' +
      '<option value="won">中奖</option><option value="refunded">已退款</option></select>' +
      '<button class="primary" id="l83aOrderSearch">查询</button></div>' +
      '<div id="l83aOrders"><div class="empty-tip">加载中…</div></div></div>' +

      '<div class="chart-card"><h3>用户大奖频次限制</h3>' +
      '<div id="l83aUserLimitList"></div>' +
      field('用户 uid', '', '<input id="l83aLimitUid" type="number" min="1" ' + INP + ' placeholder="uid">') +
      field('大奖次数上限', '周期内最多中大奖次数，0 = 不限', '<input id="l83aLimitMax" type="number" min="0" ' + INP + ' placeholder="如 3">') +
      field('统计周期（天）', '', '<input id="l83aLimitDays" type="number" min="1" ' + INP + ' placeholder="如 30">') +
      field('单日投注限额（元）', '该用户每日购彩上限，留空不改', '<input id="l83aLimitThreshold" type="number" step="any" min="0" ' + INP + '>') +
      '<div style="margin-top:14px"><button class="primary" id="l83aSaveLimit">保存频次限制</button></div></div>' +

      '<div class="chart-card"><h3>奖池管理</h3>' +
      field('彩种', '', '<select id="l83aPoolGame" style="width:200px" aria-label="奖池彩种"></select>') +
      field('金额（元）', '', '<input id="l83aPoolAmount" type="number" step="any" ' + INP + ' placeholder="如 10000">') +
      field('方式', '注入增加 / 设为指定值', '<select id="l83aPoolMode" style="width:160px">' +
        '<option value="add">注入奖池 add</option><option value="set">设为指定值 set</option></select>') +
      '<div style="margin-top:14px"><button class="primary" id="l83aSavePool">提交奖池调整</button></div></div>' +

      '<div class="chart-card"><h3>刮刮乐配置</h3><div id="l83aScratchList"></div>' +
      field('code', '必填，如 scratch10；填已有 code 编辑', '<input id="l83aScratchId" ' + INP + ' placeholder="scratch10">') +
      field('名称 name', '', '<input id="l83aScratchName" style="width:200px" placeholder="如 好运刮刮乐">') +
      field('票价（元/张）', '', '<input id="l83aScratchPrice" type="number" step="any" min="0" ' + INP + ' placeholder="5">') +
      field('最高奖（元，税前）', '', '<input id="l83aScratchTop" type="number" step="any" min="0" ' + INP + '>') +
      field('奖级权重', 'JSON 数组，如 [{"tier":1,"prize_cents":100000,"weight":1}]，留空不改',
        '<input id="l83aScratchPrizes" style="width:300px" placeholder="奖级 JSON（可选）">') +
      field('在售', '', sw('l83aScratchEnabled', true, '刮刮乐在售')) +
      '<div style="margin-top:14px"><button class="primary" id="l83aSaveScratch">保存刮刮乐</button></div></div>' +

      '<div class="chart-card"><h3>即开抽奖配置</h3><div id="l83aInstantList"></div>' +
      field('code', '必填，如 instant1；填已有 code 编辑', '<input id="l83aInstantId" ' + INP + ' placeholder="instant1">') +
      field('名称 name', '', '<input id="l83aInstantName" style="width:200px" placeholder="如 幸运即开">') +
      field('抽奖金额（元/次）', '', '<input id="l83aInstantPrice" type="number" step="any" min="0" ' + INP + ' placeholder="5">') +
      field('最高奖（元，税前）', '', '<input id="l83aInstantTop" type="number" step="any" min="0" ' + INP + '>') +
      field('奖级权重', 'JSON 数组，如 [{"tier":1,"prize_cents":50000,"weight":1}]，留空不改',
        '<input id="l83aInstantPrizes" style="width:300px" placeholder="奖级 JSON（可选）">') +
      field('启用', '', sw('l83aInstantEnabled', true, '即开抽奖启用')) +
      '<div style="margin-top:14px"><button class="primary" id="l83aSaveInstant">保存即开抽奖</button></div></div>' +

      '<div class="chart-card"><h3>公告与祝福语</h3>' +
      field('公告标题', '', '<input id="l83aAnnTitle" style="width:260px" placeholder="公告标题">') +
      field('公告内容', '展示在用户端彩票首页', '<input id="l83aAnnContent" style="width:340px" placeholder="公告内容">') +
      '<div style="margin:10px 0 4px"><button class="primary" id="l83aSaveAnnounce">发布公告</button></div>' +
      field('祝福语', '未中奖 / 首页展示，一行一条可多条轮换', '<input id="l83aBlessing" style="width:340px" placeholder="如：好运常伴，下期再接再厉">') +
      '<div style="margin-top:10px"><button class="primary" id="l83aSaveBlessing">保存祝福语</button></div></div>' +

      '<div class="chart-card"><h3>报表</h3><div id="l83aReport"><div class="empty-tip">加载中…</div></div>' +
      '<div style="margin-top:12px"><button id="l83aReportRefresh">刷新报表</button></div></div>' +
      '<div class="chart-card"><h3>审计日志</h3><div id="l83aAudit"><div class="empty-tip">加载中…</div></div>' +
      '<div style="margin-top:12px"><button id="l83aAuditRefresh">刷新审计</button></div></div>';
  }

  /* ---------- 绑定与加载 ---------- */
  function parsePrizesJson(id) {
    var text = (($(id) || {}).value || '').trim();
    if (!text) return undefined;
    try {
      var v = JSON.parse(text);
      if (!Array.isArray(v)) throw new Error('须为 JSON 数组');
      return v;
    } catch (e) {
      toast2('奖级权重 JSON 格式不正确：' + e.message);
      return null;
    }
  }
  function bindPanels() {
    var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    on('l83aRefresh', function () { refresh(true); });
    var prizeSel = $('l83aPrizeGame');
    if (prizeSel) prizeSel.onchange = renderPrizeEditor;

    on('l83aSavePrize', async function () {
      var gid = ($('l83aPrizeGame') || {}).value;
      if (!gid) { toast2('先选择彩种'); return; }
      var prizes = {}, weights = {}, tiers = [];
      document.querySelectorAll('[data-l83a-tier-prize]').forEach(function (el) {
        var tier = el.dataset.l83aTierPrize;
        var wEl = document.querySelector('[data-l83a-tier-weight="' + tier + '"]');
        var prizeYuan = num(el.value);
        if (Number(tier) >= 1 && prizeYuan != null) prizes[tier] = Math.round(prizeYuan * 100);
        if (wEl && num(wEl.value) != null) weights[tier] = num(wEl.value);
        tiers.push({ tier: Number(tier), prize_cents: prizes[tier], weight: weights[tier] });
      });
      this.disabled = true;
      try {
        await post('/prize-config', {
          game_id: isNaN(+gid) ? gid : +gid, tiers: tiers,
          prizes_cents: prizes, weights: weights
        });
        toast2('奖级与概率权重已保存');
        loadOverview();
      } catch (e) { toast2(friendly(e, '奖级配置')); }
      this.disabled = false;
    });

    on('l83aSaveGame', async function () {
      var name = (($('l83aGameName') || {}).value || '').trim();
      var id = (($('l83aGameId') || {}).value || '').trim();
      if (!name && !id) { toast2('名称必填（编辑时填 id）'); return; }
      if (!id) { toast2('彩种 code 必填（如 ssq / dlt，字母数字下划线）'); return; }
      var body = {
        id: id, code: id, name: name || undefined,
        front_pool: num(($('l83aRedMax') || {}).value) || undefined,
        front_pick: num(($('l83aRedCount') || {}).value) || undefined,
        back_pool: num(($('l83aBlueMax') || {}).value),
        back_pick: num(($('l83aBlueCount') || {}).value),
        red_max: num(($('l83aRedMax') || {}).value) || undefined,
        price_cents: yuanInput('l83aGamePrice') == null ? undefined : yuanInput('l83aGamePrice'),
        config: { allow_append: !!($('l83aGameAppend') || {}).checked },
        enabled: !!($('l83aGameEnabled') || {}).checked
      };
      if (body.back_pool == null) delete body.back_pool;
      if (body.back_pick == null) delete body.back_pick;
      this.disabled = true;
      try {
        await post('/game', body);
        toast2('彩种已保存');
        loadOverview();
      } catch (e) { toast2(friendly(e, '彩种保存')); }
      this.disabled = false;
    });

    var drawBody = function () {
      var gid = ($('l83aDrawGame') || {}).value;
      var period = (($('l83aDrawPeriod') || {}).value || '').trim();
      var g = gameById(gid);
      return {
        game_id: isNaN(+gid) ? gid : +gid,
        game_code: g ? g.code : undefined,
        period: period || undefined, issue: period || undefined,
        draw_id: g && g.current_draw ? g.current_draw.id : undefined
      };
    };
    on('l83aDrawManual', async function () {
      var body = drawBody();
      body.reds = parseNums(($('l83aDrawReds') || {}).value);
      body.blues = parseNums(($('l83aDrawBlues') || {}).value);
      body.winning_front = body.reds; body.front = body.reds;
      body.winning_back = body.blues; body.back = body.blues;
      if (!body.game_id) { toast2('先选择彩种'); return; }
      if (!body.reds.length) { toast2('请输入红球号码'); return; }
      if (!await confirm2('录入开奖号码 红 ' + body.reds.join(' ') + ' | 蓝 ' + body.blues.join(' ') +
          (body.period ? '（第 ' + body.period + ' 期）' : '（当前期）') + '？录入后请结算本期。',
          { okText: '录入' })) return;
      this.disabled = true;
      try {
        await post('/draw/manual', body);
        toast2('开奖号码已录入，可结算本期');
        loadOverview();
      } catch (e) { toast2(friendly(e, '开奖录入')); }
      this.disabled = false;
    });
    on('l83aDrawSettle', async function () {
      var body = drawBody();
      if (!body.game_id) { toast2('先选择彩种'); return; }
      if (!await confirm2('结算' + (body.period ? '第 ' + body.period + ' 期' : '当前期') +
          '？将按开奖号码派奖并扣税，不可重复结算。', { okText: '结算' })) return;
      this.disabled = true;
      try {
        var r = await post('/draw/settle', body);
        var n = r && pick(r, ['settled', 'orders', 'count', 'winners']);
        toast2('结算完成' + (n == null ? '' : '，处理 ' + n + ' 笔'));
        refresh(false);
      } catch (e) { toast2(friendly(e, '开奖结算')); }
      this.disabled = false;
    });
    on('l83aDrawRefund', async function () {
      var body = drawBody();
      if (!body.game_id) { toast2('先选择彩种'); return; }
      if (!await confirm2('整期退款' + (body.period ? '第 ' + body.period + ' 期' : '当前期') +
          '？本期全部投注将退还并作废订单，不可恢复。', { okText: '整期退款' })) return;
      this.disabled = true;
      try {
        var r = await post('/draw/refund', body);
        var n = r && pick(r, ['refunded', 'orders', 'count']);
        toast2('整期退款完成' + (n == null ? '' : '，退款 ' + n + ' 笔'));
        refresh(false);
      } catch (e) { toast2(friendly(e, '整期退款')); }
      this.disabled = false;
    });

    var doOrderSearch = function () {
      state.q = ($('l83aOrderQ') || {}).value || '';
      state.gameFilter = ($('l83aOrderGame') || {}).value || '';
      state.status = ($('l83aOrderStatus') || {}).value || '';
      loadOrders();
    };
    on('l83aOrderSearch', doOrderSearch);
    var oq = $('l83aOrderQ');
    if (oq) oq.onkeydown = function (e) { if (e.key === 'Enter') doOrderSearch(); };

    on('l83aSaveLimit', async function () {
      var uid = num(($('l83aLimitUid') || {}).value);
      if (!uid) { toast2('请输入用户 uid'); return; }
      var body = {
        uid: uid, user_id: uid,
        max_bigwin: num(($('l83aLimitMax') || {}).value),
        big_cap_count: num(($('l83aLimitMax') || {}).value),
        period_days: num(($('l83aLimitDays') || {}).value) || undefined,
        daily_limit_cents: yuanInput('l83aLimitThreshold') == null ? undefined : yuanInput('l83aLimitThreshold')
      };
      if (body.big_cap_count == null && body.daily_limit_cents == null) {
        toast2('请输入大奖次数上限或日限额'); return;
      }
      this.disabled = true;
      try {
        await post('/user-limit', body);
        toast2('用户 ' + uid + ' 大奖频次限制已保存');
        loadOverview();
      } catch (e) { toast2(friendly(e, '用户频次限制')); }
      this.disabled = false;
    });

    on('l83aSavePool', async function () {
      var gid = ($('l83aPoolGame') || {}).value;
      var cents = yuanInput('l83aPoolAmount');
      var mode = ($('l83aPoolMode') || {}).value || 'add';
      if (!gid) { toast2('先选择彩种'); return; }
      if (cents == null) { toast2('请输入金额'); return; }
      if (!await confirm2((mode === 'set' ? '将奖池设为 ' : '向奖池注入 ') + money(cents) + '？',
          { okText: '提交' })) return;
      this.disabled = true;
      try {
        var g = gameById(gid);
        await post('/pool', mode === 'set' ? {
          game_id: isNaN(+gid) ? gid : +gid, game_code: g ? g.code : undefined,
          pool_mode: 'fixed', pool_base_cents: cents, mode: mode
        } : {
          game_id: isNaN(+gid) ? gid : +gid, game_code: g ? g.code : undefined,
          amount_cents: cents, mode: mode
        });
        toast2('奖池已调整');
        loadOverview();
      } catch (e) { toast2(friendly(e, '奖池调整')); }
      this.disabled = false;
    });

    on('l83aSaveScratch', async function () {
      var prizes = parsePrizesJson('l83aScratchPrizes');
      if (prizes === null) return;
      var id = (($('l83aScratchId') || {}).value || '').trim();
      var name = (($('l83aScratchName') || {}).value || '').trim();
      if (!name && !id) { toast2('名称必填（编辑时填 id）'); return; }
      this.disabled = true;
      try {
        if (!id) { toast2('刮刮乐 code 必填（如 scratch10）'); this.disabled = false; return; }
        await post('/scratch', {
          id: id, code: id, name: name || undefined,
          price_cents: yuanInput('l83aScratchPrice') == null ? undefined : yuanInput('l83aScratchPrice'),
          prize_config: prizes, prize_tiers: prizes,
          enabled: !!($('l83aScratchEnabled') || {}).checked
        });
        toast2('刮刮乐配置已保存');
        loadOverview();
      } catch (e) { toast2(friendly(e, '刮刮乐配置')); }
      this.disabled = false;
    });
    on('l83aSaveInstant', async function () {
      var prizes = parsePrizesJson('l83aInstantPrizes');
      if (prizes === null) return;
      var id = (($('l83aInstantId') || {}).value || '').trim();
      var name = (($('l83aInstantName') || {}).value || '').trim();
      if (!name && !id) { toast2('名称必填（编辑时填 id）'); return; }
      this.disabled = true;
      try {
        if (!id) { toast2('即开抽奖 code 必填（如 instant1）'); this.disabled = false; return; }
        await post('/instant', {
          id: id, code: id, name: name || undefined,
          price_cents: yuanInput('l83aInstantPrice') == null ? undefined : yuanInput('l83aInstantPrice'),
          prize_config: prizes, prize_tiers: prizes,
          enabled: !!($('l83aInstantEnabled') || {}).checked
        });
        toast2('即开抽奖配置已保存');
        loadOverview();
      } catch (e) { toast2(friendly(e, '即开抽奖配置')); }
      this.disabled = false;
    });

    on('l83aSaveAnnounce', async function () {
      var title = (($('l83aAnnTitle') || {}).value || '').trim();
      var content = (($('l83aAnnContent') || {}).value || '').trim();
      if (!title && !content) { toast2('公告标题或内容至少填一项'); return; }
      this.disabled = true;
      try {
        await post('/announce', { title: title || undefined, content: content || undefined, body: content || undefined });
        toast2('公告已发布');
      } catch (e) { toast2(friendly(e, '公告发布')); }
      this.disabled = false;
    });
    on('l83aSaveBlessing', async function () {
      var text = (($('l83aBlessing') || {}).value || '').trim();
      if (!text) { toast2('请输入祝福语'); return; }
      this.disabled = true;
      try {
        await post('/blessing', { text: text, blessing: text, title: '祝福', body: text });
        toast2('祝福语已保存');
      } catch (e) { toast2(friendly(e, '祝福语保存')); }
      this.disabled = false;
    });
    on('l83aReportRefresh', loadReport);
    on('l83aAuditRefresh', loadAudit);
  }
  function loadOverview() {
    return afetch2(B + '/overview').then(renderOverview).catch(function (e) {
      var stats = $('l83aStats');
      if (stats) stats.innerHTML = '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">彩票总览加载失败</div>' +
        '<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, '彩票总览')) + '</div></div>';
      ['l83aConfig', 'l83aGames'].forEach(function (id) {
        var el = $(id);
        if (el) el.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '彩票总览')) + '</div>';
      });
    });
  }
  function refresh(announce) {
    return Promise.all([loadOverview(), loadOrders(), loadReport(), loadAudit()])
      .then(function () { if (announce) toast2('已刷新'); });
  }
  function openPage() {
    document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === TAB);
    });
    var crumb = $('crumb');
    if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>彩票一体化</b>';
    try { curTab = TAB; } catch (e) { /* admin.js 未加载时忽略 */ }
    window.scrollTo(0, 0);
    var host = $('tabContent');
    if (!host) return Promise.resolve();
    host.innerHTML = skeleton();
    bindPanels();
    return refresh(false);
  }
  window.tabLottery1183 = openPage;

  function injectNav() {
    var nav = document.querySelector('.side');
    if (!nav) return false;
    if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
      var b = document.createElement('button');
      b.dataset.tab = TAB;
      b.id = 'nav-' + TAB;
      b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.2a2.8 2.8 0 0 0 0 5.6V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.2a2.8 2.8 0 0 0 0-5.6V8Z"/><path d="M13.5 7.5v2M13.5 11v2M13.5 15v1.5" stroke-dasharray="0.1 3.4"/></svg>彩票一体化';
      b.onclick = function () { openPage(); };
      var anchor = nav.querySelector('button[data-tab="lotteryAdmin"]') ||
        nav.querySelector('button[data-tab="lottery"]') ||
        nav.querySelector('button[data-tab="trade118"]');
      if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
      else if (anchor) nav.appendChild(b);
      else {
        var who = nav.querySelector('.who');
        if (who) nav.insertBefore(b, who); else nav.appendChild(b);
      }
    }
    if (window.TAB_PERM) window.TAB_PERM[TAB] = 'lottery';
    if (typeof window.applyPermVisibility === 'function') {
      try { window.applyPermVisibility(); } catch (e) {}
    }
    return true;
  }
  function wrapSwitchTab() {
    if (window.__xcLottery1183Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__xcLottery1183Wrapped = true;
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
