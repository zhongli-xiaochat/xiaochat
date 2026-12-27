/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.17.2 后台「延迟看板」页（动态注入，仿 admin/v114.js 的 PAGES 注入方式：
   侧栏 .side 插按钮 + 包装 switchTab 分发 + 面包屑/激活态自理，
   不改 admin.js 本体；手机版宫格自动从侧栏按钮生成，一并覆盖）。
   接口契约（后端并行开发，前端按此对接，字段做容错读取）：
     GET  /admin/api/latency/dashboard?window=1h|24h|7d
       → { summary:{p50_ms,p95_ms,p99_ms,avg_ms,requests,qps,
                    error_rate,timeout_rate,rate_limited},
           endpoints:[{path,method,count,avg_ms,p50_ms,p95_ms,p99_ms,
                       max_ms,errors,error_rate}],
           pages:[{page,samples,avg_requests,total_requests}],
           trend:[{t,p50_ms,p95_ms,requests}],
           config:{...}（可选，内嵌配置时免再拉 config） }
     GET  /admin/api/latency/config
       → { rate_limit:{enabled,per_user_per_min,per_ip_per_min,burst},
           timeout:{api_ms,upload_ms,slow_ms}, slow_threshold_ms }
     POST /admin/api/latency/config  同上结构（保存限流/超时配置）
   接口未就绪时页面显示真实错误 + 重试，不造假数据。 */
(function () {
  'use strict';
  if (window.__xcLatency1172) return;
  window.__xcLatency1172 = true;
  var TAB = 'latency1172';
  var win = '24h';
  var autoTimer = null;
  var lastConfig = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function pick(o, keys) {
    if (!o || typeof o !== 'object') return null;
    for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null) return o[keys[i]];
    return null;
  }
  function ms(v) { var n = num(v); return n == null ? '暂无数据' : Math.round(n) + ' ms'; }
  function pct(v) {
    var n = num(v); if (n == null) return '暂无数据';
    return (n <= 1 ? n * 100 : n).toFixed(2) + '%';
  }
  function toast2(t) {
    if (typeof window.toast === 'function') { try { window.toast(t); return; } catch (e) {} }
    if (typeof window.aAlert === 'function') window.aAlert(t);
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
          throw new Error((d && (d.msg || d.message)) || ('请求失败（' + r.status + '）'));
        }
        return (d && d.data !== undefined) ? d.data : d;
      });
    });
  }
  function metric(lbl, val, sub) {
    return '<div class="metric"><div class="m-lbl"><span>' + esc(lbl) + '</span></div>' +
      '<div class="m-num">' + esc(val) + '</div><div class="m-sub">' + esc(sub || '') + '</div></div>';
  }
  var TH = 'style="padding:6px;text-align:left;color:var(--sub)"';
  var TD = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec)"';
  var TDR = 'style="padding:6px;border-top:1px solid var(--border,#e3e6ec);text-align:right"';

  function trendBars(trend) {
    if (!Array.isArray(trend) || !trend.length) return '<div class="empty-tip">暂无趋势数据</div>';
    var vals = trend.map(function (x) { return num(pick(x, ['p95_ms', 'p95Ms', 'p95'])) || 0; });
    var max = Math.max.apply(null, vals.concat([1]));
    var bars = trend.map(function (x, i) {
      var v = vals[i];
      var h = Math.max(3, Math.round(v / max * 72));
      var t = pick(x, ['t', 'ts', 'time', 'at']);
      var label = t ? new Date(typeof t === 'number' && t < 1e12 ? t * 1000 : t).toLocaleString('zh-CN') : '';
      return '<div title="' + esc(label + ' p95 ' + Math.round(v) + ' ms') + '" ' +
        'style="flex:1;min-width:3px;height:' + h + 'px;border-radius:3px 3px 0 0;background:' +
        (v >= 1000 ? 'var(--red,#ff3b30)' : v >= 500 ? 'var(--orange,#ff9f0a)' : 'var(--blue,#0071e3)') + '"></div>';
    }).join('');
    return '<div style="display:flex;align-items:flex-end;gap:2px;height:80px;padding-top:8px">' + bars + '</div>' +
      '<div style="color:var(--sub);font-size:12px;margin-top:6px">每柱为一个时间桶的 p95 延迟，最高 ' +
      Math.round(max) + ' ms；蓝 &lt;500ms / 橙 500–1000ms / 红 ≥1000ms，悬停看时刻。</div>';
  }

  function configForm(cfg) {
    cfg = cfg || {};
    var rl = cfg.rate_limit || cfg.rateLimit || {};
    var to = cfg.timeout || cfg.timeouts || {};
    var f = function (id, lbl, sub, val) {
      return '<div style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec)">' +
        '<div style="flex:1"><b>' + esc(lbl) + '</b><div style="color:var(--sub);font-size:12.5px;margin-top:2px">' + esc(sub) + '</div></div>' +
        '<input id="' + id + '" type="number" min="0" inputmode="numeric" style="width:130px" value="' +
        esc(val == null ? '' : val) + '" placeholder="未设置"></div>';
    };
    return '<div class="chart-card"><h3>限流 / 超时配置</h3>' +
      '<p style="color:var(--sub);font-size:12.5px;margin:0 0 6px">保存后由服务端热生效；留空表示不修改该项。' +
      '限流保护服务端不被刷爆，超时让慢请求尽早失败重试而不是一直转圈。</p>' +
      '<div style="display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--border,#e3e6ec)">' +
      '<div style="flex:1"><b>启用接口限流</b><div style="color:var(--sub);font-size:12.5px;margin-top:2px">超限请求返回 429，前端低优先请求会自动排队让路</div></div>' +
      '<input type="checkbox" class="sw" id="latRlEnabled" aria-label="启用接口限流"' +
      (pick(rl, ['enabled']) ? ' checked' : '') + '></div>' +
      f('latRlUser', '每用户限流（次/分钟）', '单个账号每分钟最多请求次数', pick(rl, ['per_user_per_min', 'perUserPerMin', 'user_per_min'])) +
      f('latRlIp', '每 IP 限流（次/分钟）', '单个 IP 每分钟最多请求次数（防刷）', pick(rl, ['per_ip_per_min', 'perIpPerMin', 'ip_per_min'])) +
      f('latRlBurst', '突发容量（次）', '令牌桶突发上限，容忍切页瞬间的一波请求', pick(rl, ['burst'])) +
      f('latToApi', '普通接口超时（毫秒）', '超时未响应即断开并报错重试', pick(to, ['api_ms', 'apiMs', 'default_ms'])) +
      f('latToUpload', '上传 / 慢接口超时（毫秒）', '上传、AI 生成等慢操作单独放宽', pick(to, ['upload_ms', 'uploadMs', 'slow_ms', 'slowMs'])) +
      f('latSlow', '慢请求阈值（毫秒）', '超过此耗时记入慢接口榜单', pick(cfg, ['slow_threshold_ms', 'slowThresholdMs'])) +
      '<div style="margin-top:14px;display:flex;gap:8px">' +
      '<button class="primary" id="latCfgSave">保存配置</button>' +
      '<button id="latCfgReload">重新读取</button></div></div>';
  }

  function readConfigForm() {
    var v = function (id) {
      var el = $(id); if (!el || el.value === '') return undefined;
      var n = Number(el.value); return isFinite(n) && n >= 0 ? Math.round(n) : undefined;
    };
    var cfg = {
      rate_limit: { enabled: !!($('latRlEnabled') && $('latRlEnabled').checked) },
      timeout: {}
    };
    var put = function (obj, key, val) { if (val !== undefined) obj[key] = val; };
    put(cfg.rate_limit, 'per_user_per_min', v('latRlUser'));
    put(cfg.rate_limit, 'per_ip_per_min', v('latRlIp'));
    put(cfg.rate_limit, 'burst', v('latRlBurst'));
    put(cfg.timeout, 'api_ms', v('latToApi'));
    put(cfg.timeout, 'upload_ms', v('latToUpload'));
    put(cfg, 'slow_threshold_ms', v('latSlow'));
    /* 保留服务端已有但表单未展示的字段，避免保存时被冲掉 */
    if (lastConfig && typeof lastConfig === 'object') {
      Object.keys(lastConfig).forEach(function (k) {
        if (!(k in cfg)) cfg[k] = lastConfig[k];
      });
    }
    return cfg;
  }

  async function loadPage() {
    var host = $('tabContent');
    if (!host) return;
    var d = await afetch2('/admin/api/latency/dashboard?window=' + encodeURIComponent(win));
    d = d || {};
    var sum = d.summary || d.overview || d;
    var endpoints = d.endpoints || d.apis || d.slowest || d.slowest_apis || [];
    var pages = d.pages || d.page_requests || d.pageStats || [];
    var trend = d.trend || d.series || [];
    var cfg = d.config || null;
    if (!cfg) {
      try { cfg = await afetch2('/admin/api/latency/config'); }
      catch (e) { cfg = null; }
    }
    lastConfig = cfg;
    var winBtn = function (w, lbl) {
      return '<button class="' + (win === w ? 'primary' : '') + '" data-lat-win="' + w + '">' + lbl + '</button>';
    };
    host.innerHTML =
      '<h2 style="margin-bottom:6px;">延迟看板</h2>' +
      '<p style="color:var(--sub);font-size:13px;margin:0 0 14px">服务端接口实测耗时 + 用户端页面请求数上报（/api/perf/page-report）；' +
      '没有采样时显示暂无数据，不编数。页面停留期间每 30 秒自动刷新。</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">' +
      winBtn('1h', '近 1 小时') + winBtn('24h', '近 24 小时') + winBtn('7d', '近 7 天') +
      '<button id="latRefresh">立即刷新</button></div>' +
      '<div class="metrics">' +
      metric('接口延迟 p50', ms(pick(sum, ['p50_ms', 'p50Ms', 'p50'])), '一半请求快于此') +
      metric('接口延迟 p95', ms(pick(sum, ['p95_ms', 'p95Ms', 'p95'])), '95% 请求快于此') +
      metric('接口延迟 p99', ms(pick(sum, ['p99_ms', 'p99Ms', 'p99'])), '长尾延迟') +
      metric('平均延迟', ms(pick(sum, ['avg_ms', 'avgMs', 'avg'])), '窗口内全部接口') +
      '</div><div class="metrics">' +
      metric('请求总量', pick(sum, ['requests', 'count', 'total']) == null ? '暂无数据' : String(pick(sum, ['requests', 'count', 'total'])),
             pick(sum, ['qps']) == null ? '' : '约 ' + pick(sum, ['qps']) + ' 次/秒') +
      metric('错误率', pct(pick(sum, ['error_rate', 'errorRate'])), '5xx 占比') +
      metric('超时率', pct(pick(sum, ['timeout_rate', 'timeoutRate'])), '触发接口超时的占比') +
      metric('被限流次数', pick(sum, ['rate_limited', 'rateLimited', 'limited']) == null ? '暂无数据' : String(pick(sum, ['rate_limited', 'rateLimited', 'limited'])), '返回 429 的请求') +
      '</div>' +
      '<div class="chart-card"><h3>p95 延迟趋势</h3>' + trendBars(trend) + '</div>' +
      '<div class="chart-card"><h3>最慢接口（按 p95）</h3>' +
      (Array.isArray(endpoints) && endpoints.length
        ? '<div style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse;min-width:640px">' +
          '<tr><th ' + TH + '>接口</th><th ' + TH + '>次数</th><th ' + TH + '>平均</th><th ' + TH + '>p50</th>' +
          '<th ' + TH + '>p95</th><th ' + TH + '>p99</th><th ' + TH + '>最慢</th><th ' + TH + '>错误</th></tr>' +
          endpoints.slice(0, 30).map(function (x) {
            return '<tr><td ' + TD + '>' + esc((x.method ? x.method + ' ' : '') + (x.path || x.route || x.name || '-')) + '</td>' +
              '<td ' + TDR + '>' + esc(pick(x, ['count', 'requests']) == null ? '-' : pick(x, ['count', 'requests'])) + '</td>' +
              '<td ' + TDR + '>' + ms(pick(x, ['avg_ms', 'avgMs', 'avg'])) + '</td>' +
              '<td ' + TDR + '>' + ms(pick(x, ['p50_ms', 'p50Ms', 'p50'])) + '</td>' +
              '<td ' + TDR + '><b>' + ms(pick(x, ['p95_ms', 'p95Ms', 'p95'])) + '</b></td>' +
              '<td ' + TDR + '>' + ms(pick(x, ['p99_ms', 'p99Ms', 'p99'])) + '</td>' +
              '<td ' + TDR + '>' + ms(pick(x, ['max_ms', 'maxMs', 'max'])) + '</td>' +
              '<td ' + TDR + '>' + esc(pick(x, ['errors', 'error_count']) == null
                ? pct(pick(x, ['error_rate', 'errorRate'])) : pick(x, ['errors', 'error_count'])) + '</td></tr>';
          }).join('') + '</table></div>'
        : '<div class="empty-tip">暂无接口计时数据（服务重启后开始累计）</div>') +
      '</div>' +
      '<div class="chart-card"><h3>页面请求数（用户端上报）</h3>' +
      (Array.isArray(pages) && pages.length
        ? '<div style="overflow-x:auto"><table style="width:100%;font-size:13px;border-collapse:collapse;min-width:420px">' +
          '<tr><th ' + TH + '>页面</th><th ' + TH + '>采样次数</th><th ' + TH + '>平均请求数/次打开</th><th ' + TH + '>请求总量</th></tr>' +
          pages.slice(0, 30).map(function (x) {
            return '<tr><td ' + TD + '>' + esc(x.page || x.name || '-') + '</td>' +
              '<td ' + TDR + '>' + esc(pick(x, ['samples', 'count']) == null ? '-' : pick(x, ['samples', 'count'])) + '</td>' +
              '<td ' + TDR + '><b>' + esc(pick(x, ['avg_requests', 'avgRequests', 'avg']) == null ? '-' : pick(x, ['avg_requests', 'avgRequests', 'avg'])) + '</b></td>' +
              '<td ' + TDR + '>' + esc(pick(x, ['total_requests', 'totalRequests', 'total']) == null ? '-' : pick(x, ['total_requests', 'totalRequests', 'total'])) + '</td></tr>';
          }).join('') + '</table></div>'
        : '<div class="empty-tip">暂无页面请求上报（用户端 v1.17.2 起切页上报）</div>') +
      '</div>' +
      (cfg ? configForm(cfg)
           : '<div class="chart-card"><h3>限流 / 超时配置</h3><div class="empty-tip">配置接口暂未就绪（/admin/api/latency/config），看板数据不受影响。</div></div>');

    host.querySelectorAll('[data-lat-win]').forEach(function (b) {
      b.onclick = function () { win = b.dataset.latWin; openPage(); };
    });
    var rf = $('latRefresh'); if (rf) rf.onclick = function () { openPage(); };
    var save = $('latCfgSave');
    if (save) save.onclick = async function () {
      save.disabled = true;
      try {
        var saved = await afetch2('/admin/api/latency/config', { method: 'POST', body: readConfigForm() });
        lastConfig = (saved && typeof saved === 'object' && (saved.rate_limit || saved.timeout)) ? saved : lastConfig;
        toast2('限流 / 超时配置已保存');
        openPage();
      } catch (e) { toast2((e && e.message) || '保存失败'); save.disabled = false; }
    };
    var reload = $('latCfgReload');
    if (reload) reload.onclick = function () { openPage(); };
  }

  function openPage() {
    document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === TAB);
    });
    var crumb = $('crumb');
    if (crumb) crumb.innerHTML = '<span class="cg">概览</span> <span class="cg">/</span> <b>延迟看板</b>';
    try { curTab = TAB; } catch (e) { /* admin.js 未加载时忽略 */ }
    window.scrollTo(0, 0);
    var host = $('tabContent');
    if (host && !host.querySelector('[data-lat-win]')) host.innerHTML = '<div class="card">加载中…</div>';
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = setInterval(function () {
      if (document.hidden) return;
      var still = false;
      try { still = (typeof curTab !== 'undefined' && curTab === TAB); } catch (e) {}
      if (!still || !$('latRefresh')) { clearInterval(autoTimer); autoTimer = null; return; }
      loadPage().catch(function () {});
    }, 30000);
    return loadPage().catch(function (e) {
      var h = $('tabContent');
      if (h) {
        h.innerHTML = '<h2 style="margin-bottom:12px">延迟看板</h2>' +
          '<div class="err-card"><div style="font-weight:600;font-size:14px;margin-bottom:6px">延迟看板加载失败</div>' +
          '<div style="color:var(--sub);font-size:13px;margin-bottom:14px">' + esc((e && e.message) || String(e)) +
          '（接口 /admin/api/latency/dashboard）</div>' +
          '<button class="primary" id="latRetry">重试</button></div>';
        var r = $('latRetry'); if (r) r.onclick = function () { openPage(); };
      }
    });
  }
  window.tabLatency1172 = openPage;

  function injectNav() {
    var nav = document.querySelector('.side');
    if (!nav) return false;
    if (!nav.querySelector('button[data-tab="' + TAB + '"]')) {
      var b = document.createElement('button');
      b.dataset.tab = TAB;
      b.id = 'nav-' + TAB;
      b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17a9 9 0 1 1 18 0"/><path d="M12 17l4-6"/><circle cx="12" cy="17" r="1.4"/></svg>延迟看板';
      b.onclick = function () { openPage(); };
      var anchor = nav.querySelector('button[data-tab="perfadm"]');
      if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
      else if (anchor) nav.appendChild(b);
      else {
        var who = nav.querySelector('.who');
        if (who) nav.insertBefore(b, who); else nav.appendChild(b);
      }
    }
    if (window.TAB_PERM) window.TAB_PERM[TAB] = 'dashboard';
    if (typeof window.applyPermVisibility === 'function') {
      try { window.applyPermVisibility(); } catch (e) {}
    }
    return true;
  }
  function wrapSwitchTab() {
    if (window.__xcLatency1172Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__xcLatency1172Wrapped = true;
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
    if ((!navOk || !wrapOk) && tries++ < 40) setTimeout(boot, 250);
  })();
})();
