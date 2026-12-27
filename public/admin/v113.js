/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.13.0) 后台前端：人脸图片管理 / 设备与登录管理 / 加速引擎配置 /
 * 保活与推送管理 / 风控冷却配置 / v113 审计日志。
 *
 * 注册机制（与 face28.js / ops4.js 同口径，不依赖改 admin.js）：
 * - 自行向侧栏 .side 注入 6 个导航按钮（线条 SVG 图标，分组见 PAGES）；
 * - 拦截 window.switchTab 自注册页签（站长恒放行；普通管理员若服务端
 *   可见菜单清单 __myMenus37 已下发且不含本页，走 deniedPage37 权限不足页）；
 * - 同时挂 window.tabV113*，便于日后并入 admin.js 分发表；
 * - 运行时补登记 window.TAB_PERM（供 applyPermVisibility / 权限不足页文案用）。
 * 挂载：父级把本文件加入 admin-perf.js 的 MODULES 懒加载清单（建议排在
 * ops4.js 之后、mobile.js 之前，手机宫格才能收录新入口），或在 index.html
 * 以 defer 排在 admin.js 之后。不要排在 admin.js 之前（要用 afetch 等全局）。
 *
 * 接口约定（基址 /admin/api/v113，响应 {code:0,data} 或字段平铺均可，
 * 列表字段 list/items/rows、总数 total 均可；afetch 已解包一层，本文件再兜底）：
 * 人脸：GET face/users?q&page&size；GET face/users/:id/photos；
 *   GET face/users/:id/photos/:photoId/ticket -> {url}（单图临时凭证，
 *   返回的 url 须可直接作 <img src> 加载；photos 里也可直接带 ticket_url/url）；
 *   DELETE face/users/:id/photos/:photoId；DELETE face/users/:id/photos（一键清空）；
 *   GET/PUT face/config；GET face/report?days；GET face/logs；
 *   GET/POST face/blacklist；DELETE face/blacklist/:userId。
 * 设备：GET device/list；GET device/stats；GET device/:id；
 *   POST device/:id/block、POST device/:id/unblock；
 *   GET device/ip-locations；GET login-history；
 *   导出 GET device/export.csv、device/ip-locations/export.csv、login-history/export.csv。
 * 加速：GET/PUT accel/config；POST accel/publish；GET accel/metrics；
 *   GET accel/alerts；GET accel/deliveries。
 * 保活：GET/PUT keepalive/config；POST keepalive/test-push；GET keepalive/stats。
 * 冷却：GET/PUT cooldown/config；GET cooldown/records；
 *   POST cooldown/records/:id/release。
 * 审计：GET audit；GET audit/export.csv。
 * 接口不存在/报错时各区块独立给人话提示 + 重试，不整页白屏。
 * 权限 UI：站长恒全量；低权限（无对应模块权限/扩展位）只看状态——
 * 人脸原图不渲染图片与删除按钮、配置开关禁用并明示只读，最终以后端校验为准。
 */
(function () {
  'use strict';
  if (window.__v113Loaded) return;
  window.__v113Loaded = true;
  var B = '/admin/api/v113';

  /* ---------- 样式（沿用后台扁平卡片/表格规格，类名前缀 v113- 防冲突） ---------- */
  var style = document.createElement('style');
  style.textContent = [
    '.v113-sub{color:var(--sub);font-size:12.5px;line-height:1.7;margin:-6px 0 14px}',
    '.v113-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:13px 15px;background:var(--card);margin-bottom:14px;font-size:13px;line-height:1.7;word-break:break-word}',
    '.v113-note{border:1px solid rgba(255,159,10,.45);border-radius:10px;padding:11px 14px;background:var(--card);margin-bottom:14px;font-size:13px;line-height:1.7}',
    '.v113-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}',
    '.v113-filters .grow{flex:1;min-width:140px}',
    '.v113-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}',
    '.v113-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}',
    '.v113-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}',
    '.v113-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}',
    '.v113-tag.blue{color:var(--blue);border-color:rgba(0,113,227,.35)}',
    '.v113-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}',
    '.v113-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;padding-bottom:84px}',
    '#v113FacePhotos{scroll-margin-top:72px}',
    '.v113-zoom{z-index:200000 !important}',
    '.v113-photo{border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--card)}',
    '.v113-photo .ph{width:100%;aspect-ratio:3/4;border-radius:8px;background:var(--page);border:1px solid var(--line2);display:flex;align-items:center;justify-content:center;color:var(--weak);font-size:12px;text-align:center;padding:8px;box-sizing:border-box;overflow:hidden}',
    '.v113-photo img{width:100%;height:100%;object-fit:cover;display:block;cursor:zoom-in}',
    '.v113-bar{display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0}',
    '.v113-bar .nm{width:120px;flex:none;word-break:break-all}',
    '.v113-bar .track{flex:1;height:8px;background:var(--page);border-radius:4px;overflow:hidden}',
    '.v113-bar .fill{height:100%;background:var(--blue);border-radius:4px}',
    '.v113-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px 16px;font-size:13px}',
    '.v113-kv span{color:var(--sub);font-size:12px;display:block}',
    '.v113-kv b{font-weight:600;word-break:break-all}',
    '.v113-mask{position:fixed;inset:0;background:rgba(20,24,32,.5);z-index:1400;display:flex;align-items:flex-end;justify-content:center}',
    '@media(min-width:768px){.v113-mask{align-items:center}}',
    '.v113-sheet{background:var(--card,#fff);color:var(--text);width:100%;max-width:640px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px;box-sizing:border-box}',
    '@media(min-width:768px){.v113-sheet{border-radius:16px}}',
    '.v113-sheet h3{margin:0 0 10px;font-size:16px}',
    '.v113-zoom{position:fixed;inset:0;background:rgba(10,12,16,.88);z-index:1500;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box}',
    '.v113-zoom img{max-width:min(92vw,560px);max-height:78vh;border-radius:12px;object-fit:contain;background:#111}',
    '.v113-zoom .cap{color:#fff;font-size:13px}',
    '.v113-checks{display:flex;gap:6px 14px;flex-wrap:wrap;font-size:13px}',
    '.v113-checks label{display:flex;gap:6px;align-items:center;cursor:pointer}',
    '.v113-preset{border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--card)}',
    '.v113-preset h4{margin:0 0 8px}',
    '.v113-range{display:flex;gap:10px;align-items:center}',
    '.v113-range input[type=range]{flex:1;padding:0}',
    '.v113-sec{margin:18px 0 10px;font-size:14px;font-weight:600}',
    '.v113-sec:first-child{margin-top:0}',
    '.content td .v113-cell{word-break:break-word;white-space:pre-wrap}',
    'input.sw:disabled{opacity:.45;cursor:default}'
  ].join('\n');
  document.head.appendChild(style);

  /* ---------- 全局工具兜底（admin.js 已提供时直接复用） ---------- */
  var $id = function (id) { return document.getElementById(id); };
  function escG(s) {
    if (typeof esc === 'function') return esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTG(ts) {
    if (ts == null || ts === '') return '-';
    var v = ts;
    if (typeof v === 'number' && v > 0 && v < 1e11) v = v * 1000; // 秒级时间戳兜底
    if (typeof fmtT === 'function') return fmtT(v);
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN');
  }
  function toastG(m) { if (typeof toast === 'function') toast(m); }
  function confirmG(m, opts) {
    if (typeof aConfirm === 'function') return aConfirm(m, opts || {});
    return Promise.resolve(window.confirm(m));
  }
  function promptG(m, def) {
    if (typeof aPrompt === 'function') return aPrompt(m, def || '');
    return Promise.resolve(window.prompt(m, def || ''));
  }
  function alertG(m) {
    if (typeof aAlert === 'function') return aAlert(m);
    window.alert(m); return Promise.resolve();
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function pick(r, keys, def) {
    for (var i = 0; i < keys.length; i++) {
      if (r && r[keys[i]] != null && r[keys[i]] !== '') return r[keys[i]];
    }
    return def === undefined ? '-' : def;
  }
  function unwrap(d) {
    while (d && typeof d === 'object' && !Array.isArray(d) && d.code === 0 && 'data' in d) d = d.data;
    return d == null ? {} : d;
  }
  function listOf(d) {
    if (Array.isArray(d)) return d;
    var keys = ['list', 'items', 'rows', 'records', 'data'];
    for (var i = 0; i < keys.length; i++) if (d && Array.isArray(d[keys[i]])) return d[keys[i]];
    return [];
  }
  function totalOf(d, items) { return num(pick(d, ['total', 'count', 'total_count'], items.length)); }
  function qs(obj) {
    var parts = [];
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k];
      if (v !== '' && v != null) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }
  function pct(v) {
    if (v == null || v === '') return '-';
    var n = num(v);
    return (n <= 1 ? n * 100 : n).toFixed(1).replace(/\.0$/, '') + '%';
  }
  function msTxt(v) { return v == null || v === '' ? '暂无数据' : Math.round(num(v)) + ' ms'; }
  function boolOn(v) {
    return v === true || v === 1 || v === '1' ||
      ['on', 'enabled', 'active', 'true', 'yes'].indexOf(String(v).toLowerCase()) >= 0;
  }

  /* 接口调用：优先 afetch（带登录过期处理与人脸门拦截），缺失时直连 fetch */
  function api(path, opts) {
    opts = opts || {};
    if (typeof afetch === 'function') {
      return afetch(B + path, opts).then(unwrap);
    }
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    return fetch(B + path, {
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
  /* 报错人话化：接口未上线 / 无权限 / 网络，分别说清下一步 */
  /* (v1.16.3) 原图取图：<img src> 不带 Authorization、只靠 cookie，
     APK 令牌恢复/cookie 过期时图片静默裂图。改带头 fetch 转 blob 显示，
     网页与后台 APK 同口径；一次性凭证只消费这一次。 */
  function fetchPhotoObjectUrl(url) {
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    if (typeof atoken !== 'undefined' && atoken) tok = atoken;
    return fetch(url, { headers: tok ? { Authorization: 'Bearer ' + tok } : {} })
      .then(function (r) {
        if (!r.ok) throw new Error('原图请求失败（HTTP ' + r.status + '）');
        return r.blob();
      }).then(function (b) { return URL.createObjectURL(b); });
  }
  function errText(e, what) {
    var m = String((e && e.message) || e || '未知错误');
    if (/404|not found|cannot (get|post|put|delete)/i.test(m)) {
      return (what || '这个功能') + '的接口还没有上线（服务端未部署 v1.13.0 或路由未挂载），页面本身没问题；部署新版服务端后点「重试」即可。原始信息：' + m;
    }
    if (/403|权限|无权|forbidden|permission/i.test(m)) {
      return '当前账号没有这个操作的权限（' + m + '）。如需开通，请找站长在「角色 & 权限管理」里为你所属角色勾选对应页面/模块，保存即生效。';
    }
    if (/failed to fetch|network|load failed/i.test(m)) {
      return '连不上服务器（网络中断或服务重启中），稍等片刻点「重试」。原始信息：' + m;
    }
    if (/登录已过期|401|unauthorized/i.test(m)) return '登录已过期，请重新登录后台后再打开本页。';
    return m;
  }
  function errBox(e, what, retryAct) {
    return '<div class="v113-err">' + escG(errText(e, what)) +
      (retryAct ? '<div style="margin-top:10px"><button data-v113-act="' + retryAct + '">重试</button></div>' : '') + '</div>';
  }
  function emptyRow(cols, txt) {
    return '<tr><td colspan="' + cols + '"><div class="empty-tip">' + escG(txt || '暂无数据') + '</div></td></tr>';
  }
  function tag(txt, cls) { return '<span class="v113-tag ' + (cls || '') + '">' + escG(txt) + '</span>'; }
  function pager(act, page, total, size) {
    var pages = Math.max(1, Math.ceil(total / size));
    return '<div class="pager"><button data-v113-act="' + act + '" data-page="' + (page - 1) + '" ' +
      (page <= 1 ? 'disabled' : '') + '>上一页</button><span>第 ' + page + ' / ' + pages +
      ' 页 · 共 ' + total + ' 条</span><button data-v113-act="' + act + '" data-page="' + (page + 1) +
      '" ' + (page >= pages ? 'disabled' : '') + '>下一页</button></div>';
  }
  function metric(lbl, val, sub) {
    return '<div class="metric"><div class="m-lbl"><span>' + escG(lbl) + '</span></div>' +
      '<div class="m-num">' + escG(val) + '</div><div class="m-sub">' + escG(sub || '') + '</div></div>';
  }
  function bars(rows) {
    if (!rows.length) return '<div class="empty-tip">暂无数据</div>';
    var max = Math.max.apply(null, rows.map(function (r) { return num(r.count); }).concat([1]));
    return rows.map(function (r) {
      return '<div class="v113-bar"><span class="nm">' + escG(r.name) + '</span>' +
        '<span class="track"><span class="fill" style="display:block;width:' +
        Math.round(num(r.count) / max * 100) + '%"></span></span><span>' + escG(r.count) + '</span></div>';
    }).join('');
  }
  function openSheet(html) {
    closeSheet();
    var mask = document.createElement('div');
    mask.className = 'v113-mask'; mask.id = 'v113Mask';
    mask.innerHTML = '<div class="v113-sheet">' + html + '</div>';
    mask.addEventListener('click', function (e) { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask.querySelector('.v113-sheet');
  }
  function closeSheet() { var m = $id('v113Mask'); if (m) m.remove(); }
  function kvGrid(obj, labels) {
    var keys = Object.keys(obj || {}).filter(function (k) {
      return obj[k] != null && obj[k] !== '' && typeof obj[k] !== 'object';
    });
    if (!keys.length) return '<div class="empty-tip">暂无字段</div>';
    return '<div class="v113-kv">' + keys.map(function (k) {
      var v = obj[k];
      var shown = /(_at|_time|time|date)$/i.test(k) && (typeof v === 'number' || /^\d{10,13}$/.test(String(v)))
        ? fmtTG(num(v)) : String(v);
      return '<div><span>' + escG((labels && labels[k]) || k) + '</span><b>' + escG(shown) + '</b></div>';
    }).join('') + '</div>';
  }
  /* 导出：先走后端 CSV 接口；接口未就绪时退化为导出当前页数据，不让按钮成摆设 */
  function exportCsv(path, filename, fallbackHeaders, fallbackRows) {
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    if (typeof atoken !== 'undefined' && atoken) tok = atoken;
    return fetch(B + path, { headers: { Authorization: 'Bearer ' + tok } }).then(function (r) {
      var ct = r.headers.get('Content-Type') || '';
      if (!r.ok || /json/i.test(ct)) throw new Error('export-unavailable');
      return r.blob();
    }).then(function (blob) {
      downloadBlob(blob, filename);
      toastG('已导出 ' + filename);
    }).catch(function () {
      if (!fallbackRows || !fallbackRows.length) {
        return alertG('导出接口还没有上线（服务端未部署 v1.13.0），且当前页没有可导出的数据。部署新版后即可全量导出。');
      }
      var csv = [fallbackHeaders].concat(fallbackRows).map(function (row) {
        return row.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
      }).join('\r\n');
      downloadBlob(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), filename);
      toastG('导出接口未就绪，已先导出当前页 ' + fallbackRows.length + ' 条');
    });
  }
  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }

  /* ---------- 权限判断（站长恒放行；其余按模块/扩展位，后端为准） ---------- */
  function me() { return (typeof adminMe !== 'undefined' && adminMe) ? adminMe : null; }
  function isOwner() {
    if (typeof isOwnerAdmin === 'function') return !!isOwnerAdmin();
    var u = me();
    return !!u && (u.is_owner === true || u.is_owner === 1 ||
      ['owner', 'super_admin', 'superadmin'].indexOf(String(u.role || '').toLowerCase()) >= 0);
  }
  function perms() { var u = me(); return (u && Array.isArray(u.perms)) ? u.perms : []; }
  function extras() { var u = me(); return (u && Array.isArray(u.extras)) ? u.extras : []; }
  /* mod: security / system / logs；未登录信息未就绪时不预先禁用，交后端裁决 */
  function canWrite(mod) {
    if (isOwner()) return true;
    if (!me()) return true;
    return perms().indexOf(mod) >= 0 || extras().indexOf('v113_write') >= 0 ||
      extras().indexOf('api_v113_write') >= 0;
  }
  /* 人脸原图查看权：站长恒有；普通管理员须扩展位或 security 模块，
     且后端 photos/users 响应里的 can_view_photo 明确为 false 时以其为准 */
  function canViewPhoto(serverFlag) {
    if (serverFlag === false && !isOwner()) return false;
    if (isOwner()) return true;
    if (serverFlag === true) return true;
    if (!me()) return false;
    return extras().indexOf('face_photo_view') >= 0 ||
      extras().indexOf('api_face_photo') >= 0 || perms().indexOf('security') >= 0;
  }
  function readonlyNote(what) {
    return '<div class="v113-note">当前账号为只读权限：可以看' + escG(what) +
      '的状态，但不能修改。如需操作权限，请找站长在「角色 &amp; 权限管理」里开通对应模块。</div>';
  }
  function swRow(id, label, desc, on, disabled) {
    return '<div class="perm-row"><span>' + escG(label) +
      (desc ? '<div class="b-meta">' + escG(desc) + '</div>' : '') + '</span>' +
      '<input type="checkbox" class="sw" id="' + id + '" ' + (on ? 'checked' : '') +
      (disabled ? ' disabled' : '') + '></div>';
  }

  /* ================= 1. 人脸图片管理 ================= */
  var POSES = [
    ['front', '正面'], ['up', '抬头'], ['left', '左转'], ['right', '右转']
  ];
  var POSE_ALIAS = {
    front: 'front', face: 'front', straight: 'front', normal: 'front',
    up: 'up', head_up: 'up', raise: 'up', nod_up: 'up',
    left: 'left', turn_left: 'left', right: 'right', turn_right: 'right'
  };
  var S = {
    face: { q: '', page: 1, size: 20, user: null, photos: [], canView: null, days: 7,
            logQ: '', logResult: '', logPage: 1, blQ: '', blPage: 1, cfg: null },
    device: { q: '', platform: '', status: '', page: 1, size: 20, rows: [],
              logQ: '', logResult: '', logRisk: '', logPage: 1, logRows: [],
              ipQ: '', ipPage: 1, ipRows: [] },
    accel: { cfg: null, page: 1 },
    keepalive: { cfg: null, days: 7 },
    cooldown: { cfg: null, q: '', type: '', page: 1 },
    audit: { q: '', action: '', admin: '', from: '', to: '', page: 1, size: 20, rows: [] }
  };

  function tabV113Face() {
    var c = $id('tabContent'); if (!c) return;
    var writable = canWrite('security');
    c.innerHTML =
      '<h2 style="margin-bottom:6px">人脸图片管理</h2>' +
      '<div class="v113-sub">查看/删除用户录入时保存的四张原图（正面/抬头/左转/右转），管理保存开关、活体与核验两套配置、黑名单与核验报表。原图经单图临时凭证加载，查看与删除都会记入审计。</div>' +
      (writable ? '' : readonlyNote('人脸配置与用户状态')) +
      '<div class="card"><h3>全局配置</h3><div id="v113FaceCfg"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>核验报表</h3>' +
      '<div class="v113-filters"><select id="v113FaceDays">' +
      [1, 7, 30].map(function (d) {
        return '<option value="' + d + '"' + (S.face.days === d ? ' selected' : '') + '>近 ' + d + ' 天</option>';
      }).join('') + '</select><button data-v113-act="faceReport">刷新报表</button></div>' +
      '<div id="v113FaceReport"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>用户原图</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113FaceQ" placeholder="搜索账号 / 昵称 / 用户ID" value="' + escG(S.face.q) + '">' +
      '<button class="primary" data-v113-act="faceSearch">搜索</button></div>' +
      '<div id="v113FaceUsers"><div class="empty-tip">加载中…</div></div>' +
      '<div id="v113FacePhotos"></div></div>' +
      '<div class="card"><h3>人脸黑名单</h3>' +
      '<div class="b-meta" style="margin-bottom:8px">黑名单用户禁止录入与使用人脸功能（密码登录不受影响）。</div>' +
      '<div class="v113-filters"><input class="grow" id="v113BlQ" placeholder="搜索账号 / 昵称 / 用户ID" value="' + escG(S.face.blQ) + '">' +
      '<button data-v113-act="faceBlSearch">搜索</button>' +
      (writable ? '<input id="v113BlUid" type="number" placeholder="用户ID" style="width:110px">' +
        '<input id="v113BlReason" placeholder="拉黑原因" style="width:160px">' +
        '<button class="danger" data-v113-act="faceBlAdd">加入黑名单</button>' : '') +
      '</div><div id="v113FaceBl"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>核验日志</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113FaceLogQ" placeholder="账号 / 昵称 / 用户ID" value="' + escG(S.face.logQ) + '">' +
      '<select id="v113FaceLogResult"><option value="">全部结果</option>' +
      '<option value="pass"' + (S.face.logResult === 'pass' ? ' selected' : '') + '>通过</option>' +
      '<option value="fail"' + (S.face.logResult === 'fail' ? ' selected' : '') + '>失败</option></select>' +
      '<button data-v113-act="faceLogSearch">筛选</button></div>' +
      '<div id="v113FaceLogs"><div class="empty-tip">加载中…</div></div></div>';
    loadFaceCfg(); loadFaceReport(); loadFaceUsers(); loadFaceBl(); loadFaceLogs();
    if (S.face.user) loadFacePhotos(S.face.user);
  }

  function faceCfgNorm(d) {
    d = d || {};
    var live = d.liveness || d.live || {};
    var verify = d.verify || d.verification || {};
    return {
      face_enabled: boolOn(pick(d, ['face_enabled', 'master_on', 'enabled', 'face_master_on'], true)),
      save_photos: boolOn(pick(d, ['save_photos', 'photo_save_on', 'save_original', 'store_photos'], false)),
      liveness_level: pick(live, ['level'], pick(d, ['liveness_level', 'face_liveness_level'], 'standard')),
      liveness_threshold: pick(live, ['threshold'], pick(d, ['liveness_threshold'], '')),
      verify_level: pick(verify, ['level'], pick(d, ['verify_level'], 'standard')),
      verify_threshold: pick(verify, ['threshold'], pick(d, ['verify_threshold', 'face_threshold'], '')),
      vote_ratio: pick(verify, ['vote_ratio'], pick(d, ['vote_ratio', 'face_vote_ratio'], ''))
    };
  }
  function loadFaceCfg() {
    var box = $id('v113FaceCfg'); if (!box) return;
    api('/face/config').then(function (d) {
      var cfg = faceCfgNorm(d);
      S.face.cfg = cfg;
      var dis = !canWrite('security');
      var lvlOpts = function (cur) {
        return [['loose', '宽松'], ['standard', '标准'], ['strict', '严格']].map(function (o) {
          return '<option value="' + o[0] + '"' + (String(cur) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('');
      };
      box.innerHTML =
        swRow('v113FaceMaster', '人脸总开关', '关闭后全站人脸登录/支付/核验停用，密码登录不受影响', cfg.face_enabled, dis) +
        swRow('v113FaceSave', '保存录入原图', '开启后新录入用户保存四张原图供后台核查；关闭只存加密特征。已保存的原图不会自动删除，需在下方逐个清空', cfg.save_photos, dis) +
        '<div class="form-grid">' +
        '<label>活体等级<select id="v113LiveLevel" ' + (dis ? 'disabled' : '') + '>' + lvlOpts(cfg.liveness_level) + '</select></label>' +
        '<label>活体阈值（0~1，越高越严）<input id="v113LiveThr" type="number" step="0.01" min="0" max="1" value="' + escG(cfg.liveness_threshold) + '" ' + (dis ? 'disabled' : '') + '></label>' +
        '<label>核验等级<select id="v113VerifyLevel" ' + (dis ? 'disabled' : '') + '>' + lvlOpts(cfg.verify_level) + '</select></label>' +
        '<label>比对阈值（距离上限，越小越严）<input id="v113VerifyThr" type="number" step="0.01" min="0" max="2" value="' + escG(cfg.verify_threshold) + '" ' + (dis ? 'disabled' : '') + '></label>' +
        '<label>多帧投票达标比例（0~1）<input id="v113VoteRatio" type="number" step="0.05" min="0" max="1" value="' + escG(cfg.vote_ratio) + '" ' + (dis ? 'disabled' : '') + '></label>' +
        '</div>' +
        (dis ? '' : '<button class="primary" data-v113-act="faceCfgSave">保存配置</button>');
    }).catch(function (e) { box.innerHTML = errBox(e, '人脸配置', 'faceCfgRetry'); });
  }
  function saveFaceCfg() {
    var body = {
      face_enabled: $id('v113FaceMaster').checked,
      save_photos: $id('v113FaceSave').checked,
      liveness: { level: $id('v113LiveLevel').value, threshold: num($id('v113LiveThr').value) },
      verify: { level: $id('v113VerifyLevel').value, threshold: num($id('v113VerifyThr').value),
                vote_ratio: num($id('v113VoteRatio').value) }
    };
    if (!body.face_enabled) {
      return confirmG('关闭人脸总开关后，全站扫脸登录/支付/核验都会停用（密码登录不受影响）。确定关闭？',
        { danger: true, okText: '确定关闭' }).then(function (ok) { if (ok) doSaveFaceCfg(body); });
    }
    return doSaveFaceCfg(body);
  }
  function doSaveFaceCfg(body) {
    return api('/face/config', { method: 'PUT', body: body }).then(function () {
      toastG('人脸配置已保存'); loadFaceCfg();
    }).catch(function (e) { alertG(errText(e, '保存人脸配置')); });
  }

  function loadFaceReport() {
    var box = $id('v113FaceReport'); if (!box) return;
    var sel = $id('v113FaceDays');
    if (sel) S.face.days = num(sel.value) || 7;
    api('/face/report' + qs({ days: S.face.days })).then(function (d) {
      var reasons = (d.fail_reasons || d.reasons || []).map(function (r) {
        return { name: pick(r, ['reason', 'name', 'label']), count: pick(r, ['count', 'cnt', 'c'], 0) };
      });
      box.innerHTML =
        '<div class="metrics">' +
        metric('核验通过率', pct(pick(d, ['pass_rate', 'rate'], null)),
          '通过 ' + pick(d, ['pass', 'passed', 'success'], 0) + ' / 共 ' + pick(d, ['total', 'count'], 0) + ' 次') +
        metric('失败次数', pick(d, ['fail', 'failed'], 0), '近 ' + S.face.days + ' 天') +
        metric('耗时 P50', msTxt(pick(d, ['p50_ms', 'p50'], null)), '一半核验快于此') +
        metric('耗时 P95', msTxt(pick(d, ['p95_ms', 'p95'], null)), '95% 核验快于此') +
        '</div>' +
        '<div class="v113-sec">失败原因分布</div>' + bars(reasons);
    }).catch(function (e) { box.innerHTML = errBox(e, '核验报表', 'faceReport'); });
  }

  function loadFaceUsers() {
    var box = $id('v113FaceUsers'); if (!box) return;
    api('/face/users' + qs({ q: S.face.q, page: S.face.page, size: S.face.size })).then(function (d) {
      var rows = listOf(d);
      if (d.can_view_photo !== undefined) S.face.canView = d.can_view_photo;
      if (d.can_view_image !== undefined) S.face.canView = d.can_view_image;
      box.innerHTML =
        '<table><thead><tr><th>用户</th><th>原图</th><th>模板</th><th>状态</th><th>最近录入</th><th>操作</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var uid = pick(r, ['user_id', 'id'], '');
          var cnt = pick(r, ['photo_count', 'photos', 'count'], null);
          var black = boolOn(pick(r, ['blacklisted', 'in_blacklist'], false));
          return '<tr><td><b>' + escG(pick(r, ['username', 'nickname'], '')) + '</b><div class="b-meta">' +
            escG(pick(r, ['account'], '')) + ' · ID ' + escG(uid) + '</div></td>' +
            '<td>' + (cnt === null ? '-' : escG(cnt) + ' / 4 张') + '</td>' +
            '<td>' + (boolOn(pick(r, ['has_template', 'enrolled'], false)) ? tag('已录入', 'green') : tag('未录入')) + '</td>' +
            '<td>' + (black ? tag('黑名单', 'red') : tag('正常', 'green')) + '</td>' +
            '<td style="white-space:nowrap">' + fmtTG(pick(r, ['enrolled_at', 'updated_at', 'created_at'], '')) + '</td>' +
            '<td><div class="ops"><button class="tbtn" data-v113-act="facePhotos" data-id="' + escG(uid) +
            '" data-account="' + escG(pick(r, ['account'], '')) + '" data-name="' + escG(pick(r, ['username', 'nickname'], '')) +
            '">查看原图</button></div></td></tr>';
        }).join('') : emptyRow(6, '没找到用户，换个账号/昵称/ID 试试')) +
        '</tbody></table>' + pager('faceUsersPage', S.face.page, totalOf(d, rows), S.face.size);
    }).catch(function (e) { box.innerHTML = errBox(e, '人脸用户列表', 'faceUsersRetry'); });
  }

  function loadFacePhotos(user) {
    S.face.user = user;
    var box = $id('v113FacePhotos'); if (!box) return;
    box.innerHTML = '<div class="v113-sec">原图 · ' + escG(user.name || '') + '（' + escG(user.account || '') +
      ' · ID ' + escG(user.id) + '）</div><div class="empty-tip">加载中…</div>';
    /* (v1.16.3) 点「查看原图」后照片区在列表下方折叠外，不滚动等于没反应（真机反馈） */
    try { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { box.scrollIntoView(); }
    api('/face/users/' + encodeURIComponent(user.id) + '/photos').then(function (d) {
      var photos = listOf(d).length ? listOf(d) : (d.photos || []);
      S.face.photos = photos;
      if (d.can_view_photo !== undefined) S.face.canView = d.can_view_photo;
      if (d.can_view_image !== undefined) S.face.canView = d.can_view_image;
      var viewable = canViewPhoto(S.face.canView);
      var writable = canWrite('security');
      var byPose = {};
      photos.forEach(function (p) {
        var pose = POSE_ALIAS[String(pick(p, ['pose', 'kind', 'type'], '')).toLowerCase()];
        if (pose && !byPose[pose]) byPose[pose] = p;
      });
      var html = '<div class="v113-sec">原图 · ' + escG(user.name || '') + '（' + escG(user.account || '') +
        ' · ID ' + escG(user.id) + '）</div>';
      if (!viewable) {
        html += '<div class="v113-note">当前账号无原图查看权限，只显示保存状态。' +
          '如需查看，请找站长开通人脸原图查看权限（扩展位 face_photo_view）或安全模块权限。</div>';
      }
      html += '<div class="v113-photos">' + POSES.map(function (pair) {
        var pose = pair[0], label = pair[1], p = byPose[pose];
        if (!p) {
          return '<div class="v113-photo"><div class="ph">未保存<br><span style="font-size:11px">该姿态尚未录入，或保存原图开关关闭时只记状态</span></div>' +
            '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('无原图') + '</div></div>';
        }
        if (p.stored === false || p.stored === 0) {
          return '<div class="v113-photo"><div class="ph">仅记状态<br><span style="font-size:11px">录入时原图保存开关关闭，未落图</span></div>' +
            '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('未落图', 'orange') + '</div></div>';
        }
        var pid = pick(p, ['id', 'photo_id'], '');
        var meta = '<div class="b-meta">' + fmtTG(pick(p, ['created_at', 'saved_at'], '')) +
          (p.quality != null ? ' · 质量 ' + escG(p.quality) : '') +
          (p.size != null ? ' · ' + escG(Math.ceil(num(p.size) / 1024)) + ' KB' : '') + '</div>';
        if (!viewable) {
          return '<div class="v113-photo"><div class="ph">已保存<br>无权限查看</div>' +
            '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('已保存', 'green') + meta + '</div></div>';
        }
        var direct = pick(p, ['ticket_url', 'view_url', 'url', 'src'], '');
        return '<div class="v113-photo"><div class="ph" id="v113Ph_' + pose + '">' +
          (direct ? '<img alt="' + label + '原图" src="' + escG(direct) + '" data-v113-zoom="' + label + '">'
                  : '正在获取临时凭证…') + '</div>' +
          '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('已保存', 'green') + meta +
          (writable && pid !== '' ? '<button class="tbtn danger" data-v113-act="facePhotoDel" data-id="' +
            escG(pid) + '" data-label="' + label + '">删除这张</button>' : '') +
          '</div></div>';
      }).join('') + '</div>';
      if (viewable && writable && photos.length) {
        html += '<div style="margin-top:12px"><button class="danger" data-v113-act="facePhotosClear">一键清空该用户全部原图</button>' +
          '<span class="b-meta" style="margin-left:8px">只删原图，不删人脸模板；清空后不可恢复</span></div>';
      }
      box.innerHTML = html;
      /* 无直达地址的图：逐张换临时凭证再加载 */
      if (viewable) {
        POSES.forEach(function (pair) {
          var p = byPose[pair[0]];
          if (!p || pick(p, ['ticket_url', 'view_url', 'url', 'src'], '')) return;
          var pid = pick(p, ['id', 'photo_id'], '');
          var cell = $id('v113Ph_' + pair[0]);
          if (!cell || pid === '') { if (cell) cell.textContent = '无图片地址'; return; }
          api('/face/users/' + encodeURIComponent(user.id) + '/photos/' +
            encodeURIComponent(pid) + '/ticket').then(function (t) {
            var url = pick(t, ['url', 'ticket_url', 'view_url'], '');
            if (!url) throw new Error('凭证接口未返回图片地址');
            return fetchPhotoObjectUrl(url).then(function (objUrl) {
              cell.innerHTML = '<img alt="' + pair[1] + '原图" src="' + objUrl +
                '" data-v113-zoom="' + pair[1] + '">';
            });
          }).catch(function (e) {
            cell.textContent = '原图加载失败：' + errText(e, '单图临时凭证');
          });
        });
      }
    }).catch(function (e) {
      box.innerHTML = '<div class="v113-sec">原图</div>' + errBox(e, '用户原图', 'facePhotosRetry');
    });
  }
  function zoomPhoto(src, label, imgEl) {
    var z = document.createElement('div');
    z.className = 'v113-zoom';
    z.innerHTML = '<img alt="' + escG(label) + '原图大图"><div class="cap">' + escG(label) +
      '原图 · 点击任意处关闭</div><button>关闭</button>';
    /* (v1.16.3) 凭证一次性：大图若再用同一 URL 加载必 403。
       已加载的缩略图直接画布快照放大，不二次请求；失败才回退原地址。 */
    var shown = '';
    try {
      if (imgEl && imgEl.complete && imgEl.naturalWidth) {
        var cv = document.createElement('canvas');
        cv.width = imgEl.naturalWidth; cv.height = imgEl.naturalHeight;
        cv.getContext('2d').drawImage(imgEl, 0, 0);
        shown = cv.toDataURL('image/jpeg', 0.92);
      }
    } catch (e) { shown = ''; }
    z.querySelector('img').src = shown || src;
    z.addEventListener('click', function () { z.remove(); });
    document.body.appendChild(z);
  }
  function delFacePhoto(pid, label) {
    var user = S.face.user; if (!user) return;
    confirmG('删除该用户的「' + label + '」原图？删除后不可恢复（人脸模板不受影响）。',
      { danger: true, okText: '删除' }).then(function (ok) {
      if (!ok) return;
      api('/face/users/' + encodeURIComponent(user.id) + '/photos/' + encodeURIComponent(pid),
        { method: 'DELETE' }).then(function () {
        toastG('已删除「' + label + '」原图');
        loadFacePhotos(user); loadFaceUsers();
      }).catch(function (e) { alertG(errText(e, '删除原图')); });
    });
  }
  function clearFacePhotos() {
    var user = S.face.user; if (!user) return;
    /* 强确认：先危险确认，再手输账号核对 */
    confirmG('一键清空「' + (user.name || '') + '（' + (user.account || '') +
      '）」的全部四张原图？清空后不可恢复，人脸模板不受影响，此操作记入审计。',
      { danger: true, okText: '继续清空' }).then(function (ok) {
      if (!ok) return;
      promptG('强确认：请输入该用户账号「' + (user.account || user.id) + '」以确认清空', '').then(function (v) {
        if (v == null) return;
        if (String(v).trim() !== String(user.account || user.id)) {
          return alertG('输入的账号不一致，已取消清空。');
        }
        api('/face/users/' + encodeURIComponent(user.id) + '/photos',
          { method: 'DELETE', body: { confirm: true } }).then(function () {
          toastG('已清空全部原图');
          loadFacePhotos(user); loadFaceUsers();
        }).catch(function (e) { alertG(errText(e, '一键清空原图')); });
      });
    });
  }

  function loadFaceBl() {
    var box = $id('v113FaceBl'); if (!box) return;
    api('/face/blacklist' + qs({ q: S.face.blQ, page: S.face.blPage, size: 20 })).then(function (d) {
      var rows = listOf(d);
      var writable = canWrite('security');
      box.innerHTML =
        '<table><thead><tr><th>用户</th><th>原因</th><th>操作人</th><th>加入时间</th><th>操作</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var uid = pick(r, ['user_id', 'id'], '');
          return '<tr><td><b>' + escG(pick(r, ['username', 'nickname'], '')) + '</b><div class="b-meta">' +
            escG(pick(r, ['account'], '')) + ' · ID ' + escG(uid) + '</div></td>' +
            '<td><span class="v113-cell">' + escG(pick(r, ['reason'], '')) + '</span></td>' +
            '<td>' + escG(pick(r, ['admin_name', 'operator', 'created_by'], '')) + '</td>' +
            '<td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at'], '')) + '</td>' +
            '<td>' + (writable ? '<button class="tbtn" data-v113-act="faceBlDel" data-id="' + escG(uid) + '">移出黑名单</button>' : '') + '</td></tr>';
        }).join('') : emptyRow(5, '黑名单为空')) +
        '</tbody></table>' + pager('faceBlPage', S.face.blPage, totalOf(d, rows), 20);
    }).catch(function (e) { box.innerHTML = errBox(e, '人脸黑名单', 'faceBlRetry'); });
  }
  function loadFaceLogs() {
    var box = $id('v113FaceLogs'); if (!box) return;
    api('/face/logs' + qs({ q: S.face.logQ, result: S.face.logResult, page: S.face.logPage, size: 20 }))
      .then(function (d) {
        var rows = listOf(d);
        box.innerHTML =
          '<table><thead><tr><th>时间</th><th>用户</th><th>场景</th><th>结果</th><th>耗时</th><th>原因/IP</th></tr></thead><tbody>' +
          (rows.length ? rows.map(function (r) {
            var ok = ['pass', 'passed', 'success', 'ok', '1'].indexOf(
              String(pick(r, ['result', 'status'], '')).toLowerCase()) >= 0 || r.success === true;
            return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at'], '')) + '</td>' +
              '<td>' + escG(pick(r, ['username', 'account'], '')) +
              '<div class="b-meta">ID ' + escG(pick(r, ['user_id'], '')) + '</div></td>' +
              '<td>' + escG(pick(r, ['purpose', 'scene', 'op_type'], '')) + '</td>' +
              '<td>' + (ok ? tag('通过', 'green') : tag('失败', 'red')) + '</td>' +
              '<td>' + msTxt(pick(r, ['duration_ms', 'cost_ms', 'elapsed_ms'], null)) + '</td>' +
              '<td><span class="v113-cell">' + escG(pick(r, ['reason', 'fail_reason'], '')) + '</span>' +
              '<div class="b-meta">' + escG(pick(r, ['ip'], '')) + '</div></td></tr>';
          }).join('') : emptyRow(6, '暂无核验日志')) +
          '</tbody></table>' + pager('faceLogsPage', S.face.logPage, totalOf(d, rows), 20);
      }).catch(function (e) { box.innerHTML = errBox(e, '核验日志', 'faceLogsRetry'); });
  }

  /* ================= 2. 设备与登录管理 ================= */
  var DEVICE_LABELS = {
    id: '设备记录ID', device_id: '设备ID', user_id: '用户ID', username: '昵称', account: '账号',
    platform: '平台', brand: '品牌', model: '型号', os: '系统', os_version: '系统版本',
    app_version: 'App版本', version_code: '版本Code', ip: 'IP', location: '定位', city: '城市',
    region: '地区', country: '国家', network: '网络', carrier: '运营商', screen: '屏幕',
    status: '状态', blocked: '已拉黑', block_reason: '拉黑原因', risk_level: '风险等级',
    first_seen_at: '首次出现', last_seen_at: '最近活跃', created_at: '登记时间', updated_at: '更新时间',
    login_count: '登录次数', push_token_set: '推送令牌已登记', fingerprint: '设备指纹',
    server_ip: '服务端IP', client_ip: '客户端IP', ip_match: 'IP一致', ip_region: 'IP归属',
    network_type: '网络类型', location_status: '定位状态', device_id_hash: '设备标识(哈希)', banned: '已拉黑'
  };
  function locReason(r) {
    var st = String(pick(r, ['location_status'], '') || '').toLowerCase();
    if (st === 'unauthorized' || st === 'denied') return '未授权定位';
    if (st === 'unavailable' || st === 'timeout') return '定位不可用/超时';
    if (st === 'off' || st === 'disabled') return '定位开关关闭';
    return '未上报定位';
  }
  function locText(r) {
    var loc = r && r.location;
    if (loc && typeof loc === 'object') {
      var t = [loc.city, loc.district, loc.address].filter(Boolean).join(' ');
      if (loc.lat != null && loc.lng != null) t += (t ? ' · ' : '') + loc.lat + ',' + loc.lng;
      if (t) return t;
    }
    if (typeof loc === 'string' && loc) return loc;
    return pick(r, ['city', 'region'], '') || locReason(r);
  }
  function ipText(r) {
    var ip = pick(r, ['server_ip', 'ip'], '');
    var cip = pick(r, ['client_ip'], '');
    return (ip || '未上报 IP') + (cip && cip !== ip ? ' / 客户端 ' + cip : '');
  }
  function deviceStatusTag(r) {
    if (boolOn(pick(r, ['blocked', 'is_blocked', 'banned'], false)) ||
        String(pick(r, ['status'], '')).toLowerCase() === 'blocked') return tag('已拉黑', 'red');
    return tag('正常', 'green');
  }
  function riskTag(v) {
    var s = String(v == null ? '' : v).toLowerCase();
    if (['high', 'danger', 'critical', '高', '高风险'].indexOf(s) >= 0) return tag('高风险', 'red');
    if (['medium', 'warn', 'warning', '中', '中风险'].indexOf(s) >= 0) return tag('中风险', 'orange');
    if (['low', 'normal', 'ok', '低', '正常'].indexOf(s) >= 0) return tag('低风险', 'green');
    return v ? tag(v, 'orange') : tag('正常', 'green');
  }

  function tabV113Device() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML =
      '<h2 style="margin-bottom:6px">设备与登录管理</h2>' +
      '<div class="v113-sub">全量设备台账、拉黑/解黑、分布统计、登录历史与 IP/定位清单。拉黑后该设备无法登录（账号本身不受影响）。</div>' +
      (canWrite('security') ? '' : readonlyNote('设备与登录记录')) +
      '<div id="v113DevStats"><div class="empty-tip">加载分布统计中…</div></div>' +
      '<div class="card"><h3>设备列表</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113DevQ" placeholder="搜索账号 / 昵称 / 设备ID / 型号 / IP" value="' + escG(S.device.q) + '">' +
      '<select id="v113DevPlatform"><option value="">全部平台</option>' +
      ['android', 'ios', 'web'].map(function (p) {
        return '<option value="' + p + '"' + (S.device.platform === p ? ' selected' : '') + '>' + p + '</option>';
      }).join('') + '</select>' +
      '<select id="v113DevStatus"><option value="">全部状态</option>' +
      '<option value="normal"' + (S.device.status === 'normal' ? ' selected' : '') + '>正常</option>' +
      '<option value="blocked"' + (S.device.status === 'blocked' ? ' selected' : '') + '>已拉黑</option></select>' +
      '<button class="primary" data-v113-act="devSearch">搜索</button>' +
      '<button data-v113-act="devExport">导出 CSV</button></div>' +
      '<div id="v113DevList"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>登录历史</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113LoginQ" placeholder="账号 / 昵称 / IP / 设备" value="' + escG(S.device.logQ) + '">' +
      '<select id="v113LoginResult"><option value="">全部结果</option>' +
      '<option value="success"' + (S.device.logResult === 'success' ? ' selected' : '') + '>成功</option>' +
      '<option value="fail"' + (S.device.logResult === 'fail' ? ' selected' : '') + '>失败</option></select>' +
      '<select id="v113LoginRisk"><option value="">全部风险</option>' +
      '<option value="high"' + (S.device.logRisk === 'high' ? ' selected' : '') + '>高风险</option>' +
      '<option value="medium"' + (S.device.logRisk === 'medium' ? ' selected' : '') + '>中风险</option>' +
      '<option value="low"' + (S.device.logRisk === 'low' ? ' selected' : '') + '>低风险</option></select>' +
      '<button data-v113-act="loginSearch">筛选</button>' +
      '<button data-v113-act="loginExport">导出 CSV</button></div>' +
      '<div id="v113LoginList"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>IP / 定位列表</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113IpQ" placeholder="搜索 IP / 城市 / 账号" value="' + escG(S.device.ipQ) + '">' +
      '<button data-v113-act="ipSearch">搜索</button>' +
      '<button data-v113-act="ipExport">导出 CSV</button></div>' +
      '<div id="v113IpList"><div class="empty-tip">加载中…</div></div></div>';
    loadDevStats(); loadDevList(); loadLoginList(); loadIpList();
  }

  function loadDevStats() {
    var box = $id('v113DevStats'); if (!box) return;
    api('/device/stats').then(function (d) {
      var dist = function (title, rows) {
        var list = (rows || []).map(function (r) {
          return { name: pick(r, ['name', 'key', 'label', 'value', 'k']), count: pick(r, ['count', 'cnt', 'c'], 0) };
        });
        return '<div class="card" style="margin-bottom:0"><h3>' + escG(title) + '</h3>' + bars(list) + '</div>';
      };
      box.innerHTML =
        '<div class="metrics">' +
        metric('上报记录', pick(d, ['total'], 0), '近30天设备上报') +
        metric('独立设备', pick(d, ['devices'], 0), '按设备标识去重') +
        metric('涉及用户', pick(d, ['users'], 0), '有设备上报的用户') +
        metric('已拉黑', pick(d, ['blocked', 'blocked_count'], '—'), '后端未单独统计时显示 —') +
        '</div>' +
        '<div class="v113-grid" style="margin-bottom:16px">' +
        dist('平台分布', d.by_platform || d.platforms) +
        dist('品牌分布', d.by_brand || d.brands) +
        dist('系统版本分布', d.by_os || d.os_versions) +
        dist('App 版本分布', d.by_app_version || d.app_versions) +
        dist('网络分布', d.by_network) +
        dist('定位状态分布', (d.by_location_status || []).map(function (r) { return { name: locReason({ location_status: r.k || r.name }), count: r.c != null ? r.c : r.count }; })) +
        '</div>';
    }).catch(function (e) { box.innerHTML = errBox(e, '设备分布统计', 'devStatsRetry'); });
  }
  function loadDevList() {
    var box = $id('v113DevList'); if (!box) return;
    api('/device/list' + qs({ q: S.device.q, platform: S.device.platform,
      banned: S.device.status === 'blocked' ? 1 : (S.device.status === 'normal' ? 0 : ''),
      page: S.device.page, size: S.device.size })).then(function (d) {
      var rows = listOf(d);
      S.device.rows = rows;
      var writable = canWrite('security');
      box.innerHTML =
        '<table><thead><tr><th>设备</th><th>用户</th><th>平台/版本</th><th>IP/定位</th><th>状态</th><th>最近活跃</th><th>操作</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var id = pick(r, ['id', 'device_id'], '');
          var blocked = boolOn(pick(r, ['blocked', 'is_blocked', 'banned'], false)) ||
            String(pick(r, ['status'], '')).toLowerCase() === 'blocked';
          return '<tr><td><b>' + escG(pick(r, ['brand'], '')) + ' ' + escG(pick(r, ['model'], '')) + '</b>' +
            '<div class="b-meta">' + escG(pick(r, ['device_id', 'fingerprint'], '')) + '</div></td>' +
            '<td>' + escG(pick(r, ['username', 'nickname'], '')) +
            '<div class="b-meta">' + escG(pick(r, ['account'], '')) + ' · ID ' + escG(pick(r, ['user_id'], '')) + '</div></td>' +
            '<td>' + escG(pick(r, ['platform'], '')) + '<div class="b-meta">' +
            escG(pick(r, ['os'], '')) + ' ' + escG(pick(r, ['os_version'], '')) + ' · App ' +
            escG(pick(r, ['app_version'], '')) + '</div></td>' +
            '<td>' + escG(ipText(r)) + '<div class="b-meta">' +
            escG(pick(r, ['ip_region'], '') || 'IP 归属未解析') + ' · ' + escG(locText(r)) + '</div></td>' +
            '<td>' + deviceStatusTag(r) + '</td>' +
            '<td style="white-space:nowrap">' + fmtTG(pick(r, ['last_seen_at', 'updated_at', 'created_at'], '')) + '</td>' +
            '<td><div class="ops"><button class="tbtn" data-v113-act="devDetail" data-id="' + escG(id) + '">详情</button>' +
            (writable ? (blocked
              ? '<button class="tbtn" data-v113-act="devUnblock" data-id="' + escG(id) + '">解黑</button>'
              : '<button class="tbtn danger" data-v113-act="devBlock" data-id="' + escG(id) + '">拉黑</button>') : '') +
            '</div></td></tr>';
        }).join('') : emptyRow(7, '没有符合条件的设备（用户打开 App 静默上报后会出现在这里；一直为空多半是新版未部署或用户未更新）')) +
        '</tbody></table>' + pager('devPage', S.device.page, totalOf(d, rows), S.device.size);
    }).catch(function (e) { box.innerHTML = errBox(e, '设备列表', 'devListRetry'); });
  }
  function devDetail(id) {
    var sheet = openSheet('<h3>设备详情</h3><div class="empty-tip">加载中…</div>');
    api('/device/' + encodeURIComponent(id)).then(function (d) {
      var dev = d.device || d;
      var blocked = boolOn(pick(dev, ['blocked', 'is_blocked'], false)) ||
        String(pick(dev, ['status'], '')).toLowerCase() === 'blocked';
      sheet.innerHTML = '<h3>设备详情 ' + deviceStatusTag(dev) + ' ' + riskTag(dev.risk_level) + '</h3>' +
        kvGrid(dev, DEVICE_LABELS) +
        (dev.block_reason ? '<div class="v113-note" style="margin-top:12px">拉黑原因：' +
          escG(dev.block_reason) + '</div>' : '') +
        '<div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">' +
        (canWrite('security') ? (blocked
          ? '<button class="primary" data-v113-act="devUnblock" data-id="' + escG(id) + '">解黑这台设备</button>'
          : '<button class="danger" data-v113-act="devBlock" data-id="' + escG(id) + '">拉黑这台设备</button>') : '') +
        '<button data-v113-act="sheetClose">关闭</button></div>';
    }).catch(function (e) {
      /* 详情接口未就绪时，用列表行数据兜底展示，不让详情成空白 */
      var row = S.device.rows.filter(function (r) {
        return String(pick(r, ['id', 'device_id'], '')) === String(id);
      })[0];
      sheet.innerHTML = '<h3>设备详情</h3>' + errBox(e, '设备详情') +
        (row ? '<div class="v113-sec">列表中已有字段</div>' + kvGrid(row, DEVICE_LABELS) : '') +
        '<div style="margin-top:16px"><button data-v113-act="sheetClose">关闭</button></div>';
    });
  }
  function devBlock(id, block) {
    var doIt = function (reason) {
      api('/device/' + encodeURIComponent(id) + (block ? '/block' : '/unblock'),
        { method: 'POST', body: { reason: reason || '' } }).then(function () {
        toastG(block ? '设备已拉黑' : '设备已解黑');
        closeSheet(); loadDevList(); loadDevStats();
      }).catch(function (e) { alertG(errText(e, block ? '拉黑设备' : '解黑设备')); });
    };
    if (!block) {
      confirmG('解除这台设备的拉黑？解黑后它可以重新登录。', { okText: '解黑' })
        .then(function (ok) { if (ok) doIt(''); });
      return;
    }
    promptG('拉黑原因（会记入审计，可留空）', '').then(function (reason) {
      if (reason == null) return;
      confirmG('拉黑后这台设备将无法登录任何账号（账号本身不受影响）。确定拉黑？',
        { danger: true, okText: '确定拉黑' }).then(function (ok) { if (ok) doIt(reason); });
    });
  }
  function loadLoginList() {
    var box = $id('v113LoginList'); if (!box) return;
    api('/login-history' + qs({ q: S.device.logQ,
      result: S.device.logResult === 'success' ? 'ok' : S.device.logResult, risk: S.device.logRisk,
      page: S.device.logPage, size: 20 })).then(function (d) {
      var rows = listOf(d);
      S.device.logRows = rows;
      box.innerHTML =
        '<table><thead><tr><th>时间</th><th>用户</th><th>方式/结果</th><th>设备</th><th>IP/定位</th><th>风险</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var ok = ['success', 'ok', 'pass', '1'].indexOf(
            String(pick(r, ['result', 'status'], '')).toLowerCase()) >= 0 || r.success === true;
          var risks = r.risk_tags || r.tags || [];
          return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'login_at'], '')) + '</td>' +
            '<td>' + escG(pick(r, ['username', 'nickname'], '')) +
            '<div class="b-meta">' + escG(pick(r, ['account'], '')) + ' · ID ' + escG(pick(r, ['user_id'], '')) + '</div></td>' +
            '<td>' + escG(pick(r, ['method', 'login_type', 'type'], r.source === 'login_logs' ? '密码（旧记录）' : '密码')) + ' ' +
            (ok ? tag('成功', 'green') : tag('失败', 'red')) +
            ((r.fail_reason || r.reason) ? '<div class="b-meta">' + escG(r.fail_reason || r.reason) + '</div>' : '') + '</td>' +
            '<td>' + escG(pick(r, ['device', 'model', 'platform'], '')) +
            '<div class="b-meta">' + escG(pick(r, ['device_id'], '')) + '</div></td>' +
            '<td>' + escG(ipText(r)) + '<div class="b-meta">' +
            escG(pick(r, ['ip_region'], '') || 'IP 归属未解析') + ' · ' + escG(locText(r)) + '</div></td>' +
            '<td>' + riskTag(pick(r, ['risk_level', 'risk'], '')) +
            (Array.isArray(risks) && risks.length
              ? '<div style="margin-top:4px">' + risks.map(function (t) { return tag(t, 'orange'); }).join(' ') + '</div>'
              : '') + '</td></tr>';
        }).join('') : emptyRow(6, '暂无登录记录（新版登录后会记录 IP/归属/方式；旧记录只有成功登录）')) +
        '</tbody></table>' + pager('loginPage', S.device.logPage, totalOf(d, rows), 20);
    }).catch(function (e) { box.innerHTML = errBox(e, '登录历史', 'loginRetry'); });
  }
  function loadIpList() {
    var box = $id('v113IpList'); if (!box) return;
    api('/device/ip-locations' + qs({ q: S.device.ipQ, page: S.device.ipPage, size: 20 })).then(function (d) {
      var rows = listOf(d);
      S.device.ipRows = rows;
      box.innerHTML =
        '<table><thead><tr><th>IP</th><th>定位</th><th>用户数</th><th>设备数</th><th>最近出现</th><th>风险</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          return '<tr><td>' + escG(ipText(r)) + '<div class="b-meta">' +
            escG(pick(r, ['account'], '')) + (r.user_id ? ' · ID ' + escG(r.user_id) : '') + '</div></td>' +
            '<td>' + escG(pick(r, ['ip_region'], '') || 'IP 归属未解析') +
            '<div class="b-meta">' + escG(locText(r)) + '</div></td>' +
            '<td>' + escG(pick(r, ['user_count', 'users'], r.user_id ? 1 : '-')) + '</td>' +
            '<td>' + escG(pick(r, ['device_count', 'devices'], 1)) + '</td>' +
            '<td style="white-space:nowrap">' + fmtTG(pick(r, ['last_seen_at', 'updated_at', 'created_at'], '')) + '</td>' +
            '<td>' + riskTag(pick(r, ['risk_level', 'risk'], '')) + '</td></tr>';
        }).join('') : emptyRow(6, '暂无 IP/定位记录（设备静默上报后出现；定位为空会标注未授权/未上报原因）')) +
        '</tbody></table>' + pager('ipPage', S.device.ipPage, totalOf(d, rows), 20);
    }).catch(function (e) { box.innerHTML = errBox(e, 'IP/定位列表', 'ipRetry'); });
  }

  /* ================= 3. 加速引擎配置 ================= */
  /* 十大类默认口径：前五类与 v1.12 用户端开关 key 对齐，后五类为 v1.13 新增；
     后端 accel/config 返回 categories 时以后端名称/说明/阈值为准 */
  var ACCEL_DEFAULTS = [
    { key: 'prefetch', name: '智能预取', desc: '空闲时提前备好常用页面数据，点开不等网络', risk: 'low', threshold: 30, threshold_label: '预取间隔下限（秒）' },
    { key: 'localCache', name: '本地缓存', desc: '页面数据存手机本地，打开先显示、后台静默刷新', risk: 'low', threshold: 7, threshold_label: '缓存保留天数' },
    { key: 'imageOpt', name: '图片优化', desc: '按屏幕尺寸解码与渐进加载，大图不卡列表', risk: 'low', threshold: 1080, threshold_label: '解码宽度上限（px）' },
    { key: 'videoPreload', name: '视频预载', desc: '刷视频时预载下一条开头，滑动不转圈（耗流量）', risk: 'medium', threshold: 512, threshold_label: '单条预载上限（KB）' },
    { key: 'connReuse', name: '连接复用', desc: '长连接保活与请求合并，减少重复握手延迟', risk: 'low', threshold: 25, threshold_label: '心跳间隔（秒）' },
    { key: 'compression', name: '数据压缩', desc: '接口与消息增量压缩，弱网更省流量', risk: 'low', threshold: 1024, threshold_label: '启用压缩的最小包（字节）' },
    { key: 'smoothAnim', name: '流畅优先', desc: '关动画与毛玻璃特效，低端机帧率优先', risk: 'medium', threshold: 45, threshold_label: '低于此帧率自动降级（fps）' },
    { key: 'startupOpt', name: '启动加速', desc: '首帧本地直达、次级模块空闲懒加载', risk: 'medium', threshold: 1500, threshold_label: '懒加载空闲超时（ms）' },
    { key: 'bgSync', name: '后台同步', desc: '消息与备份在后台增量同步，回前台即最新', risk: 'medium', threshold: 15, threshold_label: '同步间隔下限（分钟）' },
    { key: 'saveData', name: '省流量模式', desc: '停预取、图片按需加载，流量优先于速度', risk: 'low', threshold: 100, threshold_label: '月流量提醒线（MB）' }
  ];
  var ACCEL_PRESETS = [
    ['eco', '稳定省电'], ['balanced', '均衡'], ['smooth', '流畅优先'], ['performance', '性能激进']
  ];
  function riskName(r) {
    return { low: ['低风险', 'green'], medium: ['中风险', 'orange'], high: ['高风险', 'red'] }[String(r)] ||
      [String(r || '低风险'), ''];
  }
  function accelCfgNorm(d) {
    d = d || {};
    var cats = (d.categories || d.items || []).map(function (c) {
      var def = ACCEL_DEFAULTS.filter(function (x) { return x.key === c.key; })[0] || {};
      return {
        key: c.key, name: c.name || def.name || c.key, desc: c.desc || c.description || def.desc || '',
        enabled: boolOn(pick(c, ['enabled', 'on'], false)),
        risk: c.risk || def.risk || 'low',
        threshold: pick(c, ['threshold', 'value'], def.threshold != null ? def.threshold : ''),
        threshold_label: c.threshold_label || def.threshold_label || '阈值'
      };
    });
    if (!cats.length) {
      var switches = d.switches || d.defaults || {};
      cats = ACCEL_DEFAULTS.map(function (def) {
        return { key: def.key, name: def.name, desc: def.desc, risk: def.risk,
          threshold: def.threshold, threshold_label: def.threshold_label,
          enabled: switches[def.key] !== undefined ? boolOn(switches[def.key]) : true };
      });
    }
    var rawPresets = d.presets || d.profiles || d.tiers || {};
    var presets = {};
    ACCEL_PRESETS.forEach(function (pair) {
      var p = rawPresets[pair[0]] || {};
      var enabled = Array.isArray(p) ? p : (p.enabled || p.keys || []);
      if (!Array.isArray(enabled) && enabled && typeof enabled === 'object') {
        enabled = Object.keys(enabled).filter(function (k) { return boolOn(enabled[k]); });
      }
      presets[pair[0]] = { name: p.name || pair[1], enabled: enabled };
    });
    return { categories: cats, presets: presets,
      gray_percent: num(pick(d, ['gray_percent', 'gray', 'rollout_percent'], 100)),
      version: pick(d, ['version', 'config_version'], '') };
  }

  function tabV113Accel() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML =
      '<h2 style="margin-bottom:6px">加速引擎配置</h2>' +
      '<div class="v113-sub">十大类加速开关、四档组合与灰度下发；下方性能监控为用户端真实采样汇总，没有采样时显示暂无数据，不编数。</div>' +
      (canWrite('system') ? '' : readonlyNote('加速配置与监控')) +
      '<div id="v113AccelMetrics"><div class="empty-tip">加载性能监控中…</div></div>' +
      '<div class="card"><h3>十大类开关</h3><div id="v113AccelCats"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>四档组合编辑器</h3>' +
      '<div class="b-meta" style="margin-bottom:10px">用户在 App 里选档位时按这里的组合生效；勾选即该档启用该类加速。</div>' +
      '<div id="v113AccelPresets"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>灰度与下发</h3><div id="v113AccelGray"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>配置下发记录</h3><div id="v113AccelDeliveries"><div class="empty-tip">加载中…</div></div></div>';
    loadAccelMetrics(); loadAccelCfg(); loadAccelDeliveries();
  }
  function loadAccelMetrics() {
    var box = $id('v113AccelMetrics'); if (!box) return;
    Promise.all([
      api('/accel/metrics'),
      api('/accel/alerts').catch(function () { return null; })
    ]).then(function (res) {
      var d = res[0], alerts = res[1] ? listOf(res[1]) : (d.alerts || []);
      box.innerHTML =
        '<div class="metrics">' +
        metric('延迟 P50', msTxt(pick(d, ['latency_p50_ms', 'p50_ms', 'p50'], null)), '用户端采样') +
        metric('延迟 P95', msTxt(pick(d, ['latency_p95_ms', 'p95_ms', 'p95'], null)), '95% 请求快于此') +
        metric('卡顿率', pct(pick(d, ['jank_rate', 'jank'], null)),
          '卡顿 ' + pick(d, ['jank_count'], 0) + ' 次') +
        metric('平均帧率', pick(d, ['fps', 'avg_fps'], null) == null ? '暂无数据' : num(pick(d, ['fps', 'avg_fps'], 0)) + ' fps',
          '采样 ' + pick(d, ['samples'], 0) + ' 条') +
        '</div><div class="metrics">' +
        metric('缓存命中率', pct(pick(d, ['cache_hit_rate', 'hit_rate'], null)),
          '命中 ' + pick(d, ['cache_hits'], 0) + ' · 未命中 ' + pick(d, ['cache_miss'], 0)) +
        metric('启动用时 P50', msTxt(pick(d, ['startup_p50_ms'], null)), '冷启动') +
        metric('当前配置版本', pick(d, ['config_version', 'version'], '-'), '已下发版本') +
        metric('灰度覆盖', pct(pick(d, ['gray_percent'], null)), '收到新配置的用户占比') +
        '</div>' +
        (alerts.length
          ? '<div class="v113-note"><b>性能告警（' + alerts.length + '）</b>' +
            alerts.slice(0, 8).map(function (a) {
              return '<div>' + fmtTG(pick(a, ['created_at'], '')) + ' · ' +
                escG(pick(a, ['message', 'title', 'detail'], '')) + ' ' +
                riskTag(pick(a, ['level', 'severity'], '')) + '</div>';
            }).join('') + '</div>'
          : '<div class="alertbar"><span class="dot g"></span>当前无性能告警</div>');
    }).catch(function (e) { box.innerHTML = errBox(e, '性能监控', 'accelMetricsRetry'); });
  }
  function loadAccelCfg() {
    api('/accel/config').then(function (d) {
      S.accel.cfg = accelCfgNorm(d);
      renderAccelCfg();
    }).catch(function (e) {
      /* 配置接口未就绪：用默认十大类渲染只读骨架，保存时给人话报错 */
      S.accel.cfg = accelCfgNorm({});
      renderAccelCfg();
      var box = $id('v113AccelCats');
      if (box) box.insertAdjacentHTML('afterbegin', errBox(e, '加速配置（以下为默认口径预览）', 'accelCfgRetry'));
    });
  }
  function renderAccelCfg() {
    var cfg = S.accel.cfg; if (!cfg) return;
    var dis = !canWrite('system');
    var catsBox = $id('v113AccelCats');
    if (catsBox) {
      catsBox.innerHTML = '<div class="v113-grid">' + cfg.categories.map(function (cat) {
        var rk = riskName(cat.risk);
        return '<div class="v113-preset"><div style="display:flex;align-items:center;gap:8px">' +
          '<b style="flex:1">' + escG(cat.name) + '</b>' + tag(rk[0], rk[1]) +
          '<input type="checkbox" class="sw" data-acc-cat="' + escG(cat.key) + '" ' +
          (cat.enabled ? 'checked' : '') + (dis ? ' disabled' : '') + '></div>' +
          '<div class="b-meta" style="margin:6px 0 10px;line-height:1.6">' + escG(cat.desc) + '</div>' +
          '<label style="font-size:12px;color:var(--sub)">' + escG(cat.threshold_label) +
          '<input type="number" data-acc-thr="' + escG(cat.key) + '" value="' + escG(cat.threshold) +
          '" style="width:100%;margin-top:4px" ' + (dis ? 'disabled' : '') + '></label></div>';
      }).join('') + '</div>';
    }
    var presetBox = $id('v113AccelPresets');
    if (presetBox) {
      presetBox.innerHTML = '<div class="v113-grid">' + ACCEL_PRESETS.map(function (pair) {
        var p = cfg.presets[pair[0]];
        return '<div class="v113-preset"><h4>' + escG(p.name) + '</h4><div class="v113-checks">' +
          cfg.categories.map(function (cat) {
            return '<label><input type="checkbox" data-acc-preset="' + pair[0] + '" value="' +
              escG(cat.key) + '" ' + (p.enabled.indexOf(cat.key) >= 0 ? 'checked' : '') +
              (dis ? ' disabled' : '') + '>' + escG(cat.name) + '</label>';
          }).join('') + '</div></div>';
      }).join('') + '</div>';
    }
    var grayBox = $id('v113AccelGray');
    if (grayBox) {
      grayBox.innerHTML =
        '<div class="b-meta" style="margin-bottom:8px">灰度比例：新配置先下发给该比例用户，观察无告警后再调到 100%。当前版本 ' +
        escG(cfg.version || '-') + '</div>' +
        '<div class="v113-range"><input type="range" id="v113GrayRange" min="0" max="100" step="1" value="' +
        cfg.gray_percent + '" ' + (dis ? 'disabled' : '') + '>' +
        '<input type="number" id="v113GrayNum" min="0" max="100" value="' + cfg.gray_percent +
        '" style="width:80px" ' + (dis ? 'disabled' : '') + '><span>%</span></div>' +
        (dis ? '' : '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">' +
          '<button class="primary" data-v113-act="accelSave">保存配置</button>' +
          '<button data-v113-act="accelPublish">保存并按灰度下发</button></div>');
      var range = $id('v113GrayRange'), numEl = $id('v113GrayNum');
      if (range && numEl) {
        range.oninput = function () { numEl.value = range.value; };
        numEl.oninput = function () { range.value = numEl.value; };
      }
    }
  }
  function collectAccelCfg() {
    var cfg = S.accel.cfg;
    var categories = cfg.categories.map(function (cat) {
      var sw = document.querySelector('[data-acc-cat="' + cat.key + '"]');
      var thr = document.querySelector('[data-acc-thr="' + cat.key + '"]');
      return { key: cat.key, name: cat.name, enabled: sw ? sw.checked : cat.enabled,
        risk: cat.risk, threshold: thr ? num(thr.value) : cat.threshold };
    });
    var presets = {};
    ACCEL_PRESETS.forEach(function (pair) {
      presets[pair[0]] = {
        name: cfg.presets[pair[0]].name,
        enabled: Array.prototype.map.call(
          document.querySelectorAll('[data-acc-preset="' + pair[0] + '"]:checked'),
          function (el) { return el.value; })
      };
    });
    var grayEl = $id('v113GrayNum');
    return { categories: categories, presets: presets,
      gray_percent: Math.max(0, Math.min(100, num(grayEl ? grayEl.value : cfg.gray_percent))) };
  }
  function saveAccel(publish) {
    var body = collectAccelCfg();
    var highRiskOff = body.categories.filter(function (c) {
      return c.risk === 'high' && c.enabled;
    });
    var doSave = function () {
      api('/accel/config', { method: 'PUT', body: body }).then(function () {
        if (!publish) { toastG('加速配置已保存'); loadAccelCfg(); return null; }
        return api('/accel/publish', { method: 'POST',
          body: { gray_percent: body.gray_percent } }).then(function () {
          toastG('已按 ' + body.gray_percent + '% 灰度下发');
          loadAccelCfg(); loadAccelDeliveries(); loadAccelMetrics();
        });
      }).catch(function (e) { alertG(errText(e, publish ? '下发加速配置' : '保存加速配置')); });
    };
    if (publish && body.gray_percent >= 100) {
      return confirmG('灰度 100% 等于全量下发，全部用户立即收到新配置。确定全量下发？',
        { danger: true, okText: '全量下发' }).then(function (ok) { if (ok) doSave(); });
    }
    if (highRiskOff.length) {
      return confirmG('本次启用了高风险项：' + highRiskOff.map(function (c) { return c.name; }).join('、') +
        '。建议先小灰度观察。确定保存？', { okText: '保存' })
        .then(function (ok) { if (ok) doSave(); });
    }
    return doSave();
  }
  function loadAccelDeliveries() {
    var box = $id('v113AccelDeliveries'); if (!box) return;
    api('/accel/deliveries' + qs({ page: S.accel.page, size: 20 })).then(function (d) {
      var rows = listOf(d);
      box.innerHTML =
        '<table><thead><tr><th>时间</th><th>版本</th><th>灰度</th><th>操作人</th><th>说明</th><th>状态</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at'], '')) + '</td>' +
            '<td>' + escG(pick(r, ['version', 'config_version'], '')) + '</td>' +
            '<td>' + pct(pick(r, ['gray_percent'], null)) + '</td>' +
            '<td>' + escG(pick(r, ['admin_name', 'operator', 'created_by'], '')) + '</td>' +
            '<td><span class="v113-cell">' + escG(pick(r, ['note', 'summary', 'detail'], '')) + '</span></td>' +
            '<td>' + tag(pick(r, ['status'], '已下发'),
              String(pick(r, ['status'], '')).toLowerCase() === 'failed' ? 'red' : 'green') + '</td></tr>';
        }).join('') : emptyRow(6, '暂无下发记录')) +
        '</tbody></table>' + pager('accelDelPage', S.accel.page, totalOf(d, rows), 20);
    }).catch(function (e) { box.innerHTML = errBox(e, '配置下发记录', 'accelDelRetry'); });
  }

  /* ================= 4. 保活与推送管理 ================= */
  var VENDOR_DEFAULTS = [
    ['huawei', '华为推送'], ['honor', '荣耀推送'], ['xiaomi', '小米推送'],
    ['oppo', 'OPPO 推送'], ['vivo', 'vivo 推送'], ['meizu', '魅族推送'],
    ['fcm', '谷歌 FCM']
  ];
  function keepaliveCfgNorm(d) {
    d = d || {};
    var rawVendors = d.vendors || {};
    var vendorList = Array.isArray(rawVendors) ? rawVendors : VENDOR_DEFAULTS.map(function (pair) {
      var v = rawVendors[pair[0]] || {};
      return { key: pair[0], name: v.name || pair[1], enabled: boolOn(pick(v, ['enabled', 'on'], false)),
        app_id: pick(v, ['app_id', 'appid'], ''), app_key_set: boolOn(pick(v, ['app_key_set', 'key_set'], false)) };
    });
    if (Array.isArray(rawVendors)) {
      vendorList = rawVendors.map(function (v) {
        return { key: v.key, name: v.name || v.key, enabled: boolOn(pick(v, ['enabled', 'on'], false)),
          app_id: pick(v, ['app_id', 'appid'], ''),
          app_key_set: boolOn(pick(v, ['app_key_set', 'key_set'], !!v.app_key)) };
      });
    }
    var voip = d.voip || {};
    var hb = d.heartbeat || {};
    var call = d.call_policy || {};
    var degrade = d.degrade || {};
    return {
      enabled: boolOn(pick(d, ['enabled', 'master_on'], true)),
      vendors: vendorList,
      voip: { enabled: boolOn(pick(voip, ['enabled', 'on'], false)),
        wake_screen: boolOn(pick(voip, ['wake_screen'], true)),
        fullscreen: boolOn(pick(voip, ['fullscreen', 'full_screen'], true)) },
      heartbeat: { interval_sec: pick(hb, ['interval_sec', 'interval'], 25),
        timeout_sec: pick(hb, ['timeout_sec', 'timeout'], 10),
        retry: pick(hb, ['retry', 'retries'], 3) },
      call_policy: { ring_timeout_sec: pick(call, ['ring_timeout_sec'], 45),
        fallback_notify: boolOn(pick(call, ['fallback_notify'], true)),
        float_window: boolOn(pick(call, ['float_window', 'overlay'], true)) },
      degrade: { fail_threshold: pick(degrade, ['fail_threshold'], 5),
        window_minutes: pick(degrade, ['window_minutes'], 10),
        cooldown_minutes: pick(degrade, ['cooldown_minutes'], 30) }
    };
  }
  function tabV113Keepalive() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML =
      '<h2 style="margin-bottom:6px">保活与推送管理</h2>' +
      '<div class="v113-sub">厂商推送通道为配置位（需各厂商开发者账号与 SDK 接入后才真发送，现实际发送走浏览器离线推送+站内消息）；总开关关闭真停离线推送。AppKey 只写入不回显，留空即不修改。</div>' + /* fix1298 如实标注 */
      (canWrite('system') ? '' : readonlyNote('保活与推送配置')) +
      '<div id="v113KaStats"><div class="empty-tip">加载到达率中…</div></div>' +
      '<div class="card"><h3>通道与策略配置</h3><div id="v113KaCfg"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>测试推送</h3>' +
      '<div class="v113-filters"><input id="v113KaTestUid" type="number" placeholder="用户ID" style="width:120px">' +
      '<input class="grow" id="v113KaTestTitle" placeholder="标题" value="测试推送">' +
      '<input class="grow" id="v113KaTestBody" placeholder="内容" value="这是一条来自后台的测试推送">' +
      '<button class="primary" data-v113-act="kaTestPush">发送测试推送</button></div>' +
      '<div id="v113KaTestOut" class="b-meta">填用户ID后发送，结果（通道/回执）会显示在这里。</div></div>';
    loadKaStats(); loadKaCfg();
  }
  function loadKaStats() {
    var box = $id('v113KaStats'); if (!box) return;
    api('/keepalive/stats' + qs({ days: S.keepalive.days })).then(function (d) {
      var byVendor = (d.by_vendor || d.vendors || []).map(function (v) {
        return { name: pick(v, ['name', 'vendor', 'key']) + ' · 到达率 ' + pct(pick(v, ['rate', 'delivery_rate'], null)),
          count: pick(v, ['delivered', 'success', 'count'], 0) };
      });
      box.innerHTML =
        '<div class="metrics">' +
        metric('推送到达率', pct(pick(d, ['rate', 'delivery_rate'], null)),
          '到达 ' + pick(d, ['delivered', 'success'], 0) + ' / 发送 ' + pick(d, ['sent', 'total'], 0)) +
        metric('发送量', pick(d, ['sent', 'total'], 0), '近 ' + S.keepalive.days + ' 天') +
        metric('失败量', pick(d, ['failed', 'fail'], 0), '含令牌失效') +
        metric('来电唤醒成功率', pct(pick(d, ['call_wake_rate'], null)),
          '唤醒 ' + pick(d, ['call_wake_success'], 0) + ' 次') +
        '</div>' +
        (byVendor.length ? '<div class="card"><h3>各厂商到达量</h3>' + bars(byVendor) + '</div>' : '');
    }).catch(function (e) { box.innerHTML = errBox(e, '推送到达率统计', 'kaStatsRetry'); });
  }
  function loadKaCfg() {
    var box = $id('v113KaCfg'); if (!box) return;
    api('/keepalive/config').then(function (d) {
      S.keepalive.cfg = keepaliveCfgNorm(d);
      renderKaCfg();
    }).catch(function (e) {
      S.keepalive.cfg = keepaliveCfgNorm({});
      renderKaCfg();
      box.insertAdjacentHTML('afterbegin', errBox(e, '保活配置（以下为默认口径预览）', 'kaCfgRetry'));
    });
  }
  function renderKaCfg() {
    var box = $id('v113KaCfg'); if (!box || !S.keepalive.cfg) return;
    var cfg = S.keepalive.cfg;
    var dis = !canWrite('system');
    var numField = function (id, label, val, min, max) {
      return '<label>' + escG(label) + '<input id="' + id + '" type="number" min="' + min +
        '" max="' + max + '" value="' + escG(val) + '" ' + (dis ? 'disabled' : '') + '></label>';
    };
    box.innerHTML =
      swRow('v113KaMaster', '保活与推送总开关', '关闭后浏览器离线推送真停用（厂商通道为配置位未接 SDK），仅靠长连接与站内消息', cfg.enabled, dis) +
      '<div class="v113-sec">厂商通道</div>' +
      '<div class="v113-grid">' + cfg.vendors.map(function (v) {
        return '<div class="v113-preset"><div style="display:flex;align-items:center;gap:8px">' +
          '<b style="flex:1">' + escG(v.name) + '</b>' +
          (v.app_key_set ? tag('密钥已配置', 'green') : tag('未配置密钥', 'orange')) +
          '<input type="checkbox" class="sw" data-ka-vendor="' + escG(v.key) + '" ' +
          (v.enabled ? 'checked' : '') + (dis ? ' disabled' : '') + '></div>' +
          '<label style="display:block;font-size:12px;color:var(--sub);margin-top:10px">AppID' +
          '<input data-ka-appid="' + escG(v.key) + '" value="' + escG(v.app_id) +
          '" style="width:100%;margin-top:4px" ' + (dis ? 'disabled' : '') + '></label>' +
          '<label style="display:block;font-size:12px;color:var(--sub);margin-top:8px">AppKey' +
          '<input type="password" data-ka-appkey="' + escG(v.key) + '" placeholder="' +
          (v.app_key_set ? '已配置，留空不修改' : '填入厂商 AppKey') +
          '" style="width:100%;margin-top:4px" ' + (dis ? 'disabled' : '') + '></label></div>';
      }).join('') + '</div>' +
      '<div class="v113-sec">VoIP 来电</div>' +
      swRow('v113VoipOn', 'VoIP 通道', '来电走高优先级通道，息屏也能唤醒', cfg.voip.enabled, dis) +
      swRow('v113VoipWake', '息屏点亮屏幕', '来电时点亮屏幕展示接听界面', cfg.voip.wake_screen, dis) +
      swRow('v113VoipFull', '全屏来电界面', '关闭则降级为横幅通知', cfg.voip.fullscreen, dis) +
      '<div class="v113-sec">心跳参数</div><div class="form-grid">' +
      numField('v113HbInterval', '心跳间隔（秒）', cfg.heartbeat.interval_sec, 5, 300) +
      numField('v113HbTimeout', '心跳超时（秒）', cfg.heartbeat.timeout_sec, 3, 120) +
      numField('v113HbRetry', '失败重试次数', cfg.heartbeat.retry, 0, 10) +
      '</div>' +
      '<div class="v113-sec">来电策略</div>' +
      swRow('v113CallFloat', '悬浮窗接听入口', '无悬浮窗权限时自动降级普通通知', cfg.call_policy.float_window, dis) +
      swRow('v113CallFallback', '唤醒失败降级通知', 'VoIP 唤醒失败时补发普通推送 + 本地提醒', cfg.call_policy.fallback_notify, dis) +
      '<div class="form-grid">' +
      numField('v113CallRing', '响铃超时（秒）', cfg.call_policy.ring_timeout_sec, 10, 120) +
      '</div>' +
      '<div class="v113-sec">降级阈值</div><div class="form-grid">' +
      numField('v113DegFail', '连续失败次数触发降级', cfg.degrade.fail_threshold, 1, 100) +
      numField('v113DegWindow', '统计窗口（分钟）', cfg.degrade.window_minutes, 1, 1440) +
      numField('v113DegCool', '降级冷却（分钟）', cfg.degrade.cooldown_minutes, 1, 1440) +
      '</div>' +
      (dis ? '' : '<button class="primary" data-v113-act="kaSave">保存配置</button>');
  }
  function saveKaCfg() {
    var cfg = S.keepalive.cfg;
    var vendors = {};
    cfg.vendors.forEach(function (v) {
      var sw = document.querySelector('[data-ka-vendor="' + v.key + '"]');
      var appId = document.querySelector('[data-ka-appid="' + v.key + '"]');
      var appKey = document.querySelector('[data-ka-appkey="' + v.key + '"]');
      vendors[v.key] = { enabled: sw ? sw.checked : v.enabled,
        app_id: appId ? appId.value.trim() : v.app_id };
      if (appKey && appKey.value.trim()) vendors[v.key].app_key = appKey.value.trim();
    });
    var body = {
      enabled: $id('v113KaMaster').checked,
      vendors: vendors,
      voip: { enabled: $id('v113VoipOn').checked, wake_screen: $id('v113VoipWake').checked,
        fullscreen: $id('v113VoipFull').checked },
      heartbeat: { interval_sec: num($id('v113HbInterval').value),
        timeout_sec: num($id('v113HbTimeout').value), retry: num($id('v113HbRetry').value) },
      call_policy: { float_window: $id('v113CallFloat').checked,
        fallback_notify: $id('v113CallFallback').checked,
        ring_timeout_sec: num($id('v113CallRing').value) },
      degrade: { fail_threshold: num($id('v113DegFail').value),
        window_minutes: num($id('v113DegWindow').value),
        cooldown_minutes: num($id('v113DegCool').value) }
    };
    var doSave = function () {
      api('/keepalive/config', { method: 'PUT', body: body }).then(function () {
        toastG('保活与推送配置已保存'); loadKaCfg();
      }).catch(function (e) { alertG(errText(e, '保存保活配置')); });
    };
    if (!body.enabled) {
      return confirmG('关闭总开关后，厂商推送与 VoIP 来电唤醒都会停用，用户可能收不到消息与来电提醒。确定关闭？',
        { danger: true, okText: '确定关闭' }).then(function (ok) { if (ok) doSave(); });
    }
    return doSave();
  }
  function kaTestPush() {
    var uid = num($id('v113KaTestUid').value);
    var out = $id('v113KaTestOut');
    if (!uid) { out.textContent = '先填要接收测试推送的用户ID。'; return; }
    out.textContent = '发送中…';
    api('/keepalive/test-push', { method: 'POST', body: {
      user_id: uid, title: $id('v113KaTestTitle').value.trim() || '测试推送',
      body: $id('v113KaTestBody').value.trim() } }).then(function (d) {
      out.innerHTML = '已发送：通道 ' + escG(pick(d, ['vendor', 'channel'], '自动')) +
        ' · 回执 ' + escG(pick(d, ['receipt', 'message_id', 'id'], '-')) +
        ' · ' + escG(pick(d, ['msg', 'detail'], '请让该用户确认是否收到'));
      loadKaStats();
    }).catch(function (e) { out.textContent = errText(e, '测试推送'); });
  }

  /* ================= 5. 风控冷却配置 ================= */
  var COOLDOWN_ACTIONS = [
    ['login', '登录尝试'], ['face_verify', '人脸核验'], ['sms', '短信验证码'],
    ['pay', '支付/转账'], ['register', '注册'], ['message', '发消息']
  ];
  function cooldownCfgNorm(d) {
    d = d || {};
    var actions = d.actions || d.scopes || COOLDOWN_ACTIONS.map(function (a) { return a[0]; });
    if (actions && !Array.isArray(actions) && typeof actions === 'object') {
      actions = Object.keys(actions).filter(function (k) { return boolOn(actions[k]); });
    }
    return {
      enabled: boolOn(pick(d, ['enabled', 'on'], true)),
      duration_sec: pick(d, ['duration_sec', 'seconds', 'duration'], 30),
      granularity: pick(d, ['granularity', 'scope', 'dimension'], 'user_action'),
      fail_threshold: pick(d, ['fail_threshold', 'threshold'], 5),
      escalate_ban_threshold: pick(d, ['escalate_ban_threshold', 'ban_threshold'], 0),
      actions: actions
    };
  }
  function tabV113Cooldown() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML =
      '<h2 style="margin-bottom:6px">风控冷却配置</h2>' +
      '<div class="v113-sub">敏感动作连续失败后进入短时冷却（默认 30 秒），与永久封禁严格区分：冷却到期自动恢复，封禁须人工解除。</div>' +
      (canWrite('security') ? '' : readonlyNote('冷却配置与记录')) +
      '<div class="card"><h3>冷却规则</h3><div id="v113CdCfg"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>冷却记录</h3>' +
      '<div class="v113-filters"><input class="grow" id="v113CdQ" placeholder="账号 / 昵称 / 用户ID / IP" value="' + escG(S.cooldown.q) + '">' +
      '<select id="v113CdType"><option value="">全部类型</option>' +
      '<option value="cooldown"' + (S.cooldown.type === 'cooldown' ? ' selected' : '') + '>短时冷却</option>' +
      '<option value="ban"' + (S.cooldown.type === 'ban' ? ' selected' : '') + '>永久封禁</option></select>' +
      '<button data-v113-act="cdSearch">筛选</button></div>' +
      '<div id="v113CdRecords"><div class="empty-tip">加载中…</div></div></div>';
    loadCdCfg(); loadCdRecords();
  }
  function loadCdCfg() {
    var box = $id('v113CdCfg'); if (!box) return;
    api('/cooldown/config').then(function (d) {
      S.cooldown.cfg = cooldownCfgNorm(d);
      renderCdCfg();
    }).catch(function (e) {
      S.cooldown.cfg = cooldownCfgNorm({});
      renderCdCfg();
      box.insertAdjacentHTML('afterbegin', errBox(e, '冷却配置（以下为默认口径预览）', 'cdCfgRetry'));
    });
  }
  function renderCdCfg() {
    var box = $id('v113CdCfg'); if (!box || !S.cooldown.cfg) return;
    var cfg = S.cooldown.cfg;
    var dis = !canWrite('security');
    box.innerHTML =
      swRow('v113CdOn', '30 秒冷却总开关', '关闭后敏感动作失败不再进入短时冷却（永久封禁规则不受影响）', cfg.enabled, dis) +
      '<div class="form-grid">' +
      '<label>冷却时长（秒）<input id="v113CdSec" type="number" min="5" max="3600" value="' +
      escG(cfg.duration_sec) + '" ' + (dis ? 'disabled' : '') + '></label>' +
      '<label>触发粒度<select id="v113CdGran" ' + (dis ? 'disabled' : '') + '>' +
      [['user_action', '按用户+动作'], ['user', '按用户'], ['device', '按设备'], ['ip', '按 IP']]
        .map(function (o) {
          return '<option value="' + o[0] + '"' + (cfg.granularity === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></label>' +
      '<label>连续失败几次触发冷却<input id="v113CdFail" type="number" min="1" max="100" value="' +
      escG(cfg.fail_threshold) + '" ' + (dis ? 'disabled' : '') + '></label>' +
      '<label>冷却累计几次升级永久封禁（0=不升级）<input id="v113CdBan" type="number" min="0" max="100" value="' +
      escG(cfg.escalate_ban_threshold) + '" ' + (dis ? 'disabled' : '') + '></label>' +
      '</div>' +
      '<div class="v113-sec">适用动作</div><div class="v113-checks">' +
      COOLDOWN_ACTIONS.map(function (a) {
        return '<label><input type="checkbox" data-cd-action="' + a[0] + '" ' +
          (cfg.actions.indexOf(a[0]) >= 0 ? 'checked' : '') + (dis ? ' disabled' : '') + '>' + a[1] + '</label>';
      }).join('') + '</div>' +
      (dis ? '' : '<div style="margin-top:14px"><button class="primary" data-v113-act="cdSave">保存冷却规则</button></div>');
  }
  function saveCdCfg() {
    var body = {
      enabled: $id('v113CdOn').checked,
      duration_sec: Math.max(5, num($id('v113CdSec').value) || 30),
      granularity: $id('v113CdGran').value,
      fail_threshold: Math.max(1, num($id('v113CdFail').value) || 5),
      escalate_ban_threshold: Math.max(0, num($id('v113CdBan').value)),
      actions: Array.prototype.map.call(
        document.querySelectorAll('[data-cd-action]:checked'),
        function (el) { return el.dataset.cdAction; })
    };
    if (body.enabled && !body.actions.length) {
      return alertG('至少勾选一个适用动作，否则冷却规则不会对任何动作生效。');
    }
    var doSave = function () {
      api('/cooldown/config', { method: 'PUT', body: body }).then(function () {
        toastG('冷却规则已保存'); loadCdCfg();
      }).catch(function (e) { alertG(errText(e, '保存冷却规则')); });
    };
    if (body.escalate_ban_threshold > 0) {
      return confirmG('已设置冷却累计 ' + body.escalate_ban_threshold +
        ' 次自动升级为永久封禁，误伤后须人工在下方记录里解除。确定保存？', { okText: '保存' })
        .then(function (ok) { if (ok) doSave(); });
    }
    return doSave();
  }
  function loadCdRecords() {
    var box = $id('v113CdRecords'); if (!box) return;
    api('/cooldown/records' + qs({ q: S.cooldown.q, type: S.cooldown.type,
      page: S.cooldown.page, size: 20 })).then(function (d) {
      var rows = listOf(d);
      var writable = canWrite('security');
      box.innerHTML =
        '<table><thead><tr><th>类型</th><th>用户</th><th>动作/原因</th><th>开始</th><th>到期/剩余</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var isBan = ['ban', 'banned', 'permanent'].indexOf(
            String(pick(r, ['type', 'kind'], '')).toLowerCase()) >= 0 || r.permanent === true;
          var until = pick(r, ['until', 'expire_at', 'ends_at'], '');
          var remain = pick(r, ['remaining_sec', 'remain_sec'], null);
          var active = boolOn(pick(r, ['active'], true)) &&
            String(pick(r, ['status'], 'active')).toLowerCase() === 'active';
          return '<tr><td>' + (isBan ? tag('永久封禁', 'red') : tag('短时冷却', 'orange')) + '</td>' +
            '<td>' + escG(pick(r, ['username', 'nickname'], '')) +
            '<div class="b-meta">' + escG(pick(r, ['account'], '')) + ' · ID ' + escG(pick(r, ['user_id'], '')) +
            (r.ip ? ' · ' + escG(r.ip) : '') + '</div></td>' +
            '<td><span class="v113-cell">' + escG(pick(r, ['action'], '')) +
            (r.reason ? ' · ' + escG(r.reason) : '') + '</span></td>' +
            '<td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'started_at'], '')) + '</td>' +
            '<td style="white-space:nowrap">' + (isBan ? '不自动到期'
              : fmtTG(until) + (remain != null && active ? '<div class="b-meta">剩 ' + escG(remain) + ' 秒</div>' : '')) + '</td>' +
            '<td>' + (active ? tag('生效中', 'orange') : tag('已结束', 'green')) + '</td>' +
            '<td>' + (writable && active
              ? '<button class="tbtn" data-v113-act="cdRelease" data-id="' + escG(pick(r, ['id'], '')) +
                '" data-ban="' + (isBan ? '1' : '0') + '">' + (isBan ? '解除封禁' : '提前解除冷却') + '</button>'
              : '') + '</td></tr>';
        }).join('') : emptyRow(7, '暂无冷却/封禁记录')) +
        '</tbody></table>' + pager('cdPage', S.cooldown.page, totalOf(d, rows), 20);
    }).catch(function (e) { box.innerHTML = errBox(e, '冷却记录', 'cdRecordsRetry'); });
  }
  function cdRelease(id, isBan) {
    confirmG(isBan ? '解除这条永久封禁？解除后该用户恢复正常，操作记入审计。'
                   : '提前解除这条短时冷却？解除后可立即重试该动作。',
      { danger: isBan, okText: '解除' }).then(function (ok) {
      if (!ok) return;
      api('/cooldown/records/' + encodeURIComponent(id) + '/release',
        { method: 'POST', body: {} }).then(function () {
        toastG(isBan ? '封禁已解除' : '冷却已解除');
        loadCdRecords();
      }).catch(function (e) { alertG(errText(e, '解除冷却/封禁')); });
    });
  }

  /* ================= 6. v113 审计日志 ================= */
  function tabV113Audit() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML =
      '<h2 style="margin-bottom:6px">审计日志（v1.13）</h2>' +
      '<div class="v113-sub">v1.13 新增能力的全部后台操作留痕：人脸原图查看/删除、设备拉黑、配置下发、推送测试、冷却解除等。审计不可删除。</div>' +
      '<div class="card"><div class="v113-filters">' +
      '<input class="grow" id="v113AuditQ" placeholder="关键词：对象 / 详情 / IP" value="' + escG(S.audit.q) + '">' +
      '<input id="v113AuditAction" placeholder="动作，如 face.photo.delete" value="' + escG(S.audit.action) + '" style="width:200px">' +
      '<input id="v113AuditAdmin" placeholder="操作人账号" value="' + escG(S.audit.admin) + '" style="width:140px">' +
      '<input id="v113AuditFrom" type="date" value="' + escG(S.audit.from) + '">' +
      '<input id="v113AuditTo" type="date" value="' + escG(S.audit.to) + '">' +
      '<button class="primary" data-v113-act="auditSearch">查询</button>' +
      '<button data-v113-act="auditExport">导出 CSV</button></div>' +
      '<div id="v113AuditList"><div class="empty-tip">加载中…</div></div></div>';
    loadAudit();
  }
  function loadAudit() {
    var box = $id('v113AuditList'); if (!box) return;
    api('/audit' + qs({ q: S.audit.q, action: S.audit.action, admin: S.audit.admin,
      from: S.audit.from, to: S.audit.to, page: S.audit.page, size: S.audit.size })).then(function (d) {
      var rows = listOf(d);
      S.audit.rows = rows;
      box.innerHTML =
        '<table><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th><th>IP</th><th>操作</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r, i) {
          var detail = pick(r, ['detail', 'summary', 'message'], '');
          var detailTxt = typeof detail === 'object' ? JSON.stringify(detail) : String(detail);
          return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at'], '')) + '</td>' +
            '<td>' + escG(pick(r, ['admin_name', 'admin_account', 'operator'], '')) + '</td>' +
            '<td>' + tag(pick(r, ['action'], ''), 'blue') + '</td>' +
            '<td>' + escG(pick(r, ['target_type'], '')) + ' ' + escG(pick(r, ['target_id'], '')) + '</td>' +
            '<td><span class="v113-cell">' + escG(detailTxt.slice(0, 120)) +
            (detailTxt.length > 120 ? '…' : '') + '</span></td>' +
            '<td>' + escG(pick(r, ['ip'], '')) + '</td>' +
            '<td><button class="tbtn" data-v113-act="auditDetail" data-idx="' + i + '">看全文</button></td></tr>';
        }).join('') : emptyRow(7, '没有符合条件的审计记录')) +
        '</tbody></table>' + pager('auditPage', S.audit.page, totalOf(d, rows), S.audit.size);
    }).catch(function (e) { box.innerHTML = errBox(e, 'v113 审计日志', 'auditRetry'); });
  }

  /* ================= 注册：菜单注入 + switchTab 拦截 ================= */
  var ICON = function (paths) {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  };

  /* ================= (v1.14.2) 兑换码管理 ================= */
  function redeemApi(path, opts) {
    opts = opts || {};
    if (typeof afetch === 'function') return afetch('/admin/api' + path, opts);
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    return fetch('/admin/api' + path, { method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || (d.code !== undefined && d.code !== 0)) throw new Error(d.msg || '请求失败');
        return d.data !== undefined ? d.data : d;
      }); });
  }
  var REDEEM_TYPES = [['coins', '金币（分）'], ['points', '点券'], ['growth', '成长值'],
    ['svip_days', 'SVIP 天数'], ['vip_days', 'VIP 天数'], ['item', '实物/自定义']];
  function tabV113Redeem() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:6px">兑换码管理</h2>'
      + '<div class="v113-sub">添加或批量生成兑换码，用户在奖品仓库输入兑换码即可核销到账。防重复核销、过期与伪造，全部留审计。</div>'
      + '<div class="card"><h3>生成兑换码</h3><div class="form-grid">'
      + '<label>奖励名称<input id="rcLabel" placeholder="如 新年红包"></label>'
      + '<label>奖励类型<select id="rcType">' + REDEEM_TYPES.map(function (t) {
          return '<option value="' + t[0] + '">' + t[1] + '</option>'; }).join('') + '</select></label>'
      + '<label>数量（金币填分，100分=¥1）<input id="rcAmount" type="number" min="0" value="100"></label>'
      + '<label>生成个数<input id="rcCount" type="number" min="1" max="500" value="1"></label>'
      + '<label>每码可核销次数<input id="rcTotal" type="number" min="1" value="1"></label>'
      + '<label>每人限领次数<input id="rcPerUser" type="number" min="1" value="1"></label>'
      + '<label>有效期天数（0=长期）<input id="rcDays" type="number" min="0" value="90"></label>'
      + '<label>指定兑换码（留空自动生成）<input id="rcCode" placeholder="XC-XXXX-XXXX-XXXX"></label>'
      + '</div><div style="margin-top:12px"><button data-v113-act="redeemCreate">生成兑换码</button></div>'
      + '<div id="rcCreated" style="margin-top:12px"></div></div>'
      + '<div class="card"><h3>兑换码列表</h3>'
      + '<div class="v113-filters"><input class="grow" id="rcQ" placeholder="兑换码 / 奖励名称">'
      + '<button data-v113-act="redeemSearch">搜索</button><button data-v113-act="redeemRecords">核销记录</button></div>'
      + '<div id="rcList"><div class="empty-tip">加载中…</div></div></div>';
    loadRedeemCodes();
  }
  function loadRedeemCodes() {
    var box = $id('rcList'); if (!box) return;
    var q = ($id('rcQ') && $id('rcQ').value.trim()) || '';
    redeemApi('/redeem-codes?size=50' + (q ? '&q=' + encodeURIComponent(q) : '')).then(function (d) {
      var list = d.list || [];
      var head = d.stats ? '<div class="v113-sub">共 ' + d.stats.total + ' 个码 · 已核销 ' + d.stats.used
        + ' 次 · 核销记录 ' + d.stats.records + ' 条 · 仓库未领取 ' + d.stats.warehouse_unclaimed + ' 件</div>' : '';
      if (!list.length) { box.innerHTML = head + '<div class="empty-tip">暂无兑换码，先在上方生成。</div>'; return; }
      box.innerHTML = head + '<div style="overflow-x:auto"><table><thead><tr><th>兑换码</th><th>奖励</th><th>已用/上限</th><th>每人限领</th><th>有效期</th><th>状态</th><th>来源</th><th>操作</th></tr></thead><tbody>'
        + list.map(function (r) {
            var expired = r.expires_at && r.expires_at < Date.now();
            var typeName = (REDEEM_TYPES.find(function (t) { return t[0] === r.reward_type; }) || [])[1] || r.reward_type;
            return '<tr><td><b>' + escG(r.code) + '</b></td><td>' + escG(r.label || typeName) + '<br><span class="v113-tag">' + escG(typeName) + ' × ' + escG(r.amount) + '</span></td>'
              + '<td>' + r.used_count + ' / ' + r.total_limit + '</td><td>' + r.per_user_limit + '</td>'
              + '<td>' + (r.expires_at ? fmtTG(r.expires_at) : '长期') + '</td>'
              + '<td>' + (!r.enabled ? tag('已停用', 'red') : expired ? tag('已过期', 'orange') : tag('启用中', 'green')) + '</td>'
              + '<td>' + escG(r.source === 'warehouse' ? '仓库奖品' : '后台生成') + '</td>'
              + '<td><button data-v113-act="redeemToggle" data-id="' + r.id + '" data-on="' + (r.enabled ? 0 : 1) + '">' + (r.enabled ? '停用' : '启用') + '</button> '
              + '<button data-v113-act="redeemCodeRecords" data-id="' + r.id + '">记录</button> '
              + '<button data-v113-act="redeemDelete" data-id="' + r.id + '">删除</button></td></tr>';
          }).join('') + '</tbody></table></div>';
    }).catch(function (e) { box.innerHTML = errBox(e, '兑换码列表', 'redeemSearch'); });
  }
  function redeemCreate() {
    var days = num($id('rcDays').value);
    redeemApi('/redeem-codes', { method: 'POST', body: {
      label: $id('rcLabel').value.trim(), reward_type: $id('rcType').value,
      amount: num($id('rcAmount').value), count: num($id('rcCount').value) || 1,
      total_limit: num($id('rcTotal').value) || 1, per_user_limit: num($id('rcPerUser').value) || 1,
      expires_at: days > 0 ? Date.now() + days * 86400000 : 0,
      code: $id('rcCode').value.trim() || undefined,
    } }).then(function (d) {
      var codes = (d.created || []).map(function (x) { return x.code; });
      $id('rcCreated').innerHTML = '<div class="v113-note">已生成 ' + codes.length + ' 个兑换码：<br><b>'
        + codes.map(escG).join('<br>') + '</b></div>';
      toastG('兑换码已生成');
      loadRedeemCodes();
    }).catch(function (e) { alertG(errText(e, '生成兑换码')); });
  }
  function showRedeemRecords(path, title) {
    redeemApi(path).then(function (d) {
      var list = d.list || [];
      openSheet('<h3>' + escG(title) + '</h3>' + (list.length
        ? list.map(function (r) {
            return '<div class="v113-bar"><span class="nm">' + escG(r.code || ('码#' + r.code_id)) + '</span>'
              + '<span style="flex:1">' + escG(r.username || r.account || ('用户' + r.user_id)) + ' · '
              + escG(r.reward_type) + ' × ' + escG(r.amount) + '</span><span>' + fmtTG(r.created_at) + '</span></div>';
          }).join('')
        : '<div class="empty-tip">暂无核销记录</div>')
        + '<div style="margin-top:14px"><button data-v113-act="sheetClose">关闭</button></div>');
    }).catch(function (e) { alertG(errText(e, title)); });
  }


  /* ================= (v1.14.4) 抽奖账户管理 ================= */
  function tabV113WheelAccount() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:6px">抽奖账户</h2>'
      + '<div class="v113-sub">双转盘共用抽奖账户：用户钱包充值（验支付密码）、付费抽秒扣、提现回钱包（验密码）。这里改单次价/免费次数/开关，看全部流水。付费价保存时按双转盘期望回算返奖率，须在 30%–85% 内（默认 ¥10/次约 63%–66%），超界拒绝保存。</div>'
      + '<div class="card"><h3>转盘配置</h3><div class="form-grid">'
      + '<label>每日免费次数（双转盘共享）<input id="waDaily" type="number" min="0" value="10"></label>'
      + '<label>付费抽单次价（元）<input id="waPrice" type="number" min="0" step="0.01" value="10"></label>'
      + '<label>付费抽开关<select id="waPaidOn"><option value="1">开启</option><option value="0">关闭</option></select></label>'
      + '<label>每日付费上限（0=不限）<input id="waPaidLimit" type="number" min="0" value="0"></label>'
      + '</div><div style="margin-top:12px"><button data-v113-act="wheelAccountSave">保存配置</button></div></div>'
      + '<div class="card"><h3>账户流水</h3>'
      + '<div class="v113-filters"><input class="grow" id="waQ" placeholder="账号 / 昵称 / 用户ID">'
      + '<button data-v113-act="wheelAccountSearch">搜索</button></div>'
      + '<div id="waList"><div class="empty-tip">加载中…</div></div></div>';
    loadWheelAccount();
  }
  function loadWheelAccount() {
    var box = $id('waList'); if (!box) return;
    var q = ($id('waQ') && $id('waQ').value.trim()) || '';
    redeemApi('/v113/wheel/account-ledger?size=50' + (q ? '&q=' + encodeURIComponent(q) : '')).then(function (d) {
      if (d.config) {
        if ($id('waDaily')) $id('waDaily').value = d.config.daily_limit;
        if ($id('waPrice')) $id('waPrice').value = (d.config.paid_price_cents / 100);
        if ($id('waPaidOn')) $id('waPaidOn').value = String(d.config.paid_enabled ? 1 : 0);
        if ($id('waPaidLimit')) $id('waPaidLimit').value = d.config.paid_daily_limit;
      }
      var s = d.stats || {};
      var yuan = function (c) { return '¥' + ((Number(c) || 0) / 100).toFixed(2); };
      var head = '<div class="v113-sub">账户 ' + (s.accounts || 0) + ' 个 · 总余额 ' + yuan(s.total_balance_cents)
        + ' · 累计充值 ' + yuan(s.deposit_cents) + ' · 累计付费抽扣费 ' + yuan(s.spin_cents)
        + ' · 累计提现 ' + yuan(s.withdraw_cents) + '</div>';
      var typeName = { deposit: '充值', withdraw: '提现', spin: '付费抽奖', exchange: '兑换次数' };
      var list = d.list || [];
      if (!list.length) { box.innerHTML = head + '<div class="empty-tip">暂无流水</div>'; return; }
      box.innerHTML = head + '<div style="overflow-x:auto"><table><thead><tr><th>时间</th><th>用户</th><th>类型</th><th>金额</th><th>余额</th><th>备注</th></tr></thead><tbody>'
        + list.map(function (r) {
            return '<tr><td>' + fmtTG(r.created_at) + '</td><td>' + escG(r.username || r.account || ('用户' + r.user_id)) + '</td>'
              + '<td>' + escG(typeName[r.type] || r.type) + '</td>'
              + '<td>' + (r.delta_cents >= 0 ? '+' : '') + yuan(r.delta_cents) + '</td>'
              + '<td>' + yuan(r.balance_after_cents) + '</td><td>' + escG(r.note || r.ref || '') + '</td></tr>';
          }).join('') + '</tbody></table></div>';
    }).catch(function (e) { box.innerHTML = errBox(e, '抽奖账户流水', 'wheelAccountSearch'); });
  }
  function saveWheelAccountCfg() {
    redeemApi('/v113/wheel/config', { method: 'PUT', body: {
      daily_limit: num($id('waDaily').value),
      paid_price_cents: Math.round(Number($id('waPrice').value || 10) * 100),
      paid_enabled: Number($id('waPaidOn').value),
      paid_daily_limit: num($id('waPaidLimit').value),
    } }).then(function () { toastG('抽奖配置已保存'); loadWheelAccount(); })
      .catch(function (e) { alertG(errText(e, '保存抽奖配置')); });
  }


  /* v1.16.5 人脸算法优化授权统计（只脱敏统计，无原图/向量） */
  function tabV1165FaceOptin() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:6px">人脸算法优化授权</h2><div class="v113-sub">默认不参与，用户独立勾选同意才参与；只存脱敏统计（姿态/光线/质量桶/成败），无原图、无特征向量、无跨用户人脸库。</div><div id="v1165OptinBox">加载中…</div>';
    return afetch('/admin/api/v1165/face-optin').then(function (d) {
      d = (d && d.data) || d || {};
      var box = $id('v1165OptinBox'); if (!box) return;
      box.innerHTML = '<div class="card"><b>参与人数</b> ' + (d.participants||0) + ' · <b>已关闭</b> ' + (d.withdrawn||0) +
        ' · <b>脱敏样本</b> ' + (d.samples||0) + '（成功 ' + (d.sample_ok||0) + '）· <b>清除记录</b> ' + (d.clears||0) + ' 次 · 同意版本 ' + escG(d.consent_version||'') + '</div>' +
        '<div class="card"><b>按姿态</b><br>' + ((d.by_pose||[]).map(function(r){return escG(r.pose)+': '+r.c+' 条，成功 '+r.okc;}).join('<br>') || '暂无样本') + '</div>' +
        '<div class="card"><b>审计（最近100条）</b><div style="overflow-x:auto"><table><thead><tr><th>时间</th><th>用户ID</th><th>动作</th><th>详情</th></tr></thead><tbody>' +
        (d.audit||[]).map(function(r){return '<tr><td>'+fmtTG(r.created_at)+'</td><td>'+r.user_id+'</td><td>'+escG(r.action)+'</td><td>'+escG(r.detail)+'</td></tr>';}).join('') +
        '</tbody></table></div></div>';
    }).catch(function (e) { var box=$id('v1165OptinBox'); if(box) box.innerHTML = errBox(e, '人脸算法优化授权', 'pageRetry'); });
  }

  function tabV1170Algo(){
    var c=$id('tabContent');if(!c)return;
    c.innerHTML='<h2 style="margin-bottom:6px">算法中心</h2><div class="v113-sub">BM25搜索、快刷赛马、亲密度、群活跃、股票洞察、dHash去重权重可调；聚合统计经差分隐私加噪，不回精确值。</div><div id="v1170AlgoBox">加载中…</div>';
    return afetch('/admin/api/algo/center').then(function(d){d=(d&&d.data)||d||{};var box=$id('v1170AlgoBox');if(!box)return;
      box.innerHTML='<div class="card"><b>差分隐私聚合</b><pre style="white-space:pre-wrap">'+escG(JSON.stringify(d.stats||d,null,2))+'</pre></div>'+
      '<div class="card"><b>权重配置（JSON，保存热生效）</b><textarea id="v1170AlgoCfg" rows="8" style="width:100%">'+escG(JSON.stringify(d.config||{},null,2))+'</textarea><br><button class="btn" onclick="window.__v1170SaveAlgo()">保存权重</button></div>'+
      '<div class="card"><b>引擎清单</b><br>'+escG((d.engines||[]).join('、'))+'</div>';
    }).catch(function(e){var box=$id('v1170AlgoBox');if(box)box.innerHTML=errBox(e,'算法中心','pageRetry');});
  }
  window.__v1170SaveAlgo=function(){try{var v=JSON.parse($id('v1170AlgoCfg').value);afetch('/admin/api/algo/center/config',{method:'PUT',body:v}).then(function(){toastG('算法权重已保存');tabV1170Algo();}).catch(function(e){alertG(errText(e,'保存算法权重'));});}catch(e){alertG('JSON格式不对');}};
  /* tab: [分组, 名称, 渲染函数, 权限模块, 锚点tab（插在其后）, 图标] */
  var PAGES = {
    v113face: ['安全', '人脸图片管理', tabV113Face, 'security', 'secguard',
      ICON('<circle cx="12" cy="10" r="3.2"/><path d="M5.5 20c.8-3 3.4-4.6 6.5-4.6s5.7 1.6 6.5 4.6"/><path d="M3.5 8.5V5a1.5 1.5 0 0 1 1.5-1.5h3.5M15.5 3.5H19A1.5 1.5 0 0 1 20.5 5v3.5M20.5 15.5V19a1.5 1.5 0 0 1-1.5 1.5h-3.5M8.5 20.5H5A1.5 1.5 0 0 1 3.5 19v-3.5"/>')],
    v113device: ['安全', '设备与登录管理', tabV113Device, 'security', 'devices',
      ICON('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 5h3M11 18.5h2"/>')],
    v113cooldown: ['安全', '风控冷却配置', tabV113Cooldown, 'security', 'blacklist',
      ICON('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>')],
    v113accel: ['概览', '加速引擎配置', tabV113Accel, 'system', 'perfadm',
      ICON('<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>')],
    v113keepalive: ['系统', '保活与推送管理', tabV113Keepalive, 'system', 'channelManage',
      ICON('<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>')],
    v113wheelaccount: ['运营', '抽奖账户', tabV113WheelAccount, 'content', 'v113redeem',
      ICON('<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="2.5"/>')],
    v113redeem: ['运营', '兑换码管理', tabV113Redeem, 'content', 'v113audit',
      ICON('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h4"/>')],
    v1165optin: ['安全', '人脸算法优化授权', tabV1165FaceOptin, 'security', 'v113face',
      ICON('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>')],
    v1170algo: ['系统', '算法中心', tabV1170Algo, 'system', 'v113accel',
      ICON('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>')],
    v113audit: ['系统', '审计日志（v1.13）', tabV113Audit, 'logs', 'logs',
      ICON('<path d="M8.5 6H21M8.5 12H21M8.5 18H21"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>')]
  };
  window.tabV113Face = tabV113Face;
  window.tabV113Device = tabV113Device;
  window.tabV113Accel = tabV113Accel;
  window.tabV113Keepalive = tabV113Keepalive;
  window.tabV113Cooldown = tabV113Cooldown;
  window.tabV113Audit = tabV113Audit;
  window.tabV1165FaceOptin = tabV1165FaceOptin;
  window.tabV113Redeem = tabV113Redeem;
  window.tabV113WheelAccount = tabV113WheelAccount;

  function openPage(tab) {
    var p = PAGES[tab]; if (!p) return;
    /* 站长恒放行；普通管理员以服务端可见菜单清单为准（与 ops4 同口径） */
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
    var c = $id('tabContent');
    if (c) c.innerHTML = '<div class="card">加载中…</div>';
    try {
      var r = p[2]();
      if (r && r.catch) r.catch(function (e) { pageFail(tab, e); });
      return r;
    } catch (e) { pageFail(tab, e); }
  }
  function pageFail(tab, e) {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:12px">' + escG(PAGES[tab][1]) + '</h2>' +
      errBox(e, PAGES[tab][1], 'pageRetry') ;
    var btn = c.querySelector('[data-v113-act="pageRetry"]');
    if (btn) btn.dataset.tab = tab;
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
      b.innerHTML = p[5] + escG(p[1]);
      b.onclick = function () { openPage(tab); };
      /* 人脸页优先贴在既有人脸管控中心之后 */
      var anchor = (tab === 'v113face' && $id('navFace28')) ||
        nav.querySelector('button[data-tab="' + p[4] + '"]');
      if (anchor && anchor.nextSibling) nav.insertBefore(b, anchor.nextSibling);
      else if (anchor) nav.appendChild(b);
      else {
        var who = nav.querySelector('.who');
        if (who) nav.insertBefore(b, who); else nav.appendChild(b);
      }
    });
    /* 补登记权限模块，供 applyPermVisibility 与权限不足页文案使用 */
    if (window.TAB_PERM) {
      Object.keys(PAGES).forEach(function (tab) { window.TAB_PERM[tab] = PAGES[tab][3]; });
    }
    if (typeof window.applyPermVisibility === 'function' && me()) {
      try { window.applyPermVisibility(); } catch (e) {}
    }
    return true;
  }
  function wrapSwitchTab() {
    if (window.__v113Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__v113Wrapped = true;
    window.switchTab = function (tab) {
      if (PAGES[tab]) return openPage(tab);
      return raw(tab);
    };
    return true;
  }
  /* admin.js / 次级模块懒加载时序不定：注入与拦截都做有限次重试 */
  var tries = 0;
  (function boot() {
    var navOk = injectNav();
    var wrapOk = wrapSwitchTab();
    tries++;
    if ((!navOk || !wrapOk) && tries < 40) setTimeout(boot, 300);
  })();
  document.addEventListener('DOMContentLoaded', function () { injectNav(); wrapSwitchTab(); });

  /* ================= 全局动作分发（动态区块免重复绑定） ================= */
  var ACTIONS = {
    pageRetry: function (el) { openPage(el.dataset.tab); },
    redeemCreate: function () { redeemCreate(); },
    wheelAccountSearch: function () { loadWheelAccount(); },
    wheelAccountSave: function () { saveWheelAccountCfg(); },
    redeemSearch: function () { loadRedeemCodes(); },
    redeemToggle: function (el) {
      redeemApi('/redeem-codes/' + el.dataset.id, { method: 'PUT', body: { enabled: Number(el.dataset.on) } })
        .then(loadRedeemCodes).catch(function (e) { alertG(errText(e, '启停兑换码')); });
    },
    redeemDelete: function (el) {
      redeemApi('/redeem-codes/' + el.dataset.id, { method: 'DELETE' })
        .then(loadRedeemCodes).catch(function (e) { alertG(errText(e, '删除兑换码')); });
    },
    redeemCodeRecords: function (el) { showRedeemRecords('/redeem-codes/' + el.dataset.id + '/records', '该兑换码核销记录'); },
    redeemRecords: function () { showRedeemRecords('/redeem-records', '全部核销记录'); },
    sheetClose: function () { closeSheet(); },
    /* 人脸 */
    faceCfgRetry: loadFaceCfg, faceCfgSave: saveFaceCfg,
    faceReport: loadFaceReport,
    faceSearch: function () { S.face.q = $id('v113FaceQ').value.trim(); S.face.page = 1; loadFaceUsers(); },
    faceUsersRetry: loadFaceUsers,
    faceUsersPage: function (el) { S.face.page = Math.max(1, num(el.dataset.page)); loadFaceUsers(); },
    facePhotos: function (el) {
      loadFacePhotos({ id: el.dataset.id, account: el.dataset.account, name: el.dataset.name });
    },
    facePhotosRetry: function () { if (S.face.user) loadFacePhotos(S.face.user); },
    facePhotoDel: function (el) { delFacePhoto(el.dataset.id, el.dataset.label); },
    facePhotosClear: clearFacePhotos,
    faceBlSearch: function () { S.face.blQ = $id('v113BlQ').value.trim(); S.face.blPage = 1; loadFaceBl(); },
    faceBlRetry: loadFaceBl,
    faceBlPage: function (el) { S.face.blPage = Math.max(1, num(el.dataset.page)); loadFaceBl(); },
    faceBlAdd: function () {
      var uid = num($id('v113BlUid').value);
      if (!uid) return alertG('先填要加入黑名单的用户ID。');
      confirmG('把用户 ID ' + uid + ' 加入人脸黑名单？其将无法录入与使用人脸功能（密码登录不受影响）。',
        { danger: true, okText: '加入黑名单' }).then(function (ok) {
        if (!ok) return;
        api('/face/blacklist', { method: 'POST',
          body: { user_id: uid, reason: $id('v113BlReason').value.trim() } }).then(function () {
          toastG('已加入黑名单'); loadFaceBl(); loadFaceUsers();
        }).catch(function (e) { alertG(errText(e, '加入黑名单')); });
      });
    },
    faceBlDel: function (el) {
      confirmG('把该用户移出人脸黑名单？移出后可重新录入与使用人脸。', { okText: '移出' })
        .then(function (ok) {
          if (!ok) return;
          api('/face/blacklist/' + encodeURIComponent(el.dataset.id), { method: 'DELETE' })
            .then(function () { toastG('已移出黑名单'); loadFaceBl(); loadFaceUsers(); })
            .catch(function (e) { alertG(errText(e, '移出黑名单')); });
        });
    },
    faceLogSearch: function () {
      S.face.logQ = $id('v113FaceLogQ').value.trim();
      S.face.logResult = $id('v113FaceLogResult').value;
      S.face.logPage = 1; loadFaceLogs();
    },
    faceLogsRetry: loadFaceLogs,
    faceLogsPage: function (el) { S.face.logPage = Math.max(1, num(el.dataset.page)); loadFaceLogs(); },
    /* 设备与登录 */
    devStatsRetry: loadDevStats,
    devSearch: function () {
      S.device.q = $id('v113DevQ').value.trim();
      S.device.platform = $id('v113DevPlatform').value;
      S.device.status = $id('v113DevStatus').value;
      S.device.page = 1; loadDevList();
    },
    devListRetry: loadDevList,
    devPage: function (el) { S.device.page = Math.max(1, num(el.dataset.page)); loadDevList(); },
    devDetail: function (el) { devDetail(el.dataset.id); },
    devBlock: function (el) { devBlock(el.dataset.id, true); },
    devUnblock: function (el) { devBlock(el.dataset.id, false); },
    devExport: function () {
      exportCsv('/device/export.csv' + qs({ q: S.device.q, platform: S.device.platform, status: S.device.status }),
        'v113-devices.csv',
        ['设备ID', '品牌', '型号', '账号', '平台', 'IP', '定位', '状态', '最近活跃'],
        S.device.rows.map(function (r) {
          return [pick(r, ['device_id', 'id'], ''), r.brand, r.model, r.account, r.platform,
            r.ip, pick(r, ['location', 'city'], ''),
            boolOn(pick(r, ['blocked'], false)) ? '已拉黑' : '正常',
            fmtTG(pick(r, ['last_seen_at'], ''))];
        }));
    },
    loginSearch: function () {
      S.device.logQ = $id('v113LoginQ').value.trim();
      S.device.logResult = $id('v113LoginResult').value;
      S.device.logRisk = $id('v113LoginRisk').value;
      S.device.logPage = 1; loadLoginList();
    },
    loginRetry: loadLoginList,
    loginPage: function (el) { S.device.logPage = Math.max(1, num(el.dataset.page)); loadLoginList(); },
    loginExport: function () {
      exportCsv('/login-history/export.csv' + qs({ q: S.device.logQ, result: S.device.logResult, risk: S.device.logRisk }),
        'v113-login-history.csv',
        ['时间', '账号', '方式', '结果', '设备', 'IP', '定位', '风险'],
        S.device.logRows.map(function (r) {
          return [fmtTG(pick(r, ['created_at'], '')), r.account, pick(r, ['method'], ''),
            pick(r, ['result'], ''), pick(r, ['model', 'platform'], ''), r.ip,
            pick(r, ['location', 'city'], ''), pick(r, ['risk_level', 'risk'], '')];
        }));
    },
    ipSearch: function () { S.device.ipQ = $id('v113IpQ').value.trim(); S.device.ipPage = 1; loadIpList(); },
    ipRetry: loadIpList,
    ipPage: function (el) { S.device.ipPage = Math.max(1, num(el.dataset.page)); loadIpList(); },
    ipExport: function () {
      exportCsv('/device/ip-locations/export.csv' + qs({ q: S.device.ipQ }),
        'v113-ip-locations.csv',
        ['IP', '定位', '用户数', '设备数', '最近出现', '风险'],
        S.device.ipRows.map(function (r) {
          return [r.ip, pick(r, ['location', 'city'], ''), pick(r, ['user_count'], ''),
            pick(r, ['device_count'], ''), fmtTG(pick(r, ['last_seen_at'], '')),
            pick(r, ['risk_level', 'risk'], '')];
        }));
    },
    /* 加速 */
    accelMetricsRetry: loadAccelMetrics,
    accelCfgRetry: loadAccelCfg,
    accelSave: function () { saveAccel(false); },
    accelPublish: function () { saveAccel(true); },
    accelDelRetry: loadAccelDeliveries,
    accelDelPage: function (el) { S.accel.page = Math.max(1, num(el.dataset.page)); loadAccelDeliveries(); },
    /* 保活 */
    kaStatsRetry: loadKaStats,
    kaCfgRetry: loadKaCfg,
    kaSave: saveKaCfg,
    kaTestPush: kaTestPush,
    /* 冷却 */
    cdCfgRetry: loadCdCfg,
    cdSave: saveCdCfg,
    cdSearch: function () {
      S.cooldown.q = $id('v113CdQ').value.trim();
      S.cooldown.type = $id('v113CdType').value;
      S.cooldown.page = 1; loadCdRecords();
    },
    cdRecordsRetry: loadCdRecords,
    cdPage: function (el) { S.cooldown.page = Math.max(1, num(el.dataset.page)); loadCdRecords(); },
    cdRelease: function (el) { cdRelease(el.dataset.id, el.dataset.ban === '1'); },
    /* 审计 */
    auditSearch: function () {
      S.audit.q = $id('v113AuditQ').value.trim();
      S.audit.action = $id('v113AuditAction').value.trim();
      S.audit.admin = $id('v113AuditAdmin').value.trim();
      S.audit.from = $id('v113AuditFrom').value;
      S.audit.to = $id('v113AuditTo').value;
      S.audit.page = 1; loadAudit();
    },
    auditRetry: loadAudit,
    auditPage: function (el) { S.audit.page = Math.max(1, num(el.dataset.page)); loadAudit(); },
    auditExport: function () {
      exportCsv('/audit/export.csv' + qs({ q: S.audit.q, action: S.audit.action,
        admin: S.audit.admin, from: S.audit.from, to: S.audit.to }),
        'v113-audit.csv',
        ['时间', '操作人', '动作', '对象类型', '对象ID', '详情', 'IP'],
        S.audit.rows.map(function (r) {
          var detail = pick(r, ['detail', 'summary'], '');
          return [fmtTG(pick(r, ['created_at'], '')),
            pick(r, ['admin_name', 'admin_account'], ''), r.action, r.target_type, r.target_id,
            typeof detail === 'object' ? JSON.stringify(detail) : detail, r.ip];
        }));
    },
    auditDetail: function (el) {
      var r = S.audit.rows[num(el.dataset.idx)];
      if (!r) return;
      var text = JSON.stringify(r, null, 2);
      if (typeof aShowText === 'function') aShowText('审计详情', text);
      else openSheet('<h3>审计详情</h3><pre class="adlg-text">' + escG(text) + '</pre>' +
        '<div style="margin-top:14px"><button data-v113-act="sheetClose">关闭</button></div>');
    }
  };
  document.addEventListener('error', function (e) {
    var im = e.target;
    if (im && im.tagName === 'IMG' && im.dataset && im.dataset.v113Zoom && !im.dataset.v113Retried) {
      im.dataset.v113Retried = '1';
      if (S.face.user) loadFacePhotos(S.face.user); /* 凭证过期/被用：整区换新凭证重拉一次 */
    }
  }, true);
  document.addEventListener('click', function (e) {
    var zoom = e.target.closest ? e.target.closest('[data-v113-zoom]') : null;
    if (zoom && zoom.tagName === 'IMG') { zoomPhoto(zoom.src, zoom.dataset.v113Zoom, zoom); return; }
    var el = e.target.closest ? e.target.closest('[data-v113-act]') : null;
    if (!el) return;
    var fn = ACTIONS[el.dataset.v113Act];
    if (fn) fn(el, e);
  });
  /* 搜索框回车即搜 */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var map = { v113FaceQ: 'faceSearch', v113BlQ: 'faceBlSearch', v113FaceLogQ: 'faceLogSearch',
      v113DevQ: 'devSearch', v113LoginQ: 'loginSearch', v113IpQ: 'ipSearch',
      v113CdQ: 'cdSearch', v113AuditQ: 'auditSearch' };
    var act = map[e.target && e.target.id];
    if (act && ACTIONS[act]) ACTIONS[act](e.target, e);
  });
})();
