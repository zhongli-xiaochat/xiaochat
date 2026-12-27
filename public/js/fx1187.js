/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* fx1187 全球货币·上市公司全屏页（站内行情，非真实外汇/证券交易）
* 入口：window.openFx1187()（发现页「虚拟金融（演示）」组，与加密竞速同组）
* 样式：/css/fx1187.css（未引入时自动注入）
* 鉴权：localStorage xc_token，每次请求现取，Bearer 头仿 arena1186.js api()。
* 验密：兑换/保证金开仓/限价挂单/公司买入/竞速报名优先复用全局支付盘
* window.pinPadAsk，不可用时回退本页确认弹窗内支付密码输入框。
* 接口契约（后端并行开发，字段容错读取，未就绪友好提示、不造假数据）：
* GET /api/fx1187/state {notice,currencies,pairs,wallet_cents,balances,
* deposits,positions,orders,races,assets,companies:{total,markets,industries},events}
* GET /api/fx1187/companies?market=&industry=&q=&page=&size=
* POST /api/fx1187/company/buy|sell、GET /company/holdings
* POST /api/fx1187/exchange {from,to,amount_micro,kind:'spot'|'cash',pay_password,idem_key}
* POST /api/fx1187/margin/open|close、POST /order（带 limit_rate）、/order/cancel
* POST /api/fx1187/deposit|deposit/redeem、POST /race/join|race/trade
* 秒级刷新：打开期间每 1 秒拉 state，只原地更新当前标签可见数据
* （上市公司标签额外刷新当前页/详情与持仓），结构变化才整页重绘；
* 输入中/弹窗开着不打扰，后台页暂停，退出停定时器。
* 币种徽标=真实货币符号+品牌色圆徽；公司徽标=名称首字/代码+品牌色，
* 不嵌商标图、不拉 CDN。图标 SVG 线性 viewBox24 stroke1.5 round。红涨绿跌。 */
(() => {
'use strict';
if (window.__xcFx1187) return;
window.__xcFx1187 = true;

const B = '/api/fx1187';
const DISCLAIMER = '\u3010站内行情，非真实外汇/证券交易，不构成任何投资建议\u3011';
const DISMISS_KEY = 'xc_fx1187_dismissed_events';
const VIEWS = [['fx', '全球货币', 'globe'], ['margin', '保证金', 'zap'],
['deposit', '多币种存款', 'vault'], ['companies', '上市公司', 'building'],
['race', '竞速', 'flag'], ['ledger', '流水', 'list']];
const FALLBACK_MARKETS = [['SSE', '上交所'], ['SZSE', '深交所'], ['BSE', '北交所'],
['HK', '港股'], ['US', '美股'], ['EU', '欧洲']];

const S = {
root: null, view: 'fx', busy: false, seq: 0, timer: 0, tick: 0, inFlight: false,
state: null, currencies: [], pairs: [], balances: [], deposits: [],
positions: [], orders: [], races: [], events: [], myEntries: [],
companiesMeta: { total: null, markets: [], industries: []},
comp: { market: '', industry: '', q: '', page: 1, size: 20, total: 0, items: [], loading: false, err: '', loaded: false},
holdings: [], holdingsLoaded: false, detail: null,
exFrom: 'CNY', exTo: 'USD', exKind: 'spot', exAmt: '',
mgPair: '', mgSide: 'long', mgLev: 10, mgMargin: '', mgTp: '', mgSl: '',
mgMode: 'market', mgLimit: '',
depCode: 'USD', depAmt: '', depDays: 30,
raceSide: 'long', raceLev: 5,
idemCache: {}, structSig: '', sheetOpen: false, lastPx: {}, searchTimer: 0,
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
const idem = () => 'f87-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
/* 同一笔操作重试复用 idem_key，成功后清除，防重复扣款 */
function idemFor(sig) {
if (!S.idemCache[sig]) S.idemCache[sig] = idem();
return S.idemCache[sig];
}
const pad2 = n => String(n).padStart(2, '0');
const truthy = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'yes' || v === 'on';
/* v1.23.43 大额 BigInt 显示：万亿/亿/万缩写不截断不重叠 */
const toBigF=v=>{try{const t=String(v==null?'':v).trim();return /^-?\d+$/.test(t)?BigInt(t):null;}catch{return null;}};
const bigF=v=>toBigF(v)??0n;
function fmtMoney(cents){const b=toBigF(cents);if(b==null)return '¥'+(num(cents)/100).toFixed(2);const neg=b<0n,a=neg?-b:b,s=neg?'-':'';const trim=(x,d)=>{let t=x.toString().padStart(d+1,'0');const ip=t.slice(0,-d),fp=t.slice(-d).replace(/0+$/,'');return ip+(fp?'.'+fp:'');};
if(a>=100000000000000n)return s+'¥'+trim(a/10000000000n,4)+'万亿';
if(a>=10000000000n)return s+'¥'+trim(a/1000000n,4)+'亿';
if(a>=100000000n)return s+'¥'+trim(a/10000n,4)+'万';
return s+'¥'+trim(a,2);}
const fmtCents = c => c == null? '--': fmtMoney(c);
function centsOf(o, base) {
if (!o || typeof o!== 'object') return null;
if (o[base + '_cents']!= null) return String(o[base + '_cents']);
if (o[base]!= null) return Math.round(num(o[base]) * 100);
return null;
}
function moneyOf(o, bases) {
for (const b of bases) { const c = centsOf(o, b); if (c!= null) return c;}
return null;
}
/* 汇率/货币对价：浮点原样；rate_micro/price_micro 或异常大值按 micro 还原 */
function rateOf(o, base) {
if (!o || typeof o!== 'object') return null;
if (o[base + '_micro']!= null) return num(o[base + '_micro']) / 1e6;
if (o[base]!= null) { const v = num(o[base]); return v >= 10000? v / 1e6: v;}
return null;
}
function fmtRate(r) {
if (r == null ||!Number.isFinite(Number(r))) return '--';
const v = num(r);
const d = v >= 100? 3: v >= 1? 4: v >= 0.01? 5: 6;
return v.toLocaleString('zh-CN', { minimumFractionDigits: Math.min(d, 4), maximumFractionDigits: d});
}
function fmtBp(bp) {
if (bp == null ||!Number.isFinite(Number(bp))) return '--';
const v = num(bp) / 100;
return (v > 0? '+': '') + v.toFixed(2) + '%';
}
const dirCls = bp => num(bp) > 0? 'up': num(bp) < 0? 'down': 'flat';
function fmtMicro(micro, maxD) {
const b=toBigF(micro);if(b==null)return (num(micro)/1e6).toFixed(2);
const neg=b<0n,a=neg?-b:b;const ip=(a/1000000n).toString();let fp=(a%1000000n).toString().padStart(6,'0');
if(maxD!=null)fp=fp.slice(0,maxD);fp=fp.replace(/0+$/,'');if(fp.length<2)fp=(fp+'00').slice(0,2);
const ipFmt=ip.length>12?fmtMoney((a/10000n).toString()).replace('¥',''):Number(ip).toLocaleString('zh-CN');
return (neg?'-':'')+ipFmt+(ip.length>12?'':'.'+fp);
}
/* 输入字符串精确转 micro/cents BigInt（9999999999 不经浮点） */
function parseAmtBig(str, scale){const t=String(str==null?'':str).trim();if(!/^\d+(\.\d+)?$/.test(t))return null;
const [ip,fp='']=t.split('.');const digits=scale===1000000?6:2;const frac=(fp+'000000').slice(0,digits);
const v=BigInt(ip)*BigInt(scale)+BigInt(frac||'0')*(scale===1000000?1n:1n);return v>0n?v:null;}
function fmtPriceCents(cents) {
const y = num(cents) / 100;
const d = y >= 100? 2: y >= 1? 3: 4;
return '¥' + y.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: d});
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
const safeColor = c => /^#[0-9a-fA-F]{3,8}$/.test(String(c || ''))? String(c): '';

/* ---------- 图标（viewBox24 / stroke1.5 / round） ---------- */
const ICONS = {
back: '<path d="M15 5l-7 7 7 7"/>',
globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
zap: '<polygon points="13 2 4.5 13.5 11 13.5 9.5 22 19 10 12.5 10 13 2"/>',
vault: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.6"/><path d="M12 8.4v1.8M12 13.8v1.8M8.4 12h1.8M13.8 12h1.8M6.5 20v1.5M17.5 20v1.5"/>',
building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2.5 21h19"/><path d="M8 7h2M8 11h2M8 15h2M12.5 7h.01M12.5 11h.01M12.5 15h.01"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12"/><path d="M3.8 6h.01M3.8 12h.01M3.8 18h.01"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
bell: '<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
x: '<path d="M6 6l12 12M18 6L6 18"/>',
search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
wallet: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h12A2.5 2.5 0 0 1 20 7.5v9A2.5 2.5 0 0 1 17.5 19h-12A2.5 2.5 0 0 1 3 16.5z"/><path d="M16 12.5h.01"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 4.4M17 6h2.5a2.5 2.5 0 0 1-2.6 4.4"/>',
swap: '<path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5H17"/><path d="m17 13 3.5 3.5L17 20"/><path d="M20.5 16.5H7"/>',
coins: '<circle cx="9" cy="9" r="6"/><path d="M14.6 5.4a6 6 0 1 1-9.2 9.2"/><path d="M9 6.2v5.6M7.2 7.8h3.6M7.2 10.2h3.6"/>',
gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4.5-4.5"/><path d="M2.5 19.5h19"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
};
const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

let toastTimer = 0;
function toast(msg) {
if (!S.root) { try { window.toast && window.toast(msg);} catch {} return;}
let el = S.root.querySelector('.f87-toast');
if (!el) { el = document.createElement('div'); el.className = 'f87-toast'; S.root.appendChild(el);}
el.textContent = msg; el.style.display = '';
clearTimeout(toastTimer);
toastTimer = setTimeout(() => { el.style.display = 'none';}, 2600);
}

/* ---------- API（仿 arena1186.js） ---------- */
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
const CUR_SYMBOL = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$',
AUD: 'A$', CAD: 'C$', CHF: 'Fr', KRW: '₩', SGD: 'S$', NZD: 'NZ$', THB: '฿',
INR: '₹', RUB: '₽', BRL: 'R$', ZAR: 'R', AED: 'د.إ', TRY: '₺', PLN: 'zł', SEK: 'kr', NOK: 'kr', DKK: 'kr'};
function normCurrency(c, idx) {
if (!c || typeof c!== 'object') return null;
const code = String(pick(c, ['code', 'currency', 'symbol_code'], '')).toUpperCase();
if (!code) return null;
const listedRaw = pick(c, ['listed', 'is_listed', 'on', 'enabled'], null);
const status = String(pick(c, ['status', 'state'], '')).toLowerCase();
return {
raw: c, idx, code,
name: String(pick(c, ['name', 'title', 'currency_name'], code)),
symbol: String(pick(c, ['symbol', 'sign'], CUR_SYMBOL[code] || code.slice(0, 2))),
color: safeColor(pick(c, ['color', 'brand_color', 'bg'], '')),
rate: code === 'CNY'? (rateOf(c, 'rate')?? 1): rateOf(c, 'rate'),
changeBp: c.change_bp!= null? num(c.change_bp)
: c.change_pct!= null? Math.round(num(c.change_pct) * 100): null,
spreadBp: c.effective_spread_bp!= null? num(c.effective_spread_bp): (c.spread_bp!= null? num(c.spread_bp): null),
baseSpreadBp: c.spread_bp!= null? num(c.spread_bp): null,
cashSpreadBp: c.effective_cash_spread_bp!= null? num(c.effective_cash_spread_bp): (c.cash_spread_bp!= null? num(c.cash_spread_bp): null),
volTier: c.vol_tier || '', volTierLabel: c.vol_tier_label || '', effVolBp: c.effective_vol_bp!= null? num(c.effective_vol_bp): null,
tickFrozen: !!c.tick_frozen,
demandRateBp: c.demand_rate_bp!= null? num(c.demand_rate_bp)
: c.demand_bp!= null? num(c.demand_bp): null,
listed: listedRaw!= null? truthy(listedRaw):!/off|delist|down|closed|下架|停/.test(status),
};
}
const curByCode = code => S.currencies.find(c => c.code === String(code || '').toUpperCase());
function normPair(p, idx) {
if (!p || typeof p!== 'object') return null;
const pair = String(pick(p, ['pair', 'symbol', 'code', 'name'], '')).toUpperCase();
if (!pair) return null;
return {
raw: p, idx, pair,
price: rateOf(p, 'price')?? rateOf(p, 'rate'),
changeBp: p.change_bp!= null? num(p.change_bp)
: p.change_pct!= null? Math.round(num(p.change_pct) * 100): null,
levMax: num(pick(p, ['lev_max', 'max_lev', 'leverage_max', 'max_leverage'], 0)) || 20,
listed: pick(p, ['listed', 'enabled', 'on'], null) == null
? true: truthy(pick(p, ['listed', 'enabled', 'on'], true)),
};
}
const pairByName = pair => S.pairs.find(p => p.pair === String(pair || '').toUpperCase());
function normBalance(b) {
if (!b || typeof b!== 'object') return null;
const code = String(pick(b, ['code', 'currency'], '')).toUpperCase();
if (!code) return null;
return {
raw: b, code,
amountMicro: b.amount_micro!= null? String(b.amount_micro)
: b.amount!= null? Math.round(num(b.amount) * 1e6): 0,
valueCents: moneyOf(b, ['value', 'value_cny', 'worth']),
};
}
const balanceOf = code => S.balances.find(b => b.code === String(code || '').toUpperCase());
function normDeposit(d, idx) {
if (!d || typeof d!== 'object') return null;
const code = String(pick(d, ['code', 'currency'], '')).toUpperCase();
return {
raw: d, id: pick(d, ['id', 'deposit_id'], idx), code,
amountMicro: d.amount_micro!= null? String(d.amount_micro)
: d.amount!= null? Math.round(num(d.amount) * 1e6): 0,
valueCents: moneyOf(d, ['value', 'value_cny']),
days: pick(d, ['days', 'term_days', 'term'], null),
rateBp: d.rate_bp!= null? num(d.rate_bp): d.apy_bp!= null? num(d.apy_bp): null,
interestMicro: d.interest_micro!= null? num(d.interest_micro): null,
interestCents: moneyOf(d, ['interest', 'interest_cny', 'earned']),
status: String(pick(d, ['status', 'state'], '')),
startsAt: pick(d, ['starts_at', 'start_at', 'created_at'], ''),
maturesAt: pick(d, ['matures_at', 'maturity_at', 'ends_at', 'end_at', 'due_at'], ''),
};
}
const depositActive = d =>!/redeemed|closed|done|已赎回|已到期兑付/.test(d.status.toLowerCase());
function normPosition(p, idx) {
if (!p || typeof p!== 'object') return null;
const side = String(pick(p, ['side', 'direction'], '')).toLowerCase();
return {
raw: p, id: pick(p, ['id', 'position_id'], idx),
pair: String(pick(p, ['pair', 'symbol', 'code'], '')).toUpperCase(),
side: /short|sell|空/.test(side)? 'short': 'long',
lev: pick(p, ['lev', 'leverage'], ''),
marginCents: moneyOf(p, ['margin', 'margin_amount']),
entryRate: rateOf(p, 'entry_rate')?? rateOf(p, 'entry_price')?? rateOf(p, 'open_rate')?? rateOf(p, 'price'),
curRate: rateOf(p, 'current_rate')?? rateOf(p, 'current_price')?? rateOf(p, 'mark_rate'),
pnlCents: moneyOf(p, ['pnl', 'profit', 'unrealized_pnl', 'floating_pnl']),
pnlBp: p.pnl_bp!= null? num(p.pnl_bp): null,
tpBp: p.tp_bp!= null? num(p.tp_bp): null,
slBp: p.sl_bp!= null? num(p.sl_bp): null,
liqRate: rateOf(p, 'liq_rate')?? rateOf(p, 'liquidation_rate')?? rateOf(p, 'liq_price'),
status: String(pick(p, ['status', 'state'], '')),
createdAt: pick(p, ['created_at', 'opened_at', 'at'], ''),
};
}
function normOrder(o, idx) {
if (!o || typeof o!== 'object') return null;
const side = String(pick(o, ['side', 'direction'], '')).toLowerCase();
return {
raw: o, id: pick(o, ['id', 'order_id'], idx),
pair: String(pick(o, ['pair', 'symbol', 'code'], '')).toUpperCase(),
side: /short|sell|空/.test(side)? 'short': 'long',
lev: pick(o, ['lev', 'leverage'], ''),
marginCents: moneyOf(o, ['margin', 'margin_amount']),
limitRate: rateOf(o, 'limit_rate')?? rateOf(o, 'limit_price')?? rateOf(o, 'price'),
tpBp: o.tp_bp!= null? num(o.tp_bp): null,
slBp: o.sl_bp!= null? num(o.sl_bp): null,
status: String(pick(o, ['status', 'state'], 'pending')),
createdAt: pick(o, ['created_at', 'at'], ''),
};
}
const orderPending = o =>!/filled|cancel|done|closed|已成交|已取消/.test(o.status.toLowerCase());
function normRace(r, idx) {
if (!r || typeof r!== 'object') return null;
const st = String(pick(r, ['status', 'state', 'phase'], '')).toLowerCase();
const startsAt = parseTime(pick(r, ['starts_at', 'start_at', 'begin_at', 'start_time'], ''));
const endsAt = parseTime(pick(r, ['ends_at', 'end_at', 'finish_at', 'end_time'], ''));
const now = Date.now();
let phase = 'open';
if (/done|finished|ended|closed|settled|已结束|已结算/.test(st) || (endsAt && endsAt <= now)) phase = 'done';
else if (/live|running|started|racing|进行/.test(st) || (startsAt && startsAt <= now && (!endsAt || endsAt > now))) phase = 'live';
return {
raw: r, id: pick(r, ['id', 'race_id'], idx),
title: String(pick(r, ['title', 'name'], '外汇竞速 ' + (idx + 1))),
desc: String(pick(r, ['desc', 'description', 'rule', 'rules'], '')),
pair: String(pick(r, ['pair', 'symbol'], '')).toUpperCase(),
phase, startsAt, endsAt,
feeCents: moneyOf(r, ['entry_fee', 'fee', 'ticket', 'join_fee']),
prizeCents: moneyOf(r, ['prize', 'prize_pool', 'reward', 'pool']),
capitalCents: moneyOf(r, ['capital', 'start_capital', 'initial', 'virtual_capital']),
participants: pick(r, ['participants', 'joined', 'player_count', 'entries_count', 'count'], null),
capacity: pick(r, ['capacity', 'max_players', 'limit'], null),
joined: truthy(pick(r, ['joined', 'is_joined', 'entered', 'my_entry'], false)),
rankings: asList(pick(r, ['rankings', 'results', 'entries', 'leaderboard'], [])),
};
}
const raceById = id => S.races.find(r => String(r.id) === String(id));
function myEntryOf(raceId) {
return S.myEntries.find(e => e && String(pick(e, ['race_id', 'rid'], '')) === String(raceId)) || null;
}
function normRankRow(r, idx) {
if (!r || typeof r!== 'object') return null;
return {
rank: num(pick(r, ['rank', 'position', 'place'], idx + 1)) || idx + 1,
name: String(pick(r, ['nickname', 'name', 'username', 'user_name', 'display_name'], '玩家')),
returnBp: r.return_bp!= null? num(r.return_bp)
: r.roi_bp!= null? num(r.roi_bp)
: r.return_pct!= null? Math.round(num(r.return_pct) * 100): null,
valueCents: moneyOf(r, ['value', 'balance', 'equity', 'final_value', 'asset']),
isMe: truthy(pick(r, ['is_me', 'me', 'self'], false)),
};
}
function normCompany(c) {
if (!c || typeof c!== 'object') return null;
const badge = (c.badge && typeof c.badge === 'object')? c.badge: {};
const name = String(pick(c, ['name', 'company_name', 'title'], '上市公司'));
const code = String(pick(c, ['code', 'ticker', 'symbol'], ''));
const suspendedRaw = pick(c, ['suspended', 'halted', 'is_suspended'], null);
return {
raw: c,
market: String(pick(c, ['market', 'exchange'], '')),
code, name,
board: String(pick(c, ['board', 'segment'], '')),
industry: String(pick(c, ['industry', 'sector'], '')),
region: String(pick(c, ['region', 'area', 'country'], '')),
priceCents: moneyOf(c, ['price', 'last_price', 'current_price']),
changeBp: c.change_bp!= null? num(c.change_bp)
: c.change_pct!= null? Math.round(num(c.change_pct) * 100): null,
badgeText: String(pick(badge, ['text', 'label'], '') || name.slice(0, 1) || code.slice(0, 2)),
badgeColor: safeColor(pick(badge, ['color', 'bg'], '') || pick(c, ['color', 'brand_color'], '')),
suspended: suspendedRaw!= null? truthy(suspendedRaw)
: /suspend|halt|停牌/.test(String(pick(c, ['status', 'state'], '')).toLowerCase()),
};
}
const companyKey = c => c.market + '|' + c.code;
function normHolding(h, idx) {
if (!h || typeof h!== 'object') return null;
const comp = (h.company && typeof h.company === 'object')? normCompany(h.company): null;
const name = comp? comp.name: String(pick(h, ['name', 'company_name'], '上市公司'));
const code = comp? comp.code: String(pick(h, ['code', 'ticker', 'symbol'], ''));
const market = comp? comp.market: String(pick(h, ['market', 'exchange'], ''));
const qtyMicro = h.qty_micro!= null? String(h.qty_micro)
: h.qty!= null? Math.round(num(h.qty) * 1e6)
: h.shares_micro!= null? num(h.shares_micro): 0;
const priceCents = comp && comp.priceCents!= null? comp.priceCents
: moneyOf(h, ['price', 'current_price', 'last_price']);
const valueCents = moneyOf(h, ['value', 'market_value', 'worth'])
?? (priceCents!= null? Math.round(qtyMicro / 1e6 * priceCents): null);
const costCents = moneyOf(h, ['cost', 'total_cost', 'invested', 'principal']);
const pnlCents = moneyOf(h, ['pnl', 'profit', 'gain'])
?? (costCents!= null && valueCents!= null? valueCents - costCents: null);
return {
raw: h, idx, market, code, name, qtyMicro, priceCents, valueCents, costCents, pnlCents,
pnlBp: h.pnl_bp!= null? num(h.pnl_bp)
: (pnlCents!= null && costCents > 0? Math.round(pnlCents / costCents * 10000): null),
badgeText: comp? comp.badgeText: name.slice(0, 1),
badgeColor: comp? comp.badgeColor: safeColor(pick(h, ['color', 'brand_color'], '')),
industry: comp? comp.industry: String(pick(h, ['industry'], '')),
board: comp? comp.board: String(pick(h, ['board'], '')),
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
if (document.querySelector('link[href*="fx1187.css"]')) return;
const l = document.createElement('link');
l.rel = 'stylesheet'; l.href = '/css/fx1187.css?v=1350';
document.head.appendChild(l);
}
function openFx1187() {
ensureCss();
if (S.root) { S.root.style.display = ''; loadState(true).then(() => render()); startPoll(); return; }
const root = document.createElement('div');
root.id = 'fx1187Root';
root.className = 'f87-layer';
root.innerHTML = `
<div class="f87-head">
<button class="f87-back" data-act="back" aria-label="返回">${icon('back', 20)}</button>
<div class="f87-title">${icon('globe', 20)}<span data-role="title">全球货币·上市公司</span><span class="f87-sim-badge">纯虚拟</span></div>
<div class="f87-head-right"><div class="f87-head-bal"><small>钱包可用</small><span data-role="bal">--</span></div></div>
</div>
<div class="f87-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}汇率与股价为站内模拟行情</span></div>
<nav class="f87-tabs">${VIEWS.map(([v, t, ic]) =>
`<button class="f87-tab${v === S.view ? ' on' : ''}" data-view="${v}">${icon(ic, 16)}${t}${v === 'race' ? '<span class="dot" data-role="raceDot" style="display:none"></span>' : ''}</button>`).join('')}</nav>
<div class="f87-body" data-role="body"></div>`;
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
function closeFx1187() {
S.seq++;
stopPoll();
clearTimeout(S.searchTimer);
document.removeEventListener('visibilitychange', onVis);
if (S.root) S.root.remove();
S.root = null;
document.body.classList.remove('tabs-scroll-hide17');
if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
}
function onVis() {
if (!S.root) return;
if (document.hidden) stopPoll();
else { loadState(true).then(() => softRender()); startPoll(); }
}
/* 秒级刷新：1 秒一轮，在途防重叠；只刷新当前标签可见数据 */
function startPoll() {
stopPoll();
S.timer = setInterval(() => {
if (!S.root || document.hidden || S.inFlight || S.busy) return;
S.tick++;
loadState(true).then(() => {
softRender();
if (S.view === 'companies' && !S.sheetOpen) {
/* 上市公司标签：每 2 秒刷当前页/详情价，每 5 秒刷持仓 */
if (S.tick % 2 === 0) refreshCompanies(true);
if (S.tick % 5 === 0) loadHoldings(true);
}
});
}, 5000); /* v1.21.6 静默5秒 */
}
function stopPoll() { if (S.timer) { clearInterval(S.timer); S.timer = 0; } }
const bodyEl = () => S.root && S.root.querySelector('[data-role="body"]');
const loadingHtml = `<div class="f87-wrap"><div class="f87-loading"><span class="f87-spin"></span>加载模拟行情…</div></div>`;
const emptyHtml = (msg, retry) => `<div class="f87-empty">${icon('globe', 34)}<br>${esc(msg)}` +
`${retry ? '<br><button data-act="retry">重新加载</button>' : ''}</div>`;
const walletCents = () => {
const st = S.state || {};
if (st.wallet_cents != null) return String(st.wallet_cents);
return moneyOf(st, ['wallet', 'balance', 'wallet_balance', 'available']);
};
function paintBal() {
const el = S.root && S.root.querySelector('[data-role="bal"]');
if (el) el.textContent = fmtCents(walletCents());
const dot = S.root && S.root.querySelector('[data-role="raceDot"]');
if (dot) dot.style.display = S.races.some(r => r.phase === 'live') ? '' : 'none';
}
function switchView(v) {
S.view = v;
if (v !== 'companies') S.detail = null;
render();
if (v === 'companies') {
if (!S.comp.loaded) refreshCompanies(false);
if (!S.holdingsLoaded) loadHoldings(false);
}
const b = bodyEl(); if (b) b.scrollTop = 0;
}
function maybeMarginGateFx() {
if (!S.root || !S.state) return;
const g = S.state.margin_gate;
const old = S.root.querySelector('.margin-gate1274');
if (!g || g.unlocked) { if (old) old.remove(); return; }
if (old) return;
const m = document.createElement('div'); m.className = 'margin-gate1274';
m.style.cssText = 'position:absolute;inset:0;z-index:60;background:rgba(10,12,20,.72);display:flex;align-items:center;justify-content:center;padding:20px';
m.innerHTML = `<div style="background:#fff;color:#161a26;border-radius:20px;padding:24px 20px;width:100%;max-width:400px;box-shadow:0 18px 50px rgba(0,0,0,.35)">
<div style="font-size:21px;font-weight:800">先充值保证金</div>
<p style="font-size:14px;line-height:1.7;color:#4a5165;margin:10px 0">全球货币、上市公司、存款与交易共用保证金账户。未充值前不能使用里面功能，充值到账后立即自动解锁。保证金可随时转回钱包。</p>
<label style="font-size:13px;color:#4a5165">充值金额（元）</label>
<input data-gate-amt type="text" inputmode="decimal" placeholder="例如 10000" style="width:100%;box-sizing:border-box;padding:13px;border:1px solid #d8dce6;border-radius:12px;font-size:17px;margin:6px 0 10px">
<div style="display:flex;gap:8px;margin-bottom:12px">${[1000,10000,100000].map(n=>`<button data-act="gate-quick" data-id="${n}" style="flex:1;padding:9px;border:1px solid #d8dce6;border-radius:10px;background:#f5f6fa">¥${n.toLocaleString()}</button>`).join('')}</div>
<label style="font-size:13px;color:#4a5165">支付密码</label>
<input data-gate-pw type="password" inputmode="numeric" placeholder="请输入支付密码" autocomplete="off" style="width:100%;box-sizing:border-box;padding:13px;border:1px solid #d8dce6;border-radius:12px;font-size:17px;margin:6px 0 14px">
<button data-act="margin-recharge" style="width:100%;padding:15px;border:0;border-radius:13px;background:#2456a6;color:#fff;font-size:16px;font-weight:700">充值保证金并解锁</button>
<button data-act="margin-back" style="width:100%;padding:12px;border:0;background:none;color:#4a5165;font-size:14px">先不充，返回</button>
</div>`;
S.root.appendChild(m);
}
async function doMarginRechargeFx() {
const amtEl = S.root.querySelector('[data-gate-amt]'), pwEl = S.root.querySelector('[data-gate-pw]');
const m = String((amtEl && amtEl.value) || '').trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
if (!m) return toast('请输入充值金额');
const cents = (BigInt(m[1]) * 100n + BigInt((m[2] || '').padEnd(2, '0') || '0')).toString();
if (cents === '0') return toast('请输入充值金额');
if (!pwEl || !pwEl.value) return toast('请输入支付密码');
try {
const d = await api('/api/trade118/transfer', { method: 'POST', body: { dir: 'in', amount_cents: cents, pay_password: pwEl.value } });
toast(d.msg && d.msg !== 'ok' ? d.msg : '充值成功：保证金已到账，功能已解锁');
await loadState(false); render();
} catch (e) { toast(e.message || '充值失败，请重试'); }
}
function render() {
if (!S.root) return;
maybeMarginGateFx();
const body = bodyEl();
const scroll = body ? body.scrollTop : 0;
const keep = {};
if (body) body.querySelectorAll('[data-keep]').forEach(el => { keep[el.dataset.keep] = el.value; });
S.root.querySelectorAll('.f87-tab').forEach(t => t.classList.toggle('on', t.dataset.view === S.view));
const title = S.root.querySelector('[data-role="title"]');
if (title) title.textContent = (S.view === 'companies' && S.detail)
? '公司详情' : '全球货币·上市公司';
({ fx: viewFx, margin: viewMargin, deposit: viewDeposit,
companies: viewCompanies, race: viewRace, ledger: viewLedger }[S.view] || viewFx)();
if (body) {
body.querySelectorAll('[data-keep]').forEach(el => {
if (keep[el.dataset.keep] !== undefined && document.activeElement !== el) el.value = keep[el.dataset.keep];
});
body.scrollTop = scroll;
}
paintBal();
}
/* 轮询软刷新：当前标签可见数据原地更新+闪烁；结构变化才整页重绘（输入中/弹窗开着不打扰） */
function softRender() {
if (!S.root) return;
paintBal();
const sig = structSig();
const typing = S.root.contains(document.activeElement) &&
/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName || '');
if (sig !== S.structSig && !S.sheetOpen && !typing) { S.structSig = sig; render(); return; }
updateLiveInPlace();
updateCountdowns();
}
function structSig() {
const base = [
S.currencies.map(c => c.code + ':' + (c.listed ? 1 : 0)).join(','),
S.pairs.map(p => p.pair).join(','),
S.events.map(eventKey).join(','),
];
if (S.view === 'fx') base.push(S.balances.map(b => b.code + ':' + b.amountMicro).join(','));
else if (S.view === 'margin') base.push(
S.positions.map(p => p.id).join(','), S.orders.map(o => o.id + o.status).join(','));
else if (S.view === 'deposit') base.push(
S.deposits.map(d => d.id + ':' + d.status).join(','),
S.balances.map(b => b.code + ':' + b.amountMicro).join(','));
else if (S.view === 'companies') base.push(
S.holdings.map(h => h.market + h.code + ':' + h.qtyMicro).join(','));
else if (S.view === 'race') base.push(
S.races.map(r => r.id + ':' + r.phase + ':' + (r.joined ? 1 : 0)).join(','),
S.myEntries.map(e => pick(e, ['race_id'], '')).join(','));
else if (S.view === 'ledger') base.push(String(ledgerRows().length));
return base.join('|');
}
/* data-live 原地更新：key -> {text, cls, raw}，raw 变化闪烁 */
function liveMap() {
const m = {};
S.currencies.forEach(c => {
m['cur:' + c.code + ':rate'] = { text: fmtRate(c.rate), raw: c.rate };
m['cur:' + c.code + ':chg'] = { text: fmtBp(c.changeBp), cls: 'f87-chg ' + dirCls(c.changeBp), raw: c.changeBp };
});
S.pairs.forEach(p => {
m['pair:' + p.pair + ':price'] = { text: fmtRate(p.price), raw: p.price };
m['pair:' + p.pair + ':chg'] = { text: fmtBp(p.changeBp), cls: 'f87-chg ' + dirCls(p.changeBp), raw: p.changeBp };
});
S.positions.forEach(p => {
if (p.pnlCents != null) m['pos:' + p.id + ':pnl'] = {
text: (p.pnlCents > 0 ? '+' : '') + fmtMoney(p.pnlCents),
cls: 'p f87-' + dirCls(p.pnlCents), raw: p.pnlCents };
if (p.curRate != null) m['pos:' + p.id + ':rate'] = { text: fmtRate(p.curRate), raw: p.curRate };
});
S.comp.items.forEach(c => {
m['co:' + companyKey(c) + ':price'] = { text: fmtPriceCents(c.priceCents ?? 0), raw: c.priceCents };
m['co:' + companyKey(c) + ':chg'] = { text: fmtBp(c.changeBp), cls: 'f87-chg ' + dirCls(c.changeBp), raw: c.changeBp };
});
if (S.detail) {
const c = S.detail;
m['co:' + companyKey(c) + ':price'] = { text: fmtPriceCents(c.priceCents ?? 0), raw: c.priceCents };
m['co:' + companyKey(c) + ':chg'] = { text: fmtBp(c.changeBp), cls: 'f87-chg ' + dirCls(c.changeBp), raw: c.changeBp };
}
return m;
}
function updateLiveInPlace() {
if (!S.root) return;
const m = liveMap();
S.root.querySelectorAll('[data-live]').forEach(el => {
const v = m[el.dataset.live];
if (!v) return;
if (el.textContent !== v.text) el.textContent = v.text;
if (v.cls && el.className !== v.cls) el.className = v.cls;
/* v1.21.6 消闪：只改数字不闪底色 */
if (v.raw != null) S.lastPx[el.dataset.live] = v.raw;
});
}
function updateCountdowns() {
if (!S.root) return;
const now = Date.now();
S.root.querySelectorAll('[data-count-to]').forEach(el => {
el.textContent = (el.dataset.countLabel || '') + fmtCountdown(num(el.dataset.countTo) - now);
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
S.state = (st && typeof st === 'object') ? st : {};
S.currencies = asList(pick(S.state, ['currencies', 'currency_list'], []))
.map(normCurrency).filter(Boolean);
S.pairs = asList(pick(S.state, ['pairs', 'pair_list'], []))
.map(normPair).filter(Boolean);
S.balances = asList(pick(S.state, ['balances', 'my_balances', 'accounts'], []))
.map(normBalance).filter(Boolean);
S.deposits = asList(pick(S.state, ['deposits', 'my_deposits'], []))
.map(normDeposit).filter(Boolean);
S.positions = asList(pick(S.state, ['positions', 'my_positions'], []))
.map(normPosition).filter(Boolean)
.filter(p => !/closed|liquidated|已平仓|已强平/.test(p.status.toLowerCase()));
S.orders = asList(pick(S.state, ['orders', 'my_orders', 'pending_orders'], []))
.map(normOrder).filter(Boolean);
S.races = asList(pick(S.state, ['races', 'race_list'], [])).map(normRace).filter(Boolean);
S.myEntries = asList(pick(S.state, ['my_entries', 'my_races', 'entries'], []))
.filter(e => e && typeof e === 'object');
S.events = asList(pick(S.state, ['events', 'announcements', 'notices'], []))
.filter(e => e && typeof e === 'object');
const cm = (S.state.companies && typeof S.state.companies === 'object') ? S.state.companies : {};
S.companiesMeta = {
total: pick(cm, ['total', 'count'], null),
markets: asList(pick(cm, ['markets', 'market_list'], [])),
industries: asList(pick(cm, ['industries', 'industry_list'], [])),
};
/* 默认选中项兜底 */
if (!curByCode(S.exFrom)) S.exFrom = curByCode('CNY') ? 'CNY' : (S.currencies[0] || {}).code || 'CNY';
if (!curByCode(S.exTo) || S.exTo === S.exFrom) {
const alt = S.currencies.find(c => c.code !== S.exFrom && c.listed) || S.currencies[0];
if (alt) S.exTo = alt.code;
}
if (!curByCode(S.depCode)) {
const alt = S.currencies.find(c => c.code !== 'CNY' && c.listed) || S.currencies[0];
if (alt) S.depCode = alt.code;
}
if (!pairByName(S.mgPair) && S.pairs.length) S.mgPair = S.pairs[0].pair;
if (!S.structSig) S.structSig = structSig();
paintBal();
return st;
} catch (e) {
if (!silent && my === S.seq) toast(friendlyErr(e, '全球货币'));
if (!S.state) S.state = { __err: friendlyErr(e, '全球货币') };
return null;
} finally { S.inFlight = false; }
}
function stateGate() {
if (!S.state) { bodyEl().innerHTML = loadingHtml; return true; }
if (S.state.__err && !S.currencies.length) {
bodyEl().innerHTML = `<div class="f87-wrap"><div class="f87-card">${emptyHtml(S.state.__err, true)}</div></div>`;
return true;
}
return false;
}
async function refreshCompanies(silent) {
if (S.comp.loading) return;
S.comp.loading = true;
try {
if (S.detail) {
/* 详情秒级价走精确接口：旧法用代码做模糊搜索取前5条，短代码(如 A)命中上万家，
   当前公司常不在前5条，详情价刷不到。 */
const dq = new URLSearchParams({ market: S.detail.market || '', code: S.detail.code || '' });
const dd = await api(B + '/company?' + dq.toString());
const hit = normCompany(pick(dd, ['company'], dd));
if (hit && companyKey(hit) === companyKey(S.detail)) { S.detail = hit; updateLiveInPlace(); }
} else {
const q = new URLSearchParams();
if (S.comp.market) q.set('market', S.comp.market);
if (S.comp.industry) q.set('industry', S.comp.industry);
if (S.comp.q) q.set('q', S.comp.q);
q.set('page', S.comp.page);
q.set('size', S.comp.size);
const d = await api(B + '/companies?' + q.toString());
const items = asList(d).map(normCompany).filter(Boolean);
S.comp.items = items;
S.comp.total = num(pick(d, ['total', 'count'], items.length));
S.comp.page = num(pick(d, ['page'], S.comp.page)) || S.comp.page;
S.comp.err = '';
S.comp.loaded = true;
if (S.view === 'companies' && !S.detail) {
const typing = S.root && S.root.contains(document.activeElement) &&
/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName || '');
if (!typing && !S.sheetOpen) render(); else updateLiveInPlace();
}
}
} catch (e) {
if (!S.detail) {
S.comp.err = friendlyErr(e, '上市公司');
S.comp.loaded = true;
if (!silent && S.view === 'companies') render();
}
} finally { S.comp.loading = false; }
}
async function loadHoldings(silent) {
try {
const d = await api(B + '/company/holdings');
S.holdings = asList(pick(d, ['holdings', 'items'], d)).map(normHolding)
.filter(Boolean).filter(h => bigF(h.qtyMicro) > 0n);
S.holdingsLoaded = true;
if (S.view === 'companies' && !S.sheetOpen) {
const sig = structSig();
if (sig !== S.structSig) { S.structSig = sig; render(); }
}
} catch (e) {
S.holdingsLoaded = true;
if (!silent) toast(friendlyErr(e, '公司持仓'));
}
}

/* ---------- 公共片段 ---------- */
function noticeHtml() {
const n = S.state && S.state.notice;
if (!n) return '';
const title = typeof n === 'string' ? '公告' : String(pick(n, ['title'], '公告'));
const body = typeof n === 'string' ? n : String(pick(n, ['body', 'content', 'text'], ''));
if (!body && title === '公告') return '';
return `<div class="f87-banner">${icon('bell', 19)}
<div class="t"><b>${esc(title)}</b>${esc(body)}</div></div>`;
}
function bannerHtml() {
const dismissed = dismissedEvents();
const ev = S.events.find(e => !dismissed.includes(eventKey(e)));
if (!ev) return '';
return `<div class="f87-banner">${icon('zap', 19)}
<div class="t"><b>${esc(pick(ev, ['title'], '事件冲击'))}</b>${esc(pick(ev, ['body', 'content', 'text'], ''))}
${ev.created_at ? `<small> ${esc(fmtTime(ev.created_at))}</small>` : ''}</div>
<button class="x" data-act="dismiss-event" data-id="${esc(eventKey(ev))}" aria-label="关闭公告">${icon('x', 15)}</button></div>`;
}
function eventsCardHtml(limit) {
if (!S.events.length) return '';
return `<div class="f87-card"><h3>${icon('zap', 17)}事件冲击</h3>
${S.events.slice(0, limit || 5).map(e => `<div class="f87-event">
<b>${icon('zap', 15)}${esc(pick(e, ['title'], '事件冲击'))}</b>
${pick(e, ['body', 'content', 'text'], '') ? `<p>${esc(pick(e, ['body', 'content', 'text'], ''))}</p>` : ''}
${e.created_at ? `<small>${esc(fmtTime(e.created_at))}</small>` : ''}</div>`).join('')}
<p class="f87-note">事件由站长在后台发布，仅影响站内模拟汇率/股价演示。${DISCLAIMER}</p></div>`;
}
function curBadge(c, cls) {
const bg = c && c.color ? ` style="background:linear-gradient(145deg,${esc(c.color)},${esc(c.color)}cc)"` : '';
return `<span class="f87-badge${cls ? ' ' + cls : ''}"${bg}>${esc(c ? c.symbol : '?')}</span>`;
}
function assetSummary() {
const wallet = bigF(walletCents());
const balVal = S.balances.reduce((s, b) => s + bigF(b.valueCents), 0n);
const depVal = S.deposits.filter(depositActive)
.reduce((s, d) => s + bigF(d.valueCents), 0n);
const holdVal = S.holdings.reduce((s, h) => s + bigF(h.valueCents), 0n);
const marginVal = S.positions.reduce((s, p) => s + bigF(p.marginCents), 0n);
const assets = S.state && S.state.assets;
const serverTotal = (assets && typeof assets === 'object' && !Array.isArray(assets))
? moneyOf(assets, ['total', 'total_value', 'net']) : null;
return { wallet, balVal, depVal, holdVal, marginVal,
total: serverTotal != null ? bigF(serverTotal) : wallet + balVal + depVal + holdVal };
}
function assetHtml() {
const a = assetSummary();
return `<div class="f87-asset">
<div class="cap">${icon('globe', 14)}全球货币资产汇总（纯虚拟，折合 ¥）<span style="margin-left:auto" class="f87-live"><i></i>秒级刷新</span></div>
<div class="total">${fmtMoney(a.total)}</div>
<div class="grid">
<div><label>${icon('wallet', 12)}钱包可用</label><span>${fmtMoney(a.wallet)}</span></div>
<div><label>${icon('coins', 12)}外币余额</label><span>${fmtMoney(a.balVal)}</span></div>
<div><label>${icon('vault', 12)}多币种存款</label><span>${fmtMoney(a.depVal)}</span></div>
<div><label>${icon('building', 12)}上市公司持仓</label><span>${S.holdingsLoaded ? fmtMoney(a.holdVal) : '--'}</span></div>
</div></div>`;
}
function curOptions(selected, onlyListed) {
return S.currencies.filter(c => !onlyListed || c.listed || c.code === selected)
.map(c => `<option value="${esc(c.code)}"${c.code === selected ? ' selected' : ''}>${esc(c.symbol)} ${esc(c.name)} ${esc(c.code)}${c.listed ? '' : '（已下架）'}</option>`).join('');
}
function availMicro(code) {
if (code === 'CNY') {
const b = balanceOf('CNY');
const w = walletCents();
const bv=b?bigF(b.amountMicro):0n, wv=w!=null?bigF(w)*10000n:0n;
return bv>wv?bv:wv;
}
const b = balanceOf(code);
return b ? bigF(b.amountMicro) : 0n;
}

/* ---------- 全球货币 ---------- */
function currencyCard(c) {
const b = balanceOf(c.code);
const sel = c.code === S.exTo || c.code === S.exFrom;
return `<button class="f87-cur${sel ? ' sel' : ''}${c.listed ? '' : ' off'}" data-act="pick-cur" data-id="${esc(c.code)}">
<span class="f87-cur-head">${curBadge(c)}
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(c.name)}<span class="code">${esc(c.code)}</span>
${c.listed ? '' : '<span class="f87-tag off">已下架</span>'}</span>
<span class="f87-cur-sub"><span>现汇点差 ${c.spreadBp == null ? '--' : (c.spreadBp / 100).toFixed(2) + '%'}</span>
<span>现钞点差 ${c.cashSpreadBp == null ? '--' : (c.cashSpreadBp / 100).toFixed(2) + '%'}</span>
<span>波动 ${esc(c.volTierLabel || c.volTier || '--')}${c.effVolBp == null ? '' : ' ' + (c.effVolBp / 100).toFixed(2) + '%'}${c.tickFrozen ? ' · 已冻结游走' : ''}</span>
<span>活期 ${(c.demandRateBp == null ? '--' : (c.demandRateBp / 100).toFixed(2) + '%')}</span></span></span></span>
<span class="f87-cur-rate"><span class="f87-sub">1 ${esc(c.code)} ≈ ¥</span>
<span class="r" data-live="cur:${esc(c.code)}:rate">${fmtRate(c.rate)}</span>
<span class="f87-chg ${dirCls(c.changeBp)}" data-live="cur:${esc(c.code)}:chg">${fmtBp(c.changeBp)}</span></span>
${b && b.amountMicro > 0 ? `<span class="f87-cur-sub" style="margin-top:6px"><span>我的余额 <b style="color:#dfe2ea">${esc(c.symbol)}${fmtMicro(b.amountMicro)}</b></span>
${b.valueCents != null ? `<span>≈ ${fmtMoney(b.valueCents)}</span>` : ''}</span>` : ''}
</button>`;
}
function exchangeEstHtml() {
const from = curByCode(S.exFrom), to = curByCode(S.exTo);
const amt = num(S.exAmt);
if (!from || !to) return '<div class="row"><span>预计到账</span><b>--</b></div>';
const spreadBp = S.exKind === 'cash'
? (to.cashSpreadBp ?? from.cashSpreadBp ?? 0)
: (to.spreadBp ?? from.spreadBp ?? 0);
const cross = (from.rate != null && to.rate) ? from.rate / to.rate : null;
const est = (amt > 0 && cross != null) ? amt * cross * (1 - spreadBp / 10000) : null;
return `<div class="row"><span>参考交叉汇率</span><b>${cross == null ? '--'
: '1 ' + esc(from.code) + ' ≈ ' + fmtRate(cross) + ' ' + esc(to.code)}</b></div>
<div class="row"><span>${S.exKind === 'cash' ? '现钞' : '现汇'}点差</span><b>${(spreadBp / 100).toFixed(2)}%</b></div>
<div class="row"><span>预计到账（扣点差）</span><b>${est == null ? '--'
: esc(to.symbol) + est.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) + ' ' + esc(to.code)}</b></div>
<div class="row"><span>${esc(from.code)} 可用</span><b>${esc(from.symbol)}${fmtMicro(availMicro(from.code))}</b></div>`;
}
function viewFx() {
if (stateGate()) return;
const from = curByCode(S.exFrom), to = curByCode(S.exTo);
bodyEl().innerHTML = `<div class="f87-wrap">${noticeHtml()}${bannerHtml()}${assetHtml()}
<div class="f87-card"><h3>${icon('swap', 17)}货币兑换<span class="f87-live" style="margin-left:auto"><i></i>秒级刷新</span></h3>
<div class="f87-swaprow">
<div class="f87-field" style="margin-top:0"><label>卖出币种</label>
<div class="f87-input"><select data-keep="exFrom" data-f="exFrom">${curOptions(S.exFrom, true)}</select></div></div>
<button class="f87-swap" data-act="ex-swap" aria-label="互换币种">${icon('swap', 18)}</button>
<div class="f87-field" style="margin-top:0"><label>买入币种</label>
<div class="f87-input"><select data-keep="exTo" data-f="exTo">${curOptions(S.exTo, true)}</select></div></div>
</div>
<div class="f87-field"><label>兑换方式</label><div class="f87-seg">
<button class="${S.exKind === 'spot' ? 'on' : ''}" data-act="ex-kind" data-id="spot">现汇（点差低）</button>
<button class="${S.exKind === 'cash' ? 'on' : ''}" data-act="ex-kind" data-id="cash">现钞（点差高）</button></div></div>
<div class="f87-field"><label>卖出金额（${esc(from ? from.name + ' ' + from.code : '')}）</label>
<div class="f87-input f87-amt-input"><input data-keep="exAmt" data-f="exAmt" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.exAmt)}"><span class="unit">${esc(from ? from.symbol + ' ' + from.code : '')}</span></div></div>
<div class="f87-quick">${[100, 500, 1000, 5000].map(v =>
`<button class="f87-chipbtn" data-act="ex-quick" data-id="${v}">${v}</button>`).join('')}
<button class="f87-chipbtn" data-act="ex-all">全部</button></div>
<div class="f87-est" data-role="exEst">${exchangeEstHtml()}</div>
<button class="f87-btn solid block" style="margin-top:13px" data-act="exchange"
${from && to && from.listed && to.listed ? '' : 'disabled'}>兑换${from && to ? ' ' + esc(from.code) + ' → ' + esc(to.code) : ''}</button>
<p class="f87-note">兑换按成交瞬间服务端模拟汇率扣点差结算，预计到账仅供参考。${DISCLAIMER}</p></div>

<div class="f87-card"><h3>${icon('globe', 17)}全球货币<span class="f87-sub" style="margin-left:auto">${S.currencies.filter(c => c.listed).length} / ${S.currencies.length} 在架 · 点卡片选为兑换目标</span></h3>
${S.currencies.length ? `<div class="f87-curgrid">${S.currencies.map(currencyCard).join('')}</div>`
: emptyHtml('暂无币种，站长上架后这里会自动出现', false)}
</div>
${S.balances.some(b => b.amountMicro > 0) ? `<div class="f87-card"><h3>${icon('wallet', 17)}我的多币种余额</h3>
${S.balances.filter(b => b.amountMicro > 0).map(b => {
const c = curByCode(b.code) || { code: b.code, name: b.code, symbol: CUR_SYMBOL[b.code] || b.code.slice(0, 2), color: '' };
return `<div class="f87-hold"><div class="f87-hold-head">${curBadge(c, 'sm')}
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(c.name)}<span class="code">${esc(b.code)}</span></span>
<span class="f87-cur-sub"><span>汇率 1 ${esc(b.code)} ≈ ¥<span data-live="cur:${esc(b.code)}:rate">${fmtRate(c.rate)}</span></span></span></span>
<span class="f87-hold-amt"><div class="p">${esc(c.symbol)}${fmtMicro(b.amountMicro)}</div>
<div class="a f87-flat">${b.valueCents != null ? '≈ ' + fmtMoney(b.valueCents) : ''}</div></span></div>
<div class="f87-hold-actions">
<button class="f87-btn gray" data-act="bal-exchange" data-id="${esc(b.code)}">兑换</button>
<button class="f87-btn" data-act="bal-deposit" data-id="${esc(b.code)}">存入存款</button>
</div></div>`;
}).join('')}</div>` : ''}
${eventsCardHtml(5)}</div>`;
}

/* ---------- 保证金 ---------- */
function pairRow(p) {
return `<button class="f87-rowitem${p.pair === S.mgPair ? ' sel' : ''}" data-act="pick-pair" data-id="${esc(p.pair)}">
<span class="f87-badge sm">${esc(p.pair.slice(0, 3))}</span>
<span class="f87-row-main"><span class="f87-cur-name">${esc(p.pair)}
<span class="f87-tag">最高 ${p.levMax}x</span>${p.listed ? '' : '<span class="f87-tag off">已停牌</span>'}</span>
<span class="f87-cur-sub"><span>保证金交易 · 多空双向</span></span></span>
<span class="f87-row-px"><span class="p" data-live="pair:${esc(p.pair)}:price">${fmtRate(p.price)}</span><br>
<span class="f87-chg ${dirCls(p.changeBp)}" data-live="pair:${esc(p.pair)}:chg">${fmtBp(p.changeBp)}</span></span></button>`;
}
function marginEstHtml() {
const p = pairByName(S.mgPair);
const margin = Math.round(num(S.mgMargin) * 100);
const lev = Math.max(1, num(S.mgLev) || 1);
return `<div class="row"><span>货币对 / 现价</span><b>${p ? esc(p.pair) + ' · ' : ''}<span data-live="pair:${esc(S.mgPair)}:price">${fmtRate(p ? p.price : null)}</span></b></div>
<div class="row"><span>名义仓位</span><b>${margin ? fmtMoney(margin * lev) : '--'}</b></div>
<div class="row"><span>强平参考（约反向 ${(100 / lev).toFixed(1)}%）</span><b class="f87-up">${p && p.price != null
? fmtRate(Math.max(0, S.mgSide === 'long' ? p.price * (1 - 1 / lev) : p.price * (1 + 1 / lev))) : '--'}</b></div>
<div class="row"><span>最大亏损</span><b>${margin ? fmtMoney(margin) + '（全部保证金）' : '--'}</b></div>`;
}
function positionHtml(p) {
return `<div class="f87-hold"><div class="f87-hold-head">
<span class="f87-badge sm">${esc(p.pair.slice(0, 3) || 'FX')}</span>
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(p.pair)}
<span class="f87-tag ${p.side === 'long' ? 'danger' : 'ok'}">${p.side === 'long' ? '做多' : '做空'} ${esc(p.lev)}x</span></span>
<span class="f87-cur-sub"><span>保证金 ${fmtCents(p.marginCents)}</span>
<span>开仓 ${fmtRate(p.entryRate)}</span>
<span>现价 <span data-live="pos:${esc(p.id)}:rate">${fmtRate(p.curRate ?? (pairByName(p.pair) || {}).price)}</span></span>
${p.liqRate != null ? `<span>强平 ${fmtRate(p.liqRate)}</span>` : ''}</span></span>
<span class="f87-hold-amt"><div class="p f87-${p.pnlCents == null ? 'flat' : dirCls(p.pnlCents)}" data-live="pos:${esc(p.id)}:pnl">${p.pnlCents == null ? '--' : (p.pnlCents > 0 ? '+' : '') + fmtMoney(p.pnlCents)}</div>
<div class="a f87-flat">浮动盈亏${p.pnlBp != null ? ' ' + fmtBp(p.pnlBp) : ''}</div></span></div>
<div class="f87-hold-meta">
${p.tpBp ? `<span>止盈 <b>${(p.tpBp / 100).toFixed(2)}%</b></span>` : ''}
${p.slBp ? `<span>止损 <b>${(p.slBp / 100).toFixed(2)}%</b></span>` : ''}
${p.createdAt ? `<span>开仓时间 <b>${esc(fmtTime(p.createdAt))}</b></span>` : ''}
</div>
<div class="f87-hold-actions"><button class="f87-btn sell" data-act="margin-close" data-id="${esc(p.id)}">平仓结算</button></div></div>`;
}
function orderHtml(o) {
return `<div class="f87-hold"><div class="f87-hold-head">
<span class="f87-badge sm">${esc(o.pair.slice(0, 3) || 'FX')}</span>
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(o.pair)}
<span class="f87-tag ${o.side === 'long' ? 'danger' : 'ok'}">${o.side === 'long' ? '做多' : '做空'} ${esc(o.lev)}x</span>
<span class="f87-tag hot">限价挂单</span></span>
<span class="f87-cur-sub"><span>挂单价 ${fmtRate(o.limitRate)}</span>
<span>保证金 ${fmtCents(o.marginCents)}</span>
<span>现价 <span data-live="pair:${esc(o.pair)}:price">${fmtRate((pairByName(o.pair) || {}).price)}</span></span></span></span>
<span class="f87-hold-amt"><div class="p">${esc(o.status)}</div>
<div class="a f87-flat">${o.createdAt ? esc(fmtTime(o.createdAt)) : ''}</div></span></div>
${orderPending(o) ? `<div class="f87-hold-actions"><button class="f87-btn gray" data-act="order-cancel" data-id="${esc(o.id)}">撤销挂单</button></div>` : ''}
</div>`;
}
function viewMargin() {
if (stateGate()) return;
const p = pairByName(S.mgPair);
const levMax = p ? p.levMax : 20;
const levOpts = [2, 5, 10, 20, 50, 100].filter(x => x <= levMax);
if (S.mgLev > levMax) S.mgLev = levMax;
bodyEl().innerHTML = `<div class="f87-wrap">${bannerHtml()}
<div class="f87-card"><h3>${icon('gauge', 17)}货币对行情<span class="f87-live" style="margin-left:auto"><i></i>秒级刷新</span></h3>
${S.pairs.length ? S.pairs.map(pairRow).join('') : emptyHtml('暂无货币对，站长上架后这里会自动出现', false)}
</div>
<div class="f87-card"><h3>${icon('zap', 17)}保证金交易<span class="f87-tag hot">高风险</span></h3>
<div class="f87-seg">
<button class="${S.mgMode === 'market' ? 'on' : ''}" data-act="mg-mode" data-id="market">市价开仓</button>
<button class="${S.mgMode === 'limit' ? 'on' : ''}" data-act="mg-mode" data-id="limit">限价挂单</button></div>
<div class="f87-field"><label>货币对</label>
<div class="f87-input"><select data-keep="mgPair" data-f="mgPair">
${S.pairs.map(x => `<option value="${esc(x.pair)}"${x.pair === S.mgPair ? ' selected' : ''}>${esc(x.pair)} · ${fmtRate(x.price)} · 最高 ${x.levMax}x</option>`).join('')}
</select></div></div>
<div class="f87-field"><label>方向</label><div class="f87-seg">
<button class="${S.mgSide === 'long' ? 'on long' : ''}" data-act="mg-side" data-id="long">做多（看涨）</button>
<button class="${S.mgSide === 'short' ? 'on short' : ''}" data-act="mg-side" data-id="short">做空（看跌）</button></div></div>
<div class="f87-2col">
<div class="f87-field"><label>保证金（虚拟 ¥）</label>
<div class="f87-input"><input data-keep="mgMargin" data-f="mgMargin" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.mgMargin)}"><span class="unit">¥</span></div></div>
<div class="f87-field"><label>杠杆（最高 ${levMax}x）</label>
<div class="f87-input"><input data-keep="mgLev" data-f="mgLev" type="number" inputmode="numeric" min="1" max="${levMax}" value="${esc(S.mgLev)}"><span class="unit">x</span></div></div>
</div>
<div class="f87-quick">${levOpts.map(x =>
`<button class="f87-chipbtn${num(S.mgLev) === x ? ' on' : ''}" data-act="mg-lev" data-id="${x}">${x}x</button>`).join('')}</div>
${S.mgMode === 'limit' ? `<div class="f87-field"><label>限价汇率（到价自动开仓）</label>
<div class="f87-input"><input data-keep="mgLimit" data-f="mgLimit" type="number" inputmode="decimal" min="0" step="any" placeholder="${p && p.price != null ? fmtRate(p.price) : '0.0000'}" value="${esc(S.mgLimit)}"></div></div>` : ''}
<div class="f87-2col">
<div class="f87-field"><label>止盈（%，可选）</label>
<div class="f87-input"><input data-keep="mgTp" data-f="mgTp" type="number" inputmode="decimal" min="0" placeholder="如 5" value="${esc(S.mgTp)}"><span class="unit">%</span></div></div>
<div class="f87-field"><label>止损（%，可选）</label>
<div class="f87-input"><input data-keep="mgSl" data-f="mgSl" type="number" inputmode="decimal" min="0" placeholder="如 3" value="${esc(S.mgSl)}"><span class="unit">%</span></div></div>
</div>
<div class="f87-est" data-role="mgEst">${marginEstHtml()}</div>
<button class="f87-btn solid block" style="margin-top:13px" data-act="margin-open" ${p && p.listed ? '' : 'disabled'}>
${S.mgMode === 'limit' ? '提交限价挂单' : '开' + (S.mgSide === 'long' ? '多' : '空') + '仓 ' + esc(S.mgLev) + 'x'}</button>
<p class="f87-note">杠杆放大盈亏，价格反向波动约 ${(100 / Math.max(1, num(S.mgLev) || 1)).toFixed(1)}% 即可亏光保证金并可能被强平，以服务端结算为准。${DISCLAIMER}</p></div>

<div class="f87-card"><h3>${icon('zap', 17)}我的持仓<span class="f87-sub" style="margin-left:auto">${S.positions.length} 笔</span></h3>
${S.positions.length ? S.positions.map(positionHtml).join('') : emptyHtml('暂无保证金持仓', false)}
</div>
<div class="f87-card"><h3>${icon('clock', 17)}我的挂单<span class="f87-sub" style="margin-left:auto">${S.orders.filter(orderPending).length} 笔待成交</span></h3>
${S.orders.length ? S.orders.map(orderHtml).join('') : emptyHtml('暂无限价挂单', false)}
</div></div>`;
}

/* ---------- 多币种存款 ---------- */
function depositEstHtml() {
const c = curByCode(S.depCode);
const amt = num(S.depAmt);
const baseBp = c && c.demandRateBp != null ? c.demandRateBp : null;
return `<div class="row"><span>币种 / 活期年化</span><b>${c ? esc(c.name) + ' ' + esc(c.code) : '--'} · ${baseBp == null ? '--' : (baseBp / 100).toFixed(2) + '%'}</b></div>
<div class="row"><span>期限</span><b>${num(S.depDays) === 0 ? '活期（随时赎回）' : esc(S.depDays) + ' 天定期'}</b></div>
<div class="row"><span>存入金额</span><b>${amt > 0 && c ? esc(c.symbol) + amt.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + ' ' + esc(c.code) : '--'}</b></div>
<div class="row"><span>${esc(S.depCode)} 可用余额</span><b>${c ? esc(c.symbol) : ''}${fmtMicro(availMicro(S.depCode))}</b></div>
<div class="row"><span>预计利息</span><b>以服务端利率与期限结算为准</b></div>`;
}
function depositHtml(d) {
const c = curByCode(d.code) || { code: d.code, name: d.code, symbol: CUR_SYMBOL[d.code] || d.code.slice(0, 2), color: '' };
const active = depositActive(d);
return `<div class="f87-hold"><div class="f87-hold-head">${curBadge(c, 'sm')}
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(c.name)}存款<span class="code">${esc(d.code)}</span>
<span class="f87-tag ${active ? 'ok' : 'off'}">${active ? (num(d.days) === 0 ? '活期' : '定期 ' + esc(d.days) + ' 天') : esc(d.status || '已结束')}</span></span>
<span class="f87-cur-sub"><span>年化 ${d.rateBp == null ? '--' : (d.rateBp / 100).toFixed(2) + '%'}</span>
${d.maturesAt ? `<span>到期 ${esc(fmtTime(d.maturesAt))}</span>` : ''}
${d.startsAt ? `<span>存入 ${esc(fmtTime(d.startsAt))}</span>` : ''}</span></span>
<span class="f87-hold-amt"><div class="p">${esc(c.symbol)}${fmtMicro(d.amountMicro)}</div>
<div class="a f87-flat">${d.valueCents != null ? '≈ ' + fmtMoney(d.valueCents) : ''}</div></span></div>
<div class="f87-hold-meta">
<span>已计利息 <b>${d.interestMicro != null ? esc(c.symbol) + fmtMicro(d.interestMicro)
: d.interestCents != null ? fmtMoney(d.interestCents) : '--'}</b></span>
</div>
${active ? `<div class="f87-hold-actions"><button class="f87-btn" data-act="deposit-redeem" data-id="${esc(d.id)}">赎回本息</button></div>` : ''}
</div>`;
}
function viewDeposit() {
if (stateGate()) return;
bodyEl().innerHTML = `<div class="f87-wrap">${bannerHtml()}${assetHtml()}
<div class="f87-card"><h3>${icon('vault', 17)}多币种存款</h3>
<p class="f87-sub">用已兑换的外币余额存入活期/定期，利息按服务端年化与期限结算，赎回回到对应币种余额。${DISCLAIMER}</p>
<div class="f87-chips scroll" style="margin-top:12px">${S.currencies.filter(c => c.listed).map(c =>
`<button class="f87-chipbtn${c.code === S.depCode ? ' on' : ''}" data-act="dep-cur" data-id="${esc(c.code)}">${esc(c.symbol)} ${esc(c.code)} · 活期 ${c.demandRateBp == null ? '--' : (c.demandRateBp / 100).toFixed(2) + '%'}</button>`).join('')}</div>
<div class="f87-field"><label>存入币种</label>
<div class="f87-input"><select data-keep="depCode" data-f="depCode">${curOptions(S.depCode, true)}</select></div></div>
<div class="f87-field"><label>存入金额</label>
<div class="f87-input f87-amt-input"><input data-keep="depAmt" data-f="depAmt" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.depAmt)}"><span class="unit">${esc(S.depCode)}</span></div></div>
<div class="f87-quick">${[100, 500, 1000, 5000].map(v =>
`<button class="f87-chipbtn" data-act="dep-quick" data-id="${v}">${v}</button>`).join('')}
<button class="f87-chipbtn" data-act="dep-all">全部</button></div>
<div class="f87-field"><label>期限</label>
<div class="f87-chips" style="margin-bottom:0">${[[0, '活期'], [7, '7 天'], [30, '30 天'], [90, '90 天'], [180, '180 天'], [365, '365 天']]
.map(([d, t]) => `<button class="f87-chipbtn${num(S.depDays) === d ? ' on' : ''}" data-act="dep-days" data-id="${d}">${t}</button>`).join('')}</div></div>
<div class="f87-est" data-role="depEst">${depositEstHtml()}</div>
<button class="f87-btn solid block" style="margin-top:13px" data-act="deposit">存入${num(S.depDays) === 0 ? '活期' : '定期 ' + esc(S.depDays) + ' 天'}</button>
<p class="f87-note">余额不足时先到「全球货币」兑换对应币种。提前赎回利息以服务端规则为准。</p></div>
<div class="f87-card"><h3>${icon('vault', 17)}我的存款<span class="f87-sub" style="margin-left:auto">${S.deposits.filter(depositActive).length} 笔在存</span></h3>
${S.deposits.length ? S.deposits.map(depositHtml).join('') : emptyHtml('暂无存款，存入第一笔多币种存款吧', false)}
</div></div>`;
}

/* ---------- 上市公司 ---------- */
function marketOptions() {
const ms = S.companiesMeta.markets.map(m => [
String(pick(m, ['market', 'code', 'key'], '')),
String(pick(m, ['label', 'name', 'title'], pick(m, ['market', 'code'], ''))),
pick(m, ['count', 'total'], null),
]).filter(m => m[0]);
return ms.length ? ms : FALLBACK_MARKETS.map(([k, t]) => [k, t, null]);
}
function marketLabel(market) {
const hit = marketOptions().find(m => m[0] === String(market));
return hit ? hit[1] : String(market || '');
}
function companyBadge(c, cls) {
const bg = c.badgeColor ? ` style="background:linear-gradient(145deg,${esc(c.badgeColor)},${esc(c.badgeColor)}cc)"` : '';
return `<span class="f87-badge${cls ? ' ' + cls : ''}"${bg}>${esc(c.badgeText || c.name.slice(0, 1))}</span>`;
}
function companyRow(c) {
return `<button class="f87-rowitem" data-act="open-company" data-market="${esc(c.market)}" data-code="${esc(c.code)}">
${companyBadge(c, 'sm')}
<span class="f87-row-main"><span class="f87-cur-name">${esc(c.name)}<span class="code">${esc(c.code)}</span>
${c.suspended ? '<span class="f87-tag off">停牌</span>' : ''}</span>
<span class="f87-cur-sub"><span>${esc(marketLabel(c.market))}</span>
${c.board ? `<span>${esc(c.board)}</span>` : ''}
${c.industry ? `<span>${esc(c.industry)}</span>` : ''}
${c.region ? `<span>${esc(c.region)}</span>` : ''}</span></span>
<span class="f87-row-px"><span class="p" data-live="co:${esc(companyKey(c))}:price">${fmtPriceCents(c.priceCents ?? 0)}</span><br>
<span class="f87-chg ${dirCls(c.changeBp)}" data-live="co:${esc(companyKey(c))}:chg">${fmtBp(c.changeBp)}</span></span></button>`;
}
function holdingRow(h) {
return `<div class="f87-hold"><div class="f87-hold-head">
<span class="f87-badge sm"${h.badgeColor ? ` style="background:linear-gradient(145deg,${esc(h.badgeColor)},${esc(h.badgeColor)}cc)"` : ''}>${esc(h.badgeText || h.name.slice(0, 1))}</span>
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(h.name)}<span class="code">${esc(h.code)}</span></span>
<span class="f87-cur-sub"><span>${esc(marketLabel(h.market))}</span>
<span>持有 ${fmtMicro(h.qtyMicro)} 股</span>
<span>现价 ${h.priceCents == null ? '--' : fmtPriceCents(h.priceCents)}</span></span></span>
<span class="f87-hold-amt"><div class="p">${fmtCents(h.valueCents)}</div>
<div class="a f87-${h.pnlCents == null ? 'flat' : dirCls(h.pnlCents)}">${h.pnlCents == null ? '浮盈 --'
: (h.pnlCents > 0 ? '+' : '') + fmtMoney(h.pnlCents) + (h.pnlBp != null ? '（' + fmtBp(h.pnlBp) + '）' : '')}</div></span></div>
<div class="f87-hold-actions">
<button class="f87-btn buy" data-act="holding-open" data-market="${esc(h.market)}" data-code="${esc(h.code)}">加仓 / 详情</button>
<button class="f87-btn sell" data-act="holding-sell" data-market="${esc(h.market)}" data-code="${esc(h.code)}">卖出</button>
</div></div>`;
}
function viewCompanies() {
if (stateGate()) return;
if (S.detail) { viewCompanyDetail(); return; }
const markets = marketOptions();
const industries = S.companiesMeta.industries.map(x => [
String(pick(x, ['industry', 'name', 'label'], '')),
pick(x, ['count', 'total'], null),
]).filter(x => x[0]);
const pages = Math.max(1, Math.ceil(S.comp.total / S.comp.size));
bodyEl().innerHTML = `<div class="f87-wrap">${bannerHtml()}
<div class="f87-card"><h3>${icon('building', 17)}上市公司
<span class="f87-sub" style="margin-left:auto">${S.companiesMeta.total != null ? '共 ' + esc(S.companiesMeta.total) + ' 家 · ' : ''}站内行情</span></h3>
<p class="f87-sub">覆盖上交所、深交所、北交所、港股、美股与欧洲市场。公司徽标为名称首字加品牌色，不使用商标图。${DISCLAIMER}</p>
<div class="f87-search" style="margin-top:12px">${icon('search', 17)}
<input data-keep="compQ" data-f="compQ" placeholder="搜公司名 / 代码" value="${esc(S.comp.q)}" autocomplete="off"></div>
<div class="f87-chips scroll">
<button class="f87-chipbtn${!S.comp.market ? ' on' : ''}" data-act="comp-market" data-id="">全部市场</button>
${markets.map(([k, t, n]) => `<button class="f87-chipbtn${S.comp.market === k ? ' on' : ''}" data-act="comp-market" data-id="${esc(k)}">${esc(t)}${n != null ? ' ' + esc(n) : ''}</button>`).join('')}
</div>
${industries.length ? `<div class="f87-chips scroll">
<button class="f87-chipbtn${!S.comp.industry ? ' on' : ''}" data-act="comp-industry" data-id="">全部行业</button>
${industries.slice(0, 40).map(([k, n]) => `<button class="f87-chipbtn${S.comp.industry === k ? ' on' : ''}" data-act="comp-industry" data-id="${esc(k)}">${esc(k)}${n != null ? ' ' + esc(n) : ''}</button>`).join('')}
</div>` : ''}
<div class="f87-flexrow"><span class="f87-sub grow">${S.comp.loading && !S.comp.loaded ? '加载中…'
: '共 ' + S.comp.total + ' 家 · 第 ' + S.comp.page + ' / ' + pages + ' 页'}</span>
<span class="f87-live"><i></i>秒级刷新</span></div>
<div style="margin-top:6px">${S.comp.err && !S.comp.items.length
? emptyHtml(S.comp.err, true)
: S.comp.items.length ? S.comp.items.map(companyRow).join('')
: S.comp.loaded ? emptyHtml('没有匹配的公司，换个市场/行业/关键词试试', false)
: `<div class="f87-loading"><span class="f87-spin"></span>加载上市公司…</div>`}</div>
<div class="f87-pager">
<button class="f87-btn gray small" data-act="comp-page" data-id="prev" ${S.comp.page <= 1 ? 'disabled' : ''}>上一页</button>
<span>${S.comp.page} / ${pages}</span>
<button class="f87-btn gray small" data-act="comp-page" data-id="next" ${S.comp.page >= pages ? 'disabled' : ''}>下一页</button>
</div></div>
<div class="f87-card"><h3>${icon('chart', 17)}我的公司持仓
<span class="f87-sub" style="margin-left:auto">${S.holdings.length} 家 · ${fmtMoney(S.holdings.reduce((s, h) => s + (h.valueCents || 0), 0))}</span></h3>
${S.holdings.length ? S.holdings.map(holdingRow).join('')
: emptyHtml(S.holdingsLoaded ? '暂无持仓，点上方公司买入第一笔吧' : '加载持仓…', false)}
<p class="f87-note">买入从钱包扣款、卖出结算回钱包，以服务端模拟价为准。${DISCLAIMER}</p></div>
</div>`;
}
function viewCompanyDetail() {
const c = S.detail;
const h = S.holdings.find(x => x.market === c.market && x.code === c.code);
bodyEl().innerHTML = `<div class="f87-wrap">
<button class="f87-btn gray small" data-act="comp-back">${icon('back', 15)}返回上市公司</button>
<div class="f87-card" style="margin-top:12px">
<div class="f87-flexrow">${companyBadge(c, 'lg')}
<span class="grow"><span class="f87-cur-name" style="font-size:18px">${esc(c.name)}<span class="code">${esc(c.code)}</span>
${c.suspended ? '<span class="f87-tag off">停牌</span>' : '<span class="f87-tag ok">交易中</span>'}</span>
<span class="f87-cur-sub"><span>${esc(marketLabel(c.market))}</span>
${c.board ? `<span>${esc(c.board)}</span>` : ''}
${c.industry ? `<span>${esc(c.industry)}</span>` : ''}
${c.region ? `<span>${esc(c.region)}</span>` : ''}</span></span>
<span class="f87-live"><i></i>秒级刷新</span></div>
<div style="margin-top:14px"><span class="f87-bigpx" data-live="co:${esc(companyKey(c))}:price">${fmtPriceCents(c.priceCents ?? 0)}</span>
<span class="f87-chg ${dirCls(c.changeBp)}" data-live="co:${esc(companyKey(c))}:chg" style="font-size:13px;padding:4px 10px">${fmtBp(c.changeBp)}</span></div>
<div class="f87-kv">
<div><label>市场</label><span>${esc(marketLabel(c.market))}</span></div>
<div><label>板块</label><span>${esc(c.board || '--')}</span></div>
<div><label>行业</label><span>${esc(c.industry || '--')}</span></div>
<div><label>地区</label><span>${esc(c.region || '--')}</span></div>
<div><label>代码</label><span>${esc(c.code)}</span></div>
<div><label>状态</label><span>${c.suspended ? '停牌' : '交易中'}</span></div>
</div>
${h ? `<div class="f87-est"><div class="row"><span>我的持仓</span><b>${fmtMicro(h.qtyMicro)} 股 · ${fmtCents(h.valueCents)}</b></div>
<div class="row"><span>浮盈</span><b class="f87-${h.pnlCents == null ? 'flat' : dirCls(h.pnlCents)}">${h.pnlCents == null ? '--'
: (h.pnlCents > 0 ? '+' : '') + fmtMoney(h.pnlCents) + (h.pnlBp != null ? '（' + fmtBp(h.pnlBp) + '）' : '')}</b></div></div>` : ''}
</div>
<div class="f87-card"><h3>${icon('chart', 17)}买入</h3>
<div class="f87-field"><label>买入金额（虚拟 ¥，从钱包扣款）</label>
<div class="f87-input f87-amt-input"><input data-keep="coBuyYuan" data-f="coBuyYuan" type="number" inputmode="decimal" min="0" placeholder="0.00" value="${esc(S.coBuyYuan || '')}"><span class="unit">¥</span></div></div>
<div class="f87-quick">${[100, 500, 1000, 5000].map(v =>
`<button class="f87-chipbtn" data-act="co-quick" data-id="${v}">¥${v}</button>`).join('')}</div>
<div class="f87-est" data-role="coBuyEst">${companyBuyEstHtml(c)}</div>
<button class="f87-btn buy block" style="margin-top:13px" data-act="company-buy" ${c.suspended ? 'disabled' : ''}>
${c.suspended ? '停牌中，不可买入' : '买入 ' + esc(c.name)}</button>
${h ? `<button class="f87-btn sell block" style="margin-top:10px" data-act="company-sell">卖出持仓（${fmtMicro(h.qtyMicro)} 股）</button>` : ''}
<p class="f87-note">股价为站内模拟行情，成交以服务端结果为准。${DISCLAIMER}</p></div>
</div>`;
}
function companyBuyEstHtml(c) {
const amt = Math.round(num(S.coBuyYuan) * 100);
const qty = amt > 0 && c.priceCents > 0 ? amt / c.priceCents : 0;
return `<div class="row"><span>预计到账</span><b>${qty ? qty.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + ' 股' : '--'}</b></div>
<div class="row"><span>参考价</span><b data-live="co:${esc(companyKey(c))}:price">${fmtPriceCents(c.priceCents ?? 0)}</b></div>
<div class="row"><span>钱包可用</span><b>${fmtCents(walletCents())}</b></div>`;
}

/* ---------- 竞速 ---------- */
function racePhaseTag(r) {
if (r.phase === 'live') return '<span class="f87-tag danger">进行中</span>';
if (r.phase === 'done') return '<span class="f87-tag off">已结束</span>';
return '<span class="f87-tag ok">报名中</span>';
}
function rankRowsHtml(rows) {
if (!rows.length) return '';
return rows.map(r => `<div class="f87-rank-row${r.isMe ? ' me' : ''}">
<span class="f87-rank-no${r.rank <= 3 ? ' r' + r.rank : ''}">${r.rank}</span>
<span class="grow" style="flex:1;min-width:0"><b>${esc(r.name)}</b>${r.isMe ? ' <span class="f87-tag">我</span>' : ''}
${r.valueCents != null ? `<div class="f87-sub">资产 ${fmtMoney(r.valueCents)}</div>` : ''}</span>
<span>${r.returnBp != null ? `<b class="f87-${dirCls(r.returnBp)}">${fmtBp(r.returnBp)}</b>` : ''}</span></div>`).join('');
}
function raceCardHtml(r) {
const mine = myEntryOf(r.id);
const joined = r.joined || !!mine;
const now = Date.now();
const count = r.phase === 'open' && r.startsAt > now
? `<span class="f87-count" data-count-to="${r.startsAt}" data-count-label="距开赛 ">${icon('clock', 14)}距开赛 ${fmtCountdown(r.startsAt - now)}</span>`
: r.phase === 'live' && r.endsAt > now
? `<span class="f87-count" data-count-to="${r.endsAt}" data-count-label="距结束 ">${icon('clock', 14)}距结束 ${fmtCountdown(r.endsAt - now)}</span>`
: '';
const myRank = mine ? pick(mine, ['rank', 'position'], null) : null;
const myRet = mine && mine.return_bp != null ? num(mine.return_bp) : null;
const levMax = num(pick(r.raw, ['lev_max', 'max_lev'], 0)) || 20;
return `<div class="f87-race${r.phase === 'live' ? ' live' : ''}">
<div class="f87-race-head"><span class="f87-race-title">${esc(r.title)}</span>${racePhaseTag(r)}
${r.pair ? `<span class="f87-tag">${esc(r.pair)}</span>` : ''}
${joined ? '<span class="f87-tag">已报名</span>' : ''}${count}</div>
${r.desc ? `<p class="f87-sub" style="margin:6px 0 0">${esc(r.desc)}</p>` : ''}
<div class="f87-hold-meta">
<span>报名费 <b>${r.feeCents == null ? '免费' : fmtMoney(r.feeCents)}</b></span>
${r.capitalCents != null ? `<span>虚拟本金 <b>${fmtMoney(r.capitalCents)}</b></span>` : ''}
${r.prizeCents != null ? `<span>奖池 <b>${fmtMoney(r.prizeCents)}</b></span>` : ''}
${r.participants != null ? `<span>参赛 <b>${esc(r.participants)}${r.capacity ? ' / ' + esc(r.capacity) : ''} 人</b></span>` : ''}
${r.startsAt ? `<span>开赛 <b>${fmtTime(r.startsAt)}</b></span>` : ''}
${r.endsAt ? `<span>结束 <b>${fmtTime(r.endsAt)}</b></span>` : ''}
${myRank != null ? `<span>我的名次 <b>第 ${esc(myRank)} 名</b></span>` : ''}
${myRet != null ? `<span>我的收益 <b class="f87-${dirCls(myRet)}">${fmtBp(myRet)}</b></span>` : ''}
</div>
${r.phase === 'live' && joined ? `<div class="f87-est" style="margin-top:12px">
<div class="row"><span>竞速交易${r.pair ? ' · ' + esc(r.pair) : ''}</span><b>虚拟本金内操作</b></div>
<div class="f87-field"><label>方向</label><div class="f87-seg">
<button class="${S.raceSide === 'long' ? 'on long' : ''}" data-act="race-side" data-id="long">做多</button>
<button class="${S.raceSide === 'short' ? 'on short' : ''}" data-act="race-side" data-id="short">做空</button></div></div>
<div class="f87-field"><label>杠杆（最高 ${levMax}x）</label>
<div class="f87-quick" style="margin-top:0">${[2, 5, 10, 20, 50].filter(x => x <= levMax).map(x =>
`<button class="f87-chipbtn${num(S.raceLev) === x ? ' on' : ''}" data-act="race-lev" data-id="${x}">${x}x</button>`).join('')}</div></div>
<button class="f87-btn ${S.raceSide === 'long' ? 'buy' : 'sell'} block" style="margin-top:13px" data-act="race-trade" data-id="${esc(r.id)}">
确认${S.raceSide === 'long' ? '做多' : '做空'} ${esc(S.raceLev)}x</button></div>` : ''}
<div class="f87-hold-actions">
${r.phase !== 'done' && !joined ? `<button class="f87-btn solid" data-act="race-join" data-id="${esc(r.id)}">报名参赛${r.feeCents ? ' · ' + fmtMoney(r.feeCents) : ''}</button>` : ''}
${r.rankings.length ? `<button class="f87-btn gray" data-act="race-rank" data-id="${esc(r.id)}">${icon('trophy', 15)}本场排名</button>` : ''}
</div></div>`;
}
function viewRace() {
if (stateGate()) return;
const order = { live: 0, open: 1, done: 2 };
const races = S.races.slice().sort((a, b) => order[a.phase] - order[b.phase]);
bodyEl().innerHTML = `<div class="f87-wrap">${bannerHtml()}
<div class="f87-card"><h3>${icon('flag', 17)}外汇竞速<span class="f87-live" style="margin-left:auto"><i></i>秒级刷新</span></h3>
<p class="f87-sub">报名后用虚拟本金在限定时间内做多/做空货币对，收益率高者胜。报名费与奖金均为站内虚拟金额。${DISCLAIMER}</p>
<div style="margin-top:12px">${races.length ? races.map(raceCardHtml).join('')
: emptyHtml('暂无竞速场次，站长开赛后这里会自动出现', false)}</div></div>
${eventsCardHtml(3)}</div>`;
}

/* ---------- 流水 ---------- */
function ledgerRows() {
const st = S.state || {};
const raw = pick(st, ['ledger', 'transactions', 'flows', 'records', 'history'], null)
|| (Array.isArray(st.assets) ? st.assets : null);
return asList(raw).filter(x => x && typeof x === 'object').map((x, i) => ({
raw: x, idx: i,
title: String(pick(x, ['title', 'type', 'kind', 'action', 'name', 'desc'], '流水')),
sub: String(pick(x, ['sub', 'detail', 'note', 'remark', 'pair', 'code', 'currency'], '')),
amountCents: moneyOf(x, ['amount_cny', 'value', 'amount', 'delta', 'change']),
amountMicro: x.amount_micro != null ? String(x.amount_micro) : null,
code: String(pick(x, ['code', 'currency'], '')).toUpperCase(),
time: pick(x, ['created_at', 'at', 'time'], ''),
}));
}
function viewLedger() {
if (stateGate()) return;
const rows = ledgerRows();
const a = assetSummary();
bodyEl().innerHTML = `<div class="f87-wrap">${assetHtml()}
<div class="f87-card"><h3>${icon('list', 17)}资金流水<span class="f87-sub" style="margin-left:auto">兑换 / 保证金 / 存款 / 公司买卖 / 竞速</span></h3>
${rows.length ? rows.map(r => `<div class="f87-hold"><div class="f87-hold-head">
<span style="flex:1;min-width:0"><span class="f87-cur-name">${esc(r.title)}</span>
<span class="f87-cur-sub">${r.sub ? `<span>${esc(r.sub)}</span>` : ''}
${r.time ? `<span>${esc(fmtTime(r.time))}</span>` : ''}</span></span>
<span class="f87-hold-amt"><div class="p f87-${r.amountCents == null ? 'flat' : dirCls(r.amountCents)}">${
r.amountCents != null ? (r.amountCents > 0 ? '+' : '') + fmtMoney(r.amountCents)
: r.amountMicro != null ? (r.amountMicro > 0 ? '+' : '') + fmtMicro(r.amountMicro) + ' ' + esc(r.code)
: '--'}</div></span></div></div>`).join('')
: emptyHtml('暂无流水记录，兑换、开仓、存款或买卖公司后在这里汇总', false)}
<p class="f87-note">流水以服务端记录为准。当前汇总：钱包 ${fmtMoney(a.wallet)} · 外币余额 ${fmtMoney(a.balVal)} ·
存款 ${fmtMoney(a.depVal)} · 公司持仓 ${S.holdingsLoaded ? fmtMoney(a.holdVal) : '--'} ·
保证金占用 ${fmtMoney(a.marginVal)}。${DISCLAIMER}</p></div>
${eventsCardHtml(5)}</div>`;
}

/* ---------- 确认弹窗（无全局支付盘时的回退，仿 arena1186） ---------- */
function confirmSheet(title, rows, opts = {}) {
return new Promise(resolve => {
S.sheetOpen = true;
const mask = document.createElement('div');
mask.className = 'f87-mask';
mask.innerHTML = `<div class="f87-sheet" role="dialog" aria-label="${esc(title)}">
<h3>${icon(opts.icon || 'shield', 19)}${esc(title)}</h3>
<div class="desc">${esc(opts.desc || DISCLAIMER + '请确认后输入支付密码。')}</div>
<div class="f87-confirm-kv">${rows.map(([k, v, cls]) =>
`<div class="${cls || ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
${opts.warn ? `<div class="f87-warn">${icon('alert', 16)}<span>${esc(opts.warn)}</span></div>` : ''}
${opts.extraHtml || ''}
${opts.needPay === false ? '' : `<div class="f87-field"><label>支付密码</label>
<div class="f87-input"><input type="password" data-f="payPwd" autocomplete="current-password" placeholder="请输入支付密码">
<button class="eye" data-act="eye" aria-label="显示或隐藏密码">${icon('eye', 19)}</button></div></div>`}
<div class="f87-sheet-actions">
<button class="f87-btn gray" data-x="cancel">取消</button>
<button class="f87-btn solid" data-x="ok">${esc(opts.okText || '确认')}</button>
</div></div>`;
S.root.appendChild(mask);
const done = v => { mask.remove(); S.sheetOpen = false; resolve(v); };
mask.addEventListener('click', e => {
const eye = e.target.closest('[data-act="eye"]');
if (eye) {
const inp = mask.querySelector('[data-f="payPwd"]');
inp.type = inp.type === 'password' ? 'text' : 'password';
inp.focus(); return;
}
const pct = e.target.closest('[data-pct]');
if (pct && opts.onPct) { opts.onPct(num(pct.dataset.pct), mask); return; }
if (e.target === mask) return done(null);
const x = e.target.closest('[data-x]');
if (!x) return;
if (x.dataset.x === 'cancel') return done(null);
const fields = {};
mask.querySelectorAll('[data-f]').forEach(el => { fields[el.dataset.f] = el.value; });
if (opts.needPay !== false && !fields.payPwd) { toast('请输入支付密码'); return; }
done(fields);
});
const pwd = mask.querySelector('[data-f="payPwd"]');
if (pwd) setTimeout(() => pwd.focus(), 60);
});
}
async function askPayPassword(title, sub, rows, anchor, warn) {
if (typeof window.pinPadAsk === 'function') {
try {
const pw = await window.pinPadAsk({ title, sub, anchor: anchor || S.root });
return pw || null;
} catch { /* 支付盘异常则回退密码框 */ }
}
const f = await confirmSheet(title, rows, { okText: '确认支付', icon: 'lock', warn });
return f ? f.payPwd : null;
}
async function afterAction(msg, view) {
toast(msg);
await loadState(true);
S.structSig = structSig();
if (view) switchView(view); else render();
}

/* ---------- 交易动作 ---------- */
async function doExchange(anchor) {
if (S.busy) return;
const from = curByCode(S.exFrom), to = curByCode(S.exTo);
if (!from || !to) { toast('请选择兑换币种'); return; }
if (from.code === to.code) { toast('卖出与买入币种不能相同'); return; }
if (!from.listed || !to.listed) { toast('该币种已下架'); return; }
const amtMicro = parseAmtBig(S.exAmt, 1000000);
if (!amtMicro) { toast('请输入兑换金额'); return; }
if (amtMicro > availMicro(from.code)) {
toast(from.code + ' 可用余额不足（' + from.symbol + fmtMicro(availMicro(from.code)) + '）'); return;
}
const kindTxt = S.exKind === 'cash' ? '现钞' : '现汇';
const rows = [['兑换', from.name + ' ' + from.code + ' → ' + to.name + ' ' + to.code],
['方式', kindTxt], ['卖出金额', from.symbol + fmtMicro(amtMicro) + ' ' + from.code, 'total'],
['参考汇率', '1 ' + from.code + ' ≈ ¥' + fmtRate(from.rate) + ' · 1 ' + to.code + ' ≈ ¥' + fmtRate(to.rate)]];
const pw = await askPayPassword('兑换确认',
from.code + ' → ' + to.code + ' · ' + from.symbol + fmtMicro(amtMicro), rows, anchor);
if (!pw) return;
const sig = 'ex:' + from.code + '>' + to.code + ':' + amtMicro + ':' + S.exKind;
S.busy = true;
try {
const r = await api(B + '/exchange', { method: 'POST', body: {
from: from.code, to: to.code, amount_micro: amtMicro.toString(), kind: S.exKind,
pay_password: pw, idem_key: idemFor(sig),
} });
delete S.idemCache[sig]; S.exAmt = '';
await afterAction((r && r.msg) || '兑换成功，已计入多币种余额');
} catch (e) { toast(friendlyErr(e, '兑换')); }
S.busy = false;
}
async function doMarginOpen(anchor) {
if (S.busy) return;
const p = pairByName(S.mgPair);
if (!p || !p.listed) { toast('该货币对已停牌'); return; }
const margin = Math.round(num(S.mgMargin) * 100);
if (!margin || margin <= 0) { toast('请输入保证金'); return; }
const wallet = walletCents();
if (wallet != null && BigInt(margin) > bigF(wallet)) { toast('钱包可用余额不足（' + fmtMoney(wallet) + '）'); return; }
const lev = Math.round(num(S.mgLev));
if (!lev || lev < 1 || lev > p.levMax) { toast('杠杆须在 1-' + p.levMax + 'x 之间'); return; }
const isLimit = S.mgMode === 'limit';
const limitRate = num(S.mgLimit);
if (isLimit && (!limitRate || limitRate <= 0)) { toast('请输入限价汇率'); return; }
const tpBp = num(S.mgTp) > 0 ? Math.round(num(S.mgTp) * 100) : 0;
const slBp = num(S.mgSl) > 0 ? Math.round(num(S.mgSl) * 100) : 0;
const sideTxt = S.mgSide === 'long' ? '做多' : '做空';
const rows = [['货币对', p.pair + ' · 现价 ' + fmtRate(p.price)],
['方向 / 杠杆', sideTxt + ' ' + lev + 'x'],
[isLimit ? '限价汇率' : '成交方式', isLimit ? fmtRate(limitRate) : '市价'],
['保证金', fmtMoney(margin), 'total'], ['名义仓位', fmtMoney(margin * lev)],
...(tpBp ? [['止盈', (tpBp / 100).toFixed(2) + '%']] : []),
...(slBp ? [['止损', (slBp / 100).toFixed(2) + '%']] : [])];
const pw = await askPayPassword(isLimit ? '限价挂单确认' : '保证金开仓确认',
p.pair + ' ' + sideTxt + ' ' + lev + 'x · 保证金 ' + fmtMoney(margin), rows, anchor,
'价格反向波动约 ' + (100 / lev).toFixed(1) + '% 即可亏光保证金并可能被强平。' + DISCLAIMER);
if (!pw) return;
const body = { pair: p.pair, side: S.mgSide, lev, margin_cents: margin,
tp_bp: tpBp, sl_bp: slBp, pay_password: pw };
const sig = 'mg:' + p.pair + ':' + S.mgSide + ':' + lev + ':' + margin + ':' + (isLimit ? limitRate : 'mkt');
body.idem_key = idemFor(sig);
if (isLimit) body.limit_rate = limitRate;
S.busy = true;
try {
const r = await api(B + (isLimit ? '/order' : '/margin/open'), { method: 'POST', body });
delete S.idemCache[sig]; S.mgMargin = ''; S.mgLimit = '';
await afterAction((r && r.msg) || (isLimit ? '挂单成功，到价自动开仓' : '开仓成功'));
} catch (e) { toast(friendlyErr(e, isLimit ? '限价挂单' : '保证金开仓')); }
S.busy = false;
}
async function doMarginClose(id) {
if (S.busy) return;
const p = S.positions.find(x => String(x.id) === String(id));
if (!p) return;
const f = await confirmSheet('平仓确认', [
['货币对', p.pair], ['方向 / 杠杆', (p.side === 'long' ? '做多' : '做空') + ' ' + p.lev + 'x'],
['保证金', fmtCents(p.marginCents)],
['浮动盈亏', p.pnlCents == null ? '--' : (p.pnlCents > 0 ? '+' : '') + fmtMoney(p.pnlCents), 'total'],
], { okText: '确认平仓', icon: 'zap', needPay: false,
desc: DISCLAIMER + '按平仓瞬间服务端模拟价结算回钱包。' });
if (!f) return;
S.busy = true;
try {
const r = await api(B + '/margin/close', { method: 'POST', body: { id: p.id } });
await afterAction((r && r.msg) || '平仓成功，已结算回钱包');
} catch (e) { toast(friendlyErr(e, '平仓')); }
S.busy = false;
}
async function doOrderCancel(id) {
if (S.busy) return;
const o = S.orders.find(x => String(x.id) === String(id));
if (!o) return;
const f = await confirmSheet('撤销挂单', [
['货币对', o.pair], ['方向 / 杠杆', (o.side === 'long' ? '做多' : '做空') + ' ' + o.lev + 'x'],
['限价汇率', fmtRate(o.limitRate)], ['保证金', fmtCents(o.marginCents), 'total'],
], { okText: '确认撤销', icon: 'clock', needPay: false,
desc: DISCLAIMER + '撤销后冻结保证金以服务端规则释放。' });
if (!f) return;
S.busy = true;
try {
const r = await api(B + '/order/cancel', { method: 'POST', body: { id: o.id } });
await afterAction((r && r.msg) || '挂单已撤销');
} catch (e) { toast(friendlyErr(e, '撤销挂单')); }
S.busy = false;
}
async function doDeposit() {
if (S.busy) return;
const c = curByCode(S.depCode);
if (!c || !c.listed) { toast('该币种已下架'); return; }
const amtMicro = parseAmtBig(S.depAmt, 1000000);
if (!amtMicro) { toast('请输入存入金额'); return; }
if (amtMicro > availMicro(c.code)) {
toast(c.code + ' 可用余额不足（' + c.symbol + fmtMicro(availMicro(c.code)) + '），先兑换再存款'); return;
}
const days = num(S.depDays);
const f = await confirmSheet('存款确认', [
['币种', c.name + ' ' + c.code], ['期限', days === 0 ? '活期' : days + ' 天定期'],
['存入金额', c.symbol + fmtMicro(amtMicro) + ' ' + c.code, 'total'],
['活期年化参考', c.demandRateBp == null ? '--' : (c.demandRateBp / 100).toFixed(2) + '%'],
], { okText: '确认存入', icon: 'vault', needPay: false,
desc: DISCLAIMER + '利息按服务端年化与期限结算，提前赎回以服务端规则为准。' });
if (!f) return;
let pw = '';
if (c.code === 'CNY') { pw = await askPayPassword('存款确认', '人民币存款扣钱包余额，输入支付密码', [['币种', c.name], ['存入金额', fmtMicro(amtMicro) + ' 元', 'total']], null); if (pw === null) return; }
S.busy = true;
try {
const r = await api(B + '/deposit', { method: 'POST',
body: { code: c.code, amount_micro: amtMicro.toString(), days, pay_password: pw, idem_key: idemFor('fxdep:' + c.code + ':' + amtMicro.toString() + ':' + days) } }); /* fix1302 非CNY存款也带幂等键防双扣 */
delete S.idemCache['fxdep:' + c.code + ':' + amtMicro.toString() + ':' + days]; S.depAmt = '';
await afterAction((r && r.msg) || '存款成功');
} catch (e) { toast(friendlyErr(e, '存款')); }
S.busy = false;
}
async function doDepositRedeem(id) {
if (S.busy) return;
const d = S.deposits.find(x => String(x.id) === String(id));
if (!d) return;
const c = curByCode(d.code) || { symbol: CUR_SYMBOL[d.code] || '', name: d.code };
const f = await confirmSheet('赎回确认', [
['币种', c.name + ' ' + d.code],
['本金', c.symbol + fmtMicro(d.amountMicro) + ' ' + d.code, 'total'],
['已计利息', d.interestMicro != null ? c.symbol + fmtMicro(d.interestMicro)
: d.interestCents != null ? fmtMoney(d.interestCents) : '以服务端结算为准'],
], { okText: '确认赎回', icon: 'vault', needPay: false,
desc: DISCLAIMER + '赎回本息回到对应币种余额，提前赎回利息以服务端规则为准。' });
if (!f) return;
const pw = await askPayPassword('赎回确认', c.name + ' ' + d.code + ' · 本息回到币种余额', [['币种', c.name + ' ' + d.code], ['本金', c.symbol + fmtMicro(d.amountMicro) + ' ' + d.code, 'total']], null);
if (!pw) return;
S.busy = true;
try {
const r = await api(B + '/deposit/redeem', { method: 'POST', body: { id: d.id, pay_password: pw, idem_key: idemFor('fxdep-redeem-' + d.id) } });
await afterAction((r && r.msg) || '赎回成功，已回到币种余额');
} catch (e) { toast(friendlyErr(e, '赎回')); }
S.busy = false;
}
async function doCompanyBuy(anchor) {
if (S.busy) return;
const c = S.detail;
if (!c || c.suspended) { toast('该公司停牌中'); return; }
const amt = parseAmtBig(S.coBuyYuan, 100);
if (!amt) { toast('请输入买入金额'); return; }
const wallet = walletCents();
if (wallet != null && amt > bigF(wallet)) { toast('钱包可用余额不足（' + fmtMoney(wallet) + '）'); return; }
const qty = c.priceCents > 0 ? Number(amt) / c.priceCents : 0;
const rows = [['公司', c.name + ' ' + c.code + ' · ' + marketLabel(c.market)],
['参考价', fmtPriceCents(c.priceCents ?? 0)], ['买入金额', fmtMoney(amt), 'total'],
['预计到账', qty.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) + ' 股']];
const pw = await askPayPassword('买入确认', c.name + ' · ' + fmtMoney(amt), rows, anchor);
if (!pw) return;
const sig = 'co:' + c.market + ':' + c.code + ':' + amt;
S.busy = true;
try {
const r = await api(B + '/company/buy', { method: 'POST', body: {
market: c.market, code: c.code, amount_cents: amt.toString(),
pay_password: pw, idem_key: idemFor(sig),
} });
delete S.idemCache[sig]; S.coBuyYuan = '';
toast((r && r.msg) || '买入成功，已计入公司持仓');
await Promise.all([loadState(true), loadHoldings(true)]);
S.structSig = structSig(); render();
} catch (e) { toast(friendlyErr(e, '公司买入')); }
S.busy = false;
}
async function doCompanySell(market, code) {
if (S.busy) return;
const h = S.holdings.find(x => x.market === market && x.code === code);
if (!h) { toast('没有这家公司的持仓'); return; }
let pct = 100;
const extraHtml = `<div class="f87-field"><label>卖出比例</label>
<div class="f87-quick" style="margin-top:0">${[25, 50, 75, 100].map(p =>
`<button class="f87-chipbtn${p === 100 ? ' on' : ''}" data-pct="${p}">${p === 100 ? '全部' : p + '%'}</button>`).join('')}</div></div>
<div class="f87-field"><label>卖出股数（可改）</label>
<div class="f87-input"><input data-f="sellQty" type="number" inputmode="decimal" min="0" value="${fmtMicro(h.qtyMicro).replace(/,/g, '')}"><span class="unit">股</span></div></div>`;
const f = await confirmSheet('卖出确认', [
['公司', h.name + ' ' + h.code + ' · ' + marketLabel(h.market)],
['持有', fmtMicro(h.qtyMicro) + ' 股'],
['参考价', h.priceCents == null ? '--' : fmtPriceCents(h.priceCents)],
['持仓估值', fmtCents(h.valueCents), 'total'],
], { okText: '确认卖出', icon: 'building', needPay: false,
desc: DISCLAIMER + '按卖出瞬间服务端模拟价结算回钱包。', extraHtml,
onPct: (p, mask) => {
pct = p;
mask.querySelectorAll('[data-pct]').forEach(b => b.classList.toggle('on', num(b.dataset.pct) === p));
const inp = mask.querySelector('[data-f="sellQty"]');
if (inp) inp.value = String(Number(bigF(h.qtyMicro) * BigInt(p) / 100n / 10000n) / 100);
} });
if (!f) return;
const qtyMicro = parseAmtBig(f.sellQty, 1000000);
if (!qtyMicro) { toast('请输入卖出股数'); return; }
if (qtyMicro > bigF(h.qtyMicro)) { toast('卖出股数超过持有（' + fmtMicro(h.qtyMicro) + ' 股）'); return; }
const sig = 'cos:' + h.market + ':' + h.code + ':' + qtyMicro;
S.busy = true;
try {
const r = await api(B + '/company/sell', { method: 'POST', body: {
market: h.market, code: h.code, qty_micro: qtyMicro.toString(), idem_key: idemFor(sig),
} });
delete S.idemCache[sig];
toast((r && r.msg) || '卖出成功，已结算回钱包');
await Promise.all([loadState(true), loadHoldings(true)]);
S.structSig = structSig(); render();
} catch (e) { toast(friendlyErr(e, '公司卖出')); }
S.busy = false;
}
async function doRaceJoin(raceId, anchor) {
if (S.busy) return;
const r = raceById(raceId);
if (!r) return;
const rows = [['场次', r.title], ...(r.pair ? [['货币对', r.pair]] : []),
['报名费', r.feeCents == null ? '免费' : fmtMoney(r.feeCents), 'total'],
['虚拟本金', r.capitalCents == null ? '以服务端为准' : fmtMoney(r.capitalCents)],
['开赛时间', r.startsAt ? fmtTime(r.startsAt) : '以服务端为准']];
const pw = await askPayPassword('竞速报名确认',
r.title + (r.feeCents ? ' · 报名费 ' + fmtMoney(r.feeCents) : ' · 免费报名'), rows, anchor);
if (!pw) return;
const sig = 'race:' + r.id;
S.busy = true;
try {
const res = await api(B + '/race/join', { method: 'POST',
body: { race_id: r.id, pay_password: pw, idem_key: idemFor(sig) } });
delete S.idemCache[sig];
await afterAction((res && res.msg) || '报名成功，开赛后在这里交易');
} catch (e) { toast(friendlyErr(e, '竞速报名')); }
S.busy = false;
}
async function doRaceTrade(raceId) {
if (S.busy) return;
const r = raceById(raceId);
if (!r) return;
S.busy = true;
try {
const res = await api(B + '/race/trade', { method: 'POST',
body: { race_id: r.id, side: S.raceSide, lev: num(S.raceLev) } });
await afterAction((res && res.msg) || '竞速交易成功');
} catch (e) { toast(friendlyErr(e, '竞速交易')); }
S.busy = false;
}
function openRaceRank(r) {
const rows = r.rankings.map(normRankRow).filter(Boolean).sort((a, b) => a.rank - b.rank);
S.sheetOpen = true;
const mask = document.createElement('div');
mask.className = 'f87-mask';
mask.innerHTML = `<div class="f87-sheet" role="dialog" aria-label="本场排名">
<h3>${icon('trophy', 19)}${esc(r.title)} · 排名</h3>
<div class="desc">${DISCLAIMER}排名以服务端结算为准。</div>
<div style="margin-top:8px">${rows.length ? rankRowsHtml(rows) : emptyHtml('暂无排名数据', false)}</div>
<button class="f87-btn solid block" style="margin-top:16px" data-x="ok">知道了</button></div>`;
S.root.appendChild(mask);
mask.addEventListener('click', e => {
if (e.target === mask || e.target.closest('[data-x]')) { mask.remove(); S.sheetOpen = false; }
});
}
function openCompany(market, code) {
const c = S.comp.items.find(x => x.market === market && x.code === code)
|| (() => {
const h = S.holdings.find(x => x.market === market && x.code === code);
return h ? normCompany({ market: h.market, code: h.code, name: h.name,
board: h.board, industry: h.industry, price_cents: h.priceCents,
badge: { text: h.badgeText, color: h.badgeColor } }) : null;
})();
if (!c) { toast('公司数据加载中，请稍后再试'); return; }
S.detail = c;
S.coBuyYuan = '';
render();
const b = bodyEl(); if (b) b.scrollTop = 0;
refreshCompanies(true); /* 拉最新价校准详情 */
}

/* ---------- 事件 ---------- */
function onInput(e) {
const el = e.target.closest('[data-f]');
if (!el) return;
const f = el.dataset.f;
const est = (role, html) => {
const host = S.root.querySelector('[data-role="' + role + '"]');
if (host) host.innerHTML = html;
};
if (f === 'compQ') {
S.comp.q = el.value;
clearTimeout(S.searchTimer);
S.searchTimer = setTimeout(() => { S.comp.page = 1; refreshCompanies(false); }, 350);
return;
}
if (f === 'exFrom') { S.exFrom = el.value; render(); return; }
if (f === 'exTo') { S.exTo = el.value; render(); return; }
if (f === 'exAmt') { S.exAmt = el.value; est('exEst', exchangeEstHtml()); return; }
if (f === 'mgPair') { S.mgPair = el.value; render(); return; }
if (f === 'mgMargin') { S.mgMargin = el.value; est('mgEst', marginEstHtml()); return; }
if (f === 'mgLev') { S.mgLev = el.value; est('mgEst', marginEstHtml()); return; }
if (f === 'mgTp') { S.mgTp = el.value; return; }
if (f === 'mgSl') { S.mgSl = el.value; return; }
if (f === 'mgLimit') { S.mgLimit = el.value; return; }
if (f === 'depCode') { S.depCode = el.value; render(); return; }
if (f === 'depAmt') { S.depAmt = el.value; est('depEst', depositEstHtml()); return; }
if (f === 'coBuyYuan') {
S.coBuyYuan = el.value;
if (S.detail) est('coBuyEst', companyBuyEstHtml(S.detail));
return;
}
}
function onClick(e) {
const tab = e.target.closest('.f87-tab');
if (tab) { switchView(tab.dataset.view); return; }
const el = e.target.closest('[data-act]');
if (!el) return;
const act = el.dataset.act, id = el.dataset.id;
if (act === 'margin-recharge') { doMarginRechargeFx(); return; }
if (act === 'margin-back') { closeFx1187(); return; }
if (act === 'gate-quick') { const i = S.root.querySelector('[data-gate-amt]'); if (i) i.value = id; return; }
if (act === 'back') closeFx1187();
else if (act === 'retry') {
if (S.view === 'companies') { S.comp.err = ''; refreshCompanies(false); }
else { S.state = null; render(); loadState(false).then(() => { S.structSig = structSig(); render(); }); }
}
else if (act === 'dismiss-event') {
const ev = S.events.find(x => eventKey(x) === id);
if (ev) dismissEvent(ev);
render();
}
/* 全球货币 */
else if (act === 'pick-cur') {
if (id === 'CNY') { S.exFrom = 'CNY'; if (S.exTo === 'CNY') S.exTo = 'USD'; }
else S.exTo = id;
render();
}
else if (act === 'ex-swap') { const t = S.exFrom; S.exFrom = S.exTo; S.exTo = t; render(); }
else if (act === 'ex-kind') { S.exKind = id; render(); }
else if (act === 'ex-quick') { S.exAmt = id; render(); }
else if (act === 'ex-all') { S.exAmt = String(Number(availMicro(S.exFrom) / 10000n) / 100); render(); }
else if (act === 'exchange') doExchange(el);
else if (act === 'bal-exchange') { S.exFrom = id; if (S.exTo === id) S.exTo = 'CNY'; switchView('fx'); }
else if (act === 'bal-deposit') { S.depCode = id; switchView('deposit'); }
/* 保证金 */
else if (act === 'pick-pair') { S.mgPair = id; render(); }
else if (act === 'mg-mode') { S.mgMode = id; render(); }
else if (act === 'mg-side') { S.mgSide = id; render(); }
else if (act === 'mg-lev') { S.mgLev = num(id); render(); }
else if (act === 'margin-open') doMarginOpen(el);
else if (act === 'margin-close') doMarginClose(id);
else if (act === 'order-cancel') doOrderCancel(id);
/* 存款 */
else if (act === 'dep-cur') { S.depCode = id; render(); }
else if (act === 'dep-quick') { S.depAmt = id; render(); }
else if (act === 'dep-all') { S.depAmt = String(Number(availMicro(S.depCode) / 10000n) / 100); render(); }
else if (act === 'dep-days') { S.depDays = num(id); render(); }
else if (act === 'deposit') doDeposit();
else if (act === 'deposit-redeem') doDepositRedeem(id);
/* 上市公司 */
else if (act === 'comp-market') { S.comp.market = id; S.comp.page = 1; render(); refreshCompanies(false); }
else if (act === 'comp-industry') { S.comp.industry = id; S.comp.page = 1; render(); refreshCompanies(false); }
else if (act === 'comp-page') {
S.comp.page = Math.max(1, S.comp.page + (id === 'next' ? 1 : -1));
render(); refreshCompanies(false);
}
else if (act === 'open-company' || act === 'holding-open') openCompany(el.dataset.market, el.dataset.code);
else if (act === 'comp-back') { S.detail = null; render(); refreshCompanies(true); }
else if (act === 'co-quick') { S.coBuyYuan = id; render(); }
else if (act === 'company-buy') doCompanyBuy(el);
else if (act === 'company-sell' && S.detail) doCompanySell(S.detail.market, S.detail.code);
else if (act === 'holding-sell') doCompanySell(el.dataset.market, el.dataset.code);
/* 竞速 */
else if (act === 'race-join') doRaceJoin(id, el);
else if (act === 'race-side') { S.raceSide = id; render(); }
else if (act === 'race-lev') { S.raceLev = num(id); render(); }
else if (act === 'race-trade') doRaceTrade(id);
else if (act === 'race-rank') { const r = raceById(id); if (r) openRaceRank(r); }
}

window.openFx1187 = openFx1187;
window.closeFx1187 = closeFx1187;
})();
