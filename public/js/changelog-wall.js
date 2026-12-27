/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R17) 版本动态墙 + 协议更新同意弹窗（客户端）
 * 入口：关于小聊页注入「版本动态」行；更新弹窗「查看详情」也可打开。
 * 数据全走 /api/changelog/*，石墨风、无 emoji；失败可重试。 */
(function () {
  'use strict';
  if ((location.pathname || '').indexOf('/admin') === 0) return;
  var CATS = { feature: '新功能', optimize: '体验优化', bugfix: 'Bug 修复', security: '安全修复' };
  var LEVELS = { major: '重大更新', minor: '功能更新', patch: '修复更新' };
  var VIS = { all: '全部用户', vip: 'VIP', svip: 'SVIP', admin: '管理员', ids: '指定用户' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function authHeaders() {
    var h = { 'Accept': 'application/json' };
    try { var t = localStorage.getItem('xc_token'); if (t) h.Authorization = 'Bearer ' + t; } catch (e) {}
    return h;
  }
  function fmtDate(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  var overlay = null, state = { cat: '', page: 1, size: 10, total: 0, list: [], loading: false };

  function itemHtml(it) {
    var bug = it.category === 'bugfix';
    var detailRows = '';
    if (bug) {
      var rows = [
        ['现象', it.detail], ['影响范围', it.impact], ['严重级别', it.severity],
        ['修复版本', it.fix_version], ['修复说明', it.fix_note], ['验证状态', it.verify_status],
        ['反馈编号', it.feedback_no]
      ].filter(function (r) { return r[1]; });
      detailRows = rows.map(function (r) {
        return '<div style="display:flex;gap:8px;padding:3px 0"><span style="flex:0 0 64px;color:#6B7280">' + r[0] + '</span><span style="flex:1;word-break:break-word">' + esc(r[1]) + '</span></div>';
      }).join('');
    } else if (it.detail) {
      detailRows = '<div style="word-break:break-word">' + esc(it.detail) + '</div>';
    }
    return '<div class="xcw-item" style="border-top:1px solid #EEF0F2;padding:10px 0">' +
      '<div style="display:flex;align-items:center;gap:8px;cursor:pointer" data-xcw-toggle>' +
      '<span style="flex:0 0 auto;font-size:11px;padding:2px 7px;border-radius:20px;background:' +
        (bug ? '#FDECEA;color:#B3261E' : it.category === 'security' ? '#FFF4E0;color:#8A5A00' : '#EEF1F4;color:#2F3440') + '">' + (CATS[it.category] || it.category) + '</span>' +
      '<span style="flex:1;font-size:14px;font-weight:600;color:#1F2329;word-break:break-word">' + esc(it.title) + '</span>' +
      (detailRows ? '<span style="color:#9AA1AB;font-size:13px" data-xcw-arrow>展开</span>' : '') +
      '</div>' +
      (detailRows ? '<div data-xcw-body style="display:none;margin-top:8px;font-size:13px;line-height:1.7;color:#3A404D;background:#F7F8FA;border-radius:8px;padding:10px 12px">' + detailRows + '</div>' : '') +
      '</div>';
  }
  function versionHtml(v) {
    var cats = {};
    (v.items || []).forEach(function (it) { cats[it.category] = (cats[it.category] || 0) + 1; });
    var catTags = Object.keys(cats).map(function (c) {
      return '<span style="font-size:11px;padding:2px 7px;border-radius:20px;background:#EEF1F4;color:#2F3440">' + (CATS[c] || c) + ' ' + cats[c] + '</span>';
    }).join(' ');
    return '<div style="background:#fff;border:1px solid #E5E7EB;border-radius:14px;padding:16px;margin:0 14px 12px">' +
      '<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">' +
      '<span style="font-size:17px;font-weight:700;color:#1F2329">v' + esc(v.version_name) + '</span>' +
      ((window.__XC_VERSION__ && window.__XC_VERSION__.name === v.version_name)
        ? '<span style="font-size:12px;color:#fff;background:#1F8A4C;padding:2px 8px;border-radius:20px">当前版本</span>' : '') +
      '<span style="font-size:12px;color:#fff;background:#2F3440;padding:2px 8px;border-radius:20px">' + (LEVELS[v.level] || '更新') + '</span>' +
      '<span style="font-size:12px;color:#6B7280">' + fmtDate(v.publish_at) + '</span>' +
      '<span style="font-size:12px;color:#6B7280">可见：' + (VIS[v.visibility] || '全部用户') + '</span></div>' +
      (v.title ? '<div style="font-size:14.5px;font-weight:600;color:#1F2329;margin-top:8px">' + esc(v.title) + '</div>' : '') +
      (v.summary ? '<div style="font-size:13px;line-height:1.7;color:#6B7280;margin-top:4px;word-break:break-word">' + esc(v.summary) + '</div>' : '') +
      (catTags ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' + catTags + '</div>' : '') +
      '<div style="margin-top:6px">' + (v.items || []).map(itemHtml).join('') + '</div></div>';
  }
  function render() {
    if (!overlay) return;
    var body = overlay.querySelector('[data-xcw-list]');
    var foot = overlay.querySelector('[data-xcw-foot]');
    if (state.loading && !state.list.length) {
      body.innerHTML = '<div style="text-align:center;color:#6B7280;padding:44px 0;font-size:13.5px">加载中…</div>';
    } else if (state.error) {
      body.innerHTML = '<div style="text-align:center;padding:44px 20px"><div style="color:#6B7280;font-size:13.5px;margin-bottom:14px">加载失败，请检查网络</div>' +
        '<button data-xcw-retry style="padding:10px 26px;border:0;border-radius:10px;background:#2F3440;color:#fff;font-size:14px;cursor:pointer">重试</button></div>';
    } else if (!state.list.length) {
      body.innerHTML = '<div style="text-align:center;color:#6B7280;padding:44px 0;font-size:13.5px">暂无版本动态</div>';
    } else {
      body.innerHTML = state.list.map(versionHtml).join('');
    }
    var more = state.list.length < state.total;
    foot.innerHTML = more
      ? '<button data-xcw-more style="width:calc(100% - 28px);margin:2px 14px 22px;padding:12px 0;border:1px solid #E5E7EB;border-radius:10px;background:#fff;color:#1F2329;font-size:14px;cursor:pointer">' + (state.loading ? '加载中…' : '加载更多历史版本') + '</button>'
      : (state.list.length ? '<div style="text-align:center;color:#9AA1AB;font-size:12px;padding:4px 0 22px">已显示全部版本</div>' : '');
    overlay.querySelectorAll('[data-xcw-toggle]').forEach(function (el) {
      el.onclick = function () {
        var b = el.parentNode.querySelector('[data-xcw-body]');
        var a = el.querySelector('[data-xcw-arrow]');
        if (!b) return;
        var open = b.style.display !== 'none';
        b.style.display = open ? 'none' : 'block';
        if (a) a.textContent = open ? '展开' : '收起';
      };
    });
    var retry = overlay.querySelector('[data-xcw-retry]');
    if (retry) retry.onclick = function () { load(true); };
    var moreBtn = overlay.querySelector('[data-xcw-more]');
    if (moreBtn) moreBtn.onclick = function () { state.page++; load(false); };
  }
  function load(reset) {
    if (state.loading) return;
    if (reset) { state.page = 1; state.list = []; state.total = 0; }
    state.loading = true; state.error = false; render();
    var url = '/api/changelog/history?page=' + state.page + '&size=' + state.size +
      (state.cat ? '&category=' + encodeURIComponent(state.cat) : '');
    fetch(url, { headers: authHeaders() })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        state.loading = false;
        if (!d || d.code !== 0) { state.error = true; render(); return; }
        state.list = state.list.concat(d.data.list || []);
        state.total = d.data.total || 0;
        render();
      })
      .catch(function () { state.loading = false; state.error = true; render(); });
  }
  window.xcOpenChangelog = function () {
    if (overlay) { overlay.remove(); overlay = null; }
    overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:185400;background:#F5F6F7;overflow:auto;-webkit-overflow-scrolling:touch';
    var filters = [['', '全部'], ['feature', '新功能'], ['optimize', '体验优化'], ['bugfix', 'Bug 修复'], ['security', '安全修复']];
    overlay.innerHTML =
      '<div style="position:sticky;top:0;background:#fff;border-bottom:1px solid #E5E7EB;padding:12px 14px;display:flex;align-items:center;gap:10px;z-index:2">' +
      '<button data-xcw-close style="border:0;background:none;font-size:20px;color:#1F2329;cursor:pointer;padding:2px 6px">‹</button>' +
      '<span style="font-size:16px;font-weight:700;color:#1F2329">版本动态</span></div>' +
      '<div style="display:flex;gap:8px;padding:12px 14px;overflow-x:auto">' +
      filters.map(function (f) {
        return '<button data-xcw-cat="' + f[0] + '" style="flex:0 0 auto;padding:7px 14px;border-radius:20px;font-size:13px;cursor:pointer;border:1px solid ' +
          (state.cat === f[0] ? '#2F3440;background:#2F3440;color:#fff' : '#E5E7EB;background:#fff;color:#1F2329') + '">' + f[1] + '</button>';
      }).join('') + '</div>' +
      '<div data-xcw-list></div><div data-xcw-foot></div>';
    document.body.appendChild(overlay);
    overlay.querySelector('[data-xcw-close]').onclick = function () { overlay.remove(); overlay = null; };
    overlay.querySelectorAll('[data-xcw-cat]').forEach(function (b) {
      b.onclick = function () { state.cat = b.getAttribute('data-xcw-cat'); window.xcOpenChangelog(); };
    });
    load(true);
  };

  /* 关于页注入「版本动态」行（在检查更新行下方） */
  function injectRow() {
    var wrap = document.querySelector('.about38-wrap');
    if (!wrap || document.getElementById('xcChangelogRow')) return;
    var row = document.createElement('div');
    row.id = 'xcChangelogRow';
    row.style.cssText = 'margin:10px 16px 0;padding:13px 16px;background:#fff;border:1px solid #E5E7EB;border-radius:12px;display:flex;align-items:center;gap:8px;font-size:14.5px;cursor:pointer;color:#1F2329';
    row.innerHTML = '<span>版本动态</span><span style="margin-left:auto;color:#6B7280;font-size:13px">历次更新内容</span><span style="color:#9AA1AB;font-size:17px">›</span>';
    row.onclick = function () { window.xcOpenChangelog(); };
    var upd = document.getElementById('xcUpdateRow');
    if (upd && upd.parentNode === wrap) wrap.insertBefore(row, upd.nextSibling);
    else wrap.appendChild(row);
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('[onclick="openAbout38()"]')) setTimeout(injectRow, 90);
  }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectRow);
  else injectRow();

  /* ---------- 协议更新：必须同意才能继续 ---------- */
  var consentShown = false;
  function checkAgreement() {
    if (consentShown) return;
    var tok; try { tok = localStorage.getItem('xc_token'); } catch (e) {}
    if (!tok) return;
    fetch('/api/agreement/pending', { headers: authHeaders() })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || d.code !== 0 || !d.data.pending || !d.data.pending.length) return;
        consentShown = true;
        showConsent(d.data.pending);
      })
      .catch(function () {});
  }
  function showConsent(list) {
    var m = document.createElement('div'); m.dataset.xcNoBack='1'; m.className = 'xc-modal-mask'; /* v1.23.60 纳入层级栈 */
    m.style.cssText = 'position:fixed;inset:0;z-index:185500;background:rgba(10,12,16,.55);display:flex;align-items:center;justify-content:center;padding:20px';
    var sections = list.map(function (a) {
      var body = a.format === 'rich'
        ? '<div style="font-size:13.5px;line-height:1.75;word-break:break-word">' + a.content + '</div>'
        : '<div style="font-size:13.5px;line-height:1.75;white-space:pre-wrap;word-break:break-word">' + esc(a.content) + '</div>';
      return '<div style="margin-bottom:16px"><div style="font-size:15px;font-weight:700;color:#1F2329;margin-bottom:6px">' +
        esc(a.name) + '（第 ' + a.version_no + ' 版）</div>' +
        '<div style="background:#F5F6F7;border-radius:10px;padding:12px 14px;max-height:34vh;overflow:auto">' + body + '</div></div>';
    }).join('');
    m.innerHTML = '<div style="background:#fff;color:#1F2329;border-radius:16px;max-width:440px;width:100%;padding:22px 20px 18px;max-height:86vh;overflow:auto">' +
      '<div style="font-size:17px;font-weight:700;margin-bottom:6px">协议已更新</div>' +
      '<div style="font-size:13px;color:#6B7280;margin-bottom:14px">请阅读并同意以下协议后继续使用小聊。</div>' + sections +
      '<button data-xca-agree style="width:100%;padding:13px 0;border:0;border-radius:10px;background:#2F3440;color:#fff;font-size:15px;font-weight:600;cursor:pointer">同意并继续</button></div>';
    document.body.appendChild(m);
    m.querySelector('[data-xca-agree]').onclick = function () {
      var btn = m.querySelector('[data-xca-agree]');
      btn.disabled = true; btn.textContent = '提交中…';
      fetch('/api/agreement/consent', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ agreement_ids: list.map(function (a) { return a.id; }) })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.code === 0) { m.remove(); }
        else { btn.disabled = false; btn.textContent = '同意并继续'; }
      }).catch(function () { btn.disabled = false; btn.textContent = '同意并继续'; });
    };
  }
  setTimeout(checkAgreement, 3500);
  window.xcCheckAgreement = checkAgreement;
})();
