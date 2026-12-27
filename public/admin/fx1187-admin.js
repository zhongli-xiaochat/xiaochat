/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「全球货币」页（动态注入，仿 admin/arena1186-admin.js：
* 侧栏.side 插按钮（加密竞速之后）+ 包装 switchTab 分发 + 面包屑/激活态自理，
* 不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
* 接口契约（后端并行开发，前端按此对接，字段容错读取，未就绪友好提示、不造假）：
* GET /admin/api/fx1187/state -> {currencies,pairs,races,events,config,companies,stats}
* POST /admin/api/fx1187/currency {code,spread_bp,cash_spread_bp,demand_rate_bp,listed,...}
* POST /admin/api/fx1187/rate {code,rate} 改汇率
* POST /admin/api/fx1187/event {title,body,code,shock_bp} 事件冲击
* POST /admin/api/fx1187/pair {pair,price,lev_max,listed} 货币对
* POST /admin/api/fx1187/race 新建竞速场次
* POST /admin/api/fx1187/company/override {market,code,price_cents,suspended} 公司改价/停牌
* POST /admin/api/fx1187/config {key:value,...} 开关与参数
* GET /admin/api/fx1187/audit 审计日志
* 开关统一苹果式 input.sw；下架/改汇率/停牌/开赛先二次确认（审计在服务端）。
* 图标：统一 SVG 线性图标 viewBox24 stroke1.5 round，不用 emoji。纯虚拟标注。 */
(function () {
'use strict';
if (window.__xcFx1187Admin) return;
window.__xcFx1187Admin = true;
var TAB = 'fx1187';
var B = '/admin/api/fx1187';
var DISCLAIMER = '\u3010站内行情，非真实外汇/证券交易，不构成任何投资建议\u3011';
var state = { ov: null, currencies: [], pairs: [], races: [], events: [],
config: {}, companies: {}, audit: null};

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
function rateOf(o, base) {
if (!o || typeof o!== 'object') return null;
if (o[base + '_micro']!= null) return num(o[base + '_micro']) / 1e6;
if (o[base]!= null) { var v = num(o[base]); return v!= null && v >= 10000? v / 1e6: v;}
return null;
}
function fmtRate(r) {
if (r == null) return '-';
var d = r >= 100? 3: r >= 1? 4: r >= 0.01? 5: 6;
return r.toLocaleString('zh-CN', { minimumFractionDigits: Math.min(d, 4), maximumFractionDigits: d});
}
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';}
function parseTime(t) {
if (t == null || t === '') return 0;
var n = Number(t);
if (isFinite(n) && n > 0) return n < 1e12? n * 1000: n;
var d = new Date(t).getTime();
return isFinite(d)? d: 0;
}
function fmtTime(t) {
var ms = parseTime(t); if (!ms) return t? String(t): '-';
var d = new Date(ms);
function p(x) { return String(x).padStart(2, '0');}
return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
' ' + p(d.getHours()) + ':' + p(d.getMinutes());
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
return what + '接口尚未就绪（/admin/api/fx1187 新接口上线后自动可用），其余功能不受影响';
}
return msg || (what + '失败');
}
var ICONS = {
globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
zap: '<polygon points="13 2 4.5 13.5 11 13.5 9.5 22 19 10 12.5 10 13 2"/>',
building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2.5 21h19"/><path d="M8 7h2M8 11h2M8 15h2M12.5 7h.01M12.5 11h.01M12.5 15h.01"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
plus: '<path d="M12 5v14M5 12h14"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><path d="M3.8 6h.01M3.8 12h.01M3.8 18h.01"/>',
vault: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.6"/><path d="M12 8.4v1.8M12 13.8v1.8M8.4 12h1.8M13.8 12h1.8"/>',
swap: '<path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5H17"/><path d="m17 13 3.5 3.5L17 20"/><path d="M20.5 16.5H7"/>'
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
function sw(id, on, label, dataAttrs) {
return '<input type="checkbox" class="sw"' + (id? ' id="' + id + '"': '') + ' aria-label="' + esc(label) + '"' +
(dataAttrs || '') + (on? ' checked': '') + '>';
}
function tableWrap(head, rowsHtml) {
return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">' +
'<thead><tr>' + head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>';}).join('') +
'</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
}
function listedOf(o) {
var v = pick(o, ['listed', 'is_listed', 'on', 'enabled'], null);
if (v!= null) return truthy(v);
return!/off|delist|down|closed|下架|停/.test(String(pick(o, ['status', 'state'], '')).toLowerCase());
}
function bpText(bp) {
var n = num(bp); if (n == null) return '-';
return (n > 0? '+': '') + (n / 100).toFixed(2) + '%';
}
function curCode(c) { return String(pick(c, ['code', 'currency'], '')).toUpperCase();}

/* ---------- 总览 + 配置 ---------- */
/* 与后端 CFG_DEFAULTS 一一对应；不得渲染后端不存在的开关（假开关点了没效果）。 */
var CFG_LABEL = {
enabled: ['全球货币总开关', '关闭后用户端不可兑换/交易（已有持仓以服务端为准）'],
pause_trade: ['暂停交易', '开启后暂停兑换/保证金/公司买卖等新交易'],
tick_off: ['停行情游走', '开启后汇率/股价不再自动游走（维护/测试用）'],
events_enabled: ['自动事件冲击', '开启后按间隔自动生成事件冲击'],
random_listing_enabled: ['随机上新', '开启后按间隔随机上新币种/货币对/事件'],
event_interval_sec: ['自动事件间隔（秒）', ''],
random_interval_sec: ['随机上新间隔（秒）', ''],
lev_liq_bp: ['保证金强平线（bp）', '如 8000 = 浮亏达保证金 80% 强平'],
race_bonus_bp: ['竞速奖励比例（bp）', '如 1000 = 10%'],
join_sec_default: ['竞速默认报名时长（秒）', '新建场次未填开赛时间时用'],
rate_limit_ms: ['交易限流间隔（毫秒）', '0 = 不限流'],
max_single_cents: ['单笔上限（分）', '0 = 不限（默认不限，想买多少买多少，只受余额/保证金约束）'],
vol_regime_enabled: ['波动体系开关', '分级/动态点差/冲击衰减总开关'],
vol_multiplier_bp: ['全局波动倍率（bp）', '10000 = 1 倍'],
vol_spread_link_bp: ['点差波动联动（bp）', '有效点差 = 基础点差 + 有效波动 × 此值/10000'],
vol_boost_decay_sec: ['冲击波动衰减（秒）', '事件冲击后波动增幅线性衰减时长'],
event_shock_max_bp: ['事件冲击封顶（bp）', '单次事件冲击幅度上限'],
event_shock_scale_bp: ['自动事件冲击缩放（bp）', '10000 = 1 倍，另随币种分级缩放']
};
var SWITCH_KEYS = ['enabled', 'pause_trade', 'tick_off', 'events_enabled', 'random_listing_enabled', 'vol_regime_enabled'];
var NUM_KEYS = ['max_single_cents', 'lev_liq_bp', 'race_bonus_bp', 'join_sec_default',
'rate_limit_ms', 'event_interval_sec', 'random_interval_sec',
'vol_multiplier_bp', 'vol_spread_link_bp', 'vol_boost_decay_sec', 'event_shock_max_bp', 'event_shock_scale_bp'];
function renderOverview(ov) {
ov = ov || {};
state.ov = ov;
state.config = (ov.config && typeof ov.config === 'object')? ov.config: {};
state.currencies = arr(ov, ['currencies', 'currency_list']);
state.pairs = arr(ov, ['pairs', 'pair_list']);
state.races = arr(ov, ['races', 'race_list']);
state.events = arr(ov, ['events', 'announcements']);
state.companies = (ov.companies && typeof ov.companies === 'object')? ov.companies: {};
var stats = $('f87aStats');
if (stats) {
var st = (ov.stats && typeof ov.stats === 'object')? ov.stats: ov;
var listed = state.currencies.filter(listedOf).length;
stats.innerHTML = '<div class="metrics">' +
metric('在架币种', fmt(pick(st, ['listed_currencies', 'currencies_listed'], listed), 0),
'共 ' + fmt(pick(st, ['currencies', 'currency_count'], state.currencies.length), 0) + ' 个') +
metric('货币对', fmt(pick(st, ['pairs', 'pair_count'], state.pairs.length), 0), '个') +
metric('上市公司', fmt(pick(state.companies, ['total', 'count'],
pick(st, ['companies', 'company_count'], null)), 0), '家（站内行情）') +
metric('累计兑换', money(moneyOf(st, ['exchange_volume', 'volume', 'total_volume'])), '折合 ¥') +
'</div><div class="metrics">' +
metric('保证金仓位', fmt(pick(st, ['positions', 'position_count'], null), 0), '笔') +
metric('多币种存款', money(moneyOf(st, ['deposit_total', 'deposits_value'])), '折合 ¥') +
metric('竞速场次', fmt(pick(st, ['races', 'race_count'], state.races.length), 0), '场') +
metric('事件冲击', fmt(state.events.length, 0), '条') +
'</div>';
}
renderConfig();
renderCurrencies();
renderPairs();
renderEvents();
renderRaces();
fillCurrencySelects();
}
function renderConfig() {
var host = $('f87aConfig');
if (!host) return;
var cfg = state.config || {};
var boolKeys = SWITCH_KEYS.slice();
var numKeys = NUM_KEYS.slice();
var html = '<h3>' + icon('shield') + '风险开关与参数（改完立即生效）</h3>';
html += boolKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
var on = cfg[k] === undefined? (k === 'enabled' || k === 'events_enabled'): truthy(cfg[k]);
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
sw('', on, meta[0], ' data-f87a-cfg="' + esc(k) + '"') + '</div>';
}).join('');
html += numKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
'<input type="number" style="width:130px" data-f87a-cfg-num="' + esc(k) + '" value="' +
esc(cfg[k] == null? '': cfg[k]) + '">' +
'<button data-f87a-cfg-save="' + esc(k) + '">保存</button></div>';
}).join('');
host.innerHTML = html;
host.querySelectorAll('[data-f87a-cfg]').forEach(function (el) {
el.onchange = function () {
var body = {}; body[el.dataset.f87aCfg] = el.checked;
post('/config', body).then(function () {
state.config[el.dataset.f87aCfg] = el.checked;
toast2('已保存，立即生效');
}).catch(function (e) { el.checked =!el.checked; toast2(friendly(e, '配置保存'));});
};
});
host.querySelectorAll('[data-f87a-cfg-save]').forEach(function (b) {
b.onclick = function () {
var inp = host.querySelector('[data-f87a-cfg-num="' + b.dataset.f87aCfgSave + '"]');
var v = num(inp && inp.value);
if (v == null) { toast2('请输入数字'); return;}
var body = {}; body[b.dataset.f87aCfgSave] = v;
b.disabled = true;
post('/config', body).then(function () { toast2('已保存，立即生效');})
.catch(function (e) { toast2(friendly(e, '配置保存'));})
.then(function () { b.disabled = false;});
};
});
}

/* ---------- 币种管理 ---------- */
function renderCurrencies() {
var host = $('f87aCurrencies');
if (!host) return;
if (!state.currencies.length) {
host.innerHTML = '<h3>' + icon('globe') + '币种管理</h3>' +
'<div class="empty-tip">暂无币种，用下方表单新增（纯虚拟）。</div>';
return;
}
var rows = state.currencies.map(function (c) {
var code = curCode(c);
var rate = rateOf(c, 'rate');
function pctInput(attr, bp) {
return '<input type="number" step="0.01" min="0" style="width:76px" data-f87a-' + attr + '="' +
esc(code) + '" value="' + (bp == null? '': num(bp) / 100) + '" aria-label="' + attr + '（%）">';
}
return '<tr>' +
'<td ' + TD + '><b>' + esc(pick(c, ['symbol'], '')) + ' ' + esc(pick(c, ['name', 'title'], code)) + '</b>' +
'<div ' + SUB + '>' + esc(code) + ' · 涨跌 ' + bpText(pick(c, ['change_bp'], null)) + '</div></td>' +
'<td ' + TD + '><input type="number" step="any" min="0" style="width:104px" data-f87a-rate="' +
esc(code) + '" value="' + (rate == null? '': rate) + '" aria-label="汇率（1 单位兑 ¥）"> ' +
'<button data-f87a-rate-save="' + esc(code) + '">改汇率</button>' +
'<div ' + SUB + '>现 ' + fmtRate(rate) + '</div></td>' +
'<td ' + TD + '>' + pctInput('spread', pick(c, ['spread_bp'], null)) + '</td>' +
'<td ' + TD + '>' + pctInput('cash-spread', pick(c, ['cash_spread_bp'], null)) + '</td>' +
'<td ' + TD + '>' + pctInput('demand', pick(c, ['demand_rate_bp'], null)) + '</td>' +
'<td ' + TD + '><select data-f87a-vol-tier="' + esc(code) + '" aria-label="波动分级">' +
['calm', 'normal', 'volatile', 'extreme'].map(function (t) {
var lbl = { calm: '平稳', normal: '常规', volatile: '高波动', extreme: '极端' }[t];
return '<option value="' + t + '"' + (c.vol_tier === t ? ' selected' : '') + '>' + lbl + '</option>';
}).join('') + '</select><div ' + SUB + '>有效波动 ' + (c.effective_vol_bp == null ? '-' : (c.effective_vol_bp / 100).toFixed(2) + '%') +
' · 有效点差 ' + (c.effective_spread_bp == null ? '-' : (c.effective_spread_bp / 100).toFixed(2) + '%') + '</div>' +
'<label style="display:flex;align-items:center;gap:6px">冻结游走' + sw('', !!c.tick_frozen, '冻结游走', ' data-f87a-tick-frozen="' + esc(code) + '"') + '</label></td>' +
'<td ' + TD + '><button data-f87a-cur-save="' + esc(code) + '">保存点差/利率</button></td>' +
'<td ' + TD + '>' + sw('', listedOf(c), '上架状态', ' data-f87a-cur-on="' + esc(code) + '"') +
'<div ' + SUB + '>' + (listedOf(c)? '在架': '已下架') + '</div></td></tr>';
}).join('');
host.innerHTML = '<h3>' + icon('globe') + '币种管理（改汇率 / 点差 / 活期利率 / 上下架）</h3>' +
tableWrap(['币种', '汇率（1 单位兑 ¥）', '现汇点差%', '现钞点差%', '活期年化%', '波动分级/干预', '保存', '上架'], rows) +
'<div ' + SUB + '>改汇率直接影响模拟行情、兑换与资产估值，慎用；下架后用户不可兑换/存款该币种，已有余额以服务端为准。' + DISCLAIMER + '</div>';
host.querySelectorAll('[data-f87a-cur-on]').forEach(function (el) {
el.onchange = function () {
var code = el.dataset.f87aCurOn, on = el.checked;
confirm2((on? '确认上架「': '确认下架「') + code + '」？' +
(on? '': '下架后用户不可兑换/存款该币种。'), { danger:!on}).then(function (ok) {
if (!ok) { el.checked =!on; return;}
post('/currency', { code: code, listed: on}).then(function () {
toast2(on? '已上架': '已下架');
loadState();
}).catch(function (e) { el.checked =!on; toast2(friendly(e, '上架状态'));});
});
};
});
host.querySelectorAll('[data-f87a-rate-save]').forEach(function (b) {
b.onclick = function () {
var code = b.dataset.f87aRateSave;
var inp = host.querySelector('[data-f87a-rate="' + CSS.escape(code) + '"]');
var v = num(inp && inp.value);
if (v == null || v <= 0) { toast2('请输入大于 0 的汇率'); return;}
confirm2('确认把 ' + code + ' 汇率改到 1 ' + code + ' = ¥' + v + '？模拟行情与资产估值会立即变化。')
.then(function (ok) {
if (!ok) return;
b.disabled = true;
post('/rate', { code: code, rate: v}).then(function () {
toast2('汇率已更新'); loadState();
}).catch(function (e) { toast2(friendly(e, '改汇率'));})
.then(function () { b.disabled = false;});
});
};
});
host.querySelectorAll('[data-f87a-vol-tier]').forEach(function (el) {
el.onchange = function () {
post('/volatility', { code: el.dataset.f87aVolTier, tier: el.value })
.then(function () { toast2('波动分级已保存'); loadState(); })
.catch(function (e) { toast2(friendly(e, '波动分级')); loadState(); });
};
});
host.querySelectorAll('[data-f87a-tick-frozen]').forEach(function (el) {
el.onchange = function () {
post('/intervention', { code: el.dataset.f87aTickFrozen, action: el.checked ? 'freeze' : 'unfreeze' })
.then(function () { toast2(el.checked ? '已冻结游走' : '已恢复游走'); loadState(); })
.catch(function (e) { el.checked = !el.checked; toast2(friendly(e, '干预')); });
};
});
host.querySelectorAll('[data-f87a-cur-save]').forEach(function (b) {
b.onclick = function () {
var code = b.dataset.f87aCurSave;
function bpOf(attr) {
var inp = host.querySelector('[data-f87a-' + attr + '="' + CSS.escape(code) + '"]');
var v = num(inp && inp.value);
return v == null? undefined: Math.round(v * 100);
}
b.disabled = true;
post('/currency', {
code: code,
spread_bp: bpOf('spread'),
cash_spread_bp: bpOf('cash-spread'),
demand_rate_bp: bpOf('demand')
}).then(function () { toast2('点差/利率已保存'); loadState();})
.catch(function (e) { toast2(friendly(e, '币种保存'));})
.then(function () { b.disabled = false;});
};
});
}
function fillCurrencySelects() {
var sel = $('f87aEventCode');
if (!sel) return;
var cur = sel.value;
sel.innerHTML = '<option value="">全部币种 / 全市场</option>' + state.currencies.map(function (c) {
return '<option value="' + esc(curCode(c)) + '">' + esc(pick(c, ['name'], '')) + ' ' + esc(curCode(c)) + '</option>';
}).join('');
if (cur) sel.value = cur;
}

/* ---------- 货币对 ---------- */
function renderPairs() {
var host = $('f87aPairs');
if (!host) return;
if (!state.pairs.length) {
host.innerHTML = '<div class="empty-tip">暂无货币对，用上方表单新建。</div>';
return;
}
var rows = state.pairs.map(function (p) {
var pair = String(pick(p, ['pair', 'symbol', 'code'], '')).toUpperCase();
return '<tr><td ' + TD + '><b>' + esc(pair) + '</b></td>' +
'<td ' + TD + '>' + fmtRate(rateOf(p, 'price')!= null? rateOf(p, 'price'): rateOf(p, 'rate')) +
'<div ' + SUB + '>涨跌 ' + bpText(pick(p, ['change_bp'], null)) + '</div></td>' +
'<td ' + TD + '>' + esc(pick(p, ['lev_max', 'max_lev', 'leverage_max'], '-')) + 'x</td>' +
'<td ' + TD + '>' + sw('', listedOf(p), '交易状态', ' data-f87a-pair-on="' + esc(pair) + '"') +
'<div ' + SUB + '>' + (listedOf(p)? '交易中': '已停牌') + '</div></td>' +
'<td ' + TD + '><button data-f87a-pair-edit="' + esc(pair) + '">编辑</button></td></tr>';
}).join('');
host.innerHTML = tableWrap(['货币对', '现价', '最高杠杆', '交易', '操作'], rows);
host.querySelectorAll('[data-f87a-pair-on]').forEach(function (el) {
el.onchange = function () {
var pair = el.dataset.f87aPairOn, on = el.checked;
confirm2((on? '确认恢复「': '确认停牌「') + pair + '」？', { danger:!on}).then(function (ok) {
if (!ok) { el.checked =!on; return;}
post('/pair', { pair: pair, enabled: on}).then(function () {
toast2(on? '已恢复交易': '已停牌'); loadState();
}).catch(function (e) { el.checked =!on; toast2(friendly(e, '货币对状态'));});
});
};
});
host.querySelectorAll('[data-f87a-pair-edit]').forEach(function (b) {
b.onclick = function () {
var pair = b.dataset.f87aPairEdit;
var p = state.pairs.filter(function (x) {
return String(pick(x, ['pair', 'symbol', 'code'], '')).toUpperCase() === pair;
})[0];
if (!p) return;
var set = function (id, v) { var el = $(id); if (el) el.value = v == null? '': v;};
set('f87aPairName', pair);
var price = rateOf(p, 'price')!= null? rateOf(p, 'price'): rateOf(p, 'rate');
set('f87aPairLev', pick(p, ['lev_max', 'max_lev', 'leverage_max'], ''));
var on = $('f87aPairListed'); if (on) on.checked = listedOf(p);
var form = $('f87aPairForm');
if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start'});
toast2('已填入编辑表单，改完点「保存货币对」');
};
});
}

/* ---------- 事件冲击 ---------- */
function renderEvents() {
var host = $('f87aEvents');
if (!host) return;
if (!state.events.length) {
host.innerHTML = '<div class="empty-tip">暂无事件，用上方表单发布第一条冲击。</div>';
return;
}
host.innerHTML = state.events.slice(0, 20).map(function (e) {
return '<div ' + ROW + '><div style="flex:1;min-width:200px"><b>' +
esc(pick(e, ['title'], '事件冲击')) + '</b>' +
'<div ' + SUB + '>' + esc(pick(e, ['body', 'content', 'text'], '')) +
(pick(e, ['code', 'currency'], '')? ' · 目标 ' + esc(pick(e, ['code', 'currency'], '')): '') +
(pick(e, ['shock_bp'], null)!= null? ' · 冲击 ' + bpText(e.shock_bp): '') + '</div></div>' +
'<span ' + SUB + '>' + esc(fmtTime(pick(e, ['created_at', 'at'], ''))) + '</span></div>';
}).join('');
}

/* ---------- 竞速 ---------- */
function racePhase(r) {
var st = String(pick(r, ['status', 'state', 'phase'], '')).toLowerCase();
var ends = parseTime(pick(r, ['ends_at', 'end_at'], ''));
var starts = parseTime(pick(r, ['starts_at', 'start_at'], ''));
var now = Date.now();
if (/done|finished|ended|closed|settled|已结束/.test(st) || (ends && ends <= now)) return '已结束';
if (/live|running|started|进行/.test(st) || (starts && starts <= now)) return '进行中';
return '报名中';
}
function renderRaces() {
var host = $('f87aRaces');
if (!host) return;
if (!state.races.length) {
host.innerHTML = '<div class="empty-tip">暂无竞速场次，用上方表单新建一场。</div>';
return;
}
var rows = state.races.map(function (r) {
return '<tr><td ' + TD + '><b>' + esc(pick(r, ['pair', 'symbol'], '外汇竞速')) +
(pick(r, ['minutes'], null) != null ? ' · ' + esc(r.minutes) + '分钟' : '') + '</b></td>' +
'<td ' + TD + '>' + racePhase(r) + '</td>' +
'<td ' + TD + '>' + money(moneyOf(r, ['entry', 'entry_fee', 'fee'])) + '</td>' +
'<td ' + TD + '>' + fmt(pick(r, ['entry_count', 'participants', 'joined', 'player_count'], 0), 0) + '</td>' +
'<td ' + TD + '>' + esc(fmtTime(pick(r, ['starts_at', 'start_at'], ''))) +
'<div ' + SUB + '>' + esc(fmtTime(pick(r, ['ends_at', 'end_at'], ''))) + '</div></td></tr>';
}).join('');
host.innerHTML = tableWrap(['场次', '状态', '报名费', '参赛', '开赛 / 结束'], rows);
}

/* ---------- 审计 ---------- */
function renderAudit() {
var host = $('f87aAudit');
if (!host) return;
if (state.audit == null) {
host.innerHTML = '<div class="empty-tip">点「刷新审计」加载最近操作记录。</div>';
return;
}
if (!state.audit.length) {
host.innerHTML = '<div class="empty-tip">暂无审计记录。</div>';
return;
}
var rows = state.audit.slice(0, 50).map(function (a) {
var detail = pick(a, ['detail', 'desc', 'message', 'note'], '');
if (detail && typeof detail === 'object') detail = JSON.stringify(detail);
return '<tr><td ' + TD + '>' + esc(fmtTime(pick(a, ['created_at', 'at', 'time'], ''))) + '</td>' +
'<td ' + TD + '>' + esc(pick(a, ['actor', 'admin', 'operator', 'username'], '-')) + '</td>' +
'<td ' + TD + '><b>' + esc(pick(a, ['action', 'type', 'event'], '-')) + '</b></td>' +
'<td style="padding:6px;border-top:1px solid var(--border,#e3e6ec);word-break:break-all">' +
esc(detail || pick(a, ['target', 'code', 'pair'], '')) + '</td></tr>';
}).join('');
host.innerHTML = tableWrap(['时间', '操作人', '动作', '详情'], rows);
}
function loadAudit() {
return afetch2(B + '/audit').then(function (d) {
state.audit = arr(d, ['audit', 'logs', 'items', 'rows']);
renderAudit();
}).catch(function (e) {
var host = $('f87aAudit');
if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '审计日志')) + '</div>';
});
}

/* ---------- 页面骨架 ---------- */
function skeleton() {
return '<div class="panel"><h2>' + icon('globe', 20) + '全球货币 · 上市公司' +
'<span style="font-size:11px;color:var(--sub);margin-left:8px">站内行情</span>' +
'<button id="f87aRefresh" style="float:right">' + icon('refresh', 14) + '刷新</button></h2>' +
'<div ' + SUB + '>' + DISCLAIMER + '币种、汇率、货币对、上市公司与竞速均为站内模拟，不对应真实外汇/证券市场。</div>' +
'<div id="f87aStats" style="margin-top:12px"><div class="empty-tip">加载总览…</div></div></div>' +

'<div class="panel" id="f87aConfig"><h3>' + icon('shield') + '风险开关与参数</h3>' +
'<div class="empty-tip">加载配置…</div></div>' +

'<div class="panel" id="f87aCurrencies"><h3>' + icon('globe') + '币种管理</h3>' +
'<div class="empty-tip">加载币种…</div></div>' +

'<div class="panel"><h3>' + icon('plus') + '新增币种</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:120px">代码<input id="f87aCurCode" placeholder="如 USD" style="width:100%"></label>' +
'<label style="flex:2;min-width:160px">名称<input id="f87aCurName" placeholder="如 美元" style="width:100%"></label>' +
'<label style="flex:1;min-width:90px">符号<input id="f87aCurSymbol" placeholder="如 $" style="width:100%"></label>' +
'<label style="flex:1;min-width:110px">品牌色<input id="f87aCurColor" type="color" value="#4668cf" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:140px">汇率（1 单位兑 ¥）<input id="f87aCurRate" type="number" step="any" min="0" placeholder="7.20" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">现汇点差%<input id="f87aCurSpread" type="number" step="0.01" min="0" placeholder="0.30" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">现钞点差%<input id="f87aCurCashSpread" type="number" step="0.01" min="0" placeholder="0.80" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">活期年化%<input id="f87aCurDemand" type="number" step="0.01" min="0" placeholder="2.00" style="width:100%"></label>' +
'<label style="display:flex;align-items:center;gap:8px">新增即上架' + sw('f87aCurListed', true, '新增即上架') + '</label></div>' +
'<div ' + ROW + '><button id="f87aSaveCurrency" class="primary">' + icon('globe', 14) + '保存币种</button></div>' +
'<div ' + SUB + '>符号用真实货币符号（¥ $ € £ 等），品牌色用于用户端圆形徽标；汇率只影响站内模拟行情。</div></div>' +

'<div class="panel"><h3>' + icon('zap') + '事件冲击</h3>' +
'<div ' + ROW + '><label style="flex:2;min-width:200px">标题<input id="f87aEventTitle" placeholder="如 美联储鹰派表态，美元走强" style="width:100%"></label>' +
'<label style="flex:1;min-width:170px">目标币种<select id="f87aEventCode" style="width:100%">' +
'<option value="">全部币种 / 全市场</option></select></label>' +
'<label style="flex:1;min-width:140px">冲击幅度%（可负）<input id="f87aEventShock" type="number" step="0.1" placeholder="如 1.5 或 -2" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:240px">正文<textarea id="f87aEventBody" rows="3" placeholder="冲击说明，用户端横幅 + 事件区展示，可关闭且本地记住" style="width:100%"></textarea></label></div>' +
'<div ' + ROW + '><button id="f87aSaveEvent" class="primary">' + icon('zap', 14) + '发布事件冲击</button></div>' +
'<div id="f87aEvents"><div class="empty-tip">加载事件…</div></div></div>' +

'<div class="panel" id="f87aPairForm"><h3>' + icon('swap') + '货币对管理</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:150px">货币对<input id="f87aPairName" placeholder="如 USD/JPY（USDJPY 亦可）" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">最高杠杆（1-5）<input id="f87aPairLev" type="number" min="1" max="5" placeholder="5" style="width:100%"></label>' +
'<label style="display:flex;align-items:center;gap:8px">可交易' + sw('f87aPairListed', true, '可交易') + '</label></div>' +
'<div ' + ROW + '><button id="f87aSavePair" class="primary">' + icon('swap', 14) + '保存货币对</button></div>' +
'<div id="f87aPairs" style="margin-top:10px"><div class="empty-tip">加载货币对…</div></div></div>' +

'<div class="panel"><h3>' + icon('building') + '上市公司改价 / 停牌</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:150px">市场<input id="f87aCoMarket" placeholder="如 SSE / HKEX / US（HK 亦可）" style="width:100%"></label>' +
'<label style="flex:1;min-width:150px">公司代码<input id="f87aCoCode" placeholder="如 600000 / AAPL" style="width:100%"></label>' +
'<label style="flex:1;min-width:140px">新股价（¥，可空）<input id="f87aCoPrice" type="number" step="0.01" min="0" placeholder="不改价留空" style="width:100%"></label>' +
'<label style="display:flex;align-items:center;gap:8px">停牌' + sw('f87aCoSuspended', false, '停牌') + '</label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:240px">备注<input id="f87aCoNote" placeholder="如 重大事项停牌 / 价格修正（记入审计）" style="width:100%"></label></div>' +
'<div ' + ROW + '><button id="f87aSaveCompany" class="primary">' + icon('building', 14) + '保存改价/停牌</button></div>' +
'<div ' + SUB + '>市场代码与用户端上市公司分类一致（上交所/深交所/北交所/港股/美股/欧洲以服务端下发为准）；改价直接影响模拟股价与持仓估值，停牌后用户不可买入。' + DISCLAIMER + '</div></div>' +

'<div class="panel"><h3>' + icon('flag') + '竞速配置 · 新建场次</h3>' +
'<div ' + ROW + '><label style="flex:1;min-width:140px">货币对<input id="f87aRacePair" placeholder="如 EUR/USD（可空=USD/CNY）" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">报名费（¥）<input id="f87aRaceFee" type="number" step="0.01" min="0" placeholder="10" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">时长<select id="f87aRaceDur" style="width:100%">' +
'<option value="3">3 分钟</option><option value="5" selected>5 分钟</option><option value="10">10 分钟</option></select></label>' +
'<label style="flex:1;min-width:140px">报名窗口（分钟）<input id="f87aRaceJoin" type="number" min="0" placeholder="1" style="width:100%"></label></div>' +
'<div ' + ROW + '><button id="f87aSaveRace" class="primary">' + icon('flag', 14) + '创建竞速场次</button></div>' +
'<div ' + SUB + '>报名窗口结束后自动开赛；参赛本金为报名费隔离资金，奖励按上方 race_bonus_bp。报名费/奖励均为虚拟金额。</div>' +
'<div id="f87aRaces" style="margin-top:10px"><div class="empty-tip">加载场次…</div></div></div>' +

'<div class="panel"><h3>' + icon('list') + '审计日志' +
'<button id="f87aAuditRefresh" style="float:right">' + icon('refresh', 14) + '刷新审计</button></h3>' +
'<div id="f87aAudit"><div class="empty-tip">加载审计…</div></div></div>';
}
function bindPanels() {
function on(id, fn) { var el = $(id); if (el) el.onclick = fn; }
on('f87aRefresh', function () {
loadState().then(function () { toast2('已刷新'); });
loadAudit();
});
on('f87aAuditRefresh', function () { loadAudit().then(function () { toast2('审计已刷新'); }); });

on('f87aSaveCurrency', function () {
var code = (($('f87aCurCode') || {}).value || '').trim().toUpperCase();
var name = (($('f87aCurName') || {}).value || '').trim();
if (!code) { toast2('币种代码必填'); return; }
if (!name) { toast2('币种名称必填'); return; }
function bpOf(id) {
var v = num(($(id) || {}).value);
return v == null ? undefined : Math.round(v * 100);
}
var rate = num(($('f87aCurRate') || {}).value);
var body = {
code: code, name: name,
symbol: (($('f87aCurSymbol') || {}).value || '').trim() || undefined,
color: (($('f87aCurColor') || {}).value || '').trim() || undefined,
rate: rate == null ? undefined : rate,
spread_bp: bpOf('f87aCurSpread'),
cash_spread_bp: bpOf('f87aCurCashSpread'),
demand_rate_bp: bpOf('f87aCurDemand'),
listed: !!($('f87aCurListed') || {}).checked
};
var btn = this; btn.disabled = true;
post('/currency', body).then(function () {
toast2('币种已保存');
loadState();
}).catch(function (e) { toast2(friendly(e, '币种保存')); })
.then(function () { btn.disabled = false; });
});

on('f87aSaveEvent', function () {
var title = (($('f87aEventTitle') || {}).value || '').trim();
if (!title) { toast2('事件标题必填'); return; }
var shock = num(($('f87aEventShock') || {}).value);
var body = {
title: title,
body: (($('f87aEventBody') || {}).value || '').trim(),
code: (($('f87aEventCode') || {}).value || '').trim() || undefined,
shock_bp: shock == null ? undefined : Math.round(shock * 100)
};
var btn = this;
confirm2('确认发布事件冲击「' + title + '」？' +
(shock == null ? '' : '目标汇率将冲击 ' + shock + '%，') + '用户端横幅展示。')
.then(function (ok) {
if (!ok) return;
btn.disabled = true;
post('/event', body).then(function () {
toast2('事件已发布，用户端横幅展示');
if ($('f87aEventTitle')) $('f87aEventTitle').value = '';
if ($('f87aEventBody')) $('f87aEventBody').value = '';
if ($('f87aEventShock')) $('f87aEventShock').value = '';
loadState();
}).catch(function (e) { toast2(friendly(e, '事件发布')); })
.then(function () { btn.disabled = false; });
});
});

on('f87aSavePair', function () {
var pair = (($('f87aPairName') || {}).value || '').trim().toUpperCase();
if (!pair) { toast2('货币对必填'); return; }
var lev = num(($('f87aPairLev') || {}).value);
var body = {
pair: pair,
lev_max: lev == null ? undefined : Math.round(lev),
enabled: !!($('f87aPairListed') || {}).checked
};
var btn = this; btn.disabled = true;
post('/pair', body).then(function () {
toast2('货币对已保存');
loadState();
}).catch(function (e) { toast2(friendly(e, '货币对保存')); })
.then(function () { btn.disabled = false; });
});

on('f87aSaveCompany', function () {
var market = (($('f87aCoMarket') || {}).value || '').trim();
var code = (($('f87aCoCode') || {}).value || '').trim();
if (!market || !code) { toast2('市场与公司代码必填'); return; }
var priceCents = yuanInput('f87aCoPrice');
var suspended = !!($('f87aCoSuspended') || {}).checked;
var body = {
market: market, code: code,
price_cents: priceCents == null ? undefined : priceCents,
suspended: suspended, halted: suspended,
note: (($('f87aCoNote') || {}).value || '').trim() || undefined
};
var btn = this;
confirm2('确认对 ' + market + ' ' + code + ' 执行' +
(priceCents == null ? '' : '改价 ¥' + (priceCents / 100) + '、') +
(suspended ? '停牌' : '复牌') + '？模拟股价与持仓估值会立即变化。',
{ danger: suspended }).then(function (ok) {
if (!ok) return;
btn.disabled = true;
post('/company/override', body).then(function () {
toast2('公司改价/停牌已保存');
loadAudit();
}).catch(function (e) { toast2(friendly(e, '公司改价/停牌')); })
.then(function () { btn.disabled = false; });
});
});

on('f87aSaveRace', function () {
var fee = yuanInput('f87aRaceFee');
if (fee == null || fee <= 0) { toast2('报名费必填且大于 0'); return; }
var dur = num(($('f87aRaceDur') || {}).value);
if ([3, 5, 10].indexOf(dur) < 0) { toast2('竞速时长只支持 3/5/10 分钟'); return; }
var joinMin = num(($('f87aRaceJoin') || {}).value);
var body = {
pair: (($('f87aRacePair') || {}).value || '').trim().toUpperCase() || undefined,
entry_cents: fee,
minutes: dur,
join_sec: joinMin == null ? undefined : Math.max(0, Math.round(joinMin * 60))
};
var btn = this;
confirm2('确认创建 ' + dur + ' 分钟竞速场次（报名费 ¥' + (fee / 100) + '）？创建后用户端竞速标签可见。').then(function (ok) {
if (!ok) return;
btn.disabled = true;
post('/race', body).then(function () {
toast2('竞速场次已创建');
loadState();
}).catch(function (e) { toast2(friendly(e, '竞速创建')); })
.then(function () { btn.disabled = false; });
});
});
}
function loadState() {
return afetch2(B + '/state').then(function (ov) {
renderOverview(ov);
}).catch(function (e) {
var stats = $('f87aStats');
if (stats) stats.innerHTML = '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">全球货币总览加载失败</div>' +
'<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, '全球货币总览')) + '</div></div>';
['f87aCurrencies', 'f87aEvents', 'f87aPairs', 'f87aRaces'].forEach(function (id) {
var el = $(id);
if (el) el.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '全球货币总览')) + '</div>';
});
/* 接口未就绪时风险开关仍可操作（提交时再报未就绪） */
renderConfig();
});
}
function openPage() {
document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
b.classList.toggle('active', b.dataset.tab === TAB);
});
var crumb = $('crumb');
if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>全球货币</b>';
try { curTab = TAB; } catch (e) { /* admin.js 未加载时忽略 */ }
window.scrollTo(0, 0);
var host = $('tabContent');
if (!host) return Promise.resolve();
host.innerHTML = skeleton();
bindPanels();
loadAudit();
return loadState();
}
window.tabFx1187 = openPage;

function injectNav() {
var nav = document.querySelector('.side');
if (!nav) return false;
if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
var b = document.createElement('button');
b.dataset.tab = TAB;
b.id = 'nav-' + TAB;
b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>全球货币';
b.onclick = function () { openPage(); };
var anchor = nav.querySelector('button[data-tab="arena1186"]') ||
nav.querySelector('button[data-tab="wealth1186"]') ||
nav.querySelector('button[data-tab="lottery1183"]') ||
nav.querySelector('button[data-tab="trade118"]');
if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
else if (anchor) nav.appendChild(b);
else {
var who = nav.querySelector('.who');
if (who) nav.insertBefore(b, who); else nav.appendChild(b);
}
}
if (window.TAB_PERM) window.TAB_PERM[TAB] = 'wallet';
if (typeof window.applyPermVisibility === 'function') {
try { window.applyPermVisibility(); } catch (e) {}
}
return true;
}
function wrapSwitchTab() {
if (window.__xcFx1187Wrapped) return true;
var raw = window.switchTab;
if (typeof raw !== 'function') return false;
window.__xcFx1187Wrapped = true;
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
