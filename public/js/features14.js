/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 交友增强 / 钱包增强 / 朋友圈增强 / SVIP 中心 */
(function () {
  const A = (p, o) => api(p, o).catch(e => { toast(uiErrText38(e)); return null; });
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('💞 交友增强', openDatingPlusF14);
    add('👑 SVIP 中心', openSvipF14);
  };
  /* ---------- 交友增强 ---------- */
  window.openDatingPlusF14 = async () => {
    const rec = await A('/api/f14/dating/recommend');
    const likesMe = await A('/api/f14/dating/likes-me');
    const near = await A('/api/f14/dating/nearby');
    openModal(`<h3>💞 交友增强</h3>
      <h4>✨ 今日推荐（按兴趣+默契度）</h4>
      ${(rec || []).slice(0, 6).map(c => `<div class="board-item"><b>${esc(c.username)}</b> · 匹配度 ${c.match_pct}%${c.common_interests && c.common_interests.length ? ' · 共同兴趣：' + c.common_interests.map(esc).join('、') : ''}
        <div class="row"><button class="ghost small" onclick="superLikeF14(${c.id})">💛 超级喜欢</button><button class="ghost small" onclick="greetF14(${c.id})">👋 打招呼</button><button class="ghost small" onclick="signalF14(${c.id})">💓 心动信号</button><button class="ghost small" onclick="hideCardF14(${c.id})">不感兴趣</button></div></div>`).join('') || '<div class="empty-tip">暂无推荐（先在交友广场开卡）</div>'}
      <h4 style="margin-top:12px;">💌 谁喜欢我</h4>
      ${(likesMe || []).map(u => `<div class="board-item"><b>${esc(u.username)}</b> 喜欢了你</div>`).join('') || '<div class="empty-tip">还没有人喜欢你，去完善资料吧</div>'}
      <h4 style="margin-top:12px;">📍 同城老铁 ${near && near.region ? '（' + esc(near.region) + '）' : ''}</h4>
      ${near && near.need_region ? '<div class="empty-tip">先在资料里填地区，就能看同城</div>' : (near && near.list || []).map(u => `<div class="board-item"><b>${esc(u.username)}</b> · ${esc(u.bio || u.signature || '')}</div>`).join('') || '<div class="empty-tip">同城暂时没人开卡</div>'}
      <h4 style="margin-top:12px;">🧩 默契问答（答完匹配更准）</h4>
      <div id="quizBox"></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const qz = await A('/api/f14/dating/quiz');
    if (qz) {
      $('quizBox').innerHTML = qz.questions.map((q, i) => `<div class="field"><label>${esc(q.q)}</label><select id="qz${i}">${q.opts.map((o, j) => `<option value="${j}" ${String(qz.mine[i]) === String(j) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`).join('') +
        '<button class="primary" onclick="saveQuizF14()">保存问答</button>';
    }
  };
  window.saveQuizF14 = async () => {
    const answers = {}; for (let i = 0; i < 5; i++) answers[i] = Number($('qz' + i).value);
    const r = await A('/api/f14/dating/quiz', { method: 'POST', body: { answers } });
    if (r) { toast('🧩 已保存，推荐会更准'); openDatingPlusF14(); }
  };
  window.superLikeF14 = async (id) => { const r = await A('/api/f14/dating/super-like', { method: 'POST', body: { toId: id } }); if (r) toast('💛 超级喜欢已送出'); };
  window.greetF14 = async (id) => { const r = await A('/api/f14/dating/greet', { method: 'POST', body: { toId: id, tpl: Math.floor(Math.random() * 3) } }); if (r) toast('👋 招呼已发到对方私聊'); };
  window.signalF14 = async (id) => { const r = await A('/api/f14/dating/signal', { method: 'POST', body: { toId: id } }); if (r) toast('💓 心动信号已发出'); };
  window.hideCardF14 = async (id) => { const r = await A('/api/f14/dating/hide', { method: 'POST', body: { toId: id } }); if (r) openDatingPlusF14(); };
  /* ---------- SVIP 专属中心（五区重做：身份铭牌/月度礼包/表情权益/功能开关/访客记录） ----------
     控件全换新规范：开关一律可拖拽 iOS 开关且连真实后端 flag；自动生效类权益只展示状态、不摆假开关；
     礼包领取后原地重渲染（按钮变「已领取」置灰），不再出现领完还能再点。 */
  window.openSvipF14 = async () => {
    /* (34) 加固：子接口并行拉取，缩短打开耗时与弹窗被其它定时弹窗抢占的窗口；
       任一子接口失败只降级对应分区；整体渲染异常时给兜底弹窗，绝不点开无反应/闪退。 */
    const st = await A('/api/f14/svip/state');
    if (!st) { toast('SVIP 中心加载失败，请稍后再试'); return; }
    const isSvip = !!st.is_svip;
    const [plaque, stickers, loanRate, aiSt] = await Promise.all([
      isSvip ? A('/api/f14/svip/plaque') : Promise.resolve(null),
      isSvip ? A('/api/f14/svip/stickers') : Promise.resolve(null),
      isSvip ? A('/api/f14/svip/loan-rate') : Promise.resolve(null),
      A('/api/ai/status'),
    ]);
    try {
    const pt = (st && st.particle) || { on: false, level: 2 };
    const lock = isSvip ? '' : ' disabled';
    const swRow = (name, desc, id, on) => `<div class="svip-row"><div class="sr-main"><div class="sr-name">${name}${isSvip ? '' : ' <span class="t-note">🔒 SVIP 专属</span>'}</div><div class="sr-desc">${desc}</div></div>
      <input type="checkbox" class="ios-sw" id="${id}" ${on ? 'checked' : ''}${lock}></div>`;
    openModal(`<h3><span class="ic-crown"></span> SVIP 专属中心</h3>
      <div class="svip-sec-t">身份铭牌</div>
      <div class="svip-plaque"><div style="font-size:17px; font-weight:800;"><span class="ic-crown"></span> ${esc(plaque ? plaque.plaque : 'SVIP 至尊铭牌')}</div>
        <div style="font-size:12.5px; opacity:.9; margin-top:4px; line-height:1.6;">${isSvip ? esc(plaque ? plaque.desc : '尊贵身份象征，展示在主页与空间') + (st.vip_until ? ' · 有效期至 ' + new Date(st.vip_until).toLocaleDateString('zh-CN') : '') : '开通 SVIP 后解锁：至尊铭牌、月度礼包、皇室猫咪表情包、借款利率 9 折、隐身访问、隐藏已读回执、清空访客记录、专属区免费领。'}</div></div>
      <div class="svip-sec-t">月度礼包</div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">月度礼包</div><div class="sr-desc">¥20 + 30 成长值，每月可领一次</div></div>
        ${isSvip ? (st.gift_claimed ? '<span class="et-done">' + ic20('check', 12) + ' 本月已领取</span>' : '<button class="primary small" onclick="svipGiftF14()">领取本月礼包</button>') : '<button class="primary small" disabled>领取本月礼包</button>'}</div>
      <div class="svip-sec-t">表情权益</div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">皇室猫咪表情包</div><div class="sr-desc">${isSvip && stickers ? esc(stickers.pack || '') + '：' + (stickers.stickers || []).join(' ') : 'SVIP 专属表情包，开通后自动加入表情面板'}</div></div></div>
      <div class="svip-sec-t">功能开关</div>
      ${swRow('隐身访问', '看别人主页不留访客记录', 'svStealth', !!(st && st.stealth))}
      ${swRow('隐藏已读回执', '对方看不到你的已读状态', 'svHideRead', !!(st && st.hide_read))}
      <div class="svip-row"><div class="sr-main"><div class="sr-name">粒子消散</div><div class="sr-desc">撤回自己消息、进入聊天、点赞、打开主页、关闭弹窗、删除动态时，元素化作蓝金粒子消散/迸发；留言墙 SVIP 卡的鎏金粒随强度浮动（HarmonyOS 风格）${isSvip ? '' : ' · 🔒 SVIP 专属，普通用户为普通淡出'}</div></div>
        <input type="checkbox" class="ios-sw" id="svParticle" ${pt.on ? 'checked' : ''}${lock}></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">粒子强度</div><div class="sr-desc">弱 / 均衡 / 强，粒子数随设备性能自动降级</div></div>
        <span class="pt-levels">${[1, 2, 3].map(lv => `<button class="${pt.level === lv ? 'on' : ''}" onclick="svipParticleLevelF14(${lv})"${lock}>${['', '弱', '均衡', '强'][lv]}</button>`).join('')}</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">借款利率折扣</div><div class="sr-desc">${loanRate ? esc(loanRate.discount) + '（当前 ' + esc(loanRate.rate_pct) + '%/分钟）' : '借款利率 9 折（27%/分钟），借款时自动生效，无需开关'}</div></div><span class="et-done">${isSvip ? '已生效' : '未开通'}</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">成长加速</div><div class="sr-desc">每日登录成长 ×3（VIP ×2），自动生效</div></div><span class="et-done">${isSvip ? '已生效' : '未开通'}</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">好友与分组上限</div><div class="sr-desc">好友不限量 · 好友分组上限 50 个（普通 10 / VIP 20）</div></div><span class="et-done">${isSvip ? '已生效' : '未开通'}</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">多选消息合并转发</div><div class="sr-desc">聊天里长按消息选「多选」，勾多条后点「合并转发」，打包成一张聊天记录卡发到任意会话</div></div><span class="et-done">已上线</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">反馈优先处理</div><div class="sr-desc">你在反馈中心提交的工单会进入 SVIP 优先队列，后台置顶并带鎏金优先标，优先处理</div></div><span class="et-done">${isSvip ? '已生效' : '未开通'}</span></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">交友广场优先展示</div><div class="sr-desc">你的交友卡片在交友广场里优先靠前展示，并带 SVIP 鎏金标</div></div><span class="et-done">${isSvip ? '已生效' : '未开通'}</span></div>
      <div class="svip-sec-t">AI 与特效专区（SVIP 专属开关）</div>
      ${isSvip ? `
      <div class="svip-row"><div class="sr-main"><div class="sr-name">智能 AI 模式</div><div class="sr-desc">AI 好友、AI 管家、识图、写作工具等全部 AI 功能的总开关（与设置页同一开关，多端同步）${aiSt && !aiSt.configured ? ' · 当前管理员尚未配置 AI 服务，开启后待配置完成即可用' : ''}</div></div>
        <input type="checkbox" class="ios-sw" id="svAiMode34" ${aiSt && aiSt.ai_enabled ? 'checked' : ''}></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">AI 代付授权</div><div class="sr-desc">${aiSt && aiSt.pay && aiSt.pay.on ? '已开启：单笔上限 ¥' + ((aiSt.pay.single_cents || 0) / 100) + ' · 每日上限 ¥' + ((aiSt.pay.daily_cents || 0) / 100) : '未开启：在设置页「AI 代付授权」里开启并设置额度，AI 才能代你购买商城商品/模拟炒股（转账与红包永远需你确认）'}</div></div>
        <button class="ghost small" onclick="closeModal(); switchNav('settings')">去设置</button></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">粒子消散强度</div><div class="sr-desc">与上方「粒子强度」为同一设置：弱 8–15 / 均衡 18–32 / 强 35–55 个粒子，删除/撤回/销毁时触发</div></div>
        <span class="et-done">${['', '弱', '均衡', '强'][pt.level || 2]}</span></div>`
      : `<div class="svip-row"><div class="sr-main"><div class="sr-name">SVIP 专属开关专区</div><div class="sr-desc">智能 AI 模式、AI 代付、粒子消散强度等 SVIP 专属开关都在这里集中管理。开通 SVIP 后即可使用。</div></div>
        <button class="primary small" onclick="openMembership()">开通 SVIP</button></div>`}
      <div class="svip-sec-t">访客记录</div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">清空访客记录</div><div class="sr-desc">当前共有 ${st ? st.visitor_count : 0} 条访客记录，清空后「谁看过我」归零</div></div>
        <button class="ghost small" onclick="svipClearVisitorsF14()"${lock}>一键清空</button></div>
      <div class="svip-row"><div class="sr-main"><div class="sr-name">SVIP 专属区</div><div class="sr-desc">星河头像框 / 至尊称号 / 龙凤入场特效，SVIP 免费领（在商城专属区展示）</div></div></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`, { keepCenter: true });
    const bind = (id, kind) => { const el = $(id); if (el) el.addEventListener('change', () => svipToggleF14(kind, el.checked, el)); };
    bind('svStealth', 'stealth'); bind('svHideRead', 'hide-read');
    const aiSw = $('svAiMode34');
    if (aiSw) aiSw.addEventListener('change', async () => {
      const r = await A('/api/ai/prefs', { method: 'PUT', body: { ai_enabled: aiSw.checked } });
      if (!r) { aiSw.checked = !aiSw.checked; return; }
      toast('智能 AI 模式已' + (aiSw.checked ? '开启' : '关闭'));
      if (window.patchAiStatus34) patchAiStatus34({ ai_enabled: aiSw.checked });
      if (window.refreshAiEntries34) refreshAiEntries34();
    });
    const pv = $('svParticle');
    if (pv) pv.addEventListener('change', async () => {
      const r = await A('/api/f14/svip/particle', { method: 'POST', body: { on: pv.checked, level: pt.level || 2 } });
      if (!r) { pv.checked = !pv.checked; return; }
      if (window.refreshParticleState) refreshParticleState();
      toast(pv.checked ? '粒子消散已开启' : '粒子消散已关闭');
    });
    } catch (e) {
      openModal('<h3>SVIP 专属中心</h3><p class="b-meta">页面渲染遇到问题，已为你打开简化版。你的 SVIP 状态：' + (isSvip ? '已开通' : '未开通') + '。</p><div class="m-row"><button class="primary" onclick="openMembership()">会员中心</button><button class="ghost" onclick="closeModal()">关闭</button></div>', { keepCenter: true });
    }
  };
  window.svipParticleLevelF14 = async (lv) => {
    const r = await A('/api/f14/svip/particle', { method: 'POST', body: { on: true, level: lv } });
    if (!r) return;
    if (window.refreshParticleState) refreshParticleState();
    openSvipF14();
  };
  window.svipGiftF14 = async () => {
    const r = await A('/api/f14/svip/monthly-gift', { method: 'POST', body: {} });
    if (r) { toast(r.msg); openSvipF14(); /* 原地重渲染：按钮立即变「本月已领取」 */ }
  };
  window.svipToggleF14 = async (kind, on, el) => {
    const r = await A('/api/f14/svip/' + kind, { method: 'POST', body: { on } });
    if (!r) { if (el) el.checked = !on; return; }
    toast('已' + (on ? '开启' : '关闭'));
  };
  window.svipClearVisitorsF14 = async () => {
    const r = await A('/api/f14/svip/clear-visitors', { method: 'POST', body: {} });
    if (r) { toast('🧹 访客记录已清空'); openSvipF14(); /* 原地刷新访客数 */ }
  };
  /* ---------- 钱包增强（挂到钱包弹窗） ---------- */
  const _bw = $('btnWallet');
  if (_bw) {
    const old = _bw.onclick;
    _bw.onclick = async () => {
      if (old) await old();
      setTimeout(async () => {
        /* (38·G) 区块故障隔离：本功能区渲染异常只降级本块，不影响钱包整页 */
        try {
        const hero = document.querySelector('.wallet-hero');
        if (!hero || $('walletPlusF14')) return;
        const budget = await A('/api/f14/wallet/budget');
        const rp = await A('/api/f14/wallet/redpacket-stats');
        const div = document.createElement('div');
        div.id = 'walletPlusF14';
        /* (31) 功能图标区：第一行四项玻璃子卡（代付请求/亲密付/月度预算/汇率换算），第二行两项（导出账单/搜账单）；
           提示行数字全部来自真实账单聚合接口，接口没返回（聚合不到）就整项不显示，绝不编数字。 */
        const hintParts = [];
        if (budget) hintParts.push('本月预算：' + (budget.budget_cents ? '¥' + (budget.budget_cents / 100).toFixed(0) + '，' : '') + '已花 ¥' + ((budget.spent_cents || 0) / 100).toFixed(2));
        if (rp) hintParts.push('红包统计：发出 ' + rp.sent_count + ' 个 / 收到 ' + rp.got_count + ' 个');
        div.innerHTML = `<div class="wp-func-row31">
          <button type="button" class="wp-func-cell31" onclick="payReqF14()"><span class="wp-cell-ic">${ic20('card', 23)}</span>代付请求</button>
          <button type="button" class="wp-func-cell31" onclick="intimateF14()"><span class="wp-cell-ic">${ic20('heart', 23)}</span>亲密付</button>
          <button type="button" class="wp-func-cell31" onclick="budgetF14()"><span class="wp-cell-ic">${ic20('target', 23)}</span>月度预算</button>
          <button type="button" class="wp-func-cell31" onclick="ratesF14()"><span class="wp-cell-ic">${ic20('exchange', 23)}</span>汇率换算</button>
        </div>
        <div class="wp-func-row31 wp-func-row2-31">
          <button type="button" class="wp-func-cell31" onclick="exportBillsF14()"><span class="wp-cell-ic">${ic20('download', 23)}</span>导出账单</button>
          <button type="button" class="wp-func-cell31" onclick="searchBillsF14()"><span class="wp-cell-ic">${ic20('search', 23)}</span>搜账单</button>
        </div>
        ${hintParts.length ? `<div class="wp-meta">${hintParts.join(' · ')}</div>` : ''}`;
        /* (31) 锚点与 f5 块同为支付设置行之后；本块延时注入会落在 f5 块之前，顺序为 功能区→提示行→横幅/服务/信誉 */
        const anchor31 = document.getElementById('walletPaySetRow') || hero;
        anchor31.after(div);
        } catch (e) {
          try {
            const hero2 = document.querySelector('.wallet-hero');
            if (hero2 && !$('walletPlusF14')) {
              const ph = document.createElement('div');
              ph.className = 'w38-block-fallback';
              ph.textContent = '钱包扩展功能暂时不可用，余额与明细不受影响';
              (document.getElementById('walletPaySetRow') || hero2).after(ph);
            }
          } catch {}
        }
      }, 350);
    };
  }
  window.exportBillsF14 = async () => {
    const token = localStorage.getItem('xc_token');
    const r = await fetch('/api/f14/wallet/export.csv', { headers: { Authorization: 'Bearer ' + token } });
    const blob = await r.blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'wallet-bills.csv'; a.click();
    toast('⬇️ 账单已导出 CSV');
  };
  window.searchBillsF14 = async () => {
    const q = await uiPrompt('输入关键词搜账单（备注/类型）：'); if (q === null) return;
    const rows = await A('/api/f14/wallet/search?q=' + encodeURIComponent(q));
    openModal('<h3>账单搜索</h3>' + ((rows || []).map(t => `<div class="board-item">${new Date(t.created_at).toLocaleString()} · ${esc(t.type)} · <b>${t.amount_cents >= 0 ? '+' : ''}¥${(t.amount_cents / 100).toFixed(2)}</b> · ${esc(t.note || '')}</div>`).join('') || '<div class="empty-tip">没找到</div>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.budgetF14 = async () => {
    const yuan = await uiPrompt('设置本月消费预算（元）：'); if (yuan === null) return;
    const r = await A('/api/f14/wallet/budget', { method: 'POST', body: { yuan: Number(yuan) } });
    if (r) toast('🎯 预算已设置，在钱包页能看进度');
  };
  window.ratesF14 = async () => {
    const d = await A('/api/f14/wallet/rates'); if (!d) return;
    const yuan = Number(await uiPrompt('输入人民币金额换算：', { def: '100' }) || 0);
    openModal('<h3>💱 汇率换算（演示汇率）</h3>' + Object.entries(d.rates).map(([k, v]) => `<div class="board-item">¥${yuan} ≈ ${(yuan * v).toFixed(2)} ${k}</div>`).join('') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.payReqF14 = async () => {
    const d = await A('/api/f14/pay-request'); if (!d) return;
    openModal(`<h3>🧾 代付请求</h3>
      <h4>请我代付的</h4>${(d.incoming || []).map(p => `<div class="board-item"><b>${esc(p.from_name)}</b> 请你代付 ¥${(p.amount_cents / 100).toFixed(2)}（${esc(p.note || '')}）· ${p.status}${p.status === 'pending' ? ` <button class="primary small" onclick="payForF14(${p.id})">帮他付</button>` : ''}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <h4 style="margin-top:10px;">我发起的</h4>${(d.outgoing || []).map(p => `<div class="board-item">请 <b>${esc(p.to_name)}</b> 代付 ¥${(p.amount_cents / 100).toFixed(2)} · ${p.status}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="row"><input id="prUid" type="number" placeholder="好友 ID" style="flex:1;"><input id="prYuan" type="number" placeholder="金额元" style="flex:1;"><input id="prNote" placeholder="备注" style="flex:1;"><button class="primary" onclick="createPayReqF14()">发起</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.createPayReqF14 = async () => { const r = await A('/api/f14/pay-request', { method: 'POST', body: { toId: Number($('prUid').value), yuan: Number($('prYuan').value), note: $('prNote').value } }); if (r) { toast('🧾 代付请求已发出'); payReqF14(); } };
  window.payForF14 = async (id) => { const pw = await pinPadAsk({ title: '代付确认' }); if (pw === null) return; const r = await A('/api/f14/pay-request/' + id + '/pay', { method: 'POST', body: { pay_password: pw } }); if (r) { toast('✅ 已代付'); payReqF14(); } };
  window.intimateF14 = async () => {
    const d = await A('/api/f14/intimate'); if (!d) return;
    openModal(`<h3>💞 亲密付（授权好友在额度内用你的钱包）</h3>
      <h4>我授权的</h4>${(d.granted || []).map(g => `<div class="board-item"><b>${esc(g.friend_name)}</b>：额度 ¥${(g.limit_cents / 100).toFixed(2)}，已用 ¥${(g.used_cents / 100).toFixed(2)}</div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <h4 style="margin-top:10px;">授权给我的</h4>${(d.received || []).map(g => `<div class="board-item"><b>${esc(g.owner_name)}</b> 的亲密付：剩余 ¥${((g.limit_cents - g.used_cents) / 100).toFixed(2)} <button class="primary small" onclick="useIntimateF14(${g.owner_id})">用一笔</button></div>`).join('') || '<div class="empty-tip">暂无</div>'}
      <div class="row"><input id="imUid" type="number" placeholder="好友 ID" style="flex:1;"><input id="imYuan" type="number" placeholder="额度元" style="flex:1;"><button class="primary" onclick="grantIntimateF14()">授权</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.grantIntimateF14 = async () => { const pw = await pinPadAsk({ title: '亲密付授权确认', sub: '输入支付密码确认授权额度' }); if (pw === null) return; const r = await A('/api/f14/intimate/grant', { method: 'POST', body: { friendId: Number($('imUid').value), yuan: Number($('imYuan').value), pay_password: pw } }); if (r) { toast('💞 已授权'); intimateF14(); } };
  window.useIntimateF14 = async (ownerId) => { const yuan = await uiPrompt('用亲密付转给自己多少元？'); if (yuan === null) return; const pw = await pinPadAsk({ title: '亲密付确认', sub: '输入你自己的支付密码确认' }); if (pw === null) return; const r = await A('/api/f14/intimate/use', { method: 'POST', body: { ownerId, yuan: Number(yuan), pay_password: pw } }); if (r) { toast('✅ 亲密付到账'); intimateF14(); } };
  /* ---------- 朋友圈增强：动态卡片加 置顶/收藏 按钮 ---------- */
  const _rm = renderMsg;
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.openMomentFavsF14 = async () => {
    /* fix1300 现行动动态收藏走 favMoment→/api/favorites(kind=moment)，旧列表只读 f14 表恒空；两源合并展示 */
    const [rows, favs] = await Promise.all([
      A('/api/f14/moments/favs').catch(() => []),
      A('/api/favorites?kind=moment').catch(() => []),
    ]);
    const legacy = (rows || []).map(m => `<div class="board-item"><b>${esc(m.username)}</b>：${esc(String(m.content || '').slice(0, 80))}</div>`);
    const cur = (Array.isArray(favs) ? favs : []).map(f => { const s = f.snapshot || {}; return `<div class="board-item">${esc(String(s.content || '(图片动态)').slice(0, 80))}</div>`; });
    openModal('<h3>⭐ 我收藏的动态</h3>' + ((cur.concat(legacy).join('')) || '<div class="empty-tip">还没有收藏，在动态上点「收藏」就会出现在这里</div>') + '<div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  const _ot2 = openTools;
  openTools = function () {
    _ot2();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '⭐ 收藏的动态'; b.onclick = openMomentFavsF14; box.appendChild(b);
    const d = document.createElement('button'); d.className = 'ghost'; d.textContent = '📝 动态草稿箱'; d.onclick = openDraftsF14; box.appendChild(d);
  };
  window.openDraftsF14 = async () => {
    const rows = await A('/api/f14/moments/drafts');
    openModal('<h3>📝 动态草稿箱</h3>' + ((rows || []).map(dr => `<div class="board-item">${esc(dr.content || '(图)')} <button class="ghost small" onclick="delDraftF14(${dr.id})">删除</button></div>`).join('') || '<div class="empty-tip">暂无草稿，在发布框写一半点「存草稿」</div>') +
      '<div class="row"><input id="draftTxt" placeholder="写点什么存草稿" style="flex:1;"><button class="primary" onclick="saveDraftF14()">存草稿</button></div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  window.saveDraftF14 = async () => { const r = await A('/api/f14/moments/drafts', { method: 'POST', body: { content: $('draftTxt').value } }); if (r) openDraftsF14(); };
  window.delDraftF14 = async (id) => { if (!await uiConfirm('删除这篇草稿？', { danger: true, okText: '删除' })) return; await A('/api/f14/moments/drafts/' + id, { method: 'DELETE' }); openDraftsF14(); };
})();
