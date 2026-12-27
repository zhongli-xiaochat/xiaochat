/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.16.0) 后台用户信息页「权限与采集数据」区：
 * 权限逐项状态 / 应用列表（搜索+系统筛选+分页）/ 电话状态与事件 / 设备·IP·定位 / 拨号号码。
 * 注入方式：轮询用户详情抽屉（#drawerBody），在「权限状态与功能开关」区块后插入本区，
 * 不改 v114.js 既有渲染；切用户自动重拉。数据 GET /admin/api/perm116/users/:id（打开即拉最新）。
 */
(function () {
  'use strict';
  if (window.__perm116AdminLoaded) return;
  window.__perm116AdminLoaded = true;

  var PERM_NAMES = {
    notification: '通知', microphone: '麦克风', camera: '相机', media_gallery: '相册/媒体',
    media_audio: '音频媒体', file: '文件访问', location: '定位', contacts: '通讯录',
    nearby_device: '附近设备', background_activity: '后台运行', vibration: '震动',
    bluetooth: '蓝牙', alarm: '精确闹钟', screen_record: '录屏', float_window: '悬浮窗',
    phone_state: '电话状态', phone_call: '拨打电话', app_list: '读取应用列表',
    network_state: '网络状态', nfc: 'NFC',
    sensor: '传感器', biometric: '生物识别',
  };
  var STATE_TXT = { granted: '已开启', denied: '未开启', unknown: '未知/无硬件' };
  var PHONE_TXT = { idle: '空闲', ringing: '系统来电响铃', offhook: '系统通话中',
    unknown: '未知', no_permission: '未授权电话状态', unavailable: '无电话模块' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(ts) {
    if (!ts) return '—';
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '—';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function kv(k, v) {
    return '<div style="display:flex;gap:10px;padding:5px 0;border-bottom:1px solid var(--line2,#eee);font-size:13px">' +
      '<span style="color:var(--sub);min-width:118px">' + esc(k) + '</span>' +
      '<span style="flex:1;min-width:0;overflow-wrap:anywhere">' + v + '</span></div>';
  }
  function tag(txt, color) {
    return '<span style="display:inline-block;font-size:11px;padding:2px 7px;border-radius:6px;border:1px solid ' +
      color + ';color:' + color + ';margin:1px 2px 1px 0;white-space:nowrap">' + esc(txt) + '</span>';
  }
  function stateTag(st) {
    return tag(STATE_TXT[st] || st || '未知',
      st === 'granted' ? '#1e9e4a' : st === 'denied' ? '#d92d20' : '#8a8f98');
  }
  function api(path) {
    if (typeof window.afetch === 'function') return window.afetch(path);
    var t = '';
    try { t = localStorage.getItem('xc_admin_token') || ''; } catch (e) {}
    return fetch(path, { headers: t ? { Authorization: 'Bearer ' + t } : {} })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.code && d.code !== 0) throw new Error(d.msg || '请求失败');
        return d && d.data !== undefined ? d.data : d;
      });
  }

  var curUid = 0, curQuery = { q: '', system: '', page: 1 };
  function render(box, d) {
    var c = d.collect;
    var html = '';
    if (!c) {
      html += '<div class="b-meta" style="line-height:1.8">暂无采集上报。可能原因：用户尚未同意协议、' +
        '还没装含本功能的 APK、或打开 App 后尚未联网上报。装新版并打开一次后这里自动出现。</div>';
    } else {
      html += kv('最近上报', esc(fmt(c.created_at)) + ' · 场景 ' + esc(c.scene || '-') +
        ' · 同意来源 ' + esc(c.consent_source || '-'));
      html += kv('上报 IP / UA', esc(c.ip || '-') + '<br><span class="b-meta">' + esc(c.ua || '') + '</span>');
      var dev = c.device || {};
      html += kv('设备（采集）', esc([dev.brand, dev.model, dev.os, dev.osVersion].filter(Boolean).join(' ') || '-') +
        (dev.networkType ? ' · 网络 ' + esc(dev.networkType) : '') +
        (dev.carrier ? ' · 运营商 ' + esc(dev.carrier) : '') +
        (dev.app && dev.app.versionName ? ' · App ' + esc(dev.app.versionName) : ''));
      /* 权限逐项 */
      var keys = (d.perm_key_order || Object.keys(PERM_NAMES)).filter(function (k) { return k !== 'desktop_shortcut' && PERM_NAMES[k]; }); /* (v1.16.4) 已移除项不展示 */
      html += '<div class="b-meta" style="margin:10px 0 4px">权限逐项状态（' + keys.length + ' 项，一个不少）</div>';
      html += '<div>' + keys.map(function (k) {
        return '<span style="display:inline-flex;align-items:center;gap:4px;margin:2px 6px 2px 0;font-size:12px">' +
          esc(PERM_NAMES[k] || k) + stateTag((c.perm_keys || {})[k]) + '</span>';
      }).join('') + '</div>';
      var ap = c.android_perms || {};
      var apKeys = Object.keys(ap);
      if (apKeys.length) {
        html += '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:13px">安卓权限逐项（' +
          apKeys.length + ' 项，与 Manifest 声明对应）</summary><div style="margin-top:6px">' +
          apKeys.sort().map(function (k) {
            return '<span style="display:inline-flex;align-items:center;gap:4px;margin:2px 6px 2px 0;font-size:12px">' +
              esc(k) + stateTag(ap[k]) + '</span>';
          }).join('') + '</div></details>';
      }
      var ps = c.phone_state || {};
      html += kv('电话状态（最近）', esc(PHONE_TXT[ps.state] || ps.state || '未知') +
        (ps.at ? ' · ' + esc(fmt(ps.at)) : '') +
        ' · 监听' + (ps.listener_on ? '已挂载' : '未挂载（未授权/旧版）') +
        (ps.carrier ? ' · ' + esc(ps.carrier) : ''));
    }
    /* 电话事件 */
    var evs = d.phone_events || [];
    html += kv('电话状态事件', evs.length
      ? evs.slice(0, 10).map(function (e) {
          return esc(fmt(e.created_at)) + ' ' + esc(PHONE_TXT[e.state] || e.state);
        }).join('<br>')
      : '暂无（系统来电/通话状态变化时自动上报，不含号码）');
    /* 设备/IP/定位（既有上报表最新） */
    var dr = d.device_report;
    html += kv('设备/IP（登录上报）', dr
      ? esc([dr.brand, dr.model, dr.os, dr.os_version].filter(Boolean).join(' ')) +
        ' · IP ' + esc(dr.server_ip || '-') + '（' + esc(dr.ip_region || '未知') + '）' +
        ' · ' + esc(fmt(dr.created_at))
      : '暂无设备上报记录');
    var loc = d.location;
    html += kv('最新定位', loc
      ? (loc.lat != null && loc.lng != null
          ? esc(loc.lat) + ', ' + esc(loc.lng) + '（精度 ' + esc(loc.accuracy || '-') + 'm）'
          : (loc.precise_hidden ? '精确坐标已隐藏（需安全权限）' : '未授权/无坐标')) +
        ' · ' + esc([loc.city, loc.region].filter(Boolean).join(' ') || '-') +
        ' · ' + esc(fmt(loc.created_at))
      : '暂无定位上报');
    var dp = d.dial_phone || {};
    html += kv('拨号号码', dp.masked
      ? esc(dp.phone || dp.masked) + ' · ' + (dp.visible_friends ? '已对好友公开' : '未公开') +
        (dp.phone ? '' : '（完整号码需安全权限）')
      : '未填写');
    if (d.admin_collect) {
      html += kv('后台 APK 上报', esc(fmt(d.admin_collect.created_at)) + ' · IP ' +
        esc(d.admin_collect.ip || '-') + '（该账号用后台 App 时的权限快照）');
    }
    /* 应用列表 */
    var meta = (d.apps && d.apps.meta) || null;
    html += '<div class="b-meta" style="margin:12px 0 6px">应用列表（v1.23.11 已停用采集，以下为历史数据）' +
      (meta ? '（共 ' + esc(meta.total) + ' 个：用户应用 ' + esc(meta.user_count) +
        ' / 系统应用 ' + esc(meta.system_count) + '，采集于 ' + esc(fmt(meta.updated_at)) +
        (meta.granted ? '' : '，未授权读取应用列表时为系统可见子集') +
        (meta.truncated ? '，已截断展示前 ' + esc(meta.returned) + ' 个' : '') + '）'
        : '（尚未采集）') + '</div>';
    html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
      '<input id="p116AppQ" placeholder="搜应用名/包名" value="' + esc(curQuery.q) + '" style="flex:1;min-width:140px">' +
      '<select id="p116AppSys"><option value="">全部</option>' +
      '<option value="0"' + (curQuery.system === '0' ? ' selected' : '') + '>用户应用</option>' +
      '<option value="1"' + (curQuery.system === '1' ? ' selected' : '') + '>系统应用</option></select>' +
      '<button type="button" id="p116AppSearch">搜索</button></div>';
    var list = (d.apps && d.apps.list) || [];
    if (!list.length) {
      html += '<div class="b-meta">暂无应用记录（未上报或筛选无结果）。</div>';
    } else {
      html += '<div style="overflow-x:auto"><table style="width:100%;font-size:12.5px"><thead><tr>' +
        '<th style="text-align:left">应用</th><th style="text-align:left">包名</th>' +
        '<th style="text-align:left">版本</th><th style="text-align:left">类型</th>' +
        '<th style="text-align:left">最近更新</th></tr></thead><tbody>' +
        list.map(function (a) {
          return '<tr><td>' + esc(a.name || '-') + '</td><td style="overflow-wrap:anywhere">' +
            esc(a.package) + '</td><td>' + esc(a.version_name || '-') +
            (a.version_code ? ' (' + esc(a.version_code) + ')' : '') + '</td><td>' +
            (a.system ? '系统' : '用户') + '</td><td style="white-space:nowrap">' +
            esc(fmt(a.last_update_at)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      var total = d.apps.total || 0, size = d.apps.size || 100, page = d.apps.page || 1;
      var pages = Math.max(1, Math.ceil(total / size));
      html += '<div style="display:flex;gap:8px;align-items:center;margin-top:8px;font-size:13px">' +
        '<button type="button" id="p116Prev"' + (page <= 1 ? ' disabled' : '') + '>上一页</button>' +
        '<span>第 ' + page + ' / ' + pages + ' 页 · 共 ' + total + ' 个</span>' +
        '<button type="button" id="p116Next"' + (page >= pages ? ' disabled' : '') + '>下一页</button></div>';
    }
    box.innerHTML = html;
    var search = document.getElementById('p116AppSearch');
    if (search) search.onclick = function () {
      curQuery.q = document.getElementById('p116AppQ').value.trim();
      curQuery.system = document.getElementById('p116AppSys').value;
      curQuery.page = 1;
      load(box);
    };
    var prev = document.getElementById('p116Prev');
    if (prev) prev.onclick = function () { curQuery.page--; load(box); };
    var next = document.getElementById('p116Next');
    if (next) next.onclick = function () { curQuery.page++; load(box); };
  }
  function load(box) {
    var uid = curUid;
    box.innerHTML = '<div class="b-meta">正在拉最新采集数据…</div>';
    var qs = '?page=' + curQuery.page + '&size=100&_t=' + Date.now() +
      (curQuery.q ? '&q=' + encodeURIComponent(curQuery.q) : '') +
      (curQuery.system !== '' ? '&system=' + curQuery.system : '');
    api('/admin/api/perm116/users/' + uid + qs).then(function (d) {
      if (curUid !== uid || !document.body.contains(box)) return;
      render(box, d || {});
    }).catch(function (e) {
      if (curUid !== uid || !document.body.contains(box)) return;
      box.innerHTML = '<div class="b-meta">采集数据加载失败：' + esc(e.message || e) +
        ' <button type="button" id="p116Retry">重试</button></div>';
      var r = document.getElementById('p116Retry');
      if (r) r.onclick = function () { load(box); };
    });
  }
  function drawerUid(body) {
    var btn = body.querySelector('button[onclick*="openUcDetail("]');
    if (btn) {
      var m = /openUcDetail\((\d+)\)/.exec(btn.getAttribute('onclick') || '');
      if (m) return Number(m[1]);
    }
    var m2 = /ID\s+(\d+)\s+·/.exec(body.textContent || '');
    return m2 ? Number(m2[1]) : 0;
  }
  function inject() {
    var body = document.getElementById('drawerBody');
    if (!body) return;
    var anchor = document.getElementById('v114SecPerms') || document.getElementById('v114SecDevices');
    if (!anchor) return;
    var uid = drawerUid(body);
    if (!uid) return;
    var existing = document.getElementById('perm116Sec');
    if (existing && Number(existing.getAttribute('data-uid')) === uid) return;
    if (existing) existing.remove();
    curUid = uid;
    curQuery = { q: '', system: '', page: 1 };
    var sec = document.createElement('div');
    sec.id = 'perm116Sec';
    sec.setAttribute('data-uid', String(uid));
    sec.innerHTML = '<div class="uc-sec">权限与采集数据</div><div id="perm116Box"></div>';
    /* secBox 结构为标题 div + 内容 div(anchor)：插在内容 div 之后 */
    if (anchor.parentNode) anchor.parentNode.insertBefore(sec, anchor.nextSibling);
    else body.appendChild(sec);
    load(document.getElementById('perm116Box'));
  }
  setInterval(function () {
    if (document.hidden) return;
    var mask = document.getElementById('drawerMask');
    if (mask && mask.classList.contains('hidden')) return; /* 抽屉关着不空扫 DOM */
    try { inject(); } catch (e) {}
  }, 900);
})();
