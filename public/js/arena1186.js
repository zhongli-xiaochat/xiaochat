/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* arena1186 加密市场·高波动·竞速全屏页（站内行情，非真实加密资产/投资）
* 入口：window.openArena1186()（发现页「虚拟金融（演示）」组）
* 样式：/css/arena1186.css（未引入时自动注入）
* 鉴权：localStorage xc_token，每次请求现取，Bearer 头仿 wealth1186.js api()。
* 验密：买入/杠杆/竞速报名优先复用全局支付盘 window.pinPadAsk，
* 不可用时回退本页确认弹窗内支付密码输入框。卖出按契约不带支付密码。
* 接口契约（后端并行开发，字段容错读取，未就绪友好提示、不造假数据）：
* GET /api/arena1186/state -> {coins:[{id,code,name,price_cents,change_bp,vol_bp,
* listed,traits,supply}],holdings,events:[{id,title,body,created_at}],
* races,my_entries,leaderboard}（另容错 wallet_cents/positions/config）
* POST /api/arena1186/buy {coin_id,amount_cents,pay_password,idem_key}
* POST /api/arena1186/sell {coin_id,qty_micro}
* POST /api/arena1186/leverage {coin_id,side,margin_cents,leverage,pay_password}
* POST /api/arena1186/race/join {race_id,pay_password}
* POST /api/arena1186/race/trade {race_id,coin_id,side,amount_cents}
* 价格秒级刷新：打开期间每 1 秒拉 state（在途防重叠、后台页暂停），
* 价格/涨跌原地更新并闪烁，结构变化才整页重绘且保留滚动与输入。
* 事件横幅关闭后本地记住（localStorage 已读事件 id 集合）。
* 图标：统一 SVG 线性图标 viewBox=24 stroke=1.5 round，不用 emoji。红涨绿跌。 */
(() => {
'use strict';
if (window.__xcArena1186) return;
window.__xcArena1186 = true;

const B = '/api/arena1186';
const DISCLAIMER = '\u3010站内行情，非真实加密资产，不构成任何投资建议\u3011';
const DISMISS_KEY = 'xc_arena1186_dismissed_events';
const VIEWS = [['market', '加密市场', 'coins'], ['hot', '高波动', 'flame'],
['vault', '云端仓库', 'vault'], ['race', '竞速场', 'flag']];

const S = {
root: null, view: 'market', busy: false, seq: 0, timer: 0, inFlight: false,
state: null, coins: [], holdings: [], events: [], races: [], myEntries: [],
leaderboard: [], positions: [], config: {},
detailId: null, sort: 'default', kw: '',
buyYuan: '', levSide: 'long', levMargin: '', levX: 5,
raceCoin: '', raceSide: 'buy', raceYuan: '',
hist: {}, lastPx: {}, pendingIdem: null, structSig: '', sheetOpen: false,
};

/* ---------- 工具 ---------- */
const esc = s => String(s == null? '': s).replace(/[&<>"']/g, c =>
({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = v => { const n = Number(v); return Number.isFinite(n)? n: 0;};
const pick = (o, keys, dflt) => {
for (const k of keys) if (o && o[k]!== undefined && o[k]!== null && o[k]!== '') return o[k];
return dflt;
};
const asList = d => Array.isArray(d)? d
: (d && (d.items || d.list || d.rows || d.data)) || [];
const idem = () => 'a86-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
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
/* 币价：小额币多留小数位，避免 ¥0.01 一片 */
function fmtPrice(cents) {
const y = num(cents) / 100;
const d = y >= 100? 2: y >= 1? 3: y >= 0.01? 4: 6;
return '¥' + y.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: d});
}
/* bp -> 带符号百分数（100bp=1%） */
function fmtBp(bp) {
if (bp == null ||!Number.isFinite(Number(bp))) return '--';
const v = num(bp) / 100;
return (v > 0? '+': '') + v.toFixed(2) + '%';
}
const dirCls = bp => num(bp) > 0? 'up': num(bp) < 0? 'down': 'flat';
function fmtQty(micro) {
const q = num(micro) / 1e6;
return q.toLocaleString('zh-CN', { maximumFractionDigits: 6});
}
function fmtSupply(v) {
const n = num(v);
if (!n) return '--';
if (n >= 1e8) return (n / 1e8).toFixed(2).replace(/\.?0+$/, '') + ' 亿';
if (n >= 1e4) return (n / 1e4).toFixed(2).replace(/\.?0+$/, '') + ' 万';
return n.toLocaleString('zh-CN');
}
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
function fmtCountdown(ms) {
if (ms <= 0) return '已结束';
const s = Math.floor(ms / 1000);
const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600),
m = Math.floor(s % 3600 / 60), sec = s % 60;
if (d > 0) return d + '天' + h + '时';
if (h > 0) return h + '时' + pad2(m) + '分' + pad2(sec) + '秒';
return pad2(m) + ':' + pad2(sec);
}

/* ---------- 图标（viewBox24 / stroke1.5 / round） ---------- */
const ICONS = {
back: '<path d="M15 5l-7 7 7 7"/>',
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
flame: '<path d="M12 3c1 3-2 4.5-2 7a4 4 0 0 0 8 0c0-1-.5-2-1-3 2 1.5 3 3.6 3 6a8 8 0 1 1-16 0c0-4 3-6 5-10 1 2 2 3 3 3z"/>',
vault: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.6"/><path d="M12 8.4v1.8M12 13.8v1.8M8.4 12h1.8M13.8 12h1.8M6.5 20v1.5M17.5 20v1.5"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
x: '<path d="M6 6l12 12M18 6L6 18"/>',
search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
trendDown: '<polyline points="3 7 9 13 13 9 21 17"/><polyline points="15 17 21 17 21 11"/>',
wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 4.4M17 6h2.5a2.5 2.5 0 0 1-2.6 4.4"/>',
play: '<circle cx="12" cy="12" r="8.5"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
pause: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 8.5v7M14.5 8.5v7"/>',
refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
zap: '<polygon points="13 2 4.5 13.5 11 13.5 9.5 22 19 10 12.5 10 13 2"/>',
layers: '<polygon points="12 3 21 8 12 13 3 8"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4.5-4.5"/><path d="M2.5 19.5h19"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
};
const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

let toastTimer = 0;
function toast(msg) {
if (!S.root) { try { window.toast && window.toast(msg);} catch {} return;}
let el = S.root.querySelector('.a86-toast');
if (!el) { el = document.createElement('div'); el.className = 'a86-toast'; S.root.appendChild(el);}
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
function normTraits(v) {
if (Array.isArray(v)) return v.map(x => String(x && typeof x === 'object'? pick(x, ['name', 'label', 'tag'], ''): x)).filter(Boolean);
if (typeof v === 'string' && v.trim()) {
try { const p = JSON.parse(v); if (Array.isArray(p)) return normTraits(p);} catch {}
return v.split(/[,，、|/]/).map(x => x.trim()).filter(Boolean);
}
return [];
}
function normCoin(c, idx) {
if (!c || typeof c!== 'object') return null;
const listedRaw = pick(c, ['listed', 'is_listed', 'on', 'enabled'], null);
const status = String(pick(c, ['status', 'state'], '')).toLowerCase();
const listed = listedRaw!= null? truthy(listedRaw)
:!/off|delist|down|closed|下架|停/.test(status);
return {
raw: c,
id: pick(c, ['id', 'coin_id', 'code'], idx),
code: String(pick(c, ['code', 'symbol', 'ticker'], '')).toUpperCase(),
name: String(pick(c, ['name', 'title', 'coin_name'], '虚拟币' + (idx + 1))),
priceCents: moneyOf(c, ['price', 'last_price', 'current_price'])?? 0,
changeBp: c.change_bp!= null? num(c.change_bp)
: c.change_pct!= null? Math.round(num(c.change_pct) * 100)
: c.change!= null? Math.round(num(c.change) * 100): null,
volBp: c.vol_bp!= null? num(c.vol_bp)
: c.volatility_bp!= null? num(c.volatility_bp)
: c.vol_pct!= null? Math.round(num(c.vol_pct) * 100): null,
listed,
traits: normTraits(pick(c, ['traits', 'tags', 'labels'], [])),
supply: pick(c, ['supply', 'total_supply', 'circulating_supply'], null),
desc: String(pick(c, ['desc', 'description', 'intro'], '')),
};
}
const coinById = id => S.coins.find(c => String(c.id) === String(id));
const coinByCode = code => S.coins.find(c => c.code && c.code === String(code).toUpperCase());
const isHot = c => (c.volBp!= null && c.volBp >= hotThreshold()) ||
c.traits.some(t => /高波动|hot|volatile|meme|妖/i.test(t));
function hotThreshold() {
const cfg = num(pick(S.config, ['high_vol_bp', 'hot_vol_bp', 'vol_threshold_bp'], 0));
return cfg > 0? cfg: 1500; /* 默认波动 >=15% 入高波动专区 */
}
function normHolding(h, idx) {
if (!h || typeof h!== 'object') return null;
const coinId = pick(h, ['coin_id', 'cid', 'id'], '');
const coin = coinById(coinId) || coinByCode(pick(h, ['code', 'symbol'], ''));
const qtyMicro = h.qty_micro!= null? num(h.qty_micro)
: h.qty!= null? Math.round(num(h.qty) * 1e6)
: h.amount_micro!= null? num(h.amount_micro): 0;
const priceCents = coin? coin.priceCents: (moneyOf(h, ['price', 'current_price'])?? 0);
const valueCents = moneyOf(h, ['value', 'market_value', 'worth'])
?? Math.round(qtyMicro / 1e6 * priceCents);
const costCents = moneyOf(h, ['cost', 'total_cost', 'invested', 'principal']);
const avgCents = moneyOf(h, ['avg_cost', 'avg_price', 'cost_price'])
?? (costCents!= null && qtyMicro > 0? Math.round(costCents * 1e6 / qtyMicro): null);
const pnlCents = moneyOf(h, ['pnl', 'profit', 'gain'])
?? (costCents!= null? valueCents - costCents: null);
return {
raw: h, idx, coinId: coin? coin.id: coinId, coin,
code: coin? coin.code: String(pick(h, ['code', 'symbol'], '')).toUpperCase(),
name: coin? coin.name: String(pick(h, ['name', 'coin_name'], '虚拟币')),
qtyMicro, priceCents, valueCents, costCents, avgCents, pnlCents,
pnlBp: h.pnl_bp!= null? num(h.pnl_bp)
: (pnlCents!= null && costCents > 0? Math.round(pnlCents / costCents * 10000): null),
};
}
function normRace(r, idx) {
if (!r || typeof r!== 'object') return null;
const st = String(pick(r, ['status', 'state', 'phase'], '')).toLowerCase();
const startsAt = parseTime(pick(r, ['starts_at', 'start_at', 'begin_at', 'start_time'], ''));
const endsAt = parseTime(pick(r, ['ends_at', 'end_at', 'finish_at', 'end_time'], ''));
const now = Date.now();
let phase = 'open'; /* open 报名中 / live 进行中 / done 已结束 */
if (/done|finished|ended|closed|settled|已结束|已结算/.test(st) || (endsAt && endsAt <= now)) phase = 'done';
else if (/live|running|started|racing|进行/.test(st) || (startsAt && startsAt <= now && (!endsAt || endsAt > now))) phase = 'live';
return {
raw: r,
id: pick(r, ['id', 'race_id'], idx),
title: String(pick(r, ['title', 'name'], '竞速场次 ' + (idx + 1))),
desc: String(pick(r, ['desc', 'description', 'rule', 'rules'], '')),
phase, startsAt, endsAt,
feeCents: moneyOf(r, ['entry_fee', 'fee', 'ticket', 'join_fee']),
prizeCents: moneyOf(r, ['prize', 'prize_pool', 'reward', 'pool']),
capitalCents: moneyOf(r, ['capital', 'start_capital', 'initial', 'virtual_capital']),
participants: pick(r, ['participants', 'joined', 'player_count', 'entries_count', 'count'], null),
capacity: pick(r, ['capacity', 'max_players', 'limit'], null),
rankings: asList(pick(r, ['rankings', 'results', 'entries', 'leaderboard'], [])),
replay: asList(pick(r, ['replay', 'history', 'trades', 'timeline'], [])),
};
}
const raceById = id => S.races.find(r => String(r.id) === String(id));
function myEntryOf(raceId) {
return S.myEntries.find(e => e && String(pick(e, ['race_id', 'rid', 'id'], '')) === String(raceId)) || null;
}
function normRankRow(r, idx) {
if (!r || typeof r!== 'object') return null;
return {
rank: num(pick(r, ['rank', 'position', 'place'], idx + 1)) || idx + 1,
name: String(pick(r, ['nickname', 'name', 'username', 'user_name', 'display_name'], '玩家')),
score: pick(r, ['score', 'points'], null),
returnBp: r.return_bp!= null? num(r.return_bp)
: r.roi_bp!= null? num(r.roi_bp)
: r.return_pct!= null? Math.round(num(r.return_pct) * 100): null,
valueCents: moneyOf(r, ['value', 'balance', 'equity', 'final_value', 'asset']),
isMe: truthy(pick(r, ['is_me', 'me', 'self'], false)),
};
}

/* ---------- 事件横幅已读（本地记住） ---------- */
function dismissedEvents() {
try {
const v = JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]');
return Array.isArray(v)? v.map(String): [];
} catch { return [];}
}
const eventKey = e => String(pick(e, ['id'], '') || (String(e.title || '') + '|' + String(e.created_at || '')));
function dismissEvent(e) {
const list = dismissedEvents();
const k = eventKey(e);
if (!list.includes(k)) list.push(k);
try { localStorage.setItem(DISMISS_KEY, JSON.stringify(list.slice(-200)));} catch {}
}

/* ---------- 骨架 ---------- */
function ensureCss() {
if (document.querySelector('link[href*="arena1186.css"]')) return;
const l = document.createElement('link');
l.rel = 'stylesheet'; l.href = '/css/arena1186.css?v=1350';
document.head.appendChild(l);
}
function openArena1186() {
ensureCss();
if (S.root) { S.root.style.display = ''; loadState(true).then(() => render()); startPoll(); return;}
const root = document.createElement('div');
root.id = 'arena1186Root';
root.className = 'a86-layer';
root.innerHTML = `
<div class="a86-head">
<button class="a86-back" data-act="back" aria-label="返回">${icon('back', 20)}</button>
<div class="a86-title">${icon('coins', 20)}<span data-role="title">加密市场·高波动·竞速</span><span class="a86-sim-badge">纯虚拟</span></div>
<div class="a86-head-right"><div class="a86-head-bal"><small>钱包可用</small><span data-role="bal">--</span></div></div>
</div>
<div class="a86-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}价格为站内模拟行情</span></div>
<nav class="a86-tabs">${VIEWS.map(([v, t, ic]) =>
`<button class="a86-tab${v === S.view? ' on': ''}" data-view="${v}">${icon(ic, 16)}${t}${v === 'race'? '<span class="dot" data-role="raceDot" style="display:none"></span>': ''}</button>`).join('')}</nav>
<div class="a86-body" data-role="body"></div>`;
document.body.appendChild(root);
S.root = root;
root.addEventListener('click', onClick);
root.addEventListener('input', onInput);
root.addEventListener('change', onInput);
document.addEventListener('visibilitychange', onVis);
document.body.classList.add('tabs-scroll-hide17'); /* 打开期间藏底栏（同理财层口径，关闭复位） */
render();
loadState(false).then(() => render());
startPoll();
}
function closeArena1186() {
S.seq++;
stopPoll();
document.removeEventListener('visibilitychange', onVis);
if (S.root) S.root.remove();
S.root = null;
document.body.classList.remove('tabs-scroll-hide17');
if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
}
function onVis() {
if (!S.root) return;
if (document.hidden) stopPoll();
else { loadState(true).then(() => softRender()); startPoll();}
}
/* 秒级刷新：1 秒一轮，在途防重叠 */
function startPoll() {
stopPoll();
S.timer = setInterval(() => {
if (!S.root || document.hidden || S.inFlight || S.busy) return;
loadState(true).then(() => softRender());
}, 5000); /* v1.21.6 静默5秒 */
}
function stopPoll() { if (S.timer) { clearInterval(S.timer); S.timer = 0;}}
const bodyEl = () => S.root && S.root.querySelector('[data-role="body"]');
const loadingHtml = `<div class="a86-wrap"><div class="a86-loading"><span class="a86-spin"></span>加载模拟行情…</div></div>`;
const emptyHtml = (msg, retry) => `<div class="a86-empty">${icon('coins', 34)}<br>${esc(msg)}` +
`${retry? '<br><button data-act="retry">重新加载</button>': ''}</div>`;
function paintBal() {
const el = S.root && S.root.querySelector('[data-role="bal"]');
if (el) el.textContent = fmtCents(moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']));
const dot = S.root && S.root.querySelector('[data-role="raceDot"]');
if (dot) dot.style.display = S.races.some(r => r.phase === 'live')? '': 'none';
}
function switchView(v) {
S.view = v;
if (v!== 'coin') S.detailId = null;
render();
}
function render() {
if (!S.root) return;
const body = bodyEl();
const scroll = body? body.scrollTop: 0;
const keep = {};
if (body) body.querySelectorAll('[data-keep]').forEach(el => { keep[el.dataset.keep] = el.value;});
S.root.querySelectorAll('.a86-tab').forEach(t =>
t.classList.toggle('on', t.dataset.view === S.view || (S.view === 'coin' && t.dataset.view === 'market')));
const title = S.root.querySelector('[data-role="title"]');
if (title) title.textContent = S.view === 'coin'? '币种详情': '加密市场·高波动·竞速';
({ market: viewMarket, hot: viewHot, vault: viewVault, race: viewRace, coin: viewCoin}[S.view] || viewMarket)();
if (body) {
body.querySelectorAll('[data-keep]').forEach(el => {
if (keep[el.dataset.keep]!== undefined && document.activeElement!== el) el.value = keep[el.dataset.keep];
});
body.scrollTop = scroll;
}
paintBal();
}
/* 轮询软刷新：价格原地更新+闪烁；结构变化或倒计时跨阶段才整页重绘（输入中/弹窗开着不打扰） */
function softRender() {
if (!S.root) return;
paintBal();
const sig = structSig();
const typing = S.root.contains(document.activeElement) &&
/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName || '');
if (sig!== S.structSig &&!S.sheetOpen &&!typing) { S.structSig = sig; render(); return;}
updatePricesInPlace();
updateCountdowns();
}
function structSig() {
return [
S.coins.map(c => c.id + ':' + (c.listed? 1: 0)).join(','),
S.holdings.map(h => h.coinId + ':' + h.qtyMicro).join(','),
S.events.map(eventKey).join(','),
S.races.map(r => r.id + ':' + r.phase).join(','),
S.myEntries.map(e => pick(e, ['race_id', 'id'], '')).join(','),
S.positions.length,
].join('|');
}
function updatePricesInPlace() {
if (!S.root) return;
S.coins.forEach(c => {
const prev = S.lastPx[c.id];
S.root.querySelectorAll(`[data-px="${CSS.escape(String(c.id))}"]`).forEach(el => {
const _t = fmtPrice(c.priceCents); if (el.textContent !== _t) el.textContent = _t; /* v1.21.6 消闪不闪底色 */
});
S.root.querySelectorAll(`[data-chg="${CSS.escape(String(c.id))}"]`).forEach(el => {
el.textContent = fmtBp(c.changeBp);
el.className = el.className.replace(/\b(up|down|flat)\b/g, '').trim() + ' ' + dirCls(c.changeBp);
if (el.classList.contains('c')) el.className = 'c ' + dirCls(c.changeBp);
});
S.lastPx[c.id] = c.priceCents;
});
}
function updateCountdowns() {
if (!S.root) return;
const now = Date.now();
S.root.querySelectorAll('[data-count-to]').forEach(el => {
const to = num(el.dataset.countTo);
const label = el.dataset.countLabel || '';
el.textContent = label + fmtCountdown(to - now);
});
}

/* ---------- 数据加载 ---------- */
async function loadState(silent) {
if (S.inFlight) return null;
S.inFlight = true;
const my = ++S.seq;
try {
const st = await api(B + '/state');
if (!S.root) return st;
S.state = (st && typeof st === 'object')? st: {};
S.config = (S.state.config && typeof S.state.config === 'object')? S.state.config: {};
S.coins = asList(pick(S.state, ['coins', 'coin_list', 'market'], [])).map(normCoin).filter(Boolean);
S.coins.forEach(c => {
const h = S.hist[c.id] || (S.hist[c.id] = []);
if (!h.length || h[h.length - 1]!== c.priceCents) h.push(c.priceCents);
if (h.length > 60) h.splice(0, h.length - 60);
});
S.holdings = asList(pick(S.state, ['holdings', 'my_holdings', 'vault', 'assets'], []))
.map(normHolding).filter(Boolean).filter(h => h.qtyMicro > 0);
S.events = asList(pick(S.state, ['events', 'announcements', 'notices'], []))
.filter(e => e && typeof e === 'object');
S.races = asList(pick(S.state, ['races', 'race_list'], [])).map(normRace).filter(Boolean);
S.myEntries = asList(pick(S.state, ['my_entries', 'my_races', 'entries'], []))
.filter(e => e && typeof e === 'object');
S.leaderboard = asList(pick(S.state, ['leaderboard', 'rankings', 'board'], []))
.map(normRankRow).filter(Boolean);
S.positions = asList(pick(S.state, ['positions', 'leverages', 'leverage', 'my_positions'], []))
.filter(p => p && typeof p === 'object');
if (!S.structSig) S.structSig = structSig();
paintBal();
return st;
} catch (e) {
if (!silent && my === S.seq) toast(friendlyErr(e, '加密市场'));
if (!S.state) S.state = { __err: friendlyErr(e, '加密市场')};
return null;
} finally { S.inFlight = false;}
}
function stateGate() {
if (!S.state) { bodyEl().innerHTML = loadingHtml; return true;}
if (S.state.__err &&!S.coins.length) {
bodyEl().innerHTML = `<div class="a86-wrap"><div class="a86-card">${emptyHtml(S.state.__err, true)}</div></div>`;
return true;
}
return false;
}

/* ---------- 公共片段 ---------- */
function bannerHtml() {
const dismissed = dismissedEvents();
const ev = S.events.find(e =>!dismissed.includes(eventKey(e)));
if (!ev) return '';
return `<div class="a86-banner">${icon('bell', 19)}
<div class="t"><b>${esc(pick(ev, ['title'], '事件公告'))}</b>${esc(pick(ev, ['body', 'content', 'text'], ''))}
${ev.created_at? `<small> ${esc(fmtTime(ev.created_at))}</small>`: ''}</div>
<button class="x" data-act="dismiss-event" data-id="${esc(eventKey(ev))}" aria-label="关闭公告">${icon('x', 15)}</button></div>`;
}
function sparkSvg(coin, w, h) {
const pts = S.hist[coin.id] || [coin.priceCents];
const data = pts.length > 1? pts: [coin.priceCents, coin.priceCents];
const min = Math.min(...data), max = Math.max(...data), span = (max - min) || 1;
const step = w / (data.length - 1);
const line = data.map((v, i) =>
(i * step).toFixed(1) + ',' + (h - 3 - (v - min) / span * (h - 6)).toFixed(1)).join(' ');
const color = num(coin.changeBp) < 0? '#12a150': '#f23645';
return `<svg class="a86-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="${line}"/></svg>`;
}
function coinRow(c) {
const hot = isHot(c);
return `<button class="a86-coin" data-act="open-coin" data-id="${esc(c.id)}">
<span class="a86-coin-ico${hot? ' hot': ''}">${esc((c.code || c.name).slice(0, 2).toUpperCase())}</span>
<span class="a86-coin-main">
<span class="a86-coin-name">${esc(c.name)}<span class="code">${esc(c.code)}</span>
${hot? '<span class="a86-tag hot">高波动</span>': ''}${c.listed? '': '<span class="a86-tag off">已下架</span>'}
${c.traits.slice(0, 2).map(t => `<span class="a86-tag">${esc(t)}</span>`).join('')}</span>
<span class="a86-coin-sub"><span>波动 ${c.volBp == null? '--': (c.volBp / 100).toFixed(1) + '%'}</span>
<span>供应 ${fmtSupply(c.supply)}</span></span></span>
${sparkSvg(c, 56, 26)}
<span class="a86-coin-px"><span class="p" data-px="${esc(c.id)}">${fmtPrice(c.priceCents)}</span><br>
<span class="c ${dirCls(c.changeBp)}" data-chg="${esc(c.id)}">${fmtBp(c.changeBp)}</span></span></button>`;
}
function assetHtml() {
const vaultCents = S.holdings.reduce((s, h) => s + h.valueCents, 0);
const pnl = S.holdings.reduce((s, h) => s + (h.pnlCents || 0), 0);
const wallet = moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']);
const listed = S.coins.filter(c => c.listed).length;
return `<div class="a86-asset">
<div class="cap">${icon('vault', 14)}云端仓库估值（纯虚拟）<span style="margin-left:auto" class="a86-live"><i></i>秒级刷新</span></div>
<div class="total">${fmtMoney(vaultCents)}</div>
<div class="grid">
<div><label>${icon('wallet', 12)}钱包可用</label><span>${fmtCents(wallet)}</span></div>
<div><label>${icon('chart', 12)}持仓浮盈</label><span class="${pnl > 0? 'a86-up': pnl < 0? 'a86-down': ''}" style="color:${pnl === 0? '#fff': ''}">${pnl > 0? '+': ''}${fmtMoney(pnl)}</span></div>
<div><label>${icon('coins', 12)}在架币种</label><span>${listed} / ${S.coins.length}</span></div>
<div><label>${icon('flag', 12)}竞速场次</label><span>${S.races.filter(r => r.phase!== 'done').length} 场</span></div>
</div></div>`;
}
function eventsCardHtml(limit) {
if (!S.events.length) return '';
return `<div class="a86-card"><h3>${icon('bell', 17)}事件公告</h3>
${S.events.slice(0, limit || 5).map(e => `<div class="a86-event">
<b>${icon('zap', 15)}${esc(pick(e, ['title'], '事件公告'))}</b>
${pick(e, ['body', 'content', 'text'], '')? `<p>${esc(pick(e, ['body', 'content', 'text'], ''))}</p>`: ''}
${e.created_at? `<small>${esc(fmtTime(e.created_at))}</small>`: ''}</div>`).join('')}
<p class="a86-note">事件由站长在后台发布，仅影响站内模拟行情演示。${DISCLAIMER}</p></div>`;
}
function rankRowsHtml(rows) {
if (!rows.length) return `<div class="a86-empty">${icon('trophy', 30)}<br>暂无排名数据，竞速结算后在这里公布</div>`;
return rows.map(r => `<div class="a86-rank-row${r.isMe? ' me': ''}">
<span class="a86-rank-no${r.rank <= 3? ' r' + r.rank: ''}">${r.rank}</span>
<span class="grow" style="flex:1;min-width:0"><b>${esc(r.name)}</b>${r.isMe? ' <span class="a86-tag">我</span>': ''}
${r.valueCents!= null? `<div class="a86-sub">资产 ${fmtMoney(r.valueCents)}</div>`: ''}</span>
<span style="text-align:right">${r.returnBp!= null? `<b class="a86-${dirCls(r.returnBp)}">${fmtBp(r.returnBp)}</b>`: ''}
${r.score!= null? `<div class="a86-sub">得分 ${esc(r.score)}</div>`: ''}</span></div>`).join('');
}

/* ---------- 行情 ---------- */
function sortedCoins() {
let list = S.coins.slice();
const kw = S.kw.trim().toLowerCase();
if (kw) list = list.filter(c =>
c.name.toLowerCase().includes(kw) || c.code.toLowerCase().includes(kw));
if (S.sort === 'change') list.sort((a, b) => num(b.changeBp) - num(a.changeBp));
else if (S.sort === 'vol') list.sort((a, b) => num(b.volBp) - num(a.volBp));
else if (S.sort === 'price') list.sort((a, b) => b.priceCents - a.priceCents);
else list.sort((a, b) => (b.listed - a.listed) || num(b.volBp) - num(a.volBp));
return list;
}
function viewMarket() {
if (stateGate()) return;
const list = sortedCoins();
bodyEl().innerHTML = `<div class="a86-wrap">${bannerHtml()}${assetHtml()}
<div class="a86-search">${icon('search', 17)}<input data-keep="kw" data-f="kw" placeholder="搜币名 / 代码" value="${esc(S.kw)}" autocomplete="off"></div>
<div class="a86-chips">${[['default', '默认'], ['change', '涨幅'], ['vol', '波动'], ['price', '价格']]
.map(([k, t]) => `<button class="a86-chipbtn${S.sort === k? ' on': ''}" data-act="sort" data-id="${k}">${t}</button>`).join('')}
<span class="a86-live" style="margin-left:auto"><i></i>实时模拟行情</span></div>
<div class="a86-card"><h3>${icon('coins', 17)}全部币种<span class="a86-more" data-act="goto" data-id="hot">高波动专区 ›</span></h3>
${list.length? list.map(coinRow).join(''): emptyHtml(S.kw? '没有匹配的币种': '暂无币种，站长上新后这里会自动出现', false)}
<p class="a86-note">点币种进入详情买入 / 杠杆。所有币种、价格与收益均为站内模拟行情。${DISCLAIMER}</p></div>
${eventsCardHtml(5)}</div>`;
}

/* ---------- 高波动专区 ---------- */
function viewHot() {
if (stateGate()) return;
const th = hotThreshold();
let hot = S.coins.filter(c => c.listed && isHot(c)).sort((a, b) => num(b.volBp) - num(a.volBp));
const fallback =!hot.length;
if (fallback) hot = S.coins.filter(c => c.listed).sort((a, b) => num(b.volBp) - num(a.volBp)).slice(0, 6);
bodyEl().innerHTML = `<div class="a86-wrap">${bannerHtml()}
<div class="a86-card" style="border-color:rgba(245,181,68,.45)"><h3>${icon('flame', 17)}高波动专区<span class="a86-tag hot">波动 ≥ ${(th / 100).toFixed(0)}%</span></h3>
<p class="a86-sub">这里的币种秒级大起大落，杠杆仓位可能快速触及强平。先想清楚能承受的虚拟亏损再下单。</p>
<div class="a86-warn">${icon('alert', 16)}<span>高波动 + 杠杆 = 保证金可能瞬间归零。练手可以，别当真。${DISCLAIMER}</span></div></div>
<div class="a86-card"><h3>${icon('gauge', 17)}${fallback? '当前波动最高的币种': '高波动币种'}<span class="a86-live" style="margin-left:auto"><i></i>秒级刷新</span></h3>
${hot.length? hot.map(c => `<div>
${coinRow(c)}
<div class="a86-row" style="padding:0 2px 12px 51px">
<span class="a86-sub grow">波动强度</span>
<span class="a86-volbar" style="flex:2"><i style="width:${Math.min(100, num(c.volBp) / 50)}%"></i></span>
<b class="${num(c.volBp) >= th? 'a86-up': ''}">${c.volBp == null? '--': (c.volBp / 100).toFixed(1) + '%'}</b>
<button class="a86-btn small buy" data-act="open-coin" data-id="${esc(c.id)}">交易</button></div></div>`).join('')
: emptyHtml('暂无在架币种', false)}
</div>${eventsCardHtml(3)}</div>`;
}

/* ---------- 云端仓库 ---------- */
function holdingHtml(h) {
const c = h.coin;
return `<div class="a86-hold">
<div class="a86-hold-head">
<span class="a86-coin-ico${c && isHot(c)? ' hot': ''}">${esc((h.code || h.name).slice(0, 2).toUpperCase())}</span>
<span style="flex:1;min-width:0">
<span class="a86-coin-name">${esc(h.name)}<span class="code">${esc(h.code)}</span>
${c &&!c.listed? '<span class="a86-tag off">已下架</span>': ''}</span>
<span class="a86-coin-sub"><span>持有 ${fmtQty(h.qtyMicro)} 枚</span>
<span>现价 <span data-px="${esc(h.coinId)}">${fmtPrice(h.priceCents)}</span></span></span></span>
<span class="a86-hold-amt"><div class="p">${fmtMoney(h.valueCents)}</div>
<div class="a a86-${h.pnlCents == null? 'flat': dirCls(h.pnlCents)}">${h.pnlCents == null? '浮盈 --'
: (h.pnlCents > 0? '+': '') + fmtMoney(h.pnlCents) + (h.pnlBp!= null? '（' + fmtBp(h.pnlBp) + '）': '')}</div></span>
</div>
<div class="a86-hold-meta">
<span>成本均价 <b>${h.avgCents == null? '--': fmtPrice(h.avgCents)}</b></span>
<span>投入成本 <b>${fmtCents(h.costCents)}</b></span>
<span>24h <b class="a86-${c? dirCls(c.changeBp): 'flat'}" ${c? `data-chg="${esc(c.id)}"`: ''}>${c? fmtBp(c.changeBp): '--'}</b></span>
</div>
<div class="a86-hold-actions">
<button class="a86-btn buy" data-act="open-coin" data-id="${esc(h.coinId)}">加仓</button>
<button class="a86-btn sell" data-act="sell" data-id="${esc(h.coinId)}">卖出</button>
</div></div>`;
}
function positionHtml(p) {
const coin = coinById(pick(p, ['coin_id', 'cid'], '')) || coinByCode(pick(p, ['code', 'symbol'], ''));
const side = String(pick(p, ['side', 'direction'], '')).toLowerCase();
const isLong = /long|buy|多/.test(side);
const pnl = moneyOf(p, ['pnl', 'profit', 'unrealized_pnl']);
const liq = moneyOf(p, ['liq_price', 'liquidation_price', 'force_price']);
return `<div class="a86-hold"><div class="a86-hold-head">
<span class="a86-coin-ico">${esc(((coin && coin.code) || pick(p, ['code'], '??')).slice(0, 2).toUpperCase())}</span>
<span style="flex:1;min-width:0"><span class="a86-coin-name">${esc(coin? coin.name: pick(p, ['name'], '杠杆仓位'))}
<span class="a86-tag ${isLong? 'danger': 'ok'}">${isLong? '做多': '做空'} ${esc(pick(p, ['leverage', 'lev'], ''))}x</span></span>
<span class="a86-coin-sub"><span>保证金 ${fmtCents(moneyOf(p, ['margin', 'margin_amount']))}</span>
<span>开仓 ${fmtCents(moneyOf(p, ['entry_price', 'open_price', 'price']))}</span>
${liq!= null? `<span>强平价 ${fmtPrice(liq)}</span>`: ''}</span></span>
<span class="a86-hold-amt"><div class="p a86-${pnl == null? 'flat': dirCls(pnl)}">${pnl == null? '--': (pnl > 0? '+': '') + fmtMoney(pnl)}</div>
<div class="a a86-flat">浮动盈亏</div></span></div><button class="a86-btn" data-act="lev-close" data-id="${esc(p.id)}" style="margin-top:8px">平仓结算</button></div>`;
}
function viewVault() {
if (stateGate()) return;
const vaultCents = S.holdings.reduce((s, h) => s + h.valueCents, 0);
const cost = S.holdings.reduce((s, h) => s + (h.costCents || 0), 0);
const pnl = vaultCents - cost;
bodyEl().innerHTML = `<div class="a86-wrap">${bannerHtml()}${assetHtml()}
<div class="a86-card"><h3>${icon('vault', 17)}云端仓库<span class="a86-sub" style="margin-left:auto">持仓存云端，换设备不丢</span></h3>
<div class="a86-kv">
<div><label>仓库估值</label><span>${fmtMoney(vaultCents)}</span></div>
<div><label>投入成本</label><span>${fmtMoney(cost)}</span></div>
<div><label>总浮盈</label><span class="a86-${dirCls(pnl)}">${pnl > 0? '+': ''}${fmtMoney(pnl)}</span></div>
</div>
${S.holdings.length? S.holdings.map(holdingHtml).join('')
: emptyHtml('仓库还是空的，去加密市场买入第一枚虚拟币吧', false)}
<p class="a86-note">卖出按卖出瞬间服务端模拟价结算回钱包，以服务端结果为准。${DISCLAIMER}</p></div>
${S.positions.length? `<div class="a86-card"><h3>${icon('zap', 17)}杠杆仓位</h3>
${S.positions.map(positionHtml).join('')}
<p class="a86-note">仓位盈亏与强平以服务端结算为准，高波动下保证金可能快速归零。</p></div>`: ''}
</div>`;
}

/* ---------- 币种详情：买入 / 杠杆 / 卖出 ---------- */
function viewCoin() {
if (stateGate()) return;
const c = coinById(S.detailId);
if (!c) { S.view = 'market'; viewMarket(); return;}
const h = S.holdings.find(x => String(x.coinId) === String(c.id));
const maxLev = num(pick(S.config, ['max_leverage', 'leverage_max'], 0)) || 50;
const levOpts = [2, 5, 10, 20, 50].filter(x => x <= maxLev);
if (!levOpts.includes(S.levX)) S.levX = levOpts[levOpts.length - 1] || 2;
bodyEl().innerHTML = `<div class="a86-wrap">
<button class="a86-btn gray small" data-act="goto" data-id="market">${icon('back', 15)}返回行情</button>
<div class="a86-card" style="margin-top:12px">
<div class="a86-row"><span class="a86-coin-ico${isHot(c)? ' hot': ''}" style="width:46px;height:46px;font-size:15px">${esc((c.code || c.name).slice(0, 2).toUpperCase())}</span>
<span class="grow"><span class="a86-coin-name" style="font-size:18px">${esc(c.name)}<span class="code">${esc(c.code)}</span>
${isHot(c)? '<span class="a86-tag hot">高波动</span>': ''}${c.listed? '<span class="a86-tag ok">在架</span>': '<span class="a86-tag off">已下架</span>'}</span>
${c.desc? `<span class="a86-coin-sub">${esc(c.desc)}</span>`: ''}</span>
<span class="a86-live"><i></i>秒级刷新</span></div>
<div style="margin-top:14px"><span class="a86-bigpx" data-px="${esc(c.id)}">${fmtPrice(c.priceCents)}</span>
<span class="c a86-${dirCls(c.changeBp)}" data-chg="${esc(c.id)}" style="font-size:15px;font-weight:800">${fmtBp(c.changeBp)}</span></div>
<div style="margin-top:8px">${sparkSvg(c, 320, 64)}</div>
<div class="a86-kv">
<div><label>波动率</label><span>${c.volBp == null? '--': (c.volBp / 100).toFixed(2) + '%'}</span></div>
<div><label>总供应</label><span>${fmtSupply(c.supply)} 枚</span></div>
<div><label>市值估算</label><span>${c.supply? fmtMoney(Math.round(num(c.supply) * c.priceCents)): '--'}</span></div>
</div>
${c.traits.length? `<div class="a86-row" style="margin-top:12px">${c.traits.map(t => `<span class="a86-tag">${esc(t)}</span>`).join('')}</div>`: ''}
${h? `<div class="a86-est"><div class="row"><span>云端仓库持有</span><b>${fmtQty(h.qtyMicro)} 枚 · ${fmtMoney(h.valueCents)}</b></div>
<div class="row"><span>浮盈</span><b class="a86-${h.pnlCents == null? 'flat': dirCls(h.pnlCents)}">${h.pnlCents == null? '--': (h.pnlCents > 0? '+': '') + fmtMoney(h.pnlCents)}</b></div></div>`: ''}
</div>

<div class="a86-card"><h3>${icon('coins', 17)}买入（现货）</h3>
<div class="a86-field"><label>买入金额（虚拟 ¥）</label>
<div class="a86-input a86-amt-input"><input data-keep="buyYuan" data-f="buyYuan" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.buyYuan)}"><span class="unit">¥</span></div></div>
<div class="a86-quick">${[100, 500, 1000, 5000].map(v =>
`<button class="a86-chipbtn" data-act="quick-buy" data-id="${v}">¥${v}</button>`).join('')}</div>
<div class="a86-est" data-role="buyEst">${buyEstHtml(c)}</div>
<button class="a86-btn buy block" style="margin-top:13px" data-act="buy" ${c.listed? '': 'disabled'}>${c.listed? '买入 ' + esc(c.code || c.name): '已下架，不可买入'}</button>
${h? `<button class="a86-btn sell block" style="margin-top:10px" data-act="sell" data-id="${esc(c.id)}">卖出持仓（${fmtQty(h.qtyMicro)} 枚）</button>`: ''}
</div>

<div class="a86-card"><h3>${icon('zap', 17)}杠杆交易<span class="a86-tag hot">高风险</span></h3>
<div class="a86-seg">
<button class="${S.levSide === 'long'? 'on long': ''}" data-act="lev-side" data-id="long">做多（看涨）</button>
<button class="${S.levSide === 'short'? 'on short': ''}" data-act="lev-side" data-id="short">做空（看跌）</button></div>
<div class="a86-field"><label>保证金（虚拟 ¥）</label>
<div class="a86-input"><input data-keep="levMargin" data-f="levMargin" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.levMargin)}"><span class="unit">¥</span></div></div>
<div class="a86-field"><label>杠杆倍数（最高 ${maxLev}x）</label>
<div class="a86-quick" style="margin-top:0">${levOpts.map(x =>
`<button class="a86-chipbtn${S.levX === x? ' on': ''}" data-act="lev-x" data-id="${x}">${x}x</button>`).join('')}</div></div>
<div class="a86-est" data-role="levEst">${levEstHtml(c)}</div>
<button class="a86-btn solid block" style="margin-top:13px" data-act="leverage" ${c.listed? '': 'disabled'}>开${S.levSide === 'long'? '多': '空'}仓 ${S.levX}x</button>
<p class="a86-note">杠杆放大盈亏，价格反向波动约 ${(100 / S.levX).toFixed(1)}% 即可亏光保证金并可能被强平，以服务端结算为准。${DISCLAIMER}</p></div>
</div>`;
}
function buyEstHtml(c) {
const amt = Math.round(num(S.buyYuan) * 100);
const qty = amt > 0 && c.priceCents > 0? amt / c.priceCents: 0;
return `<div class="row"><span>预计到账</span><b>${qty? qty.toLocaleString('zh-CN', { maximumFractionDigits: 6}) + ' 枚': '--'}</b></div>
<div class="row"><span>参考价</span><b data-px="${esc(c.id)}">${fmtPrice(c.priceCents)}</b></div>
<div class="row"><span>到账位置</span><b>云端仓库</b></div>`;
}
function levEstHtml(c) {
const margin = Math.round(num(S.levMargin) * 100);
const notional = margin * S.levX;
const liqMove = 100 / S.levX;
const liqPx = S.levSide === 'long'
? Math.round(c.priceCents * (1 - 1 / S.levX)): Math.round(c.priceCents * (1 + 1 / S.levX));
return `<div class="row"><span>名义仓位</span><b>${margin? fmtMoney(notional): '--'}</b></div>
<div class="row"><span>强平参考价（约反向 ${liqMove.toFixed(1)}%）</span><b class="a86-up">${fmtPrice(Math.max(0, liqPx))}</b></div>
<div class="row"><span>最大亏损</span><b>${margin? fmtMoney(margin) + '（全部保证金）': '--'}</b></div>`;
}

/* ---------- 竞速场 ---------- */
function racePhaseTag(r) {
if (r.phase === 'live') return '<span class="a86-tag danger">进行中</span>';
if (r.phase === 'done') return '<span class="a86-tag off">已结束</span>';
return '<span class="a86-tag ok">报名中</span>';
}
function raceCardHtml(r) {
const mine = myEntryOf(r.id);
const now = Date.now();
const count = r.phase === 'open' && r.startsAt > now
? `<span class="a86-count" data-count-to="${r.startsAt}" data-count-label="距开赛 ">${icon('clock', 14)}距开赛 ${fmtCountdown(r.startsAt - now)}</span>`
: r.phase === 'live' && r.endsAt > now
? `<span class="a86-count" data-count-to="${r.endsAt}" data-count-label="距结束 ">${icon('clock', 14)}距结束 ${fmtCountdown(r.endsAt - now)}</span>`
: '';
const myRank = mine? pick(mine, ['rank', 'position'], null): null;
const myRet = mine && mine.return_bp!= null? num(mine.return_bp): null;
return `<div class="a86-race${r.phase === 'live'? ' live': ''}">
<div class="a86-race-head"><span class="a86-race-title">${esc(r.title)}</span>${racePhaseTag(r)}
${mine? '<span class="a86-tag">已报名</span>': ''}${count}</div>
${r.desc? `<p class="a86-sub" style="margin:6px 0 0">${esc(r.desc)}</p>`: ''}
<div class="a86-hold-meta">
<span>报名费 <b>${r.feeCents == null? '免费': fmtMoney(r.feeCents)}</b></span>
${r.capitalCents!= null? `<span>虚拟本金 <b>${fmtMoney(r.capitalCents)}</b></span>`: ''}
${r.prizeCents!= null? `<span>奖池 <b>${fmtMoney(r.prizeCents)}</b></span>`: ''}
${r.participants!= null? `<span>参赛 <b>${esc(r.participants)}${r.capacity? ' / ' + esc(r.capacity): ''} 人</b></span>`: ''}
${r.startsAt? `<span>开赛 <b>${fmtTime(r.startsAt)}</b></span>`: ''}
${r.endsAt? `<span>结束 <b>${fmtTime(r.endsAt)}</b></span>`: ''}
${myRank!= null? `<span>我的名次 <b>第 ${esc(myRank)} 名</b></span>`: ''}
${myRet!= null? `<span>我的收益 <b class="a86-${dirCls(myRet)}">${fmtBp(myRet)}</b></span>`: ''}
</div>
<div class="a86-hold-actions">
${r.phase!== 'done' &&!mine? `<button class="a86-btn solid" data-act="race-join" data-id="${esc(r.id)}">报名参赛${r.feeCents? ' · ' + fmtMoney(r.feeCents): ''}</button>`: ''}
${r.phase === 'live' && mine? `<button class="a86-btn buy" data-act="race-trade-open" data-id="${esc(r.id)}">竞速交易</button>`: ''}
${r.phase === 'done'? `<button class="a86-btn" data-act="race-replay" data-id="${esc(r.id)}">${icon('play', 15)}回放</button>`: ''}
${r.rankings.length? `<button class="a86-btn gray" data-act="race-rank" data-id="${esc(r.id)}">${icon('trophy', 15)}本场排名</button>`: ''}
</div>
<div data-role="racePanel-${esc(r.id)}"></div>
</div>`;
}
function viewRace() {
if (stateGate()) return;
const order = { live: 0, open: 1, done: 2};
const races = S.races.slice().sort((a, b) => order[a.phase] - order[b.phase]);
bodyEl().innerHTML = `<div class="a86-wrap">${bannerHtml()}
<div class="a86-card"><h3>${icon('flag', 17)}竞速场<span class="a86-live" style="margin-left:auto"><i></i>秒级刷新</span></h3>
<p class="a86-sub">报名后用虚拟本金在限定时间内交易，收益率高者胜。报名费与奖金均为站内虚拟金额。${DISCLAIMER}</p>
<div style="margin-top:12px">${races.length? races.map(raceCardHtml).join('')
: emptyHtml('暂无竞速场次，站长开赛后这里会自动出现', false)}</div></div>
<div class="a86-card"><h3>${icon('trophy', 17)}竞速排行榜</h3>
${rankRowsHtml(S.leaderboard)}
<p class="a86-note">排名以服务端结算为准。已结束场次可点「回放」重温名次揭晓。</p></div>
${eventsCardHtml(3)}</div>`;
}
function raceTradePanelHtml(r) {
const listed = S.coins.filter(c => c.listed);
if (!S.raceCoin ||!listed.some(c => String(c.id) === String(S.raceCoin)))
S.raceCoin = listed.length? listed[0].id: '';
return `<div class="a86-est" style="margin-top:12px">
<div class="row"><span>竞速交易 · ${esc(r.title)}</span><b>虚拟本金内操作</b></div>
<div class="a86-field"><label>币种</label><div class="a86-input"><select data-keep="raceCoin" data-f="raceCoin">
${listed.map(c => `<option value="${esc(c.id)}"${String(c.id) === String(S.raceCoin)? ' selected': ''}>${esc(c.name)} ${esc(c.code)} · ${fmtPrice(c.priceCents)}</option>`).join('')}
</select></div></div>
<div class="a86-field"><label>方向</label><div class="a86-seg">
<button class="${S.raceSide === 'buy'? 'on long': ''}" data-act="race-side" data-id="buy" data-race="${esc(r.id)}">买入</button>
<button class="${S.raceSide === 'sell'? 'on short': ''}" data-act="race-side" data-id="sell" data-race="${esc(r.id)}">卖出</button></div></div>
<div class="a86-field"><label>金额（虚拟 ¥）</label>
<div class="a86-input"><input data-keep="raceYuan" data-f="raceYuan" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.raceYuan)}"><span class="unit">¥</span></div></div>
<button class="a86-btn ${S.raceSide === 'buy'? 'buy': 'sell'} block" style="margin-top:13px" data-act="race-trade" data-id="${esc(r.id)}">确认${S.raceSide === 'buy'? '买入': '卖出'}</button>
</div>`;
}

/* ---------- 确认弹窗（无全局支付盘时的回退，仿 wealth1186） ---------- */
function confirmSheet(title, rows, opts = {}) {
return new Promise(resolve => {
S.sheetOpen = true;
const mask = document.createElement('div');
mask.className = 'a86-mask';
mask.innerHTML = `<div class="a86-sheet" role="dialog" aria-label="${esc(title)}">
<h3>${icon(opts.icon || 'shield', 19)}${esc(title)}</h3>
<div class="desc">${esc(opts.desc || DISCLAIMER + '请确认后输入支付密码。')}</div>
<div class="a86-confirm-kv">${rows.map(([k, v, cls]) =>
`<div class="${cls || ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
${opts.warn? `<div class="a86-warn">${icon('alert', 16)}<span>${esc(opts.warn)}</span></div>`: ''}
${opts.extraHtml || ''}
${opts.needPay === false? '': `<div class="a86-field"><label>支付密码</label>
<div class="a86-input"><input type="password" data-f="payPwd" autocomplete="current-password" placeholder="请输入支付密码">
<button class="eye" data-act="eye" aria-label="显示或隐藏密码">${icon('eye', 19)}</button></div></div>`}
<div class="a86-sheet-actions">
<button class="a86-btn gray" data-x="cancel">取消</button>
<button class="a86-btn solid" data-x="ok">${esc(opts.okText || '确认')}</button>
</div></div>`;
S.root.appendChild(mask);
const done = v => { mask.remove(); S.sheetOpen = false; resolve(v);};
mask.addEventListener('click', e => {
const eye = e.target.closest('[data-act="eye"]');
if (eye) {
const inp = mask.querySelector('[data-f="payPwd"]');
inp.type = inp.type === 'password'? 'text': 'password';
inp.focus(); return;
}
const pct = e.target.closest('[data-pct]');
if (pct && opts.onPct) { opts.onPct(num(pct.dataset.pct), mask); return;}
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
async function askPayPassword(title, sub, rows, anchor, warn) {
if (typeof window.pinPadAsk === 'function') {
try {
const pw = await window.pinPadAsk({ title, sub, anchor: anchor || S.root});
return pw || null;
} catch { /* 支付盘异常则回退密码框 */}
}
const f = await confirmSheet(title, rows, { okText: '确认支付', icon: 'lock', warn});
return f? f.payPwd: null;
}
const walletCents = () => moneyOf(S.state || {}, ['wallet', 'balance', 'wallet_balance', 'available']);

/* ---------- 交易动作 ---------- */
async function doBuy(anchor) {
if (S.busy) return;
const c = coinById(S.detailId);
if (!c ||!c.listed) { toast('该币种已下架'); return;}
const amt = Math.round(num(S.buyYuan) * 100);
if (!amt || amt <= 0) { toast('请输入买入金额'); return;}
const wallet = walletCents();
if (wallet!= null && amt > wallet) { toast('钱包可用余额不足（' + fmtMoney(wallet) + '）'); return;}
const qty = c.priceCents > 0? amt / c.priceCents: 0;
const rows = [['币种', c.name + ' ' + c.code], ['参考价', fmtPrice(c.priceCents)],
['买入金额', fmtMoney(amt), 'total'],
['预计到账', qty.toLocaleString('zh-CN', { maximumFractionDigits: 6}) + ' 枚（云端仓库）']];
const pw = await askPayPassword('买入确认', c.name + ' · ' + fmtMoney(amt), rows, anchor);
if (!pw) return;
if (!S.pendingIdem || S.pendingIdem.cid!== String(c.id) || S.pendingIdem.amt!== amt)
S.pendingIdem = { cid: String(c.id), amt, key: idem()};
S.busy = true;
try {
const r = await api(B + '/buy', {
method: 'POST',
body: { coin_id: c.id, amount_cents: amt, pay_password: pw, idem_key: S.pendingIdem.key},
});
S.pendingIdem = null; S.buyYuan = '';
toast((r && r.msg) || '买入成功，已存入云端仓库');
await loadState(true); S.structSig = structSig(); switchView('vault');
} catch (e) { toast(friendlyErr(e, '买入'));}
S.busy = false;
}
async function doSell(coinId) {
if (S.busy) return;
const h = S.holdings.find(x => String(x.coinId) === String(coinId));
if (!h) { toast('仓库里没有这个币种'); return;}
let pct = 100;
const extraHtml = `<div class="a86-field"><label>卖出比例</label>
<div class="a86-quick" style="margin-top:0">${[25, 50, 75, 100].map(p =>
`<button class="a86-chipbtn${p === 100? ' on': ''}" data-pct="${p}">${p === 100? '全部': p + '%'}</button>`).join('')}</div></div>
<div class="a86-field"><label>卖出数量（枚，可改）</label>
<div class="a86-input"><input data-f="sellQty" type="number" inputmode="decimal" min="0" value="${fmtQty(h.qtyMicro).replace(/,/g, '')}"><span class="unit">枚</span></div></div>`;
const f = await confirmSheet('卖出确认', [
['币种', h.name + ' ' + h.code],
['持有', fmtQty(h.qtyMicro) + ' 枚'],
['参考价', fmtPrice(h.priceCents)],
['仓库估值', fmtMoney(h.valueCents), 'total'],
], {
okText: '确认卖出', icon: 'coins', needPay: false,
desc: DISCLAIMER + '按卖出瞬间服务端模拟价结算回钱包。',
extraHtml,
onPct: (p, mask) => {
pct = p;
mask.querySelectorAll('[data-pct]').forEach(b => b.classList.toggle('on', num(b.dataset.pct) === p));
const inp = mask.querySelector('[data-f="sellQty"]');
if (inp) inp.value = String(Math.floor(h.qtyMicro * p / 100) / 1e6);
},
});
if (!f) return;
const qtyMicro = Math.round(num(f.sellQty) * 1e6);
if (!qtyMicro || qtyMicro <= 0) { toast('请输入卖出数量'); return;}
if (qtyMicro > h.qtyMicro) { toast('卖出数量超过持有（' + fmtQty(h.qtyMicro) + ' 枚）'); return;}
S.busy = true;
try {
const r = await api(B + '/sell', {
method: 'POST', body: { coin_id: h.coinId, qty_micro: qtyMicro},
});
toast((r && r.msg) || '卖出成功，已结算回钱包');
await loadState(true); S.structSig = structSig(); render();
} catch (e) { toast(friendlyErr(e, '卖出'));}
S.busy = false;
}
async function doLeverage(anchor) {
if (S.busy) return;
const c = coinById(S.detailId);
if (!c ||!c.listed) { toast('该币种已下架'); return;}
const margin = Math.round(num(S.levMargin) * 100);
if (!margin || margin <= 0) { toast('请输入保证金'); return;}
const wallet = walletCents();
if (wallet!= null && margin > wallet) { toast('钱包可用余额不足（' + fmtMoney(wallet) + '）'); return;}
const sideTxt = S.levSide === 'long'? '做多': '做空';
const rows = [['币种', c.name + ' ' + c.code], ['方向 / 杠杆', sideTxt + ' ' + S.levX + 'x'],
['保证金', fmtMoney(margin), 'total'], ['名义仓位', fmtMoney(margin * S.levX)]];
const pw = await askPayPassword('杠杆开仓确认',
c.name + ' ' + sideTxt + ' ' + S.levX + 'x · 保证金 ' + fmtMoney(margin), rows, anchor,
'价格反向波动约 ' + (100 / S.levX).toFixed(1) + '% 即可亏光保证金并可能被强平。' + DISCLAIMER);
if (!pw) return;
S.busy = true;
try {
const r = await api(B + '/leverage', {
method: 'POST',
body: { coin_id: c.id, side: S.levSide, margin_cents: margin, leverage: S.levX, lev: S.levX, pay_password: pw, idem_key: idem()},
});
S.levMargin = '';
toast((r && r.msg) || '开仓成功');
await loadState(true); S.structSig = structSig(); switchView('vault');
} catch (e) { toast(friendlyErr(e, '杠杆开仓'));}
S.busy = false;
}
async function doLevClose(id){ if(S.busy) return; S.busy=true; try{ const r=await api(B+'/leverage/close',{method:'POST',body:{leverage_id:num(id)}}); toast((r&&r.msg)||'平仓成功，已结算回钱包'); await loadState(true); S.structSig=structSig(); render(); }catch(e){ toast(friendlyErr(e,'杠杆平仓')); } S.busy=false; }
async function doRaceJoin(raceId, anchor) {
if (S.busy) return;
const r = raceById(raceId);
if (!r) return;
const rows = [['场次', r.title],
['报名费', r.feeCents == null? '免费': fmtMoney(r.feeCents), 'total'],
['虚拟本金', r.capitalCents == null? '以服务端为准': fmtMoney(r.capitalCents)],
['开赛时间', r.startsAt? fmtTime(r.startsAt): '以服务端为准']];
const pw = await askPayPassword('竞速报名确认', r.title +
(r.feeCents? ' · 报名费 ' + fmtMoney(r.feeCents): ' · 免费报名'), rows, anchor);
if (!pw) return;
S.busy = true;
try {
const res = await api(B + '/race/join', {
method: 'POST', body: { race_id: r.id, pay_password: pw},
});
toast((res && res.msg) || '报名成功，开赛后在这里交易');
await loadState(true); S.structSig = structSig(); render();
} catch (e) { toast(friendlyErr(e, '竞速报名'));}
S.busy = false;
}
async function doRaceTrade(raceId) {
if (S.busy) return;
const r = raceById(raceId);
const c = coinById(S.raceCoin);
if (!r ||!c) { toast('请选择币种'); return;}
const amt = Math.round(num(S.raceYuan) * 100);
if (!amt || amt <= 0) { toast('请输入交易金额'); return;}
S.busy = true;
try {
const res = await api(B + '/race/trade', {
method: 'POST',
body: { race_id: r.id, coin_id: c.id, side: S.raceSide, amount_cents: amt},
});
S.raceYuan = '';
toast((res && res.msg) || '竞速交易成功');
await loadState(true); S.structSig = structSig(); render();
} catch (e) { toast(friendlyErr(e, '竞速交易'));}
S.busy = false;
}

/* ---------- 竞速回放 / 本场排名 ---------- */
function openReplay(r) {
/* 优先服务端回放流水；没有则用真实排名逐名揭晓，不编造过程数据 */
let steps = [];
if (r.replay.length) {
steps = r.replay.map((t, i) => ({
title: String(pick(t, ['title', 'name', 'nickname', 'user_name'], '第 ' + (i + 1) + ' 步')),
sub: String(pick(t, ['body', 'desc', 'action', 'text'], '')) ||
[pick(t, ['side'], ''), pick(t, ['code', 'coin_code'], ''),
moneyOf(t, ['amount', 'value'])!= null? fmtMoney(moneyOf(t, ['amount', 'value'])): '']
.filter(Boolean).join(' · '),
time: pick(t, ['created_at', 'at', 'time'], ''),
}));
} else {
const rows = r.rankings.map((x, i) => normRankRow(x, i)).filter(Boolean)
.sort((a, b) => b.rank - a.rank); /* 从末名揭晓到冠军 */
steps = rows.map(x => ({
title: '第 ' + x.rank + ' 名 · ' + x.name,
sub: [x.returnBp!= null? '收益 ' + fmtBp(x.returnBp): '',
x.valueCents!= null? '资产 ' + fmtMoney(x.valueCents): '',
x.score!= null? '得分 ' + x.score: ''].filter(Boolean).join(' · '),
time: '',
}));
}
if (!steps.length) { toast('本场暂无回放数据（服务端未下发排名/流水）'); return;}
S.sheetOpen = true;
const mask = document.createElement('div');
mask.className = 'a86-mask';
mask.innerHTML = `<div class="a86-sheet" role="dialog" aria-label="竞速回放">
<h3>${icon('play', 19)}${esc(r.title)} · 回放</h3>
<div class="desc">${r.replay.length? '按服务端下发的竞速流水逐步回放。': '服务端未下发过程流水，按最终排名逐名揭晓。'}${DISCLAIMER}</div>
<div class="a86-replay-stage"><span class="a86-tag hot" data-r="step"></span>
<div class="big" data-r="title"></div><div class="a86-sub" data-r="sub"></div>
<div class="a86-sub" data-r="time"></div></div>
<div class="a86-replay-bar"><i data-r="bar" style="width:0%"></i></div>
<div class="a86-sheet-actions">
<button class="a86-btn gray" data-r="prev">上一步</button>
<button class="a86-btn solid" data-r="play">${icon('pause', 15)}暂停</button>
<button class="a86-btn gray" data-r="next">下一步</button>
</div>
<button class="a86-btn gray block" style="margin-top:11px" data-r="close">关闭回放</button>
</div>`;
S.root.appendChild(mask);
let idx = 0, playing = true, timer = 0;
const paint = () => {
const s = steps[idx];
mask.querySelector('[data-r="step"]').textContent = (idx + 1) + ' / ' + steps.length;
mask.querySelector('[data-r="title"]').textContent = s.title;
mask.querySelector('[data-r="sub"]').textContent = s.sub || '';
mask.querySelector('[data-r="time"]').textContent = s.time? fmtTime(s.time): '';
mask.querySelector('[data-r="bar"]').style.width = ((idx + 1) / steps.length * 100) + '%';
};
const stop = () => { playing = false; clearInterval(timer);};
const playBtn = mask.querySelector('[data-r="play"]');
const setPlay = on => {
playing = on;
playBtn.innerHTML = on? icon('pause', 15) + '暂停': icon('play', 15) + '播放';
clearInterval(timer);
if (on) timer = setInterval(() => {
if (idx >= steps.length - 1) { setPlay(false); return;}
idx++; paint();
}, 1400);
};
mask.addEventListener('click', e => {
if (e.target === mask) { stop(); mask.remove(); S.sheetOpen = false; return;}
const b = e.target.closest('[data-r]');
if (!b) return;
if (b.dataset.r === 'close') { stop(); mask.remove(); S.sheetOpen = false;}
else if (b.dataset.r === 'prev') { idx = Math.max(0, idx - 1); paint();}
else if (b.dataset.r === 'next') { idx = Math.min(steps.length - 1, idx + 1); paint();}
else if (b.dataset.r === 'play') setPlay(!playing);
});
paint(); setPlay(true);
}
async function openRaceRank(r) {
const rows = r.rankings.map((x, i) => normRankRow(x, i)).filter(Boolean)
.sort((a, b) => a.rank - b.rank);
S.sheetOpen = true;
const mask = document.createElement('div');
mask.className = 'a86-mask';
mask.innerHTML = `<div class="a86-sheet" role="dialog" aria-label="本场排名">
<h3>${icon('trophy', 19)}${esc(r.title)} · 排名</h3>
<div class="desc">${DISCLAIMER}排名以服务端结算为准。</div>
<div style="margin-top:8px">${rankRowsHtml(rows)}</div>
<button class="a86-btn solid block" style="margin-top:16px" data-x="ok">知道了</button></div>`;
S.root.appendChild(mask);
mask.addEventListener('click', e => {
if (e.target === mask || e.target.closest('[data-x]')) { mask.remove(); S.sheetOpen = false;}
});
}

/* ---------- 事件 ---------- */
function onInput(e) {
const el = e.target.closest('[data-f]');
if (!el) return;
const f = el.dataset.f;
if (f === 'kw') { S.kw = el.value; const pos = el.selectionStart; render();
const n = S.root.querySelector('[data-f="kw"]');
if (n) { n.focus(); try { n.setSelectionRange(pos, pos);} catch {}} return;}
if (f === 'buyYuan') { S.buyYuan = el.value;
const host = S.root.querySelector('[data-role="buyEst"]');
const c = coinById(S.detailId); if (host && c) host.innerHTML = buyEstHtml(c); return;}
if (f === 'levMargin') { S.levMargin = el.value;
const host = S.root.querySelector('[data-role="levEst"]');
const c = coinById(S.detailId); if (host && c) host.innerHTML = levEstHtml(c); return;}
if (f === 'raceCoin') { S.raceCoin = el.value; return;}
if (f === 'raceYuan') { S.raceYuan = el.value; return;}
}
function onClick(e) {
const tab = e.target.closest('.a86-tab');
if (tab) { switchView(tab.dataset.view); return;}
const el = e.target.closest('[data-act]');
if (!el) return;
const act = el.dataset.act, id = el.dataset.id;
if (act === 'back') closeArena1186();
else if (act === 'retry') { S.state = null; render(); loadState(false).then(() => { S.structSig = structSig(); render();});}
else if (act === 'goto') switchView(id);
else if (act === 'sort') { S.sort = id; render();}
else if (act === 'dismiss-event') {
const ev = S.events.find(x => eventKey(x) === id);
if (ev) dismissEvent(ev);
render();
}
else if (act === 'open-coin') { S.detailId = id; S.view = 'coin'; S.buyYuan = ''; S.levMargin = ''; render(); bodyEl().scrollTop = 0;}
else if (act === 'quick-buy') { S.buyYuan = id; render();}
else if (act === 'buy') doBuy(el);
else if (act === 'sell') doSell(id);
else if (act === 'lev-side') { S.levSide = id; render();}
else if (act === 'lev-x') { S.levX = num(id); render();}
else if (act === 'leverage') doLeverage(el);
else if (act === 'lev-close') doLevClose(id);
else if (act === 'race-join') doRaceJoin(id, el);
else if (act === 'race-trade-open') {
const r = raceById(id);
const host = S.root.querySelector(`[data-role="racePanel-${CSS.escape(String(id))}"]`);
if (r && host) host.innerHTML = host.innerHTML? '': raceTradePanelHtml(r);
}
else if (act === 'race-side') {
S.raceSide = id;
const r = raceById(el.dataset.race);
const host = S.root.querySelector(`[data-role="racePanel-${CSS.escape(String(el.dataset.race))}"]`);
if (r && host) host.innerHTML = raceTradePanelHtml(r);
}
else if (act === 'race-trade') doRaceTrade(id);
else if (act === 'race-replay') { const r = raceById(id); if (r) openReplay(r);}
else if (act === 'race-rank') { const r = raceById(id); if (r) openRaceRank(r);}
}

window.openArena1186 = openArena1186;
window.closeArena1186 = closeArena1186;
})();
