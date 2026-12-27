/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「上市公司股权」页（动态注入，仿 admin/fx1187-admin.js：侧栏插按钮 +
* 包装 switchTab 分发 + 面包屑/激活态自理，不改 admin.js 本体；手机版宫格自动覆盖）。
* 接口：GET /admin/api/equity/state、POST /config（开关/税率/门槛）、POST /company
* （总股本/上市状态）、POST /dividend（宣告分红）、POST /meeting（后台提案）、
* POST /action（要约/拍卖/大会/质押/转让强制结算取消）、GET /tax-certs、GET /audit。
* 开关统一苹果式 input.sw；危险操作先二次确认（审计在服务端）。纯虚拟标注。 */
(function () {
'use strict';
if (window.__xcEquityAdmin) return;
window.__xcEquityAdmin = true;
var TAB = 'equity';
var B = '/admin/api/equity';
var DISCLAIMER = '';
var state = { ov: null, config: {}, audit: []};
function $(id) { return document.getElementById(id);}
function esc(s) {
return String(s == null? '': s).replace(/[&<>"']/g, function (c) {
return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
});
}
function num(v) { var n = Number(v); return isFinite(n)? n: null;}
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';}
function money(cents) {
var n = num(cents); if (n == null) return '暂无数据';
return '¥' + (n / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2});
}
function qty(micro) {
var n = num(micro); if (n == null) return '-';
return (n / 1e6).toLocaleString('zh-CN', { maximumFractionDigits: 4}) + ' 股';
}
function fmtTime(t) {
var ms = num(t); if (!ms) return '-';
var d = new Date(ms);
function p(x) { return String(x).padStart(2, '0');}
return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function toast2(t) {
if (typeof window.toast === 'function') { try { window.toast(t); return;} catch (e) {}}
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
try { tok = localStorage.getItem('xc_admin_token') || '';} catch (e) {}
return fetch(path, { method: opts.method || 'GET',
headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok},
body: opts.body!== undefined? JSON.stringify(opts.body): undefined
}).then(function (r) {
return r.json().catch(function () { return {};}).then(function (d) {
if (!r.ok || (d && d.code!== undefined && d.code!== 0)) {
var e = new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）'));
e.status = r.status; throw e;
}
return (d && d.data!== undefined)? d.data: d;
});
});
}
function post(path, body) { return afetch2(B + path, { method: 'POST', body: body});}
function friendly(e, what) {
var msg = (e && e.message) || '';
if ((e && (e.status === 404 || e.status === 405)) || /404|not found/i.test(msg))
return what + '接口尚未就绪（/admin/api/equity 新接口上线后自动可用），其余功能不受影响';
return msg || (what + '失败');
}
var ICONS = {
building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2.5 21h19"/><path d="M8 7h2M8 11h2M8 15h2M12.5 7h.01M12.5 11h.01M12.5 15h.01"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><path d="M3.8 6h.01M3.8 12h.01M3.8 18h.01"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
receipt: '<path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z"/><path d="M9 8h6M9 12h6"/>'
};
function icon(name, size) {
return '<svg viewBox="0 0 24 24" width="' + (size || 18) + '" height="' + (size || 18) +
'" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ' +
'aria-hidden="true" style="vertical-align:-3px;margin-right:6px">' + (ICONS[name] || '') + '</svg>';
}
var TH = 'style="padding:6px;text-align:left;color:var(--sub);white-space:nowrap"';
var TD = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);white-space:nowrap"';
var ROW = 'style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec);flex-wrap:wrap"';
var SUB = 'style="color:var(--sub);font-size:12.5px;margin-top:2px;line-height:1.6"';
function metric(lbl, val, sub) {
return '<div class="metric"><div class="m-lbl"><span>' + esc(lbl) + '</span></div>' +
'<div class="m-num">' + esc(val) + '</div><div class="m-sub">' + esc(sub || '') + '</div></div>';
}
function sw(on, label, dataAttrs) {
return '<input type="checkbox" class="sw" aria-label="' + esc(label) + '"' +
(dataAttrs || '') + (on? ' checked': '') + '>';
}
function tableWrap(head, rowsHtml) {
return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">' +
'<thead><tr>' + head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>';}).join('') +
'</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
}

/* 与后端 CFG_DEFAULTS 一一对应；不得渲染后端不存在的开关 */
var CFG_LABEL = {
enabled: ['股权体系总开关', '关闭后全部股权功能不可用'],
tender_enabled: ['要约收购', ''],
privatize_enabled: ['强行买断/私有化', ''],
meeting_enabled: ['股东大会', '提案与投票'],
pledge_enabled: ['股权质押', ''],
transfer_enabled: ['协议转让', ''],
restructure_enabled: ['重组/分红提案', '拆股/并股/合并/回购/增发/分红'],
auction_enabled: ['股权拍卖市场', ''],
agreement_enabled: ['股份协议电子签', ''],
tax_enabled: ['模拟证券税费', '关闭后分红/资本利得/印花均不扣'],
loss_offset_enabled: ['亏损抵税', '资本亏损结转抵扣未来收益'],
dividend_tax_bp: ['分红税率（bp）', '2000 = 20%'],
capital_gains_tax_bp: ['资本利得税率（bp）', '1000 = 10%'],
stamp_duty_bp: ['印花税率（bp）', '5 = 0.05%，卖方承担'],
loss_carry_years: ['亏损结转年限', '年'],
major_holder_bp: ['大股东门槛（bp）', '500 = 5%'],
important_bp: ['重要股东门槛（bp）', '1000 = 10%'],
control_bp: ['相对控制线（bp）', '3000 = 30%'],
absolute_bp: ['绝对控股线（bp）', '5000 = 50%'],
squeeze_bp: ['强行买断门槛（bp）', '7500 = 75%'],
proposal_min_bp: ['提案门槛（bp）', '100 = 1%'],
meeting_quorum_bp: ['股东大会参会率（bp）', '1000 = 10%'],
special_bp: ['特别决议通过线（bp）', '6667 ≈ 2/3'],
pledge_ltv_bp: ['质押率（bp）', '5000 = 50%'],
pledge_rate_bp: ['质押年化（bp）', '800 = 8%'],
pledge_maintenance_bp: ['维持担保比例（bp）', '13000 = 130%，跌破强平'],
pledge_max_days: ['质押最长天数', ''],
auction_deposit_bp: ['拍卖保证金（bp）', '1000 = 10%'],
auction_extend_window_sec: ['延时防狙击窗口（秒）', '结束前多少秒内出价触发延时'],
auction_extend_sec: ['每次延时（秒）', ''],
auction_max_extensions: ['最多延时次数', ''],
tender_min_premium_bp: ['要约最低溢价（bp）', '0 = 不低于市价'],
privatize_min_premium_bp: ['买断最低溢价（bp）', '1000 = 市价+10%'],
rate_limit_ms: ['操作限流间隔（毫秒）', '0 = 不限流'],
max_single_cents: ['单笔上限（分）', '0 = 不限']
};
var SWITCH_KEYS = ['enabled', 'tender_enabled', 'privatize_enabled', 'meeting_enabled',
'pledge_enabled', 'transfer_enabled', 'restructure_enabled', 'auction_enabled',
'agreement_enabled', 'tax_enabled', 'loss_offset_enabled'];
var NUM_KEYS = ['dividend_tax_bp', 'capital_gains_tax_bp', 'stamp_duty_bp', 'loss_carry_years',
'major_holder_bp', 'important_bp', 'control_bp', 'absolute_bp', 'squeeze_bp',
'proposal_min_bp', 'meeting_quorum_bp', 'special_bp', 'pledge_ltv_bp', 'pledge_rate_bp',
'pledge_maintenance_bp', 'pledge_max_days', 'auction_deposit_bp',
'auction_extend_window_sec', 'auction_extend_sec', 'auction_max_extensions',
'tender_min_premium_bp', 'privatize_min_premium_bp', 'rate_limit_ms', 'max_single_cents'];

function renderConfig() {
var host = $('eqaConfig');
if (!host) return;
var cfg = state.config || {};
var html = '<h3>' + icon('shield') + '开关与税率参数（改完立即生效）</h3>';
html += SWITCH_KEYS.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
sw(truthy(cfg[k]), meta[0], ' data-eqa-cfg="' + esc(k) + '"') + '</div>';
}).join('');
html += NUM_KEYS.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
'<input type="number" style="width:140px" data-eqa-cfg-num="' + esc(k) + '" value="' +
esc(cfg[k] == null? '': cfg[k]) + '">' +
'<button data-eqa-cfg-save="' + esc(k) + '">保存</button></div>';
}).join('');
host.innerHTML = html;
host.querySelectorAll('[data-eqa-cfg]').forEach(function (el) {
el.onchange = function () {
var body = {}; body[el.dataset.eqaCfg] = el.checked;
post('/config', body).then(function () {
state.config[el.dataset.eqaCfg] = el.checked? 1: 0;
toast2('已保存，立即生效');
}).catch(function (e) { el.checked =!el.checked; toast2(friendly(e, '配置保存'));});
};
});
host.querySelectorAll('[data-eqa-cfg-save]').forEach(function (b) {
b.onclick = function () {
var inp = host.querySelector('[data-eqa-cfg-num="' + b.dataset.eqaCfgSave + '"]');
var v = num(inp && inp.value);
if (v == null) { toast2('请输入数字'); return;}
var body = {}; body[b.dataset.eqaCfgSave] = v;
b.disabled = true;
post('/config', body).then(function (d) {
state.config = d.config || state.config;
toast2('已保存，立即生效'); renderConfig();
}).catch(function (e) { toast2(friendly(e, '配置保存'));})
.then(function () { b.disabled = false;});
};
});
}
function actionBtn(kind, id, action, label, danger) {
return '<button data-eqa-action="' + kind + ':' + id + ':' + action + '"' +
(danger? ' style="color:#c92a37"': '') + '>' + esc(label) + '</button>';
}
function renderLists(ov) {
var host = $('eqaLists');
if (!host) return;
function section(title, head, rows) {
return '<h3 style="margin-top:16px">' + esc(title) + '</h3>' +
(rows? tableWrap(head, rows): '<div class="empty-tip">暂无记录。</div>');
}
var tenders = (ov.tenders || []).map(function (t) {
return '<tr><td ' + TD + '>' + esc(t.name) + '<div ' + SUB + '>' + esc(t.market) + ':' + esc(t.code) + '</div></td>' +
'<td ' + TD + '>' + esc(t.acquirer_name) + '</td><td ' + TD + '>' + money(t.price_cents) + '/股</td>' +
'<td ' + TD + '>' + qty(t.tendered_qty_micro) + ' / ' + qty(t.target_qty_micro) + '</td>' +
'<td ' + TD + '>' + esc(t.status) + '</td><td ' + TD + '>' +
(t.status === 'open'? actionBtn('tender', t.id, 'settle', '强制结算') + ' ' +
actionBtn('tender', t.id, 'cancel', '取消退款', true): '') + '</td></tr>';
}).join('');
var meetings = (ov.meetings || []).map(function (m) {
return '<tr><td ' + TD + '>' + esc(m.title) + '<div ' + SUB + '>' + esc(m.name) + ' · ' + esc(m.proposal_type) + '</div></td>' +
'<td ' + TD + '>' + esc(m.proposer_name) + '</td>' +
'<td ' + TD + '>赞成 ' + qty(m.for_qty_micro) + ' / 反对 ' + qty(m.against_qty_micro) + '</td>' +
'<td ' + TD + '>' + esc(m.status) + '</td><td ' + TD + '>' +
(m.status === 'voting'? actionBtn('meeting', m.id, 'close', '结束并执行'): '') + '</td></tr>';
}).join('');
var pledges = (ov.pledges || []).map(function (p) {
return '<tr><td ' + TD + '>' + esc(p.name) + '<div ' + SUB + '>' + esc(p.market) + ':' + esc(p.code) + ' · 用户' + p.user_id + '</div></td>' +
'<td ' + TD + '>' + qty(p.qty_micro) + '</td><td ' + TD + '>融资 ' + money(p.loan_cents) + '</td>' +
'<td ' + TD + '>待偿 ' + money(p.debt_cents) + '</td><td ' + TD + '>' + esc(p.status) + '</td><td ' + TD + '>' +
(p.status === 'active'? actionBtn('pledge', p.id, 'liquidate', '强制平仓', true): '') + '</td></tr>';
}).join('');
var auctions = (ov.auctions || []).map(function (a) {
return '<tr><td ' + TD + '>' + esc(a.name) + '<div ' + SUB + '>' + esc(a.market) + ':' + esc(a.code) + '</div></td>' +
'<td ' + TD + '>' + esc(a.seller_name) + '</td><td ' + TD + '>' + qty(a.qty_micro) + '</td>' +
'<td ' + TD + '>' + (a.current_price_cents? money(a.current_price_cents) + '/股': '未出价') + '</td>' +
'<td ' + TD + '>' + esc(a.status) + '</td><td ' + TD + '>' +
(a.status === 'open'? actionBtn('auction', a.id, 'settle', '强制结算') + ' ' +
actionBtn('auction', a.id, 'cancel', '取消退保证金', true): '') + '</td></tr>';
}).join('');
var transfers = (ov.transfers || []).map(function (t) {
return '<tr><td ' + TD + '>' + esc(t.name) + '<div ' + SUB + '>' + esc(t.market) + ':' + esc(t.code) + '</div></td>' +
'<td ' + TD + '>' + esc(t.seller_name) + ' → ' + esc(t.buyer_name) + '</td>' +
'<td ' + TD + '>' + qty(t.qty_micro) + ' @ ' + money(t.price_cents) + '</td>' +
'<td ' + TD + '>' + esc(t.status) + '</td><td ' + TD + '>' +
(t.status === 'open'? actionBtn('transfer', t.id, 'cancel', '取消解锁', true): '') + '</td></tr>';
}).join('');
var certs = (ov.recent_certs || []).map(function (c) {
return '<tr><td ' + TD + '>' + esc(c.cert_no) + '</td><td ' + TD + '>用户' + c.user_id + '</td>' +
'<td ' + TD + '>' + esc(c.kind) + '</td><td ' + TD + '>' + esc(c.market) + ':' + esc(c.code) + '</td>' +
'<td ' + TD + '>税前 ' + money(c.gross_cents) + '</td><td ' + TD + '>税额 ' + money(c.tax_cents) + '</td>' +
'<td ' + TD + '>' + fmtTime(c.created_at) + '</td></tr>';
}).join('');
host.innerHTML =
section('要约收购', ['公司', '收购方', '要约价', '预受/目标', '状态', '操作'], tenders) +
section('股东大会', ['提案', '提案人', '表决', '状态', '操作'], meetings) +
section('股权质押', ['公司', '质押股数', '融资', '待偿', '状态', '操作'], pledges) +
section('股权拍卖', ['公司', '卖家', '股数', '当前价', '状态', '操作'], auctions) +
section('协议转让', ['公司', '双方', '股数@价格', '状态', '操作'], transfers) +
section('完税凭证（最近）', ['凭证号', '用户', '税种', '标的', '税前', '税额', '时间'], certs);
host.querySelectorAll('[data-eqa-action]').forEach(function (b) {
b.onclick = function () {
var parts = b.dataset.eqaAction.split(':');
confirm2('确认对 ' + parts[0] + ' #' + parts[1] + ' 执行 ' + parts[2] + '？资金与股份将按服务端规则结算（虚拟）。',
{ danger: /cancel|liquidate/.test(parts[2])}).then(function (ok) {
if (!ok) return;
b.disabled = true;
post('/action', { kind: parts[0], id: Number(parts[1]), action: parts[2]})
.then(function () { toast2('已执行'); loadState(); loadAudit();})
.catch(function (e) { toast2(friendly(e, '强制操作'));})
.then(function () { b.disabled = false;});
});
};
});
}
function renderOverview(ov) {
ov = ov || {};
state.ov = ov;
state.config = (ov.config && typeof ov.config === 'object')? ov.config: {};
var t = ov.totals || {};
var stats = $('eqaStats');
if (stats) {
stats.innerHTML = '<div class="metrics">' +
metric('上市公司', t.companies_total == null? '暂无': t.companies_total, '家（纯虚拟）') +
metric('持股用户', t.holders == null? '暂无': t.holders, '人') +
metric('已私有化/已合并', (t.privatized || 0) + ' / ' + (t.merged || 0), '家') +
metric('累计模拟税额', money(t.tax_total_cents), '完税凭证 ' + (t.tax_certs || 0) + ' 张') +
'</div><div class="metrics">' +
metric('进行中要约', t.tenders_open || 0, '个') +
metric('投票中大会', t.meetings_voting || 0, '个') +
metric('质押中/待追偿', (t.pledges_active || 0) + ' / ' + (t.pledges_defaulted || 0), '笔') +
metric('拍卖中/转让中', (t.auctions_open || 0) + ' / ' + (t.transfers_open || 0), '个') +
'</div>';
}
renderConfig();
renderLists(ov);
}
function renderAudit() {
var host = $('eqaAudit');
if (!host) return;
if (!state.audit.length) { host.innerHTML = '<div class="empty-tip">暂无审计记录。</div>'; return;}
var rows = state.audit.slice(0, 50).map(function (a) {
var detail = a.detail;
if (detail && typeof detail === 'object') detail = JSON.stringify(detail);
return '<tr><td ' + TD + '>' + esc(fmtTime(a.created_at)) + '</td>' +
'<td ' + TD + '>' + esc(a.actor || '-') + '</td>' +
'<td ' + TD + '><b>' + esc(a.action || '-') + '</b></td>' +
'<td style="padding:6px;border-top:1px solid var(--border,#e3e6ec);word-break:break-all">' + esc(detail || '') + '</td></tr>';
}).join('');
host.innerHTML = tableWrap(['时间', '操作人', '动作', '详情'], rows);
}
function loadAudit() {
return afetch2(B + '/audit?limit=50').then(function (d) {
state.audit = d.items || [];
renderAudit();
}).catch(function (e) {
var host = $('eqaAudit');
if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '审计日志')) + '</div>';
});
}
function skeleton() {
return '<div class="panel"><h2>' + icon('building', 20) + '上市公司股权' +
'<span style="font-size:11px;color:var(--sub);margin-left:8px">站内行情</span>' +
'<button id="eqaRefresh" style="float:right">' + icon('refresh', 14) + '刷新</button></h2>' +
'<div ' + SUB + '>' + DISCLAIMER + '要约收购/私有化/股东大会/质押/协议转让/重组/拍卖/电子签/模拟税费，接全球公司 19166 家与钱包。</div>' +
'<div id="eqaStats" style="margin-top:12px"><div class="empty-tip">加载总览…</div></div></div>' +
'<div class="panel" id="eqaConfig"><h3>' + icon('shield') + '开关与税率参数</h3>' +
'<div class="empty-tip">加载配置…</div></div>' +
'<div class="panel"><h3>' + icon('building') + '公司股本 / 上市状态</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:130px">市场<input id="eqaCoMarket" placeholder="如 SSE / HKEX / US" style="width:100%"></label>' +
'<label style="flex:1;min-width:130px">公司代码<input id="eqaCoCode" placeholder="如 600000" style="width:100%"></label>' +
'<label style="flex:1;min-width:150px">总股本（股，可空）<input id="eqaCoTotal" type="number" min="0" placeholder="不改留空" style="width:100%"></label>' +
'<label style="flex:1;min-width:140px">状态<select id="eqaCoStatus" style="width:100%">' +
'<option value="">不改状态</option><option value="listed">上市中（重新上市）</option>' +
'<option value="privatized">已私有化</option><option value="merged">已合并</option></select></label></div>' +
'<div ' + ROW + '><button id="eqaSaveCompany" class="primary">' + icon('building', 14) + '保存股本/状态</button></div>' +
'<div ' + SUB + '>总股本决定持股比例与控制权；改小可能使既有持股比例超 100%（展示封顶）。重新上市会解除私有化/合并留下的停牌下架。</div></div>' +
'<div class="panel"><h3>' + icon('receipt') + '宣告分红（虚拟金库）</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:130px">市场<input id="eqaDivMarket" placeholder="如 SSE" style="width:100%"></label>' +
'<label style="flex:1;min-width:130px">公司代码<input id="eqaDivCode" placeholder="如 600000" style="width:100%"></label>' +
'<label style="flex:1;min-width:150px">每股分红（¥）<input id="eqaDivPer" type="number" step="0.01" min="0" placeholder="1.00" style="width:100%"></label></div>' +
'<div ' + ROW + '><button id="eqaSaveDividend" class="primary">' + icon('receipt', 14) + '宣告并派发分红</button></div>' +
'<div ' + SUB + '>按当前持仓派发并扣分红税（税率见上方配置），生成完税凭证。</div></div>' +
'<div class="panel"><h3>' + icon('flag') + '后台股东大会提案</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:120px">市场<input id="eqaMeetMarket" placeholder="如 SSE" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">公司代码<input id="eqaMeetCode" placeholder="如 600000" style="width:100%"></label>' +
'<label style="flex:2;min-width:200px">提案标题<input id="eqaMeetTitle" placeholder="如：年度分红方案" style="width:100%"></label>' +
'<label style="flex:1;min-width:140px">类型<select id="eqaMeetType" style="width:100%">' +
'<option value="generic">普通决议</option><option value="dividend">分红</option>' +
'<option value="split">拆股</option><option value="reverse_split">并股</option>' +
'<option value="buyback">回购注销</option><option value="issuance">定向增发</option>' +
'<option value="privatize_intent">私有化意向</option></select></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:150px">每股分红（¥）<input id="eqaMeetDiv" type="number" step="0.01" min="0" style="width:100%"></label>' +
'<label style="flex:1;min-width:130px">比例 分子:分母<input id="eqaMeetRatio" placeholder="2:1" style="width:100%"></label>' +
'<label style="flex:1;min-width:150px">回购/增发金额（¥）<input id="eqaMeetAmount" type="number" step="0.01" min="0" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">投票小时<input id="eqaMeetHours" type="number" value="24" min="1" style="width:100%"></label></div>' +
'<div ' + ROW + '><button id="eqaSaveMeeting" class="primary">' + icon('flag', 14) + '发布提案</button></div>' +
'<div ' + SUB + '>后台提案无需托管（分红由虚拟金库出资）；投票权按提案时持股快照。</div></div>' +
'<div class="panel" id="eqaLists"><h3>' + icon('list') + '单据与完税凭证</h3>' +
'<div class="empty-tip">加载单据…</div></div>' +
'<div class="panel"><h3>' + icon('list') + '审计日志' +
'<button id="eqaAuditRefresh" style="float:right">' + icon('refresh', 14) + '刷新审计</button></h3>' +
'<div id="eqaAudit"><div class="empty-tip">加载审计…</div></div></div>';
}
function on(id, fn) { var el = $(id); if (el) el.onclick = fn;}
function bindPanels() {
on('eqaRefresh', function () { loadState(); loadAudit();});
on('eqaAuditRefresh', loadAudit);
on('eqaSaveCompany', function () {
var market = (($('eqaCoMarket') || {}).value || '').trim();
var code = (($('eqaCoCode') || {}).value || '').trim();
if (!market ||!code) { toast2('市场与公司代码必填'); return;}
var total = num(($('eqaCoTotal') || {}).value);
var status = (($('eqaCoStatus') || {}).value || '');
var body = { market: market, code: code};
if (total!= null && total > 0) body.total_shares = total;
if (status) body.status = status;
confirm2('确认修改 ' + market + ':' + code + ' 股本/状态？持股比例与控制权会立即变化。')
.then(function (ok) {
if (!ok) return;
post('/company', body).then(function () { toast2('已保存'); loadState(); loadAudit();})
.catch(function (e) { toast2(friendly(e, '股本/状态'));});
});
});
on('eqaSaveDividend', function () {
var market = (($('eqaDivMarket') || {}).value || '').trim();
var code = (($('eqaDivCode') || {}).value || '').trim();
var per = num(($('eqaDivPer') || {}).value);
if (!market ||!code || per == null || per <= 0) { toast2('市场/代码/每股分红必填'); return;}
confirm2('确认对 ' + market + ':' + code + ' 每股分红 ¥' + per + '？将按持仓派发并扣分红税。')
.then(function (ok) {
if (!ok) return;
post('/dividend', { market: market, code: code, idem_key: (window.__eqDivIdem = window.__eqDivIdem && window.__eqDivIdem.sig === market+code+per ? window.__eqDivIdem : {sig: market+code+per, k: 'eqdiv-'+Date.now()+'-'+Math.random().toString(36).slice(2)}).k,
dividend_per_share_cents: Math.round(per * 100)})
.then(function (d) {
window.__eqDivIdem=null; toast2('分红已派发 ' + (d.holders || 0) + ' 人，税前 ' + money(d.paid_gross_cents));
loadState(); loadAudit();
}).catch(function (e) { toast2(friendly(e, '宣告分红'));});
});
});
on('eqaSaveMeeting', function () {
var market = (($('eqaMeetMarket') || {}).value || '').trim();
var code = (($('eqaMeetCode') || {}).value || '').trim();
var title = (($('eqaMeetTitle') || {}).value || '').trim();
var type = (($('eqaMeetType') || {}).value || 'generic');
if (!market ||!code ||!title) { toast2('市场/代码/标题必填'); return;}
var body = { market: market, code: code, title: title, proposal_type: type,
vote_minutes: Math.max(1, num(($('eqaMeetHours') || {}).value) || 24) * 60};
var div = num(($('eqaMeetDiv') || {}).value);
if (type === 'dividend') body.dividend_per_share_cents = Math.round((div || 0) * 100);
var ratio = (($('eqaMeetRatio') || {}).value || '').match(/(\d+)\s*[:：]\s*(\d+)/);
if (ratio) { body.ratio_num = Number(ratio[1]); body.ratio_den = Number(ratio[2]);}
var amount = num(($('eqaMeetAmount') || {}).value);
if (type === 'buyback' || type === 'issuance') body.amount_cents = Math.round((amount || 0) * 100);
confirm2('确认发布股东大会提案「' + title + '」？').then(function (ok) {
if (!ok) return;
post('/meeting', body).then(function () { toast2('提案已发布'); loadState(); loadAudit();})
.catch(function (e) { toast2(friendly(e, '发布提案'));});
});
});
}
function loadState() {
return afetch2(B + '/state').then(renderOverview).catch(function (e) {
var stats = $('eqaStats');
if (stats) stats.innerHTML = '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">股权总览加载失败</div>' +
'<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, '股权总览')) + '</div></div>';
renderConfig();
});
}
function openPage() {
document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
b.classList.toggle('active', b.dataset.tab === TAB);
});
var crumb = $('crumb');
if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>上市公司股权</b>';
try { curTab = TAB;} catch (e) {}
window.scrollTo(0, 0);
var host = $('tabContent');
if (!host) return Promise.resolve();
host.innerHTML = skeleton();
bindPanels();
loadAudit();
return loadState();
}
window.tabEquity = openPage;
function injectNav() {
var nav = document.querySelector('.side');
if (!nav) return false;
if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
var b = document.createElement('button');
b.dataset.tab = TAB;
b.id = 'nav-' + TAB;
b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2.5 21h19"/><path d="M8 7h2M8 11h2M8 15h2"/></svg>上市公司股权';
b.onclick = function () { openPage();};
var anchor = nav.querySelector('button[data-tab="fx1187"]') ||
nav.querySelector('button[data-tab="arena1186"]') ||
nav.querySelector('button[data-tab="wealth1186"]');
if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
else if (anchor) nav.appendChild(b);
else {
var who = nav.querySelector('.who');
if (who) nav.insertBefore(b, who); else nav.appendChild(b);
}
}
if (window.TAB_PERM) window.TAB_PERM[TAB] = 'wallet';
if (typeof window.applyPermVisibility === 'function') {
try { window.applyPermVisibility();} catch (e) {}
}
return true;
}
function wrapSwitchTab() {
if (window.__xcEquityWrapped) return true;
var raw = window.switchTab;
if (typeof raw!== 'function') return false;
window.__xcEquityWrapped = true;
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
if ((!navOk ||!wrapOk) && tries++ < 40) setTimeout(boot, 250);
})();
})();
