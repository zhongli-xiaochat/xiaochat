/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (27) features51：聊天媒体气泡微信化 + 全局通知/抽屉体系
 * 1) 图片/视频气泡：无边框无描边、尺寸规则（内容宽 60% / 高 ≤220 / 宽高比 >2.4 居中裁切 cover）、
 *    视频静态封面+半透明白圆播放钮+时长角标、时间/已读在气泡外（沿用 .msg-meta）、≥3 图九宫格、
 *    单击全屏预览（手势缩放/左右滑/视频滑动关闭）；媒体行不再出现「翻译这条」浮条（入口在长按菜单）。
 * 2) 通知：toast 全部改顶部浅色玻璃胶囊（与 f31 灵动岛同一视觉体系）；金额类提示直接走 F31 灵动岛。
 * 3) 结果类弹窗改底部半屏抽屉 openSheet51（购票/支付/抽奖/订单结果等）；PIN 盘与危险确认保留居中（见交付说明）。 */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];

  const css = `
  /* ---- toast：顶部浅色玻璃胶囊（取消黑底药丸与右下角） ---- */
  .toast{position:fixed!important;left:50%!important;right:auto!important;bottom:auto!important;top:calc(env(safe-area-inset-top,0px) + 12px)!important;transform:translateX(-50%)!important;background:rgba(255,255,255,.88)!important;color:#16181d!important;border:1px solid rgba(20,24,40,.07)!important;box-shadow:0 10px 34px rgba(20,30,60,.16)!important;backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6);border-radius:999px!important;padding:10px 18px!important;font-size:13.5px!important;font-weight:500;z-index:200020!important;max-width:86vw;text-align:center;animation:m51toastIn .32s cubic-bezier(.32,.72,.24,1) both!important}
  @keyframes m51toastIn{from{opacity:0;transform:translateX(-50%) translateY(-12px)}to{opacity:1;transform:translateX(-50%) translateY(0)}}
  /* ---- f31 灵动岛改浅色玻璃（与 toast 同一体系） ---- */
  .f31-island{background:rgba(255,255,255,.88)!important;color:#16181d!important;border:1px solid rgba(20,24,40,.07)!important;box-shadow:0 12px 36px rgba(20,30,60,.18)!important;backdrop-filter:blur(18px) saturate(1.6);-webkit-backdrop-filter:blur(18px) saturate(1.6)}
  .f31-island .f31-i-t{color:#16181d!important}.f31-island .f31-i-s{color:rgba(22,24,29,.62)!important}
  /* ---- 媒体气泡微信化 ---- */
  #msgList .msg-row{margin-bottom:12px}
  .msg-row.m51 .bubble{background:transparent!important;padding:0!important;box-shadow:none!important;border:none!important}
  .msg-row.m51 .bubble::before,.msg-row.m51 .bubble::after{display:none!important}
  .m51-media{position:relative;border-radius:16px;overflow:hidden;background:#eef0f2;line-height:0}
  .m51-media img,.m51-media video{display:block;width:100%;height:100%;object-fit:cover;border-radius:16px}
  .m51-spin{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(240,242,244,.6)}
  .m51-spin i{width:26px;height:26px;border-radius:50%;border:3px solid rgba(0,113,227,.18);border-top-color:rgba(0,113,227,.75);animation:m51rot .8s linear infinite}
  @keyframes m51rot{to{transform:rotate(360deg)}}
  .m51-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
  .m51-play i{width:52px;height:52px;border-radius:50%;background:rgba(255,255,255,.30);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center}
  .m51-play svg{margin-left:3px}
  .m51-dur{position:absolute;right:7px;bottom:7px;color:rgba(255,255,255,.95);font-size:11px;line-height:1;padding:3px 6px;border-radius:6px;background:rgba(10,12,16,.28);letter-spacing:.3px}
  .m51-lock{position:absolute;left:6px;bottom:6px;color:rgba(255,255,255,.85);opacity:.75;line-height:0}
  .m51-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;border-radius:16px;overflow:hidden;background:#fff;line-height:0}
  .m51-grid .m51-cell{position:relative;aspect-ratio:1/1;overflow:hidden;background:#eef0f2}
  .m51-grid .m51-cell img{width:100%;height:100%;object-fit:cover;display:block}
  .msg-row.m51-gridhost .bubble{background:transparent!important;padding:0!important;box-shadow:none!important;border:none!important}
  /* ---- 全屏预览 ---- */
  .viewer51{position:fixed;inset:0;z-index:2600;background:rgba(8,9,12,.96);display:none;flex-direction:column}
  .viewer51.open{display:flex}
  .viewer51 .v51-stage{flex:1;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:none}
  .viewer51 img.v51-img{max-width:100%;max-height:100%;user-select:none;-webkit-user-drag:none;will-change:transform}
  .viewer51 video{max-width:100%;max-height:100%}
  .v51-bar{position:absolute;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:calc(env(safe-area-inset-top,0px) + 10px) 14px 10px;color:#fff;z-index:3}
  .v51-btn{width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.14);backdrop-filter:blur(14px);color:#fff;font-size:17px;display:flex;align-items:center;justify-content:center;cursor:pointer}
  .v51-count{color:rgba(255,255,255,.85);font-size:13px;background:rgba(255,255,255,.12);padding:5px 12px;border-radius:99px;backdrop-filter:blur(14px)}
  /* ---- 底部半屏抽屉 sheet51 ---- */
  .sheet51-mask{position:fixed;inset:0;background:rgba(18,20,26,.22);z-index:2400;opacity:0;pointer-events:none;transition:opacity .3s ease}
  .sheet51-mask.open{opacity:1;pointer-events:auto}
  .sheet51{position:fixed;left:0;right:0;bottom:0;z-index:2401;background:rgba(255,255,255,.94);backdrop-filter:blur(20px) saturate(1.5);-webkit-backdrop-filter:blur(20px) saturate(1.5);border-radius:26px 26px 0 0;box-shadow:0 -12px 44px rgba(15,23,42,.18);transform:translateY(106%);transition:transform .32s cubic-bezier(.32,.72,.28,1);max-height:65vh;min-height:45vh;display:flex;flex-direction:column;padding:0 20px calc(16px + env(safe-area-inset-bottom,0px))}
  .sheet51.open{transform:translateY(0)}
  .sheet51 .grab{width:38px;height:5px;border-radius:99px;background:rgba(20,24,40,.18);margin:10px auto 6px;flex:none;cursor:grab}
  .sheet51 .s51-body{overflow-y:auto;-webkit-overflow-scrolling:touch}
  .sheet51 .s51-title{font-size:17px;font-weight:700;text-align:center;padding:6px 0 10px;color:#16181d}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ================= 通知：金额类走灵动岛，其余走浅色胶囊 toast ================= */
  const MONEY_RE = /¥|余额|到账|支出|收入|收款成功|付款成功|扣款|入账|提现|红包.*到账/;
  if (typeof window.toast === 'function' && !window.__toast51) {
    const _toast = window.toast;
    window.toast = function (msg) {
      const text = String(msg == null ? '' : msg);
      if (MONEY_RE.test(text) && window.F31 && typeof window.F31.island === 'function') {
        try { window.F31.island({ key: 'toast_money', icon: window.ic20 ? ic20('wallet', 16) : '', title: '钱包通知', sub: text, expanded: true, duration: 4200 }); return; } catch {}
      }
      _toast(text);
    };
    window.__toast51 = true;
  }
  // socket 钱包通知（app.js 内 wallet:notify -> toast）同样被上面的包装覆盖。

  /* ================= 底部半屏抽屉 ================= */
  let sheetEl = null, sheetMask = null;
  function closeSheet51() { if (sheetEl) sheetEl.classList.remove('open'); if (sheetMask) sheetMask.classList.remove('open'); setTimeout(() => { if (sheetEl) sheetEl.remove(); if (sheetMask) sheetMask.remove(); sheetEl = sheetMask = null; }, 340); }
  function openSheet51(html, opts) {
    opts = opts || {};
    closeSheet51();
    sheetMask = document.createElement('div'); sheetMask.className = 'sheet51-mask';
    sheetEl = document.createElement('div'); sheetEl.className = 'sheet51';
    if (opts.height) sheetEl.style.minHeight = opts.height;
    sheetEl.innerHTML = '<div class="grab"></div>' + (opts.title ? '<div class="s51-title">' + opts.title + '</div>' : '') + '<div class="s51-body">' + html + '</div>';
    document.body.appendChild(sheetMask); document.body.appendChild(sheetEl);
    sheetMask.onclick = closeSheet51;
    sheetEl.querySelector('.grab').onclick = closeSheet51;
    requestAnimationFrame(() => requestAnimationFrame(() => { sheetMask.classList.add('open'); sheetEl.classList.add('open'); }));
    return sheetEl;
  }
  window.openSheet51 = openSheet51; window.closeSheet51 = closeSheet51;

  /* 结果类弹窗改走抽屉：openModal 命中结果类文案时转抽屉（PIN/危险确认等仍走原居中弹窗）
     (32·H 修复) 旧版正则含裸「恭喜」——红包发送表单默认祝福语「恭喜发财，大吉大利」必然命中，
     表单被劫持进底部抽屉且 openModal 直接 return，居中弹窗永不打开（用户实测：红包页加载不出来/闪退感）。
     修复：① 含表单控件（input/select/textarea）的 HTML 永不转抽屉；② 移除裸「恭喜」，只认结果类复合词。 */
  const RESULT_RE = /中奖|开奖结果|领取成功|购买成功|支付成功|订单(成功|完成|详情)|抽奖结果|兑换成功|提交成功|已领取|恭喜你|恭喜您/;
  /* 记录/历史/播报类是列表页不是结果页：含「中奖记录」等标题绝不转抽屉（抽屉关闭钮语义对不上、长列表被半屏截断） */
  const HISTORY_RE = /记录|历史|播报|明细|流水/;
  if (typeof window.openModal === 'function' && !window.__modal51) {
    const _openModal = window.openModal;
    window.openModal = function (html, opts) {
      const text = String(html || '');
      if (!opts || !opts.keepCenter) {
        if (RESULT_RE.test(text) && !HISTORY_RE.test(text) && !/pin-|支付密码|payPw/i.test(text) && !/<(input|select|textarea)[\s>]/i.test(text)) {
          try { openSheet51(text); return; } catch {}
        }
      }
      return _openModal(html, opts);
    };
    window.__modal51 = true;
  }

  /* ================= 媒体气泡处理 ================= */
  const MAXH = 220;
  function maxW() { const list = $('#msgList'); const w = list ? list.clientWidth : Math.min(innerWidth, 430); return Math.max(120, Math.floor(w * 0.6)); }
  function mediaBox(nw, nh) {
    if (!nw || !nh) return { w: 160, h: 160 };
    let s = Math.min(maxW() / nw, MAXH / nh, 1);
    let w = Math.round(nw * s), h = Math.round(nh * s);
    if (w / h > 2.4) h = Math.round(w / 2.4); // 超宽图居中裁切（object-fit:cover 取中）
    return { w, h };
  }
  function fmtDur(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  const playSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="rgba(255,255,255,.95)"><path d="M8 5.5v13l11-6.5z"/></svg>';
  const lockSvg = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.9)" stroke-width="2.4"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

  function galleryOf(row) {
    const rows = $$('#msgList .msg-row').filter(r => r.querySelector('img.chat-img, .m51-media img, .m51-grid img'));
    const items = [];
    rows.forEach(r => {
      if (r.classList.contains('m51-gridhost')) { $$('.m51-cell img', r).forEach(im => items.push({ url: im.src, row: r })); return; }
      if (r.style.display === 'none') return;
      const im = r.querySelector('.m51-media img, img.chat-img');
      if (im) items.push({ url: im.src, row: r });
    });
    return items;
  }

  function processRow(row) {
    if (!row || row.dataset.m51done) return;
    const bubble = row.querySelector('.bubble'); if (!bubble) return;
    const img = bubble.querySelector('img.chat-img');
    const video = bubble.querySelector('video');
    if (!img && !video) return;
    row.dataset.m51done = '1';
    row.classList.add('m51');
    if (img) {
      const wrap = document.createElement('div'); wrap.className = 'm51-media';
      const spin = document.createElement('div'); spin.className = 'm51-spin'; spin.innerHTML = '<i></i>';
      img.parentNode.insertBefore(wrap, img); wrap.appendChild(img); wrap.appendChild(spin);
      img.removeAttribute('onclick');
      const apply = () => { const b = mediaBox(img.naturalWidth, img.naturalHeight); wrap.style.width = b.w + 'px'; wrap.style.height = b.h + 'px'; spin.remove(); };
      if (img.complete && img.naturalWidth) apply(); else { img.addEventListener('load', apply); img.addEventListener('error', () => spin.remove()); wrap.style.width = '160px'; wrap.style.height = '160px'; }
      wrap.addEventListener('click', () => openViewer51({ type: 'image', url: img.src, row }));
    } else if (video) {
      const wrap = document.createElement('div'); wrap.className = 'm51-media m51-vwrap';
      video.parentNode.insertBefore(wrap, video); wrap.appendChild(video);
      video.removeAttribute('controls'); video.removeAttribute('onclick'); video.preload = 'metadata'; video.playsInline = true;
      const play = document.createElement('div'); play.className = 'm51-play'; play.innerHTML = '<i>' + playSvg + '</i>';
      const dur = document.createElement('span'); dur.className = 'm51-dur'; dur.textContent = '';
      wrap.appendChild(play); wrap.appendChild(dur);
      const apply = () => { const b = mediaBox(video.videoWidth, video.videoHeight); wrap.style.width = b.w + 'px'; wrap.style.height = b.h + 'px'; if (video.duration && isFinite(video.duration)) dur.textContent = fmtDur(video.duration); };
      if (video.readyState >= 1) apply(); else { video.addEventListener('loadedmetadata', apply); wrap.style.width = Math.min(220, maxW()) + 'px'; wrap.style.height = '150px'; }
      wrap.addEventListener('click', () => openViewer51({ type: 'video', url: video.currentSrc || video.src, row }));
    }
    if (row._msg && row._msg._encrypted) {
      const b2 = row.querySelector('.m51-media'); if (b2) { const lk = document.createElement('span'); lk.className = 'm51-lock'; lk.innerHTML = lockSvg; b2.appendChild(lk); }
    }
  }

  /* ≥3 张连续同人图片 -> 九宫格（整体仍 ≤60% 宽） */
  function regroupGrids() {
    const list = $('#msgList'); if (!list) return;
    const rows = $$('#msgList .msg-row.m51').filter(r => r.querySelector('.m51-media img') && !r.classList.contains('m51-gridhost') && r.style.display !== 'none');
    let run = [];
    const flush = () => {
      if (run.length >= 3) {
        const host = run[0];
        const grid = document.createElement('div'); grid.className = 'm51-grid';
        grid.style.width = maxW() + 'px';
        const urls = [];
        run.forEach(r => { const im = r.querySelector('.m51-media img'); if (im) urls.push(im.src); });
        urls.slice(0, 9).forEach(u => { const cell = document.createElement('div'); cell.className = 'm51-cell'; const im = document.createElement('img'); im.src = u; im.loading = 'lazy'; cell.appendChild(im); grid.appendChild(cell); cell.addEventListener('click', () => openViewer51({ type: 'image', url: u, row: host })); });
        const bubble = host.querySelector('.bubble');
        bubble.innerHTML = ''; bubble.appendChild(grid);
        host.classList.add('m51-gridhost');
        run.slice(1).forEach(r => { r.style.display = 'none'; r.dataset.m51merged = '1'; });
      }
      run = [];
    };
    rows.forEach(r => {
      const prev = run[run.length - 1];
      if (prev && prev.dataset.from !== r.dataset.from) flush();
      run.push(r);
    });
    flush();
  }

  /* 媒体行抑制 features27 的「翻译这条」浮条（翻译入口已移入长按菜单） */
  function suppressTranslateChips() {
    $$('#msgList .ai27-tool').forEach(tool => {
      if (!tool.querySelector('[data-translate]')) return;
      const holder = tool.parentElement;
      const prev = holder ? holder.previousElementSibling : null;
      if (prev && prev.classList && prev.classList.contains('msg-row') && (prev.classList.contains('m51') || prev.classList.contains('m51-gridhost'))) {
        tool.remove();
        if (holder && !holder.children.length) holder.remove();
      }
    });
  }

  /* ================= 全屏预览（缩放/滑动/关闭回原位） ================= */
  let viewer = null;
  function openViewer51(item) {
    closeViewer51();
    const listEl = $('#msgList');
    const savedScroll = listEl ? listEl.scrollTop : 0;
    viewer = document.createElement('div'); viewer.className = 'viewer51';
    const isVideo = item.type === 'video';
    let gallery = isVideo ? [item] : galleryOf(item.row).map(g => ({ type: 'image', url: g.url, row: g.row }));
    if (!gallery.length || !gallery.some(g => g.url === item.url)) gallery = [item, ...gallery]; // (v1.15) 评论图等非消息列表来源：图库为空时旧版 render 取 gallery[0]=undefined 直接崩
    let idx = Math.max(0, gallery.findIndex(g => g.url === item.url));
    if (idx < 0) idx = 0;
    viewer.innerHTML = '<div class="v51-bar"><button class="v51-btn" data-a="close">✕</button><span class="v51-count"></span><span style="width:38px"></span></div><div class="v51-stage"></div>';
    document.body.appendChild(viewer);
    const stage = viewer.querySelector('.v51-stage');
    const count = viewer.querySelector('.v51-count');
    let scale = 1, tx = 0, ty = 0, mediaEl = null;
    function render() {
      stage.innerHTML = ''; scale = 1; tx = 0; ty = 0;
      const g = gallery[idx];
      count.textContent = gallery.length > 1 ? (idx + 1) + ' / ' + gallery.length : '';
      if (g.type === 'video' || isVideo && g.url === item.url && item.type === 'video') {
        mediaEl = document.createElement('video');
        mediaEl.src = g.url; mediaEl.controls = true; mediaEl.autoplay = true; mediaEl.playsInline = true;
        if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
      } else {
        mediaEl = document.createElement('img'); mediaEl.className = 'v51-img'; mediaEl.src = g.url;
      }
      stage.appendChild(mediaEl);
    }
    function applyT() { if (mediaEl && mediaEl.tagName === 'IMG') mediaEl.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`; }
    render(); viewer.classList.add('open');
    viewer.querySelector('[data-a="close"]').onclick = closeViewer51;
    // 手势：单指拖动（缩放时平移 / 未缩放时左右滑切换、视频下滑关闭）、双指捏合缩放、双击放大
    const pointers = new Map(); let lastDist = 0, startX = 0, startY = 0, lastTap = 0;
    stage.addEventListener('pointerdown', e => { pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pointers.size === 1) { startX = e.clientX; startY = e.clientY; } if (pointers.size === 2) { const p = [...pointers.values()]; lastDist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); } });
    stage.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) { const p = [...pointers.values()]; const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); if (lastDist) { scale = Math.min(4, Math.max(1, scale * d / lastDist)); applyT(); } lastDist = d; }
      else if (scale > 1) { tx += e.clientX - prev.x; ty += e.clientY - prev.y; applyT(); }
    });
    const endPointer = e => {
      const wasSingle = pointers.size === 1; pointers.delete(e.pointerId);
      if (!wasSingle) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (scale === 1) {
        if (isVideo && dy > 90 && Math.abs(dy) > Math.abs(dx)) { closeViewer51(); return; }
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) && gallery.length > 1) { idx = dx < 0 ? Math.min(gallery.length - 1, idx + 1) : Math.max(0, idx - 1); render(); return; }
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) { const now = Date.now(); if (now - lastTap < 300 && mediaEl && mediaEl.tagName === 'IMG') { scale = scale === 1 ? 2.2 : 1; tx = 0; ty = 0; applyT(); } lastTap = now; }
      }
    };
    stage.addEventListener('pointerup', endPointer); stage.addEventListener('pointercancel', endPointer);
    viewer._restore = () => { if (listEl) listEl.scrollTop = savedScroll; if (screen.orientation && screen.orientation.unlock) { try { screen.orientation.unlock(); } catch {} } };
  }
  function closeViewer51() { if (!viewer) return; const v = viewer; viewer = null; if (v._restore) v._restore(); v.remove(); }
  window.openViewer51 = openViewer51; window.closeViewer51 = closeViewer51;

  /* 观察消息列表：新行处理 + 九宫格重组 + 翻译浮条抑制 */
  let pending = false;
  function scan() {
    pending = false;
    $$('#msgList .msg-row').forEach(processRow);
    regroupGrids();
    suppressTranslateChips();
  }
  function scheduleScan() { if (pending) return; pending = true; setTimeout(scan, 90); }
  const mo = new MutationObserver(scheduleScan);
  function hookList() { const l = $('#msgList'); if (l && !l.dataset.m51hooked) { l.dataset.m51hooked = '1'; mo.observe(l, { childList: true, subtree: true }); scheduleScan(); } }
  setInterval(hookList, 1200);
  document.addEventListener('DOMContentLoaded', hookList);
})();
