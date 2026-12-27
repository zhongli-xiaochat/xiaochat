/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (37·K) 管理员AI 聊天页 + 后台菜单按权限过滤
 * - 「管理员AI」入口固定在导航第一位（index.html 静态按钮 + float.js FAB 菜单第一项）；
 * - 聊天页复用第 34 轮后台管家管线（/admin/api/ai34/admin-chat/*），高危出确认卡、执行走 /butler/confirm；
 * - 菜单可见性由后端 /admin/api/rbac37/my-menus 下发：无权限的页签不渲染，直访给权限不足页；
 * - 对话历史按管理员账号隔离（服务端按 admin_id 存取）。 */
(function () {
  'use strict';
  const $c = id => document.getElementById(id);
  const escA = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let myMenus = null; // null=未加载（不拦截）；数组=后端下发的可见菜单
  let myIsOwner = false;
  const ownerNow = () => myIsOwner || (window.isOwnerAdmin && window.isOwnerAdmin());

  async function loadMyMenus() {
    try {
      const r = await afetch('/admin/api/rbac37/my-menus');
      if (r && Array.isArray(r.menus)) {
        myIsOwner = !!r.is_owner || ownerNow();
        /* (Bug5) 站长：以侧栏实际页签为准全显——即使服务端目录漏登记某页（旧版服务器），
           入口也不消失、点开不报权限不足。普通管理员以服务端清单为准双向显隐。 */
        myMenus = myIsOwner
          ? [...document.querySelectorAll('.side button[data-tab]')].map(b => b.dataset.tab)
          : r.menus;
        window.__myMenus37 = myMenus;
        if (typeof adminMe !== 'undefined' && adminMe) {
          adminMe.is_owner = myIsOwner;
          if (Array.isArray(r.perms)) adminMe.perms = r.perms;
          if (Array.isArray(r.extras)) adminMe.extras = r.extras;
        }
        document.querySelectorAll('.side button[data-tab]').forEach(b => {
          b.style.display = myMenus.includes(b.dataset.tab) ? '' : 'none';
        });
        const h = document.querySelector('.side-h');
        if (h) h.style.display = myMenus.includes('adminai') ? '' : 'none';
      }
    } catch {}
  }

  const PERM_NAMES37 = { dashboard: '数据看板', users: '用户管理', wallet: '钱包调账', invites: '邀请码管理', membership: '会员发放', content: '内容审核', announce: '公告与敏感词', siteset: '站点设置', stock: '炒股后台', lottery: '彩票管理', live: '直播/快刷/生活服务管理', security: '安全中心/SOC/高级权限', location: '定位管控', system: '系统与备份', logs: '操作日志查看' };
  function deniedPage(tab) {
    const c = $c('tabContent'); if (!c) return;
    const btn = document.querySelector('.side button[data-tab="' + tab + '"]');
    const pageName = btn ? btn.textContent.trim() : tab;
    const need = (window.TAB_PERM || {})[tab];
    const needTxt = !need ? '该页面的访问权限'
      : need === 'owner' ? '「超级站长」身份'
      : String(need).startsWith('extra:') ? '扩展权限「' + String(need).slice(6) + '」'
      : '「' + (PERM_NAMES37[need] || need) + '」（' + need + '）权限';
    c.innerHTML = `<div class="err-card"><div style="font-weight:600; font-size:15px; margin-bottom:6px;">权限不足</div>
      <div style="color:var(--sub); font-size:13px; line-height:1.8;">你缺少访问「${escA(pageName)}」页所需的${escA(needTxt)}。<br>
      开通方法：请找站长在后台「角色 &amp; 权限管理」页，为你所属角色勾选这一页（或对应模块）并保存；保存即生效，你刷新后台后入口就会出现。</div></div>`;
  }
  window.deniedPage37 = deniedPage;

  /* ---------- 管理员AI 聊天页 ---------- */

  /* (156) 豆包式对话形态：全屏聊天流/顶部管家名/大圆角输入/横滑chips/思考中/简洁气泡 */
  if (!document.getElementById('ac156css')) { const st=document.createElement('style'); st.id='ac156css'; st.textContent=`
  .aichat37-wrap{min-height:calc(100vh - 150px)}
  .aichat37-main{border-radius:22px}
  .ac156-head{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line,#e5e5ea)}
  .ac156-head .nm{font-size:16px;font-weight:700}.ac156-head .sub{font-size:12px;color:var(--sub)}
  .aichat37-msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px}
  .aichat37-msg{display:flex}.aichat37-msg.me{justify-content:flex-end}
  .aichat37-bubble{max-width:82%;padding:10px 14px;border-radius:18px;font-size:14.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
  .aichat37-msg.me .aichat37-bubble{background:#0071e3;color:#fff;border-bottom-right-radius:6px}
  .aichat37-msg.ai .aichat37-bubble{background:var(--panel2,#f2f2f7);border-bottom-left-radius:6px}
  .aichat156-chips{display:flex;gap:8px;overflow-x:auto;padding:8px 12px;scrollbar-width:none;flex-wrap:nowrap!important}
  .aichat156-chips::-webkit-scrollbar{display:none}
  .aichat156-chips button{flex:none;border-radius:999px;padding:7px 14px}
  .aichat37-input{display:flex;align-items:center;gap:8px;margin:8px 12px 14px;padding:8px 8px 8px 14px;border:1px solid var(--line,#e5e5ea);border-radius:26px;background:var(--panel,#fff);box-shadow:0 4px 18px rgba(0,0,0,.06)}
  .aichat37-input input{flex:1;border:none;outline:none;background:transparent;font-size:15px;min-width:0}
  .aichat37-input .primary{border-radius:999px;padding:9px 18px}
  .ac156-think{display:inline-flex;gap:4px}.ac156-think i{width:6px;height:6px;border-radius:50%;background:#999;animation:ac156b 1s infinite}
  .ac156-think i:nth-child(2){animation-delay:.15s}.ac156-think i:nth-child(3){animation-delay:.3s}
  @keyframes ac156b{0%,100%{opacity:.3;transform:translateY(0)}50%{opacity:1;transform:translateY(-3px)}}
  .ac156-tools{display:flex;gap:6px;margin-top:6px}.ac156-tools button{font-size:12px;padding:3px 10px;border-radius:999px}
  @media(max-width:760px){.aichat37-side{display:none}.aichat37-bubble{max-width:92%}}
  `; document.head.appendChild(st); }
  let curSession = '';
  async function tabAdminAi37() {
    const c = $c('tabContent'); if (!c) return;
    const crumb = document.querySelector('.crumb'); if (crumb) crumb.textContent = '智能 / 管理员AI';
    c.innerHTML = `<div class="aichat37-wrap">
      <div class="aichat37-side">
        <button class="primary" id="acNew37" style="width:100%;">＋ 新对话</button>
        <div id="acSessions37" class="aichat37-sessions"><div class="b-meta">加载中…</div></div>
      </div>
      <div class="aichat37-main">
        <div class="ac156-head"><div style="flex:1"><div class="nm">AI 管家</div><div class="sub">一句话操控全部后台 · 低风险直接执行，高风险先确认</div></div><button class="ghost small" id="acNewTop156">＋ 新对话</button></div>
        <div id="acMsgs37" class="aichat37-msgs"><div class="b-meta">选择左侧历史对话，或直接在下方提问。查询类直接答复；封禁等高危操作会先出确认卡。</div></div>
        <div id="acTasks156" style="padding:4px 2px;"></div>
        <div class="aichat156-chips" style="display:flex;flex-wrap:wrap;gap:6px;padding:6px 2px;">
          ${['后台体检','网站数据总览','查订单','查贷款','查举报','客服任务队列','查账号余额','给账号发通知 ','给账号开SVIP 30天','把账号封了','解冻账号钱包','发公告：','今日 AI 调用量','孤儿文件报告'].map(t=>`<button class="ghost small" data-ac-chip="${t}">${t.trim()}</button>`).join('')}
        </div>
        <div class="aichat37-input">
          <label class="aichat37-imgbtn" title="上传图片（视觉审核建议）"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M3.5 17l5-4 4 3.4L16 13l4.5 3.6"/></svg><input type="file" id="acImg37" accept="image/*" style="display:none;"></label>
          <span id="acImgName37" class="b-meta" style="max-width:110px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"></span>
          <input id="acText37" placeholder="给管理员AI 发指令或问题，如：今日 AI 调用量 / 封禁用户 123" style="flex:1;">
          <button class="primary" id="acSend37">发送</button>
        </div>
      </div>
    </div>`;
    let imgData = '';
    $c('acImg37').onchange = e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { imgData = String(rd.result || ''); $c('acImgName37').textContent = '已选图片：' + f.name; };
      rd.readAsDataURL(f);
    };
    $c('acNew37').onclick = async () => {
      const r = await afetch('/admin/api/ai34/admin-chat/new', { method: 'POST', body: {} }).catch(() => null);
      curSession = (r && r.session_id) || '';
      $c('acMsgs37').innerHTML = '<div class="b-meta">新对话已开始。</div>';
      loadSessions37();
    };
    const send = async () => {
      const text = $c('acText37').value.trim(); if (text) window.__acLast156 = text;
      if (!text && !imgData) return;
      $c('acText37').value = '';
      appendMsg37('user', text || '（图片）');
      const think = document.createElement('div'); think.className='aichat37-msg ai'; think.innerHTML='<div class="aichat37-bubble">思考中 <span class="ac156-think"><i></i><i></i><i></i></span></div>';
      $c('acMsgs37').appendChild(think); $c('acMsgs37').scrollTop=$c('acMsgs37').scrollHeight;
      const sendBtn = $c('acSend37'); sendBtn.disabled = true;
      try {
        const r = await afetch('/admin/api/ai34/admin-chat/send', { method: 'POST', body: { session_id: curSession, text, image: imgData || undefined } });
        curSession = r.session_id || curSession;
        think.remove();
        appendMsg37('assistant', r.reply, r.meta, false, true);
        loadSessions37();
      } catch (e) { think.remove(); appendMsg37('assistant', '请求失败：' + e.message); }
      imgData = ''; $c('acImgName37').textContent = '';
      sendBtn.disabled = false;
    };
    (async()=>{try{const r=await afetch('/admin/api/ai34/tasks');const box=$c('acTasks156');if(!box||!r)return;const c=r.counts||{};
      box.innerHTML=`<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;"><b>AI任务队列</b><span class="b-meta">需人工 ${c.manual||0} · 待判定 ${c.pending||0} · 已自动 ${c.auto_done||0} · 已完成 ${c.done||0}</span><button class="ghost small" id="acBatch156">批量判定</button></div>`
      +(r.rows||[]).filter(t=>t.status==='manual'||t.status==='pending').slice(0,5).map(t=>`<div style="display:flex;gap:6px;align-items:center;padding:4px 0;"><span style="flex:1;font-size:13px;">#${t.id} ${escA(t.username||'')} ${escA(String(t.content||'').slice(0,40))}</span><button class="primary small" data-task-done="${t.id}">处理</button><button class="ghost small" data-task-reject="${t.id}">驳回</button></div>`).join('');
      const bb=$c('acBatch156'); if(bb)bb.onclick=async()=>{await afetch('/admin/api/ai34/tasks/batch-judge',{method:'POST',body:{}});tabAdminAi37();};
      box.querySelectorAll('[data-task-done]').forEach(b=>b.onclick=async()=>{await afetch('/admin/api/ai34/tasks/'+b.dataset.taskDone+'/handle',{method:'POST',body:{action:'done'}});tabAdminAi37();});
      box.querySelectorAll('[data-task-reject]').forEach(b=>b.onclick=async()=>{await afetch('/admin/api/ai34/tasks/'+b.dataset.taskReject+'/handle',{method:'POST',body:{action:'reject'}});tabAdminAi37();});
    }catch(e){}})();
    document.querySelectorAll('[data-ac-chip]').forEach(b=>b.onclick=()=>{const i=$c('acText37');i.value=b.dataset.acChip;i.focus();});
    $c('acSend37').onclick = send; const nt=$c('acNewTop156'); if(nt) nt.onclick=()=>{const b=$c('acNew37'); if(b)b.click();};
    $c('acText37').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
    loadSessions37();
    const sess = await afetch('/admin/api/ai34/admin-chat/sessions').catch(() => null);
    if (sess && sess.rows && sess.rows.length) openSession37(sess.rows[0].session_id);
  }
  async function loadSessions37() {
    const box = $c('acSessions37'); if (!box) return;
    const r = await afetch('/admin/api/ai34/admin-chat/sessions').catch(() => null);
    if (!r) { box.innerHTML = '<div class="b-meta">历史加载失败（可能无 api_admin_ai_chat 权限）</div>'; return; }
    box.innerHTML = (r.rows || []).map(s => `<button class="aichat37-sess ${s.session_id === curSession ? 'on' : ''}" data-sid="${escA(s.session_id)}"><span>${escA(s.title)}</span><span class="b-meta">${s.msgs} 条</span></button>`).join('') || '<div class="b-meta">暂无历史对话</div>';
    box.querySelectorAll('[data-sid]').forEach(b => b.onclick = () => openSession37(b.dataset.sid));
  }
  async function openSession37(sid) {
    curSession = sid;
    const box = $c('acMsgs37'); if (!box) return;
    box.innerHTML = '<div class="b-meta">加载中…</div>';
    const r = await afetch('/admin/api/ai34/admin-chat/history?session_id=' + encodeURIComponent(sid)).catch(() => null);
    if (!r) { box.innerHTML = '<div class="b-meta">加载失败</div>'; return; }
    box.innerHTML = '';
    (r.rows || []).forEach(m => appendMsg37(m.role, m.content, m.meta, true));
    loadSessions37();
  }
  function appendMsg37(role, content, meta, noScroll, typewriter) {
    const box = $c('acMsgs37'); if (!box) return;
    const div = document.createElement('div');
    div.className = 'aichat37-msg ' + (role === 'user' ? 'me' : 'ai');
    let extra = '';
    if (meta && meta.confirm) {
      extra = `<div class="aichat37-confirm"><div><b>高危操作确认</b>：${escA(meta.confirm.action_name || meta.confirm.action)}（参数摘要 ${escA(JSON.stringify(meta.confirm.params_summary || {}))}，服务端一次性凭证）</div>
        ${meta.review ? `<div style="margin-top:4px; color:${meta.review.verdict === '一致' ? '#248a3d' : '#b25e00'};">双模型复核：${escA(meta.review.verdict)}｜${escA(meta.review.reason || '')}</div>` : ''}
        <div style="margin-top:8px; display:flex; gap:8px;"><button class="danger" data-ac-confirm>确认执行</button><span class="b-meta">未点确认不会执行</span></div>
        <div class="b-meta" data-ac-result></div></div>`;
    } else if (meta && meta.report && Array.isArray(meta.report.items)) {
      /* (38·C) 后台体检报告卡：结构化条目 + 每项跳转按钮 */
      extra = `<div class="aichat38-report">${meta.report.items.map(it => `<div class="aichat38-row"><span class="aichat38-dot" style="background:${it.warn ? '#e03131' : '#248a3d'};"></span><span class="aichat38-label">${escA(it.label)}</span><span class="aichat38-val">${escA(it.value)}</span>${it.tab ? `<button class="ghost small" data-ac-jump="${escA(it.tab)}">查看 →</button>` : ''}</div>`).join('')}
        ${meta.report.model_note ? `<div class="b-meta" style="margin-top:6px;">${escA(meta.report.model_note)}</div>` : ''}</div>`;
    } else if (meta && meta.result_card) {
      extra = `<div class="aichat156-card" style="margin-top:8px;padding:8px 10px;border-radius:12px;background:rgba(36,138,61,.10);border:1px solid rgba(36,138,61,.35);">✅ 已自动执行：${escA(meta.result_card.action)}（已写审计日志）</div>`;
    } else if (meta && meta.candidates) {
      extra = `<div class="aichat156-card" style="margin-top:8px;padding:8px 10px;border-radius:12px;background:rgba(178,94,0,.10);border:1px solid rgba(178,94,0,.35);">⚠️ 重名未执行，请点选：${meta.candidates.map(c=>`<button class="ghost small" data-ac-cand="${c.id}">#${c.id} ${escA(c.username)}（${escA(c.account)}）</button>`).join(' ')}</div>`;
    } else if (meta && meta.jump) {
      extra = `<div style="margin-top:8px;"><button class="ghost" data-ac-jump="${escA(meta.jump.tab)}">${escA(meta.jump.label)} →</button></div>`;
    }
    if (meta && meta.model_note && !(meta.report)) extra += `<div class="b-meta" style="margin-top:6px;">${escA(meta.model_note)}</div>`;
    if (meta && meta.model_error) extra += `<div class="b-meta" style="margin-top:6px; color:#b25e00;">模型状态：${escA(meta.model_error.kind === 'rate_limit' ? '上游限流（429）' : meta.model_error.kind === 'timeout' ? '上游超时' : '上游异常')}——指令类功能不受影响</div>`;
    div.innerHTML = `<div class="aichat37-bubble"><span data-ac-body></span>${extra}${role==='assistant'?'<div class="ac156-tools"><button class="ghost small" data-ac-copy>复制</button><button class="ghost small" data-ac-retry>重试上一条</button></div>':''}</div>`;
    const bodyEl = div.querySelector('[data-ac-body]');
    if (typewriter && role === 'assistant' && String(content).length > 8) {
      let i = 0; const full = String(content);
      const tick = () => { i = Math.min(full.length, i + 6); bodyEl.innerHTML = escA(full.slice(0, i)).replace(/\n/g, '<br>'); const b2=$c('acMsgs37'); if(b2) b2.scrollTop=b2.scrollHeight; if (i < full.length) setTimeout(tick, 16); };
      tick();
    } else bodyEl.innerHTML = escA(content).replace(/\n/g, '<br>');
    const cp = div.querySelector('[data-ac-copy]'); if (cp) cp.onclick = () => { try { navigator.clipboard.writeText(String(content)); cp.textContent='已复制'; } catch {} };
    const rt = div.querySelector('[data-ac-retry]'); if (rt) rt.onclick = () => { const inp=$c('acText37'); if (inp && window.__acLast156) { inp.value = window.__acLast156; $c('acSend37').click(); } };
    const cb = div.querySelector('[data-ac-confirm]');
    if (cb && meta && meta.confirm) cb.onclick = async () => {
      cb.disabled = true;
      const resBox = div.querySelector('[data-ac-result]');
      try {
        const r = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: meta.confirm.op_token } });
        if (r.needs_second_confirm) {
          if (resBox) resBox.textContent = r.msg || '请二次确认';
          cb.disabled = false; cb.textContent = '二次确认，执行';
          meta.confirm = { action: r.action, op_token: r.op_token };
          return;
        }
        if (resBox) resBox.textContent = '已执行：' + (r.msg || JSON.stringify(r));
      } catch (e) {
        /* 5.0.178 人脸票据流程：本机有未过期票据则带票重试同一 op_token（不重新生成确认卡） */
        if (/FACE|人脸/.test(e.message || '')) {
          let tk178 = sessionStorage.getItem('xc_admin_face_ticket') || '';
          try { const j = JSON.parse(localStorage.getItem('xc_face_ticket37') || 'null'); if (!tk178 && j && j.exp > Date.now()) tk178 = j.ticket; } catch {}
          if (tk178) {
            try { const r2 = await afetch('/admin/api/ai34/butler/confirm', { method: 'POST', body: { op_token: meta.confirm.op_token, face_ticket: tk178 } });
              sessionStorage.removeItem('xc_admin_face_ticket'); try { localStorage.removeItem('xc_face_ticket37'); } catch {}
              if (resBox) resBox.textContent = '已执行（人脸核验通过）：' + (r2.msg || ''); return;
            } catch (e2) { if (resBox) resBox.textContent = '执行失败：' + e2.message; cb.disabled = false; return; }
          }
        }
        if (resBox) resBox.textContent = /FACE|人脸/.test(e.message) ? '被拦截：' + e.message + '' : '执行失败：' + e.message;
        cb.disabled = false;
      }
    };
    div.querySelectorAll('[data-ac-cand]').forEach(b=>{b.onclick=()=>{const i=$c('acText37');if(i){i.value='查用户 '+b.dataset.acCand;i.focus();}};});
    div.querySelectorAll('[data-ac-jump]').forEach(jb => { jb.onclick = () => switchTab(jb.dataset.acJump); });
    box.appendChild(div);
    if (!noScroll) box.scrollTop = box.scrollHeight;
  }
  window.tabAdminAi37 = tabAdminAi37;

  /* ---------- switchTab 拦截：新页签 + 权限不足 ---------- */
  const rawSwitch = window.switchTab;
  if (typeof rawSwitch === 'function') {
    window.switchTab = function (tab) {
      if (tab === 'adminai') {
        document.querySelectorAll('.side button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        if (!ownerNow() && myMenus && !myMenus.includes('adminai')) return deniedPage('adminai');
        return tabAdminAi37();
      }
      if (tab === 'rbac' && typeof window.tabRbac37 === 'function') {
        document.querySelectorAll('.side button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        return window.tabRbac37();
      }
      if (tab === 'myperms' && typeof window.tabMyPerms37 === 'function') {
        document.querySelectorAll('.side button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        return window.tabMyPerms37();
      }
      if (!ownerNow() && myMenus && !myMenus.includes(tab)) return deniedPage(tab); /* (v1.16.2) faceadm 已登记分发+菜单，不再豁免 */
      return rawSwitch(tab);
    };
  }
  window.loadMyMenus37 = loadMyMenus;
  window.clearMyMenus37 = () => { myMenus = null; myIsOwner = false; window.__myMenus37 = null; document.querySelectorAll('.side button[data-tab]').forEach(b => { b.style.display = ''; }); };
  document.addEventListener('DOMContentLoaded', loadMyMenus);
  setTimeout(loadMyMenus, 1200);
})();
