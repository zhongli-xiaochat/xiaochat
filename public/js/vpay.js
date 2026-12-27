/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 虚拟支付整合页（站内行情币）：三余额资产总览/订单凭证/月账单/自助冻结。
 * 入口 window.openVpay()（钱包页「资产总览」按钮）。现实充值仅配置位、无提现。 */
(() => {
'use strict';
if (window.__xcVpay) return;
window.__xcVpay = true;
const esc2 = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const Y = c => { const v=(Number(c)||0)/100,a=Math.abs(v),sg=v<0?'-':''; if(a>=1e12)return sg+'¥'+(a/1e12).toFixed(2)+'万亿'; if(a>=1e8)return sg+'¥'+(a/1e8).toFixed(2)+'亿'; if(a>=1e6)return sg+'¥'+(a/1e4).toFixed(1)+'万'; return sg+'¥'+a.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}); };
const STATUS = { pending: '待收款', held: '待入账审核', settled: '已到账', paid: '已支付',
  refunded: '已退款', partially_refunded: '部分退款', failed: '失败', cancelled: '已取消' };
const KIND = { transfer: '转账', pay: '即时付款', virtual_recharge: '模拟充值', redpacket: '红包', qr_pay: '扫码支付' };

async function load() {
  const d = await api('/api/vpay/state');
  const s = d.data || d;
  const orders = (s.orders || []).map(o => `
    <div class="wp-txn"><div class="wp-txn-main">
      <span class="wp-txn-name">${esc2(KIND[o.kind] || o.kind)} · ${esc2(STATUS[o.status] || o.status)}</span>
      <b class="wp-txn-amt">${Y(o.amount_cents)}</b></div>
      <div class="b-meta">单号 ${esc2(o.order_no)}${o.fee_cents ? ' · 手续费 ' + Y(o.fee_cents) : ''}
      ${o.refunded_cents ? ' · 已退 ' + Y(o.refunded_cents) : ''} · ${new Date(o.created_at).toLocaleString('zh-CN')}
      <button type="button" class="ghost small" data-vpay-voucher="${esc2(o.order_no)}">凭证</button></div></div>`).join('')
    || '<div class="empty-tip">暂无支付订单</div>';
  const holds = (s.holds || []).map(h => `
    <div class="wp-txn"><div class="wp-txn-main">
      <span class="wp-txn-name">${h.bucket === 'frozen' ? '冻结' : '待入账'} · ${esc2(h.note || h.ref || '')}</span>
      <b class="wp-txn-amt">${Y(h.amount_cents)}</b></div>
      <div class="b-meta">${new Date(h.created_at).toLocaleString('zh-CN')}
      ${h.bucket === 'frozen' && String(h.actor || '').startsWith('self:')
        ? '<button type="button" class="ghost small" data-vpay-release="' + h.id + '">解冻</button>' : ''}
      ${h.bucket === 'pending' && /^T\d+$/.test(String(h.ref || ''))
        ? '<button type="button" class="primary small" data-vpay-claim="' + String(h.ref).slice(1) + '">点击收款</button>' : ''}</div></div>`).join('')
    || '<div class="empty-tip">暂无冻结/待入账</div>';
  const channels = (s.channels || []).map(c => `
    <div class="wp-txn"><div class="wp-txn-main"><span class="wp-txn-name">${esc2(c.name)}</span>
    <span>${c.connected ? (c.enabled ? '已开启' : '未开启') : '未接通'}</span></div>
    <div class="b-meta">${esc2(c.note || '')}</div></div>`).join('');
  openModal(`
    <h3>资产总览 </h3>
    <p style="color:var(--muted);font-size:12.5px;line-height:1.7">${esc2(s.notice || '站内币，不接真实渠道，不可提现')}</p>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0">
      <div><div class="b-meta">可用余额</div><b style="font-size:18px">${Y(s.available_cents)}</b></div>
      <div><div class="b-meta">冻结</div><b style="font-size:18px">${Y(s.frozen_cents)}</b></div>
      <div><div class="b-meta">待入账</div><b style="font-size:18px">${Y(s.pending_cents)}</b></div>
    </div>
    <div class="b-meta">三余额合计 ${Y(s.total_cents)}${s.fx_value_cents ? ' · 外币余额折合 ' + Y(s.fx_value_cents) + ' · 总资产 ' + Y(s.grand_total_cents) : ''}
    <br>本月收入 ${Y(s.month && s.month.in_cents)} · 支出 ${Y(s.month && s.month.out_cents)} · 净额 ${Y(s.month && s.month.net_cents)}</div>
    <div style="display:flex;gap:8px;margin:12px 0">
      <button type="button" class="ghost" id="vpayFreezeBtn">自助冻结</button>
      <button type="button" class="ghost" id="vpayBillBtn">本月账单</button>
      <button type="button" class="ghost" id="vpayRefreshBtn">刷新</button>
    </div>
    <div class="wp-sec">冻结 / 待入账</div><div class="wp-txns">${holds}</div>
    <div class="wp-sec">支付订单</div><div class="wp-txns">${orders}</div>
    <div class="wp-sec">渠道（现实充值仅配置位）</div><div class="wp-txns">${channels}</div>
    <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
  const fb = document.getElementById('vpayFreezeBtn');
  if (fb) fb.onclick = freezeFlow;
  const bb = document.getElementById('vpayBillBtn');
  if (bb) bb.onclick = billFlow;
  const rb = document.getElementById('vpayRefreshBtn');
  if (rb) rb.onclick = () => load().catch(e => toast(e.message));
  document.querySelectorAll('[data-vpay-voucher]').forEach(b => {
    b.onclick = () => voucherFlow(b.dataset.vpayVoucher);
  });
  document.querySelectorAll('[data-vpay-release]').forEach(b => {
    b.onclick = () => releaseFlow(Number(b.dataset.vpayRelease));
  });
  document.querySelectorAll('[data-vpay-claim]').forEach(b => {
    b.onclick = async () => { try { const r = await api('/api/wallet/transfer/' + b.dataset.vpayClaim + '/claim', { method: 'POST', body: {} }); toast('已收款，余额 ' + Y(r.balance_cents)); load(); } catch (e) { toast(e.message); } };
  });
}
async function askPayPw(title) {
  if (typeof window.pinPadAsk === 'function') return window.pinPadAsk({ title });
  const pw = await uiPrompt(title + '（6 位支付密码）');
  return pw;
}
async function freezeFlow() {
  const amtY = await uiPrompt('自助冻结金额（元）：冻结后不可消费，可随时解冻');
  const cents = Math.round(parseFloat(amtY) * 100);
  if (!cents || cents <= 0) return toast('金额不正确');
  const pw = await askPayPw('自助冻结确认');
  if (!pw) return;
  try {
    await api('/api/vpay/freeze', { method: 'POST', idem: true, body: { amount_cents: cents, payPassword: pw } });
    toast('已冻结 ' + Y(cents)); load();
  } catch (e) { toast(e.message); }
}
async function releaseFlow(id) {
  const pw = await askPayPw('解冻确认');
  if (!pw) return;
  try {
    await api('/api/vpay/holds/' + id + '/release', { method: 'POST', body: { payPassword: pw } });
    toast('已解冻回可用余额'); load();
  } catch (e) { toast(e.message); }
}
async function billFlow() {
  try {
    const d = await api('/api/vpay/bill');
    const s = d.data || d;
    const rows = (s.by_type || []).map(r =>
      `<div class="wp-txn"><div class="wp-txn-main"><span class="wp-txn-name">${esc2(r.type)} × ${r.c}</span>
       <b class="wp-txn-amt">${r.s >= 0 ? '+' : ''}${Y(r.s)}</b></div></div>`).join('')
      || '<div class="empty-tip">本月暂无账单</div>';
    openModal(`<h3>${esc2(s.month)} 账单 <span class="xc-virtual-badge">纯虚拟</span></h3>
      <p class="b-meta">收入 ${Y(s.totals.in_cents)} · 支出 ${Y(s.totals.out_cents)} · 手续费 ${Y(s.totals.fee_cents)}
      · 退款 ${Y(s.totals.refund_cents)} · 净额 ${Y(s.totals.net_cents)}</p>
      <div class="wp-txns">${rows}</div>
      <div class="m-row"><button class="ghost" id="vpayBackBtn">返回资产总览</button></div>`);
    document.getElementById('vpayBackBtn').onclick = () => load().catch(e => toast(e.message));
  } catch (e) { toast(e.message); }
}
async function voucherFlow(orderNo) {
  try {
    const d = await api('/api/vpay/orders/' + encodeURIComponent(orderNo));
    const s = d.data || d;
    const o = s.order || {};
    openModal(`<h3>支付凭证 <span class="xc-virtual-badge">纯虚拟</span></h3>
      <div style="line-height:2;font-size:14px">
      单号：${esc2(s.voucher_no)}<br>类型：${esc2(KIND[o.kind] || o.kind)} · ${esc2(STATUS[o.status] || o.status)}<br>
      金额：${Y(o.amount_cents)}${o.fee_cents ? ' · 手续费 ' + Y(o.fee_cents) : ''}${o.tax_cents ? ' · 税款 ' + Y(o.tax_cents) : ''}<br>
      合计扣款：${Y(o.total_debit_cents)}${o.refunded_cents ? ' · 已退 ' + Y(o.refunded_cents) : ''}<br>
      时间：${new Date(o.created_at).toLocaleString('zh-CN')}<br>
      账本流水：${(s.wallet_txns || []).length} 笔 · 桶账本：${(s.bucket_ledger || []).length} 笔</div>
      <p class="b-meta">${esc2(s.notice || '')}</p>
      <div class="m-row"><button class="ghost" id="vpayBackBtn2">返回资产总览</button></div>`);
    document.getElementById('vpayBackBtn2').onclick = () => load().catch(e => toast(e.message));
  } catch (e) { toast(e.message); }
}
window.openVpay = () => load().catch(e => toast(e.message || '资产总览加载失败'));
})();
