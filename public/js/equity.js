/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* equity 上市公司股权体系全屏页（纯虚拟模拟，非真实证券/股权交易，盈亏自负）
* 入口：window.openEquity()（发现页「虚拟金融（演示）」组「上市公司股权」）
* 接口：/api/equity/*（接 fx1187 '--' 家上市公司与钱包）；公司搜索复用 /api/fx1187/companies
* 验密：优先全局支付盘 window.pinPadAsk，不可用回退确认弹窗支付密码框；
* 电子签：确认弹窗填签署姓名+勾选盈亏自负，与支付密码一并提交服务端。
* 图标：统一 SVG 线性图标 viewBox24 stroke1.5 round，不用 emoji。 */
(() => {
'use strict';
if (window.__xcEquity) return;
window.__xcEquity = true;
const B = '/api/equity';
const DISCLAIMER = '';
const VIEWS = [['holdings', '我的股权', 'layers'], ['tender', '要约收购', 'flag'],
['meeting', '股东大会', 'users'], ['pledge', '股权质押', 'lock'],
['transfer', '协议转让', 'swap'], ['auction', '拍卖市场', 'gavel'],
['docs', '协议与税费', 'receipt']];
const S = { root: null, view: 'holdings', busy: false, seq: 0, state: null,
company: null, companyDetail: null, searchTimer: 0, sheet: null};
const esc = s => String(s == null? '': s).replace(/[&<>"']/g,
c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const num = v => { const n = Number(v); return Number.isFinite(n)? n: 0;};
const idem = () => 'eq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
const fmtMoney = cents => { const v=num(cents)/100,a=Math.abs(v),sg=v<0?'-':''; if(a>=1e12)return sg+'¥'+(a/1e12).toFixed(2)+'万亿'; if(a>=1e8)return sg+'¥'+(a/1e8).toFixed(2)+'亿'; if(a>=1e6)return sg+'¥'+(a/1e4).toFixed(1)+'万'; return sg+'¥'+a.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}); };
const fmtQty = micro => (num(micro) / 1e6).toLocaleString('zh-CN', { maximumFractionDigits: 4});
const fmtPctBp = bp => (num(bp) / 100).toFixed(2) + '%';
const pad2 = n => String(n).padStart(2, '0');
function fmtTime(t) {
const ms = num(t); if (!ms) return '-';
const d = new Date(ms);
return `${d.getMonth() + 1}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
const ICONS = {
layers: '<polygon points="12 3 21 8 12 13 3 8"/><polyline points="3 12.5 12 17.5 21 12.5"/><polyline points="3 17 12 22 21 17"/>',
flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 5.6M18.5 14.9c1.6.8 2.5 2.4 2.5 5.1"/>',
lock: '<rect x="4.5" y="11" width="15" height="9.5" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>',
swap: '<path d="M7 4 3.5 7.5 7 11"/><path d="M3.5 7.5H17"/><path d="m17 13 3.5 3.5L17 20"/><path d="M20.5 16.5H7"/>',
gavel: '<path d="m13 11 7.5 7.5a2.1 2.1 0 0 1-3 3L10 14"/><path d="m9.5 7.5 7 7M7 10l7-7 3 3-7 7zM4 21h7"/>',
receipt: '<path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z"/><path d="M9 8h6M9 12h6"/>',
shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2.5 21h19"/><path d="M8 7h2M8 11h2M8 15h2M12.5 7h.01M12.5 11h.01M12.5 15h.01"/>',
chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/>',
clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
};
const icon = (name, size) => `<svg viewBox="0 0 24 24" width="${size || 19}" height="${size || 19}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
let toastTimer = 0;
function toast(msg) {
if (!S.root) { try { window.toast && window.toast(msg);} catch {} return;}
let el = S.root.querySelector('.eq-toast');
if (!el) { el = document.createElement('div'); el.className = 'eq-toast'; S.root.appendChild(el);}
el.textContent = msg; el.style.display = '';
clearTimeout(toastTimer);
toastTimer = setTimeout(() => { el.style.display = 'none';}, 2800);
}
/* fix1302 同一操作重试复用幂等键：confirmSheet/doAction 每次现生成新键，
   结果未知（断网/5xx/409 pending）后重试换新键会绕过服务端幂等双扣。
   仿 lottery1183 前端：按 路径+业务参数（剔幂等键/支付密码/签署姓名）缓存稳定键，
   成功或明确 4xx 业务拒绝清键；409/408/5xx/断网保留键供重试复用。 */
const _eqIdem = {};
async function api(path, opts = {}) {
const token = localStorage.getItem('xc_token') || '';
let idemSig = '';
if ((opts.method || 'GET').toUpperCase() !== 'GET' && opts.body && typeof opts.body === 'object' &&
(opts.body.idem_key || opts.body.idempotency_key || opts.body.idem)) {
const b = { ...opts.body };
delete b.pay_password; delete b.sign_name; delete b.risk_ack;
delete b.idem; delete b.idem_key; delete b.idempotency_key;
idemSig = path + '|' + JSON.stringify(b);
const hit = _eqIdem[idemSig];
let key;
if (hit && Date.now() - hit.at < 10 * 60000) key = hit.key;
else { key = idem(); _eqIdem[idemSig] = { key, at: Date.now() }; }
opts = { ...opts, body: { ...opts.body, idem_key: key } };
if (opts.body.idempotency_key) opts.body.idempotency_key = key;
if (opts.body.idem) opts.body.idem = key;
}
let r;
try {
r = await fetch(path, { method: opts.method || 'GET',
headers: { 'Content-Type': 'application/json',...(token? { Authorization: 'Bearer ' + token}: {})},
body: opts.body!== undefined? JSON.stringify(opts.body): undefined});
} catch (e) { throw e; } /* 断网=结果未知：保留键 */
const d = await r.json().catch(() => ({}));
if (idemSig && r.status !== 409 && r.status !== 408 && r.status < 500) delete _eqIdem[idemSig];
if (!r.ok || (d && d.code!== undefined && d.code!== 0 && d.code!== '0')) {
const e = new Error(d.msg || d.message || (r.status === 401? '请先登录': '请求失败（' + r.status + '）'));
e.status = r.status; e.data = d; throw e;
}
return (d && d.data!== undefined)? d.data: d;
}
const post = (path, body) => api(B + path, { method: 'POST', body});

/* ---------- 骨架 ---------- */
function ensureCss() {
if (document.querySelector('link[href*="equity.css"]')) return;
const l = document.createElement('link');
l.rel = 'stylesheet'; l.href = '/css/equity.css?v=1350';
document.head.appendChild(l);
}
function openEquity() {
ensureCss();
if (S.root) { S.root.style.display = ''; loadState().then(render); return;}
const root = document.createElement('div');
root.id = 'equityRoot'; root.className = 'eq-layer';
root.innerHTML = `
<div class="eq-head">
<button class="eq-back" data-act="back" aria-label="返回">${icon('back', 20)}</button>
<div class="eq-title">${icon('building', 20)}<span>上市公司股权</span><span class="eq-sim">纯虚拟</span></div>
<div class="eq-head-bal"><small>钱包可用</small><span data-role="bal">--</span></div>
</div>
<div class="eq-riskbar">${icon('shield', 13)}<span>${DISCLAIMER}</span></div>
<nav class="eq-tabs">${VIEWS.map(([v, t, ic]) =>
`<button class="eq-tab${v === S.view? ' on': ''}" data-view="${v}">${icon(ic, 15)}${t}</button>`).join('')}</nav>
<div class="eq-body" data-role="body"></div>`;
document.body.appendChild(root);
S.root = root;
root.addEventListener('click', onClick);
root.addEventListener('input', onInput);
root.addEventListener('change', onInput);
document.body.classList.add('tabs-scroll-hide17');
render();
loadState().then(render);
}
function closeEquity() {
S.seq++;
clearTimeout(S.searchTimer);
if (S.root) S.root.remove();
S.root = null; S.sheet = null;
document.body.classList.remove('tabs-scroll-hide17');
if (window.__tabBar37 && window.__tabBar37.show) window.__tabBar37.show();
}
const bodyEl = () => S.root && S.root.querySelector('[data-role="body"]');
async function loadState() {
const my = ++S.seq;
try {
const st = await api(B + '/state');
if (my!== S.seq) return;
S.state = st;
const bal = S.root && S.root.querySelector('[data-role="bal"]');
if (bal) bal.textContent = fmtMoney(st.wallet_cents);
} catch (e) {
if (my === S.seq) toast(e.message || '股权数据加载失败');
}
}
function render() {
if (!S.root) return;
const body = bodyEl();
const keep = {};
if (body) body.querySelectorAll('[data-keep]').forEach(el => { keep[el.dataset.keep] = el.value;});
S.root.querySelectorAll('.eq-tab').forEach(t => t.classList.toggle('on', t.dataset.view === S.view));
const views = { holdings: viewHoldings, tender: viewTender, meeting: viewMeeting,
pledge: viewPledge, transfer: viewTransfer, auction: viewAuction, docs: viewDocs};
(views[S.view] || viewHoldings)();
if (body) body.querySelectorAll('[data-keep]').forEach(el => {
if (keep[el.dataset.keep]!== undefined && document.activeElement!== el) el.value = keep[el.dataset.keep];
});
const bal = S.root.querySelector('[data-role="bal"]');
if (bal && S.state) bal.textContent = fmtMoney(S.state.wallet_cents);
}
const loading = `<div class="eq-wrap"><div class="eq-empty">加载股权数据…</div></div>`;
const badge = b => b? `<span class="eq-badge" style="background:${esc(b.color || '#666')}">${esc(b.text || '')}</span>`: '';
const statusLabel = s => ({ open: '进行中', voting: '投票中', active: '质押中', settled: '已结算',
sold: '已成交', done: '已完成', passed: '已通过', rejected: '未通过', failed: '已失败/流拍',
cancelled: '已取消', expired: '已过期', repaid: '已还款', liquidated: '已强平',
defaulted: '待追偿', signed: '已签署', partial: '待对方签', pending: '待签署',
execute_failed: '执行失败', listed: '上市中', privatized: '已私有化', merged: '已合并'}[s] || s || '');
const stPill = s => `<span class="eq-pill">${esc(statusLabel(s))}</span>`;

/* 公司搜索选择器（各表单共用，选中后表单自动带 market/code） */
function companyPickerHtml() {
const c = S.company;
return `<div class="eq-card"><h3>${icon('building', 16)}选择上市公司<span class="eq-sub">共 ${S.state? S.state.companies_total: '--'} 家（虚拟）</span></h3>
<div class="eq-row"><input class="eq-input" data-keep="coSearch" data-role="coSearch" placeholder="搜索公司名称/代码，如 贵州茅台 / 600519">
<button class="eq-btn ghost" data-act="co-search">搜索</button></div>
<div data-role="coResults"></div>
${c? `<div class="eq-co-sel">${badge(c.badge)}<b>${esc(c.name)}</b><span>${esc(c.market)}:${esc(c.code)}</span>
<span>现价 ${fmtMoney(c.price_cents)}</span>${S.companyDetail? `<span>总股本 ${fmtQty(S.companyDetail.equity.total_qty_micro)} 股</span>
<span>流通 ${fmtQty(S.companyDetail.equity.float_qty_micro)} 股</span>
<span>市值 ${fmtMoney(S.companyDetail.equity.market_cap_cents)}</span>
<span>${esc(statusLabel(S.companyDetail.equity.status))}</span>`: ''}</div>`: '<p class="eq-note">先搜索并选择一家公司，下方表单将针对该公司。买入股份请到「全球货币·上市公司」。</p>'}
</div>`;
}
async function searchCompanies() {
const input = S.root.querySelector('[data-role="coSearch"]');
const q = input? input.value.trim(): '';
const host = S.root.querySelector('[data-role="coResults"]');
if (!host) return;
host.innerHTML = '<p class="eq-note">搜索中…</p>';
try {
const d = await api('/api/fx1187/companies?size=10&q=' + encodeURIComponent(q));
const items = d.items || [];
host.innerHTML = items.length? items.map(c =>
`<button class="eq-co-item" data-act="co-pick" data-market="${esc(c.market)}" data-code="${esc(c.code)}">
${badge(c.badge)}<span class="eq-co-name"><b>${esc(c.name)}</b><small>${esc(c.market)}:${esc(c.code)} · ${esc(c.industry || '')}</small></span>
<span>${fmtMoney(c.price_cents)}</span></button>`).join('')
: '<p class="eq-note">未找到公司，换个关键词试试。</p>';
} catch (e) { host.innerHTML = `<p class="eq-note">${esc(e.message)}</p>`;}
}
async function pickCompany(market, code) {
try {
const d = await api(`${B}/company?market=${encodeURIComponent(market)}&code=${encodeURIComponent(code)}`);
S.companyDetail = d;
S.company = { market: d.market, code: d.code, name: d.name, price_cents: d.price_cents, badge: d.badge};
render();
} catch (e) { toast(e.message);}
}
const needCompany = () => {
if (!S.company) { toast('请先搜索选择上市公司'); return null;}
return S.company;
};
const val = keep => {
const el = S.root.querySelector(`[data-keep="${keep}"]`);
return el? el.value.trim(): '';
};
const numVal = keep => { const n = Number(val(keep)); return Number.isFinite(n)? n: 0;};
const yuanToCents = keep => Math.round(numVal(keep) * 100);
const qtyMicro = keep => Math.round(numVal(keep) * 1e6);

/* ---------- 确认弹窗：电子签 + 盈亏自负 + 支付密码 ---------- */
function confirmSheet(o) {
/* o: {title, summary, needPay, submit(bodyExtra) -> Promise} */
return new Promise(resolve => {
closeSheet();
const hasPinPad = typeof window.pinPadAsk === 'function';
const mask = document.createElement('div');
mask.className = 'eq-mask';
mask.innerHTML = `<div class="eq-sheet">
<h3>${icon('shield', 17)}${esc(o.title)}</h3>
<p class="eq-sub">${esc(o.summary || '')}</p>
<p class="eq-risk">${DISCLAIMER}本人确认已充分知悉价格波动、流动性、质押强平、税费扣除等风险，盈亏自负。</p>
<label class="eq-label">电子签署姓名</label>
<input class="eq-input" data-role="signName" placeholder="填写签署姓名" maxlength="30">
<label class="eq-check"><input type="checkbox" data-role="riskAck"> 我已阅读并确认「盈亏自负」，同意电子签署本协议</label>
${o.needPay &&!hasPinPad? `<label class="eq-label">支付密码（6 位）</label>
<input class="eq-input" data-role="payPw" type="password" inputmode="numeric" maxlength="6" placeholder="请输入支付密码">`: ''}
${o.needPay && hasPinPad? '<p class="eq-note">确认后将弹出支付密码盘验密。</p>': ''}
<div class="eq-row eq-sheet-btns">
<button class="eq-btn ghost" data-role="cancel">取消</button>
<button class="eq-btn primary" data-role="ok">电子签署并确认</button>
</div></div>`;
S.root.appendChild(mask);
S.sheet = mask;
mask.querySelector('[data-role="cancel"]').onclick = () => { closeSheet(); resolve(null);};
mask.onclick = e => { if (e.target === mask) { closeSheet(); resolve(null);}};
mask.querySelector('[data-role="ok"]').onclick = async () => {
const signName = mask.querySelector('[data-role="signName"]').value.trim();
const ack = mask.querySelector('[data-role="riskAck"]').checked;
if (!signName) { toast('请填写电子签署姓名'); return;}
if (!ack) { toast('请勾选确认「盈亏自负」'); return;}
const extra = { sign_name: signName, risk_ack: true, idem_key: idem()};
if (o.needPay) {
if (hasPinPad) {
closeSheet();
try {
const pw = await window.pinPadAsk({ title: o.title, sub: o.summary || '', anchor: S.root});
if (!pw) { resolve(null); return;}
extra.pay_password = pw;
} catch { resolve(null); return;}
} else {
const pw = mask.querySelector('[data-role="payPw"]').value.trim();
if (!/^\d{6}$/.test(pw)) { toast('请输入 6 位支付密码'); return;}
extra.pay_password = pw;
closeSheet();
}
} else closeSheet();
resolve(extra);
};
});
}
function closeSheet() {
if (S.sheet) { S.sheet.remove(); S.sheet = null;}
}
async function doAction(o) {
if (S.busy) return;
const extra = o.noSheet? { idem_key: idem()}: await confirmSheet(o);
if (!extra) return;
S.busy = true;
try {
const out = await o.submit(extra);
toast(o.success || '操作成功（虚拟模拟）');
await loadState();
if (S.company) await pickCompany(S.company.market, S.company.code).catch(() => {});
render();
return out;
} catch (e) {
toast(e.message || '操作失败');
} finally { S.busy = false;}
}

/* ---------- 我的股权 ---------- */
function viewHoldings() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
const holders = S.companyDetail? S.companyDetail.holders: [];
body.innerHTML = `<div class="eq-wrap">
<div class="eq-asset"><div class="cap">${icon('layers', 14)}股权市值（纯虚拟）</div>
<div class="total">${fmtMoney(st.holdings_value_cents)}</div>
<div class="eq-asset-sub">钱包 ${fmtMoney(st.wallet_cents)} · 持股 ${st.holdings.length} 家 · 上市公司共 ${st.companies_total} 家</div></div>
${companyPickerHtml()}
${holders.length? `<div class="eq-card"><h3>${icon('users', 16)}股东名册（前 ${holders.length}）</h3>
${holders.map(h => `<div class="eq-line"><span>#${h.rank} ${esc(h.username)}</span>
<span>${fmtQty(h.qty_micro)} 股 · ${fmtPctBp(h.pct_bp)} · ${esc(h.label)}</span></div>`).join('')}</div>`: ''}
<div class="eq-card"><h3>${icon('chart', 16)}我的持股与大股东权益</h3>
${st.holdings.length? st.holdings.map(h => `<div class="eq-item">
<div class="eq-item-head">${badge(h.badge)}<b>${esc(h.name)}</b><span class="eq-sub">${esc(h.market)}:${esc(h.code)}</span>${stPill(h.company_status)}</div>
<div class="eq-grid">
<span>持股<b>${fmtQty(h.qty_micro)} 股</b></span><span>持股比例<b>${fmtPctBp(h.pct_bp)}</b></span>
<span>身份<b>${esc(h.label)}</b></span><span>市值<b>${fmtMoney(h.value_cents)}</b></span>
<span>成本<b>${fmtMoney(h.cost_cents)}</b></span><span>浮动盈亏<b class="${h.pnl_cents >= 0? 'eq-up': 'eq-down'}">${fmtMoney(h.pnl_cents)}</b></span>
<span>锁定<b>${fmtQty(h.locked_qty_micro)} 股</b></span><span>可用<b>${fmtQty(h.available_qty_micro)} 股</b></span>
</div>
<p class="eq-note">权益：${h.rights.map(esc).join('、')}</p>
<div class="eq-row">
<button class="eq-btn ghost sm" data-act="goto" data-view="tender" data-market="${esc(h.market)}" data-code="${esc(h.code)}">要约/私有化</button>
<button class="eq-btn ghost sm" data-act="goto" data-view="meeting" data-market="${esc(h.market)}" data-code="${esc(h.code)}">股东大会</button>
<button class="eq-btn ghost sm" data-act="goto" data-view="pledge" data-market="${esc(h.market)}" data-code="${esc(h.code)}">质押</button>
<button class="eq-btn ghost sm" data-act="goto" data-view="auction" data-market="${esc(h.market)}" data-code="${esc(h.code)}">拍卖</button>
</div></div>`).join(''): '<p class="eq-note">暂无持股。先到「全球货币·上市公司」买入股份，再回来行使股东权益。</p>'}
</div></div>`;
}

/* ---------- 要约收购 / 私有化 ---------- */
function viewTender() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
body.innerHTML = `<div class="eq-wrap">${companyPickerHtml()}
<div class="eq-card"><h3>${icon('flag', 16)}发起要约收购</h3>
<div class="eq-form">
<label>要约价（元/股）<input class="eq-input" data-keep="tenderPrice" type="number" step="0.01" min="0"></label>
<label>收购数量（股）<input class="eq-input" data-keep="tenderQty" type="number" step="any" min="0"></label>
<label>期限（小时）<input class="eq-input" data-keep="tenderHours" type="number" value="24" min="1"></label>
<label>最低接受比例%（0=不限）<input class="eq-input" data-keep="tenderMin" type="number" value="0" min="0" max="100"></label>
<label class="eq-check"><input type="checkbox" data-keep="tenderFloat" checked> 含公众流通股（不足部分向流通股收购）</label>
</div>
<p class="eq-note">全额要约款托管冻结，结算后预受股东扣模拟证券税费到账，未成交部分退回。</p>
<button class="eq-btn primary block" data-act="tender-create">电子签署并发起要约（验支付密码）</button>
</div>
<div class="eq-card"><h3>${icon('shield', 16)}强行买断 / 私有化</h3>
<p class="eq-note">持股达后台门槛（默认 75%）或股东大会通过私有化议案且达控制线后，可按不低于最低溢价买断其余全部股份，公司私有化退市。</p>
<div class="eq-form"><label>买断价（元/股）<input class="eq-input" data-keep="privPrice" type="number" step="0.01" min="0"></label></div>
<button class="eq-btn danger block" data-act="privatize">电子签署并强行买断（验支付密码）</button>
</div>
<div class="eq-card"><h3>${icon('flag', 16)}进行中的要约</h3>
${st.open_tenders.length? st.open_tenders.map(t => `<div class="eq-item">
<div class="eq-item-head">${badge(t.badge)}<b>${esc(t.name)}</b><span class="eq-sub">${esc(t.market)}:${esc(t.code)}</span>${stPill(t.status)}</div>
<div class="eq-grid"><span>收购方<b>${esc(t.acquirer_name)}</b></span>
<span>要约价<b>${fmtMoney(t.price_cents)}/股</b></span>
<span>目标<b>${fmtQty(t.target_qty_micro)} 股</b></span>
<span>已预受<b>${fmtQty(t.tendered_qty_micro)} 股</b></span>
<span>含流通股<b>${t.include_float? '是': '否'}</b></span>
<span>截止<b>${fmtTime(t.ends_at)}</b></span></div>
<div class="eq-row"><input class="eq-input sm" data-keep="acceptQty${t.id}" type="number" step="any" placeholder="预受股数">
<button class="eq-btn primary sm" data-act="tender-accept" data-id="${t.id}">预受要约</button>
<button class="eq-btn ghost sm" data-act="tender-accept-all" data-id="${t.id}">全部预受</button></div>
</div>`).join(''): '<p class="eq-note">暂无进行中的要约。</p>'}
</div>
<div class="eq-card"><h3>我发起的要约</h3>
${st.my_tenders.length? st.my_tenders.map(t => `<div class="eq-line">
<span>${esc(t.name)} ${fmtMoney(t.price_cents)}/股 × ${fmtQty(t.target_qty_micro)} 股</span>
<span>${stPill(t.status)}${t.status === 'open'? ` <button class="eq-btn ghost sm" data-act="tender-close" data-id="${t.id}">提前结算</button>`: ''}</span></div>`).join('')
: '<p class="eq-note">暂无。</p>'}</div>
</div>`;
}

/* ---------- 股东大会 / 重组 ---------- */
function viewMeeting() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
const typeLabel = { generic: '普通决议', dividend: '分红', split: '拆股', reverse_split: '并股',
merger: '合并换股', buyback: '回购注销', issuance: '定向增发', privatize_intent: '私有化意向'};
body.innerHTML = `<div class="eq-wrap">${companyPickerHtml()}
<div class="eq-card"><h3>${icon('users', 16)}发起股东大会提案</h3>
<div class="eq-form">
<label>提案标题<input class="eq-input" data-keep="meetTitle" placeholder="如：每股分红 1 元"></label>
<label>提案类型<select class="eq-input" data-keep="meetType">
${Object.entries(typeLabel).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
<label>每股分红（元，分红提案填）<input class="eq-input" data-keep="meetDiv" type="number" step="0.01" min="0"></label>
<label>拆/并/换股比例 分子:分母<input class="eq-input" data-keep="meetRatio" placeholder="如 2:1 拆股 / 1:2 换股"></label>
<label>合并目标 market:code<input class="eq-input" data-keep="meetTarget" placeholder="如 SSE:600519"></label>
<label>回购/增发金额（元）<input class="eq-input" data-keep="meetAmount" type="number" step="0.01" min="0"></label>
<label>投票时长（小时）<input class="eq-input" data-keep="meetHours" type="number" value="24" min="1"></label>
</div>
<p class="eq-note">持股达提案门槛（默认 1%）可提案；投票权按提案时持股快照加权；分红/回购/增发须托管资金并验支付密码；重组类为特别决议（默认 2/3）。</p>
<button class="eq-btn primary block" data-act="meeting-create">电子签署并提交提案</button>
</div>
<div class="eq-card"><h3>${icon('users', 16)}投票中的股东大会</h3>
${st.open_meetings.length? st.open_meetings.map(m => `<div class="eq-item">
<div class="eq-item-head"><b>${esc(m.title)}</b>${stPill(m.status)}</div>
<p class="eq-sub">${esc(m.name)}（${esc(m.market)}:${esc(m.code)}）· ${esc(typeLabel[m.proposal_type] || m.proposal_type)} · 提案人 ${esc(m.proposer_name)} · 截止 ${fmtTime(m.vote_ends_at)}</p>
<div class="eq-grid"><span>赞成<b>${fmtQty(m.for_qty_micro)} 股</b></span>
<span>反对<b>${fmtQty(m.against_qty_micro)} 股</b></span>
<span>弃权<b>${fmtQty(m.abstain_qty_micro)} 股</b></span>
<span>参会率<b>${fmtPctBp(m.quorum_bp)}</b></span>
<span>我的表决<b>${m.my_vote && m.my_vote.choice? ({ for: '赞成', against: '反对', abstain: '弃权'}[m.my_vote.choice]): '未投'}</b></span></div>
<div class="eq-row">
<button class="eq-btn primary sm" data-act="meeting-vote" data-id="${m.id}" data-choice="for">赞成</button>
<button class="eq-btn danger sm" data-act="meeting-vote" data-id="${m.id}" data-choice="against">反对</button>
<button class="eq-btn ghost sm" data-act="meeting-vote" data-id="${m.id}" data-choice="abstain">弃权</button>
${m.proposer_id && st.my_meetings.some(x => x.id === m.id)? `<button class="eq-btn ghost sm" data-act="meeting-close" data-id="${m.id}">结束投票并执行</button>`: ''}
</div></div>`).join(''): '<p class="eq-note">暂无投票中的股东大会。</p>'}
</div>
<div class="eq-card"><h3>我发起的提案</h3>
${st.my_meetings.length? st.my_meetings.map(m => `<div class="eq-line">
<span>${esc(m.title)}（${esc(typeLabel[m.proposal_type] || '')}）</span>${stPill(m.status)}</div>`).join('')
: '<p class="eq-note">暂无。</p>'}</div>
</div>`;
}

/* ---------- 质押 ---------- */
function viewPledge() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
const cfg = st.config || {};
body.innerHTML = `<div class="eq-wrap">${companyPickerHtml()}
<div class="eq-card"><h3>${icon('lock', 16)}股权质押融资</h3>
<p class="eq-note">质押率 ${fmtPctBp(cfg.pledge_ltv_bp)} · 年化 ${fmtPctBp(cfg.pledge_rate_bp)} · 维持担保比例 ${fmtPctBp(cfg.pledge_maintenance_bp)}，跌破或逾期将强制平仓处置质押股份。</p>
<div class="eq-form">
<label>质押股数<input class="eq-input" data-keep="pledgeQty" type="number" step="any" min="0"></label>
<label>期限（天）<input class="eq-input" data-keep="pledgeDays" type="number" value="30" min="1"></label>
</div>
<button class="eq-btn primary block" data-act="pledge-create">电子签署并质押（验支付密码）</button>
</div>
<div class="eq-card"><h3>我的质押</h3>
${st.my_pledges.length? st.my_pledges.map(p => `<div class="eq-item">
<div class="eq-item-head"><b>${esc(p.name)}</b><span class="eq-sub">${esc(p.market)}:${esc(p.code)}</span>${stPill(p.status)}
${p.margin_call && p.status === 'active'? '<span class="eq-pill warn">保证金预警</span>': ''}</div>
<div class="eq-grid"><span>质押<b>${fmtQty(p.qty_micro)} 股</b></span>
<span>融资<b>${fmtMoney(p.loan_cents)}</b></span>
<span>当前市值<b>${fmtMoney(p.current_value_cents)}</b></span>
<span>待偿本息<b>${fmtMoney(p.debt_cents)}</b></span>
<span>担保比例<b>${fmtPctBp(p.coverage_bp)}</b></span>
<span>到期<b>${fmtTime(p.due_at)}</b></span></div>
${(p.status === 'active' || p.status === 'defaulted')? `<button class="eq-btn primary sm" data-act="pledge-repay" data-id="${p.id}">还款解押（验支付密码）</button>`: ''}
</div>`).join(''): '<p class="eq-note">暂无质押。</p>'}
</div></div>`;
}

/* ---------- 协议转让 ---------- */
function viewTransfer() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
body.innerHTML = `<div class="eq-wrap">${companyPickerHtml()}
<div class="eq-card"><h3>${icon('swap', 16)}发起协议转让</h3>
<div class="eq-form">
<label>转让股数<input class="eq-input" data-keep="transQty" type="number" step="any" min="0"></label>
<label>转让价（元/股）<input class="eq-input" data-keep="transPrice" type="number" step="0.01" min="0"></label>
<label>指定受让方账号（留空=公开）<input class="eq-input" data-keep="transBuyer" placeholder="对方账号/用户名"></label>
<label>有效期（小时）<input class="eq-input" data-keep="transHours" type="number" value="24" min="1"></label>
</div>
<p class="eq-note">转让方电子签署后股份锁定；受让方电子签署并验支付密码付款后过户，转让方扣模拟证券税费到账。</p>
<button class="eq-btn primary block" data-act="transfer-create">电子签署并发起转让</button>
</div>
<div class="eq-card"><h3>可受让的协议转让</h3>
${st.open_transfers.length? st.open_transfers.map(t => `<div class="eq-item">
<div class="eq-item-head">${badge(t.badge)}<b>${esc(t.name)}</b><span class="eq-sub">${esc(t.market)}:${esc(t.code)}</span>${stPill(t.status)}</div>
<div class="eq-grid"><span>转让方<b>${esc(t.seller_name)}</b></span>
<span>受让方<b>${esc(t.buyer_name)}</b></span>
<span>股数<b>${fmtQty(t.qty_micro)} 股</b></span>
<span>价格<b>${fmtMoney(t.price_cents)}/股</b></span>
<span>总价<b>${fmtMoney(t.gross_cents)}</b></span>
<span>截止<b>${fmtTime(t.expires_at)}</b></span></div>
<div class="eq-row">
<button class="eq-btn primary sm" data-act="transfer-accept" data-id="${t.id}">电子签署并受让（验支付密码）</button>
<button class="eq-btn ghost sm" data-act="transfer-cancel" data-id="${t.id}">取消（转让方）</button>
</div></div>`).join(''): '<p class="eq-note">暂无协议转让单。</p>'}
</div>
<div class="eq-card"><h3>我的转让记录</h3>
${st.my_transfers.length? st.my_transfers.map(t => `<div class="eq-line">
<span>${esc(t.name)} ${fmtQty(t.qty_micro)} 股 @ ${fmtMoney(t.price_cents)}</span>${stPill(t.status)}</div>`).join('')
: '<p class="eq-note">暂无。</p>'}</div>
</div>`;
}

/* ---------- 拍卖 ---------- */
function viewAuction() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
const cfg = st.config || {};
body.innerHTML = `<div class="eq-wrap">${companyPickerHtml()}
<div class="eq-card"><h3>${icon('gavel', 16)}上架股权拍卖</h3>
<p class="eq-note">增价拍卖 · 保证金 ${fmtPctBp(cfg.auction_deposit_bp)} · 结束前 ${cfg.auction_extend_window_sec || 0} 秒内出价自动延时 ${cfg.auction_extend_sec || 0} 秒防狙击 · 成交扣模拟证券税费。</p>
<div class="eq-form">
<label>拍卖股数<input class="eq-input" data-keep="aucQty" type="number" step="any" min="0"></label>
<label>起拍价（元/股）<input class="eq-input" data-keep="aucStart" type="number" step="0.01" min="0"></label>
<label>加价幅度（元/股，留空=起拍1%）<input class="eq-input" data-keep="aucInc" type="number" step="0.01" min="0"></label>
<label>一口价（元/股，留空=无）<input class="eq-input" data-keep="aucBuyNow" type="number" step="0.01" min="0"></label>
<label>时长（分钟）<input class="eq-input" data-keep="aucMinutes" type="number" value="60" min="1"></label>
</div>
<button class="eq-btn primary block" data-act="auction-create">电子签署并上架拍卖</button>
</div>
<div class="eq-card"><h3>${icon('clock', 16)}进行中的拍卖</h3>
${st.open_auctions.length? st.open_auctions.map(a => `<div class="eq-item">
<div class="eq-item-head">${badge(a.badge)}<b>${esc(a.name)}</b><span class="eq-sub">${esc(a.market)}:${esc(a.code)}</span>${stPill(a.status)}</div>
<div class="eq-grid"><span>卖家<b>${esc(a.seller_name)}</b></span>
<span>股数<b>${fmtQty(a.qty_micro)} 股</b></span>
<span>当前价<b>${a.current_price_cents? fmtMoney(a.current_price_cents) + '/股': '未出价'}</b></span>
<span>起拍价<b>${fmtMoney(a.start_price_cents)}/股</b></span>
<span>一口价<b>${a.buy_now_price_cents? fmtMoney(a.buy_now_price_cents) + '/股': '无'}</b></span>
<span>领先者<b>${esc(a.leader_name || '-')}</b></span>
<span>截止<b>${fmtTime(a.ends_at)}${a.extensions? `（已延时${a.extensions}次）`: ''}</b></span>
<span>我的保证金<b>${fmtMoney(a.my_deposit_cents)}</b></span></div>
<div class="eq-row"><input class="eq-input sm" data-keep="bidPrice${a.id}" type="number" step="0.01"
placeholder="出价 元/股 ≥${(a.next_min_price_cents / 100).toFixed(2)}">
<button class="eq-btn primary sm" data-act="auction-bid" data-id="${a.id}">出价（缴保证金）</button>
${a.buy_now_price_cents? `<button class="eq-btn danger sm" data-act="auction-buy-now" data-id="${a.id}">一口价成交</button>`: ''}
<button class="eq-btn ghost sm" data-act="auction-cancel" data-id="${a.id}">取消（卖家）</button></div>
${a.bids && a.bids.length? `<p class="eq-note">出价记录：${a.bids.slice(0, 5).map(b =>
`${esc(b.username)} ${fmtMoney(b.price_cents)}`).join(' · ')}</p>`: ''}
</div>`).join(''): '<p class="eq-note">暂无进行中的拍卖。</p>'}
</div>
<div class="eq-card"><h3>我的拍卖</h3>
${st.my_auctions.length? st.my_auctions.map(a => `<div class="eq-line">
<span>${esc(a.name)} ${fmtQty(a.qty_micro)} 股 起拍 ${fmtMoney(a.start_price_cents)}</span>${stPill(a.status)}</div>`).join('')
: '<p class="eq-note">暂无。</p>'}</div>
</div>`;
}

/* ---------- 协议与税费 ---------- */
function viewDocs() {
const body = bodyEl(); if (!body) return;
if (!S.state) { body.innerHTML = loading; return;}
const st = S.state;
const tax = st.tax || {};
const rates = tax.rates || {};
const kindLabel = { dividend: '分红税', capital_gains: '资本利得税', stamp_duty: '印花税', capital_loss: '资本亏损登记'};
body.innerHTML = `<div class="eq-wrap">
<div class="eq-card"><h3>${icon('receipt', 16)}模拟证券税费</h3>
<div class="eq-grid">
<span>分红税率<b>${fmtPctBp(rates.dividend_tax_bp)}</b></span>
<span>资本利得税率<b>${fmtPctBp(rates.capital_gains_tax_bp)}</b></span>
<span>印花税率<b>${fmtPctBp(rates.stamp_duty_bp)}</b></span>
<span>亏损抵税<b>${rates.loss_offset_enabled? '开启（结转' + rates.loss_carry_years + '年）': '关闭'}</b></span>
<span>本年已缴<b>${fmtMoney(tax.year_tax_cents)}</b></span>
<span>累计已缴<b>${fmtMoney(tax.total_tax_cents)}</b></span>
<span>可抵亏损池<b>${fmtMoney(tax.loss_pool_cents)}</b></span>
</div>
<p class="eq-note">税费为站内模拟口径，后台可配开关与税率；每笔计税生成完税凭证并同步税务档案。</p>
</div>
<div class="eq-card"><h3>完税凭证</h3>
${(tax.certs || []).length? tax.certs.map(c => `<div class="eq-line">
<span>${esc(c.cert_no)} · ${esc(kindLabel[c.kind] || c.kind)} ${esc(c.market)}:${esc(c.code)}</span>
<span>税额 ${fmtMoney(c.tax_cents)} <button class="eq-btn ghost sm" data-act="cert-view" data-cert="${esc(c.cert_no)}">查看</button></span></div>`).join('')
: '<p class="eq-note">暂无完税凭证。</p>'}
<div data-role="certDetail"></div>
</div>
<div class="eq-card"><h3>${icon('shield', 16)}股份协议（电子签）</h3>
${st.agreements.length? st.agreements.map(a => `<div class="eq-item">
<div class="eq-item-head"><b>${esc(a.title)}</b>${stPill(a.status)}</div>
<p class="eq-sub">${esc(a.market)}:${esc(a.code)} · ${fmtQty(a.qty_micro)} 股 @ ${fmtMoney(a.price_cents)} · 金额 ${fmtMoney(a.amount_cents)}</p>
<p class="eq-sub">甲方 ${esc(a.party_a_name)}${a.a_signed_at? '（已签 ' + esc(a.a_sign_name) + '）': '（未签）'} ·
乙方 ${esc(a.party_b_name)}${a.b_signed_at? '（已签 ' + esc(a.b_sign_name) + '）': '（未签）'}</p>
<p class="eq-note">条款哈希 ${esc(String(a.terms_hash || '').slice(0, 16))}…</p>
<div class="eq-row"><button class="eq-btn ghost sm" data-act="agreement-view" data-id="${a.id}">查看条款</button>
${a.status!== 'signed'? `<button class="eq-btn primary sm" data-act="agreement-sign" data-id="${a.id}">电子签署（盈亏自负）</button>`: ''}</div>
<div data-role="agrDetail${a.id}"></div>
</div>`).join(''): '<p class="eq-note">暂无协议。要约/转让/拍卖/质押等操作会自动生成电子签协议。</p>'}
</div>
<div class="eq-card"><h3>股权流水</h3>
${st.ledger.length? st.ledger.map(l => `<div class="eq-line">
<span>${fmtTime(l.created_at)} ${esc(l.note || l.type)}</span>
<span class="${l.amount_cents >= 0? 'eq-up': 'eq-down'}">${fmtMoney(l.amount_cents)}</span></div>`).join('')
: '<p class="eq-note">暂无流水。</p>'}
</div></div>`;
}

/* ---------- 事件 ---------- */
function onInput(e) {
const el = e.target;
if (el.dataset && el.dataset.role === 'coSearch') {
clearTimeout(S.searchTimer);
S.searchTimer = setTimeout(searchCompanies, 450);
}
}
async function onClick(e) {
const tab = e.target.closest('[data-view]');
if (tab && tab.classList.contains('eq-tab')) {
S.view = tab.dataset.view;
render();
loadState().then(render);
return;
}
const btn = e.target.closest('[data-act]');
if (!btn) return;
const act = btn.dataset.act;
const id = Number(btn.dataset.id) || 0;
if (act === 'back') return closeEquity();
if (act === 'co-search') return searchCompanies();
if (act === 'co-pick') return pickCompany(btn.dataset.market, btn.dataset.code);
if (act === 'goto') {
S.view = btn.dataset.view;
await pickCompany(btn.dataset.market, btn.dataset.code);
return;
}
if (act === 'tender-create') {
const c = needCompany(); if (!c) return;
const price = yuanToCents('tenderPrice'), qty = qtyMicro('tenderQty');
if (price <= 0 || qty <= 0) return toast('请填写要约价与收购数量');
const floatEl = S.root.querySelector('[data-keep="tenderFloat"]');
return doAction({ title: '发起要约收购', needPay: true,
summary: `${c.name} 要约价 ${fmtMoney(price)}/股 × ${fmtQty(qty)} 股，托管 ${fmtMoney(Math.round(price * qty / 1e6))}`,
submit: extra => post('/tender', { market: c.market, code: c.code, price_cents: price,
qty_micro: qty, duration_min: Math.max(1, numVal('tenderHours')) * 60,
min_accept_bp: Math.round(numVal('tenderMin') * 100),
include_float: floatEl && floatEl.checked? 1: 0,...extra})});
}
if (act === 'privatize') {
const c = needCompany(); if (!c) return;
const price = yuanToCents('privPrice');
if (price <= 0) return toast('请填写买断价');
return doAction({ title: '强行买断/私有化', needPay: true,
summary: `${c.name} 以 ${fmtMoney(price)}/股买断其余全部股份并私有化退市`,
submit: extra => post('/privatize', { market: c.market, code: c.code, price_cents: price,...extra})});
}
if (act === 'tender-accept' || act === 'tender-accept-all') {
const qty = qtyMicro('acceptQty' + id);
if (act === 'tender-accept' && qty <= 0) return toast('请填写预受股数');
return doAction({ title: '预受要约', needPay: false,
summary: act === 'tender-accept-all'? '全部可用股份预受，结算前锁定': `预受 ${fmtQty(qty)} 股，结算前锁定`,
submit: extra => post('/tender/accept', { tender_id: id,
...(act === 'tender-accept-all'? { all: true}: { qty_micro: qty}),...extra})});
}
if (act === 'tender-close') {
return doAction({ title: '提前结算要约', needPay: false, summary: '按预受与流通股口径立即结算',
submit: () => post('/tender/close', { tender_id: id})});
}
if (act === 'meeting-create') {
const c = needCompany(); if (!c) return;
const title = val('meetTitle');
if (!title) return toast('请填写提案标题');
const type = val('meetType') || 'generic';
const body = { market: c.market, code: c.code, title, proposal_type: type,
vote_minutes: Math.max(1, numVal('meetHours')) * 60};
if (type === 'dividend') body.dividend_per_share_cents = yuanToCents('meetDiv');
if (['split', 'reverse_split', 'merger'].includes(type)) {
const m = val('meetRatio').match(/(\d+)\s*[:：]\s*(\d+)/);
if (!m) return toast('请填写比例，如 2:1');
body.ratio_num = Number(m[1]); body.ratio_den = Number(m[2]);
}
if (type === 'merger') {
const m = val('meetTarget').match(/^([A-Za-z]+)[:：](.+)$/);
if (!m) return toast('请填写合并目标 market:code');
body.target_market = m[1].toUpperCase(); body.target_code = m[2].trim();
}
if (type === 'buyback' || type === 'issuance') body.amount_cents = yuanToCents('meetAmount');
const needPay = ['dividend', 'buyback', 'issuance'].includes(type);
return doAction({ title: '提交股东大会提案', needPay,
summary: `${c.name}「${title}」${needPay? '，托管资金并验支付密码': ''}`,
submit: extra => post('/meeting', {...body,...extra})});
}
if (act === 'meeting-vote') {
return doAction({ noSheet: true, success: '表决已记录（按持股加权）',
submit: extra => post('/meeting/vote', { meeting_id: id, choice: btn.dataset.choice,...extra})});
}
if (act === 'meeting-close') {
return doAction({ title: '结束投票并执行决议', needPay: false, summary: '按参会率与通过比例判定并执行',
submit: () => post('/meeting/close', { meeting_id: id})});
}
if (act === 'pledge-create') {
const c = needCompany(); if (!c) return;
const qty = qtyMicro('pledgeQty');
if (qty <= 0) return toast('请填写质押股数');
return doAction({ title: '股权质押融资', needPay: true,
summary: `${c.name} 质押 ${fmtQty(qty)} 股，跌破维持比例或逾期强制平仓`,
submit: extra => post('/pledge', { market: c.market, code: c.code, qty_micro: qty,
days: Math.max(1, numVal('pledgeDays')),...extra})});
}
if (act === 'pledge-repay') {
return doAction({ title: '质押还款解押', needPay: true, summary: '偿还本息后解除质押锁定',
submit: extra => post('/pledge/repay', { pledge_id: id,...extra})});
}
if (act === 'transfer-create') {
const c = needCompany(); if (!c) return;
const qty = qtyMicro('transQty'), price = yuanToCents('transPrice');
if (qty <= 0 || price <= 0) return toast('请填写转让股数与价格');
return doAction({ title: '发起协议转让', needPay: false,
summary: `${c.name} ${fmtQty(qty)} 股 @ ${fmtMoney(price)}/股，签署后股份锁定`,
submit: extra => post('/transfer', { market: c.market, code: c.code, qty_micro: qty,
price_cents: price, buyer_account: val('transBuyer') || undefined,
expires_min: Math.max(1, numVal('transHours')) * 60,...extra})});
}
if (act === 'transfer-accept') {
return doAction({ title: '协议受让股份', needPay: true, summary: '电子签署并付款后过户',
submit: extra => post('/transfer/accept', { transfer_id: id,...extra})});
}
if (act === 'transfer-cancel') {
return doAction({ noSheet: true, success: '已取消转让，股份解锁',
submit: () => post('/transfer/cancel', { transfer_id: id})});
}
if (act === 'auction-create') {
const c = needCompany(); if (!c) return;
const qty = qtyMicro('aucQty'), start = yuanToCents('aucStart');
if (qty <= 0 || start <= 0) return toast('请填写拍卖股数与起拍价');
const body = { market: c.market, code: c.code, qty_micro: qty, start_price_cents: start,
duration_min: Math.max(1, numVal('aucMinutes'))};
if (numVal('aucInc') > 0) body.increment_cents = yuanToCents('aucInc');
if (numVal('aucBuyNow') > 0) body.buy_now_price_cents = yuanToCents('aucBuyNow');
return doAction({ title: '上架股权拍卖', needPay: false,
summary: `${c.name} ${fmtQty(qty)} 股 起拍 ${fmtMoney(start)}/股`,
submit: extra => post('/auction', {...body,...extra})});
}
if (act === 'auction-bid') {
const price = yuanToCents('bidPrice' + id);
if (price <= 0) return toast('请填写出价（元/股）');
return doAction({ title: '竞拍出价', needPay: true,
summary: `出价 ${fmtMoney(price)}/股，缴纳保证金；成交余款预授权扣款，失败没收保证金`,
submit: extra => post('/auction/bid', { auction_id: id, bid_price_cents: price,...extra})});
}
if (act === 'auction-buy-now') {
return doAction({ title: '一口价成交', needPay: true, summary: '按一口价即时成交过户',
submit: extra => post('/auction/buy-now', { auction_id: id,...extra})});
}
if (act === 'auction-cancel') {
return doAction({ noSheet: true, success: '已取消拍卖，股份解锁',
submit: () => post('/auction/cancel', { auction_id: id})});
}
if (act === 'agreement-sign') {
return doAction({ title: '电子签署股份协议', needPay: false, summary: '签署后协议生效',
submit: extra => post('/agreement/sign', { agreement_id: id,...extra})});
}
if (act === 'agreement-view') {
try {
const d = await api(B + '/agreement?id=' + id);
const host = S.root.querySelector(`[data-role="agrDetail${id}"]`);
if (host) host.innerHTML = `<pre class="eq-terms">${esc(d.agreement.terms)}</pre>`;
} catch (e) { toast(e.message);}
return;
}
if (act === 'cert-view') {
try {
const d = await api(B + '/tax/cert?cert_no=' + encodeURIComponent(btn.dataset.cert));
const host = S.root.querySelector('[data-role="certDetail"]');
const c = d.cert;
if (host) host.innerHTML = `<div class="eq-item"><b>完税凭证 ${esc(c.cert_no)}</b>
<div class="eq-grid"><span>纳税人<b>${esc(c.username)}</b></span>
<span>税种<b>${esc(c.kind)}</b></span><span>标的<b>${esc(c.market)}:${esc(c.code)}</b></span>
<span>税前金额<b>${fmtMoney(c.gross_cents)}</b></span>
<span>应税金额<b>${fmtMoney(c.taxable_cents)}</b></span>
<span>亏损抵扣<b>${fmtMoney(c.loss_offset_cents)}</b></span>
<span>税率<b>${fmtPctBp(c.rate_bp)}</b></span>
<span>税额<b>${fmtMoney(c.tax_cents)}</b></span></div>
<p class="eq-note">${esc(c.note)}</p></div>`;
} catch (e) { toast(e.message);}
return;
}
}
window.openEquity = openEquity;
window.closeEquity = closeEquity;
})();
