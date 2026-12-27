/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (38·B) AI 大模型管理页顶部「角色槽位」：文本 / 视觉（看图） / 视频 / 后台管理 四个角色各自独立配置。
 * 每槽：选配置行 + 该角色模型名 + Key（留空不改）+ 设为该角色启用 + 连通性测试 + 故障转移链查看/调整。
 * 保存走既有多配置接口（update + default），保存后回读 slots 校验掩码并当场显示——Key 不丢（38·A 口径）。
 * 路由：前台 AI 走文本+视觉链；视频任务走视频链（未配回退视觉链）；管理员AI 走后台管理链（未配回退文本链）。 */
(function () {
  'use strict';
  const $c = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROLES = [
    { kind: 'text', name: '文本模型', desc: '前台 AI 好友 / 管家 / 客服 / 创作工具', field: 'text_model' },
    { kind: 'vision', name: '视觉（看图）模型', desc: '识图、图片审核、看图对话', field: 'vision_model' },
    { kind: 'video', name: '视频模型', desc: '视频内容复核、快刷视频总结；未配置时自动回退视觉链并标注', field: 'video_model' },
    { kind: 'admin', name: '后台管理模型', desc: '管理员AI 的最终管理模型；未配置时自动回退文本链并标注', field: 'admin_model' },
  ];
  let rowsCache = [];

  function slotCard(role, slot, rows) {
    const selId = slot && slot.config_id ? slot.config_id : (rows[0] && rows[0].id);
    const selRow = rows.find(r => r.id === Number(selId)) || rows[0] || {};
    const fb = slot && slot.fallback_from ? `<span class="ai38-badge warn">未单独配置，当前回退${slot.used_role === 'vision' ? '视觉' : '文本'}链</span>` : `<span class="ai38-badge">已启用</span>`;
    const chainTxt = slot && slot.chain && slot.chain.length ? slot.chain.map(c => esc(c.name)).join(' → ') : '（无可用配置）';
    return `<div class="ai38-slot" data-slot38="${role.kind}">
      <div style="display:flex; align-items:center; gap:8px;"><h4>${role.name}</h4>${fb}</div>
      <div class="b-meta">${role.desc}</div>
      <div class="b-meta" style="margin-top:4px;">当前生效：${esc(slot ? slot.effective_config : '-')}｜模型 ${esc(slot ? slot.effective_model : '-')}</div>
      <label>配置（服务商 / 接口 / Key 所在行）</label>
      <select data-s38-cfg>${rows.map(r => `<option value="${r.id}" ${r.id === Number(selId) ? 'selected' : ''}>${esc(r.name || ('配置#' + r.id))}${r.key_set ? '' : '（无 Key）'}</option>`).join('')}</select>
      <label>该角色模型名</label>
      <input data-s38-model value="${esc(selRow[role.field] || '')}" placeholder="如 glm-4.7-flash">
      <label>API Key（留空 = 不改动；当前：${selRow.key_set ? esc(selRow.key_mask) : '未配置'}）</label>
      <input data-s38-key type="password" autocomplete="off" placeholder="${selRow.key_set ? '已配置 ' + esc(selRow.key_mask) + '，留空不改' : '填入 API Key'}">
      <label>故障转移链（${role.name}）</label>
      <div class="b-meta" data-s38-chain>${chainTxt}</div>
      <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
        <button class="primary small" data-s38-save>保存此槽</button>
        <button class="ghost small" data-s38-test>连通性测试</button>
        <button class="ghost small" data-s38-chain-top>所选配置置于链首</button>
      </div>
      <div class="b-meta" data-s38-msg style="margin-top:6px;"></div>
    </div>`;
  }

  async function renderSlots38() {
    const host = $c('aiSlots38'); if (!host) return;
    try {
      const [cfgR, rowsR] = await Promise.all([afetch('/admin/api/ai34/config'), afetch('/admin/api/ai34/model-configs')]);
      rowsCache = (rowsR && rowsR.rows) || [];
      const slots = (cfgR && cfgR.slots) || {};
      /* (38·F/C·补) 限流状态提示位：最近一次 429 的时间/命中配置/角色，无则显示无记录 */
      const rl = cfgR && cfgR.rate_limit_status;
      const rlHtml = rl ? `<div style="margin:0 0 10px; padding:8px 10px; border:1px solid #f0c36d; background:#fff8e6; border-radius:10px; font-size:12.5px; color:#7a5b00;">⚠ 最近一次上游限流：${esc(new Date(rl.at).toLocaleString())}，命中配置「${esc(rl.config_name || '—')}」（角色 ${esc(rl.role || '—')}，状态 ${esc(String(rl.status || 429))}）。glm-4.7-flash 为永久免费模型，不走 token 额度——429 大概率是免费层限流（第三方实测并发≈1、约 1 req/s，非官方口径），请稍后再试，或为该角色再配一个模型分担。</div>`
        : `<div style="margin:0 0 10px; font-size:12.5px; color:#5a6b7c;">当前无上游限流记录（最近一次 429 会显示在这里，含时间与命中配置）。</div>`;
      host.innerHTML = `<div style="margin:2px 0 10px;"><b style="font-size:15px;">模型角色槽位</b> <span class="b-meta">前台用文本+视觉，后台管理员AI 用后台管理模型；每槽独立配置、独立故障转移链。Key 留空保存不会丢失（保存后回读掩码校验）。</span></div>${rlHtml}
        <div class="ai38-slots">${ROLES.map(r => slotCard(r, slots[r.kind], rowsCache)).join('')}</div>`;
      host.querySelectorAll('[data-slot38]').forEach(card => wireSlot38(card));
    } catch (e) { host.innerHTML = '<div class="b-meta">角色槽位加载失败：' + esc(e.message) + '</div>'; }
  }

  function wireSlot38(card) {
    const kind = card.dataset.slot38;
    const role = ROLES.find(r => r.kind === kind);
    const msg = t => { const m = card.querySelector('[data-s38-msg]'); if (m) m.textContent = t; };
    const cfgSel = card.querySelector('[data-s38-cfg]');
    cfgSel.onchange = () => {
      const row = rowsCache.find(r => r.id === Number(cfgSel.value));
      if (!row) return;
      card.querySelector('[data-s38-model]').value = row[role.field] || '';
      const keyInp = card.querySelector('[data-s38-key]');
      keyInp.placeholder = row.key_set ? '已配置 ' + row.key_mask + '，留空不改' : '填入 API Key';
    };
    card.querySelector('[data-s38-save]').onclick = async () => {
      const id = Number(cfgSel.value);
      const model = card.querySelector('[data-s38-model]').value.trim();
      const key = card.querySelector('[data-s38-key]').value.trim();
      const body = {}; body[role.field] = model;
      if (key) body.api_key = key;
      msg('保存中…');
      try {
        await afetch('/admin/api/ai34/model-configs/' + id + '/update', { method: 'POST', body });
        const cfgR = await afetch('/admin/api/ai34/config');
        const cur = cfgR && cfgR.slots && cfgR.slots[kind];
        if (!cur || Number(cur.config_id) !== id) await afetch('/admin/api/ai34/model-configs/' + id + '/default', { method: 'POST', body: { kind } });
        /* 保存后回读校验：slots 里的掩码即服务端事实源 */
        const after = await afetch('/admin/api/ai34/config');
        const s2 = after && after.slots && after.slots[kind];
        msg('已保存 ✓ 生效配置：' + (s2 ? s2.effective_config : '-') + '｜模型 ' + (s2 ? s2.effective_model : '-') + '｜Key ' + (s2 && s2.key_set ? '在位 ' + s2.key_mask : '未配置'));
        toast('「' + role.name + '」槽位已保存');
        renderSlots38();
      } catch (e) { msg('保存失败：' + e.message); }
    };
    card.querySelector('[data-s38-test]').onclick = async () => {
      const id = Number(cfgSel.value);
      msg('测试中…');
      try {
        const r = await afetch('/admin/api/ai34/model-configs/' + id + '/test', { method: 'POST', body: { kind } });
        msg(r.ok ? `连通成功（${r.ms}ms，模型 ${r.model}）` : '连通失败：' + r.msg + (r.ms ? `（${r.ms}ms）` : ''));
      } catch (e) { msg('测试失败：' + e.message); }
    };
    card.querySelector('[data-s38-chain-top]').onclick = async () => {
      const id = Number(cfgSel.value);
      try {
        const cfgR = await afetch('/admin/api/ai34/config');
        const cur = (cfgR && cfgR['chain_' + kind]) || [];
        const ids = [id, ...cur.map(c => c.id).filter(x => x !== id)];
        await afetch('/admin/api/ai34/model-configs/order', { method: 'POST', body: { kind, ids } });
        msg('已置于链首');
        renderSlots38();
      } catch (e) { msg('调整链失败：' + e.message); }
    };
  }

  /* 包裹 tabAiModel34：原页渲染完成后在顶部（wrap 之前）插入槽位区——打开页面第一眼可见 */
  const raw = window.tabAiModel34;
  if (typeof raw === 'function') {
    window.tabAiModel34 = async function () {
      await raw();
      const c = $c('tabContent'); if (!c) return;
      if (!$c('aiSlots38')) {
        const div = document.createElement('div');
        div.id = 'aiSlots38';
        div.innerHTML = '<div class="b-meta">加载角色槽位…</div>';
        const anchor = c.querySelector('.ai34-wrap') || c.firstElementChild;
        if (anchor) c.insertBefore(div, anchor); else c.appendChild(div);
      }
      renderSlots38();
    };
  }
})();
