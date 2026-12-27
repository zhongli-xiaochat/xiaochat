/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (v1.5.0) 后台运营增强三期前端：接口监控/错误日志/任务队列/分群/渠道/黑灰名单/
   设备台账/资产总览/定时发布/热度干预/骚扰拦截/话题。接口 /admin/api/ops3/*。
   石墨风、无 emoji；表格带 thead，手机版 mobile.js 卡片化（390 宽零溢出）。 */
(function () {
  'use strict';
  const G = '#2F3440';
  const style = document.createElement('style');
  style.textContent = `
    .o3-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
    .o3-filters input,.o3-filters select{min-width:0}
    .o3-filters .grow{flex:1;min-width:120px}
    .o3-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card);margin-bottom:14px;word-break:break-word}
    .o3-empty{color:var(--sub);padding:18px 4px;text-align:center}
    .o3-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}
    .o3-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}
    .o3-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}
    .o3-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}
    .o3-tag.dark{color:#fff;background:${G};border-color:${G}}
    .o3-mask{position:fixed;inset:0;background:rgba(20,24,32,.45);z-index:1200;display:flex;align-items:flex-end;justify-content:center}
    @media(min-width:768px){.o3-mask{align-items:center}}
    .o3-sheet{background:var(--card,#fff);color:var(--text,#1f2329);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 18px 26px;box-sizing:border-box}
    @media(min-width:768px){.o3-sheet{border-radius:16px}}
    .o3-sheet h3{margin:0 0 4px;font-size:17px}
    .o3-field{margin-top:12px}
    .o3-field label{display:block;font-size:12px;color:var(--sub);margin-bottom:5px}
    .o3-field input,.o3-field select,.o3-field textarea{width:100%;box-sizing:border-box}
    .o3-field textarea{min-height:76px;resize:vertical}
    .o3-desc{font-size:12px;color:var(--sub);margin-top:5px;line-height:1.6}
    .o3-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin-bottom:14px}
    .o3-stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}
    .o3-stat .n{font-size:22px;font-weight:600}
    .o3-stat .l{font-size:12px;color:var(--sub);margin-top:2px}
    .o3-check{width:18px;height:18px;accent-color:${G}}
    .content td .o3-cell{word-break:break-word;white-space:pre-wrap}
  `;
  document.head.appendChild(style);
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const yuan = c => '¥' + (num(c) / 100).toFixed(2);
  const errHtml = e => `<div class="o3-err">加载失败：${esc((e && e.message) || String(e))}</div>`;
  const emptyRow = (cols, txt) => `<tr><td colspan="${cols}"><div class="o3-empty">${esc(txt || '暂无数据')}</div></td></tr>`;
  const head = (t, sub) => `<h2 style="margin-bottom:4px;">${esc(t)}</h2><div style="color:var(--sub);font-size:12px;margin-bottom:14px;">${esc(sub || '')}</div>`;
  const stat = (n, l) => `<div class="o3-stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`;
  function openSheet(html) {
    closeSheet();
    const mask = document.createElement('div');
    mask.className = 'o3-mask'; mask.id = 'o3Mask';
    mask.innerHTML = '<div class="o3-sheet">' + html + '</div>';
    mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask.querySelector('.o3-sheet');
  }
  function closeSheet() { const m = $('o3Mask'); if (m) m.remove(); }
  window.o3CloseSheet = closeSheet;
  const val = id => { const el = $(id); return el ? el.value.trim() : ''; };

  /* ===== 1. 接口监控 ===== */
  const AM = { hours: 24 };
  window.tabOps3ApiMon = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/apimon/overview?hours=' + AM.hours); }
    catch (e) { $('tabContent').innerHTML = head('接口监控', '') + errHtml(e); return; }
    const t = d.total || {}, s = d.settings || {};
    $('tabContent').innerHTML = head('接口监控', '接口报错、超时与高频刷接口统计；超阈值自动限流并告警进异常中心') + `
      <div class="o3-filters">
        ${[1, 6, 24, 168].map(h => `<button class="${AM.hours === h ? 'primary' : ''}" onclick="o3AmHours(${h})">近${h >= 24 ? (h / 24) + '天' : h + '小时'}</button>`).join('')}
        <span style="flex:1"></span>
        <label style="font-size:12px;color:var(--sub)">高频阈值/分钟 <input id="amFlood" type="number" value="${s.api_flood_per_min}" style="width:80px"></label>
        <label style="font-size:12px;color:var(--sub)">慢接口ms <input id="amSlow" type="number" value="${s.api_slow_ms}" style="width:80px"></label>
        <label style="font-size:12px;color:var(--sub)"><input id="amThrottle" type="checkbox" class="sw o3-check" ${s.api_auto_throttle ? 'checked' : ''}> 自动限流</label>
        <button class="primary" onclick="o3AmSave()">保存</button>
      </div>
      <div class="o3-grid">
        ${stat(t.count || 0, '总请求')}${stat((t.err || 0) + '（' + (t.err_rate || 0) + '%）', '5xx 错误')}
        ${stat(t.slow || 0, '慢接口次数')}${stat((t.avg_ms || 0) + 'ms', '平均耗时')}
        ${stat((t.max_ms || 0) + 'ms', '最大耗时')}${stat((d.floods || []).length, '高频告警（近20条）')}
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">接口排行（按请求量）</h3>
      <table style="width:100%;"><thead><tr><th>接口</th><th>方法</th><th class="n">请求</th><th class="n">错误</th><th class="n">错误率</th><th class="n">慢</th><th class="n">平均ms</th><th class="n">最大ms</th></tr></thead><tbody>
      ${(d.routes || []).map(r => `<tr><td><span class="o3-cell">${esc(r.route_key)}</span></td><td>${esc(r.method)}</td>
        <td class="n">${r.count}</td><td class="n">${r.err_count ? '<span class="o3-tag red">' + r.err_count + '</span>' : 0}</td>
        <td class="n">${r.err_rate}%</td><td class="n">${r.slow_count || 0}</td><td class="n">${r.avg_ms}</td><td class="n">${r.max_ms}</td></tr>`).join('') || emptyRow(8, '暂无接口数据，有用户访问后自动统计')}
      </tbody></table></div>
      <div class="card"><h3 style="margin-bottom:10px;">高频刷接口告警</h3>
      <table style="width:100%;"><thead><tr><th>时间</th><th>告警</th><th class="n">次数</th><th>状态</th></tr></thead><tbody>
      ${(d.floods || []).map(f => `<tr><td style="white-space:nowrap;">${fmtT(f.last_at)}</td><td><span class="o3-cell">${esc(f.message)}</span></td><td class="n">${f.count}</td><td>${esc(f.status)}</td></tr>`).join('') || emptyRow(4, '暂无高频告警')}
      </tbody></table></div>`;
  };
  window.o3AmHours = h => { AM.hours = h; window.tabOps3ApiMon(); };
  window.o3AmSave = async () => {
    try {
      await afetch('/admin/api/ops3/apimon/settings', { method: 'POST', body: {
        api_flood_per_min: Number(val('amFlood')), api_slow_ms: Number(val('amSlow')),
        api_auto_throttle: $('amThrottle').checked } });
      toast('已保存', 'ok'); window.tabOps3ApiMon();
    } catch (e) { aAlert(e.message); }
  };

  /* ===== 2. 错误日志中心 ===== */
  const CE = { page: 1, platform: '', version: '', type: '', keyword: '' };
  window.tabOps3ClientErrors = async function () {
    const q = new URLSearchParams({ page: CE.page, size: 30 });
    if (CE.platform) q.set('platform', CE.platform);
    if (CE.version) q.set('app_version', CE.version);
    if (CE.type) q.set('error_type', CE.type);
    if (CE.keyword) q.set('keyword', CE.keyword);
    let d;
    try { d = await afetch('/admin/api/ops3/client-errors?' + q); }
    catch (e) { $('tabContent').innerHTML = head('错误日志中心', '') + errHtml(e); return; }
    const sel = (id, cur, opts, label) => `<select id="${id}"><option value="">${label}</option>${opts.map(o =>
      `<option value="${esc(o.v)}" ${cur === o.v ? 'selected' : ''}>${esc(o.v || '未知')}（${o.c}）</option>`).join('')}</select>`;
    $('tabContent').innerHTML = head('错误日志中心', 'App 端崩溃与前端异常自动上报，按版本/机型/类型分类，方便定位 APK Bug') + `
      <div class="o3-grid">
        ${stat(d.total || 0, '错误总数（当前筛选）')}
        ${stat((d.by_version || []).length ? (d.by_version[0].app_version || '未知') + ' · ' + d.by_version[0].c : '-', '错误最多版本')}
        ${stat((d.by_model || []).length ? d.by_model[0].device_model + ' · ' + d.by_model[0].c : '-', '错误最多机型')}
        ${stat((d.top_fingerprints || []).length ? d.top_fingerprints[0].c + ' 次' : '-', '最高频同一错误')}
      </div>
      <div class="o3-filters">
        ${sel('cePlatform', CE.platform, [{ v: 'android', c: '' }, { v: 'web', c: '' }, { v: 'ios', c: '' }], '全部平台')}
        ${sel('ceVersion', CE.version, (d.by_version || []).map(r => ({ v: r.app_version, c: r.c })), '全部版本')}
        ${sel('ceType', CE.type, (d.by_type || []).map(r => ({ v: r.error_type, c: r.c })), '全部类型')}
        <input id="ceKw" class="grow" placeholder="搜错误信息/机型" value="${esc(CE.keyword)}">
        <button class="primary" onclick="o3CeSearch()">筛选</button>
        <button onclick="o3CeClean()">清理30天前</button>
      </div>
      <table style="width:100%;"><thead><tr><th>时间</th><th>错误</th><th>类型</th><th>版本/平台</th><th>机型</th><th>用户</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map((r, i) => `<tr><td style="white-space:nowrap;">${fmtT(r.created_at)}</td>
        <td><span class="o3-cell">${esc(String(r.message).slice(0, 120))}</span></td>
        <td><span class="o3-tag ${r.error_type === 'crash' ? 'red' : 'orange'}">${esc(r.error_type)}</span></td>
        <td>${esc(r.app_version || '-')} / ${esc(r.platform || '-')}</td><td>${esc(r.device_model || '-')}</td>
        <td>${esc(r.username || r.account || (r.user_id ? '#' + r.user_id : '未登录'))}</td>
        <td><button class="tbtn" onclick="o3CeDetail(${i})">详情</button></td></tr>`).join('') || emptyRow(7, '暂无错误上报，App 正常运行中')}
      </tbody></table>
      <div class="pager"><button onclick="o3CePage(${CE.page - 1})" ${CE.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${CE.page} 页 · 共 ${d.total || 0} 条</span>
      <button onclick="o3CePage(${CE.page + 1})" ${CE.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
    window.__o3CeRows = d.items || [];
  };
  window.o3CeSearch = () => { CE.platform = val('cePlatform'); CE.version = val('ceVersion'); CE.type = val('ceType'); CE.keyword = val('ceKw'); CE.page = 1; window.tabOps3ClientErrors(); };
  window.o3CePage = p => { if (p >= 1) { CE.page = p; window.tabOps3ClientErrors(); } };
  window.o3CeDetail = i => {
    const r = (window.__o3CeRows || [])[i]; if (!r) return;
    openSheet(`<h3>错误详情</h3><div class="o3-desc">${fmtT(r.created_at)} · ${esc(r.platform)} ${esc(r.app_version)} · ${esc(r.device_model)} ${esc(r.os_version)}</div>
      <div class="o3-field"><label>错误信息</label><div class="o3-cell" style="font-size:13px;">${esc(r.message)}</div></div>
      <div class="o3-field"><label>页面</label><div class="o3-cell" style="font-size:12px;">${esc(r.page || '-')}</div></div>
      <div class="o3-field"><label>堆栈</label><pre style="white-space:pre-wrap;word-break:break-word;font-size:11px;background:var(--page);border:1px solid var(--line);border-radius:8px;padding:10px;max-height:40vh;overflow:auto;">${esc(r.stack || '无')}</pre></div>
      <div class="row" style="margin-top:16px;"><button class="primary" style="flex:1" onclick="o3CloseSheet()">关闭</button></div>`);
  };
  window.o3CeClean = async () => {
    if (!await aConfirm('清理 30 天前的错误日志？', { title: '清理确认' })) return;
    try { const r = await afetch('/admin/api/ops3/client-errors/clean', { method: 'POST', body: { days: 30 } });
      toast('已清理 ' + r.deleted + ' 条', 'ok'); window.tabOps3ClientErrors(); } catch (e) { aAlert(e.message); }
  };

  /* ===== 3. 任务队列 ===== */
  const TQ = { page: 1, status: '' };
  const TASK_KINDS = { push_notice: '批量推送通知', export_users: '导出用户CSV', scheduled_publish: '执行定时发布', dm_spam_scan: '私信骚扰扫描', refresh_tags: '刷新分层标签', expire_restrictions: '到期自动解封' };
  const TASK_STATUS = { pending: ['待执行', 'orange'], running: ['执行中', 'dark'], done: ['已完成', 'green'], failed: ['失败', 'red'], cancelled: ['已终止', ''] };
  window.tabOps3Tasks = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/tasks?page=' + TQ.page + '&size=30' + (TQ.status ? '&status=' + TQ.status : '')); }
    catch (e) { $('tabContent').innerHTML = head('任务队列', '') + errHtml(e); return; }
    const c = d.counts || {};
    $('tabContent').innerHTML = head('任务队列监控', '推送/导出/定时发布等异步任务统一登记，失败自动重试，可手动重试或终止') + `
      <div class="o3-grid">${stat(c.pending || 0, '待执行')}${stat(c.running || 0, '执行中')}${stat(c.done || 0, '已完成')}${stat(c.failed || 0, '失败')}</div>
      <div class="o3-filters">
        ${['', 'pending', 'running', 'done', 'failed', 'cancelled'].map(s =>
          `<button class="${TQ.status === s ? 'primary' : ''}" data-xcarg1="${esc(s)}" onclick="o3TqStatus(this.dataset.xcarg1)">${s ? TASK_STATUS[s][0] : '全部'}</button>`).join('')}
        <span style="flex:1"></span>
        <select id="tqKind">${Object.keys(TASK_KINDS).map(k => `<option value="${k}">${TASK_KINDS[k]}</option>`).join('')}</select>
        <button class="primary" onclick="o3TqCreate()">新建任务</button>
        <button onclick="o3TqRunDue()">立即执行到期任务</button>
      </div>
      <table style="width:100%;"><thead><tr><th>ID</th><th>任务</th><th>状态</th><th class="n">尝试</th><th>计划时间</th><th>结果/错误</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => { const st = TASK_STATUS[r.status] || [r.status, '']; return `<tr><td>${r.id}</td>
        <td><span class="o3-cell"><b>${esc(r.title)}</b><br><span style="color:var(--sub);font-size:12px;">${esc(TASK_KINDS[r.kind] || r.kind)}</span></span></td>
        <td><span class="o3-tag ${st[1]}">${st[0]}</span></td><td class="n">${r.attempts}/${r.max_attempts}</td>
        <td style="white-space:nowrap;">${fmtT(r.run_at)}</td>
        <td><span class="o3-cell" style="font-size:12px;">${esc(r.last_error || r.result || '-')}</span></td>
        <td><div class="ops">${r.status !== 'running' ? `<button class="tbtn" onclick="o3TqRetry(${r.id})">重试</button>` : ''}
        ${r.status === 'pending' || r.status === 'failed' ? `<button class="tbtn danger" onclick="o3TqCancel(${r.id})">终止</button>` : ''}</div></td></tr>`; }).join('') || emptyRow(7, '暂无任务')}
      </tbody></table>
      <div class="pager"><button onclick="o3TqPage(${TQ.page - 1})" ${TQ.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${TQ.page} 页 · 共 ${d.total || 0} 条</span>
      <button onclick="o3TqPage(${TQ.page + 1})" ${TQ.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3TqStatus = s => { TQ.status = s; TQ.page = 1; window.tabOps3Tasks(); };
  window.o3TqPage = p => { if (p >= 1) { TQ.page = p; window.tabOps3Tasks(); } };
  window.o3TqCreate = async () => {
    const kind = val('tqKind');
    let payload = {};
    if (kind === 'push_notice') {
      const title = await aPrompt('推送标题'); if (!title) return;
      const content = await aPrompt('推送内容（将发给全部用户）', '', { multiline: true }); if (!content) return;
      if (!await aConfirm('确认给全部用户推送「' + title + '」？', { title: '推送确认' })) return;
      payload = { title, content };
    }
    try { await afetch('/admin/api/ops3/tasks', { method: 'POST', body: { kind, title: TASK_KINDS[kind], payload } });
      toast('任务已创建，稍后自动执行', 'ok'); window.tabOps3Tasks(); } catch (e) { aAlert(e.message); }
  };
  window.o3TqRetry = async id => { try { await afetch('/admin/api/ops3/tasks/' + id + '/retry', { method: 'POST', body: {} }); toast('已重试', 'ok'); window.tabOps3Tasks(); } catch (e) { aAlert(e.message); } };
  window.o3TqCancel = async id => { if (!await aConfirm('终止这个任务？')) return;
    try { await afetch('/admin/api/ops3/tasks/' + id + '/cancel', { method: 'POST', body: {} }); window.tabOps3Tasks(); } catch (e) { aAlert(e.message); } };
  window.o3TqRunDue = async () => { try { const r = await afetch('/admin/api/ops3/tasks/run-due', { method: 'POST', body: {} });
    toast('执行完成 ' + r.done + ' 个，失败 ' + r.failed + ' 个', 'ok'); window.tabOps3Tasks(); } catch (e) { aAlert(e.message); } };

  /* ===== 4. 用户分层 & 分群 ===== */
  const SG = { editing: null };
  const rulesText = r => {
    const p = [];
    if (r.active_within_days != null) p.push(r.active_within_days + '天内活跃');
    if (r.inactive_days != null) p.push(r.inactive_days + '天未活跃');
    if (r.spend_min_yuan != null) p.push('消费≥¥' + r.spend_min_yuan);
    if (r.risk_min != null) p.push('风险≥' + r.risk_min);
    if (r.registered_within_days != null) p.push(r.registered_within_days + '天内注册');
    if (r.registered_before_days != null) p.push('注册超' + r.registered_before_days + '天');
    if (r.has_loan != null) p.push(r.has_loan ? '有贷款' : '无贷款');
    if (r.has_stock != null) p.push(r.has_stock ? '有炒股' : '未炒股');
    if (r.vip_min != null) p.push('VIP≥' + r.vip_min);
    if (r.tag) p.push('标签:' + r.tag);
    return p.join(' · ') || '全部用户';
  };
  const ruleField = (id, label, v) => `<div class="o3-field"><label>${label}</label><input id="${id}" type="number" value="${v != null ? v : ''}" placeholder="不填不限"></div>`;
  window.tabOps3Segments = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/segments'); }
    catch (e) { $('tabContent').innerHTML = head('用户分层分群', '') + errHtml(e); return; }
    const r = SG.editing ? SG.editing.rules : {};
    $('tabContent').innerHTML = head('用户分层 & 分群', '按活跃/消费/风险/注册/贷款/炒股动态圈人，定向推送、公告或限制；自动标签每日口径刷新') + `
      <div class="card"><h3>${SG.editing ? '编辑分群' : '新建分群'}</h3>
        <div class="o3-field"><label>分群名称</label><input id="sgName" value="${esc(SG.editing ? SG.editing.name : '')}" placeholder="如：高消费活跃用户"></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0 12px;">
          ${ruleField('sgActive', '活跃：N天内活跃', r.active_within_days)}
          ${ruleField('sgInactive', '沉睡：N天未活跃', r.inactive_days)}
          ${ruleField('sgSpend', '累计消费≥（元）', r.spend_min_yuan)}
          ${ruleField('sgRisk', '风险分≥', r.risk_min)}
          ${ruleField('sgRegIn', '注册：N天内', r.registered_within_days)}
          ${ruleField('sgRegBefore', '注册：超过N天', r.registered_before_days)}
          ${ruleField('sgVip', 'VIP等级≥', r.vip_min)}
          <div class="o3-field"><label>贷款</label><select id="sgLoan"><option value="">不限</option>
            <option value="1" ${r.has_loan === true ? 'selected' : ''}>有贷款</option><option value="0" ${r.has_loan === false ? 'selected' : ''}>无贷款</option></select></div>
          <div class="o3-field"><label>炒股</label><select id="sgStock"><option value="">不限</option>
            <option value="1" ${r.has_stock === true ? 'selected' : ''}>有持仓</option><option value="0" ${r.has_stock === false ? 'selected' : ''}>无持仓</option></select></div>
          <div class="o3-field"><label>用户标签</label><input id="sgTag" value="${esc(r.tag || '')}" placeholder="如：高消费"></div>
        </div>
        <div class="row" style="margin-top:14px;">
          <button onclick="o3SgPreview()">预览人数</button>
          <button class="primary" onclick="o3SgSave()">${SG.editing ? '保存修改' : '创建分群'}</button>
          ${SG.editing ? '<button onclick="o3SgCancel()">取消编辑</button>' : ''}
          <span style="flex:1"></span>
          <button onclick="o3SgRefreshTags()">刷新自动分层标签</button>
        </div>
        <div id="sgPreview" class="o3-desc"></div>
      </div>
      <div class="card"><h3 style="margin-bottom:8px;">标签分布</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">${(d.tag_counts || []).map(t =>
          `<span class="o3-tag ${t.source === 'segment' ? 'dark' : ''}">${esc(t.tag)} · ${t.c}</span>`).join('') || '<span class="o3-desc">暂无标签，点「刷新自动分层标签」生成</span>'}</div>
      </div>
      <table style="width:100%;"><thead><tr><th>分群</th><th>圈人规则</th><th class="n">人数</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(s => `<tr><td><b>${esc(s.name)}</b></td><td><span class="o3-cell">${esc(rulesText(s.rules))}</span></td>
        <td class="n">${s.member_count}</td>
        <td><div class="ops">
          <button class="tbtn" onclick="o3SgMembers(${s.id})">成员</button>
          <button class="tbtn" onclick="o3SgAction(${s.id},'push')">定向推送</button>
          <button class="tbtn" onclick="o3SgAction(${s.id},'announce')">定向公告</button>
          <button class="tbtn" onclick="o3SgAction(${s.id},'restrict')">定向限制</button>
          <button class="tbtn" onclick="o3SgEdit(${s.id})">编辑</button>
          <button class="tbtn danger" onclick="o3SgDelete(${s.id})">删除</button>
        </div></td></tr>`).join('') || emptyRow(4, '暂无分群，先在上方创建')}
      </tbody></table>`;
    window.__o3Segments = d.items || [];
  };
  const sgRules = () => {
    const r = {};
    const put = (k, id) => { const v = val(id); if (v !== '') r[k] = Number(v); };
    put('active_within_days', 'sgActive'); put('inactive_days', 'sgInactive'); put('spend_min_yuan', 'sgSpend');
    put('risk_min', 'sgRisk'); put('registered_within_days', 'sgRegIn'); put('registered_before_days', 'sgRegBefore');
    put('vip_min', 'sgVip');
    if (val('sgLoan') !== '') r.has_loan = val('sgLoan') === '1';
    if (val('sgStock') !== '') r.has_stock = val('sgStock') === '1';
    if (val('sgTag')) r.tag = val('sgTag');
    return r;
  };
  window.o3SgPreview = async () => {
    try { const r = await afetch('/admin/api/ops3/segments/preview', { method: 'POST', body: sgRules() });
      $('sgPreview').textContent = '命中 ' + r.count + ' 人' + (r.sample && r.sample.length ? '，如：' + r.sample.map(u => u.username + '(#' + u.id + ')').join('、') : '');
    } catch (e) { aAlert(e.message); }
  };
  window.o3SgSave = async () => {
    const name = val('sgName'); if (!name) return toast('先填分群名称', 'warn');
    try {
      if (SG.editing) await afetch('/admin/api/ops3/segments/' + SG.editing.id, { method: 'PUT', body: { name, rules: sgRules() } });
      else await afetch('/admin/api/ops3/segments', { method: 'POST', body: { name, rules: sgRules() } });
      SG.editing = null; toast('已保存', 'ok'); window.tabOps3Segments();
    } catch (e) { aAlert(e.message); }
  };
  window.o3SgEdit = id => { SG.editing = (window.__o3Segments || []).find(s => s.id === id); window.tabOps3Segments().then(() => window.scrollTo(0, 0)); };
  window.o3SgCancel = () => { SG.editing = null; window.tabOps3Segments(); };
  window.o3SgDelete = async id => { if (!await aConfirm('删除这个分群？（不影响用户本身）')) return;
    try { await afetch('/admin/api/ops3/segments/' + id, { method: 'DELETE' }); window.tabOps3Segments(); } catch (e) { aAlert(e.message); } };
  window.o3SgRefreshTags = async () => { try { const r = await afetch('/admin/api/ops3/segments/refresh-tags', { method: 'POST', body: {} });
    toast('已刷新：' + r.users + ' 位用户 / ' + r.tags + ' 个标签', 'ok'); window.tabOps3Segments(); } catch (e) { aAlert(e.message); } };
  window.o3SgMembers = async id => {
    try { const d = await afetch('/admin/api/ops3/segments/' + id + '/members?size=50');
      openSheet(`<h3>分群成员（共 ${d.total} 人，显示前 50）</h3>
        <table style="width:100%;margin-top:12px;"><thead><tr><th>用户</th><th class="n">消费</th><th class="n">余额</th><th>最近活跃</th></tr></thead><tbody>
        ${(d.items || []).map(u => `<tr><td>${esc(u.username)}<span style="color:var(--weak);font-size:11px;"> #${u.id} ${esc(u.account)}</span></td>
          <td class="n">¥${num(u.spend_yuan).toFixed(2)}</td><td class="n">¥${num(u.balance_yuan).toFixed(2)}</td>
          <td style="white-space:nowrap;">${fmtT(u.last_active_at)}</td></tr>`).join('') || emptyRow(4, '暂无成员')}
        </tbody></table>
        <div class="row" style="margin-top:16px;"><button class="primary" style="flex:1" onclick="o3CloseSheet()">关闭</button></div>`);
    } catch (e) { aAlert(e.message); }
  };
  window.o3SgAction = async (id, action) => {
    const seg = (window.__o3Segments || []).find(s => s.id === id);
    if (action === 'restrict') {
      const kind = await aPick({ title: '限制类型', def: 'gray', options: [
        { value: 'gray', label: '🌫 灰名单', sub: '限制发言 / 交易' },
        { value: 'black', label: '⛔ 黑名单', sub: '直接封禁', danger: true }] });
      if (!kind) return;
      const reason = await aPrompt('限制原因', '分群定向限制');
      if (reason == null) return;
      if (!await aConfirm(`确认对分群「${seg.name}」${seg.member_count} 人执行${kind === 'black' ? '封禁' : '灰名单限制'}？`, { danger: kind === 'black' })) return;
      try { const r = await afetch('/admin/api/ops3/segments/' + id + '/action', { method: 'POST', body: { action, kind, reason } });
        toast('已限制 ' + r.restricted + ' 人', 'ok'); } catch (e) { aAlert(e.message); }
      return;
    }
    const title = await aPrompt(action === 'announce' ? '公告标题' : '推送标题');
    if (!title) return;
    const content = await aPrompt('内容', '', { multiline: true });
    if (!content) return;
    if (!await aConfirm(`确认向分群「${seg.name}」${seg.member_count} 人发送？`)) return;
    try { const r = await afetch('/admin/api/ops3/segments/' + id + '/action', { method: 'POST', body: { action, title, content } });
      toast('已发送 ' + r.sent + ' 人', 'ok'); } catch (e) { aAlert(e.message); }
  };

  /* ===== 5. 注册渠道分析 ===== */
  const CH = { days: 30 };
  window.tabOps3Channels = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/channels?days=' + CH.days); }
    catch (e) { $('tabContent').innerHTML = head('注册渠道分析', '') + errHtml(e); return; }
    const totalReg = (d.items || []).reduce((a, r) => a + r.reg_count, 0);
    $('tabContent').innerHTML = head('注册渠道分析', '邀请码/网页/APK/扫码/邮箱渠道的注册量与转化，看哪个渠道拉新效果好') + `
      <div class="o3-filters">${[7, 30, 90, 365].map(n =>
        `<button class="${CH.days === n ? 'primary' : ''}" onclick="o3ChDays(${n})">近${n}天</button>`).join('')}</div>
      <div class="o3-grid">${stat(totalReg, '注册总数')}${(d.items || []).slice(0, 3).map(r => stat(r.reg_count, /注册$/.test(r.channel_name || '') ? r.channel_name : (r.channel_name || '') + '注册') /* (v1.17.4) 渠道名已含「注册」不再拼接成「网页注册注册」 */).join('')}</div>
      <table style="width:100%;"><thead><tr><th>渠道</th><th class="n">注册</th><th class="n">占比</th><th class="n">激活人数</th><th class="n">激活率</th><th class="n">7日留存</th><th class="n">留存率</th><th class="n">付费人数</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td><b>${esc(r.channel_name)}</b></td><td class="n">${r.reg_count}</td>
        <td class="n">${totalReg ? Math.round(r.reg_count / totalReg * 100) : 0}%</td>
        <td class="n">${r.activated}</td><td class="n">${r.activation_rate}%</td>
        <td class="n">${r.retained7}</td><td class="n">${r.retention7_rate}%</td><td class="n">${r.spenders}</td></tr>`).join('') || emptyRow(8, '该时段暂无注册')}
      </tbody></table>
      <div class="o3-desc" style="margin-top:10px;">激活=注册后发过消息或动态；7日留存=注册后第7天仍有活跃记录。新注册会自动标记渠道，老用户显示为「未标记」。</div>
      ${(d.invite_top || []).length ? `<div class="card" style="margin-top:14px;"><h3 style="margin-bottom:10px;">邀请码拉新排行</h3>
        <table style="width:100%;"><thead><tr><th>邀请码</th><th class="n">带来注册</th></tr></thead><tbody>
        ${d.invite_top.map(r => `<tr><td>${esc(r.invite_code)}</td><td class="n">${r.c}</td></tr>`).join('')}
        </tbody></table></div>` : ''}`;
  };
  window.o3ChDays = n => { CH.days = n; window.tabOps3Channels(); };

  /* ===== 6. 黑灰名单池 ===== */
  const BL = { page: 1, kind: '', status: 'active', keyword: '' };
  window.tabOps3Blacklist = async function () {
    const q = new URLSearchParams({ page: BL.page, size: 30 });
    if (BL.kind) q.set('kind', BL.kind);
    if (BL.status) q.set('status', BL.status);
    if (BL.keyword) q.set('keyword', BL.keyword);
    let d;
    try { d = await afetch('/admin/api/ops3/restrictions?' + q); }
    catch (e) { $('tabContent').innerHTML = head('黑名单/灰名单池', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('黑名单 / 灰名单池', '灰名单限制发言与交易（观察期），黑名单直接封禁；支持时长与到期自动解封') + `
      <div class="o3-grid">${stat((d.counts || {}).black || 0, '黑名单（封禁中）')}${stat((d.counts || {}).gray || 0, '灰名单（观察中）')}</div>
      <div class="card"><h3>添加限制</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0 12px;">
          <div class="o3-field"><label>用户账号或ID</label><input id="blUser" placeholder="账号 / 数字ID"></div>
          <div class="o3-field"><label>类型</label><select id="blKind"><option value="gray">灰名单（限发言/交易）</option><option value="black">黑名单（封禁）</option></select></div>
          <div class="o3-field"><label>时长（小时，0=长期）</label><input id="blHours" type="number" value="0"></div>
          <div class="o3-field"><label>原因</label><input id="blReason" placeholder="如：批量发广告"></div>
        </div>
        <div class="row" style="margin-top:12px;">
          <label style="font-size:13px;"><input id="blSpeak" type="checkbox" class="sw o3-check" checked> 限制发言</label>
          <label style="font-size:13px;"><input id="blTrade" type="checkbox" class="sw o3-check" checked> 限制交易</label>
          <button class="primary" onclick="o3BlAdd()">添加</button>
        </div>
      </div>
      <div class="o3-filters">
        ${[['', '全部类型'], ['gray', '灰名单'], ['black', '黑名单']].map(([k, l]) =>
          `<button class="${BL.kind === k ? 'primary' : ''}" data-xcarg1="${esc(k)}" onclick="o3BlKind(this.dataset.xcarg1)">${l}</button>`).join('')}
        ${[['active', '生效中'], ['released', '已释放'], ['expired', '已到期'], ['', '全部状态']].map(([k, l]) =>
          `<button class="${BL.status === k ? 'primary' : ''}" data-xcarg1="${esc(k)}" onclick="o3BlStatus(this.dataset.xcarg1)">${l}</button>`).join('')}
        <input id="blKw" class="grow" placeholder="搜账号/昵称/ID" value="${esc(BL.keyword)}">
        <button onclick="o3BlSearch()">搜索</button>
      </div>
      <table style="width:100%;"><thead><tr><th>用户</th><th>类型</th><th>限制</th><th>原因</th><th>开始</th><th>到期</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td>${esc(r.username || '')}<span style="color:var(--weak);font-size:11px;"> #${r.user_id} ${esc(r.account || '')}</span></td>
        <td><span class="o3-tag ${r.kind === 'black' ? 'red' : 'orange'}">${r.kind === 'black' ? '黑名单' : '灰名单'}</span></td>
        <td>${r.kind === 'black' ? '封禁登录' : [r.restrict_speak ? '发言' : '', r.restrict_trade ? '交易' : ''].filter(Boolean).join('+') || '-'}</td>
        <td><span class="o3-cell">${esc(r.reason || '-')}</span></td>
        <td style="white-space:nowrap;">${fmtT(r.starts_at || r.created_at)}</td>
        <td style="white-space:nowrap;">${r.expires_at ? fmtT(r.expires_at) : '长期'}</td>
        <td>${{ active: '生效中', released: '已释放', expired: '已到期' }[r.status] || r.status}</td>
        <td>${r.status === 'active' ? `<button class="tbtn" onclick="o3BlRelease(${r.id})">解除</button>` : '-'}</td></tr>`).join('') || emptyRow(8, '暂无记录')}
      </tbody></table>
      <div class="pager"><button onclick="o3BlPage(${BL.page - 1})" ${BL.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${BL.page} 页 · 共 ${d.total || 0} 条</span>
      <button onclick="o3BlPage(${BL.page + 1})" ${BL.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3BlKind = k => { BL.kind = k; BL.page = 1; window.tabOps3Blacklist(); };
  window.o3BlStatus = s => { BL.status = s; BL.page = 1; window.tabOps3Blacklist(); };
  window.o3BlSearch = () => { BL.keyword = val('blKw'); BL.page = 1; window.tabOps3Blacklist(); };
  window.o3BlPage = p => { if (p >= 1) { BL.page = p; window.tabOps3Blacklist(); } };
  window.o3BlAdd = async () => {
    const u = val('blUser'); if (!u) return toast('先填用户账号或ID', 'warn');
    const body = { kind: val('blKind'), hours: Number(val('blHours') || 0), reason: val('blReason'),
      restrict_speak: $('blSpeak').checked, restrict_trade: $('blTrade').checked };
    if (/^\d+$/.test(u)) body.user_id = Number(u); else body.account = u;
    if (!await aConfirm(`确认把 ${u} 加入${body.kind === 'black' ? '黑名单封禁' : '灰名单'}？`, { danger: body.kind === 'black' })) return;
    try { await afetch('/admin/api/ops3/restrictions', { method: 'POST', body }); toast('已添加', 'ok'); window.tabOps3Blacklist(); }
    catch (e) { aAlert(e.message); }
  };
  window.o3BlRelease = async id => { if (!await aConfirm('解除这条限制？')) return;
    try { await afetch('/admin/api/ops3/restrictions/' + id + '/release', { method: 'POST', body: {} }); window.tabOps3Blacklist(); } catch (e) { aAlert(e.message); } };

  /* ===== 7. 设备风控台账 ===== */
  const DV = { page: 1, multi: false };
  window.tabOps3Devices = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/devices?page=' + DV.page + '&size=30' + (DV.multi ? '&multi=1' : '')); }
    catch (e) { $('tabContent').innerHTML = head('设备风控台账', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('设备风控台账', '同一设备多账号、模拟器/多开识别；达到阈值自动告警进异常中心') + `
      <div class="o3-grid">${stat(d.total || 0, DV.multi ? '多账号设备' : '设备总数')}${stat(d.flagged_devices || 0, '带风险标记设备')}${stat(d.threshold || 3, '多账号告警阈值')}</div>
      <div class="o3-filters">
        <button class="${!DV.multi ? 'primary' : ''}" onclick="o3DvMulti(0)">全部设备</button>
        <button class="${DV.multi ? 'primary' : ''}" onclick="o3DvMulti(1)">只看多账号</button>
        <span style="flex:1"></span>
        <label style="font-size:12px;color:var(--sub)">告警阈值 <input id="dvThreshold" type="number" value="${d.threshold}" style="width:70px"></label>
        <button onclick="o3DvSave()">保存</button>
      </div>
      <table style="width:100%;"><thead><tr><th>设备</th><th class="n">账号数</th><th>关联账号</th><th>风险标记</th><th class="n">登录次数</th><th>最近活跃</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td><span class="o3-cell">${esc(r.device_model || '未知机型')}<br><span style="color:var(--weak);font-size:11px;">${esc(r.platform)} · ${esc(String(r.device_fp).slice(0, 12))}…</span></span></td>
        <td class="n">${r.alert ? '<span class="o3-tag red">' + r.accounts + '</span>' : r.accounts}</td>
        <td><span class="o3-cell">${(r.users || []).map(u => esc(u.username || u.account || ('#' + u.id))).join('、')}</span></td>
        <td>${r.flags ? '<span class="o3-tag orange">' + esc(r.flags) + '</span>' : '-'}</td>
        <td class="n">${r.logins}</td><td style="white-space:nowrap;">${fmtT(r.last_seen_at)}</td>
        <td><button class="tbtn" data-xcarg1="${esc(r.device_fp)}" data-xcarg2="${esc(r.flags || '')}" onclick="o3DvFlag(this.dataset.xcarg1,this.dataset.xcarg2)">标记</button></td></tr>`).join('') || emptyRow(7, '暂无设备记录，用户登录后自动登记')}
      </tbody></table>
      <div class="pager"><button onclick="o3DvPage(${DV.page - 1})" ${DV.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${DV.page} 页 · 共 ${d.total || 0} 台</span>
      <button onclick="o3DvPage(${DV.page + 1})" ${DV.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3DvMulti = m => { DV.multi = !!m; DV.page = 1; window.tabOps3Devices(); };
  window.o3DvPage = p => { if (p >= 1) { DV.page = p; window.tabOps3Devices(); } };
  window.o3DvSave = async () => { try { await afetch('/admin/api/ops3/devices/settings', { method: 'POST', body: { threshold: Number(val('dvThreshold')) } });
    toast('已保存', 'ok'); window.tabOps3Devices(); } catch (e) { aAlert(e.message); } };
  window.o3DvFlag = async (fp, cur) => {
    const flags = await aPrompt('风险标记（逗号分隔，留空清除）', cur);
    if (flags == null) return;
    try { await afetch('/admin/api/ops3/devices/flag', { method: 'POST', body: { device_fp: fp, flags } }); window.tabOps3Devices(); }
    catch (e) { aAlert(e.message); }
  };

  /* ===== 8. 用户资产总览 ===== */
  const AS = { page: 1, keyword: '' };
  window.tabOps3Assets = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/assets?page=' + AS.page + '&size=20&keyword=' + encodeURIComponent(AS.keyword)); }
    catch (e) { $('tabContent').innerHTML = head('用户资产总览', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('用户资产总览', '虚拟余额、股票持仓、贷款负债、彩票、礼物资产一页汇总（按总资产排序）') + `
      <div class="o3-filters"><input id="asKw" class="grow" placeholder="搜账号/昵称/ID" value="${esc(AS.keyword)}">
        <button class="primary" onclick="o3AsSearch()">搜索</button></div>
      <table style="width:100%;"><thead><tr><th>用户</th><th class="n">钱包余额</th><th class="n">股票持仓(成本)</th><th class="n">存款/理财</th><th class="n">贷款负债</th><th class="n">彩票</th><th class="n">礼物</th><th class="n">总资产</th><th class="n">净资产</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td>${esc(r.username)}<span style="color:var(--weak);font-size:11px;"> #${r.user_id}</span></td>
        <td class="n">${yuan(r.balance_cents)}</td><td class="n">${yuan(r.stock_cost_cents)}${r.stock_kinds ? '<br><span style="color:var(--weak);font-size:11px;">' + r.stock_kinds + ' 只</span>' : ''}</td>
        <td class="n">${yuan((r.deposit_cents || 0) + (r.fin_cents || 0))}</td>
        <td class="n">${r.loan_outstanding_cents ? '<span class="o3-tag orange">' + yuan(r.loan_outstanding_cents) + '</span>' : '¥0.00'}</td>
        <td class="n">${r.lottery_pending || 0} 张</td><td class="n">${r.gift_qty || 0} 件</td>
        <td class="n"><b>${yuan(r.total_assets_cents)}</b></td><td class="n">${yuan(r.net_cents)}</td>
        <td><button class="tbtn" onclick="o3AsDetail(${r.user_id})">明细</button></td></tr>`).join('') || emptyRow(10, '暂无用户')}
      </tbody></table>
      <div class="pager"><button onclick="o3AsPage(${AS.page - 1})" ${AS.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${AS.page} 页</span>
      <button onclick="o3AsPage(${AS.page + 1})" ${AS.page * 20 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3AsSearch = () => { AS.keyword = val('asKw'); AS.page = 1; window.tabOps3Assets(); };
  window.o3AsPage = p => { if (p >= 1) { AS.page = p; window.tabOps3Assets(); } };
  window.o3AsDetail = async uid => {
    try { const d = await afetch('/admin/api/ops3/assets/' + uid);
      openSheet(`<h3>${esc(d.username)} 的资产明细</h3><div class="o3-desc">#${d.user_id} ${esc(d.account)} · VIP${d.vip_level} · 信用分 ${d.credit_score}</div>
        <div class="o3-grid" style="margin-top:12px;">${stat(yuan(d.balance_cents), '钱包余额')}${stat(yuan(d.total_assets_cents), '总资产')}${stat(yuan(d.net_cents), '净资产')}</div>
        <h4 style="margin:12px 0 8px;">股票持仓</h4>
        <table style="width:100%;"><thead><tr><th>代码</th><th class="n">股数</th><th class="n">成本价</th><th class="n">杠杆</th></tr></thead><tbody>
        ${(d.holdings || []).map(h => `<tr><td>${esc(h.code_key)}</td><td class="n">${h.shares}</td><td class="n">${yuan(h.avg_cost_cents)}</td><td class="n">${h.leverage || 1}x</td></tr>`).join('') || emptyRow(4, '无持仓')}
        </tbody></table>
        <h4 style="margin:14px 0 8px;">贷款</h4>
        <table style="width:100%;"><thead><tr><th class="n">本金</th><th class="n">已还</th><th>状态</th><th>到期</th></tr></thead><tbody>
        ${(d.loans || []).map(l => `<tr><td class="n">${yuan(l.principal_cents)}</td><td class="n">${yuan(l.repaid_cents)}</td><td>${esc(l.status)}${l.overdue_days ? '（逾期' + l.overdue_days + '天）' : ''}</td><td>${l.due_at ? fmtT(l.due_at) : '-'}</td></tr>`).join('') || emptyRow(4, '无贷款')}
        </tbody></table>
        <div class="row" style="margin-top:16px;"><button class="primary" style="flex:1" onclick="o3CloseSheet()">关闭</button></div>`);
    } catch (e) { aAlert(e.message); }
  };

  /* ===== 9. 内容定时发布 ===== */
  const SP = { page: 1, status: '' };
  const SP_KINDS = { moment: '动态', announcement: '公告', hot: '热搜资讯', checkin: '打卡任务' };
  const SP_STATUS = { pending: ['待发布', 'orange'], published: ['已发布', 'green'], cancelled: ['已取消', ''], failed: ['失败', 'red'] };
  window.tabOps3SchedPub = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/scheduled?page=' + SP.page + '&size=30' + (SP.status ? '&status=' + SP.status : '')); }
    catch (e) { $('tabContent').innerHTML = head('内容定时发布', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('内容定时发布', '动态/公告/热搜资讯/打卡任务排期上线，到点自动发布，不用熬夜守着') + `
      <div class="card"><h3>新建排期</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:0 12px;">
          <div class="o3-field"><label>类型</label><select id="spKind">${Object.keys(SP_KINDS).map(k => `<option value="${k}">${SP_KINDS[k]}</option>`).join('')}</select></div>
          <div class="o3-field"><label>发布时间</label><input id="spTime" type="datetime-local"></div>
          <div class="o3-field"><label>标题</label><input id="spTitle" placeholder="标题（公告/资讯/打卡必填）"></div>
          <div class="o3-field"><label>置顶</label><select id="spPinned"><option value="0">否</option><option value="1">是</option></select></div>
        </div>
        <div class="o3-field"><label>内容</label><textarea id="spContent" placeholder="正文内容"></textarea></div>
        <div class="row" style="margin-top:12px;"><button class="primary" onclick="o3SpCreate()">加入排期</button>
        <button onclick="o3SpRunDue()">立即发布到期内容</button></div>
      </div>
      <div class="o3-filters">${[['', '全部'], ['pending', '待发布'], ['published', '已发布'], ['cancelled', '已取消'], ['failed', '失败']].map(([k, l]) =>
        `<button class="${SP.status === k ? 'primary' : ''}" data-xcarg1="${esc(k)}" onclick="o3SpStatus(this.dataset.xcarg1)">${l}</button>`).join('')}</div>
      <table style="width:100%;"><thead><tr><th>类型</th><th>标题/内容</th><th>计划发布时间</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => { const st = SP_STATUS[r.status] || [r.status, '']; return `<tr>
        <td><span class="o3-tag dark">${SP_KINDS[r.kind] || r.kind}</span></td>
        <td><span class="o3-cell"><b>${esc(r.title || '')}</b>${r.title ? '<br>' : ''}<span style="color:var(--sub);font-size:12px;">${esc(String(r.content || '').slice(0, 80))}</span>${r.fail_reason ? '<br><span style="color:var(--red);font-size:12px;">' + esc(r.fail_reason) + '</span>' : ''}</span></td>
        <td style="white-space:nowrap;">${fmtT(r.publish_at)}${r.published_at ? '<br><span style="color:var(--weak);font-size:11px;">实际 ' + fmtT(r.published_at) + '</span>' : ''}</td>
        <td><span class="o3-tag ${st[1]}">${st[0]}</span></td>
        <td>${r.status === 'pending' ? `<button class="tbtn danger" onclick="o3SpCancel(${r.id})">取消排期</button>` : '-'}</td></tr>`; }).join('') || emptyRow(5, '暂无排期')}
      </tbody></table>
      <div class="pager"><button onclick="o3SpPage(${SP.page - 1})" ${SP.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${SP.page} 页 · 共 ${d.total || 0} 条</span>
      <button onclick="o3SpPage(${SP.page + 1})" ${SP.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3SpStatus = s => { SP.status = s; SP.page = 1; window.tabOps3SchedPub(); };
  window.o3SpPage = p => { if (p >= 1) { SP.page = p; window.tabOps3SchedPub(); } };
  window.o3SpCreate = async () => {
    const t = val('spTime');
    if (!t) return toast('先选发布时间', 'warn');
    try { await afetch('/admin/api/ops3/scheduled', { method: 'POST', body: {
      kind: val('spKind'), title: val('spTitle'), content: val('spContent'),
      publish_at: new Date(t).getTime(), pinned: val('spPinned') === '1' } });
      toast('已加入排期', 'ok'); window.tabOps3SchedPub(); } catch (e) { aAlert(e.message); }
  };
  window.o3SpCancel = async id => { if (!await aConfirm('取消这条排期？')) return;
    try { await afetch('/admin/api/ops3/scheduled/' + id + '/cancel', { method: 'POST', body: {} }); window.tabOps3SchedPub(); } catch (e) { aAlert(e.message); } };
  window.o3SpRunDue = async () => { try { const r = await afetch('/admin/api/ops3/scheduled/run-due', { method: 'POST', body: {} });
    toast('已发布 ' + r.done + ' 条，失败 ' + r.failed + ' 条', 'ok'); window.tabOps3SchedPub(); } catch (e) { aAlert(e.message); } };

  /* ===== 10. 热度人工干预 ===== */
  const HEAT_ACTIONS = { boost: '加权', suppress: '降权', hide: '隐藏', pin: '置顶' };
  window.tabOps3Heat = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/heat'); }
    catch (e) { $('tabContent').innerHTML = head('热度人工干预', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('热度人工干预面板', '热搜与快刷视频手动加权/降权/隐藏/置顶，全部干预留日志') + `
      <div class="card"><h3>新建干预</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0 12px;">
          <div class="o3-field"><label>目标类型</label><select id="htType"><option value="hot">热搜条目</option><option value="moment">动态/快刷视频</option></select></div>
          <div class="o3-field"><label>目标（热搜填 kind:key，动态填ID）</label><input id="htKey" placeholder="如 news:12 或动态ID"></div>
          <div class="o3-field"><label>标题（置顶展示）</label><input id="htTitle" placeholder="可选"></div>
          <div class="o3-field"><label>动作</label><select id="htAction">${Object.keys(HEAT_ACTIONS).map(k => `<option value="${k}">${HEAT_ACTIONS[k]}</option>`).join('')}</select></div>
          <div class="o3-field"><label>权重%（加权正/降权负）</label><input id="htWeight" type="number" placeholder="默认加权+100 降权-50"></div>
          <div class="o3-field"><label>持续小时（0=长期）</label><input id="htHours" type="number" value="24"></div>
        </div>
        <div class="row" style="margin-top:12px;"><button class="primary" onclick="o3HtCreate()">执行干预</button></div>
        <div class="o3-desc">热搜目标格式：kind:key（如 stock:600519、moment:123、news:12），可从下方「当前热搜」点选填入。</div>
      </div>
      <div class="card"><h3 style="margin-bottom:10px;">当前热搜（近24小时）</h3>
      <table style="width:100%;"><thead><tr><th>条目</th><th>标识</th><th class="n">事件数</th><th>操作</th></tr></thead><tbody>
      ${(d.hot_now || []).map(r => `<tr><td><span class="o3-cell">${esc(r.title || r.target_key)}</span></td>
        <td>${esc(r.kind)}:${esc(r.target_key)}</td><td class="n">${r.events}</td>
        <td><button class="tbtn" data-xcarg1="${esc(r.kind)}" data-xcarg2="${esc(r.target_key)}" data-xcarg3="${esc(String(r.title || '').replace(/'/g, ''))}" onclick="o3HtFill('hot',this.dataset.xcarg1+':'+this.dataset.xcarg2,this.dataset.xcarg3)">填入干预</button></td></tr>`).join('') || emptyRow(4, '近24小时暂无热搜事件')}
      </tbody></table></div>
      <div class="card"><h3 style="margin-bottom:10px;">最新动态/快刷视频</h3>
      <table style="width:100%;"><thead><tr><th>ID</th><th>内容</th><th class="n">浏览</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${(d.videos || []).map(r => `<tr><td>${r.id}</td><td><span class="o3-cell">${esc(String(r.content || '').slice(0, 60))}</span></td>
        <td class="n">${r.views || 0}</td><td>${r.official_pin ? '<span class="o3-tag dark">置顶</span>' : ''}${r.boost_until > Date.now() ? ' <span class="o3-tag green">加热中</span>' : ''}${r.visibility !== 'public' ? ' <span class="o3-tag orange">' + esc(r.visibility) + '</span>' : ''}</td>
        <td><button class="tbtn" data-xcarg1="${esc(r.id)}" onclick="o3HtFill('moment',this.dataset.xcarg1,'')">填入干预</button></td></tr>`).join('') || emptyRow(5, '暂无动态')}
      </tbody></table></div>
      <div class="card"><h3 style="margin-bottom:10px;">干预记录</h3>
      <table style="width:100%;"><thead><tr><th>目标</th><th>动作</th><th class="n">权重</th><th>状态</th><th>开始</th><th>到期</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td><span class="o3-cell">${r.target_type === 'hot' ? '热搜' : '动态'} ${esc(r.target_key)}${r.title ? ' · ' + esc(r.title) : ''}</span></td>
        <td><span class="o3-tag ${r.action === 'hide' ? 'red' : r.action === 'boost' ? 'green' : 'orange'}">${HEAT_ACTIONS[r.action] || r.action}</span></td>
        <td class="n">${r.weight}%</td><td>${r.status === 'active' ? '生效中' : '已结束'}</td>
        <td style="white-space:nowrap;">${fmtT(r.created_at)}</td><td style="white-space:nowrap;">${r.ends_at ? fmtT(r.ends_at) : '长期'}</td>
        <td>${r.status === 'active' ? `<button class="tbtn danger" onclick="o3HtCancel(${r.id})">撤销</button>` : '-'}</td></tr>`).join('') || emptyRow(7, '暂无干预记录')}
      </tbody></table></div>`;
  };
  window.o3HtFill = (type, key, title) => {
    $('htType').value = type; $('htKey').value = key; if (title) $('htTitle').value = title;
    window.scrollTo(0, 0); toast('已填入，选择动作后执行', 'ok');
  };
  window.o3HtCreate = async () => {
    const body = { target_type: val('htType'), target_key: val('htKey'), title: val('htTitle'),
      action: val('htAction'), hours: Number(val('htHours') || 24) };
    if (val('htWeight') !== '') body.weight = Number(val('htWeight'));
    if (!body.target_key) return toast('先填目标', 'warn');
    if (!await aConfirm(`确认对 ${body.target_key} 执行「${HEAT_ACTIONS[body.action]}」？`)) return;
    try { await afetch('/admin/api/ops3/heat', { method: 'POST', body }); toast('干预已生效', 'ok'); window.tabOps3Heat(); }
    catch (e) { aAlert(e.message); }
  };
  window.o3HtCancel = async id => { if (!await aConfirm('撤销这条干预并恢复原状？')) return;
    try { await afetch('/admin/api/ops3/heat/' + id + '/cancel', { method: 'POST', body: {} }); window.tabOps3Heat(); } catch (e) { aAlert(e.message); } };

  /* ===== 11. 私信骚扰拦截 ===== */
  const DM = { page: 1, status: 'pending' };
  window.tabOps3DmSpam = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/dm-spam?page=' + DM.page + '&size=30' + (DM.status ? '&status=' + DM.status : '')); }
    catch (e) { $('tabContent').innerHTML = head('私信骚扰拦截', '') + errHtml(e); return; }
    const s = d.settings || {};
    $('tabContent').innerHTML = head('私信骚扰拦截记录', '高频群发/批量骚扰自动识别，可一键批量封禁发送者') + `
      <div class="o3-filters">
        ${[['pending', '待处理'], ['banned', '已封禁'], ['ignored', '已忽略'], ['', '全部']].map(([k, l]) =>
          `<button class="${DM.status === k ? 'primary' : ''}" data-xcarg1="${esc(k)}" onclick="o3DmStatus(this.dataset.xcarg1)">${l}</button>`).join('')}
        <button onclick="o3DmScan()">立即扫描</button>
        <span style="flex:1"></span>
        <label style="font-size:12px;color:var(--sub)">1小时私信≥ <input id="dmMsgs" type="number" value="${s.dm_spam_msgs_per_hour}" style="width:70px"></label>
        <label style="font-size:12px;color:var(--sub)">且收件人≥ <input id="dmRecv" type="number" value="${s.dm_spam_receivers}" style="width:60px"></label>
        <button onclick="o3DmSave()">保存阈值</button>
      </div>
      <div class="row" style="margin-bottom:10px;"><button class="danger" onclick="o3DmBatchBan()">批量封禁所选发送者</button></div>
      <table style="width:100%;"><thead><tr><th></th><th>发送者</th><th class="n">1小时私信</th><th class="n">收件人数</th><th>样本</th><th>识别时间</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(r => `<tr><td><input type="checkbox" class="o3-check dm-sel" value="${r.id}"></td>
        <td>${esc(r.username || '')}<span style="color:var(--weak);font-size:11px;"> #${r.sender_id} ${esc(r.account || '')}</span>${r.user_status === 'banned' ? ' <span class="o3-tag red">已封禁</span>' : ''}</td>
        <td class="n">${r.msg_count}</td><td class="n">${r.distinct_receivers}</td>
        <td><span class="o3-cell" style="font-size:12px;">${esc(String(r.sample || '').slice(0, 60))}</span></td>
        <td style="white-space:nowrap;">${fmtT(r.created_at)}</td>
        <td>${{ pending: '待处理', banned: '已封禁', ignored: '已忽略' }[r.status] || r.status}</td>
        <td><div class="ops">${r.status === 'pending' ? `<button class="tbtn danger" onclick="o3DmBanOne(${r.id})">封禁</button>
          <button class="tbtn" onclick="o3DmIgnore(${r.id})">忽略</button>` : '-'}</div></td></tr>`).join('') || emptyRow(8, '暂无骚扰记录')}
      </tbody></table>
      <div class="pager"><button onclick="o3DmPage(${DM.page - 1})" ${DM.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${DM.page} 页 · 共 ${d.total || 0} 条</span>
      <button onclick="o3DmPage(${DM.page + 1})" ${DM.page * 30 >= (d.total || 0) ? 'disabled' : ''}>下一页</button></div>`;
  };
  window.o3DmStatus = s => { DM.status = s; DM.page = 1; window.tabOps3DmSpam(); };
  window.o3DmPage = p => { if (p >= 1) { DM.page = p; window.tabOps3DmSpam(); } };
  window.o3DmScan = async () => { try { const r = await afetch('/admin/api/ops3/dm-spam/scan', { method: 'POST', body: {} });
    toast('扫描完成，新增 ' + r.added + ' 条', 'ok'); window.tabOps3DmSpam(); } catch (e) { aAlert(e.message); } };
  window.o3DmSave = async () => { try { await afetch('/admin/api/ops3/dm-spam/settings', { method: 'POST', body: {
    dm_spam_msgs_per_hour: Number(val('dmMsgs')), dm_spam_receivers: Number(val('dmRecv')) } });
    toast('已保存', 'ok'); } catch (e) { aAlert(e.message); } };
  window.o3DmBanOne = async id => {
    if (!await aConfirm('封禁该发送者？（进黑名单，可在黑灰名单池解除）', { danger: true })) return;
    try { const r = await afetch('/admin/api/ops3/dm-spam/ban', { method: 'POST', body: { ids: [id] } });
      toast('已封禁 ' + r.banned + ' 人', 'ok'); window.tabOps3DmSpam(); } catch (e) { aAlert(e.message); }
  };
  window.o3DmBatchBan = async () => {
    const ids = [...document.querySelectorAll('.dm-sel:checked')].map(el => Number(el.value));
    if (!ids.length) return toast('先勾选要封禁的记录', 'warn');
    if (!await aConfirm('批量封禁所选 ' + ids.length + ' 条记录的发送者？', { danger: true })) return;
    try { const r = await afetch('/admin/api/ops3/dm-spam/ban', { method: 'POST', body: { ids } });
      toast('已封禁 ' + r.banned + ' 人', 'ok'); window.tabOps3DmSpam(); } catch (e) { aAlert(e.message); }
  };
  window.o3DmIgnore = async id => { try { await afetch('/admin/api/ops3/dm-spam/' + id + '/ignore', { method: 'POST', body: {} }); window.tabOps3DmSpam(); } catch (e) { aAlert(e.message); } };

  /* ===== 12. 话题管理 ===== */
  window.tabOps3Topics = async function () {
    let d;
    try { d = await afetch('/admin/api/ops3/topics'); }
    catch (e) { $('tabContent').innerHTML = head('话题管理', '') + errHtml(e); return; }
    $('tabContent').innerHTML = head('话题管理', '广场话题创建/置顶/封禁；置顶话题自动联动热搜，用户带 #话题 发动态自动归入') + `
      <div class="card"><h3>创建话题</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:0 12px;">
          <div class="o3-field"><label>话题名（不带#）</label><input id="tpName" placeholder="如：校园日常"></div>
          <div class="o3-field"><label>描述</label><input id="tpDesc" placeholder="一句话介绍"></div>
          <div class="o3-field"><label>排序（小在前）</label><input id="tpSort" type="number" value="0"></div>
          <div class="o3-field"><label>置顶到广场/热搜</label><select id="tpPinned"><option value="0">否</option><option value="1">是</option></select></div>
        </div>
        <div class="row" style="margin-top:12px;"><button class="primary" onclick="o3TpCreate()">创建话题</button></div>
      </div>
      <table style="width:100%;"><thead><tr><th>话题</th><th>描述</th><th class="n">动态数</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>
      ${(d.items || []).map(t => `<tr><td><b>#${esc(t.name)}</b></td>
        <td><span class="o3-cell">${esc(t.description || '-')}</span></td>
        <td class="n">${t.post_count}</td>
        <td>${t.banned ? '<span class="o3-tag red">已封禁</span>' : t.pinned ? '<span class="o3-tag dark">置顶</span>' : '<span class="o3-tag green">正常</span>'}</td>
        <td style="white-space:nowrap;">${fmtT(t.created_at)}</td>
        <td><div class="ops">
          <button class="tbtn" onclick="o3TpToggle(${t.id},'pinned',${t.pinned ? 0 : 1})">${t.pinned ? '取消置顶' : '置顶'}</button>
          <button class="tbtn ${t.banned ? '' : 'danger'}" onclick="o3TpToggle(${t.id},'banned',${t.banned ? 0 : 1})">${t.banned ? '解封' : '封禁'}</button>
          <button class="tbtn" onclick="o3TpEdit(${t.id})">编辑</button>
          <button class="tbtn danger" onclick="o3TpDelete(${t.id})">删除</button>
        </div></td></tr>`).join('') || emptyRow(6, '暂无话题，先在上方创建')}
      </tbody></table>`;
    window.__o3Topics = d.items || [];
  };
  window.o3TpCreate = async () => {
    if (!val('tpName')) return toast('先填话题名', 'warn');
    try { await afetch('/admin/api/ops3/topics', { method: 'POST', body: {
      name: val('tpName'), description: val('tpDesc'), sort: Number(val('tpSort') || 0), pinned: val('tpPinned') === '1' } });
      toast('话题已创建', 'ok'); window.tabOps3Topics(); } catch (e) { aAlert(e.message); }
  };
  window.o3TpToggle = async (id, field, v) => {
    try { await afetch('/admin/api/ops3/topics/' + id, { method: 'PUT', body: { [field]: !!v } }); window.tabOps3Topics(); }
    catch (e) { aAlert(e.message); }
  };
  window.o3TpEdit = async id => {
    const t = (window.__o3Topics || []).find(x => x.id === id); if (!t) return;
    const desc = await aPrompt('话题描述', t.description || '');
    if (desc == null) return;
    try { await afetch('/admin/api/ops3/topics/' + id, { method: 'PUT', body: { description: desc } }); window.tabOps3Topics(); }
    catch (e) { aAlert(e.message); }
  };
  window.o3TpDelete = async id => { if (!await aConfirm('删除这个话题？（已发的动态不受影响）', { danger: true })) return;
    try { await afetch('/admin/api/ops3/topics/' + id, { method: 'DELETE' }); window.tabOps3Topics(); } catch (e) { aAlert(e.message); } };
})();
