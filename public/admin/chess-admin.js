/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 后台「象棋 AI」页（动态注入）：真人化扰动/风格/ELO/思考时间/决策日志。
 * 本地轻量引擎候选加权，不打包 GPL 引擎二进制；扰动 0=纯引擎机器棋。 */
(function () {
'use strict';
if (window.__xcChessAdmin) return;
window.__xcChessAdmin = true;
var TAB = 'chessai';
var B = '/admin/api/chessai';
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function toast2(t) { if (typeof window.toast === 'function') window.toast(t); else window.alert(t); }
function afetch2(path, opts) {
  opts = opts || {};
  if (typeof window.afetch === 'function') return window.afetch(path, opts);
  var tok = '';
  try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
  return fetch(path, { method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (d) {
      if (!r.ok || (d && d.code !== undefined && d.code !== 0)) throw new Error((d && d.msg) || ('请求失败 ' + r.status));
      return (d && d.data !== undefined) ? d.data : d;
    });
  });
}
var ROW = 'style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec);flex-wrap:wrap"';
var SUB = 'style="color:var(--sub);font-size:12.5px;margin-top:2px;line-height:1.6"';
var state = { config: {} };

function sw(id, label, sub) {
  var on = state.config[id] === '1';
  return '<div ' + ROW + '><div style="flex:1"><b>' + esc(label) + '</b><div ' + SUB + '>' + esc(sub || '') + '</div></div>' +
    '<input type="checkbox" class="sw" id="ca_' + id + '"' + (on ? ' checked' : '') + '></div>';
}
function num(id, label, sub, min, max) {
  return '<div ' + ROW + '><div style="flex:1"><b>' + esc(label) + '</b><div ' + SUB + '>' + esc(sub || '') + '</div></div>' +
    '<input type="number" id="ca_' + id + '" value="' + esc(state.config[id] || '') + '" min="' + min + '" max="' + max + '" style="width:110px;padding:8px;border:1px solid var(--border,#d8dee6);border-radius:9px"></div>';
}
function render(s) {
  state.config = s.config || {};
  var games = (s.games || []).map(function (g) {
    return ({ ai: '人机', online: '联机', puzzle: '残局', coop: '协作' }[g.mode] || g.mode) + ' ' + g.total + ' 局（已结束 ' + g.finished + '）';
  }).join(' · ') || '暂无对局';
  $('caStats').innerHTML = '<div ' + SUB + '>' + esc(s.note || '') + '<br>对局：' + esc(games) +
    '<br>四档 ELO：简单 ' + s.elo[1] + ' / 普通 ' + s.elo[2] + ' / 大师 ' + s.elo[3] + ' / 棋圣 ' + (s.elo[4]||2700) + ' · 进化第 ' + (state.config.chess_evolve_gen||0) + ' 代 · AI对AI ' + ((s.aivsai&&s.aivsai.total)||0) + ' 局</div>';
  var styleOpts = ['random'].concat((s.styles || []).map(function (x) { return x.key; })).map(function (k) {
    var name = k === 'random' ? '每局随机' : (s.styles.filter(function (x) { return x.key === k; })[0] || {}).name || k;
    return '<option value="' + k + '"' + (state.config.chess_default_style === k ? ' selected' : '') + '>' + esc(name) + '</option>';
  }).join('');
  $('caCfg').innerHTML =
    sw('chess_humanize', '真人化 AI', '关=纯引擎机器棋；开=候选加权+风格+漏算+思考延迟') +
    num('chess_disturbance', '扰动强度（0-100）', '越高越随性、失误越多；0=永远最优招', 0, 100) +
    '<div ' + ROW + '><div style="flex:1"><b>默认 AI 性格</b><div ' + SUB + '>玩家开局可自选，未选时用此默认；整局保持一种性格</div></div>' +
    '<select id="ca_chess_default_style" style="padding:8px;border:1px solid var(--border,#d8dee6);border-radius:9px">' + styleOpts + '</select></div>' +
    num('chess_think_min_ms', '思考时间下限（毫秒）', '吃子/将军等一眼招接近下限', 0, 5000) +
    num('chess_think_max_ms', '思考时间上限（毫秒）', '候选接近/劣势纠结接近上限，异步等待不阻塞服务', 0, 8000) +
    num('chess_elo1', '简单档 ELO', '结算与展示口径', 600, 3200) +
    num('chess_elo2', '普通档 ELO', '结算与展示口径', 600, 3200) +
    num('chess_elo3', '大师档 ELO', '云端计算', 600, 3200) +
    num('chess_elo4', '棋圣档 ELO（最强）', '云端实时计算，一般人打不过', 600, 3500) +
    num('chess_saint_ms', '棋圣每步计算毫秒', '越大越强越慢，800-5000', 800, 5000) +
    '<div ' + ROW + '><div style="flex:1"><b>简单/普通计算位置</b><div ' + SUB + '>本地=应用内计算零等待；云端=服务器计算。大师/棋圣恒云端</div></div><select id="ca_chess_compute_mode" style="padding:8px;border:1px solid var(--border,#d8dee6);border-radius:9px"><option value="local"' + (state.config.chess_compute_mode!=='cloud'?' selected':'') + '>应用内本地</option><option value="cloud"' + (state.config.chess_compute_mode==='cloud'?' selected':'') + '>云端服务器</option></select></div>' +
    sw('chess_evolve', '棋圣可进化智能体', '对局后有界微调进攻/防守权重，记日志可回滚，不无监督乱改') +
    '<div ' + ROW + '><div style="flex:1"><b>进化权重（进攻/防守/机动/护将/残局）</b><div ' + SUB + '>JSON，0.5-1.6，改完保存生效</div></div><input id="ca_chess_weights" value="' + esc(state.config.chess_weights||'') + '" style="width:320px;padding:8px;border:1px solid var(--border,#d8dee6);border-radius:9px"></div>' +
    '<div ' + ROW + '><button id="caRollback" style="padding:9px 18px;border-radius:10px;border:1px solid var(--border,#d8dee6);background:#fff;cursor:pointer">回滚上一代进化</button></div>' +
    sw('chess_sound', '落子音效（默认）', '玩家端可在象棋设置里改') +
    sw('chess_anim', '棋子动画（默认）', '选中发光/落子弹跳') +
    sw('chess_allow_undo', '允许悔棋', '人机/残局') +
    sw('chess_allow_draw', '允许求和', '人机由 AI 按局势决定') +
    sw('chess_dark_blind', '暗棋/盲棋玩法', '趣味玩法开关') +
    '<div style="margin-top:14px"><button id="caSave" style="background:#3A5A40;color:#fff;border:none;border-radius:11px;padding:11px 22px;font-size:14.5px;cursor:pointer">保存配置</button></div>';
  $('caSave').onclick = save; var rb=$('caRollback'); if(rb)rb.onclick=function(){afetch2(B+'/config',{method:'POST',body:{rollback_evolve:true}}).then(function(){toast2('已回滚进化');return load();}).catch(function(e){toast2(e.message);});};
  $('caLog').innerHTML = '<h3>最近 AI 决策日志</h3>' + ((s.aiLog || []).length
    ? s.aiLog.map(function (l) {
        return '<div ' + ROW + '><div style="flex:1"><b>' + esc(l.move) + '</b> · ' + esc(l.style) +
          ' · 思考 ' + l.thinkMs + 'ms' + (l.missed ? ' · 漏算' : '') +
          '<div ' + SUB + '>' + esc(l.reason || '') + ' · 候选 ' +
          (l.candidates || []).map(function (c) { return esc(c.move) + '(' + c.score + ')'; }).join(' ') + '</div></div></div>';
      }).join('')
    : '<div ' + SUB + '>暂无记录，打一盘人机后这里能看到候选招与取舍理由</div>');
}
function save() {
  var body = {};
  ['chess_humanize', 'chess_sound', 'chess_anim', 'chess_allow_undo', 'chess_allow_draw', 'chess_dark_blind']
    .forEach(function (k) { var el = $('ca_' + k); if (el) body[k] = el.checked ? '1' : '0'; });
  ['chess_disturbance', 'chess_think_min_ms', 'chess_think_max_ms', 'chess_elo1', 'chess_elo2', 'chess_elo3', 'chess_elo4', 'chess_saint_ms']
    .forEach(function (k) { var el = $('ca_' + k); if (el) body[k] = el.value; });
  var st = $('ca_chess_default_style'); if (st) body.chess_default_style = st.value; var cm=$('ca_chess_compute_mode'); if(cm)body.chess_compute_mode=cm.value; var ev=$('ca_chess_evolve'); if(ev)body.chess_evolve=ev.checked?'1':'0'; var wt=$('ca_chess_weights'); if(wt)body.chess_weights=wt.value;
  afetch2(B + '/config', { method: 'POST', body: body })
    .then(function () { toast2('象棋 AI 配置已保存'); return load(); })
    .catch(function (e) { toast2(e.message); });
}
function load() {
  return afetch2(B + '/state').then(render)
    .catch(function (e) { var el = $('caStats'); if (el) el.innerHTML = '<div ' + SUB + '>加载失败：' + esc(e.message) + '</div>'; });
}
function openPage() {
  /* 只渲染进 #tabContent（与其它动态页一致）：旧版写 .main.innerHTML 会
     把顶栏/面包屑/抽屉等壳一并摧毁，之后切任何页都回不来。 */
  document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.tab === TAB);
  });
  var crumb = $('crumb');
  if (crumb) crumb.innerHTML = '<span class="cg">运营</span> <span class="cg">/</span> <b>象棋 AI</b>';
  try { curTab = TAB; } catch (e) { /* admin.js 未加载时忽略 */ }
  window.scrollTo(0, 0);
  var host = $('tabContent');
  if (!host) return Promise.resolve();
  host.innerHTML = '<h2 style="margin:4px 0 6px">象棋 AI</h2>' +
    '<div id="caStats" style="margin-bottom:12px">加载中…</div>' +
    '<div class="card" id="caCfg" style="padding:6px 16px 16px;margin-bottom:14px"></div>' +
    '<div class="card" id="caLog" style="padding:6px 16px 16px"></div>';
  return load();
}
window.tabChessai = openPage;
function injectNav() {
  var nav = document.querySelector('.side'); if (!nav) return false;
  if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
    var b = document.createElement('button');
    b.dataset.tab = TAB; b.id = 'nav-' + TAB;
    b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/></svg>象棋 AI';
    b.onclick = function () { openPage(); };
    var anchor = nav.querySelector('button[data-tab="vpay"]') || nav.querySelector('button[data-tab="fx1187"]');
    if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
    else if (anchor) nav.appendChild(b);
    else { var who = nav.querySelector('.who'); if (who) nav.insertBefore(b, who); else nav.appendChild(b); }
  }
  if (window.TAB_PERM) window.TAB_PERM[TAB] = 'system';
  if (typeof window.applyPermVisibility === 'function') { try { window.applyPermVisibility(); } catch (e) {} }
  return true;
}
function wrapSwitchTab() {
  if (window.__xcChessWrapped) return true;
  var raw = window.switchTab;
  if (typeof raw !== 'function') return false;
  window.__xcChessWrapped = true;
  window.switchTab = function (tab) { if (tab === TAB) return openPage(); return raw(tab); };
  return true;
}
var tries = 0;
var timer = setInterval(function () {
  tries++;
  var a = injectNav(), b = wrapSwitchTab();
  if ((a && b) || tries > 40) clearInterval(timer);
}, 250);
})();
