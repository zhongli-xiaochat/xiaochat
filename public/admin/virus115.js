/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.15.0) 后台前端：病毒查杀（Web 后台 + 管理 APK 共用同一套）。
 * 注册机制与 v114.js 同口径：注入侧栏导航（安全分组，锚点 qrpay，
 * 后台页数 +1）、拦截 switchTab 自注册、补登记 TAB_PERM=security；
 * 手机宫格由 mobile.js 扫描侧栏按钮自动收录。线条 SVG 图标，无 emoji。
 * 本文件经 admin/index.html defer 挂载（admin.js 之后），不进
 * admin-perf 懒加载链也不拖慢首帧；模块隔离，异常只坏本页。
 *
 * 接口（后端子代理 A 实现，响应包 {code,msg,data}，经 afetch 封装）：
 *   POST /admin/api/virus/scan-all                 一键全站查杀
 *   GET  /admin/api/virus/files?verdict=           文件列表（判定筛选）
 *   POST /admin/api/virus/files/:id/dispose {action:quarantine|delete|release}
 *   GET  /admin/api/virus/stats                    统计（可含查杀记录）
 *   POST /admin/api/virus/signatures/update        一键更新特征库
 *   POST /admin/api/virus/signatures/import {pack} 导入特征包（JSON）
 *   GET  /admin/api/virus/signatures               特征库版本/清单
 * 各区块独立加载：接口未上线/失败只坏一块，给真实原因 + 重试，不白屏。
 * 异步回调带代次守卫：切走页面后迟到结果不渲染、不冒弹窗。
 */
(function () {
  'use strict';
  if (window.__virus115AdminLoaded) return;
  window.__virus115AdminLoaded = true;

  var style = document.createElement('style');
  style.textContent = [
    '.vir115a-sub{color:var(--sub);font-size:12.5px;line-height:1.7;margin:-6px 0 14px}',
    '.vir115a-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:12px 14px;background:var(--card);margin:10px 0;font-size:13px;line-height:1.7;word-break:break-word}',
    '.vir115a-note{color:var(--sub);font-size:12.5px;line-height:1.7;margin:8px 0}',
    '.vir115a-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}',
    '.vir115a-tag{display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border-radius:99px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}',
    '.vir115a-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}',
    '.vir115a-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}',
    '.vir115a-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}',
    '.vir115a-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:14px}',
    '.vir115a-stat{border:1px solid var(--line);border-radius:12px;padding:14px;background:var(--card);text-align:center}',
    '.vir115a-stat b{font-size:24px;display:block;line-height:1.2}',
    '.vir115a-stat span{font-size:12px;color:var(--sub)}',
    '.vir115a-stat.ok b{color:#1e9e4a}.vir115a-stat.warn b{color:#b25e00}.vir115a-stat.bad b{color:var(--red)}',
    '.vir115a-prog{height:8px;border-radius:99px;background:var(--line);overflow:hidden;margin:12px 0 6px;position:relative}',
    '.vir115a-prog i{position:absolute;top:0;left:-40%;width:40%;height:100%;background:#2F3440;border-radius:99px;animation:vir115aslide 1.1s ease-in-out infinite}',
    '@keyframes vir115aslide{0%{left:-40%}100%{left:100%}}',
    '.vir115a-path{color:var(--sub);font-size:12px;word-break:break-all}',
    '.vir115a-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px 14px;font-size:13px;margin:8px 0}',
    '.vir115a-kv span{color:var(--sub);font-size:12px;display:block}',
    '.vir115a-kv b{font-weight:600;word-break:break-all}'
  ].join('\n');
  document.head.appendChild(style);

  /* ---------- 工具（与 v114.js 同口径） ---------- */
  function $id(id) { return document.getElementById(id); }
  function escG(s) {
    if (typeof esc === 'function') return esc(s);
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function pick(r, keys, def) {
    for (var i = 0; i < keys.length; i++) {
      if (r && r[keys[i]] != null && r[keys[i]] !== '') return r[keys[i]];
    }
    return def === undefined ? '-' : def;
  }
  function fmtTG(ts) {
    if (ts == null || ts === '' || ts === 0) return '-';
    var v = ts;
    if (typeof v === 'number' && v > 0 && v < 1e11) v = v * 1000;
    if (typeof fmtT === 'function') return fmtT(v);
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN');
  }
  function fmtSize(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return '-';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function unwrap(d) {
    while (d && typeof d === 'object' && !Array.isArray(d) && d.code === 0 && 'data' in d) d = d.data;
    return d == null ? {} : d;
  }
  function listOf(d, keys) {
    if (Array.isArray(d)) return d;
    keys = keys || ['items', 'list', 'files', 'rows', 'records', 'data'];
    for (var i = 0; i < keys.length; i++) if (d && Array.isArray(d[keys[i]])) return d[keys[i]];
    return [];
  }
  function api(path, opts) {
    opts = opts || {};
    if (typeof afetch === 'function') return afetch(path, opts).then(unwrap);
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    return fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || (d.code !== undefined && d.code !== 0)) {
          throw new Error(d.msg || d.message || ('请求失败（HTTP ' + r.status + '）'));
        }
        return unwrap(d.data !== undefined ? d.data : d);
      });
    });
  }
  function errText(e, what) {
    var m = String((e && e.message) || e || '未知错误');
    if (/404|not found|cannot (get|post|put|delete)/i.test(m)) {
      return (what || '病毒查杀') + '的接口还没有上线（服务端未部署 v1.15.0 或路由未挂载），页面本身没问题；部署新版服务端后点「重试」即可。原始信息：' + m;
    }
    if (/403|权限|无权|forbidden|permission/i.test(m)) {
      return '当前账号没有这个操作的权限（' + m + '）。如需开通，请找站长在「角色 & 权限管理」里勾选安全模块，保存即生效。';
    }
    if (/failed to fetch|network|load failed/i.test(m)) {
      return '连不上服务器（网络中断或服务重启中），稍等片刻点「重试」。原始信息：' + m;
    }
    if (/登录已过期|401|unauthorized/i.test(m)) return '登录已过期，请重新登录后台后再打开。';
    return m;
  }
  function errBox(e, what, retryAct) {
    return '<div class="vir115a-err">' + escG(errText(e, what)) +
      '<div style="margin-top:8px"><button data-vir115a-act="' + retryAct + '">重试</button></div></div>';
  }
  function toastSafe(msg, type) {
    if (typeof toast === 'function') { try { toast(msg, type); } catch (e) {} }
  }
  function me() { return (typeof adminMe !== 'undefined' && adminMe) ? adminMe : null; }
  function isOwner() {
    if (typeof isOwnerAdmin === 'function') return !!isOwnerAdmin();
    var u = me();
    return !!(u && (u.is_owner === true || u.is_owner === 1 || u.is_owner === '1'));
  }

  /* ---------- 判定口径 ---------- */
  var VERDICTS = {
    safe: ['安全', 'green'], suspicious: ['可疑', 'orange'],
    malicious: ['恶意', 'red'], quarantined: ['已隔离', 'orange']
  };
  function verdictOf(it) {
    var v = String(pick(it, ['verdict', 'result', 'risk', 'level'], '')).toLowerCase();
    if (VERDICTS[v]) return v;
    if (v === 'clean' || v === 'ok' || v === 'normal') return 'safe';
    if (v === 'suspect' || v === 'warning' || v === 'risky') return 'suspicious';
    if (v === 'virus' || v === 'infected' || v === 'danger' || v === 'blocked') return 'malicious';
    if (it && (it.quarantined === true || it.quarantined === 1 ||
        String(it.status || '').toLowerCase() === 'quarantined')) return 'quarantined';
    return v || 'unknown';
  }
  function tagHtml(v) {
    var m = VERDICTS[v] || ['未判定', ''];
    return '<span class="vir115a-tag ' + m[1] + '">' + m[0] + '</span>';
  }
  function hitsText(it) {
    var h = it && it.hits;
    if (h == null) h = pick(it, ['hit', 'signatures', 'matched', 'reason', 'risk_type', 'riskType'], '');
    if (Array.isArray(h)) {
      return h.map(function (x) {
        if (x && typeof x === 'object') return pick(x, ['name', 'rule', 'signature', 'type', 'desc', 'description'], JSON.stringify(x));
        return String(x);
      }).filter(Boolean).join('、');
    }
    return String(h || '');
  }
  function uploaderOf(it) {
    var u = pick(it, ['uploader', 'owner', 'user', 'username', 'nickname', 'uploader_name', 'owner_name'], '');
    if (u && typeof u === 'object') {
      u = pick(u, ['nickname', 'username', 'name', 'id'], '');
    }
    var uid = pick(it, ['user_id', 'userId', 'owner_id', 'uploader_id'], '');
    if (u && uid && String(u) !== String(uid)) return u + '（ID ' + uid + '）';
    return u || (uid ? 'ID ' + uid : '-');
  }

  /* ---------- 页面状态 ---------- */
  var pageGen = 0;
  var state = { verdict: '', scanning: false, localRecords: [] };
  function alive(gen) { return gen === pageGen && !!$id('vir115aRoot'); }

  function statCard(label, val, cls) {
    return '<div class="vir115a-stat ' + (cls || '') + '"><b>' + escG(val) +
      '</b><span>' + escG(label) + '</span></div>';
  }
  function loadStats(gen) {
    var box = $id('vir115aStats'); if (!box) return;
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    api('/admin/api/virus/stats?_t=' + Date.now()).then(function (d) {
      if (!alive(gen)) return;
      d = d || {};
      var total = pick(d, ['totalFiles', 'total', 'scanned', 'fileCount', 'files'], '');
      var safe = pick(d, ['safe', 'safeCount'], '');
      var susp = pick(d, ['suspicious', 'suspiciousCount'], '');
      var mal = pick(d, ['malicious', 'maliciousCount'], '');
      var quar = pick(d, ['quarantined', 'quarantinedCount', 'quarantine'], '');
      var cards = '';
      if (total !== '') cards += statCard('文件总数', total);
      if (safe !== '') cards += statCard('安全', safe, 'ok');
      if (susp !== '') cards += statCard('可疑', susp, 'warn');
      if (mal !== '') cards += statCard('恶意', mal, 'bad');
      if (quar !== '') cards += statCard('已隔离', quar, 'warn');
      box.innerHTML = cards
        ? '<div class="vir115a-stats">' + cards + '</div>'
        : '<div class="vir115a-note">统计接口已返回，但没有可识别的统计字段，原始数据：' +
          escG(JSON.stringify(d).slice(0, 400)) + '</div>';
      renderRecords(gen, listOf(d, ['records', 'history', 'scans', 'scanRecords', 'logs']));
    }).catch(function (e) {
      if (!alive(gen)) return;
      box.innerHTML = errBox(e, '查杀统计', 'statsRetry');
      renderRecords(gen, null);
    });
  }

  function renderRecords(gen, records) {
    var box = $id('vir115aRecords'); if (!box || !alive(gen)) return;
    var all = state.localRecords.concat(records || []);
    if (!all.length) {
      box.innerHTML = '<div class="empty-tip">暂无查杀记录。点上方「一键全站查杀」后，记录会显示在这里。</div>';
      return;
    }
    box.innerHTML = '<div style="overflow-x:auto"><table style="width:100%"><thead><tr>' +
      '<th>时间</th><th>范围</th><th>扫描</th><th>安全</th><th>可疑</th><th>恶意</th><th>操作者</th>' +
      '</tr></thead><tbody>' + all.map(function (r) {
        return '<tr><td>' + escG(fmtTG(pick(r, ['createdAt', 'created_at', 'time', 'finishedAt', 'startedAt'], ''))) + '</td>' +
          '<td>' + escG(pick(r, ['scope', 'range', 'type'], '全站')) + '</td>' +
          '<td>' + escG(pick(r, ['scanned', 'total', 'totalFiles'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['safe', 'safeCount'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['suspicious', 'suspiciousCount'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['malicious', 'maliciousCount'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['operator', 'admin', 'by', 'username'], '-')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function loadFiles(gen) {
    var box = $id('vir115aFiles'); if (!box) return;
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    var q = state.verdict ? 'verdict=' + encodeURIComponent(state.verdict) + '&_t=' + Date.now()
      : '_t=' + Date.now();
    api('/admin/api/virus/files?' + q).then(function (d) {
      if (!alive(gen)) return;
      var items = listOf(d);
      if (!items.length) {
        box.innerHTML = '<div class="empty-tip">' +
          (state.verdict ? '这个判定分类下没有文件。' : '暂无文件记录。先点「一键全站查杀」扫描全站上传文件。') +
          '</div>';
        return;
      }
      box.innerHTML = '<div style="overflow-x:auto"><table style="width:100%"><thead><tr>' +
        '<th>文件</th><th>上传者</th><th>大小</th><th>上传时间</th><th>判定</th><th>风险类型 / 命中特征</th><th>处置</th>' +
        '</tr></thead><tbody>' + items.map(function (it) {
          var id = pick(it, ['id', 'file_id'], '');
          var name = pick(it, ['name', 'filename', 'file_name', 'original_name'], '未命名文件');
          var path = pick(it, ['path', 'file_path', 'url', 'stored_path'], '');
          var hits = hitsText(it);
          return '<tr><td><b>' + escG(name) + '</b>' +
            (path && path !== name ? '<div class="vir115a-path">' + escG(path) + '</div>' : '') + '</td>' +
            '<td>' + escG(uploaderOf(it)) + '</td>' +
            '<td>' + escG(fmtSize(pick(it, ['size', 'file_size', 'bytes'], ''))) + '</td>' +
            '<td>' + escG(fmtTG(pick(it, ['createdAt', 'created_at', 'uploadedAt', 'uploaded_at', 'time'], ''))) + '</td>' +
            '<td>' + tagHtml(verdictOf(it)) + '</td>' +
            '<td>' + escG(hits || '-') + '</td>' +
            '<td><button data-vir115a-act="dispose" data-id="' + escG(id) +
              '" data-name="' + escG(name) + '">处置</button></td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="vir115a-note">共 ' + items.length + ' 个文件。处置支持隔离（文件不可访问、可放行）、删除（不可恢复）、放行（恢复正常）。</div>';
    }).catch(function (e) {
      if (!alive(gen)) return;
      box.innerHTML = errBox(e, '风险文件列表', 'filesRetry');
    });
  }

  function loadSignatures(gen) {
    var box = $id('vir115aSig'); if (!box) return;
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    api('/admin/api/virus/signatures?_t=' + Date.now()).then(function (d) {
      if (!alive(gen)) return;
      d = d || {};
      var ver = pick(d, ['signatureVersion', 'version', 'sigVersion'], '-');
      var upd = pick(d, ['updatedAt', 'updated_at', 'updateTime'], '');
      var total = pick(d, ['totalSignatures', 'total', 'count'], '');
      var list = listOf(d, ['signatures', 'items', 'list', 'rules']);
      if (total === '' && list.length) total = list.length;
      var html = '<div class="vir115a-kv">' +
        '<div><span>特征库版本</span><b>' + escG(ver) + '</b></div>' +
        '<div><span>特征总数</span><b>' + escG(total === '' ? '-' : total) + '</b></div>' +
        '<div><span>更新时间</span><b>' + escG(fmtTG(upd)) + '</b></div></div>';
      if (list.length) {
        html += '<div style="overflow-x:auto;max-height:320px;overflow-y:auto"><table style="width:100%">' +
          '<thead><tr><th>特征名</th><th>类型</th><th>级别</th></tr></thead><tbody>' +
          list.slice(0, 200).map(function (s) {
            if (s && typeof s === 'object') {
              return '<tr><td>' + escG(pick(s, ['name', 'rule', 'signature', 'id'], '-')) + '</td>' +
                '<td>' + escG(pick(s, ['type', 'category', 'kind'], '-')) + '</td>' +
                '<td>' + escG(pick(s, ['level', 'severity', 'verdict'], '-')) + '</td></tr>';
            }
            return '<tr><td>' + escG(s) + '</td><td>-</td><td>-</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (list.length > 200 ? '<div class="vir115a-note">仅显示前 200 条，共 ' + list.length + ' 条。</div>' : '');
      }
      box.innerHTML = html;
    }).catch(function (e) {
      if (!alive(gen)) return;
      box.innerHTML = errBox(e, '特征库', 'sigRetry');
    });
  }


  /* (v1.15.1) 24 小时监控面板：自动查杀调度/巡检/风险数 */
  function loadMonitor(gen) {
    var box = $id('vir115aMonitor'); if (!box) return;
    api('/admin/api/virus/monitor?_t=' + Date.now()).then(function (d) {
      if (!alive(gen)) return;
      d = d || {};
      var sch = d.schedule || {}, sig = d.signature || {}, last = d.last_auto_scan || {};
      box.innerHTML = '<div class="vir115a-kv">' +
        '<div><span>每日自动全站查杀</span><b>' + (sch.daily_enabled ? '已开启 · 每天 ' + escG(sch.daily_time || '02:00') + '（北京时间）' : '已关闭') + '</b></div>' +
        '<div><span>下次自动查杀</span><b>' + escG(fmtTG(d.next_daily_at)) + '</b></div>' +
        '<div><span>上次每日查杀</span><b>' + escG(fmtTG(sch.last_daily_at)) + '</b></div>' +
        '<div><span>24 小时增量巡检</span><b>' + (sch.patrol_enabled ? '已开启 · 每 ' + escG(sch.patrol_interval_min || 15) + ' 分钟扫新文件' : '已关闭') + '</b></div>' +
        '<div><span>上次巡检</span><b>' + escG(fmtTG(sch.last_patrol_at)) + '</b></div>' +
        '<div><span>最近自动扫描</span><b>' + escG(last.scope ? (last.scope + ' · 共 ' + num(last.total) + ' · 恶意 ' + num(last.malicious) + ' · 可疑 ' + num(last.suspicious)) : '暂无') + '</b></div>' +
        '<div><span>风险文件</span><b>' + escG(num(d.risk_files)) + ' 个（已隔离 ' + escG(num(d.quarantined)) + '）</b></div>' +
        '<div><span>特征库版本</span><b>' + escG(sig.version || '-') + '</b></div></div>' +
        '<div class="vir115a-filters" style="margin:6px 0 0">' +
        '<button data-vir115a-act="runDaily">立即全站查杀</button>' +
        '<button data-vir115a-act="runPatrol">立即巡检新文件</button>' +
        '<button data-vir115a-act="toggleDaily">' + (sch.daily_enabled ? '关闭每日自动查杀' : '开启每日自动查杀') + '</button>' +
        '<button data-vir115a-act="togglePatrol">' + (sch.patrol_enabled ? '关闭增量巡检' : '开启增量巡检') + '</button></div>' +
        '<div class="vir115a-note">上传文件实时扫描；新文件由增量巡检兜底；每天凌晨自动全站查杀，恶意文件自动隔离并在异常中心告警。</div>';
      box.dataset.daily = sch.daily_enabled ? '1' : '0';
      box.dataset.patrol = sch.patrol_enabled ? '1' : '0';
    }).catch(function (e) {
      if (!alive(gen)) return;
      box.innerHTML = errBox(e, '监控面板', 'monitorRetry');
    });
  }
  function monitorAction(gen, act, el) {
    var box = $id('vir115aMonitor');
    var done = function (msg) { if (!alive(gen)) return; toastSafe(msg, 'ok'); refreshAll(gen); };
    var fail = function (e) { if (alive(gen)) toastSafe('操作失败：' + errText(e, '自动查杀'), 'err'); };
    if (el) el.disabled = true;
    if (act === 'runDaily') api('/admin/api/virus/run-daily', { method: 'POST', body: {} }).then(function () { done('全站查杀完成'); }).catch(fail);
    else if (act === 'runPatrol') api('/admin/api/virus/run-patrol', { method: 'POST', body: {} }).then(function (d) { done('巡检完成：扫了 ' + num(d && d.total) + ' 个新文件'); }).catch(fail);
    else if (act === 'toggleDaily') api('/admin/api/virus/schedule', { method: 'PUT', body: { daily_enabled: !(box && box.dataset.daily === '1') } }).then(function () { done('每日自动查杀设置已保存'); }).catch(fail);
    else if (act === 'togglePatrol') api('/admin/api/virus/schedule', { method: 'PUT', body: { patrol_enabled: !(box && box.dataset.patrol === '1') } }).then(function () { done('增量巡检设置已保存'); }).catch(fail);
  }

  function refreshAll(gen) {
    loadMonitor(gen); loadStats(gen); loadFiles(gen); loadSignatures(gen);
  }

  function runScanAll(gen) {
    if (state.scanning) return;
    state.scanning = true;
    var btn = $id('vir115aScanBtn'), prog = $id('vir115aProg'),
      elapsed = $id('vir115aElapsed'), out = $id('vir115aScanOut');
    if (btn) { btn.disabled = true; btn.textContent = '正在全站扫描…'; }
    if (prog) prog.style.display = '';
    if (out) out.innerHTML = '';
    var t0 = Date.now();
    var tick = setInterval(function () {
      if (!alive(gen)) { clearInterval(tick); return; }
      if (elapsed) elapsed.textContent = '正在用特征库逐个比对全站上传文件，已用时 ' +
        Math.max(1, Math.round((Date.now() - t0) / 1000)) + ' 秒…';
    }, 500);
    if (elapsed) elapsed.textContent = '正在用特征库逐个比对全站上传文件…';
    api('/admin/api/virus/scan-all', { method: 'POST', body: {} }).then(function (d) {
      clearInterval(tick);
      state.scanning = false;
      d = d || {};
      state.localRecords.unshift({
        createdAt: Date.now(), scope: '全站',
        scanned: pick(d, ['scanned', 'total', 'totalFiles'], '-'),
        safe: pick(d, ['safe', 'safeCount'], '-'),
        suspicious: pick(d, ['suspicious', 'suspiciousCount'], '-'),
        malicious: pick(d, ['malicious', 'maliciousCount'], '-'),
        operator: (me() && (me().nickname || me().username)) || '我'
      });
      if (!alive(gen)) return; /* 已切走：不渲染、不弹窗，记录留待下次进页 */
      if (out) {
        out.innerHTML = '<div class="vir115a-note" style="font-size:13.5px;color:inherit">扫描完成：共 ' +
          escG(pick(d, ['scanned', 'total', 'totalFiles'], '-')) + ' 个文件，安全 ' +
          escG(pick(d, ['safe', 'safeCount'], '-')) + '，可疑 ' +
          escG(pick(d, ['suspicious', 'suspiciousCount'], '-')) + '，恶意 ' +
          escG(pick(d, ['malicious', 'maliciousCount'], '-')) + '。</div>';
      }
      toastSafe('全站查杀完成', 'ok');
      refreshAll(gen);
    }).catch(function (e) {
      clearInterval(tick);
      state.scanning = false;
      if (!alive(gen)) return;
      if (out) out.innerHTML = errBox(e, '全站查杀', 'scanRetry');
    }).then(function () {
      if (!alive(gen)) return;
      var b = $id('vir115aScanBtn'), p = $id('vir115aProg'), el = $id('vir115aElapsed');
      if (b) { b.disabled = false; b.textContent = '一键全站查杀'; }
      if (p) p.style.display = 'none';
      if (el) el.textContent = '';
    });
  }

  function dispose(gen, id, name) {
    if (!id) { toastSafe('这个文件缺少编号，无法处置，请刷新列表后重试', 'err'); return; }
    var pickFn = (typeof window.aPick === 'function')
      ? window.aPick({
          title: '处置文件',
          msg: '「' + name + '」要怎么处置？点选后点「确定」。',
          options: [
            { value: 'quarantine', label: '隔离', sub: '文件立即不可访问，之后可放行恢复' },
            { value: 'release', label: '放行', sub: '恢复正常访问（误报时用）' },
            { value: 'delete', label: '删除', sub: '彻底删除文件，不可恢复', danger: true }
          ],
          okText: '确定'
        })
      : Promise.resolve(null);
    pickFn.then(function (action) {
      if (!action || !alive(gen)) return;
      var labels = { quarantine: '隔离', delete: '删除', release: '放行' };
      var confirmFn = (action === 'delete' && typeof window.aConfirm === 'function')
        ? window.aConfirm('确定彻底删除「' + name + '」吗？删除后不可恢复，聊天里引用它的地方也会失效。',
            { title: '删除文件', okText: '删除', danger: true })
        : Promise.resolve(true);
      return confirmFn.then(function (ok) {
        if (!ok || !alive(gen)) return;
        return api('/admin/api/virus/files/' + encodeURIComponent(id) + '/dispose',
          { method: 'POST', body: { action: action } }).then(function () {
          if (!alive(gen)) return;
          toastSafe('已' + labels[action] + '「' + name + '」', 'ok');
          loadStats(gen); loadFiles(gen);
        }).catch(function (e) {
          if (!alive(gen)) return;
          toastSafe('处置失败：' + errText(e, '处置文件'), 'err');
        });
      });
    });
  }

  function updateSignatures(gen, btn) {
    if (btn) { btn.disabled = true; btn.textContent = '更新中…'; }
    api('/admin/api/virus/signatures/update', { method: 'POST', body: {} }).then(function (d) {
      if (!alive(gen)) return;
      d = d || {};
      var ver = pick(d, ['signatureVersion', 'version'], '');
      toastSafe('特征库已更新' + (ver ? '到 ' + ver : ''), 'ok');
      loadSignatures(gen); loadStats(gen);
    }).catch(function (e) {
      if (!alive(gen)) return;
      toastSafe('更新失败：' + errText(e, '特征库更新'), 'err');
    }).then(function () {
      if (!alive(gen)) return;
      var b = $id('vir115aSigUpdate');
      if (b) { b.disabled = false; b.textContent = '一键更新特征库'; }
    });
  }

  function importSignatures(gen, file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onerror = function () {
      if (alive(gen)) toastSafe('读取特征包文件失败，请重新选择', 'err');
    };
    reader.onload = function () {
      if (!alive(gen)) return;
      var pack;
      try {
        pack = JSON.parse(String(reader.result || ''));
      } catch (e) {
        toastSafe('特征包不是有效的 JSON 文件：' + e.message, 'err');
        return;
      }
      var count = Array.isArray(pack) ? pack.length
        : listOf(pack, ['signatures', 'items', 'list', 'rules']).length;
      var ver = (pack && !Array.isArray(pack)) ? pick(pack, ['signatureVersion', 'version'], '') : '';
      var confirmFn = (typeof window.aConfirm === 'function')
        ? window.aConfirm('导入特征包「' + file.name + '」（' + fmtSize(file.size) +
            (count ? '，含 ' + count + ' 条特征' : '') + (ver ? '，版本 ' + ver : '') +
            '）？导入后特征库以新包为准。', { title: '导入特征包', okText: '导入' })
        : Promise.resolve(true);
      confirmFn.then(function (ok) {
        if (!ok || !alive(gen)) return;
        api('/admin/api/virus/signatures/import', { method: 'POST', body: { pack: pack } })
          .then(function (d) {
            if (!alive(gen)) return;
            d = d || {};
            var v2 = pick(d, ['signatureVersion', 'version'], ver);
            toastSafe('特征包导入成功' + (v2 ? '，当前版本 ' + v2 : ''), 'ok');
            loadSignatures(gen); loadStats(gen);
          }).catch(function (e) {
            if (!alive(gen)) return;
            toastSafe('导入失败：' + errText(e, '导入特征包'), 'err');
          });
      });
    };
    reader.readAsText(file);
  }

  function tabVirus115() {
    var c = $id('tabContent'); if (!c) return;
    var gen = ++pageGen;
    c.innerHTML = '<div id="vir115aRoot">' +
      '<h2 style="margin-bottom:6px">病毒查杀</h2>' +
      '<div class="vir115a-sub">用特征库扫描全站用户上传的文件（图片、文件、语音等），' +
        '可疑/恶意文件可隔离、删除或放行；特征库可一键更新或导入特征包。</div>' +
      '<div class="card"><h3>24 小时监控 · 自动查杀</h3><div id="vir115aMonitor"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>全站查杀</h3>' +
        '<div id="vir115aStats"><div class="empty-tip">加载中…</div></div>' +
        '<div class="vir115a-filters" style="margin:0">' +
          '<button class="primary" id="vir115aScanBtn" data-vir115a-act="scanAll">一键全站查杀</button>' +
          '<button data-vir115a-act="refreshAll">刷新</button></div>' +
        '<div class="vir115a-prog" id="vir115aProg" style="display:none"><i></i></div>' +
        '<div class="vir115a-note" id="vir115aElapsed"></div>' +
        '<div id="vir115aScanOut"></div></div>' +
      '<div class="card"><h3>文件列表</h3>' +
        '<div class="vir115a-filters">' +
          '<select id="vir115aVerdict">' +
            [['', '全部判定'], ['malicious', '恶意'], ['suspicious', '可疑'],
             ['quarantined', '已隔离'], ['safe', '安全']].map(function (o) {
              return '<option value="' + o[0] + '"' +
                (state.verdict === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') +
          '</select>' +
          '<button class="primary" data-vir115a-act="filter">筛选</button>' +
          '<button data-vir115a-act="filesRetry">刷新</button></div>' +
        '<div id="vir115aFiles"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>查杀记录</h3><div id="vir115aRecords">' +
        '<div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>特征库</h3>' +
        '<div id="vir115aSig"><div class="empty-tip">加载中…</div></div>' +
        '<div class="vir115a-filters" style="margin:10px 0 0">' +
          '<button class="primary" id="vir115aSigUpdate" data-vir115a-act="sigUpdate">一键更新特征库</button>' +
          '<button data-vir115a-act="sigImportPick">导入特征包（JSON）</button>' +
          '<input type="file" id="vir115aSigFile" accept=".json,application/json" hidden></div>' +
        '<div class="vir115a-note">特征包为 JSON 文件（特征数组或含 signatures/version 的对象），' +
          '选择后会先确认再提交导入。</div></div>' +
      '</div>';
    var fileInput = $id('vir115aSigFile');
    if (fileInput) {
      fileInput.onchange = function () {
        var f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        importSignatures(gen, f);
      };
    }
    refreshAll(gen);
  }

  /* ================= 注册：菜单注入 + switchTab 拦截 ================= */
  var ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 3l7 2.6V11c0 4.6-3 7.8-7 9.4C8 18.8 5 15.6 5 11V5.6z"/>' +
    '<path d="m9 11.6 2.1 2.1L15.4 9.4"/></svg>';
  /* tab: [分组, 名称, 渲染函数, 权限模块, 锚点tab（插在其后）] */
  var PAGES = {
    virus115: ['安全', '病毒查杀', tabVirus115, 'security', 'qrpay']
  };
  window.tabVirus115 = tabVirus115;
  window.__virus115Pages = Object.keys(PAGES);

  function openPage(tab) {
    var p = PAGES[tab]; if (!p) return;
    if (!isOwner() && Array.isArray(window.__myMenus37) &&
        window.__myMenus37.indexOf(tab) < 0) {
      document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tab === tab);
      });
      if (typeof window.deniedPage37 === 'function') return window.deniedPage37(tab);
    }
    document.querySelectorAll('.side button[data-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    var crumb = $id('crumb');
    if (crumb) {
      crumb.innerHTML = '<span class="cg">' + escG(p[0]) + '</span> <span class="cg">/</span> <b>' +
        escG(p[1]) + '</b>';
    }
    try { curTab = tab; } catch (e) { /* admin.js 未加载时忽略 */ }
    window.scrollTo(0, 0);
    try {
      var r = p[2]();
      if (r && r.catch) r.catch(function (e) { pageFail(tab, e); });
      return r;
    } catch (e) { pageFail(tab, e); }
  }
  function pageFail(tab, e) {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:12px">' + escG(PAGES[tab][1]) + '</h2>' +
      '<div class="vir115a-err">' + escG(errText(e, PAGES[tab][1])) +
      '<div style="margin-top:8px"><button data-vir115a-act="pageRetry">重试</button></div></div>';
  }
  function injectNav() {
    var nav = document.querySelector('.side');
    if (!nav) return false;
    Object.keys(PAGES).forEach(function (tab) {
      if (nav.querySelector('button[data-tab="' + tab + '"]')) return;
      var p = PAGES[tab];
      var b = document.createElement('button');
      b.dataset.tab = tab;
      b.id = 'nav-' + tab;
      b.innerHTML = ICON + escG(p[1]);
      b.onclick = function () { openPage(tab); };
      var anchor = nav.querySelector('button[data-tab="' + p[4] + '"]');
      if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
      else if (anchor) nav.appendChild(b);
      else {
        var who = nav.querySelector('.who');
        if (who) nav.insertBefore(b, who); else nav.appendChild(b);
      }
    });
    if (window.TAB_PERM) {
      Object.keys(PAGES).forEach(function (tab) { window.TAB_PERM[tab] = PAGES[tab][3]; });
    }
    if (typeof window.applyPermVisibility === 'function' && me()) {
      try { window.applyPermVisibility(); } catch (e) {}
    }
    return true;
  }
  function wrapSwitchTab() {
    if (window.__virus115Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__virus115Wrapped = true;
    window.switchTab = function (tab) {
      if (PAGES[tab]) return openPage(tab);
      return raw(tab);
    };
    return true;
  }
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-vir115a-act]') : null;
    if (!el) return;
    var gen = pageGen;
    var act = el.dataset.vir115aAct;
    if (act === 'scanAll' || act === 'scanRetry') runScanAll(gen);
    else if (act === 'refreshAll') refreshAll(gen);
    else if (act === 'statsRetry') loadStats(gen);
    else if (act === 'filesRetry') loadFiles(gen);
    else if (act === 'sigRetry') loadSignatures(gen);
    else if (act === 'filter') {
      state.verdict = ($id('vir115aVerdict') || {}).value || '';
      loadFiles(gen);
    } else if (act === 'dispose') dispose(gen, el.dataset.id, el.dataset.name || '该文件');
    else if (act === 'sigUpdate') updateSignatures(gen, el);
    else if (act === 'sigImportPick') { var fi = $id('vir115aSigFile'); if (fi) fi.click(); }
    else if (act === 'pageRetry') openPage('virus115');
    else if (act === 'monitorRetry') loadMonitor(gen);
    else if (['runDaily','runPatrol','toggleDaily','togglePatrol'].indexOf(act) >= 0) monitorAction(gen, act, el);
  });
  var tries = 0;
  (function boot() {
    var navOk = false, wrapOk = false;
    try { navOk = injectNav(); } catch (e) {}
    try { wrapOk = wrapSwitchTab(); } catch (e) {}
    if ((!navOk || !wrapOk) && tries++ < 40) setTimeout(boot, 250);
  })();
})();
