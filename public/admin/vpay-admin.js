/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「虚拟支付」页（动态注入，仿 fx1187-admin）：订单/渠道/费率/资金池/风控/对账。
 * 站内行情币：现实充值仅开关配置位（开了也不接通），无提现。开关苹果式 input.sw。 */
(function () {
'use strict';
if (window.__xcVpayAdmin) return;
window.__xcVpayAdmin = true;
var TAB = 'vpay';
var B = '/admin/api/vpay';
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function money(c) { return c == null ? '-' : '¥' + (Number(c) / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 }); }
function toast2(t) { if (typeof window.toast === 'function') window.toast(t); else window.alert(t); }
function afetch2(path, opts) {
  opts = opts || {};
  if (typeof window.afetch === 'function') return window.afetch(path, opts);
  var tok = '';
  try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
  return fetch(path, { method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok || (d && d.code !== undefined && d.code !== 0)) throw new Error((d && d.msg) || ('请求失败 ' + r.status));
      return (d && d.data !== undefined) ? d.data : d;
    });
  });
}
function post(path, body) { return afetch2(B + path, { method: 'POST', body: body }); }
var ROW = 'style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec);flex-wrap:wrap"';
var SUB = 'style="color:var(--sub);font-size:12.5px;margin-top:2px;line-height:1.6"';
var TH = 'style="padding:6px;text-align:left;color:var(--sub);white-space:nowrap"';
var TD = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);white-space:nowrap"';
function metric(lbl, val, sub) {
  return '<div class="metric"><div class="m-lbl"><span>' + esc(lbl) + '</span></div>' +
    '<div class="m-num">' + esc(val) + '</div><div class="m-sub">' + esc(sub || '') + '</div></div>';
}
function table(head, rows) {
  return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr>' +
    head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>'; }).join('') +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}
var state = { config: {}, meta: {} };

function renderState(s) {
  state.config = s.config || {}; state.meta = s.config_meta || {};
  var pool = s.pool || {};
  $('vpStats').innerHTML = '<div class="metrics">' +
    metric('可用总余额', money(pool.available_cents), pool.users + ' 个钱包') +
    metric('冻结', money(pool.frozen_cents), '风控/自助冻结') +
    metric('待入账', money(pool.pending_cents), '待收款/审核中') +
    metric('三余额合计', money(pool.total_cents), '纯虚拟') + '</div><div class="metrics">' +
    metric('手续费池', money(pool.vpay_fee_cents), '转账/付款手续费净额') +
    metric('资金池', money(pool.vpay_pool_cents), '冻结没收划入') +
    metric('订单状态', (pool.orders_by_status || []).map(function (o) { return o.status + ' ' + o.c; }).join(' · ') || '-', '') +
    '</div>';
  renderConfig();
  $('vpChannels').innerHTML = '<h3>渠道（现实充值仅配置位，未接真实渠道；无提现）</h3>' +
    (s.channels || []).map(function (c) {
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(c.name) + '</b>' +
        '<div ' + SUB + '>' + esc(c.note || '') + '</div></div>' +
        '<span>' + (c.connected ? (c.enabled ? '已开启' : '未开启') : '未接通') + '</span></div>';
    }).join('');
  $('vpOrders').innerHTML = '<h3>最近订单</h3>' + table(['单号', '类型', '付款→收款', '金额', '手续费', '状态', '操作'],
    (s.recent_orders || []).map(function (o) {
      return '<tr><td ' + TD + '>' + esc(o.order_no) + '</td><td ' + TD + '>' + esc(o.kind) + '</td>' +
        '<td ' + TD + '>' + esc(o.payer_name || o.user_id) + ' → ' + esc(o.peer_name || o.peer_id || '-') + '</td>' +
        '<td ' + TD + '>' + money(o.amount_cents) + '</td><td ' + TD + '>' + money(o.fee_cents) + '</td>' +
        '<td ' + TD + '>' + esc(o.status) + (o.refunded_cents ? '（已退 ' + money(o.refunded_cents) + '）' : '') + '</td>' +
        '<td ' + TD + '>' + (['settled', 'paid', 'partially_refunded'].indexOf(o.status) >= 0
          ? '<button data-vp-refund="' + esc(o.order_no) + '">退款</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td ' + TD + '>暂无订单</td></tr>');
  $('vpHolds').innerHTML = '<h3>冻结 / 待入账（风控处置）</h3>' + table(['ID', '用户', '桶', '金额', '备注', '操作'],
    (s.holds || []).map(function (h) {
      var btns = h.bucket === 'frozen'
        ? '<button data-vp-hold="release" data-id="' + h.id + '">解冻</button> <button data-vp-hold="forfeit" data-id="' + h.id + '">没收进资金池</button>'
        : '<button data-vp-hold="settle_pending" data-id="' + h.id + '">放行到账</button> <button data-vp-hold="reject_pending" data-id="' + h.id + '">拒绝退回</button>';
      return '<tr><td ' + TD + '>' + h.id + '</td><td ' + TD + '>' + h.user_id + '</td><td ' + TD + '>' +
        (h.bucket === 'frozen' ? '冻结' : '待入账') + '</td><td ' + TD + '>' + money(h.amount_cents) + '</td>' +
        '<td ' + TD + '>' + esc(h.note || h.ref || '') + '</td><td ' + TD + '>' + btns + '</td></tr>';
    }).join('') || '<tr><td ' + TD + '>暂无</td></tr>');
  $('vpRisk').innerHTML = '<h3>风控事件</h3>' + table(['时间', '用户', '类型', '金额', '处置', '详情'],
    (s.risk_events || []).map(function (r) {
      return '<tr><td ' + TD + '>' + new Date(r.created_at).toLocaleString('zh-CN') + '</td><td ' + TD + '>' + r.user_id +
        '</td><td ' + TD + '>' + esc(r.kind) + '</td><td ' + TD + '>' + money(r.amount_cents) + '</td><td ' + TD + '>' +
        esc(r.action || '') + '</td><td ' + TD + '>' + esc(r.detail || '') + '</td></tr>';
    }).join('') || '<tr><td ' + TD + '>暂无风控事件</td></tr>');
  bindActions();
}
function renderConfig() {
  var host = $('vpConfig'); if (!host) return;
  var keys = Object.keys(state.meta);
  host.innerHTML = '<h3>费率 / 风控 / 渠道开关（改完立即生效）</h3>' + keys.map(function (k) {
    var meta = state.meta[k] || {};
    if (meta.bool) {
      return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta.label || k) + '</b>' +
        '<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
        '<input type="checkbox" class="sw" data-vp-cfg="' + esc(k) + '"' + (state.config[k] ? ' checked' : '') + '></div>';
    }
    return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta.label || k) + '</b>' +
      '<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
      '<input type="number" style="width:150px" data-vp-cfg-num="' + esc(k) + '" value="' + esc(state.config[k] == null ? '' : state.config[k]) + '">' +
      '<button data-vp-cfg-save="' + esc(k) + '">保存</button></div>';
  }).join('');
  host.querySelectorAll('[data-vp-cfg]').forEach(function (el) {
    el.onchange = function () {
      var body = {}; body[el.dataset.vpCfg] = el.checked ? 1 : 0;
      post('/config', body).then(function () { toast2('已保存，立即生效'); load(); })
        .catch(function (e) { el.checked = !el.checked; toast2(e.message); });
    };
  });
  host.querySelectorAll('[data-vp-cfg-save]').forEach(function (b) {
    b.onclick = function () {
      var inp = host.querySelector('[data-vp-cfg-num="' + b.dataset.vpCfgSave + '"]');
      var body = {}; body[b.dataset.vpCfgSave] = Number(inp && inp.value);
      post('/config', body).then(function () { toast2('已保存，立即生效'); load(); })
        .catch(function (e) { toast2(e.message); });
    };
  });
}
function bindActions() {
  document.querySelectorAll('[data-vp-refund]').forEach(function (b) {
    b.onclick = async function () {
      if (!(await window.confirm('确认对订单 ' + b.dataset.vpRefund + ' 全额退款？从收款方可用余额扣回。'))) return;
      post('/refund', { order_no: b.dataset.vpRefund, idem_key: (window.__vpRefundIdem = window.__vpRefundIdem && window.__vpRefundIdem.sig === b.dataset.vpRefund ? window.__vpRefundIdem : {sig: b.dataset.vpRefund, k: 'vpref-'+Date.now()+'-'+Math.random().toString(36).slice(2)}).k }).then(function () { window.__vpRefundIdem=null; toast2('退款完成'); load(); })
        .catch(function (e) { toast2(e.message); });
    };
  });
  document.querySelectorAll('[data-vp-hold]').forEach(function (b) {
    b.onclick = async function () {
      if (!(await window.confirm('确认执行 ' + b.dataset.vpHold + '（#' + b.dataset.id + '）？'))) return;
      post('/hold', { action: b.dataset.vpHold, hold_id: Number(b.dataset.id) })
        .then(function () { toast2('处置完成'); load(); }).catch(function (e) { toast2(e.message); });
    };
  });
}
function load() {
  return afetch2(B + '/state').then(renderState).catch(function (e) {
    $('vpStats').innerHTML = '<div class="err-card">虚拟支付总览加载失败：' + esc(e.message) + '</div>';
  });
}
function openPage() {
  document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.tab === TAB);
  });
  var crumb = $('crumb');
  if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>虚拟支付</b>';
  try { curTab = TAB; } catch (e) {}
  var host = $('tabContent'); if (!host) return Promise.resolve();
  host.innerHTML =
    '<div class="panel"><h2>虚拟支付 · 三余额 <span style="font-size:11px;color:var(--sub)">站内行情</span>' +
    '<button id="vpRefresh" style="float:right">刷新</button></h2>' +
    '<div ' + SUB + '>可用/冻结/待入账三余额，转账手续费后台可配，退款/资金池/风控/对账齐全。现实充值仅开关配置位、未接微信/支付宝，无提现。</div>' +
    '<div id="vpStats" style="margin-top:12px"><div class="empty-tip">加载总览…</div></div></div>' +
    '<div class="panel" id="vpConfig"><h3>费率 / 风控 / 渠道开关</h3><div class="empty-tip">加载配置…</div></div>' +
    '<div class="panel" id="vpChannels"><h3>渠道</h3></div>' +
    '<div class="panel"><h3>后台冻结用户资金</h3><div ' + ROW + '>' +
    '<label>用户ID<input id="vpFreezeUid" type="number" style="width:110px"></label>' +
    '<label>金额(元)<input id="vpFreezeAmt" type="number" step="0.01" style="width:110px"></label>' +
    '<label style="flex:1">备注<input id="vpFreezeNote" style="width:100%"></label>' +
    '<button id="vpFreezeGo" class="primary">冻结可用→冻结桶</button></div></div>' +
    '<div class="panel" id="vpHolds"><h3>冻结 / 待入账</h3></div>' +
    '<div class="panel" id="vpOrders"><h3>最近订单</h3></div>' +
    '<div class="panel" id="vpRisk"><h3>风控事件</h3></div>' +
    '<div class="panel"><h3>对账</h3><button id="vpReconcileGo">运行对账（三余额 vs 账本/holds/手续费池）</button>' +
    '<div id="vpReconcileOut" style="margin-top:10px"></div></div>';
  $('vpRefresh').onclick = load;
  $('vpFreezeGo').onclick = async function () {
    var uid = Number($('vpFreezeUid').value);
    var cents = Math.round(Number($('vpFreezeAmt').value) * 100);
    if (!uid || !cents) return toast2('用户ID与金额必填');
    if (!(await window.confirm('确认冻结用户 ' + uid + ' 的 ' + money(cents) + '？'))) return;
    post('/hold', { action: 'freeze', user_id: uid, amount_cents: cents, note: $('vpFreezeNote').value })
      .then(function () { toast2('已冻结'); load(); }).catch(function (e) { toast2(e.message); });
  };
  $('vpReconcileGo').onclick = function () {
    post('/reconcile', {}).then(function (r) {
      $('vpReconcileOut').innerHTML = '<div ' + SUB + '>检查 ' + r.checked_users + ' 个钱包 · ' +
        (r.ok ? '账实相符' : '发现 ' + r.discrepancies.length + ' 处差异') +
        ' · 手续费订单净额 ' + money(r.fee_orders_net_cents) + ' · 手续费池 ' + money(r.fee_pool_cents) +
        ' · 差 ' + money(r.fee_diff_cents) + '</div>' +
        (r.discrepancies.length ? table(['用户', '检查项', '余额', '账本', '差'],
          r.discrepancies.map(function (d) {
            return '<tr><td ' + TD + '>' + d.user_id + '</td><td ' + TD + '>' + esc(d.check) + '</td><td ' + TD + '>' +
              money(d.balance_cents) + '</td><td ' + TD + '>' + money(d.ledger_cents) + '</td><td ' + TD + '>' + money(d.diff_cents) + '</td></tr>';
          }).join('')) : '');
    }).catch(function (e) { toast2(e.message); });
  };
  return load();
}
window.tabVpay = openPage;
function injectNav() {
  var nav = document.querySelector('.side'); if (!nav) return false;
  if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
    var b = document.createElement('button');
    b.dataset.tab = TAB; b.id = 'nav-' + TAB;
    b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h4"/></svg>虚拟支付';
    b.onclick = function () { openPage(); };
    var anchor = nav.querySelector('button[data-tab="fx1187"]') || nav.querySelector('button[data-tab="arena1186"]');
    if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
    else if (anchor) nav.appendChild(b);
    else { var who = nav.querySelector('.who'); if (who) nav.insertBefore(b, who); else nav.appendChild(b); }
  }
  if (window.TAB_PERM) window.TAB_PERM[TAB] = 'wallet';
  if (typeof window.applyPermVisibility === 'function') { try { window.applyPermVisibility(); } catch (e) {} }
  return true;
}
function wrapSwitchTab() {
  if (window.__xcVpayWrapped) return true;
  var raw = window.switchTab;
  if (typeof raw !== 'function') return false;
  window.__xcVpayWrapped = true;
  window.switchTab = function (tab) { if (tab === TAB) return openPage(); return raw(tab); };
  return true;
}
var tries = 0;
var timer = setInterval(function () {
  tries++;
  var a = injectNav(), b = wrapSwitchTab();
  if ((a && b) || tries > 40) clearInterval(timer);
}, 250);
})();
