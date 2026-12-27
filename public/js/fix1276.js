/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.45 电池监控（自研，参考 Plus Plus Battery 的功能清单，未复制其代码/素材）：
   电量/充电状态/健康/温度/电压/电流/功率/循环次数/满充容量/设计容量/健康度，
   历史记录本机保存可导出，悬浮小窗（页内）。原生桥 getBatteryInfo 提供真数据，
   网页版降级 navigator.getBattery（只有电量/充电，如实标注）。 */
(function () {
  'use strict';
  if (window.__xcBattery1276) return;
  window.__xcBattery1276 = true;
  var HIST_KEY = 'xc_battery_hist1276';
  var timer = 0, floatEl = null, floatTimer = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function bridge() { return window.XCBridge || window.AndroidBridge || null; }
  function readNative() {
    var b = bridge();
    if (!b || typeof b.getBatteryInfo !== 'function') return null;
    try { return JSON.parse(b.getBatteryInfo() || 'null'); } catch (e) { return null; }
  }
  function readWeb() {
    if (!navigator.getBattery) return Promise.resolve(null);
    return navigator.getBattery().then(function (b) {
      return { level: Math.round((b.level || 0) * 100), charging: !!b.charging,
        status: b.charging ? '充电中' : '放电中', source: 'web',
        chargingTime: b.chargingTime, dischargingTime: b.dischargingTime };
    }).catch(function () { return null; });
  }
  function fmt(v, unit, digits) {
    if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return '—';
    if (typeof v === 'number' && digits != null) v = v.toFixed(digits);
    return v + (unit || '');
  }
  function healthPct(d) {
    if (d && d.chargeFullMah > 0 && d.chargeFullDesignMah > 0) {
      return Math.round(d.chargeFullMah / d.chargeFullDesignMah * 1000) / 10;
    }
    return null;
  }
  function saveHist(d) {
    if (!d || d.level == null) return;
    try {
      var rows = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
      var last = rows[rows.length - 1];
      var now = Date.now();
      if (last && now - last.at < 60000 && last.level === d.level) return;
      rows.push({ at: now, level: d.level, charging: !!d.charging,
        temp: d.temperatureC != null ? d.temperatureC : null,
        cycle: d.cycleCount != null ? d.cycleCount : null,
        full: d.chargeFullMah || null, design: d.chargeFullDesignMah || null });
      if (rows.length > 500) rows = rows.slice(rows.length - 500);
      localStorage.setItem(HIST_KEY, JSON.stringify(rows));
    } catch (e) {}
  }
  function histRows() {
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch (e) { return []; }
  }
  function rowsHtml(d) {
    if (!d) return '<div class="b-meta">这台设备没读到电池数据。网页版浏览器可能不支持，用小聊 App 打开能看全。</div>';
    var hp = healthPct(d);
    var power = (d.voltageV != null && d.currentMa != null)
      ? Math.abs(d.voltageV * d.currentMa / 1000) : null;
    var items = [
      ['电量', fmt(d.level, '%')],
      ['状态', d.status || (d.charging ? '充电中' : '放电中')],
      ['充电方式', d.plugged || '—'],
      ['健康状态', d.health || '—'],
      ['健康度（满充/设计）', hp != null ? hp + '%' : '—（系统未开放满充容量）'],
      ['满充容量', fmt(d.chargeFullMah, ' mAh')],
      ['设计容量', fmt(d.chargeFullDesignMah, ' mAh')],
      ['循环次数', fmt(d.cycleCount, ' 次')],
      ['温度', fmt(d.temperatureC, ' ℃', 1)],
      ['电压', fmt(d.voltageV, ' V', 3)],
      ['电流', d.currentMa != null ? (d.currentMa > 0 ? '+' : '') + Math.round(d.currentMa) + ' mA' : '—'],
      ['功率', power != null ? power.toFixed(2) + ' W' : '—'],
      ['剩余电量', fmt(d.chargeCounterMah, ' mAh')],
      ['电池类型', d.technology || '—'],
      ['数据来源', d.source === 'native' ? '手机系统（原生读取）' : '浏览器（只有电量/充电状态）'],
    ];
    return '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0">'
      + items.map(function (it) {
          return '<div style="background:rgba(127,127,127,.10);border-radius:14px;padding:12px">'
            + '<div class="b-meta">' + esc(it[0]) + '</div><b style="font-size:17px">' + esc(it[1]) + '</b></div>';
        }).join('') + '</div>'
      + (d.level != null
        ? '<div style="height:12px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden">'
          + '<div style="height:100%;width:' + Math.max(0, Math.min(100, d.level)) + '%;background:'
          + (d.level <= 20 ? '#e5484d' : d.charging ? '#07c160' : '#2456a6') + '"></div></div>' : '');
  }
  function histHtml() {
    var rows = histRows().slice(-12).reverse();
    if (!rows.length) return '<div class="b-meta">还没有历史记录，打开本页停留一会儿就会自动记（每分钟一条）。</div>';
    return rows.map(function (r) {
      return '<div class="b-meta" style="padding:6px 0;border-bottom:1px solid rgba(127,127,127,.12)">'
        + new Date(r.at).toLocaleString('zh-CN') + ' · ' + r.level + '%'
        + (r.charging ? ' · 充电中' : '') + (r.temp != null ? ' · ' + r.temp + '℃' : '')
        + (r.cycle != null ? ' · 循环 ' + r.cycle + ' 次' : '') + '</div>';
    }).join('');
  }
  function refresh(box) {
    var d = readNative();
    var render = function (data) {
      if (!box.isConnected) { clearInterval(timer); return; }
      saveHist(data);
      box.querySelector('#xcBattBody1276').innerHTML = rowsHtml(data);
      box.querySelector('#xcBattHist1276').innerHTML = histHtml();
      box.querySelector('#xcBattAt1276').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN');
    };
    if (d) render(d); else readWeb().then(render);
  }
  window.openBattery1276 = function () {
    if (typeof window.openModal !== 'function') return;
    openModal('<h3>电池监控</h3>'
      + '<div class="b-meta">电量、健康、循环次数、满充容量、温度电压电流，<span id="xcBattAt1276"></span>，每 5 秒刷新。</div>'
      + '<div id="xcBattBody1276">读取中…</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">'
      + '<button type="button" class="ghost" id="xcBattFloat1276">悬浮小窗</button>'
      + '<button type="button" class="ghost" id="xcBattExport1276">导出历史</button>'
      + '<button type="button" class="ghost" id="xcBattClear1276">清空历史</button></div>'
      + '<h4>历史记录</h4><div id="xcBattHist1276"></div>'
      + '<div class="b-meta" style="margin-top:10px">说明：循环次数和满充容量要看手机系统是否开放读取，读不到会显示「—」，不会编数字。历史只存本机。</div>');
    var box = document.getElementById('modalBox') || document.body;
    refresh(box);
    clearInterval(timer);
    timer = setInterval(function () { refresh(box); }, 5000);
    var fl = document.getElementById('xcBattFloat1276');
    if (fl) fl.onclick = function () { toggleFloat(); };
    var ex = document.getElementById('xcBattExport1276');
    if (ex) ex.onclick = function () {
      var rows = histRows();
      var csv = '时间,电量%,充电中,温度C,循环次数,满充mAh,设计mAh\n' + rows.map(function (r) {
        return [new Date(r.at).toISOString(), r.level, r.charging ? 1 : 0,
          r.temp == null ? '' : r.temp, r.cycle == null ? '' : r.cycle,
          r.full || '', r.design || ''].join(',');
      }).join('\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = 'xiaochat-battery-history.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    };
    var cl = document.getElementById('xcBattClear1276');
    if (cl) cl.onclick = function () {
      try { localStorage.removeItem(HIST_KEY); } catch (e) {}
      refresh(box);
    };
  };
  function toggleFloat() {
    if (floatEl) { floatEl.remove(); floatEl = null; clearInterval(floatTimer); return; }
    floatEl = document.createElement('div');
    floatEl.id = 'xcBattFloatEl1276';
    floatEl.style.cssText = 'position:fixed;right:10px;top:calc(64px + env(safe-area-inset-top));z-index:99990;'
      + 'background:rgba(16,18,24,.88);color:#fff;border-radius:14px;padding:9px 12px;font-size:13px;'
      + 'box-shadow:0 8px 24px rgba(0,0,0,.28);cursor:pointer;user-select:none';
    floatEl.title = '点一下关闭悬浮小窗';
    document.body.appendChild(floatEl);
    var paint = function () {
      var d = readNative();
      var done = function (data) {
        if (!floatEl) return;
        floatEl.textContent = data && data.level != null
          ? '电池 ' + data.level + '%' + (data.charging ? ' · 充电中' : '')
            + (data.temperatureC != null ? ' · ' + data.temperatureC + '℃' : '')
            + (data.cycleCount != null ? ' · 循环' + data.cycleCount : '')
          : '电池数据读不到';
      };
      if (d) done(d); else readWeb().then(done);
    };
    paint();
    floatTimer = setInterval(paint, 5000);
    floatEl.onclick = toggleFloat;
    if (typeof window.toast === 'function') toast('电池悬浮小窗已开，点小窗关闭');
  }
  /* v1.23.45 哈苏相机：内嵌原 APK（此前 v6.5 同包），已装直接打开原界面，
     未装走系统安装；界面功能 1:1 保留。名称/商标归权利方，本入口为用户自备应用集成。 */
  window.openHasselblad1276 = function () {
    var b = bridge();
    if (b && typeof b.openHasselbladCamera === 'function') {
      try {
        var r = String(b.openHasselbladCamera() || '');
        if (r === 'launched') return;
        if (r === 'install') {
          if (typeof window.toast === 'function') toast('第一次打开要先安装哈苏相机，装好后再点一次入口');
          return;
        }
      } catch (e) {}
    }
    if (typeof window.toast === 'function') {
      toast('哈苏相机在小聊 App 里打开（网页版没有原生相机模块）');
    }
  };

  /* v1.23.45 隐藏专区（自研）：隐藏位置=「我」页连点自己的昵称 5 次（3 秒内），
     弹出邀请码输入；邀请码由站长在后台「隐藏专区」设置，服务端加盐哈希校验，
     输对解锁站长配置的标题/说明/链接，解锁令牌本机保存、到期重新输入。
     不含任何第三方破解/影视音乐解析/盗版资源，内容全由站长配置。 */
  var HIDDEN_KEY = 'xc_hidden1276_token';
  function hiddenApi(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    var tk = '';
    try { tk = localStorage.getItem('xc_token') || ''; } catch (e) {}
    if (tk) headers.Authorization = 'Bearer ' + tk;
    if (opts.hiddenToken) headers['X-Hidden-Token'] = opts.hiddenToken;
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.msg || '请求失败');
        return d.data || d;
      });
    });
  }
  function showHiddenContent(d) {
    var links = (d.links || []).map(function (x) {
      return '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" '
        + 'style="display:block;padding:12px;border:1px solid rgba(127,127,127,.25);border-radius:14px;margin:8px 0;color:inherit;text-decoration:none">'
        + esc(x.name) + ' <span class="b-meta">›</span></a>';
    }).join('');
    openModal('<h3>' + esc(d.title || '隐藏专区') + '</h3>'
      + '<div style="white-space:pre-wrap;line-height:1.7">' + esc(d.body || '') + '</div>'
      + (links || '<div class="b-meta" style="margin-top:10px">站长还没往专区里放链接。</div>')
      + '<button type="button" class="ghost" id="xcHiddenLock1276" style="margin-top:12px">退出专区（清除本机解锁）</button>');
    var lk = document.getElementById('xcHiddenLock1276');
    if (lk) lk.onclick = function () {
      try { localStorage.removeItem(HIDDEN_KEY); } catch (e) {}
      if (typeof window.toast === 'function') toast('已退出隐藏专区，下次要重新输入邀请码');
      if (typeof window.closeModal === 'function') closeModal();
    };
  }
  window.openHidden1276 = function () {
    if (typeof window.openModal !== 'function') return;
    var saved = '';
    try { saved = localStorage.getItem(HIDDEN_KEY) || ''; } catch (e) {}
    if (saved) {
      hiddenApi('/api/hidden1276/content', { hiddenToken: saved })
        .then(showHiddenContent)
        .catch(function () {
          try { localStorage.removeItem(HIDDEN_KEY); } catch (e) {}
          window.openHidden1276();
        });
      return;
    }
    openModal('<h3>隐藏专区</h3>'
      + '<div class="b-meta">输入站长给你的邀请码/密码，输对才能进去。输错 5 次会锁定 10 分钟。</div>'
      + '<input id="xcHiddenCode1276" type="password" autocomplete="off" placeholder="请输入邀请码" '
      + 'style="width:100%;box-sizing:border-box;padding:12px;border-radius:12px;margin:12px 0">'
      + '<button type="button" id="xcHiddenGo1276" style="width:100%;padding:12px;border-radius:12px">解锁进入</button>');
    var go = document.getElementById('xcHiddenGo1276');
    var inp = document.getElementById('xcHiddenCode1276');
    var submit = function () {
      var code = inp ? inp.value.trim() : '';
      if (!code) { if (typeof window.toast === 'function') toast('先输入邀请码'); return; }
      go.disabled = true; go.textContent = '校验中…';
      hiddenApi('/api/hidden1276/unlock', { method: 'POST', body: { code: code } })
        .then(function (d) {
          try { localStorage.setItem(HIDDEN_KEY, d.token || ''); } catch (e) {}
          showHiddenContent(d);
        })
        .catch(function (e) {
          go.disabled = false; go.textContent = '解锁进入';
          if (typeof window.toast === 'function') toast(e.message || '邀请码不对');
        });
    };
    if (go) go.onclick = submit;
    if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  };
  var nickTaps = [];
  document.addEventListener('click', function (e) {
    var nameEl = e.target && e.target.closest ? e.target.closest('#meCardName') : null;
    if (!nameEl) return;
    var now = Date.now();
    nickTaps = nickTaps.filter(function (t) { return now - t < 3000; });
    nickTaps.push(now);
    if (nickTaps.length >= 5) { nickTaps = []; window.openHidden1276(); }
  }, true);

  /* v1.23.45 内置浏览器（自研，参考 Via 类浏览器功能清单，未复制其代码/素材/商标）：
     App 内走原生 WebView 浏览器（多标签/书签/历史/下载/桌面版），网页版新窗口打开。 */
  window.openBrowser1276 = function (url) {
    var b = bridge();
    if (b && typeof b.openNativeBrowser === 'function') {
      try { if (b.openNativeBrowser(url || '')) return; } catch (e) {}
    }
    var target = url || 'https://www.bing.com/';
    window.open(target, '_blank', 'noopener');
    if (typeof window.toast === 'function') toast('网页版已在新窗口打开；小聊 App 里是内置浏览器（标签/书签/历史/下载）');
  };

  /* v1.23.45 设备检测（自研中文，参考 CPU-Z 类工具功能清单，未复制其代码/商标）：
     常用靠前（概览/跑分/CPU/内存存储/电池/屏幕/网络），不常用收起（传感器/系统详情）。
     性能跑分真跑 6 项约 3 秒，原始指标交服务端重算上榜，防刷校验见 bench1276。 */
  function gb(bytes) {
    if (!bytes) return '—';
    return (bytes / 1073741824).toFixed(1) + ' GB';
  }
  function deviceInfo() {
    var b = bridge();
    if (b && typeof b.getDeviceInfo1276 === 'function') {
      try { var d = JSON.parse(b.getDeviceInfo1276() || 'null'); if (d) { d.source = 'native'; return d; } } catch (e) {}
    }
    var gl = '';
    try {
      var c = document.createElement('canvas');
      var ctx = c.getContext('webgl');
      var ext = ctx && ctx.getExtension('WEBGL_debug_renderer_info');
      if (ext) gl = ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
    } catch (e) {}
    return { source: 'web', model: '网页版（浏览器）', cpuCores: navigator.hardwareConcurrency || null,
      ramTotalBytes: navigator.deviceMemory ? navigator.deviceMemory * 1073741824 : null,
      screenWidthPx: screen.width * (window.devicePixelRatio || 1),
      screenHeightPx: screen.height * (window.devicePixelRatio || 1),
      gpu: gl, networkType: navigator.connection ? (navigator.connection.effectiveType || '') : '',
      userAgent: navigator.userAgent };
  }
  function kvRows(items) {
    return items.filter(function (it) { return it[1] != null && it[1] !== '' && it[1] !== '—'; })
      .map(function (it) {
        return '<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(127,127,127,.12)">'
          + '<span class="b-meta">' + esc(it[0]) + '</span><b style="text-align:right;word-break:break-all">' + esc(it[1]) + '</b></div>';
      }).join('') || '<div class="b-meta">这台设备没开放这项数据。</div>';
  }
  function sectionHtml(title, inner, open) {
    return '<details ' + (open ? 'open' : '') + ' style="margin:10px 0;border:1px solid rgba(127,127,127,.22);border-radius:14px;padding:10px 12px">'
      + '<summary style="font-weight:700;cursor:pointer">' + esc(title) + '</summary>'
      + '<div style="margin-top:6px">' + inner + '</div></details>';
  }
  window.openDevice1276 = function () {
    if (typeof window.openModal !== 'function') return;
    var d = deviceInfo();
    var batt = readNative();
    var freqText = (d.cpuFreqs || []).map(function (f) {
      return '核心' + (f.core + 1) + ' ' + (f.curMhz || '—') + '/' + (f.maxMhz || '—') + ' MHz';
    }).join('；');
    var sensors = (d.sensors || []).map(function (x) {
      return '<div class="b-meta" style="padding:4px 0">' + esc(x.name) + (x.vendor ? ' · ' + esc(x.vendor) : '') + '</div>';
    }).join('');
    openModal('<h3>设备检测</h3>'
      + '<div class="b-meta">' + (d.source === 'native' ? '数据来自手机系统原生读取，读不到的项不显示、不编数字。' : '网页版只能读浏览器开放的数据，用小聊 App 打开看全。') + '</div>'
      + sectionHtml('概览', kvRows([
          ['品牌', d.brand], ['型号', d.model], ['处理器', d.socModel || d.hardware],
          ['安卓版本', d.androidVersion ? 'Android ' + d.androidVersion : null],
          ['内存', d.ramTotalBytes ? gb(d.ramTotalBytes) : null],
          ['存储可用', d.storageAvailBytes ? gb(d.storageAvailBytes) + ' / ' + gb(d.storageTotalBytes) : null],
        ]), true)
      + '<div style="border:1px solid rgba(127,127,127,.22);border-radius:14px;padding:12px;margin:10px 0">'
      + '<b>手机性能跑分</b><div class="b-meta" style="margin:6px 0">真跑整数/浮点/字符串/数据/排序/绘图 6 项约 3 秒，分数由服务器按原始成绩重算，跑完才能上排行榜。</div>'
      + '<div id="xcBenchResult1276" style="font-size:22px;font-weight:800;margin:8px 0"></div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
      + '<button type="button" id="xcBenchRun1276" style="padding:10px 16px;border-radius:12px">开始跑分</button>'
      + '<button type="button" class="ghost" id="xcBenchRank1276">性能排行榜</button></div>'
      + '<div id="xcBenchRankBody1276" style="margin-top:10px"></div></div>'
      + sectionHtml('处理器 CPU', kvRows([
          ['核心数', d.cpuCores ? d.cpuCores + ' 核' : null],
          ['架构', (d.abis || []).join('、')],
          ['各核频率（当前/最高）', freqText],
          ['主板', d.board], ['硬件', d.hardware],
        ]), true)
      + sectionHtml('内存与存储', kvRows([
          ['运行内存总量', d.ramTotalBytes ? gb(d.ramTotalBytes) : null],
          ['运行内存可用', d.ramAvailBytes ? gb(d.ramAvailBytes) : null],
          ['存储总量', d.storageTotalBytes ? gb(d.storageTotalBytes) : null],
          ['存储可用', d.storageAvailBytes ? gb(d.storageAvailBytes) : null],
        ]), true)
      + sectionHtml('电池', batt ? kvRows([
          ['电量', batt.level != null ? batt.level + '%' : null],
          ['状态', batt.status], ['健康', batt.health],
          ['循环次数', batt.cycleCount != null ? batt.cycleCount + ' 次' : null],
          ['温度', batt.temperatureC != null ? batt.temperatureC + ' ℃' : null],
        ]) + '<button type="button" class="ghost" onclick="openBattery1276()">打开电池监控详情</button>'
        : '<div class="b-meta">网页版读不到详细电池数据。</div>', true)
      + sectionHtml('屏幕', kvRows([
          ['分辨率', d.screenWidthPx ? Math.round(d.screenWidthPx) + ' × ' + Math.round(d.screenHeightPx) : null],
          ['像素密度', d.screenDensityDpi ? d.screenDensityDpi + ' dpi' : null],
          ['刷新率', d.refreshRateHz ? d.refreshRateHz + ' Hz' : null],
          ['图形处理器', d.gpu],
        ]), true)
      + sectionHtml('网络', kvRows([
          ['网络类型', d.networkType],
          ['下行带宽估计', d.networkDownKbps ? Math.round(d.networkDownKbps / 1000) + ' Mbps' : null],
          ['上行带宽估计', d.networkUpKbps ? Math.round(d.networkUpKbps / 1000) + ' Mbps' : null],
        ]), true)
      + sectionHtml('传感器（' + ((d.sensors || []).length) + ' 个）', sensors || '<div class="b-meta">没读到传感器列表。</div>', false)
      + sectionHtml('系统详情', kvRows([
          ['制造商', d.manufacturer], ['设备代号', d.device],
          ['系统版本等级', d.sdkInt], ['安全补丁', d.securityPatch],
          ['内核', d.kernel], ['虚拟机版本', d.javaVm], ['浏览器标识', d.userAgent],
        ]), false));
    var runBtn = document.getElementById('xcBenchRun1276');
    if (runBtn) runBtn.onclick = function () { runBenchmark1276(d, runBtn); };
    var rankBtn = document.getElementById('xcBenchRank1276');
    if (rankBtn) rankBtn.onclick = showBenchRank1276;
  };
  function benchTest(name, ms, batchFn) {
    return new Promise(function (resolve) {
      var ops = 0, start = performance.now();
      var step = function () {
        var sliceStart = performance.now();
        while (performance.now() - sliceStart < 40) ops += batchFn();
        if (performance.now() - start < ms) setTimeout(step, 0);
        else resolve({ name: name, ops: ops });
      };
      step();
    });
  }
  function runBenchmark1276(d, btn) {
    var out = document.getElementById('xcBenchResult1276');
    btn.disabled = true;
    var token = '';
    hiddenApi('/api/bench1276/challenge').then(function (r) { token = r.token; })
      .catch(function () { token = ''; })
      .then(function () {
        var started = Date.now();
        var tests = [
          ['int_ops', function () { var x = 0; for (var i = 0; i < 20000; i++) x = (x + i * 31) % 1000000007; return 20000; }],
          ['float_ops', function () { var x = 0; for (var i = 1; i < 5000; i++) x += Math.sin(i) * Math.sqrt(i); return 5000; }],
          ['string_ops', function () { var s = ''; for (var i = 0; i < 200; i++) s += 'xiaochat' + i; return s.split('chat').length; }],
          ['json_ops', function () { var o = { a: [1, 2, 3, 4, 5], b: 'test', c: { d: 42 } }; for (var i = 0; i < 200; i++) JSON.parse(JSON.stringify(o)); return 200; }],
          ['sort_ops', function () { var a = []; for (var i = 0; i < 2000; i++) a.push(Math.random()); a.sort(function (x, y) { return x - y; }); return 1; }],
          ['canvas_ops', function () {
            var c = runBenchmark1276._c || (runBenchmark1276._c = document.createElement('canvas'));
            c.width = 300; c.height = 300;
            var ctx = c.getContext('2d');
            for (var i = 0; i < 300; i++) { ctx.fillStyle = 'rgb(' + (i % 255) + ',80,160)'; ctx.fillRect(i % 280, (i * 7) % 280, 20, 20); }
            return 300;
          }],
        ];
        var metrics = {};
        var chain = Promise.resolve();
        tests.forEach(function (t, idx) {
          chain = chain.then(function () {
            if (out) out.textContent = '跑分中 ' + (idx + 1) + '/6 …';
            return benchTest(t[0], 500, t[1]).then(function (r) { metrics[t[0]] = r.ops; });
          });
        });
        return chain.then(function () {
          metrics.duration_ms = Date.now() - started;
          if (out) out.textContent = '提交服务器校验…';
          return hiddenApi('/api/bench1276/submit', { method: 'POST', body: {
            token: token, metrics: metrics,
            model: d.model || '未知机型', brand: d.brand || d.manufacturer || '',
          } });
        });
      })
      .then(function (r) {
        btn.disabled = false;
        if (out) out.innerHTML = esc(r.score) + ' 分 <span class="b-meta">排行榜第 ' + esc(r.rank) + ' 名（共 ' + esc(r.total) + ' 台上榜）</span>';
        showBenchRank1276();
      })
      .catch(function (e) {
        btn.disabled = false;
        if (out) out.textContent = '';
        if (typeof window.toast === 'function') toast(e.message || '跑分提交失败');
      });
  }
  function showBenchRank1276() {
    var box = document.getElementById('xcBenchRankBody1276');
    if (!box) return;
    box.innerHTML = '<div class="b-meta">加载排行榜…</div>';
    hiddenApi('/api/bench1276/leaderboard').then(function (r) {
      var list = r.list || [];
      if (!list.length) { box.innerHTML = '<div class="b-meta">还没有人上榜，跑完分就是第一名。</div>'; return; }
      box.innerHTML = '<b>手机性能排行榜</b><div class="b-meta">真跑完评测才上榜，分数服务器重算；机型为设备自报。</div>'
        + list.map(function (x) {
            return '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid rgba(127,127,127,.12)">'
              + '<span>' + x.rank + '. ' + esc((x.brand ? x.brand + ' ' : '') + x.model)
              + ' <span class="b-meta">' + esc(x.user) + '</span></span><b>' + esc(x.score) + ' 分</b></div>';
          }).join('');
    }).catch(function (e) { box.innerHTML = '<div class="b-meta">排行榜加载失败：' + esc(e.message) + '</div>'; });
  }
})();
