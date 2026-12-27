/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.4.0) 后台运营增强二期前端：交易对账 / 流失预警 / 管理员登录风控 / 工单客服 /
   审核工单 / 自动审核规则 / 推送中心。接口契约见各页注释，全部走 /admin/api/ops2/*。
   风格与 ops.js/perms.js 一致：石墨风、无 emoji、线条图标；表格带 thead，
   手机版由 mobile.js 打 data-label 卡片化（390 宽零溢出）；写操作二次确认或明确反馈；
   接口报错显示后端 msg/message，不白屏（单区块失败只坏该区块）。 */
(function () {
  'use strict';
  const GRAPHITE = '#2F3440';
  const style = document.createElement('style');
  style.textContent = `
    .o2-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
    .o2-tabs button.on{background:${GRAPHITE};border-color:${GRAPHITE};color:#fff;font-weight:500}
    .o2-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
    .o2-filters input,.o2-filters select{min-width:0}
    .o2-filters .grow{flex:1;min-width:120px}
    .o2-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card);margin-bottom:14px;word-break:break-word}
    .o2-empty{color:var(--sub);padding:18px 4px;text-align:center}
    .o2-hl-fail td{background:rgba(255,59,48,.07)!important}
    .o2-hl-new td{background:rgba(255,159,10,.10)!important}
    .o2-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}
    .o2-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}
    .o2-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}
    .o2-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}
    .o2-tag.dark{color:#fff;background:${GRAPHITE};border-color:${GRAPHITE}}
    .o2-mask{position:fixed;inset:0;background:rgba(20,24,32,.45);z-index:1200;display:flex;align-items:flex-end;justify-content:center}
    @media(min-width:768px){.o2-mask{align-items:center}}
    .o2-sheet{background:var(--card,#fff);color:var(--text,#1f2329);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 18px 26px;box-sizing:border-box}
    @media(min-width:768px){.o2-sheet{border-radius:16px}}
    .o2-sheet h3{margin:0 0 4px;font-size:17px}
    .o2-field{margin-top:12px}
    .o2-field label{display:block;font-size:12px;color:var(--sub);margin-bottom:5px}
    .o2-field input,.o2-field select,.o2-field textarea{width:100%;box-sizing:border-box}
    .o2-field textarea{min-height:84px;resize:vertical}
    .o2-desc{font-size:12px;color:var(--sub);margin-top:5px;line-height:1.6}
    .o2-chat{display:flex;flex-direction:column;gap:10px;margin:12px 0}
    .o2-msg{max-width:86%;padding:9px 12px;border-radius:14px;font-size:13px;line-height:1.65;word-break:break-word;white-space:pre-wrap;background:var(--page);border:1px solid var(--line2)}
    .o2-msg.me{align-self:flex-end;background:${GRAPHITE};color:#fff;border-color:${GRAPHITE}}
    .o2-msg .who{font-size:11px;opacity:.75;margin-bottom:3px}
    .o2-phone{width:100%;max-width:320px;margin:0 auto;border:1px solid var(--line);border-radius:28px;padding:14px 12px 18px;background:var(--page);box-sizing:border-box}
    .o2-phone .notch{width:90px;height:5px;border-radius:3px;background:var(--line);margin:0 auto 14px}
    .o2-pushcard{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 14px;box-shadow:var(--card-shadow)}
    .o2-pushcard .pt{font-weight:600;font-size:14px;word-break:break-word}
    .o2-pushcard .pc{font-size:13px;color:var(--sub);margin-top:3px;line-height:1.6;word-break:break-word;white-space:pre-wrap}
    .o2-pushcard .pm{font-size:11px;color:var(--weak);margin-top:8px;display:flex;justify-content:space-between}
    .o2-grid2{display:grid;grid-template-columns:1fr 320px;gap:16px;align-items:start}
    @media(max-width:900px){.o2-grid2{grid-template-columns:1fr}}
    .o2-check{width:18px;height:18px;accent-color:${GRAPHITE}}
    .content td .o2-cell{word-break:break-word;white-space:pre-wrap}
  `;
  document.head.appendChild(style);

  /* ---------- 通用小工具（字段名防御：契约未细化处兼容常见别名） ---------- */
  const listOf = (d, keys) => {
    if (Array.isArray(d)) return d;
    if (!d || typeof d !== 'object') return [];
    for (const k of (keys || ['list', 'rows', 'items', 'data'])) if (Array.isArray(d[k])) return d[k];
    return [];
  };
  const pick = (o, names, def) => {
    if (!o) return def;
    for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n];
    return def;
  };
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const yuan = cents => '¥' + (num(cents) / 100).toFixed(2);
  const moneyOf = o => {
    if (o == null) return '-';
    if (typeof o === 'number') return yuan(o);
    if (o.amount_cents !== undefined) return yuan(o.amount_cents);
    if (o.cents !== undefined) return yuan(o.cents);
    if (o.amount !== undefined) return '¥' + num(o.amount).toFixed(2);
    return '-';
  };
  const timeOf = o => fmtT(pick(o, ['created_at', 'time', 'at', 'updated_at'], 0));
  const userOf = o => {
    const name = pick(o, ['username', 'nickname', 'user_name', 'name'], '');
    const acc = pick(o, ['account', 'user_account'], '');
    const id = pick(o, ['user_id', 'uid', 'id'], '');
    return esc(name || acc || (id !== '' ? '#' + id : '-')) + (name && id !== '' ? ' <span style="color:var(--weak);font-size:11px;">#' + esc(id) + '</span>' : '');
  };
  const errHtml = e => `<div class="o2-err">加载失败：${esc((e && e.message) || String(e))}</div>`;
  const emptyRow = (cols, txt) => `<tr><td colspan="${cols}"><div class="o2-empty">${esc(txt || '暂无数据')}</div></td></tr>`;
  const head = (title, sub) => `<h2 style="margin-bottom:4px;">${esc(title)}</h2><div style="color:var(--sub);font-size:12px;margin-bottom:14px;">${esc(sub || '')}</div>`;
  function pager(key, page, total, size, fnName) {
    if (!total && page <= 1) return '';
    const pages = total ? Math.max(1, Math.ceil(total / size)) : page;
    return `<div class="pager"><button onclick="${fnName}(${page - 1})" ${page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${page}${total ? ' / ' + pages : ''} 页${total ? ' · 共 ' + total + ' 条' : ''}</span>
      <button onclick="${fnName}(${page + 1})" ${total && page >= pages ? 'disabled' : ''}>下一页</button></div>`;
  }
  function openSheet(html) {
    closeSheet();
    const mask = document.createElement('div');
    mask.className = 'o2-mask'; mask.id = 'o2Mask';
    mask.innerHTML = '<div class="o2-sheet">' + html + '</div>';
    mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask.querySelector('.o2-sheet');
  }
  function closeSheet() { const m = $('o2Mask'); if (m) m.remove(); }
  window.o2CloseSheet = closeSheet;
  const statusTabs = (tabs, cur, counts, fnName) => `<div class="o2-tabs">${tabs.map(([k, label]) =>
    `<button class="${cur === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="${fnName}(this.dataset.xcarg1)">${label}${counts && counts[k] != null ? '（' + counts[k] + '）' : ''}</button>`).join('')}</div>`;

  /* ================= 1. 交易对账中心 =================
     GET /admin/api/ops2/ledger?user_id=&keyword=&type=&from=&to=&start=&end=&page=&size=
     GET /admin/api/ops2/reconcile
     GET /admin/api/ops2/ledger/anomalies */
  const LEDGER_TYPES = [['', '全部类型'], ['transfer_in', '转账收入'], ['transfer_out', '转账支出'], ['redpacket', '红包'],
    ['recharge', '充值'], ['withdraw', '提现'], ['purchase', '消费'], ['refund', '退款'], ['reward', '奖励'],
    ['loan', '贷款'], ['gift', '礼物'], ['admin_adjust', '管理员调账'], ['admin_set', '管理员设定'], ['other', '其他']];
  const ledgerTypeName = t => (LEDGER_TYPES.find(x => x[0] === t) || [])[1] || t || '-';
  const LG = { user: '', type: '', from: '', to: '', page: 1, size: 30, total: 0, types: null };
  window.tabOps2Ledger = async function () {
    const q = new URLSearchParams({ page: LG.page, size: LG.size });
    if (LG.user) { if (/^\d+$/.test(LG.user)) q.set('user_id', LG.user); else q.set('keyword', LG.user); }
    if (LG.type) q.set('type', LG.type);
    if (LG.from) { q.set('from', LG.from); q.set('start', LG.from); }
    if (LG.to) { q.set('to', LG.to); q.set('end', LG.to); }
    let d = null, err = null;
    try { d = await afetch('/admin/api/ops2/ledger?' + q.toString()); } catch (e) { err = e; }
    const rows = listOf(d);
    LG.total = num(pick(d, ['total', 'count'], 0));
    if (d && Array.isArray(d.types) && d.types.length) LG.types = d.types;
    const typeOpts = LG.types
      ? [['', '全部类型']].concat(LG.types.map(t => Array.isArray(t) ? t : [t, ledgerTypeName(t)]))
      : LEDGER_TYPES;
    const sum = (d && (d.summary || d.totals)) || {};
    const trs = rows.map(r => `<tr>
      <td>${esc(pick(r, ['id', 'txn_id'], '-'))}</td>
      <td>${userOf(r)}</td>
      <td><span class="o2-tag">${esc(ledgerTypeName(r.type))}</span></td>
      <td class="n" style="color:${num(pick(r, ['amount_cents', 'amount'], 0)) < 0 ? 'var(--red)' : 'inherit'};font-weight:600;">${moneyOf(r)}</td>
      <td class="n">${r.balance_after_cents !== undefined ? yuan(r.balance_after_cents) : (r.balance_cents !== undefined ? yuan(r.balance_cents) : '-')}</td>
      <td><span class="o2-cell">${esc(pick(r, ['note', 'remark', 'desc', 'ref'], ''))}</span></td>
      <td style="white-space:nowrap;">${timeOf(r)}</td></tr>`).join('');
    $('tabContent').innerHTML = head('交易对账中心', '钱包流水查询、一键账实校验与异常账单排查') + `
      <div class="card">
        <div class="o2-filters">
          <input id="lgUser" class="grow" placeholder="用户 ID 或账号 / 昵称" value="${esc(LG.user)}">
          <select id="lgType">${typeOpts.map(([v, l]) => `<option value="${esc(v)}" ${LG.type === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <input id="lgFrom" type="date" value="${esc(LG.from)}" title="开始日期">
          <span style="color:var(--weak);">至</span>
          <input id="lgTo" type="date" value="${esc(LG.to)}" title="结束日期">
          <button class="primary" onclick="o2LedgerSearch()">查询流水</button>
          <button onclick="o2LedgerReset()">重置</button>
          <button onclick="o2Reconcile(this)" style="margin-left:auto;">一键对账</button>
        </div>
        <div id="lgReconcile"></div>
        ${err ? errHtml(err) : `
        ${(sum.total !== undefined || sum.in_cents !== undefined || sum.out_cents !== undefined) ? `<div class="cards">
          <div class="card"><div class="num">${num(sum.total)}</div><div class="lbl">流水笔数</div></div>
          <div class="card"><div class="num">${yuan(sum.in_cents)}</div><div class="lbl">收入合计</div></div>
          <div class="card"><div class="num">${yuan(sum.out_cents)}</div><div class="lbl">支出合计</div></div>
        </div>` : ''}
        <table style="width:100%;"><thead><tr><th>流水号</th><th>用户</th><th>类型</th><th class="n">金额</th><th class="n">变动后余额</th><th>备注</th><th>时间</th></tr></thead>
        <tbody>${trs || emptyRow(7, '该条件下暂无流水')}</tbody></table>
        ${pager('ledger', LG.page, LG.total, LG.size, 'o2LedgerPage')}`}
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">异常账单</h3><div id="lgAnomalies"><div class="o2-empty">加载中…</div></div></div>`;
    loadAnomalies();
  };
  async function loadAnomalies() {
    const box = $('lgAnomalies'); if (!box) return;
    try {
      const d = await afetch('/admin/api/ops2/ledger/anomalies');
      const rows = listOf(d, ['list', 'rows', 'items', 'anomalies', 'data']);
      box.innerHTML = `<table style="width:100%;"><thead><tr><th>异常</th><th>用户</th><th class="n">金额</th><th>详情</th><th>时间</th></tr></thead><tbody>${
        rows.map(r => `<tr><td><span class="o2-tag red">${esc(pick(r, ['kind', 'reason', 'type', 'title'], '异常账单'))}</span></td>
          <td>${userOf(r)}</td><td class="n">${moneyOf(r)}</td>
          <td><span class="o2-cell">${esc(pick(r, ['detail', 'note', 'desc', 'message'], ''))}</span></td>
          <td style="white-space:nowrap;">${timeOf(r)}</td></tr>`).join('') || emptyRow(5, '暂无异常账单，账目干净')
      }</tbody></table>`;
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  window.o2LedgerSearch = () => {
    LG.user = $('lgUser').value.trim(); LG.type = $('lgType').value;
    LG.from = $('lgFrom').value; LG.to = $('lgTo').value; LG.page = 1;
    window.tabOps2Ledger();
  };
  window.o2LedgerReset = () => { LG.user = ''; LG.type = ''; LG.from = ''; LG.to = ''; LG.page = 1; window.tabOps2Ledger(); };
  window.o2LedgerPage = p => { if (p < 1) return; LG.page = p; window.tabOps2Ledger(); };
  window.o2Reconcile = async btn => {
    const box = $('lgReconcile'); if (!box) return;
    if (btn) { btn.disabled = true; btn.textContent = '对账中…'; }
    box.innerHTML = '<div class="o2-empty">正在逐用户校验余额与流水合计…</div>';
    try {
      const d = await afetch('/admin/api/ops2/reconcile');
      const checked = num(pick(d, ['checked', 'checked_users', 'total_users', 'users', 'total'], 0));
      const diffs = listOf(d, ['diffs', 'differences', 'mismatches', 'list', 'rows']);
      const okCount = pick(d, ['ok', 'consistent', 'matched', 'ok_users'], null);
      const okN = okCount == null ? Math.max(0, checked - diffs.length) : num(okCount);
      box.innerHTML = `<div class="cards" style="margin-bottom:12px;">
          <div class="card"><div class="num">${checked}</div><div class="lbl">校验用户数</div></div>
          <div class="card"><div class="num" style="color:#1e9e4a;">${okN}</div><div class="lbl">账实一致</div></div>
          <div class="card"><div class="num" style="color:${diffs.length ? 'var(--red)' : 'inherit'};">${diffs.length}</div><div class="lbl">存在差异</div></div>
        </div>
        ${diffs.length ? `<table style="width:100%;margin-bottom:12px;"><thead><tr><th>用户</th><th>差异类型</th><th class="n">账户余额</th><th class="n">流水合计</th><th class="n">差额</th></tr></thead><tbody>${
          diffs.map(r => `<tr><td>${userOf(r)}</td><td><span class="o2-tag red">${esc(pick(r, ['kind', 'reason', 'type'], '账实不符'))}</span></td>
            <td class="n">${yuan(pick(r, ['balance_cents', 'balance'], 0))}</td>
            <td class="n">${yuan(pick(r, ['ledger_cents', 'ledger_sum', 'ledger'], 0))}</td>
            <td class="n" style="color:var(--red);font-weight:600;">${yuan(pick(r, ['diff_cents', 'diff'], num(pick(r, ['balance_cents', 'balance'], 0)) - num(pick(r, ['ledger_cents', 'ledger_sum', 'ledger'], 0))))}</td></tr>`).join('')
        }</tbody></table>` : '<div class="alertbar"><span class="dot g"></span>对账完成：全部用户账实一致。</div>'}`;
      toast(diffs.length ? '对账完成，发现 ' + diffs.length + ' 处差异' : '对账完成，账实一致', diffs.length ? 'warn' : 'ok');
    } catch (e) { box.innerHTML = errHtml(e); }
    if (btn) { btn.disabled = false; btn.textContent = '一键对账'; }
  };

  /* ================= 2. 流失预警 =================
     GET /admin/api/ops2/churn?days=7|15|30
     POST /admin/api/ops2/churn/recall {user_ids,title,content,channel} */
  const CH = { days: 7, rows: [] };
  window.tabOps2Churn = async function () {
    let d = null, err = null;
    try { d = await afetch('/admin/api/ops2/churn?days=' + CH.days); } catch (e) { err = e; }
    CH.rows = listOf(d, ['list', 'rows', 'items', 'users', 'data']);
    let reasons = (d && (d.reasons || d.by_reason || d.stats || d.reason_stats)) || null;
    if (reasons && !Array.isArray(reasons)) reasons = Object.entries(reasons).map(([reason, count]) => ({ reason, count }));
    if (!reasons) {
      const m = {};
      CH.rows.forEach(r => { const k = pick(r, ['reason', 'cause', 'category'], '未分类'); m[k] = (m[k] || 0) + 1; });
      reasons = Object.entries(m).map(([reason, count]) => ({ reason, count }));
    }
    const trs = CH.rows.map((r, i) => `<tr>
      <td><input type="checkbox" class="o2-check o2-churn-check" value="${esc(pick(r, ['user_id', 'id'], ''))}" onchange="o2ChurnCount()"></td>
      <td>${userOf(r)}</td>
      <td>${esc(pick(r, ['vip_level'], 0) >= 2 ? 'SVIP' : pick(r, ['vip_level'], 0) >= 1 ? 'VIP' : '普通')}</td>
      <td style="white-space:nowrap;">${fmtT(pick(r, ['last_active_at', 'last_seen_at', 'last_login_at'], 0))}</td>
      <td class="n">${pick(r, ['inactive_days', 'days_inactive', 'silent_days'], '-')} 天</td>
      <td><span class="o2-tag orange">${esc(pick(r, ['reason', 'cause', 'category'], '未分类'))}</span></td>
      <td style="white-space:nowrap;">${fmtT(pick(r, ['created_at', 'registered_at'], 0))}</td></tr>`).join('');
    $('tabContent').innerHTML = head('流失预警', '长时间未活跃用户名单，勾选后可批量发送召回') + `
      <div class="o2-tabs">${[7, 15, 30].map(n => `<button class="${CH.days === n ? 'on' : ''}" onclick="o2ChurnDays(${n})">沉寂 ${n} 天以上</button>`).join('')}
        <button class="primary" id="chRecallBtn" style="margin-left:auto;" onclick="o2ChurnRecall()" disabled>发送召回（已选 0 人）</button></div>
      ${err ? errHtml(err) : `
      <div class="cards">
        <div class="card"><div class="num">${CH.rows.length}</div><div class="lbl">预警用户总数</div></div>
        ${reasons.map(r => `<div class="card"><div class="num">${num(pick(r, ['count', 'cnt', 'total'], 0))}</div><div class="lbl">${esc(pick(r, ['reason', 'name', 'label'], '未分类'))}</div></div>`).join('')}
      </div>
      <div class="card">
        <table style="width:100%;"><thead><tr>
          <th><label style="display:inline-flex;gap:6px;align-items:center;"><input type="checkbox" class="o2-check" id="chAll" onchange="o2ChurnAll(this.checked)">全选</label></th>
          <th>用户</th><th>会员</th><th>最近活跃</th><th class="n">沉寂</th><th>流失原因</th><th>注册时间</th></tr></thead>
        <tbody>${trs || emptyRow(7, '该周期内暂无流失预警用户')}</tbody></table>
      </div>`}`;
  };
  window.o2ChurnDays = n => { CH.days = n; window.tabOps2Churn(); };
  const churnSelected = () => [...document.querySelectorAll('.o2-churn-check:checked')].map(x => x.value).filter(Boolean);
  window.o2ChurnCount = () => {
    const n = churnSelected().length;
    const btn = $('chRecallBtn');
    if (btn) { btn.disabled = !n; btn.textContent = '发送召回（已选 ' + n + ' 人）'; }
    const all = $('chAll');
    if (all) all.checked = n > 0 && n === document.querySelectorAll('.o2-churn-check').length;
  };
  window.o2ChurnAll = on => {
    document.querySelectorAll('.o2-churn-check').forEach(x => { x.checked = !!on; });
    window.o2ChurnCount();
  };
  window.o2ChurnRecall = () => {
    const ids = churnSelected();
    if (!ids.length) return toast('先勾选要召回的用户', 'warn');
    const sheet = openSheet(`
      <h3>发送召回</h3>
      <div style="color:var(--sub);font-size:12px;">将向已选 ${ids.length} 位沉寂用户发送召回消息</div>
      <div class="o2-field"><label>标题</label><input id="chTitle" maxlength="60" placeholder="如：好久不见，小聊想你了"></div>
      <div class="o2-field"><label>内容</label><textarea id="chContent" maxlength="500" placeholder="写下召回文案，可提新功能、活动或专属福利…"></textarea></div>
      <div class="o2-field"><label>发送渠道</label>
        <select id="chChannel">
          <option value="push">站内推送（App 通知）</option>
          <option value="inapp">站内信</option>
          <option value="email">邮件（需用户已绑定邮箱）</option>
          <option value="sms">短信（需用户已绑定手机号）</option>
        </select></div>
      <div style="display:flex;gap:8px;margin-top:18px;">
        <button style="flex:1;" onclick="o2CloseSheet()">取消</button>
        <button class="primary" style="flex:2;" id="chSend">确认发送给 ${ids.length} 人</button>
      </div>`);
    sheet.querySelector('#chSend').onclick = async () => {
      const title = $('chTitle').value.trim(), content = $('chContent').value.trim(), channel = $('chChannel').value;
      if (!title || !content) return toast('标题和内容都要填写', 'warn');
      const chName = { push: '站内推送', inapp: '站内信', email: '邮件', sms: '短信' }[channel] || channel;
      if (!await aConfirm(`确认通过「${chName}」向 ${ids.length} 位用户发送召回？\n\n标题：${title}`, { title: '发送召回确认', okText: '确认发送' })) return;
      const btn = $('chSend'); btn.disabled = true; btn.textContent = '发送中…';
      try {
        const r = await afetch('/admin/api/ops2/churn/recall', { method: 'POST', body: { user_ids: ids.map(x => /^\d+$/.test(x) ? Number(x) : x), title, content, channel } });
        closeSheet();
        const sent = pick(r, ['sent', 'count', 'delivered'], null);
        toast('召回已发送' + (sent != null ? '，成功 ' + sent + ' 人' : '，共 ' + ids.length + ' 人'), 'ok');
        window.tabOps2Churn();
      } catch (e) { aAlert(e.message); btn.disabled = false; btn.textContent = '确认发送给 ' + ids.length + ' 人'; }
    };
  };

  /* ================= 3. 管理员登录风控 =================
     GET /admin/api/ops2/admin-sessions
     POST /admin/api/ops2/admin-sessions/:id/kick
     GET /admin/api/ops2/admin-login-events */
  const AR = { sessions: [] };
  window.tabOps2AdminRisk = async function () {
    const [sRes, eRes] = await Promise.allSettled([
      afetch('/admin/api/ops2/admin-sessions'),
      afetch('/admin/api/ops2/admin-login-events'),
    ]);
    AR.sessions = sRes.status === 'fulfilled' ? listOf(sRes.value, ['list', 'rows', 'items', 'sessions', 'data']) : [];
    const events = eRes.status === 'fulfilled' ? listOf(eRes.value, ['list', 'rows', 'items', 'events', 'data']) : [];
    const sTrs = AR.sessions.map((s, i) => {
      const isCur = !!(s.current || s.is_current || s.self);
      return `<tr>
      <td>${esc(pick(s, ['username', 'admin_name', 'name', 'account', 'admin_account'], '-'))}${isCur ? ' <span class="o2-tag dark">当前会话</span>' : ''}</td>
      <td>${esc(pick(s, ['ip', 'login_ip'], '-'))}</td>
      <td><span class="o2-cell">${esc(pick(s, ['device', 'ua', 'user_agent', 'client'], '-'))}</span></td>
      <td style="white-space:nowrap;">${fmtT(pick(s, ['login_at', 'created_at', 'issued_at'], 0))}</td>
      <td style="white-space:nowrap;">${fmtT(pick(s, ['last_active_at', 'last_seen_at', 'expires_at'], 0))}</td>
      <td><span class="o2-tag ${pick(s, ['status'], 'active') === 'active' ? 'green' : ''}">${esc(pick(s, ['status'], 'active') === 'active' ? '在线' : pick(s, ['status'], '-'))}</span></td>
      <td><div class="ops"><button class="tbtn danger" onclick="o2KickSession(${i})">强制下线</button></div></td></tr>`;
    }).join('');
    const eTrs = events.map(ev => {
      const ok = ev.success !== undefined ? !!ev.success : !/fail|失败|拒绝|错误/.test(String(pick(ev, ['result', 'status', 'event'], '')));
      const isNew = !!(ev.is_new_ip || ev.new_ip || ev.newIp);
      return `<tr class="${!ok ? 'o2-hl-fail' : isNew ? 'o2-hl-new' : ''}">
      <td style="white-space:nowrap;">${timeOf(ev)}</td>
      <td>${esc(pick(ev, ['username', 'admin_name', 'name', 'account', 'admin_account'], '-'))}</td>
      <td>${esc(pick(ev, ['ip', 'login_ip'], '-'))}${isNew ? ' <span class="o2-tag orange">新 IP</span>' : ''}</td>
      <td>${ok ? '<span class="o2-tag green">登录成功</span>' : '<span class="o2-tag red">登录失败</span>'}</td>
      <td><span class="o2-cell">${esc(pick(ev, ['reason', 'detail', 'note', 'device', 'ua'], ''))}</span></td></tr>`;
    }).join('');
    const failCount = events.filter(ev => ev.success !== undefined ? !ev.success : /fail|失败/.test(String(pick(ev, ['result', 'status'], '')))).length;
    const newIpCount = events.filter(ev => ev.is_new_ip || ev.new_ip).length;
    $('tabContent').innerHTML = head('管理员登录风控', '后台会话管理与登录事件审计，新 IP 与失败登录高亮显示') + `
      <div class="cards">
        <div class="card"><div class="num">${AR.sessions.length}</div><div class="lbl">当前会话数</div></div>
        <div class="card"><div class="num" style="color:${newIpCount ? '#b25e00' : 'inherit'};">${newIpCount}</div><div class="lbl">新 IP 登录（近期事件）</div></div>
        <div class="card"><div class="num" style="color:${failCount ? 'var(--red)' : 'inherit'};">${failCount}</div><div class="lbl">登录失败（近期事件）</div></div>
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">管理员会话</h3>
      ${sRes.status === 'rejected' ? errHtml(sRes.reason) : `
      <table style="width:100%;"><thead><tr><th>管理员</th><th>IP</th><th>设备</th><th>登录时间</th><th>最近活跃 / 到期</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${sTrs || emptyRow(7, '暂无会话记录')}</tbody></table>`}
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">登录事件</h3>
      ${eRes.status === 'rejected' ? errHtml(eRes.reason) : `
      <table style="width:100%;"><thead><tr><th>时间</th><th>管理员</th><th>IP</th><th>结果</th><th>详情</th></tr></thead>
      <tbody>${eTrs || emptyRow(5, '暂无登录事件')}</tbody></table>`}
      </div>`;
  };
  window.o2KickSession = async i => {
    const s = AR.sessions[i]; if (!s) return;
    const id = pick(s, ['id', 'session_id', 'sid', 'jti'], '');
    const who = pick(s, ['username', 'admin_name', 'name', 'account', 'admin_account'], '该管理员');
    const isCur = !!(s.current || s.is_current || s.self);
    if (!await aConfirm(
      `确认强制下线「${who}」的这个后台会话？\nIP：${pick(s, ['ip', 'login_ip'], '-')}` +
      (isCur ? '\n\n注意：这是你当前正在使用的会话，下线后你需要重新登录后台。' : '\n对方将被立即踢出后台，需要重新登录。'),
      { title: '强制下线确认', okText: '强制下线', danger: true })) return;
    try {
      await afetch('/admin/api/ops2/admin-sessions/' + encodeURIComponent(id) + '/kick', { method: 'POST', body: {} });
      toast('已强制下线「' + who + '」', 'ok');
      window.tabOps2AdminRisk();
    } catch (e) { aAlert(e.message); }
  };

  /* ================= 4. 工单客服 =================
     GET /admin/api/ops2/tickets?status=&page=&size=
     GET /admin/api/ops2/tickets/:id
     POST /admin/api/ops2/tickets/:id/reply {content}
     POST /admin/api/ops2/tickets/:id/assign {assignee_id}
     POST /admin/api/ops2/tickets/:id/close {reason?} */
  const TICKET_ST = [['pending', '待处理'], ['processing', '处理中'], ['replied', '已回复'], ['closed', '已关闭']];
  const ticketStName = s => ({ pending: '待处理', open: '待处理', submitted: '待处理', processing: '处理中', replied: '已回复', resolved: '已回复', closed: '已关闭', done: '已关闭' }[s] || s || '-');
  const ticketStTag = s => `<span class="o2-tag ${s === 'pending' || s === 'open' ? 'orange' : s === 'replied' || s === 'resolved' ? 'green' : s === 'closed' ? '' : 'dark'}">${esc(ticketStName(s))}</span>`;
  const TK = { status: 'pending', page: 1, size: 30, total: 0, counts: null, rows: [], detail: null };
  window.tabOps2Tickets = async function () {
    const q = new URLSearchParams({ status: TK.status, page: TK.page, size: TK.size });
    let d = null, err = null;
    try { d = await afetch('/admin/api/ops2/tickets?' + q.toString()); } catch (e) { err = e; }
    TK.rows = listOf(d, ['list', 'rows', 'items', 'tickets', 'data']);
    TK.total = num(pick(d, ['total', 'count'], 0));
    if (d && d.counts) TK.counts = d.counts;
    const trs = TK.rows.map((t, i) => `<tr>
      <td>#${esc(pick(t, ['id', 'ticket_id'], '-'))}</td>
      <td>${userOf(t)}</td>
      <td><span class="o2-cell"><b>${esc(pick(t, ['title', 'subject'], '（无标题）'))}</b>${pick(t, ['category', 'type'], '') ? ' <span class="o2-tag">' + esc(pick(t, ['category', 'type'], '')) + '</span>' : ''}<br><span style="color:var(--sub);font-size:12px;">${esc(String(pick(t, ['content', 'last_message', 'summary'], '')).slice(0, 60))}</span></span></td>
      <td>${ticketStTag(t.status)}</td>
      <td>${esc(pick(t, ['assignee_name', 'assignee', 'handler', 'admin_name'], '未分配'))}</td>
      <td style="white-space:nowrap;">${fmtT(pick(t, ['updated_at', 'created_at'], 0))}</td>
      <td><div class="ops"><button class="tbtn" onclick="o2TicketOpen(${i})">查看 / 回复</button></div></td></tr>`).join('');
    $('tabContent').innerHTML = head('工单客服', '用户反馈与客服工单统一处理，回复会同步到用户端「客服工单」') +
      statusTabs(TICKET_ST, TK.status, TK.counts, 'o2TicketTab') +
      (err ? errHtml(err) : `<div class="card">
        <table style="width:100%;"><thead><tr><th>工单号</th><th>用户</th><th>标题 / 内容</th><th>状态</th><th>处理人</th><th>更新时间</th><th>操作</th></tr></thead>
        <tbody>${trs || emptyRow(7, '该状态下暂无工单')}</tbody></table>
        ${pager('tickets', TK.page, TK.total, TK.size, 'o2TicketPage')}
      </div>`) +
      `<div id="tkDetail">${TK.detail ? '' : ''}</div>`;
    if (TK.detail) renderTicketDetail(TK.detail);
  };
  window.o2TicketTab = s => { TK.status = s; TK.page = 1; TK.detail = null; window.tabOps2Tickets(); };
  window.o2TicketPage = p => { if (p < 1) return; TK.page = p; window.tabOps2Tickets(); };
  window.o2TicketOpen = async i => {
    const t = TK.rows[i]; if (!t) return;
    const id = pick(t, ['id', 'ticket_id'], '');
    const box = $('tkDetail');
    if (box) box.innerHTML = '<div class="card"><div class="o2-empty">加载工单详情…</div></div>';
    try {
      const d = await afetch('/admin/api/ops2/tickets/' + encodeURIComponent(id));
      TK.detail = (d && (d.ticket || d.detail)) || d || t;
      if (d && Array.isArray(d.messages) && !TK.detail.messages) TK.detail.messages = d.messages;
      if (d && Array.isArray(d.replies) && !TK.detail.replies) TK.detail.replies = d.replies;
      renderTicketDetail(TK.detail);
      const el = $('tkDetail'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { if (box) box.innerHTML = errHtml(e); }
  };
  function renderTicketDetail(t) {
    const box = $('tkDetail'); if (!box || !t) return;
    const id = pick(t, ['id', 'ticket_id'], '');
    const msgs = listOf(t, ['messages', 'replies', 'conversation', 'history']);
    const isAdminMsg = m => ['admin', 'official', 'agent', 'support', '客服'].includes(String(pick(m, ['author', 'sender', 'role', 'from'], '')).toLowerCase()) || !!m.is_admin;
    const chat = msgs.length ? msgs.map(m => {
      const me = isAdminMsg(m);
      return `<div class="o2-msg ${me ? 'me' : ''}"><div class="who">${me ? '客服' : '用户'} · ${timeOf(m)}</div>${esc(pick(m, ['content', 'text', 'body'], ''))}</div>`;
    }).join('') : `<div class="o2-msg"><div class="who">用户 · ${fmtT(pick(t, ['created_at'], 0))}</div>${esc(pick(t, ['content', 'body', 'desc'], '（无内容）'))}</div>` +
      (pick(t, ['reply', 'last_reply'], '') ? `<div class="o2-msg me"><div class="who">客服回复</div>${esc(pick(t, ['reply', 'last_reply'], ''))}</div>` : '');
    const closed = t.status === 'closed';
    box.innerHTML = `<div class="card">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <h3>工单 #${esc(id)} · ${esc(pick(t, ['title', 'subject'], '（无标题）'))}</h3>${ticketStTag(t.status)}
        <span style="color:var(--sub);font-size:12px;">用户 ${userOf(t)} · 处理人 ${esc(pick(t, ['assignee_name', 'assignee', 'handler'], '未分配'))}</span>
        <span style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;">
          <button class="small" onclick="o2TicketAssign()">分配处理人</button>
          ${closed ? '' : '<button class="small danger" onclick="o2TicketClose()">关闭工单</button>'}
          <button class="small ghost" onclick="o2TicketCloseDetail()">收起</button>
        </span>
      </div>
      <div class="o2-chat">${chat}</div>
      ${closed ? '<div class="o2-desc">工单已关闭，不能再回复。如用户追问，工单会重新打开。</div>' : `
      <div class="o2-field"><label>回复用户</label>
        <textarea id="tkReplyText" maxlength="2000" placeholder="输入客服回复，用户会在「客服工单」里看到…"></textarea></div>
      <div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end;">
        <button class="primary" onclick="o2TicketReply(this)">发送回复</button>
      </div>`}
    </div>`;
  }
  window.o2TicketCloseDetail = () => { TK.detail = null; const b = $('tkDetail'); if (b) b.innerHTML = ''; };
  window.o2TicketReply = async btn => {
    const t = TK.detail; if (!t) return;
    const content = ($('tkReplyText') || {}).value ? $('tkReplyText').value.trim() : '';
    if (!content) return toast('先填写回复内容', 'warn');
    const id = pick(t, ['id', 'ticket_id'], '');
    btn.disabled = true; btn.textContent = '发送中…';
    try {
      await afetch('/admin/api/ops2/tickets/' + encodeURIComponent(id) + '/reply', { method: 'POST', body: { content } });
      toast('回复已发送给用户', 'ok');
      TK.detail = null;
      window.tabOps2Tickets();
    } catch (e) { aAlert(e.message); btn.disabled = false; btn.textContent = '发送回复'; }
  };
  async function pickAdminOps2(title) {
    try {
      const admins = await afetch('/admin/api/admins');
      if (Array.isArray(admins) && admins.length) {
        const v = await aPick({ title, options: admins.map(a => ({ value: String(a.id), label: a.username || ('管理员 #' + a.id), sub: '@' + (a.account || '') + ' · ID ' + a.id })) });
        return v;
      }
    } catch {}
    return aPrompt(title + '（填管理员 ID 或账号）', '', { title, placeholder: '管理员 ID / 账号' });
  }
  window.o2TicketAssign = async () => {
    const t = TK.detail; if (!t) return;
    const v = await pickAdminOps2('分配给哪位管理员？');
    if (v == null || !String(v).trim()) return;
    const target = String(v).trim();
    const id = pick(t, ['id', 'ticket_id'], '');
    try {
      await afetch('/admin/api/ops2/tickets/' + encodeURIComponent(id) + '/assign', {
        method: 'POST',
        body: /^\d+$/.test(target) ? { assignee_id: Number(target) } : { assignee: target, assignee_account: target },
      });
      toast('已分配给 ' + target, 'ok');
      TK.detail = null;
      window.tabOps2Tickets();
    } catch (e) { aAlert(e.message); }
  };
  window.o2TicketClose = async () => {
    const t = TK.detail; if (!t) return;
    const id = pick(t, ['id', 'ticket_id'], '');
    if (!await aConfirm(`确认关闭工单 #${id}？\n关闭后不能再回复，用户追问时工单会重新打开。`, { title: '关闭工单确认', okText: '关闭工单', danger: true })) return;
    try {
      await afetch('/admin/api/ops2/tickets/' + encodeURIComponent(id) + '/close', { method: 'POST', body: {} });
      toast('工单已关闭', 'ok');
      TK.detail = null;
      window.tabOps2Tickets();
    } catch (e) { aAlert(e.message); }
  };

  /* ================= 5. 审核工单 =================
     GET /admin/api/ops2/review-tickets?status=&page=&size=
     POST /admin/api/ops2/review-tickets/:id/handle {action:claim|approve|reject|transfer,reason?,assignee_id?}
     POST /admin/api/ops2/review-tickets/batch {ids,action,reason?} */
  const REVIEW_ST = [['pending', '待审核'], ['processing', '处理中'], ['approved', '已通过'], ['rejected', '已驳回'], ['all', '全部']];
  const reviewStName = s => ({ pending: '待审核', open: '待审核', claimed: '处理中', processing: '处理中', approved: '已通过', passed: '已通过', rejected: '已驳回', done: '已处理' }[s] || s || '-');
  const RV = { status: 'pending', page: 1, size: 30, total: 0, counts: null, rows: [] };
  window.tabOps2ReviewTickets = async function () {
    const q = new URLSearchParams({ page: RV.page, size: RV.size });
    if (RV.status !== 'all') q.set('status', RV.status);
    let d = null, err = null;
    try { d = await afetch('/admin/api/ops2/review-tickets?' + q.toString()); } catch (e) { err = e; }
    RV.rows = listOf(d, ['list', 'rows', 'items', 'tickets', 'data']);
    RV.total = num(pick(d, ['total', 'count'], 0));
    if (d && d.counts) RV.counts = d.counts;
    const trs = RV.rows.map((t, i) => {
      const done = ['approved', 'rejected', 'passed', 'done'].includes(t.status);
      return `<tr>
      <td><input type="checkbox" class="o2-check o2-rv-check" value="${esc(pick(t, ['id', 'ticket_id'], ''))}" onchange="o2RvCount()" ${done ? 'disabled' : ''}></td>
      <td>#${esc(pick(t, ['id', 'ticket_id'], '-'))}</td>
      <td><span class="o2-tag">${esc(pick(t, ['type', 'source', 'category', 'target_type'], '内容'))}</span></td>
      <td><span class="o2-cell">${esc(String(pick(t, ['content', 'title', 'summary', 'text'], '')).slice(0, 120))}${pick(t, ['reason', 'report_reason'], '') ? '<br><span style="color:var(--sub);font-size:12px;">原因：' + esc(pick(t, ['reason', 'report_reason'], '')) + '</span>' : ''}</span></td>
      <td>${userOf(t)}</td>
      <td><span class="o2-tag ${t.status === 'approved' || t.status === 'passed' ? 'green' : t.status === 'rejected' ? 'red' : t.status === 'pending' ? 'orange' : 'dark'}">${esc(reviewStName(t.status))}</span></td>
      <td>${esc(pick(t, ['assignee_name', 'assignee', 'handler', 'reviewer'], '未认领'))}</td>
      <td style="white-space:nowrap;">${fmtT(pick(t, ['created_at', 'updated_at'], 0))}</td>
      <td><div class="ops">${done ? '<span style="color:var(--sub);font-size:12px;">已处理</span>' : `
        <button class="tbtn" onclick="o2RvHandle(${i},'claim')">认领</button>
        <button class="tbtn" onclick="o2RvHandle(${i},'approve')">通过</button>
        <button class="tbtn danger" onclick="o2RvHandle(${i},'reject')">驳回</button>
        <button class="tbtn" onclick="o2RvHandle(${i},'transfer')">转交</button>`}
      </div></td></tr>`;
    }).join('');
    $('tabContent').innerHTML = head('审核工单', '内容审核任务队列：认领后处理，可勾选批量通过 / 驳回') +
      statusTabs(REVIEW_ST, RV.status, RV.counts, 'o2RvTab') +
      (err ? errHtml(err) : `<div class="card">
        <div class="o2-filters">
          <span id="rvSelInfo" style="color:var(--sub);font-size:12px;">已选 0 条</span>
          <button class="small" id="rvBatchClaim" onclick="o2RvBatch('claim')" disabled>批量认领</button>
          <button class="small" id="rvBatchApprove" onclick="o2RvBatch('approve')" disabled>批量通过</button>
          <button class="small danger" id="rvBatchReject" onclick="o2RvBatch('reject')" disabled>批量驳回</button>
        </div>
        <table style="width:100%;"><thead><tr>
          <th><label style="display:inline-flex;gap:6px;align-items:center;"><input type="checkbox" class="o2-check" id="rvAll" onchange="o2RvAll(this.checked)">全选</label></th>
          <th>工单号</th><th>类型</th><th>内容 / 原因</th><th>相关用户</th><th>状态</th><th>处理人</th><th>时间</th><th>操作</th></tr></thead>
        <tbody>${trs || emptyRow(9, '该状态下暂无审核工单')}</tbody></table>
        ${pager('reviewtickets', RV.page, RV.total, RV.size, 'o2RvPage')}
      </div>`);
  };
  window.o2RvTab = s => { RV.status = s; RV.page = 1; window.tabOps2ReviewTickets(); };
  window.o2RvPage = p => { if (p < 1) return; RV.page = p; window.tabOps2ReviewTickets(); };
  const rvSelected = () => [...document.querySelectorAll('.o2-rv-check:checked')].map(x => x.value).filter(Boolean);
  window.o2RvCount = () => {
    const n = rvSelected().length;
    const info = $('rvSelInfo'); if (info) info.textContent = '已选 ' + n + ' 条';
    ['rvBatchClaim', 'rvBatchApprove', 'rvBatchReject'].forEach(id => { const b = $(id); if (b) b.disabled = !n; });
    const all = $('rvAll');
    const boxes = [...document.querySelectorAll('.o2-rv-check:not(:disabled)')];
    if (all) all.checked = n > 0 && n === boxes.length;
  };
  window.o2RvAll = on => {
    document.querySelectorAll('.o2-rv-check:not(:disabled)').forEach(x => { x.checked = !!on; });
    window.o2RvCount();
  };
  const RV_ACTION = { claim: '认领', approve: '通过', reject: '驳回', transfer: '转交' };
  window.o2RvHandle = async (i, action) => {
    const t = RV.rows[i]; if (!t) return;
    const id = pick(t, ['id', 'ticket_id'], '');
    const body = { action };
    if (action === 'reject') {
      const reason = await aPrompt('驳回原因（会记录在工单里，相关用户可见时请写清楚）', '', { title: '驳回审核工单 #' + id, placeholder: '如：含违规外链' });
      if (reason == null) return;
      body.reason = String(reason).trim();
    } else if (action === 'transfer') {
      const v = await pickAdminOps2('转交给哪位管理员？');
      if (v == null || !String(v).trim()) return;
      const target = String(v).trim();
      if (/^\d+$/.test(target)) { body.assignee_id = Number(target); body.target_admin_id = Number(target); }
      else { body.assignee = target; body.assignee_account = target; }
    } else if (!await aConfirm(`确认${RV_ACTION[action]}审核工单 #${id}？`, { title: RV_ACTION[action] + '确认', okText: '确认' + RV_ACTION[action] })) return;
    try {
      await afetch('/admin/api/ops2/review-tickets/' + encodeURIComponent(id) + '/handle', { method: 'POST', body });
      toast('工单 #' + id + ' 已' + RV_ACTION[action], 'ok');
      window.tabOps2ReviewTickets();
    } catch (e) { aAlert(e.message); }
  };
  window.o2RvBatch = async action => {
    const ids = rvSelected();
    if (!ids.length) return toast('先勾选要批量处理的工单', 'warn');
    const body = { ids: ids.map(x => /^\d+$/.test(x) ? Number(x) : x), action };
    if (action === 'reject') {
      const reason = await aPrompt(`批量驳回 ${ids.length} 条工单，驳回原因：`, '', { title: '批量驳回确认', placeholder: '如：批量违规内容' });
      if (reason == null) return;
      body.reason = String(reason).trim();
    } else if (!await aConfirm(`确认批量${RV_ACTION[action]}已选的 ${ids.length} 条审核工单？`, { title: '批量' + RV_ACTION[action] + '确认', okText: '确认' + RV_ACTION[action] })) return;
    try {
      const r = await afetch('/admin/api/ops2/review-tickets/batch', { method: 'POST', body });
      const done = pick(r, ['done', 'count', 'handled', 'success'], null);
      toast('批量' + RV_ACTION[action] + '完成' + (done != null ? '，成功 ' + done + ' 条' : '，共 ' + ids.length + ' 条'), 'ok');
      window.tabOps2ReviewTickets();
    } catch (e) { aAlert(e.message); }
  };

  /* ================= 6. 自动审核规则 =================
     GET/POST /admin/api/ops2/mod-rules
     PUT/DELETE /admin/api/ops2/mod-rules/:id
     字段 name/type(link|spam|keyword|media)/pattern/action(block|hide|review)/enabled
     GET /admin/api/ops2/mod-hits */
  const MOD_TYPES = {
    link: ['链接拦截', '匹配消息 / 动态里的网址。pattern 填要拦截的域名或链接特征，如 example.com、短链域名；命中即按右侧动作处理。'],
    spam: ['刷屏 / 广告', '匹配重复刷屏、广告引流特征。pattern 填特征词或正则，如 加微信、刷单、引流话术。'],
    keyword: ['敏感关键词', '匹配文本中的关键词。pattern 填关键词，多个词用 | 分隔，如 词1|词2|词3。'],
    media: ['媒体内容', '匹配图片 / 视频等媒体。pattern 填媒体特征或文件类型，如 图片哈希、视频时长阈值说明等，以后端支持为准。'],
  };
  const MOD_ACTIONS = {
    block: ['直接拦截', '命中内容不让发出 / 不予发布，用户会收到拦截提示。'],
    hide: ['隐藏内容', '内容发出但对其他用户隐藏（仅作者自己可见），适合先压制再复核。'],
    review: ['转人工审核', '内容进入「审核工单」队列，由管理员认领后通过或驳回。'],
  };
  const MR = { rows: [], editing: null };
  window.tabOps2ModRules = async function () {
    let d = null, err = null;
    try { d = await afetch('/admin/api/ops2/mod-rules'); } catch (e) { err = e; }
    MR.rows = listOf(d, ['list', 'rows', 'items', 'rules', 'data']);
    const e = MR.editing || {};
    const trs = MR.rows.map((r, i) => `<tr>
      <td><b>${esc(pick(r, ['name', 'title'], '-'))}</b></td>
      <td><span class="o2-tag">${esc((MOD_TYPES[r.type] || [])[0] || r.type || '-')}</span></td>
      <td><span class="o2-cell">${esc(pick(r, ['pattern', 'keyword', 'rule'], ''))}</span></td>
      <td>${esc((MOD_ACTIONS[r.action] || [])[0] || r.action || '-')}</td>
      <td class="n">${pick(r, ['hits', 'hit_count', 'hits_count'], '-')}</td>
      <td><input type="checkbox" class="sw" ${r.enabled ? 'checked' : ''} onchange="o2ModToggle(${i}, this.checked, this)" title="启用 / 停用"></td>
      <td><div class="ops">
        <button class="tbtn" onclick="o2ModEdit(${i})">编辑</button>
        <button class="tbtn danger" onclick="o2ModDelete(${i})">删除</button>
      </div></td></tr>`).join('');
    $('tabContent').innerHTML = head('自动审核规则', '内容发出时自动匹配规则：拦截、隐藏或转人工审核；命中记录在页面下方') + `
      <div class="card">
        <h3 style="margin-bottom:6px;">${MR.editing ? '编辑规则 #' + esc(pick(e, ['id'], '')) : '新建规则'}</h3>
        <div class="form-grid">
          <label>规则名称<input id="mrName" maxlength="60" placeholder="如：拦截赌博引流链接" value="${esc(pick(e, ['name'], ''))}"></label>
          <label>规则类型<select id="mrType" onchange="o2ModDesc()">${Object.entries(MOD_TYPES).map(([k, v]) => `<option value="${k}" ${e.type === k ? 'selected' : ''}>${v[0]}（${k}）</option>`).join('')}</select></label>
          <label>命中动作<select id="mrAction" onchange="o2ModDesc()">${Object.entries(MOD_ACTIONS).map(([k, v]) => `<option value="${k}" ${e.action === k ? 'selected' : ''}>${v[0]}（${k}）</option>`).join('')}</select></label>
          <label>启用状态<select id="mrEnabled"><option value="1" ${e.enabled === false || e.enabled === 0 ? '' : 'selected'}>启用</option><option value="0" ${e.enabled === false || e.enabled === 0 ? 'selected' : ''}>停用</option></select></label>
        </div>
        <div class="o2-desc" id="mrTypeDesc"></div>
        <div class="o2-desc" id="mrActionDesc"></div>
        <div class="o2-field"><label>匹配模式 pattern</label>
          <input id="mrPattern" maxlength="500" placeholder="按上方类型说明填写，如域名、关键词（多个用 | 分隔）或正则" value="${esc(pick(e, ['pattern'], ''))}"></div>
        <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">
          <button class="primary" onclick="o2ModSave(this)">${MR.editing ? '保存修改' : '创建规则'}</button>
          ${MR.editing ? '<button onclick="o2ModCancelEdit()">取消编辑</button>' : ''}
        </div>
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">现有规则（${MR.rows.length}）</h3>
      ${err ? errHtml(err) : `
      <table style="width:100%;"><thead><tr><th>名称</th><th>类型</th><th>匹配模式</th><th>动作</th><th class="n">命中次数</th><th>启用</th><th>操作</th></tr></thead>
      <tbody>${trs || emptyRow(7, '暂无自动审核规则，在上方新建一条')}</tbody></table>`}
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">命中记录</h3><div id="mrHits"><div class="o2-empty">加载中…</div></div></div>`;
    window.o2ModDesc();
    loadModHits();
  };
  window.o2ModDesc = () => {
    const t = $('mrType'), a = $('mrAction');
    if (t && $('mrTypeDesc')) $('mrTypeDesc').textContent = '类型说明：' + ((MOD_TYPES[t.value] || [])[1] || '');
    if (a && $('mrActionDesc')) $('mrActionDesc').textContent = '动作说明：' + ((MOD_ACTIONS[a.value] || [])[1] || '');
  };
  async function loadModHits() {
    const box = $('mrHits'); if (!box) return;
    try {
      const d = await afetch('/admin/api/ops2/mod-hits?page=1&size=30');
      const rows = listOf(d, ['list', 'rows', 'items', 'hits', 'data']);
      box.innerHTML = `<table style="width:100%;"><thead><tr><th>时间</th><th>命中规则</th><th>用户</th><th>命中内容</th><th>执行动作</th></tr></thead><tbody>${
        rows.map(r => `<tr><td style="white-space:nowrap;">${timeOf(r)}</td>
          <td>${esc(pick(r, ['rule_name', 'rule', 'name'], '-'))}</td>
          <td>${userOf(r)}</td>
          <td><span class="o2-cell">${esc(String(pick(r, ['content', 'text', 'matched', 'snippet'], '')).slice(0, 120))}</span></td>
          <td>${esc((MOD_ACTIONS[r.action] || [])[0] || pick(r, ['action', 'result'], '-'))}</td></tr>`).join('')
        || emptyRow(5, '暂无命中记录')
      }</tbody></table>`;
    } catch (e) { box.innerHTML = errHtml(e); }
  }
  window.o2ModEdit = i => { MR.editing = MR.rows[i] || null; window.tabOps2ModRules().then(() => window.scrollTo(0, 0)); };
  window.o2ModCancelEdit = () => { MR.editing = null; window.tabOps2ModRules(); };
  window.o2ModSave = async btn => {
    const body = {
      name: $('mrName').value.trim(),
      type: $('mrType').value,
      pattern: $('mrPattern').value.trim(),
      action: $('mrAction').value,
      enabled: $('mrEnabled').value === '1',
    };
    if (!body.name) return toast('规则名称必填', 'warn');
    if (!body.pattern) return toast('匹配模式 pattern 必填', 'warn');
    const isEdit = !!MR.editing;
    if (!await aConfirm(
      `${isEdit ? '保存规则修改' : '创建自动审核规则'}？\n\n名称：${body.name}\n类型：${(MOD_TYPES[body.type] || [])[0]}\n模式：${body.pattern}\n动作：${(MOD_ACTIONS[body.action] || [])[0]}\n状态：${body.enabled ? '启用（立即生效）' : '停用'}`,
      { title: isEdit ? '保存规则确认' : '创建规则确认', okText: isEdit ? '保存' : '创建' })) return;
    btn.disabled = true;
    try {
      if (isEdit) await afetch('/admin/api/ops2/mod-rules/' + encodeURIComponent(pick(MR.editing, ['id'], '')), { method: 'PUT', body });
      else await afetch('/admin/api/ops2/mod-rules', { method: 'POST', body });
      toast(isEdit ? '规则已保存' : '规则已创建', 'ok');
      MR.editing = null;
      window.tabOps2ModRules();
    } catch (e) { aAlert(e.message); btn.disabled = false; }
  };
  window.o2ModToggle = async (i, on, el) => {
    const r = MR.rows[i]; if (!r) return;
    try {
      await afetch('/admin/api/ops2/mod-rules/' + encodeURIComponent(pick(r, ['id'], '')), {
        method: 'PUT',
        body: { name: r.name, type: r.type, pattern: r.pattern, action: r.action, enabled: !!on },
      });
      r.enabled = !!on;
      toast('规则「' + pick(r, ['name'], '') + '」已' + (on ? '启用' : '停用'), 'ok');
    } catch (e) { if (el) el.checked = !on; aAlert(e.message); }
  };
  window.o2ModDelete = async i => {
    const r = MR.rows[i]; if (!r) return;
    if (!await aConfirm(`确认删除自动审核规则「${pick(r, ['name'], '')}」？\n删除后不再匹配该规则，历史命中记录保留。`, { title: '删除规则确认', okText: '删除', danger: true })) return;
    try {
      await afetch('/admin/api/ops2/mod-rules/' + encodeURIComponent(pick(r, ['id'], '')), { method: 'DELETE' });
      toast('规则已删除', 'ok');
      if (MR.editing && pick(MR.editing, ['id'], '') === pick(r, ['id'], '')) MR.editing = null;
      window.tabOps2ModRules();
    } catch (e) { aAlert(e.message); }
  };

  /* ================= 7. 推送中心 =================
     POST /admin/api/ops2/push {target_type:all|group|users|tag, group?, user_ids?, tag?, title, content}
     GET /admin/api/ops2/push/records */
  const PUSH_GROUPS = { vip: 'VIP 用户', svip: 'SVIP 用户', normal: '普通用户' };
  const PS = { target: 'all', group: 'vip' };
  window.tabOps2Push = async function () {
    $('tabContent').innerHTML = head('推送中心', '向全部用户、用户组、指定用户或标签用户发送站内推送，发送前先看手机预览') + `
      <div class="o2-grid2">
        <div class="card">
          <h3 style="margin-bottom:10px;">新建推送</h3>
          <div class="o2-tabs" id="psTargets">
            ${[['all', '全部用户'], ['group', '用户组'], ['users', '指定用户'], ['tag', '按标签']].map(([k, l]) =>
              `<button class="${PS.target === k ? 'on' : ''}" data-xcarg1="${esc(k)}" onclick="o2PushTarget(this.dataset.xcarg1)">${l}</button>`).join('')}
          </div>
          <div id="psTargetExtra">${pushTargetExtraHtml()}</div>
          <div class="o2-field"><label>推送标题</label>
            <input id="psTitle" maxlength="60" placeholder="如：新功能上线" oninput="o2PushPreview()"></div>
          <div class="o2-field"><label>推送内容</label>
            <textarea id="psContent" maxlength="500" placeholder="推送正文，用户点开通知即可看到…" oninput="o2PushPreview()"></textarea></div>
          <div style="display:flex;gap:8px;margin-top:16px;">
            <button class="primary" style="flex:1;min-height:40px;" onclick="o2PushSend(this)">发送推送</button>
          </div>
          <div class="o2-desc">发送不可撤回。预计人数在确认弹窗中按定向范围提示，实际投递人数以发送记录为准。</div>
        </div>
        <div class="card">
          <h3 style="margin-bottom:12px;text-align:center;">手机预览</h3>
          <div class="o2-phone">
            <div class="notch"></div>
            <div class="o2-pushcard">
              <div class="pt" id="psPrevTitle">推送标题</div>
              <div class="pc" id="psPrevContent">推送内容会显示在这里，发送前检查一遍错别字和语气。</div>
              <div class="pm"><span>小聊</span><span>现在</span></div>
            </div>
          </div>
        </div>
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">发送记录</h3><div id="psRecords"><div class="o2-empty">加载中…</div></div></div>`;
    loadPushRecords();
  };
  function pushTargetExtraHtml() {
    if (PS.target === 'group') return `<div class="o2-field"><label>选择用户组</label>
      <select id="psGroup" onchange="o2PushGroup(this.value)">${Object.entries(PUSH_GROUPS).map(([k, l]) =>
        `<option value="${k}" ${PS.group === k ? 'selected' : ''}>${l}（${k}）</option>`).join('')}</select></div>`;
    if (PS.target === 'users') return `<div class="o2-field"><label>指定用户 ID（逗号或换行分隔）</label>
      <textarea id="psUserIds" style="min-height:64px;" placeholder="如：12, 35, 108"></textarea></div>`;
    if (PS.target === 'tag') return `<div class="o2-field"><label>用户标签</label>
      <input id="psTag" maxlength="40" placeholder="如：重点关注（与用户画像标签一致）"></div>`;
    return '<div class="o2-desc">将推送给站内全部注册用户，请谨慎使用，避免打扰。</div>';
  }
  window.o2PushTarget = k => {
    PS.target = k;
    const title = ($('psTitle') || {}).value || '', content = ($('psContent') || {}).value || '';
    window.tabOps2Push().then(() => {
      if ($('psTitle')) $('psTitle').value = title;
      if ($('psContent')) $('psContent').value = content;
      window.o2PushPreview();
    });
  };
  window.o2PushGroup = v => { PS.group = v; };
  window.o2PushPreview = () => {
    const t = ($('psTitle') || {}).value || '', c = ($('psContent') || {}).value || '';
    if ($('psPrevTitle')) $('psPrevTitle').textContent = t.trim() || '推送标题';
    if ($('psPrevContent')) $('psPrevContent').textContent = c.trim() || '推送内容会显示在这里，发送前检查一遍错别字和语气。';
  };
  window.o2PushSend = async btn => {
    const title = $('psTitle').value.trim(), content = $('psContent').value.trim();
    if (!title || !content) return toast('标题和内容都要填写', 'warn');
    const body = { target_type: PS.target, target: PS.target, title, content };
    let scopeText = '全部注册用户';
    if (PS.target === 'group') {
      body.group = ($('psGroup') || {}).value || PS.group;
      scopeText = '「' + (PUSH_GROUPS[body.group] || body.group) + '」用户组';
    } else if (PS.target === 'users') {
      const ids = (($('psUserIds') || {}).value || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean);
      if (!ids.length) return toast('先填写指定用户 ID', 'warn');
      body.user_ids = ids.map(x => /^\d+$/.test(x) ? Number(x) : x);
      scopeText = '指定的 ' + ids.length + ' 位用户';
    } else if (PS.target === 'tag') {
      body.tag = (($('psTag') || {}).value || '').trim();
      if (!body.tag) return toast('先填写用户标签', 'warn');
      scopeText = '带「' + body.tag + '」标签的用户';
    }
    if (!await aConfirm(
      `确认发送这条推送？\n\n预计发送给：${scopeText}（实际投递人数以服务端为准，发送记录里可看已读率）\n标题：${title}\n内容：${content}\n\n推送发出后不可撤回。`,
      { title: '发送推送确认', okText: '确认发送' })) return;
    btn.disabled = true; btn.textContent = '发送中…';
    try {
      const r = await afetch('/admin/api/ops2/push', { method: 'POST', body });
      const sent = pick(r, ['sent', 'count', 'delivered', 'total'], null);
      toast('推送已发送' + (sent != null ? '，投递 ' + sent + ' 人' : ''), 'ok');
      if ($('psTitle')) $('psTitle').value = '';
      if ($('psContent')) $('psContent').value = '';
      window.o2PushPreview();
      loadPushRecords();
    } catch (e) { aAlert(e.message); }
    btn.disabled = false; btn.textContent = '发送推送';
  };
  async function loadPushRecords() {
    const box = $('psRecords'); if (!box) return;
    try {
      const d = await afetch('/admin/api/ops2/push/records?page=1&size=30');
      const rows = listOf(d, ['list', 'rows', 'items', 'records', 'data']);
      box.innerHTML = `<table style="width:100%;"><thead><tr><th>发送时间</th><th>标题 / 内容</th><th>定向范围</th><th class="n">投递人数</th><th class="n">已读</th><th class="n">已读率</th><th>发送人</th></tr></thead><tbody>${
        rows.map(r => {
          const total = num(pick(r, ['total', 'sent', 'sent_count', 'delivered', 'target_count'], 0));
          const read = num(pick(r, ['read_count', 'read', 'reads'], 0));
          let rate = pick(r, ['read_rate', 'rate'], null);
          if (rate == null) rate = total ? Math.round(read / total * 100) : 0;
          else if (num(rate) <= 1 && num(rate) > 0) rate = Math.round(num(rate) * 100);
          else rate = Math.round(num(rate));
          const scope = pick(r, ['target_desc', 'scope', 'target_label'], '') ||
            ({ all: '全部用户', group: '用户组 ' + pick(r, ['group'], ''), users: '指定用户', tag: '标签 ' + pick(r, ['tag'], '') }[pick(r, ['target_type', 'target'], '')] || pick(r, ['target_type', 'target'], '-'));
          return `<tr><td style="white-space:nowrap;">${timeOf(r)}</td>
          <td><span class="o2-cell"><b>${esc(pick(r, ['title'], ''))}</b><br><span style="color:var(--sub);font-size:12px;">${esc(String(pick(r, ['content', 'body'], '')).slice(0, 80))}</span></span></td>
          <td>${esc(scope)}</td>
          <td class="n">${total || '-'}</td><td class="n">${read}</td>
          <td class="n" style="font-weight:600;">${total ? rate + '%' : '-'}</td>
          <td>${esc(pick(r, ['sender', 'created_by', 'admin_name'], '-'))}</td></tr>`;
        }).join('') || emptyRow(7, '暂无推送发送记录')
      }</tbody></table>`;
    } catch (e) { box.innerHTML = errHtml(e); }
  }
})();
