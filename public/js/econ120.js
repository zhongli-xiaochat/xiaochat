/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* econ120 通胀经济与全球局势推演全屏页（站内模拟推演）
* 入口：window.openEcon120() / window.closeEcon120()（发现页入口，perf120 第二梯队懒加载）
* 样式：/css/econ120.css（未引入时自动注入）
* 鉴权：localStorage xc_token，每次请求现取，Bearer 头仿 wealth1186.js api()。
* 免责：全部为站内虚拟推演数据，不代表真实通胀、真实国家关系或真实军事信息，
* 不构成投资建议；竞猜/援助/对冲均为站内虚拟金额，结算以服务端为准。
* 接口契约（后端并行开发，字段容错读取，未就绪友好提示、不造假数据）：
* GET /api/econ120/state 通胀仪表 + 我的对冲/钱包 + AI 辅助开关状态
* GET /api/econ120/countries 国家列表（状态着色）
* GET /api/econ120/conflicts 冲突列表
* GET /api/econ120/conflicts/:id 战争详情（回合战报/竞猜/讨论/志愿）
* GET /api/econ120/un 联合国提案与民意
* GET /api/econ120/news 局势资讯流
* GET /api/econ120/achievements 成就
* POST /api/econ120/un/vote {proposal_id,choice:'yes'|'no'|'abstain'}
* POST /api/econ120/intel {content,country_id?}
* POST /api/econ120/aid {country_id,amount_cents,pay_password,idem_key}
* POST /api/econ120/volunteer {country_id,role}
* POST /api/econ120/bet {conflict_id,side,amount_cents,pay_password,idem_key}
* POST /api/econ120/discuss {conflict_id,content}
* POST /api/econ120/ai-toggle {enabled,ai_enabled}
* POST /api/econ120/hedge-deposit {amount_cents,pay_password,idem_key}
* 金额 *_cents 按分读，裸字段按元读；通胀率 *_bp 按基点读（100bp=1%），
* 裸 rate 绝对值<=1 按小数（0.03=3%）、>1 按百分数。AI 辅助默认关：
* 关时不渲染任何 AI 区块（设置页开关除外），开时才展示服务端下发的 AI 文案。
* 图标：统一 SVG 线性图标 viewBox=24 stroke=1.5 round，不用 emoji。 */
(() => {
'use strict';
if (window.__xcEcon120) return;
window.__xcEcon120 = true;

const B = '/api/econ120';
const DISCLAIMER = '';
const VIEWS = [
['inflation', '通胀仪表', 'gauge'],
['world', '全球局势', 'globe'],
['un', '联合国', 'bank'],
['join', '参与', 'flag'],
['settings', '设置', 'gear'],
];

const S = {
root: null, view: 'inflation', busy: false, seq: 0, timer: 0,
state: null, countries: null, conflicts: null, news: null,
un: null, ach: null, detailId: null, detail: null,
aiOn: false, aiBusy: false,
f: { hedgeAmt: '', betAmt: '', betSide: '', aidAmt: '', aidCountry: '',
intelText: '', intelCountry: '', volCountry: '', volRole: 'logistics',
discussText: ''},
pendingIdem: {},
};

/* ---------- 工具 ---------- */
const esc = s => String(s == null? '': s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = v => { const n = Number(v); return Number.isFinite(n)? n: 0;};
const numOrNull = v => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n)? n: null;};
const pick = (o, keys, dflt) => { for (const k of keys) if (o && o[k]!== undefined && o[k]!== null && o[k]!== '') return o[k]; return dflt;};
const asList = (d, keys) => {
if (Array.isArray(d)) return d;
if (d && typeof d === 'object') {
for (const k of (keys || ['items', 'list', 'rows', 'data'])) if (Array.isArray(d[k])) return d[k];
}
return [];
};
const idem = tag => 'e20' + tag + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
const pad2 = n => String(n).padStart(2, '0');
const truthy = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'yes' || v === 'on';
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
/* 百分数归一：*_bp 基点优先；裸值绝对值<=1 且非 0 按小数，否则按百分数 */
function pctOf(o, bpKeys, bareKeys) {
for (const k of bpKeys) if (o && o[k]!= null && o[k]!== '') return num(o[k]) / 100;
for (const k of bareKeys) if (o && o[k]!= null && o[k]!== '') {
const v = num(o[k]); return (v!== 0 && Math.abs(v) <= 1)? v * 100: v;
}
return null;
}
const fmtPct = (p, digits) => p == null? '--'
: (p > 0? '+': '') + p.toFixed(digits == null? 2: digits).replace(/\.?0+$/, '') + '%';
const fmtNum = (v, digits) => {
const n = numOrNull(v); if (n == null) return '--';
return n.toLocaleString('zh-CN', { maximumFractionDigits: digits == null? 2: digits});
};
function parseTime(t) {
if (t == null || t === '') return 0;
const n = Number(t);
if (Number.isFinite(n) && n > 0) return n < 1e12? n * 1000: n;
const d = new Date(t).getTime();
return Number.isFinite(d)? d: 0;
}
function fmtTime(t) {
const ms = parseTime(t); if (!ms) return t? String(t): '';
const d = new Date(ms);
return `${d.getMonth() + 1}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function agoText(t) {
const ms = parseTime(t); if (!ms) return t? String(t): '';
const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
if (s < 60) return '刚刚';
if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
return fmtTime(t);
}

/* ---------- 统一 SVG 线性图标（viewBox24 / stroke1.5 / round） ---------- */
const ICONS = {
gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><path d="M3 19h18"/>',
globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
bank: '<line x1="3" y1="21" x2="21" y2="21"/><path d="M5.5 21v-8M10 21v-8M14 21v-8M18.5 21v-8"/><polygon points="12 3 20.5 8.5 3.5 8.5"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
chevR: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
spark: '<path d="M12 3.5 13.8 8.7 19 10.5l-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z"/>',
radio: '<circle cx="12" cy="12" r="1.6"/><path d="M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M6 18a9 9 0 0 1 0-12M18 6a9 9 0 0 1 0 12"/>',
heart: '<path d="M12 20.5S4 15.5 4 9.8A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.8c0 5.7-8 10.7-8 10.7z"/>',
medal: '<circle cx="12" cy="14" r="5.5"/><path d="M8.8 9.5 6 3h4l2 4 2-4h4l-2.8 6.5"/><path d="m9.8 14 1.6 1.6 3-3.2"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
vote: '<rect x="4" y="10" width="16" height="10" rx="2"/><path d="M9 10V4h6v6"/><path d="m9.5 15 2 2 3.5-4"/>',
news: '<path d="M5 4h11v16H6.5A1.5 1.5 0 0 1 5 18.5z"/><path d="M16 8h3v10.5A1.5 1.5 0 0 1 17.5 20H16"/><path d="M8 8h5M8 12h5M8 16h3"/>',
target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
scale: '<path d="M12 4v16M6 20h12"/><path d="M12 6 6 7l-2.5 5a3.6 3.6 0 0 0 7 0L8 7M12 6l6 1 2.5 5a3.6 3.6 0 0 1-7 0L16 7"/>',
clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
send: '<path d="M21 3 10.5 13.5"/><path d="M21 3 14 21l-3.5-7.5L3 10z"/>',
list: '<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
};
const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

let toastTimer = 0;
function toast(msg) {
if (!S.root) { try { window.toast && window.toast(msg);} catch {} return;}
let el = S.root.querySelector('.e20-toast');
if (!el) { el = document.createElement('div'); el.className = 'e20-toast'; S.root.appendChild(el);}
el.textContent = msg; el.style.display = '';
clearTimeout(toastTimer);
toastTimer = setTimeout(() => { el.style.display = 'none';}, 2600);
}

/* ---------- API（仿 wealth1186.js） ---------- */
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

/* ---------- 数据归一（字段容错） ---------- */
function inflOf() {
const st = S.state || {};
return (st.inflation && typeof st.inflation === 'object')? st.inflation
: (st.econ && typeof st.econ === 'object')? st.econ: st;
}
function aiTextOf(obj) {
if (!S.aiOn ||!obj || typeof obj!== 'object') return '';
const t = pick(obj, ['ai_analysis', 'ai_comment', 'ai_summary', 'ai_brief', 'ai_opinion', 'ai_text'], '');
if (t && typeof t === 'object') return String(pick(t, ['text', 'content', 'summary'], ''));
return String(t || '');
}
function aiBlockHtml(obj, title) {
if (!S.aiOn) return ''; /* AI 辅助关：不渲染任何 AI 区块 */
const t = aiTextOf(obj);
return `<div class="e20-card"><h3>${icon('spark', 18)}${esc(title || 'AI 辅助分析')}` +
`<span class="e20-tag" style="margin-left:auto">AI 辅助已开启</span></h3>` +
(t? `<div class="e20-sub" style="color:#3c4257;font-size:13.5px;white-space:pre-wrap;word-break:break-word">${esc(t)}</div>`
: '<div class="e20-sub">AI 辅助已开启，服务端暂未下发本区块分析，稍后刷新查看。</div>') +
'<p class="e20-note">AI 内容仅供推演参考，可能有误，以服务端结算与战报为准；可在「设置」随时关闭。</p></div>';
}
function countryStatusMeta(raw) {
const s = String(raw || '').toLowerCase();
if (/war|conflict|fight|交战|战争/.test(s)) return ['交战中', '#d9534f', 'danger'];
if (/tense|alert|crisis|紧张|戒备|危机/.test(s)) return ['局势紧张', '#e08a2e', 'warn'];
if (/sanction|制裁/.test(s)) return ['受制裁', '#7c5cff', ''];
if (/peace|stable|calm|和平|稳定/.test(s)) return ['和平稳定', '#2ea36b', 'ok'];
if (/collapse|fallen|崩溃|灭亡/.test(s)) return ['政权崩溃', '#5b6178', 'off'];
return [raw? String(raw): '中立', '#8a90a3', 'off'];
}
function normCountry(c, idx) {
if (!c || typeof c!== 'object') return null;
const statusRaw = pick(c, ['status', 'state', 'situation'], '');
const meta = countryStatusMeta(statusRaw);
const colorRaw = String(pick(c, ['color', 'colour'], ''));
return {
raw: c,
id: pick(c, ['id', 'code', 'country_id'], idx),
name: String(pick(c, ['name', 'title', 'country_name'], '国家 ' + (idx + 1))),
statusRaw, statusLabel: meta[0],
color: /^#[0-9a-fA-F]{3,8}$/.test(colorRaw)? colorRaw: meta[1],
tagCls: meta[2],
power: numOrNull(pick(c, ['power', 'military', 'military_power', 'strength'], null)),
economy: numOrNull(pick(c, ['economy', 'gdp', 'economic_power', 'wealth'], null)),
morale: pctOf(c, ['morale_bp'], ['morale']),
stability: pctOf(c, ['stability_bp'], ['stability']),
alliance: String(pick(c, ['alliance', 'bloc', 'faction'], '')),
leader: String(pick(c, ['leader', 'head'], '')),
desc: String(pick(c, ['desc', 'description', 'intro'], '')),
};
}
function sideName(o, keys, dflt) {
const v = pick(o, keys, '');
if (v && typeof v === 'object') return String(pick(v, ['name', 'title'], dflt));
return v? String(v): dflt;
}
function conflictStatusMeta(raw) {
const s = String(raw || '').toLowerCase();
if (/active|ongoing|fighting|war|进行|交战/.test(s)) return ['进行中', 'danger'];
if (/cease|truce|停火/.test(s)) return ['停火中', 'warn'];
if (/peace|ended|finished|resolved|结束|和平/.test(s)) return ['已结束', 'ok'];
if (/pending|prepare|筹备|待/.test(s)) return ['筹备中', 'blue'];
return [raw? String(raw): '未知', 'off'];
}
function normConflict(c, idx) {
if (!c || typeof c!== 'object') return null;
const meta = conflictStatusMeta(pick(c, ['status', 'state'], ''));
return {
raw: c,
id: pick(c, ['id', 'conflict_id', 'war_id'], idx),
title: String(pick(c, ['title', 'name'], '')),
aName: sideName(c, ['attacker_name', 'side_a_name', 'a_name', 'attacker', 'side_a', 'country_a'], '甲方'),
bName: sideName(c, ['defender_name', 'side_b_name', 'b_name', 'defender', 'side_b', 'country_b'], '乙方'),
aId: pick(c, ['attacker_id', 'side_a_id', 'a_id', 'country_a_id'], ''),
bId: pick(c, ['defender_id', 'side_b_id', 'b_id', 'country_b_id'], ''),
statusLabel: meta[0], tagCls: meta[1],
round: numOrNull(pick(c, ['round', 'turn', 'current_round'], null)),
scoreA: numOrNull(pick(c, ['score_a', 'a_score', 'attacker_score'], null)),
scoreB: numOrNull(pick(c, ['score_b', 'b_score', 'defender_score'], null)),
intensity: pctOf(c, ['intensity_bp'], ['intensity']),
region: String(pick(c, ['region', 'location', 'theater'], '')),
startedAt: pick(c, ['started_at', 'start_at', 'created_at'], ''),
desc: String(pick(c, ['desc', 'description', 'cause', 'summary'], '')),
};
}
function normNews(n, idx) {
if (!n || typeof n!== 'object') return null;
const level = String(pick(n, ['level', 'severity', 'kind', 'type'], '')).toLowerCase();
return {
id: pick(n, ['id'], idx),
title: String(pick(n, ['title', 'headline', 'name'], '局势动态')),
body: String(pick(n, ['body', 'content', 'desc', 'text', 'summary'], '')),
at: pick(n, ['created_at', 'time', 'at', 'published_at'], ''),
source: String(pick(n, ['source', 'from'], '')),
cls: /danger|critical|war|alert|紧急|冲突/.test(level)? 'danger'
: /good|peace|ok|和平|缓和/.test(level)? 'ok': '',
icon: /un|联合国/.test(level)? 'bank': /econ|inflation|经济|通胀/.test(level)? 'gauge': 'news',
};
}
function countryOptions(selected) {
const list = (S.countries || []).map(normCountry).filter(Boolean);
if (!list.length) return '<option value="">暂无国家数据</option>';
return '<option value="">请选择国家</option>' + list.map(c =>
`<option value="${esc(c.id)}"${String(c.id) === String(selected)? ' selected': ''}>${esc(c.name)}（${esc(c.statusLabel)}）</option>`).join('');
}

/* ---------- 骨架 ---------- */
function ensureCss() {
if (document.querySelector('link[href*="econ120.css"]')) return;
const l = document.createElement('link');
l.rel = 'stylesheet'; l.href = '/css/econ120.css?v=1350';
document.head.appendChild(l);
}
function openEcon120() {
ensureCss();
if (S.root) { S.root.style.display = ''; refreshView(true); return;}
const root = document.createElement('div');
root.id = 'econ120Root';
root.className = 'e20-layer';
root.innerHTML = `
<div class="e20-head">
<button class="e20-back" data-act="back" aria-label="返回">${icon('back', 20)}</button>
<div class="e20-title">${icon('globe', 20)}<span data-role="title">通胀与全球局势</span><span class="e20-sim-badge">模拟推演</span></div>
<div class="e20-head-right"><div class="e20-head-bal"><small>钱包可用</small><span data-role="bal">--</span></div></div>
</div>
<div class="e20-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}</span></div>
<nav class="e20-tabs">${VIEWS.map(([v, t, ic]) =>
`<button class="e20-tab${v === S.view? ' on': ''}" data-view="${v}">${icon(ic, 15)}${t}</button>`).join('')}</nav>
<div class="e20-body" data-role="body"></div>`;
document.body.appendChild(root);
S.root = root;
root.addEventListener('click', onClick);
root.addEventListener('input', onInput);
root.addEventListener('change', onChange);
document.addEventListener('visibilitychange', onVis);
document.body.classList.add('tabs-scroll-hide17'); /* 打开期间藏底栏（同理财层口径，关闭复位） */
clearInterval(S.timer);
S.timer = setInterval(() => { if (!document.hidden && S.root) refreshView(true);}, 60000);
render();
refreshView(false);
}
function closeEcon120() {
S.seq++;
clearInterval(S.timer); S.timer = 0;
document.removeEventListener('visibilitychange', onVis);
if (S.root) S.root.remove();
S.root = null;
document.body.classList.remove('tabs-scroll-hide17');
if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
}
function onVis() { if (!document.hidden && S.root) refreshView(true);}
const bodyEl = () => S.root && S.root.querySelector('[data-role="body"]');
const loadingHtml = '<div class="e20-wrap"><div class="e20-loading"><span class="e20-spin"></span>加载中…</div></div>';
const emptyHtml = (msg, retry, ic) => `<div class="e20-empty">${icon(ic || 'globe', 32)}<br>${esc(msg)}` +
`${retry? '<br><button data-act="retry">重新加载</button>': ''}</div>`;
function paintBal() {
const el = S.root && S.root.querySelector('[data-role="bal"]');
if (el) el.textContent = fmtCents(moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']));
}
function switchView(v) {
S.view = v;
if (v!== 'detail') { S.detailId = null; S.detail = null;}
render();
refreshView(true);
}
function render() {
if (!S.root) return;
S.root.querySelectorAll('.e20-tab').forEach(t =>
t.classList.toggle('on', t.dataset.view === S.view || (S.view === 'detail' && t.dataset.view === 'world')));
const title = S.root.querySelector('[data-role="title"]');
if (title) title.textContent = S.view === 'detail'? '战争详情': '通胀与全球局势';
({ inflation: viewInflation, world: viewWorld, detail: viewDetail,
un: viewUN, join: viewJoin, settings: viewSettings}[S.view] || viewInflation)();
paintBal();
requestAnimationFrame(drawChart);
}

/* ---------- 数据加载 ---------- */
async function loadState(silent) {
try {
const st = await api(B + '/state');
S.state = (st && typeof st === 'object' &&!Array.isArray(st))? st: {};
const me = (S.state.me && typeof S.state.me === 'object')? S.state.me
: (S.state.user && typeof S.state.user === 'object')? S.state.user: {};
const aiRaw = pick(S.state, ['ai_enabled', 'ai_assist', 'ai_assistant', 'ai_on'],
pick(me, ['ai_enabled', 'ai_assist', 'ai_assistant', 'ai_on'], undefined));
if (aiRaw!== undefined) S.aiOn = truthy(aiRaw); /* 未下发则保持默认关 */
paintBal();
return st;
} catch (e) {
if (!silent) toast(friendlyErr(e, '通胀与局势'));
if (!S.state) S.state = { __err: friendlyErr(e, '通胀与局势')};
return null;
}
}
async function loadWorld(silent) {
const jobs = [
['countries', '/countries', ['countries', 'items', 'list', 'rows', 'data']],
['conflicts', '/conflicts', ['conflicts', 'wars', 'items', 'list', 'rows', 'data']],
['news', '/news', ['news', 'items', 'list', 'rows', 'data']],
];
let firstErr = null;
await Promise.all(jobs.map(async ([key, path, keys]) => {
try {
const d = await api(B + path);
S[key] = asList(d, keys);
if (d && typeof d === 'object' &&!Array.isArray(d)) S[key + 'Meta'] = d;
} catch (e) {
if (S[key] === null) S[key] = [];
if (!firstErr) firstErr = e;
}
}));
if (firstErr &&!silent) toast(friendlyErr(firstErr, '全球局势'));
}
async function loadUN(silent) {
try {
const d = await api(B + '/un');
S.un = (d && typeof d === 'object')? d: { proposals: asList(d)};
} catch (e) {
if (!S.un) S.un = { __err: friendlyErr(e, '联合国')};
if (!silent) toast(friendlyErr(e, '联合国'));
}
}
async function loadAch(silent) {
try {
const d = await api(B + '/achievements');
S.ach = asList(d, ['achievements', 'items', 'list', 'rows', 'data']);
if (d && typeof d === 'object' &&!Array.isArray(d)) S.achMeta = d;
} catch (e) {
if (S.ach === null) S.ach = [];
if (!silent) toast(friendlyErr(e, '成就'));
}
}
async function loadDetail(id, silent) {
try {
const d = await api(B + '/conflicts/' + encodeURIComponent(id));
S.detail = (d && typeof d === 'object')? d: {};
} catch (e) {
if (!S.detail) S.detail = { __err: friendlyErr(e, '战争详情')};
if (!silent) toast(friendlyErr(e, '战争详情'));
}
}
async function refreshView(silent) {
const my = ++S.seq;
const jobs = [loadState(silent)];
if (S.view === 'world' || S.view === 'join') jobs.push(loadWorld(silent));
if (S.view === 'un') jobs.push(loadUN(silent));
if (S.view === 'join') jobs.push(loadAch(silent));
if (S.view === 'detail' && S.detailId!= null) jobs.push(loadDetail(S.detailId, silent));
await Promise.all(jobs);
if (my === S.seq && S.root) render();
}

/* ---------- 通胀仪表 ---------- */
function historyPoints() {
const inf = inflOf();
const raw = asList(pick(inf, ['history', 'inflation_history', 'series', 'trend', 'points'], []),
['history', 'points', 'items', 'list']);
return raw.map(p => {
if (typeof p === 'number') return { t: '', v: Math.abs(p) <= 1 && p!== 0? p * 100: p};
if (!p || typeof p!== 'object') return null;
const v = pctOf(p, ['rate_bp', 'inflation_bp', 'applied_bp', 'raw_bp'], ['rate', 'inflation_rate', 'value', 'pct']); /* fix1302 */
return v == null? null: { t: pick(p, ['at', 'time', 'date', 'created_at', 'label'], ''), v};
}).filter(Boolean);
}
function drawChart() {
const cv = S.root && S.root.querySelector('canvas[data-role="chart"]');
if (!cv) return;
const pts = historyPoints();
const dpr = Math.min(2, window.devicePixelRatio || 1);
const w = cv.clientWidth || 320, h = cv.clientHeight || 150;
cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
const ctx = cv.getContext('2d');
if (!ctx) return;
ctx.scale(dpr, dpr);
ctx.clearRect(0, 0, w, h);
const padL = 40, padR = 10, padT = 14, padB = 22;
const iw = Math.max(10, w - padL - padR), ih = Math.max(10, h - padT - padB);
ctx.font = '10.5px sans-serif'; ctx.fillStyle = '#9aa0b4';
if (pts.length < 2) {
ctx.textAlign = 'center';
ctx.fillText(pts.length? '历史数据不足 2 个点，暂无法绘制折线': '暂无通胀历史数据', w / 2, h / 2);
return;
}
let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25;}
const span = hi - lo; hi += span * 0.12; lo -= span * 0.12;
const X = i => padL + iw * i / (pts.length - 1);
const Y = v => padT + ih * (1 - (v - lo) / (hi - lo));
ctx.strokeStyle = 'rgba(120,128,160,.22)'; ctx.lineWidth = 1;
[hi, (hi + lo) / 2, lo].forEach(v => {
ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(w - padR, Y(v)); ctx.stroke();
ctx.textAlign = 'right';
ctx.fillText(v.toFixed(1) + '%', padL - 5, Y(v) + 3.5);
});
if (lo < 0 && hi > 0) {
ctx.strokeStyle = 'rgba(91,75,196,.45)'; ctx.setLineDash([4, 4]);
ctx.beginPath(); ctx.moveTo(padL, Y(0)); ctx.lineTo(w - padR, Y(0)); ctx.stroke();
ctx.setLineDash([]);
}
const grad = ctx.createLinearGradient(0, padT, 0, padT + ih);
grad.addColorStop(0, 'rgba(124,92,255,.32)'); grad.addColorStop(1, 'rgba(56,132,255,.02)');
ctx.beginPath();
pts.forEach((p, i) => { if (i === 0) ctx.moveTo(X(i), Y(p.v)); else ctx.lineTo(X(i), Y(p.v));});
ctx.lineTo(X(pts.length - 1), padT + ih); ctx.lineTo(X(0), padT + ih); ctx.closePath();
ctx.fillStyle = grad; ctx.fill();
ctx.beginPath();
pts.forEach((p, i) => { if (i === 0) ctx.moveTo(X(i), Y(p.v)); else ctx.lineTo(X(i), Y(p.v));});
ctx.strokeStyle = '#6d5bd0'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
ctx.stroke();
const last = pts[pts.length - 1];
ctx.beginPath(); ctx.arc(X(pts.length - 1), Y(last.v), 3.5, 0, Math.PI * 2);
ctx.fillStyle = '#5546b8'; ctx.fill();
ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
ctx.fillStyle = '#9aa0b4';
ctx.textAlign = 'left'; ctx.fillText(fmtTime(pts[0].t) || '起', padL, h - 7);
ctx.textAlign = 'right'; ctx.fillText(fmtTime(last.t) || '今', w - padR, h - 7);
}
function viewInflation() {
const el = bodyEl(); if (!el) return;
if (!S.state) { el.innerHTML = loadingHtml; return;}
if (S.state.__err) {
el.innerHTML = `<div class="e20-wrap"><div class="e20-card">${emptyHtml(S.state.__err, true, 'gauge')}</div>` +
`<p class="e20-note">${DISCLAIMER}</p></div>`;
return;
}
const inf = inflOf();
const rate = pctOf(inf, ['rate_bp', 'inflation_bp', 'current_rate_bp'],
['rate', 'inflation_rate', 'current_rate', 'inflation']);
let coef = numOrNull(pick(inf, ['coefficient', 'coef', 'index', 'price_index', 'multiplier', 'factor'], null));
if (coef!= null && coef > 10) coef = coef / 100; /* 价格指数 103.2 -> 系数 1.032 */
let pp = pctOf(inf, ['purchasing_power_bp'], ['purchasing_power', 'buying_power']);
if (pp == null && coef) pp = 100 / coef;
if (pp!= null && pp <= 2) pp = pp * 100; /* 0.97 -> 97% */
const prev = pctOf(inf, ['prev_rate_bp', 'previous_rate_bp'], ['prev_rate', 'previous_rate']);
const delta = (rate!= null && prev!= null)? rate - prev: null;
const mode = String(pick(inf, ['mode', 'mode_label'], ''));
const _cfg = (S.state && S.state.config) || {};
const period = String(pick(inf, ['period', 'period_label', 'cycle'], '') || (_cfg.inflation_period_sec ? (_cfg.inflation_period_sec >= 86400 ? '每 ' + Math.round(_cfg.inflation_period_sec / 86400) + ' 天' : '每 ' + Math.round(_cfg.inflation_period_sec / 3600) + ' 小时') : ''));
const nextAt = pick(inf, ['next_settle_at', 'next_at', 'settle_at'], '') || (_cfg.last_settle_at && _cfg.inflation_period_sec ? _cfg.last_settle_at + _cfg.inflation_period_sec * 1000 : '');
const frozen = truthy(pick(inf, ['frozen', 'melted', 'circuit_breaker', 'breaker_on'], false));
const gaugePct = rate == null? 0: Math.min(100, Math.max(0, (rate + 2) / 14 * 100)); /* -2%..12% 映射 */
const level = rate == null? '--': rate < 0? '通缩': rate < 2? '温和': rate < 4? '偏高'
: rate < 7? '高通胀': rate < 10? '严重通胀': '恶性通胀';
const _hist0 = ((S.state && S.state.inflation_history) || [])[0] || {};
const comps = asList(pick(inf, ['components', 'categories', 'breakdown', 'items'], []) .length ? pick(inf, ['components', 'categories', 'breakdown', 'items'], []) : ((_hist0.detail && _hist0.detail.components) || []),
['components', 'items', 'list']).map(c => {
if (!c || typeof c!== 'object') return null;
return {
name: String(pick(c, ['name', 'label', 'category'], '分项')),
rate: pctOf(c, ['rate_bp'], ['rate', 'change', 'pct']),
weight: pctOf(c, ['weight_bp'], ['weight']),
on: pick(c, ['enabled', 'on'], undefined) === undefined? true: truthy(pick(c, ['enabled', 'on'], true)),
};
}).filter(Boolean);
const maxComp = Math.max(0.01,...comps.map(c => Math.abs(c.rate || 0)));
const hedgeList = Array.isArray(S.state.hedge) ? S.state.hedge : Array.isArray(S.state.my_hedge) ? S.state.my_hedge : [];
const hedgeActive = hedgeList.filter(h => h && h.status === 'active');
const hedgeBal = hedgeActive.reduce((a, h) => a + (Number(h.est_payout_cents) || Number(h.principal_cents) || 0), 0);
const hedgeGain = hedgeList.reduce((a, h) => a + (Number(h.compensation_cents) || 0), 0);
const wallet = moneyOf(S.state, ['wallet', 'balance', 'wallet_balance', 'available']);
const pts = historyPoints();
el.innerHTML = `<div class="e20-wrap">
<div class="e20-hero">
<div class="cap">${icon('gauge', 15)}当前模拟通胀率${mode? ' · ' + esc(mode): ''}${frozen? ' · 熔断中': ''}</div>
<div class="total">${rate == null? '--': esc(fmtPct(rate).replace('%', ''))}<small>%</small></div>
<div class="grid">
<div><label>${icon('percent', 12)}通胀系数</label><span>${coef == null? '--': '×' + fmtNum(coef, 4)}</span></div>
<div><label>${icon('wallet', 12)}购买力</label><span>${pp == null? '--': fmtNum(pp, 1) + '%'}</span></div>
<div><label>${icon('chart', 12)}较上期</label><span>${delta == null? '--': esc(fmtPct(delta))}</span></div>
<div><label>${icon('alert', 12)}等级</label><span>${esc(level)}</span></div>
</div>
</div>
<div class="e20-card">
<h3>${icon('gauge', 18)}通胀仪表
<button class="e20-more" data-act="refresh">${icon('refresh', 14)}刷新</button></h3>
<div class="e20-gauge"><i style="left:${gaugePct.toFixed(1)}%"></i></div>
<div class="e20-gauge-lbl"><span>通缩 -2%</span><span>温和 2%</span><span>偏高 4%</span><span>严重 7%</span><span>恶性 12%+</span></div>
<div class="e20-kv" style="margin-top:14px">
<div><label>结算周期</label><span>${esc(period || '--')}</span></div>
<div><label>下次结算</label><span>${esc(nextAt? fmtTime(nextAt): '--')}</span></div>
<div><label>熔断状态</label><span>${frozen? '已熔断（暂停传导）': '正常'}</span></div>
<div><label>购买力说明</label><span>${pp == null? '--': '100 元约值 ' + fmtNum(pp, 1) + ' 元'}</span></div>
<div><label>价格系数</label><span>${coef == null? '--': '物价 ×' + fmtNum(coef, 4)}</span></div>
<div><label>历史期数</label><span>${pts.length} 期</span></div>
</div>
</div>
<div class="e20-card">
<h3>${icon('chart', 18)}通胀率历史走势</h3>
<canvas class="e20-chart" data-role="chart" aria-label="通胀率历史折线图"></canvas>
<p class="e20-note">折线为服务端下发的历史通胀率（模拟口径），虚线为 0% 分界。</p>
</div>
${comps.length? `<div class="e20-card"><h3>${icon('list', 18)}分项涨跌</h3>` +
comps.map(c => `<div class="e20-bar-row"><span class="nm">${esc(c.name)}${c.on? '': '（停）'}</span>` +
`<span class="tr"><i class="${(c.rate || 0) < 0? 'neg': ''}" style="width:${Math.min(100, Math.abs(c.rate || 0) / maxComp * 100).toFixed(1)}%"></i></span>` +
`<span class="vl">${esc(fmtPct(c.rate))}${c.weight!= null? '<br><small style="color:#9aa0b4;font-weight:400">权重 ' + esc(fmtNum(c.weight, 1)) + '%</small>': ''}</span></div>`).join('') +
'</div>': ''}
${aiBlockHtml(inf, 'AI 通胀解读')}
<div class="e20-card">
<h3>${icon('shield', 18)}购买力对冲</h3>
<div class="e20-kv">
<div><label>对冲余额</label><span>${fmtCents(hedgeBal)}</span></div>
<div><label>累计补偿</label><span>${fmtCents(hedgeGain)}</span></div>
<div><label>钱包可用</label><span>${fmtCents(wallet)}</span></div>
</div>
<div class="e20-field"><label>存入对冲金额（元，站内虚拟金额）</label>
<div class="e20-input"><span class="unit">¥</span>
<input type="number" inputmode="decimal" min="0" step="any" data-f="hedgeAmt"
placeholder="请输入存入金额" value="${esc(S.f.hedgeAmt)}"></div>
</div>
<div class="e20-quick">${[100, 500, 1000, 5000].map(v =>
`<button class="e20-chipbtn" data-act="quickHedge" data-id="${v}">¥${v}</button>`).join('')}</div>
<button class="e20-btn solid block" data-act="hedgeDeposit" style="margin-top:14px">
${icon('lock', 16)}存入对冲（验支付密码）</button>
${hedgeActive.map(h => `<button class="e20-btn block" data-act="hedgeRedeem" data-id="${esc(h.id)}" style="margin-top:8px">取出本金 ${esc(fmtCents(h.principal_cents))} 回钱包（验支付密码）</button>`).join('')}
<p class="e20-note">对冲规则、补偿比例与取出方式以服务端为准；通胀传导与补偿均为站内模拟演算。${DISCLAIMER}</p>
</div>
<p class="e20-note">${DISCLAIMER}通胀率、系数与购买力均为站内推演参数，不代表真实物价。</p>
</div>`;
}

/* ---------- 全球局势 ---------- */
function viewWorld() {
const el = bodyEl(); if (!el) return;
if (S.countries === null && S.conflicts === null) { el.innerHTML = loadingHtml; return;}
const countries = (S.countries || []).map(normCountry).filter(Boolean);
const conflicts = (S.conflicts || []).map(normConflict).filter(Boolean);
const news = (S.news || []).map(normNews).filter(Boolean);
const meta = S.conflictsMeta || S.countriesMeta || {};
const world = (S.state && S.state.world && typeof S.state.world === 'object')? S.state.world: {};
const tension = pctOf(world, ['tension_bp'], ['tension', 'tension_index'])
?? pctOf(meta, ['tension_bp'], ['tension', 'tension_index']);
const activeCount = conflicts.filter(c => c.statusLabel === '进行中').length;
const warCountries = countries.filter(c => c.statusLabel === '交战中').length;
const round = numOrNull(pick(world, ['round', 'turn', 'current_round'],
pick(meta, ['round', 'turn', 'current_round'], null)));
const stat = (ic, label, val, sub) =>
`<div class="e20-stat"><label>${icon(ic, 13)}${label}</label><b>${esc(val)}</b>` +
(sub? `<div class="d">${esc(sub)}</div>`: '') + '</div>';
el.innerHTML = `<div class="e20-wrap">
<div class="e20-statusbar">
${stat('alert', '全球紧张度', tension == null? '--': fmtNum(tension, 0) + '%',
tension == null? '': tension >= 70? '高度紧张': tension >= 40? '中度紧张': '相对缓和')}
${stat('flag', '进行中冲突', String(activeCount), '共 ' + conflicts.length + ' 场冲突')}
${stat('globe', '交战国家', String(warCountries), '共 ' + countries.length + ' 个国家')}
${stat('clock', '推演回合', round == null? '--': '第 ' + round + ' 回合', '')}
</div>
${aiBlockHtml(world, 'AI 局势简报')}
<div class="e20-card">
<h3>${icon('globe', 18)}国家局势
<button class="e20-more" data-act="refresh">${icon('refresh', 14)}刷新</button></h3>
${countries.length? `<div class="e20-country-grid">${countries.map(c => `
<button class="e20-country" data-act="country" data-id="${esc(c.id)}" style="border-left-color:${esc(c.color)}">
<span class="nm"><span class="e20-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}
<span class="e20-tag ${c.tagCls}">${esc(c.statusLabel)}</span></span>
<span class="meta">
${c.power!= null? '军力 <b>' + esc(fmtNum(c.power, 0)) + '</b>': ''}
${c.economy!= null? ' · 经济 <b>' + esc(fmtNum(c.economy, 0)) + '</b>': ''}
${c.morale!= null? '<br>士气 <b>' + esc(fmtNum(c.morale, 0)) + '%</b>': ''}
${c.stability!= null? ' · 稳定 <b>' + esc(fmtNum(c.stability, 0)) + '%</b>': ''}
${c.alliance? '<br>阵营 <b>' + esc(c.alliance) + '</b>': ''}
${c.leader? ' · 领袖 <b>' + esc(c.leader) + '</b>': ''}
</span>
</button>`).join('')}</div>`
: emptyHtml('暂无国家数据，推演开启后自动出现', false)}
<p class="e20-note">颜色为推演状态着色：红=交战、橙=紧张、紫=受制裁、绿=和平、灰=中立。点国家卡可带入「参与」页援助/志愿。</p>
</div>
<div class="e20-card">
<h3>${icon('flag', 18)}冲突列表</h3>
${conflicts.length? conflicts.map(c => `
<button class="e20-card e20-conflict" data-act="conflict" data-id="${esc(c.id)}" style="margin-bottom:10px">
<span class="hd"><span class="t">${esc(c.title || (c.aName + ' 与 ' + c.bName + ' 冲突'))}</span>
<span class="e20-tag ${c.tagCls}">${esc(c.statusLabel)}</span>
${c.round!= null? `<span class="e20-tag blue">第 ${c.round} 回合</span>`: ''}</span>
<span class="e20-vs">
<span class="side"><span class="nm">${esc(c.aName)}</span>
<span class="sc">${c.scoreA == null? '--': esc(fmtNum(c.scoreA, 0))}</span></span>
<span class="mid">VS</span>
<span class="side"><span class="nm">${esc(c.bName)}</span>
<span class="sc">${c.scoreB == null? '--': esc(fmtNum(c.scoreB, 0))}</span></span>
</span>
<span class="ft">
${c.region? `<span>战区 <b>${esc(c.region)}</b></span>`: ''}
${c.intensity!= null? `<span>烈度 <b>${esc(fmtNum(c.intensity, 0))}%</b></span>`: ''}
${c.startedAt? `<span>始于 <b>${esc(fmtTime(c.startedAt))}</b></span>`: ''}
<span style="margin-left:auto;color:#6d5bd0;font-weight:700">战报 / 竞猜 ${icon('chevR', 13)}</span>
</span>
</button>`).join('')
: emptyHtml('当前无冲突，全球处于和平推演阶段', false, 'flag')}
</div>
<div class="e20-card">
<h3>${icon('news', 18)}局势资讯流</h3>
${news.length? news.slice(0, 50).map(n => `
<div class="e20-news-row">
<span class="e20-news-ico ${n.cls}">${icon(n.icon, 18)}</span>
<span class="grow"><div class="t">${esc(n.title)}</div>
${n.body? `<div class="d">${esc(n.body)}</div>`: ''}
${n.source? `<div class="d">来源：${esc(n.source)}（推演资讯）</div>`: ''}</span>
<span class="tm">${esc(agoText(n.at))}</span>
</div>`).join('')
: emptyHtml('暂无资讯，推演事件发生后自动推送到这里', false, 'news')}
</div>
<p class="e20-note">${DISCLAIMER}国家、冲突与资讯均为站内虚构推演，与真实世界无关。</p>
</div>`;
}

/* ---------- 战争详情 ---------- */
function detailConflict() {
const d = S.detail || {};
const c = (d.conflict && typeof d.conflict === 'object')? d.conflict
: (d.war && typeof d.war === 'object')? d.war: d;
return normConflict({ id: S.detailId,...c}, 0);
}
function viewDetail() {
const el = bodyEl(); if (!el) return;
if (!S.detail) { el.innerHTML = loadingHtml; return;}
if (S.detail.__err) {
el.innerHTML = `<div class="e20-wrap"><div class="e20-card">${emptyHtml(S.detail.__err, true, 'flag')}</div></div>`;
return;
}
const d = S.detail;
const c = detailConflict();
const rounds = asList(pick(d, ['rounds', 'reports', 'battles', 'logs', 'events'], []),
['rounds', 'reports', 'items', 'list']);
const discuss = asList(pick(d, ['discussions', 'discussion', 'comments', 'messages'], []),
['discussions', 'comments', 'items', 'list']);
const myBet = (d.my_bet && typeof d.my_bet === 'object')? d.my_bet
: (d.bet && typeof d.bet === 'object')? d.bet: null;
const betPool = moneyOf(d, ['bet_pool', 'pool', 'total_bet']);
const oddsA = numOrNull(pick(d, ['odds_a', 'a_odds'], pick(c.raw, ['odds_a', 'a_odds'], null)));
const oddsB = numOrNull(pick(d, ['odds_b', 'b_odds'], pick(c.raw, ['odds_b', 'b_odds'], null)));
const oddsDraw = numOrNull(pick(d, ['odds_draw', 'draw_odds'], pick(c.raw, ['odds_draw', 'draw_odds'], null)));
const volunteers = numOrNull(pick(d, ['volunteers', 'volunteer_count'], null));
const sideOpts = [
['a', c.aName + ' 胜', oddsA], ['b', c.bName + ' 胜', oddsB], ['draw', '和谈停火', oddsDraw],
];
if (!S.f.betSide) S.f.betSide = 'a';
el.innerHTML = `<div class="e20-wrap">
<div class="e20-card">
<div class="e20-row" style="margin-bottom:10px">
<span style="font-size:16px;font-weight:800">${esc(c.title || (c.aName + ' 与 ' + c.bName + ' 冲突'))}</span>
<span class="e20-tag ${c.tagCls}">${esc(c.statusLabel)}</span>
${c.round!= null? `<span class="e20-tag blue">第 ${c.round} 回合</span>`: ''}
<button class="e20-more" data-act="refresh" style="margin-left:auto;background:none;border:0;color:#6d5bd0;font-size:12.5px">${icon('refresh', 14)} 刷新</button>
</div>
<div class="e20-vs">
<span class="side"><span class="nm">${esc(c.aName)}</span>
<span class="sc">${c.scoreA == null? '--': esc(fmtNum(c.scoreA, 0))}</span></span>
<span class="mid">VS</span>
<span class="side"><span class="nm">${esc(c.bName)}</span>
<span class="sc">${c.scoreB == null? '--': esc(fmtNum(c.scoreB, 0))}</span></span>
</div>
<div class="e20-kv" style="margin-top:14px">
<div><label>战区</label><span>${esc(c.region || '--')}</span></div>
<div><label>冲突烈度</label><span>${c.intensity == null? '--': esc(fmtNum(c.intensity, 0)) + '%'}</span></div>
<div><label>志愿者</label><span>${volunteers == null? '--': esc(fmtNum(volunteers, 0)) + ' 人'}</span></div>
<div><label>竞猜奖池</label><span>${fmtCents(betPool)}</span></div>
<div><label>开始时间</label><span>${esc(c.startedAt? fmtTime(c.startedAt): '--')}</span></div>
<div><label>冲突编号</label><span>#${esc(c.id)}</span></div>
</div>
${c.desc? `<p class="e20-sub" style="margin-top:10px;color:#3c4257">${esc(c.desc)}</p>`: ''}
</div>
${aiBlockHtml(d, 'AI 战况分析')}
<div class="e20-card">
<h3>${icon('list', 18)}回合战报</h3>
${rounds.length? rounds.slice().reverse().slice(0, 50).map((r, i) => {
if (!r || typeof r!== 'object') return '';
const rn = numOrNull(pick(r, ['round', 'turn', 'no'], null));
const text = String(pick(r, ['text', 'report', 'desc', 'content', 'summary', 'title'], ''));
const winner = sideName(r, ['winner_name', 'winner'], '');
const lossA = numOrNull(pick(r, ['loss_a', 'a_loss', 'casualties_a'], null));
const lossB = numOrNull(pick(r, ['loss_b', 'b_loss', 'casualties_b'], null));
return `<div class="e20-round">
<div class="hd"><b>${rn!= null? '第 ' + rn + ' 回合': '战报 ' + (rounds.length - i)}</b>
${winner? `<span class="e20-tag ${/a|甲/.test(String(pick(r, ['winner'], '')))? 'blue': ''}">占优：${esc(winner)}</span>`: ''}
<span style="margin-left:auto;color:#9aa0b4;font-size:11.5px">${esc(fmtTime(pick(r, ['created_at', 'time', 'at'], '')))}</span></div>
${text? `<div class="tx">${esc(text)}</div>`: ''}
<div class="ft">
${lossA!= null? `<span>${esc(c.aName)} 损耗 <b>${esc(fmtNum(lossA, 0))}</b></span>`: ''}
${lossB!= null? `<span>${esc(c.bName)} 损耗 <b>${esc(fmtNum(lossB, 0))}</b></span>`: ''}
${pick(r, ['score_a'], null)!= null? `<span>比分 <b>${esc(fmtNum(r.score_a, 0))}: ${esc(fmtNum(pick(r, ['score_b'], 0), 0))}</b></span>`: ''}
</div>
</div>`;
}).join(''): emptyHtml('暂无战报，下一回合推演后自动生成', false, 'list')}
</div>
<div class="e20-card">
<h3>${icon('target', 18)}胜负竞猜</h3>
${myBet? `<div class="e20-sub" style="margin-bottom:10px;color:#3c4257">我的竞猜：
<b>${esc(sideName(myBet, ['side_label', 'side_name', 'option_label'], String(pick(myBet, ['side', 'option'], ''))))}</b>
· ${fmtCents(moneyOf(myBet, ['amount', 'stake']))}
${pick(myBet, ['status'], '')? ' · ' + esc(String(myBet.status)): ''}</div>`: ''}
<div class="e20-seg" role="group" aria-label="竞猜选项">${sideOpts.map(([v, t, odds]) =>
`<button class="${S.f.betSide === v? 'on': ''}" data-act="betSide" data-id="${v}">${esc(t)}${odds!= null? ' ' + esc(fmtNum(odds, 2)): ''}</button>`).join('')}</div>
<div class="e20-field"><label>竞猜金额（元，站内虚拟金额）</label>
<div class="e20-input"><span class="unit">¥</span>
<input type="number" inputmode="decimal" min="0" step="any" data-f="betAmt"
placeholder="请输入竞猜金额" value="${esc(S.f.betAmt)}"></div>
</div>
<div class="e20-quick">${[10, 50, 100, 500].map(v =>
`<button class="e20-chipbtn" data-act="quickBet" data-id="${v}">¥${v}</button>`).join('')}</div>
<button class="e20-btn solid block" data-act="bet" style="margin-top:14px">
${icon('lock', 16)}确认竞猜（验支付密码）</button>
<p class="e20-note">赔率与奖池以服务端为准，冲突结束后统一结算；竞猜为站内虚拟玩法。${DISCLAIMER}</p>
</div>
<div class="e20-card">
<h3>${icon('heart', 18)}志愿与援助</h3>
<p class="e20-sub">以志愿者身份参与后勤、医疗等非战斗支援，或向参战国家提供人道援助，均在「参与」页办理。</p>
<div class="e20-row" style="margin-top:12px">
<button class="e20-btn" data-act="gotoJoin" data-id="${esc(c.aId || '')}">${icon('users', 16)}志愿支援</button>
<button class="e20-btn gray" data-act="gotoJoin" data-id="${esc(c.bId || '')}">${icon('heart', 16)}人道援助</button>
</div>
</div>
<div class="e20-card">
<h3>${icon('send', 18)}讨论区</h3>
${discuss.length? discuss.slice(0, 50).map(m => {
if (!m || typeof m!== 'object') return '';
return `<div class="e20-discuss-row">
<span class="who">${esc(pick(m, ['nickname', 'user_name', 'username', 'name'], '用户'))}</span>
<span class="tm">${esc(agoText(pick(m, ['created_at', 'time', 'at'], '')))}</span>
<div class="tx">${esc(pick(m, ['content', 'text', 'body'], ''))}</div>
</div>`;
}).join(''): emptyHtml('暂无讨论，来发表第一条看法', false, 'send')}
<div class="e20-field"><label>发表讨论</label>
<div class="e20-input"><textarea data-f="discussText" maxlength="500"
placeholder="理性讨论推演局势（500 字内）">${esc(S.f.discussText)}</textarea></div>
</div>
<button class="e20-btn solid block" data-act="discuss" style="margin-top:12px">
${icon('send', 16)}发表讨论</button>
</div>
<p class="e20-note">${DISCLAIMER}战报、竞猜与讨论均为站内虚构推演。</p>
</div>`;
}

/* ---------- 联合国 ---------- */
function viewUN() {
const el = bodyEl(); if (!el) return;
if (!S.un) { el.innerHTML = loadingHtml; return;}
if (S.un.__err) {
el.innerHTML = `<div class="e20-wrap"><div class="e20-card">${emptyHtml(S.un.__err, true, 'bank')}</div></div>`;
return;
}
const proposals = asList(S.un, ['proposals', 'items', 'list', 'rows', 'data']);
const session = String(pick(S.un, ['session', 'session_label', 'title'], ''));
el.innerHTML = `<div class="e20-wrap">
<div class="e20-card">
<h3>${icon('bank', 18)}联合国大会${session? ' · ' + esc(session): ''}
<button class="e20-more" data-act="refresh">${icon('refresh', 14)}刷新</button></h3>
<p class="e20-sub">提案由推演系统与各国代表提出，全体用户可参与民意投票；投票结果为推演民意参考，
是否通过以服务端公布为准。</p>
</div>
${aiBlockHtml(S.un, 'AI 提案解读')}
${proposals.length? proposals.map((p, idx) => {
if (!p || typeof p!== 'object') return '';
const id = pick(p, ['id', 'proposal_id'], idx);
const yes = num(pick(p, ['yes', 'yes_count', 'support', 'agree'], 0));
const no = num(pick(p, ['no', 'no_count', 'oppose', 'against'], 0));
const abs = num(pick(p, ['abstain', 'abstain_count', 'neutral'], 0));
const total = yes + no + abs;
const pct = v => total > 0? (v / total * 100): 0;
const myVote = String(pick(p, ['my_vote', 'my_choice', 'voted'], '')).toLowerCase();
const stRaw = String(pick(p, ['status', 'state'], '')).toLowerCase();
const closed = /closed|passed|rejected|vetoed|finished|ended|已通过|已否决|已结束/.test(stRaw); /* fix1302 */
const stLabel = /passed|已通过/.test(stRaw)? ['已通过', 'ok']
: /rejected|已否决/.test(stRaw)? ['已否决', 'danger']
: closed? ['已结束', 'off']: ['投票中', 'blue'];
const voteBtn = (choice, label, ic) =>
`<button class="e20-btn small ${myVote === choice? 'solid': 'gray'}" data-act="vote"
data-id="${esc(id)}" data-choice="${choice}" ${closed? 'disabled': ''}>${icon(ic, 14)}${label}${myVote === choice? '（已投）': ''}</button>`;
return `<div class="e20-card e20-proposal">
<div class="hd"><span class="t">${esc(pick(p, ['title', 'name'], '提案 ' + (idx + 1)))}</span>
<span class="e20-tag ${stLabel[1]}">${stLabel[0]}</span></div>
${pick(p, ['desc', 'description', 'content', 'body'], '')
? `<p class="e20-sub" style="margin-top:7px;color:#3c4257">${esc(pick(p, ['desc', 'description', 'content', 'body'], ''))}</p>`: ''}
<div class="e20-sub" style="margin-top:7px">
${pick(p, ['proposer', 'proposer_name', 'country_name'], '')? '提案方：' + esc(pick(p, ['proposer', 'proposer_name', 'country_name'], '')) + ' · ': ''}
${pick(p, ['ends_at', 'deadline', 'close_at'], '')? '截止：' + esc(fmtTime(pick(p, ['ends_at', 'deadline', 'close_at'], ''))) + ' · ': ''}
共 ${total} 票</div>
<div class="e20-vote-bar" role="img" aria-label="民意：赞成 ${pct(yes).toFixed(0)}%，反对 ${pct(no).toFixed(0)}%，弃权 ${pct(abs).toFixed(0)}%">
<i class="yes" style="width:${pct(yes).toFixed(1)}%"></i>
<i class="abs" style="width:${pct(abs).toFixed(1)}%"></i>
<i class="no" style="width:${pct(no).toFixed(1)}%"></i>
</div>
<div class="e20-vote-lbl">
<span>赞成 <b>${yes}</b>（${pct(yes).toFixed(0)}%）</span>
<span>弃权 <b>${abs}</b>（${pct(abs).toFixed(0)}%）</span>
<span>反对 <b>${no}</b>（${pct(no).toFixed(0)}%）</span>
</div>
<div class="e20-row" style="margin-top:13px">
${voteBtn('yes', '赞成', 'check')}${voteBtn('abstain', '弃权', 'scale')}${voteBtn('no', '反对', 'alert')}
</div>
</div>`;
}).join('')
: `<div class="e20-card">${emptyHtml('暂无提案，新一轮大会召开后自动出现', false, 'bank')}</div>`}
<p class="e20-note">${DISCLAIMER}联合国提案与民意均为站内推演玩法。</p>
</div>`;
}

/* ---------- 参与：情报 / 援助 / 志愿 / 成就 ---------- */
const VOL_ROLES = [['logistics', '后勤补给'], ['medical', '医疗救援'], ['engineering', '工程抢修'], ['recon', '情报侦察']];
function viewJoin() {
const el = bodyEl(); if (!el) return;
if (S.countries === null && S.ach === null) { el.innerHTML = loadingHtml; return;}
const ach = (S.ach || []).filter(a => a && typeof a === 'object');
const gotCount = ach.filter(a => truthy(pick(a, ['unlocked', 'got', 'achieved', 'done'], false))).length;
const my = (S.state && S.state.me && typeof S.state.me === 'object')? S.state.me: {};
const points = numOrNull(pick(my, ['points', 'contribution', 'score'],
pick(S.achMeta || {}, ['points', 'contribution'], null)));
el.innerHTML = `<div class="e20-wrap">
<div class="e20-statusbar">
<div class="e20-stat"><label>${icon('medal', 13)}已解锁成就</label><b>${gotCount} / ${ach.length}</b></div>
<div class="e20-stat"><label>${icon('spark', 13)}贡献值</label><b>${points == null? '--': esc(fmtNum(points, 0))}</b></div>
<div class="e20-stat"><label>${icon('wallet', 13)}钱包可用</label><b>${fmtCents(moneyOf(S.state || {}, ['wallet', 'balance', 'available']))}</b></div>
</div>
<div class="e20-card">
<h3>${icon('radio', 18)}购买情报报告</h3>
<div class="e20-field" style="margin-top:0"><label>关联国家（可选）</label>
<div class="e20-input"><select data-f="intelCountry">${countryOptions(S.f.intelCountry)}</select></div>
</div>
<button class="e20-btn solid block" data-act="intel" style="margin-top:12px">
${icon('send', 16)}购买情报报告（验支付密码）</button>
<p class="e20-note">报告为站内推演估算（兵力/国库/弱点），价格以服务端配置为准；纯娱乐模拟。</p>
</div>
<div class="e20-card">
<h3>${icon('heart', 18)}人道援助</h3>
<div class="e20-field" style="margin-top:0"><label>援助国家</label>
<div class="e20-input"><select data-f="aidCountry">${countryOptions(S.f.aidCountry)}</select></div>
</div>
<div class="e20-field"><label>援助金额（元，站内虚拟金额）</label>
<div class="e20-input"><span class="unit">¥</span>
<input type="number" inputmode="decimal" min="0" step="any" data-f="aidAmt"
placeholder="请输入援助金额" value="${esc(S.f.aidAmt)}"></div>
</div>
<div class="e20-quick">${[50, 100, 500, 1000].map(v =>
`<button class="e20-chipbtn" data-act="quickAid" data-id="${v}">¥${v}</button>`).join('')}</div>
<button class="e20-btn solid block" data-act="aid" style="margin-top:14px">
${icon('lock', 16)}确认援助（验支付密码）</button>
</div>
<div class="e20-card">
<h3>${icon('users', 18)}志愿支援</h3>
<div class="e20-field" style="margin-top:0"><label>支援国家</label>
<div class="e20-input"><select data-f="volCountry">${countryOptions(S.f.volCountry)}</select></div>
</div>
<div class="e20-field"><label>志愿岗位（非战斗支援）</label>
<div class="e20-seg" role="group" aria-label="志愿岗位">${VOL_ROLES.map(([v, t]) =>
`<button class="${S.f.volRole === v? 'on': ''}" data-act="volRole" data-id="${v}">${t}</button>`).join('')}</div>
</div>
<button class="e20-btn solid block" data-act="volunteer" style="margin-top:14px">
${icon('flag', 16)}报名志愿支援</button>
<p class="e20-note">志愿为站内推演身份，不涉及任何真实行动；奖励与贡献以服务端为准。</p>
</div>
<div class="e20-card">
<h3>${icon('medal', 18)}成就
<button class="e20-more" data-act="refresh">${icon('refresh', 14)}刷新</button></h3>
${ach.length? `<div class="e20-ach-grid">${ach.map(a => {
const got = truthy(pick(a, ['unlocked', 'got', 'achieved', 'done'], false));
const prog = pick(a, ['progress', 'progress_text'], '');
const target = pick(a, ['target', 'goal'], '');
return `<div class="e20-ach${got? ' got': ''}">
<div class="ic">${icon(got? 'medal': 'lock', 19)}</div>
<div class="t">${esc(pick(a, ['name', 'title'], '成就'))}</div>
<div class="d">${esc(pick(a, ['desc', 'description', 'condition'], ''))}</div>
<div class="d">${got? '已解锁' + (pick(a, ['unlocked_at', 'got_at'], '')? ' · ' + esc(fmtTime(pick(a, ['unlocked_at', 'got_at'], ''))): '')
: (prog!== ''? '进度 ' + esc(String(prog)) + (target!== ''? ' / ' + esc(String(target)): ''): '未解锁')}</div>
</div>`;
}).join('')}</div>`: emptyHtml('暂无成就数据，参与推演后自动累计', false, 'medal')}
</div>
<p class="e20-note">${DISCLAIMER}</p>
</div>`;
}

/* ---------- 设置 ---------- */
function viewSettings() {
const el = bodyEl(); if (!el) return;
el.innerHTML = `<div class="e20-wrap">
<div class="e20-card">
<h3>${icon('gear', 18)}推演设置</h3>
<div class="e20-switch-row">
<span class="grow">
<span class="t">${icon('spark', 17)}AI 辅助</span>
<span class="d">默认关闭。开启后在通胀、局势、战况与提案页展示 AI 分析区块；
关闭时不渲染任何 AI 内容。AI 文案由服务端下发，仅供推演参考。</span>
</span>
<input type="checkbox" class="e20-switch" data-f="aiToggle" aria-label="AI 辅助开关"
${S.aiOn? 'checked': ''} ${S.aiBusy? 'disabled': ''}>
</div>
<div class="e20-switch-row">
<span class="grow">
<span class="t">${icon('refresh', 17)}自动刷新</span>
<span class="d">本页打开期间每 60 秒静默刷新当前页数据，回到前台也会刷新；关闭页面即停止。</span>
</span>
<span class="e20-tag ok">已开启</span>
</div>
</div>
<div class="e20-card">
<h3>${icon('shield', 18)}免责声明</h3>
<p class="e20-sub" style="color:#3c4257;font-size:13.5px">${DISCLAIMER}<br>
本模块的通胀率、通胀系数、购买力、国家状态、冲突战报、联合国提案与资讯流，
均为站内算法生成的虚构推演数据，与真实物价、真实国家关系和真实军事信息无关，
不构成投资、交易或任何行动建议。竞猜、援助、志愿与购买力对冲均为站内虚拟玩法，
金额为站内虚拟金额，结算、赔率与奖励以服务端为准。</p>
</div>
<div class="e20-card">
<h3>${icon('list', 18)}玩法说明</h3>
<p class="e20-sub" style="color:#3c4257;font-size:13.5px">
通胀仪表：查看模拟通胀率、系数与购买力，历史走势与分项涨跌，可存入购买力对冲。<br>
全球局势：国家状态着色、冲突列表与资讯流，点冲突进战争详情看回合战报并竞猜、讨论。<br>
联合国：对提案投赞成 / 弃权 / 反对，民意条实时汇总。<br>
参与：提交情报、人道援助、报名志愿支援，累计贡献解锁成就。</p>
</div>
</div>`;
}

/* ---------- 确认弹窗 / 验密（仿 wealth1186） ---------- */
function confirmSheet(title, rows, opts = {}) {
return new Promise(resolve => {
const mask = document.createElement('div');
mask.className = 'e20-mask';
mask.innerHTML = `<div class="e20-sheet" role="dialog" aria-label="${esc(title)}">
<h3>${icon(opts.icon || 'shield', 19)}${esc(title)}</h3>
<div class="desc">${esc(opts.desc || DISCLAIMER + '请确认后继续。')}</div>
<div class="e20-confirm-kv">${rows.map(([k, v, cls]) =>
`<div class="${cls || ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
${opts.warn? `<div class="e20-warn">${icon('alert', 16)}<span>${esc(opts.warn)}</span></div>`: ''}
${opts.needPay === false? '': `<div class="e20-field"><label>支付密码</label>
<div class="e20-input"><input type="password" data-f="payPwd" autocomplete="current-password" placeholder="请输入支付密码">
<button class="eye" data-act="eye" aria-label="显示或隐藏密码">${icon('eye', 19)}</button></div></div>`}
<div class="e20-sheet-actions">
<button class="e20-btn gray" data-x="cancel">取消</button>
<button class="e20-btn solid" data-x="ok">${esc(opts.okText || '确认')}</button>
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
mask.querySelectorAll('[data-f]').forEach(elm => { fields[elm.dataset.f] = elm.value;});
if (opts.needPay!== false &&!fields.payPwd) { toast('请输入支付密码'); return;}
done(fields);
});
const pwd = mask.querySelector('[data-f="payPwd"]');
if (pwd) setTimeout(() => pwd.focus(), 60);
});
}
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
const amtCents = v => {
const n = Number(v);
return Number.isFinite(n) && n > 0? Math.round(n * 100): 0;
};
function idemFor(tag, sig) {
const cur = S.pendingIdem[tag];
if (!cur || cur.sig!== sig) S.pendingIdem[tag] = { sig, key: idem(tag)};
return S.pendingIdem[tag].key;
}
async function moneyAction(tag, path, body, title, sub, rows, anchor, okMsg) {
if (S.busy) return false;
const pw = await askPayPassword(title, sub, rows, anchor);
if (!pw) return false;
S.busy = true;
try {
const r = await api(B + path, {
method: 'POST',
body: {...body, pay_password: pw, idem_key: idemFor(tag, JSON.stringify(body))},
});
delete S.pendingIdem[tag];
toast((r && r.msg) || okMsg);
return true;
} catch (e) {
toast(friendlyErr(e, title));
return false;
} finally { S.busy = false;}
}

/* ---------- 动作 ---------- */
async function doHedgeDeposit(anchor) {
const amt = amtCents(S.f.hedgeAmt);
if (!amt) { toast('请输入存入金额'); return;}
const ok = await moneyAction('hedge', '/hedge-deposit', { amount_cents: amt},
'购买力对冲存入', '存入 ' + fmtMoney(amt),
[['存入金额', fmtMoney(amt), 'total'], ['说明', '站内虚拟金额，补偿以服务端为准']],
anchor, '已存入购买力对冲');
if (ok) { S.f.hedgeAmt = ''; refreshView(true);}
}
async function doHedgeRedeem(anchor, depId) {
const ok = await moneyAction('hedgeRedeem' + depId, '/hedge-redeem', { deposit_id: Number(depId) },
'购买力对冲取出', '对冲余额全部回到钱包',
[['说明', '取出需验支付密码，金额以服务端对冲余额为准', 'total']], anchor, '已取出到钱包');
if (ok) refreshView(true);
}
async function doBet(anchor) {
const amt = amtCents(S.f.betAmt);
if (!amt) { toast('请输入竞猜金额'); return;}
const c = detailConflict();
const label = S.f.betSide === 'a'? c.aName + ' 胜': S.f.betSide === 'b'? c.bName + ' 胜': '和谈停火';
const ok = await moneyAction('bet', '/bet',
{ conflict_id: S.detailId, id: S.detailId, side: S.f.betSide, option: S.f.betSide, amount_cents: amt},
'胜负竞猜', label + ' · ' + fmtMoney(amt),
[['冲突', c.title || (c.aName + ' 与 ' + c.bName)], ['竞猜选项', label],
['竞猜金额', fmtMoney(amt), 'total']],
anchor, '竞猜成功，冲突结束后结算');
if (ok) { S.f.betAmt = ''; refreshView(true);}
}
async function doAid(anchor) {
const amt = amtCents(S.f.aidAmt);
if (!S.f.aidCountry) { toast('请选择援助国家'); return;}
if (!amt) { toast('请输入援助金额'); return;}
const country = (S.countries || []).map(normCountry).filter(Boolean)
.find(c => String(c.id) === String(S.f.aidCountry));
const ok = await moneyAction('aid', '/aid',
{ country_id: isNaN(+S.f.aidCountry)? S.f.aidCountry: +S.f.aidCountry, amount_cents: amt},
'人道援助', (country? country.name: '') + ' · ' + fmtMoney(amt),
[['援助国家', country? country.name: String(S.f.aidCountry)],
['援助金额', fmtMoney(amt), 'total']],
anchor, '援助已送达（推演）');
if (ok) { S.f.aidAmt = ''; refreshView(true);}
}
async function simplePost(path, body, what, okMsg) {
if (S.busy) return false;
S.busy = true;
try {
const r = await api(B + path, { method: 'POST', body});
toast((r && r.msg) || okMsg);
return true;
} catch (e) {
toast(friendlyErr(e, what));
return false;
} finally { S.busy = false;}
}
async function doVote(id, choice) {
const label = choice === 'yes'? '赞成': choice === 'no'? '反对': '弃权';
const f = await confirmSheet('联合国投票', [['提案编号', '#' + id], ['我的投票', label]],
{ needPay: false, okText: '确认投票', icon: 'vote',
desc: DISCLAIMER + '投票为推演民意，是否可改票以服务端为准。'});
if (!f) return;
const ok = await simplePost('/un/vote',
{ proposal_id: isNaN(+id)? id: +id, id: isNaN(+id)? id: +id, choice, vote: choice},
'投票', '投票成功');
if (ok) refreshView(true);
}
async function doDiscuss() {
const text = (S.f.discussText || '').trim();
if (!text) { toast('请输入讨论内容'); return;}
const ok = await simplePost('/discuss',
{ conflict_id: S.detailId, id: S.detailId, content: text, text},
'发表讨论', '讨论已发表');
if (ok) { S.f.discussText = ''; refreshView(true);}
}
async function doIntel(anchor) {
const body = {};
if (S.f.intelCountry) body.country_id = isNaN(+S.f.intelCountry)? S.f.intelCountry: +S.f.intelCountry;
else { const cf=((S.state&&S.state.conflicts)||[])[0]; const c0=(S.countries||[])[0];
 body.country_id = cf ? (cf.a_id||(cf.a&&cf.a.id)) : (c0&&c0.id); }
if (!body.country_id) { toast('暂无可购买情报的国家，请先刷新全球局势'); return; }
const price = (S.state && S.state.config && S.state.config.intel_price_cents) || 500;
const ok = await moneyAction('intel', '/intel', body, '购买情报报告', '价格 ' + fmtMoney(price),
[['情报报告', fmtMoney(price), 'total'], ['说明', '站内推演估算，纯娱乐模拟']], anchor, '情报报告已生成');
if (ok) refreshView(true);
}
async function doVolunteer() {
if (!S.f.volCountry) { toast('请选择支援国家'); return;}
const roleLabel = (VOL_ROLES.find(r => r[0] === S.f.volRole) || [])[1] || S.f.volRole;
const country = (S.countries || []).map(normCountry).filter(Boolean)
.find(c => String(c.id) === String(S.f.volCountry));
const f = await confirmSheet('志愿支援报名',
[['支援国家', country? country.name: String(S.f.volCountry)], ['志愿岗位', roleLabel]],
{ needPay: false, okText: '确认报名', icon: 'flag',
desc: DISCLAIMER + '志愿为站内推演身份（非战斗支援）。'});
if (!f) return;
const ok = await simplePost('/volunteer',
{ country_id: isNaN(+S.f.volCountry)? S.f.volCountry: +S.f.volCountry,
role: S.f.volRole, role_label: roleLabel},
'志愿报名', '报名成功，已加入志愿支援');
if (ok) refreshView(true);
}
async function doAiToggle(on, inputEl) {
if (S.aiBusy) return;
S.aiBusy = true;
try {
const r = await api(B + '/ai-toggle', {
method: 'POST', body: { enabled: on, ai_enabled: on? 1: 0},
});
S.aiOn = on;
toast((r && r.msg) || (on? 'AI 辅助已开启': 'AI 辅助已关闭'));
} catch (e) {
if (inputEl) inputEl.checked = S.aiOn; /* 失败回滚开关 */
toast(friendlyErr(e, 'AI 辅助开关'));
}
S.aiBusy = false;
render();
}

/* ---------- 事件 ---------- */
function onInput(e) {
const f = e.target.closest && e.target.closest('[data-f]');
if (!f ||!S.f.hasOwnProperty(f.dataset.f)) return;
S.f[f.dataset.f] = f.value;
}
function onChange(e) {
const f = e.target.closest && e.target.closest('[data-f]');
if (!f) return;
if (f.dataset.f === 'aiToggle') { doAiToggle(!!f.checked, f); return;}
if (S.f.hasOwnProperty(f.dataset.f)) S.f[f.dataset.f] = f.value;
}
function onClick(e) {
const tab = e.target.closest('[data-view]');
if (tab) { switchView(tab.dataset.view); return;}
const btn = e.target.closest('[data-act]');
if (!btn) return;
const act = btn.dataset.act, id = btn.dataset.id;
if (act === 'back') {
if (S.view === 'detail') switchView('world');
else closeEcon120();
return;
}
if (act === 'retry' || act === 'refresh') { refreshView(false); return;}
if (act === 'country') {
S.f.aidCountry = id; S.f.volCountry = id; S.f.intelCountry = id;
switchView('join');
toast('已带入该国家，可援助 / 志愿 / 提交情报');
return;
}
if (act === 'conflict') {
S.detailId = isNaN(+id)? id: +id;
S.detail = null; S.f.betSide = ''; S.f.discussText = '';
S.view = 'detail'; render();
const b = bodyEl(); if (b) b.scrollTop = 0;
refreshView(false);
return;
}
if (act === 'gotoJoin') {
if (id) { S.f.aidCountry = id; S.f.volCountry = id;}
switchView('join');
return;
}
if (act === 'quickHedge') { S.f.hedgeAmt = id; syncInput('hedgeAmt'); return;}
if (act === 'quickBet') { S.f.betAmt = id; syncInput('betAmt'); return;}
if (act === 'quickAid') { S.f.aidAmt = id; syncInput('aidAmt'); return;}
if (act === 'betSide') { S.f.betSide = id; render(); return;}
if (act === 'volRole') { S.f.volRole = id; render(); return;}
if (act === 'hedgeDeposit') return doHedgeDeposit(btn);
if (act === 'hedgeRedeem') return doHedgeRedeem(btn, id);
if (act === 'bet') return doBet(btn);
if (act === 'aid') return doAid(btn);
if (act === 'vote') return doVote(id, btn.dataset.choice);
if (act === 'discuss') return doDiscuss();
if (act === 'intel') return doIntel(btn);
if (act === 'volunteer') return doVolunteer();
}
function syncInput(name) {
const inp = S.root && S.root.querySelector('[data-f="' + name + '"]');
if (inp) inp.value = S.f[name];
}

window.openEcon120 = openEcon120;
window.closeEcon120 = closeEcon120;
})();
