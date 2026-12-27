/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「加密竞速」页（动态注入，仿 admin/wealth1186-admin.js：
* 侧栏.side 插按钮（模拟理财之后）+ 包装 switchTab 分发 + 面包屑/激活态自理，
* 不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
* 接口契约（后端并行开发，前端按此对接，字段容错读取，未就绪友好提示、不造假）：
* GET /admin/api/arena1186/overview -> {stats,coins,events,races,config,leaderboard}
* POST /admin/api/arena1186/coin 发行/编辑币（带 id 为编辑）
* {id?,code,name,price_cents,vol_bp,supply,traits,listed}
* POST /admin/api/arena1186/coin/status {coin_id,listed,status}
* POST /admin/api/arena1186/coin/price {coin_id,price_cents}
* POST /admin/api/arena1186/random-list {count} 随机上新
* POST /admin/api/arena1186/event {title,body} 发布事件公告
* POST /admin/api/arena1186/config {key:value,...} 开关与参数
* POST /admin/api/arena1186/race 新建/编辑竞速场次
* {id?,title,desc,entry_fee_cents,capital_cents,prize_cents,starts_at,ends_at}
* 开关统一苹果式 input.sw；下架/改价/随机上新/开赛先二次确认（审计在服务端）。
* 图标：统一 SVG 线性图标 viewBox=24 stroke=1.5 round，不用 emoji。纯虚拟标注。 */
(function () {
'use strict';
if (window.__xcArena1186Admin) return;
window.__xcArena1186Admin = true;
var TAB = 'arena1186';
var B = '/admin/api/arena1186';
var DISCLAIMER = '\u3010站内行情，非真实加密资产，不构成任何投资建议\u3011';
var state = { ov: null, coins: [], events: [], races: [], config: {}, leaderboard: []};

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
return what + '接口尚未就绪（/admin/api/arena1186 新接口上线后自动可用），其余功能不受影响';
}
return msg || (what + '失败');
}
/* 统一 SVG 线性图标（viewBox24 / stroke1.5 / round） */
var ICONS = {
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6.5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
edit: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4z"/>',
plus: '<path d="M12 5v14M5 12h14"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
shuffle: '<path d="M16 3.5h5v5M4 20 21 3.5M21 16v4.5h-4.5M15 15l6 6M4 4l5 5"/>',
trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 4.4M17 6h2.5a2.5 2.5 0 0 1-2.6 4.4"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
zap: '<polygon points="13 2 4.5 13.5 11 13.5 9.5 22 19 10 12.5 10 13 2"/>',
vault: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.6"/><path d="M12 8.4v1.8M12 13.8v1.8M8.4 12h1.8M13.8 12h1.8"/>'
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
function coinListed(c) {
var v = pick(c, ['listed', 'is_listed', 'on', 'enabled'], null);
if (v!= null) return truthy(v);
return!/off|delist|down|closed|下架/.test(String(pick(c, ['status', 'state'], '')).toLowerCase());
}
function coinId(c) { return pick(c, ['id', 'coin_id', 'code']);}
function traitsText(c) {
var t = pick(c, ['traits', 'tags', 'labels'], []);
if (Array.isArray(t)) return t.join('、');
return String(t || '');
}
function bpText(bp) {
var n = num(bp); if (n == null) return '-';
return (n > 0? '+': '') + (n / 100).toFixed(2) + '%';
}

/* ---------- 总览 + 配置 ---------- */
var CFG_LABEL = {
enabled: ['加密市场总开关', '关闭后用户端不可交易（已有持仓以服务端为准）'],
arena_enabled: ['加密市场总开关', '关闭后用户端不可交易'],
buy_enabled: ['买入开关', '关闭后暂停新买入'],
sell_enabled: ['卖出开关', '关闭后暂停卖出（慎用）'],
leverage_enabled: ['杠杆开关', '关闭后暂停杠杆开仓'],
race_enabled: ['竞速开关', '关闭后暂停竞速报名/交易'],
random_list_enabled: ['随机上新开关', '允许后台一键随机上新'],
max_leverage: ['杠杆最高倍数', '如 50 = 50x'],
fee_bp: ['交易手续费（bp）', '如 10 = 0.1%'],
high_vol_bp: ['高波动门槛（bp）', '如 1500 = 波动 15% 入高波动专区'],
tick_ms: ['行情跳动间隔（毫秒）', '服务端模拟行情刷新节奏'],
min_buy_cents: ['最低买入（分）', '0 = 不限'],
max_buy_cents: ['单笔买入上限（分）', '0 = 不限'],
announce: ['用户端公告', '展示在加密市场事件区'],
announcement: ['用户端公告', '展示在加密市场事件区']
};
var SWITCH_KEYS = ['enabled', 'arena_enabled', 'buy_enabled', 'sell_enabled',
'leverage_enabled', 'race_enabled', 'random_list_enabled'];
var TEXT_KEYS = ['announce', 'announcement'];
function renderOverview(ov) {
ov = ov || {};
state.ov = ov;
state.config = (ov.config && typeof ov.config === 'object')? ov.config: {};
state.coins = arr(ov, ['coins', 'coin_list']);
state.events = arr(ov, ['events', 'announcements']);
state.races = arr(ov, ['races', 'race_list']);
state.leaderboard = arr(ov, ['leaderboard', 'rankings']);
var stats = $('a86aStats');
if (stats) {
var st = (ov.stats && typeof ov.stats === 'object')? ov.stats: ov;
var listed = state.coins.filter(coinListed).length;
stats.innerHTML = '<div class="metrics">' +
metric('在架币种', fmt(pick(st, ['listed_coins', 'coins_listed'], listed), 0),
'共 ' + fmt(pick(st, ['coins', 'coin_count'], state.coins.length), 0) + ' 个') +
metric('持仓用户', fmt(pick(st, ['users', 'holders', 'user_count']), 0), '人') +
metric('仓库总估值', money(moneyOf(st, ['vault_value', 'holdings_value', 'total_value'])), '纯虚拟') +
metric('累计成交', money(moneyOf(st, ['volume', 'total_volume', 'turnover'])), '买入+卖出') +
'</div><div class="metrics">' +
metric('杠杆仓位', fmt(pick(st, ['positions', 'position_count', 'leverages']), 0), '笔') +
metric('竞速场次', fmt(pick(st, ['races', 'race_count'], state.races.length), 0), '场') +
metric('竞速参赛', fmt(pick(st, ['race_entries', 'entries', 'participants']), 0), '人次') +
metric('事件公告', fmt(state.events.length, 0), '条') +
'</div>';
}
renderConfig();
renderCoins();
renderEvents();
renderRaces();
renderBoard();
}
function renderConfig() {
var host = $('a86aConfig');
if (!host) return;
var cfg = state.config || {};
var keys = Object.keys(cfg).filter(function (k) { return k!== 'virtual';});
var boolKeys = keys.filter(function (k) { return SWITCH_KEYS.indexOf(k) >= 0 || typeof cfg[k] === 'boolean';});
var textKeys = keys.filter(function (k) { return TEXT_KEYS.indexOf(k) >= 0;});
var numKeys = keys.filter(function (k) {
return boolKeys.indexOf(k) < 0 && textKeys.indexOf(k) < 0 && num(cfg[k])!= null;
});
if (!boolKeys.some(function (k) { return k === 'enabled' || k === 'arena_enabled';})) boolKeys.unshift('enabled');
['leverage_enabled', 'race_enabled'].forEach(function (k) {
if (boolKeys.indexOf(k) < 0) boolKeys.push(k);
});
if (!numKeys.length) numKeys = ['max_leverage', 'fee_bp', 'high_vol_bp'];
var html = '<h3>' + icon('shield') + '风险开关与参数（改完立即生效）</h3>';
html += boolKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
var on = cfg[k] === undefined? true: truthy(cfg[k]);
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
sw('', on, meta[0], ' data-a86a-cfg="' + esc(k) + '"') + '</div>';
}).join('');
html += numKeys.map(function (k) {
var meta = CFG_LABEL[k] || [k, ''];
return '<div ' + ROW + '><div style="flex:1"><b>' + esc(meta[0]) + '</b>' +
(meta[1]? '<div ' + SUB + '>' + esc(meta[1]) + '</div>': '') +
'<div ' + SUB + '>key：' + esc(k) + '</div></div>' +
'<input type="number" style="width:130px" data-a86a-cfg-num="' + esc(k) + '" value="' +
esc(cfg[k] == null? '': cfg[k]) + '">' +
'<button data-a86a-cfg-save="' + esc(k) + '">保存</button></div>';
}).join('');
host.innerHTML = html;
host.querySelectorAll('[data-a86a-cfg]').forEach(function (el) {
el.onchange = function () {
var body = {}; body[el.dataset.a86aCfg] = el.checked;
post('/config', body).then(function () {
state.config[el.dataset.a86aCfg] = el.checked;
toast2('已保存，立即生效');
}).catch(function (e) { el.checked =!el.checked; toast2(friendly(e, '配置保存'));});
};
});
host.querySelectorAll('[data-a86a-cfg-save]').forEach(function (b) {
b.onclick = function () {
var inp = host.querySelector('[data-a86a-cfg-num="' + b.dataset.a86aCfgSave + '"]');
var v = num(inp && inp.value);
if (v == null) { toast2('请输入数字'); return;}
var body = {}; body[b.dataset.a86aCfgSave] = v;
b.disabled = true;
post('/config', body).then(function () { toast2('已保存，立即生效');})
.catch(function (e) { toast2(friendly(e, '配置保存'));})
.then(function () { b.disabled = false;});
};
});
}

/* ---------- 币种管理 ---------- */
function renderCoins() {
var host = $('a86aCoins');
if (!host) return;
if (!state.coins.length) {
host.innerHTML = '<h3>' + icon('coins') + '币种管理</h3>' +
'<div class="empty-tip">暂无币种，用下方「发行新币」或「随机上新」创建（纯虚拟）。</div>';
return;
}
var rows = state.coins.map(function (c, i) {
var id = coinId(c);
var price = moneyOf(c, ['price', 'last_price']);
var vol = pick(c, ['vol_bp', 'volatility_bp'], null);
var change = pick(c, ['change_bp'], null);
return '<tr>' +
'<td ' + TD + '><b>' + esc(pick(c, ['name', 'title'], '虚拟币')) + '</b>' +
'<div ' + SUB + '>' + esc(String(pick(c, ['code', 'symbol'], '')).toUpperCase()) +
(traitsText(c)? ' · ' + esc(traitsText(c)): '') + '</div></td>' +
'<td ' + TD + '>' + money(price) +
'<div ' + SUB + '>涨跌 ' + bpText(change) + '</div></td>' +
'<td ' + TD + '>' + (vol == null? '-': (num(vol) / 100).toFixed(1) + '%') + '</td>' +
'<td ' + TD + '>' + fmt(pick(c, ['supply', 'total_supply']), 0) + '</td>' +
'<td ' + TD + '><input type="number" step="0.01" min="0" style="width:100px" ' +
'data-a86a-price-input="' + esc(id) + '" value="' + (price == null? '': price / 100) + '" aria-label="新价格（元）"> ' +
'<button data-a86a-price="' + esc(id) + '">改价</button></td>' +
'<td ' + TD + '>' + sw('', coinListed(c), '上市状态', ' data-a86a-coin-on="' + esc(id) + '"') +
'<div ' + SUB + '>' + (coinListed(c)? '在架': '已下架') + '</div></td>' +
'<td ' + TD + '><button data-a86a-edit-coin="' + i + '">' + icon('edit', 14) + '编辑</button></td></tr>';
}).join('');
host.innerHTML = '<h3>' + icon('coins') + '币种管理（上市 / 下架 / 改价）</h3>' +
tableWrap(['币种', '现价', '波动', '总供应', '改价（¥）', '上市', '操作'], rows) +
'<div ' + SUB + '>下架后用户端不可买入/开杠杆，已有持仓卖出以服务端为准；改价直接影响模拟行情，慎用。' + DISCLAIMER + '</div>';
host.querySelectorAll('[data-a86a-coin-on]').forEach(function (el) {
el.onchange = function () {
var id = el.dataset.a86aCoinOn, on = el.checked;
var coin = state.coins.filter(function (c) { return String(coinId(c)) === String(id);})[0];
var name = coin? pick(coin, ['name'], id): id;
confirm2((on? '确认上市「': '确认下架「') + name + '」？' +
(on? '': '下架后用户不可买入/开杠杆。'), { danger:!on}).then(function (ok) {
if (!ok) { el.checked =!on; return;}
post('/coin/status', {
coin_id: isNaN(+id)? id: +id, id: isNaN(+id)? id: +id,
listed: on, status: on? 'listed': 'delisted'
}).then(function () {
toast2(on? '已上市': '已下架');
loadOverview();
}).catch(function (e) { el.checked =!on; toast2(friendly(e, '上市状态'));});
});
};
});
host.querySelectorAll('[data-a86a-price]').forEach(function (b) {
b.onclick = function () {
var id = b.dataset.a86aPrice;
var inp = host.querySelector('[data-a86a-price-input="' + CSS.escape(String(id)) + '"]');
var v = num(inp && inp.value);
if (v == null || v <= 0) { toast2('请输入大于 0 的价格（元）'); return;}
confirm2('确认把该币价格改到 ¥' + v + '？模拟行情与持仓估值会立即变化。').then(function (ok) {
if (!ok) return;
b.disabled = true;
post('/coin/price', {
coin_id: isNaN(+id)? id: +id, id: isNaN(+id)? id: +id,
price_cents: Math.round(v * 100)
}).then(function () { toast2('价格已更新'); loadOverview();})
.catch(function (e) { toast2(friendly(e, '改价'));})
.then(function () { b.disabled = false;});
});
};
});
host.querySelectorAll('[data-a86a-edit-coin]').forEach(function (b) {
b.onclick = function () { fillCoinForm(state.coins[num(b.dataset.a86aEditCoin)]);};
});
}
function fillCoinForm(c) {
if (!c) return;
var set = function (id, v) { var el = $(id); if (el) el.value = v == null? '': v;};
set('a86aCoinId', coinId(c));
set('a86aCoinCode', pick(c, ['code', 'symbol'], ''));
set('a86aCoinName', pick(c, ['name', 'title'], ''));
var price = moneyOf(c, ['price', 'last_price']);
set('a86aCoinPrice', price == null? '': price / 100);
var vol = pick(c, ['vol_bp', 'volatility_bp'], null);
set('a86aCoinVol', vol == null? '': num(vol) / 100);
set('a86aCoinSupply', pick(c, ['supply', 'total_supply'], ''));
set('a86aCoinTraits', traitsText(c).replace(/、/g, ','));
var on = $('a86aCoinListed'); if (on) on.checked = coinListed(c);
var form = $('a86aCoinForm');
if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start'});
toast2('已填入编辑表单，改完点「保存币种」');
}
function clearCoinForm() {
['a86aCoinId', 'a86aCoinCode', 'a86aCoinName', 'a86aCoinPrice',
'a86aCoinVol', 'a86aCoinSupply', 'a86aCoinTraits'].forEach(function (id) {
var el = $(id); if (el) el.value = '';
});
var on = $('a86aCoinListed'); if (on) on.checked = true;
}

/* ---------- 事件公告 ---------- */
function renderEvents() {
var host = $('a86aEvents');
if (!host) return;
if (!state.events.length) {
host.innerHTML = '<div class="empty-tip">暂无事件公告，用上方表单发布第一条。</div>';
return;
}
host.innerHTML = state.events.slice(0, 20).map(function (e) {
return '<div ' + ROW + '><div style="flex:1;min-width:200px"><b>' +
esc(pick(e, ['title'], '事件公告')) + '</b>' +
'<div ' + SUB + '>' + esc(pick(e, ['body', 'content', 'text'], '')) + '</div></div>' +
'<span ' + SUB + '>' + esc(fmtTime(pick(e, ['created_at', 'at'], ''))) + '</span></div>';
}).join('');
}

/* ---------- 竞速场次 ---------- */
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
var host = $('a86aRaces');
if (!host) return;
if (!state.races.length) {
host.innerHTML = '<div class="empty-tip">暂无竞速场次，用上方表单新建一场。</div>';
return;
}
var rows = state.races.map(function (r) {
return '<tr><td ' + TD + '><b>' + esc(pick(r, ['title', 'name'], '竞速场次')) + '</b>' +
'<div ' + SUB + '>' + esc(pick(r, ['desc', 'description'], '')) + '</div></td>' +
'<td ' + TD + '>' + racePhase(r) + '</td>' +
'<td ' + TD + '>' + money(moneyOf(r, ['entry_fee', 'fee'])) + '</td>' +
'<td ' + TD + '>' + money(moneyOf(r, ['capital', 'start_capital', 'initial'])) + '</td>' +
'<td ' + TD + '>' + money(moneyOf(r, ['prize', 'prize_pool', 'pool'])) + '</td>' +
'<td ' + TD + '>' + fmt(pick(r, ['participants', 'joined', 'player_count']), 0) + '</td>' +
'<td ' + TD + '>' + esc(fmtTime(pick(r, ['starts_at', 'start_at'], ''))) +
'<div ' + SUB + '>' + esc(fmtTime(pick(r, ['ends_at', 'end_at'], ''))) + '</div></td></tr>';
}).join('');
host.innerHTML = tableWrap(['场次', '状态', '报名费', '虚拟本金', '奖池', '参赛', '开赛 / 结束'], rows);
}
function renderBoard() {
var host = $('a86aBoard');
if (!host) return;
if (!state.leaderboard.length) {
host.innerHTML = '<h3>' + icon('trophy') + '竞速排行榜</h3>' +
'<div class="empty-tip">暂无排名数据，竞速结算后自动公布。</div>';
return;
}
var rows = state.leaderboard.slice(0, 20).map(function (r, i) {
return '<tr><td ' + TD + '>' + esc(pick(r, ['rank', 'position'], i + 1)) + '</td>' +
'<td ' + TD + '><b>' + esc(pick(r, ['nickname', 'name', 'username'], '玩家')) + '</b></td>' +
'<td ' + TD + '>' + bpText(pick(r, ['return_bp', 'roi_bp'], null)) + '</td>' +
'<td ' + TD + '>' + money(moneyOf(r, ['value', 'balance', 'equity'])) + '</td>' +
'<td ' + TD + '>' + esc(pick(r, ['score', 'points'], '-')) + '</td></tr>';
}).join('');
host.innerHTML = '<h3>' + icon('trophy') + '竞速排行榜</h3>' +
tableWrap(['名次', '玩家', '收益率', '资产', '得分'], rows);
}

/* ---------- 页面骨架 ---------- */
function skeleton() {
return '<div class="panel"><h2>' + icon('coins', 20) + '加密市场 · 高波动 · 竞速' +
'<span style="font-size:11px;color:var(--sub);margin-left:8px">站内行情</span>' +
'<button id="a86aRefresh" style="float:right">' + icon('refresh', 14) + '刷新</button></h2>' +
'<div ' + SUB + '>' + DISCLAIMER + '币种、价格、竞速与奖金均为站内模拟，不对应真实加密资产。</div>' +
'<div id="a86aStats" style="margin-top:12px"><div class="empty-tip">加载总览…</div></div></div>' +

'<div class="panel" id="a86aConfig"><h3>' + icon('shield') + '风险开关与参数</h3>' +
'<div class="empty-tip">加载配置…</div></div>' +

'<div class="panel" id="a86aCoins"><h3>' + icon('coins') + '币种管理</h3>' +
'<div class="empty-tip">加载币种…</div></div>' +

'<div class="panel" id="a86aCoinForm"><h3>' + icon('plus') + '发行新币 / 编辑币种</h3>' +
'<input type="hidden" id="a86aCoinId">' +
'<div ' + ROW + '><label style="flex:1;min-width:150px">代码<input id="a86aCoinCode" placeholder="如 MOON" style="width:100%"></label>' +
'<label style="flex:2;min-width:180px">名称<input id="a86aCoinName" placeholder="如 月球币" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">发行价（¥）<input id="a86aCoinPrice" type="number" step="0.01" min="0" placeholder="1.00" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:120px">波动率（%）<input id="a86aCoinVol" type="number" step="0.1" min="0" placeholder="20" style="width:100%"></label>' +
'<label style="flex:1;min-width:150px">总供应（枚）<input id="a86aCoinSupply" type="number" min="0" placeholder="100000000" style="width:100%"></label>' +
'<label style="flex:2;min-width:200px">特性标签（逗号分隔）<input id="a86aCoinTraits" placeholder="高波动,新币" style="width:100%"></label>' +
'<label style="display:flex;align-items:center;gap:8px">发行即上市' + sw('a86aCoinListed', true, '发行即上市') + '</label></div>' +
'<div ' + ROW + '><button id="a86aSaveCoin" class="primary">' + icon('coins', 14) + '保存币种</button>' +
'<button id="a86aClearCoin">清空表单</button>' +
'<span style="flex:1"></span>' +
'<label>随机上新数量 <input id="a86aRandomCount" type="number" min="1" max="50" value="3" style="width:70px"></label>' +
'<button id="a86aRandomList">' + icon('shuffle', 14) + '随机上新</button></div>' +
'<div ' + SUB + '>随机上新由服务端生成币名/代码/价格/波动并直接上市；发行价与波动只影响站内模拟行情。</div></div>' +

'<div class="panel"><h3>' + icon('bell') + '事件公告</h3>' +
'<div ' + ROW + '><label style="flex:2;min-width:200px">标题<input id="a86aEventTitle" placeholder="如 新币上线 / 行情异动" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:240px">正文<textarea id="a86aEventBody" rows="3" placeholder="公告内容，用户端横幅 + 事件区展示，可关闭且本地记住" style="width:100%"></textarea></label></div>' +
'<div ' + ROW + '><button id="a86aSaveEvent" class="primary">' + icon('bell', 14) + '发布事件</button></div>' +
'<div id="a86aEvents"><div class="empty-tip">加载事件…</div></div></div>' +

'<div class="panel"><h3>' + icon('flag') + '竞速配置 · 新建场次</h3>' +
'<div ' + ROW + '><label style="flex:2;min-width:200px">场次名称<input id="a86aRaceTitle" placeholder="如 周末闪电竞速" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">报名费（¥）<input id="a86aRaceFee" type="number" step="0.01" min="0" placeholder="10" style="width:100%"></label>' +
'<label style="flex:1;min-width:140px">虚拟本金（¥）<input id="a86aRaceCapital" type="number" step="1" min="0" placeholder="10000" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">奖池（¥）<input id="a86aRacePrize" type="number" step="0.01" min="0" placeholder="可选" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:190px">开赛时间<input id="a86aRaceStart" type="datetime-local" style="width:100%"></label>' +
'<label style="flex:1;min-width:190px">结束时间<input id="a86aRaceEnd" type="datetime-local" style="width:100%"></label>' +
'<label style="flex:1;min-width:120px">或持续（分钟）<input id="a86aRaceDur" type="number" min="1" placeholder="60" style="width:100%"></label></div>' +
'<div ' + ROW + '><label style="flex:1;min-width:240px">规则说明<textarea id="a86aRaceDesc" rows="2" placeholder="如 限时交易，收益率最高者胜" style="width:100%"></textarea></label></div>' +
'<div ' + ROW + '><button id="a86aSaveRace" class="primary">' + icon('flag', 14) + '创建竞速场次</button></div>' +
'<div ' + SUB + '>不填开赛时间默认尽快开赛；不填结束时间可用持续分钟数推算（以服务端为准）。报名费/奖金均为虚拟金额。</div>' +
'<div id="a86aRaces" style="margin-top:10px"><div class="empty-tip">加载场次…</div></div></div>' +

'<div class="panel" id="a86aBoard"><h3>' + icon('trophy') + '竞速排行榜</h3>' +
'<div class="empty-tip">加载排名…</div></div>';
}
function bindPanels() {
function on(id, fn) { var el = $(id); if (el) el.onclick = fn;}
on('a86aRefresh', function () { loadOverview().then(function () { toast2('已刷新');});});
on('a86aClearCoin', clearCoinForm);

on('a86aSaveCoin', function () {
var id = (($('a86aCoinId') || {}).value || '').trim();
var code = (($('a86aCoinCode') || {}).value || '').trim().toUpperCase();
var name = (($('a86aCoinName') || {}).value || '').trim();
var price = yuanInput('a86aCoinPrice');
var vol = num(($('a86aCoinVol') || {}).value);
var supply = num(($('a86aCoinSupply') || {}).value);
var traitsRaw = (($('a86aCoinTraits') || {}).value || '').trim();
if (!id &&!code) { toast2('币种代码必填'); return;}
if (!id &&!name) { toast2('币种名称必填'); return;}
if (!id && (price == null || price <= 0)) { toast2('请输入发行价（元）'); return;}
var body = {
code: code || undefined,
name: name || undefined,
price_cents: price == null? undefined: price,
vol_bp: vol == null? undefined: Math.round(vol * 100),
supply: supply == null? undefined: supply,
traits: traitsRaw? traitsRaw.split(/[,，、]/).map(function (x) { return x.trim();}).filter(Boolean): undefined,
listed:!!($('a86aCoinListed') || {}).checked
};
if (id) { body.id = isNaN(+id)? id: +id; body.coin_id = body.id;}
var btn = this; btn.disabled = true;
post('/coin', body).then(function () {
toast2(id? '币种已保存': '新币已发行');
clearCoinForm();
loadOverview();
}).catch(function (e) { toast2(friendly(e, '币种保存'));})
.then(function () { btn.disabled = false;});
});

on('a86aRandomList', function () {
var count = num(($('a86aRandomCount') || {}).value) || 1;
count = Math.max(1, Math.min(50, Math.round(count)));
var btn = this;
confirm2('确认随机上新 ' + count + ' 个虚拟币并直接上市？').then(function (ok) {
if (!ok) return;
btn.disabled = true;
post('/random-list', { count: count}).then(function (r) {
toast2((r && r.msg) || ('已随机上新 ' + count + ' 个币种'));
loadOverview();
}).catch(function (e) { toast2(friendly(e, '随机上新'));})
.then(function () { btn.disabled = false;});
});
});

on('a86aSaveEvent', function () {
var title = (($('a86aEventTitle') || {}).value || '').trim();
var bodyText = (($('a86aEventBody') || {}).value || '').trim();
if (!title) { toast2('事件标题必填'); return;}
var btn = this; btn.disabled = true;
post('/event', { title: title, body: bodyText}).then(function () {
toast2('事件已发布，用户端横幅展示');
if ($('a86aEventTitle')) $('a86aEventTitle').value = '';
if ($('a86aEventBody')) $('a86aEventBody').value = '';
loadOverview();
}).catch(function (e) { toast2(friendly(e, '事件发布'));})
.then(function () { btn.disabled = false;});
});

on('a86aSaveRace', function () {
var title = (($('a86aRaceTitle') || {}).value || '').trim();
if (!title) { toast2('场次名称必填'); return;}
var startVal = (($('a86aRaceStart') || {}).value || '').trim();
var endVal = (($('a86aRaceEnd') || {}).value || '').trim();
var dur = num(($('a86aRaceDur') || {}).value);
var startsAt = startVal? new Date(startVal).getTime(): null;
var endsAt = endVal? new Date(endVal).getTime()
: (startsAt && dur? startsAt + dur * 60000: null);
if (startsAt && endsAt && endsAt <= startsAt) { toast2('结束时间须晚于开赛时间'); return;}
var body = {
title: title,
desc: (($('a86aRaceDesc') || {}).value || '').trim() || undefined,
entry_fee_cents: yuanInput('a86aRaceFee') == null? undefined: yuanInput('a86aRaceFee'),
capital_cents: yuanInput('a86aRaceCapital') == null? undefined: yuanInput('a86aRaceCapital'),
prize_cents: yuanInput('a86aRacePrize') == null? undefined: yuanInput('a86aRacePrize'),
starts_at: startsAt || undefined,
ends_at: endsAt || undefined,
duration_min: dur == null? undefined: dur
};
var btn = this;
confirm2('确认创建竞速场次「' + title + '」？创建后用户端竞速场可见。').then(function (ok) {
if (!ok) return;
btn.disabled = true;
post('/race', body).then(function () {
toast2('竞速场次已创建');
loadOverview();
}).catch(function (e) { toast2(friendly(e, '竞速创建'));})
.then(function () { btn.disabled = false;});
});
});
}
function loadOverview() {
return afetch2(B + '/overview').then(function (ov) {
renderOverview(ov);
}).catch(function (e) {
var stats = $('a86aStats');
if (stats) stats.innerHTML = '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">加密竞速总览加载失败</div>' +
'<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, '加密竞速总览')) + '</div></div>';
['a86aCoins', 'a86aEvents', 'a86aRaces', 'a86aBoard'].forEach(function (id) {
var el = $(id);
if (el) el.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '加密竞速总览')) + '</div>';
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
if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>加密竞速</b>';
try { curTab = TAB;} catch (e) { /* admin.js 未加载时忽略 */}
window.scrollTo(0, 0);
var host = $('tabContent');
if (!host) return Promise.resolve();
host.innerHTML = skeleton();
bindPanels();
return loadOverview();
}
window.tabArena1186 = openPage;

function injectNav() {
var nav = document.querySelector('.side');
if (!nav) return false;
if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
var b = document.createElement('button');
b.dataset.tab = TAB;
b.id = 'nav-' + TAB;
b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/></svg>加密竞速';
b.onclick = function () { openPage();};
var anchor = nav.querySelector('button[data-tab="wealth1186"]') ||
nav.querySelector('button[data-tab="lottery1183"]') ||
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
if (window.__xcArena1186Wrapped) return true;
var raw = window.switchTab;
if (typeof raw!== 'function') return false;
window.__xcArena1186Wrapped = true;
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
