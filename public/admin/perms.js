/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R-perm) 后台「权限策略管理」页：看板/列表配置/分组/单用户覆写/文案/风控/审计/预警 八个子页（一页多 tab）。
   角色：super_admin(owner) 全权；platform_admin(siteset) 禁改高危总开关与总闸；readonly 只能看。服务端接口层同样校验。
   高危 key（麦克风/相机/定位/录屏/生物识别/通讯录）改总开关必须二次确认 + 强制备注。 */
(function () {
  'use strict';
  const HIGH = ['microphone', 'camera', 'location', 'screen_record', 'biometric', 'contacts'];
  const GROUP_LIST = [['normal', '普通用户'], ['vip', 'VIP'], ['svip', 'SVIP'], ['beta', '内测用户'], ['risk', '风控受限'], ['admin', '管理员']];
  let sub = 'overview', role = 'readonly', policiesCache = [], auditPage = 1;

  const subBtn = (k, label) => `<button class="${sub === k ? 'primary' : ''}" data-xcarg1="${esc(k)}" onclick="permSub(this.dataset.xcarg1)">${label}</button>`;
  function shell(inner) {
    $('tabContent').innerHTML = `<h2 style="margin-bottom:12px;">权限策略管理</h2>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:16px;">
        ${subBtn('overview', '看板')}${subBtn('policies', '列表配置')}${subBtn('groups', '分组策略')}${subBtn('overrides', '单用户覆写')}${subBtn('copy', '文案管理')}${subBtn('risk', '风控与总闸')}${subBtn('audit', '审计日志')}${subBtn('alerts', '预警')}
      </div>${inner}`;
  }
  window.permSub = k => { sub = k; window.tabPerms(); };
  window.permAuditSearch = () => { auditPage = 1; window.tabPerms(); };
  window.permAuditGo = delta => { auditPage = Math.max(1, auditPage + delta); window.tabPerms(); };
  const canWrite = () => role !== 'readonly';
  const noteVal = id => { const el = $(id); return el ? el.value.trim() : ''; };

  window.tabPerms = async function () {
    if (sub === 'overview') return tabOverview();
    if (sub === 'policies') return tabPolicies();
    if (sub === 'groups') return tabGroups();
    if (sub === 'overrides') return tabOverrides();
    if (sub === 'copy') return tabCopy();
    if (sub === 'risk') return tabRisk();
    if (sub === 'audit') return tabAudit();
    if (sub === 'alerts') return tabAlerts();
  };

  /* ---------- 看板 ---------- */
  async function tabOverview() {
    const d = await afetch('/admin/api/permissions/overview');
    role = d.role || role;
    const rows = d.per_key.map(p => `<tr><td>${esc(p.name)}${HIGH.includes(p.key) ? ' <span style="color:var(--red); font-size:11px;">高危</span>' : ''}</td>
      <td>${p.enabled ? '<span style="color:var(--green);">开启</span>' : '<span style="color:var(--red);">关闭</span>'}</td>
      <td>${p.default_allow ? '默认允许' : '按需申请'}</td><td class="n">${p.agree24}</td><td class="n">${p.deny24}</td><td class="n">${p.invoke24}</td><td class="n">${p.overrides}</td></tr>`).join('');
    shell(`<div class="cards">
      <div class="card"><div class="num">${d.total_users}</div><div style="color:var(--sub);">总用户</div></div>
      <div class="card"><div class="num">${d.apply1h}</div><div style="color:var(--sub);">近 1 小时权限事件</div></div>
      <div class="card"><div class="num">${d.deny_rate24}%</div><div style="color:var(--sub);">24h 申请拒绝率</div></div>
      <div class="card"><div class="num">${d.overrides_total}</div><div style="color:var(--sub);">单用户覆写数</div></div>
      <div class="card"><div class="num" style="color:${d.open_alerts ? 'var(--red)' : 'inherit'};">${d.open_alerts}</div><div style="color:var(--sub);">未处理预警</div></div>
      <div class="card"><div class="num" style="color:${d.master_kill ? 'var(--red)' : 'var(--green)'};">${d.master_kill ? '已开启' : '未开启'}</div><div style="color:var(--sub);">紧急总闸（你的角色：${esc(role)}）</div></div>
    </div>
    ${d.master_kill ? '<div class="alertbar red"><span class="dot r"></span>紧急总闸开启中：全部高危权限对所有用户禁用。到「风控与总闸」解除。</div>' : ''}
    <div class="card"><h3 style="margin-bottom:10px;">权限状态总表（近 24 小时）</h3>
    <table style="width:100%;"><thead><tr><th>权限</th><th>全局开关</th><th>默认策略</th><th class="n">同意</th><th class="n">拒绝</th><th class="n">调用</th><th class="n">覆写数</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }

  /* ---------- 列表配置 ---------- */
  async function tabPolicies() {
    policiesCache = await afetch('/admin/api/permissions/policies');
    const rows = policiesCache.map((p, i) => `<tr>
      <td><b>${esc(p.name)}</b> <span style="color:var(--weak); font-size:11px;">${p.key}</span>${HIGH.includes(p.key) ? ' <span style="color:var(--red); font-size:11px;">高危</span>' : ''}</td>
      <td><input type="checkbox" class="sw" id="pol_en_${i}" ${p.enabled ? 'checked' : ''} ${canWrite() ? '' : 'disabled'}></td>
      <td><input type="checkbox" class="sw" id="pol_da_${i}" ${p.default_allow ? 'checked' : ''} ${canWrite() ? '' : 'disabled'}></td>
      <td><select id="pol_rk_${i}" ${canWrite() ? '' : 'disabled'}>${['low', 'medium', 'high'].map(r => `<option value="${r}" ${p.risk_level === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
      <td style="font-size:12px; color:var(--sub);">${p.updated_by ? esc(p.updated_by) + '<br>' + new Date(p.updated_at).toLocaleString() : '—'}</td>
      <td>${canWrite() ? `<button class="small" onclick="permEditPolicy(${i})">详细配置</button> <button class="small primary" onclick="permSavePolicy(${i})">保存</button>` : ''}</td></tr>
      <tr id="pol_detail_${i}" class="hidden perm-detail"><td colspan="6"><div style="padding:6px 2px;">
        <div style="display:flex; gap:16px; flex-wrap:wrap; margin-bottom:8px;">
          <span>白名单分组（空=全部）：${GROUP_LIST.map(g => `<label style="display:inline-flex;align-items:center;gap:6px;margin:2px 12px 2px 0;"><input type="checkbox" class="sw pol_wl_${i}" value="${g[0]}" ${p.whitelist_groups.includes(g[0]) ? 'checked' : ''}> ${g[1]}</label>`).join('')}</span>
          <span>黑名单分组：${GROUP_LIST.map(g => `<label style="display:inline-flex;align-items:center;gap:6px;margin:2px 12px 2px 0;"><input type="checkbox" class="sw pol_bl_${i}" value="${g[0]}" ${p.blacklist_groups.includes(g[0]) ? 'checked' : ''}> ${g[1]}</label>`).join('')}</span>
        </div>
        <div style="display:flex; gap:8px; align-items:center;"><input id="pol_note_${i}" placeholder="修改备注（高危/开关变更必填）" style="flex:1;" value="${esc(p.note || '')}"><span style="font-size:12px; color:var(--sub);">采集策略 JSON 在「详细配置」保存时一并提交（当前：${esc(JSON.stringify(p.collect_policy || {}))}）</span></div>
      </div></td></tr>`).join('');
    shell(`<div class="card"><h3 style="margin-bottom:6px;">权限列表配置</h3>
      <div style="color:var(--sub); font-size:12px; margin-bottom:10px;">全局开关关掉后，该权限对应功能对所有人不可用（单用户覆写可单独放行）。高危权限改开关需二次确认并强制备注；平台管理员不能改高危总开关。</div>
      <table style="width:100%;"><thead><tr><th>权限</th><th>全局开关</th><th>默认允许</th><th>风险等级</th><th>最后修改</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`);
  }
  window.permEditPolicy = i => { const r = $('pol_detail_' + i); if (r) r.classList.toggle('hidden'); };
  window.permSavePolicy = async i => {
    const p = policiesCache[i];
    const enabled = $('pol_en_' + i).checked, defAllow = $('pol_da_' + i).checked;
    const noteEl = $('pol_note_' + i);
    const note = noteEl ? noteEl.value.trim() : '';
    const changed = enabled !== !!p.enabled || defAllow !== !!p.default_allow;
    if (changed && HIGH.includes(p.key)) {
      if (!await aConfirm(`⚠️ 高危权限二次确认\n\n你正在修改高危权限「${p.name}」的总开关/默认策略。\n修改会立即对全体用户生效并写入审计。确认继续？`)) return;
      if (!note) { aAlert('高危权限修改必须填写备注（在「详细配置」里填）'); window.permEditPolicy(i); return; }
    }
    if (changed && !note && !await aConfirm('本次修改没有填写备注，仍要保存吗？（开关变更建议填备注）')) return;
    const wl = [...document.querySelectorAll('.pol_wl_' + i + ':checked')].map(x => x.value);
    const bl = [...document.querySelectorAll('.pol_bl_' + i + ':checked')].map(x => x.value);
    try {
      await afetch('/admin/api/permissions/policies/' + p.key, { method: 'PUT', body: { enabled, default_allow: defAllow, risk_level: $('pol_rk_' + i).value, whitelist_groups: wl, blacklist_groups: bl, note } });
      aAlert('已保存'); tabPolicies();
    } catch (e) { aAlert(e.message); }
  };

  /* ---------- 分组策略 ---------- */
  async function tabGroups() {
    const [groups, pols] = await Promise.all([afetch('/admin/api/permissions/groups'), afetch('/admin/api/permissions/policies')]);
    policiesCache = pols;
    const head = GROUP_LIST.map(g => { const gr = groups.find(x => x.key === g[0]) || {}; return `<th>${g[1]}<br><span style="color:var(--weak); font-weight:400; font-size:11px;">${gr.members == null ? '' : gr.members + ' 人'}</span></th>`; }).join('');
    const rows = pols.map(p => `<tr><td><b>${esc(p.name)}</b></td>${GROUP_LIST.map(g => {
      const gr = groups.find(x => x.key === g[0]) || { policies: {} };
      const mode = (gr.policies || {})[p.key] || 'default';
      return `<td><select data-xcarg1="${esc(g[0])}" data-xcarg2="${esc(p.key)}" onchange="permGroupSet(this.dataset.xcarg1,this.dataset.xcarg2,this.value)" ${canWrite() ? '' : 'disabled'}>
        ${[['default', '跟随全局'], ['allow', '允许'], ['deny', '禁用']].map(o => `<option value="${o[0]}" ${mode === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></td>`;
    }).join('')}</tr>`).join('');
    const beta = (groups.find(x => x.key === 'beta') || {}).beta_ids || [];
    shell(`<div class="card"><h3 style="margin-bottom:6px;">分组策略</h3>
      <div style="color:var(--sub); font-size:12px; margin-bottom:10px;">分组按现有字段自动映射：管理员=role，风控受限=risk_score≥阈值，SVIP/VIP=vip_level，内测=下方名单。优先级：总闸 ＞ 单用户覆写 ＞ 分组 ＞ 全局。</div>
      <table style="width:100%;"><thead><tr><th>权限</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="card"><h3 style="margin-bottom:8px;">内测用户名单（用户 ID，逗号分隔）</h3>
      <div style="display:flex; gap:8px;"><input id="betaIds" style="flex:1;" value="${esc(beta.join(','))}" placeholder="如 12,35,108"><button class="primary" onclick="permBetaSave()" ${canWrite() ? '' : 'disabled'}>保存名单</button></div></div>`);
  }
  window.permGroupSet = async (gk, key, mode) => {
    try { await afetch(`/admin/api/permissions/groups/${gk}/policies/${key}`, { method: 'PUT', body: { mode, note: '后台分组策略调整' } }); }
    catch (e) { aAlert(e.message); tabGroups(); }
  };
  window.permBetaSave = async () => {
    const ids = $('betaIds').value.split(/[,，\s]+/).map(Number).filter(x => x > 0);
    try { await afetch('/admin/api/permissions/groups/beta', { method: 'PUT', body: { beta_ids: ids } }); aAlert('已保存，共 ' + ids.length + ' 人'); tabGroups(); }
    catch (e) { aAlert(e.message); }
  };

  /* ---------- 单用户覆写 ---------- */
  async function tabOverrides() {
    const [ovs, pols] = await Promise.all([afetch('/admin/api/permissions/overrides'), afetch('/admin/api/permissions/policies')]);
    policiesCache = pols;
    const rows = ovs.map(o => `<tr><td>${o.user_id}（${esc(o.username || '')}）</td><td>${esc((policiesCache.find(p => p.key === o.perm_key) || {}).name || o.perm_key)}</td>
      <td>${o.allow ? '<span style="color:var(--green);">单独开启</span>' : '<span style="color:var(--red);">单独关闭</span>'}</td>
      <td style="font-size:12px;">${esc(o.note || '')}</td><td style="font-size:12px; color:var(--sub);">${esc(o.created_by || '')}<br>${new Date(o.created_at).toLocaleString()}</td>
      <td>${canWrite() ? `<button class="small danger" onclick="permDelOverride(${o.id})">撤销</button>` : ''}</td></tr>`).join('');
    shell(`<div class="card"><h3 style="margin-bottom:8px;">新增覆写（备注必填）</h3>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <input id="ovUid" type="number" placeholder="用户 ID" style="width:110px;">
        <select id="ovKey">${pols.map(p => `<option value="${p.key}">${esc(p.name)}</option>`).join('')}</select>
        <select id="ovAllow"><option value="1">单独开启</option><option value="0">单独关闭</option></select>
        <input id="ovNote" placeholder="备注（必填，如：客诉处理 #123）" style="flex:1; min-width:180px;">
        <button class="primary" onclick="permAddOverride()" ${canWrite() ? '' : 'disabled'}>保存覆写</button>
      </div></div>
      <div class="card"><h3 style="margin-bottom:10px;">现有覆写</h3>
      <table style="width:100%;"><thead><tr><th>用户</th><th>权限</th><th>覆写</th><th>备注</th><th>操作者</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" style="color:var(--sub);">暂无覆写</td></tr>'}</tbody></table></div>`);
    policiesCache = pols;
  }
  window.permAddOverride = async () => {
    const note = noteVal('ovNote');
    if (!note) { aAlert('覆写必须填写备注'); return; }
    try {
      await afetch('/admin/api/permissions/overrides', { method: 'POST', body: { user_id: Number($('ovUid').value), key: $('ovKey').value, allow: $('ovAllow').value === '1', note } });
      aAlert('已保存'); tabOverrides();
    } catch (e) { aAlert(e.message); }
  };
  window.permDelOverride = async id => {
    const note = await aPrompt('撤销覆写必须填写备注（原因）：'); if (!note) return;
    try { await afetch('/admin/api/permissions/overrides/' + id, { method: 'DELETE', body: { note } }); tabOverrides(); }
    catch (e) { aAlert(e.message); }
  };

  /* ---------- 文案管理 ---------- */
  async function tabCopy() {
    const list = await afetch('/admin/api/permissions/copy');
    const opts = list.map(c => `<option value="${c.key}">${esc(c.name || c.title || c.key)}</option>`).join('');
    shell(`<div class="card"><h3 style="margin-bottom:8px;">权限文案管理</h3>
      <div style="display:flex; gap:8px; margin-bottom:12px;"><select id="copyKey" onchange="permCopyLoad()">${opts}</select><span style="color:var(--sub); font-size:12px;">修改后用户端权限页与申请弹窗即时生效（深色文案为预留字段）</span></div>
      <div id="copyForm"></div></div>`);
    window._copyList = list;
    permCopyLoad();
  }
  window.permCopyLoad = () => {
    const c = (window._copyList || []).find(x => x.key === $('copyKey').value) || {};
    const f = (id, label, val, rows) => `<div style="margin-bottom:10px;"><div style="font-size:12px; color:var(--sub); margin-bottom:4px;">${label}</div>${rows ? `<textarea id="${id}" rows="2" style="width:100%;">${esc(val || '')}</textarea>` : `<input id="${id}" style="width:100%;" value="${esc(val || '')}">`}</div>`;
    $('copyForm').innerHTML = f('cpTitle', '权限名称', c.title) + f('cpPurpose', '用途说明（权限页展示）', c.purpose, 1) +
      f('cpApplyTitle', '申请弹窗标题', c.apply_title) + f('cpApplyDesc', '申请弹窗说明', c.apply_desc, 1) +
      f('cpDeny', '拒绝后引导文案', c.deny_guide, 1) + f('cpDisabled', '平台关闭提示', c.disabled_tip) + f('cpDark', '深色模式用途（预留）', c.dark_purpose, 1) +
      `<button class="primary" data-xcarg1="${esc(c.key)}" onclick="permCopySave(this.dataset.xcarg1)" ${canWrite() ? '' : 'disabled'}>保存文案</button>`;
  };
  window.permCopySave = async key => {
    try {
      await afetch('/admin/api/permissions/copy/' + key, { method: 'PUT', body: { title: $('cpTitle').value, purpose: $('cpPurpose').value, apply_title: $('cpApplyTitle').value, apply_desc: $('cpApplyDesc').value, deny_guide: $('cpDeny').value, disabled_tip: $('cpDisabled').value, dark_purpose: $('cpDark').value } });
      aAlert('文案已保存');
    } catch (e) { aAlert(e.message); }
  };

  /* ---------- 风控与总闸 ---------- */
  /* (v1.16.4) 必需权限逐项苹果开关：全部现行权限逐项列出（旧版只列 8 个英文 key 的
     普通勾选框，保存时会把 contacts/位置/电话等未列出的必需项整批丢掉）。
     开=必须强制开启（权限门未开齐不能进）；关=非必需（用到时再申请）。
     保存即热下发：服务端 bump config_version，用户端权限门下次拉取/回前台/门内轮询立即按新清单。 */
  async function tabRisk() {
    const [d, pols] = await Promise.all([
      afetch('/admin/api/permissions/risk'),
      afetch('/admin/api/permissions/policies').catch(() => []),
    ]);
    role = d.role || role;
    const perms = (Array.isArray(d.perms) && d.perms.length) ? d.perms
      : (pols || []).map(x => ({ key: x.key, name: x.name, risk_level: x.risk_level }));
    const reqRows = (cls, arr) => perms.map(p => `
      <div class="perm-row" style="display:flex;align-items:center;gap:10px;padding:8px 2px;border-bottom:1px solid var(--line2,#f0f0f2);">
        <span style="flex:1;min-width:0;"><b style="font-size:14px;">${esc(p.name)}</b>
          <span style="color:var(--weak);font-size:11px;">${esc(p.key)}</span>
          ${HIGH.includes(p.key) ? '<span style="color:var(--red);font-size:11px;">高危</span>' : ''}
          <span class="${cls}-state" data-k="${esc(p.key)}" style="font-size:12px;color:${arr.includes(p.key) ? 'var(--green,#1e9e4a)' : 'var(--sub)'};">${arr.includes(p.key) ? '必需 · 必须强制开启' : '非必需'}</span></span>
        <input type="checkbox" class="sw ${cls}" value="${esc(p.key)}" ${arr.includes(p.key) ? 'checked' : ''}
          ${canWrite() ? '' : 'disabled'} aria-label="${esc(p.name)}是否必需"
          onchange="permReqState(this)">
      </div>`).join('');
    shell(`<div class="card" style="border-color:${d.master_kill ? 'var(--red)' : 'var(--line)'};">
      <h3 style="margin-bottom:6px;">🚨 紧急总闸</h3>
      <div style="color:var(--sub); font-size:12px; margin-bottom:10px;">开启后全部高危权限（麦克风/相机/定位/录屏/生物识别/通讯录）立即对所有用户禁用，优先级高于一切覆写。仅超级管理员可操作，且必须填写备注。</div>
      <label style="display:flex; align-items:center; gap:10px;"><input type="checkbox" class="sw" id="rkKill" ${d.master_kill ? 'checked' : ''} ${role === 'super_admin' ? '' : 'disabled'}> <b>${d.master_kill ? '总闸开启中' : '总闸未开启'}</b></label>
      ${d.updated_by ? `<div style="font-size:12px; color:var(--sub); margin-top:8px;">最后修改：${esc(d.updated_by)} · ${new Date(d.updated_at).toLocaleString()}</div>` : ''}
    </div>
    <div class="card"><h3 style="margin-bottom:6px;">风控与权限门配置</h3>
      <div style="color:var(--sub); font-size:12px; margin-bottom:12px;">逐项开关决定哪些权限必须强制开启：<b>开</b>=必需，用户未开启将被权限门拦住进不去；<b>关</b>=非必需，用到对应功能时再申请。保存后立即热下发（配置版本 ${esc(String(d.config_version || d.updated_at || 0))}），用户端权限门拉取/回前台即按新清单生效；全关=不设权限门。网页端不弹权限门。</div>
      <div style="margin-bottom:14px;"><div style="font-size:13px; font-weight:600; margin-bottom:4px;">用户端必需权限（权限门）</div>${reqRows('rkReq', d.required_keys || [])}</div>
      <div style="margin-bottom:14px;"><div style="font-size:13px; font-weight:600; margin-bottom:4px;">后台 App 必需权限（权限门）</div>${reqRows('rkReqA', d.admin_required_keys || [])}</div>
      <div style="display:flex; gap:14px; flex-wrap:wrap; margin-bottom:10px;">
        <label style="font-size:12px; color:var(--sub);">拒绝预警阈值（1 小时内）<br><input id="rkDeny" type="number" value="${d.deny_alert_threshold}" style="width:120px;"></label>
        <label style="font-size:12px; color:var(--sub);">风控受限分数阈值（risk_score ≥）<br><input id="rkScore" type="number" value="${d.risk_restrict_score}" style="width:120px;"></label>
        <label style="font-size:12px; color:var(--sub); flex:1; min-width:180px;">修改备注（改总闸必填）<br><input id="rkNote" style="width:100%;" placeholder="如：发现滥用，临时熔断"></label>
      </div>
      <button class="primary" onclick="permRiskSave(${d.master_kill ? 'true' : 'false'})" ${canWrite() ? '' : 'disabled'}>保存风控配置</button></div>`);
  }
  /* 开关拨动即时更新行内「必需/非必需」文案（保存前预览，保存才下发） */
  window.permReqState = el => {
    const cls = el.classList.contains('rkReqA') ? 'rkReqA' : 'rkReq';
    const tag = document.querySelector('.' + cls + '-state[data-k="' + el.value + '"]');
    if (!tag) return;
    tag.textContent = el.checked ? '必需 · 必须强制开启' : '非必需';
    tag.style.color = el.checked ? 'var(--green,#1e9e4a)' : 'var(--sub)';
  };
  window.permRiskSave = async wasKill => {
    const kill = $('rkKill').checked;
    const note = noteVal('rkNote');
    if (kill !== wasKill) {
      if (!await aConfirm(`⚠️ 紧急总闸二次确认\n\n你正在${kill ? '开启' : '解除'}紧急总闸。${kill ? '开启后全部高危权限立即对所有用户禁用。' : ''}确认继续？`)) { tabRisk(); return; }
      if (!note) { aAlert('修改总闸必须填写备注'); return; }
    }
    const pick = cls => [...document.querySelectorAll('.' + cls + ':checked')].map(x => x.value);
    try {
      const r = await afetch('/admin/api/permissions/risk', { method: 'PUT', body: { master_kill: kill, required_keys: pick('rkReq'), admin_required_keys: pick('rkReqA'), deny_alert_threshold: Number($('rkDeny').value), risk_restrict_score: Number($('rkScore').value), note } });
      aAlert('已保存并热下发（配置版本 ' + ((r && r.config_version) || '') + '），用户端权限门拉取后立即生效'); tabRisk();
    } catch (e) { aAlert(e.message); }
  };

  /* ---------- 审计 ---------- */
  async function tabAudit() {
    const key = ($('auKey') || {}).value || '', act = ($('auAct') || {}).value || '', uid = ($('auUid') || {}).value || '';
    const pols = policiesCache.length ? policiesCache : await afetch('/admin/api/permissions/policies');
    policiesCache = pols;
    const q = new URLSearchParams({ page: auditPage, size: 30 });
    if (key) q.set('key', key); if (act) q.set('action', act); if (uid) q.set('user_id', uid);
    const d = await afetch('/admin/api/permissions/audit?' + q.toString());
    const rows = d.rows.map(r => `<tr><td style="font-size:12px;">${new Date(r.created_at).toLocaleString()}</td><td>${r.user_id || '—'}</td><td>${esc(r.perm_key || '—')}</td><td>${esc(r.action)}</td><td style="font-size:12px;">${esc(r.feature || '')}</td><td style="font-size:12px;">${esc(r.actor || '')}</td><td style="font-size:12px;">${esc(r.detail || '')}</td></tr>`).join('');
    shell(`<div class="card"><h3 style="margin-bottom:10px;">权限审计日志</h3>
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px;">
        <select id="auKey"><option value="">全部权限</option>${pols.map(p => `<option value="${p.key}" ${key === p.key ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <select id="auAct"><option value="">全部动作</option>${['agree', 'deny', 'invoke', 'open_settings', 'gate_pass', 'policy_change', 'group_change', 'override_set', 'override_del', 'copy_change', 'risk_change', 'master_kill'].map(a => `<option value="${a}" ${act === a ? 'selected' : ''}>${a}</option>`).join('')}</select>
        <input id="auUid" type="number" placeholder="用户 ID" value="${esc(uid)}" style="width:110px;">
        <button class="primary" onclick="permAuditSearch()">查询</button>
        <a href="/admin/api/permissions/audit/export.csv" onclick="return dlWithToken(event, this.href)"><button>导出 CSV</button></a>
      </div>
      <table style="width:100%;"><thead><tr><th>时间</th><th>用户</th><th>权限</th><th>动作</th><th>功能</th><th>操作者</th><th>详情</th></tr></thead><tbody>${rows || '<tr><td colspan="7" style="color:var(--sub);">暂无记录</td></tr>'}</tbody></table>
      <div class="pager"><button onclick="permAuditGo(-1)" ${auditPage <= 1 ? 'disabled' : ''}>上一页</button><span>第 ${d.page} 页 · 共 ${d.total} 条</span><button onclick="permAuditGo(1)" ${d.page * d.size >= d.total ? 'disabled' : ''}>下一页</button></div></div>`);
  }

  /* ---------- 预警 ---------- */
  async function tabAlerts() {
    const list = await afetch('/admin/api/permissions/alerts');
    const rows = list.map(a => `<tr><td style="font-size:12px;">${new Date(a.created_at).toLocaleString()}</td><td>${esc(a.type)}</td><td>${esc(a.perm_key || '—')}</td><td style="font-size:12px;">${esc(a.content)}</td>
      <td>${a.handled ? '<span style="color:var(--sub);">已处理</span>' : `<button class="small" onclick="permHandleAlert(${a.id})">标记处理</button>`}</td></tr>`).join('');
    shell(`<div class="card"><h3 style="margin-bottom:10px;">权限预警</h3>
      <table style="width:100%;"><thead><tr><th>时间</th><th>类型</th><th>权限</th><th>内容</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" style="color:var(--sub);">暂无预警</td></tr>'}</tbody></table></div>`);
  }
  window.permHandleAlert = async id => { try { await afetch('/admin/api/permissions/alerts/' + id + '/handle', { method: 'POST', body: {} }); tabAlerts(); } catch (e) { aAlert(e.message); } };
})();
