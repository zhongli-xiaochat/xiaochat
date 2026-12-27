/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (34) 后台 AI：大模型管理页 + 管理员 AI 管家页 + 邮箱状态卡 + 用户详情 AI 区。
   管家红线：不提供读取用户私聊的工具；高危操作只出确认卡，点确认才执行；全部指令入 admin_ai_logs。 */
(function () {
  const F = (k, label, inner, hint) => `<div class="field"><label>${label}</label>${inner}${hint ? `<div class="fhint">${hint}</div>` : ''}</div>`;
  const SW = (id, on) => `<input type="checkbox" class="sw" id="${id}" ${on ? 'checked' : ''}>`;

  /* ---------------- AI 大模型管理 ---------------- */
  window.tabAiModel34 = async function () {
    const [cfg, stats] = await Promise.all([afetch('/admin/api/ai34/config'), afetch('/admin/api/ai34/stats')]);
    const featNames = { butler: 'AI 管家/好友', group: '群聊 @AI', vision: 'AI 识图', chess: '象棋讲解', stock: '股票简报', persona: '人设/娱乐', writing: '写作工具箱' };
    $('tabContent').innerHTML = `<h2 style="margin-bottom:6px;">AI 大模型管理</h2>
      <p style="color:var(--sub); font-size:13px; margin-bottom:14px;">OpenAI 兼容接口（默认智谱 GLM）。API Key 加密存储，只显示后 4 位；未配置时前台所有 AI 入口会如实显示「管理员尚未配置 AI 服务」。</p>
      ${cfg.enc_derived ? '<div class="err-card" style="margin-bottom:12px;">当前未设置环境变量 AI_ENC_KEY，Key 加密密钥由 JWT_SECRET 派生。生产环境建议设置独立的 AI_ENC_KEY（设置后需重新保存一次 Key）。</div>' : ''}
      <div class="cards">
        <div class="card"><div class="num">${stats.today.calls}</div><div class="lab">今日调用</div></div>
        <div class="card"><div class="num">${stats.today.tokens}</div><div class="lab">今日 tokens（约）</div></div>
        <div class="card"><div class="num">${stats.today.failures}</div><div class="lab">今日失败</div></div>
        <div class="card"><div class="num">${cfg.configured ? '已配置' : '未配置'}</div><div class="lab">AI 服务状态</div></div>
      </div>
      <div class="card" style="padding:18px;">
        ${F('', '全站 AI 总开关', SW('aiGlobalOn', cfg.ai_global_on))}
        ${F('', '接口地址（Base URL）', `<input id="aiBaseUrl" value="${esc(cfg.ai_base_url)}" style="width:100%;">`)}
        ${F('', 'API Key', `<input id="aiApiKey" type="password" placeholder="${cfg.key_set ? '已配置（' + esc(cfg.key_mask) + '），留空表示不修改' : '尚未配置，填入 Key'}" style="width:100%;">`, '要换 Key 直接填新的；要清空已保存的 Key，打开下面开关再保存')}
        ${cfg.key_set ? F('', '清空已保存的 API Key', SW('aiClearKey', false)) : ''}
        ${F('', '文本模型', `<input id="aiTextModel" value="${esc(cfg.ai_text_model)}" style="width:100%;">`)}
        ${F('', '视觉模型', `<input id="aiVisionModel" value="${esc(cfg.ai_vision_model)}" style="width:100%;">`)}
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
          ${F('', '温度（0-2）', `<input id="aiTemp" type="number" step="0.1" min="0" max="2" value="${cfg.ai_temperature}">`)}
          ${F('', '最大输出 tokens', `<input id="aiMaxTok" type="number" value="${cfg.ai_max_tokens}">`)}
          ${F('', '普通用户每日额度', `<input id="aiQuotaN" type="number" value="${cfg.ai_quota_normal}">`)}
          ${F('', 'SVIP 每日额度', `<input id="aiQuotaS" type="number" value="${cfg.ai_quota_svip}">`)}
        </div>
        ${F('', '流式输出', SW('aiStream', cfg.ai_stream))}
        ${F('', '多模态（识图）', SW('aiMultimodal', cfg.ai_multimodal))}
        ${F('', 'Prompt 注入防护', SW('aiInj', cfg.ai_injection_guard))}
        <div class="field"><label>各功能开关</label><div style="display:flex; flex-wrap:wrap; gap:14px;">${Object.entries(featNames).map(([k, n]) => `<span>${n} ${SW('aiFeat_' + k, cfg.features[k])}</span>`).join('')}</div></div>
        ${F('', '敏感词黑名单（逗号或换行分隔，输入侧命中拦截）', `<textarea id="aiBlacklist" rows="3" style="width:100%;">${esc(cfg.ai_blacklist)}</textarea>`)}
        <div style="display:flex; gap:10px; margin-top:10px;"><button class="primary" id="aiCfgSave">保存配置</button><button class="ghost" id="aiCfgTest">测试连接</button><span id="aiCfgMsg" style="align-self:center; color:var(--sub);"></span></div>
      </div>
      <h3 style="margin:18px 0 8px;">客服知识库（FAQ）</h3>
      <div class="card" style="padding:14px;"><div id="aiFaqList">加载中…</div>
      <button class="ghost" id="aiFaqAdd" style="margin-top:8px;">＋ 新增 FAQ</button></div>
      <h3 style="margin:18px 0 8px;">调用日志</h3>
      <div class="card" style="padding:14px;"><div id="aiLogList">加载中…</div></div>`;
    const $id = id => document.getElementById(id);
    $id('aiCfgSave').onclick = async () => {
      const keyVal = $id('aiApiKey').value.trim();
      const body = {
        ai_base_url: $id('aiBaseUrl').value.trim(), ai_text_model: $id('aiTextModel').value.trim(), ai_vision_model: $id('aiVisionModel').value.trim(),
        ai_temperature: Number($id('aiTemp').value), ai_max_tokens: Number($id('aiMaxTok').value),
        ai_quota_normal: Number($id('aiQuotaN').value), ai_quota_svip: Number($id('aiQuotaS').value),
        ai_global_on: $id('aiGlobalOn').checked, ai_stream: $id('aiStream').checked, ai_multimodal: $id('aiMultimodal').checked, ai_injection_guard: $id('aiInj').checked,
        ai_blacklist: $id('aiBlacklist').value,
        features: Object.fromEntries(Object.keys(featNames).map(k => [k, $id('aiFeat_' + k).checked])),
      };
      /* (38·A) 清除 Key 改显式标志：空串在服务端=保持原 Key（旧口径空串即清除，是「保存后 Key 被重置」的入口之一） */
      if ($id('aiClearKey') && $id('aiClearKey').checked) body.ai_clear_key = true;
      else if (keyVal) body.ai_api_key = keyVal;
      const sv = await afetch('/admin/api/ai34/config', { method: 'POST', body });
      /* (38·A) 保存后回读校验：服务端返回最新掩码，当场显示 Key 在位状态 */
      $id('aiCfgMsg').textContent = '已保存' + (sv && sv.key_set ? '（Key 在位：' + sv.key_mask + '）' : '（当前无 Key）');
      toast('AI 配置已保存');
    };
    $id('aiCfgTest').onclick = async () => {
      $id('aiCfgMsg').textContent = '测试中…';
      const r = await afetch('/admin/api/ai34/test-connection', { method: 'POST', body: {} });
      $id('aiCfgMsg').textContent = r.ok ? `连接成功（${r.ms}ms，模型 ${r.model}）` : '连接失败：' + r.msg;
    };
    const loadFaq = async () => {
      const d = await afetch('/admin/api/ai34/faq');
      $id('aiFaqList').innerHTML = d.rows.map(r => `<div style="display:flex; gap:8px; padding:7px 0; border-bottom:1px solid var(--line);">
        <div style="flex:1;"><b>${esc(r.q)}</b><div style="color:var(--sub); font-size:12.5px;">${esc(r.a)}</div><div style="color:var(--sub); font-size:12px;">关键词：${esc(r.keywords || '')} · ${r.enabled ? '启用' : '停用'}</div></div>
        <button class="ghost small" data-faq-edit="${r.id}">编辑</button><button class="ghost small" data-faq-del="${r.id}">删除</button></div>`).join('') || '<div class="empty-tip">暂无 FAQ</div>';
      $id('aiFaqList').querySelectorAll('[data-faq-del]').forEach(b => b.onclick = async () => { if (await aConfirm('删除这条 FAQ？')) { await afetch('/admin/api/ai34/faq/delete', { method: 'POST', body: { id: Number(b.dataset.faqDel) } }); loadFaq(); } });
      $id('aiFaqList').querySelectorAll('[data-faq-edit]').forEach(b => b.onclick = async () => {
        const row = d.rows.find(x => x.id === Number(b.dataset.faqEdit));
        const q = await aPrompt('问题', row.q); if (q === null) return;
        const a = await aPrompt('答案', row.a, { multiline: true }); if (a === null) return;
        const kw = await aPrompt('关键词（逗号分隔）', row.keywords || ''); if (kw === null) return;
        await afetch('/admin/api/ai34/faq', { method: 'POST', body: { id: row.id, q, a, keywords: kw, enabled: !!row.enabled } });
        loadFaq();
      });
    };
    loadFaq();
    $id('aiFaqAdd').onclick = async () => {
      const q = await aPrompt('问题'); if (!q) return;
      const a = await aPrompt('答案', '', { multiline: true }); if (!a) return;
      const kw = await aPrompt('关键词（逗号分隔）', '') ?? '';
      await afetch('/admin/api/ai34/faq', { method: 'POST', body: { q, a, keywords: kw } });
      loadFaq();
    };
    const loadLogs = async () => {
      const d = await afetch('/admin/api/ai34/logs?page=1');
      $id('aiLogList').innerHTML = `<table><tr><th>时间</th><th>用户</th><th>功能</th><th>模型</th><th>tokens</th><th>耗时</th><th>结果</th></tr>
        ${d.rows.map(r => `<tr><td>${fmtT(r.created_at)}</td><td>${esc(r.username || r.user_id)}</td><td>${esc(r.feature)}</td><td>${esc(r.model || '')}</td><td>${r.tokens}</td><td>${r.ms}ms</td><td>${r.ok ? '成功' : '失败：' + esc(r.err || '')}</td></tr>`).join('')}</table>
        <div style="color:var(--sub); font-size:12.5px; margin-top:6px;">共 ${d.total} 条（显示最近 20 条）</div>`;
    };
    loadLogs();
  };

  /* ---------------- 管理员 AI 管家 ---------------- */
  window.tabAiButler34 = async function () {
    $('tabContent').innerHTML = `<h2 style="margin-bottom:6px;">AI 管家（管理员）</h2>
      <p style="color:var(--sub); font-size:13px; margin-bottom:14px;">用文字下指令：查询类直接执行；低风险配置执行后回报；<b>高危操作（封禁/删除/重置密码/改 Key/关全站 AI 等）只生成确认卡</b>，点确认才执行。管家没有任何读取用户私聊内容的工具。全部指令与结果记入下方日志。</p>
      <div class="card" style="padding:16px;">
        <div style="display:flex; gap:8px;">
          <input id="abInput" placeholder="如：今日 AI 调用量 / 在线人数 / 搜索用户 小明 / 把温度改为 0.5 / 封禁用户 123" style="flex:1;">
          <button class="ghost" id="abMic" title="语音输入">语音</button>
          <button class="primary" id="abSend">执行</button>
        </div>
        <div id="abMicNote" style="color:var(--sub); font-size:12px; margin-top:6px;"></div>
        <div id="abOut" style="margin-top:12px;"></div>
      </div>
      <h3 style="margin:18px 0 8px;">管家指令日志</h3>
      <div class="card" style="padding:14px;"><div id="abLogs">加载中…</div></div>`;
    const $id = id => document.getElementById(id);
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { $id('abMic').onclick = () => { if (window.xcVoice158) xcVoice158({ input: $id('abInput'), note: $id('abMicNote'), btn: $id('abMic'), context: '后台管家', uploadUrl: '/admin/api/ai34/voice-note', token: localStorage.getItem('xc_admin_token') || '' }); }; }
    else {
      const rec = new SR(); rec.lang = 'zh-CN'; rec.interimResults = false;
      rec.onresult = e => { $id('abInput').value = e.results[0][0].transcript; };
      rec.onerror = () => { $id('abMicNote').textContent = '语音识别未完成，可改用文字输入。'; };
      $id('abMic').onclick = () => { try { rec.start(); $id('abMicNote').textContent = '正在聆听…说完自动填入输入框。'; } catch {} };
    }
    const loadLogs = async () => {
      const d = await afetch('/admin/api/ai34/butler/logs');
      $id('abLogs').innerHTML = d.rows.map(r => `<div style="padding:6px 0; border-bottom:1px solid var(--line);"><b>${esc(r.cmd)}</b> <span style="color:var(--sub);">[${esc(r.action)}]</span><div style="color:var(--sub); font-size:12.5px;">${esc(r.result)} · ${fmtT(r.created_at)}</div></div>`).join('') || '<div class="empty-tip">暂无日志</div>';
    };
    loadLogs();
    $id('abSend').onclick = async () => {
      const text = $id('abInput').value.trim(); if (!text) return;
      $id('abOut').innerHTML = '<div style="color:var(--sub);">处理中…</div>';
      const r = await afetch('/admin/api/ai34/butler', { method: 'POST', body: { text } });
      if (r.needs_confirm) {
        /* (37·C2) 双模型复核结论（开启时服务端附带 review 字段） */
        const reviewHtml = r.review ? `<div style="margin:8px 0; padding:9px 11px; border-radius:10px; background:${r.review.verdict === '一致' ? 'rgba(26,173,25,.10)' : 'rgba(255,149,0,.13)'}; font-size:13px;">第二模型复核（${esc(r.review.config_name || '')} · ${esc(r.review.model || '')}）：<b>${esc(r.review.verdict)}</b>${r.review.reason ? ' —— ' + esc(r.review.reason) : ''}</div>` : '';
        $id('abOut').innerHTML = `<div style="border:1.5px solid rgba(230,67,64,.55); border-radius:14px; padding:14px;">
          <div style="font-weight:700; color:#e64340;">高危操作确认：${esc(r.action_name)}</div>
          <div style="color:var(--sub); font-size:13px; margin:6px 0;">参数摘要：${esc(JSON.stringify(r.params_summary || {}))}（服务端一次性凭证，参数不可篡改）。执行后会写入操作日志。此操作不会绕过既有权限校验。</div>
          ${reviewHtml}
          <button class="primary" id="abConfirmBtn" style="background:#e64340;">确认执行</button>
          <button class="ghost" id="abCancelBtn">取消</button><span id="abFaceMsg" style="margin-left:8px; color:var(--sub); font-size:12.5px;"></span></div>`;
        document.getElementById('abCancelBtn').onclick = () => { $id('abOut').innerHTML = '<div style="color:var(--sub);">已取消，未执行。</div>'; };
        document.getElementById('abConfirmBtn').onclick = async ev => {
          ev.target.disabled = true;
          const faceMsg = document.getElementById('abFaceMsg');
          try {
            const rr = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: r.op_token } });
            if (rr.needs_second_confirm) {
              $id('abOut').innerHTML = `<div style="border:1.5px solid rgba(230,67,64,.55); border-radius:14px; padding:14px;"><div>${esc(rr.msg)}</div><button class="primary" id="abConfirm2Btn" style="background:#e64340; margin-top:10px;">二次确认，执行</button></div>`;
              document.getElementById('abConfirm2Btn').onclick = async ev2 => { ev2.target.disabled = true;
                try { const r3 = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: rr.op_token } });
                  $id('abOut').innerHTML = `<div>${esc(r3.msg)}</div>`; loadLogs(); }
                catch (e3) { ev2.target.disabled = false; $id('abOut').innerHTML += `<div>${esc(e3.message)}</div>`; } };
              return;
            }
            $id('abOut').innerHTML = `<div>${esc(rr.msg)}</div>`;
            loadLogs();
          } catch (e) {
            /* (37·D) 人脸核验门：无票据被拦时，先看本机是否已有 App 端核验票据（3 分钟内），有则带票据重试一次 */
            if (/FACE_REQUIRED|人脸核验/.test(e.message || '')) {
              let tk = null;
              try { const j = JSON.parse(localStorage.getItem('xc_face_ticket37') || 'null'); if (j && j.exp > Date.now()) tk = j.ticket; } catch {}
              if (tk) {
                try {
                  const rr = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: r.op_token, face_ticket: tk } });
                  try { localStorage.removeItem('xc_face_ticket37'); } catch {}
                  $id('abOut').innerHTML = `<div>${esc(rr.msg)}（已通过人脸核验）</div>`;
                  loadLogs();
                  return;
                } catch (e2) { if (faceMsg) faceMsg.textContent = e2.message; ev.target.disabled = false; return; }
              }
              if (faceMsg) faceMsg.textContent = '执行失败，请重试。';
              ev.target.disabled = false;
              return;
            }
            if (faceMsg) faceMsg.textContent = e.message || '执行失败';
            ev.target.disabled = false;
          }
        };
      } else {
        $id('abOut').innerHTML = `<div>${esc(r.msg || '')}</div>`;
        loadLogs();
      }
    };
    $id('abInput').addEventListener('keydown', e => { if (e.key === 'Enter') $id('abSend').click(); });
  };

  /* ---------------- 邮箱页状态卡（N） ---------------- */
  const _tabEmail = window.tabEmailAdm;
  if (typeof _tabEmail === 'function') {
    window.tabEmailAdm = async function (...args) {
      const r = await _tabEmail.apply(this, args);
      try {
        const d = await afetch('/admin/api/email/dashboard');
        const tc = document.getElementById('tabContent');
        if (tc) {
          const card = document.createElement('div');
          card.className = 'card';
          card.style.cssText = 'padding:14px 16px; margin-bottom:14px; border:1.5px solid ' + (d.configured ? 'rgba(26,173,25,.5)' : 'rgba(230,67,64,.55)') + ';';
          card.innerHTML = d.configured
            ? `<b>邮件服务已配置（SMTP）</b><div style="color:var(--sub); font-size:13px; margin-top:4px;">发信走真实 SMTP；发送失败会留在待发队列，可在下方重发。待发 ${d.queue.pending} · 已发 ${d.queue.sent} · 失败 ${d.queue.failed}。</div>`
            : `<b>当前为待发队列模式，用户收不到真实邮件，请配置 SMTP</b><div style="color:var(--sub); font-size:13px; margin-top:4px;">所有验证码与通知邮件只进入待发队列（站长可在此页查看验证码并人工转达）。待发 ${d.queue.pending} · 已发 ${d.queue.sent} · 失败 ${d.queue.failed}。在下方填好 SMTP 后即切换为真实发信。</div>`;
          tc.prepend(card);
        }
      } catch {}
      return r;
    };
  }

  /* ---------------- 用户详情 AI 区（I/K） ---------------- */
  const _userDetail = window.userDetail;
  if (typeof _userDetail === 'function') {
    window.userDetail = async function (id) {
      await _userDetail(id);
      try {
        const d = await afetch('/admin/api/ai34/user/' + id);
        const u = d.user;
        const text = `资格：${d.eligible ? '有（' + (u.ai_grant ? '后台单独开通' : 'SVIP') + '）' : '无（非 SVIP 且未单独开通）'}\n用户开关：${u.ai_enabled ? '开' : '关'} · 今日已用 ${d.used_today}/${d.quota}\n偏好收集：${u.ai_profile_optin ? '已开启' : '未开启'}\n标签：${d.tags.length ? d.tags.map(t => `${t.category}:${t.tag}(${t.weight})`).join('；') : '无'}\n业务小结：${d.summary ? (d.summary.admin_text || d.summary.user_text || '无') : '无'}`;
        const grant = await aConfirm(text + '\n\n是否切换该用户的 AI 单独开通资格？（确定=切换，取消=不改）', { title: '用户 AI 信息 #' + id });
        if (grant) {
          const r = await afetch('/admin/api/ai34/user/' + id + '/grant', { method: 'POST', body: { ai_grant: !u.ai_grant } });
          toast('AI 资格已' + (r.ai_grant ? '开通' : '关闭'));
        }
      } catch {}
    };
  }
})();
