/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (37·K2) 角色 & 权限管理页 + 我的权限页
 * 左角色列表 / 右：菜单权限（按模块树）+ 扩展权限位 + 权限摘要预览；保存即生效（写入角色模板，套到账号才落到人）。
 * 页面仅超级站长可操作（后端 ownerOnly 兜底）；管理员从「我的权限」看本人清单。 */
(function () {
  'use strict';
  const $c = id => document.getElementById(id);
  const escA = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let catalog = null, roles = [], curRole = null;

  async function tabRbac37() {
    const c = $c('tabContent'); if (!c) return;
    const crumb = document.querySelector('.crumb'); if (crumb) crumb.textContent = '系统 / 角色 & 权限管理';
    c.innerHTML = '<div class="card">加载中…</div>';
    try {
      catalog = await afetch('/admin/api/rbac37/catalog');
      const rr = await afetch('/admin/api/rbac37/roles');
      roles = rr.rows || [];
    } catch (e) { c.innerHTML = `<div class="err-card"><div style="font-weight:600;">权限不足</div><div style="color:var(--sub); font-size:13px; line-height:1.8;">${escA(e.message)}<br>「角色 &amp; 权限管理」页的操作权限仅超级站长持有；普通管理员可在「我的权限」页查看自己已开通的页面。如需增开页面，请找站长在本页为你所属角色勾选，保存即生效。</div></div>`; return; }
    if (!curRole && roles.length) curRole = roles[0].id;
    renderRbac37();
  }
  function roleById(id) { return roles.find(r => r.id === id); }
  function renderRbac37() {
    const c = $c('tabContent'); if (!c) return;
    const role = roleById(curRole);
    const menuGroups = {};
    (catalog.menus || []).forEach(m => { const k = m.module || 'always'; (menuGroups[k] = menuGroups[k] || []).push(m); });
    const modName = k => { const m = (catalog.modules || []).find(x => x.key === k); return m ? m.name : (k === 'always' ? '恒可见' : k === 'owner' ? '仅超级站长' : k); };
    c.innerHTML = `<h3>角色 & 权限管理</h3>
    <div class="rbac37-wrap">
      <div class="rbac37-left">
        ${(roles || []).map(r => `<button class="rbac37-role ${r.id === curRole ? 'on' : ''}" data-role="${r.id}"><b>${escA(r.name)}</b><span class="b-meta">${r.builtin ? '内置' : '自定义'} · ${r.users} 个账号</span></button>`).join('')}
        <button class="ghost" id="rbNew37" style="width:100%; margin-top:8px;">＋ 新建角色</button>
        <div class="card" style="margin-top:12px;"><h4>把角色套到账号</h4>
          <input id="rbAssignUid" type="number" placeholder="管理员用户 ID" style="width:100%; margin-bottom:6px;">
          <button class="primary" id="rbAssign37" style="width:100%;">套用当前角色</button>
          <div class="b-meta" id="rbAssignMsg"></div></div>
        <div class="card"><h4>账号权限查询</h4>
          <input id="rbQueryAcc" placeholder="输入账号（如 10086）" style="width:100%; margin-bottom:6px;">
          <button id="rbQuery37" style="width:100%;">查询</button>
          <div id="rbQueryOut" style="margin-top:8px; font-size:13px;"></div></div>
      </div>
      <div class="rbac37-right">${role ? roleEditor37(role, menuGroups, modName) : '<div class="empty-tip">暂无角色</div>'}</div>
    </div>`;
    c.querySelectorAll('[data-role]').forEach(b => b.onclick = () => { curRole = Number(b.dataset.role); renderRbac37(); });
    $c('rbNew37').onclick = async () => {
      const name = await aPrompt('新角色名', '');
      if (!name) return;
      try { const r = await afetch('/admin/api/rbac37/roles', { method: 'POST', body: { name, modules: [], extras: [] } }); curRole = r.id; const rr = await afetch('/admin/api/rbac37/roles'); roles = rr.rows; renderRbac37(); toast('角色已创建'); }
      catch (e) { toast(e.message); }
    };
    const saveBtn = $c('rbSave37');
    if (saveBtn) saveBtn.onclick = async () => {
      const modules = [...c.querySelectorAll('[data-rbmod]:checked')].map(x => x.dataset.rbmod);
      const extras = [...c.querySelectorAll('[data-rbext]:checked')].map(x => x.dataset.rbext);
      /* (Bug5) 按页勾选 -> menu_allow/menu_deny 覆写（与模块基线对比得出） */
      const menu_allow = [], menu_deny = [];
      c.querySelectorAll('[data-rbmenu]').forEach(x => {
        const tab = x.dataset.rbmenu, mod = x.dataset.rbmenumod;
        const baseline = mod === 'always' ? true
          : mod === 'owner' ? false
          : String(mod).startsWith('extra:') ? extras.includes(String(mod).slice(6))
          : modules.includes(mod);
        if (x.checked && !baseline) menu_allow.push(tab);
        if (!x.checked && baseline) menu_deny.push(tab);
      });
      const nameEl = $c('rbName37');
      try {
        const r = await afetch('/admin/api/rbac37/roles', { method: 'POST', body: { id: role.id, name: nameEl ? nameEl.value : role.name, modules, extras, menu_allow, menu_deny } });
        toast(r.msg || '已保存并即时生效');
        if (window.loadMyMenus37) loadMyMenus37(); /* 本机菜单即时刷新 */
        const rr = await afetch('/admin/api/rbac37/roles'); roles = rr.rows; renderRbac37();
      } catch (e) { toast(e.message); }
    };
    const delBtn = $c('rbDel37');
    if (delBtn) delBtn.onclick = async () => {
      if (!await aConfirm('删除角色「' + role.name + '」？其账号将被改套内置「管理员」角色。')) return;
      try { await afetch('/admin/api/rbac37/roles/' + role.id + '/delete', { method: 'POST', body: {} }); curRole = 2; const rr = await afetch('/admin/api/rbac37/roles'); roles = rr.rows; renderRbac37(); toast('已删除'); }
      catch (e) { toast(e.message); }
    };
    $c('rbAssign37').onclick = async () => {
      const uidv = Number($c('rbAssignUid').value);
      if (!uidv || !role) return toast('填管理员用户 ID 并先选角色');
      try { const r = await afetch('/admin/api/rbac37/assign', { method: 'POST', body: { user_id: uidv, role_id: role.id } }); $c('rbAssignMsg').textContent = '已套用：' + r.role_name; toast('套用成功，该管理员刷新后台即生效'); }
      catch (e) { $c('rbAssignMsg').textContent = e.message; }
    };
    $c('rbQuery37').onclick = async () => {
      const acc = $c('rbQueryAcc').value.trim(); if (!acc) return;
      try {
        const r = await afetch('/admin/api/rbac37/account?account=' + encodeURIComponent(acc));
        $c('rbQueryOut').innerHTML = `<div><b>${escA(r.user.username)}</b>（${escA(r.user.account)}，#${r.user.id}）</div>
          <div>系统角色：${escA(r.user.role)} · RBAC 角色：${escA(r.role_name)}</div>
          <div>可用模块：${(r.modules || []).join('、') || '无'}</div>
          <div>扩展权限：${(r.extras || []).join('、') || '无'}</div>
          <div>可见菜单：${(r.menus || []).length} 个</div>
          <div style="color:#b25e00;">禁止项（不可见菜单）：${(r.denied || []).slice(0, 20).join('、') || '无'}</div>`;
      } catch (e) { $c('rbQueryOut').textContent = e.message; }
    };
    // 摘要预览联动 + 勾页面自动带上所属模块（保证页面能打开、接口也能调）
    const syncSummary = () => {
      const out = $c('rbSummary37'); if (!out) return;
      const modules = [...c.querySelectorAll('[data-rbmod]:checked')].map(x2 => x2.dataset.rbmod);
      const extras = [...c.querySelectorAll('[data-rbext]:checked')].map(x2 => x2.dataset.rbext);
      const pages = c.querySelectorAll('[data-rbmenu]:checked').length;
      const total = c.querySelectorAll('[data-rbmenu]').length;
      out.textContent = `可见页面 ${pages}/${total} 页 · 模块 ${modules.length} 项 · 扩展 ${extras.length} 项` + (extras.includes('api_admin_ai_chat') ? '；含管理员AI 对话权限' : '；无管理员AI 对话权限');
    };
    c.querySelectorAll('[data-rbmod],[data-rbext]').forEach(x => x.onchange = syncSummary);
    c.querySelectorAll('[data-rbmenu]').forEach(x => x.onchange = () => {
      if (x.checked) {
        const mod = x.dataset.rbmenumod;
        if (mod && mod !== 'always' && mod !== 'owner' && !String(mod).startsWith('extra:')) {
          const box = c.querySelector('[data-rbmod="' + mod + '"]');
          if (box && !box.checked) box.checked = true;
        }
        if (mod && String(mod).startsWith('extra:')) {
          const box = c.querySelector('[data-rbext="' + String(mod).slice(6) + '"]');
          if (box && !box.checked) box.checked = true;
        }
      }
      syncSummary();
    });
  }
  function roleEditor37(role, menuGroups, modName) {
    const locked = role.id === 1;
    const allow = role.menu_allow || [], deny = role.menu_deny || [];
    const pageChecked = t => {
      if (locked) return 'checked';
      if (allow.includes(t.tab)) return 'checked';
      if (deny.includes(t.tab)) return '';
      if (t.module === null || t.module === undefined) return 'checked';
      if (t.module === 'owner') return '';
      if (String(t.module).startsWith('extra:')) return role.extras.includes(String(t.module).slice(6)) ? 'checked' : '';
      return role.modules.includes(t.module) ? 'checked' : '';
    };
    const menuTree = Object.keys(menuGroups).map(k => {
      const tabs = menuGroups[k];
      const isExtra = String(k).startsWith('extra:');
      const checked = locked ? 'checked' : (isExtra ? '' : (role.modules.includes(k) ? 'checked' : ''));
      return `<div class="rbac37-group"><label class="rbac37-modrow">${isExtra || k === 'always' || k === 'owner' ? '' : `<input type="checkbox" class="sw" data-rbmod="${k}" ${checked} ${locked ? 'disabled' : ''}>`}<b>${escA(isExtra ? '扩展位 ' + k.slice(6) : modName(k))}</b><span class="b-meta">（${tabs.length} 页）</span></label>
        <div style="margin-left:22px; display:grid; grid-template-columns:repeat(auto-fill,minmax(215px,1fr)); gap:2px 12px;">${tabs.map(t => `<label class="rbac37-modrow" style="font-size:13px;"><input type="checkbox" class="sw" data-rbmenu="${escA(t.tab)}" data-rbmenumod="${escA(t.module == null ? 'always' : t.module)}" ${pageChecked(t)} ${locked || t.tab === 'account' || t.tab === 'myperms' ? 'disabled' : ''}><span>${escA(t.name)}</span></label>`).join('')}</div></div>`;
    }).join('');
    return `<div class="card"><h4>${role.builtin ? '' : ''}<input id="rbName37" value="${escA(role.name)}" ${role.builtin || locked ? 'disabled' : ''} style="font-size:15px; font-weight:700; border:none; background:transparent; width:220px;"> ${role.builtin ? '<span class="b-meta">内置角色</span>' : ''}</h4>
      <div class="uc-sec">页面可见性（逐页勾选，共 ${(catalog.menus || []).length} 页；勾页面会自动带上所属模块权限，保存即同步到该角色全部账号）</div>${menuTree}
      <div class="uc-sec">扩展权限位（menu_*/api_* 第二层）</div>
      ${(catalog.extras || []).map(x => `<label class="rbac37-modrow"><input type="checkbox" class="sw" data-rbext="${x.key}" ${role.extras.includes(x.key) ? 'checked' : ''} ${locked ? 'disabled' : ''}><span>${escA(x.name)}（<code>${x.key}</code>）</span></label>`).join('')}
      <div class="uc-sec">权限摘要预览</div><div id="rbSummary37" class="b-meta">模块 ${role.modules.length} 项、扩展 ${role.extras.length} 项</div>
      <div style="margin-top:12px; display:flex; gap:8px;"><button class="primary" id="rbSave37" ${locked ? 'disabled' : ''}>保存并即时生效（同步该角色全部账号）</button>
      ${role.builtin ? '' : '<button class="danger" id="rbDel37">删除角色</button>'}
      ${locked ? '<span class="b-meta">超级站长角色权限锁定为全量</span>' : ''}</div></div>`;
  }

  async function tabMyPerms37() {
    const c = $c('tabContent'); if (!c) return;
    const crumb = document.querySelector('.crumb'); if (crumb) crumb.textContent = '系统 / 我的权限';
    c.innerHTML = '<div class="card">加载中…</div>';
    try {
      const r = await afetch('/admin/api/rbac37/my-perms');
      const cat = catalog || (catalog = await afetch('/admin/api/rbac37/catalog'));
      const modName = k => { const m = (cat.modules || []).find(x => x.key === k); return m ? m.name : k; };
      const extName = k => { const m = (cat.extras || []).find(x => x.key === k); return m ? m.name : k; };
      const menuName = t => { const m = (cat.menus || []).find(x => x.tab === t); return m ? m.name : t; };
      c.innerHTML = `<h3>我的权限</h3><div class="card">
        <div style="font-size:13.5px; line-height:2;">账号：<b>${escA(r.account)}</b> · 角色：<b>${escA(r.role_name)}</b></div>
        <div class="uc-sec">可用模块</div><div>${(r.modules || []).map(k => `<span class="rbac37-chip">${escA(modName(k))}</span>`).join('') || '<span class="b-meta">无</span>'}</div>
        <div class="uc-sec">扩展权限位</div><div>${(r.extras || []).map(k => `<span class="rbac37-chip">${escA(extName(k))}</span>`).join('') || '<span class="b-meta">无（管理员AI 等扩展功能需超级站长开通）</span>'}</div>
        <div class="uc-sec">可见菜单</div><div>${(r.menus || []).map(t => `<span class="rbac37-chip">${escA(menuName(t))}</span>`).join('')}</div>
        <p class="muted">权限由超级站长在「角色 & 权限管理」中配置；如需增开，请联系超级站长。</p></div>`;
    } catch (e) { c.innerHTML = '<div class="card">' + escA(e.message) + '</div>'; }
  }
  window.tabRbac37 = tabRbac37;
  window.tabMyPerms37 = tabMyPerms37;
})();
