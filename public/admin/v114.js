/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.14.0) 后台前端：用户详情一页看全 / NFC 管理 / 蓝牙管理。
 * 注册机制与 v113.js 同口径：注入侧栏导航（NFC、蓝牙 2 页，后台 98→100 页）、
 * 拦截 switchTab 自注册、补登记 TAB_PERM；挂载于 admin-perf.js MODULES
 * （v113 之后、mobile.js 之前，手机宫格自动收录）。线条 SVG 图标，无 emoji。
 *
 * 接口（后端并行补齐，字段做多形状兜底，缺失时给人话原因不空白）：
 * 详情聚合 GET /admin/api/users/:id/full-profile（打开即拉最新，带 _t 绕缓存）
 *   兜底分区块：GET /admin/api/users/:id/center（既有）
 *   GET /admin/api/v113/device/list?user_id=、GET /admin/api/v113/login-history?user_id=
 *   GET /admin/api/v113/face/users/:id/photos（+ /:photoId/ticket 取图）
 *   GET /admin/api/nfc/records?user_id=、GET /admin/api/bluetooth/logs?user_id=
 * NFC：GET /admin/api/nfc/records?q&type&page&size；GET/PUT /admin/api/nfc/config
 * 蓝牙：GET /admin/api/bluetooth/logs?q&page&size；GET/PUT /admin/api/bluetooth/config
 * 各区块独立加载：失败只坏一块，给原因 + 重试，不整页白屏。
 */
(function () {
  'use strict';
  if (window.__v114Loaded) return;
  window.__v114Loaded = true;

  var style = document.createElement('style');
  style.textContent = [
    '.v114-sub{color:var(--sub);font-size:12.5px;line-height:1.7;margin:-6px 0 14px}',
    '.v114-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:12px 14px;background:var(--card);margin:10px 0;font-size:13px;line-height:1.7;word-break:break-word}',
    '.v114-note{border:1px solid rgba(255,159,10,.45);border-radius:10px;padding:11px 14px;background:var(--card);margin:10px 0;font-size:13px;line-height:1.7}',
    '.v114-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}',
    '.v114-filters .grow{flex:1;min-width:140px}',
    '.v114-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap;margin:1px 2px 1px 0}',
    '.v114-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}',
    '.v114-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}',
    '.v114-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}',
    '.v114-photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}',
    '.v114-photo{border:1px solid var(--line);border-radius:10px;padding:9px;background:var(--card)}',
    '.v114-photo .ph{width:100%;aspect-ratio:3/4;border-radius:8px;background:var(--page);border:1px solid var(--line2,var(--line));display:flex;align-items:center;justify-content:center;color:var(--weak);font-size:12px;text-align:center;padding:8px;box-sizing:border-box;overflow:hidden}',
    '.v114-photo img{width:100%;height:100%;object-fit:cover;display:block;cursor:zoom-in}',
    '.v114-dev{border:1px solid var(--line);border-radius:10px;padding:11px 13px;margin-bottom:10px;background:var(--card)}',
    '.v114-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px 14px;font-size:13px;margin-top:8px}',
    '.v114-kv span{color:var(--sub);font-size:12px;display:block}',
    '.v114-kv b{font-weight:600;word-break:break-all}',
    '.v114-zoom{z-index:200000 !important;position:fixed;inset:0;background:rgba(10,12,16,.88);z-index:1500;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;box-sizing:border-box}',
    '.v114-zoom img{max-width:min(92vw,560px);max-height:78vh;border-radius:12px;object-fit:contain;background:#111}',
    '.v114-zoom .cap{color:#fff;font-size:13px}',
    /* 抽屉按钮区：长文案换行不撑破（账户限制超大值等） */
    '.drawer-b .row{display:flex;flex-wrap:wrap;gap:6px}',
    '.drawer-b .row button{max-width:100%;white-space:normal;word-break:break-word;text-align:left;line-height:1.45}',
    '.drawer-b .perm-row{gap:12px}',
    '.drawer-b .perm-row>span:last-child{min-width:0;overflow-wrap:anywhere}',
    '@media(max-width:640px){.v114-kv{grid-template-columns:repeat(auto-fill,minmax(130px,1fr))}}'
  ].join('\n');
  document.head.appendChild(style);

  /* ---------- 工具 ---------- */
  function $id(id) { return document.getElementById(id); }
  function escG(s) {
    if (typeof esc === 'function') return esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtTG(ts) {
    if (ts == null || ts === '' || ts === 0) return '-';
    var v = ts;
    if (typeof v === 'number' && v > 0 && v < 1e11) v = v * 1000;
    if (typeof fmtT === 'function') return fmtT(v);
    var d = new Date(v);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN');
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
    var keys = ['list', 'items', 'rows', 'records', 'logs', 'data'];
    for (var i = 0; i < keys.length; i++) if (d && Array.isArray(d[keys[i]])) return d[keys[i]];
    return [];
  }
  function qs(obj) {
    var parts = [];
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k];
      if (v !== '' && v != null) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }
  function boolOn(v) {
    return v === true || v === 1 || v === '1' ||
      ['on', 'enabled', 'active', 'true', 'yes'].indexOf(String(v).toLowerCase()) >= 0;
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
  /* 配置保存：PUT 优先，后端只开 POST 时自动降级，不让开关成摆设 */
  function apiPut(path, body) {
    return api(path, { method: 'PUT', body: body }).catch(function (e) {
      if (/404|405|not found|cannot/i.test(e.message || '')) {
        return api(path, { method: 'POST', body: body });
      }
      throw e;
    });
  }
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
      return (what || '这个功能') + '的接口还没有上线（服务端未部署 v1.14.0 或路由未挂载），页面本身没问题；部署新版服务端后点「重试」即可。原始信息：' + m;
    }
    if (/403|权限|无权|forbidden|permission/i.test(m)) {
      return '当前账号没有这个操作的权限（' + m + '）。如需开通，请找站长在「角色 & 权限管理」里勾选对应模块，保存即生效。';
    }
    if (/failed to fetch|network|load failed/i.test(m)) {
      return '连不上服务器（网络中断或服务重启中），稍等片刻点「重试」。原始信息：' + m;
    }
    if (/登录已过期|401|unauthorized/i.test(m)) return '登录已过期，请重新登录后台后再打开。';
    return m;
  }
  function tag(txt, cls) { return '<span class="v114-tag ' + (cls || '') + '">' + escG(txt) + '</span>'; }
  function moneyCap(cents) {
    if (typeof window.fmtMoneyCap === 'function') return window.fmtMoneyCap(cents);
    return '¥' + (num(cents) / 100).toFixed(2);
  }
  function limitTxt(cents) {
    if (typeof window.fmtLimitCents === 'function') return window.fmtLimitCents(cents);
    var c = Number(cents);
    return (cents == null || !isFinite(c) || c <= 0 || c >= 1e14) ? '不限' : moneyCap(c) + '/天';
  }
  function me() { return (typeof adminMe !== 'undefined' && adminMe) ? adminMe : null; }
  function isOwner() {
    if (typeof isOwnerAdmin === 'function') return !!isOwnerAdmin();
    var u = me();
    return !!u && (u.is_owner === true || u.is_owner === 1 ||
      ['owner', 'super_admin', 'superadmin'].indexOf(String(u.role || '').toLowerCase()) >= 0);
  }
  function perms() { var u = me(); return (u && Array.isArray(u.perms)) ? u.perms : []; }
  function extras() { var u = me(); return (u && Array.isArray(u.extras)) ? u.extras : []; }
  function canViewFace(serverFlag) {
    if (serverFlag === false && !isOwner()) return false;
    if (isOwner()) return true;
    if (serverFlag === true) return true;
    if (!me()) return false;
    return extras().indexOf('face_photo_view') >= 0 ||
      extras().indexOf('api_face_photo') >= 0 || perms().indexOf('security') >= 0;
  }
  function downloadCsv(filename, rows) {
    var csv = rows.map(function (r) {
      return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }
  function locReason(r) {
    var st = String(pick(r, ['location_status'], '') || '').toLowerCase();
    if (st === 'unauthorized' || st === 'denied') return '未授权定位';
    if (st === 'unavailable' || st === 'timeout') return '定位不可用/超时';
    if (st === 'off' || st === 'disabled') return '定位开关关闭';
    return '未上报定位';
  }
  function locText(r) {
    if (!r) return '未上报定位';
    var loc = r.location;
    if (loc && typeof loc === 'object') {
      var t = [loc.city, loc.district, loc.address].filter(Boolean).join(' ');
      var lat = loc.lat != null ? loc.lat : loc.latitude;
      var lng = loc.lng != null ? loc.lng : loc.longitude;
      if (lat != null && lng != null) t += (t ? ' · ' : '') + lat + ',' + lng;
      if (t) return t;
    }
    if (typeof loc === 'string' && loc) return loc;
    if (r.lat != null && r.lng != null) return r.lat + ',' + r.lng;
    return pick(r, ['city', 'location_city'], '') || locReason(r);
  }
  function regionText(src, user) {
    var r = src || {};
    var t = pick(r, ['region', 'ip_region', 'region_name', 'location_city', 'city'], '');
    if (t) return t;
    if (user && user.region) return user.region;
    return '未上报（用户未授权定位、IP 归属未解析，或尚未静默上报；打开详情会拉最新，稍后刷新再看）';
  }

  /* ================= 1. 用户详情一页看全 ================= */
  var POSES = [['front', '正面'], ['up', '抬头'], ['left', '左转'], ['right', '右转']];
  var POSE_ALIAS = {
    front: 'front', face: 'front', straight: 'front', normal: 'front',
    up: 'up', head_up: 'up', raise: 'up', nod_up: 'up',
    left: 'left', turn_left: 'left', right: 'right', turn_right: 'right'
  };
  var curUid = null;
  var loginFilter = { result: '', risk: '' };
  var loginRowsCache = [];

  function kv(k, v) {
    return '<div class="perm-row"><span style="color:var(--sub)">' + escG(k) +
      '</span><span style="text-align:right">' + v + '</span></div>';
  }
  function secBox(id, title) {
    return '<div class="uc-sec">' + escG(title) + '</div><div id="' + id +
      '"><div class="b-meta">加载中…</div></div>';
  }
  function secErr(boxId, what, retryFnName) {
    var box = $id(boxId); if (!box) return;
    box.innerHTML = '<div class="v114-err">' + escG(what) +
      '<div style="margin-top:8px"><button onclick="' + retryFnName + '">重试这一块</button></div></div>';
  }
  window.v114RetrySection = function (name) {
    if (curUid == null) return;
    var fn = SECTION_LOADERS[name];
    if (fn) fn(curUid);
  };

  function deviceHtml(r) {
    var perm = r.permissions || r.permission_status || r.perms || null;
    var permTxt = '-';
    if (perm && typeof perm === 'object') {
      permTxt = Object.keys(perm).map(function (k) {
        return k + (boolOn(perm[k]) ? ' 已允许' : ' 未允许');
      }).join('、') || '-';
    } else if (typeof perm === 'string' && perm) permTxt = perm;
    var emu = pick(r, ['is_emulator', 'emulator'], null);
    var root = pick(r, ['is_rooted', 'rooted', 'root'], null);
    var battery = pick(r, ['battery_level', 'battery'], null);
    var fields = [
      ['品牌 / 型号', [pick(r, ['brand'], ''), pick(r, ['model'], '')].filter(Boolean).join(' ') || '未上报'],
      ['系统', [pick(r, ['os', 'platform'], ''), pick(r, ['os_version', 'system_version'], '')].filter(Boolean).join(' ') || '未上报'],
      ['Android ID', pick(r, ['android_id'], '') || '未上报'],
      ['OAID', pick(r, ['oaid'], '') || '未上报'],
      ['设备标识', pick(r, ['device_id'], '') || pick(r, ['device_id_hash'], '') || '未上报'],
      ['网络', [pick(r, ['network_type', 'network'], ''), pick(r, ['carrier'], '')].filter(Boolean).join(' · ') || '未上报'],
      ['电池', battery == null ? '未上报' : (num(battery) <= 1 && num(battery) > 0 ? Math.round(num(battery) * 100) + '%' : battery + '%') +
        (r.charging != null ? (boolOn(r.charging) ? '（充电中）' : '') : '')],
      ['App 版本', pick(r, ['app_version', 'version'], '') || '未上报'],
      ['权限状态', permTxt],
      ['模拟器 / Root', (emu == null ? '未检测' : boolOn(emu) ? '模拟器' : '真机') + ' / ' +
        (root == null ? '未检测' : boolOn(root) ? '已 Root' : '未 Root')],
      ['IP', pick(r, ['server_ip', 'ip'], '') || '未上报'],
      ['IP 归属', pick(r, ['ip_region'], '') || '未解析'],
      ['定位', locText(r)],
      ['登录/上报时间', fmtTG(pick(r, ['login_at', 'last_seen_at', 'created_at', 'updated_at'], ''))],
      ['登录方式', pick(r, ['login_method', 'method'], '') || '-'],
      ['状态', boolOn(pick(r, ['banned', 'blocked'], false)) ? '已拉黑' : '正常']
    ];
    return '<div class="v114-dev"><b>' +
      escG([pick(r, ['brand'], ''), pick(r, ['model'], '')].filter(Boolean).join(' ') || '未知设备') +
      '</b> ' + (boolOn(pick(r, ['banned', 'blocked'], false)) ? tag('已拉黑', 'red') : tag('正常', 'green')) +
      (emu != null && boolOn(emu) ? tag('模拟器', 'orange') : '') +
      (root != null && boolOn(root) ? tag('Root', 'orange') : '') +
      '<div class="v114-kv">' + fields.map(function (f) {
        return '<div><span>' + escG(f[0]) + '</span><b>' + escG(f[1]) + '</b></div>';
      }).join('') + '</div></div>';
  }
  function renderDevices(box, rows) {
    if (!rows.length) {
      box.innerHTML = '<div class="b-meta">暂无设备记录（用户用新版 App 登录并静默上报后会出现；一直为空多半是未更新 App 或上报被关）。</div>';
      return;
    }
    box.innerHTML = rows.map(deviceHtml).join('');
  }
  function loginRowHtml(r) {
    var ok = ['success', 'ok', 'pass', '1'].indexOf(
      String(pick(r, ['result', 'status'], '')).toLowerCase()) >= 0 || r.success === true;
    var risks = r.risk_tags || r.tags || [];
    if (typeof risks === 'string') risks = risks.split(/[,，]/).filter(Boolean);
    var risk = pick(r, ['risk_level', 'risk'], '');
    return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'login_at'], '')) + '</td>' +
      '<td>' + escG(pick(r, ['server_ip', 'ip'], '') || '未上报') +
      '<div class="b-meta">' + escG(pick(r, ['ip_region'], '') || 'IP 归属未解析') + '</div></td>' +
      '<td>' + escG(locText(r)) + '</td>' +
      '<td>' + escG(pick(r, ['method', 'login_type', 'type'], r.source === 'login_logs' ? '密码（旧记录）' : '密码')) +
      ' ' + (ok ? tag('成功', 'green') : tag('失败', 'red')) +
      ((r.fail_reason || r.reason) ? '<div class="b-meta">' + escG(r.fail_reason || r.reason) + '</div>' : '') + '</td>' +
      '<td>' + (risk ? tag(risk, /high|高/.test(String(risk)) ? 'red' : 'orange') : tag('正常', 'green')) +
      (Array.isArray(risks) && risks.length
        ? '<div>' + risks.map(function (t) { return tag(t, 'orange'); }).join('') + '</div>' : '') + '</td></tr>';
  }
  function renderLogins(box, rows) {
    loginRowsCache = rows;
    var shown = rows.filter(function (r) {
      var ok = ['success', 'ok', 'pass', '1'].indexOf(
        String(pick(r, ['result', 'status'], '')).toLowerCase()) >= 0 || r.success === true;
      if (loginFilter.result === 'success' && !ok) return false;
      if (loginFilter.result === 'fail' && ok) return false;
      if (loginFilter.risk && String(pick(r, ['risk_level', 'risk'], '')).toLowerCase()
        .indexOf(loginFilter.risk) < 0) return false;
      return true;
    });
    box.innerHTML =
      '<div class="v114-filters"><select id="v114LoginResult">' +
      '<option value="">全部结果</option>' +
      '<option value="success"' + (loginFilter.result === 'success' ? ' selected' : '') + '>成功</option>' +
      '<option value="fail"' + (loginFilter.result === 'fail' ? ' selected' : '') + '>失败</option></select>' +
      '<select id="v114LoginRisk"><option value="">全部风险</option>' +
      '<option value="high"' + (loginFilter.risk === 'high' ? ' selected' : '') + '>高风险</option>' +
      '<option value="medium"' + (loginFilter.risk === 'medium' ? ' selected' : '') + '>中风险</option>' +
      '<option value="low"' + (loginFilter.risk === 'low' ? ' selected' : '') + '>低风险</option></select>' +
      '<button onclick="v114LoginFilter()">筛选</button>' +
      '<button onclick="v114LoginExport()">导出 CSV</button></div>' +
      '<div style="overflow-x:auto"><table style="width:100%"><thead><tr><th>时间</th><th>IP/归属</th>' +
      '<th>定位</th><th>方式/结果</th><th>风险</th></tr></thead><tbody>' +
      (shown.length ? shown.map(loginRowHtml).join('')
        : '<tr><td colspan="5"><div class="empty-tip">暂无符合条件的登录记录</div></td></tr>') +
      '</tbody></table></div>';
  }
  window.v114LoginFilter = function () {
    var a = $id('v114LoginResult'), b = $id('v114LoginRisk');
    loginFilter.result = a ? a.value : '';
    loginFilter.risk = b ? b.value : '';
    var box = $id('v114SecLogins');
    if (box) renderLogins(box, loginRowsCache);
  };
  window.v114LoginExport = function () {
    var rows = [['时间', 'IP', 'IP归属', '定位', '方式', '结果', '原因', '风险']];
    loginRowsCache.forEach(function (r) {
      rows.push([fmtTG(pick(r, ['created_at', 'login_at'], '')), pick(r, ['server_ip', 'ip'], ''),
        pick(r, ['ip_region'], ''), locText(r), pick(r, ['method', 'login_type'], ''),
        pick(r, ['result', 'status'], ''), r.fail_reason || r.reason || '',
        pick(r, ['risk_level', 'risk'], '')]);
    });
    downloadCsv('user-' + curUid + '-logins.csv', rows);
    if (typeof toast === 'function') toast('已导出登录历史 ' + loginRowsCache.length + ' 条', 'ok');
  };
  function renderFace(box, face, uid) {
    face = face || {};
    var photos = Array.isArray(face) ? face : (face.photos || face.list || []);
    var status = face.status || {};
    var serverFlag = face.can_view_image !== undefined ? face.can_view_image : face.can_view_photo;
    var viewable = canViewFace(serverFlag);
    var byPose = {};
    photos.forEach(function (p) {
      var pose = POSE_ALIAS[String(pick(p, ['pose', 'kind', 'type'], '')).toLowerCase()];
      if (pose && !byPose[pose]) byPose[pose] = p;
    });
    var enrolled = pick(face, ['enrolled', 'has_template'], pick(status, ['enrolled', 'has_template'], null));
    var backupCount = pick(face.backup || {}, ['count'], pick(status, ['backup_count'], null));
    var selfDeletedAt = pick(face, ['self_deleted_at'], pick(status, ['self_deleted_at'], 0));
    var html = (selfDeletedAt && !photos.length
        ? '<div class="v114-note">用户已自删人脸信息（' + fmtTG(selfDeletedAt) +
          '）：原图、备份与特征均已删除，无残留可看。</div>' : '') +
      kv('人脸状态',
      (enrolled == null ? (photos.length ? '已录入（' + photos.length + ' 张原图）' : '未录入或未上报')
        : boolOn(enrolled) ? '已录入' : '未录入') +
      (face.blacklisted || status.blacklisted ? ' · 黑名单' : '')) +
      kv('最近录入/核验', fmtTG(pick(face, ['enrolled_at', 'updated_at', 'last_verify_at'],
        pick(status, ['enrolled_at', 'updated_at'], '')))) +
      kv('备份照片', backupCount == null ? '—' : backupCount + ' 张（与主图同步删除，自删后不留副本）') +
      (face.sync ? kv('主备同步', '主图 ' + face.sync.main_count + '/4 · 备份 ' + face.sync.backup_count
        + '/4 · 最近核对 ' + (face.sync.last_sync_at ? fmtTG(face.sync.last_sync_at) : '尚未核对')
        + '（服务端每2分钟自动核对补齐）') : '') +
      (viewable && photos.length
        ? '<div style="margin:8px 0;display:flex;gap:8px;flex-wrap:wrap">' +
          '<button type="button" class="v114-btn" id="v114BackupSync">补同步备份</button>' +
          '<button type="button" class="v114-btn" id="v114BackupClear">删除全部备份</button></div>' : '');
    if (!viewable) {
      html += '<div class="v114-note">当前账号为人脸低权限：只看状态，不看原图。' +
        '如需查看，请找站长开通人脸原图查看权限（扩展位 face_photo_view）或安全模块权限。</div>';
    }
    html += '<div class="v114-photos">' + POSES.map(function (pair) {
      var pose = pair[0], label = pair[1], p = byPose[pose];
      if (!p) {
        return '<div class="v114-photo"><div class="ph">未保存<br><span style="font-size:11px">该姿态尚未录入，或保存开关关闭时只记状态</span></div>' +
          '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('无原图') + '</div></div>';
      }
      if (p.stored === false || p.stored === 0) {
        return '<div class="v114-photo"><div class="ph">仅记状态<br><span style="font-size:11px">录入时原图保存开关关闭，未落图</span></div>' +
          '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('未落图', 'orange') + '</div></div>';
      }
      var meta = '<div class="b-meta">' + fmtTG(pick(p, ['created_at', 'saved_at'], '')) +
        (p.quality != null ? ' · 质量 ' + escG(p.quality) : '') + '</div>';
      if (!viewable) {
        return '<div class="v114-photo"><div class="ph">已保存<br>无权限查看</div>' +
          '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('已保存', 'green') + meta + '</div></div>';
      }
      var direct = pick(p, ['ticket_url', 'view_url', 'url', 'src'], '');
      return '<div class="v114-photo"><div class="ph" id="v114Ph_' + pose + '">' +
        (direct ? '<img alt="' + label + '原图" src="' + escG(direct) +
          '" onclick="v114Zoom(this.src,\'' + label + '\',this)">'
          : '正在获取临时凭证…') + '</div>' +
        '<div style="margin-top:8px"><b>' + label + '</b> ' + tag('已保存', 'green') + meta +
        '<div class="b-meta">点图放大</div>' +
        (p.backup_stored
          ? '<div style="margin-top:6px;display:flex;gap:6px"><button type="button" class="v114-btn" data-backup-view="' + escG(pick(p, ['id', 'photo_id'], '')) + '">看备份</button>' +
            '<button type="button" class="v114-btn" data-backup-del="' + escG(pick(p, ['id', 'photo_id'], '')) + '">删备份</button></div>'
          : '<div class="b-meta">备份：无（可点上方补同步）</div>') +
        '</div></div>';
    }).join('') + '</div>';
    box.innerHTML = html;
    var syncBtn = $id('v114BackupSync'), clearBtn = $id('v114BackupClear');
    if (syncBtn) syncBtn.onclick = function () {
      api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/backup/sync', { method: 'POST', body: {} })
        .then(function (r) { if (typeof toast === 'function') toast('备份已同步 ' + (r.backup_count != null ? r.backup_count : '') + ' 张', 'ok'); window.v114RetrySection('face'); })
        .catch(function (e) { if (typeof toast === 'function') toast(errText(e, '补同步备份'), 'err'); });
    };
    if (clearBtn) clearBtn.onclick = async function () {
      if (!(await window.confirm('删除该用户全部人脸备份照片？主图与特征不受影响。'))) return;
      api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/backup', { method: 'DELETE' })
        .then(function () { if (typeof toast === 'function') toast('备份已删除', 'ok'); window.v114RetrySection('face'); })
        .catch(function (e) { if (typeof toast === 'function') toast(errText(e, '删除备份'), 'err'); });
    };
    box.querySelectorAll('[data-backup-view]').forEach(function (btn) {
      btn.onclick = function () {
        api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/backup/' +
          encodeURIComponent(btn.dataset.backupView) + '/ticket').then(function (t) {
          if (t && t.url) return fetchPhotoObjectUrl(t.url).then(function (u) { window.v114Zoom(u, '备份'); });
        }).catch(function (e) { if (typeof toast === 'function') toast(errText(e, '查看备份'), 'err'); });
      };
    });
    box.querySelectorAll('[data-backup-del]').forEach(function (btn) {
      btn.onclick = async function () {
        if (!(await window.confirm('删除这张备份照片？主图不受影响。'))) return;
        api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/backup/' +
          encodeURIComponent(btn.dataset.backupDel), { method: 'DELETE' })
          .then(function () { if (typeof toast === 'function') toast('备份已删除', 'ok'); window.v114RetrySection('face'); })
          .catch(function (e) { if (typeof toast === 'function') toast(errText(e, '删除备份'), 'err'); });
      };
    });
    if (!viewable) return;
    POSES.forEach(function (pair) {
      var p = byPose[pair[0]];
      if (!p || pick(p, ['ticket_url', 'view_url', 'url', 'src'], '')) return;
      var pid = pick(p, ['id', 'photo_id'], '');
      var cell = $id('v114Ph_' + pair[0]);
      if (!cell || pid === '') { if (cell) cell.textContent = '无图片地址'; return; }
      api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/photos/' +
        encodeURIComponent(pid) + '/ticket').then(function (t) {
        var url = pick(t, ['url', 'ticket_url', 'view_url'], '');
        if (!url) throw new Error('凭证接口未返回图片地址');
        return fetchPhotoObjectUrl(url).then(function (objUrl) {
          cell.innerHTML = '<img alt="' + pair[1] + '原图" src="' + objUrl +
            '" onclick="v114Zoom(this.src,\'' + pair[1] + '\',this)">';
        });
      }).catch(function (e) {
        cell.textContent = '原图加载失败：' + errText(e, '单图临时凭证');
      });
    });
  }
  window.v114Zoom = function (src, label, imgEl) {
    var z = document.createElement('div');
    z.className = 'v114-zoom';
    z.innerHTML = '<img alt="' + escG(label) + '原图大图"><div class="cap">' + escG(label) +
      '原图 · 点击任意处关闭</div><button>关闭</button>';
    /* (v1.16.3) 一次性凭证不二次加载：已加载图画布快照放大 */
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
  };
  function renderPerms(box, data, catalog) {
    var rows = [];
    if (Array.isArray(data)) rows = data;
    else if (data && typeof data === 'object') {
      rows = Object.keys(data).map(function (k) {
        var v = data[k];
        return (v && typeof v === 'object')
          ? { key: k, name: v.name || k, granted: v.granted != null ? v.granted : v.allowed, status: v.status }
          : { key: k, name: k, granted: v };
      });
    }
    var html = '';
    if (rows.length) {
      html += rows.map(function (r) {
        var on = r.granted != null ? boolOn(r.granted)
          : ['granted', 'allowed', 'on', '已允许'].indexOf(String(r.status || '').toLowerCase()) >= 0;
        return kv(pick(r, ['name', 'label', 'key'], ''), on ? tag('已允许', 'green') : tag('未允许/未上报', 'orange'));
      }).join('');
    }
    if (catalog && catalog.length) {
      html += '<div class="b-meta" style="margin:8px 0 4px">功能开关（关掉立即生效，连 SVIP 也拦）</div>' +
        catalog.map(function (c) {
          return '<div class="perm-row"><span>' + escG(c.name) +
            (c.gated ? ' <span style="color:' + (c.unlocked ? '#1e9e4a' : 'var(--weak)') +
              ';font-size:12px">' + (c.unlocked ? '已解锁' : '未解锁') + '</span>' : '') +
            '</span><input type="checkbox" class="sw" ' + (c.blocked ? '' : 'checked') +
            ' data-xcarg1="' + escG(c.key) + '" onchange="ucToggleFeature(' + curUid +
            ', this.dataset.xcarg1, this.checked)"></div>';
        }).join('');
    }
    box.innerHTML = html ||
      '<div class="b-meta">暂无权限状态上报（用户打开新版 App 并走权限门后会出现；一直为空多半是未更新）。</div>';
  }
  function renderRecords(box, rows, kind) {
    if (!rows.length) {
      box.innerHTML = '<div class="b-meta">暂无' + (kind === 'nfc' ? ' NFC ' : '蓝牙') +
        '记录（功能未开启、用户未使用，或记录接口未上线时为空）。</div>';
      return;
    }
    box.innerHTML = '<div style="overflow-x:auto"><table style="width:100%"><thead><tr>' +
      '<th>时间</th><th>类型</th><th>对方/设备</th><th>结果</th><th>备注</th></tr></thead><tbody>' +
      rows.slice(0, 50).map(function (r) {
        return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'time'], '')) + '</td>' +
          '<td>' + escG(typeLabel(kind, pick(r, ['type', 'kind', 'action'], ''))) + '</td>' +
          '<td>' + escG(pick(r, ['peer_name', 'peer', 'device_name', 'target_name', 'to_username'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['result', 'status'], '-')) + '</td>' +
          '<td>' + escG(pick(r, ['note', 'detail', 'file_name', 'amount_yuan'], '-')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function typeLabel(kind, t) {
    var m = kind === 'nfc'
      ? { friend: '加好友', add_friend: '加好友', redpacket: '红包领取', red_packet: '红包领取', checkin: '打卡', check_in: '打卡' }
      : { file: '文件传输', transfer: '文件传输', connect: '连接', disconnect: '断开', pair: '配对' };
    return m[String(t || '').toLowerCase()] || t || '-';
  }

  /* 分区块兜底加载器（full-profile 缺某块或整接口未上线时独立拉，互不影响） */
  var SECTION_LOADERS = {
    devices: function (uid) {
      var box = $id('v114SecDevices'); if (!box) return;
      box.innerHTML = '<div class="b-meta">加载中…</div>';
      api('/admin/api/v113/device/list' + qs({ user_id: uid, page: 1, size: 50, _t: Date.now() }))
        .then(function (d) { renderDevices(box, listOf(d)); })
        .catch(function (e) { secErr('v114SecDevices', errText(e, '设备列表'), "v114RetrySection('devices')"); });
    },
    logins: function (uid) {
      var box = $id('v114SecLogins'); if (!box) return;
      box.innerHTML = '<div class="b-meta">加载中…</div>';
      api('/admin/api/v113/login-history' + qs({ user_id: uid, page: 1, size: 100, _t: Date.now() }))
        .then(function (d) { renderLogins(box, listOf(d)); })
        .catch(function (e) { secErr('v114SecLogins', errText(e, '登录历史'), "v114RetrySection('logins')"); });
    },
    face: function (uid) {
      var box = $id('v114SecFace'); if (!box) return;
      box.innerHTML = '<div class="b-meta">加载中…</div>';
      api('/admin/api/v113/face/users/' + encodeURIComponent(uid) + '/photos?_t=' + Date.now())
        .then(function (d) { renderFace(box, d, uid); })
        .catch(function (e) { secErr('v114SecFace', errText(e, '人脸原图'), "v114RetrySection('face')"); });
    },
    nfc: function (uid) {
      var box = $id('v114SecNfc'); if (!box) return;
      box.innerHTML = '<div class="b-meta">加载中…</div>';
      api('/admin/api/nfc/records' + qs({ user_id: uid, page: 1, size: 50, _t: Date.now() }))
        .then(function (d) { renderRecords(box, listOf(d), 'nfc'); })
        .catch(function (e) { secErr('v114SecNfc', errText(e, 'NFC 记录'), "v114RetrySection('nfc')"); });
    },
    bluetooth: function (uid) {
      var box = $id('v114SecBt'); if (!box) return;
      box.innerHTML = '<div class="b-meta">加载中…</div>';
      api('/admin/api/bluetooth/logs' + qs({ user_id: uid, page: 1, size: 50, _t: Date.now() }))
        .then(function (d) { renderRecords(box, listOf(d), 'bluetooth'); })
        .catch(function (e) { secErr('v114SecBt', errText(e, '蓝牙记录'), "v114RetrySection('bluetooth')"); });
    }
  };

  function subList(full, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = full && full[keys[i]];
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object') {
        var l = listOf(v);
        if (l.length || v.list || v.items || v.rows || v.records || v.logs) return l;
      }
    }
    return null;
  }
  function subObj(full, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = full && full[keys[i]];
      if (v && typeof v === 'object') return v;
    }
    return null;
  }

  /* 覆盖 admin.js 的 openUcDetail：一页聚合，保留全部既有操作按钮。
     center 与 full-profile 并行独立拉；任一失败不白屏，缺块走分区块兜底。 */
  window.openUcDetail = function (uid) {
    curUid = uid;
    loginFilter = { result: '', risk: '' };
    if (typeof openDrawer === 'function') openDrawer('用户中心');
    var body = $id('drawerBody');
    if (!body) return;
    body.innerHTML = '<div class="skel" style="height:120px;margin-bottom:12px"></div>' +
      '<div class="skel" style="height:200px"></div><div class="b-meta" style="margin-top:10px">正在拉最新数据…</div>';
    var centerP = api('/admin/api/users/' + uid + '/center?_t=' + Date.now())
      .then(function (d) { return { ok: true, d: d }; },
        function (e) { return { ok: false, e: e }; });
    var fullP = api('/admin/api/users/' + uid + '/full-profile?_t=' + Date.now())
      .then(function (d) { return { ok: true, d: d }; },
        function (e) { return { ok: false, e: e }; });
    Promise.all([centerP, fullP]).then(function (res) {
      var center = res[0], full = res[1];
      if (curUid !== uid) return; // 已切到别的用户，丢弃过期结果
      if (!center.ok && !full.ok) {
        body.innerHTML = '<div class="v114-err">' + escG(errText(center.e, '用户详情')) +
          '<div style="margin-top:8px"><button onclick="openUcDetail(' + uid + ')">重试</button></div></div>';
        return;
      }
      var c = center.ok ? center.d : {};
      var f = full.ok ? full.d : {};
      var u = c.user || subObj(f, ['user', 'basic', 'profile']) || {};
      if (!u.id) u.id = uid;
      var friends = c.friends || subList(f, ['friends']) || [];
      var groups = c.groups || subList(f, ['groups']) || [];
      var badges = c.badges || subList(f, ['badges', 'verifications']) || [];
      var catalog = c.catalog || subList(f, ['catalog', 'feature_catalog']) || [];
      var stats = c.stats || subObj(f, ['stats']) || {};
      var loans = c.loans || subList(f, ['loans']) || [];
      var wallet = subObj(f, ['wallet']) || {};
      var walletCents = c.wallet_cents != null ? c.wallet_cents
        : pick(wallet, ['balance_cents', 'wallet_cents'], pick(f, ['wallet_cents'], 0));
      var member = subObj(f, ['member', 'vip', 'membership']) || {};
      var vipLevel = pick(stats, ['vip_level_now'], pick(member, ['level', 'vip_level'], u.vip_level));
      var vipName = num(vipLevel) >= 2 ? 'SVIP' : num(vipLevel) >= 1 ? 'VIP' : '普通用户';
      var regionSrc = subObj(f, ['region_info', 'location', 'geo']) || f;
      var title = $id('drawerTitle');
      if (title) title.textContent = (u.username || u.account || ('用户 ' + uid)) + ' · 用户中心';
      body.innerHTML =
        '<div style="display:flex;align-items:center;gap:12px;margin-bottom:4px">' +
        '<div class="avatar" style="width:44px;height:44px;font-size:16px;cursor:default">' +
        escG(String(u.username || '?').slice(0, 1)) + '</div>' +
        '<div style="min-width:0"><div style="font-size:15px;font-weight:600;overflow-wrap:anywhere">' +
        escG(u.username || '-') + '</div>' +
        '<div class="b-meta">ID ' + escG(u.id) + ' · ' + escG(u.account || '-') +
        ' · 小聊号 ' + escG(u.custom_id || '未设置') + '</div></div>' +
        '<span style="flex:1"></span><button onclick="openUcDetail(' + uid + ')">刷新最新</button></div>' +
        (!full.ok ? '<div class="v114-note">聚合接口暂不可用（' + escG(errText(full.e, '用户聚合')) +
          '）已自动改用分区块接口逐块加载，下面的设备/登录/人脸/NFC/蓝牙仍会各自显示。</div>' : '') +
        (!center.ok ? '<div class="v114-note">基础资料接口暂不可用（' + escG(errText(center.e, '用户中心')) +
          '）已用聚合数据展示，操作按钮保留。</div>' : '') +
        '<div class="uc-sec">基本资料</div>' +
        kv('状态', u.status === 'banned' ? '<span class="dot r"></span>已封禁' : '<span class="dot g"></span>正常') +
        kv('注册时间', fmtTG(u.created_at)) +
        kv('最近活跃', u.last_active_at ? fmtTG(u.last_active_at) : '—') +
        kv('地区（IP 归属/定位城市）', escG(regionText(regionSrc, u))) +
        kv('签名', escG(u.signature || '—')) +
        kv('认证', badges.map(function (b) { return escG(b.label); }).join('、') || '无') +
        kv('信誉分', '<b>' + escG(pick(c, ['credit_score'], pick(f, ['credit_score'], '-'))) + '</b>') +
        secBox('v114SecDevices', '设备列表') +
        secBox('v114SecLogins', '登录历史') +
        secBox('v114SecFace', '人脸四图与状态') +
        '<div class="uc-sec">钱包 / 会员 / 贷款</div>' +
        kv('钱包余额', escG(moneyCap(walletCents))) +
        kv('账户限制（每日支出）', escG(limitTxt(u.admin_daily_limit_cents))) +
        kv('会员等级', vipName) +
        kv('会员到期', (u.vip_until || member.vip_until || member.until)
          ? fmtTG(u.vip_until || member.vip_until || member.until) : '—') +
        kv('成长值', escG(u.growth_value || 0)) +
        kv('贷款额度', escG(moneyCap(pick(c, ['credit_limit_cents'], pick(f, ['credit_limit_cents'], 0))))) +
        kv('贷款记录', loans.length ? loans.map(function (l) {
          return '#' + escG(l.id) + ' ' + escG(moneyCap(l.principal_cents)) +
            '（' + escG(l.status || '-') + '）';
        }).join('、') : '无') +
        '<div class="uc-sec">聊天概览</div>' +
        kv('消息总数', escG(pick(stats, ['msg_count'], '-')) + ' 条') +
        kv('被举报', escG(pick(stats, ['reports_against'], '-')) + ' 次') +
        kv('所在群', groups.map(function (g) { return escG(g.name); }).join('、') || '无') +
        '<div class="uc-sec">好友（' + friends.length + '）</div>' +
        '<div class="b-meta" style="line-height:1.9">' +
        (friends.map(function (fr) { return escG(fr.remark || fr.username); }).join('、') || '暂无好友') + '</div>' +
        secBox('v114SecPerms', '权限状态与功能开关') +
        secBox('v114SecNfc', 'NFC 记录') +
        secBox('v114SecBt', '蓝牙记录') +
        secBox('v114SecWarehouse', '奖品仓库 / 兑换记录 / 风险标签') +
        secBox('v114SecLocTrack', '定位轨迹（每2分钟上报）') +
        '<div class="uc-sec">会员权限</div>' +
        '<div class="row" style="margin:0 0 6px"><button class="primary" onclick="setVipDirect(' + uid + ')">设置会员有效期</button></div>' +
        '<div class="uc-sec">资金与钱包</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="walletAdmin(' + uid + ')">改余额</button>' +
        '<button onclick="accountLimitAdmin(' + uid + ', ' +
        (u.admin_daily_limit_cents == null ? 'null' : num(u.admin_daily_limit_cents)) +
        ')">账户限制（' + escG(limitTxt(u.admin_daily_limit_cents)) + '）</button>' +
        '<button onclick="freezeWallet(' + uid + ')">冻结/解冻钱包</button>' +
        '<button onclick="grantLoanAdmin(' + uid + ')">代放款</button>' +
        '<button onclick="loanConfigAdmin(' + uid + ')">贷款利率/期限/额度</button>' +
        '<button onclick="loanUnfreezeAdmin(' + uid + ')">解冻贷款账户</button>' +
        '<button onclick="walletIntegrity()">账本校验</button></div>' +
        '<div class="uc-sec">认证与资料</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="grantBadgeDirect(' + uid + ')">发认证徽章</button>' +
        '<button onclick="profileEditAdmin(' + uid + ')">改资料（昵称/签名/地区）</button>' +
        '<button onclick="customIdAdmin(' + uid + ')">改小聊号</button></div>' +
        '<div class="uc-sec">密码与安全</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="resetPayPwAdmin(' + uid + ')">重置支付密码</button>' +
        '<button onclick="resetLoginPwAdmin(' + uid + ')">重置登录密码</button>' +
        '<button onclick="appLockAdmin(' + uid + ')">应用锁：' +
        (u.app_lock_enabled ? '开（点此强制关闭）' : '关') + '</button>' +
        '<button onclick="forceLogout(' + uid + ')">强下线</button></div>' +
        '<div class="uc-sec">数据查看</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="ucViewMessages(' + uid + ')">看他的聊天消息</button>' +
        '<button onclick="ucLocations26(' + uid + ')">位置记录</button>' +
        '<button onclick="locPermAdmin(' + uid + ')">定位权限</button>' +
        '<button onclick="stockUserAdmin(' + uid + ')">看他的股票盈亏</button>' +
        '<button onclick="timeMachine(' + uid + ')">用户时光机</button></div>' +
        '<div class="uc-sec">直播与存储</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="liveRatioAdmin(' + uid + ')">直播比例（抽成/提现）</button>' +
        '<button onclick="storageQuotaAdmin(' + uid + ')">存储配额</button></div>' +
        '<div class="uc-sec">社交关系</div>' +
        '<div class="row" style="margin:0 0 6px">' +
        '<button onclick="forceFollowAdmin(' + uid + ')">强制关注（安排他关注）</button>' +
        '<button onclick="forceFollowListAdmin(' + uid + ')">后台安排的关注</button></div>' +
        '<div class="uc-sec">风控处罚</div>' +
        '<div class="row" style="margin:0">' +
        '<button class="danger" onclick="banUser(' + uid + ')">封禁</button>' +
        '<button onclick="unbanUser(' + uid + ')">解封</button></div>' +
        '<div id="ucMsgs" style="margin-top:12px"></div>' +
        '<div id="ucLocs26" style="margin-top:12px"></div>';

      /* 各区块：聚合里有就直接渲染，没有就独立拉兜底接口 */
      var devices = subList(f, ['devices', 'device_list', 'device_reports']);
      if (devices) renderDevices($id('v114SecDevices'), devices);
      else SECTION_LOADERS.devices(uid);
      var logins = subList(f, ['login_history', 'logins', 'loginHistory', 'login_logs']);
      if (logins) renderLogins($id('v114SecLogins'), logins);
      else SECTION_LOADERS.logins(uid);
      var face = subObj(f, ['face', 'face_info']) ||
        (Array.isArray(f.face_photos) ? { photos: f.face_photos } : null);
      if (face) renderFace($id('v114SecFace'), face, uid);
      else SECTION_LOADERS.face(uid);
      var permData = subObj(f, ['permissions', 'permission_status', 'perms']) ||
        subList(f, ['permissions', 'permission_status']);
      renderPerms($id('v114SecPerms'), permData, catalog);
      var nfcRows = subList(f, ['nfc_records']) ||
        (subObj(f, ['nfc']) ? listOf(subObj(f, ['nfc'])) : null);
      if (nfcRows && (nfcRows.length || subObj(f, ['nfc']))) renderRecords($id('v114SecNfc'), nfcRows, 'nfc');
      else SECTION_LOADERS.nfc(uid);
      var btRows = subList(f, ['bluetooth_logs', 'bluetooth_records']) ||
        (subObj(f, ['bluetooth']) ? listOf(subObj(f, ['bluetooth'])) : null);
      if (btRows && (btRows.length || subObj(f, ['bluetooth']))) renderRecords($id('v114SecBt'), btRows, 'bluetooth');
      else SECTION_LOADERS.bluetooth(uid);
      renderWarehouseSec($id('v114SecWarehouse'), f);
      loadLocTrack(uid);
    });
  };


  function renderWarehouseSec(box, f) {
    if (!box) return;
    f = f || {};
    var wh = f.warehouse || {}, rd = f.redeem || {}, missing = f.missing || {};
    var statusName = { unclaimed: '未领取', claimed: '已领取', used: '已使用', expired: '已过期' };
    var html = kv('风险标签', (f.risk_tags && f.risk_tags.length)
      ? f.risk_tags.map(function (t) { return tag(t, 'orange'); }).join('') : tag('正常', 'green'));
    Object.keys(missing).forEach(function (k) {
      html += kv('无值原因·' + k, escG(missing[k]));
    });
    var list = wh.list || [];
    html += '<div class="b-meta" style="margin:8px 0 4px">仓库奖品（' + list.length + '）</div>';
    html += list.length ? list.map(function (it) {
      return kv(escG(it.label) + ' · ' + escG(it.reward_type) + ' × ' + escG(it.amount),
        escG(statusName[it.status] || it.status) + ' · ' + fmtTG(it.created_at));
    }).join('') : '<div class="b-meta">暂无中奖记录</div>';
    var recs = rd.records || [];
    html += '<div class="b-meta" style="margin:8px 0 4px">兑换记录（' + recs.length + '）</div>';
    html += recs.length ? recs.map(function (r) {
      return kv(escG(r.code || ('码#' + r.code_id)), escG(r.reward_type) + ' × ' + escG(r.amount) + ' · ' + fmtTG(r.created_at));
    }).join('') : '<div class="b-meta">暂无兑换记录</div>';
    var codes = rd.codes || [];
    if (codes.length) {
      html += '<div class="b-meta" style="margin:8px 0 4px">该用户奖品兑换码（' + codes.length + '）</div>'
        + codes.map(function (c) {
            return kv(escG(c.code), escG(c.label || c.reward_type) + ' · 已用 ' + c.used_count + '/' + c.total_limit
              + (c.enabled ? '' : ' · 已停用'));
          }).join('');
    }
    box.innerHTML = html;
  }


  function loadLocTrack(uid) {
    var box = $id('v114SecLocTrack'); if (!box) return;
    box.innerHTML = '<div class="b-meta">加载中…</div>';
    api('/admin/api/users/' + uid + '/location-tracks?size=50&_t=' + Date.now()).then(function (d) {
      var list = d.list || [], latest = d.latest, cfg = d.config || {};
      var html = kv('上报配置', (cfg.enabled ? '开' : '关') + ' · 每 ' + (cfg.interval_sec || 120)
        + ' 秒 · 静止降频 ×' + (cfg.stationary_multiplier || 3)
        + ' <button onclick="v114LocCfg()">改配置</button>');
      html += kv('最新定位', latest
        ? (latest.lat != null ? latest.lat.toFixed(6) + ', ' + latest.lng.toFixed(6)
            + '（精度 ' + Math.round(latest.accuracy || 0) + ' 米 · ' + escG(latest.method || '')
            + (latest.city ? ' · ' + escG(latest.city) : '') + '）' : '未授权/无坐标（' + escG(latest.status) + '）')
          + ' · ' + fmtTG(latest.created_at)
        : '暂无上报（用户未用新版 App 打开，或定位未授权）');
      html += '<div style="margin:8px 0"><button onclick="v114LocExport(' + uid + ')">导出轨迹 CSV</button></div>';
      html += list.length ? list.map(function (r) {
        return kv(fmtTG(r.created_at), r.lat != null
          ? r.lat.toFixed(6) + ', ' + r.lng.toFixed(6) + ' · 精度 ' + Math.round(r.accuracy || 0)
            + '米' + (r.city ? ' · ' + escG(r.city) : '') + ' · ' + escG(r.method || '')
          : '未授权/无坐标（' + escG(r.status) + '）');
      }).join('') : '<div class="b-meta">暂无轨迹记录</div>';
      box.innerHTML = html;
    }).catch(function (e) {
      box.innerHTML = '<div class="v114-err">' + escG(errText(e, '定位轨迹')) + '</div>';
    });
  }
  window.v114LocExport = function (uid) {
    var tok = '';
    try { tok = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    fetch('/admin/api/users/' + uid + '/location-tracks.csv', { headers: { Authorization: 'Bearer ' + tok } })
      .then(function (r) { return r.blob(); }).then(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'user-' + uid + '-location-tracks.csv';
        a.click();
      }).catch(function () { if (typeof toast === 'function') toast('导出失败', 'err'); });
  };
  window.v114LocCfg = function () {
    api('/admin/api/location-track/config').then(async function (cfg) {
      var interval = await window.prompt('定位上报间隔（秒，30-3600，默认120）', cfg.interval_sec || 120);
      if (interval == null) return;
      var enabled = await window.confirm('定位上报总开关：确定=开启，取消=关闭');
      return api('/admin/api/location-track/config', { method: 'PUT',
        body: { interval_sec: Number(interval) || 120, enabled: enabled ? 1 : 0 } });
    }).then(function () {
      if (typeof toast === 'function') toast('定位上报配置已保存', 'ok');
      if (curUid != null) loadLocTrack(curUid);
    }).catch(function (e) { if (typeof toast === 'function') toast(errText(e, '定位配置'), 'err'); });
  };

  /* ================= 2. NFC 管理页 ================= */
  var nfcState = { q: '', type: '', page: 1, size: 30, cfg: null };
  var btState = { q: '', page: 1, size: 30, cfg: null };
  function pager(act, page, total, size) {
    var pages = Math.max(1, Math.ceil(total / size));
    return '<div class="pager"><button data-v114-act="' + act + '" data-page="' + (page - 1) + '"' +
      (page <= 1 ? ' disabled' : '') + '>上一页</button><span>第 ' + page + ' / ' + pages +
      ' 页 · 共 ' + total + ' 条</span><button data-v114-act="' + act + '" data-page="' + (page + 1) +
      '"' + (page >= pages ? ' disabled' : '') + '>下一页</button></div>';
  }
  function swRow(id, label, desc, on) {
    return '<div class="perm-row"><span>' + escG(label) +
      (desc ? '<div class="b-meta">' + escG(desc) + '</div>' : '') + '</span>' +
      '<input type="checkbox" class="sw" id="' + id + '"' + (on ? ' checked' : '') + '></div>';
  }
  function cfgOf(d) {
    var c = (d && (d.config || d.settings)) || d || {};
    return (c && typeof c === 'object') ? c : {};
  }
  function tabV114Nfc() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:6px">NFC 管理</h2>' +
      '<div class="v114-sub">碰一碰加好友 / 红包领取 / 打卡记录与开关；红包有效期到期未领自动退回。</div>' +
      '<div class="card"><h3>NFC 开关与配置</h3><div id="v114NfcCfg"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>NFC 记录</h3>' +
      '<div class="v114-filters"><input class="grow" id="v114NfcQ" placeholder="搜索账号 / 昵称 / 用户ID" value="' +
      escG(nfcState.q) + '"><select id="v114NfcType">' +
      '<option value="">全部类型</option>' +
      [['friend', '加好友'], ['redpacket', '红包领取'], ['checkin', '打卡']].map(function (o) {
        return '<option value="' + o[0] + '"' + (nfcState.type === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>' +
      '<button class="primary" data-v114-act="nfcSearch">筛选</button>' +
      '<button data-v114-act="nfcReload">刷新</button></div>' +
      '<div id="v114NfcList"><div class="empty-tip">加载中…</div></div></div>';
    loadNfcCfg(); loadNfcList();
  }
  function loadNfcCfg() {
    var box = $id('v114NfcCfg'); if (!box) return;
    api('/admin/api/nfc/config?_t=' + Date.now()).then(function (d) {
      var cfg = cfgOf(d);
      nfcState.cfg = cfg;
      var expireH = pick(cfg, ['redpacket_expire_hours', 'red_packet_expire_hours', 'expire_hours', 'ttl_hours'], '');
      box.innerHTML =
        swRow('v114NfcMaster', 'NFC 总开关', '关闭后碰一碰加好友/红包/打卡全部停用',
          boolOn(pick(cfg, ['enabled', 'master_on', 'nfc_enabled'], true))) +
        swRow('v114NfcFriend', '碰一碰加好友', '', boolOn(pick(cfg, ['friend_enabled', 'add_friend_enabled', 'friend'], true))) +
        swRow('v114NfcRed', 'NFC 红包领取', '', boolOn(pick(cfg, ['redpacket_enabled', 'red_packet_enabled', 'redpacket'], true))) +
        swRow('v114NfcCheckin', 'NFC 打卡', '', boolOn(pick(cfg, ['checkin_enabled', 'check_in_enabled', 'checkin'], true))) +
        '<div class="perm-row"><span>红包有效期（小时）<div class="b-meta">到期未领取自动退回发送者</div></span>' +
        '<input id="v114NfcExpire" type="number" min="1" style="width:110px" value="' + escG(expireH) + '" placeholder="如 24"></div>' +
        '<div style="margin-top:12px"><button class="primary" data-v114-act="nfcCfgSave">保存配置</button></div>';
    }).catch(function (e) {
      box.innerHTML = '<div class="v114-err">' + escG(errText(e, 'NFC 配置')) +
        '<div style="margin-top:8px"><button data-v114-act="nfcCfgRetry">重试</button></div></div>';
    });
  }
  function saveNfcCfg() {
    var body = {
      enabled: $id('v114NfcMaster').checked, master_on: $id('v114NfcMaster').checked,
      friend_enabled: $id('v114NfcFriend').checked,
      redpacket_enabled: $id('v114NfcRed').checked,
      checkin_enabled: $id('v114NfcCheckin').checked,
      redpacket_expire_hours: num($id('v114NfcExpire').value) || undefined,
      expire_hours: num($id('v114NfcExpire').value) || undefined
    };
    apiPut('/admin/api/nfc/config', body).then(function () {
      if (typeof toast === 'function') toast('NFC 配置已保存', 'ok');
      loadNfcCfg();
    }).catch(function (e) {
      if (typeof aAlert === 'function') aAlert(errText(e, '保存 NFC 配置'));
    });
  }
  function loadNfcList() {
    var box = $id('v114NfcList'); if (!box) return;
    api('/admin/api/nfc/records' + qs({ q: nfcState.q, type: nfcState.type,
      page: nfcState.page, size: nfcState.size, _t: Date.now() })).then(function (d) {
      var rows = listOf(d);
      var total = num(pick(d, ['total', 'count'], rows.length));
      box.innerHTML = '<div style="overflow-x:auto"><table style="width:100%"><thead><tr>' +
        '<th>时间</th><th>类型</th><th>用户</th><th>对方</th><th>结果</th><th>备注</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'time'], '')) + '</td>' +
            '<td>' + escG(typeLabel('nfc', pick(r, ['type', 'kind', 'action'], ''))) + '</td>' +
            '<td>' + escG(pick(r, ['username', 'account'], '-')) +
            '<div class="b-meta">ID ' + escG(pick(r, ['user_id'], '-')) + '</div></td>' +
            '<td>' + escG(pick(r, ['peer_name', 'peer', 'target_name', 'to_username'], '-')) + '</td>' +
            '<td>' + escG(pick(r, ['result', 'status'], '-')) + '</td>' +
            '<td>' + escG(pick(r, ['note', 'detail'], '-')) + '</td></tr>';
        }).join('') : '<tr><td colspan="6"><div class="empty-tip">暂无 NFC 记录（功能开启且用户碰一碰使用后会出现）</div></td></tr>') +
        '</tbody></table></div>' + pager('nfcPage', nfcState.page, total, nfcState.size);
    }).catch(function (e) {
      box.innerHTML = '<div class="v114-err">' + escG(errText(e, 'NFC 记录')) +
        '<div style="margin-top:8px"><button data-v114-act="nfcListRetry">重试</button></div></div>';
    });
  }

  /* ================= 3. 蓝牙管理页 ================= */
  function tabV114Bluetooth() {
    var c = $id('tabContent'); if (!c) return;
    c.innerHTML = '<h2 style="margin-bottom:6px">蓝牙管理</h2>' +
      '<div class="v114-sub">蓝牙传输日志、总开关与断开策略（空闲自动断开 / 传输完成断开 / 手动断开）。</div>' +
      '<div class="card"><h3>蓝牙开关与断开策略</h3><div id="v114BtCfg"><div class="empty-tip">加载中…</div></div></div>' +
      '<div class="card"><h3>蓝牙传输日志</h3>' +
      '<div class="v114-filters"><input class="grow" id="v114BtQ" placeholder="搜索账号 / 昵称 / 设备名 / 文件名" value="' +
      escG(btState.q) + '">' +
      '<button class="primary" data-v114-act="btSearch">筛选</button>' +
      '<button data-v114-act="btReload">刷新</button></div>' +
      '<div id="v114BtList"><div class="empty-tip">加载中…</div></div></div>';
    loadBtCfg(); loadBtList();
  }
  function loadBtCfg() {
    var box = $id('v114BtCfg'); if (!box) return;
    api('/admin/api/bluetooth/config?_t=' + Date.now()).then(function (d) {
      var cfg = cfgOf(d);
      btState.cfg = cfg;
      var policy = String(pick(cfg, ['disconnect_policy', 'policy'], 'idle'));
      box.innerHTML =
        swRow('v114BtMaster', '蓝牙总开关', '关闭后蓝牙传输/配对全部停用',
          boolOn(pick(cfg, ['enabled', 'master_on', 'bluetooth_enabled'], true))) +
        '<div class="perm-row"><span>断开策略<div class="b-meta">预留配置：原生蓝牙断开执行未接，保存仅落库</div></span><select id="v114BtPolicy">' + /* fix1298 如实标注 */
        [['idle', '空闲超时自动断开'], ['after_transfer', '传输完成自动断开'],
         ['manual', '手动断开'], ['never', '不断开（常连）']].map(function (o) {
          return '<option value="' + o[0] + '"' + (policy === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></div>' +
        '<div class="perm-row"><span>空闲断开秒数<div class="b-meta">预留配置，未接原生执行</div></span>' +
        '<input id="v114BtIdle" type="number" min="10" style="width:110px" value="' +
        escG(pick(cfg, ['idle_timeout_sec', 'idle_seconds', 'timeout_sec'], '')) + '" placeholder="如 300"></div>' +
        '<div class="perm-row"><span>单文件上限（MB）</span>' +
        '<input id="v114BtMax" type="number" min="1" style="width:110px" value="' +
        escG(pick(cfg, ['max_file_mb', 'max_size_mb'], '')) + '" placeholder="如 100"></div>' +
        '<div style="margin-top:12px"><button class="primary" data-v114-act="btCfgSave">保存配置</button></div>';
    }).catch(function (e) {
      box.innerHTML = '<div class="v114-err">' + escG(errText(e, '蓝牙配置')) +
        '<div style="margin-top:8px"><button data-v114-act="btCfgRetry">重试</button></div></div>';
    });
  }
  function saveBtCfg() {
    var body = {
      enabled: $id('v114BtMaster').checked, master_on: $id('v114BtMaster').checked,
      disconnect_policy: $id('v114BtPolicy').value,
      idle_timeout_sec: num($id('v114BtIdle').value) || undefined,
      max_file_mb: num($id('v114BtMax').value) || undefined
    };
    apiPut('/admin/api/bluetooth/config', body).then(function () {
      if (typeof toast === 'function') toast('蓝牙配置已保存', 'ok');
      loadBtCfg();
    }).catch(function (e) {
      if (typeof aAlert === 'function') aAlert(errText(e, '保存蓝牙配置'));
    });
  }
  function loadBtList() {
    var box = $id('v114BtList'); if (!box) return;
    api('/admin/api/bluetooth/logs' + qs({ q: btState.q, page: btState.page,
      size: btState.size, _t: Date.now() })).then(function (d) {
      var rows = listOf(d);
      var total = num(pick(d, ['total', 'count'], rows.length));
      box.innerHTML = '<div style="overflow-x:auto"><table style="width:100%"><thead><tr>' +
        '<th>时间</th><th>用户</th><th>设备</th><th>文件/类型</th><th>大小</th><th>结果</th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          var size = pick(r, ['file_size', 'size_bytes', 'size'], null);
          return '<tr><td style="white-space:nowrap">' + fmtTG(pick(r, ['created_at', 'time'], '')) + '</td>' +
            '<td>' + escG(pick(r, ['username', 'account'], '-')) +
            '<div class="b-meta">ID ' + escG(pick(r, ['user_id'], '-')) + '</div></td>' +
            '<td>' + escG(pick(r, ['device_name', 'peer_name', 'peer'], '-')) + '</td>' +
            '<td>' + escG(pick(r, ['file_name'], '') ||
              typeLabel('bluetooth', pick(r, ['type', 'kind', 'action'], ''))) + '</td>' +
            '<td>' + (size == null ? '-' : escG((num(size) / 1048576).toFixed(2) + ' MB')) + '</td>' +
            '<td>' + escG(pick(r, ['result', 'status'], '-')) +
            ((r.fail_reason || r.reason) ? '<div class="b-meta">' + escG(r.fail_reason || r.reason) + '</div>' : '') +
            '</td></tr>';
        }).join('') : '<tr><td colspan="6"><div class="empty-tip">暂无蓝牙传输日志（功能开启且用户传输后会出现）</div></td></tr>') +
        '</tbody></table></div>' + pager('btPage', btState.page, total, btState.size);
    }).catch(function (e) {
      box.innerHTML = '<div class="v114-err">' + escG(errText(e, '蓝牙传输日志')) +
        '<div style="margin-top:8px"><button data-v114-act="btListRetry">重试</button></div></div>';
    });
  }

  /* ================= 注册：菜单注入 + switchTab 拦截 ================= */
  var ICON = function (paths) {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  };
  /* tab: [分组, 名称, 渲染函数, 权限模块, 锚点tab（插在其后）, 图标] */
  var PAGES = {
    v114nfc: ['运营', 'NFC 管理', tabV114Nfc, 'security', 'qrpay',
      ICON('<path d="M6 8.5a5 5 0 0 1 0 7M9.5 6a8.5 8.5 0 0 1 0 12M13 3.5a12 12 0 0 1 0 17"/>')],
    v114bluetooth: ['运营', '蓝牙管理', tabV114Bluetooth, 'security', 'v114nfc',
      ICON('<path d="M7 8l10 8-5 4V4l5 4L7 16"/>')]
  };
  window.tabV114Nfc = tabV114Nfc;
  window.tabV114Bluetooth = tabV114Bluetooth;
  window.__v114Pages = Object.keys(PAGES);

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
      '<div class="v114-err">' + escG(errText(e, PAGES[tab][1])) +
      '<div style="margin-top:8px"><button data-v114-act="pageRetry" data-tab="' + tab + '">重试</button></div></div>';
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
    if (window.__v114Wrapped) return true;
    var raw = window.switchTab;
    if (typeof raw !== 'function') return false;
    window.__v114Wrapped = true;
    window.switchTab = function (tab) {
      if (PAGES[tab]) return openPage(tab);
      return raw(tab);
    };
    return true;
  }
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-v114-act]') : null;
    if (!el) return;
    var act = el.dataset.v114Act;
    if (act === 'nfcSearch') {
      nfcState.q = ($id('v114NfcQ') || {}).value || '';
      nfcState.type = ($id('v114NfcType') || {}).value || '';
      nfcState.page = 1; loadNfcList();
    } else if (act === 'nfcReload' || act === 'nfcListRetry') loadNfcList();
    else if (act === 'nfcCfgRetry') loadNfcCfg();
    else if (act === 'nfcCfgSave') saveNfcCfg();
    else if (act === 'nfcPage') { var np = num(el.dataset.page); if (np >= 1) { nfcState.page = np; loadNfcList(); } }
    else if (act === 'btSearch') {
      btState.q = ($id('v114BtQ') || {}).value || '';
      btState.page = 1; loadBtList();
    } else if (act === 'btReload' || act === 'btListRetry') loadBtList();
    else if (act === 'btCfgRetry') loadBtCfg();
    else if (act === 'btCfgSave') saveBtCfg();
    else if (act === 'btPage') { var bp = num(el.dataset.page); if (bp >= 1) { btState.page = bp; loadBtList(); } }
    else if (act === 'pageRetry') openPage(el.dataset.tab);
  });
  var tries = 0;
  (function boot() {
    var navOk = injectNav();
    var wrapOk = wrapSwitchTab();
    if ((!navOk || !wrapOk) && tries++ < 40) setTimeout(boot, 250);
  })();
})();
