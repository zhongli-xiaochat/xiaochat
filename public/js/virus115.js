/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.15.0 用户端：病毒查杀（独立文件，index.html defer 挂载，
 * 排在 v114.js 之后、back-stack.js 之前；不进 bundle，模块隔离：
 * 本文件任何异常只影响查杀页，不拖垮启动链与其它模块）。
 * 入口：发现页（搜索栏下方「安全」分组）+「我」页（页脚链接上方），
 * 线条 SVG 盾牌图标、石墨黑深灰、无 emoji，与 wx-entry 列表统一。
 * 查杀页为全屏二级层：返回箭头 / X 关闭，返回键由 back-stack 逐级
 * 关闭（关闭按钮类名带 back 语义）；同一时间只开一层，不叠层；
 * 异步回调带代次守卫，页面已关闭时迟到结果不渲染、不冒弹窗。
 * 接口（后端子代理 A 实现，响应包 {code,msg,data}，经全站 api() 封装）：
 *   GET  /api/virus/status            特征库版本/更新时间/特征总数
 *   POST /api/virus/scan              扫描我上传的文件
 *   GET  /api/virus/my-files          我的文件判定列表
 *   POST /api/virus/my-files/:id/delete  删除风险文件
 * 接口未上线/失败时各区块独立显示真实错误 + 重试，不白屏。
 * ============================================================ */
(function () {
  'use strict';
  if (window.__virus115Loaded) return;
  window.__virus115Loaded = true;

  /* ---------- 样式（自包含，不依赖新 CSS 文件，防旧缓存缺样式） ---------- */
  var style = document.createElement('style');
  style.textContent = [
    '.vir115-entry-sub{display:block;font-size:12px;color:var(--muted,#8a8f98);margin-top:2px;font-weight:400}',
    '.vir115-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:#d92d20;color:#fff;font-size:11px;font-weight:700;flex:none}',
    '.vir115-page{position:fixed;inset:0;z-index:60000;background:var(--page,#f5f6f8);color:var(--text,#1d1d1f);display:flex;flex-direction:column}',
    '.vir115-page *{box-sizing:border-box}',
    '.vir115-head{display:flex;align-items:center;gap:6px;padding:calc(8px + env(safe-area-inset-top)) 12px 8px;background:var(--card,#fff);border-bottom:1px solid var(--border,#e8e8ed)}',
    '.vir115-head b{font-size:17px;flex:1}',
    '.vir115-back,.vir115-close{width:40px;height:40px;border:none;background:none;color:var(--text,#1d1d1f);display:flex;align-items:center;justify-content:center;border-radius:10px;flex:none;cursor:pointer}',
    '.vir115-body{flex:1;overflow-y:auto;padding:14px 14px calc(24px + env(safe-area-inset-bottom));-webkit-overflow-scrolling:touch}',
    '.vir115-banner{display:flex;gap:12px;align-items:center;background:#2F3440;color:#fff;border-radius:16px;padding:16px;margin-bottom:14px}',
    '.vir115-banner .vir115-ic{color:#fff;display:flex;flex:none}',
    '.vir115-banner b{font-size:16px;display:block}',
    '.vir115-banner span{font-size:12.5px;opacity:.82;line-height:1.6;display:block;margin-top:3px;word-break:break-all}',
    '.vir115-btn{height:48px;border:none;border-radius:13px;background:#2F3440;color:#fff;font-size:16px;font-weight:700;width:100%;cursor:pointer}',
    '.vir115-btn:disabled{opacity:.42;cursor:default}',
    '.vir115-btn.line{background:var(--card,#fff);color:var(--text,#1d1d1f);border:1px solid var(--border,#dcdfe5);height:42px;font-size:14px}',
    '.vir115-prog{height:8px;border-radius:99px;background:var(--border,#e4e7ec);overflow:hidden;margin:12px 0 6px;position:relative}',
    '.vir115-prog i{position:absolute;top:0;left:-40%;width:40%;height:100%;background:#2F3440;border-radius:99px;animation:vir115slide 1.1s ease-in-out infinite}',
    '@keyframes vir115slide{0%{left:-40%}100%{left:100%}}',
    '.vir115-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0}',
    '.vir115-stat{background:var(--card,#fff);border:1px solid var(--border,#e8e8ed);border-radius:14px;padding:12px 4px;text-align:center}',
    '.vir115-stat b{font-size:20px;display:block;line-height:1.2}',
    '.vir115-stat span{font-size:12px;color:var(--muted,#8a8f98)}',
    '.vir115-stat.ok b{color:#1f9d55}.vir115-stat.warn b{color:#b25e00}.vir115-stat.bad b{color:#d92d20}',
    '.vir115-sec{font-size:13px;font-weight:700;color:var(--muted,#8a8f98);margin:16px 4px 8px;display:flex;align-items:center;gap:8px}',
    '.vir115-chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px}',
    '.vir115-chip{border:1px solid var(--border,#dcdfe5);background:var(--card,#fff);color:var(--text,#1d1d1f);border-radius:99px;padding:6px 14px;font-size:13px;cursor:pointer}',
    '.vir115-chip.on{background:#2F3440;color:#fff;border-color:#2F3440;font-weight:700}',
    '.vir115-card{background:var(--card,#fff);border:1px solid var(--border,#e8e8ed);border-radius:16px;padding:6px 14px;margin-bottom:12px}',
    '.vir115-file{display:flex;gap:10px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--border,#eef0f3)}',
    '.vir115-file:last-child{border-bottom:none}',
    '.vir115-file-main{flex:1;min-width:0}',
    '.vir115-file-main b{font-size:14.5px;display:block;font-weight:600;word-break:break-all;line-height:1.45}',
    '.vir115-file-main span{font-size:12px;color:var(--muted,#8a8f98);display:block;margin-top:3px;line-height:1.55;word-break:break-all}',
    '.vir115-tag{font-size:11px;padding:2px 8px;border-radius:99px;background:var(--page,#eef0f3);color:var(--muted,#6e6e73);flex:none;font-weight:600;white-space:nowrap}',
    '.vir115-tag.ok{background:#e5f6ec;color:#146c3c}',
    '.vir115-tag.warn{background:#fff4e0;color:#b25e00}',
    '.vir115-tag.bad{background:#fdecea;color:#b42318}',
    '.vir115-del{flex:none;border:1px solid rgba(217,45,32,.4);background:none;color:#d92d20;border-radius:9px;padding:6px 12px;font-size:13px;font-weight:600;cursor:pointer}',
    '.vir115-del:disabled{opacity:.42}',
    '.vir115-empty{text-align:center;color:var(--muted,#8a8f98);font-size:13.5px;line-height:1.8;padding:28px 16px}',
    '.vir115-err{border:1px solid rgba(217,45,32,.35);border-radius:12px;padding:12px 14px;background:var(--card,#fff);margin:10px 0;font-size:13px;line-height:1.7;word-break:break-all}',
    '.vir115-err button{margin-top:8px;border:1px solid var(--border,#dcdfe5);background:var(--card,#fff);color:var(--text,#1d1d1f);border-radius:9px;padding:6px 16px;font-size:13px;cursor:pointer}',
    '.vir115-status{font-size:13px;line-height:1.7;padding:10px 12px;border-radius:11px;background:var(--page,#f0f1f4);margin:10px 0;word-break:break-all}',
    '.vir115-status.ok{background:#e5f6ec;color:#146c3c}',
    '.vir115-status.err{background:#fdecea;color:#b42318}',
    '.vir115-note{font-size:12.5px;color:var(--muted,#8a8f98);line-height:1.7;padding:8px 2px}'
  ].join('\n');
  document.head.appendChild(style);

  /* ---------- 工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function pick(r, keys, def) {
    for (var i = 0; i < keys.length; i++) {
      if (r && r[keys[i]] != null && r[keys[i]] !== '') return r[keys[i]];
    }
    return def === undefined ? '' : def;
  }
  function fmtSize(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return '-';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtTime(ts) {
    if (ts == null || ts === '' || ts === 0) return '-';
    var v = ts;
    if (typeof v === 'number' && v > 0 && v < 1e11) v = v * 1000;
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(ts);
    function p(x) { return (x < 10 ? '0' : '') + x; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function shieldIcon(size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3l7 2.6V11c0 4.6-3 7.8-7 9.4C8 18.8 5 15.6 5 11V5.6z"/>' +
      '<path d="m9 11.6 2.1 2.1L15.4 9.4"/></svg>';
  }
  function toastSafe(msg) {
    if (typeof window.toast === 'function') { try { window.toast(msg); } catch (e) {} }
  }

  /* 请求：走全站 api()（带登录态/刷新令牌/超时），统一剥 {code,msg,data}；
     api 不存在时 fetch 兜底。错误原样抛出，页面显示真实原因。 */
  function unwrap(d) {
    if (d && typeof d === 'object' && 'code' in d && 'data' in d) return d.data;
    return d;
  }
  function api2(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts).then(unwrap);
    var tok = '';
    try { tok = localStorage.getItem('xc_token') || ''; } catch (e) {}
    var headers = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = 'Bearer ' + tok;
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || (d && d.code && d.code !== 0)) {
          var e = new Error((d && (d.msg || d.message)) || ('请求失败（HTTP ' + r.status + '）'));
          e.status = r.status; throw e;
        }
        return unwrap(d);
      });
    });
  }
  function errText(e, what) {
    var m = String((e && e.message) || e || '未知错误');
    var st = e && e.status;
    if (st === 404 || /404|not found|cannot (get|post)/i.test(m)) {
      return (what || '病毒查杀') + '接口还没有上线（服务端未部署新版或路由未挂载），页面本身没问题；部署后点「重试」即可。原始信息：' + m;
    }
    if (/登录已过期|401|unauthorized/i.test(m)) return '登录已过期，请重新登录后再打开病毒查杀。';
    if (/failed to fetch|network|load failed/i.test(m)) {
      return '连不上服务器（网络中断或服务重启中），稍等片刻点「重试」。原始信息：' + m;
    }
    if (/超时|timeout/i.test(m)) return '请求超时，文件较多时扫描需要更久，稍后点「重试」查看结果。原始信息：' + m;
    return m;
  }

  /* ---------- 判定口径 ---------- */
  var VERDICTS = {
    safe: { label: '安全', cls: 'ok' },
    suspicious: { label: '可疑', cls: 'warn' },
    malicious: { label: '恶意', cls: 'bad' },
    quarantined: { label: '已隔离', cls: 'warn' }
  };
  function verdictOf(it) {
    var v = String(pick(it, ['verdict', 'result', 'risk', 'level'], '')).toLowerCase();
    if (VERDICTS[v]) return v;
    if (v === 'clean' || v === 'ok' || v === 'normal') return 'safe';
    if (v === 'suspect' || v === 'warning' || v === 'risky') return 'suspicious';
    if (v === 'virus' || v === 'infected' || v === 'danger' || v === 'blocked') return 'malicious';
    if (it && (it.quarantined === true || it.quarantined === 1)) return 'quarantined';
    return v || 'unknown';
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
  function itemsOf(d) {
    if (Array.isArray(d)) return d;
    var keys = ['items', 'list', 'files', 'rows', 'records'];
    for (var i = 0; i < keys.length; i++) if (d && Array.isArray(d[keys[i]])) return d[keys[i]];
    return [];
  }

  /* ---------- 查杀页 ---------- */
  var pageGen = 0;          /* 代次守卫：开/关页都递增，迟到回调作废 */
  var state = { items: [], filter: 'all', scanning: false, loaded: false, summary: null };

  function alive(gen) { return gen === pageGen && !!$('virus115Page'); }

  function summaryOf(d, items) {
    var s = {
      scanned: num(pick(d, ['scanned', 'total', 'totalFiles', 'count'], NaN)),
      safe: num(pick(d, ['safe', 'safeCount'], NaN)),
      suspicious: num(pick(d, ['suspicious', 'suspiciousCount'], NaN)),
      malicious: num(pick(d, ['malicious', 'maliciousCount'], NaN))
    };
    /* 服务端没给统计时按列表真实计数，不编数字 */
    if (!isFinite(s.scanned)) s.scanned = items.length;
    ['safe', 'suspicious', 'malicious'].forEach(function (k) {
      if (!isFinite(s[k])) s[k] = items.filter(function (it) { return verdictOf(it) === k; }).length;
    });
    return s;
  }

  function renderStats() {
    var box = $('vir115Stats'); if (!box) return;
    var s = state.summary;
    if (!s) { box.innerHTML = ''; return; }
    box.innerHTML =
      '<div class="vir115-stat"><b>' + s.scanned + '</b><span>已扫描</span></div>' +
      '<div class="vir115-stat ok"><b>' + s.safe + '</b><span>安全</span></div>' +
      '<div class="vir115-stat warn"><b>' + s.suspicious + '</b><span>可疑</span></div>' +
      '<div class="vir115-stat bad"><b>' + s.malicious + '</b><span>恶意</span></div>';
  }

  function renderList() {
    var box = $('vir115List'); if (!box) return;
    var items = state.items.filter(function (it) {
      return state.filter === 'all' || verdictOf(it) === state.filter;
    });
    if (!state.loaded) { box.innerHTML = '<div class="vir115-empty">正在加载我的文件…</div>'; return; }
    if (!items.length) {
      box.innerHTML = '<div class="vir115-empty">' +
        (state.filter === 'all'
          ? '还没有可查杀的文件。<br>你在小聊里上传的图片、文件、语音等会出现在这里，点上方「一键查杀」即可扫描。'
          : '这个分类下没有文件。') + '</div>';
      return;
    }
    box.innerHTML = '<div class="vir115-card">' + items.map(function (it) {
      var v = verdictOf(it);
      var meta = VERDICTS[v] || { label: '未判定', cls: '' };
      var hits = hitsText(it);
      var name = pick(it, ['name', 'filename', 'file_name', 'original_name', 'path'], '未命名文件');
      var size = pick(it, ['size', 'file_size', 'bytes'], '');
      var time = pick(it, ['createdAt', 'created_at', 'uploadedAt', 'uploaded_at', 'time'], '');
      var risk = (v === 'suspicious' || v === 'malicious');
      return '<div class="vir115-file" data-vir-id="' + esc(pick(it, ['id', 'file_id'], '')) + '">' +
        '<div class="vir115-file-main"><b>' + esc(name) + '</b>' +
        '<span>' + esc(fmtSize(size)) + ' · ' + esc(fmtTime(time)) +
        (hits ? '<br>命中特征：' + esc(hits) : '') + '</span></div>' +
        '<span class="vir115-tag ' + meta.cls + '">' + meta.label + '</span>' +
        (risk ? '<button type="button" class="vir115-del" data-vir-del="' +
          esc(pick(it, ['id', 'file_id'], '')) + '">删除</button>' : '') +
        '</div>';
    }).join('') + '</div>';
  }

  function setStatus(msg, kind) {
    var box = $('vir115Status'); if (!box) return;
    box.className = 'vir115-status' + (kind ? ' ' + kind : '');
    box.textContent = msg || '';
    box.style.display = msg ? '' : 'none';
  }

  function loadStatus(gen) {
    var box = $('vir115Sig'); if (!box) return;
    box.innerHTML = '特征库：加载中…';
    api2('/api/virus/status').then(function (d) {
      if (!alive(gen)) return;
      d = d || {};
      var ver = pick(d, ['signature_version', 'signatureVersion', 'version', 'sigVersion'], '-'); // (v1.15.2) 后端 snake_case
      var upd = pick(d, ['signatures_updated_at', 'updatedAt', 'updated_at', 'updateTime'], '');
      var total = (function(){ var c = d && d.signature_counts; if (c && typeof c === 'object') return Object.values(c).reduce(function(a,b){return a+(Number(b)||0);},0); return pick(d, ['totalSignatures', 'total', 'count', 'signatures'], ''); })(); // (v1.15.2)
      box.innerHTML = '特征库版本 ' + esc(ver) +
        (total !== '' ? ' · 共 ' + esc(total) + ' 条特征' : '') +
        (upd ? '<br>更新时间 ' + esc(fmtTime(upd)) : '');
    }).catch(function (e) {
      if (!alive(gen)) return;
      box.innerHTML = '特征库状态获取失败：' + esc(errText(e, '特征库')) +
        '<br><button type="button" class="vir115-chip" id="vir115SigRetry" style="margin-top:8px">重试</button>';
      var b = $('vir115SigRetry');
      if (b) b.onclick = function () { loadStatus(gen); };
    });
  }

  function loadFiles(gen) {
    state.loaded = false; renderList();
    api2('/api/virus/my-files').then(function (d) {
      if (!alive(gen)) return;
      state.items = itemsOf(d);
      state.loaded = true;
      if (!state.summary) state.summary = summaryOf(d || {}, state.items);
      renderStats(); renderList(); syncBadge();
    }).catch(function (e) {
      if (!alive(gen)) return;
      state.loaded = true;
      var box = $('vir115List');
      if (box) {
        box.innerHTML = '<div class="vir115-err">' + esc(errText(e, '我的文件列表')) +
          '<br><button type="button" id="vir115ListRetry">重试</button></div>';
        var b = $('vir115ListRetry');
        if (b) b.onclick = function () { loadFiles(gen); };
      }
    });
  }

  function runScan(gen) {
    if (state.scanning) return;
    state.scanning = true;
    var btn = $('vir115ScanBtn'), prog = $('vir115Prog'), elapsed = $('vir115Elapsed');
    if (btn) { btn.disabled = true; btn.textContent = '正在扫描…'; }
    if (prog) prog.style.display = '';
    var t0 = Date.now();
    var tick = setInterval(function () {
      if (!alive(gen)) { clearInterval(tick); return; }
      if (elapsed) elapsed.textContent = '正在用特征库逐个比对你上传的文件，已用时 ' +
        Math.max(1, Math.round((Date.now() - t0) / 1000)) + ' 秒…';
    }, 500);
    if (elapsed) elapsed.textContent = '正在用特征库逐个比对你上传的文件…';
    setStatus('');
    api2('/api/virus/scan', { method: 'POST', body: {}, timeout: 180000 }).then(function (d) {
      clearInterval(tick);
      state.scanning = false;
      if (!alive(gen)) return; /* 已关页：不渲染、不弹窗 */
      d = d || {};
      var items = itemsOf(d);
      if (items.length || d.items) state.items = items;
      state.loaded = true;
      state.summary = summaryOf(d, state.items);
      renderStats(); renderList(); syncBadge();
      var bad = state.summary.malicious, warn = state.summary.suspicious;
      if (bad > 0) setStatus('扫描完成：发现 ' + bad + ' 个恶意文件' +
        (warn ? '、' + warn + ' 个可疑文件' : '') + '，建议立即删除风险文件。', 'err');
      else if (warn > 0) setStatus('扫描完成：没有恶意文件，有 ' + warn + ' 个可疑文件，请核对后决定是否删除。', '');
      else setStatus('扫描完成：共扫描 ' + state.summary.scanned + ' 个文件，全部安全。', 'ok');
      loadStatus(gen);
    }).catch(function (e) {
      clearInterval(tick);
      state.scanning = false;
      if (!alive(gen)) return;
      setStatus('扫描失败：' + errText(e, '病毒查杀'), 'err');
    }).then(function () {
      if (!alive(gen)) return;
      var b = $('vir115ScanBtn'), p = $('vir115Prog'), el = $('vir115Elapsed');
      if (b) { b.disabled = false; b.textContent = '一键查杀'; }
      if (p) p.style.display = 'none';
      if (el) el.textContent = '';
    });
  }

  function deleteFile(gen, id, btn) {
    if (!id) { setStatus('这个文件缺少编号，无法删除，请刷新列表后重试。', 'err'); return; }
    var it = state.items.filter(function (x) {
      return String(pick(x, ['id', 'file_id'], '')) === String(id);
    })[0] || {};
    var name = pick(it, ['name', 'filename', 'file_name', 'path'], '该文件');
    var confirmFn = (typeof window.uiConfirm === 'function')
      ? window.uiConfirm('确定删除「' + name + '」吗？删除后不可恢复，聊天里引用它的地方也会失效。',
          { title: '删除风险文件', okText: '删除', danger: true })
      : Promise.resolve(true);
    confirmFn.then(function (ok) {
      if (!ok || !alive(gen)) return;
      if (btn) { btn.disabled = true; btn.textContent = '删除中…'; }
      api2('/api/virus/my-files/' + encodeURIComponent(id) + '/delete',
        { method: 'POST', body: {} }).then(function () {
        state.items = state.items.filter(function (x) {
          return String(pick(x, ['id', 'file_id'], '')) !== String(id);
        });
        if (state.summary) state.summary = summaryOf({}, state.items);
        if (!alive(gen)) return;
        renderStats(); renderList(); syncBadge();
        setStatus('已删除「' + name + '」。', 'ok');
        toastSafe('已删除风险文件');
      }).catch(function (e) {
        if (!alive(gen)) return;
        if (btn) { btn.disabled = false; btn.textContent = '删除'; }
        setStatus('删除失败：' + errText(e, '删除文件'), 'err');
      });
    });
  }

  function openVirusPage() {
    closeVirusPage();
    var gen = ++pageGen;
    state.filter = 'all'; state.summary = null; state.loaded = false; state.items = [];
    var el = document.createElement('div');
    el.className = 'vir115-page'; el.id = 'virus115Page';
    el.innerHTML =
      '<div class="vir115-head">' +
        '<button type="button" class="vir115-back" aria-label="返回" title="返回">' +
          '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 5.5-6 6.5 6 6.5"/></svg></button>' +
        '<b>病毒查杀</b>' +
        '<button type="button" class="vir115-close" aria-label="关闭" title="关闭">' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></button>' +
      '</div>' +
      '<div class="vir115-body">' +
        '<div class="vir115-banner"><span class="vir115-ic">' + shieldIcon(34) + '</span>' +
          '<span style="flex:1;min-width:0"><b>查杀我上传的文件</b>' +
          '<span id="vir115Sig">特征库：加载中…</span></span></div>' +
        '<button type="button" class="vir115-btn" id="vir115ScanBtn">一键查杀</button>' +
        '<div class="vir115-prog" id="vir115Prog" style="display:none"><i></i></div>' +
        '<div class="vir115-note" id="vir115Elapsed"></div>' +
        '<div class="vir115-status" id="vir115Status" style="display:none"></div>' +
        '<div class="vir115-stats" id="vir115Stats"></div>' +
        '<div class="vir115-sec">我的文件</div>' +
        '<div class="vir115-chips" id="vir115Chips">' +
          [['all', '全部'], ['safe', '安全'], ['suspicious', '可疑'], ['malicious', '恶意']].map(function (o) {
            return '<button type="button" class="vir115-chip' + (o[0] === 'all' ? ' on' : '') +
              '" data-vir-filter="' + o[0] + '">' + o[1] + '</button>';
          }).join('') +
        '</div>' +
        '<div id="vir115List"><div class="vir115-empty">正在加载我的文件…</div></div>' +
        '<div class="vir115-note">查杀范围是你账号上传到小聊的文件（图片、文件、语音等），' +
          '用服务端特征库逐个比对；判定为可疑/恶意的文件可在此直接删除。' +
          '手机本地文件不在查杀范围内。</div>' +
      '</div>';
    document.body.appendChild(el);
    el.querySelector('.vir115-back').onclick = closeVirusPage;
    el.querySelector('.vir115-close').onclick = closeVirusPage;
    $('vir115ScanBtn').onclick = function () { runScan(gen); };
    el.addEventListener('click', function (e) {
      var chip = e.target.closest ? e.target.closest('[data-vir-filter]') : null;
      if (chip) {
        state.filter = chip.dataset.virFilter;
        el.querySelectorAll('[data-vir-filter]').forEach(function (c) {
          c.classList.toggle('on', c === chip);
        });
        renderList();
        return;
      }
      var del = e.target.closest ? e.target.closest('[data-vir-del]') : null;
      if (del) deleteFile(gen, del.dataset.virDel, del);
    });
    loadStatus(gen);
    loadFiles(gen);
  }
  function closeVirusPage() {
    pageGen++;
    state.scanning = false;
    var el = $('virus115Page');
    if (el) el.remove();
  }
  window.openVirus115 = openVirusPage;
  window.closeVirus115 = closeVirusPage;

  /* ---------- 入口注入：发现页 +「我」页 ---------- */
  function entryHtml(id) {
    return '<div class="wx-entry" id="' + id + '" role="button" tabindex="0">' +
      '<span class="wx-ico">' + shieldIcon(19) + '</span>' +
      '<span style="flex:1">病毒查杀' +
      '<span class="vir115-entry-sub">扫描我上传的文件 · 特征库查杀</span></span>' +
      '<span class="vir115-badge" data-vir-badge style="display:none"></span><i>›</i></div>';
  }
  function bindEntry(el) {
    if (!el || el.__vir115Bound) return;
    el.__vir115Bound = true;
    el.onclick = function () { openVirusPage(); };
    el.onkeydown = function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openVirusPage(); }
    };
  }
  function syncBadge() {
    var n = state.items.filter(function (it) { return verdictOf(it) === 'malicious'; }).length;
    document.querySelectorAll('[data-vir-badge]').forEach(function (b) {
      b.textContent = n > 99 ? '99+' : String(n);
      b.style.display = n > 0 ? '' : 'none';
    });
  }
  function injectEntries() {
    var discover = $('pageWxdiscover');
    if (discover && !$('virus115DiscEntry')) {
      var wrap = document.createElement('div');
      wrap.innerHTML = '<div class="wx-glabel">安全</div>' +
        '<div class="wx-group">' + entryHtml('virus115DiscEntry') + '</div>';
      var anchor = discover.querySelector('.disc22-search');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(wrap, anchor.nextSibling);
      else discover.appendChild(wrap);
      bindEntry(wrap.querySelector('#virus115DiscEntry'));
    } else if (discover) {
      bindEntry($('virus115DiscEntry'));
    }
    var me = $('pageSettings');
    if (me && !$('virus115MeEntry')) {
      var wrap2 = document.createElement('div');
      wrap2.innerHTML = '<div class="wx-glabel">安全</div>' +
        '<div class="wx-group">' + entryHtml('virus115MeEntry') + '</div>';
      var foot = me.querySelector('.set-foot-links');
      var v114me = $('v114MeGroup');
      if (v114me && v114me.parentNode) v114me.parentNode.insertBefore(wrap2, v114me);
      else if (foot && foot.parentNode) foot.parentNode.insertBefore(wrap2, foot);
      else me.appendChild(wrap2);
      bindEntry(wrap2.querySelector('#virus115MeEntry'));
    } else if (me) {
      bindEntry($('virus115MeEntry'));
    }
    return !!($('virus115DiscEntry') && $('virus115MeEntry'));
  }
  var injectTries = 0;
  function boot() {
    try { injectEntries(); } catch (e) { /* 入口注入失败不影响主界面，interval 重试 */ }
    var iv = setInterval(function () {
      var done = false;
      try { done = injectEntries(); } catch (e) {}
      if ((done && ++injectTries > 3) || ++injectTries > 120) clearInterval(iv);
    }, 700);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
