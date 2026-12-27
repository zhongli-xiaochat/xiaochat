/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮前端：钱包乐园（贷款/信誉分/存钱罐/理财/AA/码/统计）+ 好玩功能 + QQ空间 */
(function () {
  const F5 = '/api/f5';
  async function f5(path, opts) { try { return await api(F5 + path, opts); } catch (e) { toast(uiErrText38(e)); return null; } }
  const Y = c => '¥' + (c / 100).toFixed(2);
  /* ---------- 钱包主页注入功能宫格 ---------- */
  const _walletClick = $('btnWallet').onclick;
  $('btnWallet').onclick = async () => {
    await _walletClick();
    const hero = document.querySelector('#modalBox .wallet-hero');
    if (!hero) return;
    /* (38·G) 区块故障隔离：本宫格块渲染异常只降级本块（占位提示），绝不拖垮钱包整页 */
    let grid = null;
    try {
    const sec = await f5('/bill-stats');
    const loan = await api('/api/loan/me').catch(() => null);
    grid = document.createElement('div');
    grid.innerHTML = `
    ${sec && sec.alerts && sec.alerts.length ? `<div class="wp-alert">${ic20('bell', 14)} ${esc(sec.alerts[0].text)}</div>` : ''}
    <div class="wp-sec">钱包服务</div>
    <div class="wp-service-card31">
    <div class="wp-grid wp-grid-plain31">
      <button type="button" class="wp-cell" onclick="openLoanF5()"><span class="wp-cell-ic">${ic20('landmark', 23)}</span>贷款</button>
      <button type="button" class="wp-cell" onclick="openJarsF5()"><span class="wp-cell-ic">${ic20('save', 23)}</span>存钱罐</button>
      <button type="button" class="wp-cell" onclick="openFinF5()"><span class="wp-cell-ic">${ic20('chart', 23)}</span>零钱理财</button>
      <button type="button" class="wp-cell" onclick="openSplitF5()"><span class="wp-cell-ic">${ic20('list', 23)}</span>AA分账</button>
      <button type="button" class="wp-cell" onclick="openCodesF5()"><span class="wp-cell-ic">${ic20('qr', 23)}</span>收款码</button>
      <button type="button" class="wp-cell" onclick="openBillStatsF5()"><span class="wp-cell-ic">${ic20('news', 23)}</span>账单统计</button>
      <button type="button" class="wp-cell" onclick="openSpinF5()"><span class="wp-cell-ic">${ic20('wheel', 23)}</span>每日一抽</button>
      <button type="button" class="wp-cell" onclick="openCreditF5()"><span class="wp-cell-ic">${ic20('shield', 23)}</span>信誉分</button>
    </div>
    </div>
    ${loan ? `<div class="wp-credit wp-credit-card31" onclick="openCreditF5()" style="cursor:pointer;">${ic20('shield', 15)} 信誉分 <b>${loan.score}</b>｜${loan.limit_unlimited ? '可借额度 <b>无限制</b>' : `可借额度 <b>${Y(loan.available_cents)}</b> / ${Y(loan.limit_cents)}`}${loan.frozen && loan.frozen.spend ? ' · <span style="color:#e64340;">信誉过低，支出冻结中</span>' : ''}</div>` : ''}`;
    } catch (e) {
      const ph = document.createElement('div');
      ph.className = 'w38-block-fallback';
      ph.textContent = '钱包服务暂时不可用，余额与明细不受影响';
      const anchor31x = document.getElementById('walletPaySetRow') || hero;
      anchor31x.after(ph);
      return;
    }
    /* (31) 注入锚点：余额卡下方的「支付设置」行之后（无该行时退回 hero 之后），保证顺序为 余额卡→支付设置行→功能区(f14)→横幅/服务/信誉→明细 */
    if (grid) {
      const anchor31 = document.getElementById('walletPaySetRow') || hero;
      anchor31.after(grid);
    }
  };
  /* ---------- 贷款 ---------- */
  window.openLoanF5 = async () => {
    openModal('<h3>小聊借呗</h3><div class="empty-tip">正在打开…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    const d = await api('/api/loan/me').catch(e => { toast(uiErrText38(e)); return null; }); if (!d) { closeModal(); return; }
    const limitTxt = d.limit_unlimited ? '无限制' : Y(d.limit_cents);
    const availTxt = d.limit_unlimited ? '无限制' : Y(d.available_cents);
    const srcTxt = d.limit_unlimited ? (d.limit_source === 'code' ? '邀请码解锁 · 无限制' : d.limit_source === 'admin' ? '管理员设定 · 无限制' : '默认无上限') : d.limit_source === 'code' ? '邀请码解锁 ' + Y(d.limit_cents) : d.limit_source === 'admin' ? '管理员设定 ' + Y(d.limit_cents) : '基础额度 ' + Y(d.limit_cents);
    openModal(`<h3>小聊借呗</h3>
    <div class="board-item" style="text-align:center;">信誉分 <b style="font-size:19px;">${d.score}</b> · 可用额度 <b style="font-size:19px;">${availTxt}</b><div class="b-meta">当前额度 ${limitTxt}（${srcTxt}）· 已借 ${Y(d.used_cents)}<br>${d.rate_mode === 'minute' ? '每分钟利率 ' + d.rate_per_minute_pct + '%（借¥1000每分钟利息¥' + (1000 * d.rate_per_minute_pct / 100).toFixed(2) + '，单利不滚利）' : '日利率 ' + (d.rate_per_day_pct != null ? d.rate_per_day_pct : d.rate_pct) + '%（年化 ' + (d.annual_rate_pct || '') + '%，单利不滚利）'} · 期限 ${d.term_days} 天 · 逾期冻结账户<br>举例：借 ¥1000，${d.rate_mode === 'minute' ? '借60分钟利息¥' + (1000 * d.rate_per_minute_pct / 100 * 60).toFixed(2) : d.term_days + ' 天到期应还 ¥' + (1000 + 1000 * (d.rate_per_day_pct != null ? d.rate_per_day_pct : d.rate_pct) / 100 * d.term_days).toFixed(2)}</div></div>
    ${d.account_frozen ? '<div class="board-item" style="color:#f43f5e;">⛔ 账户已因贷款逾期冻结：还清全部欠款自动解冻</div>' : ''}
    <div style="display:flex;flex-direction:column;gap:8px"><button class="ghost" onclick="redeemLoanCodeF7()">输入邀请码解锁高额度</button><button class="ghost" onclick="openOrdersF7()">先享后付订单</button></div>
    <label class="field"><span class="field-label">借款金额（元）${d.limit_unlimited ? '· 额度无限制' : '· 最多 ' + Y(d.available_cents)}</span><input class="field-input" id="lnAmt" type="number" inputmode="decimal" placeholder="请输入金额" value="1000"></label>
    <div class="board-item" id="lnPlan"></div>
    <label class="field"><span class="field-label">支付密码</span><input class="field-input" id="lnPw" type="password" maxlength="6" placeholder="请输入6位支付密码"></label>
    <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin:8px 0"><input type="checkbox" id="lnAgree"> 我已阅读还款计划</label>
    <div class="row"><button type="button" class="primary" id="lnGo" disabled>确认借款</button></div>
    <h4 style="margin:12px 0 6px;">我的贷款</h4>
    ${(d.loans || []).map(l => l.status === 'repaid'
      ? `<div class="board-item" data-ln-row="${l.id}" style="cursor:pointer;" onclick="openLoanDetailF5(${l.id})"><b>${Y(l.principal_cents)}</b> · ✅ 已结清 <span class="b-meta" style="float:right;">详情 ›</span></div>`
      : `<div class="board-item" data-ln-row="${l.id}"><b>${Y(l.principal_cents)}</b> · ${l.status === 'overdue' ? '🔴 已逾期 ' + l.overdue_days + ' 天' : '🟢 还款中'}<div class="b-meta">到期 ${new Date(l.due_at).toLocaleDateString('zh-CN')} · 已还 ${Y(l.repaid_cents)} · <span class="ln-live" data-p="${l.principal_cents}" data-r="${l.rate_bp == null ? 5 : Math.max(0,l.rate_bp)}" data-mode="${l.rate_mode || 'day'}" data-b="${l.borrowed_at}" data-paid="${l.repaid_cents || 0}">已借 <span class="ln-elapsed"></span> · 利息 <span class="ln-int">${Y(l.interest_cents || 0)}</span>（${l.rate_mode === 'minute' ? '每分钟利率 ' + (l.rate_bp / 100) + '%' : '日利率 ' + (l.rate_per_day_pct != null ? l.rate_per_day_pct : l.rate_pct) + '%'}）· 待还 <b class="ln-owed">${Y(l.owed_cents || 0)}</b></span> <button class="ghost small" onclick="repayF5(${l.id}, ${l.owed_cents || 0})">还款</button></div></div>`).join('') || '<div class="empty-tip">暂无贷款</div>'}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    bindPinField($('lnPw'), '借款确认 · 支付密码');
    /* 在贷利息每秒本地刷新显示（口径与服务端一致：本金 × 每分钟利率 × 分钟数(按秒折算)；结算以后端为准） */
    if (window._lnTimer) clearInterval(window._lnTimer);
    window._lnTimer = setInterval(() => {
      const nodes = document.querySelectorAll('.ln-live');
      if (!nodes.length) { clearInterval(window._lnTimer); window._lnTimer = null; return; }
      const now = Date.now();
      nodes.forEach(n => {
        const p = Number(n.dataset.p), r = Number(n.dataset.r), b = Number(n.dataset.b), paid = Number(n.dataset.paid);
        const mins = Math.max(0, (now - b) / 60000);
        const interest = Math.floor(p * r / 10000 * (n.dataset.mode === 'minute' ? mins : mins / 1440)); /* fix1297 按本笔计息方式,高利率不截断 */
        const intEl = n.querySelector('.ln-int'), owedEl = n.querySelector('.ln-owed'), elEl = n.querySelector('.ln-elapsed');
        if (intEl) intEl.textContent = Y(interest);
        if (owedEl) owedEl.textContent = Y(Math.max(0, p + interest - paid));
        if (elEl) elEl.textContent = mins < 1 ? Math.floor(mins * 60) + ' 秒' : mins < 60 ? mins.toFixed(1) + ' 分钟' : (mins / 60).toFixed(1) + ' 小时';
      });
    }, 1000);
    const renderPlan1246 = () => { const amt = Number($('lnAmt').value) || 0; const rate = d.rate_per_day_pct != null ? d.rate_per_day_pct : d.rate_pct;
      $('lnPlan').innerHTML = d.rate_mode === 'minute'
        ? '<b>还款计划</b><div class="b-meta">借款金额 ¥' + amt.toFixed(2) + '<br>期限 ' + d.term_days + ' 天<br>每分钟利率 ' + d.rate_per_minute_pct + '%<br>每分钟利息 ¥' + (amt * d.rate_per_minute_pct / 100).toFixed(2) + '，借60分钟利息 ¥' + (amt * d.rate_per_minute_pct / 100 * 60).toFixed(2) + '</div>'
        : '<b>还款计划</b><div class="b-meta">借款金额 ¥' + amt.toFixed(2) + '<br>期限 ' + d.term_days + ' 天<br>日利率 ' + rate + '%<br>到期应还 ¥' + (amt + amt * rate / 100 * d.term_days).toFixed(2) + '</div>'; };
    $('lnAmt').addEventListener('input', renderPlan1246); renderPlan1246();
    $('lnAgree').addEventListener('change', e => { $('lnGo').disabled = !e.target.checked; });
    $('lnGo').onclick = async () => {
      const btn = $('lnGo'); if (btn.disabled && btn.dataset.busy236) return;
      if (!$('lnAgree').checked) { toast('还差一步：勾选「我已阅读还款计划」后才能确认借款'); return; }
      const amtYuan = Number($('lnAmt').value);
      if (!amtYuan || amtYuan < 1) { toast('借款金额至少 ¥1'); $('lnAmt').focus(); return; }
      if (!/^\d{6}$/.test($('lnPw').value || '')) { toast('先输入 6 位支付密码'); $('lnPw').click(); return; }
      btn.dataset.busy236 = '1'; btn.disabled = true; const oldTxt = btn.textContent; btn.textContent = '正在借款…';
      try {
        const r = await api('/api/loan/borrow', { method: 'POST', timeout: 20000, body: { amount_cents: Math.round(amtYuan * 100), pay_password: $('lnPw').value } });
        if (r && r.pending) toast('已提交审批，批准后放款');
        else toast('已到账 ¥' + amtYuan.toFixed(2));
        if (window.refreshMeStatus) refreshMeStatus(true);
        await openLoanF5();
      } catch (e) { toast(uiErrText38(e) || '借款失败，请重试'); }
      finally { const b2 = $('lnGo'); if (b2) { delete b2.dataset.busy236; b2.disabled = !$('lnAgree') || !$('lnAgree').checked; b2.textContent = oldTxt; } }
    };
  };
  /* 已结清贷款详情：静态信息 + 历史账单逐笔（借/还明细与钱包账单同源）；结清后不再显示任何滚动数字 */
  window.openLoanDetailF5 = async (id) => {
    const d = await api('/api/loan/' + id + '/history').catch(e => { toast(uiErrText38(e)); return null; }); if (!d) return;
    const l = d.loan;
    openModal(`<h3>🏦 贷款详情 #${l.id}</h3>
    <div class="board-item">借款本金 <b>${Y(l.principal_cents)}</b> · ${l.status === 'repaid' ? '✅ 已结清' : l.status === 'overdue' ? '🔴 已逾期' : '🟢 还款中'}
      <div class="b-meta">借款时间 ${new Date(l.borrowed_at).toLocaleString('zh-CN')} · 原定到期 ${new Date(l.due_at).toLocaleDateString('zh-CN')} · 日利率 ${l.rate_per_day_pct != null ? l.rate_per_day_pct : l.rate_pct}%（单利）</div>
      ${l.status === 'repaid' ? `<div class="b-meta">累计已还 ${Y(l.repaid_cents)}（其中利息 ${Y(l.interest_cents || 0)}）· 已结清，利息已停止计算</div>` : ''}</div>
    <h4 style="margin:12px 0 6px;">历史账单（借 / 还明细）</h4>
    ${(d.txns || []).map(t => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${t.type === 'loan_in' ? '💰 借款到账' : '💳 还款'}<div class="b-meta">${new Date(t.created_at).toLocaleString('zh-CN')} · ${esc(t.note || '')}</div></span><b>${t.amount_cents >= 0 ? '+' : ''}${Y(t.amount_cents)}</b></div>`).join('') || '<div class="empty-tip">暂无账单记录</div>'}
    <div class="m-row"><button class="ghost" onclick="openLoanF5()">返回贷款</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  /* 还款（冻结报价版）：先向服务端领冻结报价 → 确认页展示冻结应还额 + 60 秒倒计时（期间利息停涨）
     → PIN 确认按冻结数结算 → 成功后原地把该笔行更新为已结清/剩余欠款，不退出页面、不重进 */
  window.repayF5 = async (id, remain) => {
    /* v1.23.59：报价过期自动刷新并保留输入金额，不再跳回列表让用户重来；
       确认按钮防连点；PIN 取消留在本页；服务端 QUOTE_EXPIRED 自动重领一次。 */
    let q = null, cd = null, busy1292 = false, keepAmt1292 = null;
    const loadQuote = async () => {
      q = await api('/api/loan/repay-quote', { method: 'POST', body: { loanId: id } });
      render1292();
    };
    const render1292 = () => {
      const amtVal = keepAmt1292 != null ? keepAmt1292 : (q.owed_cents / 100).toFixed(2);
      openModal(`<h3>💳 确认还款</h3>
      <div class="board-item" style="text-align:center;">应还总额（已冻结）<div style="font-size:26px; font-weight:800; margin:4px 0;">${Y(q.owed_cents)}</div>
      <div class="b-meta">其中利息 ${Y(q.interest_cents)} · 冻结剩余 <b id="lnqCd">60</b> 秒，期间利息停涨，按此数结算</div></div>
      <div class="field"><label>还款金额（元，可部分还款；剩余 = 冻结额 − 本次实还）</label><input id="lnqAmt" type="number" inputmode="decimal" value="${amtVal}"></div>
      <div class="row"><button class="primary" id="lnqGo" style="flex:1;">确认还款</button></div>
      <div class="m-row"><button class="ghost" onclick="openCreditF5()">全部欠款一起还</button><button class="ghost" onclick="openLoanF5()">返回</button></div>`);
      if (cd) clearInterval(cd);
      let left = Math.max(1, Math.round((q.expires_at - Date.now()) / 1000));
      const cdEl = $('lnqCd'); if (cdEl) cdEl.textContent = left;
      cd = setInterval(async () => {
        const el = $('lnqCd'); if (!el) { clearInterval(cd); return; }
        left--; el.textContent = Math.max(0, left);
        if (left <= 0 && !busy1292) {
          clearInterval(cd);
          const inp = $('lnqAmt'); keepAmt1292 = inp ? inp.value : null;
          try { await loadQuote(); toast('冻结报价已自动刷新，金额已保留'); }
          catch (e) { toast(uiErrText38(e)); }
        }
      }, 1000);
      $('lnqGo').onclick = async () => {
        if (busy1292) return;
        const amtC = Math.round(Number($('lnqAmt').value) * 100);
        if (!(amtC > 0)) return toast('还款金额不正确');
        busy1292 = true; $('lnqGo').disabled = true; $('lnqGo').textContent = '还款中…';
        try {
          const pw = await pinPadAsk({ title: '贷款还款', sub: '按冻结报价结算 · ' + Y(Math.min(amtC, q.owed_cents)) });
          if (!pw) { toast('已取消还款'); return; }
          let r;
          try {
            r = await api('/api/loan/repay', { method: 'POST', body: { loanId: id, amount_cents: amtC, pay_password: pw, quote_id: q.quote_id } });
          } catch (e) {
            if (e && (e.code === 'QUOTE_EXPIRED' || /报价已(过期|失效)/.test(e.message || ''))) {
              keepAmt1292 = $('lnqAmt') ? $('lnqAmt').value : null;
              await loadQuote(); toast('报价已刷新，请再点一次确认还款'); return;
            }
            throw e;
          }
          if (cd) clearInterval(cd);
          toast(r.done ? '🎉 已还清！信誉分 ' + r.score : '已还 ' + Y(r.paid_cents) + '，剩余欠款 ' + Y(r.owed_cents - r.paid_cents));
          if(window.refreshMeStatus)refreshMeStatus(true); openCreditF5();
        } catch (e) { toast(uiErrText38(e)); }
        finally { busy1292 = false; const b = $('lnqGo'); if (b) { b.disabled = false; b.textContent = '确认还款'; } }
      };
    };
    try { await loadQuote(); } catch (e) { toast(uiErrText38(e)); }
  };
  window.openCreditF5 = async () => {
    /* v1.23.59 信誉分一键查看 + 统一还款中心：全部欠款同一界面勾选/一键还清，不跳转 */
    openModal('<h3>🛡 信誉分 · 全部欠款</h3><div class="empty-tip">正在查询欠款…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    const [d, debts] = await Promise.all([
      api('/api/loan/me').catch(() => null),
      api('/api/loan/debts').catch(e => { toast(uiErrText38(e)); return null; }),
    ]);
    if (!debts) { closeModal(); return; }
    const items = debts.items || [];
    const enough = debts.balance_cents >= debts.total_cents;
    openModal(`<h3>🛡 信誉分 · 全部欠款</h3>
    <div class="board-item" style="text-align:center;"><b style="font-size:30px;">${debts.score}</b>
      <div class="b-meta">满分参考 850 · 初始 500 · ＜400 不能借款 · ＜350 支出冻结（还款除外）</div>
      <div style="margin-top:6px;">全部欠款 <b style="font-size:19px;color:${debts.total_cents ? '#e64340' : 'var(--accent)'};">${Y(debts.total_cents)}</b>
      · 钱包余额 <b>${Y(debts.balance_cents)}</b>${debts.total_cents && !enough ? ' · <span style="color:#e64340;">余额不足，还差 ' + Y(debts.total_cents - debts.balance_cents) + '（可先还一部分）</span>' : ''}</div></div>
    ${debts.account_frozen ? '<div class="board-item" style="color:#f43f5e;">⛔ 账户因贷款逾期冻结：还清贷款自动解冻</div>' : ''}
    <h4 style="margin:10px 0 6px;">欠款明细（勾选要还的，默认全选）</h4>
    ${items.map((it, i) => `<label class="board-item" style="display:flex;gap:10px;align-items:center;cursor:pointer;">
      <input type="checkbox" class="debtCk1292" data-i="${i}" checked style="width:19px;height:19px;flex:none;">
      <span style="flex:1;">${esc(it.title)}${it.due_at ? `<div class="b-meta">到期 ${new Date(it.due_at).toLocaleDateString('zh-CN')}</div>` : ''}</span>
      <b>${Y(it.amount_cents)}</b></label>`).join('') || '<div class="empty-tip">🎉 没有任何欠款</div>'}
    ${items.length ? `<div class="row"><button class="primary" id="debtPayAll1292" style="flex:1;">一键还清全部 ${Y(debts.total_cents)}</button></div>
    <div class="row"><button class="ghost" id="debtPaySel1292" style="flex:1;">还勾选的欠款</button></div>` : ''}
    <h4 style="margin:12px 0 6px;">信誉流水</h4>
    ${((d && d.events) || []).map(e => `<div class="board-item"><b style="color:${e.delta >= 0 ? 'var(--accent)' : '#f43f5e'};">${e.delta >= 0 ? '+' : ''}${e.delta}</b> ${esc(e.reason)}<div class="b-meta">${new Date(e.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无记录</div>'}
    <div class="m-row"><button class="ghost" onclick="openLoanF5()">贷款</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    let paying1292 = false;
    const doPay1292 = async (all) => {
      if (paying1292) return;
      const sel = all ? items : [...document.querySelectorAll('.debtCk1292:checked')].map(c => items[Number(c.dataset.i)]);
      if (!sel.length) return toast('先勾选要还的欠款');
      const totalSel = sel.reduce((a, i) => a + i.amount_cents, 0);
      const pw = await pinPadAsk({ title: '统一还款', sub: sel.length + ' 笔欠款 · 共 ' + Y(totalSel) });
      if (!pw) { toast('已取消还款'); return; }
      paying1292 = true;
      const b1 = $('debtPayAll1292'), b2 = $('debtPaySel1292');
      if (b1) { b1.disabled = true; b1.textContent = '还款中…'; } if (b2) b2.disabled = true;
      try {
        const r = await api('/api/loan/debts/repay', { method: 'POST', body: all
          ? { all: true, pay_password: pw }
          : { items: sel.map(i => ({ kind: i.kind, id: i.id, amount_cents: i.amount_cents, title: i.title })), pay_password: pw } });
        const failed = (r.results || []).filter(x => !x.ok);
        toast(r.msg || '还款完成'); if(window.refreshMeStatus)refreshMeStatus(true);
        if (failed.length) toast(failed.map(f => f.title + '：' + f.msg).join('；'));
        openCreditF5();
      } catch (e) { toast(uiErrText38(e)); }
      finally { paying1292 = false; }
    };
    const ba = $('debtPayAll1292'); if (ba) ba.onclick = () => doPay1292(true);
    const bs = $('debtPaySel1292'); if (bs) bs.onclick = () => doPay1292(false);
  };
  /* ---------- 存钱罐 / 理财 / AA / 码 / 统计 / 转盘 ---------- */
  window.openJarsF5 = async () => {
    const jars = await f5('/jars'); if (!jars) return;
    openModal(`<h3>🐷 存钱罐</h3>
    ${jars.map(j => `<div class="board-item"><b>${esc(j.name)}</b> ${Y(j.saved_cents)}${j.goal_cents ? ' / ' + Y(j.goal_cents) : ''}<div class="b-meta">${j.goal_cents ? '进度 ' + Math.min(100, Math.round(j.saved_cents / j.goal_cents * 100)) + '%' : ''} <button class="ghost small" onclick="jarMoveF5(${j.id}, 'in')">存入</button> <button class="ghost small" onclick="jarMoveF5(${j.id}, 'out')">取出</button></div></div>`).join('') || '<div class="empty-tip">还没有存钱罐</div>'}
    <div class="row"><input id="jarName" placeholder="新罐名字，如：换手机" style="flex:1;"><input id="jarGoal" type="number" placeholder="目标¥" style="width:90px;"><button class="primary" id="jarAdd">建罐</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('jarAdd').onclick = async () => { await f5('/jars', { method: 'POST', body: { name: $('jarName').value, goal_cents: Math.round(Number($('jarGoal').value || 0) * 100) } }); openJarsF5(); };
  };
  window.jarMoveF5 = async (id, dir) => {
    const amt = await uiPrompt(dir === 'in' ? '存入金额（元）' : '取出金额（元）'); if (!amt) return;
    const pw = await pinPadAsk({ title: dir === 'in' ? '存入确认' : '取出确认', sub: '输入支付密码确认' }); if (pw === null) return;
    const r = await f5('/jars/' + id + '/move', { method: 'POST', body: { dir, amount_cents: Math.round(Number(amt) * 100), pay_password: pw } });
    if (r) { toast('🐷 已' + (dir === 'in' ? '存入' : '取出')); openJarsF5(); }
  };
  window.openFinF5 = async () => {
    const h = await f5('/fin'); if (!h) return;
    openModal(`<h3>🌱 零钱理财</h3>
    <div class="board-item" style="text-align:center;">持有 <b style="font-size:19px;">${Y(h.amount_cents)}</b><div class="b-meta">累计收益 ${Y(h.earned_cents)} · 演示年化 2.1%，每日自动结算到余额</div></div>
    <div class="row"><button class="primary" onclick="finMoveF5('in')">转入</button><button class="ghost" onclick="finMoveF5('out')">赎回</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.finMoveF5 = async (dir) => { const amt = await uiPrompt('金额（元）'); if (!amt) return; const pw = await pinPadAsk({ title: dir === 'in' ? '转入确认' : '赎回确认', sub: '输入支付密码确认' }); if (pw === null) return; const r = await f5('/fin/move', { method: 'POST', body: { dir, amount_cents: Math.round(Number(amt) * 100), pay_password: pw } }); if (r) { toast('🌱 操作成功'); openFinF5(); } };
  window.openSplitF5 = async () => {
    const list = await f5('/split'); if (!list) return;
    openModal(`<h3>🧾 AA 分账</h3>
    ${list.map(b => `<div class="board-item"><b>${esc(b.title)}</b> 每人 ${Y(b.per_cents)}<div class="b-meta">已付 ${b.paid.length}/${b.members.length} 人 ${b.status === 'done' ? '· ✅ 结清' : ''} ${b.creator_id !== me.id && !b.paid.includes(me.id) ? `<button class="ghost small" onclick="splitPayF5(${b.id})">我来付</button>` : ''}</div></div>`).join('') || '<div class="empty-tip">暂无账单</div>'}
    <div class="field"><label>新账单：标题</label><input id="spTitle" placeholder="如：周末火锅"></div>
    <div class="field"><label>总金额（元）</label><input id="spTotal" type="number"></div>
    <div class="field"><label>参与好友（可多选）</label><select id="spMembers" multiple size="4">${((typeof friendsData !== 'undefined' && friendsData && friendsData.friends) || []).map(f => `<option value="${f.friend_id}">${esc(f.remark || f.username)}</option>`).join('')}</select></div>
    <div class="row"><button class="primary" id="spGo">发起分账</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('spGo').onclick = async () => {
      const members = [...$('spMembers').selectedOptions].map(o => Number(o.value));
      const r = await f5('/split', { method: 'POST', body: { title: $('spTitle').value, total_cents: Math.round(Number($('spTotal').value) * 100), members } });
      if (r) { toast('🧾 分账已发起，每人 ' + Y(r.per_cents)); openSplitF5(); }
    };
  };
  window.splitPayF5 = async (id) => { const pw = await pinPadAsk({ title: 'AA 分账付款' }); if (!pw) return; const r = await f5('/split/' + id + '/pay', { method: 'POST', body: { pay_password: pw } }); if (r) { toast('✅ 已付款'); openSplitF5(); } };
  window.openCodesF5 = () => {
    // (37·R) 收款码统一走后端签名码页，不再本地拼码/外站出图。
    if (typeof window.openMyReceiveQr37 === 'function') return window.openMyReceiveQr37();
    if (typeof window.openQrCenter48 === 'function') return window.openQrCenter48();
    toast('收款码暂时不可用');
  };
  window.openBillStatsF5 = async () => {
    const s = await f5('/bill-stats'); if (!s) return;
    openModal(`<h3>📊 账单统计（云端账本）</h3>
    ${(s.byType || []).map(t => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${esc(t.type)}</span><b>${Y(t.s)}</b></div>`).join('') || '<div class="empty-tip">暂无</div>'}
    <div class="field" style="margin-top:10px;"><label>每日支出限额（元，0=不限）</label><input id="dlVal" type="number" value="${(s.daily_limit_cents / 100).toFixed(0)}"></div>
    <div class="row"><button class="primary" id="dlSave">保存限额</button></div>
    <div class="b-meta">余额只存云端服务器，本地无法修改；每笔账都有防篡改指纹链。</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('dlSave').onclick = async () => { await f5('/daily-limit', { method: 'POST', body: { limit_cents: Math.round(Number($('dlVal').value) * 100) } }); toast('限额已保存'); };
  };
  window.openSpinF5 = async () => {
    const r = await f5('/spin', { method: 'POST', body: {} });
    if (r) openModal(`<h3>🎡 每日一抽</h3><div class="board-item" style="text-align:center; font-size:19px; padding:22px;">${esc(r.prize)}</div><div class="b-meta" style="text-align:center;">每天 1 次，奖品自动到账（余额/成长值）</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  /* ---------- 工具箱扩展：空间/成就/访客/一签/生日 ---------- */
  const _openTools = openTools;
  openTools = function () {
    _openTools();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('🏠 我的空间', () => openSpaceF5(me.id));
    add('🏆 成就墙', openAchF5);
    add('👀 谁看过我', openVisitorsF5);
    add('🔮 每日一签', openFortuneF5);
    add('🎂 好友生日', openBirthdaysF5);
    add('🎡 每日一抽', openSpinF5);
  };
  window.openAchF5 = async () => {
    const list = await f5('/achievements'); if (!list) return;
    openModal(`<h3>🏆 成就墙</h3>${list.map(a => `<div class="board-item" style="${a.got ? '' : 'opacity:.55;'}">${esc(a.icon)} <b>${esc(a.name)}</b> ${a.got ? '✅' : a.prog}<div class="b-meta">${esc(a.desc)}</div></div>`).join('')}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.openVisitorsF5 = async () => {
    const list = await f5('/visitors'); if (!list) return;
    openModal(`<h3>👀 谁看过我</h3>${list.map(v => `<div class="board-item"><img class="avatar" src="${avatarUrl(v.avatar, v.username)}" style="width:30px;height:30px;"> ${esc(v.username)} 来过 ${v.visits} 次<div class="b-meta">最近 ${new Date(v.last_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">还没人来看你</div>'}
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.openFortuneF5 = async () => {
    const f = await f5('/fortune'); if (!f) return;
    openModal(`<h3>🔮 每日一签</h3><div class="board-item" style="text-align:center; padding:20px; font-size:16px;">${esc(f.sign)}</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  };
  window.openBirthdaysF5 = async () => {
    const list = await f5('/birthdays'); if (!list) return;
    openModal(`<h3>🎂 好友生日（30 天内）</h3>${list.map(b => `<div class="board-item">🎂 ${esc(b.username)}<div class="b-meta">${b.inDays === 0 ? '就是今天！快送祝福' : b.inDays + ' 天后'}（${esc(b.birthday)}）</div></div>`).join('') || '<div class="empty-tip">暂无（让好友在设置里填生日）</div>'}
    <div class="field"><label>我的生日</label><input id="myBd" type="date"></div><div class="row"><button class="primary" id="bdSave">保存我的生日</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('bdSave').onclick = async () => { await f5('/birthday', { method: 'POST', body: { birthday: $('myBd').value } }); toast('🎂 已保存'); };
  };
  /* ---------- QQ 空间 ---------- */
  window.openSpaceF5 = async (uid) => {
    const u = await api('/api/auth/users/' + uid).catch(() => null); if (!u) return;
    const sp = await f5('/space/' + uid);
    const moments = await api('/api/moments/user/' + uid).catch(() => []);
    const board = await api('/api/board/' + uid).catch(() => []);
    const albums = await api('/api/albums/user/' + uid).catch(() => []);
    f5('/view/' + uid, { method: 'POST', body: {} });
    openModal(`<div style="text-align:center;">
      ${u.cover ? `<img src="${esc(u.cover)}" style="width:100%; height:130px; object-fit:cover; border-radius:14px;">` : ''}
      <img class="avatar" src="${avatarUrl(u.avatar, u.username)}" style="width:74px; height:74px; margin-top:8px;">
      <h3 style="margin:6px 0;">${esc(u.username)} 的空间 ${badgesHtml(u)}</h3>
      <div class="b-meta">${esc(u.signature || '这个人很懒，什么都没写')}</div>
      <div class="row" style="justify-content:center; margin-top:8px;">
        <button class="ghost" id="spLike">${sp && sp.liked ? '💖' : '🤍'} 空间赞 ${sp ? sp.likes : 0}</button>
        <span class="tag">👀 访问 ${sp ? sp.visits : 0}</span>
        <span class="tag">🖼 相册 ${Array.isArray(albums) ? albums.length : 0}</span>
      </div></div>
      <h4 style="margin:14px 0 6px;">📝 说说（${Array.isArray(moments) ? moments.length : 0}）</h4>
      <div style="max-height:30vh; overflow-y:auto;">${(moments || []).slice(0, 10).map(m => `<div class="board-item">${esc(m.title ? m.title + '：' : '')}${esc(m.content || '')}<div class="b-meta">${new Date(m.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无说说</div>'}</div>
      <h4 style="margin:12px 0 6px;">💌 空间留言</h4>
      <div style="max-height:20vh; overflow-y:auto;">${(board || []).slice(0, 8).map(b => `<div class="board-item">${esc(b.content)}<div class="b-meta">—— ${esc(b.username || '访客')}</div></div>`).join('') || '<div class="empty-tip">暂无留言</div>'}</div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    const lk = $('spLike'); if (lk) lk.onclick = async () => { await f5('/space/' + uid + '/like', { method: 'POST', body: {} }); openSpaceF5(uid); };
  };
  /* 资料卡加「进空间」+「拍一拍」 */
  const _showProfile = showProfile;
  showProfile = async function (uid) {
    await _showProfile(uid);
    f5('/view/' + uid, { method: 'POST', body: {} });
    const card = $('profileCard'); if (!card || card.querySelector('.sp-btn')) return;
    const b = document.createElement('button'); b.className = 'ghost small sp-btn'; b.textContent = '🏠 进空间';
    b.onclick = () => openSpaceF5(uid); card.appendChild(b);
    if (uid !== me.id) {
      const p = document.createElement('button'); p.className = 'ghost small sp-btn'; p.textContent = '👋 拍一拍';
      p.onclick = async () => { const suffix = await uiPrompt('拍了拍 TA 的…（如：小脑袋）', { def: '的肩膀' }); if (suffix === null) return; const r = await f5('/pat', { method: 'POST', body: { to: uid, suffix } }); if (r) toast('👋 拍好啦'); };
      card.appendChild(p);
    }
  };
  /* 群聊工具：接龙（聊天页注入） */
  const _openChat = openChat;
  openChat = async function (kind, id, name) {
    await _openChat(kind, id, name);
    if (kind === 'group') {
      const bar = document.querySelector('.composer-tools');
      if (bar && !$('btnSolitaireF5')) {
        const b = document.createElement('button'); b.id = 'btnSolitaireF5'; b.className = 'ghost small'; b.textContent = '🔗 接龙';
        b.onclick = openSolitaireF5; bar.appendChild(b);
      }
    }
  };
  async function openSolitaireF5() {
    const list = await f5('/solitaire/group/' + currentChat.id); if (!list) return;
    openModal(`<h3>🔗 群接龙</h3>
    ${list.map(s => `<div class="board-item"><b>${esc(s.title)}</b><div class="b-meta">${s.entries.map((e, i) => (i + 1) + '. ' + esc(e.text)).join('<br>') || '暂无人接'}</div><button class="ghost small" onclick="solJoinF5(${s.id})">我来接</button></div>`).join('') || '<div class="empty-tip">暂无接龙</div>'}
    <div class="row"><input id="solTitle" placeholder="新接龙标题，如：周六聚餐报名" style="flex:1;"><button class="primary" id="solNew">发起</button></div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('solNew').onclick = async () => { await f5('/solitaire', { method: 'POST', body: { groupId: currentChat.id, title: $('solTitle').value } }); openSolitaireF5(); };
  }
  window.solJoinF5 = async (id) => { const t = await uiPrompt('接龙内容（如：张三 参加）'); if (!t) return; await f5('/solitaire/' + id + '/join', { method: 'POST', body: { text: t } }); openSolitaireF5(); };
})();
