/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-retention) 留存+活跃前端：消息页顶部聚合卡（等级/签到/待办/新手进度）、任务中心
   （新手任务/每日每周任务/签到日历与连签里程碑/成就墙/发现推荐）、回归礼包弹窗、新手三步引导。
   后端 /api/retention/*。全部注入式渲染，不改动既有页面结构；异常静默，不影响主流程。 */
(function () {
  'use strict';
  const esc66 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const A = (p, o) => api(p, o);
  let homeCache = null;
  let booted = false;
  /* (v1.11) 消息页任务/签到卡可关闭：按账号记住，设置里可重新打开 */
  const cardKey = () => 'xc_ret_card_closed_' + ((typeof me !== 'undefined' && me && me.id) || (localStorage.getItem('xc_token') || '').slice(-8) || 'anon');
  const cardClosed = () => { try { return localStorage.getItem(cardKey()) === '1'; } catch { return false; } };
  window.__xcRetCardToggle = function (show) {
    try { if (show) localStorage.removeItem(cardKey()); else localStorage.setItem(cardKey(), '1'); } catch {}
    const c = document.getElementById('retHomeCard'); if (c && !show) c.remove();
    if (show) refreshHome().catch(() => {});
    const t = document.getElementById('retCardToggleState'); if (t) t.textContent = show ? '已显示' : '已关闭';
    if (typeof toast === 'function') toast(show ? '消息页任务卡已重新显示' : '已关闭，可在设置里重新打开');
  };
  function injectSettingsToggle() {
    const page = document.getElementById('pageSettingsDetail');
    if (!page || document.getElementById('retCardToggleRow')) return;
    const row = document.createElement('div');
    row.id = 'retCardToggleRow'; row.className = 'wx-entry2'; row.style.cursor = 'pointer';
    row.innerHTML = '<span class="wx-ico"></span>消息页任务/签到卡<span class="me-set-hint" id="retCardToggleState">' + (cardClosed() ? '已关闭' : '已显示') + '</span><span class="wx-arr">›</span>';
    row.onclick = () => window.__xcRetCardToggle(cardClosed());
    const sec = page.querySelector('.set-section') || page;
    sec.appendChild(row);
  }

  const rewardText = r => {
    const parts = [];
    if (r && r.coins) parts.push('金币 +¥' + (r.coins / 100).toFixed(2).replace(/\.?0+$/, ''));
    if (r && r.exp) parts.push('经验 +' + r.exp);
    return parts.length ? '已领取：' + parts.join(' · ') : '已领取';
  };

  function goAction(go) {
    closeModal();
    try {
      if (go === 'checkin') { const b = document.getElementById('btnCheckin'); if (b) { b.click(); return; } }
      if (go === 'moments') { if (typeof switchNav === 'function') { switchNav('moments'); return; } }
      if (go === 'friends') { if (typeof switchNav === 'function') { switchNav('friends'); return; } const b = document.getElementById('btnRequests'); if (b) { b.click(); return; } }
      if (go === 'groups') { if (typeof openGroupListWx === 'function') { openGroupListWx(); return; } const b = document.getElementById('btnNewGroup'); if (b) { toast('从群聊列表加入或创建群聊'); return; } }
      if (go === 'wallet') { const b = document.getElementById('btnWallet'); if (b) { b.click(); return; } }
      if (go === 'profile') { if (typeof switchNav === 'function') { switchNav('settings'); return; } }
      if (go === 'discover') { if (typeof switchNav === 'function') { switchNav('discover'); return; } }
    } catch {}
    if (go && go !== 'chat') toast('去对应页面完成即可，进度会自动更新');
  }

  /* ---------- 消息页顶部聚合卡 ---------- */
  function renderCard(home) {
    if (cardClosed()) { const old = document.getElementById('retHomeCard'); if (old) old.remove(); return; }
    const host = document.getElementById('chatListView');
    if (!host) return;
    let card = document.getElementById('retHomeCard');
    if (!card) {
      card = document.createElement('div');
      card.id = 'retHomeCard';
      const tools = host.querySelector('.side-tools');
      if (tools && tools.nextSibling) host.insertBefore(card, tools.nextSibling); else host.appendChild(card);
    }
    const lv = home.level || { level: 1, exp: 0, curNeed: 0, nextNeed: 50 };
    const pct = lv.nextNeed ? Math.min(100, Math.round((lv.exp - lv.curNeed) / (lv.nextNeed - lv.curNeed) * 100)) : 100;
    const t = home.todo || {};
    const nb = home.newbie || { tasks: [], allDone: true, packClaimed: true };
    const nbDone = (nb.tasks || []).filter(x => x.done).length;
    const chips = [];
    if (t.unreadPrivate) chips.push('未读消息 ' + t.unreadPrivate);
    if (t.friendRequests) chips.push('好友申请 ' + t.friendRequests);
    if (t.pendingHomework) chips.push('待交作业 ' + t.pendingHomework);
    if (t.claimable) chips.push('可领奖 ' + t.claimable);
    card.innerHTML = `<div style="margin:8px 10px 4px; padding:10px 12px; background:var(--card,#fff); border:1px solid var(--line,#e8e8ed); border-radius:12px;">
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="background:#2F3440; color:#fff; border-radius:8px; padding:2px 8px; font-size:12px; font-weight:600;">Lv${lv.level}</span>
        <div style="flex:1; height:6px; background:var(--line2,#f0f1f4); border-radius:3px; overflow:hidden;"><div style="height:100%; width:${pct}%; background:#2F3440;"></div></div>
        <span style="font-size:11px; color:var(--sub,#6e6e73);">${lv.exp} 经验</span>
        <button class="primary small" id="retCheckinBtn" style="position:relative;">${t.checkedToday ? '已签到' : '签到'}${t.checkedToday ? '' : '<span style="position:absolute; top:-3px; right:-3px; width:9px; height:9px; border-radius:50%; background:#E54D42;"></span>'}</button>
        <button class="ghost small" id="retCardCloseBtn" aria-label="关闭任务卡" title="关闭（设置里可重新打开）" style="font-size:15px; line-height:1; padding:2px 8px;">✕</button>
        <button class="ghost small" id="retCenterBtn">任务中心${t.claimable ? ' · ' + t.claimable : ''}</button>
      </div>
      ${chips.length ? `<div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:6px;">${chips.map(c => `<span style="font-size:11px; background:var(--page,#f5f6f8); border-radius:99px; padding:2px 8px; color:var(--text,#1d1d1f);">${esc66(c)}</span>`).join('')}</div>` : ''}
      ${(!nb.allDone || !nb.packClaimed) ? `<div id="retNewbieBar" style="margin-top:8px; font-size:12px; color:var(--sub,#6e6e73); cursor:pointer;">新手任务 ${nbDone}/${(nb.tasks || []).length}${nb.allDone && !nb.packClaimed ? ' · 大礼包待领取' : ''}，点这里继续 ›</div>` : ''}
    </div>`;
    const cb = document.getElementById('retCheckinBtn');
    if (cb) cb.onclick = () => {
      if (!t.checkedToday) { const b = document.getElementById('btnCheckin'); if (b) { b.click(); return; } }
      openRetention66('checkin');
    };
    const xc = document.getElementById('retCardCloseBtn');
    if (xc) xc.onclick = () => window.__xcRetCardToggle(false);
    const ct = document.getElementById('retCenterBtn');
    if (ct) ct.onclick = () => openRetention66('tasks');
    const nb2 = document.getElementById('retNewbieBar');
    if (nb2) nb2.onclick = () => openRetention66('tasks');
  }

  /* ---------- 任务中心 ---------- */
  async function refreshHome() {
    homeCache = await A('/api/retention/home').catch(() => null);
    if (homeCache) renderCard(homeCache);
    return homeCache;
  }

  function taskRow(t, kind) {
    const btn = t.claimed ? '<button class="ghost small" disabled>已领取</button>'
      : (kind === 'newbie' ? t.done : t.claimable) ? `<button class="primary small" data-claim="${kind}:${t.id}">领取</button>`
      : `<button class="ghost small" data-go="${t.go || ''}">去完成</button>`;
    const prog = kind === 'newbie' ? (t.done ? '已完成' : '未完成') : `进度 ${t.progress}/${t.target}`;
    return `<div class="list-item"><div class="grow"><div class="name">${esc66(t.name)}</div>
      <div class="preview">${esc66(t.desc || '')} · ${prog} · 奖励 ¥${(t.coins / 100).toFixed(2)} + ${t.exp} 经验</div></div>${btn}</div>`;
  }

  window.openRetention66 = async function (tab) {
    tab = tab || 'tasks';
    const home = await refreshHome();
    if (!home) { toast('加载失败，请稍后再试'); return; }
    const tabs = [['tasks', '任务'], ['checkin', '签到'], ['achv', '成就'], ['discover', '发现']];
    let body = '';
    if (tab === 'tasks') {
      const nb = home.newbie;
      body = `<h4 style="margin:4px 0 6px;">新手任务（${nb.tasks.filter(x => x.done).length}/${nb.tasks.length}）</h4>
        ${nb.tasks.map(t => taskRow(t, 'newbie')).join('')}
        ${nb.allDone ? `<div class="m-row"><button class="primary" id="retPackBtn" ${nb.packClaimed ? 'disabled' : ''}>${nb.packClaimed ? '新手大礼包已领取' : '领取新手大礼包（¥2 + 100 经验）'}</button></div>` : ''}
        <h4 style="margin:14px 0 6px;">每日任务（0 点刷新）</h4>
        ${home.tasks.filter(t => t.cycle === 'daily').map(t => taskRow(t, 'task')).join('')}
        <h4 style="margin:14px 0 6px;">每周任务（周一刷新）</h4>
        ${home.tasks.filter(t => t.cycle === 'weekly').map(t => taskRow(t, 'task')).join('')}`;
    } else if (tab === 'checkin') {
      const ck = await A('/api/retention/checkin').catch(() => null);
      if (!ck) { toast('签到信息加载失败'); return; }
      const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      const checked = new Set(ck.monthDays);
      const todayD = now.getDate();
      let cells = '';
      for (let d = 1; d <= daysInMonth; d++) {
        const ds = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        const isCk = checked.has(ds);
        const missed = d < todayD && !isCk;
        cells += `<div style="width:13.2%; aspect-ratio:1; display:inline-flex; align-items:center; justify-content:center; margin:1px; border-radius:8px; font-size:12px; ${isCk ? 'background:#2F3440; color:#fff;' : missed ? 'background:#fdf0ef; color:#E54D42; cursor:pointer;' : 'background:var(--page,#f5f6f8); color:var(--sub,#6e6e73);'}" ${missed ? `data-makeup="${ds}" title="点击补签"` : ''}>${d}${isCk ? ' ✓' : ''}</div>`;
      }
      body = `<div style="font-size:14px; margin-bottom:4px;">已连续签到 <b>${ck.streak}</b> 天 · 累计 ${ck.total} 天 · 补签卡 × ${ck.makeupCards}</div>
        <div class="preview" style="margin-bottom:8px;">${ck.checkedToday ? '今天已签到 ✓' : '今天还没签到，去消息页顶部点「签到」或在打卡页完成'}；日历里红色日期可用补签卡补签（每月自动发 1 张）</div>
        <div>${cells}</div>
        <h4 style="margin:14px 0 6px;">连签里程碑</h4>
        ${ck.milestones.map(ms => `<div class="list-item"><div class="grow"><div class="name">连续签到 ${ms.days} 天</div><div class="preview">奖励 ¥${(ms.reward / 100).toFixed(2)}</div></div>${ms.claimed ? '<button class="ghost small" disabled>已领取</button>' : ms.reached ? `<button class="primary small" data-ms="${ms.days}">领取</button>` : `<span class="preview">还差 ${ms.days - ck.streak} 天</span>`}</div>`).join('')}`;
    } else if (tab === 'achv') {
      const d = await A('/api/retention/achievements').catch(() => null);
      if (!d) { toast('成就加载失败'); return; }
      body = `<div class="preview" style="margin-bottom:8px;">已达成并领取 ${d.done}/${d.total} · 完成里程碑即可领奖</div>
        ${d.list.map(a => `<div class="list-item"><div class="grow"><div class="name">${a.achieved ? '🏅 ' : '🔒 '}${esc66(a.name)}</div><div class="preview">${esc66(a.desc)} · ${a.progress}/${a.target}</div></div>${a.claimed ? '<button class="ghost small" disabled>已领取</button>' : a.achieved ? `<button class="primary small" data-claim="achv:${a.id}">领取</button>` : ''}</div>`).join('')}`;
    } else if (tab === 'discover') {
      const d = await A('/api/retention/discover').catch(() => null);
      if (!d) { toast('推荐加载失败'); return; }
      body = `<div style="background:var(--page,#f5f6f8); border-radius:12px; padding:10px 12px; margin-bottom:10px;">
          <div style="font-weight:600;">#${esc66(d.topic.tag)}# ${esc66(d.topic.text)}</div>
          <div style="display:flex; gap:6px; margin-top:8px;"><input id="retTopicInput" placeholder="说说你的想法…" style="flex:1;"><button class="primary" id="retTopicPost">发布</button></div>
        </div>
        <h4 style="margin:8px 0 6px;">热门动态</h4>
        ${(d.hotMoments || []).map(mo => `<div class="list-item"><div class="grow"><div class="name">${esc66(mo.username)}</div><div class="preview">${esc66(String(mo.content || '').slice(0, 60))} · ❤ ${mo.likes}</div></div></div>`).join('') || '<div class="empty-tip">暂无</div>'}
        <h4 style="margin:12px 0 6px;">热门群聊</h4>
        ${(d.hotGroups || []).map(g => `<div class="list-item"><div class="grow"><div class="name">${esc66(g.name)}</div><div class="preview">${g.members} 人 · 近两天 ${g.recent_msgs} 条消息</div></div><button class="ghost small" data-join-group="${g.id}">加入</button></div>`).join('') || '<div class="empty-tip">暂无</div>'}
        <h4 style="margin:12px 0 6px;">推荐好友</h4>
        ${(d.recUsers || []).map(u => `<div class="list-item"><div class="grow"><div class="name">${esc66(u.username)}</div><div class="preview">${esc66(u.signature || '')}</div></div><button class="ghost small" data-add-friend="${u.id}">加好友</button></div>`).join('') || '<div class="empty-tip">暂无</div>'}`;
    }
    openModal(`<h3>任务中心</h3>
      <div style="display:flex; gap:6px; margin-bottom:10px;">${tabs.map(([k, n]) => `<button class="${k === tab ? 'primary' : 'ghost'} small" data-xcarg1="${esc(k)}" onclick="openRetention66(this.dataset.xcarg1)">${n}</button>`).join('')}</div>
      <div style="max-height:58vh; overflow-y:auto;">${body}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    // 绑定
    document.querySelectorAll('[data-claim]').forEach(el => el.onclick = async () => {
      const [kind, id] = el.dataset.claim.split(':');
      try {
        const r = await A('/api/retention/claim/' + kind, { method: 'POST', body: { id } });
        toast(rewardText(r)); openRetention66(tab);
      } catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '领取失败'); }
    });
    document.querySelectorAll('[data-go]').forEach(el => el.onclick = () => goAction(el.dataset.go));
    const pack = document.getElementById('retPackBtn');
    if (pack) pack.onclick = async () => {
      try { const r = await A('/api/retention/claim/newbie-pack', { method: 'POST', body: {} }); toast(rewardText(r)); openRetention66('tasks'); }
      catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '领取失败'); }
    };
    document.querySelectorAll('[data-ms]').forEach(el => el.onclick = async () => {
      try { const r = await A('/api/retention/checkin/milestone', { method: 'POST', body: { days: Number(el.dataset.ms) } }); toast(rewardText(r)); openRetention66('checkin'); }
      catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '领取失败'); }
    });
    document.querySelectorAll('[data-makeup]').forEach(el => el.onclick = async () => {
      try { await A('/api/retention/checkin/makeup', { method: 'POST', body: { date: el.dataset.makeup } }); toast('补签成功'); openRetention66('checkin'); }
      catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '补签失败'); }
    });
    document.querySelectorAll('[data-join-group]').forEach(el => el.onclick = async () => {
      try { const r = await A('/api/groups/' + el.dataset.joinGroup + '/join', { method: 'POST', body: {} }); toast(r.joined ? '已加入群聊' : (r.msg || '已提交申请')); }
      catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '加入失败'); }
    });
    document.querySelectorAll('[data-add-friend]').forEach(el => el.onclick = async () => {
      try { await A('/api/friends/request', { method: 'POST', body: { toId: Number(el.dataset.addFriend) } }); toast('好友申请已发送'); el.disabled = true; }
      catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '发送失败'); }
    });
    const tp = document.getElementById('retTopicPost');
    if (tp) tp.onclick = async () => {
      const v = document.getElementById('retTopicInput').value.trim();
      if (!v) return toast('先写点内容吧');
      try {
        const d = await A('/api/retention/discover').catch(() => null);
        const tag = d ? d.topic.tag : '今日话题';
        await A('/api/moments', { method: 'POST', body: { content: v, tags: [tag] } });
        toast('已发布到今日话题'); openRetention66('discover');
      } catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '发布失败'); }
    };
  };

  /* ---------- 回归礼包 & 成就弹窗 & 新手引导 ---------- */
  async function popups(home) {
    if (home.comeback && home.comeback.pending) {
      openModal(`<h3>欢迎回来</h3>
        <p style="margin:8px 0;">你已经 ${home.comeback.gapDays} 天没来了，送你一份回归礼包：金币 ¥1.50 + 50 经验 + 补签卡 ×1${' '}，未持有会员时另送 3 天 VIP 体验。</p>
        <div class="m-row"><button class="primary" id="retComebackBtn">领取礼包</button><button class="ghost" onclick="closeModal()">稍后再说</button></div>`);
      document.getElementById('retComebackBtn').onclick = async () => {
        try { const r = await A('/api/retention/claim/comeback', { method: 'POST', body: {} }); toast(rewardText(r) + (r.vipDays ? ' · VIP 体验 ' + r.vipDays + ' 天' : '')); closeModal(); refreshHome(); }
        catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '领取失败'); }
      };
      return;
    }
    /* v1.23.26 成就横幅去掉：成就只在任务中心看，不再各处弹窗打扰 */
  }

  async function onboarding() {
    const d = await A('/api/retention/onboarding').catch(() => null);
    if (!d || !d.isNew) return;
    const flagKey = 'xc_ret_onboard_' + ((window.me && window.me.id) || localStorage.getItem('xc_uid') || 'u'); // (v1.15.2) 按用户 id 不绑 token，轮换不重弹
    if (localStorage.getItem(flagKey)) return;
    const chatsPg = document.getElementById('pageChats'); /* v1.21.4 只在消息页弹，不盖业务页 */
    if (chatsPg && chatsPg.classList.contains('hidden')) return;
    const picked = new Set();
    const step = n => {
      if (n === 1) {
        openModal(`<div data-onboard data-flag="${flagKey}"></div><h3>欢迎来到小聊（1/3）</h3>
          <p class="preview" style="margin:6px 0 10px;">先选几个你感兴趣的方向，方便为你推荐内容和伙伴。</p>
          <div style="display:flex; flex-wrap:wrap; gap:8px;">${d.interestOptions.map(i => `<button class="ghost" data-int="${esc66(i)}">${esc66(i)}</button>`).join('')}</div>
          <div class="m-row"><button class="primary" id="obNext1">下一步</button><button class="ghost" id="obSkip1">跳过</button></div>`);
        document.querySelectorAll('[data-int]').forEach(el => el.onclick = () => {
          const v = el.dataset.int;
          if (picked.has(v)) { picked.delete(v); el.className = 'ghost'; } else { picked.add(v); el.className = 'primary'; }
        });
        document.getElementById('obNext1').onclick = async () => {
          if (picked.size) { try { await A('/api/auth/me', { method: 'PUT', body: { interests: [...picked].join(',') } }); } catch {} }
          step(2);
        };
        document.getElementById('obSkip1').onclick = () => { localStorage.setItem(flagKey, '1'); closeModal(); }; // (v1.15.2) 跳过即落标记
      } else if (n === 2) {
        openModal(`<h3>🤝 认识几位新朋友（2/3）</h3>
          <p class="preview" style="margin:6px 0 10px;">一键添加好友、加入热门群，列表不再空空如也。</p>
          <div style="max-height:40vh; overflow-y:auto;">
          ${(d.users || []).map(u => `<div class="list-item"><div class="grow"><div class="name">${esc66(u.username)}</div><div class="preview">${esc66(u.signature || '')}</div></div><button class="ghost small" data-ob-friend="${u.id}">加好友</button></div>`).join('')}
          ${(d.groups || []).map(g => `<div class="list-item"><div class="grow"><div class="name">${esc66(g.name)}</div><div class="preview">群聊 · ${g.members} 人</div></div><button class="ghost small" data-ob-group="${g.id}">加入</button></div>`).join('')}
          </div>
          <div class="m-row"><button class="primary" id="obNext2">下一步</button><button class="ghost" id="obSkip2">跳过</button></div>`);
        document.querySelectorAll('[data-ob-friend]').forEach(el => el.onclick = async () => {
          try { await A('/api/friends/request', { method: 'POST', body: { toId: Number(el.dataset.obFriend) } }); toast('申请已发送'); el.disabled = true; } catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '发送失败'); }
        });
        document.querySelectorAll('[data-ob-group]').forEach(el => el.onclick = async () => {
          try { const r = await A('/api/groups/' + el.dataset.obGroup + '/join', { method: 'POST', body: {} }); toast(r.joined ? '已加入' : (r.msg || '已申请')); el.disabled = true; } catch (e) { toast(typeof uiErrText38 === 'function' ? uiErrText38(e) : '加入失败'); }
        });
        document.getElementById('obNext2').onclick = () => step(3);
        document.getElementById('obSkip2').onclick = () => { localStorage.setItem(flagKey, '1'); closeModal(); }; // (v1.15.2)
      } else {
        openModal(`<h3>🔥 今日话题（3/3）</h3>
          <p style="margin:8px 0;">#${esc66(d.topic.tag)}# ${esc66(d.topic.text)}</p>
          <p class="preview">完成「新手任务」还能领金币和经验，全完成有大礼包。</p>
          <div class="m-row"><button class="primary" id="obDone">开始新手任务</button><button class="ghost" onclick="closeModal()">稍后再说</button></div>`);
        document.getElementById('obDone').onclick = () => { localStorage.setItem(flagKey, '1'); openRetention66('tasks'); };
        localStorage.setItem(flagKey, '1');
      }
    };
    step(1);
  }

  /* ---------- 发现页推荐位 ---------- */
  function injectDiscover() {
    const page = document.getElementById('pageWxdiscover');
    if (!page || document.getElementById('retDiscoverRow')) return;
    const row = document.createElement('div');
    row.id = 'retDiscoverRow';
    row.innerHTML = `<div class="wx-centry" style="cursor:pointer;"><span class="wx-cico"></span>任务中心 · 今日话题与热门推荐<i>›</i></div>`;
    row.onclick = () => openRetention66('discover');
    const list = page.querySelector('.wx-centry-list') || page;
    list.insertBefore(row, list.firstChild);
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    if (booted) return;
    if (!localStorage.getItem('xc_token')) return;
    const appView = document.getElementById('appView');
    if (appView && appView.classList.contains('hidden')) return;
    booted = true;
    const home = await refreshHome();
    if (!home || home.enabled === false) return;
    injectDiscover();
    injectSettingsToggle();
    setInterval(injectSettingsToggle, 3000);
    setTimeout(() => { popups(home).catch(() => {}); }, 600);
    setTimeout(() => { onboarding().catch(() => {}); }, 1600);
    // 每 3 分钟刷新聚合卡（待办/可领奖数保持新鲜）
    setInterval(() => { refreshHome().catch(() => {}); }, 180000);
  }
  setInterval(boot, 1500);
  document.addEventListener('DOMContentLoaded', boot);
})();
