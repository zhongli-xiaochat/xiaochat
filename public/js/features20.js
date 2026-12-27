/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 情侣空间前端 */
(function () {
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '情侣空间';
    b.onclick = openCoupleSpace;
    box.appendChild(b);
  };
  window.openCoupleSpace = async () => {
    const d = await api('/api/couple/mine').catch(() => null);
    if (!d) return;
    if (!d.couple) {
      openModal(`<h3>💑 情侣空间</h3><p class="b-meta">还没有正式绑定的情侣关系。先在好友资料页选「情侣」或「爱人」发一张关系邀请，对方点同意后，两个人的情侣空间就会开通；如果对方已发来邀请，在你们的聊天里点同意即可。</p>
        <p class="b-meta">情侣空间包含：相恋天数、纪念日、情侣相册、私密日记、空间留言板、每日一句打卡、里程碑徽章、亲密度等级，还有单独的情侣 VIP（💖 爱心标识）。</p>
        <div class="m-row"><button class="ghost" onclick="closeModal()">知道了</button></div>`);
      return;
    }
    const c = d.couple;
    const pct = Math.min(100, (c.intimacy % 100));
    openModal(`<div style="text-align:center; padding:6px 0 2px;">
        <div style="font-size:15px;">${esc(me.username)} <span style="color:#ff5c8a; font-size:19px;">${c.vip_until ? '💖' : '💕'}</span> ${esc(c.partner.username)}</div>
        <div style="font-size:40px; font-weight:800; color:#ff5c8a; margin:6px 0;">相恋 ${c.days} 天</div>
        <div class="b-meta">从 ${esc(c.start_date)} 开始 · ${esc(c.level)} · 亲密度 ${c.intimacy}</div>
        <div style="height:8px; background:#ffe3ec; border-radius:99px; margin:10px 4px;"><div style="height:100%; width:${pct}%; background:linear-gradient(90deg,#ff8fab,#ff5c8a); border-radius:99px;"></div></div>
      </div>
      ${c.vip_until ? `<div class="board-item" style="text-align:center;">💖 情侣 VIP 生效中（至 ${new Date(c.vip_until).toLocaleDateString()}）· 爱心标识已点亮 · 相册 200 张</div>`
        : `<div class="board-item" style="text-align:center;">💖 <b>情侣 VIP</b> ¥18/月：双方名字旁点亮爱心标识、相册扩容到 200 张、日记置顶展示 <button class="primary small" onclick="buyCoupleVip()">开通</button></div>`}
      <div class="row" style="flex-wrap:wrap; gap:8px; margin-top:8px;">
        <button class="ghost" onclick="coupleCheckin()">💌 今日打卡（+5）</button>
        <button class="ghost" onclick="openCouplePhotos()">🖼 情侣相册（${c.photos}）</button>
        <button class="ghost" onclick="openCoupleDiaries()">📖 私密日记（${c.diaries}）</button>
        <button class="ghost" onclick="openCoupleBoard()">💬 空间留言板</button>
        <button class="ghost" onclick="openCoupleDaily()">🌅 每日一句</button>
        <button class="ghost" onclick="openCoupleAnnivs()">📅 纪念日</button>
        <button class="ghost" onclick="coupleSetStart()">📆 设置开始日期</button>
        ${c.checked_today ? '<span class="b-meta">今日已打卡 ✔</span>' : ''}
        ${c.partner_checked_today ? '<span class="b-meta">TA 今日已打卡 ✔</span>' : ''}
      </div>
      ${(c.milestones || []).length ? `<div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">${c.milestones.map(m => `<span style="padding:4px 10px; border-radius:99px; font-size:12px; background:${m.lit ? '#ffe3ec' : '#f2f3f5'}; color:${m.lit ? '#e60012' : '#8a8f98'};">${m.lit ? '🏅' : '·'} ${m.days} 天${m.lit ? '已点亮' : ''}</span>`).join('')}</div>` : ''}
      ${(c.anniversaries || []).length ? `<div class="b-meta" style="margin-top:8px;">${c.anniversaries.slice(0, 3).map(a => `「${esc(a.title)}」${a.in_days === 0 ? '就是今天' : '还有 ' + a.in_days + ' 天'}`).join(' · ')}</div>` : ''}
      ${(c.daily_today || []).length ? `<div style="margin-top:8px;">${c.daily_today.map(x => `<div class="board-item"><b>${esc(x.username)}</b> ${esc(x.mood || '')} ${esc(x.content)}</div>`).join('')}</div>` : ''}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.buyCoupleVip = async () => {
    const pw = await pinPadAsk({ title: '开通情侣 VIP', sub: '1 个月 · ¥18' });
    if (!pw) return;
    const r = await api('/api/couple/vip/buy', { method: 'POST', body: { months: 1, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('💖 情侣 VIP 开通成功'); openCoupleSpace(); }
  };
  window.coupleCheckin = async () => {
    const r = await api('/api/couple/checkin', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('💌 打卡成功，亲密度 +5'); openCoupleSpace(); }
  };
  window.coupleSetStart = async () => {
    const d = await uiPrompt('相恋开始日期（YYYY-MM-DD）：');
    if (!d) return;
    const r = await api('/api/couple/set-start', { method: 'POST', body: { date: d } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) openCoupleSpace();
  };
  /* (38·AE2) 纪念日 / 留言板 / 每日一句 */
  window.openCoupleAnnivs = async () => {
    const rows = await api('/api/couple/anniversaries').catch(() => []);
    openModal('<h3>📅 我们的纪念日</h3><div class="b-meta">绑定日自动记为相恋开始日；下面可再加自定义纪念日，到日子前会提醒你们。</div>' +
      ((rows && rows.length) ? rows.map(a => `<div class="board-item"><b>${esc(a.title)}</b> <span class="b-meta">${esc(a.date)} · 提前 ${a.remind_days || 3} 天提醒</span><button class="ghost small" style="float:right;" onclick="delCoupleAnniv(${a.id})">删除</button></div>`).join('') : '<p class="b-meta">还没有自定义纪念日</p>') +
      '<div class="row" style="margin-top:10px;"><input id="annivTitle" placeholder="纪念日名称，如第一次见面" style="flex:1;"><input id="annivDate" placeholder="YYYY-MM-DD" style="width:130px;"></div><div class="m-row"><button class="primary" onclick="addCoupleAnniv()">添加纪念日</button><button class="ghost" onclick="openCoupleSpace()">返回</button></div>');
  };
  window.addCoupleAnniv = async () => {
    const r = await api('/api/couple/anniversaries', { method: 'POST', body: { title: $('annivTitle').value, date: $('annivDate').value } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('纪念日已添加'); openCoupleAnnivs(); }
  };
  window.delCoupleAnniv = async (id) => {
    const r = await api('/api/couple/anniversaries/' + id, { method: 'DELETE' }).catch(() => null);
    if (r) openCoupleAnnivs();
  };
  window.openCoupleBoard = async () => {
    const rows = await api('/api/couple/board').catch(() => []);
    openModal('<h3>💬 空间留言板</h3><div class="b-meta">只有你们两个人能看到。</div>' + ((rows && rows.length) ? rows.map(x => `<div class="board-item"><b>${esc(x.username)}</b><span class="b-meta"> ${fmtTime(x.created_at)}</span><br>${esc(x.content)}</div>`).join('') : '<p class="b-meta">还没有留言，留第一句吧</p>') +
      '<textarea id="coupleBoardTxt" rows="3" placeholder="给 TA 留句话…" style="width:100%;"></textarea><div class="m-row"><button class="primary" onclick="coupleWriteBoard()">留言</button><button class="ghost" onclick="openCoupleSpace()">返回</button></div>');
  };
  window.coupleWriteBoard = async () => {
    const r = await api('/api/couple/board', { method: 'POST', body: { content: $('coupleBoardTxt').value } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已留言'); openCoupleBoard(); }
  };
  window.openCoupleDaily = async () => {
    const d = await api('/api/couple/mine').catch(() => null);
    const rows = (d && d.couple && d.couple.daily_today) || [];
    openModal('<h3>🌅 每日一句</h3><div class="b-meta">每人每天一句今日心情，互相可见；打卡连打天数在空间主页看。</div>' +
      (rows.length ? rows.map(x => `<div class="board-item"><b>${esc(x.username)}</b> ${esc(x.mood || '')} ${esc(x.content)}</div>`).join('') : '<p class="b-meta">今天两人还没写</p>') +
      '<input id="coupleDailyTxt" placeholder="今天的一句话…" style="width:100%;"><div class="m-row"><button class="primary" onclick="coupleWriteDaily()">写今日一句</button><button class="ghost" onclick="openCoupleSpace()">返回</button></div>');
  };
  window.coupleWriteDaily = async () => {
    const r = await api('/api/couple/daily', { method: 'POST', body: { text: $('coupleDailyTxt').value, mood: '💗' } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('今日一句已保存'); openCoupleDaily(); }
  };
  window.openCouplePhotos = async () => {
    const rows = await api('/api/couple/photos').catch(() => []);
    openModal('<h3>🖼 情侣相册</h3><div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px;">' +
      (rows || []).map(p => `<img src="${esc(p.url)}" style="width:100%; aspect-ratio:1; object-fit:cover; border-radius:10px;" data-xcarg1="${esc(p.url)}" onclick="window.open(this.dataset.xcarg1)">`).join('') +
      '</div><div class="row" style="margin-top:10px;"><input type="file" id="couplePhotoFile" accept="image/*" style="flex:1;"><button class="primary" onclick="coupleUploadPhoto()">上传照片</button></div><div class="m-row"><button class="ghost" onclick="openCoupleSpace()">返回</button></div>');
  };
  window.coupleUploadPhoto = async () => {
    const f = $('couplePhotoFile').files[0];
    if (!f) { toast('先选一张照片'); return; }
    const d = await upload('image', f).catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    const r = await api('/api/couple/photo', { method: 'POST', body: { url: d.url } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已加入相册，亲密度 +2'); openCouplePhotos(); }
  };
  window.openCoupleDiaries = async () => {
    const rows = await api('/api/couple/diaries').catch(() => []);
    openModal('<h3>📖 我们的私密日记</h3>' + ((rows && rows.length) ? rows.map(x => `<div class="board-item"><b>${esc(x.username)}</b> ${esc(x.mood || '')}<span class="b-meta"> ${fmtTime(x.created_at)}</span><br>${esc(x.content)}</div>`).join('') : '<p class="b-meta">还没有日记，写下第一篇吧</p>') +
      '<textarea id="coupleDiaryTxt" rows="3" placeholder="写点只属于你们两个人的话…" style="width:100%;"></textarea><div class="m-row"><button class="primary" onclick="coupleWriteDiary()">写日记（+3）</button><button class="ghost" onclick="openCoupleSpace()">返回</button></div>');
  };
  window.coupleWriteDiary = async () => {
    const r = await api('/api/couple/diary', { method: 'POST', body: { content: $('coupleDiaryTxt').value, mood: '💗' } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('日记已保存'); openCoupleDiaries(); }
  };
  /* 资料卡上的情侣 VIP 爱心 */
  const _sp = showProfile;
  showProfile = async function (uid) {
    await _sp(uid);
    try {
      const b = await api('/api/couple/badge/' + uid);
      if (b && b.couple_vip) {
        const card = $('profileCard');
        if (card && !card.querySelector('.couple-heart')) {
          const s = document.createElement('span');
          s.className = 'couple-heart';
          s.textContent = ' 💖 情侣VIP';
          s.style.cssText = 'color:#ff5c8a; font-weight:700;';
          const nameEl = card.querySelector('b, .profile-name, h3');
          if (nameEl) nameEl.appendChild(s);
        }
      }
    } catch {}
  };
})();
