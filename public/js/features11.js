/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 赚钱中心 + 金融中心 + 生活服务（直播/外卖团购/音乐/地图/资讯/交友） */
(function () {
  const Y = c => '¥' + (c / 100).toFixed(2);
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('💰 赚钱中心', openEarnF11);
    add('🏦 金融中心', openFinF11);
    add('🎬 直播', () => { closeModal(); if (typeof window.openLiveList27 === 'function') openLiveList27(); else openLiveF11(); });
    add('🍜 外卖团购', openFoodF11);
    add('🎵 音乐', openMusicF11);
    add('🗺 地图', openMapF11);
    add('📰 资讯', openNewsF11);
    add('💞 交友广场', openDatingF11);
  };
  /* ---------- 赚钱中心（重做） ----------
     旧版顶部把 10 种方式挤成一行长文案，在玻璃弹窗里与标题层叠印成乱码（用户截图实测）。
     新版：紫蓝头卡（标题/说明分行）+ 入口宫格 + 任务行（名称/说明/进度条/领取钮三类按钮规范）；
     领取成功原地把该行按钮翻成「已领取」，不重开弹窗。 */
  window.openEarnF11 = async () => {
    openModal(`<h3>赚钱中心</h3><div id="earnBody"><div class="empty-tip">加载中…</div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    renderEarnBodyF11();
  };
  window.renderEarnBodyF11 = async () => {
    const box = $('earnBody'); if (!box) return;
    const d = await api('/api/f9/earn').catch(() => null); if (!d) { box.innerHTML = '<div class="empty-tip">加载失败，关掉重开试试</div>'; return; }
    const doneN = d.tasks.filter(t => t.claimed).length;
    box.innerHTML = `
      <div class="earn-head"><div class="eh-t">做任务，赚零钱</div><div class="eh-s">奖励直接打进钱包余额 · 今日已完成 ${doneN}/${d.tasks.length} 个任务 · 每天 0 点刷新</div></div>
      <div class="earn-methods">
        <button class="earn-m" onclick="openJobsF11()">任务市场</button>
        <button class="earn-m" onclick="openIdleF11()">二手闲置</button>
        <button class="earn-m" onclick="openCrowdF11()">众筹</button>
        <button class="earn-m" onclick="typeof openAuction35==='function'?openAuction35():openAuctionF11()">拍卖行</button>
      </div>
      ${d.tasks.map(t => `<div class="earn-task"><div class="et-main"><div class="et-name">${esc(t.name)}</div><div class="et-desc">${esc(t.desc)} · 进度 ${t.progress}/${t.need}</div>
        <div class="prog"><i style="width:${t.need ? Math.min(100, Math.round(t.progress / t.need * 100)) : 0}%"></i></div></div>
      ${t.claimed ? '<span class="et-done">' + ic20('check', 12) + ' 已领取</span>' : t.key === 'quiz' ? `<button class="primary small" onclick="openQuizF11()">去答题 +${Y(t.reward)}</button>` : t.key === 'ad' ? `<button class="primary small" onclick="openAdF11()">看广告 +${Y(t.reward)}</button>` : `<button class="primary small" ${t.progress >= t.need ? '' : 'disabled'} data-xcarg1="${esc(t.key)}" onclick="claimTaskF11(this.dataset.xcarg1, this)">领 ${Y(t.reward)}</button>`}</div>`).join('')}`;
  };
  window.claimTaskF11 = async (key, btn) => {
    const r = await api('/api/f9/earn/claim', { method: 'POST', body: { task_key: key } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) {
      toast('💰 +' + Y(r.reward_cents));
      if (btn) { const s = document.createElement('span'); s.className = 'et-done'; s.innerHTML = ic20('check', 12) + ' 已领取'; btn.replaceWith(s); }
    }
  };
  window.openQuizF11 = async () => {
    const qs = await api('/api/f9/quiz').catch(() => null); if (!qs) return;
    openModal(`<h3>🧠 答题赚钱（全对 +¥0.60）</h3>
      ${qs.map((q, i) => `<div class="board-item"><b>${i + 1}. ${esc(q.q)}</b>${q.opts.map((o, j) => `<label style="display:block; margin-top:4px;"><input type="radio" name="qz${i}" value="${j}" style="width:auto;"> ${esc(o)}</label>`).join('')}</div>`).join('')}
      <div class="row"><button class="primary" id="qzGo">提交答案</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('qzGo').onclick = async () => {
      const answers = qs.map((_, i) => { const el = document.querySelector(`input[name="qz${i}"]:checked`); return el ? Number(el.value) : -1; });
      const r = await api('/api/f9/quiz', { method: 'POST', body: { answers } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast(r.reward_cents ? `🎉 全对！+${Y(r.reward_cents)}` : `答对 ${r.right}/3 题，全对才有奖，再接再厉`); openEarnF11(); }
    };
  };
  window.openAdF11 = async () => {
    const start = await api('/api/f9/earn/ad-start', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!start) return;
    let sec = 5;
    openModal(`<h3>📺 广告</h3><div class="board-item" style="text-align:center; padding:26px;"><div style="font-size:34px;">🎁</div><b>小聊商城大促：SVIP 一日卡只要 ¥10！</b><div class="b-meta" id="adCount">还剩 ${sec} 秒</div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">跳过（无奖励）</button></div>`);
    const iv = setInterval(async () => {
      sec--;
      const el = $('adCount');
      if (!el) { clearInterval(iv); return; }
      el.textContent = sec > 0 ? '还剩 ' + sec + ' 秒' : '✅ 已看完';
      if (sec <= 0) {
        clearInterval(iv);
        const r = await api('/api/f9/earn/ad-done', { method: 'POST', body: { token: start.token } }).catch(e => { toast(uiErrText38(e)); return null; });
        if (r) { toast('💰 广告奖励 +' + Y(r.reward_cents)); openEarnF11(); }
      }
    }, 1000);
  };
  window.openJobsF11 = async () => {
    const list = await api('/api/f9/jobs').catch(() => []);
    openModal(`<h3>🧑‍🔧 任务市场（赏金托管，确认完成才放款）</h3>
      ${(list || []).map(j => `<div class="board-item"><b>${esc(j.title)}</b> · 赏金 ${Y(j.reward_cents)}<div class="b-meta">${esc(j.detail || '')} · 发布人 ${esc(j.publisher_name || '')} · ${j.status}</div>
      ${j.status === 'open' && !j.mine ? `<button class="ghost small" onclick="takeJobF11(${j.id})">接单</button>` : ''}${j.status === 'taken' && j.mine ? `<button class="ghost small" onclick="confirmJobF11(${j.id})">确认完成放款</button>` : ''}${j.status === 'taken' && j.is_taker ? '<span class="b-meta">你已接单，做完等发布人确认</span>' : ''}${(j.status === 'open' || j.status === 'taken') && j.mine ? `<button class="ghost small" onclick="cancelJobF11(${j.id})">取消退托管</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无任务</div>'}
      <div class="field"><label>发布任务：标题 / 赏金（元）</label><input id="jbTitle"><input id="jbAmt" type="number"></div>
      <div class="field"><label>支付密码</label><input id="jbPw" type="password" maxlength="6"></div>
      <div class="row"><button class="primary" id="jbGo">发布（赏金先托管）</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    bindPinField($('jbPw'), '发布任务 · 支付密码');
    $('jbGo').onclick = async () => {
      const r = await api('/api/f9/jobs', { method: 'POST', body: { title: $('jbTitle').value, reward_cents: Math.round(Number($('jbAmt').value) * 100), pay_password: $('jbPw').value } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('📌 任务已发布'); openJobsF11(); }
    };
  };
  window.takeJobF11 = async (id) => { const r = await api('/api/f9/jobs/' + id + '/take', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('✅ 已接单，做完让发布人确认'); openJobsF11(); } };
  window.cancelJobF11 = async (id) => { if (!(await window.confirm('取消这个任务？托管赏金全额退回你的钱包。'))) return; const r = await api('/api/f9/jobs/' + id + '/cancel', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('已取消，托管赏金已退回'); openJobsF11(); } };
  window.confirmJobF11 = async (id) => { const r = await api('/api/f9/jobs/' + id + '/confirm', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('💰 赏金已放款'); openJobsF11(); } };
  /* ---------- 二手闲置市场（闲鱼式重做）：整页层 + 双列瀑布流 + 下滑加载 + 搜索 + 详情（图/视频）+ 发布带媒体 + 仓库一键转闲置 ---------- */
  const IDLE = { offset: 0, hasMore: true, loading: false, q: '', tab: 'market' };
  function idleCardHtml(i) {
    const m = (i.media || [])[0];
    const media = m ? (m.type === 'video'
      ? `<video class="idle-media" src="${esc(m.url)}" muted preload="metadata"></video>`
      : `<img class="idle-media" src="${esc(m.url)}" loading="lazy" alt="">`)
      : '<div class="idle-media ph">📦</div>';
    return `<div class="idle-card" onclick="idleDetailF11(${i.id})">${media}<div class="idle-info">
      <div class="idle-name">${esc(i.name)}</div><div class="idle-price">${Y(i.price_cents)}</div>
      <div class="idle-seller"><img src="${avatarUrl(i.seller_avatar, i.seller_name)}" alt=""><span>${esc(i.seller_name || '')}</span></div></div></div>`;
  }
  function ensureIdleLayer() {
    if ($('idleLayer')) return;
    const d = document.createElement('div');
    d.id = 'idleLayer'; d.className = 'lz-layer hidden';
    d.innerHTML = `
      <div class="lz-head"><div class="lz-title"><button class="lz-back" onclick="closeIdleF11()">‹</button>二手闲置 <span class="lz-sub">好物循环 · 钱货两清</span><button class="lz-x" title="关闭" onclick="closeIdleF11()">✕</button></div>
        <div style="display:flex; gap:8px; align-items:center; padding:8px 12px 4px;">
          <div class="wx-search" style="flex:1;"><span class="ic-search"></span><input id="idleQ" placeholder="搜闲置好物" autocomplete="off"></div>
          <button class="primary small" onclick="idlePublishF11()">＋ 发布</button>
        </div>
        <div style="display:flex; gap:8px; padding:6px 12px 8px;">
          <button class="chip ${IDLE.tab === 'market' ? 'on' : ''}" id="idleTabMarket" onclick="idleTabF11('market')">逛市场</button>
          <button class="chip" id="idleTabMine" onclick="idleTabF11('mine')">我的闲置</button>
        </div>
      </div>
      <div class="lz-body" id="idleBody" style="padding:10px 12px;">
        <div class="idle-grid" id="idleGrid"></div>
        <div id="idleMore" class="empty-tip" style="display:none;">加载中…</div>
      </div>`;
    document.body.appendChild(d);
    $('idleQ').addEventListener('keydown', e => { if (e.key === 'Enter') { IDLE.q = $('idleQ').value.trim(); loadIdleF11(true); } });
    $('idleBody').addEventListener('scroll', () => {
      const b = $('idleBody');
      if (IDLE.tab === 'market' && b.scrollTop + b.clientHeight > b.scrollHeight - 320) loadIdleF11(false);
    }, { passive: true });
  }
  window.closeIdleF11 = () => { const l = $('idleLayer'); if (l) l.classList.add('hidden'); };
  window.openIdleF11 = async () => {
    closeModal();
    ensureIdleLayer();
    $('idleLayer').classList.remove('hidden');
    if (IDLE.tab === 'market') loadIdleF11(true); else renderIdleMineF11();
  };
  window.idleTabF11 = (tab) => {
    IDLE.tab = tab;
    $('idleTabMarket').classList.toggle('on', tab === 'market');
    $('idleTabMine').classList.toggle('on', tab === 'mine');
    if (tab === 'market') loadIdleF11(true); else renderIdleMineF11();
  };
  window.loadIdleF11 = async (reset) => {
    if (IDLE.loading) return;
    if (reset) { IDLE.offset = 0; IDLE.hasMore = true; $('idleGrid').innerHTML = ''; }
    if (!IDLE.hasMore) return;
    IDLE.loading = true;
    const more = $('idleMore'); if (more) more.style.display = '';
    const d = await api('/api/f9/idle?offset=' + IDLE.offset + '&limit=20' + (IDLE.q ? '&q=' + encodeURIComponent(IDLE.q) : '')).catch(() => null);
    IDLE.loading = false;
    if (more) more.style.display = 'none';
    if (!d) return;
    IDLE.offset += (d.list || []).length;
    IDLE.hasMore = !!d.has_more;
    const grid = $('idleGrid');
    if (grid) {
      grid.insertAdjacentHTML('beforeend', (d.list || []).map(idleCardHtml).join(''));
      if (!grid.children.length) grid.innerHTML = '<div class="empty-tip" style="grid-column:1/-1;">暂无在售好物，点右上角「＋ 发布」挂一件吧</div>';
    }
  };
  window.renderIdleMineF11 = async () => {
    const grid = $('idleGrid'); if (!grid) return;
    grid.innerHTML = '<div class="empty-tip" style="grid-column:1/-1;">加载中…</div>';
    const d = await api('/api/f9/idle/mine').catch(() => null);
    if (!d) { grid.innerHTML = '<div class="empty-tip" style="grid-column:1/-1;">加载失败</div>'; return; }
    const row = (i, tag) => `<div class="idle-card" onclick="idleDetailF11(${i.id})">${(i.media && i.media[0]) ? `<img class="idle-media" src="${esc(i.media[0].url)}" loading="lazy" alt="">` : '<div class="idle-media ph">📦</div>'}<div class="idle-info"><div class="idle-name">${esc(i.name)}</div><div class="idle-price">${Y(i.price_cents)}</div><div class="idle-seller"><span>${tag}</span></div></div></div>`;
    grid.innerHTML =
      '<div class="t-h2" style="grid-column:1/-1;">我发布的</div>' + ((d.selling || []).map(i => row(i, i.status === 'on' ? '在售中' : i.status === 'sold' ? '已售出' : '已下架')).join('') || '<div class="empty-tip" style="grid-column:1/-1;">还没有发布过闲置</div>') +
      '<div class="t-h2" style="grid-column:1/-1; margin-top:6px;">我买到的</div>' + ((d.bought || []).map(i => row(i, '卖家 ' + (i.seller_name || ''))).join('') || '<div class="empty-tip" style="grid-column:1/-1;">还没有买到闲置</div>');
  };
  window.idleDetailF11 = async (id) => {
    const it = await api('/api/f9/idle/' + id).catch(e => { toast(uiErrText38(e)); return null; });
    if (!it) return;
    const mediaHtml = (it.media || []).map(m => m.type === 'video'
      ? `<video class="idle-detail-media" src="${esc(m.url)}" controls preload="metadata" style="margin-bottom:8px;"></video>`
      : `<img class="idle-detail-media" src="${esc(m.url)}" alt="" style="margin-bottom:8px;">`).join('');
    openModal(`<h3>${esc(it.name)}</h3>
      ${mediaHtml || '<div class="idle-media ph" style="border-radius:12px; margin-bottom:8px;">📦</div>'}
      <div style="font-size:22px; font-weight:800; color:#e11d48;">${Y(it.price_cents)}</div>
      <div class="b-meta" style="margin:4px 0;">卖家 ${esc(it.seller_name || '')} · 分类 ${esc(it.category || '其他')} · ${it.status === 'on' ? '在售中' : it.status === 'sold' ? '已售出' : '已下架'}</div>
      <div class="t-body" style="white-space:pre-wrap;">${esc(it.desc || '卖家没写描述，看图说话～')}</div>
      ${it.status === 'on' ? (it.mine
        ? `<div class="row" style="margin-top:12px;"><button class="ghost" style="flex:1;" onclick="idleDelistF11(${it.id})">下架${it.src_ref ? '（退回仓库）' : ''}</button></div>`
        : `<div class="row" style="margin-top:12px;"><button class="primary" style="flex:1;" onclick="buyIdleF11(${it.id}, ${it.price_cents})">立即购买</button></div>`) : ''}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.idleDelistF11 = async (id) => {
    const r = await api('/api/f9/idle/' + id + '/delist', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.returned ? '已下架，物品退回仓库' : '已下架'); closeModal(); if (IDLE.tab === 'mine') renderIdleMineF11(); else loadIdleF11(true); }
  };
  window.buyIdleF11 = async (id, cents) => {
    const pw = await pinPadAsk({ title: '购买闲置', sub: '确认购买 · ' + Y(cents) }); if (pw === null) return;
    const r = await api('/api/f9/idle/' + id + '/buy', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('✅ 成交！钱已打给卖家'); closeModal(); if (IDLE.tab === 'mine') renderIdleMineF11(); else loadIdleF11(true); }
  };
  window.idlePublishF11 = async () => {
    const wh = await api('/api/f35/warehouse').catch(() => null);
    const whItems = (wh && wh.items || []).filter(x => x.qty > 0);
    openModal(`<h3>发布闲置</h3>
      <div class="field"><label>商品名称</label><input id="ipName" placeholder="如：九成新耳机"></div>
      <div class="field"><label>价格（元）</label><input id="ipPrice" type="number" placeholder="0.00"></div>
      <div class="field"><label>分类</label><select id="ipCat"><option>数码</option><option>服饰</option><option>家居</option><option>图书</option><option>玩具</option><option>其他</option></select></div>
      <div class="field"><label>描述</label><input id="ipDesc" placeholder="成色、来源、出手原因…"></div>
      <div class="field"><label>图片 / 视频（最多 6 个）</label><input id="ipMedia" type="file" accept="image/*,video/*" multiple></div>
      <div class="row"><button class="primary" id="ipGo" style="flex:1;">上架出售</button></div>
      ${whItems.length ? `<div class="svip-sec-t">从仓库一键转闲置</div>` + whItems.map(x => `<div class="svip-row"><div class="sr-main"><div class="sr-name">${esc(x.name)}</div><div class="sr-desc">${esc(x.category || '')} · 仓库有 ${x.qty} 件</div></div><button class="ghost small" data-xcarg1="${esc(x.ref_key)}" data-xcarg2="${esc(x.name)}" onclick="idleFromWhF11(this.dataset.xcarg1, this.dataset.xcarg2)">转闲置</button></div>`).join('') : ''}
      <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button></div>`);
    $('ipGo').onclick = async () => {
      const name = $('ipName').value.trim(); if (!name) return toast('先给商品起个名字');
      const price = Math.round(Number($('ipPrice').value) * 100); if (!(price >= 1)) return toast('价格至少 ¥0.01');
      const media = [];
      const files = [...($('ipMedia').files || [])].slice(0, 6);
      for (const f of files) {
        try { const d = await upload(f.type.startsWith('video') ? 'video' : 'image', f); media.push({ url: d.url, type: f.type.startsWith('video') ? 'video' : 'image' }); }
        catch (e) { toast('有个文件没传上去：' + e.message); }
      }
      const r = await api('/api/f9/idle', { method: 'POST', body: { name, price_cents: price, desc: $('ipDesc').value, category: $('ipCat').value, media } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('📦 已上架'); closeModal(); IDLE.tab = 'market'; const tm = $('idleTabMarket'), tn = $('idleTabMine'); if (tm) tm.classList.add('on'); if (tn) tn.classList.remove('on'); loadIdleF11(true); }
    };
  };
  window.idleFromWhF11 = async (refKey, name) => {
    const yuan = await uiPrompt('「' + name + '」卖多少钱（元）？仓库物品将托管到闲置市场，下架可退回仓库'); if (!yuan) return;
    const r = await api('/api/f9/idle/from-warehouse', { method: 'POST', body: { item_id: refKey, price_cents: Math.round(Number(yuan) * 100) } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('📦 已从仓库转到闲置市场'); closeModal(); loadIdleF11(true); }
  };
  /* ---------- 金融中心 ---------- */
  window.openFinF11 = async () => {
    openModal('<h3>🏦 金融中心</h3><div class="empty-tip">正在打开…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    const led = await api('/api/f9/ledger').catch(() => null);
    /* round15：20 种玩法全部做成真按钮（旧版只有 6 个按钮、其余是纯文字罗列点不进去） */
    const B = (label, fn) => `<button class="ghost" onclick="${fn}">${label}</button>`;
    openModal(`<h3>🏦 金融中心（28 种玩法）</h3>
      ${led ? `<div class="board-item">📒 我的记账本：本月收入 ${Y(led.month_in)} · 支出 ${Y(led.month_out)}<div class="b-meta">${led.rows.slice(0, 3).map(r => `${r.kind === 'income' ? '收' : '支'} ${Y(r.amount_cents)} ${esc(r.category)} ${esc(r.note)}`).join('；')}</div></div>` : ''}
      <div class="row" style="flex-wrap:wrap;">
        ${B('💸 钱包转账', 'closeModal(); openWalletFromDiscover()')}
        ${B('🧧 红包', 'closeModal(); if(window.openRpSend32)openRpSend32();else if(document.getElementById(\'btnRedpacket\'))document.getElementById(\'btnRedpacket\').click();else openWalletFromDiscover()')}
        ${B('🐷 存钱罐', 'openJarsF5()')}
        ${B('🌱 零钱理财', 'openFinF5()')}
        ${B('🧾 AA分账', 'openSplitF5()')}
        ${B('🏦 贷款', 'openLoanF5()')}
        ${B('🛡️ 信誉分', 'openCreditF5()')}
        ${B('📝 借条', 'openIouF8()')}
        ${B('🐷 共同存钱罐', 'openSharedJarF8()')}
        ${B('📅 52周挑战', 'openChallengeF8()')}
        ${B('🧾 先享后付', 'openOrdersF7()')}
        ${B('🎡 幸运转盘', 'closeModal(); openWheel()')}
        ${B('📊 炒股', "closeModal(); switchNav('stock')")}
        ${B('🥇 黄金', "closeModal(); switchNav('stock'); setTimeout(() => openStockDetail('GOLD'), 350)")}
        ${B('📒 记账本', 'openLedgerF11()')}
        ${B('📈 定投计划', 'openDingtouF11()')}
        ${B('🤲 众筹', 'openCrowdF11()')}
        ${B('🔨 拍卖行', "typeof openAuction35==='function'?openAuction35():openAuctionF11()")}
        ${B('📦 二手闲置', 'openIdleF11()')}
        ${B('🧑‍🔧 任务市场', 'openJobsF11()')}
        ${B('🏧 存款', 'closeModal(); openDeposit64()')}
        ${B('💹 理财', 'closeModal(); openWealth1186()')}
        ${B('🪙 加密', 'closeModal(); window.openArena1186&&openArena1186()')}
        ${B('💱 外汇', 'closeModal(); window.openFx1187&&openFx1187()')}
        ${B('🏢 股权', 'closeModal(); window.openEquity&&openEquity()')}
        ${B('🧾 税务', 'closeModal(); openTax64()')}
        ${B('🎟️ 彩票', 'closeModal(); openLottery29()')}
        ${B('📉 交易', 'closeModal(); window.openTrade118&&openTrade118()')}
      </div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.openLedgerF11 = async () => {
    const d = await api('/api/f9/ledger').catch(() => null); if (!d) return;
    openModal(`<h3>📒 记账本</h3>
      <div class="board-item">本月收入 ${Y(d.month_in)} · 本月支出 ${Y(d.month_out)}</div>
      ${d.rows.slice(0, 10).map(r => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${r.kind === 'income' ? '🟢 收入' : '🔴 支出'} · ${esc(r.category)} ${esc(r.note)}</span><b>${Y(r.amount_cents)}</b></div>`).join('')}
      <div class="field"><label>类型 / 金额（元） / 分类 / 备注</label>
      <select id="lgKind"><option value="expense">支出</option><option value="income">收入</option></select>
      <input id="lgAmt" type="number"><input id="lgCat" placeholder="餐饮/交通/工资…"><input id="lgNote" placeholder="备注"></div>
      <div class="row"><button class="primary" id="lgGo">记一笔</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('lgGo').onclick = async () => {
      await api('/api/f9/ledger', { method: 'POST', body: { kind: $('lgKind').value, amount_cents: Math.round(Number($('lgAmt').value) * 100), category: $('lgCat').value, note: $('lgNote').value } }).catch(e => toast(uiErrText38(e)));
      openLedgerF11();
    };
  };
  window.openDingtouF11 = async () => {
    const list = await api('/api/f9/dingtou').catch(() => []);
    openModal(`<h3>📈 定投计划（真买入）</h3>
      ${(list || []).map(p => `<div class="board-item">${esc(p.code_key)} · 每期 ${Y(p.amount_cents)} · 每 ${p.period_days || 7} 天 · ${p.active ? '进行中' : '已停用'}<div class="b-meta">累计已投 ${Y(p.invested_cents || 0)} · 持仓 ${p.shares || 0} 股${p.last_run ? ' · 上次 ' + new Date(p.last_run).toLocaleDateString('zh-CN') : ''}</div>
      <button class="ghost small" onclick="toggleDingtouF11(${p.id})">${p.active ? '停用' : '启用'}</button> <button class="ghost small" onclick="delDingtouF11(${p.id})">删除</button></div>`).join('') || '<div class="empty-tip">暂无计划</div>'}
      <div class="field"><label>股票键（如 A:600519）/ 每期金额（元）/ 周期（天）</label><input id="dtKey" value="A:600519"><input id="dtAmt" type="number" value="1000"><input id="dtDays" type="number" value="7" min="1" max="90"></div>
      <div class="row"><button class="primary" id="dtGo">创建并立即买第一期（验支付密码）</button></div>
      <div class="b-meta">创建即按现价买整手进炒股持仓；之后每期打开本页自动执行（余额不足跳过并提醒）。金额须够买一手。</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('dtGo').onclick = async () => {
      const pw = await pinPadAsk({ title: '定投计划 · 支付密码' }); if (pw === null) return;
      const r = await api('/api/f9/dingtou', { method: 'POST', body: { code_key: $('dtKey').value, amount_cents: Math.round(Number($('dtAmt').value) * 100), period_days: Number($('dtDays').value), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('📈 计划已创建，首期已买入 ' + (r.first_shares || 0) + ' 股'); openDingtouF11(); }
    };
  };
  window.toggleDingtouF11 = async (id) => { const r = await api('/api/f9/dingtou/' + id + '/toggle', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) openDingtouF11(); };
  window.delDingtouF11 = async (id) => { if (!(await window.confirm('删除这个定投计划？已买持仓保留在炒股页。'))) return; const r = await api('/api/f9/dingtou/' + id + '/delete', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) openDingtouF11(); };
  window.openCrowdF11 = async () => {
    const list = await api('/api/f9/crowd').catch(() => []);
    const left = ts => { if (!ts) return ''; const ms = ts - Date.now(); if (ms <= 0) return '已到期'; const d = Math.floor(ms / 86400000), h = Math.floor(ms % 86400000 / 3600000); return d > 0 ? `剩 ${d} 天 ${h} 小时` : `剩 ${h} 小时`; };
    openModal(`<h3>🤲 众筹</h3>
      <div class="b-meta">支持款先由平台托管：达标自动结算给发起人，到期未达标逐笔原路退款。</div>
      ${(list || []).map(c => { const pct = c.goal_cents ? Math.min(100, Math.round(c.raised_cents / c.goal_cents * 100)) : 0; return `<div class="board-item" style="cursor:pointer;" onclick="openCrowdDetailF11(${c.id})"><b>${esc(c.title)}</b> <span class="b-meta">${esc(c.status_label || c.status)}${c.deadline_at ? ' · ' + left(c.deadline_at) : ''}</span><div class="b-meta">${esc(c.story || '')}</div>
      <div class="prog" style="margin:6px 0;"><i style="width:${pct}%"></i></div>
      <div>已筹 ${Y(c.raised_cents)} / 目标 ${Y(c.goal_cents)}（${pct}%）· ${c.supporters || 0} 人支持 · 发起人 ${esc(c.creator_name || '')}</div>
      ${c.status === 'open' ? `<button class="ghost small" onclick="event.stopPropagation(); supportCrowdF11(${c.id})">支持一下</button>` : ''}</div>`; }).join('') || '<div class="empty-tip">暂无项目</div>'}
      <div class="field"><label>发起众筹：标题</label><input id="crTitle" placeholder="如：一起给流浪猫买冬粮"></div>
      <div class="field"><label>目标（元） / 期限（天，1–90）</label><input id="crGoal" type="number"><input id="crDays" type="number" value="30"></div>
      <div class="field"><label>说明</label><input id="crStory" placeholder="说说用途和计划"></div>
      <div class="row"><button class="primary" id="crGo">发起</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    if (!$('crGo')) return;
    $('crGo').onclick = async () => {
      const r = await api('/api/f9/crowd', { method: 'POST', body: { title: $('crTitle').value, goal_cents: Math.round(Number($('crGoal').value) * 100), days: Number($('crDays').value) || 30, story: $('crStory').value } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('🤲 已发起，分享给朋友来支持吧'); openCrowdF11(); }
    };
  };
  window.openCrowdDetailF11 = async (id) => {
    const c = await api('/api/f9/crowd/' + id).catch(e => { toast(uiErrText38(e)); return null; }); if (!c) return;
    const pct = c.goal_cents ? Math.min(100, Math.round(c.raised_cents / c.goal_cents * 100)) : 0;
    openModal(`<h3>🤲 ${esc(c.title)}</h3>
      <div class="b-meta">发起人 ${esc(c.creator_name || '')} · ${esc(c.status_label || c.status)}${c.deadline_at ? ' · 截止 ' + new Date(c.deadline_at).toLocaleString('zh-CN') : ''}</div>
      <div style="white-space:pre-wrap; margin:8px 0;">${esc(c.story || '发起人没有写说明')}</div>
      <div class="prog" style="margin:6px 0;"><i style="width:${pct}%"></i></div>
      <div>已筹 ${Y(c.raised_cents)} / 目标 ${Y(c.goal_cents)}（${pct}%）${c.my_cents ? ` · 我已支持 ${Y(c.my_cents)}` : ''}</div>
      <h4 style="margin:12px 0 6px;">支持记录</h4>
      ${(c.contribs || []).map(x => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${esc(x.username || '用户')}${x.refunded ? ' <span class="b-meta">（已退款）</span>' : ''}</span><b>${Y(x.amount_cents)}</b></div>`).join('') || '<div class="empty-tip">还没有人支持，来做第一个</div>'}
      ${c.status === 'open' ? `<div class="row" style="margin-top:10px;"><button class="primary" style="flex:1;" onclick="supportCrowdF11(${c.id})">支持一下</button></div>` : ''}
      <div class="m-row"><button class="ghost" onclick="openCrowdF11()">返回列表</button></div>`);
  };
  window.supportCrowdF11 = async (id) => {
    const amt = await uiPrompt('支持金额（元）'); if (!amt) return;
    const pw = await pinPadAsk({ title: '众筹支持' }); if (pw === null) return;
    const r = await api('/api/f9/crowd/' + id + '/support', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.status === 'success' ? '🎉 已支持，项目达标结算啦！' : '🤲 已支持（托管中）'); openCrowdF11(); }
  };
  window.openAuctionF11 = async () => {
    const list = await api('/api/f9/auction').catch(() => []);
    openModal(`<h3>🔨 拍卖行</h3>
      ${(list || []).map(a => `<div class="board-item"><b>${esc(a.name)}</b> · 当前 ${Y(Math.max(a.top_cents, a.start_cents))}<div class="b-meta">${esc(a.status)} · 结束 ${new Date(a.ends_at).toLocaleString('zh-CN')}</div>
      ${a.status === 'open' ? `<button class="ghost small" onclick="bidF11(${a.id})">出价</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无拍品</div>'}
      <div class="field"><label>上架拍品：名称 / 起拍价（元） / 时长（分钟）</label><input id="auName"><input id="auStart" type="number"><input id="auMin" type="number" value="60"></div>
      <div class="row"><button class="primary" id="auGo">上架</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('auGo').onclick = async () => {
      const r = await api('/api/f9/auction', { method: 'POST', body: { name: $('auName').value, start_cents: Math.round(Number($('auStart').value) * 100), minutes: Number($('auMin').value) } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('🔨 已上架'); openAuctionF11(); }
    };
  };
  window.bidF11 = async (id) => {
    const amt = await uiPrompt('出价（元，要高于当前价）'); if (!amt) return;
    const pw = await pinPadAsk({ title: '出价确认', sub: '输入支付密码确认出价（成交将按此价扣款）' }); if (pw === null) return;
    const r = await api('/api/f9/auction/' + id + '/bid', { method: 'POST', body: { amount_cents: Math.round(Number(amt) * 100), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🔨 出价成功，你是最高价'); openAuctionF11(); }
  };
  /* ---------- 生活服务 ---------- */
  window.openLiveF11 = async () => {
    const list = await api('/api/f10/live').catch(() => []);
    openModal(`<h3>🎬 直播</h3>
      ${(list || []).map(r => `<div class="board-item" style="display:flex; justify-content:space-between;"><span><b>${esc(r.title)}</b><div class="b-meta">主播 ${esc(r.host_name || '')} · 热度 ${r.viewers}</div></span><button class="primary small" data-xcarg1="${esc(r.title)}" onclick="enterLiveF11(${r.id}, this.dataset.xcarg1)">进房</button></div>`).join('') || '<div class="empty-tip">暂无直播，去开一个</div>'}
      <div class="field"><label>开播标题</label><input id="lvTitle" placeholder="如：今晚聊聊炒股心得"></div>
      <div class="row"><button class="primary" id="lvGo">开播</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('lvGo').onclick = async () => {
      const r = await api('/api/f10/live', { method: 'POST', body: { title: $('lvTitle').value } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) enterLiveF11(r.id, $('lvTitle').value);
    };
  };
  window.enterLiveF11 = async (id, title) => {
    openModal(`<h3>🎬 ${esc(title || '直播间')}</h3>
      <div id="lvMsgs" style="height:300px; overflow-y:auto; border:1px solid var(--border); border-radius:10px; padding:8px;"></div>
      <div class="row" style="margin-top:8px;"><input id="lvInput" placeholder="发弹幕…" style="flex:1;"><button class="primary" id="lvSend">发送</button>
      <button class="ghost" onclick="closeLiveF11(${id})">结束/离开</button></div>`);
    let last = 0;
    const pull = async () => {
      const box = $('lvMsgs'); if (!box) { clearInterval(window._lvIv); return; }
      const msgs = await api('/api/f10/live/' + id + '/msgs?after=' + last).catch(() => []);
      (msgs || []).forEach(m => { last = Math.max(last, m.id); box.innerHTML += `<div><b>${esc(m.username)}</b>：${esc(m.content)}</div>`; });
      box.scrollTop = box.scrollHeight;
    };
    pull();
    window._lvIv = setInterval(pull, 2000);
    $('lvSend').onclick = async () => {
      const v = $('lvInput').value; if (!v) return;
      $('lvInput').value = '';
      await api('/api/f10/live/' + id + '/msgs', { method: 'POST', body: { content: v } }).catch(e => toast(uiErrText38(e)));
      pull();
    };
  };
  window.closeLiveF11 = async (id) => {
    clearInterval(window._lvIv);
    await api('/api/f10/live/' + id + '/close', { method: 'POST', body: {} }).catch(() => {});
    closeModal();
  };
  window.openFoodF11 = async () => {
    const shops = await api('/api/f10/food').catch(() => []);
    const orders = await api('/api/f10/food/orders').catch(() => []);
    openModal(`<h3>🍜 外卖 · 团购（团购立减 10% 返还）</h3>
      ${(shops || []).map(s => `<div class="board-item"><b>${esc(s.name)}</b> <span class="b-meta">${esc(s.kind)}</span>${s.items.map((it, j) => `<div style="display:flex; justify-content:space-between; margin-top:4px;"><span>${esc(it.name)}</span><button class="ghost small" onclick="orderFoodF11(${s.id}, ${j}, ${it.price_cents})">${Y(it.price_cents)} 下单</button></div>`).join('')}</div>`).join('')}
      <h4>我的订单</h4>${(orders || []).map(o => `<div class="board-item">${esc(o.shop)} · ${esc(o.items)} · ${Y(o.total_cents)} · ${esc(o.status)}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.orderFoodF11 = async (shop, idx, cents) => {
    const pw = await pinPadAsk({ title: '外卖下单', sub: '确认下单 · ' + Y(cents) }); if (pw === null) return;
    const r = await api('/api/f10/food/order', { method: 'POST', body: { shop_id: shop, item_idx: idx, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(`🛵 下单成功，预计 ${r.eta_min} 分钟送达`); openFoodF11(); }
  };
  /* 旧 SoundHelix 示例曲库已清理：音乐统一走 features32/music113 真曲库（本函数会被其覆盖）；
     覆盖未就绪时只提示加载中，不再展示示例歌曲冒充曲库。 */
  window.openMusicF11 = () => { toast('音乐加载中，稍后再试'); };
  window.openMapF11 = () => {
    openModal(`<h3>🗺 地图</h3>
      <div class="row"><input id="mapQ" placeholder="搜地点，如：北京 天安门" style="flex:1;"><button class="primary" onclick="searchMapF11()">搜索</button></div>
      <iframe id="mapFrame" src="https://www.openstreetmap.org/export/embed.html?bbox=116.3%2C39.85%2C116.5%2C39.95&layer=mapnik" style="width:100%; height:340px; border:1px solid var(--border); border-radius:10px; margin-top:8px;"></iframe>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.searchMapF11 = async () => {
    const q = $('mapQ').value; if (!q) return;
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q));
      const d = await r.json();
      if (d && d[0]) {
        const lat = Number(d[0].lat), lon = Number(d[0].lon), dlt = 0.05;
        $('mapFrame').src = `https://www.openstreetmap.org/export/embed.html?bbox=${lon - dlt}%2C${lat - dlt}%2C${lon + dlt}%2C${lat + dlt}&layer=mapnik&marker=${lat}%2C${lon}`;
      } else toast('没找到这个地点');
    } catch { toast('地图搜索暂时不可用'); }
  };
  window.openNewsF11 = async () => {
    const list = await api('/api/f10/news').catch(() => []);
    openModal(`<h3>📰 今日资讯</h3>
      ${(list || []).map(n => `<div class="board-item"><span class="b-meta">[${esc(n.kind)}]</span> ${esc(n.title)}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  /* ---------- 交友广场（真实闭环重做）：发卡（照片/介绍/想找）→ 卡片流浏览 → 喜欢/跳过 → 互相喜欢=匹配 → 直接发起聊天 → 我的匹配 ---------- */
  const DT = { cards: [], idx: 0 };
  window.openDatingF11 = async () => {
    const [cards, matches, mine] = await Promise.all([
      api('/api/f10/dating/cards').catch(() => []),
      api('/api/f10/dating/matches').catch(() => []),
      api('/api/f10/dating/my-card').catch(() => null),
    ]);
    DT.cards = cards || []; DT.idx = 0;
    const my = (mine && mine.card) || {};
    openModal(`<h3>💞 交友广场</h3>
      <div class="b-meta" style="margin-bottom:8px;">自愿开启，互相喜欢才牵线。喜欢对方、对方也喜欢你，就会匹配成功，可以直接开聊。</div>
      <div id="dtStream"></div>
      <div class="svip-sec-t">我的匹配（${(matches || []).length}）</div>
      <div id="dtMatches">${(matches || []).map(m => `<div class="svip-row"><img class="avatar" src="${avatarUrl(m.avatar, m.username)}" style="width:40px; height:40px;"><div class="sr-main"><div class="sr-name">${esc(m.username)}</div><div class="sr-desc">${esc(m.bio || m.signature || '')}</div></div><button class="primary small" onclick="closeModal(); openChat('private', ${m.id})">发消息</button></div>`).join('') || '<div class="empty-tip">还没有匹配，继续逛逛卡片吧</div>'}</div>
      <div class="svip-sec-t">我的交友卡</div>
      <div class="field"><label>自我介绍</label><input id="dtBio" placeholder="介绍一下自己" value="${esc(my.bio || '')}"></div>
      <div class="field"><label>想找什么样的人</label><input id="dtLook" placeholder="如：喜欢摄影、周末爬山的人" value="${esc(my.looking || '')}"></div>
      <div class="field"><label>卡片照片（可选，会展示在卡片顶部）</label><input id="dtPhoto" type="file" accept="image/*"></div>
      <div class="row"><button class="primary" id="dtGo" style="flex:1;">${mine && mine.dating_on ? '更新我的卡片' : '开启我的卡片'}</button>${mine && mine.dating_on ? '<button class="ghost" onclick="datingOffF11()">关闭交友</button>' : ''}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    renderDtCardF11();
    $('dtGo').onclick = async () => {
      let photo = my.photo || '';
      const f = $('dtPhoto').files && $('dtPhoto').files[0];
      if (f) { try { const d = await upload('image', f); photo = d.url; } catch (e) { toast('照片没传上去：' + e.message); return; } }
      const r = await api('/api/f10/dating/card', { method: 'POST', body: { bio: $('dtBio').value, looking: $('dtLook').value, photo } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { toast('💞 卡片已开启，去逛逛吧'); openDatingF11(); }
    };
  };
  window.renderDtCardF11 = () => {
    const box = $('dtStream'); if (!box) return;
    const c = DT.cards[DT.idx];
    if (!c) { box.innerHTML = '<div class="empty-tip">卡片刷完了，晚点再来看看，或先开启自己的卡片</div>'; return; }
    box.innerHTML = `<div class="date-card">
      <img class="date-photo" src="${esc(c.photo || c.avatar || '')}" onerror="this.style.display='none'" alt="">
      <div class="date-body"><div style="font-size:16.5px; font-weight:700;">${esc(c.username)}${c.is_svip ? ' <span class="wall-svip-tag17">SVIP</span>' : ''} <span class="b-meta">${esc(c.region || '')}</span></div>
      <div class="t-body" style="margin-top:4px;">${esc(c.bio || c.signature || '这个人还没写介绍')}</div>
      <div class="b-meta" style="margin-top:3px;">想找：${esc(c.looking || '随缘')}</div></div>
      <div class="date-acts">
        <button class="ghost grow" onclick="passDatingF11(${c.id})">跳过</button>
        ${c.liked ? '<span class="et-done" style="align-self:center;">❤️ 已喜欢，等 TA 回应</span><button class="primary grow" onclick="nextDatingF11()">下一张</button>' : `<button class="primary grow" onclick="likeDatingF11(${c.id})">❤️ 喜欢</button>`}
      </div></div>
      <div class="b-meta" style="text-align:center;">第 ${DT.idx + 1} / ${DT.cards.length} 张</div>`;
  };
  window.nextDatingF11 = () => { DT.idx++; renderDtCardF11(); };
  window.passDatingF11 = async (id) => {
    await api('/api/f10/dating/pass', { method: 'POST', body: { toId: id } }).catch(() => {});
    DT.idx++; renderDtCardF11();
  };
  window.datingOffF11 = async () => { await api('/api/f10/dating/off', { method: 'POST', body: {} }).catch(() => {}); toast('已关闭交友卡'); openDatingF11(); };
  window.likeDatingF11 = async (id) => {
    const r = await api('/api/f10/dating/like', { method: 'POST', body: { toId: id } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) return;
    const c = DT.cards[DT.idx];
    if (r.matched) {
      openModal(`<h3>💞 匹配成功！</h3>
        <div style="text-align:center; padding:10px 0;"><img class="avatar" src="${avatarUrl(c ? c.avatar : '', c ? c.username : '')}" style="width:64px; height:64px; border-radius:50%;">
        <div style="font-size:16px; font-weight:700; margin-top:8px;">你和 ${esc(c ? c.username : 'TA')} 互相喜欢</div>
        <div class="b-meta">系统已经帮你们打了招呼，去聊聊吧</div></div>
        <div class="row"><button class="ghost" style="flex:1;" onclick="openDatingF11()">继续逛</button><button class="primary" style="flex:1;" onclick="closeModal(); openChat('private', ${id})">直接开聊</button></div>`);
    } else {
      toast('❤️ 已喜欢，等 TA 回应');
      if (c) c.liked = 1;
      DT.idx++; renderDtCardF11();
    }
  };
})();
