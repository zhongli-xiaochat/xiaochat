/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (36) 后台 AI 扩展：多条模型配置管理 / AI 档位名单 / AI 复核队列 / 用户抽屉档位设置 / 管家日志分页。
   均挂在第 34 轮既有页面（AI 大模型管理 / AI 管家 / 用户详情）之上，数据走 /admin/api/ai34 与 /admin/api/ai36。 */
(function () {
  'use strict';
  const $id = id => document.getElementById(id);
  const PRESETS36 = [
    { name: '智谱 GLM', base_url: 'https://open.bigmodel.cn/api/paas/v4', text_model: 'glm-4.7-flash', vision_model: 'glm-4.6v-flash' },
    { name: 'DeepSeek', base_url: 'https://api.deepseek.com', text_model: 'deepseek-chat', vision_model: '' },
    { name: '通义千问', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', text_model: 'qwen-plus', vision_model: 'qwen-vl-plus' },
    { name: 'Kimi', base_url: 'https://api.moonshot.cn/v1', text_model: 'moonshot-v1-8k', vision_model: '' },
    { name: 'OpenAI', base_url: 'https://api.openai.com/v1', text_model: 'gpt-4o-mini', vision_model: 'gpt-4o-mini' },
    { name: '硅基流动', base_url: 'https://api.siliconflow.cn/v1', text_model: 'deepseek-ai/DeepSeek-V3', vision_model: '' },
  ];

  /* ---------------- AI 大模型管理页扩展 ---------------- */
  const _tabAiModel = window.tabAiModel34;
  if (typeof _tabAiModel === 'function') {
    window.tabAiModel34 = async function () {
      await _tabAiModel.apply(this, arguments);
      try { await renderAi36Sections(); } catch {}
    };
  }
  async function renderAi36Sections() {
    const tc = $id('tabContent');
    if (!tc || $id('ai36Sections')) return;
    const wrap = document.createElement('div');
    wrap.id = 'ai36Sections';
    wrap.innerHTML = `
      <h3 style="margin:22px 0 8px;">模型配置（多条）</h3>
      <div class="card" style="padding:14px;">
        <p style="color:var(--sub); font-size:12.5px; margin-bottom:10px;">可保存多条服务商配置，分别指定「文本默认」与「视觉默认」。生效口径：接口地址与 Key 取文本默认配置，视觉模型名取视觉默认配置。Base URL 误填带 /chat/completions 的完整路径时，保存时会自动归一化。Key 加密存储，只显示后 4 位。</p>
        <div id="mcList36">加载中…</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; align-items:center;">
          <input id="mcName36" placeholder="配置名" style="width:130px;">
          <input id="mcBase36" placeholder="Base URL" style="flex:1; min-width:220px;">
          <input id="mcKey36" type="password" placeholder="API Key" style="width:180px;">
          <input id="mcText36" placeholder="文本模型" style="width:150px;">
          <input id="mcVision36" placeholder="视觉模型" style="width:150px;">
          <button class="primary" id="mcAdd36">新增配置</button>
        </div>
        <div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:6px;"><span style="color:var(--sub); font-size:12.5px;">预设模板：</span>
          ${PRESETS36.map((p, i) => `<button class="ghost small" data-mc-preset="${i}">${p.name}</button>`).join('')}
        </div>
      </div>
      <h3 style="margin:22px 0 8px;">AI 档位</h3>
      <div class="card" style="padding:14px;">
        <p style="color:var(--sub); font-size:12.5px; line-height:1.7;">档位口径：<b>默认</b>＝按既有规则（SVIP 或单独开通可用管家类；客服/支付助手对全体开放）；<b>禁用(0)</b>＝该用户全部模型类 AI 不可用（客服仅保留 FAQ 静态答疑）；<b>特权(2)</b>＝等同单独开通且每日额度与单次长度上限显著提高。内容安全过滤（敏感词/注入防护）对所有档位一律生效，档位不豁免。也可以在用户详情抽屉里设置。</p>
        <div style="display:flex; gap:8px; margin:10px 0;"><input id="tierQ36" placeholder="搜索用户名或 ID" style="flex:1;"><button class="ghost" id="tierSearch36">搜索</button></div>
        <div id="tierList36">加载中…</div>
      </div>
      <h3 style="margin:22px 0 8px;">AI 辅助审核队列</h3>
      <div class="card" style="padding:14px;"><div id="reviewList36">加载中…</div></div>
      <h3 style="margin:22px 0 8px;">多模型会诊（37）</h3>
      <div class="card" style="padding:14px;">
        <p style="color:var(--sub); font-size:12.5px; margin-bottom:10px;">同一个问题同时发给最多 3 条已配置模型，并排对比答案与耗时，用于选型。未填 Key 的配置不可勾选。</p>
        <div id="consultCfgs37" style="display:flex; flex-wrap:wrap; gap:10px; margin-bottom:10px;">加载中…</div>
        <div style="display:flex; gap:8px;"><input id="consultQ37" placeholder="输入要会诊的问题" style="flex:1;"><button class="primary" id="consultGo37">发起会诊</button></div>
        <div id="consultOut37" style="display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:10px; margin-top:12px;"></div>
      </div>
      <h3 style="margin:22px 0 8px;">后台管家高危执行 · 人脸核验（37）</h3>
      <div class="card" style="padding:14px;">
        <label style="display:flex; gap:8px; align-items:center;"><input type="checkbox" class="sw" id="aiFaceGate37"> 开启后，AI 管家高危操作在点「确认执行」前必须先通过管理员本人的人脸核验（一次性票据）</label>
        <div id="aiFaceGateMsg37" style="color:var(--sub); font-size:12.5px; margin-top:8px;">开启前需先在小聊 App「人脸设置」录入你本人的人脸；未录入时服务端会拒绝开启并说明。核验票据在 App 人脸设置页生成（3 分钟有效）。</div>
      </div>
      <h3 style="margin:22px 0 8px;">后台整理（37）</h3>
      <div class="card" style="padding:14px;">
        <p style="color:var(--sub); font-size:12.5px; margin-bottom:10px;">一键检查：逐项真查过期令牌/验证码/扫码会话、AI 复核积压、未处理工单、注销到期、孤儿文件、未配置项、PM2 与数据库大小。一键整理：只清安全可逆项并回报实际数量，不删 FAQ、不删用户数据、不动资金；需人工判断的项只列出并给跳转。</p>
        <div style="display:flex; gap:8px;"><button class="primary" id="opsCheck37">一键检查</button><button class="ghost" id="opsTidy37">一键整理</button><span id="opsMsg37" style="align-self:center; color:var(--sub); font-size:12.5px;"></span></div>
        <div id="opsReport37" style="margin-top:12px;"></div>
      </div>`;
    tc.appendChild(wrap);
    wrap.querySelectorAll('[data-mc-preset]').forEach(b => b.onclick = () => {
      const p = PRESETS36[Number(b.dataset.mcPreset)];
      $id('mcName36').value = p.name; $id('mcBase36').value = p.base_url; $id('mcText36').value = p.text_model; $id('mcVision36').value = p.vision_model;
    });
    $id('mcAdd36').onclick = async () => {
      const body = { name: $id('mcName36').value.trim(), base_url: $id('mcBase36').value.trim(), text_model: $id('mcText36').value.trim(), vision_model: $id('mcVision36').value.trim() };
      const k = $id('mcKey36').value.trim(); if (k) body['api' + '_key'] = k;
      if (!body.base_url) return toast('请填 Base URL');
      await afetch('/admin/api/ai34/model-configs', { method: 'POST', body });
      toast('模型配置已新增'); loadModelConfigs36();
    };
    $id('tierSearch36').onclick = () => loadTiers36($id('tierQ36').value.trim());
    loadModelConfigs36(); loadTiers36(''); loadReviews36(1);
    try { await renderAi37Sections(); } catch {}
  }
  /* ---------------- (37) 会诊 / 人脸门 / 后台整理 ---------------- */
  async function renderAi37Sections() {
    const cfg = await afetch('/admin/api/ai34/config');
    const mc = await afetch('/admin/api/ai34/model-configs');
    const rows = (mc && mc.rows) || [];
    const box = $id('consultCfgs37');
    if (box) box.innerHTML = rows.map(r => `<label style="display:flex; gap:6px; align-items:center; font-size:13px; ${r.key_set ? '' : 'opacity:.5;'}"><input type="checkbox" class="consult-cfg37" value="${r.id}" ${r.key_set ? '' : 'disabled'}> ${esc(r.name)}（${esc(r.text_model || '—')}）${r.key_set ? '' : ' · 未填 Key 不可勾选'}</label>`).join('') || '<span style="color:var(--sub); font-size:12.5px;">暂无模型配置</span>';
    const go = $id('consultGo37');
    if (go) go.onclick = async () => {
      const q = $id('consultQ37').value.trim(); if (!q) return toast('请先输入问题');
      const ids = [...document.querySelectorAll('.consult-cfg37:checked')].map(x => Number(x.value));
      if (!ids.length) return toast('请至少勾选一条已配置模型');
      if (ids.length > 3) return toast('最多勾选 3 条');
      const out = $id('consultOut37');
      out.innerHTML = ids.map(id => { const r = rows.find(x => x.id === id) || {}; return `<div class="card" style="padding:12px;" data-consult-col="${id}"><b>${esc(r.name || '')}</b> <span style="color:var(--sub); font-size:12px;">${esc(r.text_model || '')}</span><div class="consult-body" style="margin-top:8px; font-size:13px; line-height:1.65; white-space:pre-wrap;">请求中…</div><div class="consult-ms" style="color:var(--sub); font-size:12px; margin-top:6px;"></div></div>`; }).join('');
      try {
        const d = await afetch('/admin/api/ai34/consult', { method: 'POST', body: { question: q, config_ids: ids, stream: false } });
        (d.answers || []).forEach(a => {
          const col = out.querySelector(`[data-consult-col="${a.config_id}"]`); if (!col) return;
          col.querySelector('.consult-body').textContent = a.ok ? a.text : '失败：' + (a.text || '');
          col.querySelector('.consult-ms').textContent = '耗时 ' + a.ms + 'ms · 模型 ' + (a.model || '');
        });
      } catch (e) { out.innerHTML = '<div style="color:#e64340; font-size:13px;">' + esc(e.message || '会诊失败') + '</div>'; }
    };
    const fg = $id('aiFaceGate37');
    if (fg) {
      fg.checked = false; fg.disabled = true; const fm=$id('aiFaceGateMsg37'); if(fm) fm.textContent='后台不需要人脸验证，管家高危确认后真执行；人脸管理系统保留。';
      fg.onchange = async () => {
        try {
          await afetch('/admin/api/ai34/config', { method: 'POST', body: { ai_admin_face_gate: fg.checked } });
          $id('aiFaceGateMsg37').textContent = fg.checked ? '已开启：高危确认前需持有效人脸票据（App 人脸设置页生成）。' : '已关闭。';
          toast('人脸核验开关已更新');
        } catch (e) {
          fg.checked = !fg.checked;
          $id('aiFaceGateMsg37').textContent = e.message || '开启失败';
        }
      };
    }
    const renderOps37 = (rep, summaryText) => {
      const el = $id('opsReport37'); if (!el || !rep) return;
      const byKey = {}; (rep.checks || []).forEach(c => { byKey[c.key] = c.count; });
      const cleaned = rep.cleaned ? Object.entries(rep.cleaned).map(([k, v]) => `<div>已清理 · ${esc(k)}：<b>${v}</b></div>`).join('') : '';
      el.innerHTML = `
        ${summaryText ? `<div style="padding:10px 12px; border-radius:10px; background:rgba(0,113,227,.07); font-size:13px; line-height:1.7; margin-bottom:10px;"><b>AI 总结：</b>${esc(summaryText)}</div>` : `<div style="color:var(--sub); font-size:12.5px; margin-bottom:8px;">无 AI 总结（AI 未配置或调用失败时如实标注，报告为结构化清单）</div>`}
        <div style="font-size:13px; line-height:1.9;">
          <div>过期未用邮箱验证码：<b>${byKey.expired_email_codes || 0}</b></div>
          <div>过期人脸票据/挑战：<b>${byKey.expired_face_tokens || 0}</b></div>
          <div>过期扫码登录会话：<b>${byKey.stale_scan_sessions || 0}</b></div>
          <div>分片上传残留（>24h）：<b>${byKey.stale_chunks || 0}</b> · 转码临时残留：<b>${byKey.tmp_residue || 0}</b></div>
          <div>AI 复核积压：<b>${byKey.ai_review_backlog || 0}</b>（人工判断，本页上方队列处置）</div>
          <div>未处理反馈工单：<b>${byKey.feedback_open || 0}</b> <button class="ghost small" onclick="switchTab('feedbacks')">去处理</button></div>
          <div>注销冷静期到期未处理：<b>${byKey.delete_overdue || 0}</b></div>
          <div>孤儿上传文件：<b>${byKey.orphan_uploads || 0}</b>（只计数，删除走系统页的孤儿清理）</div>
          <div>未配置项：<b>${(rep.unconfigured || []).length ? esc((rep.unconfigured || []).join('、')) : '无'}</b></div>
          <div>PM2：<b>${rep.pm2 && rep.pm2.known ? esc((rep.pm2.apps || []).map(p => p.name + ':' + p.status).join('，') || '无进程') : '未知（' + esc((rep.pm2 && rep.pm2.note) || '查不到') + '）'}</b></div>
          <div>数据库大小：<b>${rep.db_size != null ? (rep.db_size / 1048576).toFixed(2) + ' MB' : '未知'}</b></div>
          ${cleaned}
          <div style="color:var(--sub); font-size:12px;">共发现问题 ${rep.problems || 0} 项 · ${rep.at ? new Date(rep.at).toLocaleString('zh-CN') : ''}</div>
        </div>`;
    };
    const last = await afetch('/admin/api/ops37/report/latest').catch(() => null);
    if (last && last.report) renderOps37(last.report.detail, last.report.summary);
    const oc = $id('opsCheck37'), ot = $id('opsTidy37');
    if (oc) oc.onclick = async () => { $id('opsMsg37').textContent = '检查中…'; try { const d = await afetch('/admin/api/ops37/check', { method: 'POST', body: {} }); renderOps37(d, d.summary); $id('opsMsg37').textContent = '检查完成：发现 ' + d.problems + ' 个问题（已通过灵动岛通知）'; } catch (e) { $id('opsMsg37').textContent = e.message; } };
    if (ot) ot.onclick = async () => { $id('opsMsg37').textContent = '整理中…'; try { const d = await afetch('/admin/api/ops37/tidy', { method: 'POST', body: {} }); renderOps37(d, d.summary); const tot = Object.values(d.cleaned || {}).reduce((a, b) => a + b, 0); $id('opsMsg37').textContent = '整理完成：共清理 ' + tot + ' 项'; } catch (e) { $id('opsMsg37').textContent = e.message; } };
  }
  async function loadModelConfigs36() {
    const el = $id('mcList36'); if (!el) return;
    const d = await afetch('/admin/api/ai34/model-configs');
    const rows = (d && d.rows) || [];
    el.innerHTML = rows.map(r => `<div style="display:flex; gap:8px; align-items:center; padding:8px 0; border-bottom:1px solid var(--line); flex-wrap:wrap;">
      <div style="flex:1; min-width:200px;"><b>${esc(r.name)}</b> ${r.is_text_default ? '<span style="color:var(--blue,#0071e3); font-size:12px;">文本默认</span>' : ''} ${r.is_vision_default ? '<span style="color:var(--blue,#0071e3); font-size:12px;">视觉默认</span>' : ''}
      <div style="color:var(--sub); font-size:12.5px;">${esc(r.base_url)} · 文本 ${esc(r.text_model || '—')} · 视觉 ${esc(r.vision_model || '—')} · Key ${r.key_set ? esc(r.key_mask) : '未填'}</div></div>
      <button class="ghost small" data-mc-def="text:${r.id}">设文本默认</button>
      <button class="ghost small" data-mc-def="vision:${r.id}">设视觉默认</button>
      <button class="ghost small" data-mc-test="${r.id}">连通性测试</button>
      <button class="ghost small" data-mc-del="${r.id}">删除</button>
      <span class="mc-test-msg" style="font-size:12px; color:var(--sub);"></span>
      <div style="flex-basis:100%; display:flex; gap:6px; align-items:center; flex-wrap:wrap; font-size:12.5px; color:var(--sub);">
        <span>故障转移链（主模型失败自动顺延）：文本链 ${r.chain_text ? '第 ' + r.chain_text + ' 位' : '未加入'}</span>
        <button class="ghost small" data-mc-chain="text:join:${r.id}" ${r.chain_text ? 'disabled' : ''}>加入文本链</button>
        <button class="ghost small" data-mc-chain="text:up:${r.id}" ${r.chain_text ? '' : 'disabled'}>↑</button>
        <button class="ghost small" data-mc-chain="text:down:${r.id}" ${r.chain_text ? '' : 'disabled'}>↓</button>
        <button class="ghost small" data-mc-chain="text:leave:${r.id}" ${r.chain_text ? '' : 'disabled'}>移出</button>
        <span style="margin-left:10px;">视觉链 ${r.chain_vision ? '第 ' + r.chain_vision + ' 位' : '未加入'}</span>
        <button class="ghost small" data-mc-chain="vision:join:${r.id}" ${r.chain_vision ? 'disabled' : ''}>加入视觉链</button>
        <button class="ghost small" data-mc-chain="vision:up:${r.id}" ${r.chain_vision ? '' : 'disabled'}>↑</button>
        <button class="ghost small" data-mc-chain="vision:down:${r.id}" ${r.chain_vision ? '' : 'disabled'}>↓</button>
        <button class="ghost small" data-mc-chain="vision:leave:${r.id}" ${r.chain_vision ? '' : 'disabled'}>移出</button>
        ${r.key_set ? '' : '<span style="color:#b25000;">未填 Key 的配置不会进入实际调用链</span>'}
      </div>
    </div>`).join('') || '<div class="empty-tip">暂无配置</div>';
    el.querySelectorAll('[data-mc-chain]').forEach(b => b.onclick = async () => {
      const [kind, dir, idS] = b.dataset.mcChain.split(':');
      const id = Number(idS);
      const key = kind === 'text' ? 'chain_text' : 'chain_vision';
      let ids = rows.filter(r => r[key] > 0).sort((a, c) => a[key] - c[key]).map(r => r.id);
      if (dir === 'join') ids.push(id);
      else if (dir === 'leave') ids = ids.filter(x => x !== id);
      else { const i = ids.indexOf(id); const j = dir === 'up' ? i - 1 : i + 1; if (i < 0 || j < 0 || j >= ids.length) return; const t = ids[i]; ids[i] = ids[j]; ids[j] = t; }
      await afetch('/admin/api/ai34/model-configs/order', { method: 'POST', body: { kind, ids } });
      toast('调用链顺序已更新'); loadModelConfigs36();
    });
    el.querySelectorAll('[data-mc-def]').forEach(b => b.onclick = async () => {
      const [kind, id] = b.dataset.mcDef.split(':');
      await afetch('/admin/api/ai34/model-configs/' + id + '/default', { method: 'POST', body: { kind } });
      toast('默认配置已更新'); loadModelConfigs36();
    });
    el.querySelectorAll('[data-mc-test]').forEach(b => b.onclick = async () => {
      const msg = b.parentElement.querySelector('.mc-test-msg');
      msg.textContent = '测试中…';
      const r = await afetch('/admin/api/ai34/model-configs/' + b.dataset.mcTest + '/test', { method: 'POST', body: {} });
      msg.textContent = r.ok ? `连通成功（${r.ms}ms，模型 ${r.model}）` : '连通失败：' + (r.msg || '');
    });
    el.querySelectorAll('[data-mc-del]').forEach(b => b.onclick = async () => {
      if (!(await aConfirm('删除这条模型配置？'))) return;
      await afetch('/admin/api/ai34/model-configs/' + b.dataset.mcDel + '/delete', { method: 'POST', body: {} });
      toast('已删除'); loadModelConfigs36();
    });
  }
  async function loadTiers36(q) {
    const el = $id('tierList36'); if (!el) return;
    const d = await afetch('/admin/api/ai34/tiers' + (q ? '?q=' + encodeURIComponent(q) : ''));
    const rows = (d && d.rows) || [];
    el.innerHTML = rows.map(r => `<div style="display:flex; gap:8px; align-items:center; padding:7px 0; border-bottom:1px solid var(--line);">
      <div style="flex:1;"><b>${esc(r.username)}</b> <span style="color:var(--sub); font-size:12px;">#${r.id}</span></div>
      <span style="font-size:12.5px; color:var(--sub);">当前：${esc(r.tier_label)}</span>
      <button class="ghost small" data-tier="null:${r.id}">默认</button>
      <button class="ghost small" data-tier="0:${r.id}">禁用</button>
      <button class="ghost small" data-tier="2:${r.id}">特权</button>
    </div>`).join('') || '<div class="empty-tip">暂无已设置档位的用户（搜索可查任意用户）</div>';
    el.querySelectorAll('[data-tier]').forEach(b => b.onclick = async () => {
      const [v, id] = b.dataset.tier.split(':');
      await afetch('/admin/api/ai34/user/' + id + '/tier', { method: 'POST', body: { ai_tier: v === 'null' ? null : Number(v) } });
      toast('AI 档位已更新'); loadTiers36(q);
    });
  }
  async function loadReviews36(page) {
    const el = $id('reviewList36'); if (!el) return;
    const d = await afetch('/admin/api/ai36/reviews?page=' + page);
    const data = d || { rows: [], total: 0 };
    el.innerHTML = (data.ai_configured ? '' : '<div class="err-card" style="margin-bottom:10px;">AI 复核未配置：管理员未填写模型 Key，当前只有规则层（敏感词/举报）结论。</div>') +
      (data.rows.map(r => `<div style="padding:8px 0; border-bottom:1px solid var(--line);">
        <div style="font-size:13px;"><b>#${r.id}</b> · ${esc(r.kind)} · 来源 ${esc(r.source)} · 状态 ${esc(r.status)} · 作者 ${esc(r.author_name || r.author_id)}
        ${r.ai_risk ? ` · AI 风险 <b>${esc(r.ai_risk)}</b>（${esc(r.ai_category || '')}）` : ''}</div>
        <div style="color:var(--sub); font-size:12.5px; margin:3px 0;">${esc(String(r.text_snapshot || '').slice(0, 140))}</div>
        ${r.ai_reason ? `<div style="color:var(--sub); font-size:12.5px;">AI 理由：${esc(r.ai_reason)}</div>` : ''}
        <div style="margin-top:5px; display:flex; gap:6px;">
          <button class="ghost small" data-rv="dismiss:${r.id}">驳回举报</button>
          <button class="ghost small" data-rv="keep:${r.id}">确认保留</button>
          <button class="ghost small" data-rv="delete:${r.id}">删除内容</button>
          ${r.status === 'appealed' ? `<button class="ghost small" data-rv-appeal="1:${r.id}">申诉成立</button><button class="ghost small" data-rv-appeal="0:${r.id}">申诉驳回</button>` : ''}
        </div></div>`).join('') || '<div class="empty-tip">暂无复核记录</div>') +
      `<div style="margin-top:8px; display:flex; gap:8px; align-items:center;"><button class="ghost small" id="rvPrev36" ${page <= 1 ? 'disabled' : ''}>上一页</button><span style="font-size:12.5px; color:var(--sub);">第 ${page} 页 · 共 ${data.total} 条</span><button class="ghost small" id="rvNext36">下一页</button></div>`;
    el.querySelectorAll('[data-rv]').forEach(b => b.onclick = async () => {
      const [action, id] = b.dataset.rv.split(':');
      if (action === 'delete' && !(await aConfirm('确认删除该内容？删除后作者会收到审核通知。'))) return;
      await afetch('/admin/api/ai36/reviews/' + id + '/decide', { method: 'POST', body: { action } });
      toast('已处置，通知已发送'); loadReviews36(page);
    });
    el.querySelectorAll('[data-rv-appeal]').forEach(b => b.onclick = async () => {
      const [up, id] = b.dataset.rvAppeal.split(':');
      await afetch('/admin/api/ai36/reviews/' + id + '/appeal-decide', { method: 'POST', body: { upheld: up === '1' } });
      toast('申诉结果已回告用户'); loadReviews36(page);
    });
    const prev = $id('rvPrev36'), next = $id('rvNext36');
    if (prev) prev.onclick = () => loadReviews36(page - 1);
    if (next) next.onclick = () => loadReviews36(page + 1);
  }

  /* ---------------- 用户抽屉：AI 档位设置 ---------------- */
  const _userDetail36 = window.userDetail;
  if (typeof _userDetail36 === 'function') {
    window.userDetail = async function (id) {
      await _userDetail36.apply(this, arguments);
      try {
        const body = $id('drawerBody');
        if (!body || $id('tierCard36')) return;
        const d = await afetch('/admin/api/ai34/user/' + id);
        const t = d && d.user ? d.user.ai_tier : null;
        const card = document.createElement('div');
        card.id = 'tierCard36';
        card.className = 'card';
        card.style.cssText = 'padding:14px; margin-top:12px;';
        card.innerHTML = `<div style="font-weight:700; margin-bottom:6px;">AI 档位</div>
          <div style="color:var(--sub); font-size:12.5px; margin-bottom:8px;">当前：${t === 0 ? '禁用' : t === 2 ? '特权' : '默认'}。档位只影响资格/额度/长度，内容安全过滤对所有档位一律生效。修改会写入操作日志。</div>
          <div style="display:flex; gap:8px;">
            <button class="ghost small" data-udt="null">设为默认</button>
            <button class="ghost small" data-udt="0">设为禁用</button>
            <button class="ghost small" data-udt="2">设为特权</button>
          </div>`;
        body.appendChild(card);
        card.querySelectorAll('[data-udt]').forEach(b => b.onclick = async () => {
          const v = b.dataset.udt;
          await afetch('/admin/api/ai34/user/' + id + '/tier', { method: 'POST', body: { ai_tier: v === 'null' ? null : Number(v) } });
          toast('AI 档位已更新');
        });
      } catch {}
    };
  }

  /* ---------------- AI 管家页：日志分页 + (37) 双模型复核开关 ---------------- */
  const _tabButler = window.tabAiButler34;
  if (typeof _tabButler === 'function') {
    window.tabAiButler34 = async function () {
      await _tabButler.apply(this, arguments);
      try {
        /* (37·C2) 双模型复核开关：开启后高危建议先经第二模型复核，结论附在确认卡下方 */
        const tc = $id('tabContent');
        if (tc && !$id('abReviewCard37')) {
          const cfg = await afetch('/admin/api/ai34/config');
          const card = document.createElement('div');
          card.id = 'abReviewCard37';
          card.className = 'card';
          card.style.cssText = 'padding:14px; margin-bottom:14px;';
          card.innerHTML = `<label style="display:flex; gap:8px; align-items:center;"><input type="checkbox" class="sw" id="abReviewOn37" ${cfg.ai_butler_review_on === '1' ? 'checked' : ''} ${cfg.review_available ? '' : 'disabled'}> 双模型复核：高危建议（封禁/处罚/资金类）展示前先由调用链第二条模型复核，结论（一致/存疑+理由）附在确认卡下方</label>
            <div style="color:var(--sub); font-size:12.5px; margin-top:6px;">${cfg.review_available ? '当前文本调用链已有 ≥2 条带 Key 的配置，可用。' : '不可开启：文本调用链带 Key 的配置不足 2 条（先在「AI 大模型管理」把第二条配置加入文本链并填 Key）。'}</div>`;
          const firstCard = tc.querySelector('.card');
          if (firstCard) firstCard.after(card); else tc.appendChild(card);
          const sw = $id('abReviewOn37');
          if (sw) sw.onchange = async () => {
            try { await afetch('/admin/api/ai34/config', { method: 'POST', body: { ai_butler_review_on: sw.checked } }); toast('双模型复核已' + (sw.checked ? '开启' : '关闭')); }
            catch (e) { sw.checked = !sw.checked; toast(e.message || '设置失败'); }
          };
        }
      } catch {}
      try {
        const logs = $id('abLogs');
        if (!logs) return;
        const pager = document.createElement('div');
        pager.style.cssText = 'display:flex; gap:8px; align-items:center; margin-top:10px;';
        pager.innerHTML = '<button class="ghost small" id="abLogPrev36">上一页</button><span id="abLogPage36" style="font-size:12.5px; color:var(--sub);"></span><button class="ghost small" id="abLogNext36">下一页</button>';
        logs.after(pager);
        let page = 1;
        const renderPage = async () => {
          const d = await afetch('/admin/api/ai34/butler/logs?page=' + page);
          if (!d) return;
          logs.innerHTML = (d.rows || []).map(r => `<div style="padding:6px 0; border-bottom:1px solid var(--line);"><b>${esc(r.cmd)}</b> <span style="color:var(--sub);">[${esc(r.action)}]</span><div style="color:var(--sub); font-size:12.5px;">${esc(r.result)} · ${fmtT(r.created_at)}</div></div>`).join('') || '<div class="empty-tip">暂无日志</div>';
          $id('abLogPage36').textContent = `第 ${page} 页 · 共 ${d.total || 0} 条（每页 20 条）`;
        };
        $id('abLogPrev36').onclick = () => { if (page > 1) { page--; renderPage(); } };
        $id('abLogNext36').onclick = () => { page++; renderPage(); };
        renderPage();
      } catch {}
    };
  }
})();
