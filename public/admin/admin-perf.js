/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.12) 后台流畅度层 admin-perf —— 必须在 admin.js 之前加载。
 * 1) 接口本地缓存：GET /admin/api/* 只读接口 15s 内直接命中本地、
 *    15s–10min 秒回缓存+后台静默刷新（stale-while-revalidate），
 *    切页不再每次等云端；写操作（POST/PUT/DELETE）后按资源前缀失效，
 *    操作结果永远以服务端为准。auth/导出/下载/流永不缓存。
 *    在途请求合并去重，同一接口并发只发一次。
 * 2) 次级模块懒加载：ops/ops2/ops3/ops4/backup/dressup/mascot/perms
 *    等约 500KB 不再进启动同步链，首帧后空闲加载、pointerdown 预载；
 *    未就绪时点到其入口（内联 onclick 未定义）自动排队重放。
 * 3) 点击即时按下态 + 长列表 content-visibility。
 * 回退：localStorage xc_admin_perf_off=1 刷新即整体停用并立即补载。 */
(function () {
  'use strict';
  if (window.__xcAdminPerf) return;
  window.__xcAdminPerf = true;
  var off = false;
  try { off = localStorage.getItem('xc_admin_perf_off') === '1'; } catch (e) {}

  /* ---- 懒加载次级模块 ---- */
  /* (优化1) 原 defer 启动链的动态页（约 403KB）移入懒加载第二梯队，按原
     相对顺序排在既有次级模块之前（它们原先就先于次级模块执行，switchTab
     包装链顺序不变）；perm-util 保留 defer（权限门须在 DCL 前就绪），
     且不再在 MODULES 里重复加载 perm-util/perms。侧栏按钮由各页注入，
     未就绪时 switchTab 未知页路径等 loadModules 后重放。 */
  var MODULES = [
    '/admin/perms.js?v=1350', '/admin/virus115.js?v=1350', '/js/perm116.js?v=1350',
    '/admin/perm116-admin.js?v=1350', '/admin/latency1172.js?v=1350',
    '/admin/trade118-admin.js?v=1350', '/admin/lottery1183-admin.js?v=1350',
    '/admin/wealth1186-admin.js?v=1350', '/admin/arena1186-admin.js?v=1350',
    '/admin/fx1187-admin.js?v=1350', '/admin/econ120-admin.js?v=1350', '/admin/v121-admin.js?v=1350', '/admin/album-privacy-admin.js?v=1350', '/admin/tax1232-admin.js?v=1350', '/admin/owner-inbox-admin.js?v=1350', '/admin/tree1238-admin.js?v=1350', '/admin/oss122-admin.js?v=1350', '/admin/equity-admin.js?v=1350',
    '/admin/vpay-admin.js?v=1350', '/admin/chess-admin.js?v=1350',
    '/admin/stock27.js?v=1350', '/admin/maple237-admin.js?v=1350', '/admin/island.js?v=1350', '/admin/float.js?v=1350',
    '/admin/face28.js?v=1350', '/admin/ai34.js?v=1350', '/admin/ai36.js?v=1350',
    '/admin/aichat37.js?v=1350', '/admin/rbac37.js?v=1350', '/admin/ai38.js?v=1350',
    '/js/app-update.js?v=1350',
    '/admin/ops.js?v=1350', '/admin/ops2.js?v=1350', '/admin/ops3.js?v=1350',
    '/admin/ops4.js?v=1350', '/admin/dressup.js?v=1350', '/admin/mascot.js?v=1350',
    '/admin/backup.js?v=1350', '/admin/v113.js?v=1350', '/admin/v114.js?v=1350', '/admin/mobile.js?v=1350', '/js/qrcode-gen.js?v=1350'
  ];
  var ready = false, loading = null, failed = false;
  function loadAll() {
    if (!loading) {
      loading = MODULES.reduce(function (p, src) {
        return p.then(function () {
          return new Promise(function (resolve) {
            var s = document.createElement('script');
            s.src = src; s.async = false;
            var done = false;
            var finish = function (ok) {
              if (done) return; done = true;
              clearTimeout(timer);
              if (!ok) { s.remove(); failed = true; }
              resolve();
            };
            /* (修复5) 单模块 20 秒超时：挂起不再堵死整条懒加载链与点击重放；
               失败清 loading 缓存，下次点击/切页可重试（已成功模块有防重入
               守卫或重复执行无害，失败模块重新拉取）。 */
            var timer = setTimeout(function () { finish(false); }, 20000);
            s.onload = function () { finish(true); };
            s.onerror = function () { finish(false); };
            document.head.appendChild(s);
          });
        });
      }, Promise.resolve()).then(function () { if (failed) { loading = null; failed = false; } else ready = true; });
    }
    return loading;
  }
  window.__xcAdminLoadModules = loadAll;
  document.addEventListener('click', function (e) {
    if (ready || off) return;
    var el = e.target && e.target.closest ? e.target.closest('[onclick]') : null;
    if (!el) return;
    var m = (el.getAttribute('onclick') || '').match(/^\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/);
    if (!m || typeof window[m[1]] === 'function') return;
    e.preventDefault(); e.stopPropagation();
    loadAll().then(function () {
      /* (修复5) 重放前判函数存在：模块加载失败不再盲目重放出未定义错误 */
      if (typeof window[m[1]] === 'function') el.click();
      else if (typeof window.toast === 'function') window.toast('页面模块加载失败，请检查网络后重试', 'err');
    });
  }, true);
  document.addEventListener('pointerdown', function () { loadAll(); }, { capture: true, passive: true, once: true });
  function schedule() {
    if (off) { loadAll(); return; }
    if (document.hidden) {
      document.addEventListener('visibilitychange', function once() {
        if (!document.hidden) { document.removeEventListener('visibilitychange', once); schedule(); }
      });
      return;
    }
    if ('requestIdleCallback' in window) requestIdleCallback(function () { loadAll(); }, { timeout: 1500 });
    else setTimeout(loadAll, 400);
  }
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule);

  /* ---- 接口缓存 ---- */
  if (off || typeof window.fetch !== 'function') return;
  var rawFetch = window.fetch.bind(window);
  var cache = new Map(), inflight = new Map(), epochByPrefix = {};
  var FRESH = 15000, STALE = 10 * 60 * 1000;
  function cacheable(url, method) {
    if (method !== 'GET') return false;
    if (url.indexOf('/admin/api/') < 0) return false;
    if (/\/auth\/|export|download|\/stream|full-profile|\/nfc\/|\/bluetooth\//.test(url)) return false;
    /* (v1.16.3) 一次性凭证/原图文件永不缓存：ticket 被缓存复用必 403、
       图片二进制被当文本缓存必裂图（后台查看原图真机故障根因之一） */
    if (/\/ticket(\?|$)|\/file(\?|$)|face\/users\/\d+\/(photos|backup)|face\/photos\//.test(url)) return false;
    return true;
  }
  function toResponse(entry) {
    return new Response(entry.body, { status: entry.status, headers: { 'Content-Type': entry.ct || 'application/json' } });
  }
  /* (v1.16.2) 后台 GET 接口 30 秒超时：服务端挂起时骨架不再永久转，出可重试的错误。
     写操作/上传/导出/流不设此超时（病毒全站扫描、备份、APK 上传本就耗时）。 */
  function fetchWithTimeout(input, init, url, method) {
    if (method !== 'GET' || (url.indexOf('/admin/api/') < 0 && url.indexOf('/api/admin/') < 0) ||
        /export|download|\/stream/.test(url) || typeof AbortController !== 'function' ||
        (init && init.signal)) return rawFetch(input, init);
    var ctl = new AbortController();
    var timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 30000);
    var opts = Object.assign({}, init || {}, { signal: ctl.signal });
    return rawFetch(input, opts).then(function (r) { clearTimeout(timer); return r; },
      function (err) {
        clearTimeout(timer);
        if (err && (err.name === 'AbortError' || /abort/i.test(String(err.message || err)))) {
          throw new Error('请求超时（30 秒无响应），请检查网络后重试');
        }
        throw err;
      });
  }
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' && (url.indexOf('/admin/api/') >= 0 || url.indexOf('/api/admin/') >= 0)) {
      /* v1.23.21 按资源前缀失效：写 /admin/api/announce 只失效 announce 相关缓存，
         不再全量清空（改一条公告不作废全部）。epoch 按前缀记，防在途旧响应回填。 */
      var seg = (url.split('?')[0].match(/\/(?:admin\/api|api\/admin)\/([^/]+)/) || [])[1] || '';
      epochByPrefix[seg] = (epochByPrefix[seg] || 0) + 1;
      cache.forEach(function (v, k) { if (k.indexOf('/' + seg + '/') >= 0 || k.indexOf('/' + seg + '?') >= 0 || k.indexOf('/' + seg + '|') >= 0) cache.delete(k); });
      inflight.forEach(function (v, k) { if (k.indexOf('/' + seg + '/') >= 0) inflight.delete(k); });
    }
    if (!cacheable(url, method)) return fetchWithTimeout(input, init, url, method);
    // (v1.15.2) 缓存键绑账号令牌尾段：同浏览器换管理员不串看他人缓存
    var authH = ''; try { authH = String((init && init.headers && (init.headers.Authorization || init.headers.authorization)) || '').slice(-16); } catch (e) {}
    var ckey = url + '|' + authH;
    var now = Date.now(), hit = cache.get(ckey);
    var doFetch = function () {
      if (inflight.has(ckey)) return inflight.get(ckey).then(function (e) { return toResponse(e); });
      var mySeg = (url.split('?')[0].match(/\/(?:admin\/api|api\/admin)\/([^/]+)/) || [])[1] || ''; var myEpoch = epochByPrefix[mySeg] || 0;
      var p = fetchWithTimeout(input, init, url, method).then(function (r) {
        return r.clone().text().then(function (body) {
          if (r.ok && myEpoch === (epochByPrefix[mySeg] || 0)) cache.set(ckey, { t: Date.now(), status: r.status, body: body, ct: r.headers.get('Content-Type') });
          var entry = { status: r.status, body: body, ct: r.headers.get('Content-Type') };
          if (inflight.get(ckey) === p) inflight.delete(ckey);
          return entry;
        });
      }).catch(function (err) { inflight.delete(ckey); throw err; });
      inflight.set(ckey, p);
      return p;
    };
    if (hit && now - hit.t < FRESH) return Promise.resolve(toResponse(hit));
    if (hit && now - hit.t < STALE) { doFetch().catch(function () {}); return Promise.resolve(toResponse(hit)); }
    return doFetch().then(function (e) { return e instanceof Response ? e : toResponse(e); }).catch(function (err) {
      if (hit) return toResponse(hit); /* 断网回退缓存，不白屏 */
      throw err;
    });
  };

  /* ---- 渲染兜底 ---- */
  try {
    var st = document.createElement('style');
    st.textContent = '.list-item{content-visibility:auto;contain-intrinsic-size:auto 48px}.card{content-visibility:auto;contain-intrinsic-size:auto 180px}'
      + 'button:active,.nav-item:active{opacity:.75}';
    document.head.appendChild(st);
  } catch (e) {}
})();
