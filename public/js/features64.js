/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R7) 存款前端：活期/定期产品、存入、支取、自动转存开关。入口在发现页「生活」宫格（index.html 静态格）。 */
(function () {
  'use strict';
  const esc64 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const Y = c => '¥' + (c / 100).toFixed(2);
  const fmt64 = ts => { try { return fmtTime(ts); } catch { return ''; } };

  /* (R7) 税务档案 + 年度汇算 */
  window.openTax64 = async function () {
    openModal('<h3>我的税务</h3><div class="empty-tip">正在计税…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    const year = new Date().getFullYear();
    const [ov, arch, prev] = await Promise.all([
      api('/api/tax/overview').catch(() => null),
      api('/api/tax/archive').catch(() => null),
      api('/api/tax/summary?year=' + (year - 1)).catch(() => null),
    ]);
    if (!ov) { closeModal(); return toast('税务服务暂不可用'); }
    const cfg = ov.config || {};
    const card = (t, v, sub) => `<div style="flex:1;min-width:100px;background:var(--card,#f6f7fb);border-radius:14px;padding:12px"><div style="font-size:12px;opacity:.65">${t}</div><div style="font-size:19px;font-weight:800;margin:3px 0">${v}</div><div style="font-size:12px;opacity:.65">${sub || ''}</div></div>`;
    const months = (ov.year_bill && ov.year_bill.months || []).map(m => `<div style="display:flex;justify-content:space-between;gap:8px;padding:7px 2px;border-bottom:1px solid rgba(0,0,0,.06);font-size:13px"><span>${esc64(m.period)}</span><span>收入 ${Y(m.income_cents)} · 使用 ${Y(m.usage_cents)}</span><b>${m.status === 'paid' ? '已缴 ' : m.status === 'future' ? '未到 ' : '应缴 '}${Y(m.tax_cents + (m.late_fee_cents || 0))}${m.overdue_days ? ' · 逾期' + m.overdue_days + '天' : ''}</b></div>`).join('');
    const bills = (ov.bills || []).map(b => `<div class="board-item"><div><b>${esc64(b.period)} 税单</b> · 收入 ${Y(b.income_cents)} · 使用 ${Y(b.usage_cents || 0)} · 应交 <b>${Y(b.total_due_cents != null ? b.total_due_cents : b.tax_cents)}</b>${b.late_fee_cents ? '（含滞纳金 ' + Y(b.late_fee_cents) + '）' : ''}</div><div class="b-meta">${b.status === 'paid' ? '已缴纳' : '未缴纳 · 次月' + (cfg.due_day || 15) + '日前缴'}${b.overdue_days ? ' · 已逾期 ' + b.overdue_days + ' 天，扣信誉 ' + (b.penalty_points || 0) + ' 分' : ''}${b.restored_points ? ' · 缴清恢复 ' + b.restored_points + ' 分' : ''}</div></div>`).join('') || '<div class="empty-tip">暂无税单</div>';
    const det = (ov.detail || []).map(d => `<div class="preview">${Y(d.from_cents)}–${d.to_cents ? Y(d.to_cents) : '以上'} 段 × ${(d.rate_bp / 100).toFixed(0)}% = ${Y(d.tax_cents)}</div>`).join('');
    openModal(`<h3>我的税务</h3>
      <div style="max-height:62vh;overflow-y:auto;padding-bottom:86px">
      <div class="preview">用得多按累进多交，用得少至少交最低税 ${Y(cfg.min_tax_cents || 0)}（无收入无使用不交）。逾期每天滞纳金 ${((cfg.late_bp_day || 0) / 100).toFixed(2)}%，分档扣信誉分，缴清恢复一半。当前信誉分 <b>${ov.credit_score}</b></div>
      <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:10px">
        ${card('本月应缴', Y(ov.due_cents), esc64(ov.period))}
        ${card('本月收入', Y(ov.income_cents), '应税收入')}
        ${card('本月使用', Y(ov.usage_cents || 0), '消费使用金额')}
        ${card('待缴合计', Y(ov.unpaid_cents || 0), '含滞纳金')}
      </div>
      <h4 style="margin:14px 0 4px">${year} 年账单</h4>
      <div class="preview">全年收入 ${Y(ov.year_bill ? ov.year_bill.income_cents : 0)} · 使用 ${Y(ov.year_bill ? ov.year_bill.usage_cents : 0)} · 应缴 ${Y(ov.year_bill ? ov.year_bill.tax_cents : 0)} · 已缴 ${Y(ov.year_bill ? ov.year_bill.paid_cents : 0)}</div>
      ${months}
      <h4 style="margin:14px 0 4px">月账单与计税明细</h4>${det || '<div class="empty-tip">本月按最低税计</div>'}${bills}
      <div style="margin-top:10px">累计已纳税 <b>${Y(arch ? arch.total_cents : 0)}</b> · ${year - 1} 年汇算：${prev ? (prev.settled ? '已返还 ' + Y(prev.settled.refund_cents) : (prev.refund_eligible ? '可返还 ' + Y(prev.refund_preview_cents) : '未达 ¥500 门槛')) : '—'}</div>
      ${prev && prev.refund_eligible && !prev.settled ? '<div class="m-row"><button class="primary" id="taxSettle">办理汇算返还</button></div>' : ''}
      </div>
      <div style="position:sticky;bottom:0;background:inherit;padding:10px 0 2px;display:flex;gap:9px">
        <button class="ghost" onclick="closeModal()" style="flex:1">关闭</button>
        <button class="primary" id="taxPayAll" style="flex:2">一键缴税${ov.unpaid_cents ? ' ' + Y(ov.unpaid_cents) : ''}</button>
      </div>`);
    const pa = $('taxPayAll');
    if (pa) pa.onclick = async () => {
      const pw = await pinPadAsk({ title: '一键缴税', sub: '验证支付密码后缴清全部待缴税单' }); if (pw === null) return;
      try { const r = await api('/api/tax/pay-all', { method: 'POST', body: { pay_password: pw } }); toast(r.msg || ('已缴 ' + Y(r.paid_cents))); openTax64(); } catch (e) { toast(uiErrText38(e)); }
    };
    const b2 = $('taxSettle');
    if (b2) b2.onclick = async () => { try { const r = await api('/api/tax/settle-year', { method: 'POST', body: { year: year - 1 } }); toast('汇算完成，返还 ' + Y(r.refund_cents)); openTax64(); } catch (e) { toast(uiErrText38(e)); } };
  };

  window.openOwnerInboxSubmit = async function () {
    const cat = await uiPick({ title: '给站长留言', sub: '选择类型，站长后台实时收到', options: [
      { value: 'apply', label: '用户申请' }, { value: 'permission', label: '权限申请' },
      { value: 'opinion', label: '意见反馈' }, { value: 'bug', label: 'Bug 上报' }] });
    if (!cat) return;
    const title = await uiPrompt('标题', { placeholder: '一句话说明' }); if (title === null) return;
    const content = await uiPrompt('详细内容', { multiline: true, placeholder: '把情况说清楚，站长处理后可在此查看回复' }); if (!content) return;
    try { await api('/api/owner-inbox/submit', { method: 'POST', body: { category: cat, title, content } }); toast('已发送到站长消息中心'); }
    catch (e) { toast(uiErrText38(e)); }
  };

  window.openDeposit64 = async function () {
    openModal('<h3>🏦 小聊存款</h3><div class="empty-tip">正在打开…</div><div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>');
    const [prod, mine] = await Promise.all([
      api('/api/deposit/products').catch(() => null),
      api('/api/deposit/mine').catch(() => []),
    ]);
    if (!prod) { closeModal(); return toast('存款服务暂不可用'); }
    const R = prod.rates;
    openModal(`<h3>🏦 小聊存款</h3>
      <div class="preview">活期年利率 ${(R.demand_bp / 100).toFixed(2)}%（按日计息、随时可取）· 定期提前支取按活期利率重算 · 演示币计息由平台发放</div>
      <div style="max-height:44vh; overflow-y:auto; margin-top:8px;">
      ${(mine || []).map(d => `<div class="board-item"><div><b>${d.kind === 'demand' ? '活期存款' : '定期 ' + d.term_days + ' 天'}</b> · 年利率 ${(d.rate_bp / 100).toFixed(2)}%</div>
        <div>本金 ${Y(d.principal_cents)}${d.kind === 'demand' ? ' · 已结利息 ' + Y(d.accrued_cents || 0) : ''} · 合计 ${Y(d.total_cents)}</div>
        <div class="b-meta">存入 ${fmt64(d.opened_at)}${d.kind === 'fixed' ? ' · 到期 ' + fmt64(d.matures_at) + ' · 自动转存 ' + (d.auto_renew ? '开' : '关') : ''} · ${d.status === 'active' ? '进行中' : '已关闭'}</div>
        ${d.status === 'active' ? `<div class="row" style="gap:6px; margin-top:4px;"><button class="ghost small" data-wd="${d.id}" data-kind="${esc(d.kind)}">支取</button>${d.kind === 'fixed' ? `<button class="ghost small" data-renew="${d.id}" data-on="${d.auto_renew ? 0 : 1}">${d.auto_renew ? '关自动转存' : '开自动转存'}</button>` : ''}</div>` : ''}
      </div>`).join('') || '<div class="empty-tip">还没有存款，先存一笔试试</div>'}
      </div>
      <h4 style="margin-top:10px;">存入</h4>
      <div class="row" style="gap:6px;"><input type="number" id="depAmt" placeholder="金额（元）" style="flex:1;">
      <select id="depKind"><option value="demand">活期 ${(R.demand_bp / 100).toFixed(2)}%</option>${Object.entries(R.fixed).map(([t, bp]) => `<option value="fixed:${t}">定期 ${t} 天 ${(bp / 100).toFixed(2)}%</option>`).join('')}</select>
      <button class="primary" id="depDo">存入</button></div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    $('depDo').onclick = async () => {
      const amt = Math.round(Number($('depAmt').value) * 100);
      const kv = $('depKind').value;
      const body = kv === 'demand' ? { kind: 'demand', amount_cents: amt } : { kind: 'fixed', term_days: Number(kv.split(':')[1]), amount_cents: amt };
      const pw = await pinPadAsk({ title: '存入确认', sub: '输入支付密码确认存入' }); if (pw === null) return;
      try { await api('/api/deposit/open', { method: 'POST', body: { ...body, pay_password: pw } }); toast('已存入'); openDeposit64(); } catch (e) { toast(uiErrText38(e)); }
    };
    document.querySelectorAll('[data-wd]').forEach(b => b.onclick = async () => {
      const isFixed = b.dataset.kind === 'fixed';
      let body = {};
      if (!isFixed) {
        const v = await uiPrompt('支取金额（元，留空=全部取出）：', { numeric: true });
        if (v === null) return;
        if (v) body.amount_cents = Math.round(Number(v) * 100);
      } else if (!await uiConfirm('定期需全额支取；未到期按活期利率重算利息，确认支取？', { okText: '确认支取' })) return;
      const pwWd = await pinPadAsk({ title: '支取确认', sub: '输入支付密码确认支取' }); if (pwWd === null) return;
      try { const r = await api(`/api/deposit/${b.dataset.wd}/withdraw`, { method: 'POST', body: { ...body, pay_password: pwWd } }); toast('已支取 ' + Y(r.amount_cents)); openDeposit64(); } catch (e) { toast(uiErrText38(e)); }
    });
    document.querySelectorAll('[data-renew]').forEach(b => b.onclick = async () => {
      try { await api(`/api/deposit/${b.dataset.renew}/auto-renew`, { method: 'POST', body: { on: Number(b.dataset.on) } }); openDeposit64(); } catch (e) { toast(uiErrText38(e)); }
    });
  };
})();
