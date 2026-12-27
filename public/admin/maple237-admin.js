/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.237 管理后台：枫叶对战庄家面板（注入侧边栏入口），调用 /admin/api/maple237。
 * 需 stock 权限（服务端 adminAuth+hasPerm 校验，全部写操作记审计日志）。
 * 无默认口令/免密入口。危险操作二次确认（苹果式确定/取消，不手打代码）。 */
(function () {
'use strict';
var token = function () { return localStorage.getItem('xc_admin_token') || ''; };
function api(path, opts) {
  opts = opts || {};
  return fetch('/admin/api/maple237' + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }).then(function (r) { return r.json(); }).then(function (j) {
    if (j.code !== 0) throw new Error(j.msg || '请求失败');
    return j.data;
  });
}
var yuan = function (c) { return '¥' + ((Number(c) || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2 }); };
var esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
};
function card(title, inner) {
  return '<div style="background:#fff;border:1px solid #e8e8ec;border-radius:14px;padding:14px 16px;margin-bottom:12px">' +
    '<div style="font-weight:600;margin-bottom:8px">' + title + '</div>' + inner + '</div>';
}
function confirmDo(text, fn) {
  var p = typeof window.aConfirm === 'function'
    ? window.aConfirm(text, { danger: true })
    : Promise.resolve(window.confirm(text));
  Promise.resolve(p).then(function (yes) { if (yes) fn(); });
}
function alertMsg(m) {
  if (typeof window.aAlert === 'function') window.aAlert(m);
  else if (typeof window.toast === 'function') window.toast(m);
}

function render(root) {
  api('/overview').then(function (d) {
    var remain = d.status === 'running' ? Math.max(0, Math.ceil((d.ends_at - Date.now()) / 1000)) : 0;
    var stat = [
      ['轮次', '第 ' + d.round_id + ' 轮'],
      ['状态', d.status === 'running' ? '进行中（剩 ' + remain + ' 秒）' : '已砸盘'],
      ['参与人数', d.participants],
      ['总资产合计', yuan(d.total_assets_cents)],
      ['在线连接', d.online_streams],
      ['每轮时长', d.duration_sec + ' 秒'],
    ].map(function (x) {
      return '<div style="background:#fff;border:1px solid #e8e8ec;border-radius:12px;padding:10px 14px;min-width:130px">' +
        '<div style="color:#888;font-size:12px">' + x[0] + '</div>' +
        '<div style="font-size:17px;font-weight:600">' + esc(x[1]) + '</div></div>';
    }).join('');
    var dist = d.distribution.map(function (b) {
      return '<span style="display:inline-block;margin:0 10px 6px 0">' + esc(b.label) + '：<b>' + b.count + ' 人</b></span>';
    }).join('');
    var prices = d.stocks.map(function (s) {
      var color = s.change_pct > 0 ? '#d92d20' : s.change_pct < 0 ? '#12a150' : '#888';
      return '<span style="display:inline-block;margin:0 12px 6px 0">' + esc(s.name) + ' ' + esc(s.code) +
        ' <b>' + (s.price_cents / 100).toFixed(2) + '</b> <span style="color:' + color + '">' +
        (s.change_pct > 0 ? '+' : '') + s.change_pct.toFixed(2) + '%</span></span>';
    }).join('');
    var users = d.users.length
      ? '<table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="color:#888;text-align:left">' +
        '<th>名次</th><th>用户</th><th>现金</th><th>持仓市值</th><th>总资产</th><th>盈亏</th><th>操作</th></tr>' +
        d.users.map(function (u, i) {
          var pc = u.profit_cents > 0 ? '#d92d20' : u.profit_cents < 0 ? '#12a150' : '#888';
          return '<tr style="border-top:1px solid #f0f0f2"><td style="padding:7px 4px">' + (i + 1) + '</td>' +
            '<td>' + esc(u.username) + ' <span style="color:#999">#' + u.user_id + '</span></td>' +
            '<td>' + yuan(u.balance_cents) + '</td><td>' + yuan(u.market_value_cents) + '</td>' +
            '<td><b>' + yuan(u.total_cents) + '</b></td>' +
            '<td style="color:' + pc + '">' + (u.profit_cents >= 0 ? '+' : '−') + yuan(Math.abs(u.profit_cents)) + '</td>' +
            '<td><button data-reset-user="' + u.user_id + '" data-name="' + esc(u.username) +
            '" style="border:1px solid #ddd;background:#fff;border-radius:7px;padding:4px 10px;cursor:pointer">重置此人</button></td></tr>';
        }).join('') + '</table>'
      : '<div style="color:#999">还没有用户开户参战</div>';
    root.innerHTML =
      '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">' + stat +
      '<button id="mpAdmRefresh" style="margin-left:auto;align-self:center;padding:8px 14px;border:1px solid #ddd;border-radius:9px;background:#fff;cursor:pointer">刷新</button></div>' +
      card('庄家操作（纯虚拟模拟，全部记审计日志）',
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button id="mpAdmCrash" style="padding:10px 18px;border:0;border-radius:9px;background:#d92d20;color:#fff;font-weight:700;cursor:pointer">💥 立即砸盘</button>' +
        '<button id="mpAdmReset" style="padding:10px 18px;border:0;border-radius:9px;background:#111;color:#fff;font-weight:700;cursor:pointer">重置全员 · 开新轮</button></div>' +
        '<div style="color:#999;font-size:12px;margin-top:8px">砸盘：10 只股价跌到剩约 1%，现金不动、持仓市值暴跌，本轮禁止交易，不自动开新轮。' +
        '重置：全员恢复 90 万、清持仓、股价按基准价 0.8–1.2 倍随机开新轮。</div>') +
      card('每轮时长设置',
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
        '<input id="mpAdmDur" type="number" min="10" max="3600" value="' + d.duration_sec +
        '" style="width:120px;padding:8px;border:1px solid #ddd;border-radius:8px;text-align:right"><span>秒（10–3600，下一轮生效）</span>' +
        '<button id="mpAdmDurSave" style="padding:8px 16px;border:0;border-radius:9px;background:#0071e3;color:#fff;cursor:pointer">保存</button></div>') +
      card('10 只股票现价', prices) +
      card('总资产分布', dist || '<span style="color:#999">暂无数据</span>') +
      card('参与用户（按总资产）', '<div style="overflow:auto">' + users + '</div>');
    bind(root);
  }).catch(function (e) {
    root.innerHTML = '<div style="color:#c00;padding:16px">' + esc(e.message) +
      ' <button id="mpAdmRetry" style="margin-left:8px;padding:6px 14px;border:1px solid #ddd;border-radius:8px;background:#fff;cursor:pointer">重试</button></div>';
    var rb = root.querySelector('#mpAdmRetry');
    if (rb) rb.onclick = function () { render(root); };
  });
}
function bind(root) {
  root.querySelector('#mpAdmRefresh').onclick = function () { render(root); };
  root.querySelector('#mpAdmCrash').onclick = function () {
    confirmDo('确定立即砸盘？10 只股价将跌到剩约 1%，本轮禁止交易，直到你重置开新轮。', function () {
      api('/crash', { method: 'POST', body: {} })
        .then(function () { alertMsg('已砸盘'); render(root); })
        .catch(function (e) { alertMsg(e.message); });
    });
  };
  root.querySelector('#mpAdmReset').onclick = function () {
    confirmDo('确定重置全员并开新轮？所有人恢复 90 万模拟资金、持仓清空。', function () {
      api('/reset', { method: 'POST', body: {} })
        .then(function () { alertMsg('已开新轮'); render(root); })
        .catch(function (e) { alertMsg(e.message); });
    });
  };
  root.querySelector('#mpAdmDurSave').onclick = function () {
    var sec = Math.floor(Number(root.querySelector('#mpAdmDur').value));
    api('/settings', { method: 'POST', body: { duration_sec: sec } })
      .then(function () { alertMsg('已保存，下一轮生效'); render(root); })
      .catch(function (e) { alertMsg(e.message); });
  };
  root.querySelectorAll('[data-reset-user]').forEach(function (b) {
    b.onclick = function () {
      confirmDo('确定把「' + b.dataset.name + '」恢复 90 万并清持仓？不影响其他人和全市场。', function () {
        api('/reset-user', { method: 'POST', body: { user_id: Number(b.dataset.resetUser) } })
          .then(function () { alertMsg('已重置该用户'); render(root); })
          .catch(function (e) { alertMsg(e.message); });
      });
    };
  });
}

function inject() {
  var nav = document.querySelector('.sidebar nav,.side nav, aside nav, nav');
  if (!nav || document.getElementById('mpAdmNavBtn')) return;
  var btn = document.createElement('button');
  btn.id = 'mpAdmNavBtn';
  btn.dataset.tab = 'maple237';
  btn.textContent = '🍁 枫叶对战庄家';
  btn.style.cssText = 'display:block;width:100%;text-align:left;padding:10px 14px;background:transparent;border:0;color:inherit;font-size:14px;cursor:pointer';
  btn.onclick = openMapleAdmin;
  nav.appendChild(btn);
  try {
    var owner = window.isOwnerAdmin && window.isOwnerAdmin();
    if (!owner && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('stock27') < 0) btn.style.display = 'none';
  } catch (e) {}
}
function openMapleAdmin() {
  try {
    var owner = window.isOwnerAdmin && window.isOwnerAdmin();
    if (!owner && Array.isArray(window.__myMenus37) && window.__myMenus37.indexOf('stock27') < 0) {
      document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tab === 'maple237');
      });
      if (typeof window.deniedPage37 === 'function') return window.deniedPage37('stock27');
    }
  } catch (e) {}
  var tc = document.getElementById('tabContent');
  var host = document.getElementById('mpAdmPage');
  if (tc) {
    if (!host || host.parentNode !== tc) {
      host = document.createElement('div');
      host.id = 'mpAdmPage';
      host.style.cssText = 'padding:4px;overflow:auto';
      tc.innerHTML = '';
      tc.appendChild(host);
    }
    var crumb = document.querySelector('.crumb');
    if (crumb) crumb.textContent = '运营 / 枫叶对战庄家';
  } else {
    document.querySelectorAll('.page,.admin-page,.content-page').forEach(function (p) { p.style.display = 'none'; });
    if (!host) {
      host = document.createElement('div');
      host.id = 'mpAdmPage';
      host.style.cssText = 'padding:16px;overflow:auto';
      (document.querySelector('main') || document.body).appendChild(host);
    }
  }
  host.style.display = 'block';
  render(host);
}
window.tabMaple237 = openMapleAdmin;
var injectTimer = setInterval(function () {
  inject();
  if (document.getElementById('mpAdmNavBtn')) clearInterval(injectTimer);
}, 1500);
document.addEventListener('DOMContentLoaded', inject);
})();
