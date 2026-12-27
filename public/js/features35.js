/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第二批反馈前端：意见反馈中心（独立入口）+ 拍卖行/仓库 + 工具箱分类重排。
   入口一个不能少：工具箱只重排不删减；反馈从工具箱拆出独立入口（发现页 + 我的页），工具箱内按钮改指新中心。 */
(() => {
  const Y = c => '¥' + ((c || 0) / 100).toFixed(2);
  const LAYER_ID = 'layer35';
  function pickFile35(kind, accept) {
    return new Promise((resolve, reject) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept;
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return resolve(null);
        try { resolve(await upload(kind, f)); } catch (e) { reject(e); }
      };
      inp.click();
    });
  }

  function openLayer35(html) {
    let l = $(LAYER_ID);
    if (!l) {
      l = document.createElement('div');
      l.id = LAYER_ID;
      l.style.cssText = 'position:fixed;inset:0;z-index:120;background:var(--bg,#f4f6fb);display:flex;flex-direction:column;';
      document.body.appendChild(l);
    }
    l.style.display = 'flex';
    l.innerHTML = html;
    return l;
  }
  window.closeLayer35 = () => { const l = $(LAYER_ID); if (l) l.style.display = 'none'; };
  const head35 = (title, fn) => `<div class="wx-topbar"><button type="button" class="pg-back" onclick="closeLayer35()">‹</button><span class="wx-topbar-title">${title}</span><span class="wx-flex"></span><button type="button" class="pg-x" onclick="closeLayer35()">✕</button></div>`;

  /* ================= 意见反馈中心（玻璃风重做） ================= */
  const FB_CAT = { bug: 'Bug 反馈', suggestion: '功能建议', other: '其他' };
  const FB_CAT_ICON = { bug: 'wrench', suggestion: 'sparkles', other: 'chat' };
  const FB_ST = { submitted: ['已提交', '#8b91a1'], processing: ['处理中', '#0071e3'], replied: ['已回复', '#177245'], resolved: ['已解决', '#0e7490'] };
  const FB = { cat: 'bug', media: [], title: '', text: '', detailId: 0 };
  const fbStyle = document.createElement('style');
  fbStyle.textContent = `
  .fb-glass{background:color-mix(in srgb, var(--panel,#fff) 86%, transparent); -webkit-backdrop-filter:blur(18px) saturate(1.5); backdrop-filter:blur(18px) saturate(1.5); border:1px solid var(--border,#e8e8ec); border-radius:18px; padding:15px; margin-bottom:12px; box-shadow:0 2px 12px rgba(20,30,60,.06);}
  .fb-cats{display:flex; gap:8px; margin:11px 0 12px;}
  .fb-cat{flex:1; display:flex; align-items:center; justify-content:center; gap:6px; padding:9px 4px; border-radius:12px; border:1.5px solid var(--border,#e2e5ec); background:transparent; color:var(--text2,#4b5162); font-size:14px; font-weight:600; cursor:pointer; transition:all .18s;}
  .fb-cat.on{background:var(--accent,#0071e3); border-color:var(--accent,#0071e3); color:#fff; box-shadow:0 4px 12px rgba(0,113,227,.3);}
  .fb-input{width:100%; box-sizing:border-box; border:1.5px solid var(--border,#e2e5ec); border-radius:12px; background:var(--panel,#fff); color:var(--text,#111); padding:10px 12px; font-size:15px; outline:none; transition:border-color .18s, box-shadow .18s;}
  .fb-input:focus{border-color:var(--accent,#0071e3); box-shadow:0 0 0 3px rgba(0,113,227,.14);}
  textarea.fb-input{resize:vertical; line-height:1.65; min-height:104px;}
  .fb-pill{display:inline-flex; align-items:center; font-size:11px; font-weight:700; border-radius:99px; padding:2.5px 10px;}
  .fb-media-grid{display:flex; flex-wrap:wrap; gap:8px; margin-top:9px;}
  .fb-thumb{position:relative; width:64px; height:64px; border-radius:12px; overflow:hidden; border:1px solid var(--border,#e2e5ec); background:#0b1220;}
  .fb-thumb img,.fb-thumb video{width:100%; height:100%; object-fit:cover; display:block;}
  .fb-thumb .fb-del{position:absolute; top:3px; right:3px; width:20px; height:20px; border-radius:50%; border:none; background:rgba(10,12,18,.65); color:#fff; font-size:12px; line-height:1; cursor:pointer; display:flex; align-items:center; justify-content:center;}
  .fb-thumb .fb-vtag{position:absolute; left:4px; bottom:4px; color:#fff; display:flex;}
  .fb-addbtn{display:inline-flex; align-items:center; gap:6px; padding:8px 13px; border-radius:12px; border:1.5px dashed var(--border2,#c9cedb); background:transparent; color:var(--text2,#4b5162); font-size:13.5px; font-weight:600; cursor:pointer;}
  .fb-card{cursor:pointer; transition:transform .15s;}
  .fb-card:active{transform:scale(.99);}
  .fb-reply{border-radius:12px; padding:10px 12px; margin-top:9px;}
  .fb-reply.off{background:rgba(23,114,69,.07); border:1px solid rgba(23,114,69,.22);}
  .fb-reply.usr{background:var(--panel2,#f2f4f9); border:1px solid var(--border,#e2e5ec);}
  .fb-submit{width:100%; padding:12px; border-radius:13px; font-size:15.5px; font-weight:700;}
  .fb-submit:disabled{opacity:.42; box-shadow:none;}`;
  document.head.appendChild(fbStyle);
  function fbPill(status) { const s = FB_ST[status] || FB_ST.submitted; return `<span class="fb-pill" style="background:${s[1]}1f; color:${s[1]};">${s[0]}</span>`; }
  function fbMediaHtml(media, big) {
    return (media || []).map(m => m.type === 'video'
      ? `<video src="${esc(m.url)}" controls playsinline style="width:100%;max-height:240px;border-radius:12px;margin-top:8px;background:#000;"></video>`
      : `<img src="${esc(m.url)}" style="${big ? 'width:100%;' : 'max-width:150px;'}border-radius:12px;margin-top:8px;" data-xcarg1="${esc(m.url)}" onclick="viewImage(this.dataset.xcarg1)">`).join('');
  }
  function pickFiles35(kind, accept) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept; inp.multiple = true;
      inp.onchange = async () => {
        const files = [...(inp.files || [])].slice(0, 6);
        const out = [];
        for (const f of files) { try { const up = await upload(kind, f); if (up && up.url) out.push({ type: kind, url: up.url }); } catch (e) { toast('上传失败：' + e.message); } }
        resolve(out);
      };
      inp.click();
    });
  }
  window.openFeedbackCenter = async () => {
    FB.media = []; FB.title = ''; FB.text = ''; FB.detailId = 0;
    openLayer35(head35('意见反馈中心') + `<div style="flex:1;overflow-y:auto;padding:12px;" id="fbBody"><div class="empty-tip">加载中…</div></div>`);
    renderFeedbackCenter();
  };
  function fbSaveDraft() {
    const t = $('fbTitle'), c = $('fbText');
    if (t) FB.title = t.value;
    if (c) FB.text = c.value;
  }
  async function renderFeedbackCenter() {
    const body = $('fbBody'); if (!body) return;
    if (FB.detailId) return renderFeedbackDetail();
    const mine = await api('/api/f3/feedback/mine').catch(() => ({ list: [] })); if (!$('fbBody')) return;
    const list = (mine && mine.list) || [];
    const canSubmit = FB.title.trim() && FB.text.trim();
    body.innerHTML = `
      <div class="fb-glass">
        <b style="font-size:16px;">提交反馈</b>
        <div class="fb-cats">${Object.entries(FB_CAT).map(([k, v]) => `<button type="button" class="fb-cat ${FB.cat === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="fbSetCat(this.dataset.xcarg1)">${ic20(FB_CAT_ICON[k], 16)} ${v}</button>`).join('')}</div>
        <input id="fbTitle" class="fb-input" maxlength="60" placeholder="一句话标题（必填）" value="${esc(FB.title)}" oninput="fbDraftInput()">
        <textarea id="fbText" class="fb-input" style="margin-top:9px;" maxlength="1000" placeholder="把问题或建议写清楚：什么页面、什么操作、期望是什么样…" oninput="fbDraftInput()">${esc(FB.text)}</textarea>
        <div class="fb-media-grid">
          ${FB.media.map((m, i) => `<span class="fb-thumb">${m.type === 'video' ? `<video src="${esc(m.url)}" muted playsinline></video><span class="fb-vtag">${ic20('video', 13)}</span>` : `<img src="${esc(m.url)}">`}<button type="button" class="fb-del" onclick="fbDelMedia(${i})">✕</button></span>`).join('')}
        </div>
        <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
          <button type="button" class="fb-addbtn" onclick="fbAddMedia('image')">${ic20('image', 15)} 加图片</button>
          <button type="button" class="fb-addbtn" onclick="fbAddMedia('video')">${ic20('video', 15)} 加视频</button>
          <span class="b-meta" style="align-self:center;">可多选，最多 6 个</span>
        </div>
        <div style="margin-top:13px;"><button type="button" class="primary fb-submit" id="fbSubmitBtn" ${canSubmit ? '' : 'disabled'} onclick="fbSubmit()">提交反馈</button></div>
        <div class="b-meta" style="margin-top:8px;">提交后可在这里追踪状态：已提交 → 处理中 → 已回复 → 已解决，官方回复会显示在详情里。</div>
      </div>
      <div class="fb-glass fb-card" onclick="if (window.openMyTickets) openMyTickets();">
        <div style="display:flex; align-items:center; gap:8px;">
          <b style="font-size:15px;">客服工单</b>
          <span class="b-meta">查看客服回复 · 继续追问</span>
          <span style="margin-left:auto; color:var(--text2,#4b5162);">›</span>
        </div>
        <div class="b-meta" style="margin-top:4px;">反馈或 AI 客服转人工后生成的工单在这里跟进，客服回复会同步显示。</div>
      </div>
      <div class="group-head">我的反馈（${list.length}）</div>
      ${list.map(f => `<div class="fb-glass fb-card" onclick="fbOpenDetail(${f.id})">
        <div style="display:flex; gap:7px; align-items:center; flex-wrap:wrap;">
          <span class="fb-pill" style="background:var(--panel2,#eef0f4); color:var(--text2,#4b5162);">${ic20(FB_CAT_ICON[f.category] || 'chat', 12)}&nbsp;${FB_CAT[f.category] || '其他'}</span>
          ${fbPill(f.status)}
          <span class="b-meta" style="margin-left:auto;">${new Date(f.created_at).toLocaleString('zh-CN')}</span>
        </div>
        <div style="margin-top:7px; font-weight:700; font-size:15px;">${esc(f.title || f.content.slice(0, 30))}</div>
        <div style="margin-top:3px; color:var(--text2,#4b5162); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">${esc(f.content)}</div>
        ${(f.media || []).length ? `<div class="b-meta" style="margin-top:5px;">含 ${f.media.length} 个素材附件</div>` : ''}
        ${f.reply ? `<div class="fb-reply off"><b>官方回复</b><div style="margin-top:2px;">${esc(f.reply)}</div></div>` : ''}
        <div class="b-meta" style="margin-top:7px;">点开查看详情与沟通历史 ›</div>
      </div>`).join('') || '<div class="empty-tip">还没有提交过反馈</div>'}`;
  }
  window.fbDraftInput = () => {
    fbSaveDraft();
    const btn = $('fbSubmitBtn');
    if (btn) { const ok = FB.title.trim() && FB.text.trim(); btn.disabled = !ok; }
  };
  window.fbSetCat = (k) => { fbSaveDraft(); FB.cat = k; renderFeedbackCenter(); };
  window.fbAddMedia = async (kind) => {
    fbSaveDraft();
    const ups = await pickFiles35(kind, kind === 'video' ? 'video/*' : 'image/*');
    if (ups.length) { FB.media = [...FB.media, ...ups].slice(0, 6); renderFeedbackCenter(); }
  };
  window.fbDelMedia = (i) => { fbSaveDraft(); FB.media.splice(i, 1); renderFeedbackCenter(); };
  window.fbSubmit = async () => {
    fbSaveDraft();
    if (!FB.title.trim() || !FB.text.trim()) return toast('标题和内容都要写哦');
    const r = await api('/api/f3/feedback', { method: 'POST', body: { content: FB.text.trim(), title: FB.title.trim(), category: FB.cat, media: FB.media } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    FB.media = []; FB.title = ''; FB.text = '';
    toast('反馈已提交，可在本页追踪处理状态');
    renderFeedbackCenter();
  };
  /* ---------- 反馈详情：自己内容 + 素材 + 官方回复 + 多轮沟通历史 + 追问 ---------- */
  window.fbOpenDetail = (id) => { FB.detailId = id; renderFeedbackDetail(); };
  window.fbBackList = () => { FB.detailId = 0; renderFeedbackCenter(); };
  async function renderFeedbackDetail() {
    const body = $('fbBody'); if (!body) return;
    const r = await api('/api/f3/feedback/' + FB.detailId).catch(e => { toast(uiErrText38(e)); return null; });
    if (!body.isConnected) return;
    if (!r || !r.feedback) { FB.detailId = 0; return renderFeedbackCenter(); }
    const f = r.feedback;
    body.innerHTML = `
      <div style="margin-bottom:10px;"><button type="button" class="ghost small" onclick="fbBackList()">‹ 返回我的反馈</button></div>
      <div class="fb-glass">
        <div style="display:flex; gap:7px; align-items:center; flex-wrap:wrap;">
          <span class="fb-pill" style="background:var(--panel2,#eef0f4); color:var(--text2,#4b5162);">${ic20(FB_CAT_ICON[f.category] || 'chat', 12)}&nbsp;${FB_CAT[f.category] || '其他'}</span>
          ${fbPill(f.status)}
          <span class="b-meta" style="margin-left:auto;">${new Date(f.created_at).toLocaleString('zh-CN')}</span>
        </div>
        <div style="margin-top:8px; font-weight:700; font-size:16.5px;">${esc(f.title || '（无标题）')}</div>
        <div style="margin-top:6px; line-height:1.7; white-space:pre-wrap;">${esc(f.content)}</div>
        ${fbMediaHtml(f.media, true)}
      </div>
      <div class="group-head">沟通历史</div>
      ${(f.replies || []).map(rp => `<div class="fb-glass" style="padding:12px 14px;">
        <div class="fb-reply ${rp.author === 'official' ? 'off' : 'usr'}" style="margin-top:0;">
          <b>${rp.author === 'official' ? '官方回复' : '我的追问'}</b> <span class="b-meta">${new Date(rp.created_at).toLocaleString('zh-CN')}</span>
          <div style="margin-top:3px; line-height:1.65; white-space:pre-wrap;">${esc(rp.content)}</div>
        </div></div>`).join('') || '<div class="empty-tip">还没有回复，官方处理后会显示在这里</div>'}
      <div class="fb-glass">
        <b>继续追问</b>
        <textarea id="fbFollowText" class="fb-input" style="margin-top:9px; min-height:74px;" maxlength="1000" placeholder="补充说明或继续提问…" oninput="fbFollowInput()"></textarea>
        <div style="margin-top:10px;"><button type="button" class="primary fb-submit" id="fbFollowBtn" disabled onclick="fbFollowup(${f.id})">发送追问</button></div>
        <div class="b-meta" style="margin-top:7px;">已解决的反馈追问后会重新进入「处理中」。</div>
      </div>`;
  }
  window.fbFollowInput = () => { const t = $('fbFollowText'), b = $('fbFollowBtn'); if (t && b) b.disabled = !t.value.trim(); };
  window.fbFollowup = async (id) => {
    const content = (($('fbFollowText') || {}).value || '').trim();
    if (!content) return toast('先写追问内容');
    const r = await api('/api/f3/feedback/' + id + '/followup', { method: 'POST', body: { content } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    toast('追问已发送');
    renderFeedbackDetail();
  };
  /* 工具箱/旧入口的 openFeedback 改指反馈中心 */
  window.openFeedback = () => openFeedbackCenter();

  /* ================= 拍卖行 + 仓库 ================= */
  const AUC = { tab: 'browse', q: '' };
  window.openAuction35 = () => {
    openLayer35(head35('🏮 拍卖行 · 仓库') + `<div style="flex:1;overflow-y:auto;padding:12px;" id="aucBody"><div class="empty-tip">加载中…</div></div>`);
    renderAuction();
  };
  function aucTabs() {
    return `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px;">${[['browse', '🛍 逛拍卖'], ['warehouse', '🎒 我的仓库'], ['mine', '📌 我的挂牌'], ['bids', '🔨 我的竞拍']].map(([k, v]) => `<button class="chip ${AUC.tab === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="aucTab(this.dataset.xcarg1)">${v}</button>`).join('')}
      <span class="grow"></span><button class="chip" onclick="if(window.openAuctionF11)openAuctionF11();else toast('旧版拍品加载中')">旧版拍品</button><span class="b-meta">成交按全站统一税率收税（默认 20%，卖家承担）</span></div>`;
  }
  window.aucTab = (t) => { AUC.tab = t; renderAuction(); };
  window.aucDoSearch = () => { AUC.q = ($('aucQ') || {}).value || ''; renderAuction(); };
  window.renderAuction = renderAuction;
  async function renderAuction() {
    const body = $('aucBody'); if (!body) return;
    if (AUC.tab === 'browse') {
      const r = await api('/api/f35/listings' + (AUC.q ? '?q=' + encodeURIComponent(AUC.q) : '')).catch(() => ({ list: [] }));
      body.innerHTML = aucTabs() + `
        <div class="af-search" style="margin-bottom:10px;"><input id="aucQ" placeholder="搜在售物品 / 装扮 / SVIP 天数" value="${esc(AUC.q)}"><button class="primary" onclick="aucDoSearch()">搜索</button></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">${(r.list || []).map(aucCard).join('') || '<div class="empty-tip" style="grid-column:1/-1;">暂无在售挂牌，去仓库把闲置挂出来吧</div>'}</div>`;
    } else if (AUC.tab === 'warehouse') {
      const w = await api('/api/f35/warehouse').catch(() => null);
      if (!w) { body.innerHTML = aucTabs() + '<div class="empty-tip">仓库加载失败</div>'; return; }
      const row = (it) => `<div class="board-item" style="display:flex;gap:10px;align-items:center;"><span style="font-size:26px;">${esc(it.icon)}</span><span class="grow"><b>${esc(it.name)}</b><div class="b-meta">${esc(it.category)} · ×${it.qty} · 来源：${esc(it.source)}</div></span><button class="primary small" data-xcarg1="${esc(it.kind)}" data-xcarg2="${esc(it.ref_key)}" data-xcarg3="${esc(it.name)}" onclick="aucSellForm(this.dataset.xcarg1,this.dataset.xcarg2,this.dataset.xcarg3,${it.qty})">挂牌出售</button></div>`;
      body.innerHTML = aucTabs() + `
        ${w.svip && w.svip.is_svip ? `<div class="board-item" style="display:flex;gap:10px;align-items:center;"><span style="font-size:26px;">👑</span><span class="grow"><b>我的 SVIP</b><div class="b-meta">剩余 ${w.svip.remaining_days} 天 · 可出售（单次挂牌上限 ${w.svip.max_list_days} 天）</div></span><button class="primary small" onclick="aucSellForm('svip_days','','SVIP 天数',1)">卖天数</button></div>` : ''}
        <div class="group-head">🎒 商城物品</div>${(w.items || []).map(row).join('') || '<div class="empty-tip">暂无物品（商城购买的道具会进这里）</div>'}
        <div class="group-head">🎀 我的装扮</div>${(w.dresses || []).map(row).join('') || '<div class="empty-tip">暂无装扮</div>'}`;
    } else {
      const r = await api('/api/f35/listings/mine').catch(() => ({ list: [], my_bids: [] }));
      if (AUC.tab === 'mine') {
        body.innerHTML = aucTabs() + (r.list || []).map(l => `<div class="board-item"><b>${esc(l.icon)} ${esc(l.name)}</b> <span class="fb-chip ${l.status === 'open' ? '' : l.status === 'sold' ? 'replied' : 'resolved'}">${{ open: '在售', sold: '已成交', expired: '已结束退回', cancelled: '已下架' }[l.status] || l.status}</span>
          <div class="b-meta">${l.mode === 'auction' ? '竞拍' : '一口价'} · ${l.mode === 'auction' && l.current_bid_cents ? '当前 ' + Y(l.current_bid_cents) : '标价 ' + Y(l.start_price_cents)}${l.status === 'sold' ? ' · 成交 ' + Y(l.deal_price_cents) + '（税后到账 ' + Y(l.deal_price_cents - Math.floor(l.deal_price_cents * ((l.tax_rate_bp != null ? l.tax_rate_bp : 2000) / 10000))) + '）' : ''} · 截止 ${new Date(l.ends_at).toLocaleString('zh-CN')}</div>
          ${l.status === 'open' && !l.highest_bidder ? `<div class="row" style="margin-top:6px;"><button class="ghost small" onclick="aucCancel(${l.id})">下架（资产退回仓库）</button></div>` : ''}</div>`).join('') || '<div class="empty-tip">还没有挂牌，去仓库挂一件吧</div>';
      } else {
        body.innerHTML = aucTabs() + (r.my_bids || []).map(b => `<div class="board-item"><b>${esc(b.icon)} ${esc(b.name)}</b><div class="b-meta">我的出价 ${Y(b.amount_cents)} · 当前最高 ${Y(b.current_bid_cents)} · ${b.listing_status === 'open' ? '进行中（截止 ' + new Date(b.ends_at).toLocaleString('zh-CN') + '）' : b.listing_status === 'sold' ? '已结束' : '已结束'}</div></div>`).join('') || '<div class="empty-tip">还没有参与过竞拍</div>';
      }
    }
  }
  function aucCard(l) {
    const left = Math.max(0, l.ends_at - Date.now());
    const lh = Math.floor(left / 3600000), lm = Math.floor(left % 3600000 / 60000);
    return `<div class="board-item" style="margin:0;cursor:pointer;" onclick="aucDetail(${l.id})">
      ${l.media_url ? (l.media_type === 'video' ? `<video src="${esc(l.media_url)}" muted playsinline preload="metadata" class="auc-card-media"></video>` : `<img src="${esc(l.media_url)}" class="auc-card-media">`) : `<div class="auc-card-media" style="display:flex;align-items:center;justify-content:center;font-size:52px;">${esc(l.icon)}</div>`}
      <div style="margin-top:6px;"><b>${esc(l.name)}</b> ${l.is_mine ? '<span class="fb-chip">我的</span>' : ''}</div>
      <div class="auc-price">${l.mode === 'auction' ? (l.current_bid_cents ? '当前 ' + Y(l.current_bid_cents) : '起拍 ' + Y(l.start_price_cents)) : Y(l.start_price_cents)}</div>
      <div class="b-meta">${l.mode === 'auction' ? `竞拍 · ${l.bid_count} 次出价` : '一口价'} · 剩 ${lh}时${lm}分 · ${esc(l.seller_name)}</div>
    </div>`;
  }
  window.aucDetail = async (id) => {
    const r = await api('/api/f35/listings/' + id).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    const l = r.listing;
    const price = l.mode === 'auction' ? Math.max(l.current_bid_cents + 100, l.start_price_cents) : l.start_price_cents;
    openModal(`<h3>${esc(l.icon)} ${esc(l.name)}</h3>
      ${l.media_url ? (l.media_type === 'video' ? `<video src="${esc(l.media_url)}" controls playsinline style="width:100%;border-radius:12px;background:#000;"></video>` : `<img src="${esc(l.media_url)}" style="width:100%;border-radius:12px;">`) : ''}
      <div class="b-meta" style="margin-top:6px;">卖家 ${esc(l.seller_name)} · ${l.mode === 'auction' ? '竞拍' : '一口价'} · 截止 ${new Date(l.ends_at).toLocaleString('zh-CN')} · 成交按全站统一税率收税（默认 20%，从卖家所得扣，税前/税额/税后结算明示）</div>
      <div style="font-size:20px;margin:8px 0;" class="auc-price">${l.mode === 'auction' ? (l.current_bid_cents ? '当前价 ' + Y(l.current_bid_cents) : '起拍价 ' + Y(l.start_price_cents)) : '一口价 ' + Y(l.start_price_cents)}</div>
      ${(r.bids || []).length ? `<div class="group-head">出价记录</div>${r.bids.map(b => `<div class="b-meta">${esc(b.username)} · ${Y(b.amount_cents)} · ${new Date(b.created_at).toLocaleString('zh-CN')}</div>`).join('')}` : ''}
      ${l.status !== 'open' ? '<div class="empty-tip">该挂牌已结束</div>' : l.is_mine ? '<div class="empty-tip">这是你自己的挂牌（不能自买自卖）</div>' : `
      <div class="field"><label>${l.mode === 'auction' ? '出价（元，至少 ' + Y(price) + '，出价即托管扣款，被超价自动退回）' : '确认购买'}</label>${l.mode === 'auction' ? `<input id="aucBidAmt" type="number" step="0.01" value="${(price / 100).toFixed(2)}">` : ''}</div>
      <div class="field"><label>支付密码（6 位）</label><input id="aucPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••"></div>
      <div class="row"><button class="primary grow" data-xcarg1="${esc(l.mode)}" onclick="aucAct(${l.id},this.dataset.xcarg1)">${l.mode === 'auction' ? '🔨 出价' : '立即购买'}</button></div>`}`);
    bindPinField($('aucPin'));
  };
  window.aucAct = async (id, mode) => {
    const pin = ($('aucPin') || {}).value || '';
    if (!/^\d{6}$/.test(pin)) return toast('请输入 6 位支付密码');
    let body = { pay_password: pin };
    if (mode === 'auction') {
      const amt = Math.round(Number(($('aucBidAmt') || {}).value || 0) * 100);
      if (!amt) return toast('请输入出价');
      body.amount_cents = amt;
    }
    const r = await api('/api/f35/listings/' + id + (mode === 'auction' ? '/bid' : '/buy'), { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    toast(mode === 'auction' ? '🔨 出价成功（已托管）' : '🎉 购买成功，资产已进你的仓库');
    closeModal(); renderAuction();
  };
  window.aucCancel = async (id) => {
    if (!await uiConfirm('下架这件挂牌？资产会退回仓库')) return;
    const r = await api('/api/f35/listings/' + id + '/cancel', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已下架，资产退回仓库'); renderAuction(); }
  };
  const SELL = { kind: '', ref: '', media: null };
  window.aucSellForm = (kind, ref, name, maxQty) => {
    SELL.kind = kind; SELL.ref = ref; SELL.media = null;
    openModal(`<h3>🏷 挂牌出售 · ${esc(name)}</h3>
      <div class="b-meta">挂牌后资产会被托管（从仓库扣下），成交/流拍后按规则结算或退回。成交按全站统一税率收税（默认 <b>20%</b>，从你的所得里扣，买家不多付）。</div>
      ${kind === 'svip_days' ? '<div class="field"><label>出售天数（1–10 天，单次上限 10 天）</label><input id="sellDays" type="number" min="1" max="10" value="3"></div>' : ''}
      ${kind === 'item' ? `<div class="field"><label>数量（最多 ${maxQty}）</label><input id="sellQty" type="number" min="1" max="${maxQty}" value="1"></div>` : ''}
      <div class="field"><label>卖法</label><select id="sellMode"><option value="fixed">一口价</option><option value="auction">竞拍</option></select></div>
      <div class="field"><label>价格（元，一口价=售价 / 竞拍=起拍价）</label><input id="sellPrice" type="number" step="0.01" min="1" placeholder="如 66.00"></div>
      <div class="field"><label>挂牌时长（小时，1–168）</label><input id="sellHours" type="number" min="1" max="168" value="24"></div>
      <div class="row" style="gap:6px;"><button class="ghost small" onclick="aucSellMedia('image')">🖼 展示图</button><button class="ghost small" onclick="aucSellMedia('video')">🎬 展示视频</button><span id="sellMediaTip" class="b-meta">可传图片/视频展示（选填）</span></div>
      <div class="field"><label>支付密码（6 位）</label><input id="sellPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••"></div>
      <div class="row"><button class="primary grow" onclick="aucSellSubmit()">确认挂牌</button></div>`);
    bindPinField($('sellPin'));
  };
  window.aucSellMedia = async (kind) => {
    try {
      const up = await pickFile35(kind, kind === 'video' ? 'video/*' : 'image/*');
      if (up && up.url) { SELL.media = { url: up.url, type: kind }; const t = $('sellMediaTip'); if (t) t.textContent = '已添加' + (kind === 'video' ? '视频' : '图片') + '展示 ✓'; }
    } catch (e) { toast('上传失败：' + e.message); }
  };
  window.aucSellSubmit = async () => {
    const pin = ($('sellPin') || {}).value || '';
    if (!/^\d{6}$/.test(pin)) return toast('请输入 6 位支付密码');
    const price = Math.round(Number(($('sellPrice') || {}).value || 0) * 100);
    if (price < 100) return toast('价格至少 ¥1');
    const body = {
      kind: SELL.kind, ref_key: SELL.ref, mode: $('sellMode').value, start_price_cents: price,
      hours: Number(($('sellHours') || {}).value || 24), pay_password: pin,
      qty: SELL.kind === 'item' ? Number(($('sellQty') || {}).value || 1) : 1,
      days: SELL.kind === 'svip_days' ? Number(($('sellDays') || {}).value || 0) : 0,
      media_url: SELL.media ? SELL.media.url : '', media_type: SELL.media ? SELL.media.type : '',
    };
    const r = await api('/api/f35/listings', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    toast('🏷 挂牌成功');
    closeModal(); AUC.tab = 'mine'; renderAuction();
  };

  /* ================= 入口注入：发现页 + 我的页 =================
     (38·AF) 只注入一次：脚本求值时同步执行，旧 1.6s 轮询在页面出现后才把新 .wx-group 插到
     首个 .wx-group 之前，顶开下方内容造成跳版。 */
  (function injectEntries35() {
    const disc = $('pageWxdiscover');
    if (disc && !$('entryFb35')) {
      const g = disc.querySelector('.wx-group');
      if (g) {
        const wrap = document.createElement('div'); wrap.className = 'wx-group';
        const mk = (id, bg, ic, label, fn) => { const d = document.createElement('div'); d.className = 'wx-entry'; d.id = id; d.innerHTML = `<span class="wx-ico">${({'💌': ic20('envelope', 19), '🏮': ic20('flame', 19)})[ic] || ic}</span>${label}<i>›</i>`; d.onclick = fn; return d; };
        wrap.appendChild(mk('entryFb35', '#0ea5e9', '💌', '意见反馈中心', () => openFeedbackCenter()));
        /* 拍卖行去重：发现页静态行已有唯一入口，不再注入第二行（旧版拍品在拍卖行页内子入口） */
        if (g.parentNode) g.parentNode.insertBefore(wrap, g); else disc.appendChild(wrap); /* (v1.14.3) 同 f28：按真实父节点插入，防 NotFoundError 拖垮 bundle */
      }
    }
    const mePage = document.querySelector('#pageSettings .set-group');
    if (mePage && !$('entryFb35me')) {
      const mk = (id, bg, ic, label, fn) => { const d = document.createElement('div'); d.className = 'wx-entry2'; d.id = id; d.innerHTML = `<span class="wx-ico">${({'💌': ic20('envelope', 19), '🏮': ic20('flame', 19)})[ic] || ic}</span>${label}<span class="wx-arr">›</span>`; d.onclick = fn; return d; };
      mePage.appendChild(mk('entryFb35me', '#0ea5e9', '💌', '意见反馈中心', () => openFeedbackCenter()));
      /* 拍卖行去重：我的页静态「拍卖行 / 仓库」为唯一入口 */
    }
  })();

  /* ================= 工具箱分类重排（只重排，不增删） ================= */
  const TOOL_GROUPS = [
    ['💬 聊天社交', ['文件传输助手', '扫码加好友', '小聊助手', '本周回忆', '可能认识的人', '聊天摘要', '图片智能整理', '附近的人']],
    ['⏱ 效率工具', ['提醒', '计算器', '二维码生成', '番茄钟', '帮我决定', '导出我的数据']],
    ['🎉 娱乐生活', ['直播间', '点券', '推荐视频', '位置签到', '我的足迹', '签到榜', '常用地点']],
    ['⚙️ 系统与账号', ['开启离线推送', '商家入驻', '关怀模式', '意见反馈']],
  ];
  const _openTools35 = window.openTools;
  if (typeof _openTools35 === 'function') {
    window.openTools = function () {
      _openTools35();
      const box = $('modalBox'); if (!box) return;
      const btns = [...box.querySelectorAll('button')].filter(b => !b.closest('.m-row'));
      if (btns.length < 3) return;
      const used = new Set();
      const groups = TOOL_GROUPS.map(([title, keys]) => {
        const items = [];
        for (const b of btns) {
          if (used.has(b)) continue;
          if (keys.some(k => b.textContent.includes(k))) { items.push(b); used.add(b); }
        }
        return { title, items };
      });
      const rest = btns.filter(b => !used.has(b));
      if (rest.length) groups.push({ title: '🧰 其他', items: rest });
      const frag = document.createDocumentFragment();
      const h = document.createElement('h3'); h.textContent = '🧰 工具箱'; frag.appendChild(h);
      for (const g of groups) {
        if (!g.items.length) continue;
        const sec = document.createElement('div'); sec.className = 'tools-group';
        sec.innerHTML = `<div class="tools-group-t">${esc(g.title)}</div>`;
        const grid = document.createElement('div'); grid.className = 'tools-grid';
        g.items.forEach(b => { b.classList.remove('ghost'); grid.appendChild(b); });
        sec.appendChild(grid); frag.appendChild(sec);
      }
      const closeRow = box.querySelector('.m-row');
      box.innerHTML = '';
      box.appendChild(frag);
      if (closeRow) box.appendChild(closeRow);
    };
  }
})();
