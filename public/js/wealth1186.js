/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* wealth1186 模拟理财中心全屏页（仅娱乐模拟，非真实金融产品）
* 入口：window.openWealth1186()（发现页「虚拟金融（演示）」组「模拟理财中心」）
* 样式：/css/wealth1186.css（未引入时自动注入）
* 鉴权：localStorage xc_token，每次请求现取，Bearer 头仿 lottery1183.js api()。
* 验密：申购优先复用全局支付盘 window.pinPadAsk（app.js PinPad，6 位数字盘），
* 不可用时回退本页确认弹窗内支付密码输入框（仿 lottery1183 confirmSheet）。
* 接口契约（后端并行开发，字段容错读取，未就绪友好提示、不造假数据）：
* GET /api/wealth1186/state -> {wallet_cents,demand_cents,fixed_cents,
* yesterday_cents,total_interest_cents,products:[...],holdings:[...]}
* POST /api/wealth1186/subscribe {product_id,amount_cents,pay_password,idem_key}
* POST /api/wealth1186/redeem {holding_id}
* GET /api/wealth1186/ledger
* 金额 *_cents 按分读，裸字段按元读；利率 rate_bp 按基点读（100bp=1%），
* 裸 rate/annual_rate 按百分数读。预估收益仅前端试算，以服务端结算为准。
* 图标：统一 SVG 线性图标 viewBox=24 stroke=1.5 round，不用 emoji。 */
(() => {
'use strict';
if (window.__xcWealth1186) return;
window.__xcWealth1186 = true;

const B = '/api/wealth1186';
const DISCLAIMER = '\u3010仅娱乐模拟，非真实金融产品，不构成任何投资建议\u3011';
const VIEWS = [['home', '理财首页', 'chart'], ['holdings', '我的持仓', 'layers'], ['ledger', '交易记录', 'list']];

const S = {
root: null, view: 'home', busy: false, seq: 0,
state: null, products: [], holdings: [], ledger: null,
prodFilter: 'all', holdFilter: 'all', ledgerFilter: 'all',
detailId: null, amountYuan: '', pendingIdem: null,
};

/* ---------- 工具 ---------- */
const esc = s => String(s == null? '': s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = v => { const n = Number(v); return Number.isFinite(n)? n: 0;};
const pick = (o, keys, dflt) => { for (const k of keys) if (o && o[k]!== undefined && o[k]!== null && o[k]!== '') return o[k]; return dflt;};
const asList = d => Array.isArray(d)? d
: (d && (d.items || d.list || d.rows || d.ledger || d.holdings || d.products || d.data)) || [];
const idem = () => 'w86-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
const pad2 = n => String(n).padStart(2, '0');
function fmtMoney(cents){var v=num(cents)/100,a=Math.abs(v),s=v<0?'-':'';if(a>=1e12)return s+'¥'+(a/1e12).toFixed(2)+'万亿';if(a>=1e8)return s+'¥'+(a/1e8).toFixed(2)+'亿';if(a>=1e6)return s+'¥'+(a/1e4).toFixed(1)+'万';return s+'¥'+a.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});}
function centsOf(o, base) {
if (!o || typeof o!== 'object') return null;
if (o[base + '_cents']!= null) return num(o[base + '_cents']);
if (o[base]!= null) return Math.round(num(o[base]) * 100);
return null;
}
function moneyOf(o, bases) {
for (const b of bases) { const c = centsOf(o, b); if (c!= null) return c;}
return null;
}
const fmtCents = c => c == null? '--': fmtMoney(c);
/* 利率归一为百分数：rate_bp 基点优先；裸 rate>1 按百分数、0<rate<=1 按小数 */
function ratePctOf(o, bpKeys, bareKeys) {
for (const k of bpKeys) if (o && o[k]!= null && o[k]!== '') return num(o[k]) / 100;
for (const k of bareKeys) if (o && o[k]!= null && o[k]!== '') {
const v = num(o[k]); return v > 0 && v <= 1? v * 100: v;
}
return null;
}
const fmtRate = p => p == null? '--': (Math.round(p * 100) / 100).toString().replace(/\.?0+$/, '') + '%';
function parseTime(t) {
if (t == null || t === '') return 0;
const n = Number(t);
if (Number.isFinite(n) && n > 0) return n < 1e12? n * 1000: n;
const d = new Date(t).getTime();
return Number.isFinite(d)? d: 0;
}
function fmtTime(t, withYear) {
const ms = parseTime(t); if (!ms) return t? String(t): '';
const d = new Date(ms);
return (withYear? d.getFullYear() + '-': '') + `${d.getMonth() + 1}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function fmtDate(t) {
const ms = parseTime(t); if (!ms) return t? String(t): '-';
const d = new Date(ms);
return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
const truthy = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'yes' || v === 'on';

/* ---------- 统一 SVG 线性图标（viewBox24 / stroke1.5 / round） ---------- */
const ICONS = {
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
layers: '<polygon points="12 3 21 8 12 13 3 8"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
list: '<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
chevR: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
unlock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 7.8-1.2"/><path d="M12 15v2.5"/>',
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
piggy: '<path d="M5 12a7 6 0 1 1 14 0 7 6 0 0 1-14 0z"/><circle cx="9" cy="11" r=".6" fill="currentColor" stroke="none"/><path d="M18.5 10.5c.8-.3 1.6.2 1.8 1"/>',
trendUp: '<polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/>',
arrowDown: '<path d="M12 4v13M6.5 12.5 12 18l5.5-5.5"/><path d="M4 21h16"/>',
arrowUp: '<path d="M12 17V4M6.5 9.5 12 4l5.5 5.5"/><path d="M4 21h16"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
receipt: '<path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z"/><path d="M9 8h6M9 12h6"/>',
bank: '<line x1="3" y1="21" x2="21" y2="21"/><path d="M5.5 21v-8M10 21v-8M14 21v-8M18.5 21v-8"/><polygon points="12 3 20.5 8.5 3.5 8.5"/>',
spark: '<path d="M12 3.5 13.8 8.7 19 10.5l-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z"/>',
};
const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

let toastTimer = 0;
function toast(msg) {
if (!S.root) { try { window.toast && window.toast(msg);} catch {} return;}
let el = S.root.querySelector('.w86-toast');
if (!el) { el = document.createElement('div'); el.className = 'w86-toast'; S.root.appendChild(el);}
el.textContent = msg; el.style.display = '';
clearTimeout(toastTimer);
toastTimer = setTimeout(() => { el.style.display = 'none';}, 2600);
}

/* ---------- API（仿 lottery1183.js） ---------- */
async function api(path, opts = {}) {
const token = localStorage.getItem('xc_token') || '';
const r = await fetch(path, {
method: opts.method || 'GET',
headers: { 'Content-Type': 'application/json',...(token? { Authorization: 'Bearer ' + token}: {})},
body: opts.body!== undefined? JSON.stringify(opts.body): undefined,
});
const d = await r.json().catch(() => ({}));
if (!r.ok || (d && d.code!== undefined && d.code!== 0 && d.code!== '0')) {
const e = new Error(d.msg || d.message || (r.status === 401? '请先登录': '请求失败（' + r.status + '）'));
e.status = r.status; e.data = d; throw e;
}
if (d && d.code!== undefined && d.data!== undefined) {
return Array.isArray(d.data)? d.data
: (d.data && typeof d.data === 'object'? {...d.data, msg: d.data.msg || d.msg}: d.data);
}
return d;
}
const friendlyErr = (e, what) => (e && (e.status === 404 || e.status === 405))
? what + '接口尚未就绪，请稍后再试（后端上线后自动可用）'
: ((e && e.message) || what + '失败');

/* ---------- 产品 / 持仓归一（字段容错） ---------- */
function normKind(o) {
const k = String(pick(o, ['kind', 'type', 'product_kind'], '')).toLowerCase();
if (/demand|flex|current|活期/.test(k)) return 'demand';
if (/fixed|term|定期/.test(k)) return 'fixed';
return num(pick(o, ['term_days', 'term', 'days'], 0)) > 0? 'fixed': 'demand';
}
function normStatus(o) {
const s = pick(o, ['status', 'state', 'enabled', 'on'], 'on');
if (s === true || s === 1) return 'on';
const t = String(s).toLowerCase();
if (/^(on|active|enabled|open|selling|1|true)$/.test(t)) return 'on';
if (/sold|full|售罄|满额/.test(t)) return 'soldout';
return 'off';
}
function normProduct(p, idx) {
if (!p || typeof p!== 'object') return null;
const kind = normKind(p);
return {
raw: p,
id: pick(p, ['id', 'product_id', 'code'], idx),
name: String(pick(p, ['name', 'title', 'product_name'], '模拟理财产品' + (idx + 1))),
desc: String(pick(p, ['desc', 'description', 'intro', 'remark'], '')),
kind,
termDays: num(pick(p, ['term_days', 'term', 'days', 'duration_days'], 0)),
ratePct: ratePctOf(p, ['rate_bp', 'annual_rate_bp'], ['rate', 'annual_rate', 'yield_rate']),
earlyRatePct: ratePctOf(p, ['early_rate_bp'], ['early_rate']),
minCents: moneyOf(p, ['min', 'min_amount', 'start_amount']),
maxCents: moneyOf(p, ['max', 'max_amount', 'limit_amount']),
allowEarly: truthy(pick(p, ['allow_early', 'early_redeem', 'can_early'], kind === 'demand')),
status: normStatus(p),
compound: truthy(pick(p, ['compound', 'is_compound'], false)),
quotaCents: moneyOf(p, ['quota', 'total_quota', 'remain_quota', 'remaining']),
soldCents: moneyOf(p, ['sold', 'subscribed', 'raised']),
};
}
function normHolding(h, idx) {
if (!h || typeof h!== 'object') return null;
const kind = normKind(h);
const st = String(pick(h, ['status', 'state'], 'active')).toLowerCase();
const maturesAt = parseTime(pick(h, ['matures_at', 'mature_at', 'due_at', 'expire_at'], ''));
let status = 'active';
if (/redeem|closed|done|已支取|已兑付|finished/.test(st)) status = 'redeemed';
else if (/frozen|freeze|冻结/.test(st)) status = 'frozen';
else if (/mature|到期/.test(st) || (kind === 'fixed' && maturesAt && maturesAt <= Date.now())) status = 'matured';
return {
raw: h,
id: pick(h, ['id', 'holding_id'], idx),
productId: pick(h, ['product_id', 'pid'], ''),
name: String(pick(h, ['product_name', 'name', 'title'], '模拟理财持仓')),
kind,
principalCents: moneyOf(h, ['principal', 'amount', 'invested'])?? 0,
accruedCents: moneyOf(h, ['accrued', 'interest', 'accrued_interest', 'earned'])?? 0,
ratePct: ratePctOf(h, ['rate_bp', 'annual_rate_bp'], ['rate', 'annual_rate']),
termDays: num(pick(h, ['term_days', 'term', 'days'], 0)),
status,
openedAt: pick(h, ['opened_at', 'created_at', 'start_at', 'subscribed_at'], ''),
maturesAt: pick(h, ['matures_at', 'mature_at', 'due_at', 'expire_at'], ''),
allowEarly: truthy(pick(h, ['allow_early', 'early_redeem', 'can_early'], kind === 'demand')),
expectedCents: moneyOf(h, ['expected', 'expected_interest', 'est_interest']),
earlyRatePct: ratePctOf(h, ['early_rate_bp'], ['early_rate']),
};
}
const productById = id => S.products.find(p => String(p.id) === String(id));
const kindLabel = k => k === 'demand'? '活期': '定期';
const termLabel = p => p.kind === 'demand'? '随存随取': (p.termDays > 0? p.termDays + ' 天': '定期');
/* 预估收益（分）：单利 本金×年化×天数/365；复利按日复利 */
function estInterestCents(amountCents, ratePct, days, compound) {
if (!(amountCents > 0) || ratePct == null ||!(days > 0)) return 0;
const r = ratePct / 100;
const v = compound? amountCents * (Math.pow(1 + r / 365, days) - 1)
: amountCents * r * days / 365;
return Math.round(v);
}

/* ---------- 骨架 ---------- */
function ensureCss() {
if (document.querySelector('link[href*="wealth1186.css"]')) return;
const l = document.createElement('link');
l.rel = 'stylesheet'; l.href = '/css/wealth1186.css?v=1350';
document.head.appendChild(l);
}
function openWealth1186() {
ensureCss();
if (S.root) { S.root.style.display = ''; loadState(true).then(() => render()); return;}
const root = document.createElement('div');
root.id = 'wealth1186Root';
root.className = 'w86-layer';
root.innerHTML = `
<div class="w86-head">
<button class="w86-back" data-act="back" aria-label="返回">${icon('back', 20)}</button>
<div class="w86-title">${icon('chart', 20)}<span data-role="title">模拟理财中心</span><span class="w86-sim-badge">娱乐模拟</span></div>
<div class="w86-head-right"><div class="w86-head-bal"><small>钱包可用</small><span data-role="bal">--</span></div></div>
</div>
<div class="w86-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}</span></div>
<nav class="w86-tabs">${VIEWS.map(([v, t, ic]) =>
`<button class="w86-tab${v === S.view? ' on': ''}" data-view="${v}">${icon(ic, 16)}${t}</button>`).join('')}</nav>
<div class="w86-body" data-role="body"></div>`;
document.body.appendChild(root);
S.root = root;
root.addEventListener('click', onClick);
root.addEventListener('input', onInput);
document.addEventListener('visibilitychange', onVis);
document.body.classList.add('tabs-scroll-hide17'); /* 打开期间藏底栏（同彩票层口径，关闭复位） */
render();
loadState(false).then(() => render());
}
function closeWealth1186() {
S.seq++;
document.removeEventListener('visibilitychange', onVis);
if (S.root) S.root.remove();
S.root = null;
document.body.classList.remove('tabs-scroll-hide17');
if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
}
function onVis() { if (!document.hidden && S.root) loadState(true).then(() => render());}
const bodyEl = () => S.root && S.root.querySelector('[data-role="body"]');
const loadingHtml = '<div class="w86-wrap"><div class="w86-loading"><span class="w86-spin"></span>加载中…</div></div>';
const emptyHtml = (msg, retry) => `<div class="w86-empty">${icon('piggy', 32)}<br>${esc(msg)}` +
`${retry? '<br><button data-act="retry">重新加载</button>': ''}</div>`;
function paintBal() {
const el = S.root && S.root.querySelector('[data-role="bal"]');
if (el) el.textContent = fmtCents(moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']));
}
function switchView(v) {
S.view = v;
if (v!== 'detail') S.detailId = null;
render();
if (v === 'ledger' && S.ledger === null) loadLedger();
}
function render() {
if (!S.root) return;
S.root.querySelectorAll('.w86-tab').forEach(t =>
t.classList.toggle('on', t.dataset.view === S.view || (S.view === 'detail' && t.dataset.view === 'home')));
const title = S.root.querySelector('[data-role="title"]');
if (title) title.textContent = S.view === 'detail'? '产品详情': '模拟理财中心';
({ home: viewHome, detail: viewDetail, holdings: viewHoldings, ledger: viewLedger}[S.view] || viewHome)();
paintBal();
}

/* ---------- 数据加载 ---------- */
async function loadState(silent) {
const my = ++S.seq;
try {
const st = await api(B + '/state');
if (my!== S.seq ||!S.root) return st;
S.state = (st && typeof st === 'object')? st: {};
const products = asList(pick(S.state, ['products', 'product_list'], []));
S.products = products.map(normProduct).filter(Boolean);
const holdings = asList(pick(S.state, ['holdings', 'my_holdings'], []));
S.holdings = holdings.map(normHolding).filter(Boolean);
paintBal();
return st;
} catch (e) {
if (!silent && my === S.seq) toast(friendlyErr(e, '模拟理财'));
if (my === S.seq &&!S.state) S.state = { __err: friendlyErr(e, '模拟理财')};
return null;
}
}
async function loadLedger() {
try {
const d = await api(B + '/ledger');
S.ledger = asList(d);
} catch (e) {
S.ledger = [];
toast(friendlyErr(e, '交易记录'));
}
if (S.root && S.view === 'ledger') render();
}

/* ---------- 首页：资产概览 + 公告 + 产品列表 ---------- */
function announceHtml() {
const st = S.state || {};
const cfg = (st.config && typeof st.config === 'object')? st.config: {};
let ann = pick(st, ['announce', 'announcement', 'notice'], pick(cfg, ['announce', 'announcement', 'notice'], ''));
let title = '', text = '';
if (ann && typeof ann === 'object') {
title = String(pick(ann, ['title'], ''));
text = String(pick(ann, ['content', 'body', 'text'], ''));
} else text = String(ann || '');
if (!text) {
text = '活期随存随取、按日计息；定期到期本息自动回到钱包，提前支取按提前支取利率计息（以产品说明为准）。' +
'所有金额均为站内虚拟金额，收益为模拟演算结果。';
}
return `<div class="w86-card"><div class="w86-announce">${icon('bell', 18)}<div class="t">` +
`${title? `<b>${esc(title)}</b>\n`: ''}${esc(text)}</div></div></div>`;
}
function assetHtml() {
const st = S.state || {};
const wallet = moneyOf(st, ['wallet', 'balance', 'wallet_balance', 'available']);
const demand = moneyOf(st, ['demand', 'demand_balance']);
const fixed = moneyOf(st, ['fixed', 'fixed_balance']);
const yesterday = moneyOf(st, ['yesterday', 'yesterday_interest', 'last_day_interest']);
const totalInterest = moneyOf(st, ['total_interest', 'interest_total', 'earned_total']);
const wealthTotal = (demand == null && fixed == null)? null: (demand || 0) + (fixed || 0);
const cell = (ic, label, cents, cls) =>
`<div><label>${icon(ic, 12)}${label}</label><span class="${cls || ''}">${fmtCents(cents)}</span></div>`;
return `<div class="w86-asset">
<div class="cap">${icon('piggy', 15)}理财总资产（模拟）</div>
<div class="total">${fmtCents(wealthTotal)}</div>
<div class="grid">
${cell('wallet', '钱包可用', wallet)}
${cell('unlock', '活期', demand)}
${cell('lock', '定期', fixed)}
${cell('trendUp', '昨日收益', yesterday, yesterday > 0? 'pos': '')}
</div>
<div class="grid" style="grid-template-columns:repeat(2,1fr)">
${cell('coins', '累计收益', totalInterest, totalInterest > 0? 'pos': '')}
${cell('layers', '持仓笔数', null).replace('--', String(S.holdings.filter(h => h.status!== 'redeemed').length) + ' 笔')}
</div>
</div>`;
}
function productCard(p) {
const off = p.status!== 'on';
const statusTag = p.status === 'soldout'? '<span class="w86-tag pend">已售罄</span>'
: p.status === 'off'? '<span class="w86-tag off">已下架</span>': '';
return `<button class="w86-card w86-prod" data-act="detail" data-id="${esc(p.id)}" ${off? 'style="opacity:.72"': ''}>
<div class="w86-prod-head">
<span class="w86-prod-ico ${p.kind}">${icon(p.kind === 'demand'? 'unlock': 'lock', 20)}</span>
<span class="grow" style="flex:1;min-width:0">
<span class="w86-prod-name">${esc(p.name)}
<span class="w86-tag ${p.kind}">${kindLabel(p.kind)}</span>${statusTag}
${p.compound? '<span class="w86-tag">复利</span>': ''}</span>
${p.desc? `<span class="w86-prod-desc">${esc(p.desc)}</span>`: ''}
</span>
<span class="w86-prod-go">${icon('chevR', 18)}</span>
</div>
<div class="w86-prod-nums">
<div><label>模拟年化收益</label><span class="rate">${esc(fmtRate(p.ratePct).replace('%', ''))}<small>%</small></span></div>
<div><label>期限</label><span class="v">${esc(termLabel(p))}</span></div>
<div><label>起购金额</label><span class="v">${p.minCents!= null? fmtMoney(p.minCents): '不限'}</span></div>
</div>
</button>`;
}
function viewHome() {
const el = bodyEl(); if (!el) return;
if (!S.state) { el.innerHTML = loadingHtml; return;}
if (S.state.__err) {
el.innerHTML = `<div class="w86-wrap"><div class="w86-card">${emptyHtml(S.state.__err, true)}</div>` +
`<p class="w86-note">${DISCLAIMER}所有金额均为站内虚拟金额。</p></div>`;
return;
}
const list = S.products.filter(p => S.prodFilter === 'all' || p.kind === S.prodFilter);
const chips = [['all', '全部', 'layers'], ['demand', '活期', 'unlock'], ['fixed', '定期', 'lock']]
.map(([v, t, ic]) => `<button class="w86-chipbtn${S.prodFilter === v? ' on': ''}" data-act="prodFilter" data-id="${v}">${icon(ic, 14)}${t}</button>`).join('');
el.innerHTML = `<div class="w86-wrap">
${assetHtml()}
${announceHtml()}
<div class="w86-chips">${chips}
<button class="w86-chipbtn" data-act="gotoHoldings" style="margin-left:auto">${icon('layers', 14)}我的持仓</button>
</div>
${list.length? list.map(productCard).join('')
: `<div class="w86-card">${emptyHtml(S.products.length? '该分类下暂无产品': '暂无在售模拟理财产品，站长上架后自动出现', false)}</div>`}
<p class="w86-note">${DISCLAIMER}模拟年化收益为演算参数，不代表任何真实收益承诺；实际到账以服务端结算为准。</p>
</div>`;
}

/* ---------- 产品详情 + 申购 ---------- */
function amountCentsInput() {
const v = Number(S.amountYuan);
return Number.isFinite(v) && v > 0? Math.round(v * 100): 0;
}
function estHtml(p) {
const amt = amountCentsInput();
if (!amt) return `<div class="w86-est"><div class="row"><span>输入金额后自动试算预估收益</span><b>--</b></div></div>`;
if (p.kind === 'demand') {
const d1 = estInterestCents(amt, p.ratePct, 1, p.compound);
const d30 = estInterestCents(amt, p.ratePct, 30, p.compound);
const d365 = estInterestCents(amt, p.ratePct, 365, p.compound);
return `<div class="w86-est">
<div class="row"><span>预估每日收益</span><span class="gain">+${fmtMoney(d1)}</span></div>
<div class="row"><span>持有 30 天预估</span><b>+${fmtMoney(d30)}</b></div>
<div class="row"><span>持有 365 天预估</span><b>+${fmtMoney(d365)}</b></div>
</div>`;
}
const days = p.termDays > 0? p.termDays: 0;
const gain = estInterestCents(amt, p.ratePct, days, p.compound);
const mature = new Date(Date.now() + days * 86400000);
return `<div class="w86-est">
<div class="row"><span>到期预估收益（${days} 天）</span><span class="gain">+${fmtMoney(gain)}</span></div>
<div class="row"><span>到期本息合计</span><b>${fmtMoney(amt + gain)}</b></div>
<div class="row"><span>预计到期日</span><b>${fmtDate(mature.getTime())}</b></div>
</div>`;
}
function viewDetail() {
const el = bodyEl(); if (!el) return;
const p = productById(S.detailId);
if (!p) { S.view = 'home'; viewHome(); return;}
const wallet = moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']);
const off = p.status!== 'on';
const quick = [100, 500, 1000, 5000].map(v =>
`<button class="w86-chipbtn" data-act="quickAmt" data-id="${v}">¥${v}</button>`).join('') +
(wallet!= null && wallet > 0
? `<button class="w86-chipbtn" data-act="quickAmt" data-id="all">全部可用</button>`: '');
el.innerHTML = `<div class="w86-wrap">
<div class="w86-card">
<div class="w86-prod-head">
<span class="w86-prod-ico ${p.kind}">${icon(p.kind === 'demand'? 'unlock': 'lock', 20)}</span>
<span style="flex:1;min-width:0">
<span class="w86-prod-name">${esc(p.name)}
<span class="w86-tag ${p.kind}">${kindLabel(p.kind)}</span>
${p.compound? '<span class="w86-tag">按日复利</span>': '<span class="w86-tag">单利</span>'}
${off? `<span class="w86-tag ${p.status === 'soldout'? 'pend': 'off'}">${p.status === 'soldout'? '已售罄': '已下架'}</span>`: ''}
</span>
${p.desc? `<span class="w86-prod-desc" style="-webkit-line-clamp:unset">${esc(p.desc)}</span>`: ''}
</span>
</div>
<div class="w86-prod-nums">
<div><label>模拟年化收益</label><span class="rate">${esc(fmtRate(p.ratePct).replace('%', ''))}<small>%</small></span></div>
<div><label>期限</label><span class="v">${esc(termLabel(p))}</span></div>
<div><label>计息方式</label><span class="v">${p.compound? '复利': '单利'}</span></div>
</div>
<div class="w86-kv" style="margin-top:14px">
<div><label>起购金额</label><span>${p.minCents!= null? fmtMoney(p.minCents): '不限'}</span></div>
<div><label>单笔上限</label><span>${p.maxCents!= null? fmtMoney(p.maxCents): '不限'}</span></div>
<div><label>提前支取</label><span>${p.kind === 'demand'? '随时支取': p.allowEarly
? '可提前（年化 ' + fmtRate(p.earlyRatePct) + '）': '到期支取'}</span></div>
${p.quotaCents!= null? `<div><label>剩余额度</label><span>${fmtMoney(p.quotaCents)}</span></div>`: ''}
${p.soldCents!= null? `<div><label>累计申购</label><span>${fmtMoney(p.soldCents)}</span></div>`: ''}
<div><label>钱包可用</label><span>${fmtCents(wallet)}</span></div>
</div>
</div>
<div class="w86-card">
<h3>${icon('coins', 18)}申购金额</h3>
<div class="w86-input w86-amt-input"><span class="unit">¥</span>
<input type="number" inputmode="decimal" min="0" step="any" data-f="amount"
placeholder="${p.minCents!= null? '最低 ' + (p.minCents / 100) + ' 元起购': '请输入申购金额'}"
value="${esc(S.amountYuan)}" ${off? 'disabled': ''}>
</div>
<div class="w86-quick">${quick}</div>
<div data-role="est">${estHtml(p)}</div>
<button class="w86-btn solid block" data-act="subscribe" style="margin-top:15px" ${off? 'disabled': ''}>
${icon('shield', 17)}${off? (p.status === 'soldout'? '已售罄': '已下架，暂停申购'): '确认申购（验支付密码）'}</button>
<p class="w86-note">申购从钱包可用余额扣款并校验支付密码；${p.kind === 'demand'
? '活期持仓可随时支取，本息回到钱包。'
: '定期持仓到期本息自动回到钱包' + (p.allowEarly? '，提前支取按提前支取利率计息。': '，到期前不可提前支取。')}
预估收益为前端试算，以服务端结算为准。${DISCLAIMER}</p>
</div>
</div>`;
}
function refreshEst() {
const p = productById(S.detailId);
const host = S.root && S.root.querySelector('[data-role="est"]');
if (p && host) host.innerHTML = estHtml(p);
}

/* ---------- 确认弹窗（无全局支付盘时的回退，仿 lottery1183） ---------- */
function confirmSheet(title, rows, opts = {}) {
return new Promise(resolve => {
const mask = document.createElement('div');
mask.className = 'w86-mask';
mask.innerHTML = `<div class="w86-sheet" role="dialog" aria-label="${esc(title)}">
<h3>${icon(opts.icon || 'shield', 19)}${esc(title)}</h3>
<div class="desc">${esc(opts.desc || DISCLAIMER + '请确认后输入支付密码。')}</div>
<div class="w86-confirm-kv">${rows.map(([k, v, cls]) =>
`<div class="${cls || ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
${opts.warn? `<div class="w86-warn">${icon('alert', 16)}<span>${esc(opts.warn)}</span></div>`: ''}
${opts.needPay === false? '': `<div class="w86-field"><label>支付密码</label>
<div class="w86-input"><input type="password" data-f="payPwd" autocomplete="current-password" placeholder="请输入支付密码">
<button class="eye" data-act="eye" aria-label="显示或隐藏密码">${icon('eye', 19)}</button></div></div>`}
<div class="w86-sheet-actions">
<button class="w86-btn gray" data-x="cancel">取消</button>
<button class="w86-btn solid" data-x="ok">${esc(opts.okText || '确认')}</button>
</div></div>`;
S.root.appendChild(mask);
const done = v => { mask.remove(); resolve(v);};
mask.addEventListener('click', e => {
const eye = e.target.closest('[data-act="eye"]');
if (eye) {
const inp = mask.querySelector('[data-f="payPwd"]');
inp.type = inp.type === 'password'? 'text': 'password';
inp.focus(); return;
}
if (e.target === mask) return done(null);
const x = e.target.closest('[data-x]');
if (!x) return;
if (x.dataset.x === 'cancel') return done(null);
const fields = {};
mask.querySelectorAll('[data-f]').forEach(el => { fields[el.dataset.f] = el.value;});
if (opts.needPay!== false &&!fields.payPwd) { toast('请输入支付密码'); return;}
done(fields);
});
const pwd = mask.querySelector('[data-f="payPwd"]');
if (pwd) setTimeout(() => pwd.focus(), 60);
});
}
/* 验支付密码：优先全局支付盘 pinPadAsk（6 位数字盘），回退本页密码框 */
async function askPayPassword(title, sub, rows, anchor) {
if (typeof window.pinPadAsk === 'function') {
try {
const pw = await window.pinPadAsk({ title, sub, anchor: anchor || S.root});
return pw || null;
} catch { /* 支付盘异常则回退密码框 */}
}
const f = await confirmSheet(title, rows, { okText: '确认支付', icon: 'lock'});
return f? f.payPwd: null;
}

async function doSubscribe(anchor) {
if (S.busy) return;
const p = productById(S.detailId);
if (!p) return;
if (p.status!== 'on') { toast('该产品已下架或售罄'); return;}
const amt = amountCentsInput();
if (!amt) { toast('请输入申购金额'); return;}
if (p.minCents!= null && amt < p.minCents) { toast('最低申购 ' + fmtMoney(p.minCents)); return;}
if (p.maxCents!= null && p.maxCents > 0 && amt > p.maxCents) { toast('单笔上限 ' + fmtMoney(p.maxCents)); return;}
const wallet = moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']);
if (wallet!= null && amt > wallet) { toast('钱包可用余额不足（' + fmtMoney(wallet) + '）'); return;}
const gain = p.kind === 'demand'
? estInterestCents(amt, p.ratePct, 30, p.compound)
: estInterestCents(amt, p.ratePct, p.termDays, p.compound);
const rows = [
['产品', p.name + '（' + kindLabel(p.kind) + '）'],
['模拟年化', fmtRate(p.ratePct)],
['申购金额', fmtMoney(amt), 'total'],
[p.kind === 'demand'? '持有 30 天预估收益': '到期预估收益', '+' + fmtMoney(gain), 'gain'],
];
const pw = await askPayPassword('申购确认',
p.name + ' · ' + fmtMoney(amt) + ' · 模拟年化 ' + fmtRate(p.ratePct), rows, anchor);
if (!pw) return;
/* 同产品同金额重试复用同一 idem_key，防重复扣款 */
if (!S.pendingIdem || S.pendingIdem.pid!== String(p.id) || S.pendingIdem.amt!== amt) {
S.pendingIdem = { pid: String(p.id), amt, key: idem()};
}
S.busy = true;
try {
const r = await api(B + '/subscribe', {
method: 'POST',
body: { product_id: p.id, amount_cents: amt, pay_password: pw, idem_key: S.pendingIdem.key},
});
S.pendingIdem = null;
S.amountYuan = '';
toast((r && r.msg) || '申购成功，已计入持仓');
await loadState(true);
switchView('holdings');
} catch (e) {
toast(friendlyErr(e, '申购'));
}
S.busy = false;
}

/* ---------- 我的持仓 ---------- */
function holdingCard(h) {
const matured = h.status === 'matured';
const redeemed = h.status === 'redeemed';
const frozen = h.status === 'frozen';
const statusTag = redeemed? '<span class="w86-tag off">已支取</span>'
: frozen? '<span class="w86-tag danger">已冻结</span>'
: matured? '<span class="w86-tag ok">已到期</span>'
: '<span class="w86-tag">持有中</span>';
const openedMs = parseTime(h.openedAt), maturesMs = parseTime(h.maturesAt);
let progress = '';
if (h.kind === 'fixed' && openedMs && maturesMs && maturesMs > openedMs) {
const pct = Math.min(100, Math.max(0, (Date.now() - openedMs) / (maturesMs - openedMs) * 100));
const leftDays = Math.max(0, Math.ceil((maturesMs - Date.now()) / 86400000));
progress = `<div class="w86-progress"><i style="width:${pct.toFixed(1)}%"></i></div>
<div class="w86-hold-meta"><span>${icon('clock', 12)} ${matured? '已到期，可支取': '剩余 ' + leftDays + ' 天'}</span>
<span>到期日 <b>${fmtDate(h.maturesAt)}</b></span></div>`;
}
const canRedeem =!redeemed &&!frozen && (h.kind === 'demand' || matured || h.allowEarly);
const redeemLabel = redeemed? '已支取': frozen? '已冻结，不可支取'
: canRedeem? (h.kind === 'fixed' &&!matured? '提前支取': '支取到钱包')
: '到期后可支取';
return `<div class="w86-card">
<div class="w86-hold-head">
<span class="w86-prod-ico ${h.kind}">${icon(h.kind === 'demand'? 'unlock': 'lock', 20)}</span>
<span style="flex:1;min-width:0">
<span class="w86-prod-name">${esc(h.name)}
<span class="w86-tag ${h.kind}">${kindLabel(h.kind)}</span>${statusTag}</span>
<span class="w86-prod-desc">模拟年化 ${fmtRate(h.ratePct)}${h.termDays? ' · ' + h.termDays + ' 天': ''}${h.openedAt? ' · 申购于 ' + fmtDate(h.openedAt): ''}</span>
</span>
<span class="w86-hold-amt">
<div class="p">${fmtMoney(h.principalCents)}</div>
<div class="a">已计收益 +${fmtMoney(h.accruedCents)}</div>
</span>
</div>
${progress}
<div class="w86-hold-meta">
<span>本息合计 <b>${fmtMoney(h.principalCents + h.accruedCents)}</b></span>
${h.expectedCents!= null? `<span>到期预估收益 <b>+${fmtMoney(h.expectedCents)}</b></span>`: ''}
${h.kind === 'fixed' &&!matured && h.allowEarly
? `<span>提前支取年化 <b>${fmtRate(h.earlyRatePct)}</b></span>`: ''}
</div>
${redeemed? '': `<div class="w86-hold-actions">
<button class="w86-btn ${canRedeem? 'solid': 'gray'}" data-act="redeem" data-id="${esc(h.id)}" ${canRedeem? '': 'disabled'}>
${icon(frozen? 'snow': 'arrowDown', 16)}${redeemLabel}</button>
</div>`}
</div>`;
}
function viewHoldings() {
const el = bodyEl(); if (!el) return;
if (!S.state) { el.innerHTML = loadingHtml; return;}
const list = S.holdings.filter(h => S.holdFilter === 'all' || h.kind === S.holdFilter);
const active = S.holdings.filter(h => h.status!== 'redeemed');
const principal = active.reduce((s, h) => s + h.principalCents, 0);
const accrued = active.reduce((s, h) => s + h.accruedCents, 0);
const seg = [['all', '全部'], ['demand', '活期'], ['fixed', '定期']]
.map(([v, t]) => `<button class="${S.holdFilter === v? 'on': ''}" data-act="holdFilter" data-id="${v}">${t}</button>`).join('');
el.innerHTML = `<div class="w86-wrap">
<div class="w86-card">
<h3>${icon('layers', 18)}持仓汇总
<button class="w86-more" data-act="refresh">${icon('refresh', 14)} 刷新</button></h3>
<div class="w86-kv">
<div><label>持有本金</label><span>${fmtMoney(principal)}</span></div>
<div><label>已计收益</label><span style="color:#177245">+${fmtMoney(accrued)}</span></div>
<div><label>持仓笔数</label><span>${active.length} 笔</span></div>
</div>
<div class="w86-seg" style="margin-top:13px">${seg}</div>
</div>
${list.length? list.map(holdingCard).join('')
: `<div class="w86-card">${emptyHtml(S.holdings.length? '该分类下暂无持仓': '暂无持仓，去理财首页申购一款模拟产品吧', false)}</div>`}
<p class="w86-note">${DISCLAIMER}支取后本息回到钱包可用余额；已计收益以服务端结算为准。</p>
</div>`;
}
async function doRedeem(id) {
if (S.busy) return;
const h = S.holdings.find(x => String(x.id) === String(id));
if (!h) return;
const early = h.kind === 'fixed' && h.status!== 'matured';
const f = await confirmSheet(early? '提前支取确认': '支取确认', [
['产品', h.name + '（' + kindLabel(h.kind) + '）'],
['本金', fmtMoney(h.principalCents)],
['已计收益', '+' + fmtMoney(h.accruedCents), 'gain'],
['预计到账（本息）', fmtMoney(h.principalCents + h.accruedCents), 'total'],
], {
needPay: false, okText: early? '确认提前支取': '确认支取', icon: 'arrowDown',
desc: DISCLAIMER + '支取后本息回到钱包可用余额。',
warn: early? '尚未到期，提前支取将按提前支取年化 ' + fmtRate(h.earlyRatePct) +
' 重新计息，实际到账可能低于上方已计收益，以服务端结算为准。': '',
});
if (!f) return;
const pw = await askPayPassword('支取确认', h.name + ' · 本息回到钱包', [['产品', h.name], ['预计到账', fmtMoney(h.principalCents + h.accruedCents), 'total']], null);
if (!pw) return;
S.busy = true;
try {
const r = await api(B + '/redeem', {
method: 'POST', body: { holding_id: h.id, pay_password: pw, idem_key: idem()},
});
const back = moneyOf(r || {}, ['amount', 'total', 'redeemed', 'back']);
toast((r && r.msg) || ('支取成功' + (back!= null? '，到账 ' + fmtMoney(back): '，本息已回到钱包')));
S.ledger = null;
await loadState(true);
render();
} catch (e) {
toast(friendlyErr(e, '支取'));
}
S.busy = false;
}

/* ---------- 交易记录 / 收益明细 ---------- */
function ledgerKind(r) {
const t = String(pick(r, ['type', 'kind', 'action', 'event'], '')).toLowerCase();
if (/subscribe|buy|申购|存入/.test(t)) return 'subscribe';
if (/redeem|withdraw|支取|赎回|兑付|到期/.test(t)) return 'redeem';
if (/interest|yield|收益|计息|派息/.test(t)) return 'interest';
if (/freeze|冻结/.test(t)) return 'freeze';
return 'other';
}
const LEDGER_META = {
subscribe: ['申购', 'arrowUp', 'out'],
redeem: ['支取到账', 'arrowDown', 'in'],
interest: ['收益入账', 'coins', 'in'],
freeze: ['冻结', 'snow', 'out'],
other: ['理财流水', 'receipt', ''],
};
function ledgerRow(r) {
const kind = ledgerKind(r);
const [label, ic, dir] = LEDGER_META[kind];
let amt = moneyOf(r, ['amount', 'change', 'delta', 'value']);
if (amt == null) amt = moneyOf(r, ['principal']);
const signed = amt == null? null
: (amt < 0? amt: (dir === 'out'? -amt: amt));
const bal = moneyOf(r, ['balance_after', 'after_balance', 'balance']);
const title = String(pick(r, ['title', 'product_name', 'name', 'desc', 'remark'], label));
const interest = moneyOf(r, ['interest', 'accrued']);
const principal = moneyOf(r, ['principal']);
const detail = [
pick(r, ['created_at', 'time', 'at'], '')? fmtTime(pick(r, ['created_at', 'time', 'at'], ''), true): '',
principal!= null && interest!= null? '本金 ' + fmtMoney(principal) + ' · 收益 +' + fmtMoney(interest): '',
pick(r, ['status'], '') && String(r.status)!== 'done'? String(r.status): '',
].filter(Boolean).join(' · ');
return `<div class="w86-ledger-row">
<span class="w86-ledger-ico ${dir}">${icon(ic, 18)}</span>
<span class="grow"><div class="t">${esc(title)}</div>
<div class="d">${esc(label)}${detail? ' · ' + esc(detail): ''}</div></span>
<span><div class="amt ${signed > 0? 'in': 'out'}">${signed == null? '--'
: (signed > 0? '+': signed < 0? '-': '') + fmtMoney(Math.abs(signed))}</div>
${bal!= null? `<div class="bal">余额 ${fmtMoney(bal)}</div>`: ''}</span>
</div>`;
}
function viewLedger() {
const el = bodyEl(); if (!el) return;
const chips = [['all', '全部', 'list'], ['subscribe', '申购', 'arrowUp'],
['redeem', '支取', 'arrowDown'], ['interest', '收益明细', 'coins']]
.map(([v, t, ic]) => `<button class="w86-chipbtn${S.ledgerFilter === v? ' on': ''}" data-act="ledgerFilter" data-id="${v}">${icon(ic, 14)}${t}</button>`).join('');
let inner;
if (S.ledger === null) inner = loadingHtml;
else {
const list = S.ledger.filter(r => S.ledgerFilter === 'all' || ledgerKind(r) === S.ledgerFilter);
const gainSum = S.ledger.filter(r => ledgerKind(r) === 'interest')
.reduce((s, r) => s + Math.abs(moneyOf(r, ['amount', 'interest', 'change']) || 0), 0);
inner = `<div class="w86-card">
<h3>${icon('receipt', 18)}交易记录
<button class="w86-more" data-act="refreshLedger">${icon('refresh', 14)} 刷新</button></h3>
<div class="w86-kv" style="grid-template-columns:repeat(2,1fr)">
<div><label>累计收益入账</label><span style="color:#177245">+${fmtMoney(gainSum)}</span></div>
<div><label>流水笔数</label><span>${S.ledger.length} 笔</span></div>
</div>
</div>
<div class="w86-chips">${chips}</div>
<div class="w86-card">${list.length? list.map(ledgerRow).join('')
: emptyHtml(S.ledger.length? '该分类下暂无记录': '暂无交易记录，申购后自动生成流水', false)}</div>`;
}
el.innerHTML = `<div class="w86-wrap">${inner}
<p class="w86-note">${DISCLAIMER}流水金额为站内虚拟金额。</p></div>`;
}

/* ---------- 事件 ---------- */
function onInput(e) {
const f = e.target.closest && e.target.closest('[data-f="amount"]');
if (f) { S.amountYuan = f.value; refreshEst();}
}
function onClick(e) {
const tab = e.target.closest('[data-view]');
if (tab) { switchView(tab.dataset.view); return;}
const btn = e.target.closest('[data-act]');
if (!btn) return;
const act = btn.dataset.act, id = btn.dataset.id;
if (act === 'back') {
if (S.view === 'detail') switchView('home');
else closeWealth1186();
return;
}
if (act === 'retry' || act === 'refresh') { loadState(false).then(() => render()); return;}
if (act === 'refreshLedger') { S.ledger = null; render(); loadLedger(); return;}
if (act === 'gotoHoldings') { switchView('holdings'); return;}
if (act === 'prodFilter') { S.prodFilter = id; render(); return;}
if (act === 'holdFilter') { S.holdFilter = id; render(); return;}
if (act === 'ledgerFilter') { S.ledgerFilter = id; render(); return;}
if (act === 'detail') {
S.detailId = id; S.amountYuan = ''; S.view = 'detail'; render();
const b = bodyEl(); if (b) b.scrollTop = 0;
return;
}
if (act === 'quickAmt') {
if (id === 'all') {
const wallet = moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']);
const p = productById(S.detailId);
let cents = wallet || 0;
if (p && p.maxCents!= null && p.maxCents > 0) cents = Math.min(cents, p.maxCents);
S.amountYuan = cents > 0? String(cents / 100): '';
} else S.amountYuan = id;
const inp = S.root.querySelector('[data-f="amount"]');
if (inp) inp.value = S.amountYuan;
refreshEst();
return;
}
if (act === 'subscribe') return doSubscribe(btn);
if (act === 'redeem') return doRedeem(id);
}

window.openWealth1186 = openWealth1186;
window.closeWealth1186 = closeWealth1186;
})();
