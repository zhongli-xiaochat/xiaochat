/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* econ120 后台两页：「通胀经济」+「战争主控台」（动态注入，仿 admin/wealth1186-admin.js：
 * 侧栏 .side 插两个按钮 + 包装 switchTab 分发 + 面包屑/激活态自理，不改 admin.js 本体；
 * 手机版宫格自动从侧栏按钮生成，一并覆盖）。TAB_PERM：通胀经济=wallet、战争主控台=system。
 * 全部为站内模拟推演，非真实经济/军事信息；高危操作（手动率/结算/熔断/发起冲突/
 * 强制和平/核打击/事件触发/联合国强制/快照恢复/推演熔断/测试模式/AI 总开关）二次确认。
 * 接口契约（后端并行开发，前端按此对接，字段容错读取，未就绪友好提示、不造假）：
 * GET  /admin/api/econ120/state   通胀 + 战争全量状态（两页共用）
 * GET  /admin/api/econ120/logs    审计/推演日志
 * POST /admin/api/econ120/inflation/config  模式/周期/区间/权重/分项开关/熔断
 * POST /admin/api/econ120/inflation/manual  {rate_bp} 手动设定通胀率
 * POST /admin/api/econ120/inflation/settle  立即结算一期
 * POST /admin/api/econ120/war/config        推演开关/暂停/速度/经济联动/测试模式
 * POST /admin/api/econ120/war/start         {attacker_id,defender_id,...} 发起冲突
 * POST /admin/api/econ120/war/step          {steps} 单步/快进推演
 * POST /admin/api/econ120/war/force-peace   {conflict_id?} 强制和平（无 id 为全部）
 * POST /admin/api/econ120/war/country       新增/编辑国家（带 id 为编辑）
 * POST /admin/api/econ120/war/diplomacy     {country_a,country_b,action} 外交动作
 * POST /admin/api/econ120/war/event         {type,country_id?,intensity} 事件触发
 * POST /admin/api/econ120/war/nuclear       {conflict_id?/country_id?} 核打击（推演）
 * POST /admin/api/econ120/war/un-force      {proposal_id,action} 联合国强制处置
 * POST /admin/api/econ120/war/snapshot      {name} 创建快照
 * POST /admin/api/econ120/war/restore       {id/name} 恢复快照
 * POST /admin/api/econ120/war/melt          推演熔断
 * POST /admin/api/econ120/war/ai-config     三级随机算法 + AI 总开关（配置区最底部）
 * POST /admin/api/econ120/war/userplay-config 用户玩法开关与限额
 * 开关统一苹果式 input.sw；图标统一 SVG 线性 viewBox=24 stroke=1.5 round，不用 emoji。 */
(function () {
'use strict';
if (window.__xcEcon120Admin) return;
window.__xcEcon120Admin = true;
var TAB_INF = 'econ120';
var TAB_WAR = 'econ120war';
var B = '/admin/api/econ120';
var DISCLAIMER = '\u3010站内模拟推演，非真实经济与军事信息，不构成任何投资建议\u3011';
var state = { st: null, logs: null, page: '' };

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
function pick(o, keys, dflt) {
  if (!o || typeof o !== 'object') return dflt === undefined ? null : dflt;
  for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null && o[keys[i]] !== '') return o[keys[i]];
  return dflt === undefined ? null : dflt;
}
function arr(d, keys) {
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') {
    for (var i = 0; i < keys.length; i++) if (Array.isArray(d[keys[i]])) return d[keys[i]];
  }
  return [];
}
function objOf(o, keys) {
  for (var i = 0; i < keys.length; i++) {
    if (o && o[keys[i]] && typeof o[keys[i]] === 'object' && !Array.isArray(o[keys[i]])) return o[keys[i]];
  }
  return {};
}
function fmt(v, digits) {
  var n = num(v); if (n == null) return '暂无数据';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits == null ? 2 : digits });
}
function pctOf(o, bpKeys, bareKeys) {
  for (var i = 0; i < bpKeys.length; i++) {
    if (o && o[bpKeys[i]] != null && o[bpKeys[i]] !== '') return num(o[bpKeys[i]]) / 100;
  }
  for (var j = 0; j < bareKeys.length; j++) {
    if (o && o[bareKeys[j]] != null && o[bareKeys[j]] !== '') {
      var v = num(o[bareKeys[j]]);
      return (v !== 0 && Math.abs(v) <= 1) ? v * 100 : v;
    }
  }
  return null;
}
function fmtPct(p) {
  return p == null ? '-' : (p > 0 ? '+' : '') + (Math.round(p * 100) / 100) + '%';
}
function fmtTime(t) {
  if (t == null || t === '') return '-';
  var n = Number(t);
  var d = isFinite(n) && n > 0 ? new Date(n < 1e12 ? n * 1000 : n) : new Date(t);
  if (isNaN(d)) return String(t);
  var p = function (x) { return String(x).padStart(2, '0'); };
  return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function truthy(v) { return v === true || v === 1 || v === '1' || v === 'true' || v === 'on'; }
function toast2(t) {
  if (typeof window.toast === 'function') { try { window.toast(t); return; } catch (e) {} }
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
  try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
  return fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok || (d && d.code !== undefined && d.code !== 0)) {
        var e = new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）'));
        e.status = r.status; throw e;
      }
      return (d && d.data !== undefined) ? d.data : d;
    });
  });
}
function post(path, body) { return afetch2(B + path, { method: 'POST', body: body || {} }); }
function friendly(e, what) {
  var msg = (e && e.message) || '';
  if ((e && (e.status === 404 || e.status === 405)) || /404|not found/i.test(msg)) {
    return what + '接口尚未就绪（/admin/api/econ120 新接口上线后自动可用），其余功能不受影响';
  }
  return msg || (what + '失败');
}
/* 统一 SVG 线性图标（viewBox24 / stroke1.5 / round） */
var ICONS = {
  gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><path d="M3 19h18"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
  list: '<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><polyline points="20 3.5 20 8 15.5 8"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.3 2.4 2.4 4.6-5"/>',
  alert: '<path d="M12 3.5 21 19.5H3z"/><path d="M12 10v4.5M12 17.2h.01"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4L18 12H5"/>',
  bank: '<line x1="3" y1="21" x2="21" y2="21"/><path d="M5.5 21v-8M10 21v-8M14 21v-8M18.5 21v-8"/><polygon points="12 3 20.5 8.5 3.5 8.5"/>',
  spark: '<path d="M12 3.5 13.8 8.7 19 10.5l-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z"/>',
  play: '<polygon points="7 4.5 19 12 7 19.5"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  step: '<polygon points="5 5 14 12 5 19"/><path d="M18 5v14"/>',
  fast: '<polygon points="4 5 11 12 4 19"/><polygon points="12 5 19 12 12 19"/>',
  edit: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.6a3.5 3.5 0 0 1 0 6.4M17.6 15.4c1.6.7 2.6 2.2 2.9 4.6"/>',
  scale: '<path d="M12 4v16M6 20h12"/><path d="M12 6 6 7l-2.5 5a3.6 3.6 0 0 0 7 0L8 7M12 6l6 1 2.5 5a3.6 3.6 0 0 1-7 0L16 7"/>',
  zap: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
  save: '<path d="M5 3h11l5 5v13H5z"/><path d="M8 3v5h8V3M8 21v-7h8v7"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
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
  return '<input type="checkbox" class="sw"' + (id ? ' id="' + id + '"' : '') + ' aria-label="' + esc(label) + '"' +
    (dataAttrs || '') + (on ? ' checked' : '') + '>';
}
function field(label, sub, control) {
  return '<div ' + ROW + '><div style="flex:1;min-width:180px"><b>' + esc(label) + '</b>' +
    (sub ? '<div ' + SUB + '>' + esc(sub) + '</div>' : '') + '</div>' + control + '</div>';
}
function tableWrap(head, rowsHtml) {
  return '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%;font-size:13px">' +
    '<thead><tr>' + head.map(function (h) { return '<th ' + TH + '>' + esc(h) + '</th>'; }).join('') +
    '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
}
function optionsHtml(opts, selected) {
  var seen = {};
  var html = opts.map(function (o) {
    seen[String(o[0])] = true;
    return '<option value="' + esc(o[0]) + '"' +
      (String(o[0]) === String(selected) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
  }).join('');
  if (selected != null && selected !== '' && !seen[String(selected)]) {
    html = '<option value="' + esc(selected) + '" selected>' + esc(selected) + '（当前值）</option>' + html;
  }
  return html;
}

/* ---------- 状态提取（字段容错） ---------- */
function inflOf() { return objOf(state.st || {}, ['inflation', 'econ', 'infl']); }
function warOf() { return objOf(state.st || {}, ['war', 'world', 'simulation']); }
function warCfgOf() {
  var w = warOf();
  var c = objOf(w, ['config', 'cfg', 'settings']);
  if (Object.keys(c).length) return c;
  return objOf(state.st || {}, ['war_config', 'config']);
}
function countriesOf() {
  var w = warOf();
  var list = arr(w, ['countries', 'country_list']);
  if (list.length) return list;
  return arr(state.st || {}, ['countries']);
}
function conflictsOf() {
  var w = warOf();
  var list = arr(w, ['conflicts', 'wars', 'conflict_list']);
  if (list.length) return list;
  return arr(state.st || {}, ['conflicts']);
}
function countryId(c, i) { return pick(c, ['id', 'code', 'country_id'], i); }
function countryName(c, i) { return String(pick(c, ['name', 'title', 'country_name'], '国家 ' + (i + 1))); }
function countrySelectOptions(selected, withEmpty) {
  var list = countriesOf();
  var html = withEmpty ? '<option value="">不指定</option>' : '';
  if (!list.length) return html + '<option value="">暂无国家数据</option>';
  return html + list.map(function (c, i) {
    var id = countryId(c, i);
    return '<option value="' + esc(id) + '"' +
      (String(id) === String(selected) ? ' selected' : '') + '>' +
      esc(countryName(c, i)) + '（' + esc(pick(c, ['status', 'state'], '中立')) + '）</option>';
  }).join('');
}
function sideName(o, keys, dflt) {
  var v = pick(o, keys, '');
  if (v && typeof v === 'object') return String(pick(v, ['name', 'title'], dflt));
  return v ? String(v) : dflt;
}
function loadState() {
  return afetch2(B + '/state').then(function (st) {
    state.st = (st && typeof st === 'object' && !Array.isArray(st)) ? st : {};
    return state.st;
  });
}
function loadLogs() {
  return afetch2(B + '/logs').then(function (d) {
    state.logs = arr(d, ['logs', 'audit', 'items', 'list', 'rows', 'data']);
    return state.logs;
  });
}
function stateErrHtml(e, what) {
  return '<div class="err-card"><div style="font-weight:600;margin-bottom:6px">' + esc(what) + '加载失败</div>' +
    '<div style="color:var(--sub);font-size:13px">' + esc(friendly(e, what)) + '</div></div>';
}
async function doPost(path, body, what, okMsg, btn) {
  if (btn) btn.disabled = true;
  try {
    var r = await post(path, body);
    toast2((r && r.msg) || okMsg);
    return true;
  } catch (e) {
    toast2(friendly(e, what));
    return false;
  } finally { if (btn) btn.disabled = false; }
}

/* ================= 通胀经济页 ================= */
function inflRate() {
  return pctOf(inflOf(), ['rate_bp', 'inflation_bp', 'current_rate_bp'],
    ['rate', 'inflation_rate', 'current_rate', 'inflation']);
}
function inflCoef() {
  var c = num(pick(inflOf(), ['coefficient', 'coef', 'index', 'price_index', 'multiplier', 'factor'], null));
  if (c != null && c > 10) c = c / 100;
  return c;
}
function inflComponents() {
  var inf = inflOf();
  var list = arr(inf, ['components', 'categories', 'breakdown', 'items']);
  if (list.length) {
    return list.filter(function (c) { return c && typeof c === 'object'; }).map(function (c, i) {
      return {
        key: String(pick(c, ['key', 'code', 'id', 'name'], 'comp' + i)),
        name: String(pick(c, ['name', 'label', 'category'], '分项 ' + (i + 1))),
        weight: pctOf(c, ['weight_bp'], ['weight']),
        rate: pctOf(c, ['rate_bp'], ['rate', 'change', 'pct']),
        on: pick(c, ['enabled', 'on'], undefined) === undefined ? true
          : truthy(pick(c, ['enabled', 'on'], true)),
      };
    });
  }
  var weights = objOf(inf, ['weights', 'weight_map']);
  var switches = objOf(inf, ['component_switches', 'switches', 'enabled_components']);
  return Object.keys(weights).map(function (k) {
    var w = num(weights[k]);
    return {
      key: k, name: k,
      weight: w == null ? null : (w !== 0 && Math.abs(w) <= 1 ? w * 100 : w),
      rate: null,
      on: switches[k] === undefined ? true : truthy(switches[k]),
    };
  });
}
function inflHistory() {
  var inf = inflOf();
  return arr(inf, ['history', 'inflation_history', 'series', 'trend', 'points'])
    .map(function (p) {
      if (typeof p === 'number') return { t: '', v: (p !== 0 && Math.abs(p) <= 1) ? p * 100 : p, coef: null };
      if (!p || typeof p !== 'object') return null;
      var v = pctOf(p, ['rate_bp', 'inflation_bp'], ['rate', 'inflation_rate', 'value', 'pct']);
      if (v == null) return null;
      return { t: pick(p, ['at', 'time', 'date', 'created_at', 'label'], ''), v: v,
        coef: num(pick(p, ['coefficient', 'coef', 'index'], null)) };
    }).filter(Boolean);
}
function drawInflChart() {
  var cv = $('e20aInflChart');
  if (!cv) return;
  var pts = inflHistory();
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  var w = cv.clientWidth || 640, h = 170;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.height = h + 'px';
  var ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px sans-serif'; ctx.fillStyle = '#8a90a3';
  if (pts.length < 2) {
    ctx.textAlign = 'center';
    ctx.fillText(pts.length ? '历史数据不足 2 个点，暂无法绘制折线' : '暂无通胀历史数据', w / 2, h / 2);
    return;
  }
  var padL = 46, padR = 12, padT = 14, padB = 24;
  var iw = Math.max(10, w - padL - padR), ih = h - padT - padB;
  var lo = Math.min.apply(null, pts.map(function (p) { return p.v; }));
  var hi = Math.max.apply(null, pts.map(function (p) { return p.v; }));
  if (hi - lo < 0.5) { hi += 0.25; lo -= 0.25; }
  var span = hi - lo; hi += span * 0.12; lo -= span * 0.12;
  var X = function (i) { return padL + iw * i / (pts.length - 1); };
  var Y = function (v) { return padT + ih * (1 - (v - lo) / (hi - lo)); };
  ctx.strokeStyle = 'rgba(120,128,160,.25)'; ctx.lineWidth = 1;
  [hi, (hi + lo) / 2, lo].forEach(function (v) {
    ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(w - padR, Y(v)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(v.toFixed(1) + '%', padL - 6, Y(v) + 3.5);
  });
  if (lo < 0 && hi > 0) {
    ctx.strokeStyle = 'rgba(91,75,196,.5)'; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(padL, Y(0)); ctx.lineTo(w - padR, Y(0)); ctx.stroke();
    ctx.setLineDash([]);
  }
  var grad = ctx.createLinearGradient(0, padT, 0, padT + ih);
  grad.addColorStop(0, 'rgba(124,92,255,.30)'); grad.addColorStop(1, 'rgba(56,132,255,.02)');
  ctx.beginPath();
  pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(X(i), Y(p.v)); else ctx.lineTo(X(i), Y(p.v)); });
  ctx.lineTo(X(pts.length - 1), padT + ih); ctx.lineTo(X(0), padT + ih); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath();
  pts.forEach(function (p, i) { if (i === 0) ctx.moveTo(X(i), Y(p.v)); else ctx.lineTo(X(i), Y(p.v)); });
  ctx.strokeStyle = '#6d5bd0'; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.stroke();
  ctx.fillStyle = '#8a90a3';
  ctx.textAlign = 'left'; ctx.fillText(fmtTime(pts[0].t) || '起', padL, h - 8);
  ctx.textAlign = 'right'; ctx.fillText(fmtTime(pts[pts.length - 1].t) || '今', w - padR, h - 8);
}
function logsTableHtml(list, filter) {
  var rows = (list || []).filter(function (r) {
    if (!filter || filter === 'all') return true;
    var hay = JSON.stringify(r || {}).toLowerCase();
    if (filter === 'inflation') return /inflation|通胀|econ/.test(hay);
    if (filter === 'war') return /war|conflict|战争|冲突|nuclear|diplomacy|un-|snapshot/.test(hay);
    if (filter === 'ai') return /ai|random|随机/.test(hay);
    return true;
  });
  if (!rows.length) return '<div class="empty-tip">暂无日志记录（或该分类下无记录）</div>';
  return tableWrap(['时间', '操作人', '动作', '详情'], rows.slice(0, 100).map(function (r) {
    r = (r && typeof r === 'object') ? r : { detail: String(r) };
    var detail = (r.detail && typeof r.detail === 'object') ? JSON.stringify(r.detail)
      : (pick(r, ['detail', 'desc', 'remark', 'message', 'text'], '') ||
         (r.payload ? JSON.stringify(r.payload) : ''));
    return '<tr><td ' + TD + '>' + esc(fmtTime(pick(r, ['created_at', 'time', 'at'], ''))) + '</td>' +
      '<td ' + TD + '>' + esc(pick(r, ['actor', 'admin', 'operator', 'nickname', 'user'], '-')) + '</td>' +
      '<td ' + TD + '><b>' + esc(pick(r, ['action', 'type', 'event', 'kind'], '-')) + '</b></td>' +
      '<td ' + TD + ' style="white-space:normal;word-break:break-all">' + esc(detail) + '</td></tr>';
  }).join(''));
}
function renderInflLogs() {
  var host = $('e20aInflLogs');
  if (!host) return;
  var embedded = arr(inflOf(), ['audit', 'logs']);
  var list = (state.logs && state.logs.length) ? state.logs : embedded;
  host.innerHTML = logsTableHtml(list, 'inflation');
}
function inflSkeleton() {
  var inf = inflOf();
  var rate = inflRate(), coef = inflCoef();
  var pp = pctOf(inf, ['purchasing_power_bp'], ['purchasing_power', 'buying_power']);
  if (pp == null && coef) pp = 100 / coef;
  if (pp != null && pp <= 2) pp = pp * 100;
  var frozen = truthy(pick(inf, ['frozen', 'melted', 'circuit_breaker', 'breaker_on', 'breaker'], false));
  var mode = String(pick(inf, ['mode'], 'auto'));
  var periodH = num(pick(inf, ['period_hours', 'period_h', 'cycle_hours'], null));
  var periodRaw = pick(inf, ['period', 'cycle'], '');
  var minPct = pctOf(inf, ['min_bp', 'min_rate_bp', 'floor_bp'], ['min_rate', 'min', 'floor']);
  var maxPct = pctOf(inf, ['max_bp', 'max_rate_bp', 'ceil_bp', 'cap_bp'], ['max_rate', 'max', 'ceil', 'cap']);
  var comps = inflComponents();
  var hist = inflHistory();
  return '<h2 style="margin-bottom:6px;">' + icon('gauge', 22) + '通胀经济</h2>' +
  '<p style="color:var(--sub);font-size:13px;margin:0 0 8px">模拟通胀的模式、结算周期、波动区间、分项权重与开关、手动率、熔断与审计，一页管完。改动走服务端并审计。</p>' +
  '<p style="color:#5546b8;font-size:12.5px;font-weight:600;margin:0 0 14px">' + DISCLAIMER + '</p>' +
  '<div style="margin-bottom:16px;display:flex;gap:10px;flex-wrap:wrap">' +
    '<button id="e20aInflRefresh">' + icon('refresh', 15) + '立即刷新</button>' +
    '<button id="e20aGotoWar">' + icon('globe', 15) + '去战争主控台</button></div>' +
  '<div class="metrics">' +
    metric('当前通胀率', fmtPct(rate), '模式：' + mode) +
    metric('通胀系数', coef == null ? '暂无数据' : '×' + fmt(coef, 4), '物价传导倍率') +
    metric('购买力', pp == null ? '暂无数据' : fmt(pp, 1) + '%', '100 元实际价值') +
    metric('熔断状态', frozen ? '已熔断' : '正常', frozen ? '暂停通胀传导' : '正常传导') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('gear') + '模式 / 周期 / 区间</h3>' +
  field('推演模式 mode', '自动=算法推演；手动=只认手动率；混合=算法+手动修正；关闭=冻结通胀',
    '<select id="e20aInflMode" style="width:200px" aria-label="推演模式">' +
    optionsHtml([['auto', '自动推演 auto'], ['manual', '手动 manual'],
      ['mixed', '混合 mixed'], ['off', '关闭 off']], mode) + '</select>') +
  field('结算周期（小时）', '每隔多少小时结算一期通胀' + (periodRaw ? '（当前 period：' + periodRaw + '）' : ''),
    '<input id="e20aInflPeriod" type="number" step="any" min="0" ' + INP +
    ' placeholder="如 24" value="' + esc(periodH == null ? '' : periodH) + '">') +
  field('通胀率下限（%）', '如 -2 表示最低通缩 -2%',
    '<input id="e20aInflMin" type="number" step="any" ' + INP +
    ' placeholder="如 -2" value="' + esc(minPct == null ? '' : minPct) + '">') +
  field('通胀率上限（%）', '如 12 表示最高 12%，防恶性通胀失控',
    '<input id="e20aInflMax" type="number" step="any" ' + INP +
    ' placeholder="如 12" value="' + esc(maxPct == null ? '' : maxPct) + '">') +
  '<div style="margin-top:14px"><button class="primary" id="e20aInflCfgSave">' +
    icon('check', 15) + '保存模式 / 周期 / 区间</button></div></div>' +

  '<div class="chart-card"><h3>' + icon('list') + '分项权重与开关</h3>' +
  (comps.length ? tableWrap(['分项', '当前涨跌', '权重（%）', '启用', '操作'],
    comps.map(function (c) {
      return '<tr><td ' + TD + '><b>' + esc(c.name) + '</b><div ' + SUB + '>key：' + esc(c.key) + '</div></td>' +
        '<td ' + TDR + '>' + fmtPct(c.rate) + '</td>' +
        '<td ' + TD + '><input type="number" step="any" min="0" style="width:90px" ' +
          'id="e20aCompW_' + esc(c.key) + '" value="' + esc(c.weight == null ? '' : Math.round(c.weight * 100) / 100) + '"></td>' +
        '<td ' + TD + '>' + sw('', c.on, '分项启用 ' + c.name, ' data-e20a-comp-on="' + esc(c.key) + '"') + '</td>' +
        '<td ' + TD + '><button data-e20a-comp-save="' + esc(c.key) + '">保存权重</button></td></tr>';
    }).join('')) +
    '<div style="margin-top:12px"><button class="primary" id="e20aCompSaveAll">' +
    icon('check', 15) + '保存全部分项权重与开关</button></div>'
    : '<div class="empty-tip">state 未返回分项（components/weights），后端下发后自动出现。</div>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('gauge') + '手动通胀率 / 立即结算</h3>' +
  field('手动通胀率（%）', '如 3.5 表示 3.5%（提交 rate_bp=350）；高危操作，二次确认',
    '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    '<input id="e20aManualRate" type="number" step="any" ' + INP + ' placeholder="如 3.5">' +
    '<button id="e20aManualSet">' + icon('alert', 14) + '设定手动率</button></span>') +
  field('立即结算一期', '不等周期到点，立刻按当前规则结算一期通胀并传导；高危操作，二次确认',
    '<button id="e20aSettleNow">' + icon('zap', 14) + '立即结算</button>') +
  field('通胀熔断', '开启后暂停通胀传导（购买力/对冲补偿冻结，以服务端为准）；高危操作，二次确认',
    sw('e20aBreaker', frozen, '通胀熔断')) +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('chart') + '通胀历史</h3>' +
  '<canvas id="e20aInflChart" style="width:100%;display:block" aria-label="通胀率历史折线图"></canvas>' +
  (hist.length ? tableWrap(['时间', '通胀率', '系数'], hist.slice().reverse().slice(0, 30).map(function (p) {
      var c = p.coef; if (c != null && c > 10) c = c / 100;
      return '<tr><td ' + TD + '>' + esc(fmtTime(p.t)) + '</td>' +
        '<td ' + TDR + '><b>' + fmtPct(p.v) + '</b></td>' +
        '<td ' + TDR + '>' + (c == null ? '-' : '×' + fmt(c, 4)) + '</td></tr>';
    }).join('')) : '<div class="empty-tip">暂无历史记录</div>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('list') + '通胀审计日志</h3>' +
  '<div id="e20aInflLogs"><div class="empty-tip">加载中…</div></div>' +
  '<div style="margin-top:12px"><button id="e20aInflLogsRefresh">' + icon('refresh', 15) + '刷新审计</button></div></div>';
}
function bindInfl() {
  var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
  on('e20aInflRefresh', function () { openInflPage(); });
  on('e20aGotoWar', function () { openWarPage(); });
  on('e20aInflLogsRefresh', function () {
    loadLogs().then(renderInflLogs).catch(function (e) {
      var host = $('e20aInflLogs');
      if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '审计日志')) + '</div>';
    });
  });
  on('e20aInflCfgSave', async function () {
    var mode = ($('e20aInflMode') || {}).value || 'auto';
    var periodH = num(($('e20aInflPeriod') || {}).value);
    var minPct = num(($('e20aInflMin') || {}).value);
    var maxPct = num(($('e20aInflMax') || {}).value);
    if (minPct != null && maxPct != null && minPct > maxPct) { toast2('下限不能大于上限'); return; }
    var body = { mode: mode };
    if (periodH != null) { body.period_hours = periodH; body.period = periodH; }
    if (minPct != null) { body.min_bp = Math.round(minPct * 100); body.min_rate_bp = body.min_bp; }
    if (maxPct != null) { body.max_bp = Math.round(maxPct * 100); body.max_rate_bp = body.max_bp; }
    if (await doPost('/inflation/config', body, '通胀配置保存', '通胀模式 / 周期 / 区间已保存', this)) openInflPage();
  });
  var compBody = function (onlyKey) {
    var comps = inflComponents();
    var weights = {}, switches = {}, list = [];
    comps.forEach(function (c) {
      if (onlyKey && c.key !== onlyKey) return;
      var wEl = $('e20aCompW_' + c.key);
      var w = wEl ? num(wEl.value) : c.weight;
      var swEl = document.querySelector('[data-e20a-comp-on="' + c.key + '"]');
      var onVal = swEl ? swEl.checked : c.on;
      if (w != null) weights[c.key] = w;
      switches[c.key] = onVal ? 1 : 0;
      list.push({ key: c.key, name: c.name, weight: w, enabled: onVal ? 1 : 0 });
    });
    return { weights: weights, component_switches: switches, components: list };
  };
  document.querySelectorAll('[data-e20a-comp-save]').forEach(function (b) {
    b.onclick = async function () {
      if (await doPost('/inflation/config', compBody(b.dataset.e20aCompSave),
        '分项权重保存', '分项权重已保存', b)) openInflPage();
    };
  });
  document.querySelectorAll('[data-e20a-comp-on]').forEach(function (el) {
    el.onchange = async function () {
      var key = el.dataset.e20aCompOn;
      el.disabled = true;
      var ok = await doPost('/inflation/config', compBody(key), '分项开关保存',
        '分项「' + key + '」已' + (el.checked ? '启用' : '停用'));
      if (!ok) el.checked = !el.checked;
      el.disabled = false;
    };
  });
  on('e20aCompSaveAll', async function () {
    if (await doPost('/inflation/config', compBody(null), '分项保存', '全部分项权重与开关已保存', this)) openInflPage();
  });
  on('e20aManualSet', async function () {
    var v = num(($('e20aManualRate') || {}).value);
    if (v == null) { toast2('请输入手动通胀率（%）'); return; }
    if (!await confirm2('确认把模拟通胀率手动设定为 ' + v + '%？将立即影响购买力与对冲补偿口径，并记入审计。',
      { okText: '设定手动率', danger: true })) return;
    if (await doPost('/inflation/manual', { rate_bp: Math.round(v * 100), rate: v },
      '手动率设定', '手动通胀率已设定为 ' + v + '%', this)) openInflPage();
  });
  on('e20aSettleNow', async function () {
    if (!await confirm2('确认立即结算一期通胀？不等周期到点，结算后购买力与对冲补偿随之传导，并记入审计。',
      { okText: '立即结算', danger: true })) return;
    if (await doPost('/inflation/settle', {}, '通胀结算', '已结算一期通胀', this)) openInflPage();
  });
  var breaker = $('e20aBreaker');
  if (breaker) breaker.onchange = async function () {
    var onVal = breaker.checked;
    if (!await confirm2(onVal
      ? '确认开启通胀熔断？开启后暂停通胀传导，购买力与对冲补偿冻结（以服务端为准）。'
      : '确认解除通胀熔断？解除后恢复通胀传导与结算。',
      { okText: onVal ? '开启熔断' : '解除熔断', danger: true })) {
      breaker.checked = !onVal; return;
    }
    breaker.disabled = true;
    var ok = await doPost('/inflation/config',
      { breaker: onVal ? 1 : 0, circuit_breaker: onVal ? 1 : 0, frozen: onVal ? 1 : 0 },
      '熔断开关保存', '通胀熔断已' + (onVal ? '开启' : '解除'));
    if (!ok) breaker.checked = !onVal; else openInflPage();
    breaker.disabled = false;
  };
}
function openInflPage() {
  state.page = TAB_INF;
  markActive(TAB_INF, '运营', '通胀经济');
  var host = $('tabContent');
  if (!host) return Promise.resolve();
  host.innerHTML = '<h2>' + icon('gauge', 22) + '通胀经济</h2><div class="card">加载中…</div>';
  return loadState().then(function () {
    if (state.page !== TAB_INF) return;
    host.innerHTML = inflSkeleton();
    bindInfl();
    requestAnimationFrame(drawInflChart);
    renderInflLogs();
    loadLogs().then(function () { if (state.page === TAB_INF) renderInflLogs(); })
      .catch(function () { if (state.page === TAB_INF) renderInflLogs(); });
  }).catch(function (e) {
    if (state.page !== TAB_INF) return;
    host.innerHTML = '<h2>' + icon('gauge', 22) + '通胀经济</h2>' + stateErrHtml(e, '通胀经济总览') +
      '<div style="margin-top:12px"><button onclick="window.tabEcon120&&tabEcon120()">重新加载</button></div>';
  });
}

/* ================= 战争主控台页 ================= */
var LINK_LABEL = {
  economy_link_enabled: ['经济联动总开关', '战争推演与通胀经济互相传导'],
  war_inflation_link: ['战争→通胀传导', '冲突烈度推高模拟通胀率'],
  inflation_war_link: ['通胀→战争传导', '高通胀推高冲突概率与紧张度'],
  sanctions_econ_effect: ['制裁经济效应', '受制裁国家经济与通胀分项受影响'],
  aid_econ_effect: ['援助经济效应', '用户援助影响受援国经济与士气'],
  hedge_war_link: ['对冲战争联动', '冲突期间购买力对冲补偿浮动'],
};
var USERPLAY_LABEL = {
  bet_enabled: ['竞猜开关', '关闭后用户不可新竞猜'],
  aid_enabled: ['援助开关', '关闭后暂停人道援助'],
  volunteer_enabled: ['志愿开关', '关闭后暂停志愿报名'],
  intel_enabled: ['情报开关', '关闭后暂停提交情报'],
  discuss_enabled: ['讨论开关', '关闭后战争详情讨论区只读'],
  un_vote_enabled: ['联合国投票开关', '关闭后暂停民意投票'],
  hedge_enabled: ['对冲开关', '关闭后暂停购买力对冲存入'],
  ai_assist_enabled: ['用户 AI 辅助总开关', '关闭后用户端 AI 辅助不可开启'],
  bet_max_cents: ['单笔竞猜上限（分）', '0 = 不限'],
  aid_max_cents: ['单笔援助上限（分）', '0 = 不限'],
  hedge_max_cents: ['单笔对冲存入上限（分）', '0 = 不限'],
  intel_daily_limit: ['情报日提交上限（条）', '0 = 不限'],
  discuss_daily_limit: ['讨论日发表上限（条）', '0 = 不限'],
};
function genericCfgHtml(cfg, labels, attr) {
  var keys = Object.keys(labels).filter(function (k) { return cfg[k] !== undefined; });
  Object.keys(cfg).forEach(function (k) {
    if (keys.indexOf(k) < 0 && (typeof cfg[k] === 'boolean' || num(cfg[k]) != null)) keys.push(k);
  });
  if (!keys.length) keys = Object.keys(labels).slice(0, 4);
  return keys.map(function (k) {
    var meta = labels[k] || [k, ''];
    var isNum = /cents|limit|_ms$|count|max|min/.test(k) && typeof cfg[k] !== 'boolean';
    if (isNum) {
      return field(meta[0], (meta[1] ? meta[1] + ' · ' : '') + 'key：' + k,
        '<span style="display:flex;gap:8px;align-items:center">' +
        '<input type="number" step="any" ' + INP + ' id="e20aCfg_' + attr + '_' + esc(k) +
        '" value="' + esc(cfg[k] == null ? '' : cfg[k]) + '">' +
        '<button data-e20a-cfg-num="' + attr + ':' + esc(k) + '">保存</button></span>');
    }
    var onVal = cfg[k] === undefined ? true : truthy(cfg[k]);
    return field(meta[0], (meta[1] ? meta[1] + ' · ' : '') + 'key：' + k,
      sw('', onVal, meta[0], ' data-e20a-cfg-sw="' + attr + ':' + esc(k) + '"'));
  }).join('');
}
function bindGenericCfg(path, what) {
  document.querySelectorAll('[data-e20a-cfg-sw]').forEach(function (el) {
    if (el.__e20aBound) return; el.__e20aBound = true;
    el.onchange = async function () {
      var parts = el.dataset.e20aCfgSw.split(':');
      var targetPath = parts[0] === 'userplay' ? '/war/userplay-config' : '/war/config';
      var body = {}; body[parts[1]] = el.checked ? 1 : 0;
      el.disabled = true;
      var ok = await doPost(targetPath, body, what, '已' + (el.checked ? '开启' : '关闭') + ' ' + parts[1]);
      if (!ok) el.checked = !el.checked;
      el.disabled = false;
    };
  });
  document.querySelectorAll('[data-e20a-cfg-num]').forEach(function (b) {
    if (b.__e20aBound) return; b.__e20aBound = true;
    b.onclick = async function () {
      var parts = b.dataset.e20aCfgNum.split(':');
      var targetPath = parts[0] === 'userplay' ? '/war/userplay-config' : '/war/config';
      var v = num(($('e20aCfg_' + parts[0] + '_' + parts[1]) || {}).value);
      if (v == null) { toast2('请输入数字'); return; }
      var body = {}; body[parts[1]] = v;
      await doPost(targetPath, body, what, '已保存 ' + parts[1] + ' = ' + v, b);
    };
  });
}
function aiCfgOf() {
  var w = warOf();
  var c = objOf(w, ['ai_config', 'ai', 'random_config', 'random']);
  if (Object.keys(c).length) return c;
  return objOf(state.st || {}, ['ai_config', 'war_ai_config']);
}
function randomLevelOf(ai, n) {
  var keys = ['level' + n, 'level_' + n, 'l' + n, 'tier' + n];
  var lv = objOf(ai, keys);
  if (Object.keys(lv).length) return lv;
  var rnd = objOf(ai, ['random', 'levels']);
  return objOf(rnd, keys);
}
var LEVEL_META = [
  [1, '一级随机 · 日常扰动', '低频小幅扰动：士气、经济、紧张度的日常波动'],
  [2, '二级随机 · 事件冲击', '中频事件：制裁、政变、灾害等冲击的触发与强度'],
  [3, '三级随机 · 极端尾部', '低频极端：全面战争、核升级、政权崩溃等尾部事件'],
];
function randomLevelsHtml() {
  var ai = aiCfgOf();
  return LEVEL_META.map(function (meta) {
    var n = meta[0], lv = randomLevelOf(ai, n);
    var enabled = pick(lv, ['enabled', 'on'], undefined);
    var weight = pctOf(lv, ['weight_bp'], ['weight']);
    var variance = pctOf(lv, ['variance_bp', 'volatility_bp'], ['variance', 'volatility', 'amplitude']);
    var seed = pick(lv, ['seed'], '');
    var numField = function (label, sub, id, val, ph) {
      return field(label, sub, '<input type="number" step="any" ' + INP + ' id="' + id +
        '" placeholder="' + ph + '" value="' + esc(val == null ? '' : val) + '">');
    };
    return '<h4 style="margin:16px 0 4px">' + icon('dice', 16) + esc(meta[1]) + '</h4>' +
      '<p ' + SUB + '>' + esc(meta[2]) + '</p>' +
      field('启用本级随机', '', sw('e20aLv' + n + 'On', enabled === undefined ? true : truthy(enabled), meta[1] + '启用')) +
      numField('权重（%）', '本级随机在推演中的影响权重', 'e20aLv' + n + 'Weight',
        weight == null ? null : Math.round(weight * 100) / 100, '如 30') +
      numField('波动幅度（%）', '单次扰动的最大幅度', 'e20aLv' + n + 'Var',
        variance == null ? null : Math.round(variance * 100) / 100, '如 5') +
      field('随机种子 seed', '留空为服务端随机；填固定值可复现同一推演序列',
        '<input id="e20aLv' + n + 'Seed" ' + INP + ' placeholder="留空随机" value="' + esc(seed) + '">');
  }).join('') +
  '<div style="margin-top:14px"><button class="primary" id="e20aAiCfgSave">' +
  icon('check', 15) + '保存三级随机算法配置</button></div>';
}
function warSkeleton() {
  var w = warOf(), cfg = warCfgOf();
  var countries = countriesOf(), conflicts = conflictsOf();
  var tension = pctOf(w, ['tension_bp'], ['tension', 'tension_index']);
  var round = num(pick(w, ['round', 'turn', 'current_round'], null));
  var paused = truthy(pick(w, ['paused'], pick(cfg, ['paused'], false)));
  var testMode = truthy(pick(w, ['test_mode'], pick(cfg, ['test_mode'], false)));
  var speed = pick(w, ['speed'], pick(cfg, ['speed'], ''));
  var ai = aiCfgOf();
  var aiOn = truthy(pick(ai, ['ai_enabled', 'enabled', 'ai_on'],
    pick(cfg, ['ai_enabled'], pick(w, ['ai_enabled'], false))));
  var activeConflicts = conflicts.filter(function (c) {
    return /active|ongoing|fighting|war|进行|交战/i.test(String(pick(c, ['status', 'state'], '')));
  }).length;
  var un = objOf(w, ['un', 'united_nations']);
  var proposals = arr(un, ['proposals', 'items', 'list']);
  if (!proposals.length) proposals = arr(state.st || {}, ['proposals', 'un_proposals']);
  var snapshots = arr(w, ['snapshots', 'snapshot_list']);
  if (!snapshots.length) snapshots = arr(state.st || {}, ['snapshots']);
  var userplay = objOf(w, ['userplay', 'userplay_config', 'user_play']);
  if (!Object.keys(userplay).length) userplay = objOf(state.st || {}, ['userplay', 'userplay_config']);
  var linkCfg = {};
  Object.keys(cfg).forEach(function (k) {
    if (/link|econ|inflation|sanction|hedge/.test(k)) linkCfg[k] = cfg[k];
  });
  if (!Object.keys(linkCfg).length) {
    Object.keys(LINK_LABEL).forEach(function (k) { if (cfg[k] !== undefined) linkCfg[k] = cfg[k]; });
  }
  return '<h2 style="margin-bottom:6px;">' + icon('globe', 22) + '战争主控台</h2>' +
  '<p style="color:var(--sub);font-size:13px;margin:0 0 8px">全球局势推演总控：国家编辑、发起冲突、推演暂停/单步/快进、联合国、事件触发、经济联动、快照恢复、测试模式、三级随机算法与用户玩法。高危操作二次确认并审计。</p>' +
  '<p style="color:#5546b8;font-size:12.5px;font-weight:600;margin:0 0 14px">' + DISCLAIMER + '</p>' +
  '<div style="margin-bottom:16px;display:flex;gap:10px;flex-wrap:wrap">' +
    '<button id="e20aWarRefresh">' + icon('refresh', 15) + '立即刷新</button>' +
    '<button id="e20aGotoInfl">' + icon('gauge', 15) + '去通胀经济</button></div>' +
  '<div class="metrics">' +
    metric('全球紧张度', tension == null ? '暂无数据' : fmt(tension, 0) + '%', '') +
    metric('推演回合', round == null ? '暂无数据' : '第 ' + round + ' 回合', paused ? '已暂停' : '推演中') +
    metric('国家 / 进行中冲突', countries.length + ' / ' + activeConflicts, '冲突共 ' + conflicts.length + ' 场') +
    metric('AI / 测试模式', (aiOn ? 'AI 开' : 'AI 关') + ' · ' + (testMode ? '测试中' : '正式'), 'AI 总开关在三级随机配置最底部') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('play') + '推演控制</h3>' +
  field('暂停推演', '暂停后回合不再自动推进，单步/快进仍可手动推进',
    sw('e20aWarPaused', paused, '暂停推演')) +
  field('推演速度', '自动推进的回合速度档位',
    '<span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
    '<select id="e20aWarSpeed" style="width:170px" aria-label="推演速度">' +
    optionsHtml([['slow', '慢速 slow'], ['normal', '正常 normal'], ['fast', '快速 fast'],
      ['turbo', '极速 turbo']], String(speed || 'normal')) + '</select>' +
    '<button id="e20aWarSpeedSave">保存速度</button></span>') +
  field('单步 / 快进', '手动推进指定回合数（快进为多回合连续推演）',
    '<span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
    '<button id="e20aWarStep1">' + icon('step', 14) + '单步 1 回合</button>' +
    '<input id="e20aWarSteps" type="number" min="2" step="1" style="width:90px" placeholder="回合数" value="10">' +
    '<button id="e20aWarFast">' + icon('fast', 14) + '快进</button></span>') +
  field('全部强制和平', '结束全部进行中冲突并进入停火/和平；高危操作，二次确认',
    '<button id="e20aForcePeaceAll">' + icon('shield', 14) + '全部强制和平</button>') +
  field('推演熔断 melt', '紧急熔断整个战争推演（冻结推进与结算，以服务端为准）；高危操作，二次确认',
    '<button id="e20aWarMelt">' + icon('snow', 14) + '推演熔断</button>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('users') + '国家列表与编辑</h3>' +
  (countries.length ? tableWrap(['国家', '状态', '军力 / 经济', '士气 / 稳定', '阵营 / 领袖', '操作'],
    countries.map(function (c, i) {
      return '<tr><td ' + TD + '><b>' + esc(countryName(c, i)) + '</b>' +
        '<div ' + SUB + '>id：' + esc(countryId(c, i)) + '</div></td>' +
        '<td ' + TD + '>' + esc(pick(c, ['status', 'state'], '中立')) + '</td>' +
        '<td ' + TDR + '>' + fmt(pick(c, ['power', 'military', 'military_power'], null), 0) +
          ' / ' + fmt(pick(c, ['economy', 'gdp', 'economic_power'], null), 0) + '</td>' +
        '<td ' + TDR + '>' + fmtPct(pctOf(c, ['morale_bp'], ['morale'])) +
          ' / ' + fmtPct(pctOf(c, ['stability_bp'], ['stability'])) + '</td>' +
        '<td ' + TD + '>' + esc(pick(c, ['alliance', 'bloc', 'faction'], '-')) +
          ' / ' + esc(pick(c, ['leader', 'head'], '-')) + '</td>' +
        '<td ' + TD + '><button data-e20a-edit-country="' + i + '">' + icon('edit', 14) + '编辑</button></td></tr>';
    }).join(''))
    : '<div class="empty-tip">state 未返回国家列表，可在下方新建国家。</div>') +
  '<h4 style="margin:16px 0 4px" id="e20aCountryFormTitle">新建 / 编辑国家</h4>' +
  field('国家 id', '留空为新建；编辑时由上方「编辑」自动回填', '<input id="e20aCountryId" ' + INP + ' placeholder="新建留空">') +
  field('名称 name', '', '<input id="e20aCountryName" style="width:220px" placeholder="国家名称">') +
  field('状态 status', '',
    '<select id="e20aCountryStatus" style="width:190px" aria-label="国家状态">' +
    optionsHtml([['peace', '和平稳定 peace'], ['neutral', '中立 neutral'], ['tense', '局势紧张 tense'],
      ['war', '交战中 war'], ['sanction', '受制裁 sanction'], ['collapse', '政权崩溃 collapse']], 'peace') + '</select>') +
  field('军力 power / 经济 economy', '推演数值，口径以服务端为准',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<input id="e20aCountryPower" type="number" step="any" ' + INP + ' placeholder="军力">' +
    '<input id="e20aCountryEconomy" type="number" step="any" ' + INP + ' placeholder="经济"></span>') +
  field('士气（%）/ 稳定（%）', '',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<input id="e20aCountryMorale" type="number" step="any" ' + INP + ' placeholder="士气 %">' +
    '<input id="e20aCountryStability" type="number" step="any" ' + INP + ' placeholder="稳定 %"></span>') +
  field('阵营 alliance / 领袖 leader', '',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<input id="e20aCountryAlliance" style="width:170px" placeholder="阵营">' +
    '<input id="e20aCountryLeader" style="width:170px" placeholder="领袖"></span>') +
  '<div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">' +
    '<button class="primary" id="e20aCountrySave">' + icon('check', 15) + '保存国家</button>' +
    '<button id="e20aCountryClear">清空表单（新建）</button></div></div>' +

  '<div class="chart-card"><h3>' + icon('flag') + '发起冲突 / 冲突处置</h3>' +
  field('进攻方 / 防守方', '发起新冲突；高危操作，二次确认',
    '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    '<select id="e20aWarAttacker" style="width:190px" aria-label="进攻方">' + countrySelectOptions('') + '</select>' +
    '<select id="e20aWarDefender" style="width:190px" aria-label="防守方">' + countrySelectOptions('') + '</select></span>') +
  field('冲突标题 / 战区', '留空由服务端生成',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<input id="e20aWarTitle" style="width:220px" placeholder="冲突标题">' +
    '<input id="e20aWarRegion" style="width:170px" placeholder="战区"></span>') +
  field('初始烈度（%）', '0–100，留空用服务端默认',
    '<span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
    '<input id="e20aWarIntensity" type="number" step="any" min="0" max="100" ' + INP + ' placeholder="如 50">' +
    '<button class="primary" id="e20aWarStart">' + icon('flag', 14) + '发起冲突</button></span>') +
  (conflicts.length ? tableWrap(['冲突', '双方', '状态 / 回合', '比分', '处置'],
    conflicts.map(function (c, i) {
      var id = pick(c, ['id', 'conflict_id', 'war_id'], i);
      var a = sideName(c, ['attacker_name', 'side_a_name', 'a_name', 'attacker', 'side_a'], '甲方');
      var b = sideName(c, ['defender_name', 'side_b_name', 'b_name', 'defender', 'side_b'], '乙方');
      return '<tr><td ' + TD + '><b>' + esc(pick(c, ['title', 'name'], a + ' 与 ' + b)) + '</b>' +
        '<div ' + SUB + '>id：' + esc(id) + '</div></td>' +
        '<td ' + TD + '>' + esc(a) + ' vs ' + esc(b) + '</td>' +
        '<td ' + TD + '>' + esc(pick(c, ['status', 'state'], '-')) +
          (pick(c, ['round', 'turn'], null) != null ? ' · 第 ' + esc(pick(c, ['round', 'turn'], '')) + ' 回合' : '') + '</td>' +
        '<td ' + TDR + '>' + fmt(pick(c, ['score_a', 'a_score'], null), 0) +
          ' : ' + fmt(pick(c, ['score_b', 'b_score'], null), 0) + '</td>' +
        '<td ' + TD + ' style="white-space:normal">' +
          '<button data-e20a-force-peace="' + esc(id) + '">强制和平</button> ' +
          '<button data-e20a-nuclear="' + esc(id) + '">' + icon('zap', 13) + '核打击</button></td></tr>';
    }).join(''))
    : '<div class="empty-tip">当前无冲突记录。</div>') +
  '<p ' + SUB + '>核打击为站内推演事件，将大幅改变冲突与全球紧张度；高危操作，双重确认并审计。</p></div>' +

  '<div class="chart-card"><h3>' + icon('scale') + '外交动作</h3>' +
  field('国家 A / 国家 B', '',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<select id="e20aDipA" style="width:190px" aria-label="外交国家 A">' + countrySelectOptions('') + '</select>' +
    '<select id="e20aDipB" style="width:190px" aria-label="外交国家 B">' + countrySelectOptions('') + '</select></span>') +
  field('外交动作', '结盟 / 制裁 / 停火 / 宣战 / 援助 / 断交；高危操作，二次确认',
    '<span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
    '<select id="e20aDipAction" style="width:200px" aria-label="外交动作">' +
    optionsHtml([['alliance', '结盟 alliance'], ['sanction', '制裁 sanction'],
      ['ceasefire', '停火 ceasefire'], ['declare_war', '宣战 declare_war'],
      ['aid', '援助 aid'], ['break_relations', '断交 break_relations']], 'alliance') + '</select>' +
    '<button class="primary" id="e20aDipGo">' + icon('scale', 14) + '执行外交动作</button></span>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('bank') + '联合国主控</h3>' +
  (proposals.length ? tableWrap(['提案', '状态', '赞成 / 弃权 / 反对', '强制处置'],
    proposals.map(function (p, i) {
      var id = pick(p, ['id', 'proposal_id'], i);
      return '<tr><td ' + TD + ' style="white-space:normal"><b>' + esc(pick(p, ['title', 'name'], '提案 ' + (i + 1))) + '</b>' +
        '<div ' + SUB + '>id：' + esc(id) + '</div></td>' +
        '<td ' + TD + '>' + esc(pick(p, ['status', 'state'], '投票中')) + '</td>' +
        '<td ' + TDR + '>' + fmt(pick(p, ['yes', 'yes_count', 'support'], 0), 0) + ' / ' +
          fmt(pick(p, ['abstain', 'abstain_count'], 0), 0) + ' / ' +
          fmt(pick(p, ['no', 'no_count', 'oppose'], 0), 0) + '</td>' +
        '<td ' + TD + ' style="white-space:normal">' +
          '<button data-e20a-un-force="pass:' + esc(id) + '">强制通过</button> ' +
          '<button data-e20a-un-force="reject:' + esc(id) + '">强制否决</button> ' +
          '<button data-e20a-un-force="close:' + esc(id) + '">强制关闭</button></td></tr>';
    }).join(''))
    : '<div class="empty-tip">state 未返回联合国提案，可在下方强制发起提案。</div>') +
  field('强制发起提案', '标题必填；高危操作，二次确认',
    '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    '<input id="e20aUnTitle" style="width:260px" placeholder="提案标题">' +
    '<input id="e20aUnDesc" style="width:260px" placeholder="提案说明（可选）">' +
    '<button id="e20aUnCreate">' + icon('plus', 14) + '发起提案</button></span>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('zap') + '事件触发</h3>' +
  field('事件类型', '触发推演事件并传导至局势/经济；高危操作，二次确认',
    '<select id="e20aEventType" style="width:240px" aria-label="事件类型">' +
    optionsHtml([['financial_crisis', '金融危机 financial_crisis'],
      ['oil_shock', '能源冲击 oil_shock'], ['earthquake', '地震 earthquake'],
      ['plague', '疫情 plague'], ['coup', '政变 coup'],
      ['sanctions_wave', '制裁浪潮 sanctions_wave'], ['peace_talks', '和平谈判 peace_talks'],
      ['arms_race', '军备竞赛 arms_race'], ['refugee_crisis', '难民危机 refugee_crisis']],
      'financial_crisis') + '</select>') +
  field('关联国家（可选）/ 强度（%）', '',
    '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    '<select id="e20aEventCountry" style="width:190px" aria-label="事件关联国家">' +
    countrySelectOptions('', true) + '</select>' +
    '<input id="e20aEventIntensity" type="number" step="any" min="0" max="100" ' + INP + ' placeholder="强度 %">' +
    '<button class="primary" id="e20aEventGo">' + icon('zap', 14) + '触发事件</button></span>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('chart') + '经济联动开关</h3>' +
  genericCfgHtml(linkCfg, LINK_LABEL, 'link') +
  (Object.keys(linkCfg).length ? '' :
    '<p ' + SUB + '>state 未返回联动配置，上方为默认开关位，操作时按 key 下发。</p>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('save') + '快照与恢复</h3>' +
  field('创建快照', '保存当前推演状态（国家/冲突/回合等，以服务端为准）',
    '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    '<input id="e20aSnapName" style="width:220px" placeholder="快照名称">' +
    '<button id="e20aSnapCreate">' + icon('save', 14) + '创建快照</button></span>') +
  (snapshots.length ? tableWrap(['快照', '时间', '回合', '操作'],
    snapshots.map(function (s, i) {
      var id = (s && typeof s === 'object') ? pick(s, ['id', 'name', 'snapshot_id'], i) : s;
      var name = (s && typeof s === 'object') ? pick(s, ['name', 'title', 'id'], id) : s;
      return '<tr><td ' + TD + '><b>' + esc(name) + '</b><div ' + SUB + '>id：' + esc(id) + '</div></td>' +
        '<td ' + TD + '>' + esc(fmtTime(s && pick(s, ['created_at', 'time', 'at'], ''))) + '</td>' +
        '<td ' + TDR + '>' + fmt(s && pick(s, ['round', 'turn'], null), 0) + '</td>' +
        '<td ' + TD + '><button data-e20a-restore="' + esc(id) + '">恢复此快照</button></td></tr>';
    }).join(''))
    : field('按名称恢复', 'state 未返回快照列表时，可输入快照名称/id 恢复；高危操作，二次确认',
        '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
        '<input id="e20aRestoreName" style="width:220px" placeholder="快照名称 / id">' +
        '<button id="e20aRestoreGo">恢复快照</button></span>')) +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('shield') + '测试模式</h3>' +
  field('测试模式 test_mode', '开启后推演进入测试口径（结算/奖励隔离以服务端为准）；高危操作，二次确认',
    sw('e20aTestMode', testMode, '测试模式')) +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('dice') + '三级随机算法高级配置</h3>' +
  '<p ' + SUB + '>三级随机分别控制日常扰动、事件冲击与极端尾部；权重与波动幅度改完保存生效并审计。' +
  'AI 总开关位于本配置区最底部，开启前请确认已配置好三级参数。</p>' +
  randomLevelsHtml() +
  '<div style="border-top:2px solid rgba(184,58,72,.35);margin-top:18px;padding-top:6px">' +
  field('AI 总开关（最底部）', '开启后 AI 参与推演生成（战报/事件/提案等）且用户端 AI 辅助可用；高危操作，二次确认',
    sw('e20aAiMaster', aiOn, 'AI 总开关')) +
  '</div></div>' +

  '<div class="chart-card"><h3>' + icon('users') + '用户玩法配置</h3>' +
  genericCfgHtml(userplay, USERPLAY_LABEL, 'userplay') +
  (Object.keys(userplay).length ? '' :
    '<p ' + SUB + '>state 未返回用户玩法配置，上方为默认开关/限额位，操作时按 key 下发。</p>') +
  '</div>' +

  '<div class="chart-card"><h3>' + icon('list') + '推演日志</h3>' +
  '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
    '<select id="e20aLogFilter" aria-label="日志分类">' +
    optionsHtml([['all', '全部日志'], ['war', '战争推演'], ['inflation', '通胀经济'], ['ai', 'AI / 随机']], 'all') +
    '</select><button id="e20aWarLogsRefresh">' + icon('refresh', 14) + '刷新日志</button></div>' +
  '<div id="e20aWarLogs"><div class="empty-tip">加载中…</div></div></div>';
}
function renderWarLogs() {
  var host = $('e20aWarLogs');
  if (!host) return;
  var filter = ($('e20aLogFilter') || {}).value || 'all';
  var embedded = arr(warOf(), ['logs', 'audit', 'events']);
  var list = (state.logs && state.logs.length) ? state.logs : embedded;
  host.innerHTML = logsTableHtml(list, filter);
}
function fillCountryForm(c, i) {
  var set = function (id, v) { var el = $(id); if (el) el.value = v == null ? '' : v; };
  set('e20aCountryId', countryId(c, i));
  set('e20aCountryName', countryName(c, i));
  var st = String(pick(c, ['status', 'state'], 'peace'));
  var sel = $('e20aCountryStatus');
  if (sel) {
    sel.innerHTML = optionsHtml([['peace', '和平稳定 peace'], ['neutral', '中立 neutral'],
      ['tense', '局势紧张 tense'], ['war', '交战中 war'],
      ['sanction', '受制裁 sanction'], ['collapse', '政权崩溃 collapse']], st);
    sel.value = st;
  }
  set('e20aCountryPower', pick(c, ['power', 'military', 'military_power'], ''));
  set('e20aCountryEconomy', pick(c, ['economy', 'gdp', 'economic_power'], ''));
  var morale = pctOf(c, ['morale_bp'], ['morale']);
  var stability = pctOf(c, ['stability_bp'], ['stability']);
  set('e20aCountryMorale', morale == null ? '' : Math.round(morale * 100) / 100);
  set('e20aCountryStability', stability == null ? '' : Math.round(stability * 100) / 100);
  set('e20aCountryAlliance', pick(c, ['alliance', 'bloc', 'faction'], ''));
  set('e20aCountryLeader', pick(c, ['leader', 'head'], ''));
  toast2('已回填国家「' + countryName(c, i) + '」，改完点保存');
}
function bindWar() {
  var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
  on('e20aWarRefresh', function () { openWarPage(); });
  on('e20aGotoInfl', function () { openInflPage(); });
  bindGenericCfg('/war/config', '战争配置保存');

  var pausedSw = $('e20aWarPaused');
  if (pausedSw) pausedSw.onchange = async function () {
    pausedSw.disabled = true;
    var ok = await doPost('/war/config', { paused: pausedSw.checked ? 1 : 0 },
      '推演暂停开关', pausedSw.checked ? '推演已暂停' : '推演已恢复推进');
    if (!ok) pausedSw.checked = !pausedSw.checked;
    pausedSw.disabled = false;
  };
  on('e20aWarSpeedSave', async function () {
    var speed = ($('e20aWarSpeed') || {}).value || 'normal';
    await doPost('/war/config', { speed: speed }, '推演速度保存', '推演速度已保存：' + speed, this);
  });
  var stepGo = async function (steps, btn) {
    if (!(steps > 0)) { toast2('请输入大于 0 的回合数'); return; }
    if (steps >= 10 && !await confirm2('确认快进推演 ' + steps + ' 回合？期间冲突、事件与经济联动将连续结算，并记入审计。',
      { okText: '快进 ' + steps + ' 回合', danger: true })) return;
    if (await doPost('/war/step', { steps: steps, step: steps, fast: steps > 1 ? 1 : 0 },
      '推演推进', '已推进 ' + steps + ' 回合', btn)) openWarPage();
  };
  on('e20aWarStep1', function () { stepGo(1, this); });
  on('e20aWarFast', function () { stepGo(Math.floor(num(($('e20aWarSteps') || {}).value) || 0), this); });
  on('e20aForcePeaceAll', async function () {
    if (!await confirm2('确认全部强制和平？将结束全部进行中冲突，竞猜随之结算（以服务端为准），并记入审计。',
      { okText: '全部强制和平', danger: true })) return;
    if (await doPost('/war/force-peace', { all: 1 }, '强制和平', '已全部强制和平', this)) openWarPage();
  });
  on('e20aWarMelt', async function () {
    if (!await confirm2('确认推演熔断（melt）？将紧急冻结整个战争推演的推进与结算，恢复方式以服务端为准，并记入审计。',
      { okText: '确认熔断', danger: true })) return;
    if (!await confirm2('再次确认：真的要熔断战争推演吗？', { okText: '再次确认熔断', danger: true })) return;
    if (await doPost('/war/melt', {}, '推演熔断', '推演已熔断', this)) openWarPage();
  });

  document.querySelectorAll('[data-e20a-edit-country]').forEach(function (b) {
    b.onclick = function () {
      var i = Number(b.dataset.e20aEditCountry);
      var c = countriesOf()[i];
      if (c) fillCountryForm(c, i);
      var t = $('e20aCountryFormTitle');
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
  on('e20aCountryClear', function () {
    ['e20aCountryId', 'e20aCountryName', 'e20aCountryPower', 'e20aCountryEconomy',
     'e20aCountryMorale', 'e20aCountryStability', 'e20aCountryAlliance', 'e20aCountryLeader']
      .forEach(function (id) { var el = $(id); if (el) el.value = ''; });
  });
  on('e20aCountrySave', async function () {
    var id = (($('e20aCountryId') || {}).value || '').trim();
    var name = (($('e20aCountryName') || {}).value || '').trim();
    if (!name && !id) { toast2('国家名称必填'); return; }
    var body = {
      name: name || undefined,
      status: ($('e20aCountryStatus') || {}).value || undefined,
      power: num(($('e20aCountryPower') || {}).value),
      economy: num(($('e20aCountryEconomy') || {}).value),
      morale: num(($('e20aCountryMorale') || {}).value),
      stability: num(($('e20aCountryStability') || {}).value),
      alliance: (($('e20aCountryAlliance') || {}).value || '').trim() || undefined,
      leader: (($('e20aCountryLeader') || {}).value || '').trim() || undefined,
    };
    Object.keys(body).forEach(function (k) { if (body[k] == null) delete body[k]; });
    if (id) { body.id = isNaN(+id) ? id : +id; body.country_id = body.id; }
    if (await doPost('/war/country', body, '国家保存', id ? '国家已保存' : '国家已新建', this)) openWarPage();
  });

  on('e20aWarStart', async function () {
    var a = ($('e20aWarAttacker') || {}).value || '';
    var b = ($('e20aWarDefender') || {}).value || '';
    if (!a || !b) { toast2('请选择进攻方与防守方'); return; }
    if (String(a) === String(b)) { toast2('进攻方与防守方不能是同一国家'); return; }
    if (!await confirm2('确认发起冲突？推演局势、紧张度与经济联动将随之变化，并记入审计。',
      { okText: '发起冲突', danger: true })) return;
    var intensity = num(($('e20aWarIntensity') || {}).value);
    var body = {
      attacker_id: isNaN(+a) ? a : +a, defender_id: isNaN(+b) ? b : +b,
      title: (($('e20aWarTitle') || {}).value || '').trim() || undefined,
      region: (($('e20aWarRegion') || {}).value || '').trim() || undefined,
    };
    if (intensity != null) body.intensity = intensity;
    if (await doPost('/war/start', body, '发起冲突', '冲突已发起', this)) openWarPage();
  });
  document.querySelectorAll('[data-e20a-force-peace]').forEach(function (btn) {
    btn.onclick = async function () {
      var id = btn.dataset.e20aForcePeace;
      if (!await confirm2('确认强制和平冲突 #' + id + '？竞猜将随之结算（以服务端为准），并记入审计。',
        { okText: '强制和平', danger: true })) return;
      if (await doPost('/war/force-peace',
        { conflict_id: isNaN(+id) ? id : +id, id: isNaN(+id) ? id : +id },
        '强制和平', '冲突已强制和平', btn)) openWarPage();
    };
  });
  document.querySelectorAll('[data-e20a-nuclear]').forEach(function (btn) {
    btn.onclick = async function () {
      var id = btn.dataset.e20aNuclear;
      if (!await confirm2('确认在冲突 #' + id + ' 触发核打击推演事件？全球紧张度与经济联动将剧烈变化，并记入审计。',
        { okText: '触发核打击', danger: true })) return;
      if (!await confirm2('再次确认：核打击为极端推演事件，真的要触发吗？',
        { okText: '再次确认', danger: true })) return;
      if (await doPost('/war/nuclear',
        { conflict_id: isNaN(+id) ? id : +id, id: isNaN(+id) ? id : +id },
        '核打击', '核打击推演事件已触发', btn)) openWarPage();
    };
  });

  on('e20aDipGo', async function () {
    var a = ($('e20aDipA') || {}).value || '';
    var b = ($('e20aDipB') || {}).value || '';
    var action = ($('e20aDipAction') || {}).value || 'alliance';
    if (!a || !b) { toast2('请选择外交双方国家'); return; }
    if (String(a) === String(b)) { toast2('外交双方不能是同一国家'); return; }
    if (!await confirm2('确认执行外交动作「' + action + '」？局势与经济联动将随之变化，并记入审计。',
      { okText: '执行外交动作', danger: true })) return;
    if (await doPost('/war/diplomacy', {
      country_a: isNaN(+a) ? a : +a, country_b: isNaN(+b) ? b : +b,
      a_id: isNaN(+a) ? a : +a, b_id: isNaN(+b) ? b : +b, action: action,
    }, '外交动作', '外交动作已执行', this)) openWarPage();
  });

  document.querySelectorAll('[data-e20a-un-force]').forEach(function (btn) {
    btn.onclick = async function () {
      var parts = btn.dataset.e20aUnForce.split(':');
      var action = parts[0], id = parts.slice(1).join(':');
      var label = action === 'pass' ? '强制通过' : action === 'reject' ? '强制否决' : '强制关闭';
      if (!await confirm2('确认' + label + '提案 #' + id + '？将覆盖民意投票结果，并记入审计。',
        { okText: label, danger: true })) return;
      if (await doPost('/war/un-force',
        { proposal_id: isNaN(+id) ? id : +id, id: isNaN(+id) ? id : +id, action: action },
        '联合国强制处置', '提案已' + label, btn)) openWarPage();
    };
  });
  on('e20aUnCreate', async function () {
    var title = (($('e20aUnTitle') || {}).value || '').trim();
    if (!title) { toast2('提案标题必填'); return; }
    if (!await confirm2('确认强制发起联合国提案「' + title + '」？', { okText: '发起提案', danger: true })) return;
    if (await doPost('/war/un-force', {
      action: 'create', title: title,
      desc: (($('e20aUnDesc') || {}).value || '').trim() || undefined,
    }, '发起提案', '提案已发起', this)) openWarPage();
  });

  on('e20aEventGo', async function () {
    var type = ($('e20aEventType') || {}).value || '';
    var country = ($('e20aEventCountry') || {}).value || '';
    var intensity = num(($('e20aEventIntensity') || {}).value);
    if (!await confirm2('确认触发推演事件「' + type + '」？局势与经济联动将随之变化，并记入审计。',
      { okText: '触发事件', danger: true })) return;
    var body = { type: type, event_type: type };
    if (country) body.country_id = isNaN(+country) ? country : +country;
    if (intensity != null) body.intensity = intensity;
    if (await doPost('/war/event', body, '事件触发', '事件已触发', this)) openWarPage();
  });

  on('e20aSnapCreate', async function () {
    var name = (($('e20aSnapName') || {}).value || '').trim();
    if (await doPost('/war/snapshot', { name: name || undefined },
      '创建快照', '快照已创建', this)) openWarPage();
  });
  var restoreGo = async function (id, btn) {
    if (!id) { toast2('请输入快照名称 / id'); return; }
    if (!await confirm2('确认恢复快照「' + id + '」？当前推演状态将被快照覆盖，并记入审计。建议先创建当前快照。',
      { okText: '恢复快照', danger: true })) return;
    if (!await confirm2('再次确认恢复快照？覆盖后不可撤销（除非已有备份快照）。',
      { okText: '再次确认恢复', danger: true })) return;
    if (await doPost('/war/restore',
      { id: isNaN(+id) ? id : +id, name: String(id), snapshot_id: isNaN(+id) ? id : +id },
      '恢复快照', '快照已恢复', btn)) openWarPage();
  };
  document.querySelectorAll('[data-e20a-restore]').forEach(function (btn) {
    btn.onclick = function () { restoreGo(btn.dataset.e20aRestore, btn); };
  });
  on('e20aRestoreGo', function () {
    restoreGo((($('e20aRestoreName') || {}).value || '').trim(), this);
  });

  var testSw = $('e20aTestMode');
  if (testSw) testSw.onchange = async function () {
    var onVal = testSw.checked;
    if (!await confirm2(onVal
      ? '确认开启测试模式？推演结算口径将切换为测试模式（以服务端为准），并记入审计。'
      : '确认关闭测试模式，恢复正式推演口径？',
      { okText: onVal ? '开启测试模式' : '关闭测试模式', danger: true })) {
      testSw.checked = !onVal; return;
    }
    testSw.disabled = true;
    var ok = await doPost('/war/config', { test_mode: onVal ? 1 : 0 },
      '测试模式开关', '测试模式已' + (onVal ? '开启' : '关闭'));
    if (!ok) testSw.checked = !onVal;
    testSw.disabled = false;
  };

  on('e20aAiCfgSave', async function () {
    var body = { random: {} };
    LEVEL_META.forEach(function (meta) {
      var n = meta[0];
      var lv = {
        enabled: ($('e20aLv' + n + 'On') || {}).checked ? 1 : 0,
        weight: num(($('e20aLv' + n + 'Weight') || {}).value),
        variance: num(($('e20aLv' + n + 'Var') || {}).value),
        seed: (($('e20aLv' + n + 'Seed') || {}).value || '').trim() || undefined,
      };
      Object.keys(lv).forEach(function (k) { if (lv[k] == null) delete lv[k]; });
      body['level' + n] = lv;
      body.random['level' + n] = lv;
    });
    if (await doPost('/war/ai-config', body, '三级随机配置保存',
      '三级随机算法配置已保存', this)) openWarPage();
  });
  var aiSw = $('e20aAiMaster');
  if (aiSw) aiSw.onchange = async function () {
    var onVal = aiSw.checked;
    if (!await confirm2(onVal
      ? '确认开启 AI 总开关？AI 将参与推演生成，用户端 AI 辅助同时可用，并记入审计。'
      : '确认关闭 AI 总开关？AI 停止参与推演生成，用户端 AI 辅助随之不可用。',
      { okText: onVal ? '开启 AI' : '关闭 AI', danger: true })) {
      aiSw.checked = !onVal; return;
    }
    aiSw.disabled = true;
    var ok = await doPost('/war/ai-config',
      { ai_enabled: onVal ? 1 : 0, enabled: onVal ? 1 : 0 },
      'AI 总开关', 'AI 总开关已' + (onVal ? '开启' : '关闭'));
    if (!ok) aiSw.checked = !onVal;
    aiSw.disabled = false;
  };

  var logFilter = $('e20aLogFilter');
  if (logFilter) logFilter.onchange = renderWarLogs;
  on('e20aWarLogsRefresh', function () {
    loadLogs().then(renderWarLogs).catch(function (e) {
      var host = $('e20aWarLogs');
      if (host) host.innerHTML = '<div class="empty-tip">' + esc(friendly(e, '推演日志')) + '</div>';
    });
  });
}
function openWarPage() {
  state.page = TAB_WAR;
  markActive(TAB_WAR, '运营', '战争主控台');
  var host = $('tabContent');
  if (!host) return Promise.resolve();
  host.innerHTML = '<h2>' + icon('globe', 22) + '战争主控台</h2><div class="card">加载中…</div>';
  return loadState().then(function () {
    if (state.page !== TAB_WAR) return;
    host.innerHTML = warSkeleton();
    bindWar();
    renderWarLogs();
    loadLogs().then(function () { if (state.page === TAB_WAR) renderWarLogs(); })
      .catch(function () { if (state.page === TAB_WAR) renderWarLogs(); });
  }).catch(function (e) {
    if (state.page !== TAB_WAR) return;
    host.innerHTML = '<h2>' + icon('globe', 22) + '战争主控台</h2>' + stateErrHtml(e, '战争主控台总览') +
      '<div style="margin-top:12px"><button onclick="window.tabEcon120War&&tabEcon120War()">重新加载</button></div>';
  });
}

/* ---------- 注册：侧栏两按钮 + switchTab 包装（仿 wealth1186-admin） ---------- */
function markActive(tab, group, title) {
  document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  var crumb = $('crumb');
  if (crumb) crumb.innerHTML = '<span class="cg">' + esc(group) + '</span> <span class="cg">/</span> <b>' + esc(title) + '</b>';
  try { curTab = tab; } catch (e) { /* admin.js 未加载时忽略 */ }
  window.scrollTo(0, 0);
}
window.tabEcon120 = openInflPage;
window.tabEcon120War = openWarPage;

function injectNav() {
  var nav = document.querySelector('.side');
  if (!nav) return false;
  var defs = [
    [TAB_INF, '通胀经济',
     '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4-5"/><path d="M3 19h18"/></svg>',
     openInflPage],
    [TAB_WAR, '战争主控台',
     '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>',
     openWarPage],
  ];
  var anchor = nav.querySelector('button[data-tab="fx1187"]') ||
    nav.querySelector('button[data-tab="arena1186"]') ||
    nav.querySelector('button[data-tab="wealth1186"]') ||
    nav.querySelector('button[data-tab="lottery1183"]') ||
    nav.querySelector('button[data-tab="trade118"]');
  var insertAfter = anchor;
  defs.forEach(function (def) {
    if (nav.querySelector('button[data-tab="' + def[0] + '"]')) {
      insertAfter = nav.querySelector('button[data-tab="' + def[0] + '"]');
      return;
    }
    var b = document.createElement('button');
    b.dataset.tab = def[0];
    b.id = 'nav-' + def[0];
    b.innerHTML = def[2] + def[1];
    b.onclick = function () { def[3](); };
    if (insertAfter && insertAfter.nextSibling) nav.insertBefore(b, insertAfter.nextSibling);
    else if (insertAfter) nav.appendChild(b);
    else {
      var who = nav.querySelector('.who');
      if (who) nav.insertBefore(b, who); else nav.appendChild(b);
    }
    insertAfter = b;
  });
  if (window.TAB_PERM) {
    window.TAB_PERM[TAB_INF] = 'wallet';
    window.TAB_PERM[TAB_WAR] = 'system';
  }
  if (typeof window.applyPermVisibility === 'function') {
    try { window.applyPermVisibility(); } catch (e) {}
  }
  return true;
}
function wrapSwitchTab() {
  if (window.__xcEcon120Wrapped) return true;
  var raw = window.switchTab;
  if (typeof raw !== 'function') return false;
  window.__xcEcon120Wrapped = true;
  window.switchTab = function (tab) {
    if (tab === TAB_INF) return openInflPage();
    if (tab === TAB_WAR) return openWarPage();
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
