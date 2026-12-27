/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.18.6 后台「模拟理财」页（动态注入，仿 admin/lottery1183-admin.js：
侧栏.side 插按钮（彩票一体化之后）+ 包装 switchTab 分发 + 面包屑/激活态自理，
不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
接口契约（后端并行开发，前端按此对接，字段容错读取，未就绪友好提示、不造假）：
GET /admin/api/wealth1186/overview -> {stats,products,config}
POST /admin/api/wealth1186/product 新增/编辑产品（带 id 为编辑）
POST /admin/api/wealth1186/product/status {product_id,status}
POST /admin/api/wealth1186/config {key:value,...} 风险开关与参数
GET /admin/api/wealth1186/holdings?q=&status=
POST /admin/api/wealth1186/holding/action {holding_id,action,amount_cents?}
action: freeze 冻结 / unfreeze 解冻 / redeem 兑付 / grant 补发收益
GET /admin/api/wealth1186/ledger · GET /admin/api/wealth1186/audit
开关统一苹果式 input.sw；冻结/兑付/补发等操作先二次确认并审计（服务端）。
图标：统一 SVG 线性图标 viewBox=24 stroke=1.5 round，不用 emoji。 */
(function () {
'use strict';
if (window.__xcWealth1186Admin) return;
window.__xcWealth1186Admin = true;
var TAB = 'wealth1186';
var B = '/admin/api/wealth1186';
var DISCLAIMER = '\u3010仅娱乐模拟，非真实金融产品，不构成任何投资建议\u3011';
var state = { ov: null, products: [], config: {}, holdings: [], q: '', status: ''};

function $(id) { return document.getElementById(id);}
function esc(s) {
return String(s == null? '': s).replace(/[&<>"']/g, function (c) {
return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
});
}
function num(v) { var n = Number(v); return isFinite(n)? n: null;}
function pick(o, keys, dflt) {
if (!o || typeof o!== 'object') return dflt === undefined? null: dflt;
for (var i = 0; i < keys.length; i++) if (o[keys[i]]!= null && o[keys[i]]!== '') return o[keys[i]];
return dflt === undefined? null: dflt;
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
return n.toLocaleString('zh-CN', { maximumFractionDigits: digits == null? 2: digits});
}
function centsOf(o, base) {
if (!o || typeof o!== 'object') return null;
if (o[base + '_cents']!= null) return num(o[base + '_cents']);
if (o[base]!= null) { var n = num(o[base]); return n == null? null: Math.round(n * 100);}
return null;
}
function moneyOf(o, bases) {
for (var i = 0; i < bases.length; i++) { var c = centsOf(o, bases[i]); if (c!= null) return c;}
return null;
}
function money(cents) { return cents == null? '暂无数据': '¥' + fmt(cents / 100);}
function yuanInput(id) {
var v = num(($(id) || {}).value);
return v == null? null: Math.round(v * 100);
}
/* 利率：rate_bp 基点 -> 百分数；裸 rate 按百分数（0<rate<=1 按小数） */
function ratePctOf(o, bpKey, bareKey) {
if (o && o[bpKey]!= null && o[bpKey]!== '') return num(o[bpKey]) / 100;
if (o && o[bareKey]!= null && o[bareKey]!== '') {
var v = num(o[bareKey]); return v > 0 && v <= 1? v * 100: v;
}
return null;
}
function fmtRate(p) {
return p == null? '-': (Math.round(p * 100) / 100).toString().replace(/\.?0+$/, '') + '%';
}
function fmtTime(t) {
if (t == null || t === '') return '-';
var n = Number(t);
var d = isFinite(n) && n > 0? new Date(n < 1e12? n * 1000: n): new Date(t);
if (isNaN(d)) return String(t);
var p = function (x) { return String(x).padStart(2, '0');};
return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';}
function toast2(t) {
if (typeof window.toast === 'function') { try { window.toast(t); return;} catch (e) {}}
if (typeof window.aAlert === 'function') window.aAlert(t);
}
function confirm2(msg, opts) {
if (typeof window.aConfirm === 'function') return window.aConfirm(msg, opts || {});
return Promise.resolve(window.confirm(msg));
}
function prompt2(msg, def, opts) {
if (typeof window.aPrompt === 'function') return window.aPrompt(msg, def || '', opts || {});
return Promise.resolve(window.prompt(msg, def || ''));
}
function afetch2(path, opts) {
opts = opts || {};
if (typeof window.afetch === 'function') return window.afetch(path, opts);
var tok = '';
try { tok = localStorage.getItem('xc_admin_token') || '';} catch (e) {}
return fetch(path, {
method: opts.method || 'GET',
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
if ((e && (e.status === 404 || e.status === 405)) || /404|not found/i.test(msg)) {
return what + '接口尚未就绪（/admin/api/wealth1186 新接口上线后自动可用），其余功能不受影响';
}
return msg || (what + '失败');
}
/* 统一 SVG 线性图标（viewBox24 / stroke1.5 / round） */
var ICONS = {
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
layers: '<polygon points="12 3 21 8 12 13 3 8"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
list: '<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
unlock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 7.8-1.2"/><path d="M12 15v2.5"/>',
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
receipt: '<path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z"/><path d="M9 8h6M9 12h6"/>',
edit: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4z"/>',
plus: '<path d="M12 5v14M5 12h14"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
};
function icon(name, size) {
return '<svg viewBox="0 0 24 24" width="' + (size || 18) + '" height="' + (size || 18) +
'" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ' +
'aria-hidden="true" style="vertical-align:-3px;margin-right:6px">' + (ICONS[name] || '') + '</svg>';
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
return '<input type="checkbox" class="sw"' + (id? ' id="' + id + '"': '') + ' aria-label="' + esc(label) + '"' +
(dataAttrs || '') + (on? ' checked': '') + '>';
}
function field(label, sub, control) {
return '<div ' + ROW + '><div style="flex:1;min-width:180px"><b>' + esc(label) + '</b>' +
(sub? '<div ' + SUB + '>' + esc(sub) + '</div>': '') + '</div>' + control + '</div>';
}
function tableWrap(head, rowsHtml) {
return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">' +
'<thead><tr>' + head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>';}).join('') +
'</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
}
function kindOf(o) {
var k = String(pick(o, ['kind', 'type'], '')).toLowerCase();
if (/demand|flex|current|活期/.test(k)) return 'demand';
if (/fixed|term|定期/.test(k)) return 'fixed';
return num(pick(o, ['term_days', 'term'], 0)) > 0? 'fixed': 'demand';
}
function kindLabel(k) { return k === 'demand'? '活期': '定期';}
function productOn(p) {
var s = pick(p, ['status', 'state', 'enabled', 'on'], 'on');
if (s === true || s === 1) return true;
return /^(on|active|enabled|open|selling|1|true)$/.test(String(s).toLowerCase());
}
function productById(id) {
return state.products.filter(function (p) {
return String(pick(p, ['id', 'product_id', 'code'])) === String(id);
})[0] || null;
}

/* ---------- 总览报表 + 风险开关与参数 ---------- */
var CFG_LABEL = {
enabled: ['理财总开关', '关闭后用户端不可申购（已有持仓支取不受影响，以服务端为准）'],
wealth_enabled: ['理财总开关', '关闭后用户端不可申购'],
subscribe_enabled: ['申购开关', '关闭后暂停新申购'],
redeem_enabled: ['支取开关', '关闭后暂停支取（慎用）'],
demand_enabled: ['活期申购开关', ''],
fixed_enabled: ['定期申购开关', ''],
early_redeem_enabled: ['提前支取开关', '关闭后定期只能到期支取'],
auto_mature: ['到期自动兑付', '到期本息自动回到钱包'],
compound_enabled: ['复利开关', ''],
daily_subscribe_limit_cents: ['单用户日申购限额（分）', '0 = 不限'],
user_total_limit_cents: ['单用户持仓上限（分）', '0 = 不限'],
global_limit_cents: ['全站理财规模上限（分）', '0 = 不限'],
min_subscribe_cents: ['全局最低申购（分）', ''],
max_rate_bp: ['年化利率上限（bp）', '如 2000 = 20%，防误填天价利率'],
rate_limit_ms: ['申购限流间隔（毫秒）', ''],
interest_settle_hour: ['每日计息结算小时', '0–23'],
announce: ['用户端公告', '展示在模拟理财中心首页，留空显示默认说明'],
announcement: ['用户端公告', '展示在模拟理财中心首页'],
notice: ['用户端公告', '展示在模拟理财中心首页'],
};
var SWITCH_KEYS = ['enabled', 'wealth_enabled', 'subscribe_enabled', 'redeem_enabled',
'demand_enabled', 'fixed_enabled', 'early_redeem_enabled', 'auto_mature', 'compound_enabled'];
var TEXT_KEYS = ['announce', 'announcement', 'notice'];
function renderOverview(ov) {
ov = ov || {};
state.ov = ov;
state.config = (ov.config && typeof ov.config === 'object')? ov.config: {};
var products = arr(ov, ['products', 'product_list']);
if (products.length || ov.products) state.products = products;
var stats = $('w86aStats');
if (stats) {
var st = (ov.stats && typeof ov.stats === 'object')? ov.stats: ov;
var today = (st.today && typeof st.today === 'object')? st.today: {};
stats.innerHTML = '<div class="metrics">' +
metric('理财总规模', money(moneyOf(st, ['total_principal', 'principal_total', 'total', 'scale'])), '持有本金合计') +
metric('活期规模', money(moneyOf(st, ['demand_total', 'demand_principal', 'demand'])), '') +
metric('定期规模', money(moneyOf(st, ['fixed_total', 'fixed_principal', 'fixed'])), '') +
metric('累计派息', money(moneyOf(st, ['total_interest', 'interest_total', 'interest_paid'])), '模拟收益合计') +
'</div><div class="metrics">' +
metric('持仓用户', fmt(pick(st, ['users', 'user_count', 'holders']), 0), '人') +
metric('持仓笔数', fmt(pick(st, ['holdings', 'holding_count', 'active_holdings']), 0), '笔（持有中）') +
metric('今日申购', money(moneyOf(today, ['subscribe', 'subscribed'])!= null
? moneyOf(today, ['subscribe', 'subscribed']): moneyOf(st, ['subscribe_today', 'today_subscribe'])), '') +
metric('今日支取', money(moneyOf(today, ['redeem', 'redeemed'])!= null
? moneyOf(today, ['redeem', 'redeemed']): moneyOf(st, ['redeem_today', 'today_redeem'])), '') +
'</div>';
}
renderConfig();
renderProducts();
}
function renderConfig() {
var host = $('w86aConfig');
if (!host) return;
var cfg = state.config || {};
var keys = Object.keys(cfg).filter(function (k) { return k!== 'virtual';});
var boolKeys = keys.filter(function (k) { return SWITCH_KEYS.indexOf(k) >= 0 || typeof cfg[k] === 'boolean';});
var textKeys = keys.filter(function (k) { return TEXT_KEYS.indexOf(k) >= 0;});
var numKeys = keys.filter(function (k) {
return boolKeys.indexOf(k) < 0 && textKeys.indexOf(k) < 0 && num(cfg[k])!= null;
});
if (!boolKeys.some(function (k) { return k === 'enabled' || k === 'wealth_enabled';})) boolKeys.unshift('enabled');
if (!textKeys.length) textKeys.push('announce');
var html = '<h3>' + icon('shield') + '风险开关与参数（改完立即生效）</h3>';
html += boolKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
var on = cfg[k] === undefined? true: truthy(cfg[k]);
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
sw('', on, meta[0], ' data-w86a-cfg="' + esc(k) + '"') + '</div>';
}).join('');
html += numKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
'<input type="number" step="any" ' + INP + ' id="w86aCfgNum_' + esc(k) + '" value="' + esc(cfg[k]) + '">' +
'<button data-w86a-cfg-save="' + esc(k) + '">保存</button></div>';
}).join('');
html += textKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return field(meta[0], meta[1] + '（key：' + k + '）',
'<span style="display:flex;gap:8px;flex-wrap:wrap"><input id="w86aCfgText_' + esc(k) +
'" style="width:320px" placeholder="公告内容" value="' + esc(cfg[k] || '') + '">' +
'<button data-w86a-cfg-text="' + esc(k) + '">发布</button></span>');
}).join('');
if (!keys.length) html += '<p ' + SUB + '>overview 未返回 config，其余开关待后端下发后自动出现；总开关与公告可直接操作。</p>';
host.innerHTML = html;
host.querySelectorAll('[data-w86a-cfg]').forEach(function (el) {
el.onchange = async function () {
var key = el.dataset.w86aCfg;
el.disabled = true;
try {
var body = {}; body[key] = el.checked? 1: 0;
await post('/config', body);
state.config[key] = el.checked? 1: 0;
toast2((CFG_LABEL[key]? CFG_LABEL[key][0]: key) + '已' + (el.checked? '开启': '关闭'));
} catch (e) { el.checked =!el.checked; toast2(friendly(e, '配置保存'));}
el.disabled = false;
};
});
host.querySelectorAll('[data-w86a-cfg-save]').forEach(function (b) {
b.onclick = async function () {
var key = b.dataset.w86aCfgSave;
var v = num(($('w86aCfgNum_' + key) || {}).value);
if (v == null) { toast2('请输入数字'); return;}
b.disabled = true;
try {
var body = {}; body[key] = v;
await post('/config', body);
state.config[key] = v;
toast2('已保存 ' + key + ' = ' + v);
} catch (e) { toast2(friendly(e, '配置保存'));}
b.disabled = false;
};
});
host.querySelectorAll('[data-w86a-cfg-text]').forEach(function (b) {
b.onclick = async function () {
var key = b.dataset.w86aCfgText;
var v = (($('w86aCfgText_' + key) || {}).value || '').trim();
b.disabled = true;
try {
var body = {}; body[key] = v;
await post('/config', body);
state.config[key] = v;
toast2('公告已发布');
} catch (e) { toast2(friendly(e, '公告发布'));}
b.disabled = false;
};
});
}

/* ---------- 产品列表 / 新增编辑 / 上下架 ---------- */
function renderProducts() {
var host = $('w86aProducts');
if (!host) return;
if (!state.products.length) {
host.innerHTML = '<div class="empty-tip">overview 未返回产品列表，可在下方新建产品。</div>';
return;
}
host.innerHTML = tableWrap(['产品', '类型 / 期限', '模拟年化', '提前支取', '起购 / 上限', '规模', '上架', '操作'],
state.products.map(function (p, i) {
var id = pick(p, ['id', 'product_id', 'code']);
var kind = kindOf(p);
var term = num(pick(p, ['term_days', 'term'], 0));
var on = productOn(p);
var min = moneyOf(p, ['min', 'min_amount']);
var max = moneyOf(p, ['max', 'max_amount']);
var sold = moneyOf(p, ['sold', 'subscribed', 'principal_total', 'raised']);
return '<tr><td ' + TD + '><b>' + esc(pick(p, ['name', 'title'], id)) + '</b>' +
'<div ' + SUB + '>id：' + esc(id) + (truthy(pick(p, ['compound'], false))? ' · 复利': ' · 单利') + '</div></td>' +
'<td ' + TD + '>' + kindLabel(kind) + (kind === 'fixed' && term? ' · ' + term + ' 天': ' · 随存随取') + '</td>' +
'<td ' + TDR + '><b>' + fmtRate(ratePctOf(p, 'rate_bp', 'rate')) + '</b></td>' +
'<td ' + TD + '>' + (kind === 'demand'? '随时支取'
: truthy(pick(p, ['allow_early'], false))
? '可提前（' + fmtRate(ratePctOf(p, 'early_rate_bp', 'early_rate')) + '）': '到期支取') + '</td>' +
'<td ' + TDR + '>' + (min!= null? money(min): '不限') + ' / ' + (max!= null && max > 0? money(max): '不限') + '</td>' +
'<td ' + TDR + '>' + money(sold) + '</td>' +
'<td ' + TD + '>' + sw('', on, '产品上架', ' data-w86a-prod-on="' + esc(id) + '"') + '</td>' +
'<td ' + TD + '><button data-w86a-edit-prod="' + i + '">' + icon('edit', 14) + '编辑</button></td></tr>';
}).join(''));
host.querySelectorAll('[data-w86a-prod-on]').forEach(function (el) {
el.onchange = async function () {
var id = el.dataset.w86aProdOn;
var p = productById(id);
var name = p? pick(p, ['name', 'title'], id): id;
if (!el.checked &&!await confirm2('下架产品「' + name + '」？下架后用户不可新申购，已有持仓不受影响。',
{ okText: '下架'})) { el.checked = true; return;}
el.disabled = true;
try {
await post('/product/status', {
product_id: isNaN(+id)? id: +id, id: isNaN(+id)? id: +id,
status: el.checked? 'on': 'off', enabled: el.checked? 1: 0,
});
toast2('产品「' + name + '」已' + (el.checked? '上架': '下架'));
loadOverview();
} catch (e) { el.checked =!el.checked; toast2(friendly(e, '产品上下架'));}
el.disabled = false;
};
});
host.querySelectorAll('[data-w86a-edit-prod]').forEach(function (b) {
b.onclick = function () {
var p = state.products[Number(b.dataset.w86aEditProd)];
if (!p) return;
fillProductForm(p);
var card = $('w86aProductFormCard');
if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start'});
};
});
}
function fillProductForm(p) {
var set = function (id, v) { var el = $(id); if (el) el.value = v == null? '': v;};
var setSw = function (id, on) { var el = $(id); if (el) el.checked =!!on;};
set('w86aProdId', pick(p, ['id', 'product_id', 'code'], ''));
set('w86aProdName', pick(p, ['name', 'title'], ''));
set('w86aProdDesc', pick(p, ['desc', 'description'], ''));
set('w86aProdKind', kindOf(p));
set('w86aProdTerm', num(pick(p, ['term_days', 'term'], 0)) || '');
var rate = ratePctOf(p, 'rate_bp', 'rate');
set('w86aProdRate', rate == null? '': rate);
var early = ratePctOf(p, 'early_rate_bp', 'early_rate');
set('w86aProdEarlyRate', early == null? '': early);
var min = moneyOf(p, ['min', 'min_amount']);
var max = moneyOf(p, ['max', 'max_amount']);
set('w86aProdMin', min == null? '': min / 100);
set('w86aProdMax', max == null? '': max / 100);
setSw('w86aProdAllowEarly', truthy(pick(p, ['allow_early'], false)));
setSw('w86aProdCompound', truthy(pick(p, ['compound'], false)));
setSw('w86aProdOn', productOn(p));
toast2('已回填产品「' + pick(p, ['name', 'title'], '') + '」，改完点保存');
}
function clearProductForm() {
['w86aProdId', 'w86aProdName', 'w86aProdDesc', 'w86aProdTerm', 'w86aProdRate',
'w86aProdEarlyRate', 'w86aProdMin', 'w86aProdMax'].forEach(function (id) {
var el = $(id); if (el) el.value = '';
});
var kind = $('w86aProdKind'); if (kind) kind.value = 'demand';
['w86aProdAllowEarly', 'w86aProdCompound'].forEach(function (id) {
var el = $(id); if (el) el.checked = false;
});
var on = $('w86aProdOn'); if (on) on.checked = true;
}

/* ---------- 持仓列表与处置（冻结 / 解冻 / 兑付 / 补发） ---------- */
function holdingStatus(h) {
var st = String(pick(h, ['status', 'state'], 'active')).toLowerCase();
if (/redeem|closed|done|已支取|已兑付|finished/.test(st)) return ['redeemed', '已支取'];
if (/frozen|freeze|冻结/.test(st)) return ['frozen', '已冻结'];
if (/mature|到期/.test(st)) return ['matured', '已到期'];
return ['active', '持有中'];
}
function renderHoldings() {
var host = $('w86aHoldings');
if (!host) return;
if (!state.holdings.length) {
host.innerHTML = '<div class="empty-tip">暂无持仓记录（或 holdings 接口未返回数据）。</div>';
return;
}
host.innerHTML = tableWrap(['持仓 / 用户', '产品', '本金', '已计收益', '年化', '申购 / 到期', '状态', '处置'],
state.holdings.map(function (h) {
var id = pick(h, ['id', 'holding_id']);
var st = holdingStatus(h);
var kind = kindOf(h);
var btn = function (action, label, ic) {
return '<button data-w86a-hold-act="' + action + '" data-w86a-hold-id="' + esc(id) + '">' +
icon(ic, 14) + label + '</button> ';
};
var actions = st[0] === 'redeemed'? '<span ' + SUB + '>已完结</span>'
: (st[0] === 'frozen'? btn('unfreeze', '解冻', 'unlock'): btn('freeze', '冻结', 'snow')) +
btn('redeem', '兑付', 'coins') + btn('grant', '补发收益', 'plus');
return '<tr><td ' + TD + '><b>#' + esc(id) + '</b><div ' + SUB + '>' +
esc(pick(h, ['nickname', 'user_name', 'username'], '')) + ' uid ' + esc(pick(h, ['uid', 'user_id'], '-')) + '</div></td>' +
'<td ' + TD + '>' + esc(pick(h, ['product_name', 'name'], '-')) +
'<div ' + SUB + '>' + kindLabel(kind) + '</div></td>' +
'<td ' + TDR + '>' + money(moneyOf(h, ['principal', 'amount'])) + '</td>' +
'<td ' + TDR + '>' + money(moneyOf(h, ['accrued', 'interest', 'accrued_interest'])) + '</td>' +
'<td ' + TDR + '>' + fmtRate(ratePctOf(h, 'rate_bp', 'rate')) + '</td>' +
'<td ' + TD + '>' + fmtTime(pick(h, ['opened_at', 'created_at'], '')) +
'<div ' + SUB + '>' + (pick(h, ['matures_at', 'mature_at'], '')? '到期 ' + fmtTime(h.matures_at || h.mature_at): '活期') + '</div></td>' +
'<td ' + TD + '>' + st[1] + '</td>' +
'<td ' + TD + ' style="white-space:normal">' + actions + '</td></tr>';
}).join(''));
host.querySelectorAll('[data-w86a-hold-act]').forEach(function (b) {
b.onclick = function () { holdingAction(b.dataset.w86aHoldAct, b.dataset.w86aHoldId, b);};
});
}
async function holdingAction(action, id, btn) {
var h = state.holdings.filter(function (x) {
return String(pick(x, ['id', 'holding_id'])) === String(id);
})[0] || {};
var who = '持仓 #' + id + '（' + pick(h, ['product_name', 'name'], '') +
'，本金 ' + money(moneyOf(h, ['principal', 'amount'])) + '）';
var body = { holding_id: isNaN(+id)? id: +id, id: isNaN(+id)? id: +id, action: action};
if (action === 'grant') {
var v = await prompt2('给' + who + '补发模拟收益，输入金额（元）：', '', { title: '补发收益'});
if (v == null || v === '') return;
var cents = Math.round((num(v) || 0) * 100);
if (!(cents > 0)) { toast2('请输入大于 0 的金额'); return;}
if (!await confirm2('确认给' + who + '补发收益 ' + money(cents) + '？将记入流水并审计。',
{ okText: '补发'})) return;
body.amount_cents = cents;
} else {
var labels = {
freeze: ['冻结', '冻结后该持仓不可支取，计息以服务端规则为准。'],
unfreeze: ['解冻', '解冻后恢复正常持有与支取。'],
redeem: ['兑付', '立即按本息兑付到用户钱包并完结该持仓，不可恢复。'],
};
var meta = labels[action] || [action, ''];
if (!await confirm2('确认' + meta[0] + who + '？' + meta[1], { okText: meta[0]})) return;
}
btn.disabled = true;
try {
var r = await post('/holding/action', body);
toast2((r && r.msg) || '处置完成');
refresh(false);
} catch (e) { toast2(friendly(e, '持仓处置'));}
btn.disabled = false;
}
function loadHoldings() {
var qs = [];
if (state.q) {
qs.push('q=' + encodeURIComponent(state.q));
if (/^\d+$/.test(state.q.trim())) qs.push('user_id=' + encodeURIComponent(state.q.trim()));
}
if (state.status) qs.push('status=' + encodeURIComponent(state.status));
return afetch2(B + '/holdings' + (qs.length? '?' + qs.join('&'): '')).then(function (d) {
state.holdings = arr(d, ['holdings', 'items', 'list', 'rows']);
renderHoldings();
}).catch(function (e) {
var host = $('w86aHoldings');
if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '持仓列表')) + '</div>';
});
}

/* ---------- 报表 / 流水 / 审计（容错通用渲染） ---------- */
function kvHtml(obj) {
if (!obj || typeof obj!== 'object') return '<div class="empty-tip">暂无数据</div>';
var rows = Object.keys(obj).filter(function (k) {
return obj[k] == null || typeof obj[k]!== 'object';
}).map(function (k) {
var v = obj[k];
var shown = /cents$/.test(k) && num(v)!= null? money(num(v)): String(v == null? '-': v);
return '<tr><td ' + TD + '>' + esc(k) + '</td><td ' + TDR + '>' + esc(shown) + '</td></tr>';
}).join('');
var nested = Object.keys(obj).filter(function (k) { return Array.isArray(obj[k]) && obj[k].length;})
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
var v = row? row[c]: null;
var shown = /cents$/.test(c) && num(v)!= null? money(num(v))
: (v!= null && typeof v === 'object'? JSON.stringify(v): String(v == null? '-': v));
return '<td ' + TD + '>' + esc(shown) + '</td>';
}).join('') + '</tr>';
}).join(''));
}).join('');
return (rows? tableWrap(['指标', '值'], rows): '') + nested ||
'<div class="empty-tip">暂无数据</div>';
}
function renderReport() {
var host = $('w86aReport');
if (!host) return;
var ov = state.ov || {};
var st = (ov.stats && typeof ov.stats === 'object')? ov.stats: null;
host.innerHTML = st? kvHtml(st)
: '<div class="empty-tip">overview 未返回 stats 报表数据，上方指标卡为容错读取结果。</div>';
}
function loadLedger() {
return afetch2(B + '/ledger').then(function (d) {
var host = $('w86aLedger');
if (!host) return;
var list = arr(d, ['ledger', 'items', 'list', 'rows']);
host.innerHTML = list.length? tableWrap(['时间', '用户', '类型 / 产品', '金额', '余额', '备注'],
list.slice(0, 100).map(function (r) {
var amt = moneyOf(r, ['amount', 'change', 'delta']);
return '<tr><td ' + TD + '>' + esc(fmtTime(pick(r, ['created_at', 'time', 'at'], ''))) + '</td>' +
'<td ' + TD + '>' + esc(pick(r, ['nickname', 'user_name', 'username'], '')) +
' uid ' + esc(pick(r, ['uid', 'user_id'], '-')) + '</td>' +
'<td ' + TD + '><b>' + esc(pick(r, ['type', 'kind', 'action'], '-')) + '</b>' +
'<div ' + SUB + '>' + esc(pick(r, ['product_name', 'name', 'title'], '')) + '</div></td>' +
'<td ' + TDR + '>' + (amt == null? '-': (amt > 0? '+': '') + money(amt)) + '</td>' +
'<td ' + TDR + '>' + money(moneyOf(r, ['balance_after', 'after_balance', 'balance'])) + '</td>' +
'<td ' + TD + ' style="white-space:normal;word-break:break-all">' +
esc(pick(r, ['remark', 'desc', 'note'], '')) + '</td></tr>';
}).join('')): '<div class="empty-tip">暂无流水记录</div>';
}).catch(function (e) {
var host = $('w86aLedger');
if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '理财流水')) + '</div>';
});
}
function loadAudit() {
return afetch2(B + '/audit').then(function (d) {
var host = $('w86aAudit');
if (!host) return;
var list = arr(d, ['audit', 'logs', 'items', 'list', 'rows']);
host.innerHTML = list.length? tableWrap(['时间', '操作人', '动作', '详情'],
list.slice(0, 100).map(function (r) {
return '<tr><td ' + TD + '>' + esc(fmtTime(pick(r, ['created_at', 'time', 'at'], ''))) + '</td>' +
'<td ' + TD + '>' + esc(pick(r, ['actor', 'admin', 'operator', 'nickname'], '-')) + '</td>' +
'<td ' + TD + '><b>' + esc(pick(r, ['action', 'type', 'event'], '-')) + '</b></td>' +
'<td ' + TD + ' style="white-space:normal;word-break:break-all">' +
esc(typeof r.detail === 'object' && r.detail!== null? JSON.stringify(r.detail)
: (pick(r, ['detail', 'desc', 'remark', 'message'], '') ||
(r.payload? JSON.stringify(r.payload): ''))) + '</td></tr>';
}).join('')): '<div class="empty-tip">暂无审计记录</div>';
}).catch(function (e) {
var host = $('w86aAudit');
if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '审计日志')) + '</div>';
});
}

/* ---------- 页面骨架 ---------- */
function skeleton() {
return '<h2 style="margin-bottom:6px;">' + icon('chart', 22) + '模拟理财</h2>' +
'<p style="color:var(--sub);font-size:13px;margin:0 0 8px">产品上架与利率限额、持仓冻结/兑付/补发收益、' +
'风险开关、规模报表、流水与审计，一页管完。所有操作走服务端并审计。</p>' +
'<p style="color:#5546b8;font-size:12.5px;font-weight:600;margin:0 0 14px">' + DISCLAIMER + '</p>' +
'<div style="margin-bottom:16px"><button id="w86aRefresh">' + icon('refresh', 15) + '立即刷新</button></div>' +
'<div id="w86aStats"><div class="card">加载中…</div></div>' +
'<div class="chart-card" id="w86aConfig"><h3>' + icon('shield') + '风险开关与参数</h3><div class="empty-tip">加载中…</div></div>' +

'<div class="chart-card"><h3>' + icon('layers') + '产品列表</h3><div id="w86aProducts"><div class="empty-tip">加载中…</div></div></div>' +

'<div class="chart-card" id="w86aProductFormCard"><h3>' + icon('plus') + '新建 / 编辑产品</h3>' +
field('产品 id', '留空为新建；编辑时由产品列表「编辑」自动回填', '<input id="w86aProdId" ' + INP + ' placeholder="新建留空">') +
field('名称 name', '如 活期宝 / 30 天稳盈（模拟）', '<input id="w86aProdName" style="width:220px" placeholder="产品名称">') +
field('简介 desc', '展示在用户端产品卡与详情页', '<input id="w86aProdDesc" style="width:320px" placeholder="产品简介">') +
field('类型 kind', '活期随存随取；定期到期兑付',
'<select id="w86aProdKind" style="width:160px" aria-label="产品类型">' +
'<option value="demand">活期 demand</option><option value="fixed">定期 fixed</option></select>') +
field('期限（天）', '定期必填，活期留空或 0', '<input id="w86aProdTerm" type="number" min="0" ' + INP + ' placeholder="如 30">') +
field('模拟年化利率（%）', '如 3.65 表示年化 3.65%（提交 rate_bp=365）',
'<input id="w86aProdRate" type="number" step="any" min="0" ' + INP + ' placeholder="如 3.65">') +
field('提前支取年化（%）', '定期可提前支取时生效，如 0.35',
'<input id="w86aProdEarlyRate" type="number" step="any" min="0" ' + INP + ' placeholder="如 0.35">') +
field('起购金额（元）', '留空不限', '<input id="w86aProdMin" type="number" step="any" min="0" ' + INP + ' placeholder="如 100">') +
field('单笔上限（元）', '留空或 0 不限', '<input id="w86aProdMax" type="number" step="any" min="0" ' + INP + ' placeholder="如 50000">') +
field('允许提前支取', '定期产品提前支取按提前支取利率计息', sw('w86aProdAllowEarly', false, '允许提前支取')) +
field('按日复利', '关闭为单利', sw('w86aProdCompound', false, '按日复利')) +
field('立即上架', '', sw('w86aProdOn', true, '立即上架')) +
'<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
'<button class="primary" id="w86aSaveProduct">' + icon('check', 15) + '保存产品</button>' +
'<button id="w86aClearProduct">清空表单（新建）</button></div></div>' +

'<div class="chart-card"><h3>' + icon('users') + '持仓列表与处置</h3>' +
'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
'<input id="w86aHoldQ" type="search" placeholder="搜持仓号 / uid / 昵称" style="flex:1;min-width:160px">' +
'<select id="w86aHoldStatus" aria-label="按状态筛选"><option value="">全部状态</option>' +
'<option value="active">持有中</option><option value="matured">已到期</option>' +
'<option value="frozen">已冻结</option><option value="redeemed">已支取</option></select>' +
'<button class="primary" id="w86aHoldSearch">查询</button></div>' +
'<div id="w86aHoldings"><div class="empty-tip">加载中…</div></div></div>' +

'<div class="chart-card"><h3>' + icon('chart') + '报表</h3><div id="w86aReport"><div class="empty-tip">加载中…</div></div></div>' +
'<div class="chart-card"><h3>' + icon('receipt') + '理财流水</h3><div id="w86aLedger"><div class="empty-tip">加载中…</div></div>' +
'<div style="margin-top:12px"><button id="w86aLedgerRefresh">' + icon('refresh', 15) + '刷新流水</button></div></div>' +
'<div class="chart-card"><h3>' + icon('list') + '审计日志</h3><div id="w86aAudit"><div class="empty-tip">加载中…</div></div>' +
'<div style="margin-top:12px"><button id="w86aAuditRefresh">' + icon('refresh', 15) + '刷新审计</button></div></div>';
}

/* ---------- 绑定与加载 ---------- */
function bindPanels() {
var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn;};
on('w86aRefresh', function () { refresh(true);});
on('w86aLedgerRefresh', loadLedger);
on('w86aAuditRefresh', loadAudit);
on('w86aClearProduct', clearProductForm);

on('w86aSaveProduct', async function () {
var id = (($('w86aProdId') || {}).value || '').trim();
var name = (($('w86aProdName') || {}).value || '').trim();
var kind = ($('w86aProdKind') || {}).value || 'demand';
var term = num(($('w86aProdTerm') || {}).value);
var rate = num(($('w86aProdRate') || {}).value);
var earlyRate = num(($('w86aProdEarlyRate') || {}).value);
if (!name &&!id) { toast2('产品名称必填'); return;}
if (rate == null || rate < 0) { toast2('请输入模拟年化利率（%）'); return;}
if (kind === 'fixed' &&!(term > 0)) { toast2('定期产品请填写期限（天）'); return;}
var body = {
name: name || undefined,
desc: (($('w86aProdDesc') || {}).value || '').trim() || undefined,
kind: kind,
term_days: kind === 'fixed'? term: 0,
rate_bp: Math.round(rate * 100),
early_rate_bp: earlyRate == null? undefined: Math.round(earlyRate * 100),
min_cents: yuanInput('w86aProdMin') == null? undefined: yuanInput('w86aProdMin'),
max_cents: yuanInput('w86aProdMax') == null? undefined: yuanInput('w86aProdMax'),
allow_early:!!($('w86aProdAllowEarly') || {}).checked,
compound:!!($('w86aProdCompound') || {}).checked,
status: ($('w86aProdOn') || {}).checked? 'on': 'off',
};
if (id) { body.id = isNaN(+id)? id: +id; body.product_id = body.id;}
this.disabled = true;
try {
await post('/product', body);
toast2(id? '产品已保存': '产品已新建');
clearProductForm();
loadOverview();
} catch (e) { toast2(friendly(e, '产品保存'));}
this.disabled = false;
});

var doHoldSearch = function () {
state.q = ($('w86aHoldQ') || {}).value || '';
state.status = ($('w86aHoldStatus') || {}).value || '';
loadHoldings();
};
on('w86aHoldSearch', doHoldSearch);
var hq = $('w86aHoldQ');
if (hq) hq.onkeydown = function (e) { if (e.key === 'Enter') doHoldSearch();};
}
function loadOverview() {
return afetch2(B + '/overview').then(function (ov) {
renderOverview(ov);
renderReport();
}).catch(function (e) {
var stats = $('w86aStats');
if (stats) stats.innerHTML = '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">模拟理财总览加载失败</div>' +
'<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, '模拟理财总览')) + '</div></div>';
['w86aConfig', 'w86aProducts', 'w86aReport'].forEach(function (id) {
var el = $(id);
if (el) el.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '模拟理财总览')) + '</div>';
});
/* 接口未就绪时风险开关/公告仍可操作（提交时再报未就绪） */
renderConfig();
});
}
function refresh(announce) {
return Promise.all([loadOverview(), loadHoldings(), loadLedger(), loadAudit()])
.then(function () { if (announce) toast2('已刷新');});
}
function openPage() {
document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
b.classList.toggle('active', b.dataset.tab === TAB);
});
var crumb = $('crumb');
if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>模拟理财</b>';
try { curTab = TAB;} catch (e) { /* admin.js 未加载时忽略 */}
window.scrollTo(0, 0);
var host = $('tabContent');
if (!host) return Promise.resolve();
host.innerHTML = skeleton();
bindPanels();
return refresh(false);
}
window.tabWealth1186 = openPage;

function injectNav() {
var nav = document.querySelector('.side');
if (!nav) return false;
if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
var b = document.createElement('button');
b.dataset.tab = TAB;
b.id = 'nav-' + TAB;
b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/></svg>模拟理财';
b.onclick = function () { openPage();};
var anchor = nav.querySelector('button[data-tab="lottery1183"]') ||
nav.querySelector('button[data-tab="lotteryAdmin"]') ||
nav.querySelector('button[data-tab="trade118"]') ||
nav.querySelector('button[data-tab="lottery"]');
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
if (window.__xcWealth1186Wrapped) return true;
var raw = window.switchTab;
if (typeof raw!== 'function') return false;
window.__xcWealth1186Wrapped = true;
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
