/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
var __xcOriginMark_ops4_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c';

/* (v1.6.0) 后台运营增强四期前端：活动/优惠券/贷款风控/股票管控/彩票开奖/
   操作回放/IP风控/密钥/隐私脱敏/日志归档/通知渠道/配置对比/健康探针/自动化编排。
   接口 /admin/api/ops4/*；响应兼容 {code:0,data} 与字段平铺（afetch 已解包一层，
   本文件再 unwrap 一层并对 items/list/rows、stats/summary/counts 等字段名做兜底）。
   石墨风、无 emoji；表格带 thead，手机版 mobile.js 自动卡片化（390 宽零溢出）；
   手机宫格由 mobile.js 从侧栏导航自动生成，本文件不需同步。
   注册方式：admin.js 的 switchTab 分发表未含本期页签，故照 aichat37.js 先例
   在本文件拦截 switchTab 自注册（ops4.js 在 aichat37/ops3 之后加载，为最外层）；
   同时挂 window.tabOps4*，便于日后并入 admin.js 分发表。 */
(function () {
  'use strict';
  const G = '#2F3440';
  const B = '/admin/api/ops4';
  const style = document.createElement('style');
  style.textContent = `
    .o4-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
    .o4-filters input,.o4-filters select{min-width:0}
    .o4-filters .grow{flex:1;min-width:120px}
    .o4-err{border:1px solid rgba(255,59,48,.35);border-radius:10px;padding:14px 16px;color:var(--red);background:var(--card);margin-bottom:14px;word-break:break-word}
    .o4-empty{color:var(--sub);padding:18px 4px;text-align:center}
    .o4-tag{display:inline-block;font-size:11px;font-weight:500;padding:2px 7px;border-radius:6px;border:1px solid var(--line);color:var(--sub);white-space:nowrap}
    .o4-tag.red{color:var(--red);border-color:rgba(255,59,48,.4)}
    .o4-tag.orange{color:#b25e00;border-color:rgba(255,159,10,.45)}
    .o4-tag.green{color:#1e9e4a;border-color:rgba(52,199,89,.45)}
    .o4-tag.dark{color:#fff;background:${G};border-color:${G}}
    .o4-mask{position:fixed;inset:0;background:rgba(20,24,32,.45);z-index:1200;display:flex;align-items:flex-end;justify-content:center}
    @media(min-width:768px){.o4-mask{align-items:center}}
    .o4-sheet{background:var(--card,#fff);color:var(--text,#1f2329);width:100%;max-width:560px;max-height:92vh;overflow:auto;border-radius:16px 16px 0 0;padding:18px 18px 26px;box-sizing:border-box}
    @media(min-width:768px){.o4-sheet{border-radius:16px}}
    .o4-sheet h3{margin:0 0 4px;font-size:17px}
    .o4-field{margin-top:12px}
    .o4-field label{display:block;font-size:12px;color:var(--sub);margin-bottom:5px}
    .o4-field input,.o4-field select,.o4-field textarea{width:100%;box-sizing:border-box}
    .o4-field textarea{min-height:76px;resize:vertical}
    .o4-desc{font-size:12px;color:var(--sub);margin-top:5px;line-height:1.6;word-break:break-word}
    .o4-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px;margin-bottom:14px}
    .o4-stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;min-width:0}
    .o4-stat .n{font-size:22px;font-weight:600;word-break:break-word}
    .o4-stat .l{font-size:12px;color:var(--sub);margin-top:2px}
    .o4-check{width:18px;height:18px;accent-color:${G}}
    .o4-formgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:0 12px}
    .o4-pre{white-space:pre-wrap;word-break:break-word;font-size:11px;background:var(--page);border:1px solid var(--line);border-radius:8px;padding:10px;max-height:40vh;overflow:auto}
    .content td .o4-cell{word-break:break-word;white-space:pre-wrap}
  `;
  document.head.appendChild(style);

  /* ---------- 通用解析：兼容 {code,data} 与平铺、多种字段命名 ---------- */
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const yuan = c => '¥' + (num(c) / 100).toFixed(2);
  function unwrap(d) {
    while (d && typeof d === 'object' && !Array.isArray(d) && d.code === 0 && 'data' in d) d = d.data;
    return d == null ? {} : d;
  }
  async function api(path, opts) { return unwrap(await afetch(B + path, opts)); }
  const arr = (d, ...keys) => {
    if (Array.isArray(d)) return d;
    for (const k of [...keys, 'items', 'list', 'rows', 'records']) if (d && Array.isArray(d[k])) return d[k];
    return [];
  };
  const sub = (d, ...keys) => {
    for (const k of [...keys, 'stats', 'summary', 'counts', 'overview']) {
      if (d && d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) return d[k];
    }
    return {};
  };
  const pick = (r, keys, def) => {
    for (const k of keys) if (r && r[k] != null && r[k] !== '') return r[k];
    return def === undefined ? '-' : def;
  };
  const totalOf = (d, items) => num(pick(d, ['total', 'count', 'total_count'], items.length));
  const tval = v => {
    if (v == null || v === '') return '-';
    if (typeof v === 'number' && v > 0 && v < 1e11) v = v * 1000; // 秒级时间戳兜底
    return fmtT(v);
  };
  const money = (r, base) => {
    if (!r) return '-';
    if (r[base + '_cents'] != null) return yuan(r[base + '_cents']);
    if (r[base + '_yuan'] != null) return '¥' + num(r[base + '_yuan']).toFixed(2);
    if (r[base] != null) return esc(r[base]);
    return '-';
  };
  const isOn = r => (r.enabled != null ? !!r.enabled
    : r.is_active != null ? !!r.is_active
    : ['active', 'enabled', 'on', 'running'].includes(String(r.status)));
  const ST = {
    active: ['生效中', 'green'], enabled: ['已启用', 'green'], on: ['开启', 'green'],
    disabled: ['已停用', ''], inactive: ['未启用', ''], off: ['关闭', ''],
    pending: ['待处理', 'orange'], approved: ['已通过', 'green'], rejected: ['已拒绝', 'red'],
    overdue: ['已逾期', 'red'], repaid: ['已还清', 'green'], frozen: ['已冻结', 'red'],
    suspended: ['已停牌', 'red'], trading: ['交易中', 'green'], halted: ['已停牌', 'red'],
    drawn: ['已开奖', 'dark'], published: ['已发布', 'green'], void: ['已作废', 'red'],
    revoked: ['已吊销', 'red'], expired: ['已过期', 'orange'], ok: ['正常', 'green'],
    healthy: ['正常', 'green'], up: ['正常', 'green'], down: ['异常', 'red'],
    error: ['异常', 'red'], warn: ['告警', 'orange'], warning: ['告警', 'orange'],
    blocked: ['已封禁', 'red'], na: ['不适用', ''], degraded: ['告警', 'orange'], critical: ['异常', 'red'], allowed: ['放行', 'green'], running: ['运行中', 'dark'],
    failed: ['失败', 'red'], done: ['已完成', 'green'], success: ['成功', 'green'],
    archived: ['已归档', 'dark'], draft: ['草稿', ''], ended: ['已结束', ''],
    upcoming: ['未开始', 'orange'], rolled_back: ['已回滚', 'orange'],
  };
  const tag = s => {
    const m = ST[String(s)];
    return `<span class="o4-tag ${m ? m[1] : ''}">${esc(m ? m[0] : (s == null || s === '' ? '未知' : s))}</span>`;
  };
  const boolTag = (v, on, off) => `<span class="o4-tag ${v ? 'green' : ''}">${v ? (on || '已启用') : (off || '已停用')}</span>`;
  const errHtml = e => { const m = String((e && e.message) || e || '未知错误');
    const hint = /404|not found|cannot (get|post|put|delete)/i.test(m) ? '这个功能的接口还没有上线（服务端未部署新版或路由未挂载），页面本身没问题；部署后点「重试」即可。'
      : /403|权限|无权|forbidden/i.test(m) ? '当前账号没有这个操作的权限，请找站长在「角色 & 权限管理」里开通对应模块。'
      : /failed to fetch|network|load failed/i.test(m) ? '连不上服务器（网络中断或服务重启中），稍等片刻点「重试」。' : m;
    return `<div class="o4-err">${esc(hint)}<div style="color:var(--sub);font-size:12px;margin-top:4px;">原始信息：${esc(m)}</div><div style="margin-top:10px;"><button onclick="o4Reload()">重试</button></div></div>`; };
  const head = (t, subT) => `<h2 style="margin-bottom:4px;">${esc(t)}</h2><div style="color:var(--sub);font-size:12px;margin-bottom:14px;">${esc(subT || '')}</div>`;
  const emptyRow = (cols, txt) => `<tr><td colspan="${cols}"><div class="o4-empty">${esc(txt || '暂无数据')}</div></td></tr>`;
  const stat = (n, l) => `<div class="o4-stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`;
  /* 统计卡：defs=[[字段名或[候选字段], 标签, 是否金额分],...]，取 stats/summary/counts 或顶层平铺字段 */
  function cards(d, defs, items) {
    const s = sub(d);
    const html = defs.map(([keys, label, isMoney]) => {
      const ks = Array.isArray(keys) ? keys : [keys];
      let v = pick(s, ks, null);
      if (v == null) v = pick(d, ks, null);
      if (v == null && ks.includes('__len')) v = items ? items.length : 0;
      if (v == null) v = 0;
      /* (v1.17.4) 对象值（如 retention_days 按表天数）格式化为区间，绝不显示 [object Object] */
      if (v && typeof v === 'object') {
        const nums = Object.values(v).map(Number).filter(x => isFinite(x));
        v = nums.length ? (Math.min(...nums) === Math.max(...nums) ? String(nums[0]) : Math.min(...nums) + '–' + Math.max(...nums)) : '-';
      }
      return stat(isMoney ? (String(ks[0]).endsWith('_cents') ? yuan(v) : '¥' + num(v).toFixed(2)) : v, label);
    }).join('');
    return `<div class="o4-grid">${html}</div>`;
  }
  function tbl(cols, rowsHtml, emptyTxt) {
    return `<table style="width:100%;"><thead><tr>${cols.map(c =>
      `<th${c.startsWith('n:') ? ' class="n"' : ''}>${esc(c.replace(/^n:/, ''))}</th>`).join('')}</tr></thead>
      <tbody>${rowsHtml || emptyRow(cols.length, emptyTxt)}</tbody></table>`;
  }
  const SIZE = 30;
  function pager(st, total, key) {
    return `<div class="pager"><button data-xcarg1="${esc(key)}" onclick="o4Page(this.dataset.xcarg1,${st.page - 1})" ${st.page <= 1 ? 'disabled' : ''}>上一页</button>
      <span>第 ${st.page} 页 · 共 ${total} 条</span>
      <button data-xcarg1="${esc(key)}" onclick="o4Page(this.dataset.xcarg1,${st.page + 1})" ${st.page * SIZE >= total ? 'disabled' : ''}>下一页</button></div>`;
  }
  const val = id => { const el = $(id); return el ? el.value.trim() : ''; };
  const qs = obj => {
    const q = new URLSearchParams();
    Object.entries(obj).forEach(([k, v]) => { if (v !== '' && v != null) q.set(k, v); });
    const s = q.toString();
    return s ? '?' + s : '';
  };
  /* 写操作统一收尾：成功 toast + 刷新当前页；失败弹窗不白屏 */
  async function act(fn, okMsg, reload) {
    try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok'); if (reload) reload(); return r; }
    catch (e) { aAlert(e.message); }
  }
  async function confirmAct(msg, fn, okMsg, reload, danger) {
    if (!await aConfirm(msg, { danger: !!danger })) return;
    return act(fn, okMsg, reload);
  }

  /* ---------- 底部抽屉表单（手机全宽、桌面居中，同 ops3） ---------- */
  function openSheet(html) {
    closeSheet();
    const mask = document.createElement('div');
    mask.className = 'o4-mask'; mask.id = 'o4Mask';
    mask.innerHTML = '<div class="o4-sheet">' + html + '</div>';
    mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
    document.body.appendChild(mask);
    return mask.querySelector('.o4-sheet');
  }
  function closeSheet() { const m = $('o4Mask'); if (m) m.remove(); }
  window.o4CloseSheet = closeSheet;
  let sheetSubmit = null;
  /* fields: [{k,label,type,value,options:[[v,l]],placeholder,desc}] type: text/number/select/textarea/checkbox/datetime-local */
  function formSheet(title, desc, fields, submitLabel, onSubmit) {
    sheetSubmit = onSubmit;
    openSheet(`<h3>${esc(title)}</h3>${desc ? `<div class="o4-desc">${esc(desc)}</div>` : ''}
      ${fields.map(f => {
        const id = 'o4f_' + f.k;
        if (f.type === 'checkbox') {
          return `<div class="o4-field"><label style="font-size:13px;color:var(--text);">
            <input id="${id}" type="checkbox" class="sw o4-check" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label>
            ${f.desc ? `<div class="o4-desc">${esc(f.desc)}</div>` : ''}</div>`;
        }
        let input;
        if (f.type === 'select') {
          input = `<select id="${id}">${(f.options || []).map(([v, l]) =>
            `<option value="${esc(v)}" ${String(f.value == null ? '' : f.value) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
        } else if (f.type === 'textarea') {
          input = `<textarea id="${id}" placeholder="${esc(f.placeholder || '')}">${esc(f.value == null ? '' : f.value)}</textarea>`;
        } else {
          input = `<input id="${id}" type="${f.type || 'text'}" value="${esc(f.value == null ? '' : f.value)}" placeholder="${esc(f.placeholder || '')}">`;
        }
        return `<div class="o4-field"><label>${esc(f.label)}</label>${input}${f.desc ? `<div class="o4-desc">${esc(f.desc)}</div>` : ''}</div>`;
      }).join('')}
      <div class="row" style="margin-top:18px;">
        <button style="flex:1" onclick="o4CloseSheet()">取消</button>
        <button class="primary" style="flex:1" onclick="o4SheetSubmit()">${esc(submitLabel || '保存')}</button>
      </div>`);
    window.__o4Fields = fields;
  }
  window.o4SheetSubmit = async () => {
    if (!sheetSubmit) return;
    const out = {};
    (window.__o4Fields || []).forEach(f => {
      const el = $('o4f_' + f.k);
      if (!el) return;
      if (f.type === 'checkbox') out[f.k] = el.checked;
      else if (f.type === 'number') out[f.k] = el.value.trim() === '' ? '' : Number(el.value);
      else if (f.type === 'datetime-local') out[f.k] = el.value ? new Date(el.value).getTime() : '';
      else out[f.k] = el.value.trim();
    });
    const r = await sheetSubmit(out);
    if (r !== false) closeSheet();
  };
  const dtLocal = v => {
    if (!v) return '';
    const d = new Date(typeof v === 'number' && v < 1e11 ? v * 1000 : v);
    if (isNaN(d.getTime())) return '';
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  /* ---------- 导出：带管理员令牌下载（普通链接会丢 Authorization） ---------- */
  window.o4Export = async path => {
    try {
      const r = await fetch(B + path, {
        headers: (typeof atoken !== 'undefined' && atoken) ? { Authorization: 'Bearer ' + atoken } : {},
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.msg || d.message || ('导出失败（' + r.status + '）'));
      }
      const blob = await r.blob();
      if ((blob.type || '').includes('json')) { // 后端以 JSON 报错时不把错误当文件下
        const d = JSON.parse(await blob.text().catch(() => '{}'));
        if (d.code !== undefined && d.code !== 0) throw new Error(d.msg || d.message || '导出失败');
      }
      const cd = r.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = m ? decodeURIComponent(m[1]) : path.split('/').filter(Boolean).join('-') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已开始下载', 'ok');
    } catch (e) { aAlert(e.message); }
  };

  /* ---------- 批量勾选 ---------- */
  const BATCH = {};
  const selBox = (key, id) => `<input type="checkbox" class="o4-check o4-sel-${key}" value="${esc(id)}">`;
  window.o4Batch = async (key, action) => {
    const ids = [...document.querySelectorAll('.o4-sel-' + key + ':checked')].map(el => el.value);
    if (!ids.length) return toast('先勾选要操作的记录', 'warn');
    if (BATCH[key]) BATCH[key](ids, action);
  };
  const batchBar = (key, btns) => `<div class="row" style="margin-bottom:10px;">
    ${btns.map(([action, label, danger]) =>
      `<button class="${danger ? 'danger' : ''}" data-xcarg1="${esc(key)}" data-xcarg2="${esc(action)}" onclick="o4Batch(this.dataset.xcarg1,this.dataset.xcarg2)">${esc(label)}</button>`).join('')}</div>`;

  /* 页面状态与刷新入口（错误重试用） */
  const S = {};
  const RENDER = {};
  let curKey = '';
  window.o4Reload = () => { if (RENDER[curKey]) RENDER[curKey](); };
  function page(key, title, subT, loader) {
    RENDER[key] = async function () {
      curKey = key;
      let d;
      try { d = await loader(); }
      catch (e) { $('tabContent').innerHTML = head(title, subT) + errHtml(e); return; }
      try { $('tabContent').innerHTML = head(title, subT) + d; }
      catch (e) { $('tabContent').innerHTML = head(title, subT) + errHtml(e); }
    };
    return RENDER[key];
  }
  const filterBar = (key, st, statusOpts, extra) => `<div class="o4-filters">
    ${statusOpts ? `<select id="o4kw_${key}_status">${statusOpts.map(([v, l]) =>
      `<option value="${esc(v)}" ${st.status === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}
    <input id="o4kw_${key}" class="grow" placeholder="搜索关键词" value="${esc(st.kw || '')}">
    <button class="primary" data-xcarg1="${esc(key)}" onclick="o4Search(this.dataset.xcarg1)">筛选</button>${extra || ''}</div>`;
  window.o4Search = key => {
    const st = S[key];
    st.kw = val('o4kw_' + key);
    const sel = $('o4kw_' + key + '_status');
    if (sel) st.status = sel.value;
    st.page = 1;
    RENDER[key]();
  };
  window.o4Page = (key, p) => { if (p >= 1) { S[key].page = p; RENDER[key](); } };

  /* ===== 1. 活动运营中心（业务运营） ===== */
  S.act = { page: 1, status: '', kw: '' };
  const ACT_TYPES = [['checkin', '签到活动'], ['invite', '邀请活动'], ['lottery', '抽奖活动'], ['task', '任务活动'], ['festival', '节日活动'], ['other', '其他']];
  const actForm = r => {
    const edit = !!r;
    r = r || {};
    formSheet(edit ? '编辑活动' : '新建活动', '活动上下线即时生效；奖励金额以元填写。', [
      { k: 'name', label: '活动名称', value: pick(r, ['name', 'title'], '') },
      { k: 'type', label: '活动类型', type: 'select', value: pick(r, ['type', 'kind'], 'checkin'), options: ACT_TYPES },
      { k: 'description', label: '活动说明', type: 'textarea', value: pick(r, ['description', 'desc', 'content'], '') },
      { k: 'reward_yuan', label: '奖励金额（元）', type: 'number', value: r.reward_cents != null ? num(r.reward_cents) / 100 : pick(r, ['reward_yuan', 'reward'], '') },
      { k: 'starts_at', label: '开始时间', type: 'datetime-local', value: dtLocal(pick(r, ['starts_at', 'start_at', 'begin_at'], '')) },
      { k: 'ends_at', label: '结束时间', type: 'datetime-local', value: dtLocal(pick(r, ['ends_at', 'end_at', 'finish_at'], '')) },
      { k: 'enabled', label: '上线（启用）', type: 'checkbox', value: edit ? isOn(r) : true },
    ], edit ? '保存修改' : '创建活动', async v => {
      if (!v.name) { toast('先填活动名称', 'warn'); return false; }
      const body = { name: v.name, title: v.name, type: v.type, description: v.description,
        reward_yuan: v.reward_yuan === '' ? 0 : v.reward_yuan,
        reward_cents: Math.round(num(v.reward_yuan) * 100),
        starts_at: v.starts_at || null, ends_at: v.ends_at || null, enabled: v.enabled };
      const r2 = await act(() => edit
        ? api('/activities/' + r.id, { method: 'PUT', body })
        : api('/activities', { method: 'POST', body }), edit ? '已保存' : '活动已创建', RENDER.act);
      return r2 !== undefined;
    });
  };
  window.o4ActNew = () => actForm(null);
  window.o4ActEdit = id => actForm((window.__o4Act || []).find(x => String(x.id) === String(id)));
  window.o4ActToggle = (id, on) => act(() => api('/activities/' + id + '/toggle', { method: 'POST', body: { enabled: !!on } }),
    on ? '已上线' : '已下线', RENDER.act);
  window.o4ActDel = id => confirmAct('删除这个活动？参与记录可能一并清除。',
    () => api('/activities/' + id, { method: 'DELETE' }), '已删除', RENDER.act, true);
  BATCH.act = (ids, action) => {
    const label = { enable: '批量上线', disable: '批量下线', delete: '批量删除' }[action];
    confirmAct(label + '所选 ' + ids.length + ' 个活动？',
      () => api('/activities/batch', { method: 'POST', body: { ids, action } }), label + '完成', RENDER.act, action === 'delete');
  };
  const tabActivityCenter = page('act', '活动运营中心', '签到/邀请/抽奖/任务活动统一上下线，参与与奖励数据一目了然', async () => {
    const st = S.act;
    const d = await api('/activities' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'activities');
    window.__o4Act = items;
    return cards(d, [
      [['total', 'total_count', '__len'], '活动总数'], [['active', 'enabled_count', 'online'], '上线中'],
      [['participants', 'joined', 'participant_count'], '累计参与人次'],
      [['reward_total_cents', 'reward_cents', 'reward_total_yuan'], '累计发放奖励', true],
    ], items)
      + filterBar('act', st, [['', '全部状态'], ['active', '上线中'], ['disabled', '已下线'], ['ended', '已结束']],
        `<button class="primary" onclick="o4ActNew()">新建活动</button>
         <button onclick="o4Export('/activities/export')">导出</button>`)
      + batchBar('act', [['enable', '批量上线'], ['disable', '批量下线'], ['delete', '批量删除', true]])
      + tbl(['', '活动', '类型', 'n:参与', 'n:奖励', '起止时间', '状态', '操作'], items.map(r => `<tr>
          <td>${selBox('act', r.id)}</td>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'title']))}</b>${pick(r, ['description', 'desc'], '') ? '<br><span style="color:var(--sub);font-size:12px;">' + esc(String(pick(r, ['description', 'desc'])).slice(0, 60)) + '</span>' : ''}</span></td>
          <td>${esc((ACT_TYPES.find(([v]) => v === pick(r, ['type', 'kind'], '')) || [null, pick(r, ['type', 'kind'])])[1])}</td>
          <td class="n">${esc(pick(r, ['participants', 'joined_count', 'participant_count', 'join_count'], 0))}</td>
          <td class="n">${money(r, 'reward')}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['starts_at', 'start_at'], ''))}<br>${tval(pick(r, ['ends_at', 'end_at'], ''))}</td>
          <td>${r.status ? tag(r.status) : boolTag(isOn(r), '上线中', '已下线')}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4ActToggle(${r.id},${isOn(r) ? 0 : 1})">${isOn(r) ? '下线' : '上线'}</button>
            <button class="tbtn" onclick="o4ActEdit(${r.id})">编辑</button>
            <button class="tbtn danger" onclick="o4ActDel(${r.id})">删除</button>
          </div></td></tr>`).join(''), '暂无活动，点「新建活动」创建')
      + pager(st, totalOf(d, items), 'act');
  });

  /* ===== 2. 优惠券奖励包（业务运营） ===== */
  S.cpn = { page: 1, status: '', kw: '' };
  const CPN_TYPES = [['amount', '满减/直减券'], ['discount', '折扣券'], ['reward', '奖励包'], ['gift', '礼品券']];
  const cpnForm = r => {
    const edit = !!r;
    r = r || {};
    formSheet(edit ? '编辑优惠券' : '新建优惠券/奖励包', '面额以元填写；库存填 0 表示不限量（以后端规则为准）。', [
      { k: 'name', label: '券名称', value: pick(r, ['name', 'title'], '') },
      { k: 'type', label: '类型', type: 'select', value: pick(r, ['type', 'kind'], 'amount'), options: CPN_TYPES },
      { k: 'amount_yuan', label: '面额（元，折扣券填折扣如 8.5）', type: 'number',
        value: r.amount_cents != null ? num(r.amount_cents) / 100 : pick(r, ['amount_yuan', 'face_value_yuan', 'amount', 'value'], '') },
      { k: 'threshold_yuan', label: '使用门槛（元，0=无门槛）', type: 'number',
        value: r.threshold_cents != null ? num(r.threshold_cents) / 100 : pick(r, ['threshold_yuan', 'threshold'], 0) },
      { k: 'total', label: '总库存', type: 'number', value: pick(r, ['total', 'stock', 'total_count'], 100) },
      { k: 'per_user_limit', label: '每人限领', type: 'number', value: pick(r, ['per_user_limit', 'limit_per_user'], 1) },
      { k: 'expires_at', label: '过期时间', type: 'datetime-local', value: dtLocal(pick(r, ['expires_at', 'expire_at', 'ends_at'], '')) },
      { k: 'enabled', label: '启用（可领取）', type: 'checkbox', value: edit ? isOn(r) : true },
    ], edit ? '保存修改' : '创建', async v => {
      if (!v.name) { toast('先填券名称', 'warn'); return false; }
      const body = { name: v.name, title: v.name, type: v.type,
        amount_yuan: v.amount_yuan, amount_cents: Math.round(num(v.amount_yuan) * 100),
        value_cents: Math.round(num(v.amount_yuan) * 100),
        threshold_yuan: v.threshold_yuan, threshold_cents: Math.round(num(v.threshold_yuan) * 100),
        total: v.total, stock: v.total, per_user_limit: v.per_user_limit,
        expires_at: v.expires_at || null, enabled: v.enabled };
      const r2 = await act(() => edit
        ? api('/coupons/' + r.id, { method: 'PUT', body })
        : api('/coupons', { method: 'POST', body }), edit ? '已保存' : '优惠券已创建', RENDER.cpn);
      return r2 !== undefined;
    });
  };
  window.o4CpnNew = () => cpnForm(null);
  window.o4CpnEdit = id => cpnForm((window.__o4Cpn || []).find(x => String(x.id) === String(id)));
  window.o4CpnToggle = (id, on) => act(() => api('/coupons/' + id + '/toggle', { method: 'POST', body: { enabled: !!on } }),
    on ? '已启用' : '已停用', RENDER.cpn);
  window.o4CpnDel = id => confirmAct('删除这张优惠券？已领取未使用的券可能失效。',
    () => api('/coupons/' + id, { method: 'DELETE' }), '已删除', RENDER.cpn, true);
  window.o4CpnIssue = id => {
    formSheet('发放优惠券', '填用户账号或数字 ID；留空账号则全员发放（请谨慎）。', [
      { k: 'user', label: '用户账号 / ID（留空=全员）', placeholder: '账号或数字ID' },
      { k: 'count', label: '每人张数', type: 'number', value: 1 },
    ], '确认发放', async v => {
      const body = { count: v.count || 1 };
      if (v.user) { if (/^\d+$/.test(v.user)) body.user_id = Number(v.user); else body.account = v.user; }
      if (!v.user && !await aConfirm('确认给全部用户发放这张券？', { danger: true })) return false;
      const r = await act(() => api('/coupons/' + id + '/issue', { method: 'POST', body }),
        x => '发放完成' + (x && (x.issued != null || x.count != null) ? '：' + pick(x, ['issued', 'count']) + ' 张' : ''), RENDER.cpn);
      return r !== undefined;
    });
  };
  BATCH.cpn = (ids, action) => {
    const label = { enable: '批量启用', disable: '批量停用', delete: '批量删除' }[action];
    confirmAct(label + '所选 ' + ids.length + ' 张券？',
      () => api('/coupons/batch', { method: 'POST', body: { ids, action } }), label + '完成', RENDER.cpn, action === 'delete');
  };
  const tabCouponCenter = page('cpn', '优惠券奖励包', '优惠券与奖励包的创建、发放、核销统计', async () => {
    const st = S.cpn;
    const d = await api('/coupons' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'coupons');
    window.__o4Cpn = items;
    return cards(d, [
      [['total', 'total_count', '__len'], '券种总数'], [['active', 'enabled_count'], '启用中'],
      [['issued', 'claimed', 'issued_count'], '累计发放'], [['used', 'redeemed', 'used_count'], '累计核销'],
    ], items)
      + filterBar('cpn', st, [['', '全部状态'], ['active', '启用中'], ['disabled', '已停用'], ['expired', '已过期']],
        `<button class="primary" onclick="o4CpnNew()">新建优惠券</button>
         <button onclick="o4Export('/coupons/export')">导出</button>`)
      + batchBar('cpn', [['enable', '批量启用'], ['disable', '批量停用'], ['delete', '批量删除', true]])
      + tbl(['', '优惠券', '类型', 'n:面额', 'n:库存/已发/已用', '过期时间', '状态', '操作'], items.map(r => `<tr>
          <td>${selBox('cpn', r.id)}</td>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'title']))}</b>${pick(r, ['code'], '') ? '<br><span style="color:var(--weak);font-size:11px;">' + esc(r.code) + '</span>' : ''}</span></td>
          <td>${esc((CPN_TYPES.find(([v]) => v === pick(r, ['type', 'kind'], '')) || [null, pick(r, ['type', 'kind'])])[1])}</td>
          <td class="n">${money(r, 'amount') !== '-' ? money(r, 'amount') : money(r, 'value')}</td>
          <td class="n">${esc(pick(r, ['total', 'stock'], '-'))} / ${esc(pick(r, ['issued', 'claimed', 'issued_count'], 0))} / ${esc(pick(r, ['used', 'redeemed', 'used_count'], 0))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['expires_at', 'expire_at', 'ends_at'], ''))}</td>
          <td>${r.status ? tag(r.status) : boolTag(isOn(r))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4CpnIssue(${r.id})">发放</button>
            <button class="tbtn" onclick="o4CpnToggle(${r.id},${isOn(r) ? 0 : 1})">${isOn(r) ? '停用' : '启用'}</button>
            <button class="tbtn" onclick="o4CpnEdit(${r.id})">编辑</button>
            <button class="tbtn danger" onclick="o4CpnDel(${r.id})">删除</button>
          </div></td></tr>`).join(''), '暂无优惠券，点「新建优惠券」创建')
      + pager(st, totalOf(d, items), 'cpn');
  });

  /* ===== 3. 贷款风控（业务运营） ===== */
  S.loan = { page: 1, status: '', kw: '' };
  window.o4LoanAct = (id, action) => {
    const conf = {
      approve: ['通过这笔贷款申请？', false, '已通过'], reject: ['拒绝这笔贷款申请？', true, '已拒绝'],
      remind: ['向借款人发送还款催收提醒？', false, '催收提醒已发送'],
      freeze: ['冻结该借款人的贷款额度？', true, '已冻结'], unfreeze: ['解冻该借款人的贷款额度？', false, '已解冻'],
    }[action];
    confirmAct(conf[0], () => api('/loan-risk/' + id + '/' + action, { method: 'POST', body: {} }), conf[2], RENDER.loan, conf[1]);
  };
  window.o4LoanSettings = () => {
    const s = window.__o4LoanSettings || {};
    formSheet('贷款风控设置', '与「全部功能→贷款利率」同一套设置互相同步。年利率＝日利率×365（例18.25%＝日0.05%）；按分钟计息填每分钟利率%（例填1＝借1000每分钟利息10元）。空着保存不改动利率。', [
      { k: 'enabled', label: '开放贷款申请', type: 'checkbox', value: s.enabled == null ? true : !!s.enabled },
      { k: 'max_amount_yuan', label: '单笔最高额度（元，空着＝无上限）', type: 'number', placeholder: '无上限',
        value: (s.max_amount_unlimited || !(num(s.max_amount_cents) > 0)) ? '' : num(s.max_amount_cents) / 100 },
      { k: 'rate_mode', label: '计息方式', type: 'select', value: s.rate_mode === 'minute' ? 'minute' : 'day',
        options: [['day', '按天计息（年利率/日利率）'], ['minute', '按分钟计息（每分钟利率）']] },
      { k: 'interest_rate', label: '年利率（%）＝日利率×365，当前生效值已预填', type: 'number', value: s.interest_rate != null ? s.interest_rate : '' },
      { k: 'rate_per_minute_pct', label: '每分钟利率（%）直填无上限，当前值已预填', type: 'number', value: s.rate_per_minute_pct != null ? s.rate_per_minute_pct : 0,
        desc: '例：填 1 就是每分钟1%，借1000元每分钟利息10元；填 0.01 每分钟利息0.1元。切到按分钟计息后前台按此真实计息。' },
      { k: 'overdue_fee_rate', label: '逾期罚息率（%/天）', type: 'number', value: s.overdue_fee_rate != null ? s.overdue_fee_rate : '',
        desc: s.overdue_corrected ? '原存量罚息率极端异常已纠正为0，请按实际填写。' : '例：填 0.1 就是逾期每天罚0.1%。' },
      { k: 'auto_approve_credit_score', label: '自动通过信用分门槛（0=不设门槛全自动；填600则低于600分转人工审批）', type: 'number', value: pick(s, ['auto_approve_credit_score', 'min_credit_score'], '') },
      { k: 'max_overdue_days', label: '逾期超天数自动冻结（0=逾期立即冻结）', type: 'number', value: pick(s, ['max_overdue_days'], '') },
    ], '保存设置', async v => {
      const _od = Number(v.overdue_fee_rate) || 0, _mp = Number(v.rate_per_minute_pct) || 0, _yr = Number(v.interest_rate) || 0;
      if ((_od > 1 || _mp > 0.1 || _yr > 365) && !confirm('请确认单位：年利率 ' + _yr + '%（日利率 ' + (_yr / 365).toFixed(4) + '%）；每分钟利率 ' + _mp + '%（借1000元每分钟利息 ' + (1000 * _mp / 100).toFixed(2) + ' 元）；逾期罚息 ' + _od + '%/天（借1000逾期一天罚 ' + (1000 * _od / 100).toFixed(2) + ' 元）。确定保存吗？')) return false;
      const body = { ...v, max_amount_cents: v.max_amount_yuan === '' ? 0 : Math.round(num(v.max_amount_yuan) * 100) };
      const r = await act(() => api('/loan-risk/settings', { method: 'POST', body }), '风控设置已保存', RENDER.loan);
      return r !== undefined;
    });
  };
  BATCH.loan = (ids, action) => {
    const label = action === 'remind' ? '批量催收提醒' : '批量冻结额度';
    confirmAct(label + '所选 ' + ids.length + ' 笔贷款？',
      () => api('/loan-risk/batch', { method: 'POST', body: { ids, action } }), label + '完成', RENDER.loan, action === 'freeze');
  };
  const tabLoanRisk = page('loan', '贷款风控', '贷款申请审批、逾期监控与催收，额度冻结与风控参数', async () => {
    const st = S.loan;
    const d = await api('/loan-risk' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'loans');
    window.__o4LoanSettings = sub(d, 'settings', 'config');
    return cards(d, [
      [['pending', 'pending_count'], '待审批'], [['overdue', 'overdue_count'], '逾期笔数'],
      [['outstanding_cents', 'outstanding_yuan', 'total_outstanding_cents'], '在贷余额', true],
      [['overdue_amount_cents', 'overdue_cents', 'overdue_amount_yuan'], '逾期金额', true],
    ], items)
      + filterBar('loan', st, [['', '全部状态'], ['pending', '待审批'], ['approved', '放款中'], ['overdue', '已逾期'], ['repaid', '已还清'], ['rejected', '已拒绝']],
        `<button onclick="switchTab('giftloan')">贷款利率（日利率%直填）</button>
         <button onclick="o4LoanSettings()">风控设置（年利率）</button>
         <button onclick="o4Export('/loan-risk/export')">导出</button>`)
      + batchBar('loan', [['remind', '批量催收'], ['freeze', '批量冻结', true]])
      + tbl(['', '借款人', 'n:本金', 'n:已还/待还', 'n:信用分', '到期', '状态', '操作'], items.map(r => {
          const status = String(pick(r, ['status'], ''));
          return `<tr>
          <td>${selBox('loan', r.id)}</td>
          <td>${esc(pick(r, ['username', 'nickname', 'account'], '用户'))}<span style="color:var(--weak);font-size:11px;"> #${esc(pick(r, ['user_id'], r.id))}</span></td>
          <td class="n">${money(r, 'principal') !== '-' ? money(r, 'principal') : money(r, 'amount')}</td>
          <td class="n">${money(r, 'repaid')} / ${money(r, 'outstanding') !== '-' ? money(r, 'outstanding') : money(r, 'remaining')}</td>
          <td class="n">${esc(pick(r, ['credit_score'], '-'))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['due_at', 'deadline', 'expires_at'], ''))}${num(r.overdue_days) ? '<br><span class="o4-tag red">逾期' + num(r.overdue_days) + '天</span>' : ''}</td>
          <td>${tag(status)}</td>
          <td><div class="ops">
            ${status === 'pending' ? `<button class="tbtn" onclick="o4LoanAct(${r.id},'approve')">通过</button>
              <button class="tbtn danger" onclick="o4LoanAct(${r.id},'reject')">拒绝</button>` : ''}
            ${['approved', 'overdue', 'active'].includes(status) ? `<button class="tbtn" onclick="o4LoanAct(${r.id},'remind')">催收</button>
              <button class="tbtn danger" onclick="o4LoanAct(${r.id},'freeze')">冻结额度</button>` : ''}
            ${status === 'frozen' ? `<button class="tbtn" onclick="o4LoanAct(${r.id},'unfreeze')">解冻</button>` : ''}
          </div></td></tr>`;
        }).join(''), '暂无贷款记录')
      + pager(st, totalOf(d, items), 'loan');
  });

  /* ===== 4. 股票管控台（业务运营） ===== */
  S.stock = { page: 1, status: '', kw: '' };
  const stockKey = r => encodeURIComponent(pick(r, ['code', 'code_key', 'symbol', 'id']));
  window.o4StockToggle = (key, suspended) => confirmAct(suspended ? '停牌这只股票？用户将无法买卖。' : '复牌这只股票？',
    () => api('/stock-control/' + encodeURIComponent(key) + '/toggle', { method: 'POST', body: { suspended: !!suspended } }),
    suspended ? '已停牌' : '已复牌', RENDER.stock, suspended);
  window.o4StockPrice = key => {
    formSheet('调整股价', '人工调价会影响全部持仓市值，请确认后再提交。', [
      { k: 'price_yuan', label: '新价格（元）', type: 'number' },
      { k: 'reason', label: '调价原因', placeholder: '记入操作日志' },
    ], '确认调价', async v => {
      if (v.price_yuan === '' || num(v.price_yuan) <= 0) { toast('先填有效价格', 'warn'); return false; }
      if (!await aConfirm('确认把 ' + key + ' 价格调为 ¥' + num(v.price_yuan).toFixed(2) + '？', { danger: true })) return false;
      const r = await act(() => api('/stock-control/' + encodeURIComponent(key), {
        method: 'PUT', body: { price_yuan: v.price_yuan, price_cents: Math.round(num(v.price_yuan) * 100), reason: v.reason },
      }), '股价已调整', RENDER.stock);
      return r !== undefined;
    });
  };
  window.o4StockHaltAll = halt => confirmAct(halt ? '全市场停牌？全部股票将无法交易。' : '全市场复牌恢复交易？',
    () => api('/stock-control/' + (halt ? 'halt-all' : 'resume-all'), { method: 'POST', body: {} }),
    halt ? '已全市场停牌' : '已恢复交易', RENDER.stock, halt);
  window.o4StockSettings = () => {
    const s = window.__o4StockSettings || {};
    formSheet('股票交易管控设置', '全部即时生效：手续费率、最高杠杆、涨跌幅上限、最低交易金额保存后交易真按此执行。', [
      { k: 'trading_enabled', label: '开放股票交易', type: 'checkbox', value: s.trading_enabled == null ? (s.enabled == null ? true : !!s.enabled) : !!s.trading_enabled },
      { k: 'fee_rate', label: '交易手续费率（%）', type: 'number', value: pick(s, ['fee_rate'], '') },
      { k: 'max_leverage', label: '最高杠杆倍数', type: 'number', value: pick(s, ['max_leverage'], '') },
      { k: 'price_limit_pct', label: '单日涨跌幅上限（%）', type: 'number', value: pick(s, ['price_limit_pct', 'limit_pct'], '') },
      { k: 'min_trade_yuan', label: '最低交易金额（元）', type: 'number',
        value: s.min_trade_cents != null ? num(s.min_trade_cents) / 100 : pick(s, ['min_trade_yuan'], '') },
    ], '保存设置', async v => {
      const body = { ...v, enabled: v.trading_enabled,
        min_trade_cents: v.min_trade_yuan === '' ? '' : Math.round(num(v.min_trade_yuan) * 100) };
      const r = await act(() => api('/stock-control/settings', { method: 'POST', body }), '管控设置已保存', RENDER.stock);
      return r !== undefined;
    });
  };
  const tabStockControl = page('stock', '股票管控台', '全市场交易开关、个股停复牌与人工调价、杠杆与手续费管控', async () => {
    const st = S.stock;
    const d = await api('/stock-control' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'stocks');
    window.__o4StockSettings = sub(d, 'settings', 'config');
    const s = window.__o4StockSettings;
    return cards(d, [
      [['total', 'stock_count', '__len'], '股票总数'], [['suspended', 'suspended_count', 'halted'], '停牌中'],
      [['trades_today', 'today_trades'], '今日成交笔数'],
      [['volume_today_cents', 'today_volume_cents', 'volume_today_yuan'], '今日成交额', true],
    ], items)
      + `<div class="o4-filters">
          <span class="o4-tag ${s.trading_enabled === false || s.enabled === false ? 'red' : 'green'}">${s.trading_enabled === false || s.enabled === false ? '交易已关闭' : '交易开放中'}</span>
          <button class="danger" onclick="o4StockHaltAll(1)">全市场停牌</button>
          <button onclick="o4StockHaltAll(0)">全市场复牌</button>
          <button onclick="o4StockSettings()">管控设置</button>
          <span style="flex:1"></span>
          <button onclick="o4Export('/stock-control/export')">导出</button>
        </div>`
      + filterBar('stock', st, [['', '全部状态'], ['trading', '交易中'], ['suspended', '已停牌']])
      + tbl(['股票', 'n:现价', 'n:涨跌幅', 'n:持仓人数', 'n:成交量', '状态', '操作'], items.map(r => {
          const suspended = r.suspended != null ? !!r.suspended : ['suspended', 'halted'].includes(String(r.status));
          const chg = pick(r, ['change_pct', 'chg_pct', 'change_percent'], null);
          const key = stockKey(r);
          return `<tr>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'stock_name']))}</b><br><span style="color:var(--weak);font-size:11px;">${esc(pick(r, ['code', 'code_key', 'symbol'], r.id))}</span></span></td>
          <td class="n">${money(r, 'price') !== '-' ? money(r, 'price') : money(r, 'current_price')}</td>
          <td class="n">${chg == null ? '-' : `<span class="o4-tag ${num(chg) > 0 ? 'red' : num(chg) < 0 ? 'green' : ''}">${num(chg) > 0 ? '+' : ''}${num(chg).toFixed(2)}%</span>`}</td>
          <td class="n">${esc(pick(r, ['holders', 'holder_count'], '-'))}</td>
          <td class="n">${esc(pick(r, ['volume', 'trade_volume'], '-'))}</td>
          <td>${boolTag(!suspended, '交易中', '已停牌')}</td>
          <td><div class="ops">
            <button class="tbtn ${suspended ? '' : 'danger'}" data-xcarg1="${esc(decodeURIComponent(key))}" onclick="o4StockToggle(this.dataset.xcarg1,${suspended ? 0 : 1})">${suspended ? '复牌' : '停牌'}</button>
            <button class="tbtn" data-xcarg1="${esc(decodeURIComponent(key))}" onclick="o4StockPrice(this.dataset.xcarg1)">调价</button>
          </div></td></tr>`;
        }).join(''), '暂无股票数据')
      + pager(st, totalOf(d, items), 'stock');
  });

  /* ===== 5. 彩票开奖（业务运营） ===== */
  S.lot = { page: 1, status: '', kw: '' };
  window.o4LotDraw = id => confirmAct(id ? '立即开奖这一期？开奖后不可更改。' : '立即执行开奖？开奖后不可更改。',
    () => api(id ? '/lottery-admin/' + id + '/draw' : '/lottery-admin/draw', { method: 'POST', body: {} }),
    r => '开奖完成' + (r && pick(r, ['numbers', 'result', 'winning_numbers'], '') ? '：' + pick(r, ['numbers', 'result', 'winning_numbers']) : ''),
    RENDER.lot, true);
  window.o4LotAct = (id, action) => {
    const conf = { publish: ['公布这一期开奖结果并派奖？', false, '已公布派奖'], void: ['作废这一期？已购票将按规则退款。', true, '已作废'] }[action];
    confirmAct(conf[0], () => api('/lottery-admin/' + id + '/' + action, { method: 'POST', body: {} }), conf[2], RENDER.lot, conf[1]);
  };
  window.o4LotNew = () => {
    formSheet('新建彩票期号', '到开奖时间后可在本页手动开奖，或由系统自动开奖（以后端设置为准）。', [
      { k: 'game', label: '玩法', type: 'select', options: [['daily', '每日开奖'], ['weekly', '每周开奖'], ['instant', '即开型'], ['other', '其他']] },
      { k: 'issue', label: '期号', placeholder: '如 2026121001，留空自动生成' },
      { k: 'ticket_price_yuan', label: '单注价格（元）', type: 'number', value: 2 },
      { k: 'prize_pool_yuan', label: '奖池金额（元）', type: 'number', value: '' },
      { k: 'draw_at', label: '开奖时间', type: 'datetime-local' },
    ], '创建期号', async v => {
      const body = { game: v.game, type: v.game, issue: v.issue, period: v.issue,
        ticket_price_yuan: v.ticket_price_yuan, ticket_price_cents: Math.round(num(v.ticket_price_yuan) * 100),
        prize_pool_yuan: v.prize_pool_yuan, prize_pool_cents: Math.round(num(v.prize_pool_yuan) * 100),
        draw_at: v.draw_at || null };
      const r = await act(() => api('/lottery-admin', { method: 'POST', body }), '期号已创建', RENDER.lot);
      return r !== undefined;
    });
  };
  window.o4LotSettings = () => {
    const s = window.__o4LotSettings || {};
    formSheet('彩票开奖设置', '全部即时生效：到点自动开奖、每日开奖时间、每人每期限购注数保存后真执行。', [
      { k: 'enabled', label: '开放购票', type: 'checkbox', value: s.enabled == null ? true : !!s.enabled },
      { k: 'auto_draw', label: '到点自动开奖', type: 'checkbox', value: !!s.auto_draw },
      { k: 'draw_time', label: '每日开奖时间（如 21:30）', value: pick(s, ['draw_time'], '') },
      { k: 'max_tickets_per_user', label: '每人每期限购注数', type: 'number', value: pick(s, ['max_tickets_per_user'], '') },
    ], '保存设置', async v => {
      const r = await act(() => api('/lottery-admin/settings', { method: 'POST', body: v }), '开奖设置已保存', RENDER.lot);
      return r !== undefined;
    });
  };
  const tabLotteryAdmin = page('lot', '彩票开奖', '期号管理、手动开奖与派奖、作废退款', async () => {
    const st = S.lot;
    const d = await api('/lottery-admin' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'draws', 'issues', 'periods');
    window.__o4LotSettings = sub(d, 'settings', 'config');
    return cards(d, [
      [['total', 'total_count', '__len'], '期号总数'], [['pending', 'pending_count'], '待开奖'],
      [['tickets_today', 'today_tickets'], '今日售票注数'],
      [['prize_pool_cents', 'pool_cents', 'prize_pool_yuan'], '当前奖池', true],
    ], items)
      + filterBar('lot', st, [['', '全部状态'], ['pending', '待开奖'], ['drawn', '已开奖'], ['published', '已公布'], ['void', '已作废']],
        `<button class="primary" onclick="o4LotNew()">新建期号</button>
         <button class="danger" onclick="o4LotDraw(0)">立即开奖</button>
         <button onclick="o4LotSettings()">开奖设置</button>
         <button onclick="o4Export('/lottery-admin/export')">导出</button>`)
      + tbl(['期号/玩法', 'n:售票', 'n:奖池', '开奖号码', '开奖时间', '状态', '操作'], items.map(r => {
          const status = String(pick(r, ['status'], 'pending'));
          return `<tr>
          <td><span class="o4-cell"><b>${esc(pick(r, ['issue', 'period', 'name'], '#' + r.id))}</b><br><span style="color:var(--sub);font-size:12px;">${esc(pick(r, ['game', 'type'], ''))}</span></span></td>
          <td class="n">${esc(pick(r, ['tickets', 'ticket_count', 'sold'], 0))} 注</td>
          <td class="n">${money(r, 'prize_pool') !== '-' ? money(r, 'prize_pool') : money(r, 'pool')}</td>
          <td><span class="o4-cell">${esc(pick(r, ['numbers', 'winning_numbers', 'result'], '未开奖'))}</span></td>
          <td style="white-space:nowrap;">${tval(pick(r, ['draw_at', 'draw_time_at', 'opened_at'], ''))}</td>
          <td>${tag(status)}</td>
          <td><div class="ops">
            ${status === 'pending' ? `<button class="tbtn danger" onclick="o4LotDraw(${r.id})">开奖</button>` : ''}
            ${status === 'drawn' ? `<button class="tbtn" onclick="o4LotAct(${r.id},'publish')">公布派奖</button>` : ''}
            ${status !== 'void' && status !== 'published' ? `<button class="tbtn danger" onclick="o4LotAct(${r.id},'void')">作废</button>` : ''}
          </div></td></tr>`;
        }).join(''), '暂无彩票期号，点「新建期号」创建')
      + pager(st, totalOf(d, items), 'lot');
  });

  /* ===== 6. 操作回放（安全与权限） ===== */
  S.risk = { page: 1, status: '', kw: '' };
  const pretty = v => {
    if (v == null || v === '') return '无';
    if (typeof v === 'object') { try { return JSON.stringify(v, null, 2); } catch { return String(v); } }
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return String(v); }
  };
  window.o4RiskDetail = i => {
    const r = (window.__o4Risk || [])[i];
    if (!r) return;
    openSheet(`<h3>操作回放详情</h3>
      <div class="o4-desc">${tval(pick(r, ['created_at', 'time'], ''))} · 操作人 ${esc(pick(r, ['admin_name', 'admin_account', 'operator', 'admin'], '-'))}
      · IP ${esc(pick(r, ['ip'], '-'))}</div>
      <div class="o4-field"><label>动作 / 对象</label><div class="o4-cell" style="font-size:13px;">${esc(pick(r, ['action', 'type']))} → ${esc(pick(r, ['target_type', 'target'], ''))} ${esc(pick(r, ['target_id'], ''))}</div></div>
      <div class="o4-field"><label>变更前</label><pre class="o4-pre">${esc(pretty(pick(r, ['before', 'old_value', 'before_value', 'from'], null)))}</pre></div>
      <div class="o4-field"><label>变更后</label><pre class="o4-pre">${esc(pretty(pick(r, ['after', 'new_value', 'after_value', 'to', 'detail'], null)))}</pre></div>
      <div class="row" style="margin-top:16px;"><button class="primary" style="flex:1" onclick="o4CloseSheet()">关闭</button></div>`);
  };
  window.o4RiskRollback = id => confirmAct('回滚这条操作？将恢复到变更前状态，请确认影响范围。',
    () => api('/risk-ops/' + id + '/rollback', { method: 'POST', body: {} }), '已回滚', RENDER.risk, true);
  const tabRiskOps = page('risk', '操作回放', '管理员关键操作全程留痕，可查看变更前后并一键回滚', async () => {
    const st = S.risk;
    const d = await api('/risk-ops' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'logs', 'operations', 'records');
    window.__o4Risk = items;
    return cards(d, [
      [['total', 'total_count', '__len'], '操作记录'], [['today', 'today_count'], '今日操作'],
      [['high_risk', 'high_risk_count', 'danger_count'], '高危操作'], [['rolled_back', 'rollback_count'], '已回滚'],
    ], items)
      + filterBar('risk', st, [['', '全部状态'], ['done', '已执行'], ['rolled_back', '已回滚'], ['failed', '失败']],
        `<button onclick="o4Export('/risk-ops/export')">导出审计</button>`)
      + tbl(['时间', '操作人', '动作/对象', 'IP', '状态', '操作'], items.map((r, i) => `<tr>
          <td style="white-space:nowrap;">${tval(pick(r, ['created_at', 'time'], ''))}</td>
          <td>${esc(pick(r, ['admin_name', 'admin_account', 'operator', 'admin']))}</td>
          <td><span class="o4-cell"><b>${esc(pick(r, ['action', 'type']))}</b> ${esc(pick(r, ['target_type', 'target'], ''))} ${esc(pick(r, ['target_id'], ''))}
            ${pick(r, ['summary', 'description'], '') ? '<br><span style="color:var(--sub);font-size:12px;">' + esc(String(pick(r, ['summary', 'description'])).slice(0, 60)) + '</span>' : ''}</span></td>
          <td>${esc(pick(r, ['ip']))}</td>
          <td>${r.status ? tag(r.status) : (r.rolled_back ? tag('rolled_back') : tag('done'))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4RiskDetail(${i})">回放详情</button>
            ${r.status !== 'rolled_back' && !r.rolled_back ? `<button class="tbtn danger" onclick="o4RiskRollback(${r.id})">回滚</button>` : ''}
          </div></td></tr>`).join(''), '暂无操作记录')
      + pager(st, totalOf(d, items), 'risk');
  });

  /* ===== 7. IP 风控（安全与权限）=====
     (v1.14 对齐后端真实接口) GET /ops4/ip-risk/overview + GET /ops4/ip-rules；
     封禁/白名单 = POST /ops4/ip-rules{ip_or_cidr,kind,action,expires_hours,reason}，
     解封/删规则 = DELETE /ops4/ip-rules/:id；阈值 = POST /ops4/ip-risk/settings
     {proxyBlock,regionsBlocked}（同时带 auto_block 等新字段，后端补齐后即生效，
     旧后端忽略未知字段）。不再调用不存在的 /ip-risk、/ip-risk/block 等路径。 */
  S.ip = { page: 1, status: '', kw: '' };
  const ipRulePost = v => api('/ip-rules', { method: 'POST', body: v });
  window.o4IpBlock = ip => {
    formSheet('封禁 IP', '封禁后该 IP 将无法访问站点，到期自动解封（0=长期）。白名单规则优先放行。', [
      { k: 'ip', label: 'IP / 网段（CIDR）', value: ip || '' },
      { k: 'hours', label: '封禁时长（小时，0=长期）', type: 'number', value: 24 },
      { k: 'reason', label: '封禁原因', placeholder: '如：高频撞库' },
    ], '确认封禁', async v => {
      if (!v.ip) { toast('先填 IP', 'warn'); return false; }
      if (!await aConfirm('确认封禁 ' + v.ip + '？', { danger: true })) return false;
      const r = await act(() => ipRulePost({ ip_or_cidr: v.ip, ip: v.ip, kind: 'black', action: 'block',
        expires_hours: num(v.hours), hours: num(v.hours), reason: v.reason || '' }), 'IP 已封禁', RENDER.ip);
      return r !== undefined;
    });
  };
  window.o4IpAllow = ip => {
    formSheet('加入白名单', '白名单优先级高于黑名单，该 IP/网段恒放行。', [
      { k: 'ip', label: 'IP / 网段（CIDR）', value: ip || '' },
      { k: 'hours', label: '有效时长（小时，0=长期）', type: 'number', value: 0 },
      { k: 'reason', label: '备注/原因' },
    ], '加入白名单', async v => {
      if (!v.ip) { toast('先填 IP', 'warn'); return false; }
      const r = await act(() => ipRulePost({ ip_or_cidr: v.ip, ip: v.ip, kind: 'black', action: 'allow',
        expires_hours: num(v.hours), hours: num(v.hours), reason: v.reason || '' }), '已加入白名单', RENDER.ip);
      return r !== undefined;
    });
  };
  window.o4IpUnblock = ip => confirmAct('解封 IP ' + ip + '？（删除其封禁规则）', async () => {
    const rules = window.__o4IpRules || [];
    const hit = rules.filter(r => String(pick(r, ['ip_or_cidr', 'ip', 'cidr'], '')) === String(ip) && String(r.action || 'block') === 'block');
    if (!hit.length) { // 本地清单里没有时尝试后端补齐的解封接口，再不行给人话
      try { return await api('/ip-risk/unblock', { method: 'POST', body: { ip } }); }
      catch { throw new Error('没找到 ' + ip + ' 的封禁规则（可能已到期自动解封），刷新页面再看'); }
    }
    for (const r of hit) await api('/ip-rules/' + r.id, { method: 'DELETE' });
    return { unblocked: hit.length };
  }, '已解封', RENDER.ip);
  window.o4IpRuleNew = () => {
    formSheet('新增 IP 规则', '白名单优先级高于黑名单；地区规则按 2 位国家/地区码拦截（靠请求头尽力匹配）。', [
      { k: 'ip', label: 'IP / 网段（CIDR，地区规则可留空）', placeholder: '如 203.0.113.0/24' },
      { k: 'kind', label: '规则类型', type: 'select', options: [['black', 'IP 黑/白名单'], ['region', '地区限制']] },
      { k: 'region', label: '地区码（地区规则填，如 CN / US）' },
      { k: 'action', label: '规则动作', type: 'select', options: [['block', '黑名单封禁'], ['allow', '白名单放行']] },
      { k: 'hours', label: '有效时长（小时，0=长期）', type: 'number', value: 0 },
      { k: 'reason', label: '备注/原因' },
    ], '添加规则', async v => {
      if (v.kind !== 'region' && !v.ip) { toast('先填 IP 或网段', 'warn'); return false; }
      if (v.kind === 'region' && !/^[A-Za-z]{2}$/.test(v.region || '')) { toast('地区码须为 2 位字母，如 CN', 'warn'); return false; }
      const r = await act(() => ipRulePost({ ip_or_cidr: v.ip, ip: v.ip, kind: v.kind,
        region: String(v.region || '').toUpperCase(), action: v.action,
        expires_hours: num(v.hours), hours: num(v.hours), reason: v.reason || '' }), '规则已添加', RENDER.ip);
      return r !== undefined;
    });
  };
  window.o4IpRuleDel = id => confirmAct('删除这条 IP 规则？',
    () => api('/ip-rules/' + id, { method: 'DELETE' }), '规则已删除', RENDER.ip, true);
  window.o4IpSettings = () => {
    const s = window.__o4IpSettings || {};
    formSheet('IP 风控阈值', '代理拦截与地区限制即时生效；自动封禁阈值在后端补齐后生效（保存时一并下发）。', [
      { k: 'proxyBlock', label: '启用代理拦截（Via 头 / 多级 XFF）', type: 'checkbox', value: !!(s.proxyBlock ?? s.proxy_block) },
      { k: 'regionsBlocked', label: '拦截地区码（逗号分隔，如 RU,KP；留空不拦）', value: (s.regionsBlocked || s.regions_blocked || []).join(',') },
      { k: 'auto_block', label: '启用自动封禁（超阈值）', type: 'checkbox', value: s.auto_block == null ? true : !!s.auto_block },
      { k: 'max_login_fail', label: '登录失败封禁阈值（次/小时）', type: 'number', value: pick(s, ['max_login_fail', 'login_fail_limit'], '') },
      { k: 'rate_limit_per_min', label: '单 IP 请求上限（次/分钟）', type: 'number', value: pick(s, ['rate_limit_per_min', 'rate_limit'], '') },
      { k: 'block_hours', label: '自动封禁时长（小时）', type: 'number', value: pick(s, ['block_hours'], '') },
    ], '保存阈值', async v => {
      const regions = String(v.regionsBlocked || '').split(/[,，\s]+/).map(x => x.trim().toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x));
      const body = { proxyBlock: !!v.proxyBlock, proxy_block: !!v.proxyBlock, regionsBlocked: regions, regions_blocked: regions,
        auto_block: !!v.auto_block, max_login_fail: num(v.max_login_fail) || undefined,
        rate_limit_per_min: num(v.rate_limit_per_min) || undefined, block_hours: num(v.block_hours) || undefined };
      const r = await act(() => api('/ip-risk/settings', { method: 'POST', body }), '阈值已保存', RENDER.ip);
      return r !== undefined;
    });
  };
  BATCH.ip = (ips, action) => {
    if (action === 'block') confirmAct('批量封禁所选 ' + ips.length + ' 个 IP（24 小时）？', async () => {
      for (const ip of ips) await ipRulePost({ ip_or_cidr: ip, ip, kind: 'black', action: 'block', expires_hours: 24, hours: 24, reason: '批量封禁' });
    }, '批量封禁完成', RENDER.ip, true);
    else confirmAct('批量解封所选 ' + ips.length + ' 个 IP？', async () => {
      const rules = window.__o4IpRules || [];
      for (const ip of ips) for (const r of rules.filter(x => String(pick(x, ['ip_or_cidr', 'ip'], '')) === String(ip) && String(x.action || 'block') === 'block'))
        await api('/ip-rules/' + r.id, { method: 'DELETE' });
    }, '批量解封完成', RENDER.ip);
  };
  window.o4IpExport = () => { // 本地导出当前规则+命中，不依赖不存在的导出接口
    const rows = [['类型', 'IP/网段', '地区', '动作', '原因', '到期', '状态', '创建时间']];
    (window.__o4IpRules || []).forEach(r => rows.push(['规则', pick(r, ['ip_or_cidr', 'ip'], ''), r.region || '', r.action || '', r.reason || '',
      r.expires_at ? tval(r.expires_at) : '长期', r.status || '', tval(r.created_at)]));
    (window.__o4IpHits || []).forEach(r => rows.push(['命中', r.ip || '', '', '拦截', r.path || '', '', '', tval(r.created_at)]));
    const csv = rows.map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'ip-risk.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000); toast('已导出 IP 风控清单', 'ok');
  };
  const tabIpRisk = page('ip', 'IP 风控', '可疑 IP 监控、黑白名单规则与自动封禁阈值', async () => {
    const st = S.ip;
    const [ov, rl] = await Promise.all([
      api('/ip-risk/overview'),
      api('/ip-rules' + qs({ page: 1, size: 200 })).catch(e => ({ __err: e })),
    ]);
    if (rl && rl.__err && !ov) throw rl.__err;
    let rules = arr(rl && !rl.__err ? rl : ov, 'rules');
    window.__o4IpRules = rules;
    window.__o4IpSettings = (ov && ov.settings) || (rl && rl.settings) || {};
    const topIps = arr(ov, 'top_ips', 'attack_top');
    const hits = arr(ov, 'recent_hits', 'hits');
    window.__o4IpHits = hits;
    const blockedSet = new Set(rules.filter(r => String(r.action || 'block') === 'block' && r.status !== 'disabled')
      .map(r => String(pick(r, ['ip_or_cidr', 'ip'], ''))));
    const kw = String(st.kw || '').toLowerCase();
    const matchKw = r => !kw || JSON.stringify(r).toLowerCase().includes(kw);
    const shownRules = rules.filter(r => matchKw(r) && (!st.status ||
      (st.status === 'blocked' && String(r.action || 'block') === 'block') ||
      (st.status === 'allowed' && String(r.action) === 'allow') ||
      (st.status === 'suspicious' && false)));
    const shownTop = topIps.filter(matchKw);
    const shownHits = hits.filter(matchKw);
    const statCards = `<div class="o4-grid">`
      + stat(pick(ov, ['rules_active'], rules.length), '生效中规则')
      + stat(pick(ov, ['rules_total'], rules.length), '规则总数')
      + stat(pick(ov, ['hits_24h', 'blocked_24h'], 0), '近24h拦截命中')
      + stat(topIps.length, '近24h高频 IP') + `</div>`;
    return statCards
      + filterBar('ip', st, [['', '全部'], ['blocked', '黑名单封禁'], ['allowed', '白名单放行']],
        `<button class="danger" onclick="o4IpBlock('')">封禁 IP</button>
         <button onclick="o4IpAllow('')">加白名单</button>
         <button class="primary" onclick="o4IpRuleNew()">新增规则</button>
         <button onclick="o4IpSettings()">风控阈值</button>
         <button onclick="o4IpExport()">导出</button>
         <button onclick="o4Reload()">刷新</button>`)
      + (ov && ov.note ? `<div class="o4-desc" style="margin-bottom:12px;">${esc(ov.note)}</div>` : '')
      + (rl && rl.__err ? `<div class="o4-err">规则列表加载失败：${esc(rl.__err.message || '')}（概览已显示，点刷新重试）</div>` : '')
      + batchBar('ip', [['block', '批量封禁', true], ['unblock', '批量解封']])
      + `<div class="card"><h3 style="margin-bottom:10px;">近 24 小时高频 / 被拦截 IP</h3>`
      + tbl(['', 'IP', 'n:命中次数', '最近命中', '状态', '操作'], shownTop.map(r => {
          const ip = pick(r, ['ip', 'address'], '');
          const blocked = blockedSet.has(String(ip));
          return `<tr><td>${selBox('ip', ip)}</td><td><b>${esc(ip)}</b></td>
          <td class="n">${esc(pick(r, ['c', 'count', 'hits', 'requests'], '-'))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['last_at', 'last_seen_at', 'created_at'], ''))}</td>
          <td>${blocked ? tag('blocked') : '<span class="o4-tag orange">可疑</span>'}</td>
          <td><div class="ops">${blocked
            ? `<button class="tbtn" data-xcarg1="${esc(ip)}" onclick="o4IpUnblock(this.dataset.xcarg1)">解封</button>`
            : `<button class="tbtn danger" data-xcarg1="${esc(ip)}" onclick="o4IpBlock(this.dataset.xcarg1)">封禁</button>
               <button class="tbtn" data-xcarg1="${esc(ip)}" onclick="o4IpAllow(this.dataset.xcarg1)">加白</button>`}</div></td></tr>`;
        }).join(''), '近 24 小时暂无拦截命中（没有 IP 撞上风控规则）')
      + `</div><div class="card"><h3 style="margin-bottom:10px;">IP 规则（黑/白名单）</h3>`
      + tbl(['IP / 网段', '类型', '动作', '原因', '到期', '状态', '创建时间', '操作'], shownRules.map(r => `<tr>
          <td><b>${esc(pick(r, ['ip_or_cidr', 'ip', 'cidr', 'address'], r.region ? '地区 ' + r.region : '-'))}</b></td>
          <td>${r.kind === 'region' ? '地区限制' : 'IP 规则'}</td>
          <td>${String(r.action || 'block') === 'allow' ? tag('allowed') : tag('blocked')}</td>
          <td><span class="o4-cell">${esc(pick(r, ['reason', 'note'], '-'))}</span></td>
          <td style="white-space:nowrap;">${r.expires_at ? tval(r.expires_at) : '长期'}</td>
          <td>${r.expires_at && r.expires_at < Date.now() ? '<span class="o4-tag">已过期</span>' : tag(r.status || 'active')}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['created_at'], ''))}</td>
          <td><button class="tbtn danger" onclick="o4IpRuleDel(${r.id})">删除</button></td></tr>`).join(''), '暂无 IP 规则，点「封禁 IP」或「新增规则」添加')
      + `</div><div class="card"><h3 style="margin-bottom:10px;">最近拦截命中</h3>`
      + tbl(['时间', 'IP', '被拦路径'], shownHits.map(r => `<tr>
          <td style="white-space:nowrap;">${tval(r.created_at)}</td><td><b>${esc(r.ip || '-')}</b></td>
          <td><span class="o4-cell">${esc(r.path || '-')}</span></td></tr>`).join(''), '暂无拦截记录')
      + `</div>`;
  });

  /* ===== 8. 密钥管理（安全与权限）——绝不展示明文，只白名单渲染元信息 ===== */
  S.key = { page: 1, status: '', kw: '' };
  window.o4KeyNew = () => {
    formSheet('新建密钥', '密钥明文由服务器生成并加密保管，本页永不回显；请通过安全渠道分发。', [
      { k: 'name', label: '密钥名称', placeholder: '如：支付回调签名密钥' },
      { k: 'type', label: '用途类型', type: 'select',
        options: [['api', 'API 密钥'], ['signing', '签名密钥'], ['encryption', '加密密钥'], ['webhook', 'Webhook 密钥'], ['other', '其他']] },
      { k: 'expires_days', label: '有效天数（0=长期）', type: 'number', value: 90 },
      { k: 'note', label: '备注' },
    ], '生成密钥', async v => {
      if (!v.name) { toast('先填密钥名称', 'warn'); return false; }
      const r = await act(() => api('/keys', { method: 'POST', body: { ...v, purpose: v.type } }),
        '密钥已生成（明文不回显）', RENDER.key);
      return r !== undefined;
    });
  };
  window.o4KeyRotate = id => confirmAct('轮换这把密钥？旧密钥将立即失效，使用旧密钥的服务会中断，请确认已安排切换。',
    () => api('/keys/' + id + '/rotate', { method: 'POST', body: {} }), '密钥已轮换（明文不回显）', RENDER.key, true);
  window.o4KeyRevoke = id => confirmAct('吊销这把密钥？吊销后不可恢复，相关服务将无法鉴权。',
    () => api('/keys/' + id + '/revoke', { method: 'POST', body: {} }), '密钥已吊销', RENDER.key, true);
  window.o4KeyDel = id => confirmAct('删除这条密钥记录？',
    () => api('/keys/' + id, { method: 'DELETE' }), '已删除', RENDER.key, true);
  const tabKeyManage = page('key', '密钥管理', 'API/签名/加密密钥的生成、轮换与吊销；明文永不展示，仅显示指纹与状态', async () => {
    const st = S.key;
    const d = await api('/keys' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'keys');
    return cards(d, [
      [['total', 'total_count', '__len'], '密钥总数'], [['active', 'active_count'], '生效中'],
      [['expiring_soon', 'expiring_count'], '即将过期'], [['revoked', 'revoked_count'], '已吊销'],
    ], items)
      + filterBar('key', st, [['', '全部状态'], ['active', '生效中'], ['expired', '已过期'], ['revoked', '已吊销']],
        `<button class="primary" onclick="o4KeyNew()">新建密钥</button>`)
      + tbl(['密钥', '类型', '指纹', '状态', '创建时间', '最近轮换', '过期时间', '操作'], items.map(r => {
          // 白名单字段：即使后端误返回 secret/value 明文也绝不渲染
          const fp = pick(r, ['fingerprint', 'masked', 'prefix', 'key_id'], '');
          const status = String(pick(r, ['status'], isOn(r) ? 'active' : 'disabled'));
          return `<tr>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'label']))}</b>${pick(r, ['note', 'description'], '') ? '<br><span style="color:var(--sub);font-size:12px;">' + esc(r.note || r.description) + '</span>' : ''}</span></td>
          <td>${esc(pick(r, ['type', 'purpose', 'kind']))}</td>
          <td>${fp ? '<span class="o4-tag dark">' + esc(String(fp).slice(0, 16)) + '…</span>' : '<span style="color:var(--weak);">不展示</span>'}</td>
          <td>${tag(status)}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['created_at'], ''))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['last_rotated_at', 'rotated_at'], ''))}</td>
          <td style="white-space:nowrap;">${pick(r, ['expires_at', 'expire_at'], '') ? tval(r.expires_at || r.expire_at) : '长期'}</td>
          <td><div class="ops">
            ${status !== 'revoked' ? `<button class="tbtn" onclick="o4KeyRotate('${esc(String(r.id||r.name))}')">轮换</button>
              <button class="tbtn danger" onclick="o4KeyRevoke('${esc(String(r.id||r.name))}')">吊销</button>` : ''}
            <button class="tbtn danger" onclick="o4KeyDel('${esc(String(r.id||r.name))}')">删除</button>
          </div></td></tr>`;
        }).join(''), '暂无密钥，点「新建密钥」生成')
      + pager(st, totalOf(d, items), 'key');
  });

  /* ===== 9. 隐私脱敏（安全与权限） ===== */
  S.priv = { page: 1, status: '', kw: '' };
  const PRIV_FIELDS = [
    ['mask_phone', '手机号脱敏'], ['mask_email', '邮箱脱敏'], ['mask_id_card', '身份证脱敏'],
    ['mask_bank_card', '银行卡脱敏'], ['mask_name', '姓名脱敏'], ['mask_address', '地址脱敏'],
    ['mask_ip', 'IP 脱敏'], ['mask_chat', '聊天内容后台脱敏'],
  ];
  window.o4PrivSave = async () => {
    const body = {};
    PRIV_FIELDS.forEach(([k]) => { const el = $('priv_' + k); if (el) body[k] = el.checked; });
    await act(() => api('/privacy/settings', { method: 'POST', body }), '脱敏开关已保存', RENDER.priv);
  };
  window.o4PrivRuleNew = () => {
    formSheet('新增脱敏规则', '自定义字段脱敏规则（预览生效，真实列表按固定规则脱敏）。', [
      { k: 'field', label: '字段名', placeholder: '如 phone / email / 自定义字段' },
      { k: 'pattern', label: '匹配规则（正则，可留空用默认）', placeholder: '如 ^(\\d{3})\\d{4}(\\d{4})$' },
      { k: 'replacement', label: '替换为', placeholder: '如 $1****$2' },
      { k: 'enabled', label: '启用', type: 'checkbox', value: true },
    ], '添加规则', async v => {
      if (!v.field) { toast('先填字段名', 'warn'); return false; }
      const r = await act(() => api('/privacy/rules', { method: 'POST', body: v }), '规则已添加', RENDER.priv);
      return r !== undefined;
    });
  };
  window.o4PrivRuleToggle = (id, on) => act(() => api('/privacy/rules/' + id, { method: 'PUT', body: { enabled: !!on } }),
    on ? '规则已启用' : '规则已停用', RENDER.priv);
  window.o4PrivRuleDel = id => confirmAct('删除这条脱敏规则？对应字段将恢复明文展示。',
    () => api('/privacy/rules/' + id, { method: 'DELETE' }), '规则已删除', RENDER.priv, true);
  window.o4PrivPreview = async () => {
    const text = val('privPreviewIn');
    if (!text) return toast('先输入要测试的文本', 'warn');
    await act(async () => {
      const r = await api('/privacy/preview', { method: 'POST', body: { text } });
      const _m = pick(r, ['masked'], null); const out = (_m && typeof _m === 'object') ? (_m.text || _m.chat || '') : pick(r, ['result', 'output', 'text'], ''); /* fix1298 预览读masked.text */
      const el = $('privPreviewOut');
      if (el) el.textContent = '脱敏结果：' + out;
      return r;
    }, '');
  };
  const tabPrivacyMask = page('priv', '隐私脱敏', '后台展示敏感字段自动打码，自定义脱敏规则与效果预览', async () => {
    const d = await api('/privacy');
    const settings = sub(d, 'settings', 'config');
    const rules = arr(d, 'rules');
    return cards(d, [
      [['rules', 'rule_count', '__len'], '脱敏规则'], [['masked_fields', 'field_count'], '脱敏字段数'],
      [['masked_today', 'today_count'], '今日脱敏次数'], [['enabled', 'enabled_count'], '启用规则'],
    ], rules)
      + `<div class="card"><h3>脱敏开关</h3>
          <div class="o4-formgrid">${PRIV_FIELDS.map(([k, label]) => `
            <div class="o4-field"><label style="font-size:13px;color:var(--text);">
              <input id="priv_${k}" type="checkbox" class="sw o4-check" ${settings[k] ? 'checked' : ''}> ${label}</label></div>`).join('')}
          </div>
          <div class="row" style="margin-top:14px;"><button class="primary" onclick="o4PrivSave()">保存开关</button></div>
          <div class="o4-desc">手机号+邮箱脱敏同时关闭后，普通管理员在用户列表将看到明文账号（站长始终完整）；其余开关用于下方预览与策略。自定义规则正则在预览中真应用。请谨慎操作并留意审计日志。</div> /* fix1298 文案与实际一致 */
        </div>
        <div class="card"><h3>脱敏效果预览</h3>
          <div class="o4-filters" style="margin:12px 0 0;">
            <input id="privPreviewIn" class="grow" placeholder="输入含手机号/邮箱的文本测试">
            <button onclick="o4PrivPreview()">预览</button>
          </div>
          <div id="privPreviewOut" class="o4-desc"></div>
        </div>`
      + `<div class="o4-filters"><span style="font-weight:600;">自定义脱敏规则</span><span style="flex:1"></span>
          <button class="primary" onclick="o4PrivRuleNew()">新增规则</button></div>`
      + tbl(['字段', '匹配规则', '替换为', '状态', '操作'], rules.map(r => `<tr>
          <td><b>${esc(pick(r, ['field', 'field_name', 'name']))}</b></td>
          <td><span class="o4-cell" style="font-size:12px;">${esc(pick(r, ['pattern', 'regex'], '默认规则'))}</span></td>
          <td><span class="o4-cell" style="font-size:12px;">${esc(pick(r, ['replacement', 'replace'], '****'))}</span></td>
          <td>${boolTag(isOn(r))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4PrivRuleToggle(${r.id},${isOn(r) ? 0 : 1})">${isOn(r) ? '停用' : '启用'}</button>
            <button class="tbtn danger" onclick="o4PrivRuleDel(${r.id})">删除</button>
          </div></td></tr>`).join(''), '暂无自定义规则，使用上方默认开关即可');
  });

  /* ===== 10. 日志归档（安全与权限） ===== */
  S.arch = { page: 1, status: '', kw: '' };
  window.o4ArchRun = () => {
    formSheet('立即归档日志', '将指定天数前的日志打包归档，归档后原日志按保留策略清理。', [
      { k: 'before_days', label: '归档多少天前的日志', type: 'number', value: 90 },
      { k: 'types', label: '日志类型（逗号分隔，留空=全部）', placeholder: '如 operation,login,error' },
    ], '开始归档', async v => {
      if (!await aConfirm('确认归档 ' + (v.before_days || 90) + ' 天前的日志？')) return false;
      const r = await act(() => api('/log-archive/run', { method: 'POST', body: v }),
        x => '归档完成' + (x && x.archived != null ? '：' + x.archived + ' 条' : ''), RENDER.arch);
      return r !== undefined;
    });
  };
  window.o4ArchSettings = () => {
    const s = window.__o4ArchSettings || {};
    formSheet('日志归档策略', '自动归档与保留时长设置。', [
      { k: 'auto_archive', label: '启用自动归档', type: 'checkbox', value: !!s.auto_archive },
      { k: 'retention_days', label: '在线保留天数（统一设置覆盖各表）', type: 'number',
        value: (() => { const v = pick(s, ['retention_days', 'keep_days'], 90);
          if (v && typeof v === 'object') { const ns = Object.values(v).map(Number).filter(x => isFinite(x)); return ns.length ? Math.min(...ns) : 90; }
          return v; })() },
      { k: 'archive_keep_days', label: '归档包保留天数（0=长期）', type: 'number', value: pick(s, ['archive_keep_days'], 0) },
      { k: 'schedule', label: '执行时间（如 03:30）', value: pick(s, ['schedule', 'run_at'], '') },
    ], '保存策略', async v => {
      const r = await act(() => api('/log-archive/settings', { method: 'POST', body: v }), '归档策略已保存', RENDER.arch);
      return r !== undefined;
    });
  };
  window.o4ArchDel = id => confirmAct('删除这个归档包？删除后不可恢复。',
    () => api('/log-archive/' + id, { method: 'DELETE' }), '归档包已删除', RENDER.arch, true);
  BATCH.arch = (ids, action) => {
    if (action === 'delete') confirmAct('批量删除所选 ' + ids.length + ' 个归档包？删除后不可恢复。',
      () => api('/log-archive/batch', { method: 'POST', body: { ids, action } }), '批量删除完成', RENDER.arch, true);
  };
  const fmtSize = r => {
    const b = pick(r, ['size_bytes', 'bytes', 'file_size'], null);
    if (b != null) return typeof fmtBytes === 'function' ? fmtBytes(b) : b + ' B';
    return pick(r, ['size', 'size_text'], '-');
  };
  const tabLogArchive = page('arch', '日志归档', '操作/登录/错误日志定期打包归档，释放数据库空间', async () => {
    const st = S.arch;
    const d = await api('/log-archive' + qs({ page: st.page, size: SIZE, keyword: st.kw }));
    const items = arr(d, 'archives');
    window.__o4ArchSettings = { ...sub(d, 'settings', 'config'), retention_days: d.retention_days }; /* (v1.17.4) 保留天数在顶层按表对象，设置表单需读到 */
    return cards(d, [
      [['total', 'archive_count', '__len'], '归档包数'], [['total_size_text', 'size_text', 'total_size'], '归档总大小（估算）'],
      [['total_deleted', 'log_count', 'archived_logs', 'total_logs'], '已归档删除条数'], [['retention_days_text', 'retention_days', 'keep_days'], '保留天数（按表）'],
    ], items)
      + filterBar('arch', st, null,
        `<button class="primary" onclick="o4ArchRun()">立即归档</button>
         <button onclick="o4ArchSettings()">归档策略</button>`)
      + batchBar('arch', [['delete', '批量删除', true]])
      + tbl(['', '归档包', '类型', 'n:日志条数', 'n:大小', '时间范围', '状态', '操作'], items.map(r => `<tr>
          <td>${selBox('arch', r.id)}</td>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'filename', 'file'], '归档包 #' + r.id))}</b></span></td>
          <td>${esc(pick(r, ['type', 'log_type', 'types'], '全部'))}</td>
          <td class="n">${esc(pick(r, ['log_count', 'count', 'rows'], '-'))}</td>
          <td class="n">${esc(fmtSize(r))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['from_at', 'start_at'], ''))}<br>${tval(pick(r, ['to_at', 'end_at', 'created_at'], ''))}</td>
          <td>${r.status ? tag(r.status) : tag('archived')}</td>
          <td><div class="ops">
            <button class="tbtn" data-xcarg1="${esc(r.id)}" onclick="o4Export('/log-archive/'+this.dataset.xcarg1+'/download')">下载</button>
            <button class="tbtn danger" onclick="o4ArchDel(${r.id})">删除</button>
          </div></td></tr>`).join(''), '暂无归档包，点「立即归档」生成')
      + pager(st, totalOf(d, items), 'arch');
  });

  /* ===== 11. 通知渠道（系统设置） ===== */
  S.chan = { page: 1, status: '', kw: '' };
  const CHAN_TYPES = [['push', 'App 推送'], ['email', '邮件'], ['sms', '短信'], ['webhook', 'Webhook'], ['inapp', '站内通知']];
  /* 渠道地址可能带令牌，只展示协议+域名，不展示完整 URL/密钥 */
  const maskUrl = u => {
    if (!u) return '已配置';
    try { const x = new URL(u); return x.protocol + '//' + x.host + '/…'; } catch { return '已配置'; }
  };
  const chanForm = r => {
    const edit = !!r;
    r = r || {};
    formSheet(edit ? '编辑通知渠道' : '新增通知渠道', 'Webhook 地址/密钥保存后不回显完整内容，仅显示域名。', [
      { k: 'name', label: '渠道名称', value: pick(r, ['name', 'label'], '') },
      { k: 'type', label: '渠道类型', type: 'select', value: pick(r, ['type', 'kind'], 'push'), options: CHAN_TYPES },
      { k: 'url', label: 'Webhook 地址（Webhook 类型填）', placeholder: edit ? '留空保持不变' : 'https://…' },
      { k: 'secret', label: '密钥/令牌（留空保持不变）', placeholder: '保存后不回显' },
      { k: 'enabled', label: '启用渠道', type: 'checkbox', value: edit ? isOn(r) : true },
    ], edit ? '保存修改' : '创建渠道', async v => {
      if (!v.name) { toast('先填渠道名称', 'warn'); return false; }
      const body = { name: v.name, type: v.type, enabled: v.enabled };
      if (v.url) { body.url = v.url; body.webhook_url = v.url; body.endpoint = v.url; }
      if (v.secret) body.secret = v.secret;
      const r2 = await act(() => edit
        ? api('/channels/' + r.id, { method: 'PUT', body })
        : api('/channels', { method: 'POST', body }), edit ? '已保存' : '渠道已创建', RENDER.chan);
      return r2 !== undefined;
    });
  };
  window.o4ChanNew = () => chanForm(null);
  window.o4ChanEdit = id => chanForm((window.__o4Chan || []).find(x => String(x.id) === String(id)));
  window.o4ChanToggle = (id, on) => act(() => api('/channels/' + id + '/toggle', { method: 'POST', body: { enabled: !!on } }),
    on ? '渠道已启用' : '渠道已停用', RENDER.chan);
  window.o4ChanTest = id => confirmAct('向该渠道发送一条测试通知？',
    () => api('/channels/' + id + '/test', { method: 'POST', body: {} }),
    r => '测试已发送' + (r && r.ok === false ? '（渠道返回异常，请检查配置）' : ''), RENDER.chan);
  window.o4ChanDel = id => confirmAct('删除这个通知渠道？相关通知将不再经此渠道发送。',
    () => api('/channels/' + id, { method: 'DELETE' }), '渠道已删除', RENDER.chan, true);
  BATCH.chan = (ids, action) => {
    const label = action === 'enable' ? '批量启用' : '批量停用';
    confirmAct(label + '所选 ' + ids.length + ' 个渠道？',
      () => api('/channels/batch', { method: 'POST', body: { ids, action } }), label + '完成', RENDER.chan);
  };
  const tabChannelManage = page('chan', '通知渠道', '推送/邮件/短信/Webhook 渠道开关、测试发送与成功率', async () => {
    const st = S.chan;
    const d = await api('/channels' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'channels');
    window.__o4Chan = items;
    return cards(d, [
      [['total', 'total_count', '__len'], '渠道总数'], [['active', 'enabled_count'], '启用中'],
      [['sent_today', 'today_sent'], '今日发送'], [['success_rate', 'rate'], '发送成功率%'],
    ], items)
      + filterBar('chan', st, [['', '全部状态'], ['active', '启用中'], ['disabled', '已停用']],
        `<button class="primary" onclick="o4ChanNew()">新增渠道</button>`)
      + batchBar('chan', [['enable', '批量启用'], ['disable', '批量停用']])
      + tbl(['', '渠道', '类型', '配置', 'n:成功率', 'n:今日发送', '状态', '操作'], items.map(r => `<tr>
          <td>${selBox('chan', r.id || r.name)}</td>
          <td><b>${esc(pick(r, ['name', 'label']))}</b></td>
          <td>${esc((CHAN_TYPES.find(([v]) => v === pick(r, ['type', 'kind'], '')) || [null, pick(r, ['type', 'kind'])])[1])}</td>
          <td><span class="o4-cell" style="font-size:12px;">${esc(maskUrl(pick(r, ['url', 'webhook_url', 'endpoint'], '')))}</span></td>
          <td class="n">${pick(r, ['success_rate', 'rate'], null) == null ? '-' : num(pick(r, ['success_rate', 'rate'])).toFixed(1) + '%'}</td>
          <td class="n">${esc(pick(r, ['sent_today', 'today_sent', 'sent'], '-'))}</td>
          <td>${r.status && !['active', 'disabled'].includes(String(r.status)) ? tag(r.status) : boolTag(isOn(r))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4ChanTest('${esc(String(r.id||r.name))}')">测试</button>
            <button class="tbtn" onclick="o4ChanToggle('${esc(String(r.id||r.name))}',${isOn(r) ? 0 : 1})">${isOn(r) ? '停用' : '启用'}</button>
            <button class="tbtn" onclick="o4ChanEdit('${esc(String(r.id||r.name))}')">编辑</button>
            <button class="tbtn danger" onclick="o4ChanDel('${esc(String(r.id||r.name))}')">删除</button>
          </div></td></tr>`).join(''), '暂无通知渠道，点「新增渠道」添加')
      + pager(st, totalOf(d, items), 'chan');
  });

  /* ===== 12. 配置对比（系统设置） ===== */
  S.cfg = { page: 1, status: '', kw: '' };
  const SENSITIVE_KEY = /secret|password|passwd|token|api[_-]?key|private|credential/i;
  const cfgVal = (key, v) => {
    if (v == null || v === '') return '（空）';
    if (SENSITIVE_KEY.test(String(key))) return '••••••（敏感配置不展示）';
    return typeof v === 'object' ? pretty(v) : String(v);
  };
  window.o4CfgDetail = i => {
    const r = (window.__o4Cfg || [])[i];
    if (!r) return;
    const key = pick(r, ['key', 'config_key', 'name'], '');
    openSheet(`<h3>配置变更对比</h3>
      <div class="o4-desc">${tval(pick(r, ['created_at', 'changed_at'], ''))} · ${esc(pick(r, ['admin_name', 'admin_account', 'operator'], '-'))}</div>
      <div class="o4-field"><label>配置项</label><div class="o4-cell" style="font-size:13px;"><b>${esc(key)}</b>${pick(r, ['label', 'description'], '') ? ' · ' + esc(pick(r, ['label', 'description'])) : ''}</div></div>
      <div class="o4-field"><label>变更前</label><pre class="o4-pre">${esc(cfgVal(key, pick(r, ['old_value', 'before', 'from'], null)))}</pre></div>
      <div class="o4-field"><label>变更后</label><pre class="o4-pre">${esc(cfgVal(key, pick(r, ['new_value', 'after', 'to'], null)))}</pre></div>
      <div class="row" style="margin-top:16px;"><button class="primary" style="flex:1" onclick="o4CloseSheet()">关闭</button></div>`);
  };
  window.o4CfgRollback = id => confirmAct('回滚这条配置变更？将恢复为变更前的值并即时生效。',
    () => api('/config-changes/' + id + '/rollback', { method: 'POST', body: {} }), '配置已回滚', RENDER.cfg, true);
  const tabConfigDiff = page('cfg', '配置对比', '站点配置每次变更的前后对比，可一键回滚；敏感配置值不展示', async () => {
    const st = S.cfg;
    const d = await api('/config-changes' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'changes');
    window.__o4Cfg = items;
    return cards(d, [
      [['total', 'total_count', '__len'], '变更记录'], [['today', 'today_count'], '今日变更'],
      [['rolled_back', 'rollback_count'], '已回滚'], [['keys', 'key_count'], '涉及配置项'],
    ], items)
      + filterBar('cfg', st, [['', '全部状态'], ['done', '已生效'], ['rolled_back', '已回滚']],
        `<button onclick="o4Export('/config-changes/export')">导出</button>`)
      + tbl(['时间', '配置项', '变更前 → 变更后', '操作人', '状态', '操作'], items.map((r, i) => {
          const key = pick(r, ['key', 'config_key', 'name'], '');
          const short = v => { const s = cfgVal(key, v); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
          return `<tr>
          <td style="white-space:nowrap;">${tval(pick(r, ['created_at', 'changed_at'], ''))}</td>
          <td><span class="o4-cell"><b>${esc(key)}</b>${pick(r, ['label', 'description'], '') ? '<br><span style="color:var(--sub);font-size:12px;">' + esc(pick(r, ['label', 'description'])) + '</span>' : ''}</span></td>
          <td><span class="o4-cell" style="font-size:12px;">${esc(short(pick(r, ['old_value', 'before', 'from'], null)))} → <b>${esc(short(pick(r, ['new_value', 'after', 'to'], null)))}</b></span></td>
          <td>${esc(pick(r, ['admin_name', 'admin_account', 'operator']))}</td>
          <td>${r.status ? tag(r.status) : (r.rolled_back ? tag('rolled_back') : tag('done'))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4CfgDetail(${i})">对比详情</button>
            ${r.status !== 'rolled_back' && !r.rolled_back ? `<button class="tbtn danger" onclick="o4CfgRollback(${r.id})">回滚</button>` : ''}
          </div></td></tr>`;
        }).join(''), '暂无配置变更记录')
      + pager(st, totalOf(d, items), 'cfg');
  });

  /* ===== 13. 健康探针（系统设置）=====
     (v1.14 对齐后端) GET /ops4/health -> {status,overall,items:[{name,label,
     status:ok|warn|down|na,detail,checked_at,latency_ms?...}],checked_at}。
     计数一律按 items 实算（na 不计入异常/正常分母），不再读不存在的
     total/ok/down 字段导致显示 0；server 等组件告警原因直接展示 detail。
     立即检测 = 重新 GET（后端每次请求真实探测）；探针设置接口后端未补齐时
     保存会给人话提示，不假装成功。 */
  S.health = { page: 1, status: '', kw: '' };
  window.o4HealthCheck = () => { toast('正在重新探测…'); RENDER.health(); };
  window.o4HealthSettings = () => {
    const s = window.__o4HealthSettings || {};
    formSheet('健康探针设置', '定时探测与异常告警已接通：按间隔真探测，连续失败达阈值自动告警落库。', [
      { k: 'enabled', label: '启用定时探测', type: 'checkbox', value: s.enabled == null ? true : !!s.enabled },
      { k: 'interval_sec', label: '探测间隔（秒）', type: 'number', value: pick(s, ['interval_sec', 'interval'], 60) },
      { k: 'timeout_ms', label: '单项超时（毫秒）', type: 'number', value: pick(s, ['timeout_ms'], 3000) },
      { k: 'alert_enabled', label: '异常自动告警', type: 'checkbox', value: s.alert_enabled == null ? true : !!s.alert_enabled },
      { k: 'fail_threshold', label: '连续失败告警阈值（次）', type: 'number', value: pick(s, ['fail_threshold'], 3) },
    ], '保存设置', async v => {
      try {
        await api('/health/settings', { method: 'POST', body: v });
        toast('探针设置已保存', 'ok'); RENDER.health(); return true;
      } catch (e) {
        aAlert(/404|not found|cannot/i.test(e.message || '')
          ? '探针设置接口还没有上线（服务端未部署新版），本次设置未保存；当前探针仍按服务端默认运行，点「立即检测」可手动探测。'
          : e.message);
        return false;
      }
    });
  };
  const healthHuman1295 = v => String(v == null ? '-' : v)
    .replace(/not_applicable[：:]?/g, '本站不适用：').replace(/Redis/g, '缓存服务')
    .replace(/uptime\s*(\d+)s/g, '已连续运行 $1 秒').replace(/RSS/g, '进程实际占用内存')
    .replace(/heap/g, '程序内存').replace(/OOM/g, '内存耗尽').replace(/uploads/g, '上传文件目录')
    .replace(/SQLite/g, '本站数据库').replace(/face-svc/g, '人脸识别服务').replace(/VAPID/g, '浏览器离线推送密钥')
    .replace(/push_records/g, '离线推送记录').replace(/notice/g, '站内通知').replace(/近24h/g, '最近24小时');
  const tabHealthProbe = page('health', '服务健康检查', '用中文说明数据库、文件存储、推送和人脸服务是否正常；不适用的项目会明确写清不是故障', async () => {
    const d = await api('/health?_t=' + Date.now());
    const items = arr(d, 'components', 'probes', 'checks', 'services');
    window.__o4HealthSettings = sub(d, 'settings', 'config');
    const norm = r => String(pick(r, ['status'], r.ok ? 'ok' : 'down')).toLowerCase();
    const counted = items.filter(r => norm(r) !== 'na');
    const okCount = counted.filter(r => ['ok', 'healthy', 'up', 'success'].includes(norm(r))).length;
    const warnCount = counted.filter(r => ['warn', 'warning', 'degraded'].includes(norm(r))).length;
    const downCount = counted.filter(r => ['down', 'error', 'critical', 'unhealthy'].includes(norm(r))).length;
    const naCount = items.length - counted.length;
    const lats = items.map(r => pick(r, ['latency_ms', 'ms', 'duration_ms'], null)).filter(v => v != null).map(num);
    const avgLat = lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : null;
    const overall = pick(d, ['status', 'overall', 'health'], downCount ? 'down' : warnCount ? 'warn' : 'ok');
    const alerts = counted.filter(r => ['warn', 'warning', 'degraded', 'down', 'error', 'critical'].includes(norm(r)));
    return `<div class="o4-grid">`
      + stat(counted.length + (naCount ? '（另 ' + naCount + ' 项不适用）' : ''), '探测组件')
      + stat(okCount, '正常组件') + stat(warnCount, '告警组件') + stat(downCount, '异常组件')
      + stat(avgLat == null ? '—' : avgLat + 'ms', '平均延迟（有延迟数据的组件）') + `</div>`
      + `<div class="o4-filters">
          <span>整体状态 ${tag(overall)}</span>
          <span style="color:var(--sub);font-size:12px;">正常 ${okCount} / ${counted.length} 个组件 · 最近检测 ${tval(pick(d, ['checked_at', 'last_check_at', 'updated_at'], ''))}</span>
          <span style="flex:1"></span>
          <button class="primary" onclick="o4HealthCheck()">立即检测</button>
          <button onclick="o4HealthSettings()">探针设置</button>
          <button onclick="o4Reload()">刷新</button>
        </div>`
      + (alerts.length ? `<div class="o4-err" style="color:var(--text);"><b>告警原因</b>` + alerts.map(r =>
          `<div style="margin-top:6px;">${tag(norm(r))} <b>${esc(pick(r, ['label', 'name', 'component']))}</b>：${esc(healthHuman1295(pick(r, ['detail', 'message', 'error', 'info', 'reason'], '后端未给出原因')))}</div>`).join('') + `</div>` : '')
      + tbl(['组件', '状态', 'n:延迟', '详情 / 告警原因', '最近检测'], items.map(r => `<tr>
          <td><span class="o4-cell"><b>${esc(pick(r, ['label', 'name', 'component']))}</b></span></td>
          <td>${tag(norm(r))}</td>
          <td class="n">${pick(r, ['latency_ms', 'ms', 'duration_ms'], null) == null ? '-' : num(pick(r, ['latency_ms', 'ms', 'duration_ms'])) + 'ms'}</td>
          <td><span class="o4-cell" style="font-size:12px;">${esc(healthHuman1295(pick(r, ['detail', 'message', 'error', 'info', 'reason'], '-')))}</span></td>
          <td style="white-space:nowrap;">${tval(pick(r, ['checked_at', 'last_check_at', 'updated_at'], ''))}</td></tr>`).join(''),
        '暂无探针数据，点「立即检测」执行一次探测');
  });

  /* ===== 14. 自动化编排（系统设置） ===== */
  S.auto = { page: 1, status: '', kw: '' };
  const AUTO_TRIGGERS = [['schedule', '定时触发'], ['event', '事件触发'], ['threshold', '阈值触发'], ['manual', '手动触发']];
  const AUTO_ACTIONS = [['notify', '发送通知'], ['announce', '发布公告'], ['restrict', '限制用户'], ['archive', '归档日志'], ['backup', '执行备份'], ['custom', '自定义动作']];
  const autoForm = r => {
    const edit = !!r;
    r = r || {};
    formSheet(edit ? '编辑自动化规则' : '新建自动化规则', '触发条件与动作参数以文本填写，格式以后端约定为准。', [
      { k: 'name', label: '规则名称', value: pick(r, ['name', 'title'], '') },
      { k: 'trigger_type', label: '触发方式', type: 'select', value: pick(r, ['trigger_type', 'trigger'], 'schedule'), options: AUTO_TRIGGERS },
      { k: 'condition', label: '触发条件', type: 'textarea', value: typeof r.condition === 'object' ? pretty(r.condition) : pick(r, ['condition', 'cron', 'schedule'], ''),
        placeholder: '定时填 cron 或时间；阈值填如 overdue_count>10' },
      { k: 'action_type', label: '执行动作', type: 'select', value: pick(r, ['action_type', 'action'], 'notify'), options: AUTO_ACTIONS },
      { k: 'action_params', label: '动作参数', type: 'textarea',
        value: typeof r.action_params === 'object' ? pretty(r.action_params) : pick(r, ['action_params', 'params'], ''),
        placeholder: '如通知标题/内容、公告文案等' },
      { k: 'enabled', label: '启用规则', type: 'checkbox', value: edit ? isOn(r) : true },
    ], edit ? '保存修改' : '创建规则', async v => {
      if (!v.name) { toast('先填规则名称', 'warn'); return false; }
      const body = { ...v, trigger: v.trigger_type, action: v.action_type };
      const r2 = await act(() => edit
        ? api('/automation/' + r.id, { method: 'PUT', body })
        : api('/automation', { method: 'POST', body }), edit ? '已保存' : '规则已创建', RENDER.auto);
      return r2 !== undefined;
    });
  };
  window.o4AutoNew = () => autoForm(null);
  window.o4AutoEdit = id => autoForm((window.__o4Auto || []).find(x => String(x.id) === String(id)));
  window.o4AutoToggle = (id, on) => act(() => api('/automation/' + id + '/toggle', { method: 'POST', body: { enabled: !!on } }),
    on ? '规则已启用' : '规则已停用', RENDER.auto);
  window.o4AutoRun = id => confirmAct('立即执行这条自动化规则一次？',
    () => api('/automation/' + id + '/run', { method: 'POST', body: {} }), '已执行', RENDER.auto);
  window.o4AutoDel = id => confirmAct('删除这条自动化规则？',
    () => api('/automation/' + id, { method: 'DELETE' }), '规则已删除', RENDER.auto, true);
  BATCH.auto = (ids, action) => {
    const label = action === 'enable' ? '批量启用' : '批量停用';
    confirmAct(label + '所选 ' + ids.length + ' 条规则？',
      () => api('/automation/batch', { method: 'POST', body: { ids, action } }), label + '完成', RENDER.auto);
  };
  const tabAutoRules = page('auto', '自动化编排', '定时/事件/阈值触发的自动通知、公告、限制、归档与备份规则', async () => {
    const st = S.auto;
    const d = await api('/automation' + qs({ page: st.page, size: SIZE, status: st.status, keyword: st.kw }));
    const items = arr(d, 'rules');
    window.__o4Auto = items;
    const labelOf = (opts, v) => (opts.find(([x]) => x === v) || [null, v || '-'])[1];
    return cards(d, [
      [['total', 'total_count', '__len'], '规则总数'], [['active', 'enabled_count'], '启用中'],
      [['runs_today', 'today_runs'], '今日执行'], [['failed_today', 'today_failed'], '今日失败'],
    ], items)
      + filterBar('auto', st, [['', '全部状态'], ['active', '启用中'], ['disabled', '已停用']],
        `<button class="primary" onclick="o4AutoNew()">新建规则</button>
         <button onclick="o4Export('/automation/export')">导出</button>`)
      + batchBar('auto', [['enable', '批量启用'], ['disable', '批量停用']])
      + tbl(['', '规则', '触发', '动作', 'n:执行次数', '最近执行', '状态', '操作'], items.map(r => `<tr>
          <td>${selBox('auto', r.id)}</td>
          <td><span class="o4-cell"><b>${esc(pick(r, ['name', 'title']))}</b>${pick(r, ['condition', 'cron'], '') && typeof r.condition !== 'object'
            ? '<br><span style="color:var(--sub);font-size:12px;">' + esc(String(pick(r, ['condition', 'cron'])).slice(0, 50)) + '</span>' : ''}</span></td>
          <td>${esc(labelOf(AUTO_TRIGGERS, pick(r, ['trigger_type', 'trigger'], '')))}</td>
          <td>${esc(labelOf(AUTO_ACTIONS, pick(r, ['action_type', 'action'], '')))}</td>
          <td class="n">${esc(pick(r, ['run_count', 'runs', 'exec_count'], 0))}</td>
          <td style="white-space:nowrap;">${tval(pick(r, ['last_run_at', 'last_executed_at'], ''))}${pick(r, ['last_result', 'last_status'], '') ? '<br>' + tag(r.last_result || r.last_status) : ''}</td>
          <td>${boolTag(isOn(r))}</td>
          <td><div class="ops">
            <button class="tbtn" onclick="o4AutoRun(${r.id})">立即执行</button>
            <button class="tbtn" onclick="o4AutoToggle(${r.id},${isOn(r) ? 0 : 1})">${isOn(r) ? '停用' : '启用'}</button>
            <button class="tbtn" onclick="o4AutoEdit(${r.id})">编辑</button>
            <button class="tbtn danger" onclick="o4AutoDel(${r.id})">删除</button>
          </div></td></tr>`).join(''), '暂无自动化规则，点「新建规则」创建')
      + pager(st, totalOf(d, items), 'auto');
  });

  /* ---------- 注册：window.tabOps4* + switchTab 拦截（照 aichat37 先例） ---------- */
  const PAGES = {
    activityCenter: ['运营', '活动运营中心', tabActivityCenter],
    couponCenter: ['运营', '优惠券奖励包', tabCouponCenter],
    loanRisk: ['运营', '贷款风控', tabLoanRisk],
    stockControl: ['运营', '股票管控台', tabStockControl],
    lotteryAdmin: ['运营', '彩票开奖', tabLotteryAdmin],
    riskOps: ['安全', '操作回放', tabRiskOps],
    ipRisk: ['安全', 'IP风控', tabIpRisk],
    keyManage: ['安全', '密钥管理', tabKeyManage],
    privacyMask: ['安全', '隐私脱敏', tabPrivacyMask],
    logArchive: ['安全', '日志归档', tabLogArchive],
    channelManage: ['系统', '通知渠道', tabChannelManage],
    configDiff: ['系统', '配置对比', tabConfigDiff],
    healthProbe: ['系统', '健康探针', tabHealthProbe],
    autoRules: ['系统', '自动化编排', tabAutoRules],
  };
  window.tabOps4ActivityCenter = tabActivityCenter;
  window.tabOps4CouponCenter = tabCouponCenter;
  window.tabOps4LoanRisk = tabLoanRisk;
  window.tabOps4StockControl = tabStockControl;
  window.tabOps4LotteryAdmin = tabLotteryAdmin;
  window.tabOps4RiskOps = tabRiskOps;
  window.tabOps4IpRisk = tabIpRisk;
  window.tabOps4KeyManage = tabKeyManage;
  window.tabOps4PrivacyMask = tabPrivacyMask;
  window.tabOps4LogArchive = tabLogArchive;
  window.tabOps4ChannelManage = tabChannelManage;
  window.tabOps4ConfigDiff = tabConfigDiff;
  window.tabOps4HealthProbe = tabHealthProbe;
  window.tabOps4AutoRules = tabAutoRules;
  const rawSwitch = window.switchTab;
  if (typeof rawSwitch === 'function' && !window.__o4Wrapped) {
    window.__o4Wrapped = true;
    window.switchTab = function (tab) {
      const p = PAGES[tab];
      if (!p) return rawSwitch(tab);
      /* (Bug5) 本层是最外层包装，曾绕过 aichat37 的菜单守卫：补齐同一口径——
         站长恒放行；普通管理员不在服务端可见清单内则给权限不足页（写清缺什么、去哪开通）。 */
      const owner = window.isOwnerAdmin && window.isOwnerAdmin();
      if (!owner && Array.isArray(window.__myMenus37) && !window.__myMenus37.includes(tab)) {
        document.querySelectorAll('.side button[data-tab]').forEach(x =>
          x.classList.toggle('active', x.dataset.tab === tab));
        if (window.deniedPage37) return window.deniedPage37(tab);
      }
      document.querySelectorAll('.side button[data-tab]').forEach(b =>
        b.classList.toggle('active', b.dataset.tab === tab));
      const c = $('crumb');
      if (c) c.innerHTML = `<span class="cg">${esc(p[0])}</span> <span class="cg">/</span> <b>${esc(p[1])}</b>`;
      window.scrollTo(0, 0);
      const r = p[2]();
      if (r && r.catch) r.catch(e => { $('tabContent').innerHTML = head(p[1], '') + errHtml(e); });
      return r;
    };
  }
})();
