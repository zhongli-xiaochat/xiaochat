/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (38) 第 38 轮前端总成：钱包故障隔离与新版视觉、作品编辑、个人主页历史/天数、
   匿名提问、聊天玻璃口径、视频动态定框与全站弹窗规范补强。
   原则：只接既有真实 API；单个区块失败只降级该区块，不拖垮整页。 */
(function () {
  'use strict';
  const A = async (p, o) => { try { return await api(p, o); } catch (e) { toast((e && e.message) || '操作失败'); return null; } };
  const esc38 = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, size) => (typeof ic20 === 'function' ? ic20(name, size || 18) : '');

  const style = document.createElement('style');
  style.id = 'style38';
  style.textContent = `
  /* ===== (38·H) 钱包：浅色液态玻璃、余额—宫格—账单三层结构 ===== */
  .w38-hero { text-align:left !important; padding:20px 18px 16px !important; border-radius:22px !important;
    background:linear-gradient(145deg, rgba(255,255,255,.96), rgba(239,246,255,.88)) !important;
    border:1px solid rgba(0,113,227,.14) !important; box-shadow:0 12px 32px rgba(0,60,130,.10), inset 0 1px 0 rgba(255,255,255,.9) !important;
    backdrop-filter:blur(18px) saturate(1.35); -webkit-backdrop-filter:blur(18px) saturate(1.35); }
  .w38-bal-label { display:flex; align-items:center; gap:6px; color:var(--muted); font-size:13px; font-weight:600; }
  .w38-bal { text-align:left; font-size:clamp(30px, 9vw, 42px) !important; line-height:1.15; margin:8px 0 4px !important; overflow-wrap:anywhere; }
  .w38-actions { justify-content:flex-start !important; flex-wrap:wrap; }
  .w38-actions .wp-btn { flex:0 1 auto; min-width:72px; padding-left:16px; padding-right:16px; }
  .w38-btn-ghost { background:rgba(255,255,255,.78) !important; border:1px solid rgba(0,113,227,.22) !important; color:#0071e3 !important; font-weight:600; }
  .w38-block-fallback { margin-top:12px; padding:13px 14px; border:1px solid var(--border); border-radius:16px; background:var(--panel); color:var(--muted); font-size:13px; }
  .w38-wallet-error { margin:0 0 12px; padding:11px 13px; border-radius:14px; background:#fff4f4; color:#b42318; border:1px solid rgba(217,45,32,.18); font-size:13px; line-height:1.55; }
  .wp-service-card31, .wp-func-cell31, .wp-setrow31, .wp-txns, .wp-credit { border-radius:18px !important; }
  .wp-cell-ic, .wp-setrow-ic { color:#0071e3; }
  .wp-cell:active, .wp-func-cell31:active, .wp-btn:active { transform:scale(.96); }

  /* ===== (38·Q) 聊天消息：去厚重蓝块，改低饱和液态玻璃；媒体只显示本体 ===== */
  #chatPanel .msg-list { gap:12px; }
  #chatPanel .msg-row .avatar { width:36px; height:36px; border-radius:50%; }
  #chatPanel .bubble { padding:9px 13px; font-size:14.5px; line-height:1.58; border:1px solid rgba(255,255,255,.62) !important;
    background:rgba(255,255,255,.68); color:var(--text); box-shadow:0 4px 16px rgba(30,45,80,.07), inset 0 1px 0 rgba(255,255,255,.65);
    backdrop-filter:blur(18px) saturate(1.25); -webkit-backdrop-filter:blur(18px) saturate(1.25); }
  #chatPanel .msg-row.me .bubble { background:rgba(0,113,227,.14); color:var(--text); border-color:rgba(0,113,227,.12) !important; }
  #chatPanel .bubble:has(> img.chat-img), #chatPanel .bubble:has(> video), #chatPanel .bubble:has(> .flash-card33) {
    padding:0; background:transparent; border:none !important; box-shadow:none; backdrop-filter:none; -webkit-backdrop-filter:none; overflow:visible; }
  #chatPanel .bubble img.chat-img, #chatPanel .bubble video { border-radius:16px; }
  #chatPanel .bubble img.chat-img { transition:transform .18s cubic-bezier(.34,1.35,.64,1); }
  #chatPanel .bubble img.chat-img:active { transform:scale(.965); }
  #chatPanel .msg-meta { justify-content:flex-end; font-size:10.5px; opacity:.62; gap:5px; }
  #chatPanel .msg-row.me .msg-meta { justify-content:flex-end; }
  #chatPanel .msg-actions button { border:none; background:transparent; color:#6b7280; box-shadow:none; }
  /* ===== (38·X) 长按改「⋯」按钮 + 治根本地长按劫持 =====
     主交互：每条消息旁的低调 ⋯ 线性钮（玻璃风，不抢视觉），点开与长按/左滑同一套动作菜单；
     备用：消息区禁浏览器长按呼出（callout/文本选择/右键菜单）+ 应用内 pointer 计时长按（容忍 10px 手指漂移），
     长按仍能唤起同一菜单。输入框与可复制文本区不在消息区内，不受影响。 */
  #chatPanel #msgList, #chatPanel .msg-row { -webkit-touch-callout:none; -webkit-user-select:none; user-select:none; }
  #chatPanel #msgList input, #chatPanel #msgList textarea, #chatPanel .msg-row .copyable { -webkit-user-select:text; user-select:text; }
  #chatPanel .msg-row { position:relative; }
  .msg-more38 { position:absolute; top:14px; z-index:6; width:26px; height:26px; border-radius:50%; border:none;
    background:rgba(255,255,255,.55); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px);
    color:#5b6470; font-size:16px; line-height:1; letter-spacing:.5px; opacity:.55; cursor:pointer;
    display:flex; align-items:center; justify-content:center; padding:0 0 3px; transition:transform .12s, opacity .12s, background .12s; }
  .msg-more38:hover { opacity:1; }
  .msg-more38:active { transform:scale(.88); opacity:1; background:rgba(0,113,227,.12); }
  .msg-row:not(.me) .msg-more38 { left:calc(100% + 6px); }
  .msg-row.me .msg-more38 { right:calc(100% + 6px); }
  /* ===== (38·Y) 关于版本页：iOS 玻璃规范 ===== */
  .about38-wrap { max-width:640px; margin:0 auto; padding:10px 16px 40px; }
  .about38-top { display:flex; align-items:center; gap:10px; padding:6px 0 4px; }
  .about38-back { width:34px; height:34px; border-radius:50%; border:none; background:rgba(255,255,255,.7); color:#333; font-size:22px; line-height:1; box-shadow:0 1px 4px rgba(20,30,60,.08); cursor:pointer; transition:transform .12s; }
  .about38-back:active { transform:scale(.9); }
  .about38-title { font-size:17px; font-weight:700; flex:1; text-align:center; }
  .about38-spacer { width:34px; }
  .about38-hero { text-align:center; padding:22px 0 8px; }
  .about38-mascot { width:88px; height:88px; border-radius:24px; box-shadow:0 8px 24px rgba(30,45,80,.14); }
  .about38-app { font-size:22px; font-weight:700; margin-top:10px; }
  .about38-ver { display:inline-block; margin-top:6px; font-size:14px; font-weight:600; color:#0071e3; background:rgba(0,113,227,.08); border-radius:999px; padding:4px 12px; cursor:pointer; user-select:none; }
  .about38-ver:active { transform:scale(.96); }
  .about38-pkg { margin-top:8px; font-size:13px; color:#5b6470; }
  .about38-map { margin-top:4px; font-size:12px; color:#8a919c; }
  .about38-group { background:rgba(255,255,255,.72); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px); border:1px solid rgba(255,255,255,.6); border-radius:16px; box-shadow:0 4px 16px rgba(30,45,80,.07); margin-top:14px; overflow:hidden; }
  .about38-ghead { display:flex; align-items:baseline; gap:8px; padding:12px 14px 8px; border-bottom:1px solid rgba(0,0,0,.05); }
  .about38-gver { font-size:15px; font-weight:700; }
  .about38-gpkg { font-size:12px; color:#0071e3; font-weight:600; }
  .about38-gdate { margin-left:auto; font-size:12px; color:#8a919c; }
  .about38-item { padding:9px 14px; font-size:14px; line-height:1.55; color:#22242a; border-bottom:1px solid rgba(0,0,0,.04); }
  .about38-item:last-child { border-bottom:none; }
  .about38-item::before { content:'· '; color:#0071e3; font-weight:700; }
  .about38-foot { text-align:center; font-size:12px; color:#8a919c; margin-top:20px; }
  #chatPanel .voice-bubble { color:inherit; }
  #chatPanel .voice-bubble .v-ico { color:#596273; }
  #chatPanel .voice-bubble.playing .v-bars i { animation-duration:1.6s; }
  #chatPanel .voice-bubble.playing .v-bars i:nth-child(2n) { animation-delay:.35s; }
  #chatPanel .voice-bubble.playing .v-bars i:nth-child(3n) { animation-delay:.7s; }
  #chatPanel .composer button { color:#596273; }
  #chatPanel .composer .send { color:#fff; }

  /* ===== (38·J) 动态单图不过度压扁；视频框由 loadedmetadata 写入真实比例 ===== */
  .mwx-imgs.n1 { grid-template-columns:minmax(0,250px) !important; }
  .mwx-imgs.n1 img { max-height:320px; }
  .fv-wrap38 { width:min(100%, 520px); }
  .fv-wrap38 video.feed-video { width:100%; height:100%; max-height:420px; }

  /* ===== (38·L/W) 共用玻璃弹层 ===== */
  .glass38-card { text-align:left; }
  .glass38-title { text-align:center; font-size:17px; font-weight:700; margin:2px 30px 6px; }
  .glass38-sub { text-align:center; color:var(--muted); font-size:12.5px; line-height:1.55; margin:0 8px 14px; }
  .glass38-field { width:100%; box-sizing:border-box; border:1px solid var(--border); border-radius:14px; background:rgba(255,255,255,.82);
    padding:11px 12px; font:inherit; font-size:14.5px; line-height:1.55; resize:vertical; }
  .glass38-count { text-align:right; color:var(--muted); font-size:11.5px; margin-top:4px; }
  .glass38-row { display:flex; align-items:center; gap:10px; padding:12px 2px; border-bottom:1px solid var(--border); font-size:14px; }
  .glass38-row:last-child { border-bottom:none; }
  .glass38-actions { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-top:16px; }
  .glass38-cancel { border:none; background:transparent; color:#6b7280; font-size:14.5px; padding:10px 8px; cursor:pointer; }
  .glass38-primary { border:none; border-radius:999px; background:#0071e3; color:#fff; font-weight:600; font-size:14.5px; padding:10px 20px; cursor:pointer; box-shadow:0 6px 18px rgba(0,113,227,.22); }
  .glass38-cancel:active, .glass38-primary:active, .aq38-cell:active, .prof38-menu-btn:active { transform:scale(.96); }
  .vis38-seg { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin-top:8px; }
  .vis38-seg button { border:1px solid var(--border); background:var(--panel); color:var(--text2); border-radius:999px; padding:7px 2px; font-size:12.5px; cursor:pointer; }
  .vis38-seg button.on { background:rgba(0,113,227,.12); border-color:rgba(0,113,227,.25); color:#0071e3; font-weight:600; }

  /* 个人主页新增区 */
  .prof38-days { display:flex; justify-content:center; gap:14px; flex-wrap:wrap; color:var(--muted); font-size:12.5px; margin:8px 0 2px; }
  .prof38-anon-row { display:flex; gap:9px; margin-top:10px; }
  .prof38-anon-row button { flex:1; }
  .prof35-cell { position:relative; }
  .prof38-menu-btn { position:absolute; top:5px; right:5px; z-index:2; width:28px; height:28px; border:none; border-radius:50%;
    background:rgba(255,255,255,.88); color:#374151; box-shadow:0 2px 8px rgba(0,0,0,.18); cursor:pointer; font-size:17px; line-height:1; }

  /* 匿名提问 */
  .aq38-card-msg { min-width:190px; max-width:260px; }
  .aq38-tag { display:inline-block; font-size:10.5px; font-weight:700; color:#0071e3; background:rgba(0,113,227,.10); border-radius:999px; padding:2px 7px; margin-bottom:6px; }
  .aq38-q { font-size:14.5px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
  .aq38-oldq { color:var(--muted); font-size:12.5px; line-height:1.5; margin-bottom:6px; white-space:pre-wrap; }
  .aq38-btns { display:flex; gap:8px; margin-top:10px; }
  .aq38-btns button { flex:1; border-radius:999px; padding:7px 8px; font-size:13px; cursor:pointer; }
  .aq38-answer-btn { border:none; background:#0071e3; color:#fff; font-weight:600; }
  .aq38-ignore-btn { border:1px solid var(--border); background:rgba(255,255,255,.75); color:#6b7280; }
  .aq38-layer { position:fixed; inset:0; z-index:810; background:var(--bg); color:var(--text); overflow-y:auto; animation:profIn35 .3s cubic-bezier(.32,.9,.35,1); }
  .aq38-head { position:sticky; top:0; z-index:2; display:flex; align-items:center; gap:10px; padding:calc(10px + env(safe-area-inset-top)) 14px 10px; background:rgba(255,255,255,.88); backdrop-filter:blur(18px); border-bottom:1px solid var(--border); }
  .aq38-head b { flex:1; text-align:center; font-size:16.5px; }
  .aq38-back, .aq38-headspace { width:36px; height:36px; border:none; border-radius:50%; background:rgba(120,130,150,.10); color:var(--text); font-size:20px; cursor:pointer; }
  .aq38-main { max-width:680px; margin:0 auto; padding:14px; }
  .aq38-switchrow { display:flex; align-items:center; gap:10px; background:var(--panel); border:1px solid var(--border); border-radius:16px; padding:13px 14px; margin-bottom:12px; font-size:14px; }
  .aq38-switchrow span { flex:1; }
  .aq38-cell { background:var(--panel); border:1px solid var(--border); border-radius:16px; padding:13px 14px; margin-bottom:9px; }
  .aq38-status { float:right; font-size:11px; font-weight:700; border-radius:999px; padding:2px 7px; background:rgba(120,130,150,.12); color:#6b7280; }
  .aq38-status.pending { background:rgba(0,113,227,.11); color:#0071e3; }
  .aq38-status.answered { background:rgba(7,193,96,.11); color:#07883f; }
  .aq38-cell .aq38-btns { max-width:280px; }
  .aq38-empty { text-align:center; color:var(--muted); padding:52px 16px; line-height:1.7; }
  .moment-anon38 { border:1px solid rgba(0,113,227,.13); background:rgba(0,113,227,.055); border-radius:12px; padding:8px 10px; margin:0 0 7px; }
  .moment-anon38 b { display:block; color:#0071e3; font-size:12px; margin-bottom:3px; }
  .moment-anon38 span { color:var(--muted); font-size:12.5px; line-height:1.5; }

  /* (38·U) 旧 check-row 开关行统一为左文右开关，避免圆钮压字与标签截断 */
  #modalBox .check-row { display:flex !important; align-items:center; gap:10px; width:100%; box-sizing:border-box; }
  #modalBox .check-row .ios-sw, #modalBox .check-row .mc-switch { margin-left:auto; order:2; flex:none; }
  #modalBox .check-row { overflow-wrap:anywhere; }
  `;
  document.head.appendChild(style);

  /* ================= G：钱包页面级隔离 ================= */
  function walletNotice38(msg) {
    const box = document.getElementById('modalBox');
    if (!box || !box.querySelector('.wallet-hero')) return;
    if (box.querySelector('.w38-wallet-error')) return;
    const div = document.createElement('div');
    div.className = 'w38-wallet-error';
    div.textContent = '钱包有一个区块加载异常，其他功能仍可使用。' + (msg ? '（' + String(msg).slice(0, 80) + '）' : '');
    const hero = box.querySelector('.wallet-hero');
    hero.after(div);
  }
  window.addEventListener('error', e => {
    try { if (document.querySelector('#modalBox .wallet-hero')) walletNotice38(e.message || '页面脚本异常'); } catch {}
  });
  function wrapWallet38() {
    const bw = document.getElementById('btnWallet');
    if (!bw || bw._wrapped38 || typeof bw.onclick !== 'function') return;
    const prev = bw.onclick;
    bw._wrapped38 = true;
    bw.onclick = async () => {
      try { await prev(); }
      catch (e) {
        const box = document.getElementById('modalBox');
        const mask = document.getElementById('modalMask');
        if (box && mask && !mask.classList.contains('hidden') && box.querySelector('.wallet-hero')) { walletNotice38(e && e.message); return; }
        const bal = (typeof walletState !== 'undefined' && walletState) ? fmtBalBig(walletState.balance_cents) : null;
        openModal('<h3>钱包</h3><div class="w38-wallet-error">钱包加载没有完成，请检查网络后重试。</div>' +
          (bal ? '<div class="wallet-hero w38-hero"><div class="w38-bal-label">零钱余额</div><div class="bal w38-bal">' + bal + '</div></div>' : '') +
          '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button><button class="primary" onclick="closeModal(); document.getElementById(\'btnWallet\').click()">重试</button></div>');
      }
    };
  }
  wrapWallet38();
  setTimeout(wrapWallet38, 800);

  /* features54 的红包记录注入同样做区块隔离（其 MutationObserver 回调异常不冒泡整页） */
  const walletObs38 = new MutationObserver(list => {
    for (const rec of list) {
      for (const node of rec.addedNodes) {
        if (node && node.nodeType === 1 && node.id === 'modalBox') node.dataset.w38WalletGuard = '1';
      }
    }
  });
  try { walletObs38.observe(document.body, { childList: true, subtree: true }); } catch {}

  /* ================= J：按真实元数据定框 ================= */
  document.addEventListener('loadedmetadata', e => {
    const v = e.target;
    if (!v || v.tagName !== 'VIDEO' || !v.videoWidth || !v.videoHeight) return;
    if (v.classList.contains('feed-video')) {
      const wrap = v.closest('.fv-wrap') || v.parentElement;
      if (wrap) {
        wrap.classList.add('fv-wrap38');
        wrap.style.aspectRatio = v.videoWidth + ' / ' + v.videoHeight;
      }
      v.style.aspectRatio = v.videoWidth + ' / ' + v.videoHeight;
    }
  }, true);

  /* ================= L：统一作品编辑层 ================= */
  let editVis38 = 'public';
  window.openWorkEditor38 = async function (id) {
    const r = await A('/api/moments/' + id);
    const m = r && (r.moment || r);
    if (!m || !m.id) return;
    editVis38 = ['public', 'followers', 'friends', 'private'].includes(m.visibility) ? m.visibility : 'public';
    const labels = { public: '公开', followers: '仅粉丝', friends: '仅好友', private: '私密' };
    openModal(`<div class="glass38-card" id="workEditor38">
      <div class="glass38-title">编辑视频</div>
      <div class="glass38-sub">修改文案与可见权限，保存后立即在快刷、动态与主页生效。</div>
      <textarea class="glass38-field" id="workCap38" rows="5" maxlength="2000" placeholder="写下这条作品的文案…">${esc38(m.content || '')}</textarea>
      <div class="glass38-count">输入 #话题 会自动重新整理话题</div>
      <div style="margin-top:10px; font-size:13.5px; font-weight:600;">谁可以看</div>
      <div class="vis38-seg" id="workVis38">${Object.keys(labels).map(k => `<button type="button" data-vis="${k}" class="${editVis38 === k ? 'on' : ''}">${labels[k]}</button>`).join('')}</div>
      <div class="glass38-actions"><button type="button" class="glass38-cancel" onclick="closeModal()">取消</button><button type="button" class="glass38-primary" id="workSave38">保存</button></div>
    </div>`);
    document.querySelectorAll('#workVis38 button').forEach(b => b.onclick = () => {
      editVis38 = b.dataset.vis;
      document.querySelectorAll('#workVis38 button').forEach(x => x.classList.toggle('on', x === b));
    });
    document.getElementById('workSave38').onclick = async () => {
      const content = document.getElementById('workCap38').value;
      const out = await A('/api/moments/' + id, { method: 'PUT', body: { content, visibility: editVis38 } });
      if (!out) return;
      toast('作品已更新');
      closeModal();
      document.querySelectorAll('.moment[data-moment-id="' + id + '"] .mwx-body').forEach(el => { el.textContent = content; });
      if (typeof loadMoments === 'function') { try { loadMoments(); } catch {} }
    };
  };
  window.deleteWork38 = async function (id) {
    if (typeof uiConfirm === 'function' && !await uiConfirm('删除这条作品？删除后快刷、动态、主页、收藏与历史里都会同步移除。', { title: '删除作品', okText: '删除', danger: true })) return;
    const r = await A('/api/moments/' + id, { method: 'DELETE' });
    if (!r) return;
    toast('作品已删除');
    document.querySelectorAll('.moment[data-moment-id="' + id + '"]').forEach(el => {
      if (window.DissolveFX) { try { window.DissolveFX.play(el, {}); } catch {} }
      el.remove();
    });
    const layer = document.getElementById('prof35Layer');
    if (layer && !layer.classList.contains('hidden') && typeof prof35Tab35 === 'function') { try { prof35Tab35('works'); } catch {} }
    if (typeof closeKuaishuai === 'function') { try { closeKuaishuai(); } catch {} }
  };
  window.workMenu38 = function (id, ev) {
    if (ev) ev.stopPropagation();
    openModal(`<div class="glass38-card"><div class="glass38-title">作品管理</div>
      <div class="glass38-actions" style="justify-content:center; flex-wrap:wrap;">
        <button type="button" class="glass38-primary" onclick="closeModal(); openWorkEditor38(${id})">编辑视频</button>
        <button type="button" class="glass38-cancel" style="color:#d92d20;" onclick="closeModal(); deleteWork38(${id})">删除作品</button>
        <button type="button" class="glass38-cancel" onclick="closeModal()">取消</button>
      </div></div>`);
  };
  /* 动态菜单补「编辑视频」：与既有删除按钮同处，三入口共用同一编辑层 */
  const momentObs38 = new MutationObserver(() => {
    document.querySelectorAll('.moment[data-moment-id]').forEach(card => {
      const id = card.dataset.momentId;
      const del = card.querySelector('[onclick^="deleteMoment("]');
      if (!del || card.querySelector('.edit-work38')) return;
      if (!card.querySelector('video,.mwx-video,.fv-wrap')) return; /* 纯文字/图片动态不显示编辑视频 */
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'edit-work38'; b.textContent = '编辑视频';
      b.onclick = () => window.openWorkEditor38(Number(id));
      del.before(b);
    });
  });
  try { momentObs38.observe(document.body, { childList: true, subtree: true }); } catch {}

  /* ================= S/I/W：个人主页浮层补历史、天数与匿名入口 ================= */
  if (typeof window.openProfile35 === 'function' && !window.__openProfile35_38) {
    const _openProfile35 = window.openProfile35;
    window.__openProfile35_38 = true;
    window.openProfile35 = async function (uid) {
      await _openProfile35(uid);
      const layer = document.getElementById('prof35Layer');
      if (!layer || layer.classList.contains('hidden')) return;
      const tabs = layer.querySelector('.prof35-tabs');
      if (tabs && !tabs.querySelector('[data-pt="history"]')) {
        const b = document.createElement('button');
        b.type = 'button'; b.dataset.pt = 'history'; b.textContent = '历史';
        b.onclick = () => window.prof35Tab35('history');
        tabs.appendChild(b);
      }
      const isSelf = typeof me !== 'undefined' && me && Number(uid) === Number(me.id);
      const main = layer.querySelector('.prof35-main');
      if (main && !layer.querySelector('.prof38-anon-row')) {
        const row = document.createElement('div');
        row.className = 'prof38-anon-row';
        if (isSelf) row.innerHTML = '<button type="button" class="ghost" onclick="openAnonReceived38()">收到的匿名提问</button>';
        else row.innerHTML = `<button type="button" class="ghost" onclick="openAnonAsk38(${Number(uid)})">向 TA 匿名提问</button>`;
        const anchor = layer.querySelector('.prof35-btns') || layer.querySelector('.prof35-stats');
        if (anchor) anchor.after(row); else main.appendChild(row);
      }
      if (!isSelf && main && !layer.querySelector('.prof38-days')) {
        const days = document.createElement('div');
        days.className = 'prof38-days'; days.id = 'profDays38';
        days.textContent = '正在读取相识与火花天数…';
        const stats = layer.querySelector('.prof35-stats');
        if (stats) stats.after(days); else main.appendChild(days);
        const [fd, sp] = await Promise.all([
          api('/api/f8/frienday/' + uid).catch(() => null),
          api('/api/f7/spark/' + uid).catch(() => null),
        ]);
        const parts = [];
        const fdays = fd && (fd.days != null ? fd.days : fd.friend_days != null ? fd.friend_days : fd.frienday);
        if (fdays != null) parts.push('相识 ' + fdays + ' 天');
        const sdays = sp && sp.spark && sp.spark.days;
        if (sdays != null) parts.push('火花连续 ' + sdays + ' 天');
        days.textContent = parts.length ? parts.join(' · ') : '暂无相识与火花记录';
      }
    };
  }
  if (typeof window.prof35Tab35 === 'function' && !window.__prof35Tab35_38) {
    const _prof35Tab35 = window.prof35Tab35;
    window.__prof35Tab35_38 = true;
    window.prof35Tab35 = async function (tab) {
      await _prof35Tab35(tab);
      if (tab !== 'works') return;
      const layer = document.getElementById('prof35Layer');
      if (!layer || typeof me === 'undefined' || !me) return;
      const statsUid = Number((layer.querySelector('.prof35-id') || {}).textContent ? NaN : NaN);
      /* 仅本人作品 Tab 给角标菜单；本人判定借主页已有的 self 提示/按钮结构，避免误给他人作品加菜单 */
      const isSelfPage = !!layer.querySelector('.prof38-anon-row .ghost[onclick^="openAnonReceived38"]');
      if (!isSelfPage) return;
      layer.querySelectorAll('.prof35-cell').forEach(cell => {
        if (cell.querySelector('.prof38-menu-btn')) return;
        const oc = cell.getAttribute('onclick') || '';
        const mm = oc.match(/playVideoCard35\((\d+)\)/);
        if (!mm) return;
        const id = Number(mm[1]);
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'prof38-menu-btn'; b.textContent = '⋯'; b.title = '作品管理';
        b.onclick = e => window.workMenu38(id, e);
        cell.appendChild(b);
      });
    };
  }

  /* ================= W：匿名提问 ================= */
  window.openAnonAsk38 = function (targetId) {
    if (!targetId && typeof currentChat !== 'undefined' && currentChat && currentChat.kind === 'private') targetId = currentChat.id;
    if (!targetId) return toast('先打开一个私聊会话');
    openModal(`<div class="glass38-card" id="anonAsk38">
      <div class="glass38-title">匿名提问</div>
      <div class="glass38-sub">提问者匿名，对方不会看到你的身份</div>
      <textarea class="glass38-field" id="anonQText38" rows="4" maxlength="120" placeholder="写下你想问的问题…"></textarea>
      <div class="glass38-count"><span id="anonQCount38">0</span>/120</div>
      <div class="glass38-row"><span style="flex:1;">允许对方公开回答这条提问</span><input type="checkbox" class="ios-sw" id="anonQPublic38" checked></div>
      <div class="glass38-actions"><button type="button" class="glass38-cancel" onclick="closeModal()">取消</button><button type="button" class="glass38-primary" id="anonQSend38">发送提问</button></div>
    </div>`);
    const ta = document.getElementById('anonQText38');
    ta.addEventListener('input', () => { document.getElementById('anonQCount38').textContent = ta.value.length; });
    document.getElementById('anonQSend38').onclick = async () => {
      const content = ta.value.trim();
      if (!content) return toast('请输入问题内容');
      const r = await A('/api/anon-qa/ask', { method: 'POST', body: { target_id: Number(targetId), content, allow_public: document.getElementById('anonQPublic38').checked } });
      if (!r) return;
      closeModal();
      toast('匿名提问已发送，等待对方回复');
    };
  };
  window.openAnonAnswer38 = function (q) {
    if (!q || !q.id) return;
    const canPublic = q.allow_public !== false && q.allow_public !== 0;
    openModal(`<div class="glass38-card" id="anonAnswer38">
      <div class="glass38-title">回答匿名提问</div>
      <div class="moment-anon38"><b>匿名提问</b><span>${esc38(q.content || '')}</span></div>
      <textarea class="glass38-field" id="anonAText38" rows="4" maxlength="1000" placeholder="写下你的回答…"></textarea>
      <div class="glass38-row"><span style="flex:1;">公开这条回答${canPublic ? '' : '（提问者未允许公开）'}</span><input type="checkbox" class="ios-sw" id="anonAPublic38" ${canPublic ? '' : 'disabled'}></div>
      <div class="glass38-actions"><button type="button" class="glass38-cancel" onclick="closeModal()">取消</button><button type="button" class="glass38-primary" id="anonASend38">发送回答</button></div>
    </div>`);
    document.getElementById('anonASend38').onclick = async () => {
      const answer = document.getElementById('anonAText38').value.trim();
      if (!answer) return toast('请输入回答内容');
      const pub = canPublic && document.getElementById('anonAPublic38').checked;
      const r = await A('/api/anon-qa/' + q.id + '/answer', { method: 'POST', body: { answer_text: answer, public: pub } });
      if (!r) return;
      closeModal();
      toast(pub ? '已公开回答，其他人可以在你的主页看到' : '已发送匿名回复，仅提问人可见');
      const layer = document.getElementById('aq38Layer');
      if (layer) { layer.remove(); window.openAnonReceived38(); }
      document.querySelectorAll('[data-aq-card="' + q.id + '"]').forEach(el => { el.dataset.aqStatus = 'answered'; const btns = el.querySelector('.aq38-btns'); if (btns) btns.remove(); });
    };
  };
  window.ignoreAnon38 = async function (id, el) {
    const r = await A('/api/anon-qa/' + id + '/ignore', { method: 'POST', body: {} });
    if (!r) return;
    document.querySelectorAll('[data-aq-card="' + id + '"]').forEach(card => { card.style.display = 'none'; });
    const layer = document.getElementById('aq38Layer');
    if (layer) { layer.remove(); window.openAnonReceived38(); }
  };
  window.deleteAnon38 = async function (id) {
    if (typeof uiConfirm === 'function' && !await uiConfirm('删除这条匿名提问？', { title: '删除提问', okText: '删除', danger: true })) return;
    const r = await A('/api/anon-qa/' + id, { method: 'DELETE' });
    if (!r) return;
    const layer = document.getElementById('aq38Layer');
    if (layer) { layer.remove(); window.openAnonReceived38(); }
  };
  window.setAnonAllowed38 = async function (el) {
    const r = await A('/api/anon-qa/settings', { method: 'POST', body: { allowed: !!el.checked } });
    if (!r) { el.checked = !el.checked; return; }
    document.querySelectorAll('.anon-qa-allowed38').forEach(x => { x.checked = !!el.checked; });
    toast(el.checked ? '已允许他人向你匿名提问' : '已关闭匿名提问');
  };
  window.openAnonReceived38 = async function () {
    let layer = document.getElementById('aq38Layer');
    if (layer) layer.remove();
    layer = document.createElement('div');
    layer.id = 'aq38Layer'; layer.className = 'aq38-layer';
    layer.innerHTML = '<div class="aq38-head"><button type="button" class="aq38-back" onclick="document.getElementById(\'aq38Layer\').remove()">‹</button><b>收到的匿名提问</b><span class="aq38-headspace"></span></div><div class="aq38-main"><div class="aq38-empty">加载中…</div></div>';
    document.body.appendChild(layer);
    const [st, data] = await Promise.all([
      api('/api/anon-qa/settings').catch(() => ({ allowed: true })),
      api('/api/anon-qa/received').catch(() => ({ items: [] })),
    ]);
    const main = layer.querySelector('.aq38-main');
    const items = (data && data.items) || [];
    const labels = { pending: '待回答', answered: '已回答', ignored: '已忽略' };
    main.innerHTML = `<div class="aq38-switchrow"><span>允许他人向我匿名提问</span><input type="checkbox" class="ios-sw anon-qa-allowed38" ${st && st.allowed === false ? '' : 'checked'} onchange="setAnonAllowed38(this)"></div>` +
      (items.length ? items.map(q => `<div class="aq38-cell" data-aq-list="${q.id}">
        <span class="aq38-status ${esc38(q.status)}">${labels[q.status] || esc38(q.status)}</span>
        <span class="aq38-tag">匿名提问</span><div class="aq38-q">${esc38(q.content)}</div>
        ${q.status === 'answered' ? `<div class="aq38-oldq" style="margin-top:7px;">我的回答：${esc38(q.answer_text || '')}</div>` : ''}
        <div class="aq38-btns">
          ${q.status !== 'answered' ? `<button type="button" class="aq38-answer-btn" data-xcjson="${esc38(JSON.stringify({ id: q.id, content: q.content, allow_public: q.allow_public }))}" onclick="openAnonAnswer38(JSON.parse(this.dataset.xcjson))">回答</button>` : ''}
          ${q.status === 'pending' ? `<button type="button" class="aq38-ignore-btn" onclick="ignoreAnon38(${q.id}, this)">忽略</button>` : ''}
          <button type="button" class="aq38-ignore-btn" onclick="deleteAnon38(${q.id})">删除</button>
        </div></div>`).join('') : '<div class="aq38-empty">还没有收到匿名提问。<br>当有人向你提问时，会在这里和聊天里出现。</div>');
  };
  /* 设置页总开关：注入设置详情页，与列表页同源 */
  function injectAnonSetting38() {
    const page = document.getElementById('pageSettingsDetail');
    if (!page || page.querySelector('.anon-qa-allowed38')) return;
    const row = document.createElement('div');
    row.className = 'wx-row set-line';
    row.innerHTML = '<span class="wx-row-label">允许他人向我匿名提问</span><span class="wx-flex"></span><input type="checkbox" class="ios-sw anon-qa-allowed38" checked>';
    const host = page.querySelector('.set-group') || page;
    host.appendChild(row);
    const sw = row.querySelector('input');
    sw.addEventListener('change', () => window.setAnonAllowed38(sw));
    api('/api/anon-qa/settings').then(r => { if (r) sw.checked = r.allowed !== false; }).catch(() => {});
  }
  setInterval(injectAnonSetting38, 1200);

  function parseExtra38(m) {
    if (!m) return {};
    if (m.extra && typeof m.extra === 'object') return m.extra;
    try { return JSON.parse(m.extra || '{}'); } catch { return {}; }
  }
  function decorateAnonCards38(root) {
    (root || document).querySelectorAll('.msg-row').forEach(row => {
      const m = row._msg;
      if (!m || row.dataset.aq38Done || (m.type !== 'anon_qa' && m.type !== 'anon_qa_answer')) return;
      const bubble = row.querySelector('.bubble');
      if (!bubble) return;
      row.dataset.aq38Done = '1';
      const ex = parseExtra38(m);
      const qid = Number(ex.question_id || 0);
      const status = ex.status || 'pending';
      if (m.type === 'anon_qa') {
        bubble.innerHTML = `<div class="aq38-card-msg" data-aq-card="${qid}" data-aq-status="${esc38(status)}">
          <span class="aq38-tag">匿名提问</span><div class="aq38-q">${esc38(m.content || '')}</div>
          ${status === 'pending' ? `<div class="aq38-btns"><button type="button" class="aq38-answer-btn" data-aq-answer="${qid}">回答</button><button type="button" class="aq38-ignore-btn" data-aq-ignore="${qid}">忽略</button></div>` : status === 'ignored' ? '<div class="aq38-oldq" style="margin-top:6px;">已忽略，可在「收到的匿名提问」里找回</div>' : '<div class="aq38-oldq" style="margin-top:6px;">已回答</div>'}
        </div>`;
        const ab = bubble.querySelector('[data-aq-answer]');
        if (ab) ab.onclick = async () => {
          const data = await api('/api/anon-qa/received').catch(() => null);
          const q = data && data.items ? data.items.find(x => x.id === qid) : null;
          window.openAnonAnswer38(q || { id: qid, content: m.content || '', allow_public: ex.allow_public !== false });
        };
        const ib = bubble.querySelector('[data-aq-ignore]');
        if (ib) ib.onclick = () => window.ignoreAnon38(qid, ib);
      } else {
        bubble.innerHTML = `<div class="aq38-card-msg" data-aq-card="${qid}" data-aq-status="answered">
          <span class="aq38-tag">匿名回复</span>
          ${ex.question ? `<div class="aq38-oldq">你问：${esc38(ex.question)}</div>` : ''}
          <div class="aq38-q">${esc38(m.content || '')}</div>
        </div>`;
      }
    });
  }
  const anonObs38 = new MutationObserver(() => decorateAnonCards38(document));
  try { anonObs38.observe(document.body, { childList: true, subtree: true }); } catch {}
  setTimeout(() => decorateAnonCards38(document), 600);

  /* ================= (38·AE1) 关系邀请卡片：聊天里的名片消息，同意/拒绝按钮 =================
     卡片只在被邀方侧可点（自己发出的那张只展示）；点同意/拒绝后卡片就地变为已处理态，不再反复打扰。 */
  function decorateRelCards38(root) {
    (root || document).querySelectorAll('.msg-row').forEach(row => {
      const m = row._msg;
      if (!m || row.dataset.rel38Done || m.type !== 'rel_invite') return;
      const bubble = row.querySelector('.bubble');
      if (!bubble) return;
      row.dataset.rel38Done = '1';
      const ex = parseExtra38(m);
      const invId = Number(ex.invite_id || 0);
      const relType = ex.rel_type || '情侣';
      // (38·AE1) 注意：顶层 let 的 me 不挂 window（window.me 恒为 undefined），须用裸标识 me
      const mine = m.from_id === (typeof me !== 'undefined' && me ? me.id : null);
      bubble.innerHTML = `<div class="aq38-card-msg" data-rel-card="${invId}">
        <span class="aq38-tag">关系邀请</span><div class="aq38-q">${esc38(mine ? '你想与对方绑定为「' + relType + '」，等对方确认' : '对方想与你绑定为「' + relType + '」，同意后正式生效')}</div>
        ${mine ? '<div class="aq38-oldq" style="margin-top:6px;">等待对方确认…</div>'
          : `<div class="aq38-btns"><button type="button" class="aq38-answer-btn" data-rel-accept="${invId}">同意</button><button type="button" class="aq38-ignore-btn" data-rel-reject="${invId}">拒绝</button></div>`}
      </div>`;
      const ab = bubble.querySelector('[data-rel-accept]');
      if (ab) ab.onclick = async () => {
        const r = await api('/api/f7/relationship/invite/' + invId + '/accept', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { bubble.querySelector('[data-rel-card]').innerHTML = '<span class="aq38-tag">关系邀请</span><div class="aq38-q">已同意绑定为「' + esc38(relType) + '」💞</div>'; toast('💞 已绑定：' + relType); }
      };
      const rb = bubble.querySelector('[data-rel-reject]');
      if (rb) rb.onclick = async () => {
        const r = await api('/api/f7/relationship/invite/' + invId + '/reject', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { bubble.querySelector('[data-rel-card]').innerHTML = '<span class="aq38-tag">关系邀请</span><div class="aq38-q">已拒绝这张邀请</div>'; toast('已拒绝，不会再打扰'); }
      };
    });
  }
  window.decorateRelCards38 = decorateRelCards38;
  const relObs38 = new MutationObserver(() => decorateRelCards38(document));
  try { relObs38.observe(document.body, { childList: true, subtree: true }); } catch {}
  setTimeout(() => decorateRelCards38(document), 600);

  /* ================= (38·X) 消息「⋯」按钮（主交互）+ 应用内长按（备用） =================
     主：每条 .msg-row 旁挂一个 ⋯ 钮，点开 __msgLongPress48 菜单（与长按/左滑同一套
     __msgActions48 动作实现，不另起逻辑）。私聊/群聊/AI 会话/闪照卡共用 renderMsg → 同一 msgList，
     一次挂载全覆盖；撤回时限/权限由既有 msgAction/__msgActions48 守，不动。
     备：浏览器长按会被文本选择/复制粘贴抢走——CSS 已禁 callout 与行内选择；这里再补两道：
     ① msgList 上 contextmenu/selectstart 捕获阶段 preventDefault（只拦消息区，不拦输入框）；
     ② pointerdown 计时 500ms、容忍 ≤10px 手指漂移（app.js 原 300ms 计时器在 pointermove
     稍一动就取消，触屏上常唤不醒；本计时器是兜底，菜单已开时跳过，不与原计时器双开）。 */
  function openMsgMenu38(row, x, y) {
    if (!row || !row._msg) return false;
    if (document.querySelector('.msg-menu48')) return true;
    if (typeof window.__msgLongPress48 === 'function') { window.__msgLongPress48(row._msg, row, x, y); return true; }
    if (typeof openTapback === 'function') { openTapback(row._msg, row); return true; }
    return false;
  }
  window.openMsgMenu38 = openMsgMenu38;
  window.attachMore38 = attachMore38; window.scanMore38 = scanMore38;
  function attachMore38(row) {
    if (!row || row._msg == null || row.querySelector('.msg-more38')) return;
    if (row.classList.contains('system-line')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'msg-more38'; b.textContent = '⋯'; b.setAttribute('aria-label', '更多操作');
    b.addEventListener('click', e => {
      e.stopPropagation(); e.preventDefault();
      const r = b.getBoundingClientRect();
      openMsgMenu38(row, r.left + r.width / 2, r.bottom + 6);
    });
    /* ⋯ 钮本身不参与长按计时与文本选择 */
    b.addEventListener('pointerdown', e => e.stopPropagation());
    b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
    row.appendChild(b);
  }
  function scanMore38(root) {
    (root || document).querySelectorAll('.msg-row').forEach(attachMore38);
  }
  const msgListEl = () => document.getElementById('msgList');
  const moreObs38 = new MutationObserver(muts => {
    for (const mu of muts) for (const n of mu.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList && n.classList.contains('msg-row')) attachMore38(n);
      else if (n.querySelectorAll) n.querySelectorAll('.msg-row').forEach(attachMore38);
    }
  });
  const bootMore38 = () => {
    const el = msgListEl();
    if (!el) { setTimeout(bootMore38, 800); return; }
    try { moreObs38.observe(el, { childList: true, subtree: true }); } catch {}
    scanMore38(el);
    /* 备用：消息区 contextmenu / 文本选择拦截（捕获阶段；输入框不在 msgList 内，不受影响） */
    el.addEventListener('contextmenu', e => { e.preventDefault(); }, true);
    el.addEventListener('selectstart', e => { e.preventDefault(); }, true);
  };
  /* 备用：应用内长按（500ms，容忍 ≤10px 手指漂移；菜单已开时跳过）。app.js 原 300ms 计时器
     在任意 pointermove 即取消，触屏上稍一动就唤不醒；本计时器只取消超限漂移，轻微滑动仍能唤起。
     与原计时器共存：原计时器先开菜单时本计时器开菜单前会检测到 .msg-menu48 而跳过，不双开。 */
  let lp38Timer = null, lp38Start = null, lp38Row = null;
  document.addEventListener('pointerdown', e => {
    const row = e.target.closest && e.target.closest('.msg-row');
    if (!row || !row._msg || e.target.closest('.msg-more38, video, .tapback-pop, .msg-menu48, a, button')) { lp38Start = null; return; }
    clearTimeout(lp38Timer);
    lp38Start = { x: e.clientX, y: e.clientY }; lp38Row = row;
    lp38Timer = setTimeout(() => { if (lp38Row) openMsgMenu38(lp38Row, lp38Start.x, lp38Start.y); lp38Start = null; }, 500);
  }, true);
  document.addEventListener('pointermove', e => {
    if (!lp38Start) return;
    if (Math.abs(e.clientX - lp38Start.x) > 10 || Math.abs(e.clientY - lp38Start.y) > 10) { clearTimeout(lp38Timer); lp38Start = null; lp38Row = null; }
  }, true);
  ['pointerup', 'pointercancel'].forEach(ev => document.addEventListener(ev, () => { clearTimeout(lp38Timer); lp38Start = null; lp38Row = null; }, { passive: true }));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootMore38); else bootMore38();

  /* ================= (38·Y) 关于版本页 =================
     入口：设置页与「我的」页关于行（index.html 两处 onclick=openAbout38()）。
     内容：window.XC_CHANGELOG38（public/js/changelog38.js，每轮追加一条在最前；
     只收用户能感知的前台修复与新功能，后台/管理端条目不收）。
     彩蛋联动（Y4）：第 17 轮彩蛋第一步「关于页连点版本 5 次」迁移到本页版本号上
     （2.5s 窗口内连点 5 次 → openEgg()；其余两步不变，.auth-penguin 旧绑定保留）。 */
  window.renderAbout38 = function () {
    const host = document.getElementById('aboutList38'); if (!host) return;
    const log = Array.isArray(window.XC_CHANGELOG38) ? window.XC_CHANGELOG38 : [];
    /* (v1.10.2) 当前版本只认单一事实源 __XC_VERSION__（APK 原生桥/服务端接口），
       旧静态日志（v1237 等）只作历史保留，永不标「当前版本」——旧版按写死 pkg
       标记，导致关于页长期把 35 号包标成当前。 */
    const cur = window.__XC_VERSION__ || {};
    const vel = document.getElementById('aboutVer38');
    if (vel) vel.textContent = cur.name ? ('v' + cur.name) : '—';
    /* (v1.17.4) 运营者信息：后台填写后展示，未填保留占位提示 */
    const opEl = document.getElementById('aboutOperator38');
    if (opEl && !opEl.__loaded1174) {
      opEl.__loaded1174 = true;
      fetch('/api/site-info').then(r => r.json()).then(d => {
        const s = (d && d.data) || d || {};
        const lines = [s.operator_name && ('运营者：' + s.operator_name),
          s.operator_contact && ('联系方式：' + s.operator_contact),
          s.operator_icp && ('备案信息：' + s.operator_icp), s.operator_note].filter(Boolean);
        if (lines.length) opEl.querySelector('.about38-op-body').textContent = lines.join('\n');
      }).catch(() => {});
    }
    host.innerHTML = log.map(g => `<div class="about38-group"><div class="about38-ghead"><span class="about38-gver">${esc38(g.version || '')}</span><span class="about38-gpkg">${g.pkg} 号包 · 历史版本</span><span class="about38-gdate">${esc38(g.date || '')}</span></div>${(g.items || []).map(it => `<div class="about38-item">${esc38(it)}</div>`).join('')}</div>`).join('')
      || '<div class="about38-group"><div class="about38-item">暂无更新记录</div></div>';
  };
  window.openAbout38 = function () {
    window.__aboutFrom38 = (typeof currentNav !== 'undefined' && currentNav) || 'settings';
    if (typeof switchNav === 'function') switchNav('about38'); else { const p = document.getElementById('pageAbout38'); if (p) p.classList.remove('hidden'); }
    window.renderAbout38();
  };
  window.closeAbout38 = function () {
    const back = window.__aboutFrom38 || 'settings';
    if (typeof switchNav === 'function') switchNav(back); else { const p = document.getElementById('pageAbout38'); if (p) p.classList.add('hidden'); }
  };
  (function bindEgg38() {
    let taps = [];
    const bind = () => {
      const vel = document.getElementById('aboutVer38');
      if (!vel || vel.__egg38) return;
      vel.__egg38 = true;
      vel.addEventListener('click', () => {
        const t = Date.now();
        taps = taps.filter(x => t - x < 2500); taps.push(t);
        if (taps.length >= 5) { taps = []; if (typeof window.openEgg === 'function') window.openEgg(); }
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();
    setTimeout(bind, 1200);
  })();
})();
