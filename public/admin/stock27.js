/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (27) 管理后台：独立面板（注入侧边栏入口），调用 /admin/api/stock27。
控盘口径：只允许对整只股票或整个板块设方向参数，全站同价，全部操作后端写审计。 */
(function () {
'use strict';
var token = () => localStorage.getItem('xc_admin_token') || '';
function api(path, opts) {
opts = opts || {};
return fetch('/admin/api/stock27' + path, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token()}, body: opts.body? JSON.stringify(opts.body): undefined})
.then(r => r.json()).then(j => { if (j.code!== 0) throw new Error(j.msg || '请求失败'); return j.data;});
}
var yuan = c => '¥' + (c / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2});
var esc = s => String(s == null? '': s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[ch]));
var S = null; // settings cache

function swRow(label, key, on, hint) {
return '<label style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid #f0f0f2"><span>' + label + (hint? ' <span style="color:#999;font-size:12px">' + hint + '</span>': '') + '</span><input type="checkbox" class="sw" data-sw="' + key + '" ' + (on? 'checked': '') + '></label>';
}
function numRow(label, key, val, hint) {
return '<label style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #f0f0f2"><span>' + label + (hint? ' <span style="color:#999;font-size:12px">' + hint + '</span>': '') + '</span><input type="number" data-num="' + key + '" value="' + val + '" style="width:110px;padding:5px 8px;border:1px solid #ddd;border-radius:8px;text-align:right"></label>';
}
function card(title, inner) { return '<div style="background:#fff;border:1px solid #e8e8ec;border-radius:14px;padding:14px 16px;margin-bottom:12px"><div style="font-weight:600;margin-bottom:6px">' + title + '</div>' + inner + '</div>';}

function render(root) {
api('/overview').then(d => {
S = d.settings;
var sw = S.sw;
root.innerHTML =
'<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">' +
[['股票总数', d.total_stocks], ['上涨/平/下跌（抽样）', d.up + ' / ' + d.flat + ' / ' + d.down], ['今日成交', d.today_trades + ' 笔 · ' + yuan(d.today_amount_cents)], ['今日强平', d.today_liquidations + ' 次'], ['运行中机器人', d.running_bots], ['巡检', d.patrol.last_at? new Date(d.patrol.last_at).toLocaleTimeString() + '（挂单成交 ' + d.patrol.orders + ' · 强平 ' + d.patrol.liquidated + '）': '未运行']]
.map(x => '<div style="background:#fff;border:1px solid #e8e8ec;border-radius:12px;padding:10px 14px;min-width:130px"><div style="color:#888;font-size:12px">' + x[0] + '</div><div style="font-size:17px;font-weight:600">' + x[1] + '</div></div>').join('') +
'<button id="s27Patrol" style="margin-left:auto;align-self:center;padding:8px 14px;border:0;border-radius:9px;background:#0071e3;color:#fff;cursor:pointer">立即巡检一次</button></div>' +
'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(330px,100%),1fr));gap:12px">' +
'<div>' +
card('全局开关', swRow('行情引擎', 's2_sw_market', sw.market) + swRow('交易总开关', 's2_sw_trade', sw.trade) + swRow('杠杆交易', 's2_sw_leverage', sw.leverage) + swRow('做空', 's2_sw_short', sw.short, '默认关') + swRow('涨跌停限制', 's2_sw_limit', sw.limit) + swRow('打新', 's2_sw_ipo', sw.ipo) + swRow('分红', 's2_sw_dividend', sw.dividend) + swRow('AI 机器人', 's2_sw_bot', sw.bot)) +
card('交易参数', numRow('佣金（万分之）', 's2_commission_bp', S.commission_bp, '最低 ¥1') + numRow('印花税·仅卖出（万分之）', 's2_stamp_bp', S.stamp_bp) + numRow('过户费（万分之）', 's2_transfer_bp', S.transfer_bp) + numRow('A股一手股数', 's2_lot_a', S.lot.A) + numRow('美股一手股数', 's2_lot_us', S.lot.US) + numRow('港股一手股数', 's2_lot_hk', S.lot.HK) +
'<label style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #f0f0f2"><span>T+ 模式</span><select id="s27TMode" style="padding:5px 8px;border:1px solid #ddd;border-radius:8px"><option value="T0"' + (S.t_mode !== 'T1' ? ' selected' : '') + '>T+0（当日买入当日可卖）</option><option value="T1"' + (S.t_mode === 'T1' ? ' selected' : '') + '>T+1（同股当日买入不可当日卖出，次日可卖；可转债/加密仍 T+0）</option></select></label>' +
numRow('杠杆上限倍数', 's2_lev_max', S.lev_max) + numRow('强平线（亏损达保证金 %）', 's2_lev_maint_bp', S.lev_maint_bp / 100) + numRow('杠杆日利率（万分之）', 's2_lev_rate_bp_day', S.lev_rate_bp_day) + numRow('批量买入单次上限（只，0=不限）', 's2_batch_max', S.batch_max, '默认 0 不限') + numRow('行情振幅（%）', 'stock_amp_pct', 100, '100=默认') +
'<button id="s27Save" style="margin-top:10px;padding:8px 16px;border:0;border-radius:9px;background:#0071e3;color:#fff;cursor:pointer">保存开关与参数</button>') +
'</div><div>' +
card('控盘（整股 / 整板块 · 全站同价）',
'<div style="display:flex;gap:6px;flex-wrap:wrap"><input id="s27CtlKey" placeholder="如 A:600519 或 SECTOR:科技" style="flex:1;min-width:150px;padding:7px 9px;border:1px solid #ddd;border-radius:8px"><select id="s27CtlMode" style="padding:7px;border:1px solid #ddd;border-radius:8px"><option value="up">强制涨</option><option value="down">强制跌</option><option value="fixed">横盘/指定价</option><option value="suspend">停牌</option><option value="clear">清除控盘</option></select></div>' +
'<div style="display:flex;gap:6px;margin-top:6px"><input id="s27CtlDrift" type="number" placeholder="漂移 万分之（默认300）" style="flex:1;padding:7px 9px;border:1px solid #ddd;border-radius:8px"><input id="s27CtlFixed" type="number" placeholder="指定价（元，横盘可空）" style="flex:1;padding:7px 9px;border:1px solid #ddd;border-radius:8px"><button id="s27CtlGo" style="padding:7px 14px;border:0;border-radius:8px;background:#111;color:#fff;cursor:pointer">执行</button></div>' +
'<div style="color:#999;font-size:12px;margin-top:6px">控盘只作用于整只股票或整个板块，所有用户看到同一价格；不存在按单个用户改价的入口。操作写入审计日志。</div>') +
card('股票库管理',
'<div style="display:flex;gap:6px;flex-wrap:wrap"><input id="s27Q" placeholder="搜索名称/代码" style="flex:1;min-width:120px;padding:7px 9px;border:1px solid #ddd;border-radius:8px"><button id="s27Search" style="padding:7px 12px;border:1px solid #ddd;border-radius:8px;background:#fff;cursor:pointer">搜索</button></div>' +
'<div id="s27StockList" style="margin-top:8px;max-height:300px;overflow:auto"></div>' +
'<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><input id="s27NewCode" placeholder="代码" style="width:90px;padding:7px;border:1px solid #ddd;border-radius:8px"><input id="s27NewName" placeholder="名称" style="width:110px;padding:7px;border:1px solid #ddd;border-radius:8px"><select id="s27NewMkt" style="padding:7px;border:1px solid #ddd;border-radius:8px"><option>A</option><option>US</option><option>HK</option></select><input id="s27NewBase" type="number" placeholder="基准价(分)" style="width:100px;padding:7px;border:1px solid #ddd;border-radius:8px"><button id="s27Add" style="padding:7px 12px;border:0;border-radius:8px;background:#0071e3;color:#fff;cursor:pointer">新增标的</button></div>') +
card('打新与分红',
'<div style="display:flex;gap:6px;flex-wrap:wrap"><input id="s27IpoName" placeholder="新股名称" style="width:110px;padding:7px;border:1px solid #ddd;border-radius:8px"><input id="s27IpoCode" placeholder="代码" style="width:80px;padding:7px;border:1px solid #ddd;border-radius:8px"><select id="s27IpoMkt" style="padding:7px;border:1px solid #ddd;border-radius:8px"><option>A</option><option>US</option><option>HK</option></select><input id="s27IpoPrice" type="number" placeholder="发行价(分)" style="width:100px;padding:7px;border:1px solid #ddd;border-radius:8px"><input id="s27IpoAllot" type="number" placeholder="中签率%" style="width:80px;padding:7px;border:1px solid #ddd;border-radius:8px"><button id="s27IpoAdd" style="padding:7px 12px;border:0;border-radius:8px;background:#0071e3;color:#fff;cursor:pointer">发布打新</button></div>' +
'<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><input id="s27DivKey" placeholder="分红股票键 A:600519" style="width:150px;padding:7px;border:1px solid #ddd;border-radius:8px"><input id="s27DivPer" type="number" placeholder="每股分红(分)" style="width:110px;padding:7px;border:1px solid #ddd;border-radius:8px"><button id="s27DivAdd" style="padding:7px 12px;border:0;border-radius:8px;background:#0071e3;color:#fff;cursor:pointer">建分红方案</button></div>' +
'<div id="s27Plans" style="margin-top:8px"></div>') +
'</div></div>' +
card('用户持仓总览', '<div id="s27Pos" style="overflow:auto"></div>') +
card('AI 机器人管控',
numRow('单账户委托上限（分，0=不限）', 's2_bot_max_capital_cents', (d.bot && d.bot.max_capital_cents) || 0, '默认 0 不限') +
'<div style="color:#888;font-size:12px;padding:4px 0">策略开关与参数（全站统一调参，不存在按用户/按类倾向盈亏的设置）：</div>' +
[['steady', '稳健'], ['balanced', '均衡'], ['aggressive', '激进'], ['dca', '定投'], ['rotation', '套利轮动']].map(x => swRow(x[1] + '策略', 's2_bot_on_' + x[0], true)).join('') +
'<button id="s27SaveBot" style="margin:8px 0;padding:8px 16px;border:0;border-radius:9px;background:#0071e3;color:#fff;cursor:pointer">保存机器人设置</button>' +
'<div id="s27Bots" style="overflow:auto"></div>');
bind(root);
loadStocks(root); loadPlans(root); loadPositions(root); loadBots(root);
}).catch(e => { root.innerHTML = '<div style="color:#c00;padding:16px">' + esc(e.message) + ' <button id="s27Retry" style="margin-left:8px;padding:6px 14px;border:1px solid #ddd;border-radius:8px;background:#fff;cursor:pointer">重试</button></div>'; var rb = root.querySelector('#s27Retry'); if (rb) rb.onclick = () => render(root); });
}
function collect(root, sel) { var o = {}; root.querySelectorAll(sel).forEach(el => { o[el.dataset.sw || el.dataset.num] = el.type === 'checkbox'? (el.checked? 1: 0): Number(el.value);}); return o;}
function bind(root) {
root.querySelector('#s27Patrol').onclick = () => api('/patrol/run', { method: 'POST', body: {}}).then(() => render(root));
root.querySelector('#s27Save').onclick = () => {
var body = collect(root, '[data-sw],[data-num]');
body.s2_t_mode = root.querySelector('#s27TMode').value;
if (body.s2_lev_maint_bp!= null) body.s2_lev_maint_bp = Math.round(body.s2_lev_maint_bp * 100);
api('/settings', { method: 'POST', body}).then(() => aAlert('已保存'));
};
root.querySelector('#s27SaveBot').onclick = () => api('/settings', { method: 'POST', body: collect(root, '#s27SaveBot') && Object.assign(collect(root, '[data-num="s2_bot_max_capital_cents"]'), collect(root, '[data-sw^="s2_bot_on_"]'))}).then(() => aAlert('已保存'));
root.querySelector('#s27CtlGo').onclick = () => {
var fixed = Number(root.querySelector('#s27CtlFixed').value) || 0;
api('/control', { method: 'POST', body: { key: root.querySelector('#s27CtlKey').value.trim(), mode: root.querySelector('#s27CtlMode').value, drift_bp: Number(root.querySelector('#s27CtlDrift').value) || 300, fixed_cents: fixed? Math.round(fixed * 100): 0}}).then(() => { aAlert('控盘已生效（全站同价）'); loadStocks(root);});
};
root.querySelector('#s27Search').onclick = () => loadStocks(root);
root.querySelector('#s27Add').onclick = () => api('/stocks', { method: 'POST', body: { code: root.querySelector('#s27NewCode').value.trim(), name: root.querySelector('#s27NewName').value.trim(), market: root.querySelector('#s27NewMkt').value, base_cents: Number(root.querySelector('#s27NewBase').value) || 1000}}).then(() => loadStocks(root));
root.querySelector('#s27IpoAdd').onclick = () => api('/ipos', { method: 'POST', body: { name: root.querySelector('#s27IpoName').value.trim(), code: root.querySelector('#s27IpoCode').value.trim(), market: root.querySelector('#s27IpoMkt').value, issue_cents: Number(root.querySelector('#s27IpoPrice').value) || 0, allot_bp: Math.round((Number(root.querySelector('#s27IpoAllot').value) || 20) * 100)}}).then(() => loadPlans(root));
root.querySelector('#s27DivAdd').onclick = () => api('/dividends', { method: 'POST', body: { code_key: root.querySelector('#s27DivKey').value.trim(), per_share_cents: Number(root.querySelector('#s27DivPer').value) || 0}}).then(() => loadPlans(root));
}
function loadStocks(root) {
api('/stocks?size=30&q=' + encodeURIComponent(root.querySelector('#s27Q').value || '')).then(d => {
root.querySelector('#s27StockList').innerHTML = d.items.map(s => '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f4f4f6"><span>' + esc(s.name) + ' <span style="color:#999">' + esc(s.key) + '</span> ' + yuan(s.price_cents) + ' <span style="color:' + (s.change_pct >= 0? '#d92d20': '#12a150') + '">' + ((Number(s.change_pct)||0) >= 0? '+': '') + (Number(s.change_pct)||0).toFixed(2) + '%</span>' + (s.control? ' <span style="color:#b54708">控盘:' + esc(s.control.mode) + '</span>': '') + (s.suspended? ' <span style="color:#c00">停牌</span>': '') + '</span>' + (s.custom? '<button data-del="' + esc(s.key) + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:3px 9px;cursor:pointer">删除</button>': '') + '</div>').join('') || '<div style="color:#999">无结果</div>';
root.querySelectorAll('[data-del]').forEach(b => b.onclick = () => api('/stocks/' + encodeURIComponent(b.dataset.del), { method: 'DELETE'}).then(() => loadStocks(root)).catch(e => { if (typeof toast === 'function') toast(e.message, 'err'); }));
}).catch(e => { var el = root.querySelector('#s27StockList'); if (el) el.innerHTML = '<div style="color:#c00">股票列表加载失败：' + esc(e.message) + '</div>'; });
}
function loadPlans(root) {
api('/plans').then(d => {
root.querySelector('#s27Plans').innerHTML =
d.ipos.map(i => '<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #f4f4f6"><span>打新 · ' + esc(i.name) + ' 发行价 ' + yuan(i.issue_cents) + ' 中签率 ' + (i.allot_bp / 100) + '% · ' + i.status + '</span>' + (i.status === 'open'? '<button data-ipo="' + i.id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:3px 9px;cursor:pointer">结算中签</button>': '') + '</div>').join('') +
d.dividends.map(x => '<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #f4f4f6"><span>分红 · ' + esc(x.code_key) + ' 每股 ' + yuan(x.per_share_cents) + ' · ' + x.status + '</span>' + (x.status === 'planned'? '<button data-div="' + x.id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:3px 9px;cursor:pointer">执行分红</button>': '') + '</div>').join('');
root.querySelectorAll('[data-ipo]').forEach(b => b.onclick = () => api('/ipos/' + b.dataset.ipo + '/settle', { method: 'POST', body: {}}).then(() => loadPlans(root)));
root.querySelectorAll('[data-div]').forEach(b => b.onclick = () => api('/dividends/' + b.dataset.div + '/execute', { method: 'POST', body: {}}).then(() => loadPlans(root)));
});
}
function loadPositions(root) {
api('/positions?size=30').then(d => {
root.querySelector('#s27Pos').innerHTML = '<table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:#888;text-align:left"><th>用户</th><th>股票</th><th>股数</th><th>杠杆</th><th>成本</th><th>现价</th><th>盈亏</th><th>可卖</th><th>操作</th></tr>' +
d.items.map(h => '<tr style="border-top:1px solid #f0f0f2"><td>' + esc(h.username || h.user_id) + '</td><td>' + esc(h.name) + '</td><td>' + h.shares + '</td><td>' + h.leverage + 'x</td><td>' + yuan(h.avg_cost_cents) + '</td><td>' + yuan(h.price_cents) + '</td><td style="color:' + (h.pnl_cents >= 0? '#d92d20': '#12a150') + '">' + yuan(h.pnl_cents) + '</td><td>' + h.sellable + '</td><td><button data-ua="freeze_trade" data-uid="' + h.user_id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:2px 8px;cursor:pointer">冻结交易</button> <button data-ua="unfreeze_trade" data-uid="' + h.user_id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:2px 8px;cursor:pointer">解冻</button> <button data-ua="force_liquidate" data-uid="' + h.user_id + '" style="border:1px solid #f3c2c2;background:#fff5f5;border-radius:7px;padding:2px 8px;cursor:pointer;color:#c00">强平杠杆仓</button></td></tr>').join('') + '</table>';
root.querySelectorAll('[data-ua]').forEach(b => b.onclick = async () => { if (b.dataset.ua === 'force_liquidate' && !await aConfirm('确认强平该用户全部杠杆仓？', { danger: true, okText: '强平' })) return; api('/user-action', { method: 'POST', body: { uid: Number(b.dataset.uid), action: b.dataset.ua}}).then(() => loadPositions(root));});
});
}
function loadBots(root) {
api('/bots').then(rows => {
var el = root.querySelector('#s27Bots'); if (!el) return;
el.innerHTML = '<table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:#888;text-align:left"><th>ID</th><th>用户</th><th>策略</th><th>委托资金</th><th>池内现金</th><th>状态</th><th>操作</th></tr>' +
rows.map(b => '<tr style="border-top:1px solid #f0f0f2"><td>' + b.id + '</td><td>' + esc(b.username || b.user_id) + '</td><td>' + esc(b.strategy) + '</td><td>' + yuan(b.capital_cents) + '</td><td>' + yuan(b.cash_cents) + '</td><td>' + esc(b.status) + '</td><td>' +
(b.status === 'running'? '<button data-ba="pause" data-id="' + b.id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:2px 8px;cursor:pointer">暂停</button> ': '') +
(b.status === 'paused' || b.status === 'frozen'? '<button data-ba="resume" data-id="' + b.id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:2px 8px;cursor:pointer">恢复</button> ': '') +
(['running', 'paused'].includes(b.status)? '<button data-ba="freeze" data-id="' + b.id + '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:2px 8px;cursor:pointer">冻结</button> ': '') +
(['running', 'paused', 'frozen'].includes(b.status)? '<button data-ba="close" data-id="' + b.id + '" style="border:1px solid #f3c2c2;background:#fff5f5;border-radius:7px;padding:2px 8px;cursor:pointer;color:#c00">强制清仓结算</button> ': '') +
'<a href="/admin/api/stock27/bots/' + b.id + '/trades.csv" data-csv="' + b.id + '" style="color:#0071e3">导出流水</a></td></tr>').join('') + '</table>';
el.querySelectorAll('[data-ba]').forEach(b => b.onclick = () => api('/bots/' + b.dataset.id + '/action', { method: 'POST', body: { action: b.dataset.ba}}).then(() => loadBots(root)));
el.querySelectorAll('[data-csv]').forEach(a => a.addEventListener('click', ev => {
ev.preventDefault();
fetch(a.getAttribute('href'), { headers: { Authorization: 'Bearer ' + token()}}).then(r => r.blob()).then(blob => { var u = URL.createObjectURL(blob); var x = document.createElement('a'); x.href = u; x.download = 'bot-' + a.dataset.csv + '-trades.csv'; x.click(); setTimeout(() => URL.revokeObjectURL(u), 2000);});
}));
});
}

function inject() {
var nav = document.querySelector('.sidebar nav,.side nav, aside nav, nav');
if (!nav || document.getElementById('s27NavBtn')) return;
var btn = document.createElement('button');
btn.id = 's27NavBtn';
btn.dataset.tab = 'stock27';
btn.textContent = '股票管控中心';
btn.style.cssText = 'display:block;width:100%;text-align:left;padding:10px 14px;background:transparent;border:0;color:inherit;font-size:14px;cursor:pointer';
btn.onclick = () => openStock27();
nav.appendChild(btn);
/* (v1.16.2) 注入时序晚于菜单下发：按服务端可见清单补显隐，无 stock 权限不漏显；站长恒显 */
try {
  var owner27 = window.isOwnerAdmin && window.isOwnerAdmin();
  if (!owner27 && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('stock27') < 0) btn.style.display = 'none';
} catch (e) {}
}
function openStock27() {
/* (v1.16.2) 直点守卫：无权限给权限不足页，不静默、不发无谓请求 */
try {
  var owner27b = window.isOwnerAdmin && window.isOwnerAdmin();
  if (!owner27b && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('stock27') < 0) {
    document.querySelectorAll('.side button[data-tab]').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === 'stock27'); });
    if (typeof window.deniedPage37 === 'function') return window.deniedPage37('stock27');
  }
} catch (e) {}
/* (37·J3) 根因修复：旧实现把页面挂到 document.body 末尾（后台没有 <main>），
   落在后台外壳之外不可见 → 用户点「股票管控中心」毫无反应（点不开）。
   改为挂进后台真正的内容宿主 #tabContent（与其它页签同一容器），并同步面包屑。 */
var tc = document.getElementById('tabContent');
var host = document.getElementById('s27Page');
if (tc) {
if (!host || host.parentNode !== tc) {
host = document.createElement('div');
host.id = 's27Page';
host.style.cssText = 'padding:4px;overflow:auto';
tc.innerHTML = '';
tc.appendChild(host);
}
var crumb = document.querySelector('.crumb'); if (crumb) crumb.textContent = '运营 / 股票管控中心';
} else {
document.querySelectorAll('.page,.admin-page,.content-page').forEach(p => { p.style.display = 'none';});
if (!host) {
host = document.createElement('div');
host.id = 's27Page';
host.style.cssText = 'padding:16px;overflow:auto';
(document.querySelector('main') || document.body).appendChild(host);
}
}
host.style.display = 'block';
render(host);
}
window.tabStock27 = openStock27;
var injectTimer = setInterval(function () { inject(); if (document.getElementById('s27NavBtn')) clearInterval(injectTimer); }, 1500);
document.addEventListener('DOMContentLoaded', inject);
})();
